---
description: "Audit Vietnam E-Commerce Platform & Household Seller Tax withholding (Decree 117/2025/NĐ-CP eff. 2025-07-01), E-Commerce (52/2013 & 85/2021), Consumer Protection (19/2023/QH15), and E-Invoices (70/2025 & 254/2026) at an explicit as_of_date."
argument-hint: "<seller settlement batch, platform policy, or e-commerce tax query> [--as-of YYYY-MM-DD]"
---

# Vietnam E-Commerce Platform & Household Seller Tax Audit (`/dos-law:luat-tmdt`)

Execute a fail-closed, point-in-time Vietnamese E-Commerce Platform, Marketplace Tax Withholding (**Decree `117/2025/NĐ-CP`**), Consumer Protection, and E-Invoice compliance audit for `$ARGUMENTS` via the `dos-law` Streamable HTTP MCP server (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`, 22 structured tools) and REST API v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer (EN):** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions. Strictly not medical advice and not licensed tax-agent or accounting counsel; always verify official Vietnamese Tax (`https://thuongmaidientu.gdt.gov.vn/`, `https://hoadondientu.gdt.gov.vn/`) and MOIT (`https://online.gov.vn/`) portals before filing returns or settling seller payouts.
>
> **Tuyên bố miễn trừ trách nhiệm (VI):** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định. Đồng thời không phải tư vấn y tế hay đại lý thuế/kế toán có chứng chỉ hành nghề; luôn đối chiếu cổng chính thức của cơ quan Thuế (`https://thuongmaidientu.gdt.gov.vn/`, `https://hoadondientu.gdt.gov.vn/`) và Bộ Công Thương (`https://online.gov.vn/`).

## Non-Negotiable Grounding, VBHN & Security Invariants

1. **Zero Memory Citations:** Never invent or recall Vietnamese `doc_number`s, `Điều`/`Khoản`/`Điểm` numbers, withholding tax percentages, effective dates, or repeal status from training memory. Verify every governing clause via `dos-law` MCP tools.
2. **Mandatory `as_of_date` (`YYYY-MM-DD`) & `date_a <= date_b`:**
   - Extract `--as-of YYYY-MM-DD` (or the order settlement / tax-period date) from `$ARGUMENTS`; if omitted, resolve today's `YYYY-MM-DD` (`Asia/Ho_Chi_Minh`, UTC+7) and state it explicitly.
   - Whenever invoking `compare_versions(node_uri, date_a, date_b)` or `assess_regulatory_impact(..., date_a, date_b, ...)`, strictly enforce **`date_a <= date_b`**.
3. **Canonical ELI/AKN URI Grammar (`8..256` chars, lowercase ASCII):**
   - Document URI: `vn/{doc_type}/{year}/{normalized_number}` (e.g., `vn/nd/2025/117-nd-cp`, `vn/nd/2013/52-nd-cp`, `vn/luat/2023/19-2023-qh15`, `vn/nd/2025/70-nd-cp`, `vn/nd/2026/254-nd-cp`).
   - Node URI: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]`.
   - 15 canonical `doc_type` codes: `hp`, `bl`, `luat`, `nq`, `pl`, `l`, `nd`, `qd`, `tt`, `ttlt`, `ct`, `vbhn`, `cv`, `tb`, `khac`; strictly increasing depth (`part`/`app` < `ch` < `sec` < `art` < `cl` < `pt`).
4. **VBHN Primary-Source Separation:** *Văn bản hợp nhất* (`VBHN`, `doc_type: "vbhn"`, e.g., `15/VBHN-BTC` / `vn/vbhn/2023/15-vbhn-btc`, `01/VBHN-BCT` / `vn/vbhn/2022/01-vbhn-bct`, or `get_law_as_of` `consolidation_type: "official_consolidated"` / `"synthesized"`) is a non-operative editorial reference only — **never** an independent primary source of law. Always surface `consolidation_type` and `official_source_disclaimer`, then verify the underlying primary statutes via `get_related_laws`, `check_effectiveness`, and `verify_citation`.
5. **Exact Non-Swapped Canonical `#545` DVCQG TTHC Codes (`https://dichvucong.gov.vn/`):**
   - When checking seller/platform enterprise registration or administrative procedures via `search_procedures` / `get_procedure`, preserve exact non-swapped `#545` DVCQG procedure codes and titles:
     - `2.002043` = Enterprise Registration (*Đăng ký thành lập doanh nghiệp*; flags Decree `01/2021/NĐ-CP` `vn/nd/2021/01-nd-cp` -> Decree `168/2025/NĐ-CP` `vn/nd/2025/168-nd-cp` drift on/after `2025-07-01`)
     - `1.001193` = Birth Registration (*Đăng ký khai sinh*)
     - `1.004602` = International Travel Business Licensing (*Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế*)
   - Enforce `https://dichvucong.gov.vn/` `source_url` provenance and surface `has_drift_alert` / `legal_bases[].drift_alert` warnings fail closed.
