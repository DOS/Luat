# DOS Legal Quick Lookup — Starter Extension cho Raycast Desktop

> [English (README.md)](./README.md)

Tiện ích tra cứu nhanh trên macOS & Windows dành cho Raycast, hỗ trợ tra cứu văn bản pháp luật Việt Nam theo mốc thời gian, Án lệ Tòa án nhân dân tối cao (*Án lệ TANDTC*), kiểm chứng trích dẫn chống ảo giác và kiểm tra rủi ro mã số thuế (MST/CCCD) nhà cung cấp & hóa đơn điện tử qua DOS Legal REST v1 API (`https://api.dos.ai/v1/law`).

## 6 Lệnh Tích Hợp Sẵn

| Lệnh Raycast | Endpoint REST v1 chuẩn | Chức năng |
| --- | --- | --- |
| `search-laws` | `POST /v1/law/search` | Tra cứu pháp luật Việt Nam đa thời điểm trả về `EvidencePack`; tự động từ chối (fail-closed) khi `insufficient_evidence` |
| `search-precedents` | `GET /v1/law/case-law`, `GET /v1/law/case-law/{slug}` | Tìm kiếm & đọc toàn văn Án lệ TANDTC kèm kiểm tra liên kết chính thức `https://anle.toaan.gov.vn/` |
| `check-vendor-risk` | `POST /v1/law/risk/lookup`, `POST /v1/law/risk/invoice-check` | Kiểm tra rủi ro MST (`10`, `10-3`) hoặc CCCD `12` số và kiểm tra hóa đơn điện tử theo mốc ngày; trả về `decision: "HOLD"` khi rủi ro `HIGH`/`CRITICAL` hoặc lỗi mạng/HTTP |
| `verify-citation` | `POST /v1/law/citations/verify` | Kiểm chứng trích dẫn pháp lý chống ảo giác đối chiếu văn bản gốc và trạng thái hiệu lực |
| `lookup-hs-tariff` | `GET /v1/law/hs-codes`, `GET /v1/law/hs-codes/{code}`, `POST /v1/law/hs-codes/calculate` | Nhận diện mã HS 8 số Việt Nam, tra cứu biểu thuế MFN/FTA/VAT/SCT và ước tính thuế nhập khẩu kèm tuyên bố miễn trừ trách nhiệm song ngữ |
| `lookup-procedure` | `GET /v1/law/procedures`, `GET /v1/law/procedures/{codeOrSlug}` | Nhận diện mã thủ tục DVCQG (VD: `2.002057`, `1.004628`), tra cứu thành phần hồ sơ TTHC, lệ phí, trình tự, cảnh báo sai lệch căn cứ pháp lý và liên kết `https://dichvucong.gov.vn/` chính thức |

## Bảo Mật & Cơ Chế Fail-Closed

- **Không phụ thuộc thư viện ngoài trong `src/core.mjs`**: Chạy thuần trên Node.js 22+ (`fetch`, `URL`, `AbortController`). Không commit `node_modules/`.
- **Lưu khóa API an toàn**: Tham số `dosApiKey` trong `package.json` dùng `type: "password"` (mã hóa bởi Raycast Preferences); tuyệt đối không ghi cứng khóa API thật trong mã nguồn.
- **Bảo vệ SSRF nghiêm ngặt**: `assertAllowedBaseUrl` chỉ cho phép `https:` công khai (chặn dải IP nội bộ RFC1918, link-local, `.local`, `.internal` và cloud metadata) hoặc `http:` loopback (`127.0.0.1`, `localhost`, `::1`) để chạy test offline; bật `redirect: "error"`.
- **Chỉ gửi MST/CCCD qua POST JSON**: Kiểm tra đúng định dạng MST `10` số, MST chi nhánh `10-3`, hoặc CCCD `12` số trước khi gọi API và không bao giờ đưa MST lên URL query string.
- **Che giấu bí mật (`redactSecrets`)**: Tự động lọc token `Bearer`, khóa `dos_sk_` và header xác thực khỏi mọi thông báo lỗi và Markdown hiển thị trên Raycast.
- **Kiểm tra cổng Án lệ chính thức**: Chỉ hiển thị liên kết Án lệ khi URL thuộc đúng cổng `https://anle.toaan.gov.vn/`.
- **Nguyên tắc Fail-Closed**:
  - `check-vendor-risk` luôn trả về `decision: "HOLD"` khi gặp rủi ro `HIGH`/`CRITICAL`, trạng thái chưa xác minh/suy giảm, quy tắc Gate-4 chưa duyệt, hoặc lỗi HTTP/mạng.
  - `search-laws` và `verify-citation` tự động từ chối (`decision: "REFUSE"`) khi API trả về `confidence: "insufficient_evidence"`.

## Chạy Kiểm Thử Offline (Không Cần Cài Package)

```bash
node --test examples/raycast-extension/test/raycast.test.mjs
```

Bộ test tự khởi tạo mock server loopback (`127.0.0.1`) để kiểm thử đầy đủ cả 6 lệnh, kiểm tra định dạng MST/CCCD, mã HS 8 số & mã TTHC DVCQG, cơ chế fail-closed `HOLD` & từ chối `insufficient_evidence`, bảo vệ SSRF/redirect, lọc URL `anle.toaan.gov.vn` & `dichvucong.gov.vn` và ẩn bí mật.

## Chạy Trực Tiếp Trong Raycast (`ray develop`)

1. Sao chép thư mục `examples/raycast-extension/` sang workspace Raycast của bạn.
2. Cài `@raycast/api` cục bộ (**không** commit `node_modules/` vào kho mã nguồn):
   ```bash
   npm install @raycast/api
   ```
3. Thêm tệp biểu tượng PNG 512×512 tại `assets/command-icon.png` (bắt buộc bởi trường `"icon": "command-icon.png"` trong manifest Raycast).
4. Đổi tên `src/commands.tsx.example` thành `src/commands.tsx` và tạo 6 tệp entrypoint 1 dòng tương ứng với `package.json`:
   - `src/search-laws.tsx` → `export { SearchLawsCommand as default } from "./commands";`
   - `src/search-precedents.tsx` → `export { SearchPrecedentsCommand as default } from "./commands";`
   - `src/check-vendor-risk.tsx` → `export { CheckVendorRiskCommand as default } from "./commands";`
   - `src/verify-citation.tsx` → `export { VerifyCitationCommand as default } from "./commands";`
   - `src/lookup-hs-tariff.tsx` → `export { LookupHsTariffCommand as default } from "./commands";`
   - `src/lookup-procedure.tsx` → `export { LookupProcedureCommand as default } from "./commands";`
4. Khởi chạy chế độ phát triển Raycast:
   ```bash
   npx ray develop
   ```
5. Mở **Raycast Preferences** của tiện ích **DOS Legal Quick Lookup (Luat.app)** và nhập API key lấy từ [https://luat.app/api-mcp](https://luat.app/api-mcp) (Base URL mặc định: `https://api.dos.ai/v1/law`).

## Giấy Phép

Apache-2.0
