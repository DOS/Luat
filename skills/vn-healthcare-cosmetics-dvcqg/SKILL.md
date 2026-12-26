---
name: vn-healthcare-cosmetics-dvcqg
description: "Audit Vietnamese cosmetics (`06/2011/TT-BYT`, `09/2015/TT-BYT`), ordinary food self-declaration vs health supplement registration & Art. 27 disclaimer (`15/2018/NĐ-CP`), Class A/B vs C/D medical devices (`98/2021/NĐ-CP` & `07/2023/NĐ-CP`), pharmacy e-commerce (`105/2016/QH13` amended by `44/2024/QH15`, effective `2025-07-01`), and Advertising Law `16/2012/QH13` prohibited curative claims using DOS Legal Core MCP tools (`search_procedures`, `get_procedure`, `search_hs_codes`, `get_hs_tariff`, `search_laws`, `get_article`, `check_effectiveness`, `verify_citation`, `assess_regulatory_impact`) and REST v1 endpoints (`GET /procedures/{codeOrSlug}`, `GET /hs-codes/{code}`, `POST /citations/verify`, `POST /effectiveness`, `POST /compliance/impact`). Enforces fail-closed `HOLD > WARN > ALLOW` gates, `date_a <= date_b`, exact non-swapped `#545` DVCQG codes, VBHN separation, and `human_review_required: true`."
---

# Vietnam Healthcare, Cosmetics, Supplements & Medical Device DVCQG Audit (`api.dos.ai/mcp/law`)

Audit Vietnamese Ministry of Health (MOH) and DVCQG product dossiers (`.csv`, `.json`) and marketing/labeling copy (`.md`, `.txt`) across **Cosmetics (`06/2011/TT-BYT`)**, **Foods & Health Supplements (`15/2018/NĐ-CP`)**, **Medical Devices Class A–D (`98/2021/NĐ-CP` & `07/2023/NĐ-CP`)**, **Pharmacy (`105/2016/QH13` amended by `44/2024/QH15`)**, and **Advertising Law `16/2012/QH13`** via `https://api.dos.ai/mcp/law` (or `dos-law-check mcp-proxy` from `@dos.ai/law@0.52.0` with `$DOS_API_KEY`) and REST v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer:** Not legal advice, not medical advice, not tax advice, and not professional advice. For general legal, regulatory, and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer, qualified medical/regulatory professional, or certified tax adviser before making legal, clinical, dossier-filing, advertising, or tax decisions.
>
> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn y tế, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư, chuyên gia pháp chế y tế, bác sĩ/dược sĩ hoặc chuyên gia thuế trước khi quyết định.

## Mandatory Fail-Closed Compliance Gates (`HOLD` > `WARN` > `ALLOW`)