6. **Zero `tenant_org_id` & Secret Hygiene:** Never pass `tenant_org_id` as a tool argument or REST parameter (`api.dos.ai` binds tenant identity strictly server-side from `${DOS_API_KEY}`). Never print or emit real `dos_sk_...` keys or `whsec_...` secrets, never put seller MST/CCCD values in GET query strings (REST business risk is strictly `POST /v1/law/risk/lookup` JSON body), and never combine `province` with `scope: "central"` in `search_laws`.

## Step 1 — Vietnam E-Commerce Tax, Platform & E-Invoice Checklist (Verify via MCP at `as_of_date`)

1. **Decree `117/2025/NĐ-CP` (`vn/nd/2025/117-nd-cp`, Effective `2025-07-01`) Platform VAT & PIT Withholding Matrix:**
   - Applies to **payment-enabled e-commerce platforms** (`platform_has_payment = true`) settling completed orders on/after `2025-07-01` for `household_business` or `individual` sellers:

   | `supply_category` | VAT Rate | PIT Rate (`resident`) | PIT Rate (`non_resident`) |
   | --- | ---: | ---: | ---: |
   | `goods` | **1%** | **0.5%** | **1%** |
   | `services` | **5%** | **2%** | **5%** |
   | `transport_or_attached_services` | **3%** | **1.5%** | **2%** |

   - **`corporate` Seller Exclusion:** `corporate` sellers are **excluded** from Decree `117/2025/NĐ-CP` individual VAT+PIT withholding — flag any improper individual withholding on a `corporate` seller as `HOLD`. Instead verify enterprise MST, business/vendor risk via `check_business_risk` / `check_invoice_vendor_risk`, e-invoice compliance, and the Law `48/2024/QH15` (`vn/luat/2024/48-2024-qh15`) `5,000,000 VND` cashless VAT threshold (effective `2025-07-01`).
   - **Non-Payment Platforms (`platform_has_payment = false`):** Exempt from mandatory platform withholding; emit `WARN` reminder for seller self-declaration on `https://thuongmaidientu.gdt.gov.vn/` while still enforcing seller KYC (MST / 12-digit CCCD).
   - **Pre-`2025-07-01` Cutover:** Orders settled before `2025-07-01` evaluate under pre-Decree 117 seller self-declaration rules.
2. **E-Commerce Operations & MOIT Registration (`52/2013/NĐ-CP` & `85/2021/NĐ-CP`):**
   - Verify platform notification/registration on MOIT `https://online.gov.vn/` and mandatory seller KYC identity disclosure under Decree `52/2013/NĐ-CP` (`vn/nd/2013/52-nd-cp`) amended by Decree `85/2021/NĐ-CP` (`vn/nd/2021/85-nd-cp`). Always run `check_effectiveness` and `get_related_laws` on both Decrees at `as_of_date` to surface any newer statutory cutover or replacement in force on `as_of_date`.
3. **Consumer Protection Law `19/2023/QH15` (`vn/luat/2023/19-2023-qh15`, Effective `2024-07-01`):**
   - Flag expired Law `59/2010/QH12` (`vn/luat/2010/59-2010-qh12`); verify Art. 39 digital platform disclosures, return/complaint channels, and sponsored/KOL ad transparency.
