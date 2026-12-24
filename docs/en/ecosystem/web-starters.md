# Full-Stack Web App Starters (5 Frameworks)

Build production-ready Vietnamese legal search portals, point-in-time effectiveness dashboards, official `.gov.vn` / `.docx` template explorers, fail-closed MST/e-invoice vendor risk checkers, and `HMAC-SHA256` Legal Watch webhook receivers across the 5 most popular full-stack web frameworks.

Every starter in [`examples/` on GitHub](https://github.com/DOS/Luat/tree/main/examples) is **zero third-party runtime dependencies**, `Apache-2.0` licensed, ships with an offline-runnable preview server + unit test suite, and includes drop-in framework `adapters/*.example` files.

---

## 1. Framework Matrix (`v0.43.0`)

| Framework | Starter Location | Official SDK | Drop-In Adapter Templates | Offline Verification |
|---|---|---|---|---|
| **Next.js App Router** | [`examples/nextjs-app`](https://github.com/DOS/Luat/tree/main/examples/nextjs-app) | `@dos.ai/law` (`^0.43.0`) | `adapters/app/api/law/[...path]/route.ts.example`, `adapters/app/page.tsx.example`, `adapters/next.config.ts.example` | `npm --prefix examples/nextjs-app test` |
| **Nuxt 3 / 4 (Nitro)** | [`examples/nuxt-app`](https://github.com/DOS/Luat/tree/main/examples/nuxt-app) | `@dos.ai/law` (`^0.43.0`) | `adapters/server/api/law/[...path].ts.example`, `adapters/pages/index.vue.example`, `adapters/nuxt.config.ts.example` | `npm --prefix examples/nuxt-app test` |
| **SvelteKit 2** | [`examples/sveltekit-app`](https://github.com/DOS/Luat/tree/main/examples/sveltekit-app) | `@dos.ai/law` (`^0.43.0`) | `adapters/src/routes/api/law/[...path]/+server.ts.example`, `adapters/src/routes/+page.server.ts.example`, `adapters/src/routes/+page.svelte.example`, `adapters/svelte.config.js.example` | `npm --prefix examples/sveltekit-app test` |
| **FastAPI** | [`examples/fastapi-app`](https://github.com/DOS/Luat/tree/main/examples/fastapi-app) | `dos-law` (`>=0.43.0`) | `adapters/main.py.example` | `PYTHONPATH=sdks/python/src python3 -B -W error -m unittest discover -s examples/fastapi-app -v` |
| **Django 5** | [`examples/django-app`](https://github.com/DOS/Luat/tree/main/examples/django-app) | `dos-law` (`>=0.43.0`) | `adapters/views.py.example`, `adapters/urls.py.example`, `adapters/settings_snippet.py.example`, `adapters/templates/law/index.html.example` | `PYTHONPATH=sdks/python/src python3 -B -W error -m unittest discover -s examples/django-app -v` |

---

## 2. Canonical Server Routes (100% Parity Across All 5 Frameworks)

All 5 starters expose the exact same server-side route surface (including HS Code/FTA & Administrative Procedures TTHC) so your frontend UI never talks directly to `https://api.dos.ai/v1/law` or exposes credentials in the browser:

| Route | Method | Upstream Gateway Call | Key Guardrails |
|---|---|---|---|
| `/api/law/search` | `GET` | `POST /v1/law/search` | Server-only `DOS_API_KEY`, query validation, `EvidencePack` grounding, VBHN editorial badge |
| `/api/law/catalog` | `GET` | `GET /v1/law/catalog` | Trims `q` (`1..160` chars; rejects `>160` with HTTP `400` pre-HTTP), sets `Cache-Control: no-store` + visible warning banner whenever `degraded: true`, flags VBHN |
| `/api/law/effectiveness` | `GET` | `GET /v1/law/effectiveness` | Validates Canonical ELI/AKN URI (`vn/...`) & `as_of` date, separates **VBHN** (*Văn bản hợp nhất*) editorial consolidations from operative amending acts |
| `/api/law/templates` | `GET` | `GET /v1/law/templates` (+ `/:id` & `/:id/docx`) | Sanitizes official `.gov.vn` / `vbpl.vn` / `quochoi.vn` URLs and proxies curated `curated:<slug>` `.docx` downloads with `PK\x03\x04` magic-byte checks |
| `/api/law/risk` | `POST` | `POST /v1/law/risk/lookup` & `POST /v1/law/risk/invoice-check` | Validates Vietnamese MST (`10` or `13` digits), enforces fail-closed `HOLD` / `ALLOW_WITH_DOSSIER` (`issued_before_notice`) / `PASS` rendering |
| `/api/law/hs-codes` (+ `/:code`, `/calculate`) | `GET` / `POST` | `GET /v1/law/hs-codes`, `GET /v1/law/hs-codes/{code}`, `POST /v1/law/hs-codes/calculate` | Normalizes 2/4/6/8-digit Vietnam HS codes, validates 21 FTA regimes & CIF inputs, sets `Cache-Control: no-store`, attaches bilingual non-legal/non-tax-advice disclaimers |
| `/api/law/procedures` (+ `/:codeOrSlug`) | `GET` | `GET /v1/law/procedures`, `GET /v1/law/procedures/{codeOrSlug}` | Enforces `page_size <= 50` and `ProcedureCodeOrSlug` syntax, sanitizes `https://dichvucong.gov.vn/` URLs, surfaces legal-basis drift alerts & bilingual non-advice disclaimers |
| `/api/law/webhooks/legal-watch` | `POST` | Inbound Legal Watch Webhook | Raw-body constant-time `HMAC-SHA256` signature verification (`DOS_LEGAL_WEBHOOK_SECRET`), `1 MiB` body cap, bounded TTL replay cache keyed by `X-DOS-Legal-Delivery-Id` |

---

## 3. Built-In Security & Legal Accuracy Invariants

1. **Server-Only `DOS_API_KEY`:** `DOS_API_KEY` and `DOS_LEGAL_WEBHOOK_SECRET` are read strictly in server route handlers (`app/api/law/...`, Nitro `server/api/law/...`, SvelteKit `+server.ts`, FastAPI router, Django views) — never serialized into `NEXT_PUBLIC_*`, `NUXT_PUBLIC_*`, `PUBLIC_*`, or HTML templates.
2. **Raw-Body HMAC-SHA256 & Bounded Replay Cache:** `POST /api/law/webhooks/legal-watch` verifies the exact raw request bytes using `@dos.ai/law`'s `verifyWebhookSignature` or `dos-law`'s `verify_webhook_signature` before JSON parsing, and deduplicates deliveries in a bounded TTL `WebhookReplayCache`.
3. **Degraded Catalog Protection (`Cache-Control: no-store`):** Whenever `GET /v1/law/catalog` returns `degraded: true`, every starter automatically emits `Cache-Control: no-store` and surfaces a non-dismissible degradation notice so CDN/browser caches never pin partial search results.
4. **VBHN Editorial Consolidation Separation:** Every starter checks `isConsolidatedLegalDocRef` / `is_consolidated_legal_doc_ref` and displays an explicit **VBHN** (*Văn bản hợp nhất — editorial reference only; verify operative amending acts*) badge rather than conflating consolidated texts with operative statutory instruments.
5. **XSS-Safe UI & Strict Security Headers:** Preview portals and drop-in templates escape all untrusted strings and attach `Content-Security-Policy` and `X-Content-Type-Options: nosniff` on every HTML and API response.

---

## 4. Quick Local Preview (Zero External Dependencies)

```bash
# TypeScript starters (Next.js, Nuxt, SvelteKit) — build @dos.ai/law once first
(cd sdks/typescript && pnpm install && pnpm run build)
DOS_API_KEY="dos_sk_..." npm --prefix examples/nextjs-app run start:preview
DOS_API_KEY="dos_sk_..." npm --prefix examples/nuxt-app run start:preview
DOS_API_KEY="dos_sk_..." npm --prefix examples/sveltekit-app run start:preview

# Python starters (FastAPI, Django 5) — pure Python 3.11+ stdlib
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/fastapi-app/preview_server.py
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/django-app/preview_server.py
```

To adopt a starter inside an existing Next.js, Nuxt, SvelteKit, FastAPI, or Django 5 project, install `@dos.ai/law` (`^0.43.0`) or `dos-law` (`>=0.43.0`) and copy the framework's `adapters/*.example` files as documented in each starter's bilingual `README.md` / `README.vi.md`.

---

## Related Documentation

- [Zero-Dependency SDKs (7 Languages)](./sdks.md)
- [REST API v1 (37 Operations)](./rest-api-v1.md)
- [Authentication, Tiers & Webhooks](../authentication.md)
- [Vietnam ERPs, Chat Bots & IDE Extensions](./erp-bots-ide.md)
