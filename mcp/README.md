# DOS Law MCP Connectors (`MCP 2025-03-26`)

Connect any **Streamable HTTP JSON-RPC 2.0** (`MCP 2025-03-26`) client to the hosted Vietnamese Legal Intelligence MCP server under the unified `api.dos.ai` gateway (1 base domain `api.dos.ai` + 1 `dos_sk_...` API key across the entire DOS ecosystem; replaces the retired `law.dos.ai` subdomain):

```text
Production: https://api.dos.ai/mcp/law
Beta:       https://beta-api.dos.ai/mcp/law
```

## Authentication

All MCP requests require a `DOS.AI` API key (`dos_sk_...`) passed via the `Authorization` header:

```text
Authorization: Bearer ${DOS_API_KEY}
```

> **Security Hygiene:** Never hardcode real `dos_sk_...` keys in config files committed to Git. Always inject `DOS_API_KEY` from your environment or secret manager.

## Ready-to-Use Client Config Templates (17 Local Clients)

| Client | Template File | Default Target Path | `dos-law-check init` Target |
|---|---|---|---|
| **Claude Desktop** | [`configs/claude-desktop.json`](./configs/claude-desktop.json) | `claude_desktop_config.json` | `dos-law-check init claude-desktop` |
| **Claude Code** | [`configs/claude-code.json`](./configs/claude-code.json) | `.mcp.json` | `dos-law-check init claude-code` |
| **Gemini CLI** | [`configs/gemini-cli.json`](./configs/gemini-cli.json) | `~/.gemini/settings.json` | `dos-law-check init gemini-cli` |
| **OpenAI Codex CLI** | [`configs/codex-cli.toml`](./configs/codex-cli.toml) | `~/.codex/config.toml` | `dos-law-check init codex-cli` |
| **VS Code Copilot** | [`configs/vscode.json`](./configs/vscode.json) | `.vscode/mcp.json` | `dos-law-check init vscode` |
| **Cursor** | [`configs/cursor.json`](./configs/cursor.json) | `.cursor/mcp.json` | `dos-law-check init cursor` |
| **Antigravity** | [`configs/antigravity.json`](./configs/antigravity.json) | `mcp_config.json` | `dos-law-check init antigravity` |
| **OpenClaw / DOSClaw** | [`configs/dosclaw.json`](./configs/dosclaw.json) | `openclaw.json` | `dos-law-check init dosclaw` |
| **Windsurf** | [`configs/windsurf.json`](./configs/windsurf.json) | `~/.codeium/windsurf/mcp_config.json` | `dos-law-check init windsurf` |
| **Zed** | [`configs/zed.json`](./configs/zed.json) | `~/.config/zed/settings.json` | `dos-law-check init zed` |
| **Cline / Roo Code** | [`configs/cline.json`](./configs/cline.json) | `cline_mcp_settings.json` | `dos-law-check init cline` |
| **JetBrains AI** | [`configs/jetbrains.json`](./configs/jetbrains.json) | `~/.jetbrains/mcp/mcp.json` | `dos-law-check init jetbrains` |
| **Cherry Studio** | [`configs/cherry-studio.json`](./configs/cherry-studio.json) | `cherry-studio-mcp.json` | `dos-law-check init cherry-studio` |
| **OpenCode** | [`configs/opencode.json`](./configs/opencode.json) | `opencode.json` | `dos-law-check init opencode` |
| **Goose (Block)** | [`configs/goose.yaml`](./configs/goose.yaml) | `~/.config/goose/config.yaml` | `dos-law-check init goose` |
| **Continue.dev** | [`configs/continue.yaml`](./configs/continue.yaml) | `.continue/mcpServers/dos-law.yaml` | `dos-law-check init continue` |
| **Amazon Q Developer** | [`configs/amazon-q.json`](./configs/amazon-q.json) | `~/.aws/amazonq/mcp.json` | `dos-law-check init amazon-q` |

List, preview (`--dry-run`), print, or non-destructively write/merge any of the 17 local client configs via `@dos.ai/law` (`npx --package @dos.ai/law dos-law-check init [--list] [<client>] [--format <raw|text|json|toml|yaml>] [--write <path>] [--dry-run] [--force]`) or `dos-law` (`dos-law-check init <client>`).

For Claude.ai Web/Mobile, ChatGPT Connectors, ChatGPT Custom GPT Actions, and Gemini/Claude/OpenAI SDK adapters, see [`../connectors/README.md`](../connectors/README.md).

## Disclaimer / Tuyên bố miễn trừ trách nhiệm

- **EN:** Not legal advice, not tax advice, and not professional advice. DOS Law MCP tools provide general Vietnamese statutory, regulatory, tariff, and administrative-procedure information for technical reference only. Always verify against official Vietnamese government publications and consult a licensed Vietnamese lawyer or certified tax adviser before making legal, tax, compliance, or filing decisions.
- **VI:** Không phải tư vấn pháp lý, không phải tư vấn thuế và không phải tư vấn chuyên môn. Các công cụ DOS Law MCP chỉ cung cấp thông tin tham khảo chung về văn bản quy phạm pháp luật, biểu thuế và thủ tục hành chính Việt Nam. Luôn đối chiếu văn bản chính thức của cơ quan nhà nước có thẩm quyền và tham vấn luật sư hành nghề hoặc đại lý thuế/chuyên gia có chứng chỉ trước khi đưa ra quyết định pháp lý, thuế hoặc tuân thủ.

## Exposed Tools (11 Structured Tools)

The full machine-readable manifest is in [`tools.json`](./tools.json) and detailed docs are in [`../docs/mcp-tools.md`](../docs/mcp-tools.md):

1. `search_laws(query, domains?, as_of_date?, min_tier?, doc_type?, status?, issuer?, year?, search_in?, scope?, province?, limit?)`
2. `get_article(node_uri, as_of_date?)`
3. `get_law_as_of(doc_uri, as_of_date, locale?)`
4. `check_effectiveness(doc_uri_or_node_uri, as_of_date)`
5. `compare_versions(node_uri, date_a, date_b)`
6. `get_related_laws(doc_uri, relation_types?, depth?)`
7. `get_recent_changes(since_date, domains?, impact_level?)`
8. `get_wiki_topic(slug_or_query, include_stale?)`
9. `verify_citation(claim_text, cited_doc_number, cited_article?, as_of_date?)`
10. `check_obligations(entity_profile, period_ym)`
11. `subscribe_changes(domains, doc_uris?, entity_profile_id?, webhook_url)`

### Security Notes for `subscribe_changes`
- **`tenant_org_id` is strictly server-bound:** It is derived exclusively from the verified `api.dos.ai` gateway claim and is **never** accepted as a tool parameter.
- **Webhook SSRF Protection:** `webhook_url` enforces HTTPS-only delivery and blocks loopback, RFC 1918 private networks, link-local, and cloud metadata IP ranges.
- **Signing Secret:** A unique high-entropy HMAC-SHA256 signing secret is returned once upon subscription creation. Verify incoming deliveries using `@dos.ai/law` or `dos-law`.
