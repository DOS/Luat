# DOS.AI Vietnamese Law — Vietnam HR, Labor Contract & Social Insurance (BHXH 41/2024/QH15) Compliance Starter

> **Zero-dependency Node.js 20+ ESM CLI & HTTP compliance checker** for Vietnam HR teams auditing labor contract templates, HR policies (`.md`, `.txt`), and JSON employee onboarding batches against the **Labor Code `45/2019/QH14`**, **Decree `145/2020/NĐ-CP`**, and the **Social Insurance Law transition (`58/2014/QH13` -> `41/2024/QH15`, effective `2025-07-01`)** via **DOS Legal Core (`https://api.dos.ai/v1/law`)**.

Vietnamese guide: [README.vi.md](./README.vi.md)

## Features

- **Point-in-Time `as_of_date` Compliance Engine (`src/auditor.mjs`)** (defaults to today in `Asia/Ho_Chi_Minh`, UTC+7):
  - **Social Insurance Law Transition (`58/2014/QH13` -> `41/2024/QH15`, effective `2025-07-01`):**
    - Flags expired `58/2014/QH13` (`vn/luat/2014/58-2014-qh13`) citations on/after `2025-07-01` and recommends replacement **`41/2024/QH15`** (`vn/luat/2024/41-2024-qh15`).
    - Enforces compulsory BHXH enrollment across all four `worker_type` cohorts:
      - `full_time` (contracts >= 1 month or indefinite)
      - `part_time` (contracts >= 1 month earning >= statutory BHXH reference level: `2,340,000 VND/month` before `2026-07-01` under Decree `73/2024/NĐ-CP`, `2,530,000 VND/month` from `2026-07-01` under Decree `161/2026/NĐ-CP` Art. 3(2) [Art. 6(2) ends `73/2024/NĐ-CP`], paired with Art. 2(1)(l), Art. 7 & Art. 141 Law `41/2024/QH15`; auto-resolved by `as_of_date`, configurable via `--reference-level`)
      - `enterprise_manager_no_salary` (non-salaried enterprise managers & controllers under Art. 2(1)(n) Law `41/2024/QH15`)
      - `household_business_owner` (registered household business owners under Art. 2(1)(m) Law `41/2024/QH15` & Decree `158/2025/NĐ-CP`)
    - Before `2025-07-01`, expanded `41/2024/QH15` cohorts receive non-blocking `WARN` transition advisories rather than `HOLD`.
  - **Labor Code `45/2019/QH14` (`vn/bl/2019/45-2019-qh14`) & Decree `145/2020/NĐ-CP` (`vn/nd/2020/145-nd-cp`):**
    - **Probation caps (Art. 24(3) & Art. 25):** prohibits probation on contracts `< 1 month`; caps probation at `180 days` (enterprise executive), `60 days` (college+), `30 days` (vocational/intermediate), and `6 working days` (other).
    - **Overtime caps (Art. 107, Decree `145/2020/NĐ-CP` Art. 60–62 & Resolution `17/2022/UBTVQH15`):** `40h/month` standard (`41–60h/month` conditional `WARN` when `special_overtime_sector: true` under Resolution `17/2022/UBTVQH15`; `> 60h/month` critical `HOLD`), `200h/year` standard (`300h/year` only for eligible special sectors with provincial labor authority notification).
    - **Unilateral termination & notice (Art. 35 & Art. 36):** flags unlawful at-will / immediate termination clauses and insufficient notice periods (`45 days` indefinite, `30 days` 12–36 months, `3 working days` `< 12 months`).
  - **`#545` Enterprise Registration Decree Transition & VBHN Separation:**
    - Flags expired Decree `01/2021/NĐ-CP` (`vn/nd/2021/01-nd-cp`) on/after `2025-07-01` -> replaced by **`168/2025/NĐ-CP`** (`vn/nd/2025/168-nd-cp`).
    - Separates non-operative consolidated texts (**VBHN / Văn bản hợp nhất**, e.g. `19/VBHN-VPQH`, `vn/vbhn/...`) from operative primary statutes.
- **DOS Legal Core REST v1 Integration + Deterministic `--offline` Mode:**
  - Live mode calls canonical DOS Legal Core REST v1 endpoints at `https://api.dos.ai/v1/law`:
    - `POST /v1/law/citations/verify`
    - `POST /v1/law/effectiveness`
    - `POST /v1/law/compliance/impact` (tenant identity is strictly server-bound via Bearer token)
    - `GET /v1/law/templates` (with strict official URL allowlist sanitization)
  - Fail-closed `HOLD` / `WARN` / `ALLOW` decisions (upstream verification errors force `HOLD`).
- **CI/CD & HTTP Server (`src/cli.mjs`, `src/server.mjs`, `src/reporters.mjs`):**
  - Emits **Markdown**, **JSON**, and **SARIF 2.1.0** reports (`--format markdown|json|sarif`).
  - CI severity gate (`--fail-on-severity critical|high|medium|low|none`, exits with code `2` when breached).
  - Hardened loopback HTTP server (`--serve`, default `127.0.0.1:8789`).

