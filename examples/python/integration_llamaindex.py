"""Zero-dependency LlamaIndex async integration template using dos-law.

Wires `AsyncDosLawClient`, `get_law_tool_definitions`, and `async_execute_law_tool`
into LlamaIndex `FunctionTool`-compatible async tools (auto-upgrading to
`llama_index.core.tools.FunctionTool` when `llama-index-core` is installed),
plus a runnable point-in-time legal Q&A + citation verification workflow.

Supports both:
- `--offline` (or `DOS_OFFLINE=1`): self-contained loopback mock HTTP demo
  (zero external dependencies, no API key required)
- live mode: `DOS_API_KEY="dos_sk_..."` against `https://api.dos.ai/v1/law`
"""

from __future__ import annotations

import argparse
import asyncio
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import json
import os
import re
import sys
import threading
from typing import Any, Mapping, Optional, Sequence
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
        raise ValueError("LlamaIndex tool input must be a JSON object or mapping")

    if not isinstance(parsed, dict):
        raise ValueError("LlamaIndex tool input must be a JSON object")
    return parsed


def _extract_cited_article(node_uri: str | None) -> str | None:
    if not node_uri:
        return None
    match = re.search(r"/art-(\d+[a-z]?)", node_uri)
    if not match:
        return None
    return f"Điều {match.group(1)}"


@dataclass(frozen=True)
class LlamaIndexToolMetadata:
    """Minimal `ToolMetadata`-compatible descriptor for zero-dep LlamaIndex tools."""

    name: str
    description: str
    fn_schema: dict[str, Any]


@dataclass(frozen=True)
class LlamaIndexLawTool:
    """Zero-dependency LlamaIndex `FunctionTool`-compatible async wrapper."""

    name: str
    description: str
    metadata: LlamaIndexToolMetadata
    _client: AsyncDosLawClient
    _include_paid: bool
    _read_only_only: bool

    async def async_fn(
        self,
        tool_input: Mapping[str, Any] | str | None = None,
        /,
        **kwargs: Any,
    ) -> str:
        """Execute the tool asynchronously via `async_execute_law_tool` and return JSON."""
        parsed = _parse_tool_input(tool_input, kwargs)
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
            return json.dumps(
                {
                    "abstain": True,
                    "confidence": "insufficient_evidence",
                    "reason": "insufficient_evidence",
                    "warnings": result.get("warnings", []),
                    "evidence": [],
                },
                ensure_ascii=False,
            )
        return json.dumps(result, ensure_ascii=False)

    async def acall(
        self,
        tool_input: Mapping[str, Any] | str | None = None,
        /,
        **kwargs: Any,
    ) -> str:
        """LlamaIndex `FunctionTool.acall(...)` async entrypoint."""
        return await self.async_fn(tool_input, **kwargs)

    async def __call__(self, **kwargs: Any) -> str:
        return await self.async_fn(**kwargs)


def _json_schema_to_pydantic_model(
    tool_name: str,
    input_schema: Mapping[str, Any],
    *,
    field_fn: Any,
    create_model_fn: Any,
) -> type[Any]:
    props = input_schema.get("properties") or {}
    required = set(input_schema.get("required") or [])
    fields: dict[str, tuple[Any, Any]] = {}
    type_map: dict[str, Any] = {
        "string": str,
        "integer": int,
        "number": float,
        "boolean": bool,
        "array": list[Any],
        "object": dict[str, Any],
    }
    for prop_name, prop_spec in props.items():
        raw_type = prop_spec.get("type", "")
        if isinstance(raw_type, list):
            non_null = [t for t in raw_type if t != "null"]
            raw_type = non_null[0] if non_null else ""
        py_type = type_map.get(str(raw_type), Any)
        desc = str(prop_spec.get("description", ""))
        if prop_name in required:
            fields[prop_name] = (py_type, field_fn(..., description=desc))
        else:
            fields[prop_name] = (
                Optional[py_type],
                field_fn(default=None, description=desc),
            )
    model_name = "".join(part.capitalize() for part in tool_name.split("_")) + "Input"
    return create_model_fn(model_name, **fields)


def _try_upgrade_to_llamaindex_tool(wrapper: LlamaIndexLawTool) -> Any | None:
    if importlib.util.find_spec("llama_index") is None:
        return None
    try:
        from llama_index.core.tools import FunctionTool  # type: ignore[import-not-found]
        from pydantic import Field, create_model  # type: ignore[import-not-found]
    except ImportError:
        return None

    fn_schema = _json_schema_to_pydantic_model(
        wrapper.name,
        wrapper.metadata.fn_schema,
        field_fn=Field,
        create_model_fn=create_model,
    )

    async def _async_fn(*args: Any, **kwargs: Any) -> str:
        if len(args) > 1:
            raise TypeError(
                f"{wrapper.name}.acall expected at most 1 positional argument, got {len(args)}"
            )
        tool_input = args[0] if args else None
        cleaned = {k: v for k, v in kwargs.items() if v is not None}
        return await wrapper.async_fn(tool_input, **cleaned)

    return FunctionTool.from_defaults(
        async_fn=_async_fn,
        name=wrapper.name,
        description=wrapper.description,
        fn_schema=fn_schema,
    )


