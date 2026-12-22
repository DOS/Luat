# MISA AMIS / meInvoice & Bravo 8R3 ERP Webhook Adapter Starter

Zero-dependency Node.js 22+ webhook and batch adapter starter bridging **MISA AMIS Accounting / meInvoice** and **Bravo 8R3 ERP** vendor & purchase-invoice events to the **DOS Legal Core** canonical REST API (`https://api.dos.ai/v1/law`).

> **Zero third-party runtime dependencies:** Uses only Node.js built-ins (`node:crypto`, `node:net`, global `fetch`, `node:test`). No `node_modules/` required.

## Capabilities

| Component | File | What it does |
| --- | --- | --- |
| ERP Payload Normalizers | [`src/adapter.mjs`](./src/adapter.mjs) | Maps **MISA AMIS / meInvoice** (`TaxCode`, `SellerTaxCode`, `InvNo`, `InvSeries`, `InvDate`, `TotalAmount`, `InvoiceType`) and **Bravo 8R3 ERP** (`MaSoThue`, `SoHoaDon`, `KyHieuHD`, `NgayHoaDon`, `TongTienThanhToan`) to exact canonical `CheckInvoiceVendorRiskRequest` (`POST /v1/law/risk/invoice-check`) or `CheckBusinessRiskRequest` (`POST /v1/law/risk/lookup`) payloads (`additionalProperties: false`). |
| Inbound ERP HMAC Guard | [`src/adapter.mjs`](./src/adapter.mjs) | Constant-time HMAC-SHA256 verification (`crypto.timingSafeEqual`) for `X-MISA-Signature`, `X-Bravo-Signature`, and `X-ERP-Signature`, rejecting missing, short (`< 16` chars), or placeholder secrets. |
| Fail-Closed Accounting Gate | [`src/adapter.mjs`](./src/adapter.mjs) | Returns `decision: "HOLD"` and `block_posting: true` on `HIGH`/`CRITICAL` risk, invalid MST/CCCD tax code, `gate4_approved !== true`, non-`no_adverse_record` status, or any upstream non-2xx/network error. Preserves point-in-time `issued_before_notice` (`ALLOW_WITH_DOSSIER`) with the statutory explanatory dossier checklist and `earliest_subsequent_adverse_notice_date`. |
| DOS Legal Watch Enrichment | [`src/adapter.mjs`](./src/adapter.mjs) | Verifies `X-DOS-Legal-Timestamp` (±300s replay protection), UUID `X-DOS-Legal-Delivery-Id` deduplication (recorded only after cryptographic verification), and `X-DOS-Legal-Signature: v1=...`. Automatically enriches tax/accounting law updates via `POST /v1/law/compliance/impact` (separating operative amending acts from reference-only VBHN texts) and `GET /v1/law/case-law` (strictly validating `https://anle.toaan.gov.vn/` and precedent `status`). |
| Legal Catalog Search (`q` + `degraded`) | [`src/adapter.mjs`](./src/adapter.mjs) | Exposes `browseCatalog()` and HTTP endpoint `GET /v1/erp/catalog` (`createErpHttpServer` — bind to loopback or deploy behind an authenticated internal ERP gateway) forwarding `q` (trimmed, `1..160` chars; whitespace-only omitted; `> 160` chars rejected with HTTP `400` before any upstream call), `domain`, `doc_type`, `status`, `year`, `page`, and `limit` to `GET /v1/law/catalog`. Marks VBHN consolidated texts as non-operative references (`is_vbhn`, `is_reference_only`) and propagates `degraded: true` with `degraded_warning` plus `Cache-Control: no-store`. |
| HS Code & FTA Customs Duty Lookup | [`src/adapter.mjs`](./src/adapter.mjs) | Exposes `searchHsCodes()`, `getHsCodeDetail()`, `calculateHsTariff()`, and HTTP routes `GET /v1/erp/hs-codes`, `GET /v1/erp/hs-codes/{code}`, and `POST /v1/erp/hs-codes/calculate` (supporting canonical OpenAPI fields plus MISA/Bravo aliases `MaHS`, `TriGiaCIF`, `LoaiTien`, `TyGiaVND`, `HiepDinhFTA`, `NgayToKhai`). Enforces pre-HTTP validation on 2/4/6/8-digit HS codes, 21 canonical tariff/FTA regimes, positive CIF (`<= 1e15`), and required `exchange_rate_vnd` for `USD`, and attaches bilingual EN/VI non-legal/non-tax/non-professional-advice disclaimers to every response. |
| SSRF Guard & Secret Redaction | [`src/adapter.mjs`](./src/adapter.mjs) | Enforces HTTPS-only public targets with `redirect: "error"` (loopback HTTP allowed only via explicit `allowLoopbackHttp: true` for local mock testing) and redacts API keys, Bearer tokens, and webhook signatures via `redactSecrets()`. |

