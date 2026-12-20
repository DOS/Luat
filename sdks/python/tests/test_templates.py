import json
import unittest
import urllib.parse
from typing import Any, Mapping, get_args

import dos_law
from dos_law import (
    EXPECTED_MCP_TOOL_NAMES,
    TEMPLATE_EFFECTIVENESS_STATUSES,
    TEMPLATE_FILE_TYPES,
    TEMPLATE_ID_RE,
    TEMPLATE_MCP_TOOL_NAMES,
    TEMPLATE_SOURCE_FILTERS,
    TEMPLATE_SOURCE_TYPES,
    TEMPLATE_STATUS_FILTERS,
    AsyncDosLawClient,
    AsyncDosLawMcpClient,
    DosLawApiError,
    DosLawClient,
    DosLawMcpClient,
    GetTemplateInput,
    HttpResponse,
    TemplateDetail,
    TemplateEffectivenessStatus,
    TemplateFileType,
    TemplateItem,
    TemplateLegalBasis,
    TemplatesCountsBySource,
    TemplatesFilters,
    TemplatesListInput,
    TemplatesListResponse,
    TemplatesPagination,
    TemplateSourceFilter,
    TemplateSourceType,
    TemplateStatusFilter,
    is_valid_template_id,
    sanitize_official_gov_download_url,
)

SAMPLE_TEMPLATE_ITEM: TemplateItem = {
    "id": "proc:1.002345_form-01",
    "title": "Mẫu giấy đề nghị đăng ký doanh nghiệp (Công ty TNHH một thành viên)",
    "form_code": "Phụ lục I-2",
    "source_type": "procedure_attachment",
    "domain": "doanh-nghiep",
    "issuing_body": "Bộ Kế hoạch và Đầu tư",
    "legal_basis_doc_uri": "vn/tt/2021/01-2021-tt-bkhdt",
    "legal_basis_doc_number": "01/2021/TT-BKHĐT",
    "effectiveness_status": "valid",
    "download_url": "https://dichvucong.gov.vn/p/home/dvc-download.docx",
    "file_type": "docx",
    "reader_node_uri": "vn/tt/2021/01-2021-tt-bkhdt/app-1",
    "procedure_code": "1.002345",
    "procedure_slug": "dang-ky-thanh-lap-cong-ty-tnhh-mtv",
    "procedure_name": "Đăng ký thành lập công ty trách nhiệm hữu hạn một thành viên",
    "updated_at": "2026-03-01T00:00:00Z",
}

SAMPLE_LEGAL_BASIS: TemplateLegalBasis = {
    "doc_uri": "vn/tt/2021/01-2021-tt-bkhdt",
    "doc_number": "01/2021/TT-BKHĐT",
    "doc_title": "Thông tư 01/2021/TT-BKHĐT hướng dẫn về đăng ký doanh nghiệp",
    "effectiveness_status": "valid",
}

SAMPLE_TEMPLATE_DETAIL: TemplateDetail = {
    **SAMPLE_TEMPLATE_ITEM,
    "as_of_date": "2026-03-15",
    "file_name": "Phu-luc-I-2.docx",
    "component_name": "Giấy đề nghị đăng ký doanh nghiệp",
    "preview_text": "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM...",
    "legal_bases": [SAMPLE_LEGAL_BASIS],
    "source_url": "https://csdl.dichvucong.gov.vn/web/jsp/backup/tthc.jsp?id=1.002345",
}

SAMPLE_LIST_RESPONSE: TemplatesListResponse = {
    "items": [SAMPLE_TEMPLATE_ITEM],
    "pagination": {
        "page": 1,
        "limit": 20,
        "total": 1,
        "total_pages": 1,
        "has_more": False,
    },
    "as_of_date": "2026-03-15",
    "filters": {
        "q": "đăng ký doanh nghiệp",
        "domain": "doanh-nghiep",
        "source_type": "all",
        "status": "valid",
    },
    "counts_by_source": {
        "all": 1,
        "procedure": 1,
        "appendix": 0,
    },
    "available_domains": ["doanh-nghiep", "thue"],
}