def build_llamaindex_law_tools(
    client: AsyncDosLawClient,
    *,
    include_paid: bool = False,
    read_only_only: bool = False,
    names: Sequence[LawToolName] | None = None,
    prefer_llama_index: bool = True,
) -> tuple[list[Any], str]:
    """Build LlamaIndex async `FunctionTool` wrappers from `dos_law`.

    Returns `(tools, backend_name)`. If `llama-index-core` is installed and
    `prefer_llama_index=True`, returns real `FunctionTool` instances; otherwise
    returns zero-dependency `LlamaIndexLawTool` wrappers with `.metadata` and
    `await tool.acall(...)`.
    """
    definitions = get_law_tool_definitions(
        include_paid=include_paid,
        read_only_only=read_only_only,
        names=names,
    )

    tools: list[Any] = []
    upgraded_count = 0
    for defn in definitions:
        wrapper = LlamaIndexLawTool(
            name=defn["name"],
            description=defn["description"],
            metadata=LlamaIndexToolMetadata(
                name=defn["name"],
                description=defn["description"],
                fn_schema=defn["input_schema"],
            ),
            _client=client,
            _include_paid=include_paid,
            _read_only_only=read_only_only,
        )
        upgraded = _try_upgrade_to_llamaindex_tool(wrapper) if prefer_llama_index else None
        if upgraded is not None:
            tools.append(upgraded)
            upgraded_count += 1
        else:
            tools.append(wrapper)

    backend = (
        "llama_index.core.tools.FunctionTool"
        if tools and upgraded_count == len(tools)
        else "LlamaIndexLawTool (zero-dep FunctionTool-compatible)"
    )
    return tools, backend


def _unwrap_tool_output(raw_output: Any) -> dict[str, Any]:
    raw = raw_output.content if hasattr(raw_output, "content") else raw_output
    parsed = json.loads(raw) if isinstance(raw, str) else raw
    if not isinstance(parsed, dict):
        raise RuntimeError(f"Unexpected tool response payload: {parsed!r}")
    return parsed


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
    *,
    claim_text: str,
    cited_doc_number: str,
    cited_article: str | None = None,
    as_of_date: str | None = None,
    allow_partial: bool = False,
) -> dict[str, Any]:
    """Async LlamaIndex citation verification guard before emitting Q&A answers."""
    args: dict[str, Any] = {
        "claim_text": claim_text,
        "cited_doc_number": cited_doc_number,
    }
    if cited_article is not None:
        args["cited_article"] = cited_article
    if as_of_date is not None:
        args["as_of_date"] = as_of_date

    raw_out = await tools_by_name["verify_citation"].acall(**args)
    parsed = _unwrap_tool_output(raw_out)
    return validate_citation_verdict(
        parsed,
        cited_doc_number=cited_doc_number,
        allow_partial=allow_partial,
    )


def _tool_name(tool: Any) -> str:
    if hasattr(tool, "metadata") and hasattr(tool.metadata, "name"):
        return str(tool.metadata.name)
    return str(tool.name)


