# Dify Integration Guide (`api.dos.ai/v1/law`)

> **Back to Workflows:** [English](../README.md) | [Tiếng Việt](../README.vi.md)

Import **DOS Legal Core (`https://api.dos.ai/v1/law`)** into Dify (Cloud or self-hosted) in two steps: first register the trimmed OpenAPI 3.0.3 tool schema, then import the citation-grounded Vietnamese legal assistant Chatflow DSL.

---

## Assets in This Folder

| File | Description |
|---|---|
| [`dos-law-openapi-tool.yaml`](./dos-law-openapi-tool.yaml) | Trimmed **OpenAPI 3.0.3** schema targeting `https://api.dos.ai/v1/law` with 10 read-only core operations (`searchLaws`, `getArticle`, `getLawAsOf`, `checkEffectiveness`, `compareVersions`, `getRelatedLaws`, `getRecentChanges`, `browseCatalog`, `getWikiTopic`, `verifyCitation`). |
| [`vn-legal-assistant.dsl.yml`](./vn-legal-assistant.dsl.yml) | Importable **Dify Chatflow (`advanced-chat`)** DSL wiring `searchLaws` → `EvidencePack` extraction → `if-else` safety gate → `verifyCitation` → citation-grounded Vietnamese LLM synthesis. |

---

## Step 1: Import the DOS Law Custom Tool (`dos-law-openapi-tool.yaml`)

1. Open your Dify workspace and go to **Tools → Custom → Create Custom Tool**.
2. Set **Name** to `dos-law-api` (matching `provider_id` / `provider_name` in the DSL template).
3. Under **Schema**, click **Import from URL** or paste the entire contents of [`dos-law-openapi-tool.yaml`](./dos-law-openapi-tool.yaml) (Schema format: `OpenAPI 3.0.3`).
4. Verify all 10 available tools appear in the table below (`searchLaws`, `getArticle`, `getLawAsOf`, `checkEffectiveness`, `compareVersions`, `getRelatedLaws`, `getRecentChanges`, `browseCatalog`, `getWikiTopic`, `verifyCitation`).
5. Click **Authentication Method** and select:
   - **Authentication Type:** `API Key`
   - **Auth Type:** `Bearer`
   - **Header Name:** `Authorization` *(Dify automatically prefixes `Bearer ` when Auth Type is `Bearer`)*
   - **API Key:** paste your unified `dos_sk_...` key from [`app.dos.ai`](https://app.dos.ai)
6. Click **Save** and optionally click **Test** on `searchLaws` with `{"query": "hóa đơn điện tử", "limit": 2}` to verify a `200 OK` `EvidencePack` response.

---

## Step 2: Import the Vietnamese Legal Assistant Chatflow (`vn-legal-assistant.dsl.yml`)

1. In Dify, navigate to **Studio → Import DSL File**.
2. Upload [`vn-legal-assistant.dsl.yml`](./vn-legal-assistant.dsl.yml) and confirm creation.
3. Open the imported **Trợ lý Pháp lý Việt Nam (DOS/Luat)** workflow canvas and check three bindings:
   - **Node `Tra cứu DOS Law (/search)`:** ensure the selected tool points to your imported `dos-law-api` → `searchLaws` tool (re-select if your Dify instance assigned a custom provider UUID).
   - **Node `Xác minh trích dẫn (/citations/verify)`:** ensure the selected tool points to `dos-law-api` → `verifyCitation`.
   - **Node `Trợ lý Tổng hợp Trích dẫn (LLM)`:** choose your workspace's configured LLM provider/model (e.g., `gpt-4o-mini`, `claude-sonnet`, or `gemini-2.5-flash`) with low temperature (`0.1`) to prevent citation drift.
4. Click **Preview** (or **Publish**) and test one of the built-in Vietnamese suggested questions, optionally entering a point-in-time `as_of_date` (`YYYY-MM-DD`) and `domain`.

---

## Anti-Hallucination & Tier Notes

- **Fail-safe evidence gate:** If `/v1/law/search` returns `confidence: "insufficient_evidence"` or zero `evidence` items, the `Có căn cứ pháp lý?` branch routes straight to a deterministic refusal message without calling the LLM.
- **Silver-tier & warnings:** The LLM system prompt requires preserving exact `doc_number`, `node_uri`, `version_id`, `effectiveness_at_date`, `valid_range`, and `official_url`, and warns users whenever sources are `silver` tier.
- **Security:** Never hardcode real `dos_sk_...` keys inside `vn-legal-assistant.dsl.yml` or prompt templates — always keep credentials inside Dify's Custom Tool Authentication store.
