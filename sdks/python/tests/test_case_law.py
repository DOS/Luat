import json
import unittest
import urllib.parse
from typing import Any, Mapping, get_args

import dos_law
from dos_law import (
    ANLE_SOURCE_URL_PREFIX,
    CASE_LAW_DOMAINS,
    CASE_LAW_MCP_TOOL_NAMES,
    CASE_LAW_STATUSES,
    EXPECTED_MCP_TOOL_NAMES,
    AsyncDosLawClient,
    AsyncDosLawMcpClient,
    CaseLawDomain,
    CaseLawDomainFacet,
    CaseLawFacets,
    CaseLawLegalBasis,
    CaseLawPrecedentDetail,
    CaseLawPrecedentSummary,
    CaseLawSearchInput,
    CaseLawSearchOutput,
    CaseLawStatus,
    CaseLawStatusFacet,
    CaseLawYearFacet,
    DosLawApiError,
    DosLawClient,
    DosLawMcpClient,
    GetCaseLawPrecedentInput,
    HttpResponse,
    is_valid_case_law_slug,
)

SAMPLE_PRECEDENT_SUMMARY: CaseLawPrecedentSummary = {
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
    "legal_basis_count": 2,
    "linked_legal_basis_count": 1,
}

SAMPLE_LEGAL_BASIS: CaseLawLegalBasis = {
    "id": "01950000-0000-7000-8000-000000000201",
    "citation_text": "Điều 93 Bộ luật Hình sự 1999",
    "doc_uri": "vn/bl/1999/15-1999-qh10",
    "node_uri": "vn/bl/1999/15-1999-qh10/art-93",
    "linked_doc_title": "Bộ luật Hình sự 1999",
    "ordinal": 0,
}

SAMPLE_PRECEDENT_DETAIL: CaseLawPrecedentDetail = {
    **SAMPLE_PRECEDENT_SUMMARY,
    "full_text": "Nội dung toàn văn Án lệ số 01/2016/AL...",
    "legal_bases": [SAMPLE_LEGAL_BASIS],
}

SAMPLE_SEARCH_OUTPUT: CaseLawSearchOutput = {
    "items": [SAMPLE_PRECEDENT_SUMMARY],
    "total": 1,
    "page": 1,
    "limit": 20,
    "facets": {
        "domains": [{"domain_slug": "hinh-su", "count": 1}],
        "statuses": [{"status": "active", "count": 1}],
        "years": [{"year": 2016, "count": 1}],
    },
}


class CaseLawConstantsAndSlugTests(unittest.TestCase):
    def test_constants_types_and_stage_a_exports(self) -> None:
        self.assertEqual(CASE_LAW_STATUSES, ("active", "superseded", "revoked"))
        self.assertEqual(get_args(CaseLawStatus), CASE_LAW_STATUSES)
        self.assertEqual(
            CASE_LAW_DOMAINS,
            (
                "dan-su",
                "hinh-su",
                "hanh-chinh",
                "kinh-doanh-thuong-mai",
                "lao-dong",
                "hon-nhan-gia-dinh",
                "dat-dai",
                "thue-tai-chinh",
                "khac",
            ),
        )
        self.assertEqual(len(CASE_LAW_DOMAINS), 9)
        self.assertEqual(get_args(CaseLawDomain), CASE_LAW_DOMAINS)
        self.assertEqual(ANLE_SOURCE_URL_PREFIX, "https://anle.toaan.gov.vn/")
        self.assertEqual(
            CASE_LAW_MCP_TOOL_NAMES, ("search_precedents", "get_precedent")
        )
        # Stage B (v0.16.0): default expected MCP tools include all 16 canonical tools.
        self.assertEqual(len(EXPECTED_MCP_TOOL_NAMES), 16)
        self.assertEqual(EXPECTED_MCP_TOOL_NAMES[12], "search_precedents")
        self.assertEqual(EXPECTED_MCP_TOOL_NAMES[13], "get_precedent")

        for symbol in (
            "ANLE_SOURCE_URL_PREFIX",
            "CASE_LAW_DOMAINS",
            "CASE_LAW_MCP_TOOL_NAMES",
            "CASE_LAW_STATUSES",
            "CaseLawDomain",
            "CaseLawDomainFacet",
            "CaseLawFacets",
            "CaseLawLegalBasis",
            "CaseLawPrecedentDetail",
            "CaseLawPrecedentSummary",
            "CaseLawSearchInput",
            "CaseLawSearchOutput",
            "CaseLawStatus",
            "CaseLawStatusFacet",
            "CaseLawYearFacet",
            "GetCaseLawPrecedentInput",
            "is_valid_case_law_slug",
        ):
            self.assertIn(symbol, dos_law.__all__)
            self.assertTrue(hasattr(dos_law, symbol))

        # Reference TypedDict types so static/runtime sanity is verified.
        _search_input: CaseLawSearchInput = {"q": "thừa kế", "page": 1, "limit": 10}
        _get_input: GetCaseLawPrecedentInput = {"slug": "an-le-so-01-2016-al"}
        _facets: CaseLawFacets = SAMPLE_SEARCH_OUTPUT["facets"]
        _d: CaseLawDomainFacet = _facets["domains"][0]
        _s: CaseLawStatusFacet = _facets["statuses"][0]
        _y: CaseLawYearFacet = _facets["years"][0]
        self.assertEqual(_search_input["limit"], 10)
        self.assertEqual(_get_input["slug"], "an-le-so-01-2016-al")
        self.assertEqual((_d["count"], _s["count"], _y["count"]), (1, 1, 1))

    def test_is_valid_case_law_slug(self) -> None:
        for valid in (
            "a",
            "0",
            "an-le-so-01-2016-al",
            "  an-le-so-70-2023-al  ",
            "a" * 160,
        ):
            self.assertTrue(is_valid_case_law_slug(valid), f"Expected valid: {valid!r}")

        for invalid in (
            "",
            "   ",
            "a" * 161,
            "An-Le-01",
            "an_le_01",
            "-an-le",
            "an-le-",
            "an--le",
            "an-le/01",
            "../an-le",
            "án-lệ-01",
            "an le 01",
            "an-le\n01",
            None,
            123,
        ):
            self.assertFalse(
                is_valid_case_law_slug(invalid),  # type: ignore[arg-type]
                f"Expected invalid: {invalid!r}",
            )


