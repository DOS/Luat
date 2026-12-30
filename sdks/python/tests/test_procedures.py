from __future__ import annotations

import asyncio
import http.server
import io
import json
import threading
import unittest
import urllib.parse
from typing import Any, Mapping, get_args

import dos_law
from dos_law import (
    DVCQG_SOURCE_URL_PREFIX,
    EXPECTED_MCP_TOOL_NAMES,
    PROCEDURE_DRIFT_SEVERITIES,
    PROCEDURE_LEVELS,
    PROCEDURES_MCP_TOOL_NAMES,
    PROCEDURES_TOOL_DEFINITIONS,
    AsyncDosLawClient,
    AsyncDosLawMcpClient,
    DosLawClient,
    DosLawMcpClient,
    HttpResponse,
    ProcedureAttachment,
    ProcedureDetail,
    ProcedureDriftSeverity,
    ProcedureExecutionCase,
    ProcedureExecutionMethod,
    ProcedureExecutionStep,
    ProcedureFee,
    ProcedureLegalBasis,
    ProcedureLevel,
    ProcedureNamedRef,
    ProcedurePagination,
    ProcedureProfileAttachmentRef,
    ProcedureProfileComponent,
    ProcedureSearchFilters,
    ProcedureSearchInput,
    ProcedureSearchResponse,
    ProcedureSummary,
    async_execute_law_tool,
    execute_law_tool,
    get_law_tool_definitions,
    is_valid_dvcqg_source_url,
    is_valid_procedure_code_or_slug,
    run_mcp_test,
    to_anthropic_tools,
    to_gemini_tools,
    to_openai_tools,
)
from dos_law.cli import run_cli

SAMPLE_PROCEDURE_SUMMARY: ProcedureSummary = {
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

SAMPLE_PROCEDURE_DETAIL: ProcedureDetail = {
    **SAMPLE_PROCEDURE_SUMMARY,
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
            "fees": [
                {
                    "type": "FEE",
                    "value": 0,
                    "currency_name": "VNĐ",
                    "description": "Miễn phí",
                }
            ],
        }
    ],
    "execution_steps": [
        {
            "step_order": 1,
            "name": "Nộp hồ sơ",
            "description": "Nộp hồ sơ trực tuyến trên DVCQG",
        }
    ],
    "execution_cases": [
        {
            "name": "Đăng ký mới",
            "profile_components": [
                {
                    "profile_component_id": "comp-1",
                    "code": "HS-01",
                    "name": "Giấy đề nghị đăng ký doanh nghiệp",
                    "original_qty": 1,
                    "copy_qty": 0,
                    "required": True,
                    "attachments": [
                        {"id": "att-1", "file_name": "giay-de-nghi.docx"}
                    ],
                }
            ],
        }
    ],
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
            "effectiveness_status": "effective",
            "is_partially_repealed": False,
            "drift_alert": False,
            "drift_severity": None,
            "drift_message": None,
        }
    ],
    "attachments": [
        {
            "id": "01960000-0000-7000-8000-000000000301",
            "dvcqg_file_id": "f-001",
            "file_name": "mau-01.docx",
            "component_name": "Giấy đề nghị đăng ký doanh nghiệp",
            "case_name": "Đăng ký mới",
            "storage_uri": "https://dichvucong.gov.vn/p/home/mau-01.docx",
            "mime_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "byte_size": 12345,
            "ordinal": 0,
        }
    ],
    "as_of_date": "2026-12-23",
    "content_sha256": "a" * 64,
}

SAMPLE_PROCEDURE_SEARCH_RESPONSE: ProcedureSearchResponse = {
    "items": [SAMPLE_PROCEDURE_SUMMARY],
    "pagination": {
        "page": 1,
        "page_size": 20,
        "total_items": 1,
        "total_pages": 1,
    },
    "filters": {
        "q": "doanh nghiệp",
        "level": "ministry",
        "agency_code": "G12",
        "category": None,
        "full_process": True,
    },
}


