# `Dos.Law` (.NET 8+ C# SDK)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Official, zero-dependency .NET 8+ SDK (`Apache-2.0`, 100% .NET BCL: `System.Net.Http`, `System.Text.Json`, `System.Security.Cryptography`) for **DOS Legal Core API (`https://api.dos.ai/v1/law` / [Luat.app](https://luat.app/api-mcp))**:

- `DosLawClient` — Async REST v1 client covering all 27 verified unified endpoints (including Regulatory Impact Assessment, Business Risk lookup, invoice vendor risk check, MST watchlist CRUD, right-of-correction, and entitlements) + `GetOpenApiSpecAsync`, with `CancellationToken` support, injectable `HttpClient`/`HttpMessageHandler`, HTTPS enforcement on non-loopback endpoints, and bounded automatic retries on HTTP `429`/`503` (honoring `Retry-After`) for safe idempotent routes.
- `DosLawMcpClient` — Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`) client targeting `https://api.dos.ai/mcp/law`, supporting both JSON and `text/event-stream` (SSE) responses, `Mcp-Session-Id` sticky sessions, and typed helpers for all 14 canonical MCP tools (including `assess_regulatory_impact`, `check_business_risk`, and `check_invoice_vendor_risk`).
- `WebhookVerifier` — Constant-time (`CryptographicOperations.FixedTimeEquals`) HMAC-SHA256 webhook signing and verification (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature: v1=...`) with ±5-minute (`300s`) replay protection across all 7 Legal Watch and Business Risk event types.
- `CanonicalUri` — Canonical ELI/AKN Legal URI parser, validator, normalizer, and builder (`ParseCanonicalUri`, `IsValidCanonicalUri`, `IsValidDocumentUri`, `NormalizeDocNumber`, `BuildDocumentUri`, `BuildNodeUri`).
- `TaxCodeValidator` — Strict ASCII Vietnamese tax code validator and classifier (`IsValidTaxCode`, `ClassifyTaxCodeKind`) supporting 10-digit enterprise MST, 10-3 branch MST, and 12-digit CCCD household tax codes.
- `Dos.Law.Cli` (`dos-law-check`) — Zero-dependency .NET 8+ global-tool CLI (`src/Dos.Law.Cli/`) providing `doctor` (`--mock`/`--offline`), `mcp-test` (`--mock`/`--all` verifying all 18 canonical MCP tools & 6 safe read-only smoke calls), `templates` (offline `--validate-id`/`--check-url`, REST list/detail, and binary `.docx` export with `--force` guard), and `catalog` (`--q` pre-HTTP validation & degraded-response warnings).

---

## Installation

Install from [NuGet.org](https://www.nuget.org/packages/Dos.Law):

```bash
dotnet add package Dos.Law
```

Prebuilt `.nupkg` and `.snupkg` symbol package artifacts are also published on [GitHub Releases](https://github.com/DOS/Luat/releases) for offline or air-gapped installation (for example, `dotnet add package Dos.Law --source ./path/to/downloaded-packages`).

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
    catch (WebhookVerificationException)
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

### 6. Business Risk, Invoice Vendor Check & MST Watchlist

```csharp
using Dos.Law;

if (TaxCodeValidator.IsValidTaxCode("0101234567"))
{
    var kind = TaxCodeValidator.ClassifyTaxCodeKind("0101234567"); // "enterprise"
    var risk = await client.CheckBusinessRiskAsync(new CheckBusinessRiskRequest
    {
        TaxCode = "0101234567",
        IncludeIndustries = true,
    });

    var invoiceCheck = await client.CheckInvoiceVendorRiskAsync(new CheckInvoiceVendorRiskRequest
    {
        TaxCode = "0101234567",
        InvoiceDate = "2025-08-15",
        InvoiceAmountVnd = 10_000_000,
        InvoiceType = InvoiceType.VatEinvoice,
    });

    Console.WriteLine($"Kind={kind}, Risk={risk.OverallStatus}, Verdict={invoiceCheck.TemporalVerdict}");
}
```

### 7. Regulatory Impact Assessment (REST v1 & MCP)

```csharp
using Dos.Law;

var impact = await client.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
{
    NodeUri = "vn/nd/2020/123-nd-cp/art-10/cl-2",
    DateA = "2025-01-01",
    DateB = "2026-07-01",
    EntityProfile = new EntityProfile
    {
        EntityType = EntityType.Sme,
        TaxMethod = TaxMethod.Deduction,
    },
});

Console.WriteLine(
    $"Impact={impact.ImpactLevel}, Added={impact.AddedObligations.Count}, " +
    $"Modified={impact.ModifiedObligations.Count}, HumanReviewRequired={impact.HumanReviewRequired}");
```

---

## CLI (`dos-law-check` / `Dos.Law.Cli`)

`Dos.Law.Cli` is packaged as a zero-dependency .NET global tool (`ToolCommandName`: `dos-law-check`) with strict HTTPS/loopback URL validation and automatic `dos_sk_...` secret redaction:

```bash
# Install as a .NET global tool (once published) or run directly from source:
dotnet run --project sdks/dotnet/src/Dos.Law.Cli -- --version
dotnet run --project sdks/dotnet/src/Dos.Law.Cli -- doctor --mock --json
dotnet run --project sdks/dotnet/src/Dos.Law.Cli -- mcp-test --mock --all --json
dotnet run --project sdks/dotnet/src/Dos.Law.Cli -- templates --validate-id curated:hop-dong-dich-vu --json
dotnet run --project sdks/dotnet/src/Dos.Law.Cli -- templates --check-url https://dichvucong.gov.vn/p/home/mau-01.docx --json
dotnet run --project sdks/dotnet/src/Dos.Law.Cli -- catalog --q "hóa đơn điện tử" --limit 5
```

---

## Development, Tests & Conformance

Target framework is `net8.0`. Executable test/CLI/conformance projects include `<RollForward>Major</RollForward>` so they run cleanly on both `.NET 8` and newer `.NET` SDKs with zero NuGet restore dependencies:

```bash
cd sdks/dotnet

# Build solution
dotnet build Dos.Law.sln

# Run SDK unit & loopback HTTP test suite
dotnet run --project tests/Dos.Law.Tests

# Run CLI unit & loopback HTTP test suite
dotnet run --project tests/Dos.Law.Cli.Tests

# Run stdin/stdout JSON conformance runner (--mode constants|uri|hmac|rest|mcp|all)
dotnet run --project tests/Dos.Law.Conformance -- --mode constants < input.json
```
