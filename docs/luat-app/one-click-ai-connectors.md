# 1-Click AI Connectors (Claude, ChatGPT & Local Coding Agents)

Connect your everyday AI assistant directly to **DOS Legal Core (`https://api.dos.ai/mcp/law`)** so every answer about Vietnamese law, tax deadlines, Supreme Court Precedents, or vendor MST risk is grounded in verified `EvidencePack` citations instead of LLM hallucinations.

---

## 1. Zero-Setup Web & Mobile Connectors (No Coding Required)

Mainstream web and mobile AI apps connect directly to the hosted **Streamable HTTP MCP** server (`MCP 2025-03-26`) at:

```text
https://api.dos.ai/mcp/law
```

*(Beta environment: `https://beta-api.dos.ai/mcp/law`)*

### Claude.ai (Web & Mobile)
1. Open **Settings → Connectors → Add custom connector**.
2. Paste **`https://api.dos.ai/mcp/law`**.
3. Sign in with **1-click `DOS.Me` OAuth 2.1** (PKCE `S256`) and approve the requested scopes (`law:read`, `law:risk:read`, `law:watch:write`), or supply a `dos_sk_...` Bearer API key from [`app.dos.ai`](https://app.dos.ai).

### ChatGPT Connectors
1. Open **Settings → Connectors → Add MCP Server**.
2. Paste **`https://api.dos.ai/mcp/law`**.
3. Complete the **`DOS.Me` OAuth 2.1** consent prompt.

*(Note: `DOS.Me` Remote MCP OAuth 2.1 rolls out via Gateway `LAW_MCP_OAUTH_ENABLED`; `dos_sk_...` Bearer API keys work immediately on both Production and Beta.)*

---

## 2. What Your AI Assistant Can Do Immediately (18 MCP Tools)

Once connected, your AI assistant gains access to all **18 structured tools**:
- **Legal Research & Temporal Diffs:** `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`
- **Anti-Hallucination & Compliance:** `verify_citation`, `check_obligations`, `assess_regulatory_impact`, `subscribe_changes`
- **Supreme Court Precedents:** `search_precedents`, `get_precedent`
- **Official Legal Templates & Forms:** `search_templates`, `get_template`
- **Business & E-Invoice Risk:** `check_business_risk`, `check_invoice_vendor_risk`

---

## 3. Local IDEs & Coding CLIs in One Command

If you use **Claude Code, Claude Desktop, Cursor, VS Code Copilot, Windsurf, Gemini CLI, OpenAI Codex CLI, Zed, Cline/Roo Code, JetBrains AI, Cherry Studio, Antigravity, DOSClaw, OpenCode, Goose, Continue.dev, or Amazon Q Developer**, generate your MCP config (and non-destructively merge existing JSON configs) automatically:

```bash
# Generate config for any of the 17 supported clients (or run `init --list`)
npx --package @dos.ai/law dos-law-check init claude-code
npx --package @dos.ai/law dos-law-check init cursor
npx --package @dos.ai/law dos-law-check init vscode
npx --package @dos.ai/law dos-law-check init antigravity

# Verify your REST + MCP connectivity without printing secrets
npx --package @dos.ai/law dos-law-check doctor
```

For legacy **`stdio`-only** MCP clients, use the built-in zero-dependency bridge:

```bash
DOS_API_KEY="dos_sk_..." npx -y --package @dos.ai/law dos-law-check mcp-proxy
```

---

## Next Steps
- Install the [9 Vietnamese Legal Agent Skills](../ecosystem/ai-connectors-and-skills.md) (`npx skills add DOS/Luat`)
- Review full schemas in the [MCP Server Tool Reference](../mcp-tools.md)
- See detailed per-client setup in [17 Local MCP Clients](../integrations/mcp-clients.md)
