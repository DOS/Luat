---
name: vn-customs-co-audit
description: Audit Vietnam import/export customs declarations (VNACCS/VCIS CSV and Commercial Invoice JSON batches), validate 8-digit HS nomenclature, verify all 21 tariff regimes (MFN/NORMAL/EXPORT/VAT/SCT + 16 preferential FTAs) & Certificate of Origin (`co_form` / origin-country eligibility), compute cascading VND landed duty -> SCT -> VAT deltas, and inspect DVCQG TTHC drift using DOS Legal Core MCP tools (`search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`, `check_effectiveness`, `verify_citation`) and REST v1 endpoints (`GET /hs-codes`, `GET /hs-codes/{code}`, `POST /hs-codes/calculate`, `GET /procedures/{codeOrSlug}`). Enforces strict `as_of` dates, fail-closed `HOLD > WARN > ALLOW` gates, official `https://*.gov.vn` provenance, and non-operative VBHN separation.
---

# Vietnam Customs HS, 21-Regime FTA C/O & Landed-Tax Audit (`api.dos.ai/mcp/law`)

Verify Vietnam customs shipment lines, Harmonized System (HS) classification, preferential Free Trade Agreement (FTA) Certificate of Origin (`C/O`) compliance, cascading VND import tax calculations (`CIF -> Import Duty -> SCT -> VAT`), and linked DVCQG administrative procedures (*TTHC*) via `https://api.dos.ai/mcp/law` (or `dos-law-check mcp-proxy` from `@dos.ai/law@0.55.0` with `$DOS_API_KEY`) and REST v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Mandatory Fail-Closed Compliance Gates (`HOLD` > `WARN` > `ALLOW`)

1. **Enforce `HOLD` (Block VNACCS/VCIS Transmission) on any critical customs discrepancy:**
   - Missing, malformed, or non-8-digit Vietnam national tariff line (`level !== 8`), unknown HS code (`404`), or upstream DOS API timeout/5xx/redirect failure.
   - Missing/invalid CIF value or USD CIF missing an explicit `exchange_rate_vnd` from the user or Vietnam Customs weekly FX schedule — **never fabricate an FX rate**.
   - Unsupported import duty regime (e.g., passing `VAT`, `SCT`, or `EXPORT` as an import tariff regime) or claimed FTA unavailable for the HS line on `as_of`.
   - **For preferential FTA claims (`ATIGA`, `EVFTA`, `CPTPP`, `RCEP`, `ACFTA`, `AKFTA`, etc.):** Missing `co_form`, mismatched C/O form for the claimed FTA (e.g., submitting `Form D` for `EVFTA`), or ineligible `origin_country` (e.g., `CN` claiming `EVFTA` or `DE` claiming `ATIGA`). **Do NOT place non-preferential `MFN` or `NORMAL` shipments on `HOLD` solely because `co_form` is absent** — preferential Certificates of Origin are required only when claiming preferential FTA tariff rates.
   - Referenced Customs/Tariff/VAT statutory decree expired as of `declaration_date` (`as_of_date`).
2. **Emit `WARN` (Licensed Customs Broker Review Recommended) on non-blocking compliance findings:**
   - Valid `co_form` matching the claimed FTA but `co_number` omitted prior to filing.
   - **Suboptimal FTA choice (`SUBOPTIMAL_FTA_CHOICE`):** an eligible preferential FTA for `origin_country` produces a lower total VND tax than the claimed regime (e.g., `MFN` claimed when `EVFTA` / `ATIGA` / `CPTPP` / `RCEP` yields savings).
   - **DVCQG TTHC Legal-Basis Drift (`TTHC_LEGAL_BASIS_DRIFT`):** linked procedure sheet cites expired statutes (e.g., `#545` Decree `01/2021/NĐ-CP` superseded by `168/2025/NĐ-CP` on `2025-07-01`).
   - Non-operative **VBHN** (*Văn bản hợp nhất*, `vn/vbhn/...`) cited as if it were an operative amending decree.
3. **Cover all 21 canonical tariff regimes & official C/O matrix accurately:**
   - **5 Base & Domestic Tax Regimes:** `MFN`, `NORMAL`, `EXPORT`, `VAT` (annotated with **VAT Law `48/2024/QH15`** effective `2025-07-01`), `SCT`.
   - **16 Preferential FTA Regimes & C/O Forms:**
     - `ATIGA` (`Form D` / e-Form D / AWSC) — ASEAN
     - `ACFTA` (`Form E`) — ASEAN–China
     - `AKFTA` (`Form AK`) — ASEAN–Korea
     - `VKFTA` (`Form VK` / `KV`) — Vietnam–Korea
     - `AJCEP` (`Form AJ`) — ASEAN–Japan
     - `VJEPA` (`Form VJ` / `JV`) — Vietnam–Japan
     - `AANZFTA` (`Form AANZ`) — ASEAN–Australia–New Zealand
     - `AIFTA` (`Form AI`) — ASEAN–India
     - `VCFTA` (`Form VC`) — Vietnam–Chile
     - `VN_EAEU` (`Form EAV`) — Vietnam–Eurasian Economic Union
     - `CPTPP` (`CPTPP C/O` / Self-Cert) — CPTPP Parties
     - `EVFTA` (`EUR.1` / `REX` self-certification) — EU 27 Member States
     - `UKVFTA` (`EUR.1 UK` / UK Origin Declaration) — United Kingdom (`GB`)
     - `RCEP` (`Form RCEP` / RCEP Declaration of Origin) — RCEP Parties
     - `AHKFTA` (`Form AHK`) — ASEAN–Hong Kong
     - `VIFTA` (`Form VI` / VIFTA Declaration) — Vietnam–Israel
