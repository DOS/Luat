# LlamaIndex Integration (`dos-law` Async + MCP)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](../vi/integrations-llamaindex.md)

Integrate **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`) with **LlamaIndex** in Python using `AsyncDosLawClient` and `async_execute_law_tool` for async point-in-time Vietnamese legal Q&A with concurrent citation verification.

## 1. Zero-Dependency LlamaIndex Async `FunctionTool` Bridge (`examples/python/integration_llamaindex.py`)

[`examples/python/integration_llamaindex.py`](../../examples/python/integration_llamaindex.py) adapts `dos_law.get_law_tool_definitions` and `dos_law.async_execute_law_tool` into LlamaIndex `FunctionTool`-compatible async tools (`LlamaIndexLawTool`), automatically upgrading to `llama_index.core.tools.FunctionTool` with generated Pydantic `fn_schema` models when `llama-index-core` is installed.

Run immediately with `--offline` (or `DOS_OFFLINE=1`, zero extra packages or API keys) or live against `https://api.dos.ai/v1/law`:

```bash
# Self-contained offline loopback demo (Python 3.11+ stdlib + dos-law only)
PYTHONPATH=sdks/python/src python3 examples/python/integration_llamaindex.py --offline

# Live mode against https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_llamaindex.py
```

## 2. Async Point-in-Time Legal Q&A + Concurrent Citation Guard

Use `AsyncDosLawClient` and `async_execute_law_tool` behind typed `FunctionTool` definitions (so LlamaIndex generates accurate parameter schemas) to search as of an explicit `as_of_date`, abstain cleanly on `insufficient_evidence`, and concurrently run `get_article`, `check_effectiveness`, and `verify_citation` via `asyncio.gather`:

```python
import asyncio
import json
import os
from llama_index.core.tools import FunctionTool
from dos_law import AsyncDosLawClient, async_execute_law_tool


def build_typed_tools(client: AsyncDosLawClient) -> list[FunctionTool]:
    async def search_laws(
        query: str,
        as_of_date: str | None = None,
        domains: list[str] | None = None,
        min_tier: str = "silver",
        limit: int = 3,
    ) -> str:
        """Search Vietnamese legal provisions returning an EvidencePack."""
        pack = await async_execute_law_tool(
            client,
            "search_laws",
            {
                "query": query,
                "as_of_date": as_of_date,
                "domains": domains,
                "min_tier": min_tier,
                "limit": limit,
            },
            include_paid=False,
            read_only_only=True,
        )
        if pack.get("confidence") == "insufficient_evidence":
            return json.dumps(
                {
                    "abstain": True,
                    "confidence": "insufficient_evidence",
                    "warnings": pack.get("warnings", []),
                },
                ensure_ascii=False,
            )
        return json.dumps(pack, ensure_ascii=False)

    async def get_article(node_uri: str, as_of_date: str | None = None) -> str:
        """Fetch canonical article breadcrumbs and evidence_pack by ELI/AKN URI."""
        res = await async_execute_law_tool(
            client,
            "get_article",
            {"node_uri": node_uri, "as_of_date": as_of_date},
            include_paid=False,
            read_only_only=True,
        )
        return json.dumps(res, ensure_ascii=False)

    async def check_effectiveness(doc_uri_or_node_uri: str, as_of_date: str) -> str:
        """Check deterministic point-in-time effectiveness on as_of_date."""
        res = await async_execute_law_tool(
            client,
            "check_effectiveness",
            {"doc_uri_or_node_uri": doc_uri_or_node_uri, "as_of_date": as_of_date},
            include_paid=False,
            read_only_only=True,
        )
        return json.dumps(res, ensure_ascii=False)

    async def verify_citation(
        claim_text: str,
        cited_doc_number: str,
        cited_article: str | None = None,
        as_of_date: str | None = None,
    ) -> str:
        """Verify citation existence, point-in-time effectiveness, and claim support."""
        res = await async_execute_law_tool(
            client,
            "verify_citation",
            {
                "claim_text": claim_text,
                "cited_doc_number": cited_doc_number,
                "cited_article": cited_article,
                "as_of_date": as_of_date,
            },
            include_paid=False,
            read_only_only=True,
        )
        return json.dumps(res, ensure_ascii=False)

    return [
        FunctionTool.from_defaults(async_fn=fn)
        for fn in (search_laws, get_article, check_effectiveness, verify_citation)
    ]


async def point_in_time_qa() -> None:
    async with AsyncDosLawClient(
        api_key=os.environ["DOS_API_KEY"],
        base_url=os.environ.get("DOS_LAW_BASE_URL", "https://api.dos.ai/v1/law"),
    ) as client:
        tools = build_typed_tools(client)
        by_name = {t.metadata.name: t for t in tools}

        search_out = await by_name["search_laws"].acall(
            query="hóa đơn điện tử khởi tạo từ máy tính tiền",
            domains=["tax", "e-invoices"],
            as_of_date="2025-12-31",
            min_tier="silver",
            limit=3,
        )
        pack = json.loads(search_out.content)
        evidence = pack.get("evidence") or []
        if pack.get("abstain") or pack.get("confidence") == "insufficient_evidence" or not evidence:
            print("Abstained: insufficient grounded legal evidence.")
            return

        top = evidence[0]
        article_out, eff_out, verify_out = await asyncio.gather(
            by_name["get_article"].acall(node_uri=top["node_uri"], as_of_date="2025-12-31"),
            by_name["check_effectiveness"].acall(
                doc_uri_or_node_uri=top["node_uri"], as_of_date="2025-12-31"
            ),
            by_name["verify_citation"].acall(
                claim_text=top["excerpt"],
                cited_doc_number=top["doc_number"],
                as_of_date="2025-12-31",
            ),
        )
        verify_data = json.loads(verify_out.content)
        if (
            verify_data.get("verdict") != "supported"
            or verify_data.get("citation_exists") is not True
            or verify_data.get("effective_on_date") is False
        ):
            raise RuntimeError(f"Citation verification failed closed: {verify_data.get('verdict')}")

        article_data = json.loads(article_out.content)
        article_items = (article_data.get("evidence_pack") or {}).get("evidence") or []
        excerpt = article_items[0]["excerpt"] if article_items else top["excerpt"]
        eff_data = json.loads(eff_out.content)
        print(eff_data.get("effectiveness_status"), verify_data["verdict"], excerpt)
```

