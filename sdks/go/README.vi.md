# `github.com/DOS/Luat/sdks/go` (`doslaw`)

SDK Go 1.22+ chính thức, không phụ thuộc bên ngoài (`Apache-2.0`) cho **DOS Legal Core API (`https://api.dos.ai/v1/law` / [Luat.app](https://luat.app))**:

- `Client` — Client REST v1 có kiểu tĩnh cho toàn bộ 27 endpoint hợp nhất (bao gồm Đánh giá tác động quy định `POST /v1/law/compliance/impact`, Tra cứu rủi ro doanh nghiệp, Kiểm tra rủi ro nhà cung cấp hóa đơn điện tử, Quyền gói dịch vụ, Danh sách theo dõi MST, và Yêu cầu đính chính) + `GetOpenAPISpec` (`https://api.dos.ai/v1/law`), hỗ trợ functional options, bắt buộc HTTPS với host không phải loopback, và tự động retry có giới hạn với HTTP `429`/`503` trên các tuyến an toàn.
- `MCPClient` — Client Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`) kết nối `https://api.dos.ai/mcp/law` với wrapper cho toàn bộ 14 công cụ MCP (bao gồm `assess_regulatory_impact`, `check_business_risk`, và `check_invoice_vendor_risk`), hỗ trợ cả JSON và `text/event-stream` (SSE) cùng phiên `Mcp-Session-Id`.
- `SignWebhookPayload` / `VerifyWebhookSignature` — Ký và xác thực HMAC-SHA256 theo thời gian hằng (`hmac.Equal`) cho webhook Legal Watch và Business Risk (`business.risk.detected`, `business.status.changed`) với cửa sổ chống phát lại ±5 phút (`300s`).
- Bộ phân tích & kiểm tra Canonical ELI/AKN URI (`ParseCanonicalURI`, `ValidateCanonicalURI`, `IsValidCanonicalURI`, `BuildDocumentURI`, `BuildNodeURI`) và bộ kiểm tra mã số thuế Việt Nam chuẩn ASCII (`IsValidTaxCode`, `ClassifyTaxCodeKind`).
- `cmd/dos-law-check` — Công cụ CLI Go thuần thư viện chuẩn (`doctor`, `mcp-test --mock --all`, `templates`, `catalog`), bắt buộc HTTPS, tự động ẩn khóa bí mật `dos_sk_...`, hỗ trợ kiểm tra ngoại tuyến ID/URL biểu mẫu, tải `.docx` nhị phân, và cảnh báo chế độ suy giảm danh mục.

## Cài đặt

```bash
go get github.com/DOS/Luat/sdks/go
```

`sdks/go/go.mod` chỉ sử dụng thư viện chuẩn Go (không có dependency bên ngoài).

## Ví dụ nhanh: Kiểm tra rủi ro doanh nghiệp & hóa đơn điện tử

```go
package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"time"

	doslaw "github.com/DOS/Luat/sdks/go"
)

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	client, err := doslaw.NewClient(os.Getenv("DOS_API_KEY"))
	if err != nil {
		log.Fatal(err)
	}

	if !doslaw.IsValidTaxCode("0100109106") {
		log.Fatal("Mã số thuế không hợp lệ")
	}

	risk, err := client.CheckBusinessRisk(ctx, &doslaw.CheckBusinessRiskRequest{
		TaxCode:           "0100109106",
		IncludeIndustries: true,
	})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("Trạng thái rủi ro: %s (MST=%s)\n", risk.OverallStatus, risk.TaxCode)

	inv, err := client.CheckInvoiceVendorRisk(ctx, &doslaw.CheckInvoiceVendorRiskRequest{
		TaxCode:     "0100109106",
		InvoiceDate: "2026-07-01",
		InvoiceType: doslaw.InvoiceTypeVATEInvoice,
	})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("Kết luận hóa đơn: %s\n", inv.TemporalVerdict)
}
```

## Công cụ CLI (`dos-law-check`)

Cài đặt hoặc chạy trực tiếp CLI không dependency từ `sdks/go`:

```bash
go install github.com/DOS/Luat/sdks/go/cmd/dos-law-check@latest

# Kiểm tra cấu hình & kiểm thử MCP 2025-03-26 hoàn toàn ngoại tuyến bằng --mock
dos-law-check doctor --mock --json
dos-law-check mcp-test --mock --all --json

# Kiểm tra ID biểu mẫu & URL cổng dịch vụ công (.gov.vn / vbpl.vn / quochoi.vn) không cần mạng
dos-law-check templates --validate-id curated:hop-dong-lao-dong --json
dos-law-check templates --check-url https://dichvucong.gov.vn/files/mau-01.docx --json

# Tra cứu danh mục văn bản & tải hợp đồng mẫu .docx (cần DOS_API_KEY)
dos-law-check catalog --q "hóa đơn điện tử" --doc-type nd --limit 5
dos-law-check templates --docx curated:hop-dong-lao-dong --out ./hop-dong.docx
```

## Phát triển & Kiểm thử

```bash
cd sdks/go
go vet ./...
go test -race -v ./...
```
