"""Zero-dependency Odoo 17/18 Vietnam Localization (l10n_vn) Legal Risk & Watch bridge.

Requires Python 3.11+ standard library only (no third-party runtime packages).
Connects Odoo ``res.partner`` vendor tax IDs, ``account.move`` vendor bill pre-posting
gates, and Odoo Chatter (``mail.message``) Legal Watch compliance alerts to the
canonical DOS Legal Core REST v1 API (``https://api.dos.ai/v1/law``):

- ``POST /v1/law/risk/lookup`` — ``res.partner`` vendor MST/CCCD screening.
- ``POST /v1/law/risk/invoice-check`` — ``account.move`` point-in-time vendor bill
  pre-posting gate (preserves ``issued_before_notice``; fails closed with
  ``decision="HOLD"`` / ``block_posting=True`` on HIGH/CRITICAL/unverified/non-2xx).
- ``POST /v1/law/compliance/impact`` — Legal Watch regulatory impact enrichment with
  strict separation between operative amending statutes and editorial VBHN
  (Văn bản hợp nhất) consolidated texts.
- ``GET /v1/law/case-law`` — Supreme People's Court Precedents (Án lệ TANDTC)
  enrichment enforcing canonical ``https://anle.toaan.gov.vn/`` portal URLs and
  preserving precedent ``status`` (``active`` / ``superseded`` / ``revoked``).
- ``GET /v1/law/catalog`` — Vietnamese legal catalog search with ``q`` filter
  (trimmed, max 160 chars), VBHN editorial reference marking, and ``degraded``
  warning propagation (``Cache-Control: no-store``) with XSS-safe Chatter HTML.
- ``GET /v1/law/hs-codes``, ``GET /v1/law/hs-codes/{code}``, and
  ``POST /v1/law/hs-codes/calculate`` — Vietnam HS Code & FTA customs duty lookup
  and landed-cost calculation with pre-HTTP validation, XSS-safe Chatter HTML,
  and bilingual EN/VI non-legal/non-tax/non-professional-advice disclaimers.
- ``GET /v1/law/procedures`` and ``GET /v1/law/procedures/{codeOrSlug}`` —
  Vietnam Administrative Procedures (Thủ tục hành chính / TTHC) search, detail,
  and point-in-time legal-basis drift alerts with strict ``ProcedureCodeOrSlug``
  validation, ``https://dichvucong.gov.vn/`` URL allowlist, XSS-safe Chatter HTML,
  and bilingual EN/VI non-professional-advice disclaimers.
"""

from __future__ import annotations

from collections import OrderedDict
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
import hashlib
import hmac
import html
import http.client
import ipaddress
import json
import math
import re
import socket
import threading
import time
from typing import Any, Mapping, Sequence
import urllib.error
import urllib.parse
import urllib.request
import uuid

DEFAULT_BASE_URL = "https://api.dos.ai/v1/law"
USER_AGENT = "dos-law-odoo-vn-starter/0.51.0"
DEFAULT_TIMEOUT_SECONDS = 15.0
DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024  # 2 MiB
DEFAULT_MAX_WEBHOOK_BYTES = 1024 * 1024  # 1 MiB
DEFAULT_REPLAY_TOLERANCE_SECONDS = 300  # +/- 5 minutes
MIN_WEBHOOK_SECRET_LENGTH = 16
ANLE_PORTAL_PREFIX = "https://anle.toaan.gov.vn/"
CATALOG_QUERY_MAX_LENGTH = 160
CATALOG_DEGRADED_WARNING = (
    "Cảnh báo chế độ suy giảm (Degraded mode): Danh mục pháp luật đang trả về "
    "kết quả tạm thời/một phần (partial/fallback results). Không lưu cache "
    "(Cache-Control: no-store); vui lòng thử lại sau hoặc đối chiếu trực tiếp trên nguồn chính thức."
)

HS_TARIFF_REGIMES: tuple[str, ...] = (
    "MFN",
    "NORMAL",
    "EXPORT",
    "VAT",
    "SCT",
    "ATIGA",
    "ACFTA",
    "AJCEP",
    "VJEPA",
    "AKFTA",
    "AANZFTA",
    "AIFTA",
    "VKFTA",
    "VCFTA",
    "VN_EAEU",
    "CPTPP",
    "EVFTA",
    "UKVFTA",
    "RCEP",
    "AHKFTA",
    "VIFTA",
)
HS_FTA_REGIMES: tuple[str, ...] = (
    "ATIGA",
    "ACFTA",
    "AJCEP",
    "VJEPA",
    "AKFTA",
    "AANZFTA",
    "AIFTA",
    "VKFTA",
    "VCFTA",
    "VN_EAEU",
    "CPTPP",
    "EVFTA",
    "UKVFTA",
    "RCEP",
    "AHKFTA",
    "VIFTA",
)
HS_CODE_LEVELS: tuple[int, ...] = (2, 4, 6, 8)
HS_TARIFF_CURRENCIES: tuple[str, ...] = ("VND", "USD")
HS_QUERY_MAX_LENGTH = 200
HS_MAX_CIF_VALUE = 1e15
HS_MAX_EXCHANGE_RATE_VND = 1e9
HS_NON_ADVICE_DISCLAIMER_EN = (
    "Not legal advice, not tax advice, and not professional advice. "
    "Verify HS classification, FTA Rules of Origin (C/O), and customs valuation "
    "with Vietnam Customs or a licensed customs broker before filing."
)
HS_NON_ADVICE_DISCLAIMER_VI = (
    "Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. "
    "Vui lòng đối chiếu phân loại mã HS, quy tắc xuất xứ FTA (C/O) và trị giá hải quan "
    "với cơ quan Hải quan Việt Nam hoặc đại lý hải quan có giấy phép trước khi khai báo."
)
HS_NON_ADVICE_DISCLAIMER: dict[str, str] = {
    "en": HS_NON_ADVICE_DISCLAIMER_EN,
    "vi": HS_NON_ADVICE_DISCLAIMER_VI,
}

DVCQG_PORTAL_PREFIX = "https://dichvucong.gov.vn/"
PROCEDURE_LEVELS: tuple[str, ...] = ("ministry", "province", "ward")
PROCEDURE_DRIFT_SEVERITIES: tuple[str, ...] = (
    "expired",
    "partially_repealed",
    "amended",
    "not_yet_effective",
)
PROCEDURE_DRIFT_SEVERITY_LABELS: dict[str, str] = {
    "expired": "HẾT HIỆU LỰC (expired)",
    "partially_repealed": "BÃI BỎ MỘT PHẦN (partially_repealed)",
    "amended": "ĐÃ SỬA ĐỔI / BỔ SUNG (amended)",
    "not_yet_effective": "CHƯA CÓ HIỆU LỰC (not_yet_effective)",
}
PROCEDURE_QUERY_MAX_LENGTH = 200
PROCEDURE_AGENCY_CODE_MAX_LENGTH = 64
PROCEDURE_CATEGORY_MAX_LENGTH = 200
PROCEDURE_CODE_OR_SLUG_MAX_LENGTH = 200
PROCEDURE_NON_ADVICE_DISCLAIMER_EN = (
    "Not legal advice and not professional advice. Administrative procedure (TTHC) "
    "requirements, statutory fees, and legal-basis drift alerts are informational only; "
    "verify current filings directly on https://dichvucong.gov.vn/ or with the competent authority."
)
PROCEDURE_NON_ADVICE_DISCLAIMER_VI = (
    "Không phải tư vấn pháp lý hay tư vấn chuyên môn. Thông tin thủ tục hành chính (TTHC), "
    "phí/lệ phí và cảnh báo lệch căn cứ pháp lý chỉ mang tính tham khảo; vui lòng đối chiếu "
    "trực tiếp trên Cổng Dịch vụ công Quốc gia (https://dichvucong.gov.vn/) hoặc cơ quan có thẩm quyền trước khi nộp hồ sơ."
)
PROCEDURE_NON_ADVICE_DISCLAIMER: dict[str, str] = {
    "en": PROCEDURE_NON_ADVICE_DISCLAIMER_EN,
    "vi": PROCEDURE_NON_ADVICE_DISCLAIMER_VI,
}

_PROCEDURE_LEVEL_SET = frozenset(PROCEDURE_LEVELS)
_PROCEDURE_DRIFT_SEVERITY_SET = frozenset(PROCEDURE_DRIFT_SEVERITIES)
_PROCEDURE_CODE_OR_SLUG_RE = re.compile(
    r"^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$"
)

_HS_TARIFF_REGIME_SET = frozenset(HS_TARIFF_REGIMES)
_HS_CODE_LEVEL_SET = frozenset(HS_CODE_LEVELS)
_HS_CURRENCY_SET = frozenset(HS_TARIFF_CURRENCIES)
_HS_CODE_RAW_ALLOWED_RE = re.compile(r"^[0-9. ]+$")
_HS_CODE_NORMALIZED_RE = re.compile(r"^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$")
_HS_CHAPTER_RE = re.compile(r"^[0-9]{2}$")

REDACTED = "[REDACTED]"

# Canonical Vietnamese TaxCode: 10-digit enterprise MST, 10-3 branch MST, or 12-digit CCCD (HKD)
_TAX_CODE_RE = re.compile(r"^(?:[0-9]{10}|[0-9]{10}-[0-9]{3}|[0-9]{12})$")
_ISO_DATE_RE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
_EPOCH_INT_RE = re.compile(r"^[1-9][0-9]*$")
_SIGNATURE_V1_RE = re.compile(r"^v1=[0-9a-f]{64}$")

# Secret redaction patterns
_BEARER_TOKEN_RE = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._\-~+/]+=*")
_DOS_API_KEY_RE = re.compile(r"\bdos_sk_[A-Za-z0-9_\-]{6,}\b", re.IGNORECASE)
_WEBHOOK_SECRET_RE = re.compile(r"\b(?:whsec|dos_whsec)_[A-Za-z0-9_\-]{6,}\b", re.IGNORECASE)
_SIGNATURE_HEADER_VAL_RE = re.compile(r"(?i)\bv1=[0-9a-f]{32,}\b")

_SENSITIVE_KEY_SUBSTRINGS = (
    "authorization",
    "api_key",
    "apikey",
    "secret",
    "token",
    "password",
    "passwd",
    "signature",
    "cookie",
    "x-dos-legal-signature",
)

_BLOCKED_METADATA_HOSTS = frozenset(
    {
        "metadata.google.internal",
        "metadata.goog",
        "metadata",
        "instance-data",
    }
)
_LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})

_VALID_INVOICE_TYPES = frozenset({"vat_einvoice", "sales_einvoice", "pos_cash_register"})

_CRITICAL_NOTICE_TYPES = frozenset(
    {
        "tax_high_risk_invoice",
        "tax_abandoned_address",
        "tax_status_03_ceased",
        "tax_invoice_suspension",
    }
)
_CRITICAL_TAX_STATUS_CODES = frozenset({"03", "06"})
_ABNORMAL_TAX_STATUS_CODES = frozenset({"01", "03", "04", "05", "06"})

_VALID_CASE_LAW_STATUSES = frozenset({"active", "superseded", "revoked"})
_VBHN_DOC_TYPES = frozenset({"vbhn", "consolidated"})
_VBHN_NUMBER_RE = re.compile(r"\bVBHN\b", re.IGNORECASE)

CANONICAL_WEBHOOK_EVENT_TYPES = frozenset(
    {
        "legal.obligation.impacted",
        "legal.document.published",
        "legal.document.amended",
        "legal.document.repealed",
        "legal.wiki.stale",
        "business.risk.detected",
        "business.status.changed",
    }
)

LEGAL_WEBHOOK_EVENT_TYPES = frozenset(
    {
        "legal.obligation.impacted",
        "legal.document.published",
        "legal.document.amended",
        "legal.document.repealed",
        "legal.wiki.stale",
    }
)

BUSINESS_RISK_WEBHOOK_EVENT_TYPES = frozenset(
    {
        "business.risk.detected",
        "business.status.changed",
    }
)


class SsrfGuardError(ValueError):
    """Raised when a URL violates the strict HTTPS/loopback SSRF policy or attempts a redirect."""


class InvalidTaxCodeError(ValueError):
    """Raised when a Vietnamese MST or 12-digit CCCD tax code is malformed."""


