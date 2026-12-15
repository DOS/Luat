"""Zero-dependency LangChain / LangGraph integration template using dos-law.

Wires `get_law_tool_definitions` and `execute_law_tool` into LangChain
`StructuredTool`-compatible tool objects (auto-upgrading to
`langchain_core.tools.StructuredTool` when `langchain_core` is installed),
plus a post-verification citation guard (`verify_citations_guard`).

Supports both:
- `--offline`: self-contained loopback mock HTTP demo (zero external deps, no API key)
- live mode: `DOS_API_KEY="dos_sk_..."` against `https://api.dos.ai/v1/law`
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import json
import os
import sys
import threading
from typing import Any, Mapping

from dos_law import DosLawClient, execute_law_tool, get_law_tool_definitions

DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law"
OFFLINE_DEMO_API_KEY = "dos_sk_offline_demo"


@dataclass(frozen=True)
class LangChainLawTool:
    """Zero-dependency `StructuredTool`-compatible wrapper around `execute_law_tool`."""

    name: str
    description: str
    args_schema: dict[str, Any]
    _client: DosLawClient
    _include_paid: bool
    _read_only_only: bool

    def invoke(self, tool_input: Mapping[str, Any] | str) -> str:
        """Invoke the DOS Law tool with dict or JSON-string input and return UTF-8 JSON."""
        if isinstance(tool_input, str):
            parsed: Any = json.loads(tool_input or "{}")
        else:
            parsed = dict(tool_input)
        if not isinstance(parsed, dict):
            raise ValueError("LangChain tool input must be a JSON object")

        result = execute_law_tool(
            self._client,
            self.name,
            parsed,
            include_paid=self._include_paid,
            read_only_only=self._read_only_only,
        )
        if self.name == "search_laws" and result.get("confidence") == "insufficient_evidence":
            return json.dumps(
                {
                    "abstain": True,
                    "reason": "insufficient_evidence",
                    "warnings": result.get("warnings", []),
                },
                ensure_ascii=False,
            )
        return json.dumps(result, ensure_ascii=False)

    def __call__(self, **kwargs: Any) -> str:
        return self.invoke(kwargs)


def build_langchain_law_tools(
    client: DosLawClient,
    *,
    include_paid: bool = False,
    read_only_only: bool = False,
    prefer_langchain_core: bool = True,
) -> tuple[list[Any], str]:
    """Build LangChain tools from `dos_law.get_law_tool_definitions`.

    Returns `(tools, backend_name)`. If `langchain_core` is installed and
    `prefer_langchain_core=True`, returns real `StructuredTool` instances;
    otherwise returns zero-dependency `LangChainLawTool` wrappers with the same
    `.name`, `.description`, `.args_schema`, and `.invoke(...)` contract.
    """
    definitions = get_law_tool_definitions(
        include_paid=include_paid,
        read_only_only=read_only_only,
    )

    use_langchain_core = (
        prefer_langchain_core
        and importlib.util.find_spec("langchain_core") is not None
    )
    structured_tool_cls: Any = None
    if use_langchain_core:
        try:
            from langchain_core.tools import StructuredTool  # type: ignore[import-not-found]

            structured_tool_cls = StructuredTool
        except Exception:
            structured_tool_cls = None

    tools: list[Any] = []
    for defn in definitions:
        wrapper = LangChainLawTool(
            name=defn["name"],
            description=defn["description"],
            args_schema=defn["input_schema"],
            _client=client,
            _include_paid=include_paid,
            _read_only_only=read_only_only,
        )
        if structured_tool_cls is not None:
            def _make_fn(bound: LangChainLawTool) -> Any:
                def _run(**kwargs: Any) -> str:
                    return bound.invoke(kwargs)

                return _run

            tools.append(
                structured_tool_cls.from_function(
                    func=_make_fn(wrapper),
                    name=defn["name"],
                    description=defn["description"],
                    args_schema=defn["input_schema"],
                )
            )
        else:
            tools.append(wrapper)

    backend = (
        "langchain_core.tools.StructuredTool"
        if structured_tool_cls is not None
        else "LangChainLawTool (zero-dep StructuredTool-compatible)"
    )
    return tools, backend


def verify_citations_guard(
    tools_by_name: Mapping[str, Any],
    *,
    claim_text: str,
    cited_doc_number: str,
    cited_article: str | None = None,
    as_of_date: str | None = None,
) -> dict[str, Any]:
    """LangGraph-style post-verification node checking citations before emitting an answer."""
    args: dict[str, Any] = {
        "claim_text": claim_text,
        "cited_doc_number": cited_doc_number,
    }
    if cited_article is not None:
        args["cited_article"] = cited_article
    if as_of_date is not None:
        args["as_of_date"] = as_of_date

    raw = tools_by_name["verify_citation"].invoke(args)
    parsed = json.loads(raw) if isinstance(raw, str) else raw
    verdict = parsed.get("verdict")
    if verdict in ("not_found", "expired", "contradicted"):
        raise RuntimeError(
            f"Citation verification failed closed: verdict={verdict} doc={cited_doc_number}"
        )
    return parsed


def run_langchain_workflow(
    client: DosLawClient,
    *,
    mode: str,
    include_paid: bool = False,
) -> dict[str, Any]:
    """Run search_laws -> check_effectiveness -> verify_citation using LangChain tool specs."""
    tools, backend = build_langchain_law_tools(client, include_paid=include_paid)
    tools_by_name = {tool.name: tool for tool in tools}

    # Step 1: Grounded search via LangChain tool
    search_raw = tools_by_name["search_laws"].invoke(
        {
            "query": "hóa đơn điện tử khởi tạo từ máy tính tiền",
            "domains": ["tax", "e-invoices"],
            "as_of_date": "2025-12-31",
            "min_tier": "silver",
            "limit": 3,
        }
    )
    search_pack = json.loads(search_raw) if isinstance(search_raw, str) else search_raw
    if search_pack.get("abstain"):
        return {
            "mode": mode,
            "backend": backend,
            "tool_names": [t.name for t in tools],
            "confidence": "insufficient_evidence",
            "top_citation": None,
            "effectiveness_status": None,
            "citation_verdict": None,
            "paid_tool_blocked": False,
        }

    top = (search_pack.get("evidence") or [{}])[0]
    node_uri = top.get("node_uri")
    doc_number = top.get("doc_number")

    # Step 2: Point-in-time effectiveness check
    effectiveness_status: str | None = None
    if node_uri:
        eff_raw = tools_by_name["check_effectiveness"].invoke(
            {"doc_uri_or_node_uri": node_uri, "as_of_date": "2025-12-31"}
        )
        eff_pack = json.loads(eff_raw) if isinstance(eff_raw, str) else eff_raw
        effectiveness_status = eff_pack.get("effectiveness_status")

    # Step 3: Mandatory anti-hallucination citation guard
    citation_verdict: str | None = None
    if doc_number:
        verified = verify_citations_guard(
            tools_by_name,
            claim_text=(
                "Hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu "
                "điện tử với cơ quan thuế."
            ),
            cited_doc_number=doc_number,
            cited_article="Điều 11",
            as_of_date="2025-12-31",
        )
        citation_verdict = verified.get("verdict")

    # Step 4: Verify policy filter blocks paid tools when include_paid=False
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
            raise RuntimeError("Expected check_obligations to be blocked when include_paid=False")

    return {
        "mode": mode,
        "backend": backend,
        "tool_names": [t.name for t in tools],
        "confidence": search_pack.get("confidence"),
        "top_citation": f"{doc_number} ({node_uri})" if node_uri else None,
        "effectiveness_status": effectiveness_status,
        "citation_verdict": citation_verdict,
        "paid_tool_blocked": paid_tool_blocked,
    }


def _start_offline_mock_server() -> ThreadingHTTPServer:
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

        def do_POST(self) -> None:
            if self.headers.get("Authorization") != f"Bearer {OFFLINE_DEMO_API_KEY}":
                self._send_json(401, {"error": {"code": "UNAUTHORIZED"}})
                return

            length = int(self.headers.get("Content-Length", "0") or "0")
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            body = json.loads(raw)

            if self.path == "/search":
                self._send_json(
                    200,
                    {
                        "query_as_of_date": body.get("as_of_date", "2025-12-31"),
                        "answer_mode": "knowledge",
                        "confidence": "high",
                        "evidence": [
                            {
                                "node_uri": "vn/nd/2020/123-nd-cp/art-11",
                                "doc_number": "123/2020/NĐ-CP",
                                "version_id": "01950000-0000-7000-8000-000000000123",
                                "quality_tier": "gold",
                                "effectiveness_at_date": "effective",
                                "valid_range": ["2022-07-01", None],
                                "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
                                "excerpt": "Hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu với cơ quan thuế.",
                                "related_modifications": [],
                            }
                        ],
                        "wiki_context": [],
                        "warnings": [],
                    },
                )
                return

            if self.path == "/effectiveness":
                self._send_json(
                    200,
                    {
                        "doc_uri_or_node_uri": body.get(
                            "doc_uri_or_node_uri", "vn/nd/2020/123-nd-cp/art-11"
                        ),
                        "as_of_date": body.get("as_of_date", "2025-12-31"),
                        "effectiveness_status": "effective",
                        "valid_range": ["2022-07-01", None],
                    },
                )
                return

            if self.path == "/citations/verify":
                self._send_json(
                    200,
                    {
                        "citation_exists": True,
                        "effective_on_date": True,
                        "verdict": "supported",
                        "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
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


def run_offline_demo(*, include_paid: bool = False) -> dict[str, Any]:
    """Execute the LangChain integration template against a local loopback mock server."""
    server = _start_offline_mock_server()
    try:
        port = server.server_address[1]
        client = DosLawClient(
            api_key=OFFLINE_DEMO_API_KEY,
            base_url=f"http://127.0.0.1:{port}",
            max_retries=0,
        )
        return run_langchain_workflow(client, mode="offline", include_paid=include_paid)
    finally:
        server.shutdown()
        server.server_close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="LangChain / LangGraph integration template for dos-law."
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
    args = parser.parse_args(argv)
    offline = args.offline or os.environ.get("DOS_OFFLINE") == "1"

    try:
        if offline:
            result = run_offline_demo(include_paid=args.include_paid)
        else:
            api_key = os.environ.get("DOS_API_KEY", "").strip()
            if not api_key:
                print(
                    "Missing required environment variable: DOS_API_KEY.\n"
                    "Run against https://api.dos.ai/v1/law:\n"
                    '  DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src '
                    "python3 examples/python/integration_langchain.py\n"
                    "Or run the self-contained offline loopback demo (no API key needed):\n"
                    "  PYTHONPATH=sdks/python/src "
                    "python3 examples/python/integration_langchain.py --offline",
                    file=sys.stderr,
                )
                return 1
            client = DosLawClient(
                api_key=api_key,
                base_url=os.environ.get("DOS_LAW_BASE_URL", DEFAULT_DOS_LAW_BASE_URL),
            )
            result = run_langchain_workflow(
                client, mode="live", include_paid=args.include_paid
            )
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    print(f"Mode: {result['mode']} | Backend: {result['backend']}")
    print(f"LangChain Tools ({len(result['tool_names'])}): {', '.join(result['tool_names'])}")
    print(f"Search confidence: {result['confidence']}")
    print(f"Top citation: {result['top_citation'] or 'none'}")
    print(f"Effectiveness: {result['effectiveness_status'] or 'n/a'}")
    print(f"Citation verdict: {result['citation_verdict'] or 'n/a'}")
    print(f"Paid tools blocked in Free mode: {result['paid_tool_blocked']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
