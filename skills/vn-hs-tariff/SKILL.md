---
name: vn-hs-tariff
description: Search Vietnam HS nomenclature codes (2/4/6/8-digit), inspect point-in-time MFN/VAT/SCT and 16 preferential FTA tariff schedules, and estimate deterministic import duty landed cost using DOS Legal Core MCP tools (`search_hs_codes`, `get_hs_tariff`, `check_effectiveness`, `verify_citation`) and REST v1 endpoints (`GET /hs-codes`, `GET /hs-codes/{code}`, `POST /hs-codes/calculate`). Enforces strict `as_of` date evaluation, all 21 canonical tariff regimes, Certificate of Origin (`co_form`) reminders, official Decree provenance (`source_doc_uri`, `https://*.gov.vn`/`vbpl.vn`/`quochoi.vn` `source_url`), and fail-closed anti-fabrication guardrails.
---

# Vietnam HS Codes & FTA Tariff Schedules (`api.dos.ai/mcp/law`)

Search Vietnam's official Harmonized System (HS) nomenclature (2/4/6/8-digit codes), inspect point-in-time import/export & preferential FTA tariff rates across 21 canonical tariff regimes, and verify promulgating Customs/FTA Decrees via `https://api.dos.ai/mcp/law` (or `dos-law-check mcp-proxy` from `@dos.ai/law@0.40.0` with `DOS_API_KEY`) and REST v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Mandatory Guardrails (Point-in-Time `as_of`, Decree Provenance & C/O Compliance)

1. **Always anchor to an explicit `as_of` date (`YYYY-MM-DD`) and 8-digit national tariff line when computing duties:**
   - Every HS code lookup and tariff calculation MUST state the target `as_of` date (`YYYY-MM-DD`), the canonical `code` (2/4/6/8 digits) & `code_formatted`, full `level` hierarchy (`breadcrumb[]`), and the active `valid_range` (`[start, end]`).
   - Prefer an **8-digit Vietnam national tariff line** (`level: 8`, e.g., `09012110` / `0901.21.10`) for customs classification and duty estimation; if only a 2-, 4-, or 6-digit heading is provided, inspect `children[]` via `get_hs_tariff` to narrow down to the exact 8-digit subheading.
2. **Cover all 21 canonical tariff regimes accurately (5 base/domestic + 16 preferential FTAs):**
   - **5 Base & Domestic Tax Regimes:** `MFN` (Preferential Import Duty), `NORMAL` (Ordinary Import Duty), `EXPORT` (Export Duty), `VAT` (Value-Added Tax), `SCT` (Special Consumption Tax).
   - **16 Preferential FTA Regimes:** `ATIGA`, `ACFTA`, `AJCEP`, `VJEPA`, `AKFTA`, `AANZFTA`, `AIFTA`, `VKFTA`, `VCFTA`, `VN_EAEU`, `CPTPP`, `EVFTA`, `UKVFTA`, `RCEP`, `AHKFTA`, `VIFTA`.
   - **NEVER invent or guess** a tariff rate, quota threshold, or FTA eligibility. Only cite rates returned verbatim by `search_hs_codes`, `get_hs_tariff`, or `POST /hs-codes/calculate`.
3. **Always surface Certificate of Origin (`co_form`) reminders for preferential FTA rates:**
   - Preferential FTA rates (`ATIGA`, `EVFTA`, `CPTPP`, `RCEP`, `UKVFTA`, `ACFTA`, `AKFTA`, etc.) are **NOT automatic**: importers MUST satisfy the agreement's Rules of Origin and submit the valid Certificate of Origin (`co_form`, e.g., `Form D` for ATIGA, `Form E` for ACFTA, `EUR.1 / REX` for EVFTA/UKVFTA, `Form AK` for AKFTA, `CPTPP C/O`, `RCEP C/O`) to Vietnam Customs.
   - Always present the `MFN` fallback rate alongside the best preferential FTA rate and explicitly state `co_form` (or note when `co_form` is `null`).
4. **Verify statutory Decree provenance (`source_doc_uri`, `source_url`) via `check_effectiveness` & `verify_citation`:**
   - Vietnam HS nomenclature and tariff schedules are grounded in Circular 31/2022/TT-BTC, Decree 26/2023/NĐ-CP, and Vietnam's FTA tariff Decrees.
   - Only present `source_url` values using `https://` on official Vietnamese government hosts (`*.gov.vn`, `vbpl.vn`, or `quochoi.vn`).
   - When a user asks for statutory authority or legal compliance confirmation behind a tariff schedule, call `check_effectiveness(doc_uri_or_node_uri: source_doc_uri, as_of_date: <as_of>)` and `verify_citation` to anchor the Decree/Circular to an immutable `version_id` UUID.
5. **Fail closed on missing evidence or missing FX rates:**
   - If `search_hs_codes` returns `total: 0` or `get_hs_tariff` returns no active rate for the requested `regime` on `as_of`, report clearly that no matching verified tariff entry exists rather than guessing.
   - For `POST /hs-codes/calculate` with `currency: "USD"`, require an explicit `exchange_rate_vnd` from the user or Customs weekly FX table — never fabricate an exchange rate.

