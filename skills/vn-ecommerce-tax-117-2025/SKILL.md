---
name: vn-ecommerce-tax-117-2025
description: "Audit Vietnamese e-commerce marketplace seller settlements (Shopee, TikTok Shop, Lazada CSV/JSON) and platform/seller policies against Decree `117/2025/NĐ-CP` (`2025-07-01` platform VAT+PIT withholding rates for `goods`, `services`, and `transport_or_attached_services` across `resident`/`non_resident` sellers, plus `corporate` MST exclusion -> e-invoice gate), Decrees `52/2013/NĐ-CP` & `85/2021/NĐ-CP`, Consumer Protection Law `19/2023/QH15`, VAT Law `48/2024/QH15` (`5M VND` cashless), E-Invoice Decrees `70/2025/NĐ-CP` & `254/2026/NĐ-CP`, and Tax Administration Law `108/2025/QH15` Art. 52 (`2026-01-01` HKD cutover) using DOS Legal Core MCP tools (`search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `verify_citation`, `check_business_risk`, `check_invoice_vendor_risk`, `assess_regulatory_impact`, `check_obligations`, `get_procedure`) and REST v1 endpoints (`POST /citations/verify`, `POST /effectiveness`, `POST /risk/lookup`, `POST /risk/invoice-vendor-check`, `POST /compliance/impact`, `POST /compliance/obligations`, `GET /procedures/{codeOrSlug}`). Enforces fail-closed `HOLD > WARN > ALLOW` gates, `date_a <= date_b`, non-swapped `#545` DVCQG codes, VBHN separation, and `human_review_required: true`."
---

# Vietnam E-Commerce Platform & Seller Tax (`117/2025/NĐ-CP`) Compliance Audit (`api.dos.ai/mcp/law`)

Audit Vietnamese e-commerce marketplace seller payout/settlement batches (Shopee, TikTok Shop, Lazada — RFC 4180 CSV & JSON) and platform/seller policies (`.md`, `.txt`) against **Decree `117/2025/NĐ-CP`** (`vn/nd/2025/117-nd-cp`), **Decrees `52/2013/NĐ-CP` & `85/2021/NĐ-CP`**, **Consumer Protection Law `19/2023/QH15`**, **VAT Law `48/2024/QH15`**, **E-Invoice Decrees `70/2025/NĐ-CP` & `254/2026/NĐ-CP`**, and **Tax Administration Law `108/2025/QH15` Art. 52** via `https://api.dos.ai/mcp/law` (or `dos-law-check mcp-proxy` from `@dos.ai/law@0.53.0` with `$DOS_API_KEY`) and REST v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Mandatory Fail-Closed Compliance Gates (`HOLD` > `WARN` > `ALLOW`)

1. **Enforce Decree `117/2025/NĐ-CP` Art. 5 Platform VAT & PIT Withholding Matrix (Effective `2025-07-01`, `Asia/Ho_Chi_Minh`):**
   - Applies to **payment-enabled e-commerce platforms** (`platform_has_payment = true`) settling completed orders on or after **`2025-07-01`** for `household_business` or `individual` sellers:
     - **`goods`** (*Hàng hóa*): VAT **`1%`** | PIT `resident` **`0.5%`** | PIT `non_resident` **`1%`**
     - **`services`** (*Dịch vụ*): VAT **`5%`** | PIT `resident` **`2%`** | PIT `non_resident` **`5%`**
     - **`transport_or_attached_services`** (*Vận tải, dịch vụ gắn hàng hóa*): VAT **`3%`** | PIT `resident` **`1.5%`** | PIT `non_resident` **`2%`**
   - Flag missing, under-withheld, or wrong-rate VAT/PIT deductions on `household_business` or `individual` orders on/after `2025-07-01` as **`HOLD`**.
   - **Strict `corporate` MST Seller Exclusion -> E-Invoice & Risk Gate:** Enterprise (`corporate`) sellers holding a Vietnamese MST (10-digit or `10-3` branch, weighted mod-11 validated) are **EXCLUDED** from Decree `117/2025/NĐ-CP` individual withholding — applying Decree `117/2025/NĐ-CP` withholding to a `corporate` seller MUST trigger **`HOLD`**. Route `corporate` sellers instead to mandatory e-invoice verification, taxpayer risk screening (`check_business_risk` / `check_invoice_vendor_risk`), and **VAT Law `48/2024/QH15`** (`5,000,000 VND` cashless threshold from `2025-07-01`; `20,000,000 VND` prior).
   - **Non-payment platforms (`platform_has_payment = false`):** Exempt from mandatory platform withholding; emit **`WARN`** seller self-declaration notice (`https://thuongmaidientu.gdt.gov.vn/`), while enforcing seller KYC completeness (`HOLD` if missing MST or 12-digit CCCD).
   - **Before `2025-07-01`:** Evaluate under pre-Decree 117 seller self-declaration rules and emit non-blocking `WARN` transition advisories.
