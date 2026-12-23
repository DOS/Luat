# Mẫu Zapier & Code Steps (`api.dos.ai/v1/law`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt · **Workflows:** [English](../README.md) | [Tiếng Việt](../README.vi.md)

Bộ mẫu **Zapier**, mã **Code by Zapier (Node.js)** chạy được ngay và lược đồ Zapier Platform CLI kết nối trực tiếp tới **DOS Legal Core ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp))** bằng khóa API hợp nhất `dos_sk_...` từ [`app.dos.ai`](https://app.dos.ai).

---

## Danh sách tệp đi kèm

| Tệp | Mục đích |
|---|---|
| [`legal-watch-precedents-zap.json`](./legal-watch-precedents-zap.json) | Mẫu Zapier nhận **Webhook Legal Watch + Đánh giá tác động tuân thủ + Án lệ TANDTC** và gửi cảnh báo tiếng Việt sang Slack hoặc Email. |
| [`code-steps/verify-webhook-and-enrich.js`](./code-steps/verify-webhook-and-enrich.js) | Bước Code by Zapier (Node.js) xác thực `X-DOS-Legal-Timestamp` (cửa sổ chống phát lại ±300 giây), UUID `X-DOS-Legal-Delivery-Id` và chữ ký HMAC-SHA256 `X-DOS-Legal-Signature: v1=...` theo thời gian hằng số; sau đó gọi `POST /v1/law/compliance/impact` (tách bạch rõ văn bản sửa đổi có hiệu lực và nguồn hợp nhất VBHN) và `GET /v1/law/case-law` (kiểm tra nguồn `https://anle.toaan.gov.vn/` và `status`). |
| [`invoice-vendor-risk-zap.json`](./invoice-vendor-risk-zap.json) | Mẫu Zapier **Kiểm soát rủi ro hóa đơn & nhà cung cấp Việt Nam (Fail-Closed)** kích hoạt từ Webhook ERP hoặc dòng mới Google Sheets. |
| [`code-steps/check-invoice-vendor-risk.js`](./code-steps/check-invoice-vendor-risk.js) | Bước Code by Zapier (Node.js) kiểm tra định dạng MST Việt Nam (`^\d{10}(?:-\d{3})?$`), gọi `POST /v1/law/risk/invoice-check` (khi có trường hóa đơn) hoặc `POST /v1/law/risk/lookup` (bắt buộc `POST` JSON, không dùng `GET`), và tự động khóa an toàn (`decision: "HOLD"`, `block_payment: true`) khi MST sai, rủi ro `HIGH`/`CRITICAL`, hoặc lỗi API. |
| [`hs-code-fta-tariff-zap.json`](./hs-code-fta-tariff-zap.json) | Mẫu Zapier **Tra cứu Mã HS & Tính thuế XNK / FTA Việt Nam** kích hoạt từ Webhook ERP/Hải quan hoặc dòng mới Google Sheets. |
| [`code-steps/lookup-hs-code-fta-tariff.js`](./code-steps/lookup-hs-code-fta-tariff.js) | Bước Code by Zapier (Node.js) tích hợp lớp bảo vệ SSRF & `redirect: "error"`, kiểm tra mã HS/biểu thuế/CIF/tỷ giá USD trước khi gọi HTTP, ẩn bí mật, định tuyến `GET /v1/law/hs-codes`, `GET /v1/law/hs-codes/{code}`, `POST /v1/law/hs-codes/calculate`, kèm lưu ý miễn trừ trách nhiệm song ngữ EN/VI. |
| [`tthc-procedure-drift-alert-zap.json`](./tthc-procedure-drift-alert-zap.json) | Mẫu Zapier **Tra cứu Thủ tục hành chính (TTHC) & Cảnh báo biến động căn cứ pháp lý** kích hoạt từ Webhook tuân thủ hoặc dòng mới Google Sheets. |
| [`code-steps/audit-tthc-procedure-drift.js`](./code-steps/audit-tthc-procedure-drift.js) | Bước Code by Zapier (Node.js) tích hợp bảo vệ SSRF & `redirect: "error"`, lọc chặt URL `https://dichvucong.gov.vn/`, kiểm tra mã TTHC/slug, `level`, `full_process`, `as_of_date` trước khi gọi HTTP, ẩn bí mật, định tuyến `GET /v1/law/procedures` và `GET /v1/law/procedures/{codeOrSlug}`, kèm miễn trừ trách nhiệm song ngữ EN/VI (*Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn*). |
| [`dos-law-zapier-cli-schema.json`](./dos-law-zapier-cli-schema.json) | Lược đồ Zapier Platform CLI / Webhooks-by-Zapier gồm xác thực (`Bearer dos_sk_...`), trigger và danh sách action chuẩn hóa (bao gồm tra cứu Mã HS/FTA và Thủ tục hành chính TTHC). |

---

## Zap 1: Legal Watch + Đánh giá tác động & Án lệ (`legal-watch-precedents-zap.json`)

1. Tạo Zap mới trên **Zapier** với Trigger **Webhooks by Zapier → Catch Raw Hook**.
   - **Quan trọng:** Bắt buộc chọn **Catch Raw Hook** (không chọn Catch Hook) để giữ nguyên byte raw body phục vụ xác thực chữ ký HMAC-SHA256.
2. Thêm bước **Code by Zapier → Run JavaScript**, dán nội dung [`code-steps/verify-webhook-and-enrich.js`](./code-steps/verify-webhook-and-enrich.js) và gán **Input Data**:
   - `raw_body` → `Raw Body` từ Bước 1
   - `headers_json` → `Headers` từ Bước 1 (hoặc gán riêng `x_dos_legal_timestamp`, `x_dos_legal_delivery_id`, `x_dos_legal_signature`)
   - `webhook_secret` → `signing_secret_once` (tối thiểu 16 ký tự, nhận một lần khi đăng ký qua `POST https://api.dos.ai/v1/law/watch/subscriptions`)
   - `api_key` → khóa API hợp nhất `dos_sk_...` từ [`app.dos.ai`](https://app.dos.ai)
   - `entity_type` → `sme` (hoặc `hkd`, `llc`, `jsc`, `fdi`, `individual`, `other`)
3. Thêm **Filter by Zapier**: chỉ tiếp tục khi `valid` là `true` **VÀ** `should_notify` là `true`.
   - *(Tăng cường cho môi trường sản xuất):* Có thể thêm bước **Storage by Zapier** tra cứu theo `delivery_id` trước khi gửi thông báo để chống trùng lặp tuyệt đối nếu phía gửi thử lại trong cửa sổ ±300 giây.
4. Thêm **Slack → Send Channel Message** (và/hoặc **Email by Zapier**) sử dụng các trường phẳng `alert_title_vi`, `alert_markdown_vi`, `impact_level`, `precedent_count`, và `anle_urls`.
5. Đăng ký URL HTTPS của Zapier Catch Raw Hook với `POST https://api.dos.ai/v1/law/watch/subscriptions` theo hướng dẫn tại [`docs/authentication.md`](../../docs/authentication.md).

---

## Zap 2: Kiểm soát rủi ro hóa đơn & nhà cung cấp (`invoice-vendor-risk-zap.json`)

1. Tạo Zap mới với Trigger **Webhooks by Zapier → Catch Hook** (từ ERP / phần mềm kế toán) hoặc **Google Sheets → New Spreadsheet Row**.
2. Thêm bước **Code by Zapier → Run JavaScript**, dán nội dung [`code-steps/check-invoice-vendor-risk.js`](./code-steps/check-invoice-vendor-risk.js) và gán **Input Data**:
   - `tax_code` → MST người bán (`10` chữ số hoặc `10-3` chi nhánh; đặt `allow_hkd_cccd` là `"true"` nếu muốn chấp nhận thêm mã CCCD 12 số của HKD)
   - `invoice_date` → tùy chọn `YYYY-MM-DD` (có trường hóa đơn sẽ gọi `POST /v1/law/risk/invoice-check`; không có sẽ gọi `POST /v1/law/risk/lookup`)
   - `invoice_amount_vnd`, `same_day_total_vnd`, `invoice_type` (`vat_einvoice`, `sales_einvoice`, `pos_cash_register`) → các trường hóa đơn tùy chọn
   - `api_key` → khóa API hợp nhất `dos_sk_...` từ [`app.dos.ai`](https://app.dos.ai)
3. Thêm **Paths by Zapier**:
   - **Nhánh A (`block_payment` là `true`):** cảnh báo Kế toán thanh toán & Kế toán trưởng trên Slack (`#ap-payment-holds`) kèm `summary_vi` và `official_portal_url` để tạm giữ thanh toán.
   - **Nhánh B (`block_payment` là `false`):** ghi nhận `decision` (`REVIEW` hoặc `ALLOW`), `risk_level`, `temporal_verdict` và `cashless_proof_required` vào sổ theo dõi kiểm toán AP.

---

## Cam kết bảo mật & ranh giới hệ thống

- **Không lưu khóa thật trong mã nguồn:** Không bao giờ commit khóa `dos_sk_...` hay secret webhook thật. Cả hai script đều tự động từ chối (fail-closed) với chuỗi placeholder hoặc secret ngắn dưới 16 ký tự.
- **Cô lập tenant phía máy chủ:** Định danh tổ chức luôn được máy chủ `api.dos.ai` xác định từ Bearer token, tuyệt đối không truyền từ phía client.
- **Chống SSRF:** Mặc định chỉ cho phép gọi `https://api.dos.ai/v1/law` (chỉ mở loopback `127.0.0.1` khi `allow_loopback_base_url` được bật rõ ràng `"true"` cho bài kiểm thử cục bộ).
- **Toàn vẹn VBHN & Án lệ:** Luồng Legal Watch luôn tách riêng văn bản sửa đổi có hiệu lực (operative) với văn bản hợp nhất tham khảo (VBHN), và chỉ chấp nhận đường dẫn chính thức bắt đầu bằng `https://anle.toaan.gov.vn/` cùng `status` hợp lệ (`active`, `superseded`, `revoked`).
- **Khóa an toàn thanh toán (Fail-Closed):** Mọi MST sai định dạng, thiếu khóa API, rủi ro `HIGH`/`CRITICAL`, trạng thái MST bất thường/chưa xác minh, hoặc lỗi HTTP/mạng đều trả về `decision: "HOLD"` và `block_payment: true`.
