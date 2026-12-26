# DOS Legal Citation Audit GitHub Action (`actions/audit-citations`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · [Main README](../../README.md)

Reusable composite GitHub Action wrapping [`@dos.ai/law`](../../sdks/typescript/README.md)'s `dos-law-check audit-citations` CLI to automatically scan contracts, legal memos, compliance handbooks, SOPs, and Markdown documentation for **Vietnamese legal citations** and **Canonical ELI/AKN URIs** (`vn/{doc_type}/{year}/...`) on every pull request or push.

---

## Modes

- **Live Effectiveness Verification (`api-key` provided):** Calls `https://api.dos.ai/v1/law` (`POST /citations/verify` & `POST /effectiveness`) to verify whether each cited law, decree, circular, or article is `VALID`, `AMENDED`, `EXPIRED`, `NOT_YET_EFFECTIVE`, `REPEALED`, `REPLACED`, or `UNRESOLVED` as of `as-of-date`.
- **Offline Syntax & Canonical URI Mode (`api-key` omitted, `require-live: false`):** Extracts Vietnamese document citations and validates Canonical ELI/AKN URI syntax (`vn/...`, flagging malformed URIs as `INVALID_URI`) locally with zero calls to DOS APIs — safe for public PRs from forks without exposing secrets.
- **Strict Fail-Closed Live Mode (`require-live: true`):** Fails immediately if `api-key` is missing instead of falling back to offline extraction.
- **Opt-In TTHC & HS-Code Modes (`audit-procedures: true`, `audit-hs-codes: true`):** Optionally scans Markdown/docs/playbooks for DVCQG Administrative Procedure codes (e.g., `1.00xxxx`) & `https://dichvucong.gov.vn/` URLs (`GET /procedures/{codeOrSlug}`) and 2/4/6/8-digit Vietnam HS tariff codes (`GET /hs-codes/{code}`), with linear-time ReDoS-safe GFM table parsing, fail-closed size caps, and bilingual non-professional-advice disclaimers.

---

## Copy-Paste Workflow Examples

### 1. Live Citation Verification on Push / Internal PRs

```yaml
name: Legal Citation Audit

on:
  pull_request:
    paths:
      - "docs/**/*.md"
      - "contracts/**/*.md"
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  audit-citations:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7

      - name: Audit Vietnamese Legal Citations
        id: legal_audit
        uses: DOS/Luat/actions/audit-citations@v0.52.0 # Pin to a release tag or commit SHA in production
        with:
          paths: |
            docs/**/*.md
            contracts/*.md
          as-of-date: "2026-12-24"
          api-key: ${{ secrets.DOS_API_KEY }}
          base-url: "https://api.dos.ai/v1/law"
          fail-on-error: "true"
          summary: "true"
          require-live: "true"
          audit-procedures: "true"
          audit-hs-codes: "true"

      - name: Print Audit Counts
        if: always()
        run: |
          echo "Total: ${{ steps.legal_audit.outputs.total }}"
          echo "Verified: ${{ steps.legal_audit.outputs.verified }}"
          echo "Issues: ${{ steps.legal_audit.outputs.issues }}"
```

### 2. Zero-Secret Offline Audit (Fork-Safe PR Check)

```yaml
      - uses: actions/checkout@v7
      - uses: DOS/Luat/actions/audit-citations@v0.52.0 # Pin to a release tag or commit SHA in production
        with:
          paths: "README.md docs/*.md"
```

---

## Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `paths` | Yes | — | Newline or space-separated workspace files or globs (e.g. `docs/**/*.md contracts/*.md`). Traversal (`..`) and symlinks outside the workspace are blocked. |
| `as-of-date` | No | `""` | Optional ISO-8601 date (`YYYY-MM-DD`) for point-in-time effectiveness verification (defaults to today UTC+7 in live mode). |
| `api-key` | No | `""` | Unified DOS.AI API key (`dos_sk_...` from [app.dos.ai](https://app.dos.ai); see [luat.app/api-mcp](https://luat.app/api-mcp)). Runs offline extraction/URI audit when omitted. |
| `base-url` | No | `https://api.dos.ai/v1/law` | DOS Legal Core REST v1 base URL (`https://` or local loopback only). |
| `fail-on-error` | No | `"true"` | Exit with code `1` and emit `::error` annotations when invalid, expired, repealed, replaced, unresolved, or malformed-URI citations are found (`"false"` downgrades to `::warning` and exits `0`). |
| `summary` | No | `"true"` | Append a Markdown citation summary table to `$GITHUB_STEP_SUMMARY`. |
| `require-live` | No | `"false"` | Fail closed if `api-key` is omitted instead of falling back to offline mode. |
| `audit-procedures` | No | `"false"` | Opt-in audit of DVCQG TTHC administrative procedure codes (e.g. `1.00xxxx`) and `https://dichvucong.gov.vn/` source URLs. |
| `audit-hs-codes` | No | `"false"` | Opt-in audit of Vietnam HS tariff codes (2/4/6/8-digit) referenced in Markdown/docs/playbooks. |

---

## Outputs

Outputs are deduplicated by citation key across all audited files (always written, including on error, so `if: always()` steps receive valid integer counts):

| Output | Description |
| --- | --- |
| `total` | Total unique Vietnamese legal citations (and malformed URI candidates) detected across all audited files. |
| `verified` | Number of unique citations verified as valid/in-force in live mode (`0` in offline mode). |
| `issues` | Number of unique invalid, expired, repealed, replaced, unresolved, or malformed-URI citations. |

---

## Security & Implementation Guarantees

- **Zero npm dependencies in the action wrapper:** `actions/audit-citations/run-action.mjs` uses Node 22+ built-ins only. It executes the trusted built `sdks/typescript/dist/cli.js` from the action checkout when present, or falls back to pinned `npx --yes --package @dos.ai/law@<version> dos-law-check` (never executing untrusted `dist/cli.js` from consumer PR workspaces). Note: on external runners without a local build or cached npm package, `npx` fetches `@dos.ai/law` from npm once published (`ENABLE_REGISTRY_PUBLISH`).
- **Workspace-bounded paths:** Rejects `..` path traversal, out-of-workspace absolute paths, and symlinks pointing outside `GITHUB_WORKSPACE` / `process.cwd()`.
- **No shell interpolation:** Invokes Node / `npx-cli.js` exclusively via `execFileSync` with `shell: false`, using a temp output descriptor so large reports (> 64 KiB) never truncate and capturing child `stderr` before logging.
- **Secret hygiene:** Passes `api-key` via child process `DOS_API_KEY` (never CLI arguments) and redacts tokens from annotations, logs, and `$GITHUB_STEP_SUMMARY`.
- **Workflow command escaping:** Properly escapes `%`, `\r`, `\n`, `:`, and `,` on `::error` and `::warning` annotations.

---

## Local Offline Testing

```bash
cd sdks/typescript && pnpm install && pnpm run build && cd ../..
node --test tests/audit-citations-action.test.mjs
```
