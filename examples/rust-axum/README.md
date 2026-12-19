# DOS Legal Core — Enterprise Rust 1.75+ & Axum Starter

[Tiếng Việt](./README.vi.md)

A production-oriented Rust 1.75+ enterprise starter built on the official zero-dependency [`dos-law`](../../sdks/rust/README.md) Rust SDK (`https://api.dos.ai/v1/law`), with `#![forbid(unsafe_code)]`, zero external crate dependencies for the core library & offline tests, and a drop-in **Axum 0.8** `Router` / `tower::Layer` adapter template.

> **Security:** Never hardcode real `dos_sk_...` API keys or `whsec_...` webhook signing secrets in source code. Supply them at runtime through environment variables (`DOS_API_KEY`, `DOS_LEGAL_WEBHOOK_SECRET`).

## What Is Included

| File | Purpose |
|---|---|
| [`Cargo.toml`](./Cargo.toml) | Pure-stdlib crate (`edition = "2021"`, `rust-version = "1.75"`, `Apache-2.0`, `publish = false`) depending solely on `dos-law = { path = "../../sdks/rust" }` |
| [`src/replay_cache.rs`](./src/replay_cache.rs) | Thread-safe `Mutex`-guarded bounded `delivery_id` deduplication cache with TTL eviction |
| [`src/webhook_guard.rs`](./src/webhook_guard.rs) | Constant-time HMAC-SHA256 verifier for `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, and `X-DOS-Legal-Signature: v1=...`, enforcing max payload size (`1 MiB`), replay window (`±300s`), idempotency (`Accepted`, `Duplicate`, `Unauthorized`, `PayloadTooLarge`), and typed dispatch across all 4 canonical `specs/webhook-events.schema.json` branches |
| [`src/compliance_guard.rs`](./src/compliance_guard.rs) | Fail-closed `LegalComplianceService` for citation & VBHN (`is_consolidated_legal_doc_ref`) audits, e-invoice vendor risk payment holds (`EXECUTION_GATE_BLOCKED`, Gate 4, pre-`2022-07-01` boundary), and `assess_regulatory_impact` `impact_basis` / VBHN separation |
| [`src/lib.rs`](./src/lib.rs) & [`src/main.rs`](./src/main.rs) | Public library API (`#![forbid(unsafe_code)]`) and CLI runner with `--mock` offline mode |
| [`adapters/axum_router.rs.example`](./adapters/axum_router.rs.example) | Drop-in Axum 0.8 `Router`, `State`, `HeaderMap`, `Bytes` handlers & `tower::Layer` audit middleware template |
| [`tests/starter_tests.rs`](./tests/starter_tests.rs) | 100% offline stdlib `TcpListener` loopback integration tests covering webhooks, replay/TTL bounds, fail-closed payment holds, VBHN separation, and `impact_basis` |

## Quickstart (100% Offline)

Run the offline demo CLI (spins up a loopback mock server and exercises `WebhookGuard` + all 3 `LegalComplianceService` workflows with zero network calls):

```bash
cd examples/rust-axum
cargo run --offline -- --mock
```

Run formatting, lints, and the full offline loopback test suite:

```bash
cd examples/rust-axum
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --offline
```

## Live Usage Against `https://api.dos.ai/v1/law`

```bash
cd examples/rust-axum
DOS_API_KEY="dos_sk_..." \
DOS_TAX_CODE="0101234567" \
DOS_INVOICE_DATE="2026-03-15" \
cargo run
```

## Wiring Into an Axum 0.8 Service

Copy [`adapters/axum_router.rs.example`](./adapters/axum_router.rs.example) into your Axum service crate and add `axum = "0.8"`, `bytes = "1"`, `tokio`, and `tower = "0.5"` to your service's `Cargo.toml`.

Key integration rules enforced by the template:

1. **Preserve raw `Bytes` and duplicate headers** before JSON parsing so `dos_law::verify_webhook_signature` verifies the exact wire bytes and rejects duplicate case-insensitive `X-DOS-Legal-*` headers.
2. **Offload blocking `DosLawClient` calls** via `tokio::task::spawn_blocking` inside async Axum handlers so the Tokio worker pool is never blocked.
3. **Fail closed on compliance gates:**
   - Hold AP payments whenever `check_invoice_vendor_risk` returns `EXECUTION_GATE_BLOCKED`, `OUT_OF_MODERN_EINVOICE_WINDOW`, an unapproved Gate 4 regime, or any adverse triggering notice.
   - Never cite a consolidated text (Văn bản hợp nhất / VBHN) as an operative legal basis; separate VBHN references from operative amending acts using `dos_law::is_consolidated_legal_doc_ref`.
   - Escalate `assess_regulatory_impact` responses to human legal review whenever `impact_basis` is `unmapped_text_change`, unrecognized, or `human_review_required` is `true`.

## License

Apache-2.0 — see [`LICENSE`](../../LICENSE).
