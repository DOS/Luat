# Chrome Web Store Listing — DOS.AI Vietnamese Law & Precedents

> Last Updated: 2026-12-26

## Store Listing

**Extension Name** [REQUIRED]
DOS.AI Vietnamese Law & Precedents

**Short Description** [REQUIRED]
Verify Vietnamese legal citations, TANDTC precedents, .gov.vn templates, and MST invoice vendor risk in your side panel.

**Detailed Description** [REQUIRED]
DOS.AI Vietnamese Law & Precedents lets you verify Vietnamese legal citations, check point-in-time statute effectiveness, search Supreme People's Court precedents, browse official .gov.vn templates, and screen vendor tax IDs directly in your browser side panel.

Key features:
Right-click any highlighted legal citation, statute number, or clause on a webpage to verify its current or historical effectiveness and distinguish operative legal texts from consolidated VBHN documents.
Search and read official Supreme People's Court precedents (Án lệ TANDTC) with direct links to official court publications on anle.toaan.gov.vn.
Find verified Vietnamese government legal forms, curated bilingual contract templates, and administrative procedure checklists (DVCQG TTHC, including legal-basis drift alerts such as Decree 01/2021/NĐ-CP replaced by Decree 168/2025/NĐ-CP) with official dichvucong.gov.vn links.
Look up 8-digit Vietnam HS codes across all 21 tariff and FTA regimes and estimate import duty and VAT.
Scan highlighted contracts, policies, or product listings for Vietnam enterprise compliance risks across Real Estate (Laws 31/2024 & 29/2023), FinTech and AML (Law 14/2022, Decree 52/2024, biometric and 400M VND reporting thresholds), Healthcare, Cosmetics and Health Supplements (Decree 15/2018 & Advertising Law 16/2012), and E-Commerce and Tax Administration (Law 122/2025/QH15, Decree 248/2026/NĐ-CP, and Decree 252/2026/NĐ-CP from 2026-07-01; Decree 117/2025/NĐ-CP pre-2026-07-01).
Screen Vietnamese enterprise tax IDs (Mã số thuế / MST) and e-invoice counterparties with clear HOLD and REFUSE compliance warnings when risk signals or missing evidence are detected.
Keep your research visible in a side panel alongside contracts, government portals, or email drafts without switching tabs. All outputs are informational references only and are not legal advice, not medical advice, and not tax advice.

How to use:
1. Create a DOS.AI API key at https://luat.app/api-mcp.
2. Open the extension Options page, paste your API key, and save your settings.
3. Highlight any legal citation, statute name, or tax ID on a webpage and right-click to run a DOS.AI lookup, or click the toolbar icon to open the side panel and search directly.

Privacy and minimal permissions:
This extension only sends the text you explicitly highlight for lookup or type into the side panel. It never tracks your browsing history, never reads webpages in the background, and contains no ads or third-party trackers. Your API key stays stored locally on your device.

Support and documentation:
Visit https://luat.app/api-mcp for API keys and documentation, or report issues at https://github.com/DOS/Luat/issues.

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Look up and verify Vietnamese legal citations, court precedents, official .gov.vn templates, and vendor tax ID risk on demand in a browser side panel.

**Primary Language** [REQUIRED]
English

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
| --- | --- | --- | --- |
| Toolbar Icon (Small) | 16×16 PNG | ⬜ Not created | `icons/icon-16.png` |
| Extension Management Icon | 48×48 PNG | ⬜ Not created | `icons/icon-48.png` |
| Store Icon [REQUIRED] | 128×128 PNG | ⬜ Not created | `icons/icon-128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 PNG | ⬜ Not created | `store-assets/screenshot-1-citation-lookup.png` |
| Screenshot 2 [RECOMMENDED] | 1280×800 PNG | ⬜ Not created | `store-assets/screenshot-2-precedents-templates.png` |
| Screenshot 3 [RECOMMENDED] | 1280×800 PNG | ⬜ Not created | `store-assets/screenshot-3-mst-vendor-risk.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 PNG | ⬜ Not created | `store-assets/promo-small-440x280.png` |

### Screenshot Notes

