"""Zero-dependency LangGraph 22-tool stateful Vietnamese Legal Agent starter using dos-law.

Exposes all 22 canonical DOS Law MCP tools (17 Free-tier read-only + 5 Paid:
`check_obligations`, `assess_regulatory_impact`, `check_business_risk`,
`check_invoice_vendor_risk`, `subscribe_changes`; 21 Read-Only / 1 Write) via
`get_law_tool_definitions` and `execute_law_tool`, plus a `langchain-mcp-adapters`-
compatible Streamable HTTP MCP config builder (`build_langgraph_mcp_config`) targeting
`https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`).

Auto-upgrades cleanly to `langchain_core.tools.StructuredTool` and
`langgraph.graph.StateGraph` when installed, while remaining 100% runnable on
Python 3.11+ stdlib + `dos_law` with zero third-party runtime dependencies.

Enforces Vietnamese legal safety guardrails:
- Fail-closed abstention on `insufficient_evidence` or non-effective provisions
- `VBHN` non-operative consolidated document reference separation
- `HOLD` / `REFUSE` invoice & business vendor risk gating
- Strict official host & path validation (`anle.toaan.gov.vn` for precedents;
  `.gov.vn`/`vbpl.vn`/`quochoi.vn` for official templates; `curated:<slug>` +
  `/v1/law/templates/curated:<slug>/docx` for curated templates;
  `https://dichvucong.gov.vn/` for DVCQG administrative procedures; safe HTTPS
  provenance for Vietnam HS/FTA tariff lookups)
- Explicit human approval gate before calling `subscribe_changes`
- Mandatory `verify_citations_node` pre-answer citation verification gate
- Non-professional-advice disclaimer attached to every workflow response

Supports both:
- `--offline` (or `DOS_OFFLINE=1`): self-contained loopback mock HTTP demo
  (zero external dependencies, no API key required)
- live mode: `DOS_API_KEY="dos_sk_..."` against `https://api.dos.ai/v1/law`
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import inspect
import json
import os
import re
import sys
import threading
from typing import (
    Any,
    Callable,
    Literal,
    Mapping,
    Optional,
    Sequence,
    TypedDict,
)
import urllib.parse

from dos_law import (
    ANLE_SOURCE_URL_PREFIX,
    DEFAULT_BASE_URL,
    DEFAULT_MCP_URL,
    DVCQG_SOURCE_URL_PREFIX,
    MCP_PROTOCOL_VERSION,
    DosLawClient,
    LawToolName,
    execute_law_tool,
    get_law_tool_definitions,
    is_consolidated_legal_doc_ref,
    is_safe_hs_source_url,
    is_valid_case_law_slug,
    is_valid_curated_template_id,
    is_valid_docx_download_path,
    is_valid_dvcqg_source_url,
    is_valid_hs_code,
    is_valid_procedure_code_or_slug,
    is_valid_template_id,
    sanitize_official_gov_download_url,
)

DEFAULT_DOS_LAW_BASE_URL = DEFAULT_BASE_URL
DEFAULT_DOS_LAW_MCP_URL = DEFAULT_MCP_URL
OFFLINE_DEMO_API_KEY = "dos_sk_offline_demo"
DEFAULT_QUERY = "hóa đơn điện tử khởi tạo từ máy tính tiền"
DEFAULT_DOMAINS: tuple[str, ...] = ("tax", "e-invoices")
DEFAULT_AS_OF_DATE = "2025-12-31"
DEFAULT_CLAIM_TEXT = (
    "Hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu "
    "điện tử với cơ quan thuế."
)
DEFAULT_PRECEDENT_QUERY = "hợp đồng"
DEFAULT_TEMPLATE_QUERY = "hợp đồng lao động"
DEFAULT_HS_QUERY = "cà phê rang"
DEFAULT_PROCEDURE_QUERY = "đăng ký doanh nghiệp"
NON_PROFESSIONAL_ADVICE_DISCLAIMER = (
    "Thông tin tra cứu pháp luật, biểu thuế HS/FTA và thủ tục hành chính (TTHC) "
    "chỉ mang tính tham khảo tự động, không thay thế tư vấn của luật sư, đại lý thuế "
    "hoặc cơ quan hải quan/nhà nước có thẩm quyền."
)

EFFECTIVE_STATUSES: frozenset[str] = frozenset({"effective", "amended"})
RISK_GATE_ACTIONS: tuple[str, ...] = ("ALLOW", "HOLD", "REFUSE", "SKIPPED")

_ALLOW_TEMPORAL_VERDICTS: frozenset[str] = frozenset(
    {"no_notice_recorded_verify_directly"}
)
_HOLD_TEMPORAL_VERDICTS: frozenset[str] = frozenset(
    {
        "issued_before_notice",
        "seller_status_abnormal_date_unknown",
        "seller_status_unverified",
        "verification_required_unapproved_rule",
    }
)
_REFUSE_TEMPORAL_VERDICTS: frozenset[str] = frozenset(
    {
        "issued_during_adverse_notice_window",
        "seller_not_found",
    }
)
_ALLOW_OVERALL_STATUSES: frozenset[str] = frozenset({"no_adverse_record"})
_HOLD_OVERALL_STATUSES: frozenset[str] = frozenset({"status_unverified"})
_REFUSE_OVERALL_STATUSES: frozenset[str] = frozenset(
    {
        "tax_status_abnormal",
        "adverse_bulletin_recorded",
        "not_found",
    }
)
_RISK_SEVERITY: dict[str, int] = {"ALLOW": 1, "HOLD": 2, "REFUSE": 3}
_MAX_URL_LENGTH = 2048
_CONTROL_OR_WHITESPACE_RE = re.compile(r"[\x00-\x1f\x7f\s]")

_JSON_TYPE_MAP: dict[str, Any] = {
    "string": str,
    "integer": int,
    "number": float,
    "boolean": bool,
    "array": list[Any],
    "object": dict[str, Any],
}
_LOCAL_GRAPH_START = "__start__"
_LOCAL_GRAPH_END = "__end__"

RiskGateAction = Literal["ALLOW", "HOLD", "REFUSE", "SKIPPED"]


class LangGraphLegalState(TypedDict, total=False):
    """Typed LangGraph state flowing through the Vietnamese legal agent nodes."""

    query: str
    domains: list[str]
    as_of_date: str
    mode: str
    include_paid: bool
    tax_code: str | None
    invoice_date: str | None
    invoice_amount_vnd: float | None
    precedent_query: str | None
    template_query: str | None
    hs_query: str | None
    procedure_query: str | None
    subscribe_request: dict[str, Any] | None
    subscribe_approved: bool
    allow_partial_citation: bool

    search_pack: dict[str, Any]
    confidence: str
    abstained: bool
    abstention_reason: str | None
    operative_evidence: list[dict[str, Any]]
    consolidated_vbhn_references: list[dict[str, Any]]
    top_citation: str | None
    node_uri: str | None
    doc_number: str | None
    version_id: str | None
    official_url: str | None
    claim_text: str | None
    effectiveness_status: str | None

    risk_gate_action: RiskGateAction
    risk_assessment: dict[str, Any] | None

    precedents: list[dict[str, Any]]
    templates: list[dict[str, Any]]
    hs_tariffs: list[dict[str, Any]]
    procedures: list[dict[str, Any]]

    citation_verdict: str | None
    citation_verification: dict[str, Any] | None
    subscription_result: dict[str, Any] | None
    subscription_blocked: bool

    warnings: list[str]
    trace: list[str]
    disclaimer: str
    final_answer: str


def _module_available(module_name: str) -> bool:
    try:
        return importlib.util.find_spec(module_name) is not None
    except ModuleNotFoundError:
        return False


def _resolve_json_type(prop_spec: Mapping[str, Any]) -> Any:
    raw_type = prop_spec.get("type", "")
    if isinstance(raw_type, list):
        non_null = [t for t in raw_type if t != "null"]
        raw_type = non_null[0] if non_null else ""
    raw_type_str = str(raw_type)
    if raw_type_str == "array":
        items_spec = prop_spec.get("items")
        if isinstance(items_spec, Mapping):
            item_py_type = _JSON_TYPE_MAP.get(str(items_spec.get("type", "")))
            if item_py_type is not None:
                return list[item_py_type]
        return list[Any]
    return _JSON_TYPE_MAP.get(raw_type_str, Any)


def _parse_tool_input(
    tool_input: Mapping[str, Any] | str | None,
    kwargs: Mapping[str, Any],
) -> dict[str, Any]:
    if tool_input is None:
        parsed: Any = dict(kwargs)
    elif isinstance(tool_input, str):
        parsed = json.loads(tool_input.strip() or "{}")
        if isinstance(parsed, dict) and kwargs:
            parsed = {**parsed, **kwargs}
    elif isinstance(tool_input, Mapping):
        parsed = {**dict(tool_input), **kwargs}
    else:
        raise ValueError("LangGraph tool input must be a JSON object or mapping")

    if not isinstance(parsed, dict):
        raise ValueError("LangGraph tool input must be a JSON object")
    return parsed


def _extract_cited_article(node_uri: str | None) -> str | None:
    if not node_uri:
        return None
    match = re.search(r"/art-(\d+[a-z]?)", node_uri)
    if not match:
        return None
    return f"Điều {match.group(1)}"


def _format_abstain_payload(result: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "abstain": True,
        "confidence": "insufficient_evidence",
        "reason": "insufficient_evidence",
        "warnings": list(result.get("warnings") or []),
        "evidence": [],
    }


def _build_callable_signature(
    description: str,
    input_schema: Mapping[str, Any],
) -> tuple[inspect.Signature, dict[str, Any], str]:
    props = input_schema.get("properties") or {}
    required = set(input_schema.get("required") or [])
    ordered_names = [name for name in props if name in required] + [
        name for name in props if name not in required
    ]

    params: list[inspect.Parameter] = []
    annotations: dict[str, Any] = {"return": dict[str, Any]}
    arg_docs: list[str] = []

    for prop_name in ordered_names:
        prop_spec = props[prop_name]
        py_type = _resolve_json_type(prop_spec)
        prop_desc = str(prop_spec.get("description", "")).strip()
        if prop_name in required:
            params.append(
                inspect.Parameter(
                    prop_name,
                    inspect.Parameter.POSITIONAL_OR_KEYWORD,
                    annotation=py_type,
                )
            )
            annotations[prop_name] = py_type
        else:
            opt_type = Optional[py_type]
            params.append(
                inspect.Parameter(
                    prop_name,
                    inspect.Parameter.POSITIONAL_OR_KEYWORD,
                    default=None,
                    annotation=opt_type,
                )
            )
            annotations[prop_name] = opt_type
        if prop_desc:
            arg_docs.append(f"    {prop_name}: {prop_desc}")

    sig = inspect.Signature(parameters=params, return_annotation=dict[str, Any])
    doc = description.strip()
    if arg_docs:
        doc = f"{doc}\n\nArgs:\n" + "\n".join(arg_docs)
    return sig, annotations, doc


def build_langgraph_mcp_config(
    *,
    api_key: str | None = None,
    endpoint: str = DEFAULT_DOS_LAW_MCP_URL,
    protocol_version: str = MCP_PROTOCOL_VERSION,
    server_name: str = "dos_law",
    allow_loopback_http: bool = False,
) -> dict[str, dict[str, Any]]:
    """Build a `langchain-mcp-adapters` (`MultiServerMCPClient`) Streamable HTTP config.

    Targets `https://api.dos.ai/mcp/law` with `MCP-Protocol-Version: 2025-03-26`.
    When `api_key` is omitted, reads `DOS_API_KEY` from the environment or emits
    the `${DOS_API_KEY}` placeholder so no secret is ever hardcoded.
    """
    trimmed_endpoint = endpoint.strip()
    parsed = urllib.parse.urlsplit(trimmed_endpoint)
    is_loopback = parsed.hostname in ("127.0.0.1", "localhost", "::1")
    if parsed.scheme != "https":
        if not (allow_loopback_http and parsed.scheme == "http" and is_loopback):
            raise ValueError(
                "MCP endpoint must use https:// (set allow_loopback_http=True only for local loopback)."
            )
    if parsed.username is not None or parsed.password is not None:
        raise ValueError("MCP endpoint must not embed credentials in the URL.")
    if not parsed.hostname:
        raise ValueError("MCP endpoint must include a valid hostname.")
    if not server_name or not server_name.strip():
        raise ValueError("server_name must be a non-empty string.")

    resolved_key = (
        api_key.strip()
        if isinstance(api_key, str) and api_key.strip()
        else os.environ.get("DOS_API_KEY", "").strip() or "${DOS_API_KEY}"
    )

    return {
        server_name.strip(): {
            "transport": "streamable_http",
            "url": trimmed_endpoint,
            "headers": {
                "Authorization": f"Bearer {resolved_key}",
                "MCP-Protocol-Version": protocol_version,
                "Accept": "application/json, text/event-stream",
            },
        }
    }


def sanitize_official_precedent_url(raw_url: str | None) -> str | None:
    """Validate that a Case Law Precedent URL belongs strictly to `https://anle.toaan.gov.vn/`."""
    if not isinstance(raw_url, str):
        return None
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in raw_url):
        return None
    trimmed = raw_url.strip()
    if (
        not trimmed
        or len(trimmed) > _MAX_URL_LENGTH
        or _CONTROL_OR_WHITESPACE_RE.search(trimmed)
        or not trimmed.startswith(ANLE_SOURCE_URL_PREFIX)
    ):
        return None
    try:
        parsed = urllib.parse.urlsplit(trimmed)
        port = parsed.port
    except ValueError:
        return None
    if parsed.scheme != "https":
        return None
    if parsed.username is not None or parsed.password is not None:
        return None
    if port not in (None, 443):
        return None
    if parsed.hostname != "anle.toaan.gov.vn":
        return None
    return trimmed


def validate_precedent_record(record: Mapping[str, Any]) -> dict[str, Any] | None:
    """Return a sanitized precedent dict if `source_url` passes `anle.toaan.gov.vn` verification."""
    if not isinstance(record, Mapping):
        return None
    official_url = sanitize_official_precedent_url(record.get("source_url"))
    if official_url is None:
        return None
    out = dict(record)
    out["source_url"] = official_url
    return out


def validate_template_record(record: Mapping[str, Any]) -> dict[str, Any] | None:
    """Validate template official hosts (`.gov.vn`/`vbpl.vn`/`quochoi.vn`) or `curated:<slug>` DOCX path."""
    if not isinstance(record, Mapping):
        return None
    template_id = record.get("id")
    if not isinstance(template_id, str) or not is_valid_template_id(template_id):
        return None
    trimmed_id = template_id.strip()

    if is_valid_curated_template_id(trimmed_id):
        docx_path = record.get("docx_download_path")
        expected_path = f"/v1/law/templates/{trimmed_id}/docx"
        if (
            not isinstance(docx_path, str)
            or not is_valid_docx_download_path(docx_path)
            or docx_path.strip() != expected_path
        ):
            return None
        out = dict(record)
        for url_field in ("download_url", "source_url"):
            if out.get(url_field) is not None:
                safe_url = sanitize_official_gov_download_url(out[url_field])
                if safe_url is None:
                    return None
                out[url_field] = safe_url
        out["id"] = trimmed_id
        out["docx_download_path"] = expected_path
        return out

    raw_download_url = record.get("download_url")
    raw_source_url = record.get("source_url")
    safe_download = (
        sanitize_official_gov_download_url(raw_download_url)
        if raw_download_url is not None
        else None
    )
    safe_source = (
        sanitize_official_gov_download_url(raw_source_url)
        if raw_source_url is not None
        else None
    )
    # Fail closed if any provided URL fails official host validation or neither URL is present.
    if raw_download_url is not None and safe_download is None:
        return None
    if raw_source_url is not None and safe_source is None:
        return None
    if safe_download is None and safe_source is None:
        return None

    out = dict(record)
    out["id"] = trimmed_id
    if safe_download is not None:
        out["download_url"] = safe_download
    if safe_source is not None:
        out["source_url"] = safe_source
    return out


def validate_hs_tariff_record(record: Mapping[str, Any]) -> dict[str, Any] | None:
    """Validate Vietnam HS code (2/4/6/8 digits) and safe HTTPS Decree provenance."""
    if not isinstance(record, Mapping):
        return None
    code = record.get("code")
    if not isinstance(code, str) or not is_valid_hs_code(code):
        return None
    raw_source_url = record.get("source_url")
    if raw_source_url is not None:
        if not isinstance(raw_source_url, str) or not is_safe_hs_source_url(raw_source_url):
            return None
    out = dict(record)
    out["code"] = code.strip()
    return out


def validate_procedure_record(record: Mapping[str, Any]) -> dict[str, Any] | None:
    """Validate DVCQG TTHC procedure code/slug and strict `https://dichvucong.gov.vn/` provenance."""
    if not isinstance(record, Mapping):
        return None
    code_or_slug = record.get("procedure_code") or record.get("slug")
    if not isinstance(code_or_slug, str) or not is_valid_procedure_code_or_slug(
        code_or_slug
    ):
        return None
    source_url = record.get("source_url")
    if not isinstance(source_url, str) or not is_valid_dvcqg_source_url(source_url):
        return None
    out = dict(record)
    out["source_url"] = source_url.strip()
    return out


def evaluate_vendor_risk_gate(risk_payload: Mapping[str, Any] | None) -> RiskGateAction:
    """Evaluate canonical `check_invoice_vendor_risk` / `check_business_risk` payloads fail-closed.

    Aggregates maximum severity (`REFUSE > HOLD > ALLOW`) across `temporal_verdict`,
    `overall_status`, nested `business_risk_summary.overall_status`, `triggering_notices`,
    and `confirmed_signals`. Unknown or empty payloads fail closed to `"HOLD"`.
    """
    if not isinstance(risk_payload, Mapping):
        return "HOLD"

    decisions: list[RiskGateAction] = []

    def _record(action: RiskGateAction) -> None:
        decisions.append(action)

    # 1. Canonical InvoiceTemporalVerdict (`check_invoice_vendor_risk.temporal_verdict`)
    if "temporal_verdict" in risk_payload:
        raw_tv = risk_payload.get("temporal_verdict")
        tv = raw_tv.strip().lower() if isinstance(raw_tv, str) else ""
        if tv in _REFUSE_TEMPORAL_VERDICTS:
            _record("REFUSE")
        elif tv in _HOLD_TEMPORAL_VERDICTS:
            _record("HOLD")
        elif tv in _ALLOW_TEMPORAL_VERDICTS:
            _record("ALLOW")
        else:
            _record("HOLD")

    # 2. Canonical BusinessRiskOverallStatus (top-level & nested business_risk_summary)
    overall_sources: list[Mapping[str, Any]] = [risk_payload]
    summary = risk_payload.get("business_risk_summary")
    if isinstance(summary, Mapping):
        overall_sources.append(summary)
    elif summary is not None:
        _record("HOLD")

    for src in overall_sources:
        if "overall_status" in src:
            raw_status = src.get("overall_status")
            status = raw_status.strip().lower() if isinstance(raw_status, str) else ""
            if status in _REFUSE_OVERALL_STATUSES:
                _record("REFUSE")
            elif status in _HOLD_OVERALL_STATUSES:
                _record("HOLD")
            elif status in _ALLOW_OVERALL_STATUSES:
                _record("ALLOW")
            else:
                _record("HOLD")

        confirmed = src.get("confirmed_signals")
        if isinstance(confirmed, Sequence) and not isinstance(confirmed, (str, bytes)):
            if len(confirmed) > 0:
                _record("REFUSE")
        elif confirmed is not None:
            _record("HOLD")

    # 3. Triggering adverse tax notices (`check_invoice_vendor_risk.triggering_notices`)
    triggering = risk_payload.get("triggering_notices")
    if isinstance(triggering, Sequence) and not isinstance(triggering, (str, bytes)):
        if len(triggering) > 0:
            _record("REFUSE")
    elif triggering is not None:
        _record("HOLD")

    if not decisions:
        return "HOLD"

    return max(decisions, key=lambda act: _RISK_SEVERITY[act])


def validate_citation_verdict(
    verify_pack: Mapping[str, Any],
    *,
    cited_doc_number: str,
    allow_partial: bool = False,
) -> dict[str, Any]:
    """Fail closed unless `verify_citation` confirms existence, validity, and support."""
    if not isinstance(verify_pack, Mapping):
        raise RuntimeError(
            f"Citation verification failed closed: invalid payload doc={cited_doc_number}"
        )
    verdict = verify_pack.get("verdict")
    allowed_verdicts = (
        ("supported", "partially_supported") if allow_partial else ("supported",)
    )
    if (
        verdict not in allowed_verdicts
        or verify_pack.get("citation_exists") is not True
        or verify_pack.get("effective_on_date") is False
    ):
        raise RuntimeError(
            f"Citation verification failed closed: verdict={verdict} doc={cited_doc_number}"
        )
    return dict(verify_pack)


@dataclass(frozen=True)
class LangGraphLawTool:
    """Zero-dependency `StructuredTool`-compatible wrapper around `execute_law_tool`."""

    name: str
    description: str
    args_schema: dict[str, Any]
    tier: str
    read_only: bool
    func: Callable[..., dict[str, Any]]
    _client: DosLawClient
    _include_paid: bool
    _read_only_only: bool
    _approve_subscribe_changes: bool = False
    _approval_callback: Callable[[Mapping[str, Any]], bool] | None = None

    def _check_subscribe_approval(self, parsed: Mapping[str, Any]) -> None:
        if self.name != "subscribe_changes":
            return
        approved = self._approve_subscribe_changes
        if self._approval_callback is not None:
            approved = bool(self._approval_callback(dict(parsed)))
        if not approved:
            raise PermissionError(
                "Explicit human approval is required before calling subscribe_changes."
            )

    def invoke(
        self,
        tool_input: Mapping[str, Any] | str | None = None,
        /,
        **kwargs: Any,
    ) -> dict[str, Any]:
        """Execute the DOS Law tool synchronously and return a JSON-serializable dict."""
        parsed = _parse_tool_input(tool_input, kwargs)
        cleaned = {k: v for k, v in parsed.items() if v is not None}
        self._check_subscribe_approval(cleaned)
        result = execute_law_tool(
            self._client,
            self.name,
            cleaned,
            include_paid=self._include_paid,
            read_only_only=self._read_only_only,
        )
        if (
            self.name == "search_laws"
            and isinstance(result, Mapping)
            and result.get("confidence") == "insufficient_evidence"
        ):
            return _format_abstain_payload(result)
        return dict(result) if isinstance(result, Mapping) else {"result": result}

    async def ainvoke(
        self,
        tool_input: Mapping[str, Any] | str | None = None,
        /,
        **kwargs: Any,
    ) -> dict[str, Any]:
        """LangChain/LangGraph async `.ainvoke(...)`-compatible entrypoint."""
        return self.invoke(tool_input, **kwargs)

    def __call__(self, **kwargs: Any) -> dict[str, Any]:
        return self.invoke(kwargs)


def _make_tool_callable(
    defn: Mapping[str, Any],
    *,
    client: DosLawClient,
    include_paid: bool,
    read_only_only: bool,
    approve_subscribe_changes: bool,
    approval_callback: Callable[[Mapping[str, Any]], bool] | None,
) -> Callable[..., dict[str, Any]]:
    tool_name = str(defn["name"])
    sig, annotations, doc = _build_callable_signature(
        str(defn["description"]),
        defn["input_schema"],
    )

    def _tool_fn(*args: Any, **kwargs: Any) -> dict[str, Any]:
        bound = sig.bind(*args, **kwargs)
        bound.apply_defaults()
        cleaned = {k: v for k, v in bound.arguments.items() if v is not None}
        if tool_name == "subscribe_changes":
            approved = approve_subscribe_changes
            if approval_callback is not None:
                approved = bool(approval_callback(dict(cleaned)))
            if not approved:
                raise PermissionError(
                    "Explicit human approval is required before calling subscribe_changes."
                )
        result = execute_law_tool(
            client,
            tool_name,
            cleaned,
            include_paid=include_paid,
            read_only_only=read_only_only,
        )
        if (
            tool_name == "search_laws"
            and isinstance(result, Mapping)
            and result.get("confidence") == "insufficient_evidence"
        ):
            return _format_abstain_payload(result)
        return dict(result) if isinstance(result, Mapping) else {"result": result}

    _tool_fn.__name__ = tool_name
    _tool_fn.__qualname__ = tool_name
    _tool_fn.__doc__ = doc
    _tool_fn.__annotations__ = annotations
    _tool_fn.__signature__ = sig  # type: ignore[attr-defined]
    return _tool_fn


def _try_upgrade_to_structured_tool(wrapper: LangGraphLawTool) -> Any | None:
    if not _module_available("langchain_core"):
        return None
    try:
        from langchain_core.tools import StructuredTool  # type: ignore[import-not-found]
    except ImportError:
        return None

    return StructuredTool.from_function(
        func=wrapper.func,
        name=wrapper.name,
        description=wrapper.description,
        args_schema=wrapper.args_schema,
    )


def _tool_name(tool: Any) -> str:
    if getattr(tool, "name", None):
        return str(tool.name)
    func = getattr(tool, "func", None)
    if func is not None and getattr(func, "__name__", None):
        return str(func.__name__)
    raise ValueError(f"Unable to determine LangGraph tool name for {tool!r}")


def _invoke_tool(tool: Any, arguments: Mapping[str, Any]) -> dict[str, Any]:
    if hasattr(tool, "invoke"):
        raw = tool.invoke(dict(arguments))
    elif hasattr(tool, "func"):
        raw = tool.func(**dict(arguments))
    else:
        raw = tool(**dict(arguments))
    if isinstance(raw, str):
        raw = json.loads(raw)
    if not isinstance(raw, Mapping):
        raise RuntimeError(f"Unexpected LangGraph tool response: {raw!r}")
    return dict(raw)


def build_langgraph_law_tools(
    client: DosLawClient,
    *,
    include_paid: bool = False,
    read_only_only: bool = False,
    names: Sequence[LawToolName] | None = None,
    approve_subscribe_changes: bool = False,
    approval_callback: Callable[[Mapping[str, Any]], bool] | None = None,
    prefer_langchain_core: bool = True,
) -> tuple[list[Any], str]:
    """Build LangGraph / LangChain tools for all canonical DOS Law MCP tools.

    Returns `(tools, backend_name)`.
    - `include_paid=False`: 17 Free-tier read-only tools.
    - `include_paid=True, read_only_only=True`: 21 read-only tools.
    - `include_paid=True, read_only_only=False`: all 22 canonical MCP tools.
    `subscribe_changes` always requires explicit human approval (`approve_subscribe_changes=True`
    or an `approval_callback` returning `True`).
    """
    definitions = get_law_tool_definitions(
        include_paid=include_paid,
        read_only_only=read_only_only,
        names=names,
    )

    tools: list[Any] = []
    upgraded_count = 0
    for defn in definitions:
        fn = _make_tool_callable(
            defn,
            client=client,
            include_paid=include_paid,
            read_only_only=read_only_only,
            approve_subscribe_changes=approve_subscribe_changes,
            approval_callback=approval_callback,
        )
        wrapper = LangGraphLawTool(
            name=defn["name"],
            description=defn["description"],
            args_schema=defn["input_schema"],
            tier=defn["tier"],
            read_only=defn["read_only"],
            func=fn,
            _client=client,
            _include_paid=include_paid,
            _read_only_only=read_only_only,
            _approve_subscribe_changes=approve_subscribe_changes,
            _approval_callback=approval_callback,
        )
        upgraded = (
            _try_upgrade_to_structured_tool(wrapper) if prefer_langchain_core else None
        )
        if upgraded is not None:
            tools.append(upgraded)
            upgraded_count += 1
        else:
            tools.append(wrapper)

    backend = (
        "langchain_core.tools.StructuredTool"
        if tools and upgraded_count == len(tools)
        else "LangGraphLawTool (zero-dep StructuredTool-compatible)"
    )
    return tools, backend


# ---------------------------------------------------------------------------
# Stateful Multi-Node Vietnamese Legal Agent Nodes
# ---------------------------------------------------------------------------


def research_laws_node(
    state: LangGraphLegalState,
    *,
    tools_by_name: Mapping[str, Any],
) -> dict[str, Any]:
    """Node 1: Hybrid legal search with fail-closed `insufficient_evidence` handling."""
    query = str(state.get("query") or DEFAULT_QUERY)
    domains = list(state.get("domains") or DEFAULT_DOMAINS)
    as_of_date = str(state.get("as_of_date") or DEFAULT_AS_OF_DATE)
    trace = list(state.get("trace") or []) + ["research_laws"]
    warnings = list(state.get("warnings") or [])

    search_pack = _invoke_tool(
        tools_by_name["search_laws"],
        {
            "query": query,
            "domains": domains,
            "as_of_date": as_of_date,
            "min_tier": "silver",
            "limit": 5,
        },
    )
    confidence = str(search_pack.get("confidence") or "insufficient_evidence")
    evidence = search_pack.get("evidence") or []
    warnings.extend(str(w) for w in (search_pack.get("warnings") or []))

    if search_pack.get("abstain") or confidence == "insufficient_evidence" or not evidence:
        return {
            "search_pack": search_pack,
            "confidence": "insufficient_evidence",
            "abstained": True,
            "abstention_reason": "insufficient_evidence",
            "operative_evidence": [],
            "consolidated_vbhn_references": [],
            "warnings": warnings,
            "trace": trace,
        }

    return {
        "search_pack": search_pack,
        "confidence": confidence,
        "abstained": False,
        "abstention_reason": None,
        "warnings": warnings,
        "trace": trace,
    }


def vbhn_and_risk_guard_node(
    state: LangGraphLegalState,
    *,
    tools_by_name: Mapping[str, Any],
) -> dict[str, Any]:
    """Node 2: Separate non-operative VBHN references, check effectiveness, and enforce vendor risk gate."""
    as_of_date = str(state.get("as_of_date") or DEFAULT_AS_OF_DATE)
    query = str(state.get("query") or DEFAULT_QUERY)
    trace = list(state.get("trace") or []) + ["vbhn_and_risk_guard"]
    warnings = list(state.get("warnings") or [])
    abstained = bool(state.get("abstained", False))
    abstention_reason = state.get("abstention_reason")
    confidence = str(state.get("confidence") or "insufficient_evidence")

    raw_evidence = list((state.get("search_pack") or {}).get("evidence") or [])
    operative_evidence: list[dict[str, Any]] = []
    vbhn_references: list[dict[str, Any]] = []

    for item in raw_evidence:
        if not isinstance(item, Mapping):
            continue
        item_uri = item.get("node_uri") or item.get("doc_uri")
        item_doc_number = item.get("doc_number")
        if is_consolidated_legal_doc_ref(
            doc_uri=str(item_uri) if item_uri is not None else None,
            doc_number=str(item_doc_number) if item_doc_number is not None else None,
        ):
            vbhn_references.append(
                {
                    **dict(item),
                    "reference_only": True,
                    "operative_legal_authority": False,
                }
            )
        else:
            operative_evidence.append(dict(item))

    if vbhn_references:
        warnings.append(
            f"Separated {len(vbhn_references)} VBHN consolidated reference(s); "
            "VBHN texts are non-operative references and excluded from primary citations."
        )

    # Vendor / invoice risk gate (Paid tier when tax_code is supplied).
    risk_gate_action: RiskGateAction = "SKIPPED"
    risk_assessment: dict[str, Any] | None = None
    tax_code = state.get("tax_code")
    invoice_date = state.get("invoice_date")
    if tax_code:
        if invoice_date and "check_invoice_vendor_risk" in tools_by_name:
            risk_args: dict[str, Any] = {
                "tax_code": tax_code,
                "invoice_date": invoice_date,
            }
            if state.get("invoice_amount_vnd") is not None:
                risk_args["invoice_amount_vnd"] = state["invoice_amount_vnd"]
            risk_assessment = _invoke_tool(
                tools_by_name["check_invoice_vendor_risk"], risk_args
            )
            risk_gate_action = evaluate_vendor_risk_gate(risk_assessment)
        elif "check_business_risk" in tools_by_name:
            risk_assessment = _invoke_tool(
                tools_by_name["check_business_risk"],
                {"tax_code": tax_code},
            )
            risk_gate_action = evaluate_vendor_risk_gate(risk_assessment)
        else:
            risk_gate_action = "HOLD"
            warnings.append(
                "Vendor tax_code supplied but paid risk tools are not enabled; holding for review."
            )

    if risk_gate_action == "REFUSE":
        warnings.append("Invoice/vendor risk gate returned REFUSE; blocking legal clearance.")
        return {
            "abstained": True,
            "abstention_reason": "risk_gate_refuse",
            "confidence": confidence,
            "operative_evidence": operative_evidence,
            "consolidated_vbhn_references": vbhn_references,
            "risk_gate_action": risk_gate_action,
            "risk_assessment": risk_assessment,
            "node_uri": None,
            "doc_number": None,
            "version_id": None,
            "official_url": None,
            "claim_text": None,
            "effectiveness_status": None,
            "warnings": warnings,
            "trace": trace,
        }

    if risk_gate_action == "HOLD":
        warnings.append("Invoice/vendor risk gate returned HOLD; pausing for human review.")
        return {
            "abstained": True,
            "abstention_reason": "risk_gate_hold",
            "confidence": confidence,
            "operative_evidence": operative_evidence,
            "consolidated_vbhn_references": vbhn_references,
            "risk_gate_action": risk_gate_action,
            "risk_assessment": risk_assessment,
            "node_uri": None,
            "doc_number": None,
            "version_id": None,
            "official_url": None,
            "claim_text": None,
            "effectiveness_status": None,
            "warnings": warnings,
            "trace": trace,
        }

    if abstained or not operative_evidence:
        reason = (
            abstention_reason
            if abstained and abstention_reason
            else (
                "only_vbhn_non_operative_references"
                if vbhn_references
                else "insufficient_evidence"
            )
        )
        return {
            "abstained": True,
            "abstention_reason": reason,
            "confidence": "insufficient_evidence",
            "operative_evidence": operative_evidence,
            "consolidated_vbhn_references": vbhn_references,
            "risk_gate_action": risk_gate_action,
            "risk_assessment": risk_assessment,
            "node_uri": None,
            "doc_number": None,
            "version_id": None,
            "official_url": None,
            "claim_text": None,
            "effectiveness_status": None,
            "warnings": warnings,
            "trace": trace,
        }

    top = operative_evidence[0]
    node_uri = top.get("node_uri")
    doc_number = top.get("doc_number")
    version_id = top.get("version_id")
    raw_official_url = top.get("official_url")
    official_url = sanitize_official_gov_download_url(
        str(raw_official_url) if raw_official_url is not None else None
    )
    if raw_official_url is not None and official_url is None:
        warnings.append(
            "Dropped untrusted official_url from evidence item (failed official .gov.vn/vbpl.vn/quochoi.vn host check)."
        )
    claim_text = top.get("excerpt") or query

    if not node_uri or not doc_number:
        return {
            "abstained": True,
            "abstention_reason": "insufficient_evidence",
            "confidence": "insufficient_evidence",
            "operative_evidence": operative_evidence,
            "consolidated_vbhn_references": vbhn_references,
            "risk_gate_action": risk_gate_action,
            "risk_assessment": risk_assessment,
            "node_uri": None,
            "doc_number": None,
            "version_id": None,
            "official_url": None,
            "claim_text": None,
            "effectiveness_status": None,
            "warnings": warnings,
            "trace": trace,
        }

    article_pack = _invoke_tool(
        tools_by_name["get_article"],
        {"node_uri": node_uri, "as_of_date": as_of_date},
    )
    article_evidence = (article_pack.get("evidence_pack") or {}).get("evidence") or []
    if article_evidence and isinstance(article_evidence[0], Mapping):
        claim_text = article_evidence[0].get("excerpt") or claim_text

    eff_pack = _invoke_tool(
        tools_by_name["check_effectiveness"],
        {"doc_uri_or_node_uri": node_uri, "as_of_date": as_of_date},
    )
    effectiveness_status = eff_pack.get("effectiveness_status")
    is_effective = effectiveness_status in EFFECTIVE_STATUSES

    return {
        "abstained": not is_effective,
        "abstention_reason": (
            None if is_effective else f"effectiveness_status={effectiveness_status}"
        ),
        "confidence": confidence if is_effective else "insufficient_evidence",
        "operative_evidence": operative_evidence,
        "consolidated_vbhn_references": vbhn_references,
        "risk_gate_action": risk_gate_action,
        "risk_assessment": risk_assessment,
        "node_uri": node_uri if is_effective else None,
        "doc_number": doc_number if is_effective else None,
        "version_id": version_id if is_effective else None,
        "official_url": official_url if is_effective else None,
        "claim_text": claim_text if is_effective else None,
        "effectiveness_status": effectiveness_status,
        "warnings": warnings,
        "trace": trace,
    }


def precedents_and_templates_node(
    state: LangGraphLegalState,
    *,
    tools_by_name: Mapping[str, Any],
) -> dict[str, Any]:
    """Node 3: Enrich with Supreme Court Precedents & Legal Templates under strict host/path guards."""
    as_of_date = str(state.get("as_of_date") or DEFAULT_AS_OF_DATE)
    trace = list(state.get("trace") or []) + ["precedents_and_templates"]
    warnings = list(state.get("warnings") or [])
    verified_precedents: list[dict[str, Any]] = []
    verified_templates: list[dict[str, Any]] = []
    verified_hs_tariffs: list[dict[str, Any]] = []
    verified_procedures: list[dict[str, Any]] = []

    precedent_query = state.get("precedent_query")
    if precedent_query and "search_precedents" in tools_by_name:
        prec_search = _invoke_tool(
            tools_by_name["search_precedents"],
            {"q": precedent_query, "status": "active", "limit": 3},
        )
        for item in prec_search.get("items") or prec_search.get("precedents") or []:
            if not isinstance(item, Mapping):
                continue
            slug = item.get("slug")
            detail: Mapping[str, Any] = item
            if slug is not None:
                if not isinstance(slug, str) or not is_valid_case_law_slug(slug):
                    warnings.append(
                        f"Dropped precedent '{slug}': invalid case-law slug format."
                    )
                    continue
                if "get_precedent" in tools_by_name:
                    detail = _invoke_tool(
                        tools_by_name["get_precedent"], {"slug": slug.strip()}
                    )
            sanitized = validate_precedent_record(detail)
            if sanitized is not None:
                verified_precedents.append(sanitized)
            else:
                warnings.append(
                    f"Dropped precedent '{slug or 'unknown'}': source_url failed official anle.toaan.gov.vn verification."
                )

    template_query = state.get("template_query")
    if template_query and "search_templates" in tools_by_name:
        tmpl_search = _invoke_tool(
            tools_by_name["search_templates"],
            {"q": template_query, "as_of_date": as_of_date, "limit": 3},
        )
        for item in tmpl_search.get("items") or tmpl_search.get("templates") or []:
            if not isinstance(item, Mapping):
                continue
            tmpl_id = item.get("id")
            detail = item
            if tmpl_id is not None:
                if not isinstance(tmpl_id, str) or not is_valid_template_id(tmpl_id):
                    warnings.append(
                        f"Dropped template '{tmpl_id}': invalid canonical template ID."
                    )
                    continue
                if "get_template" in tools_by_name:
                    detail = _invoke_tool(
                        tools_by_name["get_template"],
                        {"id": tmpl_id.strip(), "as_of_date": as_of_date},
                    )
            sanitized = validate_template_record(detail)
            if sanitized is not None:
                verified_templates.append(sanitized)
            else:
                warnings.append(
                    f"Dropped template '{tmpl_id or 'unknown'}': failed official host or curated:<slug> DOCX path verification."
                )

    hs_query = state.get("hs_query")
    if hs_query and "search_hs_codes" in tools_by_name:
        hs_search = _invoke_tool(
            tools_by_name["search_hs_codes"],
            {"query": hs_query, "as_of": as_of_date, "limit": 2},
        )
        for item in hs_search.get("items") or []:
            if not isinstance(item, Mapping):
                continue
            hs_code = item.get("code")
            detail: Mapping[str, Any] = item
            if hs_code is not None:
                if not isinstance(hs_code, str) or not is_valid_hs_code(hs_code):
                    warnings.append(
                        f"Dropped HS code '{hs_code}': invalid 2/4/6/8-digit HS code format."
                    )
                    continue
                if "get_hs_tariff" in tools_by_name:
                    detail = _invoke_tool(
                        tools_by_name["get_hs_tariff"],
                        {"hs_code": hs_code.strip(), "as_of": as_of_date},
                    )
            sanitized_hs = validate_hs_tariff_record(detail)
            if sanitized_hs is not None:
                verified_hs_tariffs.append(sanitized_hs)
            else:
                warnings.append(
                    f"Dropped HS tariff '{hs_code or 'unknown'}': failed safe HS code or HTTPS provenance verification."
                )

    procedure_query = state.get("procedure_query")
    if procedure_query and "search_procedures" in tools_by_name:
        proc_search = _invoke_tool(
            tools_by_name["search_procedures"],
            {"q": procedure_query, "page_size": 2},
        )
        for item in proc_search.get("items") or []:
            if not isinstance(item, Mapping):
                continue
            proc_code = item.get("procedure_code") or item.get("slug")
            detail = item
            if proc_code is not None:
                if not isinstance(proc_code, str) or not is_valid_procedure_code_or_slug(
                    proc_code
                ):
                    warnings.append(
                        f"Dropped procedure '{proc_code}': invalid canonical DVCQG code or slug."
                    )
                    continue
                if "get_procedure" in tools_by_name:
                    detail = _invoke_tool(
                        tools_by_name["get_procedure"],
                        {"code_or_slug": proc_code.strip(), "as_of_date": as_of_date},
                    )
            sanitized_proc = validate_procedure_record(detail)
            if sanitized_proc is not None:
                if sanitized_proc.get("has_drift_alert") is True:
                    warnings.append(
                        f"TTHC legal-basis drift alert on procedure '{sanitized_proc.get('procedure_code') or proc_code}'; verify linked statutes before filing."
                    )
                verified_procedures.append(sanitized_proc)
            else:
                warnings.append(
                    f"Dropped procedure '{proc_code or 'unknown'}': source_url failed official {DVCQG_SOURCE_URL_PREFIX} verification."
                )

    return {
        "precedents": verified_precedents,
        "templates": verified_templates,
        "hs_tariffs": verified_hs_tariffs,
        "procedures": verified_procedures,
        "warnings": warnings,
        "trace": trace,
    }


def verify_citations_node(
    state: LangGraphLegalState,
    *,
    tools_by_name: Mapping[str, Any],
) -> dict[str, Any]:
    """Node 4 (Mandatory Pre-Answer Gate): Verify citations fail-closed & gate `subscribe_changes`."""
    as_of_date = str(state.get("as_of_date") or DEFAULT_AS_OF_DATE)
    trace = list(state.get("trace") or []) + ["verify_citations"]
    warnings = list(state.get("warnings") or [])
    risk_gate_action: RiskGateAction = state.get("risk_gate_action") or "SKIPPED"
    subscribe_request = state.get("subscribe_request")
    has_subscribe_request = isinstance(subscribe_request, Mapping) and bool(
        subscribe_request
    )

    doc_number = state.get("doc_number")
    node_uri = state.get("node_uri")
    if (
        state.get("abstained")
        or risk_gate_action in ("HOLD", "REFUSE")
        or not doc_number
        or not node_uri
    ):
        reason = state.get("abstention_reason") or "insufficient_evidence"
        if has_subscribe_request:
            warnings.append(
                f"Blocked subscribe_changes: workflow abstained ({reason}) before subscription clearance."
            )
        return {
            "abstained": True,
            "top_citation": None,
            "citation_verdict": None,
            "citation_verification": None,
            "subscription_result": None,
            "subscription_blocked": has_subscribe_request,
            "warnings": warnings,
            "trace": trace,
            "disclaimer": NON_PROFESSIONAL_ADVICE_DISCLAIMER,
            "final_answer": (
                f"Abstained ({reason}): no verified effective Vietnamese legal "
                f"provision cleared safety and grounding gates as of {as_of_date}."
            ),
        }

    verify_args: dict[str, Any] = {
        "claim_text": str(state.get("claim_text") or DEFAULT_CLAIM_TEXT),
        "cited_doc_number": str(doc_number),
        "as_of_date": as_of_date,
    }
    cited_article = _extract_cited_article(str(node_uri))
    if cited_article is not None:
        verify_args["cited_article"] = cited_article

    raw_verify = _invoke_tool(tools_by_name["verify_citation"], verify_args)
    verified = validate_citation_verdict(
        raw_verify,
        cited_doc_number=str(doc_number),
        allow_partial=bool(state.get("allow_partial_citation", False)),
    )

    # Explicit human approval gate for subscribe_changes (only after verification clears).
    subscription_result: dict[str, Any] | None = None
    subscription_blocked = False
    if has_subscribe_request:
        if state.get("subscribe_approved") is not True:
            subscription_blocked = True
            warnings.append(
                "Blocked subscribe_changes: explicit human approval (subscribe_approved=True) is required."
            )
        elif "subscribe_changes" not in tools_by_name:
            subscription_blocked = True
            warnings.append(
                "Blocked subscribe_changes: paid write tool is not enabled in this toolset."
            )
        else:
            subscription_result = _invoke_tool(
                tools_by_name["subscribe_changes"], subscribe_request
            )

    verdict = str(verified["verdict"])
    top_citation = f"{doc_number} ({node_uri})"
    vbhn_count = len(state.get("consolidated_vbhn_references") or [])
    vbhn_note = (
        f" Separated {vbhn_count} non-operative VBHN reference(s)."
        if vbhn_count
        else ""
    )
    safe_official_url = sanitize_official_gov_download_url(
        str(state.get("official_url")) if state.get("official_url") is not None else None
    )

    return {
        "abstained": False,
        "top_citation": top_citation,
        "citation_verdict": verdict,
        "citation_verification": verified,
        "subscription_result": subscription_result,
        "subscription_blocked": subscription_blocked,
        "warnings": warnings,
        "trace": trace,
        "disclaimer": NON_PROFESSIONAL_ADVICE_DISCLAIMER,
        "final_answer": (
            f"Verified ({verdict}): {doc_number} ({node_uri}) is "
            f"{state.get('effectiveness_status')} as of {as_of_date} "
            f"[version_id={state.get('version_id')}]. "
            f"Official source: {safe_official_url or 'unverified'}.{vbhn_note}"
        ),
    }


def _route_after_guard(state: LangGraphLegalState) -> str:
    if state.get("abstained") or state.get("risk_gate_action") in ("HOLD", "REFUSE"):
        return "verify_citations"
    return "precedents_and_templates"


# ---------------------------------------------------------------------------
# Zero-Dependency StateGraph-Compatible Runner + Optional LangGraph Upgrade
# ---------------------------------------------------------------------------


class CompiledLocalStateGraph:
    """Compiled zero-dependency graph with `.invoke(state)` and `await .ainvoke(state)`."""

    def __init__(
        self,
        *,
        nodes: Mapping[str, Callable[[LangGraphLegalState], Mapping[str, Any]]],
        edges: Mapping[str, str],
        conditional_edges: Mapping[
            str, tuple[Callable[[LangGraphLegalState], str], Mapping[str, str]]
        ],
        entry_point: str,
    ) -> None:
        self._nodes = dict(nodes)
        self._edges = dict(edges)
        self._conditional_edges = dict(conditional_edges)
        self._entry_point = entry_point

    def invoke(self, initial_state: Mapping[str, Any]) -> LangGraphLegalState:
        state: dict[str, Any] = dict(initial_state)
        current = self._entry_point
        steps = 0
        max_steps = 32
        while current != _LOCAL_GRAPH_END:
            steps += 1
            if steps > max_steps:
                raise RuntimeError("LangGraph workflow exceeded maximum step limit.")
            node_fn = self._nodes[current]
            update = node_fn(state)  # type: ignore[arg-type]
            if isinstance(update, Mapping):
                state.update(update)
            if current in self._conditional_edges:
                router_fn, path_map = self._conditional_edges[current]
                route_key = router_fn(state)  # type: ignore[arg-type]
                current = path_map.get(route_key, route_key)
            else:
                current = self._edges.get(current, _LOCAL_GRAPH_END)
        return state  # type: ignore[return-value]

    async def ainvoke(self, initial_state: Mapping[str, Any]) -> LangGraphLegalState:
        return self.invoke(initial_state)


class LocalStateGraph:
    """Zero-dependency `langgraph.graph.StateGraph`-compatible builder."""

    def __init__(self, state_schema: Any) -> None:
        self.state_schema = state_schema
        self._nodes: dict[str, Callable[[LangGraphLegalState], Mapping[str, Any]]] = {}
        self._edges: dict[str, str] = {}
        self._conditional_edges: dict[
            str, tuple[Callable[[LangGraphLegalState], str], Mapping[str, str]]
        ] = {}
        self._entry_point: str | None = None

    def add_node(
        self,
        name: str,
        action: Callable[[LangGraphLegalState], Mapping[str, Any]],
    ) -> None:
        self._nodes[name] = action

    def add_edge(self, source: str, target: str) -> None:
        if source == _LOCAL_GRAPH_START:
            self._entry_point = target
        else:
            self._edges[source] = target

    def add_conditional_edges(
        self,
        source: str,
        path: Callable[[LangGraphLegalState], str],
        path_map: Mapping[str, str] | None = None,
    ) -> None:
        self._conditional_edges[source] = (path, dict(path_map or {}))

    def set_entry_point(self, name: str) -> None:
        self._entry_point = name

    def set_finish_point(self, name: str) -> None:
        self._edges[name] = _LOCAL_GRAPH_END

    def compile(self) -> CompiledLocalStateGraph:
        if self._entry_point is None:
            raise ValueError("LocalStateGraph requires an entry point before compile().")
        return CompiledLocalStateGraph(
            nodes=self._nodes,
            edges=self._edges,
            conditional_edges=self._conditional_edges,
            entry_point=self._entry_point,
        )


def _try_import_langgraph() -> tuple[Any, Any, Any] | None:
    if not _module_available("langgraph"):
        return None
    try:
        from langgraph.graph import END, START, StateGraph  # type: ignore[import-not-found]
    except ImportError:
        return None
    return StateGraph, START, END


def build_langgraph_workflow(
    client: DosLawClient,
    *,
    include_paid: bool = False,
    read_only_only: bool = False,
    approve_subscribe_changes: bool = False,
    approval_callback: Callable[[Mapping[str, Any]], bool] | None = None,
    prefer_langgraph: bool = True,
    prefer_langchain_core: bool = True,
) -> tuple[Any, dict[str, Any]]:
    """Build and compile the multi-node Vietnamese Legal Agent LangGraph workflow.

    Returns `(compiled_graph, metadata)` where `metadata` reports `graph_backend`,
    `tool_backend`, `tool_names`, and `mcp_config`.
    """
    tools, tool_backend = build_langgraph_law_tools(
        client,
        include_paid=include_paid,
        read_only_only=read_only_only,
        approve_subscribe_changes=approve_subscribe_changes,
        approval_callback=approval_callback,
        prefer_langchain_core=prefer_langchain_core,
    )
    tools_by_name = {_tool_name(t): t for t in tools}

    def _research(state: LangGraphLegalState) -> dict[str, Any]:
        return research_laws_node(state, tools_by_name=tools_by_name)

    def _guard(state: LangGraphLegalState) -> dict[str, Any]:
        return vbhn_and_risk_guard_node(state, tools_by_name=tools_by_name)

    def _enrich(state: LangGraphLegalState) -> dict[str, Any]:
        return precedents_and_templates_node(state, tools_by_name=tools_by_name)

    def _verify(state: LangGraphLegalState) -> dict[str, Any]:
        return verify_citations_node(state, tools_by_name=tools_by_name)

    lg_imports = _try_import_langgraph() if prefer_langgraph else None
    if lg_imports is not None:
        state_graph_cls, start_sentinel, end_sentinel = lg_imports
        graph_backend = "langgraph.graph.StateGraph"
    else:
        state_graph_cls = LocalStateGraph
        start_sentinel = _LOCAL_GRAPH_START
        end_sentinel = _LOCAL_GRAPH_END
        graph_backend = "LocalStateGraph (zero-dep StateGraph-compatible)"

    builder = state_graph_cls(LangGraphLegalState)
    builder.add_node("research_laws", _research)
    builder.add_node("vbhn_and_risk_guard", _guard)
    builder.add_node("precedents_and_templates", _enrich)
    builder.add_node("verify_citations", _verify)

    builder.add_edge(start_sentinel, "research_laws")
    builder.add_edge("research_laws", "vbhn_and_risk_guard")
    builder.add_conditional_edges(
        "vbhn_and_risk_guard",
        _route_after_guard,
        {
            "precedents_and_templates": "precedents_and_templates",
            "verify_citations": "verify_citations",
        },
    )
    builder.add_edge("precedents_and_templates", "verify_citations")
    builder.add_edge("verify_citations", end_sentinel)

    compiled = builder.compile()
    metadata = {
        "graph_backend": graph_backend,
        "tool_backend": tool_backend,
        "tool_names": [_tool_name(t) for t in tools],
        "nodes": [
            "research_laws",
            "vbhn_and_risk_guard",
            "precedents_and_templates",
            "verify_citations",
        ],
        "mcp_config": build_langgraph_mcp_config(api_key="${DOS_API_KEY}"),
    }
    return compiled, metadata


def run_langgraph_legal_workflow(
    client: DosLawClient,
    *,
    mode: str,
    include_paid: bool = False,
    query: str = DEFAULT_QUERY,
    domains: Sequence[str] = DEFAULT_DOMAINS,
    as_of_date: str = DEFAULT_AS_OF_DATE,
    tax_code: str | None = None,
    invoice_date: str | None = None,
    invoice_amount_vnd: float | None = None,
    precedent_query: str | None = DEFAULT_PRECEDENT_QUERY,
    template_query: str | None = DEFAULT_TEMPLATE_QUERY,
    hs_query: str | None = None,
    procedure_query: str | None = None,
    subscribe_request: Mapping[str, Any] | None = None,
    subscribe_approved: bool = False,
    prefer_langgraph: bool = True,
    prefer_langchain_core: bool = True,
) -> dict[str, Any]:
    """Execute the stateful multi-node Vietnamese Legal Agent LangGraph workflow."""
    compiled, metadata = build_langgraph_workflow(
        client,
        include_paid=include_paid,
        approve_subscribe_changes=subscribe_approved,
        prefer_langgraph=prefer_langgraph,
        prefer_langchain_core=prefer_langchain_core,
    )

    # Verify Free-mode policy blocks paid/tenant tools when include_paid=False.
    paid_tool_blocked = False
    if not include_paid:
        try:
            execute_law_tool(
                client,
                "check_obligations",
                {"entity_profile": {"entity_type": "sme"}, "period_ym": "2026-01"},
                include_paid=False,
            )
        except ValueError:
            paid_tool_blocked = True
        if not paid_tool_blocked:
            raise RuntimeError(
                "Expected check_obligations to be blocked when include_paid=False"
            )

    initial_state: LangGraphLegalState = {
        "query": query,
        "domains": list(domains),
        "as_of_date": as_of_date,
        "mode": mode,
        "include_paid": include_paid,
        "tax_code": tax_code,
        "invoice_date": invoice_date,
        "invoice_amount_vnd": invoice_amount_vnd,
        "precedent_query": precedent_query,
        "template_query": template_query,
        "hs_query": hs_query,
        "procedure_query": procedure_query,
        "subscribe_request": dict(subscribe_request) if subscribe_request else None,
        "subscribe_approved": subscribe_approved,
        "warnings": [],
        "trace": [],
    }
    final_state = compiled.invoke(initial_state)

    return {
        "mode": mode,
        "graph_backend": metadata["graph_backend"],
        "tool_backend": metadata["tool_backend"],
        "tool_names": metadata["tool_names"],
        "nodes": metadata["nodes"],
        "trace": list(final_state.get("trace") or []),
        "as_of_date": as_of_date,
        "abstained": bool(final_state.get("abstained", False)),
        "abstention_reason": final_state.get("abstention_reason"),
        "confidence": final_state.get("confidence", "insufficient_evidence"),
        "top_citation": final_state.get("top_citation"),
        "version_id": final_state.get("version_id"),
        "official_url": final_state.get("official_url"),
        "effectiveness_status": final_state.get("effectiveness_status"),
        "citation_verdict": final_state.get("citation_verdict"),
        "risk_gate_action": final_state.get("risk_gate_action", "SKIPPED"),
        "consolidated_vbhn_references": list(
            final_state.get("consolidated_vbhn_references") or []
        ),
        "precedents": list(final_state.get("precedents") or []),
        "templates": list(final_state.get("templates") or []),
        "hs_tariffs": list(final_state.get("hs_tariffs") or []),
        "procedures": list(final_state.get("procedures") or []),
        "subscription_result": final_state.get("subscription_result"),
        "subscription_blocked": bool(final_state.get("subscription_blocked", False)),
        "paid_tool_blocked": paid_tool_blocked,
        "warnings": list(final_state.get("warnings") or []),
        "disclaimer": str(
            final_state.get("disclaimer") or NON_PROFESSIONAL_ADVICE_DISCLAIMER
        ),
        "final_answer": final_state.get("final_answer", ""),
    }


# ---------------------------------------------------------------------------
# Self-Contained Offline Loopback Mock Server
# ---------------------------------------------------------------------------


def _start_offline_mock_server(
    *,
    confidence: str = "high",
    effectiveness_status: str = "effective",
    verdict: str = "supported",
    include_vbhn: bool = True,
    vbhn_only: bool = False,
    vendor_risk_action: RiskGateAction = "ALLOW",
    precedent_url: str = "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND01",
    template_download_url: str = "https://dichvucong.gov.vn/p/home/dvc-mau-01.docx",
    curated_docx_path: str = "/v1/law/templates/curated:hop-dong-lao-dong/docx",
    hs_source_url: str = "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160900",
    procedure_source_url: str = "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
    procedure_has_drift_alert: bool = False,
) -> ThreadingHTTPServer:
    class _MockLawHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return None

        def _send_json(self, status: int, payload: Any) -> None:
            encoded = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

        def _is_authorized(self) -> bool:
            if self.headers.get("Authorization") != f"Bearer {OFFLINE_DEMO_API_KEY}":
                self._send_json(401, {"error": {"code": "UNAUTHORIZED"}})
                return False
            return True

        def do_GET(self) -> None:
            if not self._is_authorized():
                return
            parsed = urllib.parse.urlparse(self.path)
            params = urllib.parse.parse_qs(parsed.query)

            if parsed.path == "/article":
                node_uri = (params.get("node_uri") or ["vn/nd/2020/123-nd-cp/art-11"])[0]
                as_of_date = (params.get("as_of_date") or [DEFAULT_AS_OF_DATE])[0]
                self._send_json(
                    200,
                    {
                        "breadcrumbs": [
                            {
                                "node_uri": "vn/nd/2020/123-nd-cp",
                                "heading": "Nghị định 123/2020/NĐ-CP",
                            },
                            {"node_uri": node_uri, "heading": "Điều 11"},
                        ],
                        "evidence_pack": {
                            "query_as_of_date": as_of_date,
                            "answer_mode": "knowledge",
                            "confidence": "high",
                            "evidence": [
                                {
                                    "node_uri": node_uri,
                                    "doc_number": "123/2020/NĐ-CP",
                                    "version_id": "01950000-0000-7000-8000-000000000123",
                                    "quality_tier": "gold",
                                    "effectiveness_at_date": effectiveness_status,
                                    "valid_range": ["2022-07-01", None],
                                    "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
                                    "excerpt": DEFAULT_CLAIM_TEXT,
                                    "related_modifications": [],
                                }
                            ],
                            "wiki_context": [],
                            "warnings": [],
                        },
                    },
                )
                return

            if parsed.path == "/case-law":
                self._send_json(
                    200,
                    {
                        "items": [
                            {
                                "slug": "an-le-so-01-2016-al",
                                "precedent_number": "Án lệ số 01/2016/AL",
                                "title": "Án lệ số 01/2016/AL",
                                "status": "active",
                                "source_url": precedent_url,
                            }
                        ],
                        "total": 1,
                    },
                )
                return

            if parsed.path.startswith("/case-law/"):
                slug = urllib.parse.unquote(parsed.path.removeprefix("/case-law/"))
                self._send_json(
                    200,
                    {
                        "slug": slug,
                        "precedent_number": "Án lệ số 01/2016/AL",
                        "title": "Án lệ số 01/2016/AL",
                        "status": "active",
                        "source_url": precedent_url,
                        "legal_bases": [],
                    },
                )
                return

            if parsed.path == "/templates":
                self._send_json(
                    200,
                    {
                        "items": [
                            {
                                "id": "proc:1.000123-mau-01",
                                "title": "Mẫu tờ khai hóa đơn điện tử",
                                "source_type": "procedure",
                                "download_url": template_download_url,
                                "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html",
                            },
                            {
                                "id": "curated:hop-dong-lao-dong",
                                "title": "Hợp đồng lao động (mẫu chuẩn)",
                                "source_type": "curated_contract",
                                "docx_download_path": curated_docx_path,
                            },
                        ],
                        "total": 2,
                    },
                )
                return

            if parsed.path.startswith("/templates/"):
                tmpl_id = urllib.parse.unquote(parsed.path.removeprefix("/templates/"))
                if tmpl_id.startswith("curated:"):
                    self._send_json(
                        200,
                        {
                            "id": tmpl_id,
                            "title": "Hợp đồng lao động (mẫu chuẩn)",
                            "source_type": "curated_contract",
                            "docx_download_path": curated_docx_path,
                            "sections": [],
                        },
                    )
                    return
                self._send_json(
                    200,
                    {
                        "id": tmpl_id,
                        "title": "Mẫu tờ khai hóa đơn điện tử",
                        "source_type": "procedure",
                        "download_url": template_download_url,
                        "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html",
                    },
                )
                return

            if parsed.path == "/hs-codes":
                as_of_val = (params.get("as_of") or [DEFAULT_AS_OF_DATE])[0]
                self._send_json(
                    200,
                    {
                        "items": [
                            {
                                "code": "09012110",
                                "code_formatted": "0901.21.10",
                                "parent_code": "090121",
                                "level": 8,
                                "chapter": "09",
                                "description_vi": "Cà phê rang, chưa khử chất cafein, chưa xay",
                                "description_en": "Coffee, roasted, not decaffeinated, unground",
                                "unit_vi": "kg",
                                "unit_en": "kg",
                                "source_doc_uri": "vn/nd/2023/26-nd-cp",
                                "source_url": hs_source_url,
                                "valid_range": ["2023-07-15", None],
                                "updated_at": "2026-01-01T00:00:00Z",
                                "mfn_rate_pct": 15,
                                "mfn_rate_text": "15%",
                                "best_fta_regime": "EVFTA",
                                "best_fta_rate_pct": 0,
                                "best_fta_rate_text": "0%",
                                "best_fta_co_form": "REX",
                            }
                        ],
                        "total": 1,
                        "as_of": as_of_val,
                    },
                )
                return

            if parsed.path.startswith("/hs-codes/"):
                hs_code = urllib.parse.unquote(parsed.path.removeprefix("/hs-codes/"))
                as_of_val = (params.get("as_of") or [DEFAULT_AS_OF_DATE])[0]
                self._send_json(
                    200,
                    {
                        "code": hs_code,
                        "code_formatted": "0901.21.10",
                        "parent_code": "090121",
                        "level": 8,
                        "chapter": hs_code[:2],
                        "description_vi": "Cà phê rang, chưa khử chất cafein, chưa xay",
                        "description_en": "Coffee, roasted, not decaffeinated, unground",
                        "unit_vi": "kg",
                        "unit_en": "kg",
                        "source_doc_uri": "vn/nd/2023/26-nd-cp",
                        "source_url": hs_source_url,
                        "valid_range": ["2023-07-15", None],
                        "updated_at": "2026-01-01T00:00:00Z",
                        "mfn_rate_pct": 15,
                        "mfn_rate_text": "15%",
                        "best_fta_regime": "EVFTA",
                        "best_fta_rate_pct": 0,
                        "best_fta_rate_text": "0%",
                        "best_fta_co_form": "REX",
                        "breadcrumb": [],
                        "children": [],
                        "rates": [
                            {
                                "id": "01950000-0000-7000-8000-000000000801",
                                "hs_code": hs_code,
                                "regime": "MFN",
                                "rate_pct": 15,
                                "rate_text": "15%",
                                "in_quota_rate_pct": None,
                                "out_quota_rate_pct": None,
                                "co_form": None,
                                "source_doc_uri": "vn/nd/2023/26-nd-cp",
                                "source_url": hs_source_url,
                                "notes": None,
                                "effective_year": 2025,
                                "valid_range": ["2023-07-15", None],
                                "updated_at": "2026-01-01T00:00:00Z",
                            }
                        ],
                        "best_preferential_rate": None,
                        "as_of": as_of_val,
                    },
                )
                return

            if parsed.path == "/procedures":
                self._send_json(
                    200,
                    {
                        "items": [
                            {
                                "id": "01950000-0000-7000-8000-000000000901",
                                "dvcqg_id": "2002043",
                                "procedure_code": "2.002043.H26",
                                "slug": "dang-ky-thanh-lap-doanh-nghiep",
                                "name": "Đăng ký thành lập doanh nghiệp tư nhân",
                                "formality_type": "public_service",
                                "state": "published",
                                "decision_number": "1234/QĐ-BTC",
                                "decision_date": "2025-01-15",
                                "publication_date": "2025-01-20",
                                "promulgating_agency_code": "G12",
                                "promulgating_agency_name": "Bộ Tài chính",
                                "executing_agencies": "Sở Tài chính",
                                "is_ministry": False,
                                "is_province": True,
                                "is_ward": False,
                                "is_other_agency": False,
                                "is_full_process": True,
                                "is_non_territorial": False,
                                "is_offline_only": False,
                                "categories": ["Đăng ký doanh nghiệp"],
                                "source_url": procedure_source_url,
                                "source_updated_at": "2026-01-01T00:00:00Z",
                                "legal_basis_count": 1,
                                "linked_legal_basis_count": 1,
                                "has_drift_alert": procedure_has_drift_alert,
                            }
                        ],
                        "pagination": {
                            "page": 1,
                            "page_size": 2,
                            "total_items": 1,
                            "total_pages": 1,
                        },
                        "filters": {
                            "q": (params.get("q") or [None])[0],
                            "level": None,
                            "agency_code": None,
                            "category": None,
                            "full_process": None,
                        },
                    },
                )
                return

            if parsed.path.startswith("/procedures/"):
                code_or_slug = urllib.parse.unquote(
                    parsed.path.removeprefix("/procedures/")
                )
                as_of_val = (params.get("as_of_date") or [DEFAULT_AS_OF_DATE])[0]
                self._send_json(
                    200,
                    {
                        "id": "01950000-0000-7000-8000-000000000901",
                        "dvcqg_id": "2002043",
                        "procedure_code": "2.002043.H26",
                        "slug": "dang-ky-thanh-lap-doanh-nghiep",
                        "name": f"Thủ tục hành chính ({code_or_slug})",
                        "formality_type": "public_service",
                        "state": "published",
                        "decision_number": "1234/QĐ-BTC",
                        "decision_date": "2025-01-15",
                        "publication_date": "2025-01-20",
                        "promulgating_agency_code": "G12",
                        "promulgating_agency_name": "Bộ Tài chính",
                        "executing_agencies": "Sở Tài chính",
                        "is_ministry": False,
                        "is_province": True,
                        "is_ward": False,
                        "is_other_agency": False,
                        "is_full_process": True,
                        "is_non_territorial": False,
                        "is_offline_only": False,
                        "categories": ["Đăng ký doanh nghiệp"],
                        "source_url": procedure_source_url,
                        "source_updated_at": "2026-01-01T00:00:00Z",
                        "legal_basis_count": 1,
                        "linked_legal_basis_count": 1,
                        "has_drift_alert": procedure_has_drift_alert,
                        "executing_agencies_details": [],
                        "categories_details": [],
                        "subject_types": [],
                        "results": [],
                        "execution_methods": [],
                        "execution_steps": [],
                        "execution_cases": [],
                        "requirements_and_conditions": None,
                        "legal_bases": [
                            {
                                "id": "01950000-0000-7000-8000-000000000902",
                                "raw_code": "59/2020/QH14",
                                "doc_number": "59/2020/QH14",
                                "title": "Luật Doanh nghiệp",
                                "ordinal": 1,
                                "doc_uri": "vn/luat/2020/59-2020-qh14",
                                "effectiveness_status": "amended"
                                if procedure_has_drift_alert
                                else "effective",
                                "is_partially_repealed": False,
                                "drift_alert": procedure_has_drift_alert,
                            }
                        ],
                        "attachments": [],
                        "as_of_date": as_of_val,
                        "content_sha256": "0" * 64,
                    },
                )
                return

            self._send_json(404, {"error": {"code": "NOT_FOUND"}})

        def do_POST(self) -> None:
            if not self._is_authorized():
                return

            length = int(self.headers.get("Content-Length", "0") or "0")
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            body = json.loads(raw)

            if self.path == "/search":
                evidence: list[dict[str, Any]] = []
                warnings: list[str] = []
                if confidence == "insufficient_evidence":
                    warnings.append(
                        "No matching grounded Vietnamese legal provision found."
                    )
                else:
                    if include_vbhn or vbhn_only:
                        evidence.append(
                            {
                                "node_uri": "vn/vbhn/2025/01-vbhn-btc/art-11",
                                "doc_number": "01/VBHN-BTC",
                                "version_id": "01950000-0000-7000-8000-000000000999",
                                "quality_tier": "gold",
                                "effectiveness_at_date": "effective",
                                "valid_range": ["2025-01-01", None],
                                "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=999999",
                                "excerpt": "Văn bản hợp nhất chỉ có giá trị tham khảo.",
                                "related_modifications": [],
                            }
                        )
                    if not vbhn_only:
                        evidence.append(
                            {
                                "node_uri": "vn/nd/2020/123-nd-cp/art-11",
                                "doc_number": "123/2020/NĐ-CP",
                                "version_id": "01950000-0000-7000-8000-000000000123",
                                "quality_tier": "gold",
                                "effectiveness_at_date": effectiveness_status,
                                "valid_range": ["2022-07-01", None],
                                "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
                                "excerpt": DEFAULT_CLAIM_TEXT,
                                "related_modifications": [],
                            }
                        )
                self._send_json(
                    200,
                    {
                        "query_as_of_date": body.get("as_of_date", DEFAULT_AS_OF_DATE),
                        "answer_mode": "knowledge",
                        "confidence": confidence,
                        "evidence": evidence,
                        "wiki_context": [],
                        "warnings": warnings,
                    },
                )
                return

            if self.path == "/effectiveness":
                self._send_json(
                    200,
                    {
                        "uri": body.get(
                            "doc_uri_or_node_uri", "vn/nd/2020/123-nd-cp/art-11"
                        ),
                        "as_of_date": body.get("as_of_date", DEFAULT_AS_OF_DATE),
                        "effectiveness_status": effectiveness_status,
                        "valid_range": ["2022-07-01", None],
                        "modifying_edges": [],
                        "warnings": [],
                    },
                )
                return

            if self.path == "/citations/verify":
                exists = verdict != "not_found"
                effective_on_date = verdict != "expired"
                self._send_json(
                    200,
                    {
                        "verdict": verdict,
                        "citation_exists": exists,
                        "effective_on_date": effective_on_date,
                        "evidence_pack": {
                            "query_as_of_date": body.get("as_of_date", DEFAULT_AS_OF_DATE),
                            "answer_mode": "knowledge",
                            "confidence": "high" if exists else "insufficient_evidence",
                            "evidence": [],
                            "wiki_context": [],
                            "warnings": [],
                        },
                    },
                )
                return

            if self.path == "/risk/lookup":
                status_map = {
                    "ALLOW": ("no_adverse_record", []),
                    "HOLD": ("status_unverified", []),
                    "REFUSE": (
                        "tax_status_abnormal",
                        [
                            {
                                "signal_id": "sig-001",
                                "notice_type": "tax_abandoned_address",
                                "notice_date": "2025-11-01",
                                "match_confidence": "exact_tax_code",
                            }
                        ],
                    ),
                }
                overall, confirmed_signals = status_map.get(
                    vendor_risk_action, ("no_adverse_record", [])
                )
                self._send_json(
                    200,
                    {
                        "tax_code": body.get("tax_code", "0101234567"),
                        "evaluated_at": "2025-12-31T00:00:00Z",
                        "entity_profile": {"tax_code": body.get("tax_code", "0101234567")},
                        "overall_status": overall,
                        "confirmed_signals": confirmed_signals,
                        "fuzzy_candidates": [],
                        "official_deep_links": {},
                        "coverage_disclaimers": [],
                    },
                )
                return

            if self.path == "/risk/invoice-check":
                invoice_map = {
                    "ALLOW": (
                        "no_notice_recorded_verify_directly",
                        "no_adverse_record",
                        [],
                        [],
                    ),
                    "HOLD": (
                        "seller_status_unverified",
                        "status_unverified",
                        [],
                        [],
                    ),
                    "REFUSE": (
                        "issued_during_adverse_notice_window",
                        "tax_status_abnormal",
                        [
                            {
                                "notice_type": "tax_abandoned_address",
                                "notice_date": "2025-11-01",
                            }
                        ],
                        [
                            {
                                "signal_id": "sig-001",
                                "notice_type": "tax_abandoned_address",
                                "notice_date": "2025-11-01",
                                "match_confidence": "exact_tax_code",
                            }
                        ],
                    ),
                }
                temporal, overall, triggering_notices, confirmed_signals = invoice_map.get(
                    vendor_risk_action,
                    ("no_notice_recorded_verify_directly", "no_adverse_record", [], []),
                )
                tax_code_val = body.get("tax_code", "0101234567")
                self._send_json(
                    200,
                    {
                        "tax_code": tax_code_val,
                        "invoice_date": body.get("invoice_date", DEFAULT_AS_OF_DATE),
                        "temporal_verdict": temporal,
                        "applicable_regime": None,
                        "earliest_subsequent_adverse_notice_date": None,
                        "triggering_notices": triggering_notices,
                        "statutory_citations": [],
                        "explanatory_dossier_checklist": [],
                        "warnings": [],
                        "business_risk_summary": {
                            "tax_code": tax_code_val,
                            "evaluated_at": "2025-12-31T00:00:00Z",
                            "entity_profile": {"tax_code": tax_code_val},
                            "overall_status": overall,
                            "confirmed_signals": confirmed_signals,
                            "fuzzy_candidates": [],
                            "official_deep_links": {},
                            "coverage_disclaimers": [],
                        },
                    },
                )
                return

            if self.path == "/watch/subscriptions":
                self._send_json(
                    200,
                    {
                        "subscription_id": "01950000-0000-7000-8000-000000000777",
                        "domains": body.get("domains", []),
                        "doc_uris": body.get("doc_uris", []),
                        "entity_profile_id": body.get("entity_profile_id"),
                        "webhook_url_host": "example.com"
                        if body.get("webhook_url")
                        else None,
                        "signing_secret_once": None,
                        "subscription_scope": body.get("subscription_scope", "legal"),
                        "delivery_mode": body.get("delivery_mode", "in_app_only"),
                        "created_at": "2026-01-01T00:00:00Z",
                    },
                )
                return

            self._send_json(404, {"error": {"code": "NOT_FOUND"}})

    server = ThreadingHTTPServer(("127.0.0.1", 0), _MockLawHandler)
    thread = threading.Thread(
        target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True
    )
    thread.start()
    return server


def run_offline_demo(
    *,
    include_paid: bool = False,
    query: str = DEFAULT_QUERY,
    as_of_date: str = DEFAULT_AS_OF_DATE,
    tax_code: str | None = None,
    invoice_date: str | None = None,
    hs_query: str | None = DEFAULT_HS_QUERY,
    procedure_query: str | None = DEFAULT_PROCEDURE_QUERY,
) -> dict[str, Any]:
    """Execute the LangGraph integration template against a local loopback mock server."""
    server = _start_offline_mock_server()
    try:
        port = server.server_address[1]
        client = DosLawClient(
            api_key=OFFLINE_DEMO_API_KEY,
            base_url=f"http://127.0.0.1:{port}",
            max_retries=0,
        )
        return run_langgraph_legal_workflow(
            client,
            mode="offline",
            include_paid=include_paid,
            query=query,
            as_of_date=as_of_date,
            tax_code=tax_code,
            invoice_date=invoice_date,
            hs_query=hs_query,
            procedure_query=procedure_query,
        )
    finally:
        server.shutdown()
        server.server_close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="LangGraph 22-tool stateful Vietnamese Legal Agent starter for dos-law."
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Run against a self-contained local loopback mock server (no API key required).",
    )
    parser.add_argument(
        "--include-paid",
        action="store_true",
        help="Include all 22 canonical MCP tools (17 Free + 5 Paid).",
    )
    parser.add_argument(
        "--query",
        default=DEFAULT_QUERY,
        help="Vietnamese legal search query to run through the LangGraph workflow.",
    )
    parser.add_argument(
        "--as-of-date",
        default=DEFAULT_AS_OF_DATE,
        help="Point-in-time legal reference date (YYYY-MM-DD).",
    )
    parser.add_argument(
        "--tax-code",
        default=None,
        help="Optional vendor MST/CCCD tax code to evaluate via invoice/business risk gate.",
    )
    parser.add_argument(
        "--invoice-date",
        default=None,
        help="Optional invoice issuance date (YYYY-MM-DD) paired with --tax-code.",
    )
    parser.add_argument(
        "--hs-query",
        default=None,
        help="Optional Vietnam HS/FTA product query (e.g., 'cà phê rang').",
    )
    parser.add_argument(
        "--procedure-query",
        default=None,
        help="Optional DVCQG Administrative Procedure (TTHC) search query.",
    )
    args = parser.parse_args(argv)
    offline = args.offline or os.environ.get("DOS_OFFLINE") == "1"

    try:
        if offline:
            result = run_offline_demo(
                include_paid=args.include_paid,
                query=args.query,
                as_of_date=args.as_of_date,
                tax_code=args.tax_code,
                invoice_date=args.invoice_date,
                hs_query=args.hs_query if args.hs_query is not None else DEFAULT_HS_QUERY,
                procedure_query=(
                    args.procedure_query
                    if args.procedure_query is not None
                    else DEFAULT_PROCEDURE_QUERY
                ),
            )
        else:
            api_key = os.environ.get("DOS_API_KEY", "").strip()
            if not api_key:
                print(
                    "Missing required environment variable: DOS_API_KEY.\n"
                    "Run against https://api.dos.ai/v1/law:\n"
                    '  DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src '
                    "python3 examples/python/integration_langgraph.py\n"
                    "Or run the self-contained offline loopback demo (no API key needed):\n"
                    "  PYTHONPATH=sdks/python/src "
                    "python3 examples/python/integration_langgraph.py --offline",
                    file=sys.stderr,
                )
                return 1
            client = DosLawClient(
                api_key=api_key,
                base_url=os.environ.get("DOS_LAW_BASE_URL", "").strip()
                or DEFAULT_DOS_LAW_BASE_URL,
            )
            result = run_langgraph_legal_workflow(
                client,
                mode="live",
                include_paid=args.include_paid,
                query=args.query,
                as_of_date=args.as_of_date,
                tax_code=args.tax_code,
                invoice_date=args.invoice_date,
                hs_query=args.hs_query,
                procedure_query=args.procedure_query,
            )
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    print(
        f"Mode: {result['mode']} | Graph: {result['graph_backend']} "
        f"| Tools: {result['tool_backend']}"
    )
    print(f"LangGraph Nodes ({len(result['trace'])}): {' -> '.join(result['trace'])}")
    print(
        f"LangGraph Tools ({len(result['tool_names'])}): "
        f"{', '.join(result['tool_names'])}"
    )
    print(
        f"As of: {result['as_of_date']} | Search confidence: {result['confidence']} "
        f"| Abstained: {result['abstained']} | Risk gate: {result['risk_gate_action']}"
    )
    print(
        f"VBHN separated: {len(result['consolidated_vbhn_references'])} "
        f"| Precedents: {len(result['precedents'])} "
        f"| Templates: {len(result['templates'])} "
        f"| HS tariffs: {len(result['hs_tariffs'])} "
        f"| Procedures: {len(result['procedures'])}"
    )
    print(f"Top citation: {result['top_citation'] or 'none'}")
    print(f"Effectiveness: {result['effectiveness_status'] or 'n/a'}")
    print(f"Citation verdict: {result['citation_verdict'] or 'n/a'}")
    print(f"Paid tools blocked in Free mode: {result['paid_tool_blocked']}")
    print(f"Disclaimer: {result['disclaimer']}")
    print(f"Final answer: {result['final_answer']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
