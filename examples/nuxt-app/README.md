# Nuxt 3/4 Nitro Full-Stack Legal API Starter (`@dos.ai/law`)

A production-grade, zero-third-party-runtime-dependency Nuxt 3/4 Nitro full-stack starter integrating [`@dos.ai/law`](../../sdks/typescript) against `https://api.dos.ai/v1/law`.

[Tiếng Việt (README.vi.md)](./README.vi.md)

## Key Security & Architecture Guarantees

- **Server-side secret isolation**: `DOS_API_KEY` and `DOS_LAW_WEBHOOK_SECRET` stay strictly in server-only Nuxt `runtimeConfig` (never under `runtimeConfig.public`, never rendered into HTML or browser JS).
- **Zero third-party runtime dependencies**: The Web-Standard `Request -> Response` core in `src/` runs directly on Node.js `>=22.7.0` with `--experimental-strip-types`, and mounts cleanly inside Nuxt 3/4 Nitro via the drop-in adapters in `adapters/`.
- **Strict upstream URL validation**: `DOS_LAW_BASE_URL` accepts `https://` URLs or strict loopback `http://` (`127.0.0.1`, `localhost`, `[::1]`) only — blocking plaintext non-loopback hosts and embedded credentials.
- **Secret redaction**: Upstream error responses and logs redact `dos_sk_...`, `Authorization`, and `X-API-Key` values before leaving the server.
- **Hardened HTTP & UI**: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, strict `Content-Security-Policy`, HTML escaping, and `Cache-Control: no-store` on degraded catalog responses, business risk lookups, and webhooks.

## Server-Side Routes

| Method & Path | Upstream SDK Method | Highlights |
| --- | --- | --- |
| `GET /api/law/search?q=&domain=&as_of=&limit=` | `searchLaws` | Returns `EvidencePack` citations annotated with VBHN editorial flags |
| `GET /api/law/catalog?q=&domain=&limit=&offset=` | `browseCatalog` | Rejects trimmed `q > 160` chars with HTTP `400` **before** any upstream HTTP call; sets `Cache-Control: no-store` + warning when `degraded: true` |
| `GET /api/law/effectiveness?uri=&as_of=` | `checkEffectiveness` | Validates canonical ELI/AKN URI pre-HTTP and returns VBHN (`vn/vbhn/...`) editorial reference badge |
| `GET /api/law/templates?q=&category=&docx=` | `listTemplates` | Filters `.docx`-capable templates and generates server-proxied `docx_export_url` |
| `GET /api/law/templates/:id` & `:id/docx` | `getTemplate`, `downloadTemplateDocx` | Fetches template details and streams `.docx` exports without exposing `DOS_API_KEY` |
| `POST /api/law/risk` | `checkBusinessRisk` / `checkInvoiceVendorRisk` | Validates Vietnamese MST (`10`, `10-3`, or `12` digits); clean `401`/`402`/`503` handling with secret redaction |
| `POST /api/law/webhooks/legal-watch` | `verifyWebhookSignature` | Raw-body HMAC-SHA256 verification (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature`), 1 MiB body limit (`413`), bounded TTL replay cache (`200 { ok: true, duplicate: true, processed: false }`) |

## Quick Start (Standalone Preview Server)

1. Copy `.env.example` to `.env` and set your credentials:

```bash
cp .env.example .env
```

2. Build the local `@dos.ai/law` TypeScript SDK (when running inside the `DOS/Luat` monorepo):

```bash
pnpm --dir ../../sdks/typescript install --frozen-lockfile
pnpm --dir ../../sdks/typescript run build
```

3. Run typecheck and the loopback integration test suite:

```bash
pnpm --dir ../../sdks/typescript exec tsc --noEmit -p ../../examples/nuxt-app/tsconfig.json
node --experimental-strip-types --test tests/*.test.ts
```

4. Start the local preview server:

```bash
DOS_API_KEY=dos_sk_replace_me \
DOS_LAW_WEBHOOK_SECRET=replace_me_with_at_least_16_chars \
npm run start:preview
```

Then open `http://127.0.0.1:3000/`.

## Integrating into a Nuxt 3 / Nuxt 4 Project

Copy the `.example` adapters into your Nuxt application:

1. `adapters/nuxt.config.ts.example` -> `nuxt.config.ts` (keep `dosApiKey` and `dosLawWebhookSecret` in root `runtimeConfig`, never `runtimeConfig.public`).
2. `adapters/server/api/law/[...path].ts.example` -> `server/api/law/[...path].ts` (uses `readRawBody(event, false)` to preserve unmodified raw bytes for HMAC-SHA256 webhook verification).
3. `adapters/pages/index.vue.example` -> `pages/index.vue` (uses `useFetch` / `$fetch` against `/api/law/*` with VBHN editorial badges and degraded catalog banners).
4. Copy `src/*.ts` into your project and install `@dos.ai/law` (`^0.36.0`).

## File Layout

```text
examples/nuxt-app/
├── package.json
├── tsconfig.json
├── .env.example
├── README.md
├── README.vi.md
├── src/
│   ├── sdk.ts              # Dynamic @dos.ai/law loader, HTTPS/loopback URL guard, secret redaction
│   ├── webhook.ts          # Raw-body HMAC-SHA256 verifier, 1 MiB cap, bounded TTL replay cache
│   ├── handlers.ts         # Web-Standard handleLawRequest() implementing all 6 routes
│   ├── ui.ts               # XSS-safe server-rendered HTML UI + VBHN badge & degraded banner
│   └── preview-server.ts   # Zero-dependency Node.js HTTP preview server
├── adapters/
│   ├── nuxt.config.ts.example
│   ├── server/api/law/[...path].ts.example
│   └── pages/index.vue.example
└── tests/
    └── app.test.ts         # Loopback mock DOS Legal API integration test suite
```
