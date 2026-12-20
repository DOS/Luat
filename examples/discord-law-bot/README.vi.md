# Bot Discord Tra Cứu Pháp Luật Việt Nam & Cảnh Báo Legal Watch (`@dos.ai/law`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Máy chủ HTTP Discord Interactions (`/luat`) và webhook nhận cảnh báo DOS Legal Watch không phụ thuộc thư viện ngoài (chỉ dùng `@dos.ai/law` cùng `node:http`, `node:crypto` và `fetch` có sẵn trong Node 22+), kết nối **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** và **[Luat.app](https://luat.app)**.

> **Bảo mật:** Tuyệt đối không ghi trực tiếp `DISCORD_PUBLIC_KEY`, `DISCORD_WEBHOOK_URL`, `DOS_API_KEY` (`dos_sk_...`) hay `DOS_LEGAL_WEBHOOK_SECRET` vào mã nguồn. Mọi endpoint đều **fail-closed**, xác thực Ed25519 nguyên bản qua `crypto.verify` hoặc constant-time `crypto.timingSafeEqual`, kiểm tra cửa sổ chống phát lại **±5 phút**, chống SSRF cho Discord webhook (`https://discord.com/api/webhooks/...` + `redirect: "error"`) và giới hạn payload tối đa **1 MiB**.

---

## Tính năng & Đường dẫn HTTP

| Endpoint | Giao thức | Bảo mật & Khả năng xử lý |
|---|---|---|
| `POST /discord/interactions` | Discord HTTP Interactions | Xác thực Ed25519 fail-closed (`X-Signature-Ed25519` + `X-Signature-Timestamp`, ±5 phút) bằng `crypto.verify`; xử lý bắt tay `PING` (`type: 1`) và các lệnh `/luat` (`tra`, `danhmuc`, `hieuluc`, `xacminh`, `bieumau`, `hopdong`, `help`), trả về `type: 4` tức thì hoặc `type: 5` bất đồng bộ mặc định cho truy vấn API |
| `POST /webhooks/dos-law` | DOS Legal Watch Webhooks | Dùng `verifyWebhookSignature` từ `@dos.ai/law` (chống phát lại ±5 phút + idempotent `delivery_id` + chống chạy trùng in-flight), chuyển tiếp Discord Embed cho đủ 5 loại sự kiện tới URL `https://discord.com/api/webhooks/...` đã kiểm duyệt (`redirect: "error"`) |
| `GET /`, `GET /healthz` | Kiểm tra trạng thái | Trả về `200 {"ok":true,"service":"discord-law-bot"}` |

### Các lệnh Slash hỗ trợ (`/luat ...`)

| Lệnh | API sử dụng | Mô tả |
|---|---|---|
| `/luat help` | — | Hướng dẫn lệnh, ví dụ nhanh (ephemeral) và lưu ý miễn trừ trách nhiệm pháp lý |
| `/luat tra query:<nội dung>` | `client.searchLaws({ query, limit: 5 })` | Tra cứu pháp luật Việt Nam đa tầng kèm Canonical URI, liên kết `https://luat.app`, nguồn chính thức và trạng thái hiệu lực |
| `/luat danhmuc q:<từ khóa> [domain:<slug>] [loai:<doc_type>] [nam:<YYYY>]` | `client.browseCatalog(...)` (`GET /v1/law/catalog`) | Lọc & tìm kiếm danh mục văn bản với từ khóa `q` đã cắt khoảng trắng (`1..160` ký tự, từ chối trước khi gọi HTTP nếu `> 160`) và bộ lọc tùy chọn (`domain:`, `loai:`, `nam:`); hiển thị cảnh báo suy giảm dữ liệu (`Cache-Control: no-store`) khi `degraded === true` và tách biệt rõ lưu ý VBHN không thay thế văn bản gốc |
| `/luat hieuluc target:<uri_hoặc_số_hiệu> [as_of_date:YYYY-MM-DD]` | `checkEffectiveness` (hoặc `verifyCitation` → `checkEffectiveness`) | Kiểm tra hiệu lực tại thời điểm (tùy chọn `YYYY-MM-DD`) theo Canonical URI `vn/...` hoặc số hiệu văn bản (`123/2020/NĐ-CP`) |
| `/luat xacminh citation:<trích dẫn> [claim:<nhận định>]` | `client.verifyCitation(...)` | Xác minh trích dẫn điều khoản chống bịa đặt (`supported`, `partially_supported`, `contradicted`, `expired`, `not_found`); hỗ trợ cú pháp `trích dẫn \| nhận định` |
| `/luat bieumau query:<từ_khóa\|mã>` | `listTemplates` / `getTemplate` (`GET /v1/law/templates`) | Tìm kiếm hoặc xem chi tiết biểu mẫu pháp lý chính thức (`proc:...`, `app:...`, `curated:...`); lọc nghiêm ngặt `download_url`/`source_url` chỉ cho phép HTTPS `*.gov.vn`, `vbpl.vn`, `quochoi.vn` (cổng mặc định, không userinfo/ký tự điều khiển) |
| `/luat hopdong query:<từ_khóa\|curated:<slug>>` | `listTemplates({ source_type: "curated_contract" })` / `getTemplate` | Tìm kiếm hoặc xem chi tiết hợp đồng mẫu chuẩn hóa kèm trường cần điền (placeholders), lưu ý tuân thủ và liên kết tải `.docx` chỉ khi `docx_download_path` khớp `/v1/law/templates/curated:<slug>/docx` gắn với API origin đã ghim |

