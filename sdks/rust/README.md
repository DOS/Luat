# DOS Legal Core Rust SDK (`dos-law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Official **zero-dependency** Rust SDK (`edition = "2021"`, MSRV `1.75+`, `#![forbid(unsafe_code)]`, `Apache-2.0`) for the DOS Legal Core REST v1 API (`https://api.dos.ai/v1/law`) and Streamable HTTP MCP `2025-03-26` server (`https://api.dos.ai/mcp/law`).

## Features

- **Zero Cargo Dependencies:** Pure Rust standard library — compiles and runs `cargo test` 100% offline with zero crates.io dependencies.
- **All 27 REST v1 Operations:** Full coverage of catalog browsing, hybrid bitemporal search, exact clause lookup, point-in-time consolidation, effectiveness checks, version diffs, temporal knowledge graph traversal, Legal Wiki, citation verification, compliance obligations, deterministic regulatory impact assessment, Legal Watch subscriptions, practitioner feedback, tenant annotations, entitlements, and Vietnamese Business Risk (MST/HKD) lookups & watchlists.
- **All 14 Streamable HTTP MCP `2025-03-26` Tools:** `initialize` handshake, `Mcp-Session-Id` propagation, SSE (`text/event-stream`) + JSON response decoding, and convenience methods for all 14 canonical tools.
- **Pure-Rust Security & Spec Primitives:**
  - RFC 8259 JSON parser/serializer with Unicode & surrogate-pair support (`JsonValue`).
  - FIPS 180-4 SHA-256, RFC 2104 HMAC-SHA256, and constant-time `ct_eq`.
  - Canonical ELI/AKN URI parser/validator (`specs/canonical-uri.md`).
  - Strict ASCII Vietnamese `TaxCode` (`10`, `10-3`, `12` digits) validator & classifier.
  - Constant-time HMAC-SHA256 webhook verifier with `±300s` replay window and duplicate-header rejection.
- **Pluggable `HttpTransport`:** Built-in `StdHttpTransport` uses pure-Rust `std::net::TcpStream` for `http://` and secret-safe `curl --config -` stdin for `https://` (API keys never appear in process `argv`/`ps`), and lets production apps plug in `reqwest`, `ureq`, or any custom HTTP client.

## Installation

Install from [crates.io](https://crates.io/crates/dos-law):

```bash
cargo add dos-law
```

Or add it directly to your `Cargo.toml`:

```toml
[dependencies]
dos-law = "0.11"
```

Pre-packaged `.crate` archives (e.g. `dos-law-<version>.crate`, built with zero external dependencies) are also attached to [GitHub Releases](https://github.com/DOS/Luat/releases) for air-gapped or offline vendoring.

## Quick Start

```rust
use std::collections::BTreeMap;
use dos_law::{DosLawClient, DosLawMcpClient, JsonValue, is_valid_canonical_uri};

fn main() -> dos_law::Result<()> {
    assert!(is_valid_canonical_uri("vn/nd/2020/123-nd-cp/art-10/cl-2"));

    let api_key = std::env::var("DOS_API_KEY").expect("DOS_API_KEY must be set");
    let client = DosLawClient::new(&api_key)?;

    let mut params = BTreeMap::new();
    params.insert("query".to_string(), JsonValue::from("hóa đơn điện tử"));
    params.insert("as_of_date".to_string(), JsonValue::from("2025-12-31"));
    let evidence_pack = client.search_laws(&JsonValue::Object(params))?;
    println!("Confidence: {:?}", evidence_pack.get_str("confidence"));

    // Streamable HTTP MCP 2025-03-26
    let mcp = DosLawMcpClient::new(&api_key)?;
    let init = mcp.initialize()?;
    println!("MCP protocol: {:?}", init.get_str("protocolVersion"));
    Ok(())
}
```

## Custom `HttpTransport` Adapter (`reqwest` / `ureq`)

To use an in-process TLS stack (`reqwest::blocking::Client`, `ureq::Agent`, etc.) instead of the default `StdHttpTransport`, implement `dos_law::HttpTransport` and pass it via `DosLawClientConfig::with_transport` (or `DosLawMcpClientConfig::with_transport`):

```rust
use std::sync::Arc;
use dos_law::{
    DosLawClient, DosLawClientConfig, DosLawError, HttpRequest, HttpResponse, HttpTransport,
};

struct ReqwestTransport {
    inner: reqwest::blocking::Client,
}

impl HttpTransport for ReqwestTransport {
    fn send(&self, req: &HttpRequest) -> dos_law::Result<HttpResponse> {
        let method = req.method.parse::<reqwest::Method>()
            .map_err(|e| DosLawError::Transport(e.to_string()))?;
        let mut builder = self.inner.request(method, &req.url).timeout(req.timeout);
        for (k, v) in &req.headers {
            builder = builder.header(k, v);
        }
        if let Some(body) = &req.body {
            builder = builder.body(body.clone());
        }
        let resp = builder.send().map_err(|e| DosLawError::Transport(e.to_string()))?;
        let status_code = resp.status().as_u16();
        let headers = resp
            .headers()
            .iter()
            .map(|(k, v)| (k.as_str().to_string(), v.to_str().unwrap_or("").to_string()))
            .collect();
        let body = resp.bytes().map_err(|e| DosLawError::Transport(e.to_string()))?.to_vec();
        Ok(HttpResponse { status_code, headers, body })
    }
}

fn build_with_reqwest(api_key: &str) -> dos_law::Result<DosLawClient> {
    let transport = Arc::new(ReqwestTransport {
        inner: reqwest::blocking::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("reqwest client"),
    });
    DosLawClient::with_config(DosLawClientConfig::new(api_key).with_transport(transport))
}
```

## Developer CLI (`dos-law-check`)

The crate ships a zero-dependency `#![forbid(unsafe_code)]` CLI binary (`dos-law-check`) for local diagnostics, offline MCP smoke tests, template validation/DOCX export, and catalog queries:

```bash
# Check SDK version, endpoint HTTPS safety, REST /health, and all 18 MCP tools
cargo run --bin dos-law-check -- doctor --mock --json

# Run self-contained loopback MCP 2025-03-26 smoke test (initialize -> tools/list -> 6 safe tools/call)
cargo run --bin dos-law-check -- mcp-test --mock --all --json

# Offline template ID & official Vietnamese government download URL validators (zero network)
cargo run --bin dos-law-check -- templates --validate-id curated:hop-dong-lao-dong --json
cargo run --bin dos-law-check -- templates --check-url https://dichvucong.gov.vn/files/mau-01.docx --json

# Download a curated contract template as binary .docx (verifies PK\x03\x04 & guards overwrites)
DOS_API_KEY="dos_sk_..." cargo run --bin dos-law-check -- templates --docx curated:hop-dong-lao-dong --out contract.docx

# Browse & keyword-search the legal catalog (pre-HTTP 160-char q validation & degraded warning)
DOS_API_KEY="dos_sk_..." cargo run --bin dos-law-check -- catalog --q "hóa đơn điện tử" --limit 5
```

## Verification

```bash
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
cargo build --bin conformance
cargo build --bin dos-law-check
```

## License

Apache-2.0
