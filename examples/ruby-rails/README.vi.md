# Bộ Khởi Tạo Doanh Nghiệp Ruby on Rails & Rack — Tuân Thủ Pháp Lý & Webhook HMAC

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Bộ khởi tạo doanh nghiệp **không phụ thuộc gem ngoài** viết bằng **Ruby 3.2–4.0+ thuần** (`VERSION = "0.50.0"`, giấy phép `Apache-2.0`) dành cho **Ruby on Rails**, **Rack**, **Sinatra** và **Hanami**, tích hợp **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** và **[Luat.app](https://luat.app)** chỉ với thư viện chuẩn của Ruby (không cần Bundler, không cần `webrick`).

> **Miễn trừ trách nhiệm (VI):** Không phải tư vấn pháp lý hoặc thuế. Thông tin chỉ mang tính tham khảo tuân thủ pháp luật Việt Nam — luôn đối chiếu trực tiếp tình trạng MST và hóa đơn điện tử trên `https://hoadondientu.gdt.gov.vn/` cùng Thủ tục hành chính (TTHC) trên `https://dichvucong.gov.vn/`, đồng thời tham khảo luật sư hoặc chuyên gia thuế trước khi ra quyết định có giá trị ràng buộc.
>
> **Disclaimer (EN):** Not legal or tax advice. For general Vietnamese legal and compliance reference only — always verify supplier tax status and e-invoices on `https://hoadondientu.gdt.gov.vn/` and Administrative Procedures (TTHC) on `https://dichvucong.gov.vn/`, and consult a licensed lawyer or certified tax adviser before making binding decisions.

> **Bảo mật:** Tuyệt đối không ghi trực tiếp `DOS_API_KEY` (`dos_sk_...`) hay `DOS_LEGAL_WEBHOOK_SECRET` vào mã nguồn, và không commit `vendor/` hay `.env`. Mọi lớp bảo vệ webhook, SSRF và tuân thủ trong bộ khởi tạo đều tuân theo nguyên tắc **fail-closed**: xác thực `HMAC-SHA256` thời gian hằng (`OpenSSL.fixed_length_secure_compare`), chống phát lại **±300 giây**, đối chiếu khớp `delivery_id` giữa header và body, bộ nhớ đệm chống trùng đa luồng (`Mutex`) có giới hạn dung lượng & **khóa in-flight** chống race condition, giới hạn kích thước payload **1 MiB** (`413 PAYLOAD_TOO_LARGE`), header bảo mật (`Cache-Control: no-store`, `X-Content-Type-Options: nosniff`), và tự động chặn `HOLD` khi gặp `EXECUTION_GATE_BLOCKED`.

---

## Kiến trúc & Danh sách tệp

| Tệp | Vai trò |
|---|---|
| `lib/dos_law_rails.rb` | Tệp nạp thư viện thuần chuẩn (`require_relative`) không cần gem ngoài |
| `lib/dos_law_rails/version.rb` | Phiên bản `0.50.0`, giấy phép `Apache-2.0` và tuyên bố miễn trừ song ngữ VI/EN |
| `lib/dos_law_rails/security.rb` | Phát hiện rò rỉ `dos_sk_` trước HTTP (thô & percent-encoded), che bí mật đệ quy sâu, danh sách cho phép HTTPS nghiêm ngặt (`https://api.dos.ai/v1/law`) & chặn IP nội bộ/SSRF, đọc luồng giới hạn byte (`413`), kiểm tra DVCQG/HS/MST, `Net::HTTP` chống chuyển hướng và header bảo mật |
| `lib/dos_law_rails/webhook_replay_cache.rb` | Bộ đệm chống trùng `delivery_id` theo TTL an toàn đa luồng (`Mutex`), khóa `:in_flight` nguyên tử ngăn hai yêu cầu trùng chạy song song, thu hồi FIFO chỉ cho mục `:done` và hoàn tác (`release`/`forget`) khi lỗi |
| `lib/dos_law_rails/webhook_verifier.rb` | `DosLawWebhookVerifier`: kiểm chứng `HMAC-SHA256` thời gian hằng trên `"<timestamp>.<raw_body>"` với `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature: v1=<hex>`, cửa sổ ±300 giây, từ chối header trùng lặp, ràng buộc `delivery_id` header/body và hỗ trợ đủ 4 nhánh `WebhookEvent` chuẩn |
| `lib/dos_law_rails/compliance_guard.rb` | `LegalComplianceGuard`: động cơ quyết định fail-closed `HOLD`/`WARN`/`ALLOW` xử lý `EXECUTION_GATE_BLOCKED`, ngưỡng thanh toán không dùng tiền mặt `5,000,000 VND` theo Luật `48/2024/QH15`, `#11148` `impact_basis` & `operative_amending_acts`, tách bạch `VBHN` tham khảo, `#545` Nghị định `01/2021/NĐ-CP` → `168/2025/NĐ-CP`, mã TTHC DVCQG chuẩn và kiểm soát HS/FTA C/O |
| `lib/dos_law_rails/rack_webhook_middleware.rb` | Rack middleware chuẩn `call(env)` áp dụng `405`/`413`/`401`/`400`/`409`/`500` và gắn sự kiện đã xác thực vào `env["dos_law.webhook_event"]` |
| `lib/dos_law_rails/demo_server.rb` | Máy chủ HTTP/1.1 loopback `127.0.0.1` viết thuần `TCPServer` (`GET /healthz`, `POST /webhooks/dos-legal`, `POST /compliance/evaluate`) có giới hạn `Content-Length` và luồng byte nghiêm ngặt (`413`) |
| `bin/demo_server` | Tệp khởi chạy máy chủ demo loopback đọc `DOS_LEGAL_WEBHOOK_SECRET`, `DOS_DEMO_HOST` và `DOS_DEMO_PORT` từ ENV |
| `templates/config/initializers/dos_law.rb` | Mẫu Rails initializer gắn `RackWebhookMiddleware` và đọc khóa từ biến môi trường `ENV` |
| `templates/app/controllers/dos_legal_webhooks_controller.rb` | Mẫu Rails `ActionController::API` controller xử lý đủ 4 nhánh `WebhookEvent` + kiểm tra tuân thủ `/compliance/evaluate` |
| `test/run_tests.rb` | Bộ kiểm thử Minitest Ruby thuần 100% ngoại tuyến (không cần gem ngoài, kèm kiểm thử HTTP loopback thực) |

---

## Khởi chạy nhanh (Không cần cài đặt Gem)

### 1. Yêu cầu môi trường

- **Ruby 3.2+** (đã xác minh chạy mượt trên **Ruby 4.0** hoàn toàn bằng thư viện chuẩn: `socket`, `json`, `openssl`, `uri`, `time`, `net/http`, `ipaddr`, `securerandom`, `stringio`, `set`).
- **API key DOS (`dos_sk_...`)** cấp tại **[https://app.dos.ai](https://app.dos.ai)** và **khóa ký webhook Legal Watch** (`DOS_LEGAL_WEBHOOK_SECRET`, tối thiểu 16 ký tự, không dùng chuỗi mẫu).

### 2. Cấu hình biến môi trường

```bash
cp examples/ruby-rails/.env.example examples/ruby-rails/.env
```

Khai báo biến môi trường trong `.env` hoặc Rails encrypted credentials (không bao giờ commit khóa thật):

```bash
DOS_API_KEY="dos_sk_replace_me"
DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
DOS_LEGAL_WEBHOOK_SECRET="whsec_replace_with_at_least_16_chars"
```

### 3. Tích hợp vào ứng dụng Rails (An toàn với Zeitwerk)

1. Sao chép `examples/ruby-rails/lib/dos_law_rails.rb` và thư mục `examples/ruby-rails/lib/dos_law_rails/` vào thư mục `lib/` của dự án Rails.
2. **Loại trừ khỏi Zeitwerk autoload** trong `config/application.rb` (Rails 7.1+):

```ruby
config.autoload_lib(ignore: %w[assets tasks dos_law_rails dos_law_rails.rb])
```

3. Sao chép `examples/ruby-rails/templates/config/initializers/dos_law.rb` vào `config/initializers/dos_law.rb` (nạp tường minh bằng `require`).
4. Sao chép `examples/ruby-rails/templates/app/controllers/dos_legal_webhooks_controller.rb` vào `app/controllers/dos_legal_webhooks_controller.rb`.
5. Khai báo route trong `config/routes.rb`:

```ruby
post "/webhooks/dos-legal", to: "dos_legal_webhooks#create"
post "/compliance/evaluate", to: "dos_legal_webhooks#evaluate"
```

### 4. Chạy máy chủ Demo Loopback (Tùy chọn)

```bash
DOS_LEGAL_WEBHOOK_SECRET="whsec_your_random_32_char_secret_9a8b7c" \
DOS_DEMO_PORT=4567 \
  ruby examples/ruby-rails/bin/demo_server
```

> **Lưu ý triển khai Production (Puma nhiều tiến trình / Kubernetes / Sidekiq):** `WebhookReplayCache` bảo vệ an toàn trong một tiến trình Ruby (bao gồm đa luồng Puma qua `Mutex`). Khi triển khai nhiều tiến trình hoặc nhiều máy chủ, hãy dùng khóa nguyên tử Redis `SET NX EX` (`dos_law:delivery:<lowercase_uuid>`) hoặc bảng PostgreSQL có ràng buộc `UNIQUE(delivery_id)`.

---

## Các lớp rào chắn Bảo mật & Tuân thủ

1. **Xác thực Webhook HMAC-SHA256 & Khóa Chống Phát Lại (`DosLawWebhookVerifier`, `WebhookReplayCache`, `RackWebhookMiddleware`)**
   - Kiểm chứng trên đúng chuỗi byte thô nhận qua mạng (`"<timestamp>.<raw_body>"`) trước khi giải mã JSON bằng `OpenSSL.fixed_length_secure_compare`.
   - Trả về `413 PAYLOAD_TOO_LARGE` (mặc định 1 MiB), `401 WEBHOOK_SIGNATURE_INVALID` / `WEBHOOK_REPLAY_EXPIRED` (cửa sổ ±300 giây), đối chiếu khớp `delivery_id` header/body và `409 DUPLICATE_DELIVERY` khi phát lại hoặc gửi song song trùng lặp.
   - Tự động hoàn tác (`release`) `delivery_id` nếu controller phía sau ném ngoại lệ hoặc trả mã `5xx` để cho phép gửi lại hợp lệ.

2. **Rủi Ro Hóa Đơn Điện Tử & Ngưỡng Không Dùng Tiền Mặt Luật `48/2024/QH15` (`evaluate_invoice_vendor_risk`)**
   - Kiểm tra định dạng MST/CCCD Việt Nam (`10`, `10-3`, hoặc `12` chữ số ASCII) trước khi gọi mạng.
   - Tự động chặn `HOLD` (`HOLD_PAYMENT`) khi gặp `EXECUTION_GATE_BLOCKED`, phán quyết `temporal_verdict` bất lợi/chưa xác minh hoặc lỗi API.
   - Áp dụng **Luật `48/2024/QH15`** (ngưỡng thanh toán không dùng tiền mặt `5,000,000 VND` từ `2025-07-01`, trước đó là `20,000,000 VND`): chặn thanh toán tiền mặt (`HOLD`) và cảnh báo thiếu chứng từ không dùng tiền mặt (`WARN`).

3. **Kiểm Toán Tác Động `#11148` & Tách Bạch Văn Bản Hợp Nhất `VBHN` (`evaluate_regulatory_impact`, `evaluate_citation`)**
   - Kiểm tra `impact_basis` (`mapped_obligations` | `unmapped_text_change` | `no_change`), tách rõ `operative_amending_acts` khỏi *Văn bản hợp nhất (VBHN)* chỉ mang tính tham khảo và chặn fail-closed (`HOLD`, `human_review_required: true`) khi gặp `unmapped_text_change`, `impact_basis` lạ hoặc trích dẫn chỉ dựa vào VBHN.

4. **Rào Chắn `#545` Nghị Định `01/2021/NĐ-CP` → `168/2025/NĐ-CP` & TTHC DVCQG Chuẩn (`evaluate_procedure_drift`)**
   - Chỉ chấp nhận URL nguồn `https://dichvucong.gov.vn/` và phát hiện cảnh báo lệch căn cứ (`HOLD_DRIFT_DETECTED` / `TTHC_LEGAL_BASIS_DRIFT`) khi hồ sơ TTHC còn dẫn chiếu Nghị định `01/2021/NĐ-CP` đã hết hiệu lực từ `2025-07-01` (được thay thế bởi Nghị định `168/2025/NĐ-CP`).
   - Danh mục mã TTHC DVCQG chuẩn và tên chính thức:
     - `2.002043` — **Đăng ký thành lập doanh nghiệp** (*Enterprise Registration*)
     - `1.001193` — **Đăng ký khai sinh** (*Birth Registration*)
     - `1.004602` — **Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế** (*International Travel Business Licensing*)

5. **Ngăn Rò Rỉ Bí Mật Trước HTTP, Che Bí Mật Sâu & Chống SSRF (`Security`)**
   - Chặn khóa `dos_sk_` (thô hoặc mã hóa `%`) xuất hiện trong URL hoặc thân JSON (`PRE_HTTP_SECRET_LEAK_BLOCKED`), che bí mật đệ quy trên chuỗi/hash/ngoại lệ, chỉ cho phép HTTPS tới `api.dos.ai` / `beta-api.dos.ai`, chặn dải IP nội bộ/cloud metadata (`169.254.169.254`, `::ffff:127.0.0.1`) và chặn chuyển hướng HTTP 3xx.

---

## Kiểm thử ngoại tuyến (Offline Tests)

Chạy kiểm tra cú pháp Ruby và toàn bộ bộ kiểm thử Minitest ngoại tuyến (không cần gem ngoài):

```bash
find examples/ruby-rails -name '*.rb' -print0 | xargs -0 -n1 ruby -c
ruby examples/ruby-rails/test/run_tests.rb
node --test tests/ruby-rails.test.mjs
```
