# Telegram Vietnamese Legal Assistant Bot (`@dos.ai/law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency (beyond `@dos.ai/law` and Node 22+ built-ins `fetch` & `node:http`) Telegram bot starter powered by the unified **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** and **[Luat.app](https://luat.app)**.

> **Security:** Never hardcode real `TELEGRAM_BOT_TOKEN`, `DOS_API_KEY` (`dos_sk_...`), or `TELEGRAM_WEBHOOK_SECRET` values. Pass them exclusively through environment variables. The bot automatically redacts secrets from error messages and logs.

---

## Features & Supported Commands

| Command | API Endpoint / Method | Description |
|---|---|---|
| `/start`, `/help` | — | Bilingual introduction, command reference, and legal-info disclaimer |
| `/tra <query>` | `client.searchLaws({ query, limit: 5 })` | Hybrid Vietnamese legal search with Canonical URI, `https://luat.app` deep link, official URL, and effectiveness status |
| `/danhmuc <query> [domain:<slug>] [loai:<doc_type>] [nam:<YYYY>]` | `client.browseCatalog({ q, domain, doc_type, year, limit: 5 })` | Browses & searches the legal catalog (`GET /v1/law/catalog`) with client-side `q` validation (trimmed, 1..160 chars), inline filters, strict HTML escaping, VBHN non-operative separation notice, verified official HTTPS URLs (`*.gov.vn`, `vbpl.vn`, `quochoi.vn`, `chinhphu.vn`), and a prominent Vietnamese degraded warning banner (`Cache-Control: no-store`) when `result.degraded === true` |
| `/hieuluc <uri_or_citation>` | `checkEffectiveness` (or `verifyCitation` → `checkEffectiveness`) | Checks point-in-time legal effectiveness directly for `vn/...` Canonical URIs, or resolves raw citations (e.g. `123/2020/NĐ-CP`) first; supports optional trailing `YYYY-MM-DD` date |
| `/xacminh <citation>` | `client.verifyCitation(...)` | Anti-hallucination citation verification with clear verdict badge (`supported`, `partially_supported`, `contradicted`, `expired`, `not_found`); supports `citation \| claim` syntax |
| `/anle <query \| slug>` | `searchCaseLawPrecedents` / `getCaseLawPrecedent` | Searches Supreme People's Court Precedents (Án lệ TANDTC) by keyword or fetches detail by kebab-case slug (e.g. `an-le-so-01-2016-al`), with `active`/`superseded`/`revoked` status, verified `https://anle.toaan.gov.vn/` URL, and statutory hierarchy disclaimer |
| `/mst <tax_code>` | `client.checkBusinessRisk(...)` | Validates Vietnamese MST (`10`, `10-3`, or `12`-digit CCCD) and renders HTML-escaped `CHẶN THANH TOÁN (HOLD)` vs `ĐẠT (PASS)` vendor risk alerts with fail-closed error handling |
| `/hoadon <tax_code> <YYYY-MM-DD> [invoice_type] [amount_vnd]` | `client.checkInvoiceVendorRisk(...)` | Point-in-time invoice vendor risk check preserving `issued_before_notice`, applicable cashless payment threshold, explanatory dossier checklist, and fail-closed `CHẶN THANH TOÁN (HOLD)` vs `ĐẠT (PASS)` verdicts |
| `/bieumau <query \| id>` | `client.listTemplates(...)` / `client.getTemplate(id)` | Searches official Vietnamese legal forms (`GET /v1/law/templates`) or fetches template detail (`GET /v1/law/templates/{id}`) with strict HTML escaping and verified HTTPS `<a href>` links restricted to `*.gov.vn`, `vbpl.vn`, and `quochoi.vn` |
| `/hopdong <query \| curated:<slug>>` | `client.listTemplates({ q, source_type: "curated_contract" })` / `client.getTemplate(id)` | Searches curated `.docx` contract templates or fetches detail by `curated:<slug>` (9–128 chars), displaying placeholders, compliance notes, legal bases, and verified `.docx` download links pinned to the HTTPS API origin |

---

## 5-Minute Quickstart

### 1. Prerequisites

1. **Node.js 22+** (`fetch`, `node:http`, `node:test`).
2. A **Telegram Bot token** from [`@BotFather`](https://t.me/BotFather).
3. A **DOS API key (`dos_sk_...`)** from **[https://app.dos.ai](https://app.dos.ai)** (see **[https://luat.app/api-mcp](https://luat.app/api-mcp)**).

### 2. Configure Environment

```bash
cd examples/telegram-law-bot
cp .env.example .env
```

Edit `.env` with your credentials:

```bash
export TELEGRAM_BOT_TOKEN="123456789:replace-with-your-telegram-bot-token"
export DOS_API_KEY="dos_sk_replace_me"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
export BOT_MODE="polling"
```

### 3. Install & Run

When running standalone:

```bash
npm install
npm run build
npm start
```

Or run directly inside the `DOS/Luat` repository (after building `sdks/typescript`):

```bash
pnpm --dir ../../sdks/typescript install --frozen-lockfile
pnpm --dir ../../sdks/typescript run build
node --experimental-strip-types src/index.ts
```

---

## Deployment Modes

### Long Polling (`BOT_MODE=polling`, default)

Ideal for local development or single-process VPS containers — no public HTTPS domain required. Uses Telegram `getUpdates` with `AbortSignal` graceful shutdown on `SIGINT`/`SIGTERM`.

### HTTP Webhook (`BOT_MODE=webhook`)

Ideal for serverless or HTTPS-fronted production services:

```bash
export BOT_MODE="webhook"
export PORT="8080"
export TELEGRAM_WEBHOOK_PATH="/webhook"
export TELEGRAM_WEBHOOK_SECRET="replace-with-webhook-secret"
npm start
```

Register your HTTPS webhook with Telegram including the secret token header (`X-Telegram-Bot-Api-Secret-Token` verified in constant time, with a 1 MiB request body limit):

```bash
curl -sS -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://your-bot-domain.example.com/webhook",
    "secret_token": "'"${TELEGRAM_WEBHOOK_SECRET}"'",
    "allowed_updates": ["message"]
  }'
```

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Yes | — | Bot token issued by `@BotFather` |
| `DOS_API_KEY` | Yes | — | Unified DOS API key (`dos_sk_...`) |
| `DOS_LAW_BASE_URL` | No | `https://api.dos.ai/v1/law` | DOS Legal Core REST v1 base URL |
| `BOT_MODE` | No | `polling` | `polling` or `webhook` |
| `PORT` | No | `8080` | HTTP server port (`BOT_MODE=webhook`) |
| `HOST` | No | `0.0.0.0` | HTTP server bind host (`BOT_MODE=webhook`) |
| `TELEGRAM_WEBHOOK_PATH` | No | `/webhook` | Webhook route path (`BOT_MODE=webhook`) |
| `TELEGRAM_WEBHOOK_SECRET` | No | — | Expected `X-Telegram-Bot-Api-Secret-Token` header value |
| `TELEGRAM_POLL_TIMEOUT` | No | `30` | Long-polling timeout in seconds (`1..50`) |

---

## Offline Verification & Tests

The unit test suite runs **100% offline** using `node:test` and mocked Telegram/DOS Law clients:

```bash
# Inside DOS/Luat repo (using workspace TypeScript 7 compiler)
../../sdks/typescript/node_modules/.bin/tsc -p tsconfig.json
node --test dist/test/bot.test.js
```

Or with local `npm install`:

```bash
npm run typecheck
npm test
```
