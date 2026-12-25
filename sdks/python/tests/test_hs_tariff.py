from __future__ import annotations

import http.server
import json
import math
import threading
import unittest
import urllib.parse
from typing import Any, Mapping, get_args

import dos_law
from dos_law import (
    EXPECTED_MCP_TOOL_NAMES,
    HS_CODE_LEVELS,
    HS_FTA_REGIMES,
    HS_MCP_TOOL_NAMES,
    HS_TARIFF_CURRENCIES,
    HS_TARIFF_REGIMES,
    AsyncDosLawClient,
    AsyncDosLawMcpClient,
    DosLawClient,
    DosLawMcpClient,
    HsCodeBreadcrumbItem,
    HsCodeDetail,
    HsCodeLevel,
    HsCodeSearchResponse,
    HsCodeSummary,
    HsFtaRegime,
    HsTariffCalculateRequest,
    HsTariffCalculateResponse,
    HsTariffCurrency,
    HsTariffRate,
    HsTariffRegime,
    HttpResponse,
    SearchHsCodesMcpOutput,
    is_hs_fta_regime,
    is_safe_hs_source_url,
    is_valid_hs_chapter,
    is_valid_hs_code,
    normalize_hs_code_input,
)

SAMPLE_HS_SUMMARY: HsCodeSummary = {
    "code": "84713020",
    "code_formatted": "8471.30.20",
    "parent_code": "847130",
    "level": 8,
    "chapter": "84",
    "description_vi": "Máy tính xách tay, kể cả notebook và subnotebook",
    "description_en": "Laptops including notebooks and subnotebooks",
    "unit_vi": "Chiếc",
    "unit_en": "Unit",
    "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
    "source_url": "https://customs.gov.vn/index.jsp?pageId=5281",
    "valid_range": ["2023-07-15", None],
    "mfn_rate_pct": 0.0,
    "mfn_rate_text": "0%",
    "best_fta_regime": "EVFTA",
    "best_fta_rate_pct": 0.0,
    "best_fta_rate_text": "0%",
    "best_fta_co_form": "EUR.1",
    "updated_at": "2026-01-10T00:00:00Z",
}

SAMPLE_HS_RATE: HsTariffRate = {
    "id": "01960000-0000-7000-8000-000000000001",
    "hs_code": "84713020",
    "regime": "EVFTA",
    "rate_pct": 0.0,
    "rate_text": "0%",
    "in_quota_rate_pct": None,
    "out_quota_rate_pct": None,
    "co_form": "EUR.1",
    "source_doc_uri": "vn/nd/2022/116-2022-nd-cp",
    "source_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158301",
    "notes": None,
    "effective_year": 2026,
    "is_overlay": False,
    "valid_range": ["2026-01-01", "2027-01-01"],
    "updated_at": "2026-01-10T00:00:00Z",
}

SAMPLE_BREADCRUMB: HsCodeBreadcrumbItem = {
    "code": "84",
    "code_formatted": "84",
    "level": 2,
    "description_vi": "Lò phản ứng hạt nhân, nồi hơi, máy và thiết bị cơ khí",
    "description_en": "Nuclear reactors, boilers, machinery and mechanical appliances",
}

SAMPLE_HS_DETAIL: HsCodeDetail = {
    **SAMPLE_HS_SUMMARY,
    "as_of": "2026-06-01",
    "breadcrumb": [SAMPLE_BREADCRUMB],
    "children": [],
    "rates": [SAMPLE_HS_RATE],
    "best_preferential_rate": SAMPLE_HS_RATE,
}

SAMPLE_HS_SEARCH_RESPONSE: HsCodeSearchResponse = {
    "items": [SAMPLE_HS_SUMMARY],
    "total": 1,
    "page": 1,
    "limit": 20,
    "as_of": "2026-06-01",
}

SAMPLE_HS_CALC_REQUEST: HsTariffCalculateRequest = {
    "hs_code": "84713020",
    "cif_value": 1000.0,
    "currency": "USD",
    "exchange_rate_vnd": 25000.0,
    "regime": "EVFTA",
    "vat_rate_pct": 8.0,
    "sct_rate_pct": 0.0,
    "as_of": "2026-06-01",
}

