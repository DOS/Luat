# Make.com Scenario Blueprints (`api.dos.ai/v1/law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · **Workflows:** [English](../README.md) | [Tiếng Việt](../README.vi.md)

Ready-to-import **Make.com** scenario blueprints connecting directly to **DOS Legal Core ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp))** using your unified `dos_sk_...` API key from [`app.dos.ai`](https://app.dos.ai).

---

## Included Blueprints

| Blueprint | Purpose |
|---|---|
| [`law-search-and-verify.blueprint.json`](./law-search-and-verify.blueprint.json) | Receives a Vietnamese legal query via Webhook, sanitizes `query`/`limit`/`as_of_date`/`domains`, calls `POST https://api.dos.ai/v1/law/search`, gates on `confidence != "insufficient_evidence"`, verifies the top citation via `POST https://api.dos.ai/v1/law/citations/verify` (`supported` / `partially_supported`), and returns a grounded Vietnamese response with Canonical URI (`node_uri`), `version_id`, and `official_url` (failing closed otherwise). |
| [`legal-watch-webhook-alert.blueprint.json`](./legal-watch-webhook-alert.blueprint.json) | Receives Legal Watch webhook events with raw request bytes (`JSON pass-through`) and headers, rejects unconfigured placeholder secrets, verifies `X-DOS-Legal-Timestamp` (±300s replay window, `WEBHOOK_REPLAY_EXPIRED`), `X-DOS-Legal-Delivery-Id` (UUID), and `X-DOS-Legal-Signature` (`v1=<hex(HMAC-SHA256(secret, "<timestamp>.<rawBody>"))>`), then routes Vietnamese alerts to enabled **Telegram**, **Slack**, or **Email** channels. |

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
   - *Fail-Closed Placeholder & Replay Guard:* While `webhook_secret` still contains `<DOS_WEBHOOK_SECRET>` (or `<`), the scenario rejects all requests with HTTP `401`. Valid secrets reject duplicate/missing headers, non-UUID `X-DOS-Legal-Delivery-Id`, timestamps outside **±300 seconds** (`WEBHOOK_REPLAY_EXPIRED`), and invalid `v1=` HMAC-SHA256 signatures (`WEBHOOK_SIGNATURE_INVALID`).
   - *(Optional Production Hardening):* Add a Make **Data store** (`Add/replace a record` keyed by `delivery_id`) after `Parse Legal Watch Event` to persist delivery-ID deduplication across separate webhook executions.
4. Enable only the notification channel(s) you configure in **Configure Secret, Channels & Extract Headers** (all three default to `"false"` so the webhook receiver activates cleanly without unconfigured channel errors):
   - **Telegram Alert:** connect your Telegram Bot, replace `<TELEGRAM_CHAT_ID>`, and set `enable_telegram` to `"true"`.
   - **Slack Alert:** connect your Slack workspace, replace `<SLACK_CHANNEL_ID>`, and set `enable_slack` to `"true"`.
   - **Email Alert:** connect your Email/SMTP account, replace `compliance-team@example.com`, and set `enable_email` to `"true"`.
5. Turn the scenario **ON** and register your Make Webhook HTTPS URL with `api.dos.ai` following [`docs/authentication.md`](../../docs/authentication.md).

---

## Security & Secret Hygiene

- **Never commit real keys or webhook secrets:** Always keep `dos_sk_...` and `DOS_WEBHOOK_SECRET` inside your private Make scenario or Make Team variables — never commit filled blueprints back into source control.
- **Server-bound tenant isolation:** `tenant_org_id` is always resolved server-side on `api.dos.ai` from your verified key and must never be added to request payloads.
- **Anti-hallucination fail-closed gate:** The Search & Verify blueprint checks `confidence != "insufficient_evidence"` and non-empty `evidence`, then gates output on `verify` returning `supported` or `partially_supported`, preserving Canonical URIs (`node_uri`) and `official_url`.
