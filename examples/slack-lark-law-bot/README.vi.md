# Bot Slack & Lark/Feishu Trợ Lý Pháp Luật & Cảnh Báo Legal Watch (`@dos.ai/law`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Máy chủ HTTP hợp nhất, không phụ thuộc thư viện ngoài (chỉ dùng `@dos.ai/law` cùng `node:http`, `node:crypto` và `fetch` có sẵn trong Node 22+) hỗ trợ Slack Slash Command, sự kiện bot Lark/Feishu và webhook cảnh báo Legal Watch từ **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** và **[Luat.app](https://luat.app)**.

> **Bảo mật:** Tuyệt đối không ghi trực tiếp `SLACK_SIGNING_SECRET`, `SLACK_WEBHOOK_URL`, `SLACK_BOT_TOKEN`, `LARK_VERIFICATION_TOKEN`, `LARK_ENCRYPT_KEY`, `LARK_APP_SECRET`, `DOS_API_KEY` (`dos_sk_...`) hay `DOS_LEGAL_WEBHOOK_SECRET` vào mã nguồn. Mọi endpoint đều **fail-closed**, đối chiếu chữ ký constant-time (`crypto.timingSafeEqual`), kiểm tra cửa sổ chống phát lại **±5 phút** và giới hạn payload tối đa **1 MiB**.

---

## Tính năng & Đường dẫn HTTP

| Endpoint | Nền tảng / Giao thức | Bảo mật & Khả năng xử lý |
|---|---|---|
| `POST /slack/commands` | Slack Slash Command (`/luat`) | Xác thực `X-Slack-Signature` (`v0=` HMAC-SHA256) + `X-Slack-Request-Timestamp` (±5 phút) constant-time; phản hồi trong 3s qua `response_url` bất đồng bộ (mặc định khi có `response_url`) hoặc Slack Block Kit trực tiếp (`tra`, `danhmuc`, `hieuluc`, `xacminh`, `anle`, `mst`, `hoadon`, `bieumau`, `hopdong`, `help`) |
| `POST /lark/events` | Lark / Feishu Event Subscription | Xác thực `X-Lark-Signature` (`sha256(timestamp + nonce + encryptKey + rawBody)`, chống phát lại ±5 phút khi bật `LARK_ENCRYPT_KEY`) và/hoặc `Verification Token`, hỗ trợ giải mã AES-256-CBC `encrypt`, `url_verification`, chống trùng `event_id` (cả đang xử lý lẫn đã xong) và trả lời Interactive Card cho `im.message.receive_v1` (cần `LARK_APP_ID` + `LARK_APP_SECRET`) |
| `POST /webhooks/dos-law` | DOS Legal Watch Webhooks | Dùng `verifyWebhookSignature` từ `@dos.ai/law` (chống phát lại ±5 phút + idempotent `delivery_id`), chuyển tiếp cảnh báo **Slack Block Kit** và **Lark Interactive Card** cho đủ 5 loại sự kiện |
| `GET /`, `GET /healthz` | Kiểm tra trạng thái | Trả về `200 {"ok":true,"service":"slack-lark-law-bot"}` |

### Các lệnh hỗ trợ (`/luat ...` trên Slack, `/tra` hoặc `/luat ...` trên Lark)

