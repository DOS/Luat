"""Zero-dependency PydanticAI async integration template using dos-law.

Wires `AsyncDosLawClient`, `get_law_tool_definitions`, and `async_execute_law_tool`
into PydanticAI `RunContext`/`Tool`-compatible async tool wrappers (auto-upgrading
to `pydantic_ai.Tool` when `pydantic-ai` is installed), plus a structured
citation-verified output dataclass (`StructuredLegalAnswer`) and fail-closed
citation verification guard (`validate_citation_verdict` / `async_verify_citations_guard`).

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
    AsyncDosLawClient,
    LawToolName,
    async_execute_law_tool,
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
        raise ValueError("PydanticAI tool input must be a JSON object or mapping")

    if not isinstance(parsed, dict):
        raise ValueError("PydanticAI tool input must be a JSON object")
    return parsed


def extract_cited_article(node_uri: str | None) -> str | None:
    """Extract canonical Vietnamese article header (e.g. `Điều 11`) from an ELI URI."""
    if not node_uri:
        return None
    match = re.search(r"/art-(\d+[a-z]?)", node_uri)
    if not match:
        return None
    return f"Điều {match.group(1)}"


_extract_cited_article = extract_cited_article


@dataclass(frozen=True)
class DosLawDeps:
    """Dependency container injected via PydanticAI `RunContext[DosLawDeps]`."""

    client: AsyncDosLawClient
    include_paid: bool = False
    read_only_only: bool = True
    as_of_date: str = DEFAULT_AS_OF_DATE


@dataclass
class PydanticAiRunContext:
    """Zero-dependency `pydantic_ai.RunContext`-compatible context wrapper."""

    deps: DosLawDeps
    retry: int = 0
    run_step: int = 0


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
class StructuredLegalAnswer:
    """Structured PydanticAI output dataclass enforcing grounded citations or abstention."""

    mode: str
    backend: str
    as_of_date: str
    abstained: bool
    confidence: str
    answer: str
    citations: tuple[VerifiedLegalCitation, ...]
    warnings: tuple[str, ...]
    paid_tool_blocked: bool
    tool_names: tuple[str, ...]
    disclaimer_en: str = NON_PROFESSIONAL_ADVICE_DISCLAIMER_EN
    disclaimer_vi: str = NON_PROFESSIONAL_ADVICE_DISCLAIMER_VI

    def to_dict(self) -> dict[str, Any]:
        """Serialize the structured legal output into JSON-compatible primitives."""
        payload = asdict(self)
        payload["citations"] = [dict(c) for c in payload["citations"]]
        payload["warnings"] = list(payload["warnings"])
        payload["tool_names"] = list(payload["tool_names"])
        return payload


def assert_structured_answer_grounded(
    result: StructuredLegalAnswer,
    *,
    allow_partial: bool = False,
) -> StructuredLegalAnswer:
    """Fail closed if a `StructuredLegalAnswer` lacks disclaimers or verified citations."""
    en_disclaimer = str(result.disclaimer_en or "").strip().lower()
    vi_disclaimer = str(result.disclaimer_vi or "").strip().lower()
    if (
        "not legal advice" not in en_disclaimer
        or "not professional advice" not in en_disclaimer
        or "không phải tư vấn pháp lý" not in vi_disclaimer
        or "không thay thế tư vấn chuyên môn" not in vi_disclaimer
    ):
        raise RuntimeError(
            "StructuredLegalAnswer failed closed: missing EN/VI non-professional-advice disclaimer"
        )
    if result.abstained:
        if result.citations:
            raise RuntimeError(
                "Abstained StructuredLegalAnswer must not emit citations"
            )
        return result

    if result.confidence == "insufficient_evidence" or not result.citations:
        raise RuntimeError(
            "StructuredLegalAnswer failed closed: non-abstained answer requires verified citations"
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
                "StructuredLegalAnswer failed closed on unverified citation: "
                f"doc={citation.doc_number} verdict={citation.citation_verdict}"
            )
    return result


def _extract_client_from_ctx(ctx: Any) -> AsyncDosLawClient:
    deps = getattr(ctx, "deps", None)
    client = getattr(deps, "client", None)
    if client is None:
        raise ValueError(
            "PydanticAI tool requires RunContext with `.deps.client` set to AsyncDosLawClient"
        )
    return client


def _build_pydantic_ai_signature_and_doc(
    tool_name: str,
    description: str,
    input_schema: Mapping[str, Any],
    *,
    ctx_annotation: Any = PydanticAiRunContext,
) -> tuple[inspect.Signature, dict[str, Any], str]:
    props = input_schema.get("properties") or {}
    required = set(input_schema.get("required") or [])
    ordered_names = [name for name in props if name in required] + [
        name for name in props if name not in required
    ]

    params: list[inspect.Parameter] = [
        inspect.Parameter(
            "ctx",
            inspect.Parameter.POSITIONAL_OR_KEYWORD,
            annotation=ctx_annotation,
        )
    ]
    annotations: dict[str, Any] = {
        "ctx": ctx_annotation,
        "return": str,
    }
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


@dataclass(frozen=True)
class PydanticAiLawTool:
    """Zero-dependency PydanticAI `Tool(..., takes_ctx=True)`-compatible wrapper."""

    name: str
    description: str
    takes_ctx: bool
    parameters_json_schema: dict[str, Any]
    function: Callable[..., Awaitable[str]]
    _include_paid: bool
    _read_only_only: bool

    async def run(
        self,
        ctx: Any,
        tool_input: Mapping[str, Any] | str | None = None,
        /,
        **kwargs: Any,
    ) -> str:
        """Execute the tool asynchronously with `ctx.deps.client` and return JSON."""
        client = _extract_client_from_ctx(ctx)
        parsed = _parse_tool_input(tool_input, kwargs)
        result = await async_execute_law_tool(
            client,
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

    async def __call__(self, ctx: Any, /, **kwargs: Any) -> str:
        return await self.run(ctx, **kwargs)


@dataclass(frozen=True)
class PydanticAiLawToolset:
    """Container holding PydanticAI `Tool`-compatible wrappers and metadata."""

    tools: tuple[Any, ...]
    backend: str
    include_paid: bool
    read_only_only: bool

    def by_name(self) -> dict[str, Any]:
        """Return a mapping of tool name to tool object."""
        return {_tool_name(tool): tool for tool in self.tools}

    def __getitem__(self, index: int) -> Any:
        return self.tools[index]

    def __iter__(self) -> Iterator[Any]:
        return iter(self.tools)

    def __len__(self) -> int:
        return len(self.tools)


def _make_pydantic_ai_callable(
    defn: Mapping[str, Any],
    *,
    include_paid: bool,
    read_only_only: bool,
    ctx_annotation: Any = PydanticAiRunContext,
) -> Callable[..., Awaitable[str]]:
    tool_name = str(defn["name"])
    sig, annotations, doc = _build_pydantic_ai_signature_and_doc(
        tool_name,
        str(defn["description"]),
        defn["input_schema"],
        ctx_annotation=ctx_annotation,
    )

    async def _pydantic_tool_fn(ctx: Any, *args: Any, **kwargs: Any) -> str:
        bound = sig.bind(ctx, *args, **kwargs)
        bound.apply_defaults()
        ctx_arg = bound.arguments.pop("ctx")
        client = _extract_client_from_ctx(ctx_arg)
        cleaned = {k: v for k, v in bound.arguments.items() if v is not None}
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

    _pydantic_tool_fn.__name__ = tool_name
    _pydantic_tool_fn.__qualname__ = tool_name
    _pydantic_tool_fn.__doc__ = doc
    _pydantic_tool_fn.__annotations__ = annotations
    _pydantic_tool_fn.__signature__ = sig  # type: ignore[attr-defined]
    return _pydantic_tool_fn


def _resolve_pydantic_ai_tool_and_ctx() -> tuple[Any, Any] | None:
    if not _module_available("pydantic_ai"):
        return None
    tool_cls: Any = None
    try:
        from pydantic_ai import Tool  # type: ignore[import-not-found]

        tool_cls = Tool
    except ImportError:
        try:
            from pydantic_ai.tools import Tool  # type: ignore[import-not-found]

            tool_cls = Tool
        except ImportError:
            return None

    run_context_cls: Any = None
    try:
        from pydantic_ai import RunContext  # type: ignore[import-not-found]

        run_context_cls = RunContext
    except ImportError:
        try:
            from pydantic_ai.tools import (  # type: ignore[import-not-found]
                RunContext,
            )

            run_context_cls = RunContext
        except ImportError:
            run_context_cls = None

    if run_context_cls is None:
        ctx_annotation: Any = PydanticAiRunContext
    else:
        try:
            ctx_annotation = run_context_cls[DosLawDeps]
        except TypeError:
            ctx_annotation = run_context_cls
    return tool_cls, ctx_annotation


def _try_upgrade_to_pydantic_ai_tool(
    defn: Mapping[str, Any],
    wrapper: PydanticAiLawTool,
) -> Any | None:
    resolved = _resolve_pydantic_ai_tool_and_ctx()
    if resolved is None:
        return None
    tool_cls, ctx_annotation = resolved
    upgraded_fn = _make_pydantic_ai_callable(
        defn,
        include_paid=wrapper._include_paid,
        read_only_only=wrapper._read_only_only,
        ctx_annotation=ctx_annotation,
    )
    return tool_cls(
        upgraded_fn,
        takes_ctx=True,
        name=wrapper.name,
        description=wrapper.description,
    )


def _tool_name(tool: Any) -> str:
    if getattr(tool, "name", None):
        return str(tool.name)
    fn = getattr(tool, "function", None)
    if fn is not None and getattr(fn, "__name__", None):
        return str(fn.__name__)
    raise ValueError(f"Unable to determine PydanticAI tool name for {tool!r}")


async def _call_pydantic_tool(
    tool: Any,
    ctx: Any,
    tool_input: Mapping[str, Any] | str | None = None,
    /,
    **kwargs: Any,
) -> dict[str, Any]:
    if isinstance(tool, PydanticAiLawTool):
        raw = await tool.run(ctx, tool_input, **kwargs)
    else:
        parsed = _parse_tool_input(tool_input, kwargs)
        raw = await tool.function(ctx, **parsed)
    parsed_out = json.loads(raw) if isinstance(raw, str) else raw
    if not isinstance(parsed_out, dict):
        raise RuntimeError(f"Unexpected tool response payload: {parsed_out!r}")
    return parsed_out


def build_pydantic_ai_law_tools(
    *,
    include_paid: bool = False,
    read_only_only: bool = False,
    names: Sequence[LawToolName] | None = None,
    prefer_pydantic_ai: bool = True,
) -> tuple[list[Any], str]:
    """Build PydanticAI `Tool(..., takes_ctx=True)` wrappers from `dos_law`.

    Returns `(tools, backend_name)`. If `pydantic-ai` is installed and
    `prefer_pydantic_ai=True`, returns real `pydantic_ai.Tool` instances;
    otherwise returns zero-dependency `PydanticAiLawTool` wrappers accepting
    `RunContext[DosLawDeps]`.
    """
    definitions = get_law_tool_definitions(
        include_paid=include_paid,
        read_only_only=read_only_only,
        names=names,
    )

    tools: list[Any] = []
    upgraded_count = 0
    for defn in definitions:
        fn = _make_pydantic_ai_callable(
            defn,
            include_paid=include_paid,
            read_only_only=read_only_only,
        )
        wrapper = PydanticAiLawTool(
            name=defn["name"],
            description=defn["description"],
            takes_ctx=True,
            parameters_json_schema=defn["input_schema"],
            function=fn,
            _include_paid=include_paid,
            _read_only_only=read_only_only,
        )
        upgraded = (
            _try_upgrade_to_pydantic_ai_tool(defn, wrapper)
            if prefer_pydantic_ai
            else None
        )
        if upgraded is not None:
            tools.append(upgraded)
            upgraded_count += 1
        else:
            tools.append(wrapper)

    backend = (
        "pydantic_ai.Tool"
        if tools and upgraded_count == len(tools)
        else "PydanticAiLawTool (zero-dep Tool/RunContext-compatible)"
    )
    return tools, backend


def build_pydantic_ai_law_toolset(
    *,
    include_paid: bool = False,
    read_only_only: bool = False,
    names: Sequence[LawToolName] | None = None,
    prefer_pydantic_ai: bool = True,
) -> PydanticAiLawToolset:
    """Build a `PydanticAiLawToolset` ready for `Agent(..., deps_type=DosLawDeps)`."""
    tools, backend = build_pydantic_ai_law_tools(
        include_paid=include_paid,
        read_only_only=read_only_only,
        names=names,
        prefer_pydantic_ai=prefer_pydantic_ai,
    )
    return PydanticAiLawToolset(
        tools=tuple(tools),
        backend=backend,
        include_paid=include_paid,
        read_only_only=read_only_only,
    )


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


async def async_verify_citations_guard(
    tools_by_name: Mapping[str, Any],
    ctx: Any,
    *,
    claim_text: str,
    cited_doc_number: str,
    cited_article: str | None = None,
    as_of_date: str | None = None,
    allow_partial: bool = False,
) -> dict[str, Any]:
    """Async PydanticAI output guard checking citations before returning structured answers."""
    args: dict[str, Any] = {
        "claim_text": claim_text,
        "cited_doc_number": cited_doc_number,
    }
    if cited_article is not None:
        args["cited_article"] = cited_article
    if as_of_date is not None:
        args["as_of_date"] = as_of_date

    parsed = await _call_pydantic_tool(tools_by_name["verify_citation"], ctx, args)
    return validate_citation_verdict(
        parsed,
        cited_doc_number=cited_doc_number,
        allow_partial=allow_partial,
    )


async def run_pydantic_ai_workflow(
    client: AsyncDosLawClient,
    *,
    mode: str,
    include_paid: bool = False,
    query: str = DEFAULT_QUERY,
    domains: Sequence[str] = DEFAULT_DOMAINS,
    as_of_date: str = DEFAULT_AS_OF_DATE,
) -> StructuredLegalAnswer:
    """Run async PydanticAI `RunContext` workflow returning `StructuredLegalAnswer`."""
    toolset = build_pydantic_ai_law_toolset(include_paid=include_paid)
    tools_by_name = toolset.by_name()
    tool_names = tuple(_tool_name(t) for t in toolset)
    ctx = PydanticAiRunContext(
        deps=DosLawDeps(
            client=client,
            include_paid=include_paid,
            read_only_only=not include_paid,
            as_of_date=as_of_date,
        )
    )

    # Verify Free-mode policy blocks paid/tenant tools when include_paid=False.
    paid_tool_blocked = False
    if not include_paid:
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

    # Step 1: Point-in-time grounded search via RunContext-aware PydanticAI tool
    search_pack = await _call_pydantic_tool(
        tools_by_name["search_laws"],
        ctx,
        query=query,
        domains=list(domains),
        as_of_date=as_of_date,
        min_tier="silver",
        limit=3,
    )
    confidence = str(search_pack.get("confidence") or "insufficient_evidence")
    evidence = search_pack.get("evidence") or []
    warnings = tuple(str(w) for w in (search_pack.get("warnings") or []))

    if search_pack.get("abstain") or confidence == "insufficient_evidence" or not evidence:
        return assert_structured_answer_grounded(
            StructuredLegalAnswer(
                mode=mode,
                backend=toolset.backend,
                as_of_date=as_of_date,
                abstained=True,
                confidence="insufficient_evidence",
                answer=(
                    "Abstained (insufficient_evidence): no grounded Vietnamese legal "
                    f"provision found as of {as_of_date}."
                ),
                citations=(),
                warnings=warnings,
                paid_tool_blocked=paid_tool_blocked,
                tool_names=tool_names,
            )
        )

    top = evidence[0]
    if not isinstance(top, Mapping):
        return assert_structured_answer_grounded(
            StructuredLegalAnswer(
                mode=mode,
                backend=toolset.backend,
                as_of_date=as_of_date,
                abstained=True,
                confidence="insufficient_evidence",
                answer=(
                    "Abstained (insufficient_evidence): retrieved item lacked canonical "
                    f"node_uri or doc_number as of {as_of_date}."
                ),
                citations=(),
                warnings=warnings,
                paid_tool_blocked=paid_tool_blocked,
                tool_names=tool_names,
            )
        )
    node_uri = top.get("node_uri")
    doc_number = top.get("doc_number")
    version_id = top.get("version_id")
    official_url = top.get("official_url")
    claim_text = str(top.get("excerpt") or query)

    if not node_uri or not doc_number:
        return assert_structured_answer_grounded(
            StructuredLegalAnswer(
                mode=mode,
                backend=toolset.backend,
                as_of_date=as_of_date,
                abstained=True,
                confidence="insufficient_evidence",
                answer=(
                    "Abstained (insufficient_evidence): retrieved item lacked canonical "
                    f"node_uri or doc_number as of {as_of_date}."
                ),
                citations=(),
                warnings=warnings,
                paid_tool_blocked=paid_tool_blocked,
                tool_names=tool_names,
            )
        )

    # Step 2: Concurrently fetch canonical article text, check temporal effectiveness,
    # and run fail-closed citation verification via asyncio.gather.
    article_pack, eff_pack, verify_pack = await asyncio.gather(
        _call_pydantic_tool(
            tools_by_name["get_article"],
            ctx,
            node_uri=node_uri,
            as_of_date=as_of_date,
        ),
        _call_pydantic_tool(
            tools_by_name["check_effectiveness"],
            ctx,
            doc_uri_or_node_uri=node_uri,
            as_of_date=as_of_date,
        ),
        async_verify_citations_guard(
            tools_by_name,
            ctx,
            claim_text=claim_text,
            cited_doc_number=doc_number,
            cited_article=_extract_cited_article(node_uri),
            as_of_date=as_of_date,
        ),
    )

    effectiveness_status = eff_pack.get("effectiveness_status")
    if effectiveness_status not in EFFECTIVE_STATUSES:
        return assert_structured_answer_grounded(
            StructuredLegalAnswer(
                mode=mode,
                backend=toolset.backend,
                as_of_date=as_of_date,
                abstained=True,
                confidence="insufficient_evidence",
                answer=(
                    f"Abstained (effectiveness_status={effectiveness_status}): "
                    f"{doc_number} ({node_uri}) is not effective as of {as_of_date}."
                ),
                citations=(),
                warnings=warnings,
                paid_tool_blocked=paid_tool_blocked,
                tool_names=tool_names,
            )
        )

    citation_verdict = str(verify_pack.get("verdict"))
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
        doc_number=str(doc_number),
        node_uri=str(node_uri),
        version_id=str(version_id) if version_id is not None else None,
        effectiveness_status=(
            str(effectiveness_status) if effectiveness_status is not None else None
        ),
        citation_verdict=citation_verdict,
        official_url=str(official_url) if official_url is not None else None,
        excerpt=article_excerpt,
    )

    return assert_structured_answer_grounded(
        StructuredLegalAnswer(
            mode=mode,
            backend=toolset.backend,
            as_of_date=as_of_date,
            abstained=False,
            confidence=confidence,
            answer=(
                f"[{as_of_date}] {doc_number} ({node_uri}, status={effectiveness_status}, "
                f"verdict={citation_verdict}): {article_excerpt} Source: {official_url}"
            ),
            citations=(citation,),
            warnings=warnings,
            paid_tool_blocked=paid_tool_blocked,
            tool_names=tool_names,
        )
    )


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


async def run_offline_demo(
    *,
    include_paid: bool = False,
    query: str = DEFAULT_QUERY,
    as_of_date: str = DEFAULT_AS_OF_DATE,
) -> StructuredLegalAnswer:
    """Execute the PydanticAI async integration template against a loopback mock server."""
    server = _start_offline_mock_server()
    try:
        port = server.server_address[1]
        async with AsyncDosLawClient(
            api_key=OFFLINE_DEMO_API_KEY,
            base_url=f"http://127.0.0.1:{port}",
            max_retries=0,
        ) as client:
            return await run_pydantic_ai_workflow(
                client,
                mode="offline",
                include_paid=include_paid,
                query=query,
                as_of_date=as_of_date,
            )
    finally:
        server.shutdown()
        server.server_close()


async def _run_live(
    *,
    include_paid: bool,
    query: str,
    as_of_date: str,
) -> StructuredLegalAnswer:
    api_key = os.environ.get("DOS_API_KEY", "").strip()
    base_url = (
        os.environ.get("DOS_LAW_BASE_URL", "").strip() or DEFAULT_DOS_LAW_BASE_URL
    )
    async with AsyncDosLawClient(api_key=api_key, base_url=base_url) as client:
        return await run_pydantic_ai_workflow(
            client,
            mode="live",
            include_paid=include_paid,
            query=query,
            as_of_date=as_of_date,
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="PydanticAI async RunContext/Tool integration template for dos-law."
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
        help="Vietnamese legal Q&A query.",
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
            result = asyncio.run(
                run_offline_demo(
                    include_paid=args.include_paid,
                    query=args.query,
                    as_of_date=args.as_of_date,
                )
            )
        else:
            api_key = os.environ.get("DOS_API_KEY", "").strip()
            if not api_key:
                print(
                    "Missing required environment variable: DOS_API_KEY.\n"
                    "Run against https://api.dos.ai/v1/law:\n"
                    '  DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src '
                    "python3 examples/python/integration_pydantic_ai.py\n"
                    "Or run the self-contained offline loopback demo (no API key needed):\n"
                    "  PYTHONPATH=sdks/python/src "
                    "python3 examples/python/integration_pydantic_ai.py --offline",
                    file=sys.stderr,
                )
                return 1
            result = asyncio.run(
                _run_live(
                    include_paid=args.include_paid,
                    query=args.query,
                    as_of_date=args.as_of_date,
                )
            )
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    top = result.citations[0] if result.citations else None
    print(f"Mode: {result.mode} | Backend: {result.backend}")
    print(
        f"PydanticAI Tools ({len(result.tool_names)}): "
        f"{', '.join(result.tool_names)}"
    )
    print(
        f"As of: {result.as_of_date} | Search confidence: {result.confidence} "
        f"| Abstained: {result.abstained}"
    )
    print(
        f"Top citation: {f'{top.doc_number} ({top.node_uri})' if top else 'none'}"
    )
    print(f"Effectiveness: {top.effectiveness_status if top else 'n/a'}")
    print(f"Citation verdict: {top.citation_verdict if top else 'n/a'}")
    print(f"Paid tools blocked in Free mode: {result.paid_tool_blocked}")
    print(f"Answer: {result.answer}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
