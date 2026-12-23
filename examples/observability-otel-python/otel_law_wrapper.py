"""Zero-dependency OpenTelemetry (OTLP/HTTP JSON + W3C Trace Context) starter for dos-law.

Requires Python 3.11+ standard library only (no third-party packages).
Supports:
- W3C ``traceparent`` (``00-<32hex>-<16hex>-01``) generation & propagation on
  canonical ``https://api.dos.ai/v1/law`` REST and ``https://api.dos.ai/mcp/law`` MCP calls.
- Standard ``dos.law.*`` semantic span attributes with strict secret & taxpayer PII redaction.
- Thread-safe metrics aggregation (calls, errors, p50/p95 latency,
  ``insufficient_evidence``, ``risk_hold``).
- Zero-dependency OTLP/HTTP JSON exporter (``POST /v1/traces`` and ``POST /v1/metrics``)
  with strict HTTPS/loopback SSRF guard and redirect blocking.
"""

from __future__ import annotations

from collections import deque, namedtuple
import ipaddress
import json
import math
import re
import secrets
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Callable, Mapping, Sequence

DEFAULT_REST_BASE_URL = "https://api.dos.ai/v1/law"
DEFAULT_MCP_ENDPOINT = "https://api.dos.ai/mcp/law"
DEFAULT_OTLP_ENDPOINT = "http://127.0.0.1:4318"
MCP_PROTOCOL_VERSION = "2025-03-26"
INSTRUMENTATION_SCOPE_NAME = "dos.law.otel.python"
INSTRUMENTATION_SCOPE_VERSION = "0.39.0"

REDACTED = "[REDACTED]"
SPAN_KIND_CLIENT = 3
STATUS_CODE_UNSET = 0
STATUS_CODE_OK = 1
STATUS_CODE_ERROR = 2
AGGREGATION_TEMPORALITY_CUMULATIVE = 2

_TRACEPARENT_RE = re.compile(
    r"^(?P<version>[0-9a-f]{2})-(?P<trace_id>[0-9a-f]{32})-(?P<span_id>[0-9a-f]{16})-(?P<flags>[0-9a-f]{2})$"
)
_ZERO_TRACE_ID = "0" * 32
_ZERO_SPAN_ID = "0" * 16

# Secret & PII patterns for strict redaction
_DOS_API_KEY_RE = re.compile(r"\bdos_sk_[A-Za-z0-9_\-]{6,}\b", re.IGNORECASE)
_BEARER_TOKEN_RE = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._\-~+/]+=*")
_WEBHOOK_SECRET_RE = re.compile(r"\b(?:whsec|dos_whsec)_[A-Za-z0-9_\-]{6,}\b", re.IGNORECASE)
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b")
_VN_PHONE_RE = re.compile(r"(?<!\d)(?:\+84|0)(?:3|5|7|8|9)\d{8}(?!\d)")
_MST_WITH_BRANCH_RE = re.compile(r"(?<!\d)\d{10}-\d{3}(?!\d)")
_LONG_TAX_OR_ID_RE = re.compile(r"(?<!\d)(?:\d{10}|\d{12})(?!\d)")

_SENSITIVE_KEY_SUBSTRINGS = (
    "authorization",
    "api_key",
    "apikey",
    "secret",
    "token",
    "password",
    "passwd",
    "signature",
    "x-dos-signature",
    "cookie",
    "tax_code",
    "mst",
    "taxpayer",
    "cccd",
    "cmnd",
    "id_number",
    "citizen_id",
    "passport",
    "email",
    "phone",
    "mobile",
    "buyer_name",
    "seller_name",
    "full_name",
    "owner_name",
    "address",
    "bank_account",
    "cif_value",
    "landed_cost",
    "applicant_name",
    "dossier_payload",
    "template_body",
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

_CASE_LAW_SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
_MAX_CASE_LAW_SLUG_LEN = 160
_HS_CODE_RE = re.compile(r"^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$")
_ALLOWED_HS_REGIMES = frozenset(
    {
        "MFN", "NORMAL", "EXPORT", "VAT", "SCT",
        "ATIGA", "ACFTA", "AJCEP", "VJEPA", "AKFTA",
        "AANZFTA", "AIFTA", "VKFTA", "VCFTA", "VN_EAEU",
        "CPTPP", "EVFTA", "UKVFTA", "RCEP", "AHKFTA", "VIFTA",
    }
)
_ALLOWED_HS_LEVELS = frozenset({2, 4, 6, 8})
_ALLOWED_PROCEDURE_LEVELS = frozenset({"ministry", "province", "ward"})
_ALLOWED_PROCEDURE_DRIFT_SEVERITIES = frozenset(
    {"expired", "partially_repealed", "amended", "not_yet_effective"}
)
_PROCEDURE_DRIFT_SEVERITY_RANK: dict[str, int] = {
    "amended": 1,
    "not_yet_effective": 2,
    "partially_repealed": 3,
    "expired": 4,
}
_ALLOWED_TEMPLATE_SOURCE_TYPES = frozenset(
    {"procedure_attachment", "statutory_appendix", "curated_contract"}
)
_ALLOWED_TEMPLATE_EFFECTIVENESS = frozenset(
    {"valid", "amended", "expired", "not_yet_effective", "unknown"}
)
_ALLOWED_TEMPLATE_FILE_TYPES = frozenset({"docx", "doc", "pdf", "html"})

_ADVERSE_TEMPORAL_VERDICTS = frozenset(
    {
        "issued_during_adverse_notice_window",
        "seller_status_abnormal_date_unknown",
        "high_risk",
        "risk_hold",
    }
)

_REST_STATIC_OPERATIONS: dict[tuple[str, str], str] = {
    ("POST", "/search"): "search_laws",
    ("GET", "/article"): "get_article",
    ("GET", "/as-of"): "get_law_as_of",
    ("POST", "/effectiveness"): "check_effectiveness",
    ("POST", "/compare"): "compare_versions",
    ("POST", "/related"): "get_related_laws",
    ("POST", "/recent-changes"): "get_recent_changes",
    ("GET", "/catalog"): "browse_catalog",
    ("POST", "/wiki/topics"): "get_wiki_topic",
    ("GET", "/wiki/topics"): "get_wiki_topic",
    ("POST", "/citations/verify"): "verify_citation",
    ("POST", "/compliance/obligations"): "check_obligations",
    ("POST", "/compliance/impact"): "assess_regulatory_impact",
    ("POST", "/watch/subscriptions"): "subscribe_changes",
    ("GET", "/watch/subscriptions"): "list_watch_subscriptions",
    ("POST", "/feedback"): "submit_feedback",
    ("GET", "/annotations"): "list_annotations",
    ("POST", "/annotations"): "create_annotation",
    ("GET", "/entitlements"): "get_entitlements",
    ("POST", "/risk/lookup"): "check_business_risk",
    ("POST", "/risk/invoice-check"): "check_invoice_vendor_risk",
    ("GET", "/risk/watchlist"): "list_mst_watchlist",
    ("POST", "/risk/watchlist"): "add_mst_watchlist_items",
    ("POST", "/risk/corrections"): "create_business_risk_correction",
    ("GET", "/case-law"): "search_precedents",
    ("GET", "/templates"): "list_templates",
    ("GET", "/hs-codes"): "search_hs_codes",
    ("POST", "/hs-codes/calculate"): "calculate_hs_tariff",
    ("GET", "/procedures"): "search_procedures",
}


class SsrfGuardError(ValueError):
    """Raised when a target URL violates the HTTPS/loopback SSRF policy."""


class DosLawHttpError(RuntimeError):
    """Raised when a DOS Legal REST or MCP call returns an HTTP or JSON-RPC error."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int,
        operation: str,
        trace_id: str,
        span_id: str,
        body: Any = None,
    ) -> None:
        super().__init__(redact_text(message))
        self.status_code = status_code
        self.operation = operation
        self.trace_id = trace_id
        self.span_id = span_id
        self.body = redact_value(body)


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Block all HTTP redirects so 3xx responses cannot bypass the SSRF guard."""

    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: str,
        headers: Any,
        newurl: str,
    ) -> None:
        raise SsrfGuardError(
            f"HTTP redirect ({code}) blocked by SSRF guard for {redact_text(req.full_url)}"
        )


