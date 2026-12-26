# AI Client Connectors (`api.dos.ai` · `/mcp/law` & `/v1/law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Connect **[Luat.app API & MCP](https://luat.app/api-mcp)** via the unified **`api.dos.ai`** gateway (Vietnamese bitemporal legal intelligence, `MCP 2025-03-26` at `https://api.dos.ai/mcp/law` + OpenAPI v1 at `https://api.dos.ai/v1/law`) to mainstream AI chat apps, local coding CLIs/IDEs, Custom GPTs, and agent frameworks — **1 unified base domain (`api.dos.ai`) + 1 `dos_sk_...` API key across the entire DOS ecosystem**.

> **Mainstream Web Users (Claude.ai Web/Mobile & ChatGPT Connectors):** You do **not** need to clone GitHub or install any local code. Simply connect directly to the hosted Remote MCP URL `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`) — supports **26 structured MCP tools** (**21 Free read-only + 5 Paid**: `check_obligations`, `subscribe_changes`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`) with either a unified `dos_sk_...` Bearer API key from [`app.dos.ai`](https://app.dos.ai) or **1-click `DOS.Me` OAuth 2.1** sign-in.
>
> This directory focuses on **local developer tools (CLIs & IDEs)**, **ChatGPT Custom GPT Actions**, and **SDK adapters** that need declarative config files or trimmed OpenAPI schemas.

---

## Remote MCP OAuth 2.1 (1-Click `DOS.Me` Setup)

`https://api.dos.ai/mcp/law` supports dual authentication — **`dos_sk_...` Bearer API keys** (for scripts, CI, and headless agents) and **OAuth 2.1 Authorization Code + PKCE S256** backed by **DOS.Me SSO** (for 1-click user sign-in, rolled out on the Gateway via `LAW_MCP_OAUTH_ENABLED`):

- **Standards:** RFC 9728 Protected Resource Metadata (`GET /.well-known/oauth-protected-resource/mcp/law`), RFC 8414 Authorization Server Metadata, RFC 7591 Dynamic Client Registration (`POST /oauth/law/register`), RFC 8707 Resource Indicators, PKCE `S256` (`GET /oauth/law/authorize`, `POST /oauth/law/token`), and RFC 7009 Token Revocation (`POST /oauth/law/revoke`).
- **Scopes:**
  - `law:read` — Search Vietnamese laws, Supreme Court Precedents, official Legal Templates, check point-in-time effectiveness, and verify citations (15 Free-tier read-only tools).
  - `law:risk:read` — Check Vietnamese taxpayer registration status, public risk bulletins, and e-invoice vendor risk (`check_business_risk`, `check_invoice_vendor_risk`).
  - `law:watch:write` — Register Legal Watch subscriptions, manage MST watchlists, and configure HTTPS webhooks (`subscribe_changes`).
- **1-Click Client Flows:**
  - **Claude.ai (Web / Mobile):** Settings → Connectors → Add custom connector → paste `https://api.dos.ai/mcp/law` → sign in with `DOS.Me` and approve scopes.
  - **ChatGPT Connectors:** Settings → Connectors → Add MCP Server → paste `https://api.dos.ai/mcp/law` → complete `DOS.Me` OAuth 2.1 consent.
  - **Cursor / VS Code:** Add `https://api.dos.ai/mcp/law` as a remote Streamable HTTP MCP server without a static `Authorization` header to trigger interactive OAuth 2.1 sign-in (or keep `Bearer ${env:DOS_API_KEY}` / `${input:dos_api_key}` for API-key workflows).

---

## Connector Matrix

| Surface | Integration Method | Files / Guide |
|---|---|---|
| **Claude.ai (Web / Mobile)** | Direct Remote MCP (`https://api.dos.ai/mcp/law`) — no GitHub code required | [`claude/README.md`](./claude/README.md) |
| **Claude Desktop** | Local MCP JSON config | [`../mcp/configs/claude-desktop.json`](../mcp/configs/claude-desktop.json), [`claude/README.md`](./claude/README.md) |
| **Claude Code** | `.mcp.json` or `claude mcp add --transport http` | [`../mcp/configs/claude-code.json`](../mcp/configs/claude-code.json), [`claude/README.md`](./claude/README.md) |
| **Claude Code Plugin (`dos-law`)** | Self-contained plugin bundle (`.mcp.json` + `/dos-law:luat-search`, `/dos-law:luat-verify`, `/dos-law:luat-audit`) | [`claude-code-plugin/README.md`](./claude-code-plugin/README.md), [`claude-code-plugin/.claude-plugin/plugin.json`](./claude-code-plugin/.claude-plugin/plugin.json) |
| **Cursor / Windsurf / Copilot / `CLAUDE.md` AI Rules** | Drop-in legal citation & `as_of_date` rule packs | [`ai-rules/README.md`](./ai-rules/README.md) |
| **MCP & AI Directories (Glama, Smithery, PulseMCP, Awesome MCP)** | Root directory manifests + submission playbook (`glama.json`, `smithery.yaml`, 16-tool listing) | [`../glama.json`](../glama.json), [`../smithery.yaml`](../smithery.yaml), [`directories/README.md`](./directories/README.md) |
| **OpenAI Apps SDK, Responses API & ChatGPT Remote MCP** | Drop-in 16-tool Responses API MCP config, ChatGPT Connector & Apps SDK annotation map | [`openai-apps/README.md`](./openai-apps/README.md), [`openai-apps/responses-mcp.json`](./openai-apps/responses-mcp.json), [`openai-apps/apps-sdk-manifest.json`](./openai-apps/apps-sdk-manifest.json) |
| **Gemini CLI Extension & Vertex AI Agent Builder** | Official Gemini CLI extension (`gemini-extension.json` + `GEMINI.md` guardrails) & 16-tool Vertex AI template | [`gemini-extensions/README.md`](./gemini-extensions/README.md), [`gemini-extensions/gemini-extension.json`](./gemini-extensions/gemini-extension.json), [`gemini-extensions/vertex-ai-tool.json`](./gemini-extensions/vertex-ai-tool.json) |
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
| **OpenCode** | `opencode.json` (`type: "remote"` Streamable HTTP) | [`../mcp/configs/opencode.json`](../mcp/configs/opencode.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Goose** | `~/.config/goose/config.yaml` (`streamable_http`) | [`../mcp/configs/goose.yaml`](../mcp/configs/goose.yaml), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Continue.dev** | `.continue/mcpServers/dos-law.yaml` (`streamable-http`) | [`../mcp/configs/continue.yaml`](../mcp/configs/continue.yaml), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Amazon Q Developer** | `~/.aws/amazonq/mcp.json` (`type: "http"`) | [`../mcp/configs/amazon-q.json`](../mcp/configs/amazon-q.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Agent Frameworks MCP Configs (LangGraph, AutoGen v0.4+, Haystack 2.x, Vercel AI SDK v6+)** | Drop-in 22-tool Streamable HTTP MCP manifests with fail-closed `subscribe_changes` approval policy | [`agent-frameworks/README.md`](./agent-frameworks/README.md), [`agent-frameworks/langgraph-mcp.json`](./agent-frameworks/langgraph-mcp.json), [`agent-frameworks/autogen-mcp-workbench.json`](./agent-frameworks/autogen-mcp-workbench.json), [`agent-frameworks/haystack-mcp-toolset.json`](./agent-frameworks/haystack-mcp-toolset.json), [`agent-frameworks/vercel-ai-sdk-mcp.json`](./agent-frameworks/vercel-ai-sdk-mcp.json) |
| **OpenAI, Claude, Gemini & Vercel AI SDKs** | Zero-dependency tool adapters in `@dos.ai/law` & `dos-law` | [`../docs/integrations/README.md`](../docs/integrations/README.md) |

Generate any of the 17 local CLI/IDE configs (and non-destructively merge existing JSON configs; TOML/YAML files are not auto-merged and require manual appending or explicit `--force` overwrite) in one command via `npx --package @dos.ai/law dos-law-check init <client> [--write <path>] [--force] [--format json|toml|yaml] [--dry-run]` (or `dos-law-check init --list`), and verify your end-to-end MCP connection (or run offline CI smoke checks) via `npx --package @dos.ai/law dos-law-check mcp-test --mock --all` (or `dos-law-check mcp-test --mock --all` in Python `dos-law`).

> **Legacy `stdio`-only MCP clients:** If your MCP client does not yet support remote Streamable HTTP (`2025-03-26`), bridge `stdin`/`stdout` to `https://api.dos.ai/mcp/law` with `npx -y --package @dos.ai/law dos-law-check mcp-proxy` (reads `DOS_API_KEY` from the environment; never embed real keys in config files).

## Security Rules

- Never hardcode real `dos_sk_...` keys in committed files — always reference environment variables (`DOS_API_KEY`) or secret prompts.
- All tenant context is strictly bound server-side on `api.dos.ai` from the authenticated credential and is never exposed as a tool parameter.
