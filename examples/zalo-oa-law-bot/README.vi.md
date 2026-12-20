# Bot Zalo OA Trợ Lý Pháp Luật & Cảnh Báo Legal Watch (`@dos.ai/law`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Mẫu bot Zalo Official Account (OA) và bộ nhận webhook Legal Watch tối giản, không phụ thuộc thư viện ngoài (chỉ dùng `@dos.ai/law` cùng `node:http`, `node:crypto` và `fetch` tích hợp sẵn trong Node 22+), kết nối **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** và **[Luat.app](https://luat.app)**.

> **Bảo mật:** Tuyệt đối không ghi trực tiếp `ZALO_OA_SECRET`, `ZALO_OA_ACCESS_TOKEN`, `DOS_API_KEY` (`dos_sk_...`) hay `DOS_LEGAL_WEBHOOK_SECRET` vào mã nguồn. Cả hai endpoint webhook đều **fail-closed** (từ chối nếu thiếu khóa bí mật), đối chiếu chữ ký constant-time (`crypto.timingSafeEqual`) và giới hạn payload tối đa **1 MiB**.

---

## Tính năng & Lệnh hỗ trợ

### 1. Lệnh tương tác Zalo OA (`POST /webhooks/zalo`)

Xác thực qua header `X-ZEvent-Signature` (`mac=sha256(appId + rawBody + timestamp + oaSecret)`), kèm bảo vệ chống phát lại ±5 phút (`300s`) và chống xử lý trùng `msg_id`:

| Lệnh | API sử dụng | Mô tả |
|---|---|---|
| `/help` (hoặc `/start`) | — | Danh sách lệnh, ví dụ nhanh và lưu ý miễn trừ trách nhiệm pháp lý |
| `/tra <nội dung>` | `client.searchLaws({ query, limit: 5 })` | Tra cứu pháp luật Việt Nam đa tầng kèm Canonical URI, liên kết `https://luat.app`, nguồn chính thức và trạng thái hiệu lực |
| `/danhmuc <từ khóa q> [domain:<slug>] [loai:<doc_type>] [nam:<YYYY>]` | `client.browseCatalog({ q, domain, doc_type, year, limit: 5 })` | Tìm kiếm & lọc danh mục văn bản (`GET /v1/law/catalog`); tự động cắt khoảng trắng đầu/cuối `q` và từ chối `> 160` ký tự trước khi gọi HTTP, tách bạch Văn bản hợp nhất (VBHN) không có hiệu lực độc lập, kiểm định liên kết chính thức `*.gov.vn` / `chinhphu.vn` / `vbpl.vn` / `quochoi.vn`, và hiển thị cảnh báo chế độ suy giảm (`Cache-Control: no-store`) ở đầu tin nhắn khi `degraded === true` |
| `/hieuluc <doc_uri> [ngày]` | `checkEffectiveness` (hoặc `verifyCitation` → `checkEffectiveness`) | Kiểm tra hiệu lực tại thời điểm (tùy chọn `YYYY-MM-DD`) theo Canonical URI `vn/...` hoặc số hiệu văn bản (`123/2020/NĐ-CP`) |
| `/xacminh <trích dẫn>` | `client.verifyCitation(...)` | Xác minh trích dẫn điều khoản chống bịa đặt (`supported`, `partially_supported`, `contradicted`, `expired`, `not_found`); hỗ trợ `trích dẫn \| nhận định` |
| `/anle <từ khóa \| slug>` | `searchCaseLawPrecedents` / `getCaseLawPrecedent` | Tra cứu Án lệ TANDTC theo từ khóa hoặc xem chi tiết theo slug (`isValidCaseLawSlug`), hiển thị số án lệ, trạng thái (`active` vs `superseded`/`revoked`), nguồn xác thực `https://anle.toaan.gov.vn/` và lưu ý thứ bậc nguồn luật |
| `/mst <mã số thuế>` | `client.checkBusinessRisk(...)` | Kiểm tra định dạng MST Việt Nam (`10`, `10-3`, hoặc `12` chữ số CCCD) và sàng lọc rủi ro doanh nghiệp; **fail-closed (`HOLD`)** khi MST sai, rủi ro `HIGH`/`CRITICAL`, chưa xác minh hoặc lỗi API |
| `/hoadon <mst> <YYYY-MM-DD> [loại_hđ] [số_tiền]` | `client.checkInvoiceVendorRisk(...)` | Sàng lọc rủi ro hóa đơn theo mốc thời điểm (`vat_einvoice`, `sales_einvoice`, `pos_cash_register`); bảo toàn trạng thái `issued_before_notice` là `ĐẠT (PASS)` và hiển thị rõ `CHẶN THANH TOÁN (HOLD)` so với `ĐẠT (PASS)` |
| `/bieumau <từ khóa \| proc:... \| app:...>` | `listTemplates` / `getTemplate` | Tra cứu biểu mẫu pháp lý chính thức (`GET /v1/law/templates?q=...`) hoặc xem chi tiết (`GET /v1/law/templates/{id}`) kèm ký hiệu mẫu, hiệu lực, cơ quan ban hành/căn cứ pháp lý và liên kết tải chỉ cho phép HTTPS `*.gov.vn` / `vbpl.vn` / `quochoi.vn` |
| `/hopdong <từ khóa \| curated:slug>` | `listTemplates(source_type=curated_contract)` / `getTemplate` | Tra cứu hợp đồng mẫu chuẩn hóa hoặc xem chi tiết `curated:<slug>` kèm nhóm hợp đồng/ngôn ngữ, trường cần điền, lưu ý tuân thủ và liên kết tải `.docx` đã kiểm định (`^/v1/law/templates/curated:<slug>/docx$` gắn với origin API gốc) |