_NO_REDIRECT_OPENER = urllib.request.build_opener(_NoRedirectHandler())


def validate_endpoint_url(url: str, *, label: str = "endpoint") -> str:
    """Validate an outbound URL with a strict HTTPS/loopback SSRF guard.

    Rules:
    - Scheme must be ``https`` or ``http``.
    - Embedded userinfo (``user:pass@host``) is always rejected.
    - ``http://`` is permitted ONLY for explicit loopback hosts
      (``localhost``, ``127.0.0.1``, ``::1``).
    - Cloud metadata hostnames, non-canonical numeric/hex/octal IPv4 literals
      (``inet_aton``), and non-global IP literals (private, link-local,
      CGNAT ``100.64.0.0/10``, unspecified, multicast, reserved) are always
      rejected (even over ``https://``).
    """
    if not isinstance(url, str) or not url.strip():
        raise SsrfGuardError(f"{label} must be a non-empty URL string.")

    cleaned = url.strip()
    parsed = urllib.parse.urlsplit(cleaned)
    scheme = parsed.scheme.lower()
    if scheme not in ("https", "http"):
        raise SsrfGuardError(
            f"{label} scheme '{parsed.scheme}' is not allowed; use https:// or loopback http://."
        )
    if parsed.username is not None or parsed.password is not None:
        raise SsrfGuardError(f"{label} must not contain embedded credentials.")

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
        # Reject non-canonical POSIX inet_aton IPv4 literals (e.g. 2852039166, 0x7f000001, 0251.0376.0251.0376)
        try:
            socket.inet_aton(hostname)
        except OSError:
            pass
        else:
            raise SsrfGuardError(
                f"{label} non-canonical IPv4 literal '{hostname}' is blocked by SSRF guard."
            )

    if ip_obj is not None:
        # Reject IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:169.254.169.254)
        if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
            raise SsrfGuardError(
                f"{label} IPv4-mapped IPv6 literal '{hostname}' is blocked by SSRF guard."
            )
        if ip_obj.is_loopback:
            return cleaned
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
        return cleaned

    # Hostname (non-IP literal)
    is_loopback_name = hostname in _LOOPBACK_HOSTS
    if scheme == "http" and not is_loopback_name:
        raise SsrfGuardError(
            f"{label} plain http:// is only allowed for loopback hosts (localhost, 127.0.0.1, ::1), got '{hostname}'."
        )

    return cleaned


def redact_text(value: str) -> str:
    """Redact API keys, Bearer tokens, webhook secrets, and taxpayer PII from text."""
    redacted = _BEARER_TOKEN_RE.sub(f"Bearer {REDACTED}", value)
    redacted = _DOS_API_KEY_RE.sub(REDACTED, redacted)
    redacted = _WEBHOOK_SECRET_RE.sub(REDACTED, redacted)
    redacted = _EMAIL_RE.sub(REDACTED, redacted)
    redacted = _VN_PHONE_RE.sub(REDACTED, redacted)
    redacted = _MST_WITH_BRANCH_RE.sub(REDACTED, redacted)
    redacted = _LONG_TAX_OR_ID_RE.sub(REDACTED, redacted)
    return redacted


def _is_sensitive_key(key: str) -> bool:
    lowered = key.strip().lower()
    return any(marker in lowered for marker in _SENSITIVE_KEY_SUBSTRINGS)


def redact_value(value: Any, *, key_name: str | None = None) -> Any:
    """Recursively redact sensitive keys, secrets, and taxpayer PII."""
    if key_name is not None and _is_sensitive_key(key_name):
        return REDACTED
    if isinstance(value, str):
        return redact_text(value)
    if isinstance(value, Mapping):
        return {
            str(k): redact_value(v, key_name=str(k))
            for k, v in value.items()
        }
    if isinstance(value, (list, tuple)):
        return [redact_value(item) for item in value]
    return value


def redact_headers(headers: Mapping[str, str]) -> dict[str, str]:
    """Return a copy of HTTP headers with Authorization and secret headers redacted."""
    return {
        k: (REDACTED if _is_sensitive_key(k) else redact_text(v))
        for k, v in headers.items()
    }


def _format_redacted_error(prefix: str, payload: Any) -> str:
    safe_payload = redact_value(payload)
    if isinstance(safe_payload, (dict, list)):
        detail = json.dumps(safe_payload, ensure_ascii=False, separators=(",", ":"))
    else:
        detail = redact_text(str(safe_payload))
    return redact_text(f"{prefix}: {detail}")


def _parse_sse_jsonrpc(raw_sse: str) -> Any:
    """Extract the last JSON-RPC payload from a Streamable HTTP SSE response."""
    data_lines: list[str] = []
    last_parsed: Any = None
    for line in raw_sse.splitlines():
        if line.startswith("data:"):
            data_lines.append(line[5:].lstrip())
        elif not line.strip() and data_lines:
            payload = "\n".join(data_lines).strip()
            data_lines.clear()
            if payload and payload != "[DONE]":
                last_parsed = json.loads(payload)
    if data_lines:
        payload = "\n".join(data_lines).strip()
        if payload and payload != "[DONE]":
            last_parsed = json.loads(payload)
    if last_parsed is None:
        return raw_sse
    return last_parsed


def _parse_http_payload(resp_bytes: bytes, content_type: str = "") -> Any:
    """Leniently parse JSON or SSE payloads without crashing on HTML/text error bodies."""
    if not resp_bytes:
        return None
    raw_text = resp_bytes.decode("utf-8", errors="replace")
    lowered_ct = content_type.lower()
    if "text/event-stream" in lowered_ct:
        try:
            return _parse_sse_jsonrpc(raw_text)
        except json.JSONDecodeError:
            return raw_text
    try:
        return json.loads(raw_text)
    except json.JSONDecodeError:
        return raw_text


def _infer_operation(
    method: str,
    path: str,
    transport_kind: str,
    body: bytes | None = None,
) -> str:
    """Map an HTTP or MCP request to a bounded-cardinality canonical operation name."""
    if transport_kind == "mcp":
        if body:
            try:
                envelope = json.loads(body.decode("utf-8"))
                if isinstance(envelope, Mapping):
                    params = envelope.get("params")
                    if (
                        envelope.get("method") == "tools/call"
                        and isinstance(params, Mapping)
                        and isinstance(params.get("name"), str)
                        and params["name"].strip()
                    ):
                        return params["name"].strip()
                    if isinstance(envelope.get("method"), str) and envelope["method"].strip():
                        return envelope["method"].strip()
            except (UnicodeDecodeError, json.JSONDecodeError):
                pass
        return "mcp_request"

    upper_method = method.upper()
    normalized = path.rstrip("/") or "/"
    if normalized.startswith("/v1/law/"):
        normalized = normalized[len("/v1/law"):]
    elif normalized == "/v1/law":
        normalized = "/"

    static_op = _REST_STATIC_OPERATIONS.get((upper_method, normalized))
    if static_op is not None:
        return static_op

    if upper_method == "GET" and normalized.startswith("/case-law/"):
        return "get_precedent"
    if upper_method == "GET" and normalized.startswith("/wiki/topics/"):
        return "get_wiki_topic_by_slug"
    if upper_method == "DELETE" and normalized.startswith("/watch/subscriptions/"):
        return "delete_watch_subscription"
    if upper_method == "DELETE" and normalized.startswith("/annotations/"):
        return "delete_annotation"
    if upper_method == "DELETE" and normalized.startswith("/risk/watchlist/"):
        return "delete_mst_watchlist_item"
    if upper_method == "GET" and normalized.startswith("/templates/") and normalized.endswith("/docx"):
        return "download_template_docx"
    if upper_method == "GET" and normalized.startswith("/templates/"):
        return "get_template_by_id"
    if upper_method == "GET" and normalized.startswith("/hs-codes/"):
        return "get_hs_code_detail"
    if upper_method == "GET" and normalized.startswith("/procedures/"):
        return "get_procedure"
    return "rest_request"


