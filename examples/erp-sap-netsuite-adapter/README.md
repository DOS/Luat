# SAP Business One & Oracle NetSuite ERP Compliance & HMAC Webhook Adapter Starter

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency **Node.js 22+ ESM** compliance and webhook adapter starter built for **FDI and import/export enterprises** running **SAP Business One** (Service Layer / OData) or **Oracle NetSuite** (SuiteTalk REST / SuiteScript RESTlet) connected to the **DOS Legal Core** canonical REST API (`https://api.dos.ai/v1/law`).

> **Zero third-party runtime dependencies:** Uses only Node.js built-ins (`node:crypto`, `node:http`, `node:net`, global `fetch`, `node:test`). No `npm install` or `node_modules/` required.

## Capabilities

| Component | File | What it does |
| --- | --- | --- |
| SAP B1 & NetSuite Normalizers | [`src/normalizers.mjs`](./src/normalizers.mjs) | Maps **SAP Business One** (`BusinessPartners`, `PurchaseInvoices` — `FederalTaxID`, `LicTradNum`, `DocDate`, `TaxDate`, `LocalCurrency`, local-currency `DocTotal`, foreign-currency `DocTotalFc` × `DocRate`, `DocCurrency`, `NumAtCard`, `U_DOS_*`; never treats `DocTotalSys` as VND) and **Oracle NetSuite** (`vendor`, `vendorBill` — `taxRegNum`, `vatRegNumber`, `tranDate`, `baseCurrency`/`subsidiaryCurrency`, `total`, `currency`, `exchangeRate`, `custbody_vn_*`) to exact canonical `CheckInvoiceVendorRiskRequest` (`POST /v1/law/risk/invoice-check`) or `CheckBusinessRiskRequest` (`POST /v1/law/risk/lookup`) with `additionalProperties: false`. For non-VND documents, `DocRate`/`exchangeRate` are treated as VND rates only when `LocalCurrency`/`baseCurrency`/`subsidiaryCurrency` (or adapter `erpBaseCurrency`) is explicitly `"VND"`; otherwise explicit `U_DOS_TotalAmountVND` / `custbody_vn_total_vnd` / `exchange_rate_vnd` is required (fail-closed). |
| Fail-Closed AP Accounting Gate | [`src/normalizers.mjs`](./src/normalizers.mjs) | Evaluates every vendor/invoice check fail-closed: returns `decision: "HOLD"` (`block_posting: true`) on invalid MST/CCCD, missing FX rate for foreign currency, `HIGH`/`CRITICAL` risk, `gate4_approved !== true`, degraded taxpayer provider, or any upstream/network error. Preserves historical `issued_before_notice` (`ALLOW_WITH_DOSSIER`) with the statutory explanatory dossier checklist and emits ready-to-write SAP B1 UDF (`U_DOS_*`) and NetSuite (`custbody_dos_*`) fields. |
| HS Code & FTA Landed Cost | [`src/adapter.mjs`](./src/adapter.mjs) | Exposes `searchHsCodes()`, `getHsCodeDetail()`, and `calculateHsTariff()` (plus HTTP routes `/v1/erp/hs-codes*`) supporting canonical fields, SAP B1 aliases (`U_DOS_HSCode`, `CIFValue`, `DocCurrency`, `DocRate`, `U_DOS_FTARegime`), and NetSuite aliases (`custcol_hs_code`, `custcol_cif_value`, `currency`, `exchangeRate`, `custbody_fta_regime`). Validates 2/4/6/8-digit HS codes, 21 canonical tariff/FTA regimes, positive CIF `<= 1e15`, and required `exchange_rate_vnd` for `USD` before any HTTP call. |
| DVCQG TTHC Sub-License Drift | [`src/adapter.mjs`](./src/adapter.mjs) | Exposes `searchProcedures()`, `getProcedureDetail()`, and XSS-safe `formatProcedureDetailHtml()`. Strictly validates `ProcedureCodeOrSlug` (`1.001193`, `1.004602`, `2.002043`), allowlists `https://dichvucong.gov.vn/` source URLs (`sanitizeDvcqgSourceUrl`), surfaces legal-basis drift alerts (including expired Decree `01/2021/NĐ-CP` replaced by Decree `168/2025/NĐ-CP` effective `2025-07-01`), and flags unlinked legal bases for human review. |
| `X-DOS-Legal-Signature` Webhook Guard | [`src/security.mjs`](./src/security.mjs) & [`src/adapter.mjs`](./src/adapter.mjs) | Verifies `X-DOS-Legal-Timestamp` (±300s / 5-minute replay guard), UUID `X-DOS-Legal-Delivery-Id` deduplication (recorded strictly after cryptographic verification), and constant-time HMAC-SHA256 `X-DOS-Legal-Signature: v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>` (`crypto.timingSafeEqual`). Maps `business.risk.detected` / `business.status.changed` to ERP vendor hold/review actions, enriches FDI legal-change events via `POST /v1/law/compliance/impact` (VBHN separated) and `GET /v1/law/case-law` (`https://anle.toaan.gov.vn/` verified), and awaits `onLegalWatchAction` before acknowledging (releasing the delivery ID and returning 5xx if ERP dispatch fails). |
| SSRF, Redirect & Secret Guards | [`src/security.mjs`](./src/security.mjs) | Strictly allowlists `https://api.dos.ai/v1/law` (and `beta-api.dos.ai`; loopback HTTP allowed only with explicit `allowLoopbackHttp: true` for offline tests), blocks RFC 1918 / link-local / cloud metadata IPs and HTTP redirects (`redirect: "error"` + 3xx check), enforces bounded body sizes, and redacts API keys, Bearer tokens, webhook signatures, SAP `B1SESSION` cookies, and NetSuite OAuth tokens via `redactSecrets()`. |
| Offline Dry-Run CLI & Loopback Server | [`src/cli.mjs`](./src/cli.mjs) | Run the full FDI/import-export compliance pipeline offline with `#545`-aligned fixtures (`--offline`) or start a loopback-bound zero-dependency HTTP adapter server (`--serve`). |

