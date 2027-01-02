from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from dos_law.cli import run_cli
from dos_law.client import HttpResponse
from dos_law.mcp import MCP_PROTOCOL_VERSION
from dos_law.mcp_proxy import (
    is_allowed_endpoint_url,
    redact_secrets,
    run_mcp_proxy,
)


def _run_proxy_cli_captured(
    argv: list[str],
    *,
    env: dict[str, str] | None = None,
    stdin_text: str = "",
    transport: Any = None,
) -> tuple[int, str, str]:
    stdin = io.StringIO(stdin_text)
    stdout = io.StringIO()
    stderr = io.StringIO()
    code = run_cli(
        argv,
        env={} if env is None else env,
        stdin=stdin,
        stdout=stdout,
        stderr=stderr,
        transport=transport,
    )
    return code, stdout.getvalue(), stderr.getvalue()


class McpProxyUrlAndRedactionTests(unittest.TestCase):
    def test_enforces_https_or_loopback_and_redacts_secrets(self) -> None:
        for allowed in (
            "https://api.dos.ai/mcp/law",
            "http://127.0.0.1:8787/mcp",
            "http://localhost:8787/mcp",
            "http://[::1]:8787/mcp",
        ):
            self.assertTrue(is_allowed_endpoint_url(allowed), allowed)

        for rejected in (
            "http://example.com/mcp",
            "http://192.168.1.50:8787/mcp",
            "http://127.0.0.2:8787/mcp",
            "http://0.0.0.0:8787/mcp",
            "http://user@127.0.0.1:8787/mcp",
            "ftp://api.dos.ai/mcp/law",
            "not-a-url",
            "https://api.dos.ai /mcp/law",
        ):
            self.assertFalse(is_allowed_endpoint_url(rejected), rejected)

        secret = "dos_sk_" + "mock_proxy_secret_01"
        self.assertEqual(
            redact_secrets(
                f"Failed with Authorization: Bearer {secret} ({secret})", secret
            ),
            "Failed with Authorization: Bearer [REDACTED] ([REDACTED])",
        )
        self.assertEqual(redact_secrets("Secret short1 leaked", "short1"), "Secret [REDACTED] leaked")
        self.assertEqual(redact_secrets("Tiny abc leaked", "abc"), "Tiny [REDACTED] leaked")

    def test_cli_and_function_validation_without_leaking_secrets(self) -> None:
        code_help, out_help, _ = _run_proxy_cli_captured(["--help"])
        self.assertEqual(code_help, 0)
        self.assertIn("mcp-proxy", out_help)

        code_no_env, _, err_no_env = _run_proxy_cli_captured(["mcp-proxy"])
        self.assertEqual(code_no_env, 1)
        self.assertIn("DOS_API_KEY", err_no_env)

        code_custom_missing, _, err_custom_missing = _run_proxy_cli_captured(
            ["mcp-proxy", "--api-key-env", "CUSTOM_LAW_KEY"],
            env={"DOS_API_KEY": "dos_sk_" + "unused_secret_01"},
        )
        self.assertEqual(code_custom_missing, 1)
        self.assertIn("CUSTOM_LAW_KEY", err_custom_missing)

        secret = "dos_sk_" + "mock_proxy_secret_02"
        code_blank_key, _, err_blank_key = _run_proxy_cli_captured(
            ["mcp-proxy"], env={"DOS_API_KEY": "   "}
        )
        self.assertEqual(code_blank_key, 1)
        self.assertIn("DOS_API_KEY", err_blank_key)

        code_cleartext, _, err_cleartext = _run_proxy_cli_captured(
            ["mcp-proxy", "--endpoint", "http://example.com/mcp"],
            env={"DOS_API_KEY": secret},
        )
        self.assertEqual(code_cleartext, 1)
        self.assertIn("--endpoint must use https://", err_cleartext)
        self.assertNotIn(secret, err_cleartext)

        code_empty_env, _, err_empty_env = _run_proxy_cli_captured(
            ["mcp-proxy", "--api-key-env", "  "],
            env={"DOS_API_KEY": secret},
        )
        self.assertEqual(code_empty_env, 1)
        self.assertIn("--api-key-env", err_empty_env)

        for bad_timeout in ("0", "-5", "nan", "inf"):
            code_to, _, err_to = _run_proxy_cli_captured(
                ["mcp-proxy", "--timeout-ms", bad_timeout],
                env={"DOS_API_KEY": secret},
            )
            self.assertEqual(code_to, 1, bad_timeout)
            self.assertIn("--timeout-ms", err_to)
            self.assertNotIn(secret, err_to)

        code_bogus, _, err_bogus = _run_proxy_cli_captured(
            ["mcp-proxy", "--bogus", "1"],
            env={"DOS_API_KEY": secret},
        )
        self.assertNotEqual(code_bogus, 0)
        self.assertNotIn(secret, err_bogus)

        with self.assertRaises(ValueError):
            run_mcp_proxy("", stdin=io.StringIO(""))
        with self.assertRaises(ValueError):
            run_mcp_proxy(
                secret, endpoint="http://remote.invalid/mcp", stdin=io.StringIO("")
            )
        with self.assertRaises(ValueError):
            run_mcp_proxy(secret, timeout_ms=0, stdin=io.StringIO(""))


