import asyncio
import json
import unittest
import urllib.parse
from typing import Any, Mapping, get_args

from dos_law import (
    REGULATORY_IMPACT_BASES,
    REGULATORY_IMPACT_LAW_TOOL_DEFINITIONS,
    AssessRegulatoryImpactRequest,
    AssessRegulatoryImpactResponse,
    AsyncDosLawClient,
    AsyncDosLawMcpClient,
    DosLawClient,
    DosLawMcpClient,
    HttpResponse,
    ModifiedObligationDelta,
    ObligationSnapshot,
    OperativeAmendingAct,
    RegulatoryImpactBasis,
    RegulatoryImpactDiffSummary,
    RegulatoryImpactLevel,
    async_execute_law_tool,
    execute_law_tool,
    get_law_tool_definitions,
    to_anthropic_tools,
    to_gemini_tools,
    to_openai_tools,
)

SAMPLE_UUID_1 = "11111111-1111-4111-8111-111111111111"
SAMPLE_UUID_2 = "22222222-2222-4222-8222-222222222222"
SAMPLE_UUID_3 = "33333333-3333-4333-8333-333333333333"
SAMPLE_UUID_4 = "44444444-4444-4444-8444-444444444444"


def _sample_impact_response() -> AssessRegulatoryImpactResponse:
    before_snap: ObligationSnapshot = {
        "rule_id": SAMPLE_UUID_1,
        "rule_code": "VAT_EINVOICE_POS_01",
        "domain": "tax",
        "title": "POS e-invoice issuance obligation",
        "due_date": "2025-12-31",
        "status": "human_approved",
        "source_version_ids": [SAMPLE_UUID_2],
        "details_jsonb": {"threshold_vnd": 1_000_000_000},
    }
    after_snap: ObligationSnapshot = {
        "rule_id": SAMPLE_UUID_1,
        "rule_code": "VAT_EINVOICE_POS_01",
        "domain": "tax",
        "title": "POS e-invoice issuance obligation (updated)",
        "due_date": "2026-07-01",
        "status": "human_approved",
        "source_version_ids": [SAMPLE_UUID_3],
        "details_jsonb": {"threshold_vnd": 500_000_000},
    }
    modified_delta: ModifiedObligationDelta = {
        "rule_code": "VAT_EINVOICE_POS_01",
        "domain": "tax",
        "title": "POS e-invoice issuance obligation (updated)",
        "before": before_snap,
        "after": after_snap,
        "changed_fields": ["due_date", "details_jsonb.threshold_vnd"],
        "change_summary": "Threshold lowered from 1B VND to 500M VND.",
    }
    operative_act: OperativeAmendingAct = {
        "doc_uri": "vn/nd/2025/70-2025-nd-cp",
        "doc_number": "70/2025/NĐ-CP",
        "effective_date": "2025-06-01",
        "relation_type": "amends",
        "affected_node_uris": ["vn/nd/2020/123-nd-cp/art-10"],
    }
    diff_summary: RegulatoryImpactDiffSummary = {
        "node_uri": "vn/nd/2020/123-nd-cp/art-10",
        "version_a_id": SAMPLE_UUID_2,
        "version_b_id": SAMPLE_UUID_3,
        "changed": True,
        "added_hunks": 1,
        "deleted_hunks": 0,
        "replaced_hunks": 2,
        "amending_doc_number": "70/2025/NĐ-CP",
        "amending_doc_uri": "vn/nd/2025/70-2025-nd-cp",
        "amendment_effective_date": "2025-06-01",
        "operative_amending_acts": [operative_act],
        "consolidated_source_doc_number": "01/VBHN-BTC",
        "consolidated_source_doc_uri": "vn/vbhn/2025/01-vbhn-btc",
        "consolidated_source_effective_date": "2025-07-01",
    }
    return {
        "target_uri": "vn/nd/2020/123-nd-cp/art-10",
        "date_a": "2025-01-01",
        "date_b": "2026-07-01",
        "impact_level": "high",
        "impact_basis": "mapped_obligations",
        "added_obligations": [],
        "modified_obligations": [modified_delta],
        "removed_obligations": [],
        "affected_rule_codes": ["VAT_EINVOICE_POS_01"],
        "action_items": ["Update POS e-invoice configuration before 2026-07-01."],
        "transition_notes": ["Transitional grace period applies to legacy receipts."],
        "diff_summary": diff_summary,
        "source_version_ids": [SAMPLE_UUID_2, SAMPLE_UUID_3],
        "human_review_required": True,
        "warnings": [],
    }


