# React Native / Expo Mobile Starter (`@dos.ai/law`)

Zero-third-party-runtime-dependency **React Native / Expo** mobile starter integrating the **DOS Legal API** (`https://api.dos.ai/v1/law`) with a pure Web `fetch` core, strict mobile secret-isolation guards, bounded TTL LRU caching, and drop-in Expo adapters.

> Vietnamese documentation: [README.vi.md](./README.vi.md)

## Security Architecture: Mobile BFF Pattern

Mobile binaries (iOS `.ipa` / Android `.apk`) and `EXPO_PUBLIC_*` environment variables are **publicly inspectable by any user**. Therefore:

- **NEVER embed `DOS_API_KEY` (`dos_sk_...`)** in `EXPO_PUBLIC_*`, `app.json`, or client-side TypeScript code.
- **Commercial / authenticated apps (`mode: "bff"`):** Route mobile requests through your own Backend-For-Frontend (BFF) — for example [`examples/nextjs-app`](../nextjs-app) or a Cloudflare Worker — which holds `DOS_API_KEY` strictly on the server and authenticates mobile users via short-lived session tokens (`getSessionToken()`).
- **Unauthenticated Free-tier apps (`mode: "direct-free"`):** Call public Free-tier endpoints at `https://api.dos.ai/v1/law` directly without embedding any API key.
- **Runtime Mobile Security Guard:** `MobileDosLawClient` actively refuses any `dos_sk_...` key passed in constructor options, `defaultHeaders`, `baseUrl`, or returned by `getSessionToken()` (throwing `MobileSecurityError` before any HTTP call).

## Features

- **Pure Web `fetch` Core (`src/`)**: Zero `node:*` imports — runs identically in React Native (Hermes), Expo, browsers, and Node.js 22+.
- **Strict URL & Secret Hardening**:
  - Allows `https://` for remote endpoints and exact loopback `http://127.0.0.1`, `http://localhost`, `http://[::1]` only (blocks non-loopback `http://`, DNS-suffix bypasses like `localhost.evil.com`, and embedded credentials).
  - Automatic secret redaction (`dos_sk_...`, `Authorization`, `X-API-Key`, `Bearer`, and active session tokens) across all thrown error messages.
- **7 Mobile-Safe Legal Operations**:
  1. `searchLaws` — Grounded Vietnamese legal search returning `EvidencePack` citations.
  2. `browseCatalog` — Catalog browsing with pre-HTTP trimmed `q` (`1..160` chars) validation and `degraded` boolean + warning propagation.
  3. `checkEffectiveness` — Canonical Vietnamese ELI/AKN URI pre-validation and point-in-time effectiveness lookup with **VBHN** (`isConsolidatedLegalDocRef`) editorial consolidation badge metadata.
  4. `searchPrecedents` — Supreme People's Court Precedents (Án lệ TANDTC) with strict `https://anle.toaan.gov.vn/` portal URL allowlist guard.
  5. `listTemplates` & `getTemplate` — Official legal forms and curated contract templates with `.docx` export URL validation.
  6. `searchHsCodes`, `getHsCodeDetail`, & `calculateHsTariff` — HS Code / FTA tariff lookup and landed-cost estimation with pre-HTTP HS code/chapter/regime validation and `degraded` / `no-store` cache bypass.
  7. `searchProcedures` & `getProcedure` — Vietnamese Administrative Procedures (Thủ tục hành chính — TTHC) with strict `https://dichvucong.gov.vn/` portal URL allowlist guard and `degraded` / `no-store` cache bypass.
- **Bounded TTL LRU Cache**: Configurable `maxEntries` & `ttlMs` cache that **never caches** responses where `degraded === true` or HTTP `Cache-Control` includes `no-store`.
- **`AbortSignal` Cancellation**: Cancels in-flight requests cleanly on debounced keystrokes or mobile screen transitions.
- **UI View-Model Mappers (`src/view-models.ts`)**: `formatEvidenceCard`, `formatDegradedBanner`, `formatVbhnBadge`, `formatPrecedentCard`, `formatTemplateCard`, `formatHsCodeCard`, `formatHsTariffCalculation`, `formatProcedureCard`, and `isSafeExternalLegalUrl`.

> **Disclaimer (Non-Professional Advice):** HS customs tariff / FTA estimates and TTHC administrative procedure summaries are informational only and do not constitute legal advice, a binding customs ruling, or licensed customs broker advice. Always verify official tariff schedules, C/O rules of origin, and current TTHC requirements on `https://dichvucong.gov.vn/` or with the competent Vietnamese authority.

## Drop-In Expo / React Native Integration

Copy `src/` into your Expo project (e.g. `src/lib/dos-law/`) and copy the adapter templates from `adapters/`:

1. `adapters/app.json.example` -> `app.json` (configures `extra.lawBffBaseUrl` with zero `DOS_API_KEY`).
2. `adapters/src/hooks/useDosLawSearch.ts.example` -> `src/hooks/useDosLawSearch.ts` (debounced search hook with `AbortController` and `degraded` banner state).
3. `adapters/src/screens/LegalSearchScreen.tsx.example` -> `src/screens/LegalSearchScreen.tsx` (`FlatList` results, VBHN badge, Án lệ card, and `.docx` open link guarded by `isSafeExternalLegalUrl`).

## Environment Variables

Copy `.env.example` to `.env`:

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `EXPO_PUBLIC_LAW_BFF_URL` | Yes (`mode: "bff"`) | — | Your HTTPS BFF endpoint (e.g. `https://your-bff.example/api/law`). Loopback `http://` allowed in local dev only. |
| `EXPO_PUBLIC_LAW_MODE` | No | `bff` | `"bff"` (recommended) or `"direct-free"` (`https://api.dos.ai/v1/law`). |

> Never add `DOS_API_KEY` to `.env` with an `EXPO_PUBLIC_` prefix.

## Testing & Typechecking

Requires **Node.js >= 22.7.0**. From the repository root (after building `sdks/typescript`):

```bash
pnpm --dir sdks/typescript exec tsc --noEmit -p ../../examples/react-native-expo/tsconfig.json
node --experimental-strip-types --test examples/react-native-expo/tests/*.test.ts
```
