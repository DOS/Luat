"""Unit tests for the deepset Haystack 2.x 18-tool legal GraphRAG & MCPToolset template."""

from __future__ import annotations

import ast
import contextlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import types
import unittest
from typing import Any, Iterator, Mapping
import urllib.parse

REPO_ROOT = Path(__file__).resolve().parent.parent
PYTHON_SDK_SRC = REPO_ROOT / "sdks" / "python" / "src"
EXAMPLES_PYTHON_DIR = REPO_ROOT / "examples" / "python"
MCP_TOOLS_JSON = REPO_ROOT / "mcp" / "tools.json"

for path_entry in (str(PYTHON_SDK_SRC), str(EXAMPLES_PYTHON_DIR)):
    if path_entry not in sys.path:
        sys.path.insert(0, path_entry)

from dos_law import (  # noqa: E402
    DosLawClient,
    HttpResponse,
    get_law_tool_definitions,
)
import integration_haystack  # noqa: E402


def _subprocess_env(*extra: tuple[str, str]) -> dict[str, str]:
    env = os.environ.copy()
    env.pop("DOS_API_KEY", None)
    env.pop("DOS_OFFLINE", None)
    env.pop("DOS_LAW_BASE_URL", None)
    env["PYTHONPATH"] = str(PYTHON_SDK_SRC)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    for k, v in extra:
        env[k] = v
    return env


@contextlib.contextmanager
def _fake_framework_modules(
    *,
    package_names: tuple[str, ...],
    modules: Mapping[str, types.ModuleType],
) -> Iterator[None]:
    """Temporarily inject fake third-party modules and `find_spec` presence."""
    orig_find_spec = importlib.util.find_spec
    saved_modules: dict[str, Any] = {}
    for mod_name, mod in modules.items():
        saved_modules[mod_name] = sys.modules.get(mod_name)
        sys.modules[mod_name] = mod

    def _patched_find_spec(name: str, package: str | None = None) -> Any:
        if name in package_names:
            return object()
        return orig_find_spec(name, package)

    importlib.util.find_spec = _patched_find_spec  # type: ignore[assignment]
    try:
        yield
    finally:
        importlib.util.find_spec = orig_find_spec  # type: ignore[assignment]
        for mod_name, previous in saved_modules.items():
            if previous is None:
                sys.modules.pop(mod_name, None)
            else:
                sys.modules[mod_name] = previous


