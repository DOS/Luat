---
description: "Look up Vietnam 2/4/6/8-digit HS nomenclature codes, compare point-in-time MFN/VAT/SCT and 16 FTA tariff regimes, verify Decree provenance, and estimate import duty landed cost."
argument-hint: "<product description or 2/4/6/8-digit HS code> [--regime MFN|ATIGA|EVFTA|CPTPP|RCEP|...] [--as-of YYYY-MM-DD]"
---

# Vietnam HS Codes & FTA Tariff Lookup (`/dos-law:luat-hs`)

Search Vietnam's official Harmonized System (HS) nomenclature (2/4/6/8-digit codes), inspect point-in-time tariff schedules across all **21 canonical regimes**, verify promulgating Customs/FTA Decrees, and optionally calculate VND landed cost for `$ARGUMENTS` via `https://api.dos.ai/mcp/law` (`dos-law`) and REST v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer (EN):** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> **Tuyên bố miễn trừ trách nhiệm (VI):** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Pre-HTTP Input Validation & Non-Negotiable Guardrails

1. **Pin `as_of` / `as_of_date` (`YYYY-MM-DD`):** Extract `--as-of YYYY-MM-DD` from `$ARGUMENTS`; if omitted, resolve today's `YYYY-MM-DD` (`Asia/Ho_Chi_Minh`, UTC+7) and state it explicitly.
2. **Validate HS Inputs Before Any Tool/HTTP Call:**
   - `hs_code` MUST match `^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$` (strip formatting dots like `0901.21.10` -> `09012110`). Prefer **8-digit Vietnam national tariff lines** (`level: 8`) for customs classification and duty estimation.
   - `chapter` MUST match `^[0-9]{2}$`; `level` MUST be in `{2, 4, 6, 8}`.
   - `regime` MUST be one of the **21 canonical tariff regimes**:
     - **5 Base & Domestic Regimes:** `MFN`, `NORMAL`, `EXPORT`, `VAT`, `SCT`.
     - **16 Preferential FTA Regimes:** `ATIGA`, `ACFTA`, `AJCEP`, `VJEPA`, `AKFTA`, `AANZFTA`, `AIFTA`, `VKFTA`, `VCFTA`, `VN_EAEU`, `CPTPP`, `EVFTA`, `UKVFTA`, `RCEP`, `AHKFTA`, `VIFTA`.
3. **Mandatory Certificate of Origin (`co_form`) & `MFN` Fallback:**
   - Preferential FTA rates are **never automatic** — importers must meet Rules of Origin and submit the valid Certificate of Origin (`co_form`, e.g., `Form D` for `ATIGA`, `Form E` for `ACFTA`, `EUR.1 / REX` for `EVFTA`/`UKVFTA`, `Form AK` for `AKFTA`, `CPTPP C/O`, `RCEP C/O`).
   - Always display the `MFN` fallback rate alongside the best/requested FTA rate and explicitly state `co_form` (or note when `co_form` is `null`).
4. **Canonical URI, Decree Provenance & VBHN Primary-Source Check:**
   - Canonical URI grammar: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]` (`8..256` chars, lowercase ASCII).
   - Verify any non-null `source_doc_uri` (e.g., Circular `31/2022/TT-BTC`, Decree `26/2023/NĐ-CP`, FTA tariff Decrees) via `check_effectiveness` and `verify_citation` at `as_of_date`, surfacing `version_id` and `official_url`.
   - Require any non-null `source_url` to be `https://` on official Vietnamese government hosts (`*.gov.vn`, `vbpl.vn`, or `quochoi.vn`); flag null provenance for manual verification.
   - If a tariff legal basis resolves to a *Văn bản hợp nhất* (`VBHN`, `doc_type: "vbhn"`, or `get_law_as_of` `consolidation_type` + `official_source_disclaimer`), treat VBHN as consolidated reference only and verify the underlying primary Decree/Circular via `get_related_laws`, `check_effectiveness`, and `verify_citation`.
5. **Fail-Closed Anti-Fabrication Gate:**
   - **Never** invent tariff rates, quota thresholds, FTA eligibility, or USD/VND exchange rates.
   - If `search_hs_codes` returns `total: 0`, `get_hs_tariff` has no active rate for the requested `regime` on `as_of`, or statutory verification returns `insufficient_evidence` / `not_found`, fail closed and report that no verified entry exists.

## Step-by-Step Workflow

1. **Discover Candidate HS Codes (`search_hs_codes`):**
   - Call `search_hs_codes(query, chapter?, level?, regime?, as_of?, limit?)`.
   - Inspect `items[]`: `code`, `code_formatted`, `level`, `description_vi`, `description_en`, `unit_vi`, `mfn_rate_pct`, `best_fta_regime`, `best_fta_rate_pct`, `best_fta_co_form`, `source_doc_uri`, `source_url`, `valid_range`.
2. **Inspect Full Hierarchy & All 21 Regimes (`get_hs_tariff`):**
   - Call `get_hs_tariff(hs_code, regime?, as_of?)` for each candidate code.
   - Review `breadcrumb[]` and `children[]` (if `level < 8`, guide the user to the exact 8-digit national subheading).
   - Compare `rates[]`: `regime`, `rate_pct`, `rate_text`, `in_quota_rate_pct`, `out_quota_rate_pct`, `co_form`, `source_doc_uri`, `source_url`, `notes`, `effective_year`, and `valid_range`.
3. **Optional Deterministic Landed-Cost Estimate (`POST /v1/law/hs-codes/calculate` or CLI):**
   - When the user provides CIF value and asks for VND duty estimation, use REST v1 `POST https://api.dos.ai/v1/law/hs-codes/calculate` (or `dos-law-check hs calc <8-digit> --cif <amount> --currency VND|USD --exchange-rate <vnd> --regime <REGIME> --as-of <YYYY-MM-DD>`).
   - Require an explicit `exchange_rate_vnd` when `currency: "USD"` — never guess FX rates.
4. **Verify Decree Provenance (`check_effectiveness` & `verify_citation`):**
   - For the tariff's `source_doc_uri`, call `check_effectiveness(doc_uri_or_node_uri: source_doc_uri, as_of_date: <as_of>)` and `verify_citation` for any statutory claim, surfacing immutable `version_id` (`uuidv7`), `valid_range`, and `official_url`.

## Bilingual Output Format (EN / VI)

1. **HS Code Identity & Hierarchy / Mã HS & Phân cấp:** `code` (`code_formatted`), `level`, `description_vi` / `description_en`, `unit_vi`, `breadcrumb[]`, and `as_of` date.
2. **Tariff Schedule Comparison / So sánh biểu thuế (21 Regimes):** `MFN`, `VAT`, `SCT`, `NORMAL`/`EXPORT`, and best/requested FTA rate(s) with `valid_range` and quota notes (`in_quota_rate_pct` / `out_quota_rate_pct`).
3. **C/O & Rules of Origin / Lưu ý C/O & Quy tắc xuất xứ:** exact `co_form` required + `MFN` fallback.
4. **Landed-Cost Breakdown / Ước tính thuế & giá vốn (when requested):** `cif_value_vnd`, `import_duty_vnd`, `sct_vnd`, `vat_vnd`, `total_tax_vnd`, `landed_cost_vnd`.
5. **Verified Decree Provenance & Disclaimer / Nguồn Nghị định & Miễn trừ trách nhiệm:** `source_doc_uri`, `version_id`, official `https://*.gov.vn` / `vbpl.vn` / `quochoi.vn` `source_url` / `official_url`, VBHN caveats (if any), and the bilingual EN/VI disclaimer above.
