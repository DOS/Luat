# No-Code Automation Templates (`n8n` & `Dify`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Ready-to-import **n8n** workflow JSON blueprints and **Dify** OpenAPI tool + Chatflow DSL templates connecting directly to the unified DOS Legal Core REST API at **[`https://api.dos.ai/v1/law`](https://luat.app/api-mcp)** using a single `dos_sk_...` API key from [`app.dos.ai`](https://app.dos.ai).

---

## What Is Included

| Platform | Asset | Purpose |
|---|---|---|
| **n8n** | [`n8n/law-search-and-verify.workflow.json`](./n8n/law-search-and-verify.workflow.json) | Accepts a Manual or Webhook Vietnamese legal query, calls `POST https://api.dos.ai/v1/law/search`, verifies the top retrieved citation via `POST https://api.dos.ai/v1/law/citations/verify`, and formats a grounded Vietnamese summary with Canonical URIs and official links. |
| **n8n** | [`n8n/legal-watch-webhook-alert.workflow.json`](./n8n/legal-watch-webhook-alert.workflow.json) | Receives DOS Legal Watch webhook deliveries (`rawBody: true`), verifies `X-DOS-Legal-Timestamp` (±300s replay window), `X-DOS-Legal-Delivery-Id` (UUID + deduplication), and constant-time `X-DOS-Legal-Signature` (`v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>`), then formats Vietnamese alerts for Telegram, Slack, and Email. |
| **Dify** | [`dify/dos-law-openapi-tool.yaml`](./dify/dos-law-openapi-tool.yaml) | Trimmed **OpenAPI 3.0.3** specification (10 read-only core operations) built specifically for Dify Custom API Tool import. |
| **Dify** | [`dify/vn-legal-assistant.dsl.yml`](./dify/vn-legal-assistant.dsl.yml) | Importable Dify Chatflow (`advanced-chat`) DSL for a citation-grounded Vietnamese legal research assistant with fail-safe refusal when evidence is insufficient. |
| **Dify** | [`dify/README.md`](./dify/README.md) | Step-by-step Dify Custom Tool + DSL import and configuration guide. |

> **Looking for Spreadsheets?** See [`examples/google-sheets/`](../examples/google-sheets/README.md) for no-code Google Sheets custom formulas (`=LUAT_TRA_CUU`, `=LUAT_HIEU_LUC`, `=LUAT_XAC_MINH`).

---

## Quick Setup: n8n

### 1. Search & Citation Verify Workflow (`law-search-and-verify.workflow.json`)
1. In n8n, open **Workflows → Add workflow → Import from File** and select [`n8n/law-search-and-verify.workflow.json`](./n8n/law-search-and-verify.workflow.json).
2. Create one **Header Auth** credential in n8n:
   - **Name:** `DOS Law API Key (Bearer)`
   - **Header Name:** `Authorization`
   - **Value:** `Bearer dos_sk_<your_key>`
3. Select this credential on both **DOS Law Search (`POST /search`)** and **Verify Top Citation (`POST /citations/verify`)** nodes.
4. Click **Test workflow** (Manual Trigger) or send a `POST` request to the Webhook URL:
   ```json
   {
     "query": "hóa đơn điện tử khởi tạo từ máy tính tiền",
     "domains": ["tax", "einvoice"],
     "as_of_date": "2026-01-01",
     "limit": 5
   }
   ```

### 2. Legal Watch Webhook Alert Workflow (`legal-watch-webhook-alert.workflow.json`)
1. Import [`n8n/legal-watch-webhook-alert.workflow.json`](./n8n/legal-watch-webhook-alert.workflow.json).
2. Set the environment variable **`DOS_WEBHOOK_SECRET`** in your n8n runtime (the `signing_secret_once` returned when registering `POST https://api.dos.ai/v1/law/watch/subscriptions`, minimum 16 characters). Ensure n8n allows the `crypto` builtin module and `$env` access in Code nodes (`NODE_FUNCTION_ALLOW_BUILTIN=crypto`).
3. Keep **`Raw Body` (`rawBody: true`)** enabled on the **Legal Watch Webhook** node so HMAC verification runs against the exact unparsed HTTP request bytes.
4. Enable and configure your preferred notification node(s) (**Telegram**, **Slack**, or **Email** — disabled by default so the webhook receiver activates cleanly right away).
5. Activate the workflow and register the production HTTPS Webhook URL via [`POST /v1/law/watch/subscriptions`](../docs/authentication.md).

---

## Quick Setup: Dify

Follow the step-by-step instructions in [`dify/README.md`](./dify/README.md) to import [`dify/dos-law-openapi-tool.yaml`](./dify/dos-law-openapi-tool.yaml) and [`dify/vn-legal-assistant.dsl.yml`](./dify/vn-legal-assistant.dsl.yml).

---

## Security & Secret Hygiene

- **Never commit real keys or webhook secrets:** Always store `dos_sk_...` in n8n Credentials / Dify Custom Tool Bearer Auth and store `DOS_WEBHOOK_SECRET` in environment variables.
- **Server-bound tenant isolation:** `tenant_org_id` is always resolved server-side on `api.dos.ai` and is never exposed in workflow payloads.
- **Anti-hallucination guardrails:** Both the n8n Search & Verify workflow and the Dify Chatflow enforce `EvidencePack` grounding and fail closed when `confidence === "insufficient_evidence"`.
