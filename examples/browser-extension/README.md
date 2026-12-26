# DOS.AI Vietnamese Law & Precedents — Chrome & Edge Browser Extension

> **Zero-dependency Manifest V3** browser extension for **Google Chrome** and **Microsoft Edge** providing full **22-tool / 37-operation** DOS Legal Public API v1 (`https://api.dos.ai/v1/law`) parity, canonical `#545` DVCQG TTHC & 21-regime HS/FTA lookup, and offline/live page-text compliance scanning for 4 Vietnam enterprise verticals (Real Estate, FinTech/AML, Healthcare/Cosmetics/Supplements, and E-Commerce & Tax Administration: `122/2025/QH15`, `248/2026/NĐ-CP`, `252/2026/NĐ-CP` from `2026-07-01`; `117/2025/NĐ-CP` pre-`2026-07-01`).

Vietnamese guide: [README.vi.md](./README.vi.md) · Store publishing kit: [CHROMEWEBSTORE.md](./CHROMEWEBSTORE.md)

## Features

- **Right-Click Selection Lookup (Context Menu -> Side Panel)**: Highlight any legal citation, statute number, clause, vendor tax ID, DVCQG TTHC code, 8-digit HS code, or webpage/contract excerpt and right-click to open the DOS.AI Side Panel with structured results:
  - **Vietnamese Legal Citations & Effectiveness** (`POST /v1/law/search`, `POST /v1/law/effectiveness`, `POST /v1/law/citations/verify`, plus full 37-op REST v1 client parity across `/article`, `/as-of`, `/compare`, `/related`, `/recent-changes`, `/catalog`, `/wiki/topics`, `/compliance/obligations`, `/compliance/impact`, `/watch/subscriptions`, `/annotations`, `/entitlements`, `/risk/watchlist`, and `/risk/corrections`): Point-in-time legal status (`effective`, `amended`, `expired`, `not_yet_effective`), explicit separation between operative statutes and consolidated **VBHN** (`consolidated_source_doc_*`) texts, and fail-closed `insufficient_evidence` handling.
  - **Án lệ TANDTC Precedents** (`GET /v1/law/case-law`, `GET /v1/law/case-law/{slug}`): Search and inspect official Supreme People's Court precedents with verified `https://anle.toaan.gov.vn/` source links.
  - **Official `.gov.vn` Legal Templates & Curated `.docx` Contracts** (`GET /v1/law/templates`, `GET /v1/law/templates/{id}`, `GET /v1/law/templates/{id}/docx`): Discover official government forms and download curated bilingual contracts.
  - **MST & E-Invoice Vendor Risk** (`POST /v1/law/risk/lookup`, `POST /v1/law/risk/invoice-check`): Screen Vietnamese enterprise tax IDs (**Mã số thuế**) and invoice counterparties with fail-closed **`HOLD`** and **`REFUSE`** compliance gates.
  - **Canonical `#545` DVCQG TTHC & 21-Regime HS/FTA Lookup** (`GET /v1/law/procedures/{code}`, `GET /v1/law/hs-codes/{code}`, `POST /v1/law/hs-codes/calculate`): One-click `#545` quick checks for `2.002043` (Enterprise Registration — Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` drift), `1.001193` (Birth Registration), and `1.004602` (International Travel Business Licensing), plus all 21 Vietnam HS/FTA tariff regimes (`MFN`, `NORMAL`, `EXPORT`, `VAT`, `SCT`, and 16 FTAs).
  - **4 Vietnam Enterprise Vertical Compliance Scanners (Offline + Optional Live API Verification)**:
    - **Real Estate (`31/2024/QH15`, `27/2023/QH15`, `29/2023/QH15`)**: Superseded `45/2013` / `65/2014` / `66/2014`, off-plan deposit `>5%`, initial payment `>30%`, pre-handover `>70%` domestic / `>50%` FDI, pre-pink-book `>95%`, and Art. 48 cash payment ban.
    - **FinTech & AML (`14/2022/QH15`, `11/2023/QĐ-TTg`, `52/2024/NĐ-CP`, `2345/QĐ-NHNN`, `27/2025/TT-NHNN`, `48/2024/QH15`)**: Superseded `101/2012/NĐ-CP`, `400M VND` LVR/STR & `500M VND` domestic EFT reporting, `>10M/tx` & `>20M/day` SBV biometric checks, and `5M VND` VAT cashless threshold.
    - **Healthcare, Cosmetics & Supplements (`06/2011/TT-BYT`, `15/2018/NĐ-CP`, `98/2021/NĐ-CP`, `16/2012/QH13`)**: Prohibited curative/medical claims and missing mandatory Art. 27 Vietnamese health supplement disclaimer.
    - **E-Commerce & Tax Administration (`2026-07-01` cutover — `122/2025/QH15`, `248/2026/NĐ-CP`, `252/2026/NĐ-CP`, `108/2025/QH15`)**: On/after `2026-07-01`, flags operative citations to `117/2025/NĐ-CP`, `126/2020/NĐ-CP`, and `91/2022/NĐ-CP` as replaced by Decree `252/2026/NĐ-CP` (Art. 74(3), guiding Law `108/2025/QH15`, noting Art. 44(1) payment-enabled platform withholding, Art. 44(2)(b) highest-rate fallback for unclassified transactions, and Art. 24(2) provisional CIT due dates `07-31`/`10-31`/`01-31`) and flags `52/2013/NĐ-CP` / `85/2021/NĐ-CP` as expired under E-Commerce Law `122/2025/QH15` + Decree `248/2026/NĐ-CP` (except Art. 53 transition for pre-`2026-07-01` confirmed/registered platforms through `2027-06-30`). Before `2026-07-01`, preserves `117/2025`, `126/2020`, `91/2022`, `52/2013`, and `85/2021` as operative, alongside VAT + PIT withholding rates (`goods` 1% + 0.5%/1%, `services` 5% + 2%/5%, `transport_or_attached_services` 3% + 1.5%/2%) and `70/2025` / `254/2026` e-invoice refs.
- **Plain Non-Legal / Non-Medical / Non-Tax Disclaimer**: All compliance scan, TTHC, and HS/FTA panels display explicit bilingual EN & VI notices stating that outputs are informational references only and are **not legal advice, not medical advice, and not tax advice**.
- **Persistent Side Panel Workspace**: Click the DOS.AI toolbar icon at any time to open the side panel alongside contracts, portals, or email drafts without losing your place.
- **Dedicated Options Page**: Configure your DOS.AI API key and switch between Production (`https://api.dos.ai`) and Beta (`https://beta-api.dos.ai`) hosts.

## Setup (Load Unpacked)

### 1. Obtain a DOS.AI API Key

Create or copy an API key (`dos_sk_...`) from [https://luat.app/api-mcp](https://luat.app/api-mcp).

### 2. Load Unpacked in Google Chrome

1. Open `chrome://extensions` in Google Chrome.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked**.
4. Select the `examples/browser-extension/` directory from this repository.
5. Open the extension's **Options** page (right-click the toolbar icon -> **Options**), paste your `dos_sk_...` API key, and click **Save**.

### 3. Load Unpacked in Microsoft Edge

1. Open `edge://extensions` in Microsoft Edge.
2. Enable **Developer mode** (left sidebar toggle).
3. Click **Load unpacked**.
4. Select the `examples/browser-extension/` directory from this repository.
5. Open the extension's **Options** page, paste your `dos_sk_...` API key, and click **Save**.

## Security & Privacy

- **Local-Only API Key Storage**: Your DOS.AI API key (`dos_sk_...`) is stored exclusively on your local device in `chrome.storage.local`. It is never synced to cloud storage, never committed to source control, and never sent to any third party.
- **Zero `<all_urls>` Host Permission**: The extension does **not** request `<all_urls>` and does **not** inject passive scripts into webpages. Network access is strictly pinned in `host_permissions` to:
  - `https://api.dos.ai/*`
  - `https://beta-api.dos.ai/*`
- **Explicit User Action Only**: Selected text or manual queries are transmitted to `https://api.dos.ai` (or `https://beta-api.dos.ai` if configured) **only** when you explicitly click a right-click menu item or submit a query in the side panel. There is zero background browsing history tracking, zero telemetry, and zero third-party analytics or ads.
- **Zero Runtime Dependencies**: Pure Manifest V3 extension code with no third-party `node_modules` bundled.

## Offline Testing & Store Packaging

Run the standalone offline Node 22 test suite from `examples/browser-extension/`:

```bash
node --test test/*.test.mjs
```

Or from the repository root:

```bash
node --test examples/browser-extension/test/*.test.mjs
```

Preview the clean Chrome Web Store / Microsoft Edge Add-ons bundle without writing files:

```bash
node examples/browser-extension/scripts/package-extension.mjs --dry-run
```

Stage a clean extension directory ready to ZIP for store upload (strictly excluding `.git/`, `node_modules/`, `.env`, `CHROMEWEBSTORE.md`, `test/`, `README.md`, `README.vi.md`, `package.json`, `scripts/`, `*.test.mjs`, and `.DS_Store`):

```bash
node examples/browser-extension/scripts/package-extension.mjs --out dist/browser-extension --strict
```

See [CHROMEWEBSTORE.md](./CHROMEWEBSTORE.md) for the complete Chrome Web Store and Microsoft Edge Add-ons store listing, plain-English permissions justifications, privacy disclosures, and pre-publish review checklist.
