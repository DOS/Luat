from __future__ import annotations

import io
import json
import tempfile
import unittest
import urllib.parse
from pathlib import Path
from typing import Any, Mapping

from dos_law.cli import run_cli
from dos_law.client import HttpResponse


SAMPLE_TEMPLATE_ITEM: dict[str, Any] = {
    "id": "proc:1.002345_form-01",
    "title": "Mẫu giấy đề nghị đăng ký doanh nghiệp",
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
    "procedure_name": "Đăng ký thành lập công ty TNHH MTV",
    "updated_at": "2026-03-01T00:00:00Z",
}

SAMPLE_TEMPLATE_DETAIL: dict[str, Any] = {
    **SAMPLE_TEMPLATE_ITEM,
    "as_of_date": "2026-03-15",
    "file_name": "Phu-luc-I-2.docx",
    "component_name": "Giấy đề nghị đăng ký doanh nghiệp",
    "preview_text": "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nĐộc lập - Tự do - Hạnh phúc",
    "legal_bases": [
        {
            "doc_uri": "vn/tt/2021/01-2021-tt-bkhdt",
            "doc_number": "01/2021/TT-BKHĐT",
            "doc_title": "Thông tư 01/2021/TT-BKHĐT",
            "effectiveness_status": "valid",
        }
    ],
    "source_url": "https://csdl.dichvucong.gov.vn/web/jsp/backup/tthc.jsp?id=1.002345",
}

SAMPLE_TEMPLATES_LIST: dict[str, Any] = {
    "items": [SAMPLE_TEMPLATE_ITEM],
    "pagination": {
        "page": 2,
        "limit": 10,
        "total": 1,
        "total_pages": 1,
        "has_more": False,
    },
    "as_of_date": "2026-03-15",
    "filters": {
        "q": "đăng ký doanh nghiệp",
        "domain": "doanh-nghiep",
        "source_type": "procedure",
        "status": "valid",
    },
    "counts_by_source": {"all": 1, "procedure": 1, "appendix": 0},
    "available_domains": ["doanh-nghiep", "thue"],
}

SAMPLE_PRECEDENT_SUMMARY: dict[str, Any] = {
    "id": "01950000-0000-7000-8000-000000000101",
    "slug": "an-le-so-01-2016-al",
    "precedent_number": "01/2016/AL",
    "title": "Án lệ số 01/2016/AL về vụ án giết người",
    "decision_number": "220/QĐ-CA",
    "promulgated_date": "2016-04-06",
    "effective_date": "2016-06-01",
    "status": "active",
    "domain_slug": "hinh-su",
    "legal_issue": "Xác định đồng phạm trong vụ án giết người.",
    "situation_summary": "Tình huống án lệ về đồng phạm giúp sức.",
    "legal_solution": "Giải pháp pháp lý theo Hội đồng Thẩm phán TANDTC.",
    "source_url": "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND01",
    "updated_at": "2026-01-15T00:00:00Z",
    "legal_basis_count": 1,
    "linked_legal_basis_count": 1,
}

SAMPLE_PRECEDENT_DETAIL: dict[str, Any] = {
    **SAMPLE_PRECEDENT_SUMMARY,
    "full_text": "Nội dung toàn văn Án lệ số 01/2016/AL...",
    "legal_bases": [
        {
            "id": "01950000-0000-7000-8000-000000000201",
            "citation_text": "Điều 93 Bộ luật Hình sự 1999",
            "doc_uri": "vn/bl/1999/15-1999-qh10",
            "node_uri": "vn/bl/1999/15-1999-qh10/art-93",
            "linked_doc_title": "Bộ luật Hình sự 1999",
            "ordinal": 0,
        }
    ],
}

SAMPLE_PRECEDENTS_LIST: dict[str, Any] = {
    "items": [SAMPLE_PRECEDENT_SUMMARY],
    "total": 1,
    "page": 1,
    "limit": 10,
    "facets": {
        "domains": [{"domain_slug": "hinh-su", "count": 1}],
        "statuses": [{"status": "active", "count": 1}],
        "years": [{"year": 2016, "count": 1}],
    },
}


