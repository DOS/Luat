---
name: vn-legal-templates
description: Search, verify, and cite Vietnamese Legal Templates, Forms & Curated Contracts (Biểu mẫu pháp lý & Hợp đồng mẫu) using DOS Legal Core MCP tools (`search_templates`, `get_template`, `check_effectiveness`, `verify_citation`) and REST v1 `.docx` export (`GET /v1/law/templates/{id}/docx`). Enforces point-in-time `effectiveness_status` + `as_of_date` checks, strict official Vietnamese government HTTPS URL validation (`https://*.gov.vn`, `https://vbpl.vn`, `https://quochoi.vn`) on `download_url`/`source_url`, curated `.docx` path validation (`^/v1/law/templates/curated:[a-z0-9]+(?:-[a-z0-9]+)*/docx$`), statutory `legal_bases` verification via `verify_citation` + immutable `version_id`, and NEVER fabricating unofficial download links or recommending expired forms.
---

# Vietnamese Official Legal Templates, Forms & Curated Contracts (`api.dos.ai/mcp/law`)

Search, inspect, and verify Vietnamese Legal Templates & Forms (*Biểu mẫu pháp lý* — National Public Service Portal procedure attachments, statutory document appendices, and curated contract templates with `.docx` export) via `https://api.dos.ai/mcp/law` (or `dos-law-check mcp-proxy` from `@dos.ai/law@0.47.0` with `DOS_API_KEY`).

## Mandatory Guardrails (Official Provenance, Effectiveness & Anti-Fabrication)

1. **Always check point-in-time `effectiveness_status` and `as_of_date`:**
   - Every template recommendation MUST state its canonical template `id` (`proc:<id>`, `app:<version_id>`, or `curated:<slug>`), `title`, `form_code` (if present), `source_type` (`procedure_attachment`, `statutory_appendix`, or `curated_contract`), `as_of_date`, and explicit `effectiveness_status` (`valid`, `amended`, `expired`, `not_yet_effective`, or `unknown`).
   - **NEVER recommend an `expired` form** for active filing or execution. If a form is `amended`, `expired`, `not_yet_effective`, or `unknown`, clearly flag that status and search for the superseding/valid form before advising the user.
2. **Strictly validate official Vietnamese government HTTPS URLs (`download_url` & `source_url`) and curated `.docx` paths:**
   - For `procedure_attachment` / `statutory_appendix` templates, only present `download_url` and `source_url` values returned verbatim by `search_templates` / `get_template` whose scheme is `https://` and whose host is strictly `*.gov.vn`, `vbpl.vn`, or `quochoi.vn` (never cleartext `http://`, third-party commercial template sites, blogs, or URL shorteners).
   - For `curated_contract` templates (`curated:<slug>`), validate `docx_download_path` strictly against `^/v1/law/templates/curated:[a-z0-9]+(?:-[a-z0-9]+)*/docx$` and fetch binary `.docx` files via `GET https://api.dos.ai/v1/law/templates/{id}/docx` (or `dos-law-check templates --id curated:<slug> --download-docx <file.docx>`). Always verify `placeholders[]`, `sections[]`, `curated_legal_bases[]`, and `compliance_notes[]` before drafting.
   - If `download_url` is `null` and `docx_download_path` is absent, state clearly that no verified official `.gov.vn` download link or curated `.docx` export is available and direct the user to the verified statutory `reader_node_uri` or `source_url` instead.
   - **NEVER fabricate or guess** a template ID, form code, or download URL.
3. **Verify every linked statutory basis (`legal_bases`) via `verify_citation` + `version_id`:**
   - Official forms are subordinate to their promulgating Decree, Circular, or Law (*Nghị định*, *Thông tư*, *Luật*).
   - For every relevant entry in `legal_bases[]` (`doc_uri`, `doc_number`, `doc_title`, `effectiveness_status`), call `check_effectiveness` and `verify_citation` at the user's target `as_of_date` to confirm the underlying statutory authority is currently in force and anchor claims to immutable `version_id` UUIDs.
   - If a later statute amended or repealed the underlying document, explicitly warn the user that the form may require updating and human legal/accounting review is required before submission.
