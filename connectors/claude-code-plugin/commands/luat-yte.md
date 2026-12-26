---
description: "Audit Vietnam Cosmetics (06/2011/TT-BYT), Health Supplements & Food (15/2018/NĐ-CP), Medical Devices Class A-D (98/2021/NĐ-CP & 07/2023/NĐ-CP), Pharmacy (44/2024/QH15), Advertising (16/2012/QH13), and MOH/DVCQG dossiers at an explicit as_of_date."
argument-hint: "<product dossier, ad/label copy, or MOH/DVCQG query> [--category cosmetics|health_supplement|ordinary_food|medical_device|pharmacy] [--as-of YYYY-MM-DD]"
---

# Vietnam Healthcare, Cosmetics, Supplements, Medical Devices & Pharmacy Audit (`/dos-law:luat-yte`)

Execute a fail-closed, point-in-time Vietnamese Ministry of Health (MOH) & DVCQG compliance audit for cosmetics, health supplements / functional foods, ordinary foods, medical devices (Class A–D), pharmacy products, and advertising/labeling copy in `$ARGUMENTS` via the `dos-law` Streamable HTTP MCP server (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`, 22 structured tools) and REST API v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer (EN):** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions. Strictly not medical advice, clinical advice, or healthcare regulatory counsel — always verify primary texts on `https://moh.gov.vn/` and `https://dichvucong.gov.vn/` and consult licensed medical, pharmacist, or regulatory professionals before filing dossiers or publishing labeling and advertising.
>
> **Tuyên bố miễn trừ trách nhiệm (VI):** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định. Đồng thời không phải tư vấn y tế — luôn đối chiếu văn bản gốc tại `https://moh.gov.vn/` và `https://dichvucong.gov.vn/`, đồng thời tham vấn bác sĩ, dược sĩ hoặc chuyên gia pháp chế y tế trước khi nộp hồ sơ hay phát hành nhãn và quảng cáo.

## Non-Negotiable Grounding, VBHN & Security Invariants

1. **Zero Memory Citations:** Never invent or recall Vietnamese `doc_number`s, `Điều`/`Khoản`/`Điểm` numbers, DVCQG procedure codes, medical device classifications, or advertising rules from training memory. Ground every finding in `dos-law` MCP tool outputs.
2. **Mandatory `as_of_date` (`YYYY-MM-DD`) & `date_a <= date_b`:**
   - Extract `--as-of YYYY-MM-DD` from `$ARGUMENTS`; if omitted, resolve today's `YYYY-MM-DD` (`Asia/Ho_Chi_Minh`, UTC+7) and state it explicitly.
   - Whenever invoking `compare_versions(node_uri, date_a, date_b)` or `assess_regulatory_impact(..., date_a, date_b, ...)`, strictly enforce **`date_a <= date_b`**.
3. **Canonical ELI/AKN URI Grammar (`8..256` chars, lowercase ASCII):**
   - Document URI: `vn/{doc_type}/{year}/{normalized_number}` (e.g., `vn/tt/2011/06-2011-tt-byt`, `vn/nd/2018/15-nd-cp`, `vn/nd/2021/98-nd-cp`, `vn/luat/2024/44-2024-qh15`).
   - Node URI: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]`.
   - 15 canonical `doc_type` codes: `hp`, `bl`, `luat`, `nq`, `pl`, `l`, `nd`, `qd`, `tt`, `ttlt`, `ct`, `vbhn`, `cv`, `tb`, `khac`; strictly increasing depth (`part`/`app` < `ch` < `sec` < `art` < `cl` < `pt`).
4. **VBHN Primary-Source Separation:** *Văn bản hợp nhất* (`VBHN`, `doc_type: "vbhn"`, e.g., `07/VBHN-BYT` / `vn/vbhn/2023/07-vbhn-byt`, `04/VBHN-BYT` / `vn/vbhn/2021/04-vbhn-byt`, or `get_law_as_of` `consolidation_type: "official_consolidated"` / `"synthesized"`) is a non-operative editorial reference only — **never** an independent primary source of law. Always surface `consolidation_type` and `official_source_disclaimer`, then verify the underlying primary statutes via `get_related_laws`, `check_effectiveness`, and `verify_citation`.
5. **Exact Non-Swapped Canonical `#545` DVCQG TTHC Codes (`https://dichvucong.gov.vn/`):**
   - Validate `code_or_slug` against `^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$` before calling `get_procedure` and require `source_url` strictly prefixed with `https://dichvucong.gov.vn/`.
   - Preserve exact non-swapped `#545` canonical DVCQG codes and titles (never swap codes across procedures):
     - `2.002043` = Enterprise Registration (*Đăng ký thành lập doanh nghiệp*; flags Decree `01/2021/NĐ-CP` `vn/nd/2021/01-nd-cp` -> Decree `168/2025/NĐ-CP` `vn/nd/2025/168-nd-cp` drift on/after `2025-07-01`)
     - `1.001193` = Birth Registration (*Đăng ký khai sinh*)
     - `1.004602` = International Travel Business Licensing (*Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế*)
   - Always surface `has_drift_alert` and every `legal_bases[]` item with `drift_alert === true` (`drift_severity`, `drift_message`), flagging `doc_uri: null` entries for manual verification on `https://dichvucong.gov.vn/`.
