"""Zero-dependency deepset Haystack 2.x integration template using dos-law.

Wires `DosLawClient`, `get_law_tool_definitions`, and `execute_law_tool` into:
- Haystack 2.x `Tool`-compatible wrappers (`HaystackLawTool` / `HaystackLawToolset`,
  auto-upgrading to `haystack.tools.Tool` when `haystack-ai` is installed)
- Streamable HTTP `MCPToolset` config & builder (`build_haystack_mcp_toolset_config`
  / `build_haystack_mcp_toolset`, auto-upgrading to
  `haystack_integrations.tools.mcp.MCPToolset` + `StreamableHttpServerInfo`
  targeting `https://api.dos.ai/mcp/law` with `MCP-Protocol-Version: 2025-03-26`)
- `@component`-compatible Haystack 2.x legal GraphRAG pipeline components:
  1. `DosLawRetrieverComponent` (point-in-time grounded search + VBHN separation)
  2. `CitationVerificationGateComponent` (fail-closed citation, effectiveness,
     official host, and invoice/vendor `HOLD`/`REFUSE` risk gating)
  3. `RegulatoryAndTemplateComponent` (regulatory impact, curated/official
     templates, Supreme People's Court precedents, and out-of-band approval-gated
     `subscribe_changes`)

Exposes all 22 canonical DOS Law MCP tools (`17` Free read-only tools when
`include_paid=False`, `21` read-only tools when `include_paid=True` and
`read_only_only=True`, and all `22` tools including `subscribe_changes` when
`include_paid=True` and `read_only_only=False` with out-of-band approval),
including Vietnam HS/FTA tariff lookup (`search_hs_codes`, `get_hs_tariff`) and
DVCQG Administrative Procedures (`search_procedures`, `get_procedure` with strict
`https://dichvucong.gov.vn/` provenance and non-professional-advice disclaimers).

Supports both:
- `--offline` (or `DOS_OFFLINE=1`): self-contained loopback mock HTTP demo
  (zero external dependencies, no API key required)
- live mode: `DOS_API_KEY="dos_sk_..."` against `https://api.dos.ai/v1/law`
"""

from __future__ import annotations

import argparse
from dataclasses import asdict, dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import inspect
import json
import os
import re
import sys
import threading
from typing import Any, Callable, Iterator, Mapping, Optional, Sequence
import urllib.parse

