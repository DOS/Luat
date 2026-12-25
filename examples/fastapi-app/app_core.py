"""Zero-dependency FastAPI full-stack starter core for the DOS Legal Core SDK.

Requires Python 3.11+ standard library plus the official ``dos-law`` SDK
(with an automatic monorepo ``../../sdks/python/src`` fallback).

All 6 canonical server-side routes keep ``DOS_API_KEY`` strictly on the server:
1. ``GET  /api/law/search?q=&domain=&as_of=``
2. ``GET  /api/law/catalog?q=&domain=&limit=&offset=``
3. ``GET  /api/law/effectiveness?uri=&as_of=``
4. ``GET  /api/law/templates?q=&category=&docx=`` & ``GET /api/law/templates/<id>``
   (plus ``GET /api/law/templates/<id>/docx`` binary download)
5. ``POST /api/law/risk`` (MST lookup or invoice vendor risk check)
6. ``POST /api/law/webhooks/legal-watch`` (raw-body HMAC-SHA256 + TTL replay cache)
"""

from __future__ import annotations

from collections import OrderedDict
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
import html
import ipaddress
import json
import math
import os
from pathlib import Path
import re
import socket
import sys
import threading
import time
from typing import Any, Mapping, Sequence
import urllib.error
import urllib.parse
import urllib.request

# Monorepo fallback so examples run without `pip install -e sdks/python`.
_MONOREPO_SDK_SRC = Path(__file__).resolve().parents[2] / "sdks" / "python" / "src"
if _MONOREPO_SDK_SRC.is_dir() and str(_MONOREPO_SDK_SRC) not in sys.path:
    sys.path.insert(0, str(_MONOREPO_SDK_SRC))

from dos_law import (  # noqa: E402
    CATALOG_QUERY_MAX_LENGTH,
    DEFAULT_BASE_URL,
    DVCQG_SOURCE_URL_PREFIX,
    DosLawApiError,
    DosLawClient,
    HS_CODE_LEVELS,
    HS_TARIFF_CURRENCIES,
    HS_TARIFF_REGIMES,
    HttpResponse,
    MIN_WEBHOOK_SECRET_LENGTH,
    PROCEDURE_LEVELS,
    is_consolidated_legal_doc_ref,
    is_safe_hs_source_url,
    is_valid_canonical_uri,
    is_valid_curated_template_id,
    is_valid_docx_download_path,
    is_valid_dvcqg_source_url,
    is_valid_hs_chapter,
    is_valid_hs_code,
    is_valid_procedure_code_or_slug,
    is_valid_tax_code,
    is_valid_template_id,
    normalize_hs_code_input,
    sanitize_official_gov_download_url,
    verify_webhook_signature,
)

STARTER_VERSION = "0.48.0"
USER_AGENT = f"dos-law-fastapi-starter/{STARTER_VERSION}"
DEFAULT_TIMEOUT_SECONDS = 15.0
DEFAULT_MAX_WEBHOOK_BYTES = 1024 * 1024  # 1 MiB
DEFAULT_MAX_REQUEST_BYTES = 256 * 1024  # 256 KiB
DEFAULT_MAX_UPSTREAM_BYTES = 10 * 1024 * 1024  # 10 MiB (supports .docx downloads)
DEFAULT_REPLAY_TTL_SECONDS = 600
DEFAULT_REPLAY_MAX_ENTRIES = 10_000

CATALOG_DEGRADED_WARNING = (
    "Degraded mode warning: The legal catalog returned partial/fallback results. "
    "Responses are marked Cache-Control: no-store; please retry shortly or verify "
    "against official legal publications."
)
VBHN_EDITORIAL_BADGE = "VBHN — Editorial Consolidated Reference (Non-Operative)"
VBHN_EDITORIAL_NOTICE = (
    "VBHN (Văn bản hợp nhất) is an editorial consolidated reference only and is "
    "not an operative legal instrument; cite the underlying statute and amending acts."
)

HS_TARIFF_DISCLAIMER: dict[str, str] = {
    "en": (
        "HS code and FTA tariff/duty estimates are for informational reference only and do NOT "
        "constitute legal, tax, customs, or professional advice. Always verify HS classification, "
        "FTA Rules of Origin (C/O), and customs valuation with Vietnam Customs or a licensed "
        "customs broker before filing."
    ),
    "vi": (
        "Thông tin mã HS và ước tính thuế xuất nhập khẩu/FTA chỉ mang tính tham khảo, KHÔNG phải "
        "tư vấn pháp lý, tư vấn thuế, tư vấn hải quan hay tư vấn chuyên môn. Luôn đối chiếu phân "
        "loại mã HS, quy tắc xuất xứ FTA (C/O) và trị giá hải quan với Cơ quan Hải quan Việt Nam "
        "hoặc đại lý hải quan có giấy phép trước khi khai báo."
    ),
}

TTHC_PROCEDURE_DISCLAIMER: dict[str, str] = {
    "en": (
        "Administrative procedure (TTHC) checklists, fees, and legal-basis drift alerts are for "
        "informational reference only and do NOT constitute legal or professional advice. Always "
        "verify current promulgated procedure decisions and submit filings directly via "
        "https://dichvucong.gov.vn/."
    ),
    "vi": (
        "Thông tin thủ tục hành chính (TTHC), thành phần hồ sơ, lệ phí và cảnh báo hiệu lực căn "
        "cứ pháp lý chỉ mang tính tham khảo, KHÔNG phải tư vấn pháp lý hay tư vấn chuyên môn. "
        "Luôn đối chiếu quyết định công bố TTHC hiện hành và nộp hồ sơ trực tiếp tại "
        "https://dichvucong.gov.vn/."
    ),
}

HTML_CSP = (
    "default-src 'none'; "
    "style-src 'unsafe-inline'; "
    "form-action 'self'; "
    "base-uri 'none'; "
    "frame-ancestors 'none'"
)

REDACTED = "[REDACTED]"
_ISO_DATE_RE = re.compile(r"\A[0-9]{4}-[0-9]{2}-[0-9]{2}\Z")
_BEARER_RE = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._\-~+/]+=*")
_DOS_API_KEY_RE = re.compile(r"\bdos_sk_[A-Za-z0-9_\-]{4,}\b", re.IGNORECASE)
_WEBHOOK_SECRET_RE = re.compile(r"\b(?:whsec|dos_whsec)_[A-Za-z0-9_\-]{4,}\b", re.IGNORECASE)
_SIG_VAL_RE = re.compile(r"(?i)\bv1=[0-9a-f]{32,}\b")
_SENSITIVE_KEY_SUBSTRINGS = (
    "authorization",
    "x-api-key",
    "api_key",
    "apikey",
    "secret",
    "token",
    "password",
    "passwd",
    "signature",
    "cookie",
)
_BLOCKED_METADATA_HOSTS = frozenset(
    {
        "metadata.google.internal",
        "metadata.goog",
        "metadata",
        "instance-data",
    }
)
_EXACT_LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
_LOOPBACK_IPS = frozenset(
    {
        ipaddress.IPv4Address("127.0.0.1"),
        ipaddress.IPv6Address("::1"),
    }
)


class SsrfGuardError(ValueError):
    """Raised when an outbound URL violates strict HTTPS / loopback-only policy."""


class UpstreamResponseTooLargeError(RuntimeError):
    """Raised when an upstream response exceeds the configured byte limit."""


class ServerNotConfiguredError(RuntimeError):
    """Raised when required server-side credentials (DOS_API_KEY) are missing."""


def sanitize_docx_filename(filename: str | None, *, fallback_slug: str) -> str:
    """Return a strict ASCII filename safe for Content-Disposition double-quoted values."""
    safe_fallback = re.sub(r"[^A-Za-z0-9._-]", "_", fallback_slug).strip("._") or "template"
    default_name = f"{safe_fallback[:100]}.docx"
    if not isinstance(filename, str) or not filename.strip():
        return default_name
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", filename.strip())
    cleaned = cleaned.strip("._")
    if not cleaned or len(cleaned) > 128:
        return default_name
    if not cleaned.lower().endswith(".docx"):
        cleaned = f"{cleaned[:120]}.docx"
    return cleaned


