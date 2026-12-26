# DOS Legal Core Java 17+ / Kotlin SDK (`ai.dos:dos-law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency Java 17+ and Kotlin SDK for the **DOS Legal Core REST v1 API** (`https://api.dos.ai/v1/law`, 27 operations) and **Streamable HTTP MCP `2025-03-26`** (`https://api.dos.ai/mcp/law`, 14 tools). Built strictly on the JDK 17+ standard library (`java.net.http.HttpClient`, `javax.crypto.Mac`, `MessageDigest.isEqual`) with zero third-party runtime or test dependencies.

## Maven Coordinates

```xml
<dependency>
  <groupId>ai.dos</groupId>
  <artifactId>dos-law</artifactId>
  <version>0.54.0</version>
</dependency>
```

## Gradle (Kotlin DSL)

```kotlin
dependencies {
    implementation("ai.dos:dos-law:0.54.0")
}
```

## Quick Start (Java 17+)

```java
import ai.dos.law.CanonicalUri;
import ai.dos.law.DosLawClient;
import ai.dos.law.DosLawMcpClient;
import ai.dos.law.TaxCode;
import ai.dos.law.WebhookVerifier;
import java.util.List;
import java.util.Map;

public class QuickStart {
    public static void main(String[] args) {
        String apiKey = System.getenv("DOS_API_KEY");
        DosLawClient client = DosLawClient.create(apiKey);

        // Hybrid Vietnamese legal search (POST /v1/law/search)
        Map<String, Object> pack = client.searchLaws(Map.of(
            "query", "hóa đơn điện tử từ máy tính tiền",
            "as_of_date", "2026-07-01",
            "domains", List.of("tax", "e-invoices"),
            "limit", 5
        ));
        System.out.println("Confidence: " + pack.get("confidence"));

        // Business Risk MST lookup (strictly POST /v1/law/risk/lookup JSON body)
        if (TaxCode.isValid("0101234567")) {
            Map<String, Object> risk = client.checkBusinessRisk("0101234567");
            System.out.println("Overall status: " + risk.get("overall_status"));
        }

        // Canonical ELI/AKN URI parsing
        CanonicalUri.ParsedCanonicalUri parsed =
            CanonicalUri.parse("vn/nd/2020/123-nd-cp/art-10/cl-2");
        System.out.println("Node type: " + parsed.nodeType());

        // Streamable HTTP MCP 2025-03-26
        DosLawMcpClient mcp = DosLawMcpClient.create(apiKey);
        mcp.initialize();
        DosLawMcpClient.ToolCallResult res = mcp.checkBusinessRisk(Map.of("tax_code", "0101234567"));
        System.out.println("MCP result: " + res.structuredContent());
    }
}
```

## Quick Start (Kotlin)

```kotlin
import ai.dos.law.DosLawClient
import ai.dos.law.DosLawMcpClient
import ai.dos.law.TaxCode
import ai.dos.law.WebhookVerifier

fun main() {
    val apiKey = System.getenv("DOS_API_KEY") ?: error("DOS_API_KEY is required")
    val client = DosLawClient.builder(apiKey).build()

    val article = client.getArticle("vn/nd/2020/123-nd-cp/art-10/cl-2", "2026-07-01")
    println("Breadcrumbs: ${article["breadcrumbs"]}")

    require(TaxCode.classifyKind("0101234567-001") == "branch")
    val risk = client.checkBusinessRisk(mapOf(
        "tax_code" to "0101234567",
        "include_industries" to true
    ))
    println("Status: ${risk["overall_status"]}")

    val mcp = DosLawMcpClient.create(apiKey)
    mcp.initialize()
    val tools = mcp.listTools()
    println("MCP tools: ${tools["tools"]}")
}
```

## Webhook Verification (Constant-Time HMAC-SHA256)

