---
name: vn-cloud-drive-legal-audit
description: Batch-audit `.docx`, `.md`, and `.txt` legal document folders across local synced directories, Google Drive API v3, and Microsoft Graph SharePoint/OneDrive for obsolete Vietnamese statutory citations, non-operative `VBHN` consolidated references, `#545` DVCQG TTHC drift (`2.002043` Enterprise Establishment, `1.001193` Birth Registration, `1.004602` International Travel Business Licensing), and Vietnam HS tariff codes using DOS Legal Core MCP tools (`verify_citation`, `check_effectiveness`, `get_procedure`, `search_procedures`, `get_hs_tariff`, `search_hs_codes`, `assess_regulatory_impact`) and REST v1 endpoints (`POST /citations/verify`, `POST /effectiveness`, `GET /procedures/{codeOrSlug}`, `GET /hs-codes/{code}`). Enforces destination-scoped credential isolation, ZIP/XXE-safe `.docx` extraction, SARIF 2.1.0 & formula-safe CSV reporting, and fail-closed verification.
---

# Vietnam Batch `.docx` / Cloud Drive Legal Folder Auditor (`api.dos.ai/mcp/law`)

Batch-audit `.docx`, `.md`, and `.txt` contracts, corporate SOPs, and legal templates stored in local synced directories, **Google Drive API v3**, or **Microsoft Graph SharePoint / OneDrive** document libraries against **DOS Legal Core** (`https://api.dos.ai/mcp/law` or `dos-law-check mcp-proxy` from `@dos.ai/law@0.55.0` with `$DOS_API_KEY`, and REST v1 `https://api.dos.ai/v1/law`).

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Mandatory Guardrails (Canonical `#545` TTHC Codes, VBHN Separation & Credential Isolation)

