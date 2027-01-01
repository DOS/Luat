# DOS.AI Vietnamese Law — Vietnam FinTech, Cashless Payments (52/2024/NĐ-CP) & AML (14/2022/QH15) Compliance Starter

> **Zero-dependency Node.js 20+ ESM CLI & loopback HTTP compliance checker** for Vietnam FinTechs, payment intermediaries, and enterprise treasury teams auditing payment/disbursement batches (RFC 4180 CSV & JSON) and compliance policies (`.md`, `.txt`) against **AML Law `14/2022/QH15`**, **Decision `11/2023/QĐ-TTg`**, **Decree `52/2024/NĐ-CP`**, **SBV Decision `2345/QĐ-NHNN` & Circular `17/2024/TT-NHNN`**, **VAT Law `48/2024/QH15`**, and **Personal Data Protection Law `91/2025/QH15`** via **DOS Legal Core (`https://api.dos.ai/v1/law`)**.

Vietnamese guide: [README.vi.md](./README.vi.md)

## Features

- **Point-in-Time `as_of_date` Compliance Engine (`src/auditor.mjs`)** (defaults to today in `Asia/Ho_Chi_Minh`, UTC+7):
  - **AML Large-Value Reporting & Split-Structuring (`14/2022/QH15` Art. 25–26 & `11/2023/QĐ-TTg`):**
    - Flags single transactions `>= 400,000,000 VND` missing Large-Value Transaction Report (`str_filed=false`) as `critical` (`HOLD`).
    - Detects same-customer, same-day split-structuring (multiple transfers below `400,000,000 VND` summing `>= 400,000,000 VND`) as `critical` (`HOLD`) for EDD & STR/LVR review.
  - **SBV Strong Biometric Authentication Gate (`2345/QĐ-NHNN` -> `50/2024/TT-NHNN`, amended by `77/2025/TT-NHNN` & `17/2024/TT-NHNN`, effective `2024-07-01`):**
    - Requires chip-based CCCD / VNeID biometric authentication for **individual** electronic transfers `> 10,000,000 VND` per single transaction or `> 20,000,000 VND` cumulative daily per customer (`HOLD` on/after `2024-07-01`; `WARN` transition advisory before `2024-07-01`; updates statutory basis from `2345/QĐ-NHNN` to Circular `50/2024/TT-NHNN` from `2025-01-01` and cites Circular `77/2025/TT-NHNN` from `2026-03-01`).
    - Supports optional `customer_type` (`loai_khach_hang`) with values `individual` (`ca_nhan`) or `organization` (`to_chuc`, `doanh_nghiep`). On dates `>= 2026-03-01`, omitted or unrecognized values assume `individual` with an explicit caveat, while `organization` emits a `WARN` manual-review finding referencing Circular `77/2025/TT-NHNN` Art. 10 & Art. 12 staggered dates (`2026-03-01` general, `2026-07-01` mixed providers, `2026-10-01` org-only providers) instead of the individual `10M`/`20M` `HOLD` gate.
  - **Superseded Payment, AML, Tax & Privacy Statute Detection + VBHN Separation:**
    - Decree `101/2012/NĐ-CP` -> **`52/2024/NĐ-CP`** (effective `2024-07-01`)
    - AML Law `07/2012/QH13` -> **`14/2022/QH15`** (effective `2023-03-01`) & Decision `20/2013/QĐ-TTg` -> **`11/2023/QĐ-TTg`** (`2023-12-01`)
    - VAT Law **`48/2024/QH15`** & Decree **`181/2025/NĐ-CP`** (`5,000,000 VND` cashless proof threshold effective `2025-07-01`, lowered from `20,000,000 VND`)
    - Decree `13/2023/NĐ-CP` -> Personal Data Protection Law **`91/2025/QH15`** (effective `2026-01-01`)
    - Separates non-operative consolidated texts (**VBHN / Văn bản hợp nhất**, e.g. `05/VBHN-NHNN`, `12/VBHN-NHNN`, `vn/vbhn/...`) from operative primary statutes.
- **DOS Legal Core REST v1 Live + Deterministic `--offline` Parity:**
  - Live mode calls canonical DOS Legal Core REST v1 endpoints at `https://api.dos.ai/v1/law`:
    - `POST /v1/law/citations/verify`
    - `POST /v1/law/effectiveness`
    - `POST /v1/law/risk/lookup` (strictly POST JSON — never GET, keeping MST out of URLs/logs)
  - Fail-closed `HOLD` / `WARN` / `ALLOW` decisions (upstream verification errors force `HOLD`).
- **Reporters & Hardened Loopback HTTP Server (`src/reporters.mjs`, `src/server.mjs`, `src/cli.mjs`):**
  - Emits **Markdown**, **JSON**, **SARIF 2.1.0**, and **formula-injection-safe RFC 4180 CSV** (`--format markdown|json|sarif|csv`).
  - CI severity gate (`--fail-on-severity critical|high|medium|low|none`, exits with code `2` when breached).
  - Hardened loopback `127.0.0.1` HTTP server (`--serve`, default port `8790`).

## Quickstart

### 1. Offline Demo (No Network / No API Key)

```bash
node examples/vn-fintech-aml-payments-compliance/src/cli.mjs --offline --as-of 2026-07-01
```

### 2. Audit a Payment Batch (CSV / JSON) & Export SARIF 2.1.0 or Formula-Safe CSV

```bash
node examples/vn-fintech-aml-payments-compliance/src/cli.mjs \
  examples/vn-fintech-aml-payments-compliance/samples/sample-payment-batch.csv \
  --offline \
  --as-of 2026-07-01 \
  --format sarif \
  --fail-on-severity high \
  --out fintech-aml.sarif
```

