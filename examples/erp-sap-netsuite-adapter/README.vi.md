# Bộ kết nối Tuân thủ & Webhook HMAC cho SAP Business One và Oracle NetSuite (Zero-Dependency)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Bộ mã nguồn khởi đầu bằng **Node.js 22+ ESM** (không phụ thuộc bất kỳ thư viện npm bên thứ ba nào) dành cho **doanh nghiệp FDI và doanh nghiệp xuất nhập khẩu** sử dụng **SAP Business One** (Service Layer / OData) hoặc **Oracle NetSuite** (SuiteTalk REST / SuiteScript RESTlet), kết nối trực tiếp tới API REST chuẩn của **DOS Legal Core** (`https://api.dos.ai/v1/law`).

> **Zero-dependency:** Chỉ sử dụng các mô-đun có sẵn của Node.js (`node:crypto`, `node:http`, `node:net`, `fetch`, `node:test`). Không cần `npm install` và không tạo `node_modules/`.

## Tính năng chính

| Thành phần | Tệp | Mô tả |
| --- | --- | --- |
| Chuẩn hóa SAP B1 & NetSuite | [`src/normalizers.mjs`](./src/normalizers.mjs) | Chuyển đổi dữ liệu từ **SAP Business One** (`BusinessPartners`, `PurchaseInvoices` — `FederalTaxID`, `LicTradNum`, `DocDate`, `TaxDate`, `LocalCurrency`, tiền nội tệ `DocTotal`, tiền ngoại tệ `DocTotalFc` × `DocRate`, `DocCurrency`, `NumAtCard`, `U_DOS_*`; tuyệt đối không coi `DocTotalSys` là VND) và **Oracle NetSuite** (`vendor`, `vendorBill` — `taxRegNum`, `vatRegNumber`, `tranDate`, `baseCurrency`/`subsidiaryCurrency`, `total`, `currency`, `exchangeRate`, `custbody_vn_*`) sang đúng lược đồ chuẩn `CheckInvoiceVendorRiskRequest` (`POST /v1/law/risk/invoice-check`) hoặc `CheckBusinessRiskRequest` (`POST /v1/law/risk/lookup`) với `additionalProperties: false`. Với chứng từ ngoại tệ, `DocRate`/`exchangeRate` chỉ được hiểu là tỷ giá VND khi `LocalCurrency`/`baseCurrency`/`subsidiaryCurrency` (hoặc cấu hình `erpBaseCurrency`) được khai báo tường minh là `"VND"`; nếu bỏ trống hoặc khác VND thì bắt buộc có `U_DOS_TotalAmountVND` / `custbody_vn_total_vnd` / `exchange_rate_vnd` (fail-closed). |
| Cổng hạch toán Fail-Closed | [`src/normalizers.mjs`](./src/normalizers.mjs) | Đánh giá rủi ro theo nguyên tắc đóng an toàn (fail-closed): trả về `decision: "HOLD"` (`block_posting: true`) khi MST/CCCD sai định dạng, thiếu tỷ giá quy đổi ngoại tệ, rủi ro `HIGH`/`CRITICAL`, `gate4_approved !== true`, nguồn tra cứu thuế suy giảm hoặc gặp lỗi mạng/HTTP ngoài 2xx. Bảo toàn ngoại lệ thời điểm lịch sử `issued_before_notice` (`ALLOW_WITH_DOSSIER`) kèm danh mục hồ sơ giải trình và sinh sẵn trường ghi ngược cho SAP B1 UDF (`U_DOS_*`) và NetSuite (`custbody_dos_*`). |
| Tra cứu Mã HS & Thuế XNK / FTA | [`src/adapter.mjs`](./src/adapter.mjs) | Cung cấp `searchHsCodes()`, `getHsCodeDetail()`, `calculateHsTariff()` (cùng các route HTTP `/v1/erp/hs-codes*`) hỗ trợ cả trường OpenAPI chuẩn, bí danh SAP B1 (`U_DOS_HSCode`, `CIFValue`, `DocCurrency`, `DocRate`, `U_DOS_FTARegime`) và bí danh NetSuite (`custcol_hs_code`, `custcol_cif_value`, `currency`, `exchangeRate`, `custbody_fta_regime`). Kiểm tra chặt trước khi gọi HTTP (mã HS 2/4/6/8 chữ số, 21 biểu thuế/FTA chuẩn, CIF dương `<= 1e15`, bắt buộc `exchange_rate_vnd` khi `USD`). |
| Rà soát lệch căn cứ TTHC DVCQG | [`src/adapter.mjs`](./src/adapter.mjs) | Cung cấp `searchProcedures()`, `getProcedureDetail()`, và hàm xuất HTML chống XSS `formatProcedureDetailHtml()`. Kiểm tra chặt `ProcedureCodeOrSlug` (`1.001193`, `1.004602`, `2.002043`), chỉ cho phép liên kết nguồn `https://dichvucong.gov.vn/` (`sanitizeDvcqgSourceUrl`), trích xuất cảnh báo lệch căn cứ pháp lý (bao gồm Nghị định `01/2021/NĐ-CP` hết hiệu lực được thay thế bởi Nghị định `168/2025/NĐ-CP` từ `2025-07-01`), và gắn cờ yêu cầu rà soát thủ công khi có căn cứ chưa liên kết. |
| Xác thực Webhook `X-DOS-Legal-Signature` | [`src/security.mjs`](./src/security.mjs) & [`src/adapter.mjs`](./src/adapter.mjs) | Xác thực đầy đủ `X-DOS-Legal-Timestamp` (chống phát lại ±300 giây / 5 phút), khử trùng lặp UUID `X-DOS-Legal-Delivery-Id` (chỉ ghi nhận sau khi xác thực mật mã hợp lệ), và chữ ký HMAC-SHA256 thời gian hằng số `X-DOS-Legal-Signature: v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>` (`crypto.timingSafeEqual`). Ánh xạ `business.risk.detected` / `business.status.changed` thành hành động tạm giữ/rà soát nhà cung cấp ERP, làm giàu cảnh báo luật FDI qua `POST /v1/law/compliance/impact` (tách bạch VBHN tham khảo) và `GET /v1/law/case-law` (kiểm tra nguồn `https://anle.toaan.gov.vn/`), và chờ hàm `onLegalWatchAction` hoàn tất trước khi phản hồi 200 (giải phóng delivery ID và trả về 5xx nếu ghi ERP lỗi). |
| Chống SSRF, Chặn Redirect & Ẩn bí mật | [`src/security.mjs`](./src/security.mjs) | Chỉ cho phép danh sách trắng `https://api.dos.ai/v1/law` (và `beta-api.dos.ai`; HTTP loopback chỉ mở khi bật tường minh `allowLoopbackHttp: true` cho kiểm thử cục bộ), chặn IP nội bộ RFC 1918 / link-local / cloud metadata và chặn chuyển hướng (`redirect: "error"` + kiểm tra 3xx), giới hạn kích thước dữ liệu và tự động che khóa API, Bearer token, chữ ký webhook, cookie `B1SESSION` của SAP, và OAuth token của NetSuite qua `redactSecrets()`. |
| CLI chạy thử Offline & Máy chủ Loopback | [`src/cli.mjs`](./src/cli.mjs) | Chạy trọn luồng tuân thủ FDI/xuất nhập khẩu hoàn toàn ngoại tuyến với bộ mẫu chuẩn `#545` (`--offline`) hoặc khởi chạy máy chủ HTTP loopback không phụ thuộc thư viện ngoài (`--serve`). |

