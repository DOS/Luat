# Make.com Scenario Blueprints (`api.dos.ai/v1/law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · **Workflows:** [English](../README.md) | [Tiếng Việt](../README.vi.md)

Ready-to-import **Make.com** scenario blueprints connecting directly to **DOS Legal Core ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp))** using your unified `dos_sk_...` API key from [`app.dos.ai`](https://app.dos.ai).

---

## Included Blueprints

| Blueprint | Purpose |
|---|---|
| [`law-search-and-verify.blueprint.json`](./law-search-and-verify.blueprint.json) | Receives a Vietnamese legal query via Webhook, calls `POST https://api.dos.ai/v1/law/search`, checks `confidence != "insufficient_evidence"`, verifies the top citation via `POST https://api.dos.ai/v1/law/citations/verify`, and returns a grounded Vietnamese response with Canonical URI (`node_uri`), `version_id`, and `official_url` (or fails closed when evidence is insufficient). |
| [`legal-watch-webhook-alert.blueprint.json`](./legal-watch-webhook-alert.blueprint.json) | Receives Legal Watch webhook events with raw request bytes (`JSON pass-through`) and headers, verifies `X-DOS-Legal-Timestamp` (±300s replay window), `X-DOS-Legal-Delivery-Id` (UUID), and `X-DOS-Legal-Signature` (`v1=<hex(HMAC-SHA256(secret, "<timestamp>.<rawBody>"))>`), then formats Vietnamese alerts for **Telegram**, **Slack**, and **Email**. |

---

## Scenario 1: Import Search & Citation Verify (`law-search-and-verify.blueprint.json`)

1. Open **Make.com → Scenarios → Create a new scenario**.
2. Click the **`...` (More)** menu on the bottom toolbar and choose **Import Blueprint**.
3. Upload [`law-search-and-verify.blueprint.json`](./law-search-and-verify.blueprint.json).
4. Click the first module (**Legal Query Webhook Trigger**) and click **Create a webhook** (or select an existing hook) to generate your Make Webhook URL.
5. Open both HTTP modules (**DOS Law Search** and **Verify Top Citation**):
   - In the **`Authorization`** header, replace `dos_sk_<your_key>` with your unified `dos_sk_...` key from [`app.dos.ai`](https://app.dos.ai) *(or store it in a Make Team/Organization variable on Pro+ plans)*.
   - Keep **`Parse response`** enabled (`Yes`) so Make maps `data.confidence`, `data.evidence[]`, `data.verdict`, and `official_url` automatically.
6. Click **Run once** and send a test `POST` JSON request to your Make Webhook URL:
   ```json
   {
     "query": "hóa đơn điện tử khởi tạo từ máy tính tiền",
     "domains": ["tax", "einvoice"],
     "as_of_date": "2026-01-01",
     "limit": 5
   }
   ```
7. Inspect the HTTP `200` response containing `top_citation.node_uri`, `top_citation.official_url`, `verification.verdict`, and `summary_vi`. If `confidence` is `"insufficient_evidence"`, the fail-closed fallback branch refuses to speculate and directs users to [`https://luat.app`](https://luat.app).

---

## Scenario 2: Import Legal Watch Webhook Alert (`legal-watch-webhook-alert.blueprint.json`)

1. In Make.com, create a new scenario and choose **More (`...`) → Import Blueprint**, then select [`legal-watch-webhook-alert.blueprint.json`](./legal-watch-webhook-alert.blueprint.json).
2. Click **Legal Watch Webhook** → **Create a webhook**, then open **Show advanced settings** and verify **both** options are enabled:
   - **Get request headers:** `Yes` (exposes `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature`).
   - **JSON pass-through:** `Yes` (preserves the exact unparsed raw request body bytes needed for HMAC-SHA256 verification).
3. Open the **Extract Legal Watch Headers & Raw Body** (`Set multiple variables`) module and replace `<DOS_WEBHOOK_SECRET>` with your `signing_secret_once` (minimum 16 characters) returned when subscribing via `POST https://api.dos.ai/v1/law/watch/subscriptions` (or MCP `subscribe_changes`).
   - *Replay & Signature Check:* The blueprint rejects missing/duplicate headers, non-UUID `X-DOS-Legal-Delivery-Id`, timestamps older/newer than **300 seconds**, and mismatched `v1=` HMAC-SHA256 signatures with HTTP `401`.
   - *(Optional Production Hardening):* Add a Make **Data store** (`Add/replace a record` keyed by `delivery_id`) after `Parse Legal Watch Event` to persist delivery-ID deduplication across separate webhook executions.
4. On the **Route Alerts** router, connect your preferred channel(s) and remove or unlink any unused branches:
   - **Telegram Alert:** connect your Telegram Bot and replace `<TELEGRAM_CHAT_ID>`.
   - **Slack Alert:** connect your Slack workspace and replace `<SLACK_CHANNEL_ID>`.
   - **Email Alert:** connect your Email/SMTP account and replace `compliance-team@example.com`.
5. Turn the scenario **ON** and register your Make Webhook HTTPS URL with `api.dos.ai` following [`docs/authentication.md`](../../docs/authentication.md).

---

## Security & Secret Hygiene

- **Never commit real keys or webhook secrets:** Always keep `dos_sk_...` and `DOS_WEBHOOK_SECRET` inside your private Make scenario or Make Team variables — never commit filled blueprints back into source control.
- **Server-bound tenant isolation:** `tenant_org_id` is always resolved server-side on `api.dos.ai` from your verified key and must never be added to request payloads.
- **Anti-hallucination fail-closed gate:** The Search & Verify blueprint checks `confidence != "insufficient_evidence"` and non-empty `evidence` before verifying and returning citations, preserving Canonical URIs (`node_uri`) and `official_url`.
