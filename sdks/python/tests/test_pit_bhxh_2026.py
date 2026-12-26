from __future__ import annotations

import asyncio
import json
import math
import unittest
from typing import Any

import dos_law
from dos_law import (
    COMPLIANCE_SCREENER_MCP_TOOL_NAMES,
    PIT_BHXH_REGIONS,
    PIT_BHXH_WORKER_TYPES,
    PIT_TAX_RESIDENCIES,
    AsyncDosLawClient,
    AsyncDosLawMcpClient,
    DosLawClient,
    DosLawMcpClient,
    HttpResponse,
    async_execute_law_tool,
    execute_law_tool,
    get_law_tool_definitions,
)


def _build_mock_result(args: dict[str, Any]) -> dict[str, Any]:
    as_of = str(args["as_of_date"])
    gross = float(args["gross_salary_vnd"])
    if args.get("tax_residency") == "non_resident":
        pit_regime = "flat_20_non_resident"
        pit_amount = gross * 0.2
    elif args.get("worker_type") == "short_term_service_under_1m":
        pit_regime = "withholding_10_short_term"
        threshold = 5_000_000 if as_of >= "2026-07-01" else 2_000_000
        withhold = (
            gross >= threshold and not bool(args.get("has_valid_pit_commitment", False))
        ) or bool(args.get("individual_withholding_request", False))
        pit_amount = gross * 0.1 if withhold else 0.0
    else:
        pit_regime = (
            "legacy_2025_7_bracket"
            if as_of < "2026-01-01"
            else "law_109_2025_5_bracket"
        )
        pit_amount = 635_000.0
    return {
        "status": "calculated",
        "as_of_date": as_of,
        "regime_badge": "2026 H2 · Base 2.53M & PIT 109/2025",
        "headline": "Mock PIT & BHXH 2026 result",
        "summary": "Mock summary",
        "matched_rule_codes": ["PIT2026-5BRACKET"],
        "pit": {
            "pit_regime": pit_regime,
            "gross_salary_vnd": gross,
            "employee_insurance_deduction_vnd": 0,
            "personal_deduction_vnd": 15_500_000 if as_of >= "2026-01-01" else 11_000_000,
            "dependent_deduction_per_person_vnd": 6_200_000 if as_of >= "2026-01-01" else 4_400_000,
            "dependents_count": int(args.get("dependents_count", 0)),
            "dependent_deduction_total_vnd": 0,
            "total_deductions_vnd": 0,
            "taxable_income_vnd": gross,
            "pit_amount_vnd": pit_amount,
            "effective_pit_rate_percent": 0,
            "marginal_pit_rate_percent": 0,
            "brackets": [],
        },
        "reasons": ["Mock reason"],
        "warnings": [],
        "compliance_checklist": ["Verify monthly BHXH deadline."],
        "citations": [
            {
                "node_uri": "vn/luat/2025/109-qh15",
                "doc_number": "109/2025/QH15",
                "article_label": "Luật Thuế TNCN 109/2025/QH15",
                "summary": "Law 109/2025/QH15",
                "reader_path": "/van-ban/vn/luat/2025/109-qh15",
            }
        ],
        "requires_accountant_verification": True,
        "disclaimer": "Not tax advice.",
    }