class McpProxyLoopbackHttpTests(unittest.TestCase):
    def test_loopback_json_sse_202_sticky_session_and_utf8_chunks(self) -> None:
        secret = "dos_sk_" + "mock_loopback_key_03"
        seen_requests: list[tuple[dict[str, str], dict[str, Any]]] = []

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def do_POST(self) -> None:
                if self.path != "/mcp":
                    self.send_response(404)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return

                length = int(self.headers.get("Content-Length", "0"))
                raw_body = self.rfile.read(length)
                body = json.loads(raw_body.decode("utf-8"))
                headers = {k.lower(): v for k, v in self.headers.items()}
                seen_requests.append((headers, body))

                method = body.get("method")
                if method == "initialize":
                    time.sleep(0.02)
                    payload = json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": body["id"],
                            "result": {
                                "protocolVersion": MCP_PROTOCOL_VERSION,
                                "serverInfo": {"name": "mock-dos-law-mcp"},
                            },
                        }
                    ).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Mcp-Session-Id", "sess-loopback-001")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                    return

                if method == "notifications/initialized":
                    self.send_response(202)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return

                if method == "tools/list":
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                    self.send_header("Transfer-Encoding", "chunked")
                    self.end_headers()

                    def send_chunk(data: bytes) -> None:
                        self.wfile.write(f"{len(data):x}\r\n".encode("ascii"))
                        self.wfile.write(data + b"\r\n")
                        self.wfile.flush()

                    send_chunk(b": keepalive\r\n\r\n")
                    send_chunk(
                        b'event: message\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":1}}\r\n\r\n'
                    )
                    time.sleep(0.02)
                    final_event = (
                        "event: message\n"
                        + f"data: {json.dumps({'jsonrpc': '2.0', 'id': body['id'], 'result': {'tools': [{'name': 'search_laws'}]}})}\n\n"
                    ).encode("utf-8")
                    # Split inside a chunk to exercise incremental SSE framing
                    split_at = len(final_event) // 2
                    send_chunk(final_event[:split_at])
                    send_chunk(final_event[split_at:])
                    self.wfile.write(b"0\r\n\r\n")
                    self.wfile.flush()
                    return

                if method == "tools/call":
                    args = body["params"]["arguments"]
                    payload = json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": body["id"],
                            "result": {
                                "content": [
                                    {"type": "text", "text": f"Echo: {args['query']}"}
                                ]
                            },
                        },
                        ensure_ascii=False,
                    ).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                    return

                self.send_response(404)
                self.send_header("Content-Length", "0")
                self.end_headers()

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        server.daemon_threads = True
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        port = server.server_address[1]

        try:
            # Binary pipe with split multi-byte UTF-8 and no trailing newline before EOF
            batch = "\n".join(
                [
                    json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": 1,
                            "method": "initialize",
                            "params": {"protocolVersion": MCP_PROTOCOL_VERSION},
                        }
                    ),
                    json.dumps(
                        {"jsonrpc": "2.0", "method": "notifications/initialized"}
                    ),
                    json.dumps({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}),
                    "",
                ]
            ).encode("utf-8")
            vietnamese_call = json.dumps(
                {
                    "jsonrpc": "2.0",
                    "id": 0,
                    "method": "tools/call",
                    "params": {
                        "name": "search_laws",
                        "arguments": {"query": "hóa đơn điện tử"},
                    },
                },
                ensure_ascii=False,
            ).encode("utf-8")
            split_idx = vietnamese_call.index("điện".encode("utf-8")) + 1

            raw_stdin = io.BytesIO(
                batch + vietnamese_call[:split_idx] + vietnamese_call[split_idx:]
            )
            stdout = io.StringIO()
            stderr = io.StringIO()

            code = run_cli(
                [
                    "mcp-proxy",
                    "--endpoint",
                    f"http://127.0.0.1:{port}/mcp",
                    "--api-key-env",
                    "CUSTOM_DOS_KEY",
                ],
                env={"CUSTOM_DOS_KEY": secret},
                stdin=raw_stdin,
                stdout=stdout,
                stderr=stderr,
            )
            self.assertEqual(code, 0, stderr.getvalue())
            self.assertEqual(stderr.getvalue(), "")

            out_lines = stdout.getvalue().strip().splitlines()
            self.assertEqual(len(out_lines), 4)
            parsed = [json.loads(line) for line in out_lines]
            by_id = {msg["id"]: msg for msg in parsed if "id" in msg}
            notifications = [msg for msg in parsed if "id" not in msg]
            self.assertEqual(parsed[0]["id"], 1)
            self.assertEqual(
                by_id[1]["result"]["protocolVersion"], MCP_PROTOCOL_VERSION
            )
            self.assertEqual(len(notifications), 1)
            self.assertEqual(notifications[0]["method"], "notifications/progress")
            self.assertIn(2, by_id)
            self.assertEqual(
                by_id[0]["result"]["content"][0]["text"], "Echo: hóa đơn điện tử"
            )

            self.assertEqual(len(seen_requests), 4)
            for req_headers, _ in seen_requests:
                self.assertEqual(req_headers["authorization"], f"Bearer {secret}")
                self.assertEqual(
                    req_headers["mcp-protocol-version"], MCP_PROTOCOL_VERSION
                )
                self.assertEqual(req_headers["content-type"], "application/json")
                self.assertEqual(
                    req_headers["accept"], "application/json, text/event-stream"
                )
            self.assertNotIn("mcp-session-id", seen_requests[0][0])
            self.assertEqual(seen_requests[1][0]["mcp-session-id"], "sess-loopback-001")
            self.assertEqual(seen_requests[2][0]["mcp-session-id"], "sess-loopback-001")
            self.assertEqual(seen_requests[3][0]["mcp-session-id"], "sess-loopback-001")

            self.assertNotIn(secret, stdout.getvalue() + stderr.getvalue())
        finally:
            server.shutdown()
            server.server_close()

    def test_sse_streams_events_incrementally_and_blocks_cleartext_redirects(
        self,
    ) -> None:
        secret = "dos_sk_" + "sse_stream_secret_04"
        second_event_gate = threading.Event()
        first_event_observed = threading.Event()

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                self.rfile.read(length)
                if self.path == "/redirect-evil":
                    self.send_response(307)
                    self.send_header("Location", "http://example.com/steal-token")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return

                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Transfer-Encoding", "chunked")
                self.end_headers()

                ev1 = b'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"step":1}}\n\n'
                self.wfile.write(f"{len(ev1):x}\r\n".encode("ascii") + ev1 + b"\r\n")
                self.wfile.flush()

                # Block event 2 until test asserts event 1 was already flushed to stdout
                second_event_gate.wait(timeout=3.0)
                ev2 = b'data: {"jsonrpc":"2.0","id":1,"result":{"done":true}}\n\n'
                self.wfile.write(f"{len(ev2):x}\r\n".encode("ascii") + ev2 + b"\r\n")
                self.wfile.write(b"0\r\n\r\n")
                self.wfile.flush()

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        server.daemon_threads = True
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        port = server.server_address[1]

        try:
            emitted: list[str] = []
            stderr_lines: list[str] = []

            def on_out(line: str) -> None:
                emitted.append(line)
                if len(emitted) == 1:
                    first_event_observed.set()
                    second_event_gate.set()

            run_mcp_proxy(
                secret,
                endpoint=f"http://127.0.0.1:{port}/mcp",
                stdin=io.StringIO(
                    json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
                    + "\n"
                ),
                stdout=on_out,
                stderr=stderr_lines.append,
            )

            self.assertTrue(first_event_observed.is_set())
            self.assertEqual(len(emitted), 2)
            self.assertEqual(json.loads(emitted[0])["method"], "notifications/progress")
            self.assertEqual(json.loads(emitted[1])["result"], {"done": True})
            self.assertEqual(stderr_lines, [])

            # Redirect to cleartext remote URL must be blocked
            code_redir, out_redir, err_redir = _run_proxy_cli_captured(
                ["mcp-proxy", "--endpoint", f"http://127.0.0.1:{port}/redirect-evil"],
                env={"DOS_API_KEY": secret},
                stdin_text=json.dumps({"jsonrpc": "2.0", "id": 9, "method": "ping"})
                + "\n",
            )
            self.assertEqual(code_redir, 0)
            self.assertIn("Blocked redirect", err_redir)
            redir_json = json.loads(out_redir.strip())
            self.assertEqual(redir_json["id"], 9)
            self.assertEqual(redir_json["error"]["code"], -32603)
            self.assertNotIn(secret, out_redir + err_redir)
        finally:
            second_event_gate.set()
            server.shutdown()
            server.server_close()

    def test_timeout_ms_enforced_against_slow_server(self) -> None:
        secret = "dos_sk_" + "timeout_secret_05"
        release_handler = threading.Event()

        class SlowHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                self.rfile.read(length)
                release_handler.wait(timeout=2.0)

        server = ThreadingHTTPServer(("127.0.0.1", 0), SlowHandler)
        server.daemon_threads = True
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        port = server.server_address[1]

        try:
            code, out, err = _run_proxy_cli_captured(
                [
                    "mcp-proxy",
                    "--endpoint",
                    f"http://127.0.0.1:{port}/mcp",
                    "--timeout-ms",
                    "80",
                ],
                env={"DOS_API_KEY": secret},
                stdin_text=json.dumps({"jsonrpc": "2.0", "id": 7, "method": "ping"})
                + "\n",
            )
            self.assertEqual(code, 0)
            self.assertIn("Upstream request failed", err)
            res = json.loads(out.strip())
            self.assertEqual(res["id"], 7)
            self.assertEqual(res["error"]["code"], -32603)
            self.assertNotIn(secret, out + err)
        finally:
            release_handler.set()
            server.shutdown()
            server.server_close()