class TemplateConstantsAndValidatorsTests(unittest.TestCase):
    def test_constants_types_and_stage_a_invariants(self) -> None:
        self.assertEqual(
            TEMPLATE_SOURCE_TYPES, ("procedure_attachment", "statutory_appendix")
        )
        self.assertEqual(get_args(TemplateSourceType), TEMPLATE_SOURCE_TYPES)

        self.assertEqual(TEMPLATE_SOURCE_FILTERS, ("all", "procedure", "appendix"))
        self.assertEqual(get_args(TemplateSourceFilter), TEMPLATE_SOURCE_FILTERS)

        self.assertEqual(
            TEMPLATE_EFFECTIVENESS_STATUSES,
            ("valid", "amended", "expired", "not_yet_effective", "unknown"),
        )
        self.assertEqual(
            get_args(TemplateEffectivenessStatus), TEMPLATE_EFFECTIVENESS_STATUSES
        )

        self.assertEqual(
            TEMPLATE_STATUS_FILTERS, ("all", "valid", "amended", "expired")
        )
        self.assertEqual(get_args(TemplateStatusFilter), TEMPLATE_STATUS_FILTERS)

        self.assertEqual(TEMPLATE_FILE_TYPES, ("docx", "doc", "pdf", "html"))
        self.assertEqual(get_args(TemplateFileType), TEMPLATE_FILE_TYPES)

        self.assertEqual(
            TEMPLATE_MCP_TOOL_NAMES, ("search_templates", "get_template")
        )
        self.assertEqual(
            TEMPLATE_ID_RE.pattern,
            r"^(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}$",
        )

        # Stage A compatibility: keep package version at 0.19.0 and default MCP tool count at 16.
        self.assertEqual(dos_law.__version__, "0.19.0")
        self.assertEqual(len(EXPECTED_MCP_TOOL_NAMES), 16)
        self.assertNotIn("search_templates", EXPECTED_MCP_TOOL_NAMES)
        self.assertNotIn("get_template", EXPECTED_MCP_TOOL_NAMES)

        for symbol in (
            "GetTemplateInput",
            "TEMPLATE_EFFECTIVENESS_STATUSES",
            "TEMPLATE_FILE_TYPES",
            "TEMPLATE_ID_RE",
            "TEMPLATE_MCP_TOOL_NAMES",
            "TEMPLATE_SOURCE_FILTERS",
            "TEMPLATE_SOURCE_TYPES",
            "TEMPLATE_STATUS_FILTERS",
            "TemplateDetail",
            "TemplateEffectivenessStatus",
            "TemplateFileType",
            "TemplateItem",
            "TemplateLegalBasis",
            "TemplateSourceFilter",
            "TemplateSourceType",
            "TemplateStatusFilter",
            "TemplatesCountsBySource",
            "TemplatesFilters",
            "TemplatesListInput",
            "TemplatesListResponse",
            "TemplatesPagination",
            "is_valid_template_id",
            "sanitize_official_gov_download_url",
        ):
            self.assertIn(symbol, dos_law.__all__)
            self.assertTrue(hasattr(dos_law, symbol))

        # Reference TypedDict types to verify structural alignment.
        _list_input: TemplatesListInput = {"q": "hóa đơn", "page": 1, "limit": 20}
        _get_input: GetTemplateInput = {
            "id": "proc:1.002345_form-01",
            "as_of_date": "2026-03-15",
        }
        _pagination: TemplatesPagination = SAMPLE_LIST_RESPONSE["pagination"]
        _filters: TemplatesFilters = SAMPLE_LIST_RESPONSE["filters"]
        _counts: TemplatesCountsBySource = SAMPLE_LIST_RESPONSE["counts_by_source"]
        self.assertEqual(_list_input["limit"], 20)
        self.assertEqual(_get_input["id"], "proc:1.002345_form-01")
        self.assertEqual((_pagination["total"], _counts["all"]), (1, 1))
        self.assertEqual(_filters["status"], "valid")

    def test_is_valid_template_id(self) -> None:
        for valid in (
            "app:a",
            "proc:1",
            "proc:1.002345_form-01",
            "app:vn-tt-2021-01.app_2",
            "  proc:ABC_123.def-456  ",
            "proc:a" + "b" * 190,
            "app:9" + "x" * 190,
        ):
            self.assertTrue(is_valid_template_id(valid), f"Expected valid: {valid!r}")

        for invalid in (
            "",
            "   ",
            "app:",
            "proc:",
            "doc:12345",
            "PROC:12345",
            "APP:12345",
            "proc:.abc",
            "proc:-abc",
            "proc:_abc",
            "app:../etc/passwd",
            "proc:abc/def",
            "proc:abc def",
            "proc:abc\ndef",
            "proc:tiếng-việt",
            "proc:a" + "b" * 191,
            "app:a" + "b" * 196,
            None,
            123,
        ):
            self.assertFalse(
                is_valid_template_id(invalid),  # type: ignore[arg-type]
                f"Expected invalid: {invalid!r}",
            )

    def test_sanitize_official_gov_download_url(self) -> None:
        valid_cases = [
            "https://dichvucong.gov.vn/p/home/file.docx",
            "https://csdl.dichvucong.gov.vn/files/mau-01.pdf?v=2#page=1",
            "https://vbpl.vn/FileData/TW/Lists/vbpq/Attachments/123/mau.doc",
            "https://www.vbpl.vn/tw/Pages/vbpq-toanvan.aspx?ItemID=1",
            "https://quochoi.vn/UserControls/Publishing/News/BinhLuan/pFormPrint.aspx",
            "https://www.quochoi.vn/content/file.html",
            "https://dichvucong.gov.vn:443/file.docx",
            "https://VBPL.VN/doc.pdf",
            "  https://a.gov.vn/f.pdf  ",
        ]
        for raw in valid_cases:
            with self.subTest(raw=raw):
                self.assertEqual(sanitize_official_gov_download_url(raw), raw.strip())

        invalid_cases: list[Any] = [
            None,
            123,
            "",
            "   ",
            "http://dichvucong.gov.vn/file.docx",
            "http://vbpl.vn/file.docx",
            "ftp://vbpl.vn/file.docx",
            "javascript:alert(1)",
            "https://gov.vn/file.docx",
            "https://evil-gov.vn/file.docx",
            "https://gov.vn.evil.com/file.docx",
            "https://vbpl.vn.evil.com/file.docx",
            "https://quochoi.vn.evil.com/file.docx",
            "https://example.com/file.docx",
            "https://user@vbpl.vn/file.docx",
            "https://user:pass@vbpl.vn/file.docx",
            "https://@vbpl.vn/file.docx",
            "https://vbpl.vn:8443/file.docx",
            "https://vbpl.vn:80/file.docx",
            "https://vbpl.vn:99999/file.docx",
            "https://vbpl.vn:abc/file.docx",
            "https://vbpl.vn/my file.docx",
            "https://vbpl.vn/file.docx\n",
            "\x00https://vbpl.vn/file.docx",
            "https://vbpl.vn/file\r.docx",
            "https://vbpl.vn./file.docx",
            "https://vbpl.vn\\evil.com/file.docx",
            "https://dichvucong.gov.vn/" + "a" * 2030,
        ]
        for raw in invalid_cases:
            with self.subTest(raw=raw):
                self.assertIsNone(sanitize_official_gov_download_url(raw))