class PitBhxh2026Tests(unittest.TestCase):
    def test_exports_and_tool_definition(self) -> None:
        self.assertIn("check_pit_bhxh_2026", COMPLIANCE_SCREENER_MCP_TOOL_NAMES)
        self.assertEqual(len(PIT_BHXH_WORKER_TYPES), 6)
        self.assertEqual(PIT_TAX_RESIDENCIES, ("resident", "non_resident"))
        self.assertEqual(PIT_BHXH_REGIONS, ("I", "II", "III", "IV"))
        for symbol in (
            "CheckPitBhxh2026Input",
            "CheckPitBhxh2026Result",
            "InsuranceContributionBreakdown",
            "PIT_BHXH_REGIONS",
            "PIT_BHXH_WORKER_TYPES",
            "PIT_TAX_RESIDENCIES",
            "PayrollSummary",
            "PitBhxhRegion",
            "PitBhxhStatus",
            "PitBhxhWorkerType",
            "PitBracketLine",
            "PitCalculationBreakdown",
            "PitRegime",
            "PitTaxResidency",
        ):
            self.assertIn(symbol, dos_law.__all__)

        defs = get_law_tool_definitions()
        tool = next(d for d in defs if d["name"] == "check_pit_bhxh_2026")
        self.assertEqual(tool["tier"], "free")
        self.assertTrue(tool["read_only"])
        props = tool["input_schema"]["properties"]
        self.assertIn("has_valid_pit_commitment", props)
        self.assertIn("individual_withholding_request", props)

    def test_sync_and_async_scenarios(self) -> None:
        captured: list[dict[str, Any]] = []

        def sync_transport(
            method: str,
            url: str,
            headers: dict[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            payload = json.loads((body or b"{}").decode("utf-8"))
            captured.append(payload["params"])
            res = _build_mock_result(payload["params"]["arguments"])
            resp = {
                "jsonrpc": "2.0",
                "id": payload["id"],
                "result": {
                    "content": [{"type": "text", "text": res["headline"]}],
                    "structuredContent": res,
                    "isError": False,
                },
            }
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(resp).encode("utf-8"),
            )

        async def async_transport(
            method: str,
            url: str,
            headers: dict[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return sync_transport(method, url, headers, body, timeout)

        mcp = DosLawMcpClient(api_key="dos_sk_test_pit", transport=sync_transport)
        async_mcp = AsyncDosLawMcpClient(api_key="dos_sk_test_pit", transport=async_transport)

        # 2025 legacy 7-bracket
        r2025 = mcp.check_pit_bhxh_2026(
            as_of_date="2025-10-15", gross_salary_vnd=30_000_000, dependents_count=1
        )
        self.assertEqual(r2025["structuredContent"]["pit"]["pit_regime"], "legacy_2025_7_bracket")

        # 2026 H1 short-term 4M (>= 2M -> 10% withheld)
        r_h1 = mcp.check_pit_bhxh_2026(
            as_of_date="2026-06-15",
            worker_type="short_term_service_under_1m",
            gross_salary_vnd=4_000_000,
        )
        self.assertEqual(r_h1["structuredContent"]["pit"]["pit_amount_vnd"], 400_000.0)

        # 2026 H2 Decree 253/2026 Art. 50(2) short-term 4M (< 5M -> 0 PIT)
        r_h2_below = mcp.check_pit_bhxh_2026(
            as_of_date="2026-07-01",
            worker_type="short_term_service_under_1m",
            gross_salary_vnd=4_000_000,
            has_valid_pit_commitment=False,
            individual_withholding_request=False,
        )
        self.assertEqual(r_h2_below["structuredContent"]["pit"]["pit_amount_vnd"], 0.0)

        # 2026 H2 with individual_withholding_request=True -> 10% withheld
        r_h2_req = asyncio.run(
            async_mcp.check_pit_bhxh_2026(
                as_of_date="2026-07-15",
                worker_type="short_term_service_under_1m",
                gross_salary_vnd=4_000_000,
                individual_withholding_request=True,
            )
        )
        self.assertEqual(r_h2_req["structuredContent"]["pit"]["pit_amount_vnd"], 400_000.0)

        # 2026 H2 >= 5M with has_valid_pit_commitment=True -> 0 PIT
        r_h2_commit = asyncio.run(
            async_mcp.check_pit_bhxh_2026(
                as_of_date="2026-07-15",
                worker_type="short_term_service_under_1m",
                gross_salary_vnd=6_000_000,
                has_valid_pit_commitment=True,
            )
        )
        self.assertEqual(r_h2_commit["structuredContent"]["pit"]["pit_amount_vnd"], 0.0)

        # Non-resident 20%
        r_nr = asyncio.run(
            async_mcp.check_pit_bhxh_2026(
                as_of_date="2026-08-01",
                tax_residency="non_resident",
                gross_salary_vnd=50_000_000,
                locale="en",
            )
        )
        self.assertEqual(r_nr["structuredContent"]["pit"]["pit_regime"], "flat_20_non_resident")
        self.assertEqual(r_nr["structuredContent"]["pit"]["pit_amount_vnd"], 10_000_000.0)
        self.assertEqual(len(captured), 6)

    def test_validation_guards_and_rest_dispatch_rejection(self) -> None:
        mcp = DosLawMcpClient(api_key="dos_sk_test_pit")
        async_mcp = AsyncDosLawMcpClient(api_key="dos_sk_test_pit")

        bad_kwargs_list: list[dict[str, Any]] = [
            {"as_of_date": "not-a-date", "gross_salary_vnd": 20_000_000},
            {"as_of_date": "2026-02-30", "gross_salary_vnd": 20_000_000},
            {"as_of_date": "2026-07-01", "gross_salary_vnd": math.nan},
            {"as_of_date": "2026-07-01", "gross_salary_vnd": math.inf},
            {"as_of_date": "2026-07-01", "gross_salary_vnd": -1},
            {"as_of_date": "2026-07-01", "gross_salary_vnd": True},
            {"as_of_date": "2026-07-01", "gross_salary_vnd": 20_000_000, "insurance_salary_vnd": math.nan},
            {"as_of_date": "2026-07-01", "gross_salary_vnd": 20_000_000, "dependents_count": True},
            {"as_of_date": "2026-07-01", "gross_salary_vnd": 20_000_000, "dependents_count": 21},
            {"as_of_date": "2026-07-01", "gross_salary_vnd": 20_000_000, "payments_per_month": 0},
            {"as_of_date": "2026-07-01", "gross_salary_vnd": 20_000_000, "worker_type": "invalid"},
            {"as_of_date": "2026-07-01", "gross_salary_vnd": 20_000_000, "tax_residency": "invalid"},
            {"as_of_date": "2026-07-01", "gross_salary_vnd": 20_000_000, "region": "V"},
            {"as_of_date": "2026-07-01", "gross_salary_vnd": 20_000_000, "has_valid_pit_commitment": 1},
            {"as_of_date": "2026-07-01", "gross_salary_vnd": 20_000_000, "individual_withholding_request": "yes"},
            {"as_of_date": "2026-07-01", "gross_salary_vnd": 20_000_000, "locale": "fr"},
        ]
        for kwargs in bad_kwargs_list:
            with self.assertRaises(ValueError):
                mcp.check_pit_bhxh_2026(**kwargs)
            with self.assertRaises(ValueError):
                asyncio.run(async_mcp.check_pit_bhxh_2026(**kwargs))

        with self.assertRaisesRegex(ValueError, "MCP-only compliance screener"):
            execute_law_tool(
                DosLawClient(api_key="dos_sk_test"),
                "check_pit_bhxh_2026",
                {"as_of_date": "2026-07-01", "gross_salary_vnd": 20_000_000},
            )
        with self.assertRaisesRegex(ValueError, "MCP-only compliance screener"):
            asyncio.run(
                async_execute_law_tool(
                    AsyncDosLawClient(api_key="dos_sk_test"),
                    "check_pit_bhxh_2026",
                    {"as_of_date": "2026-07-01", "gross_salary_vnd": 20_000_000},
                )
            )


if __name__ == "__main__":
    unittest.main()