class RegulatoryImpactTypesTests(unittest.TestCase):
    def test_types_and_request_typed_dict(self) -> None:
        self.assertEqual(
            get_args(RegulatoryImpactLevel),
            ("none", "low", "medium", "high", "critical"),
        )
        self.assertEqual(
            REGULATORY_IMPACT_BASES,
            ("mapped_obligations", "unmapped_text_change", "no_change"),
        )
        self.assertEqual(
            get_args(RegulatoryImpactBasis),
            REGULATORY_IMPACT_BASES,
        )
        req: AssessRegulatoryImpactRequest = {
            "node_uri": "vn/nd/2020/123-nd-cp/art-10",
            "date_a": "2025-01-01",
            "date_b": "2026-07-01",
            "entity_profile": {"entity_type": "sme", "tax_method": "deduction"},
            "domains": ["tax"],
        }
        self.assertEqual(req["date_a"], "2025-01-01")
        resp = _sample_impact_response()
        self.assertTrue(resp["human_review_required"])
        self.assertEqual(resp["impact_level"], "high")
        self.assertEqual(resp["impact_basis"], "mapped_obligations")
        self.assertEqual(
            resp["diff_summary"]["consolidated_source_doc_uri"],
            "vn/vbhn/2025/01-vbhn-btc",
        )
        self.assertEqual(
            len(resp["diff_summary"]["operative_amending_acts"]),
            1,
        )
        self.assertEqual(len(REGULATORY_IMPACT_LAW_TOOL_DEFINITIONS), 1)


