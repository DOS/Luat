# Java 17+ / Spring Boot 3 & Kotlin Enterprise Starter (`ai.dos:dos-law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Enterprise-grade **Java 17+ / Kotlin / Spring Boot 3** starter powered by the zero-dependency **`ai.dos:dos-law`** SDK (`sdks/java`) for **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** and **[Luat.app](https://luat.app)**.

> **Security:** Never hardcode or commit real `DOS_API_KEY` (`dos_sk_...`) or `DOS_LEGAL_WEBHOOK_SECRET` values. Every endpoint is **fail-closed**, performs constant-time HMAC-SHA256 verification (`WebhookVerifier`), enforces a **±5-minute (300s) replay window** and bounded **`delivery_id` idempotency cache**, and caps HTTP bodies at **1 MiB** (`413 Payload Too Large`).

---

## What's Included

| Component | Path | Purpose |
|---|---|---|
| Bounded Replay Cache | `src/main/java/ai/dos/law/examples/springboot/WebhookReplayCache.java` | Thread-safe bounded `delivery_id` deduplication cache with TTL eviction and case-insensitive UUID normalization |
| HMAC Webhook Verifier | `src/main/java/ai/dos/law/examples/springboot/DosLawWebhookVerifier.java` | Constant-time `X-DOS-Legal-Signature: v1=...`, `X-DOS-Legal-Timestamp`, and `X-DOS-Legal-Delivery-Id` verification returning structured `200` / `400` / `401` / `409` / `413` decisions across all 4 enterprise event kinds (`law.changed`, `compliance.rule.updated`, `business.risk.detected`, `business.status.changed`) and all 7 canonical `LawConstants.WEBHOOK_EVENT_TYPES` |
| Legal Compliance Guard | `src/main/java/ai/dos/law/examples/springboot/LegalComplianceGuard.java` | Fail-closed gates using `DosLawClient` and `CanonicalUri.isConsolidatedLegalDocRef(...)`: (1) Citation & VBHN separation audit, (2) E-invoice vendor risk payment hold (`EXECUTION_GATE_BLOCKED` / `high` / `critical`), (3) Regulatory impact basis check (`unmapped_text_change` or missing `impact_basis`) |
| Runnable Zero-Dep Server | `src/main/java/ai/dos/law/examples/springboot/DemoHttpServer.java` | Pure JDK 17+ `com.sun.net.httpserver.HttpServer` exposing `GET /healthz`, `POST /webhooks/dos-law`, `POST /guard/invoice-risk`, `POST /guard/citation-audit`, and `POST /guard/regulatory-impact` |
| Spring Boot 3 Adapter | `adapters/DosLawSpringBootFilter.java.example` | Copy-paste Jakarta Servlet `OncePerRequestFilter`, `@Configuration` beans, and `@RestController` |
| Kotlin Functional Router | `adapters/DosLawKotlinDsl.kt.example` | Copy-paste Kotlin Spring Boot 3 `router { ... }` DSL and `@Bean` configuration |
| Offline Loopback Tests | `src/test/java/ai/dos/law/examples/springboot/SpringStarterTestRunner.java` | 100% offline JDK 17+ loopback `HttpServer` test suite (zero Maven/external downloads required) |

---

## Dependency Coordinates (`ai.dos:dos-law`)

### Maven (`pom.xml`)

```xml
<dependency>
  <groupId>ai.dos</groupId>
  <artifactId>dos-law</artifactId>
  <version>0.35.0</version>
</dependency>
```

### Gradle Kotlin DSL (`build.gradle.kts`)

```kotlin
dependencies {
    implementation("ai.dos:dos-law:0.35.0")
}
```

---

## Zero-Dependency Offline Compile & Test (JDK 17+)

From the repository root, compile `sdks/java` together with this starter using strict `-Xlint:all -Werror` and run the offline loopback test suite (no internet or Maven required):

```bash
rm -rf /tmp/dos-law-spring-213 && mkdir -p /tmp/dos-law-spring-213
javac --release 17 -Xlint:all -Werror -d /tmp/dos-law-spring-213 \
  $(find sdks/java/src/main/java examples/java-spring-boot/src/main/java examples/java-spring-boot/src/test/java -name '*.java')
java -cp /tmp/dos-law-spring-213 ai.dos.law.examples.springboot.SpringStarterTestRunner
rm -rf /tmp/dos-law-spring-213
```

---

## Running the Demo HTTP Server

Export your environment variables (never commit real secrets):

```bash
export DOS_API_KEY="dos_sk_replace_me"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
export DOS_LEGAL_WEBHOOK_SECRET="whsec_replace_with_at_least_16_chars"
export HOST="127.0.0.1"
export PORT="8080"
```

Compile and start `DemoHttpServer`:

```bash
mkdir -p /tmp/dos-law-spring-demo
javac --release 17 -Xlint:all -Werror -d /tmp/dos-law-spring-demo \
  $(find sdks/java/src/main/java examples/java-spring-boot/src/main/java -name '*.java')
java -cp /tmp/dos-law-spring-demo ai.dos.law.examples.springboot.DemoHttpServer
```

### HTTP Routes

| Route | Method | Description |
|---|---|---|
| `/healthz` | `GET` | Liveness probe returning service name and SDK version (`0.35.0`) |
| `/webhooks/dos-law` | `POST` | Verifies HMAC-SHA256 signature, ±300s timestamp window, 1 MiB body cap, and `delivery_id` idempotency (`200` / `401` / `409` / `413`) |
| `/guard/invoice-risk` | `POST` | Evaluates Vietnamese MST e-invoice vendor risk (`200 ALLOW` vs fail-closed `422 REVIEW` / `HOLD`) |
| `/guard/citation-audit` | `POST` | Audits legal citations via `POST /citations/verify` and separates `VBHN` consolidated texts from operative amending acts |
| `/guard/regulatory-impact` | `POST` | Checks `impact_basis` via `POST /compliance/impact` and raises fail-closed manual review warnings on `unmapped_text_change` or missing `impact_basis` |

---

## Integrating into Spring Boot 3 / Kotlin

1. Add `ai.dos:dos-law:0.35.0` to your Maven or Gradle build.
2. Copy the 3 core classes (`WebhookReplayCache`, `DosLawWebhookVerifier`, `LegalComplianceGuard`) into your application module.
3. Copy either:
   - `adapters/DosLawSpringBootFilter.java.example` (for Java Spring Boot 3 Servlet `OncePerRequestFilter` + `@RestController`), or
   - `adapters/DosLawKotlinDsl.kt.example` (for Kotlin Spring Boot 3 functional `router { ... }`).
4. Configure `dos.law.api-key`, `dos.law.base-url` (`https://api.dos.ai/v1/law`), and `dos.law.webhook-secret` via environment variables or your secrets manager.
