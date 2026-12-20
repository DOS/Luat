# Business & E-Invoice Risk

Chief accountants, procurement teams, and legal counsel in Vietnam face severe tax disallowance and administrative penalty risks when accepting VAT or sales e-invoices from high-risk or absconding (_bỏ địa chỉ kinh doanh_) suppliers.

Luat.app and the DOS Legal Core API provide **point-in-time Business Risk & E-Invoice Vendor Risk verification** backed by public official notices and deterministic statutory rules.

***

## 1. Taxpayer & Business Risk Lookup (MST / HKD)

Screen any Vietnamese supplier before onboarding or issuing a purchase order:

* **Supported Identifiers (`tax_code`):**
  * **10-digit Enterprise MST** (e.g., `0100109106`)
  * **10-3 Branch MST** (e.g., `0100109106-001`)
  * **12-digit CCCD Household Business (HKD)**
* **Aggregated Public Risk Signals:**
  * Tax authority status & risk notices (e.g., ceased operations, abandoned business address, invoice usage suspended)
  * Social Insurance (BHXH) public arrears bulletins
  * Public procurement debarment / violation bulletins
* **1-Click Official Deep Links:** Every result includes direct links to official government portals so accountants can capture primary-source screenshots for audit dossiers.
* **Privacy Guarantee:** Programmatic lookups strictly use **`POST /v1/law/risk/lookup`** (JSON request body, never `GET` query strings) so tax codes never leak into URLs, browser histories, or proxy access logs.

***

## 2. Point-in-Time E-Invoice Vendor Risk (`invoice_date`)

Whether an input VAT e-invoice is deductible depends on **when the invoice was issued relative to the tax authority's adverse notice** — not solely on the supplier's status today.

When you evaluate an e-invoice (`POST /v1/law/risk/invoice-check` or MCP `check_invoice_vendor_risk`), DOS Legal Core evaluates:

1. **Temporal Verdict (`temporal_verdict`):**
   * Distinguishes clean suppliers, invoices **`issued_before_notice`** (where the buyer may still defend deductibility with a complete explanatory dossier), and invoices issued **on or after** an adverse notice.
   * Surfaces `earliest_subsequent_adverse_notice_date`, `triggering_notices`, and a statutory **`explanatory_dossier_checklist`** (_hồ sơ giải trình_).
2. **Cashless Payment Thresholds (Gate 4 `human_approved` Rules):**
   * Evaluates `invoice_amount_vnd` and `same_day_total_vnd` against the applicable statutory cashless payment threshold on `invoice_date`:
     * **Before `2025-07-01`:** `20,000,000 VND` threshold
     * **On or after `2025-07-01`:** `5,000,000 VND` threshold (Law on Value-Added Tax `48/2024/QH15`)
3. **Fail-Closed Execution Safety:**
   * If a deterministic Gate 4 rule is not `human_approved`, the API fails closed (`verification_required_unapproved_rule` / `EXECUTION_GATE_BLOCKED`) rather than guessing.

***

## 3. Continuous MST Watchlist & ERP Payment Gates

* **MST Watchlist:** Register supplier tax codes (`POST /v1/law/risk/watchlist`) and subscribe to `business_risk_mst` Legal Watch webhooks (`HMAC-SHA256` signed) to receive alerts the moment a supplier's risk status changes.
* **Correction Requests:** Submit documented status-update evidence via `POST /v1/law/risk/corrections`.
* **Automated Accounting Gates:** Integrate directly into **Odoo VN (`l10n_vn`)**, **MISA AMIS / meInvoice**, **Bravo 8R3 ERP**, **n8n**, **Make.com**, **Zapier**, or **GitHub Actions** (`vendor-risk-gate`) — see [Vietnam ERPs, Chat Bots & IDE](../open-ecosystem-hubs/erp-bots-ide.md) and [Automation & Workflows](../open-ecosystem-hubs/automation-workflows.md).