class RegulatoryImpactSyncClientTests(unittest.TestCase):
    def test_posts_to_compliance_impact_with_entity_profile(self) -> None:
        captured: dict[str, Any] = {}

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            captured["method"] = method
            captured["url"] = url
            captured["body"] = json.loads(body.decode("utf-8")) if body else None
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(_sample_impact_response()).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test_key", transport=transport)
        res = client.assess_regulatory_impact(
            node_uri="vn/nd/2020/123-nd-cp/art-10",
            date_a="2025-01-01",
            date_b="2026-07-01",
            entity_profile={
                "entity_type": "sme",
                "annual_revenue_vnd": 2_000_000_000,
                "employee_count": 25,
                "tax_method": "deduction",
            },
            domains=["tax", "e-invoices"],
        )

        self.assertEqual(captured["method"], "POST")
        self.assertEqual(captured["url"], "https://api.dos.ai/v1/law/compliance/impact")
        self.assertEqual(
            captured["body"],
            {
                "date_a": "2025-01-01",
                "date_b": "2026-07-01",
                "node_uri": "vn/nd/2020/123-nd-cp/art-10",
                "entity_profile": {
                    "entity_type": "sme",
                    "annual_revenue_vnd": 2_000_000_000,
                    "employee_count": 25,
                    "tax_method": "deduction",
                },
                "domains": ["tax", "e-invoices"],
            },
        )
        self.assertNotIn("tenant_org_id", captured["body"])
        self.assertEqual(res["impact_level"], "high")
        self.assertEqual(res["impact_basis"], "mapped_obligations")
        self.assertEqual(
            res["diff_summary"]["operative_amending_acts"][0]["doc_uri"],
            "vn/nd/2025/70-2025-nd-cp",
        )
        self.assertEqual(
            res["diff_summary"]["consolidated_source_doc_number"],
            "01/VBHN-BTC",
        )
        self.assertEqual(
            res["diff_summary"]["consolidated_source_doc_uri"],
            "vn/vbhn/2025/01-vbhn-btc",
        )
        self.assertEqual(
            res["diff_summary"]["consolidated_source_effective_date"],
            "2025-07-01",
        )
        self.assertTrue(res["human_review_required"])

    def test_accepts_doc_uri_and_entity_profile_id_or_project_id_and_equal_dates(
        self,
    ) -> None:
        bodies: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            bodies.append(json.loads(body.decode("utf-8")) if body else {})
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(_sample_impact_response()).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test_key", transport=transport)
        client.assess_regulatory_impact(
            doc_uri="vn/nd/2020/123-nd-cp",
            date_a="2026-01-01",
            date_b="2026-01-01",
            entity_profile_id=SAMPLE_UUID_1,
        )
        client.assess_regulatory_impact(
            doc_uri="vn/nd/2020/123-nd-cp",
            date_a="2025-01-01",
            date_b="2026-01-01",
            project_id=SAMPLE_UUID_4,
        )

        self.assertEqual(bodies[0]["doc_uri"], "vn/nd/2020/123-nd-cp")
        self.assertEqual(bodies[0]["entity_profile_id"], SAMPLE_UUID_1)
        self.assertEqual(bodies[1]["project_id"], SAMPLE_UUID_4)

    def test_retries_on_503_because_endpoint_is_read_only(self) -> None:
        attempts = 0
        sleeps: list[float] = []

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
                return HttpResponse(
                    status=503,
                    headers={"content-type": "application/json"},
                    body=b'{"error":{"message":"temporarily unavailable"}}',
                )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(_sample_impact_response()).encode("utf-8"),
            )

        client = DosLawClient(
            "dos_sk_test_key",
            transport=transport,
            sleep=sleeps.append,
            max_retries=2,
        )
        res = client.assess_regulatory_impact(
            node_uri="vn/nd/2020/123-nd-cp/art-10",
            date_a="2025-01-01",
            date_b="2026-07-01",
            entity_profile={"entity_type": "sme"},
        )
        self.assertEqual(attempts, 2)
        self.assertEqual(len(sleeps), 1)
        self.assertEqual(res["impact_level"], "high")

    def test_strict_validation_rejects_invalid_inputs_and_tenant_org_id(self) -> None:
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

        # Missing both node_uri and doc_uri
        with self.assertRaises(ValueError):
            client.assess_regulatory_impact(
                date_a="2025-01-01",
                date_b="2026-01-01",
                entity_profile={"entity_type": "sme"},
            )

        # Missing entity_profile, entity_profile_id, and project_id
        with self.assertRaises(ValueError):
            client.assess_regulatory_impact(
                node_uri="vn/nd/2020/123-nd-cp/art-10",
                date_a="2025-01-01",
                date_b="2026-01-01",
            )

        # date_a > date_b
        with self.assertRaises(ValueError):
            client.assess_regulatory_impact(
                node_uri="vn/nd/2020/123-nd-cp/art-10",
                date_a="2026-07-01",
                date_b="2025-01-01",
                entity_profile={"entity_type": "sme"},
            )

        # Invalid calendar date / format
        with self.assertRaises(ValueError):
            client.assess_regulatory_impact(
                node_uri="vn/nd/2020/123-nd-cp/art-10",
                date_a="2025-02-30",
                date_b="2026-01-01",
                entity_profile={"entity_type": "sme"},
            )

        # Invalid node_uri / doc_uri (e.g. article URI passed as doc_uri)
        with self.assertRaises(ValueError):
            client.assess_regulatory_impact(
                node_uri="not-a-uri",
                date_a="2025-01-01",
                date_b="2026-01-01",
                entity_profile={"entity_type": "sme"},
            )
        with self.assertRaises(ValueError):
            client.assess_regulatory_impact(
                doc_uri="vn/nd/2020/123-nd-cp/art-10",
                date_a="2025-01-01",
                date_b="2026-01-01",
                entity_profile={"entity_type": "sme"},
            )

        # Invalid UUIDs
        with self.assertRaises(ValueError):
            client.assess_regulatory_impact(
                doc_uri="vn/nd/2020/123-nd-cp",
                date_a="2025-01-01",
                date_b="2026-01-01",
                entity_profile_id="not-a-uuid",
            )
        with self.assertRaises(ValueError):
            client.assess_regulatory_impact(
                doc_uri="vn/nd/2020/123-nd-cp",
                date_a="2025-01-01",
                date_b="2026-01-01",
                project_id="not-a-uuid",
            )

        # Reject tenant_org_id kwarg and tenant_org_id inside entity_profile
        with self.assertRaises(TypeError):
            client.assess_regulatory_impact(
                doc_uri="vn/nd/2020/123-nd-cp",
                date_a="2025-01-01",
                date_b="2026-01-01",
                entity_profile={"entity_type": "sme"},
                tenant_org_id="forged",  # type: ignore[call-arg]
            )
        with self.assertRaises(ValueError):
            client.assess_regulatory_impact(
                doc_uri="vn/nd/2020/123-nd-cp",
                date_a="2025-01-01",
                date_b="2026-01-01",
                entity_profile={"entity_type": "sme", "tenant_org_id": "forged"},
            )

        # Invalid domains (>20 or empty string or bare str)
        with self.assertRaises(ValueError):
            client.assess_regulatory_impact(
                doc_uri="vn/nd/2020/123-nd-cp",
                date_a="2025-01-01",
                date_b="2026-01-01",
                entity_profile={"entity_type": "sme"},
                domains="tax",  # type: ignore[arg-type]
            )
        with self.assertRaises(ValueError):
            client.assess_regulatory_impact(
                doc_uri="vn/nd/2020/123-nd-cp",
                date_a="2025-01-01",
                date_b="2026-01-01",
                entity_profile={"entity_type": "sme"},
                domains=[f"d{i}" for i in range(21)],
            )
        with self.assertRaises(ValueError):
            client.assess_regulatory_impact(
                doc_uri="vn/nd/2020/123-nd-cp",
                date_a="2025-01-01",
                date_b="2026-01-01",
                entity_profile={"entity_type": "sme"},
                domains=[""],
            )

        self.assertFalse(called)


