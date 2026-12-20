# Microsoft Teams Vietnamese Legal Bot & Legal Watch Alerts (`@dos.ai/law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency (beyond `@dos.ai/law` and Node 22+ built-ins `node:http`, `node:crypto`, and `fetch`) Microsoft Teams Outgoing Webhook bot (`/tra`, `/danhmuc`, `/hieuluc`, `/xacminh`, `/bieumau`, `/hopdong`, `/help`) and DOS Legal Watch webhook alert starter returning **Adaptive Card v1.4 JSON**, powered by **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** and **[Luat.app](https://luat.app)**.

> **Security:** Never commit real `TEAMS_OUTGOING_HMAC_SECRET`, `TEAMS_WEBHOOK_URL`, `DOS_API_KEY` (`dos_sk_...`), or `DOS_LEGAL_WEBHOOK_SECRET` values. Every endpoint is **fail-closed**, verifies signatures in constant time (`crypto.timingSafeEqual`), enforces **±5-minute replay protection** on Legal Watch webhooks, blocks SSRF on outbound Teams webhooks (`redirect: "error"` + official Microsoft Teams / Power Automate host allowlist), and caps HTTP bodies at **1 MiB**.

---

## Features & Routes

| Endpoint | Protocol | Security & Capabilities |
|---|---|---|
| `POST /teams/messages` | Microsoft Teams Outgoing Webhook | Verifies `Authorization: HMAC <base64>` in constant time (`crypto.timingSafeEqual`) using non-zero base64 `TEAMS_OUTGOING_HMAC_SECRET`, checks ±5-min replay window on `activity.timestamp`, deduplicates `activity.id`, enforces a 4s response deadline, strips `<at>...</at>` mentions & HTML wrappers, and responds with **Adaptive Card v1.4** JSON |
| `POST /webhooks/dos-law` | DOS Legal Watch Webhooks | Verifies `X-DOS-Legal-Signature` via `@dos.ai/law`'s `verifyWebhookSignature` (±5 min replay protection + `delivery_id` idempotency + in-flight coalescing), forwarding **Adaptive Card v1.4** alerts for all 5 canonical event types to a validated Teams HTTPS webhook URL (`redirect: "error"`) |
| `GET /`, `GET /healthz` | Health check | Returns `200 {"ok":true,"service":"teams-law-bot"}` |

### Supported Commands (`@BotName /command ...`)

| Command | DOS API Method | Description |
|---|---|---|
| `/help` | — | Adaptive Card v1.4 command guide, examples, and legal-info disclaimer |
| `/tra <query>` | `client.searchLaws({ query, limit: 5 })` | Hybrid Vietnamese legal search with Canonical URI, `https://luat.app` Action button, official source URL, and effectiveness status |
| `/danhmuc <q> [domain:<slug>] [loai:<doc_type>] [nam:<YYYY>]` | `client.browseCatalog(...)` (`GET /v1/law/catalog`) | Filters & searches the Vietnamese legal catalog with trimmed `q` (`1..160` chars, rejected before HTTP call if `> 160`) and optional inline filters (`domain:`, `loai:`, `nam:`); surfaces a prominent Vietnamese Adaptive Card v1.4 degraded warning callout (`Cache-Control: no-store`) when `degraded === true` and preserves VBHN non-operative separation |
| `/hieuluc <doc_uri_or_number> [YYYY-MM-DD]` | `checkEffectiveness` (or `verifyCitation` → `checkEffectiveness`) | Deterministic point-in-time legal effectiveness check for `vn/...` Canonical URIs or raw citations (`123/2020/NĐ-CP`) |
| `/xacminh <citation>` | `client.verifyCitation(...)` | Anti-hallucination citation verifier (`supported`, `partially_supported`, `contradicted`, `expired`, `not_found`); supports `citation \| claim` syntax |
| `/bieumau <query\|id>` | `listTemplates` / `getTemplate` (`GET /v1/law/templates`) | Searches official Vietnamese legal forms (`proc:...`, `app:...`, `curated:...`) or renders Adaptive Card v1.4 detail; strictly sanitizes external `download_url`/`source_url` to HTTPS `*.gov.vn`, `vbpl.vn`, or `quochoi.vn` (default port, no userinfo/control chars) |
| `/hopdong <query\|curated:<slug>>` | `listTemplates({ source_type: "curated_contract" })` / `getTemplate` | Searches or inspects curated Vietnamese contract templates, showing placeholders, compliance notes, and an `Action.OpenUrl` `.docx` download button only when `docx_download_path` matches `/v1/law/templates/curated:<slug>/docx` pinned to the configured API origin |

