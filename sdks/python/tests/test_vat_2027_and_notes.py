from __future__ import annotations

import json
import unittest
from typing import Any, Mapping

from dos_law import (
    COMPLIANCE_SCREENER_MCP_TOOL_NAMES,
    DosLawClient,
    DosLawMcpClient,
    HttpResponse,
    audit_citations_text,
)


class Vat2027AndExceptionNotesTests(unittest.TestCase):
    def test_check_vat_2027_mcp_and_validation(self) -> None:
        self.assertEqual(
            COMPLIANCE_SCREENER_MCP_TOOL_NAMES,
            ("screen_decree_141", "screen_decree_441", "check_vat_2027", "check_pit_bhxh_2026"),
        )
        calls: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            payload = json.loads((body or b"{}").decode("utf-8"))
            calls.append(payload)
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": payload["id"],
                        "result": {
                            "content": [{"type": "text", "text": "10%"}],
                            "structuredContent": {
                                "status": "determined",
                                "regime": "reverted_10_post_cutover",
                                "applicable_rate_percent": 10,
                                "rate_badge": "10%",
                                "headline": "10% VAT from 2027-01-01",
                                "summary": "NQ 204/2025/QH15 ends 2026-12-31.",
                                "matched_rule_codes": ["VAT2027-REVERT-10"],
                                "reasons": ["Post-cutover supply and invoice."],
                                "warnings": [],
                                "invoice_action_steps": ["Issue 10% VAT invoice."],
                                "citations": [
                                    {
                                        "node_uri": "vn/luat/2024/48-qh15",
                                        "doc_number": "48/2024/QH15",
                                        "article_label": "Law 48/2024/QH15",
                                        "summary": "VAT Law",
                                        "reader_path": "/van-ban/vn/luat/2024/48-qh15",
                                    }
                                ],
                                "requires_accountant_verification": True,
                                "disclaimer": "Not tax advice.",
                            },
                            "isError": False,
                        },
                    }
                ).encode("utf-8"),
            )

        mcp = DosLawMcpClient("dos_sk_test_vat2027", transport=transport)
        res = mcp.check_vat_2027(
            category="standard_general",
            supply_date="2027-01-05",
            invoice_date="2027-01-05",
            net_amount_vnd=50_000_000,
            locale="en",
        )
        self.assertEqual(res["structuredContent"]["applicable_rate_percent"], 10)
        self.assertEqual(calls[0]["params"]["name"], "check_vat_2027")
        self.assertEqual(calls[0]["params"]["arguments"]["net_amount_vnd"], 50_000_000)

        with self.assertRaises(ValueError):
            mcp.check_vat_2027(
                category="invalid_cat",
                supply_date="2027-01-05",
                invoice_date="2027-01-05",
            )

    def test_modifying_edges_notes_preserved_in_citation_audit(self) -> None:
        eff_payload = {
            "uri": "vn/luat/2025/108-qh15",
            "as_of_date": "2026-07-01",
            "effectiveness_status": "effective",
            "valid_range": ["2026-07-01", None],
            "modifying_edges": [
                {
                    "edge_id": "01950000-0000-7000-8000-000000000099",
                    "relation_type": "exception_to",
                    "source_node_uri": "vn/nd/2026/254-nd-cp",
                    "effective_from": "2026-07-01",
                    "notes": "Transitional exception for e-invoices.",
                }
            ],
            "warnings": [],
        }

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(eff_payload).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test_notes", transport=transport)
        report = audit_citations_text(
            "Reference vn/luat/2025/108-qh15 effective 2026-07-01.",
            client=client,
            as_of_date="2026-07-01",
        )
        self.assertEqual(
            report.citations[0].modifying_edges[0].notes,
            "Transitional exception for e-invoices.",
        )
        self.assertEqual(
            report.citations[0].modifying_edges[0].to_dict()["notes"],
            "Transitional exception for e-invoices.",
        )


if __name__ == "__main__":
    unittest.main()
