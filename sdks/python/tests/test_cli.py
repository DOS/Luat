from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import unittest
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, get_args

import dos_law
from dos_law.cli import is_allowed_endpoint_url, run_cli
from dos_law.mcp import MCP_PROTOCOL_VERSION
from dos_law.types import CatalogDocTypeInput, EffectivenessStatus, SearchInScope
from dos_law.webhooks import compute_webhook_signature, sign_webhook_payload

OPENAPI_PAYLOAD: dict[str, Any] = {
    "openapi": "3.1.0",
    "info": {"title": "DOS Legal Core API", "version": "1.0.0"},
    "paths": {
        "/search": {},
        "/catalog": {},
        "/effectiveness": {},
    },
}


class _MockServerState:
    def __init__(self, expected_api_key: str) -> None:
        self.expected_api_key = expected_api_key
        self.search_requests: list[dict[str, Any]] = []
        self.catalog_queries: list[dict[str, list[str]]] = []
        self.mcp_methods: list[str] = []
        self.rest_search_mode: str = "ok"  # ok | rate_limit_leak
        self.mcp_mode: str = "ok"  # ok | http_500_leak | rpc_429_leak
        self.openapi_mode: str = "ok"  # ok | http_500 | bad_json
        self.portal_status: int = 200
        self.catalog_items: list[dict[str, Any]] = [
            {
                "doc_uri": "vn/nd/2020/123-nd-cp",
                "doc_number": "123/2020/ND-CP",
                "title": "Nghị định quy định về hóa đơn, chứng từ",
                "doc_type": "nd",
                "doc_type_label": "Nghị định",
                "issuer": "Chính phủ",
                "issued_date": "2020-10-19",
                "effective_date": "2022-07-01",
                "domains": ["tax", "e-invoices"],
                "effectiveness_status": "effective",
                "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
                "quality_tier": "gold",
            }
        ]
        self.catalog_facets: dict[str, Any] = {
            "total_documents": 1,
            "counts_by_domain": [{"key": "tax", "label": "Thuế", "count": 1}],
            "counts_by_doc_type": [{"key": "nd", "label": "Nghị định", "count": 1}],
        }
        self.catalog_degraded: bool | None = None
        self.search_evidence: list[dict[str, Any]] = [
            {
                "node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
                "version_id": "01950000-0000-7000-8000-000000000123",
                "doc_number": "123/2020/ND-CP",
                "quality_tier": "gold",
                "effectiveness_at_date": "effective",
                "valid_range": ["2022-07-01", None],
                "excerpt": "Quy định về hóa đơn điện tử khởi tạo từ máy tính tiền.",
                "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
                "related_modifications": [],
                "title": "Nghị định về hóa đơn, chứng từ",
                "doc_type": "nd",
                "breadcrumb": "Chương II > Điều 10 > Khoản 2",
            },
            {
                "node_uri": "vn/luat/2019/38-2019-qh14/art-90",
                "version_id": "01950000-0000-7000-8000-000000000038",
                "doc_number": "38/2019/QH14",
                "quality_tier": "gold",
                "effectiveness_at_date": "effective",
                "valid_range": ["2020-07-01", None],
                "excerpt": "Nguyên tắc lập, quản lý, sử dụng hóa đơn điện tử.",
                "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=136723",
                "related_modifications": [],
            },
        ]


def _start_mock_server(
    expected_api_key: str,
) -> tuple[ThreadingHTTPServer, _MockServerState, str]:
    state = _MockServerState(expected_api_key)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def _send_json(
            self, status: int, payload: Any, extra_headers: dict[str, str] | None = None
        ) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.end_headers()
            self.wfile.write(raw)

        def _read_body_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length > 0 else b"{}"
            return json.loads(raw.decode("utf-8"))

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path == "/openapi.json":
                if state.openapi_mode == "http_500":
                    self._send_json(500, {"error": "openapi unavailable"})
                    return
                if state.openapi_mode == "bad_json":
                    raw = b"not-json"
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)
                    return
                self._send_json(200, OPENAPI_PAYLOAD)
                return

            if parsed.path == "/portal":
                self.send_response(state.portal_status)
                if 300 <= state.portal_status < 400:
                    self.send_header("Location", "/do-not-follow")
                self.send_header("Content-Length", "2")
                self.end_headers()
                self.wfile.write(b"ok")
                return

            if parsed.path == "/do-not-follow":
                self.send_response(404)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return

            if parsed.path == "/catalog":
                auth = self.headers.get("Authorization", "")
                if auth != f"Bearer {state.expected_api_key}":
                    self._send_json(
                        401,
                        {
                            "error": {
                                "type": "permission_error",
                                "code": "UNAUTHORIZED",
                                "message": f"Invalid token {auth}",
                            }
                        },
                    )
                    return
                qs = urllib.parse.parse_qs(parsed.query)
                state.catalog_queries.append(qs)
                payload: dict[str, Any] = {
                    "items": state.catalog_items,
                    "pagination": {
                        "page": int(qs.get("page", ["1"])[0]),
                        "limit": int(qs.get("limit", ["20"])[0]),
                        "total_items": len(state.catalog_items),
                        "total_pages": 1,
                    },
                    "facets": state.catalog_facets,
                    "as_of_date": qs.get("as_of_date", ["2026-12-12"])[0],
                }
                extra_headers: dict[str, str] | None = None
                if state.catalog_degraded is not None:
                    payload["degraded"] = state.catalog_degraded
                if state.catalog_degraded is True:
                    extra_headers = {"Cache-Control": "no-store"}
                self._send_json(200, payload, extra_headers=extra_headers)
                return

            self._send_json(404, {"error": "not_found"})

        def do_POST(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path == "/search":
                auth = self.headers.get("Authorization", "")
                if state.rest_search_mode == "rate_limit_leak":
                    self._send_json(
                        429,
                        {
                            "error": {
                                "type": "rate_limit_error",
                                "code": "RATE_LIMITED",
                                "message": f"Rate limit exceeded for {auth} ({state.expected_api_key})",
                            }
                        },
                        extra_headers={
                            "Retry-After": "60",
                            "X-Request-Id": "req-py-429",
                        },
                    )
                    return
                if auth != f"Bearer {state.expected_api_key}":
                    self._send_json(
                        401,
                        {
                            "error": {
                                "type": "permission_error",
                                "code": "UNAUTHORIZED",
                                "message": f"Rejected {auth}",
                            }
                        },
                    )
                    return
                body = self._read_body_json()
                state.search_requests.append(body)
                self._send_json(
                    200,
                    {
                        "query_as_of_date": body.get("as_of_date", "2026-12-12"),
                        "answer_mode": "knowledge",
                        "confidence": "high",
                        "evidence": state.search_evidence,
                        "wiki_context": [],
                        "warnings": [],
                    },
                )
                return

            if parsed.path == "/mcp":
                auth = self.headers.get("Authorization", "")
                if state.mcp_mode == "http_500_leak":
                    raw = f"Upstream failure for {auth} {state.expected_api_key}".encode(
                        "utf-8"
                    )
                    self.send_response(500)
                    self.send_header("Content-Type", "text/plain")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)
                    return
                if state.mcp_mode == "rpc_429_leak":
                    self._send_json(
                        429,
                        {
                            "jsonrpc": "2.0",
                            "id": 1,
                            "error": {
                                "code": -32029,
                                "message": f"Rate limit exceeded for {state.expected_api_key}",
                            },
                        },
                    )
                    return
                if auth != f"Bearer {state.expected_api_key}":
                    self._send_json(401, {"error": {"message": "Unauthorized"}})
                    return
                body = self._read_body_json()
                method = str(body.get("method", ""))
                state.mcp_methods.append(method)
                if method == "notifications/initialized":
                    self.send_response(202)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                if method == "initialize":
                    self._send_json(
                        200,
                        {
                            "jsonrpc": "2.0",
                            "id": body.get("id"),
                            "result": {
                                "protocolVersion": MCP_PROTOCOL_VERSION,
                                "serverInfo": {"name": "dos-law-py-mock", "version": "1.0.0"},
                            },
                        },
                        extra_headers={"Mcp-Session-Id": "py-mock-sess"},
                    )
                    return
                if method == "ping":
                    self._send_json(
                        200, {"jsonrpc": "2.0", "id": body.get("id"), "result": {}}
                    )
                    return
                self._send_json(
                    200,
                    {
                        "jsonrpc": "2.0",
                        "id": body.get("id"),
                        "result": {
                            "tools": [
                                {"name": "search_laws"},
                                {"name": "check_effectiveness"},
                            ]
                        },
                    },
                )
                return

            self._send_json(404, {"error": "not_found"})

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    host, port = server.server_address
    return server, state, f"http://{host}:{port}"