class RegulatoryImpactMcpAndAsyncTests(unittest.TestCase):
    def test_sync_mcp_assess_regulatory_impact(self) -> None:
        captured: dict[str, Any] = {}

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            captured["url"] = url
            captured["body"] = payload
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": payload["id"],
                        "result": {"structuredContent": _sample_impact_response()},
                    }
                ).encode("utf-8"),
            )

        mcp = DosLawMcpClient("dos_sk_test_key", transport=transport)
        res = mcp.assess_regulatory_impact(
            node_uri="vn/nd/2020/123-nd-cp/art-10",
            date_a="2025-01-01",
            date_b="2026-07-01",
            project_id=SAMPLE_UUID_4,
            domains=["tax"],
        )
        self.assertEqual(captured["url"], "https://api.dos.ai/mcp/law")
        self.assertEqual(captured["body"]["method"], "tools/call")
        self.assertEqual(
            captured["body"]["params"]["name"], "assess_regulatory_impact"
        )
        self.assertEqual(
            captured["body"]["params"]["arguments"],
            {
                "date_a": "2025-01-01",
                "date_b": "2026-07-01",
                "node_uri": "vn/nd/2020/123-nd-cp/art-10",
                "project_id": SAMPLE_UUID_4,
                "domains": ["tax"],
            },
        )
        self.assertEqual(res["structuredContent"]["impact_level"], "high")

        with self.assertRaises(TypeError):
            mcp.assess_regulatory_impact(
                node_uri="vn/nd/2020/123-nd-cp/art-10",
                date_a="2025-01-01",
                date_b="2026-07-01",
                project_id=SAMPLE_UUID_4,
                tenant_org_id="forged",  # type: ignore[call-arg]
            )

    def test_async_rest_and_async_mcp_assess_regulatory_impact(self) -> None:
        rest_calls: list[tuple[str, str, dict[str, Any]]] = []
        mcp_calls: list[dict[str, Any]] = []

        async def rest_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            rest_calls.append(
                (method, url, json.loads(body.decode("utf-8")) if body else {})
            )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(_sample_impact_response()).encode("utf-8"),
            )

        async def mcp_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            mcp_calls.append(payload)
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": payload["id"],
                        "result": {"structuredContent": _sample_impact_response()},
                    }
                ).encode("utf-8"),
            )

        async def run() -> None:
            async with AsyncDosLawClient(
                "dos_sk_async_test", transport=rest_transport
            ) as client:
                rest_res = await client.assess_regulatory_impact(
                    doc_uri="vn/nd/2020/123-nd-cp",
                    date_a="2025-01-01",
                    date_b="2026-07-01",
                    entity_profile_id=SAMPLE_UUID_1,
                )
                self.assertTrue(rest_res["human_review_required"])
                self.assertEqual(rest_res["impact_basis"], "mapped_obligations")
                self.assertEqual(
                    rest_res["diff_summary"]["consolidated_source_doc_uri"],
                    "vn/vbhn/2025/01-vbhn-btc",
                )
                self.assertEqual(
                    rest_res["diff_summary"]["operative_amending_acts"][0]["doc_number"],
                    "70/2025/NĐ-CP",
                )

                with self.assertRaises(ValueError):
                    await client.assess_regulatory_impact(
                        doc_uri="vn/nd/2020/123-nd-cp",
                        date_a="2026-07-01",
                        date_b="2025-01-01",
                        entity_profile_id=SAMPLE_UUID_1,
                    )

                with self.assertRaises(TypeError):
                    await client.assess_regulatory_impact(
                        doc_uri="vn/nd/2020/123-nd-cp",
                        date_a="2025-01-01",
                        date_b="2026-07-01",
                        entity_profile_id=SAMPLE_UUID_1,
                        tenant_org_id="forged",  # type: ignore[call-arg]
                    )

            async with AsyncDosLawMcpClient(
                "dos_sk_async_test", transport=mcp_transport
            ) as mcp:
                mcp_res = await mcp.assess_regulatory_impact(
                    node_uri="vn/nd/2020/123-nd-cp/art-10",
                    date_a="2025-01-01",
                    date_b="2026-07-01",
                    entity_profile={"entity_type": "llc"},
                )
                self.assertEqual(mcp_res["structuredContent"]["impact_level"], "high")

        asyncio.run(run())
        self.assertEqual(len(rest_calls), 1)
        self.assertEqual(
            rest_calls[0][1], "https://api.dos.ai/v1/law/compliance/impact"
        )
        self.assertEqual(
            mcp_calls[0]["params"]["name"], "assess_regulatory_impact"
        )


