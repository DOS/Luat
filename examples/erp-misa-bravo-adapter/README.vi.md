# Bộ kết nối Webhook ERP MISA AMIS / meInvoice & Bravo 8R3 (Zero-Dependency)

Bộ mã nguồn khởi đầu bằng Node.js 22+ (không cần bất kỳ thư viện npm bên thứ ba nào) giúp kết nối các sự kiện nhà cung cấp và hóa đơn mua vào từ **MISA AMIS Kế toán / meInvoice** và **Bravo 8R3 ERP** tới API REST chuẩn của **DOS Legal Core** (`https://api.dos.ai/v1/law`).

> **Zero-dependency:** Chỉ dùng mô-đun có sẵn của Node.js (`node:crypto`, `node:net`, `fetch`, `node:test`), không cần chạy `npm install` và không tạo `node_modules/`.

## Tính năng chính

| Thành phần | Tệp | Mô tả |
| --- | --- | --- |
| Bộ chuẩn hóa ERP | [`src/adapter.mjs`](./src/adapter.mjs) | Chuyển đổi dữ liệu từ **MISA AMIS / meInvoice** (`TaxCode`, `SellerTaxCode`, `InvNo`, `InvSeries`, `InvDate`, `TotalAmount`, `InvoiceType`) và **Bravo 8R3 ERP** (`MaSoThue`, `SoHoaDon`, `KyHieuHD`, `NgayHoaDon`, `TongTienThanhToan`) sang đúng lược đồ chuẩn `CheckInvoiceVendorRiskRequest` (`POST /v1/law/risk/invoice-check`) hoặc `CheckBusinessRiskRequest` (`POST /v1/law/risk/lookup`). |
| Xác thực HMAC ERP | [`src/adapter.mjs`](./src/adapter.mjs) | Xác thực chữ ký HMAC-SHA256 theo thời gian hằng số (`crypto.timingSafeEqual`) cho `X-MISA-Signature`, `X-Bravo-Signature`, `X-ERP-Signature`; từ chối khóa bí mật bị thiếu, ngắn hơn `16` ký tự hoặc mang giá trị giữ chỗ (placeholder). |
| Cổng hạch toán Fail-Closed | [`src/adapter.mjs`](./src/adapter.mjs) | Trả về `decision: "HOLD"` và `block_posting: true` khi gặp rủi ro `HIGH`/`CRITICAL`, mã số thuế (MST/CCCD) sai định dạng, `gate4_approved !== true`, trạng thái rủi ro khác `no_adverse_record`, hoặc khi API upstream trả về mã lỗi ngoài 2xx. Bảo toàn ngoại lệ thời điểm lịch sử `issued_before_notice` (`ALLOW_WITH_DOSSIER`) kèm danh mục hồ sơ giải trình và ngày thông báo rủi ro phát sinh sau đó (`earliest_subsequent_adverse_notice_date`). |
| Làm giàu Webhook Legal Watch | [`src/adapter.mjs`](./src/adapter.mjs) | Xác thực đầy đủ `X-DOS-Legal-Timestamp` (chống phát lại ±300 giây), khử trùng lặp UUID `X-DOS-Legal-Delivery-Id` (chỉ ghi nhận sau khi xác thực chữ ký hợp lệ), và `X-DOS-Legal-Signature: v1=...`. Tự động làm giàu bản tin pháp luật thuế/kế toán qua `POST /v1/law/compliance/impact` (tách bạch văn bản sửa đổi có hiệu lực pháp lý với Văn bản hợp nhất VBHN chỉ mang tính tham khảo) và `GET /v1/law/case-law` (kiểm tra nguồn chuẩn `https://anle.toaan.gov.vn/` và trạng thái hiệu lực `status` của Án lệ TANDTC). |
| Tra cứu Danh mục Pháp luật (`q` + `degraded`) | [`src/adapter.mjs`](./src/adapter.mjs) | Cung cấp hàm `browseCatalog()` và endpoint HTTP `GET /v1/erp/catalog` (`createErpHttpServer` — chỉ lắng nghe trên loopback hoặc đặt sau gateway ERP nội bộ có xác thực) hỗ trợ tham số tìm kiếm `q` (cắt khoảng trắng, tối đa `160` ký tự; bỏ qua nếu chỉ có khoảng trắng; từ chối bằng HTTP `400` trước khi gọi upstream nếu vượt `160` ký tự) cùng `domain`, `doc_type`, `status`, `year`, `page`, `limit` tới `GET /v1/law/catalog`. Đánh dấu rõ Văn bản hợp nhất (VBHN) chỉ mang tính tham khảo (`is_vbhn`, `is_reference_only`) và truyền đầy đủ `degraded: true`, cảnh báo `degraded_warning` kèm header `Cache-Control: no-store`. |
| Tra cứu Mã HS & Tính thuế XNK / FTA | [`src/adapter.mjs`](./src/adapter.mjs) | Cung cấp `searchHsCodes()`, `getHsCodeDetail()`, `calculateHsTariff()` và các route HTTP `GET /v1/erp/hs-codes`, `GET /v1/erp/hs-codes/{code}`, `POST /v1/erp/hs-codes/calculate` (hỗ trợ cả trường chuẩn OpenAPI lẫn tên trường MISA/Bravo như `MaHS`, `TriGiaCIF`, `LoaiTien`, `TyGiaVND`, `HiepDinhFTA`, `NgayToKhai`). Kiểm tra chặt trước khi gọi HTTP (mã HS 2/4/6/8 chữ số, 21 biểu thuế/FTA chuẩn, trị giá CIF dương `<= 1e15`, bắt buộc `exchange_rate_vnd` khi `USD`) và luôn đính kèm lưu ý miễn trừ song ngữ EN/VI. |
| Tra cứu Thủ tục hành chính (TTHC) & Cảnh báo lệch căn cứ pháp lý | [`src/adapter.mjs`](./src/adapter.mjs) | Cung cấp `searchProcedures()`, `getProcedureDetail()`, `formatProcedureDetailHtml()` và các route HTTP `GET /v1/erp/procedures`, `GET /v1/erp/procedures/{codeOrSlug}`. Kiểm tra chặt `ProcedureCodeOrSlug` (`1..200` ký tự ASCII an toàn, cấm `..`), chỉ chấp nhận URL cổng `https://dichvucong.gov.vn/` (`sanitizeDvcqgSourceUrl`), trích xuất cảnh báo lệch căn cứ pháp lý (`drift_alerts`, `has_drift_alert`), định dạng HTML chống XSS, và đính kèm miễn trừ trách nhiệm song ngữ EN/VI. |
| Chống SSRF & Ẩn bí mật | [`src/adapter.mjs`](./src/adapter.mjs) | Chỉ cho phép HTTPS công khai với `redirect: "error"` (chỉ mở HTTP loopback khi bật tường minh `allowLoopbackHttp: true` cho kiểm thử cục bộ) và tự động che khóa API, Bearer token, chữ ký webhook bằng `redactSecrets()`. |

