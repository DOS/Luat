# Flowise Agentflow & Custom Tool Templates (`api.dos.ai`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · **Workflows:** [English](../README.md) | [Tiếng Việt](../README.vi.md)

Ready-to-import **Flowise** templates connecting to **DOS Legal Core (`v0.40.0+` — 37 REST / 22 MCP)** via **REST v1 ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp))** and **Streamable HTTP MCP `2025-03-26` (`https://api.dos.ai/mcp/law`)** using your unified `dos_sk_...` API key from [`app.dos.ai`](https://app.dos.ai).

> **Disclaimer:** Not legal or tax advice. These Flowise templates are provided for general Vietnamese legal, e-invoice, customs, and administrative reference only. Always verify primary statutory texts on official government portals (`https://vbpl.vn`, `https://dichvucong.gov.vn/`, `https://anle.toaan.gov.vn/`) and consult a licensed lawyer or certified tax adviser. *(Không phải tư vấn pháp lý hoặc thuế.)*

---

## Included Templates

| File | Description |
|---|---|
| [`dos-law-mcp-22tools-agentflow.json`](./dos-law-mcp-22tools-agentflow.json) | **22-Tool MCP `2025-03-26` Flowise Agentflow V2** (`Start` → `CustomFunction` 5-domain precheck router → 3-way `Condition` gate `ALLOW` / `WARN` / `HOLD` → dual Streamable HTTP MCP `2025-03-26` Agents at `https://api.dos.ai/mcp/law` + deterministic fail-closed `HOLD` refusal): enforces Law `48/2024/QH15` `5,000,000 VND` cashless rules (`2025-07-01`), Decree `123/2020/NĐ-CP` → `70/2025/NĐ-CP` → `254/2026/NĐ-CP`, `#545` Decree `01/2021/NĐ-CP` → `168/2025/NĐ-CP`, canonical DVCQG codes (`1.001193`, `1.004602`, `2.002043`), VBHN separation, and `$vars.DOS_API_KEY` secret-variable authentication. |
| [`dos-law-custom-tools-22tools.json`](./dos-law-custom-tools-22tools.json) | **Complete 22-Tool Flowise Custom Tool Bundle (`Tool[]`)** matching `mcp/tools.json` **1:1** (**17 Free + 5 Paid** tools) targeting canonical REST v1 routes on `https://api.dos.ai/v1/law`, reading Flowise secret variable `$vars.DOS_API_KEY` first (with `process.env.DOS_API_KEY` fallback), enforcing `ALLOW` / `WARN` / `HOLD` decisions, VBHN warnings, and bilingual EN/VI disclaimers. |
| [`vn-legal-agentflow.json`](./vn-legal-agentflow.json) | Backward-compatible **Flowise Agentflow V2** graph: `Start` → `Custom Function (POST https://api.dos.ai/v1/law/search)` → `Condition (status == GROUNDED)` → `Agent` wired to Streamable HTTP MCP (`https://api.dos.ai/mcp/law` — 22 MCP tools including HS/FTA tariffs & DVCQG TTHC) with fail-closed `DirectReply` refusal. |
| [`dos-law-custom-tools.json`](./dos-law-custom-tools.json) | Backward-compatible **8-tool Flowise Custom Tool** bundle (`Tool[]`): `search_laws`, `verify_citation`, `check_effectiveness`, `get_law_as_of`, `search_hs_codes`, `get_hs_code_detail`, `search_procedures`, and `get_procedure` calling `https://api.dos.ai/v1/law` and reading `process.env.DOS_API_KEY` (with `$vars.DOS_API_KEY` fallback). |

---

## Step 1: Configure `DOS_API_KEY` in Flowise

- **Flowise Global Variable (`$vars.DOS_API_KEY` — Primary for `dos-law-mcp-22tools-agentflow.json`, `dos-law-custom-tools-22tools.json`, and `vn-legal-agentflow.json`):** Open **Flowise → Variables → Add Variable**, set **Name** to `DOS_API_KEY`, **Type** to `Static`, and paste your `dos_sk_...` key from [`app.dos.ai`](https://app.dos.ai). *(Both MCP `customMCP` nodes and all 22 tools in `dos-law-custom-tools-22tools.json` prioritize `$vars.DOS_API_KEY`; never commit real keys into exported JSON files.)*
- **Environment Variable (`process.env.DOS_API_KEY` — Fallback & Self-Hosted Docker Option):** Export `DOS_API_KEY="dos_sk_<your_key>"` in your self-hosted/Docker Flowise server environment for [`dos-law-custom-tools.json`](./dos-law-custom-tools.json) and as a fallback for the 22-tool templates. *(On older Flowise `NodeVM` builds without global `fetch`, also set `TOOL_FUNCTION_EXTERNAL_DEP=node-fetch`.)*

---

## Step 2: Import Custom Tools (`dos-law-custom-tools-22tools.json` or legacy `dos-law-custom-tools.json`)

1. Open Flowise and go to **Settings → Import** (or Workspace **Import**), then upload [`dos-law-custom-tools-22tools.json`](./dos-law-custom-tools-22tools.json) for full **22-tool parity** (or [`dos-law-custom-tools.json`](./dos-law-custom-tools.json) for the minimal 8-tool set).
   - *Alternative (Single-Tool Setup):* Go to **Tools → Create** and copy the `name`, `description`, `schema` items, and `func` JavaScript code for any tool directly from the bundle JSON.
2. Confirm all **22 tools** (`17 Free` + `5 Paid`) appear under **Tools** (matching `mcp/tools.json` 1:1):
   - **Free (17):** `search_laws` (`POST /search`), `get_article` (`GET /article`), `get_law_as_of` (`GET /as-of`), `check_effectiveness` (`POST /effectiveness`), `compare_versions` (`POST /compare`), `get_related_laws` (`POST /related`), `get_recent_changes` (`POST /recent-changes`), `get_wiki_topic` (`POST /wiki/topics`), `verify_citation` (`POST /citations/verify`), `search_precedents` (`GET /case-law`), `get_precedent` (`GET /case-law/{slug}`), `search_templates` (`GET /templates`), `get_template` (`GET /templates/{id}`), `search_hs_codes` (`GET /hs-codes`), `get_hs_tariff` (`GET /hs-codes/{code}`; legacy 8-tool alias: `get_hs_code_detail`), `search_procedures` (`GET /procedures`), `get_procedure` (`GET /procedures/{codeOrSlug}`).
   - **Paid (5):** `check_obligations` (`POST /compliance/obligations`), `subscribe_changes` (`POST /watch/subscriptions`), `assess_regulatory_impact` (`POST /compliance/impact`), `check_business_risk` (`POST /risk/lookup`), `check_invoice_vendor_risk` (`POST /risk/invoice-check`).
3. Verify `DOS_API_KEY` is configured as Flowise secret variable `$vars.DOS_API_KEY` (or `process.env.DOS_API_KEY`) before testing a tool.

---

## Step 3: Import the 22-Tool MCP Agentflow (`dos-law-mcp-22tools-agentflow.json` or `vn-legal-agentflow.json`)

1. In Flowise, open **Agentflows → Add New**.
2. Click the top-right **Settings (gear) icon → Load Agentflow** and select [`dos-law-mcp-22tools-agentflow.json`](./dos-law-mcp-22tools-agentflow.json) (recommended for full 22-tool `ALLOW`/`WARN`/`HOLD` parity) or [`vn-legal-agentflow.json`](./vn-legal-agentflow.json).
3. Inspect the nodes on the canvas:
   - **`DOS 22-Tool Intent & Fail-Closed Precheck` (`CustomFunction`):** reads `$vars.DOS_API_KEY` (fallback `process.env.DOS_API_KEY`), routes legal search, e-invoice/MST vendor risk (`Law 48/2024/QH15` `5,000,000 VND` cashless threshold from `2025-07-01`; Decree `123/2020/NĐ-CP` → `70/2025/NĐ-CP` → `254/2026/NĐ-CP`), DVCQG TTHC (`1.001193`, `1.004602`, `2.002043`; `#545` Decree `01/2021/NĐ-CP` → `168/2025/NĐ-CP`), HS/FTA tariffs, templates, and precedents, separates VBHN consolidated references from operative acts, and returns `decision: "ALLOW" | "WARN" | "HOLD"`.
   - **`Fail-Closed Gate (ALLOW / WARN / HOLD)` (`Condition`):** routes `output-0` (`ALLOW`) to the primary 22-tool MCP Agent, `output-1` (`WARN`) to the Caution/Drift/VBHN MCP Agent, and `Else` (`output-2` / `HOLD`) straight to deterministic fail-closed refusal.
   - **MCP Agents:** bind your LLM credential with low temperature (`0.1`), and click **Refresh Available Actions** on `customMCP` (`https://api.dos.ai/mcp/law`, `MCP-Protocol-Version: 2025-03-26`, `Authorization: Bearer {{$vars.DOS_API_KEY}}`) — or attach the 22 imported Custom Tools if outbound MCP is disabled.
4. Click **Save**, open the Chat widget, and test:
   - `"Kiểm tra rủi ro hóa đơn MST 0101234567 trị giá 8,500,000 VND ngày 2026-07-01 theo Luật 48/2024/QH15 và Nghị định 254/2026/NĐ-CP"`
   - `"Thủ tục hành chính 2.002043 tại ngày 2026-07-01 có trôi hiệu lực Nghị định 01/2021/NĐ-CP -> 168/2025/NĐ-CP không?"`
   - `"Tra cứu mã HS 09012110 và thuế suất ưu đãi MFN/EVFTA tại ngày 2026-07-01"`
   - `"So sánh Điều 10 Nghị định 123/2020/NĐ-CP giữa 2025-01-01 và 2026-07-01"`

---

## Anti-Hallucination, VBHN Separation, Provenance & Security Notes

- **Fail-closed `ALLOW` / `WARN` / `HOLD` gating:** Both the `CustomFunction` + `Condition` pre-gate and the Agent system prompt block answers when `confidence == "insufficient_evidence"`, seller risk is adverse/unverified, or DVCQG provenance fails, and require `verify_citation` + Canonical URI (`node_uri`), `version_id`, `effectiveness_at_date`, `valid_range`, and `official_url`.
- **VBHN non-operative separation:** VBHN (Văn bản hợp nhất / consolidated text) is for reference only and is NOT a primary operative legal act — always cite primary amending or replacing Laws, Decrees, or Circulars.
- **DVCQG provenance & `#545` legal-basis drift:** `search_procedures`, `get_procedure`, and the Agent system prompt enforce `https://dichvucong.gov.vn/` provenance URLs and flag `has_drift_alert === true` / `legal_bases[].drift_alert === true` (including Decree `01/2021/NĐ-CP` → `168/2025/NĐ-CP` effective `2025-07-01`) with `drift_severity` (`expired`, `partially_repealed`, `amended`, `not_yet_effective`).
- **Mandatory bilingual non-legal/non-tax advice disclaimer:** Not legal or tax advice (`Không phải tư vấn pháp lý hoặc thuế`). Both English and Vietnamese disclaimers are enforced on every tool response, Agent prompt, and refusal branch.
- **Zero hardcoded credentials & tenant isolation:** Always read credentials from Flowise `$vars.DOS_API_KEY` (or `process.env.DOS_API_KEY`); `tenant_org_id` is always resolved server-side on `api.dos.ai` and must never be supplied in payloads.
