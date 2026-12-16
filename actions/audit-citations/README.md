# DOS Legal Citation Audit GitHub Action (`actions/audit-citations`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · [Main README](../../README.md)

Reusable composite GitHub Action wrapping [`@dos.ai/law`](../../sdks/typescript/README.md)'s `dos-law-check audit-citations` CLI to automatically scan contracts, legal memos, compliance handbooks, SOPs, and Markdown documentation for **Vietnamese legal citations** and **Canonical ELI/AKN URIs** (`vn/{doc_type}/{year}/...`) on every pull request or push.

---

## Modes

- **Live Effectiveness Verification (`api-key` provided):** Calls `https://api.dos.ai/v1/law` (`POST /citations/verify` & `POST /effectiveness`) to verify whether each cited law, decree, circular, or article is `VALID`, `AMENDED`, `EXPIRED`, `NOT_YET_EFFECTIVE`, or `UNRESOLVED` as of `as-of-date`.
- **Offline Syntax & Canonical URI Mode (`api-key` omitted, `require-live: false`):** Extracts Vietnamese document citations and validates Canonical ELI/AKN URIs (`vn/...`) locally with **zero network calls** — safe for public PRs from forks without exposing secrets.
- **Strict Fail-Closed Live Mode (`require-live: true`):** Fails immediately if `api-key` is missing instead of falling back to offline extraction.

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
      - uses: actions/checkout@v4

      - name: Audit Vietnamese Legal Citations
        id: legal_audit
        uses: DOS/Luat/actions/audit-citations@main
        with:
          paths: |
            docs/**/*.md
            contracts/*.md
          as-of-date: "2026-12-16"
          api-key: ${{ secrets.DOS_API_KEY }}
          base-url: "https://api.dos.ai/v1/law"
          fail-on-error: "true"
          summary: "true"
          require-live: "true"

      - name: Print Audit Counts
        if: always()
        run: |
          echo "Total: ${{ steps.legal_audit.outputs.total }}"
          echo "Verified: ${{ steps.legal_audit.outputs.verified }}"
          echo "Issues: ${{ steps.legal_audit.outputs.issues }}"
```

### 2. Zero-Secret Offline Audit (Fork-Safe PR Check)

```yaml
      - uses: actions/checkout@v4
      - uses: DOS/Luat/actions/audit-citations@main
        with:
          paths: "README.md docs/*.md"
```

---

## Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `paths` | Yes | — | Newline or space-separated workspace files or globs (e.g. `docs/**/*.md contracts/*.md`). Traversal (`..`) and symlinks outside the workspace are blocked. |
| `as-of-date` | No | `""` | Optional ISO-8601 date (`YYYY-MM-DD`) for point-in-time effectiveness verification (defaults to today UTC+7 in live mode). |
| `api-key` | No | `""` | Unified DOS.AI API key (`dos_sk_...` from [app.dos.ai](https://app.dos.ai); see [luat.app/api-mcp](https://luat.app/api-mcp)). Runs offline extraction when omitted. |
| `base-url` | No | `https://api.dos.ai/v1/law` | DOS Legal Core REST v1 base URL (`https://` or local loopback only). |
| `fail-on-error` | No | `"true"` | Exit with code `1` and emit `::error` annotations when invalid, expired, repealed, amended-replaced, or unresolved citations are found (`"false"` downgrades to `::warning` and exits `0`). |
| `summary` | No | `"true"` | Append a Markdown citation summary table to `$GITHUB_STEP_SUMMARY`. |
| `require-live` | No | `"false"` | Fail closed if `api-key` is omitted instead of falling back to offline mode. |

---

## Outputs

| Output | Description |
| --- | --- |
| `total` | Total unique Vietnamese legal citations detected across all audited files. |
| `verified` | Number of citations verified as valid/in-force in live mode (`0` in offline mode). |
| `issues` | Number of invalid, expired, repealed, amended-replaced, or unresolved citations. |

---

## Security & Implementation Guarantees

- **Zero runtime npm dependencies:** Runs on Node 22+ built-ins (`actions/audit-citations/run-action.mjs`), resolving local `sdks/typescript/dist/cli.js` when present or falling back to `npx --yes --package @dos.ai/law dos-law-check`.
- **Workspace-bounded paths:** Rejects `..` path traversal, out-of-workspace absolute paths, and symlinks pointing outside `GITHUB_WORKSPACE` / `process.cwd()`.
- **No shell interpolation:** Invokes `dos-law-check` exclusively via `execFileSync` with `shell: false`.
- **Secret hygiene:** Passes `api-key` via child process `DOS_API_KEY` (never CLI arguments) and redacts tokens from annotations, logs, and `$GITHUB_STEP_SUMMARY`.
- **Workflow command escaping:** Properly escapes `%`, `\r`, `\n`, `:`, and `,` on `::error` and `::warning` annotations.

---

## Local Offline Testing

```bash
cd sdks/typescript && pnpm install && pnpm run build && cd ../..
node --test tests/audit-citations-action.test.mjs
```
