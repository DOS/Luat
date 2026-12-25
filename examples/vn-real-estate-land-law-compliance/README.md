# DOS.AI Vietnamese Law — Vietnam Real Estate, Land Law (31/2024/QH15), Housing & Real Estate Business Compliance Starter

> **Zero-dependency Node.js 20+ ESM CLI & HTTP compliance checker** for Vietnam real estate developers, proptech teams, legal ops, and brokers auditing sale, off-plan, deposit, lease, and land-use-right transfer contracts (`.md`, `.txt`) and JSON project/transaction batches against the **`2024-08-01` triple-law cutover** (**Land Law `31/2024/QH15`**, **Housing Law `27/2023/QH15`**, **Real Estate Business Law `29/2023/QH15`**) and **VAT Law `48/2024/QH15`** cashless rules via **DOS Legal Core (`https://api.dos.ai/v1/law`)**.

Vietnamese guide: [README.vi.md](./README.vi.md)

## Features

- **Point-in-Time `as_of_date` Compliance Engine (`src/auditor.mjs`)** (defaults to today in `Asia/Ho_Chi_Minh`, UTC+7):
  - **`2024-08-01` Triple-Law Cutover & Supersession Detection** (accelerated by Law `43/2024/QH15`):
    - **Land Law**: flags expired `45/2013/QH13` (`vn/luat/2013/45-2013-qh13`) on/after `2024-08-01` -> replaced by **`31/2024/QH15`** (`vn/luat/2024/31-2024-qh15`).
    - **Housing Law**: flags expired `65/2014/QH13` (`vn/luat/2014/65-2014-qh13`) on/after `2024-08-01` -> replaced by **`27/2023/QH15`** (`vn/luat/2023/27-2023-qh15`).
    - **Real Estate Business Law**: flags expired `66/2014/QH13` (`vn/luat/2014/66-2014-qh13`) on/after `2024-08-01` -> replaced by **`29/2023/QH15`** (`vn/luat/2023/29-2023-qh15`).
  - **Off-Plan Housing Statutory Payment Caps (Law `29/2023/QH15`, effective `2024-08-01`):**
    - **Deposit cap (Art. 23(5)):** developer deposit capped at **`<= 5%`** of sale/lease-purchase price, collectible only after housing meets Art. 24 sales eligibility conditions.
    - **Initial installment cap (Art. 25(1)):** first payment **`<= 30%`** of contract value, explicitly **including the deposit**.
    - **Cumulative pre-handover cap (Art. 25(1)–(2)):** **`<= 70%`** for domestic developers, **`<= 50%`** for foreign-invested (**FDI**) developers and off-plan lease-purchase contracts.
    - **Pre-LURC / pink-book cap (Art. 25(3)):** **`<= 95%`** prior to issuance of the Certificate of Land Use Rights and Ownership of Assets Attached to Land (*Giấy chứng nhận / sổ hồng*).
    - **Eligibility & Bank Guarantee checks (Art. 24 & Art. 26):** flags missing provincial housing authority sales eligibility notice, pre-eligibility deposits, unlawful bank-guarantee waivers, and dual-price under-declaration clauses (Art. 47).
  - **Mandatory Non-Cash Bank Payments & `5,000,000 VND` VAT Cashless Threshold:**
    - **Art. 48 Law `29/2023/QH15`:** real estate project investors, real estate business enterprises, and real estate service enterprises must receive payments via accounts at lawful credit institutions or foreign bank branches in Vietnam (effective `2024-08-01`).
    - **Law `48/2024/QH15` & Decree `181/2025/NĐ-CP` (effective `2025-07-01`):** input VAT creditability requires non-cash payment vouchers for purchases **`>= 5,000,000 VND`** (lowered from `20,000,000 VND` under superseded Law `13/2008/QH12`).
  - **`#545` Enterprise Registration Decree Transition & VBHN Primary-Source Separation:**
    - Flags expired Decree `01/2021/NĐ-CP` (`vn/nd/2021/01-nd-cp`) on/after `2025-07-01` -> replaced by **`168/2025/NĐ-CP`** (`vn/nd/2025/168-nd-cp`).
    - Separates non-operative consolidated texts (**VBHN / Văn bản hợp nhất**, e.g., `04/VBHN-VPQH`, `vn/vbhn/...`) from operative primary statutes.
- **DOS Legal Core REST v1 Integration + Deterministic `--offline` Mode:**
  - Live mode calls canonical DOS Legal Core REST v1 endpoints at `https://api.dos.ai/v1/law`:
    - `POST /v1/law/citations/verify`
    - `POST /v1/law/effectiveness`
    - `POST /v1/law/compliance/impact` (tenant identity is strictly server-bound via Bearer token)
    - `GET /v1/law/templates` (with strict official URL allowlist sanitization)
  - Fail-closed `HOLD` / `WARN` / `ALLOW` decisions (upstream verification errors force `HOLD`).
- **CI/CD & Hardened Loopback HTTP Server (`src/cli.mjs`, `src/server.mjs`, `src/reporters.mjs`):**
  - Emits **Markdown**, **JSON**, and **SARIF 2.1.0** reports (`--format markdown|json|sarif`).
  - CI severity gate (`--fail-on-severity critical|high|medium|low|none`, exits with code `2` when breached).
  - Hardened loopback HTTP server (`--serve`, default `127.0.0.1:8791`).

## Quickstart

### 1. Offline Demo (No Network / No API Key)