SAMPLE_HS_CALC_RESPONSE: HsTariffCalculateResponse = {
    "hs_code": "84713020",
    "code_formatted": "8471.30.20",
    "description_vi": "Máy tính xách tay, kể cả notebook và subnotebook",
    "regime": "EVFTA",
    "co_form": "EUR.1",
    "as_of": "2026-06-01",
    "cif_value": 1000.0,
    "currency": "USD",
    "exchange_rate_vnd": 25000.0,
    "cif_value_vnd": 25000000.0,
    "import_duty_rate_pct": 0.0,
    "import_duty_rate_text": "0%",
    "import_duty_vnd": 0.0,
    "sct_rate_pct": 0.0,
    "sct_vnd": 0.0,
    "vat_rate_pct": 8.0,
    "vat_rate_text": "8%",
    "vat_vnd": 2000000.0,
    "total_tax_vnd": 2000000.0,
    "landed_cost_vnd": 27000000.0,
    "source_doc_uri": "vn/nd/2022/116-2022-nd-cp",
    "notes": None,
}

SAMPLE_MCP_SEARCH_OUTPUT: SearchHsCodesMcpOutput = {
    "items": [SAMPLE_HS_SUMMARY],
    "total": 1,
    "as_of": "2026-06-01",
}


class HsTariffConstantsAndHelpersTests(unittest.TestCase):
    def test_constants_types_and_exports(self) -> None:
        self.assertEqual(len(HS_TARIFF_REGIMES), 21)
        self.assertEqual(get_args(HsTariffRegime), HS_TARIFF_REGIMES)
        self.assertEqual(len(HS_FTA_REGIMES), 16)
        self.assertEqual(get_args(HsFtaRegime), HS_FTA_REGIMES)
        self.assertEqual(
            HS_TARIFF_REGIMES[:5], ("MFN", "NORMAL", "EXPORT", "VAT", "SCT")
        )
        self.assertEqual(HS_TARIFF_REGIMES[5:], HS_FTA_REGIMES)
        self.assertEqual(HS_CODE_LEVELS, (2, 4, 6, 8))
        self.assertEqual(get_args(HsCodeLevel), HS_CODE_LEVELS)
        self.assertEqual(HS_TARIFF_CURRENCIES, ("VND", "USD"))
        self.assertEqual(get_args(HsTariffCurrency), HS_TARIFF_CURRENCIES)
        self.assertEqual(HS_MCP_TOOL_NAMES, ("search_hs_codes", "get_hs_tariff"))

        # Stage A2 invariants: version and 18-tool catalog stay untouched until Stage B
        self.assertEqual(dos_law.__version__, "0.50.0")
        self.assertEqual(len(EXPECTED_MCP_TOOL_NAMES), 22)

        for symbol in (
            "HS_TARIFF_REGIMES",
            "HS_FTA_REGIMES",
            "HS_CODE_LEVELS",
            "HS_TARIFF_CURRENCIES",
            "HS_MCP_TOOL_NAMES",
            "HsTariffRegime",
            "HsFtaRegime",
            "HsCodeLevel",
            "HsTariffCurrency",
            "HsCodeSummary",
            "HsTariffRate",
            "HsCodeBreadcrumbItem",
            "HsCodeDetail",
            "HsCodeSearchResponse",
            "HsTariffCalculateRequest",
            "HsTariffCalculateResponse",
            "SearchHsCodesMcpOutput",
            "is_hs_fta_regime",
            "normalize_hs_code_input",
            "is_valid_hs_code",
            "is_valid_hs_chapter",
            "is_safe_hs_source_url",
        ):
            self.assertIn(symbol, dos_law.__all__)
            self.assertTrue(hasattr(dos_law, symbol))

    def test_is_hs_fta_regime(self) -> None:
        for regime in HS_FTA_REGIMES:
            self.assertTrue(is_hs_fta_regime(regime), f"Expected FTA: {regime}")
        for non_fta in ("MFN", "NORMAL", "EXPORT", "VAT", "SCT", "UNKNOWN", "", "evfta"):
            self.assertFalse(is_hs_fta_regime(non_fta), f"Expected non-FTA: {non_fta}")
        self.assertFalse(is_hs_fta_regime(None))  # type: ignore[arg-type]
        self.assertFalse(is_hs_fta_regime(123))  # type: ignore[arg-type]

    def test_normalize_and_validate_hs_code(self) -> None:
        valid_cases = [
            ("01", "01"),
            (" 01 ", "01"),
            ("0101", "0101"),
            ("0101.21", "010121"),
            ("0101.21.00", "01012100"),
            ("8471 30 20", "84713020"),
            ("  8471.30 20  ", "84713020"),
            ("84713020", "84713020"),
        ]
        for raw, expected in valid_cases:
            self.assertEqual(normalize_hs_code_input(raw), expected)
            self.assertTrue(is_valid_hs_code(raw))

        invalid_cases: list[Any] = [
            "",
            "   ",
            ".",
            "...",
            "1",
            "123",
            "12345",
            "1234567",
            "123456789",
            "1234567890",
            "٠١",  # Arabic-Indic Unicode digits
            "０１０１",  # Fullwidth Unicode digits
            "01٠1",
            "01\u00a001",  # Non-breaking space
            "8471a",
            "01/01",
            "../0101",
            "01..01",
            "0101\n",
            "0101\r",
            "0101\x00",
            "0101\t21",
            "0101-21-00",
            "0" + (" " * 40) + "1",
            None,
            84713020,
            True,
        ]
        for raw in invalid_cases:
            self.assertIsNone(
                normalize_hs_code_input(raw), f"Expected None for {raw!r}"
            )
            self.assertFalse(is_valid_hs_code(raw), f"Expected False for {raw!r}")

    def test_is_valid_hs_chapter(self) -> None:
        self.assertTrue(is_valid_hs_chapter("01"))
        self.assertTrue(is_valid_hs_chapter("84"))
        self.assertTrue(is_valid_hs_chapter(" 99 "))
        for bad in ("", "1", "001", "٠١", "ab", "01\n", "01\x00", None, 84):
            self.assertFalse(is_valid_hs_chapter(bad))  # type: ignore[arg-type]

    def test_is_safe_hs_source_url(self) -> None:
        self.assertTrue(
            is_safe_hs_source_url("https://customs.gov.vn/index.jsp?pageId=5281")
        )
        self.assertTrue(is_safe_hs_source_url("https://wto.org:443/fta#tariff"))
        self.assertTrue(is_safe_hs_source_url("  https://vbpl.vn/doc  "))

        unsafe_urls: list[Any] = [
            "",
            "   ",
            "http://customs.gov.vn/tariff",
            "HTTPS://customs.gov.vn/tariff",
            "javascript:alert(1)",
            "data:text/html,<script>alert(1)</script>",
            "file:///etc/passwd",
            "https://user:pass@customs.gov.vn/tariff",
            "https://user@customs.gov.vn/tariff",
            "https://@customs.gov.vn/tariff",
            "https://",
            "https:///path-only",
            "https://customs.gov.vn/path with space",
            "https://evil.example\\@customs.gov.vn/tariff",
            "https://customs.gov.vn/path\n",
            "https://customs.gov.vn/" + ("a" * 2048),
            None,
            123,
        ]
        for url in unsafe_urls:
            self.assertFalse(
                is_safe_hs_source_url(url), f"Expected unsafe URL: {url!r}"
            )


