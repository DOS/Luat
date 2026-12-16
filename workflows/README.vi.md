# Mẫu Tự động hóa Không cần Code (`n8n` & `Dify`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

Bộ mẫu quy trình **n8n** (JSON) và trợ lý AI **Dify** (OpenAPI Custom Tool + Chatflow DSL) sẵn sàng import để kết nối trực tiếp tới nền tảng API pháp lý Việt Nam **[`https://api.dos.ai/v1/law`](https://luat.app/api-mcp)** chỉ với 1 API key `dos_sk_...` lấy từ [`app.dos.ai`](https://app.dos.ai).

---

## Danh sách mẫu có sẵn

| Nền tảng | Tệp mẫu | Công dụng |
|---|---|---|
| **n8n** | [`n8n/law-search-and-verify.workflow.json`](./n8n/law-search-and-verify.workflow.json) | Nhận câu hỏi pháp lý (chạy tay hoặc qua Webhook), gọi `POST https://api.dos.ai/v1/law/search`, xác minh trích dẫn hàng đầu qua `POST https://api.dos.ai/v1/law/citations/verify`, và xuất bản tóm tắt có căn cứ kèm Canonical URI + link nguồn nhà nước. |
| **n8n** | [`n8n/legal-watch-webhook-alert.workflow.json`](./n8n/legal-watch-webhook-alert.workflow.json) | Nhận thông báo đẩy Legal Watch (`rawBody: true`), xác thực `X-DOS-Legal-Timestamp` (cửa sổ ±300 giây), `X-DOS-Legal-Delivery-Id` (UUID + chống trùng lặp) và chữ ký `X-DOS-Legal-Signature` (`HMAC-SHA256` so sánh constant-time), sau đó định dạng cảnh báo tiếng Việt gửi Telegram, Slack hoặc Email. |
| **Dify** | [`dify/dos-law-openapi-tool.yaml`](./dify/dos-law-openapi-tool.yaml) | Tệp đặc tả **OpenAPI 3.0.3** rút gọn (10 thao tác chỉ đọc cốt lõi) tương thích chuẩn khi import làm Custom Tool trên Dify. |
| **Dify** | [`dify/vn-legal-assistant.dsl.yml`](./dify/vn-legal-assistant.dsl.yml) | Mẫu Chatflow Dify (`advanced-chat`) cho Trợ lý Pháp lý Việt Nam chống bịa đặt trích dẫn, tự động từ chối an toàn khi thiếu căn cứ. |
| **Dify** | [`dify/README.md`](./dify/README.md) | Hướng dẫn từng bước import Custom Tool và Chatflow DSL vào Dify. |

> **Dành cho Google Trang tính (Google Sheets):** Xem hướng dẫn cài hàm `=LUAT_TRA_CUU`, `=LUAT_HIEU_LUC`, `=LUAT_XAC_MINH` cho người không rành kỹ thuật tại [`examples/google-sheets/README.vi.md`](../examples/google-sheets/README.vi.md).

---

## Hướng dẫn nhanh cho n8n

### 1. Quy trình Tra cứu & Xác minh Trích dẫn (`law-search-and-verify.workflow.json`)
1. Trong n8n, chọn **Workflows → Add workflow → Import from File** và tải lên tệp [`n8n/law-search-and-verify.workflow.json`](./n8n/law-search-and-verify.workflow.json).
2. Tạo 1 Credential loại **Header Auth** trong n8n:
   - **Name:** `DOS Law API Key (Bearer)`
   - **Name (Header):** `Authorization`
   - **Value:** `Bearer dos_sk_<your_key>`
3. Gắn Credential này cho cả 2 node **DOS Law Search (`POST /search`)** và **Verify Top Citation (`POST /citations/verify`)**.
4. Nhấn **Test workflow** (chạy thử bằng tay) hoặc gửi `POST` JSON tới đường dẫn Webhook:
   ```json
   {
     "query": "hóa đơn điện tử khởi tạo từ máy tính tiền",
     "domains": ["tax", "einvoice"],
     "as_of_date": "2026-01-01",
     "limit": 5
   }
   ```

### 2. Quy trình Nhận Webhook Legal Watch (`legal-watch-webhook-alert.workflow.json`)
1. Import tệp [`n8n/legal-watch-webhook-alert.workflow.json`](./n8n/legal-watch-webhook-alert.workflow.json).
2. Cấu hình biến môi trường **`DOS_WEBHOOK_SECRET`** trên máy chủ n8n (chính là chuỗi `signing_secret_once` nhận được khi đăng ký `POST https://api.dos.ai/v1/law/watch/subscriptions`, tối thiểu 16 ký tự). Đảm bảo n8n cho phép module `crypto` và biến `$env` trong Code node (`NODE_FUNCTION_ALLOW_BUILTIN=crypto`).
3. Giữ tùy chọn **`Raw Body` (`rawBody: true`)** đang bật trên node **Legal Watch Webhook** để tính đúng chữ ký HMAC trên từng byte nguyên văn.
4. Bật (enable) và điền cấu hình cho kênh thông báo bạn cần (**Telegram**, **Slack**, hoặc **Email** — mặc định đang tắt để workflow chạy kiểm tra webhook ngay lập tức không bị lỗi thiếu cấu hình kênh).
5. Bật **Active** và đăng ký URL HTTPS Production của Webhook với `api.dos.ai` theo hướng dẫn tại [`docs/vi/authentication.md`](../docs/vi/authentication.md).

---

## Hướng dẫn nhanh cho Dify

Làm theo từng bước trong [`dify/README.md`](./dify/README.md) để import [`dify/dos-law-openapi-tool.yaml`](./dify/dos-law-openapi-tool.yaml) và [`dify/vn-legal-assistant.dsl.yml`](./dify/vn-legal-assistant.dsl.yml).

---

## Quy tắc Bảo mật & Chống Bịa đặt

- **Không bao giờ lưu khóa thật trong file workflow:** Luôn lưu `dos_sk_...` trong mục Credentials của n8n / cấu hình Auth của Dify Tool và lưu `DOS_WEBHOOK_SECRET` trong biến môi trường.
- **Cô lập tổ chức phía máy chủ:** `tenant_org_id` luôn được xác định phía server trên `api.dos.ai`, không bao giờ truyền trong nội dung JSON.
- **Chống bịa đặt trích dẫn:** Cả quy trình n8n và Chatflow Dify đều kiểm tra `EvidencePack`, giữ nguyên `node_uri` + `version_id` + `official_url` và dừng an toàn khi `confidence === "insufficient_evidence"`.