2. **Enforce E-Commerce Marketplace, Consumer Protection, E-Invoice & `108/2025/QH15` Art. 52 Cutovers:**
   - **E-Commerce Marketplace Rules:** Verify MOIT `https://online.gov.vn/` registration and seller KYC under **Decree `52/2013/NĐ-CP`** (`vn/nd/2013/52-nd-cp`) amended by **Decree `85/2021/NĐ-CP`** (`vn/nd/2021/85-nd-cp`).
   - **Consumer Protection (`2024-07-01`):** Flag citations to repealed Law `59/2010/QH12` (`vn/luat/2010/59-2010-qh12`) on/after `2024-07-01` as **`HOLD`** -> operative **Consumer Protection Law `19/2023/QH15`** (`vn/luat/2023/19-2023-qh15`, Art. 39 digital platform transparency, sponsored/KOL disclosures, return & complaint channels).
   - **E-Invoice Regime Cutovers:** Track **Decree `123/2020/NĐ-CP`** -> **Decree `70/2025/NĐ-CP`** (`vn/nd/2025/70-nd-cp`, effective `2025-06-01`) -> **Decree `254/2026/NĐ-CP`** (`vn/nd/2026/254-nd-cp`, effective `2026-07-01`). Flag expired `123/2020/NĐ-CP` / `70/2025/NĐ-CP` operative citations on/after `2026-07-01` as **`HOLD`**.
   - **Tax Administration Law `108/2025/QH15` Art. 52 (`2026-01-01` HKD Cutover):** Enforce the split transition under **Law `108/2025/QH15` Art. 52** (`vn/luat/2025/108-2025-qh15`): **`2026-01-01`** ends presumptive lump-sum tax (*thuế khoán*, alongside Resolution `198/2025/QH15`) for household businesses (`hkd`, requiring `tax_method: "direct"` declaration & e-invoices), while **Law `38/2019/QH14`** (`vn/luat/2019/38-2019-qh14`) remains operative for general provisions until full supersession by `108/2025/QH15` on **`2026-07-01`**.
3. **Preserve Exact Non-Swapped `#545` DVCQG Codes, VBHN Separation & Closed-Core Security Hygiene:**
   - **NEVER swap canonical `#545` DVCQG TTHC codes:** **`2.002043`** (Enterprise Establishment — Decree `01/2021/NĐ-CP` -> **`168/2025/NĐ-CP`** on `2025-07-01`), **`1.001193`** (Birth Registration), **`1.004602`** (International Travel Business Licensing).
   - **Strict VBHN separation:** NEVER cite a non-operative consolidated text (**VBHN / Văn bản hợp nhất**, `vn/vbhn/...`, e.g., `15/VBHN-BTC`, `01/VBHN-BCT`) as an operative amending act — always isolate VBHN references as `WARN`.
   - **Closed-Core & Privacy Hygiene:** Never pass `tenant_org_id` in client payloads (strictly server-bound via `$DOS_API_KEY`). Always query seller MSTs via POST JSON (`check_business_risk` / `POST /risk/lookup` & `check_invoice_vendor_risk` / `POST /risk/invoice-vendor-check`) — never put MST in GET URLs or logs. Enforce `date_a <= date_b`, `human_review_required: true`, `scope`/`province` safety (never combine `province` with `scope: "central"`), official `https://thuongmaidientu.gdt.gov.vn/`, `https://hoadondientu.gdt.gov.vn/`, `https://online.gov.vn/`, `https://*.gov.vn` provenance, and formula-safe CSV export (`=`, `+`, `-`, `@`, `\t`, `\r` neutralized).

## Vietnam E-Commerce Platform & Seller Tax Audit Workflow

### 1. Verify Statutory Citations & Point-in-Time Effectiveness — `verify_citation`, `check_effectiveness`, `get_article`

