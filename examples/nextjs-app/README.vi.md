# Starter Web Full-Stack Next.js App Router (`@dos.ai/law`)

Bộ khởi tạo full-stack chuẩn Web (không phụ thuộc thư viện bên thứ 3 lúc chạy) và mẫu tích hợp sẵn cho **Next.js App Router**, kết nối **DOS Legal Core API** (`https://api.dos.ai/v1/law`) qua SDK TypeScript chính thức `@dos.ai/law`.

> Tài liệu tiếng Anh: [README.md](./README.md)

## Tính năng chính

- **Cách ly API key phía server**: `DOS_API_KEY` chỉ được sử dụng trên server (tuyệt đối không dùng `NEXT_PUBLIC_*` hay lộ ra trình duyệt).
- **6 tuyến API chuẩn Web** trong `src/handlers.ts` (dùng chung cho Next.js App Router `Route Handlers` và máy chủ xem trước cục bộ):
  1. `GET /api/law/search?q=&domain=&as_of=` — Tra cứu pháp luật Việt Nam trả về `EvidencePack` kèm trích dẫn và cờ nhận diện văn bản hợp nhất (VBHN).
  2. `GET /api/law/catalog?q=&domain=&limit=&offset=` — Duyệt danh mục văn bản, kiểm tra `q.trim().length <= 160` trước khi gọi upstream (trả `400` ngay nếu vượt giới hạn) và xử lý chế độ suy giảm `degraded: true` (`Cache-Control: no-store` + cảnh báo).
  3. `GET /api/law/effectiveness?uri=&as_of=` — Xác thực URI chuẩn ELI/AKN và kiểm tra hiệu lực tại thời điểm, hiển thị nhãn biên tập **VBHN** (`isConsolidatedLegalDocRef`).
  4. `GET /api/law/templates?q=&category=&docx=` & `GET /api/law/templates/:id` (& `/docx`) — Tìm kiếm, xem chi tiết biểu mẫu pháp lý và tải file `.docx`.
  5. `POST /api/law/risk` — Tra cứu rủi ro doanh nghiệp (`checkBusinessRisk`) và rủi ro nhà cung cấp hóa đơn (`checkInvoiceVendorRisk`), xử lý rõ ràng các mã lỗi `401` / `402` / `503` mà không rò rỉ bí mật.
  6. `POST /api/law/webhooks/legal-watch` — Xác thực chữ ký HMAC-SHA256 trên raw body qua `verifyWebhookSignature` (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature`), giới hạn thân yêu cầu 1 MiB (`413`) và bộ đệm chống phát lại có TTL (trả về idempotent `200 { ok: true, duplicate: true, processed: false }`).
- **Giao diện xem trước tương tác (`GET /`)**: Thoát ký tự chống XSS nghiêm ngặt, chính sách `Content-Security-Policy` (`script-src 'self'`), `X-Content-Type-Options: nosniff`, nhãn VBHN và thanh cảnh báo `degraded`.
- **Tăng cường bảo mật**:
  - Kiểm tra chặt `DOS_LAW_BASE_URL`: chỉ chấp nhận `https://` hoặc loopback `http://127.0.0.1`, `http://localhost`, `http://[::1]` (chặn `http://` không phải loopback và chống lách qua tên miền giả).
  - Tự động che giấu thông tin nhạy cảm (`dos_sk_...`, `Authorization`, `X-API-Key`) trong thông báo lỗi.

## Chạy nhanh (Máy chủ xem trước cục bộ)

Yêu cầu **Node.js >= 22.7.0**.

```bash
cp .env.example .env
# Điền DOS_API_KEY và DOS_LAW_WEBHOOK_SECRET vào .env
export $(grep -v '^#' .env | xargs)
npm run start:preview
```

Mở `http://127.0.0.1:3000` trên trình duyệt.

## Tích hợp vào dự án Next.js App Router

Cài đặt `@dos.ai/law` trong dự án Next.js 15+ App Router của bạn, sao chép thư mục `src/` vào `lib/dos-law/`, sau đó sao chép các file mẫu trong `adapters/`:

1. `src/` -> `lib/dos-law/` (dùng alias `@/*` mặc định trong `tsconfig.json` của Next.js).
2. `adapters/app/api/law/[...path]/route.ts.example` -> `app/api/law/[...path]/route.ts`
   - Khai báo `export const runtime = "nodejs";` và chuyển tiếp trực tiếp đối tượng `Request` chuẩn Web vào `handleLawRequest` để giữ nguyên raw bytes khi xác thực chữ ký webhook.
3. `adapters/app/page.tsx.example` -> `app/page.tsx`
   - React Server Component tải danh mục văn bản phía server kèm nhãn VBHN và cảnh báo `degraded`.
4. `adapters/next.config.ts.example` -> `next.config.ts`
   - Cấu hình `serverExternalPackages: ["@dos.ai/law"]` và các header bảo mật cơ bản.

## Biến môi trường

| Biến | Bắt buộc | Mặc định | Ghi chú |
| --- | --- | --- | --- |
| `DOS_API_KEY` | Có (cho API) | — | Khóa API phía server từ `https://app.dos.ai` (`dos_sk_...`). Không dùng `NEXT_PUBLIC_*`. |
| `DOS_LAW_BASE_URL` | Không | `https://api.dos.ai/v1/law` | Chỉ chấp nhận `https://` hoặc loopback `http://` (`127.0.0.1`, `localhost`, `[::1]`). |
| `DOS_LAW_WEBHOOK_SECRET` | Có (cho webhook) | — | Khóa bí mật ký HMAC-SHA256 (`>= 16` ký tự). |
| `PORT` | Không | `3000` | Cổng chạy `npm run start:preview`. |

## Kiểm thử & Kiểm tra kiểu TypeScript

Từ thư mục gốc của kho mã (sau khi build `sdks/typescript`):

```bash
pnpm --dir sdks/typescript exec tsc --noEmit -p ../../examples/nextjs-app/tsconfig.json
node --experimental-strip-types --test examples/nextjs-app/tests/*.test.ts
```
