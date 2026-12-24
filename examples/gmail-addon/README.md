# DOS.AI Vietnamese Law — Gmail Workspace Add-on Starter

> **Zero-dependency Google Workspace Gmail Add-on** (`examples/gmail-addon/`) built with Google Apps Script V8 & `CardService` so Vietnamese finance, procurement, and legal teams can automatically screen incoming supplier invoice and contract emails right inside Gmail via `https://api.dos.ai/v1/law`.

Vietnamese guide: [README.vi.md](./README.vi.md)

## Features

- **Automatic Contextual Email Screening (`onGmailMessageOpen`)**: Extracts Vietnamese entities from the currently opened email's subject, sender, and plain-text body using ReDoS-safe linear-time patterns and strict input caps (`30,000` chars / `20` items per category):
  - **Vietnamese MST Tax Codes**: 10-digit enterprise MST (`0101234567`) and 13-digit branch MST (`0309998888-001`)
  - **Canonical ELI/AKN Legal URIs**: `vn/{doc_type}/{year}/{slug}` (e.g., `vn/nd/2021/01-2021-nd-cp`, `vn/nd/2025/168-2025-nd-cp`)
  - **Vietnamese Statutory Citations & VBHN Refs**: Decrees, Laws, Circulars, and consolidated texts (including `01/2021/NĐ-CP`, `168/2025/NĐ-CP`, `123/2020/NĐ-CP`, `01/VBHN-BTC`)
  - **DVCQG Administrative Procedure (TTHC) Codes**: e.g., `1.001193`, `1.004602`, `2.002043`
  - **Vietnam HS Tariff Codes**: e.g., `8517.13.00`, `0901.21.10`
- **Fail-Closed MST Vendor Risk Screening (`POST /v1/law/risk/lookup`)**: Strictly sends MST tax codes in the POST JSON body (never in URLs or query strings) and renders fail-closed `HOLD` / `WARN` / `ALLOW` badges with verified official GDT portal deep links.
- **Legal Citation Verification & VBHN Primary-Source Separation (`POST /v1/law/citations/verify`, `POST /v1/law/effectiveness`)**: Evaluates citations point-in-time in `Asia/Ho_Chi_Minh`, flags expired statutes such as Decree `01/2021/NĐ-CP` (replaced by Decree `168/2025/NĐ-CP` effective `2025-07-01`), and explicitly separates non-operative VBHN (*Văn bản hợp nhất*) editorial texts from operative primary statutes.
- **DVCQG TTHC Legal-Basis Drift Alerts (`GET /v1/law/procedures/{code}`)**: Surfaces expired/repealed legal-basis drift (e.g., TTHC `2.002043` referencing expired `01/2021/NĐ-CP` -> `168/2025/NĐ-CP`) with strictly allowlisted `https://dichvucong.gov.vn/` links.
- **HS / FTA Tariff Lookup (`GET /v1/law/hs-codes/{code}`)**: Displays MFN, best preferential FTA, and VAT rates with statutory Decree provenance.

## Security & Least-Privilege Privacy Model

- **Zero External Runtime Dependencies**: Pure Apps Script V8 (`Code.gs`, `appsscript.json`) and testable Node.js 22+ ESM core (`src/security.mjs`, `src/gmail-core.mjs`, empty `dependencies: {}`).
- **Least-Privilege Gmail OAuth Scopes (`appsscript.json`)**:
  - `https://www.googleapis.com/auth/gmail.addons.execute`
  - `https://www.googleapis.com/auth/gmail.addons.current.message.readonly` (reads ONLY the single open message via `GmailApp.setCurrentMessageAccessToken` — never requests inbox-wide `gmail.readonly`, `gmail.modify`, `gmail.send`, or `mail.google.com`)
  - `https://www.googleapis.com/auth/script.external_request`
- **Strict HTTPS Allowlists & Fail-Closed Redirect Blocking**:
  - `appsscript.json` pins `urlFetchWhitelist` strictly to `["https://api.dos.ai/v1/law/"]`.
  - Both `Code.gs` (`followRedirects: false`) and `src/gmail-core.mjs` (`redirect: "manual"`) fail closed on any HTTP `3xx` redirect and reject non-HTTPS, userinfo (`@`), non-443 ports, and path traversal (`..`, `%2e`).
  - CardService external links are strictly filtered against `https://luat.app/`, `https://dichvucong.gov.vn/`, `https://anle.toaan.gov.vn/`, and official `*.gov.vn` deep links.
- **Zero `innerHTML` / Zero HTML Injection**: Built exclusively with `CardService` widgets (no `HtmlService`, no `innerHTML`) and HTML-escapes all untrusted email and API text via `escapeCardText` before rendering.
- **Deep Secret Redaction**: `DOS_API_KEY` is stored in `PropertiesService.getUserProperties()` (or team `ScriptProperties`), never echoed back, and automatically scrubbed (`dos_sk_[REDACTED]`, `Bearer [REDACTED]`, JSON secret fields) from all cards and error messages.

## Installation in Gmail (Google Workspace)

### Option A — Apps Script Editor (2 minutes)
1. Obtain a DOS.AI API key (`dos_sk_...`) from [https://luat.app/api-mcp](https://luat.app/api-mcp).
2. Open [Google Apps Script](https://script.google.com) -> **New project**.
3. Under **Project Settings**, enable **Show "appsscript.json" manifest file in editor**, then paste `examples/gmail-addon/appsscript.json`.
4. Replace `Code.gs` with `examples/gmail-addon/Code.gs`.
5. Click **Deploy -> Test deployments -> Install**, then open Gmail and click the **DOS.AI Pháp luật VN** icon in the right-hand Workspace Add-on panel.
6. Enter your `dos_sk_...` key on the Homepage card and open any supplier invoice or contract email.

### Option B — Google Workspace CLI (`clasp`)
```bash
cd examples/gmail-addon
clasp create --type standalone --title "DOS.AI Vietnam Law Gmail Add-on"
clasp push
```

## Offline Testing (Node 22+)

```bash
node --test examples/gmail-addon/test/*.test.mjs
```

## Legal & Professional Advice Disclaimer

> Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
