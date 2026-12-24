# Vietnam ERPs, Chat Bots, Spreadsheets & IDE Extensions

Bring verified Vietnamese legal search, Legal Watch `HMAC-SHA256` alerts, and fail-closed vendor invoice risk gates directly into the tools Vietnamese accounting, legal, and engineering teams use every day. All starters in [`examples/` on GitHub](https://github.com/DOS/Luat/tree/main/examples) are **zero-dependency** and `Apache-2.0` licensed.

---

## 1. 3 Vietnam ERP Integrations

| ERP Platform | Starter Location | Capabilities |
|---|---|---|
| **Odoo 17/18 Vietnam (`l10n_vn`)** | [`examples/erp-odoo-vn`](https://github.com/DOS/Luat/tree/main/examples/erp-odoo-vn) | Zero-dep Python 3.11+ bridge + addon templates for `res.partner` MST screening (`POST /v1/law/risk/lookup`), fail-closed `account.move.action_post` vendor bill gate (`POST /v1/law/risk/invoice-check`), legal catalog search (`GET /v1/law/catalog` with `q` `1..160` trim/pre-HTTP rejection, `degraded` `Cache-Control: no-store` Chatter banner & VBHN flags), and Legal Watch Chatter enrichment (`compliance/impact` + `case-law`) |
| **MISA AMIS / meInvoice** | [`examples/erp-misa-bravo-adapter`](https://github.com/DOS/Luat/tree/main/examples/erp-misa-bravo-adapter) | Zero-dep Node.js 22+ webhook & batch adapter normalizing MISA `TaxCode`/`SellerTaxCode`/`InvNo`/`InvDate`/`TotalAmount` payloads, verifying `X-MISA-Signature` HMAC-SHA256, enforcing fail-closed AP posting holds, and exposing `GET /v1/erp/catalog` (`GET /v1/law/catalog` with `q` `1..160`, `degraded` `Cache-Control: no-store` warning & VBHN separation) |
| **Bravo 8R3 ERP** | [`examples/erp-misa-bravo-adapter`](https://github.com/DOS/Luat/tree/main/examples/erp-misa-bravo-adapter) | Normalizes Bravo `MaSoThue`/`SoHoaDon`/`KyHieuHD`/`NgayHoaDon`/`TongTienThanhToan` payloads, verifies `X-Bravo-Signature` HMAC-SHA256, preserves `issued_before_notice` (`ALLOW_WITH_DOSSIER`), exposes `GET /v1/erp/catalog` (`q` `1..160` & `degraded` `no-store` warning), and enriches DOS Legal Watch webhooks |

---

## 2. 5 Legal Chat Bots (Interactive Commands + Webhook Alerts)

Every bot starter supports slash commands (`/tra`, `/danhmuc`, `/hieuluc`, `/xacminh`, `/bieumau`, `/hopdong` — or `/luat danhmuc`, `/luat bieumau` & `/luat hopdong` on Slack/Lark & Discord) grounded in `EvidencePack`, legal catalog search (`GET /v1/law/catalog` with `q` `1..160` trim/pre-HTTP rejection, prominent `degraded` `Cache-Control: no-store` warning banners, and VBHN non-operative separation), official `.gov.vn`/`vbpl.vn`/`quochoi.vn` template sanitization, and pinned `curated:<slug>` `.docx` download links, plus `HMAC-SHA256` verified Legal Watch webhook broadcasting:

1. **Telegram Bot:** [`examples/telegram-law-bot`](https://github.com/DOS/Luat/tree/main/examples/telegram-law-bot) (polling & HTTPS webhook modes)
2. **Zalo OA Bot:** [`examples/zalo-oa-law-bot`](https://github.com/DOS/Luat/tree/main/examples/zalo-oa-law-bot) (Zalo Official Account webhook signature verification + Legal Watch alerts)
3. **Slack / Lark Bot:** [`examples/slack-lark-law-bot`](https://github.com/DOS/Luat/tree/main/examples/slack-lark-law-bot) (Slack signing secret & Lark card alerts)
4. **Discord Bot:** [`examples/discord-law-bot`](https://github.com/DOS/Luat/tree/main/examples/discord-law-bot) (Ed25519 interaction verification + embed cards)
5. **Microsoft Teams Bot:** [`examples/teams-law-bot`](https://github.com/DOS/Luat/tree/main/examples/teams-law-bot) (Adaptive Cards + outgoing/incoming webhook verification)

---

## 3. IDE, Desktop & Spreadsheet Starters

- **Microsoft Word Add-in (`examples/word-addin/`):** [`examples/word-addin`](https://github.com/DOS/Luat/tree/main/examples/word-addin) — Zero-dependency Office.js taskpane starter with Corporate Legal Playbook JSON ruleset & redline checklists, contract citation verification, Vietnamese MST counterparty risk lookup, and DVCQG TTHC lookup.
- **Google Docs Apps Script Add-on (`examples/google-docs-addon/`):** [`examples/google-docs-addon`](https://github.com/DOS/Luat/tree/main/examples/google-docs-addon) — Zero-dependency Google Workspace Apps Script V8 starter with least-privilege OAuth scopes (`documents.currentonly`), pinned `urlFetchWhitelist` (`https://api.dos.ai/v1/law/`), Vietnamese legal citation extraction & verification, VBHN detection, Corporate Legal Playbook redline checklists, and HS/FTA & DVCQG TTHC lookups.
- **Notion Legal Register Sync (`examples/notion-legal-sync/`):** [`examples/notion-legal-sync`](https://github.com/DOS/Luat/tree/main/examples/notion-legal-sync) — Zero-dependency Node.js 20+ ESM starter syncing Vietnamese laws, DVCQG TTHC procedures, and HS/FTA tariff lines into a Notion Legal Register database with legal-basis drift alerts, stable Sync Hash, and `--offline` dry-run mode.
- **Airtable Legal Register & Compliance Automation (`examples/airtable-legal-register/`):** [`examples/airtable-legal-register`](https://github.com/DOS/Luat/tree/main/examples/airtable-legal-register) — Zero-dependency Node.js 20+ ESM CLI + Airtable Scripting Extension syncing Vietnamese laws, DVCQG TTHC procedures, and HS/FTA tariff lines into Airtable with canonical-key deduplication, incremental batch flush, fail-closed payload/SSRF guards, and `--offline` mode.
- **Obsidian Legal Research Vault Citation Auditor (`examples/obsidian-legal-vault/`):** [`examples/obsidian-legal-vault`](https://github.com/DOS/Luat/tree/main/examples/obsidian-legal-vault) — Zero-dependency Node.js 20+ ESM CLI & mobile-safe Obsidian Community Plugin (`manifest.json`, `versions.json`, `main.js`) auditing Markdown vaults for Canonical Legal URIs (`vn/...`), superseded decrees (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`), DVCQG TTHC codes, and HS/FTA codes with idempotent callouts & YAML frontmatter.
- **Microsoft Power Automate Custom Connector & M365 Copilot Declarative Agent (`examples/power-automate-copilot/`):** [`examples/power-automate-copilot`](https://github.com/DOS/Luat/tree/main/examples/power-automate-copilot) — Zero-dependency Power Platform Custom Connector (`apiDefinition.swagger.json`, SharePoint contract approval flow) and M365 Copilot Declarative Agent (`declarativeAgent.json`, `ai-plugin.json`, `openapi-copilot.json`) covering 10 read-only operations schema-matched to canonical `docs/openapi-v1.yaml` with fail-closed drift/citation gates.
- **Enterprise MCP Gateway Docker / Compose / Kubernetes (`examples/mcp-proxy-docker/`):** [`examples/mcp-proxy-docker`](https://github.com/DOS/Luat/tree/main/examples/mcp-proxy-docker) — Hardened zero-dependency Node.js 22+ Streamable HTTP `MCP 2025-03-26` (22 tools) reverse-proxy gateway (`node:22-alpine` non-root UID `10001`, Docker Compose, K8s `Deployment`/`Service`/`NetworkPolicy`) with W3C `traceparent`, OTLP/HTTP JSON observability, and `/healthz` + `/readyz` probes.
- **Chrome & Edge Browser Extension (Manifest V3 — `Luat.app`):** [`examples/browser-extension`](https://github.com/DOS/Luat/tree/main/examples/browser-extension) — Zero-dependency MV3 extension with bilingual VI/EN Side Panel, 5 selection context menus, 9 REST v1 routes, VBHN separation, `.gov.vn` / `anle.toaan.gov.vn` link guards, fail-closed `HOLD`/`REFUSE` MST/invoice risk banners, zero `<all_urls>`, and a Chrome Web Store / Edge Add-ons publishing kit (`CHROMEWEBSTORE.md`).
- **VS Code / Cursor / Windsurf Extension:** [`examples/vscode-extension`](https://github.com/DOS/Luat/tree/main/examples/vscode-extension) — Hover inspection of Canonical ELI/AKN URIs (`vn/...`), quick legal search, and effectiveness checks inside the editor.
- **Raycast Extension (macOS):** [`examples/raycast-extension`](https://github.com/DOS/Luat/tree/main/examples/raycast-extension) — Instant desktop Vietnamese legal lookup, point-in-time effectiveness check, and MST risk screening.
- **Google Sheets Custom Formulas:** [`examples/google-sheets`](https://github.com/DOS/Luat/tree/main/examples/google-sheets) — Ready-to-paste Apps Script providing `=LUAT_TRA_CUU`, `=LUAT_HIEU_LUC`, `=LUAT_XAC_MINH`, `=DOS_LAW_TEMPLATES` (official `.gov.vn` forms), and `=DOS_LAW_CONTRACT_DOCX` (curated contract `.docx` metadata & pinned download links).
- **Microsoft Excel Office Scripts + Power Automate:** [`examples/excel-office-scripts`](https://github.com/DOS/Luat/tree/main/examples/excel-office-scripts) — `dos-law-excel.osts` script and Power Automate flow for batch compliance, MST risk sheets, official forms (`tra_cuu_bieu_mau`), and curated `.docx` contract lookups (`hop_dong_mau`).

---

## 4. Production OpenTelemetry Starters

Zero-dependency OTLP/HTTP + W3C `traceparent` instrumentation starters for **TypeScript**, **Python**, and **Go** are documented in [Production Observability & OpenTelemetry](../observability.md).
