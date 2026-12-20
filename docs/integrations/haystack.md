# deepset Haystack 2.x Integration (`dos-law` + `MCPToolset`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](../vi/integrations-haystack.md)

Build point-in-time Vietnamese legal GraphRAG pipelines and fail-closed tool agents with **deepset Haystack 2.x** (`haystack-ai` + `mcp-haystack`) and **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`, `MCP 2025-03-26`).

---

## 1. Zero-Dependency 18-Tool Haystack 2.x Starter (`examples/python/integration_haystack.py`)

[`examples/python/integration_haystack.py`](../../examples/python/integration_haystack.py) wires `DosLawClient`, `get_law_tool_definitions`, and `execute_law_tool` into:

- **Haystack 2.x `Tool` & `Toolset` wrappers (`HaystackLawTool`, `HaystackLawToolset`):** Auto-upgrades to `haystack.tools.Tool` when `haystack-ai` is installed, covering all **18 canonical DOS Law MCP tools** (**13 Free read-only + 5 Paid**: `check_obligations`, `subscribe_changes`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`; **17 read-only + 1 write** `subscribe_changes`).
- **Streamable HTTP `MCPToolset` config & builder (`build_haystack_mcp_toolset_config`, `build_haystack_mcp_toolset`):** Auto-upgrades to `haystack_integrations.tools.mcp.MCPToolset` + `StreamableHttpServerInfo` targeting `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`).
- **3 `@component`-compatible Legal GraphRAG Pipeline Components (`HaystackLegalPipeline`):**
  1. `DosLawRetrieverComponent` — point-in-time `search_laws` retrieval producing `HaystackLegalDocument` / `haystack.dataclasses.Document` records with `partition_operative_and_vbhn_evidence` separation.
  2. `CitationVerificationGateComponent` — fail-closed `check_effectiveness` + `verify_citation` (`validate_citation_verdict`), official host verification (`validate_official_legal_url`), and invoice/vendor `HOLD`/`REFUSE` gating (`evaluate_vendor_risk_gate`).
  3. `RegulatoryAndTemplateComponent` — regulatory impact (`assess_regulatory_impact`), official/curated templates (`validate_template_reference`), Supreme People's Court precedents (`validate_precedent_reference` on `https://anle.toaan.gov.vn/`), and out-of-band approval-gated `subscribe_changes`.

Run immediately with `--offline` (or `DOS_OFFLINE=1`, zero external packages or API keys) or live against `https://api.dos.ai/v1/law`:

```bash
# Self-contained offline loopback demo (Python 3.11+ stdlib + dos-law only)
PYTHONPATH=sdks/python/src python3 examples/python/integration_haystack.py --offline

# Live mode against https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_haystack.py
```

---

## 2. Running the 3-Component Legal GraphRAG Pipeline (`HaystackLegalPipeline`)

Use `build_haystack_law_toolset` and `run_haystack_legal_pipeline` to execute grounded retrieval, fail-closed verification, and optional Paid compliance/template enrichment:

```python
import os
from dos_law import DosLawClient
from examples.python.integration_haystack import (
    HaystackLegalPipeline,
    build_haystack_law_toolset,
    run_haystack_legal_pipeline,
)

with DosLawClient(
    api_key=os.environ["DOS_API_KEY"],
    base_url=os.environ.get("DOS_LAW_BASE_URL", "https://api.dos.ai/v1/law"),
) as client:
    # 13 Free read-only tools (use include_paid=True, read_only_only=True for 17 read-only)
    toolset = build_haystack_law_toolset(
        client,
        include_paid=False,
        read_only_only=True,
        approve_mutations=False,
    )

    # Or run the full 3-component GraphRAG pipeline end-to-end:
    result = run_haystack_legal_pipeline(
        client,
        mode="live",
        include_paid=False,
        query="hóa đơn điện tử khởi tạo từ máy tính tiền",
        domains=["tax", "e-invoices"],
        as_of_date="2025-12-31",
    )
    print(result["confidence"], result["abstained"], result["citation_verdict"])
```

> **Note:** When importing `examples.python.integration_haystack`, include the repository root on `PYTHONPATH` (for example `PYTHONPATH=.:sdks/python/src`), or copy the module into your application.

---

## 3. Streamable HTTP MCP via `mcp-haystack` (`MCPToolset`)

Use [`connectors/agent-frameworks/haystack-mcp-toolset.json`](../../connectors/agent-frameworks/haystack-mcp-toolset.json) or `build_haystack_mcp_toolset()` to connect Haystack 2.x directly to `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`):

```bash
pip install haystack-ai mcp-haystack
```

```python
import json
import os
from pathlib import Path
from haystack_integrations.tools.mcp import MCPToolset, StreamableHttpServerInfo

cfg = json.loads(
    Path("connectors/agent-frameworks/haystack-mcp-toolset.json").read_text(encoding="utf-8")
)
info_cfg = cfg["toolset"]["server_info"]
info_cfg["headers"]["Authorization"] = f"Bearer {os.environ['DOS_API_KEY']}"

server_info = StreamableHttpServerInfo(
    url=info_cfg["url"],
    headers=info_cfg["headers"],
    timeout=info_cfg["timeout"],
)

# Fail-closed default: bind only the 17 read-only auto-approved tools.
# To enable `subscribe_changes`, pass `cfg["toolset"]["tool_names"]` and attach a
# Haystack ConfirmationStrategy (e.g., BlockingConfirmationStrategy) for human approval.
toolset = MCPToolset(
    server_info=server_info,
    tool_names=cfg["approval_policy"]["auto_approved_tools"],
    eager_connect=cfg["toolset"]["eager_connect"],
)
```

---

## 4. Safety Split & Out-of-Band Mutation Approval

- **Tool Partition:** **13 Free read-only** (`include_paid=False`) · **17 read-only** (`include_paid=True, read_only_only=True`) · **18 Full** (`include_paid=True, read_only_only=False`).
- **Out-of-Band Approval on `subscribe_changes`:** In-band model arguments can never authorize `subscribe_changes`. Mutations are blocked fail-closed unless `approve_mutations=True` (or `execute_approved_mutation(..., approve_mutation=True)`) is granted out-of-band after human confirmation. Tenant scope is strictly server-bound from `DOS_API_KEY`.
- **Fail-Closed Verification & VBHN Separation:** `DosLawRetrieverComponent` isolates non-operative `VBHN` consolidations; `CitationVerificationGateComponent` fails closed unless `verify_citation` confirms `verdict == "supported"`, `citation_exists is True`, and `effective_on_date is True`; vendor/invoice risk anomalies trigger `HOLD` or `REFUSE`.

---

## Related Resources

- [AI Agent & Framework Integration Guides](./README.md)
- [Agent Frameworks MCP Config Pack (`connectors/agent-frameworks/README.md`)](../../connectors/agent-frameworks/README.md)
- [Haystack 2.x Runnable Starter (`examples/python/integration_haystack.py`)](../../examples/python/integration_haystack.py)
- [Anti-Hallucination Citation Prompt Patterns](./citation-prompt-patterns.md)
- [Hướng dẫn Haystack 2.x (Tiếng Việt)](../vi/integrations-haystack.md)