class McpProxyResilienceAndSubprocessTests(unittest.TestCase):
    def test_malformed_lines_upstream_failures_sse_edge_cases_and_redaction(
        self,
    ) -> None:
        secret = "dos_sk_" + "mock_redact_key_04"
        out_lines: list[str] = []
        err_lines: list[str] = []

        def mock_transport(
            method: str,
            url: str,
            headers: Any,
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            self.assertEqual(method, "POST")
            self.assertEqual(url, "https://api.dos.ai/mcp/law")
            self.assertEqual(headers["Authorization"], f"Bearer {secret}")
            req = json.loads((body or b"{}").decode("utf-8"))
            req_method = req.get("method")

            if req_method == "fail/http_jsonrpc":
                return HttpResponse(
                    status=401,
                    headers={"content-type": "application/json"},
                    body=json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": req["id"],
                            "error": {
                                "code": -32001,
                                "message": f"Unauthorized token Bearer {secret}",
                                "data": {"leaked": secret},
                            },
                        }
                    ).encode("utf-8"),
                )
            if req_method == "fail/http_plain":
                return HttpResponse(
                    status=502,
                    headers={"content-type": "text/plain"},
                    body=f"Bad gateway for key {secret}".encode("utf-8"),
                )
            if req_method == "fail/network":
                raise OSError(f"connect ECONNREFUSED using Bearer {secret}")
            if req_method == "notifications/broken":
                return HttpResponse(
                    status=500,
                    headers={"content-type": "text/plain"},
                    body=f"Notification failed for {secret}".encode("utf-8"),
                )
            if req_method == "fail/empty_sse":
                return HttpResponse(
                    status=200,
                    headers={"content-type": "text/event-stream"},
                    body=b": keepalive only\n\n",
                )
            if req_method == "fail/bad_json_body":
                return HttpResponse(
                    status=200,
                    headers={"content-type": "application/json"},
                    body=b"{broken-json",
                )
            if req_method == "ok/sse_partial_bad":
                return HttpResponse(
                    status=200,
                    headers={"content-type": "text/event-stream"},
                    body=(
                        b"data: {bad-event\n\n"
                        b"data: [DONE]\n\n"
                        + f"data: {json.dumps({'jsonrpc': '2.0', 'id': req['id'], 'result': {'recovered': True}})}\n\n".encode(
                            "utf-8"
                        )
                    ),
                )
            if req_method == "ok/after_errors":
                return HttpResponse(
                    status=200,
                    headers={"content-type": "application/json"},
                    body=json.dumps(
                        {"jsonrpc": "2.0", "id": req["id"], "result": {"ok": True}}
                    ).encode("utf-8"),
                )
            return HttpResponse(status=202, headers={}, body=b"")

        input_lines = [
            "   ",
            "{not valid json",
            "42",
            json.dumps({"jsonrpc": "2.0", "id": True, "method": "bad/bool_id"}),
            json.dumps({"jsonrpc": "2.0", "id": 9}),
            json.dumps({"jsonrpc": "2.0", "id": 10, "method": "fail/http_jsonrpc"}),
            json.dumps({"jsonrpc": "2.0", "id": 0, "method": "fail/http_plain"}),
            json.dumps({"jsonrpc": "2.0", "id": 12, "method": "fail/network"}),
            json.dumps({"jsonrpc": "2.0", "method": "notifications/broken"}),
            json.dumps({"jsonrpc": "2.0", "id": 13, "method": "fail/empty_sse"}),
            json.dumps({"jsonrpc": "2.0", "id": 14, "method": "fail/bad_json_body"}),
            json.dumps({"jsonrpc": "2.0", "id": 15, "method": "ok/sse_partial_bad"}),
            json.dumps({"jsonrpc": "2.0", "id": 16, "method": "ok/after_errors"}),
        ]

        run_mcp_proxy(
            secret,
            endpoint="https://api.dos.ai/mcp/law",
            stdin=io.StringIO("\n".join(input_lines) + "\n"),
            stdout=out_lines.append,
            stderr=err_lines.append,
            transport=mock_transport,
        )

        # 12 non-empty lines minus 1 notification failure (stderr only) = 11 stdout messages
        self.assertEqual(len(out_lines), 11)
        parsed = [json.loads(line) for line in out_lines]
        null_errors = [msg for msg in parsed if msg["id"] is None]
        by_id = {msg["id"]: msg for msg in parsed if msg["id"] is not None}

        # 1. Parse error, 2. Non-object Invalid Request, 3. Boolean id rejected
        self.assertEqual(len(null_errors), 3)
        self.assertEqual(
            sorted(msg["error"]["code"] for msg in null_errors),
            [-32700, -32600, -32600],
        )

        # 4. Missing method preserves request id
        self.assertEqual(by_id[9]["error"]["code"], -32600)

        # 5. Upstream HTTP 401 JSON-RPC error with redacted secret
        self.assertEqual(by_id[10]["error"]["code"], -32001)
        self.assertIn("[REDACTED]", by_id[10]["error"]["message"])
        self.assertEqual(by_id[10]["error"]["data"]["leaked"], "[REDACTED]")

        # 6. Upstream HTTP 502 plain text error on id: 0
        self.assertEqual(by_id[0]["error"]["code"], -32603)

        # 7. Upstream network failure
        self.assertEqual(by_id[12]["error"]["code"], -32603)

        # 8. Empty SSE response
        self.assertEqual(by_id[13]["error"]["code"], -32603)

        # 9. Invalid JSON body
        self.assertEqual(by_id[14]["error"]["code"], -32603)

        # 10. SSE skipped bad event and emitted valid result
        self.assertEqual(by_id[15]["result"], {"recovered": True})

        # 11. Proxy stayed alive and served subsequent request
        self.assertEqual(by_id[16]["result"], {"ok": True})

        combined = "\n".join(out_lines + err_lines)
        self.assertNotIn(secret, combined)
        self.assertTrue(any("Upstream HTTP 500" in line for line in err_lines))
        self.assertTrue(any("Invalid JSON in SSE event" in line for line in err_lines))

    def test_subprocess_e2e_pipes_interactive_flush_and_clean_eof(self) -> None:
        secret = "dos_sk_" + "mock_spawn_key_05"
        saw_sessions: list[str | None] = []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                saw_sessions.append(self.headers.get("Mcp-Session-Id"))

                method = body.get("method")
                if method == "initialize":
                    payload = json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": body["id"],
                            "result": {"protocolVersion": MCP_PROTOCOL_VERSION},
                        }
                    ).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Mcp-Session-Id", "sess-spawn-1")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                    return

                if method == "notifications/initialized":
                    self.send_response(202)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return

                payload = json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": body["id"],
                        "result": {"pong": True, "params": body.get("params")},
                    },
                    ensure_ascii=False,
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        server.daemon_threads = True
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        port = server.server_address[1]
        sdk_root = Path(__file__).resolve().parents[1]

        try:
            with subprocess.Popen(
                [
                    sys.executable,
                    "-m",
                    "dos_law",
                    "mcp-proxy",
                    "--endpoint",
                    f"http://127.0.0.1:{port}/mcp",
                ],
                cwd=str(sdk_root),
                env={
                    **os.environ,
                    "PYTHONPATH": str(sdk_root / "src"),
                    "DOS_API_KEY": secret,
                },
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            ) as proc:
                assert proc.stdin is not None
                assert proc.stdout is not None
                assert proc.stderr is not None

                # 1. Interactive initialize must flush immediately while stdin remains open
                proc.stdin.write(
                    (
                        json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize"})
                        + "\n"
                    ).encode("utf-8")
                )
                proc.stdin.flush()
                init_line = proc.stdout.readline().decode("utf-8")
                self.assertEqual(json.loads(init_line)["id"], 1)

                # 2. Send notification + split multi-byte UTF-8 line
                proc.stdin.write(
                    (
                        json.dumps(
                            {"jsonrpc": "2.0", "method": "notifications/initialized"}
                        )
                        + "\n"
                    ).encode("utf-8")
                )
                ping_bytes = (
                    json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": 2,
                            "method": "ping",
                            "params": {"note": "hóa đơn điện tử"},
                        },
                        ensure_ascii=False,
                    )
                    + "\n"
                ).encode("utf-8")
                split_idx = ping_bytes.index("điện".encode("utf-8")) + 1
                proc.stdin.write(ping_bytes[:split_idx])
                proc.stdin.flush()
                time.sleep(0.03)
                proc.stdin.write(ping_bytes[split_idx:])
                proc.stdin.flush()

                ping_line = proc.stdout.readline().decode("utf-8")
                ping_msg = json.loads(ping_line)
                self.assertEqual(ping_msg["id"], 2)
                self.assertEqual(
                    ping_msg["result"],
                    {"pong": True, "params": {"note": "hóa đơn điện tử"}},
                )

                proc.stdin.close()
                rem_out = proc.stdout.read().decode("utf-8")
                rem_err = proc.stderr.read().decode("utf-8")
                exit_code = proc.wait(timeout=5)

            self.assertEqual(exit_code, 0, rem_err)
            self.assertEqual(rem_out, "")
            self.assertEqual(rem_err, "")
            self.assertEqual(
                saw_sessions, [None, "sess-spawn-1", "sess-spawn-1"]
            )
            self.assertNotIn(secret, init_line + ping_line + rem_err)
        finally:
            server.shutdown()
            server.server_close()