---

## 5-Minute Quickstart

### 1. Prerequisites

1. **Node.js 22.7+** (`node:http`, `node:crypto`, `fetch`, `node --test`, `--experimental-strip-types`).
2. A **DOS API key (`dos_sk_...`)** from **[https://app.dos.ai](https://app.dos.ai)** (see **[https://luat.app/api-mcp](https://luat.app/api-mcp)**) and a **DOS Legal Watch secret** (`DOS_LEGAL_WEBHOOK_SECRET`, ≥ 16 chars).
3. In **Microsoft Teams**:
   - **Outgoing Webhook** (Manage team → Apps → Create an outgoing webhook): set Callback URL to `https://your-domain.example.com/teams/messages`, copy the base64 security token → `TEAMS_OUTGOING_HMAC_SECRET`.
   - **Workflows / Incoming Webhook** (optional, for Legal Watch push alerts): create a "Post to a channel when a webhook request is received" workflow (`*.logic.azure.com/workflows/...` or `*.api.powerplatform.com/powerautomate/...` or `*.webhook.office.com/webhookb2/...`) → `TEAMS_WEBHOOK_URL`.

### 2. Configure Environment

```bash
cd examples/teams-law-bot
cp .env.example .env
```

Set your environment variables (never commit `.env`):

```bash
export DOS_API_KEY="dos_sk_replace_me"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
export DOS_LEGAL_WEBHOOK_SECRET="whsec_replace_with_at_least_16_chars"
export TEAMS_OUTGOING_HMAC_SECRET="$(openssl rand -base64 32)"
export TEAMS_WEBHOOK_URL="https://contoso.webhook.office.com/webhookb2/00000000-0000-0000-0000-000000000001@00000000-0000-0000-0000-000000000002/IncomingWebhook/00000000000000000000000000000000/00000000-0000-0000-0000-000000000003"
```

### 3. Build SDK (Monorepo) & Start

Inside `DOS/Luat`, build `@dos.ai/law` first and start directly with Node 22+:

```bash
pnpm --dir ../../sdks/typescript install --frozen-lockfile
pnpm --dir ../../sdks/typescript run build
npm run start:ts
```

Or standalone:

```bash
npm install
npm run build
npm start
```

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `DOS_API_KEY` | Yes | — | Unified DOS API key (`dos_sk_...`) |
| `DOS_LAW_BASE_URL` | No | `https://api.dos.ai/v1/law` | DOS Legal Core REST v1 base URL |
| `DOS_LEGAL_WEBHOOK_SECRET` | Yes | — | HMAC-SHA256 Legal Watch secret (≥ 16 characters) |
| `TEAMS_OUTGOING_HMAC_SECRET` | Yes | — | Microsoft Teams Outgoing Webhook base64 HMAC secret (≥ 16 decoded bytes) |
| `TEAMS_WEBHOOK_URL` | No | — | Validated Teams Workflows / Incoming Webhook HTTPS URL for Legal Watch alerts |
| `PORT` | No | `8080` | HTTP server port |
| `HOST` | No | `0.0.0.0` | HTTP server bind host |
| `TEAMS_WEBHOOK_PATH` | No | `/teams/messages` | Microsoft Teams Outgoing Webhook route |
| `DOS_LEGAL_WEBHOOK_PATH` | No | `/webhooks/dos-law` | DOS Legal Watch webhook route |

---

## Offline Verification & Tests

Run the offline unit test suite (`node --test`, zero external network calls):

```bash
npm test
```

And run strict TypeScript typecheck & compiled-output tests inside `DOS/Luat`:

```bash
../../sdks/typescript/node_modules/.bin/tsc --noEmit -p tsconfig.json
../../sdks/typescript/node_modules/.bin/tsc -p tsconfig.json && node --test dist/tests/*.test.js
```