## Quick Start

```bash
# 1. Run the 100% offline test suite (Node.js 22+, zero npm install needed)
node --test examples/erp-sap-netsuite-adapter/test/sap-netsuite-adapter.test.mjs

# 2. Preview the complete FDI & import/export compliance pipeline offline (zero API keys needed)
node examples/erp-sap-netsuite-adapter/src/cli.mjs \
  --offline \
  --input examples/erp-sap-netsuite-adapter/compliance-sample.example.json

# 3. Start the loopback-bound HTTP adapter in audit-only mode (for production ERP write-back, wire createSapNetSuiteHttpServer with onLegalWatchAction)
DOS_API_KEY="dos_sk_..." \
DOS_LEGAL_WEBHOOK_SECRET="<32+ char secret>" \
SAP_B1_WEBHOOK_SECRET="<32+ char secret>" \
NETSUITE_WEBHOOK_SECRET="<32+ char secret>" \
node examples/erp-sap-netsuite-adapter/src/cli.mjs --serve --audit-only --host 127.0.0.1 --port 8787
```

## Programmatic Usage

```js
import { createSapNetSuiteAdapter } from "./src/adapter.mjs";

const adapter = createSapNetSuiteAdapter({
  apiKey: process.env.DOS_API_KEY,
  baseUrl: "https://api.dos.ai/v1/law",
  sapWebhookSecret: process.env.SAP_B1_WEBHOOK_SECRET,
  netsuiteWebhookSecret: process.env.NETSUITE_WEBHOOK_SECRET,
  dosLegalWebhookSecret: process.env.DOS_LEGAL_WEBHOOK_SECRET,
  onLegalWatchAction: async (payload) => {
    // Write payload.erp_action.sap_b1_udf / netsuite_fields to your ERP before 200 ACK
  },
});

// 1. Verify a SAP Business One AP Invoice before posting (fail-closed gate)
const sapCheck = await adapter.screenSapBusinessOneRecord({
  ObjectType: "PurchaseInvoices",
  DocNum: 20260701,
  FederalTaxID: "0100109106",
  DocDate: "2026-07-01",
  LocalCurrency: "VND",
  DocCurrency: "USD",
  DocTotalFc: 15000,
  DocRate: 25400,
  U_DOS_InvoiceType: "vat_einvoice",
});
if (sapCheck.gate.block_posting) {
  // Write sapCheck.gate.erp_writeback.sap_b1_udf back to SAP B1 and block posting
}

// 2. Calculate HS/FTA landed cost from an Oracle NetSuite Item Receipt
const landedCost = await adapter.calculateHsTariff({
  custcol_hs_code: "0901.21.10",
  custcol_cif_value: 25000,
  baseCurrency: "VND",
  currency: "USD",
  exchangeRate: 25400,
  custbody_fta_regime: "EVFTA",
  tranDate: "2026-07-01",
});

// 3. Audit DVCQG TTHC sub-license legal-basis drift (e.g. 1.001193, 1.004602, 2.002043)
const tthc = await adapter.getProcedureDetail("2.002043", { as_of_date: "2026-07-01" });
if (tthc.ok && tthc.data.has_drift_alert) {
  console.log(tthc.data.drift_alerts);
}

// 4. Verify & process incoming DOS Legal Watch webhook (X-DOS-Legal-Signature)
const watchRes = await adapter.handleLegalWatchWebhook({
  rawBody,
  headers: req.headers,
});
```

## Canonical REST Endpoints Referenced

- `POST https://api.dos.ai/v1/law/risk/invoice-check` (`CheckInvoiceVendorRiskRequest`)
- `POST https://api.dos.ai/v1/law/risk/lookup` (`CheckBusinessRiskRequest`)
- `POST https://api.dos.ai/v1/law/compliance/impact` (`AssessRegulatoryImpactRequest`)
- `GET https://api.dos.ai/v1/law/case-law` (`CaseLawSearchOutput` — `https://anle.toaan.gov.vn/` verified)
- `GET https://api.dos.ai/v1/law/catalog` (`BrowseCatalogOutput` — `q` max `160` chars, VBHN tagging, `degraded` + `Cache-Control: no-store`)
- `GET https://api.dos.ai/v1/law/hs-codes` (`HsCodeSearchResponse`)
- `GET https://api.dos.ai/v1/law/hs-codes/{code}` (`HsCodeDetail`)
- `POST https://api.dos.ai/v1/law/hs-codes/calculate` (`HsTariffCalculateResponse`)
- `GET https://api.dos.ai/v1/law/procedures` (`ProcedureSearchResponse`)
- `GET https://api.dos.ai/v1/law/procedures/{codeOrSlug}` (`ProcedureDetail` — `https://dichvucong.gov.vn/` verified & drift alerts)

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. Verify vendor tax status, HS classification, FTA Rules of Origin (C/O), customs valuation, and Administrative Procedures (TTHC) directly on `https://dichvucong.gov.vn/`, with Vietnam Customs / GDT, or with a licensed professional before posting or filing.

See [Vietnamese documentation (`README.vi.md`)](./README.vi.md) for the Vietnamese guide.
