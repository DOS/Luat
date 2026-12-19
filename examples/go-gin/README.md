# Go Enterprise Starter (`net/http`, Gin & Fiber) — DOS Legal Core API

> **Vietnamese version / Phiên bản tiếng Việt:** [`README.vi.md`](./README.vi.md)

Zero-dependency **Go 1.22+** enterprise starter powered by the official [`github.com/DOS/Luat/sdks/go`](../../sdks/go/README.md) (`doslaw`) SDK targeting **[`https://api.dos.ai/v1/law`](https://luat.app/api-mcp)**.

It provides production-grade, fail-closed HTTP middleware and compliance guard endpoints for Vietnamese legal citations, e-invoice vendor risk audits, and Legal Watch HMAC-SHA256 webhook ingestion, plus copy-paste-ready **Gin** and **Fiber v2** adapter templates.

> **Security:** Never hardcode real `dos_sk_...` API keys or webhook secrets in source code. Always inject `DOS_API_KEY` and `DOS_LEGAL_WEBHOOK_SECRET` through environment variables or a secret manager.

## What Is Included

| File | Purpose |
|---|---|
| [`go.mod`](./go.mod) | Zero third-party Go modules (`go 1.22`, local `replace` to `../../sdks/go`) |
| [`replay_cache.go`](./replay_cache.go) | Mutex-guarded, bounded TTL deduplication cache (`ReplayCache`) for `X-DOS-Legal-Delivery-Id` |
| [`middleware.go`](./middleware.go) | Standard `net/http` `DosLawWebhookMiddleware` enforcing `http.MaxBytesReader` (`413`), constant-time `v1` HMAC-SHA256 signature & ±5-minute replay window via `doslaw.VerifyWebhookSignature` (`401`), and idempotent replay rejection (`409`) |
| [`guard.go`](./guard.go) | `LegalGuardHandler` serving `GET /healthz`, `POST /webhooks/dos-law`, `POST /guard/invoice-risk`, and `POST /guard/citation-audit` with fail-closed `EXECUTION_GATE_BLOCKED` holds, `VBHN` (`doslaw.IsConsolidatedLegalDocRef`) separation, and `impact_basis` checks |
| [`cmd/server/main.go`](./cmd/server/main.go) | Runnable `net/http` server entrypoint with hardened HTTP timeouts and graceful shutdown |
| [`adapters/gin_adapter.go.example`](./adapters/gin_adapter.go.example) | Drop-in `gin.HandlerFunc` HMAC middleware & Gin router wiring |
| [`adapters/fiber_adapter.go.example`](./adapters/fiber_adapter.go.example) | Drop-in `fiber.Handler` HMAC middleware & Fiber v2 app wiring |
| [`guard_test.go`](./guard_test.go) | 100% offline `httptest.Server` & `-race` test suite covering valid/tampered/stale/replayed/oversized webhooks, fail-closed invoice risk holds, VBHN separation, and `impact_basis` |

## Security & Fail-Closed Guarantees

1. **Constant-Time HMAC-SHA256 Webhooks:** Verifies `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, and `X-DOS-Legal-Signature: v1=...` using `doslaw.VerifyWebhookSignature` before recording `delivery_id` in `ReplayCache` (preventing unauthenticated cache pollution).
2. **Bounded Request Bodies:** Enforces `http.MaxBytesReader` (default `1 MiB`) and returns `413 Request Entity Too Large` on oversized payloads.
3. **Fail-Closed E-Invoice Vendor Risk (`POST /guard/invoice-risk`):** Returns `decision: "hold"` (`execution_gate_blocked: true`, `human_review_required: true`) whenever upstream returns `EXECUTION_GATE_BLOCKED`, `invoice_date < 2022-07-01` (`OUT_OF_MODERN_EINVOICE_WINDOW`), `gate4_approved` is `false`, `triggering_notices` is non-empty, or `temporal_verdict` indicates adverse/unverified seller status.
4. **VBHN Separation & `impact_basis` Guard (`POST /guard/citation-audit`):** Uses `doslaw.IsConsolidatedLegalDocRef` to separate consolidated texts (*Văn bản hợp nhất* / `VBHN`) from operative amending acts, and fails closed whenever `impact_basis` is `unmapped_text_change` or unrecognized.

## Offline Verification (Zero External Modules, Zero Network)

```bash
cd examples/go-gin
gofmt -l .
go vet ./...
go test -race -v ./...
```

## Running the `net/http` Server

```bash
cd examples/go-gin
export DOS_API_KEY="<your-dos-api-key>"
export DOS_LEGAL_WEBHOOK_SECRET="<your-webhook-signing-secret-min-16-chars>"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law" # optional default
export PORT="8080"                                  # optional default

go run ./cmd/server
```

### Example Requests

```bash
# 1. Health check
curl -s http://127.0.0.1:8080/healthz

# 2. Fail-closed Vietnamese e-invoice vendor risk guard
curl -s -X POST http://127.0.0.1:8080/guard/invoice-risk \
  -H "Content-Type: application/json" \
  -d '{
    "tax_code": "0101234567",
    "invoice_date": "2026-03-15",
    "invoice_amount_vnd": 15000000,
    "invoice_type": "vat_einvoice"
  }'

# 3. Legal citation audit + regulatory impact (VBHN separation & impact_basis)
curl -s -X POST http://127.0.0.1:8080/guard/citation-audit \
  -H "Content-Type: application/json" \
  -d '{
    "claim_text": "Nghị định 70/2025/NĐ-CP sửa đổi quy định hóa đơn điện tử",
    "cited_doc_number": "70/2025/NĐ-CP",
    "cited_article": "Điều 1",
    "as_of_date": "2026-07-01",
    "impact": {
      "node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
      "date_a": "2025-01-01",
      "date_b": "2026-07-01",
      "entity_profile": {"entity_type": "sme", "tax_method": "deduction"}
    }
  }'
```

## Using with Gin or Fiber v2

The adapter templates are stored with `.go.example` extensions so this starter keeps **zero third-party dependencies** in `go.mod`:

- **Gin:** Copy [`adapters/gin_adapter.go.example`](./adapters/gin_adapter.go.example) to your Gin service as `gin_adapter.go`, install `github.com/gin-gonic/gin`, and call `RegisterDosLawGinRoutes(router, client, webhookSecret)`.
- **Fiber v2:** Copy [`adapters/fiber_adapter.go.example`](./adapters/fiber_adapter.go.example) to your Fiber service as `fiber_adapter.go`, install `github.com/gofiber/fiber/v2`, set `fiber.Config{BodyLimit: 1 << 20}`, and call `RegisterDosLawFiberRoutes(app, client, webhookSecret)`.