class HsTariffSyncClientTests(unittest.TestCase):
    def _make_client(
        self, payload: Any, captured: list[dict[str, Any]]
    ) -> DosLawClient:
        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            captured.append(
                {
                    "method": method,
                    "url": url,
                    "headers": dict(headers),
                    "body": json.loads(body.decode("utf-8")) if body else None,
                    "timeout": timeout,
                }
            )
            return HttpResponse(
                status=200,
                headers={"Content-Type": "application/json"},
                body=json.dumps(payload).encode("utf-8"),
            )

        return DosLawClient(
            api_key="dos_sk_test",
            base_url="https://api.dos.ai/v1/law",
            transport=transport,
        )

    def test_search_hs_codes_sends_validated_query(self) -> None:
        captured: list[dict[str, Any]] = []
        client = self._make_client(SAMPLE_HS_SEARCH_RESPONSE, captured)

        result = client.search_hs_codes(
            q="  máy tính xách tay  ",
            chapter=" 84 ",
            level=8,
            regime="EVFTA",
            as_of="2026-06-01",
            page=2,
            limit=10,
        )
        self.assertEqual(result["total"], 1)
        self.assertEqual(len(captured), 1)
        self.assertEqual(captured[0]["method"], "GET")
        parsed = urllib.parse.urlsplit(captured[0]["url"])
        self.assertEqual(parsed.path, "/v1/law/hs-codes")
        qs = urllib.parse.parse_qs(parsed.query)
        self.assertEqual(
            qs,
            {
                "q": ["máy tính xách tay"],
                "chapter": ["84"],
                "level": ["8"],
                "regime": ["EVFTA"],
                "as_of": ["2026-06-01"],
                "page": ["2"],
                "limit": ["10"],
            },
        )

    def test_search_hs_codes_validation_errors(self) -> None:
        client = self._make_client(SAMPLE_HS_SEARCH_RESPONSE, [])
        with self.assertRaises(ValueError):
            client.search_hs_codes(q="   ")
        with self.assertRaises(ValueError):
            client.search_hs_codes(q="a" * 201)
        with self.assertRaises(ValueError):
            client.search_hs_codes(chapter="8")
        with self.assertRaises(ValueError):
            client.search_hs_codes(chapter="٠١")
        with self.assertRaises(ValueError):
            client.search_hs_codes(level=3)
        with self.assertRaises(ValueError):
            client.search_hs_codes(level=True)  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            client.search_hs_codes(regime="INVALID")
        with self.assertRaises(ValueError):
            client.search_hs_codes(as_of="2026-02-30")
        with self.assertRaises(ValueError):
            client.search_hs_codes(page=0)
        with self.assertRaises(ValueError):
            client.search_hs_codes(page=201)
        with self.assertRaises(ValueError):
            client.search_hs_codes(page=True)  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            client.search_hs_codes(limit=0)
        with self.assertRaises(ValueError):
            client.search_hs_codes(limit=51)
        with self.assertRaises(ValueError):
            client.search_hs_codes(limit=False)  # type: ignore[arg-type]

    def test_get_hs_code_detail_normalizes_path_and_validates(self) -> None:
        captured: list[dict[str, Any]] = []
        client = self._make_client(SAMPLE_HS_DETAIL, captured)

        detail = client.get_hs_code_detail(
            "0101.21.00", regime="CPTPP", as_of="2026-06-01"
        )
        self.assertEqual(detail["code"], "84713020")
        parsed = urllib.parse.urlsplit(captured[0]["url"])
        self.assertEqual(parsed.path, "/v1/law/hs-codes/01012100")
        self.assertEqual(
            urllib.parse.parse_qs(parsed.query),
            {"regime": ["CPTPP"], "as_of": ["2026-06-01"]},
        )

        with self.assertRaises(ValueError):
            client.get_hs_code_detail("../etc/passwd")
        with self.assertRaises(ValueError):
            client.get_hs_code_detail("٠١٠١")
        with self.assertRaises(ValueError):
            client.get_hs_code_detail("84713020", regime="BAD")
        with self.assertRaises(ValueError):
            client.get_hs_code_detail("84713020", as_of="not-a-date")

    def test_calculate_hs_tariff_vnd_and_usd_and_validation(self) -> None:
        captured: list[dict[str, Any]] = []
        client = self._make_client(SAMPLE_HS_CALC_RESPONSE, captured)

        # VND default
        client.calculate_hs_tariff(hs_code="8471 30 20", cif_value=25_000_000)
        self.assertEqual(captured[0]["method"], "POST")
        self.assertTrue(captured[0]["url"].endswith("/v1/law/hs-codes/calculate"))
        self.assertEqual(
            captured[0]["body"],
            {
                "hs_code": "84713020",
                "cif_value": 25_000_000,
                "currency": "VND",
                "regime": "MFN",
            },
        )

        # USD with exchange rate and optional overrides
        res = client.calculate_hs_tariff(
            hs_code="8471.30.20",
            cif_value=1000.0,
            currency="USD",
            exchange_rate_vnd=25000.0,
            regime="EVFTA",
            vat_rate_pct=0,
            sct_rate_pct=0,
            as_of="2026-06-01",
        )
        self.assertEqual(res["landed_cost_vnd"], 27000000.0)
        self.assertEqual(
            captured[1]["body"],
            {
                "hs_code": "84713020",
                "cif_value": 1000.0,
                "currency": "USD",
                "exchange_rate_vnd": 25000.0,
                "regime": "EVFTA",
                "vat_rate_pct": 0,
                "sct_rate_pct": 0,
                "as_of": "2026-06-01",
            },
        )

        # Validation failures
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(hs_code="bad", cif_value=1000)
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(hs_code="84713020", cif_value=0)
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(hs_code="84713020", cif_value=-10)
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(hs_code="84713020", cif_value=True)  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(hs_code="84713020", cif_value=math.nan)
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(hs_code="84713020", cif_value=math.inf)
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(hs_code="84713020", cif_value=1e15 + 1)
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(hs_code="84713020", cif_value=10**400)
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(
                hs_code="84713020", cif_value=1000, currency="EUR"
            )
        with self.assertRaises(ValueError):
            # USD requires exchange_rate_vnd
            client.calculate_hs_tariff(
                hs_code="84713020", cif_value=1000, currency="USD"
            )
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(
                hs_code="84713020",
                cif_value=1000,
                currency="USD",
                exchange_rate_vnd=0,
            )
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(
                hs_code="84713020",
                cif_value=1000,
                currency="USD",
                exchange_rate_vnd=True,  # type: ignore[arg-type]
            )
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(
                hs_code="84713020",
                cif_value=1000,
                currency="USD",
                exchange_rate_vnd=1e9 + 1,
            )
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(
                hs_code="84713020", cif_value=1000, regime="INVALID"
            )
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(
                hs_code="84713020", cif_value=1000, vat_rate_pct=101
            )
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(
                hs_code="84713020", cif_value=1000, vat_rate_pct=True  # type: ignore[arg-type]
            )
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(
                hs_code="84713020", cif_value=1000, sct_rate_pct=501
            )
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(
                hs_code="84713020", cif_value=1000, sct_rate_pct=-1
            )
        with self.assertRaises(ValueError):
            client.calculate_hs_tariff(
                hs_code="84713020", cif_value=1000, as_of="2026-13-01"
            )