@dataclass(frozen=True)
class TraceContext:
    """W3C Trace Context (``traceparent`` + optional ``tracestate``)."""

    trace_id: str
    span_id: str
    trace_flags: str = "01"
    parent_span_id: str | None = None
    tracestate: str | None = None

    @property
    def traceparent(self) -> str:
        return f"00-{self.trace_id}-{self.span_id}-{self.trace_flags}"


def _random_hex_nonzero(num_bytes: int) -> str:
    while True:
        candidate = secrets.token_hex(num_bytes)
        if any(ch != "0" for ch in candidate):
            return candidate


def parse_traceparent(header_value: str | None) -> TraceContext | None:
    """Parse a W3C ``traceparent`` header. Returns ``None`` if missing or invalid."""
    if not isinstance(header_value, str):
        return None
    match = _TRACEPARENT_RE.match(header_value.strip().lower())
    if not match:
        return None
    version = match.group("version")
    trace_id = match.group("trace_id")
    span_id = match.group("span_id")
    flags = match.group("flags")
    if version == "ff" or trace_id == _ZERO_TRACE_ID or span_id == _ZERO_SPAN_ID:
        return None
    return TraceContext(trace_id=trace_id, span_id=span_id, trace_flags=flags)


def create_child_trace_context(
    parent_traceparent: str | None = None,
    *,
    tracestate: str | None = None,
) -> TraceContext:
    """Generate a W3C Trace Context for a new client span.

    If ``parent_traceparent`` is valid, its ``trace_id`` and ``trace_flags`` are
    preserved and its ``span_id`` becomes ``parent_span_id``. Otherwise a fresh
    32-hex ``trace_id`` is generated with sampled flag ``01``.
    """
    parent = parse_traceparent(parent_traceparent)
    new_span_id = _random_hex_nonzero(8)
    if parent is not None:
        return TraceContext(
            trace_id=parent.trace_id,
            span_id=new_span_id,
            trace_flags=parent.trace_flags,
            parent_span_id=parent.span_id,
            tracestate=tracestate,
        )
    return TraceContext(
        trace_id=_random_hex_nonzero(16),
        span_id=new_span_id,
        trace_flags="01",
        parent_span_id=None,
        tracestate=tracestate,
    )


@dataclass
class SpanRecord:
    """In-memory span record formatted for OTLP/HTTP JSON export."""

    trace_id: str
    span_id: str
    parent_span_id: str | None
    name: str
    start_time_unix_nano: int
    end_time_unix_nano: int
    attributes: dict[str, Any] = field(default_factory=dict)
    status_code: int = STATUS_CODE_OK
    status_message: str | None = None

    def to_otlp_dict(self) -> dict[str, Any]:
        span_dict: dict[str, Any] = {
            "traceId": self.trace_id,
            "spanId": self.span_id,
            "name": self.name,
            "kind": SPAN_KIND_CLIENT,
            "startTimeUnixNano": str(self.start_time_unix_nano),
            "endTimeUnixNano": str(self.end_time_unix_nano),
            "attributes": _encode_otlp_attributes(self.attributes),
            "status": {"code": self.status_code},
        }
        if self.parent_span_id:
            span_dict["parentSpanId"] = self.parent_span_id
        if self.status_message:
            span_dict["status"]["message"] = redact_text(self.status_message)
        return span_dict


def _encode_otlp_any_value(value: Any) -> dict[str, Any]:
    if isinstance(value, bool):
        return {"boolValue": value}
    if isinstance(value, int):
        return {"intValue": str(value)}
    if isinstance(value, float):
        return {"doubleValue": value if math.isfinite(value) else 0.0}
    return {"stringValue": redact_text(str(value))}


def _encode_otlp_attributes(attributes: Mapping[str, Any]) -> list[dict[str, Any]]:
    encoded: list[dict[str, Any]] = []
    for key, val in attributes.items():
        if val is None:
            continue
        safe_val = REDACTED if _is_sensitive_key(key) else val
        encoded.append({"key": key, "value": _encode_otlp_any_value(safe_val)})
    return encoded


def _percentile(sorted_values: Sequence[float], pct: float) -> float:
    if not sorted_values:
        return 0.0
    n = len(sorted_values)
    idx = max(0, min(n - 1, math.ceil((pct / 100.0) * n) - 1))
    return round(float(sorted_values[idx]), 3)


@dataclass(frozen=True)
class MetricsSnapshot:
    """Point-in-time aggregated metrics for DOS Legal API & MCP calls."""

    calls: int
    errors: int
    p50_ms: float
    p95_ms: float
    insufficient_evidence: int
    risk_hold: int
    by_operation: dict[str, int]
    by_transport: dict[str, int]
    procedure_drift_alerts: int = 0


class MetricsAggregator:
    """Thread-safe metrics aggregator for DOS Legal observability."""

    def __init__(self, *, max_latency_samples: int = 10_000) -> None:
        self._lock = threading.Lock()
        self._start_time_unix_nano = time.time_ns()
        self._calls = 0
        self._errors = 0
        self._insufficient_evidence = 0
        self._risk_hold = 0
        self._procedure_drift_alerts = 0
        self._latencies_ms: deque[float] = deque(maxlen=max(1, max_latency_samples))
        self._by_operation: dict[str, int] = {}
        self._by_transport: dict[str, int] = {}

    @property
    def start_time_unix_nano(self) -> int:
        return self._start_time_unix_nano

    def record(
        self,
        *,
        operation: str,
        transport: str,
        duration_ms: float,
        is_error: bool = False,
        insufficient_evidence: bool = False,
        risk_hold: bool = False,
        procedure_drift_alert: bool = False,
    ) -> None:
        with self._lock:
            self._calls += 1
            if is_error:
                self._errors += 1
            if insufficient_evidence:
                self._insufficient_evidence += 1
            if risk_hold:
                self._risk_hold += 1
            if procedure_drift_alert:
                self._procedure_drift_alerts += 1
            self._latencies_ms.append(max(0.0, float(duration_ms)))
            self._by_operation[operation] = self._by_operation.get(operation, 0) + 1
            self._by_transport[transport] = self._by_transport.get(transport, 0) + 1

    def snapshot(self) -> MetricsSnapshot:
        with self._lock:
            sorted_lat = sorted(self._latencies_ms)
            return MetricsSnapshot(
                calls=self._calls,
                errors=self._errors,
                p50_ms=_percentile(sorted_lat, 50.0),
                p95_ms=_percentile(sorted_lat, 95.0),
                insufficient_evidence=self._insufficient_evidence,
                risk_hold=self._risk_hold,
                by_operation=dict(self._by_operation),
                by_transport=dict(self._by_transport),
                procedure_drift_alerts=self._procedure_drift_alerts,
            )


