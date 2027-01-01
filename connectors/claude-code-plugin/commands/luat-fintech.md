---
description: "Audit Vietnam FinTech, Cashless Payments (52/2024/NĐ-CP), AML (14/2022/QH15 & 11/2023/QĐ-TTg 400M VND), SBV Biometric (2345/QĐ-NHNN 10M/20M), EFT Reporting (27/2025/TT-NHNN), and PDPA (13/2023 -> 91/2025/QH15) compliance at an explicit as_of_date."
argument-hint: "<payment batch, FinTech/AML policy, or SBV compliance query> [--as-of YYYY-MM-DD]"
---

# Vietnam FinTech, Cashless Payments & AML Compliance Audit (`/dos-law:luat-fintech`)

Execute a fail-closed, point-in-time Vietnamese FinTech, Cashless Payments, Anti-Money Laundering (AML), SBV biometric authentication, Electronic Funds Transfer (EFT) reporting, and Personal Data Protection compliance audit for `$ARGUMENTS` via the `dos-law` Streamable HTTP MCP server (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`, 22 structured tools) and REST API v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer (EN):** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions. Strictly not medical advice and not licensed banking, payment intermediary, or AML compliance counsel; always verify official State Bank of Vietnam (`https://www.sbv.gov.vn/`) guidance before executing disbursements or filing LVR/STR/EFT reports.
>
> **Tuyên bố miễn trừ trách nhiệm (VI):** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định. Đồng thời không phải tư vấn y tế và không thay thế tư vấn tuân thủ ngân hàng, trung gian thanh toán hoặc phòng chống rửa tiền (AML); luôn đối chiếu văn bản chính thức của Ngân hàng Nhà nước Việt Nam (`https://www.sbv.gov.vn/`).

## Non-Negotiable Grounding, VBHN & Security Invariants

1. **Zero Memory Citations:** Never invent or recall Vietnamese `doc_number`s, `Điều`/`Khoản`/`Điểm` numbers, AML/EFT/biometric thresholds, effective dates, or repeal status from training memory. Ground every legal rule in `dos-law` MCP tool responses.
2. **Mandatory `as_of_date` (`YYYY-MM-DD`) & `date_a <= date_b`:**
   - Extract `--as-of YYYY-MM-DD` (or the transaction/policy date) from `$ARGUMENTS`; if omitted, resolve today's `YYYY-MM-DD` (`Asia/Ho_Chi_Minh`, UTC+7) and state it explicitly.
   - Whenever invoking `compare_versions(node_uri, date_a, date_b)` or `assess_regulatory_impact(..., date_a, date_b, ...)`, strictly enforce **`date_a <= date_b`**.
3. **Canonical ELI/AKN URI Grammar (`8..256` chars, lowercase ASCII):**
   - Document URI: `vn/{doc_type}/{year}/{normalized_number}` (e.g., `vn/nd/2024/52-nd-cp`, `vn/luat/2022/14-2022-qh15`, `vn/tt/2025/27-2025-tt-nhnn`).
   - Node URI: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]` (e.g., `vn/luat/2022/14-2022-qh15/art-25`).
   - 15 canonical `doc_type` codes: `hp`, `bl`, `luat`, `nq`, `pl`, `l`, `nd`, `qd`, `tt`, `ttlt`, `ct`, `vbhn`, `cv`, `tb`, `khac`; strictly increasing depth (`part`/`app` < `ch` < `sec` < `art` < `cl` < `pt`).
4. **VBHN Primary-Source Separation:** *Văn bản hợp nhất* (`VBHN`, `doc_type: "vbhn"`, e.g., `05/VBHN-NHNN` / `vn/vbhn/2023/05-vbhn-nhnn`, `12/VBHN-NHNN` / `vn/vbhn/2024/12-vbhn-nhnn`, or `get_law_as_of` `consolidation_type: "official_consolidated"` / `"synthesized"`) is a non-operative consolidated reference only — **never** an independent primary source of law. Always surface `consolidation_type` and `official_source_disclaimer`, then verify the underlying primary statutes via `get_related_laws`, `check_effectiveness`, and `verify_citation`.
5. **Exact Non-Swapped Canonical `#545` DVCQG TTHC Codes (`https://dichvucong.gov.vn/`):**
   - When checking payment intermediary / enterprise registration procedures via `search_procedures` / `get_procedure`, preserve exact non-swapped `#545` DVCQG procedure codes and titles:
     - `2.002043` = Enterprise Registration (*Đăng ký thành lập doanh nghiệp*; Decree `01/2021/NĐ-CP` `vn/nd/2021/01-nd-cp` -> Decree `168/2025/NĐ-CP` `vn/nd/2025/168-nd-cp` drift on/after `2025-07-01`)
     - `1.001193` = Birth Registration (*Đăng ký khai sinh*)
     - `1.004602` = International Travel Business Licensing (*Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế*)
   - Enforce `https://dichvucong.gov.vn/` `source_url` provenance and surface `has_drift_alert` / `legal_bases[].drift_alert` warnings fail closed.
