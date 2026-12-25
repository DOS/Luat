# DOS Legal Watch Digest GitHub Action (`actions/legal-watch-digest`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · [Main README](../../README.md)

Reusable zero-dependency composite GitHub Action that audits watched Vietnamese **Canonical ELI/AKN URIs** (`vn/{doc_type}/{year}/...`) for point-in-time **effectiveness changes**, **regulatory impact** (with strict VBHN separation), linked **Supreme People's Court Precedents (*Án lệ TANDTC*)**, and watched **DVCQG Administrative Procedures (*TTHC*)** for **legal-basis drift alerts** on a schedule or pull request.

---

## Modes

- **Live Legal Watch Mode (`api-key` provided):** Calls the DOS Legal Core REST API v1 (`https://api.dos.ai/v1/law`):
  1. `POST /effectiveness` — Deterministic point-in-time effectiveness status (`effective`, `amended`, `expired`, `not_yet_effective`) and `modifying_edges` as of `as-of-date`.
  2. `POST /compliance/impact` (when `include-impact: "true"`) — 30-day rolling regulatory impact assessment preserving `impact_basis` (`mapped_obligations`, `unmapped_text_change`, `no_change`), `human_review_required: true`, and strict separation between `operative_amending_acts` and non-operative consolidated texts (`VBHN`, `consolidated_source_doc_*`).
  3. `GET /case-law?doc_uri=...` (when `include-precedents: "true"`) — Linked Supreme People's Court Precedents (*Án lệ TANDTC*), validating official `https://anle.toaan.gov.vn/` portal URLs and lifecycle `status` (`active`, `superseded`, `revoked`).
  4. `GET /procedures/{codeOrSlug}?as_of_date=...` (when `procedure-codes` is provided) — DVCQG Administrative Procedure (*TTHC*) legal-basis drift audit, validating procedure codes/slugs before HTTP calls, enforcing the canonical `https://dichvucong.gov.vn/` source URL allowlist, and surfacing drifted legal bases (`expired`, `partially_repealed`, `amended`, `not_yet_effective`) in `$GITHUB_STEP_SUMMARY` and `report-json`.
- **Offline Validation Mode (`api-key` omitted, `require-live: "false"`):** Validates Canonical ELI/AKN URI grammar, DVCQG procedure codes/slugs, and ISO-8601 `as-of-date` locally with zero outbound network calls (`changed=0`, `precedents=0`, `procedure-drifts=0`) — safe for public PRs from forks without exposing secrets.
- **Strict Fail-Closed Live Mode (`require-live: "true"`):** Fails immediately with exit code `1` if `api-key` is missing instead of falling back to offline mode.

---

## Copy-Paste Workflow Examples

### 1. Scheduled Weekly Legal Watch Digest (Live Mode)

```yaml
name: Weekly Legal Watch Digest

on:
  schedule:
    - cron: "0 1 * * 1" # Every Monday at 08:00 UTC+7
  workflow_dispatch:

permissions:
  contents: read

jobs:
  legal-watch:
    runs-on: ubuntu-latest
    steps:
      - name: Run DOS Legal Watch Digest
        id: watch
        uses: DOS/Luat/actions/legal-watch-digest@v0.47.0 # Pin to a release tag or commit SHA in production
        with:
          doc-uris: |
            vn/nd/2020/123-nd-cp
            vn/bl/2015/91-2015-qh13
            vn/luat/2019/45-2019-qh14/art-105
          include-impact: "true"
          include-precedents: "true"
          api-key: ${{ secrets.DOS_API_KEY }}
          base-url: "https://api.dos.ai/v1/law"
          fail-on-changes: "false"
          summary: "true"
          require-live: "true"

      - name: Print Digest Counts
        if: always()
        run: |
          echo "Watched: ${{ steps.watch.outputs.watched }}"
          echo "Changed: ${{ steps.watch.outputs.changed }}"
          echo "Precedents: ${{ steps.watch.outputs.precedents }}"
```

### 2. Zero-Secret Offline Canonical URI Check (Fork-Safe PR Gate)

```yaml
      - uses: DOS/Luat/actions/legal-watch-digest@v0.47.0 # Pin to a release tag or commit SHA in production
        with:
          doc-uris: "vn/nd/2020/123-nd-cp, vn/bl/2015/91-2015-qh13"
          as-of-date: "2026-12-20"
```

---

## Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `doc-uris` | No* | `""` | Newline or comma-separated Canonical ELI/AKN URIs (max 100 unique URIs, e.g. `vn/nd/2020/123-nd-cp`). Fails closed on any malformed URI. *At least one of `doc-uris` or `procedure-codes` is required. |
| `procedure-codes` | No* | `""` | Optional newline or comma-separated DVCQG administrative procedure (*TTHC*) codes or canonical slugs (max 100 unique entries, e.g. `1.002044`, `2.002043`). Strictly validated before any HTTP call. *At least one of `doc-uris` or `procedure-codes` is required. |
| `as-of-date` | No | `""` | Optional ISO-8601 date (`YYYY-MM-DD`) for point-in-time effectiveness and impact checks (defaults to today UTC+7 in live mode). Fails closed on invalid dates. |
| `include-precedents` | No | `"true"` | Query linked Supreme People's Court Precedents (`GET /case-law?doc_uri=...`) in live mode. |
| `include-impact` | No | `"true"` | Query regulatory impact (`POST /compliance/impact`) in live mode, separating `operative_amending_acts` from VBHN `consolidated_source_doc_*` references. |
| `api-key` | No | `""` | Unified DOS.AI API key (`dos_sk_...` from [app.dos.ai](https://app.dos.ai); see [luat.app/api-mcp](https://luat.app/api-mcp)). Runs offline URI validation when omitted. |
| `base-url` | No | `https://api.dos.ai/v1/law` | DOS Legal Core REST v1 base URL (`https://` or local loopback `http://127.0.0.1` / `http://localhost` / `http://[::1]` only). |
| `fail-on-changes` | No | `"false"` | Exit with code `1` and emit `::error` annotations when effectiveness/regulatory impact changes (`changed > 0`) or TTHC procedure legal-basis drift alerts (`procedure-drifts > 0`) are detected. |
| `summary` | No | `"true"` | Append a bilingual (EN/VI) Markdown digest table to `$GITHUB_STEP_SUMMARY`. |
| `require-live` | No | `"false"` | Fail closed if `api-key` is omitted instead of falling back to offline mode. |

---

## Outputs

Outputs are always written to `$GITHUB_OUTPUT` (including on error, so `if: always()` steps receive valid values):

| Output | Description |
| --- | --- |
| `watched` | Total unique Canonical ELI/AKN URIs watched. |
| `changed` | Number of watched URIs with changes in the 30-day rolling watch window (`modifying_edges` effective within `[as-of-date - 30d, as-of-date]`, `expired`/`not_yet_effective` status, or `/compliance/impact` diff/obligation delta; `0` in offline mode). |
| `precedents` | Number of unique validated Supreme People's Court Precedents (*Án lệ TANDTC*) linked across watched URIs (`0` in offline mode). |
| `procedures-watched` | Total unique DVCQG administrative procedure (*TTHC*) codes/slugs watched (`0` when `procedure-codes` is omitted). |
| `procedure-drifts` | Number of watched DVCQG procedures with legal-basis drift alerts detected (`0` in offline mode). |
| `report-json` | Structured JSON digest report written safely with a random multiline delimiter (includes `effectiveness`, `impact` with `operative_amending_acts` / `consolidated_reference_docs`, `precedents`, `procedures` drift audit items, `disclaimer`, and `human_review_required: true`). |

---

## Security & Legal Integrity Guarantees

- **Zero third-party runtime dependencies:** `actions/legal-watch-digest/run-action.mjs` uses built-in Node 22+ APIs only (`node:crypto`, `node:fs`, `node:path`, `node:url`, global `fetch`).
- **Strict SSRF & redirect protection:** Only public `https://` or local loopback (`http://127.0.0.1`, `http://localhost`, `http://[::1]`) URLs without embedded credentials, query strings, or fragments are permitted; private/link-local IP literals (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `fc00::/7`, `fe80::/10`, `::ffff:*`), cloud metadata hostnames (`metadata.google.internal`), and HTTP redirects (`redirect: "error"`) are blocked.
- **Secret redaction:** `api-key`, `Bearer` tokens, `dos_sk_...`, and `whsec_...` values are automatically redacted (`[REDACTED]`) from logs, annotations, `$GITHUB_OUTPUT`, and `$GITHUB_STEP_SUMMARY`.
- **VBHN non-operative separation:** Consolidated texts (*Văn bản hợp nhất*, `vn/vbhn/...`, `consolidated_source_doc_*`) are never promoted into `operative_amending_acts` and are always displayed separately as non-operative administrative references.
- **Official precedent & DVCQG source verification:** Every precedent item returned by `/case-law` is validated to carry a canonical `https://anle.toaan.gov.vn/` source URL and a recognized lifecycle status (`active`, `superseded`, or `revoked`). Every TTHC procedure returned by `/procedures/{codeOrSlug}` is validated to carry a canonical `https://dichvucong.gov.vn/` source URL and recognized drift severities (`expired`, `partially_repealed`, `amended`, `not_yet_effective`).
- **Non-professional-advice disclaimer:** Both `$GITHUB_STEP_SUMMARY` and `report-json` include an explicit disclaimer clarifying that automated digest and TTHC drift outputs are informational compliance monitoring only (`human_review_required: true`) and do not constitute formal legal or professional advice.
