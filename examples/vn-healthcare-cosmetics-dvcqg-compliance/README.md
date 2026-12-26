# DOS.AI Vietnamese Law — Vietnam Healthcare, Cosmetics, Supplements & Medical Device DVCQG Compliance Starter

> **Zero-dependency Node.js 20+ ESM CLI & loopback HTTP compliance starter** auditing Vietnam cosmetics, functional foods / health supplements, ordinary foods, medical devices (Class A/B vs C/D), and pharmacy product dossiers (`.csv`, `.json`) and marketing/labeling copy (`.md`, `.txt`) against MOH & DVCQG regulations via **DOS Legal Core (`https://api.dos.ai/v1/law`)**.

Vietnamese guide: [README.vi.md](./README.vi.md)

## Features

- **Point-in-Time `as_of_date` Statutory Compliance Engine (`src/auditor.mjs`)** (defaults to today in `Asia/Ho_Chi_Minh`, UTC+7):
  - **Cosmetics (`cosmetics` — Circular `06/2011/TT-BYT`, Circular `09/2015/TT-BYT`):** enforces Cosmetic Product Notification Receipt (*Phiếu công bố sản phẩm mỹ phẩm*), dossier-type validation, expiry checks, and Advertising Content Confirmation (*Giấy xác nhận nội dung quảng cáo*).
  - **Health Supplements vs Ordinary Foods (`health_supplement` / `ordinary_food` — Decree `15/2018/NĐ-CP`):**
    - Requires MOH/VFA Product Registration Certificate (*Giấy tiếp nhận đăng ký bản công bố sản phẩm*) for health supplements and blocks unlawful use of ordinary food self-declaration (*Tự công bố sản phẩm*).
    - Enforces verbatim mandatory disclaimer `"Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh"` (Art. 27(2) Decree `15/2018/NĐ-CP`) and prior Advertising Content Confirmation (*Giấy xác nhận nội dung quảng cáo*, Art. 26–27).
    - Requires Self-Declaration (*Tự công bố sản phẩm*, Art. 4–5 Decree `15/2018/NĐ-CP`) for prepackaged ordinary foods.
  - **Medical Devices (`medical_device` — Decree `98/2021/NĐ-CP` amended by `07/2023/NĐ-CP`):**
    - Enforces risk classification (`A`, `B`, `C`, `D`): Class A/B require Declaration of Applicable Standards (*Số công bố tiêu chuẩn áp dụng*); Class C/D require MOH Circulation Registration Number (*Số đăng ký lưu hành*) and reject standards/self-declarations.
  - **Pharmacy (`pharmacy` — Pharmacy Law `105/2016/QH13` amended by Law `44/2024/QH15`, effective `2025-07-01`):**
    - Requires Drug Circulation Registration (*Giấy đăng ký lưu hành thuốc*).
    - Enforces Law `44/2024/QH15` point-in-time e-commerce controls: restricts online retail of prescription drugs on/after `2025-07-01` (`HOLD`, with pre-cutover `WARN` transition advisory) and emits pharmacist consultation / MOH notification notice for online OTC drug sales.
  - **Prohibited Curative / Medical Claim Scanner (Decree `15/2018/NĐ-CP` & Advertising Law `16/2012/QH13`):**
    - Detects prohibited Vietnamese & English medical/curative claims on cosmetics and foods/supplements (`chữa bệnh`, `điều trị dứt điểm`, `trị khỏi`, `thay thế thuốc chữa bệnh`, `bác sĩ khuyên dùng`, `cures disease`, `treats cancer`, `replaces medicine`) while safely excluding the verbatim negated mandatory disclaimer to prevent false positives.