def _run_captured(
    argv: list[str],
    *,
    env: dict[str, str] | None = None,
    now_seconds: int | None = None,
    python_version: tuple[int, int, int] | None = None,
) -> tuple[int, str, str]:
    out = io.StringIO()
    err = io.StringIO()
    code = run_cli(
        argv,
        env={} if env is None else env,
        stdout=out,
        stderr=err,
        now_seconds=(lambda: now_seconds) if now_seconds is not None else None,
        python_version=python_version,
    )
    return code, out.getvalue(), err.getvalue()


class CliEntrypointTests(unittest.TestCase):
    def test_pyproject_script_metadata_and_module_help(self) -> None:
        sdk_root = Path(__file__).resolve().parents[1]
        pyproject = tomllib.loads((sdk_root / "pyproject.toml").read_text("utf-8"))
        self.assertEqual(pyproject["project"]["version"], "0.53.0")
        self.assertEqual(dos_law.__version__, "0.53.0")
        self.assertEqual(pyproject["project"]["dependencies"], [])
        self.assertEqual(
            pyproject["project"]["scripts"]["dos-law-check"],
            "dos_law.cli:main",
        )

        proc_help = subprocess.run(
            [sys.executable, "-m", "dos_law", "--help"],
            cwd=str(sdk_root),
            env={**os.environ, "PYTHONPATH": str(sdk_root / "src")},
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc_help.returncode, 0, proc_help.stderr)
        for subcmd in (
            "doctor",
            "rest-check",
            "catalog",
            "search",
            "verify-webhook",
            "init",
            "mcp-proxy",
        ):
            self.assertIn(subcmd, proc_help.stdout)

        code_empty, out_empty, err_empty = _run_captured([])
        self.assertEqual(code_empty, 0)
        self.assertEqual(err_empty, "")
        self.assertIn("dos-law-check", out_empty)

        code_ver, out_ver, _ = _run_captured(["--version"])
        self.assertEqual(code_ver, 0)
        self.assertIn("dos-law-check", out_ver)


class UrlGuardTests(unittest.TestCase):
    def test_allows_https_and_explicit_loopback_only(self) -> None:
        for allowed in (
            "https://api.dos.ai/v1/law",
            "https://beta.luat.app/path",
            "http://localhost:8000",
            "http://127.0.0.1:8080/mcp",
            "http://[::1]:9000",
        ):
            self.assertTrue(is_allowed_endpoint_url(allowed), allowed)

        for rejected in (
            "",
            "https://",
            "http://api.dos.ai/v1/law",
            "http://example.com/mcp",
            "http://127.0.0.2:8000",
            "http://0.0.0.0:8000",
            "http://localhost.evil.com",
            "http://user@127.0.0.1:8000",
            "ftp://api.dos.ai/v1/law",
            "file:///etc/passwd",
            "http://127.0.0.1:99999",
            "https://api.dos.ai /mcp/law",
        ):
            self.assertFalse(is_allowed_endpoint_url(rejected), rejected)

    def test_cli_subcommands_reject_cleartext_remote_urls(self) -> None:
        cases = [
            ["doctor", "--base-url", "http://api.dos.ai/v1/law"],
            ["doctor", "--mcp-url", "http://api.dos.ai/mcp/law"],
            ["doctor", "--portal-url", "http://beta.luat.app"],
            ["rest-check", "--base-url", "http://api.dos.ai/v1/law"],
            ["catalog", "--base-url", "http://api.dos.ai/v1/law", "--api-key", "dos_sk_abc_123"],
            ["search", "thuế", "--base-url", "http://api.dos.ai/v1/law", "--api-key", "dos_sk_abc_123"],
        ]
        for argv in cases:
            code, out, err = _run_captured(argv)
            self.assertEqual(code, 1, f"Expected exit 1 for {argv}")
            self.assertEqual(out, "")
            self.assertIn("must use https:// or local loopback", err)


