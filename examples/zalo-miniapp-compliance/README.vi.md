# Mẫu Khởi tạo Zalo Mini App & Tuân thủ Nhà bán hàng TMĐT Việt Nam (`examples/zalo-miniapp-compliance`)

Mẫu khởi tạo **0 phụ thuộc bên thứ ba (zero-dependency)** gồm **Zalo Mini App** (`app-config.json` + giao diện DOM thuần trong `public/`) kết hợp **máy chủ BFF Node.js 20+ ESM** (`src/bff-server.mjs`) giúp doanh nghiệp SME và nhà bán hàng thương mại điện tử Việt Nam (**Shopee**, **TikTok Shop**, **Lazada**) tự động rà soát:

1. **Tính thuế nhập khẩu HS & 21 biểu thuế FTA** (`GET /v1/law/hs-codes/{code}` & `POST /v1/law/hs-codes/calculate`) — đầy đủ 5 biểu thuế cơ sở (`MFN`, `NORMAL`, `EXPORT`, `VAT`, `SCT`) và 16 FTA ưu đãi (`ATIGA`, `EVFTA`, `CPTPP`, `RCEP`, `ACFTA`, `AKFTA`, `UKVFTA`, ...) kèm nhắc nhở mẫu C/O (`co_form`) và yêu cầu nhập rõ tỷ giá khi tính bằng `USD`.
2. **Kiểm tra TTHC DVCQG & Cảnh báo trôi căn cứ pháp lý** (`GET /v1/law/procedures/{codeOrSlug}`) — xác thực liên kết chính thức `https://dichvucong.gov.vn/` cho các mã TTHC (`1.001193`, `1.004602`, `2.002043`) và phát hiện căn cứ hết hiệu lực theo `#545` (ví dụ Nghị định `01/2021/NĐ-CP` hết hiệu lực và được thay thế bởi Nghị định `168/2025/NĐ-CP` từ `2025-07-01`).
3. **Rà soát MST nhà cung cấp & Cổng kiểm soát hóa đơn điện tử 5.000.000 VNĐ theo Luật 48/2024/QH15** (`POST /v1/law/risk/lookup` & `POST /v1/law/risk/invoice-check`) — chỉ truyền MST/CCCD trong thân POST JSON (không bao giờ truyền qua URL query), áp dụng nguyên tắc đóng an toàn (`HOLD` / `REFUSE`), chặn hóa đơn trước `2022-07-01` (`OUT_OF_MODERN_EINVOICE_WINDOW`), dừng tư vấn tự động khi `EXECUTION_GATE_BLOCKED` / `gate4_approved: false`, và kiểm tra ngưỡng bắt buộc chứng từ thanh toán không dùng tiền mặt `5.000.000 VNĐ` (hiệu lực từ `2025-07-01`).

> **Tuyên bố miễn trừ trách nhiệm:** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.
>
> Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.

## Kiến trúc Bảo mật (Bắt buộc qua BFF — Không bao giờ lộ API Key phía Client)

- **TUYỆT ĐỐI KHÔNG** nhúng `DOS_API_KEY` (`dos_sk_...`) hoặc `ZALO_APP_SECRET` vào `app-config.json`, `public/`, hay gói mã nguồn Zalo Mini App phía client.
- **Lớp chặn `dos_sk_` trước HTTP (`src/miniapp-client.mjs`):** `ZaloComplianceClient` từ chối ngay lập tức mọi khóa `dos_sk_` trong tham số khởi tạo, `baseUrl`, `defaultHeaders`, nội dung yêu cầu hoặc giá trị trả về từ `getSessionToken()` **trước khi gửi bất kỳ yêu cầu HTTP nào**.
- **Giao diện DOM thuần (`public/`):** không dùng `innerHTML`, `outerHTML`, `document.write`, `eval`, sự kiện `on*=` nội tuyến hay CDN bên ngoài.
- **Máy chủ BFF gia cố (`src/bff-server.mjs`):**
  - Bắt buộc `Content-Security-Policy` nghiêm ngặt, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` và `Cache-Control: no-store` trên mọi phản hồi API, phản hồi suy giảm (`degraded`) và phản hồi lỗi.
  - Thực thi HTTP `405 Method Not Allowed` và giới hạn thân POST `413 Payload Too Large`.
  - Danh sách cho phép HTTPS nghiêm ngặt (`https://api.dos.ai/v1/law`, `https://dichvucong.gov.vn/`, `https://luat.app/`), chặn chuyển hướng `redirect: "manual"` chống SSRF, giới hạn kích thước phản hồi, mặc định múi giờ `Asia/Ho_Chi_Minh` và che giấu bí mật sâu (`DOS_API_KEY`, `ZALO_APP_SECRET`, `Bearer ...`, trường bí mật JSON).

## Chạy nhanh (0 phụ thuộc, Node.js >= 20)

### 1. Chạy bản xem trước tuân thủ offline (không cần mạng)

```bash
cd examples/zalo-miniapp-compliance
npm run preview:offline
# Xuất JSON chuẩn hóa:
npm run preview:json
```

### 2. Khởi chạy máy chủ BFF + Giao diện Zalo Mini App cục bộ

```bash
# Chế độ dữ liệu mẫu offline (bao gồm #545 Nghị định 01/2021/NĐ-CP -> 168/2025/NĐ-CP & Luật 48/2024/QH15):
npm run start:offline
# Mở http://127.0.0.1:8787 trên trình duyệt hoặc Zalo Mini App Studio

# Chế độ kết nối thật tới https://api.dos.ai/v1/law:
cp .env.example .env
DOS_API_KEY="dos_sk_..." npm start
```

### 3. Chạy bộ kiểm thử đơn vị và tích hợp Loopback HTTP

```bash
npm test
```

## Các Endpoint BFF

| Endpoint | Phương thức | Endpoint DOS Legal Core phía sau | Ghi chú |
| --- | --- | --- | --- |
| `/api/healthz` | `GET` | — | Trả trạng thái BFF (`offline`/`live`) & ngày mặc định `Asia/Ho_Chi_Minh` |
| `/api/seller/hs-codes/:code` | `GET` | `GET /v1/law/hs-codes/{code}` | So sánh 21 biểu thuế HS/FTA + nhắc nhở C/O |
| `/api/seller/hs-calculate` | `POST` | `POST /v1/law/hs-codes/calculate` | Ước tính thuế nhập khẩu & giá vốn (bắt buộc nhập `exchange_rate_vnd` cho `USD`) |
| `/api/seller/procedures/:code` | `GET` | `GET /v1/law/procedures/{code}` | Hồ sơ TTHC DVCQG & cảnh báo drift `#545` (`1.001193`, `1.004602`, `2.002043`) |
| `/api/seller/risk-lookup` | `POST` | `POST /v1/law/risk/lookup` | Tra cứu MST/CCCD nhà cung cấp (chỉ POST JSON body) |
| `/api/seller/invoice-check` | `POST` | `POST /v1/law/risk/invoice-check` | Đánh giá rủi ro hóa đơn theo thời điểm & ngưỡng không tiền mặt `5.000.000 VNĐ` Luật 48/2024/QH15 |

Xem tài liệu tiếng Anh tại [README.md](./README.md).