## Chạy nhanh

```bash
# 1. Chạy toàn bộ bộ kiểm thử 100% offline (Node.js 22+, không cần npm install)
node --test examples/erp-sap-netsuite-adapter/test/sap-netsuite-adapter.test.mjs

# 2. Chạy thử ngoại tuyến toàn bộ luồng tuân thủ FDI & XNK (không cần API key)
node examples/erp-sap-netsuite-adapter/src/cli.mjs \
  --offline \
  --input examples/erp-sap-netsuite-adapter/compliance-sample.example.json

# 3. Khởi chạy máy chủ HTTP loopback ở chế độ audit-only (khi chạy thực tế, truyền onLegalWatchAction qua createSapNetSuiteHttpServer)
DOS_API_KEY="dos_sk_..." \
DOS_LEGAL_WEBHOOK_SECRET="<khóa bí mật >= 32 ký tự>" \
SAP_B1_WEBHOOK_SECRET="<khóa bí mật >= 32 ký tự>" \
NETSUITE_WEBHOOK_SECRET="<khóa bí mật >= 32 ký tự>" \
node examples/erp-sap-netsuite-adapter/src/cli.mjs --serve --audit-only --host 127.0.0.1 --port 8787
```

## Ví dụ tích hợp bằng mã nguồn

```js
import { createSapNetSuiteAdapter } from "./src/adapter.mjs";

const adapter = createSapNetSuiteAdapter({
  apiKey: process.env.DOS_API_KEY,
  baseUrl: "https://api.dos.ai/v1/law",
  sapWebhookSecret: process.env.SAP_B1_WEBHOOK_SECRET,
  netsuiteWebhookSecret: process.env.NETSUITE_WEBHOOK_SECRET,
  dosLegalWebhookSecret: process.env.DOS_LEGAL_WEBHOOK_SECRET,
  onLegalWatchAction: async (payload) => {
    // Ghi payload.erp_action.sap_b1_udf / netsuite_fields về ERP trước khi trả về HTTP 200
  },
});

// 1. Kiểm soát hóa đơn mua vào SAP Business One trước khi ghi sổ (fail-closed)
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
  // Ghi sapCheck.gate.erp_writeback.sap_b1_udf về SAP B1 và chặn hạch toán
}

// 2. Tính thuế nhập khẩu HS/FTA & giá vốn nhập kho từ phiếu nhập Oracle NetSuite
const landedCost = await adapter.calculateHsTariff({
  custcol_hs_code: "0901.21.10",
  custcol_cif_value: 25000,
  baseCurrency: "VND",
  currency: "USD",
  exchangeRate: 25400,
  custbody_fta_regime: "EVFTA",
  tranDate: "2026-07-01",
});

// 3. Rà soát cảnh báo lệch căn cứ pháp lý TTHC DVCQG (vd: 1.001193, 1.004602, 2.002043)
const tthc = await adapter.getProcedureDetail("2.002043", { as_of_date: "2026-07-01" });
if (tthc.ok && tthc.data.has_drift_alert) {
  console.log(tthc.data.drift_alerts);
}

// 4. Xác thực và xử lý webhook DOS Legal Watch (X-DOS-Legal-Signature)
const watchRes = await adapter.handleLegalWatchWebhook({
  rawBody,
  headers: req.headers,
});
```