4. **Fail closed on missing evidence:**
   - If `search_templates` returns zero matching items, report that no matching official template was found in the corpus rather than inventing a form number or unofficial link.

## Official Legal Templates Research Workflow

### 1. Discover Candidate Templates — `search_templates`

Call `search_templates` (Free-read tier) with optional filters:

- `q`: Vietnamese keyword, procedure title, or form code (1..200 chars, e.g., `"đăng ký doanh nghiệp"`, `"Mẫu số 01"`, `"khai thuế GTGT"`).
- `domain`: legal domain filter (1..160 chars, e.g., `"Doanh nghiệp"`, `"Thuế"`, `"Lao động"`).
- `source_type`: `"all"` (default), `"curated_contract"` (curated Vietnamese / bilingual VI-EN contract templates with `.docx` export), `"procedure"` (National Public Service Portal procedure attachments), or `"appendix"` (statutory document appendices).
- `status`: `"valid"` (recommended for current filing), `"all"`, `"amended"`, or `"expired"`.
- `as_of_date`: ISO date (`YYYY-MM-DD`) for point-in-time effectiveness evaluation.
- `page` (`1..1000`), `limit` (`1..100`).

Inspect returned `items[]` (`id`, `title`, `form_code`, `source_type`, `domain`, `issuing_body`, `effectiveness_status`, `download_url`, `docx_download_path`, `language`, `category`, `file_type`, `procedure_code`, `legal_basis_doc_uri`) alongside `counts_by_source` and `available_domains`.

### 2. Inspect Full Template Detail & Statutory Legal Bases — `get_template`

For every candidate template you intend to cite or deliver, call `get_template` with its exact canonical `id` (`proc:<id>`, `app:<version_id>`, or `curated:<slug>`) and `as_of_date`:

- Review `preview_text`, `placeholders`, `sections`, `compliance_notes`, `file_name`, `component_name`, and `procedure_name` to confirm the form or contract matches the user's filing/drafting context.
- Confirm `effectiveness_status` is `"valid"` on `as_of_date`.
- Verify `download_url` and `source_url` strictly use `https://` on `*.gov.vn`, `vbpl.vn`, or `quochoi.vn`, or for `curated:<slug>` verify `docx_download_path` matches `^/v1/law/templates/curated:[a-z0-9]+(?:-[a-z0-9]+)*/docx$` and export `.docx` via `GET /v1/law/templates/{id}/docx`.
- Extract all `legal_bases[]` and `curated_legal_bases[]` (`doc_uri`, `doc_number`, `doc_title`/`title`, `effectiveness_status`).

### 3. Verify Underlying Statutory Authority — `check_effectiveness` & `verify_citation`

For each relevant statutory basis in `legal_bases[]`:

1. Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)` to confirm the promulgating document is `"effective"` (not `"expired"` or `"amended"` without review).
2. Call `verify_citation(claim_text, cited_doc_number, cited_article, as_of_date)` for any filing requirement or statutory claim tied to the template, and record the immutable `version_id` UUID.

## Output Discipline

Structure every legal template brief with:

1. **Template Identity & Status:** `id`, `title`, `form_code`, `source_type`, `domain`, `issuing_body`, `procedure_code` (when present), `as_of_date`, and explicit `effectiveness_status`.
2. **Verified Official Download & Source Links:** validated `https://*.gov.vn` / `https://vbpl.vn` / `https://quochoi.vn` `download_url` (`file_type`, `file_name`) and `source_url` (or explicit notice if `null`).
3. **Verified Statutory Legal Bases (`legal_bases`):** each linked `doc_uri` / `doc_number`, point-in-time `effectiveness_status`, immutable `version_id`, and `verify_citation` verdict.
4. **Filing Disclaimer:** note that official agencies may update procedural attachments or local e-portal schemas; confirm with the receiving Vietnamese authority or qualified counsel before formal submission.
