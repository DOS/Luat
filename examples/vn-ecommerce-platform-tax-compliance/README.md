# Vietnam E-Commerce Platform & Household Seller Tax (Decree 117/2025/NĐ-CP) Compliance Starter

[Tiếng Việt (README.vi.md)](./README.vi.md)

Zero-dependency **Node.js >= 20 ESM** CLI & hardened loopback HTTP compliance starter auditing Vietnam e-commerce marketplace seller settlement batches (**Shopee, TikTok Shop, Lazada** — RFC 4180 CSV & JSON) and platform/seller policies (`.md`, `.txt`) against **Decree `117/2025/NĐ-CP`** and the 2024–2026 Vietnamese e-commerce, tax, e-invoice, and consumer-protection statutory stack via **DOS Legal Core (`https://api.dos.ai/v1/law`)**.

> **Disclaimer (EN):** Not legal advice, not tax advice, and not licensed tax-agent or accounting advice. Automated Vietnam e-commerce platform VAT/PIT withholding (Decree 117/2025/NĐ-CP), e-invoice, consumer protection (Law 19/2023/QH15), and statutory citation checks are informational references only. Consolidated texts (VBHN / Văn bản hợp nhất) are non-operative editorial references and do not replace official primary statutes. Always verify primary legal texts on https://luat.app/ and official tax/MOIT portals (https://thuongmaidientu.gdt.gov.vn/, https://hoadondientu.gdt.gov.vn/, https://online.gov.vn/), and consult a licensed Vietnamese lawyer or certified tax adviser before filing tax returns or settling seller payouts.
>
> **Miễn trừ trách nhiệm (VI):** Không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế đại lý thuế hay dịch vụ kế toán có chứng chỉ hành nghề. Kết quả kiểm tra tự động về khấu trừ thuế GTGT/TNCN sàn thương mại điện tử (Nghị định 117/2025/NĐ-CP), hóa đơn điện tử, bảo vệ quyền lợi người tiêu dùng (Luật 19/2023/QH15) và xác minh trích dẫn pháp luật chỉ mang tính tham khảo. Văn bản hợp nhất (VBHN) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Luôn đối chiếu văn bản gốc tại https://luat.app/ và cổng chính thức của cơ quan Thuế/Bộ Công Thương (https://thuongmaidientu.gdt.gov.vn/, https://hoadondientu.gdt.gov.vn/, https://online.gov.vn/), đồng thời tham vấn luật sư hoặc chuyên gia thuế trước khi kê khai nộp thuế hay quyết toán cho người bán.

---

## Statutory Coverage (Point-in-Time `as_of_date`, `Asia/Ho_Chi_Minh`)

### 1. Decree `117/2025/NĐ-CP` Platform VAT & PIT Withholding Engine (Effective `2025-07-01`)

For **payment-enabled e-commerce platforms** (`platform_has_payment = true`) settling completed orders on or after `2025-07-01` for `household_business` or `individual` sellers:

| Supply Category (`supply_category`) | VAT Rate | PIT Rate (`resident`) | PIT Rate (`non_resident`) |
| --- | ---: | ---: | ---: |
| `goods` (Hàng hóa) | **1%** | **0.5%** | **1%** |
| `services` (Dịch vụ) | **5%** | **2%** | **5%** |
| `transport_or_attached_services` (Vận tải, dịch vụ gắn hàng hóa) | **3%** | **1.5%** | **2%** |

- **Corporate Sellers (`corporate`):** Excluded from Decree `117/2025/NĐ-CP` individual withholding (improper withholding triggers `HOLD`). Verified instead for Vietnam weighted mod-11 enterprise MST check-digit, taxpayer risk bulletins (`POST /v1/law/risk/lookup`), e-invoice compliance (`123/2020/NĐ-CP` -> `70/2025/NĐ-CP` -> `254/2026/NĐ-CP`), and **Law `48/2024/QH15`** unconditional **`5,000,000 VND`** cashless VAT deduction threshold (effective `2025-07-01`; `20,000,000 VND` prior).
- **Non-Payment Platforms (`platform_has_payment = false`):** Exempt from mandatory withholding; emits `WARN` reminder for seller self-declaration on `https://thuongmaidientu.gdt.gov.vn/` while still enforcing seller KYC identity completeness (`HOLD` if missing MST/12-digit CCCD).
- **Pre-`2025-07-01` Cutover:** Orders settled before `2025-07-01` evaluate under pre-Decree 117 seller self-declaration rules.

### 2. E-Commerce, Consumer Protection & HKD Transition Policy Audit

- **E-Commerce Decree:** `52/2013/NĐ-CP` amended by `85/2021/NĐ-CP` (MOIT `https://online.gov.vn/` registration & seller KYC).
- **Consumer Protection:** Law `19/2023/QH15` (effective `2024-07-01`, replacing expired `59/2010/QH12`) Art. 39 digital platform disclosures, return/complaint channels, and sponsored/KOL ad transparency.
- **Tax Administration & HKD E-Invoice Transition:** Law `108/2025/QH15` (general cutover `2026-07-01` replacing Law `38/2019/QH14`; Art. 52 HKD declaration & e-invoice transition effective `2026-01-01` ending presumptive lump-sum tax `thuế khoán`) + Decree `70/2025/NĐ-CP` -> `254/2026/NĐ-CP` (`2026-07-01`).
- **Enterprise Registration (`#545`):** Decree `168/2025/NĐ-CP` (effective `2025-07-01`, replacing expired `01/2021/NĐ-CP`).
- **VBHN Separation:** Consolidated texts (*Văn bản hợp nhất*, e.g. `15/VBHN-BTC`, `01/VBHN-BCT`) are strictly separated from operative primary statutes.

