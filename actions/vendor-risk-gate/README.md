# DOS Vendor & Invoice Risk Gate GitHub Action (`actions/vendor-risk-gate`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · [Main README](../../README.md)

Reusable zero-dependency composite GitHub Action for automated **Vietnamese vendor and e-invoice tax-ID (MST) risk gating** plus opt-in **HS/FTA tariff (`hs-codes`) and DVCQG TTHC sub-license (`procedure-codes`) compliance checks** in CI/CD using the DOS Legal Core REST API v1 (`POST /risk/lookup`, `POST /risk/invoice-check`, `GET /hs-codes/{code}`, and `GET /procedures/{codeOrSlug}`).

> **Disclaimer (EN):** Not legal advice, not tax advice, and not professional advice. Vendor MST risk bulletins, HS/FTA tariff classifications, and DVCQG administrative procedure (TTHC) sub-license checks are informational only; verify current filings directly on `https://dichvucong.gov.vn/` or with Vietnam Customs / tax authorities and consult qualified counsel.
>
> **Khuyến cáo (VI):** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Kết quả kiểm tra rủi ro MST nhà cung cấp, phân loại mã HS/FTA và thủ tục hành chính (TTHC) giấy phép con chỉ mang tính tham khảo; vui lòng đối chiếu trực tiếp trên Cổng Dịch vụ công Quốc gia (`https://dichvucong.gov.vn/`) hoặc cơ quan Hải quan / cơ quan thuế và tham vấn chuyên gia có thẩm quyền.

---

## Modes

- **Live Risk Verification (`api-key` provided):**
  - Calls `POST https://api.dos.ai/v1/law/risk/lookup` for vendor tax codes (`tax_code`).
  - Calls `POST https://api.dos.ai/v1/law/risk/invoice-check` for invoice records (`invoice_date` / `invoice_number` / `invoice_symbol` present).
  - When `hs-codes` is provided, calls `GET https://api.dos.ai/v1/law/hs-codes/{code}` (with optional `?as_of=YYYY-MM-DD`) to verify 2/4/6/8-digit Vietnam HS tariff codes, validity windows (`valid_range`), and MFN/FTA rate highlights.
  - When `procedure-codes` is provided, calls `GET https://api.dos.ai/v1/law/procedures/{codeOrSlug}` (with optional `?as_of_date=YYYY-MM-DD`) to verify required DVCQG sub-license TTHC procedures, enforce the `https://dichvucong.gov.vn/` source URL allowlist, and surface legal-basis drift alerts.
  - Classifies each record as `low`, `medium`, `high`, or `critical`, writes a Markdown compliance table with bilingual disclaimers to `$GITHUB_STEP_SUMMARY`, and fails closed (exit code `1`) if any record reaches or exceeds `fail-on-level` or on any upstream non-2xx error.
- **Offline Syntax Validation & Dry-Run Fixtures (`api-key` omitted, `require-live: false`):**
  - Validates Vietnamese MST syntax (`^(?:\d{10}|\d{10}-\d{3}|\d{12})$`), 2/4/6/8-digit Vietnam HS tariff codes, and DVCQG TTHC procedure codes/slugs locally with zero network calls and offline dry-run fixtures — safe for public fork PRs without exposing secrets.
  - Fails closed on malformed MSTs, malformed HS or TTHC codes, empty manifests, or invalid inputs.
- **Strict Fail-Closed Live Mode (`require-live: true`):**
  - Fails immediately if `api-key` is omitted instead of falling back to offline syntax validation.

---

## Copy-Paste Workflow Examples

### 1. Live Vendor & Invoice Manifest Gate

```yaml
name: Vendor & Invoice Risk Gate

on:
  pull_request:
    paths:
      - "vendors/**/*.json"
      - "vendors/**/*.csv"
      - "invoices/**/*.csv"

permissions:
  contents: read

jobs:
  vendor-risk-gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Check Vietnamese Vendor & Invoice Risk
        id: vendor_gate
        uses: DOS/Luat/actions/vendor-risk-gate@v0.43.0
        with:
          manifest-path: "vendors/approved-vendors.csv"
          fail-on-level: "high"
          api-key: ${{ secrets.DOS_API_KEY }}
          base-url: "https://api.dos.ai/v1/law"
          summary: "true"
          require-live: "true"

      - name: Print Gate Outputs
        if: always()
        env:
          CHECKED: ${{ steps.vendor_gate.outputs.checked }}
          FLAGGED: ${{ steps.vendor_gate.outputs.flagged }}
          HIGH_RISK: ${{ steps.vendor_gate.outputs.high-risk }}
          PASSED: ${{ steps.vendor_gate.outputs.passed }}
        run: |
          echo "Checked: ${CHECKED}, Flagged: ${FLAGGED}, High-Risk: ${HIGH_RISK}, Passed: ${PASSED}"
```

### 2. Inline MST Tax Codes (Offline Fork-Safe Check)

```yaml
      - uses: DOS/Luat/actions/vendor-risk-gate@v0.43.0
        with:
          tax-ids: |
            0100109106
            0300588569-001
```

---

## Manifest Formats

### JSON Manifest

Supports a top-level array of MST strings or objects, or an object with `vendors`, `invoices`, `items`, or `records` arrays:

```json
{
  "vendors": [
    { "tax_code": "0100109106", "name": "Example Vendor JSC" }
  ],
  "invoices": [
    {
      "tax_code": "0300588569-001",
      "name": "Branch Supplier Ltd",
      "invoice_date": "2026-06-15",
      "invoice_symbol": "1C26TAA",
      "invoice_number": "00001234",
      "invoice_amount_vnd": 12500000,
      "invoice_type": "vat_einvoice"
    }
  ]
}
```

