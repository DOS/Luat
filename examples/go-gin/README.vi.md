# Mẫu Khởi Tạo Doanh Nghiệp Go (`net/http`, Gin & Fiber) — DOS Legal Core API

> **English version / Phiên bản tiếng Anh:** [`README.md`](./README.md)

Mẫu khởi tạo doanh nghiệp **Go 1.22+** không dùng thư viện ngoài (zero-dependency), tích hợp trực tiếp SDK chính thức [`github.com/DOS/Luat/sdks/go`](../../sdks/go/README.vi.md) (`doslaw`) kết nối tới **[`https://api.dos.ai/v1/law`](https://luat.app/api-mcp)**.

Dự án cung cấp middleware xác thực webhook Legal Watch chuẩn HMAC-SHA256, các endpoint bảo vệ tuân thủ theo cơ chế đóng an toàn (fail-closed) cho rủi ro hóa đơn điện tử và kiểm tra trích dẫn pháp luật Việt Nam, kèm mẫu adapter sẵn dùng cho **Gin** và **Fiber v2**.

> **Bảo mật:** Không bao giờ ghi cứng khóa API `dos_sk_...` hoặc khóa bí mật webhook thật trong mã nguồn. Luôn truyền `DOS_API_KEY` và `DOS_LEGAL_WEBHOOK_SECRET` qua biến môi trường hoặc trình quản lý bí mật (secret manager).

## Thành Phần Bao Gồm

| Tệp | Chức năng |
|---|---|
| [`go.mod`](./go.mod) | Không phụ thuộc thư viện bên thứ ba (`go 1.22`, dùng `replace` nội bộ tới `../../sdks/go`) |
| [`replay_cache.go`](./replay_cache.go) | Bộ nhớ đệm chống lặp (`ReplayCache`) có khóa `sync.Mutex`, giới hạn dung lượng và tự hủy theo TTL cho `X-DOS-Legal-Delivery-Id` |
| [`middleware.go`](./middleware.go) | Middleware chuẩn `net/http` `DosLawWebhookMiddleware` giới hạn kích thước gói tin qua `http.MaxBytesReader` (`413`), xác thực chữ ký `v1` HMAC-SHA256 thời gian hằng số và cửa sổ ±5 phút qua `doslaw.VerifyWebhookSignature` (`401`), chống phát lại theo `delivery_id` (`409`) |
| [`guard.go`](./guard.go) | `LegalGuardHandler` phục vụ `GET /healthz`, `POST /webhooks/dos-law`, `POST /guard/invoice-risk`, và `POST /guard/citation-audit` với cơ chế chặn an toàn `EXECUTION_GATE_BLOCKED`, tách riêng Văn bản hợp nhất (`VBHN`) qua `doslaw.IsConsolidatedLegalDocRef`, và kiểm tra `impact_basis` |
| [`cmd/server/main.go`](./cmd/server/main.go) | Điểm khởi chạy máy chủ `net/http` đầy đủ cấu hình timeout an toàn và tắt máy chủ êm ái (graceful shutdown) |
| [`adapters/gin_adapter.go.example`](./adapters/gin_adapter.go.example) | Mẫu adapter `gin.HandlerFunc` và cấu hình router cho Gin |
| [`adapters/fiber_adapter.go.example`](./adapters/fiber_adapter.go.example) | Mẫu adapter `fiber.Handler` và cấu hình ứng dụng cho Fiber v2 |
| [`guard_test.go`](./guard_test.go) | Bộ kiểm thử ngoại tuyến 100% dùng `httptest.Server` & `-race` bao phủ webhook hợp lệ/bị sửa/hết hạn/phát lại/quá dung lượng, chặn rủi ro hóa đơn, tách VBHN và `impact_basis` |

## Đảm Bảo Bảo Mật & Cơ Chế Đóng An Toàn (Fail-Closed)

1. **Xác thực Webhook HMAC-SHA256 thời gian hằng số:** Kiểm tra đầy đủ `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, và `X-DOS-Legal-Signature: v1=...` bằng `doslaw.VerifyWebhookSignature` trước khi ghi nhận `delivery_id` vào `ReplayCache` (ngăn chặn kẻ tấn công chưa xác thực làm đầy bộ nhớ đệm).
2. **Giới hạn dung lượng yêu cầu:** Áp dụng `http.MaxBytesReader` (mặc định `1 MiB`) và trả về `413 Request Entity Too Large` nếu gói tin vượt ngưỡng.
3. **Chặn rủi ro hóa đơn điện tử (`POST /guard/invoice-risk`):** Tự động trả về `decision: "hold"` (`execution_gate_blocked: true`, `human_review_required: true`) khi hệ thống trả về `EXECUTION_GATE_BLOCKED`, ngày hóa đơn trước `2022-07-01` (`OUT_OF_MODERN_EINVOICE_WINDOW`), `gate4_approved` là `false`, có thông báo rủi ro kích hoạt (`triggering_notices`), hoặc trạng thái người bán bất thường/chưa xác minh.
4. **Tách biệt Văn bản hợp nhất (VBHN) & kiểm tra `impact_basis` (`POST /guard/citation-audit`):** Sử dụng `doslaw.IsConsolidatedLegalDocRef` để tách biệt Văn bản hợp nhất (`VBHN`) khỏi văn bản sửa đổi có hiệu lực thi hành, và luôn chuyển duyệt thủ công (`decision: "hold"`) khi `impact_basis` là `unmapped_text_change` hoặc không nhận diện được.

## Kiểm Thử Ngoại Tuyến (Không Cần Thư Viện Ngoài, Không Gọi Mạng)

```bash
cd examples/go-gin
gofmt -l .
go vet ./...
go test -race -v ./...
```

## Chạy Máy Chủ `net/http`

```bash
cd examples/go-gin
export DOS_API_KEY="<khóa-api-dos-của-bạn>"
export DOS_LEGAL_WEBHOOK_SECRET="<khóa-bí-mật-webhook-tối-thiểu-16-ký-tự>"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law" # mặc định tùy chọn
export PORT="8080"                                  # mặc định tùy chọn

go run ./cmd/server
```

### Ví Dụ Gọi API

```bash
# 1. Kiểm tra trạng thái hoạt động
curl -s http://127.0.0.1:8080/healthz

# 2. Kiểm tra rủi ro hóa đơn điện tử theo cơ chế đóng an toàn
curl -s -X POST http://127.0.0.1:8080/guard/invoice-risk \
  -H "Content-Type: application/json" \
  -d '{
    "tax_code": "0101234567",
    "invoice_date": "2026-03-15",
    "invoice_amount_vnd": 15000000,
    "invoice_type": "vat_einvoice"
  }'

# 3. Kiểm tra trích dẫn pháp luật và đánh giá tác động (tách VBHN & kiểm tra impact_basis)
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

## Tích Hợp Với Gin Hoặc Fiber v2

Các tệp mẫu adapter sử dụng đuôi `.go.example` để giữ cho `go.mod` hoàn toàn **không phụ thuộc thư viện bên thứ ba**:

- **Gin:** Sao chép [`adapters/gin_adapter.go.example`](./adapters/gin_adapter.go.example) sang dịch vụ Gin của bạn dưới tên `gin_adapter.go`, cài đặt `github.com/gin-gonic/gin`, và gọi `RegisterDosLawGinRoutes(router, client, webhookSecret)`.
- **Fiber v2:** Sao chép [`adapters/fiber_adapter.go.example`](./adapters/fiber_adapter.go.example) sang dịch vụ Fiber của bạn dưới tên `fiber_adapter.go`, cài đặt `github.com/gofiber/fiber/v2`, cấu hình `fiber.Config{BodyLimit: 1 << 20}`, và gọi `RegisterDosLawFiberRoutes(app, client, webhookSecret)`.