from dos_law import (
    ANLE_SOURCE_URL_PREFIX,
    DEFAULT_MCP_URL,
    DVCQG_SOURCE_URL_PREFIX,
    DosLawClient,
    LawToolName,
    MCP_PROTOCOL_VERSION,
    execute_law_tool,
    extract_document_uri,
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
DEFAULT_DOS_LAW_MCP_URL = DEFAULT_MCP_URL
DEFAULT_MCP_PROTOCOL_VERSION = MCP_PROTOCOL_VERSION
OFFLINE_DEMO_API_KEY = "dos_sk_offline_demo"
DEFAULT_QUERY = "hóa đơn điện tử khởi tạo từ máy tính tiền"
DEFAULT_DOMAINS = ["tax", "e-invoices"]
DEFAULT_AS_OF_DATE = "2025-12-31"
DEFAULT_CLAIM_TEXT = (
    "Hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu "
    "điện tử với cơ quan thuế."
)
DEFAULT_DOC_URI = "vn/nd/2020/123-nd-cp"
DEFAULT_NODE_URI = "vn/nd/2020/123-nd-cp/art-11"
DEFAULT_VENDOR_TAX_CODE = "0101243150"
DEFAULT_INVOICE_DATE = "2025-12-15"
DEFAULT_TEMPLATE_ID = "curated:hop-dong-dich-vu-tu-van"
DEFAULT_PRECEDENT_SLUG = "an-le-so-09-2016-al"
DEFAULT_HS_CODE = "09012110"
DEFAULT_PROCEDURE_CODE = "2.002043.H26"
NON_PROFESSIONAL_ADVICE_DISCLAIMER = (
    "Thông tin tra cứu pháp luật, biểu thuế HS/FTA và thủ tục hành chính (TTHC) "
    "chỉ mang tính tham khảo tự động, không thay thế tư vấn của luật sư, đại lý thuế "
    "hoặc cơ quan hải quan/nhà nước có thẩm quyền."
)

APPROVAL_REQUIRED_TOOLS: frozenset[str] = frozenset({"subscribe_changes"})
EFFECTIVE_STATUSES: frozenset[str] = frozenset({"effective", "amended"})
VALID_URL_KINDS: frozenset[str] = frozenset({"statute", "template", "precedent", "procedure"})

# Canonical `check_invoice_vendor_risk` temporal_verdict enum (mcp/tools.json)
REFUSE_TEMPORAL_VERDICTS: frozenset[str] = frozenset(
    {"issued_during_adverse_notice_window", "seller_not_found"}
)
HOLD_TEMPORAL_VERDICTS: frozenset[str] = frozenset(
    {
        "seller_status_abnormal_date_unknown",
        "seller_status_unverified",
        "verification_required_unapproved_rule",
    }
)
ALLOW_TEMPORAL_VERDICTS: frozenset[str] = frozenset(
    {"no_notice_recorded_verify_directly", "issued_before_notice"}
)

# Canonical `check_business_risk` overall_status enum (mcp/tools.json)
REFUSE_BUSINESS_STATUSES: frozenset[str] = frozenset(
    {"adverse_bulletin_recorded", "not_found"}
)
HOLD_BUSINESS_STATUSES: frozenset[str] = frozenset(
    {"tax_status_abnormal", "status_unverified"}
)
ALLOW_BUSINESS_STATUSES: frozenset[str] = frozenset({"no_adverse_record"})

_JSON_TYPE_MAP: dict[str, Any] = {
    "string": str,
    "integer": int,
    "number": float,
    "boolean": bool,
    "array": list[Any],
    "object": dict[str, Any],
}


def _module_available(module_name: str) -> bool:
    try:
        return importlib.util.find_spec(module_name) is not None
    except ModuleNotFoundError:
        return False


def _resolve_json_type(prop_spec: Mapping[str, Any]) -> Any:
    raw = prop_spec.get("type", "")
    if isinstance(raw, list):
        non_null = [str(item) for item in raw if item != "null"]
        raw_type = non_null[0] if len(non_null) == 1 else ""
    else:
        raw_type = str(raw)
    if raw_type == "array":
        items_spec = prop_spec.get("items")
        if isinstance(items_spec, Mapping):
            item_py_type = _JSON_TYPE_MAP.get(str(items_spec.get("type", "")))
            if item_py_type is not None:
                return list[item_py_type]
        return list[Any]
    return _JSON_TYPE_MAP.get(raw_type, Any)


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
        raise ValueError("Haystack tool input must be a JSON object or mapping")

    if not isinstance(parsed, dict):
        raise ValueError("Haystack tool input must be a JSON object")
    return parsed


def extract_cited_article(node_uri: str | None) -> str | None:
    """Extract canonical Vietnamese article header (e.g. `Điều 11`) from an ELI URI."""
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


# ---------------------------------------------------------------------------
# Legal Safety Guardrails
# ---------------------------------------------------------------------------


def validate_official_legal_url(
    url: str | None,
    *,
    kind: str = "statute",
) -> str | None:
    """Verify official Vietnamese legal host requirements fail-closed.

    - `kind="precedent"`: must be HTTPS on `https://anle.toaan.gov.vn/...`
    - `kind="procedure"`: must be HTTPS on `https://dichvucong.gov.vn/...`
    - `kind="statute"` / `"template"`: must be HTTPS on `.gov.vn`, `vbpl.vn`,
      or `quochoi.vn` (enforced via `sanitize_official_gov_download_url`).
    """
    if kind not in VALID_URL_KINDS:
        raise ValueError(f"Unsupported legal URL kind: {kind!r}")
    sanitized = sanitize_official_gov_download_url(url)
    if sanitized is None:
        return None
    if kind == "precedent":
        parsed = urllib.parse.urlsplit(sanitized)
        if parsed.hostname != "anle.toaan.gov.vn" or not sanitized.startswith(
            ANLE_SOURCE_URL_PREFIX
        ):
            return None
    if kind == "procedure":
        if not is_valid_dvcqg_source_url(sanitized):
            return None
    return sanitized


def validate_precedent_reference(source_url: str | None) -> str:
    """Fail closed unless a Supreme People's Court precedent URL is on `anle.toaan.gov.vn`."""
    sanitized = validate_official_legal_url(source_url, kind="precedent")
    if sanitized is None:
        raise ValueError(
            "Precedent source_url must be a valid HTTPS URL under "
            f"{ANLE_SOURCE_URL_PREFIX} (got {source_url!r})"
        )
    return sanitized


def validate_template_reference(
    template_id: str,
    *,
    download_url: str | None = None,
    source_url: str | None = None,
    docx_download_path: str | None = None,
) -> dict[str, Any]:
    """Validate `curated:<slug>` or official `.gov.vn`/`vbpl.vn`/`quochoi.vn` templates."""
    if not is_valid_template_id(template_id):
        raise ValueError(f"Invalid DOS Law template_id: {template_id!r}")

    verified_download_url: str | None = None
    if download_url is not None:
        verified_download_url = validate_official_legal_url(download_url, kind="template")
        if verified_download_url is None:
            raise ValueError(
                "Template download_url must be HTTPS on .gov.vn, vbpl.vn, or quochoi.vn "
                f"(got {download_url!r})"
            )

    verified_source_url: str | None = None
    if source_url is not None:
        verified_source_url = validate_official_legal_url(source_url, kind="template")
        if verified_source_url is None:
            raise ValueError(
                "Template source_url must be HTTPS on .gov.vn, vbpl.vn, or quochoi.vn "
                f"(got {source_url!r})"
            )

    if template_id.startswith("curated:"):
        if not is_valid_curated_template_id(template_id):
            raise ValueError(f"Invalid curated template_id: {template_id!r}")
        if docx_download_path is not None and not is_valid_docx_download_path(
            docx_download_path
        ):
            raise ValueError(
                f"Invalid curated template docx_download_path: {docx_download_path!r}"
            )
        return {
            "template_id": template_id,
            "source_kind": "curated",
            "verified_download_url": verified_download_url,
            "verified_source_url": verified_source_url,
            "docx_download_path": docx_download_path,
        }

    return {
        "template_id": template_id,
        "source_kind": "official_gov",
        "verified_download_url": verified_download_url,
        "verified_source_url": verified_source_url,
        "docx_download_path": None,
    }


def validate_hs_tariff_reference(
    hs_code: str,
    *,
    source_url: str | None = None,
) -> dict[str, Any]:
    """Fail closed unless an HS code is valid 2/4/6/8 digits and source_url is safe HTTPS."""
    if not isinstance(hs_code, str) or not is_valid_hs_code(hs_code):
        raise ValueError(f"Invalid Vietnam HS code: {hs_code!r}")
    verified_source_url: str | None = None
    if source_url is not None:
        if not isinstance(source_url, str) or not is_safe_hs_source_url(source_url):
            raise ValueError(
                f"HS tariff source_url must be a clean HTTPS URL (got {source_url!r})"
            )
        verified_source_url = source_url.strip()
    return {
        "hs_code": hs_code.strip(),
        "verified_source_url": verified_source_url,
    }


def validate_procedure_reference(
    code_or_slug: str,
    *,
    source_url: str | None,
) -> dict[str, Any]:
    """Fail closed unless a TTHC procedure has a valid code/slug and `https://dichvucong.gov.vn/` provenance."""
    if not isinstance(code_or_slug, str) or not is_valid_procedure_code_or_slug(
        code_or_slug
    ):
        raise ValueError(f"Invalid canonical DVCQG procedure code/slug: {code_or_slug!r}")
    verified_url = validate_official_legal_url(source_url, kind="procedure")
    if verified_url is None:
        raise ValueError(
            "Procedure source_url must be a valid HTTPS URL under "
            f"{DVCQG_SOURCE_URL_PREFIX} (got {source_url!r})"
        )
    return {
        "code_or_slug": code_or_slug.strip(),
        "verified_source_url": verified_url,
    }


def partition_operative_and_vbhn_evidence(
    evidence: Sequence[Mapping[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Separate operative legal provisions from non-operative VBHN consolidated docs."""
    operative: list[dict[str, Any]] = []
    consolidated_vbhn: list[dict[str, Any]] = []
    for item in evidence:
        entry = dict(item)
        doc_uri = entry.get("node_uri") or entry.get("doc_uri")
        doc_number = entry.get("doc_number")
        if is_consolidated_legal_doc_ref(
            doc_uri=str(doc_uri) if isinstance(doc_uri, str) else None,
            doc_number=str(doc_number) if isinstance(doc_number, str) else None,
        ):
            entry["non_operative_consolidated"] = True
            consolidated_vbhn.append(entry)
        else:
            entry["non_operative_consolidated"] = False
            operative.append(entry)
    return operative, consolidated_vbhn


def validate_citation_verdict(
    verify_pack: Mapping[str, Any],
    *,
    cited_doc_number: str,
    allow_partial: bool = False,
) -> dict[str, Any]:
    """Fail closed unless `verify_citation` confirms existence, validity, and support."""
    verdict = verify_pack.get("verdict")
    allowed_verdicts = (
        ("supported", "partially_supported") if allow_partial else ("supported",)
    )
    if (
        verdict not in allowed_verdicts
        or verify_pack.get("citation_exists") is not True
        or verify_pack.get("effective_on_date") is not True
    ):
        raise RuntimeError(
            f"Citation verification failed closed: verdict={verdict} "
            f"effective_on_date={verify_pack.get('effective_on_date')} "
            f"doc={cited_doc_number}"
        )
    return dict(verify_pack)


def evaluate_vendor_risk_gate(
    risk_payload: Mapping[str, Any] | None,
) -> dict[str, Any]:
    """Enforce fail-closed `HOLD`/`REFUSE` gating for DOS Law MST & invoice risk schemas.

    Supports both canonical `check_invoice_vendor_risk` (`temporal_verdict` +
    `business_risk_summary.overall_status`) and `check_business_risk`
    (`overall_status`) schemas from `mcp/tools.json`, plus explicit policy
    overrides (`HOLD` / `REFUSE` / `ALLOW`). Fails closed to `HOLD` on missing
    or unrecognized payloads.
    """
    if not isinstance(risk_payload, Mapping) or not risk_payload:
        return {
            "decision": "HOLD",
            "blocked": True,
            "reason": "missing_vendor_risk_payload",
            "human_review_required": True,
        }

    # 1. Explicit policy decisions (e.g., upstream risk router)
    raw_action = risk_payload.get("action") or risk_payload.get("policy_decision")
    if isinstance(raw_action, str) and raw_action.strip():
        upper_action = raw_action.strip().upper()
        if upper_action in ("HOLD", "REFUSE"):
            return {
                "decision": upper_action,
                "blocked": True,
                "reason": f"policy_{upper_action.lower()}",
                "human_review_required": True,
            }

    # 2. Canonical `check_invoice_vendor_risk.temporal_verdict` (7-value enum)
    raw_temporal = risk_payload.get("temporal_verdict")
    temporal_decision: dict[str, Any] | None = None
    if isinstance(raw_temporal, str) and raw_temporal.strip():
        tv = raw_temporal.strip().lower()
        if tv in REFUSE_TEMPORAL_VERDICTS or tv == "refuse":
            return {
                "decision": "REFUSE",
                "blocked": True,
                "reason": tv,
                "human_review_required": True,
            }
        if tv in HOLD_TEMPORAL_VERDICTS or tv == "hold":
            return {
                "decision": "HOLD",
                "blocked": True,
                "reason": tv,
                "human_review_required": True,
            }
        if tv in ALLOW_TEMPORAL_VERDICTS or tv == "allow":
            temporal_decision = {
                "decision": "ALLOW",
                "blocked": False,
                "reason": tv,
                "human_review_required": bool(
                    risk_payload.get("human_review_required", False)
                ),
            }
        else:
            return {
                "decision": "HOLD",
                "blocked": True,
                "reason": f"unrecognized_temporal_verdict:{tv}",
                "human_review_required": True,
            }

    # 3. Canonical `overall_status` (top-level or nested `business_risk_summary.overall_status`)
    summary = risk_payload.get("business_risk_summary")
    raw_status = risk_payload.get("overall_status")
    if raw_status is None and isinstance(summary, Mapping):
        raw_status = summary.get("overall_status")

    if isinstance(raw_status, str) and raw_status.strip():
        status = raw_status.strip().lower()
        if status in REFUSE_BUSINESS_STATUSES:
            return {
                "decision": "REFUSE",
                "blocked": True,
                "reason": f"business_status_{status}",
                "human_review_required": True,
            }
        if status in HOLD_BUSINESS_STATUSES:
            return {
                "decision": "HOLD",
                "blocked": True,
                "reason": f"business_status_{status}",
                "human_review_required": True,
            }
        if status in ALLOW_BUSINESS_STATUSES:
            if temporal_decision is not None:
                return temporal_decision
            return {
                "decision": "ALLOW",
                "blocked": False,
                "reason": f"business_status_{status}",
                "human_review_required": bool(
                    risk_payload.get("human_review_required", False)
                ),
            }
        return {
            "decision": "HOLD",
            "blocked": True,
            "reason": f"unrecognized_business_status:{status}",
            "human_review_required": True,
        }

    if temporal_decision is not None:
        return temporal_decision

    return {
        "decision": "HOLD",
        "blocked": True,
        "reason": "unrecognized_vendor_risk_verdict",
        "human_review_required": True,
    }


# ---------------------------------------------------------------------------
# Zero-Dep Haystack 2.x Component, Document, Tool, and MCPToolset Layer
# ---------------------------------------------------------------------------


def _haystack_component(cls: type[Any]) -> type[Any]:
    """Apply `haystack.component` when installed, else attach zero-dep component metadata."""
    if _module_available("haystack"):
        try:
            from haystack import component  # type: ignore[import-not-found]

            return component(cls)
        except ImportError:
            pass
    cls.__haystack_component__ = True  # type: ignore[attr-defined]
    return cls


def _haystack_output_types(**outputs: Any) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Apply `haystack.component.output_types` when installed, else attach metadata."""
    if _module_available("haystack"):
        try:
            from haystack import component  # type: ignore[import-not-found]

            return component.output_types(**outputs)
        except (ImportError, AttributeError):
            pass

    def _decorator(fn: Callable[..., Any]) -> Callable[..., Any]:
        fn.__haystack_output_types__ = dict(outputs)  # type: ignore[attr-defined]
        return fn

    return _decorator


@dataclass(frozen=True)
class HaystackLegalDocument:
    """Zero-dependency `haystack.dataclasses.Document`-compatible legal evidence record."""

    id: str
    content: str
    meta: dict[str, Any] = field(default_factory=dict)
    score: float | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _to_haystack_document(
    *,
    doc_id: str,
    content: str,
    meta: Mapping[str, Any],
    score: float | None = None,
    prefer_haystack: bool = True,
) -> Any:
    if prefer_haystack and _module_available("haystack"):
        try:
            from haystack.dataclasses import Document  # type: ignore[import-not-found]

            return Document(id=doc_id, content=content, meta=dict(meta), score=score)
        except ImportError:
            pass
    return HaystackLegalDocument(
        id=doc_id,
        content=content,
        meta=dict(meta),
        score=score,
    )


def _build_haystack_signature_and_doc(
    tool_name: str,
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


def _enforce_out_of_band_approval(
    tool_name: str,
    *,
    approval_required: bool,
    approve_mutations: bool,
) -> None:
    if approval_required and approve_mutations is not True:
        raise PermissionError(
            f"Explicit out-of-band approval gate blocked mutation tool '{tool_name}'. "
            "Build the toolset with approve_mutations=True (or pass approve_mutation=True "
            "to RegulatoryAndTemplateComponent.run) only after human confirmation."
        )


def _execute_guarded_tool(
    client: DosLawClient,
    tool_name: str,
    arguments: Mapping[str, Any],
    *,
    include_paid: bool,
    read_only_only: bool,
    approval_required: bool,
    approve_mutations: bool,
) -> dict[str, Any]:
    cleaned = dict(arguments)
    # Never allow in-band model tool arguments to grant mutation approval.
    cleaned.pop("approve_mutation", None)
    _enforce_out_of_band_approval(
        tool_name,
        approval_required=approval_required,
        approve_mutations=approve_mutations,
    )
    if tool_name == "subscribe_changes":
        # Server-bound tenant_org_id must never be supplied by the agent.
        cleaned.pop("tenant_org_id", None)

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


@dataclass(frozen=True)
class HaystackLawTool:
    """Zero-dependency Haystack 2.x `Tool`-compatible wrapper for DOS Law tools."""

    name: str
    description: str
    parameters: dict[str, Any]
    function: Callable[..., dict[str, Any]]
    approval_required: bool
    _client: DosLawClient
    _include_paid: bool
    _read_only_only: bool
    _approve_mutations: bool = False

    def invoke(
        self,
        tool_input: Mapping[str, Any] | str | None = None,
        /,
        **kwargs: Any,
    ) -> dict[str, Any]:
        """Haystack 2.x `Tool.invoke(**kwargs)`-compatible execution entrypoint."""
        parsed = _parse_tool_input(tool_input, kwargs)
        return _execute_guarded_tool(
            self._client,
            self.name,
            parsed,
            include_paid=self._include_paid,
            read_only_only=self._read_only_only,
            approval_required=self.approval_required,
            approve_mutations=self._approve_mutations,
        )

    def run(
        self,
        tool_input: Mapping[str, Any] | str | None = None,
        /,
        **kwargs: Any,
    ) -> dict[str, Any]:
        """Alias for `.invoke(...)`."""
        return self.invoke(tool_input, **kwargs)

    def __call__(self, **kwargs: Any) -> dict[str, Any]:
        return self.invoke(**kwargs)


@dataclass(frozen=True)
class HaystackLawToolset:
    """Haystack 2.x `Toolset`-compatible container for scoped DOS Law tools."""

    tools: tuple[Any, ...]
    backend: str
    include_paid: bool
    read_only_only: bool
    approval_required_tools: tuple[str, ...]
    _client: DosLawClient | None = None
    _approve_mutations: bool = False

    def by_name(self) -> dict[str, Any]:
        return {_tool_name(tool): tool for tool in self.tools}

    def tool_names(self) -> list[str]:
        return [_tool_name(tool) for tool in self.tools]

    def execute_approved_mutation(
        self,
        tool_name: str,
        arguments: Mapping[str, Any],
        *,
        approve_mutation: bool,
    ) -> dict[str, Any]:
        """Out-of-band human-approved executor for mutation tools (`subscribe_changes`)."""
        if tool_name not in self.by_name():
            raise ValueError(
                f"{tool_name} is unavailable in this toolset (include_paid={self.include_paid}, "
                f"read_only_only={self.read_only_only})"
            )
        effective_approval = self._approve_mutations is True or approve_mutation is True
        _enforce_out_of_band_approval(
            tool_name,
            approval_required=tool_name in APPROVAL_REQUIRED_TOOLS,
            approve_mutations=effective_approval,
        )
        if self._client is None:
            raise RuntimeError("HaystackLawToolset is missing its bound DosLawClient")
        return _execute_guarded_tool(
            self._client,
            tool_name,
            arguments,
            include_paid=self.include_paid,
            read_only_only=self.read_only_only,
            approval_required=tool_name in APPROVAL_REQUIRED_TOOLS,
            approve_mutations=True,
        )

    def __getitem__(self, index: int) -> Any:
        return self.tools[index]

    def __iter__(self) -> Iterator[Any]:
        return iter(self.tools)

    def __len__(self) -> int:
        return len(self.tools)


def _tool_name(tool: Any) -> str:
    if getattr(tool, "name", None):
        return str(tool.name)
    func = getattr(tool, "function", None)
    if func is not None and getattr(func, "__name__", None):
        return str(func.__name__)
    raise ValueError(f"Unable to determine Haystack tool name for {tool!r}")


def _invoke_haystack_tool(tool: Any, arguments: Mapping[str, Any]) -> dict[str, Any]:
    if hasattr(tool, "invoke"):
        raw = tool.invoke(**dict(arguments))
    elif hasattr(tool, "run"):
        raw = tool.run(dict(arguments))
    elif hasattr(tool, "function"):
        raw = tool.function(**dict(arguments))
    else:
        raw = tool(**dict(arguments))
    if isinstance(raw, str):
        raw = json.loads(raw)
    if not isinstance(raw, Mapping):
        raise RuntimeError(f"Unexpected Haystack tool response: {raw!r}")
    return dict(raw)


def _make_haystack_callable(
    defn: Mapping[str, Any],
    *,
    client: DosLawClient,
    include_paid: bool,
    read_only_only: bool,
    approval_required: bool,
    approve_mutations: bool,
) -> Callable[..., dict[str, Any]]:
    tool_name = str(defn["name"])
    sig, annotations, doc = _build_haystack_signature_and_doc(
        tool_name,
        str(defn["description"]),
        defn["input_schema"],
    )

    def _haystack_tool_fn(*args: Any, **kwargs: Any) -> dict[str, Any]:
        # Strip any model-supplied approval flag; approval is strictly out-of-band.
        kwargs.pop("approve_mutation", None)
        bound = sig.bind(*args, **kwargs)
        bound.apply_defaults()
        cleaned = {k: v for k, v in bound.arguments.items() if v is not None}
        return _execute_guarded_tool(
            client,
            tool_name,
            cleaned,
            include_paid=include_paid,
            read_only_only=read_only_only,
            approval_required=approval_required,
            approve_mutations=approve_mutations,
        )

    _haystack_tool_fn.__name__ = tool_name
    _haystack_tool_fn.__qualname__ = tool_name
    _haystack_tool_fn.__doc__ = doc
    _haystack_tool_fn.__annotations__ = annotations
    _haystack_tool_fn.__signature__ = sig  # type: ignore[attr-defined]
    return _haystack_tool_fn


def _try_upgrade_to_haystack_tool(wrapper: HaystackLawTool) -> Any | None:
    if not (_module_available("haystack") or _module_available("haystack.tools")):
        return None
    try:
        from haystack.tools import Tool  # type: ignore[import-not-found]
    except ImportError:
        return None

    return Tool(
        name=wrapper.name,
        description=wrapper.description,
        parameters=wrapper.parameters,
        function=wrapper.function,
    )


def build_haystack_law_tools(
    client: DosLawClient,
    *,
    include_paid: bool = False,
    read_only_only: bool = False,
    names: Sequence[LawToolName] | None = None,
    prefer_haystack: bool = True,
    approve_mutations: bool = False,
) -> tuple[list[Any], str]:
    """Build Haystack 2.x `Tool`-compatible wrappers for DOS Law tools.

    Returns `(tools, backend_name)`. Auto-upgrades to `haystack.tools.Tool`
    when `haystack-ai` is installed and `prefer_haystack=True`.
    """
    definitions = get_law_tool_definitions(
        include_paid=include_paid,
        read_only_only=read_only_only,
        names=names,
    )

    tools: list[Any] = []
    upgraded_count = 0
    for defn in definitions:
        tool_name = str(defn["name"])
        approval_required = tool_name in APPROVAL_REQUIRED_TOOLS
        fn = _make_haystack_callable(
            defn,
            client=client,
            include_paid=include_paid,
            read_only_only=read_only_only,
            approval_required=approval_required,
            approve_mutations=approve_mutations is True,
        )
        wrapper = HaystackLawTool(
            name=tool_name,
            description=str(defn["description"]),
            parameters=defn["input_schema"],
            function=fn,
            approval_required=approval_required,
            _client=client,
            _include_paid=include_paid,
            _read_only_only=read_only_only,
            _approve_mutations=approve_mutations is True,
        )
        upgraded = _try_upgrade_to_haystack_tool(wrapper) if prefer_haystack else None
        if upgraded is not None:
            tools.append(upgraded)
            upgraded_count += 1
        else:
            tools.append(wrapper)

    backend = (
        "haystack.tools.Tool"
        if tools and upgraded_count == len(tools)
        else "HaystackLawTool (zero-dep haystack.tools.Tool-compatible)"
    )
    return tools, backend


def build_haystack_law_toolset(
    client: DosLawClient,
    *,
    include_paid: bool = False,
    read_only_only: bool = False,
    names: Sequence[LawToolName] | None = None,
    prefer_haystack: bool = True,
    approve_mutations: bool = False,
) -> HaystackLawToolset:
    """Build a scoped `HaystackLawToolset` exposing 17 Free, 21 Read-Only, or all 22 tools."""
    tools, backend = build_haystack_law_tools(
        client,
        include_paid=include_paid,
        read_only_only=read_only_only,
        names=names,
        prefer_haystack=prefer_haystack,
        approve_mutations=approve_mutations is True,
    )
    approval_tools = tuple(
        _tool_name(tool) for tool in tools if _tool_name(tool) in APPROVAL_REQUIRED_TOOLS
    )
    return HaystackLawToolset(
        tools=tuple(tools),
        backend=backend,
        include_paid=include_paid,
        read_only_only=read_only_only,
        approval_required_tools=approval_tools,
        _client=client,
        _approve_mutations=approve_mutations is True,
    )


@dataclass(frozen=True)
class HaystackMcpToolset:
    """Zero-dependency `haystack_integrations.tools.mcp.MCPToolset`-compatible descriptor."""

    server_info: dict[str, Any]
    tool_names: tuple[str, ...]
    approval_required_tools: tuple[str, ...]
    blocked_mutation_tools: tuple[str, ...] = ()
    backend: str = "HaystackMcpToolset (zero-dep StreamableHttpServerInfo-compatible)"


def build_haystack_mcp_toolset_config(
    *,
    api_key: str | None = None,
    endpoint: str = DEFAULT_DOS_LAW_MCP_URL,
    protocol_version: str = DEFAULT_MCP_PROTOCOL_VERSION,
    include_paid: bool = True,
    read_only_only: bool = False,
    approve_mutations: bool = False,
    names: Sequence[LawToolName] | None = None,
    timeout: int = 30,
) -> dict[str, Any]:
    """Build a Haystack `StreamableHttpServerInfo` + `MCPToolset` config dict.

    Targets `https://api.dos.ai/mcp/law` with `MCP-Protocol-Version: 2025-03-26`.
    Mutation tools (`subscribe_changes`) are withheld from `tool_names` unless
    `approve_mutations=True` (out-of-band opt-in).
    """
    parsed = urllib.parse.urlsplit(endpoint)
    is_valid_https = parsed.scheme == "https" and bool(parsed.hostname)
    is_valid_loopback = parsed.scheme == "http" and parsed.hostname in (
        "127.0.0.1",
        "localhost",
    )
    if not (is_valid_https or is_valid_loopback):
        raise ValueError(
            "MCP endpoint must use HTTPS with a valid host (or HTTP loopback for "
            f"offline tests), got {endpoint!r}"
        )

    definitions = get_law_tool_definitions(
        include_paid=include_paid,
        read_only_only=read_only_only,
        names=names,
    )
    all_candidate_names = [str(defn["name"]) for defn in definitions]
    blocked_mutations: list[str] = []
    if approve_mutations is True:
        tool_names = all_candidate_names
    else:
        tool_names = []
        for name in all_candidate_names:
            if name in APPROVAL_REQUIRED_TOOLS:
                blocked_mutations.append(name)
            else:
                tool_names.append(name)

    headers: dict[str, str] = {
        "MCP-Protocol-Version": protocol_version,
        "Accept": "application/json, text/event-stream",
    }
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    return {
        "transport": "streamable-http",
        "server_info_type": "StreamableHttpServerInfo",
        "server_info": {
            "url": endpoint,
            "headers": headers,
            "timeout": timeout,
        },
        "protocol_version": protocol_version,
        "tool_names": tool_names,
        "approval_required_tools": [
            name for name in all_candidate_names if name in APPROVAL_REQUIRED_TOOLS
        ],
        "blocked_mutation_tools": blocked_mutations,
    }


def build_haystack_mcp_toolset(
    *,
    api_key: str | None = None,
    endpoint: str = DEFAULT_DOS_LAW_MCP_URL,
    protocol_version: str = DEFAULT_MCP_PROTOCOL_VERSION,
    include_paid: bool = True,
    read_only_only: bool = False,
    approve_mutations: bool = False,
    names: Sequence[LawToolName] | None = None,
    timeout: int = 30,
    prefer_haystack_mcp: bool = True,
) -> Any:
    """Build a Haystack `MCPToolset` (auto-upgrading to `haystack_integrations.tools.mcp`)."""
    config = build_haystack_mcp_toolset_config(
        api_key=api_key,
        endpoint=endpoint,
        protocol_version=protocol_version,
        include_paid=include_paid,
        read_only_only=read_only_only,
        approve_mutations=approve_mutations is True,
        names=names,
        timeout=timeout,
    )
    if prefer_haystack_mcp and _module_available("haystack_integrations.tools.mcp"):
        try:
            from haystack_integrations.tools.mcp import (  # type: ignore[import-not-found]
                MCPToolset,
                StreamableHttpServerInfo,
            )

            server_info = StreamableHttpServerInfo(
                url=config["server_info"]["url"],
                headers=config["server_info"]["headers"],
                timeout=config["server_info"]["timeout"],
            )
            return MCPToolset(
                server_info=server_info,
                tool_names=config["tool_names"],
            )
        except ImportError:
            pass

    return HaystackMcpToolset(
        server_info=config["server_info"],
        tool_names=tuple(config["tool_names"]),
        approval_required_tools=tuple(config["approval_required_tools"]),
        blocked_mutation_tools=tuple(config["blocked_mutation_tools"]),
    )


# ---------------------------------------------------------------------------
# Haystack 2.x @component Pipeline Components
# ---------------------------------------------------------------------------


@_haystack_component
class DosLawRetrieverComponent:
    """Haystack 2.x `@component` retriever executing point-in-time Vietnamese legal GraphRAG.

    Calls `search_laws`, partitions operative provisions from non-operative VBHN
    consolidated texts (`is_consolidated_legal_doc_ref`), enriches the first valid
    operative provision via `get_article` and optional `get_related_laws`, and
    abstains fail-closed on `insufficient_evidence`.
    """

    def __init__(
        self,
        toolset: HaystackLawToolset,
        *,
        prefer_haystack_documents: bool = True,
    ) -> None:
        self._toolset = toolset
        self._prefer_haystack_documents = prefer_haystack_documents

    @_haystack_output_types(
        documents=list[Any],
        consolidated_vbhn_documents=list[Any],
        confidence=str,
        abstained=bool,
        warnings=list[str],
        related_edges=list[dict[str, Any]],
        as_of_date=str,
    )
    def run(
        self,
        query: str,
        *,
        domains: Sequence[str] | None = None,
        as_of_date: str = DEFAULT_AS_OF_DATE,
        min_tier: str = "silver",
        limit: int = 3,
        include_related_graph: bool = True,
    ) -> dict[str, Any]:
        tools = self._toolset.by_name()
        search_args: dict[str, Any] = {
            "query": query,
            "as_of_date": as_of_date,
            "min_tier": min_tier,
            "limit": limit,
        }
        if domains:
            search_args["domains"] = list(domains)

        search_pack = _invoke_haystack_tool(tools["search_laws"], search_args)
        confidence = str(search_pack.get("confidence") or "insufficient_evidence")
        warnings = list(search_pack.get("warnings") or [])
        raw_evidence = search_pack.get("evidence") or []

        if (
            search_pack.get("abstain")
            or confidence == "insufficient_evidence"
            or not raw_evidence
        ):
            return {
                "documents": [],
                "consolidated_vbhn_documents": [],
                "confidence": "insufficient_evidence",
                "abstained": True,
                "warnings": warnings,
                "related_edges": [],
                "as_of_date": as_of_date,
            }

        operative_raw, vbhn_raw = partition_operative_and_vbhn_evidence(raw_evidence)
        if vbhn_raw:
            warnings.append(
                f"Separated {len(vbhn_raw)} non-operative VBHN consolidated reference(s) "
                "from operative statutory citations."
            )

        vbhn_docs = [
            _to_haystack_document(
                doc_id=str(item.get("node_uri") or item.get("doc_number") or f"vbhn-{idx}"),
                content=str(item.get("excerpt") or ""),
                meta={
                    "doc_number": item.get("doc_number"),
                    "node_uri": item.get("node_uri"),
                    "version_id": item.get("version_id"),
                    "official_url": validate_official_legal_url(
                        item.get("official_url"), kind="statute"
                    ),
                    "non_operative_consolidated": True,
                    "as_of_date": as_of_date,
                },
                prefer_haystack=self._prefer_haystack_documents,
            )
            for idx, item in enumerate(vbhn_raw)
        ]

        if not operative_raw:
            warnings.append(
                "Abstained: only non-operative VBHN consolidated texts were returned; "
                "operative statutory provision required."
            )
            return {
                "documents": [],
                "consolidated_vbhn_documents": vbhn_docs,
                "confidence": "insufficient_evidence",
                "abstained": True,
                "warnings": warnings,
                "related_edges": [],
                "as_of_date": as_of_date,
            }

        operative_docs: list[Any] = []
        related_edges: list[dict[str, Any]] = []
        hydrated = False

        for item in operative_raw:
            node_uri = item.get("node_uri")
            doc_number = item.get("doc_number")
            if not isinstance(node_uri, str) or not node_uri.strip() or not doc_number:
                continue

            excerpt = str(item.get("excerpt") or "").strip()
            official_url = validate_official_legal_url(
                item.get("official_url"), kind="statute"
            )
            version_id = item.get("version_id")

            # Hydrate the first valid operative document with exact clause text from get_article
            if not hydrated and "get_article" in tools:
                hydrated = True
                article_pack = _invoke_haystack_tool(
                    tools["get_article"],
                    {"node_uri": node_uri, "as_of_date": as_of_date},
                )
                art_evidence = (article_pack.get("evidence_pack") or {}).get("evidence") or []
                if art_evidence and isinstance(art_evidence[0], Mapping):
                    art_top = art_evidence[0]
                    art_excerpt = str(art_top.get("excerpt") or "").strip()
                    if art_excerpt:
                        excerpt = art_excerpt
                    version_id = art_top.get("version_id") or version_id
                    art_url = validate_official_legal_url(
                        art_top.get("official_url"), kind="statute"
                    )
                    if art_url is not None:
                        official_url = art_url

                if include_related_graph and "get_related_laws" in tools:
                    try:
                        doc_uri = extract_document_uri(node_uri)
                    except ValueError:
                        doc_uri = ""
                    if doc_uri:
                        related_pack = _invoke_haystack_tool(
                            tools["get_related_laws"],
                            {"doc_uri": doc_uri, "depth": 1},
                        )
                        related_edges = list(related_pack.get("edges") or [])

            if not excerpt:
                continue

            operative_docs.append(
                _to_haystack_document(
                    doc_id=node_uri,
                    content=excerpt,
                    meta={
                        "doc_number": doc_number,
                        "node_uri": node_uri,
                        "version_id": version_id,
                        "official_url": official_url,
                        "raw_official_url": item.get("official_url"),
                        "quality_tier": item.get("quality_tier"),
                        "non_operative_consolidated": False,
                        "as_of_date": as_of_date,
                    },
                    prefer_haystack=self._prefer_haystack_documents,
                )
            )

        if not operative_docs:
            return {
                "documents": [],
                "consolidated_vbhn_documents": vbhn_docs,
                "confidence": "insufficient_evidence",
                "abstained": True,
                "warnings": warnings,
                "related_edges": [],
                "as_of_date": as_of_date,
            }

        return {
            "documents": operative_docs,
            "consolidated_vbhn_documents": vbhn_docs,
            "confidence": confidence,
            "abstained": False,
            "warnings": warnings,
            "related_edges": related_edges,
            "as_of_date": as_of_date,
        }


@_haystack_component
class CitationVerificationGateComponent:
    """Haystack 2.x `@component` enforcing fail-closed citation, effectiveness, host, and risk gates."""

    def __init__(
        self,
        toolset: HaystackLawToolset,
        *,
        allow_partial: bool = False,
    ) -> None:
        self._toolset = toolset
        self._allow_partial = allow_partial

    @_haystack_output_types(
        abstained=bool,
        verified_citations=list[dict[str, Any]],
        effectiveness_status=Optional[str],
        citation_verdict=Optional[str],
        risk_gate=Optional[dict[str, Any]],
        warnings=list[str],
        answer=str,
    )
    def run(
        self,
        documents: Sequence[Any],
        *,
        as_of_date: str = DEFAULT_AS_OF_DATE,
        abstained: bool = False,
        warnings: Sequence[str] = (),
        vendor_tax_code: str | None = None,
        invoice_date: str | None = None,
        invoice_amount_vnd: float | None = None,
    ) -> dict[str, Any]:
        out_warnings = list(warnings)
        tools = self._toolset.by_name()

        # Optional invoice/vendor risk gating (paid tools when enabled)
        risk_gate: dict[str, Any] | None = None
        if vendor_tax_code:
            if invoice_date and "check_invoice_vendor_risk" in tools:
                inv_args: dict[str, Any] = {
                    "tax_code": vendor_tax_code,
                    "invoice_date": invoice_date,
                }
                if invoice_amount_vnd is not None:
                    inv_args["invoice_amount_vnd"] = invoice_amount_vnd
                risk_payload = _invoke_haystack_tool(
                    tools["check_invoice_vendor_risk"], inv_args
                )
                risk_gate = evaluate_vendor_risk_gate(risk_payload)
            elif "check_business_risk" in tools:
                risk_payload = _invoke_haystack_tool(
                    tools["check_business_risk"],
                    {"tax_code": vendor_tax_code},
                )
                risk_gate = evaluate_vendor_risk_gate(risk_payload)
            else:
                risk_gate = {
                    "decision": "HOLD",
                    "blocked": True,
                    "reason": "vendor_risk_tool_unavailable_in_free_mode",
                    "human_review_required": True,
                }

        if risk_gate is not None and risk_gate["blocked"]:
            out_warnings.append(
                f"Vendor/invoice risk gate blocked execution: {risk_gate['decision']} "
                f"({risk_gate['reason']})."
            )
            return {
                "abstained": True,
                "verified_citations": [],
                "effectiveness_status": None,
                "citation_verdict": None,
                "risk_gate": risk_gate,
                "warnings": out_warnings,
                "answer": (
                    f"Blocked by vendor/invoice risk gate ({risk_gate['decision']}): "
                    f"reason={risk_gate['reason']}. Human review required."
                ),
            }

        if abstained or not documents:
            return {
                "abstained": True,
                "verified_citations": [],
                "effectiveness_status": None,
                "citation_verdict": None,
                "risk_gate": risk_gate,
                "warnings": out_warnings,
                "answer": (
                    "Abstained (insufficient_evidence): no grounded operative Vietnamese "
                    f"legal provision found as of {as_of_date}."
                ),
            }

        top_doc = documents[0]
        meta = dict(getattr(top_doc, "meta", {}) or {})
        node_uri = str(meta.get("node_uri") or "")
        doc_number = str(meta.get("doc_number") or "")
        version_id = meta.get("version_id")
        claim_text = str(getattr(top_doc, "content", "") or "").strip()

        if not claim_text:
            raise RuntimeError(
                f"Retrieved legal document has empty statutory excerpt for doc={doc_number}"
            )

        if is_consolidated_legal_doc_ref(doc_uri=node_uri, doc_number=doc_number):
            raise RuntimeError(
                f"VBHN consolidated reference cannot be used as operative legal basis: {doc_number}"
            )

        official_url = validate_official_legal_url(
            meta.get("official_url") or meta.get("raw_official_url"),
            kind="statute",
        )
        if official_url is None:
            raise RuntimeError(
                f"Official Vietnamese legal host verification failed closed for doc={doc_number}"
            )

        eff_pack = _invoke_haystack_tool(
            tools["check_effectiveness"],
            {"doc_uri_or_node_uri": node_uri, "as_of_date": as_of_date},
        )
        effectiveness_status = eff_pack.get("effectiveness_status")
        if effectiveness_status not in EFFECTIVE_STATUSES:
            raise RuntimeError(
                f"Temporal effectiveness gate failed closed: status={effectiveness_status} "
                f"as_of_date={as_of_date} doc={doc_number}"
            )

        verify_args: dict[str, Any] = {
            "claim_text": claim_text,
            "cited_doc_number": doc_number,
            "as_of_date": as_of_date,
        }
        cited_article = extract_cited_article(node_uri)
        if cited_article is not None:
            verify_args["cited_article"] = cited_article

        verify_raw = _invoke_haystack_tool(tools["verify_citation"], verify_args)
        verify_pack = validate_citation_verdict(
            verify_raw,
            cited_doc_number=doc_number,
            allow_partial=self._allow_partial,
        )
        citation_verdict = str(verify_pack["verdict"])

        verified_citation = {
            "doc_number": doc_number,
            "node_uri": node_uri,
            "version_id": version_id,
            "official_url": official_url,
            "effectiveness_status": effectiveness_status,
            "citation_verdict": citation_verdict,
            "excerpt": claim_text,
        }
        return {
            "abstained": False,
            "verified_citations": [verified_citation],
            "effectiveness_status": effectiveness_status,
            "citation_verdict": citation_verdict,
            "risk_gate": risk_gate,
            "warnings": out_warnings,
            "answer": (
                f"[{as_of_date}] {doc_number} ({node_uri}, status={effectiveness_status}, "
                f"verdict={citation_verdict}): {claim_text} Source: {official_url}"
            ),
        }


@_haystack_component
class RegulatoryAndTemplateComponent:
    """Haystack 2.x `@component` for precedents, templates, impact checks, and Legal Watch."""

    def __init__(self, toolset: HaystackLawToolset) -> None:
        self._toolset = toolset

    @_haystack_output_types(
        precedent=Optional[dict[str, Any]],
        template=Optional[dict[str, Any]],
        hs_tariff=Optional[dict[str, Any]],
        procedure=Optional[dict[str, Any]],
        regulatory_impact=Optional[dict[str, Any]],
        subscription=Optional[dict[str, Any]],
    )
    def run(
        self,
        *,
        precedent_slug: str | None = None,
        template_id: str | None = None,
        hs_code: str | None = None,
        procedure_code: str | None = None,
        as_of_date: str = DEFAULT_AS_OF_DATE,
        impact_request: Mapping[str, Any] | None = None,
        subscribe_request: Mapping[str, Any] | None = None,
        approve_mutation: bool = False,
    ) -> dict[str, Any]:
        tools = self._toolset.by_name()
        precedent_out: dict[str, Any] | None = None
        template_out: dict[str, Any] | None = None
        hs_tariff_out: dict[str, Any] | None = None
        procedure_out: dict[str, Any] | None = None
        impact_out: dict[str, Any] | None = None
        subscription_out: dict[str, Any] | None = None

        if precedent_slug and "get_precedent" in tools:
            prec = _invoke_haystack_tool(tools["get_precedent"], {"slug": precedent_slug})
            verified_url = validate_precedent_reference(prec.get("source_url"))
            precedent_out = {**prec, "verified_source_url": verified_url}

        if template_id and "get_template" in tools:
            tmpl = _invoke_haystack_tool(
                tools["get_template"],
                {"id": template_id, "as_of_date": as_of_date},
            )
            verified_ref = validate_template_reference(
                str(tmpl.get("id") or template_id),
                download_url=tmpl.get("download_url"),
                source_url=tmpl.get("source_url"),
                docx_download_path=tmpl.get("docx_download_path"),
            )
            template_out = {**tmpl, "verified_template_ref": verified_ref}

        if hs_code and "get_hs_tariff" in tools:
            hs_detail = _invoke_haystack_tool(
                tools["get_hs_tariff"],
                {"hs_code": hs_code, "as_of": as_of_date},
            )
            verified_hs = validate_hs_tariff_reference(
                str(hs_detail.get("code") or hs_code),
                source_url=hs_detail.get("source_url"),
            )
            hs_tariff_out = {**hs_detail, "verified_hs_ref": verified_hs}

        if procedure_code and "get_procedure" in tools:
            proc_detail = _invoke_haystack_tool(
                tools["get_procedure"],
                {"code_or_slug": procedure_code, "as_of_date": as_of_date},
            )
            verified_proc = validate_procedure_reference(
                str(proc_detail.get("procedure_code") or procedure_code),
                source_url=proc_detail.get("source_url"),
            )
            procedure_out = {**proc_detail, "verified_procedure_ref": verified_proc}

        if impact_request and "assess_regulatory_impact" in tools:
            impact_payload = _invoke_haystack_tool(
                tools["assess_regulatory_impact"],
                dict(impact_request),
            )
            if impact_payload.get("human_review_required") is not True:
                raise RuntimeError(
                    "assess_regulatory_impact must preserve human_review_required=True"
                )
            impact_out = impact_payload

        if subscribe_request is not None:
            sub_args = dict(subscribe_request)
            # Strip any untrusted in-band approval flag from subscribe_request.
            sub_args.pop("approve_mutation", None)
            subscription_out = self._toolset.execute_approved_mutation(
                "subscribe_changes",
                sub_args,
                approve_mutation=approve_mutation is True,
            )

        return {
            "precedent": precedent_out,
            "template": template_out,
            "hs_tariff": hs_tariff_out,
            "procedure": procedure_out,
            "regulatory_impact": impact_out,
            "subscription": subscription_out,
        }


# ---------------------------------------------------------------------------
# Haystack 2.x Pipeline Orchestration
# ---------------------------------------------------------------------------


class HaystackLegalPipeline:
    """Runnable Haystack 2.x-compatible GraphRAG + Citation Verification pipeline."""

    def __init__(
        self,
        *,
        retriever: DosLawRetrieverComponent,
        citation_gate: CitationVerificationGateComponent,
        regulatory_and_template: RegulatoryAndTemplateComponent,
    ) -> None:
        self.retriever = retriever
        self.citation_gate = citation_gate
        self.regulatory_and_template = regulatory_and_template

    def run(
        self,
        *,
        query: str = DEFAULT_QUERY,
        domains: Sequence[str] = DEFAULT_DOMAINS,
        as_of_date: str = DEFAULT_AS_OF_DATE,
        vendor_tax_code: str | None = None,
        invoice_date: str | None = None,
        invoice_amount_vnd: float | None = None,
        precedent_slug: str | None = None,
        template_id: str | None = None,
        hs_code: str | None = None,
        procedure_code: str | None = None,
        impact_request: Mapping[str, Any] | None = None,
        subscribe_request: Mapping[str, Any] | None = None,
        approve_mutation: bool = False,
    ) -> dict[str, Any]:
        retrieved = self.retriever.run(
            query=query,
            domains=domains,
            as_of_date=as_of_date,
        )
        gated = self.citation_gate.run(
            documents=retrieved["documents"],
            as_of_date=as_of_date,
            abstained=retrieved["abstained"],
            warnings=retrieved["warnings"],
            vendor_tax_code=vendor_tax_code,
            invoice_date=invoice_date,
            invoice_amount_vnd=invoice_amount_vnd,
        )
        aux = self.regulatory_and_template.run(
            precedent_slug=precedent_slug,
            template_id=template_id,
            hs_code=hs_code,
            procedure_code=procedure_code,
            as_of_date=as_of_date,
            impact_request=impact_request,
            subscribe_request=subscribe_request,
            approve_mutation=approve_mutation is True,
        )
        return {
            "retriever": retrieved,
            "citation_gate": gated,
            "regulatory_and_template": aux,
        }


def run_haystack_legal_pipeline(
    client: DosLawClient,
    *,
    mode: str,
    include_paid: bool = False,
    read_only_only: bool = False,
    approve_mutations: bool = False,
    query: str = DEFAULT_QUERY,
    domains: Sequence[str] = DEFAULT_DOMAINS,
    as_of_date: str = DEFAULT_AS_OF_DATE,
    vendor_tax_code: str | None = None,
    invoice_date: str | None = None,
    precedent_slug: str | None = DEFAULT_PRECEDENT_SLUG,
    template_id: str | None = DEFAULT_TEMPLATE_ID,
    hs_code: str | None = None,
    procedure_code: str | None = None,
    prefer_haystack: bool = True,
) -> dict[str, Any]:
    """Run the end-to-end Haystack 2.x Vietnamese Legal GraphRAG pipeline."""
    toolset = build_haystack_law_toolset(
        client,
        include_paid=include_paid,
        read_only_only=read_only_only,
        prefer_haystack=prefer_haystack,
        approve_mutations=approve_mutations is True,
    )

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

    pipeline = HaystackLegalPipeline(
        retriever=DosLawRetrieverComponent(
            toolset, prefer_haystack_documents=prefer_haystack
        ),
        citation_gate=CitationVerificationGateComponent(toolset),
        regulatory_and_template=RegulatoryAndTemplateComponent(toolset),
    )

    impact_request: dict[str, Any] | None = None
    if include_paid:
        date_a = min("2024-01-01", as_of_date)
        impact_request = {
            "node_uri": DEFAULT_NODE_URI,
            "date_a": date_a,
            "date_b": as_of_date,
            "entity_profile": {"entity_type": "sme"},
        }

    pipeline_out = pipeline.run(
        query=query,
        domains=domains,
        as_of_date=as_of_date,
        vendor_tax_code=vendor_tax_code,
        invoice_date=invoice_date,
        precedent_slug=precedent_slug,
        template_id=template_id,
        hs_code=hs_code,
        procedure_code=procedure_code,
        impact_request=impact_request,
    )

    retrieved = pipeline_out["retriever"]
    gated = pipeline_out["citation_gate"]
    aux = pipeline_out["regulatory_and_template"]
    top_cit = (gated["verified_citations"] or [None])[0]
    warnings_out = list(gated["warnings"])
    if aux.get("procedure") and aux["procedure"].get("has_drift_alert") is True:
        warnings_out.append(
            f"TTHC legal-basis drift alert on procedure '{aux['procedure'].get('procedure_code')}'; verify linked statutes before filing."
        )

    mcp_config = build_haystack_mcp_toolset_config(
        include_paid=include_paid,
        read_only_only=read_only_only,
        approve_mutations=approve_mutations is True,
    )

    return {
        "mode": mode,
        "backend": toolset.backend,
        "tool_names": toolset.tool_names(),
        "mcp_endpoint": mcp_config["server_info"]["url"],
        "mcp_protocol_version": mcp_config["protocol_version"],
        "as_of_date": as_of_date,
        "abstained": gated["abstained"],
        "confidence": retrieved["confidence"],
        "top_citation": (
            f"{top_cit['doc_number']} ({top_cit['node_uri']})" if top_cit else None
        ),
        "version_id": top_cit["version_id"] if top_cit else None,
        "official_url": top_cit["official_url"] if top_cit else None,
        "effectiveness_status": gated["effectiveness_status"],
        "citation_verdict": gated["citation_verdict"],
        "vbhn_separated_count": len(retrieved["consolidated_vbhn_documents"]),
        "risk_gate": gated["risk_gate"],
        "precedent_source_url": (
            aux["precedent"]["verified_source_url"] if aux["precedent"] else None
        ),
        "template_ref": (
            aux["template"]["verified_template_ref"] if aux["template"] else None
        ),
        "hs_tariff": aux["hs_tariff"],
        "procedure": aux["procedure"],
        "regulatory_impact": aux["regulatory_impact"],
        "paid_tool_blocked": paid_tool_blocked,
        "warnings": warnings_out,
        "disclaimer": NON_PROFESSIONAL_ADVICE_DISCLAIMER,
        "answer": gated["answer"],
    }


# ---------------------------------------------------------------------------
# Offline Loopback Mock Server & CLI
# ---------------------------------------------------------------------------


def _start_offline_mock_server(
    *,
    confidence: str = "high",
    effectiveness_status: str = "effective",
    verdict: str = "supported",
    effective_on_date_override: bool | None = True,
    include_vbhn_in_search: bool = True,
    temporal_verdict: str = "no_notice_recorded_verify_directly",
    business_overall_status: str = "no_adverse_record",
    official_url: str = "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
    precedent_source_url: str = "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND010109",
    template_download_url: str | None = None,
    template_source_url: str | None = "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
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
                node_uri = (params.get("node_uri") or [DEFAULT_NODE_URI])[0]
                as_of_date = (params.get("as_of_date") or [DEFAULT_AS_OF_DATE])[0]
                self._send_json(
                    200,
                    {
                        "breadcrumbs": [
                            {
                                "node_uri": DEFAULT_DOC_URI,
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

            if parsed.path.startswith("/case-law/"):
                slug = urllib.parse.unquote(parsed.path.removeprefix("/case-law/"))
                self._send_json(
                    200,
                    {
                        "slug": slug,
                        "precedent_number": "09/2016/AL",
                        "title": "Án lệ số 09/2016/AL về xác định lãi suất nợ quá hạn",
                        "domain": "commercial",
                        "status": "effective",
                        "source_url": precedent_source_url,
                    },
                )
                return

            if parsed.path.startswith("/templates/"):
                tmpl_id = urllib.parse.unquote(parsed.path.removeprefix("/templates/"))
                self._send_json(
                    200,
                    {
                        "id": tmpl_id,
                        "title": "Hợp đồng dịch vụ tư vấn pháp lý",
                        "source_type": "curated" if tmpl_id.startswith("curated:") else "official",
                        "download_url": template_download_url,
                        "source_url": template_source_url,
                        "docx_download_path": (
                            f"/v1/law/templates/{tmpl_id}/docx"
                            if tmpl_id.startswith("curated:")
                            else None
                        ),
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
                                "code": DEFAULT_HS_CODE,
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
                hs_code_val = urllib.parse.unquote(parsed.path.removeprefix("/hs-codes/"))
                as_of_val = (params.get("as_of") or [DEFAULT_AS_OF_DATE])[0]
                self._send_json(
                    200,
                    {
                        "code": hs_code_val,
                        "code_formatted": "0901.21.10",
                        "parent_code": "090121",
                        "level": 8,
                        "chapter": hs_code_val[:2],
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
                                "procedure_code": DEFAULT_PROCEDURE_CODE,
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
                        "procedure_code": DEFAULT_PROCEDURE_CODE,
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
            try:
                body = json.loads(raw)
            except ValueError:
                self._send_json(400, {"error": {"code": "BAD_REQUEST"}})
                return

            if self.path == "/search":
                evidence: list[dict[str, Any]] = []
                warnings: list[str] = []
                if confidence == "insufficient_evidence":
                    warnings.append("No matching grounded Vietnamese legal provision found.")
                else:
                    evidence.append(
                        {
                            "node_uri": DEFAULT_NODE_URI,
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
                    if include_vbhn_in_search:
                        evidence.append(
                            {
                                "node_uri": "vn/vbhn/2025/05-vbhn-btc/art-11",
                                "doc_number": "05/VBHN-BTC",
                                "version_id": "01950000-0000-7000-8000-000000000999",
                                "quality_tier": "silver",
                                "effectiveness_at_date": "effective",
                                "valid_range": ["2025-06-01", None],
                                "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=177001",
                                "excerpt": "Văn bản hợp nhất (chỉ mang tính tham khảo).",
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
                        "uri": body.get("doc_uri_or_node_uri", DEFAULT_NODE_URI),
                        "as_of_date": body.get("as_of_date", DEFAULT_AS_OF_DATE),
                        "effectiveness_status": effectiveness_status,
                        "valid_range": ["2022-07-01", None],
                        "modifying_edges": [],
                        "warnings": [],
                    },
                )
                return

            if self.path == "/related":
                self._send_json(
                    200,
                    {
                        "root_doc_uri": body.get("doc_uri", DEFAULT_DOC_URI),
                        "depth": body.get("depth", 1),
                        "edges": [
                            {
                                "edge_id": "01950000-0000-7000-8000-000000000201",
                                "source_node_uri": "vn/nd/2025/70-nd-cp",
                                "target_node_uri": DEFAULT_DOC_URI,
                                "relation_type": "amends",
                                "valid_range": ["2025-06-01", None],
                                "confidence": 0.99,
                            }
                        ],
                    },
                )
                return

            if self.path == "/citations/verify":
                exists = verdict != "not_found"
                effective_on_date = (
                    False if verdict == "expired" else effective_on_date_override
                )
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

            if self.path == "/compliance/impact":
                self._send_json(
                    200,
                    {
                        "target_uri": body.get("node_uri") or body.get("doc_uri") or DEFAULT_NODE_URI,
                        "date_a": body.get("date_a", "2024-01-01"),
                        "date_b": body.get("date_b", DEFAULT_AS_OF_DATE),
                        "impact_level": "medium",
                        "added_obligations": [],
                        "modified_obligations": [],
                        "removed_obligations": [],
                        "affected_rule_codes": ["EINVOICE_POS_2025"],
                        "action_items": ["Review POS e-invoice connectivity requirements."],
                        "transition_notes": [],
                        "diff_summary": {"changed_clauses": 1},
                        "source_version_ids": ["01950000-0000-7000-8000-000000000123"],
                        "human_review_required": True,
                        "warnings": [],
                    },
                )
                return

            if self.path == "/risk/invoice-check":
                self._send_json(
                    200,
                    {
                        "tax_code": body.get("tax_code", DEFAULT_VENDOR_TAX_CODE),
                        "invoice_date": body.get("invoice_date", DEFAULT_INVOICE_DATE),
                        "temporal_verdict": temporal_verdict,
                        "business_risk_summary": {
                            "overall_status": business_overall_status,
                        },
                        "human_review_required": temporal_verdict
                        not in ALLOW_TEMPORAL_VERDICTS,
                    },
                )
                return

            if self.path == "/risk/lookup":
                self._send_json(
                    200,
                    {
                        "tax_code": body.get("tax_code", DEFAULT_VENDOR_TAX_CODE),
                        "overall_status": business_overall_status,
                        "human_review_required": business_overall_status
                        not in ALLOW_BUSINESS_STATUSES,
                    },
                )
                return

            if self.path == "/watch/subscriptions":
                self._send_json(
                    200,
                    {
                        "subscription_id": "01950000-0000-7000-8000-000000000301",
                        "domains": body.get("domains", ["tax"]),
                        "doc_uris": body.get("doc_uris", []),
                        "entity_profile_id": body.get("entity_profile_id"),
                        "webhook_url_host": "example.com",
                        "signing_secret_once": "whsec_offline_demo_placeholder_32ch",
                        "created_at": "2025-12-31T00:00:00Z",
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
    read_only_only: bool = False,
    query: str = DEFAULT_QUERY,
    as_of_date: str = DEFAULT_AS_OF_DATE,
    vendor_tax_code: str | None = None,
    invoice_date: str | None = None,
    hs_code: str | None = DEFAULT_HS_CODE,
    procedure_code: str | None = DEFAULT_PROCEDURE_CODE,
    temporal_verdict: str = "no_notice_recorded_verify_directly",
    business_overall_status: str = "no_adverse_record",
) -> dict[str, Any]:
    """Execute the Haystack 2.x integration template against a local loopback mock server."""
    server = _start_offline_mock_server(
        temporal_verdict=temporal_verdict,
        business_overall_status=business_overall_status,
    )
    try:
        port = server.server_address[1]
        client = DosLawClient(
            api_key=OFFLINE_DEMO_API_KEY,
            base_url=f"http://127.0.0.1:{port}",
            max_retries=0,
        )
        return run_haystack_legal_pipeline(
            client,
            mode="offline",
            include_paid=include_paid,
            read_only_only=read_only_only,
            query=query,
            as_of_date=as_of_date,
            vendor_tax_code=vendor_tax_code,
            invoice_date=invoice_date,
            hs_code=hs_code,
            procedure_code=procedure_code,
        )
    finally:
        server.shutdown()
        server.server_close()


def _run_live(
    *,
    include_paid: bool,
    read_only_only: bool,
    query: str,
    as_of_date: str,
    vendor_tax_code: str | None,
    invoice_date: str | None,
    hs_code: str | None = None,
    procedure_code: str | None = None,
) -> dict[str, Any]:
    api_key = os.environ.get("DOS_API_KEY", "").strip()
    base_url = (
        os.environ.get("DOS_LAW_BASE_URL", "").strip() or DEFAULT_DOS_LAW_BASE_URL
    )
    client = DosLawClient(api_key=api_key, base_url=base_url)
    return run_haystack_legal_pipeline(
        client,
        mode="live",
        include_paid=include_paid,
        read_only_only=read_only_only,
        query=query,
        as_of_date=as_of_date,
        vendor_tax_code=vendor_tax_code,
        invoice_date=invoice_date,
        hs_code=hs_code,
        procedure_code=procedure_code,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="deepset Haystack 2.x 22-tool legal GraphRAG & MCPToolset template for dos-law."
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Run against a self-contained local loopback mock server (no API key required).",
    )
    parser.add_argument(
        "--include-paid",
        action="store_true",
        help="Include all 22 canonical MCP tools (17 Free + 5 Paid compliance, risk, and Legal Watch tools).",
    )
    parser.add_argument(
        "--read-only-only",
        action="store_true",
        help="Exclude mutation tools (subscribe_changes).",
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
        "--vendor-tax-code",
        default=None,
        help="Optional vendor MST for invoice/business risk gating.",
    )
    parser.add_argument(
        "--invoice-date",
        default=None,
        help="Optional invoice date (YYYY-MM-DD) for temporal vendor risk gating.",
    )
    parser.add_argument(
        "--hs-code",
        default=None,
        help="Optional 2/4/6/8-digit Vietnam HS code for tariff lookup (e.g., 09012110).",
    )
    parser.add_argument(
        "--procedure-code",
        default=None,
        help="Optional canonical DVCQG TTHC procedure code or slug (e.g., 2.002043.H26).",
    )
    args = parser.parse_args(argv)
    offline = args.offline or os.environ.get("DOS_OFFLINE") == "1"

    try:
        if offline:
            result = run_offline_demo(
                include_paid=args.include_paid,
                read_only_only=args.read_only_only,
                query=args.query,
                as_of_date=args.as_of_date,
                vendor_tax_code=args.vendor_tax_code,
                invoice_date=args.invoice_date,
                hs_code=args.hs_code if args.hs_code is not None else DEFAULT_HS_CODE,
                procedure_code=(
                    args.procedure_code
                    if args.procedure_code is not None
                    else DEFAULT_PROCEDURE_CODE
                ),
            )
        else:
            api_key = os.environ.get("DOS_API_KEY", "").strip()
            if not api_key:
                print(
                    "Missing required environment variable: DOS_API_KEY.\n"
                    "Run against https://api.dos.ai/v1/law:\n"
                    '  DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src '
                    "python3 examples/python/integration_haystack.py\n"
                    "Or run the self-contained offline loopback demo (no API key needed):\n"
                    "  PYTHONPATH=sdks/python/src "
                    "python3 examples/python/integration_haystack.py --offline",
                    file=sys.stderr,
                )
                return 1
            result = _run_live(
                include_paid=args.include_paid,
                read_only_only=args.read_only_only,
                query=args.query,
                as_of_date=args.as_of_date,
                vendor_tax_code=args.vendor_tax_code,
                invoice_date=args.invoice_date,
                hs_code=args.hs_code,
                procedure_code=args.procedure_code,
            )
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    print(f"Mode: {result['mode']} | Backend: {result['backend']}")
    print(f"MCP Endpoint: {result['mcp_endpoint']} (protocol {result['mcp_protocol_version']})")
    print(f"Haystack Tools ({len(result['tool_names'])}): {', '.join(result['tool_names'])}")
    print(
        f"As of: {result['as_of_date']} | Search confidence: {result['confidence']} "
        f"| Abstained: {result['abstained']} | VBHN separated: {result['vbhn_separated_count']}"
    )
    print(f"Top citation: {result['top_citation'] or 'none'}")
    print(f"Effectiveness: {result['effectiveness_status'] or 'n/a'}")
    print(f"Citation verdict: {result['citation_verdict'] or 'n/a'}")
    print(f"Paid tools blocked in Free mode: {result['paid_tool_blocked']}")
    print(f"Disclaimer: {result['disclaimer']}")
    print(f"Answer: {result['answer']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
