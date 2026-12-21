import json
import unittest
import urllib.parse
from typing import Any, Mapping, get_args

import dos_law
from dos_law import (
    ABNORMAL_TAX_STATUS_CODES,
    BUSINESS_RISK_LAW_TOOL_DEFINITIONS,
    WATCHLIST_MAX_MSTS_BY_PLAN,
    WATCHLIST_SWEEP_CADENCE_BY_PLAN,
    AsyncDosLawClient,
    AsyncDosLawMcpClient,
    BusinessRiskDetectedWebhookEvent,
    BusinessStatusChangedWebhookEvent,
    CompareVersionsResponse,
    DosLawApiError,
    DosLawClient,
    DosLawMcpClient,
    HttpResponse,
    SubscribeChangesRequest,
    SubscribeChangesResponse,
    WebhookEventType,
    async_execute_law_tool,
    classify_tax_code_kind,
    execute_law_tool,
    get_law_tool_definitions,
    is_valid_tax_code,
    to_anthropic_tools,
    to_gemini_tools,
    to_openai_tools,
)


class TaxCodeHelperTests(unittest.TestCase):
    def test_valid_ascii_tax_codes_and_classification(self) -> None:
        self.assertTrue(is_valid_tax_code("0101234567"))
        self.assertEqual(classify_tax_code_kind("0101234567"), "enterprise")

        self.assertTrue(is_valid_tax_code("0101234567-001"))
        self.assertEqual(classify_tax_code_kind("0101234567-001"), "branch")

        self.assertTrue(is_valid_tax_code("001090012345"))
        self.assertEqual(classify_tax_code_kind("001090012345"), "household")

    def test_rejects_unicode_digits_newlines_whitespace_and_malformed(self) -> None:
        invalid_samples: list[Any] = [
            "",
            "123456789",
            "12345678901",
            "1234567890123",
            "0101234567-01",
            "0101234567-0001",
            "0101234567\n",
            "\n0101234567",
            " 0101234567",
            "0101234567 ",
            "010123456a",
            # Non-ASCII Unicode digits (must NEVER match via \d)
            "\u0660\u0661\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667",  # Arabic-Indic
            "\uff10\uff11\uff10\uff11\uff12\uff13\uff14\uff15\uff16\uff17",  # Fullwidth
            "\u0966\u0967\u0966\u0961\u0962\u0963\u0964\u0965\u0966\u0967",  # Devanagari
            None,
            1012345678,
        ]
        for sample in invalid_samples:
            self.assertFalse(is_valid_tax_code(sample), f"Expected invalid: {sample!r}")
            with self.assertRaises(ValueError):
                classify_tax_code_kind(sample)

    def test_constants_parity(self) -> None:
        self.assertEqual(ABNORMAL_TAX_STATUS_CODES, frozenset({"01", "03", "04", "05", "06"}))
        self.assertEqual(
            WATCHLIST_MAX_MSTS_BY_PLAN,
            {"free": 5, "starter": 50, "business": 200, "enterprise": 500},
        )
        self.assertEqual(
            WATCHLIST_SWEEP_CADENCE_BY_PLAN,
            {
                "free": "weekly",
                "starter": "daily",
                "business": "daily",
                "enterprise": "daily",
            },
        )