class DoctorCliTests(unittest.TestCase):
    def test_doctor_full_pass_with_302_portal_and_secret_redaction(self) -> None:
        api_key = "dos_sk_" + "doctor_pass_secret_123456"
        webhook_secret = "whsec_" + "doctor_webhook_secret_123456"
        server, state, base_url = _start_mock_server(api_key)
        state.portal_status = 302
        try:
            code, out, err = _run_captured(
                [
                    "doctor",
                    "--base-url",
                    base_url,
                    "--mcp-url",
                    f"{base_url}/mcp",
                    "--portal-url",
                    f"{base_url}/portal",
                    "--query",
                    "thuế giá trị gia tăng",
                    "--json",
                ],
                env={
                    "DOS_API_KEY": api_key,
                    "DOS_LEGAL_WEBHOOK_SECRET": webhook_secret,
                },
            )
            self.assertEqual(code, 0, err)
            self.assertEqual(err, "")
            report = json.loads(out)
            self.assertTrue(report["ok"])
            self.assertEqual(
                report["summary"], {"pass": 7, "skip": 0, "warn": 0, "fail": 0}
            )
            checks = {item["name"]: item for item in report["checks"]}
            self.assertEqual(checks["python_runtime"]["status"], "pass")
            self.assertEqual(checks["api_key_env"]["status"], "pass")
            self.assertEqual(checks["webhook_secret_env"]["status"], "pass")
            self.assertEqual(checks["rest_openapi"]["details"]["path_count"], 3)
            self.assertEqual(checks["rest_search"]["details"]["evidence_count"], 2)
            self.assertEqual(
                checks["mcp_handshake"]["details"]["protocol_version"],
                MCP_PROTOCOL_VERSION,
            )
            self.assertEqual(checks["mcp_handshake"]["details"]["tool_count"], 2)
            self.assertEqual(checks["portal_reachability"]["status"], "pass")
            self.assertEqual(checks["portal_reachability"]["details"]["status"], 302)
            self.assertEqual(
                state.mcp_methods,
                ["initialize", "notifications/initialized", "ping", "tools/list"],
            )
            self.assertEqual(state.search_requests[0]["query"], "thuế giá trị gia tăng")
            self.assertNotIn(api_key, out + err)
            self.assertNotIn(webhook_secret, out + err)

            # Human-readable mode with --api-key override also passes without leaking
            code_txt, out_txt, err_txt = _run_captured(
                [
                    "doctor",
                    "--base-url",
                    base_url,
                    "--mcp-url",
                    f"{base_url}/mcp",
                    "--api-key",
                    api_key,
                ]
            )
            self.assertEqual(code_txt, 0, err_txt)
            self.assertIn("[PASS] python_runtime:", out_txt)
            self.assertIn("Summary:", out_txt)
            self.assertNotIn(api_key, out_txt + err_txt)
        finally:
            server.shutdown()
            server.server_close()

    def test_doctor_anonymous_skip_mode(self) -> None:
        server, _, base_url = _start_mock_server("dos_sk_unused_001")
        try:
            code, out, err = _run_captured(
                ["doctor", "--base-url", base_url, "--mcp-url", f"{base_url}/mcp", "--json"]
            )
            self.assertEqual(code, 0, err)
            report = json.loads(out)
            self.assertTrue(report["ok"])
            self.assertEqual(
                report["summary"], {"pass": 2, "skip": 5, "warn": 0, "fail": 0}
            )
            checks = {item["name"]: item["status"] for item in report["checks"]}
            self.assertEqual(checks["python_runtime"], "pass")
            self.assertEqual(checks["rest_openapi"], "pass")
            self.assertEqual(checks["api_key_env"], "skip")
            self.assertEqual(checks["webhook_secret_env"], "skip")
            self.assertEqual(checks["rest_search"], "skip")
            self.assertEqual(checks["mcp_handshake"], "skip")
            self.assertEqual(checks["portal_reachability"], "skip")
        finally:
            server.shutdown()
            server.server_close()

    def test_doctor_hygiene_failures_warnings_and_redacted_upstream_errors(self) -> None:
        api_key = "dos_sk_" + "echoed_secret_in_error_999"
        webhook_secret = "whsec_too_short"
        server, state, base_url = _start_mock_server(api_key)
        try:
            # 1. Python < 3.11 fails
            code_py, out_py, _ = _run_captured(
                ["doctor", "--base-url", base_url, "--json"],
                python_version=(3, 10, 14),
            )
            self.assertEqual(code_py, 1)
            rep_py = json.loads(out_py)
            self.assertEqual(
                {c["name"]: c["status"] for c in rep_py["checks"]}["python_runtime"],
                "fail",
            )

            # 2. Blank API key + short webhook secret + upstream 429/500/503 leaks
            code_blank, out_blank, _ = _run_captured(
                ["doctor", "--base-url", base_url, "--json"],
                env={"DOS_API_KEY": "   ", "DOS_LEGAL_WEBHOOK_SECRET": webhook_secret},
            )
            self.assertEqual(code_blank, 1)
            rep_blank = json.loads(out_blank)
            checks_blank = {c["name"]: c for c in rep_blank["checks"]}
            self.assertEqual(checks_blank["api_key_env"]["status"], "fail")
            self.assertEqual(checks_blank["webhook_secret_env"]["status"], "fail")
            self.assertEqual(checks_blank["rest_search"]["status"], "skip")
            self.assertNotIn(webhook_secret, out_blank)

            # 3. Non-dos_sk_ key warns without failing overall when REST/MCP pass
            alt_key = "custom_jwt_" + "token_value_123456"
            server_alt, _, alt_base = _start_mock_server(alt_key)
            try:
                code_warn, out_warn, _ = _run_captured(
                    [
                        "doctor",
                        "--base-url",
                        alt_base,
                        "--mcp-url",
                        f"{alt_base}/mcp",
                        "--json",
                    ],
                    env={"DOS_API_KEY": alt_key},
                )
                self.assertEqual(code_warn, 0)
                rep_warn = json.loads(out_warn)
                self.assertTrue(rep_warn["ok"])
                checks_warn = {c["name"]: c for c in rep_warn["checks"]}
                self.assertEqual(checks_warn["api_key_env"]["status"], "warn")
                self.assertNotIn(alt_key, out_warn)
            finally:
                server_alt.shutdown()
                server_alt.server_close()

            # 4. Upstream 429 / MCP 500 / Portal 503 redact echoed API keys
            state.rest_search_mode = "rate_limit_leak"
            state.mcp_mode = "http_500_leak"
            state.portal_status = 503
            code_err, out_err, err_err = _run_captured(
                [
                    "doctor",
                    "--base-url",
                    base_url,
                    "--mcp-url",
                    f"{base_url}/mcp",
                    "--portal-url",
                    f"{base_url}/portal",
                    "--json",
                ],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_err, 1)
            rep_err = json.loads(out_err)
            checks_err = {c["name"]: c for c in rep_err["checks"]}
            self.assertEqual(checks_err["rest_search"]["status"], "fail")
            self.assertEqual(checks_err["rest_search"]["details"]["status"], 429)
            self.assertEqual(
                checks_err["rest_search"]["details"]["retry_after_seconds"], 60
            )
            self.assertEqual(
                checks_err["rest_search"]["details"]["request_id"], "req-py-429"
            )
            self.assertIn("[REDACTED]", checks_err["rest_search"]["message"])
            self.assertEqual(checks_err["mcp_handshake"]["status"], "fail")
            self.assertEqual(checks_err["mcp_handshake"]["details"]["status"], 500)
            self.assertIn("[REDACTED]", checks_err["mcp_handshake"]["message"])
            self.assertEqual(checks_err["portal_reachability"]["status"], "fail")
            self.assertEqual(checks_err["portal_reachability"]["details"]["status"], 503)
            self.assertNotIn(api_key, out_err + err_err)

            # 5. MCP JSON-RPC 429 error envelope also redacts secret
            state.rest_search_mode = "ok"
            state.mcp_mode = "rpc_429_leak"
            code_rpc, out_rpc, _ = _run_captured(
                ["doctor", "--base-url", base_url, "--mcp-url", f"{base_url}/mcp", "--json"],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_rpc, 1)
            rep_rpc = json.loads(out_rpc)
            mcp_check = {c["name"]: c for c in rep_rpc["checks"]}["mcp_handshake"]
            self.assertEqual(mcp_check["status"], "fail")
            self.assertEqual(mcp_check["details"]["code"], -32029)
            self.assertNotIn(api_key, out_rpc)
        finally:
            server.shutdown()
            server.server_close()


