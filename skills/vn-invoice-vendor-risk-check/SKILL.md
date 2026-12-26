---
name: vn-invoice-vendor-risk-check
description: Perform point-in-time Vietnamese e-invoice and vendor MST legal risk checks using DOS Legal Core MCP tools (`check_business_risk`, `check_invoice_vendor_risk`, `verify_citation`, `check_effectiveness`) with Decree 125/2020/NĐ-CP, Law 48/2024/QH15 cashless thresholds, Gate 4 fail-closed handling, and 1-click official deep links. Use for supplier due diligence, VAT input deduction audits, and risky invoice verification.
---

# Vietnamese E-Invoice & Vendor MST Legal Risk Check (`api.dos.ai/mcp/law`)

Verify Vietnamese taxpayer registration status (10-digit enterprise MST, 10-3 branch MST, or 12-digit CCCD HKD), public adverse tax/regulatory bulletins, and point-in-time e-invoice vendor risk via `https://api.dos.ai/mcp/law` (or `dos-law-check mcp-proxy` from `@dos.ai/law@0.53.0` with `DOS_API_KEY`).

> **Disclaimer / Tuyên bố miễn trừ trách nhiệm:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Execution Safety, Privacy & Fail-Closed Rules

1. **Strict POST JSON body only (never GET query strings):** When calling REST directly (`POST /v1/law/risk/lookup`, `POST /v1/law/risk/invoice-check`), always send `tax_code` in the JSON request body—never in URL path or query parameters—so enterprise MSTs and 12-digit CCCD HKD identifiers never leak into proxy or access logs.
2. **Pin exact `invoice_date` (`YYYY-MM-DD`) and statutory windows:**
   - **Pre-`2022-07-01` (`OUT_OF_MODERN_EINVOICE_WINDOW`):** Mandatory modern e-invoicing under Decree 123/2020/NĐ-CP took full effect on `2022-07-01`. If `invoice_date < 2022-07-01` or the API flags `OUT_OF_MODERN_EINVOICE_WINDOW`, stop automated modern e-invoice evaluation and direct the user to manual legacy invoice verification.
   - **Cashless payment proof threshold transition (Gate 4 `human_approved`):**
     - Before `2025-07-01`: `20,000,000 VND` threshold under prior VAT rules.
     - On or after `2025-07-01`: **`5,000,000 VND`** threshold under **Law 48/2024/QH15** (VAT Law 2024) and implementing decrees. Supply both `invoice_amount_vnd` and `same_day_total_vnd` whenever multiple invoices from the same seller occur on the same day.
3. **Fail closed on `EXECUTION_GATE_BLOCKED` or unapproved rules (zero automated tax advice):**
   - If the API returns `EXECUTION_GATE_BLOCKED`, `402 Payment Required`, `temporal_verdict === "verification_required_unapproved_rule"`, or `applicable_regime.gate4_approved === false`, **immediately stop automated VAT/CIT deductibility advice**. Do NOT infer thresholds, calculate tax penalties, or override the gate.
   - Escalate to a licensed Vietnamese tax advisor or chief accountant with the retrieved `statutory_citations`, `explanatory_dossier_checklist`, `warnings`, and `official_deep_links`.
4. **Never guarantee an invoice is "safe" or bypass portal CAPTCHAs:**
   - `overall_status === "no_adverse_record"` and `temporal_verdict === "no_notice_recorded_verify_directly"` mean no adverse public bulletin was recorded in indexed feeds—NOT a guarantee of tax authority approval.
   - Always surface 1-click CAPTCHA-free `official_deep_links` (`tracuunnt.gdt.gov.vn`, `tracuuhoadon.gdt.gov.vn`, etc.) and `coverage_disclaimers` verbatim so the reviewer can perform direct official verification.

## Vendor & E-Invoice Risk Audit Workflow

### 1. Seller Entity & Public Risk Bulletins — `check_business_risk` (Paid Tier)

Query taxpayer registration status and public adverse bulletins for a normalized Vietnamese `tax_code`:

- **Input:**
  - `tax_code` (required): strict ASCII `^(\d{10}|\d{10}-\d{3}|\d{12})$` (10-digit enterprise MST, 10-3 branch, or 12-digit CCCD HKD).
  - `include_industries` (optional boolean), `include_fuzzy_matches` (optional boolean), `force_refresh` (optional boolean).
