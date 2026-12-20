# DOS Legal Core Java 17+ / Kotlin SDK (`ai.dos:dos-law`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

SDK Java 17+ và Kotlin **không phụ thuộc thư viện bên thứ ba** cho **DOS Legal Core REST v1 API** (`https://api.dos.ai/v1/law`, đầy đủ 27 thao tác) và **Streamable HTTP MCP `2025-03-26`** (`https://api.dos.ai/mcp/law`, đầy đủ 14 công cụ). Xây dựng hoàn toàn trên thư viện chuẩn JDK 17+ (`java.net.http.HttpClient`, `javax.crypto.Mac`, `MessageDigest.isEqual`).

## Cài đặt (Maven / Gradle Kotlin DSL)

```xml
<dependency>
  <groupId>ai.dos</groupId>
  <artifactId>dos-law</artifactId>
  <version>0.22.0</version>
</dependency>
```

```kotlin
dependencies {
    implementation("ai.dos:dos-law:0.22.0")
}
```

## Ví dụ nhanh bằng Java 17+

```java
import ai.dos.law.CanonicalUri;
import ai.dos.law.DosLawClient;
import ai.dos.law.DosLawMcpClient;
import ai.dos.law.TaxCode;
import java.util.List;
import java.util.Map;

public class ViDuNhanh {
    public static void main(String[] args) {
        String apiKey = System.getenv("DOS_API_KEY");
        DosLawClient client = DosLawClient.create(apiKey);

        // Tra cứu pháp luật Việt Nam theo thời điểm (POST /v1/law/search)
        Map<String, Object> pack = client.searchLaws(Map.of(
            "query", "hóa đơn điện tử từ máy tính tiền",
            "as_of_date", "2026-07-01",
            "domains", List.of("tax", "e-invoices"),
            "limit", 5
        ));
        System.out.println("Độ tin cậy: " + pack.get("confidence"));

        // Kiểm tra rủi ro doanh nghiệp theo MST (luôn dùng POST JSON body /v1/law/risk/lookup)
        if (TaxCode.isValid("0101234567")) {
            Map<String, Object> risk = client.checkBusinessRisk("0101234567");
            System.out.println("Trạng thái: " + risk.get("overall_status"));
        }

        // Phân tích Canonical URI theo chuẩn ELI/AKN
        CanonicalUri.ParsedCanonicalUri uri =
            CanonicalUri.parse("vn/nd/2020/123-nd-cp/art-10/cl-2");
        System.out.println("Loại nút: " + uri.nodeType());

        // Gọi MCP 2025-03-26 Streamable HTTP
        DosLawMcpClient mcp = DosLawMcpClient.create(apiKey);
        mcp.initialize();
        System.out.println(mcp.listTools().get("tools"));
    }
}
```

## Ví dụ nhanh bằng Kotlin

```kotlin
import ai.dos.law.DosLawClient
import ai.dos.law.TaxCode

fun main() {
    val apiKey = System.getenv("DOS_API_KEY") ?: error("Cần biến môi trường DOS_API_KEY")
    val client = DosLawClient.create(apiKey)

    val article = client.getArticle("vn/nd/2020/123-nd-cp/art-10/cl-2", "2026-07-01")
    println("Điều khoản: ${article["breadcrumbs"]}")

    require(TaxCode.classifyKind("079090001234") == "household")
    val risk = client.checkBusinessRisk("0101234567")
    println("Rủi ro doanh nghiệp: ${risk["overall_status"]}")
}
```

## Xác thực Webhook HMAC-SHA256 (Constant-Time)

```java
WebhookVerifier.VerificationResult res = WebhookVerifier.verifySignature(
    webhookSecret,
    rawBodyBytes,
    headersMap
);
if (!res.valid()) {
    throw new SecurityException(res.code() + ": " + res.reason());
}
```

## Biên dịch và chạy kiểm thử không cần Maven

```bash
rm -rf /tmp/dos-law-java-build && mkdir -p /tmp/dos-law-java-build
javac --release 17 -Xlint:all -Werror -d /tmp/dos-law-java-build \
  src/main/java/ai/dos/law/*.java \
  src/test/java/ai/dos/law/tests/*.java \
  src/conformance/java/ai/dos/law/conformance/*.java

java -cp /tmp/dos-law-java-build ai.dos.law.tests.TestRunner
```

## Đóng gói gói phát hành Maven Central Portal (không cần Maven)

Từ thư mục gốc của kho mã nguồn (yêu cầu JDK 17+/21 và Node.js 20+):

```bash
node scripts/pack-java-bundle.mjs \
  --out-dir release-artifacts/java \
  --portal-zip release-artifacts/dos-law-java-portal.zip
```

Thêm cờ `--sign` (kèm biến môi trường `MAVEN_GPG_PASSPHRASE`, hoặc `--passphrase-env <VAR>`) để tạo chữ ký GPG `.asc` cho quy trình phát hành lên Maven Central Portal.

## Giấy phép

Apache License 2.0 (`Apache-2.0`).