6. **Zero `tenant_org_id` & Secret Hygiene:** Never pass `tenant_org_id` as a tool argument or REST parameter (`api.dos.ai` binds tenant identity strictly server-side from `${DOS_API_KEY}`). Never print or emit real `dos_sk_...` keys or `whsec_...` secrets, and never combine `province` with `scope: "central"` in `search_laws`.

## Step 1 — Vietnam Healthcare, Cosmetics, Food, Devices & Pharmacy Checklist (Verify via MCP at `as_of_date`)

1. **Cosmetics (`06/2011/TT-BYT`, `vn/tt/2011/06-2011-tt-byt`; Advertising `09/2015/TT-BYT`, `vn/tt/2015/09-2015-tt-byt`):**
   - Require valid Cosmetic Product Notification Receipt (*Phiếu công bố sản phẩm mỹ phẩm*), check notification validity/expiry at `as_of_date`, and verify prior Advertising Content Confirmation (*Giấy xác nhận nội dung quảng cáo — XNQC*) for ads.
2. **Health Supplements vs. Ordinary Foods (`15/2018/NĐ-CP`, `vn/nd/2018/15-nd-cp`):**
   - **Health Supplements (*Thực phẩm bảo vệ sức khỏe*):** Require MOH/VFA Product Registration Certificate (*Giấy tiếp nhận đăng ký bản công bố sản phẩm*) — reject unlawful use of ordinary food self-declaration (*Tự công bố sản phẩm*).
   - **Mandatory Art. 27 Disclaimer:** Enforce verbatim inclusion of `"Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh"` (Art. 27(2) Decree `15/2018/NĐ-CP`) and prior Advertising Content Confirmation (`XNQC`, Art. 26–27).
   - **Ordinary Prepackaged Foods:** Require Self-Declaration (*Tự công bố sản phẩm*, Art. 4–5 Decree `15/2018/NĐ-CP`).
3. **Medical Devices Class A–D (`98/2021/NĐ-CP`, `vn/nd/2021/98-nd-cp`, amended by `07/2023/NĐ-CP`, `vn/nd/2023/07-nd-cp`):**
   - **Class A & B (Low / Low-Medium Risk):** Require Declaration of Applicable Standards (*Số công bố tiêu chuẩn áp dụng*).
   - **Class C & D (Medium-High / High Risk):** Require MOH Circulation Registration Number (*Số đăng ký lưu hành*) — fail closed (`HOLD`) if only a Class A/B standards declaration or self-declaration is presented.