class RegulatoryImpactAgentToolsTests(unittest.TestCase):
    def test_included_by_default_at_position_12_and_allows_opt_out(self) -> None:
        default_defs = get_law_tool_definitions()
        self.assertEqual(len(default_defs), 16)
        self.assertEqual(default_defs[11]["name"], "assess_regulatory_impact")
        impact_tool = next(
            t for t in default_defs if t["name"] == "assess_regulatory_impact"
        )
        self.assertEqual(impact_tool["tier"], "paid")
        self.assertTrue(impact_tool["read_only"])
        self.assertNotIn("tenant_org_id", impact_tool["input_schema"]["properties"])
        self.assertEqual(
            impact_tool["input_schema"]["required"], ["date_a", "date_b"]
        )

        opted_out = get_law_tool_definitions(include_regulatory_impact=False)
        self.assertEqual(len(opted_out), 15)
        self.assertNotIn(
            "assess_regulatory_impact", [t["name"] for t in opted_out]
        )

        # Free-only filter excludes paid assess_regulatory_impact
        free_tools = get_law_tool_definitions(include_paid=False)
        self.assertNotIn(
            "assess_regulatory_impact", [t["name"] for t in free_tools]
        )

        # OpenAI / Anthropic / Gemini adapters include all 16 tools by default
        openai_tools = to_openai_tools()
        self.assertEqual(len(openai_tools), 16)
        anthropic_tools = to_anthropic_tools(names=["assess_regulatory_impact"])
        self.assertEqual(len(anthropic_tools), 1)
        self.assertEqual(anthropic_tools[0]["name"], "assess_regulatory_impact")

        gemini_tools = to_gemini_tools()
        self.assertEqual(len(gemini_tools[0]["function_declarations"]), 16)
        serialized = json.dumps(
            [d["parameters"] for d in gemini_tools[0]["function_declarations"]]
        )
        self.assertNotIn("additionalProperties", serialized)
        self.assertNotIn("tenant_org_id", serialized)

    def test_execute_and_async_execute_opt_out_and_reject_tenant_org_id(self) -> None:
        calls: list[tuple[str, str, dict[str, Any]]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed = urllib.parse.urlparse(url)
            calls.append(
                (method, parsed.path, json.loads(body.decode("utf-8")) if body else {})
            )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(_sample_impact_response()).encode("utf-8"),
            )

        sync_client = DosLawClient("dos_sk_test", transport=transport)
        valid_args: dict[str, Any] = {
            "node_uri": "vn/nd/2020/123-nd-cp/art-10",
            "date_a": "2025-01-01",
            "date_b": "2026-07-01",
            "entity_profile": {"entity_type": "sme"},
        }

        # Blocked when opted out
        with self.assertRaises(ValueError):
            execute_law_tool(
                sync_client,
                "assess_regulatory_impact",
                valid_args,
                include_regulatory_impact=False,
            )

        # Allowed by default
        res = execute_law_tool(
            sync_client,
            "assess_regulatory_impact",
            valid_args,
        )
        self.assertEqual(res["impact_level"], "high")
        self.assertEqual(calls[0][1], "/v1/law/compliance/impact")

        # Strictly rejects tenant_org_id
        with self.assertRaises(ValueError):
            execute_law_tool(
                sync_client,
                "assess_regulatory_impact",
                {**valid_args, "tenant_org_id": "forged"},
            )

        # Async execute parity
        async def run_async() -> None:
            async with AsyncDosLawClient(
                "dos_sk_test", transport=transport
            ) as async_client:
                with self.assertRaises(ValueError):
                    await async_execute_law_tool(
                        async_client,
                        "assess_regulatory_impact",
                        valid_args,
                        include_regulatory_impact=False,
                    )

                async_res = await async_execute_law_tool(
                    async_client,
                    "assess_regulatory_impact",
                    valid_args,
                )
                self.assertTrue(async_res["human_review_required"])

                with self.assertRaises(ValueError):
                    await async_execute_law_tool(
                        async_client,
                        "assess_regulatory_impact",
                        {**valid_args, "tenant_org_id": "forged"},
                    )

        asyncio.run(run_async())
        self.assertEqual(len(calls), 2)


if __name__ == "__main__":
    unittest.main()
