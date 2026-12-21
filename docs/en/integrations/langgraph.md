# LangGraph Integration (`dos-law` + 20 MCP Tools)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](../vi/integrations-langgraph.md)

Build stateful, fail-closed Vietnamese legal agents with **LangGraph** (`langgraph` + `langchain-mcp-adapters`) and **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`, `MCP 2025-03-26`).

---

## 1. Zero-Dependency 18-Tool Stateful LangGraph Starter (`examples/python/integration_langgraph.py`)

[`examples/python/integration_langgraph.py`](../../examples/python/integration_langgraph.py) wraps all **20 canonical DOS Law MCP tools** (**15 Free read-only + 5 Paid**: `check_obligations`, `subscribe_changes`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`; **19 read-only + 1 write** `subscribe_changes`) via `dos_law.get_law_tool_definitions` and `dos_law.execute_law_tool`:

- Auto-upgrades to `langchain_core.tools.StructuredTool` and `langgraph.graph.StateGraph` when installed, while remaining 100% runnable on Python 3.11+ stdlib + `dos-law` with zero third-party dependencies (`LocalStateGraph` / `LangGraphLawTool`).
- Enforces **4 stateful legal nodes** (`research_laws_node` → `vbhn_and_risk_guard_node` → `precedents_and_templates_node` → `verify_citations_node`) with conditional fail-closed abstention and human-in-the-loop approval for `subscribe_changes`.

Run immediately with `--offline` (or `DOS_OFFLINE=1`, zero API key or extra packages) or live against `https://api.dos.ai/v1/law`:

```bash
# Self-contained offline loopback demo (Python 3.11+ stdlib + dos-law only)
PYTHONPATH=sdks/python/src python3 examples/python/integration_langgraph.py --offline

# Live mode against https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_langgraph.py
```

---

## 2. Stateful Multi-Node Legal Graph (`build_langgraph_workflow` & `LangGraphLegalState`)

Compile the typed `LangGraphLegalState` graph with `build_langgraph_workflow` or run the complete end-to-end flow with `run_langgraph_legal_workflow`:

```python
import os
from dos_law import DosLawClient
from examples.python.integration_langgraph import (
    build_langgraph_law_tools,
    build_langgraph_workflow,
    run_langgraph_legal_workflow,
)

with DosLawClient(
    api_key=os.environ["DOS_API_KEY"],
    base_url=os.environ.get("DOS_LAW_BASE_URL", "https://api.dos.ai/v1/law"),
) as client:
    # 15 Free read-only tools (or include_paid=True, read_only_only=True for 19 read-only)
    tools, tool_backend = build_langgraph_law_tools(
        client,
        include_paid=False,
        read_only_only=True,
    )

    # Compile StateGraph (auto-upgrades to langgraph.graph.StateGraph when installed)
    compiled_graph, meta = build_langgraph_workflow(
        client,
        include_paid=False,
        read_only_only=True,
    )

    # Run the stateful 4-node workflow with mandatory verify_citations_node gate
    final_state = run_langgraph_legal_workflow(
        client,
        mode="live",
        include_paid=False,
        query="hóa đơn điện tử khởi tạo từ máy tính tiền",
        domains=("tax", "e-invoices"),
        as_of_date="2025-12-31",
    )
    print(final_state["confidence"], final_state["citation_verdict"], final_state["top_citation"])
```

> **Note:** When importing `examples.python.integration_langgraph`, include the repository root on `PYTHONPATH` (for example `PYTHONPATH=.:sdks/python/src`), or copy the module into your application.

### Node Pipeline & Guardrails