class CaseLawSyncClientTests(unittest.TestCase):
    def test_search_case_law_precedents_no_filters_and_all_filters(self) -> None:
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
                body=json.dumps(SAMPLE_SEARCH_OUTPUT).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test_key", transport=transport)
        res_empty = client.search_case_law_precedents()
        self.assertEqual(res_empty["total"], 1)

        res_full = client.search_case_law_precedents(
            q="  hợp đồng đặt cọc  ",
            domain="  dan-su ",  # type: ignore[arg-type]
            status=" active ",  # type: ignore[arg-type]
            year=2023,
            doc_uri=" vn/bl/2015/91-2015-qh13 ",
            page=2,
            limit=25,
        )
        self.assertEqual(res_full["items"][0]["slug"], "an-le-so-01-2016-al")

        self.assertEqual(
            captured,
            [
                ("GET", "/v1/law/case-law", {}),
                (
                    "GET",
                    "/v1/law/case-law",
                    {
                        "q": ["hợp đồng đặt cọc"],
                        "domain": ["dan-su"],
                        "status": ["active"],
                        "year": ["2023"],
                        "doc_uri": ["vn/bl/2015/91-2015-qh13"],
                        "page": ["2"],
                        "limit": ["25"],
                    },
                ),
            ],
        )

    def test_search_case_law_precedents_validation_rejects_without_http(self) -> None:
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
            {"q": "a" * 301},
            {"q": 123},
            {"domain": "unknown-domain"},
            {"domain": 42},
            {"status": "draft"},
            {"status": 42},
            {"year": True},
            {"year": False},
            {"year": 1999},
            {"year": 2101},
            {"year": 2020.5},
            {"year": "2020"},
            {"doc_uri": "not-a-uri"},
            {"doc_uri": "vn/bl/2015/91-2015-qh13/art-10"},
            {"doc_uri": 123},
            {"page": True},
            {"page": False},
            {"page": 0},
            {"page": -1},
            {"page": 201},
            {"page": 1.5},
            {"limit": True},
            {"limit": False},
            {"limit": 0},
            {"limit": 51},
            {"limit": 10.5},
        ]

        for kwargs in invalid_kwargs_list:
            with self.subTest(kwargs=kwargs):
                with self.assertRaises(ValueError):
                    client.search_case_law_precedents(**kwargs)

        self.assertFalse(called)

    def test_get_case_law_precedent_valid_invalid_and_404(self) -> None:
        paths: list[str] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed = urllib.parse.urlparse(url)
            paths.append(parsed.path)
            if parsed.path.endswith("/missing-slug"):
                return HttpResponse(
                    status=404,
                    headers={"content-type": "application/json"},
                    body=json.dumps(
                        {"error": {"code": "NOT_FOUND", "message": "Precedent not found"}}
                    ).encode("utf-8"),
                )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(SAMPLE_PRECEDENT_DETAIL).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test_key", transport=transport)
        detail = client.get_case_law_precedent("  an-le-so-01-2016-al  ")
        self.assertEqual(detail["precedent_number"], "01/2016/AL")
        self.assertEqual(len(detail["legal_bases"]), 1)

        with self.assertRaises(DosLawApiError) as ctx:
            client.get_case_law_precedent("missing-slug")
        self.assertEqual(ctx.exception.status, 404)
        self.assertEqual(ctx.exception.code, "NOT_FOUND")

        for bad_slug in ("", "   ", "An-Le-01", "../etc/passwd", "a" * 161, 123):
            with self.assertRaises(ValueError):
                client.get_case_law_precedent(bad_slug)  # type: ignore[arg-type]

        self.assertEqual(
            paths,
            [
                "/v1/law/case-law/an-le-so-01-2016-al",
                "/v1/law/case-law/missing-slug",
            ],
        )

    def test_case_law_rest_retries_on_503(self) -> None:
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
                body=json.dumps(SAMPLE_PRECEDENT_DETAIL).encode("utf-8"),
            )

        client = DosLawClient(
            "dos_sk_test_key",
            transport=transport,
            sleep=lambda _: None,
            max_retries=2,
        )
        res = client.get_case_law_precedent("an-le-so-01-2016-al")
        self.assertEqual(res["slug"], "an-le-so-01-2016-al")
        self.assertEqual(attempts, 2)