## Vietnam HS Code & FTA Tariff Workflow

### 1. Discover Candidate HS Codes — `search_hs_codes` (or `GET /hs-codes`)

Call `search_hs_codes` (Free-read tier) with:

- `query`: product description in Vietnamese or English, or HS code digits/prefix (1..200 chars, e.g., `"cà phê rang"`, `"roasted coffee"`, `"0901"`).
- `chapter` (optional): 2-digit HS chapter filter (`00`..`99`, e.g., `"09"`, `"84"`).
- `level` (optional): nomenclature depth (`2`, `4`, `6`, or `8`).
- `regime` (optional): one of the 21 canonical tariff regimes (`MFN`, `ATIGA`, `EVFTA`, `CPTPP`, `RCEP`, etc.).
- `as_of` (optional): ISO date (`YYYY-MM-DD`) for point-in-time tariff validity.
- `limit` (`1..50`, default `10`).

Inspect `items[]` (`code`, `code_formatted`, `level`, `description_vi`, `description_en`, `unit_vi`, `mfn_rate_pct`, `best_fta_regime`, `best_fta_rate_pct`, `best_fta_co_form`, `source_doc_uri`, `source_url`, `valid_range`).

### 2. Inspect Full Hierarchy & All 21 Regimes — `get_hs_tariff` (or `GET /hs-codes/{code}`)

For every candidate HS code you intend to cite, call `get_hs_tariff` with:

- `hs_code`: exact 2-, 4-, 6-, or 8-digit code (e.g., `"09012110"`).
- `regime` (optional): filter to a specific regime, or omit to compare all active regimes.
- `as_of` (optional): ISO date (`YYYY-MM-DD`).

Review:
- `breadcrumb[]` (parent 2/4/6-digit hierarchy) and `children[]` (narrower subheadings if `level < 8`).
- `rates[]`: each entry's `regime`, `rate_pct`, `rate_text`, `in_quota_rate_pct`, `out_quota_rate_pct`, `co_form`, `source_doc_uri`, `source_url`, `notes`, `effective_year`, and `valid_range`.

### 3. Deterministic Import Duty & Landed Cost — `POST /hs-codes/calculate` (or `dos-law-check hs calc`)

When the user needs a VND duty and landed-cost estimate, call REST v1 `POST https://api.dos.ai/v1/law/hs-codes/calculate` (or CLI `dos-law-check hs calc <8-digit> --cif <amount> [--currency VND|USD] [--exchange-rate <vnd>] [--regime <REGIME>] [--as-of <YYYY-MM-DD>]`):

- Report `cif_value_vnd`, `import_duty_rate_pct` / `import_duty_vnd`, `sct_rate_pct` / `sct_vnd`, `vat_rate_pct` / `vat_vnd`, `total_tax_vnd`, `landed_cost_vnd`, `co_form`, and `source_doc_uri`.
- Clearly note any special customs rules (`in_quota_rate_pct` / `out_quota_rate_pct`, anti-dumping duties, or specialized inspection permits not covered by base statutory schedules).

### 4. Verify Statutory Decree Authority — `check_effectiveness` & `verify_citation`

For the `source_doc_uri` attached to the HS nomenclature or tariff rate:

1. Call `check_effectiveness(doc_uri_or_node_uri: source_doc_uri, as_of_date: <as_of>)` to confirm the promulgating Decree or Circular is `"effective"` on `as_of`.
2. Call `verify_citation(claim_text, cited_doc_number, cited_article, as_of_date: <as_of>)` when making statutory claims about tariff schedules or exemptions, and record the immutable `version_id` UUID.

## Output Discipline

Structure every HS & FTA tariff brief with:

1. **HS Code Identity & Hierarchy:** `code` (`code_formatted`), `level`, `description_vi` / `description_en`, `unit_vi` / `unit_en`, `breadcrumb[]`, and `as_of` date.
2. **Tariff Rate Comparison:** `MFN` rate, applicable `VAT` / `SCT` / `NORMAL` / `EXPORT` rates, and best/requested preferential FTA rate(s) across the 16 FTAs with `valid_range` and quota notes (`in_quota_rate_pct` / `out_quota_rate_pct`).
3. **C/O & Rules of Origin Reminder:** exact `co_form` required for preferential FTA clearance plus `MFN` fallback if C/O is unavailable.
4. **Landed-Cost Breakdown (when calculated):** `cif_value_vnd`, `import_duty_vnd`, `sct_vnd`, `vat_vnd`, `total_tax_vnd`, and `landed_cost_vnd`.
5. **Verified Decree Provenance & Disclaimer:** `source_doc_uri`, official `https://*.gov.vn` / `vbpl.vn` / `quochoi.vn` `source_url`, `check_effectiveness` / `verify_citation` status, and the non-professional-advice disclaimer above.