4. **E-Invoices & Tax Administration Cutovers (`70/2025/NĐ-CP`, `254/2026/NĐ-CP`, `108/2025/QH15`):**
   - **E-Invoices:** Trace Decree `123/2020/NĐ-CP` (`vn/nd/2020/123-nd-cp`) -> **Decree `70/2025/NĐ-CP`** (`vn/nd/2025/70-nd-cp`, effective `2025-06-01`) -> **Decree `254/2026/NĐ-CP`** (`vn/nd/2026/254-nd-cp`, effective `2026-07-01`).
   - **Tax Administration & HKD Transition:** Trace Law `38/2019/QH14` (`vn/luat/2019/38-2019-qh14`) -> **Law `108/2025/QH15`** (`vn/luat/2025/108-2025-qh15`, Art. 52 HKD declaration & e-invoice transition eff. `2026-01-01` ending lump-sum `thuế khoán`; general cutover `2026-07-01`).

## Step 2 — Fail-Closed MCP Verification Workflow

1. **Retrieve & Diff Governing Provisions (Free · Read-Only):**
   - Call `search_laws`, `get_article`, `get_law_as_of` (preserving `consolidation_type` + `official_source_disclaimer`), `compare_versions(node_uri, date_a, date_b)` (`date_a <= date_b`), and `get_related_laws`.
2. **Mandatory Dual-Step Citation Gate (Fail Closed):**
   - Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)` AND `verify_citation(claim_text, cited_doc_number, cited_article?, as_of_date?)`.
   - Require `verdict === "supported"` AND `citation_exists === true` AND `effective_on_date === true` AND `evidence_pack.confidence !== "insufficient_evidence"`.
   - Fail closed (`HOLD` / abstain explicitly) on `insufficient_evidence`, `not_found`, `expired`, or `contradicted`.
3. **Optional Domain Extensions (When Relevant to `$ARGUMENTS`):**
   - **Compliance Obligations & Impact (Paid):** Call `check_obligations` (`status: "human_approved"` + Gold `source_version_ids`) or `assess_regulatory_impact` (`date_a <= date_b`, always surfacing `human_review_required: true`). Halt on `402` / `EXECUTION_GATE_BLOCKED`.
   - **Seller / Vendor Risk (Paid):** Call `check_business_risk(tax_code)` or `check_invoice_vendor_risk(tax_code, invoice_date, ...)` (strictly `POST /v1/law/risk/lookup` JSON body, never GET), surfacing `official_deep_links` and `coverage_disclaimers`.
   - **DVCQG TTHC & Official Templates (Free):** Call `search_procedures` / `get_procedure` (`https://dichvucong.gov.vn/`) and `search_templates` / `get_template`.

## Bilingual Output Format (EN / VI)

1. **Compliance Verdict & `as_of_date` / Kết luận tuân thủ & Ngày đối chiếu:** `ALLOW` / `WARN` / `HOLD (FAIL CLOSED)` at `as_of_date`.
2. **Decree `117/2025/NĐ-CP` Withholding & Policy Findings / Kết quả khấu trừ Thuế TMĐT & Chính sách:** Seller type (`household_business`/`individual` vs. `corporate` exclusion), `supply_category`, `resident`/`non_resident` VAT+PIT rates, MOIT `52/2013` & `85/2021`, Consumer Protection `19/2023/QH15`, and `70/2025` / `254/2026` e-invoice status.
3. **Verified Primary Citations / Căn cứ pháp lý gốc đã kiểm chứng:** `doc_number`, Điều/Khoản/Điểm, `node_uri`, immutable `version_id` (`uuidv7`), `effectiveness_status` + `valid_range`, and `official_url`.
4. **VBHN, `#545` TTHC Drift & Caveats / Lưu ý VBHN, TTHC & Cảnh báo:** `consolidation_type` + `official_source_disclaimer`, `has_drift_alert` warnings, `silver` tier notices, and `human_review_required: true`.
5. **Mandatory Disclaimer:** Include the EN/VI non-legal, non-tax, non-medical, and non-professional advice disclaimer above.