class HaystackIntegrationTests(unittest.TestCase):
    def test_tool_counts_and_names_match_canonical_mcp_manifest(self) -> None:
        manifest = json.loads(MCP_TOOLS_JSON.read_text(encoding="utf-8"))
        canonical_18 = [tool["name"] for tool in manifest["tools"]]
        self.assertEqual(len(canonical_18), 18)

        client = DosLawClient("dos_sk_haystack_test")

        free_toolset = integration_haystack.build_haystack_law_toolset(
            client, include_paid=False, prefer_haystack=False
        )
        self.assertIn("HaystackLawTool", free_toolset.backend)
        expected_free = [d["name"] for d in get_law_tool_definitions(include_paid=False)]
        self.assertEqual(len(free_toolset), 13)
        self.assertEqual(free_toolset.tool_names(), expected_free)
        self.assertNotIn("check_obligations", free_toolset.tool_names())
        self.assertNotIn("assess_regulatory_impact", free_toolset.tool_names())
        self.assertNotIn("subscribe_changes", free_toolset.tool_names())

        ro_toolset = integration_haystack.build_haystack_law_toolset(
            client, include_paid=True, read_only_only=True, prefer_haystack=False
        )
        self.assertEqual(len(ro_toolset), 17)
        self.assertNotIn("subscribe_changes", ro_toolset.tool_names())

        full_toolset = integration_haystack.build_haystack_law_toolset(
            client, include_paid=True, read_only_only=False, prefer_haystack=False
        )
        self.assertEqual(len(full_toolset), 18)
        self.assertEqual(full_toolset.tool_names(), canonical_18)
        self.assertEqual(full_toolset.approval_required_tools, ("subscribe_changes",))

    def test_subscribe_changes_approval_gate_and_tenant_org_id_strip(self) -> None:
        captured: list[tuple[str, str, dict[str, Any] | None]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed_url = urllib.parse.urlparse(url)
            parsed_body = json.loads(body.decode("utf-8")) if body else None
            captured.append((method, parsed_url.path, parsed_body))
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "subscription_id": "01950000-0000-7000-8000-000000000301",
                        "domains": ["tax"],
                        "doc_uris": [],
                        "entity_profile_id": None,
                        "webhook_url_host": "example.com",
                        "signing_secret_once": "whsec_offline_demo_placeholder_32ch",
                        "created_at": "2025-12-31T00:00:00Z",
                    }
                ).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_haystack_test", transport=transport)
        toolset = integration_haystack.build_haystack_law_toolset(
            client, include_paid=True, prefer_haystack=False, approve_mutations=False
        )
        subscribe = toolset.by_name()["subscribe_changes"]
        self.assertNotIn("tenant_org_id", subscribe.parameters["properties"])

        # Without explicit approval, subscribe_changes must fail closed with PermissionError.
        with self.assertRaises(PermissionError):
            subscribe.invoke(
                domains=["tax"],
                webhook_url="https://example.com/hook",
            )
        self.assertEqual(len(captured), 0)

        # With explicit per-call approval, it executes and strips tenant_org_id.
        res = subscribe.invoke(
            {
                "domains": ["tax"],
                "webhook_url": "https://example.com/hook",
                "tenant_org_id": "must-be-stripped",
                "approve_mutation": True,
            }
        )
        self.assertEqual(res["subscription_id"], "01950000-0000-7000-8000-000000000301")
        self.assertEqual(len(captured), 1)
        self.assertEqual(captured[0][1], "/v1/law/watch/subscriptions")
        self.assertNotIn("tenant_org_id", captured[0][2] or {})

        # RegulatoryAndTemplateComponent also enforces the approval gate.
        reg_comp = integration_haystack.RegulatoryAndTemplateComponent(toolset)
        with self.assertRaises(PermissionError):
            reg_comp.run(
                subscribe_request={
                    "domains": ["tax"],
                    "webhook_url": "https://example.com/hook",
                },
                approve_mutation=False,
            )

    def test_mcp_toolset_config_and_auto_upgrade(self) -> None:
        manifest = json.loads(MCP_TOOLS_JSON.read_text(encoding="utf-8"))
        canonical_18 = [tool["name"] for tool in manifest["tools"]]

        cfg = integration_haystack.build_haystack_mcp_toolset_config(
            api_key="dos_sk_haystack_test",
            include_paid=True,
        )
        self.assertEqual(cfg["transport"], "streamable-http")
        self.assertEqual(cfg["server_info_type"], "StreamableHttpServerInfo")
        self.assertEqual(cfg["server_info"]["url"], "https://api.dos.ai/mcp/law")
        self.assertEqual(
            cfg["server_info"]["headers"]["MCP-Protocol-Version"], "2025-03-26"
        )
        self.assertEqual(
            cfg["server_info"]["headers"]["Authorization"],
            "Bearer dos_sk_haystack_test",
        )
        self.assertEqual(cfg["tool_names"], canonical_18)
        self.assertEqual(cfg["approval_required_tools"], ["subscribe_changes"])

        # Reject insecure non-loopback HTTP endpoint.
        with self.assertRaises(ValueError):
            integration_haystack.build_haystack_mcp_toolset_config(
                endpoint="http://api.dos.ai/mcp/law"
            )

        # Zero-dep fallback descriptor.
        fallback = integration_haystack.build_haystack_mcp_toolset(
            api_key="dos_sk_haystack_test", prefer_haystack_mcp=False
        )
        self.assertIsInstance(fallback, integration_haystack.HaystackMcpToolset)
        self.assertEqual(list(fallback.tool_names), canonical_18)

        # Auto-upgrade to haystack_integrations.tools.mcp.MCPToolset when installed.
        hi_mod = types.ModuleType("haystack_integrations")
        hi_tools_mod = types.ModuleType("haystack_integrations.tools")
        hi_mcp_mod = types.ModuleType("haystack_integrations.tools.mcp")

        class _FakeStreamableHttpServerInfo:
            def __init__(self, *, url: str, headers: dict[str, str], timeout: int) -> None:
                self.url = url
                self.headers = headers
                self.timeout = timeout

        class _FakeMCPToolset:
            def __init__(
                self, *, server_info: _FakeStreamableHttpServerInfo, tool_names: list[str]
            ) -> None:
                self.server_info = server_info
                self.tool_names = tool_names

        hi_mcp_mod.StreamableHttpServerInfo = _FakeStreamableHttpServerInfo  # type: ignore[attr-defined]
        hi_mcp_mod.MCPToolset = _FakeMCPToolset  # type: ignore[attr-defined]

        with _fake_framework_modules(
            package_names=("haystack_integrations.tools.mcp",),
            modules={
                "haystack_integrations": hi_mod,
                "haystack_integrations.tools": hi_tools_mod,
                "haystack_integrations.tools.mcp": hi_mcp_mod,
            },
        ):
            upgraded = integration_haystack.build_haystack_mcp_toolset(
                api_key="dos_sk_haystack_test", prefer_haystack_mcp=True
            )
            self.assertIsInstance(upgraded, _FakeMCPToolset)
            self.assertEqual(upgraded.server_info.url, "https://api.dos.ai/mcp/law")
            self.assertEqual(
                upgraded.server_info.headers["MCP-Protocol-Version"], "2025-03-26"
            )
            self.assertEqual(upgraded.tool_names, canonical_18)

    def test_auto_upgrades_to_haystack_tools_and_documents(self) -> None:
        haystack_mod = types.ModuleType("haystack")
        haystack_tools_mod = types.ModuleType("haystack.tools")
        haystack_dc_mod = types.ModuleType("haystack.dataclasses")

        class _FakeHaystackTool:
            def __init__(
                self,
                *,
                name: str,
                description: str,
                parameters: dict[str, Any],
                function: Any,
            ) -> None:
                self.name = name
                self.description = description
                self.parameters = parameters
                self.function = function

            def invoke(self, **kwargs: Any) -> Any:
                return self.function(**kwargs)

        class _FakeDocument:
            def __init__(
                self,
                *,
                id: str,
                content: str,
                meta: dict[str, Any],
                score: float | None = None,
            ) -> None:
                self.id = id
                self.content = content
                self.meta = meta
                self.score = score

        haystack_tools_mod.Tool = _FakeHaystackTool  # type: ignore[attr-defined]
        haystack_dc_mod.Document = _FakeDocument  # type: ignore[attr-defined]
        haystack_mod.tools = haystack_tools_mod  # type: ignore[attr-defined]
        haystack_mod.dataclasses = haystack_dc_mod  # type: ignore[attr-defined]

        server = integration_haystack._start_offline_mock_server()
        try:
            port = server.server_address[1]
            client = DosLawClient(
                api_key=integration_haystack.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            with _fake_framework_modules(
                package_names=("haystack", "haystack.tools"),
                modules={
                    "haystack": haystack_mod,
                    "haystack.tools": haystack_tools_mod,
                    "haystack.dataclasses": haystack_dc_mod,
                },
            ):
                toolset = integration_haystack.build_haystack_law_toolset(
                    client, include_paid=True, prefer_haystack=True
                )
                self.assertEqual(toolset.backend, "haystack.tools.Tool")
                self.assertEqual(len(toolset), 18)
                self.assertTrue(all(isinstance(t, _FakeHaystackTool) for t in toolset))

                result = integration_haystack.run_haystack_legal_pipeline(
                    client, mode="offline", include_paid=True, prefer_haystack=True
                )
                self.assertEqual(result["backend"], "haystack.tools.Tool")
                self.assertFalse(result["abstained"])
                self.assertEqual(result["citation_verdict"], "supported")
                self.assertTrue(result["regulatory_impact"]["human_review_required"])
        finally:
            server.shutdown()
            server.server_close()

    def test_haystack_components_metadata_and_offline_pipeline(self) -> None:
        self.assertTrue(
            getattr(integration_haystack.DosLawRetrieverComponent, "__haystack_component__", False)
        )
        self.assertTrue(
            getattr(
                integration_haystack.CitationVerificationGateComponent,
                "__haystack_component__",
                False,
            )
        )
        self.assertTrue(
            getattr(
                integration_haystack.RegulatoryAndTemplateComponent,
                "__haystack_component__",
                False,
            )
        )

        res = integration_haystack.run_offline_demo(include_paid=False)
        self.assertEqual(res["mode"], "offline")
        self.assertEqual(len(res["tool_names"]), 13)
        self.assertEqual(res["mcp_endpoint"], "https://api.dos.ai/mcp/law")
        self.assertEqual(res["mcp_protocol_version"], "2025-03-26")
        self.assertFalse(res["abstained"])
        self.assertEqual(res["confidence"], "high")
        self.assertEqual(
            res["top_citation"], "123/2020/NĐ-CP (vn/nd/2020/123-nd-cp/art-11)"
        )
        self.assertEqual(res["effectiveness_status"], "effective")
        self.assertEqual(res["citation_verdict"], "supported")
        self.assertEqual(res["vbhn_separated_count"], 1)
        self.assertTrue(res["paid_tool_blocked"])
        self.assertTrue(res["precedent_source_url"].startswith("https://anle.toaan.gov.vn/"))
        self.assertEqual(res["template_ref"]["source_kind"], "curated")
        self.assertEqual(
            res["template_ref"]["template_id"], "curated:hop-dong-dich-vu-tu-van"
        )

    def test_abstains_fail_closed_on_insufficient_evidence(self) -> None:
        server = integration_haystack._start_offline_mock_server(
            confidence="insufficient_evidence"
        )
        try:
            port = server.server_address[1]
            client = DosLawClient(
                api_key=integration_haystack.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            toolset = integration_haystack.build_haystack_law_toolset(
                client, include_paid=False, prefer_haystack=False
            )
            search_tool = toolset.by_name()["search_laws"]
            payload = search_tool.invoke(query="quy định không tồn tại")
            self.assertTrue(payload["abstain"])
            self.assertEqual(payload["reason"], "insufficient_evidence")

            res = integration_haystack.run_haystack_legal_pipeline(
                client, mode="offline", include_paid=False
            )
            self.assertTrue(res["abstained"])
            self.assertEqual(res["confidence"], "insufficient_evidence")
            self.assertIsNone(res["top_citation"])
            self.assertIsNone(res["citation_verdict"])
            self.assertIn("insufficient_evidence", res["answer"])
        finally:
            server.shutdown()
            server.server_close()

    def test_citation_verification_gate_fails_closed(self) -> None:
        for bad_verdict in ("not_found", "expired", "contradicted", "partially_supported"):
            server = integration_haystack._start_offline_mock_server(verdict=bad_verdict)
            try:
                port = server.server_address[1]
                client = DosLawClient(
                    api_key=integration_haystack.OFFLINE_DEMO_API_KEY,
                    base_url=f"http://127.0.0.1:{port}",
                    max_retries=0,
                )
                with self.assertRaises(RuntimeError) as ctx:
                    integration_haystack.run_haystack_legal_pipeline(
                        client, mode="offline", include_paid=False
                    )
                self.assertIn(bad_verdict, str(ctx.exception))
            finally:
                server.shutdown()
                server.server_close()

        partial = integration_haystack.validate_citation_verdict(
            {
                "verdict": "partially_supported",
                "citation_exists": True,
                "effective_on_date": True,
            },
            cited_doc_number="123/2020/NĐ-CP",
            allow_partial=True,
        )
        self.assertEqual(partial["verdict"], "partially_supported")

    def test_vendor_invoice_risk_gate_hold_and_refuse(self) -> None:
        for blocking_verdict in ("HOLD", "REFUSE"):
            res = integration_haystack.run_offline_demo(
                include_paid=True,
                vendor_tax_code="0101243150",
                invoice_date="2025-12-15",
                vendor_risk_verdict=blocking_verdict,
            )
            self.assertTrue(res["abstained"])
            self.assertIsNotNone(res["risk_gate"])
            self.assertTrue(res["risk_gate"]["blocked"])
            self.assertEqual(res["risk_gate"]["decision"], blocking_verdict)
            self.assertTrue(res["risk_gate"]["human_review_required"])
            self.assertIn(blocking_verdict, res["answer"])

        # ALLOW lets the grounded pipeline proceed normally.
        allowed = integration_haystack.run_offline_demo(
            include_paid=True,
            vendor_tax_code="0101243150",
            invoice_date="2025-12-15",
            vendor_risk_verdict="ALLOW",
        )
        self.assertFalse(allowed["abstained"])
        self.assertFalse(allowed["risk_gate"]["blocked"])
        self.assertEqual(allowed["risk_gate"]["decision"], "ALLOW")

        # Direct unit tests for fail-closed missing / unrecognized / ceased payloads.
        self.assertTrue(integration_haystack.evaluate_vendor_risk_gate(None)["blocked"])
        self.assertTrue(integration_haystack.evaluate_vendor_risk_gate({})["blocked"])
        self.assertEqual(
            integration_haystack.evaluate_vendor_risk_gate(
                {"overall_status": "ceased"}
            )["decision"],
            "REFUSE",
        )
        self.assertEqual(
            integration_haystack.evaluate_vendor_risk_gate(
                {"overall_status": "suspended"}
            )["decision"],
            "HOLD",
        )

    def test_vbhn_non_operative_separation(self) -> None:
        operative, vbhn = integration_haystack.partition_operative_and_vbhn_evidence(
            [
                {
                    "node_uri": "vn/nd/2020/123-nd-cp/art-11",
                    "doc_number": "123/2020/NĐ-CP",
                },
                {
                    "node_uri": "vn/vbhn/2025/05-vbhn-btc/art-11",
                    "doc_number": "05/VBHN-BTC",
                },
            ]
        )
        self.assertEqual(len(operative), 1)
        self.assertEqual(len(vbhn), 1)
        self.assertFalse(operative[0]["non_operative_consolidated"])
        self.assertTrue(vbhn[0]["non_operative_consolidated"])

        # CitationVerificationGateComponent fails closed if fed a VBHN document directly.
        client = DosLawClient("dos_sk_haystack_test")
        toolset = integration_haystack.build_haystack_law_toolset(
            client, include_paid=False, prefer_haystack=False
        )
        gate = integration_haystack.CitationVerificationGateComponent(toolset)
        vbhn_doc = integration_haystack.HaystackLegalDocument(
            id="vn/vbhn/2025/05-vbhn-btc/art-11",
            content="VBHN text",
            meta={
                "node_uri": "vn/vbhn/2025/05-vbhn-btc/art-11",
                "doc_number": "05/VBHN-BTC",
                "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=177001",
            },
        )
        with self.assertRaises(RuntimeError):
            gate.run(documents=[vbhn_doc], as_of_date="2025-12-31")

    def test_official_host_precedent_and_curated_template_guards(self) -> None:
        # Valid official legal URLs
        self.assertIsNotNone(
            integration_haystack.validate_official_legal_url(
                "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
                kind="statute",
            )
        )
        self.assertIsNotNone(
            integration_haystack.validate_official_legal_url(
                "https://quochoi.vn/vanban/Pages/default.aspx",
                kind="statute",
            )
        )
        self.assertIsNotNone(
            integration_haystack.validate_official_legal_url(
                "https://thuvien.moj.gov.vn/doc/123",
                kind="template",
            )
        )
        self.assertEqual(
            integration_haystack.validate_precedent_reference(
                "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND010109"
            ),
            "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND010109",
        )

        # Invalid / spoofed hosts rejected fail-closed
        for bad_url in (
            "http://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=1",
            "https://unofficial.example.com/law/123",
            "https://vbpl.vn.evil.example/doc",
            "https://user:pass@vbpl.vn/doc",
            "https://vbpl.vn:8443/doc",
        ):
            self.assertIsNone(
                integration_haystack.validate_official_legal_url(bad_url, kind="statute")
            )

        # Precedents MUST be strictly on https://anle.toaan.gov.vn/
        for bad_prec_url in (
            "https://vbpl.vn/an-le-09",
            "https://anle.toaan.gov.vn.evil.example/an-le-09",
            "http://anle.toaan.gov.vn/an-le-09",
            None,
        ):
            with self.assertRaises(ValueError):
                integration_haystack.validate_precedent_reference(bad_prec_url)

        # Curated & official template reference validation
        curated = integration_haystack.validate_template_reference(
            "curated:hop-dong-dich-vu-tu-van"
        )
        self.assertEqual(curated["source_kind"], "curated")

        official_tmpl = integration_haystack.validate_template_reference(
            "proc:tax-01-gtgt",
            download_url="https://thuedientu.gdt.gov.vn/forms/01-gtgt.docx",
        )
        self.assertEqual(official_tmpl["source_kind"], "official_gov")

        with self.assertRaises(ValueError):
            integration_haystack.validate_template_reference("curated:INVALID_UPPER")
        with self.assertRaises(ValueError):
            integration_haystack.validate_template_reference(
                "proc:tax-01-gtgt",
                download_url="https://unofficial.example.com/01-gtgt.docx",
            )

    def test_cli_offline_env_flags_and_missing_key_clean_exit(self) -> None:
        script = str(EXAMPLES_PYTHON_DIR / "integration_haystack.py")

        proc_flag = subprocess.run(
            [
                sys.executable,
                "-W",
                "error",
                script,
                "--offline",
                "--include-paid",
                "--query",
                "hóa đơn điện tử",
                "--as-of-date",
                "2026-01-01",
            ],
            env=_subprocess_env(),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc_flag.returncode, 0, proc_flag.stderr)
        self.assertIn("Mode: offline", proc_flag.stdout)
        self.assertIn("MCP Endpoint: https://api.dos.ai/mcp/law", proc_flag.stdout)
        self.assertIn("Haystack Tools (18):", proc_flag.stdout)
        self.assertIn("Citation verdict: supported", proc_flag.stdout)

        proc_env = subprocess.run(
            [sys.executable, "-W", "error", script],
            env=_subprocess_env(("DOS_OFFLINE", "1")),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc_env.returncode, 0, proc_env.stderr)
        self.assertIn("Mode: offline", proc_env.stdout)
        self.assertIn("Haystack Tools (13):", proc_env.stdout)

        proc_nokey = subprocess.run(
            [sys.executable, "-W", "error", script],
            env=_subprocess_env(),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc_nokey.returncode, 1)
        self.assertIn("DOS_API_KEY", proc_nokey.stderr)
        self.assertIn("https://api.dos.ai/v1/law", proc_nokey.stderr)
        self.assertNotIn("Traceback", proc_nokey.stderr)

    def test_static_hygiene_no_retired_domain_or_real_secrets(self) -> None:
        source_path = EXAMPLES_PYTHON_DIR / "integration_haystack.py"
        source = source_path.read_text(encoding="utf-8")
        ast.parse(source)
        # Ensure zero retired host references and zero live-looking API keys.
        self.assertNotIn("law.dos." + "ai", source)
        self.assertIsNone(re.search(r"dos_sk_(?:live|prod)_[A-Za-z0-9]{16,}", source))


if __name__ == "__main__":
    unittest.main()
