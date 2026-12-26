# Cloudflare Workers Edge BFF & Legal Watch Webhook Starter

Zero-dependency, pure Web-Standard **Cloudflare Workers** Edge Backend-for-Frontend (BFF) and **Legal Watch** webhook gateway for the **DOS Legal Core API** (`https://api.dos.ai/v1/law`).

> Vietnamese documentation: [README.vi.md](./README.vi.md)

## Why an Edge BFF for Web & Mobile Clients?

Browser SPAs, React Native, Flutter, iOS, and Android apps should never embed `DOS_API_KEY` or `DOS_LAW_WEBHOOK_SECRET` in client bundles. Deploying this Worker on Cloudflare's edge network gives web and mobile clients a low-latency HTTPS BFF that:

- Keeps `DOS_API_KEY` and `DOS_LAW_WEBHOOK_SECRET` strictly in **Wrangler Secrets** (never in `wrangler.jsonc` or client apps).
- Uses **zero third-party runtime dependencies** and **zero `node:*` imports** in `src/` — pure Web-Standard `fetch`, `Request`, `Response`, `URL`, `ReadableStream`, `crypto.subtle`, and `crypto.randomUUID()`.
- Enables **Workers Logs** and **Workers Traces** (`observability.enabled: true` and `observability.traces.enabled: true`) with structured JSON logging and automatic secret redaction.

## Routes

| Method & Path | Description |
| --- | --- |
| `GET /health` | Worker health check, active version (`0.53.0`), and binding readiness (`kv` vs `memory` replay store). |
| `GET /api/law/search?q=&domain=&as_of=` | Vietnamese legal search returning `EvidencePack` citations annotated with **VBHN** (`isConsolidatedLegalDocRef`) editorial badges. |
| `GET /api/law/catalog?q=&domain=&limit=&offset=` | Legal catalog browser with pre-HTTP `q.trim().length <= 160` validation (`400`) and `degraded: true` detection (`Cache-Control: no-store` + warning). |
| `GET /api/law/effectiveness?uri=&as_of=` | Canonical ELI/AKN URI validation and point-in-time effectiveness check with **VBHN** consolidation badge. |
| `GET /api/law/templates?q=&category=&docx=` | Legal template discovery with `.docx` filter. |
| `GET /api/law/templates/:id` & `/docx` | Template detail and streaming `.docx` binary export (`response.body` streamed directly without buffering in Worker memory). |
| `POST /api/law/risk` | Vietnamese business risk (`/risk/lookup`) and invoice vendor risk (`/risk/invoice-check`) using server-side `env.DOS_API_KEY` with clean `401` / `402` / `503` handling. |
| `GET /api/law/hs-codes` & `GET /api/law/hs-codes/:code` | HS Code & FTA tariff lookup with pre-HTTP HS code/chapter/regime validation, `degraded` -> `Cache-Control: no-store`, and EN/VI non-professional-advice disclaimers. |
| `POST /api/law/hs-codes/calculate` | Vietnam import duty, SCT, VAT & landed-cost estimator (`Cache-Control: no-store`, 64 KiB body cap, EN/VI customs disclaimer). |
| `GET /api/law/procedures` & `GET /api/law/procedures/:codeOrSlug` | Vietnamese Administrative Procedures (TTHC) lookup with strict `https://dichvucong.gov.vn/` URL allowlist, `degraded` -> `Cache-Control: no-store`, and EN/VI disclaimers. |
| `POST /api/law/webhooks/legal-watch` | Streaming bounded 1 MiB body reader (`413` before buffering), pure Web Crypto HMAC-SHA256 verification (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature`), constant-time XOR byte comparison, and KV-compatible/TTL replay deduplication with rollback on handler failure. |

> **Disclaimer (Non-Professional Advice):** HS customs tariff / FTA estimates and TTHC procedure summaries returned by this Edge BFF are informational only and do not constitute legal advice, a binding customs ruling, or licensed customs broker advice. Always verify official tariff schedules, C/O rules of origin, and current TTHC requirements on `https://dichvucong.gov.vn/`.

## Local Development (`wrangler dev`)

1. Copy `.dev.vars.example` to `.dev.vars` (never commit `.dev.vars` or `.wrangler/`):

   ```bash
   cp .dev.vars.example .dev.vars
   ```

2. Edit `.dev.vars` with your `DOS_API_KEY` (from `https://app.dos.ai`) and a `>= 16`-character `DOS_LAW_WEBHOOK_SECRET`.
3. Start the Worker locally:

   ```bash
   npx wrangler dev
   ```

## Production Deployment & Wrangler Secrets

1. Provision secrets via Wrangler (never put secrets in `wrangler.jsonc`):

   ```bash
   npx wrangler secret put DOS_API_KEY
   npx wrangler secret put DOS_LAW_WEBHOOK_SECRET
   # Recommended: protect /api/law/* BFF routes from unauthenticated public traffic
   npx wrangler secret put BFF_CLIENT_TOKEN
   ```

   > **Security note:** Without `BFF_CLIENT_TOKEN` (sent by trusted callers as `X-BFF-Token` or `Authorization: Bearer <token>`), Cloudflare Access, or a Workers Rate Limiting policy, `/api/law/*` BFF endpoints are open and can consume your `DOS_API_KEY` quota.

2. *(Recommended for multi-isolate Legal Watch webhooks)* Create a KV namespace for best-effort cross-isolate replay deduplication, uncomment `kv_namespaces` in `wrangler.jsonc`, and regenerate binding types:

   ```bash
   npx wrangler kv namespace create LEGAL_WATCH_REPLAY_KV
   npx wrangler types
   ```

   > **Consistency note:** Cloudflare KV is eventually consistent across edge isolates (at-least-once delivery). Always make your `onWebhookEvent` handler idempotent on `deliveryId`, or use a Durable Object if you require strict cross-isolate atomic locks.

3. Deploy:

   ```bash
   npx wrangler deploy
   ```

## Observability (Workers Logs & Traces)

`wrangler.jsonc` enables both **Workers Logs** (`observability.enabled: true`, `head_sampling_rate: 1`) and **Workers Traces** (`observability.traces.enabled: true`, `head_sampling_rate: 0.1`). Every request emits structured JSON logs via `console.log(JSON.stringify(...))` / `console.error(JSON.stringify(...))` tagged with a `crypto.randomUUID()` `requestId`, and redacts `dos_sk_...`, `Authorization`, and `X-API-Key` values before logging or returning errors.

## Testing & Typechecking

Requires **Node.js >= 22.7.0**. From the repository root:

```bash
pnpm --dir sdks/typescript exec tsc --noEmit -p ../../examples/cloudflare-workers/tsconfig.json
node --experimental-strip-types --test examples/cloudflare-workers/tests/*.test.ts
```