- **Screenshot 1 (`1280×800`)**: Show a user right-clicking a highlighted Vietnamese statute citation on a webpage with the DOS.AI side panel open displaying point-in-time effectiveness status (`effective` / `amended` / `expired`) and operative vs. VBHN distinction.
- **Screenshot 2 (`1280×800`)**: Show the side panel displaying Supreme People's Court precedents (**Án lệ TANDTC**) with verified `anle.toaan.gov.vn` links and official `.gov.vn` legal templates.
- **Screenshot 3 (`1280×800`)**: Show an MST / e-invoice vendor risk check with clear `HOLD` / `REFUSE` compliance gate badges and the Options page where the user configures their local API key.

## Permissions Justification

| Permission | Type | Justification |
| --- | --- | --- |
| `contextMenus` | `permissions` | Adds right-click menu options when the user highlights text on a webpage so they can explicitly verify a Vietnamese legal citation, check effectiveness, search Án lệ TANDTC precedents, or check an MST vendor tax ID in one click. |
| `sidePanel` | `permissions` | Opens the browser side panel alongside the active tab to display legal lookup results, statute effectiveness badges, precedent summaries, official `.gov.vn` templates, and `HOLD`/`REFUSE` vendor risk gates without navigating away from the user's document. |
| `storage` | `permissions` | Saves the user's DOS.AI API key, preferred API environment (`api.dos.ai` or `beta-api.dos.ai`), and recent UI preferences locally on the user's device via `chrome.storage.local`. Credentials are never synced to cloud storage. |
| `alarms` | `permissions` | Runs lightweight periodic maintenance to purge expired local cache entries and manage request cooldown timers without keeping background processes continuously running. |
| `https://api.dos.ai/*` | `host_permissions` | Allows the extension to send explicit user-initiated legal search, citation verification, effectiveness, precedent, template, and MST vendor risk requests to the official DOS Legal Public API production server. |
| `https://beta-api.dos.ai/*` | `host_permissions` | Allows users who explicitly opt into the Beta environment on the Options page to send their on-demand lookups to the official DOS Legal Public API staging/beta server. |

### Why `<all_urls>` Is NOT Requested

