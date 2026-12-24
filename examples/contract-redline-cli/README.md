# DOS.AI Vietnamese Law — Standalone Contract Redline & Corporate Legal Playbook CLI

> **Zero-dependency Node.js 20+ ESM CLI starter** for auditing `.docx`, `.md`, and `.txt` contracts on Linux, macOS, Windows, and CI/CD pipelines **without Microsoft Word**, powered by deterministic Corporate Legal Playbook JSON rulesets and live/offline DOS Legal Core citation verification (`https://api.dos.ai/v1/law`).

Vietnamese guide: [README.vi.md](./README.vi.md)

## Features

- **Pure Node.js `.docx`, `.md`, and `.txt` Reader (`src/docx-reader.mjs`)**: Parses `.docx` OOXML archives directly with `node:zlib` (`inflateRawSync` with strict `maxOutputLength` cap) and a minimal ZIP EOCD / Central Directory / Local File Header reader targeting `word/document.xml` — zero third-party packages, zero LibreOffice/Word installation required.
- **Deterministic Corporate Legal Playbook (`playbooks/vn-corporate-playbook.json`)**: Linear-time, ReDoS-safe bilingual EN/VI clause screening and copy-ready redline suggestions across **8 Vietnam corporate legal categories**:
  - **Commercial**: >8% penalty / liquidated damages cap (`Article 301, Commercial Law 36/2005/QH11`), foreign court jurisdiction vs VIAC/SIAC arbitration (`Law 54/2010/QH12`, `Civil Code 91/2015/QH13 Art. 664`).
  - **SaaS**: Unlimited liability / consequential damages (`Art. 302 Commercial Law`), unilateral pricing/terms changes, missing post-termination data export transition window.
  - **PDPA**: Personal Data Protection Law `91/2025/QH15` & Decree `356/2025/NĐ-CP` (effective `2026-01-01`, superseding Decree `13/2023/NĐ-CP`), cross-border Transfer Impact Assessment (TIA) dossier, and 24–72 hour breach notification.
  - **Game & Tech Licensing**: Vietnam G1/G2/G3/G4 licensing & Decree `147/2024/NĐ-CP`, perpetual/irrevocable/worldwide unrestricted sublicenses.
  - **NDA**: Return/destruction certification (`Civil Code Art. 387`).
  - **Labor**: Statutory probation cap (`Labor Code 45/2019/QH14 Art. 25`).
  - **Foreign Contractor Tax (FCT)**: Net-of-tax / gross-up traps (`Circular 103/2014/TT-BTC`).
  - **IP Ownership**: Unenforceable blanket moral-rights waivers (`IP Law 50/2005/QH11 Art. 19 & 45`) and Background vs Foreground IP separation.
- **Vietnamese Legal Citation Verification & VBHN Separation (`src/dos-client.mjs`)**:
  - Extracts Vietnamese statutory numbers (`01/2021/NĐ-CP`, `36/2005/QH11`, `91/2025/QH15`, `11/VBHN-VPQH`, etc.) and Canonical ELI/AKN URIs (`vn/{doc_type}/{year}/{slug}`).
  - Live mode verifies against **`POST /v1/law/citations/verify`** and **`POST /v1/law/effectiveness`** at `https://api.dos.ai/v1/law` (canonical REST v1 endpoints per `docs/openapi-v1.yaml`).
  - Offline mode (`--offline`) runs deterministic fixtures including **`01/2021/NĐ-CP` -> `168/2025/NĐ-CP` (effective `2025-07-01`)**, **`13/2023/NĐ-CP` -> `91/2025/QH15` & `356/2025/NĐ-CP` (effective `2026-01-01`)**, and explicit separation between operative primary statutes and non-operative **VBHN** (*Văn bản hợp nhất*) consolidated texts.
- **CI/CD & GitHub Code Scanning Ready**:
  - `--format markdown|json|sarif` (valid **SARIF 2.1.0** schema with `runs[].tool.driver.rules` and line-accurate `results[]`).
  - `--as-of YYYY-MM-DD` (defaults to today in `Asia/Ho_Chi_Minh`, UTC+7).
  - `--fail-on-severity critical|high|medium|low|none` (exits with code `2` when breached).

## Quickstart

### 1. Offline Dry-Run on the Sample Contract (Zero Network / No API Key)

```bash
node examples/contract-redline-cli/src/cli.mjs \
  examples/contract-redline-cli/samples/sample-saas-contract.md \
  --offline \
  --as-of 2026-07-01
```

### 2. Emit SARIF 2.1.0 for GitHub Code Scanning & Enforce a CI Severity Gate

```bash
node examples/contract-redline-cli/src/cli.mjs \
  examples/contract-redline-cli/samples/sample-saas-contract.md \
  --offline \
  --as-of 2026-07-01 \
  --format sarif \
  --fail-on-severity high \
  --out contract-redline.sarif
```

### 3. Live Citation Verification via DOS Legal Public API v1

Obtain an API key from [https://luat.app/api-mcp](https://luat.app/api-mcp):

```bash
export DOS_API_KEY="your_dos_api_key"
node examples/contract-redline-cli/src/cli.mjs \
  path/to/contract.docx \
  --format markdown \
  --as-of 2026-07-01
```

## Security Model

- **Zero Third-Party Dependencies**: Pure Node.js >= 20 ESM (`node:fs`, `node:path`, `node:zlib`, native `fetch`).
- **Strict `.docx` Zip-Bomb & XXE Guards**: Caps compressed archive size (`5 MiB`), ZIP entry count (`256`), inflated `word/document.xml` size (`2 MiB` enforced via `inflateRawSync(..., { maxOutputLength })`), total uncompressed size (`10 MiB`), and compression ratio (`100:1`); verifies CRC-32; rejects ZIP path traversal (`../`), encrypted ZIP entries, and XML `<!DOCTYPE`/`<!ENTITY` declarations.
- **Workspace Path-Traversal & Symlink Rejection**: All contract inputs, custom playbooks, and `--out` report destinations must resolve strictly inside `--workspace` with zero symlinks permitted.
- **Strict SSRF, Redirect & Secret-Redaction Guards**: Outbound HTTPS calls are allowlisted exclusively to `https://api.dos.ai/v1/law` and `https://beta-api.dos.ai/v1/law` (loopback HTTP allowed only with `--allow-loopback`), use `redirect: "manual"` (rejecting all 3xx redirects fail-closed), enforce bounded timeouts & response sizes, and deeply redact `dos_sk_*`, `Bearer`, `whsec_*`, and `x-api-key` secrets from all errors and reports.

## Testing

```bash
node --test examples/contract-redline-cli/test/*.test.mjs
```

## Legal & Professional Advice Disclaimer

> Not legal advice, not tax advice, and not professional advice. Automated contract playbook screening, redline suggestions, and Vietnamese legal citation verification are informational references only. Consolidated texts (**VBHN / Văn bản hợp nhất**) are non-operative editorial references and do not replace official primary statutes. Always verify official primary statutes on [https://luat.app/](https://luat.app/) and consult qualified legal or tax counsel before signing contracts.
