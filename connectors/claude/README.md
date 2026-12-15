# Claude Connectors (`api.dos.ai`)

## 1. Claude.ai Web & Mobile (No GitHub Code Needed)

Mainstream users on **Claude.ai (Web / Mobile)** do **not** need to clone this repository or run any local code. Add a custom remote connector directly to:

- **Remote MCP Server URL:** `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`)
- **Authentication:** Unified `DOS.AI` API key (`dos_sk_...` across `api.dos.ai`) or 1-click `DOS.Me` OAuth 2.1 when enabled on `api.dos.ai`.

---

## 2. Claude Code (CLI)

Register the hosted MCP server in one command (reads `DOS_API_KEY` from your shell environment):

```bash
export DOS_API_KEY="dos_sk_..."
claude mcp add --transport http dos-law https://api.dos.ai/mcp/law \
  --header "Authorization: Bearer ${DOS_API_KEY}" \
  --header "MCP-Protocol-Version: 2025-03-26"
```

Or drop [`../../mcp/configs/claude-code.json`](../../mcp/configs/claude-code.json) into your project's `.mcp.json`.

---

## 3. Claude Desktop

Copy [`../../mcp/configs/claude-desktop.json`](../../mcp/configs/claude-desktop.json) into your Claude Desktop MCP config and provide `DOS_API_KEY` via your environment.

---

## 4. Anthropic Claude API (`@dos.ai/law` & `dos-law`)

Use the zero-dependency `toAnthropicTools` / `to_anthropic_tools` helper to expose all 11 canonical tools (or the 9 Free-tier read-only tools):

```ts
import { DosLawClient, createLawToolExecutor, toAnthropicTools } from "@dos.ai/law";

const law = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });
const tools = toAnthropicTools({ includePaid: false });
const runTool = createLawToolExecutor(law, { includePaid: false });
```
