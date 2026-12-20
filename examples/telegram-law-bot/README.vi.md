# Bot Telegram Trợ Lý Pháp Luật Việt Nam (`@dos.ai/law`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Mẫu bot Telegram tối giản, không phụ thuộc thư viện ngoài (chỉ dùng `@dos.ai/law` và `fetch` / `node:http` có sẵn của Node 22+), kết nối trực tiếp **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** và **[Luat.app](https://luat.app)**.

> **Bảo mật:** Tuyệt đối không ghi trực tiếp `TELEGRAM_BOT_TOKEN`, `DOS_API_KEY` (`dos_sk_...`) hay `TELEGRAM_WEBHOOK_SECRET` vào mã nguồn. Luôn truyền qua biến môi trường. Bot tự động che (redact) mọi token và API key khỏi nhật ký hệ thống và thông báo lỗi.

---

## Tính năng & Lệnh hỗ trợ

| Lệnh | API sử dụng | Mô tả |
|---|---|---|
| `/start`, `/help` | — | Giới thiệu song ngữ, danh sách lệnh và lưu ý miễn trừ trách nhiệm pháp lý |
| `/tra <nội dung>` | `client.searchLaws({ query, limit: 5 })` | Tra cứu pháp luật Việt Nam có đối chiếu hiệu lực, hiển thị Canonical URI, liên kết `https://luat.app` và nguồn chính thức |
| `/danhmuc <từ khóa> [domain:<slug>] [loai:<loại>] [nam:<YYYY>]` | `client.browseCatalog({ q, domain, doc_type, year, limit: 5 })` | Duyệt & tìm kiếm danh mục văn bản pháp luật (`GET /v1/law/catalog`) với kiểm tra `q` trước khi gọi HTTP (cắt khoảng trắng, 1..160 ký tự), bộ lọc nội tuyến, escape HTML chặt chẽ, tách biệt rõ lưu ý VBHN không có hiệu lực độc lập, chỉ hiển thị URL nguồn chính thức HTTPS (`*.gov.vn`, `vbpl.vn`, `quochoi.vn`, `chinhphu.vn`) và hiện biểu ngữ cảnh báo dữ liệu chưa đầy đủ (`Cache-Control: no-store`) khi `result.degraded === true` |
| `/hieuluc <uri_hoặc_số_hiệu>` | `checkEffectiveness` (hoặc `verifyCitation` → `checkEffectiveness`) | Kiểm tra hiệu lực văn bản theo thời điểm: gọi thẳng nếu nhập URI chuẩn `vn/...`, hoặc tự phân giải số hiệu (vd: `123/2020/NĐ-CP`) rồi kiểm tra hiệu lực; hỗ trợ kèm ngày `YYYY-MM-DD` ở cuối |
| `/xacminh <trích dẫn>` | `client.verifyCitation(...)` | Xác minh trích dẫn điều khoản để chống suy diễn với nhãn kết quả rõ ràng (`supported`, `partially_supported`, `contradicted`, `expired`, `not_found`); hỗ trợ cú pháp `trích dẫn \| nhận định` |
| `/anle <từ khóa \| slug>` | `searchCaseLawPrecedents` / `getCaseLawPrecedent` | Tra cứu Án lệ TANDTC theo từ khóa hoặc xem chi tiết theo slug (vd: `an-le-so-01-2016-al`), hiển thị trạng thái (`active`/`superseded`/`revoked`), liên kết chính thức đã xác thực `https://anle.toaan.gov.vn/` và lưu ý thứ bậc hiệu lực |
| `/mst <mã_số_thuế>` | `client.checkBusinessRisk(...)` | Kiểm tra hợp lệ MST Việt Nam (`10` số, `10-3` chi nhánh hoặc `12` số CCCD hộ kinh doanh) và cảnh báo `CHẶN THANH TOÁN (HOLD)` / `ĐẠT (PASS)` theo nguyên tắc an toàn fail-closed |
| `/hoadon <mst> <YYYY-MM-DD> [loại_hđ] [số_tiền_vnd]` | `client.checkInvoiceVendorRisk(...)` | Kiểm tra rủi ro hóa đơn & nhà cung cấp theo mốc thời gian xuất hóa đơn, bảo toàn trạng thái `issued_before_notice`, hiển thị ngưỡng thanh toán không dùng tiền mặt, danh mục hồ sơ giải trình và kết luận `CHẶN THANH TOÁN (HOLD)` / `ĐẠT (PASS)` fail-closed |
| `/bieumau <từ khóa \| id>` | `client.listTemplates(...)` / `client.getTemplate(id)` | Tra cứu biểu mẫu pháp lý chính thức (`GET /v1/law/templates`) hoặc xem chi tiết theo ID (`GET /v1/law/templates/{id}`), escape HTML chặt chẽ và chỉ hiển thị liên kết `<a href>` HTTPS đã xác thực thuộc `*.gov.vn`, `vbpl.vn`, `quochoi.vn` |
| `/hopdong <từ khóa \| curated:<slug>>` | `client.listTemplates({ q, source_type: "curated_contract" })` / `client.getTemplate(id)` | Tra cứu hợp đồng mẫu biên soạn sẵn (`.docx`) hoặc xem chi tiết theo `curated:<slug>` (9–128 ký tự), hiển thị danh sách trường cần điền (placeholders), lưu ý tuân thủ, căn cứ pháp lý và liên kết tải `.docx` gắn chặt với origin HTTPS của API |

