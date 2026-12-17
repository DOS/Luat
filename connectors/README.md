# AI Client Connectors (`api.dos.ai` · `/mcp/law` & `/v1/law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Connect **[Luat.app API & MCP](https://luat.app/api-mcp)** via the unified **`api.dos.ai`** gateway (Vietnamese bitemporal legal intelligence, `MCP 2025-03-26` at `https://api.dos.ai/mcp/law` + OpenAPI v1 at `https://api.dos.ai/v1/law`) to mainstream AI chat apps, local coding CLIs/IDEs, Custom GPTs, and agent frameworks — **1 unified base domain (`api.dos.ai`) + 1 `dos_sk_...` API key across the entire DOS ecosystem** (replaces the retired `law.dos.ai` subdomain).

> **Mainstream Web Users (Claude.ai Web/Mobile & ChatGPT Connectors):** You do **not** need to clone GitHub or install any local code. Simply connect directly to the hosted Remote MCP URL `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`, using a unified `dos_sk_...` Bearer token from [`app.dos.ai`](https://app.dos.ai); 1-click `DOS.Me` OAuth 2.1 sign-in is managed server-side on `api.dos.ai`).
>
> This directory focuses on **local developer tools (CLIs & IDEs)**, **ChatGPT Custom GPT Actions**, and **SDK adapters** that need declarative config files or trimmed OpenAPI schemas.

---

## Connector Matrix

| Surface | Integration Method | Files / Guide |
|---|---|---|
| **Claude.ai (Web / Mobile)** | Direct Remote MCP (`https://api.dos.ai/mcp/law`) — no GitHub code required | [`claude/README.md`](./claude/README.md) |
| **Claude Desktop** | Local MCP JSON config | [`../mcp/configs/claude-desktop.json`](../mcp/configs/claude-desktop.json), [`claude/README.md`](./claude/README.md) |
| **Claude Code** | `.mcp.json` or `claude mcp add --transport http` | [`../mcp/configs/claude-code.json`](../mcp/configs/claude-code.json), [`claude/README.md`](./claude/README.md) |
| **Claude Code Plugin (`dos-law`)** | Self-contained plugin bundle (`.mcp.json` + `/dos-law:luat-search`, `/dos-law:luat-verify`, `/dos-law:luat-audit`) | [`claude-code-plugin/README.md`](./claude-code-plugin/README.md), [`claude-code-plugin/.claude-plugin/plugin.json`](./claude-code-plugin/.claude-plugin/plugin.json) |
| **Cursor / Windsurf / Copilot / `CLAUDE.md` AI Rules** | Drop-in legal citation & `as_of_date` rule packs | [`ai-rules/README.md`](./ai-rules/README.md) |
| **ChatGPT Connectors** | Direct Remote MCP (`https://api.dos.ai/mcp/law`) — no GitHub code required | [`chatgpt/README.md`](./chatgpt/README.md) |
| **ChatGPT Custom GPT Actions** | Trimmed 10-operation read-only OpenAPI 3.1.0 JSON | [`chatgpt/openapi-custom-gpt.json`](./chatgpt/openapi-custom-gpt.json), [`chatgpt/README.md`](./chatgpt/README.md) |
| **OpenAI Codex CLI** | `~/.codex/config.toml` (`bearer_token_env_var`) | [`../mcp/configs/codex-cli.toml`](../mcp/configs/codex-cli.toml) |
| **Gemini CLI** | `~/.gemini/settings.json` (`httpUrl`) | [`../mcp/configs/gemini-cli.json`](../mcp/configs/gemini-cli.json), [`gemini/README.md`](./gemini/README.md) |
| **VS Code Copilot** | `.vscode/mcp.json` (`servers` + secret prompt input) | [`../mcp/configs/vscode.json`](../mcp/configs/vscode.json) |
| **Cursor** | `.cursor/mcp.json` (`streamable-http`) | [`../mcp/configs/cursor.json`](../mcp/configs/cursor.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Windsurf** | `~/.codeium/windsurf/mcp_config.json` (`serverUrl`) | [`../mcp/configs/windsurf.json`](../mcp/configs/windsurf.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Zed** | `~/.config/zed/settings.json` (`context_servers`) | [`../mcp/configs/zed.json`](../mcp/configs/zed.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Cline / Roo Code** | `cline_mcp_settings.json` / `.roo/mcp.json` (`streamableHttp`) | [`../mcp/configs/cline.json`](../mcp/configs/cline.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **JetBrains AI** | `~/.jetbrains/mcp/mcp.json` (`mcpServers` HTTP) | [`../mcp/configs/jetbrains.json`](../mcp/configs/jetbrains.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Cherry Studio** | Settings → MCP Servers → Import JSON (`streamableHttp`) | [`../mcp/configs/cherry-studio.json`](../mcp/configs/cherry-studio.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Antigravity / DOSClaw** | Local Streamable HTTP MCP configs | [`../mcp/configs/antigravity.json`](../mcp/configs/antigravity.json), [`../mcp/configs/dosclaw.json`](../mcp/configs/dosclaw.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **OpenAI, Claude, Gemini & Vercel AI SDKs** | Zero-dependency tool adapters in `@dos.ai/law` & `dos-law` | [`../docs/integrations/README.md`](../docs/integrations/README.md) |

Generate or merge any of the 13 local CLI/IDE configs in one command via `npx --package @dos.ai/law dos-law-check init <client> [--write <path>] [--force]`.

> **Legacy `stdio`-only MCP clients:** If your MCP client does not yet support remote Streamable HTTP (`2025-03-26`), bridge `stdin`/`stdout` to `https://api.dos.ai/mcp/law` with `npx -y --package @dos.ai/law dos-law-check mcp-proxy` (reads `DOS_API_KEY` from the environment; never embed real keys in config files).

## Security Rules

- Never hardcode real `dos_sk_...` keys in committed files — always reference environment variables (`DOS_API_KEY`) or secret prompts.
- All tenant context (`tenant_org_id`) is strictly bound server-side on `api.dos.ai` and is never exposed as a tool parameter.
