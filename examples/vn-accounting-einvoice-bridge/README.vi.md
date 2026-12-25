# Cầu nối Tuân thủ Hóa đơn Điện tử & MST cho MISA AMIS, Fast Accounting & Base.vn

> **Ngôn ngữ:** [English](./README.md) | Tiếng Việt

Starter cầu nối HTTP/webhook và kiểm tra lô chứng từ tiền hạch toán **không phụ thuộc thư viện ngoài** (Node.js 20+ ESM thuần) giúp kết nối **MISA AMIS Kế toán / meInvoice**, **Fast Accounting** và **Base.vn Workflow / Request** tới **DOS Legal Core** (`https://api.dos.ai/v1/law`).

> **Miễn trừ trách nhiệm (VI):** Không phải tư vấn pháp lý hoặc thuế. Thông tin chỉ mang tính tham khảo tuân thủ hóa đơn điện tử và pháp luật Việt Nam — luôn đối chiếu trực tiếp tình trạng MST nhà cung cấp, file XML hóa đơn trên `https://hoadondientu.gdt.gov.vn/` và Thủ tục hành chính (TTHC) trên `https://dichvucong.gov.vn/`, đồng thời tham khảo luật sư hoặc chuyên gia thuế trước khi hạch toán hoặc kê khai.
>
> **Disclaimer (EN):** Not legal or tax advice. For general Vietnamese legal and e-invoice compliance reference only — always verify supplier MST status, e-invoice XML on `https://hoadondientu.gdt.gov.vn/`, and Administrative Procedures (TTHC) on `https://dichvucong.gov.vn/`, and consult a licensed lawyer or certified tax adviser before posting or filing.

## Tính năng chính