1. **Enforce Product-Category MOH Dossier & Registration Rules (`Asia/Ho_Chi_Minh`, UTC+7):**
   - **Cosmetics (`cosmetics` — Circular `06/2011/TT-BYT` `vn/tt/2011/06-2011-tt-byt` & Circular `09/2015/TT-BYT` `vn/tt/2015/09-2015-tt-byt`):** Require an active Cosmetic Product Notification Receipt (*Phiếu công bố sản phẩm mỹ phẩm*, 5-year validity) before market launch (`HOLD` if missing, expired, or wrong dossier type) and Advertising Content Confirmation (*Giấy xác nhận nội dung quảng cáo — XNQC*) before advertising.
   - **Ordinary Food vs Health Supplements (`ordinary_food` vs `health_supplement` — Decree `15/2018/NĐ-CP` `vn/nd/2018/15-2018-nd-cp`, replacing expired `38/2012/NĐ-CP`):**
     - **Ordinary prepackaged food:** Require Self-Declaration (*Tự công bố sản phẩm*, Art. 4–5).
     - **Health supplements / functional foods (*Thực phẩm bảo vệ sức khỏe*):** Require MOH/VFA Product Registration Certificate (*Giấy tiếp nhận đăng ký bản công bố sản phẩm*, Art. 6–8) — **`HOLD`** if unlawfully filed as ordinary food self-declaration.
     - **Mandatory Art. 26–27 Advertising Gate:** Require prior Advertising Content Confirmation (*Giấy xác nhận nội dung quảng cáo*) AND the exact verbatim mandatory Vietnamese disclaimer under **Art. 27(2) Decree `15/2018/NĐ-CP`**: `"Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh"` (`HOLD` if missing on health supplement ad copy).
   - **Medical Devices (`medical_device` — Decree `98/2021/NĐ-CP` `vn/nd/2021/98-2021-nd-cp` amended by Decree `07/2023/NĐ-CP` `vn/nd/2023/07-2023-nd-cp`, replacing expired `36/2016/NĐ-CP`):**
     - **Class A / Class B:** Require Declaration of Applicable Standards (*Số công bố tiêu chuẩn áp dụng*).
     - **Class C / Class D:** Require MOH Circulation Registration Number (*Số đăng ký lưu hành*) — **`HOLD`** if relying on standards declaration or self-declaration.
   - **Pharmacy (`pharmacy` — Pharmacy Law `105/2016/QH13` `vn/luat/2016/105-2016-qh13` amended by Law `44/2024/QH15` `vn/luat/2024/44-2024-qh15`, effective `2025-07-01`):**
     - Require Drug Circulation Registration (*Giấy đăng ký lưu hành thuốc*).
     - **Point-in-time `2025-07-01` e-commerce drug rules:** Restrict online retail of prescription drugs on/after `2025-07-01` (`HOLD`, with pre-cutover `WARN` transition advisory) and emit pharmacist consultation + MOH notification checks for online OTC drug sales.
2. **Block Prohibited Curative / Medical Claims (Advertising Law `16/2012/QH13` `vn/luat/2012/16-2012-qh13` & Decree `15/2018/NĐ-CP`):**
   - Scan cosmetics, ordinary food, and health supplement copy for prohibited curative or deceptive medical claims in Vietnamese and English (`chữa bệnh`, `điều trị dứt điểm`, `trị khỏi`, `thay thế thuốc chữa bệnh`, `bác sĩ khuyên dùng`, `cures disease`, `treats cancer`, `replaces medicine`) -> **`HOLD`**.
   - Safely exclude the verbatim negated Art. 27(2) disclaimer (`"Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh"`) so compliant disclosures never trigger false positives.
3. **Preserve Exact Non-Swapped `#545` DVCQG TTHC Codes & VBHN Primary-Source Separation:**
   - **NEVER swap canonical `#545` DVCQG Administrative Procedure codes:**
     - **`2.002043`** — **Enterprise Establishment** (*Thành lập doanh nghiệp*, `#545` Decree `01/2021/NĐ-CP` -> **`168/2025/NĐ-CP`** legal-basis drift on `2025-07-01`).
     - **`1.001193`** — **Birth Registration** (*Đăng ký khai sinh*).
     - **`1.004602`** — **International Travel Business Licensing** (*Cấp giấy phép kinh doanh dịch vụ lữ hành quốc tế*).
   - **Strict VBHN separation:** NEVER cite a non-operative consolidated text (**VBHN / Văn bản hợp nhất**, `vn/vbhn/...`, e.g., `07/VBHN-BYT`, `04/VBHN-BYT`) as an operative amending act — always separate editorial VBHN references (`WARN`) from operative primary statutes.
4. **Closed-Core, Jurisdiction & Output Security Hygiene:**
   - Never pass `tenant_org_id` in client payloads (always server-bound via `$DOS_API_KEY`).
   - Enforce `date_a <= date_b` on impact checks, preserve `human_review_required: true`, never combine `province` with `scope: "central"` in `search_laws`, fail closed to `HOLD` on upstream API errors, accept only official `https://dichvucong.gov.vn/`, `https://moh.gov.vn/`, `https://*.gov.vn`, `vbpl.vn`, or `quochoi.vn` URLs, and neutralize leading CSV formula characters (`=`, `+`, `-`, `@`, `\t`, `\r`).

