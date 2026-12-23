# Deno Deploy Edge BFF & Legal Watch Webhook Starter

[English](./README.md)

Mẫu khởi tạo **Deno Deploy Edge BFF & Legal Watch Webhook Gateway** chuẩn sản xuất, **không dùng thư viện runtime bên thứ ba**, xây dựng hoàn toàn bằng **Deno 2 & Web-Standard APIs** (`Deno.serve`, `Request`, `Response`, `fetch`, `crypto.subtle`, `crypto.randomUUID()`, `ReadableStream`) — **không import `node:*`** và **không tạo `deno.lock`**.

## Kiến trúc

- **Lõi Web-Standard thuần (`src/`)**:
  - `src/handler.ts`: Bộ định tuyến Edge BFF (`handleLawRequest`) kiểm tra nghiêm ngặt `DOS_LAW_BASE_URL` (chỉ `https://` hoặc loopback), ẩn bí mật (`redactSecrets`), nhận diện văn bản hợp nhất VBHN (`isConsolidatedLegalDocRef`), kiểm tra URI chuẩn ELI/AKN và ghi log JSON có cấu trúc kèm `X-Request-Id` (`crypto.randomUUID()`).
  - `src/webhook.ts`: Xác thực chữ ký HMAC-SHA256 bằng Web Crypto thuần (`crypto.subtle`) với so sánh byte hằng thời gian (XOR), kiểm tra độ lệch thời gian `X-DOS-Legal-Timestamp` (±300 giây), đọc luồng giới hạn 1 MiB trước khi đệm (`413`), và giao diện `ReplayStore` tương thích Deno KV (`createDenoKvReplayStore` + bộ đệm `InMemoryReplayStore` có TTL & rollback khi handler lỗi).
  - `src/ui.ts`: Giao diện HTML tối giản phía máy chủ (`GET /`) thoát HTML chống XSS, kèm `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, nhãn cảnh báo VBHN và biểu ngữ chế độ suy giảm (`degraded`).
  - `src/main.ts`: Điểm khởi chạy cho Deno Deploy & chạy cục bộ với `Deno.serve` (chỉ khởi động khi `import.meta.main`).
- **Bí mật chỉ ở phía máy chủ**: `DOS_API_KEY` và `DOS_LAW_WEBHOOK_SECRET` luôn nằm trên máy chủ edge, không bao giờ lộ ra trình duyệt.

## Các tuyến API đã triển khai

| Phương thức & Đường dẫn | Điểm nổi bật |
| --- | --- |
| `GET /` | Bảng điều khiển HTML chống XSS kèm CSP chặt chẽ, `X-Content-Type-Options: nosniff`, nhãn VBHN và biểu ngữ `degraded` |
| `GET /health` | Kiểm tra sức khỏe dịch vụ (runtime, phiên bản, trạng thái cấu hình dạng boolean — không lộ bí mật) |
| `GET /api/law/search?q=&domain=&as_of=` | Gọi `POST /v1/law/search` và gắn cờ `is_vbhn` cho từng trích dẫn |
| `GET /api/law/catalog?q=&domain=&limit=&offset=` | Từ chối `q` đã cắt khoảng trắng dài > 160 ký tự với mã `400` **trước** khi gọi upstream; đặt `Cache-Control: no-store` + `warning` khi `degraded === true` |
| `GET /api/law/effectiveness?uri=&as_of=` | Kiểm tra URI chuẩn ELI/AKN và gắn nhãn biên tập VBHN (`editorial_badge`) qua `isConsolidatedLegalDocRef` |
| `GET /api/law/templates?q=&category=&docx=` & `GET /api/law/templates/:id` | Lọc biểu mẫu `.docx`, xem chi tiết và tải tệp nhị phân `.docx` (`?docx=1` hoặc `/docx`) |
| `POST /api/law/risk` | Kiểm tra MST Việt Nam (`tax_code`), hỗ trợ tra cứu rủi ro doanh nghiệp & hóa đơn nhà cung cấp, ánh xạ sạch `401`/`402`/`503` không rò rỉ khóa |
| `GET /api/law/hs-codes` & `GET /api/law/hs-codes/:code` | Tra cứu mã HS và thuế suất MFN/FTA có kiểm tra trước HTTP, `Cache-Control: no-store` khi `degraded === true`, kèm miễn trừ trách nhiệm EN/VI |
| `POST /api/law/hs-codes/calculate` | Ước tính thuế nhập khẩu, TTĐB, GTGT và tổng chi phí (`Cache-Control: no-store`, giới hạn body 64 KiB, miễn trừ trách nhiệm hải quan EN/VI) |
| `GET /api/law/procedures` & `GET /api/law/procedures/:codeOrSlug` | Tra cứu Thủ tục hành chính (TTHC) với danh sách trắng tên miền `https://dichvucong.gov.vn/`, `Cache-Control: no-store` khi `degraded === true`, và miễn trừ trách nhiệm EN/VI |
| `POST /api/law/webhooks/legal-watch` | Giới hạn luồng 1 MiB (`413`), xác thực Web Crypto HMAC-SHA256 (`401` khi sai/hết hạn), chống phát lại idempotent (`200 { ok: true, duplicate: true, processed: false }`) có rollback khi lỗi xử lý |

