from __future__ import annotations

import asyncio
import inspect
import json
import urllib.parse
from typing import Any, Awaitable, Callable, Mapping, Sequence, cast

from .agent_tools import LawToolName, get_law_tool_definitions
from .client import (
    DEFAULT_MAX_RETRIES,
    DEFAULT_RETRY_BASE_DELAY,
    DEFAULT_RETRY_MAX_DELAY,
    DosLawApiError,
    HttpResponse,
    HttpTransport,
    _build_browse_catalog_query,
    _build_search_laws_payload,
    _compute_retry_delay_seconds,
    _default_transport,
    _validate_retry_config,
)
from .mcp import MCP_PROTOCOL_VERSION, DosLawMcpError, _parse_sse_jsonrpc
from .types import (
    AnnotationKind,
    BrowseCatalogOutput,
    BrowseCatalogSort,
    CatalogDocTypeInput,
    CoreRelationType,
    EffectivenessStatus,
    EntityProfile,
    EvidencePack,
    FeedbackCategory,
    FeedbackSubmissionReceipt,
    ImpactLevel,
    JurisdictionScope,
    LegalLocale,
    PractitionerRole,
    QualityTier,
    SearchInScope,
    TenantAnnotation,
)

AsyncOrSyncTransport = Callable[
    [str, str, Mapping[str, str], bytes | None, float],
    HttpResponse | Awaitable[HttpResponse],
]
SyncSleepFn = Callable[[float], None]
AsyncSleepFn = Callable[[float], Awaitable[Any]]


def _is_async_callable(fn: Any) -> bool:
    return inspect.iscoroutinefunction(fn) or inspect.iscoroutinefunction(
        getattr(fn, "__call__", None)
    )


async def _invoke_transport(
    transport: AsyncOrSyncTransport,
    method: str,
    url: str,
    headers: Mapping[str, str],
    body: bytes | None,
    timeout: float,
) -> HttpResponse:
    if _is_async_callable(transport):
        return await cast(
            Callable[
                [str, str, Mapping[str, str], bytes | None, float],
                Awaitable[HttpResponse],
            ],
            transport,
        )(method, url, headers, body, timeout)
    result = await asyncio.to_thread(transport, method, url, headers, body, timeout)
    if inspect.isawaitable(result):
        return await result
    return result


async def _await_sleep(
    delay: float,
    *,
    sleep: SyncSleepFn | None,
    async_sleep: AsyncSleepFn | None,
) -> None:
    if async_sleep is not None:
        await async_sleep(delay)
        return
    if sleep is not None:
        if _is_async_callable(sleep):
            await cast(AsyncSleepFn, sleep)(delay)
            return
        result = await asyncio.to_thread(sleep, delay)
        if inspect.isawaitable(result):
            await result
        return
    await asyncio.sleep(delay)


def _extract_retry_after_seconds(lower_headers: Mapping[str, str]) -> int | None:
    raw_retry_after = lower_headers.get("retry-after")
    if isinstance(raw_retry_after, str) and raw_retry_after.strip().isdigit():
        return int(raw_retry_after.strip())
    return None


