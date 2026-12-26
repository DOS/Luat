---
description: "Audit Vietnam Real Estate, Land Law (31/2024/QH15), Housing Law (27/2023/QH15), and Real Estate Business Law (29/2023/QH15) contracts, off-plan payment caps, non-cash payment rules, and VBHN primary sources at an explicit as_of_date."
argument-hint: "<real estate contract, off-plan schedule, or land-law query> [--developer domestic|fdi] [--as-of YYYY-MM-DD]"
---

# Vietnam Real Estate, Land & Housing Compliance Audit (`/dos-law:luat-bds`)

Execute a fail-closed, point-in-time Vietnamese Real Estate, Land, Housing, and Real Estate Business compliance audit for `$ARGUMENTS` via the `dos-law` Streamable HTTP MCP server (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`, 22 structured tools) and REST API v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer (EN):** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions. Strictly not medical advice and not real estate brokerage or notarization counsel.
>
> **Tuyên bố miễn trừ trách nhiệm (VI):** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định. Đồng thời không phải tư vấn y tế hay tư vấn môi giới/công chứng bất động sản.

## Non-Negotiable Grounding, VBHN & Security Invariants

1. **Zero Memory Citations:** Never invent or recall Vietnamese `doc_number`s, `Điều`/`Khoản`/`Điểm` numbers, statutory payment caps, effective dates, or repeal status from training memory. Verify every governing clause via `dos-law` MCP tools before answering.
2. **Mandatory `as_of_date` (`YYYY-MM-DD`) & `date_a <= date_b`:**
   - Extract `--as-of YYYY-MM-DD` (or the contract signing/payment date) from `$ARGUMENTS`; if omitted, resolve today's `YYYY-MM-DD` (`Asia/Ho_Chi_Minh`, UTC+7) and state it explicitly.
   - Whenever comparing historical vs. post-cutover statutory text via `compare_versions(node_uri, date_a, date_b)` or `assess_regulatory_impact(..., date_a, date_b, ...)`, strictly enforce **`date_a <= date_b`**.
3. **Canonical ELI/AKN URI Grammar (`8..256` chars, lowercase ASCII):**
   - Document URI: `vn/{doc_type}/{year}/{normalized_number}` (e.g., `vn/luat/2024/31-2024-qh15`, `vn/luat/2023/27-2023-qh15`, `vn/luat/2023/29-2023-qh15`).
   - Node URI: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]` (e.g., `vn/luat/2023/29-2023-qh15/art-25`).
   - 15 canonical `doc_type` codes: `hp`, `bl`, `luat`, `nq`, `pl`, `l`, `nd`, `qd`, `tt`, `ttlt`, `ct`, `vbhn`, `cv`, `tb`, `khac`; strictly increasing depth (`part`/`app` < `ch` < `sec` < `art` < `cl` < `pt`).
4. **VBHN Primary-Source Separation:** *Văn bản hợp nhất* (`VBHN`, `doc_type: "vbhn"`, e.g., `04/VBHN-VPQH` / `vn/vbhn/2020/04-vbhn-vpqh`, or `get_law_as_of` with `consolidation_type: "official_consolidated"` / `"synthesized"`) is a non-operative editorial reference only — **never** an independent primary source of law. Always surface `consolidation_type` and `official_source_disclaimer`, then verify the underlying primary promulgating/amending statutes via `get_related_laws`, `check_effectiveness`, and `verify_citation`.
5. **Exact Non-Swapped Canonical `#545` DVCQG TTHC Codes (`https://dichvucong.gov.vn/`):**
   - When checking developer enterprise registration or administrative procedures via `search_procedures` / `get_procedure`, preserve exact non-swapped `#545` DVCQG procedure codes and titles (never swap codes across procedures):
     - `2.002043` = Enterprise Registration (*Đăng ký thành lập doanh nghiệp*; flags Decree `01/2021/NĐ-CP` `vn/nd/2021/01-nd-cp` -> Decree `168/2025/NĐ-CP` `vn/nd/2025/168-nd-cp` drift on/after `2025-07-01`)
     - `1.001193` = Birth Registration (*Đăng ký khai sinh*)
     - `1.004602` = International Travel Business Licensing (*Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế*)
   - Always surface `has_drift_alert` and every `legal_bases[]` item with `drift_alert === true` (`drift_severity`, `drift_message`), enforcing `https://dichvucong.gov.vn/` `source_url` provenance.
6. **Zero `tenant_org_id` & Secret Hygiene:** Never pass `tenant_org_id` as a tool argument or REST body field (`api.dos.ai` binds tenant identity strictly server-side from `${DOS_API_KEY}`). Never print or emit real `dos_sk_...` keys or `whsec_...` secrets, and never combine `province` with `scope: "central"` in `search_laws`.

## Step 1 — Vietnam Real Estate Statutory Checklist (Verify via MCP at `as_of_date`)

1. **`2024-08-01` Triple-Law Cutover (Accelerated by Law `43/2024/QH15`, `vn/luat/2024/43-2024-qh15`):**
   - **Land Law:** Flag expired `45/2013/QH13` (`vn/luat/2013/45-2013-qh13`) on/after `2024-08-01` -> replaced by **`31/2024/QH15`** (`vn/luat/2024/31-2024-qh15`).
   - **Housing Law:** Flag expired `65/2014/QH13` (`vn/luat/2014/65-2014-qh13`) on/after `2024-08-01` -> replaced by **`27/2023/QH15`** (`vn/luat/2023/27-2023-qh15`).
   - **Real Estate Business Law:** Flag expired `66/2014/QH13` (`vn/luat/2014/66-2014-qh13`) on/after `2024-08-01` -> replaced by **`29/2023/QH15`** (`vn/luat/2023/29-2023-qh15`).
   - For contracts signed before `2024-08-01`, pin both signing date (`date_a`) and review date (`date_b`, with `date_a <= date_b`) via `compare_versions` / `assess_regulatory_impact` to check transitional provisions.
2. **Off-Plan Housing Statutory Payment Caps (Law `29/2023/QH15`, Effective `2024-08-01`):**
   - **Deposit cap (Art. 23(5)):** Developer deposit capped at **`<= 5%`** of sale/lease-purchase price, collectible **only** after housing meets Art. 24 sales eligibility conditions.
   - **Initial installment cap (Art. 25(1)):** First installment **`<= 30%`** of contract value, **explicitly including the deposit**.
   - **Cumulative pre-handover cap (Art. 25(1)–(2)):** **`<= 70%`** for domestic developers vs. **`<= 50%`** for foreign-invested (**FDI**) developers and off-plan lease-purchase contracts.
   - **Pre-LURC / pink-book cap (Art. 25(3)):** **`<= 95%`** prior to issuance of the Certificate of Land Use Rights and Ownership of Assets Attached to Land (*Giấy chứng nhận / sổ hồng*).
   - **Sales Eligibility, Bank Guarantee & Anti-Dual-Price Controls (Art. 24, Art. 26, Art. 47):** Flag missing provincial housing authority eligibility notice, unlawful bank-guarantee waivers, or dual-price under-declaration clauses.
3. **Mandatory Non-Cash Bank Payments & VAT Cashless Gate:**
   - **Art. 48 Law `29/2023/QH15`:** Real estate project investors, real estate business enterprises, and real estate service enterprises MUST receive payments via accounts at lawful credit institutions or foreign bank branches in Vietnam (effective `2024-08-01`).
   - **VAT Law `48/2024/QH15` (`vn/luat/2024/48-2024-qh15`) & Decree `181/2025/NĐ-CP` (`vn/nd/2025/181-nd-cp`):** Non-cash payment vouchers required for input VAT creditability on purchases **`>= 5,000,000 VND`** effective `2025-07-01` (lowered from `20,000,000 VND`).

## Step 2 — Fail-Closed MCP Verification Workflow

1. **Retrieve & Compare Governing Provisions (Free · Read-Only):**
   - Call `search_laws`, `get_article`, `get_law_as_of` (preserving `consolidation_type` + `official_source_disclaimer`), `compare_versions(node_uri, date_a, date_b)` (`date_a <= date_b`), and `get_related_laws`.
2. **Mandatory Dual-Step Citation Gate (Fail Closed):**
   - Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)` AND `verify_citation(claim_text, cited_doc_number, cited_article?, as_of_date?)`.
   - Require `verdict === "supported"` AND `citation_exists === true` AND `effective_on_date === true` AND `evidence_pack.confidence !== "insufficient_evidence"`.
   - On `insufficient_evidence`, `not_found`, `expired`, or `contradicted`, fail closed (`HOLD` / abstain explicitly) and never fabricate fallback citations.
3. **Optional Domain Extensions (When Relevant to `$ARGUMENTS`):**
   - **Regulatory Impact & Obligations (Paid):** Call `assess_regulatory_impact` (`date_a <= date_b`, always surfacing `human_review_required: true`) or `check_obligations` (`status: "human_approved"` + Gold `source_version_ids`; halt on `402` / `EXECUTION_GATE_BLOCKED`).
   - **Developer Risk & Official Forms:** Call `check_business_risk(tax_code)` / `check_invoice_vendor_risk` (REST strictly `POST /v1/law/risk/lookup` JSON body, never GET), `search_templates` / `get_template`, and `search_procedures` / `get_procedure` (`https://dichvucong.gov.vn/`).

## Bilingual Output Format (EN / VI)

1. **Compliance Verdict & `as_of_date` / Kết luận tuân thủ & Ngày đối chiếu:** `ALLOW` / `WARN` / `HOLD (FAIL CLOSED)` at `as_of_date`.
2. **Triple-Law, Off-Plan Cap & Non-Cash Findings / Kết quả rà soát 3 Luật, Giới hạn thanh toán & Không dùng tiền mặt:** Exact cap percentages (`5%` / `30%` / `70%` domestic / `50%` FDI / `95%`), Art. 48 non-cash status, and superseded statute flags.
3. **Verified Primary Citations / Căn cứ pháp lý gốc đã kiểm chứng:** `doc_number`, Điều/Khoản/Điểm, `node_uri`, immutable `version_id` (`uuidv7`), `effectiveness_status` + `valid_range`, and `official_url`.
4. **VBHN, `#545` TTHC Drift & Caveats / Lưu ý VBHN, TTHC & Cảnh báo:** `consolidation_type` + `official_source_disclaimer`, `has_drift_alert` warnings, `silver` tier notices, and `human_review_required: true` notices.
5. **Mandatory Disclaimer:** Include the EN/VI non-legal, non-tax, non-medical, and non-professional advice disclaimer above.