6. **Zero `tenant_org_id` & Secret Hygiene:** Never pass `tenant_org_id` as a tool argument or REST body field (`api.dos.ai` binds tenant identity strictly server-side from `${DOS_API_KEY}`). Never print or emit real `dos_sk_...` keys or `whsec_...` secrets, never put taxpayer MSTs in GET query strings (REST business risk is strictly `POST /v1/law/risk/lookup` JSON body), and never combine `province` with `scope: "central"` in `search_laws`.

## Step 1 — Vietnam FinTech, Payments, AML & Privacy Checklist (Verify via MCP at `as_of_date`)

1. **Cashless Payments Cutover (`52/2024/NĐ-CP`):**
   - Flag expired Decree `101/2012/NĐ-CP` (`vn/nd/2012/101-nd-cp`) on/after `2024-07-01` -> replaced by **Decree `52/2024/NĐ-CP`** (`vn/nd/2024/52-nd-cp`) governing non-cash payments, e-money, e-wallets, payment intermediaries, and cross-border payment services.
2. **AML Large-Value Reporting (`400M VND` LVR) & Split-Structuring STR (`14/2022/QH15` & `11/2023/QĐ-TTg`):**
   - **AML Law `14/2022/QH15`** (`vn/luat/2022/14-2022-qh15`, eff. `2023-03-01`, replacing `07/2012/QH13` `vn/luat/2012/07-2012-qh13`) Art. 25–26 & **Decision `11/2023/QĐ-TTg`** (`vn/qd/2023/11-2023-qd-ttg`, eff. `2023-12-01`, replacing `20/2013/QĐ-TTg` `vn/qd/2013/20-2013-qd-ttg`):
   - Flag single large-value **cash** transactions **`>= 400,000,000 VND`** (`400M VND`) requiring Large-Value Transaction Report (**LVR**), apply Enhanced Due Diligence (**EDD**) watch on electronic transfers in the `400M–<500M VND` band (mandatory domestic EFT reporting starts at `500M VND` under Circular `27/2025/TT-NHNN`), and flag same-customer, same-day split-structuring summing `>= 400M VND` for **EDD** and Suspicious Transaction Report (**STR**) review.
3. **SBV Strong Biometric Authentication (`2345/QĐ-NHNN` -> `50/2024/TT-NHNN` -> amended by `77/2025/TT-NHNN` & `17/2024/TT-NHNN`):**
   - Effective `2024-07-01`: require chip-based CCCD / VNeID biometric authentication for **individual** electronic transfers **`> 10,000,000 VND` per transaction (`10M/tx`)** or **`> 20,000,000 VND` cumulative daily (`20M/day`)** per customer (`vn/qd/2023/2345-qd-nhnn`, `vn/tt/2024/17-2024-tt-nhnn`; statutory handover from `2345/QĐ-NHNN` to Circular `50/2024/TT-NHNN` `vn/tt/2024/50-2024-tt-nhnn` effective `2025-01-01`).
   - **Circular `77/2025/TT-NHNN`** (`vn/tt/2025/77-2025-tt-nhnn`, issued `2025-12-31`): Art. 10 replaces Appendices 01, 02, and 04 of Circular `50/2024/TT-NHNN`. Under Art. 12, the general effective date is `2026-03-01`; Art. 3 and Art. 10 apply from `2026-07-01` for providers serving both individual and organizational customers, and from `2026-10-01` for org-only providers. `10M/tx` and `20M/day` apply to individual customers (Part I, Group I.3); for organizational/business customers, always verify official Circular `77/2025/TT-NHNN` Appendices 01, 02, and 04 directly via MCP / official texts rather than assuming individual thresholds apply.
4. **Electronic Funds Transfer (EFT) Reporting — Circular `27/2025/TT-NHNN`:**
   - Effective `2025-11-01` (superseding Circular `09/2023/TT-NHNN`, `vn/tt/2023/09-2023-tt-nhnn`): **Circular `27/2025/TT-NHNN`** (`vn/tt/2025/27-2025-tt-nhnn`) mandates SBV AML Department EFT reporting for:
     - Domestic electronic funds transfers **`>= 500,000,000 VND` (`500M VND`)** per transfer.
     - Cross-border electronic funds transfers **`>= USD 1,000`** (`~25,000,000 VND` reference) per transfer.
