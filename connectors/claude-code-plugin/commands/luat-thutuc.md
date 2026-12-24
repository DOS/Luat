---
description: "Search Vietnam's 7,145 DVCQG Administrative Procedures (TTHC), inspect dossier checklists, fees, execution steps, official forms, and fail-closed point-in-time legal-basis drift alerts."
argument-hint: "<TTHC keyword or DVCQG procedure code/slug> [--level ministry|province|ward] [--as-of YYYY-MM-DD]"
---

# Vietnam Administrative Procedures — TTHC (`/dos-law:luat-thutuc`)

Search and verify Vietnam's **7,145 official Administrative Procedures** (*Thủ tục hành chính* — TTHC) from the National Public Service Portal (*Cổng Dịch vụ công Quốc gia* — `https://dichvucong.gov.vn/`) for `$ARGUMENTS` via `https://api.dos.ai/mcp/law` (`dos-law`) and REST v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer (EN):** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> **Tuyên bố miễn trừ trách nhiệm (VI):** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Pre-HTTP Input Validation & Mandatory TTHC Guardrails

1. **Pin `as_of_date` (`YYYY-MM-DD`):** Extract `--as-of YYYY-MM-DD` from `$ARGUMENTS`; if omitted, resolve today's `YYYY-MM-DD` (`Asia/Ho_Chi_Minh`, UTC+7) and pass it to `get_procedure` for deterministic legal-basis drift evaluation.
2. **Validate Inputs Before Any Tool/HTTP Call:**
   - `code_or_slug` MUST match `^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$` (reject `..`, slashes, or whitespace).
   - `level` (when provided) MUST be in `{"ministry", "province", "ward"}`.
3. **Strict `https://dichvucong.gov.vn/` Provenance:**
   - Every procedure returned by `search_procedures` or `get_procedure` MUST carry an official `source_url` strictly prefixed with `https://dichvucong.gov.vn/`, together with `procedure_code` (e.g., `2.002043.H26`) and `dvcqg_id`. Display `decision_number` and `promulgating_agency_name` when present, or report them as `"not published"` when `null`.
   - **Never** fabricate procedure codes, dossier requirements, processing times, statutory fees, or DVCQG URLs.
4. **Fail-Closed TTHC Legal-Basis Drift Warnings (`has_drift_alert`, `legal_bases[].drift_alert`):**
   - Always inspect `has_drift_alert` and every item in `legal_bases[]`.
   - Whenever `has_drift_alert === true` or any item has `drift_alert === true`, **prominently display a fail-closed drift warning** listing `doc_number`, `doc_uri`, `drift_severity` (`expired`, `partially_repealed`, `amended`, or `not_yet_effective`), and `drift_message` — warning that the DVCQG procedure sheet may lag behind statutory amendments or repeals.
   - Do **not** present a drifted or repealed legal basis as currently valid without verifying the current statutory text via `check_effectiveness` and `verify_citation`.
5. **Canonical URI & VBHN Primary-Source Verification:**
   - Canonical URI grammar: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]` (`8..256` chars, lowercase ASCII).
   - For drifted or contested `legal_bases[]` with a non-null `doc_uri`, call `check_effectiveness(doc_uri_or_node_uri: doc_uri, as_of_date)` and `verify_citation`, surfacing `version_id` (`uuidv7`), `valid_range`, and `official_url`.
   - If any legal basis resolves to a *Văn bản hợp nhất* (`VBHN`, `doc_type: "vbhn"`, or `get_law_as_of` `consolidation_type` + `official_source_disclaimer`), treat VBHN as consolidated reference only and verify the primary promulgating/amending statutes via `get_related_laws`, `check_effectiveness`, and `verify_citation`.
6. **Fail-Closed Abstention on Missing Procedures or Unlinked Bases:**
   - If `search_procedures` returns `total_items: 0`, report that no matching DVCQG procedure was found rather than inventing a checklist.
   - If `legal_bases[]` contains `doc_uri: null` (`linked_legal_basis_count < legal_basis_count`), flag those entries for manual verification on `https://dichvucong.gov.vn/`.
   - If statutory verification yields `insufficient_evidence` or `not_found`, abstain explicitly.

## Step-by-Step Workflow

1. **Discover Procedures (`search_procedures`):**
   - Call `search_procedures(q?, level?, agency_code?, category?, full_process?, page?, page_size?)`.
   - Inspect `items[]`: `procedure_code`, `slug`, `name`, `promulgating_agency_name`, `executing_agencies`, `is_full_process`, `source_url`, `legal_basis_count`, `linked_legal_basis_count`, `has_drift_alert`.
2. **Inspect Full Dossier, Fees, Steps & Drift Alerts (`get_procedure`):**
   - Call `get_procedure(code_or_slug, as_of_date)`.
   - Extract:
     - Implementation tier (`is_ministry`, `is_province`, `is_ward`, `executing_agencies`) and filing mode (`is_full_process` online vs `is_offline_only` in-person).
     - `execution_methods[]`: submission channels, `processing_time` + `processing_time_unit`, and `fees[]` (`type`, `value`, `currency_name`, `description`).
     - `execution_steps[]`: ordered `step_order`, `name`, `description`.
     - `execution_cases[]`: per-scenario `profile_components[]` (`name`, `original_qty`, `copy_qty`, `required`, `attachments[]`), `requirements_and_conditions`, `results[]`, and `attachments[]`.
     - `legal_bases[]`: `doc_number`, `doc_uri`, `effectiveness_status`, `is_partially_repealed`, `drift_alert`, `drift_severity`, `drift_message`.
3. **Verify Drifted Legal Bases & Cross-Check Official Templates:**
   - For every `legal_bases[]` entry with `drift_alert === true` and non-null `doc_uri`, call `check_effectiveness` + `verify_citation` (and `get_related_laws` to surface superseding rules).
   - Optionally call `search_templates` / `get_template(id, as_of_date?)` (`proc:<id>`, `app:<version_id>`, `curated:<slug>` + `docx_download_path`) to surface official downloadable forms on `*.gov.vn` / `vbpl.vn` / `quochoi.vn`.

## Bilingual Output Format (EN / VI)

1. **Procedure Identity & Tier / Thông tin TTHC & Cấp thực hiện:** `procedure_code`, `name`, `promulgating_agency_name`, `executing_agencies`, tier (`ministry`/`province`/`ward`), `is_full_process` / `is_offline_only`, `decision_number`, and `as_of_date`.
2. **Dossier Checklist & Forms / Thành phần hồ sơ & Biểu mẫu:** `profile_components[]` (original/copy quantities) per `execution_cases[]` and `attachments[]`.
3. **Channels, Timelines & Fees / Cách thức, Thời hạn & Lệ phí:** `execution_methods[]` and ordered `execution_steps[]`.
4. **Legal-Basis Drift Alerts / Cảnh báo độ trễ căn cứ pháp lý (Fail Closed):** `has_drift_alert` status, every `drift_alert === true` item (`doc_number`, `doc_uri`, `drift_severity`, `drift_message`, `version_id`, `official_url`), VBHN caveats, and any unlinked `doc_uri: null` items.
5. **Verified DVCQG Source & Disclaimer / Nguồn DVCQG & Miễn trừ trách nhiệm:** canonical `https://dichvucong.gov.vn/` `source_url` and the bilingual EN/VI disclaimer above.
