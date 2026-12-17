# `Dos.Law` (SDK C# / .NET 8+)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

SDK C# / .NET 8+ chính thức, không phụ thuộc thư viện bên thứ ba (`Apache-2.0`, 100% .NET BCL: `System.Net.Http`, `System.Text.Json`, `System.Security.Cryptography`) dành cho **DOS Legal Core API (`https://api.dos.ai/v1/law` / [Luat.app](https://luat.app/api-mcp))**:

- `DosLawClient` — REST v1 async client bao phủ đủ 19 endpoint hợp nhất + `GetOpenApiSpecAsync`, hỗ trợ `CancellationToken`, inject `HttpClient`/`HttpMessageHandler`, bắt buộc `https://` cho host không phải loopback, và tự động retry có giới hạn khi gặp HTTP `429`/`503` (tuân thủ `Retry-After`) trên các route đọc/idempotent.
- `DosLawMcpClient` — Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`) client trỏ tới `https://api.dos.ai/mcp/law`, hỗ trợ cả phản hồi JSON lẫn `text/event-stream` (SSE), giữ phiên `Mcp-Session-Id`, và có sẵn 11 hàm helper định kiểu cho toàn bộ 11 công cụ MCP chuẩn.
- `WebhookVerifier` — Ký và xác thực chữ ký HMAC-SHA256 constant-time (`CryptographicOperations.FixedTimeEquals`) cho Legal Watch (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature: v1=...`) với cửa sổ chống phát lại ±5 phút (`300s`).
- `CanonicalUri` — Phân tích, kiểm tra hợp lệ, chuẩn hóa số hiệu và dựng Canonical ELI/AKN Legal URI (`ParseCanonicalUri`, `IsValidCanonicalUri`, `IsValidDocumentUri`, `NormalizeDocNumber`, `BuildDocumentUri`, `BuildNodeUri`).

---

## Cài đặt

```bash
dotnet add package Dos.Law
```

Hoặc ngay trong repository này, tham chiếu trực tiếp `sdks/dotnet/src/Dos.Law/Dos.Law.csproj` (không cần cài thêm gói NuGet ngoài).

---

## Hướng dẫn nhanh

### 1. Tra cứu pháp luật theo thời điểm & xử lý lỗi (REST v1)

```csharp
using Dos.Law;

var apiKey = Environment.GetEnvironmentVariable("DOS_API_KEY")
    ?? throw new InvalidOperationException("Thiếu DOS_API_KEY");

using var client = new DosLawClient(apiKey, new DosLawClientOptions
{
    MaxRetries = 2,
});

try
{
    var pack = await client.SearchLawsAsync(new SearchLawsRequest
    {
        Query = "hóa đơn điện tử khởi tạo từ máy tính tiền",
        Domains = ["tax", "einvoice"],
        AsOfDate = "2026-01-01",
        DocType = CatalogDocTypeInput.Nd,
        Status = EffectivenessStatus.Effective,
        Year = 2020,
        SearchIn = SearchInScope.Content,
    });

    Console.WriteLine($"Confidence={pack.Confidence}, Matches={pack.Evidence.Count}");
    foreach (var item in pack.Evidence)
    {
        Console.WriteLine($"- {item.DocNumber} ({item.NodeUri}): {item.Excerpt}");
    }
}
catch (LawApiException ex)
{
    Console.Error.WriteLine(
        $"Lỗi API {ex.StatusCode} ({ex.Code}, request_id={ex.RequestId}): {ex.Message}");
}
```

### 2. Dependency Injection trong ASP.NET Core (`IHttpClientFactory`)

Đăng ký `DosLawClient` và `DosLawMcpClient` qua `AddHttpClient` của ASP.NET Core:

```csharp
using Dos.Law;

var builder = WebApplication.CreateBuilder(args);

var apiKey = builder.Configuration["DOS:ApiKey"]
    ?? Environment.GetEnvironmentVariable("DOS_API_KEY")
    ?? throw new InvalidOperationException("Thiếu DOS API key");

builder.Services.AddSingleton(new DosLawClientOptions
{
    ApiKey = apiKey,
    MaxRetries = 2,
});
builder.Services.AddHttpClient<DosLawClient>();

builder.Services.AddSingleton(new DosLawMcpClientOptions
{
    ApiKey = apiKey,
    MaxRetries = 2,
});
builder.Services.AddHttpClient<DosLawMcpClient>();

var app = builder.Build();

app.MapGet("/api/law/search", async (string q, DosLawClient law, CancellationToken ct) =>
{
    var pack = await law.SearchLawsAsync(new SearchLawsRequest { Query = q }, ct);
    return Results.Ok(pack);
});
```

### 3. Gọi công cụ MCP qua Streamable HTTP `2025-03-26`

```csharp
using Dos.Law;

var apiKey = Environment.GetEnvironmentVariable("DOS_API_KEY")
    ?? throw new InvalidOperationException("Thiếu DOS_API_KEY");

using var mcp = new DosLawMcpClient(apiKey);
await mcp.InitializeAsync();

var res = await mcp.CheckEffectivenessAsync(new CheckEffectivenessRequest
{
    DocUriOrNodeUri = "vn/nd/2020/123-nd-cp/art-10/cl-2",
    AsOfDate = "2025-12-31",
});

var eff = res.DeserializeStructured<CheckEffectivenessResponse>();
Console.WriteLine($"Trạng thái hiệu lực={eff.EffectivenessStatus}");
```

### 4. Xác thực Webhook Legal Watch trong ASP.NET Core

`WebhookVerifier.AssertValidSignature` nhận trực tiếp `HttpRequest.Headers` (`IHeaderDictionary`), kiểm tra cửa sổ thời gian ±300 giây, UUID chuẩn cho `X-DOS-Legal-Delivery-Id`, header không phân biệt hoa/thường và không trùng lặp, cùng chữ ký HMAC-SHA256 constant-time:

```csharp
using Dos.Law;

app.MapPost("/webhooks/dos-law", async (HttpRequest request) =>
{
    using var ms = new MemoryStream();
    await request.Body.CopyToAsync(ms);
    var rawBody = ms.ToArray();

    var secret = Environment.GetEnvironmentVariable("DOS_LEGAL_WEBHOOK_SECRET");
    try
    {
        var verified = WebhookVerifier.AssertValidSignature(secret, rawBody, request.Headers);
        var ev = WebhookVerifier.ParseWebhookEvent(rawBody);

        // Kiểm tra idempotency theo verified.DeliveryId trước khi xử lý
        Console.WriteLine($"Đã xác thực delivery {verified.DeliveryId} ({ev.EventType})");
        return Results.Ok(new { status = "processed", deliveryId = verified.DeliveryId });
    }
    catch (WebhookVerificationException)
    {
        return Results.Unauthorized();
    }
});
```

### 5. Phân tích & chuẩn hóa Canonical Legal URI

```csharp
using Dos.Law;

var parsed = CanonicalUri.ParseCanonicalUri("vn/nd/2020/123-nd-cp/art-10/cl-2");
if (parsed is not null)
{
    Console.WriteLine($"Doc={parsed.DocUri}, NodeType={parsed.NodeType}");
}

var slug = CanonicalUri.NormalizeDocNumber("123/2020/NĐ-CP"); // "123-2020-nd-cp"
```

---

## Phát triển, Kiểm thử & Conformance Runner

Thư viện nhắm mục tiêu `net8.0`. Hai project kiểm thử và conformance có `<RollForward>Major</RollForward>` để chạy mượt cả trên `.NET 8` lẫn các bản `.NET` mới hơn mà không cần khôi phục gói NuGet ngoài:

```bash
cd sdks/dotnet

# Build toàn bộ solution
dotnet build Dos.Law.sln

# Chạy bộ unit test và loopback HTTP
dotnet run --project tests/Dos.Law.Tests

# Chạy conformance runner đọc stdin / xuất JSON (--mode constants|uri|hmac|rest|mcp|all)
dotnet run --project tests/Dos.Law.Conformance -- --mode constants < input.json
```