## Vietnam Healthcare, Cosmetics & DVCQG Compliance Workflow

### 1. Verify DVCQG Procedures & Import HS Classification — `search_procedures`, `get_procedure`, `search_hs_codes`, `get_hs_tariff`

1. Call `search_procedures(q, level, full_process: true)` and `get_procedure(code_or_slug, as_of_date)` to retrieve official MOH/provincial Health Department dossiers, fees, timelines, `has_drift_alert`, and `https://dichvucong.gov.vn/` `source_url` links.
2. For imported cosmetics, supplements, medical devices, or pharmaceuticals, call `search_hs_codes(query, level: 8, as_of: <as_of_date>)` and `get_hs_tariff(hs_code, as_of: <as_of_date>)` (e.g., `33049930`, `21069072`, `21069099`, `90189090`, `30049099`) to verify 8-digit classification and active MFN/FTA schedules.

### 2. Verify Statutory Effectiveness & Pharmacy Cutover Impact — `verify_citation`, `check_effectiveness`, `assess_regulatory_impact`

1. Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)` and `verify_citation(claim_text, cited_doc_number, cited_article, as_of_date)` for `06/2011/TT-BYT`, `15/2018/NĐ-CP`, `98/2021/NĐ-CP`, `07/2023/NĐ-CP`, `105/2016/QH13`, `44/2024/QH15`, and `16/2012/QH13`, recording immutable `version_id` UUIDs.
2. Call `get_article(node_uri, as_of_date)` or `search_laws(query, domains: ["healthcare"], scope: "central", as_of_date)` for exact MOH wording.
3. For Pharmacy Law `44/2024/QH15` transition memos, call `assess_regulatory_impact(doc_uri: "vn/luat/2016/105-2016-qh13", date_a, date_b, entity_profile, domains: ["healthcare"])` (Paid Tier) strictly enforcing **`date_a <= date_b`** — e.g., `date_a: "2025-06-30"`, `date_b: <as_of_date>` when `as_of_date >= "2025-07-01"`, or `date_a = min(as_of_date, "2025-06-30")` -> `date_b = max(as_of_date, "2025-07-01")` — preserving `human_review_required: true`.

### 3. Batch Product Dossier & Ad-Copy Audit CI Gate

Run the zero-dependency reference starter `examples/vn-healthcare-cosmetics-dvcqg-compliance/src/cli.mjs` (`--offline` or live `https://api.dos.ai/v1/law`, `--advertising`, Markdown / JSON / SARIF 2.1.0 / formula-safe CSV, `--fail-on-severity high`).

## Output Discipline

Structure every Vietnam Healthcare, Cosmetics & DVCQG compliance report with:

1. **Overall Gate Decision & `as_of_date`:** `HOLD`, `WARN`, or `ALLOW`, `human_review_required: true`, and dossier/ad-copy audit date (`Asia/Ho_Chi_Minh`).
2. **Product Dossier & Risk-Class Matrix:** Category (`cosmetics` / `ordinary_food` / `health_supplement` / `medical_device` Class A/B vs C/D / `pharmacy`), required MOH dossier vs submitted dossier, validity expiry, and `44/2024/QH15` e-commerce eligibility.
3. **Advertising & Curative-Claim Scan:** Prohibited medical/curative claim findings (`16/2012/QH13`), Art. 27(2) Decree `15/2018/NĐ-CP` verbatim disclaimer status, and XNQC confirmation check.
4. **Verified Provenance & Disclaimer:** Canonical URIs, DVCQG TTHC codes & `has_drift_alert`, 8-digit HS schedules, immutable `version_id` UUIDs, separated non-operative `VBHN` callouts, official `https://dichvucong.gov.vn/` & `https://moh.gov.vn/` links, and the bilingual legal/medical/tax disclaimer above.
