# Mẫu khởi tạo ASP.NET Core 8+ cho doanh nghiệp (`Dos.Law`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Mẫu ứng dụng doanh nghiệp ASP.NET Core 8+ Minimal API **không phụ thuộc bất kỳ gói NuGet ngoài nào** (zero `<PackageReference>`), sử dụng trực tiếp **SDK `Dos.Law` (.NET 8+)** (`sdks/dotnet`) và **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** / **[Luat.app](https://luat.app)**.

> **Bảo mật:** Không bao giờ commit khóa `DOS_API_KEY` (`dos_sk_...`) hoặc bí mật ký `DOS_LEGAL_WEBHOOK_SECRET` thật vào mã nguồn. Mọi lớp bảo vệ đều áp dụng nguyên tắc **đóng an toàn khi lỗi (fail-closed)**: xác thực chữ ký HMAC-SHA256 theo thời gian hằng số (`CryptographicOperations.FixedTimeEquals` qua `Dos.Law.WebhookVerifier`), chống phát lại theo cửa sổ thời gian ±5 phút, khử trùng lặp `delivery_id` có giới hạn bộ nhớ (`409 Conflict`), giới hạn kích thước thân yêu cầu HTTP ngay khi đọc luồng (`413 Payload Too Large`), và tự động tạm giữ thanh toán hóa đơn ERP khi gặp `EXECUTION_GATE_BLOCKED`.

---

## Tính năng và các đường dẫn (Endpoints)

| Đường dẫn | Thành phần | Khả năng và cơ chế bảo vệ |
|---|---|---|
| `POST /webhooks/dos-law` | `DosLawWebhookMiddleware` + `DosLawWebhookGuard` + `WebhookReplayCache` | Giới hạn kích thước payload (`413`), xác thực `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id` và `X-DOS-Legal-Signature: v1=...` theo thời gian hằng số (`401`), kiểm tra cửa sổ chống phát lại ±5 phút (`401` `WEBHOOK_REPLAY_EXPIRED`), đối chiếu khớp `delivery_id` giữa header và body, khử trùng lặp `delivery_id` bằng bộ nhớ đệm an toàn đa luồng có TTL (`409` `WEBHOOK_DUPLICATE_DELIVERY`), và điều phối đầy đủ các sự kiện `WebhookEvent` của Legal Watch và Business Risk |
| `POST /api/compliance/citations/audit` | `LegalComplianceGuard.AuditCitationAsync` | Gọi `DosLawClient.VerifyCitationAsync` và dùng `CanonicalUri.IsConsolidatedLegalDocRef(...)` để tách bạch văn bản quy phạm pháp luật có hiệu lực thi hành khỏi **Văn bản hợp nhất (VBHN)**, từ chối dùng VBHN làm căn cứ thực thi độc lập |
| `POST /api/compliance/invoices/vendor-risk` | `LegalComplianceGuard.EvaluateInvoiceVendorRiskAsync` | Gọi `DosLawClient.CheckInvoiceVendorRiskAsync` với cơ chế tạm giữ thanh toán tự động (fail-closed) khi phát hiện `EXECUTION_GATE_BLOCKED`, quy tắc Gate 4 chưa được duyệt, hoặc người bán có thông báo rủi ro/trạng thái thuế bất thường |
| `POST /api/compliance/regulatory-impact` | `LegalComplianceGuard.AuditRegulatoryImpactAsync` | Gọi `DosLawClient.AssessRegulatoryImpactAsync`, kiểm toán `impact_basis` (`mapped_obligations`, `unmapped_text_change`, `no_change`) và tách riêng văn bản sửa đổi có hiệu lực khỏi nguồn VBHN hợp nhất |
| `GET /healthz` | Minimal API | Trả về `200 OK` kèm trạng thái dịch vụ và phiên bản SDK `Dos.Law` |

---

## Cấu trúc thư mục

```text
examples/dotnet-aspnet-core/
├── Dos.Law.AspNetCore.sln
├── .env.example
├── README.md
├── README.vi.md
├── src/
│   └── Dos.Law.AspNetCore/
│       ├── Dos.Law.AspNetCore.csproj   # <Project Sdk="Microsoft.NET.Sdk.Web">, 0 <PackageReference>
│       ├── WebhookReplayCache.cs       # Bộ nhớ đệm khử trùng lặp delivery_id an toàn đa luồng có TTL
│       ├── DosLawWebhookGuard.cs       # Bộ xác thực HMAC, điều phối sự kiện và ASP.NET Core IMiddleware
│       ├── LegalComplianceGuard.cs     # Lớp bảo vệ trích dẫn/VBHN, rủi ro hóa đơn và impact_basis
│       └── Program.cs                  # Máy chủ Minimal API và factory DosLawEnterpriseApp
└── tests/
    └── Dos.Law.AspNetCore.Tests/
        ├── Dos.Law.AspNetCore.Tests.csproj
        └── Program.cs                  # Bộ kiểm thử tích hợp Kestrel loopback 100% ngoại tuyến
```