def redact_text(value: str) -> str:
    """Redact API keys, Bearer tokens, webhook secrets, and HMAC signatures from text."""
    redacted = _BEARER_RE.sub(f"Bearer {REDACTED}", value)
    redacted = _DOS_API_KEY_RE.sub(REDACTED, redacted)
    redacted = _WEBHOOK_SECRET_RE.sub(REDACTED, redacted)
    redacted = _SIG_VAL_RE.sub(f"v1={REDACTED}", redacted)
    return redacted


def _is_sensitive_key(key_name: str | None) -> bool:
    if not key_name:
        return False
    lowered = key_name.strip().lower()
    return any(part in lowered for part in _SENSITIVE_KEY_SUBSTRINGS)


def redact_secrets(value: Any, *, key_name: str | None = None) -> Any:
    """Recursively redact secrets from strings, mappings, and sequences."""
    if _is_sensitive_key(key_name):
        return REDACTED
    if isinstance(value, str):
        return redact_text(value)
    if isinstance(value, Mapping):
        return {str(k): redact_secrets(v, key_name=str(k)) for k, v in value.items()}
    if isinstance(value, list):
        return [redact_secrets(item) for item in value]
    if isinstance(value, tuple):
        return tuple(redact_secrets(item) for item in value)
    return value


def validate_base_url(url: str, *, label: str = "DOS_LAW_BASE_URL") -> str:
    """Validate an outbound DOS Legal Core base URL against strict HTTPS / loopback rules.

    - ``https://`` is allowed for remote global hosts.
    - ``http://`` is ONLY allowed for exact loopback literals/hosts
      (``127.0.0.1``, ``localhost``, ``::1``) — no DNS bypass or non-canonical IPv4.
    - Rejects embedded credentials, control characters, query strings, fragments,
      cloud metadata hosts, IPv4-mapped IPv6 addresses, and non-global IP literals.
    """
    if not isinstance(url, str) or not url.strip():
        raise SsrfGuardError(f"{label} must be a non-empty URL string.")

    cleaned = url.strip()
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in cleaned):
        raise SsrfGuardError(f"{label} must not contain control characters.")

    parsed = urllib.parse.urlsplit(cleaned)
    scheme = parsed.scheme.lower()
    if scheme not in ("https", "http"):
        raise SsrfGuardError(
            f"{label} scheme '{parsed.scheme}' is not allowed; use https:// or loopback http://."
        )
    if parsed.username is not None or parsed.password is not None:
        raise SsrfGuardError(f"{label} must not contain embedded credentials.")
    if parsed.query or parsed.fragment:
        raise SsrfGuardError(f"{label} must not contain query parameters or fragments.")

    raw_host = parsed.hostname
    if not raw_host:
        raise SsrfGuardError(f"{label} must include a valid hostname.")
    hostname = raw_host.strip().lower().rstrip(".")
    if not hostname:
        raise SsrfGuardError(f"{label} must include a valid hostname.")

    if hostname in _BLOCKED_METADATA_HOSTS:
        raise SsrfGuardError(f"{label} host '{hostname}' is blocked by SSRF policy.")

    ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address | None = None
    try:
        ip_obj = ipaddress.ip_address(hostname)
    except ValueError:
        ip_obj = None

    if ip_obj is None:
        # Reject non-canonical POSIX inet_aton IPv4 literals (e.g. 2130706433, 0x7f000001).
        try:
            socket.inet_aton(hostname)
        except OSError:
            pass
        else:
            raise SsrfGuardError(
                f"{label} non-canonical IPv4 literal '{hostname}' is blocked by SSRF policy."
            )

    if ip_obj is not None:
        if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
            raise SsrfGuardError(
                f"{label} IPv4-mapped IPv6 literal '{hostname}' is blocked by SSRF policy."
            )
        if ip_obj in _LOOPBACK_IPS:
            return cleaned.rstrip("/")
        if (
            not ip_obj.is_global
            or ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_unspecified
            or ip_obj.is_multicast
            or ip_obj.is_reserved
        ):
            raise SsrfGuardError(
                f"{label} non-global IP '{hostname}' is blocked by SSRF policy."
            )
        if scheme == "http":
            raise SsrfGuardError(
                f"{label} plain http:// is only allowed for exact loopback hosts "
                f"(127.0.0.1, localhost, ::1), got '{hostname}'."
            )
        return cleaned.rstrip("/")

    if scheme == "http" and hostname not in _EXACT_LOOPBACK_HOSTS:
        raise SsrfGuardError(
            f"{label} plain http:// is only allowed for exact loopback hosts "
            f"(127.0.0.1, localhost, ::1), got '{hostname}'."
        )

    return cleaned.rstrip("/")


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Strictly disable HTTP redirects on outbound SDK requests."""

    def redirect_request(  # type: ignore[override]
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: str,
        headers: Mapping[str, str],
        newurl: str,
    ) -> None:
        raise SsrfGuardError(
            f"Outbound HTTP redirect ({code}) blocked by SSRF policy."
        )


def _safe_transport(
    method: str,
    url: str,
    headers: Mapping[str, str],
    body: bytes | None,
    timeout: float,
) -> HttpResponse:
    """Stdlib transport that disables redirects and bounds response size."""
    req_headers = dict(headers)
    req_headers.setdefault("User-Agent", USER_AGENT)
    req = urllib.request.Request(url, data=body, headers=req_headers, method=method)
    opener = urllib.request.build_opener(_NoRedirectHandler())
    try:
        with opener.open(req, timeout=timeout) as resp:
            data = resp.read(DEFAULT_MAX_UPSTREAM_BYTES + 1)
            if len(data) > DEFAULT_MAX_UPSTREAM_BYTES:
                raise UpstreamResponseTooLargeError(
                    "Upstream response exceeded maximum allowed size."
                )
            return HttpResponse(
                status=resp.status,
                headers={k.lower(): v for k, v in resp.headers.items()},
                body=data,
            )
    except urllib.error.HTTPError as exc:
        try:
            err_data = exc.read(DEFAULT_MAX_UPSTREAM_BYTES)
            err_headers = {k.lower(): v for k, v in exc.headers.items()}
            err_status = exc.code
        finally:
            exc.close()
        return HttpResponse(
            status=err_status,
            headers=err_headers,
            body=err_data,
        )


class WebhookReplayCache:
    """Thread-safe bounded TTL replay cache keyed by ``X-DOS-Legal-Delivery-Id``."""

    def __init__(
        self,
        *,
        ttl_seconds: int = DEFAULT_REPLAY_TTL_SECONDS,
        max_entries: int = DEFAULT_REPLAY_MAX_ENTRIES,
    ) -> None:
        if ttl_seconds <= 0:
            raise ValueError("ttl_seconds must be positive.")
        if max_entries <= 0:
            raise ValueError("max_entries must be positive.")
        self._ttl_seconds = ttl_seconds
        self._max_entries = max_entries
        self._entries: OrderedDict[str, float] = OrderedDict()
        self._lock = threading.Lock()

    def _evict_expired(self, now_ts: float) -> None:
        cutoff = now_ts - self._ttl_seconds
        while self._entries:
            oldest_key, oldest_ts = next(iter(self._entries.items()))
            if oldest_ts <= cutoff:
                self._entries.pop(oldest_key, None)
            else:
                break

    def check_and_record(
        self, delivery_id: str, *, now_ts: float | None = None
    ) -> bool:
        """Return ``True`` if already seen within TTL; else record and return ``False``."""
        key = delivery_id.strip().lower()
        current = time.time() if now_ts is None else float(now_ts)
        with self._lock:
            self._evict_expired(current)
            if key in self._entries:
                return True
            while len(self._entries) >= self._max_entries:
                self._entries.popitem(last=False)
            self._entries[key] = current
            return False

    def __len__(self) -> int:
        with self._lock:
            return len(self._entries)


@dataclass
class AppConfig:
    """Server-side configuration for the FastAPI starter core."""

    api_key: str
    base_url: str = DEFAULT_BASE_URL
    webhook_secret: str = ""
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS
    max_webhook_bytes: int = DEFAULT_MAX_WEBHOOK_BYTES
    max_request_bytes: int = DEFAULT_MAX_REQUEST_BYTES
    replay_cache: WebhookReplayCache = field(default_factory=WebhookReplayCache)
    client: DosLawClient | None = None
    max_retries: int = 0

    def __post_init__(self) -> None:
        self.base_url = validate_base_url(self.base_url, label="DOS_LAW_BASE_URL")
        if self.timeout_seconds <= 0:
            raise ValueError("timeout_seconds must be positive.")
        if self.max_webhook_bytes <= 0:
            raise ValueError("max_webhook_bytes must be positive.")
        if self.max_request_bytes <= 0:
            raise ValueError("max_request_bytes must be positive.")

    @classmethod
    def from_env(cls, environ: Mapping[str, str] | None = None) -> AppConfig:
        env = os.environ if environ is None else environ
        return cls(
            api_key=(env.get("DOS_API_KEY") or "").strip(),
            base_url=(env.get("DOS_LAW_BASE_URL") or DEFAULT_BASE_URL).strip(),
            webhook_secret=(env.get("DOS_LAW_WEBHOOK_SECRET") or "").strip(),
        )

    def get_client(self) -> DosLawClient:
        if self.client is not None:
            return self.client
        if not self.api_key or self.api_key == "dos_sk_replace_me":
            raise ServerNotConfiguredError("Server-side DOS_API_KEY is not configured.")
        self.client = DosLawClient(
            api_key=self.api_key,
            base_url=self.base_url,
            timeout=self.timeout_seconds,
            max_retries=self.max_retries,
            transport=_safe_transport,
        )
        return self.client


@dataclass(frozen=True)
class Response:
    """Framework-agnostic HTTP response returned by ``handle_request``."""

    status: int
    headers: dict[str, str]
    body: bytes

    def json_body(self) -> Any:
        return json.loads(self.body.decode("utf-8"))

    def text_body(self) -> str:
        return self.body.decode("utf-8")


def _base_security_headers() -> dict[str, str]:
    return {
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "X-Frame-Options": "DENY",
    }


def _json_response(
    status: int,
    payload: Mapping[str, Any],
    *,
    no_store: bool = False,
    extra_headers: Mapping[str, str] | None = None,
) -> Response:
    headers = _base_security_headers()
    headers["Content-Type"] = "application/json; charset=utf-8"
    if no_store or status >= 400:
        headers["Cache-Control"] = "no-store"
    if extra_headers:
        headers.update(extra_headers)
    safe_payload = redact_secrets(dict(payload))
    encoded = json.dumps(safe_payload, ensure_ascii=False).encode("utf-8")
    return Response(status=status, headers=headers, body=encoded)


def _html_response(status: int, html_body: str) -> Response:
    headers = _base_security_headers()
    headers["Content-Type"] = "text/html; charset=utf-8"
    headers["Content-Security-Policy"] = HTML_CSP
    headers["Cache-Control"] = "no-store"
    return Response(status=status, headers=headers, body=html_body.encode("utf-8"))


def _error_response(
    status: int,
    code: str,
    message: str,
    *,
    request_id: str | None = None,
    retry_after_seconds: int | None = None,
) -> Response:
    err: dict[str, Any] = {
        "code": code,
        "message": redact_text(message),
    }
    if request_id:
        err["request_id"] = request_id
    extra: dict[str, str] = {}
    if retry_after_seconds is not None:
        extra["Retry-After"] = str(retry_after_seconds)
    return _json_response(
        status,
        {"ok": False, "error": err},
        no_store=True,
        extra_headers=extra or None,
    )


def _normalize_query(
    query: str | Mapping[str, str | Sequence[str]] | None,
) -> dict[str, str]:
    if query is None:
        return {}
    if isinstance(query, str):
        parsed = urllib.parse.parse_qs(query.lstrip("?"), keep_blank_values=True)
        return {k: vals[0] for k, vals in parsed.items() if vals}
    result: dict[str, str] = {}
    for k, v in query.items():
        if isinstance(v, str):
            result[str(k)] = v
        elif isinstance(v, Sequence) and len(v) > 0:
            result[str(k)] = str(v[0])
    return result


def _parse_optional_int(
    raw: str | None, *, field_name: str, minimum: int, maximum: int
) -> int | None:
    if raw is None or not raw.strip():
        return None
    cleaned = raw.strip()
    if not re.fullmatch(r"-?[0-9]+", cleaned):
        raise ValueError(f"{field_name} must be an integer between {minimum} and {maximum}.")
    value = int(cleaned)
    if value < minimum or value > maximum:
        raise ValueError(f"{field_name} must be an integer between {minimum} and {maximum}.")
    return value


def _validate_optional_iso_date(raw: str | None, *, field_name: str) -> str | None:
    if raw is None or not raw.strip():
        return None
    cleaned = raw.strip()
    if not _ISO_DATE_RE.match(cleaned):
        raise ValueError(f"{field_name} must be a valid ISO date (YYYY-MM-DD).")
    try:
        date.fromisoformat(cleaned)
    except ValueError as exc:
        raise ValueError(f"{field_name} must be a valid calendar date (YYYY-MM-DD).") from exc
    return cleaned


def _parse_truthy_flag(raw: str | None) -> bool:
    if raw is None:
        return False
    return raw.strip().lower() in ("1", "true", "yes")


def _annotate_vbhn_item(item: Mapping[str, Any]) -> dict[str, Any]:
    doc_uri = item.get("doc_uri") if isinstance(item.get("doc_uri"), str) else None
    doc_number = (
        item.get("doc_number") if isinstance(item.get("doc_number"), str) else None
    )
    is_vbhn = is_consolidated_legal_doc_ref(doc_uri=doc_uri, doc_number=doc_number)
    enriched = dict(item)
    enriched["is_vbhn"] = is_vbhn
    enriched["editorial_badge"] = VBHN_EDITORIAL_BADGE if is_vbhn else None
    enriched["vbhn_notice"] = VBHN_EDITORIAL_NOTICE if is_vbhn else None
    return enriched


def _annotate_template_item(item: Mapping[str, Any]) -> dict[str, Any]:
    enriched = dict(item)
    template_id = item.get("id")
    docx_path = item.get("docx_download_path")
    has_curated_docx = isinstance(template_id, str) and is_valid_curated_template_id(
        template_id
    ) and (
        docx_path is None or (isinstance(docx_path, str) and is_valid_docx_download_path(docx_path))
    )

    if has_curated_docx and isinstance(template_id, str):
        encoded_id = urllib.parse.quote(template_id.strip(), safe="")
        enriched["docx_export_url"] = f"/api/law/templates/{encoded_id}/docx"
        enriched["docx_available"] = True
    else:
        enriched["docx_export_url"] = None
        enriched["docx_available"] = False

    if "official_download_url" in enriched:
        enriched["official_download_url"] = sanitize_official_gov_download_url(
            enriched.get("official_download_url")
        )
    return enriched


def _map_upstream_error(exc: Exception) -> Response:
    if isinstance(exc, DosLawApiError):
        status = exc.status
        if status == 401:
            return _error_response(
                401,
                exc.code or "UPSTREAM_UNAUTHORIZED",
                "DOS Legal API authentication failed. Verify server-side DOS_API_KEY.",
                request_id=exc.request_id,
            )
        if status == 402:
            return _error_response(
                402,
                exc.code or "UPSTREAM_PAYMENT_REQUIRED",
                "DOS Legal API quota or plan entitlement required for this endpoint.",
                request_id=exc.request_id,
            )
        if status == 429:
            return _error_response(
                429,
                exc.code or "UPSTREAM_RATE_LIMITED",
                "DOS Legal API rate limit exceeded. Please retry after the suggested delay.",
                request_id=exc.request_id,
                retry_after_seconds=exc.retry_after_seconds,
            )
        if status in (500, 502, 503, 504):
            return _error_response(
                503,
                exc.code or "UPSTREAM_UNAVAILABLE",
                "DOS Legal API is temporarily unavailable. Please retry shortly.",
                request_id=exc.request_id,
                retry_after_seconds=exc.retry_after_seconds,
            )
        safe_status = status if 400 <= status < 500 else 502
        return _error_response(
            safe_status,
            exc.code or "UPSTREAM_API_ERROR",
            str(exc),
            request_id=exc.request_id,
        )
    if isinstance(exc, ServerNotConfiguredError):
        return _error_response(503, "SERVER_NOT_CONFIGURED", str(exc))
    if isinstance(exc, SsrfGuardError):
        return _error_response(502, "SSRF_BLOCKED", str(exc))
    if isinstance(exc, UpstreamResponseTooLargeError):
        return _error_response(502, "UPSTREAM_RESPONSE_TOO_LARGE", str(exc))
    if isinstance(exc, (urllib.error.URLError, TimeoutError, OSError)):
        return _error_response(
            503,
            "UPSTREAM_NETWORK_ERROR",
            "Unable to reach DOS Legal API upstream service.",
        )
    if isinstance(exc, ValueError):
        return _error_response(400, "INVALID_REQUEST", str(exc))
    return _error_response(500, "INTERNAL_ERROR", "Unexpected server error.")


def _handle_search(params: Mapping[str, str], config: AppConfig) -> Response:
    raw_q = params.get("q", "")
    cleaned_q = raw_q.strip()
    if not cleaned_q:
        return _error_response(400, "MISSING_QUERY", "Query parameter 'q' is required.")

    raw_domain = (params.get("domain") or "").strip()
    domains = [d.strip() for d in raw_domain.split(",") if d.strip()] if raw_domain else None

    try:
        as_of = _validate_optional_iso_date(params.get("as_of"), field_name="as_of")
        limit = _parse_optional_int(params.get("limit"), field_name="limit", minimum=1, maximum=50)
        client = config.get_client()
        evidence_pack = client.search_laws(
            query=cleaned_q,
            domains=domains,
            as_of_date=as_of,
            limit=limit,
        )
    except Exception as exc:  # noqa: BLE001
        return _map_upstream_error(exc)

    raw_items = evidence_pack.get("items") if isinstance(evidence_pack, Mapping) else None
    citations = (
        [_annotate_vbhn_item(it) for it in raw_items if isinstance(it, Mapping)]
        if isinstance(raw_items, list)
        else []
    )
    return _json_response(
        200,
        {
            "ok": True,
            "query": cleaned_q,
            "as_of": as_of,
            "evidence_pack": evidence_pack,
            "citations": citations,
        },
    )


def _handle_catalog(params: Mapping[str, str], config: AppConfig) -> Response:
    raw_q = params.get("q")
    cleaned_q: str | None = None
    if raw_q is not None:
        trimmed = raw_q.strip()
        if len(trimmed) > CATALOG_QUERY_MAX_LENGTH:
            return _error_response(
                400,
                "CATALOG_QUERY_TOO_LONG",
                f"Query parameter 'q' must be at most {CATALOG_QUERY_MAX_LENGTH} characters after trimming.",
            )
        cleaned_q = trimmed or None

    raw_domain = (params.get("domain") or "").strip() or None
    try:
        limit = _parse_optional_int(
            params.get("limit"), field_name="limit", minimum=1, maximum=100
        )
        offset = _parse_optional_int(
            params.get("offset"), field_name="offset", minimum=0, maximum=100_000
        )
        page = _parse_optional_int(
            params.get("page"), field_name="page", minimum=1, maximum=10_000
        )
        as_of = _validate_optional_iso_date(params.get("as_of"), field_name="as_of")
        if page is None and offset is not None:
            effective_limit = limit or 20
            page = (offset // effective_limit) + 1

        client = config.get_client()
        result = client.browse_catalog(
            q=cleaned_q,
            domain=raw_domain,
            as_of_date=as_of,
            page=page,
            limit=limit,
        )
    except Exception as exc:  # noqa: BLE001
        return _map_upstream_error(exc)

    degraded = bool(isinstance(result, Mapping) and result.get("degraded") is True)
    raw_items = result.get("items") if isinstance(result, Mapping) else None
    items = (
        [_annotate_vbhn_item(it) for it in raw_items if isinstance(it, Mapping)]
        if isinstance(raw_items, list)
        else []
    )
    payload: dict[str, Any] = {
        "ok": True,
        "query": cleaned_q,
        "domain": raw_domain,
        "degraded": degraded,
        "items": items,
        "pagination": result.get("pagination") if isinstance(result, Mapping) else None,
        "facets": result.get("facets") if isinstance(result, Mapping) else None,
    }
    if degraded:
        upstream_warning = result.get("warning") if isinstance(result, Mapping) else None
        payload["warning"] = (
            upstream_warning.strip()
            if isinstance(upstream_warning, str) and upstream_warning.strip()
            else CATALOG_DEGRADED_WARNING
        )
    return _json_response(200, payload, no_store=degraded)


def _handle_effectiveness(params: Mapping[str, str], config: AppConfig) -> Response:
    raw_uri = (params.get("uri") or "").strip()
    if not raw_uri or not is_valid_canonical_uri(raw_uri):
        return _error_response(
            400,
            "INVALID_CANONICAL_URI",
            "Query parameter 'uri' must be a valid canonical ELI/AKN URI (e.g. vn/luat/2020/59-2020-qh14).",
        )

    try:
        as_of = (
            _validate_optional_iso_date(params.get("as_of"), field_name="as_of")
            or datetime.now(timezone.utc).date().isoformat()
        )
        client = config.get_client()
        result = client.check_effectiveness(
            doc_uri_or_node_uri=raw_uri,
            as_of_date=as_of,
        )
    except Exception as exc:  # noqa: BLE001
        return _map_upstream_error(exc)

    doc_number = result.get("doc_number") if isinstance(result, Mapping) else None
    is_vbhn = is_consolidated_legal_doc_ref(
        doc_uri=raw_uri,
        doc_number=doc_number if isinstance(doc_number, str) else None,
    )
    payload: dict[str, Any] = {
        "ok": True,
        "uri": raw_uri,
        "as_of": as_of,
        "is_vbhn": is_vbhn,
        "editorial_badge": VBHN_EDITORIAL_BADGE if is_vbhn else None,
        "vbhn_notice": VBHN_EDITORIAL_NOTICE if is_vbhn else None,
        "effectiveness": result,
    }
    return _json_response(200, payload)


def _handle_templates_list(params: Mapping[str, str], config: AppConfig) -> Response:
    raw_q = (params.get("q") or "").strip() or None
    raw_category = (params.get("category") or params.get("domain") or "").strip() or None
    docx_only = _parse_truthy_flag(params.get("docx"))
    raw_source_type = (params.get("source_type") or "").strip() or None
    if docx_only and raw_source_type is None:
        raw_source_type = "curated_contract"
    raw_status = (params.get("status") or "").strip() or None

    try:
        page = _parse_optional_int(
            params.get("page"), field_name="page", minimum=1, maximum=1000
        )
        limit = _parse_optional_int(
            params.get("limit"), field_name="limit", minimum=1, maximum=100
        )
        as_of = _validate_optional_iso_date(params.get("as_of"), field_name="as_of")
        client = config.get_client()
        result = client.list_templates(
            q=raw_q,
            domain=raw_category,
            source_type=raw_source_type,  # type: ignore[arg-type]
            status=raw_status,  # type: ignore[arg-type]
            as_of_date=as_of,
            page=page,
            limit=limit,
        )
    except Exception as exc:  # noqa: BLE001
        return _map_upstream_error(exc)

    raw_items = result.get("items") if isinstance(result, Mapping) else None
    items = (
        [_annotate_template_item(it) for it in raw_items if isinstance(it, Mapping)]
        if isinstance(raw_items, list)
        else []
    )
    if docx_only:
        items = [it for it in items if it.get("docx_export_url")]

    return _json_response(
        200,
        {
            "ok": True,
            "query": raw_q,
            "category": raw_category,
            "docx_only": docx_only,
            "items": items,
            "pagination": result.get("pagination") if isinstance(result, Mapping) else None,
        },
    )


def _handle_template_detail(
    template_id: str,
    params: Mapping[str, str],
    config: AppConfig,
    *,
    force_docx: bool = False,
) -> Response:
    decoded_id = urllib.parse.unquote(template_id).strip()
    if force_docx or _parse_truthy_flag(params.get("docx")):
        if not is_valid_curated_template_id(decoded_id):
            return _error_response(
                400,
                "INVALID_CURATED_TEMPLATE_ID",
                "DOCX export requires a curated template ID (e.g. curated:hdld-khong-xac-dinh-thoi-han).",
            )
        try:
            client = config.get_client()
            docx_res = client.download_template_docx(decoded_id)
        except Exception as exc:  # noqa: BLE001
            return _map_upstream_error(exc)

        headers = _base_security_headers()
        headers["Content-Type"] = docx_res.content_type
        safe_filename = sanitize_docx_filename(
            docx_res.filename, fallback_slug=decoded_id.split(":", 1)[-1]
        )
        headers["Content-Disposition"] = f'attachment; filename="{safe_filename}"'
        headers["Cache-Control"] = "no-store"
        return Response(status=200, headers=headers, body=docx_res.data)

    if not is_valid_template_id(decoded_id):
        return _error_response(
            400,
            "INVALID_TEMPLATE_ID",
            "Template ID must match proc:<id>, app:<version_id>, or curated:<slug>.",
        )

    try:
        as_of = _validate_optional_iso_date(params.get("as_of"), field_name="as_of")
        client = config.get_client()
        detail = client.get_template(decoded_id, as_of_date=as_of)
    except Exception as exc:  # noqa: BLE001
        return _map_upstream_error(exc)

    annotated = (
        _annotate_template_item(detail)
        if isinstance(detail, Mapping)
        else {"id": decoded_id, "detail": detail}
    )
    return _json_response(
        200,
        {
            "ok": True,
            "template": annotated,
            "docx_export_url": annotated.get("docx_export_url"),
        },
    )


def _handle_risk(raw_body: bytes, config: AppConfig) -> Response:
    if len(raw_body) > config.max_request_bytes:
        return _error_response(
            413,
            "PAYLOAD_TOO_LARGE",
            f"Request body exceeds maximum allowed size of {config.max_request_bytes} bytes.",
        )

    try:
        parsed = json.loads(raw_body.decode("utf-8")) if raw_body else {}
    except (UnicodeDecodeError, ValueError, RecursionError):
        return _error_response(400, "INVALID_JSON", "Request body must be valid UTF-8 JSON.")

    if not isinstance(parsed, dict):
        return _error_response(400, "INVALID_PAYLOAD", "Request body must be a JSON object.")

    tax_code = parsed.get("tax_code")
    if not isinstance(tax_code, str) or not is_valid_tax_code(tax_code.strip()):
        return _error_response(
            400,
            "INVALID_TAX_CODE",
            "tax_code must be a valid 10-digit MST, 10-3 branch MST, or 12-digit CCCD.",
        )
    cleaned_tax_code = tax_code.strip()

    try:
        client = config.get_client()
        if parsed.get("invoice_date") is not None:
            mode = "invoice_vendor_risk"
            result = client.check_invoice_vendor_risk(
                tax_code=cleaned_tax_code,
                invoice_date=parsed["invoice_date"],
                invoice_amount_vnd=parsed.get("invoice_amount_vnd"),
                same_day_total_vnd=parsed.get("same_day_total_vnd"),
                invoice_type=parsed.get("invoice_type"),
            )
        else:
            mode = "business_risk"
            result = client.check_business_risk(
                tax_code=cleaned_tax_code,
                include_industries=parsed.get("include_industries"),
                include_fuzzy_matches=parsed.get("include_fuzzy_matches"),
                force_refresh=parsed.get("force_refresh"),
            )
    except Exception as exc:  # noqa: BLE001
        return _map_upstream_error(exc)

    return _json_response(
        200,
        {
            "ok": True,
            "mode": mode,
            "tax_code": cleaned_tax_code,
            "result": result,
        },
        no_store=True,
    )


def _handle_webhook(
    headers: Mapping[str, str | Sequence[str]],
    raw_body: bytes,
    config: AppConfig,
) -> Response:
    if len(raw_body) > config.max_webhook_bytes:
        return _error_response(
            413,
            "WEBHOOK_PAYLOAD_TOO_LARGE",
            f"Webhook payload exceeds maximum allowed size of {config.max_webhook_bytes} bytes.",
        )

    if not config.webhook_secret or len(config.webhook_secret) < MIN_WEBHOOK_SECRET_LENGTH:
        return _error_response(
            500,
            "WEBHOOK_SECRET_NOT_CONFIGURED",
            f"DOS_LAW_WEBHOOK_SECRET must be configured with at least {MIN_WEBHOOK_SECRET_LENGTH} characters.",
        )

    verification = verify_webhook_signature(
        config.webhook_secret,
        raw_body,
        headers,
    )
    if not verification.valid or not verification.delivery_id:
        return _error_response(
            401,
            verification.code or "WEBHOOK_SIGNATURE_INVALID",
            f"Webhook signature verification failed: {verification.reason or 'invalid_signature'}.",
        )

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return _error_response(
            400, "WEBHOOK_INVALID_JSON", "Webhook body must be valid UTF-8 JSON."
        )
    if not isinstance(payload, dict):
        return _error_response(
            400, "WEBHOOK_INVALID_PAYLOAD", "Webhook body must be a JSON object."
        )

    is_duplicate = config.replay_cache.check_and_record(verification.delivery_id)
    if is_duplicate:
        return _json_response(
            200,
            {
                "ok": True,
                "duplicate": True,
                "processed": False,
                "delivery_id": verification.delivery_id,
            },
            no_store=True,
        )

    return _json_response(
        200,
        {
            "ok": True,
            "duplicate": False,
            "processed": True,
            "delivery_id": verification.delivery_id,
            "timestamp": verification.timestamp,
            "event_type": payload.get("event_type"),
        },
        no_store=True,
    )


def render_home_html(
    *,
    query: str = "",
    uri: str = "",
    as_of: str = "",
    catalog_data: Mapping[str, Any] | None = None,
    effectiveness_data: Mapping[str, Any] | None = None,
    error_message: str | None = None,
) -> str:
    """Render an XSS-safe server-side HTML UI (zero client-side API keys or JS)."""
    esc = lambda value: html.escape(str(value), quote=True)  # noqa: E731

    sections: list[str] = []

    if error_message:
        sections.append(
            f'<div class="banner banner-error" role="alert">{esc(redact_text(error_message))}</div>'
        )

    if catalog_data is not None:
        if catalog_data.get("degraded") is True:
            warning = catalog_data.get("warning") or CATALOG_DEGRADED_WARNING
            sections.append(
                '<div class="banner banner-warning" role="alert">'
                f"<strong>Degraded Mode:</strong> {esc(warning)}"
                "</div>"
            )
        items = catalog_data.get("items") or []
        rows: list[str] = []
        for item in items:
            if not isinstance(item, Mapping):
                continue
            doc_num = esc(item.get("doc_number") or item.get("doc_uri") or "Unknown")
            title = esc(item.get("title") or "")
            status = esc(item.get("effectiveness_status") or "unknown")
            badge_html = (
                f' <span class="badge-vbhn">{esc(VBHN_EDITORIAL_BADGE)}</span>'
                if item.get("is_vbhn") is True
                else ""
            )
            rows.append(
                f"<li><strong>{doc_num}</strong> [{status}]{badge_html} — {title}</li>"
            )
        list_html = f"<ul>{''.join(rows)}</ul>" if rows else "<p>No catalog results.</p>"
        sections.append(f"<section><h2>Catalog Results</h2>{list_html}</section>")

    if effectiveness_data is not None:
        eff = effectiveness_data.get("effectiveness") or {}
        eff_status = esc(
            eff.get("status") if isinstance(eff, Mapping) else "unknown"
        )
        badge_html = (
            f'<p><span class="badge-vbhn">{esc(VBHN_EDITORIAL_BADGE)}</span> '
            f"{esc(VBHN_EDITORIAL_NOTICE)}</p>"
            if effectiveness_data.get("is_vbhn") is True
            else ""
        )
        sections.append(
            "<section>"
            "<h2>Effectiveness Check</h2>"
            f"<p><strong>URI:</strong> <code>{esc(effectiveness_data.get('uri') or uri)}</code> "
            f"(as of <code>{esc(effectiveness_data.get('as_of') or as_of)}</code>) — "
            f"Status: <strong>{eff_status}</strong></p>"
            f"{badge_html}"
            "</section>"
        )

    dynamic_body = "".join(sections)
    return (
        "<!DOCTYPE html>\n"
        '<html lang="en">\n'
        "<head>\n"
        '  <meta charset="utf-8">\n'
        '  <meta name="viewport" content="width=device-width, initial-scale=1">\n'
        "  <title>DOS Legal Core — FastAPI Full-Stack Starter</title>\n"
        "  <style>\n"
        "    body { font-family: system-ui, sans-serif; max-width: 880px; margin: 2rem auto; padding: 0 1rem; color: #1f2937; }\n"
        "    h1 { font-size: 1.5rem; margin-bottom: 0.25rem; }\n"
        "    form { display: flex; gap: 0.5rem; flex-wrap: wrap; margin: 1rem 0; }\n"
        "    input { padding: 0.5rem; border: 1px solid #cbd5e1; border-radius: 4px; flex: 1; min-width: 200px; }\n"
        "    button { padding: 0.5rem 1rem; border: 0; border-radius: 4px; background: #1d4ed8; color: #fff; cursor: pointer; }\n"
        "    .banner { padding: 0.75rem 1rem; border-radius: 6px; margin: 1rem 0; }\n"
        "    .banner-warning { background: #fef3c7; border: 1px solid #f59e0b; color: #92400e; }\n"
        "    .banner-error { background: #fee2e2; border: 1px solid #ef4444; color: #991b1b; }\n"
        "    .badge-vbhn { display: inline-block; padding: 0.125rem 0.5rem; border-radius: 999px; background: #ede9fe; color: #5b21b6; font-size: 0.8rem; font-weight: 600; }\n"
        "    code { background: #f1f5f9; padding: 0.1rem 0.3rem; border-radius: 3px; }\n"
        "  </style>\n"
        "</head>\n"
        "<body>\n"
        "  <h1>DOS Legal Core — FastAPI Full-Stack Starter</h1>\n"
        "  <p>Server-side Vietnamese legal research starter (API key stays strictly on the server).</p>\n"
        '  <form method="GET" action="/">\n'
        f'    <input type="text" name="q" value="{esc(query)}" placeholder="Search catalog (max 160 chars)..." maxlength="160">\n'
        '    <button type="submit">Browse Catalog</button>\n'
        "  </form>\n"
        '  <form method="GET" action="/">\n'
        f'    <input type="text" name="uri" value="{esc(uri)}" placeholder="Canonical URI (e.g. vn/luat/2020/59-2020-qh14)">\n'
        f'    <input type="text" name="as_of" value="{esc(as_of)}" placeholder="YYYY-MM-DD">\n'
        '    <button type="submit">Check Effectiveness</button>\n'
        "  </form>\n"
        f"  {dynamic_body}\n"
        "  <hr>\n"
        "  <h2>Server-Side API Routes</h2>\n"
        "  <ul>\n"
        "    <li><code>GET /api/law/search?q=&amp;domain=&amp;as_of=</code></li>\n"
        "    <li><code>GET /api/law/catalog?q=&amp;domain=&amp;limit=&amp;offset=</code></li>\n"
        "    <li><code>GET /api/law/effectiveness?uri=&amp;as_of=</code></li>\n"
        "    <li><code>GET /api/law/templates?q=&amp;category=&amp;docx=</code> &amp; <code>GET /api/law/templates/&lt;id&gt;</code></li>\n"
        "    <li><code>POST /api/law/risk</code></li>\n"
        "    <li><code>GET /api/law/hs-codes?q=&amp;chapter=&amp;level=&amp;regime=&amp;as_of=</code></li>\n"
        "    <li><code>POST /api/law/hs-codes/calculate</code></li>\n"
        "    <li><code>GET /api/law/procedures?q=&amp;level=&amp;agency_code=&amp;category=&amp;full_process=</code></li>\n"
        "    <li><code>GET /api/law/procedures/&lt;codeOrSlug&gt;</code></li>\n"
        "    <li><code>POST /api/law/webhooks/legal-watch</code></li>\n"
        "  </ul>\n"
        "</body>\n"
        "</html>\n"
    )


_ASCII_INT_RE = re.compile(r"\A[0-9]+\Z")


def _parse_ascii_int(raw: str, min_val: int, max_val: int) -> int | None:
    if len(raw) > 10 or not _ASCII_INT_RE.fullmatch(raw):
        return None
    val = int(raw)
    return val if min_val <= val <= max_val else None


def _is_valid_finite_number(
    value: Any,
    *,
    min_val: float,
    max_val: float,
    strictly_positive: bool = False,
) -> bool:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    try:
        as_float = float(value)
    except OverflowError:
        return False
    if not math.isfinite(as_float):
        return False
    if strictly_positive:
        return value > 0 and value <= max_val
    return min_val <= value <= max_val


def _sanitize_procedure_item(item: Mapping[str, Any]) -> dict[str, Any]:
    out = dict(item)
    raw_url = out.get("source_url")
    cleaned = raw_url.strip() if isinstance(raw_url, str) else ""
    verified = bool(cleaned and is_valid_dvcqg_source_url(cleaned))
    out["source_url"] = cleaned if verified else None
    out["dvcqg_url_verified"] = verified
    return out


def _sanitize_hs_item(item: Mapping[str, Any]) -> dict[str, Any]:
    out = dict(item)
    raw_url = out.get("source_url")
    if isinstance(raw_url, str):
        cleaned = raw_url.strip()
        out["source_url"] = cleaned if is_safe_hs_source_url(cleaned) else None
    return out


def _handle_hs_codes_search(params: Mapping[str, str], config: AppConfig) -> Response:
    raw_q = params.get("q")
    cleaned_q: str | None = None
    if raw_q is not None and raw_q.strip():
        trimmed = raw_q.strip()
        if len(trimmed) > 200:
            return _error_response(
                400, "INVALID_QUERY", "Query parameter 'q' must be 1..200 characters."
            )
        cleaned_q = trimmed

    raw_chapter = (params.get("chapter") or "").strip()
    chapter: str | None = None
    if raw_chapter:
        if not is_valid_hs_chapter(raw_chapter):
            return _error_response(
                400,
                "INVALID_HS_CHAPTER",
                "Query parameter 'chapter' must be a valid 2-digit HS chapter (00..99).",
            )
        chapter = raw_chapter

    raw_level = (params.get("level") or "").strip()
    level: int | None = None
    if raw_level:
        parsed_level = _parse_ascii_int(raw_level, 2, 8)
        if parsed_level is None or parsed_level not in HS_CODE_LEVELS:
            return _error_response(
                400,
                "INVALID_HS_LEVEL",
                "Query parameter 'level' must be one of 2, 4, 6, or 8.",
            )
        level = parsed_level

    raw_regime = (params.get("regime") or "").strip()
    regime: str | None = None
    if raw_regime:
        norm_regime = raw_regime.upper()
        if norm_regime not in HS_TARIFF_REGIMES:
            return _error_response(
                400,
                "INVALID_TARIFF_REGIME",
                "Query parameter 'regime' must be a supported HS tariff regime.",
            )
        regime = norm_regime

    try:
        as_of = _validate_optional_iso_date(params.get("as_of"), field_name="as_of")
    except ValueError as exc:
        return _error_response(400, "INVALID_DATE", str(exc))

    raw_page = (params.get("page") or "").strip()
    page: int | None = None
    if raw_page:
        page = _parse_ascii_int(raw_page, 1, 200)
        if page is None:
            return _error_response(
                400, "INVALID_PAGE", "Query parameter 'page' must be an integer between 1 and 200."
            )

    raw_limit = (params.get("limit") or "").strip()
    limit: int | None = None
    if raw_limit:
        limit = _parse_ascii_int(raw_limit, 1, 50)
        if limit is None:
            return _error_response(
                400, "INVALID_LIMIT", "Query parameter 'limit' must be an integer between 1 and 50."
            )

    try:
        client = config.get_client()
        result = client.search_hs_codes(
            q=cleaned_q,
            chapter=chapter,
            level=level,
            regime=regime,
            as_of=as_of,
            page=page,
            limit=limit,
        )
    except Exception as exc:  # noqa: BLE001
        return _map_upstream_error(exc)

    raw_items = result.get("items") if isinstance(result, Mapping) else None
    items = [
        _sanitize_hs_item(it)
        for it in (raw_items if isinstance(raw_items, list) else [])
        if isinstance(it, Mapping)
    ]
    payload = dict(result) if isinstance(result, Mapping) else {}
    payload["ok"] = True
    payload["items"] = items
    payload["disclaimer"] = HS_TARIFF_DISCLAIMER
    return _json_response(200, payload)


def _handle_hs_tariff_calculate(raw_body: bytes, config: AppConfig) -> Response:
    if len(raw_body) > config.max_request_bytes:
        return _error_response(
            413,
            "PAYLOAD_TOO_LARGE",
            f"Request body exceeds maximum allowed size of {config.max_request_bytes} bytes.",
        )
    try:
        parsed = json.loads(raw_body.decode("utf-8")) if raw_body else {}
    except (UnicodeDecodeError, ValueError, RecursionError):
        return _error_response(400, "INVALID_JSON", "Request body must be valid UTF-8 JSON.")
    if not isinstance(parsed, dict):
        return _error_response(400, "INVALID_PAYLOAD", "Request body must be a JSON object.")

    raw_hs = parsed.get("hs_code")
    normalized_hs = (
        normalize_hs_code_input(raw_hs.strip())
        if isinstance(raw_hs, str) and raw_hs.strip()
        else None
    )
    if not normalized_hs or not is_valid_hs_code(normalized_hs):
        return _error_response(
            400,
            "INVALID_HS_CODE",
            "Field 'hs_code' must be a valid 2-, 4-, 6-, or 8-digit HS code.",
        )

    cif_value = parsed.get("cif_value")
    if not _is_valid_finite_number(cif_value, min_val=0.0, max_val=1e15, strictly_positive=True):
        return _error_response(
            400,
            "INVALID_CIF_VALUE",
            "Field 'cif_value' must be a finite positive number <= 1e15.",
        )

    raw_currency = parsed.get("currency", "VND")
    if not isinstance(raw_currency, str) or raw_currency.strip().upper() not in HS_TARIFF_CURRENCIES:
        return _error_response(400, "INVALID_CURRENCY", "Field 'currency' must be 'VND' or 'USD'.")
    currency = raw_currency.strip().upper()

    exchange_rate_vnd = parsed.get("exchange_rate_vnd")
    if exchange_rate_vnd is not None:
        if not _is_valid_finite_number(
            exchange_rate_vnd, min_val=0.0, max_val=1e9, strictly_positive=True
        ):
            return _error_response(
                400,
                "INVALID_EXCHANGE_RATE",
                "Field 'exchange_rate_vnd' must be a finite positive number <= 1e9.",
            )
    if currency == "USD" and exchange_rate_vnd is None:
        return _error_response(
            400,
            "INVALID_EXCHANGE_RATE",
            "Field 'exchange_rate_vnd' is required when currency is 'USD'.",
        )

    raw_regime = parsed.get("regime", "MFN")
    if not isinstance(raw_regime, str) or raw_regime.strip().upper() not in HS_TARIFF_REGIMES:
        return _error_response(
            400, "INVALID_TARIFF_REGIME", "Field 'regime' must be a supported HS tariff regime."
        )
    regime = raw_regime.strip().upper()

    vat_rate_pct = parsed.get("vat_rate_pct")
    if vat_rate_pct is not None and not _is_valid_finite_number(
        vat_rate_pct, min_val=0.0, max_val=100.0
    ):
        return _error_response(
            400, "INVALID_VAT_RATE", "Field 'vat_rate_pct' must be between 0 and 100."
        )

    sct_rate_pct = parsed.get("sct_rate_pct")
    if sct_rate_pct is not None and not _is_valid_finite_number(
        sct_rate_pct, min_val=0.0, max_val=500.0
    ):
        return _error_response(
            400, "INVALID_SCT_RATE", "Field 'sct_rate_pct' must be between 0 and 500."
        )

    raw_as_of = parsed.get("as_of")
    as_of: str | None = None
    if raw_as_of is not None:
        if not isinstance(raw_as_of, str):
            return _error_response(
                400, "INVALID_DATE", "Field 'as_of' must be a valid YYYY-MM-DD string."
            )
        if raw_as_of.strip():
            try:
                as_of = _validate_optional_iso_date(raw_as_of, field_name="as_of")
            except ValueError as exc:
                return _error_response(400, "INVALID_DATE", str(exc))

    try:
        client = config.get_client()
        result = client.calculate_hs_tariff(
            hs_code=normalized_hs,
            cif_value=cif_value,
            currency=currency,
            exchange_rate_vnd=exchange_rate_vnd,
            regime=regime,
            vat_rate_pct=vat_rate_pct,
            sct_rate_pct=sct_rate_pct,
            as_of=as_of,
        )
    except Exception as exc:  # noqa: BLE001
        return _map_upstream_error(exc)

    payload = dict(result) if isinstance(result, Mapping) else {"result": result}
    payload["ok"] = True
    payload["disclaimer"] = HS_TARIFF_DISCLAIMER
    return _json_response(200, payload, no_store=True)


def _handle_procedures_search(params: Mapping[str, str], config: AppConfig) -> Response:
    raw_q = params.get("q")
    cleaned_q: str | None = None
    if raw_q is not None and raw_q.strip():
        trimmed = raw_q.strip()
        if len(trimmed) > 200:
            return _error_response(
                400, "INVALID_QUERY", "Query parameter 'q' must be 1..200 characters."
            )
        cleaned_q = trimmed

    raw_level = (params.get("level") or "").strip()
    level: str | None = None
    if raw_level:
        if raw_level not in PROCEDURE_LEVELS:
            return _error_response(
                400,
                "INVALID_PROCEDURE_LEVEL",
                "Query parameter 'level' must be one of ministry, province, or ward.",
            )
        level = raw_level

    raw_agency = (params.get("agency_code") or "").strip()
    if len(raw_agency) > 64:
        return _error_response(
            400, "INVALID_AGENCY_CODE", "Query parameter 'agency_code' must be <= 64 characters."
        )
    agency_code = raw_agency or None

    raw_category = (params.get("category") or "").strip()
    if len(raw_category) > 200:
        return _error_response(
            400, "INVALID_CATEGORY", "Query parameter 'category' must be <= 200 characters."
        )
    category = raw_category or None

    raw_fp = (params.get("full_process") or "").strip().lower()
    full_process: bool | None = None
    if raw_fp:
        if raw_fp in ("true", "1"):
            full_process = True
        elif raw_fp in ("false", "0"):
            full_process = False
        else:
            return _error_response(
                400,
                "INVALID_FULL_PROCESS",
                "Query parameter 'full_process' must be true, false, 1, or 0.",
            )

    raw_page = (params.get("page") or "").strip()
    page: int | None = None
    if raw_page:
        page = _parse_ascii_int(raw_page, 1, 1000)
        if page is None:
            return _error_response(
                400, "INVALID_PAGE", "Query parameter 'page' must be between 1 and 1000."
            )

    raw_ps = (params.get("page_size") or params.get("limit") or "").strip()
    page_size: int | None = None
    if raw_ps:
        page_size = _parse_ascii_int(raw_ps, 1, 50)
        if page_size is None:
            return _error_response(
                400, "INVALID_PAGE_SIZE", "Query parameter 'page_size' must be between 1 and 50."
            )

    try:
        client = config.get_client()
        result = client.search_procedures(
            q=cleaned_q,
            level=level,
            agency_code=agency_code,
            category=category,
            full_process=full_process,
            page=page,
            page_size=page_size,
        )
    except Exception as exc:  # noqa: BLE001
        return _map_upstream_error(exc)

    raw_items = result.get("items") if isinstance(result, Mapping) else None
    items = [
        _sanitize_procedure_item(it)
        for it in (raw_items if isinstance(raw_items, list) else [])
        if isinstance(it, Mapping)
    ]
    payload = dict(result) if isinstance(result, Mapping) else {}
    payload["ok"] = True
    payload["items"] = items
    payload["dvcqg_allowlist_prefix"] = DVCQG_SOURCE_URL_PREFIX
    payload["disclaimer"] = TTHC_PROCEDURE_DISCLAIMER
    return _json_response(200, payload)


def _handle_procedure_detail(
    code_or_slug: str, params: Mapping[str, str], config: AppConfig
) -> Response:
    decoded = urllib.parse.unquote(code_or_slug).strip()
    if not is_valid_procedure_code_or_slug(decoded):
        return _error_response(
            400,
            "INVALID_PROCEDURE_CODE",
            "Procedure codeOrSlug must be 1..200 ASCII alphanumeric/dot/underscore/hyphen characters without '..' or slashes.",
        )

    raw_as_of = params.get("as_of_date") or params.get("as_of")
    try:
        as_of_date = _validate_optional_iso_date(raw_as_of, field_name="as_of_date")
    except ValueError as exc:
        return _error_response(400, "INVALID_DATE", str(exc))

    try:
        client = config.get_client()
        detail = client.get_procedure(decoded, as_of_date=as_of_date)
    except Exception as exc:  # noqa: BLE001
        return _map_upstream_error(exc)

    payload = _sanitize_procedure_item(detail) if isinstance(detail, Mapping) else {"procedure_code": decoded}
    payload["ok"] = True
    payload["dvcqg_allowlist_prefix"] = DVCQG_SOURCE_URL_PREFIX
    payload["disclaimer"] = TTHC_PROCEDURE_DISCLAIMER
    return _json_response(200, payload)


def _handle_home(params: Mapping[str, str], config: AppConfig) -> Response:
    q = (params.get("q") or "").strip()
    uri = (params.get("uri") or "").strip()
    as_of = (params.get("as_of") or "").strip()

    catalog_data: Mapping[str, Any] | None = None
    effectiveness_data: Mapping[str, Any] | None = None
    error_message: str | None = None

    if q:
        cat_resp = _handle_catalog(params, config)
        cat_json = cat_resp.json_body()
        if cat_resp.status == 200:
            catalog_data = cat_json
        else:
            err = cat_json.get("error") if isinstance(cat_json, Mapping) else {}
            error_message = err.get("message") if isinstance(err, Mapping) else "Catalog error."

    if uri:
        eff_resp = _handle_effectiveness(params, config)
        eff_json = eff_resp.json_body()
        if eff_resp.status == 200:
            effectiveness_data = eff_json
        else:
            err = eff_json.get("error") if isinstance(eff_json, Mapping) else {}
            error_message = err.get("message") if isinstance(err, Mapping) else "Effectiveness error."

    html_doc = render_home_html(
        query=q,
        uri=uri,
        as_of=as_of,
        catalog_data=catalog_data,
        effectiveness_data=effectiveness_data,
        error_message=error_message,
    )
    return _html_response(200, html_doc)


def handle_request(
    method: str,
    path: str,
    query: str | Mapping[str, str | Sequence[str]] | None,
    headers: Mapping[str, str | Sequence[str]] | None,
    body: bytes | str | None,
    config: AppConfig,
) -> Response:
    """Pure request dispatcher implementing all 6 DOS Legal API routes + HTML UI."""
    norm_method = method.strip().upper()
    norm_path = path.split("?", 1)[0].rstrip("/") or "/"
    params = _normalize_query(query)
    norm_headers: Mapping[str, str | Sequence[str]] = headers or {}
    if body is None:
        raw_body = b""
    elif isinstance(body, str):
        raw_body = body.encode("utf-8")
    else:
        raw_body = bytes(body)

    if norm_path == "/":
        if norm_method != "GET":
            return _error_response(405, "METHOD_NOT_ALLOWED", "Use GET for '/'.")
        return _handle_home(params, config)

    if norm_path == "/healthz":
        if norm_method != "GET":
            return _error_response(405, "METHOD_NOT_ALLOWED", "Use GET for '/healthz'.")
        return _json_response(200, {"ok": True, "version": STARTER_VERSION})

    if norm_path == "/api/law/search":
        if norm_method != "GET":
            return _error_response(405, "METHOD_NOT_ALLOWED", "Use GET for '/api/law/search'.")
        return _handle_search(params, config)

    if norm_path == "/api/law/catalog":
        if norm_method != "GET":
            return _error_response(405, "METHOD_NOT_ALLOWED", "Use GET for '/api/law/catalog'.")
        return _handle_catalog(params, config)

    if norm_path == "/api/law/effectiveness":
        if norm_method != "GET":
            return _error_response(
                405, "METHOD_NOT_ALLOWED", "Use GET for '/api/law/effectiveness'."
            )
        return _handle_effectiveness(params, config)

    if norm_path == "/api/law/templates":
        if norm_method != "GET":
            return _error_response(
                405, "METHOD_NOT_ALLOWED", "Use GET for '/api/law/templates'."
            )
        return _handle_templates_list(params, config)

    if norm_path.startswith("/api/law/templates/"):
        if norm_method != "GET":
            return _error_response(
                405, "METHOD_NOT_ALLOWED", "Use GET for '/api/law/templates/<id>'."
            )
        remainder = norm_path[len("/api/law/templates/") :]
        if remainder.endswith("/docx"):
            template_id = remainder[: -len("/docx")]
            return _handle_template_detail(
                template_id, params, config, force_docx=True
            )
        if "/" in remainder:
            return _error_response(404, "NOT_FOUND", "Unknown template sub-route.")
        return _handle_template_detail(remainder, params, config, force_docx=False)

    if norm_path == "/api/law/risk":
        if norm_method != "POST":
            return _error_response(405, "METHOD_NOT_ALLOWED", "Use POST for '/api/law/risk'.")
        return _handle_risk(raw_body, config)

    if norm_path == "/api/law/hs-codes":
        if norm_method != "GET":
            return _error_response(
                405, "METHOD_NOT_ALLOWED", "Use GET for '/api/law/hs-codes'."
            )
        return _handle_hs_codes_search(params, config)

    if norm_path == "/api/law/hs-codes/calculate":
        if norm_method != "POST":
            return _error_response(
                405, "METHOD_NOT_ALLOWED", "Use POST for '/api/law/hs-codes/calculate'."
            )
        return _handle_hs_tariff_calculate(raw_body, config)

    if norm_path == "/api/law/procedures":
        if norm_method != "GET":
            return _error_response(
                405, "METHOD_NOT_ALLOWED", "Use GET for '/api/law/procedures'."
            )
        return _handle_procedures_search(params, config)

    if norm_path.startswith("/api/law/procedures/"):
        if norm_method != "GET":
            return _error_response(
                405, "METHOD_NOT_ALLOWED", "Use GET for '/api/law/procedures/<codeOrSlug>'."
            )
        remainder = norm_path[len("/api/law/procedures/") :]
        if "/" in remainder:
            return _error_response(
                400,
                "INVALID_PROCEDURE_CODE",
                "Procedure codeOrSlug must not contain path separators.",
            )
        return _handle_procedure_detail(remainder, params, config)

    if norm_path == "/api/law/webhooks/legal-watch":
        if norm_method != "POST":
            return _error_response(
                405,
                "METHOD_NOT_ALLOWED",
                "Use POST for '/api/law/webhooks/legal-watch'.",
            )
        return _handle_webhook(norm_headers, raw_body, config)

    return _error_response(404, "NOT_FOUND", f"Route '{norm_path}' not found.")
