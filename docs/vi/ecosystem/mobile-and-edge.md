# Bộ khởi tạo Di động & Edge Runtime (4 Nền tảng)

Triển khai nhanh tra cứu pháp luật Việt Nam, kiểm tra hiệu lực tại từng thời điểm, tra cứu Án lệ TANDTC, trình duyệt biểu mẫu `.gov.vn` / hợp đồng `.docx`, cổng kiểm tra rủi ro MST/hóa đơn fail-closed và bộ tiếp nhận webhook Legal Watch bằng Web Crypto thuần (`HMAC-SHA256`) trên **React Native / Expo**, **Flutter / Dart 3**, **Cloudflare Workers** và **Deno Deploy**.

Toàn bộ 4 bộ khởi tạo trong [`examples/` trên GitHub](https://github.com/DOS/Luat/tree/main/examples) đều **không phụ thuộc thư viện runtime bên thứ ba**, cấp phép `Apache-2.0`, đi kèm bộ kiểm thử chạy ngoại tuyến và tích hợp sẵn các nguyên tắc bảo mật cùng chuẩn xác pháp lý Việt Nam.

---

## 1. Bảng tổng hợp 4 Nền tảng (`v0.47.0`)

| Nền tảng | Mã nguồn | Runtime / Manifest | Năng lực nổi bật | Lệnh kiểm thử ngoại tuyến |
|---|---|---|---|---|
| **React Native / Expo** | [`examples/react-native-expo`](https://github.com/DOS/Luat/tree/main/examples/react-native-expo) | `@dos.ai/law` (`^0.47.0`), TypeScript | Mobile BFF / Free-tier client, tra cứu HS/FTA & TTHC, chặn cứng khóa `dos_sk_`, bộ lọc `anle.toaan.gov.vn` & `dichvucong.gov.vn`, nhãn VBHN, LRU+TTL cache bỏ qua `degraded` / `no-store`, tệp `adapters/*.example` | `npm --prefix examples/react-native-expo test` |
| **Flutter / Dart 3** | [`examples/flutter-dart`](https://github.com/DOS/Luat/tree/main/examples/flutter-dart) | Dart `>=3.3.0 <4.0.0` stdlib thuần (`pubspec.yaml` `0.47.0`, 0 thư viện ngoài) | Mobile BFF / Free-tier client, tra cứu HS/FTA & TTHC, chặn cứng khóa `dos_sk_`, bộ lọc `anle.toaan.gov.vn` & `dichvucong.gov.vn`, tách biệt VBHN, LRU+TTL cache bỏ qua `degraded` / `no-store`, tệp `adapters/lib/**.example` | `dart analyze examples/flutter-dart && dart run examples/flutter-dart/test/law_mobile_client_test.dart` |
| **Cloudflare Workers** | [`examples/cloudflare-workers`](https://github.com/DOS/Luat/tree/main/examples/cloudflare-workers) | Web Standards thuần (`package.json` `0.47.0`, `dependencies: {}`, 0 import `node:*`) | Các tuyến Edge BFF `/api/law/*` (gồm HS/FTA & TTHC) + `/health`, xác minh webhook `HMAC-SHA256` bằng `crypto.subtle`, replay cache tương thích Cloudflare KV, `wrangler.jsonc` bật sẵn Logs + Traces | `npm --prefix examples/cloudflare-workers test` |
| **Deno Deploy** | [`examples/deno-deploy`](https://github.com/DOS/Luat/tree/main/examples/deno-deploy) | Web Standards thuần (`deno.json` `0.47.0`, `"lock": false`, 0 import `node:*`) | Các tuyến Edge BFF `/api/law/*` (gồm HS/FTA & TTHC) + `/health`, xác minh webhook `HMAC-SHA256` bằng `crypto.subtle`, replay cache tương thích Deno KV, giao diện xem trước chống XSS | `deno check --config examples/deno-deploy/deno.json examples/deno-deploy/src/main.ts examples/deno-deploy/tests/app_test.ts && deno test --config examples/deno-deploy/deno.json --allow-net=127.0.0.1 --no-prompt examples/deno-deploy/tests/app_test.ts` |
| **Zalo Mini App (Tuân thủ Người bán TMĐT VN)** | [`examples/zalo-miniapp-compliance`](https://github.com/DOS/Luat/tree/main/examples/zalo-miniapp-compliance) | Zalo Mini App (`app-config.json` + DOM thuần `public/`, 0 `innerHTML`) + BFF Node.js 20+ ESM (`package.json` `0.47.0`) | Tính thuế nhập khẩu 21 biểu thuế HS/FTA, giấy phép con & độ trễ TTHC DVCQG `#545` (`1.001193`, `1.004602`, `2.002043`), cổng MST & hóa đơn không tiền mặt `5.000.000 VND` Luật `48/2024/QH15`, chặn `dos_sk_` trước HTTP, HTTP `405`/`413` & chống SSRF `redirect: "manual"` | `node --test examples/zalo-miniapp-compliance/test/*.test.mjs tests/zalo-miniapp-compliance.test.mjs` |

---

## 2. Nguyên tắc Bảo mật Mobile BFF (React Native / Expo & Flutter / Dart 3)

> **BẮT BUỘC — TUYỆT ĐỐI KHÔNG nhúng khóa thương mại `dos_sk_...` vào tệp thực thi di động!**
> Gói cài đặt APK/IPA, biến `EXPO_PUBLIC_*`, `app.json` hay cờ `--dart-define` của Flutter đều có thể bị dịch ngược trên thiết bị người dùng. Luôn giữ `DOS_API_KEY` phía máy chủ **Backend-for-Frontend (BFF)** — ví dụ Cloudflare Workers, Deno Deploy hoặc 5 Web Full-Stack Starters — và xác thực ứng dụng di động bằng session token ngắn hạn do BFF cấp (hoặc gọi tuyến Free-tier không cần khóa).

Cả hai bộ khởi tạo di động đều cưỡng chế nguyên tắc này ngay tại runtime **trước khi gửi bất kỳ yêu cầu HTTP nào**:

1. **Lớp chặn khóa `dos_sk_` trước HTTP:** `MobileDosLawClient` (React Native / Expo) và `DosLawMobileClient` (Flutter / Dart 3) lập tức từ chối mọi khóa `dos_sk_...` xuất hiện trong cấu hình khởi tạo, `defaultHeaders`, `baseUrl` hoặc giá trị trả về từ `getSessionToken()` / `sessionTokenProvider`, ném `MobileSecurityError` / `MobileSecurityException` ngay lập tức.
2. **Bộ lọc tên miền Án lệ chính thức (`https://anle.toaan.gov.vn/`):** Mọi liên kết Án lệ TANDTC đều được kiểm tra nghiêm ngặt theo gốc `https://anle.toaan.gov.vn/` (chặn tên miền giả mạo như `anle.toaan.gov.vn.evil.com` và giao thức `http://`) trước khi mở trình duyệt ngoài.
3. **Tách biệt Văn bản hợp nhất (VBHN):** Văn bản hợp nhất (*VBHN*) được nhận diện rõ ràng và hiển thị dưới dạng nhãn tham khảo biên tập, không đánh đồng với văn bản quy phạm pháp luật sửa đổi có hiệu lực thi hành.
4. **Bỏ qua bộ nhớ đệm khi `degraded` hoặc `no-store`:** Bộ nhớ đệm LRU + TTL giới hạn dung lượng trên thiết bị **không bao giờ** lưu phản hồi có `degraded: true` hoặc header `Cache-Control: no-store`, đồng thời hiển thị cảnh báo suy giảm rõ ràng.
5. **Tệp Adapter dán trực tiếp:** Sao chép trực tiếp `adapters/*.example` vào dự án Expo (`useDosLawSearch.ts`, `LegalSearchScreen.tsx`, `app.json`) hoặc Flutter (`main.dart`, `legal_search_page.dart`).

---

## 3. Kiến trúc Edge BFF & Webhook thuần Web Crypto (Cloudflare Workers & Deno Deploy)

Cả hai bộ khởi tạo Edge đều chạy hoàn toàn trên chuẩn Fetch + Web Crypto (**0 import `node:*`** trong `src/`, **0 phụ thuộc runtime bên thứ ba**) và cung cấp đầy đủ các tuyến `/api/law/*` chuẩn (bao gồm HS/FTA & TTHC) + `/health`:

| Tuyến API | Phương thức | Hành vi & Cơ chế bảo vệ |
|---|---|---|
| `/health` | `GET` | Điểm kiểm tra tình trạng sống tại Edge (`Cache-Control: no-store`) |
| `/api/law/search` | `GET` | Chuyển tiếp `POST /v1/law/search` với `DOS_API_KEY` phía server, giữ nguyên `EvidencePack` & nhãn VBHN |
| `/api/law/catalog` | `GET` | Kiểm tra từ khóa `q` đã cắt khoảng trắng (`1..160` ký tự; trả HTTP `400` nếu `>160`), gắn `Cache-Control: no-store` khi `degraded: true` |
| `/api/law/effectiveness` | `GET` | Kiểm tra Canonical ELI/AKN URI (`vn/...`) & ngày `as_of`, tách biệt VBHN với văn bản sửa đổi gốc |
| `/api/law/templates` | `GET` | Tra cứu biểu mẫu chính thức `.gov.vn` / `vbpl.vn` / `quochoi.vn` và chuyển tiếp tải `.docx` (kiểm tra magic bytes `PK\x03\x04`) |
| `/api/law/risk` | `POST` | Kiểm tra MST Việt Nam (`10` hoặc `13` chữ số), cưỡng chế trạng thái fail-closed `HOLD` / `ALLOW_WITH_DOSSIER` / `PASS` |
| `/api/law/hs-codes` (+ `/:code`, `/calculate`) | `GET` / `POST` | Chuẩn hóa Mã HS 2/4/6/8 số, kiểm tra 21 biểu thuế FTA & CIF, gắn `Cache-Control: no-store` cùng khuyến cáo miễn trừ tư vấn pháp lý/thuế song ngữ |
| `/api/law/procedures` (+ `/:codeOrSlug`) | `GET` | Cưỡng chế `page_size <= 50` và cú pháp `ProcedureCodeOrSlug`, lọc URL `https://dichvucong.gov.vn/`, hiển thị cảnh báo độ trễ căn cứ pháp lý & miễn trừ song ngữ |
| `/api/law/webhooks/legal-watch` | `POST` | Xác minh `HMAC-SHA256` hằng thời gian bằng Web Crypto thuần (`crypto.subtle`) trên raw body, giới hạn streaming `1 MiB`, chống phát lại qua `LEGAL_WATCH_REPLAY_KV` / Deno KV |

### Giám sát Cloudflare Workers (`wrangler.jsonc`)

`examples/cloudflare-workers/wrangler.jsonc` được cấu hình sẵn cho môi trường production:

- Khai báo `"compatibility_date"` và `"vars": { "DOS_LAW_BASE_URL": "https://api.dos.ai/v1/law" }`.
- Bật đồng thời **Workers Logs** (`"observability": { "enabled": true, "head_sampling_rate": 1 }`) và **Workers Traces** (`"traces": { "enabled": true, "head_sampling_rate": 0.1 }`).
- Ghi log JSON có cấu trúc kèm `requestId` (`crypto.randomUUID()`), tự động ẩn `dos_sk_...`, `Authorization` và `X-API-Key`.
- Nạp bí mật riêng qua `wrangler secret put DOS_API_KEY` và `wrangler secret put DOS_LAW_WEBHOOK_SECRET` (không bao giờ lưu khóa trong `wrangler.jsonc`).

### Deno Deploy Edge BFF không cần cấu hình phức tạp (`deno.json`)

- Dùng `"lock": false` và không khai báo thư viện ngoài trong `imports` để khởi động lạnh tức thì và kiểm thử ngoại tuyến sạch sẽ trong CI.
- Dùng `crypto.subtle` thuần chuẩn Web Crypto để xác minh `HMAC-SHA256` và giới hạn thân yêu cầu `1 MiB` theo luồng mà không cần `node:crypto` hay `node:buffer`.
- Gắn đầy đủ `Content-Security-Policy`, `X-Content-Type-Options: nosniff` và `Cache-Control: no-store` trên phản hồi suy giảm hoặc lỗi.

---

## Tài liệu liên quan

- [5 Bộ khởi tạo Web Full-Stack (Next.js, Nuxt, SvelteKit, FastAPI, Django)](./web-starters.md)
- [7 SDK chính thức & CLI `dos-law-check`](./sdks.md)
- [REST API v1 & OpenAPI 3.1.0](./rest-api-v1.md)
- [Xác thực & Bảo mật Webhook (`HMAC-SHA256`)](../authentication.md)
- [Giám sát Production, OpenTelemetry & SLO](../observability.md)
