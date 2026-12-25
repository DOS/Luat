# Dify Integration Guide (`api.dos.ai/v1/law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · **Back to Workflows:** [English](../README.md) | [Tiếng Việt](../README.vi.md)

Import **DOS Legal Core (`https://api.dos.ai/v1/law`, `v0.40.0+` — 37 REST / 22 MCP)** into Dify (Cloud or self-hosted) in two steps: first register the trimmed OpenAPI 3.0.3 tool schema (14 read-only core operations including HS Code/FTA tariff lookup and DVCQG TTHC administrative procedures), then import the citation-grounded Vietnamese legal assistant Chatflow DSL.

---

## Assets in This Folder

| File | Description |
|---|---|
| [`dos-law-openapi-tool.yaml`](./dos-law-openapi-tool.yaml) | Trimmed **OpenAPI 3.0.3** schema targeting `https://api.dos.ai/v1/law` with **14 read-only core operations**: `searchLaws`, `getArticle`, `getLawAsOf`, `checkEffectiveness`, `compareVersions`, `getRelatedLaws`, `getRecentChanges`, `browseCatalog`, `getWikiTopic`, `verifyCitation`, `searchHsCodes`, `getHsCodeDetail`, `searchProcedures`, and `getProcedure`. |
| [`vn-legal-assistant.dsl.yml`](./vn-legal-assistant.dsl.yml) | Importable **Dify Chatflow (`advanced-chat`)** DSL with 3 grounded lookup modes (`law`, `hs_tariff`, `tthc`) wiring `searchLaws` + `verifyCitation`, `searchHsCodes` + `getHsCodeDetail`, and `searchProcedures` + `getProcedure` through fail-closed gates, `https://dichvucong.gov.vn/` provenance checks, legal-basis drift warnings, and mandatory bilingual EN/VI non-professional-advice disclaimers. |
| [`dos-law-openapi-22tools.yaml`](./dos-law-openapi-22tools.yaml) | Full **OpenAPI 3.0.3** Dify Custom Tool schema achieving 100% **22-Tool MCP Parity** (17 Free + 5 Paid operations + `/hs-codes/calculate`) targeting `https://api.dos.ai/v1/law`. |
| [`dos-law-mcp-22tools-connector.yaml`](./dos-law-mcp-22tools-connector.yaml) | Streamable HTTP **MCP `2025-03-26`** connector manifest pointing to `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`) with `{{#env.DOS_API_KEY#}}` secret placeholder and all 22 canonical tools. |
| [`hs-fta-customs-co-workflow.dsl.yml`](./hs-fta-customs-co-workflow.dsl.yml) | Importable Dify Chatflow DSL for **HS/FTA Customs Duty & C/O Comparison** (`search_hs_codes`, `get_hs_tariff` — MFN vs EVFTA / ATIGA / CPTPP / RCEP). |
| [`tthc-dvcqg-drift-monitor.dsl.yml`](./tthc-dvcqg-drift-monitor.dsl.yml) | Importable Dify Chatflow DSL for **DVCQG TTHC & `#545` Drift Monitor** (`search_procedures`, `get_procedure`, `check_effectiveness` — canonical codes `1.001193`, `1.004602`, `2.002043`; Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` effective `2025-07-01`). |
| [`einvoice-mst-risk-gate.dsl.yml`](./einvoice-mst-risk-gate.dsl.yml) | Importable Dify Workflow DSL for **E-Invoice & Supplier MST Pre-Posting Risk Gate** (`check_business_risk`, `check_invoice_vendor_risk` — Law `48/2024/QH15` `5,000,000 VND` cashless threshold from `2025-07-01` & `HOLD`/`WARN`/`ALLOW` routing). |
| [`regulatory-impact-precedents-templates.dsl.yml`](./regulatory-impact-precedents-templates.dsl.yml) | Importable Dify Chatflow DSL for **Regulatory Impact, Supreme Court Precedents & Legal Templates** (`assess_regulatory_impact`, `search_precedents`, `get_precedent`, `search_templates`, `get_template`) with VBHN primary-source separation. |

---

## Step 1: Import the DOS Law Custom Tool (`dos-law-openapi-tool.yaml`)

1. Open your Dify workspace and go to **Tools → Custom → Create Custom Tool**.
2. Set **Name** to `dos-law-api` (display name for your workspace's Custom Tool; note that Dify resolves Custom API Tools by persisted `ApiToolProvider.id`, so after importing a DSL you should rebind Tool nodes in Dify Studio to this provider).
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

## Step 3: 22-Tool MCP Parity Setup (`dos-law-api-22tools` & 4 Domain DSLs)

The 4 full **22-Tool MCP Parity** DSL templates (`hs-fta-customs-co-workflow.dsl.yml`, `tthc-dvcqg-drift-monitor.dsl.yml`, `einvoice-mst-risk-gate.dsl.yml`, and `regulatory-impact-precedents-templates.dsl.yml`) ship with `provider_id: dos-law-api-22tools` as a **placeholder**. Because Dify resolves Custom API Tools by each workspace's persisted **`ApiToolProvider.id`** (not by display `provider_name`), matching the display name alone does **not** bind the tool nodes automatically:

1. Go to **Tools → Custom → Create Custom Tool**.
2. Set **Name** to **`dos-law-api-22tools`** (recommended display label).
3. Paste [`dos-law-openapi-22tools.yaml`](./dos-law-openapi-22tools.yaml) (`OpenAPI 3.0.3`, all 22 MCP-parity operations: 17 Free + 5 Paid + `/hs-codes/calculate`).
4. Configure **Authentication Method:** `API Key` → `Bearer` → Header `Authorization` → your `dos_sk_...` key from [`app.dos.ai`](https://app.dos.ai), then click **Save**.
5. For direct Streamable HTTP MCP clients (`MCP-Protocol-Version: 2025-03-26`), import [`dos-law-mcp-22tools-connector.yaml`](./dos-law-mcp-22tools-connector.yaml) targeting `https://api.dos.ai/mcp/law` and set the Dify secret environment variable `DOS_API_KEY`.
6. Import any of the 4 domain DSLs via **Studio → Import DSL File**, **rebind every Tool node in Dify Studio to your newly created `dos-law-api-22tools` Custom Tool provider** *(or replace `provider_id: dos-law-api-22tools` with your workspace's persisted `ApiToolProvider.id` before import)*, verify its secret `DOS_API_KEY` environment variable is configured, and click **Preview** or **Publish**.

---

## Anti-Hallucination, Provenance & Disclaimer Notes

- **Fail-safe evidence gates:** Every branch (`law`, `hs_tariff`, `tthc`) enforces an `if-else` gate that routes directly to a deterministic refusal message without calling the LLM whenever `confidence == "insufficient_evidence"` or zero grounded records are returned.
- **DVCQG URL provenance & fail-closed legal-basis drift:** For TTHC queries, the workflow verifies `https://dichvucong.gov.vn/` provenance URLs and inspects `has_drift_alert === true` / `legal_bases[].drift_alert === true` along with `drift_severity` (`expired`, `partially_repealed`, `amended`, `not_yet_effective`) and `drift_message`. When drift is detected, the assistant refuses to present drifted legal bases as currently operative and instructs verification against official portals.
- **Silver-tier & warnings:** The LLM system prompts preserve exact `doc_number`, `node_uri`, `version_id`, `effectiveness_at_date`, `valid_range`, and `official_url`, and warn users whenever sources are `silver` tier.
- **Mandatory bilingual non-legal/non-tax advice disclaimer & VBHN warning:** Not legal or tax advice. Không phải tư vấn pháp lý hoặc thuế. VBHN (Văn bản hợp nhất / consolidated text) is reference-only and is not a primary operative legal act — always verify primary Laws, Decrees, and Circulars on official portals (`https://vbpl.vn`, `https://dichvucong.gov.vn/`).
- **Security:** Never hardcode real `dos_sk_...` keys inside any `.dsl.yml`, `.yaml`, or prompt templates — always keep credentials inside Dify's Custom Tool Authentication store or secret environment variable `DOS_API_KEY`, and never inject client-side tenant identifiers into `subscribe_changes` or `assess_regulatory_impact` payloads.
