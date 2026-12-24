"""Zero-dependency Google ADK integration template using dos-law.

Wires `get_law_tool_definitions` and `execute_law_tool` into Google ADK
`FunctionTool`-compatible tool wrappers and a `BaseToolset`-compatible toolset
builder (auto-upgrading to `google.adk.tools.FunctionTool` when `google-adk`
is installed), plus a runnable 2-agent Vietnamese legal research & citation
verification workflow (`search_laws` -> `get_article` -> `check_effectiveness`
-> `verify_citation`) that abstains cleanly on `insufficient_evidence`.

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
from typing import Any, Callable, Iterator, Mapping, Optional, Sequence
import urllib.parse

from dos_law import (
    DosLawClient,
    LawToolName,
    execute_law_tool,
    get_law_tool_definitions,
)

DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law"
OFFLINE_DEMO_API_KEY = "dos_sk_offline_demo"
DEFAULT_QUERY = "hóa đơn điện tử khởi tạo từ máy tính tiền"
DEFAULT_DOMAINS = ["tax", "e-invoices"]
DEFAULT_AS_OF_DATE = "2025-12-31"
DEFAULT_CLAIM_TEXT = (
    "Hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu "
    "điện tử với cơ quan thuế."
)
NON_PROFESSIONAL_ADVICE_DISCLAIMER_EN = (
    "Not legal advice, not tax advice, and not professional advice. For general "
    "legal and tax information only — always verify against official Vietnamese "
    "statutory texts and consult a licensed lawyer or certified tax adviser "
    "before making legal, tax, or filing decisions."
)
NON_PROFESSIONAL_ADVICE_DISCLAIMER_VI = (
    "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, "
    "không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu "
    "văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia "
    "thuế trước khi quyết định."
)

KNOWLEDGE_RESEARCHER_TOOLS: tuple[LawToolName, ...] = (
    "search_laws",
    "get_article",
    "get_law_as_of",
    "check_effectiveness",
    "compare_versions",
    "get_related_laws",
    "get_recent_changes",
    "get_wiki_topic",
    "search_precedents",
    "get_precedent",
    "search_templates",
    "get_template",
    "search_hs_codes",
    "get_hs_tariff",
    "search_procedures",
    "get_procedure",
)
CITATION_VERIFIER_TOOLS: tuple[LawToolName, ...] = (
    "verify_citation",
    "check_effectiveness",
)
EFFECTIVE_STATUSES: frozenset[str] = frozenset({"effective", "amended"})

_JSON_TYPE_MAP: dict[str, Any] = {
    "string": str,
    "integer": int,
    "number": float,
    "boolean": bool,
    "array": list[Any],
    "object": dict[str, Any],
}


def _resolve_json_type(prop_spec: Mapping[str, Any]) -> Any:
    raw = prop_spec.get("type", "")
    if isinstance(raw, list):
        non_null = [t for t in raw if t != "null"]
        raw = non_null[0] if non_null else ""
    raw_type = str(raw)
    if raw_type == "array":
        items_spec = prop_spec.get("items")
        if isinstance(items_spec, Mapping):
            item_py_type = _JSON_TYPE_MAP.get(str(items_spec.get("type", "")))
            if item_py_type is not None:
                return list[item_py_type]
        return list[Any]
    return _JSON_TYPE_MAP.get(raw_type, Any)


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
        raise ValueError("Google ADK tool input must be a JSON object or mapping")

    if not isinstance(parsed, dict):
        raise ValueError("Google ADK tool input must be a JSON object")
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


def _build_adk_signature_and_doc(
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


@dataclass(frozen=True)
class GoogleAdkLawTool:
    """Zero-dependency Google ADK `FunctionTool`-compatible wrapper."""

    name: str
    description: str
    args_schema: dict[str, Any]
    func: Callable[..., dict[str, Any]]
    _client: DosLawClient
    _include_paid: bool
    _read_only_only: bool

    def run(
        self,
        tool_input: Mapping[str, Any] | str | None = None,
        /,
        **kwargs: Any,
    ) -> dict[str, Any]:
        """Execute the DOS Law tool synchronously and return a JSON-serializable dict."""
        parsed = _parse_tool_input(tool_input, kwargs)
        result = execute_law_tool(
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
            return _format_abstain_payload(result)
        return dict(result) if isinstance(result, Mapping) else {"result": result}

    async def run_async(
        self,
        *,
        args: Mapping[str, Any],
        tool_context: Any = None,
    ) -> dict[str, Any]:
        """Google ADK `FunctionTool.run_async(...)`-compatible entrypoint."""
        del tool_context
        if not isinstance(args, Mapping):
            raise ValueError("Google ADK tool args must be a mapping")
        return self.run(args)

    def __call__(self, **kwargs: Any) -> dict[str, Any]:
        return self.run(**kwargs)


@dataclass(frozen=True)
class GoogleAdkLawToolset:
    """Google ADK `BaseToolset`-compatible container for scoped DOS Law tools."""

    tools: tuple[Any, ...]
    backend: str
    include_paid: bool
    read_only_only: bool

    def by_name(self) -> dict[str, Any]:
        """Return a mapping of tool name to tool object."""
        return {_tool_name(tool): tool for tool in self.tools}

    async def get_tools(self, readonly_context: Any = None) -> list[Any]:
        """Return ADK-compatible tools for `LlmAgent` toolset resolution."""
        del readonly_context
        return list(self.tools)

    async def close(self) -> None:
        """Close toolset resources (no-op for stateless REST clients)."""
        return None

    def __getitem__(self, index: int) -> Any:
        return self.tools[index]

    def __iter__(self) -> Iterator[Any]:
        return iter(self.tools)

    def __len__(self) -> int:
        return len(self.tools)


def _make_adk_callable(
    defn: Mapping[str, Any],
    *,
    client: DosLawClient,
    include_paid: bool,
    read_only_only: bool,
) -> Callable[..., dict[str, Any]]:
    tool_name = str(defn["name"])
    sig, annotations, doc = _build_adk_signature_and_doc(
        tool_name,
        str(defn["description"]),
        defn["input_schema"],
    )

    def _adk_tool_fn(*args: Any, **kwargs: Any) -> dict[str, Any]:
        bound = sig.bind(*args, **kwargs)
        bound.apply_defaults()
        cleaned = {k: v for k, v in bound.arguments.items() if v is not None}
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

    _adk_tool_fn.__name__ = tool_name
    _adk_tool_fn.__qualname__ = tool_name
    _adk_tool_fn.__doc__ = doc
    _adk_tool_fn.__annotations__ = annotations
    _adk_tool_fn.__signature__ = sig  # type: ignore[attr-defined]
    return _adk_tool_fn


def _try_upgrade_to_adk_function_tool(wrapper: GoogleAdkLawTool) -> Any | None:
    if not (_module_available("google.adk") or _module_available("google.adk.tools")):
        return None
    try:
        from google.adk.tools import FunctionTool  # type: ignore[import-not-found]
    except ImportError:
        try:
            from google.adk.tools.function_tool import (  # type: ignore[import-not-found]
                FunctionTool,
            )
        except ImportError:
            return None

    return FunctionTool(func=wrapper.func)


def _tool_name(tool: Any) -> str:
    if getattr(tool, "name", None):
        return str(tool.name)
    func = getattr(tool, "func", None)
    if func is not None and getattr(func, "__name__", None):
        return str(func.__name__)
    raise ValueError(f"Unable to determine ADK tool name for {tool!r}")


def _invoke_adk_tool(tool: Any, arguments: Mapping[str, Any]) -> dict[str, Any]:
    if hasattr(tool, "run"):
        raw = tool.run(dict(arguments))
    elif hasattr(tool, "func"):
        raw = tool.func(**dict(arguments))
    else:
        raw = tool(**dict(arguments))
    if isinstance(raw, str):
        raw = json.loads(raw)
    if not isinstance(raw, Mapping):
        raise RuntimeError(f"Unexpected Google ADK tool response: {raw!r}")
    return dict(raw)


def build_google_adk_law_tools(
    client: DosLawClient,
    *,
    include_paid: bool = False,
    read_only_only: bool = False,
    names: Sequence[LawToolName] | None = None,
    prefer_google_adk: bool = True,
) -> tuple[list[Any], str]:
    """Build Google ADK `FunctionTool`-compatible wrappers from `dos_law`.

    Returns `(tools, backend_name)`. If `google-adk` is installed and
    `prefer_google_adk=True`, returns real `google.adk.tools.FunctionTool`
    instances wrapping signature-typed callables; otherwise returns
    zero-dependency `GoogleAdkLawTool` wrappers exposing `.name`, `.description`,
    `.args_schema`, `.func`, `.run(...)`, and `await .run_async(...)`.
    """
    definitions = get_law_tool_definitions(
        include_paid=include_paid,
        read_only_only=read_only_only,
        names=names,
    )

    tools: list[Any] = []
    upgraded_count = 0
    for defn in definitions:
        fn = _make_adk_callable(
            defn,
            client=client,
            include_paid=include_paid,
            read_only_only=read_only_only,
        )
        wrapper = GoogleAdkLawTool(
            name=defn["name"],
            description=defn["description"],
            args_schema=defn["input_schema"],
            func=fn,
            _client=client,
            _include_paid=include_paid,
            _read_only_only=read_only_only,
        )
        upgraded = (
            _try_upgrade_to_adk_function_tool(wrapper) if prefer_google_adk else None
        )
        if upgraded is not None:
            tools.append(upgraded)
            upgraded_count += 1
        else:
            tools.append(wrapper)

    backend = (
        "google.adk.tools.FunctionTool"
        if tools and upgraded_count == len(tools)
        else "GoogleAdkLawTool (zero-dep FunctionTool-compatible)"
    )
    return tools, backend


def _try_upgrade_to_adk_toolset(
    tools: tuple[Any, ...],
    *,
    backend: str,
    include_paid: bool,
    read_only_only: bool,
) -> Any | None:
    if not (_module_available("google.adk") or _module_available("google.adk.tools")):
        return None
    base_toolset_cls: Any = None
    try:
        from google.adk.tools.base_toolset import (  # type: ignore[import-not-found]
            BaseToolset,
        )

        base_toolset_cls = BaseToolset
    except ImportError:
        try:
            from google.adk.tools import BaseToolset  # type: ignore[import-not-found]

            base_toolset_cls = BaseToolset
        except ImportError:
            return None

    class _BoundAdkLawToolset(base_toolset_cls):  # type: ignore[misc,valid-type]
        def __init__(self) -> None:
            super().__init__()
            self.tools = tools
            self.backend = backend
            self.include_paid = include_paid
            self.read_only_only = read_only_only

        def by_name(self) -> dict[str, Any]:
            return {_tool_name(tool): tool for tool in self.tools}

        async def get_tools(self, readonly_context: Any = None) -> list[Any]:
            del readonly_context
            return list(self.tools)

        async def close(self) -> None:
            return None

        def __getitem__(self, index: int) -> Any:
            return self.tools[index]

        def __iter__(self) -> Iterator[Any]:
            return iter(self.tools)

        def __len__(self) -> int:
            return len(self.tools)

    return _BoundAdkLawToolset()


def build_google_adk_law_toolset(
    client: DosLawClient,
    *,
    include_paid: bool = False,
    read_only_only: bool = False,
    names: Sequence[LawToolName] | None = None,
    prefer_google_adk: bool = True,
) -> Any:
    """Build a Google ADK `BaseToolset`-compatible toolset ready for `LlmAgent(tools=[toolset])`."""
    tools, backend = build_google_adk_law_tools(
        client,
        include_paid=include_paid,
        read_only_only=read_only_only,
        names=names,
        prefer_google_adk=prefer_google_adk,
    )
    tool_tuple = tuple(tools)
    if prefer_google_adk:
        upgraded = _try_upgrade_to_adk_toolset(
            tool_tuple,
            backend=backend,
            include_paid=include_paid,
            read_only_only=read_only_only,
        )
        if upgraded is not None:
            return upgraded
    return GoogleAdkLawToolset(
        tools=tool_tuple,
        backend=backend,
        include_paid=include_paid,
        read_only_only=read_only_only,
    )


def assert_non_professional_advice_disclaimer(
    disclaimer: Mapping[str, Any],
) -> dict[str, str]:
    """Fail closed unless bilingual EN/VI non-professional-advice disclaimers are present."""
    if not isinstance(disclaimer, Mapping):
        raise RuntimeError("Non-professional-advice disclaimer guard failed closed: missing mapping")
    en = str(disclaimer.get("en") or "").strip()
    vi = str(disclaimer.get("vi") or "").strip()
    if (
        "not legal advice" not in en.lower()
        or "not professional advice" not in en.lower()
        or "không phải tư vấn pháp lý" not in vi.lower()
        or "không thay thế tư vấn chuyên môn" not in vi.lower()
    ):
        raise RuntimeError(
            "Non-professional-advice disclaimer guard failed closed: EN/VI disclaimer incomplete"
        )
    return {"en": en, "vi": vi}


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


def verify_citations_guard(
    tools_by_name: Mapping[str, Any],
    *,
    claim_text: str,
    cited_doc_number: str,
    cited_article: str | None = None,
    as_of_date: str | None = None,
    allow_partial: bool = False,
) -> dict[str, Any]:
    """Google ADK verifier-agent guard checking citations before emitting an answer."""
    args: dict[str, Any] = {
        "claim_text": claim_text,
        "cited_doc_number": cited_doc_number,
    }
    if cited_article is not None:
        args["cited_article"] = cited_article
    if as_of_date is not None:
        args["as_of_date"] = as_of_date

    parsed = _invoke_adk_tool(tools_by_name["verify_citation"], args)
    return validate_citation_verdict(
        parsed,
        cited_doc_number=cited_doc_number,
        allow_partial=allow_partial,
    )


def _run_knowledge_researcher_agent(
    researcher_tools_by_name: Mapping[str, Any],
    *,
    query: str,
    domains: Sequence[str],
    as_of_date: str,
) -> dict[str, Any]:
    """ADK Sub-Agent 1 (Knowledge Mode): search_laws -> get_article -> check_effectiveness."""
    search_pack = _invoke_adk_tool(
        researcher_tools_by_name["search_laws"],
        {
            "query": query,
            "domains": list(domains),
            "as_of_date": as_of_date,
            "min_tier": "silver",
            "limit": 3,
        },
    )
    confidence = search_pack.get("confidence", "insufficient_evidence")
    evidence = search_pack.get("evidence") or []

    if search_pack.get("abstain") or confidence == "insufficient_evidence" or not evidence:
        return {
            "abstained": True,
            "confidence": "insufficient_evidence",
            "warnings": search_pack.get("warnings", []),
            "node_uri": None,
            "doc_number": None,
            "version_id": None,
            "official_url": None,
            "claim_text": None,
            "effectiveness_status": None,
        }

    top = evidence[0]
    if not isinstance(top, Mapping):
        return {
            "abstained": True,
            "confidence": "insufficient_evidence",
            "warnings": search_pack.get("warnings", []),
            "node_uri": None,
            "doc_number": None,
            "version_id": None,
            "official_url": None,
            "claim_text": None,
            "effectiveness_status": None,
        }
    node_uri = top.get("node_uri")
    doc_number = top.get("doc_number")
    version_id = top.get("version_id")
    official_url = top.get("official_url")
    claim_text = top.get("excerpt") or query

    if not node_uri or not doc_number:
        return {
            "abstained": True,
            "confidence": "insufficient_evidence",
            "warnings": search_pack.get("warnings", []),
            "node_uri": None,
            "doc_number": None,
            "version_id": None,
            "official_url": None,
            "claim_text": None,
            "effectiveness_status": None,
        }

    article_pack = _invoke_adk_tool(
        researcher_tools_by_name["get_article"],
        {"node_uri": node_uri, "as_of_date": as_of_date},
    )
    article_evidence = (article_pack.get("evidence_pack") or {}).get("evidence") or []
    if article_evidence and isinstance(article_evidence[0], Mapping):
        claim_text = article_evidence[0].get("excerpt") or claim_text

    eff_pack = _invoke_adk_tool(
        researcher_tools_by_name["check_effectiveness"],
        {"doc_uri_or_node_uri": node_uri, "as_of_date": as_of_date},
    )
    effectiveness_status = eff_pack.get("effectiveness_status")
    is_effective = effectiveness_status in EFFECTIVE_STATUSES

    return {
        "abstained": not is_effective,
        "confidence": confidence if is_effective else "insufficient_evidence",
        "warnings": search_pack.get("warnings", []),
        "node_uri": node_uri if is_effective else None,
        "doc_number": doc_number if is_effective else None,
        "version_id": version_id if is_effective else None,
        "official_url": official_url if is_effective else None,
        "claim_text": claim_text if is_effective else None,
        "effectiveness_status": effectiveness_status,
    }


def _run_citation_verifier_agent(
    verifier_tools_by_name: Mapping[str, Any],
    research_finding: Mapping[str, Any],
    *,
    as_of_date: str,
) -> dict[str, Any]:
    """ADK Sub-Agent 2 (Citation Verifier): fail-closed verification or abstention."""
    doc_number = research_finding.get("doc_number")
    node_uri = research_finding.get("node_uri")
    if (
        research_finding.get("abstained")
        or research_finding.get("confidence") == "insufficient_evidence"
        or not doc_number
        or not node_uri
    ):
        eff_status = research_finding.get("effectiveness_status")
        reason = (
            f"effectiveness_status={eff_status}"
            if eff_status and eff_status not in EFFECTIVE_STATUSES
            else "insufficient_evidence"
        )
        return {
            "abstained": True,
            "citation_verdict": None,
            "final_answer": (
                f"Abstained ({reason}): no verified effective Vietnamese legal "
                f"provision met grounding requirements as of {as_of_date}."
            ),
        }

    verified = verify_citations_guard(
        verifier_tools_by_name,
        claim_text=str(research_finding.get("claim_text") or DEFAULT_CLAIM_TEXT),
        cited_doc_number=str(doc_number),
        cited_article=_extract_cited_article(str(node_uri)),
        as_of_date=as_of_date,
    )
    verdict = verified.get("verdict")
    return {
        "abstained": False,
        "citation_verdict": verdict,
        "final_answer": (
            f"Verified ({verdict}): {doc_number} ({node_uri}) is "
            f"{research_finding.get('effectiveness_status')} as of {as_of_date} "
            f"[version_id={research_finding.get('version_id')}]. "
            f"Official source: {research_finding.get('official_url')}"
        ),
    }


def run_google_adk_workflow(
    client: DosLawClient,
    *,
    mode: str,
    include_paid: bool = False,
    query: str = DEFAULT_QUERY,
    domains: Sequence[str] = DEFAULT_DOMAINS,
    as_of_date: str = DEFAULT_AS_OF_DATE,
) -> dict[str, Any]:
    """Run a 2-agent Google ADK SequentialAgent-style legal research & citation guard demo."""
    all_toolset = build_google_adk_law_toolset(client, include_paid=include_paid)
    researcher_toolset = build_google_adk_law_toolset(
        client,
        include_paid=False,
        read_only_only=True,
        names=KNOWLEDGE_RESEARCHER_TOOLS,
    )
    verifier_toolset = build_google_adk_law_toolset(
        client,
        include_paid=False,
        read_only_only=True,
        names=CITATION_VERIFIER_TOOLS,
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

    research_finding = _run_knowledge_researcher_agent(
        researcher_toolset.by_name(),
        query=query,
        domains=domains,
        as_of_date=as_of_date,
    )
    verification = _run_citation_verifier_agent(
        verifier_toolset.by_name(),
        research_finding,
        as_of_date=as_of_date,
    )

    node_uri = research_finding.get("node_uri")
    doc_number = research_finding.get("doc_number")
    disclaimer = assert_non_professional_advice_disclaimer(
        {
            "en": NON_PROFESSIONAL_ADVICE_DISCLAIMER_EN,
            "vi": NON_PROFESSIONAL_ADVICE_DISCLAIMER_VI,
        }
    )
    return {
        "mode": mode,
        "backend": all_toolset.backend,
        "tool_names": [_tool_name(t) for t in all_toolset],
        "adk_agents": ["knowledge_researcher", "citation_verifier"],
        "researcher_tools": [_tool_name(t) for t in researcher_toolset],
        "verifier_tools": [_tool_name(t) for t in verifier_toolset],
        "as_of_date": as_of_date,
        "abstained": verification["abstained"],
        "confidence": research_finding["confidence"],
        "top_citation": f"{doc_number} ({node_uri})" if doc_number and node_uri else None,
        "version_id": research_finding.get("version_id"),
        "official_url": research_finding.get("official_url"),
        "effectiveness_status": research_finding.get("effectiveness_status"),
        "citation_verdict": verification["citation_verdict"],
        "paid_tool_blocked": paid_tool_blocked,
        "final_answer": verification["final_answer"],
        "disclaimer": disclaimer,
    }


def _start_offline_mock_server(
    *,
    confidence: str = "high",
    effectiveness_status: str = "effective",
    verdict: str = "supported",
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
            if parsed.path == "/hs-codes":
                params = urllib.parse.parse_qs(parsed.query)
                as_of = (params.get("as_of") or [DEFAULT_AS_OF_DATE])[0]
                self._send_json(
                    200,
                    {
                        "items": [
                            {
                                "code": "84713020",
                                "code_formatted": "8471.30.20",
                                "parent_code": "847130",
                                "level": 8,
                                "chapter": "84",
                                "description_vi": "Máy tính xách tay, kể cả notebook và subnotebook",
                                "description_en": "Laptops including notebooks and subnotebooks",
                                "unit_vi": "Chiếc",
                                "unit_en": "Unit",
                                "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
                                "source_url": "https://customs.gov.vn/index.jsp?pageId=5281",
                                "valid_range": ["2023-07-15", None],
                                "mfn_rate_pct": 0.0,
                                "mfn_rate_text": "0%",
                                "best_fta_regime": "EVFTA",
                                "best_fta_rate_pct": 0.0,
                                "best_fta_rate_text": "0%",
                                "best_fta_co_form": "EUR.1",
                                "updated_at": "2026-01-10T00:00:00Z",
                            }
                        ],
                        "total": 1,
                        "as_of": as_of,
                    },
                )
                return
            if parsed.path.startswith("/hs-codes/"):
                params = urllib.parse.parse_qs(parsed.query)
                code = urllib.parse.unquote(parsed.path[len("/hs-codes/") :])
                as_of = (params.get("as_of") or [DEFAULT_AS_OF_DATE])[0]
                sample_rate = {
                    "id": "01960000-0000-7000-8000-000000000001",
                    "hs_code": code,
                    "regime": "EVFTA",
                    "rate_pct": 0.0,
                    "rate_text": "0%",
                    "in_quota_rate_pct": None,
                    "out_quota_rate_pct": None,
                    "co_form": "EUR.1",
                    "source_doc_uri": "vn/nd/2022/116-2022-nd-cp",
                    "source_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158301",
                    "notes": None,
                    "effective_year": 2026,
                    "is_overlay": False,
                    "valid_range": ["2026-01-01", "2027-01-01"],
                    "updated_at": "2026-01-10T00:00:00Z",
                }
                self._send_json(
                    200,
                    {
                        "code": code,
                        "code_formatted": "8471.30.20" if code == "84713020" else code,
                        "parent_code": code[:-2] if len(code) > 2 else None,
                        "level": len(code),
                        "chapter": code[:2],
                        "description_vi": "Máy tính xách tay, kể cả notebook và subnotebook",
                        "description_en": "Laptops including notebooks and subnotebooks",
                        "unit_vi": "Chiếc",
                        "unit_en": "Unit",
                        "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
                        "source_url": "https://customs.gov.vn/index.jsp?pageId=5281",
                        "valid_range": ["2023-07-15", None],
                        "updated_at": "2026-01-10T00:00:00Z",
                        "mfn_rate_pct": 0.0,
                        "mfn_rate_text": "0%",
                        "best_fta_regime": "EVFTA",
                        "best_fta_rate_pct": 0.0,
                        "best_fta_rate_text": "0%",
                        "best_fta_co_form": "EUR.1",
                        "breadcrumb": [
                            {
                                "code": code[:2],
                                "code_formatted": code[:2],
                                "level": 2,
                                "description_vi": "Máy và thiết bị cơ khí",
                                "description_en": "Machinery and mechanical appliances",
                            }
                        ],
                        "children": [],
                        "rates": [sample_rate],
                        "best_preferential_rate": sample_rate,
                        "as_of": as_of,
                    },
                )
                return
            if parsed.path == "/procedures":
                params = urllib.parse.parse_qs(parsed.query)
                q = (params.get("q") or [None])[0]
                level = (params.get("level") or [None])[0]
                agency_code = (params.get("agency_code") or [None])[0]
                category = (params.get("category") or [None])[0]
                full_process_raw = (params.get("full_process") or [None])[0]
                full_process = (
                    full_process_raw.lower() == "true"
                    if isinstance(full_process_raw, str)
                    else None
                )
                self._send_json(
                    200,
                    {
                        "items": [
                            {
                                "id": "01960000-0000-7000-8000-000000000101",
                                "dvcqg_id": "2002043",
                                "procedure_code": "2.002043.H26",
                                "slug": "dang-ky-thanh-lap-doanh-nghiep",
                                "name": "Đăng ký thành lập doanh nghiệp",
                                "formality_type": "TTHC",
                                "state": "active",
                                "decision_number": "1234/QĐ-BTC",
                                "decision_date": "2025-06-01",
                                "publication_date": "2025-06-15",
                                "promulgating_agency_code": "G12",
                                "promulgating_agency_name": "Bộ Tài chính",
                                "executing_agencies": "Sở Tài chính",
                                "is_ministry": True,
                                "is_province": True,
                                "is_ward": False,
                                "is_other_agency": False,
                                "is_full_process": True,
                                "is_non_territorial": False,
                                "is_offline_only": False,
                                "categories": ["Đăng ký doanh nghiệp"],
                                "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
                                "source_updated_at": "2026-01-10T00:00:00Z",
                                "legal_basis_count": 1,
                                "linked_legal_basis_count": 1,
                                "has_drift_alert": False,
                            }
                        ],
                        "pagination": {
                            "page": 1,
                            "page_size": 20,
                            "total_items": 1,
                            "total_pages": 1,
                        },
                        "filters": {
                            "q": q,
                            "level": level,
                            "agency_code": agency_code,
                            "category": category,
                            "full_process": full_process,
                        },
                    },
                )
                return
            if parsed.path.startswith("/procedures/"):
                params = urllib.parse.parse_qs(parsed.query)
                code_or_slug = urllib.parse.unquote(parsed.path[len("/procedures/") :])
                as_of_date = (params.get("as_of_date") or [DEFAULT_AS_OF_DATE])[0]
                self._send_json(
                    200,
                    {
                        "id": "01960000-0000-7000-8000-000000000101",
                        "dvcqg_id": "2002043",
                        "procedure_code": code_or_slug,
                        "slug": "dang-ky-thanh-lap-doanh-nghiep",
                        "name": "Đăng ký thành lập doanh nghiệp",
                        "formality_type": "TTHC",
                        "state": "active",
                        "decision_number": "1234/QĐ-BTC",
                        "decision_date": "2025-06-01",
                        "publication_date": "2025-06-15",
                        "promulgating_agency_code": "G12",
                        "promulgating_agency_name": "Bộ Tài chính",
                        "executing_agencies": "Sở Tài chính",
                        "is_ministry": True,
                        "is_province": True,
                        "is_ward": False,
                        "is_other_agency": False,
                        "is_full_process": True,
                        "is_non_territorial": False,
                        "is_offline_only": False,
                        "categories": ["Đăng ký doanh nghiệp"],
                        "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
                        "source_updated_at": "2026-01-10T00:00:00Z",
                        "legal_basis_count": 1,
                        "linked_legal_basis_count": 1,
                        "has_drift_alert": False,
                        "executing_agencies_details": [{"code": "STC", "name": "Sở Tài chính"}],
                        "categories_details": [{"name": "Đăng ký doanh nghiệp"}],
                        "subject_types": [{"name": "Doanh nghiệp"}],
                        "results": [{"name": "Giấy chứng nhận đăng ký doanh nghiệp"}],
                        "execution_methods": [
                            {
                                "submission_method": "ONLINE",
                                "processing_time": 3,
                                "processing_time_unit": "WORKING_DAYS",
                                "description": "Nộp hồ sơ trực tuyến",
                                "fees": [],
                            }
                        ],
                        "execution_steps": [
                            {
                                "step_order": 1,
                                "name": "Nộp hồ sơ",
                                "description": "Nộp hồ sơ trực tuyến trên DVCQG",
                            }
                        ],
                        "execution_cases": [],
                        "requirements_and_conditions": None,
                        "legal_bases": [
                            {
                                "id": "01960000-0000-7000-8000-000000000201",
                                "raw_code": "01/2021/NĐ-CP",
                                "doc_number": "01/2021/NĐ-CP",
                                "title": "Nghị định về đăng ký doanh nghiệp",
                                "ordinal": 0,
                                "doc_uri": "vn/nd/2021/01-2021-nd-cp",
                                "linked_doc_title": "Nghị định 01/2021/NĐ-CP",
                                "effectiveness_status": "expired",
                                "is_partially_repealed": False,
                                "drift_alert": True,
                                "drift_severity": "expired",
                                "drift_message": "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01); confirm latest filing checklist on DVCQG.",
                            }
                        ],
                        "attachments": [],
                        "as_of_date": as_of_date,
                        "content_sha256": "a" * 64,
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
) -> dict[str, Any]:
    """Execute the Google ADK integration template against a local loopback mock server."""
    server = _start_offline_mock_server()
    try:
        port = server.server_address[1]
        client = DosLawClient(
            api_key=OFFLINE_DEMO_API_KEY,
            base_url=f"http://127.0.0.1:{port}",
            max_retries=0,
        )
        return run_google_adk_workflow(
            client,
            mode="offline",
            include_paid=include_paid,
            query=query,
            as_of_date=as_of_date,
        )
    finally:
        server.shutdown()
        server.server_close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Google ADK 2-agent Knowledge/Verifier integration template for dos-law."
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Run against a self-contained local loopback mock server (no API key required).",
    )
    parser.add_argument(
        "--include-paid",
        action="store_true",
        help=(
            "Include paid/tenant tools (check_obligations, subscribe_changes, "
            "assess_regulatory_impact, check_business_risk, check_invoice_vendor_risk)."
        ),
    )
    parser.add_argument(
        "--query",
        default=DEFAULT_QUERY,
        help="Vietnamese legal search query to run through the ADK workflow.",
    )
    parser.add_argument(
        "--as-of-date",
        default=DEFAULT_AS_OF_DATE,
        help="Point-in-time legal reference date (YYYY-MM-DD).",
    )
    args = parser.parse_args(argv)
    offline = args.offline or os.environ.get("DOS_OFFLINE") == "1"

    try:
        if offline:
            result = run_offline_demo(
                include_paid=args.include_paid,
                query=args.query,
                as_of_date=args.as_of_date,
            )
        else:
            api_key = os.environ.get("DOS_API_KEY", "").strip()
            if not api_key:
                print(
                    "Missing required environment variable: DOS_API_KEY.\n"
                    "Run against https://api.dos.ai/v1/law:\n"
                    '  DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src '
                    "python3 examples/python/integration_google_adk.py\n"
                    "Or run the self-contained offline loopback demo (no API key needed):\n"
                    "  PYTHONPATH=sdks/python/src "
                    "python3 examples/python/integration_google_adk.py --offline",
                    file=sys.stderr,
                )
                return 1
            client = DosLawClient(
                api_key=api_key,
                base_url=os.environ.get("DOS_LAW_BASE_URL", "").strip()
                or DEFAULT_DOS_LAW_BASE_URL,
            )
            result = run_google_adk_workflow(
                client,
                mode="live",
                include_paid=args.include_paid,
                query=args.query,
                as_of_date=args.as_of_date,
            )
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    print(f"Mode: {result['mode']} | Backend: {result['backend']}")
    print(f"ADK Agents: {', '.join(result['adk_agents'])}")
    print(
        f"Google ADK Tools ({len(result['tool_names'])}): "
        f"{', '.join(result['tool_names'])}"
    )
    print(
        f"As of: {result['as_of_date']} | Search confidence: {result['confidence']} "
        f"| Abstained: {result['abstained']}"
    )
    print(f"Top citation: {result['top_citation'] or 'none'}")
    print(f"Effectiveness: {result['effectiveness_status'] or 'n/a'}")
    print(f"Citation verdict: {result['citation_verdict'] or 'n/a'}")
    print(f"Paid tools blocked in Free mode: {result['paid_tool_blocked']}")
    print(f"Final answer: {result['final_answer']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