class ProceduresConstantsAndValidatorsTests(unittest.TestCase):
    def test_constants_and_type_exports(self) -> None:
        self.assertEqual(PROCEDURE_LEVELS, ("ministry", "province", "ward"))
        self.assertEqual(get_args(ProcedureLevel), PROCEDURE_LEVELS)
        self.assertEqual(
            PROCEDURE_DRIFT_SEVERITIES,
            ("expired", "partially_repealed", "amended", "not_yet_effective"),
        )
        self.assertEqual(get_args(ProcedureDriftSeverity), PROCEDURE_DRIFT_SEVERITIES)
        self.assertEqual(DVCQG_SOURCE_URL_PREFIX, "https://dichvucong.gov.vn/")
        self.assertEqual(
            PROCEDURES_MCP_TOOL_NAMES, ("search_procedures", "get_procedure")
        )
        self.assertEqual(len(PROCEDURES_TOOL_DEFINITIONS), 2)
        for name in (
            "PROCEDURE_LEVELS",
            "PROCEDURE_DRIFT_SEVERITIES",
            "DVCQG_SOURCE_URL_PREFIX",
            "PROCEDURES_MCP_TOOL_NAMES",
            "PROCEDURES_TOOL_DEFINITIONS",
            "is_valid_procedure_code_or_slug",
            "is_valid_dvcqg_source_url",
        ):
            self.assertIn(name, dos_law.__all__)
        # TypedDict references remain importable
        for cls in (
            ProcedureNamedRef,
            ProcedureFee,
            ProcedureExecutionMethod,
            ProcedureExecutionStep,
            ProcedureProfileAttachmentRef,
            ProcedureProfileComponent,
            ProcedureExecutionCase,
            ProcedureAttachment,
            ProcedureLegalBasis,
            ProcedureSummary,
            ProcedureDetail,
            ProcedurePagination,
            ProcedureSearchFilters,
            ProcedureSearchResponse,
            ProcedureSearchInput,
        ):
            self.assertTrue(cls is not None)

    def test_is_valid_procedure_code_or_slug(self) -> None:
        for valid in (
            "2.002043.H26",
            "1.000123",
            "1.001234.000.00.00.H26",
            "dang-ky-thanh-lap-doanh-nghiep",
            "  2.002043.H26  ",
            "a",
            "A_1-b.2",
            "a" * 200,
        ):
            self.assertTrue(
                is_valid_procedure_code_or_slug(valid), f"Expected valid: {valid!r}"
            )

        for invalid in (
            "",
            "   ",
            ".",
            "..",
            "...",
            "---",
            "___",
            "._-",
            ".leading",
            "_leading",
            "-leading",
            "1..2",
            "2.002043/extra",
            "2.002043\\extra",
            "foo..bar",
            "../etc/passwd",
            "2.002043\n",
            "2.002043\x00",
            "đăng-ký",
            "a" * 201,
            "has space",
            "code?q=1",
            "code#frag",
        ):
            self.assertFalse(
                is_valid_procedure_code_or_slug(invalid),
                f"Expected invalid: {invalid!r}",
            )
        self.assertFalse(is_valid_procedure_code_or_slug(None))  # type: ignore[arg-type]
        self.assertFalse(is_valid_procedure_code_or_slug(123))  # type: ignore[arg-type]

    def test_is_valid_dvcqg_source_url(self) -> None:
        self.assertTrue(
            is_valid_dvcqg_source_url(
                "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26"
            )
        )
        self.assertTrue(is_valid_dvcqg_source_url("https://dichvucong.gov.vn/"))
        for bad in (
            "",
            "http://dichvucong.gov.vn/p/home",
            "https://dichvucong.gov.vn.evil.com/p/home",
            "https://sub.dichvucong.gov.vn/p/home",
            "https://dichvucong.gov.vn@evil.com/p/home",
            "https://dichvucong.gov.vn:8443/p/home",
            "https://dichvucong.gov.vn/p/home with space",
            "https://dichvucong.gov.vn/p/home\n",
            "https://dichvucong.gov.vn/" + "a" * 2100,
        ):
            self.assertFalse(is_valid_dvcqg_source_url(bad), f"Expected invalid: {bad!r}")
        self.assertFalse(is_valid_dvcqg_source_url(None))  # type: ignore[arg-type]