class DosLawApiError(RuntimeError):
    """Raised when an outbound DOS Legal Core REST request fails or returns non-2xx."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int | None = None,
        endpoint: str = "",
        body: Any = None,
    ) -> None:
        super().__init__(redact_text(message))
        self.status_code = status_code
        self.endpoint = endpoint
        self.body = redact_secrets(body)


class WebhookVerificationError(ValueError):
    """Raised when Legal Watch webhook verification fails."""

    def __init__(self, message: str, *, code: str, status_code: int) -> None:
        super().__init__(redact_text(message))
        self.code = code
        self.status_code = status_code


def redact_text(value: str) -> str:
    """Redact Bearer tokens, DOS API keys, webhook secrets, and HMAC signatures from text."""
    redacted = _BEARER_TOKEN_RE.sub(f"Bearer {REDACTED}", value)
    redacted = _DOS_API_KEY_RE.sub(REDACTED, redacted)
    redacted = _WEBHOOK_SECRET_RE.sub(REDACTED, redacted)
    redacted = _SIGNATURE_HEADER_VAL_RE.sub(f"v1={REDACTED}", redacted)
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
        return {
            str(k): redact_secrets(v, key_name=str(k))
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [redact_secrets(item) for item in value]
    if isinstance(value, tuple):
        return tuple(redact_secrets(item) for item in value)
    return value


def validate_base_url(url: str, *, label: str = "base_url") -> str:
    """Validate an outbound DOS Legal Core base URL against strict HTTPS/loopback SSRF rules.

    Policy:
    - Only ``https://`` is allowed for remote hosts.
    - ``http://`` is permitted ONLY for explicit loopback hosts
      (``localhost``, ``127.0.0.1``, ``::1``, or loopback IP literals).
    - Embedded credentials (``user:pass@host``), control characters, query strings,
      and fragments are rejected.
    - Cloud metadata hostnames, non-canonical ``inet_aton`` IPv4 literals
      (decimal/hex/octal), IPv4-mapped IPv6 literals, and non-global IP literals
      (private, link-local, CGNAT, unspecified, multicast, reserved) are rejected.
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

    hostname = (parsed.hostname or "").strip().lower().rstrip(".")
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
        # Reject non-canonical POSIX inet_aton IPv4 literals (e.g. 2130706433, 0x7f000001)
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

    if scheme == "http" and hostname not in _LOOPBACK_HOSTS:
        raise SsrfGuardError(
            f"{label} plain http:// is only allowed for loopback hosts "
            f"(localhost, 127.0.0.1, ::1), got '{hostname}'."
        )

    return cleaned.rstrip("/")


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Custom HTTPRedirectHandler that strictly disables all HTTP redirects."""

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
            f"HTTP redirect ({code}) is blocked by SSRF guard to prevent redirect-based bypasses."
        )


def normalize_vn_tax_code(raw_vat: str | None) -> str:
    """Normalize and validate an Odoo ``res.partner.vat`` Vietnamese MST or 12-digit CCCD.

    Accepts optional leading ``VN`` country prefix (common in Odoo ``l10n_vn``) and
    surrounding whitespace. Validates strictly against ``^(\\d{10}|\\d{10}-\\d{3}|\\d{12})$``.
    """
    if not isinstance(raw_vat, str) or not raw_vat.strip():
        raise InvalidTaxCodeError("Vietnamese tax code (res.partner.vat) is required.")

    cleaned = raw_vat.strip()
    if cleaned[:2].upper() == "VN":
        cleaned = cleaned[2:].strip()

    if not _TAX_CODE_RE.match(cleaned):
        raise InvalidTaxCodeError(
            "Invalid Vietnamese tax code format; expected 10-digit MST, "
            "10-3 branch MST, or 12-digit CCCD (HKD)."
        )
    return cleaned


def classify_vn_tax_code(tax_code: str) -> str:
    """Classify a normalized Vietnamese tax code."""
    normalized = normalize_vn_tax_code(tax_code)
    if "-" in normalized:
        return "branch_mst"
    if len(normalized) == 12:
        return "hkd_cccd"
    return "enterprise_mst"


def _parse_iso_date(raw_date: Any, *, field_name: str = "invoice_date") -> date:
    if isinstance(raw_date, datetime):
        return raw_date.date()
    if isinstance(raw_date, date):
        return raw_date
    if not isinstance(raw_date, str) or not _ISO_DATE_RE.match(raw_date.strip()):
        raise ValueError(f"{field_name} must be an ISO YYYY-MM-DD date string.")
    return date.fromisoformat(raw_date.strip())


def _is_valid_anle_url(url: Any) -> bool:
    return isinstance(url, str) and url.startswith(ANLE_PORTAL_PREFIX)


@dataclass(frozen=True)
class PartnerScreeningResult:
    """Structured outcome of screening an Odoo ``res.partner`` vendor tax ID."""

    tax_code: str
    tax_code_kind: str
    overall_status: str
    risk_level: str
    requires_review: bool
    tax_status_code: str | None
    official_name: str | None
    confirmed_signal_count: int
    upcoming_notice_count: int
    official_deep_links: dict[str, str]
    coverage_disclaimers: list[str]
    chatter_markdown: str
    chatter_html: str
    raw_response: dict[str, Any] | None = None
    error: str | None = None


@dataclass(frozen=True)
class InvoiceGateDecision:
    """Fail-closed pre-posting decision for an Odoo ``account.move`` vendor bill."""

    decision: str  # "ALLOW", "ALLOW_WITH_DOSSIER", or "HOLD"
    block_posting: bool
    risk_level: str  # "LOW", "MEDIUM", "HIGH", "CRITICAL", or "UNVERIFIED"
    tax_code: str
    invoice_date: str
    temporal_verdict: str
    issued_before_notice: bool
    reason: str
    regime_label: str | None = None
    gate4_approved: bool | None = None
    cashless_threshold_vnd: float | None = None
    cashless_proof_required: str | None = None
    earliest_subsequent_adverse_notice_date: str | None = None
    triggering_notices: list[dict[str, Any]] = field(default_factory=list)
    statutory_citations: list[dict[str, Any]] = field(default_factory=list)
    explanatory_dossier_checklist: list[dict[str, Any]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    chatter_markdown: str = ""
    chatter_html: str = ""
    raw_response: dict[str, Any] | None = None
    error: str | None = None


@dataclass(frozen=True)
class VerifiedWebhookEvent:
    """Verified Legal Watch or Business Risk webhook event."""

    delivery_id: str
    timestamp: int
    event_type: str
    payload: dict[str, Any]


@dataclass(frozen=True)
class OdooChatterComplianceNote:
    """Structured compliance alert formatted for Odoo Chatter (``mail.message``)."""

    delivery_id: str
    event_type: str
    target_model: str
    subject: str
    body_markdown: str
    body_html: str
    human_review_required: bool = True
    impact_level: str | None = None
    operative_amending_acts: list[dict[str, Any]] = field(default_factory=list)
    vbhn_consolidated_source: dict[str, Any] | None = None
    case_law_precedents: list[dict[str, Any]] = field(default_factory=list)
    enrichment_warnings: list[str] = field(default_factory=list)


class WebhookReplayCache:
    """Thread-safe bounded TTL deduplication cache for ``X-DOS-Legal-Delivery-Id``."""

    def __init__(
        self,
        *,
        ttl_seconds: int = 600,
        max_entries: int = 10_000,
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

    def check_and_record(self, delivery_id: str, *, now_ts: float | None = None) -> bool:
        """Return ``True`` if ``delivery_id`` is a duplicate; otherwise record and return ``False``."""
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


def _extract_single_headers(
    headers: Mapping[str, Any] | Sequence[tuple[str, str]],
) -> dict[str, str]:
    """Normalize HTTP headers case-insensitively and reject duplicate ``X-DOS-Legal-*`` headers."""
    required_sensitive = {
        "x-dos-legal-timestamp",
        "x-dos-legal-delivery-id",
        "x-dos-legal-signature",
    }
    normalized: dict[str, str] = {}

    if isinstance(headers, Mapping):
        items: list[tuple[str, Any]] = list(headers.items())
    else:
        items = list(headers)

    for raw_key, raw_val in items:
        key = str(raw_key).strip().lower()
        if isinstance(raw_val, (list, tuple)):
            if key in required_sensitive and len(raw_val) > 1:
                raise WebhookVerificationError(
                    f"Duplicate required webhook header '{key}' is not allowed.",
                    code="WEBHOOK_DUPLICATE_HEADER",
                    status_code=400,
                )
            val_str = str(raw_val[0]).strip() if raw_val else ""
        else:
            val_str = str(raw_val).strip()

        if key in required_sensitive and key in normalized:
            raise WebhookVerificationError(
                f"Duplicate required webhook header '{key}' is not allowed.",
                code="WEBHOOK_DUPLICATE_HEADER",
                status_code=400,
            )
        normalized[key] = val_str

    return normalized


def verify_legal_watch_webhook(
    raw_body: bytes | str,
    headers: Mapping[str, Any] | Sequence[tuple[str, str]],
    secret: str,
    *,
    replay_cache: WebhookReplayCache | None = None,
    tolerance_seconds: int = DEFAULT_REPLAY_TOLERANCE_SECONDS,
    now_epoch: int | None = None,
    max_body_bytes: int = DEFAULT_MAX_WEBHOOK_BYTES,
) -> VerifiedWebhookEvent:
    """Verify an incoming DOS Legal Watch HMAC-SHA256 webhook request.

    Enforces:
    1. Configured signing secret length >= 16 characters.
    2. Bounded raw payload size (HTTP 413 on overflow).
    3. Single-valued ``X-DOS-Legal-Timestamp``, ``X-DOS-Legal-Delivery-Id``, and
       ``X-DOS-Legal-Signature`` headers (HTTP 400 on duplicates, HTTP 401 if missing).
    4. Valid UUID ``X-DOS-Legal-Delivery-Id`` (HTTP 400).
    5. Positive Unix epoch ``X-DOS-Legal-Timestamp`` within ``+/- tolerance_seconds``
       (default +/- 300s, HTTP 401 ``WEBHOOK_REPLAY_EXPIRED``).
    6. Constant-time HMAC-SHA256 verification of ``v1=<hex>`` over
       ``"<timestamp>.<raw_request_body>"`` (HTTP 401 ``WEBHOOK_SIGNATURE_INVALID``).
    7. Valid JSON object payload with canonical ``event_type`` and matching
       ``delivery_id`` (HTTP 400).
    8. Idempotency deduplication via ``replay_cache`` ONLY after signature succeeds
       (HTTP 409 ``WEBHOOK_DUPLICATE_DELIVERY``), preventing unauthenticated cache pollution.
    """
    if not isinstance(secret, str) or len(secret) < MIN_WEBHOOK_SECRET_LENGTH:
        raise WebhookVerificationError(
            f"Webhook signing secret must be at least {MIN_WEBHOOK_SECRET_LENGTH} characters.",
            code="WEBHOOK_SECRET_INVALID",
            status_code=500,
        )

    raw_bytes = raw_body.encode("utf-8") if isinstance(raw_body, str) else bytes(raw_body)
    if len(raw_bytes) > max_body_bytes:
        raise WebhookVerificationError(
            f"Webhook payload exceeds maximum allowed size of {max_body_bytes} bytes.",
            code="WEBHOOK_PAYLOAD_TOO_LARGE",
            status_code=413,
        )

    norm_headers = _extract_single_headers(headers)
    ts_raw = norm_headers.get("x-dos-legal-timestamp", "")
    delivery_id_raw = norm_headers.get("x-dos-legal-delivery-id", "")
    sig_raw = norm_headers.get("x-dos-legal-signature", "")

    if not ts_raw or not delivery_id_raw or not sig_raw:
        raise WebhookVerificationError(
            "Missing required X-DOS-Legal-* webhook verification headers.",
            code="WEBHOOK_MISSING_HEADER",
            status_code=401,
        )

    try:
        delivery_uuid = str(uuid.UUID(delivery_id_raw))
    except ValueError as exc:
        raise WebhookVerificationError(
            "X-DOS-Legal-Delivery-Id must be a valid UUID.",
            code="WEBHOOK_INVALID_DELIVERY_ID",
            status_code=400,
        ) from exc

    if not _EPOCH_INT_RE.match(ts_raw):
        raise WebhookVerificationError(
            "X-DOS-Legal-Timestamp must be a positive Unix epoch integer.",
            code="WEBHOOK_INVALID_TIMESTAMP",
            status_code=401,
        )
    timestamp = int(ts_raw)
    current_epoch = int(time.time()) if now_epoch is None else int(now_epoch)
    if abs(current_epoch - timestamp) > tolerance_seconds:
        raise WebhookVerificationError(
            f"Webhook timestamp outside +/-{tolerance_seconds}s replay tolerance window.",
            code="WEBHOOK_REPLAY_EXPIRED",
            status_code=401,
        )

    if not _SIGNATURE_V1_RE.match(sig_raw):
        raise WebhookVerificationError(
            "X-DOS-Legal-Signature must match 'v1=<64-hex>'.",
            code="WEBHOOK_SIGNATURE_INVALID",
            status_code=401,
        )

    signed_payload = f"{timestamp}.".encode("utf-8") + raw_bytes
    expected_digest = hmac.new(
        secret.encode("utf-8"),
        signed_payload,
        hashlib.sha256,
    ).hexdigest()
    expected_sig = f"v1={expected_digest}"

    if not hmac.compare_digest(sig_raw, expected_sig):
        raise WebhookVerificationError(
            "Webhook HMAC-SHA256 signature verification failed.",
            code="WEBHOOK_SIGNATURE_INVALID",
            status_code=401,
        )

    try:
        payload = json.loads(raw_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise WebhookVerificationError(
            "Webhook payload is not valid UTF-8 JSON.",
            code="WEBHOOK_INVALID_JSON",
            status_code=400,
        ) from exc

    if not isinstance(payload, dict):
        raise WebhookVerificationError(
            "Webhook JSON payload must be an object.",
            code="WEBHOOK_INVALID_PAYLOAD",
            status_code=400,
        )

    event_type = payload.get("event_type")
    if not isinstance(event_type, str) or event_type not in CANONICAL_WEBHOOK_EVENT_TYPES:
        raise WebhookVerificationError(
            "Webhook payload carries an unknown or missing event_type.",
            code="WEBHOOK_UNKNOWN_EVENT_TYPE",
            status_code=400,
        )

    body_delivery_id = payload.get("delivery_id")
    if not isinstance(body_delivery_id, str):
        raise WebhookVerificationError(
            "Webhook payload is missing string delivery_id.",
            code="WEBHOOK_DELIVERY_ID_MISMATCH",
            status_code=400,
        )
    try:
        body_uuid = str(uuid.UUID(body_delivery_id))
    except ValueError as exc:
        raise WebhookVerificationError(
            "Webhook payload delivery_id is not a valid UUID.",
            code="WEBHOOK_DELIVERY_ID_MISMATCH",
            status_code=400,
        ) from exc

    if body_uuid != delivery_uuid:
        raise WebhookVerificationError(
            "Webhook body delivery_id does not match X-DOS-Legal-Delivery-Id header.",
            code="WEBHOOK_DELIVERY_ID_MISMATCH",
            status_code=400,
        )

    if replay_cache is not None and replay_cache.check_and_record(
        delivery_uuid, now_ts=float(current_epoch)
    ):
        raise WebhookVerificationError(
            "Webhook delivery_id has already been processed.",
            code="WEBHOOK_DUPLICATE_DELIVERY",
            status_code=409,
        )

    return VerifiedWebhookEvent(
        delivery_id=delivery_uuid,
        timestamp=timestamp,
        event_type=event_type,
        payload=payload,
    )


def _format_chatter_html_from_lines(title: str, lines: Sequence[str]) -> str:
    """Render an XSS-safe Odoo Chatter HTML block from plain text lines."""
    parts = [f"<p><strong>{html.escape(title)}</strong></p>"]
    if lines:
        items = "".join(f"<li>{html.escape(line)}</li>" for line in lines)
        parts.append(f"<ul>{items}</ul>")
    return "".join(parts)


def _annotate_catalog_items(raw_items: Any) -> list[dict[str, Any]]:
    """Annotate ``GET /v1/law/catalog`` items so VBHN texts are flagged as non-operative."""
    if not isinstance(raw_items, list):
        return []
    annotated: list[dict[str, Any]] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        doc_type = str(item.get("doc_type") or "").strip().lower()
        doc_uri = str(item.get("doc_uri") or "").strip().lower()
        doc_number = str(item.get("doc_number") or "")
        is_vbhn = (
            doc_type in _VBHN_DOC_TYPES
            or doc_uri.startswith("vn/vbhn/")
            or bool(_VBHN_NUMBER_RE.search(doc_number))
        )
        enriched = dict(item)
        enriched["is_vbhn"] = is_vbhn
        enriched["is_reference_only"] = is_vbhn
        enriched["vbhn_notice"] = (
            "VBHN (Văn bản hợp nhất) — editorial consolidated reference only, "
            "non-operative; cite the underlying operative statute and amending acts."
            if is_vbhn
            else None
        )
        annotated.append(enriched)
    return annotated


def format_catalog_chatter_html(
    catalog_result: Mapping[str, Any],
    *,
    query: str | None = None,
    max_items: int = 20,
) -> str:
    """Render an XSS-safe Odoo Chatter HTML summary for ``GET /v1/law/catalog`` results.

    Visibly renders a degraded-mode warning banner (mentioning partial/fallback results
    and ``Cache-Control: no-store``) whenever ``catalog_result.get("degraded")`` is ``True``,
    and explicitly flags VBHN consolidated texts as non-operative editorial references.
    """
    trimmed_query = query.strip() if isinstance(query, str) and query.strip() else None
    heading = (
        f"[DOS Legal] Legal Catalog Results (q={trimmed_query})"
        if trimmed_query
        else "[DOS Legal] Legal Catalog Results"
    )
    parts = [f"<p><strong>{html.escape(heading)}</strong></p>"]

    if catalog_result.get("degraded") is True:
        warning_text = catalog_result.get("degraded_warning")
        if not isinstance(warning_text, str) or not warning_text.strip():
            warning_text = CATALOG_DEGRADED_WARNING
        parts.append(
            '<div class="alert alert-warning" role="alert">'
            f"<strong>Degraded Mode Warning:</strong> {html.escape(warning_text)}"
            "</div>"
        )

    raw_items = catalog_result.get("items")
    items = raw_items if isinstance(raw_items, list) else []
    if not items:
        parts.append("<p>No matching legal documents found.</p>")
        return "".join(parts)

    rendered_rows: list[str] = []
    for item in items[: max(1, int(max_items))]:
        if not isinstance(item, dict):
            continue
        doc_number = str(item.get("doc_number") or item.get("doc_uri") or "Unknown")
        title = str(item.get("title") or "")
        status = str(item.get("effectiveness_status") or "unknown")
        vbhn_tag = (
            " [VBHN — editorial reference only, non-operative]"
            if item.get("is_vbhn") is True
            else ""
        )
        line = f"{doc_number} [{status}]{vbhn_tag}: {title}" if title else f"{doc_number} [{status}]{vbhn_tag}"
        rendered_rows.append(f"<li>{html.escape(line)}</li>")

    if rendered_rows:
        parts.append(f"<ul>{''.join(rendered_rows)}</ul>")
    return "".join(parts)


def normalize_hs_code(raw: Any) -> str:
    """Normalize and validate a Vietnam HS code (2, 4, 6, or 8 ASCII digits).

    Strips optional ``.`` and ASCII spaces. Rejects non-strings, ASCII control
    characters, ``..`` path traversal, letters, slashes, and invalid digit lengths.
    Raises ``ValueError`` if invalid.
    """
    if not isinstance(raw, str):
        raise ValueError(
            "hs_code must be a string containing 2, 4, 6, or 8 ASCII digits (optional '.' or spaces)."
        )
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in raw):
        raise ValueError("hs_code must not contain ASCII control characters.")
    trimmed = raw.strip()
    if (
        not trimmed
        or len(trimmed) > 20
        or ".." in trimmed
        or not _HS_CODE_RAW_ALLOWED_RE.match(trimmed)
    ):
        raise ValueError(
            "hs_code must be a valid HS code (2, 4, 6, or 8 ASCII digits; optional '.' or spaces)."
        )
    digits = re.sub(r"[. ]+", "", trimmed)
    if not _HS_CODE_NORMALIZED_RE.match(digits):
        raise ValueError(
            "hs_code must contain exactly 2, 4, 6, or 8 ASCII digits."
        )
    return digits


def validate_hs_regime(regime: Any) -> str:
    """Validate and normalize a canonical Vietnam tariff / FTA regime."""
    if not isinstance(regime, str):
        raise ValueError(f"regime must be a string in {HS_TARIFF_REGIMES}.")
    normalized = regime.strip().upper()
    if normalized not in _HS_TARIFF_REGIME_SET:
        raise ValueError(
            f"Invalid regime '{regime}'. Expected one of {', '.join(HS_TARIFF_REGIMES)}."
        )
    return normalized


def format_hs_duty_chatter_html(result: Mapping[str, Any]) -> str:
    """Render an XSS-safe Odoo Chatter HTML summary for HS/FTA duty calculation results."""
    code = str(result.get("code_formatted") or result.get("hs_code") or "N/A")
    desc = str(result.get("description_vi") or "")
    regime = str(result.get("regime") or "MFN")
    co_form = result.get("co_form")
    as_of = str(result.get("as_of") or "N/A")

    heading = f"[DOS Legal] HS {code} — {regime} Customs Duty Estimate (as of {as_of})"
    sct_rate_val = result.get("sct_rate_pct")
    sct_rate_label = "N/A" if sct_rate_val is None else f"{sct_rate_val}%"
    lines = [
        f"HS Code: {code}" + (f" — {desc}" if desc else ""),
        f"Regime: {regime}" + (f" (C/O Form: {co_form})" if co_form else ""),
        f"CIF Value (VND): {(result.get('cif_value_vnd') or 0):,.0f}",
        f"Import Duty ({result.get('import_duty_rate_text') or 'N/A'}): {(result.get('import_duty_vnd') or 0):,.0f} VND",
        f"SCT ({sct_rate_label}): {(result.get('sct_vnd') or 0):,.0f} VND",
        f"VAT ({result.get('vat_rate_text') or 'N/A'}): {(result.get('vat_vnd') or 0):,.0f} VND",
        f"Total Tax: {(result.get('total_tax_vnd') or 0):,.0f} VND | Landed Cost: {(result.get('landed_cost_vnd') or 0):,.0f} VND",
    ]
    if result.get("source_doc_uri"):
        lines.append(f"Legal Basis: {result['source_doc_uri']}")
    if result.get("notes"):
        lines.append(f"Notes: {result['notes']}")

    items_html = "".join(f"<li>{html.escape(line)}</li>" for line in lines)
    disclaimer_en = html.escape(HS_NON_ADVICE_DISCLAIMER_EN)
    disclaimer_vi = html.escape(HS_NON_ADVICE_DISCLAIMER_VI)
    return (
        f"<p><strong>{html.escape(heading)}</strong></p>"
        f"<ul>{items_html}</ul>"
        f'<p><small><strong>Disclaimer (EN):</strong> {disclaimer_en}<br/>'
        f"<strong>Miễn trừ trách nhiệm (VI):</strong> {disclaimer_vi}</small></p>"
    )


def sanitize_dvcqg_source_url(raw_url: Any) -> str | None:
    """Strictly allowlist canonical ``https://dichvucong.gov.vn/...`` URLs.

    Rejects non-HTTPS schemes, lookalike domains, userinfo, non-443 ports, and
    ASCII control characters. Returns normalized canonical URL or ``None``.
    """
    if not isinstance(raw_url, str) or any(ord(ch) < 32 or ord(ch) == 127 for ch in raw_url):
        return None
    trimmed = raw_url.strip()
    if not trimmed:
        return None
    try:
        parsed = urllib.parse.urlsplit(trimmed)
        port = parsed.port
    except ValueError:
        return None
    if (
        parsed.scheme.lower() != "https"
        or (parsed.hostname or "").lower() != "dichvucong.gov.vn"
        or parsed.username is not None
        or parsed.password is not None
        or port not in (None, 443)
    ):
        return None
    path = parsed.path if parsed.path.startswith("/") else f"/{parsed.path}"
    normalized = urllib.parse.urlunsplit(
        ("https", "dichvucong.gov.vn", path, parsed.query, parsed.fragment)
    )
    return normalized if normalized.startswith(DVCQG_PORTAL_PREFIX) else None


def validate_procedure_code_or_slug(raw: Any) -> str:
    """Validate and normalize a DVCQG ``ProcedureCodeOrSlug`` path identifier.

    Enforces OpenAPI pattern ``^(?!.*\\.\\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$``.
    Raises ``ValueError`` if invalid.
    """
    if not isinstance(raw, str):
        raise ValueError(
            "code_or_slug must be a string of 1..200 safe ASCII characters ([A-Za-z0-9._-])."
        )
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in raw):
        raise ValueError("code_or_slug must not contain ASCII control characters.")
    trimmed = raw.strip()
    if (
        not trimmed
        or len(trimmed) > PROCEDURE_CODE_OR_SLUG_MAX_LENGTH
        or not _PROCEDURE_CODE_OR_SLUG_RE.fullmatch(trimmed)
    ):
        raise ValueError(
            "code_or_slug must be 1..200 safe ASCII chars ([A-Za-z0-9._-]), contain at least one alphanumeric char, and not contain '..'."
        )
    return trimmed


def validate_procedure_level(level: Any) -> str:
    """Validate and normalize a canonical TTHC implementation level."""
    if not isinstance(level, str) or any(ord(ch) < 32 or ord(ch) == 127 for ch in level):
        raise ValueError(f"level must be a string in {PROCEDURE_LEVELS}.")
    normalized = level.strip().lower()
    if normalized not in _PROCEDURE_LEVEL_SET:
        raise ValueError(
            f"Invalid level '{level}'. Expected one of {', '.join(PROCEDURE_LEVELS)}."
        )
    return normalized


def extract_procedure_drift_alerts(detail: Mapping[str, Any]) -> list[dict[str, Any]]:
    """Extract structured legal-basis drift alerts from a ``ProcedureDetail`` payload."""
    raw_bases = detail.get("legal_bases")
    if not isinstance(raw_bases, Sequence) or isinstance(raw_bases, (str, bytes)):
        return []
    alerts: list[dict[str, Any]] = []
    for basis in raw_bases:
        if not isinstance(basis, Mapping):
            continue
        raw_sev = basis.get("drift_severity")
        severity = (
            raw_sev.strip()
            if isinstance(raw_sev, str) and raw_sev.strip() in _PROCEDURE_DRIFT_SEVERITY_SET
            else None
        )
        if basis.get("drift_alert") is not True and severity is None:
            continue
        alerts.append(
            {
                "id": basis.get("id"),
                "doc_number": basis.get("doc_number") or basis.get("raw_code") or "N/A",
                "title": basis.get("linked_doc_title") or basis.get("title") or "",
                "doc_uri": basis.get("doc_uri"),
                "effectiveness_status": basis.get("effectiveness_status"),
                "is_partially_repealed": bool(basis.get("is_partially_repealed")),
                "drift_severity": severity,
                "drift_severity_label": (
                    PROCEDURE_DRIFT_SEVERITY_LABELS[severity] if severity else "DRIFT ALERT"
                ),
                "drift_message": basis.get("drift_message"),
            }
        )
    return alerts


def count_unlinked_legal_bases(detail: Mapping[str, Any]) -> int:
    """Count legal-basis entries that could not be linked to a canonical VBQPPL document."""
    raw_total = detail.get("legal_basis_count")
    raw_linked = detail.get("linked_legal_basis_count")
    total_count = (
        max(0, raw_total)
        if isinstance(raw_total, int) and not isinstance(raw_total, bool)
        else 0
    )
    linked_count = (
        max(0, raw_linked)
        if isinstance(raw_linked, int) and not isinstance(raw_linked, bool)
        else 0
    )
    counter_gap = max(0, total_count - linked_count)

    raw_bases = detail.get("legal_bases")
    array_unlinked = 0
    if isinstance(raw_bases, Sequence) and not isinstance(raw_bases, (str, bytes)):
        for basis in raw_bases:
            if not isinstance(basis, Mapping):
                continue
            doc_uri = basis.get("doc_uri")
            if not isinstance(doc_uri, str) or not doc_uri.strip():
                array_unlinked += 1
    return max(counter_gap, array_unlinked)


def format_procedure_detail_chatter_html(detail: Mapping[str, Any]) -> str:
    """Render an XSS-safe Odoo Chatter HTML summary for TTHC detail & legal-basis drift alerts."""
    code = str(detail.get("procedure_code") or detail.get("slug") or "N/A")
    name = str(detail.get("name") or "Administrative Procedure (TTHC)")
    agency = str(
        detail.get("promulgating_agency_name") or detail.get("executing_agencies") or "N/A"
    )
    as_of_date = str(detail.get("as_of_date") or "N/A")
    safe_source_url = sanitize_dvcqg_source_url(detail.get("source_url"))
    raw_alerts = detail.get("drift_alerts")
    drift_alerts = (
        list(raw_alerts)
        if isinstance(raw_alerts, Sequence) and not isinstance(raw_alerts, (str, bytes))
        else extract_procedure_drift_alerts(detail)
    )
    has_drift = bool(detail.get("has_drift_alert")) or len(drift_alerts) > 0
    raw_unlinked = detail.get("unlinked_legal_basis_count")
    unlinked_count = (
        max(0, raw_unlinked)
        if isinstance(raw_unlinked, int) and not isinstance(raw_unlinked, bool)
        else count_unlinked_legal_bases(detail)
    )

    heading = f"[DOS Legal] TTHC {code} — {name}"
    meta_lines = [
        f"Procedure Code: {code}",
        f"Agency: {agency}",
        f"Full-Process Online: {'Yes (DVC trực tuyến toàn trình)' if detail.get('is_full_process') else 'No / Partial'}",
        f"As-of Date: {as_of_date}",
        f"Legal Bases Linked: {detail.get('linked_legal_basis_count') or 0}/{detail.get('legal_basis_count') or 0}",
    ]
    meta_html = "".join(f"<li>{html.escape(line, quote=True)}</li>" for line in meta_lines)

    drift_parts: list[str] = []
    if has_drift:
        if drift_alerts:
            alert_items = "".join(
                (
                    f"<li><strong>{html.escape(str(a.get('drift_severity_label') or a.get('drift_severity') or 'DRIFT'), quote=True)}</strong>: "
                    f"{html.escape(str(a.get('doc_number') or 'N/A'), quote=True)} "
                    f"({html.escape(str(a.get('title') or ''), quote=True)})"
                    + (
                        f" — {html.escape(str(a['drift_message']), quote=True)}"
                        if a.get("drift_message")
                        else ""
                    )
                    + (
                        f" [{html.escape(str(a['doc_uri']), quote=True)}]"
                        if a.get("doc_uri")
                        else ""
                    )
                    + "</li>"
                )
                for a in drift_alerts
                if isinstance(a, Mapping)
            )
        else:
            alert_items = (
                f"<li>{html.escape('Legal-basis drift detected; verify linked VBQPPL effectiveness before filing.', quote=True)}</li>"
            )
        drift_parts.append(
            f"<p><strong>{html.escape('⚠️ CẢNH BÁO LỆCH CĂN CỨ PHÁP LÝ (LEGAL-BASIS DRIFT ALERT)', quote=True)}</strong></p>"
            f"<ul>{alert_items}</ul>"
        )
    if unlinked_count > 0:
        unlinked_msg = (
            f"{unlinked_count} legal basis document(s) not linked to VBQPPL; "
            "drift could not be verified automatically — please verify manually on https://dichvucong.gov.vn/."
        )
        drift_parts.append(
            f"<p><strong>{html.escape('⚠️ CẢNH BÁO CĂN CỨ CHƯA LIÊN KẾT (UNLINKED LEGAL BASES)', quote=True)}</strong>: "
            f"{html.escape(unlinked_msg, quote=True)}</p>"
        )
    if not drift_parts:
        drift_parts.append(
            f"<p>{html.escape(f'No legal-basis drift detected as of {as_of_date}.', quote=True)}</p>"
        )
    drift_html = "".join(drift_parts)

    if safe_source_url:
        escaped_url = html.escape(safe_source_url, quote=True)
        source_html = (
            f'<p>Official DVCQG Source: <a href="{escaped_url}" target="_blank" '
            f'rel="noopener noreferrer">{escaped_url}</a></p>'
        )
    else:
        source_html = (
            f"<p>{html.escape('Official DVCQG Source: Unverified or unavailable (blocked non-dichvucong.gov.vn URL).', quote=True)}</p>"
        )

    disclaimer_en = html.escape(PROCEDURE_NON_ADVICE_DISCLAIMER_EN, quote=True)
    disclaimer_vi = html.escape(PROCEDURE_NON_ADVICE_DISCLAIMER_VI, quote=True)
    return (
        f"<p><strong>{html.escape(heading, quote=True)}</strong></p>"
        f"<ul>{meta_html}</ul>"
        f"{drift_html}"
        f"{source_html}"
        f'<p><small><strong>Disclaimer (EN):</strong> {disclaimer_en}<br/>'
        f"<strong>Miễn trừ trách nhiệm (VI):</strong> {disclaimer_vi}</small></p>"
    )


def format_procedure_search_chatter_html(
    result: Mapping[str, Any],
    *,
    query: str | None = None,
) -> str:
    """Render an XSS-safe Odoo Chatter HTML summary for TTHC search results."""
    items = result.get("items")
    item_list = (
        items
        if isinstance(items, Sequence) and not isinstance(items, (str, bytes))
        else []
    )
    heading = (
        f"[DOS Legal] Administrative Procedures (TTHC) Search: {query}"
        if query
        else "[DOS Legal] Administrative Procedures (TTHC) Search"
    )
    rendered_items: list[str] = []
    for item in item_list[:10]:
        if not isinstance(item, Mapping):
            continue
        code = str(item.get("procedure_code") or item.get("slug") or "N/A")
        name = str(item.get("name") or "")
        drift_badge = " [⚠️ DRIFT ALERT]" if item.get("has_drift_alert") else ""
        safe_url = sanitize_dvcqg_source_url(item.get("source_url"))
        label = html.escape(f"{code} — {name}{drift_badge}", quote=True)
        if safe_url:
            escaped_url = html.escape(safe_url, quote=True)
            rendered_items.append(
                f'<li>{label} — <a href="{escaped_url}" target="_blank" '
                f'rel="noopener noreferrer">DVCQG</a></li>'
            )
        else:
            rendered_items.append(f"<li>{label}</li>")

    body_html = (
        f"<ul>{''.join(rendered_items)}</ul>"
        if rendered_items
        else "<p>No matching administrative procedures found.</p>"
    )
    disclaimer_en = html.escape(PROCEDURE_NON_ADVICE_DISCLAIMER_EN, quote=True)
    disclaimer_vi = html.escape(PROCEDURE_NON_ADVICE_DISCLAIMER_VI, quote=True)
    return (
        f"<p><strong>{html.escape(heading, quote=True)}</strong></p>"
        f"{body_html}"
        f'<p><small><strong>Disclaimer (EN):</strong> {disclaimer_en}<br/>'
        f"<strong>Miễn trừ trách nhiệm (VI):</strong> {disclaimer_vi}</small></p>"
    )


class OdooDosLawBridge:
    """Zero-dependency HTTP bridge connecting Odoo 17/18 ``l10n_vn`` to DOS Legal Core API."""

    def __init__(
        self,
        *,
        api_key: str,
        base_url: str = DEFAULT_BASE_URL,
        timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
        max_response_bytes: int = DEFAULT_MAX_RESPONSE_BYTES,
    ) -> None:
        if not isinstance(api_key, str) or not api_key.strip():
            raise ValueError("api_key must be a non-empty string.")
        if timeout_seconds <= 0:
            raise ValueError("timeout_seconds must be positive.")
        if max_response_bytes <= 0:
            raise ValueError("max_response_bytes must be positive.")

        self._api_key = api_key.strip()
        self.base_url = validate_base_url(base_url, label="base_url")
        self.timeout_seconds = float(timeout_seconds)
        self.max_response_bytes = int(max_response_bytes)
        self._opener = urllib.request.build_opener(_NoRedirectHandler())

    def _request_json(
        self,
        method: str,
        path: str,
        *,
        json_body: Mapping[str, Any] | None = None,
        query_params: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        if not path.startswith("/"):
            raise ValueError("API path must start with '/'.")

        url = f"{self.base_url}{path}"
        if query_params:
            filtered = {
                k: str(v)
                for k, v in query_params.items()
                if v is not None and str(v) != ""
            }
            if filtered:
                url = f"{url}?{urllib.parse.urlencode(filtered)}"

        # Re-validate base target (scheme/host) and ensure no redirect handler is used.
        headers = {
            "Authorization": f"Bearer {self._api_key}",
            "Accept": "application/json",
            "User-Agent": USER_AGENT,
        }
        data: bytes | None = None
        if json_body is not None:
            data = json.dumps(json_body, ensure_ascii=False, allow_nan=False).encode("utf-8")
            headers["Content-Type"] = "application/json; charset=utf-8"

        req = urllib.request.Request(url, data=data, headers=headers, method=method.upper())
        try:
            with self._opener.open(req, timeout=self.timeout_seconds) as resp:
                status = getattr(resp, "status", 200)
                raw = resp.read(self.max_response_bytes + 1)
                if len(raw) > self.max_response_bytes:
                    raise DosLawApiError(
                        f"Response from {path} exceeded {self.max_response_bytes} bytes.",
                        status_code=status,
                        endpoint=path,
                    )
                if status < 200 or status >= 300:
                    raise DosLawApiError(
                        f"DOS Legal API returned HTTP {status} for {path}.",
                        status_code=status,
                        endpoint=path,
                    )
                try:
                    parsed = json.loads(raw.decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                    raise DosLawApiError(
                        f"DOS Legal API returned invalid JSON for {path}.",
                        status_code=status,
                        endpoint=path,
                    ) from exc
                if not isinstance(parsed, dict):
                    raise DosLawApiError(
                        f"DOS Legal API returned non-object JSON for {path}.",
                        status_code=status,
                        endpoint=path,
                    )
                return parsed
        except SsrfGuardError:
            raise
        except urllib.error.HTTPError as exc:
            err_body: Any = None
            try:
                err_raw = exc.read(64 * 1024)
                err_body = json.loads(err_raw.decode("utf-8"))
            except Exception:
                err_body = None
            raise DosLawApiError(
                f"DOS Legal API HTTP {exc.code} on {path}: {exc.reason}",
                status_code=exc.code,
                endpoint=path,
                body=err_body,
            ) from exc
        except urllib.error.URLError as exc:
            raise DosLawApiError(
                f"Network error calling {path}: {exc.reason}",
                status_code=None,
                endpoint=path,
            ) from exc
        except TimeoutError as exc:
            raise DosLawApiError(
                f"Request timed out calling {path}.",
                status_code=None,
                endpoint=path,
            ) from exc
        except (OSError, http.client.HTTPException) as exc:
            raise DosLawApiError(
                f"Transport error calling {path}: {exc}",
                status_code=None,
                endpoint=path,
            ) from exc

    # ------------------------------------------------------------------
    # 1. res.partner Vendor Screening -> POST /v1/law/risk/lookup
    # ------------------------------------------------------------------

    def screen_partner_vendor(
        self,
        partner: Mapping[str, Any],
        *,
        include_industries: bool = False,
        include_fuzzy_matches: bool = False,
        force_refresh: bool = False,
    ) -> PartnerScreeningResult:
        """Screen an Odoo ``res.partner`` vendor tax ID via ``POST /v1/law/risk/lookup``."""
        tax_code = normalize_vn_tax_code(partner.get("vat"))
        tax_code_kind = classify_vn_tax_code(tax_code)

        payload = {
            "tax_code": tax_code,
            "include_industries": bool(include_industries),
            "include_fuzzy_matches": bool(include_fuzzy_matches),
            "force_refresh": bool(force_refresh),
        }

        try:
            data = self._request_json("POST", "/risk/lookup", json_body=payload)
        except (DosLawApiError, SsrfGuardError) as exc:
            err_msg = redact_text(str(exc))
            title = f"[DOS Legal] Vendor Risk Screening UNVERIFIED ({tax_code})"
            lines = [
                "Status: UNVERIFIED (fail-closed; manual verification required)",
                f"Reason: {err_msg}",
            ]
            return PartnerScreeningResult(
                tax_code=tax_code,
                tax_code_kind=tax_code_kind,
                overall_status="status_unverified",
                risk_level="UNVERIFIED",
                requires_review=True,
                tax_status_code=None,
                official_name=None,
                confirmed_signal_count=0,
                upcoming_notice_count=0,
                official_deep_links={},
                coverage_disclaimers=[],
                chatter_markdown="\n".join([f"**{title}**", *[f"- {ln}" for ln in lines]]),
                chatter_html=_format_chatter_html_from_lines(title, lines),
                raw_response=None,
                error=err_msg,
            )

        overall_status = str(data.get("overall_status") or "status_unverified")
        profile = data.get("entity_profile") if isinstance(data.get("entity_profile"), dict) else {}
        tax_status_code = (
            str(profile["tax_status_code"])
            if profile.get("tax_status_code") is not None
            else None
        )
        official_name = (
            str(profile["official_name"])
            if isinstance(profile.get("official_name"), str)
            else None
        )
        degraded = bool(profile.get("degraded", False))

        confirmed_signals = (
            data.get("confirmed_signals")
            if isinstance(data.get("confirmed_signals"), list)
            else []
        )
        active_confirmed = [
            sig
            for sig in confirmed_signals
            if isinstance(sig, dict) and sig.get("is_active", True) is True
        ]
        upcoming_notices = (
            data.get("upcoming_notices")
            if isinstance(data.get("upcoming_notices"), list)
            else []
        )
        raw_links = data.get("official_deep_links")
        official_deep_links = (
            {str(k): str(v) for k, v in raw_links.items() if isinstance(v, str)}
            if isinstance(raw_links, dict)
            else {}
        )
        raw_disclaimers = data.get("coverage_disclaimers")
        coverage_disclaimers = (
            [str(d) for d in raw_disclaimers if isinstance(d, str)]
            if isinstance(raw_disclaimers, list)
            else []
        )

        has_critical_signal = any(
            str(sig.get("notice_type") or "") in _CRITICAL_NOTICE_TYPES
            for sig in active_confirmed
        )

        if has_critical_signal or tax_status_code in _CRITICAL_TAX_STATUS_CODES:
            risk_level = "CRITICAL"
            requires_review = True
        elif (
            overall_status in ("adverse_bulletin_recorded", "tax_status_abnormal")
            or bool(active_confirmed)
            or (tax_status_code in _ABNORMAL_TAX_STATUS_CODES)
        ):
            risk_level = "HIGH"
            requires_review = True
        elif (
            overall_status == "no_adverse_record"
            and tax_status_code == "00"
            and not degraded
        ):
            risk_level = "LOW"
            requires_review = False
        else:
            risk_level = "UNVERIFIED"
            requires_review = True

        title = f"[DOS Legal] Vendor Screening: {risk_level} ({tax_code})"
        lines = [
            f"Overall status: {overall_status}",
            f"Taxpayer status code: {tax_status_code or 'unknown'}",
            f"Official name: {official_name or 'N/A'}",
            f"Active confirmed adverse signals: {len(active_confirmed)}",
            f"Upcoming notices: {len(upcoming_notices)}",
        ]
        if official_deep_links.get("gdt_taxpayer_lookup"):
            lines.append(f"GDT Portal: {official_deep_links['gdt_taxpayer_lookup']}")
        if coverage_disclaimers:
            lines.append(f"Disclaimer: {coverage_disclaimers[0]}")

        return PartnerScreeningResult(
            tax_code=tax_code,
            tax_code_kind=tax_code_kind,
            overall_status=overall_status,
            risk_level=risk_level,
            requires_review=requires_review,
            tax_status_code=tax_status_code,
            official_name=official_name,
            confirmed_signal_count=len(active_confirmed),
            upcoming_notice_count=len(upcoming_notices),
            official_deep_links=official_deep_links,
            coverage_disclaimers=coverage_disclaimers,
            chatter_markdown="\n".join([f"**{title}**", *[f"- {ln}" for ln in lines]]),
            chatter_html=_format_chatter_html_from_lines(title, lines),
            raw_response=data,
            error=None,
        )

    # ------------------------------------------------------------------
    # 2. account.move Vendor Bill Gate -> POST /v1/law/risk/invoice-check
    # ------------------------------------------------------------------

    def _build_hold_decision(
        self,
        *,
        tax_code: str,
        invoice_date: str,
        temporal_verdict: str,
        risk_level: str,
        reason: str,
        error: str | None = None,
        regime_label: str | None = None,
        gate4_approved: bool | None = None,
        cashless_threshold_vnd: float | None = None,
        cashless_proof_required: str | None = None,
        earliest_subsequent_adverse_notice_date: str | None = None,
        triggering_notices: list[dict[str, Any]] | None = None,
        statutory_citations: list[dict[str, Any]] | None = None,
        explanatory_dossier_checklist: list[dict[str, Any]] | None = None,
        warnings: list[str] | None = None,
        raw_response: dict[str, Any] | None = None,
    ) -> InvoiceGateDecision:
        safe_reason = redact_text(reason)
        safe_error = redact_text(error) if error is not None else None
        notices = triggering_notices or []
        citations = statutory_citations or []
        checklist = explanatory_dossier_checklist or []
        warn_list = warnings or []

        title = f"[DOS Legal] Vendor Bill Gate: HOLD ({risk_level})"
        lines = [
            f"Decision: HOLD (posting blocked)",
            f"Seller tax code: {tax_code or 'MISSING'}",
            f"Invoice date: {invoice_date or 'MISSING'}",
            f"Temporal verdict: {temporal_verdict}",
            f"Reason: {safe_reason}",
        ]
        if regime_label:
            lines.append(f"Applicable regime: {regime_label}")
        if cashless_threshold_vnd is not None:
            lines.append(
                f"Cashless threshold: {int(cashless_threshold_vnd):,} VND "
                f"(proof: {cashless_proof_required or 'unknown'})"
            )
        if notices:
            lines.append(f"Triggering adverse notices: {len(notices)}")
        if warn_list:
            lines.append(f"Warnings: {'; '.join(warn_list[:3])}")

        return InvoiceGateDecision(
            decision="HOLD",
            block_posting=True,
            risk_level=risk_level,
            tax_code=tax_code,
            invoice_date=invoice_date,
            temporal_verdict=temporal_verdict,
            issued_before_notice=False,
            reason=safe_reason,
            regime_label=regime_label,
            gate4_approved=gate4_approved,
            cashless_threshold_vnd=cashless_threshold_vnd,
            cashless_proof_required=cashless_proof_required,
            earliest_subsequent_adverse_notice_date=earliest_subsequent_adverse_notice_date,
            triggering_notices=notices,
            statutory_citations=citations,
            explanatory_dossier_checklist=checklist,
            warnings=warn_list,
            chatter_markdown="\n".join([f"**{title}**", *[f"- {ln}" for ln in lines]]),
            chatter_html=_format_chatter_html_from_lines(title, lines),
            raw_response=raw_response,
            error=safe_error,
        )

    def evaluate_vendor_bill(self, move: Mapping[str, Any]) -> InvoiceGateDecision:
        """Evaluate an Odoo ``account.move`` vendor bill via ``POST /v1/law/risk/invoice-check``.

        Fail-closed guarantees:
        - Invalid or missing ``vat`` / ``invoice_date`` -> ``decision="HOLD"``, ``block_posting=True``.
        - Non-2xx HTTP status, timeout, network error, redirect/SSRF error, or malformed
          JSON -> ``decision="HOLD"``, ``block_posting=True``.
        - ``issued_during_adverse_notice_window`` (CRITICAL),
          ``seller_status_abnormal_date_unknown`` (HIGH),
          ``seller_status_unverified`` / ``seller_not_found`` /
          ``verification_required_unapproved_rule`` (UNVERIFIED), or unapproved Gate 4
          regime -> ``decision="HOLD"``, ``block_posting=True``.
        - ``issued_before_notice`` -> preserved verbatim (``issued_before_notice=True``),
          ``decision="ALLOW_WITH_DOSSIER"``, ``block_posting=False``, attaching the
          explanatory dossier checklist and ``earliest_subsequent_adverse_notice_date``.
        - ``no_notice_recorded_verify_directly`` -> ``decision="ALLOW"``,
          ``block_posting=False``.
        """
        raw_vat = move.get("partner_vat")
        if raw_vat is None and isinstance(move.get("partner"), Mapping):
            raw_vat = move["partner"].get("vat")
        if raw_vat is None:
            raw_vat = move.get("vat")

        raw_date = move.get("invoice_date")

        try:
            tax_code = normalize_vn_tax_code(raw_vat)
        except InvalidTaxCodeError as exc:
            return self._build_hold_decision(
                tax_code="",
                invoice_date=str(raw_date or ""),
                temporal_verdict="seller_status_unverified",
                risk_level="UNVERIFIED",
                reason=str(exc),
                error=str(exc),
            )

        try:
            parsed_date = _parse_iso_date(raw_date, field_name="invoice_date")
            invoice_date_str = parsed_date.isoformat()
        except ValueError as exc:
            return self._build_hold_decision(
                tax_code=tax_code,
                invoice_date=str(raw_date or ""),
                temporal_verdict="seller_status_unverified",
                risk_level="UNVERIFIED",
                reason=str(exc),
                error=str(exc),
            )

        req_body: dict[str, Any] = {
            "tax_code": tax_code,
            "invoice_date": invoice_date_str,
        }

        amount = move.get("invoice_amount_vnd")
        if amount is None:
            amount = move.get("amount_total_vnd")
        if amount is not None:
            if isinstance(amount, bool):
                return self._build_hold_decision(
                    tax_code=tax_code,
                    invoice_date=invoice_date_str,
                    temporal_verdict="seller_status_unverified",
                    risk_level="UNVERIFIED",
                    reason="invoice_amount_vnd must be a finite non-negative number.",
                    error="invalid_invoice_amount_vnd",
                )
            try:
                amount_val = float(amount)
            except (TypeError, ValueError):
                return self._build_hold_decision(
                    tax_code=tax_code,
                    invoice_date=invoice_date_str,
                    temporal_verdict="seller_status_unverified",
                    risk_level="UNVERIFIED",
                    reason="invoice_amount_vnd must be a finite non-negative number.",
                    error="invalid_invoice_amount_vnd",
                )
            if not math.isfinite(amount_val) or amount_val < 0:
                return self._build_hold_decision(
                    tax_code=tax_code,
                    invoice_date=invoice_date_str,
                    temporal_verdict="seller_status_unverified",
                    risk_level="UNVERIFIED",
                    reason="invoice_amount_vnd must be a finite non-negative number.",
                    error="invalid_invoice_amount_vnd",
                )
            req_body["invoice_amount_vnd"] = amount_val

        same_day_total = move.get("same_day_total_vnd")
        if same_day_total is not None:
            if isinstance(same_day_total, bool):
                return self._build_hold_decision(
                    tax_code=tax_code,
                    invoice_date=invoice_date_str,
                    temporal_verdict="seller_status_unverified",
                    risk_level="UNVERIFIED",
                    reason="same_day_total_vnd must be a finite non-negative number.",
                    error="invalid_same_day_total_vnd",
                )
            try:
                same_day_val = float(same_day_total)
            except (TypeError, ValueError):
                return self._build_hold_decision(
                    tax_code=tax_code,
                    invoice_date=invoice_date_str,
                    temporal_verdict="seller_status_unverified",
                    risk_level="UNVERIFIED",
                    reason="same_day_total_vnd must be a finite non-negative number.",
                    error="invalid_same_day_total_vnd",
                )
            if not math.isfinite(same_day_val) or same_day_val < 0:
                return self._build_hold_decision(
                    tax_code=tax_code,
                    invoice_date=invoice_date_str,
                    temporal_verdict="seller_status_unverified",
                    risk_level="UNVERIFIED",
                    reason="same_day_total_vnd must be a finite non-negative number.",
                    error="invalid_same_day_total_vnd",
                )
            req_body["same_day_total_vnd"] = same_day_val

        invoice_type = move.get("invoice_type")
        if invoice_type is not None:
            if not isinstance(invoice_type, str) or invoice_type not in _VALID_INVOICE_TYPES:
                return self._build_hold_decision(
                    tax_code=tax_code,
                    invoice_date=invoice_date_str,
                    temporal_verdict="seller_status_unverified",
                    risk_level="UNVERIFIED",
                    reason=(
                        "invoice_type must be one of "
                        "vat_einvoice, sales_einvoice, pos_cash_register."
                    ),
                    error="invalid_invoice_type",
                )
            req_body["invoice_type"] = invoice_type

        try:
            data = self._request_json("POST", "/risk/invoice-check", json_body=req_body)
        except (DosLawApiError, SsrfGuardError) as exc:
            err_msg = redact_text(str(exc))
            return self._build_hold_decision(
                tax_code=tax_code,
                invoice_date=invoice_date_str,
                temporal_verdict="seller_status_unverified",
                risk_level="UNVERIFIED",
                reason=f"Fail-closed HOLD because DOS Legal invoice-check failed: {err_msg}",
                error=err_msg,
            )

        temporal_verdict = str(data.get("temporal_verdict") or "")
        regime = (
            data.get("applicable_regime")
            if isinstance(data.get("applicable_regime"), dict)
            else None
        )
        regime_label = (
            str(regime["regime_label"])
            if regime and isinstance(regime.get("regime_label"), str)
            else None
        )
        gate4_approved = (
            bool(regime["gate4_approved"])
            if regime and isinstance(regime.get("gate4_approved"), bool)
            else None
        )
        raw_threshold = regime.get("cashless_threshold_vnd") if regime else None
        cashless_threshold_vnd = (
            float(raw_threshold)
            if isinstance(raw_threshold, (int, float))
            and not isinstance(raw_threshold, bool)
            and math.isfinite(float(raw_threshold))
            else None
        )
        cashless_proof_required = (
            str(regime["cashless_proof_required"])
            if regime and isinstance(regime.get("cashless_proof_required"), str)
            else None
        )
        earliest_subsequent = (
            str(data["earliest_subsequent_adverse_notice_date"])
            if isinstance(data.get("earliest_subsequent_adverse_notice_date"), str)
            else None
        )
        triggering_notices = [
            item
            for item in (data.get("triggering_notices") or [])
            if isinstance(item, dict)
        ]
        statutory_citations = [
            item
            for item in (data.get("statutory_citations") or [])
            if isinstance(item, dict)
        ]
        checklist = [
            item
            for item in (data.get("explanatory_dossier_checklist") or [])
            if isinstance(item, dict)
        ]
        warnings = [
            str(w) for w in (data.get("warnings") or []) if isinstance(w, str)
        ]

        # Fail-closed on unapproved Gate 4 rule regime
        if gate4_approved is False:
            return self._build_hold_decision(
                tax_code=tax_code,
                invoice_date=invoice_date_str,
                temporal_verdict=temporal_verdict or "verification_required_unapproved_rule",
                risk_level="UNVERIFIED",
                reason="Applicable statutory cashless-payment rule is not Gate-4 approved.",
                regime_label=regime_label,
                gate4_approved=gate4_approved,
                cashless_threshold_vnd=cashless_threshold_vnd,
                cashless_proof_required=cashless_proof_required,
                earliest_subsequent_adverse_notice_date=earliest_subsequent,
                triggering_notices=triggering_notices,
                statutory_citations=statutory_citations,
                explanatory_dossier_checklist=checklist,
                warnings=warnings,
                raw_response=data,
            )

        if temporal_verdict == "issued_during_adverse_notice_window":
            return self._build_hold_decision(
                tax_code=tax_code,
                invoice_date=invoice_date_str,
                temporal_verdict=temporal_verdict,
                risk_level="CRITICAL",
                reason="Invoice date falls within an active adverse tax notice window.",
                regime_label=regime_label,
                gate4_approved=gate4_approved,
                cashless_threshold_vnd=cashless_threshold_vnd,
                cashless_proof_required=cashless_proof_required,
                earliest_subsequent_adverse_notice_date=earliest_subsequent,
                triggering_notices=triggering_notices,
                statutory_citations=statutory_citations,
                explanatory_dossier_checklist=checklist,
                warnings=warnings,
                raw_response=data,
            )

        if temporal_verdict == "seller_status_abnormal_date_unknown":
            return self._build_hold_decision(
                tax_code=tax_code,
                invoice_date=invoice_date_str,
                temporal_verdict=temporal_verdict,
                risk_level="HIGH",
                reason="Seller has abnormal tax status and effective date could not be established.",
                regime_label=regime_label,
                gate4_approved=gate4_approved,
                cashless_threshold_vnd=cashless_threshold_vnd,
                cashless_proof_required=cashless_proof_required,
                earliest_subsequent_adverse_notice_date=earliest_subsequent,
                triggering_notices=triggering_notices,
                statutory_citations=statutory_citations,
                explanatory_dossier_checklist=checklist,
                warnings=warnings,
                raw_response=data,
            )

        if temporal_verdict in (
            "seller_status_unverified",
            "seller_not_found",
            "verification_required_unapproved_rule",
        ):
            return self._build_hold_decision(
                tax_code=tax_code,
                invoice_date=invoice_date_str,
                temporal_verdict=temporal_verdict,
                risk_level="UNVERIFIED",
                reason=f"Fail-closed HOLD for temporal verdict '{temporal_verdict}'.",
                regime_label=regime_label,
                gate4_approved=gate4_approved,
                cashless_threshold_vnd=cashless_threshold_vnd,
                cashless_proof_required=cashless_proof_required,
                earliest_subsequent_adverse_notice_date=earliest_subsequent,
                triggering_notices=triggering_notices,
                statutory_citations=statutory_citations,
                explanatory_dossier_checklist=checklist,
                warnings=warnings,
                raw_response=data,
            )

        if temporal_verdict == "issued_before_notice":
            title = f"[DOS Legal] Vendor Bill Gate: ALLOW_WITH_DOSSIER ({tax_code})"
            lines = [
                "Decision: ALLOW_WITH_DOSSIER (issued_before_notice preserved; posting allowed with dossier)",
                f"Invoice date: {invoice_date_str}",
                f"Earliest subsequent adverse notice: {earliest_subsequent or 'N/A'}",
            ]
            if regime_label:
                lines.append(f"Applicable regime: {regime_label}")
            if cashless_threshold_vnd is not None:
                lines.append(
                    f"Cashless threshold: {int(cashless_threshold_vnd):,} VND "
                    f"(proof: {cashless_proof_required or 'unknown'})"
                )
            if checklist:
                lines.append(
                    "Explanatory dossier items: "
                    + ", ".join(
                        str(item.get("item_code") or item.get("title_vi") or "item")
                        for item in checklist[:5]
                    )
                )
            if warnings:
                lines.append(f"Warnings: {'; '.join(warnings[:3])}")

            return InvoiceGateDecision(
                decision="ALLOW_WITH_DOSSIER",
                block_posting=False,
                risk_level="MEDIUM",
                tax_code=tax_code,
                invoice_date=invoice_date_str,
                temporal_verdict=temporal_verdict,
                issued_before_notice=True,
                reason=(
                    "Invoice was issued before the seller's subsequent adverse tax notice; "
                    "retain explanatory dossier and cashless payment proof."
                ),
                regime_label=regime_label,
                gate4_approved=gate4_approved,
                cashless_threshold_vnd=cashless_threshold_vnd,
                cashless_proof_required=cashless_proof_required,
                earliest_subsequent_adverse_notice_date=earliest_subsequent,
                triggering_notices=triggering_notices,
                statutory_citations=statutory_citations,
                explanatory_dossier_checklist=checklist,
                warnings=warnings,
                chatter_markdown="\n".join([f"**{title}**", *[f"- {ln}" for ln in lines]]),
                chatter_html=_format_chatter_html_from_lines(title, lines),
                raw_response=data,
                error=None,
            )

        if temporal_verdict == "no_notice_recorded_verify_directly":
            title = f"[DOS Legal] Vendor Bill Gate: ALLOW ({tax_code})"
            lines = [
                "Decision: ALLOW (no adverse notice recorded at invoice_date; verify directly on GDT portal)",
                f"Invoice date: {invoice_date_str}",
            ]
            if regime_label:
                lines.append(f"Applicable regime: {regime_label}")
            if cashless_threshold_vnd is not None:
                lines.append(
                    f"Cashless threshold: {int(cashless_threshold_vnd):,} VND "
                    f"(proof: {cashless_proof_required or 'unknown'})"
                )
            return InvoiceGateDecision(
                decision="ALLOW",
                block_posting=False,
                risk_level="LOW",
                tax_code=tax_code,
                invoice_date=invoice_date_str,
                temporal_verdict=temporal_verdict,
                issued_before_notice=False,
                reason="No adverse notice recorded for seller on invoice_date.",
                regime_label=regime_label,
                gate4_approved=gate4_approved,
                cashless_threshold_vnd=cashless_threshold_vnd,
                cashless_proof_required=cashless_proof_required,
                earliest_subsequent_adverse_notice_date=earliest_subsequent,
                triggering_notices=triggering_notices,
                statutory_citations=statutory_citations,
                explanatory_dossier_checklist=checklist,
                warnings=warnings,
                chatter_markdown="\n".join([f"**{title}**", *[f"- {ln}" for ln in lines]]),
                chatter_html=_format_chatter_html_from_lines(title, lines),
                raw_response=data,
                error=None,
            )

        # Unknown / missing verdict -> fail closed
        return self._build_hold_decision(
            tax_code=tax_code,
            invoice_date=invoice_date_str,
            temporal_verdict=temporal_verdict or "unknown",
            risk_level="UNVERIFIED",
            reason=f"Fail-closed HOLD on unrecognized temporal_verdict '{temporal_verdict}'.",
            regime_label=regime_label,
            gate4_approved=gate4_approved,
            cashless_threshold_vnd=cashless_threshold_vnd,
            cashless_proof_required=cashless_proof_required,
            earliest_subsequent_adverse_notice_date=earliest_subsequent,
            triggering_notices=triggering_notices,
            statutory_citations=statutory_citations,
            explanatory_dossier_checklist=checklist,
            warnings=warnings,
            raw_response=data,
        )

    # ------------------------------------------------------------------
    # 3. Legal Watch Enrichment -> /compliance/impact & /case-law
    # ------------------------------------------------------------------

    def assess_compliance_impact(
        self,
        *,
        date_a: str,
        date_b: str,
        doc_uri: str | None = None,
        node_uri: str | None = None,
        entity_profile: Mapping[str, Any] | None = None,
        entity_profile_id: str | None = None,
        project_id: str | None = None,
        domains: Sequence[str] | None = None,
    ) -> dict[str, Any]:
        """Call ``POST /v1/law/compliance/impact`` with canonical request schema."""
        parsed_a = _parse_iso_date(date_a, field_name="date_a")
        parsed_b = _parse_iso_date(date_b, field_name="date_b")
        if parsed_a > parsed_b:
            raise ValueError("date_a must be <= date_b.")
        if not doc_uri and not node_uri:
            raise ValueError("Either doc_uri or node_uri is required.")
        if not (entity_profile or entity_profile_id or project_id):
            raise ValueError(
                "At least one of entity_profile, entity_profile_id, or project_id is required."
            )

        body: dict[str, Any] = {
            "date_a": parsed_a.isoformat(),
            "date_b": parsed_b.isoformat(),
        }
        if node_uri:
            body["node_uri"] = node_uri
        elif doc_uri:
            body["doc_uri"] = doc_uri

        if entity_profile is not None:
            body["entity_profile"] = dict(entity_profile)
        if entity_profile_id is not None:
            body["entity_profile_id"] = entity_profile_id
        if project_id is not None:
            body["project_id"] = project_id
        if domains:
            body["domains"] = [str(d) for d in domains if str(d).strip()]

        return self._request_json("POST", "/compliance/impact", json_body=body)

    def search_case_law(
        self,
        *,
        doc_uri: str | None = None,
        q: str | None = None,
        domain: str | None = None,
        status: str | None = None,
        year: int | None = None,
        page: int = 1,
        limit: int = 5,
    ) -> list[dict[str, Any]]:
        """Call ``GET /v1/law/case-law`` and filter to verified ``anle.toaan.gov.vn`` precedents."""
        params: dict[str, Any] = {
            "page": max(1, int(page)),
            "limit": max(1, min(50, int(limit))),
        }
        if doc_uri:
            params["doc_uri"] = doc_uri
        if q:
            params["q"] = q
        if domain:
            params["domain"] = domain
        if status:
            params["status"] = status
        if year is not None:
            params["year"] = int(year)

        data = self._request_json("GET", "/case-law", query_params=params)
        raw_items = data.get("items") if isinstance(data.get("items"), list) else []

        verified: list[dict[str, Any]] = []
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            source_url = item.get("source_url")
            item_status = str(item.get("status") or "").strip().lower()
            if not _is_valid_anle_url(source_url):
                continue
            if item_status not in _VALID_CASE_LAW_STATUSES:
                continue
            verified.append(
                {
                    "slug": str(item.get("slug") or ""),
                    "precedent_number": str(item.get("precedent_number") or ""),
                    "title": str(item.get("title") or ""),
                    "status": item_status,
                    "domain_slug": str(item.get("domain_slug") or ""),
                    "source_url": source_url,
                }
            )
        return verified

    def browse_catalog(
        self,
        *,
        q: str | None = None,
        domain: str | None = None,
        doc_type: str | None = None,
        status: str | None = None,
        year: int | None = None,
        page: int = 1,
        limit: int = 20,
    ) -> dict[str, Any]:
        """Browse the DOS Legal Core catalog via ``GET /v1/law/catalog``.

        - Trims ``q``, omits whitespace-only ``q``, and raises ``ValueError`` BEFORE
          issuing any HTTP request if trimmed ``q`` exceeds ``CATALOG_QUERY_MAX_LENGTH`` (160).
        - Propagates ``degraded``, ``degraded_warning``, ``cache_control`` (``"no-store"``
          when degraded), VBHN editorial reference flags, and XSS-safe ``chatter_html``.
        """
        params: dict[str, Any] = {}
        normalized_q: str | None = None

        if q is not None:
            if not isinstance(q, str):
                raise ValueError(
                    f"Catalog query q must be a string of at most {CATALOG_QUERY_MAX_LENGTH} characters."
                )
            trimmed_q = q.strip()
            if len(trimmed_q) > CATALOG_QUERY_MAX_LENGTH:
                raise ValueError(
                    f"Catalog query q must be at most {CATALOG_QUERY_MAX_LENGTH} characters after trimming."
                )
            if trimmed_q:
                normalized_q = trimmed_q
                params["q"] = trimmed_q

        for key, raw_val in (("domain", domain), ("doc_type", doc_type), ("status", status)):
            if raw_val is not None:
                if not isinstance(raw_val, str):
                    raise ValueError(f"{key} must be a string.")
                trimmed_val = raw_val.strip()
                if trimmed_val:
                    params[key] = trimmed_val

        if year is not None:
            if isinstance(year, bool) or not isinstance(year, int) or year < 1945 or year > 2100:
                raise ValueError("year must be an integer between 1945 and 2100.")
            params["year"] = year

        if isinstance(page, bool) or not isinstance(page, int) or page < 1 or page > 10_000:
            raise ValueError("page must be an integer between 1 and 10000.")
        if isinstance(limit, bool) or not isinstance(limit, int) or limit < 1 or limit > 100:
            raise ValueError("limit must be an integer between 1 and 100.")
        params["page"] = page
        params["limit"] = limit

        data = self._request_json("GET", "/catalog", query_params=params)
        items = _annotate_catalog_items(data.get("items"))
        degraded = data.get("degraded") is True
        degraded_warning = CATALOG_DEGRADED_WARNING if degraded else None
        cache_control = "no-store" if degraded else None

        result: dict[str, Any] = {
            **data,
            "items": items,
            "has_vbhn_references": any(item["is_vbhn"] for item in items),
            "degraded": degraded,
            "degraded_warning": degraded_warning,
            "cache_control": cache_control,
        }
        result["chatter_html"] = format_catalog_chatter_html(result, query=normalized_q)
        return result

    def search_hs_codes(
        self,
        *,
        q: str | None = None,
        chapter: str | None = None,
        level: int | None = None,
        regime: str | None = None,
        as_of: str | date | None = None,
        page: int = 1,
        limit: int = 20,
    ) -> dict[str, Any]:
        """Search Vietnam HS codes & tariff summary via ``GET /v1/law/hs-codes``.

        Validates ``q`` (1..200 chars), ``chapter`` (2 digits), ``level`` (2/4/6/8),
        ``regime`` (21 canonical regimes), ``as_of`` (YYYY-MM-DD), ``page`` (1..200),
        and ``limit`` (1..50) BEFORE issuing any HTTP request.
        """
        params: dict[str, Any] = {}

        if q is not None:
            if not isinstance(q, str):
                raise ValueError(f"q must be a string of at most {HS_QUERY_MAX_LENGTH} characters.")
            if any(ord(ch) < 32 or ord(ch) == 127 for ch in q):
                raise ValueError("q must not contain ASCII control characters.")
            trimmed_q = q.strip()
            if len(trimmed_q) > HS_QUERY_MAX_LENGTH:
                raise ValueError(
                    f"q must be at most {HS_QUERY_MAX_LENGTH} characters after trimming."
                )
            if trimmed_q:
                params["q"] = trimmed_q

        if chapter is not None:
            if not isinstance(chapter, str) or any(ord(ch) < 32 or ord(ch) == 127 for ch in chapter):
                raise ValueError("chapter must be a 2-digit ASCII HS chapter (00..99).")
            trimmed_ch = chapter.strip()
            if not _HS_CHAPTER_RE.match(trimmed_ch):
                raise ValueError("chapter must be a 2-digit ASCII HS chapter (00..99).")
            params["chapter"] = trimmed_ch

        if level is not None:
            if isinstance(level, bool) or not isinstance(level, int) or level not in _HS_CODE_LEVEL_SET:
                raise ValueError(f"level must be one of {HS_CODE_LEVELS}.")
            params["level"] = level

        if regime is not None:
            params["regime"] = validate_hs_regime(regime)

        if as_of is not None:
            params["as_of"] = _parse_iso_date(as_of, field_name="as_of").isoformat()

        if isinstance(page, bool) or not isinstance(page, int) or page < 1 or page > 200:
            raise ValueError("page must be an integer between 1 and 200.")
        if isinstance(limit, bool) or not isinstance(limit, int) or limit < 1 or limit > 50:
            raise ValueError("limit must be an integer between 1 and 50.")
        params["page"] = page
        params["limit"] = limit

        data = self._request_json("GET", "/hs-codes", query_params=params)
        return {
            **data,
            "disclaimer": dict(HS_NON_ADVICE_DISCLAIMER),
        }

    def get_hs_code_detail(
        self,
        code: str,
        *,
        regime: str | None = None,
        as_of: str | date | None = None,
    ) -> dict[str, Any]:
        """Fetch HS code detail & MFN/FTA/VAT/SCT tariff rates via ``GET /v1/law/hs-codes/{code}``."""
        normalized_code = normalize_hs_code(code)
        params: dict[str, Any] = {}
        if regime is not None:
            params["regime"] = validate_hs_regime(regime)
        if as_of is not None:
            params["as_of"] = _parse_iso_date(as_of, field_name="as_of").isoformat()

        encoded_code = urllib.parse.quote(normalized_code, safe="")
        data = self._request_json(
            "GET",
            f"/hs-codes/{encoded_code}",
            query_params=params or None,
        )
        return {
            **data,
            "disclaimer": dict(HS_NON_ADVICE_DISCLAIMER),
        }

    def calculate_hs_tariff(
        self,
        *,
        hs_code: str,
        cif_value: float | int,
        currency: str | None = None,
        exchange_rate_vnd: float | int | None = None,
        regime: str | None = None,
        vat_rate_pct: float | int | None = None,
        sct_rate_pct: float | int | None = None,
        as_of: str | date | None = None,
    ) -> dict[str, Any]:
        """Calculate Vietnam import duty, SCT, VAT & landed cost via ``POST /v1/law/hs-codes/calculate``.

        Enforces strict pre-HTTP validation of HS code, positive CIF value (<= 1e15),
        currency (VND|USD), required ``exchange_rate_vnd`` for USD, tariff regime,
        VAT/SCT rate bounds, and ISO ``as_of`` date. Attaches bilingual non-advice
        disclaimers and XSS-safe ``chatter_html``.
        """
        normalized_code = normalize_hs_code(hs_code)

        def _parse_bounded_float(
            raw: Any,
            *,
            name: str,
            min_val: float,
            max_val: float,
            exclusive_min: bool = False,
        ) -> float:
            if isinstance(raw, bool) or not isinstance(raw, (int, float)):
                raise ValueError(f"{name} must be a finite number.")
            try:
                val = float(raw)
            except OverflowError as exc:
                raise ValueError(f"{name} exceeds supported numeric range.") from exc
            if not math.isfinite(val):
                raise ValueError(f"{name} must be a finite number.")
            if (val <= min_val) if exclusive_min else (val < min_val):
                raise ValueError(f"{name} must be {'greater than' if exclusive_min else 'at least'} {min_val}.")
            if val > max_val:
                raise ValueError(f"{name} must be at most {max_val}.")
            return val

        cif_float = _parse_bounded_float(
            cif_value,
            name="cif_value",
            min_val=0.0,
            max_val=HS_MAX_CIF_VALUE,
            exclusive_min=True,
        )

        body: dict[str, Any] = {
            "hs_code": normalized_code,
            "cif_value": cif_float,
        }

        normalized_currency: str | None = None
        if currency is not None:
            if not isinstance(currency, str):
                raise ValueError(f"currency must be one of {HS_TARIFF_CURRENCIES}.")
            normalized_currency = currency.strip().upper()
            if normalized_currency not in _HS_CURRENCY_SET:
                raise ValueError(
                    f"Invalid currency '{currency}'. Expected one of {HS_TARIFF_CURRENCIES}."
                )
            body["currency"] = normalized_currency

        if exchange_rate_vnd is not None:
            body["exchange_rate_vnd"] = _parse_bounded_float(
                exchange_rate_vnd,
                name="exchange_rate_vnd",
                min_val=0.0,
                max_val=HS_MAX_EXCHANGE_RATE_VND,
                exclusive_min=True,
            )

        if normalized_currency == "USD" and exchange_rate_vnd is None:
            raise ValueError("exchange_rate_vnd is required when currency is 'USD'.")

        if regime is not None:
            body["regime"] = validate_hs_regime(regime)

        if vat_rate_pct is not None:
            body["vat_rate_pct"] = _parse_bounded_float(
                vat_rate_pct,
                name="vat_rate_pct",
                min_val=0.0,
                max_val=100.0,
            )

        if sct_rate_pct is not None:
            body["sct_rate_pct"] = _parse_bounded_float(
                sct_rate_pct,
                name="sct_rate_pct",
                min_val=0.0,
                max_val=500.0,
            )

        if as_of is not None:
            body["as_of"] = _parse_iso_date(as_of, field_name="as_of").isoformat()

        data = self._request_json("POST", "/hs-codes/calculate", json_body=body)
        result: dict[str, Any] = {
            **data,
            "disclaimer": dict(HS_NON_ADVICE_DISCLAIMER),
        }
        result["chatter_html"] = format_hs_duty_chatter_html(result)
        return result

    def search_procedures(
        self,
        *,
        q: str | None = None,
        level: str | None = None,
        agency_code: str | None = None,
        category: str | None = None,
        full_process: bool | None = None,
        page: int = 1,
        page_size: int = 20,
    ) -> dict[str, Any]:
        """Search Vietnam Administrative Procedures (TTHC) via ``GET /v1/law/procedures``.

        Validates ``q`` (1..200 chars), ``level`` (ministry/province/ward),
        ``agency_code`` (1..64 chars), ``category`` (1..200 chars), ``full_process`` (bool),
        ``page`` (1..1000), and ``page_size`` (1..50) BEFORE issuing any HTTP request.
        Strictly allowlists ``https://dichvucong.gov.vn/`` source URLs and attaches
        XSS-safe ``chatter_html`` plus bilingual EN/VI non-professional-advice disclaimers.
        """
        params: dict[str, Any] = {}
        normalized_q: str | None = None

        if q is not None:
            if not isinstance(q, str):
                raise ValueError(
                    f"q must be a string of at most {PROCEDURE_QUERY_MAX_LENGTH} characters."
                )
            if any(ord(ch) < 32 or ord(ch) == 127 for ch in q):
                raise ValueError("q must not contain ASCII control characters.")
            trimmed_q = q.strip()
            if len(trimmed_q) > PROCEDURE_QUERY_MAX_LENGTH:
                raise ValueError(
                    f"q must be at most {PROCEDURE_QUERY_MAX_LENGTH} characters after trimming."
                )
            if trimmed_q:
                params["q"] = trimmed_q
                normalized_q = trimmed_q

        if level is not None:
            params["level"] = validate_procedure_level(level)

        if agency_code is not None:
            if not isinstance(agency_code, str) or any(
                ord(ch) < 32 or ord(ch) == 127 for ch in agency_code
            ):
                raise ValueError(
                    f"agency_code must be a string of length 1..{PROCEDURE_AGENCY_CODE_MAX_LENGTH}."
                )
            trimmed_agency = agency_code.strip()
            if len(trimmed_agency) > PROCEDURE_AGENCY_CODE_MAX_LENGTH:
                raise ValueError(
                    f"agency_code must be at most {PROCEDURE_AGENCY_CODE_MAX_LENGTH} characters after trimming."
                )
            if trimmed_agency:
                params["agency_code"] = trimmed_agency

        if category is not None:
            if not isinstance(category, str) or any(
                ord(ch) < 32 or ord(ch) == 127 for ch in category
            ):
                raise ValueError(
                    f"category must be a string of length 1..{PROCEDURE_CATEGORY_MAX_LENGTH}."
                )
            trimmed_cat = category.strip()
            if len(trimmed_cat) > PROCEDURE_CATEGORY_MAX_LENGTH:
                raise ValueError(
                    f"category must be at most {PROCEDURE_CATEGORY_MAX_LENGTH} characters after trimming."
                )
            if trimmed_cat:
                params["category"] = trimmed_cat

        if full_process is not None:
            if not isinstance(full_process, bool):
                raise ValueError("full_process must be a boolean.")
            params["full_process"] = "true" if full_process else "false"

        if isinstance(page, bool) or not isinstance(page, int) or page < 1 or page > 1000:
            raise ValueError("page must be an integer between 1 and 1000.")
        if (
            isinstance(page_size, bool)
            or not isinstance(page_size, int)
            or page_size < 1
            or page_size > 50
        ):
            raise ValueError("page_size must be an integer between 1 and 50.")
        params["page"] = page
        params["page_size"] = page_size

        data = self._request_json("GET", "/procedures", query_params=params)
        raw_items = data.get("items")
        sanitized_items: list[dict[str, Any]] = []
        if isinstance(raw_items, Sequence) and not isinstance(raw_items, (str, bytes)):
            for item in raw_items:
                if not isinstance(item, Mapping):
                    continue
                safe_url = sanitize_dvcqg_source_url(item.get("source_url"))
                sanitized_items.append(
                    {
                        **item,
                        "source_url": safe_url,
                        "source_url_verified": safe_url is not None,
                    }
                )

        result: dict[str, Any] = {
            **data,
            "items": sanitized_items,
            "has_any_drift_alert": any(bool(i.get("has_drift_alert")) for i in sanitized_items),
            "disclaimer": dict(PROCEDURE_NON_ADVICE_DISCLAIMER),
        }
        result["chatter_html"] = format_procedure_search_chatter_html(
            result, query=normalized_q
        )
        return result

    def get_procedure_detail(
        self,
        code_or_slug: str,
        *,
        as_of_date: str | date | None = None,
    ) -> dict[str, Any]:
        """Fetch full Administrative Procedure (TTHC) detail & legal-basis drift alerts.

        Calls ``GET /v1/law/procedures/{codeOrSlug}`` after validating
        ``ProcedureCodeOrSlug`` and optional ``as_of_date`` (YYYY-MM-DD). Enforces
        the ``https://dichvucong.gov.vn/`` allowlist, extracts structured
        ``drift_alerts``, renders XSS-safe ``chatter_html``, and attaches bilingual
        EN/VI non-professional-advice disclaimers.
        """
        normalized_code = validate_procedure_code_or_slug(code_or_slug)
        params: dict[str, Any] = {}
        if as_of_date is not None:
            params["as_of_date"] = _parse_iso_date(
                as_of_date, field_name="as_of_date"
            ).isoformat()

        encoded_code = urllib.parse.quote(normalized_code, safe="")
        data = self._request_json(
            "GET",
            f"/procedures/{encoded_code}",
            query_params=params or None,
        )
        safe_url = sanitize_dvcqg_source_url(data.get("source_url"))
        drift_alerts = extract_procedure_drift_alerts(data)
        has_drift = bool(data.get("has_drift_alert")) or len(drift_alerts) > 0
        unlinked_count = count_unlinked_legal_bases(data)
        result: dict[str, Any] = {
            **data,
            "source_url": safe_url,
            "source_url_verified": safe_url is not None,
            "has_drift_alert": has_drift,
            "drift_alert_count": len(drift_alerts),
            "drift_alerts": drift_alerts,
            "unlinked_legal_basis_count": unlinked_count,
            "human_review_required": has_drift or unlinked_count > 0,
            "disclaimer": dict(PROCEDURE_NON_ADVICE_DISCLAIMER),
        }
        result["chatter_html"] = format_procedure_detail_chatter_html(result)
        return result

    def enrich_webhook_for_chatter(
        self,
        event: VerifiedWebhookEvent,
        *,
        entity_profile: Mapping[str, Any] | None = None,
        entity_profile_id: str | None = None,
        project_id: str | None = None,
        date_a: str | None = None,
        date_b: str | None = None,
        case_law_limit: int = 5,
    ) -> OdooChatterComplianceNote:
        """Enrich a verified Legal Watch webhook into an Odoo Chatter compliance note.

        - For legal events, calls ``POST /v1/law/compliance/impact`` (separating
          operative amending statutes from editorial VBHN consolidated texts) and
          ``GET /v1/law/case-law`` (preserving ``https://anle.toaan.gov.vn/`` URLs and
          precedent ``status``).
        - For business risk events, formats vendor MST/CCCD status & provenance alerts
          for ``res.partner`` / ``account.move`` Chatter review.
        """
        payload = event.payload
        enrichment_warnings: list[str] = []

        if event.event_type in BUSINESS_RISK_WEBHOOK_EVENT_TYPES:
            tax_code = str(payload.get("tax_code") or "")
            tax_status = str(payload.get("tax_status_code") or "unknown")
            prev_status = payload.get("previous_tax_status_code")
            summary = str(payload.get("summary") or "")
            provenance = (
                payload.get("provenance")
                if isinstance(payload.get("provenance"), dict)
                else None
            )

            subject = f"[DOS Legal Watch] {event.event_type} ({tax_code})"
            lines = [
                f"Event: {event.event_type}",
                f"Delivery ID: {event.delivery_id}",
                f"Vendor tax code: {tax_code}",
                f"Taxpayer status code: {tax_status}",
            ]
            if prev_status is not None:
                lines.append(f"Previous status code: {prev_status}")
            if summary:
                lines.append(f"Summary: {summary}")
            if provenance:
                lines.append(
                    f"Evidence notice: {provenance.get('notice_type', 'unknown')} "
                    f"#{provenance.get('notice_number', 'N/A')} "
                    f"({provenance.get('issuing_authority', 'N/A')}, "
                    f"date: {provenance.get('notice_date', 'N/A')})"
                )
                if provenance.get("source_url"):
                    lines.append(f"Official source: {provenance['source_url']}")
            lines.append("Human review required: True")

            return OdooChatterComplianceNote(
                delivery_id=event.delivery_id,
                event_type=event.event_type,
                target_model="res.partner",
                subject=subject,
                body_markdown="\n".join([f"**{subject}**", *[f"- {ln}" for ln in lines]]),
                body_html=_format_chatter_html_from_lines(subject, lines),
                human_review_required=True,
                enrichment_warnings=enrichment_warnings,
            )

        # Legal Watch events
        doc_uri = payload.get("doc_uri") if isinstance(payload.get("doc_uri"), str) else None
        node_uri = payload.get("node_uri") if isinstance(payload.get("node_uri"), str) else None
        doc_number = (
            payload.get("doc_number") if isinstance(payload.get("doc_number"), str) else None
        )
        domains = (
            [str(d) for d in payload.get("domains", []) if isinstance(d, str)]
            if isinstance(payload.get("domains"), list)
            else []
        )

        # Derive and strictly validate point-in-time comparison dates
        today_date = datetime.now(timezone.utc).date()
        candidate_b: Any = date_b
        if not candidate_b:
            eff = payload.get("effective_from")
            occ = payload.get("occurred_at")
            if isinstance(eff, str) and eff.strip():
                candidate_b = eff.strip()
            elif isinstance(occ, str) and len(occ) >= 10:
                candidate_b = occ[:10]
            else:
                candidate_b = today_date

        try:
            parsed_b = _parse_iso_date(candidate_b, field_name="date_b")
        except ValueError as exc:
            enrichment_warnings.append(
                f"Invalid comparison date_b ({redact_text(str(exc))}); defaulted to UTC today."
            )
            parsed_b = today_date
        resolved_date_b = parsed_b.isoformat()

        if date_a:
            try:
                parsed_a = _parse_iso_date(date_a, field_name="date_a")
            except ValueError as exc:
                enrichment_warnings.append(
                    f"Invalid comparison date_a ({redact_text(str(exc))}); defaulted to date_b - 1 day."
                )
                parsed_a = parsed_b - timedelta(days=1)
        else:
            parsed_a = parsed_b - timedelta(days=1)
        resolved_date_a = parsed_a.isoformat()

        impact_level: str | None = None
        operative_amending_acts: list[dict[str, Any]] = []
        vbhn_consolidated_source: dict[str, Any] | None = None
        action_items: list[str] = []
        affected_rule_codes: list[str] = []
        human_review_required = True

        if (doc_uri or node_uri) and (entity_profile or entity_profile_id or project_id):
            try:
                impact = self.assess_compliance_impact(
                    date_a=resolved_date_a,
                    date_b=resolved_date_b,
                    doc_uri=doc_uri,
                    node_uri=node_uri,
                    entity_profile=entity_profile,
                    entity_profile_id=entity_profile_id,
                    project_id=project_id,
                    domains=domains or None,
                )
                impact_level = (
                    str(impact["impact_level"])
                    if isinstance(impact.get("impact_level"), str)
                    else None
                )
                # Always preserve human_review_required=True per compliance/impact contract
                human_review_required = True
                action_items = [
                    str(a) for a in (impact.get("action_items") or []) if isinstance(a, str)
                ]
                affected_rule_codes = [
                    str(c)
                    for c in (impact.get("affected_rule_codes") or [])
                    if isinstance(c, str)
                ]

                diff_summary = (
                    impact.get("diff_summary")
                    if isinstance(impact.get("diff_summary"), dict)
                    else {}
                )
                # Operative amending statutes (strictly separated from VBHN)
                raw_acts = diff_summary.get("operative_amending_acts")
                if isinstance(raw_acts, list) and raw_acts:
                    operative_amending_acts = [
                        {
                            "doc_uri": str(act.get("doc_uri") or ""),
                            "doc_number": act.get("doc_number"),
                            "effective_date": act.get("effective_date"),
                            "relation_type": str(act.get("relation_type") or ""),
                        }
                        for act in raw_acts
                        if isinstance(act, dict)
                    ]
                elif diff_summary.get("amending_doc_number") or diff_summary.get("amending_doc_uri"):
                    operative_amending_acts = [
                        {
                            "doc_uri": str(diff_summary.get("amending_doc_uri") or ""),
                            "doc_number": diff_summary.get("amending_doc_number"),
                            "effective_date": diff_summary.get("amendment_effective_date"),
                            "relation_type": "amends",
                        }
                    ]

                # Editorial VBHN (Văn bản hợp nhất) consolidated text — non-operative
                if diff_summary.get("consolidated_source_doc_number") or diff_summary.get(
                    "consolidated_source_doc_uri"
                ):
                    vbhn_consolidated_source = {
                        "doc_number": diff_summary.get("consolidated_source_doc_number"),
                        "doc_uri": diff_summary.get("consolidated_source_doc_uri"),
                        "effective_date": diff_summary.get(
                            "consolidated_source_effective_date"
                        ),
                        "editorial_only": True,
                    }
            except (DosLawApiError, SsrfGuardError, ValueError) as exc:
                enrichment_warnings.append(
                    f"compliance/impact enrichment unavailable: {redact_text(str(exc))}"
                )

        case_law_precedents: list[dict[str, Any]] = []
        if doc_uri or doc_number:
            try:
                case_law_precedents = self.search_case_law(
                    doc_uri=doc_uri,
                    q=None if doc_uri else doc_number,
                    limit=case_law_limit,
                )
            except (DosLawApiError, SsrfGuardError) as exc:
                enrichment_warnings.append(
                    f"case-law enrichment unavailable: {redact_text(str(exc))}"
                )

        target_label = doc_number or doc_uri or node_uri or "Legal Update"
        subject = f"[DOS Legal Watch] {event.event_type}: {target_label}"
        lines = [
            f"Event: {event.event_type}",
            f"Delivery ID: {event.delivery_id}",
            f"Document: {target_label}",
            f"Comparison window: {resolved_date_a} -> {resolved_date_b}",
        ]
        if impact_level:
            lines.append(f"Regulatory impact level: {impact_level}")
        if affected_rule_codes:
            lines.append(f"Affected rule codes: {', '.join(affected_rule_codes[:5])}")
        if operative_amending_acts:
            acts_desc = "; ".join(
                f"{act.get('doc_number') or act.get('doc_uri')} "
                f"(effective {act.get('effective_date') or 'N/A'})"
                for act in operative_amending_acts
            )
            lines.append(f"Operative amending statutes: {acts_desc}")
        if vbhn_consolidated_source:
            lines.append(
                "Consolidated text (VBHN — editorial reference only, non-operative): "
                f"{vbhn_consolidated_source.get('doc_number') or vbhn_consolidated_source.get('doc_uri')} "
                f"(date {vbhn_consolidated_source.get('effective_date') or 'N/A'})"
            )
        if action_items:
            lines.append(f"Action items: {'; '.join(action_items[:3])}")
        if case_law_precedents:
            for prec in case_law_precedents:
                status_tag = prec["status"].upper()
                if prec["status"] != "active":
                    status_tag = f"{status_tag} - DO NOT RELY AS ACTIVE PRECEDENT"
                lines.append(
                    f"Án lệ TANDTC {prec['precedent_number']} [{status_tag}]: "
                    f"{prec['title']} ({prec['source_url']})"
                )
        if enrichment_warnings:
            lines.append(f"Enrichment warnings: {'; '.join(enrichment_warnings)}")
        lines.append(f"Human review required: {human_review_required}")

        return OdooChatterComplianceNote(
            delivery_id=event.delivery_id,
            event_type=event.event_type,
            target_model="account.move",
            subject=subject,
            body_markdown="\n".join([f"**{subject}**", *[f"- {ln}" for ln in lines]]),
            body_html=_format_chatter_html_from_lines(subject, lines),
            human_review_required=human_review_required,
            impact_level=impact_level,
            operative_amending_acts=operative_amending_acts,
            vbhn_consolidated_source=vbhn_consolidated_source,
            case_law_precedents=case_law_precedents,
            enrichment_warnings=enrichment_warnings,
        )
