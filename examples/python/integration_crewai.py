"""Zero-dependency CrewAI integration template using dos-law.

Wires `get_law_tool_definitions` and `execute_law_tool` into CrewAI
`BaseTool`-compatible tool objects (auto-upgrading to `crewai.tools.BaseTool`
when `crewai` is installed), plus a runnable 2-role Knowledge Researcher /
Citation Verifier legal research crew (`search_laws` -> `check_effectiveness`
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
import json
import os
import re
import sys
import threading
from typing import Any, Mapping, Optional, Sequence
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

KNOWLEDGE_RESEARCHER_TOOLS: tuple[LawToolName, ...] = (
    "search_laws",
    "get_article",
    "get_law_as_of",
    "check_effectiveness",
    "get_related_laws",
    "get_recent_changes",
    "get_wiki_topic",
)
CITATION_VERIFIER_TOOLS: tuple[LawToolName, ...] = (
    "verify_citation",
    "check_effectiveness",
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
        raise ValueError("CrewAI tool input must be a JSON object or mapping")

    if not isinstance(parsed, dict):
        raise ValueError("CrewAI tool input must be a JSON object")
    return parsed


def _extract_cited_article(node_uri: str | None) -> str | None:
    if not node_uri:
        return None
    match = re.search(r"/art-(\d+[a-z]?)", node_uri)
    if not match:
        return None
    return f"Điều {match.group(1)}"


@dataclass(frozen=True)
class CrewAiLawTool:
    """Zero-dependency CrewAI `BaseTool`-compatible wrapper around `execute_law_tool`."""

    name: str
    description: str
    args_schema: dict[str, Any]
    _client: DosLawClient
    _include_paid: bool
    _read_only_only: bool

    def _run(
        self,
        tool_input: Mapping[str, Any] | str | None = None,
        /,
        **kwargs: Any,
    ) -> str:
        """Execute the DOS Law tool synchronously and return UTF-8 JSON."""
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

    def run(
        self,
        tool_input: Mapping[str, Any] | str | None = None,
        /,
        **kwargs: Any,
    ) -> str:
        """CrewAI `BaseTool.run(...)` entrypoint."""
        return self._run(tool_input, **kwargs)

    def __call__(self, **kwargs: Any) -> str:
        return self._run(**kwargs)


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
        py_type = type_map.get(str(prop_spec.get("type", "")), Any)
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


def _try_upgrade_to_crewai_tool(wrapper: CrewAiLawTool) -> Any | None:
    if importlib.util.find_spec("crewai") is None:
        return None
    try:
        from crewai.tools import BaseTool  # type: ignore[import-not-found]
        from pydantic import Field, create_model  # type: ignore[import-not-found]
    except ImportError:
        return None

    pydantic_schema = _json_schema_to_pydantic_model(
        wrapper.name,
        wrapper.args_schema,
        field_fn=Field,
        create_model_fn=create_model,
    )

    class _BoundCrewAiTool(BaseTool):  # type: ignore[misc,valid-type]
        name: str = wrapper.name
        description: str = wrapper.description
        args_schema: type[Any] = pydantic_schema

        def _run(self, *args: Any, **kwargs: Any) -> str:
            if len(args) > 1:
                raise TypeError(
                    f"{wrapper.name}._run expected at most 1 positional argument, got {len(args)}"
                )
            tool_input = args[0] if args else None
            cleaned = {k: v for k, v in kwargs.items() if v is not None}
            return wrapper._run(tool_input, **cleaned)

    return _BoundCrewAiTool()


def build_crewai_law_tools(
    client: DosLawClient,
    *,
    include_paid: bool = False,
    read_only_only: bool = False,
    names: Sequence[LawToolName] | None = None,
    prefer_crewai: bool = True,
) -> tuple[list[Any], str]:
    """Build CrewAI tools from `dos_law.get_law_tool_definitions`.

    Returns `(tools, backend_name)`. If `crewai` is installed and
    `prefer_crewai=True`, returns real `crewai.tools.BaseTool` instances;
    otherwise returns zero-dependency `CrewAiLawTool` wrappers with the same
    `.name`, `.description`, `.args_schema`, `._run(...)`, and `.run(...)` contract.
    """
    definitions = get_law_tool_definitions(
        include_paid=include_paid,
        read_only_only=read_only_only,
        names=names,
    )

    tools: list[Any] = []
    upgraded_count = 0
    for defn in definitions:
        wrapper = CrewAiLawTool(
            name=defn["name"],
            description=defn["description"],
            args_schema=defn["input_schema"],
            _client=client,
            _include_paid=include_paid,
            _read_only_only=read_only_only,
        )
        upgraded = _try_upgrade_to_crewai_tool(wrapper) if prefer_crewai else None
        if upgraded is not None:
            tools.append(upgraded)
            upgraded_count += 1
        else:
            tools.append(wrapper)

    backend = (
        "crewai.tools.BaseTool"
        if tools and upgraded_count == len(tools)
        else "CrewAiLawTool (zero-dep BaseTool-compatible)"
    )
    return tools, backend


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


def verify_citations_guard(
    tools_by_name: Mapping[str, Any],
    *,
    claim_text: str,
    cited_doc_number: str,
    cited_article: str | None = None,
    as_of_date: str | None = None,
    allow_partial: bool = False,
) -> dict[str, Any]:
    """CrewAI verifier-role guard checking citations before emitting an answer."""
    args: dict[str, Any] = {
        "claim_text": claim_text,
        "cited_doc_number": cited_doc_number,
    }
    if cited_article is not None:
        args["cited_article"] = cited_article
    if as_of_date is not None:
        args["as_of_date"] = as_of_date

    raw = tools_by_name["verify_citation"].run(**args)
    parsed = json.loads(raw) if isinstance(raw, str) else raw
    return validate_citation_verdict(
        parsed,
        cited_doc_number=cited_doc_number,
        allow_partial=allow_partial,
    )


def _run_knowledge_researcher_task(
    researcher_tools_by_name: Mapping[str, Any],
    *,
    query: str,
    domains: Sequence[str],
    as_of_date: str,
) -> dict[str, Any]:
    """Role 1 (Knowledge Mode): search_laws -> check_effectiveness (or abstain)."""
    search_raw = researcher_tools_by_name["search_laws"].run(
        query=query,
        domains=list(domains),
        as_of_date=as_of_date,
        min_tier="silver",
        limit=3,
    )
    search_pack = json.loads(search_raw) if isinstance(search_raw, str) else search_raw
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
    node_uri = top.get("node_uri")
    doc_number = top.get("doc_number")
    version_id = top.get("version_id")
    official_url = top.get("official_url")
    claim_text = top.get("excerpt") or query

    effectiveness_status: str | None = None
    if node_uri:
        eff_raw = researcher_tools_by_name["check_effectiveness"].run(
            doc_uri_or_node_uri=node_uri,
            as_of_date=as_of_date,
        )
        eff_pack = json.loads(eff_raw) if isinstance(eff_raw, str) else eff_raw
        effectiveness_status = eff_pack.get("effectiveness_status")

    return {
        "abstained": False,
        "confidence": confidence,
        "warnings": search_pack.get("warnings", []),
        "node_uri": node_uri,
        "doc_number": doc_number,
        "version_id": version_id,
        "official_url": official_url,
        "claim_text": claim_text,
        "effectiveness_status": effectiveness_status,
    }


def _run_citation_verifier_task(
    verifier_tools_by_name: Mapping[str, Any],
    research_finding: Mapping[str, Any],
    *,
    as_of_date: str,
) -> dict[str, Any]:
    """Role 2 (Citation Verifier): fail-closed verification or explicit abstention."""
    doc_number = research_finding.get("doc_number")
    node_uri = research_finding.get("node_uri")
    if (
        research_finding.get("abstained")
        or research_finding.get("confidence") == "insufficient_evidence"
        or not doc_number
        or not node_uri
    ):
        return {
            "abstained": True,
            "citation_verdict": None,
            "final_answer": (
                "Abstained (insufficient_evidence): no verified Vietnamese legal "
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
            f"{research_finding.get('effectiveness_status')} as of {as_of_date}. "
            f"Official source: {research_finding.get('official_url')}"
        ),
    }


def run_crewai_workflow(
    client: DosLawClient,
    *,
    mode: str,
    include_paid: bool = False,
    query: str = DEFAULT_QUERY,
    domains: Sequence[str] = DEFAULT_DOMAINS,
    as_of_date: str = DEFAULT_AS_OF_DATE,
) -> dict[str, Any]:
    """Run a 2-role CrewAI Knowledge/Verifier legal research crew demo."""
    all_tools, backend = build_crewai_law_tools(client, include_paid=include_paid)
    researcher_tools, _ = build_crewai_law_tools(
        client,
        include_paid=False,
        read_only_only=True,
        names=KNOWLEDGE_RESEARCHER_TOOLS,
    )
    verifier_tools, _ = build_crewai_law_tools(
        client,
        include_paid=False,
        read_only_only=True,
        names=CITATION_VERIFIER_TOOLS,
    )

    researcher_by_name = {tool.name: tool for tool in researcher_tools}
    verifier_by_name = {tool.name: tool for tool in verifier_tools}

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

    research_finding = _run_knowledge_researcher_task(
        researcher_by_name,
        query=query,
        domains=domains,
        as_of_date=as_of_date,
    )
    verification = _run_citation_verifier_task(
        verifier_by_name,
        research_finding,
        as_of_date=as_of_date,
    )

    node_uri = research_finding.get("node_uri")
    doc_number = research_finding.get("doc_number")
    return {
        "mode": mode,
        "backend": backend,
        "tool_names": [t.name for t in all_tools],
        "crew_roles": ["knowledge_researcher", "citation_verifier"],
        "researcher_tools": [t.name for t in researcher_tools],
        "verifier_tools": [t.name for t in verifier_tools],
        "abstained": verification["abstained"],
        "confidence": research_finding["confidence"],
        "top_citation": f"{doc_number} ({node_uri})" if doc_number and node_uri else None,
        "version_id": research_finding.get("version_id"),
        "official_url": research_finding.get("official_url"),
        "effectiveness_status": research_finding.get("effectiveness_status"),
        "citation_verdict": verification["citation_verdict"],
        "paid_tool_blocked": paid_tool_blocked,
        "final_answer": verification["final_answer"],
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
    """Execute the CrewAI integration template against a local loopback mock server."""
    server = _start_offline_mock_server()
    try:
        port = server.server_address[1]
        client = DosLawClient(
            api_key=OFFLINE_DEMO_API_KEY,
            base_url=f"http://127.0.0.1:{port}",
            max_retries=0,
        )
        return run_crewai_workflow(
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
        description="CrewAI 2-role Knowledge/Verifier integration template for dos-law."
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Run against a self-contained local loopback mock server (no API key required).",
    )
    parser.add_argument(
        "--include-paid",
        action="store_true",
        help="Include paid/tenant tools (check_obligations, subscribe_changes).",
    )
    parser.add_argument(
        "--query",
        default=DEFAULT_QUERY,
        help="Vietnamese legal search query to run through the 2-role crew.",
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
                    "python3 examples/python/integration_crewai.py\n"
                    "Or run the self-contained offline loopback demo (no API key needed):\n"
                    "  PYTHONPATH=sdks/python/src "
                    "python3 examples/python/integration_crewai.py --offline",
                    file=sys.stderr,
                )
                return 1
            client = DosLawClient(
                api_key=api_key,
                base_url=os.environ.get("DOS_LAW_BASE_URL", "").strip()
                or DEFAULT_DOS_LAW_BASE_URL,
            )
            result = run_crewai_workflow(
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
    print(f"Crew Roles: {', '.join(result['crew_roles'])}")
    print(f"CrewAI Tools ({len(result['tool_names'])}): {', '.join(result['tool_names'])}")
    print(f"Search confidence: {result['confidence']} | Abstained: {result['abstained']}")
    print(f"Top citation: {result['top_citation'] or 'none'}")
    print(f"Effectiveness: {result['effectiveness_status'] or 'n/a'}")
    print(f"Citation verdict: {result['citation_verdict'] or 'n/a'}")
    print(f"Paid tools blocked in Free mode: {result['paid_tool_blocked']}")
    print(f"Final answer: {result['final_answer']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