## Quick Start

```bash
# Run the 100% offline test suite (Node.js 22+, zero npm install needed)
node --test examples/erp-misa-bravo-adapter/test/erp-adapter.test.mjs
```

### Usage Example

```js
import { createErpLegalAdapter } from "./src/adapter.mjs";

const adapter = createErpLegalAdapter({
  apiKey: process.env.DOS_API_KEY,
  baseUrl: "https://api.dos.ai/v1/law",
});

// 1. Inbound MISA meInvoice webhook -> fail-closed accounting gate
const misaResult = await adapter.handleMisaWebhook({
  rawBody,
  headers: req.headers,
  secret: process.env.MISA_WEBHOOK_SECRET,
});

if (misaResult.gate.block_posting) {
  // Block AP voucher posting in MISA / Bravo and route to Chief Accountant review
}

// 2. Inbound DOS Legal Watch webhook -> VBHN-separated impact + TANDTC case law
const watchResult = await adapter.handleLegalWatchWebhook({
  rawBody: legalWatchRawBody,
  headers: legalWatchReq.headers,
  secret: process.env.DOS_LEGAL_WEBHOOK_SECRET,
  entityProfile: { entity_type: "sme", tax_method: "deduction" },
});

// 3. Browse Vietnamese legal catalog with q search filter (1..160 chars) & degraded handling
const catalog = await adapter.browseCatalog({
  q: "hóa đơn điện tử",
  domain: "tax",
  year: 2025,
  page: 1,
  limit: 20,
});
if (catalog.ok && catalog.data.degraded) {
  // Surface catalog.data.degraded_warning and preserve Cache-Control: no-store
}

// 4. Search Vietnam HS codes & calculate FTA import duty / VAT / landed cost
const hsSearch = await adapter.searchHsCodes({ q: "cà phê rang", chapter: "09", regime: "EVFTA" });
const hsDetail = await adapter.getHsCodeDetail("0901.21.10", { regime: "EVFTA" });
const duty = await adapter.calculateHsTariff({
  hs_code: "0901.21.10",
  cif_value: 10000,
  currency: "USD",
  exchange_rate_vnd: 25400,
  regime: "EVFTA",
});
console.log(duty.data?.landed_cost_vnd, duty.disclaimer.en);
```

## Canonical REST Endpoints Referenced

- `POST https://api.dos.ai/v1/law/risk/invoice-check` (`CheckInvoiceVendorRiskRequest`)
- `POST https://api.dos.ai/v1/law/risk/lookup` (`CheckBusinessRiskRequest`)
- `POST https://api.dos.ai/v1/law/compliance/impact` (`AssessRegulatoryImpactRequest`)
- `GET https://api.dos.ai/v1/law/case-law` (`CaseLawSearchOutput`)
- `GET https://api.dos.ai/v1/law/catalog` (`BrowseCatalogOutput` — supports `q` max `160` chars and `degraded` + `Cache-Control: no-store`)
- `GET https://api.dos.ai/v1/law/hs-codes` (`HsCodeSearchResponse`)
- `GET https://api.dos.ai/v1/law/hs-codes/{code}` (`HsCodeDetail`)
- `POST https://api.dos.ai/v1/law/hs-codes/calculate` (`HsTariffCalculateResponse`)

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. Verify HS classification, FTA Rules of Origin (C/O), and customs valuation with Vietnam Customs or a licensed customs broker before filing.

See [Vietnamese documentation (`README.vi.md`)](./README.vi.md) for the Vietnamese guide.
