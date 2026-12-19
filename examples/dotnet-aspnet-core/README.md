# ASP.NET Core 8+ Enterprise Starter (`Dos.Law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Zero-NuGet-dependency ASP.NET Core 8+ Minimal API enterprise starter powered by the **`Dos.Law` (.NET 8+) SDK** (`sdks/dotnet`) and **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** / **[Luat.app](https://luat.app)**.

> **Security:** Never commit real `DOS_API_KEY` (`dos_sk_...`) or `DOS_LEGAL_WEBHOOK_SECRET` values. All security boundaries are **fail-closed**: constant-time HMAC-SHA256 verification (`CryptographicOperations.FixedTimeEquals` via `Dos.Law.WebhookVerifier`), ±5-minute timestamp replay protection, bounded `delivery_id` deduplication (`409 Conflict`), bounded raw-body streaming (`413 Payload Too Large`), and fail-closed ERP invoice payment holds (`EXECUTION_GATE_BLOCKED`).

---

## Features & Routes

| Endpoint | Component | Capabilities & Security |
|---|---|---|
| `POST /webhooks/dos-law` | `DosLawWebhookMiddleware` + `DosLawWebhookGuard` + `WebhookReplayCache` | Enforces max body size (`413`), verifies `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, and `X-DOS-Legal-Signature: v1=...` in constant time (`401`), enforces ±5-minute replay tolerance (`401` `WEBHOOK_REPLAY_EXPIRED`), checks header/body `delivery_id` consistency, deduplicates `delivery_id` in a thread-safe bounded TTL cache (`409` `WEBHOOK_DUPLICATE_DELIVERY`), and dispatches all Legal Watch & Business Risk `WebhookEvent` types |
| `POST /api/compliance/citations/audit` | `LegalComplianceGuard.AuditCitationAsync` | Calls `DosLawClient.VerifyCitationAsync` and uses `CanonicalUri.IsConsolidatedLegalDocRef(...)` to separate operative legal instruments from consolidated reference texts (**Văn bản hợp nhất — VBHN**), rejecting VBHN as standalone execution authority |
| `POST /api/compliance/invoices/vendor-risk` | `LegalComplianceGuard.EvaluateInvoiceVendorRiskAsync` | Calls `DosLawClient.CheckInvoiceVendorRiskAsync` with fail-closed ERP payment holds whenever `EXECUTION_GATE_BLOCKED`, unapproved Gate 4 rules, or adverse/unverified seller verdicts are returned |
| `POST /api/compliance/regulatory-impact` | `LegalComplianceGuard.AuditRegulatoryImpactAsync` | Calls `DosLawClient.AssessRegulatoryImpactAsync`, audits `impact_basis` (`mapped_obligations`, `unmapped_text_change`, `no_change`), and separates operative amending acts from consolidated VBHN sources |
| `GET /healthz` | Minimal API | Returns `200 OK` with service status and `Dos.Law` SDK version |

---

## Project Layout

```text
examples/dotnet-aspnet-core/
├── Dos.Law.AspNetCore.sln
├── .env.example
├── README.md
├── README.vi.md
├── src/
│   └── Dos.Law.AspNetCore/
│       ├── Dos.Law.AspNetCore.csproj   # <Project Sdk="Microsoft.NET.Sdk.Web">, zero <PackageReference>
│       ├── WebhookReplayCache.cs       # Thread-safe bounded delivery_id TTL deduplication cache
│       ├── DosLawWebhookGuard.cs       # HMAC guard, event dispatcher, and ASP.NET Core IMiddleware
│       ├── LegalComplianceGuard.cs     # Citation/VBHN, invoice vendor risk, and impact_basis guards
│       └── Program.cs                  # Minimal API host + DosLawEnterpriseApp factory
└── tests/
    └── Dos.Law.AspNetCore.Tests/
        ├── Dos.Law.AspNetCore.Tests.csproj
        └── Program.cs                  # 100% offline Kestrel loopback integration test runner
```

---

## Quickstart (100% Offline Build & Test)

### 1. Prerequisites

- **.NET 8.0+ SDK** (executable projects target `net8.0` with `<RollForward>Major</RollForward>`, so `.NET 8`, `.NET 9`, `.NET 10`, and `.NET 11` SDKs all build and run cleanly with zero NuGet packages).
- For live API calls: a **DOS API key (`dos_sk_...`)** from [https://app.dos.ai](https://app.dos.ai) and a **Legal Watch HMAC signing secret** (`>= 16` chars).

### 2. Build & Run Offline Loopback Tests

From the repository root (`DOS/Luat`):

```bash
dotnet build examples/dotnet-aspnet-core/Dos.Law.AspNetCore.sln --warnaserror
dotnet run --project examples/dotnet-aspnet-core/tests/Dos.Law.AspNetCore.Tests
```

The test runner starts real Kestrel loopback servers on `127.0.0.1:0` (ephemeral ports) and verifies:
- `WebhookReplayCache` deduplication, case-insensitive UUID matching, TTL eviction, and bounded FIFO capacity.
- All Legal Watch & Business Risk webhook events, tampered body (`401`), stale timestamp (`401` `WEBHOOK_REPLAY_EXPIRED`), replayed `delivery_id` (`409` `WEBHOOK_DUPLICATE_DELIVERY`), header/body `delivery_id` mismatch (`401`), malformed JSON (`400`), non-POST (`405`), and oversized payload (`413` `PAYLOAD_TOO_LARGE`).
- `LegalComplianceGuard` operative vs. VBHN citation separation, fail-closed `EXECUTION_GATE_BLOCKED` invoice payment holds (both warning and HTTP 422), adverse notice holds, and `impact_basis` auditing (`mapped_obligations` vs. `unmapped_text_change`).

### 3. Run the ASP.NET Core Server Locally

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

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `DOS_API_KEY` | Yes (live calls) | Placeholder | Unified DOS API key (`dos_sk_...`) from `https://app.dos.ai` |
| `DOS_LAW_BASE_URL` | No | `https://api.dos.ai/v1/law` | DOS Legal Core REST v1 gateway URL |
| `DOS_LEGAL_WEBHOOK_SECRET` | Yes (webhooks) | `""` (fail-closed `401`) | HMAC-SHA256 Legal Watch signing secret (`>= 16` chars) |
| `DOS_LEGAL_WEBHOOK_PATH` | No | `/webhooks/dos-law` | Route intercepted by `DosLawWebhookMiddleware` |
| `DOS_LEGAL_WEBHOOK_TOLERANCE_SECONDS` | No | `300` | ±timestamp replay tolerance in seconds |
| `DOS_LEGAL_WEBHOOK_MAX_BODY_BYTES` | No | `262144` (256 KiB) | Maximum raw webhook request body size in bytes |
| `ASPNETCORE_URLS` | No | `http://127.0.0.1:5088` | Kestrel listening URL |

---

## License

Apache-2.0 — see the repository `LICENSE`.
