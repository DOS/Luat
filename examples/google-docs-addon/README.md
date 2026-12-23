# DOS.AI Vietnamese Law — Google Docs Apps Script Add-on Starter

> **Zero-dependency Google Docs Apps Script Add-on** (`examples/google-docs-addon/`) mirroring `examples/word-addin/` and `examples/google-sheets/` so Vietnamese corporate legal, HR, and procurement teams on Google Workspace can verify legal citations, run offline Corporate Legal Playbook redline checklists, and look up HS/FTA tariffs & TTHC administrative procedures inline inside Google Docs via `https://api.dos.ai/v1/law`.

Vietnamese guide: [README.vi.md](./README.vi.md)

## Features

- **Legal Citation & VBHN Verifier (`Citations` tab)**: Reads the currently highlighted Google Docs clause via `DocumentApp.getActiveDocument().getSelection()`, extracts Vietnamese statutory citations, **VBHN** (*Văn bản hợp nhất*) references, and canonical ELI/AKN URIs (`vn/{doc_type}/{year}/{slug}`), and verifies them against `POST /v1/law/citations/verify` and `POST /v1/law/effectiveness` with explicit separation between operative primary statutes and non-operative VBHN editorial references.
- **Offline Corporate Legal Playbook & Bilingual Redline Checklist (`Playbook` tab + `PlaybookEngine.gs`)**: Runs 100% offline with zero external dependencies and ReDoS-safe linear-time phrase matching across 7 Vietnam Tech/Game/Fintech contract domains:
  - **NDA** (return/secure destruction safeguards)
  - **SaaS** (unlimited liability / indirect damages)
  - **Game/Tech Licensing** (G1/G2/G3/G4 license & content approval under Decree 147/2024/NĐ-CP)
  - **FCT Withholding Tax** (gross-up / net-of-tax risk under Circular 103/2014/TT-BTC)
  - **PDPA** (Law 91/2025/QH15 & Decree 356/2025/NĐ-CP transition from legacy Decree 13/2023/NĐ-CP & cross-border DPIA/TIA safeguards)
  - **IP Ownership** (Background IP vs Foreground IP assignment)
  - **Governing Law & Commercial Penalty Cap** (8% cap under Article 301 Commercial Law 36/2005/QH11)
  - Supports inserting secret-redacted, disclaimer-bearing review notes directly into the active Google Doc.
- **HS / FTA Tariff Lookup (`HS / FTA` tab)**: Search HS codes (`GET /v1/law/hs-codes`), inspect MFN & FTA tariff schedules (`GET /v1/law/hs-codes/{code}` across 21 regimes including `MFN`, `EVFTA`, `CPTPP`, `ATIGA`, `RCEP`, `UKVFTA`), and calculate deterministic landed costs (`POST /v1/law/hs-codes/calculate`).
- **TTHC / DVCQG Procedure Lookup (`TTHC` tab)**: Search (`GET /v1/law/procedures`) and inspect (`GET /v1/law/procedures/{codeOrSlug}`) Vietnamese administrative procedures with fail-closed legal-basis drift alerts and strict `https://dichvucong.gov.vn/` links.

## Security & Privacy Model

- **Zero External Runtime Dependencies**: Pure Apps Script V8 (`Code.gs`, `PlaybookEngine.gs`, `Sidebar.html`, `appsscript.json`).
- **Least-Privilege OAuth Scopes (`appsscript.json`)**: Requests only `documents.currentonly`, `script.container.ui`, and `script.external_request` (never broad Drive-wide access).
- **Strict URL Allowlists & Redirect Blocking**:
  - `appsscript.json` pins `urlFetchWhitelist` strictly to `https://api.dos.ai/v1/law/`.
  - `Code.gs` enforces `assertAllowedApiUrl_` (`https://api.dos.ai/v1/law/...`, no userinfo, no path traversal) and `followRedirects: false`.
  - Official TTHC links are strictly filtered through `sanitizeDvcqgUrl_` (`https://dichvucong.gov.vn/` only).
- **XSS-Safe Sidebar (`Sidebar.html`)**: Zero `innerHTML`, zero `outerHTML`, zero `insertAdjacentHTML`, zero `document.write`, zero inline `on*=` handlers, and zero `javascript:` URIs — all dynamic DOM nodes are built with `document.createElement` + `textContent`.
- **Secret Redaction**: `DOS_API_KEY` is stored in `PropertiesService.getUserProperties()` (or team `ScriptProperties`), never echoed back, and automatically redacted (`dos_sk_[REDACTED]`, `Bearer [REDACTED]`) from all errors and inserted Doc notes.

## Installation in Google Docs

### Option A — Apps Script Editor (2 minutes)
1. Obtain a DOS.AI API key (`dos_sk_...`) from [https://luat.app/api-mcp](https://luat.app/api-mcp).
2. Open any Google Doc -> **Extensions -> Apps Script**.
3. Enable **Show "appsscript.json" manifest file in editor** under **Project Settings** and paste `appsscript.json`.
4. Create `Code.gs`, `PlaybookEngine.gs`, and `Sidebar.html` using the files in `examples/google-docs-addon/`.
5. Save, reload the Google Doc, and open **Extensions -> DOS.AI Pháp luật VN -> Mở trợ lý Pháp luật DOS.AI**.
6. Click the gear icon (`⚙`) in the sidebar and save your `dos_sk_...` key.

### Option B — Google Workspace CLI (`clasp`)
```bash
cd examples/google-docs-addon
clasp create --type docs --title "DOS.AI Vietnam Law Add-on"
clasp push
```

## Offline Testing (Node 22+)

```bash
node --test examples/google-docs-addon/test/*.test.mjs
```

## Legal & Professional Advice Disclaimer

> Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
