from __future__ import annotations

import http.client
import json
import math
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any, Callable, Mapping, Sequence

from .business_risk import (
    _build_add_mst_watchlist_payload,
    _build_check_business_risk_payload,
    _build_check_invoice_vendor_risk_payload,
    _build_create_business_risk_correction_payload,
    _build_list_mst_watchlist_query,
    _build_subscribe_changes_payload,
    _validate_iso_date,
    _validate_non_negative_number,
    _validate_uuid,
)
from .types import (
    AddMstWatchlistItemInput,
    AddMstWatchlistResponse,
    AnnotationKind,
    AssessRegulatoryImpactResponse,
    BrowseCatalogOutput,
    BrowseCatalogSort,
    CASE_LAW_DOMAINS,
    CASE_LAW_STATUSES,
    CATALOG_QUERY_MAX_LENGTH,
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
    HS_CODE_LEVELS,
    HS_TARIFF_CURRENCIES,
    HS_TARIFF_REGIMES,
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
    PROCEDURE_LEVELS,
    ProcedureDetail,
    ProcedureLevel,
    ProcedureSearchResponse,
    QualityTier,
    SearchInScope,
    SubscribeChangesResponse,
    TEMPLATE_SOURCE_FILTERS,
    TEMPLATE_STATUS_FILTERS,
    TemplateDetail,
    TemplateSourceFilter,
    TemplateStatusFilter,
    TemplatesListResponse,
    TenantAnnotation,
    WatchDeliveryMode,
    WatchSubscriptionScope,
)
from .uri import (
    is_valid_case_law_slug,
    is_valid_curated_template_id,
    is_valid_document_uri,
    is_valid_hs_chapter,
    is_valid_node_uri,
    is_valid_procedure_code_or_slug,
    is_valid_template_id,
    normalize_hs_code_input,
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
        with exc:
            try:
                error_body = exc.read()
            except (OSError, http.client.HTTPException):
                # Callers must still see an HTTP 404 whose body cannot be read, so
                # MCP clients can drop the expired session. Other statuses raise.
                if exc.code != 404:
                    raise
                error_body = b""
            return HttpResponse(
                status=exc.code,
                headers={k.lower(): v for k, v in exc.headers.items()},
                body=error_body,
            )


DEFAULT_BASE_URL = "https://api.dos.ai/v1/law"
DEFAULT_DOCX_CONTENT_TYPE = (
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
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


def _validate_catalog_query(q: str | None) -> str | None:
    """Validate and trim optional GET /catalog q query parameter."""
    if q is None:
        return None
    if not isinstance(q, str):
        raise ValueError("q must be a string.")
    cleaned = q.strip()
    if not cleaned:
        return None
    if len(cleaned) > CATALOG_QUERY_MAX_LENGTH:
        raise ValueError(
            f"q must be at most {CATALOG_QUERY_MAX_LENGTH} characters after trimming."
        )
    return cleaned


def _build_browse_catalog_query(
    *,
    q: str | None = None,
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
    """Build a validated query dict for GET /catalog."""
    cleaned_q = _validate_catalog_query(q)
    cleaned_province = _validate_jurisdiction_filters(scope, province)
    return {
        "q": cleaned_q,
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


_CASE_LAW_DOMAIN_SET = frozenset(CASE_LAW_DOMAINS)
_CASE_LAW_STATUS_SET = frozenset(CASE_LAW_STATUSES)
_TEMPLATE_SOURCE_FILTER_SET = frozenset(TEMPLATE_SOURCE_FILTERS)
_TEMPLATE_STATUS_FILTER_SET = frozenset(TEMPLATE_STATUS_FILTERS)
_HS_TARIFF_REGIME_SET = frozenset(HS_TARIFF_REGIMES)
_HS_CODE_LEVEL_SET = frozenset(HS_CODE_LEVELS)
_PROCEDURE_LEVEL_SET = frozenset(PROCEDURE_LEVELS)
_HS_TARIFF_CURRENCY_SET = frozenset(HS_TARIFF_CURRENCIES)


def _validate_hs_code(code: str, *, field_name: str = "code") -> str:
    normalized = normalize_hs_code_input(code)
    if normalized is None:
        raise ValueError(
            f"{field_name} must be a valid 2, 4, 6, or 8 ASCII-digit HS code."
        )
    return normalized


def _validate_hs_regime(regime: str, *, field_name: str = "regime") -> str:
    if not isinstance(regime, str) or regime.strip() not in _HS_TARIFF_REGIME_SET:
        raise ValueError(
            f"{field_name} must be one of: {', '.join(HS_TARIFF_REGIMES)}."
        )
    return regime.strip()


def _validate_bounded_number(
    value: int | float,
    *,
    field_name: str,
    minimum: float,
    maximum: float,
    strict_min: bool = False,
) -> int | float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{field_name} must be a finite number.")
    try:
        is_finite = math.isfinite(value)
    except OverflowError as exc:
        raise ValueError(f"{field_name} must be a finite number.") from exc
    if not is_finite:
        raise ValueError(f"{field_name} must be a finite number.")
    if strict_min:
        if value <= minimum or value > maximum:
            raise ValueError(
                f"{field_name} must be greater than {minimum} and at most {maximum}."
            )
    else:
        if value < minimum or value > maximum:
            raise ValueError(
                f"{field_name} must be between {minimum} and {maximum}."
            )
    return value


def _build_hs_code_search_params(
    *,
    q: str | None = None,
    chapter: str | None = None,
    level: int | None = None,
    regime: str | None = None,
    as_of: str | None = None,
    page: int | None = None,
    limit: int | None = None,
) -> dict[str, Any]:
    """Build and validate query parameters for GET /hs-codes."""
    params: dict[str, Any] = {}
    if q is not None:
        if not isinstance(q, str):
            raise ValueError("q must be a string.")
        cleaned_q = q.strip()
        if len(cleaned_q) < 1 or len(cleaned_q) > 200:
            raise ValueError("q must be between 1 and 200 characters after trimming.")
        params["q"] = cleaned_q
    if chapter is not None:
        if not is_valid_hs_chapter(chapter):
            raise ValueError("chapter must be exactly 2 ASCII digits.")
        params["chapter"] = chapter.strip()
    if level is not None:
        if (
            isinstance(level, bool)
            or not isinstance(level, int)
            or level not in _HS_CODE_LEVEL_SET
        ):
            raise ValueError("level must be one of: 2, 4, 6, 8.")
        params["level"] = level
    if regime is not None:
        params["regime"] = _validate_hs_regime(regime, field_name="regime")
    if as_of is not None:
        params["as_of"] = _validate_iso_date(as_of, field_name="as_of")
    if page is not None:
        if (
            isinstance(page, bool)
            or not isinstance(page, int)
            or page < 1
            or page > 200
        ):
            raise ValueError("page must be an integer between 1 and 200.")
        params["page"] = page
    if limit is not None:
        if (
            isinstance(limit, bool)
            or not isinstance(limit, int)
            or limit < 1
            or limit > 50
        ):
            raise ValueError("limit must be an integer between 1 and 50.")
        params["limit"] = limit
    return params


def _build_hs_code_detail_query(
    *,
    regime: str | None = None,
    as_of: str | None = None,
) -> dict[str, Any]:
    params: dict[str, Any] = {}
    if regime is not None:
        params["regime"] = _validate_hs_regime(regime, field_name="regime")
    if as_of is not None:
        params["as_of"] = _validate_iso_date(as_of, field_name="as_of")
    return params


def _build_hs_tariff_calculate_payload(
    *,
    hs_code: str,
    cif_value: float | int,
    currency: str = "VND",
    exchange_rate_vnd: float | int | None = None,
    regime: str = "MFN",
    vat_rate_pct: float | int | None = None,
    sct_rate_pct: float | int | None = None,
    as_of: str | None = None,
) -> dict[str, Any]:
    """Build and validate JSON body for POST /hs-codes/calculate."""
    normalized_code = _validate_hs_code(hs_code, field_name="hs_code")
    validated_cif = _validate_bounded_number(
        cif_value,
        field_name="cif_value",
        minimum=0,
        maximum=1e15,
        strict_min=True,
    )
    if (
        not isinstance(currency, str)
        or currency.strip() not in _HS_TARIFF_CURRENCY_SET
    ):
        raise ValueError(
            f"currency must be one of: {', '.join(HS_TARIFF_CURRENCIES)}."
        )
    cleaned_currency = currency.strip()
    if cleaned_currency == "USD" and exchange_rate_vnd is None:
        raise ValueError("exchange_rate_vnd is required when currency is USD.")
    validated_regime = _validate_hs_regime(regime, field_name="regime")

    payload: dict[str, Any] = {
        "hs_code": normalized_code,
        "cif_value": validated_cif,
        "currency": cleaned_currency,
        "regime": validated_regime,
    }
    if exchange_rate_vnd is not None:
        payload["exchange_rate_vnd"] = _validate_bounded_number(
            exchange_rate_vnd,
            field_name="exchange_rate_vnd",
            minimum=0,
            maximum=1e9,
            strict_min=True,
        )
    if vat_rate_pct is not None:
        payload["vat_rate_pct"] = _validate_bounded_number(
            vat_rate_pct,
            field_name="vat_rate_pct",
            minimum=0,
            maximum=100,
            strict_min=False,
        )
    if sct_rate_pct is not None:
        payload["sct_rate_pct"] = _validate_bounded_number(
            sct_rate_pct,
            field_name="sct_rate_pct",
            minimum=0,
            maximum=500,
            strict_min=False,
        )
    if as_of is not None:
        payload["as_of"] = _validate_iso_date(as_of, field_name="as_of")
    return payload


def _build_hs_code_mcp_search_args(
    query: str,
    *,
    chapter: str | None = None,
    level: int | None = None,
    regime: str | None = None,
    as_of: str | None = None,
    limit: int | None = None,
) -> dict[str, Any]:
    if not isinstance(query, str):
        raise ValueError("query must be a string.")
    cleaned_query = query.strip()
    if len(cleaned_query) < 1 or len(cleaned_query) > 200:
        raise ValueError("query must be between 1 and 200 characters after trimming.")
    args = _build_hs_code_search_params(
        chapter=chapter,
        level=level,
        regime=regime,
        as_of=as_of,
        limit=limit,
    )
    args["query"] = cleaned_query
    return args


def _build_hs_tariff_mcp_get_args(
    hs_code: str,
    *,
    regime: str | None = None,
    as_of: str | None = None,
) -> dict[str, Any]:
    normalized_code = _validate_hs_code(hs_code, field_name="hs_code")
    args = _build_hs_code_detail_query(regime=regime, as_of=as_of)
    args["hs_code"] = normalized_code
    return args


def _validate_procedure_code_or_slug(
    code_or_slug: str, *, field_name: str = "code_or_slug"
) -> str:
    if not isinstance(code_or_slug, str) or not is_valid_procedure_code_or_slug(
        code_or_slug
    ):
        raise ValueError(
            f"{field_name} must be a valid procedure code or slug (1..200 ASCII characters matching [A-Za-z0-9][A-Za-z0-9._-]{{0,199}}, starting with an ASCII letter or digit and with no '..')."
        )
    return code_or_slug.strip()


def _build_procedure_search_params(
    *,
    q: str | None = None,
    level: ProcedureLevel | str | None = None,
    agency_code: str | None = None,
    category: str | None = None,
    full_process: bool | None = None,
    page: int | None = None,
    page_size: int | None = None,
) -> dict[str, Any]:
    """Build and validate query/tool parameters for Administrative Procedures (TTHC) search."""
    params: dict[str, Any] = {}
    if q is not None:
        if not isinstance(q, str):
            raise ValueError("q must be a string.")
        cleaned_q = q.strip()
        if len(cleaned_q) < 1 or len(cleaned_q) > 200:
            raise ValueError("q must be between 1 and 200 characters after trimming.")
        params["q"] = cleaned_q
    if level is not None:
        if not isinstance(level, str):
            raise ValueError(
                f"level must be one of: {', '.join(PROCEDURE_LEVELS)}."
            )
        normalized_level = level.strip().lower()
        if normalized_level not in _PROCEDURE_LEVEL_SET:
            raise ValueError(
                f"level must be one of: {', '.join(PROCEDURE_LEVELS)}."
            )
        params["level"] = normalized_level
    if agency_code is not None:
        if not isinstance(agency_code, str):
            raise ValueError("agency_code must be a string.")
        cleaned_agency = agency_code.strip()
        if len(cleaned_agency) < 1 or len(cleaned_agency) > 64:
            raise ValueError(
                "agency_code must be between 1 and 64 characters after trimming."
            )
        params["agency_code"] = cleaned_agency
    if category is not None:
        if not isinstance(category, str):
            raise ValueError("category must be a string.")
        cleaned_category = category.strip()
        if len(cleaned_category) < 1 or len(cleaned_category) > 200:
            raise ValueError(
                "category must be between 1 and 200 characters after trimming."
            )
        params["category"] = cleaned_category
    if full_process is not None:
        if not isinstance(full_process, bool):
            raise ValueError("full_process must be a boolean.")
        params["full_process"] = full_process
    if page is not None:
        if (
            isinstance(page, bool)
            or not isinstance(page, int)
            or page < 1
            or page > 1000
        ):
            raise ValueError("page must be an integer between 1 and 1000.")
        params["page"] = page
    if page_size is not None:
        if (
            isinstance(page_size, bool)
            or not isinstance(page_size, int)
            or page_size < 1
            or page_size > 50
        ):
            raise ValueError("page_size must be an integer between 1 and 50.")
        params["page_size"] = page_size
    return params


def _validate_case_law_slug(slug: str) -> str:
    if not isinstance(slug, str) or not is_valid_case_law_slug(slug):
        raise ValueError(
            "slug must be a lowercase kebab-case ASCII string between 1 and 160 characters."
        )
    return slug.strip()


_CONTENT_DISPOSITION_FILENAME_STAR_RE = re.compile(
    r"(?:^|;\s*)filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)", re.IGNORECASE
)
_CONTENT_DISPOSITION_FILENAME_RE = re.compile(
    r'(?:^|;\s*)filename\s*=\s*(?:"([^"\\]*(?:\\.[^"\\]*)*)"|([^;\s\r\n]+))',
    re.IGNORECASE,
)


def _parse_content_disposition_filename(header_value: str | None) -> str | None:
    if not isinstance(header_value, str) or not header_value.strip():
        return None
    candidate: str | None = None
    star_match = _CONTENT_DISPOSITION_FILENAME_STAR_RE.search(header_value)
    if star_match:
        raw_star = star_match.group(1).strip().strip('"')
        candidate = urllib.parse.unquote(raw_star)
    else:
        match = _CONTENT_DISPOSITION_FILENAME_RE.search(header_value)
        if match:
            candidate = match.group(1) if match.group(1) is not None else match.group(2)
            if candidate is not None:
                candidate = candidate.replace('\\"', '"').replace("\\\\", "\\")
    if not candidate:
        return None
    candidate = candidate.strip()
    if (
        not candidate
        or candidate in (".", "..")
        or "/" in candidate
        or "\\" in candidate
        or ":" in candidate
        or any(ord(ch) < 32 or ord(ch) == 127 for ch in candidate)
    ):
        return None
    return candidate


def _build_api_error(
    response: HttpResponse,
    path: str,
    lower_headers: Mapping[str, str],
    retry_after_seconds: int | None,
) -> DosLawApiError:
    parsed: Any = None
    if response.body:
        try:
            parsed = json.loads(response.body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            parsed = response.body.decode("utf-8", errors="replace")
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
    return DosLawApiError(
        message=message,
        status=response.status,
        body=parsed,
        code=err_obj.get("code") if isinstance(err_obj, dict) else None,
        request_id=body_request_id or header_request_id,
        error_type=err_obj.get("type") if isinstance(err_obj, dict) else None,
        retry_after_seconds=retry_after_seconds,
    )


def _build_docx_result(
    response: HttpResponse, lower_headers: Mapping[str, str]
) -> DownloadTemplateDocxResult:
    raw_ct = lower_headers.get("content-type")
    content_type = (
        raw_ct.strip()
        if isinstance(raw_ct, str) and raw_ct.strip()
        else DEFAULT_DOCX_CONTENT_TYPE
    )
    raw_cd = lower_headers.get("content-disposition")
    content_disposition = (
        raw_cd.strip() if isinstance(raw_cd, str) and raw_cd.strip() else None
    )
    raw_req_id = lower_headers.get("x-request-id")
    request_id = (
        raw_req_id.strip()
        if isinstance(raw_req_id, str) and raw_req_id.strip()
        else None
    )
    return DownloadTemplateDocxResult(
        data=response.body,
        content_type=content_type,
        content_disposition=content_disposition,
        filename=_parse_content_disposition_filename(content_disposition),
        request_id=request_id,
    )


def _validate_template_id(template_id: str) -> str:
    if not isinstance(template_id, str) or not is_valid_template_id(template_id):
        raise ValueError(
            "id must match proc:<id>, app:<version_id> (5..200 chars), or curated:<slug> (9..128 chars)."
        )
    return template_id.strip()


def _validate_curated_template_id(template_id: str) -> str:
    if not isinstance(template_id, str) or not is_valid_curated_template_id(
        template_id
    ):
        raise ValueError(
            "template_id must match ^curated:[a-z0-9]+(?:-[a-z0-9]+)*$ (9..128 chars)."
        )
    return template_id.strip()


def _build_list_templates_params(
    *,
    q: str | None = None,
    domain: str | None = None,
    source_type: TemplateSourceFilter | None = None,
    status: TemplateStatusFilter | None = None,
    as_of_date: str | None = None,
    page: int | None = None,
    limit: int | None = None,
) -> dict[str, Any]:
    """Build and validate query/tool parameters for Official Legal Templates list/search."""
    params: dict[str, Any] = {}
    if q is not None:
        if not isinstance(q, str):
            raise ValueError("q must be a string.")
        cleaned_q = q.strip()
        if len(cleaned_q) < 1 or len(cleaned_q) > 200:
            raise ValueError("q must be between 1 and 200 characters after trimming.")
        params["q"] = cleaned_q
    if domain is not None:
        if not isinstance(domain, str):
            raise ValueError("domain must be a string.")
        cleaned_domain = domain.strip()
        if len(cleaned_domain) < 1 or len(cleaned_domain) > 160:
            raise ValueError(
                "domain must be between 1 and 160 characters after trimming."
            )
        params["domain"] = cleaned_domain
    if source_type is not None:
        if (
            not isinstance(source_type, str)
            or source_type.strip() not in _TEMPLATE_SOURCE_FILTER_SET
        ):
            raise ValueError(
                f"source_type must be one of: {', '.join(TEMPLATE_SOURCE_FILTERS)}."
            )
        params["source_type"] = source_type.strip()
    if status is not None:
        if (
            not isinstance(status, str)
            or status.strip() not in _TEMPLATE_STATUS_FILTER_SET
        ):
            raise ValueError(
                f"status must be one of: {', '.join(TEMPLATE_STATUS_FILTERS)}."
            )
        params["status"] = status.strip()
    if as_of_date is not None:
        params["as_of_date"] = _validate_iso_date(
            as_of_date, field_name="as_of_date"
        )
    if page is not None:
        if (
            isinstance(page, bool)
            or not isinstance(page, int)
            or page < 1
            or page > 1000
        ):
            raise ValueError("page must be an integer between 1 and 1000.")
        params["page"] = page
    if limit is not None:
        if (
            isinstance(limit, bool)
            or not isinstance(limit, int)
            or limit < 1
            or limit > 100
        ):
            raise ValueError("limit must be an integer between 1 and 100.")
        params["limit"] = limit
    return params


def _build_case_law_search_params(
    *,
    q: str | None = None,
    domain: CaseLawDomain | None = None,
    status: CaseLawStatus | None = None,
    year: int | None = None,
    doc_uri: str | None = None,
    page: int | None = None,
    limit: int | None = None,
) -> dict[str, Any]:
    """Build and validate query/tool parameters for Supreme Court Precedents (Án lệ) search."""
    params: dict[str, Any] = {}
    if q is not None:
        if not isinstance(q, str):
            raise ValueError("q must be a string.")
        cleaned_q = q.strip()
        if len(cleaned_q) < 1 or len(cleaned_q) > 300:
            raise ValueError("q must be between 1 and 300 characters after trimming.")
        params["q"] = cleaned_q
    if domain is not None:
        if not isinstance(domain, str) or domain.strip() not in _CASE_LAW_DOMAIN_SET:
            raise ValueError(
                f"domain must be one of: {', '.join(CASE_LAW_DOMAINS)}."
            )
        params["domain"] = domain.strip()
    if status is not None:
        if not isinstance(status, str) or status.strip() not in _CASE_LAW_STATUS_SET:
            raise ValueError(
                f"status must be one of: {', '.join(CASE_LAW_STATUSES)}."
            )
        params["status"] = status.strip()
    if year is not None:
        if isinstance(year, bool) or not isinstance(year, int) or year < 2000 or year > 2100:
            raise ValueError("year must be an integer between 2000 and 2100.")
        params["year"] = year
    if doc_uri is not None:
        if not isinstance(doc_uri, str) or not is_valid_document_uri(doc_uri.strip()):
            raise ValueError(
                "doc_uri must be a valid canonical ELI/AKN legal document URI."
            )
        params["doc_uri"] = doc_uri.strip()
    if page is not None:
        if isinstance(page, bool) or not isinstance(page, int) or page < 1 or page > 200:
            raise ValueError("page must be an integer between 1 and 200.")
        params["page"] = page
    if limit is not None:
        if isinstance(limit, bool) or not isinstance(limit, int) or limit < 1 or limit > 50:
            raise ValueError("limit must be an integer between 1 and 50.")
        params["limit"] = limit
    return params


_ENTITY_TYPE_SET = frozenset(
    ("sme", "hkd", "llc", "jsc", "fdi", "individual", "other")
)
_TAX_METHOD_SET = frozenset(("deduction", "direct", "presumptive"))
_ENTITY_PROFILE_ALLOWED_KEYS = frozenset(
    (
        "entity_type",
        "industry_code",
        "annual_revenue_vnd",
        "employee_count",
        "region_code",
        "tax_method",
    )
)


def _validate_entity_profile(
    entity_profile: EntityProfile | Mapping[str, Any],
) -> dict[str, Any]:
    if not isinstance(entity_profile, Mapping):
        raise ValueError("entity_profile must be a mapping.")
    if "tenant_org_id" in entity_profile:
        raise ValueError(
            "tenant_org_id is strictly server-bound and must not be provided."
        )
    unknown_keys = set(entity_profile.keys()) - _ENTITY_PROFILE_ALLOWED_KEYS
    if unknown_keys:
        raise ValueError(
            f"entity_profile contains unexpected keys: {sorted(unknown_keys)}"
        )
    entity_type = entity_profile.get("entity_type")
    if not isinstance(entity_type, str) or entity_type not in _ENTITY_TYPE_SET:
        raise ValueError(
            "entity_profile.entity_type must be one of 'sme', 'hkd', 'llc', 'jsc', 'fdi', 'individual', or 'other'."
        )
    normalized: dict[str, Any] = {"entity_type": entity_type}
    for str_key in ("industry_code", "region_code"):
        if str_key in entity_profile and entity_profile[str_key] is not None:
            raw_val = entity_profile[str_key]
            if not isinstance(raw_val, str) or len(raw_val) < 1:
                raise ValueError(f"entity_profile.{str_key} must be a non-empty string.")
            normalized[str_key] = raw_val
    if (
        "annual_revenue_vnd" in entity_profile
        and entity_profile["annual_revenue_vnd"] is not None
    ):
        normalized["annual_revenue_vnd"] = _validate_non_negative_number(
            entity_profile["annual_revenue_vnd"],
            field_name="entity_profile.annual_revenue_vnd",
        )
    if (
        "employee_count" in entity_profile
        and entity_profile["employee_count"] is not None
    ):
        emp = entity_profile["employee_count"]
        if isinstance(emp, bool) or not isinstance(emp, int) or emp < 0:
            raise ValueError(
                "entity_profile.employee_count must be a non-negative integer."
            )
        normalized["employee_count"] = emp
    if "tax_method" in entity_profile and entity_profile["tax_method"] is not None:
        tax_method = entity_profile["tax_method"]
        if not isinstance(tax_method, str) or tax_method not in _TAX_METHOD_SET:
            raise ValueError(
                "entity_profile.tax_method must be one of 'deduction', 'direct', or 'presumptive'."
            )
        normalized["tax_method"] = tax_method
    return normalized


def _build_assess_regulatory_impact_payload(
    *,
    date_a: str,
    date_b: str,
    node_uri: str | None = None,
    doc_uri: str | None = None,
    entity_profile: EntityProfile | Mapping[str, Any] | None = None,
    entity_profile_id: str | None = None,
    project_id: str | None = None,
    domains: Sequence[str] | None = None,
) -> dict[str, Any]:
    """Build and validate a request/tool payload for assess_regulatory_impact.

    tenant_org_id is strictly server-bound and never accepted here.
    """
    if node_uri is None and doc_uri is None:
        raise ValueError(
            "Provide either node_uri or doc_uri to assess regulatory impact."
        )
    if entity_profile is None and entity_profile_id is None and project_id is None:
        raise ValueError(
            "Provide entity_profile, entity_profile_id, or project_id."
        )

    validated_date_a = _validate_iso_date(date_a, field_name="date_a")
    validated_date_b = _validate_iso_date(date_b, field_name="date_b")
    if validated_date_a > validated_date_b:
        raise ValueError("date_a must be less than or equal to date_b.")

    payload: dict[str, Any] = {
        "date_a": validated_date_a,
        "date_b": validated_date_b,
    }
    if node_uri is not None:
        if not is_valid_node_uri(node_uri):
            raise ValueError(
                "node_uri must be a valid canonical ELI/AKN legal node URI."
            )
        payload["node_uri"] = node_uri
    if doc_uri is not None:
        if not is_valid_document_uri(doc_uri):
            raise ValueError(
                "doc_uri must be a valid canonical ELI/AKN legal document URI."
            )
        payload["doc_uri"] = doc_uri
    if entity_profile is not None:
        payload["entity_profile"] = _validate_entity_profile(entity_profile)
    if entity_profile_id is not None:
        payload["entity_profile_id"] = _validate_uuid(
            entity_profile_id, field_name="entity_profile_id"
        )
    if project_id is not None:
        payload["project_id"] = _validate_uuid(project_id, field_name="project_id")
    if domains is not None:
        if not isinstance(domains, Sequence) or isinstance(domains, (str, bytes)):
            raise ValueError("domains must be a sequence of non-empty strings.")
        domains_list = list(domains)
        if len(domains_list) > 20:
            raise ValueError("domains must contain at most 20 items.")
        for idx, item in enumerate(domains_list):
            if not isinstance(item, str) or len(item) < 1:
                raise ValueError(f"domains[{idx}] must be a non-empty string.")
        payload["domains"] = domains_list
    return payload


class DosLawClient:
    def __init__(
        self,
        api_key: str,
        *,
        base_url: str = DEFAULT_BASE_URL,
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
        self._base_url = base_url.strip().rstrip("/")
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
        return self._request("POST", "/search", body=payload, retryable=True)

    def browse_catalog(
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
        return self._request(
            "GET",
            "/catalog",
            query=query,
            retryable=True,
        )

    def search_case_law_precedents(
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
        return self._request(
            "GET",
            "/case-law",
            query=query or None,
            retryable=True,
        )

    def get_case_law_precedent(self, slug: str) -> CaseLawPrecedentDetail:
        validated_slug = _validate_case_law_slug(slug)
        encoded = urllib.parse.quote(validated_slug, safe="")
        return self._request(
            "GET",
            f"/case-law/{encoded}",
            retryable=True,
        )

    def list_templates(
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
        return self._request(
            "GET",
            "/templates",
            query=query or None,
            retryable=True,
        )

    def get_template_by_id(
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
        return self._request(
            "GET",
            f"/templates/{encoded}",
            query=query,
            retryable=True,
        )

    def get_template(
        self, id: str, *, as_of_date: str | None = None
    ) -> TemplateDetail:
        return self.get_template_by_id(id, as_of_date=as_of_date)

    def download_template_docx(self, template_id: str) -> DownloadTemplateDocxResult:
        validated_id = _validate_curated_template_id(template_id)
        encoded = urllib.parse.quote(validated_id, safe="")
        path = f"/templates/{encoded}/docx"
        url = f"{self._base_url}{path}"
        headers: dict[str, str] = {
            "Authorization": f"Bearer {self._api_key}",
            "Accept": f"{DEFAULT_DOCX_CONTENT_TYPE}, application/json",
        }
        attempt = 0
        while True:
            response = self._transport("GET", url, headers, None, self._timeout)
            lower_headers = {k.lower(): v for k, v in response.headers.items()}
            if 200 <= response.status < 300:
                return _build_docx_result(response, lower_headers)

            raw_retry_after = lower_headers.get("retry-after")
            retry_after_seconds: int | None = None
            if isinstance(raw_retry_after, str) and raw_retry_after.strip().isdigit():
                retry_after_seconds = int(raw_retry_after.strip())

            if response.status in (429, 503) and attempt < self._max_retries:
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

            raise _build_api_error(response, path, lower_headers, retry_after_seconds)

    def get_article(
        self, *, node_uri: str, as_of_date: str | None = None
    ) -> dict[str, Any]:
        return self._request(
            "GET",
            "/article",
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
            "/as-of",
            query={"doc_uri": doc_uri, "as_of_date": as_of_date, "locale": locale},
            retryable=True,
        )

    def check_effectiveness(
        self, *, doc_uri_or_node_uri: str, as_of_date: str
    ) -> dict[str, Any]:
        return self._request(
            "POST",
            "/effectiveness",
            body={
                "doc_uri_or_node_uri": doc_uri_or_node_uri,
                "as_of_date": as_of_date,
            },
            retryable=True,
        )

    def compare_versions(
        self, *, node_uri: str, date_a: str, date_b: str
    ) -> CompareVersionsResponse:
        return self._request(
            "POST",
            "/compare",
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
        return self._request("POST", "/related", body=payload, retryable=True)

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
            "POST", "/recent-changes", body=payload, retryable=True
        )

    def get_wiki_topic(
        self, *, slug_or_query: str, include_stale: bool | None = None
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"slug_or_query": slug_or_query}
        if include_stale is not None:
            payload["include_stale"] = include_stale
        return self._request("POST", "/wiki/topics", body=payload, retryable=True)

    def get_wiki_topic_by_slug(
        self, slug: str, *, include_stale: bool | None = None
    ) -> dict[str, Any]:
        encoded = urllib.parse.quote(slug, safe="")
        return self._request(
            "GET",
            f"/wiki/topics/{encoded}",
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
            "POST", "/citations/verify", body=payload, retryable=True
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
            "/compliance/obligations",
            body=payload,
            retryable=True,
        )

    def assess_regulatory_impact(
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
        return self._request(
            "POST",
            "/compliance/impact",
            body=payload,
            retryable=True,
        )

    def subscribe_changes(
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
        return self._request(
            "POST", "/watch/subscriptions", body=payload, retryable=False
        )

    def list_watch_subscriptions(self) -> dict[str, Any]:
        return self._request("GET", "/watch/subscriptions", retryable=True)

    def delete_watch_subscription(self, subscription_id: str) -> dict[str, Any]:
        encoded = urllib.parse.quote(subscription_id, safe="")
        return self._request(
            "DELETE", f"/watch/subscriptions/{encoded}", retryable=True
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
        return self._request("POST", "/feedback", body=payload, retryable=False)

    def list_annotations(self) -> list[TenantAnnotation]:
        return self._request("GET", "/annotations", retryable=True)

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
        return self._request("POST", "/annotations", body=payload, retryable=False)

    def delete_annotation(self, annotation_id: str) -> dict[str, Any]:
        encoded = urllib.parse.quote(annotation_id, safe="")
        return self._request("DELETE", f"/annotations/{encoded}", retryable=True)

    def get_entitlements(self) -> LawEntitlementsResponse:
        return self._request("GET", "/entitlements", retryable=True)

    def check_business_risk(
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
        return self._request("POST", "/risk/lookup", body=payload, retryable=True)

    def check_invoice_vendor_risk(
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
        return self._request(
            "POST", "/risk/invoice-check", body=payload, retryable=True
        )

    def list_mst_watchlist(
        self,
        *,
        limit: int | None = None,
        offset: int | None = None,
    ) -> ListMstWatchlistResponse:
        query = _build_list_mst_watchlist_query(limit=limit, offset=offset)
        return self._request(
            "GET",
            "/risk/watchlist",
            query=query or None,
            retryable=True,
        )

    def add_mst_watchlist(
        self,
        *,
        items: Sequence[AddMstWatchlistItemInput | Mapping[str, Any]],
        subscription_id: str | None = None,
    ) -> AddMstWatchlistResponse:
        payload = _build_add_mst_watchlist_payload(
            items=items,
            subscription_id=subscription_id,
        )
        return self._request(
            "POST", "/risk/watchlist", body=payload, retryable=False
        )

    def delete_mst_watchlist_item(
        self, item_id: str
    ) -> DeleteMstWatchlistItemResponse:
        validated_id = _validate_uuid(item_id, field_name="item_id")
        return self._request(
            "DELETE", f"/risk/watchlist/{validated_id}", retryable=True
        )

    def create_business_risk_correction(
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
        return self._request(
            "POST", "/risk/corrections", body=payload, retryable=False
        )

    def search_hs_codes(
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
        return self._request(
            "GET",
            "/hs-codes",
            query=query or None,
            retryable=True,
        )

    def get_hs_code_detail(
        self,
        code: str,
        *,
        regime: HsTariffRegime | str | None = None,
        as_of: str | None = None,
    ) -> HsCodeDetail:
        normalized_code = _validate_hs_code(code, field_name="code")
        query = _build_hs_code_detail_query(regime=regime, as_of=as_of)
        return self._request(
            "GET",
            f"/hs-codes/{normalized_code}",
            query=query or None,
            retryable=True,
        )

    def calculate_hs_tariff(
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
        return self._request(
            "POST",
            "/hs-codes/calculate",
            body=payload,
            retryable=True,
        )

    def search_procedures(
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
        return self._request(
            "GET",
            "/procedures",
            query=query or None,
            retryable=True,
        )

    def get_procedure(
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
        return self._request(
            "GET",
            f"/procedures/{encoded}",
            query=query,
            retryable=True,
        )

    def get_openapi_spec(self) -> dict[str, Any]:
        return self._request("GET", "/openapi.json", retryable=True)
