import json
import unittest
import urllib.parse
from typing import Any, Mapping, get_args

from dos_law import (
    CatalogDocTypeInput,
    DosLawClient,
    EffectivenessStatus,
    HttpResponse,
    SearchInScope,
    execute_law_tool,
    get_law_tool_definitions,
    to_anthropic_tools,
    to_gemini_tools,
    to_openai_tools,
)


class AgentToolAdaptersTests(unittest.TestCase):
    def test_filters_canonical_18_tools(self) -> None:
        all_tools = get_law_tool_definitions()
        self.assertEqual(len(all_tools), 26)
        self.assertEqual(all_tools[11]["name"], "assess_regulatory_impact")
        self.assertEqual(all_tools[12]["name"], "search_precedents")
        self.assertEqual(all_tools[13]["name"], "get_precedent")
        self.assertEqual(all_tools[14]["name"], "search_templates")
        self.assertEqual(all_tools[15]["name"], "get_template")
        self.assertEqual(all_tools[20]["name"], "search_procedures")
        self.assertEqual(all_tools[21]["name"], "get_procedure")
        self.assertEqual(
            all_tools[21]["input_schema"]["properties"]["code_or_slug"]["pattern"],
            r"^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,199}$",
        )
        self.assertEqual(all_tools[22]["name"], "screen_decree_141")
        self.assertEqual(all_tools[23]["name"], "screen_decree_441")
        self.assertEqual(all_tools[24]["name"], "check_vat_2027")
        self.assertEqual(all_tools[25]["name"], "check_pit_bhxh_2026")

        free_tools = get_law_tool_definitions(include_paid=False)
        self.assertEqual(len(free_tools), 21)
        self.assertNotIn("subscribe_changes", [t["name"] for t in free_tools])
        self.assertNotIn("check_obligations", [t["name"] for t in free_tools])
        self.assertNotIn("assess_regulatory_impact", [t["name"] for t in free_tools])
        self.assertNotIn("check_business_risk", [t["name"] for t in free_tools])
        self.assertNotIn("check_invoice_vendor_risk", [t["name"] for t in free_tools])

        read_only = get_law_tool_definitions(read_only_only=True)
        self.assertEqual(len(read_only), 25)
        self.assertNotIn("subscribe_changes", [t["name"] for t in read_only])

        sub = next(t for t in all_tools if t["name"] == "subscribe_changes")
        self.assertNotIn("tenant_org_id", sub["input_schema"]["properties"])
        self.assertIn("subscription_scope", sub["input_schema"]["properties"])
        self.assertIn("delivery_mode", sub["input_schema"]["properties"])

    def test_formats_openai_anthropic_and_gemini_tools(self) -> None:
        openai_tools = to_openai_tools(include_paid=False)
        self.assertEqual(len(openai_tools), 21)
        self.assertEqual(openai_tools[0]["type"], "function")
        self.assertEqual(openai_tools[0]["function"]["name"], "search_laws")

        anthropic_tools = to_anthropic_tools(names=["search_laws", "verify_citation"])
        self.assertEqual(len(anthropic_tools), 2)
        self.assertIn("properties", anthropic_tools[0]["input_schema"])

        gemini_tools = to_gemini_tools()
        self.assertEqual(len(gemini_tools), 1)
        self.assertEqual(len(gemini_tools[0]["function_declarations"]), 26)
        serialized_params = json.dumps(
            [d["parameters"] for d in gemini_tools[0]["function_declarations"]]
        )
        self.assertNotIn("additionalProperties", serialized_params)
        self.assertNotIn("tenant_org_id", serialized_params)

    def test_executes_all_11_tools_and_enforces_filters(self) -> None:
        calls: list[tuple[str, str, dict[str, Any] | None]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed_url = urllib.parse.urlparse(url)
            parsed_body = json.loads(body.decode("utf-8")) if body else None
            calls.append((method, parsed_url.path, parsed_body))
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_agent_test", transport=transport)
        execute_law_tool(client, "search_laws", {"query": "hóa đơn"})
        execute_law_tool(client, "get_article", {"node_uri": "vn/nd/2020/123-nd-cp/art-10"})
        execute_law_tool(
            client,
            "get_law_as_of",
            {"doc_uri": "vn/nd/2020/123-nd-cp", "as_of_date": "2025-12-31"},
        )
        execute_law_tool(
            client,
            "check_effectiveness",
            {"doc_uri_or_node_uri": "vn/nd/2020/123-nd-cp", "as_of_date": "2025-12-31"},
        )
        execute_law_tool(
            client,
            "compare_versions",
            {
                "node_uri": "vn/nd/2020/123-nd-cp/art-10",
                "date_a": "2025-01-01",
                "date_b": "2026-07-01",
            },
        )
        execute_law_tool(client, "get_related_laws", {"doc_uri": "vn/nd/2020/123-nd-cp"})
        execute_law_tool(client, "get_recent_changes", {"since_date": "2026-01-01"})
        execute_law_tool(client, "get_wiki_topic", {"slug_or_query": "hoa-don-dien-tu"})
        execute_law_tool(
            client,
            "verify_citation",
            {"claim_text": "claim", "cited_doc_number": "123/2020/ND-CP"},
        )
        execute_law_tool(
            client,
            "check_obligations",
            {"entity_profile": {"entity_type": "sme"}, "period_ym": "2026-07"},
        )
        execute_law_tool(
            client,
            "subscribe_changes",
            {
                "domains": ["tax"],
                "webhook_url": "https://example.com/hook",
                "tenant_org_id": "must-be-stripped",
            },
        )
        execute_law_tool(
            client,
            "search_templates",
            {"q": "đăng ký doanh nghiệp", "source_type": "procedure", "limit": 5},
        )
        execute_law_tool(
            client,
            "get_template",
            {"id": "proc:1.000123-mau-01", "as_of_date": "2026-07-01"},
        )

        self.assertEqual(len(calls), 13)
        self.assertNotIn("tenant_org_id", calls[10][2] or {})
        self.assertEqual(calls[11][0], "GET")
        self.assertEqual(calls[11][1], "/v1/law/templates")
        self.assertEqual(calls[12][0], "GET")
        self.assertEqual(calls[12][1], "/v1/law/templates/proc%3A1.000123-mau-01")

        with self.assertRaises(ValueError):
            execute_law_tool(client, "subscribe_changes", {}, include_paid=False)
        with self.assertRaises(ValueError):
            execute_law_tool(client, "unknown_tool", {})

    def test_get_law_as_of_declares_and_forwards_optional_locale(self) -> None:
        tool_def = get_law_tool_definitions(names=["get_law_as_of"])[0]
        self.assertEqual(tool_def["input_schema"]["required"], ["doc_uri", "as_of_date"])
        self.assertEqual(
            tool_def["input_schema"]["properties"]["locale"]["enum"], ["vi", "en"]
        )

        captured_urls: list[str] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            captured_urls.append(url)
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_agent_test", transport=transport)
        execute_law_tool(
            client,
            "get_law_as_of",
            {
                "doc_uri": "vn/nd/2020/123-nd-cp",
                "as_of_date": "2025-12-31",
                "locale": "en",
            },
        )
        execute_law_tool(
            client,
            "get_law_as_of",
            {"doc_uri": "vn/nd/2020/123-nd-cp", "as_of_date": "2025-12-31"},
        )

        self.assertEqual(
            urllib.parse.parse_qs(urllib.parse.urlparse(captured_urls[0]).query)["locale"],
            ["en"],
        )
        self.assertNotIn(
            "locale",
            urllib.parse.parse_qs(urllib.parse.urlparse(captured_urls[1]).query),
        )

    def test_search_laws_declares_and_forwards_scope_and_province(self) -> None:
        tool_def = get_law_tool_definitions(names=["search_laws"])[0]
        self.assertEqual(tool_def["input_schema"]["required"], ["query"])
        props = tool_def["input_schema"]["properties"]
        self.assertEqual(
            props["scope"]["enum"], ["central", "provincial", "all"]
        )
        self.assertEqual(props["province"]["type"], "string")
        self.assertEqual(props["province"]["minLength"], 1)
        self.assertEqual(props["province"]["maxLength"], 120)

        captured_bodies: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            captured_bodies.append(json.loads(body.decode("utf-8")))
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_agent_test", transport=transport)
        with self.assertRaisesRegex(
            ValueError, 'province filter cannot be combined with scope="central".'
        ):
            execute_law_tool(
                client,
                "search_laws",
                {"query": "hóa đơn", "scope": "central", "province": "ha-noi"},
            )
        self.assertEqual(captured_bodies, [])

        execute_law_tool(
            client,
            "search_laws",
            {
                "query": "hóa đơn",
                "scope": "provincial",
                "province": "Thành phố Hà Nội",
            },
        )
        execute_law_tool(client, "search_laws", {"query": "hóa đơn"})

        self.assertEqual(
            captured_bodies[0],
            {
                "query": "hóa đơn",
                "scope": "provincial",
                "province": "Thành phố Hà Nội",
            },
        )
        self.assertEqual(captured_bodies[1], {"query": "hóa đơn"})

    def test_search_laws_declares_and_forwards_advanced_filters(self) -> None:
        tool_def = get_law_tool_definitions(names=["search_laws"])[0]
        self.assertEqual(tool_def["input_schema"]["required"], ["query"])
        self.assertFalse(tool_def["input_schema"]["additionalProperties"])
        props = tool_def["input_schema"]["properties"]
        self.assertEqual(props["doc_type"]["type"], "string")
        self.assertEqual(props["doc_type"]["enum"], list(get_args(CatalogDocTypeInput)))
        self.assertEqual(len(props["doc_type"]["enum"]), 28)
        self.assertEqual(props["status"]["type"], "string")
        self.assertEqual(props["status"]["enum"], list(get_args(EffectivenessStatus)))
        self.assertEqual(props["issuer"]["type"], "string")
        self.assertEqual(props["issuer"]["minLength"], 1)
        self.assertEqual(props["issuer"]["maxLength"], 120)
        self.assertEqual(props["year"]["type"], "integer")
        self.assertEqual(props["year"]["minimum"], 1945)
        self.assertEqual(props["year"]["maximum"], 2100)
        self.assertEqual(props["search_in"]["type"], "string")
        self.assertEqual(props["search_in"]["enum"], list(get_args(SearchInScope)))

        openai_props = to_openai_tools(names=["search_laws"])[0]["function"]["parameters"]["properties"]
        self.assertIn("search_in", openai_props)
        anthropic_props = to_anthropic_tools(names=["search_laws"])[0]["input_schema"]["properties"]
        self.assertIn("doc_type", anthropic_props)
        gemini_params = to_gemini_tools(names=["search_laws"])[0]["function_declarations"][0]["parameters"]
        self.assertIn("year", gemini_params["properties"])
        self.assertNotIn("additionalProperties", gemini_params)

        captured_bodies: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            captured_bodies.append(json.loads(body.decode("utf-8")))
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_agent_test", transport=transport)
        with self.assertRaisesRegex(
            ValueError, 'province filter cannot be combined with scope="central".'
        ):
            execute_law_tool(
                client,
                "search_laws",
                {
                    "query": "thuế",
                    "scope": "central",
                    "province": "ha-noi",
                    "doc_type": "nd",
                },
            )
        self.assertEqual(captured_bodies, [])

        execute_law_tool(
            client,
            "search_laws",
            {
                "query": "hóa đơn",
                "doc_type": "nghi_dinh",
                "status": "effective",
                "issuer": "  Bộ Tài chính  ",
                "year": 2020,
                "search_in": "title",
            },
        )
        execute_law_tool(
            client,
            "search_laws",
            {
                "query": "hóa đơn",
                "doc_type": "",
                "status": "  ",
                "issuer": "   ",
                "year": None,
                "search_in": "",
            },
        )

        self.assertEqual(
            captured_bodies[0],
            {
                "query": "hóa đơn",
                "doc_type": "nghi_dinh",
                "status": "effective",
                "issuer": "Bộ Tài chính",
                "year": 2020,
                "search_in": "title",
            },
        )
        self.assertEqual(captured_bodies[1], {"query": "hóa đơn"})


if __name__ == "__main__":
    unittest.main()
