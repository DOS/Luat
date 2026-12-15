# ChatGPT & OpenAI Connectors (`api.dos.ai`)

## 1. ChatGPT Remote MCP Connector (No GitHub Code Needed)

Mainstream users on **ChatGPT Connectors / Developer Mode** do **not** need to clone this repository. Connect directly to the hosted Remote MCP endpoint under the unified `api.dos.ai` gateway:

- **MCP Server URL:** `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`)
- **Protocol:** Streamable HTTP (`MCP 2025-03-26`)
- **Authentication:** Unified `DOS.AI` API key (`Authorization: Bearer dos_sk_...` — 1 key across `api.dos.ai`), with 1-click `DOS.Me` OAuth 2.1 managed server-side on `api.dos.ai` when enabled.

---

## 2. ChatGPT Custom GPT Actions (GPT Builder)

Use the trimmed, read-only 10-operation schema in [`./openapi-custom-gpt.json`](./openapi-custom-gpt.json) (strictly read-only, `x-openai-isConsequential: false`, no `tenant_org_id`):

1. Open **ChatGPT → Explore GPTs → Create → Configure → Actions → Create new action**.
2. Click **Import from URL** or paste the contents of [`openapi-custom-gpt.json`](./openapi-custom-gpt.json).
3. Under **Authentication**, select **API Key → Bearer** and paste your unified `dos_sk_...` key from [https://app.dos.ai](https://app.dos.ai).
4. Paste these anti-hallucination instructions into your GPT's **Instructions** box:

```text
You are a grounded Vietnamese legal research assistant powered by api.dos.ai (DOS Legal Core).
1. Always call `searchLaws` with the relevant `as_of_date` (YYYY-MM-DD) before answering.
2. Confirm legal validity with `checkEffectiveness` for every key provision cited.
3. Call `verifyCitation` before citing any article or decree number in your final response.
4. Always cite the exact `doc_number`, `node_uri`, `version_id`, and `official_url`.
5. If `confidence` is `insufficient_evidence` or a citation is `not_found`/`expired`, abstain clearly and never fabricate legal clauses.
```

---

## 3. OpenAI Codex CLI

Add [`../../mcp/configs/codex-cli.toml`](../../mcp/configs/codex-cli.toml) to `~/.codex/config.toml` and export `DOS_API_KEY`:

```toml
[mcp_servers.dos_law]
url = "https://api.dos.ai/mcp/law"
bearer_token_env_var = "DOS_API_KEY"
http_headers = { "MCP-Protocol-Version" = "2025-03-26" }
```

## 4. OpenAI API / Agents SDK

See [`../../docs/integrations/openai-agents.md`](../../docs/integrations/openai-agents.md) for zero-dependency `toOpenAiTools()` / `to_openai_tools()` and `execute_law_tool()` examples.
