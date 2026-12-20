# Official Legal Templates & Forms (*Biểu mẫu pháp lý*)

Luat.app indexes official **Vietnamese Legal Templates & Forms (*Biểu mẫu pháp lý*)** sourced directly from National Public Service Portal administrative procedures (`procedure_attachment`) and statutory document appendices (`statutory_appendix`), so practitioners and AI agents can retrieve valid, official government forms with zero guesswork.

---

## 1. Official Government Source Anchoring

Every template record on Luat.app and the DOS Legal Core API carries a stable canonical ID (`proc:<slug>` for National Public Service Portal procedure attachments, `app:<slug>` for statutory document appendices) and strict government URL provenance:

- **Official Download & Source URLs (`download_url`, `source_url`):** Strictly validated `https://` URLs hosted on official Vietnamese government domains (`*.gov.vn`, `vbpl.vn`, or `quochoi.vn`). Unofficial third-party mirrors or cleartext `http://` links are never presented as official downloads.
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
  - `GET https://api.dos.ai/v1/law/templates` — Search by keyword (`q`), `domain`, `source_type` (`all|procedure|appendix`), `status` (`all|valid|amended|expired`), `as_of_date`, `page`, and `limit`.
  - `GET https://api.dos.ai/v1/law/templates/{id}` — Fetch full template detail, `preview_text`, official `download_url`/`source_url`, and linked `legal_bases`.
- **MCP Tools (`https://api.dos.ai/mcp/law`):**
  - `search_templates` and `get_template`
- **Agent Skill:** Install [`vn-legal-templates`](../open-ecosystem-hubs/ai-connectors-and-skills.md) (`npx skills add DOS/Luat --skill vn-legal-templates`) to enforce point-in-time `effectiveness_status` checks, strict `*.gov.vn` / `vbpl.vn` / `quochoi.vn` URL validation, and statutory `verify_citation` checks automatically.

## Related Documentation

- [REST API v1 (31 Operations)](../open-ecosystem-hubs/rest-api-v1.md)
- [MCP Server Tool Reference (18 Tools)](../mcp-protocol-and-registry/mcp-tools.md)
- [AI Connectors & 10 Agent Skills](../open-ecosystem-hubs/ai-connectors-and-skills.md)