def _fail_if_network_called(
    method: str,
    url: str,
    headers: Mapping[str, str],
    body: bytes | None,
    timeout: float,
) -> HttpResponse:
    raise AssertionError(f"Offline mode must not perform network calls: {method} {url}")


def _json_response(status: int, payload: Any, headers: dict[str, str] | None = None) -> HttpResponse:
    return HttpResponse(
        status=status,
        headers=headers or {"content-type": "application/json"},
        body=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
    )


class TemplatesOfflineValidatorTests(unittest.TestCase):
    def test_validate_id_valid_proc_and_app_offline(self) -> None:
        for tid, expected_source in (
            ("proc:1.002345_form-01", "procedure_attachment"),
            ("  app:vn-tt-2021-01.form-2  ", "statutory_appendix"),
            ("  curated:hop-dong-lao-dong  ", "curated_contract"),
        ):
            out, err = io.StringIO(), io.StringIO()
            code = run_cli(
                ["templates", "--validate-id", tid, "--json"],
                env={},
                stdout=out,
                stderr=err,
                transport=_fail_if_network_called,
            )
            self.assertEqual(code, 0, err.getvalue())
            self.assertEqual(err.getvalue(), "")
            parsed = json.loads(out.getvalue())
            self.assertTrue(parsed["valid"])
            self.assertEqual(parsed["id"], tid.strip())
            self.assertEqual(parsed["source_type"], expected_source)

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["templates", "--validate-id", "proc:1.002345_form-01"],
            env={},
            stdout=out,
            stderr=err,
            transport=_fail_if_network_called,
        )
        self.assertEqual(code, 0)
        self.assertIn("Template ID VALID", out.getvalue())
        self.assertIn("procedure_attachment", out.getvalue())

    def test_validate_id_invalid_offline(self) -> None:
        for bad_id in (
            "bad:12345",
            "proc:",
            "proc:../etc/passwd",
            "app:a/b",
            "curated:",
            "curated:Bad-Case",
            "curated:a--b",
            "",
        ):
            out, err = io.StringIO(), io.StringIO()
            code = run_cli(
                ["templates", "--validate-id", bad_id, "--json"],
                env={},
                stdout=out,
                stderr=err,
                transport=_fail_if_network_called,
            )
            self.assertEqual(code, 1)
            parsed = json.loads(out.getvalue())
            self.assertFalse(parsed["valid"])
            self.assertIn("reason", parsed)

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["templates", "--validate-id", "bad:12345"],
            env={},
            stdout=out,
            stderr=err,
            transport=_fail_if_network_called,
        )
        self.assertEqual(code, 1)
        self.assertEqual(out.getvalue(), "")
        self.assertIn("Template ID INVALID", err.getvalue())

    def test_check_url_valid_and_rejected_offline(self) -> None:
        for safe_url in (
            "https://dichvucong.gov.vn/p/home/dvc-download.docx",
            "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
            "https://quochoi.vn/files/mau.pdf",
        ):
            out, err = io.StringIO(), io.StringIO()
            code = run_cli(
                ["templates", "--check-url", safe_url, "--json"],
                env={},
                stdout=out,
                stderr=err,
                transport=_fail_if_network_called,
            )
            self.assertEqual(code, 0, err.getvalue())
            parsed = json.loads(out.getvalue())
            self.assertTrue(parsed["valid"])
            self.assertEqual(parsed["sanitized_url"], safe_url)

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["templates", "--check-url", "https://dichvucong.gov.vn/file.docx"],
            env={},
            stdout=out,
            stderr=err,
            transport=_fail_if_network_called,
        )
        self.assertEqual(code, 0)
        self.assertIn("Official download URL VALID", out.getvalue())

        for unsafe_url in (
            "http://dichvucong.gov.vn/file.docx",
            "https://evil.example.com/file.docx",
            "https://user:pass@dichvucong.gov.vn/file.docx",
            "https://dichvucong.gov.vn:8443/file.docx",
            "https://gov.vn/file.docx",
            "https://dichvucong.gov.vn/file\n.docx",
        ):
            out, err = io.StringIO(), io.StringIO()
            code = run_cli(
                ["templates", "--check-url", unsafe_url, "--json"],
                env={},
                stdout=out,
                stderr=err,
                transport=_fail_if_network_called,
            )
            self.assertEqual(code, 1, f"Expected reject for {unsafe_url!r}")
            parsed = json.loads(out.getvalue())
            self.assertFalse(parsed["valid"])
            self.assertIsNone(parsed["sanitized_url"])
            self.assertIn("reason", parsed)

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["templates", "--check-url", "https://evil.example.com/a.docx"],
            env={},
            stdout=out,
            stderr=err,
            transport=_fail_if_network_called,
        )
        self.assertEqual(code, 1)
        self.assertIn("Official download URL REJECTED", err.getvalue())