4. **Closed-Core & Security Hygiene:**
   - Authenticate strictly with server-side `$DOS_API_KEY` (`Authorization: Bearer $DOS_API_KEY`) against `https://api.dos.ai/mcp/law` or `https://api.dos.ai/v1/law`.
   - Never pass `tenant_org_id` in client payloads (always bound server-side) and never print or embed real `dos_sk_*` credentials.
   - Only present `source_url` / `official_url` on `https://*.gov.vn` (including `https://www.customs.gov.vn/`, `https://dichvucong.gov.vn/`), `vbpl.vn`, or `quochoi.vn`.
   - Neutralize leading formula characters (`=`, `+`, `-`, `@`, `\t`, `\r`) whenever exporting audited CSV registers.

## Vietnam Customs, HS & FTA C/O Audit Workflow

### 1. Validate 8-Digit HS Nomenclature & All 21 Regimes — `search_hs_codes` & `get_hs_tariff`

1. If a shipment line only provides a product description or 2/4/6-digit prefix, call `search_hs_codes(query, chapter, level: 8, regime, as_of: <declaration_date>, limit: 10)` to narrow down to an exact 8-digit national tariff line (`code`, `code_formatted`).
2. Call `get_hs_tariff(hs_code, as_of: <declaration_date>)` (omitting `regime` first to compare all eligible regimes for `origin_country`, or passing `regime` for targeted verification) to inspect `breadcrumb[]`, `rates[]` (`MFN`, `VAT`, `SCT`, and active FTAs), `co_form`, `in_quota_rate_pct` / `out_quota_rate_pct`, `source_doc_uri`, `source_url`, and `valid_range`.

### 2. Compute Cascading Import Duty -> SCT -> VAT Landed Cost — `POST /hs-codes/calculate`

Call REST v1 `POST https://api.dos.ai/v1/law/hs-codes/calculate` (or CLI `dos-law-check hs calc <8-digit> --cif <amount> --currency VND|USD [--exchange-rate <vnd>] --regime <REGIME> --as-of <YYYY-MM-DD>`):

- Verify deterministic cascading tax math in VND:
  - `import_duty_vnd = cif_value_vnd * import_duty_rate_pct / 100`
  - `sct_vnd = (cif_value_vnd + import_duty_vnd) * sct_rate_pct / 100`
  - `vat_vnd = (cif_value_vnd + import_duty_vnd + sct_vnd) * vat_rate_pct / 100`
  - `total_tax_vnd = import_duty_vnd + sct_vnd + vat_vnd`
  - `landed_cost_vnd = cif_value_vnd + total_tax_vnd`
- Compare the claimed regime against `MFN` and the lowest eligible FTA for `origin_country` to quantify VND savings and detect `SUBOPTIMAL_FTA_CHOICE`.
- For batch VNACCS CSV / Commercial Invoice JSON audits, pair with the reference starter `examples/vn-customs-logistics-co-checker/src/cli.mjs` (`--offline` dry-run or live `https://api.dos.ai/v1/law` with `--fail-on-hold`).

### 3. Verify Statutory Decrees & Linked DVCQG TTHC Procedures — `check_effectiveness`, `verify_citation`, `get_procedure`

1. Call `check_effectiveness(doc_uri_or_node_uri: source_doc_uri, as_of_date: <declaration_date>)` and `verify_citation` for promulgating tariff/customs/VAT statutes (e.g., Circular `31/2022/TT-BTC`, Decree `26/2023/NĐ-CP`, Law `48/2024/QH15`, FTA tariff Decrees `116/2022/NĐ-CP` / `126/2022/NĐ-CP`), anchoring claims to immutable `version_id` UUIDs.
2. When specialized permits or enterprise/licensing DVCQG procedures are referenced, call `search_procedures` / `get_procedure(code_or_slug, as_of_date: <declaration_date>)` — keeping canonical procedure codes accurate (e.g., `2.002043` Enterprise Establishment `#545` Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP`, `1.001193` Birth Registration, `1.004602` International Travel Business Licensing) and surfacing `has_drift_alert` + official `https://dichvucong.gov.vn/` `source_url`.

## Output Discipline

Structure every customs C/O & landed-tax audit report with:

1. **Overall Gate Decision:** `HOLD`, `WARN`, or `ALLOW` per shipment line and batch summary, anchored to `declaration_date` (`as_of`).
2. **HS & 21-Regime Comparison:** 8-digit `code` (`code_formatted`), `origin_country`, claimed `regime` vs `MFN` vs best eligible FTA, `co_form` requirement, and any `SUBOPTIMAL_FTA_CHOICE` or origin/C/O mismatch findings.
3. **Cascading VND Landed-Tax Breakdown:** `cif_value_vnd`, `import_duty_vnd`, `sct_vnd`, `vat_vnd` (noting Law `48/2024/QH15` from `2025-07-01`), `total_tax_vnd`, `landed_cost_vnd`, and MFN-vs-FTA savings delta.
4. **Statutory & DVCQG Provenance:** `source_doc_uri`, immutable `version_id`, official `https://*.gov.vn` / `https://dichvucong.gov.vn/` links, separate non-operative `VBHN` callouts (if any), and the bilingual disclaimer above.
