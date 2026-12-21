# SvelteKit 2 + `@dos.ai/law` — Starter Web Full-Stack

[English](./README.md)

Starter full-stack SvelteKit 2 **không phụ thuộc thư viện runtime bên thứ ba** tích hợp `@dos.ai/law` với API `https://api.dos.ai/v1/law`.

## Kiến trúc

- **Lõi Server chuẩn Web (`src/`)**: Bộ định tuyến thuần Web `Request`/`Response` (`handleLawRequest`), dùng trực tiếp trong `+server.ts` / `+page.server.ts` của SvelteKit 2 hoặc chạy ngay với preview server Node 22+ (`src/preview-server.ts`).
- **Bảo mật khóa API tuyệt đối trên Server**: `DOS_API_KEY` và `DOS_LAW_WEBHOOK_SECRET` chỉ được đọc phía server (`$env/dynamic/private` trong SvelteKit 2 hoặc `process.env` khi chạy preview), không bao giờ gửi xuống trình duyệt hay mã HTML.
- **Adapter SvelteKit 2 sẵn dùng (`adapters/*.example`)**: Bộ file mẫu (`+server.ts`, `+page.server.ts`, `+page.svelte` dùng Svelte 5 runes, và `svelte.config.js`) để copy trực tiếp vào dự án SvelteKit 2.

## 6 Route API Phía Server

| Phương thức & Đường dẫn | Hàm SDK | Điểm nổi bật |
| --- | --- | --- |
| `GET /` | `renderHomePage` | Giao diện HTML tối giản chống XSS, kèm CSP nghiêm ngặt, `X-Content-Type-Options: nosniff`, nhãn VBHN và cảnh báo chế độ suy giảm (`degraded`) |
| `GET /api/law/search?q=&domain=&as_of=` | `searchLaws` | Trả về `EvidencePack` và danh sách trích dẫn kèm cờ nhận diện Văn bản hợp nhất (`is_vbhn`) |
| `GET /api/law/catalog?q=&domain=&limit=&offset=` | `browseCatalog` | Từ chối `q` (sau khi trim) > 160 ký tự với HTTP `400` **trước** khi gọi API; đặt `Cache-Control: no-store` và `warning` khi `degraded === true` |
| `GET /api/law/effectiveness?uri=&as_of=` | `checkEffectiveness` | Kiểm tra URI chuẩn ELI/AKN qua `isValidCanonicalUri` và gắn nhãn biên tập VBHN qua `isConsolidatedLegalDocRef` |
| `GET /api/law/templates?q=&category=&docx=` & `GET /api/law/templates/:id` | `listTemplates`, `getTemplate`, `downloadTemplateDocx` | Hỗ trợ lọc biểu mẫu `.docx`, xem chi tiết và tải file `.docx` (`?docx=1` hoặc `/docx`) |
| `POST /api/law/risk` | `checkBusinessRisk`, `checkInvoiceVendorRisk` | Kiểm tra MST doanh nghiệp & rủi ro hóa đơn theo ngày, xử lý sạch lỗi `401`/`402`/`503` và che giấu khóa bí mật |
| `POST /api/law/webhooks/legal-watch` | `verifyWebhookSignature` | Xác thực HMAC-SHA256 trên raw body, giới hạn 1 MiB (`413`), từ chối chữ ký sai/quá hạn (`401`), bộ đệm chống phát lại có TTL (`200 { ok: true, duplicate: true, processed: false }`) |

## Chạy nhanh (Không cần cài thêm gói bên thứ ba)

Yêu cầu **Node.js >= 22.7.0**.

```bash
# 1. Tạo file biến môi trường mẫu
cp examples/sveltekit-app/.env.example examples/sveltekit-app/.env
# Cập nhật DOS_API_KEY trong .env (giữ giá trị thật ở phía server)

# 2. Chạy bộ kiểm thử loopback mock (không gọi mạng ngoài)
node --experimental-strip-types --test examples/sveltekit-app/tests/*.test.ts

# 3. Kiểm tra kiểu TypeScript 7 (từ thư mục gốc sau khi build sdks/typescript)
pnpm --dir sdks/typescript exec tsc --noEmit -p ../../examples/sveltekit-app/tsconfig.json

# 4. Chạy preview server tại http://127.0.0.1:5173
DOS_API_KEY=dos_sk_replace_me node --experimental-strip-types examples/sveltekit-app/src/preview-server.ts
```

## Tích hợp vào dự án SvelteKit 2 có sẵn

Copy các file trong `adapters/` vào dự án SvelteKit 2 của bạn (bỏ đuôi `.example`) cùng thư mục `src/`:

1. `adapters/src/routes/api/law/[...path]/+server.ts.example` → `src/routes/api/law/[...path]/+server.ts`
2. `adapters/src/routes/+page.server.ts.example` → `src/routes/+page.server.ts`
3. `adapters/src/routes/+page.svelte.example` → `src/routes/+page.svelte`
4. `adapters/svelte.config.js.example` → `svelte.config.js`

Cấu hình `DOS_API_KEY`, `DOS_LAW_BASE_URL=https://api.dos.ai/v1/law` và `DOS_LAW_WEBHOOK_SECRET` trong biến môi trường riêng tư của server.

## Bảo đảm an toàn

- **Kiểm tra URL chặt chẽ**: `validateLawBaseUrl` chỉ cho phép `https://` hoặc loopback cục bộ (`http://127.0.0.1`, `http://localhost`, `http://[::1]`), cấm thông tin đăng nhập nhúng trong URL.
- **Ẩn bí mật tự động**: `redactSecrets` xóa sạch `dos_sk_...`, `Bearer`, `Authorization` và `X-API-Key` trước khi trả về thông báo lỗi.
- **An toàn Webhook**: Xác thực raw body bằng `verifyWebhookSignature` (HMAC-SHA256 chống timing attack), giới hạn 1 MiB và chống phát lại (replay) theo TTL.
- **Chống XSS & Header bảo mật**: Toàn bộ HTML được escape bằng `escapeHtml`, kèm `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` và `Cache-Control: no-store` cho dữ liệu nhạy cảm/suy giảm.
- **Trước khi đưa lên Production**: Bảo vệ các route `/api/law/*` (ngoại trừ `/api/law/webhooks/legal-watch` đã dùng HMAC-SHA256) bằng cơ chế xác thực người dùng và giới hạn tốc độ trong `src/hooks.server.ts` để tránh bị gọi trái phép vào khóa `DOS_API_KEY` phía server.
