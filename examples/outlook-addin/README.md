# Microsoft Outlook & M365 Email Legal Compliance Add-in Starter (`examples/outlook-addin`)

[Tiếng Việt](./README.vi.md) · **English**

Zero-dependency **Microsoft Outlook & M365 Taskpane Add-in** (`manifest.xml` + pure DOM UI in `public/`) paired with a hardened **Node.js 20+ ESM Backend-for-Frontend (BFF)** (`src/bff-server.mjs`) that audits opened contract, procurement, and vendor emails against the DOS Legal Core REST v1 API (`https://api.dos.ai/v1/law`):

1. **Vietnamese Legal Citations & Canonical ELI/AKN URIs** (`POST /v1/law/citations/verify`, `POST /v1/law/effectiveness`) — verifies operative laws such as `59/2020/QH14` (Law on Enterprises 2020), flags `#545` superseded decrees (`01/2021/NĐ-CP` -> replaced by `168/2025/NĐ-CP` effective `2025-07-01`; `123/2020/NĐ-CP` and `70/2025/NĐ-CP` -> replaced by `254/2026/NĐ-CP` effective `2026-07-01`), and emits explicit **VBHN** (`Văn bản hợp nhất`) non-operative reference warnings (`01/VBHN-BTC`).
2. **DVCQG Administrative Procedures (TTHC) & Legal-Basis Drift** (`GET /v1/law/procedures/{code}`) — verifies official `https://dichvucong.gov.vn/` procedure codes (`1.001193`, `1.004602`, `2.002043`) and highlights expired legal bases.
3. **Vietnam HS Codes & 21-FTA Tariff Schedules** (`GET /v1/law/hs-codes/{code}`) — extracts HS codes (`8517.13.00`, `0901.21.10`, `3304.99.30`) and mentioned FTA regimes (`EVFTA`, `ATIGA`, `CPTPP`, `AKFTA`, etc.) with mandatory Certificate of Origin (`C/O`) reminders.
4. **Supplier MST & Law `48/2024/QH15` `5,000,000 VND` Cashless E-Invoice Gate** (`POST /v1/law/risk/lookup`, `POST /v1/law/risk/invoice-check`) — screens 10-digit MST, 10-3 branch MST, and 12-digit CCCD HKD via strict POST JSON body (never MST in URL query strings) and enforces fail-closed `HOLD` / `WARN` / `ALLOW` decisions for the `5,000,000 VND` non-cash payment proof threshold effective `2025-07-01`.

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Security Architecture (Least-Privilege `ReadItem` + Zero Client API Keys)

```text
Outlook Web / Windows / macOS Taskpane (manifest.xml + public/taskpane.*)
   │  - Least-privilege <Permissions>ReadItem</Permissions> (NEVER ReadWriteMailbox)
   │  - 100% pure DOM APIs (ZERO innerHTML / outerHTML / document.write / eval)
   │  - Safari <16.4-safe (ZERO regex lookbehinds)
   │  - Pre-HTTP dos_sk_ rejection guard — NEVER embeds or accepts DOS_API_KEY
   ▼
Node.js 20+ Hardened Enterprise BFF (src/bff-server.mjs)
   │  - Holds DOS_API_KEY strictly server-side (env var only)
   │  - Rejects client-supplied dos_sk_ in headers, URL, or JSON body (HTTP 400)
   │  - Strict HTTPS CORS allowlist (zero wildcard "*") & strict CSP headers
   │  - Content-Length + streaming body byte cap (HTTP 413) & HTTP 405 enforcement
   │  - Strict https://api.dos.ai/v1/law SSRF allowlist, redirect: "manual", deep secret redaction
   │  - Statutory dates default to Asia/Ho_Chi_Minh
   ▼
DOS Legal Core REST v1 (https://api.dos.ai/v1/law)
```

## Quick Start (Zero Dependencies, Node.js >= 20)

### 1. Run Deterministic Offline Mode (Zero Network Calls)

```bash
cd examples/outlook-addin
npm run start:offline
```

Open `http://127.0.0.1:3443/taskpane.html` in any browser to test the taskpane with the built-in **Sample Email Switcher** (`HOLD`, `WARN`, and `ALLOW` scenarios).

### 2. Run Live Mode Against `https://api.dos.ai/v1/law`

