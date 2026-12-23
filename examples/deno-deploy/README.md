# Deno Deploy Edge BFF & Legal Watch Webhook Starter

[Tiếng Việt](./README.vi.md)

A production-grade, **zero-third-party-runtime-dependency** Deno Deploy Edge BFF & Legal Watch webhook gateway starter built strictly with **Deno 2 & Web-Standard APIs** (`Deno.serve`, `Request`, `Response`, `fetch`, `crypto.subtle`, `crypto.randomUUID()`, `ReadableStream`) — **zero `node:*` imports** and **no lockfile required**.

## Architecture

- **Pure Web-Standard Core (`src/`)**:
  - `src/handler.ts`: Edge BFF router (`handleLawRequest`) with strict HTTPS/loopback `DOS_LAW_BASE_URL` validation, secret redaction, VBHN (`isConsolidatedLegalDocRef`) detection, canonical ELI/AKN URI validation, and structured JSON logging with `crypto.randomUUID()` request correlation (`X-Request-Id`).
  - `src/webhook.ts`: Pure Web Crypto (`crypto.subtle`) HMAC-SHA256 verification with constant-time XOR byte comparison, `X-DOS-Legal-Timestamp` skew enforcement (±300s), streaming 1 MiB body limit (`413` before buffering), and Deno KV-compatible `ReplayStore` (`createDenoKvReplayStore` + bounded TTL `InMemoryReplayStore` fallback with rollback on handler failure).
  - `src/ui.ts`: Minimal XSS-escaped HTML workspace (`GET /`) with strict `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, VBHN editorial badge, and degraded mode banner.
  - `src/main.ts`: Deno Deploy & local `Deno.serve` entrypoint (guarded by `import.meta.main`).
- **Server-Only Secrets**: `DOS_API_KEY` and `DOS_LAW_WEBHOOK_SECRET` stay strictly on the edge server and are never sent to browser clients.

## Implemented Routes

| Method & Path | Highlights |
| --- | --- |
| `GET /` | XSS-escaped HTML console with strict CSP, `X-Content-Type-Options: nosniff`, VBHN badge, and degraded warning banner |
| `GET /health` | Liveness probe returning runtime/version and boolean configuration status (never exposes secrets) |
| `GET /api/law/search?q=&domain=&as_of=` | Proxies `POST /v1/law/search` and enriches citations with `is_vbhn` detection |
| `GET /api/law/catalog?q=&domain=&limit=&offset=` | Rejects trimmed `q > 160` chars with HTTP `400` **before** upstream HTTP; sets `Cache-Control: no-store` + `warning` when `degraded === true` |
| `GET /api/law/effectiveness?uri=&as_of=` | Validates canonical ELI/AKN URI and attaches VBHN `editorial_badge` via `isConsolidatedLegalDocRef` |
| `GET /api/law/templates?q=&category=&docx=` & `GET /api/law/templates/:id` | Lists templates with `.docx` filter, returns template details, and streams binary `.docx` exports (`?docx=1` or `/docx`) |
| `POST /api/law/risk` | Validates Vietnamese MST (`tax_code`), supports business risk & invoice vendor risk, maps `401`/`402`/`503` cleanly with secret redaction |
| `GET /api/law/hs-codes` & `GET /api/law/hs-codes/:code` | HS Code & FTA tariff lookup with pre-HTTP validation, `Cache-Control: no-store` on `degraded === true`, and EN/VI non-professional-advice disclaimers |
| `POST /api/law/hs-codes/calculate` | Vietnam import duty, SCT, VAT & landed-cost estimator (`Cache-Control: no-store`, 64 KiB body cap, EN/VI customs disclaimer) |
| `GET /api/law/procedures` & `GET /api/law/procedures/:codeOrSlug` | Administrative Procedures (TTHC) lookup with strict `https://dichvucong.gov.vn/` URL allowlist, `Cache-Control: no-store` on `degraded === true`, and EN/VI disclaimers |
| `POST /api/law/webhooks/legal-watch` | Streaming 1 MiB cap (`413`), pure Web Crypto HMAC-SHA256 (`401` on invalid/stale), idempotent replay cache (`200 { ok: true, duplicate: true, processed: false }`) with rollback on handler failure |

> **Disclaimer (Non-Professional Advice):** HS customs tariff / FTA estimates and TTHC procedure summaries returned by this Edge BFF are informational only and do not constitute legal advice, a binding customs ruling, or licensed customs broker advice. Always verify official tariff schedules, C/O rules of origin, and current TTHC requirements on `https://dichvucong.gov.vn/`.

## Quickstart (Zero Third-Party Install)

Requires **Deno >= 2.0**.

```bash
# 1. Copy environment template
cp examples/deno-deploy/.env.example examples/deno-deploy/.env
# Replace dos_sk_replace_me and replace_me with your own server-side credentials

# 2. Typecheck (strict TypeScript, zero lockfile)
deno check --config examples/deno-deploy/deno.json \
  examples/deno-deploy/src/main.ts \
  examples/deno-deploy/tests/app_test.ts

# 3. Run the native Deno loopback mock test suite (0 external network calls)
deno test --config examples/deno-deploy/deno.json \
  --allow-net=127.0.0.1 --no-prompt \
  examples/deno-deploy/tests/app_test.ts

# 4. Run locally on http://127.0.0.1:8000
cd examples/deno-deploy
DOS_API_KEY=dos_sk_replace_me DOS_LAW_WEBHOOK_SECRET=replace_me deno task dev
```

## Deploying to Deno Deploy (with Optional Deno KV Replay Store)

1. Point your Deno Deploy project entrypoint to `examples/deno-deploy/src/main.ts`.
2. Set environment variables in Deno Deploy:
   - `DOS_API_KEY` (your server-side DOS Legal AI API key)
   - `DOS_LAW_BASE_URL=https://api.dos.ai/v1/law`
   - `DOS_LAW_WEBHOOK_SECRET` (your Legal Watch webhook signing secret, >= 16 chars)
3. For multi-isolate replay protection across edge regions, plug Deno KV into `createDenoKvReplayStore(await Deno.openKv())` and pass it as `replayStore` to `createFetchHandler`.

## Security Guarantees

- **Strict Base URL Validation**: `validateLawBaseUrl` permits `https://` or exact loopback `http://127.0.0.1`, `http://localhost`, `http://[::1]` only (no embedded credentials, no query/hash, no non-loopback cleartext HTTP).
- **Secret Redaction**: `redactSecrets` scrubs `dos_sk_...`, `Bearer`/`Basic` tokens, `Authorization`, and `X-API-Key` values from error responses.
- **Webhook Integrity**: Raw body bytes are bounded at 1 MiB before buffering, verified via pure Web Crypto HMAC-SHA256 with constant-time XOR comparison and ±300s timestamp skew check.
- **Before Deploying**: Protect `/api/law/*` (except `/api/law/webhooks/legal-watch`, which is HMAC-authenticated) with your application's session authentication and rate limiting so your server-side `DOS_API_KEY` cannot be abused by unauthenticated callers.