1. **NEVER swap canonical DVCQG Administrative Procedure (TTHC) codes:**
   - **`2.002043`** (and provincial variant `2.002043.H26`) — **Enterprise Establishment** (*Thành lập doanh nghiệp* / Đăng ký doanh nghiệp, `#545` Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` & Circular `01/2021/TT-BKHĐT` -> `68/2025/TT-BTC` legal-basis drift on `2025-07-01`).
   - **`1.001193`** — **Birth Registration** (*Đăng ký khai sinh*, Ministry of Justice — Law `60/2014/QH13` & Decree `123/2015/NĐ-CP`).
   - **`1.004602`** — **International Travel Business Licensing** (*Cấp giấy phép kinh doanh dịch vụ lữ hành quốc tế*, Ministry of Culture, Sports and Tourism — Law `09/2017/QH14` & Decree `168/2017/NĐ-CP`).
   - Always verify live dossier details and `has_drift_alert` via `get_procedure` and accept only `https://dichvucong.gov.vn/` `source_url` links.
2. **Audit major Vietnam statutory cutovers accurately as of `as_of_date` (`YYYY-MM-DD`):**
   - **Enterprise Registration (`#545`):** Decree `01/2021/NĐ-CP` -> **`168/2025/NĐ-CP`** (effective `2025-07-01`).
   - **Social Insurance (BHXH):** Law `58/2014/QH13` -> **`41/2024/QH15`** (effective `2025-07-01`).
   - **Value-Added Tax (VAT):** Law `13/2008/QH12` -> **`48/2024/QH15`** (effective `2025-07-01`, `5,000,000 VND` cashless threshold).
   - **E-Invoices:** Decree `123/2020/NĐ-CP` -> **`70/2025/NĐ-CP`** (`2025-06-01`) -> **`254/2026/NĐ-CP`** (effective `2026-07-01`).
   - **Personal Data Protection (PDPA):** Decree `13/2023/NĐ-CP` -> **Law `91/2025/QH15`** & **Decree `356/2025/NĐ-CP`** (effective `2026-01-01`).
3. **Strictly separate non-operative `VBHN` (*Văn bản hợp nhất*) from operative primary statutes:**
   - Any document referencing `vn/vbhn/...` or `<num>/VBHN-<agency>` MUST be flagged as a **non-operative administrative consolidation reference** (`WARN`) — never validate or present a `VBHN` as an operative amending act.
4. **Enforce strict cloud credential isolation, `.docx` archive safety & Closed-Core hygiene:**
   - **Destination-scoped credentials:** Send `GOOGLE_DRIVE_ACCESS_TOKEN` exclusively to `https://www.googleapis.com`; send `SHAREPOINT_ACCESS_TOKEN` exclusively to `https://graph.microsoft.com` (NEVER forward `Authorization` headers to `@microsoft.graph.downloadUrl` or cross-origin redirects); send `$DOS_API_KEY` exclusively to `https://api.dos.ai/v1/law` or `https://api.dos.ai/mcp/law`.
   - **Never pass `tenant_org_id`** in client payloads; redact `dos_sk_*`, `ya29.*`, JWTs, and `Bearer` tokens from all logs, caches, and reports.
   - **Safe `.docx` OOXML extraction:** Enforce compressed/inflated size caps, compression-ratio limits (`100:1`), CRC-32 validation, ZIP path-traversal rejection, encrypted-entry rejection, XXE (`<!DOCTYPE`/`<!ENTITY`) blocking, and local symlink containment (`O_NOFOLLOW`).
   - **Formula-safe CSV & SARIF 2.1.0:** Neutralize leading `=`, `+`, `-`, `@`, `\t`, `\r` cells on CSV export and emit valid SARIF 2.1.0 for GitHub Code Scanning.

## Batch Legal Folder & Cloud Drive Audit Workflow

### 1. Discover & Extract `.docx`, `.md`, and `.txt` Legal Files

1. Traverse the target folder (`local`, Google Drive API v3 `files.list` + `.docx` export for native Google Docs, or Microsoft Graph SharePoint `drives/{driveId}/items/{itemId}/children`).
2. Extract plain UTF-8 text safely from `word/document.xml` (for `.docx`) or `.md`/`.txt` files, and compute an incremental SHA-256 content hash keyed by `(provider, relPath, contentHash, asOfDate, mode)` while keeping `sync_hash` independent of `as_of_date` for idempotent downstream syncs.
3. Extract all candidate references per file: Canonical ELI/AKN URIs (`vn/{doc_type}/{year}/{slug}`), Vietnamese statutory document numbers (`NĐ-CP`, `QH14`, `QH15`, `TT-BTC`, `VBHN-...`), DVCQG TTHC codes (`^\d+\.\d{6}(?:\.[A-Z0-9]{2,12})?$`), and 6/8-digit Vietnam HS codes.

### 2. Verify Citations, Effectiveness, TTHC Drift & HS Codes via DOS Legal Core

1. **Canonical URIs:** Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)` to determine `"effective"`, `"amended"`, `"expired"`, or `"not_yet_effective"` status and modifying edges.
2. **Vietnamese Statutory Citations:** Call `verify_citation(claim_text, cited_doc_number, cited_article, as_of_date)` to confirm existence, point-in-time effectiveness, and immutable `version_id` UUIDs. Flag `"expired"` / `"contradicted"` / `"not_found"` as `HOLD` (`critical`/`high`), and flag `VBHN` references separately as `WARN`.
3. **DVCQG TTHC Codes:** Call `get_procedure(code_or_slug, as_of_date)` (or `search_procedures`) to verify canonical DVCQG identity (`2.002043` Enterprise Establishment, `1.001193` Birth Registration, `1.004602` International Travel Business Licensing) and surface `has_drift_alert` + `legal_bases[].drift_severity`.
4. **Vietnam HS Codes:** Call `get_hs_tariff(hs_code, as_of: <as_of_date>)` (or `search_hs_codes`) to verify 8-digit classification, active MFN/FTA schedules, and Decree provenance.
5. **High-Impact Amendment Briefs (Optional, Paid Tier):** Call `assess_regulatory_impact` on drifted core URIs to produce transition checklists with `human_review_required: true`.

### 3. Emit Deterministic Audit Register & CI Gate

Use the zero-dependency reference starter `examples/cloud-drive-legal-folder-auditor/src/cli.mjs` for reproducible local/CI/cloud runs:

- Local folder offline dry-run: `node examples/cloud-drive-legal-folder-auditor/src/cli.mjs --source local --folder <dir> --offline --as-of 2026-07-01`
- Google Drive / SharePoint live audit with SARIF 2.1.0 or formula-safe CSV and CI severity gate (`exit 2` on breach): `--source gdrive --folder-id <id> --format sarif --fail-on-severity high --out audit.sarif`

## Output Discipline

Structure every batch legal folder audit report with:

1. **Executive Summary:** `source` (`local` / `gdrive` / `sharepoint`), `as_of_date`, total files scanned (`.docx`/`.md`/`.txt`), cache hits, and finding counts by severity (`critical` / `high` / `medium` / `low`) + overall gate (`HOLD` / `WARN` / `ALLOW`).
2. **Per-File Findings Table:** relative path, extracted citation/TTHC/HS reference, point-in-time status, recommended operative replacement (e.g., `01/2021/NĐ-CP` -> `168/2025/NĐ-CP`, `58/2014/QH13` -> `41/2024/QH15`, `123/2020/NĐ-CP` -> `254/2026/NĐ-CP`), and immutable `version_id`.
3. **Separated VBHN & TTHC Drift Callouts:** non-operative `VBHN` references and drifted DVCQG procedures with sanitized `https://dichvucong.gov.vn/` and `https://luat.app/` links.
4. **Export Artifacts & Disclaimer:** SARIF 2.1.0 / formula-safe CSV / Markdown path, secret-redaction confirmation, and the bilingual disclaimer above.
