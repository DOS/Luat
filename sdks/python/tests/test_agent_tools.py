import json
import unittest
import urllib.parse
from typing import Any, Mapping

from dos_law import (
    DosLawClient,
    HttpResponse,
    execute_law_tool,
    get_law_tool_definitions,
    to_anthropic_tools,
    to_gemini_tools,
    to_openai_tools,
)


class AgentToolAdaptersTests(unittest.TestCase):
    def test_filters_canonical_11_tools(self) -> None:
        all_tools = get_law_tool_definitions()
        self.assertEqual(len(all_tools), 11)

        free_tools = get_law_tool_definitions(include_paid=False)
        self.assertEqual(len(free_tools), 9)
        self.assertNotIn("subscribe_changes", [t["name"] for t in free_tools])
        self.assertNotIn("check_obligations", [t["name"] for t in free_tools])

        read_only = get_law_tool_definitions(read_only_only=True)
        self.assertEqual(len(read_only), 10)
        self.assertNotIn("subscribe_changes", [t["name"] for t in read_only])

        sub = next(t for t in all_tools if t["name"] == "subscribe_changes")
        self.assertNotIn("tenant_org_id", sub["input_schema"]["properties"])

    def test_formats_openai_anthropic_and_gemini_tools(self) -> None:
        openai_tools = to_openai_tools(include_paid=False)
        self.assertEqual(len(openai_tools), 9)
        self.assertEqual(openai_tools[0]["type"], "function")
        self.assertEqual(openai_tools[0]["function"]["name"], "search_laws")

        anthropic_tools = to_anthropic_tools(names=["search_laws", "verify_citation"])
        self.assertEqual(len(anthropic_tools), 2)
        self.assertIn("properties", anthropic_tools[0]["input_schema"])

        gemini_tools = to_gemini_tools()
        self.assertEqual(len(gemini_tools), 1)
        self.assertEqual(len(gemini_tools[0]["function_declarations"]), 11)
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

        self.assertEqual(len(calls), 11)
        self.assertNotIn("tenant_org_id", calls[10][2] or {})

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


if __name__ == "__main__":
    unittest.main()
