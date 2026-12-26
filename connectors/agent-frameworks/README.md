# Agent Frameworks Streamable HTTP MCP Configs (`api.dos.ai`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Drop-in **22-tool Streamable HTTP MCP** (`https://api.dos.ai/mcp/law`, `MCP-Protocol-Version: 2025-03-26`) configuration manifests (`Apache-2.0`, `v0.56.0`) for **LangGraph**, **AutoGen v0.4+**, **Haystack 2.x**, and **Vercel AI SDK v6+** connecting directly to **[Luat.app API & MCP](https://luat.app/api-mcp)**.

| File | Framework & Package | Client Class / Function |
|---|---|---|
| [`langgraph-mcp.json`](./langgraph-mcp.json) | **LangGraph** (`langchain-mcp-adapters`) | `MultiServerMCPClient` (`streamable_http`) |
| [`autogen-mcp-workbench.json`](./autogen-mcp-workbench.json) | **AutoGen v0.4+** (`autogen-ext[mcp]`) | `StreamableHttpServerParams` + `McpWorkbench` |
| [`haystack-mcp-toolset.json`](./haystack-mcp-toolset.json) | **Haystack 2.x** (`mcp-haystack`) | `StreamableHttpServerInfo` + `MCPToolset` |
| [`vercel-ai-sdk-mcp.json`](./vercel-ai-sdk-mcp.json) | **Vercel AI SDK v6+** (`@ai-sdk/mcp`) | `createMCPClient` (`transport: { type: "http" }`) |