class TemplateSyncClientTests(unittest.TestCase):
    def test_list_templates_no_filters_and_all_filters(self) -> None:
        captured: list[tuple[str, str, dict[str, list[str]]]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed = urllib.parse.urlparse(url)
            captured.append((method, parsed.path, urllib.parse.parse_qs(parsed.query)))
            self.assertIsNone(body)
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(SAMPLE_LIST_RESPONSE).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test_key", transport=transport)
        res_empty = client.list_templates()
        self.assertEqual(res_empty["pagination"]["total"], 1)

        res_full = client.list_templates(
            q="  đăng ký doanh nghiệp  ",
            domain="  doanh-nghiep ",
            source_type=" procedure ",  # type: ignore[arg-type]
            status=" valid ",  # type: ignore[arg-type]
            as_of_date="2026-03-15",
            page=2,
            limit=50,
        )
        self.assertEqual(res_full["items"][0]["id"], "proc:1.002345_form-01")

        self.assertEqual(
            captured,
            [
                ("GET", "/v1/law/templates", {}),
                (
                    "GET",
                    "/v1/law/templates",
                    {
                        "q": ["đăng ký doanh nghiệp"],
                        "domain": ["doanh-nghiep"],
                        "source_type": ["procedure"],
                        "status": ["valid"],
                        "as_of_date": ["2026-03-15"],
                        "page": ["2"],
                        "limit": ["50"],
                    },
                ),
            ],
        )

    def test_list_templates_validation_rejects_without_http(self) -> None:
        called = False

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal called
            called = True
            return HttpResponse(status=200, headers={}, body=b"{}")

        client = DosLawClient("dos_sk_test_key", transport=transport)

        invalid_kwargs_list: list[dict[str, Any]] = [
            {"q": ""},
            {"q": "   "},
            {"q": "a" * 201},
            {"q": 123},
            {"domain": ""},
            {"domain": "   "},
            {"domain": "a" * 161},
            {"domain": 42},
            {"source_type": "procedure_attachment"},
            {"source_type": "unknown"},
            {"source_type": 42},
            {"status": "not_yet_effective"},
            {"status": "unknown"},
            {"status": 42},
            {"as_of_date": "2026/03/15"},
            {"as_of_date": "2026-02-30"},
            {"as_of_date": "2026-03-15\n"},
            {"as_of_date": 20260315},
            {"page": True},
            {"page": False},
            {"page": 0},
            {"page": -1},
            {"page": 1001},
            {"page": 1.5},
            {"limit": True},
            {"limit": False},
            {"limit": 0},
            {"limit": 101},
            {"limit": 10.5},
        ]

        for kwargs in invalid_kwargs_list:
            with self.subTest(kwargs=kwargs):
                with self.assertRaises(ValueError):
                    client.list_templates(**kwargs)

        self.assertFalse(called)

    def test_get_template_by_id_encoding_alias_and_404(self) -> None:
        captured: list[tuple[str, str]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed = urllib.parse.urlparse(url)
            captured.append((parsed.path, parsed.query))
            if parsed.path.endswith("missing"):
                return HttpResponse(
                    status=404,
                    headers={"content-type": "application/json"},
                    body=json.dumps(
                        {"error": {"code": "NOT_FOUND", "message": "Template not found"}}
                    ).encode("utf-8"),
                )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(SAMPLE_TEMPLATE_DETAIL).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test_key", transport=transport)
        detail = client.get_template_by_id("  proc:1.002345_form-01  ")
        self.assertEqual(detail["form_code"], "Phụ lục I-2")
        self.assertEqual(len(detail["legal_bases"]), 1)

        detail_with_date = client.get_template(
            "app:vn-tt-2021-01.app_2", as_of_date="2026-03-15"
        )
        self.assertEqual(detail_with_date["as_of_date"], "2026-03-15")

        with self.assertRaises(DosLawApiError) as ctx:
            client.get_template_by_id("proc:missing")
        self.assertEqual(ctx.exception.status, 404)
        self.assertEqual(ctx.exception.code, "NOT_FOUND")

        for bad_id in ("", "   ", "bad:123", "proc:../etc/passwd", "app:", 123):
            with self.assertRaises(ValueError):
                client.get_template_by_id(bad_id)  # type: ignore[arg-type]

        with self.assertRaises(ValueError):
            client.get_template_by_id("proc:1.002345_form-01", as_of_date="2026-99-99")

        # Verify `:` is safely percent-encoded to `%3A` on the wire.
        self.assertEqual(
            captured,
            [
                ("/v1/law/templates/proc%3A1.002345_form-01", ""),
                (
                    "/v1/law/templates/app%3Avn-tt-2021-01.app_2",
                    "as_of_date=2026-03-15",
                ),
                ("/v1/law/templates/proc%3Amissing", ""),
            ],
        )

    def test_templates_rest_retries_on_503(self) -> None:
        attempts = 0

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                return HttpResponse(status=503, headers={}, body=b"unavailable")
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(SAMPLE_TEMPLATE_DETAIL).encode("utf-8"),
            )

        client = DosLawClient(
            "dos_sk_test_key",
            transport=transport,
            sleep=lambda _: None,
            max_retries=2,
        )
        res = client.get_template_by_id("proc:1.002345_form-01")
        self.assertEqual(res["id"], "proc:1.002345_form-01")
        self.assertEqual(attempts, 2)


class TemplateSyncMcpTests(unittest.TestCase):
    def test_mcp_search_templates_and_get_template(self) -> None:
        rpc_calls: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            envelope = json.loads(body.decode("utf-8"))
            rpc_calls.append(envelope)
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": envelope["id"],
                        "result": {"content": [{"type": "text", "text": "ok"}]},
                    }
                ).encode("utf-8"),
            )

        mcp = DosLawMcpClient("dos_sk_test_key", transport=transport)
        mcp.search_templates()
        mcp.search_templates(
            q="  hóa đơn ",
            domain="thue",
            source_type="appendix",
            status="amended",
            as_of_date="2026-03-15",
            page=1,
            limit=10,
        )
        mcp.get_template(" proc:1.002345_form-01 ")
        mcp.get_template(id="app:vn-tt-2021-01.app_2", as_of_date="2026-03-15")

        self.assertEqual(len(rpc_calls), 4)
        self.assertEqual(
            rpc_calls[0]["params"],
            {"name": "search_templates", "arguments": {}},
        )
        self.assertEqual(
            rpc_calls[1]["params"],
            {
                "name": "search_templates",
                "arguments": {
                    "q": "hóa đơn",
                    "domain": "thue",
                    "source_type": "appendix",
                    "status": "amended",
                    "as_of_date": "2026-03-15",
                    "page": 1,
                    "limit": 10,
                },
            },
        )
        self.assertEqual(
            rpc_calls[2]["params"],
            {"name": "get_template", "arguments": {"id": "proc:1.002345_form-01"}},
        )
        self.assertEqual(
            rpc_calls[3]["params"],
            {
                "name": "get_template",
                "arguments": {
                    "id": "app:vn-tt-2021-01.app_2",
                    "as_of_date": "2026-03-15",
                },
            },
        )

        # Client-side validation rejects without invoking transport.
        with self.assertRaises(ValueError):
            mcp.search_templates(page=True)
        with self.assertRaises(ValueError):
            mcp.search_templates(limit=101)
        with self.assertRaises(ValueError):
            mcp.get_template("INVALID_ID")
        with self.assertRaises(ValueError):
            mcp.get_template("proc:1.002345_form-01", as_of_date="bad-date")
        self.assertEqual(len(rpc_calls), 4)


