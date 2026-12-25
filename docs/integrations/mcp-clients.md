# MCP Client Setup: 17 Local CLI, IDE & Desktop Clients

All clients connect to the hosted **Streamable HTTP MCP (`2025-03-26`)** server at `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`) with zero local server installation. For **Claude.ai Web/Mobile**, **ChatGPT Connectors**, **ChatGPT Custom GPT Actions**, and **Claude Code / Gemini CLI / Codex CLI / VS Code** guides, see [`../../connectors/README.md`](../../connectors/README.md).

Generate any of the 17 local client configs — and non-destructively merge existing **JSON** configs — with `@dos.ai/law` or `dos-law` (TOML/YAML configs for `codex-cli`, `goose`, and `continue` are not auto-merged; back up existing files and add the `dos-law` block manually, or pass `--force` only to overwrite the entire file):

```bash
npx --package @dos.ai/law dos-law-check init <client> [--write <path>] [--force] [--format json|toml|yaml] [--dry-run]
# List all 17 clients: dos-law-check init --list
# Clients: claude-desktop, claude-code, gemini-cli, codex-cli, vscode, cursor, antigravity, dosclaw, windsurf, zed, cline, jetbrains, cherry-studio, opencode, goose, continue, amazon-q
```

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

## 5. Windsurf (Cascade MCP)

Merge [`../../mcp/configs/windsurf.json`](../../mcp/configs/windsurf.json) into `~/.codeium/windsurf/mcp_config.json` (or run `dos-law-check init windsurf --write ~/.codeium/windsurf/mcp_config.json --force`):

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

## 6. Zed

Merge [`../../mcp/configs/zed.json`](../../mcp/configs/zed.json) into `~/.config/zed/settings.json` (or run `dos-law-check init zed --write ~/.config/zed/settings.json --force`):

```json
{
  "context_servers": {
    "dos-law": {
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
```

## 7. Cline / Roo Code

Merge [`../../mcp/configs/cline.json`](../../mcp/configs/cline.json) into `cline_mcp_settings.json` (Cline) or `.roo/mcp.json` (Roo Code):

```json
{
  "mcpServers": {
    "dos-law": {
      "type": "streamableHttp",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
```

## 8. JetBrains AI Assistant / Junie

Paste or merge [`../../mcp/configs/jetbrains.json`](../../mcp/configs/jetbrains.json) under **Settings | Tools | AI Assistant | Model Context Protocol (MCP)** (or `~/.jetbrains/mcp/mcp.json`):

```json
{
  "mcpServers": {
    "dos-law": {
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
```

## 9. Cherry Studio

Import [`../../mcp/configs/cherry-studio.json`](../../mcp/configs/cherry-studio.json) in Cherry Studio (**Settings → MCP Servers → + Add → Import from JSON**):

```json
{
  "mcpServers": {
    "dos-law": {
      "type": "streamableHttp",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
```

## 10. Claude Code, Gemini CLI, OpenAI Codex CLI & VS Code Copilot

- **Claude Code:** [`../../mcp/configs/claude-code.json`](../../mcp/configs/claude-code.json) (`.mcp.json`) or `dos-law-check init claude-code --write .mcp.json --force`
- **Gemini CLI:** [`../../mcp/configs/gemini-cli.json`](../../mcp/configs/gemini-cli.json) (`~/.gemini/settings.json`) or `dos-law-check init gemini-cli --write ~/.gemini/settings.json --force`
- **OpenAI Codex CLI:** [`../../mcp/configs/codex-cli.toml`](../../mcp/configs/codex-cli.toml) (`~/.codex/config.toml`) — run `dos-law-check init codex-cli` to print the TOML snippet (or `--write ~/.codex/config.toml` when creating a new file; if `~/.codex/config.toml` already exists, back it up and append the `[mcp_servers.dos_law]` block manually rather than passing `--force`, which replaces the whole TOML file)
- **VS Code Copilot:** [`../../mcp/configs/vscode.json`](../../mcp/configs/vscode.json) (`.vscode/mcp.json`) or `dos-law-check init vscode --write .vscode/mcp.json --force`

## 11. OpenCode, Goose, Continue.dev & Amazon Q Developer

- **OpenCode:** [`../../mcp/configs/opencode.json`](../../mcp/configs/opencode.json) (`opencode.json`) or `dos-law-check init opencode --write opencode.json --force`
- **Goose:** [`../../mcp/configs/goose.yaml`](../../mcp/configs/goose.yaml) (`~/.config/goose/config.yaml`) — run `dos-law-check init goose` to print the YAML snippet (or `--write ~/.config/goose/config.yaml` when creating a new file; if `~/.config/goose/config.yaml` already exists, back it up and add the `dos-law` block under `extensions:` manually rather than passing `--force`, which replaces the whole YAML file)
- **Continue.dev:** [`../../mcp/configs/continue.yaml`](../../mcp/configs/continue.yaml) (`.continue/mcpServers/dos-law.yaml`) or `dos-law-check init continue --write .continue/mcpServers/dos-law.yaml` (dedicated per-server YAML file; pass `--force` only to overwrite an existing `dos-law.yaml`)
- **Amazon Q Developer:** [`../../mcp/configs/amazon-q.json`](../../mcp/configs/amazon-q.json) (`~/.aws/amazonq/mcp.json`) or `dos-law-check init amazon-q --write ~/.aws/amazonq/mcp.json --force`

---

## Verifying the Connection

1. Restart or reload MCP servers in your client and confirm all **22 tools** appear in the tool list.
2. Run a sanity prompt:
   > *"Check whether `vn/nd/2020/123-nd-cp/art-10/cl-2` was effective on `2025-12-31` using `check_effectiveness`, and cite the exact `valid_range` and `official_url`."*
3. Or run the standalone connectivity example from [`../../examples/README.md`](../../examples/README.md).
