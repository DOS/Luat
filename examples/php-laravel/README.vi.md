# Bộ Khởi Tạo Doanh Nghiệp Laravel 11 / Symfony 7 (`dos-ai/law` PHP 8.2+ SDK)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Bộ khởi tạo doanh nghiệp viết bằng **PHP 8.2+ thuần** (không phụ thuộc thư viện bên thứ ba) dành cho **Laravel 11** và **Symfony 7**, sử dụng trực tiếp SDK **[`dos-ai/law`](../../sdks/php)** kết nối **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** và **[Luat.app](https://luat.app)**.

> **Bảo mật:** Tuyệt đối không ghi trực tiếp `DOS_API_KEY` (`dos_sk_...`) hay `DOS_LEGAL_WEBHOOK_SECRET` vào mã nguồn, và không commit thư mục `vendor/`. Mọi lớp bảo vệ webhook và tuân thủ trong bộ khởi tạo đều tuân thủ nguyên tắc **fail-closed**: xác thực chữ ký HMAC-SHA256 thời gian hằng (`hash_equals` qua `Dos\Law\Webhooks`), chống phát lại **±300 giây**, đối chiếu khớp `delivery_id` giữa header và body, khử trùng lặp có giới hạn bộ nhớ & TTL, giới hạn kích thước payload **1 MiB** (`413`), và tự động tạm giữ thanh toán (`HOLD_PAYMENT`) khi gặp `EXECUTION_GATE_BLOCKED` hoặc cảnh báo rủi ro hóa đơn điện tử.

---

## Kiến trúc & Danh sách tệp

| Tệp | Vai trò |
|---|---|
| `src/DeliveryIdStore.php` | Bộ lưu trữ chống trùng `delivery_id` trong bộ nhớ có giới hạn dung lượng (FIFO O(1)), chuẩn hóa UUID không phân biệt hoa thường và tự động thu hồi theo TTL |
| `src/DosLawWebhookMiddleware.php` | Middleware webhook độc lập framework: giới hạn 1 MiB (`413`), xác thực HMAC-SHA256 thời gian hằng + cửa sổ ±300 giây (`401`), đối chiếu `delivery_id` header/body (`401`), khử trùng lặp (`409`) và điều phối đủ mọi loại sự kiện `WebhookEvent` chuẩn |
| `src/LegalComplianceGuard.php` | Lớp kiểm soát tuân thủ doanh nghiệp: tách bạch văn bản gốc có hiệu lực pháp lý với Văn bản hợp nhất (VBHN) bằng `Dos\Law\Uri::isConsolidatedLegalDocRef(...)`, chặn thanh toán fail-closed (`HOLD_PAYMENT`) khi gặp `EXECUTION_GATE_BLOCKED`, và kiểm toán `impact_basis` của `assessRegulatoryImpact` |
| `adapters/VerifyDosLawWebhook.php.example` | Adapter gắn trực tiếp vào **Laravel 11** (đọc raw body `$request->getContent()`) kèm mẫu `config/services.php`, `AppServiceProvider` và `routes/api.php` |
| `adapters/DosLawWebhookSubscriber.php.example` | Adapter gắn trực tiếp vào **Symfony 7** (`EventSubscriberInterface` trên `KernelEvents::REQUEST`) kèm mẫu controller và `config/services.yaml` |
| `tests/run.php` | Bộ kiểm thử đơn vị và máy chủ loopback HTTP nội bộ 100% ngoại tuyến bằng PHP 8.2+ (không cần chạy Composer, không gọi mạng ra ngoài) |

---

## Khởi chạy nhanh (Không cần cài đặt Composer)

### 1. Yêu cầu môi trường