5. **Personal Data Protection Cutover (`13/2023/NĐ-CP` -> `91/2025/QH15` & `356/2025/NĐ-CP`):**
   - For `as_of_date >= 2026-01-01`, flag legacy Decree `13/2023/NĐ-CP` (`vn/nd/2023/13-nd-cp`) as superseded by **Personal Data Protection Law `91/2025/QH15`** (`vn/luat/2025/91-2025-qh15`) and **Decree `356/2025/NĐ-CP`** (`vn/nd/2025/356-nd-cp`); for `as_of_date < 2026-01-01`, evaluate under Decree `13/2023/NĐ-CP` and note the `2026-01-01` transition.
6. **VAT Cashless Threshold (`48/2024/QH15` & `181/2025/NĐ-CP`):**
   - Effective `2025-07-01`: `>= 5,000,000 VND` non-cash payment proof requirement for VAT deduction (`vn/luat/2024/48-2024-qh15`, `vn/nd/2025/181-nd-cp`).

## Step 2 — Fail-Closed MCP Verification Workflow

1. **Discover & Diff Governing Provisions (Free · Read-Only):**
   - Call `search_laws`, `get_article`, `get_law_as_of` (surfacing `consolidation_type` + `official_source_disclaimer`), `compare_versions(node_uri, date_a, date_b)` (`date_a <= date_b`), `get_related_laws`, and `get_recent_changes` (flagging `preliminary: true`).
2. **Mandatory Dual-Step Citation Gate (Fail Closed):**
   - Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)` AND `verify_citation(claim_text, cited_doc_number, cited_article?, as_of_date?)`.
   - Require `verdict === "supported"` AND `citation_exists === true` AND `effective_on_date === true` AND `evidence_pack.confidence !== "insufficient_evidence"`.
   - Fail closed (`HOLD` / abstain explicitly) on `insufficient_evidence`, `not_found`, `expired`, or `contradicted`.
3. **Optional Domain Extensions (When Relevant to `$ARGUMENTS`):**
   - **Compliance Obligations & Impact (Paid):** Call `check_obligations` (`status: "human_approved"` + Gold `source_version_ids`) or `assess_regulatory_impact` (`date_a <= date_b`, always surfacing `human_review_required: true`). Halt on `402` / `EXECUTION_GATE_BLOCKED`.
   - **Counterparty / Merchant Risk (Paid):** Call `check_business_risk(tax_code)` or `check_invoice_vendor_risk(tax_code, invoice_date, ...)` (strictly `POST /v1/law/risk/lookup` JSON body, never GET), surfacing `official_deep_links` and `coverage_disclaimers`.
   - **Legal Watch (Paid · Write — Explicit Request Only):** Only call `subscribe_changes` when the user explicitly requests a webhook/monitoring subscription (HTTPS-only, SSRF-safe, zero `tenant_org_id`).

## Bilingual Output Format (EN / VI)

1. **Compliance Verdict & `as_of_date` / Kết luận tuân thủ & Ngày đối chiếu:** `ALLOW` / `WARN` / `HOLD (FAIL CLOSED)` at `as_of_date`.
2. **Threshold & Cutover Findings / Kết quả rà soát Ngưỡng & Hiệu lực:** `52/2024/NĐ-CP`, `400M VND` LVR/STR (`14/2022/QH15` & `11/2023/QĐ-TTg`), `10M/tx` & `20M/day` individual biometric (`2345/QĐ-NHNN` / `50/2024/TT-NHNN` / amended by `77/2025/TT-NHNN`), `500M VND` domestic / `USD 1,000` cross-border EFT (`27/2025/TT-NHNN`), and PDPA (`13/2023/NĐ-CP` -> `91/2025/QH15`).
3. **Verified Primary Citations / Căn cứ pháp lý gốc đã kiểm chứng:** `doc_number`, Điều/Khoản/Điểm, `node_uri`, immutable `version_id` (`uuidv7`), `effectiveness_status` + `valid_range`, and `official_url`.
4. **VBHN, `#545` TTHC Drift & Caveats / Lưu ý VBHN, TTHC & Cảnh báo:** `consolidation_type` + `official_source_disclaimer`, `has_drift_alert` warnings, `silver` tier notices, and `human_review_required: true`.
5. **Mandatory Disclaimer:** Include the EN/VI non-legal, non-tax, non-medical, and non-banking/AML advice disclaimer above.
