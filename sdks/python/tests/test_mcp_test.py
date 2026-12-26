from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import threading
import unittest
from pathlib import Path
from typing import Any, Mapping

import dos_law
from dos_law.cli import run_cli
from dos_law.client import HttpResponse
from dos_law.mcp import MCP_PROTOCOL_VERSION
from dos_law.mcp_test import (
    EXPECTED_MCP_TOOL_NAMES,
    SAFE_SMOKE_TOOL_CALLS,
    MockMcpServer,
    run_mcp_test,
)


def _make_jsonrpc_response(
    req_id: Any, result: Any = None, error: dict[str, Any] | None = None, status: int = 200
) -> HttpResponse:
    payload: dict[str, Any] = {"jsonrpc": "2.0", "id": req_id}
    if error is not None:
        payload["error"] = error
    else:
        payload["result"] = result
    return HttpResponse(
        status=status,
        headers={
            "content-type": "application/json; charset=utf-8",
            "mcp-session-id": "test-session-1",
        },
        body=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
    )


class TestMcpTestCli(unittest.TestCase):
    def test_reexports_from_package_root(self) -> None:
        self.assertIs(dos_law.run_mcp_test, run_mcp_test)
        self.assertIs(dos_law.MockMcpServer, MockMcpServer)
        self.assertEqual(dos_law.EXPECTED_MCP_TOOL_NAMES, EXPECTED_MCP_TOOL_NAMES)
        self.assertEqual(len(EXPECTED_MCP_TOOL_NAMES), 26)
        self.assertEqual(dos_law.SAFE_SMOKE_TOOL_CALLS, SAFE_SMOKE_TOOL_CALLS)
        self.assertTrue(callable(dos_law.format_mcp_test_report))

    def test_mock_all_json_schema_and_no_subscribe_changes(self) -> None:
        stdout = io.StringIO()
        stderr = io.StringIO()
        code = run_cli(
            ["mcp-test", "--mock", "--all", "--json"],
            env={},
            stdout=stdout,
            stderr=stderr,
        )
        self.assertEqual(code, 0, msg=stderr.getvalue())
        self.assertEqual(stderr.getvalue(), "")

        report = json.loads(stdout.getvalue())
        self.assertEqual(
            set(report.keys()),
            {
                "ok",
                "mode",
                "endpoint",
                "protocol_version",
                "tool_count",
                "expected_tool_count",
                "missing_tools",
                "steps",
                "total_duration_ms",
            },
        )
        self.assertTrue(report["ok"])
        self.assertEqual(report["mode"], "mock")
        self.assertTrue(report["endpoint"].startswith("http://127.0.0.1:"))
        self.assertEqual(report["protocol_version"], MCP_PROTOCOL_VERSION)
        self.assertEqual(report["tool_count"], 26)
        self.assertEqual(report["expected_tool_count"], 26)
        self.assertEqual(report["missing_tools"], [])
        self.assertIsInstance(report["total_duration_ms"], (int, float))
        self.assertGreaterEqual(report["total_duration_ms"], 0.0)

        step_names = [step["name"] for step in report["steps"]]
        self.assertEqual(
            step_names,
            [
                "initialize",
                "tools/list",
                "tools/call:search_laws",
                "tools/call:verify_citation",
                "tools/call:check_effectiveness",
                "tools/call:assess_regulatory_impact",
                "tools/call:search_precedents",
                "tools/call:search_templates",
            ],
        )
        self.assertNotIn("tools/call:subscribe_changes", step_names)

        for step in report["steps"]:
            self.assertTrue(step["ok"])
            self.assertIsInstance(step["duration_ms"], (int, float))
            self.assertGreaterEqual(step["duration_ms"], 0.0)
            self.assertIsInstance(step["detail"], str)
            self.assertNotIn("error", step)

        # Verify no lingering mock server thread after completion
        active_mock_threads = [
            t for t in threading.enumerate() if t.name == "dos-law-mock-mcp" and t.is_alive()
        ]
        self.assertEqual(active_mock_threads, [])

    def test_mock_default_runs_search_laws_only(self) -> None:
        stdout = io.StringIO()
        stderr = io.StringIO()
        code = run_cli(
            ["mcp-test", "--mock", "--json"],
            env={},
            stdout=stdout,
            stderr=stderr,
        )
        self.assertEqual(code, 0, msg=stderr.getvalue())
        report = json.loads(stdout.getvalue())
        self.assertTrue(report["ok"])
        self.assertEqual(
            [step["name"] for step in report["steps"]],
            ["initialize", "tools/list", "tools/call:search_laws"],
        )

    def test_mock_human_readable_output(self) -> None:
        stdout = io.StringIO()
        stderr = io.StringIO()
        code = run_cli(
            ["mcp-test", "--mock"],
            env={},
            stdout=stdout,
            stderr=stderr,
        )
        self.assertEqual(code, 0, msg=stderr.getvalue())
        out = stdout.getvalue()
        self.assertIn("DOS/Luat MCP Test (mock)", out)
        self.assertIn("[PASS] initialize", out)
        self.assertIn("[PASS] tools/list", out)
        self.assertIn("[PASS] tools/call:search_laws", out)
        self.assertIn("Result: PASS", out)

    def test_mock_specific_tool_with_args_and_precedence(self) -> None:
        stdout = io.StringIO()
        stderr = io.StringIO()
        args_json = json.dumps(
            {
                "doc_uri_or_node_uri": "vn/nd/2020/123-nd-cp/art-10",
                "as_of_date": "2026-01-01",
            }
        )
        code = run_cli(
            [
                "mcp-test",
                "--mock",
                "--all",
                "--tool",
                "check_effectiveness",
                "--args",
                args_json,
                "--json",
            ],
            env={},
            stdout=stdout,
            stderr=stderr,
        )
        self.assertEqual(code, 0, msg=stderr.getvalue())
        report = json.loads(stdout.getvalue())
        self.assertTrue(report["ok"])
        self.assertEqual(
            [step["name"] for step in report["steps"]],
            ["initialize", "tools/list", "tools/call:check_effectiveness"],
        )

    def test_mock_explicit_subscribe_changes_allowed_only_via_tool_flag(self) -> None:
        with MockMcpServer() as server:
            # --all against live loopback mock server must never call subscribe_changes
            report_all = run_mcp_test(
                api_key="dos_sk_test_only_123456",
                endpoint=server.endpoint,
                run_all=True,
                mock=False,
            )
            self.assertTrue(report_all["ok"])
            called_names = [name for name, _ in server.called_tools]
            self.assertEqual(
                called_names,
                [
                    "search_laws",
                    "verify_citation",
                    "check_effectiveness",
                    "assess_regulatory_impact",
                    "search_precedents",
                    "search_templates",
                ],
            )
            self.assertNotIn("subscribe_changes", called_names)

            # Explicit --tool subscribe_changes invokes subscribe_changes
            report_sub = run_mcp_test(
                api_key="dos_sk_test_only_123456",
                endpoint=server.endpoint,
                tool="subscribe_changes",
                tool_args={"domains": ["tax"]},
                mock=False,
            )
            self.assertTrue(report_sub["ok"])
            self.assertEqual(server.called_tools[-1], ("subscribe_changes", {"domains": ["tax"]}))

    def test_invalid_args_json_and_non_object(self) -> None:
        for bad_args in ("{not valid json", '["list", "not", "object"]', "42"):
            stdout = io.StringIO()
            stderr = io.StringIO()
            code = run_cli(
                ["mcp-test", "--mock", "--tool", "search_laws", "--args", bad_args, "--json"],
                env={},
                stdout=stdout,
                stderr=stderr,
            )
            self.assertEqual(code, 1)
            self.assertIn("--args", stderr.getvalue())
            self.assertEqual(stdout.getvalue(), "")

    def test_validation_errors_live_mode(self) -> None:
        # Missing API key in live mode
        stdout = io.StringIO()
        stderr = io.StringIO()
        code = run_cli(["mcp-test"], env={}, stdout=stdout, stderr=stderr)
        self.assertEqual(code, 1)
        self.assertIn("DOS_API_KEY", stderr.getvalue())

        # Disallowed non-HTTPS, non-loopback endpoint
        stdout = io.StringIO()
        stderr = io.StringIO()
        code = run_cli(
            ["mcp-test", "--endpoint", "http://example.com/mcp/law"],
            env={"DOS_API_KEY": "dos_sk_live_test_123456"},
            stdout=stdout,
            stderr=stderr,
        )
        self.assertEqual(code, 1)
        self.assertIn("--endpoint", stderr.getvalue())

        # Invalid timeout
        stdout = io.StringIO()
        stderr = io.StringIO()
        code = run_cli(
            ["mcp-test", "--mock", "--timeout-ms", "0"],
            env={},
            stdout=stdout,
            stderr=stderr,
        )
        self.assertEqual(code, 1)
        self.assertIn("--timeout-ms", stderr.getvalue())

    def test_unknown_tool_returns_exit_code_1(self) -> None:
        stdout = io.StringIO()
        stderr = io.StringIO()
        code = run_cli(
            ["mcp-test", "--mock", "--tool", "nonexistent_tool", "--json"],
            env={},
            stdout=stdout,
            stderr=stderr,
        )
        self.assertEqual(code, 1)
        report = json.loads(stdout.getvalue())
        self.assertFalse(report["ok"])
        call_step = report["steps"][-1]
        self.assertEqual(call_step["name"], "tools/call:nonexistent_tool")
        self.assertFalse(call_step["ok"])
        self.assertIn("Unknown tool", call_step["error"])

    def test_missing_canonical_tool_fails_tools_list(self) -> None:
        partial_tools = [
            {"name": name, "description": "desc", "inputSchema": {"type": "object"}}
            for name in EXPECTED_MCP_TOOL_NAMES
            if name != "check_invoice_vendor_risk"
        ]

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            req = json.loads((body or b"{}").decode("utf-8"))
            rpc_method = req.get("method")
            req_id = req.get("id")
            if rpc_method == "notifications/initialized":
                return HttpResponse(status=202, headers={}, body=b"")
            if rpc_method == "initialize":
                return _make_jsonrpc_response(
                    req_id,
                    {
                        "protocolVersion": MCP_PROTOCOL_VERSION,
                        "serverInfo": {"name": "partial-mcp", "version": "1.0.0"},
                    },
                )
            if rpc_method == "tools/list":
                return _make_jsonrpc_response(req_id, {"tools": partial_tools})
            if rpc_method == "tools/call":
                return _make_jsonrpc_response(
                    req_id,
                    {"content": [{"type": "text", "text": "{}"}], "isError": False},
                )
            return _make_jsonrpc_response(
                req_id, error={"code": -32601, "message": "Method not found"}
            )

        stdout = io.StringIO()
        stderr = io.StringIO()
        code = run_cli(
            ["mcp-test", "--endpoint", "https://api.dos.ai/mcp/law", "--json"],
            env={"DOS_API_KEY": "dos_sk_live_partial_999999"},
            stdout=stdout,
            stderr=stderr,
            transport=transport,
        )
        self.assertEqual(code, 1)
        report = json.loads(stdout.getvalue())
        self.assertFalse(report["ok"])
        self.assertEqual(report["mode"], "live")
        self.assertEqual(report["tool_count"], 25)
        self.assertEqual(report["expected_tool_count"], 26)
        self.assertEqual(report["missing_tools"], ["check_invoice_vendor_risk"])
        self.assertFalse(report["steps"][1]["ok"])
        self.assertEqual(report["steps"][1]["name"], "tools/list")
        self.assertIn("check_invoice_vendor_risk", report["steps"][1]["error"])

    def test_secret_redaction_on_server_errors_and_is_error_tool_result(self) -> None:
        secret_key = "dos_sk_ultra_secret_token_987654321"

        # Case 1: HTTP 500 during initialize echoing Bearer + raw secret
        def failing_init_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return HttpResponse(
                status=500,
                headers={"content-type": "text/plain"},
                body=f"Auth failure for Bearer {secret_key} ({secret_key})".encode("utf-8"),
            )

        stdout = io.StringIO()
        stderr = io.StringIO()
        code = run_cli(
            ["mcp-test", "--endpoint", "https://api.dos.ai/mcp/law", "--json"],
            env={"DOS_API_KEY": secret_key},
            stdout=stdout,
            stderr=stderr,
            transport=failing_init_transport,
        )
        self.assertEqual(code, 1)
        raw_out = stdout.getvalue()
        raw_err = stderr.getvalue()
        self.assertNotIn(secret_key, raw_out)
        self.assertNotIn(secret_key, raw_err)
        report = json.loads(raw_out)
        self.assertFalse(report["ok"])
        self.assertEqual(len(report["steps"]), 1)
        self.assertEqual(report["steps"][0]["name"], "initialize")
        self.assertIn("[REDACTED]", report["steps"][0]["error"])

        # Case 2: tools/call returns isError=True containing leaked secret
        def is_error_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            req = json.loads((body or b"{}").decode("utf-8"))
            rpc_method = req.get("method")
            req_id = req.get("id")
            if rpc_method == "notifications/initialized":
                return HttpResponse(status=202, headers={}, body=b"")
            if rpc_method == "initialize":
                return _make_jsonrpc_response(
                    req_id,
                    {
                        "protocolVersion": MCP_PROTOCOL_VERSION,
                        "serverInfo": {"name": "test-mcp", "version": "1.0.0"},
                    },
                )
            if rpc_method == "tools/list":
                return _make_jsonrpc_response(
                    req_id,
                    {
                        "tools": [
                            {"name": name, "description": "d", "inputSchema": {}}
                            for name in EXPECTED_MCP_TOOL_NAMES
                        ]
                    },
                )
            if rpc_method == "tools/call":
                return _make_jsonrpc_response(
                    req_id,
                    {
                        "isError": True,
                        "content": [
                            {
                                "type": "text",
                                "text": f"Upstream rejected Bearer {secret_key} / {secret_key}",
                            }
                        ],
                    },
                )
            return _make_jsonrpc_response(req_id, {})

        stdout2 = io.StringIO()
        stderr2 = io.StringIO()
        code2 = run_cli(
            ["mcp-test", "--endpoint", "https://api.dos.ai/mcp/law", "--json"],
            env={"DOS_API_KEY": secret_key},
            stdout=stdout2,
            stderr=stderr2,
            transport=is_error_transport,
        )
        self.assertEqual(code2, 1)
        raw_out2 = stdout2.getvalue()
        self.assertNotIn(secret_key, raw_out2)
        self.assertNotIn(secret_key, stderr2.getvalue())
        report2 = json.loads(raw_out2)
        self.assertFalse(report2["ok"])
        self.assertFalse(report2["steps"][2]["ok"])
        self.assertIn("[REDACTED]", report2["steps"][2]["error"])

    def test_subprocess_cli_module_invocation(self) -> None:
        src_dir = str(Path(__file__).resolve().parents[1] / "src")
        env = dict(os.environ)
        env["PYTHONPATH"] = src_dir
        env.pop("DOS_API_KEY", None)

        proc = subprocess.run(
            [
                sys.executable,
                "-m",
                "dos_law.cli",
                "mcp-test",
                "--mock",
                "--all",
                "--json",
            ],
            env=env,
            capture_output=True,
            text=True,
            check=False,
            timeout=30,
        )
        self.assertEqual(proc.returncode, 0, msg=proc.stderr)
        report = json.loads(proc.stdout)
        self.assertTrue(report["ok"])
        self.assertEqual(report["tool_count"], 26)
        self.assertEqual(len(report["steps"]), 8)


if __name__ == "__main__":
    unittest.main()
