# Bộ khởi tạo Full-Stack Nuxt 3/4 Nitro cho DOS Legal API (`@dos.ai/law`)

Bộ khởi tạo full-stack Nuxt 3/4 Nitro chuẩn sản xuất, không phụ thuộc thư viện runtime bên thứ ba, tích hợp [`@dos.ai/law`](../../sdks/typescript) với endpoint `https://api.dos.ai/v1/law`.

[English (README.md)](./README.md)

## Đảm bảo Bảo mật & Kiến trúc

- **Cách ly khóa bí mật phía server**: `DOS_API_KEY` và `DOS_LAW_WEBHOOK_SECRET` chỉ nằm trong `runtimeConfig` phía server của Nuxt (tuyệt đối không đặt trong `runtimeConfig.public`, không lộ ra HTML hay JavaScript trình duyệt).
- **Không phụ thuộc runtime bên thứ ba**: Lõi chuẩn Web `Request -> Response` trong `src/` chạy trực tiếp trên Node.js `>=22.7.0` với `--experimental-strip-types` và gắn mượt mà vào Nuxt 3/4 Nitro qua các adapter mẫu trong `adapters/`.
- **Kiểm tra nghiêm ngặt URL upstream**: `DOS_LAW_BASE_URL` chỉ chấp nhận `https://` hoặc `http://` loopback cục bộ (`127.0.0.1`, `localhost`, `[::1]`), chặn hoàn toàn hostname ngoài loopback và thông tin đăng nhập nhúng trong URL.
- **Ẩn bí mật khi xử lý lỗi**: Mọi lỗi trả về đều tự động che `dos_sk_...`, `Authorization` và `X-API-Key` trước khi gửi về client.
- **Tăng cường bảo mật HTTP & giao diện**: Thiết lập `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Content-Security-Policy`, escape XSS toàn bộ HTML và đặt `Cache-Control: no-store` cho phản hồi danh mục ở chế độ suy giảm (`degraded: true`), tra cứu rủi ro doanh nghiệp và webhook.

## 6 Route Phía Server

| Phương thức & Đường dẫn | Hàm SDK | Điểm nổi bật |
| --- | --- | --- |
| `GET /api/law/search?q=&domain=&as_of=&limit=` | `searchLaws` | Trả về trích dẫn `EvidencePack` kèm cờ nhận diện Văn bản hợp nhất (VBHN) |
| `GET /api/law/catalog?q=&domain=&limit=&offset=` | `browseCatalog` | Từ chối `q` sau khi trim vượt quá 160 ký tự với HTTP `400` **trước** khi gọi upstream; tự đặt `Cache-Control: no-store` + cảnh báo khi `degraded: true` |
| `GET /api/law/effectiveness?uri=&as_of=` | `checkEffectiveness` | Kiểm tra URI chuẩn ELI/AKN trước khi gọi upstream và gắn nhãn tham khảo biên tập cho VBHN (`vn/vbhn/...`) |
| `GET /api/law/templates?q=&category=&docx=` | `listTemplates` | Lọc biểu mẫu hỗ trợ `.docx` và cung cấp đường dẫn tải qua server `docx_export_url` |
| `GET /api/law/templates/:id` & `:id/docx` | `getTemplate`, `downloadTemplateDocx` | Xem chi tiết biểu mẫu và tải file `.docx` qua server mà không lộ `DOS_API_KEY` |
| `POST /api/law/risk` | `checkBusinessRisk` / `checkInvoiceVendorRisk` | Kiểm tra MST Việt Nam (`10`, `10-3` hoặc `12` số); xử lý gọn `401`/`402`/`503` và che khóa bí mật |
| `POST /api/law/webhooks/legal-watch` | `verifyWebhookSignature` | Xác thực HMAC-SHA256 trên raw body (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature`), giới hạn 1 MiB (`413`), bộ nhớ đệm chống phát lại có TTL giới hạn (`200 { ok: true, duplicate: true, processed: false }`) |

## Chạy nhanh (Preview Server độc lập)

1. Sao chép `.env.example` sang `.env` và điền thông tin:

```bash
cp .env.example .env
```

2. Build SDK `@dos.ai/law` cục bộ (khi chạy trong monorepo `DOS/Luat`):

```bash
pnpm --dir ../../sdks/typescript install --frozen-lockfile
pnpm --dir ../../sdks/typescript run build
```

3. Chạy kiểm tra kiểu TypeScript và bộ test tích hợp loopback:

```bash
pnpm --dir ../../sdks/typescript exec tsc --noEmit -p ../../examples/nuxt-app/tsconfig.json
node --experimental-strip-types --test tests/*.test.ts
```

4. Khởi chạy server xem trước cục bộ:

```bash
DOS_API_KEY=dos_sk_replace_me \
DOS_LAW_WEBHOOK_SECRET=replace_me_with_at_least_16_chars \
npm run start:preview
```

Sau đó mở trình duyệt tại `http://127.0.0.1:3000/`.

## Tích hợp vào dự án Nuxt 3 / Nuxt 4

Sao chép các file mẫu `.example` vào dự án Nuxt của bạn:

1. `adapters/nuxt.config.ts.example` -> `nuxt.config.ts` (giữ `dosApiKey` và `dosLawWebhookSecret` ở cấp gốc `runtimeConfig`, tuyệt đối không đặt trong `runtimeConfig.public`).
2. `adapters/server/api/law/[...path].ts.example` -> `server/api/law/[...path].ts` (sử dụng `readRawBody(event, false)` để giữ nguyên byte gốc phục vụ xác thực chữ ký HMAC-SHA256).
3. `adapters/pages/index.vue.example` -> `pages/index.vue` (dùng `useFetch` / `$fetch` gọi `/api/law/*`, hiển thị nhãn VBHN và cảnh báo chế độ suy giảm).
4. Sao chép `src/*.ts` vào dự án và cài đặt `@dos.ai/law` (`^0.40.0`).