## Các Endpoint REST chuẩn được sử dụng

- `POST https://api.dos.ai/v1/law/risk/invoice-check` (`CheckInvoiceVendorRiskRequest`)
- `POST https://api.dos.ai/v1/law/risk/lookup` (`CheckBusinessRiskRequest`)
- `POST https://api.dos.ai/v1/law/compliance/impact` (`AssessRegulatoryImpactRequest`)
- `GET https://api.dos.ai/v1/law/case-law` (`CaseLawSearchOutput` — xác thực nguồn `https://anle.toaan.gov.vn/`)
- `GET https://api.dos.ai/v1/law/catalog` (`BrowseCatalogOutput` — `q` tối đa `160` ký tự, gắn nhãn VBHN, `degraded` + `Cache-Control: no-store`)
- `GET https://api.dos.ai/v1/law/hs-codes` (`HsCodeSearchResponse`)
- `GET https://api.dos.ai/v1/law/hs-codes/{code}` (`HsCodeDetail`)
- `POST https://api.dos.ai/v1/law/hs-codes/calculate` (`HsTariffCalculateResponse`)
- `GET https://api.dos.ai/v1/law/procedures` (`ProcedureSearchResponse`)
- `GET https://api.dos.ai/v1/law/procedures/{codeOrSlug}` (`ProcedureDetail` — xác thực nguồn `https://dichvucong.gov.vn/` & cảnh báo lệch căn cứ)

> **Lưu ý miễn trừ trách nhiệm:** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Vui lòng đối chiếu tình trạng mã số thuế nhà cung cấp, phân loại mã HS, quy tắc xuất xứ FTA (C/O), trị giá hải quan và Thủ tục hành chính (TTHC) trực tiếp trên `https://dichvucong.gov.vn/`, với Cơ quan Hải quan / Thuế Việt Nam hoặc chuyên gia có giấy phép trước khi hạch toán hoặc nộp hồ sơ.

Xem bản tiếng Anh tại [`README.md`](./README.md).
