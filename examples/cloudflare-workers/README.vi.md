# Cloudflare Workers Edge BFF & Cổng Webhook Legal Watch

Mẫu **Cloudflare Workers** Edge BFF (Backend-for-Frontend) và cổng nhận webhook **Legal Watch** không phụ thuộc thư viện bên thứ ba, thuần chuẩn Web cho **DOS Legal Core API** (`https://api.dos.ai/v1/law`).

> Tài liệu tiếng Anh: [README.md](./README.md)

## Vì sao nên dùng Edge BFF cho Web & Mobile?

Ứng dụng trình duyệt (SPA) và ứng dụng di động (React Native, Flutter, iOS, Android) tuyệt đối không được nhúng `DOS_API_KEY` hay `DOS_LAW_WEBHOOK_SECRET` vào mã phía client. Triển khai Worker này trên mạng biên của Cloudflare mang lại lớp HTTPS BFF độ trễ thấp:

- Giữ `DOS_API_KEY` và `DOS_LAW_WEBHOOK_SECRET` hoàn toàn trong **Wrangler Secrets** (không bao giờ lưu cứng trong `wrangler.jsonc` hoặc ứng dụng client).
- **Không dùng dependency runtime bên thứ ba** và **không import `node:*`** trong `src/` — chỉ sử dụng Web-Standard API (`fetch`, `Request`, `Response`, `URL`, `ReadableStream`, `crypto.subtle`, `crypto.randomUUID()`).
- Bật sẵn **Workers Logs** và **Workers Traces** (`observability.enabled: true` và `observability.traces.enabled: true`) kèm log JSON có cấu trúc và tự động che giấu secret.

## Danh sách Route

