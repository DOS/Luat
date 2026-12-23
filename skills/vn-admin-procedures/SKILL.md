---
name: vn-admin-procedures
description: Search Vietnam's 7,145 official Administrative Procedures (Thủ tục hành chính — TTHC) from the National Public Service Portal (DVCQG, https://dichvucong.gov.vn/), inspect dossier checklists, statutory fees, processing times, execution steps, downloadable attachments, and deterministic point-in-time legal-basis drift alerts using DOS Legal Core MCP tools (`search_procedures`, `get_procedure`, `check_effectiveness`, `verify_citation`) and REST v1 endpoints (`GET /procedures`, `GET /procedures/{codeOrSlug}`). Enforces strict `https://dichvucong.gov.vn/` source verification, `as_of_date` legal-basis drift checks, and fail-closed anti-fabrication guardrails.
---

# Vietnam Administrative Procedures — TTHC (`api.dos.ai/mcp/law`)

Search and verify Vietnam's **7,145 official Administrative Procedures** (*Thủ tục hành chính* — TTHC) synchronized from the National Public Service Portal (*Cổng Dịch vụ công Quốc gia* — `https://dichvucong.gov.vn/`) via `https://api.dos.ai/mcp/law` (or `dos-law-check mcp-proxy` from `@dos.ai/law@0.37.0` with `DOS_API_KEY`) and REST v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Mandatory Guardrails (DVCQG Provenance & Legal-Basis Drift Alerts)

1. **Always verify canonical `https://dichvucong.gov.vn/` provenance:**
   - Every procedure returned by `search_procedures` or `get_procedure` carries an official `source_url` strictly prefixed with `https://dichvucong.gov.vn/`, along with its canonical `procedure_code` (e.g., `2.002043.H26`), `dvcqg_id`, `decision_number`, and `promulgating_agency_name`.
   - **NEVER** fabricate procedure codes, dossier requirements, processing times, fees, or DVCQG links. Only present values returned verbatim by `search_procedures` / `get_procedure`.
2. **Always surface Legal-Basis Drift Alerts (`has_drift_alert`, `legal_bases[].drift_alert`):**
   - Pass an explicit `as_of_date` (`YYYY-MM-DD`) to `get_procedure` (or `GET /procedures/{codeOrSlug}?as_of_date=...`) so each linked statutory legal basis (`legal_bases[]`) is evaluated deterministically against the bitemporal VBQPPL corpus.
   - Whenever `has_drift_alert: true` or any item in `legal_bases[]` has `drift_alert: true`, prominently warn the user with its `drift_severity` (`expired`, `partially_repealed`, `amended`, or `not_yet_effective`), `drift_message`, `doc_number`, and `doc_uri`, because the DVCQG procedure sheet may lag behind recent statutory amendments or repeals.
   - Call `check_effectiveness(doc_uri_or_node_uri: doc_uri, as_of_date: <as_of_date>)` and `verify_citation` for drifted or contested legal bases to anchor statutory claims to an immutable `version_id` UUID.
3. **Respect implementation level (`ministry` / `province` / `ward`) and online availability (`is_full_process` / `is_offline_only`):**
   - Clearly state which administrative tier executes the procedure (`is_ministry`, `is_province`, `is_ward`, `executing_agencies`) and whether full-process online filing (*dịch vụ công trực tuyến toàn trình*, `is_full_process: true`) is available or in-person submission (`is_offline_only: true`) is required.
4. **Fail closed on missing procedures or unlinked legal bases:**
   - If `search_procedures` returns `total_items: 0`, report that no matching DVCQG procedure was found rather than inventing a checklist.
   - If a legal basis has `doc_uri: null` (`linked_legal_basis_count < legal_basis_count`), note that the citation is not yet linked to a canonical VBQPPL URI and must be verified manually on `https://dichvucong.gov.vn/`.

## Vietnam Administrative Procedures (TTHC) Workflow

### 1. Discover Procedures — `search_procedures` (or `GET /procedures`)

Call `search_procedures` (Free-read tier) with:

- `q` (optional): Vietnamese keyword or DVCQG procedure code (`1..200` chars, e.g., `"đăng ký doanh nghiệp"`, `"2.002043.H26"`).
- `level` (optional): implementation level filter (`"ministry"`, `"province"`, or `"ward"`).
- `agency_code` (optional): promulgating agency code (`1..64` chars, e.g., `"G12"` for Ministry of Finance).
- `category` (optional): domain/category filter (`1..200` chars).
- `full_process` (optional): boolean filter for full-process online services (`true` / `false`).
- `page` (`1..1000`, default `1`) and `page_size` (`1..100`, default `20`).

Inspect `items[]` (`procedure_code`, `slug`, `name`, `promulgating_agency_name`, `executing_agencies`, `is_full_process`, `source_url`, `legal_basis_count`, `linked_legal_basis_count`, `has_drift_alert`).

### 2. Inspect Full Dossier, Fees, Steps & Drift Alerts — `get_procedure` (or `GET /procedures/{codeOrSlug}`)

For each relevant procedure, call `get_procedure` with:

- `code_or_slug`: canonical DVCQG procedure code (e.g., `"2.002043.H26"`) or slug.
- `as_of_date` (optional): ISO date (`YYYY-MM-DD`) for deterministic point-in-time legal-basis drift evaluation.

Review:
- `execution_methods[]`: submission channels, `processing_time` + `processing_time_unit`, and `fees[]` (`type`, `value`, `currency_name`, `description`).
- `execution_steps[]`: ordered `step_order`, `name`, and `description`.
- `execution_cases[]`: per-scenario `profile_components[]` (`name`, `original_qty`, `copy_qty`, `required`, `attachments[]`).
- `requirements_and_conditions` and `results[]`.
- `legal_bases[]`: `doc_number`, `doc_uri`, `effectiveness_status`, `is_partially_repealed`, `drift_alert`, `drift_severity`, and `drift_message`.
- `attachments[]`: downloadable official form metadata (`file_name`, `component_name`, `case_name`, `mime_type`).

### 3. Verify Drifted Statutory Bases — `check_effectiveness` & `verify_citation`

For any `legal_bases[]` item with `drift_alert: true` and a non-null `doc_uri`:

1. Call `check_effectiveness(doc_uri_or_node_uri: doc_uri, as_of_date: <as_of_date>)` to inspect the modifying edges (`amends`, `repeals`, `partially_repeals`) and active `valid_range`.
2. Call `verify_citation` when explaining statutory eligibility or deadline changes, recording the immutable `version_id` UUID.

## Output Discipline

Structure every TTHC guidance brief with:

1. **Procedure Identity & Scope:** `procedure_code`, `name`, `promulgating_agency_name`, `executing_agencies`, implementation level (`ministry`/`province`/`ward`), `is_full_process` / `is_offline_only`, `decision_number`, and `as_of_date`.
2. **Dossier Checklist & Forms:** required `profile_components[]` (original & copy quantities) per `execution_cases[]` scenario and attached form filenames (`attachments[]`).
3. **Submission Channels, Timelines & Fees:** `execution_methods[]` (`submission_method`, `processing_time`, `fees[]`) and `execution_steps[]`.
4. **Legal-Basis Drift Alerts:** explicit status of `has_drift_alert` and every drifted `legal_bases[]` item (`doc_number`, `doc_uri`, `drift_severity`, `drift_message`, verified via `check_effectiveness`).
5. **Verified DVCQG Source & Disclaimer:** canonical `https://dichvucong.gov.vn/` `source_url` and the non-professional-advice disclaimer above.
