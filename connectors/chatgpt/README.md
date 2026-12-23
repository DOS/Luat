# ChatGPT & OpenAI Connectors (`api.dos.ai`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

## 1. ChatGPT Remote MCP Connector (No GitHub Code Needed)

Mainstream users on **ChatGPT Connectors / Developer Mode** do **not** need to clone this repository. Connect directly to the hosted Remote MCP endpoint under the unified `api.dos.ai` gateway:

- **MCP Server URL:** `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`)
- **Protocol:** Streamable HTTP (`MCP 2025-03-26`, 22 canonical tools including `search_hs_codes`, `get_hs_tariff`, `search_procedures`, and `get_procedure`)
- **Authentication:** Unified `DOS.AI` API key (`Authorization: Bearer dos_sk_...` — 1 key across `api.dos.ai`), with 1-click `DOS.Me` OAuth 2.1 managed server-side on `api.dos.ai` when enabled.

---

## 2. ChatGPT Custom GPT Actions (GPT Builder)

Use the trimmed, read-only **14-operation** OpenAPI 3.1.0 schema in [`./openapi-custom-gpt.json`](./openapi-custom-gpt.json) (strictly read-only, `x-openai-isConsequential: false`, zero `additionalProperties`, server-bound tenant isolation, well within ChatGPT Custom GPT Actions' 30-operation limit):

| Category | Operations (`operationId` → REST path) |
|---|---|
| **Core Vietnamese Legal Research** | `searchLaws` (`POST /search`), `getArticle` (`GET /article`), `getLawAsOf` (`GET /as-of`), `checkEffectiveness` (`POST /effectiveness`), `compareVersions` (`POST /compare`), `getRelatedLaws` (`POST /related`), `getRecentChanges` (`POST /recent-changes`), `browseCatalog` (`GET /catalog`), `getWikiTopic` (`POST /wiki/topics`), `verifyCitation` (`POST /citations/verify`) |
| **Vietnam HS Code & FTA Tariffs** | `searchHsCodes` (`GET /hs-codes`), `getHsTariff` (`GET /hs-codes/{code}`) — 21 canonical tariff regimes (`MFN`, `NORMAL`, `EXPORT`, `VAT`, `SCT`, and 16 FTA regimes including `ATIGA`, `EVFTA`, `CPTPP`, `RCEP`, `UKVFTA`, etc.) |
| **DVCQG Administrative Procedures (TTHC)** | `searchProcedures` (`GET /procedures`), `getProcedure` (`GET /procedures/{codeOrSlug}`) — 7,145 official DVCQG procedures (`https://dichvucong.gov.vn/`) with deterministic point-in-time legal-basis drift alerts |

### Setup Steps

1. Open **ChatGPT → Explore GPTs → Create → Configure → Actions → Create new action**.
2. Click **Import from URL** or paste the contents of [`openapi-custom-gpt.json`](./openapi-custom-gpt.json).
3. Under **Authentication**, select **API Key → Bearer** and paste your unified `dos_sk_...` key from [https://app.dos.ai](https://app.dos.ai).
4. Paste these anti-hallucination instructions into your GPT's **Instructions** box:

```text
You are a grounded Vietnamese legal, customs HS/FTA tariff, and administrative procedure (TTHC) research assistant powered by api.dos.ai (DOS Legal Core).

1. Statutory Research & Citation Verification:
   - Always call `searchLaws` with the relevant `as_of_date` (YYYY-MM-DD) before answering legal questions.
   - Confirm legal validity with `checkEffectiveness` for every key provision cited.
   - Call `verifyCitation` before citing any article or decree number in your final response.
   - Always cite the exact `doc_number`, `node_uri`, `version_id`, and `official_url`.
   - If `confidence` is `insufficient_evidence` or a citation is `not_found`/`expired`, abstain clearly and never fabricate legal clauses.

2. Vietnam HS Code & FTA Tariff Lookup:
   - Use `searchHsCodes` to locate candidate 2/4/6/8-digit HS codes and `getHsTariff` with the target `regime` and `as_of` date (YYYY-MM-DD) to verify point-in-time MFN, VAT, SCT, and preferential FTA rates.
   - Always cite the exact 8-digit HS code, tariff regime, required C/O form (if any), and statutory Decree provenance (`source_doc_uri`, `source_url`, e.g., Circular 31/2022/TT-BTC, Decree 26/2023/ND-CP).

3. DVCQG Administrative Procedures (TTHC) & Fail-Closed Drift Guardrails:
   - Use `searchProcedures` and `getProcedure` (with `as_of_date` when evaluating point-in-time validity) for Vietnamese administrative procedure dossiers, fees, timelines, and submission steps.
   - Enforce official DVCQG provenance: always cite `procedure_code` and the official National Public Service Portal URL (`source_url` starting with `https://dichvucong.gov.vn/`). Never fabricate DVCQG links or accept non-`https://dichvucong.gov.vn/` URLs as official DVCQG citations.
   - Fail closed on legal-basis drift: whenever `has_drift_alert` is `true` or any entry in `legal_bases` has `drift_alert: true` (`expired`, `partially_repealed`, `amended`, or `not_yet_effective`), surface a prominent warning at the top of your response, list the affected statutory `doc_number`/`doc_uri` and `drift_severity`, and cross-check the current law via `checkEffectiveness` before advising submission. Do not present a drifted procedure dossier as guaranteed current.

4. Mandatory Non-Professional-Advice Disclaimer:
   - End every substantive legal, tariff, or TTHC response with a clear disclaimer: "Informational reference only — this output is not legal advice, not tax or customs advice, and not professional advice or an official public administrative service. Always verify final requirements with a licensed Vietnamese lawyer, customs broker, or the competent state authority / https://dichvucong.gov.vn/."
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
