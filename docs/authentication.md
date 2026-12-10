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

1. `law.dos.ai` provisions a **unique high-entropy HMAC-SHA256 signing secret** for that subscription and returns it **once** at creation time.
2. Secrets are stored encrypted at rest and can be rotated without downtime.
3. `webhook_url` MUST use `https://` and is protected server-side against SSRF egress (loopback, RFC 1918 private ranges, link-local, and cloud metadata IPs are blocked).

### Delivery Headers

Every webhook `POST` request carries three headers:

| Header | Description |
|---|---|
| `X-DOS-Legal-Timestamp` | Unix epoch timestamp in seconds (integer string) when the request was signed. |
| `X-DOS-Legal-Delivery-Id` | UUID idempotency key unique to the logical delivery (deduplicate on this value). |
| `X-DOS-Legal-Signature` | `v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_request_body>"))>` |

### Verification Algorithm (Mandatory)

Receivers MUST:
1. Read the **exact raw request body bytes** before JSON parsing.
2. Parse `X-DOS-Legal-Timestamp` as an integer Unix epoch timestamp and **reject** requests outside a **±5-minute (300-second) replay window**.
3. Compute `expected = "v1=" + hex(HMAC-SHA256(secret, f"{timestamp}.{raw_body}"))`.
4. Compare `X-DOS-Legal-Signature` against `expected` in **constant time** (`crypto.timingSafeEqual` in Node.js, `hmac.compare_digest` in Python).

### TypeScript Example (`@dos/law-sdk`)

```ts
import { assertValidWebhookSignature } from "@dos/law-sdk";

// rawBody must be the exact unparsed UTF-8 string or Buffer from the HTTP request
const { deliveryId, timestamp } = assertValidWebhookSignature({
  secret: process.env.DOS_LEGAL_WEBHOOK_SECRET!,
  rawBody,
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
