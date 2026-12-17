# `Dos.Law` (.NET 8+ C# SDK)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Official, zero-dependency .NET 8+ SDK (`Apache-2.0`, 100% .NET BCL: `System.Net.Http`, `System.Text.Json`, `System.Security.Cryptography`) for **DOS Legal Core API (`https://api.dos.ai/v1/law` / [Luat.app](https://luat.app/api-mcp))**:

- `DosLawClient` — Async REST v1 client covering all 19 verified unified endpoints + `GetOpenApiSpecAsync`, with `CancellationToken` support, injectable `HttpClient`/`HttpMessageHandler`, HTTPS enforcement on non-loopback endpoints, and bounded automatic retries on HTTP `429`/`503` (honoring `Retry-After`) for safe idempotent routes.
- `DosLawMcpClient` — Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`) client targeting `https://api.dos.ai/mcp/law`, supporting both JSON and `text/event-stream` (SSE) responses, `Mcp-Session-Id` sticky sessions, and typed helpers for all 11 canonical MCP tools.
- `WebhookVerifier` — Constant-time (`CryptographicOperations.FixedTimeEquals`) HMAC-SHA256 webhook signing and verification (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature: v1=...`) with ±5-minute (`300s`) replay protection.
- `CanonicalUri` — Canonical ELI/AKN Legal URI parser, validator, normalizer, and builder (`ParseCanonicalUri`, `IsValidCanonicalUri`, `IsValidDocumentUri`, `NormalizeDocNumber`, `BuildDocumentUri`, `BuildNodeUri`).

---

## Installation

```bash
dotnet add package Dos.Law
```

Or inside this repository, reference `sdks/dotnet/src/Dos.Law/Dos.Law.csproj` directly (zero external NuGet packages required).

---

## Quickstart

### 1. Bitemporal Legal Search & Error Handling (REST v1)

```csharp
using Dos.Law;

var apiKey = Environment.GetEnvironmentVariable("DOS_API_KEY")
    ?? throw new InvalidOperationException("Missing DOS_API_KEY");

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
        $"API error {ex.StatusCode} ({ex.Code}, request_id={ex.RequestId}): {ex.Message}");
}
```

### 2. ASP.NET Core Dependency Injection (`IHttpClientFactory`)

Register `DosLawClient` and `DosLawMcpClient` with ASP.NET Core's `AddHttpClient`:

```csharp
using Dos.Law;

var builder = WebApplication.CreateBuilder(args);

var apiKey = builder.Configuration["DOS:ApiKey"]
    ?? Environment.GetEnvironmentVariable("DOS_API_KEY")
    ?? throw new InvalidOperationException("Missing DOS API key");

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

### 3. Streamable HTTP MCP `2025-03-26` Tool Call

```csharp
using Dos.Law;

var apiKey = Environment.GetEnvironmentVariable("DOS_API_KEY")
    ?? throw new InvalidOperationException("Missing DOS_API_KEY");

using var mcp = new DosLawMcpClient(apiKey);
await mcp.InitializeAsync();

var res = await mcp.CheckEffectivenessAsync(new CheckEffectivenessRequest
{
    DocUriOrNodeUri = "vn/nd/2020/123-nd-cp/art-10/cl-2",
    AsOfDate = "2025-12-31",
});

var eff = res.DeserializeStructured<CheckEffectivenessResponse>();
Console.WriteLine($"Status={eff.EffectivenessStatus}");
```

### 4. ASP.NET Core Legal Watch Webhook Verification

`WebhookVerifier.AssertValidSignature` accepts `HttpRequest.Headers` (`IHeaderDictionary`) directly and validates timestamps within ±300 seconds, strict UUID `X-DOS-Legal-Delivery-Id`, case-insensitive single headers, and constant-time HMAC-SHA256 signatures:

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

        // Deduplicate using verified.DeliveryId before processing
        Console.WriteLine($"Verified delivery {verified.DeliveryId} ({ev.EventType})");
        return Results.Ok(new { status = "processed", deliveryId = verified.DeliveryId });
    }
    catch (WebhookVerificationException ex)
    {
        return Results.Unauthorized();
    }
});
```

### 5. Canonical Legal URI Parsing & Normalization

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

## Development, Tests & Conformance

Target framework is `net8.0`. Executable test/conformance projects include `<RollForward>Major</RollForward>` so they run cleanly on both `.NET 8` and newer `.NET` SDKs with zero NuGet restore dependencies:

```bash
cd sdks/dotnet

# Build solution
dotnet build Dos.Law.sln

# Run unit & loopback HTTP test suite
dotnet run --project tests/Dos.Law.Tests

# Run stdin/stdout JSON conformance runner (--mode constants|uri|hmac|rest|mcp|all)
dotnet run --project tests/Dos.Law.Conformance -- --mode constants < input.json
```