class PrecedentsOfflineValidatorTests(unittest.TestCase):
    def test_validate_slug_valid_and_invalid_offline(self) -> None:
        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["precedents", "--validate-slug", "  an-le-so-01-2016-al  ", "--json"],
            env={},
            stdout=out,
            stderr=err,
            transport=_fail_if_network_called,
        )
        self.assertEqual(code, 0, err.getvalue())
        parsed = json.loads(out.getvalue())
        self.assertTrue(parsed["valid"])
        self.assertEqual(parsed["slug"], "an-le-so-01-2016-al")

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["precedents", "--validate-slug", "an-le-so-01-2016-al"],
            env={},
            stdout=out,
            stderr=err,
            transport=_fail_if_network_called,
        )
        self.assertEqual(code, 0)
        self.assertIn("Case law slug VALID", out.getvalue())

        for bad_slug in ("An-Le-01", "an_le_01", "an--le", "-an-le", "../etc", ""):
            out, err = io.StringIO(), io.StringIO()
            code = run_cli(
                ["precedents", f"--validate-slug={bad_slug}", "--json"],
                env={},
                stdout=out,
                stderr=err,
                transport=_fail_if_network_called,
            )
            self.assertEqual(code, 1, f"Expected invalid for {bad_slug!r}")
            parsed = json.loads(out.getvalue())
            self.assertFalse(parsed["valid"])
            self.assertIn("reason", parsed)

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            ["precedents", "--validate-slug", "Bad_Slug"],
            env={},
            stdout=out,
            stderr=err,
            transport=_fail_if_network_called,
        )
        self.assertEqual(code, 1)
        self.assertIn("Case law slug INVALID", err.getvalue())


class TemplatesAndPrecedentsFlagValidationTests(unittest.TestCase):
    def test_templates_flag_validation_and_ssrf_guard(self) -> None:
        cases = [
            ["templates", "--validate-id", "proc:12345", "--check-url", "https://vbpl.vn/a.pdf"],
            ["templates", "--id", "proc:12345", "--validate-id", "proc:12345"],
            ["templates", "pos", "--query", "flag"],
            ["templates", "--query", "   "],
            ["templates", "--id", "invalid-id"],
            ["templates", "--id", "proc:1.002345_form-01", "--status", "valid"],
            ["templates", "--id", "proc:1.002345_form-01", "extra-query"],
            ["templates", "--as-of", "2026-02-30"],
            ["templates", "--timeout", "0"],
            ["templates", "--page", "0"],
            ["templates", "--page", "1001"],
            ["templates", "--limit", "0"],
            ["templates", "--limit", "101"],
            ["templates", "--domain", "   "],
            ["templates", "--base-url", "http://169.254.169.254/latest"],
            ["templates", "--base-url", "http://evil.example.com/v1/law"],
            ["templates", "--api-key-env", "   "],
            ["templates"],  # missing API key
        ]
        for argv in cases:
            out, err = io.StringIO(), io.StringIO()
            code = run_cli(
                argv,
                env={},
                stdout=out,
                stderr=err,
                transport=_fail_if_network_called,
            )
            self.assertEqual(code, 1, f"Expected exit 1 for {argv}: out={out.getvalue()} err={err.getvalue()}")
            self.assertIn("Error:", err.getvalue())

    def test_precedents_flag_validation_and_ssrf_guard(self) -> None:
        cases = [
            ["precedents", "--validate-slug", "an-le-so-01-2016-al", "--slug", "an-le-so-01-2016-al"],
            ["precedents", "pos", "--query", "flag"],
            ["precedents", "--query", "   "],
            ["precedents", "--slug", "Bad_Slug"],
            ["precedents", "--slug", "an-le-so-01-2016-al", "--year", "2016"],
            ["precedents", "--slug", "an-le-so-01-2016-al", "extra-query"],
            ["precedents", "--as-of", "2026-03-15"],
            ["precedents", "--timeout", "-1"],
            ["precedents", "--page", "0"],
            ["precedents", "--page", "201"],
            ["precedents", "--limit", "0"],
            ["precedents", "--limit", "51"],
            ["precedents", "--year", "1999"],
            ["precedents", "--year", "2101"],
            ["precedents", "--doc-uri", "not-a-uri"],
            ["precedents", "--base-url", "http://evil.example.com/v1/law"],
            ["precedents", "--api-key-env", "   "],
            ["precedents"],  # missing API key
        ]
        for argv in cases:
            out, err = io.StringIO(), io.StringIO()
            code = run_cli(
                argv,
                env={},
                stdout=out,
                stderr=err,
                transport=_fail_if_network_called,
            )
            self.assertEqual(code, 1, f"Expected exit 1 for {argv}: out={out.getvalue()} err={err.getvalue()}")
            self.assertIn("Error:", err.getvalue())


