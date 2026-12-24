# DOS Legal Watch -> Jira Cloud & Linear HMAC Webhook Sync Starter

[Tiếng Việt](./README.vi.md)

Zero-dependency Node.js 20+ ESM starter (`examples/jira-linear-legal-sync/`) that receives HMAC-SHA256 signed DOS Legal Watch webhooks (`X-DOS-Legal-Signature`) and idempotently creates or updates compliance tickets with statutory deadlines in **Jira Cloud (REST API v3 ADF)** and **Linear (GraphQL)**.

## Features & Security Hardening

- **Zero third-party dependencies:** Pure Node.js >= 20 built-ins (`node:crypto`, `node:http`, `node:net`, `node:fs`, `fetch`).
- **Constant-time HMAC-SHA256 verification:** Verifies single-valued `X-DOS-Legal-Timestamp`, UUID `X-DOS-Legal-Delivery-Id`, and `X-DOS-Legal-Signature: v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>` with `crypto.timingSafeEqual`.
- **Replay & DoS protection:** Enforces a strict `±300s` replay window, a `1 MiB` request body limit (`413`), strict HTTP method enforcement (`405` with `Allow: POST`), and a bounded `in_flight` / `done` deduplication cache that **never evicts `in_flight` entries** (returns `503` with `Retry-After` when saturated with active deliveries, and releases `in_flight` on downstream failure so DOS Legal Watch retries cleanly).
- **Secret validation & deep redaction:** Rejects weak, low-entropy, or `.env.example` placeholder secrets; deeply redacts `DOS_LEGAL_WEBHOOK_SECRET`, `JIRA_API_TOKEN`, `LINEAR_API_KEY`, `Authorization`, `Basic ...`, `Bearer ...`, `v1=...` signatures, and serialized JSON secret fields inside strings and `Error` objects.
- **Strict HTTPS URL allowlists & SSRF guards:**
  - Jira Cloud REST API v3: `https://<site>.atlassian.net/rest/api/3/`
  - Linear GraphQL API: `https://api.linear.app/graphql`
  - Legal reference links: `https://luat.app/`, `https://dichvucong.gov.vn/`, `https://anle.toaan.gov.vn/`
  - Fail-closed `redirect: "manual"` blocking all `3xx` redirects, bounded response body caps, and `AbortSignal.timeout`.
- **All 4 canonical `WebhookEvent` schema branches (`specs/webhook-events.schema.json`):**
  1. `StandardLegalWebhookEvent`: `legal.document.published`, `legal.document.amended`, `legal.document.repealed`, `legal.wiki.stale`
  2. `ObligationImpactedWebhookEvent`: `legal.obligation.impacted`
  3. `BusinessRiskDetectedWebhookEvent`: `business.risk.detected`
  4. `BusinessStatusChangedWebhookEvent`: `business.status.changed`
- **#545 & #546 compliance fidelity:** Includes offline fixtures covering Decree `01/2021/NĐ-CP` repealed/superseded by Decree `168/2025/NĐ-CP` (effective `2025-07-01`) and linked DVCQG TTHC codes (`1.001193`, `1.004602`, `2.002043`), defaults statutory dates to `Asia/Ho_Chi_Minh`, and computes a deterministic `Sync Hash` excluding volatile query dates.
- **VBHN separation notice:** Every Jira ADF description and Linear Markdown ticket explicitly distinguishes operative amending/repealing acts from reference-only consolidated texts (Văn bản hợp nhất — VBHN).
- **Parameterized Linear GraphQL & safe Jira JQL:** All Linear queries/mutations pass dynamic values strictly via GraphQL `variables` (zero query string interpolation), and Jira lookups use validated project keys and deterministic `dos-law-key-<16-hex>` labels.

## Quick Start

### 1. Offline Dry-Run (No Credentials or Network Required)

```bash
cd examples/jira-linear-legal-sync

# Preview both Jira Cloud ADF & Linear GraphQL payloads from events.example.json
node src/cli.mjs --offline --dry-run

# Filter to a single tracker or emit structured JSON
node src/cli.mjs --offline --dry-run --provider jira --json
node src/cli.mjs --offline --dry-run --provider linear --json
```

### 2. Run the Signed Webhook Receiver

Copy `.env.example` and replace every placeholder with real secrets before running:

```bash
export DOS_LEGAL_WEBHOOK_SECRET="replace-with-strong-32-byte-secret"
export JIRA_BASE_URL="https://acme-legal.atlassian.net/rest/api/3/"
export JIRA_EMAIL="compliance-bot@acme.example"
export JIRA_API_TOKEN="your-atlassian-api-token"
export JIRA_PROJECT_KEY="LEGAL"
export LINEAR_API_KEY="your-linear-api-key"
export LINEAR_TEAM_ID="11111111-2222-4333-8444-555555555555"

node src/cli.mjs --serve --provider both --host 127.0.0.1 --port 8787
```

Register `https://<your-public-https-ingress>/webhooks/dos-legal` via `POST https://api.dos.ai/v1/law/subscriptions` (`subscribe_changes` MCP tool).

### 3. Run Unit & Loopback HTTP Server Tests

```bash
npm test
# or from repository root:
node --test examples/jira-linear-legal-sync/test/*.test.mjs tests/jira-linear-legal-sync.test.mjs
```

## Non-Professional-Advice Disclaimer

> Not legal advice, not tax advice, and not professional advice. For general legal and compliance tracking only — verify statutory effectiveness on https://luat.app/, Administrative Procedures (TTHC) on https://dichvucong.gov.vn/, and Supreme People's Court Precedents (Án lệ) on https://anle.toaan.gov.vn/, and consult a licensed lawyer or certified tax adviser before acting.