class RestCheckCatalogSearchTests(unittest.TestCase):
    def test_rest_check_anonymous_authenticated_and_errors(self) -> None:
        api_key = "dos_sk_" + "rest_check_secret_12345"
        server, state, base_url = _start_mock_server(api_key)
        try:
            # Anonymous
            code_anon, out_anon, err_anon = _run_captured(
                ["rest-check", "--base-url", base_url, "--json"]
            )
            self.assertEqual(code_anon, 0, err_anon)
            rep_anon = json.loads(out_anon)
            self.assertTrue(rep_anon["ok"])
            self.assertEqual(rep_anon["openapi"]["path_count"], 3)
            self.assertIn("skipped", rep_anon["authenticated_search"])

            # Authenticated
            code_auth, out_auth, err_auth = _run_captured(
                ["rest-check", "--base-url", base_url, "--api-key", api_key, "--json"]
            )
            self.assertEqual(code_auth, 0, err_auth)
            rep_auth = json.loads(out_auth)
            self.assertTrue(rep_auth["ok"])
            self.assertTrue(rep_auth["authenticated_search"]["ok"])
            self.assertEqual(rep_auth["authenticated_search"]["evidence_count"], 2)
            self.assertNotIn(api_key, out_auth + err_auth)

            # Authenticated 429
            state.rest_search_mode = "rate_limit_leak"
            code_429, out_429, _ = _run_captured(
                ["rest-check", "--base-url", base_url, "--json"],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_429, 1)
            rep_429 = json.loads(out_429)
            self.assertFalse(rep_429["ok"])
            self.assertEqual(rep_429["authenticated_search"]["status"], 429)
            self.assertNotIn(api_key, out_429)

            # OpenAPI 500
            state.openapi_mode = "http_500"
            code_500, out_500, err_500 = _run_captured(
                ["rest-check", "--base-url", base_url]
            )
            self.assertEqual(code_500, 1)
            self.assertEqual(out_500, "")
            self.assertIn("HTTP 500", err_500)
        finally:
            server.shutdown()
            server.server_close()

    def test_catalog_subcommand_filters_json_human_and_errors(self) -> None:
        api_key = "dos_sk_" + "catalog_secret_123456"
        server, state, base_url = _start_mock_server(api_key)
        try:
            # Missing API key fails cleanly
            code_no_key, _, err_no_key = _run_captured(
                ["catalog", "--base-url", base_url]
            )
            self.assertEqual(code_no_key, 1)
            self.assertIn("missing API key", err_no_key)

            # Full filter forwarding + JSON
            code_json, out_json, err_json = _run_captured(
                [
                    "catalog",
                    "--base-url",
                    base_url,
                    "--api-key",
                    api_key,
                    "--domain",
                    "tax",
                    "--doc-type",
                    "nghi_dinh",
                    "--as-of",
                    "2026-01-01",
                    "--status",
                    "effective",
                    "--issuer",
                    "Chính phủ",
                    "--year",
                    "2020",
                    "--sort",
                    "issued_desc",
                    "--page",
                    "2",
                    "--limit",
                    "5",
                    "--json",
                ]
            )
            self.assertEqual(code_json, 0, err_json)
            payload = json.loads(out_json)
            self.assertEqual(payload["items"][0]["doc_number"], "123/2020/ND-CP")
            self.assertEqual(
                state.catalog_queries[0],
                {
                    "domain": ["tax"],
                    "doc_type": ["nghi_dinh"],
                    "as_of_date": ["2026-01-01"],
                    "status": ["effective"],
                    "issuer": ["Chính phủ"],
                    "year": ["2020"],
                    "sort": ["issued_desc"],
                    "page": ["2"],
                    "limit": ["5"],
                },
            )
            self.assertNotIn(api_key, out_json + err_json)

            # Human-readable output
            code_txt, out_txt, _ = _run_captured(
                ["catalog", "--base-url", base_url], env={"DOS_API_KEY": api_key}
            )
            self.assertEqual(code_txt, 0)
            self.assertIn("123/2020/ND-CP", out_txt)
            self.assertIn("vn/nd/2020/123-nd-cp", out_txt)

            # Invalid key returns 401 with redacted error
            bad_key = "dos_sk_" + "wrong_catalog_key_12345"
            code_401, out_401, err_401 = _run_captured(
                ["catalog", "--base-url", base_url, "--api-key", bad_key, "--json"]
            )
            self.assertEqual(code_401, 1)
            self.assertEqual(out_401, "")
            err_payload = json.loads(err_401)
            self.assertFalse(err_payload["ok"])
            self.assertEqual(err_payload["error"]["status"], 401)
            self.assertNotIn(bad_key, err_401)

            # Invalid page
            code_bad_page, _, err_bad_page = _run_captured(
                ["catalog", "--base-url", base_url, "--page", "0", "--api-key", api_key]
            )
            self.assertEqual(code_bad_page, 1)
            self.assertIn("--page", err_bad_page)
        finally:
            server.shutdown()
            server.server_close()

    def test_catalog_subcommand_query_q_flags_validation_and_degraded_warning(
        self,
    ) -> None:
        api_key = "dos_sk_" + "catalog_q_secret_12345"
        server, state, base_url = _start_mock_server(api_key)
        try:
            # 1. Positional [query], --q, and --query all trim and forward q
            code_pos, out_pos, err_pos = _run_captured(
                ["catalog", "  Nghị định 123  ", "--base-url", base_url, "--json"],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_pos, 0, err_pos)
            self.assertEqual(state.catalog_queries[-1], {"q": ["Nghị định 123"]})
            self.assertNotIn("Warning:", out_pos + err_pos)

            code_q, _, err_q = _run_captured(
                ["catalog", "--q", "  hóa đơn  ", "--base-url", base_url],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_q, 0, err_q)
            self.assertEqual(state.catalog_queries[-1], {"q": ["hóa đơn"]})

            code_query, _, err_query = _run_captured(
                ["catalog", "--query", "thuế GTGT", "--base-url", base_url],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_query, 0, err_query)
            self.assertEqual(state.catalog_queries[-1], {"q": ["thuế GTGT"]})

            # Identical trimmed values across positional and --q are non-conflicting
            code_same, _, err_same = _run_captured(
                [
                    "catalog",
                    "thuế",
                    "--q",
                    "  thuế  ",
                    "--base-url",
                    base_url,
                ],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_same, 0, err_same)
            self.assertEqual(state.catalog_queries[-1], {"q": ["thuế"]})

            # Whitespace-only query cleanly omits q from query string
            code_blank, _, err_blank = _run_captured(
                ["catalog", "--q", "   ", "--base-url", base_url],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_blank, 0, err_blank)
            self.assertEqual(state.catalog_queries[-1], {})

            # Exact 160-char boundary passes
            q_160 = "x" * dos_law.CATALOG_QUERY_MAX_LENGTH
            code_160, _, err_160 = _run_captured(
                ["catalog", f" {q_160} ", "--base-url", base_url],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_160, 0, err_160)
            self.assertEqual(state.catalog_queries[-1], {"q": [q_160]})

            # 2. Conflicting values and >160 chars fail with exit 2 and zero HTTP calls
            queries_before_err = len(state.catalog_queries)
            for bad_argv in (
                ["catalog", "foo", "--q", "bar", "--base-url", base_url],
                ["catalog", "foo", "--query", "bar", "--base-url", base_url],
                ["catalog", "--q", "foo", "--query", "bar", "--base-url", base_url],
                ["catalog", "--q", "foo", "--q", "bar", "--base-url", base_url],
                ["catalog", "foo", "--q", "   ", "--base-url", base_url],
                [
                    "catalog",
                    "--q",
                    "x" * (dos_law.CATALOG_QUERY_MAX_LENGTH + 1),
                    "--base-url",
                    base_url,
                ],
                [
                    "catalog",
                    "x" * (dos_law.CATALOG_QUERY_MAX_LENGTH + 1),
                    "--base-url",
                    base_url,
                ],
            ):
                code_err, out_err, err_msg = _run_captured(
                    bad_argv, env={"DOS_API_KEY": api_key}
                )
                self.assertEqual(code_err, 2, f"Expected exit 2 for {bad_argv}: {err_msg}")
                self.assertEqual(out_err, "")
                self.assertTrue(err_msg.strip(), bad_argv)
            self.assertEqual(len(state.catalog_queries), queries_before_err)

            # 3. Degraded mode warning in human output, pure JSON in --json mode
            state.catalog_degraded = True
            code_deg_txt, out_deg_txt, err_deg_txt = _run_captured(
                ["catalog", "--q", "thuế", "--base-url", base_url],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_deg_txt, 0, err_deg_txt)
            self.assertIn(
                "Warning: catalog response is degraded (partial/fallback results; Cache-Control: no-store).",
                out_deg_txt,
            )
            self.assertIn("123/2020/ND-CP", out_deg_txt)

            code_deg_json, out_deg_json, err_deg_json = _run_captured(
                ["catalog", "--q", "thuế", "--base-url", base_url, "--json"],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_deg_json, 0, err_deg_json)
            self.assertEqual(err_deg_json, "")
            parsed_deg = json.loads(out_deg_json)
            self.assertIs(parsed_deg["degraded"], True)
            self.assertNotIn("Warning:", out_deg_json)

            # Degraded warning still shown when items list is empty
            state.catalog_items = []
            code_deg_empty, out_deg_empty, err_deg_empty = _run_captured(
                ["catalog", "--base-url", base_url],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_deg_empty, 0, err_deg_empty)
            self.assertIn("Warning: catalog response is degraded", out_deg_empty)
            self.assertIn("No documents matched the catalog filters.", out_deg_empty)

            # Non-degraded human output does not print warning
            state.catalog_degraded = False
            code_ok_txt, out_ok_txt, _ = _run_captured(
                ["catalog", "--base-url", base_url],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_ok_txt, 0)
            self.assertNotIn("Warning: catalog response is degraded", out_ok_txt)
        finally:
            server.shutdown()
            server.server_close()

    def test_search_subcommand_filters_doc_type_human_json_and_errors(self) -> None:
        api_key = "dos_sk_" + "search_secret_123456"
        server, state, base_url = _start_mock_server(api_key)
        try:
            # Multi-domain + --doc-type alias filter + --json
            code_json, out_json, err_json = _run_captured(
                [
                    "search",
                    "hóa đơn điện tử",
                    "--base-url",
                    base_url,
                    "--as-of",
                    "2026-07-01",
                    "--domain",
                    "tax,e-invoices",
                    "--domain",
                    "accounting",
                    "--doc-type",
                    "nghi_dinh",
                    "--limit",
                    "10",
                    "--json",
                ],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_json, 0, err_json)
            pack = json.loads(out_json)
            self.assertEqual(len(pack["evidence"]), 2)
            self.assertEqual(pack["evidence"][0]["doc_number"], "123/2020/ND-CP")
            self.assertEqual(
                state.search_requests[0],
                {
                    "query": "hóa đơn điện tử",
                    "domains": ["tax", "e-invoices", "accounting"],
                    "as_of_date": "2026-07-01",
                    "limit": 10,
                    "doc_type": "nghi_dinh",
                },
            )
            self.assertNotIn(api_key, out_json + err_json)

            # Canonical --doc-type value is forwarded directly in POST /search payload
            code_luat, out_luat, err_luat = _run_captured(
                [
                    "search",
                    "luật quản lý thuế",
                    "--base-url",
                    base_url,
                    "--doc-type",
                    "luat",
                    "--json",
                ],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_luat, 0, err_luat)
            pack_luat = json.loads(out_luat)
            self.assertEqual(len(pack_luat["evidence"]), 2)
            self.assertEqual(
                state.search_requests[1],
                {
                    "query": "luật quản lý thuế",
                    "doc_type": "luat",
                },
            )

            # Human-readable output
            code_txt, out_txt, _ = _run_captured(
                ["search", "hóa đơn", "--base-url", base_url, "--api-key", api_key]
            )
            self.assertEqual(code_txt, 0)
            self.assertIn("123/2020/ND-CP", out_txt)
            self.assertIn("38/2019/QH14", out_txt)

            # Empty query rejected cleanly
            code_empty, _, err_empty = _run_captured(
                ["search", "   ", "--base-url", base_url, "--api-key", api_key]
            )
            self.assertEqual(code_empty, 1)
            self.assertIn("must not be empty", err_empty)

            # API error redacts secret even when server echoes Authorization
            bad_key = "dos_sk_" + "wrong_search_key_12345"
            code_401, _, err_401 = _run_captured(
                ["search", "hóa đơn", "--base-url", base_url, "--api-key", bad_key]
            )
            self.assertEqual(code_401, 1)
            self.assertIn("HTTP 401", err_401)
            self.assertNotIn(bad_key, err_401)
        finally:
            server.shutdown()
            server.server_close()

    def test_catalog_and_search_scope_and_province_flags_rendering_and_validation(
        self,
    ) -> None:
        api_key = "dos_sk_" + "jurisdiction_cli_secret_12345"
        server, state, base_url = _start_mock_server(api_key)
        state.catalog_items = [
            {
                "doc_uri": "vn/nq/2024/10-2024-nq-hdnd",
                "doc_number": "10/2024/NQ-HĐND",
                "title": "Nghị quyết quy định lệ phí tại Hà Nội",
                "doc_type": "nq",
                "doc_type_label": "Nghị quyết",
                "issuer": "HĐND Thành phố Hà Nội",
                "issued_date": "2024-07-01",
                "effective_date": "2024-08-01",
                "domains": ["tax"],
                "effectiveness_status": "effective",
                "official_url": "https://vbpl.vn/hanoi/Pages/vbpq-toanvan.aspx?ItemID=1",
                "quality_tier": "gold",
                "jurisdiction_scope": "provincial",
                "province_code": "ha-noi",
                "province_name": "Thành phố Hà Nội",
            }
        ]
        state.catalog_facets = {
            "total_documents": 1,
            "counts_by_domain": [{"key": "tax", "label": "Thuế", "count": 1}],
            "counts_by_doc_type": [{"key": "nq", "label": "Nghị quyết", "count": 1}],
            "counts_by_scope": [{"key": "provincial", "label": "Địa phương", "count": 1}],
            "counts_by_province": [
                {"key": "ha-noi", "label": "Thành phố Hà Nội", "count": 1}
            ],
        }
        state.search_evidence = [
            {
                "node_uri": "vn/nq/2024/10-2024-nq-hdnd/art-1",
                "version_id": "01950000-0000-7000-8000-000000000301",
                "doc_number": "10/2024/NQ-HĐND",
                "quality_tier": "gold",
                "effectiveness_at_date": "effective",
                "valid_range": ["2024-08-01", None],
                "excerpt": "Quy định mức thu lệ phí tại Thành phố Hà Nội.",
                "official_url": "https://vbpl.vn/hanoi/Pages/vbpq-toanvan.aspx?ItemID=1",
                "related_modifications": [],
                "title": "Nghị quyết quy định lệ phí",
                "doc_type": "nq",
                "jurisdiction_scope": "provincial",
                "province_code": "ha-noi",
                "province_name": "Thành phố Hà Nội",
            }
        ]
        try:
            # 1. --scope central + --province fails cleanly with exit code 2 and zero HTTP calls
            for argv in (
                [
                    "catalog",
                    "--base-url",
                    base_url,
                    "--scope",
                    "central",
                    "--province",
                    "ha-noi",
                ],
                [
                    "search",
                    "lệ phí",
                    "--base-url",
                    base_url,
                    "--scope",
                    "central",
                    "--province",
                    "Thành phố Hà Nội",
                ],
                ["catalog", "--base-url", base_url, "--province", "   "],
                ["search", "lệ phí", "--base-url", base_url, "--province", ""],
                ["catalog", "--base-url", base_url, "--scope", "invalid-scope"],
                ["search", "lệ phí", "--base-url", base_url, "--scope", "invalid-scope"],
            ):
                code_err, out_err, err_msg = _run_captured(argv)
                self.assertEqual(code_err, 2, f"Expected exit 2 for {argv}: {err_msg}")
                self.assertEqual(out_err, "")
                self.assertTrue(err_msg.strip(), argv)
            self.assertEqual(state.catalog_queries, [])
            self.assertEqual(state.search_requests, [])

            # 2. catalog forwards --scope and --province and renders jurisdiction/province info
            code_cat_json, out_cat_json, err_cat_json = _run_captured(
                [
                    "catalog",
                    "--base-url",
                    base_url,
                    "--scope",
                    "provincial",
                    "--province",
                    "ha-noi",
                    "--json",
                ],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_cat_json, 0, err_cat_json)
            self.assertEqual(
                state.catalog_queries[0],
                {"scope": ["provincial"], "province": ["ha-noi"]},
            )
            self.assertEqual(
                json.loads(out_cat_json)["items"][0]["province_code"], "ha-noi"
            )

            code_cat_txt, out_cat_txt, err_cat_txt = _run_captured(
                [
                    "catalog",
                    "--base-url",
                    base_url,
                    "--scope",
                    "provincial",
                    "--province",
                    "Thành phố Hà Nội",
                ],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_cat_txt, 0, err_cat_txt)
            self.assertEqual(
                state.catalog_queries[1],
                {"scope": ["provincial"], "province": ["Thành phố Hà Nội"]},
            )
            self.assertIn("Scopes: Địa phương (provincial): 1", out_cat_txt)
            self.assertIn("Provinces: Thành phố Hà Nội (ha-noi): 1", out_cat_txt)
            self.assertIn(
                "Jurisdiction: provincial | Province: Thành phố Hà Nội (ha-noi)",
                out_cat_txt,
            )

            # 3. search forwards --scope and --province and renders jurisdiction/province info
            code_search_json, out_search_json, err_search_json = _run_captured(
                [
                    "search",
                    "lệ phí",
                    "--base-url",
                    base_url,
                    "--scope",
                    "all",
                    "--province",
                    "ha-noi",
                    "--json",
                ],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_search_json, 0, err_search_json)
            self.assertEqual(
                state.search_requests[0],
                {"query": "lệ phí", "scope": "all", "province": "ha-noi"},
            )
            self.assertEqual(
                json.loads(out_search_json)["evidence"][0]["province_code"], "ha-noi"
            )

            code_search_txt, out_search_txt, err_search_txt = _run_captured(
                [
                    "search",
                    "lệ phí",
                    "--base-url",
                    base_url,
                    "--scope",
                    "provincial",
                    "--province",
                    "ha-noi",
                ],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_search_txt, 0, err_search_txt)
            self.assertIn(
                "Jurisdiction: provincial | Province: Thành phố Hà Nội (ha-noi)",
                out_search_txt,
            )
        finally:
            server.shutdown()
            server.server_close()

    def test_search_subcommand_advanced_filters_and_validation(self) -> None:
        api_key = "dos_sk_" + "search_adv_secret_123456"
        server, state, base_url = _start_mock_server(api_key)
        try:
            # 1. Invalid filter flags fail cleanly with exit 2, zero HTTP calls, and secret redaction
            invalid_invocations = [
                ["search", "thuế", "--base-url", base_url, "--api-key", api_key, "--doc-type", "invalid_doc_type"],
                ["search", "thuế", "--base-url", base_url, "--api-key", api_key, "--doc-type", ""],
                ["search", "thuế", "--base-url", base_url, "--api-key", api_key, "--status", "invalid_status"],
                ["search", "thuế", "--base-url", base_url, "--api-key", api_key, "--search-in", "body"],
                ["search", "thuế", "--base-url", base_url, "--api-key", api_key, "--issuer", ""],
                ["search", "thuế", "--base-url", base_url, "--api-key", api_key, "--issuer", "   "],
                ["search", "thuế", "--base-url", base_url, "--api-key", api_key, "--issuer", "x" * 121],
                ["search", "thuế", "--base-url", base_url, "--api-key", api_key, "--year", "1944"],
                ["search", "thuế", "--base-url", base_url, "--api-key", api_key, "--year", "2101"],
                ["search", "thuế", "--base-url", base_url, "--api-key", api_key, "--year", "not-a-year"],
            ]
            for argv in invalid_invocations:
                code_err, out_err, err_msg = _run_captured(argv)
                self.assertEqual(code_err, 2, f"Expected exit 2 for {argv}: {err_msg}")
                self.assertEqual(out_err, "")
                self.assertTrue(err_msg.strip(), argv)
                self.assertNotIn(api_key, err_msg)
            self.assertEqual(state.search_requests, [])

            # 2. Full 5-filter forwarding + issuer trimming
            code_full, out_full, err_full = _run_captured(
                [
                    "search",
                    "hóa đơn điện tử",
                    "--base-url",
                    base_url,
                    "--doc-type",
                    "nghi_dinh",
                    "--status",
                    "effective",
                    "--issuer",
                    "  Chính phủ  ",
                    "--year",
                    "2020",
                    "--search-in",
                    "title",
                    "--json",
                ],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_full, 0, err_full)
            self.assertEqual(
                state.search_requests[0],
                {
                    "query": "hóa đơn điện tử",
                    "doc_type": "nghi_dinh",
                    "status": "effective",
                    "issuer": "Chính phủ",
                    "year": 2020,
                    "search_in": "title",
                },
            )
            self.assertNotIn(api_key, out_full + err_full)

            # 3. Boundary checks: year=1945/2100, issuer length=120, all enum values
            max_issuer = "B" * 120
            code_min_year, _, err_min_year = _run_captured(
                [
                    "search",
                    "hiến pháp",
                    "--base-url",
                    base_url,
                    "--doc-type",
                    "hien_phap",
                    "--status",
                    "expired",
                    "--issuer",
                    max_issuer,
                    "--year",
                    "1945",
                    "--search-in",
                    "number",
                    "--json",
                ],
                env={"DOS_API_KEY": api_key},
            )
            self.assertEqual(code_min_year, 0, err_min_year)
            self.assertEqual(
                state.search_requests[1],
                {
                    "query": "hiến pháp",
                    "doc_type": "hien_phap",
                    "status": "expired",
                    "issuer": max_issuer,
                    "year": 1945,
                    "search_in": "number",
                },
            )

            for doc_type in get_args(CatalogDocTypeInput):
                code_dt, _, err_dt = _run_captured(
                    [
                        "search",
                        "thuế",
                        "--base-url",
                        base_url,
                        "--doc-type",
                        doc_type,
                        "--year",
                        "2100",
                        "--search-in",
                        "content",
                        "--json",
                    ],
                    env={"DOS_API_KEY": api_key},
                )
                self.assertEqual(code_dt, 0, f"doc_type={doc_type}: {err_dt}")
            self.assertEqual(
                [r["doc_type"] for r in state.search_requests[2:]],
                list(get_args(CatalogDocTypeInput)),
            )

            for status in get_args(EffectivenessStatus):
                code_st, _, err_st = _run_captured(
                    [
                        "search",
                        "thuế",
                        "--base-url",
                        base_url,
                        "--status",
                        status,
                        "--search-in",
                        "all",
                        "--json",
                    ],
                    env={"DOS_API_KEY": api_key},
                )
                self.assertEqual(code_st, 0, f"status={status}: {err_st}")
            for search_in in get_args(SearchInScope):
                code_si, _, err_si = _run_captured(
                    [
                        "search",
                        "thuế",
                        "--base-url",
                        base_url,
                        "--search-in",
                        search_in,
                        "--json",
                    ],
                    env={"DOS_API_KEY": api_key},
                )
                self.assertEqual(code_si, 0, f"search_in={search_in}: {err_si}")
        finally:
            server.shutdown()
            server.server_close()


