from __future__ import annotations

import asyncio
import inspect
import json
import math
import urllib.parse
from typing import Any, Awaitable, Callable, Mapping, Sequence, cast

from .agent_tools import LawToolName, get_law_tool_definitions
from .business_risk import (
    _build_add_mst_watchlist_payload,
    _build_check_business_risk_payload,
    _build_check_invoice_vendor_risk_payload,
    _build_create_business_risk_correction_payload,
    _build_list_mst_watchlist_query,
    _build_subscribe_changes_payload,
    _validate_iso_date,
    _validate_uuid,
)
from .client import (
    DEFAULT_BASE_URL,
    DEFAULT_DOCX_CONTENT_TYPE,
    DEFAULT_MAX_RETRIES,
    DEFAULT_RETRY_BASE_DELAY,
    DEFAULT_RETRY_MAX_DELAY,
    DosLawApiError,
    HttpResponse,
    HttpTransport,
    _build_api_error,
    _build_assess_regulatory_impact_payload,
    _build_browse_catalog_query,
    _build_case_law_search_params,
    _build_docx_result,
    _build_hs_code_detail_query,
    _build_hs_code_mcp_search_args,
    _build_hs_code_search_params,
    _build_hs_tariff_calculate_payload,
    _build_hs_tariff_mcp_get_args,
    _build_list_templates_params,
    _build_procedure_search_params,
    _build_search_laws_payload,
    _compute_retry_delay_seconds,
    _default_transport,
    _validate_case_law_slug,
    _validate_curated_template_id,
    _validate_hs_code,
    _validate_procedure_code_or_slug,
    _validate_retry_config,
    _validate_template_id,
)
from .mcp import (
    DEFAULT_MCP_URL,
    MCP_PROTOCOL_VERSION,
    DosLawMcpError,
    _parse_sse_jsonrpc,
)
from .types import (
    AddMstWatchlistItemInput,
    AddMstWatchlistResponse,
    AnnotationKind,
    AssessRegulatoryImpactResponse,
    BrowseCatalogOutput,
    BrowseCatalogSort,
    CaseLawDomain,
    CaseLawPrecedentDetail,
    CaseLawSearchOutput,
    CaseLawStatus,
    CatalogDocTypeInput,
    CheckBusinessRiskOutput,
    CheckInvoiceVendorRiskOutput,
    CompareVersionsResponse,
    CoreRelationType,
    CreateBusinessRiskCorrectionResponse,
    DeleteMstWatchlistItemResponse,
    DownloadTemplateDocxResult,
    EffectivenessStatus,
    EntityProfile,
    EvidencePack,
    FeedbackCategory,
    FeedbackSubmissionReceipt,
    HsCodeDetail,
    HsCodeLevel,
    HsCodeSearchResponse,
    HsTariffCalculateResponse,
    HsTariffCurrency,
    HsTariffRegime,
    ImpactLevel,
    InvoiceType,
    JurisdictionScope,
    LawEntitlementsResponse,
    LegalLocale,
    ListMstWatchlistResponse,
    PractitionerRole,
    ProcedureDetail,
    ProcedureLevel,
    ProcedureSearchResponse,
    QualityTier,
    SearchInScope,
    SubscribeChangesResponse,
    TemplateDetail,
    TemplateSourceFilter,
    TemplateStatusFilter,
    TemplatesListResponse,
    TenantAnnotation,
    PIT_BHXH_REGIONS,
    PIT_BHXH_WORKER_TYPES,
    PIT_TAX_RESIDENCIES,
    PitBhxhRegion,
    PitBhxhWorkerType,
    PitTaxResidency,
    VAT_CUTOVER_CATEGORIES,
    VAT_TAX_METHODS,
    VAT_TRANSACTION_TYPES,
    VatCutoverCategory,
    VatTaxMethod,
    VatTransactionType,
    WatchDeliveryMode,
    WatchSubscriptionScope,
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
        on_headers: Callable[[int, dict[str, str]], None] | None = None,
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
                on_headers(response.status, lower_headers)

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
    """Zero-dependency async REST v1 client for api.dos.ai/v1/law."""

    def __init__(
        self,
        api_key: str,
        *,
        base_url: str = DEFAULT_BASE_URL,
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
        self._base_url = base_url.strip().rstrip("/")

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
            "POST", "/search", body=payload, retryable=True
        )

    async def browse_catalog(
        self,
        *,
        q: str | None = None,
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
            q=q,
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
            "/catalog",
            query=query,
            retryable=True,
        )

    async def search_case_law_precedents(
        self,
        *,
        q: str | None = None,
        domain: CaseLawDomain | None = None,
        status: CaseLawStatus | None = None,
        year: int | None = None,
        doc_uri: str | None = None,
        page: int | None = None,
        limit: int | None = None,
    ) -> CaseLawSearchOutput:
        query = _build_case_law_search_params(
            q=q,
            domain=domain,
            status=status,
            year=year,
            doc_uri=doc_uri,
            page=page,
            limit=limit,
        )
        return await self._request(
            "GET",
            "/case-law",
            query=query or None,
            retryable=True,
        )

    async def get_case_law_precedent(self, slug: str) -> CaseLawPrecedentDetail:
        validated_slug = _validate_case_law_slug(slug)
        encoded = urllib.parse.quote(validated_slug, safe="")
        return await self._request(
            "GET",
            f"/case-law/{encoded}",
            retryable=True,
        )

    async def list_templates(
        self,
        *,
        q: str | None = None,
        domain: str | None = None,
        source_type: TemplateSourceFilter | None = None,
        status: TemplateStatusFilter | None = None,
        as_of_date: str | None = None,
        page: int | None = None,
        limit: int | None = None,
    ) -> TemplatesListResponse:
        query = _build_list_templates_params(
            q=q,
            domain=domain,
            source_type=source_type,
            status=status,
            as_of_date=as_of_date,
            page=page,
            limit=limit,
        )
        return await self._request(
            "GET",
            "/templates",
            query=query or None,
            retryable=True,
        )

    async def get_template_by_id(
        self, id: str, *, as_of_date: str | None = None
    ) -> TemplateDetail:
        validated_id = _validate_template_id(id)
        query: dict[str, Any] | None = None
        if as_of_date is not None:
            query = {
                "as_of_date": _validate_iso_date(
                    as_of_date, field_name="as_of_date"
                )
            }
        encoded = urllib.parse.quote(validated_id, safe="")
        return await self._request(
            "GET",
            f"/templates/{encoded}",
            query=query,
            retryable=True,
        )

    async def get_template(
        self, id: str, *, as_of_date: str | None = None
    ) -> TemplateDetail:
        return await self.get_template_by_id(id, as_of_date=as_of_date)

    async def download_template_docx(
        self, template_id: str
    ) -> DownloadTemplateDocxResult:
        validated_id = _validate_curated_template_id(template_id)
        encoded = urllib.parse.quote(validated_id, safe="")
        path = f"/templates/{encoded}/docx"
        url = f"{self._base_url}{path}"
        headers: dict[str, str] = {
            "Authorization": f"Bearer {self._api_key}",
            "Accept": f"{DEFAULT_DOCX_CONTENT_TYPE}, application/json",
        }
        response, lower_headers, retry_after_seconds = await self._send_with_retry(
            "GET",
            url,
            lambda: headers,
            None,
            retryable=True,
        )
        if response.status < 200 or response.status >= 300:
            raise _build_api_error(response, path, lower_headers, retry_after_seconds)
        return _build_docx_result(response, lower_headers)

    async def get_article(
        self, *, node_uri: str, as_of_date: str | None = None
    ) -> dict[str, Any]:
        return await self._request(
            "GET",
            "/article",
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
            "/as-of",
            query={"doc_uri": doc_uri, "as_of_date": as_of_date, "locale": locale},
            retryable=True,
        )

    async def check_effectiveness(
        self, *, doc_uri_or_node_uri: str, as_of_date: str
    ) -> dict[str, Any]:
        return await self._request(
            "POST",
            "/effectiveness",
            body={
                "doc_uri_or_node_uri": doc_uri_or_node_uri,
                "as_of_date": as_of_date,
            },
            retryable=True,
        )

    async def compare_versions(
        self, *, node_uri: str, date_a: str, date_b: str
    ) -> CompareVersionsResponse:
        return await self._request(
            "POST",
            "/compare",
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
            "POST", "/related", body=payload, retryable=True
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
            "POST", "/recent-changes", body=payload, retryable=True
        )

    async def get_wiki_topic(
        self, *, slug_or_query: str, include_stale: bool | None = None
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"slug_or_query": slug_or_query}
        if include_stale is not None:
            payload["include_stale"] = include_stale
        return await self._request(
            "POST", "/wiki/topics", body=payload, retryable=True
        )

    async def get_wiki_topic_by_slug(
        self, slug: str, *, include_stale: bool | None = None
    ) -> dict[str, Any]:
        encoded = urllib.parse.quote(slug, safe="")
        return await self._request(
            "GET",
            f"/wiki/topics/{encoded}",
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
            "POST", "/citations/verify", body=payload, retryable=True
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
            "/compliance/obligations",
            body=payload,
            retryable=True,
        )

    async def assess_regulatory_impact(
        self,
        *,
        date_a: str,
        date_b: str,
        node_uri: str | None = None,
        doc_uri: str | None = None,
        entity_profile: EntityProfile | Mapping[str, Any] | None = None,
        entity_profile_id: str | None = None,
        project_id: str | None = None,
        domains: Sequence[str] | None = None,
    ) -> AssessRegulatoryImpactResponse:
        # tenant_org_id is strictly server-bound and never accepted here.
        payload = _build_assess_regulatory_impact_payload(
            date_a=date_a,
            date_b=date_b,
            node_uri=node_uri,
            doc_uri=doc_uri,
            entity_profile=entity_profile,
            entity_profile_id=entity_profile_id,
            project_id=project_id,
            domains=domains,
        )
        return await self._request(
            "POST",
            "/compliance/impact",
            body=payload,
            retryable=True,
        )

    async def subscribe_changes(
        self,
        *,
        domains: Sequence[str] | None = None,
        webhook_url: str | None = None,
        doc_uris: Sequence[str] | None = None,
        entity_profile_id: str | None = None,
        subscription_scope: WatchSubscriptionScope | None = None,
        delivery_mode: WatchDeliveryMode | None = None,
    ) -> SubscribeChangesResponse:
        # tenant_org_id is strictly server-bound and never accepted here.
        payload = _build_subscribe_changes_payload(
            domains=domains,
            webhook_url=webhook_url,
            doc_uris=doc_uris,
            entity_profile_id=entity_profile_id,
            subscription_scope=subscription_scope,
            delivery_mode=delivery_mode,
        )
        return await self._request(
            "POST", "/watch/subscriptions", body=payload, retryable=False
        )

    async def list_watch_subscriptions(self) -> dict[str, Any]:
        return await self._request("GET", "/watch/subscriptions", retryable=True)

    async def delete_watch_subscription(
        self, subscription_id: str
    ) -> dict[str, Any]:
        encoded = urllib.parse.quote(subscription_id, safe="")
        return await self._request(
            "DELETE", f"/watch/subscriptions/{encoded}", retryable=True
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
        return await self._request("POST", "/feedback", body=payload, retryable=False)

    async def list_annotations(self) -> list[TenantAnnotation]:
        return await self._request("GET", "/annotations", retryable=True)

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
            "POST", "/annotations", body=payload, retryable=False
        )

    async def delete_annotation(self, annotation_id: str) -> dict[str, Any]:
        encoded = urllib.parse.quote(annotation_id, safe="")
        return await self._request(
            "DELETE", f"/annotations/{encoded}", retryable=True
        )

    async def get_entitlements(self) -> LawEntitlementsResponse:
        return await self._request("GET", "/entitlements", retryable=True)

    async def check_business_risk(
        self,
        *,
        tax_code: str,
        include_industries: bool | None = None,
        include_fuzzy_matches: bool | None = None,
        force_refresh: bool | None = None,
    ) -> CheckBusinessRiskOutput:
        # Strictly JSON POST body; tax codes are never sent in query strings.
        payload = _build_check_business_risk_payload(
            tax_code=tax_code,
            include_industries=include_industries,
            include_fuzzy_matches=include_fuzzy_matches,
            force_refresh=force_refresh,
        )
        return await self._request(
            "POST", "/risk/lookup", body=payload, retryable=True
        )

    async def check_invoice_vendor_risk(
        self,
        *,
        tax_code: str,
        invoice_date: str,
        invoice_amount_vnd: int | float | None = None,
        same_day_total_vnd: int | float | None = None,
        invoice_type: InvoiceType | None = None,
    ) -> CheckInvoiceVendorRiskOutput:
        payload = _build_check_invoice_vendor_risk_payload(
            tax_code=tax_code,
            invoice_date=invoice_date,
            invoice_amount_vnd=invoice_amount_vnd,
            same_day_total_vnd=same_day_total_vnd,
            invoice_type=invoice_type,
        )
        return await self._request(
            "POST", "/risk/invoice-check", body=payload, retryable=True
        )

    async def list_mst_watchlist(
        self,
        *,
        limit: int | None = None,
        offset: int | None = None,
    ) -> ListMstWatchlistResponse:
        query = _build_list_mst_watchlist_query(limit=limit, offset=offset)
        return await self._request(
            "GET",
            "/risk/watchlist",
            query=query or None,
            retryable=True,
        )

    async def add_mst_watchlist(
        self,
        *,
        items: Sequence[AddMstWatchlistItemInput | Mapping[str, Any]],
        subscription_id: str | None = None,
    ) -> AddMstWatchlistResponse:
        payload = _build_add_mst_watchlist_payload(
            items=items,
            subscription_id=subscription_id,
        )
        return await self._request(
            "POST", "/risk/watchlist", body=payload, retryable=False
        )

    async def delete_mst_watchlist_item(
        self, item_id: str
    ) -> DeleteMstWatchlistItemResponse:
        validated_id = _validate_uuid(item_id, field_name="item_id")
        return await self._request(
            "DELETE", f"/risk/watchlist/{validated_id}", retryable=True
        )

    async def create_business_risk_correction(
        self,
        *,
        tax_code: str,
        evidence_note: str,
        target_record_id: str | None = None,
        reinstatement_notice_number: str | None = None,
    ) -> CreateBusinessRiskCorrectionResponse:
        payload = _build_create_business_risk_correction_payload(
            tax_code=tax_code,
            evidence_note=evidence_note,
            target_record_id=target_record_id,
            reinstatement_notice_number=reinstatement_notice_number,
        )
        return await self._request(
            "POST", "/risk/corrections", body=payload, retryable=False
        )

    async def search_hs_codes(
        self,
        *,
        q: str | None = None,
        chapter: str | None = None,
        level: HsCodeLevel | int | None = None,
        regime: HsTariffRegime | str | None = None,
        as_of: str | None = None,
        page: int | None = None,
        limit: int | None = None,
    ) -> HsCodeSearchResponse:
        query = _build_hs_code_search_params(
            q=q,
            chapter=chapter,
            level=level,
            regime=regime,
            as_of=as_of,
            page=page,
            limit=limit,
        )
        return await self._request(
            "GET",
            "/hs-codes",
            query=query or None,
            retryable=True,
        )

    async def get_hs_code_detail(
        self,
        code: str,
        *,
        regime: HsTariffRegime | str | None = None,
        as_of: str | None = None,
    ) -> HsCodeDetail:
        normalized_code = _validate_hs_code(code, field_name="code")
        query = _build_hs_code_detail_query(regime=regime, as_of=as_of)
        return await self._request(
            "GET",
            f"/hs-codes/{normalized_code}",
            query=query or None,
            retryable=True,
        )

    async def calculate_hs_tariff(
        self,
        *,
        hs_code: str,
        cif_value: float | int,
        currency: HsTariffCurrency | str = "VND",
        exchange_rate_vnd: float | int | None = None,
        regime: HsTariffRegime | str = "MFN",
        vat_rate_pct: float | int | None = None,
        sct_rate_pct: float | int | None = None,
        as_of: str | None = None,
    ) -> HsTariffCalculateResponse:
        payload = _build_hs_tariff_calculate_payload(
            hs_code=hs_code,
            cif_value=cif_value,
            currency=currency,
            exchange_rate_vnd=exchange_rate_vnd,
            regime=regime,
            vat_rate_pct=vat_rate_pct,
            sct_rate_pct=sct_rate_pct,
            as_of=as_of,
        )
        return await self._request(
            "POST",
            "/hs-codes/calculate",
            body=payload,
            retryable=True,
        )

    async def search_procedures(
        self,
        *,
        q: str | None = None,
        level: ProcedureLevel | str | None = None,
        agency_code: str | None = None,
        category: str | None = None,
        full_process: bool | None = None,
        page: int | None = None,
        page_size: int | None = None,
    ) -> ProcedureSearchResponse:
        query = _build_procedure_search_params(
            q=q,
            level=level,
            agency_code=agency_code,
            category=category,
            full_process=full_process,
            page=page,
            page_size=page_size,
        )
        return await self._request(
            "GET",
            "/procedures",
            query=query or None,
            retryable=True,
        )

    async def get_procedure(
        self,
        code_or_slug: str,
        *,
        as_of_date: str | None = None,
    ) -> ProcedureDetail:
        validated = _validate_procedure_code_or_slug(code_or_slug)
        query: dict[str, Any] | None = None
        if as_of_date is not None:
            query = {
                "as_of_date": _validate_iso_date(
                    as_of_date, field_name="as_of_date"
                )
            }
        encoded = urllib.parse.quote(validated, safe="")
        return await self._request(
            "GET",
            f"/procedures/{encoded}",
            query=query,
            retryable=True,
        )

    async def get_openapi_spec(self) -> dict[str, Any]:
        return await self._request("GET", "/openapi.json", retryable=True)


class AsyncDosLawMcpClient(_AsyncHttpBase):
    """Zero-dependency async Streamable HTTP MCP 2025-03-26 client for api.dos.ai/mcp/law."""

    def __init__(
        self,
        api_key: str,
        *,
        endpoint: str = DEFAULT_MCP_URL,
        protocol_version: str = MCP_PROTOCOL_VERSION,
        client_name: str = "dos-law",
        client_version: str = "0.56.0",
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
        # Session state is only touched between awaits on the event loop, so unlike
        # the sync client it needs no lock.
        self._session_id: str | None = None
        self._session_generation = 0

    async def __aenter__(self) -> AsyncDosLawMcpClient:
        return self

    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: Any,
    ) -> None:
        await self.aclose()

    def _reset_session(self) -> tuple[str | None, int]:
        self._session_id = None
        self._session_generation += 1
        return None, self._session_generation

    def _capture_session(self) -> tuple[str | None, int]:
        return self._session_id, self._session_generation

    def _apply_session_from_response(
        self,
        status: int,
        returned_session: str,
        sent_session_id: str | None,
        sent_generation: int,
    ) -> None:
        if status == 404:
            if (
                sent_session_id is not None
                and self._session_generation == sent_generation
                and self._session_id == sent_session_id
            ):
                self._session_id = None
                self._session_generation += 1
            return
        if returned_session and self._session_generation == sent_generation:
            self._session_id = returned_session

    def _build_headers(self, sent_session_id: str | None = None) -> dict[str, str]:
        headers: dict[str, str] = {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "MCP-Protocol-Version": self._protocol_version,
        }
        if sent_session_id:
            headers["Mcp-Session-Id"] = sent_session_id
        return headers

    async def _notify(
        self, method: str, params: Mapping[str, Any] | None = None
    ) -> None:
        envelope: dict[str, Any] = {
            "jsonrpc": "2.0",
            "method": method,
        }
        if params is not None:
            envelope["params"] = dict(params)

        sent_session_id, sent_generation = self._capture_session()
        response = await _invoke_transport(
            self._transport,
            "POST",
            self._endpoint,
            self._build_headers(sent_session_id),
            json.dumps(envelope).encode("utf-8"),
            self._timeout,
        )
        lower_headers = {k.lower(): v for k, v in response.headers.items()}
        returned_session = str(lower_headers.get("mcp-session-id", "")).strip()
        self._apply_session_from_response(
            response.status, returned_session, sent_session_id, sent_generation
        )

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

        # Reset once per logical initialize call so retries never clear a newer
        # session started concurrently by another initialize.
        init_session = self._reset_session() if method == "initialize" else None
        sent_session_id: str | None = None
        sent_generation = 0

        def headers_for_attempt() -> dict[str, str]:
            nonlocal sent_session_id, sent_generation
            sent_session_id, sent_generation = (
                init_session if init_session is not None else self._capture_session()
            )
            return self._build_headers(sent_session_id)

        def apply_session(status: int, lower_headers: dict[str, str]) -> None:
            returned_session = str(lower_headers.get("mcp-session-id", "")).strip()
            self._apply_session_from_response(
                status, returned_session, sent_session_id, sent_generation
            )

        response, lower_headers, _ = await self._send_with_retry(
            "POST",
            self._endpoint,
            headers_for_attempt,
            encoded_body,
            retryable=retryable,
            on_headers=apply_session,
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

    async def assess_regulatory_impact(
        self,
        *,
        date_a: str,
        date_b: str,
        node_uri: str | None = None,
        doc_uri: str | None = None,
        entity_profile: EntityProfile | Mapping[str, Any] | None = None,
        entity_profile_id: str | None = None,
        project_id: str | None = None,
        domains: Sequence[str] | None = None,
    ) -> Any:
        # tenant_org_id is strictly server-bound and never accepted here.
        args = _build_assess_regulatory_impact_payload(
            date_a=date_a,
            date_b=date_b,
            node_uri=node_uri,
            doc_uri=doc_uri,
            entity_profile=entity_profile,
            entity_profile_id=entity_profile_id,
            project_id=project_id,
            domains=domains,
        )
        return await self.call_tool("assess_regulatory_impact", args)

    async def subscribe_changes(
        self,
        *,
        domains: Sequence[str] | None = None,
        webhook_url: str | None = None,
        doc_uris: Sequence[str] | None = None,
        entity_profile_id: str | None = None,
        subscription_scope: WatchSubscriptionScope | None = None,
        delivery_mode: WatchDeliveryMode | None = None,
    ) -> Any:
        args = _build_subscribe_changes_payload(
            domains=domains,
            webhook_url=webhook_url,
            doc_uris=doc_uris,
            entity_profile_id=entity_profile_id,
            subscription_scope=subscription_scope,
            delivery_mode=delivery_mode,
        )
        return await self.call_tool("subscribe_changes", args)

    async def check_business_risk(
        self,
        *,
        tax_code: str,
        include_industries: bool | None = None,
        include_fuzzy_matches: bool | None = None,
        force_refresh: bool | None = None,
    ) -> Any:
        args = _build_check_business_risk_payload(
            tax_code=tax_code,
            include_industries=include_industries,
            include_fuzzy_matches=include_fuzzy_matches,
            force_refresh=force_refresh,
        )
        return await self.call_tool("check_business_risk", args)

    async def check_invoice_vendor_risk(
        self,
        *,
        tax_code: str,
        invoice_date: str,
        invoice_amount_vnd: int | float | None = None,
        same_day_total_vnd: int | float | None = None,
        invoice_type: InvoiceType | None = None,
    ) -> Any:
        args = _build_check_invoice_vendor_risk_payload(
            tax_code=tax_code,
            invoice_date=invoice_date,
            invoice_amount_vnd=invoice_amount_vnd,
            same_day_total_vnd=same_day_total_vnd,
            invoice_type=invoice_type,
        )
        return await self.call_tool("check_invoice_vendor_risk", args)

    async def search_precedents(
        self,
        *,
        q: str | None = None,
        domain: CaseLawDomain | None = None,
        status: CaseLawStatus | None = None,
        year: int | None = None,
        doc_uri: str | None = None,
        page: int | None = None,
        limit: int | None = None,
    ) -> Any:
        args = _build_case_law_search_params(
            q=q,
            domain=domain,
            status=status,
            year=year,
            doc_uri=doc_uri,
            page=page,
            limit=limit,
        )
        return await self.call_tool("search_precedents", args)

    async def get_precedent(self, *, slug: str) -> Any:
        validated_slug = _validate_case_law_slug(slug)
        return await self.call_tool("get_precedent", {"slug": validated_slug})

    async def search_templates(
        self,
        *,
        q: str | None = None,
        domain: str | None = None,
        source_type: TemplateSourceFilter | None = None,
        status: TemplateStatusFilter | None = None,
        as_of_date: str | None = None,
        page: int | None = None,
        limit: int | None = None,
    ) -> Any:
        args = _build_list_templates_params(
            q=q,
            domain=domain,
            source_type=source_type,
            status=status,
            as_of_date=as_of_date,
            page=page,
            limit=limit,
        )
        return await self.call_tool("search_templates", args)

    async def get_template(self, id: str, *, as_of_date: str | None = None) -> Any:
        validated_id = _validate_template_id(id)
        args: dict[str, Any] = {"id": validated_id}
        if as_of_date is not None:
            args["as_of_date"] = _validate_iso_date(
                as_of_date, field_name="as_of_date"
            )
        return await self.call_tool("get_template", args)

    async def search_hs_codes(
        self,
        query: str,
        *,
        chapter: str | None = None,
        level: HsCodeLevel | int | None = None,
        regime: HsTariffRegime | str | None = None,
        as_of: str | None = None,
        limit: int | None = None,
    ) -> Any:
        args = _build_hs_code_mcp_search_args(
            query,
            chapter=chapter,
            level=level,
            regime=regime,
            as_of=as_of,
            limit=limit,
        )
        return await self.call_tool("search_hs_codes", args)

    async def get_hs_tariff(
        self,
        hs_code: str,
        *,
        regime: HsTariffRegime | str | None = None,
        as_of: str | None = None,
    ) -> Any:
        args = _build_hs_tariff_mcp_get_args(
            hs_code,
            regime=regime,
            as_of=as_of,
        )
        return await self.call_tool("get_hs_tariff", args)

    async def search_procedures(
        self,
        *,
        q: str | None = None,
        level: ProcedureLevel | str | None = None,
        agency_code: str | None = None,
        category: str | None = None,
        full_process: bool | None = None,
        page: int | None = None,
        page_size: int | None = None,
    ) -> Any:
        args = _build_procedure_search_params(
            q=q,
            level=level,
            agency_code=agency_code,
            category=category,
            full_process=full_process,
            page=page,
            page_size=page_size,
        )
        return await self.call_tool("search_procedures", args)

    async def get_procedure(
        self,
        code_or_slug: str,
        *,
        as_of_date: str | None = None,
    ) -> Any:
        validated = _validate_procedure_code_or_slug(code_or_slug)
        args: dict[str, Any] = {"code_or_slug": validated}
        if as_of_date is not None:
            args["as_of_date"] = _validate_iso_date(
                as_of_date, field_name="as_of_date"
            )
        return await self.call_tool("get_procedure", args)

    async def screen_decree_141(self, params: Mapping[str, Any]) -> Any:
        mode = params.get("mode")
        if mode not in ("hkd_einvoice", "sme_cit_exemption"):
            raise ValueError(
                "screen_decree_141 requires mode to be 'hkd_einvoice' or 'sme_cit_exemption'"
            )
        revenue = params.get("annual_revenue_vnd")
        if (
            isinstance(revenue, bool)
            or not isinstance(revenue, int)
            or revenue < 0
            or revenue > 1_000_000_000_000
        ):
            raise ValueError(
                "screen_decree_141 annual_revenue_vnd must be an int between 0 and 1,000,000,000,000"
            )
        return await self.call_tool("screen_decree_141", dict(params))

    async def screen_decree_441(self, params: Mapping[str, Any]) -> Any:
        mode = params.get("mode")
        if mode not in ("cit_incentive", "cash_exception"):
            raise ValueError(
                "screen_decree_441 requires mode to be 'cit_incentive' or 'cash_exception'"
            )
        return await self.call_tool("screen_decree_441", dict(params))

    async def check_vat_2027(
        self,
        *,
        category: VatCutoverCategory | str,
        supply_date: str,
        invoice_date: str,
        transaction_type: VatTransactionType | str | None = None,
        tax_method: VatTaxMethod | str | None = None,
        net_amount_vnd: int | float | None = None,
        locale: LegalLocale | str | None = None,
    ) -> Any:
        if category not in VAT_CUTOVER_CATEGORIES:
            raise ValueError(
                f"check_vat_2027 category must be one of: {', '.join(VAT_CUTOVER_CATEGORIES)}"
            )
        args: dict[str, Any] = {
            "category": category,
            "supply_date": _validate_iso_date(supply_date, field_name="supply_date"),
            "invoice_date": _validate_iso_date(invoice_date, field_name="invoice_date"),
        }
        if transaction_type is not None:
            if transaction_type not in VAT_TRANSACTION_TYPES:
                raise ValueError(
                    f"check_vat_2027 transaction_type must be one of: {', '.join(VAT_TRANSACTION_TYPES)}"
                )
            args["transaction_type"] = transaction_type
        if tax_method is not None:
            if tax_method not in VAT_TAX_METHODS:
                raise ValueError(
                    f"check_vat_2027 tax_method must be one of: {', '.join(VAT_TAX_METHODS)}"
                )
            args["tax_method"] = tax_method
        if net_amount_vnd is not None:
            if (
                isinstance(net_amount_vnd, bool)
                or not isinstance(net_amount_vnd, (int, float))
                or not math.isfinite(net_amount_vnd)
                or net_amount_vnd < 0
                or net_amount_vnd > 1_000_000_000_000
            ):
                raise ValueError(
                    "check_vat_2027 net_amount_vnd must be a finite number between 0 and 1,000,000,000,000"
                )
            args["net_amount_vnd"] = net_amount_vnd
        if locale is not None:
            if locale not in ("vi", "en"):
                raise ValueError("check_vat_2027 locale must be 'vi' or 'en'")
            args["locale"] = locale
        return await self.call_tool("check_vat_2027", args)

    async def check_pit_bhxh_2026(
        self,
        *,
        as_of_date: str,
        gross_salary_vnd: int | float,
        worker_type: PitBhxhWorkerType | str | None = None,
        tax_residency: PitTaxResidency | str | None = None,
        region: PitBhxhRegion | str | None = None,
        insurance_salary_vnd: int | float | None = None,
        dependents_count: int | None = None,
        payments_per_month: int | None = None,
        has_valid_pit_commitment: bool | None = None,
        individual_withholding_request: bool | None = None,
        locale: LegalLocale | str | None = None,
    ) -> Any:
        if (
            isinstance(gross_salary_vnd, bool)
            or not isinstance(gross_salary_vnd, (int, float))
            or not math.isfinite(gross_salary_vnd)
            or gross_salary_vnd < 0
            or gross_salary_vnd > 10_000_000_000
        ):
            raise ValueError(
                "check_pit_bhxh_2026 gross_salary_vnd must be a finite number between 0 and 10,000,000,000"
            )
        args: dict[str, Any] = {
            "as_of_date": _validate_iso_date(as_of_date, field_name="as_of_date"),
            "gross_salary_vnd": gross_salary_vnd,
        }
        if worker_type is not None:
            if worker_type not in PIT_BHXH_WORKER_TYPES:
                raise ValueError(
                    f"check_pit_bhxh_2026 worker_type must be one of: {', '.join(PIT_BHXH_WORKER_TYPES)}"
                )
            args["worker_type"] = worker_type
        if tax_residency is not None:
            if tax_residency not in PIT_TAX_RESIDENCIES:
                raise ValueError(
                    f"check_pit_bhxh_2026 tax_residency must be one of: {', '.join(PIT_TAX_RESIDENCIES)}"
                )
            args["tax_residency"] = tax_residency
        if region is not None:
            if region not in PIT_BHXH_REGIONS:
                raise ValueError(
                    f"check_pit_bhxh_2026 region must be one of: {', '.join(PIT_BHXH_REGIONS)}"
                )
            args["region"] = region
        if insurance_salary_vnd is not None:
            if (
                isinstance(insurance_salary_vnd, bool)
                or not isinstance(insurance_salary_vnd, (int, float))
                or not math.isfinite(insurance_salary_vnd)
                or insurance_salary_vnd < 0
                or insurance_salary_vnd > 10_000_000_000
            ):
                raise ValueError(
                    "check_pit_bhxh_2026 insurance_salary_vnd must be a finite number between 0 and 10,000,000,000"
                )
            args["insurance_salary_vnd"] = insurance_salary_vnd
        if dependents_count is not None:
            if (
                isinstance(dependents_count, bool)
                or not isinstance(dependents_count, int)
                or dependents_count < 0
                or dependents_count > 20
            ):
                raise ValueError(
                    "check_pit_bhxh_2026 dependents_count must be an int between 0 and 20"
                )
            args["dependents_count"] = dependents_count
        if payments_per_month is not None:
            if (
                isinstance(payments_per_month, bool)
                or not isinstance(payments_per_month, int)
                or payments_per_month < 1
                or payments_per_month > 31
            ):
                raise ValueError(
                    "check_pit_bhxh_2026 payments_per_month must be an int between 1 and 31"
                )
            args["payments_per_month"] = payments_per_month
        if has_valid_pit_commitment is not None:
            if not isinstance(has_valid_pit_commitment, bool):
                raise ValueError(
                    "check_pit_bhxh_2026 has_valid_pit_commitment must be a bool"
                )
            args["has_valid_pit_commitment"] = has_valid_pit_commitment
        if individual_withholding_request is not None:
            if not isinstance(individual_withholding_request, bool):
                raise ValueError(
                    "check_pit_bhxh_2026 individual_withholding_request must be a bool"
                )
            args["individual_withholding_request"] = individual_withholding_request
        if locale is not None:
            if locale not in ("vi", "en"):
                raise ValueError("check_pit_bhxh_2026 locale must be 'vi' or 'en'")
            args["locale"] = locale
        return await self.call_tool("check_pit_bhxh_2026", args)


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
        domains=a.get("domains"),
        webhook_url=a.get("webhook_url"),
        doc_uris=a.get("doc_uris"),
        entity_profile_id=a.get("entity_profile_id"),
        subscription_scope=a.get("subscription_scope"),
        delivery_mode=a.get("delivery_mode"),
    ),
    "assess_regulatory_impact": lambda c, a: c.assess_regulatory_impact(
        date_a=a["date_a"],
        date_b=a["date_b"],
        node_uri=a.get("node_uri"),
        doc_uri=a.get("doc_uri"),
        entity_profile=a.get("entity_profile"),
        entity_profile_id=a.get("entity_profile_id"),
        project_id=a.get("project_id"),
        domains=a.get("domains"),
    ),
    "search_precedents": lambda c, a: c.search_case_law_precedents(
        q=a.get("q"),
        domain=a.get("domain"),
        status=a.get("status"),
        year=a.get("year"),
        doc_uri=a.get("doc_uri"),
        page=a.get("page"),
        limit=a.get("limit"),
    ),
    "get_precedent": lambda c, a: c.get_case_law_precedent(
        slug=a["slug"],
    ),
    "search_templates": lambda c, a: c.list_templates(
        q=a.get("q"),
        domain=a.get("domain"),
        source_type=a.get("source_type"),
        status=a.get("status"),
        as_of_date=a.get("as_of_date"),
        page=a.get("page"),
        limit=a.get("limit"),
    ),
    "get_template": lambda c, a: c.get_template_by_id(
        a["id"],
        as_of_date=a.get("as_of_date"),
    ),
    "check_business_risk": lambda c, a: c.check_business_risk(
        tax_code=a["tax_code"],
        include_industries=a.get("include_industries"),
        include_fuzzy_matches=a.get("include_fuzzy_matches"),
        force_refresh=a.get("force_refresh"),
    ),
    "check_invoice_vendor_risk": lambda c, a: c.check_invoice_vendor_risk(
        tax_code=a["tax_code"],
        invoice_date=a["invoice_date"],
        invoice_amount_vnd=a.get("invoice_amount_vnd"),
        same_day_total_vnd=a.get("same_day_total_vnd"),
        invoice_type=a.get("invoice_type"),
    ),
    "search_hs_codes": lambda c, a: c.search_hs_codes(
        q=a["query"],
        chapter=a.get("chapter"),
        level=a.get("level"),
        regime=a.get("regime"),
        as_of=a.get("as_of"),
        limit=a.get("limit"),
    ),
    "get_hs_tariff": lambda c, a: c.get_hs_code_detail(
        a["hs_code"],
        regime=a.get("regime"),
        as_of=a.get("as_of"),
    ),
    "search_procedures": lambda c, a: c.search_procedures(
        q=a.get("q"),
        level=a.get("level"),
        agency_code=a.get("agency_code"),
        category=a.get("category"),
        full_process=a.get("full_process"),
        page=a.get("page"),
        page_size=a.get("page_size"),
    ),
    "get_procedure": lambda c, a: c.get_procedure(
        a["code_or_slug"],
        as_of_date=a.get("as_of_date"),
    ),
}


