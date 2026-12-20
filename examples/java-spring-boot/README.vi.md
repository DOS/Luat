# Mẫu Khởi Tạo Doanh Nghiệp Java 17+ / Spring Boot 3 & Kotlin (`ai.dos:dos-law`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Mẫu khởi tạo doanh nghiệp cho **Java 17+ / Kotlin / Spring Boot 3** sử dụng SDK không phụ thuộc thư viện ngoài **`ai.dos:dos-law`** (`sdks/java`) kết nối trực tiếp tới **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** và **[Luat.app](https://luat.app)**.

> **Bảo mật:** Tuyệt đối không ghi cứng hoặc commit khóa thật `DOS_API_KEY` (`dos_sk_...`) hay `DOS_LEGAL_WEBHOOK_SECRET` vào mã nguồn. Mọi cổng kiểm tra đều vận hành theo nguyên tắc **fail-closed** (chặn mặc định khi thiếu dữ liệu hoặc gặp lỗi), đối chiếu chữ ký HMAC-SHA256 constant-time (`WebhookVerifier`), áp dụng **cửa sổ chống phát lại ±5 phút (300 giây)**, bộ nhớ đệm chống trùng `delivery_id` có giới hạn dung lượng, và giới hạn kích thước thân HTTP ở **1 MiB** (`413 Payload Too Large`).

---

## Thành Phần Bao Gồm

| Thành phần | Đường dẫn | Chức năng |
|---|---|---|
| Bộ nhớ đệm chống phát lại | `src/main/java/ai/dos/law/examples/springboot/WebhookReplayCache.java` | Bộ đệm `delivery_id` an toàn đa luồng (thread-safe), giới hạn số lượng phần tử, tự động xóa theo TTL và chuẩn hóa UUID không phân biệt hoa thường |
| Bộ xác thực Webhook HMAC | `src/main/java/ai/dos/law/examples/springboot/DosLawWebhookVerifier.java` | Xác thực `X-DOS-Legal-Signature: v1=...`, `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id` constant-time, trả về quyết định HTTP chuẩn hóa (`200` / `400` / `401` / `409` / `413`) cho cả 4 nhóm sự kiện doanh nghiệp (`law.changed`, `compliance.rule.updated`, `business.risk.detected`, `business.status.changed`) và đủ 7 loại sự kiện chuẩn trong `LawConstants.WEBHOOK_EVENT_TYPES` |
| Cổng kiểm soát tuân thủ pháp lý | `src/main/java/ai/dos/law/examples/springboot/LegalComplianceGuard.java` | Sử dụng `DosLawClient` và `CanonicalUri.isConsolidatedLegalDocRef(...)` cho 3 chốt chặn fail-closed: (1) Kiểm toán trích dẫn & tách riêng Văn bản hợp nhất (`VBHN`) khỏi văn bản quy phạm sửa đổi/bổ sung, (2) Cổng rủi ro nhà cung cấp hóa đơn điện tử (tự động tạm giữ thanh toán `HOLD` khi gặp `EXECUTION_GATE_BLOCKED` hoặc rủi ro `high`/`critical`), (3) Kiểm tra căn cứ tác động quy định (`impact_basis` = `unmapped_text_change` hoặc thiếu `impact_basis`) |
| Máy chủ HTTP mẫu không phụ thuộc | `src/main/java/ai/dos/law/examples/springboot/DemoHttpServer.java` | Máy chủ `com.sun.net.httpserver.HttpServer` thuần JDK 17+ mở các tuyến `GET /healthz`, `POST /webhooks/dos-law`, `POST /guard/invoice-risk`, `POST /guard/citation-audit`, `POST /guard/regulatory-impact` |
| Bộ chuyển đổi Spring Boot 3 | `adapters/DosLawSpringBootFilter.java.example` | Mẫu sao chép trực tiếp cho Jakarta Servlet `OncePerRequestFilter`, `@Configuration` bean và `@RestController` |
| Bộ định tuyến Kotlin DSL | `adapters/DosLawKotlinDsl.kt.example` | Mẫu sao chép trực tiếp cho Kotlin Spring Boot 3 functional `router { ... }` và cấu hình `@Bean` |
| Bộ kiểm thử ngoại tuyến | `src/test/java/ai/dos/law/examples/springboot/SpringStarterTestRunner.java` | Bộ kiểm thử loopback `HttpServer` thuần JDK 17+ chạy ngoại tuyến 100% (không cần tải Maven hay thư viện ngoài) |