- **Canonical DOS Legal Core REST v1 Integrations + Deterministic `--offline` Mode:**
  - `GET /v1/law/procedures/{code}` — DVCQG Administrative Procedure (TTHC) lookup & legal-basis drift detection (preserving exact canonical `#545` codes without swapping titles: `2.002043` = Enterprise Registration with Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` drift on/after `2025-07-01`, `1.001193` = Birth Registration, `1.004602` = International Travel Business Licensing).
  - `GET /v1/law/hs-codes/{code}` — HS code & FTA tariff schedule lookup (`3304.99.30`, `2106.90.72`, `2106.90.99`, `9018.90.90`, `3004.90.99` across `MFN`, `EVFTA`, `ATIGA`, `CPTPP`, `VKFTA`, `RCEP`, `ACFTA`).
  - `POST /v1/law/citations/verify` & `POST /v1/law/effectiveness` — point-in-time statute verification and strict separation of operative primary statutes from non-operative consolidated texts (**VBHN / Văn bản hợp nhất**, e.g. `07/VBHN-BYT`, `04/VBHN-BYT`).
- **Four Reporters & CI/CD Severity Gate (`src/reporters.mjs`, `src/cli.mjs`):**
  - **JSON**, **GitHub-Flavored Markdown**, **SARIF 2.1.0**, and **formula-injection-safe RFC 4180 CSV** (`--format summary|markdown|json|csv|sarif`).
  - `--fail-on-severity critical|high|medium|low|none` and `--fail-on-hold` (exits with code `2` when breached).
- **Hardened Loopback HTTP Server (`src/server.mjs`):**
  - Binds `127.0.0.1` by default, Node `>=20.0.0` safe request streaming, `413 PAYLOAD_TOO_LARGE` byte cap, `req.destroy()` cleanup, SSRF/redirect/secret-redaction guards, optional HMAC-SHA256 webhook auth.

## Quickstart

### 1. Offline Demo (No Network / No API Key)

```bash
node examples/vn-healthcare-cosmetics-dvcqg-compliance/src/cli.mjs --offline --as-of 2026-07-01
```

### 2. Audit Product Dossiers (CSV or JSON) & Export Formula-Safe CSV / Markdown / JSON / SARIF

```bash
node examples/vn-healthcare-cosmetics-dvcqg-compliance/src/cli.mjs \
  examples/vn-healthcare-cosmetics-dvcqg-compliance/samples/product-dossiers-batch.csv \
  --offline \
  --as-of 2026-07-01 \
  --format markdown \
  --fail-on-severity high
```

### 3. Audit Marketing / Labeling Copy (`.md` / `.txt`) & Emit SARIF 2.1.0

```bash
node examples/vn-healthcare-cosmetics-dvcqg-compliance/src/cli.mjs \
  examples/vn-healthcare-cosmetics-dvcqg-compliance/samples/ad-copy-violations.md \
  --offline \
  --advertising \
  --as-of 2026-07-01 \
  --format sarif \
  --fail-on-severity critical \
  --out healthcare-compliance.sarif
```

Pass `--advertising` to additionally enforce Advertising Content Confirmation (`XNQC`) / MOH portal disclosure checks on `.md`/`.txt` marketing copy.

### 4. Start the Hardened Loopback HTTP Compliance Server

```bash
node examples/vn-healthcare-cosmetics-dvcqg-compliance/src/cli.mjs --serve --offline --host 127.0.0.1 --port 8790
```

Endpoints:
- `GET /healthz`
- `POST /v1/healthcare/audit/dossiers`
- `POST /v1/healthcare/audit/copy`
- `GET /v1/healthcare/procedures/:code`
- `GET /v1/healthcare/hs-codes/:code`
- `POST /v1/healthcare/citations/verify`
- `POST /v1/healthcare/effectiveness`

### 5. Live Mode Against DOS Legal Core (`https://api.dos.ai/v1/law`)

Obtain a server-side API key from [https://luat.app/api-mcp](https://luat.app/api-mcp):

```bash
export DOS_API_KEY="your_server_side_dos_api_key"
node examples/vn-healthcare-cosmetics-dvcqg-compliance/src/cli.mjs \
  examples/vn-healthcare-cosmetics-dvcqg-compliance/samples/product-dossiers-batch.json \
  --as-of 2026-07-01 \
  --format json
```

## Security Model

- **Zero External Runtime Dependencies:** Node.js `>=20.0.0` ESM built-ins only (`node:fs`, `node:http`, `node:net`, `node:path`, `node:crypto`, native `fetch`).
- **Strict SSRF & Redirect Blocking:** Allowlists only `https://api.dos.ai/v1/law` and `https://beta-api.dos.ai/v1/law` (loopback HTTP requires explicit `--allow-loopback`), blocks RFC1918/IPv6/cloud-metadata hosts, and rejects all 3xx redirects fail-closed (`redirect: "manual"`).
- **Pre-HTTP `dos_sk_` Leak Guard & Bounded `413` Streaming:** Rejects raw or percent/unicode-escaped `dos_sk_` keys in URLs, headers, and bodies (`400 CLIENT_API_KEY_FORBIDDEN`) and enforces streaming byte limits (`413 PAYLOAD_TOO_LARGE`).
- **Prototype-Pollution-Safe Parsing & Formula-Safe CSV Export:** Uses `Object.create(null)`, `Object.hasOwn`, rejects `__proto__`/`constructor`/`prototype`, and neutralizes leading `=`, `+`, `-`, `@`, `\t`, `\r`, `\n` on CSV export.
- **Official Source URL Allowlists:** Sanitizes DVCQG links strictly to `https://dichvucong.gov.vn/` and official legal links to `*.gov.vn`, `vbpl.vn`, `quochoi.vn`, `luat.app`, and `api.dos.ai`.

## Testing

```bash
node --test examples/vn-healthcare-cosmetics-dvcqg-compliance/test/*.test.mjs tests/vn-healthcare-cosmetics-dvcqg-compliance.test.mjs
```

## Legal, Medical & Tax Advice Disclaimer / Tuyên bố miễn trừ trách nhiệm

> **EN:** Not legal advice, not medical advice, and not tax advice. Automated Vietnam Ministry of Health (MOH), DVCQG Administrative Procedure (TTHC), cosmetics (`06/2011/TT-BYT`), food & health supplements (`15/2018/NĐ-CP`), medical devices (`98/2021/NĐ-CP` & `07/2023/NĐ-CP`), pharmacy (`105/2016/QH13` & `44/2024/QH15`), and advertising (`16/2012/QH13`) compliance checks are informational references only. Consolidated texts (**VBHN / Văn bản hợp nhất**) are non-operative editorial references and do not replace official primary statutes. Always verify primary legal texts on [https://luat.app/](https://luat.app/), [https://dichvucong.gov.vn/](https://dichvucong.gov.vn/), and [https://moh.gov.vn/](https://moh.gov.vn/), and consult licensed Vietnamese legal, regulatory, medical, or tax professionals before filing dossiers or publishing labeling/advertising.
>
> **VI:** Không phải tư vấn pháp lý, không phải tư vấn y tế và không phải tư vấn thuế. Kết quả rà soát tự động quy định Bộ Y tế (BYT), Thủ tục hành chính DVCQG (TTHC), mỹ phẩm (`06/2011/TT-BYT`), thực phẩm & thực phẩm bảo vệ sức khỏe (`15/2018/NĐ-CP`), trang thiết bị y tế (`98/2021/NĐ-CP` & `07/2023/NĐ-CP`), dược (`105/2016/QH13` & `44/2024/QH15`) và quảng cáo (`16/2012/QH13`) chỉ mang tính tham khảo. Văn bản hợp nhất (**VBHN**) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc. Luôn đối chiếu văn bản gốc tại [https://luat.app/](https://luat.app/), [https://dichvucong.gov.vn/](https://dichvucong.gov.vn/) và [https://moh.gov.vn/](https://moh.gov.vn/), đồng thời tham vấn luật sư, chuyên gia pháp chế y tế, bác sĩ/dược sĩ hoặc chuyên gia thuế có thẩm quyền trước khi nộp hồ sơ hoặc phát hành nhãn/quảng cáo.
