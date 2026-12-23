# Mẫu Khởi Tạo OpenTelemetry Go Không Thư Viện Ngoài — DOS Legal Core API

> **English version / Phiên bản tiếng Anh:** [`README.md`](./README.md)
> **Hướng dẫn Giám sát & SLO đầy đủ:** [`docs/vi/observability.md`](../../docs/vi/observability.md)

Mẫu khởi tạo đo lường OpenTelemetry **Go 1.22+** không dùng thư viện bên thứ ba (zero-dependency) dành cho SDK chính thức [`github.com/DOS/Luat/sdks/go`](../../sdks/go/README.vi.md) (`doslaw`) kết nối tới **[`https://api.dos.ai/v1/law`](https://luat.app/api-mcp)** và **`https://api.dos.ai/mcp/law`**.

Gói cung cấp một `http.RoundTripper` gắn trực tiếp vào `http.Client`, tự động chèn header chuẩn W3C `traceparent`, ghi nhận các span `dos.law.*` cùng chỉ số độ trễ/lỗi có ẩn dữ liệu nhạy cảm và PII người nộp thuế, áp dụng cơ chế chống SSRF (chỉ cho phép HTTPS hoặc loopback) cho endpoint collector, và xuất gói tin OTLP/HTTP JSON tới `/v1/traces` và `/v1/metrics` hoàn toàn bằng thư viện chuẩn Go.

> **Bảo mật:** Không bao giờ ghi cứng khóa API `dos_sk_...` thật hoặc `DOS_WEBHOOK_SECRET` trong mã nguồn hay tệp cấu hình collector. Luôn truyền bí mật qua biến môi trường hoặc secret manager, đồng thời đăng ký vào `Config.RedactSecrets` để bảo vệ nhiều lớp.

## Thành Phần Bao Gồm

| Tệp | Chức năng |
|---|---|
| [`go.mod`](./go.mod) | Không phụ thuộc thư viện bên thứ ba (`go 1.22`, dùng `replace` nội bộ tới `../../sdks/go`) |
| [`otel.go`](./otel.go) | `ValidateOTLPEndpoint` (chống SSRF HTTPS/loopback), lan truyền W3C `traceparent`, `ExtractWebhookTraceContext` (liên kết truy vết `X-DOS-Legal-Delivery-Id`), phân loại toàn bộ 37 route REST + 22 công cụ MCP, ghi nhận thuộc tính `dos.law.hs.*` / `dos.law.procedure.*` / `dos.law.template.*`, ẩn bí mật/PII nghiêm ngặt, và bộ xuất OTLP/HTTP JSON `/v1/traces` & `/v1/metrics` an toàn đa luồng |
| [`otel_test.go`](./otel_test.go) | Bộ kiểm thử ngoại tuyến 100% dùng `httptest.Server` & `-race` kiểm chứng lan truyền `traceparent`, xuất OTLP JSON, ẩn bí mật/PII, chống SSRF, liên kết webhook, cả 37 route REST, thuộc tính HS/TTHC/Biểu mẫu và an toàn đồng thời |
| [`otel-collector-config.yaml`](./otel-collector-config.yaml) | Cấu hình OpenTelemetry Collector tham chiếu: chỉ mở cổng OTLP loopback (`127.0.0.1:4318`), bộ xử lý xóa thuộc tính nhạy cảm đa lớp, xuất Prometheus cho cảnh báo PromQL SLO, và chuyển tiếp trace qua HTTPS OTLP |

## Tích Hợp Với `doslaw.NewClient`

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
		Endpoint:      "http://127.0.0.1:4318", // chỉ cho phép loopback HTTP hoặc HTTPS từ xa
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
	// Ghi nhận answer_mode / confidence / citation_verdict (cardinality thấp) phục vụ cảnh báo PromQL SLO:
	exporter.RecordEvidenceOutcome(context.Background(), "searchLaws", pack.AnswerMode, pack.Confidence, "")
	log.Printf("answer_mode=%s evidence_count=%d", pack.AnswerMode, len(pack.Evidence))
}
```

## Liên Kết Truy Vết Webhook Legal Watch

```go
// Bên trong HTTP handler nhận webhook (sau khi gọi doslaw.VerifyWebhookSignature):
tc := observabilityotel.ExtractWebhookTraceContext(r.Header)
ctx := observabilityotel.ContextWithTrace(r.Context(), tc)

// Mọi lời gọi doslaw.Client phía sau dùng ctx sẽ kế thừa cùng TraceID và dos.law.delivery_id:
exporter.RecordWebhookDelivery(ctx, tc.DeliveryID, "legal.obligation.impacted", "accepted", elapsed)
```

## Kiểm Thử Ngoại Tuyến (Không Cần Thư Viện Ngoài, Không Gọi Mạng)

```bash
cd examples/observability-otel-go
gofmt -l .
go vet ./...
go test -race -v ./...
```

## Chạy OpenTelemetry Collector Tham Chiếu

```bash
export OTEL_BACKEND_HTTPS_ENDPOINT="https://otlp.your-observability-backend.example"
export OTEL_BACKEND_TOKEN="<collector-ingest-token>"

otelcol-contrib --config ./otel-collector-config.yaml
```
