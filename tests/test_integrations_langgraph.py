"""Unit tests for the LangGraph 22-tool stateful Vietnamese Legal Agent starter."""

from __future__ import annotations

import ast
import asyncio
import contextlib
import importlib.util
import inspect
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import types
from typing import Any, Iterator, Mapping
import unittest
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
import integration_langgraph  # noqa: E402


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


class LangGraphIntegrationTests(unittest.TestCase):
    def test_tool_counts_and_names_match_canonical_mcp_manifest(self) -> None:
        manifest = json.loads(MCP_TOOLS_JSON.read_text(encoding="utf-8"))
        manifest_names = [t["name"] for t in manifest["tools"]]
        self.assertEqual(len(manifest_names), 22)

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            del method, url, headers, body, timeout
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=b'{"ok": true}',
            )

        client = DosLawClient("dos_sk_langgraph_test", transport=transport)

        # Free-tier read-only tools (17 canonical Free tools in dos_law & mcp/tools.json)
        free_tools, free_backend = integration_langgraph.build_langgraph_law_tools(
            client, include_paid=False, prefer_langchain_core=False
        )
        self.assertIn("LangGraphLawTool", free_backend)
        self.assertEqual(len(free_tools), 17)
        free_names = [t.name for t in free_tools]
        self.assertEqual(
            free_names,
            [d["name"] for d in get_law_tool_definitions(include_paid=False)],
        )
        for new_free_name in (
            "search_hs_codes",
            "get_hs_tariff",
            "search_procedures",
            "get_procedure",
        ):
            self.assertIn(new_free_name, free_names)
        for paid_name in (
            "check_obligations",
            "assess_regulatory_impact",
            "check_business_risk",
            "check_invoice_vendor_risk",
            "subscribe_changes",
        ):
            self.assertNotIn(paid_name, free_names)

        # Read-only tools with Paid enabled (21 tools; excludes write tool subscribe_changes)
        ro_tools, _ = integration_langgraph.build_langgraph_law_tools(
            client,
            include_paid=True,
            read_only_only=True,
            prefer_langchain_core=False,
        )
        self.assertEqual(len(ro_tools), 21)
        self.assertNotIn("subscribe_changes", [t.name for t in ro_tools])

        # Full 22 canonical MCP tools
        full_tools, _ = integration_langgraph.build_langgraph_law_tools(
            client, include_paid=True, prefer_langchain_core=False
        )
        self.assertEqual(len(full_tools), 22)
        self.assertEqual(set(t.name for t in full_tools), set(manifest_names))

        # Verify tenant_org_id is never exposed in subscribe_changes schema or signature
        subscribe = next(t for t in full_tools if t.name == "subscribe_changes")
        self.assertNotIn("tenant_org_id", subscribe.args_schema["properties"])
        sig = inspect.signature(subscribe.func)
        self.assertNotIn("tenant_org_id", sig.parameters)

    def test_mcp_config_builder_shape_and_validation(self) -> None:
        orig_env = os.environ.pop("DOS_API_KEY", None)
        try:
            cfg = integration_langgraph.build_langgraph_mcp_config()
            self.assertIn("dos_law", cfg)
            server_cfg = cfg["dos_law"]
            self.assertEqual(server_cfg["transport"], "streamable_http")
            self.assertEqual(server_cfg["url"], "https://api.dos.ai/mcp/law")
            self.assertEqual(
                server_cfg["headers"]["MCP-Protocol-Version"], "2025-03-26"
            )
            self.assertEqual(
                server_cfg["headers"]["Authorization"], "Bearer ${DOS_API_KEY}"
            )

            custom = integration_langgraph.build_langgraph_mcp_config(
                api_key="dos_sk_custom_placeholder",
                server_name="vn_legal",
            )
            self.assertEqual(
                custom["vn_legal"]["headers"]["Authorization"],
                "Bearer dos_sk_custom_placeholder",
            )

            # Reject insecure non-loopback HTTP and credentialed URLs
            with self.assertRaises(ValueError):
                integration_langgraph.build_langgraph_mcp_config(
                    endpoint="http://api.dos.ai/mcp/law"
                )
            with self.assertRaises(ValueError):
                integration_langgraph.build_langgraph_mcp_config(
                    endpoint="https://user:pass@api.dos.ai/mcp/law"
                )

            # Allow loopback HTTP only when explicitly opted in
            loopback = integration_langgraph.build_langgraph_mcp_config(
                endpoint="http://127.0.0.1:8787/mcp/law",
                allow_loopback_http=True,
            )
            self.assertEqual(
                loopback["dos_law"]["url"], "http://127.0.0.1:8787/mcp/law"
            )
        finally:
            if orig_env is not None:
                os.environ["DOS_API_KEY"] = orig_env

    def test_upgrades_to_langchain_structured_tool_and_langgraph_state_graph(
        self,
    ) -> None:
        lc_core_mod = types.ModuleType("langchain_core")
        lc_tools_mod = types.ModuleType("langchain_core.tools")

        class _FakeStructuredTool:
            def __init__(
                self,
                *,
                func: Any,
                name: str,
                description: str,
                args_schema: Any,
            ) -> None:
                self.func = func
                self.name = name
                self.description = description
                self.args_schema = args_schema

            @classmethod
            def from_function(
                cls,
                *,
                func: Any,
                name: str,
                description: str,
                args_schema: Any = None,
            ) -> "_FakeStructuredTool":
                return cls(
                    func=func,
                    name=name,
                    description=description,
                    args_schema=args_schema,
                )

            def invoke(self, tool_input: Mapping[str, Any]) -> Any:
                return self.func(**dict(tool_input))

        lc_tools_mod.StructuredTool = _FakeStructuredTool  # type: ignore[attr-defined]
        lc_core_mod.tools = lc_tools_mod  # type: ignore[attr-defined]

        lg_mod = types.ModuleType("langgraph")
        lg_graph_mod = types.ModuleType("langgraph.graph")
        lg_graph_mod.START = "__start__"  # type: ignore[attr-defined]
        lg_graph_mod.END = "__end__"  # type: ignore[attr-defined]
        lg_graph_mod.StateGraph = integration_langgraph.LocalStateGraph  # type: ignore[attr-defined]
        lg_mod.graph = lg_graph_mod  # type: ignore[attr-defined]

        server = integration_langgraph._start_offline_mock_server()
        try:
            port = server.server_address[1]
            client = DosLawClient(
                api_key=integration_langgraph.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            with _fake_framework_modules(
                package_names=("langchain_core", "langgraph"),
                modules={
                    "langchain_core": lc_core_mod,
                    "langchain_core.tools": lc_tools_mod,
                    "langgraph": lg_mod,
                    "langgraph.graph": lg_graph_mod,
                },
            ):
                res = integration_langgraph.run_langgraph_legal_workflow(
                    client, mode="offline", include_paid=True
                )
                self.assertEqual(res["graph_backend"], "langgraph.graph.StateGraph")
                self.assertEqual(
                    res["tool_backend"], "langchain_core.tools.StructuredTool"
                )
                self.assertEqual(len(res["tool_names"]), 22)
                self.assertEqual(res["citation_verdict"], "supported")
                self.assertFalse(res["abstained"])
        finally:
            server.shutdown()
            server.server_close()

    def test_abstains_on_insufficient_evidence_and_non_effective_status(self) -> None:
        server = integration_langgraph._start_offline_mock_server(
            confidence="insufficient_evidence"
        )
        try:
            port = server.server_address[1]
            client = DosLawClient(
                api_key=integration_langgraph.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            tools, _ = integration_langgraph.build_langgraph_law_tools(
                client, include_paid=False, prefer_langchain_core=False
            )
            search_tool = next(t for t in tools if t.name == "search_laws")
            payload = search_tool.invoke({"query": "quy định không tồn tại"})
            self.assertTrue(payload["abstain"])
            self.assertEqual(payload["reason"], "insufficient_evidence")
            async_payload = asyncio.run(
                search_tool.ainvoke({"query": "quy định không tồn tại"})
            )
            self.assertTrue(async_payload["abstain"])

            wf = integration_langgraph.run_langgraph_legal_workflow(
                client, mode="offline", include_paid=False
            )
            self.assertTrue(wf["abstained"])
            self.assertEqual(wf["abstention_reason"], "insufficient_evidence")
            self.assertEqual(wf["confidence"], "insufficient_evidence")
            self.assertIsNone(wf["top_citation"])
            self.assertIsNone(wf["citation_verdict"])
            self.assertEqual(
                wf["trace"],
                ["research_laws", "vbhn_and_risk_guard", "verify_citations"],
            )
            self.assertIn("insufficient_evidence", wf["final_answer"])
        finally:
            server.shutdown()
            server.server_close()

        for bad_status in ("expired", "not_yet_effective"):
            bad_server = integration_langgraph._start_offline_mock_server(
                effectiveness_status=bad_status
            )
            try:
                port = bad_server.server_address[1]
                client = DosLawClient(
                    api_key=integration_langgraph.OFFLINE_DEMO_API_KEY,
                    base_url=f"http://127.0.0.1:{port}",
                    max_retries=0,
                )
                wf = integration_langgraph.run_langgraph_legal_workflow(
                    client, mode="offline", include_paid=False
                )
                self.assertTrue(wf["abstained"])
                self.assertEqual(wf["effectiveness_status"], bad_status)
                self.assertIsNone(wf["citation_verdict"])
                self.assertIn(f"effectiveness_status={bad_status}", wf["final_answer"])
            finally:
                bad_server.shutdown()
                bad_server.server_close()

        amended_server = integration_langgraph._start_offline_mock_server(
            effectiveness_status="amended"
        )
        try:
            port = amended_server.server_address[1]
            client = DosLawClient(
                api_key=integration_langgraph.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            wf = integration_langgraph.run_langgraph_legal_workflow(
                client, mode="offline", include_paid=False
            )
            self.assertFalse(wf["abstained"])
            self.assertEqual(wf["effectiveness_status"], "amended")
            self.assertEqual(wf["citation_verdict"], "supported")
        finally:
            amended_server.shutdown()
            amended_server.server_close()

    def test_vbhn_non_operative_reference_separation_and_vbhn_only_abstention(
        self,
    ) -> None:
        # Mixed VBHN + operative Decree: VBHN separated, operative Decree cited
        mixed_server = integration_langgraph._start_offline_mock_server(
            include_vbhn=True, vbhn_only=False
        )
        try:
            port = mixed_server.server_address[1]
            client = DosLawClient(
                api_key=integration_langgraph.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            wf = integration_langgraph.run_langgraph_legal_workflow(
                client, mode="offline", include_paid=False
            )
            self.assertFalse(wf["abstained"])
            self.assertEqual(
                wf["top_citation"], "123/2020/NĐ-CP (vn/nd/2020/123-nd-cp/art-11)"
            )
            self.assertEqual(len(wf["consolidated_vbhn_references"]), 1)
            vbhn = wf["consolidated_vbhn_references"][0]
            self.assertEqual(vbhn["doc_number"], "01/VBHN-BTC")
            self.assertTrue(vbhn["reference_only"])
            self.assertFalse(vbhn["operative_legal_authority"])
            self.assertTrue(any("VBHN" in w for w in wf["warnings"]))
        finally:
            mixed_server.shutdown()
            mixed_server.server_close()

        # VBHN-only evidence: must abstain fail-closed
        vbhn_only_server = integration_langgraph._start_offline_mock_server(
            include_vbhn=True, vbhn_only=True
        )
        try:
            port = vbhn_only_server.server_address[1]
            client = DosLawClient(
                api_key=integration_langgraph.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            wf = integration_langgraph.run_langgraph_legal_workflow(
                client, mode="offline", include_paid=False
            )
            self.assertTrue(wf["abstained"])
            self.assertEqual(
                wf["abstention_reason"], "only_vbhn_non_operative_references"
            )
            self.assertIsNone(wf["top_citation"])
            self.assertEqual(len(wf["consolidated_vbhn_references"]), 1)
        finally:
            vbhn_only_server.shutdown()
            vbhn_only_server.server_close()

    def test_invoice_and_vendor_risk_gate_hold_refuse_and_allow(self) -> None:
        # Canonical InvoiceTemporalVerdict & BusinessRiskOverallStatus mapping
        self.assertEqual(
            integration_langgraph.evaluate_vendor_risk_gate(
                {
                    "temporal_verdict": "no_notice_recorded_verify_directly",
                    "triggering_notices": [],
                    "business_risk_summary": {
                        "overall_status": "no_adverse_record",
                        "confirmed_signals": [],
                    },
                }
            ),
            "ALLOW",
        )
        self.assertEqual(
            integration_langgraph.evaluate_vendor_risk_gate(
                {"overall_status": "no_adverse_record", "confirmed_signals": []}
            ),
            "ALLOW",
        )
        for refuse_payload in (
            {"temporal_verdict": "issued_during_adverse_notice_window"},
            {"temporal_verdict": "seller_not_found"},
            {"overall_status": "tax_status_abnormal"},
            {"overall_status": "adverse_bulletin_recorded"},
            {"overall_status": "not_found"},
            # Conflicting signals: max severity (REFUSE > HOLD > ALLOW) must win
            {
                "temporal_verdict": "issued_before_notice",
                "business_risk_summary": {"overall_status": "tax_status_abnormal"},
            },
            {
                "temporal_verdict": "no_notice_recorded_verify_directly",
                "triggering_notices": [{"notice_type": "tax_abandoned_address"}],
            },
            {
                "overall_status": "no_adverse_record",
                "confirmed_signals": [{"signal_id": "sig-1"}],
            },
        ):
            self.assertEqual(
                integration_langgraph.evaluate_vendor_risk_gate(refuse_payload),
                "REFUSE",
                f"Expected REFUSE for {refuse_payload!r}",
            )

        for hold_payload in (
            {},  # empty payload fails closed
            None,
            {"temporal_verdict": "issued_before_notice"},
            {"temporal_verdict": "seller_status_abnormal_date_unknown"},
            {"temporal_verdict": "seller_status_unverified"},
            {"temporal_verdict": "verification_required_unapproved_rule"},
            {"overall_status": "status_unverified"},
            {"temporal_verdict": "unknown_future_verdict"},
            {"overall_status": "unknown_future_status"},
            {"error": {"code": "UPSTREAM_UNAVAILABLE"}},
        ):
            self.assertEqual(
                integration_langgraph.evaluate_vendor_risk_gate(hold_payload),  # type: ignore[arg-type]
                "HOLD",
                f"Expected fail-closed HOLD for {hold_payload!r}",
            )

        for action, expected_reason in (
            ("HOLD", "risk_gate_hold"),
            ("REFUSE", "risk_gate_refuse"),
        ):
            server = integration_langgraph._start_offline_mock_server(
                vendor_risk_action=action  # type: ignore[arg-type]
            )
            try:
                port = server.server_address[1]
                client = DosLawClient(
                    api_key=integration_langgraph.OFFLINE_DEMO_API_KEY,
                    base_url=f"http://127.0.0.1:{port}",
                    max_retries=0,
                )
                # Invoice vendor risk path (with invoice_date)
                wf = integration_langgraph.run_langgraph_legal_workflow(
                    client,
                    mode="offline",
                    include_paid=True,
                    tax_code="0101234567",
                    invoice_date="2025-12-15",
                )
                self.assertEqual(wf["risk_gate_action"], action)
                self.assertTrue(wf["abstained"])
                self.assertEqual(wf["abstention_reason"], expected_reason)
                self.assertIsNone(wf["citation_verdict"])
                self.assertEqual(
                    wf["trace"],
                    ["research_laws", "vbhn_and_risk_guard", "verify_citations"],
                )

                # Business risk lookup path (without invoice_date -> POST /risk/lookup)
                wf_biz = integration_langgraph.run_langgraph_legal_workflow(
                    client,
                    mode="offline",
                    include_paid=True,
                    tax_code="0101234567",
                )
                self.assertEqual(wf_biz["risk_gate_action"], action)
                self.assertTrue(wf_biz["abstained"])
                self.assertEqual(wf_biz["abstention_reason"], expected_reason)
            finally:
                server.shutdown()
                server.server_close()

        # ALLOW lets the workflow proceed through precedents/templates & citation verification
        allow_server = integration_langgraph._start_offline_mock_server(
            vendor_risk_action="ALLOW"
        )
        try:
            port = allow_server.server_address[1]
            client = DosLawClient(
                api_key=integration_langgraph.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            wf = integration_langgraph.run_langgraph_legal_workflow(
                client,
                mode="offline",
                include_paid=True,
                tax_code="0101234567",
                invoice_date="2025-12-15",
            )
            self.assertEqual(wf["risk_gate_action"], "ALLOW")
            self.assertFalse(wf["abstained"])
            self.assertEqual(wf["citation_verdict"], "supported")
            self.assertEqual(
                wf["trace"],
                [
                    "research_laws",
                    "vbhn_and_risk_guard",
                    "precedents_and_templates",
                    "verify_citations",
                ],
            )
        finally:
            allow_server.shutdown()
            allow_server.server_close()

    def test_official_host_and_curated_template_guards(self) -> None:
        # Precedent host validation
        valid_prec = integration_langgraph.validate_precedent_record(
            {
                "slug": "an-le-so-01-2016-al",
                "source_url": "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND01",
            }
        )
        self.assertIsNotNone(valid_prec)

        for bad_url in (
            "http://anle.toaan.gov.vn/doc",
            "https://anle.toaan.gov.vn.evil.com/doc",
            "https://evil.com/anle.toaan.gov.vn",
            "https://user:pass@anle.toaan.gov.vn/doc",
            "https://anle.toaan.gov.vn:8443/doc",
            "https://anle.toaan.gov.vn/doc with space",
            None,
        ):
            self.assertIsNone(
                integration_langgraph.validate_precedent_record(
                    {"slug": "an-le-so-01-2016-al", "source_url": bad_url}
                )
            )

        # Official template host validation (.gov.vn / vbpl.vn / quochoi.vn)
        for good_tmpl in (
            {
                "id": "proc:1.000123-mau-01",
                "download_url": "https://dichvucong.gov.vn/p/home/mau-01.docx",
            },
            {
                "id": "app:01950000-0000-7000-8000-000000000123",
                "source_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=1",
            },
            {
                "id": "proc:1.000123-mau-02",
                "source_url": "https://quochoi.vn/documents/mau-02.pdf",
            },
            {
                "id": "curated:hop-dong-lao-dong",
                "docx_download_path": "/v1/law/templates/curated:hop-dong-lao-dong/docx",
            },
        ):
            self.assertIsNotNone(
                integration_langgraph.validate_template_record(good_tmpl)
            )

        for bad_tmpl in (
            {
                "id": "proc:1.000123-mau-01",
                "download_url": "https://evil.com/mau-01.docx",
            },
            {
                "id": "proc:1.000123-mau-01",
                "download_url": "http://dichvucong.gov.vn/mau-01.docx",
            },
            {
                "id": "curated:hop-dong-lao-dong",
                "docx_download_path": "/v1/law/templates/curated:other-slug/docx",
            },
            {
                "id": "curated:hop-dong-lao-dong",
                "docx_download_path": "https://evil.com/hop-dong.docx",
            },
            {
                "id": "curated:hop-dong-lao-dong",
                "docx_download_path": "/v1/law/templates/curated:hop-dong-lao-dong/docx",
                "download_url": "https://evil.com/spoofed.docx",
            },
        ):
            self.assertIsNone(integration_langgraph.validate_template_record(bad_tmpl))

        # End-to-end workflow drops spoofed precedent & template URLs with warnings
        spoofed_server = integration_langgraph._start_offline_mock_server(
            precedent_url="https://anle.toaan.gov.vn.evil.com/fake",
            template_download_url="https://evil.example/fake.docx",
            curated_docx_path="/v1/law/templates/curated:wrong-slug/docx",
        )
        try:
            port = spoofed_server.server_address[1]
            client = DosLawClient(
                api_key=integration_langgraph.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            wf = integration_langgraph.run_langgraph_legal_workflow(
                client, mode="offline", include_paid=False
            )
            self.assertEqual(wf["precedents"], [])
            self.assertEqual(wf["templates"], [])
            self.assertTrue(
                any("anle.toaan.gov.vn" in w for w in wf["warnings"])
            )
            self.assertTrue(
                any("curated:<slug>" in w for w in wf["warnings"])
            )
        finally:
            spoofed_server.shutdown()
            spoofed_server.server_close()

    def test_hs_tariff_procedure_dvcqg_guards_drift_and_disclaimer(self) -> None:
        # Direct HS & DVCQG TTHC record validators
        self.assertIsNotNone(
            integration_langgraph.validate_hs_tariff_record(
                {
                    "code": "09012110",
                    "source_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160900",
                }
            )
        )
        for bad_hs in (
            {"code": "ABC123", "source_url": "https://vbpl.vn/doc"},
            {"code": "09012110", "source_url": "http://vbpl.vn/doc"},
            {"code": "09012110", "source_url": "https://user:pass@vbpl.vn/doc"},
        ):
            self.assertIsNone(integration_langgraph.validate_hs_tariff_record(bad_hs))

        self.assertIsNotNone(
            integration_langgraph.validate_procedure_record(
                {
                    "procedure_code": "2.002043.H26",
                    "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
                }
            )
        )
        for bad_proc in (
            {
                "procedure_code": "../bad",
                "source_url": "https://dichvucong.gov.vn/p/home/dvc.html",
            },
            {
                "procedure_code": "2.002043.H26",
                "source_url": "https://dichvucong.gov.vn.evil.example/p/home/dvc.html",
            },
            {
                "procedure_code": "2.002043.H26",
                "source_url": "http://dichvucong.gov.vn/p/home/dvc.html",
            },
            {
                "procedure_code": "2.002043.H26",
                "source_url": "https://vbpl.vn/p/home/dvc.html",
            },
        ):
            self.assertIsNone(integration_langgraph.validate_procedure_record(bad_proc))

        # Happy path + TTHC legal-basis drift alert + disclaimer
        drift_server = integration_langgraph._start_offline_mock_server(
            procedure_has_drift_alert=True
        )
        try:
            port = drift_server.server_address[1]
            client = DosLawClient(
                api_key=integration_langgraph.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            wf = integration_langgraph.run_langgraph_legal_workflow(
                client,
                mode="offline",
                include_paid=False,
                hs_query=integration_langgraph.DEFAULT_HS_QUERY,
                procedure_query=integration_langgraph.DEFAULT_PROCEDURE_QUERY,
            )
            self.assertEqual(len(wf["hs_tariffs"]), 1)
            self.assertEqual(wf["hs_tariffs"][0]["code"], "09012110")
            self.assertEqual(len(wf["procedures"]), 1)
            self.assertTrue(
                wf["procedures"][0]["source_url"].startswith("https://dichvucong.gov.vn/")
            )
            self.assertTrue(any("drift alert" in w for w in wf["warnings"]))
            self.assertEqual(
                wf["disclaimer"],
                integration_langgraph.NON_PROFESSIONAL_ADVICE_DISCLAIMER,
            )
        finally:
            drift_server.shutdown()
            drift_server.server_close()

        # Spoofed HS & DVCQG URLs dropped fail-closed with warnings
        spoofed_hs_proc = integration_langgraph._start_offline_mock_server(
            hs_source_url="http://evil.example/hs",
            procedure_source_url="https://dichvucong.gov.vn.evil.example/fake",
        )
        try:
            port = spoofed_hs_proc.server_address[1]
            client = DosLawClient(
                api_key=integration_langgraph.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            wf = integration_langgraph.run_langgraph_legal_workflow(
                client,
                mode="offline",
                include_paid=False,
                hs_query=integration_langgraph.DEFAULT_HS_QUERY,
                procedure_query=integration_langgraph.DEFAULT_PROCEDURE_QUERY,
            )
            self.assertEqual(wf["hs_tariffs"], [])
            self.assertEqual(wf["procedures"], [])
            self.assertTrue(any("dichvucong.gov.vn" in w for w in wf["warnings"]))
            self.assertTrue(any("HS tariff" in w for w in wf["warnings"]))
        finally:
            spoofed_hs_proc.shutdown()
            spoofed_hs_proc.server_close()

    def test_subscribe_changes_requires_explicit_human_approval(self) -> None:
        captured_paths: list[str] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            del method, headers, body, timeout
            captured_paths.append(urllib.parse.urlparse(url).path)
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "subscription_id": "01950000-0000-7000-8000-000000000777",
                        "domains": ["tax"],
                        "doc_uris": [],
                        "entity_profile_id": None,
                        "webhook_url_host": None,
                        "signing_secret_once": None,
                        "created_at": "2026-01-01T00:00:00Z",
                    }
                ).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_langgraph_test", transport=transport)

        # Tool-level: blocked by default
        blocked_tools, _ = integration_langgraph.build_langgraph_law_tools(
            client,
            include_paid=True,
            approve_subscribe_changes=False,
            prefer_langchain_core=False,
        )
        sub_blocked = next(t for t in blocked_tools if t.name == "subscribe_changes")
        with self.assertRaises(PermissionError):
            sub_blocked.invoke({"domains": ["tax"], "delivery_mode": "in_app_only"})
        with self.assertRaises(PermissionError):
            sub_blocked.func(domains=["tax"], delivery_mode="in_app_only")
        self.assertEqual(captured_paths, [])

        # Tool-level: allowed when explicitly approved
        approved_tools, _ = integration_langgraph.build_langgraph_law_tools(
            client,
            include_paid=True,
            approve_subscribe_changes=True,
            prefer_langchain_core=False,
        )
        sub_ok = next(t for t in approved_tools if t.name == "subscribe_changes")
        res = sub_ok.invoke({"domains": ["tax"], "delivery_mode": "in_app_only"})
        self.assertEqual(res["subscription_id"], "01950000-0000-7000-8000-000000000777")
        self.assertEqual(captured_paths, ["/v1/law/watch/subscriptions"])

        # Workflow-level: subscribe_approved=False blocks without calling API
        server = integration_langgraph._start_offline_mock_server()
        try:
            port = server.server_address[1]
            wf_client = DosLawClient(
                api_key=integration_langgraph.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            wf_blocked = integration_langgraph.run_langgraph_legal_workflow(
                wf_client,
                mode="offline",
                include_paid=True,
                subscribe_request={"domains": ["tax"], "delivery_mode": "in_app_only"},
                subscribe_approved=False,
            )
            self.assertTrue(wf_blocked["subscription_blocked"])
            self.assertIsNone(wf_blocked["subscription_result"])

            wf_allowed = integration_langgraph.run_langgraph_legal_workflow(
                wf_client,
                mode="offline",
                include_paid=True,
                subscribe_request={"domains": ["tax"], "delivery_mode": "in_app_only"},
                subscribe_approved=True,
            )
            self.assertFalse(wf_allowed["subscription_blocked"])
            self.assertIsNotNone(wf_allowed["subscription_result"])
            self.assertEqual(
                wf_allowed["subscription_result"]["subscription_id"],
                "01950000-0000-7000-8000-000000000777",
            )
        finally:
            server.shutdown()
            server.server_close()

        # Workflow-level: even when subscribe_approved=True, subscribe_changes MUST NOT fire on REFUSE/abstain
        refuse_server = integration_langgraph._start_offline_mock_server(
            vendor_risk_action="REFUSE"
        )
        try:
            port = refuse_server.server_address[1]
            refuse_client = DosLawClient(
                api_key=integration_langgraph.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            wf_refused = integration_langgraph.run_langgraph_legal_workflow(
                refuse_client,
                mode="offline",
                include_paid=True,
                tax_code="0101234567",
                invoice_date="2025-12-15",
                subscribe_request={"domains": ["tax"], "delivery_mode": "in_app_only"},
                subscribe_approved=True,
            )
            self.assertTrue(wf_refused["abstained"])
            self.assertTrue(wf_refused["subscription_blocked"])
            self.assertIsNone(wf_refused["subscription_result"])
        finally:
            refuse_server.shutdown()
            refuse_server.server_close()

    def test_workflow_metadata_never_leaks_env_api_key_and_invoke_drops_none(
        self,
    ) -> None:
        captured_bodies: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            del method, url, headers, timeout
            if body:
                captured_bodies.append(json.loads(body.decode("utf-8")))
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=b'{"confidence":"high","evidence":[],"warnings":[]}',
            )

        client = DosLawClient("dos_sk_langgraph_test", transport=transport)
        orig_env = os.environ.get("DOS_API_KEY")
        os.environ["DOS_API_KEY"] = "dos_sk_should_not_leak_in_metadata"
        try:
            _, metadata = integration_langgraph.build_langgraph_workflow(
                client, include_paid=False, prefer_langgraph=False, prefer_langchain_core=False
            )
            self.assertEqual(
                metadata["mcp_config"]["dos_law"]["headers"]["Authorization"],
                "Bearer ${DOS_API_KEY}",
            )
        finally:
            if orig_env is None:
                os.environ.pop("DOS_API_KEY", None)
            else:
                os.environ["DOS_API_KEY"] = orig_env

        tools, _ = integration_langgraph.build_langgraph_law_tools(
            client, include_paid=False, prefer_langchain_core=False
        )
        search_tool = next(t for t in tools if t.name == "search_laws")
        search_tool.invoke({"query": "hóa đơn", "limit": None, "domains": None})
        self.assertEqual(captured_bodies[-1], {"query": "hóa đơn"})

    def test_verify_citations_node_fails_closed(self) -> None:
        for bad_verdict in (
            "not_found",
            "expired",
            "contradicted",
            "partially_supported",
        ):
            server = integration_langgraph._start_offline_mock_server(
                verdict=bad_verdict
            )
            try:
                port = server.server_address[1]
                client = DosLawClient(
                    api_key=integration_langgraph.OFFLINE_DEMO_API_KEY,
                    base_url=f"http://127.0.0.1:{port}",
                    max_retries=0,
                )
                with self.assertRaises(RuntimeError) as ctx:
                    integration_langgraph.run_langgraph_legal_workflow(
                        client, mode="offline", include_paid=False
                    )
                self.assertIn(bad_verdict, str(ctx.exception))
            finally:
                server.shutdown()
                server.server_close()

        # validate_citation_verdict contract
        partial = integration_langgraph.validate_citation_verdict(
            {
                "verdict": "partially_supported",
                "citation_exists": True,
                "effective_on_date": True,
            },
            cited_doc_number="123/2020/NĐ-CP",
            allow_partial=True,
        )
        self.assertEqual(partial["verdict"], "partially_supported")
        undated = integration_langgraph.validate_citation_verdict(
            {"verdict": "supported", "citation_exists": True, "effective_on_date": None},
            cited_doc_number="123/2020/NĐ-CP",
        )
        self.assertEqual(undated["verdict"], "supported")
        for bad_payload in (
            "invalid",
            {"verdict": "supported", "citation_exists": False, "effective_on_date": True},
            {"verdict": "supported", "citation_exists": True, "effective_on_date": False},
        ):
            with self.assertRaises(RuntimeError):
                integration_langgraph.validate_citation_verdict(
                    bad_payload,  # type: ignore[arg-type]
                    cited_doc_number="123/2020/NĐ-CP",
                )

    def test_cli_offline_env_and_missing_key_clean_exit(self) -> None:
        script = EXAMPLES_PYTHON_DIR / "integration_langgraph.py"

        proc_free = subprocess.run(
            [sys.executable, "-W", "error", str(script), "--offline"],
            env=_subprocess_env(),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc_free.returncode, 0, proc_free.stderr)
        self.assertIn("Mode: offline", proc_free.stdout)
        self.assertIn("LangGraph Tools (17):", proc_free.stdout)
        self.assertIn("Citation verdict: supported", proc_free.stdout)
        self.assertIn("Paid tools blocked in Free mode: True", proc_free.stdout)
        self.assertIn("Disclaimer:", proc_free.stdout)

        proc_paid = subprocess.run(
            [
                sys.executable,
                "-W",
                "error",
                str(script),
                "--offline",
                "--include-paid",
                "--tax-code",
                "0101234567",
                "--invoice-date",
                "2025-12-15",
            ],
            env=_subprocess_env(),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc_paid.returncode, 0, proc_paid.stderr)
        self.assertIn("LangGraph Tools (22):", proc_paid.stdout)
        self.assertIn("Risk gate: ALLOW", proc_paid.stdout)
        self.assertIn("Paid tools blocked in Free mode: False", proc_paid.stdout)

        proc_env = subprocess.run(
            [sys.executable, "-W", "error", str(script)],
            env=_subprocess_env(("DOS_OFFLINE", "1")),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc_env.returncode, 0, proc_env.stderr)
        self.assertIn("Mode: offline", proc_env.stdout)

        proc_nokey = subprocess.run(
            [sys.executable, "-W", "error", str(script)],
            env=_subprocess_env(),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc_nokey.returncode, 1)
        self.assertIn("DOS_API_KEY", proc_nokey.stderr)
        self.assertIn("https://api.dos.ai/v1/law", proc_nokey.stderr)
        self.assertNotIn("Traceback", proc_nokey.stderr)

    def test_zero_third_party_imports_and_hygiene_guards(self) -> None:
        source_path = EXAMPLES_PYTHON_DIR / "integration_langgraph.py"
        source = source_path.read_text(encoding="utf-8")

        # No retired host or real-looking API keys
        retired_host = "law" + ".dos.ai"
        self.assertNotIn(retired_host, source)
        self.assertIsNone(re.search(r"dos_sk_[a-zA-Z0-9]{20,}", source))

        # Top-level imports must be Python stdlib + dos_law only
        tree = ast.parse(source)
        stdlib_names = sys.stdlib_module_names
        for node in tree.body:
            if isinstance(node, ast.Import):
                for alias in node.names:
                    top = alias.name.split(".")[0]
                    self.assertTrue(
                        top in stdlib_names or top == "dos_law",
                        f"Unexpected top-level import: {top}",
                    )
            elif isinstance(node, ast.ImportFrom) and node.module:
                top = node.module.split(".")[0]
                self.assertTrue(
                    top in stdlib_names or top == "dos_law",
                    f"Unexpected top-level from-import: {top}",
                )


if __name__ == "__main__":
    unittest.main()