### 2. Bộ nhận Webhook Legal Watch (`POST /webhooks/dos-law`)

- Dùng `verifyWebhookSignature` từ `@dos.ai/law` với **cửa sổ chống phát lại ±5 phút (`300s`)** (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Signature`).
- Chống xử lý trùng lặp **idempotent theo `delivery_id`** (`X-DOS-Legal-Delivery-Id`), trả về `200 duplicate` khi retry và chỉ đánh dấu hoàn tất sau khi gửi thành công tới toàn bộ người nhận.
- Định dạng tiếng Việt cho cả 5 loại sự kiện Legal Watch (`legal.document.published`, `legal.document.amended`, `legal.document.repealed`, `legal.wiki.stale`, `legal.obligation.impacted`) và gửi tới danh sách `ZALO_ALERT_USER_IDS` trong giới hạn 2.000 ký tự của Zalo OA.

---

## Khởi chạy nhanh trong 5 phút

### 1. Yêu cầu chuẩn bị

1. **Node.js 22.7+** (hỗ trợ `node:http`, `node:crypto`, `fetch`, `node --test`, `--experimental-strip-types`).
2. Ứng dụng **Zalo Official Account** (`ZALO_APP_ID`, `ZALO_OA_SECRET`, `ZALO_OA_ACCESS_TOKEN`).
3. **API Key DOS (`dos_sk_...`)** cấp tại **[https://app.dos.ai](https://app.dos.ai)** (xem **[https://luat.app/api-mcp](https://luat.app/api-mcp)**).
4. **Khóa bí mật webhook Legal Watch** (`DOS_LEGAL_WEBHOOK_SECRET`, tối thiểu 16 ký tự) từ `subscribeChanges`.

### 2. Cấu hình biến môi trường

```bash
cd examples/zalo-oa-law-bot
cp .env.example .env
```

Thiết lập các biến môi trường:

```bash
export ZALO_APP_ID="1234567890123456789"
export ZALO_OA_SECRET="replace-with-your-zalo-oa-secret"
export ZALO_OA_ACCESS_TOKEN="replace-with-your-zalo-oa-access-token"
export ZALO_ALERT_USER_IDS="zalo_user_id_1,zalo_user_id_2"
export DOS_API_KEY="dos_sk_replace_me"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
export DOS_LEGAL_WEBHOOK_SECRET="whsec_replace_with_at_least_16_chars"
```

### 3. Build SDK (trong repo) & Khởi chạy

Ngay trong repo `DOS/Luat`, build `@dos.ai/law` rồi chạy trực tiếp bằng Node 22+:

```bash
pnpm --dir ../../sdks/typescript install --frozen-lockfile
pnpm --dir ../../sdks/typescript run build
npm run start:ts
```

Hoặc khi triển khai độc lập:

```bash
npm install
npm run build
npm start
```

Khai báo URL HTTPS:
- **Zalo Developers → Webhook URL:** `https://your-domain.example.com/webhooks/zalo` (bật sự kiện `user_send_text` và `follow`).
- **DOS Legal Watch (`subscribeChanges`):** `https://your-domain.example.com/webhooks/dos-law`.
- **Kiểm tra trạng thái:** `GET /healthz` → `200 {"ok":true,"service":"zalo-oa-law-bot"}`.

---

## Biến môi trường

| Biến | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|
| `ZALO_APP_ID` | Có | — | App ID Zalo dùng để kiểm tra `X-ZEvent-Signature` |
| `ZALO_OA_SECRET` | Có | — | Secret key Zalo OA dùng để kiểm tra `X-ZEvent-Signature` |
| `ZALO_OA_ACCESS_TOKEN` | Có | — | Access token Zalo OA v3 (header `access_token`) |
| `ZALO_ALERT_USER_IDS` | Không | `""` | Danh sách `user_id` Zalo nhận cảnh báo Legal Watch, phân cách dấu phẩy |
| `DOS_API_KEY` | Có | — | API key thống nhất của DOS (`dos_sk_...`) |
| `DOS_LAW_BASE_URL` | Không | `https://api.dos.ai/v1/law` | Base URL của DOS Legal Core REST v1 |
| `DOS_LEGAL_WEBHOOK_SECRET` | Có | — | Khóa ký HMAC-SHA256 Legal Watch (tối thiểu 16 ký tự) |
| `PORT` | Không | `8080` | Cổng HTTP lắng nghe |
| `HOST` | Không | `0.0.0.0` | Địa chỉ bind HTTP |
| `ZALO_WEBHOOK_PATH` | Không | `/webhooks/zalo` | Đường dẫn nhận webhook Zalo OA |
| `DOS_LEGAL_WEBHOOK_PATH` | Không | `/webhooks/dos-law` | Đường dẫn nhận webhook Legal Watch |
| `ZALO_API_BASE_URL` | Không | `https://openapi.zalo.app` | Ghi đè URL Zalo OpenAPI nếu cần |

---

## Kiểm thử ngoại tuyến (Offline Tests)

Chạy toàn bộ unit test offline (`node --test`, không gọi mạng ra ngoài):

```bash
npm test
```

Hoặc kiểm tra typecheck & bản build TypeScript 7 trong repo `DOS/Luat`:

```bash
../../sdks/typescript/node_modules/.bin/tsc --noEmit -p tsconfig.json
../../sdks/typescript/node_modules/.bin/tsc -p tsconfig.json && node --test dist/tests/*.test.js
```
