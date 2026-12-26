"""Zero-dependency Microsoft AutoGen v0.4+ 22-tool multi-agent integration template using dos-law.

Exposes all 22 canonical DOS Law MCP tools (17 Free read-only + 5 Paid;
21 Read-Only / 1 Write) by wiring `AsyncDosLawClient`, `get_law_tool_definitions`,
and `async_execute_law_tool` into AutoGen v0.4+ `FunctionTool`-compatible async
tool wrappers (`AutoGenLawTool` / `AutoGenLawToolkit`, auto-upgrading to
`autogen_core.tools.FunctionTool` when `autogen-core` is installed), plus a
`StreamableHttpServerParams` / `McpWorkbench` configuration builder targeting
`https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`).

Implements a 3-role Vietnamese Legal Research & Compliance Team (`AutoGenLegalTeam`):
1. `ResearcherAgent` — grounded point-in-time retrieval, VBHN non-operative separation,
   official TANDTC precedent (`anle.toaan.gov.vn`), Vietnam HS/FTA tariff lookup,
   and DVCQG administrative procedure (`https://dichvucong.gov.vn/`) lookup.
2. `CitationVerifierAgent` — concurrent `check_effectiveness` + `verify_citation`
   fail-closed guard and strict official host verification (`.gov.vn` / `vbpl.vn` /
   `quochoi.vn`).
3. `RiskAndTemplateAuditorAgent` — official/curated template audit (`curated:<slug>`
   or `.gov.vn` download URL), optional paid compliance/MST risk checks, explicit
   owner-approval gating before any `subscribe_changes` mutation, and mandatory
   non-professional-advice disclaimer.

Supports both:
- `--offline` (or `DOS_OFFLINE=1`): self-contained loopback mock HTTP demo
  (zero external dependencies, no API key required)
- live mode: `DOS_API_KEY="dos_sk_..."` against `https://api.dos.ai/v1/law`
"""

from __future__ import annotations

import argparse
import asyncio
from dataclasses import asdict, dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import inspect
import json
import os
import re
import sys
import threading
from typing import Any, Awaitable, Callable, Iterator, Mapping, Optional, Sequence
import urllib.parse

from dos_law import (
    ANLE_SOURCE_URL_PREFIX,
    DVCQG_SOURCE_URL_PREFIX,
    AsyncDosLawClient,
    LawToolName,
    async_execute_law_tool,
    get_law_tool_definitions,
    is_consolidated_legal_doc_ref,
    is_safe_hs_source_url,
    is_valid_curated_template_id,
    is_valid_docx_download_path,
    is_valid_dvcqg_source_url,
    is_valid_hs_code,
    is_valid_procedure_code_or_slug,
    is_valid_template_id,
    sanitize_official_gov_download_url,
)

DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law"
DEFAULT_DOS_MCP_URL = "https://api.dos.ai/mcp/law"
MCP_PROTOCOL_VERSION = "2025-03-26"
OFFLINE_DEMO_API_KEY = "dos_sk_offline_demo"
DEFAULT_QUERY = "hóa đơn điện tử khởi tạo từ máy tính tiền"
DEFAULT_DOMAINS = ["tax", "e-invoices"]
DEFAULT_AS_OF_DATE = "2025-12-31"
DEFAULT_TAX_CODE = "0100109106"
DEFAULT_HS_QUERY = "cà phê rang"
DEFAULT_PROCEDURE_QUERY = "đăng ký doanh nghiệp"
DEFAULT_CLAIM_TEXT = (
    "Hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu "
    "điện tử với cơ quan thuế."
)
NON_PROFESSIONAL_ADVICE_DISCLAIMER = (
    "Thông tin tra cứu pháp luật, biểu thuế HS/FTA và thủ tục hành chính (TTHC) "
    "chỉ mang tính tham khảo tự động, không thay thế tư vấn của luật sư, đại lý thuế "
    "hoặc cơ quan hải quan/nhà nước có thẩm quyền."
)
EFFECTIVE_STATUSES: frozenset[str] = frozenset({"effective", "amended"})
TERMINATION_SIGNALS: frozenset[str] = frozenset({"APPROVE", "HOLD", "REFUSE"})
MUTATING_TOOLS: frozenset[str] = frozenset({"subscribe_changes"})

# Role tool assignments whose union covers all 22 canonical DOS Law MCP tools.
RESEARCHER_TOOLS: tuple[LawToolName, ...] = (
    "search_laws",
    "get_article",
    "get_law_as_of",
    "compare_versions",
    "get_related_laws",
    "get_recent_changes",
    "get_wiki_topic",
    "search_precedents",
    "get_precedent",
    "search_hs_codes",
    "get_hs_tariff",
    "search_procedures",
    "get_procedure",
    "screen_decree_141",
    "screen_decree_441",
    "check_vat_2027",
    "check_pit_bhxh_2026",
)
CITATION_VERIFIER_TOOLS: tuple[LawToolName, ...] = (
    "verify_citation",
    "check_effectiveness",
    "get_article",
)
RISK_AND_TEMPLATE_AUDITOR_TOOLS: tuple[LawToolName, ...] = (
    "search_templates",
    "get_template",
    "check_obligations",
    "assess_regulatory_impact",
    "check_business_risk",
    "check_invoice_vendor_risk",
    "subscribe_changes",
)

ApprovalCallback = Callable[[str, Mapping[str, Any]], bool | Awaitable[bool]]

_JSON_TYPE_MAP: dict[str, Any] = {
    "string": str,
    "integer": int,
    "number": float,
    "boolean": bool,
    "array": list[Any],
    "object": dict[str, Any],
}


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


def _module_available(module_name: str) -> bool:
    try:
        return importlib.util.find_spec(module_name) is not None
    except ModuleNotFoundError:
        return False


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
        raise ValueError("AutoGen tool input must be a JSON object or mapping")

    if not isinstance(parsed, dict):
        raise ValueError("AutoGen tool input must be a JSON object")
    return parsed


def extract_cited_article(node_uri: str | None) -> str | None:
    """Extract canonical Vietnamese article header (e.g. `Điều 11`) from an ELI URI."""
    if not node_uri:
        return None
    match = re.search(r"/art-(\d+[a-z]?)", node_uri)
    if not match:
        return None
    return f"Điều {match.group(1)}"


def validate_official_legal_url(url: str | None) -> str:
    """Accept only HTTPS URLs on official Vietnamese hosts (`.gov.vn`, `vbpl.vn`, `quochoi.vn`)."""
    sanitized = sanitize_official_gov_download_url(url)
    if sanitized is None:
        raise ValueError(
            f"Rejected non-official legal source URL (must be HTTPS on .gov.vn, vbpl.vn, or quochoi.vn): {url!r}"
        )
    return sanitized


def validate_precedent_source_url(url: str | None) -> str:
    """Accept only HTTPS URLs hosted strictly on `anle.toaan.gov.vn`."""
    if not isinstance(url, str):
        raise ValueError(
            f"Rejected precedent source URL (expected {ANLE_SOURCE_URL_PREFIX}...): {url!r}"
        )
    sanitized = sanitize_official_gov_download_url(url)
    if sanitized is None:
        raise ValueError(
            f"Rejected precedent source URL (must be clean HTTPS on anle.toaan.gov.vn): {url!r}"
        )
    parsed = urllib.parse.urlsplit(sanitized)
    if (
        parsed.scheme != "https"
        or parsed.hostname != "anle.toaan.gov.vn"
        or not sanitized.startswith(ANLE_SOURCE_URL_PREFIX)
    ):
        raise ValueError(
            f"Rejected precedent source URL outside anle.toaan.gov.vn: {url!r}"
        )
    return sanitized


