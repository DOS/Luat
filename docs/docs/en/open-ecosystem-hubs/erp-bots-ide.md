# Vietnam ERPs, Chat Bots & IDE

Bring verified Vietnamese legal search, Legal Watch `HMAC-SHA256` alerts, and fail-closed vendor invoice risk gates directly into the tools Vietnamese accounting, legal, and engineering teams use every day. All starters in [`examples/` on GitHub](../../../../examples) are **zero-dependency** and `Apache-2.0` licensed.

***

## 1. 3 Vietnam ERP Integrations

| ERP Platform                       | Starter Location                                                                 | Capabilities                                                                                                                                                                                                                                                                    |
| ---------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Odoo 17/18 Vietnam (`l10n_vn`)** | [`examples/erp-odoo-vn`](../../../../examples/erp-odoo-vn)                       | Zero-dep Python 3.11+ bridge + addon templates for `res.partner` MST screening (`POST /v1/law/risk/lookup`), fail-closed `account.move.action_post` vendor bill gate (`POST /v1/law/risk/invoice-check`), and Legal Watch Chatter enrichment (`compliance/impact` + `case-law`) |
| **MISA AMIS / meInvoice**          | [`examples/erp-misa-bravo-adapter`](../../../../examples/erp-misa-bravo-adapter) | Zero-dep Node.js 22+ webhook & batch adapter normalizing MISA `TaxCode`/`SellerTaxCode`/`InvNo`/`InvDate`/`TotalAmount` payloads, verifying `X-MISA-Signature` HMAC-SHA256, and enforcing fail-closed AP posting holds                                                          |
| **Bravo 8R3 ERP**                  | [`examples/erp-misa-bravo-adapter`](../../../../examples/erp-misa-bravo-adapter) | Normalizes Bravo `MaSoThue`/`SoHoaDon`/`KyHieuHD`/`NgayHoaDon`/`TongTienThanhToan` payloads, verifies `X-Bravo-Signature` HMAC-SHA256, preserves `issued_before_notice` (`ALLOW_WITH_DOSSIER`), and enriches DOS Legal Watch webhooks                                           |

***

## 2. 5 Legal Chat Bots (Interactive Commands + Webhook Alerts)

Every bot starter supports slash commands (`/tra`, `/hieuluc`, `/xacminh`) grounded in `EvidencePack` plus `HMAC-SHA256` verified Legal Watch webhook broadcasting:

1. **Telegram Bot:** [`examples/telegram-law-bot`](../../../../examples/telegram-law-bot) (polling & HTTPS webhook modes)
2. **Zalo OA Bot:** [`examples/zalo-oa-law-bot`](../../../../examples/zalo-oa-law-bot) (Zalo Official Account webhook signature verification + Legal Watch alerts)
3. **Slack / Lark Bot:** [`examples/slack-lark-law-bot`](../../../../examples/slack-lark-law-bot) (Slack signing secret & Lark card alerts)
4. **Discord Bot:** [`examples/discord-law-bot`](../../../../examples/discord-law-bot) (Ed25519 interaction verification + embed cards)
5. **Microsoft Teams Bot:** [`examples/teams-law-bot`](../../../../examples/teams-law-bot) (Adaptive Cards + outgoing/incoming webhook verification)

***

## 3. IDE, Desktop & Spreadsheet Starters

* **VS Code / Cursor / Windsurf Extension:** [`examples/vscode-extension`](../../../../examples/vscode-extension) — Hover inspection of Canonical ELI/AKN URIs (`vn/...`), quick legal search, and effectiveness checks inside the editor.
* **Raycast Extension (macOS):** [`examples/raycast-extension`](../../../../examples/raycast-extension) — Instant desktop Vietnamese legal lookup, point-in-time effectiveness check, and MST risk screening.
* **Google Sheets Custom Formulas:** [`examples/google-sheets`](../../../../examples/google-sheets) — Ready-to-paste Apps Script providing `=LUAT_TRA_CUU`, `=LUAT_HIEU_LUC`, and `=LUAT_XAC_MINH`.
* **Microsoft Excel Office Scripts + Power Automate:** [`examples/excel-office-scripts`](../../../../examples/excel-office-scripts) — `dos-law-excel.osts` script and Power Automate flow for batch compliance and MST risk sheets.

***

## 4. Production OpenTelemetry Starters

Zero-dependency OTLP/HTTP + W3C `traceparent` instrumentation starters for **TypeScript**, **Python**, and **Go** are documented in [Production Observability & OpenTelemetry](../ci-cd-observability-and-governance/observability.md).
