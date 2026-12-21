# Next.js App Router Full-Stack Web Starter (`@dos.ai/law`)

Zero-dependency Web-Standard full-stack starter and drop-in **Next.js App Router** integration for the **DOS Legal Core API** (`https://api.dos.ai/v1/law`) using the official `@dos.ai/law` TypeScript SDK.

> Vietnamese documentation: [README.vi.md](./README.vi.md)

## Features

- **Server-only API key isolation**: `DOS_API_KEY` stays strictly on the server (never exposed to browser bundles or `NEXT_PUBLIC_*`).
- **6 Web-Standard API routes** in `src/handlers.ts` (compatible with both Next.js App Router `Route Handlers` and the zero-dependency local preview server):
  1. `GET /api/law/search?q=&domain=&as_of=` — Vietnamese legal search returning `EvidencePack` citations with VBHN editorial flags.
  2. `GET /api/law/catalog?q=&domain=&limit=&offset=` — Catalog browsing with pre-HTTP `q.trim().length <= 160` validation (`400` before upstream calls) and `degraded: true` detection (`Cache-Control: no-store` + warning banner).
  3. `GET /api/law/effectiveness?uri=&as_of=` — Canonical ELI/AKN URI validation and point-in-time effectiveness check with **VBHN** (`isConsolidatedLegalDocRef`) editorial consolidation badge.
  4. `GET /api/law/templates?q=&category=&docx=` & `GET /api/law/templates/:id` (& `/docx`) — Legal template discovery, detail view, and `.docx` export proxy.
  5. `POST /api/law/risk` — Vietnamese business risk (`checkBusinessRisk`) and invoice vendor risk (`checkInvoiceVendorRisk`) with clean `401` / `402` / `503` handling and secret redaction.
  6. `POST /api/law/webhooks/legal-watch` — Raw-body HMAC-SHA256 verification via `verifyWebhookSignature` (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature`), 1 MiB body limit (`413`), and bounded TTL replay cache (idempotent `200 { ok: true, duplicate: true, processed: false }`).
- **Interactive Preview UI (`GET /`)**: Strict XSS HTML-escaping, `Content-Security-Policy` (`script-src 'self'`), `X-Content-Type-Options: nosniff`, VBHN badge, and degraded-mode warning banner.
- **Security Hardening**:
  - Strict `DOS_LAW_BASE_URL` validation: allows `https://` or exact loopback `http://127.0.0.1`, `http://localhost`, `http://[::1]` only (blocks non-loopback `http://` and DNS-suffix bypasses).
  - Automatic secret redaction (`dos_sk_...`, `Authorization`, `X-API-Key`) in error responses.

## Quickstart (Zero-Dependency Local Preview)

Requires **Node.js >= 22.7.0**.

```bash
cp .env.example .env
# Edit .env with your DOS_API_KEY and DOS_LAW_WEBHOOK_SECRET
export $(grep -v '^#' .env | xargs)
npm run start:preview
```

Open `http://127.0.0.1:3000` in your browser.

## Drop-In Next.js App Router Integration

Install `@dos.ai/law` in your Next.js 15+ App Router project, copy the core modules from `src/` into `lib/dos-law/`, and copy the adapter templates from `adapters/`:

1. `src/` -> `lib/dos-law/` (with the standard `@/*` Next.js `tsconfig.json` path alias).
2. `adapters/app/api/law/[...path]/route.ts.example` -> `app/api/law/[...path]/route.ts`
   - Uses `export const runtime = "nodejs";` and forwards Web Standard `Request` directly to `handleLawRequest` so raw webhook bytes remain intact for HMAC verification.
3. `adapters/app/page.tsx.example` -> `app/page.tsx`
   - React Server Component loading initial catalog data server-side with VBHN and degraded-mode indicators.
4. `adapters/next.config.ts.example` -> `next.config.ts`
   - Configures `serverExternalPackages: ["@dos.ai/law"]` and baseline security headers.

## Environment Variables

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `DOS_API_KEY` | Yes (for API routes) | — | Server-side key from `https://app.dos.ai` (`dos_sk_...`). Never expose as `NEXT_PUBLIC_*`. |
| `DOS_LAW_BASE_URL` | No | `https://api.dos.ai/v1/law` | Must be `https://` or loopback `http://` (`127.0.0.1`, `localhost`, `[::1]`). |
| `DOS_LAW_WEBHOOK_SECRET` | Yes (for webhooks) | — | HMAC-SHA256 signing secret (`>= 16` chars). |
| `PORT` | No | `3000` | Port for `npm run start:preview`. |

## Testing & Typechecking

From the repository root (after building `sdks/typescript`):

```bash
pnpm --dir sdks/typescript exec tsc --noEmit -p ../../examples/nextjs-app/tsconfig.json
node --experimental-strip-types --test examples/nextjs-app/tests/*.test.ts
```
