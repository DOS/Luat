# Zalo OA Vietnamese Legal Assistant & Legal Watch Bot (`@dos.ai/law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency (beyond `@dos.ai/law` and Node 22+ built-ins `node:http`, `node:crypto`, and `fetch`) Zalo Official Account (OA) bot and Legal Watch webhook alert starter powered by **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** and **[Luat.app](https://luat.app)**.

> **Security:** Never commit real `ZALO_OA_SECRET`, `ZALO_OA_ACCESS_TOKEN`, `DOS_API_KEY` (`dos_sk_...`), or `DOS_LEGAL_WEBHOOK_SECRET` values. Both webhook endpoints are **fail-closed**, verify signatures in constant time (`crypto.timingSafeEqual`), and cap request bodies at **1 MiB**.

---

## Features & Supported Commands

### 1. Zalo OA Bot Commands (`POST /webhooks/zalo`)

Verified via Zalo OA `X-ZEvent-Signature` (`mac=sha256(appId + rawBody + timestamp + oaSecret)`), with ±5-minute (`300s`) timestamp replay protection and idempotent `msg_id` deduplication:

| Command | DOS API Method | Description |
|---|---|---|
| `/help` (or `/start`) | — | Bilingual command reference, quick examples, and legal-info disclaimer |
| `/tra <query>` | `client.searchLaws({ query, limit: 5 })` | Hybrid Vietnamese legal search with Canonical URI, `https://luat.app` link, official source URL, and effectiveness status |
| `/danhmuc <q> [domain:<slug>] [loai:<doc_type>] [nam:<YYYY>]` | `client.browseCatalog({ q, domain, doc_type, year, limit: 5 })` | Searches & filters the legal catalog (`GET /v1/law/catalog`); trims `q` and rejects `> 160` chars before any HTTP call, separates non-operative VBHN texts, sanitizes official `*.gov.vn` / `chinhphu.vn` / `vbpl.vn` / `quochoi.vn` URLs, and prepends a prominent Vietnamese degraded warning banner (`Cache-Control: no-store`) when `degraded === true` |
| `/hieuluc <doc_uri> [date]` | `checkEffectiveness` (or `verifyCitation` → `checkEffectiveness`) | Deterministic point-in-time effectiveness check for `vn/...` Canonical URIs or raw citations (`123/2020/NĐ-CP`), with optional `YYYY-MM-DD` date |
| `/xacminh <citation>` | `client.verifyCitation(...)` | Anti-hallucination citation verifier with verdict badge (`supported`, `partially_supported`, `contradicted`, `expired`, `not_found`); supports `citation \| claim` syntax |
| `/anle <keyword \| slug>` | `searchCaseLawPrecedents` / `getCaseLawPrecedent` | Supreme Court Precedents (Án lệ TANDTC) search or slug detail (auto-detected via `isValidCaseLawSlug`), showing precedent number, `active` vs `superseded`/`revoked` status, verified `https://anle.toaan.gov.vn/` URL, and statutory hierarchy disclaimer |
| `/mst <tax_code>` | `client.checkBusinessRisk(...)` | Validates Vietnamese MST (`10`, `10-3`, or `12`-digit CCCD) and screens business/tax risk; **fails closed (`HOLD`)** on invalid MST, `HIGH`/`CRITICAL` risk, degraded/unverified status, or API error |
| `/hoadon <mst> <YYYY-MM-DD> [type] [amount]` | `client.checkInvoiceVendorRisk(...)` | Point-in-time invoice vendor risk screening (`vat_einvoice`, `sales_einvoice`, `pos_cash_register`); preserves `issued_before_notice` as `ĐẠT (PASS)` and outputs clear `CHẶN THANH TOÁN (HOLD)` vs `ĐẠT (PASS)` decisions |
| `/bieumau <query \| proc:... \| app:...>` | `listTemplates` / `getTemplate` | Searches official legal templates (`GET /v1/law/templates?q=...`) or fetches detail (`GET /v1/law/templates/{id}`) with form code, effectiveness status, issuing body/legal basis, and strictly validated HTTPS `*.gov.vn` / `vbpl.vn` / `quochoi.vn` download URLs |
| `/hopdong <query \| curated:slug>` | `listTemplates(source_type=curated_contract)` / `getTemplate` | Searches curated contract templates or fetches `curated:<slug>` detail with category/language, placeholders, compliance notes, and strictly validated `.docx` download URLs (`^/v1/law/templates/curated:<slug>/docx$` pinned to the API base origin) |

### 2. DOS Legal Watch Webhook Receiver (`POST /webhooks/dos-law`)

