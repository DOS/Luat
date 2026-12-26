"""Unit tests for CrewAI and LlamaIndex integration templates and bilingual guides."""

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

for path_entry in (str(PYTHON_SDK_SRC), str(EXAMPLES_PYTHON_DIR)):
    if path_entry not in sys.path:
        sys.path.insert(0, path_entry)

from dos_law import (  # noqa: E402
    AsyncDosLawClient,
    DosLawClient,
    HttpResponse,
    get_law_tool_definitions,
)
import integration_crewai  # noqa: E402
import integration_llamaindex  # noqa: E402


def _subprocess_env(*extra: tuple[str, str]) -> dict[str, str]:
    env = os.environ.copy()
    env.pop("DOS_API_KEY", None)
    env.pop("DOS_OFFLINE", None)
    env.pop("DOS_LAW_BASE_URL", None)
    env["PYTHONPATH"] = str(PYTHON_SDK_SRC)
    for k, v in extra:
        env[k] = v
    return env


@contextlib.contextmanager
def _fake_framework_modules(
    *,
    package_name: str,
    modules: Mapping[str, types.ModuleType],
) -> Iterator[None]:
    """Temporarily inject fake third-party modules and `find_spec` presence."""
    orig_find_spec = importlib.util.find_spec
    saved_modules: dict[str, Any] = {}
    for mod_name, mod in modules.items():
        saved_modules[mod_name] = sys.modules.get(mod_name)
        sys.modules[mod_name] = mod

    def _patched_find_spec(name: str, package: str | None = None) -> Any:
        if name == package_name:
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


def _make_fake_pydantic_module() -> types.ModuleType:
    pydantic_mod = types.ModuleType("pydantic")

    def _field(default: Any = ..., *, description: str = "") -> dict[str, Any]:
        return {"default": default, "description": description}

    def _create_model(model_name: str, **fields: Any) -> type[Any]:
        return type(model_name, (), {"__fields_spec__": fields})

    pydantic_mod.Field = _field  # type: ignore[attr-defined]
    pydantic_mod.create_model = _create_model  # type: ignore[attr-defined]
    return pydantic_mod


