# Google ADK Integration (`dos-law` + MCP)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](../vi/integrations-google-adk.md)

Integrate **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`) with **Google Agent Development Kit (`google-adk`)** in Python (`dos-law`) to build `FunctionTool`-powered Vietnamese legal research and citation verification agents.

## 1. Zero-Dependency Google ADK `FunctionTool` Bridge (`examples/python/integration_google_adk.py`)

[`examples/python/integration_google_adk.py`](../../examples/python/integration_google_adk.py) adapts `dos_law.get_law_tool_definitions` and `dos_law.execute_law_tool` into Google ADK `FunctionTool`-compatible callables and `BaseToolset`-compatible containers (`GoogleAdkLawTool`, `GoogleAdkLawToolset`), automatically upgrading to `google.adk.tools.FunctionTool` (with generated `inspect.Signature` and `Args:` docstrings) when `google-adk` is installed.

Run immediately with `--offline` (or `DOS_OFFLINE=1`, zero extra packages or API keys) or live against `https://api.dos.ai/v1/law`:

```bash
# Self-contained offline loopback demo (Python 3.11+ stdlib + dos-law only)
PYTHONPATH=sdks/python/src python3 examples/python/integration_google_adk.py --offline

# Live mode against https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_google_adk.py
```

## 2. Two-Agent ADK Pattern (`LlmAgent` + `SequentialAgent` + Citation Guard)

Split retrieval and citation verification across two Google ADK `LlmAgent` roles (`knowledge_researcher` -> `citation_verifier`) inside a `SequentialAgent`, backed by `build_google_adk_law_tools(...)` and the fail-closed `verify_citations_guard`:

```python
import os
from google.adk.agents import LlmAgent, SequentialAgent
from dos_law import DosLawClient
from examples.python.integration_google_adk import (
    build_google_adk_law_tools,
    verify_citations_guard,
)

client = DosLawClient(
    api_key=os.environ["DOS_API_KEY"],
    base_url=os.environ.get("DOS_LAW_BASE_URL", "https://api.dos.ai/v1/law"),
)

# Role-scoped Free read-only toolsets (auto-upgraded to google.adk.tools.FunctionTool)
researcher_tools, _ = build_google_adk_law_tools(
    client,
    include_paid=False,
    read_only_only=True,
    names=("search_laws", "get_article", "check_effectiveness", "get_related_laws"),
)
verifier_tools, _ = build_google_adk_law_tools(
    client,
    include_paid=False,
    read_only_only=True,
    names=("verify_citation", "check_effectiveness"),
)

researcher_agent = LlmAgent(
    name="knowledge_researcher",
    model="gemini-2.5-flash",
    instruction=(
        "Retrieve grounded Vietnamese legal provisions as of the requested as_of_date "
        "using search_laws, get_article, and check_effectiveness. Abstain on insufficient_evidence."
    ),
    tools=researcher_tools,
)

verifier_agent = LlmAgent(
    name="citation_verifier",
    model="gemini-2.5-flash",
    instruction=(
        "Verify every cited doc_number and article with verify_citation before emitting "
        "an answer; fail closed unless verdict == 'supported'."
    ),
    tools=verifier_tools,
)

legal_pipeline = SequentialAgent(
    name="vn_legal_research_pipeline",
    sub_agents=[researcher_agent, verifier_agent],
)

# Deterministic post-verification guard in Python pipelines:
verifier_by_name = {t.name: t for t in verifier_tools}
verified = verify_citations_guard(
    verifier_by_name,
    claim_text="Hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu điện tử với cơ quan thuế.",
    cited_doc_number="123/2020/NĐ-CP",
    cited_article="Điều 11",
    as_of_date="2025-12-31",
)
```

> `validate_citation_verdict` / `verify_citations_guard` fails closed unless `verdict == "supported"` (or `"partially_supported"` when `allow_partial=True` is explicitly enabled), `citation_exists is True`, and `effective_on_date is not False`.
> Note: Importing `examples.python.integration_google_adk` directly requires the repository root on `PYTHONPATH` (e.g., `PYTHONPATH=.:sdks/python/src`), or copy `examples/python/integration_google_adk.py` into your application package.

## 3. Streamable HTTP MCP Alternative (`https://api.dos.ai/mcp/law`)

Google ADK agents can connect directly to the unified Streamable HTTP MCP endpoint (`MCP 2025-03-26`) at `https://api.dos.ai/mcp/law` using ADK's `McpToolset` (`StreamableHTTPConnectionParams`) or `DosLawMcpClient`:

```python
import os
from google.adk.agents import LlmAgent
from google.adk.tools.mcp_tool import McpToolset, StreamableHTTPConnectionParams
from dos_law import DosLawMcpClient

adk_mcp_toolset = McpToolset(
    connection_params=StreamableHTTPConnectionParams(
        url="https://api.dos.ai/mcp/law",
        headers={
            "Authorization": f"Bearer {os.environ['DOS_API_KEY']}",
            "MCP-Protocol-Version": "2025-03-26",
        },
    ),
    tool_filter=["search_laws", "get_article", "check_effectiveness", "verify_citation"],
)

mcp_agent = LlmAgent(
    name="vn_legal_mcp_agent",
    model="gemini-2.5-flash",
    tools=[adk_mcp_toolset],
)

# Or inspect the 11 canonical MCP tools directly with dos-law:
mcp = DosLawMcpClient(
    api_key=os.environ["DOS_API_KEY"],
    endpoint="https://api.dos.ai/mcp/law",
)
mcp.initialize()
tools = mcp.list_tools()["tools"]
```

## 4. Agent Safety Split (`knowledge` vs `execution`)

Always separate Google ADK agents into `knowledge` vs `execution` policies:

- **`knowledge` mode (Q&A, Legal Research):**
  - Configure `build_google_adk_law_tools(client, include_paid=False, read_only_only=True)` (or `build_google_adk_law_toolset(...)` passed as `[toolset]` / `list(toolset)`) so only the 9 Free read-only tools are exposed.
  - Enforce the loop `search_laws` → `get_article` → `check_effectiveness` → `verify_citation`.
  - Include `doc_number`, `node_uri`, `version_id`, `effectiveness_status`, and `official_url` in every citation.
  - **Abstain immediately** whenever `confidence == "insufficient_evidence"` and **fail closed** unless `verify_citation` confirms `verdict == "supported"` (with `citation_exists is True` and `effective_on_date is not False`).
- **`execution` mode (Tax Calculation, Filing, Compliance Workflows):**
  - Restrict statutory actions to `check_obligations` (`include_paid=True`) and only accept deterministic rules with `status: "human_approved"` linked to immutable Gold `source_version_ids`.
  - **Fail closed** and escalate to human review whenever evidence is missing, stale, or Silver-only.
  - `tenant_org_id` is strictly server-bound from `DOS_API_KEY`; `execute_law_tool` explicitly strips `tenant_org_id` on `subscribe_changes`.

## Related Resources

- [AI Agent & Framework Integration Guides](./README.md)
- [Anti-Hallucination Citation Prompt Patterns](./citation-prompt-patterns.md)
- [Google ADK Runnable Template (`examples/python/integration_google_adk.py`)](../../examples/python/integration_google_adk.py)
- [Python SDK Reference (`sdks/python/README.md`)](../../sdks/python/README.md)
- [Hướng dẫn Google ADK (Tiếng Việt)](../vi/integrations-google-adk.md)