class OtlpHttpJsonExporter:
    """Zero-dependency OTLP/HTTP JSON exporter for ``/v1/traces`` and ``/v1/metrics``."""

    def __init__(
        self,
        endpoint: str = DEFAULT_OTLP_ENDPOINT,
        *,
        service_name: str = "dos-law-python-app",
        service_version: str = INSTRUMENTATION_SCOPE_VERSION,
        headers: Mapping[str, str] | None = None,
        timeout: float = 10.0,
    ) -> None:
        base = validate_endpoint_url(endpoint, label="otlp_endpoint").rstrip("/")
        for suffix in ("/v1/traces", "/v1/metrics"):
            if base.endswith(suffix):
                base = base[: -len(suffix)]
                break
        self._endpoint = base
        self._service_name = service_name
        self._service_version = service_version
        self._headers = dict(headers or {})
        self._timeout = timeout

    @property
    def traces_url(self) -> str:
        return f"{self._endpoint}/v1/traces"

    @property
    def metrics_url(self) -> str:
        return f"{self._endpoint}/v1/metrics"

    def _resource_attributes(self) -> list[dict[str, Any]]:
        return _encode_otlp_attributes(
            {
                "service.name": self._service_name,
                "service.version": self._service_version,
                "telemetry.sdk.language": "python",
                "telemetry.sdk.name": INSTRUMENTATION_SCOPE_NAME,
            }
        )

    def build_traces_payload(self, spans: Sequence[SpanRecord]) -> dict[str, Any]:
        return {
            "resourceSpans": [
                {
                    "resource": {"attributes": self._resource_attributes()},
                    "scopeSpans": [
                        {
                            "scope": {
                                "name": INSTRUMENTATION_SCOPE_NAME,
                                "version": INSTRUMENTATION_SCOPE_VERSION,
                            },
                            "spans": [span.to_otlp_dict() for span in spans],
                        }
                    ],
                }
            ]
        }

    def build_metrics_payload(
        self,
        snapshot: MetricsSnapshot,
        *,
        start_time_unix_nano: int,
        now_unix_nano: int | None = None,
    ) -> dict[str, Any]:
        ts = str(now_unix_nano if now_unix_nano is not None else time.time_ns())
        start_ts = str(start_time_unix_nano)

        def _sum_metric(name: str, value: int, description: str) -> dict[str, Any]:
            return {
                "name": name,
                "description": description,
                "unit": "1",
                "sum": {
                    "aggregationTemporality": AGGREGATION_TEMPORALITY_CUMULATIVE,
                    "isMonotonic": True,
                    "dataPoints": [
                        {
                            "startTimeUnixNano": start_ts,
                            "timeUnixNano": ts,
                            "asInt": str(value),
                        }
                    ],
                },
            }

        def _gauge_metric(name: str, value: float, description: str) -> dict[str, Any]:
            return {
                "name": name,
                "description": description,
                "unit": "ms",
                "gauge": {
                    "dataPoints": [
                        {
                            "timeUnixNano": ts,
                            "asDouble": float(value),
                        }
                    ],
                },
            }

        metrics_list = [
            _sum_metric("dos.law.calls", snapshot.calls, "Total DOS Legal API/MCP calls"),
            _sum_metric("dos.law.errors", snapshot.errors, "Total failed DOS Legal API/MCP calls"),
            _gauge_metric("dos.law.latency.p50", snapshot.p50_ms, "p50 call latency in milliseconds"),
            _gauge_metric("dos.law.latency.p95", snapshot.p95_ms, "p95 call latency in milliseconds"),
            _sum_metric(
                "dos.law.insufficient_evidence",
                snapshot.insufficient_evidence,
                "Count of responses with insufficient_evidence",
            ),
            _sum_metric(
                "dos.law.risk_hold",
                snapshot.risk_hold,
                "Count of responses triggering risk_hold",
            ),
            _sum_metric(
                "dos.law.procedure.drift_alerts",
                snapshot.procedure_drift_alerts,
                "Count of Administrative Procedure (TTHC) responses with legal-basis drift alerts",
            ),
        ]

        return {
            "resourceMetrics": [
                {
                    "resource": {"attributes": self._resource_attributes()},
                    "scopeMetrics": [
                        {
                            "scope": {
                                "name": INSTRUMENTATION_SCOPE_NAME,
                                "version": INSTRUMENTATION_SCOPE_VERSION,
                            },
                            "metrics": metrics_list,
                        }
                    ],
                }
            ]
        }

    def _post_json(self, url: str, payload: Mapping[str, Any]) -> int:
        safe_url = validate_endpoint_url(url, label="otlp_export_url")
        raw_body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        req_headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            **self._headers,
        }
        req = urllib.request.Request(
            safe_url, data=raw_body, headers=req_headers, method="POST"
        )
        try:
            with _NO_REDIRECT_OPENER.open(req, timeout=self._timeout) as resp:
                resp.read()
                return int(resp.status)
        except urllib.error.HTTPError as exc:
            try:
                err_body = redact_text(exc.read().decode("utf-8", errors="replace"))
            finally:
                exc.close()
            raise RuntimeError(
                f"OTLP export failed with HTTP {exc.code}: {err_body}"
            ) from exc

    def export_traces(self, spans: Sequence[SpanRecord]) -> int:
        if not spans:
            return 200
        payload = self.build_traces_payload(spans)
        return self._post_json(self.traces_url, payload)

    def export_metrics(
        self,
        snapshot: MetricsSnapshot,
        *,
        start_time_unix_nano: int,
    ) -> int:
        payload = self.build_metrics_payload(
            snapshot, start_time_unix_nano=start_time_unix_nano
        )
        return self._post_json(self.metrics_url, payload)