Or import `build_llamaindex_law_tools`, `async_verify_citations_guard`, and `run_llamaindex_workflow` directly from [`examples/python/integration_llamaindex.py`](../../examples/python/integration_llamaindex.py) to automatically build Pydantic `fn_schema` definitions for all 9 Free read-only tools.

## 3. Streamable HTTP MCP Alternative (`https://api.dos.ai/mcp/law`)

For MCP-native LlamaIndex workflows, connect `AsyncDosLawMcpClient` (or LlamaIndex's Streamable HTTP MCP client) to `https://api.dos.ai/mcp/law` (`MCP 2025-03-26`):

```python
import os
from dos_law import AsyncDosLawMcpClient


async def list_mcp_tools() -> None:
    async with AsyncDosLawMcpClient(
        api_key=os.environ["DOS_API_KEY"],
        endpoint="https://api.dos.ai/mcp/law",
    ) as mcp:
        await mcp.initialize()
        print(await mcp.list_tools())
```

## 4. Agent Safety Split (`knowledge` vs `execution`)

Always enforce separate tool policies and verification invariants for `knowledge` vs `execution` workflows:

- **`knowledge` mode (Point-in-Time Legal Q&A & Research):**
  - Build tools with `include_paid=False, read_only_only=True` (9 Free read-only tools).
  - Always anchor queries with `as_of_date` (`YYYY-MM-DD`), check temporal validity with `check_effectiveness`, and run `verify_citation` (`validate_citation_verdict` / `async_verify_citations_guard`) before returning answers.
  - Cite exact `doc_number`, `node_uri`, `version_id`, `effectiveness_status`, and `official_url`.
  - **Abstain immediately** on `confidence == "insufficient_evidence"` and **fail closed** unless `verify_citation` confirms `verdict == "supported"` (with `citation_exists=True` and `effective_on_date` not `False`).
- **`execution` mode (Tax Calculation, Filing, Compliance Actions):**
  - Use `check_obligations` (`include_paid=True`) and only accept deterministic rules with `status: "human_approved"` linked to Gold `source_version_ids`.
  - **Fail closed** and escalate to human review whenever evidence is missing, stale, or Silver-only.
  - `tenant_org_id` is strictly server-bound from `DOS_API_KEY` and stripped automatically by `async_execute_law_tool` on `subscribe_changes`.

## Related Resources

- [AI Agent & Framework Integration Guides](./README.md)
- [Anti-Hallucination Citation Prompt Patterns](./citation-prompt-patterns.md)
- [LlamaIndex Runnable Template (`examples/python/integration_llamaindex.py`)](../../examples/python/integration_llamaindex.py)
- [Python SDK Reference (`sdks/python/README.md`)](../../sdks/python/README.md)
- [Hướng dẫn LlamaIndex (Tiếng Việt)](../vi/integrations-llamaindex.md)