> **Miễn trừ trách nhiệm (Không phải tư vấn chuyên môn):** Thông tin ước tính thuế suất HS/FTA và tóm tắt thủ tục hành chính (TTHC) do Edge BFF trả về chỉ mang tính tham khảo, không phải tư vấn pháp lý chính thức hay thông báo xác định trước mã số hải quan. Luôn đối chiếu Biểu thuế hiện hành, quy tắc xuất xứ C/O và yêu cầu TTHC mới nhất tại `https://dichvucong.gov.vn/`.

## Chạy nhanh (Không cần cài gói bên thứ ba)

Yêu cầu **Deno >= 2.0**.

```bash
# 1. Sao chép tệp biến môi trường mẫu
cp examples/deno-deploy/.env.example examples/deno-deploy/.env
# Thay dos_sk_replace_me và replace_me bằng khóa máy chủ của bạn

# 2. Kiểm tra kiểu TypeScript (strict, không tạo deno.lock)
deno check --config examples/deno-deploy/deno.json \
  examples/deno-deploy/src/main.ts \
  examples/deno-deploy/tests/app_test.ts

# 3. Chạy bộ kiểm thử gốc Deno trên loopback mock (0 kết nối mạng ngoài)
deno test --config examples/deno-deploy/deno.json \
  --allow-net=127.0.0.1 --no-prompt \
  examples/deno-deploy/tests/app_test.ts

# 4. Chạy máy chủ cục bộ tại http://127.0.0.1:8000
cd examples/deno-deploy
DOS_API_KEY=dos_sk_replace_me DOS_LAW_WEBHOOK_SECRET=replace_me deno task dev
```

## Triển khai lên Deno Deploy (kèm tùy chọn Deno KV Replay Store)

1. Trỏ entrypoint của dự án Deno Deploy tới `examples/deno-deploy/src/main.ts`.
2. Cấu hình biến môi trường trên Deno Deploy:
   - `DOS_API_KEY` (khóa API phía máy chủ của DOS Legal AI)
   - `DOS_LAW_BASE_URL=https://api.dos.ai/v1/law`
   - `DOS_LAW_WEBHOOK_SECRET` (khóa bí mật ký webhook Legal Watch, >= 16 ký tự)
3. Để chống phát lại đồng bộ giữa nhiều edge isolate, truyền `createDenoKvReplayStore(await Deno.openKv())` vào tùy chọn `replayStore` của `createFetchHandler`.

## Cam kết bảo mật

- **Kiểm tra Base URL nghiêm ngặt**: `validateLawBaseUrl` chỉ cho phép `https://` hoặc loopback `http://127.0.0.1`, `http://localhost`, `http://[::1]` (không chứa thông tin đăng nhập, query/hash hay HTTP thuần ra ngoài).
- **Ẩn bí mật tự động**: `redactSecrets` xóa sạch `dos_sk_...`, token `Bearer`/`Basic`, `Authorization` và `X-API-Key` khỏi thông báo lỗi.
- **Toàn vẹn Webhook**: Giới hạn thân yêu cầu ở 1 MiB theo luồng trước khi đệm, xác thực HMAC-SHA256 thuần Web Crypto so sánh hằng thời gian và kiểm tra sai lệch thời gian ±300 giây.
- **Trước khi đưa lên sản xuất**: Bảo vệ các tuyến `/api/law/*` (ngoại trừ `/api/law/webhooks/legal-watch` đã xác thực HMAC) bằng cơ chế xác thực phiên và giới hạn tốc độ của ứng dụng để tránh lạm dụng `DOS_API_KEY`.
