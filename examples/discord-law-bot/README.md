# Discord Vietnamese Legal Bot & Legal Watch Alerts (`@dos.ai/law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency (beyond `@dos.ai/law` and Node 22+ built-ins `node:http`, `node:crypto`, and `fetch`) Discord HTTP Interactions bot (`/luat`) and DOS Legal Watch webhook alert starter powered by **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** and **[Luat.app](https://luat.app)**.

> **Security:** Never commit real `DISCORD_PUBLIC_KEY`, `DISCORD_WEBHOOK_URL`, `DOS_API_KEY` (`dos_sk_...`), or `DOS_LEGAL_WEBHOOK_SECRET` values. Every endpoint is **fail-closed**, uses native `crypto.verify` (Ed25519) or `crypto.timingSafeEqual` (HMAC-SHA256), enforces **±5-minute replay windows**, blocks SSRF on outbound Discord webhooks (`https://discord.com/api/webhooks/...` allowlist + `redirect: "error"`), and caps HTTP bodies at **1 MiB**.

---

## Features & Routes

| Endpoint | Protocol | Security & Capabilities |
|---|---|---|
| `POST /discord/interactions` | Discord HTTP Interactions | Fail-closed Ed25519 verification (`X-Signature-Ed25519` + `X-Signature-Timestamp`, ±5 min window) using Node native `crypto.verify`; handles `PING` (`type: 1`) handshake and `/luat` slash subcommands (`tra`, `danhmuc`, `hieuluc`, `xacminh`, `bieumau`, `hopdong`, `help`), returning immediate `type: 4` for instant replies or `type: 5` deferred follow-ups by default for API-backed queries |
| `POST /webhooks/dos-law` | DOS Legal Watch Webhooks | Verifies `X-DOS-Legal-Signature` via `@dos.ai/law`'s `verifyWebhookSignature` (±5 min replay protection + `delivery_id` idempotency + in-flight coalescing), forwarding Discord Embeds for all 5 canonical event types to a validated `https://discord.com/api/webhooks/...` URL (`redirect: "error"`) |
| `GET /`, `GET /healthz` | Health check | Returns `200 {"ok":true,"service":"discord-law-bot"}` |

### Supported Slash Subcommands (`/luat ...`)

| Subcommand | DOS API Method | Description |
|---|---|---|
| `/luat help` | — | Ephemeral bilingual command guide, examples, and legal-info disclaimer |
| `/luat tra query:<text>` | `client.searchLaws({ query, limit: 5 })` | Hybrid Vietnamese legal search with Canonical URI, `https://luat.app` deep link, official URL, and effectiveness status |
| `/luat danhmuc q:<text> [domain:<slug>] [loai:<doc_type>] [nam:<YYYY>]` | `client.browseCatalog(...)` (`GET /v1/law/catalog`) | Filters & searches the Vietnamese legal catalog with trimmed `q` (`1..160` chars, rejected before HTTP call if `> 160`) and optional inline or slash filters (`domain:`, `loai:`, `nam:`); surfaces a prominent Vietnamese degraded warning callout (`Cache-Control: no-store`) when `degraded === true` and preserves VBHN non-operative separation |
| `/luat hieuluc target:<uri_or_number> [as_of_date:YYYY-MM-DD]` | `checkEffectiveness` (or `verifyCitation` → `checkEffectiveness`) | Deterministic point-in-time legal effectiveness check for `vn/...` Canonical URIs or raw citations (`123/2020/NĐ-CP`) |
| `/luat xacminh citation:<text> [claim:<text>]` | `client.verifyCitation(...)` | Anti-hallucination citation verifier (`supported`, `partially_supported`, `contradicted`, `expired`, `not_found`); also supports `citation \| claim` syntax |
| `/luat bieumau query:<query\|id>` | `listTemplates` / `getTemplate` (`GET /v1/law/templates`) | Searches official Vietnamese legal forms (`proc:...`, `app:...`, `curated:...`) or fetches template detail; strictly sanitizes external `download_url`/`source_url` to HTTPS `*.gov.vn`, `vbpl.vn`, or `quochoi.vn` (default port, no userinfo/control chars) |
| `/luat hopdong query:<query\|curated:<slug>>` | `listTemplates({ source_type: "curated_contract" })` / `getTemplate` | Searches or inspects curated Vietnamese contract templates, showing placeholders, compliance notes, and a verified `.docx` download link only when `docx_download_path` matches `/v1/law/templates/curated:<slug>/docx` pinned to the configured API origin |

