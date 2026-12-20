# Slack & Lark/Feishu Vietnamese Legal Bot & Legal Watch Alerts (`@dos.ai/law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Unified, zero-dependency (beyond `@dos.ai/law` and Node 22+ built-ins `node:http`, `node:crypto`, and `fetch`) Slack and Lark/Feishu bot & Legal Watch webhook starter powered by **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** and **[Luat.app](https://luat.app)**.

> **Security:** Never commit real `SLACK_SIGNING_SECRET`, `SLACK_WEBHOOK_URL`, `SLACK_BOT_TOKEN`, `LARK_VERIFICATION_TOKEN`, `LARK_ENCRYPT_KEY`, `LARK_APP_SECRET`, `DOS_API_KEY` (`dos_sk_...`), or `DOS_LEGAL_WEBHOOK_SECRET` values. Every endpoint is **fail-closed**, performs constant-time verification (`crypto.timingSafeEqual`), enforces **±5-minute replay windows** (where timestamps apply), and caps HTTP bodies at **1 MiB**.

---

## Features & Routes

| Endpoint | Platform / Protocol | Security & Capabilities |
|---|---|---|
| `POST /slack/commands` | Slack Slash Command (`/luat`) | Verifies `X-Slack-Signature` (`v0=` HMAC-SHA256) + `X-Slack-Request-Timestamp` (±5 min) in constant time; responds within 3s via async `response_url` (default when `response_url` is present) or direct Slack Block Kit JSON (`tra`, `danhmuc`, `hieuluc`, `xacminh`, `anle`, `mst`, `hoadon`, `bieumau`, `hopdong`, `help`) |
| `POST /lark/events` | Lark / Feishu Event Subscription | Verifies `X-Lark-Signature` (`sha256(timestamp + nonce + encryptKey + rawBody)`, ±5 min replay check when `LARK_ENCRYPT_KEY` is set) and/or `Verification Token`, supports AES-256-CBC `encrypt` payloads, `url_verification` challenge, in-flight + completed `event_id` deduplication, and `im.message.receive_v1` Interactive Card replies (requires `LARK_APP_ID` + `LARK_APP_SECRET`) |
| `POST /webhooks/dos-law` | DOS Legal Watch Webhooks | Verifies `X-DOS-Legal-Signature` via `@dos.ai/law`'s `verifyWebhookSignature` (±5 min replay protection + `delivery_id` idempotency), forwarding **Slack Block Kit** and **Lark Interactive Card** alerts for all 5 canonical event types |
| `GET /`, `GET /healthz` | Health check | Returns `200 {"ok":true,"service":"slack-lark-law-bot"}` |

### Supported Commands (`/luat ...` on Slack, `/tra` or `/luat ...` on Lark)

| Subcommand | DOS API Method | Description |
|---|---|---|
| `/luat help` (or `/luat`) | — | Bilingual command reference, examples, and legal-info disclaimer |
| `/luat tra <query>` | `client.searchLaws({ query, limit: 5 })` | Hybrid Vietnamese legal search with Canonical URI, `https://luat.app` deep link, official URL, and effectiveness status |
| `/luat danhmuc <q> [domain:<slug>] [loai:<doc_type>] [nam:<YYYY>]` | `client.browseCatalog({ q, domain, doc_type, year, as_of_date, limit: 5 })` | Browse and filter the Vietnamese legal catalog (`GET /v1/law/catalog`) with fail-closed `q` validation (trimmed, 1..160 chars), optional `domain:`, `loai:`, `nam:` filters, VBHN non-operative separation notice, sanitized official URLs (`*.gov.vn`, `vbpl.vn`, `quochoi.vn`, `chinhphu.vn`), and a prominent Vietnamese degraded warning banner (`Cache-Control: no-store`) whenever `degraded === true` |
| `/luat hieuluc <doc_uri> [date]` | `checkEffectiveness` (or `verifyCitation` → `checkEffectiveness`) | Point-in-time legal effectiveness check for `vn/...` Canonical URIs or raw citations (`123/2020/NĐ-CP`), with optional `YYYY-MM-DD` date |
| `/luat xacminh <citation>` | `client.verifyCitation(...)` | Anti-hallucination citation verifier (`supported`, `partially_supported`, `contradicted`, `expired`, `not_found`); supports `citation \| claim` |
| `/luat anle <query \| slug>` | `searchCaseLawPrecedents` / `getCaseLawPrecedent` | Search Supreme Court Precedents (Án lệ TANDTC) or fetch detail by slug with `status` badge (`active`, `superseded`, `revoked`), verified `https://anle.toaan.gov.vn/` link, and statutory hierarchy guardrail |
| `/luat mst <tax_code>` | `client.checkBusinessRisk(...)` | Screen Vietnamese taxpayer / vendor risk for 10-digit, `10-3` branch, or 12-digit CCCD MST with fail-closed `HOLD` vs `PASS` badges and official GDT deep links |
| `/luat hoadon <tax_code> <YYYY-MM-DD> [invoice_type] [amount_vnd]` | `client.checkInvoiceVendorRisk(...)` | Point-in-time e-invoice vendor risk check preserving `issued_before_notice`, Gate 4 cashless threshold, explanatory dossier checklist, and fail-closed `HOLD` vs `PASS` badges |
| `/luat bieumau <query \| id>` | `client.listTemplates(...)` / `client.getTemplate(...)` | Search official Vietnamese administrative & statutory forms (`GET /v1/law/templates`) or inspect by ID (`proc:...`, `app:...`, `curated:...`), strictly sanitizing external download/source links against `*.gov.vn`, `vbpl.vn`, and `quochoi.vn` (HTTPS-only, default port, no userinfo/control chars) |
| `/luat hopdong <query \| curated:<slug>>` | `client.listTemplates({ source_type: "curated_contract", ... })` / `client.getTemplate(...)` | Search curated contract templates or inspect `curated:<slug>` with placeholders, legal bases, compliance notes, and safe `.docx` download buttons strictly validated against `^/v1/law/templates/curated:<slug>/docx$` on the pinned API origin |