def _extract_semantic_signals(
    payload: Any,
    *,
    fallback_doc_uri: str | None = None,
    requested_regime: str | None = None,
    requested_level: int | None = None,
    operation: str | None = None,
) -> tuple[dict[str, Any], bool, bool]:
    """Extract standard ``dos.law.*`` attributes and SLO flags from a response dict.

    Returns ``(attributes, is_insufficient_evidence, is_risk_hold)``.
    """
    attrs: dict[str, Any] = {}
    doc_uri = fallback_doc_uri
    verdict: str | None = None
    confidence: str | float | None = None
    risk_level: str | None = None
    insufficient_evidence = False
    risk_hold = False

    if isinstance(payload, Mapping):
        if not doc_uri:
            for key in ("doc_uri", "node_uri", "canonical_uri"):
                val = payload.get(key)
                if isinstance(val, str) and val.strip():
                    doc_uri = val.strip()
                    break
        if not doc_uri and isinstance(payload.get("evidence"), list) and payload["evidence"]:
            first = payload["evidence"][0]
            if isinstance(first, Mapping):
                for key in ("node_uri", "doc_uri"):
                    val = first.get(key)
                    if isinstance(val, str) and val.strip():
                        doc_uri = val.strip()
                        break

        answer_mode = payload.get("answer_mode")
        temporal_verdict = payload.get("temporal_verdict")
        overall_status = payload.get("overall_status")
        for candidate in (
            payload.get("verdict"),
            temporal_verdict,
            payload.get("effectiveness_status"),
            overall_status,
            answer_mode,
        ):
            if isinstance(candidate, str) and candidate.strip():
                verdict = candidate.strip()
                break

        raw_conf = payload.get("confidence")
        if isinstance(raw_conf, (str, int, float)) and not isinstance(raw_conf, bool):
            confidence = raw_conf

        summary = payload.get("business_risk_summary")
        raw_risk = (
            payload.get("risk_level")
            or payload.get("overall_risk_level")
            or (summary.get("risk_level") if isinstance(summary, Mapping) else None)
        )
        if isinstance(raw_risk, str) and raw_risk.strip():
            risk_level = raw_risk.strip().lower()

        if (
            answer_mode == "insufficient_evidence"
            or verdict == "insufficient_evidence"
            or confidence == "insufficient_evidence"
        ):
            insufficient_evidence = True

        recommendation = str(payload.get("recommendation", "")).strip().lower()
        decision = str(payload.get("decision", "")).strip().lower()
        if (
            payload.get("risk_hold") is True
            or risk_level in ("high", "critical", "risk_hold")
            or verdict == "risk_hold"
            or (isinstance(temporal_verdict, str) and temporal_verdict.strip().lower() in _ADVERSE_TEMPORAL_VERDICTS)
            or recommendation in ("hold", "block", "risk_hold")
            or decision in ("hold", "block", "risk_hold")
        ):
            risk_hold = True
            if not verdict:
                verdict = "risk_hold"

    if doc_uri:
        attrs["dos.law.doc_uri"] = redact_text(doc_uri)
    if verdict:
        attrs["dos.law.verdict"] = redact_text(verdict)
    if confidence is not None:
        attrs["dos.law.confidence"] = (
            redact_text(confidence) if isinstance(confidence, str) else confidence
        )
    if risk_level:
        attrs["dos.law.risk_level"] = redact_text(risk_level)

    if isinstance(payload, Mapping):
        # HS Code / FTA tariff semantic attributes (dos.law.hs.*) — never export CIF/customs values
        # HsTariffCalculateResponse has top-level hs_code/regime/co_form (no level);
        # HsCodeDetail has code/level/rates[{regime, co_form}].
        raw_hs_code = payload.get("hs_code")
        if not isinstance(raw_hs_code, str) and (
            "rates" in payload or "code_formatted" in payload or "level" in payload
        ):
            raw_hs_code = payload.get("code")
        hs_code: str | None = None
        if isinstance(raw_hs_code, str) and _HS_CODE_RE.match(raw_hs_code.strip()):
            hs_code = raw_hs_code.strip()
            attrs["dos.law.hs.code"] = hs_code

        raw_hs_level = payload.get("level")
        if isinstance(raw_hs_level, int) and not isinstance(raw_hs_level, bool) and raw_hs_level in _ALLOWED_HS_LEVELS:
            attrs["dos.law.hs.level"] = raw_hs_level
        elif hs_code is not None and len(hs_code) in _ALLOWED_HS_LEVELS:
            attrs["dos.law.hs.level"] = len(hs_code)
        elif (
            isinstance(requested_level, int)
            and not isinstance(requested_level, bool)
            and requested_level in _ALLOWED_HS_LEVELS
            and operation in ("search_hs_codes", "searchHsCodes", "get_hs_code_detail", "get_hs_tariff")
        ):
            attrs["dos.law.hs.level"] = requested_level

        req_regime = (
            requested_regime.strip().upper()
            if isinstance(requested_regime, str) and requested_regime.strip().upper() in _ALLOWED_HS_REGIMES
            else None
        )
        raw_regime = payload.get("regime")
        hs_regime: str | None = None
        if isinstance(raw_regime, str) and raw_regime.strip().upper() in _ALLOWED_HS_REGIMES:
            hs_regime = raw_regime.strip().upper()
        elif req_regime is not None and (
            hs_code is not None
            or "rates" in payload
            or operation in ("search_hs_codes", "searchHsCodes", "get_hs_code_detail", "get_hs_tariff")
        ):
            hs_regime = req_regime

        raw_co_form = payload.get("co_form")
        hs_co_form: str | None = (
            redact_text(raw_co_form.strip())
            if isinstance(raw_co_form, str) and raw_co_form.strip()
            else None
        )

        rates = payload.get("rates")
        if isinstance(rates, list) and rates:
            chosen_rate: Mapping[str, Any] | None = None
            if hs_regime is not None:
                for entry in rates:
                    if (
                        isinstance(entry, Mapping)
                        and isinstance(entry.get("regime"), str)
                        and entry["regime"].strip().upper() == hs_regime
                    ):
                        chosen_rate = entry
                        break
            else:
                for entry in rates:
                    if isinstance(entry, Mapping):
                        chosen_rate = entry
                        break
            if chosen_rate is not None:
                if hs_regime is None:
                    r_reg = chosen_rate.get("regime")
                    if isinstance(r_reg, str) and r_reg.strip().upper() in _ALLOWED_HS_REGIMES:
                        hs_regime = r_reg.strip().upper()
                if hs_co_form is None:
                    r_co = chosen_rate.get("co_form")
                    if isinstance(r_co, str) and r_co.strip():
                        hs_co_form = redact_text(r_co.strip())

        if hs_regime is not None:
            attrs["dos.law.hs.regime"] = hs_regime
        if hs_co_form is not None:
            attrs["dos.law.hs.co_form"] = hs_co_form

        # Administrative Procedures / TTHC semantic attributes (dos.law.procedure.*)
        raw_proc_code = payload.get("procedure_code")
        if isinstance(raw_proc_code, str) and raw_proc_code.strip():
            attrs["dos.law.procedure.code"] = redact_text(raw_proc_code.strip())
        raw_proc_level = payload.get("level")
        if isinstance(raw_proc_level, str) and raw_proc_level.strip().lower() in _ALLOWED_PROCEDURE_LEVELS:
            attrs["dos.law.procedure.level"] = raw_proc_level.strip().lower()
        elif payload.get("is_ministry") is True:
            attrs["dos.law.procedure.level"] = "ministry"
        elif payload.get("is_province") is True:
            attrs["dos.law.procedure.level"] = "province"
        elif payload.get("is_ward") is True:
            attrs["dos.law.procedure.level"] = "ward"
        if isinstance(payload.get("is_full_process"), bool):
            attrs["dos.law.procedure.full_process"] = payload["is_full_process"]
        if isinstance(payload.get("has_drift_alert"), bool):
            attrs["dos.law.procedure.drift_alert"] = payload["has_drift_alert"]
        elif isinstance(payload.get("items"), list) and any(
            isinstance(item, Mapping) and isinstance(item.get("has_drift_alert"), bool)
            for item in payload["items"]
        ):
            attrs["dos.law.procedure.drift_alert"] = any(
                isinstance(item, Mapping) and item.get("has_drift_alert") is True
                for item in payload["items"]
            )
        raw_drift_sev = payload.get("drift_severity")
        if isinstance(raw_drift_sev, str) and raw_drift_sev.strip().lower() in _ALLOWED_PROCEDURE_DRIFT_SEVERITIES:
            attrs["dos.law.procedure.drift_severity"] = raw_drift_sev.strip().lower()
        elif isinstance(payload.get("legal_bases"), list):
            worst_sev: str | None = None
            worst_rank = 0
            for basis in payload["legal_bases"]:
                if isinstance(basis, Mapping):
                    bsev = basis.get("drift_severity")
                    if isinstance(bsev, str):
                        cand = bsev.strip().lower()
                        rank = _PROCEDURE_DRIFT_SEVERITY_RANK.get(cand, 0)
                        if rank > worst_rank:
                            worst_rank = rank
                            worst_sev = cand
            if worst_sev is not None:
                attrs["dos.law.procedure.drift_severity"] = worst_sev

        # Legal Templates & Curated Contracts semantic attributes (dos.law.template.*)
        raw_source_type = payload.get("source_type")
        if isinstance(raw_source_type, str) and raw_source_type.strip().lower() in _ALLOWED_TEMPLATE_SOURCE_TYPES:
            attrs["dos.law.template.source_type"] = raw_source_type.strip().lower()
        raw_tmpl_eff = payload.get("effectiveness_status")
        if (
            isinstance(raw_tmpl_eff, str)
            and raw_tmpl_eff.strip().lower() in _ALLOWED_TEMPLATE_EFFECTIVENESS
            and ("source_type" in payload or "file_type" in payload or "form_code" in payload)
        ):
            attrs["dos.law.template.effectiveness_status"] = raw_tmpl_eff.strip().lower()
        raw_file_type = payload.get("file_type")
        if isinstance(raw_file_type, str) and raw_file_type.strip().lower() in _ALLOWED_TEMPLATE_FILE_TYPES:
            attrs["dos.law.template.file_type"] = raw_file_type.strip().lower()

    return attrs, insufficient_evidence, risk_hold


def _unwrap_mcp_tool_result(rpc_payload: Any) -> tuple[Any, bool]:
    """Extract structured JSON and ``isError`` flag from an MCP ``tools/call`` JSON-RPC response."""
    if not isinstance(rpc_payload, Mapping):
        return rpc_payload, False
    result = rpc_payload.get("result")
    if not isinstance(result, Mapping):
        return rpc_payload, False
    is_tool_error = result.get("isError") is True
    structured = result.get("structuredContent")
    if isinstance(structured, Mapping):
        return structured, is_tool_error
    content = result.get("content")
    if isinstance(content, list):
        for block in content:
            if isinstance(block, Mapping) and block.get("type") == "text":
                text = block.get("text")
                if isinstance(text, str):
                    try:
                        return json.loads(text), is_tool_error
                    except json.JSONDecodeError:
                        return {"text": text}, is_tool_error
    return result, is_tool_error