class HsTariffAsyncAndMcpTests(unittest.IsolatedAsyncioTestCase):
    async def test_async_rest_methods(self) -> None:
        captured: list[dict[str, Any]] = []

        async def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            captured.append(
                {
                    "method": method,
                    "url": url,
                    "body": json.loads(body.decode("utf-8")) if body else None,
                }
            )
            if url.endswith("/hs-codes/calculate"):
                data: Any = SAMPLE_HS_CALC_RESPONSE
            elif "/hs-codes/01012100" in url:
                data = SAMPLE_HS_DETAIL
            else:
                data = SAMPLE_HS_SEARCH_RESPONSE
            return HttpResponse(
                status=200,
                headers={"Content-Type": "application/json"},
                body=json.dumps(data).encode("utf-8"),
            )

        async with AsyncDosLawClient(
            api_key="dos_sk_test",
            base_url="https://api.dos.ai/v1/law",
            transport=transport,
        ) as client:
            search_res = await client.search_hs_codes(
                q="laptop", chapter="84", level=8, regime="ATIGA", limit=5
            )
            self.assertEqual(search_res["total"], 1)

            detail_res = await client.get_hs_code_detail(
                "0101.21.00", regime="EVFTA", as_of="2026-06-01"
            )
            self.assertEqual(detail_res["code"], "84713020")

            calc_res = await client.calculate_hs_tariff(
                hs_code="8471 30 20",
                cif_value=500,
                currency="USD",
                exchange_rate_vnd=25000,
                regime="RCEP",
            )
            self.assertEqual(calc_res["total_tax_vnd"], 2000000.0)

            with self.assertRaises(ValueError):
                await client.calculate_hs_tariff(
                    hs_code="84713020", cif_value=500, currency="USD"
                )

        self.assertEqual(len(captured), 3)
        self.assertEqual(captured[0]["method"], "GET")
        self.assertIn("/v1/law/hs-codes?", captured[0]["url"])
        self.assertEqual(captured[1]["method"], "GET")
        self.assertIn("/v1/law/hs-codes/01012100?", captured[1]["url"])
        self.assertEqual(captured[2]["method"], "POST")
        self.assertEqual(captured[2]["body"]["hs_code"], "84713020")

    def test_sync_mcp_methods(self) -> None:
        captured: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            envelope = json.loads((body or b"{}").decode("utf-8"))
            captured.append(envelope)
            return HttpResponse(
                status=200,
                headers={"Content-Type": "application/json"},
                body=json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": envelope["id"],
                        "result": {"structuredContent": SAMPLE_MCP_SEARCH_OUTPUT},
                    }
                ).encode("utf-8"),
            )

        mcp = DosLawMcpClient(api_key="dos_sk_test", transport=transport)
        mcp.search_hs_codes(
            "  laptop  ",
            chapter="84",
            level=8,
            regime="EVFTA",
            as_of="2026-06-01",
            limit=10,
        )
        mcp.get_hs_tariff("0101.21.00", regime="CPTPP", as_of="2026-06-01")

        self.assertEqual(len(captured), 2)
        self.assertEqual(captured[0]["method"], "tools/call")
        self.assertEqual(captured[0]["params"]["name"], "search_hs_codes")
        self.assertEqual(
            captured[0]["params"]["arguments"],
            {
                "query": "laptop",
                "chapter": "84",
                "level": 8,
                "regime": "EVFTA",
                "as_of": "2026-06-01",
                "limit": 10,
            },
        )
        self.assertEqual(captured[1]["params"]["name"], "get_hs_tariff")
        self.assertEqual(
            captured[1]["params"]["arguments"],
            {
                "hs_code": "01012100",
                "regime": "CPTPP",
                "as_of": "2026-06-01",
            },
        )

        with self.assertRaises(ValueError):
            mcp.search_hs_codes("   ")
        with self.assertRaises(ValueError):
            mcp.get_hs_tariff("../0101")

    async def test_async_mcp_methods(self) -> None:
        captured: list[dict[str, Any]] = []

        async def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            envelope = json.loads((body or b"{}").decode("utf-8"))
            captured.append(envelope)
            return HttpResponse(
                status=200,
                headers={"Content-Type": "application/json"},
                body=json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": envelope["id"],
                        "result": {"structuredContent": SAMPLE_HS_DETAIL},
                    }
                ).encode("utf-8"),
            )

        async with AsyncDosLawMcpClient(
            api_key="dos_sk_test", transport=transport
        ) as mcp:
            await mcp.search_hs_codes("cà phê", chapter="09", level=6, limit=5)
            await mcp.get_hs_tariff("0901 21 10", regime="ATIGA")

        self.assertEqual(captured[0]["params"]["name"], "search_hs_codes")
        self.assertEqual(
            captured[0]["params"]["arguments"],
            {"query": "cà phê", "chapter": "09", "level": 6, "limit": 5},
        )
        self.assertEqual(captured[1]["params"]["name"], "get_hs_tariff")
        self.assertEqual(
            captured[1]["params"]["arguments"],
            {"hs_code": "09012110", "regime": "ATIGA"},
        )