- Uses `@dos.ai/law`'s `verifyWebhookSignature` with **±5-minute (`300s`) replay protection** (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Signature`).
- Enforces **idempotent `delivery_id` deduplication** (`X-DOS-Legal-Delivery-Id`), returning `200 duplicate` on retries and only marking deliveries complete after fan-out succeeds.
- Formats all 5 Legal Watch event types (`legal.document.published`, `legal.document.amended`, `legal.document.repealed`, `legal.wiki.stale`, `legal.obligation.impacted`) in Vietnamese and fans them out to `ZALO_ALERT_USER_IDS` within Zalo OA's 2,000-character limit.

---

## 5-Minute Quickstart

### 1. Prerequisites

1. **Node.js 22.7+** (`node:http`, `node:crypto`, `fetch`, `node --test`, `--experimental-strip-types`).
2. A **Zalo Official Account** app (`ZALO_APP_ID`, `ZALO_OA_SECRET`, `ZALO_OA_ACCESS_TOKEN`).
3. A **DOS API key (`dos_sk_...`)** from **[https://app.dos.ai](https://app.dos.ai)** (see **[https://luat.app/api-mcp](https://luat.app/api-mcp)**).
4. A **DOS Legal Watch signing secret** (`DOS_LEGAL_WEBHOOK_SECRET`, ≥ 16 chars) from `subscribeChanges`.

### 2. Configure Environment

```bash
cd examples/zalo-oa-law-bot
cp .env.example .env
```

Export or load your `.env` values:

```bash
export ZALO_APP_ID="1234567890123456789"
export ZALO_OA_SECRET="replace-with-your-zalo-oa-secret"
export ZALO_OA_ACCESS_TOKEN="replace-with-your-zalo-oa-access-token"
export ZALO_ALERT_USER_IDS="zalo_user_id_1,zalo_user_id_2"
export DOS_API_KEY="dos_sk_replace_me"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
export DOS_LEGAL_WEBHOOK_SECRET="whsec_replace_with_at_least_16_chars"
```

### 3. Build SDK (Monorepo) & Start

Inside `DOS/Luat`, build `@dos.ai/law` first and start directly with Node 22+:

```bash
pnpm --dir ../../sdks/typescript install --frozen-lockfile
pnpm --dir ../../sdks/typescript run build
npm run start:ts
```

Or when running standalone:

```bash
npm install
npm run build
npm start
```

Configure your HTTPS endpoints:
- **Zalo OA Developer Portal → Webhook URL:** `https://your-domain.example.com/webhooks/zalo` (subscribe to `user_send_text` and `follow`).
- **DOS Legal Watch (`subscribeChanges`):** `https://your-domain.example.com/webhooks/dos-law`.
- **Health Check:** `GET /healthz` → `200 {"ok":true,"service":"zalo-oa-law-bot"}`.

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `ZALO_APP_ID` | Yes | — | Zalo App ID used in `X-ZEvent-Signature` verification |
| `ZALO_OA_SECRET` | Yes | — | Zalo OA secret key used in `X-ZEvent-Signature` verification |
| `ZALO_OA_ACCESS_TOKEN` | Yes | — | Zalo OA v3 access token (`access_token` header) |
| `ZALO_ALERT_USER_IDS` | No | `""` | Comma-separated Zalo OA `user_id`s receiving Legal Watch alerts |
| `DOS_API_KEY` | Yes | — | Unified DOS API key (`dos_sk_...`) |
| `DOS_LAW_BASE_URL` | No | `https://api.dos.ai/v1/law` | DOS Legal Core REST v1 base URL |
| `DOS_LEGAL_WEBHOOK_SECRET` | Yes | — | HMAC-SHA256 Legal Watch secret (minimum 16 characters) |
| `PORT` | No | `8080` | HTTP server port |
| `HOST` | No | `0.0.0.0` | HTTP server bind host |
| `ZALO_WEBHOOK_PATH` | No | `/webhooks/zalo` | Zalo OA webhook route |
| `DOS_LEGAL_WEBHOOK_PATH` | No | `/webhooks/dos-law` | DOS Legal Watch webhook route |
| `ZALO_API_BASE_URL` | No | `https://openapi.zalo.app` | Optional Zalo OpenAPI base URL override |

---

## Offline Verification & Tests

Run the offline unit test suite (`node --test`, zero external network calls):

```bash
npm test
```

And run strict TypeScript 7 typecheck & compiled-output tests inside `DOS/Luat`:

```bash
../../sdks/typescript/node_modules/.bin/tsc --noEmit -p tsconfig.json
../../sdks/typescript/node_modules/.bin/tsc -p tsconfig.json && node --test dist/tests/*.test.js
```
