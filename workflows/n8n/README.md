# n8n Workflow Templates (`api.dos.ai/v1/law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · **Workflows:** [English](../README.md) | [Tiếng Việt](../README.vi.md)

Ready-to-import **n8n** workflow templates connecting directly to **DOS Legal Core ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp))** using your unified `dos_sk_<your_key>` API key from [`app.dos.ai`](https://app.dos.ai) with zero third-party runtime dependencies.

---

## Included Templates (6 Workflows)

| Workflow JSON | Trigger | DOS Legal Core Endpoints | Purpose |
|---|---|---|---|
| [`law-search-and-verify.workflow.json`](./law-search-and-verify.workflow.json) | Manual / Webhook (`POST /dos-law-search`) | `POST /v1/law/search`, `POST /v1/law/citations/verify` | Searches Vietnamese legislation with point-in-time `as_of_date`, verifies the top citation against canonical law text, and builds a grounded Vietnamese summary with `node_uri`, `version_id`, and `official_url`. |
| [`legal-watch-webhook-alert.workflow.json`](./legal-watch-webhook-alert.workflow.json) | Webhook (`POST /dos-legal-watch`, `rawBody: true`) | Incoming Legal Watch webhook | Verifies `X-DOS-Legal-Timestamp` (±300s replay window), UUID `X-DOS-Legal-Delivery-Id` (with workflow staticData dedup), and constant-time HMAC-SHA256 `X-DOS-Legal-Signature`, then routes Vietnamese alerts to Telegram, Slack, and Email. |
| [`regulatory-impact-and-precedents-watch.workflow.json`](./regulatory-impact-and-precedents-watch.workflow.json) | Webhook (`POST /dos-regulatory-impact-watch`, `rawBody: true`) | `POST /v1/law/compliance/impact`, `GET /v1/law/case-law` | Verifies HMAC-SHA256 Legal Watch webhooks (rejecting missing, short `< 16` chars, or placeholder secrets with HTTP `401`), assesses deterministic before-vs-after regulatory impact while strictly separating operative amending acts from consolidated VBHN references (`consolidated_source_doc_*`), fetches linked Supreme People's Court Precedents (`Án lệ TANDTC`, validating canonical `https://anle.toaan.gov.vn/` URLs & `status`), and routes bilingual/Vietnamese alerts to disabled-by-default Slack, Telegram, Zalo OA, and Email nodes. |
| [`invoice-vendor-risk-webhook.workflow.json`](./invoice-vendor-risk-webhook.workflow.json) | Manual / Authenticated Webhook (`POST /dos-invoice-vendor-risk`) | `POST /v1/law/risk/invoice-check`, `POST /v1/law/risk/lookup` | Receives ERP/e-invoice/procurement webhooks protected by inbound Header Auth, strictly validates Vietnamese tax IDs (`MST` 10-digit, 10-3 branch, or 12-digit CCCD/HKD `^(?:\d{10}(?:-\d{3})?|\d{12})$`, failing closed HTTP `400` on invalid MST/date/invoice_type), routes to `/risk/invoice-check` when invoice fields are present or `/risk/lookup` when only `tax_code` is supplied, fails closed (`block_payment: true`, `decision: "HOLD"`) on `HIGH`/`CRITICAL` risk or non-2xx upstream responses, and routes Vietnamese alerts to disabled-by-default Accounting/Procurement Slack, Telegram, and Email nodes. |
| [`hs-code-fta-tariff-lookup.workflow.json`](./hs-code-fta-tariff-lookup.workflow.json) | Manual / Authenticated Webhook (`POST /dos-hs-code-fta-lookup`) | `GET /v1/law/hs-codes`, `GET /v1/law/hs-codes/{code}`, `POST /v1/law/hs-codes/calculate` | Pre-HTTP validates 2/4/6/8-digit Vietnam HS codes, 21 canonical tariff/FTA regimes, positive CIF value (`<= 1e15`), and required `exchange_rate_vnd` for `USD`, routes across search, detail, and duty-calculation modes with redirects disabled, redacts secrets, and includes explicit bilingual EN/VI non-legal/non-tax/non-professional-advice disclaimers. |
| [`tthc-procedure-drift-alert.workflow.json`](./tthc-procedure-drift-alert.workflow.json) | Manual / Authenticated Webhook (`POST /dos-tthc-procedure-audit`) | `GET /v1/law/procedures`, `GET /v1/law/procedures/{codeOrSlug}` | Pre-HTTP validates DVCQG procedure code/slug (`^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$`), `level` (`ministry`/`province`/`ward`), `full_process`, and calendar-valid `as_of_date`, enforces a strict `https://dichvucong.gov.vn/` URL allowlist, audits linked VBQPPL legal-basis drift alerts (`has_drift_alert`), routes to a disabled-by-default Slack alert node, and attaches bilingual EN/VI non-legal/non-tax/non-professional-advice disclaimers. |

---

## 22-Tool MCP 2025-03-26 Parity Suite (`mcp-22tools/`)

Full **22-tool MCP (`MCP-Protocol-Version: 2025-03-26`, 17 Free + 5 Paid)** Streamable HTTP (`https://api.dos.ai/mcp/law`) and REST v1 (`https://api.dos.ai/v1/law`) templates using `Bearer {{$env.DOS_API_KEY}}`:

| Asset | MCP Tools / REST Endpoints | Highlights |
|---|---|---|
| [`mcp-22tools/dos-law-mcp-22tools-connector.json`](./mcp-22tools/dos-law-mcp-22tools-connector.json) | All **22 MCP tools** (`17 Free` + `5 Paid`, `https://api.dos.ai/mcp/law`) | Streamable HTTP `MCP-Protocol-Version: 2025-03-26` connector manifest with `{{$env.DOS_API_KEY}}` placeholder, canonical REST v1 parity map, and VBHN primary-source warnings. |
| [`mcp-22tools/hs-fta-customs-co-comparison.workflow.json`](./mcp-22tools/hs-fta-customs-co-comparison.workflow.json) | `search_hs_codes`, `get_hs_tariff` · `GET /v1/law/hs-codes`, `GET /v1/law/hs-codes/{code}` | Compares **MFN vs EVFTA / ATIGA / CPTPP / RCEP** import duties, C/O forms (`EUR.1 / REX`, `Form D`, `CPTPP`, `Form RCEP`), and savings vs MFN. |
| [`mcp-22tools/tthc-dvcqg-drift-monitor.workflow.json`](./mcp-22tools/tthc-dvcqg-drift-monitor.workflow.json) | `get_procedure`, `check_effectiveness` · `GET /v1/law/procedures/{codeOrSlug}`, `POST /v1/law/effectiveness` | Canonical DVCQG codes **`1.001193`**, **`1.004602`**, **`2.002043`** and **`#545`** drift audit flagging Decree **`01/2021/NĐ-CP`** as `expired` and replaced by Decree **`168/2025/NĐ-CP`** effective **`2025-07-01`**. |
| [`mcp-22tools/einvoice-mst-preposting-risk-gate.workflow.json`](./mcp-22tools/einvoice-mst-preposting-risk-gate.workflow.json) | `check_business_risk`, `check_invoice_vendor_risk` · `POST /v1/law/risk/invoice-check`, `POST /v1/law/risk/lookup` | Enforces **Law `48/2024/QH15`** **`5,000,000 VND`** cashless payment threshold effective **`2025-07-01`** with deterministic **`HOLD` / `WARN` / `ALLOW`** ERP pre-posting routing. |
| [`mcp-22tools/regulatory-impact-precedents-templates.workflow.json`](./mcp-22tools/regulatory-impact-precedents-templates.workflow.json) | `assess_regulatory_impact`, `search_precedents`, `get_precedent`, `search_templates`, `get_template` (5-tool allowlist; optional disabled MCP node) | Strict VBHN vs primary operative act separation, `https://anle.toaan.gov.vn/` precedent provenance filter, canonical `proc:`/`app:`/`curated:` template lookup, and server-bound tenant isolation. |

> **Disclaimer (EN):** Not legal or tax advice. VBHN (Văn bản hợp nhất / consolidated text) is for reference only — always verify primary operative Vietnamese Laws, Decrees, and Circulars on official portals (`https://vbpl.vn`, `https://dichvucong.gov.vn/`) and consult a licensed lawyer or certified tax adviser.
>
> **Miễn trừ trách nhiệm (VI):** Không phải tư vấn pháp lý hoặc thuế. Văn bản hợp nhất (VBHN) chỉ để tham khảo — luôn đối chiếu văn bản quy phạm pháp luật gốc trên cổng thông tin nhà nước chính thức (`https://vbpl.vn`, `https://dichvucong.gov.vn/`) và tham vấn luật sư hoặc chuyên gia thuế có chứng chỉ.

---

## Setup: Credentials & Environment Variables

### 1. API Key Authentication (`DOS Law API Key (Bearer)` & `DOS_API_KEY`)

- **Root 6 workflows (`workflows/n8n/*.workflow.json`):** Outbound HTTP Request nodes calling `https://api.dos.ai/v1/law/*` use n8n's built-in **Header Auth** (`httpHeaderAuth`):
  1. In n8n, go to **Credentials → Add Credential → Header Auth**.
  2. Name it **`DOS Law API Key (Bearer)`**.
  3. Set **Name:** `Authorization` and **Value:** `Bearer dos_sk_<your_key>`.
  4. Attach this credential to the DOS Legal HTTP Request nodes in your imported workflow.
- **22-Tool MCP Parity Suite (`workflows/n8n/mcp-22tools/*.workflow.json` & connector):** Shipped templates include an `Authorization: =Bearer {{$env.DOS_API_KEY}}` header parameter as a secret-free placeholder for isolated single-tenant runtimes only. **Recommended production & n8n 2.x setup** (keep `N8N_BLOCK_ENV_ACCESS_IN_NODE` enabled — never disable `$env` blocking on shared or multi-user instances, as doing so exposes `$env.DOS_API_KEY` to every workflow author): on **each outbound DOS Legal HTTP Request node** after import:
  1. Set **Authentication** to **Generic Credential Type → Header Auth (`httpHeaderAuth`)** and select **`DOS Law API Key (Bearer)`**.
  2. **Delete the `Authorization` row (`=Bearer {{$env.DOS_API_KEY}}`) from Header Parameters** — n8n still evaluates header parameter expressions even when a credential is attached, so leaving `{{$env.DOS_API_KEY}}` in place will throw under `N8N_BLOCK_ENV_ACCESS_IN_NODE`.

### 2. Inbound ERP Webhook Auth (`ERP Webhook Inbound Secret (Header Auth)`)

For [`invoice-vendor-risk-webhook.workflow.json`](./invoice-vendor-risk-webhook.workflow.json) and all 4 `mcp-22tools/` webhook templates ([`hs-fta-customs-co-comparison.workflow.json`](./mcp-22tools/hs-fta-customs-co-comparison.workflow.json), [`tthc-dvcqg-drift-monitor.workflow.json`](./mcp-22tools/tthc-dvcqg-drift-monitor.workflow.json), [`einvoice-mst-preposting-risk-gate.workflow.json`](./mcp-22tools/einvoice-mst-preposting-risk-gate.workflow.json), and [`regulatory-impact-precedents-templates.workflow.json`](./mcp-22tools/regulatory-impact-precedents-templates.workflow.json)), the inbound Webhook node requires n8n **Header Auth** (`authentication: "headerAuth"`, shipped with placeholder credential ID `ERP_WEBHOOK_HEADER_AUTH`) so unauthenticated callers cannot trigger paid `/risk/*` quota or enumerate MSTs:

1. In n8n, go to **Credentials → Add Credential → Header Auth**.
2. Name it **`ERP Webhook Inbound Secret (Header Auth)`**.
3. Set a shared secret header (e.g. **Name:** `X-ERP-Webhook-Secret`, **Value:** a strong random secret ≥ 32 chars), **select this credential on the inbound Webhook node after import** (replacing the `ERP_WEBHOOK_HEADER_AUTH` placeholder), and configure your ERP/e-invoice caller to send the same header.

### 3. Webhook Signing Secret (`DOS_WEBHOOK_SECRET`)

For [`legal-watch-webhook-alert.workflow.json`](./legal-watch-webhook-alert.workflow.json) and [`regulatory-impact-and-precedents-watch.workflow.json`](./regulatory-impact-and-precedents-watch.workflow.json):

- Set the n8n environment variable `DOS_WEBHOOK_SECRET` (or `DOS_LEGAL_WEBHOOK_SECRET`) to the `signing_secret_once` returned when registering your subscription via `POST https://api.dos.ai/v1/law/watch/subscriptions` (or MCP `subscribe_changes`).
- **Fail-closed secret guard:** Missing, short (`< 16` characters), or placeholder values (such as `<DOS_WEBHOOK_SECRET>`, `changeme`, `replace_me`, `test_secret`) are rejected with HTTP `401` (`WEBHOOK_SIGNATURE_INVALID`).
- Keep **Options → Raw Body (`rawBody: true`)** enabled on the Webhook node so HMAC-SHA256 is computed over the exact raw request bytes (`<timestamp>.<raw_body>`).

### 4. Environment Variables

| Variable | Used By | Purpose |
|---|---|---|
| `DOS_API_KEY` | Isolated single-tenant `mcp-22tools/` templates | Portable placeholder (`=Bearer {{$env.DOS_API_KEY}}`) for isolated single-tenant runtimes only; on **production / shared / n8n 2.x** instances keep `N8N_BLOCK_ENV_ACCESS_IN_NODE` enabled, switch outbound nodes to **`DOS Law API Key (Bearer)`** (`httpHeaderAuth`), and **delete the `Authorization` row from Header Parameters**. |
| `DOS_ENTITY_PROFILE_ID` or `DOS_PROJECT_ID` | `regulatory-impact-and-precedents-watch` | Optional UUID for saved compliance entity profile or project; falls back to inline `{ entity_type: DOS_ENTITY_TYPE || "sme" }`. |
| `SLACK_WEBHOOK_URL` | Alert workflows | Incoming Slack webhook URL (enable the disabled Slack node when ready). |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Alert workflows | Telegram Bot API token and target chat ID (enable the disabled Telegram node when ready). |
| `ZALO_OA_ACCESS_TOKEN`, `ZALO_OA_RECIPIENT_ID` | `regulatory-impact-and-precedents-watch` | Zalo OA v3 Customer Service message token and recipient ID (enable the disabled Zalo OA node when ready). |

---

## Quick Test Payloads

### Invoice & Vendor Risk Gate (`POST /webhook/dos-invoice-vendor-risk`)

**Invoice check mode** (routes to `POST https://api.dos.ai/v1/law/risk/invoice-check`):

```json
{
  "tax_code": "0101234567",
  "invoice_date": "2026-07-15",
  "invoice_amount_vnd": 12500000,
  "invoice_type": "vat_einvoice",
  "invoice_number": "00012345"
}
```

**Business-only check mode** (routes to `POST https://api.dos.ai/v1/law/risk/lookup`):

```json
{
  "tax_code": "0101234567-001",
  "include_industries": false
}
```

---

## Security & Compliance Guardrails

- **Constant-time HMAC-SHA256 & Replay Protection:** Webhook receivers verify `v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>` with `crypto.timingSafeEqual`, enforce single-valued headers, validate UUID `X-DOS-Legal-Delivery-Id` with workflow `staticData` deduplication (ring buffer of 1,000 IDs), and reject timestamps outside **±300 seconds** (`WEBHOOK_REPLAY_EXPIRED`). Note: `Respond 200 OK` acknowledges verified deliveries immediately to prevent sender timeouts, so `staticData` dedup is best-effort per n8n instance; for guaranteed at-least-once delivery across downstream outages, pair with an n8n error workflow or external queue.
- **Fail-Closed Payment & Compliance Gates:**
  - `invoice-vendor-risk-webhook` rejects invalid Vietnamese MSTs with HTTP `400` (`block_payment: true`, `decision: "HOLD"`) and forces `HOLD` on `HIGH`/`CRITICAL` verdicts, unverified seller statuses, unapproved Gate 4 rules, or any non-2xx upstream response.
  - `regulatory-impact-and-precedents-watch` always emits `human_review_required: true`, raises a fail-closed manual-review warning on `unmapped_text_change` or unrecognized `impact_basis`, strictly separates consolidated texts (`VBHN` / `consolidated_source_doc_*`) from operative amending acts, and filters out any Case Law record whose `source_url` does not start with `https://anle.toaan.gov.vn/`.
- **Disabled-by-Default Notification Nodes:** All Slack, Telegram, Zalo OA, and Email nodes ship `disabled: true` so imported workflows activate cleanly without unconfigured channel errors.
- **Server-Bound Tenant Isolation & Secret Hygiene:** Tenant identity is resolved server-side on `api.dos.ai` from your verified API key — never add tenant identifiers to request payloads, and never commit real `dos_sk_...` keys or webhook secrets into version control.