class CaseLawSyncMcpTests(unittest.TestCase):
    def test_mcp_search_precedents_and_get_precedent(self) -> None:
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
        mcp.search_precedents()
        mcp.search_precedents(
            q="  đất đai ",
            domain="dat-dai",
            status="superseded",
            year=2020,
            doc_uri="vn/luat/2013/45-2013-qh13",
            page=1,
            limit=10,
        )
        mcp.get_precedent(slug=" an-le-so-01-2016-al ")

        self.assertEqual(len(rpc_calls), 3)
        self.assertEqual(
            rpc_calls[0]["params"],
            {"name": "search_precedents", "arguments": {}},
        )
        self.assertEqual(
            rpc_calls[1]["params"],
            {
                "name": "search_precedents",
                "arguments": {
                    "q": "đất đai",
                    "domain": "dat-dai",
                    "status": "superseded",
                    "year": 2020,
                    "doc_uri": "vn/luat/2013/45-2013-qh13",
                    "page": 1,
                    "limit": 10,
                },
            },
        )
        self.assertEqual(
            rpc_calls[2]["params"],
            {"name": "get_precedent", "arguments": {"slug": "an-le-so-01-2016-al"}},
        )

        # Client-side validation rejects without invoking transport.
        with self.assertRaises(ValueError):
            mcp.search_precedents(year=True)
        with self.assertRaises(ValueError):
            mcp.get_precedent(slug="INVALID_SLUG")
        self.assertEqual(len(rpc_calls), 3)


class CaseLawAsyncTests(unittest.IsolatedAsyncioTestCase):
    async def test_async_rest_search_and_get_precedent(self) -> None:
        captured: list[tuple[str, str, dict[str, list[str]]]] = []

        async def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed = urllib.parse.urlparse(url)
            captured.append((method, parsed.path, urllib.parse.parse_qs(parsed.query)))
            payload = (
                SAMPLE_SEARCH_OUTPUT
                if parsed.path == "/v1/law/case-law"
                else SAMPLE_PRECEDENT_DETAIL
            )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(payload).encode("utf-8"),
            )

        async with AsyncDosLawClient("dos_sk_test_key", transport=transport) as client:
            search_res = await client.search_case_law_precedents(
                q="giết người",
                domain="hinh-su",
                status="active",
                year=2016,
                page=1,
                limit=5,
            )
            self.assertEqual(search_res["total"], 1)

            detail_res = await client.get_case_law_precedent("an-le-so-01-2016-al")
            self.assertEqual(detail_res["slug"], "an-le-so-01-2016-al")

            with self.assertRaises(ValueError):
                await client.search_case_law_precedents(limit=True)
            with self.assertRaises(ValueError):
                await client.search_case_law_precedents(page=False)
            with self.assertRaises(ValueError):
                await client.search_case_law_precedents(year=1999)
            with self.assertRaises(ValueError):
                await client.get_case_law_precedent("../bad")

        self.assertEqual(
            captured,
            [
                (
                    "GET",
                    "/v1/law/case-law",
                    {
                        "q": ["giết người"],
                        "domain": ["hinh-su"],
                        "status": ["active"],
                        "year": ["2016"],
                        "page": ["1"],
                        "limit": ["5"],
                    },
                ),
                ("GET", "/v1/law/case-law/an-le-so-01-2016-al", {}),
            ],
        )

    async def test_async_mcp_search_and_get_precedent(self) -> None:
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
            await mcp.search_precedents(
                q="lao động", domain="lao-dong", status="active", limit=15
            )
            await mcp.get_precedent(slug="an-le-so-01-2016-al")

            with self.assertRaises(ValueError):
                await mcp.search_precedents(limit=51)
            with self.assertRaises(ValueError):
                await mcp.get_precedent(slug="")

        self.assertEqual(len(rpc_calls), 2)
        self.assertEqual(
            rpc_calls[0]["params"],
            {
                "name": "search_precedents",
                "arguments": {
                    "q": "lao động",
                    "domain": "lao-dong",
                    "status": "active",
                    "limit": 15,
                },
            },
        )
        self.assertEqual(
            rpc_calls[1]["params"],
            {"name": "get_precedent", "arguments": {"slug": "an-le-so-01-2016-al"}},
        )


if __name__ == "__main__":
    unittest.main()
