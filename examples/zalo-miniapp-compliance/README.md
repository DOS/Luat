# Zalo Mini App & Vietnam E-Commerce Seller Compliance Starter (`examples/zalo-miniapp-compliance`)

Zero-dependency **Zalo Mini App** (`app-config.json` + pure DOM UI in `public/`) paired with a hardened **Node.js 20+ ESM BFF server** (`src/bff-server.mjs`) that helps Vietnamese SME and e-commerce sellers (**Shopee**, **TikTok Shop**, **Lazada**) check:

1. **HS Code & 21-FTA Import Tariff Calculator** (`GET /v1/law/hs-codes/{code}` & `POST /v1/law/hs-codes/calculate`) — MFN, NORMAL, EXPORT, VAT, SCT + 16 preferential FTAs (`ATIGA`, `EVFTA`, `CPTPP`, `RCEP`, `ACFTA`, `AKFTA`, `UKVFTA`, etc.) with mandatory Certificate of Origin (`co_form`) reminders and explicit FX rate validation for `USD`.
2. **DVCQG TTHC Sub-License & Legal-Basis Drift Alerts** (`GET /v1/law/procedures/{codeOrSlug}`) — verifies official `https://dichvucong.gov.vn/` procedures (`1.001193`, `1.004602`, `2.002043`) and highlights `#545` statutory drift (e.g., Decree `01/2021/NĐ-CP` expired and superseded by Decree `168/2025/NĐ-CP` effective `2025-07-01`).
3. **Supplier MST & Law 48/2024/QH15 5,000,000 VND Cashless E-Invoice Risk Gate** (`POST /v1/law/risk/lookup` & `POST /v1/law/risk/invoice-check`) — strict POST JSON body only (never MST/CCCD in URL query strings), fail-closed `HOLD` / `REFUSE` decisions, `OUT_OF_MODERN_EINVOICE_WINDOW` (`< 2022-07-01`), `EXECUTION_GATE_BLOCKED` / `gate4_approved: false` halts, and mandatory cashless payment proof enforcement (`>= 5,000,000 VND` effective `2025-07-01`).

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Security Architecture (BFF-Only — Zero Client API Keys)

```text
Zalo Mini App WebView (public/ + src/miniapp-client.mjs)
   │  - Pre-HTTP dos_sk_ rejection guard (0 network calls if key leaked)
   │  - Pure DOM APIs (ZERO innerHTML, ZERO external CDNs)
   │  - Optional short-lived BFF session token only
   ▼
Node.js 20+ Hardened BFF (src/bff-server.mjs)
   │  - Holds DOS_API_KEY & ZALO_APP_SECRET strictly server-side
   │  - Enforces CSP, X-Content-Type-Options: nosniff, Referrer-Policy: no-referrer,
   │    Cache-Control: no-store on API/degraded/error responses, HTTP 405 & 413
   │  - Strict HTTPS allowlists (https://api.dos.ai/v1/law, https://dichvucong.gov.vn/, https://luat.app/)
   │  - redirect: "manual" fail-closed SSRF guard, bounded response size, deep secret redaction
   │  - Defaults all statutory dates to Asia/Ho_Chi_Minh
   ▼
DOS Legal Core REST v1 (https://api.dos.ai/v1/law)
```

- **NEVER** put `DOS_API_KEY` (`dos_sk_...`) or `ZALO_APP_SECRET` in `app-config.json`, `public/`, or any Zalo Mini App bundle.
- `ZaloComplianceClient` rejects any `dos_sk_` string in constructor options, `baseUrl`, `defaultHeaders`, request payloads, or `getSessionToken()` **before** invoking `fetch()`.
- The BFF also rejects any incoming request carrying a `dos_sk_` token with HTTP `400 CLIENT_API_KEY_FORBIDDEN` and `Cache-Control: no-store`.

## Quick Start (Zero Dependencies, Node.js >= 20)

### 1. Run Deterministic Offline Compliance Preview (Zero Network Calls)

```bash
cd examples/zalo-miniapp-compliance
npm run preview:offline
# Machine-readable JSON output:
npm run preview:json
```

### 2. Start the Local BFF + Zalo Mini App UI Preview

```bash
# Offline fixture mode (includes #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP & Law 48/2024/QH15):
npm run start:offline
# Open http://127.0.0.1:8787 in your browser or Zalo Mini App Studio preview

# Live mode against https://api.dos.ai/v1/law:
cp .env.example .env
DOS_API_KEY="dos_sk_..." npm start
```

### 3. Run Unit & Loopback E2E Tests

```bash
npm test
```

## BFF API Routes

| Route | Method | Upstream DOS Legal Core Endpoint | Notes |
| --- | --- | --- | --- |
| `/api/healthz` | `GET` | — | Returns BFF mode (`offline`/`live`) & `Asia/Ho_Chi_Minh` default date |
| `/api/seller/hs-codes/:code` | `GET` | `GET /v1/law/hs-codes/{code}` | 21-regime tariff comparison + C/O reminder |
| `/api/seller/hs-calculate` | `POST` | `POST /v1/law/hs-codes/calculate` | Deterministic landed-cost estimate (requires explicit `exchange_rate_vnd` for `USD`) |
| `/api/seller/procedures/:code` | `GET` | `GET /v1/law/procedures/{code}` | DVCQG TTHC dossier + `#545` legal-basis drift alerts (`1.001193`, `1.004602`, `2.002043`) |
| `/api/seller/risk-lookup` | `POST` | `POST /v1/law/risk/lookup` | Supplier MST/CCCD lookup (strict POST JSON body only) |
| `/api/seller/invoice-check` | `POST` | `POST /v1/law/risk/invoice-check` | Point-in-time invoice risk + Law 48/2024/QH15 `5,000,000 VND` cashless gate |

## Deploying with Zalo Mini App Studio

1. Deploy `src/bff-server.mjs` behind TLS (`https://your-bff.example.com`) with `DOS_API_KEY`, `ZALO_APP_SECRET`, and `BFF_ALLOWED_ORIGINS=https://h5.zdn.vn` configured in server environment variables.
2. Package `app-config.json` and `public/` (plus `src/miniapp-client.mjs` pointed at your HTTPS BFF URL) in Zalo Mini App Studio — zero third-party CDNs and zero embedded API keys.
3. Verify statutory texts directly on `https://dichvucong.gov.vn/`, `https://luat.app/`, and Vietnam General Department of Taxation portals (`https://tracuunnt.gdt.gov.vn/`, `https://tracuuhoadon.gdt.gov.vn/`).

See Vietnamese documentation in [README.vi.md](./README.vi.md).
