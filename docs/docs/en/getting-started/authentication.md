# Authentication, Tiers & Webhooks

> **Language / Ngôn ngữ:** English | [Tiếng Việt](/broken/pages/t10RaAUHK81KK8usTJED)

## 1. API Key Authentication (`dos_sk_...`)

Both the REST API (`https://api.dos.ai/v1/law/*`; Beta: `https://beta-api.dos.ai/v1/law/*`) and the Streamable HTTP MCP endpoint (`https://api.dos.ai/mcp/law`; Beta: `https://beta-api.dos.ai/mcp/law`) authenticate callers using **1 unified `DOS.AI` API key (`dos_sk_...`) across the entire `api.dos.ai` ecosystem** (replaces the retired `law.dos.ai` subdomain) via HTTP Bearer authentication:

```http
Authorization: Bearer dos_sk_<your_key>
```

* Keys are scoped to your `DOS.AI` organization (`tenant_org_id`), metered against your `DOS.AI` credit wallet, and subject to plan rate limits.
* **Tenant Binding:** Your `tenant_org_id` is always derived server-side from the verified API key / `DOS.Me` gateway claim. Never pass `tenant_org_id` in request bodies.
* **Secret Hygiene:** Never log, print, or commit `dos_sk_...` keys or webhook signing secrets in source control, tickets, or documentation.

## 2. Web Portal SSO (`DOS.Me`) & Organization Scope

* `https://luat.app` uses `DOS.Me` SSO for authenticated practitioner features (tenant-isolated bookmarks, private notes, watchlists, and embeddable views inside `An Nhan` and `Ludy`). Public search works anonymously on the Free tier without exposing any tenant-private data.
* `https://api.dos.ai` accepts **both** `DOS.AI` API keys (`dos_sk_...`) and `DOS.Me` SSO JWTs (verified against active organization membership via `active_org_id`). Callers with a read-only organization viewer role receive `403 organization_write_forbidden` on mutating endpoints (`POST /v1/law/watch/subscriptions`, `DELETE /v1/law/watch/subscriptions/{id}`, `POST /v1/law/feedback`, `POST /v1/law/annotations`, `DELETE /v1/law/annotations/{id}`, or MCP `subscribe_changes`).

## 3. Commercial Tiers, Rate Limits & Gateway Error Handling

The `api.dos.ai` Legal Gateway (`https://api.dos.ai/v1/law`) enforces four commercial entitlement tiers (`free`, `usage_based_cloud`, `enterprise`, `private_deployment`) and exposes a dynamic host-matched OpenAPI 3.1.0 document at `GET /v1/law/openapi.json` (`https://api.dos.ai/v1/law/openapi.json`):

| Capability                                                                                                                                                                                                                                       | Free Tier                                                 | Usage-Based Cloud / Enterprise / Private           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- | -------------------------------------------------- |
| **11 Read-Only REST v1 Routes** (`/v1/law/catalog`, `/v1/law/search`, `/v1/law/article`, `/v1/law/as-of`, `/v1/law/effectiveness`, `/v1/law/compare`, `/v1/law/related`, `/v1/law/recent-changes`, `/v1/law/wiki/*`, `/v1/law/citations/verify`) | Allowed (subject to RPM & daily caps)                     | Allowed (metered / contracted)                     |
| **9 Read-Only MCP Tools** (`search_laws` through `verify_citation`)                                                                                                                                                                              | Allowed (single-call; multi-tool batches require upgrade) | Allowed (JSON-RPC batch cap: `20` requests)        |
| **Paid / Tenant REST Routes** (`/v1/law/compliance/obligations`, `/v1/law/watch/subscriptions*`, `/v1/law/feedback`, `/v1/law/annotations*`)                                                                                                     | `402 Payment Required` (`tier_entitlement_required`)      | Allowed (write routes require non-viewer org role) |
| **Paid / Tenant MCP Tools** (`check_obligations`, `subscribe_changes`)                                                                                                                                                                           | `402 Payment Required` (`tier_entitlement_required`)      | Allowed                                            |