> **Environment Variable Authentication:** Always provide your unified API key via the `DOS_API_KEY` environment variable (obtain one at [https://app.dos.ai](https://app.dos.ai)). Never hardcode or commit real `dos_sk_...` keys into config files or source control.
>
> **Gateway Endpoints:** Production `https://api.dos.ai/mcp/law` · Beta `https://beta-api.dos.ai/mcp/law`.

```bash
export DOS_API_KEY="dos_sk_..."
```

---

## 1. LangGraph (`langchain-mcp-adapters`)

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
    # Fail-closed default: exclude write tools (`subscribe_changes`) from auto-execution
    safe_tools = [t for t in all_tools if t.name not in require_approval]
    approval_gated_tools = [t for t in all_tools if t.name in require_approval]
    print(
        f"Loaded {len(safe_tools)} read-only tools; "
        f"{len(approval_gated_tools)} tool(s) gated behind LangGraph interrupt()"
    )


asyncio.run(main())
```

---

## 2. AutoGen v0.4+ (`autogen-ext[mcp]`)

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
    Path("connectors/agent-frameworks/autogen-mcp-workbench.json").read_text(
        encoding="utf-8"
    )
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
        # Fail-closed default: only auto-expose read-only tools; gate `subscribe_changes` via human approval
        safe_tools = [t for t in tools if t["name"] not in require_approval]
        print(
            f"Loaded {len(safe_tools)} auto-approved tools "
            f"({len(tools) - len(safe_tools)} write tool(s) require explicit human confirmation)"
        )


asyncio.run(main())
```

---

## 3. Haystack 2.x (`mcp-haystack`)

```bash
pip install haystack-ai mcp-haystack
```

```python
import json
import os
from pathlib import Path
from haystack_integrations.tools.mcp import MCPToolset, StreamableHttpServerInfo

cfg = json.loads(
    Path("connectors/agent-frameworks/haystack-mcp-toolset.json").read_text(
        encoding="utf-8"
    )
)
info_cfg = cfg["toolset"]["server_info"]
info_cfg["headers"]["Authorization"] = f"Bearer {os.environ['DOS_API_KEY']}"

server_info = StreamableHttpServerInfo(
    url=info_cfg["url"],
    headers=info_cfg["headers"],
    timeout=info_cfg["timeout"],
)

# Fail-closed default: bind only the 21 read-only auto-approved tools.
# To opt into `subscribe_changes`, pass `cfg["toolset"]["tool_names"]` and attach
# a Haystack ConfirmationStrategy (e.g., BlockingConfirmationStrategy) for `subscribe_changes`.
toolset = MCPToolset(
    server_info=server_info,
    tool_names=cfg["approval_policy"]["auto_approved_tools"],
    eager_connect=cfg["toolset"]["eager_connect"],
)
```

---

## 4. Vercel AI SDK v6+ (`@ai-sdk/mcp`)

```bash
npm install ai @ai-sdk/mcp @ai-sdk/openai
```

```ts
import { readFileSync } from "node:fs";
import { createMCPClient } from "@ai-sdk/mcp";
import { openai } from "@ai-sdk/openai";
import { generateText, stepCountIs } from "ai";

const cfg = JSON.parse(
  readFileSync("./connectors/agent-frameworks/vercel-ai-sdk-mcp.json", "utf8"),
);
const { url, headers } = cfg.client_config.transport;

const mcpClient = await createMCPClient({
  transport: {
    type: "http",
    url,
    headers: {
      ...headers,
      Authorization: `Bearer ${process.env.DOS_API_KEY}`,
    },
  },
});

try {
  const mcpTools = await mcpClient.tools();

  // Enforce human-in-the-loop approval on `subscribe_changes` (AI SDK v6 needsApproval)
  const gatedTools = Object.fromEntries(
    Object.entries(mcpTools).map(([name, toolDef]) => [
      name,
      cfg.approval_policy.require_approval_tools.includes(name)
        ? { ...toolDef, needsApproval: true }
        : toolDef,
    ]),
  );

  const result = await generateText({
    model: openai("gpt-5"),
    prompt:
      "Check Decree 123/2020/ND-CP Article 10 effectiveness as of 2026-01-01 and verify the citation.",
    tools: gatedTools,
    stopWhen: stepCountIs(5),
  });

  console.log(result.text);
} finally {
  await mcpClient.close();
}
```

---

## 5. Canonical 20-Tool Parity & Approval Policy

Aligned 1:1 with [`mcp/tools.json`](../../mcp/tools.json) (`15` Free read-only + `5` Paid: `4` read-only + `1` write tool requiring explicit human approval):

| # | Tool Name | Tier | Mode | Human Approval |
|---:|---|---|---|---|
| 1 | `search_laws` | Free | Read-only | Auto (`never`) |
| 2 | `get_article` | Free | Read-only | Auto (`never`) |
| 3 | `get_law_as_of` | Free | Read-only | Auto (`never`) |
| 4 | `check_effectiveness` | Free | Read-only | Auto (`never`) |
| 5 | `compare_versions` | Free | Read-only | Auto (`never`) |
| 6 | `get_related_laws` | Free | Read-only | Auto (`never`) |
| 7 | `get_recent_changes` | Free | Read-only | Auto (`never`) |
| 8 | `get_wiki_topic` | Free | Read-only | Auto (`never`) |
| 9 | `verify_citation` | Free | Read-only | Auto (`never`) |
| 10 | `check_obligations` | Paid | Read-only | Auto (`never`) |
| 11 | `subscribe_changes` | Paid | Write | **Required (`always`)** |
| 12 | `assess_regulatory_impact` | Paid | Read-only | Auto (`never`) |
| 13 | `search_precedents` | Free | Read-only | Auto (`never`) |
| 14 | `get_precedent` | Free | Read-only | Auto (`never`) |
| 15 | `search_templates` | Free | Read-only | Auto (`never`) |
| 16 | `get_template` | Free | Read-only | Auto (`never`) |
| 17 | `check_business_risk` | Paid | Read-only | Auto (`never`) |
| 18 | `check_invoice_vendor_risk` | Paid | Read-only | Auto (`never`) |
| 19 | `search_hs_codes` | Free | Read-only | Auto (`never`) |
| 20 | `get_hs_tariff` | Free | Read-only | Auto (`never`) |
| 21 | `search_procedures` | Free | Read-only | Auto (`never`) |
| 22 | `get_procedure` | Free | Read-only | Auto (`never`) |
| 23 | `screen_decree_141` | Free | Read-only | Auto (`never`) |
| 24 | `screen_decree_441` | Free | Read-only | Auto (`never`) |
| 25 | `check_vat_2027` | Free | Read-only | Auto (`never`) |
| 26 | `check_pit_bhxh_2026` | Free | Read-only | Auto (`never`) |

---

## 6. Security & Fail-Closed Guardrails

- **Environment Variable Secrets Only:** Always inject `DOS_API_KEY` from the runtime environment; never commit real `dos_sk_...` credentials.
- **Server-Bound Tenant Isolation:** Tenant scope is derived strictly server-side from the authenticated credential—never pass client-supplied tenant organization IDs in tool arguments.
- **Human Approval on `subscribe_changes`:** `subscribe_changes` is the sole mutating tool (registers Legal Watch notifications and HTTPS-only webhooks with SSRF protection) and must remain gated behind explicit human confirmation.
- **License:** [Apache License 2.0](../../LICENSE).