---

## Khởi chạy nhanh trong 5 phút

### 1. Yêu cầu chuẩn bị

1. **Node.js 22+** (có sẵn `fetch`, `node:http`, `node:test`).
2. **Token Bot Telegram** tạo từ [`@BotFather`](https://t.me/BotFather).
3. **API Key DOS (`dos_sk_...`)** cấp tại **[https://app.dos.ai](https://app.dos.ai)** (xem chi tiết tại **[https://luat.app/api-mcp](https://luat.app/api-mcp)**).

### 2. Cấu hình biến môi trường

```bash
cd examples/telegram-law-bot
cp .env.example .env
```

Thiết lập các biến môi trường cần thiết:

```bash
export TELEGRAM_BOT_TOKEN="123456789:replace-with-your-telegram-bot-token"
export DOS_API_KEY="dos_sk_replace_me"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
export BOT_MODE="polling"
```

### 3. Cài đặt & Chạy bot

Khi triển khai độc lập:

```bash
npm install
npm run build
npm start
```

Hoặc chạy trực tiếp ngay trong repo `DOS/Luat` (sau khi build `sdks/typescript`):

```bash
pnpm --dir ../../sdks/typescript install --frozen-lockfile
pnpm --dir ../../sdks/typescript run build
node --experimental-strip-types src/index.ts
```

---

## Chế độ vận hành

### Long Polling (`BOT_MODE=polling`, mặc định)

Phù hợp cho phát triển cục bộ hoặc chạy trên VPS không cần tên miền HTTPS công khai. Dùng `getUpdates` kèm `AbortSignal` để dừng an toàn khi nhận `SIGINT`/`SIGTERM`.

### HTTP Webhook (`BOT_MODE=webhook`)

Phù hợp triển khai production sau reverse proxy HTTPS:

```bash
export BOT_MODE="webhook"
export PORT="8080"
export TELEGRAM_WEBHOOK_PATH="/webhook"
export TELEGRAM_WEBHOOK_SECRET="replace-with-webhook-secret"
npm start
```

Đăng ký webhook với Telegram kèm header bảo mật (`X-Telegram-Bot-Api-Secret-Token` được kiểm tra constant-time, giới hạn payload tối đa 1 MiB):

```bash
curl -sS -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://your-bot-domain.example.com/webhook",
    "secret_token": "'"${TELEGRAM_WEBHOOK_SECRET}"'",
    "allowed_updates": ["message"]
  }'
```

---

## Biến môi trường

| Biến | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Có | — | Token bot do `@BotFather` cấp |
| `DOS_API_KEY` | Có | — | API key thống nhất của DOS (`dos_sk_...`) |
| `DOS_LAW_BASE_URL` | Không | `https://api.dos.ai/v1/law` | Base URL của DOS Legal Core REST v1 |
| `BOT_MODE` | Không | `polling` | `polling` hoặc `webhook` |
| `PORT` | Không | `8080` | Cổng lắng nghe HTTP (`BOT_MODE=webhook`) |
| `HOST` | Không | `0.0.0.0` | Địa chỉ bind HTTP (`BOT_MODE=webhook`) |
| `TELEGRAM_WEBHOOK_PATH` | Không | `/webhook` | Đường dẫn nhận webhook (`BOT_MODE=webhook`) |
| `TELEGRAM_WEBHOOK_SECRET` | Không | — | Giá trị kiểm tra header `X-Telegram-Bot-Api-Secret-Token` |
| `TELEGRAM_POLL_TIMEOUT` | Không | `30` | Thời gian chờ long-polling theo giây (`1..50`) |

---

## Kiểm thử ngoại tuyến (Offline Tests)

Bộ test đơn vị chạy **100% offline** bằng `node:test` với mock client cho Telegram và DOS Law API:

```bash
# Chạy ngay trong repo DOS/Luat bằng TypeScript 7 của workspace
../../sdks/typescript/node_modules/.bin/tsc -p tsconfig.json
node --test dist/test/bot.test.js
```

Hoặc sau khi `npm install` độc lập:

```bash
npm run typecheck
npm test
```