```bash
node examples/vn-fintech-aml-payments-compliance/src/cli.mjs \
  examples/vn-fintech-aml-payments-compliance/samples/sample-payment-batch.csv \
  --offline \
  --as-of 2026-07-01 \
  --format csv
```

### 3. Audit a FinTech / AML / Privacy Policy Document (`.md` / `.txt`)

```bash
node examples/vn-fintech-aml-payments-compliance/src/cli.mjs \
  examples/vn-fintech-aml-payments-compliance/samples/sample-fintech-policy-legacy.md \
  --offline \
  --as-of 2026-07-01
```

### 4. Start the Hardened Loopback HTTP Server

```bash
node examples/vn-fintech-aml-payments-compliance/src/cli.mjs --serve --offline --host 127.0.0.1 --port 8790
```

Endpoints:
- `GET /healthz`
- `POST /v1/fintech/audit/batch`
- `POST /v1/fintech/audit/document`
- `POST /v1/fintech/citations/verify`
- `POST /v1/fintech/effectiveness`
- `POST /v1/fintech/risk/lookup`

### 5. Live Mode Against DOS Legal Core (`https://api.dos.ai/v1/law`)

Obtain an API key from [https://luat.app/api-mcp](https://luat.app/api-mcp):

```bash
export DOS_API_KEY="your_server_side_dos_api_key"
node examples/vn-fintech-aml-payments-compliance/src/cli.mjs \
  examples/vn-fintech-aml-payments-compliance/samples/sample-payment-batch.csv \
  --as-of 2026-07-01
```

## Security Model

- **Zero External Runtime Dependencies**: Pure Node.js >= 20 ESM built-ins only (`node:fs`, `node:http`, `node:path`, `node:crypto`, native `fetch`).
- **SSRF & Redirect Protection**: Outbound calls are allowlisted exclusively to `https://api.dos.ai/v1/law` and `https://beta-api.dos.ai/v1/law` (loopback HTTP allowed only with explicit `--allow-loopback` for tests), block private RFC1918/IPv6/cloud-metadata IPs, and set `redirect: "manual"` to reject all 3xx redirects fail-closed.
- **Bounded HTTP Body (`413`) & Pre-HTTP `dos_sk_` Leak Guard**: Inbound server requests reject any raw, percent-encoded, or JSON-escaped `dos_sk_` key in URLs, headers, or bodies (`400 CLIENT_API_KEY_FORBIDDEN`) and enforce strict `Content-Length` + Node >= 20 safe streaming body caps (`413 PAYLOAD_TOO_LARGE`).
- **Prototype-Pollution & Formula-Injection Guards**: CSV/JSON parsers enforce `Object.hasOwn`, null-prototype maps, bounded row counts, and spreadsheet formula neutralization (`neutralizeCsvFormula`) on CSV export.
- **Workspace Symlink & Path-Traversal Containment**: All file inputs and `--out` destinations must resolve strictly inside `--workspace` with zero symlinks permitted.
- **Deep Secret Redaction**: `dos_sk_*`, `whsec_*`, `Bearer`, `x-api-key`, and caller-supplied secrets are deeply redacted across all logs, errors, JSON, Markdown, CSV, and SARIF reports.

## Testing

```bash
node --test examples/vn-fintech-aml-payments-compliance/test/*.test.mjs tests/vn-fintech-aml-payments-compliance.test.mjs
```

## Legal & Tax Advice Disclaimer / Tuyên bố miễn trừ trách nhiệm

> **EN:** Not legal advice, not tax advice, and not licensed banking, payment, or AML compliance advice. Automated checks against Vietnam AML Law (`14/2022/QH15`), Decision `11/2023/QĐ-TTg`, Decree `52/2024/NĐ-CP`, SBV biometric authentication rules (Decision `2345/QĐ-NHNN` & Circular `17/2024/TT-NHNN`), VAT Law (`48/2024/QH15`), and Personal Data Protection Law (`91/2025/QH15`) are informational references only. Consolidated texts (**VBHN / Văn bản hợp nhất**) are non-operative editorial references and do not replace official primary statutes. Always verify primary legal texts on [https://luat.app/](https://luat.app/) and official State Bank of Vietnam ([https://www.sbv.gov.vn/](https://www.sbv.gov.vn/)) or government portals, and consult licensed Vietnamese legal, tax, or AML compliance counsel before executing disbursements, filing STR/LVR reports, or publishing payment policies.
>
> **VI:** Không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn tuân thủ ngân hàng, trung gian thanh toán hoặc phòng chống rửa tiền (AML) có thẩm quyền. Kết quả rà soát tự động theo Luật Phòng, chống rửa tiền (`14/2022/QH15`), Quyết định `11/2023/QĐ-TTg`, Nghị định `52/2024/NĐ-CP`, quy định xác thực sinh trắc học của NHNN (Quyết định `2345/QĐ-NHNN` & Thông tư `17/2024/TT-NHNN`), Luật Thuế GTGT (`48/2024/QH15`) và Luật Bảo vệ dữ liệu cá nhân (`91/2025/QH15`) chỉ mang tính tham khảo. Văn bản hợp nhất (**VBHN**) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Luôn đối chiếu văn bản gốc tại [https://luat.app/](https://luat.app/) và cổng thông tin chính thức của Ngân hàng Nhà nước Việt Nam ([https://www.sbv.gov.vn/](https://www.sbv.gov.vn/)), đồng thời tham vấn luật sư, chuyên gia thuế hoặc bộ phận tuân thủ AML trước khi giải ngân, nộp báo cáo giao dịch lớn/đáng ngờ hoặc ban hành quy chế thanh toán.