```bash
node examples/vn-real-estate-land-law-compliance/src/cli.mjs --offline --as-of 2026-07-01
```

### 2. Audit an Off-Plan Sale Contract (`.md` / `.txt`) & Emit SARIF 2.1.0

```bash
node examples/vn-real-estate-land-law-compliance/src/cli.mjs \
  examples/vn-real-estate-land-law-compliance/samples/sample-offplan-sale-contract-legacy.md \
  --offline \
  --as-of 2026-07-01 \
  --format sarif \
  --fail-on-severity high \
  --out real-estate-compliance.sarif
```

### 3. Audit a JSON Project / Transaction Batch

```bash
node examples/vn-real-estate-land-law-compliance/src/cli.mjs \
  examples/vn-real-estate-land-law-compliance/samples/sample-project-batch-legacy.json \
  --offline \
  --as-of 2026-07-01 \
  --include-impact \
  --include-templates \
  --format json
```

### 4. Start the Hardened HTTP Compliance Server

```bash
node examples/vn-real-estate-land-law-compliance/src/cli.mjs --serve --offline --host 127.0.0.1 --port 8791
```

Endpoints:
- `GET /healthz`
- `POST /v1/real-estate/audit/document`
- `POST /v1/real-estate/audit/batch`
- `POST /v1/real-estate/citations/verify`
- `POST /v1/real-estate/effectiveness`
- `POST /v1/real-estate/compliance/impact`
- `GET /v1/real-estate/templates`

### 5. Live Mode Against DOS Legal Core (`https://api.dos.ai/v1/law`)

Obtain an API key from [https://luat.app/api-mcp](https://luat.app/api-mcp):

```bash
export DOS_API_KEY="your_server_side_dos_api_key"
node examples/vn-real-estate-land-law-compliance/src/cli.mjs \
  examples/vn-real-estate-land-law-compliance/samples/sample-project-batch-legacy.json \
  --as-of 2026-07-01 \
  --include-impact \
  --include-templates
```

## Security Model

- **Zero External Runtime Dependencies**: Pure Node.js >= 20 ESM built-ins only (`node:fs`, `node:http`, `node:path`, `node:crypto`, native `fetch`).
- **SSRF & Redirect Protection**: Outbound calls are allowlisted exclusively to `https://api.dos.ai/v1/law` and `https://beta-api.dos.ai/v1/law` (loopback HTTP allowed only with explicit `--allow-loopback` for tests), block private RFC1918/IPv6/cloud-metadata IPs, and set `redirect: "manual"` to reject all 3xx redirects fail-closed.
- **Bounded HTTP Body (`413`), Host/Content-Type & Pre-HTTP `dos_sk_` Leak Guard**: Inbound server requests reject non-loopback `Host` headers (`403 FORBIDDEN_HOST`, configurable via `--allowed-hosts` / `RE_COMPLIANCE_ALLOWED_HOSTS` when behind an internal TLS gateway), require `application/json` on `POST` (`415`), reject any raw or percent-encoded `dos_sk_` key in URLs, headers, or bodies (`400 CLIENT_API_KEY_FORBIDDEN`), enforce strict `Content-Length` + Node >=20.0.0 safe streaming body caps (`413 PAYLOAD_TOO_LARGE`), and cleanly destroy excess streams (`req.destroy()`).
- **Workspace Symlink & Path-Traversal Containment**: All file inputs and `--out` destinations must resolve strictly inside `--workspace` with zero symlinks permitted.
- **Deep Secret Redaction**: `dos_sk_*`, `whsec_*`, `Bearer`, `x-api-key`, and caller-supplied secrets are deeply redacted across all logs, errors, JSON, Markdown, and SARIF reports.

## Testing

```bash
node --test examples/vn-real-estate-land-law-compliance/test/*.test.mjs tests/vn-real-estate-land-law-compliance.test.mjs
```

## Legal & Tax Advice Disclaimer / Tuyên bố miễn trừ trách nhiệm

> **EN:** Not legal advice, not tax advice, and not real estate brokerage or notarization counsel. Automated Vietnam Land Law (`31/2024/QH15`), Housing Law (`27/2023/QH15`), Real Estate Business Law (`29/2023/QH15`), VAT Law (`48/2024/QH15`), and statutory citation checks are informational references only. Consolidated texts (**VBHN / Văn bản hợp nhất**) are non-operative editorial references and do not replace official primary statutes. Always verify primary legal texts on [https://luat.app/](https://luat.app/) and official government portals, and consult licensed Vietnamese legal, tax, or notary professionals before executing property deposit, sale, lease, or land-use-right transfer transactions.
>
> **VI:** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn môi giới/công chứng bất động sản. Kết quả rà soát tự động Luật Đất đai (`31/2024/QH15`), Luật Nhà ở (`27/2023/QH15`), Luật Kinh doanh bất động sản (`29/2023/QH15`), Luật Thuế GTGT (`48/2024/QH15`) và xác minh trích dẫn pháp luật Việt Nam chỉ mang tính tham khảo. Văn bản hợp nhất (**VBHN**) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Luôn đối chiếu văn bản gốc tại [https://luat.app/](https://luat.app/) và cổng thông tin chính thức của cơ quan nhà nước, đồng thời tham vấn luật sư, chuyên gia thuế hoặc công chứng viên có thẩm quyền trước khi ký kết hợp đồng đặt cọc, mua bán, cho thuê hay chuyển nhượng quyền sử dụng đất.
