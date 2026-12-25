# Vietnam Customs, Logistics HS & 21-FTA C/O Batch Checker

> **Language:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency Node.js 20+ ESM CLI & HTTP compliance batch checker (`examples/vn-customs-logistics-co-checker/`) for Vietnam import/export customs declarations (**VNACCS/VCIS CSV** and **Commercial Invoice JSON** feeds) calling **DOS Legal Core** (`https://api.dos.ai/v1/law`).

> **Disclaimer (EN):** Not legal advice, not tax advice, and not licensed customs brokerage advice. For general Vietnamese customs, HS tariff, FTA C/O, and Administrative Procedure (TTHC) compliance reference only — always verify binding tariff rulings, C/O origin criteria, and specialized inspection requirements with Vietnam Customs (`https://www.customs.gov.vn/`), DVCQG (`https://dichvucong.gov.vn/`), and a licensed customs broker, lawyer, or certified tax adviser before filing VNACCS/VCIS declarations.
>
> **Miễn trừ trách nhiệm (VI):** Không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế đại lý thủ tục hải quan có chứng chỉ hành nghề. Thông tin chỉ mang tính tham khảo tuân thủ mã HS, biểu thuế FTA, C/O và Thủ tục hành chính (TTHC) Việt Nam — luôn đối chiếu trực tiếp với Tổng cục Hải quan (`https://www.customs.gov.vn/`), Cổng Dịch vụ công Quốc gia (`https://dichvucong.gov.vn/`) và tham khảo luật sư, chuyên gia thuế hoặc đại lý hải quan trước khi truyền tờ khai VNACCS/VCIS.

## What This Starter Does