| Lệnh | API sử dụng | Mô tả |
|---|---|---|
| `/luat help` (hoặc `/luat`) | — | Danh sách lệnh, ví dụ nhanh và lưu ý miễn trừ trách nhiệm pháp lý |
| `/luat tra <nội dung>` | `client.searchLaws({ query, limit: 5 })` | Tra cứu pháp luật Việt Nam đa tầng kèm Canonical URI, liên kết `https://luat.app`, nguồn chính thức và trạng thái hiệu lực |
| `/luat danhmuc <từ khóa q> [domain:<slug>] [loai:<doc_type>] [nam:<YYYY>]` | `client.browseCatalog({ q, domain, doc_type, year, as_of_date, limit: 5 })` | Duyệt và lọc danh mục văn bản pháp luật (`GET /v1/law/catalog`) với kiểm tra `q` fail-closed (trim, 1..160 ký tự), hỗ trợ bộ lọc `domain:`, `loai:`, `nam:`, tách bạch Văn bản hợp nhất (VBHN — tham khảo, không có hiệu lực độc lập), lọc URL nguồn chính thức (`*.gov.vn`, `vbpl.vn`, `quochoi.vn`, `chinhphu.vn`) và hiển thị cảnh báo tiếng Việt nổi bật (`Cache-Control: no-store`) khi `degraded === true` |
| `/luat hieuluc <doc_uri> [ngày]` | `checkEffectiveness` (hoặc `verifyCitation` → `checkEffectiveness`) | Kiểm tra hiệu lực tại thời điểm (tùy chọn `YYYY-MM-DD`) theo Canonical URI `vn/...` hoặc số hiệu văn bản (`123/2020/NĐ-CP`) |
| `/luat xacminh <trích dẫn>` | `client.verifyCitation(...)` | Xác minh trích dẫn điều khoản chống bịa đặt (`supported`, `partially_supported`, `contradicted`, `expired`, `not_found`); hỗ trợ `trích dẫn \| nhận định` |
| `/luat anle <từ khóa \| slug>` | `searchCaseLawPrecedents` / `getCaseLawPrecedent` | Tra cứu hoặc xem chi tiết Án lệ TANDTC kèm trạng thái (`active`, `superseded`, `revoked`), liên kết chính thức `https://anle.toaan.gov.vn/` và lưu ý thứ bậc pháp lý |
| `/luat mst <mã số thuế>` | `client.checkBusinessRisk(...)` | Rà soát rủi ro doanh nghiệp / nhà cung cấp theo MST Việt Nam (10 số, 10-3 chi nhánh hoặc 12 số CCCD) kèm nhãn fail-closed `HOLD` / `PASS` và liên kết CQT |
| `/luat hoadon <MST> <YYYY-MM-DD> [loại_hđ] [số_tiền_VND]` | `client.checkInvoiceVendorRisk(...)` | Kiểm tra rủi ro hóa đơn theo thời điểm, bảo toàn `issued_before_notice`, ngưỡng thanh toán Gate 4, danh mục hồ sơ giải trình và nhãn fail-closed `HOLD` / `PASS` |
| `/luat bieumau <từ khóa \| id>` | `client.listTemplates(...)` / `client.getTemplate(...)` | Tra cứu biểu mẫu TTHC & phụ lục pháp lý (`GET /v1/law/templates`) hoặc xem chi tiết theo mã (`proc:...`, `app:...`, `curated:...`), chỉ hiển thị nút/liên kết tải chính thức đã kiểm duyệt thuộc `*.gov.vn`, `vbpl.vn`, `quochoi.vn` (HTTPS, cổng mặc định, không userinfo/ký tự điều khiển) |
| `/luat hopdong <từ khóa \| curated:<slug>>` | `client.listTemplates({ source_type: "curated_contract", ... })` / `client.getTemplate(...)` | Tra cứu hợp đồng mẫu biên soạn sẵn hoặc xem chi tiết `curated:<slug>` kèm trường điền, căn cứ pháp lý, lưu ý tuân thủ và nút tải `.docx` an toàn được xác thực chặt theo `^/v1/law/templates/curated:<slug>/docx$` trên origin API đã ghim |

---

## Khởi chạy nhanh trong 5 phút

### 1. Yêu cầu chuẩn bị