## Chạy kiểm thử nhanh (100% Offline)

```bash
node --test examples/erp-misa-bravo-adapter/test/erp-adapter.test.mjs
```

### Ví dụ sử dụng

```js
import { createErpLegalAdapter } from "./src/adapter.mjs";

const adapter = createErpLegalAdapter({
  apiKey: process.env.DOS_API_KEY,
  baseUrl: "https://api.dos.ai/v1/law",
});

// 1. Kiểm soát hóa đơn mua vào từ Bravo 8R3 trước khi hạch toán
const bravoResult = await adapter.handleBravoWebhook({
  rawBody,
  headers: req.headers,
  secret: process.env.BRAVO_WEBHOOK_SECRET,
});

if (bravoResult.gate.block_posting) {
  // Tạm giữ chứng từ (HOLD), chặn ghi sổ và chuyển Kế toán trưởng duyệt
}

// 2. Tiếp nhận cảnh báo thay đổi luật thuế/kế toán từ DOS Legal Watch
const watchResult = await adapter.handleLegalWatchWebhook({
  rawBody: legalWatchRawBody,
  headers: legalWatchReq.headers,
  secret: process.env.DOS_LEGAL_WEBHOOK_SECRET,
  entityProfile: { entity_type: "sme", tax_method: "deduction" },
});

// 3. Tra cứu danh mục văn bản pháp luật với bộ lọc q (tối đa 160 ký tự) & chế độ suy giảm
const catalog = await adapter.browseCatalog({
  q: "hóa đơn điện tử",
  domain: "tax",
  year: 2025,
  page: 1,
  limit: 20,
});
if (catalog.ok && catalog.data.degraded) {
  // Hiển thị cảnh báo catalog.data.degraded_warning và giữ header Cache-Control: no-store
}

// 4. Tra cứu mã HS & tính thuế nhập khẩu FTA / TTĐB / GTGT
const hsSearch = await adapter.searchHsCodes({ q: "cà phê rang", chapter: "09", regime: "EVFTA" });
const hsDetail = await adapter.getHsCodeDetail("0901.21.10", { regime: "EVFTA" });
const duty = await adapter.calculateHsTariff({
  MaHS: "0901.21.10",
  TriGiaCIF: 10000,
  LoaiTien: "USD",
  TyGiaVND: 25400,
  HiepDinhFTA: "EVFTA",
});
console.log(duty.data?.landed_cost_vnd, duty.disclaimer.vi);

// 5. Tra cứu Thủ tục hành chính (TTHC) & kiểm tra cảnh báo lệch căn cứ pháp lý
const tthcSearch = await adapter.searchProcedures({ q: "đăng ký doanh nghiệp", level: "province", full_process: true });
const tthcDetail = await adapter.getProcedureDetail("1.001532", { as_of_date: "2026-07-01" });
if (tthcDetail.ok && tthcDetail.data.has_drift_alert) {
  console.log(tthcDetail.data.drift_alerts, tthcDetail.disclaimer.vi);
}
```

