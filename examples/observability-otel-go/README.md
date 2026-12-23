# Zero-Dependency Go OpenTelemetry Starter — DOS Legal Core API

> **Vietnamese version / Phiên bản tiếng Việt:** [`README.vi.md`](./README.vi.md)
> **Full Observability & SLO Guide:** [`docs/observability.md`](../../docs/observability.md)

Zero-dependency **Go 1.22+** OpenTelemetry instrumentation starter for the official [`github.com/DOS/Luat/sdks/go`](../../sdks/go/README.md) (`doslaw`) SDK targeting **[`https://api.dos.ai/v1/law`](https://luat.app/api-mcp)** and **`https://api.dos.ai/mcp/law`**.

It provides a drop-in `http.RoundTripper` that injects W3C `traceparent` headers, records `dos.law.*` spans and latency/error metrics with strict secret & taxpayer PII redaction, enforces an HTTPS/loopback SSRF guard on the collector endpoint, and exports OTLP/HTTP JSON payloads to `/v1/traces` and `/v1/metrics` using only the Go standard library.

> **Security:** Never hardcode real `dos_sk_...` API keys or `DOS_WEBHOOK_SECRET` values in source code or collector configs. Always inject secrets via environment variables or a secret manager, and pass them to `Config.RedactSecrets` for defense-in-depth scrubbing.

## What Is Included

| File | Purpose |
|---|---|
| [`go.mod`](./go.mod) | Zero third-party Go modules (`go 1.22`, local `replace` to `../../sdks/go`) |
| [`otel.go`](./otel.go) | `ValidateOTLPEndpoint` (HTTPS/loopback SSRF guard), W3C `traceparent` propagation, `ExtractWebhookTraceContext` (`X-DOS-Legal-Delivery-Id` correlation), all 37 REST + 22 MCP route & operation classification, `dos.law.hs.*` / `dos.law.procedure.*` / `dos.law.template.*` outcome recorders, strict secret/PII redaction, and thread-safe OTLP/HTTP JSON `/v1/traces` & `/v1/metrics` exporter |
| [`otel_test.go`](./otel_test.go) | 100% offline `httptest.Server` & `-race` test suite verifying `traceparent` propagation, OTLP JSON export, secret/PII redaction, SSRF guard, webhook correlation, all 37 REST routes, HS/TTHC/Template domain outcomes, and concurrency safety |
| [`otel-collector-config.yaml`](./otel-collector-config.yaml) | Reference OpenTelemetry Collector pipeline with loopback-only OTLP receiver, defense-in-depth attribute redaction processor, Prometheus exporter for PromQL SLO alerts, and HTTPS OTLP trace forwarding |

## Wiring with `doslaw.NewClient`

```go
package main

import (
	"context"
	"log"
	"net/http"
	"os"

	observabilityotel "github.com/DOS/Luat/examples/observability-otel-go"
	doslaw "github.com/DOS/Luat/sdks/go"
)

func main() {
	exporter, err := observabilityotel.NewExporter(observabilityotel.Config{
		Endpoint:      "http://127.0.0.1:4318", // loopback HTTP or remote HTTPS only
		ServiceName:   "legal-compliance-service",
		Environment:   "production",
		RedactSecrets: []string{os.Getenv("DOS_API_KEY"), os.Getenv("DOS_WEBHOOK_SECRET")},
	})
	if err != nil {
		log.Fatal(err)
	}
	defer func() {
		_ = exporter.Flush(context.Background())
	}()

	httpClient := &http.Client{
		Transport: observabilityotel.NewTransport(http.DefaultTransport, exporter),
	}

	client, err := doslaw.NewClient(
		os.Getenv("DOS_API_KEY"),
		doslaw.WithHTTPClient(httpClient),
	)
	if err != nil {
		log.Fatal(err)
	}

	pack, err := client.SearchLaws(context.Background(), &doslaw.SearchLawsRequest{
		Query: "hóa đơn điện tử",
	})
	if err != nil {
		log.Fatal(err)
	}
	// Record low-cardinality answer_mode / confidence / citation_verdict for PromQL SLO alerts:
	exporter.RecordEvidenceOutcome(context.Background(), "searchLaws", pack.AnswerMode, pack.Confidence, "")
	log.Printf("answer_mode=%s evidence_count=%d", pack.AnswerMode, len(pack.Evidence))
}
```

## Correlating Legal Watch Webhooks

```go
// Inside your verified webhook HTTP handler (after doslaw.VerifyWebhookSignature):
tc := observabilityotel.ExtractWebhookTraceContext(r.Header)
ctx := observabilityotel.ContextWithTrace(r.Context(), tc)

// Downstream doslaw.Client calls using ctx inherit the same TraceID and dos.law.delivery_id:
exporter.RecordWebhookDelivery(ctx, tc.DeliveryID, "legal.obligation.impacted", "accepted", elapsed)
```

## Offline Verification (Zero External Modules, Zero Network)

```bash
cd examples/observability-otel-go
gofmt -l .
go vet ./...
go test -race -v ./...
```

## Running the Reference OpenTelemetry Collector

```bash
export OTEL_BACKEND_HTTPS_ENDPOINT="https://otlp.your-observability-backend.example"
export OTEL_BACKEND_TOKEN="<collector-ingest-token>"

otelcol-contrib --config ./otel-collector-config.yaml
```