| Nghiệp vụ | Endpoint chuẩn DOS Legal Core | Cơ chế kiểm soát |
| --- | --- | --- |
| Kiểm tra rủi ro hóa đơn & MST theo thời điểm | `POST /v1/law/risk/invoice-check` | Cổng tiền hạch toán fail-closed (`HOLD` / `WARN` / `ALLOW`); tự động khóa (`HOLD`) khi hóa đơn nằm trong khung cảnh báo thuế, MST không tồn tại/suy giảm, lỗi 5xx/timeout hoặc quy tắc chưa duyệt Gate 4. |
| Tra cứu rủi ro MST nhà cung cấp | `POST /v1/law/risk/lookup` | Chỉ dùng POST JSON (không đưa MST vào URL/query log); lọc sạch deep link về các cổng `.gov.vn` chính thức. |
| Xác minh trích dẫn pháp lý & cảnh báo VBHN | `POST /v1/law/citations/verify` | Cảnh báo **VBHN (Văn bản hợp nhất)** chỉ mang tính tham khảo biên tập (không có hiệu lực thay thế văn bản gốc) và phát hiện Nghị định hóa đơn/đăng ký doanh nghiệp đã hết hiệu lực tại `invoice_date`. |
| Tra cứu TTHC DVCQG & cảnh báo lệch căn cứ `#545` | `GET /v1/law/procedures`, `GET /v1/law/procedures/{codeOrSlug}` | Hỗ trợ các mã TTHC chuẩn (`1.001193`, `1.004602`, `2.002043`), chỉ chấp nhận URL `https://dichvucong.gov.vn/` và cảnh báo lệch căn cứ Nghị định `01/2021/NĐ-CP` -> `168/2025/NĐ-CP`. |
| Nhận webhook DOS Legal Watch | `POST /v1/bridge/webhooks/dos-legal` | Xác thực HMAC-SHA256 thời gian hằng (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature: v1=...`), cửa sổ chống replay ±300 giây, bộ nhớ đệm `DeliveryReplayCache` có giải phóng `in_flight` khi lỗi và fail-closed nếu thiếu handler. |

## Quy tắc pháp lý & mốc hiệu lực áp dụng

1. **Ngưỡng thanh toán không dùng tiền mặt bắt buộc `5.000.000 VNĐ` theo Luật `48/2024/QH15` (hiệu lực từ `2025-07-01`):**
   - Mọi hóa đơn lập từ ngày `2025-07-01` có `total_amount_vnd` hoặc `same_day_total_vnd` `>= 5.000.000 VNĐ` (theo **Luật `48/2024/QH15`** và **Nghị định `181/2025/NĐ-CP`**) thanh toán bằng tiền mặt (`Tiền mặt` / `TM`) hoặc chưa xác minh (`TM/CK` / `unknown`) đều bị khóa **`HOLD`** vô điều kiện (rủi ro không được khấu trừ thuế GTGT đầu vào), bất kể trạng thái MST nhà cung cấp hay cấu hình cũ.
   - Giai đoạn `2022-07-01` .. `2025-06-30` áp dụng ngưỡng `20.000.000 VNĐ`.
   - Hóa đơn trước `2022-07-01` trả về `OUT_OF_MODERN_EINVOICE_WINDOW` (`HOLD` để kế toán kiểm tra thủ công).
2. **Lộ trình Nghị định Hóa đơn điện tử Việt Nam:**
   - `2022-07-01` .. `2025-05-31`: **Nghị định `123/2020/NĐ-CP`** (sửa đổi bởi `41/2022/NĐ-CP`)
   - `2025-06-01` .. `2026-06-30`: **Nghị định `123/2020/NĐ-CP`** sửa đổi bởi **Nghị định `70/2025/NĐ-CP`** (hiệu lực từ `2025-06-01`)
   - Từ `2026-07-01`: **Nghị định `254/2026/NĐ-CP`** (hiệu lực từ `2026-07-01`, thay thế cả `123/2020/NĐ-CP` và `70/2025/NĐ-CP`)
3. **Đăng ký doanh nghiệp (`#545`) & Mã TTHC DVCQG chuẩn:**
   - **Nghị định `168/2025/NĐ-CP`** thay thế **Nghị định `01/2021/NĐ-CP`** từ `2025-07-01`.
   - Các mã TTHC mẫu chuẩn: `1.001193`, `1.004602` và `2.002043` (phát hiện cảnh báo lệch căn cứ khi hồ sơ DVCQG còn dẫn chiếu `01/2021/NĐ-CP` đã hết hiệu lực).
4. **Cảnh báo Văn bản hợp nhất (VBHN):**
   - Mọi trích dẫn `VBHN` (ví dụ `08/VBHN-BTC`) đều được gắn cảnh báo chỉ mang tính tham khảo biên tập; luôn viện dẫn Luật/Nghị định gốc đang có hiệu lực trên `https://luat.app/` hoặc cổng `.gov.vn`.

## Các Adapter nền tảng hỗ trợ

| Nền tảng | Route Webhook cục bộ | Header Xác thực bắt buộc (`v1=<hmac("<ts>.<rawBody>")>`) | Định dạng phản hồi |
| --- | --- | --- | --- |
| **MISA AMIS Kế toán / meInvoice** | `POST /v1/bridge/misa-amis/webhook` | `X-MISA-Signature`, `X-MISA-Timestamp` (tùy chọn `X-MISA-Delivery-Id`) | `voucher_status` (`APPROVED_FOR_POSTING` / `POST_WITH_WARNING` / `BLOCKED_PRE_POSTING`), `allow_posting`, `block_posting`, `cashless_gate`, `einvoice_regime`, `dossier_checklist`. |
| **Fast Accounting** | `POST /v1/bridge/fast-accounting/webhook` | `X-Fast-Signature`, `X-Fast-Timestamp` (tùy chọn `X-Fast-Delivery-Id`) | Chứng từ đơn, tra cứu MST nhà cung cấp, hoặc lô chứng từ (`<= 50` dòng) với quyết định tổng hợp chặt nhất (`HOLD` > `WARN` > `ALLOW`) và `gl_posting_flag`. |
| **Base.vn Workflow / Request** | `POST /v1/bridge/base-vn/webhook` | `X-Base-Signature`, `X-Base-Timestamp` (tùy chọn `X-Base-Delivery-Id`) | Thẻ quyết định phê duyệt (`ALLOW` / `WARN` / `HOLD`), `badge`, tiêu đề và danh sách lý do song ngữ VI/EN (`reason_bullets_vi/en`), `action_checklist_vi`. |

Các route bổ trợ mạng nội bộ (chỉ mở các route webhook đã ký ra bên ngoài qua reverse proxy nội bộ):
- `GET /healthz`
- `POST /v1/bridge/citations/verify`
- `GET /v1/bridge/procedures` & `GET /v1/bridge/procedures/:codeOrSlug` (có alias `/v1/bridge/tthc` & `/v1/bridge/tthc/:codeOrSlug`)
- `POST /v1/bridge/webhooks/dos-legal`

## Bảo mật tích hợp sẵn

- **0 thư viện npm ngoài** — thuần Node.js >= 20 ESM (`node:http`, `node:crypto`, `node:net`, `node:fs`).
- **Chặn rò rỉ `dos_sk_` trước khi gọi HTTP** — từ chối ngay (`400 CLIENT_API_KEY_FORBIDDEN`) nếu client gửi khóa `dos_sk_` (thô hoặc percent-encoded) trong URL, header hoặc body.
- **Xác thực HMAC-SHA256 thời gian hằng** (`crypto.timingSafeEqual`), từ chối header trùng lặp, giới hạn replay ±300s và `DeliveryReplayCache` có giới hạn dung lượng.
- **Giới hạn kích thước body chặt chẽ (`64 KiB`)** — chặn cả `Content-Length` khai báo vượt mức lẫn stream chunked vượt mức với `413 PAYLOAD_TOO_LARGE` và `Connection: close`.
- **Chống SSRF, chặn redirect và che giấu bí mật sâu** — chỉ cho phép `https://api.dos.ai/v1/law`, chặn IP nội bộ/metadata IPv4 & IPv6, khóa redirect (`redirect: "error"` + chặn 3xx) và tự động che khóa bí mật trong log/lỗi.

## Khởi chạy nhanh

```bash
cd examples/vn-accounting-einvoice-bridge

# 1. Chạy demo offline với dữ liệu mẫu MISA AMIS, Fast Accounting & Base.vn
node src/cli.mjs --offline
node src/cli.mjs --offline --json

# 2. Kiểm tra riêng 1 file mẫu
node src/cli.mjs --offline --platform misa_amis --input samples/misa-amis-voucher.json

# 3. Khởi động máy chủ HTTP offline cục bộ (chỉ lắng nghe loopback)
node src/cli.mjs --serve --offline --audit-only --host 127.0.0.1 --port 8788

# 4. Chạy bộ kiểm thử đơn vị, HTTP loopback và bảo mật
node --test test/*.test.mjs
```

Sao chép `.env.example` thành `.env`, điền khóa bí mật ngẫu nhiên `>= 32` byte và `DOS_API_KEY` phía server, sau đó chạy `node --env-file=.env src/cli.mjs --serve` (hoặc `npm run start:env`) trước khi kết nối `https://api.dos.ai/v1/law`.
