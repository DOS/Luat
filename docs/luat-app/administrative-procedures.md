# Vietnam Administrative Procedures (*Thủ tục hành chính — TTHC*)

Luat.app indexes **7,145 official Vietnamese Administrative Procedures** (*Thủ tục hành chính — TTHC*) synchronized from the National Public Service Portal (*Cổng Dịch vụ công Quốc gia* — `https://dichvucong.gov.vn/`), linked deterministically to our bitemporal VBQPPL legal corpus so citizens, enterprises, legal teams, and AI agents can inspect dossier checklists, statutory fees, processing timelines, execution steps, downloadable form attachments, and real-time **Legal-Basis Drift Alerts** (`as_of_date`).

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and administrative information only — always verify against official Vietnamese statutory texts and `https://dichvucong.gov.vn/` and consult a licensed lawyer or certified adviser before submitting official filings.

---

## 1. DVCQG Coverage & Deterministic Legal-Basis Drift Alerts

Every procedure returned by Luat.app and the DOS Legal Core API carries official DVCQG provenance (`source_url` strictly prefixed with `https://dichvucong.gov.vn/`), implementation tier flags (`is_ministry`, `is_province`, `is_ward`, `is_other_agency`), online channel indicators (`is_full_process`, `is_non_territorial`, `is_offline_only`), and deterministic legal-basis verification:

- **Implementation Levels (`level`):** `ministry` (central ministry), `province` (provincial / municipal), and `ward` (commune / ward).
- **Legal-Basis Drift Alerts (`has_drift_alert`, `legal_bases[].drift_alert`):** Whenever a cited VBQPPL linked via `doc_uri` is no longer fully effective as of `as_of_date`, Luat.app flags the procedure with deterministic `drift_severity`:
  - `expired` — Cited legal basis has expired.
  - `partially_repealed` — Cited legal basis has been partially repealed.
  - `amended` — Cited legal basis has been amended or supplemented.
  - `not_yet_effective` — Cited legal basis is not yet effective on `as_of_date`.
- **Structured Dossier & Workflow:** `execution_methods[]` (channels, `processing_time`, `fees[]`), `execution_steps[]`, `execution_cases[]` with `profile_components[]` (`original_qty`, `copy_qty`, `required`, `attachments[]`), `requirements_and_conditions`, `results[]`, and `attachments[]`.

---

## 2. Programmatic & AI Access (Free-Read Tier)

Vietnamese Administrative Procedures (TTHC) lookup is available on the **Free-read tier (`AccessFreeRead`)** via both REST API v1 and Streamable HTTP MCP:

- **REST API v1 (`https://api.dos.ai/v1/law`):**
  - `GET /procedures` — Search 7,145 DVCQG procedures by keyword/code (`q`), implementation `level` (`ministry|province|ward`), `agency_code`, `category`, `full_process` boolean, `page`, and `page_size`.
  - `GET /procedures/{codeOrSlug}` — Fetch full TTHC detail by canonical DVCQG code (e.g., `2.002043.H26`) or slug, with optional `as_of_date` (`YYYY-MM-DD`) for point-in-time legal-basis drift evaluation.
- **MCP 2025-03-26 Tools (`https://api.dos.ai/mcp/law`):**
  - `search_procedures` — Free-tier, read-only TTHC discovery across 7,145 DVCQG procedures.
  - `get_procedure` — Free-tier, read-only full TTHC dossier checklist, fees, timelines, attachments, and legal-basis drift alerts.
- **8 Official Zero-Dependency SDKs & 7/7 CLI `dos-law-check procedures` Parity:** Available in TypeScript (`@dos.ai/law`), Python (`dos-law` sync & async), Go, PHP, .NET, Java, Rust, and Ruby (`dos-law` gem, `v0.53.0`), with 7/7 CLIs exposing `dos-law-check procedures` (`--validate-code`, `search`, `detail`, `--mock`).
- **Ecosystem Starters, Office & No-Code Automation (`v0.53.0`):**
  - **Microsoft Word Add-in & Google Docs Add-on Starters (`examples/word-addin/`, `examples/google-docs-addon/`):** Corporate Legal taskpanes/sidebars for contract citation verification, VBHN detection, Corporate Legal Playbook redline checklists, Vietnamese MST/HS/FTA checks, and DVCQG TTHC lookup.
  - **5 Chat Bots (`/thutuc` / `/luat thutuc`):** Zalo OA, Slack/Lark, Telegram, Discord, and Microsoft Teams starters.
  - **3 Extensions:** Chrome/Edge Browser Extension, VS Code Extension, and Raycast Extension with DVCQG `https://dichvucong.gov.vn/` detection and TTHC lookup.
  - **Scenario 7, Spreadsheets & 3 No-Code Workflow Suites:** Bruno/Postman/Insomnia Scenario 7 (`07-admin-procedures-drift-audit`), Google Sheets & Microsoft Excel Office Scripts TTHC helpers, plus n8n, Make.com, and Zapier TTHC drift alert templates.
  - **Docs Portal Offline TTHC Inspector (`site/#tthc-inspector`):** 100% client-side, zero-network `ProcedureCodeOrSlug` & `https://dichvucong.gov.vn/` URL validator with 1-click REST & `dos-law-check procedures` snippets.
- **Agent Skill (`vn-admin-procedures`):** Install `npx skills add DOS/Luat --skill vn-admin-procedures` to enforce strict `https://dichvucong.gov.vn/` provenance, `as_of_date` legal-basis drift checks, and fail-closed guardrails.

## Related Documentation

- [REST API v1 (37 Operations)](../ecosystem/rest-api-v1.md)
- [MCP Server Tool Reference (22 Tools)](../mcp-tools.md)
- [Zero-Dependency SDKs (8 Languages)](../ecosystem/sdks.md)
- [AI Connectors & 20 Agent Skills (`vn-admin-procedures`)](../ecosystem/ai-connectors-and-skills.md)