---

## Khai Báo Phụ Thuộc (`ai.dos:dos-law`)

### Maven (`pom.xml`)

```xml
<dependency>
  <groupId>ai.dos</groupId>
  <artifactId>dos-law</artifactId>
  <version>0.19.0</version>
</dependency>
```

### Gradle Kotlin DSL (`build.gradle.kts`)

```kotlin
dependencies {
    implementation("ai.dos:dos-law:0.19.0")
}
```

---

## Biên Dịch & Kiểm Thử Ngoại Tuyến (JDK 17+)

Từ thư mục gốc của kho mã nguồn, biên dịch `sdks/java` cùng dự án mẫu với cờ nghiêm ngặt `-Xlint:all -Werror` và chạy toàn bộ bộ kiểm thử loopback ngoại tuyến (không cần Internet hay Maven):

```bash
rm -rf /tmp/dos-law-spring-213 && mkdir -p /tmp/dos-law-spring-213
javac --release 17 -Xlint:all -Werror -d /tmp/dos-law-spring-213 \
  $(find sdks/java/src/main/java examples/java-spring-boot/src/main/java examples/java-spring-boot/src/test/java -name '*.java')
java -cp /tmp/dos-law-spring-213 ai.dos.law.examples.springboot.SpringStarterTestRunner
rm -rf /tmp/dos-law-spring-213
```

---

## Khởi Chạy Máy Chủ HTTP Mẫu

Thiết lập biến môi trường (không commit khóa bí mật thật):

```bash
export DOS_API_KEY="dos_sk_replace_me"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
export DOS_LEGAL_WEBHOOK_SECRET="whsec_replace_with_at_least_16_chars"
export HOST="127.0.0.1"
export PORT="8080"
```

Biên dịch và khởi chạy `DemoHttpServer`:

```bash
mkdir -p /tmp/dos-law-spring-demo
javac --release 17 -Xlint:all -Werror -d /tmp/dos-law-spring-demo \
  $(find sdks/java/src/main/java examples/java-spring-boot/src/main/java -name '*.java')
java -cp /tmp/dos-law-spring-demo ai.dos.law.examples.springboot.DemoHttpServer
```

### Danh Sách Tuyến HTTP

| Tuyến đường | Phương thức | Mô tả |
|---|---|---|
| `/healthz` | `GET` | Kiểm tra trạng thái sống của dịch vụ và phiên bản SDK (`0.19.0`) |
| `/webhooks/dos-law` | `POST` | Xác thực chữ ký HMAC-SHA256, cửa sổ ±300 giây, giới hạn 1 MiB và chống trùng `delivery_id` (`200` / `401` / `409` / `413`) |
| `/guard/invoice-risk` | `POST` | Đánh giá rủi ro pháp lý mã số thuế nhà cung cấp hóa đơn điện tử (`200 ALLOW` hoặc chặn fail-closed `422 REVIEW` / `HOLD`) |
| `/guard/citation-audit` | `POST` | Kiểm toán trích dẫn pháp lý qua `POST /citations/verify` và tách riêng Văn bản hợp nhất (`VBHN`) khỏi văn bản quy phạm hiện hành |
| `/guard/regulatory-impact` | `POST` | Kiểm tra `impact_basis` qua `POST /compliance/impact` và phát cảnh báo rà soát pháp lý thủ công khi gặp `unmapped_text_change` hoặc thiếu `impact_basis` |

---

## Tích Hợp Vào Dự Án Spring Boot 3 / Kotlin

1. Thêm phụ thuộc `ai.dos:dos-law:0.19.0` vào `pom.xml` hoặc `build.gradle.kts`.
2. Sao chép 3 lớp lõi (`WebhookReplayCache`, `DosLawWebhookVerifier`, `LegalComplianceGuard`) vào module ứng dụng của bạn.
3. Chọn và sao chép một trong hai bộ chuyển đổi:
   - `adapters/DosLawSpringBootFilter.java.example` (cho ứng dụng Java Spring Boot 3 dùng `OncePerRequestFilter` + `@RestController`), hoặc
   - `adapters/DosLawKotlinDsl.kt.example` (cho ứng dụng Kotlin Spring Boot 3 dùng functional `router { ... }`).
4. Cấu hình `dos.law.api-key`, `dos.law.base-url` (`https://api.dos.ai/v1/law`) và `dos.law.webhook-secret` qua biến môi trường hoặc hệ thống quản lý bí mật (Vault / KMS).
