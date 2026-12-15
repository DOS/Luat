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

## Ready-to-Use Client Config Templates

| Client | Template File |
|---|---|
| **Claude Desktop** | [`configs/claude-desktop.json`](./configs/claude-desktop.json) |
| **Claude Code** | [`configs/claude-code.json`](./configs/claude-code.json) |
| **Gemini CLI** | [`configs/gemini-cli.json`](./configs/gemini-cli.json) |
| **OpenAI Codex CLI** | [`configs/codex-cli.toml`](./configs/codex-cli.toml) |
| **VS Code Copilot** | [`configs/vscode.json`](./configs/vscode.json) |
| **Cursor** | [`configs/cursor.json`](./configs/cursor.json) |
| **Antigravity** | [`configs/antigravity.json`](./configs/antigravity.json) |
| **OpenClaw / DOSClaw** | [`configs/dosclaw.json`](./configs/dosclaw.json) |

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
