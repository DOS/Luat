# DOS.AI Vietnamese Law — Microsoft Word Add-in Starter

> **Zero-dependency Office.js Task Pane Add-in** for **Microsoft Word** (Desktop, macOS, and Word on the Web) built for Corporate Legal teams (**Legal Lead** / **Head of Corporate Legal**) to verify Vietnamese legal citations, detect expired or **VBHN** (*Văn bản hợp nhất*) consolidated clauses, look up **DVCQG** administrative procedures, and screen counterparty **MST** tax codes directly alongside contracts via the DOS Legal Public API v1 (`https://api.dos.ai/v1/law`).

Vietnamese guide: [README.vi.md](./README.vi.md)

## Features

- **Contract Clause Scanner (`Scan Selection`)**: Reads the currently highlighted Word clause via `Word.run` (or manual paste in standalone preview mode) and automatically detects:
  - **Vietnamese Statutory Citations & VBHN Consolidated Refs** -> verified against `POST /v1/law/citations/verify` with explicit separation between operative primary statutes and non-operative **VBHN** editorial references.
  - **Canonical ELI/AKN Legal URIs** (`vn/{doc_type}/{year}/{slug}`) -> point-in-time status checked via `POST /v1/law/effectiveness` (canonical REST v1 method per `docs/openapi-v1.yaml`).
  - **Counterparty Tax Codes (10-digit / 13-digit MST & 12-digit CCCD)** -> screened via `POST /v1/law/risk/lookup` (strictly `POST` JSON, never in URLs) with fail-closed **`HOLD`** and **`REFUSE`** compliance banners.
  - **DVCQG Administrative Procedure Codes** (e.g., `1.000123`, `2.002043.H26`) -> looked up via `GET /v1/law/procedures` and `GET /v1/law/procedures/{codeOrSlug}` including legal-basis drift alerts.
- **Corporate Legal Playbook & Bilingual Redline Checklist (`Playbook Redline` tab + `playbooks/vn-corporate-tech-game.json`)**: Runs 100% offline with zero external dependencies and ReDoS-safe linear-time phrase matching across 7 Vietnam Tech/Game/Fintech contract domains (**NDA**, **SaaS**, **Cross-border Licensing & Game Publishing**, **FCT Withholding Tax**, **PDPA — Law 91/2025/QH15 & Decree 356/2025/NĐ-CP**, **IP Ownership**, and **Governing Law / 8% Penalty Cap / Arbitration**), generating copy-ready bilingual EN/VI redline suggestions, review checklists, and statutory starting points to verify via DOS Legal API.
- **Word Review Comment Adapter (`src/word-adapter.js.example`)**: Reference `Word.run` helper to read selected text, insert secret-redacted compliance comments (`selection.insertComment`), and optionally highlight flagged citations.
- **Bilingual VI/EN Task Pane UI**: Zero inline `<script>`, zero `innerHTML`, strict CSP meta header, light/dark theme support, and always-visible non-legal/non-tax/non-professional-advice disclaimers.

## Security & Privacy Model

- **Zero External Runtime Dependencies**: Pure ES modules (`src/core.mjs`, `src/api-client.mjs`, `taskpane/taskpane.js`) with zero `node_modules` bundled.
- **Strict SSRF & Redirect Guards**: Outbound requests are pinned to `https://api.dos.ai/v1/law` or `https://beta-api.dos.ai/v1/law` (plus local loopback `http://127.0.0.1` / `http://localhost` / `http://[::1]` for offline tests) with `redirect: "error"` and bounded timeouts.
- **Session-Only API Key Storage**: Your `dos_sk_...` key is stored only in `sessionStorage` for the active Word session, never written to URLs, and automatically redacted from all error messages and Word comments.
- **Scoped Office Manifest (`manifest.xml`)**: Uses HTTPS-only URLs, pins `<AppDomains>` strictly to `https://api.dos.ai` and `https://beta-api.dos.ai`, and requests only `ReadWriteDocument` (no `<all_urls>`, no wildcard origins).

## Sideloading in Microsoft Word

1. Obtain a DOS.AI API key (`dos_sk_...`) from [https://luat.app/api-mcp](https://luat.app/api-mcp).
2. Host `examples/word-addin/` over HTTPS (for local development, serve over HTTPS on `https://localhost:3000` and update `<SourceLocation>`, `<bt:Url id="Taskpane.Url">`, and the icon URLs in `manifest.xml` to match your HTTPS host).
3. Sideload `manifest.xml` in Word:
   - **Word on the Web**: Open a document -> **Home** -> **Add-ins** -> **More Add-ins** -> **Upload My Add-in** -> select `manifest.xml`.
   - **Word on macOS**: Copy `manifest.xml` into `~/Library/Containers/com.microsoft.Word/Data/Documents/wef/` and restart Word.
   - **Word on Windows**: Add the folder containing `manifest.xml` as a Trusted Add-in Catalog in **File -> Options -> Trust Center -> Trust Center Settings -> Trusted Add-in Catalogs**.
4. Click **Verify Citations & MST** on the **Home** tab, open the gear icon (`⚙`), paste your `dos_sk_...` API key, and click **Save Settings**.

## Offline Testing (Node 22+)

Run the standalone offline test suite (unit, real loopback HTTP server, CSP/XSS DOM safety, and XML manifest validation):

```bash
node --test examples/word-addin/test/*.test.mjs
```

Or from inside `examples/word-addin/`:

```bash
node --test test/*.test.mjs
```

## Legal & Professional Advice Disclaimer

> Legal citation verification, effectiveness status, administrative procedure details, and MST risk screening results are automated informational references only and do **NOT** constitute legal, tax, or professional advice. Consolidated texts (**VBHN / Văn bản hợp nhất**) are non-operative editorial references only. Always verify against official primary statutes and consult qualified legal/tax counsel before executing contracts.