class _AsyncHttpBase:
    """Shared async transport dispatch and bounded 429/503 retry support."""

    def __init__(
        self,
        *,
        api_key: str,
        timeout: float,
        max_retries: int,
        retry_base_delay: float,
        retry_max_delay: float,
        sleep: SyncSleepFn | None,
        async_sleep: AsyncSleepFn | None,
        transport: AsyncOrSyncTransport | HttpTransport | None,
    ) -> None:
        _validate_retry_config(max_retries, retry_base_delay, retry_max_delay)
        if sleep is not None and async_sleep is not None:
            raise ValueError("Pass at most one of sleep or async_sleep")
        self._api_key = api_key
        self._timeout = timeout
        self._max_retries = max_retries
        self._retry_base_delay = retry_base_delay
        self._retry_max_delay = retry_max_delay
        self._sleep = sleep
        self._async_sleep = async_sleep
        self._transport: AsyncOrSyncTransport = transport or _default_transport

    async def aclose(self) -> None:
        """Close client resources (no-op for stateless stdlib HTTP transport)."""
        return None

    async def _send_with_retry(
        self,
        method: str,
        url: str,
        headers_factory: Callable[[], Mapping[str, str]],
        body: bytes | None,
        *,
        retryable: bool,
        on_headers: Callable[[dict[str, str]], None] | None = None,
    ) -> tuple[HttpResponse, dict[str, str], int | None]:
        attempt = 0
        while True:
            response = await _invoke_transport(
                self._transport,
                method,
                url,
                headers_factory(),
                body,
                self._timeout,
            )
            lower_headers = {k.lower(): v for k, v in response.headers.items()}
            if on_headers is not None:
                on_headers(lower_headers)

            retry_after_seconds = _extract_retry_after_seconds(lower_headers)
            if 200 <= response.status < 300:
                return response, lower_headers, retry_after_seconds

            if (
                retryable
                and response.status in (429, 503)
                and attempt < self._max_retries
            ):
                delay = _compute_retry_delay_seconds(
                    attempt,
                    retry_after_seconds,
                    self._retry_base_delay,
                    self._retry_max_delay,
                )
                if delay is not None:
                    await _await_sleep(
                        delay,
                        sleep=self._sleep,
                        async_sleep=self._async_sleep,
                    )
                    attempt += 1
                    continue

            return response, lower_headers, retry_after_seconds