- **PHP 8.2+** (`ext-hash`, `ext-json`; `ext-curl` là tùy chọn — `Dos\Law\DosLawClient` tự động dự phòng bằng PHP streams).
- **API key DOS (`dos_sk_...`)** cấp tại **[https://app.dos.ai](https://app.dos.ai)** và **khóa ký webhook Legal Watch** (`DOS_LEGAL_WEBHOOK_SECRET`, tối thiểu 16 ký tự).

### 2. Cấu hình biến môi trường

```bash
cp examples/php-laravel/.env.example examples/php-laravel/.env
```

Khai báo biến môi trường trong `.env` của dự án Laravel/Symfony (không bao giờ commit `.env`):

```bash
DOS_API_KEY="dos_sk_replace_me"
DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
DOS_LEGAL_WEBHOOK_SECRET="whsec_replace_with_at_least_16_chars"
```

### 3. Tích hợp vào Framework

- **Nạp tự động `dos-ai/law` & `src/`:** Trong kho mã này, `tests/run.php` nạp trực tiếp `../../sdks/php/src/Autoload.php` mà không cần cài Composer. Khi đưa vào dự án Laravel hoặc Symfony sẵn có, hãy cài gói `dos-ai/law` qua Composer (hoặc nạp `sdks/php/src/Autoload.php`) và ánh xạ PSR-4 `Dos\Law\Examples\Laravel\` tới `examples/php-laravel/src/` (hoặc sao chép 3 lớp trong `src/` vào `app/Services/DosLaw/`).
- **Laravel 11:** Sao chép `adapters/VerifyDosLawWebhook.php.example` thành `app/Http/Middleware/VerifyDosLawWebhook.php`, đăng ký singleton cho `DosLawClient`, `LegalComplianceGuard` và `DosLawWebhookMiddleware` trong `AppServiceProvider`, sau đó khai báo route `POST /webhooks/dos-law` trong `routes/api.php`.
- **Symfony 7:** Sao chép `adapters/DosLawWebhookSubscriber.php.example` thành `src/EventSubscriber/DosLawWebhookSubscriber.php`, cấu hình service trong `config/services.yaml` và thêm controller nhận `POST /webhooks/dos-law`.

> **Lưu ý khi triển khai Production (nhiều worker PHP-FPM / Octane / FrankenPHP):** `DeliveryIdStore` lưu trong bộ nhớ tiến trình, phù hợp cho kiểm thử nội bộ hoặc tiến trình đơn. Khi chạy nhiều worker trên Production, hãy thay lớp chống trùng `delivery_id` bằng lệnh nguyên tử Redis `SET NX EX` (`dos_law:delivery:<lowercase_uuid>`) hoặc bảng cơ sở dữ liệu có ràng buộc `UNIQUE(delivery_id)`.

---

## Các lớp rào chắn Bảo mật & Tuân thủ

1. **Middleware Webhook (`DosLawWebhookMiddleware`)**
   - Luôn truyền nguyên văn chuỗi byte thô của thân yêu cầu (`$request->getContent()`), tuyệt đối không encode lại JSON trước khi xác thực chữ ký.
   - Trả về `413 PAYLOAD_TOO_LARGE` nếu payload vượt quá 1 MiB.
   - Trả về `401 WEBHOOK_SIGNATURE_INVALID` hoặc `401 WEBHOOK_REPLAY_EXPIRED` khi sai chữ ký HMAC, thiếu/trùng header, dấu thời gian quá hạn (> ±300 giây) hoặc `delivery_id` trong header và body không khớp nhau.
   - Trả về `409 DUPLICATE_DELIVERY` khi `delivery_id` đã được xử lý trong thời hạn TTL.
   - Tự động hoàn tác (`forget()`) `delivery_id` và che bí mật nếu handler phía sau phát sinh ngoại lệ (`500`) để hệ thống gửi lại an toàn.

2. **Kiểm toán trích dẫn & tách bạch VBHN (`LegalComplianceGuard::auditCitation`)**
   - Sử dụng `Dos\Law\Uri::isConsolidatedLegalDocRef(...)` để phân tách *Văn bản hợp nhất (VBHN)* mang tính tham khảo với văn bản quy phạm gốc đang có hiệu lực (*Luật, Nghị định, Thông tư*).
   - Tự động chặn (`allowed_for_binding_decision: false`) nếu quyết định pháp lý chỉ dựa vào VBHN hoặc trích dẫn đã hết hiệu lực / chưa xác minh được.

3. **Cổng chặn rủi ro nhà cung cấp hóa đơn điện tử (`LegalComplianceGuard::guardInvoiceVendorPayment`)**
   - Kiểm tra định dạng MST/CCCD Việt Nam nghiêm ngặt bằng `Dos\Law\TaxCode::isValid(...)` trước khi gửi yêu cầu HTTP.
   - Tự động trả về `HOLD_PAYMENT` (fail-closed) khi API trả lỗi `EXECUTION_GATE_BLOCKED`, có phán quyết bất lợi hoặc chưa xác minh (`temporal_verdict`), hoặc gặp sự cố mạng/API.

4. **Kiểm toán `impact_basis` đánh giá tác động pháp lý (`LegalComplianceGuard::auditRegulatoryImpact`)**
   - Xác minh `impact_basis` (`mapped_obligations` | `unmapped_text_change` | `no_change`), tách rõ văn bản sửa đổi có hiệu lực khỏi VBHN tham khảo và bắt buộc `human_review_required: true` khi gặp `unmapped_text_change`, mức độ ảnh hưởng từ trung bình trở lên hoặc giá trị `impact_basis` không nhận diện được.

---

## Kiểm thử ngoại tuyến (Offline Tests)

Chạy kiểm tra cú pháp PHP và toàn bộ bộ kiểm thử ngoại tuyến từ thư mục gốc của kho mã (không cần Composer):

```bash
find examples/php-laravel/src examples/php-laravel/tests -name '*.php' -print0 | xargs -0 -n1 php -l
php examples/php-laravel/tests/run.php
```