---

## 5-Minute Quickstart

### 1. Prerequisites

1. **Node.js 22.7+** (`node:http`, `node:crypto`, `fetch`, `node --test`, `--experimental-strip-types`).
2. A **DOS API key (`dos_sk_...`)** from **[https://app.dos.ai](https://app.dos.ai)** (see **[https://luat.app/api-mcp](https://luat.app/api-mcp)**) and a **DOS Legal Watch secret** (`DOS_LEGAL_WEBHOOK_SECRET`, ≥ 16 chars).
3. A **Discord Application** in the [Discord Developer Portal](https://discord.com/developers/applications):
   - Copy **Public Key** (64 hex chars) → `DISCORD_PUBLIC_KEY`.
   - Set **Interactions Endpoint URL** → `https://your-domain.example.com/discord/interactions` (Discord immediately sends a signed `PING` (`type: 1`) check).
   - Register the `/luat` slash command (schema exported as `DISCORD_LUAT_COMMAND_DEFINITION` in `src/discord.ts`).
   - Optionally create a channel **Incoming Webhook** (`https://discord.com/api/webhooks/...`) → `DISCORD_WEBHOOK_URL` for Legal Watch Embed alerts.

### 2. Configure Environment

```bash
cd examples/discord-law-bot
cp .env.example .env
```

Set your environment variables (never commit `.env`):

```bash
export DOS_API_KEY="dos_sk_replace_me"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
export DOS_LEGAL_WEBHOOK_SECRET="whsec_replace_with_at_least_16_chars"
export DISCORD_PUBLIC_KEY="replace_with_64_hex_ed25519_public_key"
export DISCORD_WEBHOOK_URL="https://discord.com/api/webhooks/000000000000000000/replace_with_discord_webhook_token"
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

### 4. Register the `/luat` Slash Command (One-time Setup)

You can register `DISCORD_LUAT_COMMAND_DEFINITION` directly using Node 22+ `fetch` (replace `<APP_ID>` and pass your bot token via `DISCORD_BOT_TOKEN` env var without hardcoding secrets):

```bash
DISCORD_APP_ID="<APP_ID>" DISCORD_BOT_TOKEN="<BOT_TOKEN>" node --experimental-strip-types -e '
import { DISCORD_LUAT_COMMAND_DEFINITION } from "./src/discord.ts";
const res = await fetch(`https://discord.com/api/v10/applications/${process.env.DISCORD_APP_ID}/commands`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`,
  },
  body: JSON.stringify(DISCORD_LUAT_COMMAND_DEFINITION),
});
console.log(res.status, await res.text());
'
```

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `DOS_API_KEY` | Yes | — | Unified DOS API key (`dos_sk_...`) |
| `DOS_LAW_BASE_URL` | No | `https://api.dos.ai/v1/law` | DOS Legal Core REST v1 base URL |
| `DOS_LEGAL_WEBHOOK_SECRET` | Yes | — | HMAC-SHA256 Legal Watch secret (≥ 16 characters) |
| `DISCORD_PUBLIC_KEY` | Yes | — | Discord App Ed25519 Public Key (64 hex characters) |
| `DISCORD_WEBHOOK_URL` | No | — | Validated Discord webhook URL (`https://discord.com/api/webhooks/...`) for Legal Watch alerts |
| `DISCORD_DEFER_RESPONSE` | No | `true` | Ack API-backed commands with `type: 5` and PATCH `@original` (or post ephemeral follow-up on error) to stay within Discord's 3s deadline |
| `PORT` | No | `8080` | HTTP server port |
| `HOST` | No | `0.0.0.0` | HTTP server bind host |
| `DISCORD_INTERACTIONS_PATH` | No | `/discord/interactions` | Discord HTTP Interactions route |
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