| Node | Responsibility & Fail-Closed Invariant |
|---|---|
| `research_laws_node` | Runs point-in-time `search_laws(as_of_date=...)`. If `confidence == "insufficient_evidence"` or evidence is empty, sets `abstained=True` and routes straight to `__end__`. |
| `vbhn_and_risk_guard_node` | Separates non-operative `VBHN` (*văn bản hợp nhất*) into `consolidated_vbhn_references` (never cited as primary authority), checks `check_effectiveness`, and evaluates `evaluate_vendor_risk_gate` (`ALLOW` / `HOLD` / `REFUSE` fail-closed). |
| `precedents_and_templates_node` | Enriches with official TANDTC precedents (`validate_precedent_record` enforcing `https://anle.toaan.gov.vn/`) and official/curated templates (`validate_template_record` enforcing `.gov.vn`/`vbpl.vn`/`quochoi.vn` or `curated:<slug>` + `/v1/law/templates/curated:<slug>/docx`). |
| `verify_citations_node` | Mandatory pre-answer gate calling `verify_citation` + `validate_citation_verdict` (fails closed unless `verdict == "supported"`, `citation_exists is True`, and `effective_on_date is not False`). Blocks `subscribe_changes` unless explicit human approval is granted. |

---

## 3. Streamable HTTP MCP via `langchain-mcp-adapters` (`https://api.dos.ai/mcp/law`)

Use [`connectors/agent-frameworks/langgraph-mcp.json`](../../connectors/agent-frameworks/langgraph-mcp.json) or `build_langgraph_mcp_config()` to connect `MultiServerMCPClient` directly to the 20-tool Streamable HTTP MCP server (`MCP-Protocol-Version: 2025-03-26`):

```bash
pip install langgraph langchain-mcp-adapters
```

```python
import asyncio
from datetime import timedelta
import json
import os
from pathlib import Path
from langchain_mcp_adapters.client import MultiServerMCPClient

cfg = json.loads(
    Path("connectors/agent-frameworks/langgraph-mcp.json").read_text(encoding="utf-8")
)
server = dict(cfg["servers"]["dos_law"])
server["headers"] = {
    **server["headers"],
    "Authorization": f"Bearer {os.environ['DOS_API_KEY']}",
}
server["timeout"] = timedelta(seconds=server["timeout"])
server["sse_read_timeout"] = timedelta(seconds=server["sse_read_timeout"])
require_approval = set(cfg["approval_policy"]["require_approval_tools"])


async def main() -> None:
    client = MultiServerMCPClient({"dos_law": server})
    all_tools = await client.get_tools()
    # Fail-closed default: 19 read-only tools auto-exposed; gate `subscribe_changes` behind LangGraph interrupt()
    safe_tools = [t for t in all_tools if t.name not in require_approval]
    approval_gated = [t for t in all_tools if t.name in require_approval]
    print(f"Loaded {len(safe_tools)} read-only tools; {len(approval_gated)} gated behind interrupt()")


asyncio.run(main())
```

---

## 4. Tool Tiers & Human-in-the-Loop Safety Policy

| Mode | Configuration | Tools Exposed | Safety Boundary |
|---|---|---|---|
| **Free Knowledge (`knowledge`)** | `include_paid=False` | **15 Free read-only** | Point-in-time Q&A, precedents (`anle.toaan.gov.vn`), templates (`.gov.vn` / `curated:<slug>`), citation verification; abstains on `insufficient_evidence`. |
| **Paid Read-Only (`execution` read)** | `include_paid=True, read_only_only=True` | **19 read-only** (15 Free + 4 Paid) | Adds `check_obligations`, `assess_regulatory_impact`, `check_business_risk`, and `check_invoice_vendor_risk` (`HOLD`/`REFUSE` fail-closed gating). |
| **Full (`execution` + watch)** | `include_paid=True, read_only_only=False` | **20 Full** (19 read-only + `subscribe_changes`) | `subscribe_changes` ALWAYS requires explicit human confirmation (`approve_subscribe_changes=True`, `approval_callback`, or LangGraph `interrupt()`). Tenant identity is strictly server-bound from `DOS_API_KEY`. |

---

## Related Resources

- [AI Agent & Framework Integration Guides](./README.md)
- [LangChain Quick Reference](./langchain.md)
- [Agent Frameworks MCP Config Pack (`connectors/agent-frameworks/README.md`)](../../connectors/agent-frameworks/README.md)
- [LangGraph Runnable Starter (`examples/python/integration_langgraph.py`)](../../examples/python/integration_langgraph.py)
- [Anti-Hallucination Citation Prompt Patterns](./citation-prompt-patterns.md)
- [Hướng dẫn LangGraph (Tiếng Việt)](../vi/integrations-langgraph.md)