4. **Pharmacy (`105/2016/QH13`, `vn/luat/2016/105-2016-qh13`, amended by Law `44/2024/QH15`, `vn/luat/2024/44-2024-qh15`, Effective `2025-07-01`):**
   - Require valid Drug Circulation Registration (*Giấy đăng ký lưu hành thuốc*).
   - Enforce Law `44/2024/QH15` point-in-time e-commerce controls: restrict online retail of prescription drugs on/after `2025-07-01` (`HOLD`, with pre-cutover `WARN` advisory) and flag pharmacist consultation / MOH notification rules for online OTC drug retail.
5. **Advertising Law `16/2012/QH13` (`vn/luat/2012/16-2012-qh13`) Prohibited Curative / Medical Claims:**
   - Flag prohibited curative/therapeutic claims on cosmetics, foods, and health supplements (`chữa bệnh`, `điều trị dứt điểm`, `trị khỏi`, `thay thế thuốc chữa bệnh`, `bác sĩ khuyên dùng`, `cures disease`, `treats cancer`, `replaces medicine`) while safely excluding the verbatim negated Art. 27(2) Decree `15/2018/NĐ-CP` disclaimer to prevent false positives.

## Step 2 — Fail-Closed MCP Verification Workflow

1. **Verify Primary Statutes & Amendments (Free · Read-Only):**
   - Call `search_laws`, `get_article`, `get_law_as_of` (surfacing `consolidation_type` + `official_source_disclaimer`), `compare_versions(node_uri, date_a, date_b)` (`date_a <= date_b`), and `get_related_laws`.
2. **Mandatory Dual-Step Citation Gate (Fail Closed):**
   - Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)` AND `verify_citation(claim_text, cited_doc_number, cited_article?, as_of_date?)`.
   - Require `verdict === "supported"` AND `citation_exists === true` AND `effective_on_date === true` AND `evidence_pack.confidence !== "insufficient_evidence"`.
   - Fail closed (`HOLD` / abstain explicitly) on `insufficient_evidence`, `not_found`, `expired`, or `contradicted`.
3. **Inspect DVCQG Procedures, Templates & Optional HS/FTA Tariffs (Free · Read-Only):**
   - Call `search_procedures` / `get_procedure(code_or_slug, as_of_date)` (`https://dichvucong.gov.vn/`, surfacing `has_drift_alert` / `drift_alert`) and `search_templates` / `get_template` for official MOH forms.
   - When importing cosmetics, supplements, medical devices, or pharmaceuticals, optionally call `search_hs_codes` / `get_hs_tariff` (validating 2/4/6/8-digit HS codes across 21 canonical regimes, surfacing `co_form` + `MFN` fallback and `source_doc_uri`).

## Bilingual Output Format (EN / VI)

1. **Compliance Verdict & `as_of_date` / Kết luận tuân thủ & Ngày đối chiếu:** `ALLOW` / `WARN` / `HOLD (FAIL CLOSED)` at `as_of_date`.
2. **Dossier, Classification & Ad-Copy Findings / Kết quả rà soát Hồ sơ, Phân loại & Quảng cáo:** Category (`cosmetics`, `health_supplement`, `ordinary_food`, `medical_device` Class A–D, `pharmacy`), Art. 27 verbatim disclaimer check, XNQC status, and prohibited curative claim flags.
3. **Verified Primary Citations / Căn cứ pháp lý gốc đã kiểm chứng:** `doc_number`, Điều/Khoản/Điểm, `node_uri`, immutable `version_id` (`uuidv7`), `effectiveness_status` + `valid_range`, and `official_url`.
4. **DVCQG TTHC Drift, VBHN & Caveats / Cảnh báo TTHC DVCQG, VBHN & Lưu ý:** `https://dichvucong.gov.vn/` `source_url`, `has_drift_alert` / `drift_severity` / `drift_message`, `consolidation_type` + `official_source_disclaimer`, and any `doc_uri: null` manual-check flags.
5. **Mandatory Disclaimer:** Include the EN/VI non-legal, non-medical, non-tax, and non-professional advice disclaimer above.
