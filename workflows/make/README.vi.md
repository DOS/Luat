# Hướng dẫn Import Blueprint Make.com (`api.dos.ai/v1/law`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md) · **Workflows:** [Tiếng Việt](../README.vi.md) | [English](../README.md)

Bộ mẫu kịch bản **Make.com** (`blueprint.json`) sẵn sàng import để kết nối trực tiếp tới nền tảng pháp lý Việt Nam **DOS Legal Core ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp))** bằng 1 API key `dos_sk_...` lấy từ [`app.dos.ai`](https://app.dos.ai).

---

## Danh sách Blueprint có sẵn

| Tệp Blueprint | Công dụng |
|---|---|
| [`law-search-and-verify.blueprint.json`](./law-search-and-verify.blueprint.json) | Nhận câu hỏi pháp lý tiếng Việt qua Webhook, gọi `POST https://api.dos.ai/v1/law/search`, kiểm tra điều kiện `confidence != "insufficient_evidence"`, xác minh trích dẫn hàng đầu qua `POST https://api.dos.ai/v1/law/citations/verify` và trả về tóm tắt có căn cứ kèm Canonical URI (`node_uri`), `version_id` và `official_url` (tự động từ chối an toàn nếu thiếu căn cứ). |
| [`legal-watch-webhook-alert.blueprint.json`](./legal-watch-webhook-alert.blueprint.json) | Nhận thông báo đẩy Legal Watch kèm raw body (`JSON pass-through`) và headers, xác thực `X-DOS-Legal-Timestamp` (cửa sổ chống phát lại ±300 giây), `X-DOS-Legal-Delivery-Id` (UUID) và chữ ký `X-DOS-Legal-Signature` (`v1=<hex(HMAC-SHA256(secret, "<timestamp>.<rawBody>"))>`), rồi gửi cảnh báo tiếng Việt tới **Telegram**, **Slack** và **Email**. |

---

## Kịch bản 1: Import Tra cứu & Xác minh Trích dẫn (`law-search-and-verify.blueprint.json`)

1. Mở **Make.com → Scenarios → Create a new scenario**.
2. Nhấn biểu tượng **`...` (More)** ở thanh công cụ dưới cùng và chọn **Import Blueprint**.
3. Chọn tệp [`law-search-and-verify.blueprint.json`](./law-search-and-verify.blueprint.json).
4. Nhấn vào module đầu tiên (**Legal Query Webhook Trigger**) → chọn **Create a webhook** (hoặc chọn webhook có sẵn) để lấy URL Webhook của Make.
5. Mở cả 2 module HTTP (**DOS Law Search** và **Verify Top Citation**):
   - Tại header **`Authorization`**, thay `dos_sk_<your_key>` bằng API key `dos_sk_...` của bạn lấy từ [`app.dos.ai`](https://app.dos.ai) *(hoặc lưu vào biến Make Team/Organization nếu dùng gói Pro+)*.
   - Giữ tùy chọn **`Parse response`** ở trạng thái bật (`Yes`) để Make tự tách `data.confidence`, `data.evidence[]`, `data.verdict` và `official_url`.
6. Nhấn **Run once** và gửi thử yêu cầu `POST` JSON tới Webhook URL:
   ```json
   {
     "query": "hóa đơn điện tử khởi tạo từ máy tính tiền",
     "domains": ["tax", "einvoice"],
     "as_of_date": "2026-01-01",
     "limit": 5
   }
   ```
7. Kiểm tra phản hồi HTTP `200` gồm `top_citation.node_uri`, `top_citation.official_url`, `verification.verdict` và `summary_vi`. Nếu `confidence` là `"insufficient_evidence"`, nhánh dự phòng fail-closed sẽ từ chối suy diễn và hướng dẫn tra cứu trên [`https://luat.app`](https://luat.app).

---

## Kịch bản 2: Import Cảnh báo Webhook Legal Watch (`legal-watch-webhook-alert.blueprint.json`)

1. Trên Make.com, tạo scenario mới → **More (`...`) → Import Blueprint** và tải lên tệp [`legal-watch-webhook-alert.blueprint.json`](./legal-watch-webhook-alert.blueprint.json).
2. Nhấn vào **Legal Watch Webhook** → **Create a webhook**, sau đó bật **Show advanced settings** và đảm bảo **cả hai** tùy chọn sau đều đang bật:
   - **Get request headers:** `Yes` (để đọc `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature`).
   - **JSON pass-through:** `Yes` (để giữ nguyên từng byte raw body phục vụ kiểm tra chữ ký HMAC-SHA256).
3. Mở module **Extract Legal Watch Headers & Raw Body** (`Set multiple variables`) và thay `<DOS_WEBHOOK_SECRET>` bằng chuỗi `signing_secret_once` (tối thiểu 16 ký tự) bạn nhận được khi đăng ký `POST https://api.dos.ai/v1/law/watch/subscriptions` (hoặc MCP `subscribe_changes`).
   - *Kiểm tra chữ ký & chống phát lại:* Kịch bản tự động trả về HTTP `401` nếu thiếu/trùng header, `X-DOS-Legal-Delivery-Id` không phải UUID, `X-DOS-Legal-Timestamp` lệch quá **300 giây**, hoặc chữ ký `v1=` không khớp HMAC-SHA256.
   - *(Tùy chọn cho Production):* Có thể gắn thêm module **Data store** (`Add/replace a record` theo khóa `delivery_id`) sau `Parse Legal Watch Event` để chống trùng lặp xuyên suốt các lần chạy độc lập.
4. Tại router **Route Alerts**, kết nối kênh thông báo bạn muốn dùng và gỡ hoặc tắt nhánh không sử dụng:
   - **Telegram Alert:** gắn kết nối Telegram Bot và thay `<TELEGRAM_CHAT_ID>`.
   - **Slack Alert:** gắn kết nối Slack Workspace và thay `<SLACK_CHANNEL_ID>`.
   - **Email Alert:** gắn tài khoản Email/SMTP và thay `compliance-team@example.com`.
5. Bật công tắc **ON** cho scenario và đăng ký HTTPS Webhook URL với `api.dos.ai` theo hướng dẫn tại [`docs/vi/authentication.md`](../../docs/vi/authentication.md).

---

## Quy tắc Bảo mật & Chống Bịa đặt

- **Không bao giờ commit khóa thật hoặc webhook secret:** Luôn giữ `dos_sk_...` và `DOS_WEBHOOK_SECRET` trong kịch bản Make riêng tư của bạn — tuyệt đối không đưa file đã điền khóa lên kho mã nguồn công khai.
- **Cô lập tổ chức phía máy chủ:** `tenant_org_id` luôn được xác định phía server trên `api.dos.ai`, không bao giờ truyền trong JSON gửi đi.
- **Cổng chặn chống bịa đặt (Fail-Closed):** Kịch bản Tra cứu & Xác minh chỉ trả kết quả khi `confidence != "insufficient_evidence"` và có ít nhất 1 `evidence`, luôn giữ nguyên Canonical URI (`node_uri`) và `official_url`.
