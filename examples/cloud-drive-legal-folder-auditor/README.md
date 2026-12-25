# DOS.AI Vietnamese Law — Google Drive, SharePoint & Local Batch Legal Folder Auditor

> **Zero-dependency Node.js 20+ ESM batch folder auditor** for scanning local synced legal repositories, **Google Drive API v3** folders, and **Microsoft Graph SharePoint / OneDrive** document libraries (`.docx`, `.md`, `.txt`) for obsolete Vietnamese statutory citations, consolidated **VBHN** warnings, **DVCQG TTHC** legal-basis drift, and **HS tariff codes** via the DOS Legal Public API v1 (`https://api.dos.ai/v1/law`).

Vietnamese guide: [README.vi.md](./README.vi.md)

## Features

- **Pure `node:zlib` `.docx` + `.md` + `.txt` Extractor (`src/docx-reader.mjs`)**: Parses `.docx` OOXML archives (`word/document.xml`) directly using `node:zlib` (`inflateRawSync` with strict `maxOutputLength` cap) — zero third-party npm packages, zero Microsoft Word or LibreOffice required. Enforces compressed/inflated size caps, entry-count cap, 100:1 compression-ratio guard, CRC-32 verification, ZIP path-traversal rejection, encrypted-entry rejection, and XXE (`<!DOCTYPE`/`<!ENTITY`) blocking.
- **3 Source Adapters (`src/providers.mjs`)**:
  1. **Local Synced Folder (`--source local`)**: Audits local directories or desktop-synced Google Drive / OneDrive / SharePoint folders with strict realpath/symlink containment (`escapes_root`, `symlink_cycle`, `broken_symlink` guards) and `O_NOFOLLOW` reads.
  2. **Google Drive API v3 (`--source gdrive`)**: Paginated `files.list` recursive folder walk + `files.get?alt=media` for `.docx`/`.md`/`.txt` + automatic `.docx` export for native Google Docs (`application/vnd.google-apps.document`), pinned strictly to `https://www.googleapis.com`.
  3. **Microsoft Graph SharePoint / OneDrive (`--source sharepoint`)**: Paginated `drives/{driveId}/items/{itemId}/children` traversal pinned strictly to `https://graph.microsoft.com`, validating `@microsoft.graph.downloadUrl` (HTTPS + non-private-IP guard) and **stripping `Authorization` headers across cross-origin download redirects**.
- **Vietnamese Legal Drift, VBHN, TTHC & HS Auditor (`src/auditor.mjs`)**:
  - Audits **Canonical ELI/AKN URIs** (`vn/{doc_type}/{year}/{slug}`) via `POST /v1/law/effectiveness`.
  - Audits **Vietnamese statutory numbers** via `POST /v1/law/citations/verify`, including deterministic offline fixtures for:
    - Enterprise Registration (`#545`): Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` (effective `2025-07-01`)
    - Social Insurance: Law `58/2014/QH13` -> `41/2024/QH15` (effective `2025-07-01`)
    - Value-Added Tax: Law `13/2008/QH12` -> `48/2024/QH15` (effective `2025-07-01`)
    - E-Invoices: Decree `123/2020/NĐ-CP` -> `70/2025/NĐ-CP` (`2025-06-01`) -> `254/2026/NĐ-CP` (effective `2026-07-01`)
    - PDPA: Decree `13/2023/NĐ-CP` -> Law `91/2025/QH15` & Decree `356/2025/NĐ-CP` (`2026-01-01`)
  - Flags non-operative **VBHN** (*Văn bản hợp nhất*) consolidated texts separately from operative primary statutes.
  - Verifies canonical **DVCQG TTHC** codes (`2.002043`, `1.001193`, `1.004602`) via `GET /v1/law/procedures/{code}` and **Vietnam HS codes** via `GET /v1/law/hs-codes/{code}`.
  - **Incremental SHA-256 Content-Hash Cache**: Keyed by `(provider, relPath, contentHash, asOfDate, mode)` to skip unchanged files on the same audit date, while computing a stable `sync_hash` (strictly excluding `as_of_date`) for idempotent downstream syncs.
- **Deterministic Outputs & CI Gate (`src/reporters.mjs`, `src/cli.mjs`)**:
  - `--format markdown|json|sarif|csv` — valid **SARIF 2.1.0** for GitHub Code Scanning and **formula-injection-safe CSV** audit registers (`=`, `+`, `-`, `@`, `\t`, `\r` neutralized).
  - `--fail-on-severity critical|high|medium|low|none` exits with code `2` when breached.

## Quickstart

### 1. Offline Dry-Run on the Bundled Sample Folder (`.docx`, `.md`, `.txt`)

```bash
node examples/cloud-drive-legal-folder-auditor/src/cli.mjs \
  --source local \
  --folder examples/cloud-drive-legal-folder-auditor/samples \
  --offline \
  --as-of 2026-07-01