| Capability | Canonical DOS Legal Core Endpoint | Enforcement Behavior |
| --- | --- | --- |
| HS Nomenclature Search | `GET /v1/law/hs-codes` | Searches 2/4/6/8-digit Vietnam HS codes by keyword, chapter, level, regime, and point-in-time `as_of` date. |
| 21-Regime Tariff Schedule Lookup | `GET /v1/law/hs-codes/{code}` | Fetches full HS hierarchy, MFN/NORMAL/VAT/SCT + 16 preferential FTA rates (`EVFTA`, `ATIGA`, `CPTPP`, `RCEP`, `ACFTA`, `AKFTA`, `AJCEP`, `VJEPA`, `VKFTA`, `UKVFTA`, `AANZFTA`, `AIFTA`, `VCFTA`, `VN_EAEU`, `AHKFTA`, `VIFTA`), and C/O metadata. |
| Landed Duty, SCT & VAT Delta Math | Local deterministic engine + `POST /v1/law/hs-codes/calculate` | Computes cascading CIF -> Import Duty -> SCT (`CIF + Duty`) -> VAT (`CIF + Duty + SCT`) in VND, annotates **VAT Law `48/2024/QH15`** (effective `2025-07-01`), compares MFN vs claimed FTA savings, and flags suboptimal FTA choices (`WARN`). |
| DVCQG TTHC Drift Inspection | `GET /v1/law/procedures/{codeOrSlug}` | Cross-checks canonical DVCQG procedures (`1.001193` Birth Registration, `1.004602` International Travel Licensing, `2.002043` Enterprise Establishment `#545` Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` drift), strictly allowlisting `https://dichvucong.gov.vn/`. |
| Statutory Citation & VBHN Verification | `POST /v1/law/citations/verify` | Verifies effective dates of referenced tariff decrees or VAT statutes (`48/2024/QH15`, `26/2023/NĐ-CP`, `116/2022/NĐ-CP`, `126/2022/NĐ-CP`), flags expired citations (`HOLD`), and warns on non-operative **VBHN** consolidated texts (`WARN`). |

## Fail-Closed Compliance Gates (`HOLD` > `WARN` > `ALLOW`)

- **`HOLD` (Block VNACCS Transmission):**
  - Missing or non-8-digit HS code, unknown HS code (`404`), or upstream DOS API timeout/5xx/redirect failure.
  - Missing/invalid CIF value or USD CIF missing `fx_rate_vnd`.
  - Unsupported import tariff regime (e.g., passing `VAT`, `SCT`, or `EXPORT` as an import duty regime) or claimed FTA unavailable for that HS line.
  - Missing `co_form`, mismatched C/O form for the claimed FTA (e.g., `Form D` submitted for `EVFTA`), or ineligible `origin_country` (e.g., `CN` claiming `EVFTA`, or `DE` claiming `ATIGA`).
  - Cited legal statute expired as of `declaration_date`.
- **`WARN` (Broker Review Recommended):**
  - Valid C/O form matching claimed FTA but `co_number` omitted.
  - Suboptimal tariff regime (`SUBOPTIMAL_FTA_CHOICE`) where an eligible preferential FTA for `origin_country` reduces total tax further.
  - DVCQG TTHC procedure legal-basis drift (`TTHC_LEGAL_BASIS_DRIFT`, e.g. `2.002043` citing expired `01/2021/NĐ-CP` after `2025-07-01`).
  - Non-operative `VBHN` (Văn bản hợp nhất) editorial reference cited.
- **`ALLOW`:** All HS, C/O, origin, CIF/FX, tariff, and optional TTHC/citation checks passed with zero blocking findings.

## Supported 21 Tariff Regimes & C/O Form Matrix

- **Non-FTA Schedules (5):** `MFN`, `NORMAL`, `EXPORT`, `VAT` (Law `48/2024/QH15` from `2025-07-01`), `SCT`.
- **16 Vietnam Preferential FTAs:**
  - `ATIGA` (`Form D` / e-Form D / AWSC) — ASEAN
  - `ACFTA` (`Form E`) — ASEAN–China
  - `AKFTA` (`Form AK`) — ASEAN–Korea
  - `VKFTA` (`Form VK` / `KV`) — Vietnam–Korea
  - `AJCEP` (`Form AJ`) — ASEAN–Japan
  - `VJEPA` (`Form VJ` / `JV`) — Vietnam–Japan
  - `AANZFTA` (`Form AANZ`) — ASEAN–Australia–New Zealand
  - `AIFTA` (`Form AI`) — ASEAN–India
  - `VCFTA` (`Form VC`) — Vietnam–Chile
  - `VN_EAEU` (`Form EAV`) — Vietnam–Eurasian Economic Union
  - `CPTPP` (`CPTPP C/O` / Self-Cert) — CPTPP Parties
  - `EVFTA` (`EUR.1` / `REX` self-certification) — EU 27 Member States
  - `UKVFTA` (`EUR.1 UK` / UK Origin Declaration) — United Kingdom (`GB`)
  - `RCEP` (`Form RCEP` / RCEP Declaration of Origin) — RCEP Parties
  - `AHKFTA` (`Form AHK`) — ASEAN–Hong Kong
  - `VIFTA` (`Form VI` / VIFTA Declaration) — Vietnam–Israel

## Security Hardening

- **Zero external runtime dependencies** — Node.js >= 20 ESM built-ins only (`node:http`, `node:crypto`, `node:net`, `node:fs`).
- **RFC 4180 CSV parser + CSV formula-injection neutralization** — safely parses quoted fields/newlines and neutralizes leading `=`, `+`, `-`, `@`, `\t`, `\r`, `\n` cells on CSV export.
- **Pre-HTTP `dos_sk_` leak prevention** — rejects raw or percent-encoded `dos_sk_` keys in inbound client URLs, headers, or bodies (`400 CLIENT_API_KEY_FORBIDDEN`) and outbound non-auth fields.
- **Strict body cap (`128 KiB`)** — rejects oversized `Content-Length` and streaming bodies with `413 PAYLOAD_TOO_LARGE` and `Connection: close`.
- **SSRF, redirect & secret-redaction guards** — allowlists only `https://api.dos.ai/v1/law` (and `beta-api.dos.ai`), blocks private/link-local/CGNAT/metadata IPv4 & IPv6 addresses, disables redirects (`redirect: "error"` + 3xx check), caps upstream responses at `2 MiB`, and deeply redacts secrets across logs and error payloads.

## Quickstart

```bash
cd examples/vn-customs-logistics-co-checker

# 1. Run deterministic offline demo against samples/vnaccs-shipment-batch.csv
node src/cli.mjs --offline
node src/cli.mjs --offline --format json
node src/cli.mjs --offline --format markdown
node src/cli.mjs --offline --format csv

# 2. Check a JSON commercial invoice batch (exit code 2 on HOLD with --fail-on-hold)
node src/cli.mjs --offline --input samples/commercial-invoice-batch.json --format markdown

# 3. Start local offline HTTP server (loopback 127.0.0.1:8789)
node src/cli.mjs --serve --offline --host 127.0.0.1 --port 8789

# 4. Run full unit, CSV/JSON, HTTP loopback & security test suite
node --test test/*.test.mjs
```

### Local HTTP Routes

- `GET /healthz`
- `POST /v1/customs/check?format=json|markdown|csv` (accepts `text/csv` or `application/json`)
- `GET /v1/customs/hs-codes?q=...`
- `POST /v1/customs/hs-codes/calculate`
- `GET /v1/customs/hs-codes/:code` & `GET /v1/customs/hs-codes/:code/tariff`
- `GET /v1/customs/procedures/:code?as_of_date=YYYY-MM-DD`
- `POST /v1/customs/citations/verify`

When `CHECKER_WEBHOOK_SECRET` (`>= 32` bytes) is configured, all `/v1/customs/*` routes enforce constant-time HMAC-SHA256 verification (`/healthz` remains open for liveness probes):
- `X-Customs-Timestamp`: Unix epoch timestamp in **seconds** (enforced within a `±300s` replay window).
- `X-Customs-Signature`: `v1=<hex(HMAC_SHA256(secret, "<timestamp>.<UPPER_METHOD>.<path_with_query>.<raw_body>"))>` (for `GET` requests, `<raw_body>` is the empty string `""`).

Copy `.env.example` to `.env`, set your server-side `DOS_API_KEY` (and optional `>= 32`-byte `CHECKER_WEBHOOK_SECRET`), and start with `node --env-file=.env src/cli.mjs --serve` before targeting live `https://api.dos.ai/v1/law`.
