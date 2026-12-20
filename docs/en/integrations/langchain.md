# LangChain Integration (`dos-law`)

> **Dedicated LangGraph Guide:** For stateful 4-node `StateGraph` legal agents, all **18 canonical MCP tools** (13 Free read-only + 5 Paid), `VBHN` & invoice risk gating, and `langchain-mcp-adapters` Streamable HTTP MCP config, see [`./langgraph.md`](./langgraph.md) ([Tiếng Việt](../vi/integrations-langgraph.md)) and [`examples/python/integration_langgraph.py`](../../examples/python/integration_langgraph.py).

Wrap `dos-law` (all 18 canonical MCP tools via `get_law_tool_definitions` / `execute_law_tool`, or individual `@tool` functions) into LangChain tools to ground Vietnamese legal Q&A and enforce deterministic post-verification before responding to end users.

```python
import json
import os
from typing import Any
from langchain_core.tools import tool
from dos_law import DosLawClient

law = DosLawClient(api_key=os.environ["DOS_API_KEY"])


@tool
def search_laws(
    query: str,
    as_of_date: str | None = None,
    domains: list[str] | None = None,
    min_tier: str = "silver",
) -> str:
    """Search Vietnamese normative legal provisions returning a grounded EvidencePack."""
    pack = law.search_laws(
        query=query,
        as_of_date=as_of_date,
        domains=domains,
        min_tier=min_tier,  # type: ignore[arg-type]
        limit=5,
    )
    if pack["confidence"] == "insufficient_evidence":
        return json.dumps(
            {
                "abstain": True,
                "reason": "insufficient_evidence",
                "warnings": pack["warnings"],
            },
            ensure_ascii=False,
        )
    return json.dumps(pack, ensure_ascii=False)


@tool
def check_effectiveness(doc_uri_or_node_uri: str, as_of_date: str) -> str:
    """Deterministically check whether a Canonical URI was effective on as_of_date."""
    res: dict[str, Any] = law.check_effectiveness(
        doc_uri_or_node_uri=doc_uri_or_node_uri,
        as_of_date=as_of_date,
    )
    return json.dumps(res, ensure_ascii=False)


@tool
def verify_citation(
    claim_text: str,
    cited_doc_number: str,
    cited_article: str | None = None,
    as_of_date: str | None = None,
) -> str:
    """Anti-hallucination verifier checking citation existence, validity, and claim support."""
    res: dict[str, Any] = law.verify_citation(
        claim_text=claim_text,
        cited_doc_number=cited_doc_number,
        cited_article=cited_article,
        as_of_date=as_of_date,
    )
    return json.dumps(res, ensure_ascii=False)


TOOLS = [search_laws, check_effectiveness, verify_citation]
```

## Recommended LangGraph Verification Edge

In a LangGraph state machine, route draft answers through a mandatory **`verify_citations_node`** that calls `law.verify_citation(...)` for every extracted citation before emitting the final response:
- If any citation returns `verdict in ("not_found", "expired", "contradicted")`, loop back to retrieval or return an explicit abstention notice with `official_url` links.
- Never allow an agent to fabricate a Vietnamese decree/circular number or effective date from model memory.