```

### 2. Emit SARIF 2.1.0 or Formula-Safe CSV with Incremental Cache & CI Gate

```bash
node examples/cloud-drive-legal-folder-auditor/src/cli.mjs \
  --source local \
  --folder examples/cloud-drive-legal-folder-auditor/samples \
  --offline \
  --as-of 2026-07-01 \
  --cache .dos-audit-cache.json \
  --format csv \
  --fail-on-severity high \
  --out legal-folder-register.csv
```

### 3. Audit a Live Google Drive Folder

Obtain a DOS Legal API key at [https://luat.app/api-mcp](https://luat.app/api-mcp) and a read-only Google OAuth token (`drive.readonly`):

```bash
export DOS_API_KEY="your_dos_api_key"
export GOOGLE_DRIVE_ACCESS_TOKEN="your_google_oauth_access_token"
node examples/cloud-drive-legal-folder-auditor/src/cli.mjs \
  --source gdrive \
  --folder-id "1AbCdEfGhIjKlMnOpQrStUvWxYz" \
  --format sarif \
  --out gdrive-audit.sarif
```

### 4. Audit a Live SharePoint / OneDrive Document Library

```bash
export DOS_API_KEY="your_dos_api_key"
export SHAREPOINT_ACCESS_TOKEN="your_microsoft_graph_access_token"
node examples/cloud-drive-legal-folder-auditor/src/cli.mjs \
  --source sharepoint \
  --drive-id "b!exampleDriveId" \
  --folder-id "root" \
  --format markdown
```

## Security Model

- **Destination-Scoped Credential Isolation**: `GOOGLE_DRIVE_ACCESS_TOKEN` is sent solely to `https://www.googleapis.com`; `SHAREPOINT_ACCESS_TOKEN` is sent solely to `https://graph.microsoft.com` (never forwarded to `@microsoft.graph.downloadUrl` or cross-origin redirects); `DOS_API_KEY` is sent solely to `https://api.dos.ai/v1/law` (or `beta-api.dos.ai`).
- **SSRF, Redirect, 413 & Deep Secret Redaction**: Blocks RFC1918/CGNAT/link-local/IPv6-ULA/metadata hosts, defaults to `redirect: "manual"`, enforces bounded JSON & binary download sizes, and deeply redacts `dos_sk_*`, `ya29.*`, JWTs, `Bearer`, and caller secrets from all logs, errors, cache files, and reports.
- **Official Source Verification**: Links strictly sanitized to `https://luat.app/` and `https://dichvucong.gov.vn/`.

## Testing

```bash
node --test examples/cloud-drive-legal-folder-auditor/test/*.test.mjs tests/cloud-drive-legal-folder-auditor.test.mjs
```

## Legal & Professional Advice Disclaimer

> Not legal advice, not tax advice, and not professional advice. Automated batch folder auditing, Vietnamese statutory citation verification, DVCQG administrative procedure (TTHC) drift checks, and HS tariff lookups are informational references only. Consolidated texts (**VBHN / Văn bản hợp nhất**) are non-operative editorial references and do not replace official primary statutes. Always verify official primary texts on [https://luat.app/](https://luat.app/) and [https://dichvucong.gov.vn/](https://dichvucong.gov.vn/) and consult qualified legal, tax, or customs counsel before acting.
