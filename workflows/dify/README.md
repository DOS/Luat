# Dify Integration Guide (`api.dos.ai/v1/law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · **Back to Workflows:** [English](../README.md) | [Tiếng Việt](../README.vi.md)

Import **DOS Legal Core (`https://api.dos.ai/v1/law`, `v0.40.0+` — 37 REST / 22 MCP)** into Dify (Cloud or self-hosted) in two steps: first register the trimmed OpenAPI 3.0.3 tool schema (14 read-only core operations including HS Code/FTA tariff lookup and DVCQG TTHC administrative procedures), then import the citation-grounded Vietnamese legal assistant Chatflow DSL.

---

## Assets in This Folder

| File | Description |
|---|---|
| [`dos-law-openapi-tool.yaml`](./dos-law-openapi-tool.yaml) | Trimmed **OpenAPI 3.0.3** schema targeting `https://api.dos.ai/v1/law` with **14 read-only core operations**: `searchLaws`, `getArticle`, `getLawAsOf`, `checkEffectiveness`, `compareVersions`, `getRelatedLaws`, `getRecentChanges`, `browseCatalog`, `getWikiTopic`, `verifyCitation`, `searchHsCodes`, `getHsCodeDetail`, `searchProcedures`, and `getProcedure`. |
| [`vn-legal-assistant.dsl.yml`](./vn-legal-assistant.dsl.yml) | Importable **Dify Chatflow (`advanced-chat`)** DSL with 3 grounded lookup modes (`law`, `hs_tariff`, `tthc`) wiring `searchLaws` + `verifyCitation`, `searchHsCodes` + `getHsCodeDetail`, and `searchProcedures` + `getProcedure` through fail-closed gates, `https://dichvucong.gov.vn/` provenance checks, legal-basis drift warnings, and mandatory bilingual EN/VI non-professional-advice disclaimers. |

---

## Step 1: Import the DOS Law Custom Tool (`dos-law-openapi-tool.yaml`)

1. Open your Dify workspace and go to **Tools → Custom → Create Custom Tool**.
2. Set **Name** to `dos-law-api` (matching `provider_id` / `provider_name` in the DSL template).
3. Under **Schema**, click **Import from URL** or paste the entire contents of [`dos-law-openapi-tool.yaml`](./dos-law-openapi-tool.yaml) (Schema format: `OpenAPI 3.0.3`).
4. Verify all **14 available tools** appear in the table below:
   - **Legal Search & Verification (10):** `searchLaws`, `getArticle`, `getLawAsOf`, `checkEffectiveness`, `compareVersions`, `getRelatedLaws`, `getRecentChanges`, `browseCatalog`, `getWikiTopic`, `verifyCitation`
   - **HS Code & FTA Tariff Lookup (2):** `searchHsCodes` (`GET /v1/law/hs-codes`), `getHsCodeDetail` (`GET /v1/law/hs-codes/{code}`) — 21 tariff regimes (MFN, NORMAL, EXPORT, VAT, SCT, and 16 FTAs)
   - **DVCQG Administrative Procedures / TTHC (2):** `searchProcedures` (`GET /v1/law/procedures`), `getProcedure` (`GET /v1/law/procedures/{codeOrSlug}`) — 7,145 procedures synchronized from `https://dichvucong.gov.vn/` with deterministic legal-basis drift alerts
5. Click **Authentication Method** and select:
   - **Authentication Type:** `API Key`
   - **Auth Type:** `Bearer`
   - **Header Name:** `Authorization` *(Dify automatically prefixes `Bearer ` when Auth Type is `Bearer`)*
   - **API Key:** paste your unified `dos_sk_...` key from [`app.dos.ai`](https://app.dos.ai)
6. Click **Save** and optionally click **Test** on `searchLaws` (`{"query": "hóa đơn điện tử", "limit": 2}`), `searchHsCodes` (`{"q": "cà phê", "limit": 3}`), or `searchProcedures` (`{"q": "thành lập doanh nghiệp", "page_size": 3}`) to verify `200 OK` responses.

---

## Step 2: Import the Vietnamese Legal Assistant Chatflow (`vn-legal-assistant.dsl.yml`)

1. In Dify, navigate to **Studio → Import DSL File**.
2. Upload [`vn-legal-assistant.dsl.yml`](./vn-legal-assistant.dsl.yml) and confirm creation.
3. Open the imported **Trợ lý Pháp lý Việt Nam (DOS/Luat)** workflow canvas and verify tool + LLM bindings:
   - **Legal Branch:** `Tra cứu DOS Law (/search)` → `dos-law-api` / `searchLaws`; `Xác minh trích dẫn (/citations/verify)` → `dos-law-api` / `verifyCitation`.
   - **HS/FTA Branch (`lookup_mode = hs_tariff`):** `Tra cứu mã HS (/hs-codes)` → `dos-law-api` / `searchHsCodes`; `Chi tiết thuế suất HS/FTA (/hs-codes/{code})` → `dos-law-api` / `getHsCodeDetail`.
   - **TTHC Branch (`lookup_mode = tthc`):** `Tra cứu TTHC DVCQG (/procedures)` → `dos-law-api` / `searchProcedures`; `Chi tiết TTHC & drift (/procedures/{codeOrSlug})` → `dos-law-api` / `getProcedure`.
   - **LLM Nodes:** select your workspace's configured LLM provider/model (e.g., `gpt-4o-mini`, `claude-sonnet`, or `gemini-2.5-flash`) with low temperature (`0.1`) to prevent citation drift.
4. Click **Preview** (or **Publish**) and test the built-in suggested questions across `law`, `hs_tariff`, and `tthc` modes, optionally entering a point-in-time `as_of_date` (`YYYY-MM-DD`) and `domain`.

---

## Anti-Hallucination, Provenance & Disclaimer Notes

- **Fail-safe evidence gates:** Every branch (`law`, `hs_tariff`, `tthc`) enforces an `if-else` gate that routes directly to a deterministic refusal message without calling the LLM whenever `confidence == "insufficient_evidence"` or zero grounded records are returned.
- **DVCQG URL provenance & fail-closed legal-basis drift:** For TTHC queries, the workflow verifies `https://dichvucong.gov.vn/` provenance URLs and inspects `has_drift_alert === true` / `legal_bases[].drift_alert === true` along with `drift_severity` (`expired`, `partially_repealed`, `amended`, `not_yet_effective`) and `drift_message`. When drift is detected, the assistant refuses to present drifted legal bases as currently operative and instructs verification against official portals.
- **Silver-tier & warnings:** The LLM system prompts preserve exact `doc_number`, `node_uri`, `version_id`, `effectiveness_at_date`, `valid_range`, and `official_url`, and warn users whenever sources are `silver` tier.
- **Mandatory bilingual non-professional-advice disclaimer:** All assistant system prompts require appending both Vietnamese and English non-professional-advice disclaimers to every final response.
- **Security:** Never hardcode real `dos_sk_...` keys inside `vn-legal-assistant.dsl.yml` or prompt templates — always keep credentials inside Dify's Custom Tool Authentication store, and never supply `tenant_org_id` in payloads.
