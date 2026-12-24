"""Zero-dependency Django 5 Full-Stack Web Starter core integrating the ``dos-law`` SDK.

Requires Python 3.11+ standard library and the official ``dos_law`` SDK (with an
automatic monorepo fallback to ``../../sdks/python/src`` when running without an
editable install).

Security & compliance guarantees:
- ``DOS_API_KEY`` and ``DOS_LAW_WEBHOOK_SECRET`` remain strictly server-side and are
  never exposed in HTML, JSON responses, or error messages.
- Outbound ``DOS_LAW_BASE_URL`` enforces strict ``https://`` for remote hosts and
  allows plain ``http://`` ONLY for explicit loopback literals
  (``127.0.0.1``, ``localhost``, ``::1``) with no redirects.
- ``GET /api/law/catalog`` rejects trimmed ``q`` > 160 chars with HTTP 400 BEFORE any
  upstream HTTP request and sets ``Cache-Control: no-store`` + a visible warning when
  ``degraded`` is ``True``.
- ``GET /api/law/effectiveness`` validates canonical ELI/AKN URIs and attaches an
  explicit VBHN (Văn bản hợp nhất) editorial reference badge when applicable.
- ``POST /api/law/webhooks/legal-watch`` verifies raw-body HMAC-SHA256 via
  ``dos_law.verify_webhook_signature`` with a 1 MiB body limit and a bounded TTL
  replay cache keyed by ``X-DOS-Legal-Delivery-Id``.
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
from typing import Any, Callable, Mapping, Sequence
import urllib.error
import urllib.parse
import urllib.request

# Monorepo fallback so examples/django-app runs without `pip install -e sdks/python`.
_MONOREPO_SDK_SRC = Path(__file__).resolve().parents[2] / "sdks" / "python" / "src"
if _MONOREPO_SDK_SRC.is_dir() and str(_MONOREPO_SDK_SRC) not in sys.path:
    sys.path.insert(0, str(_MONOREPO_SDK_SRC))

from dos_law import (  # noqa: E402
    CATALOG_QUERY_MAX_LENGTH,
    DEFAULT_BASE_URL,
    DEFAULT_TOLERANCE_SECONDS,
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
    is_valid_dvcqg_source_url,
    is_valid_hs_chapter,
    is_valid_hs_code,
    is_valid_procedure_code_or_slug,
    is_valid_tax_code,
    is_valid_template_id,
    normalize_hs_code_input,
    verify_webhook_signature,
)

STARTER_VERSION = "0.43.0"
USER_AGENT = f"dos-law-django-starter/{STARTER_VERSION}"
DEFAULT_TIMEOUT_SECONDS = 15.0
DEFAULT_MAX_WEBHOOK_BYTES = 1024 * 1024  # 1 MiB
DEFAULT_MAX_UPSTREAM_RESPONSE_BYTES = 4 * 1024 * 1024  # 4 MiB
DEFAULT_REPLAY_TTL_SECONDS = 600
DEFAULT_REPLAY_MAX_ENTRIES = 10_000

CATALOG_DEGRADED_WARNING = (
    "Degraded mode: catalog results may be partial or fallback data. "
    "Do not cache this response (Cache-Control: no-store); retry shortly or verify on official sources."
)
VBHN_EDITORIAL_BADGE = "VBHN — Editorial Consolidated Reference Only (Non-Operative)"
VBHN_EDITORIAL_NOTICE = (
    "Văn bản hợp nhất (VBHN) is an editorial reference text only and is non-operative; "
    "always cite the underlying operative statute and amending acts."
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

REDACTED = "[REDACTED]"
_ISO_DATE_RE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
_BEARER_TOKEN_RE = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._\-~+/]+=*")
_DOS_API_KEY_RE = re.compile(r"\bdos_sk_[A-Za-z0-9_\-]{4,}\b", re.IGNORECASE)
_WEBHOOK_SECRET_RE = re.compile(
    r"\b(?:whsec|dos_whsec)_[A-Za-z0-9_\-]{4,}\b", re.IGNORECASE
)
_SIGNATURE_VAL_RE = re.compile(r"(?i)\bv1=[0-9a-f]{32,}\b")

_SENSITIVE_KEY_PARTS = (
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

_LOOPBACK_LITERALS = frozenset({"localhost", "127.0.0.1", "::1"})
_BLOCKED_METADATA_HOSTS = frozenset(
    {
        "metadata.google.internal",
        "metadata.goog",
        "metadata",
        "instance-data",
    }
)

_HTML_CSP = (
    "default-src 'self'; "
    "script-src 'none'; "
    "style-src 'unsafe-inline'; "
    "base-uri 'none'; "
    "form-action 'self'; "
    "frame-ancestors 'none'"
)
_API_CSP = "default-src 'none'; frame-ancestors 'none'"


class SsrfGuardError(ValueError):
    """Raised when an outbound base URL violates HTTPS/loopback SSRF rules."""


def redact_text(value: str, *, extra_secrets: Sequence[str] = ()) -> str:
    """Redact API keys, Bearer tokens, webhook secrets, and signatures from text."""
    redacted = _BEARER_TOKEN_RE.sub(f"Bearer {REDACTED}", value)
    redacted = _DOS_API_KEY_RE.sub(REDACTED, redacted)
    redacted = _WEBHOOK_SECRET_RE.sub(REDACTED, redacted)
    redacted = _SIGNATURE_VAL_RE.sub(f"v1={REDACTED}", redacted)
    for secret in extra_secrets:
        if isinstance(secret, str) and len(secret) >= 4:
            redacted = redacted.replace(secret, REDACTED)
    return redacted


def _is_sensitive_key(key_name: str | None) -> bool:
    if not key_name:
        return False
    lowered = key_name.strip().lower()
    return any(part in lowered for part in _SENSITIVE_KEY_PARTS)


def redact_secrets(
    value: Any,
    *,
    key_name: str | None = None,
    extra_secrets: Sequence[str] = (),
) -> Any:
    """Recursively redact secrets from strings, mappings, and sequences."""
    if _is_sensitive_key(key_name):
        return REDACTED
    if isinstance(value, str):
        return redact_text(value, extra_secrets=extra_secrets)
    if isinstance(value, Mapping):
        return {
            str(k): redact_secrets(
                v, key_name=str(k), extra_secrets=extra_secrets
            )
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [redact_secrets(item, extra_secrets=extra_secrets) for item in value]
    if isinstance(value, tuple):
        return tuple(
            redact_secrets(item, extra_secrets=extra_secrets) for item in value
        )
    return value


def validate_base_url(url: str, *, label: str = "DOS_LAW_BASE_URL") -> str:
    """Validate ``DOS_LAW_BASE_URL`` with strict HTTPS or literal loopback-only ``http://``.

    Rules:
    - Remote hosts MUST use ``https://``.
    - Plain ``http://`` is permitted ONLY for explicit loopback literals
      (``localhost``, ``127.0.0.1``, ``::1``) — no DNS-based loopback bypasses.
    - Embedded credentials, control characters, query strings, fragments,
      cloud metadata hosts, non-canonical POSIX ``inet_aton`` IPv4 literals,
      IPv4-mapped IPv6 literals, and non-global IP literals are rejected.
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
    try:
        _ = parsed.port
    except ValueError as exc:
        raise SsrfGuardError(f"{label} contains an invalid port.") from exc

    raw_host = (parsed.hostname or "").strip().lower()
    hostname = raw_host.rstrip(".")
    if not hostname:
        raise SsrfGuardError(f"{label} must include a valid hostname.")

    if hostname in _BLOCKED_METADATA_HOSTS:
        raise SsrfGuardError(f"{label} host '{hostname}' is blocked by SSRF guard.")

    ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address | None = None
    try:
        ip_obj = ipaddress.ip_address(hostname)
    except ValueError:
        ip_obj = None

    if ip_obj is None:
        # Reject non-canonical POSIX inet_aton literals (e.g. 2130706433, 0x7f000001).
        try:
            socket.inet_aton(hostname)
        except OSError:
            pass
        else:
            raise SsrfGuardError(
                f"{label} non-canonical IPv4 literal '{hostname}' is blocked by SSRF guard."
            )

    if ip_obj is not None:
        if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
            raise SsrfGuardError(
                f"{label} IPv4-mapped IPv6 literal '{hostname}' is blocked by SSRF guard."
            )
        if ip_obj.is_loopback:
            if raw_host not in _LOOPBACK_LITERALS:
                raise SsrfGuardError(
                    f"{label} loopback IP must be explicit 127.0.0.1 or ::1, got '{raw_host}'."
                )
            return cleaned.rstrip("/")
        if (
            not ip_obj.is_global
            or ip_obj.is_private
            or ip_obj.is_link_local
            or ip_obj.is_unspecified
            or ip_obj.is_multicast
            or ip_obj.is_reserved
        ):
            raise SsrfGuardError(
                f"{label} non-global IP '{hostname}' is blocked by SSRF guard."
            )
        if scheme == "http":
            raise SsrfGuardError(
                f"{label} plain http:// is only allowed for loopback hosts, got '{hostname}'."
            )
        return cleaned.rstrip("/")

    if scheme == "http":
        # Strict literal check: only exact "localhost" (not "localhost.evil" or "127.0.0.1.nip.io").
        if raw_host != "localhost":
            raise SsrfGuardError(
                f"{label} plain http:// is only allowed for loopback hosts "
                f"(127.0.0.1, localhost, ::1), got '{raw_host}'."
            )
        return cleaned.rstrip("/")

    return cleaned.rstrip("/")


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Disable HTTP redirects to prevent redirect-based SSRF bypasses."""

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
            f"HTTP redirect ({code}) is blocked by SSRF guard."
        )


def _make_safe_transport(max_response_bytes: int = DEFAULT_MAX_UPSTREAM_RESPONSE_BYTES):
    opener = urllib.request.build_opener(_NoRedirectHandler)

    def _transport(
        method: str,
        url: str,
        headers: Mapping[str, str],
        body: bytes | None,
        timeout: float,
    ) -> HttpResponse:
        req_headers = dict(headers)
        req_headers.setdefault("User-Agent", USER_AGENT)
        req = urllib.request.Request(
            url, data=body, headers=req_headers, method=method
        )
        try:
            with opener.open(req, timeout=timeout) as resp:
                data = resp.read(max_response_bytes + 1)
                if len(data) > max_response_bytes:
                    raise ValueError(
                        f"Upstream response exceeded {max_response_bytes} bytes."
                    )
                return HttpResponse(
                    status=resp.status,
                    headers={k.lower(): v for k, v in resp.headers.items()},
                    body=data,
                )
        except urllib.error.HTTPError as exc:
            try:
                err_body = exc.read(max_response_bytes)
                err_headers = (
                    {k.lower(): v for k, v in exc.headers.items()}
                    if exc.headers is not None
                    else {}
                )
                return HttpResponse(
                    status=exc.code,
                    headers=err_headers,
                    body=err_body,
                )
            finally:
                exc.close()

    return _transport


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
        """Return ``True`` if already seen within TTL; otherwise record and return ``False``."""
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
class LawPortalConfig:
    """Server-side configuration for the DOS Legal Django starter."""

    api_key: str
    base_url: str = DEFAULT_BASE_URL
    webhook_secret: str = ""
    timeout: float = DEFAULT_TIMEOUT_SECONDS
    max_retries: int = 0
    max_webhook_bytes: int = DEFAULT_MAX_WEBHOOK_BYTES
    webhook_tolerance_seconds: int = DEFAULT_TOLERANCE_SECONDS
    replay_cache: WebhookReplayCache = field(default_factory=WebhookReplayCache)
    now_fn: Callable[[], float] | None = None

    def __post_init__(self) -> None:
        self.base_url = validate_base_url(self.base_url, label="DOS_LAW_BASE_URL")
        self.api_key = self.api_key.strip() if isinstance(self.api_key, str) else ""
        self.webhook_secret = (
            self.webhook_secret.strip()
            if isinstance(self.webhook_secret, str)
            else ""
        )
        if self.timeout <= 0:
            raise ValueError("timeout must be positive.")
        if self.max_webhook_bytes <= 0:
            raise ValueError("max_webhook_bytes must be positive.")

    @classmethod
    def from_env(
        cls,
        environ: Mapping[str, str] | None = None,
        *,
        replay_cache: WebhookReplayCache | None = None,
    ) -> "LawPortalConfig":
        env = os.environ if environ is None else environ
        return cls(
            api_key=env.get("DOS_API_KEY", ""),
            base_url=env.get("DOS_LAW_BASE_URL", DEFAULT_BASE_URL) or DEFAULT_BASE_URL,
            webhook_secret=env.get("DOS_LAW_WEBHOOK_SECRET", ""),
            replay_cache=replay_cache or WebhookReplayCache(),
        )

    def _secrets(self) -> tuple[str, ...]:
        secrets: list[str] = []
        if self.api_key:
            secrets.append(self.api_key)
        if self.webhook_secret:
            secrets.append(self.webhook_secret)
        return tuple(secrets)

    def build_client(self) -> DosLawClient:
        if not self.api_key:
            raise ValueError("DOS_API_KEY is not configured on the server.")
        return DosLawClient(
            api_key=self.api_key,
            base_url=self.base_url,
            timeout=self.timeout,
            max_retries=self.max_retries,
            transport=_make_safe_transport(),
        )


@dataclass(frozen=True)
class HttpDispatchResponse:
    """Framework-agnostic HTTP response returned by ``handle_request``."""

    status: int
    headers: dict[str, str]
    body: bytes

    def text(self) -> str:
        return self.body.decode("utf-8", errors="replace")

    def json(self) -> Any:
        return json.loads(self.body.decode("utf-8"))


def _base_security_headers(*, is_html: bool = False) -> dict[str, str]:
    return {
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": _HTML_CSP if is_html else _API_CSP,
    }


def _json_response(
    status: int,
    payload: Any,
    *,
    config: LawPortalConfig,
    cache_control: str | None = "no-store",
    extra_headers: Mapping[str, str] | None = None,
) -> HttpDispatchResponse:
    safe_payload = redact_secrets(payload, extra_secrets=config._secrets())
    raw = json.dumps(safe_payload, ensure_ascii=False).encode("utf-8")
    headers = _base_security_headers(is_html=False)
    headers["Content-Type"] = "application/json; charset=utf-8"
    if cache_control:
        headers["Cache-Control"] = cache_control
    if extra_headers:
        headers.update(extra_headers)
    return HttpDispatchResponse(status=status, headers=headers, body=raw)


def _error_response(
    status: int,
    code: str,
    message: str,
    *,
    config: LawPortalConfig,
    details: Mapping[str, Any] | None = None,
) -> HttpDispatchResponse:
    err: dict[str, Any] = {
        "code": code,
        "message": redact_text(message, extra_secrets=config._secrets()),
    }
    if details:
        err["details"] = redact_secrets(details, extra_secrets=config._secrets())
    return _json_response(
        status,
        {"ok": False, "error": err},
        config=config,
        cache_control="no-store",
    )


def _normalize_query(
    query: Mapping[str, str | Sequence[str]] | str | None,
) -> dict[str, str]:
    if query is None:
        return {}
    if isinstance(query, str):
        parsed = urllib.parse.parse_qs(query, keep_blank_values=True)
        return {k: vals[0] for k, vals in parsed.items() if vals}
    result: dict[str, str] = {}
    for key, val in query.items():
        if isinstance(val, str):
            result[str(key)] = val
        elif isinstance(val, Sequence) and val:
            result[str(key)] = str(val[0])
    return result


def _validate_iso_date_str(raw: str, *, field_name: str) -> str:
    cleaned = raw.strip()
    if not _ISO_DATE_RE.match(cleaned):
        raise ValueError(f"{field_name} must be an ISO YYYY-MM-DD date string.")
    date.fromisoformat(cleaned)
    return cleaned


def _parse_int_param(
    raw: str | None,
    *,
    field_name: str,
    minimum: int,
    maximum: int,
) -> int | None:
    if raw is None or not raw.strip():
        return None
    cleaned = raw.strip()
    if not re.fullmatch(r"-?[0-9]+", cleaned):
        raise ValueError(f"{field_name} must be an integer.")
    value = int(cleaned)
    if value < minimum or value > maximum:
        raise ValueError(f"{field_name} must be between {minimum} and {maximum}.")
    return value


def _is_truthy(raw: str | None) -> bool:
    return isinstance(raw, str) and raw.strip().lower() in ("1", "true", "yes")


def _annotate_vbhn_record(record: Any) -> Any:
    if not isinstance(record, Mapping):
        return record
    doc_uri = record.get("doc_uri") or record.get("uri") or record.get("node_uri")
    doc_number = record.get("doc_number")
    is_vbhn = is_consolidated_legal_doc_ref(
        doc_uri=str(doc_uri) if doc_uri is not None else None,
        doc_number=str(doc_number) if doc_number is not None else None,
    )
    enriched = dict(record)
    enriched["is_vbhn"] = is_vbhn
    enriched["editorial_badge"] = VBHN_EDITORIAL_BADGE if is_vbhn else None
    if is_vbhn:
        enriched["editorial_notice"] = VBHN_EDITORIAL_NOTICE
    return enriched


def _map_upstream_api_error(
    exc: DosLawApiError, *, config: LawPortalConfig
) -> HttpDispatchResponse:
    if exc.status == 401:
        return _error_response(
            401,
            "UPSTREAM_UNAUTHORIZED",
            "DOS Legal API authentication failed. Verify server-side DOS_API_KEY.",
            config=config,
        )
    if exc.status == 402:
        return _error_response(
            402,
            "UPSTREAM_PAYMENT_REQUIRED",
            "DOS Legal API entitlement or quota limit reached.",
            config=config,
        )
    if exc.status == 503:
        return _error_response(
            503,
            "UPSTREAM_UNAVAILABLE",
            "DOS Legal API is temporarily unavailable. Please retry later.",
            config=config,
        )
    safe_status = exc.status if 400 <= exc.status < 500 else 502
    return _error_response(
        safe_status,
        exc.code or f"UPSTREAM_HTTP_{exc.status}",
        redact_text(str(exc), extra_secrets=config._secrets()),
        config=config,
    )


def render_portal_html(
    *,
    query: str = "",
    catalog_items: Sequence[Mapping[str, Any]] = (),
    degraded: bool = False,
    degraded_warning: str | None = None,
    effectiveness_result: Mapping[str, Any] | None = None,
    error_message: str | None = None,
) -> str:
    """Render an XSS-safe server-rendered HTML portal page using ``html.escape``."""
    esc_q = html.escape(query, quote=True)
    parts: list[str] = [
        "<!doctype html>",
        '<html lang="vi">',
        "<head>",
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        "<title>DOS Legal Portal — Django 5 Starter</title>",
        "<style>"
        "body{font-family:system-ui,-apple-system,sans-serif;max-width:920px;margin:2rem auto;padding:0 1rem;color:#111827;}"
        ".badge-vbhn{display:inline-block;background:#fef3c7;color:#92400e;border:1px solid #f59e0b;border-radius:4px;padding:2px 8px;font-size:0.82rem;font-weight:600;margin-left:6px;}"
        ".banner-degraded{background:#fff7ed;border:1px solid #ea580c;color:#9a3412;padding:12px 16px;border-radius:6px;margin:1rem 0;}"
        ".banner-error{background:#fef2f2;border:1px solid #dc2626;color:#991b1b;padding:12px 16px;border-radius:6px;margin:1rem 0;}"
        "form{margin:1rem 0;display:flex;gap:8px;flex-wrap:wrap;}"
        "input{padding:8px;border:1px solid #d1d5db;border-radius:4px;min-width:240px;}"
        "button{padding:8px 14px;background:#1d4ed8;color:#fff;border:0;border-radius:4px;cursor:pointer;}"
        "code{background:#f3f4f6;padding:2px 5px;border-radius:3px;}"
        "</style>",
        "</head>",
        "<body>",
        "<h1>DOS Legal Portal (Django 5 Starter)</h1>",
        "<p>Server-side integration with <code>https://api.dos.ai/v1/law</code> via <code>dos-law</code> SDK.</p>",
    ]

    if degraded:
        warning_text = degraded_warning or CATALOG_DEGRADED_WARNING
        parts.append(
            '<div class="banner-degraded" role="alert">'
            f"<strong>Degraded Mode Warning:</strong> {html.escape(warning_text)}"
            "</div>"
        )

    if error_message:
        parts.append(
            '<div class="banner-error" role="alert">'
            f"<strong>Error:</strong> {html.escape(error_message)}"
            "</div>"
        )

    parts.append(
        '<form method="get" action="/">'
        f'<input type="text" name="q" value="{esc_q}" maxlength="{CATALOG_QUERY_MAX_LENGTH}" '
        'placeholder="Search Vietnamese legal catalog (max 160 chars)">'
        '<button type="submit">Browse Catalog</button>'
        "</form>"
    )

    if catalog_items:
        parts.append("<section><h2>Catalog Results</h2><ul>")
        for item in catalog_items:
            doc_num = html.escape(str(item.get("doc_number") or item.get("doc_uri") or "Unknown"))
            title = html.escape(str(item.get("title") or ""))
            status = html.escape(str(item.get("effectiveness_status") or "unknown"))
            vbhn_html = ""
            if item.get("is_vbhn") is True:
                badge_text = html.escape(
                    str(item.get("editorial_badge") or VBHN_EDITORIAL_BADGE)
                )
                vbhn_html = f'<span class="badge-vbhn">{badge_text}</span>'
            parts.append(
                f"<li><strong>{doc_num}</strong> [{status}]{vbhn_html}: {title}</li>"
            )
        parts.append("</ul></section>")

    if effectiveness_result is not None:
        uri_str = html.escape(str(effectiveness_result.get("uri") or ""))
        eff_status = html.escape(str(effectiveness_result.get("status") or "unknown"))
        vbhn_html = ""
        if effectiveness_result.get("is_vbhn") is True:
            badge_text = html.escape(
                str(effectiveness_result.get("editorial_badge") or VBHN_EDITORIAL_BADGE)
            )
            vbhn_html = f'<span class="badge-vbhn">{badge_text}</span>'
        parts.append(
            "<section><h2>Effectiveness Check</h2>"
            f"<p><code>{uri_str}</code> — Status: <strong>{eff_status}</strong>{vbhn_html}</p>"
            "</section>"
        )

    parts.extend(
        [
            "<section><h2>Server-Side API Routes</h2><ul>",
            "<li><code>GET /api/law/search?q=&amp;domain=&amp;as_of=</code></li>",
            "<li><code>GET /api/law/catalog?q=&amp;domain=&amp;limit=&amp;offset=</code></li>",
            "<li><code>GET /api/law/effectiveness?uri=&amp;as_of=</code></li>",
            "<li><code>GET /api/law/templates?q=&amp;category=&amp;docx=</code> &amp; <code>GET /api/law/templates/&lt;id&gt;</code></li>",
            "<li><code>POST /api/law/risk</code></li>",
            "<li><code>POST /api/law/webhooks/legal-watch</code></li>",
            "</ul></section>",
            "</body></html>",
        ]
    )
    return "\n".join(parts)


def _handle_index(
    params: Mapping[str, str], config: LawPortalConfig
) -> HttpDispatchResponse:
    q_raw = params.get("q", "")
    trimmed_q = q_raw.strip()
    uri_raw = params.get("uri", "").strip()
    catalog_items: list[dict[str, Any]] = []
    degraded = False
    degraded_warning: str | None = None
    effectiveness_view: dict[str, Any] | None = None
    error_message: str | None = None
    status = 200

    if trimmed_q:
        if len(trimmed_q) > CATALOG_QUERY_MAX_LENGTH:
            status = 400
            error_message = (
                f"Query 'q' must be at most {CATALOG_QUERY_MAX_LENGTH} characters after trimming."
            )
        elif config.api_key:
            try:
                client = config.build_client()
                res = client.browse_catalog(
                    q=trimmed_q,
                    domain=params.get("domain", "").strip() or None,
                    limit=10,
                )
                raw_items = res.get("items") if isinstance(res, Mapping) else []
                if isinstance(raw_items, list):
                    catalog_items = [
                        _annotate_vbhn_record(item)
                        for item in raw_items
                        if isinstance(item, Mapping)
                    ]
                if isinstance(res, Mapping) and res.get("degraded") is True:
                    degraded = True
                    degraded_warning = CATALOG_DEGRADED_WARNING
            except (DosLawApiError, urllib.error.URLError, OSError, ValueError) as exc:
                error_message = redact_text(str(exc), extra_secrets=config._secrets())

    if uri_raw:
        if not is_valid_canonical_uri(uri_raw):
            status = 400
            error_message = "Invalid canonical ELI/AKN URI."
        elif config.api_key:
            as_of = params.get("as_of", "").strip() or datetime.now(timezone.utc).date().isoformat()
            try:
                as_of = _validate_iso_date_str(as_of, field_name="as_of")
                client = config.build_client()
                eff = client.check_effectiveness(
                    doc_uri_or_node_uri=uri_raw, as_of_date=as_of
                )
                is_vbhn = is_consolidated_legal_doc_ref(
                    doc_uri=uri_raw,
                    doc_number=str(eff.get("doc_number"))
                    if isinstance(eff, Mapping) and eff.get("doc_number")
                    else None,
                )
                effectiveness_view = {
                    "uri": uri_raw,
                    "status": eff.get("status") if isinstance(eff, Mapping) else "unknown",
                    "is_vbhn": is_vbhn,
                    "editorial_badge": VBHN_EDITORIAL_BADGE if is_vbhn else None,
                }
            except (DosLawApiError, urllib.error.URLError, OSError, ValueError) as exc:
                error_message = redact_text(str(exc), extra_secrets=config._secrets())

    page_html = render_portal_html(
        query=trimmed_q,
        catalog_items=catalog_items,
        degraded=degraded,
        degraded_warning=degraded_warning,
        effectiveness_result=effectiveness_view,
        error_message=error_message,
    )
    headers = _base_security_headers(is_html=True)
    headers["Content-Type"] = "text/html; charset=utf-8"
    headers["Cache-Control"] = "no-store"
    return HttpDispatchResponse(
        status=status, headers=headers, body=page_html.encode("utf-8")
    )


def _handle_search(
    params: Mapping[str, str], config: LawPortalConfig
) -> HttpDispatchResponse:
    q = (params.get("q") or "").strip()
    if not q:
        return _error_response(
            400, "INVALID_QUERY", "Query parameter 'q' is required.", config=config
        )
    domain = (params.get("domain") or "").strip() or None
    as_of_raw = (params.get("as_of") or "").strip() or None
    try:
        as_of = (
            _validate_iso_date_str(as_of_raw, field_name="as_of")
            if as_of_raw is not None
            else None
        )
        limit = _parse_int_param(
            params.get("limit"), field_name="limit", minimum=1, maximum=50
        )
    except ValueError as exc:
        return _error_response(400, "INVALID_PARAMETER", str(exc), config=config)

    try:
        client = config.build_client()
        pack = client.search_laws(
            query=q,
            domains=[domain] if domain else None,
            as_of_date=as_of,
            limit=limit,
        )
    except DosLawApiError as exc:
        return _map_upstream_api_error(exc, config=config)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return _error_response(
            503, "UPSTREAM_NETWORK_ERROR", f"Upstream request failed: {exc}", config=config
        )
    except ValueError as exc:
        return _error_response(500, "SERVER_CONFIG_ERROR", str(exc), config=config)

    annotated_pack = dict(pack) if isinstance(pack, Mapping) else {"raw": pack}
    for list_key in ("citations", "results", "evidence"):
        if isinstance(annotated_pack.get(list_key), list):
            annotated_pack[list_key] = [
                _annotate_vbhn_record(item) for item in annotated_pack[list_key]
            ]

    return _json_response(
        200,
        {"ok": True, "query": q, "evidence_pack": annotated_pack},
        config=config,
        cache_control="private, max-age=30",
    )


def _handle_catalog(
    params: Mapping[str, str], config: LawPortalConfig
) -> HttpDispatchResponse:
    raw_q = params.get("q")
    trimmed_q: str | None = None
    if raw_q is not None:
        cleaned = raw_q.strip()
        if len(cleaned) > CATALOG_QUERY_MAX_LENGTH:
            return _error_response(
                400,
                "CATALOG_QUERY_TOO_LONG",
                f"Query parameter 'q' must be at most {CATALOG_QUERY_MAX_LENGTH} characters after trimming.",
                config=config,
            )
        trimmed_q = cleaned or None

    domain = (params.get("domain") or "").strip() or None
    try:
        limit = _parse_int_param(
            params.get("limit"), field_name="limit", minimum=1, maximum=100
        )
        offset = _parse_int_param(
            params.get("offset"), field_name="offset", minimum=0, maximum=100_000
        )
    except ValueError as exc:
        return _error_response(400, "INVALID_PARAMETER", str(exc), config=config)

    effective_limit = limit if limit is not None else 20
    if offset is not None and offset % effective_limit != 0:
        return _error_response(
            400,
            "INVALID_OFFSET",
            f"Parameter 'offset' ({offset}) must be a multiple of 'limit' ({effective_limit}).",
            config=config,
        )
    page = (offset // effective_limit) + 1 if offset is not None else None

    try:
        client = config.build_client()
        result = client.browse_catalog(
            q=trimmed_q,
            domain=domain,
            page=page,
            limit=limit,
        )
    except DosLawApiError as exc:
        return _map_upstream_api_error(exc, config=config)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return _error_response(
            503, "UPSTREAM_NETWORK_ERROR", f"Upstream request failed: {exc}", config=config
        )
    except ValueError as exc:
        return _error_response(500, "SERVER_CONFIG_ERROR", str(exc), config=config)

    data = dict(result) if isinstance(result, Mapping) else {"items": []}
    if isinstance(data.get("items"), list):
        data["items"] = [_annotate_vbhn_record(item) for item in data["items"]]

    is_degraded = data.get("degraded") is True
    response_body: dict[str, Any] = {
        "ok": True,
        "degraded": is_degraded,
        "catalog": data,
    }
    if offset is not None:
        response_body["offset"] = offset
    if is_degraded:
        response_body["warning"] = CATALOG_DEGRADED_WARNING

    return _json_response(
        200,
        response_body,
        config=config,
        cache_control="no-store" if is_degraded else "private, max-age=60",
    )


def _handle_effectiveness(
    params: Mapping[str, str], config: LawPortalConfig
) -> HttpDispatchResponse:
    uri = (params.get("uri") or "").strip()
    if not uri or not is_valid_canonical_uri(uri):
        return _error_response(
            400,
            "INVALID_CANONICAL_URI",
            "Parameter 'uri' must be a valid canonical ELI/AKN URI (e.g. vn/luat/2020/59-2020-qh14).",
            config=config,
        )

    as_of_raw = (params.get("as_of") or "").strip()
    if not as_of_raw:
        as_of = datetime.now(timezone.utc).date().isoformat()
    else:
        try:
            as_of = _validate_iso_date_str(as_of_raw, field_name="as_of")
        except ValueError as exc:
            return _error_response(400, "INVALID_DATE", str(exc), config=config)

    try:
        client = config.build_client()
        result = client.check_effectiveness(
            doc_uri_or_node_uri=uri,
            as_of_date=as_of,
        )
    except DosLawApiError as exc:
        return _map_upstream_api_error(exc, config=config)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return _error_response(
            503, "UPSTREAM_NETWORK_ERROR", f"Upstream request failed: {exc}", config=config
        )
    except ValueError as exc:
        return _error_response(500, "SERVER_CONFIG_ERROR", str(exc), config=config)

    data = dict(result) if isinstance(result, Mapping) else {"raw": result}
    is_vbhn = is_consolidated_legal_doc_ref(
        doc_uri=uri,
        doc_number=str(data.get("doc_number")) if data.get("doc_number") else None,
    )
    return _json_response(
        200,
        {
            "ok": True,
            "uri": uri,
            "as_of": as_of,
            "is_vbhn": is_vbhn,
            "editorial_badge": VBHN_EDITORIAL_BADGE if is_vbhn else None,
            "editorial_notice": VBHN_EDITORIAL_NOTICE if is_vbhn else None,
            "effectiveness": data,
        },
        config=config,
        cache_control="private, max-age=60",
    )


def _handle_templates_list(
    params: Mapping[str, str], config: LawPortalConfig
) -> HttpDispatchResponse:
    q = (params.get("q") or "").strip() or None
    if q is not None and len(q) > 200:
        return _error_response(
            400, "INVALID_QUERY", "Parameter 'q' must be at most 200 characters.", config=config
        )
    category = (params.get("category") or "").strip() or None
    docx_only = _is_truthy(params.get("docx"))
    try:
        page = _parse_int_param(
            params.get("page"), field_name="page", minimum=1, maximum=1000
        )
        limit = _parse_int_param(
            params.get("limit"), field_name="limit", minimum=1, maximum=100
        )
    except ValueError as exc:
        return _error_response(400, "INVALID_PARAMETER", str(exc), config=config)

    try:
        client = config.build_client()
    except ValueError as exc:
        return _error_response(500, "SERVER_CONFIG_ERROR", str(exc), config=config)

    try:
        result = client.list_templates(
            q=q,
            domain=category,
            source_type="curated_contract" if docx_only else None,
            page=page,
            limit=limit,
        )
    except DosLawApiError as exc:
        return _map_upstream_api_error(exc, config=config)
    except SsrfGuardError as exc:
        return _error_response(502, "UPSTREAM_SSRF_BLOCKED", str(exc), config=config)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return _error_response(
            503, "UPSTREAM_NETWORK_ERROR", f"Upstream request failed: {exc}", config=config
        )
    except ValueError as exc:
        return _error_response(400, "INVALID_PARAMETER", str(exc), config=config)

    data = dict(result) if isinstance(result, Mapping) else {"items": []}
    raw_items = data.get("items")
    enriched_items: list[dict[str, Any]] = []
    if isinstance(raw_items, list):
        for item in raw_items:
            if not isinstance(item, Mapping):
                continue
            row = dict(item)
            tid = str(row.get("id") or "")
            if is_valid_curated_template_id(tid):
                row["docx_export_url"] = (
                    f"/api/law/templates/{urllib.parse.quote(tid, safe='')}?docx=1"
                )
            enriched_items.append(row)
        data["items"] = enriched_items

    return _json_response(
        200,
        {"ok": True, "templates": data},
        config=config,
        cache_control="private, max-age=60",
    )


def _handle_template_detail(
    template_id: str,
    params: Mapping[str, str],
    config: LawPortalConfig,
    *,
    force_docx: bool = False,
) -> HttpDispatchResponse:
    cleaned_id = urllib.parse.unquote(template_id).strip()
    if not is_valid_template_id(cleaned_id):
        return _error_response(
            400,
            "INVALID_TEMPLATE_ID",
            "Template id must match proc:<id>, app:<version_id>, or curated:<slug>.",
            config=config,
        )

    want_docx = force_docx or _is_truthy(params.get("docx"))
    if want_docx:
        if not is_valid_curated_template_id(cleaned_id):
            return _error_response(
                400,
                "DOCX_NOT_SUPPORTED",
                "Only curated:<slug> templates support .docx export.",
                config=config,
            )
        try:
            client = config.build_client()
            docx_res = client.download_template_docx(cleaned_id)
        except DosLawApiError as exc:
            return _map_upstream_api_error(exc, config=config)
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            return _error_response(
                503,
                "UPSTREAM_NETWORK_ERROR",
                f"Upstream request failed: {exc}",
                config=config,
            )
        except ValueError as exc:
            return _error_response(500, "SERVER_CONFIG_ERROR", str(exc), config=config)

        headers = _base_security_headers(is_html=False)
        allowed_docx_types = {
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/octet-stream",
        }
        raw_ct = (docx_res.content_type or "").split(";", 1)[0].strip().lower()
        headers["Content-Type"] = (
            raw_ct
            if raw_ct in allowed_docx_types
            else "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        )
        headers["Cache-Control"] = "no-store"
        fallback_name = f"{cleaned_id.replace(':', '-')}.docx"
        raw_name = docx_res.filename or ""
        safe_filename = (
            raw_name
            if re.fullmatch(r"[A-Za-z0-9._-]{1,128}\.docx", raw_name)
            else fallback_name
        )
        headers["Content-Disposition"] = f'attachment; filename="{safe_filename}"'
        return HttpDispatchResponse(status=200, headers=headers, body=docx_res.data)

    as_of_raw = (params.get("as_of") or "").strip() or None
    try:
        as_of = (
            _validate_iso_date_str(as_of_raw, field_name="as_of")
            if as_of_raw is not None
            else None
        )
    except ValueError as exc:
        return _error_response(400, "INVALID_DATE", str(exc), config=config)

    try:
        client = config.build_client()
        detail = client.get_template(cleaned_id, as_of_date=as_of)
    except DosLawApiError as exc:
        return _map_upstream_api_error(exc, config=config)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return _error_response(
            503, "UPSTREAM_NETWORK_ERROR", f"Upstream request failed: {exc}", config=config
        )
    except ValueError as exc:
        return _error_response(500, "SERVER_CONFIG_ERROR", str(exc), config=config)

    payload: dict[str, Any] = {
        "ok": True,
        "template": dict(detail) if isinstance(detail, Mapping) else detail,
    }
    if is_valid_curated_template_id(cleaned_id):
        payload["docx_export_url"] = (
            f"/api/law/templates/{urllib.parse.quote(cleaned_id, safe='')}?docx=1"
        )
    return _json_response(
        200, payload, config=config, cache_control="private, max-age=60"
    )


def _handle_risk(
    body: bytes, config: LawPortalConfig
) -> HttpDispatchResponse:
    if len(body) > config.max_webhook_bytes:
        return _error_response(
            413, "PAYLOAD_TOO_LARGE", "Request body exceeds 1 MiB limit.", config=config
        )
    try:
        payload = json.loads(body.decode("utf-8")) if body else {}
    except (UnicodeDecodeError, json.JSONDecodeError):
        return _error_response(
            400, "INVALID_JSON", "Request body must be valid UTF-8 JSON.", config=config
        )
    if not isinstance(payload, dict):
        return _error_response(
            400, "INVALID_PAYLOAD", "Request body must be a JSON object.", config=config
        )

    tax_code_raw = payload.get("tax_code")
    if not isinstance(tax_code_raw, str) or not is_valid_tax_code(tax_code_raw.strip()):
        return _error_response(
            400,
            "INVALID_TAX_CODE",
            "Field 'tax_code' must be a valid 10-digit MST, 10-3 branch MST, or 12-digit CCCD.",
            config=config,
        )
    tax_code = tax_code_raw.strip()

    invoice_date_raw = payload.get("invoice_date")
    try:
        client = config.build_client()
    except ValueError as exc:
        return _error_response(500, "SERVER_CONFIG_ERROR", str(exc), config=config)

    try:
        if invoice_date_raw is not None:
            if not isinstance(invoice_date_raw, str):
                raise ValueError("invoice_date must be an ISO YYYY-MM-DD string.")
            invoice_date = _validate_iso_date_str(
                invoice_date_raw, field_name="invoice_date"
            )
            risk_result = client.check_invoice_vendor_risk(
                tax_code=tax_code,
                invoice_date=invoice_date,
                invoice_amount_vnd=payload.get("invoice_amount_vnd"),
                same_day_total_vnd=payload.get("same_day_total_vnd"),
                invoice_type=payload.get("invoice_type"),
            )
            mode = "invoice_vendor_risk"
        else:
            risk_result = client.check_business_risk(
                tax_code=tax_code,
                include_industries=payload.get("include_industries"),
                include_fuzzy_matches=payload.get("include_fuzzy_matches"),
                force_refresh=payload.get("force_refresh"),
            )
            mode = "business_risk"
    except DosLawApiError as exc:
        return _map_upstream_api_error(exc, config=config)
    except SsrfGuardError as exc:
        return _error_response(502, "UPSTREAM_SSRF_BLOCKED", str(exc), config=config)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return _error_response(
            503, "UPSTREAM_NETWORK_ERROR", f"Upstream request failed: {exc}", config=config
        )
    except ValueError as exc:
        return _error_response(400, "INVALID_PARAMETER", str(exc), config=config)

    return _json_response(
        200,
        {"ok": True, "mode": mode, "result": risk_result},
        config=config,
        cache_control="no-store",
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


def _handle_hs_codes_search(
    params: Mapping[str, str], config: LawPortalConfig
) -> HttpDispatchResponse:
    raw_q = params.get("q")
    cleaned_q: str | None = None
    if raw_q is not None and raw_q.strip():
        trimmed = raw_q.strip()
        if len(trimmed) > 200:
            return _error_response(
                400, "INVALID_QUERY", "Query parameter 'q' must be 1..200 characters.", config=config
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
                config=config,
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
                config=config,
            )
        level = parsed_level

    raw_regime = (params.get("regime") or "").strip()
    regime: str | None = None
    if raw_regime:
        norm = raw_regime.upper()
        if norm not in HS_TARIFF_REGIMES:
            return _error_response(
                400,
                "INVALID_TARIFF_REGIME",
                "Query parameter 'regime' must be a supported HS tariff regime.",
                config=config,
            )
        regime = norm

    as_of_raw = (params.get("as_of") or "").strip() or None
    try:
        as_of = _validate_iso_date_str(as_of_raw, field_name="as_of") if as_of_raw else None
    except ValueError as exc:
        return _error_response(400, "INVALID_DATE", str(exc), config=config)

    raw_page = (params.get("page") or "").strip()
    page: int | None = None
    if raw_page:
        page = _parse_ascii_int(raw_page, 1, 200)
        if page is None:
            return _error_response(
                400, "INVALID_PAGE", "Query parameter 'page' must be 1..200.", config=config
            )

    raw_limit = (params.get("limit") or "").strip()
    limit: int | None = None
    if raw_limit:
        limit = _parse_ascii_int(raw_limit, 1, 50)
        if limit is None:
            return _error_response(
                400, "INVALID_LIMIT", "Query parameter 'limit' must be 1..50.", config=config
            )

    try:
        client = config.build_client()
    except SsrfGuardError as exc:
        return _error_response(502, "UPSTREAM_SSRF_BLOCKED", str(exc), config=config)
    except ValueError as exc:
        return _error_response(500, "SERVER_CONFIG_ERROR", str(exc), config=config)

    try:
        result = client.search_hs_codes(
            q=cleaned_q,
            chapter=chapter,
            level=level,
            regime=regime,
            as_of=as_of,
            page=page,
            limit=limit,
        )
    except DosLawApiError as exc:
        return _map_upstream_api_error(exc, config=config)
    except SsrfGuardError as exc:
        return _error_response(502, "UPSTREAM_SSRF_BLOCKED", str(exc), config=config)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return _error_response(
            503, "UPSTREAM_NETWORK_ERROR", f"Upstream request failed: {exc}", config=config
        )
    except ValueError as exc:
        return _error_response(400, "INVALID_PARAMETER", str(exc), config=config)

    raw_items = result.get("items") if isinstance(result, Mapping) else None
    payload = dict(result) if isinstance(result, Mapping) else {}
    payload["ok"] = True
    payload["items"] = [
        _sanitize_hs_item(it)
        for it in (raw_items if isinstance(raw_items, list) else [])
        if isinstance(it, Mapping)
    ]
    payload["disclaimer"] = HS_TARIFF_DISCLAIMER
    return _json_response(200, payload, config=config)


def _handle_hs_tariff_calculate(
    body: bytes, config: LawPortalConfig
) -> HttpDispatchResponse:
    if len(body) > 64 * 1024:
        return _error_response(
            413, "PAYLOAD_TOO_LARGE", "Request body exceeds 64 KiB limit.", config=config
        )
    try:
        parsed = json.loads(body.decode("utf-8")) if body else {}
    except (UnicodeDecodeError, ValueError, RecursionError):
        return _error_response(
            400, "INVALID_JSON", "Request body must be valid UTF-8 JSON.", config=config
        )
    if not isinstance(parsed, dict):
        return _error_response(
            400, "INVALID_PAYLOAD", "Request body must be a JSON object.", config=config
        )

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
            config=config,
        )

    cif_value = parsed.get("cif_value")
    if not _is_valid_finite_number(cif_value, min_val=0.0, max_val=1e15, strictly_positive=True):
        return _error_response(
            400,
            "INVALID_CIF_VALUE",
            "Field 'cif_value' must be a finite positive number <= 1e15.",
            config=config,
        )

    raw_currency = parsed.get("currency", "VND")
    if not isinstance(raw_currency, str) or raw_currency.strip().upper() not in HS_TARIFF_CURRENCIES:
        return _error_response(
            400, "INVALID_CURRENCY", "Field 'currency' must be 'VND' or 'USD'.", config=config
        )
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
                config=config,
            )
    if currency == "USD" and exchange_rate_vnd is None:
        return _error_response(
            400,
            "INVALID_EXCHANGE_RATE",
            "Field 'exchange_rate_vnd' is required when currency is 'USD'.",
            config=config,
        )

    raw_regime = parsed.get("regime", "MFN")
    if not isinstance(raw_regime, str) or raw_regime.strip().upper() not in HS_TARIFF_REGIMES:
        return _error_response(
            400,
            "INVALID_TARIFF_REGIME",
            "Field 'regime' must be a supported HS tariff regime.",
            config=config,
        )
    regime = raw_regime.strip().upper()

    vat_rate_pct = parsed.get("vat_rate_pct")
    if vat_rate_pct is not None and not _is_valid_finite_number(
        vat_rate_pct, min_val=0.0, max_val=100.0
    ):
        return _error_response(
            400, "INVALID_VAT_RATE", "Field 'vat_rate_pct' must be between 0 and 100.", config=config
        )

    sct_rate_pct = parsed.get("sct_rate_pct")
    if sct_rate_pct is not None and not _is_valid_finite_number(
        sct_rate_pct, min_val=0.0, max_val=500.0
    ):
        return _error_response(
            400, "INVALID_SCT_RATE", "Field 'sct_rate_pct' must be between 0 and 500.", config=config
        )

    raw_as_of = parsed.get("as_of")
    as_of: str | None = None
    if raw_as_of is not None:
        if not isinstance(raw_as_of, str):
            return _error_response(
                400, "INVALID_DATE", "Field 'as_of' must be a valid YYYY-MM-DD string.", config=config
            )
        if raw_as_of.strip():
            try:
                as_of = _validate_iso_date_str(raw_as_of.strip(), field_name="as_of")
            except ValueError as exc:
                return _error_response(400, "INVALID_DATE", str(exc), config=config)

    try:
        client = config.build_client()
    except SsrfGuardError as exc:
        return _error_response(502, "UPSTREAM_SSRF_BLOCKED", str(exc), config=config)
    except ValueError as exc:
        return _error_response(500, "SERVER_CONFIG_ERROR", str(exc), config=config)

    try:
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
    except DosLawApiError as exc:
        return _map_upstream_api_error(exc, config=config)
    except SsrfGuardError as exc:
        return _error_response(502, "UPSTREAM_SSRF_BLOCKED", str(exc), config=config)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return _error_response(
            503, "UPSTREAM_NETWORK_ERROR", f"Upstream request failed: {exc}", config=config
        )
    except ValueError as exc:
        return _error_response(400, "INVALID_PARAMETER", str(exc), config=config)

    payload = dict(result) if isinstance(result, Mapping) else {"result": result}
    payload["ok"] = True
    payload["disclaimer"] = HS_TARIFF_DISCLAIMER
    return _json_response(200, payload, config=config, cache_control="no-store")


def _handle_procedures_search(
    params: Mapping[str, str], config: LawPortalConfig
) -> HttpDispatchResponse:
    raw_q = params.get("q")
    cleaned_q: str | None = None
    if raw_q is not None and raw_q.strip():
        trimmed = raw_q.strip()
        if len(trimmed) > 200:
            return _error_response(
                400, "INVALID_QUERY", "Query parameter 'q' must be 1..200 characters.", config=config
            )
        cleaned_q = trimmed

    raw_level = (params.get("level") or "").strip()
    level: str | None = None
    if raw_level:
        if raw_level not in PROCEDURE_LEVELS:
            return _error_response(
                400,
                "INVALID_PROCEDURE_LEVEL",
                "Query parameter 'level' must be ministry, province, or ward.",
                config=config,
            )
        level = raw_level

    raw_agency = (params.get("agency_code") or "").strip()
    if len(raw_agency) > 64:
        return _error_response(
            400, "INVALID_AGENCY_CODE", "Query parameter 'agency_code' must be <= 64 chars.", config=config
        )
    agency_code = raw_agency or None

    raw_category = (params.get("category") or "").strip()
    if len(raw_category) > 200:
        return _error_response(
            400, "INVALID_CATEGORY", "Query parameter 'category' must be <= 200 chars.", config=config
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
                400, "INVALID_FULL_PROCESS", "Query parameter 'full_process' must be a boolean.", config=config
            )

    raw_page = (params.get("page") or "").strip()
    page: int | None = None
    if raw_page:
        page = _parse_ascii_int(raw_page, 1, 1000)
        if page is None:
            return _error_response(
                400, "INVALID_PAGE", "Query parameter 'page' must be 1..1000.", config=config
            )

    raw_ps = (params.get("page_size") or params.get("limit") or "").strip()
    page_size: int | None = None
    if raw_ps:
        page_size = _parse_ascii_int(raw_ps, 1, 50)
        if page_size is None:
            return _error_response(
                400, "INVALID_PAGE_SIZE", "Query parameter 'page_size' must be 1..50.", config=config
            )

    try:
        client = config.build_client()
    except SsrfGuardError as exc:
        return _error_response(502, "UPSTREAM_SSRF_BLOCKED", str(exc), config=config)
    except ValueError as exc:
        return _error_response(500, "SERVER_CONFIG_ERROR", str(exc), config=config)

    try:
        result = client.search_procedures(
            q=cleaned_q,
            level=level,
            agency_code=agency_code,
            category=category,
            full_process=full_process,
            page=page,
            page_size=page_size,
        )
    except DosLawApiError as exc:
        return _map_upstream_api_error(exc, config=config)
    except SsrfGuardError as exc:
        return _error_response(502, "UPSTREAM_SSRF_BLOCKED", str(exc), config=config)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return _error_response(
            503, "UPSTREAM_NETWORK_ERROR", f"Upstream request failed: {exc}", config=config
        )
    except ValueError as exc:
        return _error_response(400, "INVALID_PARAMETER", str(exc), config=config)

    raw_items = result.get("items") if isinstance(result, Mapping) else None
    payload = dict(result) if isinstance(result, Mapping) else {}
    payload["ok"] = True
    payload["items"] = [
        _sanitize_procedure_item(it)
        for it in (raw_items if isinstance(raw_items, list) else [])
        if isinstance(it, Mapping)
    ]
    payload["dvcqg_allowlist_prefix"] = DVCQG_SOURCE_URL_PREFIX
    payload["disclaimer"] = TTHC_PROCEDURE_DISCLAIMER
    return _json_response(200, payload, config=config)


def _handle_procedure_detail(
    code_or_slug: str, params: Mapping[str, str], config: LawPortalConfig
) -> HttpDispatchResponse:
    decoded = urllib.parse.unquote(code_or_slug).strip()
    if not is_valid_procedure_code_or_slug(decoded):
        return _error_response(
            400,
            "INVALID_PROCEDURE_CODE",
            "Procedure codeOrSlug must be 1..200 ASCII alphanumeric/dot/underscore/hyphen characters without '..' or slashes.",
            config=config,
        )

    raw_as_of = (params.get("as_of_date") or params.get("as_of") or "").strip() or None
    try:
        as_of_date = (
            _validate_iso_date_str(raw_as_of, field_name="as_of_date")
            if raw_as_of is not None
            else None
        )
    except ValueError as exc:
        return _error_response(400, "INVALID_DATE", str(exc), config=config)

    try:
        client = config.build_client()
    except SsrfGuardError as exc:
        return _error_response(502, "UPSTREAM_SSRF_BLOCKED", str(exc), config=config)
    except ValueError as exc:
        return _error_response(500, "SERVER_CONFIG_ERROR", str(exc), config=config)

    try:
        detail = client.get_procedure(decoded, as_of_date=as_of_date)
    except DosLawApiError as exc:
        return _map_upstream_api_error(exc, config=config)
    except SsrfGuardError as exc:
        return _error_response(502, "UPSTREAM_SSRF_BLOCKED", str(exc), config=config)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return _error_response(
            503, "UPSTREAM_NETWORK_ERROR", f"Upstream request failed: {exc}", config=config
        )
    except ValueError as exc:
        return _error_response(400, "INVALID_PARAMETER", str(exc), config=config)

    payload = (
        _sanitize_procedure_item(detail)
        if isinstance(detail, Mapping)
        else {"procedure_code": decoded}
    )
    payload["ok"] = True
    payload["dvcqg_allowlist_prefix"] = DVCQG_SOURCE_URL_PREFIX
    payload["disclaimer"] = TTHC_PROCEDURE_DISCLAIMER
    return _json_response(200, payload, config=config)


def _handle_webhook(
    headers: Mapping[str, str | Sequence[str]],
    raw_body: bytes,
    config: LawPortalConfig,
) -> HttpDispatchResponse:
    if len(raw_body) > config.max_webhook_bytes:
        return _error_response(
            413,
            "WEBHOOK_PAYLOAD_TOO_LARGE",
            f"Webhook payload exceeds maximum size of {config.max_webhook_bytes} bytes.",
            config=config,
        )

    if len(config.webhook_secret) < MIN_WEBHOOK_SECRET_LENGTH:
        return _error_response(
            503,
            "WEBHOOK_SECRET_NOT_CONFIGURED",
            f"Server DOS_LAW_WEBHOOK_SECRET must be at least {MIN_WEBHOOK_SECRET_LENGTH} characters.",
            config=config,
        )

    now_sec = int(config.now_fn()) if config.now_fn is not None else int(time.time())
    verification = verify_webhook_signature(
        secret=config.webhook_secret,
        raw_body=raw_body,
        headers=headers,
        tolerance_seconds=config.webhook_tolerance_seconds,
        now_seconds=now_sec,
    )
    if not verification.valid or not verification.delivery_id:
        return _error_response(
            401,
            verification.code or "WEBHOOK_SIGNATURE_INVALID",
            f"Webhook verification failed: {verification.reason or 'invalid_signature'}",
            config=config,
        )

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return _error_response(
            400,
            "WEBHOOK_INVALID_JSON",
            "Webhook raw body must be valid UTF-8 JSON.",
            config=config,
        )
    if not isinstance(payload, dict):
        return _error_response(
            400,
            "WEBHOOK_INVALID_PAYLOAD",
            "Webhook JSON payload must be an object.",
            config=config,
        )

    is_duplicate = config.replay_cache.check_and_record(
        verification.delivery_id, now_ts=float(now_sec)
    )
    if is_duplicate:
        return _json_response(
            200,
            {
                "ok": True,
                "duplicate": True,
                "processed": False,
                "delivery_id": verification.delivery_id,
            },
            config=config,
            cache_control="no-store",
        )

    return _json_response(
        200,
        {
            "ok": True,
            "duplicate": False,
            "processed": True,
            "delivery_id": verification.delivery_id,
            "event_type": payload.get("event_type"),
        },
        config=config,
        cache_control="no-store",
    )


def handle_request(
    method: str,
    path: str,
    query: Mapping[str, str | Sequence[str]] | str | None = None,
    headers: Mapping[str, str | Sequence[str]] | None = None,
    body: bytes | str | None = None,
    config: LawPortalConfig | None = None,
) -> HttpDispatchResponse:
    """Pure framework-agnostic request dispatcher for the Django 5 starter.

    Supports all 6 canonical ``/api/law/*`` routes plus the XSS-safe HTML UI at ``/``.
    """
    active_config = config if config is not None else LawPortalConfig.from_env()
    norm_method = method.strip().upper()
    norm_path = path.split("?", 1)[0]
    if norm_path != "/" and norm_path.endswith("/"):
        norm_path = norm_path.rstrip("/")

    params = _normalize_query(query)
    req_headers: Mapping[str, str | Sequence[str]] = headers or {}
    if body is None:
        raw_body = b""
    elif isinstance(body, str):
        raw_body = body.encode("utf-8")
    else:
        raw_body = bytes(body)

    if norm_path == "/":
        if norm_method != "GET":
            return _error_response(
                405, "METHOD_NOT_ALLOWED", "Use GET for /.", config=active_config
            )
        return _handle_index(params, active_config)

    if norm_path == "/api/law/search":
        if norm_method != "GET":
            return _error_response(
                405, "METHOD_NOT_ALLOWED", "Use GET for /api/law/search.", config=active_config
            )
        return _handle_search(params, active_config)

    if norm_path == "/api/law/catalog":
        if norm_method != "GET":
            return _error_response(
                405, "METHOD_NOT_ALLOWED", "Use GET for /api/law/catalog.", config=active_config
            )
        return _handle_catalog(params, active_config)

    if norm_path == "/api/law/effectiveness":
        if norm_method != "GET":
            return _error_response(
                405,
                "METHOD_NOT_ALLOWED",
                "Use GET for /api/law/effectiveness.",
                config=active_config,
            )
        return _handle_effectiveness(params, active_config)

    if norm_path == "/api/law/templates":
        if norm_method != "GET":
            return _error_response(
                405,
                "METHOD_NOT_ALLOWED",
                "Use GET for /api/law/templates.",
                config=active_config,
            )
        return _handle_templates_list(params, active_config)

    if norm_path.startswith("/api/law/templates/"):
        if norm_method != "GET":
            return _error_response(
                405,
                "METHOD_NOT_ALLOWED",
                "Use GET for /api/law/templates/<id>.",
                config=active_config,
            )
        remainder = norm_path[len("/api/law/templates/") :]
        if remainder.endswith("/docx"):
            tid = remainder[: -len("/docx")]
            return _handle_template_detail(
                tid, params, active_config, force_docx=True
            )
        if "/" in remainder:
            return _error_response(
                404, "NOT_FOUND", "Unknown template route.", config=active_config
            )
        return _handle_template_detail(remainder, params, active_config)

    if norm_path == "/api/law/risk":
        if norm_method != "POST":
            return _error_response(
                405, "METHOD_NOT_ALLOWED", "Use POST for /api/law/risk.", config=active_config
            )
        return _handle_risk(raw_body, active_config)

    if norm_path == "/api/law/hs-codes":
        if norm_method != "GET":
            return _error_response(
                405, "METHOD_NOT_ALLOWED", "Use GET for /api/law/hs-codes.", config=active_config
            )
        return _handle_hs_codes_search(params, active_config)

    if norm_path == "/api/law/hs-codes/calculate":
        if norm_method != "POST":
            return _error_response(
                405,
                "METHOD_NOT_ALLOWED",
                "Use POST for /api/law/hs-codes/calculate.",
                config=active_config,
            )
        return _handle_hs_tariff_calculate(raw_body, active_config)

    if norm_path == "/api/law/procedures":
        if norm_method != "GET":
            return _error_response(
                405, "METHOD_NOT_ALLOWED", "Use GET for /api/law/procedures.", config=active_config
            )
        return _handle_procedures_search(params, active_config)

    if norm_path.startswith("/api/law/procedures/"):
        if norm_method != "GET":
            return _error_response(
                405,
                "METHOD_NOT_ALLOWED",
                "Use GET for /api/law/procedures/<codeOrSlug>.",
                config=active_config,
            )
        remainder = norm_path[len("/api/law/procedures/") :]
        if "/" in remainder:
            return _error_response(
                400,
                "INVALID_PROCEDURE_CODE",
                "Procedure codeOrSlug must not contain path separators.",
                config=active_config,
            )
        return _handle_procedure_detail(remainder, params, active_config)

    if norm_path == "/api/law/webhooks/legal-watch":
        if norm_method != "POST":
            return _error_response(
                405,
                "METHOD_NOT_ALLOWED",
                "Use POST for /api/law/webhooks/legal-watch.",
                config=active_config,
            )
        return _handle_webhook(req_headers, raw_body, active_config)

    return _error_response(
        404, "NOT_FOUND", f"Unknown route: {norm_path}", config=active_config
    )