| Phương thức & Đường dẫn | Mô tả |
| --- | --- |
| `GET /health` | Kiểm tra trạng thái Worker, phiên bản hoạt động (`0.41.0`) và trạng thái kho chống replay (`kv` hoặc `memory`). |
| `GET /api/law/search?q=&domain=&as_of=` | Tra cứu pháp luật Việt Nam, trả về trích dẫn `EvidencePack` kèm nhãn cảnh báo **VBHN** (`isConsolidatedLegalDocRef`). |
| `GET /api/law/catalog?q=&domain=&limit=&offset=` | Duyệt danh mục văn bản, kiểm tra độ dài `q.trim().length <= 160` trước khi gọi upstream (`400`) và xử lý chế độ `degraded: true` (`Cache-Control: no-store` + cảnh báo). |
| `GET /api/law/effectiveness?uri=&as_of=` | Xác thực URI chuẩn ELI/AKN và kiểm tra hiệu lực tại thời điểm, gắn nhãn hợp nhất **VBHN**. |
| `GET /api/law/templates?q=&category=&docx=` | Tìm kiếm biểu mẫu pháp lý, hỗ trợ lọc định dạng `.docx`. |
| `GET /api/law/templates/:id` & `/docx` | Xem chi tiết biểu mẫu và xuất tệp `.docx` theo cơ chế stream trực tiếp `response.body` (không đệm toàn bộ tệp vào bộ nhớ Worker). |
| `POST /api/law/risk` | Tra cứu rủi ro doanh nghiệp (`/risk/lookup`) và kiểm tra rủi ro hóa đơn (`/risk/invoice-check`) bằng `env.DOS_API_KEY` phía máy chủ, xử lý sạch mã lỗi `401` / `402` / `503`. |
| `GET /api/law/hs-codes` & `GET /api/law/hs-codes/:code` | Tra cứu mã HS và thuế suất MFN/FTA, kiểm tra mã HS/chương/hiệp định trước HTTP, đặt `Cache-Control: no-store` khi `degraded: true`, kèm miễn trừ trách nhiệm EN/VI. |
| `POST /api/law/hs-codes/calculate` | Ước tính thuế nhập khẩu, TTĐB, GTGT và tổng chi phí nhập khẩu (`Cache-Control: no-store`, giới hạn body 64 KiB, miễn trừ trách nhiệm hải quan EN/VI). |
| `GET /api/law/procedures` & `GET /api/law/procedures/:codeOrSlug` | Tra cứu Thủ tục hành chính (TTHC) với danh sách trắng tên miền `https://dichvucong.gov.vn/`, `Cache-Control: no-store` khi `degraded: true`, và miễn trừ trách nhiệm EN/VI. |
| `POST /api/law/webhooks/legal-watch` | Đọc body dạng stream giới hạn 1 MiB (`413` trước khi đệm), xác thực HMAC-SHA256 thuần Web Crypto (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature`), so sánh XOR hằng thời gian, và chống replay tương thích Cloudflare KV / TTL có rollback khi handler lỗi. |

> **Miễn trừ trách nhiệm (Không phải tư vấn chuyên môn):** Thông tin ước tính thuế suất HS/FTA và tóm tắt thủ tục hành chính (TTHC) do Edge BFF trả về chỉ mang tính tham khảo, không phải tư vấn pháp lý chính thức hay thông báo xác định trước mã số hải quan. Luôn đối chiếu Biểu thuế hiện hành, quy tắc xuất xứ C/O và yêu cầu TTHC mới nhất tại `https://dichvucong.gov.vn/`.

## Phát triển cục bộ (`wrangler dev`)

1. Sao chép `.dev.vars.example` thành `.dev.vars` (không bao giờ commit `.dev.vars` hoặc `.wrangler/`):

   ```bash
   cp .dev.vars.example .dev.vars
   ```

2. Cập nhật `DOS_API_KEY` (từ `https://app.dos.ai`) và `DOS_LAW_WEBHOOK_SECRET` (tối thiểu 16 ký tự) trong `.dev.vars`.
3. Chạy thử cục bộ:

   ```bash
   npx wrangler dev
   ```

## Triển khai Production & Wrangler Secrets

1. Cài đặt secret bằng Wrangler (không ghi secret trong `wrangler.jsonc`):

   ```bash
   npx wrangler secret put DOS_API_KEY
   npx wrangler secret put DOS_LAW_WEBHOOK_SECRET
   # Khuyến nghị: bảo vệ các route BFF /api/law/* khỏi truy cập công khai chưa xác thực
   npx wrangler secret put BFF_CLIENT_TOKEN
   ```

   > **Lưu ý bảo mật:** Nếu không cấu hình `BFF_CLIENT_TOKEN` (gửi qua header `X-BFF-Token` hoặc `Authorization: Bearer <token>`), Cloudflare Access hoặc Workers Rate Limiting, các endpoint `/api/law/*` sẽ mở công khai và có thể tiêu thụ hạn mức `DOS_API_KEY` của bạn.

2. *(Khuyến nghị cho webhook Legal Watch đa isolate)* Tạo KV namespace để chống replay phân tán ở mức best-effort, bỏ comment mục `kv_namespaces` trong `wrangler.jsonc` và đồng bộ kiểu binding:

   ```bash
   npx wrangler kv namespace create LEGAL_WATCH_REPLAY_KV
   npx wrangler types
   ```

   > **Lưu ý nhất quán:** Cloudflare KV nhất quán cuối cùng (eventual consistency) giữa các isolate (mô hình at-least-once). Luôn thiết kế `onWebhookEvent` có tính lũy đẳng (idempotent) theo `deliveryId`, hoặc dùng Durable Object nếu cần khóa nguyên tử tuyệt đối giữa nhiều isolate.

3. Triển khai:

   ```bash
   npx wrangler deploy
   ```

## Giám sát (Workers Logs & Traces)

`wrangler.jsonc` bật đồng thời **Workers Logs** (`observability.enabled: true`, `head_sampling_rate: 1`) và **Workers Traces** (`observability.traces.enabled: true`, `head_sampling_rate: 0.1`). Mọi request đều xuất log JSON có cấu trúc qua `console.log(JSON.stringify(...))` / `console.error(JSON.stringify(...))` kèm `requestId` tạo từ `crypto.randomUUID()`, đồng thời tự động che giấu `dos_sk_...`, `Authorization` và `X-API-Key` trước khi ghi log hoặc trả lỗi.

## Kiểm thử & Kiểm tra kiểu (Typecheck)

Yêu cầu **Node.js >= 22.7.0**. Chạy từ thư mục gốc của kho mã:

```bash
pnpm --dir sdks/typescript exec tsc --noEmit -p ../../examples/cloudflare-workers/tsconfig.json
node --experimental-strip-types --test examples/cloudflare-workers/tests/*.test.ts
```