async def async_execute_law_tool(
    client: AsyncDosLawClient,
    name: str,
    arguments: Mapping[str, Any],
    *,
    include_paid: bool = True,
    read_only_only: bool = False,
    include_business_risk: bool = True,
    include_regulatory_impact: bool = True,
    include_case_law: bool = True,
    include_templates: bool = True,
    include_hs_tariff: bool = True,
    include_procedures: bool = True,
    include_compliance_screeners: bool = True,
    names: Sequence[LawToolName] | None = None,
) -> Any:
    """Async counterpart of `execute_law_tool` with policy filters and tenant_org_id guard."""
    allowed = {
        item["name"]
        for item in get_law_tool_definitions(
            include_paid=include_paid,
            read_only_only=read_only_only,
            include_business_risk=include_business_risk,
            include_regulatory_impact=include_regulatory_impact,
            include_case_law=include_case_law,
            include_templates=include_templates,
            include_hs_tariff=include_hs_tariff,
            include_procedures=include_procedures,
            include_compliance_screeners=include_compliance_screeners,
            names=names,
        )
    }
    if name not in allowed:
        raise ValueError(f"Disallowed or unknown DOS Law tool: {name}")

    if name == "assess_regulatory_impact" and "tenant_org_id" in arguments:
        raise ValueError(
            "tenant_org_id is strictly server-bound and must not be provided."
        )

    if name in (
        "screen_decree_141",
        "screen_decree_441",
        "check_vat_2027",
        "check_pit_bhxh_2026",
    ):
        raise ValueError(
            f"Tool '{name}' is an MCP-only compliance screener; invoke it via AsyncDosLawMcpClient (https://api.dos.ai/mcp/law)."
        )

    handler = _ASYNC_TOOL_DISPATCH.get(name)
    if handler is None:
        raise ValueError(f"Unsupported DOS Law tool: {name}")
    return await handler(client, arguments)