## Quickstart

### 1. Offline Demo (No Network / No API Key)

```bash
node examples/vn-hr-labor-bhxh-compliance/src/cli.mjs --offline --as-of 2026-07-01
```

### 2. Audit a Labor Contract Template (`.md` / `.txt`) & Emit SARIF 2.1.0

```bash
node examples/vn-hr-labor-bhxh-compliance/src/cli.mjs \
  examples/vn-hr-labor-bhxh-compliance/samples/sample-labor-contract-legacy.md \
  --offline \
  --as-of 2026-07-01 \
  --format sarif \
  --fail-on-severity high \
  --out hr-compliance.sarif
```

### 3. Audit a JSON Employee Onboarding Batch

```bash
node examples/vn-hr-labor-bhxh-compliance/src/cli.mjs \
  examples/vn-hr-labor-bhxh-compliance/samples/sample-onboarding-batch.json \
  --offline \
  --as-of 2026-07-01 \
  --include-impact \
  --include-templates \
  --format json
```

### 4. Start the Hardened HTTP Compliance Server

```bash
node examples/vn-hr-labor-bhxh-compliance/src/cli.mjs --serve --offline --host 127.0.0.1 --port 8789
```

Endpoints:
- `GET /healthz`
- `POST /v1/hr/audit/document`
- `POST /v1/hr/audit/onboarding`
- `POST /v1/hr/citations/verify`
- `POST /v1/hr/effectiveness`
- `POST /v1/hr/compliance/impact`
- `GET /v1/hr/templates`

### 5. Live Mode Against DOS Legal Core (`https://api.dos.ai/v1/law`)

Obtain an API key from [https://luat.app/api-mcp](https://luat.app/api-mcp):

```bash
export DOS_API_KEY="your_server_side_dos_api_key"
node examples/vn-hr-labor-bhxh-compliance/src/cli.mjs \
  examples/vn-hr-labor-bhxh-compliance/samples/sample-onboarding-batch.json \
  --as-of 2026-07-01 \
  --include-impact \
  --include-templates
```

## Security Model

- **Zero External Runtime Dependencies**: Pure Node.js >= 20 ESM built-ins only (`node:fs`, `node:http`, `node:path`, `node:crypto`, native `fetch`).
- **SSRF & Redirect Protection**: Outbound calls are allowlisted exclusively to `https://api.dos.ai/v1/law` and `https://beta-api.dos.ai/v1/law` (loopback HTTP allowed only with explicit `--allow-loopback` for tests), block private RFC1918/IPv6/cloud-metadata IPs, and set `redirect: "manual"` to reject all 3xx redirects fail-closed.
- **Bounded HTTP Body (`413`) & Pre-HTTP `dos_sk_` Leak Guard**: Inbound server requests reject any raw or percent-encoded `dos_sk_` key in URLs, headers, or bodies (`400 CLIENT_API_KEY_FORBIDDEN`) and enforce strict `Content-Length` + streaming body caps (`413 PAYLOAD_TOO_LARGE`).
- **Workspace Symlink & Path-Traversal Containment**: All file inputs and `--out` destinations must resolve strictly inside `--workspace` with zero symlinks permitted.
- **Deep Secret Redaction**: `dos_sk_*`, `whsec_*`, `Bearer`, `x-api-key`, and caller-supplied secrets are deeply redacted across all logs, errors, JSON, Markdown, and SARIF reports.

## Testing

```bash
node --test examples/vn-hr-labor-bhxh-compliance/test/*.test.mjs tests/vn-hr-labor-bhxh-compliance.test.mjs
```

## Legal & Tax Advice Disclaimer / Tuyên bố miễn trừ trách nhiệm

> **EN:** Not legal advice, not tax advice, and not professional HR/payroll advice. Automated Vietnam Labor Code (`45/2019/QH14`), Social Insurance Law (`41/2024/QH15`), and statutory citation checks are informational references only. Consolidated texts (**VBHN / Văn bản hợp nhất**) are non-operative editorial references and do not replace official primary statutes. Always verify primary legal texts on [https://luat.app/](https://luat.app/) and official government portals, and consult licensed Vietnamese legal, tax, or social insurance counsel before signing employment contracts or filing BHXH/tax declarations.
>
> **VI:** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn nhân sự/tiền lương. Kết quả rà soát tự động Bộ luật Lao động (`45/2019/QH14`), Luật Bảo hiểm xã hội (`41/2024/QH15`) và xác minh trích dẫn pháp luật Việt Nam chỉ mang tính tham khảo. Văn bản hợp nhất (**VBHN**) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Luôn đối chiếu văn bản gốc tại [https://luat.app/](https://luat.app/) và cổng thông tin chính thức của cơ quan nhà nước, đồng thời tham vấn luật sư, chuyên gia thuế hoặc BHXH có thẩm quyền trước khi ký hợp đồng lao động hay kê khai BHXH/thuế.
