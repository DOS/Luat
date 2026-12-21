# Microsoft AutoGen v0.4+ Integration (`dos-law` Async + `McpWorkbench`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](../vi/integrations-autogen.md)

Orchestrate multi-agent Vietnamese legal research, citation verification, and compliance auditing with **Microsoft AutoGen v0.4+** (`autogen-agentchat` + `autogen-ext[mcp]`) and **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`, `MCP 2025-03-26`).

---

## 1. Zero-Dependency 18-Tool AutoGen v0.4+ Multi-Agent Starter (`examples/python/integration_autogen.py`)

[`examples/python/integration_autogen.py`](../../examples/python/integration_autogen.py) wires `AsyncDosLawClient`, `get_law_tool_definitions`, and `async_execute_law_tool` into AutoGen v0.4+ `FunctionTool`-compatible async wrappers (`AutoGenLawTool` / `AutoGenLawToolkit`, auto-upgrading to `autogen_core.tools.FunctionTool` when `autogen-core` is installed) and a **3-role Vietnamese Legal Research & Compliance Team** (`AutoGenLegalTeam`):

1. **`ResearcherAgent` (`RESEARCHER_TOOLS`):** Point-in-time `search_laws`, `get_article`, `get_law_as_of`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`, `search_precedents`, `get_precedent` — enforces `separate_vbhn_references` and `validate_precedent_source_url` (`https://anle.toaan.gov.vn/`).
2. **`CitationVerifierAgent` (`CITATION_VERIFIER_TOOLS`):** Concurrent `check_effectiveness` + `verify_citation` via `validate_citation_verdict` and strict official host verification (`validate_official_legal_url` on `.gov.vn`, `vbpl.vn`, `quochoi.vn`).
3. **`RiskAndTemplateAuditorAgent` (`RISK_AND_TEMPLATE_AUDITOR_TOOLS`):** Official & curated template auditing (`validate_template_reference` for `proc:`, `app:`, `curated:<slug>`), optional Paid checks (`check_obligations`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`), and explicit owner-approval gating on `subscribe_changes`.

The union of the 3 roles covers all **20 canonical MCP tools** (**15 Free read-only + 5 Paid**: `17` read-only + `1` write `subscribe_changes`).

Run immediately with `--offline` (or `DOS_OFFLINE=1`, zero external dependencies or API keys) or live against `https://api.dos.ai/v1/law`:

```bash
# Self-contained offline loopback demo (Python 3.11+ stdlib + dos-law only)
PYTHONPATH=sdks/python/src python3 examples/python/integration_autogen.py --offline

# Live mode against https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_autogen.py
```

---

## 2. Building the 3-Role `AutoGenLegalTeam` (`AutoGenLawToolkit`)

Use `build_autogen_law_toolkit` and `run_autogen_legal_team` (with fail-closed termination signals `APPROVE`, `HOLD`, `REFUSE` verified by `assert_team_result_safe`):

```python
import asyncio
import os
from dos_law import AsyncDosLawClient
from examples.python.integration_autogen import (
    AutoGenLegalTeam,
    assert_team_result_safe,
    build_autogen_law_toolkit,
    run_autogen_legal_team,
)


async def main() -> None:
    async with AsyncDosLawClient(
        api_key=os.environ["DOS_API_KEY"],
        base_url=os.environ.get("DOS_LAW_BASE_URL", "https://api.dos.ai/v1/law"),
    ) as client:
        # 15 Free read-only tools (pass include_paid=True, read_only_only=True for 19 read-only)
        toolkit = build_autogen_law_toolkit(
            client,
            include_paid=False,
            read_only_only=True,
            allow_subscribe_changes=False,
        )
        team = AutoGenLegalTeam(toolkit)

        # Or invoke the full 3-agent handoff workflow directly:
        result = await run_autogen_legal_team(
            client,
            mode="live",
            include_paid=False,
            query="hóa đơn điện tử khởi tạo từ máy tính tiền",
            as_of_date="2025-12-31",
        )
        assert_team_result_safe(result)
        print(result.termination_signal, result.confidence, len(result.citations))


asyncio.run(main())
```

> **Note:** When importing `examples.python.integration_autogen`, include the repository root on `PYTHONPATH` (for example `PYTHONPATH=.:sdks/python/src`), or copy the module into your project.

---

## 3. Streamable HTTP MCP via `McpWorkbench` (`autogen-ext[mcp]`)

Use [`connectors/agent-frameworks/autogen-mcp-workbench.json`](../../connectors/agent-frameworks/autogen-mcp-workbench.json) or `build_autogen_mcp_workbench_config()` to connect AutoGen v0.4+ `McpWorkbench` (`StreamableHttpServerParams`) directly to `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`):