class AsyncDosLawClient(_AsyncHttpBase):
    """Zero-dependency async REST v1 client for law.dos.ai."""

    def __init__(
        self,
        api_key: str,
        *,
        base_url: str = "https://law.dos.ai",
        timeout: float = 30.0,
        max_retries: int = DEFAULT_MAX_RETRIES,
        retry_base_delay: float = DEFAULT_RETRY_BASE_DELAY,
        retry_max_delay: float = DEFAULT_RETRY_MAX_DELAY,
        sleep: SyncSleepFn | None = None,
        async_sleep: AsyncSleepFn | None = None,
        transport: AsyncOrSyncTransport | HttpTransport | None = None,
    ) -> None:
        if not api_key:
            raise ValueError(
                "AsyncDosLawClient requires a non-empty api_key (dos_sk_...)"
            )
        super().__init__(
            api_key=api_key,
            timeout=timeout,
            max_retries=max_retries,
            retry_base_delay=retry_base_delay,
            retry_max_delay=retry_max_delay,
            sleep=sleep,
            async_sleep=async_sleep,
            transport=transport,
        )
        self._base_url = base_url.rstrip("/")

    async def __aenter__(self) -> AsyncDosLawClient:
        return self

    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: Any,
    ) -> None:
        await self.aclose()

    async def _request(
        self,
        method: str,
        path: str,
        *,
        query: Mapping[str, Any] | None = None,
        body: Mapping[str, Any] | None = None,
        retryable: bool = False,
    ) -> Any:
        url = f"{self._base_url}{path}"
        if query:
            filtered = {
                k: ("true" if v is True else "false" if v is False else str(v))
                for k, v in query.items()
                if v is not None
            }
            if filtered:
                url = f"{url}?{urllib.parse.urlencode(filtered)}"

        headers: dict[str, str] = {
            "Authorization": f"Bearer {self._api_key}",
            "Accept": "application/json",
        }
        payload_bytes: bytes | None = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            payload_bytes = json.dumps(body).encode("utf-8")

        response, lower_headers, retry_after_seconds = await self._send_with_retry(
            method,
            url,
            lambda: headers,
            payload_bytes,
            retryable=retryable,
        )

        parsed: Any = None
        if response.body:
            try:
                parsed = json.loads(response.body.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                parsed = response.body.decode("utf-8", errors="replace")

        if response.status < 200 or response.status >= 300:
            err_obj = parsed.get("error") if isinstance(parsed, dict) else None
            header_request_id = lower_headers.get("x-request-id")
            if isinstance(header_request_id, str):
                header_request_id = header_request_id.strip() or None

            message = (
                err_obj.get("message")
                if isinstance(err_obj, dict) and err_obj.get("message")
                else f"HTTP {response.status} from {path}"
            )
            body_request_id = (
                err_obj.get("request_id") if isinstance(err_obj, dict) else None
            )
            raise DosLawApiError(
                message=message,
                status=response.status,
                body=parsed,
                code=err_obj.get("code") if isinstance(err_obj, dict) else None,
                request_id=body_request_id or header_request_id,
                error_type=err_obj.get("type") if isinstance(err_obj, dict) else None,
                retry_after_seconds=retry_after_seconds,
            )

        return parsed

    async def search_laws(
        self,
        *,
        query: str,
        domains: Sequence[str] | None = None,
        as_of_date: str | None = None,
        min_tier: QualityTier | None = None,
        limit: int | None = None,
        scope: JurisdictionScope | None = None,
        province: str | None = None,
        doc_type: CatalogDocTypeInput | None = None,
        status: EffectivenessStatus | None = None,
        issuer: str | None = None,
        year: int | None = None,
        search_in: SearchInScope | None = None,
    ) -> EvidencePack:
        payload = _build_search_laws_payload(
            query=query,
            domains=domains,
            as_of_date=as_of_date,
            min_tier=min_tier,
            limit=limit,
            scope=scope,
            province=province,
            doc_type=doc_type,
            status=status,
            issuer=issuer,
            year=year,
            search_in=search_in,
        )
        return await self._request(
            "POST", "/v1/laws/search", body=payload, retryable=True
        )

    async def browse_catalog(
        self,
        *,
        domain: str | None = None,
        doc_type: CatalogDocTypeInput | None = None,
        as_of_date: str | None = None,
        status: EffectivenessStatus | None = None,
        issuer: str | None = None,
        year: int | None = None,
        sort: BrowseCatalogSort | None = None,
        page: int | None = None,
        limit: int | None = None,
        scope: JurisdictionScope | None = None,
        province: str | None = None,
    ) -> BrowseCatalogOutput:
        query = _build_browse_catalog_query(
            domain=domain,
            doc_type=doc_type,
            as_of_date=as_of_date,
            status=status,
            issuer=issuer,
            year=year,
            sort=sort,
            page=page,
            limit=limit,
            scope=scope,
            province=province,
        )
        return await self._request(
            "GET",
            "/v1/laws/catalog",
            query=query,
            retryable=True,
        )

    async def get_article(
        self, *, node_uri: str, as_of_date: str | None = None
    ) -> dict[str, Any]:
        return await self._request(
            "GET",
            "/v1/laws/article",
            query={"node_uri": node_uri, "as_of_date": as_of_date},
            retryable=True,
        )

    async def get_law_as_of(
        self,
        *,
        doc_uri: str,
        as_of_date: str,
        locale: LegalLocale | None = None,
    ) -> dict[str, Any]:
        return await self._request(
            "GET",
            "/v1/laws/as-of",
            query={"doc_uri": doc_uri, "as_of_date": as_of_date, "locale": locale},
            retryable=True,
        )

    async def check_effectiveness(
        self, *, doc_uri_or_node_uri: str, as_of_date: str
    ) -> dict[str, Any]:
        return await self._request(
            "POST",
            "/v1/laws/effectiveness",
            body={
                "doc_uri_or_node_uri": doc_uri_or_node_uri,
                "as_of_date": as_of_date,
            },
            retryable=True,
        )

    async def compare_versions(
        self, *, node_uri: str, date_a: str, date_b: str
    ) -> dict[str, Any]:
        return await self._request(
            "POST",
            "/v1/laws/compare",
            body={"node_uri": node_uri, "date_a": date_a, "date_b": date_b},
            retryable=True,
        )

    async def get_related_laws(
        self,
        *,
        doc_uri: str,
        relation_types: Sequence[CoreRelationType] | None = None,
        depth: int | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"doc_uri": doc_uri}
        if relation_types is not None:
            payload["relation_types"] = list(relation_types)
        if depth is not None:
            payload["depth"] = depth
        return await self._request(
            "POST", "/v1/laws/related", body=payload, retryable=True
        )

    async def get_recent_changes(
        self,
        *,
        since_date: str,
        domains: Sequence[str] | None = None,
        impact_level: ImpactLevel | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"since_date": since_date}
        if domains is not None:
            payload["domains"] = list(domains)
        if impact_level is not None:
            payload["impact_level"] = impact_level
        return await self._request(
            "POST", "/v1/laws/recent-changes", body=payload, retryable=True
        )

    async def get_wiki_topic(
        self, *, slug_or_query: str, include_stale: bool | None = None
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"slug_or_query": slug_or_query}
        if include_stale is not None:
            payload["include_stale"] = include_stale
        return await self._request(
            "POST", "/v1/wiki/topics", body=payload, retryable=True
        )

    async def get_wiki_topic_by_slug(
        self, slug: str, *, include_stale: bool | None = None
    ) -> dict[str, Any]:
        encoded = urllib.parse.quote(slug, safe="")
        return await self._request(
            "GET",
            f"/v1/wiki/topics/{encoded}",
            query={"include_stale": include_stale},
            retryable=True,
        )

    async def verify_citation(
        self,
        *,
        claim_text: str,
        cited_doc_number: str,
        cited_article: str | None = None,
        as_of_date: str | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "claim_text": claim_text,
            "cited_doc_number": cited_doc_number,
        }
        if cited_article is not None:
            payload["cited_article"] = cited_article
        if as_of_date is not None:
            payload["as_of_date"] = as_of_date
        return await self._request(
            "POST", "/v1/citations/verify", body=payload, retryable=True
        )

    async def check_obligations(
        self,
        *,
        entity_profile: EntityProfile | Mapping[str, Any] | None = None,
        entity_profile_id: str | None = None,
        period_ym: str,
    ) -> dict[str, Any]:
        if entity_profile is None and entity_profile_id is None:
            raise ValueError(
                "check_obligations requires either entity_profile or entity_profile_id"
            )
        payload: dict[str, Any] = {"period_ym": period_ym}
        if entity_profile is not None:
            payload["entity_profile"] = dict(entity_profile)
        if entity_profile_id is not None:
            payload["entity_profile_id"] = entity_profile_id
        return await self._request(
            "POST",
            "/v1/compliance/obligations",
            body=payload,
            retryable=True,
        )

    async def subscribe_changes(
        self,
        *,
        domains: Sequence[str],
        webhook_url: str,
        doc_uris: Sequence[str] | None = None,
        entity_profile_id: str | None = None,
    ) -> dict[str, Any]:
        # tenant_org_id is strictly server-bound and never accepted here.
        payload: dict[str, Any] = {
            "domains": list(domains),
            "webhook_url": webhook_url,
        }
        if doc_uris is not None:
            payload["doc_uris"] = list(doc_uris)
        if entity_profile_id is not None:
            payload["entity_profile_id"] = entity_profile_id
        return await self._request(
            "POST", "/v1/watch/subscriptions", body=payload, retryable=False
        )

    async def list_watch_subscriptions(self) -> dict[str, Any]:
        return await self._request("GET", "/v1/watch/subscriptions", retryable=True)

    async def delete_watch_subscription(
        self, subscription_id: str
    ) -> dict[str, Any]:
        encoded = urllib.parse.quote(subscription_id, safe="")
        return await self._request(
            "DELETE", f"/v1/watch/subscriptions/{encoded}", retryable=True
        )

    async def submit_feedback(
        self,
        *,
        category: FeedbackCategory,
        summary: str,
        node_uri: str | None = None,
        doc_number: str | None = None,
        as_of_date: str | None = None,
        official_reference_url: str | None = None,
        practitioner_role: PractitionerRole = "other",
    ) -> FeedbackSubmissionReceipt:
        payload: dict[str, Any] = {
            "category": category,
            "summary": summary,
            "practitioner_role": practitioner_role,
        }
        if node_uri is not None:
            payload["node_uri"] = node_uri
        if doc_number is not None:
            payload["doc_number"] = doc_number
        if as_of_date is not None:
            payload["as_of_date"] = as_of_date
        if official_reference_url is not None:
            payload["official_reference_url"] = official_reference_url
        return await self._request("POST", "/v1/feedback", body=payload, retryable=False)

    async def list_annotations(self) -> list[TenantAnnotation]:
        return await self._request("GET", "/v1/annotations", retryable=True)

    async def create_annotation(
        self,
        *,
        kind: AnnotationKind,
        node_uri: str,
        title: str,
        note_body: str | None = None,
    ) -> TenantAnnotation:
        payload: dict[str, Any] = {
            "kind": kind,
            "node_uri": node_uri,
            "title": title,
        }
        if note_body is not None:
            payload["note_body"] = note_body
        return await self._request(
            "POST", "/v1/annotations", body=payload, retryable=False
        )

    async def delete_annotation(self, annotation_id: str) -> dict[str, Any]:
        encoded = urllib.parse.quote(annotation_id, safe="")
        return await self._request(
            "DELETE", f"/v1/annotations/{encoded}", retryable=True
        )

    async def get_openapi_spec(self) -> dict[str, Any]:
        return await self._request("GET", "/openapi.json", retryable=True)


class AsyncDosLawMcpClient(_AsyncHttpBase):
    """Zero-dependency async Streamable HTTP MCP 2025-03-26 client for law.dos.ai."""

    def __init__(
        self,
        api_key: str,
        *,
        endpoint: str = "https://law.dos.ai/mcp",
        protocol_version: str = MCP_PROTOCOL_VERSION,
        client_name: str = "dos-law",
        client_version: str = "0.4.0",
        timeout: float = 30.0,
        max_retries: int = DEFAULT_MAX_RETRIES,
        retry_base_delay: float = DEFAULT_RETRY_BASE_DELAY,
        retry_max_delay: float = DEFAULT_RETRY_MAX_DELAY,
        sleep: SyncSleepFn | None = None,
        async_sleep: AsyncSleepFn | None = None,
        transport: AsyncOrSyncTransport | HttpTransport | None = None,
    ) -> None:
        if not api_key:
            raise ValueError(
                "AsyncDosLawMcpClient requires a non-empty api_key (dos_sk_...)"
            )
        super().__init__(
            api_key=api_key,
            timeout=timeout,
            max_retries=max_retries,
            retry_base_delay=retry_base_delay,
            retry_max_delay=retry_max_delay,
            sleep=sleep,
            async_sleep=async_sleep,
            transport=transport,
        )
        self._endpoint = endpoint
        self._protocol_version = protocol_version
        self._client_name = client_name
        self._client_version = client_version
        self._next_id = 1
        self._session_id: str | None = None

    async def __aenter__(self) -> AsyncDosLawMcpClient:
        return self

    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: Any,
    ) -> None:
        await self.aclose()

    def _build_headers(self) -> dict[str, str]:
        headers: dict[str, str] = {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "MCP-Protocol-Version": self._protocol_version,
        }
        if self._session_id:
            headers["Mcp-Session-Id"] = self._session_id
        return headers

    def _capture_session_id(self, lower_headers: Mapping[str, str]) -> None:
        if "mcp-session-id" in lower_headers:
            self._session_id = lower_headers["mcp-session-id"]

    async def _notify(
        self, method: str, params: Mapping[str, Any] | None = None
    ) -> None:
        envelope: dict[str, Any] = {
            "jsonrpc": "2.0",
            "method": method,
        }
        if params is not None:
            envelope["params"] = dict(params)

        response = await _invoke_transport(
            self._transport,
            "POST",
            self._endpoint,
            self._build_headers(),
            json.dumps(envelope).encode("utf-8"),
            self._timeout,
        )
        lower_headers = {k.lower(): v for k, v in response.headers.items()}
        self._capture_session_id(lower_headers)

        if response.status < 200 or response.status >= 300:
            raw_text = response.body.decode("utf-8", errors="replace")
            raise RuntimeError(f"MCP notification HTTP {response.status}: {raw_text}")

    async def _rpc(
        self,
        method: str,
        params: Mapping[str, Any] | None = None,
        *,
        retryable: bool = True,
    ) -> Any:
        # Allocate JSON-RPC ID before yielding to ensure unique IDs across asyncio.gather.
        req_id = self._next_id
        self._next_id += 1

        envelope: dict[str, Any] = {
            "jsonrpc": "2.0",
            "id": req_id,
            "method": method,
        }
        if params is not None:
            envelope["params"] = dict(params)
        encoded_body = json.dumps(envelope).encode("utf-8")

        response, lower_headers, _ = await self._send_with_retry(
            "POST",
            self._endpoint,
            self._build_headers,
            encoded_body,
            retryable=retryable,
            on_headers=self._capture_session_id,
        )

        raw_text = response.body.decode("utf-8", errors="replace")
        content_type = lower_headers.get("content-type", "")

        if response.status < 200 or response.status >= 300:
            if raw_text.strip() and "application/json" in content_type:
                try:
                    err_env = json.loads(raw_text)
                except json.JSONDecodeError:
                    err_env = None
                if isinstance(err_env, dict) and isinstance(err_env.get("error"), dict):
                    err = err_env["error"]
                    raise DosLawMcpError(
                        code=int(err.get("code", -32000)),
                        message=str(err.get("message", "Unknown MCP error")),
                        data=err.get("data"),
                    )
            raise RuntimeError(f"MCP HTTP {response.status}: {raw_text}")

        parsed = (
            _parse_sse_jsonrpc(raw_text)
            if "text/event-stream" in content_type
            else json.loads(raw_text)
        )

        if "error" in parsed and parsed["error"] is not None:
            err = parsed["error"]
            raise DosLawMcpError(
                code=int(err.get("code", -32000)),
                message=str(err.get("message", "Unknown MCP error")),
                data=err.get("data"),
            )

        return parsed.get("result")

    async def initialize(self) -> dict[str, Any]:
        """Perform full MCP 2025-03-26 handshake (`initialize` + `notifications/initialized`)."""
        result = await self._rpc(
            "initialize",
            {
                "protocolVersion": self._protocol_version,
                "capabilities": {},
                "clientInfo": {
                    "name": self._client_name,
                    "version": self._client_version,
                },
            },
        )
        await self._notify("notifications/initialized")
        return result

    async def ping(self) -> dict[str, Any]:
        return await self._rpc("ping")

    async def list_tools(self) -> dict[str, Any]:
        return await self._rpc("tools/list")

    async def call_tool(self, name: str, arguments: Mapping[str, Any]) -> Any:
        return await self._rpc(
            "tools/call",
            {"name": name, "arguments": dict(arguments)},
            retryable=name != "subscribe_changes",
        )

    # Typed convenience wrappers for all 11 canonical MCP tools

    async def search_laws(
        self,
        *,
        query: str,
        domains: Sequence[str] | None = None,
        as_of_date: str | None = None,
        min_tier: QualityTier | None = None,
        limit: int | None = None,
        scope: JurisdictionScope | None = None,
        province: str | None = None,
        doc_type: CatalogDocTypeInput | None = None,
        status: EffectivenessStatus | None = None,
        issuer: str | None = None,
        year: int | None = None,
        search_in: SearchInScope | None = None,
    ) -> Any:
        args = _build_search_laws_payload(
            query=query,
            domains=domains,
            as_of_date=as_of_date,
            min_tier=min_tier,
            limit=limit,
            scope=scope,
            province=province,
            doc_type=doc_type,
            status=status,
            issuer=issuer,
            year=year,
            search_in=search_in,
        )
        return await self.call_tool("search_laws", args)

    async def get_article(
        self, *, node_uri: str, as_of_date: str | None = None
    ) -> Any:
        args: dict[str, Any] = {"node_uri": node_uri}
        if as_of_date is not None:
            args["as_of_date"] = as_of_date
        return await self.call_tool("get_article", args)

    async def get_law_as_of(
        self,
        *,
        doc_uri: str,
        as_of_date: str,
        locale: LegalLocale | None = None,
    ) -> Any:
        args: dict[str, Any] = {"doc_uri": doc_uri, "as_of_date": as_of_date}
        if locale is not None:
            args["locale"] = locale
        return await self.call_tool("get_law_as_of", args)

    async def check_effectiveness(
        self, *, doc_uri_or_node_uri: str, as_of_date: str
    ) -> Any:
        return await self.call_tool(
            "check_effectiveness",
            {"doc_uri_or_node_uri": doc_uri_or_node_uri, "as_of_date": as_of_date},
        )

    async def compare_versions(
        self, *, node_uri: str, date_a: str, date_b: str
    ) -> Any:
        return await self.call_tool(
            "compare_versions",
            {"node_uri": node_uri, "date_a": date_a, "date_b": date_b},
        )

    async def get_related_laws(
        self,
        *,
        doc_uri: str,
        relation_types: Sequence[CoreRelationType] | None = None,
        depth: int | None = None,
    ) -> Any:
        args: dict[str, Any] = {"doc_uri": doc_uri}
        if relation_types is not None:
            args["relation_types"] = list(relation_types)
        if depth is not None:
            args["depth"] = depth
        return await self.call_tool("get_related_laws", args)

    async def get_recent_changes(
        self,
        *,
        since_date: str,
        domains: Sequence[str] | None = None,
        impact_level: ImpactLevel | None = None,
    ) -> Any:
        args: dict[str, Any] = {"since_date": since_date}
        if domains is not None:
            args["domains"] = list(domains)
        if impact_level is not None:
            args["impact_level"] = impact_level
        return await self.call_tool("get_recent_changes", args)

    async def get_wiki_topic(
        self, *, slug_or_query: str, include_stale: bool | None = None
    ) -> Any:
        args: dict[str, Any] = {"slug_or_query": slug_or_query}
        if include_stale is not None:
            args["include_stale"] = include_stale
        return await self.call_tool("get_wiki_topic", args)

    async def verify_citation(
        self,
        *,
        claim_text: str,
        cited_doc_number: str,
        cited_article: str | None = None,
        as_of_date: str | None = None,
    ) -> Any:
        args: dict[str, Any] = {
            "claim_text": claim_text,
            "cited_doc_number": cited_doc_number,
        }
        if cited_article is not None:
            args["cited_article"] = cited_article
        if as_of_date is not None:
            args["as_of_date"] = as_of_date
        return await self.call_tool("verify_citation", args)

    async def check_obligations(
        self, *, entity_profile: Mapping[str, Any], period_ym: str
    ) -> Any:
        return await self.call_tool(
            "check_obligations",
            {"entity_profile": dict(entity_profile), "period_ym": period_ym},
        )

    async def subscribe_changes(
        self,
        *,
        domains: Sequence[str],
        webhook_url: str,
        doc_uris: Sequence[str] | None = None,
        entity_profile_id: str | None = None,
    ) -> Any:
        args: dict[str, Any] = {
            "domains": list(domains),
            "webhook_url": webhook_url,
        }
        if doc_uris is not None:
            args["doc_uris"] = list(doc_uris)
        if entity_profile_id is not None:
            args["entity_profile_id"] = entity_profile_id
        return await self.call_tool("subscribe_changes", args)