class ProceduresSyncClientTests(unittest.TestCase):
    def test_search_procedures_sends_expected_query_params(self) -> None:
        captured: list[tuple[str, str]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            captured.append((method, url))
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(SAMPLE_PROCEDURE_SEARCH_RESPONSE).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test", transport=transport)
        res = client.search_procedures(
            q="  doanh nghiệp  ",
            level="MINISTRY",
            agency_code=" G12 ",
            category=" Đăng ký doanh nghiệp ",
            full_process=True,
            page=2,
            page_size=50,
        )
        self.assertEqual(res["pagination"]["total_items"], 1)
        self.assertEqual(len(captured), 1)
        method, url = captured[0]
        self.assertEqual(method, "GET")
        parsed = urllib.parse.urlparse(url)
        self.assertEqual(parsed.path, "/v1/law/procedures")
        qs = urllib.parse.parse_qs(parsed.query)
        self.assertEqual(qs["q"], ["doanh nghiệp"])
        self.assertEqual(qs["level"], ["ministry"])
        self.assertEqual(qs["agency_code"], ["G12"])
        self.assertEqual(qs["category"], ["Đăng ký doanh nghiệp"])
        self.assertEqual(qs["full_process"], ["true"])
        self.assertEqual(qs["page"], ["2"])
        self.assertEqual(qs["page_size"], ["50"])

    def test_search_procedures_validation(self) -> None:
        client = DosLawClient(
            "dos_sk_test",
            transport=lambda *a: HttpResponse(200, {}, b"{}"),
        )
        with self.assertRaises(ValueError):
            client.search_procedures(q="   ")
        with self.assertRaises(ValueError):
            client.search_procedures(q="x" * 201)
        with self.assertRaises(ValueError):
            client.search_procedures(level="district")
        with self.assertRaises(ValueError):
            client.search_procedures(agency_code="   ")
        with self.assertRaises(ValueError):
            client.search_procedures(agency_code="G" * 65)
        with self.assertRaises(ValueError):
            client.search_procedures(category="   ")
        with self.assertRaises(ValueError):
            client.search_procedures(category="c" * 201)
        with self.assertRaises(ValueError):
            client.search_procedures(full_process="true")  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            client.search_procedures(page=0)
        with self.assertRaises(ValueError):
            client.search_procedures(page=1001)
        with self.assertRaises(ValueError):
            client.search_procedures(page=True)  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            client.search_procedures(page_size=0)
        with self.assertRaises(ValueError):
            client.search_procedures(page_size=51)
        with self.assertRaises(ValueError):
            client.search_procedures(page_size=False)  # type: ignore[arg-type]

    def test_get_procedure_preserves_case_and_supports_as_of_date(self) -> None:
        captured: list[tuple[str, str]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            captured.append((method, url))
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(SAMPLE_PROCEDURE_DETAIL).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test", transport=transport)
        detail = client.get_procedure(" 2.002043.H26 ", as_of_date="2026-06-01")
        self.assertEqual(detail["procedure_code"], "2.002043.H26")
        method, url = captured[0]
        self.assertEqual(method, "GET")
        parsed = urllib.parse.urlparse(url)
        self.assertEqual(parsed.path, "/v1/law/procedures/2.002043.H26")
        self.assertEqual(urllib.parse.parse_qs(parsed.query), {"as_of_date": ["2026-06-01"]})

    def test_get_procedure_validation(self) -> None:
        client = DosLawClient(
            "dos_sk_test",
            transport=lambda *a: HttpResponse(200, {}, b"{}"),
        )
        for bad in ("", ".", "..", "2.002043/extra", "foo..bar", "---"):
            with self.assertRaises(ValueError):
                client.get_procedure(bad)
        with self.assertRaises(ValueError):
            client.get_procedure("2.002043.H26", as_of_date="2026-13-01")

    def test_loopback_http_server_roundtrip(self) -> None:
        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def do_GET(self) -> None:  # noqa: N802
                parsed = urllib.parse.urlparse(self.path)
                if parsed.path == "/v1/law/procedures":
                    payload = json.dumps(SAMPLE_PROCEDURE_SEARCH_RESPONSE).encode("utf-8")
                elif parsed.path == "/v1/law/procedures/2.002043.H26":
                    payload = json.dumps(SAMPLE_PROCEDURE_DETAIL).encode("utf-8")
                else:
                    self.send_response(404)
                    self.end_headers()
                    return
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            client = DosLawClient(
                "dos_sk_loopback",
                base_url=f"http://127.0.0.1:{port}/v1/law",
            )
            search_res = client.search_procedures(q="doanh nghiệp", page_size=10)
            self.assertEqual(len(search_res["items"]), 1)
            detail_res = client.get_procedure("2.002043.H26", as_of_date="2026-12-23")
            self.assertEqual(detail_res["slug"], "dang-ky-thanh-lap-doanh-nghiep")
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5.0)


class ProceduresAsyncAndMcpTests(unittest.TestCase):
    def test_async_rest_client_search_and_get(self) -> None:
        captured: list[tuple[str, str]] = []

        async def async_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            captured.append((method, url))
            payload = (
                SAMPLE_PROCEDURE_DETAIL
                if "/procedures/2.002043.H26" in url
                else SAMPLE_PROCEDURE_SEARCH_RESPONSE
            )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(payload).encode("utf-8"),
            )

        async def run() -> None:
            async with AsyncDosLawClient("dos_sk_async", transport=async_transport) as client:
                search_res = await client.search_procedures(
                    q="doanh nghiệp", level="province", full_process=False, page_size=25
                )
                self.assertEqual(search_res["pagination"]["total_items"], 1)
                detail_res = await client.get_procedure(
                    "2.002043.H26", as_of_date="2026-06-01"
                )
                self.assertEqual(detail_res["procedure_code"], "2.002043.H26")

        asyncio.run(run())
        self.assertEqual(len(captured), 2)
        self.assertIn("level=province", captured[0][1])
        self.assertIn("full_process=false", captured[0][1])
        self.assertIn("page_size=25", captured[0][1])
        self.assertIn("/v1/law/procedures/2.002043.H26?as_of_date=2026-06-01", captured[1][1])

    def test_sync_and_async_mcp_wrappers(self) -> None:
        rpc_calls: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            req = json.loads(body.decode("utf-8")) if body else {}
            rpc_calls.append(req)
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": req.get("id"),
                        "result": {"content": [], "isError": False},
                    }
                ).encode("utf-8"),
            )

        mcp_sync = DosLawMcpClient("dos_sk_mcp", transport=transport)
        mcp_sync.search_procedures(q="khai sinh", level="ward", page_size=15)
        mcp_sync.get_procedure("1.004567", as_of_date="2026-01-15")

        async def run_async_mcp() -> None:
            async with AsyncDosLawMcpClient("dos_sk_mcp", transport=transport) as mcp_async:
                await mcp_async.search_procedures(agency_code="G12", full_process=True)
                await mcp_async.get_procedure("2.002043.H26")

        asyncio.run(run_async_mcp())

        self.assertEqual(len(rpc_calls), 4)
        self.assertEqual(rpc_calls[0]["params"]["name"], "search_procedures")
        self.assertEqual(
            rpc_calls[0]["params"]["arguments"],
            {"q": "khai sinh", "level": "ward", "page_size": 15},
        )
        self.assertEqual(rpc_calls[1]["params"]["name"], "get_procedure")
        self.assertEqual(
            rpc_calls[1]["params"]["arguments"],
            {"code_or_slug": "1.004567", "as_of_date": "2026-01-15"},
        )
        self.assertEqual(rpc_calls[2]["params"]["name"], "search_procedures")
        self.assertEqual(
            rpc_calls[2]["params"]["arguments"],
            {"agency_code": "G12", "full_process": True},
        )
        self.assertEqual(rpc_calls[3]["params"]["name"], "get_procedure")
        self.assertEqual(
            rpc_calls[3]["params"]["arguments"],
            {"code_or_slug": "2.002043.H26"},
        )

    def test_default_20_tool_list_unchanged_and_opt_in_procedures_hook(self) -> None:
        # Stage B #477: default exposes all 22 canonical tools; include_procedures=False opts out to 20
        self.assertEqual(len(EXPECTED_MCP_TOOL_NAMES), 26)
        self.assertEqual(len(get_law_tool_definitions()), 26)
        self.assertIn("search_procedures", EXPECTED_MCP_TOOL_NAMES)
        self.assertIn("get_procedure", EXPECTED_MCP_TOOL_NAMES)
        self.assertEqual(len(get_law_tool_definitions(include_procedures=False)), 24)

        # Opt-in include_procedures=True exposes 26 tools across all adapters
        all_with_proc = get_law_tool_definitions(include_procedures=True)
        self.assertEqual(len(all_with_proc), 26)
        names = [t["name"] for t in all_with_proc]
        self.assertIn("search_procedures", names)
        self.assertIn("get_procedure", names)
        self.assertEqual(len(to_openai_tools(include_procedures=True)), 26)
        self.assertEqual(len(to_anthropic_tools(include_procedures=True)), 26)
        self.assertEqual(
            len(to_gemini_tools(include_procedures=True)[0]["function_declarations"]),
            26,
        )

        # Sync & async execute_law_tool dispatch when opted in
        paths: list[str] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            paths.append(urllib.parse.urlparse(url).path)
            return HttpResponse(200, {"content-type": "application/json"}, b'{"ok": true}')

        client = DosLawClient("dos_sk_tool", transport=transport)
        with self.assertRaises(ValueError):
            execute_law_tool(
                client, "search_procedures", {"q": "khai sinh"}, include_procedures=False
            )
        execute_law_tool(
            client, "search_procedures", {"q": "khai sinh"}, include_procedures=True
        )
        execute_law_tool(
            client,
            "get_procedure",
            {"code_or_slug": "2.002043.H26"},
            include_procedures=True,
        )
        self.assertEqual(paths, ["/v1/law/procedures", "/v1/law/procedures/2.002043.H26"])

        async def run_async_exec() -> None:
            async with AsyncDosLawClient("dos_sk_tool", transport=transport) as aclient:
                await async_execute_law_tool(
                    aclient,
                    "get_procedure",
                    {"code_or_slug": "1.004567"},
                    include_procedures=True,
                )

        asyncio.run(run_async_exec())
        self.assertEqual(paths[-1], "/v1/law/procedures/1.004567")

        # Stage B #477: default enable_procedures=True -> 22 tools
        report_default = run_mcp_test(mock=True)
        self.assertTrue(report_default["ok"])
        self.assertEqual(report_default["tool_count"], 26)
        self.assertEqual(report_default["expected_tool_count"], 26)

        report_proc = run_mcp_test(
            mock=True,
            enable_procedures=True,
            tool="get_procedure",
            tool_args={"code_or_slug": "2.002043.H26"},
        )
        self.assertTrue(report_proc["ok"])
        self.assertEqual(report_proc["tool_count"], 26)
        self.assertEqual(report_proc["expected_tool_count"], 26)
        self.assertEqual(report_proc["missing_tools"], [])


