# Bot Microsoft Teams Tra Cứu Pháp Luật Việt Nam & Cảnh Báo Legal Watch (`@dos.ai/law`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Máy chủ HTTP cho Microsoft Teams Outgoing Webhook (`/tra`, `/danhmuc`, `/hieuluc`, `/xacminh`, `/bieumau`, `/hopdong`, `/help`) và webhook nhận cảnh báo DOS Legal Watch trả về **Adaptive Card v1.4 JSON**, không phụ thuộc thư viện ngoài (chỉ dùng `@dos.ai/law` cùng `node:http`, `node:crypto` và `fetch` có sẵn trong Node 22+), kết nối **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** và **[Luat.app](https://luat.app)**.

> **Bảo mật:** Tuyệt đối không ghi trực tiếp `TEAMS_OUTGOING_HMAC_SECRET`, `TEAMS_WEBHOOK_URL`, `DOS_API_KEY` (`dos_sk_...`) hay `DOS_LEGAL_WEBHOOK_SECRET` vào mã nguồn. Mọi endpoint đều **fail-closed**, đối chiếu chữ ký constant-time (`crypto.timingSafeEqual`), kiểm tra cửa sổ chống phát lại **±5 phút** trên Legal Watch webhook, chống SSRF khi gửi webhook ra ngoài (`redirect: "error"` + danh sách host Microsoft Teams / Power Automate hợp lệ) và giới hạn payload tối đa **1 MiB**.

---

## Tính năng & Đường dẫn HTTP

| Endpoint | Giao thức | Bảo mật & Khả năng xử lý |
|---|---|---|
| `POST /teams/messages` | Teams Outgoing Webhook | Xác thực `Authorization: HMAC <base64>` constant-time (`crypto.timingSafeEqual`) bằng khóa base64 khác 0 `TEAMS_OUTGOING_HMAC_SECRET`, chống phát lại ±5 phút theo `activity.timestamp`, chống trùng `activity.id`, giới hạn phản hồi 4 giây, loại bỏ thẻ `<at>...</at>` và trả về **Adaptive Card v1.4** JSON |
| `POST /webhooks/dos-law` | DOS Legal Watch Webhooks | Dùng `verifyWebhookSignature` từ `@dos.ai/law` (chống phát lại ±5 phút + idempotent `delivery_id` + chống chạy trùng in-flight), chuyển tiếp **Adaptive Card v1.4** cho đủ 5 loại sự kiện tới URL HTTPS Microsoft Teams đã kiểm duyệt (`redirect: "error"`) |
| `GET /`, `GET /healthz` | Kiểm tra trạng thái | Trả về `200 {"ok":true,"service":"teams-law-bot"}` |

### Các lệnh hỗ trợ (`@BotName /lệnh ...`)

| Lệnh | API sử dụng | Mô tả |
|---|---|---|
| `/help` | — | Thẻ Adaptive Card v1.4 hướng dẫn lệnh, ví dụ nhanh và lưu ý miễn trừ trách nhiệm pháp lý |
| `/tra <nội dung>` | `client.searchLaws({ query, limit: 5 })` | Tra cứu pháp luật Việt Nam đa tầng kèm Canonical URI, nút mở `https://luat.app`, nguồn chính thức và trạng thái hiệu lực |
| `/danhmuc <từ khóa q> [domain:<slug>] [loai:<doc_type>] [nam:<YYYY>]` | `client.browseCatalog(...)` (`GET /v1/law/catalog`) | Lọc & tìm kiếm danh mục văn bản với từ khóa `q` đã cắt khoảng trắng (`1..160` ký tự, từ chối trước khi gọi HTTP nếu `> 160`) và bộ lọc nội tuyến tùy chọn (`domain:`, `loai:`, `nam:`); hiển thị cảnh báo suy giảm dữ liệu (`Cache-Control: no-store`) trên Adaptive Card v1.4 khi `degraded === true` và tách biệt rõ lưu ý VBHN không thay thế văn bản gốc |
| `/hieuluc <doc_uri_hoặc_số_hiệu> [YYYY-MM-DD]` | `checkEffectiveness` (hoặc `verifyCitation` → `checkEffectiveness`) | Kiểm tra hiệu lực tại thời điểm (tùy chọn `YYYY-MM-DD`) theo Canonical URI `vn/...` hoặc số hiệu văn bản (`123/2020/NĐ-CP`) |
| `/xacminh <trích dẫn>` | `client.verifyCitation(...)` | Xác minh trích dẫn điều khoản chống bịa đặt (`supported`, `partially_supported`, `contradicted`, `expired`, `not_found`); hỗ trợ cú pháp `trích dẫn \| nhận định` |
| `/bieumau <từ_khóa\|mã>` | `listTemplates` / `getTemplate` (`GET /v1/law/templates`) | Tìm kiếm hoặc xem chi tiết biểu mẫu pháp lý chính thức (`proc:...`, `app:...`, `curated:...`) dạng Adaptive Card v1.4; lọc nghiêm ngặt `download_url`/`source_url` chỉ cho phép HTTPS `*.gov.vn`, `vbpl.vn`, `quochoi.vn` (cổng mặc định, không userinfo/ký tự điều khiển) |
| `/hopdong <từ_khóa\|curated:<slug>>` | `listTemplates({ source_type: "curated_contract" })` / `getTemplate` | Tìm kiếm hoặc xem chi tiết hợp đồng mẫu chuẩn hóa kèm trường cần điền (placeholders), lưu ý tuân thủ và nút `Action.OpenUrl` tải `.docx` chỉ khi `docx_download_path` khớp `/v1/law/templates/curated:<slug>/docx` gắn với API origin đã ghim |