class CrewAiIntegrationTests(unittest.TestCase):
    def test_builds_crewai_tools_and_enforces_filters(self) -> None:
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
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_crewai_test", transport=transport)

        free_tools, backend = integration_crewai.build_crewai_law_tools(
            client, include_paid=False, prefer_crewai=False
        )
        self.assertIn("CrewAiLawTool", backend)
        self.assertEqual(len(free_tools), 20)
        free_names = [t.name for t in free_tools]
        self.assertEqual(
            free_names,
            [d["name"] for d in get_law_tool_definitions(include_paid=False)],
        )
        self.assertNotIn("check_obligations", free_names)
        self.assertNotIn("subscribe_changes", free_names)

        read_only_tools, _ = integration_crewai.build_crewai_law_tools(
            client, include_paid=True, read_only_only=True, prefer_crewai=False
        )
        self.assertEqual(len(read_only_tools), 24)
        self.assertNotIn("subscribe_changes", [t.name for t in read_only_tools])

        all_tools, _ = integration_crewai.build_crewai_law_tools(
            client, include_paid=True, prefer_crewai=False
        )
        self.assertEqual(len(all_tools), 25)
        by_name = {t.name: t for t in all_tools}
        subscribe = by_name["subscribe_changes"]
        self.assertNotIn("tenant_org_id", subscribe.args_schema["properties"])

        subscribe.run(
            {
                "domains": ["tax"],
                "webhook_url": "https://example.com/hook",
                "tenant_org_id": "must-be-stripped",
            }
        )
        self.assertEqual(len(captured), 1)
        self.assertEqual(captured[0][1], "/v1/law/watch/subscriptions")
        self.assertNotIn("tenant_org_id", captured[0][2] or {})

    def test_upgrades_to_crewai_basetool_and_runs_workflow(self) -> None:
        crewai_mod = types.ModuleType("crewai")
        crewai_tools_mod = types.ModuleType("crewai.tools")

        class _FakeBaseTool:
            name: str = ""
            description: str = ""
            args_schema: type[Any] | None = None

            def run(self, *args: Any, **kwargs: Any) -> str:
                return self._run(*args, **kwargs)  # type: ignore[attr-defined]

        crewai_tools_mod.BaseTool = _FakeBaseTool  # type: ignore[attr-defined]
        crewai_mod.tools = crewai_tools_mod  # type: ignore[attr-defined]

        server = integration_crewai._start_offline_mock_server()
        try:
            port = server.server_address[1]
            client = DosLawClient(
                api_key=integration_crewai.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            with _fake_framework_modules(
                package_name="crewai",
                modules={
                    "crewai": crewai_mod,
                    "crewai.tools": crewai_tools_mod,
                    "pydantic": _make_fake_pydantic_module(),
                },
            ):
                tools, backend = integration_crewai.build_crewai_law_tools(
                    client, include_paid=False, prefer_crewai=True
                )
                self.assertEqual(backend, "crewai.tools.BaseTool")
                self.assertTrue(all(isinstance(t, _FakeBaseTool) for t in tools))
                search_tool = next(t for t in tools if t.name == "search_laws")
                self.assertIn("query", search_tool.args_schema.__fields_spec__)

                # Both positional mapping and keyword invocations work on upgraded BaseTool.
                pos_res = json.loads(search_tool.run({"query": "hóa đơn điện tử"}))
                kw_res = json.loads(search_tool.run(query="hóa đơn điện tử"))
                self.assertEqual(pos_res["confidence"], "high")
                self.assertEqual(kw_res["confidence"], "high")

                workflow_res = integration_crewai.run_crewai_workflow(
                    client, mode="offline", include_paid=True
                )
                self.assertEqual(workflow_res["backend"], "crewai.tools.BaseTool")
                self.assertEqual(len(workflow_res["tool_names"]), 25)
                self.assertFalse(workflow_res["paid_tool_blocked"])
                self.assertEqual(workflow_res["citation_verdict"], "supported")
        finally:
            server.shutdown()
            server.server_close()

    def test_crewai_tool_input_variants_and_rejection(self) -> None:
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
                body=json.dumps(
                    {
                        "query_as_of_date": "2025-12-31",
                        "answer_mode": "knowledge",
                        "confidence": "high",
                        "evidence": [],
                        "wiki_context": [],
                        "warnings": [],
                    }
                ).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_crewai_test", transport=transport)
        tools, _ = integration_crewai.build_crewai_law_tools(
            client, include_paid=False, prefer_crewai=False
        )
        search_tool = next(t for t in tools if t.name == "search_laws")

        self.assertEqual(json.loads(search_tool._run(query="hóa đơn"))["confidence"], "high")
        self.assertEqual(json.loads(search_tool.run({"query": "hóa đơn"}))["confidence"], "high")
        self.assertEqual(
            json.loads(search_tool.run('{"query": "hóa đơn"}'))["confidence"], "high"
        )
        self.assertEqual(json.loads(search_tool(query="hóa đơn"))["confidence"], "high")

        with self.assertRaises(ValueError):
            search_tool.run("[]")

    def test_crewai_offline_2_role_workflow(self) -> None:
        result = integration_crewai.run_offline_demo()
        self.assertEqual(result["mode"], "offline")
        self.assertEqual(result["crew_roles"], ["knowledge_researcher", "citation_verifier"])
        self.assertEqual(len(result["tool_names"]), 20)
        self.assertFalse(result["abstained"])
        self.assertEqual(result["confidence"], "high")
        self.assertEqual(result["top_citation"], "123/2020/NĐ-CP (vn/nd/2020/123-nd-cp/art-11)")
        self.assertEqual(result["effectiveness_status"], "effective")
        self.assertEqual(result["citation_verdict"], "supported")
        self.assertTrue(result["paid_tool_blocked"])
        self.assertIn("123/2020/NĐ-CP", result["final_answer"])

    def test_crewai_abstains_on_insufficient_evidence(self) -> None:
        server = integration_crewai._start_offline_mock_server(
            confidence="insufficient_evidence"
        )
        try:
            port = server.server_address[1]
            client = DosLawClient(
                api_key=integration_crewai.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            tools, _ = integration_crewai.build_crewai_law_tools(
                client, include_paid=False, prefer_crewai=False
            )
            search_tool = next(t for t in tools if t.name == "search_laws")
            tool_payload = json.loads(search_tool.run({"query": "quy định không tồn tại"}))
            self.assertTrue(tool_payload["abstain"])
            self.assertEqual(tool_payload["reason"], "insufficient_evidence")
            self.assertEqual(tool_payload["confidence"], "insufficient_evidence")

            workflow_result = integration_crewai.run_crewai_workflow(
                client, mode="offline", include_paid=False
            )
            self.assertTrue(workflow_result["abstained"])
            self.assertEqual(workflow_result["confidence"], "insufficient_evidence")
            self.assertIsNone(workflow_result["top_citation"])
            self.assertIsNone(workflow_result["effectiveness_status"])
            self.assertIsNone(workflow_result["citation_verdict"])
            self.assertTrue(workflow_result["paid_tool_blocked"])
            self.assertIn("insufficient_evidence", workflow_result["final_answer"])
        finally:
            server.shutdown()
            server.server_close()

    def test_crewai_citation_guard_fails_closed(self) -> None:
        for bad_verdict in ("not_found", "expired", "contradicted", "partially_supported"):
            server = integration_crewai._start_offline_mock_server(verdict=bad_verdict)
            try:
                port = server.server_address[1]
                client = DosLawClient(
                    api_key=integration_crewai.OFFLINE_DEMO_API_KEY,
                    base_url=f"http://127.0.0.1:{port}",
                    max_retries=0,
                )
                tools, _ = integration_crewai.build_crewai_law_tools(
                    client, include_paid=False, prefer_crewai=False
                )
                by_name = {t.name: t for t in tools}
                with self.assertRaises(RuntimeError) as ctx:
                    integration_crewai.verify_citations_guard(
                        by_name,
                        claim_text="Test claim",
                        cited_doc_number="123/2020/NĐ-CP",
                        as_of_date="2025-12-31",
                    )
                self.assertIn(bad_verdict, str(ctx.exception))

                with self.assertRaises(RuntimeError):
                    integration_crewai.run_crewai_workflow(
                        client, mode="offline", include_paid=False
                    )
            finally:
                server.shutdown()
                server.server_close()

        # Explicit opt-in allows partially_supported, while missing/None/False fields fail closed.
        partial = integration_crewai.validate_citation_verdict(
            {"verdict": "partially_supported", "citation_exists": True, "effective_on_date": True},
            cited_doc_number="123/2020/NĐ-CP",
            allow_partial=True,
        )
        self.assertEqual(partial["verdict"], "partially_supported")

        for bad_payload in (
            {"citation_exists": True, "effective_on_date": True},
            {"verdict": None, "citation_exists": True, "effective_on_date": True},
            {"verdict": "unknown_verdict", "citation_exists": True, "effective_on_date": True},
            {"verdict": "supported", "citation_exists": False, "effective_on_date": True},
            {"verdict": "supported", "effective_on_date": True},
            {"verdict": "supported", "citation_exists": True, "effective_on_date": False},
        ):
            with self.assertRaises(RuntimeError):
                integration_crewai.validate_citation_verdict(
                    bad_payload, cited_doc_number="123/2020/NĐ-CP"
                )

    def test_crewai_hs_tthc_22_tools_offline_mocks_and_disclaimer_guard(self) -> None:
        self.assertEqual(
            len(
                set(integration_crewai.KNOWLEDGE_RESEARCHER_TOOLS)
                | set(integration_crewai.CITATION_VERIFIER_TOOLS)
            ),
            17,
        )
        for tool_name in (
            "search_hs_codes",
            "get_hs_tariff",
            "search_procedures",
            "get_procedure",
        ):
            self.assertIn(tool_name, integration_crewai.KNOWLEDGE_RESEARCHER_TOOLS)

        result = integration_crewai.run_offline_demo()
        self.assertIn("disclaimer", result)
        self.assertIn("not legal advice", result["disclaimer"]["en"].lower())
        self.assertIn("không phải tư vấn pháp lý", result["disclaimer"]["vi"].lower())

        with self.assertRaises(RuntimeError):
            integration_crewai.assert_non_professional_advice_disclaimer(
                {"en": "informational only", "vi": "tham khảo"}
            )

        server = integration_crewai._start_offline_mock_server()
        try:
            port = server.server_address[1]
            client = DosLawClient(
                api_key=integration_crewai.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            tools, _ = integration_crewai.build_crewai_law_tools(
                client, include_paid=False, prefer_crewai=False
            )
            by_name = {t.name: t for t in tools}

            hs_search = json.loads(
                by_name["search_hs_codes"].run(query="máy tính xách tay", chapter="84")
            )
            self.assertEqual(hs_search["total"], 1)
            self.assertEqual(hs_search["items"][0]["code"], "84713020")

            hs_detail = json.loads(
                by_name["get_hs_tariff"].run(hs_code="84713020", regime="EVFTA")
            )
            self.assertEqual(hs_detail["code"], "84713020")
            self.assertEqual(hs_detail["best_fta_regime"], "EVFTA")

            proc_search = json.loads(
                by_name["search_procedures"].run(q="đăng ký doanh nghiệp", level="province")
            )
            self.assertEqual(proc_search["items"][0]["procedure_code"], "2.002043.H26")

            proc_detail = json.loads(
                by_name["get_procedure"].run(
                    code_or_slug="2.002043.H26", as_of_date="2025-12-31"
                )
            )
            self.assertEqual(proc_detail["procedure_code"], "2.002043.H26")
            self.assertEqual(proc_detail["legal_bases"][0]["doc_number"], "01/2021/NĐ-CP")
        finally:
            server.shutdown()
            server.server_close()

    def test_crewai_cli_offline_env_flags_and_missing_key_clean_exit(self) -> None:
        script = str(EXAMPLES_PYTHON_DIR / "integration_crewai.py")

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
        self.assertIn("CrewAI Tools (25):", proc_flag.stdout)
        self.assertIn("Paid tools blocked in Free mode: False", proc_flag.stdout)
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


class LlamaIndexIntegrationTests(unittest.IsolatedAsyncioTestCase):
    async def test_builds_llamaindex_async_tools_and_enforces_filters(self) -> None:
        captured: list[tuple[str, str, dict[str, Any] | None]] = []

        async def transport(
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
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        async with AsyncDosLawClient("dos_sk_llama_test", transport=transport) as client:
            free_tools, backend = integration_llamaindex.build_llamaindex_law_tools(
                client, include_paid=False, prefer_llama_index=False
            )
            self.assertIn("LlamaIndexLawTool", backend)
            self.assertEqual(len(free_tools), 20)
            self.assertEqual(
                [t.metadata.name for t in free_tools],
                [d["name"] for d in get_law_tool_definitions(include_paid=False)],
            )

            read_only_tools, _ = integration_llamaindex.build_llamaindex_law_tools(
                client, include_paid=True, read_only_only=True, prefer_llama_index=False
            )
            self.assertEqual(len(read_only_tools), 24)
            self.assertNotIn("subscribe_changes", [t.metadata.name for t in read_only_tools])

            all_tools, _ = integration_llamaindex.build_llamaindex_law_tools(
                client, include_paid=True, prefer_llama_index=False
            )
            self.assertEqual(len(all_tools), 25)
            by_name = {t.metadata.name: t for t in all_tools}
            subscribe = by_name["subscribe_changes"]
            self.assertNotIn("tenant_org_id", subscribe.metadata.fn_schema["properties"])

            await subscribe.acall(
                {
                    "domains": ["tax"],
                    "webhook_url": "https://example.com/hook",
                    "tenant_org_id": "must-be-stripped",
                }
            )
            self.assertEqual(len(captured), 1)
            self.assertEqual(captured[0][1], "/v1/law/watch/subscriptions")
            self.assertNotIn("tenant_org_id", captured[0][2] or {})

    async def test_upgrades_to_llamaindex_function_tool_and_runs_workflow(self) -> None:
        llama_mod = types.ModuleType("llama_index")
        llama_core_mod = types.ModuleType("llama_index.core")
        llama_tools_mod = types.ModuleType("llama_index.core.tools")

        class _FakeToolMetadata:
            def __init__(self, name: str, description: str, fn_schema: type[Any]) -> None:
                self.name = name
                self.description = description
                self.fn_schema = fn_schema

        class _FakeToolOutput:
            def __init__(self, content: str) -> None:
                self.content = content

        class _FakeFunctionTool:
            def __init__(
                self,
                *,
                async_fn: Any,
                name: str,
                description: str,
                fn_schema: type[Any],
            ) -> None:
                self._async_fn = async_fn
                self.metadata = _FakeToolMetadata(name, description, fn_schema)

            @classmethod
            def from_defaults(
                cls,
                *,
                async_fn: Any,
                name: str,
                description: str,
                fn_schema: type[Any],
            ) -> _FakeFunctionTool:
                return cls(
                    async_fn=async_fn,
                    name=name,
                    description=description,
                    fn_schema=fn_schema,
                )

            async def acall(self, *args: Any, **kwargs: Any) -> _FakeToolOutput:
                return _FakeToolOutput(await self._async_fn(*args, **kwargs))

        llama_tools_mod.FunctionTool = _FakeFunctionTool  # type: ignore[attr-defined]
        llama_core_mod.tools = llama_tools_mod  # type: ignore[attr-defined]
        llama_mod.core = llama_core_mod  # type: ignore[attr-defined]

        server = integration_llamaindex._start_offline_mock_server()
        try:
            port = server.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_llamaindex.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                with _fake_framework_modules(
                    package_name="llama_index",
                    modules={
                        "llama_index": llama_mod,
                        "llama_index.core": llama_core_mod,
                        "llama_index.core.tools": llama_tools_mod,
                        "pydantic": _make_fake_pydantic_module(),
                    },
                ):
                    tools, backend = integration_llamaindex.build_llamaindex_law_tools(
                        client, include_paid=False, prefer_llama_index=True
                    )
                    self.assertEqual(backend, "llama_index.core.tools.FunctionTool")
                    self.assertTrue(all(isinstance(t, _FakeFunctionTool) for t in tools))
                    search_tool = next(
                        t for t in tools if t.metadata.name == "search_laws"
                    )
                    self.assertIn("query", search_tool.metadata.fn_schema.__fields_spec__)

                    pos_out = await search_tool.acall({"query": "hóa đơn điện tử"})
                    self.assertIsInstance(pos_out, _FakeToolOutput)
                    self.assertEqual(json.loads(pos_out.content)["confidence"], "high")

                    workflow_res = await integration_llamaindex.run_llamaindex_workflow(
                        client, mode="offline", include_paid=True
                    )
                    self.assertEqual(
                        workflow_res["backend"], "llama_index.core.tools.FunctionTool"
                    )
                    self.assertEqual(len(workflow_res["tool_names"]), 25)
                    self.assertFalse(workflow_res["paid_tool_blocked"])
                    self.assertEqual(workflow_res["citation_verdict"], "supported")
        finally:
            server.shutdown()
            server.server_close()

    async def test_llamaindex_reads_canonical_get_article_evidence_pack(self) -> None:
        distinct_excerpt = "Điều 11 Nghị định 123/2020/NĐ-CP (canonical get_article excerpt)."

        async def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            path = urllib.parse.urlparse(url).path
            if path.endswith("/search"):
                payload: Any = {
                    "query_as_of_date": "2025-12-31",
                    "answer_mode": "knowledge",
                    "confidence": "high",
                    "evidence": [
                        {
                            "node_uri": "vn/nd/2020/123-nd-cp/art-11",
                            "doc_number": "123/2020/NĐ-CP",
                            "version_id": "01950000-0000-7000-8000-000000000123",
                            "quality_tier": "gold",
                            "effectiveness_at_date": "effective",
                            "valid_range": ["2022-07-01", None],
                            "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
                            "excerpt": "Search snippet excerpt.",
                            "related_modifications": [],
                        }
                    ],
                    "wiki_context": [],
                    "warnings": [],
                }
            elif path.endswith("/article"):
                payload = {
                    "breadcrumbs": [
                        {"node_uri": "vn/nd/2020/123-nd-cp", "heading": "Nghị định 123"},
                        {"node_uri": "vn/nd/2020/123-nd-cp/art-11", "heading": "Điều 11"},
                    ],
                    "evidence_pack": {
                        "query_as_of_date": "2025-12-31",
                        "answer_mode": "knowledge",
                        "confidence": "high",
                        "evidence": [
                            {
                                "node_uri": "vn/nd/2020/123-nd-cp/art-11",
                                "doc_number": "123/2020/NĐ-CP",
                                "version_id": "01950000-0000-7000-8000-000000000123",
                                "quality_tier": "gold",
                                "effectiveness_at_date": "effective",
                                "valid_range": ["2022-07-01", None],
                                "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
                                "excerpt": distinct_excerpt,
                                "related_modifications": [],
                            }
                        ],
                        "wiki_context": [],
                        "warnings": [],
                    },
                }
            elif path.endswith("/effectiveness"):
                payload = {
                    "uri": "vn/nd/2020/123-nd-cp/art-11",
                    "as_of_date": "2025-12-31",
                    "effectiveness_status": "effective",
                    "valid_range": ["2022-07-01", None],
                    "modifying_edges": [],
                    "warnings": [],
                }
            else:
                payload = {
                    "verdict": "supported",
                    "citation_exists": True,
                    "effective_on_date": True,
                    "evidence_pack": {
                        "query_as_of_date": "2025-12-31",
                        "answer_mode": "knowledge",
                        "confidence": "high",
                        "evidence": [],
                        "wiki_context": [],
                        "warnings": [],
                    },
                }
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            )

        async with AsyncDosLawClient("dos_sk_llama_test", transport=transport) as client:
            res = await integration_llamaindex.run_llamaindex_workflow(
                client, mode="offline", include_paid=False
            )
            self.assertIn(distinct_excerpt, res["answer"])

    async def test_llamaindex_tool_input_variants_and_rejection(self) -> None:
        async def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "query_as_of_date": "2025-12-31",
                        "answer_mode": "knowledge",
                        "confidence": "high",
                        "evidence": [],
                        "wiki_context": [],
                        "warnings": [],
                    }
                ).encode("utf-8"),
            )

        async with AsyncDosLawClient("dos_sk_llama_test", transport=transport) as client:
            tools, _ = integration_llamaindex.build_llamaindex_law_tools(
                client, include_paid=False, prefer_llama_index=False
            )
            search_tool = next(t for t in tools if t.metadata.name == "search_laws")

            self.assertEqual(
                json.loads(await search_tool.acall(query="hóa đơn"))["confidence"],
                "high",
            )
            self.assertEqual(
                json.loads(await search_tool.acall({"query": "hóa đơn"}))["confidence"],
                "high",
            )
            self.assertEqual(
                json.loads(await search_tool.acall('{"query": "hóa đơn"}'))["confidence"],
                "high",
            )
            self.assertEqual(
                json.loads(await search_tool(query="hóa đơn"))["confidence"],
                "high",
            )

            with self.assertRaises(ValueError):
                await search_tool.acall("[]")

    async def test_llamaindex_offline_point_in_time_workflow(self) -> None:
        result = await integration_llamaindex.run_offline_demo()
        self.assertEqual(result["mode"], "offline")
        self.assertEqual(len(result["tool_names"]), 20)
        self.assertEqual(result["as_of_date"], "2025-12-31")
        self.assertFalse(result["abstained"])
        self.assertEqual(result["confidence"], "high")
        self.assertEqual(result["top_citation"], "123/2020/NĐ-CP (vn/nd/2020/123-nd-cp/art-11)")
        self.assertEqual(result["effectiveness_status"], "effective")
        self.assertEqual(result["citation_verdict"], "supported")
        self.assertTrue(result["paid_tool_blocked"])
        self.assertIn("123/2020/NĐ-CP", result["answer"])

    async def test_llamaindex_abstains_on_insufficient_evidence(self) -> None:
        server = integration_llamaindex._start_offline_mock_server(
            confidence="insufficient_evidence"
        )
        try:
            port = server.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_llamaindex.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                tools, _ = integration_llamaindex.build_llamaindex_law_tools(
                    client, include_paid=False, prefer_llama_index=False
                )
                search_tool = next(t for t in tools if t.metadata.name == "search_laws")
                tool_payload = json.loads(
                    await search_tool.acall(query="quy định không tồn tại")
                )
                self.assertTrue(tool_payload["abstain"])
                self.assertEqual(tool_payload["reason"], "insufficient_evidence")
                self.assertEqual(tool_payload["confidence"], "insufficient_evidence")

                workflow_result = await integration_llamaindex.run_llamaindex_workflow(
                    client, mode="offline", include_paid=False
                )
                self.assertTrue(workflow_result["abstained"])
                self.assertEqual(workflow_result["confidence"], "insufficient_evidence")
                self.assertIsNone(workflow_result["top_citation"])
                self.assertIsNone(workflow_result["effectiveness_status"])
                self.assertIsNone(workflow_result["citation_verdict"])
                self.assertTrue(workflow_result["paid_tool_blocked"])
                self.assertIn("insufficient_evidence", workflow_result["answer"])
        finally:
            server.shutdown()
            server.server_close()

    async def test_llamaindex_citation_guard_fails_closed(self) -> None:
        for bad_verdict in ("not_found", "expired", "contradicted", "partially_supported"):
            server = integration_llamaindex._start_offline_mock_server(verdict=bad_verdict)
            try:
                port = server.server_address[1]
                async with AsyncDosLawClient(
                    api_key=integration_llamaindex.OFFLINE_DEMO_API_KEY,
                    base_url=f"http://127.0.0.1:{port}",
                    max_retries=0,
                ) as client:
                    tools, _ = integration_llamaindex.build_llamaindex_law_tools(
                        client, include_paid=False, prefer_llama_index=False
                    )
                    by_name = {t.metadata.name: t for t in tools}
                    with self.assertRaises(RuntimeError) as ctx:
                        await integration_llamaindex.async_verify_citations_guard(
                            by_name,
                            claim_text="Test claim",
                            cited_doc_number="123/2020/NĐ-CP",
                            as_of_date="2025-12-31",
                        )
                    self.assertIn(bad_verdict, str(ctx.exception))

                    with self.assertRaises(RuntimeError):
                        await integration_llamaindex.run_llamaindex_workflow(
                            client, mode="offline", include_paid=False
                        )
            finally:
                server.shutdown()
                server.server_close()

        partial = integration_llamaindex.validate_citation_verdict(
            {"verdict": "partially_supported", "citation_exists": True, "effective_on_date": True},
            cited_doc_number="123/2020/NĐ-CP",
            allow_partial=True,
        )
        self.assertEqual(partial["verdict"], "partially_supported")

        for bad_payload in (
            {"citation_exists": True, "effective_on_date": True},
            {"verdict": None, "citation_exists": True, "effective_on_date": True},
            {"verdict": "unknown_verdict", "citation_exists": True, "effective_on_date": True},
            {"verdict": "supported", "citation_exists": False, "effective_on_date": True},
            {"verdict": "supported", "effective_on_date": True},
            {"verdict": "supported", "citation_exists": True, "effective_on_date": False},
        ):
            with self.assertRaises(RuntimeError):
                integration_llamaindex.validate_citation_verdict(
                    bad_payload, cited_doc_number="123/2020/NĐ-CP"
                )

    async def test_llamaindex_hs_tthc_22_tools_offline_mocks_and_disclaimer_guard(
        self,
    ) -> None:
        result = await integration_llamaindex.run_offline_demo()
        self.assertIn("disclaimer", result)
        self.assertIn("not legal advice", result["disclaimer"]["en"].lower())
        self.assertIn("không phải tư vấn pháp lý", result["disclaimer"]["vi"].lower())

        with self.assertRaises(RuntimeError):
            integration_llamaindex.assert_non_professional_advice_disclaimer(
                {"en": "", "vi": ""}
            )

        server = integration_llamaindex._start_offline_mock_server()
        try:
            port = server.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_llamaindex.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                tools, _ = integration_llamaindex.build_llamaindex_law_tools(
                    client, include_paid=False, prefer_llama_index=False
                )
                by_name = {t.name: t for t in tools}

                hs_search = json.loads(
                    await by_name["search_hs_codes"].acall(
                        query="máy tính xách tay", chapter="84"
                    )
                )
                self.assertEqual(hs_search["total"], 1)
                self.assertEqual(hs_search["items"][0]["code"], "84713020")

                hs_detail = json.loads(
                    await by_name["get_hs_tariff"].acall(
                        hs_code="84713020", regime="EVFTA"
                    )
                )
                self.assertEqual(hs_detail["code"], "84713020")
                self.assertEqual(hs_detail["best_fta_regime"], "EVFTA")

                proc_search = json.loads(
                    await by_name["search_procedures"].acall(
                        q="đăng ký doanh nghiệp", level="province"
                    )
                )
                self.assertEqual(
                    proc_search["items"][0]["procedure_code"], "2.002043.H26"
                )

                proc_detail = json.loads(
                    await by_name["get_procedure"].acall(
                        code_or_slug="2.002043.H26", as_of_date="2025-12-31"
                    )
                )
                self.assertEqual(proc_detail["procedure_code"], "2.002043.H26")
                self.assertEqual(
                    proc_detail["legal_bases"][0]["doc_number"], "01/2021/NĐ-CP"
                )
        finally:
            server.shutdown()
            server.server_close()

    def test_llamaindex_cli_offline_env_flags_and_missing_key_clean_exit(self) -> None:
        script = str(EXAMPLES_PYTHON_DIR / "integration_llamaindex.py")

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
        self.assertIn("LlamaIndex Tools (25):", proc_flag.stdout)
        self.assertIn("As of: 2026-01-01", proc_flag.stdout)
        self.assertIn("Paid tools blocked in Free mode: False", proc_flag.stdout)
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