class VerifyWebhookCliTests(unittest.TestCase):
    def test_verify_webhook_body_file_custom_secret_and_failures(self) -> None:
        secret = "whsec_cli_verify_secret_1234567890"
        now = 1_765_000_000
        body_text = '{"event_type":"legal.wiki.stale","title":"Hóa đơn điện tử"}'
        delivery_id = "01950000-0000-7000-8000-000000000777"
        signed = sign_webhook_payload(
            secret, body_text, timestamp_sec=now, delivery_id=delivery_id
        )

        # 1. Valid --body without --delivery-id (--json)
        code_ok, out_ok, err_ok = _run_captured(
            [
                "verify-webhook",
                "--signature",
                signed.signature,
                "--timestamp",
                str(now),
                "--body",
                body_text,
                "--json",
            ],
            env={"DOS_LEGAL_WEBHOOK_SECRET": secret},
            now_seconds=now + 10,
        )
        self.assertEqual(code_ok, 0, err_ok)
        res_ok = json.loads(out_ok)
        self.assertTrue(res_ok["valid"])
        self.assertEqual(res_ok["timestamp"], now)
        self.assertNotIn(secret, out_ok + err_ok)

        # 2. Valid --body-file with custom --secret-env and --delivery-id
        with tempfile.TemporaryDirectory() as tmp:
            body_path = Path(tmp) / "webhook.json"
            body_path.write_bytes(body_text.encode("utf-8"))

            code_file, out_file, err_file = _run_captured(
                [
                    "verify-webhook",
                    "--signature",
                    signed.signature,
                    "--timestamp",
                    str(now),
                    "--delivery-id",
                    delivery_id,
                    "--body-file",
                    str(body_path),
                    "--secret-env",
                    "CUSTOM_WH_SECRET",
                    "--tolerance",
                    "60",
                ],
                env={"CUSTOM_WH_SECRET": secret},
                now_seconds=now + 30,
            )
            self.assertEqual(code_file, 0, err_file)
            self.assertIn("VALID", out_file)
            self.assertIn(delivery_id, out_file)
            self.assertNotIn(secret, out_file + err_file)

        # 3. Tampered body fails with WEBHOOK_SIGNATURE_INVALID
        code_bad, out_bad, _ = _run_captured(
            [
                "verify-webhook",
                "--signature",
                signed.signature,
                "--timestamp",
                str(now),
                "--body",
                body_text + " ",
                "--json",
            ],
            env={"DOS_LEGAL_WEBHOOK_SECRET": secret},
            now_seconds=now,
        )
        self.assertEqual(code_bad, 1)
        res_bad = json.loads(out_bad)
        self.assertFalse(res_bad["valid"])
        self.assertEqual(res_bad["code"], "WEBHOOK_SIGNATURE_INVALID")
        self.assertEqual(res_bad["reason"], "signature_mismatch")
        self.assertNotIn(secret, out_bad)

        # 4. Expired timestamp fails with WEBHOOK_REPLAY_EXPIRED
        old_ts = now - 600
        old_sig = compute_webhook_signature(secret, old_ts, body_text)
        code_exp, out_exp, _ = _run_captured(
            [
                "verify-webhook",
                "--signature",
                old_sig,
                "--timestamp",
                str(old_ts),
                "--body",
                body_text,
                "--tolerance",
                "300",
                "--json",
            ],
            env={"DOS_LEGAL_WEBHOOK_SECRET": secret},
            now_seconds=now,
        )
        self.assertEqual(code_exp, 1)
        res_exp = json.loads(out_exp)
        self.assertFalse(res_exp["valid"])
        self.assertEqual(res_exp["code"], "WEBHOOK_REPLAY_EXPIRED")

        # 5. Missing secret env / missing body file / negative tolerance fail cleanly
        code_no_env, _, err_no_env = _run_captured(
            [
                "verify-webhook",
                "--signature",
                signed.signature,
                "--timestamp",
                str(now),
                "--body",
                body_text,
            ]
        )
        self.assertEqual(code_no_env, 1)
        self.assertIn("DOS_LEGAL_WEBHOOK_SECRET", err_no_env)

        code_no_file, _, err_no_file = _run_captured(
            [
                "verify-webhook",
                "--signature",
                signed.signature,
                "--timestamp",
                str(now),
                "--body-file",
                "/nonexistent/path/webhook.json",
            ],
            env={"DOS_LEGAL_WEBHOOK_SECRET": secret},
        )
        self.assertEqual(code_no_file, 1)
        self.assertIn("unable to read --body-file", err_no_file)
        self.assertNotIn(secret, err_no_file)

        code_neg_tol, _, err_neg_tol = _run_captured(
            [
                "verify-webhook",
                "--signature",
                signed.signature,
                "--timestamp",
                str(now),
                "--body",
                body_text,
                "--tolerance",
                "-1",
            ],
            env={"DOS_LEGAL_WEBHOOK_SECRET": secret},
        )
        self.assertEqual(code_neg_tol, 1)
        self.assertIn("non-negative integer", err_neg_tol)

    def test_subprocess_e2e_against_loopback_server(self) -> None:
        sdk_root = Path(__file__).resolve().parents[1]
        api_key = "dos_sk_" + "subproc_e2e_secret_12345"
        secret = "whsec_subproc_e2e_secret_1234567890"
        server, _, base_url = _start_mock_server(api_key)
        env = {
            **os.environ,
            "PYTHONPATH": str(sdk_root / "src"),
            "DOS_API_KEY": api_key,
            "DOS_LEGAL_WEBHOOK_SECRET": secret,
        }
        try:
            proc_doc = subprocess.run(
                [
                    sys.executable,
                    "-m",
                    "dos_law",
                    "doctor",
                    "--base-url",
                    base_url,
                    "--mcp-url",
                    f"{base_url}/mcp",
                    "--json",
                ],
                cwd=str(sdk_root),
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc_doc.returncode, 0, proc_doc.stderr)
            self.assertTrue(json.loads(proc_doc.stdout)["ok"])
            self.assertNotIn(api_key, proc_doc.stdout + proc_doc.stderr)

            proc_cat = subprocess.run(
                [
                    sys.executable,
                    "-m",
                    "dos_law",
                    "catalog",
                    "--base-url",
                    base_url,
                    "--domain",
                    "tax",
                    "--json",
                ],
                cwd=str(sdk_root),
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc_cat.returncode, 0, proc_cat.stderr)
            self.assertEqual(
                json.loads(proc_cat.stdout)["items"][0]["doc_number"],
                "123/2020/ND-CP",
            )

            now_ts = int(time.time())
            payload = '{"event_type":"legal.wiki.stale"}'
            sig = compute_webhook_signature(secret, now_ts, payload)
            proc_wh = subprocess.run(
                [
                    sys.executable,
                    "-m",
                    "dos_law",
                    "verify-webhook",
                    "--signature",
                    sig,
                    "--timestamp",
                    str(now_ts),
                    "--body",
                    payload,
                    "--json",
                ],
                cwd=str(sdk_root),
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc_wh.returncode, 0, proc_wh.stderr)
            self.assertTrue(json.loads(proc_wh.stdout)["valid"])
            self.assertNotIn(secret, proc_wh.stdout + proc_wh.stderr)
        finally:
            server.shutdown()
            server.server_close()


