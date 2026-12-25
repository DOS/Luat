# Zero-Dependency SDKs (8 Languages · `v0.51.0`)

`DOS/Luat` ships **8 official, zero-dependency SDKs** licensed under `Apache-2.0`. Every SDK relies strictly on its language's standard library — zero transitive runtime dependencies, fast cold starts, and full cross-language conformance verified against shared golden test vectors.

---

## SDK Matrix

| Language | Package / Module | Runtime | Core Capabilities | Source |
|---|---|---|---|---|
| **TypeScript / JS** | `@dos.ai/law` (npm) | Node.js `20+` | `DosLawClient`, `DosLawMcpClient`, Canonical URI & `TaxCode` helpers, `HMAC-SHA256` webhook verifier, OpenAI/Anthropic/Gemini tool adapters, `dos-law-check` CLI (`doctor`, `init`, `catalog`, `search`, `templates`, `precedents`, `mcp-proxy`, `mcp-test`, `audit-citations`) | [`sdks/typescript`](https://github.com/DOS/Luat/tree/main/sdks/typescript) |
| **Python** | `dos-law` (`import dos_law`, PyPI) | Python `3.11+` | Sync `DosLawClient` & `AsyncDosLawClient`, Sync/Async MCP clients, Canonical URI & `TaxCode` helpers, `HMAC-SHA256` webhook verifier, AI tool adapters, `dos-law-check` CLI (`templates`, `precedents`, `catalog`, `search`, `doctor`, `init`, `mcp-proxy`, `mcp-test`, `audit-citations`) | [`sdks/python`](https://github.com/DOS/Luat/tree/main/sdks/python) |
| **Go** | `github.com/DOS/Luat/sdks/go` (`doslaw`) | Go `1.22+` | REST v1 `Client`, `MCPClient` (`MCP 2025-03-26`), `CanonicalURI`, `TaxCode`, `VerifyWebhookSignature`, automatic `429`/`503` retries, `dos-law-check` CLI (`cmd/dos-law-check`: `doctor`, `mcp-test`, `templates`, `catalog`) | [`sdks/go`](https://github.com/DOS/Luat/tree/main/sdks/go) |
| **PHP** | `dos-ai/law` (`Dos\Law`, Packagist) | PHP `8.2+` | `DosLawClient`, `DosLawMcpClient`, `Uri`, `TaxCode`, `Webhooks`, `LawApiException` (`ext-curl` with stream fallback), `dos-law-check` CLI (`bin/dos-law-check`: `doctor`, `mcp-test`, `templates`, `catalog`) | [`sdks/php`](https://github.com/DOS/Luat/tree/main/sdks/php) |
| **C# / .NET** | `Dos.Law` & `Dos.Law.Cli` (NuGet) | .NET `8+` | `DosLawClient`, `DosLawMcpClient`, `CanonicalUri`, `TaxCode`, `WebhookVerifier`, `LawConstants`, `Dos.Law.Cli` (`dos-law-check` global tool: `doctor`, `mcp-test`, `templates`, `catalog`, 100% .NET BCL) | [`sdks/dotnet`](https://github.com/DOS/Luat/tree/main/sdks/dotnet) |
| **Java / Kotlin** | `ai.dos:dos-law` (Maven Central) | Java `17+` / Kotlin | `DosLawClient`, `DosLawMcpClient`, Canonical URI, `TaxCode`, `WebhookVerifier` (`java.net.http.HttpClient`), `dos-law-check` CLI (`ai.dos.law.DosLawCheckCli`: `doctor`, `mcp-test`, `templates`, `catalog`) | [`sdks/java`](https://github.com/DOS/Luat/tree/main/sdks/java) |
| **Rust** | `dos-law` (crates.io) | Rust `1.75+` | Zero-external-crate stdlib REST v1 & MCP client, Canonical URI, `TaxCode`, `HMAC-SHA256` webhook verifier, `dos-law-check` CLI binary (`doctor`, `mcp-test`, `templates`, `catalog`) | [`sdks/rust`](https://github.com/DOS/Luat/tree/main/sdks/rust) |
| **Ruby** | `dos-law` (RubyGems.org) | Ruby `3.2+` (incl. `4.0`) | Zero-dependency Ruby stdlib gem (`DosLaw::Client`, `DosLaw::McpClient` JSON+SSE, `DosLaw::Uri`, `VBHN`, `DosLaw::TaxCode`, `DosLaw::Webhooks` constant-time `HMAC-SHA256`, 37 REST ops & 22 MCP tools) | [`sdks/ruby`](https://github.com/DOS/Luat/tree/main/sdks/ruby) |

---

## Enterprise Backend Starters

Production-ready starter templates wired to the official SDKs are available in [`examples/` on GitHub](https://github.com/DOS/Luat/tree/main/examples):

- **Go + Gin:** `examples/go-gin`
- **PHP + Laravel:** `examples/php-laravel`
- **C# + ASP.NET Core:** `examples/dotnet-aspnet-core`
- **Java + Spring Boot:** `examples/java-spring-boot`
- **Rust + Axum:** `examples/rust-axum`
- **Ruby + Rails / Rack:** `examples/ruby-rails`

---

## 8-SDK Cross-Language Conformance

Every release (`v0.51.0`) runs the automated cross-SDK conformance harness verifying:
- REST API v1 request/response serialization & `LawApiError` envelope mapping (all 13 error codes)
- `MCP 2025-03-26` Streamable HTTP `initialize`, `tools/list`, and `tools/call` parity
- Canonical ELI/AKN URI parsing, depth-order validation, and `isConsolidatedLegalDocRef` (`VBHN`) detection
- Vietnamese `TaxCode` normalization & validation (10-digit MST, `10-3` branch MST, 12-digit CCCD HKD)
- Constant-time `HMAC-SHA256` Legal Watch webhook signature verification and ±300s replay-window enforcement

---

## Publishing, CLI & Diagnostics

All **7/7 Official SDKs** — TypeScript (`@dos.ai/law`), Python (`dos-law`), Go (`cmd/dos-law-check`), Rust (`dos-law-check` binary), .NET (`Dos.Law.Cli` global tool), PHP (`bin/dos-law-check`), and Java/Kotlin (`ai.dos.law.DosLawCheckCli`) — ship a zero-dependency `dos-law-check` CLI (`doctor`, `mcp-test`, `templates`, `catalog`, plus `init`, `search`, `precedents`, `mcp-proxy`, and `audit-citations` in TS/Python):

- **Verify your local environment in one command:** `npx --package @dos.ai/law dos-law-check doctor` (or Go: `go run ./cmd/dos-law-check doctor --mock`, Rust: `cargo run --bin dos-law-check -- doctor --mock`, .NET: `dotnet run --project src/Dos.Law.Cli -- doctor --mock`, PHP: `php sdks/php/bin/dos-law-check doctor --mock`, Java/Kotlin: `java -cp ... ai.dos.law.DosLawCheckCli doctor --mock`)
- **Search/inspect Official Legal Templates & offline-validate IDs/URLs:**
  - `dos-law-check templates "tờ khai thuế" --status valid --limit 5`
  - `dos-law-check templates --id proc:1.004914:1 --as-of 2026-01-01 --json`
  - `dos-law-check templates --validate-id proc:1.004914:1` (offline, exit `0`/`1`)
  - `dos-law-check templates --check-url https://dichvucong.gov.vn/files/mau-01.docx` (offline HTTPS `*.gov.vn` / `vbpl.vn` / `quochoi.vn` check)
- **Search/inspect Supreme Court Precedents (*Án lệ TANDTC*) & offline-validate slugs:**
  - `dos-law-check precedents "hợp đồng mua bán" --domain civil --status active --limit 5`
  - `dos-law-check precedents --slug an-le-so-01-2016-al --json`
  - `dos-law-check precedents --validate-slug an-le-so-01-2016-al` (offline, exit `0`/`1`)
- **Multi-registry release workflow:** See [Multi-Registry SDK Publishing](../PUBLISHING.md) for npm, PyPI, Go proxy, Packagist, NuGet, Maven Central, crates.io, and RubyGems.org release steps.