### CSV Manifest

Header row must include `tax_code` (or `mst` / `tax_id`). Optional columns: `name` (`vendor_name` / `label`), `invoice_date`, `invoice_symbol`, `invoice_number`, `invoice_amount_vnd`, `same_day_total_vnd`, `invoice_type`.

```csv
tax_code,name,invoice_date,invoice_symbol,invoice_number,invoice_amount_vnd
0100109106,Example Vendor JSC,,,,
0300588569-001,Branch Supplier Ltd,2026-06-15,1C26TAA,00001234,12500000
```

---

## Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `manifest-path` | No* | `""` | Workspace-relative JSON or CSV manifest file. Traversal (`..`) and symlinks escaping the workspace are blocked. |
| `tax-ids` | No* | `""` | Newline-, comma-, or semicolon-separated Vietnamese MST tax codes (`10` digits, `10-3` branch, or `12`-digit CCCD format). |
| `hs-codes` | No* | `""` | Opt-in newline-, comma-, or semicolon-separated Vietnam HS tariff codes (`2`/`4`/`6`/`8` digits, e.g. `84713020`, `8471.30.20`) verified via `GET /hs-codes/{code}` (or offline dry-run fixtures). |
| `procedure-codes` | No* | `""` | Opt-in newline-, comma-, or semicolon-separated DVCQG TTHC sub-license procedure codes or canonical slugs (e.g. `1.004602`, `2.002043.H26`) verified via `GET /procedures/{codeOrSlug}` with strict `https://dichvucong.gov.vn/` URL allowlist. |
| `as-of-date` | No | `""` | Optional ISO-8601 date (`YYYY-MM-DD`) for point-in-time HS tariff validity (`?as_of=`) and TTHC legal-basis drift (`?as_of_date=`) checks. |
| `fail-on-level` | No | `"high"` | Minimum risk severity that fails the gate: `"medium"`, `"high"`, or `"critical"`. |
| `api-key` | No | `""` | Unified DOS.AI API key (`dos_sk_...` from [app.dos.ai](https://app.dos.ai); see [luat.app/api-mcp](https://luat.app/api-mcp)). Runs offline syntax validation & dry-run fixtures when omitted. |
| `base-url` | No | `https://api.dos.ai/v1/law` | DOS Legal Core REST API v1 base URL (public `https://` or local loopback `http://127.0.0.1` / `http://localhost` / `http://[::1]` only; private/metadata IP literals blocked). |
| `summary` | No | `"true"` | Append a Markdown compliance risk summary table (with bilingual disclaimers) to `$GITHUB_STEP_SUMMARY`. |
| `require-live` | No | `"false"` | Fail closed if `api-key` is omitted instead of falling back to offline mode. |

\* At least one of `manifest-path`, `tax-ids`, `hs-codes`, or `procedure-codes` must be provided.

---

## Outputs

Outputs are always written (including on failure) so `if: always()` steps receive deterministic values:

| Output | Description |
| --- | --- |
| `checked` | Total number of vendor and invoice records checked. |
| `flagged` | Number of vendor/invoice records with `medium`, `high`, or `critical` risk (or malformed MST). |
| `high-risk` | Number of vendor/invoice records with `high` or `critical` risk (or malformed MST). |
| `hs-checked` | Total unique Vietnam HS tariff codes checked (`0` when `hs-codes` is omitted). |
| `hs-flagged` | Number of HS tariff codes flagged with `medium`, `high`, or `critical` risk (or malformed/unresolved/expired). |
| `procedures-checked` | Total unique DVCQG TTHC sub-license procedure codes/slugs checked (`0` when `procedure-codes` is omitted). |
| `procedure-drifts` | Number of DVCQG TTHC procedures with legal-basis drift alerts, expired/repealed state, or unresolved/malformed status. |
| `passed` | `"true"` if the gate passed (`exitCode === 0`) across all enabled checks, `"false"` otherwise. |

---

## Security & Implementation Guarantees

- **Zero third-party dependencies:** Uses Node 22+ built-ins (`node:fs`, `node:path`, `node:url`, global `fetch`) exclusively.
- **Strict SSRF guard:** `base-url` must use public `https://` (private, link-local, and cloud-metadata IP literals blocked) or local loopback (`http://127.0.0.1`, `http://localhost`, `http://[::1]`) with no embedded credentials, query strings, or fragments, and HTTP redirects are rejected (`redirect: "error"`).
- **Workspace-bounded manifest access:** Rejects `..` traversal, out-of-workspace absolute paths, symlinks escaping `GITHUB_WORKSPACE`, and files larger than 2 MiB.
- **Strict pre-HTTP regex & DVCQG allowlist:** Validates MST, HS (2/4/6/8 digits), and TTHC procedure codes/slugs before any HTTP request; enforces exact `https://dichvucong.gov.vn/` origin allowlist on TTHC `source_url` responses (failing closed on spoofed URLs).
- **POST JSON for MST, path-encoded GET for HS/TTHC:** Tax codes are sent exclusively in POST JSON request bodies (never URL query strings); HS codes and TTHC codes/slugs are pre-validated and URI-encoded for `GET /hs-codes/{code}` and `GET /procedures/{codeOrSlug}`.
- **Secret redaction & safe escaping:** Redacts `Bearer`, `dos_sk_...`, `whsec_...`, and raw secret values from logs, annotations, and `$GITHUB_STEP_SUMMARY`.