class TemplatesAndPrecedentsLiveMockTests(unittest.TestCase):
    def test_templates_list_human_and_json(self) -> None:
        captured: list[tuple[str, str, Mapping[str, str]]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            captured.append((method, url, headers))
            return _json_response(200, SAMPLE_TEMPLATES_LIST)

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            [
                "templates",
                "đăng ký doanh nghiệp",
                "--source-type",
                "procedure",
                "--status",
                "valid",
                "--domain",
                "doanh-nghiep",
                "--as-of",
                "2026-03-15",
                "--page",
                "2",
                "--limit",
                "10",
                "--base-url",
                "http://127.0.0.1:9999",
            ],
            env={"DOS_API_KEY": "dos_sk_test_templates_list_12345"},
            stdout=out,
            stderr=err,
            transport=transport,
        )
        self.assertEqual(code, 0, err.getvalue())
        self.assertEqual(len(captured), 1)
        method, url, headers = captured[0]
        self.assertEqual(method, "GET")
        self.assertEqual(headers.get("Authorization"), "Bearer dos_sk_test_templates_list_12345")
        parsed_url = urllib.parse.urlparse(url)
        self.assertEqual(parsed_url.path, "/templates")
        qs = urllib.parse.parse_qs(parsed_url.query)
        self.assertEqual(qs["q"], ["đăng ký doanh nghiệp"])
        self.assertEqual(qs["source_type"], ["procedure"])
        self.assertEqual(qs["status"], ["valid"])
        self.assertEqual(qs["domain"], ["doanh-nghiep"])
        self.assertEqual(qs["as_of_date"], ["2026-03-15"])
        self.assertEqual(qs["page"], ["2"])
        self.assertEqual(qs["limit"], ["10"])

        text = out.getvalue()
        self.assertIn("Templates (as of 2026-03-15)", text)
        self.assertIn("proc:1.002345_form-01", text)
        self.assertIn("https://dichvucong.gov.vn/p/home/dvc-download.docx", text)
        self.assertNotIn("dos_sk_test_templates_list_12345", text)

        # --query flag + --json output
        out_json, err_json = io.StringIO(), io.StringIO()
        code = run_cli(
            [
                "templates",
                "--query",
                "đăng ký doanh nghiệp",
                "--json",
                "--base-url",
                "http://127.0.0.1:9999",
            ],
            env={"DOS_API_KEY": "dos_sk_test_templates_list_12345"},
            stdout=out_json,
            stderr=err_json,
            transport=transport,
        )
        self.assertEqual(code, 0, err_json.getvalue())
        parsed_json = json.loads(out_json.getvalue())
        self.assertEqual(parsed_json["items"][0]["id"], "proc:1.002345_form-01")

    def test_templates_detail_human_and_json(self) -> None:
        captured_urls: list[str] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            captured_urls.append(url)
            return _json_response(200, SAMPLE_TEMPLATE_DETAIL)

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            [
                "templates",
                "--id",
                "proc:1.002345_form-01",
                "--as-of",
                "2026-03-15",
                "--base-url",
                "http://127.0.0.1:9999",
            ],
            env={"DOS_API_KEY": "dos_sk_test_tpl_detail_999"},
            stdout=out,
            stderr=err,
            transport=transport,
        )
        self.assertEqual(code, 0, err.getvalue())
        self.assertIn("/templates/proc%3A1.002345_form-01?as_of_date=2026-03-15", captured_urls[0])
        self.assertIn("Phụ lục I-2", out.getvalue())
        self.assertIn("Legal bases (1):", out.getvalue())
        self.assertIn("Preview:", out.getvalue())

        out_json, err_json = io.StringIO(), io.StringIO()
        code = run_cli(
            [
                "templates",
                "--id",
                "proc:1.002345_form-01",
                "--json",
                "--base-url",
                "http://127.0.0.1:9999",
            ],
            env={"DOS_API_KEY": "dos_sk_test_tpl_detail_999"},
            stdout=out_json,
            stderr=err_json,
            transport=transport,
        )
        self.assertEqual(code, 0, err_json.getvalue())
        self.assertEqual(json.loads(out_json.getvalue())["id"], "proc:1.002345_form-01")

    def test_precedents_list_and_detail_human_and_json(self) -> None:
        captured: list[str] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            captured.append(url)
            parsed = urllib.parse.urlparse(url)
            if parsed.path == "/case-law":
                return _json_response(200, SAMPLE_PRECEDENTS_LIST)
            if parsed.path == "/case-law/an-le-so-01-2016-al":
                return _json_response(200, SAMPLE_PRECEDENT_DETAIL)
            return _json_response(404, {"error": {"message": "not found"}})

        # List human-readable
        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            [
                "precedents",
                "giết người",
                "--domain",
                "hinh-su",
                "--status",
                "active",
                "--year",
                "2016",
                "--doc-uri",
                "vn/bl/1999/15-1999-qh10",
                "--page",
                "1",
                "--limit",
                "10",
                "--base-url",
                "http://127.0.0.1:9999",
            ],
            env={"DOS_API_KEY": "dos_sk_test_prec_list_12345"},
            stdout=out,
            stderr=err,
            transport=transport,
        )
        self.assertEqual(code, 0, err.getvalue())
        parsed_url = urllib.parse.urlparse(captured[0])
        qs = urllib.parse.parse_qs(parsed_url.query)
        self.assertEqual(qs["q"], ["giết người"])
        self.assertEqual(qs["domain"], ["hinh-su"])
        self.assertEqual(qs["status"], ["active"])
        self.assertEqual(qs["year"], ["2016"])
        self.assertEqual(qs["doc_uri"], ["vn/bl/1999/15-1999-qh10"])
        self.assertEqual(qs["page"], ["1"])
        self.assertEqual(qs["limit"], ["10"])
        self.assertNotIn("as_of_date", qs)
        self.assertIn("01/2016/AL", out.getvalue())
        self.assertIn("an-le-so-01-2016-al", out.getvalue())

        # List --query + --json
        out_json, err_json = io.StringIO(), io.StringIO()
        code = run_cli(
            [
                "precedents",
                "--query",
                "giết người",
                "--json",
                "--base-url",
                "http://127.0.0.1:9999",
            ],
            env={"DOS_API_KEY": "dos_sk_test_prec_list_12345"},
            stdout=out_json,
            stderr=err_json,
            transport=transport,
        )
        self.assertEqual(code, 0, err_json.getvalue())
        self.assertEqual(json.loads(out_json.getvalue())["items"][0]["slug"], "an-le-so-01-2016-al")

        # Detail human-readable
        out_d, err_d = io.StringIO(), io.StringIO()
        code = run_cli(
            [
                "precedents",
                "--slug",
                "an-le-so-01-2016-al",
                "--base-url",
                "http://127.0.0.1:9999",
            ],
            env={"DOS_API_KEY": "dos_sk_test_prec_list_12345"},
            stdout=out_d,
            stderr=err_d,
            transport=transport,
        )
        self.assertEqual(code, 0, err_d.getvalue())
        self.assertIn("01/2016/AL", out_d.getvalue())
        self.assertIn("Legal bases (1):", out_d.getvalue())
        self.assertIn("vn/bl/1999/15-1999-qh10/art-93", out_d.getvalue())

        # Detail --json
        out_dj, err_dj = io.StringIO(), io.StringIO()
        code = run_cli(
            [
                "precedents",
                "--slug",
                "an-le-so-01-2016-al",
                "--json",
                "--base-url",
                "http://127.0.0.1:9999",
            ],
            env={"DOS_API_KEY": "dos_sk_test_prec_list_12345"},
            stdout=out_dj,
            stderr=err_dj,
            transport=transport,
        )
        self.assertEqual(code, 0, err_dj.getvalue())
        self.assertEqual(json.loads(out_dj.getvalue())["slug"], "an-le-so-01-2016-al")

    def test_secret_redaction_on_api_errors(self) -> None:
        secret = "dos_sk_super_secret_do_not_leak_987654"

        def leak_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return _json_response(
                401,
                {
                    "error": {
                        "type": "permission_error",
                        "code": "UNAUTHORIZED",
                        "message": f"Denied for {headers.get('Authorization')} ({secret})",
                    }
                },
            )

        for argv in (
            ["templates", "--api-key", secret, "--base-url", "http://127.0.0.1:9999"],
            ["templates", "--api-key", secret, "--base-url", "http://127.0.0.1:9999", "--json"],
            ["templates", "--id", "proc:1.002345_form-01", "--api-key", secret, "--base-url", "http://127.0.0.1:9999", "--json"],
            ["precedents", "--api-key", secret, "--base-url", "http://127.0.0.1:9999"],
            ["precedents", "--api-key", secret, "--base-url", "http://127.0.0.1:9999", "--json"],
            ["precedents", "--slug", "an-le-so-01-2016-al", "--api-key", secret, "--base-url", "http://127.0.0.1:9999", "--json"],
        ):
            out, err = io.StringIO(), io.StringIO()
            code = run_cli(
                argv,
                env={},
                stdout=out,
                stderr=err,
                transport=leak_transport,
            )
            self.assertEqual(code, 1)
            combined = out.getvalue() + err.getvalue()
            self.assertNotIn(secret, combined, f"Secret leaked for {argv}: {combined}")
            self.assertIn("[REDACTED]", combined)

    def test_empty_results_and_unexpected_exception_redaction(self) -> None:
        secret = "dos_sk_transport_boom_secret_112233"

        def empty_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed = urllib.parse.urlparse(url)
            if parsed.path == "/templates":
                return _json_response(
                    200,
                    {
                        "items": [],
                        "pagination": {"page": 1, "limit": 20, "total": 0, "total_pages": 0},
                        "as_of_date": "2026-03-15",
                        "filters": {},
                        "counts_by_source": {"all": 0, "procedure": 0, "appendix": 0},
                        "available_domains": [],
                    },
                )
            return _json_response(
                200,
                {
                    "items": [],
                    "total": 0,
                    "page": 1,
                    "limit": 20,
                    "facets": {"domains": [], "statuses": [], "years": []},
                },
            )

        out_t, err_t = io.StringIO(), io.StringIO()
        code_t = run_cli(
            ["templates", "--base-url", "http://127.0.0.1:9999"],
            env={"DOS_API_KEY": secret},
            stdout=out_t,
            stderr=err_t,
            transport=empty_transport,
        )
        self.assertEqual(code_t, 0, err_t.getvalue())
        self.assertIn("No templates matched the filters.", out_t.getvalue())

        out_p, err_p = io.StringIO(), io.StringIO()
        code_p = run_cli(
            ["precedents", "--base-url", "http://127.0.0.1:9999"],
            env={"DOS_API_KEY": secret},
            stdout=out_p,
            stderr=err_p,
            transport=empty_transport,
        )
        self.assertEqual(code_p, 0, err_p.getvalue())
        self.assertIn("No case law precedents matched the filters.", out_p.getvalue())

        def boom_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            raise RuntimeError(f"socket timeout with Bearer {secret}")

        for argv in (
            ["templates", "--base-url", "http://127.0.0.1:9999", "--json"],
            ["precedents", "--base-url", "http://127.0.0.1:9999", "--json"],
        ):
            out_b, err_b = io.StringIO(), io.StringIO()
            code_b = run_cli(
                argv,
                env={"DOS_API_KEY": secret},
                stdout=out_b,
                stderr=err_b,
                transport=boom_transport,
            )
            self.assertEqual(code_b, 1)
            self.assertNotIn(secret, err_b.getvalue())
            self.assertIn("[REDACTED]", err_b.getvalue())

    def test_templates_curated_source_type_and_docx_cli(self) -> None:
        docx_bytes = b"PK\x03\x04\xff\xfe\x80\x00curated-docx-payload"
        secret = "dos_sk_docx_cli_secret_445566"
        captured_urls: list[str] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            captured_urls.append(url)
            parsed = urllib.parse.urlparse(url)
            if parsed.path.endswith("/curated%3Aforbidden/docx"):
                return _json_response(
                    401,
                    {
                        "error": {
                            "code": "UNAUTHORIZED",
                            "message": f"Denied for {secret}",
                        }
                    },
                )
            if parsed.path.endswith("/docx"):
                return HttpResponse(
                    status=200,
                    headers={
                        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                        "Content-Disposition": 'attachment; filename="hop-dong-lao-dong.docx"',
                        "X-Request-Id": "req_cli_docx_1",
                    },
                    body=docx_bytes,
                )
            return _json_response(
                200,
                {
                    **SAMPLE_TEMPLATES_LIST,
                    "counts_by_source": {
                        "all": 39,
                        "curated_contract": 38,
                        "procedure": 1,
                        "appendix": 0,
                    },
                },
            )

        # --source-type curated_contract
        out_list, err_list = io.StringIO(), io.StringIO()
        code = run_cli(
            [
                "templates",
                "--source-type",
                "curated_contract",
                "--base-url",
                "http://127.0.0.1:9999",
            ],
            env={"DOS_API_KEY": secret},
            stdout=out_list,
            stderr=err_list,
            transport=transport,
        )
        self.assertEqual(code, 0, err_list.getvalue())
        self.assertIn("curated_contract=38", out_list.getvalue())
        self.assertIn("source_type=curated_contract", captured_urls[-1])

        # --docx writes raw binary bytes, refuses overwrite without --force, overwrites with --force
        with tempfile.TemporaryDirectory() as tmpdir:
            target = Path(tmpdir) / "nested" / "contract.docx"
            out_dl, err_dl = io.StringIO(), io.StringIO()
            code = run_cli(
                [
                    "templates",
                    "--docx",
                    "curated:hop-dong-lao-dong",
                    "--out",
                    str(target),
                    "--json",
                    "--base-url",
                    "http://127.0.0.1:9999",
                ],
                env={"DOS_API_KEY": secret},
                stdout=out_dl,
                stderr=err_dl,
                transport=transport,
            )
            self.assertEqual(code, 0, err_dl.getvalue())
            self.assertEqual(target.read_bytes(), docx_bytes)
            payload = json.loads(out_dl.getvalue())
            self.assertTrue(payload["ok"])
            self.assertEqual(payload["id"], "curated:hop-dong-lao-dong")
            self.assertEqual(payload["bytes"], len(docx_bytes))
            self.assertEqual(payload["filename"], "hop-dong-lao-dong.docx")
            self.assertEqual(payload["request_id"], "req_cli_docx_1")

            # Existing file without --force fails before network call
            out_exists, err_exists = io.StringIO(), io.StringIO()
            code_exists = run_cli(
                [
                    "templates",
                    "--docx",
                    "curated:hop-dong-lao-dong",
                    "--out",
                    str(target),
                    "--base-url",
                    "http://127.0.0.1:9999",
                ],
                env={"DOS_API_KEY": secret},
                stdout=out_exists,
                stderr=err_exists,
                transport=_fail_if_network_called,
            )
            self.assertEqual(code_exists, 1)
            self.assertIn("already exists", err_exists.getvalue())

            # Existing file with --force succeeds in human mode
            out_force, err_force = io.StringIO(), io.StringIO()
            code_force = run_cli(
                [
                    "templates",
                    "--docx",
                    "curated:hop-dong-lao-dong",
                    "--out",
                    str(target),
                    "--force",
                    "--base-url",
                    "http://127.0.0.1:9999",
                ],
                env={"DOS_API_KEY": secret},
                stdout=out_force,
                stderr=err_force,
                transport=transport,
            )
            self.assertEqual(code_force, 0, err_force.getvalue())
            self.assertIn("Downloaded curated:hop-dong-lao-dong", out_force.getvalue())

            # Directory target rejected
            out_dir, err_dir = io.StringIO(), io.StringIO()
            code_dir = run_cli(
                [
                    "templates",
                    "--docx",
                    "curated:hop-dong-lao-dong",
                    "--out",
                    tmpdir,
                    "--base-url",
                    "http://127.0.0.1:9999",
                ],
                env={"DOS_API_KEY": secret},
                stdout=out_dir,
                stderr=err_dir,
                transport=_fail_if_network_called,
            )
            self.assertEqual(code_dir, 1)
            self.assertIn("directory", err_dir.getvalue())

        # Secret redaction on --docx API error
        for extra in ([], ["--json"]):
            out_err, err_err = io.StringIO(), io.StringIO()
            code_err = run_cli(
                [
                    "templates",
                    "--docx",
                    "curated:forbidden",
                    "--api-key",
                    secret,
                    "--base-url",
                    "http://127.0.0.1:9999",
                    *extra,
                ],
                env={},
                stdout=out_err,
                stderr=err_err,
                transport=transport,
            )
            self.assertEqual(code_err, 1)
            combined = out_err.getvalue() + err_err.getvalue()
            self.assertNotIn(secret, combined)
            self.assertIn("[REDACTED]", combined)

        # Invalid --docx combinations rejected offline
        for bad_argv in (
            ["templates", "--docx", "proc:1.002345_form-01"],
            ["templates", "--docx", "curated:hop-dong", "--id", "proc:1.002345_form-01"],
            ["templates", "--docx", "curated:hop-dong", "--status", "valid"],
            ["templates", "--out", "out.docx"],
            ["templates", "--force"],
        ):
            out_b, err_b = io.StringIO(), io.StringIO()
            code_b = run_cli(
                bad_argv,
                env={},
                stdout=out_b,
                stderr=err_b,
                transport=_fail_if_network_called,
            )
            self.assertEqual(code_b, 1, f"Expected exit 1 for {bad_argv}")
            self.assertIn("Error:", err_b.getvalue())

    def test_templates_detail_sanitizes_control_chars_and_validates_docx_path(self) -> None:
        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return _json_response(
                200,
                {
                    **SAMPLE_TEMPLATE_DETAIL,
                    "id": "curated:hop-dong-lao-dong",
                    "source_type": "curated_contract",
                    "category": "lao-dong-nhan-su\x1b[31m",
                    "language": "vi\x07",
                    "summary": "Safe summary\x1b]0;pwned\x07",
                    "docx_download_path": "/v1/law/templates/curated:hop-dong-lao-dong/docx\x1b[2J",
                },
            )

        out, err = io.StringIO(), io.StringIO()
        code = run_cli(
            [
                "templates",
                "--id",
                "curated:hop-dong-lao-dong",
                "--base-url",
                "http://127.0.0.1:9999",
            ],
            env={"DOS_API_KEY": "dos_sk_test_sanitize_12345"},
            stdout=out,
            stderr=err,
            transport=transport,
        )
        self.assertEqual(code, 0, err.getvalue())
        rendered = out.getvalue()
        self.assertNotIn("\x1b", rendered)
        self.assertNotIn("\x07", rendered)
        self.assertNotIn("DOCX Export:", rendered)
        self.assertIn("Category: lao-dong-nhan-su[31m", rendered)
        self.assertIn("Language: vi", rendered)


if __name__ == "__main__":
    unittest.main()
