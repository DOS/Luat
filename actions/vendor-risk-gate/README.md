# DOS Vendor & Invoice Risk Gate GitHub Action (`actions/vendor-risk-gate`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · [Main README](../../README.md)

Reusable zero-dependency composite GitHub Action for automated **Vietnamese vendor and e-invoice tax-ID (MST) risk gating** in CI/CD using the DOS Legal Core REST API v1 (`POST /risk/lookup` and `POST /risk/invoice-check`).

---

## Modes

- **Live Risk Verification (`api-key` provided):**
  - Calls `POST https://api.dos.ai/v1/law/risk/lookup` for vendor tax codes (`tax_code`).
  - Calls `POST https://api.dos.ai/v1/law/risk/invoice-check` for invoice records (`invoice_date` / `invoice_number` / `invoice_symbol` present).
  - Classifies each record as `low`, `medium`, `high`, or `critical`, writes a Markdown compliance table to `$GITHUB_STEP_SUMMARY`, and fails closed (exit code `1`) if any record reaches or exceeds `fail-on-level` or on any upstream non-2xx error.
- **Offline MST Syntax Validation (`api-key` omitted, `require-live: false`):**
  - Validates Vietnamese MST syntax (`^(?:\d{10}|\d{10}-\d{3}|\d{12})$`, covering 10-digit enterprise, 10-3 branch, and 12-digit CCCD household-business tax codes) and invoice metadata locally with zero network calls — safe for public fork PRs without exposing secrets.
  - Fails closed on malformed MSTs, empty manifests, or invalid inputs.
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
        uses: DOS/Luat/actions/vendor-risk-gate@v0.18.0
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
      - uses: DOS/Luat/actions/vendor-risk-gate@v0.18.0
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
| `fail-on-level` | No | `"high"` | Minimum risk severity that fails the gate: `"medium"`, `"high"`, or `"critical"`. |
| `api-key` | No | `""` | Unified DOS.AI API key (`dos_sk_...` from [app.dos.ai](https://app.dos.ai); see [luat.app/api-mcp](https://luat.app/api-mcp)). Runs offline MST syntax validation when omitted. |
| `base-url` | No | `https://api.dos.ai/v1/law` | DOS Legal Core REST API v1 base URL (`https://` or local loopback only). |
| `summary` | No | `"true"` | Append a Markdown compliance risk summary table to `$GITHUB_STEP_SUMMARY`. |
| `require-live` | No | `"false"` | Fail closed if `api-key` is omitted instead of falling back to offline mode. |

\* At least one of `manifest-path` or `tax-ids` must be provided.

---

## Outputs

Outputs are always written (including on failure) so `if: always()` steps receive deterministic values:

| Output | Description |
| --- | --- |
| `checked` | Total number of vendor and invoice records checked. |
| `flagged` | Number of records with `medium`, `high`, or `critical` risk (or malformed MST). |
| `high-risk` | Number of records with `high` or `critical` risk (or malformed MST). |
| `passed` | `"true"` if the gate passed (`exitCode === 0`), `"false"` otherwise. |

---

## Security & Implementation Guarantees

- **Zero third-party dependencies:** Uses Node 22+ built-ins (`node:fs`, `node:path`, `node:url`, global `fetch`) exclusively.
- **Strict SSRF guard:** `base-url` must use `https://` or local loopback (`http://127.0.0.1`, `http://localhost`, `http://[::1]`) with no embedded credentials, and HTTP redirects are rejected (`redirect: "error"`).
- **Workspace-bounded manifest access:** Rejects `..` traversal, out-of-workspace absolute paths, symlinks escaping `GITHUB_WORKSPACE`, and files larger than 2 MiB.
- **POST JSON only:** Tax codes are sent exclusively in POST JSON request bodies (never URL query strings).
- **Secret redaction & safe escaping:** Redacts `Bearer`, `dos_sk_...`, `whsec_...`, and raw secret values from logs, annotations, and `$GITHUB_STEP_SUMMARY`.
