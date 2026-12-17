# Flowise Agentflow & Custom Tool Templates (`api.dos.ai`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · **Workflows:** [English](../README.md) | [Tiếng Việt](../README.vi.md)

Ready-to-import **Flowise** templates connecting to **DOS Legal Core** via **REST v1 ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp))** and **Streamable HTTP MCP (`https://api.dos.ai/mcp/law`)** using your unified `dos_sk_...` API key from [`app.dos.ai`](https://app.dos.ai).

---

## Included Templates

| File | Description |
|---|---|
| [`vn-legal-agentflow.json`](./vn-legal-agentflow.json) | Importable **Flowise Agentflow V2** graph: `Start` → `Custom Function (POST https://api.dos.ai/v1/law/search)` → `Condition (status == GROUNDED)` → `Agent` wired to Streamable HTTP MCP (`https://api.dos.ai/mcp/law`) with a fail-closed Vietnamese legal system prompt (or deterministic `DirectReply` refusal when evidence is insufficient). |
| [`dos-law-custom-tools.json`](./dos-law-custom-tools.json) | Importable **Flowise Custom Tool** bundle (`Tool[]`) defining `search_laws`, `verify_citation`, `check_effectiveness`, and `get_law_as_of` calling `https://api.dos.ai/v1/law` and reading `process.env.DOS_API_KEY` (with `$vars.DOS_API_KEY` fallback). |

---

## Step 1: Configure `DOS_API_KEY` in Flowise

- **Flowise Global Variable (`$vars.DOS_API_KEY` — Required for `vn-legal-agentflow.json` MCP):** Open **Flowise → Variables → Add Variable**, set **Name** to `DOS_API_KEY`, **Type** to `Static`, and paste your `dos_sk_...` key from [`app.dos.ai`](https://app.dos.ai). *(The `customMCP` node in `vn-legal-agentflow.json` resolves `Bearer {{$vars.DOS_API_KEY}}` from Flowise Variables; never commit real keys into exported JSON files.)*
- **Environment Variable (`process.env.DOS_API_KEY` — Recommended for Custom Tools):** Export `DOS_API_KEY="dos_sk_<your_key>"` in your self-hosted/Docker Flowise server environment for [`dos-law-custom-tools.json`](./dos-law-custom-tools.json) and the Agentflow `Custom Function` precheck (both also fall back to `$vars.DOS_API_KEY`). *(On older Flowise `NodeVM` builds without global `fetch`, also set `TOOL_FUNCTION_EXTERNAL_DEP=node-fetch`.)*

---

## Step 2: Import Custom Tools (`dos-law-custom-tools.json`)

1. Open Flowise and go to **Settings → Import** (or Workspace **Import**), then upload [`dos-law-custom-tools.json`](./dos-law-custom-tools.json).
   - *Alternative (Single-Tool Setup):* Go to **Tools → Create** and copy the `name`, `description`, `schema` items, and `func` JavaScript code for `search_laws`, `verify_citation`, `check_effectiveness`, or `get_law_as_of` directly from [`dos-law-custom-tools.json`](./dos-law-custom-tools.json).
2. Confirm all 4 tools appear under **Tools**:
   - `search_laws` → `POST https://api.dos.ai/v1/law/search`
   - `verify_citation` → `POST https://api.dos.ai/v1/law/citations/verify`
   - `check_effectiveness` → `POST https://api.dos.ai/v1/law/effectiveness`
   - `get_law_as_of` → `GET https://api.dos.ai/v1/law/as-of`
3. Verify `DOS_API_KEY` is set in `process.env.DOS_API_KEY` (or `$vars.DOS_API_KEY`) before testing a tool.

---

## Step 3: Import the Vietnamese Legal Agentflow (`vn-legal-agentflow.json`)

1. In Flowise, open **Agentflows → Add New**.
2. Click the top-right **Settings (gear) icon → Load Agentflow** and select [`vn-legal-agentflow.json`](./vn-legal-agentflow.json).
3. Inspect the nodes on the canvas:
   - **`DOS Law Search Precheck (POST /v1/law/search)`:** safely JSON-encodes `{{ question }}`, reads `process.env.DOS_API_KEY` (or `$vars.DOS_API_KEY`), pre-fetches an `EvidencePack`, and returns `"FAIL_CLOSED"` on HTTP errors or `confidence == "insufficient_evidence"`.
   - **`Cổng kiểm tra căn cứ (Fail-Closed)`:** routes `output-0` only when the precheck returns `"status":"GROUNDED"`, otherwise sends `Else` (`output-1`) straight to **`Từ chối an toàn (Thiếu căn cứ)`**.
   - **`Trợ lý Pháp lý Việt Nam (DOS/Luat)`:** select your LLM credential (e.g., `gpt-4o-mini`, `claude-sonnet`, or `gemini-2.5-flash`) with low temperature (`0.1`), and click **Refresh Available Actions** on the **`customMCP`** tool (`https://api.dos.ai/mcp/law`) — or attach the 4 imported Custom Tools (`search_laws`, `verify_citation`, `check_effectiveness`, `get_law_as_of`) if your Flowise deployment disables outbound MCP.
4. Click **Save**, open the Chat widget, and test:
   - `"Quy định về hóa đơn điện tử khởi tạo từ máy tính tiền hiện hành là gì?"`
   - `"Kiểm tra hiệu lực của Điều 10 Nghị định 123/2020/NĐ-CP tại ngày 2026-07-01"`

---

## Anti-Hallucination & Security Notes

- **Fail-closed citation grounding:** Both the `Custom Function` + `Condition` pre-gate and the Agent system prompt block answers when `confidence == "insufficient_evidence"`, and require `verify_citation` + Canonical URI (`node_uri`), `version_id`, `effectiveness_at_date`, `valid_range`, and `official_url`.
- **Zero hardcoded credentials & tenant isolation:** Always read credentials from `process.env.DOS_API_KEY` or Flowise `$vars.DOS_API_KEY`; `tenant_org_id` is always resolved server-side on `api.dos.ai` and must never be supplied in payloads.