class BilingualIntegrationDocsTests(unittest.TestCase):
    def test_bilingual_guides_endpoints_safety_links_and_python_syntax(self) -> None:
        expected_pairs = [
            (
                REPO_ROOT / "docs/integrations/crewai.md",
                "../vi/integrations-crewai.md",
                "examples/python/integration_crewai.py",
            ),
            (
                REPO_ROOT / "docs/vi/integrations-crewai.md",
                "../integrations/crewai.md",
                "examples/python/integration_crewai.py",
            ),
            (
                REPO_ROOT / "docs/integrations/llamaindex.md",
                "../vi/integrations-llamaindex.md",
                "examples/python/integration_llamaindex.py",
            ),
            (
                REPO_ROOT / "docs/vi/integrations-llamaindex.md",
                "../integrations/llamaindex.md",
                "examples/python/integration_llamaindex.py",
            ),
        ]

        retired_host_re = re.compile(r"\blaw\.dos\.ai\b", re.IGNORECASE)
        real_secret_re = re.compile(r"dos_sk_[A-Za-z0-9]{20,}")
        md_link_re = re.compile(r"\[[^\]]+\]\(([^)]+)\)")
        py_block_re = re.compile(r"```python\r?\n([\s\S]*?)```")

        for doc_path, switcher_target, example_ref in expected_pairs:
            self.assertTrue(doc_path.is_file(), f"Missing doc: {doc_path}")
            content = doc_path.read_text(encoding="utf-8")
            self.assertIn(switcher_target, content)
            self.assertIn("https://api.dos.ai/v1/law", content)
            self.assertIn("https://api.dos.ai/mcp/law", content)
            self.assertIn("knowledge", content)
            self.assertIn("execution", content)
            self.assertIn(example_ref, content)
            self.assertIsNone(retired_host_re.search(content))
            self.assertIsNone(real_secret_re.search(content))

            for raw_target in md_link_re.findall(content):
                target = raw_target.split("#", 1)[0].strip()
                if not target or target.startswith(("http://", "https://", "mailto:")):
                    continue
                resolved = (doc_path.parent / target).resolve()
                self.assertTrue(
                    resolved.exists(),
                    f"Broken relative markdown link '{raw_target}' in {doc_path}",
                )

            py_blocks = py_block_re.findall(content)
            self.assertGreaterEqual(len(py_blocks), 2, f"Expected Python examples in {doc_path}")
            for idx, block in enumerate(py_blocks):
                ast.parse(block, filename=f"{doc_path.name}#block-{idx + 1}")


if __name__ == "__main__":
    unittest.main()