1. Extract all e-commerce tax, withholding, consumer protection, and e-invoice citations from seller policies or settlement rules.
2. Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)` and `verify_citation(claim_text, cited_doc_number, cited_article, as_of_date)` for `117/2025/NĐ-CP`, `52/2013/NĐ-CP`, `85/2021/NĐ-CP`, `19/2023/QH15`, `48/2024/QH15`, `70/2025/NĐ-CP`, `254/2026/NĐ-CP`, and `108/2025/QH15`, anchoring claims to immutable `version_id` UUIDs.
3. Call `get_article(node_uri, as_of_date)` or `get_law_as_of(doc_uri, as_of_date)` for exact withholding or transitional clause text.

### 2. Screen Corporate Seller MSTs, E-Invoice Risk & Transition Impact — `check_business_risk`, `check_invoice_vendor_risk`, `assess_regulatory_impact`, `check_obligations`

1. For `corporate` sellers excluded from Decree `117/2025/NĐ-CP` withholding, call `check_business_risk(tax_code, include_industries: true, include_fuzzy_matches: false)` and `check_invoice_vendor_risk(tax_code, invoice_date, invoice_amount_vnd, invoice_type: "vat_einvoice")` to verify active GDT tax status, adverse bulletins, and the `5,000,000 VND` cashless VAT threshold (`>= 2025-07-01`).
2. Call `assess_regulatory_impact` (Paid Tier) strictly enforcing **`date_a <= date_b`** and targeting the exact statute for each transition, always preserving `human_review_required: true`:
   - **Tax Administration Law `108/2025/QH15` cutover (`38/2019/QH14` -> `108/2025/QH15`):** `assess_regulatory_impact(doc_uri: "vn/luat/2019/38-2019-qh14", date_a, date_b, entity_profile, domains: ["tax", "e-invoices"])` with `date_a: "2025-12-31"`, `date_b: <as_of_date>` when `as_of_date >= "2026-01-01"` for the Art. 52 HKD cutover (or `date_a: "2026-06-30"` -> `date_b: <as_of_date>` for the `2026-07-01` general cutover).
   - **Decree `117/2025/NĐ-CP` platform withholding cutover:** `assess_regulatory_impact(doc_uri: "vn/nd/2025/117-nd-cp", date_a, date_b, entity_profile, domains: ["tax", "e-invoices"])` with `date_a = min(as_of_date, "2025-06-30")` -> `date_b = max(as_of_date, "2025-07-01")`.
3. Call `check_obligations(entity_profile, period_ym)` (Paid Tier; `additionalProperties: false` — filter `obligations[].domain` client-side) for `status: "human_approved"` tax/e-invoice filing rules backed by Gold `source_version_ids`.

### 3. Verify Linked DVCQG Procedures & Run Batch Settlement CI Gate

1. Call `get_procedure(code_or_slug, as_of_date)` for linked e-commerce/enterprise DVCQG procedures (surfacing `has_drift_alert` and `https://dichvucong.gov.vn/` provenance).
2. Run the zero-dependency reference starter `examples/vn-ecommerce-platform-tax-compliance/src/cli.mjs` (`--offline` or live `https://api.dos.ai/v1/law`, Markdown / JSON / SARIF 2.1.0 / formula-safe CSV, `--fail-on-severity high`).

## Output Discipline

Structure every Vietnam E-Commerce Platform & Seller Tax compliance report with:

1. **Overall Gate Decision & `as_of_date`:** `HOLD`, `WARN`, or `ALLOW`, `human_review_required: true`, and settlement/policy anchor date (`Asia/Ho_Chi_Minh`).
2. **Decree `117/2025/NĐ-CP` Withholding Audit Table:** Seller type (`household_business` / `individual` vs excluded `corporate`), residency (`resident` / `non_resident`), `supply_category` (`goods` / `services` / `transport_or_attached_services`), `platform_has_payment`, expected vs actual VAT + PIT VND withholding, and `corporate` e-invoice / MST risk gate results.
3. **Policy & Statutory Cutover Findings:** MOIT `52/2013` & `85/2021` KYC/registration, Consumer Protection `19/2023/QH15` Art. 39, E-Invoice `70/2025` -> `254/2026`, Law `108/2025/QH15` Art. 52 (`2026-01-01` HKD) & `2026-07-01` general cutover, and `#545` `168/2025/NĐ-CP`.
4. **Verified Provenance & Disclaimer:** Canonical URIs, immutable `version_id` / `source_version_ids`, separated non-operative `VBHN` callouts, official `https://thuongmaidientu.gdt.gov.vn/`, `https://hoadondientu.gdt.gov.vn/`, `https://online.gov.vn/`, and `https://dichvucong.gov.vn/` links, and the bilingual disclaimer above.