class OtelDosLawWrapper:
    """Zero-dependency OpenTelemetry wrapper for DOS Legal REST v1 & MCP clients."""

    def __init__(
        self,
        api_key: str,
        *,
        rest_base_url: str = DEFAULT_REST_BASE_URL,
        mcp_endpoint: str = DEFAULT_MCP_ENDPOINT,
        otlp_endpoint: str | None = None,
        service_name: str = "dos-law-python-app",
        service_version: str = INSTRUMENTATION_SCOPE_VERSION,
        timeout: float = 30.0,
        exporter: OtlpHttpJsonExporter | None = None,
        otlp_headers: Mapping[str, str] | None = None,
        max_buffered_spans: int = 10_000,
    ) -> None:
        if not isinstance(api_key, str) or not api_key.strip():
            raise ValueError("api_key must be a non-empty string.")
        self._api_key = api_key.strip()
        self._rest_base_url = validate_endpoint_url(
            rest_base_url, label="rest_base_url"
        ).rstrip("/")
        self._mcp_endpoint = validate_endpoint_url(
            mcp_endpoint, label="mcp_endpoint"
        ).rstrip("/")
        self._timeout = timeout
        self._max_buffered_spans = max(1, int(max_buffered_spans))
        self._lock = threading.Lock()
        self._spans: deque[SpanRecord] = deque(maxlen=self._max_buffered_spans)
        self._rpc_id = 0
        self.metrics = MetricsAggregator()
        if exporter is not None:
            self._exporter: OtlpHttpJsonExporter | None = exporter
        elif otlp_endpoint is not None:
            self._exporter = OtlpHttpJsonExporter(
                otlp_endpoint,
                service_name=service_name,
                service_version=service_version,
                headers=otlp_headers,
            )
        else:
            self._exporter = None

    def get_recorded_spans(self) -> list[SpanRecord]:
        with self._lock:
            return list(self._spans)

    def clear_recorded_spans(self) -> None:
        with self._lock:
            self._spans.clear()

    def _append_span(self, span: SpanRecord) -> None:
        with self._lock:
            self._spans.append(span)

    def flush(self) -> tuple[int, int]:
        """Export buffered spans and current metrics snapshot to OTLP/HTTP JSON."""
        if self._exporter is None:
            raise RuntimeError("No OTLP exporter configured (pass otlp_endpoint or exporter).")
        with self._lock:
            pending_spans = list(self._spans)
            self._spans.clear()
        try:
            traces_status = self._exporter.export_traces(pending_spans)
        except Exception:
            with self._lock:
                combined = pending_spans + list(self._spans)
                if len(combined) > self._max_buffered_spans:
                    combined = combined[-self._max_buffered_spans :]
                self._spans = deque(combined, maxlen=self._max_buffered_spans)
            raise
        metrics_status = self._exporter.export_metrics(
            self.metrics.snapshot(),
            start_time_unix_nano=self.metrics.start_time_unix_nano,
        )
        return traces_status, metrics_status

    def _http_call(
        self,
        method: str,
        url: str,
        headers: Mapping[str, str],
        body_bytes: bytes | None,
    ) -> tuple[int, dict[str, str], bytes]:
        safe_url = validate_endpoint_url(url, label="request_url")
        req = urllib.request.Request(
            safe_url, data=body_bytes, headers=dict(headers), method=method
        )
        try:
            with _NO_REDIRECT_OPENER.open(req, timeout=self._timeout) as resp:
                resp_headers = {k.lower(): v for k, v in resp.headers.items()}
                return int(resp.status), resp_headers, resp.read()
        except urllib.error.HTTPError as exc:
            try:
                resp_headers = {k.lower(): v for k, v in exc.headers.items()}
                return int(exc.code), resp_headers, exc.read()
            finally:
                exc.close()

    def request_rest(
        self,
        operation: str,
        method: str,
        path: str,
        *,
        query: Mapping[str, Any] | None = None,
        body: Mapping[str, Any] | None = None,
        doc_uri: str | None = None,
        parent_traceparent: str | None = None,
        tracestate: str | None = None,
        extra_attributes: Mapping[str, Any] | None = None,
    ) -> Any:
        """Execute a canonical REST v1 request with W3C traceparent and OTel telemetry."""
        ctx = create_child_trace_context(parent_traceparent, tracestate=tracestate)
        normalized_path = path if path.startswith("/") else f"/{path}"
        url = f"{self._rest_base_url}{normalized_path}"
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
            "traceparent": ctx.traceparent,
        }
        if ctx.tracestate:
            headers["tracestate"] = ctx.tracestate

        payload_bytes: bytes | None = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            payload_bytes = json.dumps(body).encode("utf-8")

        attrs: dict[str, Any] = {
            "dos.law.operation": operation,
            "dos.law.transport": "rest",
            "http.request.method": method.upper(),
            "url.path": redact_text(normalized_path),
        }
        if extra_attributes:
            for k, v in extra_attributes.items():
                attrs[k] = REDACTED if _is_sensitive_key(k) else redact_value(v, key_name=k)

        start_ns = time.time_ns()
        start_perf = time.perf_counter()
        is_error = False
        insufficient_evidence = False
        risk_hold = False
        status_message: str | None = None

        try:
            status_code, resp_headers, resp_bytes = self._http_call(
                method.upper(), url, headers, payload_bytes
            )
            attrs["http.response.status_code"] = status_code
            parsed = _parse_http_payload(
                resp_bytes, resp_headers.get("content-type", "")
            )

            req_regime = None
            req_level = None
            if isinstance(query, Mapping):
                if isinstance(query.get("regime"), str):
                    req_regime = query["regime"]
                if isinstance(query.get("level"), int) and not isinstance(query.get("level"), bool):
                    req_level = query["level"]
            elif isinstance(body, Mapping) and isinstance(body.get("regime"), str):
                req_regime = body["regime"]
            sem_attrs, insufficient_evidence, risk_hold = _extract_semantic_signals(
                parsed,
                fallback_doc_uri=doc_uri,
                requested_regime=req_regime,
                requested_level=req_level,
                operation=operation,
            )
            attrs.update(sem_attrs)

            if status_code < 200 or status_code >= 300:
                is_error = True
                status_message = _format_redacted_error(
                    f"HTTP {status_code} from {redact_text(normalized_path)}", parsed
                )
                raise DosLawHttpError(
                    status_message,
                    status_code=status_code,
                    operation=operation,
                    trace_id=ctx.trace_id,
                    span_id=ctx.span_id,
                    body=parsed,
                )
            return parsed
        except DosLawHttpError:
            raise
        except Exception as exc:
            is_error = True
            status_message = redact_text(f"{type(exc).__name__}: {exc}")
            raise
        finally:
            duration_ms = (time.perf_counter() - start_perf) * 1000.0
            end_ns = time.time_ns()
            span = SpanRecord(
                trace_id=ctx.trace_id,
                span_id=ctx.span_id,
                parent_span_id=ctx.parent_span_id,
                name=f"dos.law.{operation}",
                start_time_unix_nano=start_ns,
                end_time_unix_nano=end_ns,
                attributes=attrs,
                status_code=STATUS_CODE_ERROR if is_error else STATUS_CODE_OK,
                status_message=status_message,
            )
            self._append_span(span)
            self.metrics.record(
                operation=operation,
                transport="rest",
                duration_ms=duration_ms,
                is_error=is_error,
                insufficient_evidence=insufficient_evidence,
                risk_hold=risk_hold,
                procedure_drift_alert=bool(attrs.get("dos.law.procedure.drift_alert")),
            )

    def call_mcp_tool(
        self,
        tool_name: str,
        arguments: Mapping[str, Any] | None = None,
        *,
        doc_uri: str | None = None,
        parent_traceparent: str | None = None,
        tracestate: str | None = None,
    ) -> Any:
        """Invoke a DOS Legal MCP tool over Streamable HTTP with W3C traceparent."""
        ctx = create_child_trace_context(parent_traceparent, tracestate=tracestate)
        with self._lock:
            self._rpc_id += 1
            rpc_id = self._rpc_id

        envelope = {
            "jsonrpc": "2.0",
            "id": rpc_id,
            "method": "tools/call",
            "params": {
                "name": tool_name,
                "arguments": dict(arguments or {}),
            },
        }
        headers: dict[str, str] = {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
            "traceparent": ctx.traceparent,
        }
        if ctx.tracestate:
            headers["tracestate"] = ctx.tracestate

        attrs: dict[str, Any] = {
            "dos.law.operation": tool_name,
            "dos.law.transport": "mcp",
            "http.request.method": "POST",
            "url.path": redact_text(
                urllib.parse.urlsplit(self._mcp_endpoint).path or "/mcp/law"
            ),
        }
        inferred_doc_uri = doc_uri
        if not inferred_doc_uri and arguments:
            for key in ("doc_uri", "node_uri", "doc_uri_or_node_uri"):
                val = arguments.get(key)
                if isinstance(val, str) and val.strip():
                    inferred_doc_uri = val.strip()
                    break

        start_ns = time.time_ns()
        start_perf = time.perf_counter()
        is_error = False
        insufficient_evidence = False
        risk_hold = False
        status_message: str | None = None

        try:
            status_code, resp_headers, resp_bytes = self._http_call(
                "POST",
                self._mcp_endpoint,
                headers,
                json.dumps(envelope).encode("utf-8"),
            )
            attrs["http.response.status_code"] = status_code
            parsed = _parse_http_payload(
                resp_bytes, resp_headers.get("content-type", "")
            )
            if status_code < 200 or status_code >= 300:
                is_error = True
                status_message = _format_redacted_error(
                    f"MCP HTTP {status_code}", parsed
                )
                raise DosLawHttpError(
                    status_message,
                    status_code=status_code,
                    operation=tool_name,
                    trace_id=ctx.trace_id,
                    span_id=ctx.span_id,
                    body=parsed,
                )
            if isinstance(parsed, Mapping) and "error" in parsed:
                is_error = True
                err_obj = parsed["error"]
                status_message = _format_redacted_error(
                    "MCP JSON-RPC error", err_obj
                )
                raise DosLawHttpError(
                    status_message,
                    status_code=status_code,
                    operation=tool_name,
                    trace_id=ctx.trace_id,
                    span_id=ctx.span_id,
                    body=err_obj,
                )

            tool_result, is_tool_error = _unwrap_mcp_tool_result(parsed)
            mcp_req_regime = (
                arguments.get("regime")
                if isinstance(arguments, Mapping) and isinstance(arguments.get("regime"), str)
                else None
            )
            mcp_req_level = (
                arguments.get("level")
                if isinstance(arguments, Mapping)
                and isinstance(arguments.get("level"), int)
                and not isinstance(arguments.get("level"), bool)
                else None
            )
            sem_attrs, insufficient_evidence, risk_hold = _extract_semantic_signals(
                tool_result,
                fallback_doc_uri=inferred_doc_uri,
                requested_regime=mcp_req_regime,
                requested_level=mcp_req_level,
                operation=tool_name,
            )
            attrs.update(sem_attrs)
            if is_tool_error:
                is_error = True
                status_message = _format_redacted_error(
                    "MCP tool returned isError=true", tool_result
                )
            return tool_result
        except DosLawHttpError:
            raise
        except Exception as exc:
            is_error = True
            status_message = redact_text(f"{type(exc).__name__}: {exc}")
            raise
        finally:
            duration_ms = (time.perf_counter() - start_perf) * 1000.0
            end_ns = time.time_ns()
            span = SpanRecord(
                trace_id=ctx.trace_id,
                span_id=ctx.span_id,
                parent_span_id=ctx.parent_span_id,
                name=f"dos.law.mcp.{tool_name}",
                start_time_unix_nano=start_ns,
                end_time_unix_nano=end_ns,
                attributes=attrs,
                status_code=STATUS_CODE_ERROR if is_error else STATUS_CODE_OK,
                status_message=status_message,
            )
            self._append_span(span)
            self.metrics.record(
                operation=tool_name,
                transport="mcp",
                duration_ms=duration_ms,
                is_error=is_error,
                insufficient_evidence=insufficient_evidence,
                risk_hold=risk_hold,
                procedure_drift_alert=bool(attrs.get("dos.law.procedure.drift_alert")),
            )

    # ---- Canonical REST v1 convenience methods (docs/openapi-v1.yaml) ----

    def search_laws(
        self,
        *,
        query: str,
        domains: Sequence[str] | None = None,
        as_of_date: str | None = None,
        min_tier: str | None = None,
        limit: int | None = None,
        parent_traceparent: str | None = None,
    ) -> Any:
        payload: dict[str, Any] = {"query": query}
        if domains is not None:
            payload["domains"] = list(domains)
        if as_of_date is not None:
            payload["as_of_date"] = as_of_date
        if min_tier is not None:
            payload["min_tier"] = min_tier
        if limit is not None:
            payload["limit"] = limit
        return self.request_rest(
            "search_laws",
            "POST",
            "/search",
            body=payload,
            parent_traceparent=parent_traceparent,
        )

    def get_article(
        self,
        *,
        node_uri: str,
        as_of_date: str | None = None,
        parent_traceparent: str | None = None,
    ) -> Any:
        return self.request_rest(
            "get_article",
            "GET",
            "/article",
            query={"node_uri": node_uri, "as_of_date": as_of_date},
            doc_uri=node_uri,
            parent_traceparent=parent_traceparent,
        )

    def check_effectiveness(
        self,
        *,
        doc_uri_or_node_uri: str,
        as_of_date: str,
        parent_traceparent: str | None = None,
    ) -> Any:
        return self.request_rest(
            "check_effectiveness",
            "POST",
            "/effectiveness",
            body={
                "doc_uri_or_node_uri": doc_uri_or_node_uri,
                "as_of_date": as_of_date,
            },
            doc_uri=doc_uri_or_node_uri,
            parent_traceparent=parent_traceparent,
        )

    def verify_citation(
        self,
        *,
        claim_text: str,
        cited_doc_number: str,
        cited_article: str | None = None,
        as_of_date: str | None = None,
        parent_traceparent: str | None = None,
    ) -> Any:
        payload: dict[str, Any] = {
            "claim_text": claim_text,
            "cited_doc_number": cited_doc_number,
        }
        if cited_article is not None:
            payload["cited_article"] = cited_article
        if as_of_date is not None:
            payload["as_of_date"] = as_of_date
        return self.request_rest(
            "verify_citation",
            "POST",
            "/citations/verify",
            body=payload,
            parent_traceparent=parent_traceparent,
        )

    def check_invoice_vendor_risk(
        self,
        *,
        tax_code: str,
        invoice_date: str,
        invoice_amount_vnd: float | None = None,
        same_day_total_vnd: float | None = None,
        invoice_type: str | None = None,
        parent_traceparent: str | None = None,
    ) -> Any:
        """Check invoice/vendor risk per ``CheckInvoiceVendorRiskRequest`` in OpenAPI v1."""
        payload: dict[str, Any] = {
            "tax_code": tax_code,
            "invoice_date": invoice_date,
        }
        if invoice_amount_vnd is not None:
            payload["invoice_amount_vnd"] = invoice_amount_vnd
        if same_day_total_vnd is not None:
            payload["same_day_total_vnd"] = same_day_total_vnd
        if invoice_type is not None:
            payload["invoice_type"] = invoice_type
        return self.request_rest(
            "check_invoice_vendor_risk",
            "POST",
            "/risk/invoice-check",
            body=payload,
            parent_traceparent=parent_traceparent,
        )

    def search_precedents(
        self,
        *,
        q: str | None = None,
        domain: str | None = None,
        limit: int | None = None,
        parent_traceparent: str | None = None,
    ) -> Any:
        return self.request_rest(
            "search_precedents",
            "GET",
            "/case-law",
            query={"q": q, "domain": domain, "limit": limit},
            parent_traceparent=parent_traceparent,
        )

    def get_precedent(
        self,
        *,
        slug: str,
        parent_traceparent: str | None = None,
    ) -> Any:
        cleaned_slug = slug.strip()
        if (
            not cleaned_slug
            or len(cleaned_slug) > _MAX_CASE_LAW_SLUG_LEN
            or not _CASE_LAW_SLUG_RE.match(cleaned_slug)
        ):
            raise ValueError(
                f"slug must be lowercase kebab-case ASCII (1..{_MAX_CASE_LAW_SLUG_LEN} chars)."
            )
        return self.request_rest(
            "get_precedent",
            "GET",
            f"/case-law/{cleaned_slug}",
            parent_traceparent=parent_traceparent,
        )

    def list_templates(
        self,
        *,
        q: str | None = None,
        domain: str | None = None,
        source_type: str | None = None,
        status: str | None = None,
        as_of_date: str | None = None,
        page: int | None = None,
        limit: int | None = None,
        parent_traceparent: str | None = None,
    ) -> Any:
        return self.request_rest(
            "list_templates",
            "GET",
            "/templates",
            query={
                "q": q,
                "domain": domain,
                "source_type": source_type,
                "status": status,
                "as_of_date": as_of_date,
                "page": page,
                "limit": limit,
            },
            parent_traceparent=parent_traceparent,
        )

    def get_template_by_id(
        self,
        *,
        template_id: str,
        as_of_date: str | None = None,
        parent_traceparent: str | None = None,
    ) -> Any:
        safe_id = urllib.parse.quote(template_id.strip(), safe=":")
        return self.request_rest(
            "get_template_by_id",
            "GET",
            f"/templates/{safe_id}",
            query={"as_of_date": as_of_date},
            parent_traceparent=parent_traceparent,
        )

    def search_hs_codes(
        self,
        *,
        q: str | None = None,
        chapter: str | None = None,
        level: int | None = None,
        regime: str | None = None,
        as_of: str | None = None,
        limit: int | None = None,
        parent_traceparent: str | None = None,
    ) -> Any:
        return self.request_rest(
            "search_hs_codes",
            "GET",
            "/hs-codes",
            query={
                "q": q,
                "chapter": chapter,
                "level": level,
                "regime": regime,
                "as_of": as_of,
                "limit": limit,
            },
            parent_traceparent=parent_traceparent,
        )

    def get_hs_code_detail(
        self,
        *,
        code: str,
        regime: str | None = None,
        as_of: str | None = None,
        parent_traceparent: str | None = None,
    ) -> Any:
        cleaned_code = code.strip().replace(".", "")
        if not _HS_CODE_RE.match(cleaned_code):
            raise ValueError("code must be a 2, 4, 6, or 8-digit HS code.")
        return self.request_rest(
            "get_hs_code_detail",
            "GET",
            f"/hs-codes/{cleaned_code}",
            query={"regime": regime, "as_of": as_of},
            parent_traceparent=parent_traceparent,
        )

    def calculate_hs_tariff(
        self,
        *,
        hs_code: str,
        cif_value: float,
        currency: str = "VND",
        regime: str = "MFN",
        as_of: str | None = None,
        parent_traceparent: str | None = None,
    ) -> Any:
        payload: dict[str, Any] = {
            "hs_code": hs_code,
            "cif_value": cif_value,
            "currency": currency,
            "regime": regime,
        }
        if as_of is not None:
            payload["as_of"] = as_of
        return self.request_rest(
            "calculate_hs_tariff",
            "POST",
            "/hs-codes/calculate",
            body=payload,
            parent_traceparent=parent_traceparent,
        )

    def search_procedures(
        self,
        *,
        q: str | None = None,
        level: str | None = None,
        agency_code: str | None = None,
        category: str | None = None,
        full_process: bool | None = None,
        page: int | None = None,
        page_size: int | None = None,
        parent_traceparent: str | None = None,
    ) -> Any:
        return self.request_rest(
            "search_procedures",
            "GET",
            "/procedures",
            query={
                "q": q,
                "level": level,
                "agency_code": agency_code,
                "category": category,
                "full_process": full_process,
                "page": page,
                "page_size": page_size,
            },
            parent_traceparent=parent_traceparent,
        )

    def get_procedure(
        self,
        *,
        code_or_slug: str,
        as_of_date: str | None = None,
        parent_traceparent: str | None = None,
    ) -> Any:
        safe_ref = urllib.parse.quote(code_or_slug.strip(), safe=".-_")
        return self.request_rest(
            "get_procedure",
            "GET",
            f"/procedures/{safe_ref}",
            query={"as_of_date": as_of_date},
            parent_traceparent=parent_traceparent,
        )

    def make_sdk_transport(
        self,
        *,
        transport_kind: str = "rest",
        parent_traceparent_provider: Callable[[], str | None] | None = None,
    ) -> Callable[[str, str, Mapping[str, str], bytes | None, float], Any]:
        """Return a drop-in ``HttpTransport`` for ``dos_law.DosLawClient`` or ``DosLawMcpClient``.

        Injects W3C ``traceparent`` on every outbound SDK request, applies the
        SSRF guard, maps REST/MCP routes to bounded-cardinality canonical
        operation names, and records ``dos.law.*`` spans & metrics without
        requiring any third-party packages.
        """
        SdkHttpResponse = namedtuple("SdkHttpResponse", ["status", "headers", "body"])

        def _instrumented_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> Any:
            parent_tp = (
                parent_traceparent_provider()
                if parent_traceparent_provider is not None
                else None
            )
            ctx = create_child_trace_context(parent_tp)
            req_headers = dict(headers)
            if not any(k.lower() == "traceparent" for k in req_headers):
                req_headers["traceparent"] = ctx.traceparent

            parsed_url = urllib.parse.urlsplit(url)
            operation = _infer_operation(method, parsed_url.path, transport_kind, body)
            attrs: dict[str, Any] = {
                "dos.law.operation": operation,
                "dos.law.transport": transport_kind,
                "http.request.method": method.upper(),
                "url.path": redact_text(parsed_url.path),
            }

            start_ns = time.time_ns()
            start_perf = time.perf_counter()
            is_error = False
            insufficient_evidence = False
            risk_hold = False
            status_message: str | None = None

            try:
                safe_url = validate_endpoint_url(url, label="sdk_request_url")
                req = urllib.request.Request(
                    safe_url, data=body, headers=req_headers, method=method
                )
                try:
                    with _NO_REDIRECT_OPENER.open(req, timeout=timeout) as resp:
                        status_code = int(resp.status)
                        resp_headers = {k.lower(): v for k, v in resp.headers.items()}
                        resp_bytes = resp.read()
                except urllib.error.HTTPError as exc:
                    try:
                        status_code = int(exc.code)
                        resp_headers = {k.lower(): v for k, v in exc.headers.items()}
                        resp_bytes = exc.read()
                    finally:
                        exc.close()

                attrs["http.response.status_code"] = status_code
                parsed_body = _parse_http_payload(
                    resp_bytes, resp_headers.get("content-type", "")
                )

                if transport_kind == "mcp" and isinstance(parsed_body, Mapping):
                    if "error" in parsed_body:
                        is_error = True
                        status_message = _format_redacted_error(
                            "MCP JSON-RPC error", parsed_body["error"]
                        )
                    else:
                        unwrapped, is_tool_error = _unwrap_mcp_tool_result(parsed_body)
                        sem_attrs, insufficient_evidence, risk_hold = (
                            _extract_semantic_signals(unwrapped)
                        )
                        attrs.update(sem_attrs)
                        if is_tool_error:
                            is_error = True
                            status_message = _format_redacted_error(
                                "MCP tool returned isError=true", unwrapped
                            )
                else:
                    sem_attrs, insufficient_evidence, risk_hold = (
                        _extract_semantic_signals(parsed_body)
                    )
                    attrs.update(sem_attrs)

                if status_code >= 400:
                    is_error = True
                    status_message = f"HTTP {status_code}"

                return SdkHttpResponse(
                    status=status_code,
                    headers=resp_headers,
                    body=resp_bytes,
                )
            except Exception as exc:
                is_error = True
                status_message = redact_text(f"{type(exc).__name__}: {exc}")
                raise
            finally:
                duration_ms = (time.perf_counter() - start_perf) * 1000.0
                end_ns = time.time_ns()
                self._append_span(
                    SpanRecord(
                        trace_id=ctx.trace_id,
                        span_id=ctx.span_id,
                        parent_span_id=ctx.parent_span_id,
                        name=f"dos.law.{operation}",
                        start_time_unix_nano=start_ns,
                        end_time_unix_nano=end_ns,
                        attributes=attrs,
                        status_code=STATUS_CODE_ERROR if is_error else STATUS_CODE_OK,
                        status_message=status_message,
                    )
                )
                self.metrics.record(
                    operation=operation,
                    transport=transport_kind,
                    duration_ms=duration_ms,
                    is_error=is_error,
                    insufficient_evidence=insufficient_evidence,
                    risk_hold=risk_hold,
                    procedure_drift_alert=bool(attrs.get("dos.law.procedure.drift_alert")),
                )

        return _instrumented_transport
