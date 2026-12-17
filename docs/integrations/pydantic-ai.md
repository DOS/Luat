# PydanticAI Integration (`dos-law` Async + MCP)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](../vi/integrations-pydantic-ai.md)

Integrate **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`) with **PydanticAI** in Python using `AsyncDosLawClient`, `async_execute_law_tool`, `RunContext` dependency injection, and structured fail-closed citation outputs.

## 1. Zero-Dependency PydanticAI Async `RunContext`/`Tool` Bridge (`examples/python/integration_pydantic_ai.py`)

[`examples/python/integration_pydantic_ai.py`](../../examples/python/integration_pydantic_ai.py) adapts `dos_law.get_law_tool_definitions` and `dos_law.async_execute_law_tool` into PydanticAI `RunContext`/`Tool(..., takes_ctx=True)`-compatible wrappers (`PydanticAiLawTool`, `PydanticAiLawToolset`) and returns a structured, citation-verified dataclass (`StructuredLegalAnswer`), automatically upgrading to `pydantic_ai.Tool` when `pydantic-ai` is installed.

Run immediately with `--offline` (or `DOS_OFFLINE=1`, zero extra packages or API keys) or live against `https://api.dos.ai/v1/law`:

```bash
# Self-contained offline loopback demo (Python 3.11+ stdlib + dos-law only)
PYTHONPATH=sdks/python/src python3 examples/python/integration_pydantic_ai.py --offline

# Live mode against https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_pydantic_ai.py
```

## 2. `RunContext[DosLawDeps]` + Structured Citation-Verified Output + Guard

Inject `AsyncDosLawClient` via `RunContext[DosLawDeps]`, enforce `output_type=StructuredLegalAnswer`, and fail closed unless `verify_citation` confirms `verdict == "supported"`, `citation_exists is True`, and `effective_on_date is not False`:

```python
import os
from pydantic_ai import Agent, ModelRetry, RunContext
from dos_law import AsyncDosLawClient
from examples.python.integration_pydantic_ai import (
    DosLawDeps,
    StructuredLegalAnswer,
    assert_structured_answer_grounded,
    async_verify_citations_guard,
    build_pydantic_ai_law_tools,
    extract_cited_article,
)

law_tools, _ = build_pydantic_ai_law_tools(
    include_paid=False,
    read_only_only=True,
)

legal_agent = Agent(
    "google-gla:gemini-2.5-flash",
    deps_type=DosLawDeps,
    output_type=StructuredLegalAnswer,
    tools=law_tools,
    instructions=(
        "Use search_laws, get_article, check_effectiveness, and verify_citation. "
        "Set abstained=True whenever confidence == 'insufficient_evidence'."
    ),
)


@legal_agent.output_validator
async def verify_structured_citations(
    ctx: RunContext[DosLawDeps],
    output: StructuredLegalAnswer,
) -> StructuredLegalAnswer:
    try:
        assert_structured_answer_grounded(output)
        if output.abstained:
            return output

        by_name = {t.name: t for t in law_tools}
        for citation in output.citations:
            await async_verify_citations_guard(
                by_name,
                ctx,
                claim_text=citation.excerpt,
                cited_doc_number=citation.doc_number,
                cited_article=extract_cited_article(citation.node_uri),
                as_of_date=output.as_of_date or ctx.deps.as_of_date,
            )
    except RuntimeError as exc:
        raise ModelRetry(str(exc)) from exc
    return output


async def run_verified_qa() -> StructuredLegalAnswer:
    async with AsyncDosLawClient(
        api_key=os.environ["DOS_API_KEY"],
        base_url=os.environ.get("DOS_LAW_BASE_URL", "https://api.dos.ai/v1/law"),
    ) as client:
        deps = DosLawDeps(client=client, as_of_date="2025-12-31")
        result = await legal_agent.run(
            "Quy định hóa đơn điện tử khởi tạo từ máy tính tiền ngày 2025-12-31?",
            deps=deps,
        )
        return result.output
```

Or run `run_pydantic_ai_workflow(client, mode="live")` directly from [`examples/python/integration_pydantic_ai.py`](../../examples/python/integration_pydantic_ai.py) to execute `search_laws` followed by concurrent `asyncio.gather` calls to `get_article`, `check_effectiveness`, and `async_verify_citations_guard`. (When importing `examples.python.integration_pydantic_ai`, include the repository root on `PYTHONPATH`, e.g. `PYTHONPATH=.:sdks/python/src`, or copy the module into your app.)

## 3. Streamable HTTP MCP Alternative (`https://api.dos.ai/mcp/law`)

Connect PydanticAI directly to the unified Streamable HTTP MCP server (`MCP 2025-03-26`) at `https://api.dos.ai/mcp/law` with `MCPServerStreamableHTTP` or `AsyncDosLawMcpClient`:

```python
import os
from pydantic_ai import Agent
from pydantic_ai.mcp import MCPServerStreamableHTTP
from dos_law import AsyncDosLawMcpClient

mcp_server = MCPServerStreamableHTTP(
    "https://api.dos.ai/mcp/law",
    headers={
        "Authorization": f"Bearer {os.environ['DOS_API_KEY']}",
        "MCP-Protocol-Version": "2025-03-26",
    },
)

mcp_agent = Agent(
    "google-gla:gemini-2.5-flash",
    toolsets=[mcp_server],
)


async def list_mcp_tools() -> None:
    async with AsyncDosLawMcpClient(
        api_key=os.environ["DOS_API_KEY"],
        endpoint="https://api.dos.ai/mcp/law",
    ) as mcp:
        await mcp.initialize()
        print(await mcp.list_tools())
```

## 4. Agent Safety Split (`knowledge` vs `execution`)

Always separate PydanticAI agents and tool policies by `knowledge` vs `execution` mode:

- **`knowledge` mode (Point-in-Time Legal Q&A & Research):**
  - Build tools with `build_pydantic_ai_law_tools(include_paid=False, read_only_only=True)` (9 Free read-only tools).
  - Always anchor queries with `as_of_date` (`YYYY-MM-DD`), run `check_effectiveness`, and gate final output via `async_verify_citations_guard` + `assert_structured_answer_grounded`.
  - Populate every `VerifiedLegalCitation` with `doc_number`, `node_uri`, `version_id`, `effectiveness_status`, `citation_verdict`, and `official_url`.
  - **Abstain immediately** on `confidence == "insufficient_evidence"` (`abstained=True, citations=()`) and **fail closed** unless `verify_citation` confirms `verdict == "supported"`, `citation_exists is True`, and `effective_on_date is not False`.
- **`execution` mode (Tax Calculation, Filing, Compliance Actions):**
  - Use `check_obligations` (`include_paid=True`) and only accept deterministic rules with `status: "human_approved"` linked to immutable Gold `source_version_ids`.
  - **Fail closed** and escalate to human review whenever evidence is missing, stale, or Silver-only.
  - `tenant_org_id` is strictly server-bound from `DOS_API_KEY` and stripped automatically by `async_execute_law_tool` on `subscribe_changes`.

## Related Resources

- [AI Agent & Framework Integration Guides](./README.md)
- [Anti-Hallucination Citation Prompt Patterns](./citation-prompt-patterns.md)
- [PydanticAI Runnable Template (`examples/python/integration_pydantic_ai.py`)](../../examples/python/integration_pydantic_ai.py)
- [Python SDK Reference (`sdks/python/README.md`)](../../sdks/python/README.md)
- [Hướng dẫn PydanticAI (Tiếng Việt)](../vi/integrations-pydantic-ai.md)