## Các Endpoint REST chuẩn được sử dụng

- `POST https://api.dos.ai/v1/law/risk/invoice-check` (`CheckInvoiceVendorRiskRequest`)
- `POST https://api.dos.ai/v1/law/risk/lookup` (`CheckBusinessRiskRequest`)
- `POST https://api.dos.ai/v1/law/compliance/impact` (`AssessRegulatoryImpactRequest`)
- `GET https://api.dos.ai/v1/law/case-law` (`CaseLawSearchOutput`)
- `GET https://api.dos.ai/v1/law/catalog` (`BrowseCatalogOutput` — hỗ trợ `q` tối đa `160` ký tự và cờ `degraded` kèm `Cache-Control: no-store`)
- `GET https://api.dos.ai/v1/law/hs-codes` (`HsCodeSearchResponse`)
- `GET https://api.dos.ai/v1/law/hs-codes/{code}` (`HsCodeDetail`)
- `POST https://api.dos.ai/v1/law/hs-codes/calculate` (`HsTariffCalculateResponse`)
- `GET https://api.dos.ai/v1/law/procedures` (`ProcedureSearchResponse`)
- `GET https://api.dos.ai/v1/law/procedures/{codeOrSlug}` (`ProcedureDetail` — kèm cảnh báo lệch căn cứ pháp lý theo thời điểm và xác thực nguồn `https://dichvucong.gov.vn/`)

> **Lưu ý miễn trừ trách nhiệm:** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Vui lòng đối chiếu phân loại mã HS, quy tắc xuất xứ FTA (C/O), trị giá hải quan và thông tin Thủ tục hành chính (TTHC) trực tiếp trên `https://dichvucong.gov.vn/`, với cơ quan Hải quan Việt Nam hoặc chuyên gia có giấy phép trước khi nộp hồ sơ.

Xem bản tiếng Anh tại [`README.md`](./README.md).
