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

## Ready-to-Use Client Config Templates (13 Local Clients)

| Client | Template File | `dos-law-check init` Target |
|---|---|---|
| **Claude Desktop** | [`configs/claude-desktop.json`](./configs/claude-desktop.json) | `dos-law-check init claude-desktop` |
| **Claude Code** | [`configs/claude-code.json`](./configs/claude-code.json) | `dos-law-check init claude-code` |
| **Gemini CLI** | [`configs/gemini-cli.json`](./configs/gemini-cli.json) | `dos-law-check init gemini-cli` |
| **OpenAI Codex CLI** | [`configs/codex-cli.toml`](./configs/codex-cli.toml) | `dos-law-check init codex-cli` |
| **VS Code Copilot** | [`configs/vscode.json`](./configs/vscode.json) | `dos-law-check init vscode` |
| **Cursor** | [`configs/cursor.json`](./configs/cursor.json) | `dos-law-check init cursor` |
| **Antigravity** | [`configs/antigravity.json`](./configs/antigravity.json) | `dos-law-check init antigravity` |
| **OpenClaw / DOSClaw** | [`configs/dosclaw.json`](./configs/dosclaw.json) | `dos-law-check init dosclaw` |
| **Windsurf** | [`configs/windsurf.json`](./configs/windsurf.json) | `dos-law-check init windsurf` |
| **Zed** | [`configs/zed.json`](./configs/zed.json) | `dos-law-check init zed` |
| **Cline / Roo Code** | [`configs/cline.json`](./configs/cline.json) | `dos-law-check init cline` |
| **JetBrains AI** | [`configs/jetbrains.json`](./configs/jetbrains.json) | `dos-law-check init jetbrains` |
| **Cherry Studio** | [`configs/cherry-studio.json`](./configs/cherry-studio.json) | `dos-law-check init cherry-studio` |

Print or non-destructively write/merge any of the 13 local client configs via `@dos.ai/law` (`npx --package @dos.ai/law dos-law-check init <client> [--write <path>] [--force]`) or `dos-law` (`dos-law-check init <client>`).

For Claude.ai Web/Mobile, ChatGPT Connectors, ChatGPT Custom GPT Actions, and Gemini/Claude/OpenAI SDK adapters, see [`../connectors/README.md`](../connectors/README.md).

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
