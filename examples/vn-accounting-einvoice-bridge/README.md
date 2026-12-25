# Vietnam Accounting & E-Invoice Compliance Bridge (MISA AMIS, Fast Accounting & Base.vn)

> **Language:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency Node.js 20+ ESM HTTP/webhook and batch pre-posting compliance bridge connecting Vietnamese SME accounting and approval systems (**MISA AMIS Accounting / meInvoice**, **Fast Accounting**, and **Base.vn Workflow / Request**) to **DOS Legal Core** (`https://api.dos.ai/v1/law`).

> **Disclaimer (EN):** Not legal or tax advice. For general Vietnamese legal and e-invoice compliance reference only — always verify supplier MST status, e-invoice XML on `https://hoadondientu.gdt.gov.vn/`, and Administrative Procedures (TTHC) on `https://dichvucong.gov.vn/`, and consult a licensed lawyer or certified tax adviser before posting or filing.
>
> **Miễn trừ trách nhiệm (VI):** Không phải tư vấn pháp lý hoặc thuế. Thông tin chỉ mang tính tham khảo tuân thủ hóa đơn điện tử và pháp luật Việt Nam — luôn đối chiếu trực tiếp tình trạng MST nhà cung cấp, file XML hóa đơn trên `https://hoadondientu.gdt.gov.vn/` và Thủ tục hành chính (TTHC) trên `https://dichvucong.gov.vn/`, đồng thời tham khảo luật sư hoặc chuyên gia thuế trước khi hạch toán hoặc kê khai.

## What This Starter Does

| Capability | Canonical DOS Legal Core Endpoint | Enforcement Behavior |
| --- | --- | --- |
| Pre-posting E-Invoice & Vendor Temporal Risk | `POST /v1/law/risk/invoice-check` | Fail-closed `HOLD` / `WARN` / `ALLOW` gate; blocks posting on adverse notice windows, unknown/unverified/degraded MST profiles, upstream 5xx/timeouts, or unapproved Gate 4 rules. |
| Supplier MST Risk Lookup | `POST /v1/law/risk/lookup` | POST-only JSON MST/CCCD lookup (never places MST in URLs or query strings); sanitizes deep links to official `.gov.vn` portals. |
| Citation & VBHN Verification | `POST /v1/law/citations/verify` | Flags non-operative **VBHN (Văn bản hợp nhất)** consolidated references and detects superseded e-invoice or enterprise registration decrees as of `invoice_date`. |
| DVCQG TTHC Procedures & `#545` Drift Alerts | `GET /v1/law/procedures`, `GET /v1/law/procedures/{codeOrSlug}` | Cross-checks canonical DVCQG procedures (`1.001193`, `1.004602`, `2.002043`), strictly allowlists `https://dichvucong.gov.vn/` URLs, and surfaces `#545` Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` drift alerts. |
| DOS Legal Watch Webhooks | Inbound `POST /v1/bridge/webhooks/dos-legal` | Constant-time HMAC-SHA256 verification (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature: v1=...`), ±300s replay window, bounded `DeliveryReplayCache` with `in_flight` eviction on error, and fail-closed missing handler protection. |

## Statutory Rules & Timeline Enforced

1. **Unconditional Law `48/2024/QH15` `5,000,000 VND` Cashless Gate (effective `2025-07-01`):**
   - For any invoice dated on or after `2025-07-01` whose `total_amount_vnd` or `same_day_total_vnd` is `>= 5,000,000 VND` (under **Law `48/2024/QH15`** and **Decree `181/2025/NĐ-CP`**), any cash (`Tiền mặt` / `TM`) or unverified (`TM/CK` / `unknown`) payment method triggers **`HOLD`** regardless of supplier MST status or any stale upstream threshold.
   - For `2022-07-01` through `2025-06-30`, the prior statutory `20,000,000 VND` cashless threshold applies.
   - Invoices prior to `2022-07-01` trigger `OUT_OF_MODERN_EINVOICE_WINDOW` (`HOLD` for manual legacy verification).
2. **Vietnam E-Invoice Decree Timeline:**
   - `2022-07-01` .. `2025-05-31`: **Decree `123/2020/NĐ-CP`** (amended by `41/2022/NĐ-CP`)
   - `2025-06-01` .. `2026-06-30`: **Decree `123/2020/NĐ-CP`** as amended by **Decree `70/2025/NĐ-CP`** (effective `2025-06-01`)
   - `2026-07-01` onward: **Decree `254/2026/NĐ-CP`** (effective `2026-07-01`, replacing both `123/2020/NĐ-CP` and `70/2025/NĐ-CP`)