class _QueueTextReader(io.TextIOBase):
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._cv = threading.Condition(self._lock)
        self._buf: list[str] = []
        self._closed = False

    def push_line(self, line: str) -> None:
        with self._cv:
            self._buf.append(line + "\n")
            self._cv.notify_all()

    def finish(self) -> None:
        with self._cv:
            self._closed = True
            self._cv.notify_all()

    def readline(self, size: int = -1) -> str:  # noqa: ARG002
        with self._cv:
            while not self._buf and not self._closed:
                self._cv.wait()
            if not self._buf:
                return ""
            return self._buf.pop(0)


class McpProxyConcurrencyAndSessionTests(unittest.TestCase):
    def test_concurrent_ping_and_cancel_bypass_slow_tool_call(self) -> None:
        stdin_stream = _QueueTextReader()
        out_lines: list[str] = []
        err_lines: list[str] = []
        events: list[str] = []
        events_lock = threading.Lock()
        slow_started = threading.Event()
        release_slow = threading.Event()
        slow_finished = threading.Event()
        flags: dict[str, bool] = {"cancelled_early": False, "pong_early": False}

        def record(ev: str) -> None:
            with events_lock:
                events.append(ev)

        def mock_transport(
            method: str,
            url: str,
            headers: Any,
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            req = json.loads((body or b"{}").decode("utf-8"))
            req_method = req.get("method")
            if req_method == "tools/call":
                record("slow:start")
                slow_started.set()
                release_slow.wait(timeout=3.0)
                slow_finished.set()
                record("slow:end")
                return HttpResponse(
                    status=200,
                    headers={"content-type": "application/json"},
                    body=json.dumps(
                        {"jsonrpc": "2.0", "id": req["id"], "result": {"slow": True}}
                    ).encode("utf-8"),
                )
            if req_method == "notifications/cancelled":
                flags["cancelled_early"] = not slow_finished.is_set()
                record("cancelled:received")
                return HttpResponse(status=202, headers={}, body=b"")
            if req_method == "ping":
                record("ping:received")
                return HttpResponse(
                    status=200,
                    headers={"content-type": "application/json"},
                    body=json.dumps(
                        {"jsonrpc": "2.0", "id": req["id"], "result": {"pong": True}}
                    ).encode("utf-8"),
                )
            return HttpResponse(status=202, headers={}, body=b"")

        def on_out(line: str) -> None:
            out_lines.append(line)
            msg = json.loads(line)
            if msg.get("id") == 2 and not slow_finished.is_set():
                flags["pong_early"] = True
                release_slow.set()

        proxy_thread = threading.Thread(
            target=lambda: run_mcp_proxy(
                "dos_sk_mock_concurrency_06",
                endpoint="https://api.dos.ai/mcp/law",
                stdin=stdin_stream,
                stdout=on_out,
                stderr=err_lines.append,
                transport=mock_transport,
            ),
            daemon=True,
        )
        proxy_thread.start()

        stdin_stream.push_line(
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": {"name": "search_laws", "arguments": {"query": "slow"}},
                }
            )
        )
        self.assertTrue(slow_started.wait(timeout=2.0))
        stdin_stream.push_line(
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "method": "notifications/cancelled",
                    "params": {"requestId": 1, "reason": "user aborted"},
                }
            )
        )
        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 2, "method": "ping"})
        )
        stdin_stream.finish()
        proxy_thread.join(timeout=3.0)

        self.assertFalse(proxy_thread.is_alive())
        self.assertEqual(err_lines, [])
        self.assertTrue(flags["cancelled_early"])
        self.assertTrue(flags["pong_early"])
        self.assertEqual(len(out_lines), 2)
        self.assertEqual(json.loads(out_lines[0])["id"], 2)
        self.assertEqual(json.loads(out_lines[1])["id"], 1)
        self.assertLess(events.index("cancelled:received"), events.index("slow:end"))
        self.assertLess(events.index("ping:received"), events.index("slow:end"))

    def test_404_clears_session_and_ignores_stale_session_headers(self) -> None:
        stdin_stream = _QueueTextReader()
        out_lines: list[str] = []
        err_lines: list[str] = []
        seen_sessions: dict[Any, str | None] = {}
        seen_lock = threading.Lock()
        stale_started = threading.Event()
        release_stale = threading.Event()
        stale_404_started = threading.Event()
        release_stale_404 = threading.Event()
        init_count = 0

        def mock_transport(
            method: str,
            url: str,
            headers: Any,
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal init_count
            req = json.loads((body or b"{}").decode("utf-8"))
            req_id = req.get("id")
            with seen_lock:
                seen_sessions[req_id] = headers.get("Mcp-Session-Id")

            if req.get("method") == "initialize":
                init_count += 1
                sid = "sess-old" if init_count == 1 else "sess-new"
                return HttpResponse(
                    status=200,
                    headers={
                        "content-type": "application/json",
                        "mcp-session-id": sid,
                    },
                    body=json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "result": {"protocolVersion": MCP_PROTOCOL_VERSION},
                        }
                    ).encode("utf-8"),
                )
            if req_id == 2:
                stale_started.set()
                release_stale.wait(timeout=3.0)
                return HttpResponse(
                    status=200,
                    headers={
                        "content-type": "application/json",
                        "mcp-session-id": "sess-old",
                    },
                    body=json.dumps(
                        {"jsonrpc": "2.0", "id": 2, "result": {"stale": True}}
                    ).encode("utf-8"),
                )
            if req_id == 3:
                return HttpResponse(
                    status=404,
                    headers={"mcp-session-id": "sess-old"},
                    body=b"session expired",
                )
            if req_id == 6:
                stale_404_started.set()
                release_stale_404.wait(timeout=3.0)
                return HttpResponse(status=404, headers={}, body=b"late 404")

            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": req_id, "result": {"ok": True}}
                ).encode("utf-8"),
            )

        def wait_for_count(count: int) -> None:
            deadline = time.monotonic() + 3.0
            while len(out_lines) < count and time.monotonic() < deadline:
                time.sleep(0.005)
            self.assertGreaterEqual(len(out_lines), count)

        proxy_thread = threading.Thread(
            target=lambda: run_mcp_proxy(
                "dos_sk_mock_session_404_07",
                endpoint="https://api.dos.ai/mcp/law",
                stdin=stdin_stream,
                stdout=out_lines.append,
                stderr=err_lines.append,
                transport=mock_transport,
            ),
            daemon=True,
        )
        proxy_thread.start()

        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize"})
        )
        wait_for_count(1)

        stdin_stream.push_line(
            json.dumps(
                {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {}}
            )
        )
        stdin_stream.push_line(
            json.dumps(
                {"jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": {}}
            )
        )
        self.assertTrue(stale_started.wait(timeout=2.0))
        self.assertTrue(stale_404_started.wait(timeout=2.0))

        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 3, "method": "ping"})
        )
        wait_for_count(2)

        release_stale.set()
        wait_for_count(3)

        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 4, "method": "ping"})
        )
        wait_for_count(4)

        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 5, "method": "initialize"})
        )
        wait_for_count(5)

        release_stale_404.set()
        wait_for_count(6)

        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 7, "method": "ping"})
        )
        stdin_stream.finish()
        proxy_thread.join(timeout=3.0)

        self.assertFalse(proxy_thread.is_alive())
        self.assertIsNone(seen_sessions[1])
        self.assertEqual(seen_sessions[2], "sess-old")
        self.assertEqual(seen_sessions[3], "sess-old")
        self.assertIsNone(seen_sessions[4])
        self.assertIsNone(seen_sessions[5])
        self.assertEqual(seen_sessions[7], "sess-new")

    def test_max_concurrency_and_eof_drain(self) -> None:
        with self.assertRaises(ValueError):
            run_mcp_proxy(
                "dos_sk_mock_bound_08",
                max_concurrency=0,
                stdin=io.StringIO(""),
            )
        with self.assertRaises(ValueError):
            run_mcp_proxy(
                "dos_sk_mock_bound_08",
                max_concurrency=True,  # type: ignore[arg-type]
                stdin=io.StringIO(""),
            )

        stdin_stream = _QueueTextReader()
        out_lines: list[str] = []
        state_lock = threading.Lock()
        in_flight = 0
        max_observed = 0
        gates: list[threading.Event] = []

        def mock_transport(
            method: str,
            url: str,
            headers: Any,
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal in_flight, max_observed
            req = json.loads((body or b"{}").decode("utf-8"))
            if req.get("method") == "initialize":
                return HttpResponse(
                    status=200,
                    headers={
                        "content-type": "application/json",
                        "mcp-session-id": "sess-after-full",
                    },
                    body=json.dumps(
                        {"jsonrpc": "2.0", "id": req["id"], "result": {"init": True}}
                    ).encode("utf-8"),
                )
            gate = threading.Event()
            with state_lock:
                in_flight += 1
                max_observed = max(max_observed, in_flight)
                gates.append(gate)
            gate.wait(timeout=3.0)
            with state_lock:
                in_flight -= 1
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": req["id"], "result": {"ok": True}}
                ).encode("utf-8"),
            )

        proxy_thread = threading.Thread(
            target=lambda: run_mcp_proxy(
                "dos_sk_mock_bound_08",
                endpoint="https://api.dos.ai/mcp/law",
                max_concurrency=2,
                stdin=stdin_stream,
                stdout=out_lines.append,
                stderr=lambda _s: None,
                transport=mock_transport,
            ),
            daemon=True,
        )
        proxy_thread.start()

        stdin_stream.push_line(json.dumps({"jsonrpc": "2.0", "id": 1, "method": "ping"}))
        stdin_stream.push_line(json.dumps({"jsonrpc": "2.0", "id": 2, "method": "ping"}))
        stdin_stream.push_line(json.dumps({"jsonrpc": "2.0", "id": 3, "method": "ping"}))
        time.sleep(0.03)
        with state_lock:
            self.assertEqual(max_observed, 2)
            self.assertEqual(len(gates), 2)
            gates[0].set()
            gates[1].set()

        deadline = time.monotonic() + 2.0
        while time.monotonic() < deadline:
            with state_lock:
                if len(gates) == 3:
                    break
            time.sleep(0.005)
        with state_lock:
            self.assertEqual(len(gates), 3)

        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 4, "method": "initialize"})
        )
        stdin_stream.finish()
        time.sleep(0.03)
        self.assertTrue(proxy_thread.is_alive())

        with state_lock:
            gates[2].set()
        proxy_thread.join(timeout=3.0)
        self.assertFalse(proxy_thread.is_alive())
        self.assertEqual(len(out_lines), 4)
        self.assertEqual(max_observed, 2)

    def test_serializes_notifications_initialized_before_next_request(self) -> None:
        out_lines: list[str] = []
        events: list[str] = []
        events_lock = threading.Lock()
        initialized_done = threading.Event()

        def mock_transport(
            method: str,
            url: str,
            headers: Any,
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            req = json.loads((body or b"{}").decode("utf-8"))
            req_method = req.get("method")
            if req_method == "initialize":
                with events_lock:
                    events.append("initialize:end")
                return HttpResponse(
                    status=200,
                    headers={
                        "content-type": "application/json",
                        "mcp-session-id": "sess-order-1",
                    },
                    body=json.dumps(
                        {"jsonrpc": "2.0", "id": req["id"], "result": {"ok": True}}
                    ).encode("utf-8"),
                )
            if req_method == "notifications/initialized":
                with events_lock:
                    events.append("initialized:start")
                time.sleep(0.04)
                initialized_done.set()
                with events_lock:
                    events.append("initialized:end")
                return HttpResponse(status=202, headers={}, body=b"")
            if req_method == "tools/list":
                with events_lock:
                    events.append(
                        "tools/list:after"
                        if initialized_done.is_set()
                        else "tools/list:before"
                    )
                return HttpResponse(
                    status=200,
                    headers={"content-type": "application/json"},
                    body=json.dumps(
                        {"jsonrpc": "2.0", "id": req["id"], "result": {"tools": []}}
                    ).encode("utf-8"),
                )
            return HttpResponse(status=202, headers={}, body=b"")

        raw = "\n".join(
            [
                json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize"}),
                json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}),
                json.dumps({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}),
                "",
            ]
        )
        run_mcp_proxy(
            "dos_sk_mock_init_order_09",
            endpoint="https://api.dos.ai/mcp/law",
            stdin=io.StringIO(raw),
            stdout=out_lines.append,
            stderr=lambda _s: None,
            transport=mock_transport,
        )

        self.assertEqual(len(out_lines), 2)
        self.assertEqual(
            events,
            [
                "initialize:end",
                "initialized:start",
                "initialized:end",
                "tools/list:after",
            ],
        )

    def test_cancel_and_initialize_bypass_saturated_slots_and_keep_captured_session(
        self,
    ) -> None:
        stdin_stream = _QueueTextReader()
        out_lines: list[str] = []
        state_lock = threading.Lock()
        slow_gates: list[threading.Event] = []
        slow_started = 0
        seen_sessions: dict[Any, str | None] = {}
        flags = {"cancel_early": False, "init_early": False, "released": False}

        def wait_for(predicate: Any, timeout: float = 2.0) -> None:
            deadline = time.monotonic() + timeout
            while time.monotonic() < deadline:
                if predicate():
                    return
                time.sleep(0.005)
            self.assertTrue(predicate())

        def mock_transport(
            method: str,
            url: str,
            headers: Any,
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal slow_started
            req = json.loads((body or b"{}").decode("utf-8"))
            req_id = req.get("id")
            req_method = req.get("method")
            with state_lock:
                seen_sessions[req_id] = headers.get("Mcp-Session-Id")

            if req_method == "initialize":
                if req_id == 10:
                    with state_lock:
                        flags["init_early"] = not flags["released"]
                    return HttpResponse(
                        status=200,
                        headers={
                            "content-type": "application/json",
                            "mcp-session-id": "sess-fresh",
                        },
                        body=json.dumps(
                            {"jsonrpc": "2.0", "id": 10, "result": {"reinit": True}}
                        ).encode("utf-8"),
                    )
                return HttpResponse(
                    status=200,
                    headers={
                        "content-type": "application/json",
                        "mcp-session-id": "sess-initial",
                    },
                    body=json.dumps(
                        {"jsonrpc": "2.0", "id": req_id, "result": {"init": True}}
                    ).encode("utf-8"),
                )

            if req_method == "notifications/cancelled":
                with state_lock:
                    flags["cancel_early"] = not flags["released"]
                return HttpResponse(status=202, headers={}, body=b"")

            if req_method == "tools/call":
                gate = threading.Event()
                with state_lock:
                    slow_started += 1
                    slow_gates.append(gate)
                gate.wait(timeout=3.0)
                return HttpResponse(
                    status=200,
                    headers={
                        "content-type": "application/json",
                        "mcp-session-id": "sess-initial",
                    },
                    body=json.dumps(
                        {"jsonrpc": "2.0", "id": req_id, "result": {"done": True}}
                    ).encode("utf-8"),
                )

            return HttpResponse(
                status=200,
                headers={
                    "content-type": "application/json",
                    "mcp-session-id": "sess-initial",
                },
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": req_id, "result": {"pong": True}}
                ).encode("utf-8"),
            )

        proxy_thread = threading.Thread(
            target=lambda: run_mcp_proxy(
                "dos_sk_mock_saturated_10",
                endpoint="https://api.dos.ai/mcp/law",
                max_concurrency=2,
                stdin=stdin_stream,
                stdout=out_lines.append,
                stderr=lambda _s: None,
                transport=mock_transport,
            ),
            daemon=True,
        )
        proxy_thread.start()

        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 0, "method": "initialize"})
        )
        wait_for(lambda: len(out_lines) == 1)

        stdin_stream.push_line(
            json.dumps(
                {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {}}
            )
        )
        stdin_stream.push_line(
            json.dumps(
                {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {}}
            )
        )
        wait_for(lambda: slow_started == 2)
        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 3, "method": "ping"})
        )
        stdin_stream.push_line(
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "method": "notifications/cancelled",
                    "params": {"requestId": 1},
                }
            )
        )
        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 10, "method": "initialize"})
        )
        wait_for(
            lambda: flags["cancel_early"]
            and flags["init_early"]
            and len(out_lines) == 2
        )

        with state_lock:
            flags["released"] = True
            for g in slow_gates:
                g.set()
        wait_for(lambda: len(out_lines) == 5)

        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 11, "method": "ping"})
        )
        stdin_stream.finish()
        proxy_thread.join(timeout=3.0)

        self.assertFalse(proxy_thread.is_alive())
        self.assertTrue(flags["cancel_early"])
        self.assertTrue(flags["init_early"])
        self.assertEqual(seen_sessions[3], "sess-initial")
        self.assertIsNone(seen_sessions[10])
        self.assertEqual(seen_sessions[11], "sess-fresh")

    def test_lone_surrogate_emits_jsonrpc_error_instead_of_silent_drop(self) -> None:
        out_lines: list[str] = []
        err_lines: list[str] = []

        bad_line = '{"jsonrpc":"2.0","id":42,"method":"tools/call","params":{"q":"\\ud83d"}}\n'
        run_mcp_proxy(
            "dos_sk_mock_surrogate_11",
            endpoint="https://api.dos.ai/mcp/law",
            stdin=io.StringIO(bad_line),
            stdout=out_lines.append,
            stderr=err_lines.append,
            transport=lambda *args: HttpResponse(status=200, headers={}, body=b"{}"),
        )

        self.assertEqual(len(out_lines), 1)
        resp = json.loads(out_lines[0])
        self.assertEqual(resp["id"], 42)
        self.assertEqual(resp["error"]["code"], -32603)
        self.assertTrue(any("Upstream request failed" in line for line in err_lines))

    def test_lone_surrogate_request_id_writes_to_utf8_stream(self) -> None:
        raw_out = io.BytesIO()
        stdout_utf8 = io.TextIOWrapper(raw_out, encoding="utf-8", write_through=True)
        err_lines: list[str] = []

        bad_line = '{"jsonrpc":"2.0","id":"\\ud83d","method":"ping"}\n'
        run_mcp_proxy(
            "dos_sk_mock_surrogate_id_12",
            endpoint="https://api.dos.ai/mcp/law",
            stdin=io.StringIO(bad_line),
            stdout=stdout_utf8,
            stderr=err_lines.append,
            transport=lambda *args: HttpResponse(status=200, headers={}, body=b"{}"),
        )
        stdout_utf8.flush()
        text = raw_out.getvalue().decode("utf-8")
        resp = json.loads(text.strip())
        self.assertEqual(resp["id"], "\ud83d")
        self.assertEqual(resp["error"]["code"], -32603)
        self.assertTrue(any("Upstream request failed" in line for line in err_lines))

    def test_cancel_drops_queued_request_without_forwarding_either(self) -> None:
        stdin_stream = _QueueTextReader()
        out_lines: list[str] = []
        state_lock = threading.Lock()
        slow_gates: list[threading.Event] = []
        slow_started = 0
        sentinel_cancel_seen = threading.Event()
        seen: list[tuple[str | None, Any, Any]] = []

        def wait_for(predicate: Any, timeout: float = 2.0) -> None:
            deadline = time.monotonic() + timeout
            while time.monotonic() < deadline:
                if predicate():
                    return
                time.sleep(0.005)
            self.assertTrue(predicate())

        def mock_transport(
            method: str,
            url: str,
            headers: Any,
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal slow_started
            req = json.loads((body or b"{}").decode("utf-8"))
            req_id = req.get("id")
            req_method = req.get("method")
            params = req.get("params") if isinstance(req.get("params"), dict) else {}
            cancel_target = params.get("requestId")
            with state_lock:
                seen.append((req_method, req_id, cancel_target))

            if req_method == "notifications/cancelled":
                if cancel_target == 1:
                    sentinel_cancel_seen.set()
                return HttpResponse(status=202, headers={}, body=b"")

            if req_method == "tools/call" and req_id in (1, 2):
                gate = threading.Event()
                with state_lock:
                    slow_started += 1
                    slow_gates.append(gate)
                gate.wait(timeout=3.0)

            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": req_id, "result": {"ok": True}}
                ).encode("utf-8"),
            )

        proxy_thread = threading.Thread(
            target=lambda: run_mcp_proxy(
                "dos_sk_mock_cancel_queue_13",
                endpoint="https://api.dos.ai/mcp/law",
                max_concurrency=2,
                stdin=stdin_stream,
                stdout=out_lines.append,
                stderr=lambda _s: None,
                transport=mock_transport,
            ),
            daemon=True,
        )
        proxy_thread.start()

        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {}})
        )
        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {}})
        )
        wait_for(lambda: slow_started == 2)

        stdin_stream.push_line(
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "id": 3,
                    "method": "tools/call",
                    "params": {"name": "subscribe_changes"},
                }
            )
        )
        stdin_stream.push_line(
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "method": "notifications/cancelled",
                    "params": {"requestId": 3},
                }
            )
        )
        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 4, "method": "ping"})
        )
        # Sentinel cancel for active id 1 proves the cancel for id 3 was processed
        stdin_stream.push_line(
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "method": "notifications/cancelled",
                    "params": {"requestId": 1},
                }
            )
        )
        stdin_stream.finish()

        self.assertTrue(sentinel_cancel_seen.wait(timeout=2.0))

        with state_lock:
            for g in slow_gates:
                g.set()
        proxy_thread.join(timeout=3.0)

        self.assertFalse(proxy_thread.is_alive())
        self.assertFalse(any(req_id == 3 for _, req_id, _ in seen))
        self.assertFalse(
            any(m == "notifications/cancelled" and target == 3 for m, _, target in seen)
        )
        self.assertTrue(any(req_id == 4 for _, req_id, _ in seen))
        self.assertEqual(len(out_lines), 3)

    def test_worker_keeps_draining_queued_task_when_stderr_raises(self) -> None:
        out_lines: list[str] = []
        first_started = threading.Event()
        release_first = threading.Event()
        sentinel_cancel_seen = threading.Event()
        stdin_stream = _QueueTextReader()

        def failing_stderr(_line: str) -> None:
            raise BrokenPipeError("stderr closed")

        def mock_transport(
            method: str,
            url: str,
            headers: Any,
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            req = json.loads((body or b"{}").decode("utf-8"))
            if req.get("method") == "notifications/cancelled":
                sentinel_cancel_seen.set()
                return HttpResponse(status=202, headers={}, body=b"")
            if req["id"] == 1:
                first_started.set()
                release_first.wait(timeout=2.0)
                raise OSError("upstream failed")
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": req["id"], "result": {"recovered": True}}
                ).encode("utf-8"),
            )

        proxy_thread = threading.Thread(
            target=lambda: run_mcp_proxy(
                "dos_sk_mock_stderr_fail_14",
                endpoint="https://api.dos.ai/mcp/law",
                max_concurrency=1,
                stdin=stdin_stream,
                stdout=out_lines.append,
                stderr=failing_stderr,
                transport=mock_transport,
            ),
            daemon=True,
        )
        proxy_thread.start()

        stdin_stream.push_line(json.dumps({"jsonrpc": "2.0", "id": 1, "method": "ping"}))
        self.assertTrue(first_started.wait(timeout=2.0))
        # id 2 is queued behind id 1 on max_concurrency=1
        stdin_stream.push_line(json.dumps({"jsonrpc": "2.0", "id": 2, "method": "ping"}))
        # Sentinel cancel confirms id 2 was already queued before releasing id 1
        stdin_stream.push_line(
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "method": "notifications/cancelled",
                    "params": {"requestId": 1},
                }
            )
        )
        stdin_stream.finish()
        self.assertTrue(sentinel_cancel_seen.wait(timeout=2.0))
        release_first.set()

        proxy_thread.join(timeout=3.0)
        self.assertFalse(proxy_thread.is_alive())
        by_id = {json.loads(line)["id"]: json.loads(line) for line in out_lines}
        self.assertEqual(set(by_id.keys()), {1, 2})
        self.assertEqual(by_id[1]["error"]["code"], -32603)
        self.assertEqual(by_id[2]["result"], {"recovered": True})

    def test_cancel_matches_numeric_json_id_ignores_client_response_and_overflow_does_not_block_cancel(
        self,
    ) -> None:
        stdin_stream = _QueueTextReader()
        out_lines: list[str] = []
        state_lock = threading.Lock()
        first_started = threading.Event()
        release_first = threading.Event()
        cancel_seen = threading.Event()
        seen: list[dict[str, Any]] = []

        def mock_transport(
            method: str,
            url: str,
            headers: Any,
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            req = json.loads((body or b"{}").decode("utf-8"))
            with state_lock:
                seen.append(req)
            if req.get("method") == "notifications/cancelled":
                params = req.get("params") if isinstance(req.get("params"), dict) else {}
                if params.get("requestId") == 1:
                    cancel_seen.set()
                return HttpResponse(status=202, headers={}, body=b"")
            if req.get("id") == 1:
                first_started.set()
                release_first.wait(timeout=3.0)
            if "result" in req:
                return HttpResponse(status=202, headers={}, body=b"")
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": req.get("id"), "result": {"ok": True}}
                ).encode("utf-8"),
            )

        proxy_thread = threading.Thread(
            target=lambda: run_mcp_proxy(
                "dos_sk_mock_overflow_15",
                endpoint="https://api.dos.ai/mcp/law",
                max_concurrency=1,
                stdin=stdin_stream,
                stdout=out_lines.append,
                stderr=lambda _s: None,
                transport=mock_transport,
            ),
            daemon=True,
        )
        proxy_thread.start()

        # Occupy the single worker slot
        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {}})
        )
        self.assertTrue(first_started.wait(timeout=2.0))

        # Send a client response with id 2 (bypasses queue) and a queued client request with id 2; cancel with 2.0
        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 2, "result": {"from_client": True}})
        )
        stdin_stream.push_line(json.dumps({"jsonrpc": "2.0", "id": 2, "method": "ping"}))
        stdin_stream.push_line(
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "method": "notifications/cancelled",
                    "params": {"requestId": 2.0},
                }
            )
        )

        # Fill all 16 queue slots (maxPendingQueue = 16 when max_concurrency=1)
        for req_id in range(100, 116):
            stdin_stream.push_line(
                json.dumps({"jsonrpc": "2.0", "id": req_id, "method": "ping"})
            )
        # 17th queued request overflows and must be rejected immediately with -32000
        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 999, "method": "ping"})
        )
        # Client response with id 1 (matching stalled request) must NOT be dropped or emit -32000
        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 1, "result": {"server_cb": True}})
        )
        # Huge integer cancel requestId must not raise OverflowError in _same_cancel_id
        stdin_stream.push_line(
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "method": "notifications/cancelled",
                    "params": {"requestId": 10**400},
                }
            )
        )
        # Control cancel must STILL arrive immediately while id 1 is stalled
        stdin_stream.push_line(
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "method": "notifications/cancelled",
                    "params": {"requestId": 1},
                }
            )
        )
        stdin_stream.finish()

        self.assertTrue(cancel_seen.wait(timeout=2.0))
        release_first.set()
        proxy_thread.join(timeout=3.0)

        self.assertFalse(proxy_thread.is_alive())
        by_id = {json.loads(line)["id"]: json.loads(line) for line in out_lines}
        self.assertEqual(by_id[999]["error"]["code"], -32000)
        self.assertEqual(by_id[1]["result"], {"ok": True})
        self.assertTrue(any("result" in req and req.get("id") == 2 for req in seen))
        self.assertTrue(any("result" in req and req.get("id") == 1 for req in seen))
        self.assertFalse(
            any(req.get("method") == "ping" and req.get("id") == 2 for req in seen)
        )

    def test_client_response_upstream_error_does_not_collide_with_client_request(
        self,
    ) -> None:
        stdin_stream = _QueueTextReader()
        out_lines: list[str] = []
        err_lines: list[str] = []
        req_started = threading.Event()
        release_req = threading.Event()
        resp_failed = threading.Event()

        def mock_transport(
            method: str,
            url: str,
            headers: Any,
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            req = json.loads((body or b"{}").decode("utf-8"))
            if "result" in req:
                resp_failed.set()
                return HttpResponse(
                    status=500, headers={"content-type": "text/plain"}, body=b"boom"
                )
            req_started.set()
            release_req.wait(timeout=2.0)
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": req["id"], "result": {"real": True}}
                ).encode("utf-8"),
            )

        proxy_thread = threading.Thread(
            target=lambda: run_mcp_proxy(
                "dos_sk_mock_resp_err_16",
                endpoint="https://api.dos.ai/mcp/law",
                stdin=stdin_stream,
                stdout=out_lines.append,
                stderr=err_lines.append,
                transport=mock_transport,
            ),
            daemon=True,
        )
        proxy_thread.start()

        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {}})
        )
        self.assertTrue(req_started.wait(timeout=2.0))
        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 1, "result": {"answer": "yes"}})
        )
        self.assertTrue(resp_failed.wait(timeout=2.0))
        stdin_stream.finish()
        release_req.set()
        proxy_thread.join(timeout=3.0)

        self.assertFalse(proxy_thread.is_alive())
        self.assertEqual(len(out_lines), 1)
        msg = json.loads(out_lines[0])
        self.assertEqual(msg["id"], 1)
        self.assertEqual(msg["result"], {"real": True})
        self.assertTrue(any("Upstream HTTP 500" in line for line in err_lines))

    def test_huge_integer_over_4300_digits_returns_parse_error(self) -> None:
        out_lines: list[str] = []
        err_lines: list[str] = []
        huge = "9" * 4400
        raw = f'{{"jsonrpc":"2.0","id":{huge},"method":"ping"}}\n'
        run_mcp_proxy(
            "dos_sk_mock_huge_int_17",
            endpoint="https://api.dos.ai/mcp/law",
            stdin=io.StringIO(raw),
            stdout=out_lines.append,
            stderr=err_lines.append,
            transport=lambda *args: HttpResponse(status=200, headers={}, body=b"{}"),
        )

        self.assertEqual(len(out_lines), 1)
        msg = json.loads(out_lines[0])
        self.assertIsNone(msg["id"])
        self.assertEqual(msg["error"]["code"], -32700)
        self.assertTrue(any("Invalid JSON input" in line for line in err_lines))

    def test_client_response_200_json_and_sse_error_does_not_collide(self) -> None:
        stdin_stream = _QueueTextReader()
        out_lines: list[str] = []
        err_lines: list[str] = []
        req_started = threading.Event()
        release_req = threading.Event()
        resp_count = 0
        resp_lock = threading.Lock()
        both_done = threading.Event()

        def mock_transport(
            method: str,
            url: str,
            headers: Any,
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal resp_count
            req = json.loads((body or b"{}").decode("utf-8"))
            if "result" in req:
                with resp_lock:
                    resp_count += 1
                    idx = resp_count
                    if idx == 2:
                        both_done.set()
                if idx == 1:
                    return HttpResponse(
                        status=200,
                        headers={"content-type": "application/json"},
                        body=json.dumps(
                            {
                                "jsonrpc": "2.0",
                                "id": 1,
                                "error": {"code": -32601, "message": "unsupported"},
                            }
                        ).encode("utf-8"),
                    )
                return HttpResponse(
                    status=200,
                    headers={"content-type": "text/event-stream"},
                    body=b'data: {"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"sse unsupported"}}\n\n',
                )
            req_started.set()
            release_req.wait(timeout=2.0)
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": req["id"], "result": {"real": True}}
                ).encode("utf-8"),
            )

        proxy_thread = threading.Thread(
            target=lambda: run_mcp_proxy(
                "dos_sk_mock_resp_200_18",
                endpoint="https://api.dos.ai/mcp/law",
                stdin=stdin_stream,
                stdout=out_lines.append,
                stderr=err_lines.append,
                transport=mock_transport,
            ),
            daemon=True,
        )
        proxy_thread.start()

        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {}})
        )
        self.assertTrue(req_started.wait(timeout=2.0))
        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 1, "result": {"answer": "json"}})
        )
        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 1, "result": {"answer": "sse"}})
        )
        self.assertTrue(both_done.wait(timeout=2.0))
        deadline = time.monotonic() + 2.0
        while len(err_lines) < 2 and time.monotonic() < deadline:
            time.sleep(0.005)
        stdin_stream.finish()
        release_req.set()
        proxy_thread.join(timeout=3.0)

        self.assertFalse(proxy_thread.is_alive())
        self.assertEqual(len(out_lines), 1)
        msg = json.loads(out_lines[0])
        self.assertEqual(msg["id"], 1)
        self.assertEqual(msg["result"], {"real": True})
        self.assertEqual(len(err_lines), 2)

    def _run_batch_proxy(
        self, incoming: dict[str, Any], batch: list[Any], *, sse: bool
    ) -> tuple[list[Any], list[str]]:
        out_lines: list[str] = []
        err_lines: list[str] = []
        raw = json.dumps(batch)
        run_mcp_proxy(
            "dos_sk_mock_batch_20",
            endpoint="https://api.dos.ai/mcp/law",
            stdin=io.StringIO(json.dumps(incoming) + "\n"),
            stdout=out_lines.append,
            stderr=err_lines.append,
            transport=lambda *args: HttpResponse(
                status=200,
                headers={
                    "content-type": "text/event-stream" if sse else "application/json"
                },
                body=(f"data: {raw}\n\n" if sse else raw).encode("utf-8"),
            ),
        )
        return [json.loads(line) for line in out_lines], err_lines

    def test_client_response_lane_filters_responses_out_of_batches(self) -> None:
        incoming = {"jsonrpc": "2.0", "id": 1, "result": {"answer": "ok"}}
        note = {"jsonrpc": "2.0", "method": "notifications/message", "params": {}}
        server_request = {"jsonrpc": "2.0", "id": 7, "method": "ping"}
        result = {"jsonrpc": "2.0", "id": 1, "result": {"collide": True}}
        error = {
            "jsonrpc": "2.0",
            "id": 1,
            "error": {"code": -32601, "message": "bad dos_sk_mock_batch_20"},
        }
        for sse in (False, True):
            with self.subTest(sse=sse, batch="mixed"):
                out, err = self._run_batch_proxy(
                    incoming, [result, note, error, server_request], sse=sse
                )
                self.assertEqual(out, [[note, server_request]])
                self.assertEqual(len(err), 1)
                self.assertIn("Ignoring upstream JSON-RPC response", err[0])
                self.assertNotIn("dos_sk_mock_batch_20", err[0])
            with self.subTest(sse=sse, batch="responses only"):
                out, err = self._run_batch_proxy(incoming, [result, error], sse=sse)
                self.assertEqual(out, [])
                self.assertEqual(len(err), 1)

    def test_sanitizes_errors_inside_batches(self) -> None:
        incoming = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
        ok = {"jsonrpc": "2.0", "id": 2, "result": {"ok": True}}
        error = {
            "jsonrpc": "2.0",
            "id": 1,
            "error": {"code": -32000, "message": "denied dos_sk_mock_batch_20"},
        }
        for sse in (False, True):
            with self.subTest(sse=sse):
                out, err = self._run_batch_proxy(incoming, [ok, error], sse=sse)
                self.assertEqual(len(out), 1)
                self.assertEqual(out[0][0], ok)
                self.assertEqual(out[0][1]["id"], 1)
                self.assertEqual(out[0][1]["error"]["message"], "denied [REDACTED]")
                self.assertEqual(err, [])

    def test_deeply_nested_json_returns_parse_error(self) -> None:
        out_lines: list[str] = []
        err_lines: list[str] = []
        depth = 100_000
        nested = "[" * depth + "]" * depth + "\n"
        run_mcp_proxy(
            "dos_sk_mock_nested_19",
            endpoint="https://api.dos.ai/mcp/law",
            stdin=io.StringIO(nested),
            stdout=out_lines.append,
            stderr=err_lines.append,
            transport=lambda *args: HttpResponse(status=200, headers={}, body=b"{}"),
        )

        self.assertEqual(len(out_lines), 1)
        msg = json.loads(out_lines[0])
        self.assertIsNone(msg["id"])
        self.assertEqual(msg["error"]["code"], -32700)
        self.assertTrue(any("Invalid JSON input" in line for line in err_lines))

    def test_cancel_overflow_drops_excess_and_keeps_ingesting_initialize(self) -> None:
        stdin_stream = _QueueTextReader()
        out_lines: list[str] = []
        err_lines: list[str] = []
        state_lock = threading.Lock()
        cancel_gates: list[threading.Event] = []
        cancels_started = 0
        init_seen_while_stalled = False

        def wait_for(predicate: Any, timeout: float = 2.0) -> None:
            deadline = time.monotonic() + timeout
            while time.monotonic() < deadline:
                if predicate():
                    return
                time.sleep(0.005)
            self.assertTrue(predicate())

        def mock_transport(
            method: str,
            url: str,
            headers: Any,
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal cancels_started, init_seen_while_stalled
            req = json.loads((body or b"{}").decode("utf-8"))
            if req.get("method") == "notifications/cancelled":
                gate = threading.Event()
                with state_lock:
                    cancels_started += 1
                    cancel_gates.append(gate)
                gate.wait(timeout=3.0)
                return HttpResponse(status=202, headers={}, body=b"")
            if req.get("method") == "initialize":
                with state_lock:
                    init_seen_while_stalled = cancels_started >= 4
                return HttpResponse(
                    status=200,
                    headers={"content-type": "application/json"},
                    body=json.dumps(
                        {"jsonrpc": "2.0", "id": req["id"], "result": {"init": True}}
                    ).encode("utf-8"),
                )
            return HttpResponse(status=202, headers={}, body=b"")

        proxy_thread = threading.Thread(
            target=lambda: run_mcp_proxy(
                "dos_sk_mock_cancel_flood_20",
                endpoint="https://api.dos.ai/mcp/law",
                max_concurrency=1,
                stdin=stdin_stream,
                stdout=out_lines.append,
                stderr=err_lines.append,
                transport=mock_transport,
            ),
            daemon=True,
        )
        proxy_thread.start()

        # 4 control workers + 16 queued = 20 capacity; 21st cancel must drop without blocking
        for i in range(1, 22):
            stdin_stream.push_line(
                json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "method": "notifications/cancelled",
                        "params": {"requestId": i},
                    }
                )
            )
        wait_for(lambda: cancels_started == 4)

        stdin_stream.push_line(
            json.dumps({"jsonrpc": "2.0", "id": 99, "method": "initialize"})
        )
        wait_for(lambda: len(out_lines) == 1)
        stdin_stream.finish()

        deadline = time.monotonic() + 3.0
        while time.monotonic() < deadline:
            with state_lock:
                for g in cancel_gates:
                    g.set()
                if cancels_started >= 20 and not proxy_thread.is_alive():
                    break
            time.sleep(0.005)
        proxy_thread.join(timeout=3.0)

        self.assertFalse(proxy_thread.is_alive())
        self.assertTrue(init_seen_while_stalled)
        self.assertEqual(cancels_started, 20)
        self.assertEqual(json.loads(out_lines[0])["id"], 99)
        self.assertTrue(any("Control queue full" in line for line in err_lines))


if __name__ == "__main__":
    unittest.main()