class TemplateAsyncTests(unittest.IsolatedAsyncioTestCase):
    async def test_async_rest_list_and_get_template(self) -> None:
        captured: list[tuple[str, str, str]] = []

        async def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed = urllib.parse.urlparse(url)
            captured.append((method, parsed.path, parsed.query))
            payload = (
                SAMPLE_LIST_RESPONSE
                if parsed.path == "/v1/law/templates"
                else SAMPLE_TEMPLATE_DETAIL
            )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(payload).encode("utf-8"),
            )

        async with AsyncDosLawClient("dos_sk_test_key", transport=transport) as client:
            list_res = await client.list_templates(
                q="doanh nghiệp",
                domain="doanh-nghiep",
                source_type="procedure",
                status="valid",
                as_of_date="2026-03-15",
                page=1,
                limit=20,
            )
            self.assertEqual(list_res["pagination"]["total"], 1)

            detail_res = await client.get_template_by_id(
                "proc:1.002345_form-01", as_of_date="2026-03-15"
            )
            self.assertEqual(detail_res["id"], "proc:1.002345_form-01")

            alias_res = await client.get_template("app:vn-tt-2021-01.app_2")
            self.assertEqual(alias_res["form_code"], "Phụ lục I-2")

            with self.assertRaises(ValueError):
                await client.list_templates(limit=True)
            with self.assertRaises(ValueError):
                await client.list_templates(page=False)
            with self.assertRaises(ValueError):
                await client.list_templates(page=1001)
            with self.assertRaises(ValueError):
                await client.get_template_by_id("../bad")
            with self.assertRaises(ValueError):
                await client.get_template_by_id(
                    "proc:1.002345_form-01", as_of_date="2026-02-30"
                )

        self.assertEqual(len(captured), 3)
        self.assertEqual(captured[0][0], "GET")
        self.assertEqual(captured[0][1], "/v1/law/templates")
        self.assertEqual(
            urllib.parse.parse_qs(captured[0][2]),
            {
                "q": ["doanh nghiệp"],
                "domain": ["doanh-nghiep"],
                "source_type": ["procedure"],
                "status": ["valid"],
                "as_of_date": ["2026-03-15"],
                "page": ["1"],
                "limit": ["20"],
            },
        )
        self.assertEqual(
            captured[1],
            (
                "GET",
                "/v1/law/templates/proc%3A1.002345_form-01",
                "as_of_date=2026-03-15",
            ),
        )
        self.assertEqual(
            captured[2],
            ("GET", "/v1/law/templates/app%3Avn-tt-2021-01.app_2", ""),
        )

    async def test_async_mcp_search_and_get_template(self) -> None:
        rpc_calls: list[dict[str, Any]] = []

        async def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            envelope = json.loads(body.decode("utf-8"))
            rpc_calls.append(envelope)
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": envelope["id"],
                        "result": {"content": [{"type": "text", "text": "ok"}]},
                    }
                ).encode("utf-8"),
            )

        async with AsyncDosLawMcpClient("dos_sk_test_key", transport=transport) as mcp:
            await mcp.search_templates(
                q="lao động",
                domain="lao-dong",
                source_type="all",
                status="valid",
                limit=15,
            )
            await mcp.get_template("proc:1.002345_form-01", as_of_date="2026-03-15")

            with self.assertRaises(ValueError):
                await mcp.search_templates(limit=101)
            with self.assertRaises(ValueError):
                await mcp.get_template("")

        self.assertEqual(len(rpc_calls), 2)
        self.assertEqual(
            rpc_calls[0]["params"],
            {
                "name": "search_templates",
                "arguments": {
                    "q": "lao động",
                    "domain": "lao-dong",
                    "source_type": "all",
                    "status": "valid",
                    "limit": 15,
                },
            },
        )
        self.assertEqual(
            rpc_calls[1]["params"],
            {
                "name": "get_template",
                "arguments": {
                    "id": "proc:1.002345_form-01",
                    "as_of_date": "2026-03-15",
                },
            },
        )


if __name__ == "__main__":
    unittest.main()
