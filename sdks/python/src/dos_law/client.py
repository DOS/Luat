from __future__ import annotations

import json
import math
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any, Callable, Mapping, Sequence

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


@dataclass(frozen=True)
class HttpResponse:
    status: int
    headers: Mapping[str, str]
    body: bytes


HttpTransport = Callable[
    [str, str, Mapping[str, str], bytes | None, float], HttpResponse
]


class DosLawApiError(RuntimeError):
    def __init__(
        self,
        message: str,
        status: int,
        body: Any,
        code: str | None = None,
        request_id: str | None = None,
        error_type: str | None = None,
        retry_after_seconds: int | None = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.body = body
        self.code = code
        self.request_id = request_id
        self.error_type = error_type
        self.retry_after_seconds = retry_after_seconds


def _default_transport(
    method: str,
    url: str,
    headers: Mapping[str, str],
    body: bytes | None,
    timeout: float,
) -> HttpResponse:
    req = urllib.request.Request(
        url, data=body, headers=dict(headers), method=method
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return HttpResponse(
                status=resp.status,
                headers={k.lower(): v for k, v in resp.headers.items()},
                body=resp.read(),
            )
    except urllib.error.HTTPError as exc:
        return HttpResponse(
            status=exc.code,
            headers={k.lower(): v for k, v in exc.headers.items()},
            body=exc.read(),
        )


DEFAULT_MAX_RETRIES = 2
MAX_ALLOWED_RETRIES = 5
DEFAULT_RETRY_BASE_DELAY = 0.25
DEFAULT_RETRY_MAX_DELAY = 10.0


def _validate_retry_config(
    max_retries: int, retry_base_delay: float, retry_max_delay: float
) -> None:
    if (
        isinstance(max_retries, bool)
        or not isinstance(max_retries, int)
        or max_retries < 0
        or max_retries > MAX_ALLOWED_RETRIES
    ):
        raise ValueError(
            f"max_retries must be an integer between 0 and {MAX_ALLOWED_RETRIES}"
        )
    if not math.isfinite(retry_base_delay) or retry_base_delay < 0:
        raise ValueError("retry_base_delay must be a non-negative finite number")
    if not math.isfinite(retry_max_delay) or retry_max_delay < 0:
        raise ValueError("retry_max_delay must be a non-negative finite number")


def _compute_retry_delay_seconds(
    attempt: int,
    retry_after_seconds: int | None,
    base_delay: float,
    max_delay: float,
) -> float | None:
    if retry_after_seconds is not None:
        return None if retry_after_seconds > max_delay else float(retry_after_seconds)
    return min(base_delay * (2**attempt), max_delay)


def _clean_optional_str(value: str | None) -> str | None:
    """Trim an optional string filter and collapse blank values to None."""
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned if cleaned else None


def _validate_jurisdiction_filters(
    scope: JurisdictionScope | None,
    province: str | None,
) -> str | None:
    """Validate jurisdiction scope/province filters and normalize non-empty province values."""
    cleaned = _clean_optional_str(province)
    if cleaned is None:
        return None
    if scope == "central":
        raise ValueError('province filter cannot be combined with scope="central".')
    return cleaned


def _build_search_laws_payload(
    *,
    query: str,
    domains: Sequence[str] | None,
    as_of_date: str | None,
    min_tier: QualityTier | None,
    limit: int | None,
    scope: JurisdictionScope | None,
    province: str | None,
    doc_type: CatalogDocTypeInput | None = None,
    status: EffectivenessStatus | None = None,
    issuer: str | None = None,
    year: int | None = None,
    search_in: SearchInScope | None = None,
) -> dict[str, Any]:
    """Build a validated request/tool payload for search_laws."""
    cleaned_province = _validate_jurisdiction_filters(scope, province)
    payload: dict[str, Any] = {"query": query}
    if domains is not None:
        payload["domains"] = list(domains)
    for key, value in (
        ("as_of_date", as_of_date),
        ("min_tier", min_tier),
        ("scope", scope),
        ("province", cleaned_province),
        ("doc_type", doc_type),
        ("status", status),
        ("issuer", issuer),
        ("search_in", search_in),
    ):
        cleaned = _clean_optional_str(value)
        if cleaned is not None:
            payload[key] = cleaned
    for key, int_value in (("limit", limit), ("year", year)):
        if int_value is not None:
            payload[key] = int_value
    return payload


def _build_browse_catalog_query(
    *,
    domain: str | None,
    doc_type: CatalogDocTypeInput | None,
    as_of_date: str | None,
    status: EffectivenessStatus | None,
    issuer: str | None,
    year: int | None,
    sort: BrowseCatalogSort | None,
    page: int | None,
    limit: int | None,
    scope: JurisdictionScope | None,
    province: str | None,
) -> dict[str, Any]:
    """Build a validated query dict for GET /v1/laws/catalog."""
    cleaned_province = _validate_jurisdiction_filters(scope, province)
    return {
        "domain": domain,
        "doc_type": doc_type,
        "as_of_date": as_of_date,
        "status": status,
        "issuer": issuer,
        "year": year,
        "sort": sort,
        "page": page,
        "limit": limit,
        "scope": scope,
        "province": cleaned_province,
    }


class DosLawClient:
    def __init__(
        self,
        api_key: str,
        *,
        base_url: str = "https://law.dos.ai",
        timeout: float = 30.0,
        max_retries: int = DEFAULT_MAX_RETRIES,
        retry_base_delay: float = DEFAULT_RETRY_BASE_DELAY,
        retry_max_delay: float = DEFAULT_RETRY_MAX_DELAY,
        sleep: Callable[[float], None] | None = None,
        transport: HttpTransport | None = None,
    ) -> None:
        if not api_key:
            raise ValueError("DosLawClient requires a non-empty api_key (dos_sk_...)")
        _validate_retry_config(max_retries, retry_base_delay, retry_max_delay)
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout
        self._max_retries = max_retries
        self._retry_base_delay = retry_base_delay
        self._retry_max_delay = retry_max_delay
        self._sleep = sleep or time.sleep
        self._transport = transport or _default_transport

    def _request(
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

        attempt = 0
        while True:
            response = self._transport(method, url, headers, payload_bytes, self._timeout)
            parsed: Any = None
            if response.body:
                try:
                    parsed = json.loads(response.body.decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError):
                    parsed = response.body.decode("utf-8", errors="replace")

            if response.status < 200 or response.status >= 300:
                err_obj = parsed.get("error") if isinstance(parsed, dict) else None
                lower_headers = {k.lower(): v for k, v in response.headers.items()}
                header_request_id = lower_headers.get("x-request-id")
                if isinstance(header_request_id, str):
                    header_request_id = header_request_id.strip() or None
                raw_retry_after = lower_headers.get("retry-after")
                retry_after_seconds: int | None = None
                if isinstance(raw_retry_after, str) and raw_retry_after.strip().isdigit():
                    retry_after_seconds = int(raw_retry_after.strip())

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
                        self._sleep(delay)
                        attempt += 1
                        continue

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

    def search_laws(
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
        return self._request("POST", "/v1/laws/search", body=payload, retryable=True)

    def browse_catalog(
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
        return self._request(
            "GET",
            "/v1/laws/catalog",
            query=query,
            retryable=True,
        )

    def get_article(
        self, *, node_uri: str, as_of_date: str | None = None
    ) -> dict[str, Any]:
        return self._request(
            "GET",
            "/v1/laws/article",
            query={"node_uri": node_uri, "as_of_date": as_of_date},
            retryable=True,
        )

    def get_law_as_of(
        self,
        *,
        doc_uri: str,
        as_of_date: str,
        locale: LegalLocale | None = None,
    ) -> dict[str, Any]:
        return self._request(
            "GET",
            "/v1/laws/as-of",
            query={"doc_uri": doc_uri, "as_of_date": as_of_date, "locale": locale},
            retryable=True,
        )

    def check_effectiveness(
        self, *, doc_uri_or_node_uri: str, as_of_date: str
    ) -> dict[str, Any]:
        return self._request(
            "POST",
            "/v1/laws/effectiveness",
            body={
                "doc_uri_or_node_uri": doc_uri_or_node_uri,
                "as_of_date": as_of_date,
            },
            retryable=True,
        )

    def compare_versions(
        self, *, node_uri: str, date_a: str, date_b: str
    ) -> dict[str, Any]:
        return self._request(
            "POST",
            "/v1/laws/compare",
            body={"node_uri": node_uri, "date_a": date_a, "date_b": date_b},
            retryable=True,
        )

    def get_related_laws(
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
        return self._request("POST", "/v1/laws/related", body=payload, retryable=True)

    def get_recent_changes(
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
        return self._request(
            "POST", "/v1/laws/recent-changes", body=payload, retryable=True
        )

    def get_wiki_topic(
        self, *, slug_or_query: str, include_stale: bool | None = None
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"slug_or_query": slug_or_query}
        if include_stale is not None:
            payload["include_stale"] = include_stale
        return self._request("POST", "/v1/wiki/topics", body=payload, retryable=True)

    def get_wiki_topic_by_slug(
        self, slug: str, *, include_stale: bool | None = None
    ) -> dict[str, Any]:
        encoded = urllib.parse.quote(slug, safe="")
        return self._request(
            "GET",
            f"/v1/wiki/topics/{encoded}",
            query={"include_stale": include_stale},
            retryable=True,
        )

    def verify_citation(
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
        return self._request(
            "POST", "/v1/citations/verify", body=payload, retryable=True
        )

    def check_obligations(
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
        return self._request(
            "POST",
            "/v1/compliance/obligations",
            body=payload,
            retryable=True,
        )

    def subscribe_changes(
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
        return self._request(
            "POST", "/v1/watch/subscriptions", body=payload, retryable=False
        )

    def list_watch_subscriptions(self) -> dict[str, Any]:
        return self._request("GET", "/v1/watch/subscriptions", retryable=True)

    def delete_watch_subscription(self, subscription_id: str) -> dict[str, Any]:
        encoded = urllib.parse.quote(subscription_id, safe="")
        return self._request(
            "DELETE", f"/v1/watch/subscriptions/{encoded}", retryable=True
        )

    def submit_feedback(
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
        return self._request("POST", "/v1/feedback", body=payload, retryable=False)

    def list_annotations(self) -> list[TenantAnnotation]:
        return self._request("GET", "/v1/annotations", retryable=True)

    def create_annotation(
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
        return self._request("POST", "/v1/annotations", body=payload, retryable=False)

    def delete_annotation(self, annotation_id: str) -> dict[str, Any]:
        encoded = urllib.parse.quote(annotation_id, safe="")
        return self._request("DELETE", f"/v1/annotations/{encoded}", retryable=True)

    def get_openapi_spec(self) -> dict[str, Any]:
        return self._request("GET", "/openapi.json", retryable=True)
