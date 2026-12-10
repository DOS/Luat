# Authentication & Webhook Security

## 1. API Key Authentication (`dos_sk_...`)

Both the REST API (`https://law.dos.ai/v1/*`) and the Streamable HTTP MCP endpoint (`https://law.dos.ai/mcp`) authenticate callers via `DOS.AI` API keys using HTTP Bearer authentication:

```http
Authorization: Bearer dos_sk_<your_key>
```

- Keys are scoped to your `DOS.AI` organization (`tenant_org_id`), metered against your `DOS.AI` credit wallet, and subject to plan rate limits.
- **Tenant Binding:** Your `tenant_org_id` is always derived server-side from the verified API key / `DOS.Me` gateway claim. Never pass `tenant_org_id` in request bodies.
- **Secret Hygiene:** Never log, print, or commit `dos_sk_...` keys or webhook signing secrets in source control, tickets, or documentation.

## 2. Web Portal SSO (`DOS.Me`)

`https://luat.app` uses `DOS.Me` SSO for authenticated practitioner features (tenant-isolated bookmarks, private notes, watchlists, and embeddable views inside `An Nhan` and `Ludy`). Public search works anonymously on the Free tier without exposing any tenant-private data.

---

## 3. Legal Watch Webhook Verification (HMAC-SHA256)

When you register a Legal Watch subscription via `subscribe_changes` (MCP) or `POST /v1/watch/subscriptions` (REST):

1. `law.dos.ai` provisions a **unique high-entropy HMAC-SHA256 signing secret** (`signing_secret_once`, `>= 32` characters) and returns it **once** at creation time.
2. Secrets are stored encrypted at rest and can be rotated without downtime.
3. `webhook_url` MUST use `https://` and is protected server-side against SSRF egress (loopback, RFC 1918 private ranges, link-local, and cloud metadata IPs are blocked).

### Delivery Headers

Every webhook `POST` request carries three single-valued headers (duplicate `X-DOS-Legal-*` headers MUST be rejected):

| Header | Description |
|---|---|
| `X-DOS-Legal-Timestamp` | Positive Unix epoch integer seconds when the request was signed. |
| `X-DOS-Legal-Delivery-Id` | Valid UUID idempotency key unique to the logical delivery (deduplicate on this value). |
| `X-DOS-Legal-Signature` | `v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_request_body>"))>` |

### Flat Event Payload Example (`legal.obligation.impacted`)

Webhook payloads follow a flat discriminated union on `event_type` (see [`specs/webhook-events.schema.json`](../specs/webhook-events.schema.json)):

```json
{
  "event_type": "legal.obligation.impacted",
  "delivery_id": "01950000-0000-7000-8000-000000000002",
  "occurred_at": "2026-12-10T02:00:00Z",
  "doc_uri": "vn/nd/2020/123-nd-cp",
  "doc_number": "123/2020/ND-CP",
  "domains": ["tax", "e-invoices"],
  "effective_from": "2026-07-01",
  "affected_entity_profiles": ["sme", "hkd"],
  "gold_verified": true
}
```

### Verification Algorithm (Mandatory)

Receivers MUST:
1. Validate the configured signing secret is at least `16` characters.
2. Reject duplicate `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, or `X-DOS-Legal-Signature` headers.
3. Validate `X-DOS-Legal-Delivery-Id` is a valid UUID.
4. Read the **exact raw request body bytes** before JSON parsing.
5. Parse `X-DOS-Legal-Timestamp` as a positive integer Unix epoch timestamp and **reject** (`WEBHOOK_REPLAY_EXPIRED`) requests outside a **±5-minute (300-second) replay window**.
6. Compute `expected = "v1=" + hex(HMAC-SHA256(secret, f"{timestamp}.{raw_body}"))`.
7. Compare `X-DOS-Legal-Signature` against `expected` in **constant time** (`crypto.timingSafeEqual` in Node.js, `hmac.compare_digest` in Python), rejecting mismatches with `WEBHOOK_SIGNATURE_INVALID`.

### TypeScript Example (`@dos/law-sdk`)

```ts
import { assertValidWebhookSignature } from "@dos/law-sdk";

const { deliveryId, timestamp } = assertValidWebhookSignature({
  secret: process.env.DOS_LEGAL_WEBHOOK_SECRET!,
  rawBody, // exact unparsed UTF-8 string or Buffer
  headers: req.headers,
  toleranceSeconds: 300, // default ±5 minutes
});
```

### Python Example (`dos-law-sdk`)

```python
import os
from dos_law_sdk import assert_valid_webhook_signature

result = assert_valid_webhook_signature(
    secret=os.environ["DOS_LEGAL_WEBHOOK_SECRET"],
    raw_body=raw_body_bytes,  # exact unparsed bytes or str
    headers=request.headers,
    tolerance_seconds=300,  # default ±5 minutes
)
```
