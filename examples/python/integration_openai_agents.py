"""Zero-dependency OpenAI Agents SDK integration template using dos-law.

Wires `AsyncDosLawClient`, `to_openai_tools`, and `async_execute_law_tool` into
OpenAI Agents SDK `FunctionTool`-compatible async tool definitions (auto-upgrading
to `agents.FunctionTool` when `openai-agents` is installed).

Supports both:
- `--offline`: self-contained loopback mock HTTP demo (zero external deps, no API key)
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
import sys
import threading
from typing import Any

from dos_law import AsyncDosLawClient, async_execute_law_tool, to_openai_tools

DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law"
OFFLINE_DEMO_API_KEY = "dos_sk_offline_demo"


@dataclass(frozen=True)
class OpenAiAgentFunctionTool:
    """Zero-dependency `agents.FunctionTool`-compatible async wrapper."""

    name: str
    description: str
    params_json_schema: dict[str, Any]
    _client: AsyncDosLawClient
    _include_paid: bool
    _read_only_only: bool

    async def on_invoke_tool(self, _ctx: Any, input_json: str) -> str:
        """Execute the tool asynchronously via `async_execute_law_tool` and return JSON."""
        try:
            parsed: Any = json.loads(input_json or "{}")
            if not isinstance(parsed, dict):
                raise ValueError("Tool arguments must be a JSON object")
            result = await async_execute_law_tool(
                self._client,
                self.name,
                parsed,
                include_paid=self._include_paid,
                read_only_only=self._read_only_only,
            )
            return json.dumps(result, ensure_ascii=False)
        except Exception as exc:
            # OpenAI Agents SDK manual FunctionTool handlers return serialized errors to the model.
            return json.dumps({"error": str(exc)}, ensure_ascii=False)


def build_openai_agents_tools(
    client: AsyncDosLawClient,
    *,
    include_paid: bool = False,
    read_only_only: bool = False,
    prefer_agents_sdk: bool = True,
) -> tuple[list[Any], str]:
    """Build OpenAI Agents SDK `FunctionTool` wrappers from `to_openai_tools`.

    Drop-in usage when `openai-agents` is installed:
    ```python
    from agents import Agent, Runner

    async with AsyncDosLawClient(api_key=os.environ["DOS_API_KEY"]) as client:
        law_tools, _ = build_openai_agents_tools(client, include_paid=False)
        agent = Agent(
            name="Vietnamese Legal Researcher",
            instructions="Always call search_laws, check_effectiveness, verify_citation.",
            tools=law_tools,
        )
        result = await Runner.run(agent, "Kiểm tra Nghị định 123/2020/NĐ-CP...")
    ```
    """
    openai_defs = to_openai_tools(
        include_paid=include_paid,
        read_only_only=read_only_only,
    )

    use_agents_sdk = (
        prefer_agents_sdk and importlib.util.find_spec("agents") is not None
    )
    function_tool_cls: Any = None
    if use_agents_sdk:
        try:
            from agents import FunctionTool  # type: ignore[import-not-found]

            function_tool_cls = FunctionTool
        except Exception:
            function_tool_cls = None

    tools: list[Any] = []
    for entry in openai_defs:
        fn = entry["function"]
        wrapper = OpenAiAgentFunctionTool(
            name=fn["name"],
            description=fn["description"],
            params_json_schema=fn["parameters"],
            _client=client,
            _include_paid=include_paid,
            _read_only_only=read_only_only,
        )
        if function_tool_cls is not None:
            tools.append(
                function_tool_cls(
                    name=wrapper.name,
                    description=wrapper.description,
                    params_json_schema=wrapper.params_json_schema,
                    on_invoke_tool=wrapper.on_invoke_tool,
                )
            )
        else:
            tools.append(wrapper)

    backend = (
        "agents.FunctionTool"
        if function_tool_cls is not None
        else "OpenAiAgentFunctionTool (zero-dep FunctionTool-compatible)"
    )
    return tools, backend


async def run_openai_agents_workflow(
    client: AsyncDosLawClient,
    *,
    mode: str,
    include_paid: bool = False,
) -> dict[str, Any]:
    """Dispatch search_laws -> check_effectiveness + verify_citation asynchronously."""
    tools, backend = build_openai_agents_tools(client, include_paid=include_paid)
    tools_by_name = {tool.name: tool for tool in tools}

    # Step 1: Async search_laws tool call via FunctionTool.on_invoke_tool
    search_raw = await tools_by_name["search_laws"].on_invoke_tool(
        None,
        json.dumps(
            {
                "query": "hóa đơn điện tử khởi tạo từ máy tính tiền",
                "domains": ["tax", "e-invoices"],
                "as_of_date": "2025-12-31",
                "min_tier": "silver",
                "limit": 3,
            },
            ensure_ascii=False,
        ),
    )
    search_pack = json.loads(search_raw)
    if "error" in search_pack:
        raise RuntimeError(f"search_laws failed: {search_pack['error']}")

    confidence = search_pack.get("confidence", "insufficient_evidence")
    top = (search_pack.get("evidence") or [{}])[0]
    node_uri = top.get("node_uri")
    doc_number = top.get("doc_number")

    effectiveness_status: str | None = None
    citation_verdict: str | None = None

    if confidence != "insufficient_evidence" and node_uri and doc_number:
        # Step 2 & 3: Run check_effectiveness and verify_citation concurrently via asyncio.gather
        eff_coro = tools_by_name["check_effectiveness"].on_invoke_tool(
            None,
            json.dumps(
                {"doc_uri_or_node_uri": node_uri, "as_of_date": "2025-12-31"},
                ensure_ascii=False,
            ),
        )
        verify_coro = tools_by_name["verify_citation"].on_invoke_tool(
            None,
            json.dumps(
                {
                    "claim_text": (
                        "Hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển "
                        "dữ liệu điện tử với cơ quan thuế."
                    ),
                    "cited_doc_number": doc_number,
                    "cited_article": "Điều 11",
                    "as_of_date": "2025-12-31",
                },
                ensure_ascii=False,
            ),
        )
        eff_raw, verify_raw = await asyncio.gather(eff_coro, verify_coro)
        eff_pack = json.loads(eff_raw)
        verify_pack = json.loads(verify_raw)
        if "error" in eff_pack:
            raise RuntimeError(f"check_effectiveness failed: {eff_pack['error']}")
        if "error" in verify_pack:
            raise RuntimeError(f"verify_citation failed: {verify_pack['error']}")
        effectiveness_status = eff_pack.get("effectiveness_status")
        citation_verdict = verify_pack.get("verdict")

    # Step 4: Verify async_execute_law_tool blocks paid tools when include_paid=False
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
            raise RuntimeError("Expected check_obligations to be blocked when include_paid=False")

    return {
        "mode": mode,
        "backend": backend,
        "tool_names": [t.name for t in tools],
        "confidence": confidence,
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


async def run_offline_demo(*, include_paid: bool = False) -> dict[str, Any]:
    """Execute the OpenAI Agents SDK integration template against a local loopback mock server."""
    server = _start_offline_mock_server()
    try:
        port = server.server_address[1]
        async with AsyncDosLawClient(
            api_key=OFFLINE_DEMO_API_KEY,
            base_url=f"http://127.0.0.1:{port}",
            max_retries=0,
        ) as client:
            return await run_openai_agents_workflow(
                client, mode="offline", include_paid=include_paid
            )
    finally:
        server.shutdown()
        server.server_close()


async def _run_live(*, include_paid: bool) -> dict[str, Any]:
    api_key = os.environ.get("DOS_API_KEY", "").strip()
    base_url = os.environ.get("DOS_LAW_BASE_URL", DEFAULT_DOS_LAW_BASE_URL)
    async with AsyncDosLawClient(api_key=api_key, base_url=base_url) as client:
        return await run_openai_agents_workflow(
            client, mode="live", include_paid=include_paid
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="OpenAI Agents SDK async integration template for dos-law."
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
            result = asyncio.run(run_offline_demo(include_paid=args.include_paid))
        else:
            api_key = os.environ.get("DOS_API_KEY", "").strip()
            if not api_key:
                print(
                    "Missing required environment variable: DOS_API_KEY.\n"
                    "Run against https://api.dos.ai/v1/law:\n"
                    '  DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src '
                    "python3 examples/python/integration_openai_agents.py\n"
                    "Or run the self-contained offline loopback demo (no API key needed):\n"
                    "  PYTHONPATH=sdks/python/src "
                    "python3 examples/python/integration_openai_agents.py --offline",
                    file=sys.stderr,
                )
                return 1
            result = asyncio.run(_run_live(include_paid=args.include_paid))
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    print(f"Mode: {result['mode']} | Backend: {result['backend']}")
    print(f"OpenAI Agent Tools ({len(result['tool_names'])}): {', '.join(result['tool_names'])}")
    print(f"Search confidence: {result['confidence']}")
    print(f"Top citation: {result['top_citation'] or 'none'}")
    print(f"Effectiveness: {result['effectiveness_status'] or 'n/a'}")
    print(f"Citation verdict: {result['citation_verdict'] or 'n/a'}")
    print(f"Paid tools blocked in Free mode: {result['paid_tool_blocked']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