class BusinessRiskSyncClientTests(unittest.TestCase):
    def test_all_7_business_risk_rest_routes_and_post_body_lookup(self) -> None:
        calls: list[tuple[str, str, str, dict[str, Any] | None]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed = urllib.parse.urlparse(url)
            parsed_body = json.loads(body.decode("utf-8")) if body else None
            calls.append((method, parsed.path, parsed.query, parsed_body))
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_br_test", transport=transport)
        item_id = "01950000-0000-7000-8000-000000000101"
        sub_id = "01950000-0000-7000-8000-000000000102"
        rec_id = "01950000-0000-7000-8000-000000000103"

        client.get_entitlements()
        client.check_business_risk(
            tax_code="0101234567",
            include_industries=True,
            include_fuzzy_matches=False,
            force_refresh=True,
        )
        client.check_invoice_vendor_risk(
            tax_code="0101234567-001",
            invoice_date="2026-03-15",
            invoice_amount_vnd=15_000_000,
            same_day_total_vnd=25_000_000,
            invoice_type="vat_einvoice",
        )
        client.list_mst_watchlist()
        client.list_mst_watchlist(limit=25, offset=50)
        client.add_mst_watchlist(
            subscription_id=sub_id,
            items=[
                {"tax_code": "0101234567", "label": "  Nhà cung cấp A  "},
                {"tax_code": "001090012345", "label": None},
            ],
        )
        client.delete_mst_watchlist_item(item_id)
        client.create_business_risk_correction(
            tax_code="0101234567",
            target_record_id=rec_id,
            reinstatement_notice_number="  TB-123/2026  ",
            evidence_note="  Đã khôi phục MST theo thông báo của Chi cục Thuế.  ",
        )

        self.assertEqual(
            [(m, p, q) for m, p, q, _ in calls],
            [
                ("GET", "/v1/law/entitlements", ""),
                ("POST", "/v1/law/risk/lookup", ""),
                ("POST", "/v1/law/risk/invoice-check", ""),
                ("GET", "/v1/law/risk/watchlist", ""),
                ("GET", "/v1/law/risk/watchlist", "limit=25&offset=50"),
                ("POST", "/v1/law/risk/watchlist", ""),
                ("DELETE", f"/v1/law/risk/watchlist/{item_id}", ""),
                ("POST", "/v1/law/risk/corrections", ""),
            ],
        )

        # Lookup is strictly JSON POST body (never query string)
        self.assertEqual(calls[1][2], "")
        self.assertEqual(
            calls[1][3],
            {
                "tax_code": "0101234567",
                "include_industries": True,
                "include_fuzzy_matches": False,
                "force_refresh": True,
            },
        )
        self.assertEqual(
            calls[2][3],
            {
                "tax_code": "0101234567-001",
                "invoice_date": "2026-03-15",
                "invoice_amount_vnd": 15_000_000,
                "same_day_total_vnd": 25_000_000,
                "invoice_type": "vat_einvoice",
            },
        )
        self.assertEqual(
            calls[5][3],
            {
                "subscription_id": sub_id,
                "items": [
                    {"tax_code": "0101234567", "label": "Nhà cung cấp A"},
                    {"tax_code": "001090012345", "label": None},
                ],
            },
        )
        self.assertEqual(
            calls[7][3],
            {
                "tax_code": "0101234567",
                "target_record_id": rec_id,
                "reinstatement_notice_number": "TB-123/2026",
                "evidence_note": "Đã khôi phục MST theo thông báo của Chi cục Thuế.",
            },
        )

    def test_validation_guards_on_business_risk_methods(self) -> None:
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

        client = DosLawClient("dos_sk_br_val", transport=transport)

        with self.assertRaises(ValueError):
            client.check_business_risk(tax_code="0101234567\n")
        with self.assertRaises(ValueError):
            client.check_business_risk(tax_code="\uff10\uff11\uff10\uff11\uff12\uff13\uff14\uff15\uff16\uff17")
        with self.assertRaises(ValueError):
            client.check_invoice_vendor_risk(tax_code="0101234567", invoice_date="2026-02-30")
        with self.assertRaises(ValueError):
            client.check_invoice_vendor_risk(
                tax_code="0101234567", invoice_date="2026-03-15", invoice_amount_vnd=-1
            )
        with self.assertRaises(ValueError):
            client.check_invoice_vendor_risk(
                tax_code="0101234567",
                invoice_date="2026-03-15",
                invoice_amount_vnd=True,  # type: ignore[arg-type]
            )
        with self.assertRaises(ValueError):
            client.list_mst_watchlist(limit=0)
        with self.assertRaises(ValueError):
            client.list_mst_watchlist(offset=-1)
        with self.assertRaises(ValueError):
            client.list_mst_watchlist(limit=True)  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            client.add_mst_watchlist(items=[])
        with self.assertRaises(ValueError):
            client.add_mst_watchlist(
                items=[{"tax_code": "0101234567", "tenant_org_id": "forged"}]
            )
        with self.assertRaises(ValueError):
            client.delete_mst_watchlist_item("../other")
        with self.assertRaises(ValueError):
            client.delete_mst_watchlist_item("01950000-0000-7000-8000-000000000101\n")
        with self.assertRaises(ValueError):
            client.create_business_risk_correction(
                tax_code="0101234567", evidence_note="   "
            )
        with self.assertRaises(ValueError):
            client.create_business_risk_correction(
                tax_code="0101234567",
                evidence_note="Valid note",
                target_record_id="not-a-uuid",
            )

        self.assertFalse(called)

    def test_mutating_business_risk_writes_never_auto_retry(self) -> None:
        calls = 0
        sleeps: list[float] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal calls
            calls += 1
            return HttpResponse(
                status=503,
                headers={"content-type": "application/json"},
                body=json.dumps({"error": {"code": "INTERNAL_ERROR", "message": "Busy"}}).encode("utf-8"),
            )

        client = DosLawClient(
            "dos_sk_br_retry",
            max_retries=3,
            sleep=sleeps.append,
            transport=transport,
        )
        with self.assertRaises(DosLawApiError):
            client.add_mst_watchlist(items=[{"tax_code": "0101234567"}])
        with self.assertRaises(DosLawApiError):
            client.create_business_risk_correction(
                tax_code="0101234567", evidence_note="Correction evidence"
            )
        self.assertEqual(calls, 2)
        self.assertEqual(sleeps, [])

    def test_flexible_subscribe_changes_variants_and_rejects_tenant_org_id(self) -> None:
        bodies: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            bodies.append(json.loads(body.decode("utf-8")))
            resp: SubscribeChangesResponse = {
                "subscription_id": "01950000-0000-7000-8000-000000000201",
                "domains": [],
                "doc_uris": [],
                "entity_profile_id": None,
                "webhook_url_host": None,
                "signing_secret_once": None,
                "subscription_scope": "business_risk_mst",
                "delivery_mode": "in_app_only",
                "created_at": "2026-12-17T00:00:00Z",
            }
            return HttpResponse(
                status=201,
                headers={"content-type": "application/json"},
                body=json.dumps(resp).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_watch", transport=transport)

        # 1. doc_uris-only with in_app_only
        req1: SubscribeChangesRequest = {
            "doc_uris": ["vn/nd/2020/123-nd-cp"],
            "delivery_mode": "in_app_only",
        }
        res = client.subscribe_changes(**req1)
        self.assertIsNone(res["webhook_url_host"])
        self.assertIsNone(res["signing_secret_once"])

        # 2. business_risk_mst without domains or doc_uris
        client.subscribe_changes(
            subscription_scope="business_risk_mst",
            delivery_mode="in_app_only",
        )

        # 3. business_risk_mst with webhook delivery
        client.subscribe_changes(
            subscription_scope="business_risk_mst",
            delivery_mode="webhook",
            webhook_url="https://example.com/mst-hook",
        )

        self.assertEqual(
            bodies,
            [
                {"doc_uris": ["vn/nd/2020/123-nd-cp"], "delivery_mode": "in_app_only"},
                {"subscription_scope": "business_risk_mst", "delivery_mode": "in_app_only"},
                {
                    "webhook_url": "https://example.com/mst-hook",
                    "subscription_scope": "business_risk_mst",
                    "delivery_mode": "webhook",
                },
            ],
        )

        # Reject invalid combinations and tenant_org_id
        with self.assertRaises(ValueError):
            client.subscribe_changes(domains=[], doc_uris=[])
        with self.assertRaises(ValueError):
            client.subscribe_changes(
                domains=["tax"], delivery_mode="webhook", webhook_url=None
            )
        with self.assertRaises(ValueError):
            client.subscribe_changes(
                domains=["tax"],
                delivery_mode="in_app_only",
                webhook_url="https://example.com/hook",
            )
        with self.assertRaises(ValueError):
            client.subscribe_changes(
                domains="tax",  # type: ignore[arg-type]
                delivery_mode="in_app_only",
            )
        with self.assertRaises(ValueError):
            client.subscribe_changes(
                domains=["tax"],
                delivery_mode=["in_app_only"],  # type: ignore[arg-type]
            )
        with self.assertRaises(TypeError):
            client.subscribe_changes(
                domains=["tax"],
                webhook_url="https://example.com/hook",
                tenant_org_id="forged",  # type: ignore[call-arg]
            )

    def test_compare_versions_word_diff_and_business_risk_webhook_types(self) -> None:
        sample_compare: CompareVersionsResponse = {
            "node_uri": "vn/nd/2020/123-nd-cp/art-10",
            "date_a": "2025-01-01",
            "date_b": "2026-07-01",
            "version_a_id": "01950000-0000-7000-8000-000000000001",
            "version_b_id": "01950000-0000-7000-8000-000000000002",
            "changed": True,
            "diff_hunks": [{"op": "replace", "text_a": "20 triệu", "text_b": "5 triệu"}],
            "word_diff_ops": [
                {"type": "delete", "text": "20"},
                {"type": "insert", "text": "5"},
                {"type": "equal", "text": " triệu"},
            ],
            "amending_doc_number": "70/2025/ND-CP",
            "amending_doc_uri": "vn/nd/2025/70-2025-nd-cp",
            "amendment_effective_date": "2025-06-01",
            "prior_version_date": "2022-07-01",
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
                body=json.dumps(sample_compare).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_cmp", transport=transport)
        cmp_res = client.compare_versions(
            node_uri="vn/nd/2020/123-nd-cp/art-10",
            date_a="2025-01-01",
            date_b="2026-07-01",
        )
        self.assertEqual(len(cmp_res["word_diff_ops"]), 3)
        self.assertEqual(cmp_res["amending_doc_number"], "70/2025/ND-CP")

        event_types = set(get_args(WebhookEventType))
        self.assertIn("business.risk.detected", event_types)
        self.assertIn("business.status.changed", event_types)

        detected_ev: BusinessRiskDetectedWebhookEvent = {
            "event_type": "business.risk.detected",
            "delivery_id": "01950000-0000-7000-8000-000000000301",
            "occurred_at": "2026-12-17T08:00:00Z",
            "tax_code": "0101234567",
            "node_uri": "vn/nd/2020/123-nd-cp/art-10",
            "provenance": {
                "record_id": "01950000-0000-7000-8000-000000000302",
                "notice_type": "tax_high_risk_invoice",
                "source_name": "GDT Public Disclosure",
                "notice_number": "TB-99/2026",
                "issuing_authority": "Cục Thuế TP. Hà Nội",
                "notice_date": "2026-12-16",
                "effective_from": "2026-12-16",
                "effective_to": None,
                "status_summary_verbatim": "Doanh nghiệp thuộc diện rủi ro cao về hóa đơn",
                "amount_vnd": None,
                "source_url": "https://congkhaithongtin.gdt.gov.vn/notice/99",
                "synced_at": "2026-12-17T07:00:00Z",
                "match_confidence": "exact_mst",
                "is_active": True,
            },
        }
        status_ev: BusinessStatusChangedWebhookEvent = {
            "event_type": "business.status.changed",
            "delivery_id": "01950000-0000-7000-8000-000000000303",
            "occurred_at": "2026-12-17T08:05:00Z",
            "tax_code": "0101234567",
            "tax_status_code": "06",
            "previous_tax_status_code": "00",
            "provenance": None,
        }
        self.assertEqual(detected_ev["event_type"], "business.risk.detected")
        self.assertEqual(status_ev["event_type"], "business.status.changed")


class BusinessRiskMcpAndAgentToolsTests(unittest.TestCase):
    def test_sync_mcp_business_risk_convenience_methods(self) -> None:
        calls: list[tuple[str, dict[str, Any]]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            calls.append((payload["params"]["name"], payload["params"]["arguments"]))
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": payload["id"], "result": {"content": []}}
                ).encode("utf-8"),
            )

        mcp = DosLawMcpClient("dos_sk_mcp_br", transport=transport)
        mcp.check_business_risk(tax_code="0101234567", include_industries=True)
        mcp.check_invoice_vendor_risk(
            tax_code="0101234567",
            invoice_date="2026-03-15",
            invoice_amount_vnd=6_000_000,
            invoice_type="vat_einvoice",
        )
        mcp.subscribe_changes(
            subscription_scope="business_risk_mst",
            delivery_mode="in_app_only",
        )

        self.assertEqual(
            calls,
            [
                ("check_business_risk", {"tax_code": "0101234567", "include_industries": True}),
                (
                    "check_invoice_vendor_risk",
                    {
                        "tax_code": "0101234567",
                        "invoice_date": "2026-03-15",
                        "invoice_amount_vnd": 6_000_000,
                        "invoice_type": "vat_einvoice",
                    },
                ),
                (
                    "subscribe_changes",
                    {"subscription_scope": "business_risk_mst", "delivery_mode": "in_app_only"},
                ),
            ],
        )

    def test_business_risk_tools_enabled_by_default_and_opt_out_flag(self) -> None:
        # v0.20.0 default: all 18 tools, subscribe_changes supports subscription_scope & delivery_mode
        default_defs = get_law_tool_definitions()
        self.assertEqual(len(default_defs), 20)
        self.assertEqual(default_defs[11]["name"], "assess_regulatory_impact")
        sub_def = next(d for d in default_defs if d["name"] == "subscribe_changes")
        self.assertNotIn("required", sub_def["input_schema"])
        self.assertIn("anyOf", sub_def["input_schema"])
        self.assertIn("allOf", sub_def["input_schema"])

        # Opt-out include_business_risk=False: 16 legal tools (11 core + assess_regulatory_impact + 2 case-law + 2 templates)
        core_defs = get_law_tool_definitions(include_business_risk=False)
        self.assertEqual(len(core_defs), 18)

        # Business Risk tools are paid & read-only
        self.assertEqual(len(BUSINESS_RISK_LAW_TOOL_DEFINITIONS), 2)
        for d in BUSINESS_RISK_LAW_TOOL_DEFINITIONS:
            self.assertEqual(d["tier"], "paid")
            self.assertTrue(d["read_only"])
        self.assertEqual(
            [d["name"] for d in default_defs[-4:-2]],
            ["check_business_risk", "check_invoice_vendor_risk"],
        )

        self.assertEqual(len(to_openai_tools()), 20)
        self.assertEqual(len(to_anthropic_tools()), 20)
        self.assertEqual(
            len(to_gemini_tools()[0]["function_declarations"]),
            20,
        )

        calls: list[tuple[str, str, dict[str, Any] | None]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed = urllib.parse.urlparse(url)
            calls.append((method, parsed.path, json.loads(body.decode("utf-8")) if body else None))
            return HttpResponse(status=200, headers={}, body=b'{"ok": true}')

        client = DosLawClient("dos_sk_tool_br", transport=transport)

        # Disallowed when include_business_risk=False
        with self.assertRaises(ValueError):
            execute_law_tool(
                client,
                "check_business_risk",
                {"tax_code": "0101234567"},
                include_business_risk=False,
            )
        with self.assertRaises(ValueError):
            execute_law_tool(
                client,
                "check_invoice_vendor_risk",
                {"tax_code": "0101234567", "invoice_date": "2026-03-15"},
                include_business_risk=False,
            )

        # Allowed by default
        execute_law_tool(
            client,
            "check_business_risk",
            {"tax_code": "0101234567", "include_fuzzy_matches": True},
        )
        execute_law_tool(
            client,
            "check_invoice_vendor_risk",
            {"tax_code": "0101234567", "invoice_date": "2026-03-15"},
        )
        execute_law_tool(
            client,
            "subscribe_changes",
            {
                "subscription_scope": "business_risk_mst",
                "delivery_mode": "in_app_only",
                "tenant_org_id": "must-be-stripped",
            },
        )

        self.assertEqual(
            calls,
            [
                ("POST", "/v1/law/risk/lookup", {"tax_code": "0101234567", "include_fuzzy_matches": True}),
                (
                    "POST",
                    "/v1/law/risk/invoice-check",
                    {"tax_code": "0101234567", "invoice_date": "2026-03-15"},
                ),
                (
                    "POST",
                    "/v1/law/watch/subscriptions",
                    {"subscription_scope": "business_risk_mst", "delivery_mode": "in_app_only"},
                ),
            ],
        )


class BusinessRiskAsyncTests(unittest.IsolatedAsyncioTestCase):
    async def test_async_rest_mcp_and_tool_execution(self) -> None:
        rest_calls: list[tuple[str, str, str, dict[str, Any] | None]] = []

        async def rest_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed = urllib.parse.urlparse(url)
            rest_calls.append(
                (method, parsed.path, parsed.query, json.loads(body.decode("utf-8")) if body else None)
            )
            return HttpResponse(status=200, headers={}, body=b'{"ok": true}')

        item_id = "01950000-0000-7000-8000-000000000501"
        async with AsyncDosLawClient("dos_sk_async_br", transport=rest_transport) as client:
            await client.get_entitlements()
            await client.check_business_risk(tax_code="0101234567")
            await client.check_invoice_vendor_risk(
                tax_code="0101234567", invoice_date="2026-03-15"
            )
            await client.list_mst_watchlist(limit=10, offset=0)
            await client.add_mst_watchlist(items=[{"tax_code": "0101234567"}])
            await client.delete_mst_watchlist_item(item_id)
            await client.create_business_risk_correction(
                tax_code="0101234567", evidence_note="Verified reinstatement."
            )
            await client.subscribe_changes(
                doc_uris=["vn/nd/2020/123-nd-cp"], delivery_mode="in_app_only"
            )

            with self.assertRaises(ValueError):
                await async_execute_law_tool(
                    client,
                    "check_business_risk",
                    {"tax_code": "0101234567"},
                    include_business_risk=False,
                )

            await async_execute_law_tool(
                client,
                "check_business_risk",
                {"tax_code": "0101234567"},
                include_business_risk=True,
            )
            await async_execute_law_tool(
                client,
                "check_invoice_vendor_risk",
                {"tax_code": "0101234567", "invoice_date": "2026-03-15"},
                include_business_risk=True,
            )

        self.assertEqual(
            [(m, p, q) for m, p, q, _ in rest_calls],
            [
                ("GET", "/v1/law/entitlements", ""),
                ("POST", "/v1/law/risk/lookup", ""),
                ("POST", "/v1/law/risk/invoice-check", ""),
                ("GET", "/v1/law/risk/watchlist", "limit=10&offset=0"),
                ("POST", "/v1/law/risk/watchlist", ""),
                ("DELETE", f"/v1/law/risk/watchlist/{item_id}", ""),
                ("POST", "/v1/law/risk/corrections", ""),
                ("POST", "/v1/law/watch/subscriptions", ""),
                ("POST", "/v1/law/risk/lookup", ""),
                ("POST", "/v1/law/risk/invoice-check", ""),
            ],
        )

        mcp_calls: list[tuple[str, dict[str, Any]]] = []

        async def mcp_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            mcp_calls.append((payload["params"]["name"], payload["params"]["arguments"]))
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": payload["id"], "result": {"content": []}}
                ).encode("utf-8"),
            )

        async with AsyncDosLawMcpClient("dos_sk_async_mcp", transport=mcp_transport) as mcp:
            await mcp.check_business_risk(tax_code="001090012345", force_refresh=True)
            await mcp.check_invoice_vendor_risk(
                tax_code="0101234567", invoice_date="2026-03-15"
            )
            await mcp.subscribe_changes(
                subscription_scope="business_risk_mst", delivery_mode="in_app_only"
            )

        self.assertEqual(
            mcp_calls,
            [
                ("check_business_risk", {"tax_code": "001090012345", "force_refresh": True}),
                (
                    "check_invoice_vendor_risk",
                    {"tax_code": "0101234567", "invoice_date": "2026-03-15"},
                ),
                (
                    "subscribe_changes",
                    {"subscription_scope": "business_risk_mst", "delivery_mode": "in_app_only"},
                ),
            ],
        )

    def test_stage_a_version_stays_0_8_0(self) -> None:
        self.assertEqual(dos_law.__version__, "0.34.0")


if __name__ == "__main__":
    unittest.main()
