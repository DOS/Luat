# Bộ khởi tạo Ứng dụng Web Full-Stack (5 Framework)

Xây dựng nhanh cổng tra cứu pháp luật Việt Nam, bảng theo dõi hiệu lực tại từng thời điểm, trình duyệt biểu mẫu `.gov.vn` / hợp đồng `.docx`, công cụ kiểm tra rủi ro MST/hóa đơn theo cơ chế fail-closed và bộ tiếp nhận webhook Legal Watch `HMAC-SHA256` trên **5 framework web full-stack phổ biến nhất**.

Toàn bộ 5 bộ khởi tạo trong [`examples/` trên GitHub](https://github.com/DOS/Luat/tree/main/examples) đều **không phụ thuộc thư viện runtime bên thứ ba**, cấp phép `Apache-2.0`, đi kèm máy chủ xem trước (preview server) + bộ kiểm thử ngoại tuyến và các tệp `adapters/*.example` sẵn sàng dán vào dự án thực tế.

---

## 1. Bảng tổng hợp 5 Framework (`v0.41.0`)

| Framework | Mã nguồn | SDK chính thức | Tệp Adapter dán trực tiếp (`adapters/*.example`) | Lệnh kiểm thử ngoại tuyến |
|---|---|---|---|---|
| **Next.js App Router** | [`examples/nextjs-app`](https://github.com/DOS/Luat/tree/main/examples/nextjs-app) | `@dos.ai/law` (`^0.41.0`) | `adapters/app/api/law/[...path]/route.ts.example`, `adapters/app/page.tsx.example`, `adapters/next.config.ts.example` | `npm --prefix examples/nextjs-app test` |
| **Nuxt 3 / 4 (Nitro)** | [`examples/nuxt-app`](https://github.com/DOS/Luat/tree/main/examples/nuxt-app) | `@dos.ai/law` (`^0.41.0`) | `adapters/server/api/law/[...path].ts.example`, `adapters/pages/index.vue.example`, `adapters/nuxt.config.ts.example` | `npm --prefix examples/nuxt-app test` |
| **SvelteKit 2** | [`examples/sveltekit-app`](https://github.com/DOS/Luat/tree/main/examples/sveltekit-app) | `@dos.ai/law` (`^0.41.0`) | `adapters/src/routes/api/law/[...path]/+server.ts.example`, `adapters/src/routes/+page.server.ts.example`, `adapters/src/routes/+page.svelte.example`, `adapters/svelte.config.js.example` | `npm --prefix examples/sveltekit-app test` |
| **FastAPI** | [`examples/fastapi-app`](https://github.com/DOS/Luat/tree/main/examples/fastapi-app) | `dos-law` (`>=0.41.0`) | `adapters/main.py.example` | `PYTHONPATH=sdks/python/src python3 -B -W error -m unittest discover -s examples/fastapi-app -v` |
| **Django 5** | [`examples/django-app`](https://github.com/DOS/Luat/tree/main/examples/django-app) | `dos-law` (`>=0.41.0`) | `adapters/views.py.example`, `adapters/urls.py.example`, `adapters/settings_snippet.py.example`, `adapters/templates/law/index.html.example` | `PYTHONPATH=sdks/python/src python3 -B -W error -m unittest discover -s examples/django-app -v` |

---

## 2. Các Tuyến API Máy chủ Chuẩn (Đồng bộ 100% trên cả 5 Framework)

Cả 5 bộ khởi tạo đều cung cấp cùng một bề mặt tuyến phía máy chủ (bao gồm Mã HS/FTA & Thủ tục hành chính TTHC) để trình duyệt không bao giờ gọi trực tiếp `https://api.dos.ai/v1/law` hoặc lộ khóa bí mật:

| Tuyến API | Phương thức | Tuyến Gateway Upstream | Cơ chế bảo vệ bắt buộc |
|---|---|---|---|
| `/api/law/search` | `GET` | `POST /v1/law/search` | Đọc `DOS_API_KEY` chỉ trên máy chủ, kiểm tra đầu vào, giữ nguyên trích dẫn `EvidencePack`, gắn huy hiệu VBHN |
| `/api/law/catalog` | `GET` | `GET /v1/law/catalog` | Cắt khoảng trắng `q` (`1..160` ký tự; trả HTTP `400` trước khi gọi HTTP nếu `>160`), gắn `Cache-Control: no-store` + biểu ngữ cảnh báo khi `degraded: true`, đánh dấu VBHN |
| `/api/law/effectiveness` | `GET` | `GET /v1/law/effectiveness` | Kiểm tra Canonical ELI/AKN URI (`vn/...`) & ngày `as_of`, tách bạch **VBHN** (*Văn bản hợp nhất*) với văn bản sửa đổi có hiệu lực thi hành |
| `/api/law/templates` | `GET` | `GET /v1/law/templates` (+ `/:id` & `/:id/docx`) | Lọc URL chính thức `.gov.vn` / `vbpl.vn` / `quochoi.vn` và chuyển tiếp tải `.docx` (`curated:<slug>`) kèm kiểm tra magic bytes `PK\x03\x04` |
| `/api/law/risk` | `POST` | `POST /v1/law/risk/lookup` & `POST /v1/law/risk/invoice-check` | Kiểm tra MST Việt Nam (`10` hoặc `13` chữ số), hiển thị trạng thái fail-closed `HOLD` / `ALLOW_WITH_DOSSIER` (`issued_before_notice`) / `PASS` |
| `/api/law/hs-codes` (+ `/:code`, `/calculate`) | `GET` / `POST` | `GET /v1/law/hs-codes`, `GET /v1/law/hs-codes/{code}`, `POST /v1/law/hs-codes/calculate` | Chuẩn hóa Mã HS 2/4/6/8 số, kiểm tra 21 biểu thuế FTA & trị giá CIF, gắn `Cache-Control: no-store` cùng khuyến cáo miễn trừ tư vấn pháp lý/thuế song ngữ |
| `/api/law/procedures` (+ `/:codeOrSlug`) | `GET` | `GET /v1/law/procedures`, `GET /v1/law/procedures/{codeOrSlug}` | Cưỡng chế `page_size <= 50` và cú pháp `ProcedureCodeOrSlug`, lọc URL `https://dichvucong.gov.vn/`, hiển thị cảnh báo độ trễ căn cứ pháp lý & miễn trừ song ngữ |
| `/api/law/webhooks/legal-watch` | `POST` | Webhook Legal Watch gửi đến | Xác minh chữ ký `HMAC-SHA256` hằng thời gian trên raw body (`DOS_LEGAL_WEBHOOK_SECRET`), giới hạn `1 MiB`, chống phát lại bằng bộ đệm TTL giới hạn theo `X-DOS-Legal-Delivery-Id` |

---

## 3. Nguyên tắc Bảo mật & Chuẩn xác Pháp lý Tích hợp Sẵn

1. **Khóa `DOS_API_KEY` chỉ nằm phía máy chủ:** `DOS_API_KEY` và `DOS_LEGAL_WEBHOOK_SECRET` chỉ được đọc trong route handler phía máy chủ — tuyệt đối không đưa vào `NEXT_PUBLIC_*`, `NUXT_PUBLIC_*`, `PUBLIC_*` hay HTML trả về trình duyệt.
2. **Xác minh `HMAC-SHA256` trên raw body + Replay Cache giới hạn:** Tuyến `POST /api/law/webhooks/legal-watch` kiểm tra chính xác chuỗi byte gốc bằng `verifyWebhookSignature` (`@dos.ai/law`) hoặc `verify_webhook_signature` (`dos-law`) trước khi phân tích JSON, kết hợp `WebhookReplayCache` giới hạn dung lượng & TTL để chặn gửi lặp.
3. **Bảo vệ kết quả danh mục suy giảm (`Cache-Control: no-store`):** Khi `GET /v1/law/catalog` trả về `degraded: true`, mọi bộ khởi tạo tự động gắn header `Cache-Control: no-store` và hiển thị cảnh báo rõ ràng để CDN/trình duyệt không lưu đệm kết quả thiếu.
4. **Tách biệt Văn bản hợp nhất (VBHN):** Kiểm tra `isConsolidatedLegalDocRef` / `is_consolidated_legal_doc_ref` và gắn nhãn cảnh báo **VBHN** (*Văn bản hợp nhất chỉ mang tính tham khảo biên tập; cần đối chiếu văn bản sửa đổi gốc*).
5. **Giao diện chống XSS & Header bảo mật nghiêm ngặt:** Mọi chuỗi đầu ra đều được escape an toàn và đính kèm `Content-Security-Policy` cùng `X-Content-Type-Options: nosniff` trên toàn bộ phản hồi HTML và JSON.

---

## 4. Chạy thử Cục bộ (Không cần cài đặt thư viện ngoài)

```bash
# Nhóm TypeScript (Next.js, Nuxt, SvelteKit) — build @dos.ai/law một lần trước
(cd sdks/typescript && pnpm install && pnpm run build)
DOS_API_KEY="dos_sk_..." npm --prefix examples/nextjs-app run start:preview
DOS_API_KEY="dos_sk_..." npm --prefix examples/nuxt-app run start:preview
DOS_API_KEY="dos_sk_..." npm --prefix examples/sveltekit-app run start:preview

# Nhóm Python (FastAPI, Django 5) — thuần Python 3.11+ stdlib
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/fastapi-app/preview_server.py
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/django-app/preview_server.py
```

Để đưa vào dự án Next.js, Nuxt, SvelteKit, FastAPI hoặc Django 5 hiện có, chỉ cần cài `@dos.ai/law` (`^0.41.0`) hoặc `dos-law` (`>=0.41.0`) rồi sao chép các tệp trong `adapters/*.example` theo hướng dẫn tại `README.vi.md` của từng bộ khởi tạo.

---

## Tài liệu liên quan

- [7 SDK chính thức & CLI `dos-law-check`](./sdks.md)
- [REST API v1 & OpenAPI 3.1.0](./rest-api-v1.md)
- [Xác thực & Bảo mật Webhook (`HMAC-SHA256`)](../authentication.md)
- [ERP Việt Nam, 5 Chat Bot, Enterprise Starters & IDE](./erp-bots-ide.md)
