# Make.com Scenario Blueprints (`api.dos.ai/v1/law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · **Workflows:** [English](../README.md) | [Tiếng Việt](../README.vi.md)

Ready-to-import **Make.com** scenario blueprints connecting directly to **DOS Legal Core ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp))** using your unified `dos_sk_...` API key from [`app.dos.ai`](https://app.dos.ai).

---

## Included Blueprints

| Blueprint | Purpose |
|---|---|
| [`law-search-and-verify.blueprint.json`](./law-search-and-verify.blueprint.json) | Receives a Vietnamese legal query via Webhook, sanitizes `query`/`limit`/`as_of_date`/`domains`, calls `POST https://api.dos.ai/v1/law/search`, gates on `confidence != "insufficient_evidence"`, verifies the top citation via `POST https://api.dos.ai/v1/law/citations/verify` (`supported` / `partially_supported`), and returns a grounded Vietnamese response with Canonical URI (`node_uri`), `version_id`, and `official_url` (failing closed otherwise). |
| [`legal-watch-webhook-alert.blueprint.json`](./legal-watch-webhook-alert.blueprint.json) | Receives Legal Watch webhook events with raw request bytes (`JSON pass-through`) and headers, rejects unconfigured placeholder secrets, verifies `X-DOS-Legal-Timestamp` (±300s replay window, `WEBHOOK_REPLAY_EXPIRED`), `X-DOS-Legal-Delivery-Id` (UUID), and `X-DOS-Legal-Signature` (`v1=<hex(HMAC-SHA256(secret, "<timestamp>.<rawBody>"))>`), then routes Vietnamese alerts to enabled **Telegram**, **Slack**, or **Email** channels. |
| [`regulatory-impact-and-precedents-watch.blueprint.json`](./regulatory-impact-and-precedents-watch.blueprint.json) | Extends Legal Watch HMAC-SHA256 webhook verification with automatic enrichment: calls `POST https://api.dos.ai/v1/law/compliance/impact` (deterministic before-vs-after regulatory impact delta + `impact_basis` + `human_review_required: true`) and `GET https://api.dos.ai/v1/law/case-law` (linked active Supreme People's Court Precedents / Án lệ TANDTC by `doc_uri`), then routes enriched Vietnamese compliance alerts to enabled **Telegram**, **Slack**, or **Email** channels. |
| [`invoice-vendor-risk-check.blueprint.json`](./invoice-vendor-risk-check.blueprint.json) | ERP/e-invoice payment gate webhook: validates Vietnamese `seller_tax_id` / `tax_code` (10-digit MST, 10-3 branch MST, or 12-digit CCCD HKD; fails closed HTTP `400` on invalid input), calls `POST https://api.dos.ai/v1/law/risk/invoice-check` (`handleErrors: false`), and branches cleanly across `LOW`/`MEDIUM` approved payment (`decision: "PASS"`, `block_payment: false`), `HIGH`/`CRITICAL` or unapproved-rule hold (`decision: "HOLD"`, `block_payment: true` + optional alerts), and upstream non-2xx fail-closed `HOLD`. |
| [`hs-code-fta-tariff-lookup.blueprint.json`](./hs-code-fta-tariff-lookup.blueprint.json) | Customs & import/export HS/FTA lookup webhook (`metadata.version: 1`, `handleErrors: false`, `escapeJSON`): validates 2/4/6/8-digit HS code, 21 canonical tariff/FTA regimes, positive CIF value, and required USD exchange rate before routing to `POST https://api.dos.ai/v1/law/hs-codes/calculate` or `GET https://api.dos.ai/v1/law/hs-codes`, with explicit bilingual EN/VI non-legal/non-tax/non-professional-advice disclaimers. |
| [`tthc-procedure-drift-alert.blueprint.json`](./tthc-procedure-drift-alert.blueprint.json) | Administrative Procedures (TTHC) lookup & legal-basis drift audit webhook (`metadata.version: 1`, `handleErrors: false`, `escapeJSON`): validates DVCQG procedure code/slug, calendar-valid `as_of_date`, `level`, and `full_process`, routes to `GET https://api.dos.ai/v1/law/procedures/{codeOrSlug}` (enforcing strict `https://dichvucong.gov.vn/` URL allowlist on `source_url`) or `GET https://api.dos.ai/v1/law/procedures` (returning serialized upstream `items`), and attaches bilingual EN/VI non-legal/non-tax/non-professional-advice disclaimers. |

---

## Scenario 1: Import Search & Citation Verify (`law-search-and-verify.blueprint.json`)

1. Open **Make.com → Scenarios → Create a new scenario**.
2. Click the **`...` (More)** menu on the bottom toolbar and choose **Import Blueprint**.
3. Upload [`law-search-and-verify.blueprint.json`](./law-search-and-verify.blueprint.json).
4. Click the first module (**Legal Query Webhook Trigger**) and click **Create a webhook** (or select an existing hook) to generate your Make Webhook URL.
5. Open both HTTP modules (**DOS Law Search** and **Verify Top Citation**):
   - In the **`Authorization`** header, replace `dos_sk_<your_key>` with your unified `dos_sk_...` key from [`app.dos.ai`](https://app.dos.ai) *(or store it in a Make Team/Organization variable on Pro+ plans)*.
   - Keep **`Parse response`** enabled (`Yes`) and **`Evaluate all states as errors`** disabled (`handleErrors: false`) so non-2xx responses flow cleanly to the fail-closed refusal branch.
6. Click **Run once** and send a test `POST` JSON request to your Make Webhook URL (`query` is required — empty/missing `query` fails closed with HTTP `400`; optional `claim_text` lets you verify an explicit legal proposition instead of falling back to `query`; `domains` accepts either an array or comma-separated string):
   ```json
   {
     "query": "hóa đơn điện tử khởi tạo từ máy tính tiền",
     "domains": ["tax", "einvoice"],
     "as_of_date": "2026-01-01",
     "limit": 5,
     "claim_text": "Hóa đơn điện tử khởi tạo từ máy tính tiền có kết nối chuyển dữ liệu điện tử với cơ quan thuế"
   }
   ```
7. Inspect the HTTP `200` response containing `top_citation.node_uri`, `top_citation.official_url`, `verification.verdict`, and `summary_vi`. If `confidence` is `"insufficient_evidence"` or `/citations/verify` does not return `supported` / `partially_supported`, the fail-closed branch blocks unverified output and directs users to [`https://luat.app`](https://luat.app).

---

## Scenario 2: Import Legal Watch Webhook Alert (`legal-watch-webhook-alert.blueprint.json`)

1. In Make.com, create a new scenario and choose **More (`...`) → Import Blueprint**, then select [`legal-watch-webhook-alert.blueprint.json`](./legal-watch-webhook-alert.blueprint.json).
2. Click **Legal Watch Webhook** → **Create a webhook**, then open **Show advanced settings** and verify **both** options are enabled:
   - **Get request headers:** `Yes` (exposes `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature`).
   - **JSON pass-through:** `Yes` (preserves the exact unparsed raw request body bytes needed for HMAC-SHA256 verification).
3. Open **Configure Secret, Channels & Extract Headers** (`Set multiple variables`) and replace `<DOS_WEBHOOK_SECRET>` with your `signing_secret_once` (minimum 16 characters) returned when subscribing via `POST https://api.dos.ai/v1/law/watch/subscriptions` (or MCP `subscribe_changes`).
   - *Fail-Closed Placeholder & Replay Guard:* While `webhook_secret` still equals `<DOS_WEBHOOK_SECRET>`, the scenario rejects all requests with HTTP `401`. Valid secrets reject duplicate/missing headers, non-UUID `X-DOS-Legal-Delivery-Id`, timestamps outside **±300 seconds** (`WEBHOOK_REPLAY_EXPIRED`), and invalid `v1=` HMAC-SHA256 signatures (`WEBHOOK_SIGNATURE_INVALID`).
   - *(Optional Production Hardening):* Add a Make **Data store** (`Add/replace a record` keyed by `delivery_id`) after `Parse Legal Watch Event` to persist delivery-ID deduplication across separate webhook executions.
4. Enable only the notification channel(s) you configure in **Configure Secret, Channels & Extract Headers** (all three default to `"false"` so the webhook receiver activates cleanly without unconfigured channel errors):
   - **Telegram Alert:** connect your Telegram Bot, replace `<TELEGRAM_CHAT_ID>`, and set `enable_telegram` to `"true"`.
   - **Slack Alert:** connect your Slack workspace, replace `<SLACK_CHANNEL_ID>`, and set `enable_slack` to `"true"`.
   - **Email Alert:** connect your Email/SMTP account, replace `compliance-team@example.com`, and set `enable_email` to `"true"`.
5. Turn the scenario **ON** and register your Make Webhook HTTPS URL with `api.dos.ai` following [`docs/authentication.md`](../../docs/authentication.md).

---

## Scenario 3: Import Regulatory Impact & Precedents Watch (`regulatory-impact-and-precedents-watch.blueprint.json`)

1. In Make.com, create a new scenario and choose **More (`...`) → Import Blueprint**, then upload [`regulatory-impact-and-precedents-watch.blueprint.json`](./regulatory-impact-and-precedents-watch.blueprint.json).
2. Configure **Legal Watch Webhook** with **Get request headers: `Yes`** and **JSON pass-through: `Yes`** (same HMAC-SHA256 + ±300s replay + UUID delivery-ID verification as Scenario 2).
3. Open **Configure Secret, Entity Profile, Channels & Extract Headers**:
   - Replace `<DOS_WEBHOOK_SECRET>` with your `signing_secret_once` (minimum 16 characters). Unconfigured placeholder secrets fail closed with HTTP `401`.
   - Set `entity_type` to match your organization (`sme`, `hkd`, `llc`, `jsc`, `fdi`, `individual`, or `other`; defaults to `"sme"`).
   - Enable only the notification channel(s) you connect (`enable_telegram`, `enable_slack`, `enable_email` all default to `"false"`).
4. Open both enrichment HTTP modules (**Assess Regulatory Impact** calling `POST https://api.dos.ai/v1/law/compliance/impact` and **Lookup Linked Supreme Court Precedents** calling `GET https://api.dos.ai/v1/law/case-law?doc_uri=...&status=active&limit=5`):
   - Replace `dos_sk_<your_key>` in the `Authorization` header with your unified `dos_sk_...` key.
   - Keep **`Evaluate all states as errors`** disabled (`handleErrors: false`) so non-2xx API responses still deliver a fail-closed `MANUAL_REVIEW_REQUIRED` alert rather than crashing the webhook execution.
5. Turn the scenario **ON**. Every verified Legal Watch event immediately responds HTTP `200` to `api.dos.ai`, runs deterministic before-vs-after regulatory impact analysis (`date_a` = 90 days before `effective_from` / today; `date_b` = `effective_from` / today), checks active Supreme People's Court Precedents (Án lệ TANDTC), flags `unmapped_text_change` and `human_review_required: true`, and dispatches the enriched Vietnamese compliance alert.

---

## Scenario 4: Import Invoice & Vendor Risk Check (`invoice-vendor-risk-check.blueprint.json`)

1. In Make.com, create a new scenario and choose **More (`...`) → Import Blueprint**, then upload [`invoice-vendor-risk-check.blueprint.json`](./invoice-vendor-risk-check.blueprint.json).
2. Click **ERP Invoice Webhook Trigger** → **Create a webhook** to obtain your ERP payment-gate Webhook URL.
3. Open **Check Invoice Vendor Risk** (`POST https://api.dos.ai/v1/law/risk/invoice-check`):
   - Replace `dos_sk_<your_key>` in the `Authorization` header with your unified `dos_sk_...` key *(paid tier required for Business Risk endpoints)*.
   - Keep **`Parse response`** enabled (`Yes`) and **`Evaluate all states as errors`** disabled (`handleErrors: false`) so upstream errors (`400`/`401`/`402`/`429`/`503`) route to the fail-closed `HOLD` response.
4. *(Optional)* In **Normalize & Validate MST & Invoice Payload**, enable Telegram, Slack, or Email hold alerts (`enable_telegram`, `enable_slack`, `enable_email` default to `"false"`) to notify Finance/Compliance whenever a payment is placed on `HOLD`.
5. Click **Run once** and send a test `POST` JSON payload from your ERP or accounting system (`seller_tax_id`/`tax_code` and calendar-valid `invoice_date` `YYYY-MM-DD` are required; invalid optional `invoice_amount_vnd` or `invoice_type` values also fail closed with HTTP `400` and `decision: "HOLD"`):
   ```json
   {
     "seller_tax_id": "0101234567",
     "invoice_date": "2026-01-15",
     "invoice_amount_vnd": 12500000,
     "invoice_type": "vat_einvoice",
     "invoice_number": "1C26TAA-00001234"
   }
   ```
6. Inspect the payment gate response:
   - **`LOW` / `MEDIUM` Approved (`decision: "PASS"`, `block_payment: false`):** Only returned when HTTP `200`, `temporal_verdict` is `no_notice_recorded_verify_directly` or `issued_before_notice`, `applicable_regime.gate4_approved === true`, `business_risk_summary.overall_status === "no_adverse_record"`, and `triggering_notices` is empty. Includes cashless-payment threshold guidance (`cashless_threshold_vnd`, `cashless_proof_required`).
   - **`HIGH` / `CRITICAL` Hold (`decision: "HOLD"`, `block_payment: true`):** Returned for `issued_during_adverse_notice_window` (`CRITICAL`), abnormal/unverified/not-found sellers, unapproved Gate 4 rules, or non-empty `triggering_notices` (`HIGH`), with optional Finance/Compliance alerts.
   - **Upstream Error Fail-Closed (`decision: "HOLD"`, `block_payment: true`):** Any non-200 upstream status (`400`/`401`/`402`/`429`/`503`) blocks automatic disbursement and requires manual review. *(Note: `handleErrors: false` covers non-2xx HTTP responses; network/timeout errors still raise a Make execution error, so configure your ERP caller to treat any non-200 or timed-out webhook response as fail-closed `HOLD`.)*

---

## Security & Secret Hygiene

- **Never commit real keys or webhook secrets:** Always keep `dos_sk_...` and `DOS_WEBHOOK_SECRET` inside your private Make scenario or Make Team variables — never commit filled blueprints back into source control.
- **Server-bound tenant isolation:** `tenant_org_id` is always resolved server-side on `api.dos.ai` from your verified key and must never be added to request payloads.
- **Anti-hallucination & fail-closed gates:** Every HTTP module sets `handleErrors: false` so non-2xx responses flow to explicit fail-closed refusal/`HOLD` branches, preserving Canonical URIs (`node_uri`), `official_url`, and `human_review_required: true`.
