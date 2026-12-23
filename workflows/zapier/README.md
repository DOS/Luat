# Zapier Templates & Code Steps (`api.dos.ai/v1/law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · **Workflows:** [English](../README.md) | [Tiếng Việt](../README.vi.md)

Ready-to-configure **Zapier** templates, runnable **Code by Zapier (Node.js)** verification/enrichment scripts, and a Zapier Platform CLI schema connecting directly to **DOS Legal Core ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp))** using your unified `dos_sk_...` API key from [`app.dos.ai`](https://app.dos.ai).

---

## Included Files

| File | Purpose |
|---|---|
| [`legal-watch-precedents-zap.json`](./legal-watch-precedents-zap.json) | Zapier template for **Legal Watch Webhook + Regulatory Impact + Supreme Court Precedents (Án lệ TANDTC)** alerts via Slack or Email. |
| [`code-steps/verify-webhook-and-enrich.js`](./code-steps/verify-webhook-and-enrich.js) | Code by Zapier (Node.js) step that verifies `X-DOS-Legal-Timestamp` (±300s replay guard), UUID `X-DOS-Legal-Delivery-Id`, and constant-time HMAC-SHA256 `X-DOS-Legal-Signature: v1=...`, then enriches with `POST /v1/law/compliance/impact` (preserving VBHN vs operative amending act separation) and `GET /v1/law/case-law` (validating `https://anle.toaan.gov.vn/` & `status`). |
| [`invoice-vendor-risk-zap.json`](./invoice-vendor-risk-zap.json) | Zapier template for **Vietnamese Invoice & Vendor Legal Risk Gate (Fail-Closed)** triggered by ERP Webhook or Google Sheets rows. |
| [`code-steps/check-invoice-vendor-risk.js`](./code-steps/check-invoice-vendor-risk.js) | Code by Zapier (Node.js) step that validates Vietnamese MST (`^\d{10}(?:-\d{3})?$`), calls `POST /v1/law/risk/invoice-check` (when invoice fields are present) or `POST /v1/law/risk/lookup` (strictly `POST` JSON, never `GET`), and fails closed (`decision: "HOLD"`, `block_payment: true`) on invalid MST, `HIGH`/`CRITICAL` risk, or upstream errors. |
| [`hs-code-fta-tariff-zap.json`](./hs-code-fta-tariff-zap.json) | Zapier template for **Vietnam HS Code Lookup & FTA Customs Duty Calculator** triggered by ERP/Customs Webhook or Google Sheets rows. |
| [`code-steps/lookup-hs-code-fta-tariff.js`](./code-steps/lookup-hs-code-fta-tariff.js) | Code by Zapier (Node.js) step with SSRF & `redirect: "error"` guard, pre-HTTP HS/regime/CIF/USD-FX validation, secret redaction, routing across `GET /v1/law/hs-codes`, `GET /v1/law/hs-codes/{code}`, and `POST /v1/law/hs-codes/calculate`, and explicit bilingual EN/VI non-legal/non-tax/non-professional-advice disclaimers. |
| [`tthc-procedure-drift-alert-zap.json`](./tthc-procedure-drift-alert-zap.json) | Zapier template for **Vietnam Administrative Procedures (TTHC) Lookup & Legal-Basis Drift Alert** triggered by Compliance/Ops Webhook or Google Sheets rows. |
| [`code-steps/audit-tthc-procedure-drift.js`](./code-steps/audit-tthc-procedure-drift.js) | Code by Zapier (Node.js) step with SSRF & `redirect: "error"` guard, strict `https://dichvucong.gov.vn/` URL allowlist, pre-HTTP TTHC code/slug, `level`, `full_process`, and `as_of_date` validation, secret redaction, routing across `GET /v1/law/procedures` and `GET /v1/law/procedures/{codeOrSlug}`, and explicit bilingual EN/VI non-legal/non-tax/non-professional-advice disclaimers. |
| [`dos-law-zapier-cli-schema.json`](./dos-law-zapier-cli-schema.json) | Zapier Platform CLI / Webhooks-by-Zapier authentication (`Bearer dos_sk_...`), trigger, and action field definitions (including HS Code/FTA tariff and TTHC Administrative Procedure actions). |

---

## Zap 1: Legal Watch + Regulatory Impact & Precedents (`legal-watch-precedents-zap.json`)

1. Create a new Zap in **Zapier** with Trigger **Webhooks by Zapier → Catch Raw Hook**.
   - **Important:** Always use **Catch Raw Hook** (not Catch Hook) so Zapier preserves the exact unparsed raw HTTP request body bytes required for HMAC-SHA256 verification.
2. Add Action **Code by Zapier → Run JavaScript**, paste the contents of [`code-steps/verify-webhook-and-enrich.js`](./code-steps/verify-webhook-and-enrich.js), and map **Input Data**:
   - `raw_body` → Step 1 `Raw Body`
   - `headers_json` → Step 1 `Headers` (or map `x_dos_legal_timestamp`, `x_dos_legal_delivery_id`, `x_dos_legal_signature` individually)
   - `webhook_secret` → your `signing_secret_once` (minimum 16 characters, returned once by `POST https://api.dos.ai/v1/law/watch/subscriptions`)
   - `api_key` → your unified `dos_sk_...` key from [`app.dos.ai`](https://app.dos.ai)
   - `entity_type` → `sme` (or `hkd`, `llc`, `jsc`, `fdi`, `individual`, `other`)
3. Add **Filter by Zapier**: only continue if `valid` is `true` **AND** `should_notify` is `true`.
   - *(Optional Production Hardening):* Add a **Storage by Zapier** step keyed by `delivery_id` before sending notifications if you want strict idempotent deduplication against sender retries within the ±300s replay window.
4. Add **Slack → Send Channel Message** (and/or **Email by Zapier**) using `alert_title_vi`, `alert_markdown_vi`, `impact_level`, `precedent_count`, and `anle_urls`.
5. Register your Zapier Catch Raw Hook HTTPS URL with `POST https://api.dos.ai/v1/law/watch/subscriptions` following [`docs/authentication.md`](../../docs/authentication.md).

---

## Zap 2: Vietnamese Invoice & Vendor Legal Risk Gate (`invoice-vendor-risk-zap.json`)

1. Create a new Zap triggered by **Webhooks by Zapier → Catch Hook** (from your ERP / accounting system) or **Google Sheets → New Spreadsheet Row**.
2. Add Action **Code by Zapier → Run JavaScript**, paste [`code-steps/check-invoice-vendor-risk.js`](./code-steps/check-invoice-vendor-risk.js), and map **Input Data**:
   - `tax_code` → seller Vietnamese MST (`10` digits or `10-3` branch format; set `allow_hkd_cccd` to `"true"` if you also accept 12-digit CCCD household HKD codes)
   - `invoice_date` → optional `YYYY-MM-DD` (when present, routes to `POST /v1/law/risk/invoice-check`; when omitted, routes to `POST /v1/law/risk/lookup`)
   - `invoice_amount_vnd`, `same_day_total_vnd`, `invoice_type` (`vat_einvoice`, `sales_einvoice`, `pos_cash_register`) → optional invoice fields
   - `api_key` → your unified `dos_sk_...` key from [`app.dos.ai`](https://app.dos.ai)
3. Add **Paths by Zapier**:
   - **Path A (`block_payment` is `true`):** alert AP & Chief Accountant on Slack (`#ap-payment-holds`) with `summary_vi` and `official_portal_url` so payment is held until verified.
   - **Path B (`block_payment` is `false`):** log `decision` (`REVIEW` or `ALLOW`), `risk_level`, `temporal_verdict`, and `cashless_proof_required` to your AP audit ledger.

---

## Security & Boundary Guarantees

- **Zero hardcoded secrets:** Never commit real `dos_sk_...` keys or webhook signing secrets. Both scripts reject placeholder and short (`< 16` chars) secrets fail-closed.
- **Server-bound tenant isolation:** Tenant organization identity is always resolved server-side on `api.dos.ai` from your verified Bearer token and must never be added to request payloads.
- **SSRF guard:** Both Code steps restrict outbound HTTP calls to `https://api.dos.ai/v1/law` by default (loopback `127.0.0.1` is permitted only when `allow_loopback_base_url` is explicitly `"true"` for offline tests).
- **VBHN & Án lệ integrity:** Legal Watch enrichment keeps operative amending acts distinct from consolidated VBHN reference texts, and accepts only official Supreme People's Court URLs prefixed with `https://anle.toaan.gov.vn/` and valid `status` values (`active`, `superseded`, `revoked`).
- **Fail-closed AP gating:** Any invalid MST, missing API key, `HIGH`/`CRITICAL` risk verdict, abnormal/unverified taxpayer status, or upstream non-2xx/network error returns `decision: "HOLD"` and `block_payment: true`.