```bash
cd examples/outlook-addin
cp .env.example .env
# Edit .env (loaded automatically on startup without overriding exported shell vars)
# Set your server-side DOS_API_KEY (never in public/ or manifest.xml)
npm start
```

### 3. Run Unit & Loopback E2E Tests

```bash
npm test
```

## Sideloading into Microsoft Outlook & Microsoft 365

Microsoft Outlook requires the taskpane and BFF to be served over **HTTPS** (`https://localhost:3443` for local dev with a trusted local TLS certificate via `BFF_TLS_CERT`/`BFF_TLS_KEY` or reverse proxy, or `https://outlook-bff.example.com` for enterprise deployment).

### Outlook on the Web (OWA)
1. Start the BFF over HTTPS and update `https://localhost:3443` in `manifest.xml` if deploying to an enterprise HTTPS host.
2. Open **Outlook on the Web** (`https://outlook.office.com`) and navigate to **Get Add-ins** (or `https://aka.ms/olksideload`).
3. Select **My add-ins** -> **Custom Addins** -> **Add a custom add-in** -> **Add from file…**.
4. Upload `examples/outlook-addin/manifest.xml` and confirm installation.
5. Open any message and click **Scan Legal & MST** in the message reading command bar (`MessageReadCommandSurface`).

### Outlook for Windows & macOS
- **New Outlook for Windows / macOS:** Add-ins sideloaded via `https://aka.ms/olksideload` automatically sync to New Outlook desktop clients.
- **Classic Outlook for Windows:** Open **Home** -> **All Apps** -> **Add Apps** -> **Manage my apps** -> **Add from file…** and select `manifest.xml`.

### Microsoft 365 Enterprise Rollout (Tenant Admin)
1. Deploy `src/bff-server.mjs` behind enterprise TLS (`https://outlook-bff.example.com`) with `DOS_API_KEY`, `BFF_ALLOWED_ORIGINS`, and **mandatory** `BFF_SESSION_TOKEN` (or an authenticating reverse proxy such as Microsoft Entra ID EasyAuth with `BFF_ALLOW_UNAUTHENTICATED_PROXY=true`) in server-side secret storage. Live mode refuses to bind a non-loopback `BFF_HOST` without access control.
2. Replace **every** `https://localhost:3443` occurrence in `manifest.xml` (`AppDomains`, `FormSettings`, `Taskpane.Url`, `IconUrl`, `HighResolutionIconUrl`, and all `<bt:Image>` URLs) with your enterprise HTTPS origin.
3. In **Microsoft 365 Admin Center** -> **Settings** -> **Integrated apps** -> **Upload custom apps**, upload `manifest.xml` and assign to Legal, Procurement, and Accounting groups.

## BFF API Endpoints

| Route | Method | Upstream DOS Legal Core Endpoint | Purpose |
| --- | --- | --- | --- |
| `/taskpane.html` | `GET` | — | Serves Outlook Taskpane UI with strict CSP headers |
| `/api/healthz` | `GET` | — | BFF mode (`offline`/`live`), version (`0.56.0`), `Asia/Ho_Chi_Minh` date |
| `/api/outlook/audit-email` | `POST` | `/citations/verify`, `/effectiveness`, `/procedures/{code}`, `/hs-codes/{code}`, `/risk/lookup`, `/risk/invoice-check` | Full Outlook email compliance audit (`HOLD`/`WARN`/`ALLOW`) |
| `/api/outlook/invoice-check` | `POST` | `/risk/invoice-check` | Supplier MST + Law `48/2024/QH15` `5,000,000 VND` cashless e-invoice gate |
| `/api/outlook/procedures/:code` | `GET` | `/procedures/{code}` | DVCQG TTHC dossier + `#545` drift alerts (`1.001193`, `1.004602`, `2.002043`) |
| `/api/outlook/hs-codes/:code` | `GET` | `/hs-codes/{code}` | Vietnam HS & 21-FTA tariff schedules (`8517.13.00`, `0901.21.10`, `3304.99.30`) |

## Official Verification Portals

- Statutory references: `https://luat.app/` & `https://api.dos.ai/v1/law`
- DVCQG Administrative Procedures: `https://dichvucong.gov.vn/`
- Supreme People's Court Precedents: `https://anle.toaan.gov.vn/`
- Vietnam General Department of Taxation (GDT): `https://tracuunnt.gdt.gov.vn/` & `https://tracuuhoadon.gdt.gov.vn/`
