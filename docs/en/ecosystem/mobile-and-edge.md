# Mobile & Edge Runtime Starters (4 Platforms)

Ship Vietnamese legal search, point-in-time effectiveness checks, Supreme People's Court Precedents (*Án lệ TANDTC*), official `.gov.vn` / `.docx` template explorers, fail-closed MST/e-invoice vendor risk gates, and pure Web Crypto `HMAC-SHA256` Legal Watch webhook receivers across **React Native / Expo**, **Flutter / Dart 3**, **Cloudflare Workers**, and **Deno Deploy**.

Every starter in [`examples/` on GitHub](https://github.com/DOS/Luat/tree/main/examples) is **zero third-party runtime dependencies**, `Apache-2.0` licensed, ships with an offline-runnable test suite, and enforces strict security and Vietnamese legal accuracy invariants.

---

## 1. Platform Matrix (`v0.53.0`)

| Platform | Starter Location | Runtime / Manifest | Key Capabilities | Offline Verification |
|---|---|---|---|---|
| **React Native / Expo** | [`examples/react-native-expo`](https://github.com/DOS/Luat/tree/main/examples/react-native-expo) | `@dos.ai/law` (`^0.53.0`), TypeScript | Mobile BFF / Free-tier client, HS/FTA & TTHC lookup, `dos_sk_` rejection guard, `anle.toaan.gov.vn` & `dichvucong.gov.vn` allowlists, VBHN badge, bounded LRU+TTL cache bypassing `degraded` / `no-store`, drop-in `adapters/*.example` | `npm --prefix examples/react-native-expo test` |
| **Flutter / Dart 3** | [`examples/flutter-dart`](https://github.com/DOS/Luat/tree/main/examples/flutter-dart) | Pure Dart `>=3.3.0 <4.0.0` stdlib (`pubspec.yaml` `0.53.0`, zero external deps) | Mobile BFF / Free-tier client, HS/FTA & TTHC lookup, `dos_sk_` rejection guard, `anle.toaan.gov.vn` & `dichvucong.gov.vn` allowlists, VBHN check, bounded LRU+TTL cache bypassing `degraded` / `no-store`, drop-in `adapters/lib/**.example` | `dart analyze examples/flutter-dart && dart run examples/flutter-dart/test/law_mobile_client_test.dart` |
| **Cloudflare Workers** | [`examples/cloudflare-workers`](https://github.com/DOS/Luat/tree/main/examples/cloudflare-workers) | Pure Web Standards (`package.json` `0.53.0`, empty `dependencies`, zero `node:*` imports) | Canonical `/api/law/*` edge BFF routes (incl. HS/FTA & TTHC) + `/health`, pure Web Crypto `crypto.subtle` HMAC-SHA256 webhook verifier, KV-compatible replay cache, `wrangler.jsonc` Logs + Traces observability | `npm --prefix examples/cloudflare-workers test` |
| **Deno Deploy** | [`examples/deno-deploy`](https://github.com/DOS/Luat/tree/main/examples/deno-deploy) | Pure Web Standards (`deno.json` `0.53.0`, `"lock": false`, zero `node:*` imports) | Canonical `/api/law/*` edge BFF routes (incl. HS/FTA & TTHC) + `/health`, pure Web Crypto `crypto.subtle` HMAC-SHA256 webhook verifier, Deno KV-compatible replay cache, XSS-safe preview UI | `deno check --config examples/deno-deploy/deno.json examples/deno-deploy/src/main.ts examples/deno-deploy/tests/app_test.ts && deno test --config examples/deno-deploy/deno.json --allow-net=127.0.0.1 --no-prompt examples/deno-deploy/tests/app_test.ts` |
| **Zalo Mini App (Vietnam E-Commerce Seller Compliance)** | [`examples/zalo-miniapp-compliance`](https://github.com/DOS/Luat/tree/main/examples/zalo-miniapp-compliance) | Zalo Mini App (`app-config.json` + pure DOM `public/`, zero `innerHTML`) + Node.js 20+ ESM BFF (`package.json` `0.53.0`) | 21-regime HS/FTA import tariffs, DVCQG TTHC sub-license & `#545` drift alerts (`1.001193`, `1.004602`, `2.002043`), Supplier MST & Law `48/2024/QH15` `5,000,000 VND` cashless e-invoice risk gate, pre-HTTP `dos_sk_` rejection, HTTP `405`/`413` & `redirect: "manual"` SSRF guards | `node --test examples/zalo-miniapp-compliance/test/*.test.mjs tests/zalo-miniapp-compliance.test.mjs` |

---

## 2. Mobile BFF Security Rule (React Native / Expo & Flutter / Dart 3)

> **CRITICAL — NEVER ship `dos_sk_...` commercial API keys in mobile binaries!**
> Compiled APK/IPA bundles, `EXPO_PUBLIC_*` variables, `app.json`, and Flutter `--dart-define` flags can be extracted from user devices. Always keep `DOS_API_KEY` on a server-side **Backend-for-Frontend (BFF)** — such as the Cloudflare Workers, Deno Deploy, or Full-Stack Web starters — and authenticate mobile users with short-lived BFF session tokens (or call unauthenticated Free-tier public routes).

Both mobile starters enforce this rule at runtime **before any HTTP request leaves the device**:

1. **Pre-HTTP `dos_sk_` Rejection Guard:** Both `MobileDosLawClient` (React Native / Expo) and `DosLawMobileClient` (Flutter / Dart 3) actively reject any `dos_sk_...` key passed in constructor config, `defaultHeaders`, `baseUrl`, or returned dynamically by `getSessionToken()` / `sessionTokenProvider`, throwing `MobileSecurityError` / `MobileSecurityException` immediately.
2. **Official Case Law Portal Allowlist (`https://anle.toaan.gov.vn/`):** Precedent links are validated strictly against `https://anle.toaan.gov.vn/` (blocking lookalike domains like `anle.toaan.gov.vn.evil.com` and cleartext `http://` URLs) before opening external browsers.
3. **VBHN Editorial Separation:** Consolidated texts (*Văn bản hợp nhất — VBHN*) are explicitly flagged and surfaced as editorial reference badges rather than conflated with operative amending acts.
4. **Degraded & `no-store` Cache Bypass:** Bounded LRU + TTL mobile caches **never** store responses marked `degraded: true` or carrying `Cache-Control: no-store`, while surfacing a clear degradation banner to mobile users.
5. **Drop-In UI & Hook Adapters:** Copy `adapters/*.example` directly into your Expo (`useDosLawSearch.ts`, `LegalSearchScreen.tsx`, `app.json`) or Flutter (`main.dart`, `legal_search_page.dart`) workspace.

---

## 3. Edge Runtime BFF & Webhook Architecture (Cloudflare Workers & Deno Deploy)

Both edge starters run directly on standard Fetch + Web Crypto APIs (**zero `node:*` imports** in `src/`, **zero third-party runtime dependencies**) and expose 100% route parity across all canonical `/api/law/*` routes (including HS/FTA & TTHC) + `/health`:

| Route | Method | Behavior & Security Guardrails |
|---|---|---|
| `/health` | `GET` | Lightweight edge liveness probe (`Cache-Control: no-store`) |
| `/api/law/search` | `GET` | Proxies `POST /v1/law/search` using server-side `DOS_API_KEY`, preserves `EvidencePack` grounding & VBHN flags |
| `/api/law/catalog` | `GET` | Enforces trimmed `q` (`1..160` chars; rejects `>160` with HTTP `400` pre-HTTP), sets `Cache-Control: no-store` on `degraded: true` |
| `/api/law/effectiveness` | `GET` | Validates Canonical ELI/AKN URI (`vn/...`) & `as_of` date, separates VBHN from operative amending acts |
| `/api/law/templates` | `GET` | Lists & inspects official `.gov.vn` / `vbpl.vn` / `quochoi.vn` templates and proxies curated `.docx` downloads (`PK\x03\x04` check) |
| `/api/law/risk` | `POST` | Validates Vietnamese MST (`10` or `13` digits) and enforces fail-closed `HOLD` / `ALLOW_WITH_DOSSIER` / `PASS` verdicts |
| `/api/law/hs-codes` (+ `/:code`, `/calculate`) | `GET` / `POST` | Normalizes 2/4/6/8-digit HS codes, validates 21 FTA regimes & CIF inputs, sets `Cache-Control: no-store`, attaches bilingual non-legal/non-tax-advice disclaimers |
| `/api/law/procedures` (+ `/:codeOrSlug`) | `GET` | Enforces `page_size <= 50` and `ProcedureCodeOrSlug` syntax, sanitizes `https://dichvucong.gov.vn/` URLs, surfaces legal-basis drift alerts & bilingual non-advice disclaimers |
| `/api/law/webhooks/legal-watch` | `POST` | Pure Web Crypto (`crypto.subtle`) constant-time `HMAC-SHA256` signature check on raw bytes, `1 MiB` streaming cap, bounded replay cache (`LEGAL_WATCH_REPLAY_KV` / Deno KV) |

### Cloudflare Workers Observability (`wrangler.jsonc`)

`examples/cloudflare-workers/wrangler.jsonc` ships production-ready defaults out of the box:

- Declares `"compatibility_date"` and `"vars": { "DOS_LAW_BASE_URL": "https://api.dos.ai/v1/law" }`.
- Enables both **Workers Logs** (`"observability": { "enabled": true, "head_sampling_rate": 1 }`) and **Workers Traces** (`"traces": { "enabled": true, "head_sampling_rate": 0.1 }`).
- Emits structured JSON logs tagged with `crypto.randomUUID()` `requestId`, automatically redacting `dos_sk_...`, `Authorization`, and `X-API-Key` values.
- Provisions secrets strictly via `wrangler secret put DOS_API_KEY` and `wrangler secret put DOS_LAW_WEBHOOK_SECRET` (never committed in `wrangler.jsonc`).

### Deno Deploy Zero-Config Edge BFF (`deno.json`)

- Uses `"lock": false` and zero third-party `imports` for instant cold starts and clean offline CI verification.
- Implements pure Web Crypto `crypto.subtle` HMAC-SHA256 verification and streaming 1 MiB body caps without `node:crypto` or `node:buffer`.
- Attaches `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store` on degraded/error responses.

---

## Related Documentation

- [Full-Stack Web App Starters (5 Frameworks)](./web-starters.md)
- [Zero-Dependency SDKs (7 Languages)](./sdks.md)
- [REST API v1 (37 Operations)](./rest-api-v1.md)
- [Authentication, Tiers & Webhooks](../authentication.md)
- [Production Observability & OpenTelemetry](../observability.md)
