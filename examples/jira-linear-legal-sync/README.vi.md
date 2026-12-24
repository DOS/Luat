# DOS Legal Watch -> Jira Cloud & Linear HMAC Webhook Sync Starter

[English](./README.md)

Bộ khởi tạo Node.js 20+ ESM không phụ thuộc thư viện bên thứ ba (`examples/jira-linear-legal-sync/`) giúp tiếp nhận webhook DOS Legal Watch có chữ ký HMAC-SHA256 (`X-DOS-Legal-Signature`) và tự động tạo/cập nhật lũy đẳng (*idempotent upsert*) phiếu theo dõi tuân thủ kèm thời hạn luật định trên **Jira Cloud (REST API v3 ADF)** và **Linear (GraphQL)**.

## Tính năng & Bảo mật

- **Không phụ thuộc gói bên thứ ba:** Chỉ sử dụng module tích hợp sẵn của Node.js >= 20 (`node:crypto`, `node:http`, `node:net`, `node:fs`, `fetch`).
- **Xác thực HMAC-SHA256 theo thời gian hằng:** Kiểm tra đơn trị `X-DOS-Legal-Timestamp`, UUID `X-DOS-Legal-Delivery-Id`, và chữ ký `X-DOS-Legal-Signature: v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>` bằng `crypto.timingSafeEqual`.
- **Chống phát lại & chống DoS:** Áp dụng cửa sổ chống phát lại `±300s`, giới hạn kích thước body `1 MiB` (`413`), bắt buộc phương thức `POST` (`405` kèm `Allow: POST`), và bộ nhớ đệm khử trùng lặp `in_flight` / `done` có giới hạn **không bao giờ đẩy (evict) mục `in_flight`** (trả về `503` kèm `Retry-After` khi đầy `in_flight`, và giải phóng `in_flight` nếu đồng bộ lỗi để DOS Legal Watch thử lại an toàn).
- **Kiểm tra khóa mạnh & ẩn bí mật sâu:** Từ chối khóa yếu, entropy thấp hoặc giá trị mẫu từ `.env.example`; ẩn toàn bộ `DOS_LEGAL_WEBHOOK_SECRET`, `JIRA_API_TOKEN`, `LINEAR_API_KEY`, `Authorization`, `Basic ...`, `Bearer ...`, chữ ký `v1=...`, và các trường JSON bí mật đã tuần tự hóa trong chuỗi/lỗi.
- **Danh sách cho phép HTTPS nghiêm ngặt & chống SSRF:**
  - Jira Cloud REST API v3: `https://<site>.atlassian.net/rest/api/3/`
  - Linear GraphQL API: `https://api.linear.app/graphql`
  - Nguồn tham chiếu pháp lý chính thức: `https://luat.app/`, `https://dichvucong.gov.vn/`, `https://anle.toaan.gov.vn/`
  - Chặn chuyển hướng fail-closed `redirect: "manual"` đối với mọi phản hồi `3xx`, giới hạn dung lượng phản hồi và áp dụng timeout `AbortSignal.timeout`.
- **Hỗ trợ đủ 4 nhánh `WebhookEvent` chuẩn (`specs/webhook-events.schema.json`):**
  1. `StandardLegalWebhookEvent`: `legal.document.published`, `legal.document.amended`, `legal.document.repealed`, `legal.wiki.stale`
  2. `ObligationImpactedWebhookEvent`: `legal.obligation.impacted`
  3. `BusinessRiskDetectedWebhookEvent`: `business.risk.detected`
  4. `BusinessStatusChangedWebhookEvent`: `business.status.changed`
- **Tương thích dữ liệu #545 & múi giờ #546:** Tích hợp dữ liệu mẫu offline Nghị định `01/2021/NĐ-CP` hết hiệu lực / được thay thế bởi Nghị định `168/2025/NĐ-CP` (hiệu lực từ `2025-07-01`) cùng các mã TTHC DVCQG (`1.001193`, `1.004602`, `2.002043`), mặc định múi giờ `Asia/Ho_Chi_Minh`, và tính `Sync Hash` tất định loại trừ ngày truy vấn thay đổi hàng ngày.
- **Lưu ý tách bạch VBHN:** Mọi phiếu Jira ADF và Linear Markdown đều tách rõ văn bản quy phạm pháp luật sửa đổi/thay thế có hiệu lực pháp lý với Văn bản hợp nhất (VBHN) chỉ mang tính tham khảo.
- **Linear GraphQL tham số hóa & JQL an toàn:** Toàn bộ truy vấn/đột biến Linear truyền dữ liệu động qua `variables` (tuyệt đối không nội suy chuỗi GraphQL), và Jira tìm kiếm theo khóa dự án hợp lệ cùng nhãn tất định `dos-law-key-<16-hex>`.

## Hướng dẫn nhanh

### 1. Chạy thử Offline Dry-Run (Không cần khóa API hay mạng)

```bash
cd examples/jira-linear-legal-sync

# Xem trước payload Jira Cloud ADF & Linear GraphQL từ events.example.json
node src/cli.mjs --offline --dry-run

# Chọn riêng một hệ thống hoặc xuất JSON có cấu trúc
node src/cli.mjs --offline --dry-run --provider jira --json
node src/cli.mjs --offline --dry-run --provider linear --json
```

### 2. Chạy máy chủ nhận Webhook có chữ ký HMAC

Sao chép `.env.example` và thay thế toàn bộ giá trị mẫu bằng khóa thật trước khi chạy:

```bash
export DOS_LEGAL_WEBHOOK_SECRET="thay-bang-khoa-bi-mat-ngau-nhien-32-byte"
export JIRA_BASE_URL="https://acme-legal.atlassian.net/rest/api/3/"
export JIRA_EMAIL="compliance-bot@acme.example"
export JIRA_API_TOKEN="atlassian-api-token-cua-ban"
export JIRA_PROJECT_KEY="LEGAL"
export LINEAR_API_KEY="linear-api-key-cua-ban"
export LINEAR_TEAM_ID="11111111-2222-4333-8444-555555555555"

node src/cli.mjs --serve --provider both --host 127.0.0.1 --port 8787
```

Đăng ký URL `https://<ten-mien-https-cua-ban>/webhooks/dos-legal` thông qua `POST https://api.dos.ai/v1/law/subscriptions` (công cụ MCP `subscribe_changes`).

### 3. Chạy kiểm thử đơn vị & kiểm thử máy chủ HTTP loopback

```bash
npm test
# hoặc từ thư mục gốc repository:
node --test examples/jira-linear-legal-sync/test/*.test.mjs tests/jira-linear-legal-sync.test.mjs
```

## Miễn trừ trách nhiệm

> Không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Thông tin chỉ phục vụ theo dõi tuân thủ chung — vui lòng đối chiếu hiệu lực văn bản tại https://luat.app/, Thủ tục hành chính (TTHC) tại https://dichvucong.gov.vn/, và Án lệ TANDTC tại https://anle.toaan.gov.vn/, đồng thời tham khảo luật sư hoặc chuyên gia thuế có giấy phép trước khi quyết định.