def validate_template_reference(
    template_id: str,
    *,
    download_url: str | None = None,
    docx_download_path: str | None = None,
) -> dict[str, Any]:
    """Validate template canonical ID (`curated:<slug>`, `proc:`, `app:`) and download provenance."""
    if not is_valid_template_id(template_id):
        raise ValueError(f"Invalid canonical template ID: {template_id!r}")
    normalized_id = template_id.strip()

    if normalized_id.startswith("curated:"):
        if not is_valid_curated_template_id(normalized_id):
            raise ValueError(f"Invalid curated template ID: {template_id!r}")
        validated_docx: str | None = None
        if docx_download_path is not None:
            if not is_valid_docx_download_path(docx_download_path):
                raise ValueError(
                    f"Invalid curated template docx_download_path: {docx_download_path!r}"
                )
            expected_path = f"/v1/law/templates/{normalized_id}/docx"
            if docx_download_path.strip() != expected_path:
                raise ValueError(
                    "Curated template docx_download_path mismatch: "
                    f"expected {expected_path!r}, got {docx_download_path!r}"
                )
            validated_docx = docx_download_path.strip()
        validated_url: str | None = None
        if download_url is not None:
            validated_url = validate_official_legal_url(download_url)
        return {
            "id": normalized_id,
            "origin": "curated_contract",
            "download_url": validated_url,
            "docx_download_path": validated_docx,
        }

    if download_url is None:
        raise ValueError(
            f"Official government template {normalized_id!r} requires a verified official download_url"
        )
    validated_url = validate_official_legal_url(download_url)
    return {
        "id": normalized_id,
        "origin": "official_government_form",
        "download_url": validated_url,
        "docx_download_path": None,
    }


def validate_hs_tariff_record(record: Mapping[str, Any]) -> dict[str, Any]:
    """Fail closed unless an HS tariff record has a valid 2/4/6/8-digit code and safe HTTPS provenance."""
    if not isinstance(record, Mapping):
        raise ValueError("HS tariff record must be a mapping.")
    code = record.get("code")
    if not isinstance(code, str) or not is_valid_hs_code(code):
        raise ValueError(f"Invalid Vietnam HS code: {code!r}")
    source_url = record.get("source_url")
    if source_url is not None:
        if not isinstance(source_url, str) or not is_safe_hs_source_url(source_url):
            raise ValueError(
                f"Rejected unsafe HS tariff source_url (must be clean HTTPS): {source_url!r}"
            )
    return {
        "code": code.strip(),
        "code_formatted": record.get("code_formatted"),
        "description_vi": record.get("description_vi"),
        "mfn_rate_pct": record.get("mfn_rate_pct"),
        "best_fta_regime": record.get("best_fta_regime"),
        "best_fta_rate_pct": record.get("best_fta_rate_pct"),
        "source_doc_uri": record.get("source_doc_uri"),
        "source_url": source_url.strip() if isinstance(source_url, str) else None,
    }


def validate_procedure_source_url(url: str | None) -> str:
    """Accept only HTTPS URLs hosted strictly under `https://dichvucong.gov.vn/`."""
    if not isinstance(url, str) or not is_valid_dvcqg_source_url(url):
        raise ValueError(
            f"Rejected procedure source_url outside {DVCQG_SOURCE_URL_PREFIX}: {url!r}"
        )
    return url.strip()


def validate_procedure_record(record: Mapping[str, Any]) -> dict[str, Any]:
    """Fail closed unless a TTHC procedure record has a valid code/slug and DVCQG provenance."""
    if not isinstance(record, Mapping):
        raise ValueError("Procedure record must be a mapping.")
    code_or_slug = record.get("procedure_code") or record.get("slug")
    if not isinstance(code_or_slug, str) or not is_valid_procedure_code_or_slug(
        code_or_slug
    ):
        raise ValueError(f"Invalid canonical DVCQG procedure code/slug: {code_or_slug!r}")
    verified_url = validate_procedure_source_url(record.get("source_url"))
    return {
        "procedure_code": record.get("procedure_code") or code_or_slug.strip(),
        "slug": record.get("slug"),
        "name": record.get("name"),
        "source_url": verified_url,
        "has_drift_alert": bool(record.get("has_drift_alert", False)),
    }