---

## 5-Minute Quickstart

### 1. Prerequisites

1. **Node.js 22.7+** (`node:http`, `node:crypto`, `fetch`, `node --test`, `--experimental-strip-types`).
2. A **DOS API key (`dos_sk_...`)** from **[https://app.dos.ai](https://app.dos.ai)** (see **[https://luat.app/api-mcp](https://luat.app/api-mcp)**) and a **DOS Legal Watch secret** (`DOS_LEGAL_WEBHOOK_SECRET`, ≥ 16 chars).
3. A **Slack App** (Slash Command `/luat` pointing to `/slack/commands`, plus Incoming Webhook URL or Bot Token for Legal Watch alerts).
4. A **Lark / Feishu App** (Event Subscription pointing to `/lark/events` with `LARK_ENCRYPT_KEY` recommended for `X-Lark-Signature` + ±5-min replay protection, plus `LARK_VERIFICATION_TOKEN`; configure `LARK_APP_ID` + `LARK_APP_SECRET` for `im.message.receive_v1` chat replies and/or Custom Bot webhook URL for Legal Watch Interactive Cards).

### 2. Configure Environment

```bash
cd examples/slack-lark-law-bot
cp .env.example .env
```

Set your environment variables (never commit `.env`):

```bash
export DOS_API_KEY="dos_sk_replace_me"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
export DOS_LEGAL_WEBHOOK_SECRET="whsec_replace_with_at_least_16_chars"
export SLACK_SIGNING_SECRET="replace-with-your-slack-signing-secret"
export SLACK_WEBHOOK_URL="https://hooks.slack.com/services/T00000000/B00000000/replace_me"
export LARK_VERIFICATION_TOKEN="replace-with-your-lark-verification-token"
export LARK_BOT_WEBHOOK_URL="https://open.larksuite.com/open-apis/bot/v2/hook/replace-with-webhook-id"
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
| `SLACK_SIGNING_SECRET` | Yes | — | Slack App Signing Secret (`X-Slack-Signature` `v0=`) |
| `SLACK_USE_RESPONSE_URL` | No | `true` | Ack immediately and post Block Kit asynchronously to `response_url` when supplied |
| `SLACK_WEBHOOK_URL` | No | — | Slack Incoming Webhook URL for Legal Watch Block Kit alerts |
| `SLACK_BOT_TOKEN` | No | — | Alternative Slack Bot token (`xoxb-...`) used with `SLACK_ALERT_CHANNEL` |
| `SLACK_ALERT_CHANNEL` | No | — | Slack channel ID for `chat.postMessage` alerts |
| `LARK_VERIFICATION_TOKEN` | Conditional | — | Lark Event Verification Token (token-only mode uses token + `event_id` dedup; set `LARK_ENCRYPT_KEY` too for ±5-min timestamp/signature replay defense) |
| `LARK_ENCRYPT_KEY` | Conditional | — | Lark Encrypt Key (recommended) for `X-Lark-Signature`, ±5-min replay protection, and AES-256-CBC decryption |
| `LARK_APP_ID` | No | — | Lark App ID (required together with `LARK_APP_SECRET` to reply to `im.message.receive_v1`) |
| `LARK_APP_SECRET` | No | — | Lark App Secret paired with `LARK_APP_ID` |
| `LARK_BOT_OPEN_ID` | No | — | Optional bot `open_id` so non-command `@bot` mentions in group chats show the usage guide |
| `LARK_API_BASE_URL` | No | `https://open.larksuite.com` | Lark / Feishu OpenAPI base URL (`https://open.feishu.cn` for Feishu) |
| `LARK_BOT_WEBHOOK_URL` | No | — | Lark Custom Bot webhook URL for Legal Watch Interactive Card alerts |
| `LARK_BOT_WEBHOOK_SECRET` | No | — | Optional Lark Custom Bot signing secret (`timestamp` + `sign`) |
| `PORT` | No | `8080` | HTTP server port |
| `HOST` | No | `0.0.0.0` | HTTP server bind host |
| `SLACK_COMMANDS_PATH` | No | `/slack/commands` | Slack Slash Command route |
| `LARK_EVENTS_PATH` | No | `/lark/events` | Lark/Feishu event callback route |
| `DOS_LEGAL_WEBHOOK_PATH` | No | `/webhooks/dos-law` | DOS Legal Watch webhook route |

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
