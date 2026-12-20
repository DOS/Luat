# Zero-Dependency SDKs (7 Languages)

`DOS/Luat` ships **7 official, zero-dependency SDKs** licensed under `Apache-2.0`. Every SDK relies strictly on its language's standard library — zero transitive runtime dependencies, fast cold starts, and full cross-language conformance verified against shared golden test vectors.

***

## SDK Matrix

| Language            | Package / Module                         | Runtime             | Core Capabilities                                                                                                                                                                                                               | Source                                           |
| ------------------- | ---------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| **TypeScript / JS** | `@dos.ai/law` (npm)                      | Node.js `20+`       | `DosLawClient`, `DosLawMcpClient`, Canonical URI & `TaxCode` helpers, `HMAC-SHA256` webhook verifier, OpenAI/Anthropic/Gemini tool adapters, `dos-law-check` CLI (`doctor`, `init`, `mcp-proxy`, `mcp-test`, `audit-citations`) | [`sdks/typescript`](../../../../sdks/typescript) |
| **Python**          | `dos-law` (`import dos_law`, PyPI)       | Python `3.11+`      | Sync `DosLawClient` & `AsyncDosLawClient`, Sync/Async MCP clients, Canonical URI & `TaxCode` helpers, `HMAC-SHA256` webhook verifier, AI tool adapters, `dos-law-check` CLI                                                     | [`sdks/python`](../../../../sdks/python)         |
| **Go**              | `github.com/DOS/Luat/sdks/go` (`doslaw`) | Go `1.22+`          | REST v1 `Client`, `MCPClient` (`MCP 2025-03-26`), `CanonicalURI`, `TaxCode`, `VerifyWebhookSignature`, automatic `429`/`503` retries                                                                                            | [`sdks/go`](../../../../sdks/go)                 |
| **PHP**             | `dos-ai/law` (`Dos\Law`, Packagist)      | PHP `8.2+`          | `DosLawClient`, `DosLawMcpClient`, `Uri`, `TaxCode`, `Webhooks`, `LawApiException` (`ext-curl` with stream fallback)                                                                                                            | [`sdks/php`](../../../../sdks/php)               |
| **C# / .NET**       | `Dos.Law` (NuGet)                        | .NET `8+`           | `DosLawClient`, `DosLawMcpClient`, `CanonicalUri`, `TaxCode`, `WebhookVerifier`, `LawConstants` (100% .NET BCL)                                                                                                                 | [`sdks/dotnet`](../../../../sdks/dotnet)         |
| **Java / Kotlin**   | `ai.dos:dos-law` (Maven Central)         | Java `17+` / Kotlin | `DosLawClient`, `DosLawMcpClient`, Canonical URI, `TaxCode`, `WebhookVerifier` (`java.net.http.HttpClient`)                                                                                                                     | [`sdks/java`](../../../../sdks/java)             |
| **Rust**            | `dos-law` (crates.io)                    | Rust `1.75+`        | Zero-external-crate stdlib REST v1 & MCP client, Canonical URI, `TaxCode`, and `HMAC-SHA256` webhook verifier                                                                                                                   | [`sdks/rust`](../../../../sdks/rust)             |

***

## Enterprise Backend Starters

Production-ready starter templates wired to the official SDKs are available in [`examples/` on GitHub](../../../../examples):

* **Go + Gin:** `examples/go-gin`
* **PHP + Laravel:** `examples/php-laravel`
* **C# + ASP.NET Core:** `examples/dotnet-aspnet-core`
* **Java + Spring Boot:** `examples/java-spring-boot`
* **Rust + Axum:** `examples/rust-axum`

***

## 7-SDK Cross-Language Conformance

Every release (`v0.18.0`) runs the automated cross-SDK conformance harness verifying:

* REST API v1 request/response serialization & `LawApiError` envelope mapping (all 13 error codes)
* `MCP 2025-03-26` Streamable HTTP `initialize`, `tools/list`, and `tools/call` parity
* Canonical ELI/AKN URI parsing, depth-order validation, and `isConsolidatedLegalDocRef` (`VBHN`) detection
* Vietnamese `TaxCode` normalization & validation (10-digit MST, `10-3` branch MST, 12-digit CCCD HKD)
* Constant-time `HMAC-SHA256` Legal Watch webhook signature verification and ±300s replay-window enforcement

***

## Publishing & Diagnostics

* **Verify your local environment in one command:** `npx --package @dos.ai/law dos-law-check doctor`
* **Multi-registry release workflow:** See [Multi-Registry SDK Publishing](../publishing-and-releases/publishing.md) for npm, PyPI, Go proxy, Packagist, NuGet, Maven Central, and crates.io release steps.
