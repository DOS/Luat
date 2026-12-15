# MCP Client Setup: Claude, Gemini CLI, Codex, VS Code, Cursor, Antigravity & DOSClaw

All clients connect to the hosted **Streamable HTTP MCP (`2025-03-26`)** server at `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`) with zero local server installation. For **Claude.ai Web/Mobile**, **ChatGPT Connectors**, **ChatGPT Custom GPT Actions**, and **Claude Code / Gemini CLI / Codex CLI / VS Code** guides, see [`../../connectors/README.md`](../../connectors/README.md).

## Prerequisites

1. Issue a unified `dos_sk_...` API key at **[https://app.dos.ai](https://app.dos.ai)** via `DOS.Me` SSO (see **[https://luat.app/api-mcp](https://luat.app/api-mcp)** for endpoint details).
2. Export `DOS_API_KEY` in your shell or secret manager — **never** commit a real key to Git:

```bash
export DOS_API_KEY="dos_sk_..."
```

---

## 1. Claude Desktop

Copy [`../../mcp/configs/claude-desktop.json`](../../mcp/configs/claude-desktop.json) into your Claude Desktop MCP configuration:

```json
{
  "mcpServers": {
    "dos-law": {
      "type": "http",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
```

## 2. Cursor

Copy [`../../mcp/configs/cursor.json`](../../mcp/configs/cursor.json) into `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "dos-law": {
      "url": "https://api.dos.ai/mcp/law",
      "transport": "streamable-http",
      "headers": {
        "Authorization": "Bearer ${env:DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
```

## 3. Antigravity

Copy [`../../mcp/configs/antigravity.json`](../../mcp/configs/antigravity.json) into your Antigravity MCP config (`mcp_config.json`):

```json
{
  "mcpServers": {
    "dos-law": {
      "serverUrl": "https://api.dos.ai/mcp/law",
      "transport": "streamable-http",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
```

## 4. OpenClaw / DOSClaw

Copy [`../../mcp/configs/dosclaw.json`](../../mcp/configs/dosclaw.json) into your agent runtime configuration:

```json
{
  "mcp": {
    "servers": {
      "dos-law": {
        "transport": "streamable-http",
        "url": "https://api.dos.ai/mcp/law",
        "protocolVersion": "2025-03-26",
        "headers": {
          "Authorization": "Bearer ${DOS_API_KEY}"
        }
      }
    }
  }
}
```

---

## Verifying the Connection

1. Restart or reload MCP servers in your client and confirm all **11 tools** (`search_laws` through `subscribe_changes`) appear in the tool list.
2. Run a sanity prompt:
   > *"Check whether `vn/nd/2020/123-nd-cp/art-10/cl-2` was effective on `2025-12-31` using `check_effectiveness`, and cite the exact `valid_range` and `official_url`."*
3. Or run the standalone connectivity example from [`../../examples/README.md`](../../examples/README.md).
