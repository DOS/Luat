"""Unit tests for Google ADK and PydanticAI integration templates and bilingual guides."""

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
import unittest
from typing import Any, Iterator, Mapping, Optional, get_origin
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
import integration_google_adk  # noqa: E402
import integration_pydantic_ai  # noqa: E402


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


def _canonical_article_payload(distinct_excerpt: str) -> dict[str, Any]:
    return {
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


def _mock_law_payload_for_path(path: str, distinct_excerpt: str) -> dict[str, Any]:
    if path.endswith("/search"):
        return {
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
    if path.endswith("/article"):
        return _canonical_article_payload(distinct_excerpt)
    if path.endswith("/effectiveness"):
        return {
            "uri": "vn/nd/2020/123-nd-cp/art-11",
            "as_of_date": "2025-12-31",
            "effectiveness_status": "effective",
            "valid_range": ["2022-07-01", None],
            "modifying_edges": [],
            "warnings": [],
        }
    return {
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


def _assert_validate_citation_verdict_contract(
    test_case: unittest.TestCase,
    validator_fn: Any,
) -> None:
    partial = validator_fn(
        {
            "verdict": "partially_supported",
            "citation_exists": True,
            "effective_on_date": True,
        },
        cited_doc_number="123/2020/NĐ-CP",
        allow_partial=True,
    )
    test_case.assertEqual(partial["verdict"], "partially_supported")

    # effective_on_date=None (not False) is permitted when verdict is supported & exists=True.
    undated = validator_fn(
        {"verdict": "supported", "citation_exists": True, "effective_on_date": None},
        cited_doc_number="123/2020/NĐ-CP",
    )
    test_case.assertEqual(undated["verdict"], "supported")

    for bad_payload in (
        "not-a-mapping",
        {"citation_exists": True, "effective_on_date": True},
        {"verdict": None, "citation_exists": True, "effective_on_date": True},
        {"verdict": "unknown_verdict", "citation_exists": True, "effective_on_date": True},
        {"verdict": "supported", "citation_exists": False, "effective_on_date": True},
        {"verdict": "supported", "effective_on_date": True},
        {"verdict": "supported", "citation_exists": True, "effective_on_date": False},
    ):
        with test_case.assertRaises(RuntimeError):
            validator_fn(bad_payload, cited_doc_number="123/2020/NĐ-CP")


def _assert_cli_offline_env_and_missing_key(
    test_case: unittest.TestCase,
    *,
    script: Path,
    expected_tools_header: str,
    expected_verdict_line: str,
) -> None:
    proc_flag = subprocess.run(
        [
            sys.executable,
            "-W",
            "error",
            str(script),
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
    test_case.assertEqual(proc_flag.returncode, 0, proc_flag.stderr)
    test_case.assertIn("Mode: offline", proc_flag.stdout)
    test_case.assertIn(expected_tools_header, proc_flag.stdout)
    test_case.assertIn("As of: 2026-01-01", proc_flag.stdout)
    test_case.assertIn("Paid tools blocked in Free mode: False", proc_flag.stdout)
    test_case.assertIn(expected_verdict_line, proc_flag.stdout)

    proc_env = subprocess.run(
        [sys.executable, "-W", "error", str(script)],
        env=_subprocess_env(("DOS_OFFLINE", "1")),
        capture_output=True,
        text=True,
        check=False,
    )
    test_case.assertEqual(proc_env.returncode, 0, proc_env.stderr)
    test_case.assertIn("Mode: offline", proc_env.stdout)

    proc_nokey = subprocess.run(
        [sys.executable, "-W", "error", str(script)],
        env=_subprocess_env(),
        capture_output=True,
        text=True,
        check=False,
    )
    test_case.assertEqual(proc_nokey.returncode, 1)
    test_case.assertIn("DOS_API_KEY", proc_nokey.stderr)
    test_case.assertIn("https://api.dos.ai/v1/law", proc_nokey.stderr)
    test_case.assertNotIn("Traceback", proc_nokey.stderr)


class GoogleAdkIntegrationTests(unittest.TestCase):
    def test_builds_google_adk_tools_and_enforces_filters(self) -> None:
        captured: list[tuple[str, str, dict[str, Any] | None]] = []

        def transport(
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
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_adk_test", transport=transport)

        free_tools, backend = integration_google_adk.build_google_adk_law_tools(
            client, include_paid=False, prefer_google_adk=False
        )
        self.assertIn("GoogleAdkLawTool", backend)
        self.assertEqual(len(free_tools), 17)
        free_names = [t.name for t in free_tools]
        self.assertEqual(
            free_names,
            [d["name"] for d in get_law_tool_definitions(include_paid=False)],
        )
        self.assertNotIn("check_obligations", free_names)
        self.assertNotIn("subscribe_changes", free_names)

        read_only_tools, _ = integration_google_adk.build_google_adk_law_tools(
            client, include_paid=True, read_only_only=True, prefer_google_adk=False
        )
        self.assertEqual(len(read_only_tools), 21)
        self.assertNotIn("subscribe_changes", [t.name for t in read_only_tools])

        toolset = integration_google_adk.build_google_adk_law_toolset(
            client, include_paid=True, prefer_google_adk=False
        )
        self.assertEqual(len(toolset), 22)
        resolved = asyncio.run(toolset.get_tools())
        self.assertEqual(len(resolved), 22)

        subscribe = toolset.by_name()["subscribe_changes"]
        self.assertNotIn("tenant_org_id", subscribe.args_schema["properties"])
        sig = inspect.signature(subscribe.func)
        self.assertEqual(
            list(sig.parameters),
            [
                "domains",
                "doc_uris",
                "entity_profile_id",
                "webhook_url",
                "subscription_scope",
                "delivery_mode",
            ],
        )
        self.assertNotIn("tenant_org_id", sig.parameters)
        self.assertEqual(sig.parameters["domains"].annotation, list[str] | None)
        self.assertEqual(sig.parameters["doc_uris"].annotation, Optional[list[str]])
        with self.assertRaises(TypeError):
            subscribe.func(
                domains=["tax"],
                webhook_url="https://example.com/hook",
                tenant_org_id="must-not-be-accepted",
            )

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

    def test_upgrades_to_google_adk_function_tool_and_runs_workflow(self) -> None:
        google_mod = types.ModuleType("google")
        adk_mod = types.ModuleType("google.adk")
        adk_tools_mod = types.ModuleType("google.adk.tools")
        adk_base_toolset_mod = types.ModuleType("google.adk.tools.base_toolset")
        adk_function_tool_mod = types.ModuleType("google.adk.tools.function_tool")

        class _FakeBaseToolset:
            def __init__(self) -> None:
                self._adk_initialized = True

        class _FakeAdkFunctionTool:
            def __init__(self, func: Any) -> None:
                self.func = func
                self.name = func.__name__
                self.description = func.__doc__ or ""
                self.signature = inspect.signature(func)

            async def run_async(
                self, *, args: Mapping[str, Any], tool_context: Any = None
            ) -> Any:
                del tool_context
                return self.func(**dict(args))

        adk_base_toolset_mod.BaseToolset = _FakeBaseToolset  # type: ignore[attr-defined]
        adk_function_tool_mod.FunctionTool = _FakeAdkFunctionTool  # type: ignore[attr-defined]
        adk_tools_mod.FunctionTool = _FakeAdkFunctionTool  # type: ignore[attr-defined]
        adk_tools_mod.base_toolset = adk_base_toolset_mod  # type: ignore[attr-defined]
        adk_tools_mod.function_tool = adk_function_tool_mod  # type: ignore[attr-defined]
        adk_mod.tools = adk_tools_mod  # type: ignore[attr-defined]
        google_mod.adk = adk_mod  # type: ignore[attr-defined]

        server = integration_google_adk._start_offline_mock_server()
        try:
            port = server.server_address[1]
            client = DosLawClient(
                api_key=integration_google_adk.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            with _fake_framework_modules(
                package_names=("google.adk", "google.adk.tools"),
                modules={
                    "google": google_mod,
                    "google.adk": adk_mod,
                    "google.adk.tools": adk_tools_mod,
                    "google.adk.tools.base_toolset": adk_base_toolset_mod,
                    "google.adk.tools.function_tool": adk_function_tool_mod,
                },
            ):
                tools, backend = integration_google_adk.build_google_adk_law_tools(
                    client, include_paid=False, prefer_google_adk=True
                )
                self.assertEqual(backend, "google.adk.tools.FunctionTool")
                self.assertTrue(all(isinstance(t, _FakeAdkFunctionTool) for t in tools))
                search_tool = next(t for t in tools if t.name == "search_laws")
                self.assertIn("query", search_tool.signature.parameters)
                self.assertEqual(
                    search_tool.signature.parameters["domains"].annotation,
                    Optional[list[str]],
                )
                self.assertIn("Args:", search_tool.description)

                direct_res = search_tool.func(query="hóa đơn điện tử")
                async_res = asyncio.run(
                    search_tool.run_async(args={"query": "hóa đơn điện tử"})
                )
                self.assertEqual(direct_res["confidence"], "high")
                self.assertEqual(async_res["confidence"], "high")

                toolset = integration_google_adk.build_google_adk_law_toolset(
                    client, include_paid=False, prefer_google_adk=True
                )
                self.assertIsInstance(toolset, _FakeBaseToolset)
                self.assertEqual(len(asyncio.run(toolset.get_tools())), 17)
                asyncio.run(toolset.close())

                workflow_res = integration_google_adk.run_google_adk_workflow(
                    client, mode="offline", include_paid=True
                )
                self.assertEqual(workflow_res["backend"], "google.adk.tools.FunctionTool")
                self.assertEqual(len(workflow_res["tool_names"]), 22)
                self.assertFalse(workflow_res["paid_tool_blocked"])
                self.assertEqual(workflow_res["citation_verdict"], "supported")

            # Verify fallback import path (`google.adk.tools.function_tool.FunctionTool`).
            adk_tools_no_top = types.ModuleType("google.adk.tools")
            adk_tools_no_top.function_tool = adk_function_tool_mod  # type: ignore[attr-defined]
            with _fake_framework_modules(
                package_names=("google.adk", "google.adk.tools"),
                modules={
                    "google": google_mod,
                    "google.adk": adk_mod,
                    "google.adk.tools": adk_tools_no_top,
                    "google.adk.tools.function_tool": adk_function_tool_mod,
                },
            ):
                tools_sub, backend_sub = integration_google_adk.build_google_adk_law_tools(
                    client, include_paid=False, prefer_google_adk=True
                )
                self.assertEqual(backend_sub, "google.adk.tools.FunctionTool")
                self.assertTrue(all(isinstance(t, _FakeAdkFunctionTool) for t in tools_sub))
                toolset_fallback = integration_google_adk.build_google_adk_law_toolset(
                    client, include_paid=False, prefer_google_adk=True
                )
                self.assertIsInstance(
                    toolset_fallback, integration_google_adk.GoogleAdkLawToolset
                )
                asyncio.run(toolset_fallback.close())

            # Verify graceful fallback when `google.adk` spec exists without importable tools.
            with _fake_framework_modules(
                package_names=("google.adk",),
                modules={"google": google_mod, "google.adk": types.ModuleType("google.adk")},
            ):
                fallback_tools, fallback_backend = (
                    integration_google_adk.build_google_adk_law_tools(
                        client, include_paid=False, prefer_google_adk=True
                    )
                )
                self.assertIn("GoogleAdkLawTool", fallback_backend)
                self.assertTrue(
                    all(
                        isinstance(t, integration_google_adk.GoogleAdkLawTool)
                        for t in fallback_tools
                    )
                )
        finally:
            server.shutdown()
            server.server_close()

    def test_google_adk_callable_preserves_falsy_args_and_handles_malformed_evidence(self) -> None:
        captured_bodies: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            del method, headers, timeout
            if body:
                captured_bodies.append(json.loads(body.decode("utf-8")))
            path = urllib.parse.urlparse(url).path
            if path.endswith("/search"):
                payload: Any = {
                    "query_as_of_date": "2025-12-31",
                    "answer_mode": "knowledge",
                    "confidence": "high",
                    "evidence": [{"doc_number": "123/2020/NĐ-CP"}],  # missing node_uri
                    "wiki_context": [],
                    "warnings": [],
                }
            else:
                payload = {"topic": "e-invoice", "include_stale": False}
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(payload).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_adk_test", transport=transport)
        tools, _ = integration_google_adk.build_google_adk_law_tools(
            client, include_paid=False, prefer_google_adk=False
        )
        wiki_tool = next(t for t in tools if t.name == "get_wiki_topic")
        wiki_res = wiki_tool.func(slug_or_query="e-invoice", include_stale=False)
        self.assertFalse(wiki_res["include_stale"])
        self.assertIn("include_stale", captured_bodies[-1])
        self.assertIs(captured_bodies[-1]["include_stale"], False)

        abstained = integration_google_adk.run_google_adk_workflow(
            client, mode="offline", include_paid=False
        )
        self.assertTrue(abstained["abstained"])
        self.assertEqual(abstained["confidence"], "insufficient_evidence")

    def test_google_adk_abstains_on_non_effective_status_and_allows_amended(self) -> None:
        for bad_status in ("expired", "not_yet_effective"):
            server = integration_google_adk._start_offline_mock_server(
                effectiveness_status=bad_status
            )
            try:
                port = server.server_address[1]
                client = DosLawClient(
                    api_key=integration_google_adk.OFFLINE_DEMO_API_KEY,
                    base_url=f"http://127.0.0.1:{port}",
                    max_retries=0,
                )
                res = integration_google_adk.run_google_adk_workflow(
                    client, mode="offline", include_paid=False
                )
                self.assertTrue(res["abstained"])
                self.assertEqual(res["effectiveness_status"], bad_status)
                self.assertIsNone(res["citation_verdict"])
                self.assertIn(f"effectiveness_status={bad_status}", res["final_answer"])
            finally:
                server.shutdown()
                server.server_close()

        amended_server = integration_google_adk._start_offline_mock_server(
            effectiveness_status="amended"
        )
        try:
            port = amended_server.server_address[1]
            client = DosLawClient(
                api_key=integration_google_adk.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            res = integration_google_adk.run_google_adk_workflow(
                client, mode="offline", include_paid=False
            )
            self.assertFalse(res["abstained"])
            self.assertEqual(res["effectiveness_status"], "amended")
            self.assertEqual(res["citation_verdict"], "supported")
        finally:
            amended_server.shutdown()
            amended_server.server_close()

    def test_google_adk_reads_canonical_get_article_evidence_pack(self) -> None:
        distinct_excerpt = (
            "Điều 11 Nghị định 123/2020/NĐ-CP (canonical get_article excerpt)."
        )

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            del method, headers, body, timeout
            path = urllib.parse.urlparse(url).path
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    _mock_law_payload_for_path(path, distinct_excerpt),
                    ensure_ascii=False,
                ).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_adk_test", transport=transport)
        res = integration_google_adk.run_google_adk_workflow(
            client, mode="offline", include_paid=False
        )
        self.assertEqual(res["citation_verdict"], "supported")
        self.assertEqual(res["effectiveness_status"], "effective")

    def test_google_adk_tool_input_variants_and_rejection(self) -> None:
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

        client = DosLawClient("dos_sk_adk_test", transport=transport)
        tools, _ = integration_google_adk.build_google_adk_law_tools(
            client, include_paid=False, prefer_google_adk=False
        )
        search_tool = next(t for t in tools if t.name == "search_laws")

        self.assertEqual(search_tool.run(query="hóa đơn")["confidence"], "high")
        self.assertEqual(search_tool.run({"query": "hóa đơn"})["confidence"], "high")
        self.assertEqual(search_tool.run('{"query": "hóa đơn"}')["confidence"], "high")
        self.assertEqual(search_tool(query="hóa đơn")["confidence"], "high")
        self.assertEqual(search_tool.func(query="hóa đơn")["confidence"], "high")
        self.assertEqual(
            asyncio.run(search_tool.run_async(args={"query": "hóa đơn"}))["confidence"],
            "high",
        )

        with self.assertRaises(ValueError):
            search_tool.run("[]")
        with self.assertRaises(ValueError):
            asyncio.run(search_tool.run_async(args=[]))  # type: ignore[arg-type]

    def test_google_adk_offline_workflow(self) -> None:
        result = integration_google_adk.run_offline_demo()
        self.assertEqual(result["mode"], "offline")
        self.assertEqual(
            result["adk_agents"], ["knowledge_researcher", "citation_verifier"]
        )
        self.assertEqual(len(result["tool_names"]), 17)
        self.assertFalse(result["abstained"])
        self.assertEqual(result["confidence"], "high")
        self.assertEqual(
            result["top_citation"], "123/2020/NĐ-CP (vn/nd/2020/123-nd-cp/art-11)"
        )
        self.assertEqual(result["effectiveness_status"], "effective")
        self.assertEqual(result["citation_verdict"], "supported")
        self.assertTrue(result["paid_tool_blocked"])
        self.assertIn("123/2020/NĐ-CP", result["final_answer"])

    def test_google_adk_abstains_on_insufficient_evidence(self) -> None:
        server = integration_google_adk._start_offline_mock_server(
            confidence="insufficient_evidence"
        )
        try:
            port = server.server_address[1]
            client = DosLawClient(
                api_key=integration_google_adk.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            tools, _ = integration_google_adk.build_google_adk_law_tools(
                client, include_paid=False, prefer_google_adk=False
            )
            search_tool = next(t for t in tools if t.name == "search_laws")
            tool_payload = search_tool.run({"query": "quy định không tồn tại"})
            self.assertTrue(tool_payload["abstain"])
            self.assertEqual(tool_payload["reason"], "insufficient_evidence")
            self.assertEqual(tool_payload["confidence"], "insufficient_evidence")
            fn_payload = search_tool.func(query="quy định không tồn tại")
            self.assertTrue(fn_payload["abstain"])
            self.assertEqual(fn_payload["reason"], "insufficient_evidence")

            workflow_result = integration_google_adk.run_google_adk_workflow(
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

    def test_google_adk_citation_guard_fails_closed(self) -> None:
        for bad_verdict in ("not_found", "expired", "contradicted", "partially_supported"):
            server = integration_google_adk._start_offline_mock_server(verdict=bad_verdict)
            try:
                port = server.server_address[1]
                client = DosLawClient(
                    api_key=integration_google_adk.OFFLINE_DEMO_API_KEY,
                    base_url=f"http://127.0.0.1:{port}",
                    max_retries=0,
                )
                tools, _ = integration_google_adk.build_google_adk_law_tools(
                    client, include_paid=False, prefer_google_adk=False
                )
                by_name = {t.name: t for t in tools}
                with self.assertRaises(RuntimeError) as ctx:
                    integration_google_adk.verify_citations_guard(
                        by_name,
                        claim_text="Test claim",
                        cited_doc_number="123/2020/NĐ-CP",
                        as_of_date="2025-12-31",
                    )
                self.assertIn(bad_verdict, str(ctx.exception))

                with self.assertRaises(RuntimeError):
                    integration_google_adk.run_google_adk_workflow(
                        client, mode="offline", include_paid=False
                    )
            finally:
                server.shutdown()
                server.server_close()

        _assert_validate_citation_verdict_contract(
            self, integration_google_adk.validate_citation_verdict
        )

        partial_server = integration_google_adk._start_offline_mock_server(
            verdict="partially_supported"
        )
        try:
            port = partial_server.server_address[1]
            client = DosLawClient(
                api_key=integration_google_adk.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            tools, _ = integration_google_adk.build_google_adk_law_tools(
                client, include_paid=False, prefer_google_adk=False
            )
            by_name = {t.name: t for t in tools}
            allowed_partial = integration_google_adk.verify_citations_guard(
                by_name,
                claim_text="Test claim",
                cited_doc_number="123/2020/NĐ-CP",
                as_of_date="2025-12-31",
                allow_partial=True,
            )
            self.assertEqual(allowed_partial["verdict"], "partially_supported")
        finally:
            partial_server.shutdown()
            partial_server.server_close()

    def test_google_adk_hs_tthc_22_tools_offline_mocks_and_disclaimer_guard(self) -> None:
        self.assertEqual(
            len(
                set(integration_google_adk.KNOWLEDGE_RESEARCHER_TOOLS)
                | set(integration_google_adk.CITATION_VERIFIER_TOOLS)
            ),
            17,
        )
        for tool_name in (
            "search_hs_codes",
            "get_hs_tariff",
            "search_procedures",
            "get_procedure",
        ):
            self.assertIn(tool_name, integration_google_adk.KNOWLEDGE_RESEARCHER_TOOLS)

        result = integration_google_adk.run_offline_demo()
        self.assertIn("disclaimer", result)
        self.assertIn("not legal advice", result["disclaimer"]["en"].lower())
        self.assertIn("không phải tư vấn pháp lý", result["disclaimer"]["vi"].lower())

        with self.assertRaises(RuntimeError):
            integration_google_adk.assert_non_professional_advice_disclaimer(
                {"en": "not advice", "vi": ""}
            )

        server = integration_google_adk._start_offline_mock_server()
        try:
            port = server.server_address[1]
            client = DosLawClient(
                api_key=integration_google_adk.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            )
            tools, _ = integration_google_adk.build_google_adk_law_tools(
                client, include_paid=False, prefer_google_adk=False
            )
            by_name = {t.name: t for t in tools}

            hs_search = by_name["search_hs_codes"].run(
                query="máy tính xách tay", chapter="84"
            )
            self.assertEqual(hs_search["total"], 1)
            self.assertEqual(hs_search["items"][0]["code"], "84713020")

            hs_detail = by_name["get_hs_tariff"].run(
                hs_code="84713020", regime="EVFTA"
            )
            self.assertEqual(hs_detail["code"], "84713020")
            self.assertEqual(hs_detail["best_fta_regime"], "EVFTA")

            proc_search = by_name["search_procedures"].run(
                q="đăng ký doanh nghiệp", level="province"
            )
            self.assertEqual(proc_search["items"][0]["procedure_code"], "2.002043.H26")

            proc_detail = by_name["get_procedure"].run(
                code_or_slug="2.002043.H26", as_of_date="2025-12-31"
            )
            self.assertEqual(proc_detail["procedure_code"], "2.002043.H26")
            self.assertEqual(proc_detail["legal_bases"][0]["doc_number"], "01/2021/NĐ-CP")
        finally:
            server.shutdown()
            server.server_close()

    def test_google_adk_cli_offline_env_flags_and_missing_key_clean_exit(self) -> None:
        _assert_cli_offline_env_and_missing_key(
            self,
            script=EXAMPLES_PYTHON_DIR / "integration_google_adk.py",
            expected_tools_header="Google ADK Tools (22):",
            expected_verdict_line="Citation verdict: supported",
        )


class PydanticAiIntegrationTests(unittest.IsolatedAsyncioTestCase):
    async def test_builds_pydantic_ai_tools_and_enforces_filters(self) -> None:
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
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        free_tools, backend = integration_pydantic_ai.build_pydantic_ai_law_tools(
            include_paid=False, prefer_pydantic_ai=False
        )
        self.assertIn("PydanticAiLawTool", backend)
        self.assertEqual(len(free_tools), 17)
        self.assertTrue(all(t.takes_ctx is True for t in free_tools))
        self.assertEqual(
            [t.name for t in free_tools],
            [d["name"] for d in get_law_tool_definitions(include_paid=False)],
        )

        read_only_tools, _ = integration_pydantic_ai.build_pydantic_ai_law_tools(
            include_paid=True, read_only_only=True, prefer_pydantic_ai=False
        )
        self.assertEqual(len(read_only_tools), 21)
        self.assertNotIn("subscribe_changes", [t.name for t in read_only_tools])

        toolset = integration_pydantic_ai.build_pydantic_ai_law_toolset(
            include_paid=True, prefer_pydantic_ai=False
        )
        self.assertEqual(len(toolset), 22)
        subscribe = toolset.by_name()["subscribe_changes"]
        self.assertNotIn(
            "tenant_org_id", subscribe.parameters_json_schema["properties"]
        )
        sig = inspect.signature(subscribe.function)
        self.assertEqual(
            list(sig.parameters),
            [
                "ctx",
                "domains",
                "doc_uris",
                "entity_profile_id",
                "webhook_url",
                "subscription_scope",
                "delivery_mode",
            ],
        )
        self.assertNotIn("tenant_org_id", sig.parameters)
        self.assertEqual(sig.parameters["domains"].annotation, list[str] | None)
        self.assertEqual(sig.parameters["doc_uris"].annotation, Optional[list[str]])
        with self.assertRaises(TypeError):
            await subscribe.function(
                object(),
                domains=["tax"],
                webhook_url="https://example.com/hook",
                tenant_org_id="must-not-be-accepted",
            )

        async with AsyncDosLawClient("dos_sk_pydantic_test", transport=transport) as client:
            ctx = integration_pydantic_ai.PydanticAiRunContext(
                deps=integration_pydantic_ai.DosLawDeps(client=client, include_paid=True)
            )
            await subscribe.run(
                ctx,
                {
                    "domains": ["tax"],
                    "webhook_url": "https://example.com/hook",
                    "tenant_org_id": "must-be-stripped",
                },
            )
            self.assertEqual(len(captured), 1)
            self.assertEqual(captured[0][1], "/v1/law/watch/subscriptions")
            self.assertNotIn("tenant_org_id", captured[0][2] or {})

    async def test_upgrades_to_pydantic_ai_tool_and_runs_workflow(self) -> None:
        pydantic_ai_mod = types.ModuleType("pydantic_ai")
        pydantic_ai_tools_mod = types.ModuleType("pydantic_ai.tools")

        class _FakeRunContext:
            def __class_getitem__(cls, item: Any) -> Any:
                return types.GenericAlias(cls, (item,))

        class _FakePydanticTool:
            def __init__(
                self,
                function: Any,
                *,
                takes_ctx: bool = False,
                name: str | None = None,
                description: str | None = None,
            ) -> None:
                self.function = function
                self.takes_ctx = takes_ctx
                self.name = name or function.__name__
                self.description = description or (function.__doc__ or "")
                self.signature = inspect.signature(function)
                if takes_ctx:
                    params = list(self.signature.parameters.values())
                    first_ann = params[0].annotation if params else None
                    if not (
                        first_ann is _FakeRunContext
                        or get_origin(first_ann) is _FakeRunContext
                    ):
                        raise RuntimeError(
                            "First parameter of tools that take context must be annotated with RunContext[...]"
                        )

            async def run(
                self, message: Any, run_context: Any, extra: Any
            ) -> Any:
                raise AssertionError(
                    "Real pydantic_ai.Tool.run has an incompatible signature and must not be called"
                )

        pydantic_ai_mod.RunContext = _FakeRunContext  # type: ignore[attr-defined]
        pydantic_ai_mod.Tool = _FakePydanticTool  # type: ignore[attr-defined]
        pydantic_ai_tools_mod.RunContext = _FakeRunContext  # type: ignore[attr-defined]
        pydantic_ai_tools_mod.Tool = _FakePydanticTool  # type: ignore[attr-defined]
        pydantic_ai_mod.tools = pydantic_ai_tools_mod  # type: ignore[attr-defined]

        server = integration_pydantic_ai._start_offline_mock_server()
        try:
            port = server.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_pydantic_ai.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                with _fake_framework_modules(
                    package_names=("pydantic_ai",),
                    modules={
                        "pydantic_ai": pydantic_ai_mod,
                        "pydantic_ai.tools": pydantic_ai_tools_mod,
                    },
                ):
                    tools, backend = integration_pydantic_ai.build_pydantic_ai_law_tools(
                        include_paid=False, prefer_pydantic_ai=True
                    )
                    self.assertEqual(backend, "pydantic_ai.Tool")
                    self.assertTrue(all(isinstance(t, _FakePydanticTool) for t in tools))
                    search_tool = next(t for t in tools if t.name == "search_laws")
                    self.assertTrue(search_tool.takes_ctx)
                    self.assertEqual(
                        list(search_tool.signature.parameters)[:2], ["ctx", "query"]
                    )
                    self.assertEqual(
                        get_origin(search_tool.signature.parameters["ctx"].annotation),
                        _FakeRunContext,
                    )
                    self.assertEqual(
                        search_tool.signature.parameters["domains"].annotation,
                        Optional[list[str]],
                    )

                    ctx = integration_pydantic_ai.PydanticAiRunContext(
                        deps=integration_pydantic_ai.DosLawDeps(client=client)
                    )
                    raw_out = await search_tool.function(ctx, query="hóa đơn điện tử")
                    self.assertEqual(json.loads(raw_out)["confidence"], "high")

                    workflow_res = await integration_pydantic_ai.run_pydantic_ai_workflow(
                        client, mode="offline", include_paid=True
                    )
                    self.assertIsInstance(
                        workflow_res, integration_pydantic_ai.StructuredLegalAnswer
                    )
                    self.assertEqual(workflow_res.backend, "pydantic_ai.Tool")
                    self.assertEqual(len(workflow_res.tool_names), 22)
                    self.assertFalse(workflow_res.paid_tool_blocked)
                    self.assertEqual(workflow_res.citations[0].citation_verdict, "supported")

                # Verify fallback import path (`pydantic_ai.tools.Tool` & `pydantic_ai.tools.RunContext`).
                pydantic_ai_sub_only = types.ModuleType("pydantic_ai")
                pydantic_ai_sub_only.tools = pydantic_ai_tools_mod  # type: ignore[attr-defined]
                with _fake_framework_modules(
                    package_names=("pydantic_ai",),
                    modules={
                        "pydantic_ai": pydantic_ai_sub_only,
                        "pydantic_ai.tools": pydantic_ai_tools_mod,
                    },
                ):
                    sub_tools, sub_backend = (
                        integration_pydantic_ai.build_pydantic_ai_law_tools(
                            include_paid=False, prefer_pydantic_ai=True
                        )
                    )
                    self.assertEqual(sub_backend, "pydantic_ai.Tool")
                    self.assertTrue(all(isinstance(t, _FakePydanticTool) for t in sub_tools))

                # Verify graceful fallback when `pydantic_ai` spec exists without importable Tool.
                with _fake_framework_modules(
                    package_names=("pydantic_ai",),
                    modules={"pydantic_ai": types.ModuleType("pydantic_ai")},
                ):
                    fb_tools, fb_backend = (
                        integration_pydantic_ai.build_pydantic_ai_law_tools(
                            include_paid=False, prefer_pydantic_ai=True
                        )
                    )
                    self.assertIn("PydanticAiLawTool", fb_backend)
                    self.assertTrue(
                        all(
                            isinstance(t, integration_pydantic_ai.PydanticAiLawTool)
                            for t in fb_tools
                        )
                    )
        finally:
            server.shutdown()
            server.server_close()

    async def test_pydantic_ai_callable_preserves_falsy_args_and_handles_malformed_evidence(self) -> None:
        captured_bodies: list[dict[str, Any]] = []

        async def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            del method, headers, timeout
            if body:
                captured_bodies.append(json.loads(body.decode("utf-8")))
            path = urllib.parse.urlparse(url).path
            if path.endswith("/search"):
                payload: Any = {
                    "query_as_of_date": "2025-12-31",
                    "answer_mode": "knowledge",
                    "confidence": "high",
                    "evidence": ["not-a-mapping"],
                    "wiki_context": [],
                    "warnings": [],
                }
            else:
                payload = {"topic": "e-invoice", "include_stale": False}
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(payload).encode("utf-8"),
            )

        async with AsyncDosLawClient("dos_sk_pydantic_test", transport=transport) as client:
            tools, _ = integration_pydantic_ai.build_pydantic_ai_law_tools(
                include_paid=False, prefer_pydantic_ai=False
            )
            wiki_tool = next(t for t in tools if t.name == "get_wiki_topic")
            ctx = integration_pydantic_ai.PydanticAiRunContext(
                deps=integration_pydantic_ai.DosLawDeps(client=client)
            )
            wiki_res = json.loads(
                await wiki_tool.function(ctx, slug_or_query="e-invoice", include_stale=False)
            )
            self.assertFalse(wiki_res["include_stale"])
            self.assertIn("include_stale", captured_bodies[-1])
            self.assertIs(captured_bodies[-1]["include_stale"], False)

            abstained = await integration_pydantic_ai.run_pydantic_ai_workflow(
                client, mode="offline", include_paid=False
            )
            self.assertTrue(abstained.abstained)
            self.assertEqual(abstained.confidence, "insufficient_evidence")
            self.assertEqual(abstained.citations, ())

    async def test_pydantic_ai_abstains_on_non_effective_status_and_allows_amended(self) -> None:
        for bad_status in ("expired", "not_yet_effective"):
            server = integration_pydantic_ai._start_offline_mock_server(
                effectiveness_status=bad_status
            )
            try:
                port = server.server_address[1]
                async with AsyncDosLawClient(
                    api_key=integration_pydantic_ai.OFFLINE_DEMO_API_KEY,
                    base_url=f"http://127.0.0.1:{port}",
                    max_retries=0,
                ) as client:
                    res = await integration_pydantic_ai.run_pydantic_ai_workflow(
                        client, mode="offline", include_paid=False
                    )
                    self.assertTrue(res.abstained)
                    self.assertEqual(res.citations, ())
                    self.assertIn(f"effectiveness_status={bad_status}", res.answer)
            finally:
                server.shutdown()
                server.server_close()

        amended_server = integration_pydantic_ai._start_offline_mock_server(
            effectiveness_status="amended"
        )
        try:
            port = amended_server.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_pydantic_ai.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                res = await integration_pydantic_ai.run_pydantic_ai_workflow(
                    client, mode="offline", include_paid=False
                )
                self.assertFalse(res.abstained)
                self.assertEqual(res.citations[0].effectiveness_status, "amended")
                self.assertEqual(res.citations[0].citation_verdict, "supported")
        finally:
            amended_server.shutdown()
            amended_server.server_close()

    async def test_pydantic_ai_reads_canonical_get_article_evidence_pack(self) -> None:
        distinct_excerpt = (
            "Điều 11 Nghị định 123/2020/NĐ-CP (canonical get_article excerpt)."
        )

        async def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            del method, headers, body, timeout
            path = urllib.parse.urlparse(url).path
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    _mock_law_payload_for_path(path, distinct_excerpt),
                    ensure_ascii=False,
                ).encode("utf-8"),
            )

        async with AsyncDosLawClient("dos_sk_pydantic_test", transport=transport) as client:
            res = await integration_pydantic_ai.run_pydantic_ai_workflow(
                client, mode="offline", include_paid=False
            )
            self.assertEqual(res.citations[0].excerpt, distinct_excerpt)
            self.assertIn(distinct_excerpt, res.answer)

    async def test_pydantic_ai_tool_input_variants_and_rejection(self) -> None:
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

        async with AsyncDosLawClient("dos_sk_pydantic_test", transport=transport) as client:
            tools, _ = integration_pydantic_ai.build_pydantic_ai_law_tools(
                include_paid=False, prefer_pydantic_ai=False
            )
            search_tool = next(t for t in tools if t.name == "search_laws")
            ctx = integration_pydantic_ai.PydanticAiRunContext(
                deps=integration_pydantic_ai.DosLawDeps(client=client)
            )

            self.assertEqual(
                json.loads(await search_tool.run(ctx, query="hóa đơn"))["confidence"],
                "high",
            )
            self.assertEqual(
                json.loads(await search_tool.run(ctx, {"query": "hóa đơn"}))["confidence"],
                "high",
            )
            self.assertEqual(
                json.loads(await search_tool.run(ctx, '{"query": "hóa đơn"}'))["confidence"],
                "high",
            )
            self.assertEqual(
                json.loads(await search_tool(ctx, query="hóa đơn"))["confidence"],
                "high",
            )
            self.assertEqual(
                json.loads(await search_tool.function(ctx, query="hóa đơn"))["confidence"],
                "high",
            )

            with self.assertRaises(ValueError):
                await search_tool.run(ctx, "[]")
            with self.assertRaises(ValueError):
                await search_tool.run(object(), query="hóa đơn")

    async def test_pydantic_ai_offline_structured_workflow(self) -> None:
        result = await integration_pydantic_ai.run_offline_demo()
        self.assertIsInstance(result, integration_pydantic_ai.StructuredLegalAnswer)
        self.assertEqual(result.mode, "offline")
        self.assertEqual(len(result.tool_names), 17)
        self.assertEqual(result.as_of_date, "2025-12-31")
        self.assertFalse(result.abstained)
        self.assertEqual(result.confidence, "high")
        self.assertEqual(len(result.citations), 1)
        top = result.citations[0]
        self.assertEqual(top.doc_number, "123/2020/NĐ-CP")
        self.assertEqual(top.node_uri, "vn/nd/2020/123-nd-cp/art-11")
        self.assertEqual(top.effectiveness_status, "effective")
        self.assertEqual(top.citation_verdict, "supported")
        self.assertTrue(result.paid_tool_blocked)
        self.assertIn("123/2020/NĐ-CP", result.answer)

        as_dict = result.to_dict()
        self.assertEqual(as_dict["citations"][0]["citation_verdict"], "supported")

    async def test_pydantic_ai_abstains_on_insufficient_evidence(self) -> None:
        server = integration_pydantic_ai._start_offline_mock_server(
            confidence="insufficient_evidence"
        )
        try:
            port = server.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_pydantic_ai.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                tools, _ = integration_pydantic_ai.build_pydantic_ai_law_tools(
                    include_paid=False, prefer_pydantic_ai=False
                )
                search_tool = next(t for t in tools if t.name == "search_laws")
                ctx = integration_pydantic_ai.PydanticAiRunContext(
                    deps=integration_pydantic_ai.DosLawDeps(client=client)
                )
                tool_payload = json.loads(
                    await search_tool.run(ctx, query="quy định không tồn tại")
                )
                self.assertTrue(tool_payload["abstain"])
                self.assertEqual(tool_payload["reason"], "insufficient_evidence")
                self.assertEqual(tool_payload["confidence"], "insufficient_evidence")
                fn_payload = json.loads(
                    await search_tool.function(ctx, query="quy định không tồn tại")
                )
                self.assertTrue(fn_payload["abstain"])
                self.assertEqual(fn_payload["reason"], "insufficient_evidence")

                workflow_result = await integration_pydantic_ai.run_pydantic_ai_workflow(
                    client, mode="offline", include_paid=False
                )
                self.assertTrue(workflow_result.abstained)
                self.assertEqual(workflow_result.confidence, "insufficient_evidence")
                self.assertEqual(workflow_result.citations, ())
                self.assertTrue(workflow_result.paid_tool_blocked)
                self.assertIn("insufficient_evidence", workflow_result.answer)
        finally:
            server.shutdown()
            server.server_close()

    async def test_pydantic_ai_citation_guard_fails_closed(self) -> None:
        for bad_verdict in ("not_found", "expired", "contradicted", "partially_supported"):
            server = integration_pydantic_ai._start_offline_mock_server(verdict=bad_verdict)
            try:
                port = server.server_address[1]
                async with AsyncDosLawClient(
                    api_key=integration_pydantic_ai.OFFLINE_DEMO_API_KEY,
                    base_url=f"http://127.0.0.1:{port}",
                    max_retries=0,
                ) as client:
                    tools, _ = integration_pydantic_ai.build_pydantic_ai_law_tools(
                        include_paid=False, prefer_pydantic_ai=False
                    )
                    by_name = {t.name: t for t in tools}
                    ctx = integration_pydantic_ai.PydanticAiRunContext(
                        deps=integration_pydantic_ai.DosLawDeps(client=client)
                    )
                    with self.assertRaises(RuntimeError) as ctx_err:
                        await integration_pydantic_ai.async_verify_citations_guard(
                            by_name,
                            ctx,
                            claim_text="Test claim",
                            cited_doc_number="123/2020/NĐ-CP",
                            as_of_date="2025-12-31",
                        )
                    self.assertIn(bad_verdict, str(ctx_err.exception))

                    with self.assertRaises(RuntimeError):
                        await integration_pydantic_ai.run_pydantic_ai_workflow(
                            client, mode="offline", include_paid=False
                        )
            finally:
                server.shutdown()
                server.server_close()

        _assert_validate_citation_verdict_contract(
            self, integration_pydantic_ai.validate_citation_verdict
        )

        partial_server = integration_pydantic_ai._start_offline_mock_server(
            verdict="partially_supported"
        )
        try:
            port = partial_server.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_pydantic_ai.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                tools, _ = integration_pydantic_ai.build_pydantic_ai_law_tools(
                    include_paid=False, prefer_pydantic_ai=False
                )
                by_name = {t.name: t for t in tools}
                ctx = integration_pydantic_ai.PydanticAiRunContext(
                    deps=integration_pydantic_ai.DosLawDeps(client=client)
                )
                allowed_partial = await integration_pydantic_ai.async_verify_citations_guard(
                    by_name,
                    ctx,
                    claim_text="Test claim",
                    cited_doc_number="123/2020/NĐ-CP",
                    as_of_date="2025-12-31",
                    allow_partial=True,
                )
                self.assertEqual(allowed_partial["verdict"], "partially_supported")
        finally:
            partial_server.shutdown()
            partial_server.server_close()

        # Structured output guard allows clean abstention and optional allow_partial=True,
        # while failing closed on missing, blank, or unverified citations.
        clean_abstention = integration_pydantic_ai.StructuredLegalAnswer(
            mode="offline",
            backend="test",
            as_of_date="2025-12-31",
            abstained=True,
            confidence="insufficient_evidence",
            answer="Abstained",
            citations=(),
            warnings=(),
            paid_tool_blocked=True,
            tool_names=(),
        )
        self.assertTrue(
            integration_pydantic_ai.assert_structured_answer_grounded(clean_abstention).abstained
        )
        partial_citation = integration_pydantic_ai.VerifiedLegalCitation(
            doc_number="123/2020/NĐ-CP",
            node_uri="vn/nd/2020/123-nd-cp/art-11",
            version_id="v1",
            effectiveness_status="effective",
            citation_verdict="partially_supported",
            official_url="https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
            excerpt="Excerpt",
        )
        partial_output = integration_pydantic_ai.StructuredLegalAnswer(
            mode="offline",
            backend="test",
            as_of_date="2025-12-31",
            abstained=False,
            confidence="medium",
            answer="Partially supported",
            citations=(partial_citation,),
            warnings=(),
            paid_tool_blocked=True,
            tool_names=(),
        )
        with self.assertRaises(RuntimeError):
            integration_pydantic_ai.assert_structured_answer_grounded(partial_output)
        self.assertFalse(
            integration_pydantic_ai.assert_structured_answer_grounded(
                partial_output, allow_partial=True
            ).abstained
        )

        unverified_citation = integration_pydantic_ai.VerifiedLegalCitation(
            doc_number="123/2020/NĐ-CP",
            node_uri="vn/nd/2020/123-nd-cp/art-11",
            version_id="v1",
            effectiveness_status="effective",
            citation_verdict="contradicted",
            official_url="https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
            excerpt="Excerpt",
        )
        blank_excerpt_citation = integration_pydantic_ai.VerifiedLegalCitation(
            doc_number="123/2020/NĐ-CP",
            node_uri="vn/nd/2020/123-nd-cp/art-11",
            version_id="v1",
            effectiveness_status="effective",
            citation_verdict="supported",
            official_url="https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
            excerpt="   ",
        )
        blank_doc_citation = integration_pydantic_ai.VerifiedLegalCitation(
            doc_number="  ",
            node_uri="vn/nd/2020/123-nd-cp/art-11",
            version_id="v1",
            effectiveness_status="effective",
            citation_verdict="supported",
            official_url="https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
            excerpt="Excerpt",
        )
        for bad_output in (
            integration_pydantic_ai.StructuredLegalAnswer(
                mode="offline",
                backend="test",
                as_of_date="2025-12-31",
                abstained=False,
                confidence="high",
                answer="Missing citations",
                citations=(),
                warnings=(),
                paid_tool_blocked=True,
                tool_names=(),
            ),
            integration_pydantic_ai.StructuredLegalAnswer(
                mode="offline",
                backend="test",
                as_of_date="2025-12-31",
                abstained=False,
                confidence="insufficient_evidence",
                answer="Insufficient evidence cannot be non-abstained",
                citations=(partial_citation,),
                warnings=(),
                paid_tool_blocked=True,
                tool_names=(),
            ),
            integration_pydantic_ai.StructuredLegalAnswer(
                mode="offline",
                backend="test",
                as_of_date="2025-12-31",
                abstained=False,
                confidence="high",
                answer="Unverified citation",
                citations=(unverified_citation,),
                warnings=(),
                paid_tool_blocked=True,
                tool_names=(),
            ),
            integration_pydantic_ai.StructuredLegalAnswer(
                mode="offline",
                backend="test",
                as_of_date="2025-12-31",
                abstained=False,
                confidence="high",
                answer="Blank excerpt",
                citations=(blank_excerpt_citation,),
                warnings=(),
                paid_tool_blocked=True,
                tool_names=(),
            ),
            integration_pydantic_ai.StructuredLegalAnswer(
                mode="offline",
                backend="test",
                as_of_date="2025-12-31",
                abstained=False,
                confidence="high",
                answer="Blank doc_number",
                citations=(blank_doc_citation,),
                warnings=(),
                paid_tool_blocked=True,
                tool_names=(),
            ),
            integration_pydantic_ai.StructuredLegalAnswer(
                mode="offline",
                backend="test",
                as_of_date="2025-12-31",
                abstained=True,
                confidence="insufficient_evidence",
                answer="Abstained with stray citation",
                citations=(unverified_citation,),
                warnings=(),
                paid_tool_blocked=True,
                tool_names=(),
            ),
        ):
            with self.assertRaises(RuntimeError):
                integration_pydantic_ai.assert_structured_answer_grounded(bad_output)

    async def test_pydantic_ai_hs_tthc_22_tools_offline_mocks_and_disclaimer_guard(
        self,
    ) -> None:
        result = await integration_pydantic_ai.run_offline_demo()
        self.assertIn("not legal advice", result.disclaimer_en.lower())
        self.assertIn("không phải tư vấn pháp lý", result.disclaimer_vi.lower())

        missing_disclaimer = integration_pydantic_ai.StructuredLegalAnswer(
            mode="offline",
            backend="zero-dep",
            as_of_date="2025-12-31",
            abstained=True,
            confidence="insufficient_evidence",
            answer="Abstained",
            citations=(),
            warnings=(),
            paid_tool_blocked=True,
            tool_names=(),
            disclaimer_en="",
            disclaimer_vi="",
        )
        with self.assertRaises(RuntimeError):
            integration_pydantic_ai.assert_structured_answer_grounded(missing_disclaimer)

        server = integration_pydantic_ai._start_offline_mock_server()
        try:
            port = server.server_address[1]
            async with AsyncDosLawClient(
                api_key=integration_pydantic_ai.OFFLINE_DEMO_API_KEY,
                base_url=f"http://127.0.0.1:{port}",
                max_retries=0,
            ) as client:
                tools, _ = integration_pydantic_ai.build_pydantic_ai_law_tools(
                    include_paid=False, prefer_pydantic_ai=False
                )
                by_name = {t.name: t for t in tools}
                ctx = integration_pydantic_ai.PydanticAiRunContext(
                    deps=integration_pydantic_ai.DosLawDeps(client=client)
                )

                hs_search = json.loads(
                    await by_name["search_hs_codes"].run(
                        ctx, query="máy tính xách tay", chapter="84"
                    )
                )
                self.assertEqual(hs_search["total"], 1)
                self.assertEqual(hs_search["items"][0]["code"], "84713020")

                hs_detail = json.loads(
                    await by_name["get_hs_tariff"].run(
                        ctx, hs_code="84713020", regime="EVFTA"
                    )
                )
                self.assertEqual(hs_detail["code"], "84713020")
                self.assertEqual(hs_detail["best_fta_regime"], "EVFTA")

                proc_search = json.loads(
                    await by_name["search_procedures"].run(
                        ctx, q="đăng ký doanh nghiệp", level="province"
                    )
                )
                self.assertEqual(
                    proc_search["items"][0]["procedure_code"], "2.002043.H26"
                )

                proc_detail = json.loads(
                    await by_name["get_procedure"].run(
                        ctx, code_or_slug="2.002043.H26", as_of_date="2025-12-31"
                    )
                )
                self.assertEqual(proc_detail["procedure_code"], "2.002043.H26")
                self.assertEqual(
                    proc_detail["legal_bases"][0]["doc_number"], "01/2021/NĐ-CP"
                )
        finally:
            server.shutdown()
            server.server_close()

    def test_pydantic_ai_cli_offline_env_flags_and_missing_key_clean_exit(self) -> None:
        _assert_cli_offline_env_and_missing_key(
            self,
            script=EXAMPLES_PYTHON_DIR / "integration_pydantic_ai.py",
            expected_tools_header="PydanticAI Tools (22):",
            expected_verdict_line="Citation verdict: supported",
        )


class BilingualAdkPydanticDocsTests(unittest.TestCase):
    def test_bilingual_guides_endpoints_safety_links_and_python_syntax(self) -> None:
        expected_pairs = [
            (
                REPO_ROOT / "docs/integrations/google-adk.md",
                "../vi/integrations-google-adk.md",
                "examples/python/integration_google_adk.py",
            ),
            (
                REPO_ROOT / "docs/vi/integrations-google-adk.md",
                "../integrations/google-adk.md",
                "examples/python/integration_google_adk.py",
            ),
            (
                REPO_ROOT / "docs/integrations/pydantic-ai.md",
                "../vi/integrations-pydantic-ai.md",
                "examples/python/integration_pydantic_ai.py",
            ),
            (
                REPO_ROOT / "docs/vi/integrations-pydantic-ai.md",
                "../integrations/pydantic-ai.md",
                "examples/python/integration_pydantic_ai.py",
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
            self.assertGreaterEqual(
                len(py_blocks), 2, f"Expected Python examples in {doc_path}"
            )
            for idx, block in enumerate(py_blocks):
                ast.parse(block, filename=f"{doc_path.name}#block-{idx + 1}")


if __name__ == "__main__":
    unittest.main()