class ProceduresCliTests(unittest.TestCase):
    def test_procedures_help_when_no_subcommand(self) -> None:
        out, err = io.StringIO(), io.StringIO()
        code = run_cli(["procedures"], env={}, stdout=out, stderr=err)
        self.assertEqual(code, 0)
        self.assertIn("search", out.getvalue())
        self.assertIn("detail", out.getvalue())

    def test_validate_code_text_and_json(self) -> None:
        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["procedures", "--validate-code", " 2.002043.H26 "],
            env={},
            stdout=out,
            stderr=err,
        )
        self.assertEqual(code, 0)
        self.assertEqual(out.getvalue().strip(), "2.002043.H26")

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["procedures", "--validate-code", "2.002043.H26", "--json"],
            env={},
            stdout=out,
            stderr=err,
        )
        self.assertEqual(code, 0)
        payload = json.loads(out.getvalue())
        self.assertTrue(payload["valid"])
        self.assertEqual(payload["code_or_slug"], "2.002043.H26")

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["procedures", "--validate-code", "../etc/passwd", "--json"],
            env={},
            stdout=out,
            stderr=err,
        )
        self.assertEqual(code, 1)
        bad_payload = json.loads(out.getvalue())
        self.assertFalse(bad_payload["valid"])
        self.assertIsNone(bad_payload["code_or_slug"])

        # Conflict with subcommand
        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["procedures", "--validate-code", "2.002043.H26", "search", "--mock"],
            env={},
            stdout=out,
            stderr=err,
        )
        self.assertEqual(code, 1)
        self.assertIn("cannot be combined", err.getvalue())

    def test_search_mock_text_json_and_filters(self) -> None:
        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["procedures", "search", "doanh nghiệp", "--level", "ministry", "--mock"],
            env={},
            stdout=out,
            stderr=err,
        )
        self.assertEqual(code, 0, msg=err.getvalue())
        self.assertIn("2.002043.H26", out.getvalue())

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            [
                "procedures",
                "search",
                "--agency-code",
                "G18",
                "--full-process",
                "true",
                "--page",
                "1",
                "--page-size",
                "10",
                "--mock",
                "--json",
            ],
            env={},
            stdout=out,
            stderr=err,
        )
        self.assertEqual(code, 0, msg=err.getvalue())
        res = json.loads(out.getvalue())
        self.assertEqual(res["pagination"]["total_items"], 1)
        self.assertEqual(res["items"][0]["procedure_code"], "1.001193")
        self.assertTrue(res["filters"]["full_process"])

        # Validation failures
        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["procedures", "search", "--page-size", "51", "--mock"],
            env={},
            stdout=out,
            stderr=err,
        )
        self.assertEqual(code, 1)
        self.assertIn("1 and 50", err.getvalue())

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["procedures", "search", "--full-process", "maybe", "--mock"],
            env={},
            stdout=out,
            stderr=err,
        )
        self.assertEqual(code, 1)
        self.assertIn("--full-process", err.getvalue())

    def test_detail_mock_text_json_and_validation(self) -> None:
        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            [
                "procedures",
                "detail",
                "2.002043.H26",
                "--as-of",
                "2026-06-01",
                "--mock",
                "--json",
            ],
            env={},
            stdout=out,
            stderr=err,
        )
        self.assertEqual(code, 0, msg=err.getvalue())
        detail = json.loads(out.getvalue())
        self.assertEqual(detail["procedure_code"], "2.002043.H26")
        self.assertEqual(detail["as_of_date"], "2026-06-01")
        self.assertEqual(
            detail["has_drift_alert"],
            any(b.get("drift_alert") for b in detail["legal_bases"]),
        )

        out_fb, err_fb = io.StringIO(), io.StringIO()
        code_fb = run_cli(
            ["procedures", "detail", "1.004602", "--mock", "--json"],
            env={},
            stdout=out_fb,
            stderr=err_fb,
        )
        self.assertEqual(code_fb, 0, msg=err_fb.getvalue())
        detail_fb = json.loads(out_fb.getvalue())
        self.assertEqual(
            detail_fb["has_drift_alert"],
            any(b.get("drift_alert") for b in detail_fb["legal_bases"]),
        )

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["procedures", "detail", "2.002043.H26", "--mock"],
            env={},
            stdout=out,
            stderr=err,
        )
        self.assertEqual(code, 0, msg=err.getvalue())
        self.assertIn("Procedure: 2.002043.H26", out.getvalue())

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["procedures", "detail", "../bad", "--mock"],
            env={},
            stdout=out,
            stderr=err,
        )
        self.assertEqual(code, 1)

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["procedures", "detail", "2.002043.H26", "--as-of", "2026-99-99", "--mock"],
            env={},
            stdout=out,
            stderr=err,
        )
        self.assertEqual(code, 1)
        self.assertIn("ISO date", err.getvalue())

    def test_live_cli_and_secret_redaction(self) -> None:
        secret = "dos_sk_super_secret_tthc_key_99999"

        def failing_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return HttpResponse(
                status=401,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"error": {"message": f"Invalid token {secret}"}}
                ).encode("utf-8"),
            )

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["procedures", "detail", "2.002043.H26", "--api-key", secret],
            env={},
            stdout=out,
            stderr=err,
            transport=failing_transport,
        )
        self.assertEqual(code, 1)
        self.assertNotIn(secret, err.getvalue())
        self.assertNotIn(secret, out.getvalue())


if __name__ == "__main__":
    unittest.main()