### Gateway Error Format & Retry Headers

Commercial gateway errors use a structured JSON envelope and standard trace/backoff headers:

```json
{
  "error": {
    "type": "rate_limit_error",
    "code": "rate_limit_exceeded",
    "message": "Law API tier rate limit exceeded. Please retry after reset."
  }
}
```

* **`402 Payment Required`** (`type: "insufficient_quota"`, codes `tier_entitlement_required`, `free_tier_disabled`, `free_tier_batch_requires_upgrade`): upgrade or top up credits at `https://app.dos.ai/billing`.
* **`429 Too Many Requests`** (`type: "rate_limit_error"`, codes `rate_limit_exceeded`, `free_daily_limit_exceeded`): inspect `Retry-After` (seconds), `X-RateLimit-Limit`, and `X-RateLimit-Remaining` headers before retrying.
* **`503 Service Unavailable`** (`type: "server_error"`, e.g. `law_proxy_unconfigured`, `law_billing_unavailable`): temporary infrastructure or billing unavailability; retry with exponential backoff.
* **`503 Service Unavailable` / Feature Disabled** (`code: "AI_DISABLED"` in canonical `LawErrorCode`): returned when AI assistant or AI generation features are disabled for the tenant or environment; unlike transient proxy/billing outages, do not expect blind retries to succeed until AI features are enabled.
* **`X-Request-Id`**: always inspect and include this response header when reporting issues. Both `@dos.ai/law` (`DosLawApiError.requestId`, `.errorType`, `.retryAfterSeconds`) and `dos-law` (`DosLawApiError.request_id`, `.error_type`, `.retry_after_seconds`) parse these fields automatically.

***

## 4. Legal Watch Webhook Verification (HMAC-SHA256)

When you register a Legal Watch subscription via `subscribe_changes` (MCP) or `POST /v1/law/watch/subscriptions` (REST):

1. `api.dos.ai` provisions a **unique high-entropy HMAC-SHA256 signing secret** (`signing_secret_once`, `>= 32` characters) and returns it **once** at creation time.
2. Secrets are stored encrypted at rest and can be rotated without downtime.
3. `webhook_url` MUST use `https://` and is protected server-side against SSRF egress (loopback, RFC 1918 private ranges, link-local, and cloud metadata IPs are blocked).

### Delivery Headers

Every webhook `POST` request carries three single-valued headers (duplicate `X-DOS-Legal-*` headers MUST be rejected):

| Header                    | Description                                                                            |
| ------------------------- | -------------------------------------------------------------------------------------- |
| `X-DOS-Legal-Timestamp`   | Positive Unix epoch integer seconds when the request was signed.                       |
| `X-DOS-Legal-Delivery-Id` | Valid UUID idempotency key unique to the logical delivery (deduplicate on this value). |
| `X-DOS-Legal-Signature`   | `v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_request_body>"))>`                      |

### Flat Event Payload Example (`legal.obligation.impacted`)

Webhook payloads follow a flat discriminated union on `event_type` (see [`specs/webhook-events.schema.json`](../../../../specs/webhook-events.schema.json)):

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

### TypeScript Example (`@dos.ai/law`)

```ts
import { assertValidWebhookSignature } from "@dos.ai/law";

const { deliveryId, timestamp } = assertValidWebhookSignature({
  secret: process.env.DOS_LEGAL_WEBHOOK_SECRET!,
  rawBody, // exact unparsed UTF-8 string or Buffer
  headers: req.headers,
  toleranceSeconds: 300, // default ±5 minutes
});
```

### Python Example (`dos-law`)

```python
import os
from dos_law import assert_valid_webhook_signature

result = assert_valid_webhook_signature(
    secret=os.environ["DOS_LEGAL_WEBHOOK_SECRET"],
    raw_body=raw_body_bytes,  # exact unparsed bytes or str
    headers=request.headers,
    tolerance_seconds=300,  # default ±5 minutes
)
```