_ASYNC_TOOL_DISPATCH: dict[
    str, Callable[[AsyncDosLawClient, Mapping[str, Any]], Awaitable[Any]]
] = {
    "search_laws": lambda c, a: c.search_laws(
        query=a["query"],
        domains=a.get("domains"),
        as_of_date=a.get("as_of_date"),
        min_tier=a.get("min_tier"),
        limit=a.get("limit"),
        scope=a.get("scope"),
        province=a.get("province"),
        doc_type=a.get("doc_type"),
        status=a.get("status"),
        issuer=a.get("issuer"),
        year=a.get("year"),
        search_in=a.get("search_in"),
    ),
    "get_article": lambda c, a: c.get_article(
        node_uri=a["node_uri"],
        as_of_date=a.get("as_of_date"),
    ),
    "get_law_as_of": lambda c, a: c.get_law_as_of(
        doc_uri=a["doc_uri"],
        as_of_date=a["as_of_date"],
        locale=a.get("locale"),
    ),
    "check_effectiveness": lambda c, a: c.check_effectiveness(
        doc_uri_or_node_uri=a["doc_uri_or_node_uri"],
        as_of_date=a["as_of_date"],
    ),
    "compare_versions": lambda c, a: c.compare_versions(
        node_uri=a["node_uri"],
        date_a=a["date_a"],
        date_b=a["date_b"],
    ),
    "get_related_laws": lambda c, a: c.get_related_laws(
        doc_uri=a["doc_uri"],
        relation_types=a.get("relation_types"),
        depth=a.get("depth"),
    ),
    "get_recent_changes": lambda c, a: c.get_recent_changes(
        since_date=a["since_date"],
        domains=a.get("domains"),
        impact_level=a.get("impact_level"),
    ),
    "get_wiki_topic": lambda c, a: c.get_wiki_topic(
        slug_or_query=a["slug_or_query"],
        include_stale=a.get("include_stale"),
    ),
    "verify_citation": lambda c, a: c.verify_citation(
        claim_text=a["claim_text"],
        cited_doc_number=a["cited_doc_number"],
        cited_article=a.get("cited_article"),
        as_of_date=a.get("as_of_date"),
    ),
    "check_obligations": lambda c, a: c.check_obligations(
        entity_profile=a.get("entity_profile"),
        entity_profile_id=a.get("entity_profile_id"),
        period_ym=a["period_ym"],
    ),
    # Explicit field pick guarantees tenant_org_id is never forwarded.
    "subscribe_changes": lambda c, a: c.subscribe_changes(
        domains=a["domains"],
        webhook_url=a["webhook_url"],
        doc_uris=a.get("doc_uris"),
        entity_profile_id=a.get("entity_profile_id"),
    ),
}


async def async_execute_law_tool(
    client: AsyncDosLawClient,
    name: str,
    arguments: Mapping[str, Any],
    *,
    include_paid: bool = True,
    read_only_only: bool = False,
    names: Sequence[LawToolName] | None = None,
) -> Any:
    """Async counterpart of `execute_law_tool` with policy filters and tenant_org_id stripping."""
    allowed = {
        item["name"]
        for item in get_law_tool_definitions(
            include_paid=include_paid,
            read_only_only=read_only_only,
            names=names,
        )
    }
    if name not in allowed:
        raise ValueError(f"Disallowed or unknown DOS Law tool: {name}")

    handler = _ASYNC_TOOL_DISPATCH.get(name)
    if handler is None:
        raise ValueError(f"Unsupported DOS Law tool: {name}")
    return await handler(client, arguments)