1. **Node.js 22.7+** (hỗ trợ `node:http`, `node:crypto`, `fetch`, `node --test`, `--experimental-strip-types`).
2. **API Key DOS (`dos_sk_...`)** cấp tại **[https://app.dos.ai](https://app.dos.ai)** (xem **[https://luat.app/api-mcp](https://luat.app/api-mcp)**) và **khóa ký webhook Legal Watch** (`DOS_LEGAL_WEBHOOK_SECRET`, tối thiểu 16 ký tự).
3. **Ứng dụng Slack** (Slash Command `/luat` trỏ tới `/slack/commands`, kèm Incoming Webhook URL hoặc Bot Token để nhận cảnh báo Legal Watch).
4. **Ứng dụng Lark / Feishu** (Event Subscription trỏ tới `/lark/events`, khuyến nghị cấu hình `LARK_ENCRYPT_KEY` để bật `X-Lark-Signature` + chống phát lại ±5 phút cùng `LARK_VERIFICATION_TOKEN`; cần `LARK_APP_ID` + `LARK_APP_SECRET` để trả lời `im.message.receive_v1` và/hoặc Custom Bot webhook URL để nhận Interactive Card Legal Watch).

### 2. Cấu hình biến môi trường

```bash
cd examples/slack-lark-law-bot
cp .env.example .env
```

Thiết lập biến môi trường (không bao giờ commit `.env`):

```bash
export DOS_API_KEY="dos_sk_replace_me"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
export DOS_LEGAL_WEBHOOK_SECRET="whsec_replace_with_at_least_16_chars"
export SLACK_SIGNING_SECRET="replace-with-your-slack-signing-secret"
export SLACK_WEBHOOK_URL="https://hooks.slack.com/services/T00000000/B00000000/replace_me"
export LARK_VERIFICATION_TOKEN="replace-with-your-lark-verification-token"
export LARK_BOT_WEBHOOK_URL="https://open.larksuite.com/open-apis/bot/v2/hook/replace-with-webhook-id"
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
| `SLACK_SIGNING_SECRET` | Có | — | Signing Secret của Slack App (`X-Slack-Signature` `v0=`) |
| `SLACK_USE_RESPONSE_URL` | Không | `true` | Phản hồi ngay trong 3s và gửi Block Kit bất đồng bộ tới `response_url` khi có |
| `SLACK_WEBHOOK_URL` | Không | — | Incoming Webhook URL Slack nhận cảnh báo Legal Watch Block Kit |
| `SLACK_BOT_TOKEN` | Không | — | Bot token Slack (`xoxb-...`) dùng kèm `SLACK_ALERT_CHANNEL` |
| `SLACK_ALERT_CHANNEL` | Không | — | ID kênh Slack gửi cảnh báo qua `chat.postMessage` |
| `LARK_VERIFICATION_TOKEN` | Có điều kiện | — | Verification Token của Lark (chế độ chỉ token dùng token + chống trùng `event_id`; khuyến nghị thêm `LARK_ENCRYPT_KEY` để chống phát lại ±5 phút) |
| `LARK_ENCRYPT_KEY` | Có điều kiện | — | Encrypt Key của Lark (khuyến nghị) cho `X-Lark-Signature`, chống phát lại ±5 phút và giải mã AES-256-CBC |
| `LARK_APP_ID` | Không | — | App ID của Lark (cần đi kèm `LARK_APP_SECRET` để trả lời tin nhắn `im.message.receive_v1`) |
| `LARK_APP_SECRET` | Không | — | App Secret của Lark đi kèm `LARK_APP_ID` |
| `LARK_BOT_OPEN_ID` | Không | — | `open_id` của bot để chỉ phản hồi hướng dẫn khi `@bot` trong nhóm |
| `LARK_API_BASE_URL` | Không | `https://open.larksuite.com` | Base URL OpenAPI Lark / Feishu (`https://open.feishu.cn` cho Feishu) |
| `LARK_BOT_WEBHOOK_URL` | Không | — | Custom Bot Webhook URL của Lark nhận Interactive Card Legal Watch |
| `LARK_BOT_WEBHOOK_SECRET` | Không | — | Khóa ký tùy chọn của Lark Custom Bot (`timestamp` + `sign`) |
| `PORT` | Không | `8080` | Cổng lắng nghe HTTP |
| `HOST` | Không | `0.0.0.0` | Địa chỉ bind HTTP |
| `SLACK_COMMANDS_PATH` | Không | `/slack/commands` | Đường dẫn nhận Slash Command Slack |
| `LARK_EVENTS_PATH` | Không | `/lark/events` | Đường dẫn nhận sự kiện Lark/Feishu |
| `DOS_LEGAL_WEBHOOK_PATH` | Không | `/webhooks/dos-law` | Đường dẫn nhận webhook Legal Watch |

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
