# Official Legal Templates, Forms & Curated Contracts (*Biểu mẫu pháp lý & Hợp đồng mẫu*)

Luat.app indexes official **Vietnamese Legal Templates & Forms (*Biểu mẫu pháp lý*)** sourced directly from National Public Service Portal administrative procedures (`procedure_attachment`), statutory document appendices (`statutory_appendix`), and **Curated Contract Templates (`curated_contract`)** with binary Microsoft Word (`.docx`) export (`GET /v1/law/templates/{id}/docx`), so practitioners and AI agents can retrieve valid government forms and statutory-grounded contracts with zero guesswork.

---

## 1. Official Government Source Anchoring & Curated Contracts

Every template record on Luat.app and the DOS Legal Core API carries a stable canonical ID (`proc:<id>` for National Public Service Portal procedure attachments, `app:<version_id>` for statutory document appendices, or `curated:<slug>` for curated contract templates) and strict provenance:

- **Official Download & Source URLs (`download_url`, `source_url`):** Strictly validated `https://` URLs hosted on official Vietnamese government domains (`*.gov.vn`, `vbpl.vn`, or `quochoi.vn`). Unofficial third-party mirrors or cleartext `http://` links are never presented as official downloads.
- **Curated Contract Templates (`curated:<slug>` & `.docx` Export):** Structured Vietnamese (`vi`) and Vietnamese-English bilingual (`vi-en`) contracts across 5 practice categories (`lao-dong-nhan-su`, `thuong-mai-dich-vu`, `bat-dong-san-thue`, `doanh-nghiep-dau-tu`, `dan-su`), including `placeholders[]`, `sections[]`, `curated_legal_bases[]`, `compliance_notes[]`, and a verified `docx_download_path` (`^/v1/law/templates/curated:[a-z0-9]+(?:-[a-z0-9]+)*/docx$`) for direct binary `.docx` download.
- **File Metadata:** Download format (`docx`, `doc`, `pdf`, `html`), `file_name`, `form_code` (e.g., `Mẫu số 01`), `issuing_body`, `procedure_code`, and sanitized `preview_text`.
- **Linked Statutory Reader URI (`reader_node_uri`):** Direct link to the promulgating Decree, Circular, or Law appendix inside the Luat.app reader.

---

## 2. Point-in-Time Effectiveness Verification (`effectiveness_status` & `as_of_date`)

Forms expire or change whenever their promulgating Circular or Decree is amended. Luat.app evaluates every template against an explicit `as_of_date` (`YYYY-MM-DD`):

| Status | Meaning | Practitioner Guidance |
|---|---|---|
| **`valid`** | Currently effective on `as_of_date` | Safe to use for active filings after confirming receiving-agency local instructions |
| **`amended`** | Promulgating legal basis was amended | Review the latest amending Circular/Decree before filing |
| **`expired`** | Superseded or expired on `as_of_date` | Do **not** use for active filings; locate the superseding `valid` form |
| **`not_yet_effective`** | Promulgated for a future effective date | Use only for filings on or after the effective date |
| **`unknown`** | Effectiveness could not be deterministically confirmed | Verify manually against the issuing authority before submission |

---

## 3. Linked Statutory Legal Bases (`legal_bases`)

Every template detail (`GET /v1/law/templates/{id}`) lists its promulgating statutory `legal_bases[]` (`doc_uri`, `doc_number`, `doc_title`, `effectiveness_status`), enabling 1-click verification via `check_effectiveness` and `verify_citation` with immutable `version_id` UUIDs.

---

## 4. Programmatic & AI Access

Official Legal Templates & Forms are available on the **Free-read tier** via both REST and MCP:

- **REST API v1:**
  - `GET https://api.dos.ai/v1/law/templates` — Search by keyword (`q`), `domain`, `source_type` (`all|curated_contract|procedure|appendix`), `status` (`all|valid|amended|expired`), `as_of_date`, `page`, and `limit`.
  - `GET https://api.dos.ai/v1/law/templates/{id}` — Fetch full template or curated contract detail (`proc:<id>`, `app:<version_id>`, or `curated:<slug>`), `preview_text`, `placeholders`, `sections`, official `download_url`/`source_url` or `docx_download_path`, and linked `legal_bases`.
  - `GET https://api.dos.ai/v1/law/templates/{id}/docx` — Download the binary Microsoft Word (`.docx`) file for a curated contract template (`curated:<slug>`) with `application/vnd.openxmlformats-officedocument.wordprocessingml.document` `Content-Type` and RFC 6266 / RFC 5987 `Content-Disposition`.
- **MCP Tools (`https://api.dos.ai/mcp/law`):**
  - `search_templates` and `get_template`
- **Agent Skill:** Install [`vn-legal-templates`](../ecosystem/ai-connectors-and-skills.md) (`npx skills add DOS/Luat --skill vn-legal-templates`) to enforce point-in-time `effectiveness_status` checks, strict `*.gov.vn` / `vbpl.vn` / `quochoi.vn` URL validation, curated `.docx` path validation, and statutory `verify_citation` checks automatically.

## Related Documentation

- [REST API v1 (35 Operations)](../ecosystem/rest-api-v1.md)
- [MCP Server Tool Reference (20 Tools)](../mcp-tools.md)
- [AI Connectors & 10 Agent Skills](../ecosystem/ai-connectors-and-skills.md)
