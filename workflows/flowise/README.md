# Flowise Agentflow & Custom Tool Templates (`api.dos.ai`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · **Workflows:** [English](../README.md) | [Tiếng Việt](../README.vi.md)

Ready-to-import **Flowise** templates connecting to **DOS Legal Core (`v0.40.0+` — 37 REST / 22 MCP)** via **REST v1 ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp))** and **Streamable HTTP MCP (`https://api.dos.ai/mcp/law`)** using your unified `dos_sk_...` API key from [`app.dos.ai`](https://app.dos.ai).

---

## Included Templates

| File | Description |
|---|---|
| [`vn-legal-agentflow.json`](./vn-legal-agentflow.json) | Importable **Flowise Agentflow V2** graph: `Start` → `Custom Function (POST https://api.dos.ai/v1/law/search)` → `Condition (status == GROUNDED)` → `Agent` wired to Streamable HTTP MCP (`https://api.dos.ai/mcp/law` — 22 MCP tools including HS/FTA tariffs & DVCQG TTHC) with a fail-closed system prompt, `https://dichvucong.gov.vn/` provenance rules, legal-basis drift handling, and mandatory bilingual EN/VI non-professional-advice disclaimers (or deterministic `DirectReply` refusal when evidence is insufficient). |
| [`dos-law-custom-tools.json`](./dos-law-custom-tools.json) | Importable **Flowise Custom Tool** bundle (`Tool[]`) defining **8 tools**: `search_laws`, `verify_citation`, `check_effectiveness`, `get_law_as_of`, `search_hs_codes`, `get_hs_code_detail`, `search_procedures`, and `get_procedure` calling `https://api.dos.ai/v1/law` and reading `process.env.DOS_API_KEY` (with `$vars.DOS_API_KEY` fallback). |

---

## Step 1: Configure `DOS_API_KEY` in Flowise

- **Flowise Global Variable (`$vars.DOS_API_KEY` — Required for `vn-legal-agentflow.json` MCP):** Open **Flowise → Variables → Add Variable**, set **Name** to `DOS_API_KEY`, **Type** to `Static`, and paste your `dos_sk_...` key from [`app.dos.ai`](https://app.dos.ai). *(The `customMCP` node in `vn-legal-agentflow.json` resolves `Bearer {{$vars.DOS_API_KEY}}` from Flowise Variables; never commit real keys into exported JSON files.)*
- **Environment Variable (`process.env.DOS_API_KEY` — Recommended for Custom Tools):** Export `DOS_API_KEY="dos_sk_<your_key>"` in your self-hosted/Docker Flowise server environment for [`dos-law-custom-tools.json`](./dos-law-custom-tools.json) and the Agentflow `Custom Function` precheck (both also fall back to `$vars.DOS_API_KEY`). *(On older Flowise `NodeVM` builds without global `fetch`, also set `TOOL_FUNCTION_EXTERNAL_DEP=node-fetch`.)*

---

## Step 2: Import Custom Tools (`dos-law-custom-tools.json`)

1. Open Flowise and go to **Settings → Import** (or Workspace **Import**), then upload [`dos-law-custom-tools.json`](./dos-law-custom-tools.json).
   - *Alternative (Single-Tool Setup):* Go to **Tools → Create** and copy the `name`, `description`, `schema` items, and `func` JavaScript code for any tool directly from [`dos-law-custom-tools.json`](./dos-law-custom-tools.json).
2. Confirm all **8 tools** appear under **Tools**:
   - `search_laws` → `POST https://api.dos.ai/v1/law/search`
   - `verify_citation` → `POST https://api.dos.ai/v1/law/citations/verify`
   - `check_effectiveness` → `POST https://api.dos.ai/v1/law/effectiveness`
   - `get_law_as_of` → `GET https://api.dos.ai/v1/law/as-of`
   - `search_hs_codes` → `GET https://api.dos.ai/v1/law/hs-codes` (2/4/6/8-digit HS nomenclature across 21 tariff regimes)
   - `get_hs_code_detail` → `GET https://api.dos.ai/v1/law/hs-codes/{code}` (MFN/FTA/VAT/SCT tariff rates, C/O forms, Decree provenance)
   - `search_procedures` → `GET https://api.dos.ai/v1/law/procedures` (7,145 DVCQG TTHC procedures from `https://dichvucong.gov.vn/`)
   - `get_procedure` → `GET https://api.dos.ai/v1/law/procedures/{codeOrSlug}` (dossier checklist, fees, `https://dichvucong.gov.vn/` provenance, and deterministic `has_drift_alert` / `legal_bases[].drift_alert` detection)
3. Verify `DOS_API_KEY` is set in `process.env.DOS_API_KEY` (or `$vars.DOS_API_KEY`) before testing a tool.

---

## Step 3: Import the Vietnamese Legal Agentflow (`vn-legal-agentflow.json`)

1. In Flowise, open **Agentflows → Add New**.
2. Click the top-right **Settings (gear) icon → Load Agentflow** and select [`vn-legal-agentflow.json`](./vn-legal-agentflow.json).
3. Inspect the nodes on the canvas:
   - **`DOS Law Search Precheck (POST /v1/law/search)`:** safely JSON-encodes `{{ question }}`, reads `process.env.DOS_API_KEY` (or `$vars.DOS_API_KEY`), pre-fetches an `EvidencePack`, and returns `"FAIL_CLOSED"` on HTTP errors or `confidence == "insufficient_evidence"`.
   - **`Cổng kiểm tra căn cứ (Fail-Closed)`:** routes `output-0` only when the precheck returns `"status":"GROUNDED"`, otherwise sends `Else` (`output-1`) straight to **`Từ chối an toàn (Thiếu căn cứ)`**.
   - **`Trợ lý Pháp lý Việt Nam (DOS/Luat)`:** select your LLM credential (e.g., `gpt-4o-mini`, `claude-sonnet`, or `gemini-2.5-flash`) with low temperature (`0.1`), and click **Refresh Available Actions** on the **`customMCP`** tool (`https://api.dos.ai/mcp/law` — 22 MCP tools including `search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`) — or attach the 8 imported Custom Tools if your Flowise deployment disables outbound MCP.
4. Click **Save**, open the Chat widget, and test:
   - `"Quy định về hóa đơn điện tử khởi tạo từ máy tính tiền hiện hành là gì?"`
   - `"Kiểm tra hiệu lực của Điều 10 Nghị định 123/2020/NĐ-CP tại ngày 2026-07-01"`
   - `"Tra cứu mã HS 09012110 và thuế suất ưu đãi MFN/EVFTA tại ngày 2026-07-01"`
   - `"Thủ tục hành chính đăng ký thành lập doanh nghiệp (TTHC DVCQG) có căn cứ nào bị trôi hiệu lực không?"`

---

## Anti-Hallucination, Provenance & Security Notes

- **Fail-closed citation grounding:** Both the `Custom Function` + `Condition` pre-gate and the Agent system prompt block answers when `confidence == "insufficient_evidence"`, and require `verify_citation` + Canonical URI (`node_uri`), `version_id`, `effectiveness_at_date`, `valid_range`, and `official_url`.
- **DVCQG provenance & fail-closed legal-basis drift:** `search_procedures`, `get_procedure`, and the Agent system prompt verify `https://dichvucong.gov.vn/` provenance URLs and flag `has_drift_alert === true` / `legal_bases[].drift_alert === true` along with `drift_severity` (`expired`, `partially_repealed`, `amended`, `not_yet_effective`) and `drift_message` so drifted legal bases are never presented as currently operative.
- **Mandatory bilingual non-professional-advice disclaimer:** The Agent system prompt and refusal branch enforce both Vietnamese and English non-professional-advice disclaimers on every response.
- **Zero hardcoded credentials & tenant isolation:** Always read credentials from `process.env.DOS_API_KEY` or Flowise `$vars.DOS_API_KEY`; `tenant_org_id` is always resolved server-side on `api.dos.ai` and must never be supplied in payloads.
