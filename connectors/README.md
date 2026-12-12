# AI Client Connectors (`law.dos.ai`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Connect **[law.dos.ai](https://law.dos.ai)** (Vietnamese bitemporal legal intelligence, `MCP 2025-03-26` + OpenAPI v1) to mainstream AI chat apps, local coding CLIs/IDEs, Custom GPTs, and agent frameworks.

> **Mainstream Web Users (Claude.ai Web/Mobile & ChatGPT Connectors):** You do **not** need to clone GitHub or install any local code. Simply connect directly to the hosted Remote MCP URL `https://law.dos.ai/mcp` (currently using a `dos_sk_...` Bearer token; 1-click `DOS.Me` OAuth 2.1 sign-in is managed server-side on `law.dos.ai`).
>
> This directory focuses on **local developer tools (CLIs & IDEs)**, **ChatGPT Custom GPT Actions**, and **SDK adapters** that need declarative config files or trimmed OpenAPI schemas.

---

## Connector Matrix

| Surface | Integration Method | Files / Guide |
|---|---|---|
| **Claude.ai (Web / Mobile)** | Direct Remote MCP (`https://law.dos.ai/mcp`) — no GitHub code required | [`claude/README.md`](./claude/README.md) |
| **Claude Desktop** | Local MCP JSON config | [`../mcp/configs/claude-desktop.json`](../mcp/configs/claude-desktop.json), [`claude/README.md`](./claude/README.md) |
| **Claude Code** | `.mcp.json` or `claude mcp add --transport http` | [`../mcp/configs/claude-code.json`](../mcp/configs/claude-code.json), [`claude/README.md`](./claude/README.md) |
| **ChatGPT Connectors** | Direct Remote MCP (`https://law.dos.ai/mcp`) — no GitHub code required | [`chatgpt/README.md`](./chatgpt/README.md) |
| **ChatGPT Custom GPT Actions** | Trimmed 10-operation read-only OpenAPI 3.1.0 JSON | [`chatgpt/openapi-custom-gpt.json`](./chatgpt/openapi-custom-gpt.json), [`chatgpt/README.md`](./chatgpt/README.md) |
| **OpenAI Codex CLI** | `~/.codex/config.toml` (`bearer_token_env_var`) | [`../mcp/configs/codex-cli.toml`](../mcp/configs/codex-cli.toml) |
| **Gemini CLI** | `~/.gemini/settings.json` (`httpUrl`) | [`../mcp/configs/gemini-cli.json`](../mcp/configs/gemini-cli.json), [`gemini/README.md`](./gemini/README.md) |
| **VS Code Copilot** | `.vscode/mcp.json` (`servers` + secret prompt input) | [`../mcp/configs/vscode.json`](../mcp/configs/vscode.json) |
| **Cursor / Antigravity / DOSClaw** | Local Streamable HTTP MCP configs | [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **OpenAI, Claude, Gemini & Vercel AI SDKs** | Zero-dependency tool adapters in `@dos.ai/law-sdk` & `dos-law-sdk` | [`../docs/integrations/README.md`](../docs/integrations/README.md) |

Generate or merge any of the 8 local CLI/IDE configs in one command via `npx --package @dos.ai/law-sdk dos-law-check init <client> [--write <path>] [--force]`.

> **Legacy `stdio`-only MCP clients:** If your MCP client does not yet support remote Streamable HTTP (`2025-03-26`), bridge `stdin`/`stdout` to `https://law.dos.ai/mcp` with `npx -y --package @dos.ai/law-sdk dos-law-check mcp-proxy` (reads `DOS_API_KEY` from the environment; never embed real keys in config files).

## Security Rules

- Never hardcode real `dos_sk_...` keys in committed files — always reference environment variables (`DOS_API_KEY`) or secret prompts.
- All tenant context (`tenant_org_id`) is strictly bound server-side on `law.dos.ai` and is never exposed as a tool parameter.