This extension intentionally does **not** request `<all_urls>` or broad website host permissions. It does not inject passive scripts into webpages, does not inspect or scrape page content in the background, and does not track visited URLs. When a user highlights text and clicks a DOS.AI right-click menu action, the browser supplies only that selected text string directly to the extension.

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** Yes — strictly limited to user-provided API credentials stored locally and text explicitly submitted by the user for a legal or vendor-risk lookup.

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
| --- | --- | --- | --- | --- |
| Personally identifiable info | No | No | Not collected | No |
| Health info | No | No | Not collected | No |
| Financial info | No | No | Not collected | No |
| Authentication info | Yes (user's DOS.AI API key) | Only as Bearer auth header to `api.dos.ai` / `beta-api.dos.ai` on explicit user lookup | Authenticate user-initiated DOS Legal API requests; stored locally in `chrome.storage.local` | No |
| Personal communications | No | No | Not collected | No |
| Location | No | No | Not collected | No |
| Web history | No | No | Zero background browsing history tracking | No |
| User activity | No | No | Zero analytics, telemetry, or clickstream tracking | No |
| Website content | Yes (only explicit user-selected text or manual side-panel query) | Only to `api.dos.ai` / `beta-api.dos.ai` when user triggers a lookup | Perform requested Vietnamese legal citation, precedent, template, or MST vendor risk lookup | No |

### Data Use Summary

- **Explicit user action only**: Data is transmitted to `https://api.dos.ai` (or `https://beta-api.dos.ai` if selected in Options) **only** when the user explicitly clicks a context-menu action or submits a query in the side panel.
- **Zero background tracking**: No browsing history collection, no passive webpage reading, and no background telemetry.
- **Zero third-party analytics or ads**: No advertising SDKs, no third-party analytics trackers, and no data brokers.
- **Local-only API key storage**: The `dos_sk_...` API key is stored locally on the user's device in `chrome.storage.local` and is never synced off-device.

### Data Use Certification

- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
https://luat.app/privacy

## Distribution & Microsoft Edge Add-ons Notes

- **Visibility**: Public
- **Regions**: All regions
- **Microsoft Edge Add-ons Compatibility**: The same Manifest V3 bundle packaged by `scripts/package-extension.mjs` is compatible with Microsoft Edge (`edge://extensions` and Microsoft Edge Partner Center). Edge supports `sidePanel`, `contextMenus`, `storage`, `alarms`, and pinned `host_permissions` identically to Chrome; use the same store listing copy, permissions justifications, privacy policy URL (`https://luat.app/privacy`), and `1280×800` screenshots when submitting to Edge Add-ons.

## Developer Info

- **Publisher Name** [REQUIRED]: DOS.AI
- **Contact Email** [REQUIRED]: support@dos.ai
- **Support URL** [RECOMMENDED]: https://github.com/DOS/Luat/issues
- **Homepage URL** [RECOMMENDED]: https://luat.app/api-mcp

## Pre-Publish Review Checklist

- [ ] **Manifest V3 & Version**: Confirm `manifest_version: 3`, matching extension name (`DOS.AI Vietnamese Law & Precedents`), and bumped SemVer version (`0.56.0`).
- [ ] **Icons Ready**: Verify real PNG files exist at exact pixel dimensions `16×16`, `48×48`, and `128×128` (`icons/icon-16.png`, `icons/icon-48.png`, `icons/icon-128.png`) and match `manifest.json`.
- [ ] **Screenshots Ready**: Capture at least 1–3 current screenshots at `1280×800` (no misleading mockups) demonstrating citation verification, Án lệ / templates, and MST vendor risk `HOLD`/`REFUSE` gates.
- [ ] **Permissions Minimal & Justified**: Verify zero `<all_urls>` permission; confirm all 4 permissions (`contextMenus`, `sidePanel`, `storage`, `alarms`) and both `host_permissions` (`https://api.dos.ai/*`, `https://beta-api.dos.ai/*`) match `manifest.json` and the table above.
- [ ] **Privacy Policy Live**: Verify `https://luat.app/privacy` returns HTTP 200 and matches the Data Collection table and CWS / Edge Add-ons privacy disclosure form.
- [ ] **ZIP Exclusion Verification**: Run `node scripts/package-extension.mjs --dry-run --strict` (and `--out <dir> --strict`) and confirm the staged ZIP excludes `.git/`, `node_modules/`, `.env`, `CHROMEWEBSTORE.md`, `test/`, `README.md`, `README.vi.md`, `package.json`, `scripts/`, `*.test.mjs`, and `.DS_Store`.
- [ ] **Unpacked Smoke Test**: Load unpacked in both Google Chrome (`chrome://extensions`) and Microsoft Edge (`edge://extensions`), verify zero console errors, and test side panel, context menu, and Options page.

## Version History

| Version | Date | Changes | Status |
| --- | --- | --- | --- |
| 0.56.0 | 2026-12-26 | Synchronized `DOS/Luat` ecosystem to **26 `MCP 2025-03-26` tools** adding `check_pit_bhxh_2026` (Law `109/2025/QH15`, Law `41/2024/QH15` BHXH, Law `74/2025/QH15` BHTN, and Decree `253/2026/NĐ-CP` Art. 50(2) short-term 10% PIT threshold, `#700`, PR `#701`), and atomically aligned all 8 SDKs, `server.json`, 20 Agent Skills, Chrome/Edge MV3 & VS Code/Cursor extensions, connectors, workflows, Docs Portal & GitBook docs to `0.56.0`. | Draft |
| 0.55.0 | 2026-12-26 | Synchronized `DOS/Luat` ecosystem to **25 `MCP 2025-03-26` tools** (`check_vat_2027`, `screen_decree_141`, `screen_decree_441`) and optional `CheckEffectivenessResponse.modifying_edges[].notes` (`#697`, PR `#698`), and atomically aligned all 8 SDKs, `server.json`, 20 Agent Skills, Chrome/Edge MV3 & VS Code/Cursor extensions, connectors, workflows, Docs Portal & GitBook docs to `0.55.0`. | Draft |
| 0.54.0 | 2026-12-26 | Synchronized Chrome & Edge Manifest V3 Browser Extension (`#687`, PR `#693`) and full Wave `v0.54.0` ecosystem to the `2026-07-01` Vietnam Tax & E-Commerce statutory cutover (Law `122/2025/QH15`, Decree `248/2026/NĐ-CP` Art. 53 transition through `2027-06-30`, and Decree `252/2026/NĐ-CP` Ch. III Art. 44(2)(b) highest-rate fallback, Art. 24(2) month-end provisional CIT & Art. 74(3) replacing `126/2020`, `91/2022` & `117/2025`), hardened ReDoS-safe O(N) vertical compliance scanners (repeal scoping, AML multi-instalment, non-payment platforms & retired `20M VND` VAT threshold), and aligned all 8 SDKs, 20 Agent Skills, VS Code/Cursor extension, API Collections, Docs Portal & GitBook docs to `0.54.0`. | Draft |
| 0.53.0 | 2026-12-26 | Upgraded Chrome & Edge Manifest V3 Browser Extension to full 22-tool MCP / 37-operation REST v1 parity (`#674`, PR `#684`) with DVCQG TTHC (`2.002043` / `1.001193` / `1.004602`) & 21-regime HS/FTA lookups plus 4 Vietnam enterprise vertical compliance scanners (Real Estate, FinTech/AML, Healthcare/Cosmetics/Supplements, E-Commerce Tax `117/2025/NĐ-CP`), and synchronized Wave `v0.53.0` ecosystem parity (VS Code/Cursor 22-tool MCP & vertical diagnostics, 11 Claude Code slash commands & upgraded IDE AI rules, 9 API Collection scenario packs / 36 requests, and 20 Vietnam Legal Agent Skills). | Draft |
| 0.52.0 | 2026-12-26 | Synchronized Wave `v0.52.0` ecosystem parity (Vietnam Real Estate, Land Law `31/2024/QH15`, Housing `27/2023/QH15` & Real Estate Business `29/2023/QH15` Compliance starter, Vietnam FinTech, Cashless Payments `52/2024/NĐ-CP` & AML `14/2022/QH15` Compliance starter, Vietnam Healthcare, Cosmetics `06/2011/TT-BYT`, Supplements `15/2018/NĐ-CP` & Medical Device `98/2021/NĐ-CP` DVCQG Compliance starter, Vietnam E-Commerce Platform & Household Seller Tax `117/2025/NĐ-CP` Compliance starter, and Docs Portal `#vn-industry-compliance-playground` Interactive Vietnam Vertical Compliance Playground + `#statutory-deadline-explorer` P2 polish). | Draft |
| 0.51.0 | 2026-12-25 | Synchronized Wave `v0.51.0` ecosystem parity (Zero-Dependency Ruby 3.2+ SDK `dos-law` gem & 8-SDK cross-conformance, Ruby on Rails/Rack Enterprise Compliance starter, 16 Vietnam Enterprise Agent Skills, Wave `v0.50.0` P2 starter hardening sweep, and Docs Portal `#statutory-deadline-explorer` Interactive Statutory Deadline Calendar & RFC 5545 `.ics` Generator). | Draft |
| 0.50.0 | 2026-12-25 | Synchronized Wave `v0.50.0` ecosystem parity (Vietnam Customs, Logistics HS & 21-FTA C/O Batch Checker, Vietnam HR, Labor Contract & Social Insurance `BHXH 41/2024/QH15` Compliance starter, Google Drive, SharePoint & Local Batch Legal Folder Auditor, Vietnam Statutory Legal, Tax & BHXH Deadline Calendar `.ics` RFC 5545 Generator, and Docs Portal `#regulatory-impact-playground` Interactive Regulatory Impact Diff Playground). | Draft |
| 0.49.0 | 2026-12-25 | Synchronized Wave `v0.49.0` ecosystem parity (17 local MCP client connectors & TS/Python `dos-law-check init` parity adding OpenCode, Goose, Continue.dev & Amazon Q Developer, Grafana/Datadog & OpenTelemetry GenAI MCP Gateway Observability Pack, Make.com & Flowise 22-Tool `MCP 2025-03-26` + REST v1 templates, Wave `v0.48.0` P2 hardening sweep, and Docs Portal `#tthc-drift-explorer` Interactive DVCQG TTHC & `#545` Legal Basis Drift Explorer). | Draft |
| 0.48.0 | 2026-12-25 | Synchronized Wave `v0.48.0` ecosystem parity (MISA AMIS/Fast Accounting/Base.vn E-Invoice & MST Compliance Bridge, Microsoft Outlook & M365 Email Legal Compliance Add-in, n8n & Dify 22-Tool `MCP 2025-03-26` + REST v1 templates, 22-Tool MCP Conformance Harness P2 hardening, and Docs Portal `#einvoice-risk-playground` Interactive E-Invoice & 5M VND Cashless Vendor Risk Playground + `#citation-eval-playground` URI-replacement fix). | Draft |
| 0.47.0 | 2026-12-25 | Synchronized Wave `v0.47.0` ecosystem parity (Langfuse & Arize Phoenix Vietnamese Legal Citation Eval Adapter, 22-Tool Streamable HTTP `MCP 2025-03-26` Conformance & Agent Guardrail Harness, Enterprise Starters & Helm/Terraform `NetworkPolicy` hardening + disjoint DOS Claw draft namespace, and Docs Portal `#citation-eval-playground` Interactive Legal AI Citation Faithfulness Checker). | Draft |
| 0.46.0 | 2026-12-24 | Synchronized Wave `v0.46.0` ecosystem parity (Gmail Workspace Add-on starter, Zalo Mini App & Vietnam E-Commerce Seller Compliance starter, Standalone Contract Redline & Corporate Legal Playbook CLI starter, Google Sheets & Excel Office Scripts full HS/FTA & DVCQG TTHC parity, and Docs Portal `#hs-fta-calculator` Interactive Customs Duty & Tax Playground). | Draft |
| 0.45.0 | 2026-12-24 | Synchronized Wave `v0.45.0` ecosystem parity (GitLab CI & Bitbucket Pipelines Legal Compliance Gate Templates, Jira Cloud & Linear Legal Watch HMAC Webhook Sync, Confluence Cloud Legal Knowledge Base Sync, Enterprise MCP Gateway Helm Chart & Terraform Blueprint, Docs Portal `#webhook-simulator`, and GitHub Actions Node 24 upgrade). | Draft |
| 0.44.0 | 2026-12-24 | Synchronized Wave `v0.44.0` ecosystem parity (DOS Claw Release Auto-Announcer, Lark Base / Bitable Legal Register Sync, SAP Business One & Oracle NetSuite ERP Compliance Adapter, DOS Claw / OpenClaw Legal Assistant & Multi-Channel Release Broadcaster Blueprint, JetBrains IDEs MCP & External Citation Auditor Kit, and Docs Portal `#api-usage-estimator`). | Draft |
| 0.43.0 | 2026-12-24 | Synchronized Wave `v0.43.0` ecosystem parity (Power Automate & M365 Copilot Declarative Agent, Airtable Legal Register, Obsidian Legal Vault Auditor, Docs Portal `#bitemporal-timeline-inspector`, and Enterprise MCP Gateway Docker/Compose/K8s). | Draft |
| 0.42.0 | 2026-12-24 | Synchronized Wave `v0.42.0` ecosystem parity (Gemini/OpenAI/Claude 22 MCP, `vendor-risk-gate` HS/TTHC gate, Claude Code slash commands, Notion Legal Register Sync starter, Docs Portal `#contract-playbook-inspector` & `#545` offline TTHC sample parity). | Draft |
| 0.41.0 | 2026-12-24 | Synchronized Wave `v0.41.0` ecosystem parity (Dify/Flowise 37 REST / 22 MCP, IDE AI Rules 22 MCP, ChatGPT 14-op / Gemini connectors, `audit-citations` TTHC/HS modes & Google Docs Apps Script Add-on starter). | Draft |
| 0.40.0 | 2026-12-23 | Synchronized Wave `v0.40.0` full 37-REST / 22-MCP parity across 9 AI Agent Framework starters, 5 Enterprise starters, 3 OpenTelemetry starters & `legal-watch-digest` TTHC drift mode. | Draft |
| 0.39.0 | 2026-12-23 | Synchronized Wave `v0.39.0` full-ecosystem parity (Word Add-in Corporate Legal Playbooks + 100% Web/Mobile/Edge/ERP/Sandbox HS & TTHC parity). | Draft |
| 0.38.0 | 2026-12-23 | Added DVCQG Administrative Procedures (TTHC) detection & lookup (`#490`) and synchronized Wave `v0.38.0` ecosystem parity. | Draft |
| 0.27.0 | 2026-12-20 | Synchronized Wave `v0.27.0` ecosystem version parity alongside `GET /catalog` `q` search & `degraded` flag release (`DOS/DOS.AI#11405`). | Draft |
| 0.24.0 | 2026-12-20 | Synchronized Wave `v0.24.0` ecosystem version parity alongside Chat Bot & Spreadsheet `/bieumau` + `/hopdong` release. | Draft |
| 0.23.0 | 2026-12-20 | Initial Chrome Web Store & Microsoft Edge Add-ons listing metadata, plain-English permissions justifications, privacy disclosures, and packaging workflow. | Draft |

## Review Notes

### Known Issues / Limitations

- Users must provide their own DOS.AI API key (`dos_sk_...`) from `https://luat.app/api-mcp` to perform live lookups. Reviewers can use a test API key provided in the Chrome Web Store / Edge Add-ons reviewer notes field during submission.