- **Output inspection:**
  - Check `overall_status`: `"no_adverse_record" | "tax_status_abnormal" | "status_unverified" | "adverse_bulletin_recorded" | "not_found"`.
  - Inspect `entity_profile.tax_status_code`, `entity_profile.tax_status_verbatim`, and `entity_profile.degraded`.
  - Report every item in `confirmed_signals` (`is_active: true`, exact MST match) separately from `upcoming_notices` (`is_active: false`) and `fuzzy_candidates` (`match_confidence: "normalized_name_address"` — never treat fuzzy matches as confirmed adverse records).

### 2. Point-in-Time E-Invoice Vendor Evaluation — `check_invoice_vendor_risk` (Paid Tier)

Cross-check the seller `tax_code` and `invoice_date` against historical adverse tax notice windows (`tax_high_risk_invoice`, `tax_abandoned_address`, `tax_status_03_ceased`, `tax_invoice_suspension`) and Gate 4 human-approved thresholds:

- **Input:**
  - `tax_code` (required) and `invoice_date` (required, `YYYY-MM-DD`).
  - `invoice_amount_vnd` (optional number `>= 0`), `same_day_total_vnd` (optional number `>= 0`), `invoice_type` (`"vat_einvoice" | "sales_einvoice" | "pos_cash_register"`).
- **Verdict handling (`temporal_verdict`):**
  - `issued_during_adverse_notice_window`: High risk — flag every `triggering_notices` record (`notice_number`, `issuing_authority`, `effective_from`, `effective_to`, `source_url`) and require full `explanatory_dossier_checklist` review before any VAT/CIT deduction.
  - `issued_before_notice`: Invoice pre-dates `earliest_subsequent_adverse_notice_date`; still require cashless payment proof and economic substance dossier under **Decree 125/2020/NĐ-CP** and **Law 48/2024/QH15**.
  - `seller_status_abnormal_date_unknown`, `seller_status_unverified`, `seller_not_found`, `verification_required_unapproved_rule`: Fail closed — do not approve automated tax deduction; escalate with official deep links.
  - `no_notice_recorded_verify_directly`: No adverse notice recorded in DOS Legal feeds; direct the user to verify the invoice XML/code directly on GDT portals.

### 3. Verify Cited Tax & Invoice Provisions — `verify_citation` & `check_effectiveness`

Before citing any statutory basis (such as **Decree 125/2020/NĐ-CP**, **Decree 123/2020/NĐ-CP**, **Law 48/2024/QH15**, or **Law 108/2025/QH15**) in an audit memo or tax explanation dossier:

- Run `check_effectiveness(doc_uri_or_node_uri, as_of_date: invoice_date)` on every `node_uri` returned in `statutory_citations` to confirm whether the provision was `"effective"`, `"amended"`, `"expired"`, or `"not_yet_effective"` on `invoice_date`.
- Run `verify_citation(claim_text, cited_doc_number, cited_article, as_of_date: invoice_date)` on any legal claim drafted for the audit report. Never cite a provision whose verdict is `"not_found"` or `"contradicted"`.

### 4. Surface 1-Click Official Deep Links (CAPTCHA-Free Handoff)

Always include the `official_deep_links` returned by `check_business_risk` / `business_risk_summary`:

- `gdt_taxpayer_lookup` — General Department of Taxation taxpayer status portal (`https://tracuunnt.gdt.gov.vn`)
- `gdt_invoice_risk_lookup` — General Department of Taxation e-invoice & risk lookup portal (`https://tracuuhoadon.gdt.gov.vn`)
- `gdt_public_disclosure` — Public tax debt & high-risk taxpayer disclosures
- `moj_secured_transactions` — Ministry of Justice secured transactions registry
- `procurement_violators` — National e-Procurement violator list
- `court_judgments_search` — Supreme People's Court published judgments portal

## Output Discipline

- Always report `tax_code`, `invoice_date`, `overall_status`, `temporal_verdict`, `applicable_regime` (`regime_label`, `gate4_approved`, `cashless_threshold_vnd`, `cashless_proof_required`), `triggering_notices` (with `notice_number` and `source_url`), verified `statutory_citations` (`node_uri`, `doc_number`), `explanatory_dossier_checklist`, `official_deep_links`, all `warnings`, and verbatim `coverage_disclaimers`.
- If `EXECUTION_GATE_BLOCKED`, `OUT_OF_MODERN_EINVOICE_WINDOW`, or `gate4_approved === false` occurs, prominently display the fail-closed escalation notice and emit zero automated tax advice.