class HsTariffLoopbackHttpTests(unittest.TestCase):
    def test_loopback_rest_and_mcp_roundtrip(self) -> None:
        recorded: list[tuple[str, str, Any]] = []

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def do_GET(self) -> None:
                recorded.append(("GET", self.path, None))
                body = (
                    SAMPLE_HS_DETAIL
                    if self.path.startswith("/v1/law/hs-codes/84713020")
                    else SAMPLE_HS_SEARCH_RESPONSE
                )
                raw = json.dumps(body).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
                recorded.append(("POST", self.path, payload))
                if self.path == "/mcp/law":
                    resp: Any = {
                        "jsonrpc": "2.0",
                        "id": payload["id"],
                        "result": {"structuredContent": SAMPLE_HS_DETAIL},
                    }
                else:
                    resp = SAMPLE_HS_CALC_RESPONSE
                raw = json.dumps(resp).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            client = DosLawClient(
                api_key="dos_sk_loopback",
                base_url=f"http://127.0.0.1:{port}/v1/law",
            )
            search_out = client.search_hs_codes(q="laptop", chapter="84", level=8)
            self.assertEqual(search_out["items"][0]["code"], "84713020")

            detail_out = client.get_hs_code_detail("8471.30.20", regime="EVFTA")
            self.assertEqual(detail_out["code_formatted"], "8471.30.20")

            calc_out = client.calculate_hs_tariff(
                hs_code="8471 30 20",
                cif_value=1000,
                currency="USD",
                exchange_rate_vnd=25000,
                regime="EVFTA",
            )
            self.assertEqual(calc_out["landed_cost_vnd"], 27000000.0)

            mcp = DosLawMcpClient(
                api_key="dos_sk_loopback",
                endpoint=f"http://127.0.0.1:{port}/mcp/law",
            )
            mcp_out = mcp.get_hs_tariff("8471.30.20", regime="EVFTA")
            self.assertEqual(mcp_out["structuredContent"]["code"], "84713020")
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

        self.assertEqual(len(recorded), 4)
        self.assertEqual(recorded[0][0], "GET")
        self.assertIn("/v1/law/hs-codes?", recorded[0][1])
        self.assertEqual(recorded[1][1], "/v1/law/hs-codes/84713020?regime=EVFTA")
        self.assertEqual(recorded[2][1], "/v1/law/hs-codes/calculate")
        self.assertEqual(recorded[3][1], "/mcp/law")


if __name__ == "__main__":
    unittest.main()