---

## Hướng dẫn chạy nhanh (Biên dịch và kiểm thử 100% ngoại tuyến)

### 1. Yêu cầu môi trường

- **.NET 8.0+ SDK** (các dự án thực thi nhắm tới `net8.0` kèm `<RollForward>Major</RollForward>`, nên `.NET 8`, `.NET 9`, `.NET 10` và `.NET 11` đều biên dịch và chạy mượt mà không cần tải gói NuGet).
- Khi gọi API thực tế: cần **khóa API DOS (`dos_sk_...`)** từ [https://app.dos.ai](https://app.dos.ai) và **khóa bí mật ký webhook Legal Watch** (`>= 16` ký tự).

### 2. Biên dịch và chạy bộ kiểm thử Kestrel loopback ngoại tuyến

Từ thư mục gốc của kho lưu trữ (`DOS/Luat`):

```bash
dotnet build examples/dotnet-aspnet-core/Dos.Law.AspNetCore.sln --warnaserror
dotnet run --project examples/dotnet-aspnet-core/tests/Dos.Law.AspNetCore.Tests
```

Bộ kiểm thử tự khởi chạy máy chủ Kestrel loopback thực tế tại `127.0.0.1:0` (cổng ngẫu nhiên cục bộ) và kiểm chứng:
- `WebhookReplayCache`: khử trùng lặp UUID không phân biệt hoa thường, hết hạn theo TTL, và giới hạn dung lượng FIFO.
- Middleware và guard webhook: toàn bộ loại sự kiện Legal Watch và Business Risk, thân bị sửa đổi (`401`), dấu thời gian quá hạn (`401` `WEBHOOK_REPLAY_EXPIRED`), gửi lại `delivery_id` (`409` `WEBHOOK_DUPLICATE_DELIVERY`), lệch `delivery_id` giữa header và body (`401`), JSON sai cú pháp (`400`), phương thức không phải POST (`405`), và payload vượt giới hạn (`413` `PAYLOAD_TOO_LARGE`).
- `LegalComplianceGuard`: tách bạch văn bản gốc và VBHN, tạm giữ thanh toán khi `EXECUTION_GATE_BLOCKED` (cả qua cảnh báo lẫn lỗi HTTP 422), tạm giữ khi hóa đơn nằm trong thời kỳ rủi ro, và kiểm toán `impact_basis` (`mapped_obligations` so với `unmapped_text_change`).

### 3. Khởi chạy máy chủ ASP.NET Core cục bộ

```bash
cd examples/dotnet-aspnet-core
cp .env.example .env

export DOS_API_KEY="dos_sk_replace_me"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
export DOS_LEGAL_WEBHOOK_SECRET="whsec_replace_with_at_least_16_chars"
export ASPNETCORE_URLS="http://127.0.0.1:5088"

dotnet run --project src/Dos.Law.AspNetCore
```

---

## Biến môi trường

| Biến | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|
| `DOS_API_KEY` | Có (khi gọi API thật) | Giá trị mẫu | Khóa API hợp nhất của DOS (`dos_sk_...`) từ `https://app.dos.ai` |
| `DOS_LAW_BASE_URL` | Không | `https://api.dos.ai/v1/law` | Địa chỉ cổng REST v1 của DOS Legal Core |
| `DOS_LEGAL_WEBHOOK_SECRET` | Có (khi nhận webhook) | `""` (tự động từ chối `401`) | Khóa bí mật HMAC-SHA256 Legal Watch (`>= 16` ký tự) |
| `DOS_LEGAL_WEBHOOK_PATH` | Không | `/webhooks/dos-law` | Đường dẫn được bảo vệ bởi `DosLawWebhookMiddleware` |
| `DOS_LEGAL_WEBHOOK_TOLERANCE_SECONDS` | Không | `300` | Cửa sổ dung sai thời gian chống phát lại (±giây) |
| `DOS_LEGAL_WEBHOOK_MAX_BODY_BYTES` | Không | `262144` (256 KiB) | Kích thước tối đa của thân yêu cầu webhook (byte) |
| `ASPNETCORE_URLS` | Không | `http://127.0.0.1:5088` | Địa chỉ lắng nghe của máy chủ Kestrel |

---

## Giấy phép

Apache-2.0 — xem tệp `LICENSE` tại thư mục gốc của kho lưu trữ.
