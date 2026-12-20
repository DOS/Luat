# `github.com/DOS/Luat/sdks/go` (`doslaw`)

Official, zero-dependency Go 1.22+ SDK (`Apache-2.0`) for **DOS Legal Core API (`https://api.dos.ai/v1/law` / [Luat.app](https://luat.app))**:

- `Client` — Typed REST v1 client covering all 27 verified unified endpoints (including Regulatory Impact Assessment `POST /v1/law/compliance/impact`, Business Risk lookup, E-Invoice Vendor Risk check, Entitlements, MST Watchlist CRUD, and Right-of-Correction) + `GetOpenAPISpec` (`https://api.dos.ai/v1/law`), with functional options, HTTPS enforcement on non-loopback endpoints, trailing-slash-safe URL joining, and bounded automatic retries on HTTP `429`/`503` for safe idempotent routes.
- `MCPClient` — Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`) client targeting `https://api.dos.ai/mcp/law` with typed wrappers for all 14 MCP tools (including `assess_regulatory_impact`, `check_business_risk`, and `check_invoice_vendor_risk`), supporting both JSON and `text/event-stream` (SSE) responses plus `Mcp-Session-Id` sticky sessions.
- `SignWebhookPayload` / `VerifyWebhookSignature` — Constant-time (`hmac.Equal`) HMAC-SHA256 webhook signing and verification (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature: v1=...`) with ±5-minute (`300s`) replay protection, supporting Legal Watch and Business Risk (`business.risk.detected`, `business.status.changed`) events.
- Canonical ELI/AKN URI parser & validator (`ParseCanonicalURI`, `ValidateCanonicalURI`, `IsValidCanonicalURI`, `BuildDocumentURI`, `BuildNodeURI`) and strict ASCII Vietnamese Tax Code helpers (`IsValidTaxCode`, `ClassifyTaxCodeKind`).
- `cmd/dos-law-check` — Zero-dependency Go stdlib CLI (`doctor`, `mcp-test --mock --all`, `templates`, `catalog`) with strict HTTPS enforcement, secret redaction, offline template/URL validators, `.docx` binary export, and catalog degraded-mode warnings.

## Installation

```bash
go get github.com/DOS/Luat/sdks/go
```

`sdks/go/go.mod` uses the Go standard library only (zero external runtime dependencies).

## Quickstart

### 1. Bitemporal Legal Search & Catalog Filtering (REST v1)

```go
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"time"

	doslaw "github.com/DOS/Luat/sdks/go"
)

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	client, err := doslaw.NewClient(
		os.Getenv("DOS_API_KEY"),
		doslaw.WithMaxRetries(2),
	)
	if err != nil {
		log.Fatal(err)
	}

	pack, err := client.SearchLaws(ctx, &doslaw.SearchLawsRequest{
		Query:    "hóa đơn điện tử khởi tạo từ máy tính tiền",
		Domains:  []string{"tax", "einvoice"},
		AsOfDate: "2026-01-01",
		DocType:  doslaw.CatalogDocTypeND,
		Status:   doslaw.EffectivenessStatusEffective,
		Year:     2020,
		SearchIn: doslaw.SearchInScopeContent,
	})
	if err != nil {
		var apiErr *doslaw.APIError
		if errors.As(err, &apiErr) {
			log.Fatalf("API error %d (%s, request_id=%s): %s",
				apiErr.StatusCode, apiErr.Code, apiErr.RequestID, apiErr.Message)
		}
		log.Fatal(err)
	}

	fmt.Printf("Confidence=%s, Matches=%d\n", pack.Confidence, len(pack.Evidence))
	for _, item := range pack.Evidence {
		fmt.Printf("- %s (%s): %s\n", item.DocNumber, item.NodeURI, item.Excerpt)
	}
}
```

### 2. Streamable HTTP MCP `2025-03-26` Tool Call

```go
mcp, err := doslaw.NewMCPClient(os.Getenv("DOS_API_KEY"))
if err != nil {
	log.Fatal(err)
}

if _, err := mcp.Initialize(ctx); err != nil {
	log.Fatal(err)
}

res, err := mcp.CheckEffectiveness(ctx, &doslaw.CheckEffectivenessRequest{
	DocURIOrNodeURI: "vn/nd/2020/123-nd-cp/art-10/cl-2",
	AsOfDate:        "2025-12-31",
})
if err != nil {
	log.Fatal(err)
}

var eff doslaw.CheckEffectivenessResponse
if err := res.UnmarshalStructured(&eff); err != nil {
	log.Fatal(err)
}
fmt.Printf("Status=%s\n", eff.EffectivenessStatus)
```

### 3. Legal Watch Webhook Verification (`net/http`)

```go
func webhookHandler(secret string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rawBody, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		if err != nil {
			http.Error(w, "bad body", http.StatusBadRequest)
			return
		}

		verified, err := doslaw.VerifyWebhookSignature(secret, rawBody, r.Header)
		if err != nil {
			http.Error(w, err.Error(), http.StatusUnauthorized)
			return
		}

		event, err := doslaw.ParseWebhookEvent(rawBody)
		if err != nil {
			http.Error(w, "invalid payload", http.StatusBadRequest)
			return
		}

		log.Printf("Verified delivery %s (%s)", verified.DeliveryID, event.EventType)
		w.WriteHeader(http.StatusOK)
	}
}
```

## CLI (`dos-law-check`)

Install or run the zero-dependency Go CLI directly from `sdks/go`:

```bash
go install github.com/DOS/Luat/sdks/go/cmd/dos-law-check@latest

# Self-contained offline/loopback diagnostics & MCP 2025-03-26 verification (no API key required)
dos-law-check doctor --mock --json
dos-law-check mcp-test --mock --all --json

# Zero-network offline template ID & official Vietnamese gov URL validators
dos-law-check templates --validate-id curated:hop-dong-lao-dong --json
dos-law-check templates --check-url https://dichvucong.gov.vn/files/mau-01.docx --json

# Browse catalog & export curated contract .docx (requires DOS_API_KEY)
dos-law-check catalog --q "hóa đơn điện tử" --doc-type nd --limit 5
dos-law-check templates --docx curated:hop-dong-lao-dong --out ./hop-dong.docx
```

## Development & Tests

```bash
cd sdks/go
go test -race -v ./...
go vet ./...
```