class TestHsCli(unittest.TestCase):
    def _never_transport(self, *args: Any, **kwargs: Any) -> Any:
        raise AssertionError("Offline mode must not perform network I/O")

    def test_hs_help_and_normalize_offline(self) -> None:
        out = io.StringIO()
        err = io.StringIO()
        rc = run_cli(["hs", "--help"], env={}, stdout=out, stderr=err, transport=self._never_transport)
        self.assertEqual(rc, 0)
        self.assertIn("--normalize", out.getvalue())
        self.assertIn("search", out.getvalue())
        self.assertIn("detail", out.getvalue())
        self.assertIn("calc", out.getvalue())

        # Valid plain normalize
        out = io.StringIO()
        err = io.StringIO()
        rc = run_cli(
            ["hs", "--normalize", "8471.30.20"],
            env={},
            stdout=out,
            stderr=err,
            transport=self._never_transport,
        )
        self.assertEqual(rc, 0, err.getvalue())
        self.assertEqual(out.getvalue().strip(), "84713020")

        # Valid JSON normalize
        out = io.StringIO()
        err = io.StringIO()
        rc = run_cli(
            ["hs", "--normalize", " 8471 30 ", "--json"],
            env={},
            stdout=out,
            stderr=err,
            transport=self._never_transport,
        )
        self.assertEqual(rc, 0, err.getvalue())
        parsed = json.loads(out.getvalue())
        self.assertTrue(parsed["valid"])
        self.assertEqual(parsed["code"], "847130")
        self.assertEqual(parsed["code_formatted"], "8471.30")
        self.assertEqual(parsed["level"], 6)
        self.assertEqual(parsed["chapter"], "84")

        # Invalid HS codes (Unicode digits, letters, traversal, slash, odd length, empty)
        for bad in ("٨٤٧١٣٠٢٠", "8471AB20", "84..71", "8471/30", "847", ""):
            out = io.StringIO()
            err = io.StringIO()
            rc = run_cli(
                ["hs", "--normalize", bad],
                env={},
                stdout=out,
                stderr=err,
                transport=self._never_transport,
            )
            self.assertEqual(rc, 1, f"expected exit 1 for {bad!r}")
            self.assertIn("invalid HS code", err.getvalue())

            out_j = io.StringIO()
            err_j = io.StringIO()
            rc_j = run_cli(
                ["hs", "--normalize", bad, "--json"],
                env={},
                stdout=out_j,
                stderr=err_j,
                transport=self._never_transport,
            )
            self.assertEqual(rc_j, 1)
            jdata = json.loads(out_j.getvalue())
            self.assertFalse(jdata["valid"])
            self.assertIsNone(jdata["code"])

    def test_hs_search_detail_calc_mock_and_validation(self) -> None:
        # search --mock --json
        out = io.StringIO()
        err = io.StringIO()
        rc = run_cli(
            [
                "hs",
                "search",
                "laptop",
                "--chapter",
                "84",
                "--level",
                "8",
                "--regime",
                "EVFTA",
                "--as-of",
                "2026-12-21",
                "--page",
                "1",
                "--limit",
                "10",
                "--mock",
                "--json",
            ],
            env={},
            stdout=out,
            stderr=err,
            transport=self._never_transport,
        )
        self.assertEqual(rc, 0, err.getvalue())
        sdata = json.loads(out.getvalue())
        self.assertEqual(sdata["total"], 1)
        self.assertEqual(sdata["items"][0]["code"], "84713020")
        self.assertEqual(sdata["items"][0]["valid_range"], ["2023-07-15", None])

        # search --mock plain text
        out = io.StringIO()
        err = io.StringIO()
        rc = run_cli(
            ["hs", "search", "coffee", "--mock"],
            env={},
            stdout=out,
            stderr=err,
            transport=self._never_transport,
        )
        self.assertEqual(rc, 0, err.getvalue())
        self.assertIn("0901.21.10", out.getvalue())

        # detail --mock --json
        out = io.StringIO()
        err = io.StringIO()
        rc = run_cli(
            ["hs", "detail", "8471.30.20", "--regime", "EVFTA", "--as-of", "2026-12-21", "--mock", "--json"],
            env={},
            stdout=out,
            stderr=err,
            transport=self._never_transport,
        )
        self.assertEqual(rc, 0, err.getvalue())
        ddata = json.loads(out.getvalue())
        self.assertEqual(ddata["code"], "84713020")
        self.assertEqual(ddata["valid_range"], ["2023-07-15", None])
        self.assertEqual(ddata["rates"][0]["regime"], "EVFTA")
        self.assertEqual(ddata["rates"][0]["valid_range"], ["2026-01-01", "2026-12-31"])

        # detail --regime NORMAL consistency & null best_preferential_rate
        out = io.StringIO()
        err = io.StringIO()
        rc = run_cli(
            ["hs", "detail", "87032351", "--regime", "NORMAL", "--mock", "--json"],
            env={},
            stdout=out,
            stderr=err,
            transport=self._never_transport,
        )
        self.assertEqual(rc, 0, err.getvalue())
        ndata = json.loads(out.getvalue())
        self.assertEqual(ndata["rates"][0]["rate_pct"], 68)
        self.assertIsNone(ndata["best_preferential_rate"])

        # detail --mock plain text
        out = io.StringIO()
        err = io.StringIO()
        rc = run_cli(
            ["hs", "detail", "8471.30.20", "--mock"],
            env={},
            stdout=out,
            stderr=err,
            transport=self._never_transport,
        )
        self.assertEqual(rc, 0, err.getvalue())
        self.assertIn("Tariff Rates:", out.getvalue())
        self.assertIn("EVFTA: 0%", out.getvalue())

        # detail invalid code
        out = io.StringIO()
        err = io.StringIO()
        rc = run_cli(
            ["hs", "detail", "84..71", "--mock"],
            env={},
            stdout=out,
            stderr=err,
            transport=self._never_transport,
        )
        self.assertEqual(rc, 1)
        self.assertIn("invalid HS code", err.getvalue())

        # calc --mock --json (USD with exchange rate)
        out = io.StringIO()
        err = io.StringIO()
        rc = run_cli(
            [
                "hs",
                "calc",
                "8471.30.20",
                "--cif",
                "1000",
                "--currency",
                "USD",
                "--exchange-rate",
                "25400",
                "--regime",
                "EVFTA",
                "--vat",
                "10",
                "--sct",
                "0",
                "--as-of",
                "2026-12-21",
                "--mock",
                "--json",
            ],
            env={},
            stdout=out,
            stderr=err,
            transport=self._never_transport,
        )
        self.assertEqual(rc, 0, err.getvalue())
        cdata = json.loads(out.getvalue())
        self.assertEqual(cdata["hs_code"], "84713020")
        self.assertEqual(cdata["cif_value_vnd"], 25400000)
        self.assertEqual(cdata["vat_rate_text"], "10%")
        self.assertEqual(cdata["vat_vnd"], 2540000)
        self.assertEqual(cdata["landed_cost_vnd"], 27940000)

        # calc --mock plain text
        out = io.StringIO()
        err = io.StringIO()
        rc = run_cli(
            ["hs", "calc", "8471.30.20", "--cif", "10000000", "--mock"],
            env={},
            stdout=out,
            stderr=err,
            transport=self._never_transport,
        )
        self.assertEqual(rc, 0, err.getvalue())
        self.assertIn("Landed Cost: 11000000 VND", out.getvalue())
        self.assertIn("Notes: Offline mock calculation", out.getvalue())

        # calc USD missing --exchange-rate must fail
        out = io.StringIO()
        err = io.StringIO()
        rc = run_cli(
            ["hs", "calc", "8471.30.20", "--cif", "1000", "--currency", "USD", "--mock", "--json"],
            env={},
            stdout=out,
            stderr=err,
            transport=self._never_transport,
        )
        self.assertEqual(rc, 1)
        self.assertIn("--exchange-rate is required", err.getvalue())

        # calc invalid HS code must fail
        out = io.StringIO()
        err = io.StringIO()
        rc = run_cli(
            ["hs", "calc", "BADCODE", "--cif", "1000000", "--mock"],
            env={},
            stdout=out,
            stderr=err,
            transport=self._never_transport,
        )
        self.assertEqual(rc, 1)
        self.assertIn("invalid HS code", err.getvalue())

    def test_hs_live_loopback_http_server(self) -> None:
        api_key = "dos_sk_live_py_hs_cli_secret_123456"
        seen: list[dict[str, Any]] = []

        class _HsHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def do_GET(self) -> None:
                parsed = urllib.parse.urlsplit(self.path)
                seen.append(
                    {
                        "method": "GET",
                        "path": parsed.path,
                        "query": parsed.query,
                        "auth": self.headers.get("Authorization"),
                    }
                )
                if parsed.path == "/hs-codes":
                    payload = {
                        "items": [
                            {
                                "code": "84713020",
                                "code_formatted": "8471.30.20",
                                "parent_code": "847130",
                                "level": 8,
                                "chapter": "84",
                                "description_vi": "Máy tính xách tay",
                                "description_en": "Laptops",
                                "unit_vi": "Chiếc",
                                "unit_en": "Unit",
                                "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
                                "source_url": "https://customs.gov.vn/index.jsp?pageId=5281",
                                "valid_range": ["2023-07-15", None],
                                "mfn_rate_pct": 0,
                                "mfn_rate_text": "0%",
                                "updated_at": "2026-12-20T00:00:00.000Z",
                            }
                        ],
                        "total": 1,
                        "page": 1,
                        "limit": 5,
                        "as_of": "2026-12-21",
                    }
                    body = json.dumps(payload).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return

                if parsed.path == "/hs-codes/84713020":
                    payload = {
                        "code": "84713020",
                        "code_formatted": "8471.30.20",
                        "parent_code": "847130",
                        "level": 8,
                        "chapter": "84",
                        "description_vi": "Máy tính xách tay",
                        "description_en": "Laptops",
                        "unit_vi": "Chiếc",
                        "unit_en": "Unit",
                        "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
                        "source_url": "https://customs.gov.vn/index.jsp?pageId=5281",
                        "valid_range": ["2023-07-15", None],
                        "updated_at": "2026-12-20T00:00:00.000Z",
                        "as_of": "2026-12-21",
                        "breadcrumb": [],
                        "children": [],
                        "rates": [],
                    }
                    body = json.dumps(payload).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return

                err_body = json.dumps(
                    {"error": {"code": "NOT_FOUND", "message": f"Not found for {api_key}"}}
                ).encode("utf-8")
                self.send_response(404)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(err_body)))
                self.end_headers()
                self.wfile.write(err_body)

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length) if length > 0 else b"{}"
                req_json = json.loads(raw.decode("utf-8"))
                seen.append(
                    {
                        "method": "POST",
                        "path": self.path,
                        "auth": self.headers.get("Authorization"),
                        "body": req_json,
                    }
                )
                payload = {
                    "hs_code": "84713020",
                    "code_formatted": "8471.30.20",
                    "description_vi": "Máy tính xách tay",
                    "regime": "EVFTA",
                    "co_form": "EUR.1 / REX",
                    "as_of": "2026-12-21",
                    "cif_value": 1000,
                    "currency": "USD",
                    "exchange_rate_vnd": 25400,
                    "cif_value_vnd": 25400000,
                    "import_duty_rate_pct": 0,
                    "import_duty_rate_text": "0%",
                    "import_duty_vnd": 0,
                    "sct_rate_pct": 0,
                    "sct_vnd": 0,
                    "vat_rate_pct": 10,
                    "vat_rate_text": "10%",
                    "vat_vnd": 2540000,
                    "total_tax_vnd": 2540000,
                    "landed_cost_vnd": 27940000,
                    "source_doc_uri": "vn/nd/2022/116-2022-nd-cp",
                    "notes": None,
                }
                body = json.dumps(payload).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        server = ThreadingHTTPServer(("127.0.0.1", 0), _HsHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            base_url = f"http://127.0.0.1:{server.server_address[1]}"

            # 1. Live search
            out = io.StringIO()
            err = io.StringIO()
            rc = run_cli(
                ["hs", "search", "laptop", "--chapter", "84", "--limit", "5", "--base-url", base_url, "--json"],
                env={"DOS_API_KEY": api_key},
                stdout=out,
                stderr=err,
            )
            self.assertEqual(rc, 0, err.getvalue())
            self.assertEqual(json.loads(out.getvalue())["items"][0]["code"], "84713020")

            # 2. Live detail
            out = io.StringIO()
            err = io.StringIO()
            rc = run_cli(
                ["hs", "detail", "8471.30.20", "--regime", "EVFTA", "--base-url", base_url, "--json"],
                env={"DOS_API_KEY": api_key},
                stdout=out,
                stderr=err,
            )
            self.assertEqual(rc, 0, err.getvalue())
            self.assertEqual(json.loads(out.getvalue())["code"], "84713020")

            # 3. Live calc
            out = io.StringIO()
            err = io.StringIO()
            rc = run_cli(
                [
                    "hs",
                    "calc",
                    "8471.30.20",
                    "--cif",
                    "1000",
                    "--currency",
                    "USD",
                    "--exchange-rate",
                    "25400",
                    "--regime",
                    "EVFTA",
                    "--base-url",
                    base_url,
                    "--json",
                ],
                env={"DOS_API_KEY": api_key},
                stdout=out,
                stderr=err,
            )
            self.assertEqual(rc, 0, err.getvalue())
            self.assertEqual(json.loads(out.getvalue())["landed_cost_vnd"], 27940000)

            # 4. Secret redaction on 404
            out = io.StringIO()
            err = io.StringIO()
            rc = run_cli(
                ["hs", "detail", "99999999", "--base-url", base_url],
                env={"DOS_API_KEY": api_key},
                stdout=out,
                stderr=err,
            )
            self.assertEqual(rc, 1)
            self.assertNotIn(api_key, out.getvalue() + err.getvalue())

            self.assertEqual(seen[0]["path"], "/hs-codes")
            self.assertEqual(seen[0]["auth"], f"Bearer {api_key}")
            self.assertEqual(seen[1]["path"], "/hs-codes/84713020")
            self.assertEqual(seen[2]["method"], "POST")
            self.assertEqual(seen[2]["path"], "/hs-codes/calculate")
            self.assertEqual(seen[2]["body"]["hs_code"], "84713020")
            self.assertEqual(seen[2]["body"]["exchange_rate_vnd"], 25400.0)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