def separate_vbhn_references(
    items: Sequence[Mapping[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Separate operative statutory provisions from non-operative VBHN consolidations.

    VBHN (`vn/vbhn/...` or `VBHN` doc numbers) are administrative consolidation
    references only and must NEVER be cited as operative amending acts or primary
    statutory authority.
    """
    operative: list[dict[str, Any]] = []
    consolidated_vbhn: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, Mapping):
            continue
        doc_uri = item.get("doc_uri") or item.get("node_uri")
        doc_number = item.get("doc_number")
        record = dict(item)
        if is_consolidated_legal_doc_ref(
            str(doc_uri) if doc_uri is not None else None,
            str(doc_number) if doc_number is not None else None,
        ):
            record["non_operative_notice"] = (
                "VBHN (Văn bản hợp nhất) — administrative consolidation reference only; "
                "do NOT cite as an operative amending act."
            )
            consolidated_vbhn.append(record)
        else:
            operative.append(record)
    return operative, consolidated_vbhn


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


def _format_abstain_json(result: Mapping[str, Any]) -> str:
    return json.dumps(
        {
            "abstain": True,
            "confidence": "insufficient_evidence",
            "reason": "insufficient_evidence",
            "warnings": list(result.get("warnings") or []),
            "evidence": [],
        },
        ensure_ascii=False,
    )


async def _enforce_subscribe_approval_gate(
    tool_name: str,
    arguments: Mapping[str, Any],
    *,
    approval_callback: ApprovalCallback | None,
    allow_subscribe_changes: bool,
) -> None:
    if tool_name not in MUTATING_TOOLS:
        return
    if approval_callback is not None:
        decision = approval_callback(tool_name, dict(arguments))
        approved = await decision if inspect.isawaitable(decision) else bool(decision)
        if not approved:
            raise PermissionError(
                "subscribe_changes denied by explicit approval gate."
            )
        return
    if not allow_subscribe_changes:
        raise PermissionError(
            "subscribe_changes requires explicit owner/human approval "
            "(provide approval_callback or set allow_subscribe_changes=True)."
        )


def _build_autogen_signature_and_doc(
    description: str,
    input_schema: Mapping[str, Any],
) -> tuple[inspect.Signature, dict[str, Any], str]:
    props = input_schema.get("properties") or {}
    required = set(input_schema.get("required") or [])
    ordered_names = [name for name in props if name in required] + [
        name for name in props if name not in required
    ]

    params: list[inspect.Parameter] = []
    annotations: dict[str, Any] = {"return": str}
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

    sig = inspect.Signature(parameters=params, return_annotation=str)
    doc = description.strip()
    if arg_docs:
        doc = f"{doc}\n\nArgs:\n" + "\n".join(arg_docs)
    return sig, annotations, doc


def _make_autogen_callable(
    client: AsyncDosLawClient,
    defn: Mapping[str, Any],
    *,
    include_paid: bool,
    read_only_only: bool,
    approval_callback: ApprovalCallback | None,
    allow_subscribe_changes: bool,
) -> Callable[..., Awaitable[str]]:
    tool_name = str(defn["name"])
    sig, annotations, doc = _build_autogen_signature_and_doc(
        str(defn["description"]),
        defn["input_schema"],
    )

    async def _autogen_tool_fn(*args: Any, **kwargs: Any) -> str:
        bound = sig.bind(*args, **kwargs)
        bound.apply_defaults()
        cleaned = {k: v for k, v in bound.arguments.items() if v is not None}
        await _enforce_subscribe_approval_gate(
            tool_name,
            cleaned,
            approval_callback=approval_callback,
            allow_subscribe_changes=allow_subscribe_changes,
        )
        result = await async_execute_law_tool(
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
            return _format_abstain_json(result)
        return json.dumps(result, ensure_ascii=False)

    _autogen_tool_fn.__name__ = tool_name
    _autogen_tool_fn.__qualname__ = tool_name
    _autogen_tool_fn.__doc__ = doc
    _autogen_tool_fn.__annotations__ = annotations
    _autogen_tool_fn.__signature__ = sig  # type: ignore[attr-defined]
    return _autogen_tool_fn


def _resolve_autogen_function_tool() -> Any | None:
    if not _module_available("autogen_core"):
        return None
    try:
        from autogen_core.tools import FunctionTool  # type: ignore[import-not-found]

        return FunctionTool
    except ImportError:
        try:
            from autogen_core.tools._function_tool import (  # type: ignore[import-not-found]
                FunctionTool,
            )

            return FunctionTool
        except ImportError:
            return None


def _tool_name(tool: Any) -> str:
    if getattr(tool, "name", None):
        return str(tool.name)
    fn = getattr(tool, "func", None) or getattr(tool, "_func", None)
    if fn is not None and getattr(fn, "__name__", None):
        return str(fn.__name__)
    raise ValueError(f"Unable to determine AutoGen tool name for {tool!r}")


@dataclass(frozen=True)
class AutoGenLawTool:
    """Zero-dependency AutoGen v0.4+ `FunctionTool`-compatible async wrapper."""

    name: str
    description: str
    tier: str
    read_only: bool
    parameters_json_schema: dict[str, Any]
    func: Callable[..., Awaitable[str]]
    _client: AsyncDosLawClient
    _include_paid: bool
    _read_only_only: bool
    _approval_callback: ApprovalCallback | None
    _allow_subscribe_changes: bool

    async def run(
        self,
        tool_input: Mapping[str, Any] | str | None = None,
        /,
        **kwargs: Any,
    ) -> str:
        """Execute the tool asynchronously and return UTF-8 JSON."""
        parsed = _parse_tool_input(tool_input, kwargs)
        await _enforce_subscribe_approval_gate(
            self.name,
            parsed,
            approval_callback=self._approval_callback,
            allow_subscribe_changes=self._allow_subscribe_changes,
        )
        result = await async_execute_law_tool(
            self._client,
            self.name,
            parsed,
            include_paid=self._include_paid,
            read_only_only=self._read_only_only,
        )
        if (
            self.name == "search_laws"
            and isinstance(result, Mapping)
            and result.get("confidence") == "insufficient_evidence"
        ):
            return _format_abstain_json(result)
        return json.dumps(result, ensure_ascii=False)

    async def run_json(
        self,
        args: Mapping[str, Any],
        cancellation_token: Any = None,
    ) -> dict[str, Any]:
        """AutoGen v0.4 `BaseTool.run_json`-compatible entrypoint returning parsed dict."""
        del cancellation_token
        if not isinstance(args, Mapping):
            raise ValueError("AutoGen run_json args must be a mapping")
        raw = await self.run(args)
        parsed = json.loads(raw)
        if not isinstance(parsed, dict):
            raise RuntimeError(f"Unexpected AutoGen tool response payload: {parsed!r}")
        return parsed

    async def __call__(self, **kwargs: Any) -> str:
        return await self.run(**kwargs)


@dataclass(frozen=True)
class AutoGenLawToolkit:
    """Container holding AutoGen v0.4+ tools, backend metadata, and McpWorkbench config."""

    tools: tuple[Any, ...]
    backend: str
    include_paid: bool
    read_only_only: bool
    mcp_workbench_config: dict[str, Any]
    allow_subscribe_changes: bool = False
    has_approval_callback: bool = False

    def by_name(self) -> dict[str, Any]:
        return {_tool_name(tool): tool for tool in self.tools}

    def for_role(self, role_tool_names: Sequence[str]) -> list[Any]:
        mapping = self.by_name()
        return [mapping[name] for name in role_tool_names if name in mapping]

    def __getitem__(self, index: int) -> Any:
        return self.tools[index]

    def __iter__(self) -> Iterator[Any]:
        return iter(self.tools)

    def __len__(self) -> int:
        return len(self.tools)


def build_autogen_mcp_workbench_config(
    *,
    api_key: str | None = None,
    mcp_url: str = DEFAULT_DOS_MCP_URL,
    timeout_seconds: float = 30.0,
    sse_read_timeout_seconds: float = 300.0,
    terminate_on_close: bool = True,
    prefer_autogen_ext: bool = True,
) -> dict[str, Any]:
    """Build AutoGen v0.4+ `McpWorkbench` (`StreamableHttpServerParams`) config.

    Targets `https://api.dos.ai/mcp/law` with `MCP-Protocol-Version: 2025-03-26`.
    Upgrades to a real `autogen_ext.tools.mcp.StreamableHttpServerParams` instance
    when `autogen-ext[mcp]` is installed and `prefer_autogen_ext=True`.
    """
    parsed = urllib.parse.urlsplit(mcp_url)
    is_loopback = parsed.scheme == "http" and parsed.hostname in ("127.0.0.1", "localhost")
    if (
        not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or (parsed.scheme != "https" and not is_loopback)
    ):
        raise ValueError(
            f"AutoGen McpWorkbench URL must use clean HTTPS (or loopback HTTP for tests): {mcp_url!r}"
        )

    effective_api_key = (
        api_key.strip()
        if isinstance(api_key, str) and api_key.strip()
        else (os.environ.get("DOS_API_KEY", "").strip() or None)
    )
    headers: dict[str, str] = {
        "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
        "Accept": "application/json, text/event-stream",
        "Authorization": (
            f"Bearer {effective_api_key}"
            if effective_api_key
            else "Bearer ${DOS_API_KEY}"
        ),
    }
    server_params: dict[str, Any] = {
        "type": "StreamableHttpServerParams",
        "url": mcp_url,
        "headers": headers,
        "timeout": timeout_seconds,
        "sse_read_timeout": sse_read_timeout_seconds,
        "terminate_on_close": terminate_on_close,
    }

    params_object: Any = None
    backend = "AutoGenMcpWorkbenchConfig (zero-dep StreamableHttpServerParams-compatible)"
    if prefer_autogen_ext and effective_api_key and _module_available("autogen_ext"):
        try:
            from autogen_ext.tools.mcp import (  # type: ignore[import-not-found]
                StreamableHttpServerParams,
            )

            params_object = StreamableHttpServerParams(
                url=mcp_url,
                headers=headers,
                timeout=timeout_seconds,
                sse_read_timeout=sse_read_timeout_seconds,
                terminate_on_close=terminate_on_close,
            )
            backend = "autogen_ext.tools.mcp.McpWorkbench"
        except ImportError:
            params_object = None

    return {
        "backend": backend,
        "protocol_version": MCP_PROTOCOL_VERSION,
        "transport": "streamable-http",
        "endpoint": mcp_url,
        "server_params": server_params,
        "params_object": params_object,
    }


def build_autogen_law_tools(
    client: AsyncDosLawClient,
    *,
    include_paid: bool = False,
    read_only_only: bool = False,
    names: Sequence[LawToolName] | None = None,
    prefer_autogen: bool = True,
    approval_callback: ApprovalCallback | None = None,
    allow_subscribe_changes: bool = False,
) -> tuple[list[Any], str]:
    """Build AutoGen v0.4+ `FunctionTool` wrappers for DOS Law MCP tools.

    Returns `(tools, backend_name)`. When `autogen-core` is installed and
    `prefer_autogen=True`, returns real `autogen_core.tools.FunctionTool` instances;
    otherwise returns zero-dependency `AutoGenLawTool` wrappers.
    """
    definitions = get_law_tool_definitions(
        include_paid=include_paid,
        read_only_only=read_only_only,
        names=names,
    )
    fn_tool_cls = _resolve_autogen_function_tool() if prefer_autogen else None

    tools: list[Any] = []
    upgraded_count = 0
    for defn in definitions:
        fn = _make_autogen_callable(
            client,
            defn,
            include_paid=include_paid,
            read_only_only=read_only_only,
            approval_callback=approval_callback,
            allow_subscribe_changes=allow_subscribe_changes,
        )
        if fn_tool_cls is not None:
            tools.append(
                fn_tool_cls(
                    fn,
                    description=defn["description"],
                    name=defn["name"],
                )
            )
            upgraded_count += 1
        else:
            tools.append(
                AutoGenLawTool(
                    name=defn["name"],
                    description=defn["description"],
                    tier=defn["tier"],
                    read_only=defn["read_only"],
                    parameters_json_schema=defn["input_schema"],
                    func=fn,
                    _client=client,
                    _include_paid=include_paid,
                    _read_only_only=read_only_only,
                    _approval_callback=approval_callback,
                    _allow_subscribe_changes=allow_subscribe_changes,
                )
            )

    backend = (
        "autogen_core.tools.FunctionTool"
        if tools and upgraded_count == len(tools)
        else "AutoGenLawTool (zero-dep FunctionTool-compatible)"
    )
    return tools, backend


def build_autogen_law_toolkit(
    client: AsyncDosLawClient,
    *,
    include_paid: bool = False,
    read_only_only: bool = False,
    names: Sequence[LawToolName] | None = None,
    prefer_autogen: bool = True,
    approval_callback: ApprovalCallback | None = None,
    allow_subscribe_changes: bool = False,
    mcp_url: str = DEFAULT_DOS_MCP_URL,
    mcp_api_key: str | None = None,
) -> AutoGenLawToolkit:
    """Build an `AutoGenLawToolkit` with tools and `McpWorkbench` configuration."""
    tools, backend = build_autogen_law_tools(
        client,
        include_paid=include_paid,
        read_only_only=read_only_only,
        names=names,
        prefer_autogen=prefer_autogen,
        approval_callback=approval_callback,
        allow_subscribe_changes=allow_subscribe_changes,
    )
    mcp_config = build_autogen_mcp_workbench_config(
        api_key=mcp_api_key,
        mcp_url=mcp_url,
        prefer_autogen_ext=prefer_autogen,
    )
    return AutoGenLawToolkit(
        tools=tuple(tools),
        backend=backend,
        include_paid=include_paid,
        read_only_only=read_only_only,
        mcp_workbench_config=mcp_config,
        allow_subscribe_changes=allow_subscribe_changes,
        has_approval_callback=approval_callback is not None,
    )


async def _call_autogen_tool(
    tool: Any,
    tool_input: Mapping[str, Any] | str | None = None,
    /,
    **kwargs: Any,
) -> dict[str, Any]:
    if isinstance(tool, AutoGenLawTool):
        raw = await tool.run(tool_input, **kwargs)
    else:
        parsed = _parse_tool_input(tool_input, kwargs)
        fn = getattr(tool, "func", None) or getattr(tool, "_func", None)
        if fn is not None:
            raw = await fn(**parsed)
        elif hasattr(tool, "run_json"):
            raw = await tool.run_json(parsed, None)
        else:
            raise RuntimeError(f"Unsupported AutoGen tool object: {tool!r}")

    parsed_out = json.loads(raw) if isinstance(raw, str) else raw
    if not isinstance(parsed_out, dict):
        raise RuntimeError(f"Unexpected tool response payload: {parsed_out!r}")
    return parsed_out


@dataclass(frozen=True)
class AgentHandoffMessage:
    """Structured handoff message exchanged between AutoGen legal team agents."""

    sender: str
    recipient: str
    summary: str
    payload: dict[str, Any]
    termination_signal: str | None = None


@dataclass(frozen=True)
class VerifiedLegalCitation:
    """Immutable citation record guaranteed to have passed fail-closed verification."""

    doc_number: str
    node_uri: str
    version_id: str | None
    effectiveness_status: str | None
    citation_verdict: str
    official_url: str | None
    excerpt: str


@dataclass(frozen=True)
class AutoGenTeamResult:
    """Final multi-agent output with fail-closed termination signal and audit trail."""

    mode: str
    backend: str
    mcp_workbench_backend: str
    as_of_date: str
    termination_signal: str
    abstained: bool
    confidence: str
    answer: str
    citations: tuple[VerifiedLegalCitation, ...]
    vbhn_references: tuple[dict[str, Any], ...]
    precedent_references: tuple[dict[str, Any], ...]
    template_references: tuple[dict[str, Any], ...]
    risk_summary: dict[str, Any] | None
    warnings: tuple[str, ...]
    handoff_transcript: tuple[AgentHandoffMessage, ...]
    paid_tool_blocked: bool
    subscribe_approval_blocked: bool
    tool_names: tuple[str, ...]
    hs_tariff_references: tuple[dict[str, Any], ...] = ()
    procedure_references: tuple[dict[str, Any], ...] = ()
    disclaimer: str = NON_PROFESSIONAL_ADVICE_DISCLAIMER

    def to_dict(self) -> dict[str, Any]:
        payload = asdict(self)
        payload["citations"] = [dict(c) for c in payload["citations"]]
        payload["vbhn_references"] = [dict(v) for v in payload["vbhn_references"]]
        payload["precedent_references"] = [dict(p) for p in payload["precedent_references"]]
        payload["template_references"] = [dict(t) for t in payload["template_references"]]
        payload["hs_tariff_references"] = [dict(h) for h in payload["hs_tariff_references"]]
        payload["procedure_references"] = [dict(p) for p in payload["procedure_references"]]
        payload["warnings"] = list(payload["warnings"])
        payload["handoff_transcript"] = [dict(m) for m in payload["handoff_transcript"]]
        payload["tool_names"] = list(payload["tool_names"])
        return payload


def assert_team_result_safe(
    result: AutoGenTeamResult,
    *,
    allow_partial: bool = False,
) -> AutoGenTeamResult:
    """Fail-closed termination guard enforcing APPROVE/HOLD/REFUSE invariants."""
    if result.termination_signal not in TERMINATION_SIGNALS:
        raise RuntimeError(
            f"AutoGenLegalTeam failed closed: invalid termination_signal={result.termination_signal!r}"
        )

    if not isinstance(result.disclaimer, str) or not result.disclaimer.strip():
        raise RuntimeError(
            "AutoGenLegalTeam failed closed: non-professional-advice disclaimer is required"
        )
    if result.termination_signal in ("HOLD", "REFUSE"):
        if not result.abstained:
            raise RuntimeError(
                f"AutoGenLegalTeam {result.termination_signal} must set abstained=True"
            )
        if result.citations:
            raise RuntimeError(
                f"AutoGenLegalTeam {result.termination_signal} must not emit citations"
            )
        return result

    # APPROVE requires non-abstained, grounded, non-VBHN, official-host citations.
    if result.abstained or result.confidence == "insufficient_evidence" or not result.citations:
        raise RuntimeError(
            "AutoGenLegalTeam failed closed: APPROVE requires verified operative citations"
        )

    allowed_verdicts = (
        ("supported", "partially_supported") if allow_partial else ("supported",)
    )
    for citation in result.citations:
        if (
            not isinstance(citation.doc_number, str)
            or not citation.doc_number.strip()
            or not isinstance(citation.node_uri, str)
            or not citation.node_uri.strip()
            or not isinstance(citation.excerpt, str)
            or not citation.excerpt.strip()
            or citation.citation_verdict not in allowed_verdicts
        ):
            raise RuntimeError(
                "AutoGenLegalTeam failed closed on unverified citation: "
                f"doc={citation.doc_number} verdict={citation.citation_verdict}"
            )
        if citation.effectiveness_status not in EFFECTIVE_STATUSES:
            raise RuntimeError(
                "AutoGenLegalTeam failed closed on non-effective citation: "
                f"doc={citation.doc_number} status={citation.effectiveness_status}"
            )
        if is_consolidated_legal_doc_ref(citation.node_uri, citation.doc_number):
            raise RuntimeError(
                "AutoGenLegalTeam failed closed: VBHN cannot be emitted as operative citation: "
                f"{citation.doc_number} ({citation.node_uri})"
            )
        if citation.official_url is not None:
            validate_official_legal_url(citation.official_url)
    for precedent in result.precedent_references:
        validate_precedent_source_url(precedent.get("source_url"))
    for template in result.template_references:
        validate_template_reference(
            str(template.get("id") or ""),
            download_url=template.get("download_url"),
            docx_download_path=template.get("docx_download_path"),
        )
    for hs_ref in result.hs_tariff_references:
        validate_hs_tariff_record(hs_ref)
    for proc_ref in result.procedure_references:
        validate_procedure_record(proc_ref)
    return result


class ResearcherAgent:
    """Role 1: Point-in-time retrieval, VBHN separation, and official precedent lookup."""

    name = "ResearcherAgent"

    def __init__(self, tools_by_name: Mapping[str, Any]) -> None:
        self._tools = tools_by_name

    async def run(
        self,
        *,
        query: str,
        domains: Sequence[str],
        as_of_date: str,
        include_precedents: bool = True,
        hs_query: str | None = None,
        procedure_query: str | None = None,
    ) -> AgentHandoffMessage:
        search_pack = await _call_autogen_tool(
            self._tools["search_laws"],
            query=query,
            domains=list(domains),
            as_of_date=as_of_date,
            min_tier="silver",
            limit=5,
        )
        confidence = str(search_pack.get("confidence") or "insufficient_evidence")
        raw_evidence = search_pack.get("evidence") or []
        warnings = [str(w) for w in (search_pack.get("warnings") or [])]

        if search_pack.get("abstain") or confidence == "insufficient_evidence" or not raw_evidence:
            return AgentHandoffMessage(
                sender=self.name,
                recipient="CitationVerifierAgent",
                summary=f"HOLD: insufficient_evidence as of {as_of_date}.",
                payload={
                    "confidence": "insufficient_evidence",
                    "operative_evidence": [],
                    "vbhn_references": [],
                    "precedents": [],
                    "warnings": warnings,
                    "reason": "insufficient_evidence",
                },
                termination_signal="HOLD",
            )

        operative_evidence, vbhn_refs = separate_vbhn_references(raw_evidence)
        if vbhn_refs:
            warnings.append(
                f"Separated {len(vbhn_refs)} non-operative VBHN reference(s) from operative statutory citations."
            )

        if not operative_evidence:
            return AgentHandoffMessage(
                sender=self.name,
                recipient="CitationVerifierAgent",
                summary="HOLD: only VBHN consolidation references returned; no operative statutory provision.",
                payload={
                    "confidence": "insufficient_evidence",
                    "operative_evidence": [],
                    "vbhn_references": vbhn_refs,
                    "precedents": [],
                    "warnings": warnings,
                    "reason": "vbhn_only_no_operative_provision",
                },
                termination_signal="HOLD",
            )

        top = operative_evidence[0]
        node_uri = top.get("node_uri")
        doc_number = top.get("doc_number")
        if not node_uri or not doc_number:
            return AgentHandoffMessage(
                sender=self.name,
                recipient="CitationVerifierAgent",
                summary="HOLD: top evidence lacked canonical node_uri or doc_number.",
                payload={
                    "confidence": "insufficient_evidence",
                    "operative_evidence": [],
                    "vbhn_references": vbhn_refs,
                    "precedents": [],
                    "warnings": warnings,
                    "reason": "missing_canonical_identifier",
                },
                termination_signal="HOLD",
            )

        article_pack = await _call_autogen_tool(
            self._tools["get_article"],
            node_uri=node_uri,
            as_of_date=as_of_date,
        )

        validated_precedents: list[dict[str, Any]] = []
        if include_precedents and "search_precedents" in self._tools and "get_precedent" in self._tools:
            prec_search = await _call_autogen_tool(
                self._tools["search_precedents"],
                q=query,
                status="active",
                limit=2,
            )
            items = prec_search.get("items") or []
            if items and isinstance(items[0], Mapping) and items[0].get("slug"):
                slug = str(items[0]["slug"])
                detail = await _call_autogen_tool(
                    self._tools["get_precedent"],
                    slug=slug,
                )
                source_url = detail.get("source_url")
                try:
                    verified_url = validate_precedent_source_url(source_url)
                except ValueError as exc:
                    return AgentHandoffMessage(
                        sender=self.name,
                        recipient="CitationVerifierAgent",
                        summary=f"REFUSE: untrusted precedent source_url ({exc}).",
                        payload={
                            "confidence": "insufficient_evidence",
                            "operative_evidence": [],
                            "vbhn_references": vbhn_refs,
                            "precedents": [],
                            "warnings": warnings + [str(exc)],
                            "reason": "untrusted_precedent_host",
                        },
                        termination_signal="REFUSE",
                    )
                validated_precedents.append(
                    {
                        "slug": slug,
                        "precedent_number": detail.get("precedent_number"),
                        "title": detail.get("title"),
                        "status": detail.get("status"),
                        "source_url": verified_url,
                    }
                )

        validated_hs_tariffs: list[dict[str, Any]] = []
        if hs_query and "search_hs_codes" in self._tools and "get_hs_tariff" in self._tools:
            hs_search = await _call_autogen_tool(
                self._tools["search_hs_codes"],
                query=hs_query,
                as_of=as_of_date,
                limit=2,
            )
            hs_items = hs_search.get("items") or []
            if hs_items and isinstance(hs_items[0], Mapping) and hs_items[0].get("code"):
                hs_code = str(hs_items[0]["code"])
                hs_detail = await _call_autogen_tool(
                    self._tools["get_hs_tariff"],
                    hs_code=hs_code,
                    as_of=as_of_date,
                )
                try:
                    validated_hs_tariffs.append(validate_hs_tariff_record(hs_detail))
                except ValueError as exc:
                    return AgentHandoffMessage(
                        sender=self.name,
                        recipient="CitationVerifierAgent",
                        summary=f"REFUSE: untrusted HS tariff provenance ({exc}).",
                        payload={
                            "confidence": "insufficient_evidence",
                            "operative_evidence": [],
                            "vbhn_references": vbhn_refs,
                            "precedents": [],
                            "hs_tariffs": [],
                            "procedures": [],
                            "warnings": warnings + [str(exc)],
                            "reason": "untrusted_hs_tariff_provenance",
                        },
                        termination_signal="REFUSE",
                    )

        validated_procedures: list[dict[str, Any]] = []
        if procedure_query and "search_procedures" in self._tools and "get_procedure" in self._tools:
            proc_search = await _call_autogen_tool(
                self._tools["search_procedures"],
                q=procedure_query,
                page_size=2,
            )
            proc_items = proc_search.get("items") or []
            if proc_items and isinstance(proc_items[0], Mapping):
                proc_code = proc_items[0].get("procedure_code") or proc_items[0].get("slug")
                if proc_code:
                    proc_detail = await _call_autogen_tool(
                        self._tools["get_procedure"],
                        code_or_slug=str(proc_code),
                        as_of_date=as_of_date,
                    )
                    try:
                        validated_proc = validate_procedure_record(proc_detail)
                    except ValueError as exc:
                        return AgentHandoffMessage(
                            sender=self.name,
                            recipient="CitationVerifierAgent",
                            summary=f"REFUSE: untrusted procedure source_url ({exc}).",
                            payload={
                                "confidence": "insufficient_evidence",
                                "operative_evidence": [],
                                "vbhn_references": vbhn_refs,
                                "precedents": [],
                                "hs_tariffs": validated_hs_tariffs,
                                "procedures": [],
                                "warnings": warnings + [str(exc)],
                                "reason": "untrusted_procedure_host",
                            },
                            termination_signal="REFUSE",
                        )
                    if validated_proc.get("has_drift_alert"):
                        warnings.append(
                            f"TTHC legal-basis drift alert on procedure '{validated_proc['procedure_code']}'; verify linked statutes before filing."
                        )
                    validated_procedures.append(validated_proc)

        return AgentHandoffMessage(
            sender=self.name,
            recipient="CitationVerifierAgent",
            summary=(
                f"Retrieved operative provision {doc_number} ({node_uri}); "
                f"vbhn_separated={len(vbhn_refs)}, precedents={len(validated_precedents)}, "
                f"hs_tariffs={len(validated_hs_tariffs)}, procedures={len(validated_procedures)}."
            ),
            payload={
                "confidence": confidence,
                "top_evidence": top,
                "article_pack": article_pack,
                "vbhn_references": vbhn_refs,
                "precedents": validated_precedents,
                "hs_tariffs": validated_hs_tariffs,
                "procedures": validated_procedures,
                "warnings": warnings,
            },
        )


class CitationVerifierAgent:
    """Role 2: Fail-closed effectiveness, official-host, and citation verification."""

    name = "CitationVerifierAgent"

    def __init__(self, tools_by_name: Mapping[str, Any]) -> None:
        self._tools = tools_by_name

    async def run(
        self,
        handoff: AgentHandoffMessage,
        *,
        query: str,
        as_of_date: str,
        allow_partial: bool = False,
    ) -> AgentHandoffMessage:
        if handoff.termination_signal in ("HOLD", "REFUSE"):
            return handoff

        top = handoff.payload["top_evidence"]
        article_pack = handoff.payload["article_pack"]
        warnings = list(handoff.payload.get("warnings") or [])

        node_uri = str(top["node_uri"])
        doc_number = str(top["doc_number"])
        version_id = top.get("version_id")
        raw_official_url = top.get("official_url")
        claim_text = str(top.get("excerpt") or query)

        # Strict official host verification before emitting any citation.
        verified_official_url: str | None = None
        if raw_official_url is not None:
            try:
                verified_official_url = validate_official_legal_url(str(raw_official_url))
            except ValueError as exc:
                return AgentHandoffMessage(
                    sender=self.name,
                    recipient="RiskAndTemplateAuditorAgent",
                    summary=f"REFUSE: untrusted official_url ({exc}).",
                    payload={
                        **handoff.payload,
                        "warnings": warnings + [str(exc)],
                        "reason": "untrusted_official_url",
                    },
                    termination_signal="REFUSE",
                )

        eff_pack, verify_pack = await asyncio.gather(
            _call_autogen_tool(
                self._tools["check_effectiveness"],
                doc_uri_or_node_uri=node_uri,
                as_of_date=as_of_date,
            ),
            _call_autogen_tool(
                self._tools["verify_citation"],
                claim_text=claim_text,
                cited_doc_number=doc_number,
                cited_article=extract_cited_article(node_uri),
                as_of_date=as_of_date,
            ),
        )

        effectiveness_status = eff_pack.get("effectiveness_status")
        if effectiveness_status not in EFFECTIVE_STATUSES:
            return AgentHandoffMessage(
                sender=self.name,
                recipient="RiskAndTemplateAuditorAgent",
                summary=(
                    f"HOLD: {doc_number} ({node_uri}) has effectiveness_status="
                    f"{effectiveness_status} as of {as_of_date}."
                ),
                payload={
                    **handoff.payload,
                    "effectiveness_status": effectiveness_status,
                    "warnings": warnings
                    + [
                        f"Provision {doc_number} is not effective as of {as_of_date} (status={effectiveness_status})."
                    ],
                    "reason": f"effectiveness_status={effectiveness_status}",
                },
                termination_signal="HOLD",
            )

        try:
            validated_verify = validate_citation_verdict(
                verify_pack,
                cited_doc_number=doc_number,
                allow_partial=allow_partial,
            )
        except RuntimeError as exc:
            return AgentHandoffMessage(
                sender=self.name,
                recipient="RiskAndTemplateAuditorAgent",
                summary=f"REFUSE: {exc}",
                payload={
                    **handoff.payload,
                    "effectiveness_status": effectiveness_status,
                    "citation_verdict": verify_pack.get("verdict"),
                    "warnings": warnings + [str(exc)],
                    "reason": "citation_verification_failed",
                },
                termination_signal="REFUSE",
            )

        article_evidence = (article_pack.get("evidence_pack") or {}).get("evidence") or []
        article_excerpt = str(
            (
                article_evidence[0].get("excerpt")
                if article_evidence and isinstance(article_evidence[0], Mapping)
                else None
            )
            or claim_text
        )

        citation = VerifiedLegalCitation(
            doc_number=doc_number,
            node_uri=node_uri,
            version_id=str(version_id) if version_id is not None else None,
            effectiveness_status=str(effectiveness_status),
            citation_verdict=str(validated_verify["verdict"]),
            official_url=verified_official_url,
            excerpt=article_excerpt,
        )

        return AgentHandoffMessage(
            sender=self.name,
            recipient="RiskAndTemplateAuditorAgent",
            summary=(
                f"Verified {doc_number} ({node_uri}): "
                f"status={effectiveness_status}, verdict={citation.citation_verdict}."
            ),
            payload={
                **handoff.payload,
                "verified_citation": citation,
                "warnings": warnings,
            },
        )


class RiskAndTemplateAuditorAgent:
    """Role 3: Template provenance audit, optional paid compliance/MST risk checks, approval gate."""

    name = "RiskAndTemplateAuditorAgent"

    def __init__(self, tools_by_name: Mapping[str, Any]) -> None:
        self._tools = tools_by_name

    async def run(
        self,
        handoff: AgentHandoffMessage,
        *,
        query: str,
        as_of_date: str,
        include_paid: bool = False,
        tax_code: str | None = None,
    ) -> AgentHandoffMessage:
        if handoff.termination_signal in ("HOLD", "REFUSE"):
            return handoff

        warnings = list(handoff.payload.get("warnings") or [])
        validated_templates: list[dict[str, Any]] = []

        if "search_templates" in self._tools and "get_template" in self._tools:
            tpl_search = await _call_autogen_tool(
                self._tools["search_templates"],
                q=query,
                as_of_date=as_of_date,
                limit=2,
            )
            tpl_items = tpl_search.get("items") or []
            if tpl_items and isinstance(tpl_items[0], Mapping) and tpl_items[0].get("id"):
                tpl_id = str(tpl_items[0]["id"])
                tpl_detail = await _call_autogen_tool(
                    self._tools["get_template"],
                    id=tpl_id,
                    as_of_date=as_of_date,
                )
                try:
                    validated_tpl = validate_template_reference(
                        str(tpl_detail.get("id") or tpl_id),
                        download_url=tpl_detail.get("download_url"),
                        docx_download_path=tpl_detail.get("docx_download_path"),
                    )
                except ValueError as exc:
                    return AgentHandoffMessage(
                        sender=self.name,
                        recipient="AutoGenLegalTeam",
                        summary=f"REFUSE: untrusted template reference ({exc}).",
                        payload={
                            **handoff.payload,
                            "warnings": warnings + [str(exc)],
                            "reason": "untrusted_template_reference",
                        },
                        termination_signal="REFUSE",
                    )
                validated_tpl["title"] = tpl_detail.get("title")
                validated_templates.append(validated_tpl)

        risk_summary: dict[str, Any] | None = None
        if include_paid and tax_code and "check_business_risk" in self._tools:
            risk_res = await _call_autogen_tool(
                self._tools["check_business_risk"],
                tax_code=tax_code,
            )
            risk_summary = {
                "tax_code": tax_code,
                "risk_level": risk_res.get("risk_level"),
                "taxpayer_status": risk_res.get("taxpayer_status"),
            }

        citation: VerifiedLegalCitation = handoff.payload["verified_citation"]
        return AgentHandoffMessage(
            sender=self.name,
            recipient="AutoGenLegalTeam",
            summary=(
                f"APPROVE: {citation.doc_number} verified; "
                f"templates={len(validated_templates)}, risk_checked={risk_summary is not None}."
            ),
            payload={
                **handoff.payload,
                "templates": validated_templates,
                "risk_summary": risk_summary,
                "warnings": warnings,
            },
            termination_signal="APPROVE",
        )


class AutoGenLegalTeam:
    """3-role AutoGen v0.4+ Vietnamese Legal Research & Compliance Team orchestrator."""

    def __init__(
        self,
        toolkit: AutoGenLawToolkit,
        *,
        include_precedents: bool = True,
        allow_partial: bool = False,
    ) -> None:
        self.toolkit = toolkit
        self.include_precedents = include_precedents
        self.allow_partial = allow_partial
        by_name = toolkit.by_name()
        self.researcher = ResearcherAgent(by_name)
        self.verifier = CitationVerifierAgent(by_name)
        self.auditor = RiskAndTemplateAuditorAgent(by_name)

    async def run(
        self,
        client: AsyncDosLawClient,
        *,
        mode: str,
        query: str = DEFAULT_QUERY,
        domains: Sequence[str] = DEFAULT_DOMAINS,
        as_of_date: str = DEFAULT_AS_OF_DATE,
        tax_code: str | None = None,
        hs_query: str | None = None,
        procedure_query: str | None = None,
    ) -> AutoGenTeamResult:
        tool_names = tuple(_tool_name(t) for t in self.toolkit)

        # Verify Free-mode policy blocks paid/tenant tools when include_paid=False.
        paid_tool_blocked = False
        if not self.toolkit.include_paid:
            try:
                await async_execute_law_tool(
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

        # Verify explicit approval gate blocks unapproved subscribe_changes without making HTTP calls.
        subscribe_approval_blocked = False
        by_name = self.toolkit.by_name()
        if (
            "subscribe_changes" in by_name
            and not self.toolkit.allow_subscribe_changes
            and not self.toolkit.has_approval_callback
        ):
            try:
                await _enforce_subscribe_approval_gate(
                    "subscribe_changes",
                    {"domains": ["tax"], "delivery_mode": "in_app_only"},
                    approval_callback=None,
                    allow_subscribe_changes=False,
                )
            except PermissionError:
                subscribe_approval_blocked = True

        transcript: list[AgentHandoffMessage] = []

        msg1 = await self.researcher.run(
            query=query,
            domains=domains,
            as_of_date=as_of_date,
            include_precedents=self.include_precedents,
            hs_query=hs_query,
            procedure_query=procedure_query,
        )
        transcript.append(msg1)

        if msg1.termination_signal in ("HOLD", "REFUSE"):
            return assert_team_result_safe(
                AutoGenTeamResult(
                    mode=mode,
                    backend=self.toolkit.backend,
                    mcp_workbench_backend=self.toolkit.mcp_workbench_config["backend"],
                    as_of_date=as_of_date,
                    termination_signal=msg1.termination_signal,
                    abstained=True,
                    confidence="insufficient_evidence",
                    answer=f"{msg1.termination_signal}: {msg1.summary}",
                    citations=(),
                    vbhn_references=tuple(msg1.payload.get("vbhn_references") or ()),
                    precedent_references=(),
                    template_references=(),
                    risk_summary=None,
                    warnings=tuple(msg1.payload.get("warnings") or ()),
                    handoff_transcript=tuple(transcript),
                    paid_tool_blocked=paid_tool_blocked,
                    subscribe_approval_blocked=subscribe_approval_blocked,
                    tool_names=tool_names,
                ),
                allow_partial=self.allow_partial,
            )

        msg2 = await self.verifier.run(
            msg1,
            query=query,
            as_of_date=as_of_date,
            allow_partial=self.allow_partial,
        )
        transcript.append(msg2)

        if msg2.termination_signal in ("HOLD", "REFUSE"):
            return assert_team_result_safe(
                AutoGenTeamResult(
                    mode=mode,
                    backend=self.toolkit.backend,
                    mcp_workbench_backend=self.toolkit.mcp_workbench_config["backend"],
                    as_of_date=as_of_date,
                    termination_signal=msg2.termination_signal,
                    abstained=True,
                    confidence="insufficient_evidence",
                    answer=f"{msg2.termination_signal}: {msg2.summary}",
                    citations=(),
                    vbhn_references=tuple(msg2.payload.get("vbhn_references") or ()),
                    precedent_references=tuple(msg2.payload.get("precedents") or ()),
                    template_references=(),
                    hs_tariff_references=tuple(msg2.payload.get("hs_tariffs") or ()),
                    procedure_references=tuple(msg2.payload.get("procedures") or ()),
                    risk_summary=None,
                    warnings=tuple(msg2.payload.get("warnings") or ()),
                    handoff_transcript=tuple(transcript),
                    paid_tool_blocked=paid_tool_blocked,
                    subscribe_approval_blocked=subscribe_approval_blocked,
                    tool_names=tool_names,
                ),
                allow_partial=self.allow_partial,
            )

        msg3 = await self.auditor.run(
            msg2,
            query=query,
            as_of_date=as_of_date,
            include_paid=self.toolkit.include_paid,
            tax_code=tax_code,
        )
        transcript.append(msg3)

        if msg3.termination_signal in ("HOLD", "REFUSE"):
            return assert_team_result_safe(
                AutoGenTeamResult(
                    mode=mode,
                    backend=self.toolkit.backend,
                    mcp_workbench_backend=self.toolkit.mcp_workbench_config["backend"],
                    as_of_date=as_of_date,
                    termination_signal=msg3.termination_signal,
                    abstained=True,
                    confidence="insufficient_evidence",
                    answer=f"{msg3.termination_signal}: {msg3.summary}",
                    citations=(),
                    vbhn_references=tuple(msg3.payload.get("vbhn_references") or ()),
                    precedent_references=tuple(msg3.payload.get("precedents") or ()),
                    template_references=(),
                    hs_tariff_references=tuple(msg3.payload.get("hs_tariffs") or ()),
                    procedure_references=tuple(msg3.payload.get("procedures") or ()),
                    risk_summary=None,
                    warnings=tuple(msg3.payload.get("warnings") or ()),
                    handoff_transcript=tuple(transcript),
                    paid_tool_blocked=paid_tool_blocked,
                    subscribe_approval_blocked=subscribe_approval_blocked,
                    tool_names=tool_names,
                ),
                allow_partial=self.allow_partial,
            )

        citation: VerifiedLegalCitation = msg3.payload["verified_citation"]
        confidence = str(msg3.payload.get("confidence") or "high")
        source_suffix = (
            f" Source: {citation.official_url}" if citation.official_url else ""
        )
        answer = (
            f"[{as_of_date}] {citation.doc_number} ({citation.node_uri}, "
            f"status={citation.effectiveness_status}, verdict={citation.citation_verdict}): "
            f"{citation.excerpt}{source_suffix}"
        )
        return assert_team_result_safe(
            AutoGenTeamResult(
                mode=mode,
                backend=self.toolkit.backend,
                mcp_workbench_backend=self.toolkit.mcp_workbench_config["backend"],
                as_of_date=as_of_date,
                termination_signal="APPROVE",
                abstained=False,
                confidence=confidence,
                answer=answer,
                citations=(citation,),
                vbhn_references=tuple(msg3.payload.get("vbhn_references") or ()),
                precedent_references=tuple(msg3.payload.get("precedents") or ()),
                template_references=tuple(msg3.payload.get("templates") or ()),
                hs_tariff_references=tuple(msg3.payload.get("hs_tariffs") or ()),
                procedure_references=tuple(msg3.payload.get("procedures") or ()),
                risk_summary=msg3.payload.get("risk_summary"),
                warnings=tuple(msg3.payload.get("warnings") or ()),
                handoff_transcript=tuple(transcript),
                paid_tool_blocked=paid_tool_blocked,
                subscribe_approval_blocked=subscribe_approval_blocked,
                tool_names=tool_names,
                disclaimer=NON_PROFESSIONAL_ADVICE_DISCLAIMER,
            ),
            allow_partial=self.allow_partial,
        )


async def run_autogen_legal_team(
    client: AsyncDosLawClient,
    *,
    mode: str,
    include_paid: bool = False,
    query: str = DEFAULT_QUERY,
    domains: Sequence[str] = DEFAULT_DOMAINS,
    as_of_date: str = DEFAULT_AS_OF_DATE,
    tax_code: str | None = None,
    hs_query: str | None = None,
    procedure_query: str | None = None,
    prefer_autogen: bool = True,
    approval_callback: ApprovalCallback | None = None,
    allow_subscribe_changes: bool = False,
) -> AutoGenTeamResult:
    """Build the AutoGen toolkit and execute the 3-role Vietnamese Legal Team."""
    toolkit = build_autogen_law_toolkit(
        client,
        include_paid=include_paid,
        read_only_only=False,
        prefer_autogen=prefer_autogen,
        approval_callback=approval_callback,
        allow_subscribe_changes=allow_subscribe_changes,
    )
    team = AutoGenLegalTeam(toolkit)
    return await team.run(
        client,
        mode=mode,
        query=query,
        domains=domains,
        as_of_date=as_of_date,
        tax_code=tax_code,
        hs_query=hs_query,
        procedure_query=procedure_query,
    )


def _start_offline_mock_server(
    *,
    confidence: str = "high",
    effectiveness_status: str = "effective",
    verdict: str = "supported",
    include_vbhn_item: bool = True,
    vbhn_only: bool = False,
    official_url: str = "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
    precedent_source_url: str = "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND000001",
    template_id: str = "curated:hop-dong-lao-dong",
    template_download_url: str | None = None,
    template_docx_path: str | None = "/v1/law/templates/curated:hop-dong-lao-dong/docx",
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
            if parsed.path == "/article":
                params = urllib.parse.parse_qs(parsed.query)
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
                                    "official_url": official_url,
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
                                "precedent_number": "01/2016/AL",
                                "title": "Án lệ số 01/2016/AL",
                                "status": "active",
                                "source_url": precedent_source_url,
                            }
                        ],
                        "total": 1,
                        "page": 1,
                        "limit": 2,
                    },
                )
                return

            if parsed.path.startswith("/case-law/"):
                slug = urllib.parse.unquote(parsed.path.removeprefix("/case-law/"))
                self._send_json(
                    200,
                    {
                        "slug": slug,
                        "precedent_number": "01/2016/AL",
                        "title": "Án lệ số 01/2016/AL",
                        "status": "active",
                        "source_url": precedent_source_url,
                        "legal_bases": ["vn/nd/2020/123-nd-cp"],
                    },
                )
                return

            if parsed.path == "/templates":
                self._send_json(
                    200,
                    {
                        "items": [
                            {
                                "id": template_id,
                                "title": "Mẫu hợp đồng lao động tiêu chuẩn",
                                "status": "valid",
                            }
                        ],
                        "total": 1,
                        "page": 1,
                        "limit": 2,
                    },
                )
                return

            if parsed.path.startswith("/templates/"):
                decoded_id = urllib.parse.unquote(parsed.path.removeprefix("/templates/"))
                self._send_json(
                    200,
                    {
                        "id": decoded_id,
                        "title": "Mẫu hợp đồng lao động tiêu chuẩn",
                        "status": "valid",
                        "download_url": template_download_url,
                        "docx_download_path": template_docx_path,
                    },
                )
                return

            if parsed.path == "/hs-codes":
                params = urllib.parse.parse_qs(parsed.query)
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
                params = urllib.parse.parse_qs(parsed.query)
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
                        "rates": [],
                        "best_preferential_rate": None,
                        "as_of": as_of_val,
                    },
                )
                return

            if parsed.path == "/procedures":
                params = urllib.parse.parse_qs(parsed.query)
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
                params = urllib.parse.parse_qs(parsed.query)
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
                        "legal_bases": [],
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
                    warnings.append("No matching grounded Vietnamese legal provision found.")
                else:
                    if include_vbhn_item:
                        evidence.append(
                            {
                                "node_uri": "vn/vbhn/2025/01-vbhn-btc/art-11",
                                "doc_uri": "vn/vbhn/2025/01-vbhn-btc",
                                "doc_number": "01/VBHN-BTC",
                                "version_id": "01950000-0000-7000-8000-000000000999",
                                "quality_tier": "silver",
                                "effectiveness_at_date": "effective",
                                "valid_range": ["2025-01-01", None],
                                "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=170001",
                                "excerpt": "Văn bản hợp nhất về hóa đơn điện tử (tham khảo hợp nhất).",
                                "related_modifications": [],
                            }
                        )
                    if not vbhn_only:
                        evidence.append(
                            {
                                "node_uri": "vn/nd/2020/123-nd-cp/art-11",
                                "doc_uri": "vn/nd/2020/123-nd-cp",
                                "doc_number": "123/2020/NĐ-CP",
                                "version_id": "01950000-0000-7000-8000-000000000123",
                                "quality_tier": "gold",
                                "effectiveness_at_date": effectiveness_status,
                                "valid_range": ["2022-07-01", None],
                                "official_url": official_url,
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
                self._send_json(
                    200,
                    {
                        "tax_code": body.get("tax_code", DEFAULT_TAX_CODE),
                        "taxpayer_status": "active",
                        "risk_level": "low",
                        "warnings": [],
                    },
                )
                return

            if self.path == "/watch/subscriptions":
                self._send_json(
                    200,
                    {
                        "subscription_id": "01950000-0000-7000-8000-000000000555",
                        "domains": body.get("domains", []),
                        "doc_uris": body.get("doc_uris", []),
                        "entity_profile_id": body.get("entity_profile_id"),
                        "webhook_url_host": None,
                        "signing_secret_once": None,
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


async def run_offline_demo(
    *,
    include_paid: bool = False,
    query: str = DEFAULT_QUERY,
    as_of_date: str = DEFAULT_AS_OF_DATE,
    tax_code: str | None = None,
    hs_query: str | None = DEFAULT_HS_QUERY,
    procedure_query: str | None = DEFAULT_PROCEDURE_QUERY,
) -> AutoGenTeamResult:
    """Execute the AutoGen v0.4+ 3-role legal team against a loopback mock server."""
    server = _start_offline_mock_server()
    try:
        port = server.server_address[1]
        async with AsyncDosLawClient(
            api_key=OFFLINE_DEMO_API_KEY,
            base_url=f"http://127.0.0.1:{port}",
            max_retries=0,
        ) as client:
            return await run_autogen_legal_team(
                client,
                mode="offline",
                include_paid=include_paid,
                query=query,
                as_of_date=as_of_date,
                tax_code=tax_code if include_paid else None,
                hs_query=hs_query,
                procedure_query=procedure_query,
            )
    finally:
        server.shutdown()
        server.server_close()


async def _run_live(
    *,
    include_paid: bool,
    query: str,
    as_of_date: str,
    tax_code: str | None,
    hs_query: str | None = None,
    procedure_query: str | None = None,
) -> AutoGenTeamResult:
    api_key = os.environ.get("DOS_API_KEY", "").strip()
    base_url = (
        os.environ.get("DOS_LAW_BASE_URL", "").strip() or DEFAULT_DOS_LAW_BASE_URL
    )
    async with AsyncDosLawClient(api_key=api_key, base_url=base_url) as client:
        return await run_autogen_legal_team(
            client,
            mode="live",
            include_paid=include_paid,
            query=query,
            as_of_date=as_of_date,
            tax_code=tax_code if include_paid else None,
            hs_query=hs_query,
            procedure_query=procedure_query,
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Microsoft AutoGen v0.4+ 22-tool multi-agent integration template for dos-law."
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Run against a self-contained local loopback mock server (no API key required).",
    )
    parser.add_argument(
        "--include-paid",
        action="store_true",
        help="Include paid/tenant tools (check_obligations, assess_regulatory_impact, business risk, subscribe_changes).",
    )
    parser.add_argument(
        "--query",
        default=DEFAULT_QUERY,
        help="Vietnamese legal Q&A query.",
    )
    parser.add_argument(
        "--as-of-date",
        default=DEFAULT_AS_OF_DATE,
        help="Point-in-time legal reference date (YYYY-MM-DD).",
    )
    parser.add_argument(
        "--tax-code",
        default=None,
        help="Optional Vietnamese MST/HKD tax code for paid business risk audit.",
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
            result = asyncio.run(
                run_offline_demo(
                    include_paid=args.include_paid,
                    query=args.query,
                    as_of_date=args.as_of_date,
                    tax_code=args.tax_code,
                    hs_query=args.hs_query if args.hs_query is not None else DEFAULT_HS_QUERY,
                    procedure_query=(
                        args.procedure_query
                        if args.procedure_query is not None
                        else DEFAULT_PROCEDURE_QUERY
                    ),
                )
            )
        else:
            api_key = os.environ.get("DOS_API_KEY", "").strip()
            if not api_key:
                print(
                    "Missing required environment variable: DOS_API_KEY.\n"
                    "Run against https://api.dos.ai/v1/law:\n"
                    '  DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src '
                    "python3 examples/python/integration_autogen.py\n"
                    "Or run the self-contained offline loopback demo (no API key needed):\n"
                    "  PYTHONPATH=sdks/python/src "
                    "python3 examples/python/integration_autogen.py --offline",
                    file=sys.stderr,
                )
                return 1
            result = asyncio.run(
                _run_live(
                    include_paid=args.include_paid,
                    query=args.query,
                    as_of_date=args.as_of_date,
                    tax_code=args.tax_code,
                    hs_query=args.hs_query,
                    procedure_query=args.procedure_query,
                )
            )
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    top = result.citations[0] if result.citations else None
    print(f"Mode: {result.mode} | Backend: {result.backend}")
    print(f"MCP Workbench: {result.mcp_workbench_backend} ({DEFAULT_DOS_MCP_URL})")
    print(
        f"AutoGen Tools ({len(result.tool_names)}): "
        f"{', '.join(result.tool_names)}"
    )
    print(
        f"As of: {result.as_of_date} | Termination: {result.termination_signal} "
        f"| Confidence: {result.confidence} | Abstained: {result.abstained}"
    )
    print(
        f"Top citation: {f'{top.doc_number} ({top.node_uri})' if top else 'none'}"
    )
    print(f"Effectiveness: {top.effectiveness_status if top else 'n/a'}")
    print(f"Citation verdict: {top.citation_verdict if top else 'n/a'}")
    print(
        f"VBHN separated: {len(result.vbhn_references)} | "
        f"Precedents: {len(result.precedent_references)} | "
        f"Templates: {len(result.template_references)} | "
        f"HS tariffs: {len(result.hs_tariff_references)} | "
        f"Procedures: {len(result.procedure_references)}"
    )
    print(
        f"Paid tools blocked in Free mode: {result.paid_tool_blocked} | "
        f"Subscribe approval blocked: {result.subscribe_approval_blocked}"
    )
    print(f"Disclaimer: {result.disclaimer}")
    print(f"Answer: {result.answer}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
