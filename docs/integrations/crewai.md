# CrewAI Integration (`dos-law` + MCP)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](../vi/integrations-crewai.md)

Integrate **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`) with **CrewAI** in Python (`dos-law`) to run multi-role Vietnamese legal research crews with deterministic point-in-time effectiveness checks and fail-closed citation verification.

## 1. Zero-Dependency CrewAI `BaseTool` Bridge (`examples/python/integration_crewai.py`)

[`examples/python/integration_crewai.py`](../../examples/python/integration_crewai.py) wires `dos_law.get_law_tool_definitions` and `dos_law.execute_law_tool` into CrewAI `BaseTool`-compatible tool wrappers (`CrewAiLawTool`), automatically upgrading to `crewai.tools.BaseTool` (with generated Pydantic `args_schema`) when `crewai` is installed.

Run immediately with zero extra packages or API key via the self-contained `--offline` loopback mock server (or `DOS_OFFLINE=1`), or live against `https://api.dos.ai/v1/law`:

```bash
# Self-contained offline loopback demo (Python 3.11+ stdlib + dos-law only)
PYTHONPATH=sdks/python/src python3 examples/python/integration_crewai.py --offline

# Live mode against https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_crewai.py
```

## 2. Two-Role Crew Pattern (`Knowledge Researcher` + `Citation Verifier`)

Split retrieval and verification into two distinct CrewAI roles using `build_crewai_law_tools(...)` so every citation is verified before an answer is emitted:

```python
import os
from crewai import Agent, Crew, Process, Task
from dos_law import DosLawClient
from examples.python.integration_crewai import (
    build_crewai_law_tools,
    verify_citations_guard,
)

client = DosLawClient(
    api_key=os.environ["DOS_API_KEY"],
    base_url=os.environ.get("DOS_LAW_BASE_URL", "https://api.dos.ai/v1/law"),
)

# Role-scoped Free read-only toolsets (automatically upgraded to crewai.tools.BaseTool)
researcher_tools, _ = build_crewai_law_tools(
    client,
    include_paid=False,
    read_only_only=True,
    names=("search_laws", "get_article", "check_effectiveness", "get_related_laws"),
)
verifier_tools, _ = build_crewai_law_tools(
    client,
    include_paid=False,
    read_only_only=True,
    names=("verify_citation", "check_effectiveness"),
)

researcher = Agent(
    role="Vietnamese Legal Knowledge Researcher",
    goal="Retrieve grounded legal evidence as of the target date without guessing.",
    backstory="Knowledge Mode specialist using search_laws and check_effectiveness.",
    tools=researcher_tools,
)

verifier = Agent(
    role="Anti-Hallucination Citation Verifier",
    goal="Verify every cited doc_number and article before releasing an answer; abstain on insufficient_evidence.",
    backstory="Strict fail-closed verification gate using verify_citation.",
    tools=verifier_tools,
)

research_task = Task(
    description="Find rules on POS-generated e-invoices as of 2025-12-31.",
    expected_output="JSON citations with doc_number, node_uri, version_id, effectiveness_status, official_url.",
    agent=researcher,
)
verify_task = Task(
    description="Verify every citation from the researcher; fail closed unless verdict == 'supported', or abstain on insufficient_evidence.",
    expected_output="Verified legal answer or explicit abstention notice.",
    agent=verifier,
    context=[research_task],
)

crew = Crew(
    agents=[researcher, verifier],
    tasks=[research_task, verify_task],
    process=Process.sequential,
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

## 3. Streamable HTTP MCP Alternative (`https://api.dos.ai/mcp/law`)

CrewAI agents can also connect directly to the unified Streamable HTTP MCP server (`MCP 2025-03-26`) at `https://api.dos.ai/mcp/law` using `DosLawMcpClient` or CrewAI's HTTP MCP server adapter:

```python
import os
from dos_law import DosLawMcpClient

mcp = DosLawMcpClient(
    api_key=os.environ["DOS_API_KEY"],
    endpoint="https://api.dos.ai/mcp/law",
)
mcp.initialize()
tools = mcp.list_tools()["tools"]  # 11 canonical tools over MCP 2025-03-26
```

Use headers `Authorization: Bearer ${DOS_API_KEY}` and `MCP-Protocol-Version: 2025-03-26`.

## 4. Agent Safety Split (`knowledge` vs `execution`)

Always separate CrewAI agents by `knowledge` vs `execution` mode:

- **`knowledge` mode (Q&A, Legal Research):**
  - Configure `build_crewai_law_tools(client, include_paid=False, read_only_only=True)` so only the 9 Free read-only tools are exposed.
  - Enforce the loop `search_laws` → `check_effectiveness` → `verify_citation`.
  - Include `doc_number`, `node_uri`, `version_id`, `effectiveness_at_date`, and `official_url` in every citation.
  - **Abstain immediately** whenever `confidence == "insufficient_evidence"` and **fail closed** unless `verify_citation` confirms `verdict == "supported"` (with `citation_exists=True` and `effective_on_date` not `False`).
- **`execution` mode (Tax Calculation, Filing, Compliance Workflows):**
  - Restrict statutory actions to `check_obligations` (`include_paid=True`) and only act on rules with `status: "human_approved"` linked to immutable Gold `source_version_ids`.
  - **Fail closed** and escalate to human review whenever evidence is missing, stale, or Silver-only.
  - `tenant_org_id` is strictly server-bound from `DOS_API_KEY`; `execute_law_tool` explicitly strips `tenant_org_id` on `subscribe_changes`.

## Related Resources

- [AI Agent & Framework Integration Guides](./README.md)
- [Anti-Hallucination Citation Prompt Patterns](./citation-prompt-patterns.md)
- [CrewAI Runnable Template (`examples/python/integration_crewai.py`)](../../examples/python/integration_crewai.py)
- [Python SDK Reference (`sdks/python/README.md`)](../../sdks/python/README.md)
- [Hướng dẫn CrewAI (Tiếng Việt)](../vi/integrations-crewai.md)