```bash
pip install "autogen-agentchat>=0.4" "autogen-ext[mcp]>=0.4"
```

```python
import asyncio
import json
import os
from pathlib import Path
from autogen_ext.tools.mcp import McpWorkbench, StreamableHttpServerParams

cfg = json.loads(
    Path("connectors/agent-frameworks/autogen-mcp-workbench.json").read_text(encoding="utf-8")
)
params_cfg = cfg["workbench"]["server_params"]
params_cfg["headers"]["Authorization"] = f"Bearer {os.environ['DOS_API_KEY']}"

server_params = StreamableHttpServerParams(
    url=params_cfg["url"],
    headers=params_cfg["headers"],
    timeout=params_cfg["timeout"],
    sse_read_timeout=params_cfg["sse_read_timeout"],
    terminate_on_close=params_cfg["terminate_on_close"],
)


async def main() -> None:
    require_approval = set(cfg["approval_policy"]["require_approval_tools"])
    async with McpWorkbench(server_params) as workbench:
        tools = await workbench.list_tools()
        # Fail-closed default: 19 read-only tools auto-exposed; gate `subscribe_changes` behind human approval
        safe_tools = [t for t in tools if t["name"] not in require_approval]
        print(f"Loaded {len(safe_tools)} auto-approved tools; gated {len(tools) - len(safe_tools)} write tool(s)")


asyncio.run(main())
```

---

## 4. Safety Split & Termination Signals

- **Tool Partition:** **15 Free read-only** (`include_paid=False`) · **19 read-only** (`include_paid=True, read_only_only=True`) · **20 Full** (`include_paid=True, read_only_only=False`).
- **Fail-Closed Termination Signals:** `AutoGenTeamResult.termination_signal` emits `APPROVE`, `HOLD`, or `REFUSE`. Any `insufficient_evidence`, failed `verify_citation`, or adverse vendor/invoice risk status fails closed to `HOLD` or `REFUSE` with zero unverified citations.
- **VBHN & Official Host Separation:** Non-operative `VBHN` consolidations are strictly separated from operative citations; precedents require `https://anle.toaan.gov.vn/`, and official templates/statutes require `.gov.vn`, `vbpl.vn`, or `quochoi.vn` (or `curated:<slug>`).
- **Human Approval on `subscribe_changes`:** Always requires `approval_callback` returning `True` or explicit `allow_subscribe_changes=True` after human confirmation. Tenant scope is strictly server-bound from `DOS_API_KEY`.

---

## Related Resources

- [AI Agent & Framework Integration Guides](./README.md)
- [Agent Frameworks MCP Config Pack (`connectors/agent-frameworks/README.md`)](../../connectors/agent-frameworks/README.md)
- [AutoGen v0.4+ Runnable Starter (`examples/python/integration_autogen.py`)](../../examples/python/integration_autogen.py)
- [Anti-Hallucination Citation Prompt Patterns](./citation-prompt-patterns.md)
- [Hướng dẫn AutoGen v0.4+ (Tiếng Việt)](../vi/integrations-autogen.md)