---

## Khởi chạy nhanh trong 5 phút

### 1. Yêu cầu chuẩn bị

1. **Node.js 22.7+** (hỗ trợ `node:http`, `node:crypto`, `fetch`, `node --test`, `--experimental-strip-types`).
2. **API Key DOS (`dos_sk_...`)** cấp tại **[https://app.dos.ai](https://app.dos.ai)** (xem **[https://luat.app/api-mcp](https://luat.app/api-mcp)**) và **khóa ký webhook Legal Watch** (`DOS_LEGAL_WEBHOOK_SECRET`, tối thiểu 16 ký tự).
3. **Ứng dụng Discord** trên [Discord Developer Portal](https://discord.com/developers/applications):
   - Lấy **Public Key** (64 ký tự hex) → `DISCORD_PUBLIC_KEY`.
   - Cấu hình **Interactions Endpoint URL** → `https://your-domain.example.com/discord/interactions` (Discord sẽ tự động gửi yêu cầu `PING` `type: 1` có ký Ed25519 để xác nhận).
   - Đăng ký lệnh `/luat` (cấu trúc định nghĩa sẵn trong `DISCORD_LUAT_COMMAND_DEFINITION` tại `src/discord.ts`).
   - Tùy chọn tạo **Incoming Webhook** trong kênh Discord (`https://discord.com/api/webhooks/...`) → `DISCORD_WEBHOOK_URL` để nhận cảnh báo Legal Watch.

### 2. Cấu hình biến môi trường

```bash
cd examples/discord-law-bot
cp .env.example .env
```

Thiết lập biến môi trường (không bao giờ commit `.env`):

```bash
export DOS_API_KEY="dos_sk_replace_me"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
export DOS_LEGAL_WEBHOOK_SECRET="whsec_replace_with_at_least_16_chars"
export DISCORD_PUBLIC_KEY="replace_with_64_hex_ed25519_public_key"
export DISCORD_WEBHOOK_URL="https://discord.com/api/webhooks/000000000000000000/replace_with_discord_webhook_token"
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

### 4. Đăng ký lệnh Slash `/luat` (chạy 1 lần)

Bạn có thể dùng ngay `DISCORD_LUAT_COMMAND_DEFINITION` cùng `fetch` tích hợp của Node 22+ (truyền token qua biến môi trường, không lưu vào code):

```bash
DISCORD_APP_ID="<APP_ID>" DISCORD_BOT_TOKEN="<BOT_TOKEN>" node --experimental-strip-types -e '
import { DISCORD_LUAT_COMMAND_DEFINITION } from "./src/discord.ts";
const res = await fetch(`https://discord.com/api/v10/applications/${process.env.DISCORD_APP_ID}/commands`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`,
  },
  body: JSON.stringify(DISCORD_LUAT_COMMAND_DEFINITION),
});
console.log(res.status, await res.text());
'
```

---

## Biến môi trường

| Biến | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|
| `DOS_API_KEY` | Có | — | API key thống nhất của DOS (`dos_sk_...`) |
| `DOS_LAW_BASE_URL` | Không | `https://api.dos.ai/v1/law` | Base URL của DOS Legal Core REST v1 |
| `DOS_LEGAL_WEBHOOK_SECRET` | Có | — | Khóa ký HMAC-SHA256 Legal Watch (tối thiểu 16 ký tự) |
| `DISCORD_PUBLIC_KEY` | Có | — | Ed25519 Public Key của Discord App (64 ký tự hex) |
| `DISCORD_WEBHOOK_URL` | Không | — | URL Discord Webhook hợp lệ (`https://discord.com/api/webhooks/...`) nhận cảnh báo Legal Watch |
| `DISCORD_DEFER_RESPONSE` | Không | `true` | Phản hồi `type: 5` ngay và PATCH `@original` (hoặc gửi ephemeral follow-up khi lỗi) để luôn kịp giới hạn 3 giây của Discord |
| `PORT` | Không | `8080` | Cổng lắng nghe HTTP |
| `HOST` | Không | `0.0.0.0` | Địa chỉ bind HTTP |
| `DISCORD_INTERACTIONS_PATH` | Không | `/discord/interactions` | Đường dẫn nhận Discord HTTP Interactions |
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