3. **Enterprise Registration `#545` Drift & Canonical DVCQG TTHC Codes:**
   - **Decree `168/2025/NĐ-CP`** replaced **Decree `01/2021/NĐ-CP`** effective `2025-07-01`.
   - Canonical procedures verified: `1.001193`, `1.004602`, and `2.002043` (which flags legal-basis drift when a DVCQG record still cites expired `01/2021/NĐ-CP`).
4. **VBHN Non-Operative Warning:**
   - Any cited consolidated text (`VBHN`, e.g. `08/VBHN-BTC`) is annotated as editorial reference only; cite the underlying operative statute and amending decrees on `https://luat.app/` or official `.gov.vn` portals.

## Supported Platform Adapters

| Platform | Local Bridge Webhook Route | Required Auth Headers (`v1=<hmac("<ts>.<rawBody>")>`) | Response Contract |
| --- | --- | --- | --- |
| **MISA AMIS Accounting / meInvoice** | `POST /v1/bridge/misa-amis/webhook` | `X-MISA-Signature`, `X-MISA-Timestamp` (opt. `X-MISA-Delivery-Id`) | `voucher_status` (`APPROVED_FOR_POSTING` / `POST_WITH_WARNING` / `BLOCKED_PRE_POSTING`), `allow_posting`, `block_posting`, `cashless_gate`, `einvoice_regime`, `dossier_checklist`. |
| **Fast Accounting** | `POST /v1/bridge/fast-accounting/webhook` | `X-Fast-Signature`, `X-Fast-Timestamp` (opt. `X-Fast-Delivery-Id`) | Single voucher, supplier MST lookup, or bounded batch (`<= 50` items) with strictest rollup `decision`, `gl_posting_flag`, and per-voucher results. |
| **Base.vn Workflow / Request** | `POST /v1/bridge/base-vn/webhook` | `X-Base-Signature`, `X-Base-Timestamp` (opt. `X-Base-Delivery-Id`) | Structured approval card with `decision` (`ALLOW` / `WARN` / `HOLD`), `badge`, `card_title_vi/en`, `reason_bullets_vi/en`, and `action_checklist_vi`. |

Additional internal-network helper routes (keep behind internal gateway; publish only signed webhook routes externally):
- `GET /healthz`
- `POST /v1/bridge/citations/verify`
- `GET /v1/bridge/procedures` & `GET /v1/bridge/procedures/:codeOrSlug` (also aliased at `/v1/bridge/tthc` & `/v1/bridge/tthc/:codeOrSlug`)
- `POST /v1/bridge/webhooks/dos-legal`

## Security Hardening

- **Zero external runtime npm dependencies** — pure Node.js >= 20 ESM built-ins (`node:http`, `node:crypto`, `node:net`, `node:fs`).
- **Pre-HTTP `dos_sk_` leak prevention** — blocks raw or percent-encoded `dos_sk_` tokens in inbound client URLs, headers, or bodies (`400 CLIENT_API_KEY_FORBIDDEN`) and outbound non-auth fields.
- **Constant-time HMAC-SHA256 verification** (`crypto.timingSafeEqual`) with duplicate-header rejection, ±300s timestamp replay guard, and bounded `DeliveryReplayCache` (`in_flight` state evicted on handler errors so retries succeed; returns `503` if saturated with `in_flight` items).
- **Strict body limits** — rejects oversized `Content-Length` headers and chunked streams exceeding `64 KiB` with `413 PAYLOAD_TOO_LARGE` and `Connection: close`.
- **SSRF & redirect protection** — allowlists only `https://api.dos.ai/v1/law` (and `beta-api.dos.ai`), blocks private/link-local/CGNAT/metadata IPv4 & IPv6 addresses, disables HTTP redirects (`redirect: "error"` + explicit 3xx rejection), caps upstream responses at `2 MiB`, and deeply redacts secrets across logs and error payloads.

## Quickstart

```bash
cd examples/vn-accounting-einvoice-bridge

# 1. Run deterministic offline demo across MISA AMIS, Fast Accounting & Base.vn fixtures
node src/cli.mjs --offline
node src/cli.mjs --offline --json

# 2. Evaluate a single platform fixture
node src/cli.mjs --offline --platform misa_amis --input samples/misa-amis-voucher.json

# 3. Start local offline HTTP bridge server (loopback only)
node src/cli.mjs --serve --offline --audit-only --host 127.0.0.1 --port 8788

# 4. Run full unit, HTTP loopback & security test suite
node --test test/*.test.mjs
```

Configure `.env` from `.env.example` with strong random `>= 32`-byte webhook secrets and your server-side `DOS_API_KEY`, then launch with `node --env-file=.env src/cli.mjs --serve` (or `npm run start:env`) before running against live `https://api.dos.ai/v1/law`.
