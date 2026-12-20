# DOS.AI Vietnamese Law & Precedents — Chrome & Edge Browser Extension

> **Zero-dependency Manifest V3** browser extension for **Google Chrome** and **Microsoft Edge** providing on-demand Vietnamese legal citation verification, point-in-time effectiveness checks, Supreme People's Court Precedents (**Án lệ TANDTC**), official `.gov.vn` legal templates, and tax ID (**MST**) / e-invoice vendor risk checks via the DOS Legal Public API v1 (`https://api.dos.ai/v1/law`).

Vietnamese guide: [README.vi.md](./README.vi.md) · Store publishing kit: [CHROMEWEBSTORE.md](./CHROMEWEBSTORE.md)

## Features

- **Right-Click Selection Lookup (Context Menu -> Side Panel)**: Highlight any legal citation, statute number, clause, or vendor tax ID on a webpage and right-click to open the DOS.AI Side Panel with structured results:
  - **Vietnamese Legal Citations & Effectiveness** (`POST /v1/law/search`, `POST /v1/law/effectiveness`, `POST /v1/law/citations/verify`): Point-in-time legal status (`effective`, `amended`, `expired`, `not_yet_effective`), explicit separation between operative statutes and consolidated **VBHN** (`consolidated_source_doc_*`) texts, and fail-closed `insufficient_evidence` handling.
  - **Án lệ TANDTC Precedents** (`GET /v1/law/case-law`, `GET /v1/law/case-law/{slug}`): Search and inspect official Supreme People's Court precedents with verified `https://anle.toaan.gov.vn/` source links.
  - **Official `.gov.vn` Legal Templates** (`GET /v1/law/templates`, `GET /v1/law/templates/{slug}`): Discover and inspect official government forms and legal templates.
  - **MST & E-Invoice Vendor Risk** (`POST /v1/law/business/risk-check`, `POST /v1/law/business/invoice-vendor-risk`): Screen Vietnamese enterprise tax IDs (**Mã số thuế**) and invoice counterparties with fail-closed **`HOLD`** and **`REFUSE`** compliance gates.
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