async def run_llamaindex_workflow(
    client: AsyncDosLawClient,
    *,
    mode: str,
    include_paid: bool = False,
    query: str = DEFAULT_QUERY,
    domains: Sequence[str] = DEFAULT_DOMAINS,
    as_of_date: str = DEFAULT_AS_OF_DATE,
) -> dict[str, Any]:
    """Run async point-in-time legal Q&A + citation verification workflow."""
    tools, backend = build_llamaindex_law_tools(client, include_paid=include_paid)
    tools_by_name = {_tool_name(tool): tool for tool in tools}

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

    # Step 1: Point-in-time grounded search via LlamaIndex FunctionTool.acall
    search_pack = _unwrap_tool_output(
        await tools_by_name["search_laws"].acall(
            query=query,
            domains=list(domains),
            as_of_date=as_of_date,
            min_tier="silver",
            limit=3,
        )
    )
    confidence = search_pack.get("confidence", "insufficient_evidence")
    evidence = search_pack.get("evidence") or []

    disclaimer = assert_non_professional_advice_disclaimer(
        {
            "en": NON_PROFESSIONAL_ADVICE_DISCLAIMER_EN,
            "vi": NON_PROFESSIONAL_ADVICE_DISCLAIMER_VI,
        }
    )

    if search_pack.get("abstain") or confidence == "insufficient_evidence" or not evidence:
        return {
            "mode": mode,
            "backend": backend,
            "tool_names": [_tool_name(t) for t in tools],
            "as_of_date": as_of_date,
            "abstained": True,
            "confidence": "insufficient_evidence",
            "top_citation": None,
            "version_id": None,
            "official_url": None,
            "effectiveness_status": None,
            "citation_verdict": None,
            "paid_tool_blocked": paid_tool_blocked,
            "answer": (
                "Abstained (insufficient_evidence): no grounded Vietnamese legal "
                f"provision found as of {as_of_date}."
            ),
            "disclaimer": disclaimer,
        }

    top = evidence[0]
    node_uri = top.get("node_uri")
    doc_number = top.get("doc_number")
    version_id = top.get("version_id")
    official_url = top.get("official_url")
    claim_text = top.get("excerpt") or query

    if not node_uri or not doc_number:
        return {
            "mode": mode,
            "backend": backend,
            "tool_names": [_tool_name(t) for t in tools],
            "as_of_date": as_of_date,
            "abstained": True,
            "confidence": "insufficient_evidence",
            "top_citation": None,
            "version_id": None,
            "official_url": None,
            "effectiveness_status": None,
            "citation_verdict": None,
            "paid_tool_blocked": paid_tool_blocked,
            "answer": (
                "Abstained (insufficient_evidence): retrieved item lacked canonical "
                f"node_uri or doc_number as of {as_of_date}."
            ),
            "disclaimer": disclaimer,
        }

    # Step 2: Concurrently fetch exact article text, check temporal effectiveness,
    # and verify citation claim support via asyncio.gather.
    article_coro = tools_by_name["get_article"].acall(
        node_uri=node_uri,
        as_of_date=as_of_date,
    )
    eff_coro = tools_by_name["check_effectiveness"].acall(
        doc_uri_or_node_uri=node_uri,
        as_of_date=as_of_date,
    )
    verify_coro = async_verify_citations_guard(
        tools_by_name,
        claim_text=claim_text,
        cited_doc_number=doc_number,
        cited_article=_extract_cited_article(node_uri),
        as_of_date=as_of_date,
    )
    article_raw, eff_raw, verify_pack = await asyncio.gather(
        article_coro, eff_coro, verify_coro
    )
    article_pack = _unwrap_tool_output(article_raw)
    eff_pack = _unwrap_tool_output(eff_raw)

    effectiveness_status = eff_pack.get("effectiveness_status")
    citation_verdict = verify_pack.get("verdict")
    article_evidence = (article_pack.get("evidence_pack") or {}).get("evidence") or []
    article_excerpt = (
        article_evidence[0].get("excerpt")
        if article_evidence and isinstance(article_evidence[0], Mapping)
        else None
    ) or claim_text

    return {
        "mode": mode,
        "backend": backend,
        "tool_names": [_tool_name(t) for t in tools],
        "as_of_date": as_of_date,
        "abstained": False,
        "confidence": confidence,
        "top_citation": f"{doc_number} ({node_uri})",
        "version_id": version_id,
        "official_url": official_url,
        "effectiveness_status": effectiveness_status,
        "citation_verdict": citation_verdict,
        "paid_tool_blocked": paid_tool_blocked,
        "answer": (
            f"[{as_of_date}] {doc_number} ({node_uri}, status={effectiveness_status}, "
            f"verdict={citation_verdict}): {article_excerpt} "
            f"Source: {official_url}"
        ),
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


async def run_offline_demo(
    *,
    include_paid: bool = False,
    query: str = DEFAULT_QUERY,
    as_of_date: str = DEFAULT_AS_OF_DATE,
) -> dict[str, Any]:
    """Execute the LlamaIndex async integration template against a local loopback mock server."""
    server = _start_offline_mock_server()
    try:
        port = server.server_address[1]
        async with AsyncDosLawClient(
            api_key=OFFLINE_DEMO_API_KEY,
            base_url=f"http://127.0.0.1:{port}",
            max_retries=0,
        ) as client:
            return await run_llamaindex_workflow(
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
) -> dict[str, Any]:
    api_key = os.environ.get("DOS_API_KEY", "").strip()
    base_url = (
        os.environ.get("DOS_LAW_BASE_URL", "").strip() or DEFAULT_DOS_LAW_BASE_URL
    )
    async with AsyncDosLawClient(api_key=api_key, base_url=base_url) as client:
        return await run_llamaindex_workflow(
            client,
            mode="live",
            include_paid=include_paid,
            query=query,
            as_of_date=as_of_date,
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="LlamaIndex async FunctionTool integration template for dos-law."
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
                    "python3 examples/python/integration_llamaindex.py\n"
                    "Or run the self-contained offline loopback demo (no API key needed):\n"
                    "  PYTHONPATH=sdks/python/src "
                    "python3 examples/python/integration_llamaindex.py --offline",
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

    print(f"Mode: {result['mode']} | Backend: {result['backend']}")
    print(f"LlamaIndex Tools ({len(result['tool_names'])}): {', '.join(result['tool_names'])}")
    print(
        f"As of: {result['as_of_date']} | Search confidence: {result['confidence']} "
        f"| Abstained: {result['abstained']}"
    )
    print(f"Top citation: {result['top_citation'] or 'none'}")
    print(f"Effectiveness: {result['effectiveness_status'] or 'n/a'}")
    print(f"Citation verdict: {result['citation_verdict'] or 'n/a'}")
    print(f"Paid tools blocked in Free mode: {result['paid_tool_blocked']}")
    print(f"Answer: {result['answer']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
