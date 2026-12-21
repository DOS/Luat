# SvelteKit 2 + `@dos.ai/law` Full-Stack Web Starter

[Tiếng Việt](./README.vi.md)

A production-grade, **zero-third-party-runtime-dependency** SvelteKit 2 full-stack starter integrating `@dos.ai/law` against `https://api.dos.ai/v1/law`.

## Architecture

- **Web-Standard Server Core (`src/`)**: Pure Web `Request`/`Response` handlers (`handleLawRequest`) runnable directly in SvelteKit 2 `+server.ts` / `+page.server.ts` or via the zero-dependency Node 22+ preview server (`src/preview-server.ts`).
- **Server-Only Secrets**: `DOS_API_KEY` and `DOS_LAW_WEBHOOK_SECRET` are read strictly server-side (`$env/dynamic/private` in SvelteKit 2 or `process.env` in preview mode) and are never exposed to browser JS or HTML.
- **Drop-In SvelteKit 2 Adapters (`adapters/*.example`)**: Ready-to-copy SvelteKit 2 routes (`+server.ts`, `+page.server.ts`, `+page.svelte` with Svelte 5 runes, and `svelte.config.js`).

## Implemented Server-Side Routes

| Method & Path | SDK Method | Highlights |
| --- | --- | --- |
| `GET /` | `renderHomePage` | Minimal XSS-escaped HTML UI with strict CSP, `X-Content-Type-Options: nosniff`, VBHN badge, and degraded banner |
| `GET /api/law/search?q=&domain=&as_of=` | `searchLaws` | Returns `EvidencePack` citations enriched with `is_vbhn` detection |
| `GET /api/law/catalog?q=&domain=&limit=&offset=` | `browseCatalog` | Rejects trimmed `q > 160` chars with HTTP `400` **before** upstream HTTP; sets `Cache-Control: no-store` + `warning` when `degraded === true` |
| `GET /api/law/effectiveness?uri=&as_of=` | `checkEffectiveness` | Validates canonical ELI/AKN URI via `isValidCanonicalUri` and attaches VBHN editorial badge via `isConsolidatedLegalDocRef` |
| `GET /api/law/templates?q=&category=&docx=` & `GET /api/law/templates/:id` | `listTemplates`, `getTemplate`, `downloadTemplateDocx` | Supports `.docx` filtering, template detail, and binary `.docx` export (`?docx=1` or `/docx`) |
| `POST /api/law/risk` | `checkBusinessRisk`, `checkInvoiceVendorRisk` | Validates Vietnamese MST (`tax_code`), supports invoice date checks, cleanly handles `401`/`402`/`503` with secret redaction |
| `POST /api/law/webhooks/legal-watch` | `verifyWebhookSignature` | Raw-body HMAC-SHA256 verification, 1 MiB body limit (`413`), invalid/stale signature rejection (`401`), bounded TTL replay cache (`200 { ok: true, duplicate: true, processed: false }`) |

## Quickstart (Zero Third-Party Install)

Requires **Node.js >= 22.7.0**.

```bash
# 1. Copy environment template
cp examples/sveltekit-app/.env.example examples/sveltekit-app/.env
# Set DOS_API_KEY=dos_sk_replace_me with your real server-side key in .env

# 2. Run the loopback mock test suite (0 external network calls)
node --experimental-strip-types --test examples/sveltekit-app/tests/*.test.ts

# 3. Typecheck with TypeScript 7 (from workspace root after building sdks/typescript)
pnpm --dir sdks/typescript exec tsc --noEmit -p ../../examples/sveltekit-app/tsconfig.json

# 4. Run the local preview server on http://127.0.0.1:5173
DOS_API_KEY=dos_sk_replace_me node --experimental-strip-types examples/sveltekit-app/src/preview-server.ts
```

## Integrating into an Existing SvelteKit 2 App

Copy the drop-in files from `adapters/` into your SvelteKit 2 project (removing the `.example` suffix) and keep `src/` alongside your server code:

1. `adapters/src/routes/api/law/[...path]/+server.ts.example` → `src/routes/api/law/[...path]/+server.ts`
2. `adapters/src/routes/+page.server.ts.example` → `src/routes/+page.server.ts`
3. `adapters/src/routes/+page.svelte.example` → `src/routes/+page.svelte`
4. `adapters/svelte.config.js.example` → `svelte.config.js`

Configure `DOS_API_KEY`, `DOS_LAW_BASE_URL=https://api.dos.ai/v1/law`, and `DOS_LAW_WEBHOOK_SECRET` as private server environment variables.

## Security Guarantees

- **Strict Base URL Validation**: `validateLawBaseUrl` allows `https://` or exact loopback `http://127.0.0.1`, `http://localhost`, `http://[::1]` only (no embedded credentials, no non-loopback cleartext HTTP).
- **Secret Redaction**: `redactSecrets` scrubs `dos_sk_...`, `Bearer` tokens, `Authorization`, and `X-API-Key` values from error responses.
- **Webhook Integrity**: Raw body bytes are verified via `@dos.ai/law`'s timing-safe HMAC-SHA256 `verifyWebhookSignature` with bounded TTL replay protection and a 1 MiB cap.
- **XSS & Browser Hardening**: All HTML output uses `escapeHtml` and sets `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store` on sensitive/degraded responses.
- **Before Deploying**: Protect `/api/law/*` (except `/api/law/webhooks/legal-watch`, which uses HMAC-SHA256) with your application's session auth and rate limiting in SvelteKit's `src/hooks.server.ts` so your server-side `DOS_API_KEY` cannot be abused by unauthenticated callers.