---

## Khởi chạy nhanh trong 5 phút

### 1. Yêu cầu chuẩn bị

1. **Node.js 22.7+** (hỗ trợ `node:http`, `node:crypto`, `fetch`, `node --test`, `--experimental-strip-types`).
2. **API Key DOS (`dos_sk_...`)** cấp tại **[https://app.dos.ai](https://app.dos.ai)** (xem **[https://luat.app/api-mcp](https://luat.app/api-mcp)**) và **khóa ký webhook Legal Watch** (`DOS_LEGAL_WEBHOOK_SECRET`, tối thiểu 16 ký tự).
3. Trong **Microsoft Teams**:
   - **Outgoing Webhook** (Manage team → Apps → Create an outgoing webhook): đặt Callback URL là `https://your-domain.example.com/teams/messages`, sao chép security token dạng base64 → `TEAMS_OUTGOING_HMAC_SECRET`.
   - **Workflows / Incoming Webhook** (tùy chọn, để nhận cảnh báo Legal Watch): tạo Workflow "Post to a channel when a webhook request is received" (`*.logic.azure.com/workflows/...`, `*.api.powerplatform.com/powerautomate/...` hoặc `*.webhook.office.com/webhookb2/...`) → `TEAMS_WEBHOOK_URL`.

### 2. Cấu hình biến môi trường

```bash
cd examples/teams-law-bot
cp .env.example .env
```

Thiết lập biến môi trường (không bao giờ commit `.env`):

```bash
export DOS_API_KEY="dos_sk_replace_me"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
export DOS_LEGAL_WEBHOOK_SECRET="whsec_replace_with_at_least_16_chars"
export TEAMS_OUTGOING_HMAC_SECRET="$(openssl rand -base64 32)"
export TEAMS_WEBHOOK_URL="https://contoso.webhook.office.com/webhookb2/00000000-0000-0000-0000-000000000001@00000000-0000-0000-0000-000000000002/IncomingWebhook/00000000000000000000000000000000/00000000-0000-0000-0000-000000000003"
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

---

## Biến môi trường

| Biến | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|
| `DOS_API_KEY` | Có | — | API key thống nhất của DOS (`dos_sk_...`) |
| `DOS_LAW_BASE_URL` | Không | `https://api.dos.ai/v1/law` | Base URL của DOS Legal Core REST v1 |
| `DOS_LEGAL_WEBHOOK_SECRET` | Có | — | Khóa ký HMAC-SHA256 Legal Watch (tối thiểu 16 ký tự) |
| `TEAMS_OUTGOING_HMAC_SECRET` | Có | — | Khóa bí mật base64 HMAC của Teams Outgoing Webhook (≥ 16 byte sau giải mã) |
| `TEAMS_WEBHOOK_URL` | Không | — | URL HTTPS Teams Workflows / Incoming Webhook hợp lệ để nhận cảnh báo Legal Watch |
| `PORT` | Không | `8080` | Cổng lắng nghe HTTP |
| `HOST` | Không | `0.0.0.0` | Địa chỉ bind HTTP |
| `TEAMS_WEBHOOK_PATH` | Không | `/teams/messages` | Đường dẫn nhận Microsoft Teams Outgoing Webhook |
| `DOS_LEGAL_WEBHOOK_PATH` | Không | `/webhooks/dos-law` | Đường dẫn nhận webhook Legal Watch |

---

## Kiểm thử ngoại tuyến (Offline Tests)

Chạy toàn bộ unit test offline (`node --test`, không gọi mạng ra ngoài):

```bash
npm test
```

Hoặc kiểm tra typecheck & bản build TypeScript trong repo `DOS/Luat`:

```bash
../../sdks/typescript/node_modules/.bin/tsc --noEmit -p tsconfig.json
../../sdks/typescript/node_modules/.bin/tsc -p tsconfig.json && node --test dist/tests/*.test.js
```