---

## Canonical DOS Legal Core REST v1 Endpoints

Live mode authenticates with server-side `Authorization: Bearer $DOS_API_KEY` against `https://api.dos.ai/v1/law`:

- `POST /v1/law/citations/verify` — Anti-hallucination statutory citation verification
- `POST /v1/law/effectiveness` — Deterministic point-in-time Canonical ELI/AKN URI effectiveness
- `POST /v1/law/risk/lookup` — Corporate seller MST business risk & adverse GDT bulletin lookup (POST JSON only)
- `POST /v1/law/compliance/impact` — Before-vs-after regulatory impact assessment (`human_review_required: true`)

Deterministic `--offline` mode provides full local parity without network access or API keys, failing closed with `HOLD` / `WARN` / `ALLOW`.

---

## Quick Start

```bash
cd examples/vn-ecommerce-platform-tax-compliance

# 1. Deterministic offline demo (CSV settlement batch + legacy policy doc)
node src/cli.mjs --offline --as-of 2026-07-15

# 2. Audit Shopee/TikTok Shop CSV settlement batch as Markdown, JSON, SARIF 2.1.0, or formula-safe CSV
node src/cli.mjs samples/shopee-tiktok-settlement-batch.csv --offline --as-of 2026-07-15 --format markdown
node src/cli.mjs samples/shopee-tiktok-settlement-batch.csv --offline --as-of 2026-07-15 --format sarif
node src/cli.mjs samples/shopee-tiktok-settlement-batch.csv --offline --as-of 2026-07-15 --format csv

# 3. CI gate: exit code 2 when any finding meets or exceeds --fail-on-severity
node src/cli.mjs samples/platform-seller-policy-legacy.md --offline --as-of 2026-07-15 --fail-on-severity high

# 4. Start hardened loopback HTTP server (127.0.0.1:8791)
node src/cli.mjs --serve --offline
```

### Live Mode (with DOS Legal Core API Key)

```bash
cp .env.example .env
# Set DOS_API_KEY=dos_sk_... (server-side only, never expose to clients)
node --env-file=.env src/cli.mjs samples/platform-seller-policy-compliant.md --as-of 2026-07-15 --include-impact
```

---

## Loopback HTTP Endpoints (`127.0.0.1:8791`)

| Method & Path | Description |
| --- | --- |
| `GET /healthz` | Service health & version status |
| `POST /v1/ecommerce-tax/audit/settlement` | Audit CSV (`text/csv`) or JSON (`application/json`) settlement batch (`?format=json\|markdown\|sarif\|csv`) |
| `POST /v1/ecommerce-tax/audit/policy` | Audit inline `.md`/`.txt` seller/platform policy (`format`: `json\|markdown\|sarif\|csv`) |
| `POST /v1/ecommerce-tax/citations/verify` | Point-in-time citation verification proxy |
| `POST /v1/ecommerce-tax/effectiveness` | Point-in-time Canonical URI effectiveness proxy |
| `POST /v1/ecommerce-tax/risk/lookup` | Corporate MST / CCCD taxpayer risk lookup proxy (POST JSON only) |
| `POST /v1/ecommerce-tax/compliance/impact` | Decree 117/2025/NĐ-CP & 2025–2026 regulatory impact delta |

---

## Security Controls

- **Strict HTTPS Allowlist & SSRF Blocker:** Allows only `https://api.dos.ai/v1/law` and `https://beta-api.dos.ai/v1/law` (port 443); blocks RFC 1918/ULA IPv4/IPv6, link-local, AWS/GCP/Azure metadata (`169.254.169.254`, `metadata.google.internal`), and redirects (`redirect: "manual"`).
- **Pre-HTTP & Outbound `dos_sk_` Leak Prevention:** Rejects raw, percent-encoded, and JSON unicode-escaped `dos_sk_` keys in inbound URLs/headers/bodies and outbound URLs/bodies.
- **Deep Secret Redaction:** Redacts API keys, Bearer/Basic tokens, HMAC signatures, and sensitive fields across all JSON, Markdown, SARIF, CSV, and error outputs.
- **CSV Formula Injection Neutralization:** Prefixes leading `=`, `+`, `-`, `@`, `\t`, `\r`, `\n` cells with `'`.
- **Hardened HTTP Server:** Binds `127.0.0.1`, enforces `413 PAYLOAD_TOO_LARGE` streaming body cap, `req.destroy()` cleanup when `res.headersSent`, and `Cache-Control: no-store` / `X-Content-Type-Options: nosniff` / `X-Frame-Options: DENY`.

---

## Running Tests

```bash
node --test test/*.test.mjs
```