```java
WebhookVerifier.VerificationResult result = WebhookVerifier.verifySignature(
    webhookSecret,
    rawBodyBytes,
    headersMap
);
if (!result.valid()) {
    throw new SecurityException(result.code() + ": " + result.reason());
}
Map<String, Object> event = WebhookVerifier.parseWebhookEvent(rawBodyBytes);
```

## Zero-Dependency CLI (`DosLawCheckCli`)

The SDK bundles `ai.dos.law.DosLawCheckCli` (`dos-law-check`), a zero-dependency JDK 17+ CLI with full parity across `doctor`, `mcp-test`, `templates`, `catalog`, and `hs`:

```bash
# Version & help
java -cp /tmp/dos-law-java-build ai.dos.law.DosLawCheckCli --version
java -cp /tmp/dos-law-java-build ai.dos.law.DosLawCheckCli --help

# Offline & mock loopback diagnostics (zero network / API key required)
java -cp /tmp/dos-law-java-build ai.dos.law.DosLawCheckCli doctor --mock --json
java -cp /tmp/dos-law-java-build ai.dos.law.DosLawCheckCli doctor --offline --json
java -cp /tmp/dos-law-java-build ai.dos.law.DosLawCheckCli mcp-test --mock --all --json

# Offline template ID & official Vietnamese gov URL validators
java -cp /tmp/dos-law-java-build ai.dos.law.DosLawCheckCli templates --validate-id curated:hop-dong-lao-dong --json
java -cp /tmp/dos-law-java-build ai.dos.law.DosLawCheckCli templates --check-url https://dichvucong.gov.vn/files/mau-01.docx --json

# Live catalog search (uses DOS_API_KEY env var; never prints raw secrets)
DOS_API_KEY=dos_sk_... java -cp /tmp/dos-law-java-build ai.dos.law.DosLawCheckCli catalog --q "hóa đơn điện tử" --limit 5

# Vietnam HS Code & FTA Tariff CLI (offline --normalize & --mock + live REST)
java -cp /tmp/dos-law-java-build ai.dos.law.DosLawCheckCli hs --normalize 8471.30.20 --json
java -cp /tmp/dos-law-java-build ai.dos.law.DosLawCheckCli hs search "máy tính xách tay" --mock --json
java -cp /tmp/dos-law-java-build ai.dos.law.DosLawCheckCli hs detail 0901.21.10 --regime EVFTA --mock --json
java -cp /tmp/dos-law-java-build ai.dos.law.DosLawCheckCli hs calc 0901.21.10 --cif 10000 --currency USD --exchange-rate 25400 --regime EVFTA --mock --json
```

Programmatic invocation in Kotlin (or Java):

```kotlin
import ai.dos.law.DosLawCheckCli

val exitCode = DosLawCheckCli.run(arrayOf("doctor", "--mock", "--json"), System.out, System.err)
require(exitCode == 0)
```

## Local Compilation & Testing (Zero-Maven)

```bash
rm -rf /tmp/dos-law-java-build && mkdir -p /tmp/dos-law-java-build
javac --release 17 -Xlint:all -Werror -d /tmp/dos-law-java-build \
  src/main/java/ai/dos/law/*.java \
  src/test/java/ai/dos/law/tests/*.java \
  src/conformance/java/ai/dos/law/conformance/*.java

java -cp /tmp/dos-law-java-build ai.dos.law.tests.TestRunner
java -cp /tmp/dos-law-java-build ai.dos.law.tests.CliTestRunner
```

## Packaging a Maven Central Portal Bundle (Zero-Maven)

From the repository root (requires JDK 17+/21 and Node.js 20+):

```bash
node scripts/pack-java-bundle.mjs \
  --out-dir release-artifacts/java \
  --portal-zip release-artifacts/dos-law-java-portal.zip
```

Pass `--sign` (with `MAVEN_GPG_PASSPHRASE` set in the environment, or `--passphrase-env <VAR>`) to generate detached ASCII-armored `.asc` signatures for Maven Central Portal upload.

## License

Apache License 2.0 (`Apache-2.0`).
