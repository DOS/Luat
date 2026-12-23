"""Unit tests for Microsoft AutoGen v0.4+ 22-tool multi-agent integration template."""

from __future__ import annotations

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
    AsyncDosLawClient,
    HttpResponse,
    get_law_tool_definitions,
)
import integration_autogen  # noqa: E402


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


class AutoGenIntegrationTests(unittest.IsolatedAsyncioTestCase):
    async def test_canonical_22_tools_and_filters_match_mcp_tools_json(self) -> None:
        mcp_spec = json.loads(MCP_TOOLS_JSON.read_text(encoding="utf-8"))
        canonical_names = [t["name"] for t in mcp_spec["tools"]]
        self.assertEqual(len(canonical_names), 22)

        async def transport(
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
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        client = AsyncDosLawClient("dos_sk_autogen_test", transport=transport)

        # Free mode: exact canonical Free count from dos_law (17 Free tools)
        free_tools, backend = integration_autogen.build_autogen_law_tools(
            client, include_paid=False, prefer_autogen=False
        )
        expected_free = [
            d["name"] for d in get_law_tool_definitions(include_paid=False)
        ]
        self.assertIn("AutoGenLawTool", backend)
        self.assertEqual(len(free_tools), 17)
        self.assertEqual([t.name for t in free_tools], expected_free)
        for new_free_name in (
            "search_hs_codes",
            "get_hs_tariff",
            "search_procedures",
            "get_procedure",
        ):
            self.assertIn(new_free_name, [t.name for t in free_tools])
        for paid_name in (
            "check_obligations",
            "assess_regulatory_impact",
            "subscribe_changes",
            "check_business_risk",
            "check_invoice_vendor_risk",
        ):
            self.assertNotIn(paid_name, [t.name for t in free_tools])

        # Read-only mode: 21 tools (excludes mutating subscribe_changes)
        ro_tools, _ = integration_autogen.build_autogen_law_tools(
            client, include_paid=True, read_only_only=True, prefer_autogen=False
        )
        self.assertEqual(len(ro_tools), 21)
        self.assertNotIn("subscribe_changes", [t.name for t in ro_tools])

        # Full mode: all 22 canonical MCP tools matching mcp/tools.json exactly
        toolkit = integration_autogen.build_autogen_law_toolkit(
            client, include_paid=True, prefer_autogen=False
        )
        self.assertEqual(len(toolkit), 22)
        self.assertEqual([t.name for t in toolkit], canonical_names)

        # Role tool union covers all 22 canonical MCP tools
        role_union = (
            set(integration_autogen.RESEARCHER_TOOLS)
            | set(integration_autogen.CITATION_VERIFIER_TOOLS)
            | set(integration_autogen.RISK_AND_TEMPLATE_AUDITOR_TOOLS)
        )
        self.assertEqual(role_union, set(canonical_names))
        self.assertEqual(
            len(toolkit.for_role(integration_autogen.RESEARCHER_TOOLS)),
            len(integration_autogen.RESEARCHER_TOOLS),
        )

    async def test_subscribe_changes_explicit_approval_gate_and_tenant_strip(self) -> None:
        captured: list[tuple[str, str, dict[str, Any] | None]] = []

        async def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            del headers, timeout
            parsed_url = urllib.parse.urlparse(url)
            parsed_body = json.loads(body.decode("utf-8")) if body else None
            captured.append((method, parsed_url.path, parsed_body))
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "subscription_id": "01950000-0000-7000-8000-000000000555",
                        "domains": ["tax"],
                        "doc_uris": [],
                        "entity_profile_id": None,
                        "webhook_url_host": None,
                        "signing_secret_once": None,
                        "created_at": "2026-01-01T00:00:00Z",
                    }
                ).encode("utf-8"),
            )

        client = AsyncDosLawClient("dos_sk_autogen_test", transport=transport)

        # Default: subscribe_changes blocked without approval
        default_kit = integration_autogen.build_autogen_law_toolkit(
            client, include_paid=True, prefer_autogen=False
        )
        sub_default = default_kit.by_name()["subscribe_changes"]
        self.assertNotIn(
            "tenant_org_id", sub_default.parameters_json_schema["properties"]
        )
        self.assertNotIn("tenant_org_id", inspect.signature(sub_default.func).parameters)
        with self.assertRaises(PermissionError):
            await sub_default.run(domains=["tax"], delivery_mode="in_app_only")
        with self.assertRaises(PermissionError):
            await sub_default.func(domains=["tax"], delivery_mode="in_app_only")
        self.assertEqual(len(captured), 0)

        # Async callback returning False denies mutation
        async def _deny_cb(name: str, args: Mapping[str, Any]) -> bool:
            del name, args
            return False

        denied_kit = integration_autogen.build_autogen_law_toolkit(
            client,
            include_paid=True,
            prefer_autogen=False,
            approval_callback=_deny_cb,
        )
        with self.assertRaises(PermissionError):
            await denied_kit.by_name()["subscribe_changes"].run(
                domains=["tax"], delivery_mode="in_app_only"
            )
        self.assertEqual(len(captured), 0)

        # Async callback returning True allows mutation and never forwards tenant_org_id
        approvals: list[tuple[str, dict[str, Any]]] = []

        async def _approve_cb(name: str, args: Mapping[str, Any]) -> bool:
            approvals.append((name, dict(args)))
            return True

        approved_kit = integration_autogen.build_autogen_law_toolkit(
            client,
            include_paid=True,
            prefer_autogen=False,
            approval_callback=_approve_cb,
        )
        raw = await approved_kit.by_name()["subscribe_changes"].run(
            {
                "domains": ["tax"],
                "delivery_mode": "in_app_only",
                "tenant_org_id": "must-not-be-forwarded",
            }
        )
        parsed = json.loads(raw)
        self.assertEqual(parsed["subscription_id"], "01950000-0000-7000-8000-000000000555")
        self.assertEqual(len(approvals), 1)
        self.assertEqual(approvals[0][0], "subscribe_changes")
        self.assertEqual(len(captured), 1)
        self.assertEqual(captured[0][1], "/v1/law/watch/subscriptions")
        self.assertNotIn("tenant_org_id", captured[0][2] or {})

        # assess_regulatory_impact rejects tenant_org_id through AutoGenLawTool.run()
        impact_tool = approved_kit.by_name()["assess_regulatory_impact"]
        with self.assertRaises(ValueError):
            await impact_tool.run(
                {
                    "doc_uri": "vn/nd/2020/123-nd-cp",
                    "date_a": "2025-01-01",
                    "date_b": "2025-12-31",
                    "entity_profile": {"entity_type": "sme"},
                    "tenant_org_id": "must-be-rejected",
                }
            )

    async def test_team_run_does_not_mutate_subscribe_changes_when_approved(self) -> None:
        subscription_posts = 0
        callback_invocations = 0

        server = integration_autogen._start_offline_mock_server()
        try:
            port = server.server_address[1]

            async with AsyncDosLawClient(
                api_key=integration_autogen.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as base_client:
                orig_request = base_client._request

                async def _spy_request(
                    method: str, path: str, *args: Any, **kwargs: Any
                ) -> Any:
                    nonlocal subscription_posts
                    if method == "POST" and path == "/watch/subscriptions":
                        subscription_posts += 1
                    return await orig_request(method, path, *args, **kwargs)

                base_client._request = _spy_request  # type: ignore[method-assign]

                res_allowed = await integration_autogen.run_autogen_legal_team(
                    base_client,
                    mode="offline",
                    include_paid=True,
                    allow_subscribe_changes=True,
                    prefer_autogen=False,
                )
                self.assertEqual(res_allowed.termination_signal, "APPROVE")
                self.assertFalse(res_allowed.subscribe_approval_blocked)
                self.assertEqual(subscription_posts, 0)

                def _cb(tool_name: str, args: Mapping[str, Any]) -> bool:
                    nonlocal callback_invocations
                    del tool_name, args
                    callback_invocations += 1
                    return True

                res_cb = await integration_autogen.run_autogen_legal_team(
                    base_client,
                    mode="offline",
                    include_paid=True,
                    approval_callback=_cb,
                    prefer_autogen=False,
                )
                self.assertEqual(res_cb.termination_signal, "APPROVE")
                self.assertFalse(res_cb.subscribe_approval_blocked)
                self.assertEqual(subscription_posts, 0)
                self.assertEqual(callback_invocations, 0)
        finally:
            server.shutdown()
            server.server_close()

    async def test_mcp_workbench_config_and_autogen_upgrades(self) -> None:
        cfg = integration_autogen.build_autogen_mcp_workbench_config(
            prefer_autogen_ext=False
        )
        self.assertEqual(cfg["endpoint"], "https://api.dos.ai/mcp/law")
        self.assertEqual(cfg["protocol_version"], "2025-03-26")
        self.assertEqual(cfg["transport"], "streamable-http")
        self.assertEqual(cfg["server_params"]["type"], "StreamableHttpServerParams")
        self.assertEqual(
            cfg["server_params"]["headers"]["MCP-Protocol-Version"], "2025-03-26"
        )
        self.assertEqual(
            cfg["server_params"]["headers"]["Authorization"], "Bearer ${DOS_API_KEY}"
        )
        self.assertIsNone(cfg["params_object"])

        for bad_mcp_url in (
            "http://evil.example.com/mcp/law",
            "https://",
            "https://user:pass@api.dos.ai/mcp/law",
        ):
            with self.assertRaises(ValueError):
                integration_autogen.build_autogen_mcp_workbench_config(
                    mcp_url=bad_mcp_url,
                    prefer_autogen_ext=False,
                )

        # Fake autogen_core.tools.FunctionTool & autogen_ext.tools.mcp.StreamableHttpServerParams
        autogen_core_mod = types.ModuleType("autogen_core")
        autogen_core_tools_mod = types.ModuleType("autogen_core.tools")
        autogen_ext_mod = types.ModuleType("autogen_ext")
        autogen_ext_tools_mod = types.ModuleType("autogen_ext.tools")
        autogen_ext_mcp_mod = types.ModuleType("autogen_ext.tools.mcp")

        class _FakeFunctionTool:
            def __init__(self, func: Any, *, description: str, name: str) -> None:
                self._func = func
                self.description = description
                self.name = name

        class _FakeStreamableHttpServerParams:
            def __init__(self, **kwargs: Any) -> None:
                self.kwargs = kwargs

        autogen_core_tools_mod.FunctionTool = _FakeFunctionTool  # type: ignore[attr-defined]
        autogen_core_mod.tools = autogen_core_tools_mod  # type: ignore[attr-defined]
        autogen_ext_mcp_mod.StreamableHttpServerParams = _FakeStreamableHttpServerParams  # type: ignore[attr-defined]
        autogen_ext_tools_mod.mcp = autogen_ext_mcp_mod  # type: ignore[attr-defined]
        autogen_ext_mod.tools = autogen_ext_tools_mod  # type: ignore[attr-defined]

        server = integration_autogen._start_offline_mock_server()
        try:
            port = server.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_autogen.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                with _fake_framework_modules(
                    package_names=("autogen_core", "autogen_ext"),
                    modules={
                        "autogen_core": autogen_core_mod,
                        "autogen_core.tools": autogen_core_tools_mod,
                        "autogen_ext": autogen_ext_mod,
                        "autogen_ext.tools": autogen_ext_tools_mod,
                        "autogen_ext.tools.mcp": autogen_ext_mcp_mod,
                    },
                ):
                    # Without an API key, params_object stays None (never sends literal ${DOS_API_KEY})
                    kit_no_key = integration_autogen.build_autogen_law_toolkit(
                        client, include_paid=True, prefer_autogen=True
                    )
                    self.assertIsNone(kit_no_key.mcp_workbench_config["params_object"])

                    kit = integration_autogen.build_autogen_law_toolkit(
                        client,
                        include_paid=True,
                        prefer_autogen=True,
                        mcp_api_key=integration_autogen.OFFLINE_DEMO_API_KEY,
                    )
                    self.assertEqual(kit.backend, "autogen_core.tools.FunctionTool")
                    self.assertTrue(
                        all(isinstance(t, _FakeFunctionTool) for t in kit.tools)
                    )
                    self.assertEqual(
                        kit.mcp_workbench_config["backend"],
                        "autogen_ext.tools.mcp.McpWorkbench",
                    )
                    self.assertIsInstance(
                        kit.mcp_workbench_config["params_object"],
                        _FakeStreamableHttpServerParams,
                    )

                    team_res = await integration_autogen.run_autogen_legal_team(
                        client,
                        mode="offline",
                        include_paid=True,
                        tax_code=integration_autogen.DEFAULT_TAX_CODE,
                        prefer_autogen=True,
                    )
                    self.assertEqual(team_res.backend, "autogen_core.tools.FunctionTool")
                    self.assertEqual(team_res.termination_signal, "APPROVE")
                    self.assertEqual(len(team_res.tool_names), 22)
                    self.assertIsNotNone(team_res.risk_summary)
        finally:
            server.shutdown()
            server.server_close()

    async def test_multi_agent_happy_path_vbhn_separation_and_provenance(self) -> None:
        result = await integration_autogen.run_offline_demo(include_paid=False)
        self.assertEqual(result.mode, "offline")
        self.assertEqual(result.termination_signal, "APPROVE")
        self.assertFalse(result.abstained)
        self.assertEqual(result.confidence, "high")
        self.assertTrue(result.paid_tool_blocked)
        self.assertEqual(len(result.tool_names), 17)
        self.assertEqual(len(result.citations), 1)
        self.assertEqual(result.citations[0].doc_number, "123/2020/NĐ-CP")
        self.assertEqual(result.citations[0].citation_verdict, "supported")
        self.assertEqual(len(result.vbhn_references), 1)
        self.assertEqual(result.vbhn_references[0]["doc_number"], "01/VBHN-BTC")
        self.assertEqual(len(result.precedent_references), 1)
        self.assertTrue(
            result.precedent_references[0]["source_url"].startswith(
                "https://anle.toaan.gov.vn/"
            )
        )
        self.assertEqual(len(result.template_references), 1)
        self.assertEqual(
            result.template_references[0]["id"], "curated:hop-dong-lao-dong"
        )
        self.assertEqual(len(result.hs_tariff_references), 1)
        self.assertEqual(result.hs_tariff_references[0]["code"], "09012110")
        self.assertEqual(len(result.procedure_references), 1)
        self.assertTrue(
            result.procedure_references[0]["source_url"].startswith(
                "https://dichvucong.gov.vn/"
            )
        )
        self.assertEqual(
            result.disclaimer,
            integration_autogen.NON_PROFESSIONAL_ADVICE_DISCLAIMER,
        )
        self.assertEqual(
            [m.sender for m in result.handoff_transcript],
            ["ResearcherAgent", "CitationVerifierAgent", "RiskAndTemplateAuditorAgent"],
        )
        serialized = result.to_dict()
        self.assertEqual(serialized["termination_signal"], "APPROVE")
        self.assertEqual(len(serialized["hs_tariff_references"]), 1)
        self.assertEqual(len(serialized["procedure_references"]), 1)

    async def test_fail_closed_hold_on_insufficient_evidence_vbhn_only_and_expired(self) -> None:
        # 1. insufficient_evidence -> HOLD
        server = integration_autogen._start_offline_mock_server(
            confidence="insufficient_evidence"
        )
        try:
            port = server.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_autogen.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                res = await integration_autogen.run_autogen_legal_team(
                    client, mode="offline", include_paid=False
                )
                self.assertEqual(res.termination_signal, "HOLD")
                self.assertTrue(res.abstained)
                self.assertEqual(res.citations, ())
                self.assertEqual(len(res.handoff_transcript), 1)
        finally:
            server.shutdown()
            server.server_close()

        # 2. VBHN-only evidence -> HOLD (never cite VBHN as operative law)
        vbhn_server = integration_autogen._start_offline_mock_server(
            include_vbhn_item=True, vbhn_only=True
        )
        try:
            port = vbhn_server.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_autogen.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                res = await integration_autogen.run_autogen_legal_team(
                    client, mode="offline", include_paid=False
                )
                self.assertEqual(res.termination_signal, "HOLD")
                self.assertTrue(res.abstained)
                self.assertEqual(res.citations, ())
                self.assertEqual(len(res.vbhn_references), 1)
        finally:
            vbhn_server.shutdown()
            vbhn_server.server_close()

        # 3. expired / not_yet_effective -> HOLD; amended -> APPROVE
        for bad_status in ("expired", "not_yet_effective"):
            eff_server = integration_autogen._start_offline_mock_server(
                effectiveness_status=bad_status
            )
            try:
                port = eff_server.server_address[1]
                async with AsyncDosLawClient(
                    api_key=integration_autogen.OFFLINE_DEMO_API_KEY,
                    base_url=f"http://127.0.0.1:{port}",
                    max_retries=0,
                ) as client:
                    res = await integration_autogen.run_autogen_legal_team(
                        client, mode="offline", include_paid=False
                    )
                    self.assertEqual(res.termination_signal, "HOLD")
                    self.assertTrue(res.abstained)
                    self.assertEqual(res.citations, ())
            finally:
                eff_server.shutdown()
                eff_server.server_close()

        amended_server = integration_autogen._start_offline_mock_server(
            effectiveness_status="amended"
        )
        try:
            port = amended_server.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_autogen.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                res = await integration_autogen.run_autogen_legal_team(
                    client, mode="offline", include_paid=False
                )
                self.assertEqual(res.termination_signal, "APPROVE")
                self.assertEqual(res.citations[0].effectiveness_status, "amended")
        finally:
            amended_server.shutdown()
            amended_server.server_close()

    async def test_fail_closed_refuse_on_bad_verdict_and_untrusted_hosts(self) -> None:
        # Bad citation verdicts -> REFUSE
        for bad_verdict in ("not_found", "expired", "contradicted", "partially_supported"):
            server = integration_autogen._start_offline_mock_server(verdict=bad_verdict)
            try:
                port = server.server_address[1]
                async with AsyncDosLawClient(
                    api_key=integration_autogen.OFFLINE_DEMO_API_KEY,
                    base_url=f"http://127.0.0.1:{port}",
                    max_retries=0,
                ) as client:
                    res = await integration_autogen.run_autogen_legal_team(
                        client, mode="offline", include_paid=False
                    )
                    self.assertEqual(res.termination_signal, "REFUSE")
                    self.assertTrue(res.abstained)
                    self.assertEqual(res.citations, ())
            finally:
                server.shutdown()
                server.server_close()

        # Untrusted official_url host -> REFUSE
        bad_official = integration_autogen._start_offline_mock_server(
            official_url="https://thuvienphapluat.example.com/123"
        )
        try:
            port = bad_official.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_autogen.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                res = await integration_autogen.run_autogen_legal_team(
                    client, mode="offline", include_paid=False
                )
                self.assertEqual(res.termination_signal, "REFUSE")
                self.assertTrue(res.abstained)
                self.assertEqual(res.citations, ())
        finally:
            bad_official.shutdown()
            bad_official.server_close()

        # Untrusted precedent host (not anle.toaan.gov.vn) -> REFUSE
        bad_prec = integration_autogen._start_offline_mock_server(
            precedent_source_url="https://evil.gov.vn.attacker.com/anle/01"
        )
        try:
            port = bad_prec.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_autogen.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                res = await integration_autogen.run_autogen_legal_team(
                    client, mode="offline", include_paid=False
                )
                self.assertEqual(res.termination_signal, "REFUSE")
                self.assertTrue(res.abstained)
        finally:
            bad_prec.shutdown()
            bad_prec.server_close()

        # Untrusted template download URL -> REFUSE
        bad_tpl = integration_autogen._start_offline_mock_server(
            template_id="proc:1.000123-mau-01",
            template_download_url="https://untrusted.example.com/mau-01.docx",
            template_docx_path=None,
        )
        try:
            port = bad_tpl.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_autogen.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                res = await integration_autogen.run_autogen_legal_team(
                    client, mode="offline", include_paid=False
                )
                self.assertEqual(res.termination_signal, "REFUSE")
                self.assertTrue(res.abstained)
        finally:
            bad_tpl.shutdown()
            bad_tpl.server_close()

        # Untrusted DVCQG procedure host -> REFUSE
        bad_proc = integration_autogen._start_offline_mock_server(
            procedure_source_url="https://dichvucong.gov.vn.evil.example/tthc/2.002043.H26"
        )
        try:
            port = bad_proc.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_autogen.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                res = await integration_autogen.run_autogen_legal_team(
                    client,
                    mode="offline",
                    include_paid=False,
                    procedure_query=integration_autogen.DEFAULT_PROCEDURE_QUERY,
                )
                self.assertEqual(res.termination_signal, "REFUSE")
                self.assertTrue(res.abstained)
        finally:
            bad_proc.shutdown()
            bad_proc.server_close()

        # Unsafe HS tariff source URL -> REFUSE
        bad_hs = integration_autogen._start_offline_mock_server(
            hs_source_url="http://evil.example/hs"
        )
        try:
            port = bad_hs.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_autogen.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                res = await integration_autogen.run_autogen_legal_team(
                    client,
                    mode="offline",
                    include_paid=False,
                    hs_query=integration_autogen.DEFAULT_HS_QUERY,
                )
                self.assertEqual(res.termination_signal, "REFUSE")
                self.assertTrue(res.abstained)
        finally:
            bad_hs.shutdown()
            bad_hs.server_close()

        # Custom query without hs_query/procedure_query makes zero /hs-codes or /procedures calls
        clean_server = integration_autogen._start_offline_mock_server()
        try:
            port = clean_server.server_address[1]
            seen_paths: list[str] = []
            async with AsyncDosLawClient(
                api_key=integration_autogen.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                orig_req = client._request

                async def _track_req(method: str, path: str, *a: Any, **kw: Any) -> Any:
                    seen_paths.append(path)
                    return await orig_req(method, path, *a, **kw)

                client._request = _track_req  # type: ignore[method-assign]
                res = await integration_autogen.run_autogen_legal_team(
                    client,
                    mode="offline",
                    include_paid=False,
                    query="hóa đơn điện tử",
                )
                self.assertEqual(res.termination_signal, "APPROVE")
                self.assertEqual(res.hs_tariff_references, ())
                self.assertEqual(res.procedure_references, ())
                self.assertFalse(any(p.startswith("/hs-codes") for p in seen_paths))
                self.assertFalse(any(p.startswith("/procedures") for p in seen_paths))
        finally:
            clean_server.shutdown()
            clean_server.server_close()

    def test_host_template_and_safety_guard_helpers(self) -> None:
        # Official hosts accepted
        for ok_url in (
            "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
            "https://quochoi.vn/van-ban/luat-01",
            "https://chinhphu.gov.vn/portal/doc",
            "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND01",
        ):
            self.assertEqual(
                integration_autogen.validate_official_legal_url(ok_url), ok_url
            )

        # Non-official / non-HTTPS hosts rejected
        for bad_url in (
            "http://vbpl.vn/doc",
            "https://vbpl.vn.evil.com/doc",
            "https://example.com/doc",
            "https://user:pass@vbpl.vn/doc",
            None,
        ):
            with self.assertRaises(ValueError):
                integration_autogen.validate_official_legal_url(bad_url)

        # Precedent host strictly anle.toaan.gov.vn
        self.assertTrue(
            integration_autogen.validate_precedent_source_url(
                "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND01"
            ).startswith("https://anle.toaan.gov.vn/")
        )
        with self.assertRaises(ValueError):
            integration_autogen.validate_precedent_source_url("https://vbpl.vn/anle")

        # Templates: curated:<slug> & proc: with official .gov.vn
        curated = integration_autogen.validate_template_reference(
            "curated:hop-dong-lao-dong",
            docx_download_path="/v1/law/templates/curated:hop-dong-lao-dong/docx",
        )
        self.assertEqual(curated["origin"], "curated_contract")

        proc = integration_autogen.validate_template_reference(
            "proc:1.000123-mau-01",
            download_url="https://dichvucong.gov.vn/files/mau-01.docx",
        )
        self.assertEqual(proc["origin"], "official_government_form")

        with self.assertRaises(ValueError):
            integration_autogen.validate_template_reference(
                "curated:hop-dong-lao-dong",
                docx_download_path="/v1/law/templates/curated:other/docx",
            )
        with self.assertRaises(ValueError):
            integration_autogen.validate_template_reference(
                "curated:../etc/passwd",
            )

        # HS & DVCQG TTHC provenance validators
        valid_hs = integration_autogen.validate_hs_tariff_record(
            {
                "code": "09012110",
                "source_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160900",
            }
        )
        self.assertEqual(valid_hs["code"], "09012110")
        with self.assertRaises(ValueError):
            integration_autogen.validate_hs_tariff_record({"code": "INVALID"})
        with self.assertRaises(ValueError):
            integration_autogen.validate_hs_tariff_record(
                {"code": "09012110", "source_url": "http://vbpl.vn/doc"}
            )

        valid_proc = integration_autogen.validate_procedure_record(
            {
                "procedure_code": "2.002043.H26",
                "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html",
            }
        )
        self.assertEqual(valid_proc["procedure_code"], "2.002043.H26")
        with self.assertRaises(ValueError):
            integration_autogen.validate_procedure_source_url(
                "https://dichvucong.gov.vn.evil.example/dvc"
            )
        with self.assertRaises(ValueError):
            integration_autogen.validate_procedure_record(
                {
                    "procedure_code": "../bad",
                    "source_url": "https://dichvucong.gov.vn/p/home/dvc.html",
                }
            )

        # assert_team_result_safe blocks VBHN inside APPROVE
        bad_vbhn_citation = integration_autogen.VerifiedLegalCitation(
            doc_number="01/VBHN-BTC",
            node_uri="vn/vbhn/2025/01-vbhn-btc/art-11",
            version_id=None,
            effectiveness_status="effective",
            citation_verdict="supported",
            official_url="https://vbpl.vn/doc",
            excerpt="VBHN text",
        )
        bad_result = integration_autogen.AutoGenTeamResult(
            mode="offline",
            backend="test",
            mcp_workbench_backend="test",
            as_of_date="2025-12-31",
            termination_signal="APPROVE",
            abstained=False,
            confidence="high",
            answer="bad",
            citations=(bad_vbhn_citation,),
            vbhn_references=(),
            precedent_references=(),
            template_references=(),
            risk_summary=None,
            warnings=(),
            handoff_transcript=(),
            paid_tool_blocked=True,
            subscribe_approval_blocked=False,
            tool_names=(),
        )
        with self.assertRaises(RuntimeError):
            integration_autogen.assert_team_result_safe(bad_result)

    def test_cli_offline_paid_env_and_missing_key_plus_hygiene(self) -> None:
        script = EXAMPLES_PYTHON_DIR / "integration_autogen.py"

        # Hygiene checks: zero retired law.dos.ai and zero real dos_sk_ keys
        source = script.read_text(encoding="utf-8")
        self.assertNotIn("law.dos.ai", source)
        self.assertIsNone(re.search(r"dos_sk_(?!offline_demo\b)[A-Za-z0-9]{16,}", source))

        proc_offline = subprocess.run(
            [
                sys.executable,
                "-W",
                "error",
                str(script),
                "--offline",
                "--include-paid",
                "--tax-code",
                "0100109106",
                "--as-of-date",
                "2026-01-01",
            ],
            env=_subprocess_env(),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc_offline.returncode, 0, proc_offline.stderr)
        self.assertIn("Mode: offline", proc_offline.stdout)
        self.assertIn("AutoGen Tools (22):", proc_offline.stdout)
        self.assertIn("Termination: APPROVE", proc_offline.stdout)
        self.assertIn("Subscribe approval blocked: True", proc_offline.stdout)
        self.assertIn("Disclaimer:", proc_offline.stdout)

        proc_env = subprocess.run(
            [sys.executable, "-W", "error", str(script)],
            env=_subprocess_env(("DOS_OFFLINE", "1")),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc_env.returncode, 0, proc_env.stderr)
        self.assertIn("AutoGen Tools (17):", proc_env.stdout)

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


if __name__ == "__main__":
    unittest.main()
