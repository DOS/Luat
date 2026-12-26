import json
import unittest
import urllib.parse
from typing import Any, Mapping, get_args

import dos_law
from dos_law import (
    CURATED_CONTRACT_CATEGORIES,
    CURATED_TEMPLATE_ID_RE,
    DOCX_DOWNLOAD_PATH_RE,
    EXPECTED_MCP_TOOL_NAMES,
    TEMPLATE_EFFECTIVENESS_STATUSES,
    TEMPLATE_FILE_TYPES,
    TEMPLATE_ID_RE,
    TEMPLATE_LANGUAGES,
    TEMPLATE_MCP_TOOL_NAMES,
    TEMPLATE_SOURCE_FILTERS,
    TEMPLATE_SOURCE_TYPES,
    TEMPLATE_STATUS_FILTERS,
    AsyncDosLawClient,
    AsyncDosLawMcpClient,
    CuratedContractCategory,
    CuratedContractSection,
    CuratedLegalBasis,
    DosLawApiError,
    DosLawClient,
    DosLawMcpClient,
    DownloadTemplateDocxResult,
    GetTemplateInput,
    HttpResponse,
    TemplateDetail,
    TemplateEffectivenessStatus,
    TemplateFileType,
    TemplateItem,
    TemplateLanguage,
    TemplateLegalBasis,
    TemplatesCountsBySource,
    TemplatesFilters,
    TemplatesListInput,
    TemplatesListResponse,
    TemplatesPagination,
    TemplateSourceFilter,
    TemplateSourceType,
    TemplateStatusFilter,
    is_valid_curated_template_id,
    is_valid_docx_download_path,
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


SAMPLE_CURATED_LEGAL_BASIS: CuratedLegalBasis = {
    "doc_uri": "vn/bl/2019/45-2019-qh14",
    "doc_number": "45/2019/QH14",
    "title": "Bộ luật Lao động 2019",
    "articles": "Điều 13 - Điều 21",
    "effective_from": "2021-01-01",
    "verified_in_corpus": True,
}

SAMPLE_CURATED_SECTION: CuratedContractSection = {
    "heading": "Điều 1. Công việc và địa điểm làm việc",
    "clauses": [
        "1.1. Loại hợp đồng: {{loai_hop_dong}}.",
        "1.2. Địa điểm làm việc: {{dia_diem_lam_viec}}.",
    ],
}

SAMPLE_CURATED_TEMPLATE_DETAIL: TemplateDetail = {
    "id": "curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han",
    "title": "Hợp đồng lao động không xác định thời hạn",
    "form_code": None,
    "source_type": "curated_contract",
    "domain": "lao-dong",
    "issuing_body": "DOS/Luat Reference Library",
    "legal_basis_doc_uri": "vn/bl/2019/45-2019-qh14",
    "legal_basis_doc_number": "45/2019/QH14",
    "effectiveness_status": "valid",
    "download_url": None,
    "file_type": "docx",
    "reader_node_uri": None,
    "procedure_code": None,
    "procedure_slug": None,
    "procedure_name": None,
    "language": "vi",
    "category": "lao-dong-nhan-su",
    "summary": "Mẫu hợp đồng lao động không xác định thời hạn chuẩn Bộ luật Lao động 2019.",
    "placeholders": ["loai_hop_dong", "dia_diem_lam_viec"],
    "sections": [SAMPLE_CURATED_SECTION],
    "curated_legal_bases": [SAMPLE_CURATED_LEGAL_BASIS],
    "compliance_notes": ["Áp dụng mức lương tối thiểu vùng hiện hành."],
    "docx_download_path": "/v1/law/templates/curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han/docx",
    "updated_at": "2026-12-20T00:00:00Z",
    "as_of_date": "2026-12-20",
    "file_name": "hop-dong-lao-dong-khong-xac-dinh-thoi-han.docx",
    "component_name": None,
    "preview_text": "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM...",
    "legal_bases": [SAMPLE_LEGAL_BASIS],
    "source_url": None,
}

SAMPLE_BINARY_DOCX = b"PK\x03\x04\x14\x00\x00\x00\x08\x00\xff\xfe\x80\x81\x90\xab\xcd\xef[Content_Types].xml"


class TemplateConstantsAndValidatorsTests(unittest.TestCase):
    def test_constants_types_and_stage_a_invariants(self) -> None:
        self.assertEqual(
            TEMPLATE_SOURCE_TYPES,
            ("procedure_attachment", "statutory_appendix", "curated_contract"),
        )
        self.assertEqual(get_args(TemplateSourceType), TEMPLATE_SOURCE_TYPES)

        self.assertEqual(
            TEMPLATE_SOURCE_FILTERS,
            ("all", "curated_contract", "procedure", "appendix"),
        )
        self.assertEqual(get_args(TemplateSourceFilter), TEMPLATE_SOURCE_FILTERS)

        self.assertEqual(TEMPLATE_LANGUAGES, ("vi", "vi-en"))
        self.assertEqual(get_args(TemplateLanguage), TEMPLATE_LANGUAGES)

        self.assertEqual(
            CURATED_CONTRACT_CATEGORIES,
            (
                "lao-dong-nhan-su",
                "thuong-mai-dich-vu",
                "bat-dong-san-thue",
                "doanh-nghiep-dau-tu",
                "dan-su",
            ),
        )
        self.assertEqual(
            get_args(CuratedContractCategory), CURATED_CONTRACT_CATEGORIES
        )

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
        self.assertEqual(
            CURATED_TEMPLATE_ID_RE.pattern,
            r"^curated:[a-z0-9]+(?:-[a-z0-9]+)*$",
        )
        self.assertEqual(
            DOCX_DOWNLOAD_PATH_RE.pattern,
            r"^/v1/law/templates/curated:[a-z0-9]+(?:-[a-z0-9]+)*/docx$",
        )

        self.assertEqual(dos_law.__version__, "0.55.0")
        self.assertEqual(len(EXPECTED_MCP_TOOL_NAMES), 26)
        self.assertEqual(EXPECTED_MCP_TOOL_NAMES[14], "search_templates")
        self.assertEqual(EXPECTED_MCP_TOOL_NAMES[15], "get_template")

        for symbol in (
            "CURATED_CONTRACT_CATEGORIES",
            "CURATED_TEMPLATE_ID_RE",
            "CuratedContractCategory",
            "CuratedContractSection",
            "CuratedLegalBasis",
            "DOCX_DOWNLOAD_PATH_RE",
            "DownloadTemplateDocxResult",
            "GetTemplateInput",
            "TEMPLATE_EFFECTIVENESS_STATUSES",
            "TEMPLATE_FILE_TYPES",
            "TEMPLATE_ID_RE",
            "TEMPLATE_LANGUAGES",
            "TEMPLATE_MCP_TOOL_NAMES",
            "TEMPLATE_SOURCE_FILTERS",
            "TEMPLATE_SOURCE_TYPES",
            "TEMPLATE_STATUS_FILTERS",
            "TemplateDetail",
            "TemplateEffectivenessStatus",
            "TemplateFileType",
            "TemplateItem",
            "TemplateLanguage",
            "TemplateLegalBasis",
            "TemplateSourceFilter",
            "TemplateSourceType",
            "TemplateStatusFilter",
            "TemplatesCountsBySource",
            "TemplatesFilters",
            "TemplatesListInput",
            "TemplatesListResponse",
            "TemplatesPagination",
            "is_valid_curated_template_id",
            "is_valid_docx_download_path",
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
        _counts: TemplatesCountsBySource = {
            "all": 3,
            "curated_contract": 2,
            "procedure": 1,
            "appendix": 0,
        }
        self.assertEqual(_list_input["limit"], 20)
        self.assertEqual(_get_input["id"], "proc:1.002345_form-01")
        self.assertEqual((_pagination["total"], _counts["curated_contract"]), (1, 2))
        self.assertEqual(_filters["status"], "valid")
        self.assertEqual(SAMPLE_CURATED_TEMPLATE_DETAIL["language"], "vi")

    def test_is_valid_curated_template_id_and_docx_path(self) -> None:
        for valid in (
            "curated:a",
            "curated:hop-dong-lao-dong",
            "  curated:nda-bilingual-vi-en-2026  ",
            "curated:" + "a" * 120,  # total length 128
        ):
            self.assertTrue(
                is_valid_curated_template_id(valid), f"Expected valid: {valid!r}"
            )
            self.assertTrue(
                is_valid_template_id(valid),
                f"Expected is_valid_template_id valid: {valid!r}",
            )

        for invalid in (
            "",
            "   ",
            "curated:",
            "curated:-abc",
            "curated:abc-",
            "curated:abc--def",
            "curated:Abc-def",
            "curated:abc_def",
            "curated:abc.def",
            "curated:../etc/passwd",
            "curated:abc/def",
            "curated:" + "a" * 121,  # total length 129 > 128
            "proc:1.002345_form-01",
            "app:vn-tt-2021-01.app_2",
            None,
            123,
        ):
            self.assertFalse(
                is_valid_curated_template_id(invalid),  # type: ignore[arg-type]
                f"Expected invalid curated ID: {invalid!r}",
            )

        for valid_path in (
            "/v1/law/templates/curated:a/docx",
            "/v1/law/templates/curated:hop-dong-lao-dong/docx",
            "/v1/law/templates/curated:" + "a" * 120 + "/docx",
        ):
            self.assertTrue(
                is_valid_docx_download_path(valid_path),
                f"Expected valid docx path: {valid_path!r}",
            )

        for invalid_path in (
            "",
            "   ",
            "/v1/law/templates/proc:123/docx",
            "/v1/law/templates/app:123/docx",
            "/v1/law/templates/curated:/docx",
            "/v1/law/templates/curated:Bad-Case/docx",
            "/v1/law/templates/curated:a--b/docx",
            "/v1/law/templates/curated:a/pdf",
            "https://api.dos.ai/v1/law/templates/curated:a/docx",
            "/v1/law/templates/curated:a/docx\n",
            "/v1/law/templates/curated:" + "a" * 130 + "/docx",  # 161 > 160
            None,
            42,
        ):
            self.assertFalse(
                is_valid_docx_download_path(invalid_path),  # type: ignore[arg-type]
                f"Expected invalid docx path: {invalid_path!r}",
            )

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

    def test_download_template_docx_binary_headers_retry_and_errors(self) -> None:
        captured: list[tuple[str, str, Mapping[str, str]]] = []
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
            parsed = urllib.parse.urlparse(url)
            captured.append((method, parsed.path, dict(headers)))
            self.assertIsNone(body)
            if parsed.path.endswith("retry-me/docx") and attempts == 1:
                return HttpResponse(status=503, headers={}, body=b"retry")
            if parsed.path.endswith("missing/docx"):
                return HttpResponse(
                    status=404,
                    headers={
                        "content-type": "application/json",
                        "x-request-id": "req_missing_docx",
                    },
                    body=json.dumps(
                        {
                            "error": {
                                "code": "NOT_FOUND",
                                "message": "Curated contract not found",
                                "type": "invalid_request_error",
                            }
                        }
                    ).encode("utf-8"),
                )
            if parsed.path.endswith("star-name/docx"):
                return HttpResponse(
                    status=200,
                    headers={
                        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                        "Content-Disposition": "attachment; filename=\"fallback.docx\"; filename*=UTF-8''hop-dong-song-ngu.docx",
                        "X-Request-Id": "req_star_01",
                    },
                    body=SAMPLE_BINARY_DOCX,
                )
            if parsed.path.endswith("unsafe-name/docx"):
                return HttpResponse(
                    status=200,
                    headers={
                        "Content-Disposition": 'attachment; filename="../../etc/passwd"',
                    },
                    body=SAMPLE_BINARY_DOCX,
                )
            return HttpResponse(
                status=200,
                headers={
                    "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    "Content-Disposition": 'attachment; filename="hop-dong-lao-dong.docx"',
                    "X-Request-Id": "req_docx_01",
                },
                body=SAMPLE_BINARY_DOCX,
            )

        client = DosLawClient(
            "dos_sk_test_key",
            transport=transport,
            sleep=lambda _: None,
            max_retries=2,
        )

        # Retryable 503 succeeds on second attempt and preserves exact binary bytes
        retry_res = client.download_template_docx("  curated:retry-me  ")
        self.assertIsInstance(retry_res, DownloadTemplateDocxResult)
        self.assertEqual(retry_res.data, SAMPLE_BINARY_DOCX)
        self.assertEqual(retry_res.filename, "hop-dong-lao-dong.docx")
        self.assertEqual(retry_res.request_id, "req_docx_01")
        self.assertEqual(
            retry_res.content_type,
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        )
        self.assertEqual(
            captured[0][1], "/v1/law/templates/curated%3Aretry-me/docx"
        )
        self.assertIn(
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            captured[0][2]["Accept"],
        )

        # RFC 5987 filename* takes precedence
        star_res = client.download_template_docx("curated:star-name")
        self.assertEqual(star_res.filename, "hop-dong-song-ngu.docx")
        self.assertEqual(star_res.request_id, "req_star_01")

        # Unsafe traversal filename in Content-Disposition is ignored (None) & default content-type used
        unsafe_res = client.download_template_docx("curated:unsafe-name")
        self.assertIsNone(unsafe_res.filename)
        self.assertEqual(
            unsafe_res.content_type,
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        )

        # 404 JSON error parses into DosLawApiError
        with self.assertRaises(DosLawApiError) as ctx:
            client.download_template_docx("curated:missing")
        self.assertEqual(ctx.exception.status, 404)
        self.assertEqual(ctx.exception.code, "NOT_FOUND")
        self.assertEqual(ctx.exception.request_id, "req_missing_docx")

        # Invalid curated IDs rejected before any HTTP call
        before_count = len(captured)
        for bad_id in (
            "proc:1.002345_form-01",
            "app:vn-tt-2021-01.app_2",
            "curated:",
            "curated:Bad-Case",
            "curated:a--b",
            "curated:../etc/passwd",
            "",
            123,
        ):
            with self.assertRaises(ValueError):
                client.download_template_docx(bad_id)  # type: ignore[arg-type]
        self.assertEqual(len(captured), before_count)

    def test_curated_source_filter_and_get_template_by_curated_id(self) -> None:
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
            payload = (
                SAMPLE_CURATED_TEMPLATE_DETAIL
                if "curated%3A" in parsed.path
                else SAMPLE_LIST_RESPONSE
            )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(payload).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test_key", transport=transport)
        client.list_templates(source_type="curated_contract")
        detail = client.get_template_by_id(
            "curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han"
        )
        self.assertEqual(detail["source_type"], "curated_contract")
        self.assertEqual(
            captured,
            [
                ("/v1/law/templates", "source_type=curated_contract"),
                (
                    "/v1/law/templates/curated%3Ahop-dong-lao-dong-khong-xac-dinh-thoi-han",
                    "",
                ),
            ],
        )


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

    async def test_async_download_template_docx_binary_retry_and_errors(self) -> None:
        captured: list[str] = []
        attempts = 0

        async def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal attempts
            attempts += 1
            parsed = urllib.parse.urlparse(url)
            captured.append(parsed.path)
            if parsed.path.endswith("missing/docx"):
                return HttpResponse(
                    status=404,
                    headers={"content-type": "application/json"},
                    body=json.dumps(
                        {"error": {"code": "NOT_FOUND", "message": "Not found"}}
                    ).encode("utf-8"),
                )
            if attempts == 1:
                return HttpResponse(status=503, headers={}, body=b"retry")
            return HttpResponse(
                status=200,
                headers={
                    "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    "Content-Disposition": 'attachment; filename="hop-dong-dich-vu.docx"',
                    "X-Request-Id": "req_async_docx",
                },
                body=SAMPLE_BINARY_DOCX,
            )

        async def _noop_sleep(_: float) -> None:
            return None

        async with AsyncDosLawClient(
            "dos_sk_test_key",
            transport=transport,
            async_sleep=_noop_sleep,
            max_retries=2,
        ) as client:
            res = await client.download_template_docx("  curated:hop-dong-dich-vu  ")
            self.assertEqual(res.data, SAMPLE_BINARY_DOCX)
            self.assertEqual(res.filename, "hop-dong-dich-vu.docx")
            self.assertEqual(res.request_id, "req_async_docx")

            with self.assertRaises(DosLawApiError) as ctx:
                await client.download_template_docx("curated:missing")
            self.assertEqual(ctx.exception.status, 404)
            self.assertEqual(ctx.exception.code, "NOT_FOUND")

            before_count = len(captured)
            for bad_id in ("proc:1.002345_form-01", "curated:Bad", ""):
                with self.assertRaises(ValueError):
                    await client.download_template_docx(bad_id)
            self.assertEqual(len(captured), before_count)

        self.assertEqual(
            captured,
            [
                "/v1/law/templates/curated%3Ahop-dong-dich-vu/docx",
                "/v1/law/templates/curated%3Ahop-dong-dich-vu/docx",
                "/v1/law/templates/curated%3Amissing/docx",
            ],
        )


if __name__ == "__main__":
    unittest.main()
