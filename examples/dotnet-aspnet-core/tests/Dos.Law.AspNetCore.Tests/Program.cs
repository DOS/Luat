using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Dos.Law;
using Dos.Law.AspNetCore;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Dos.Law.AspNetCore.Tests;

internal sealed class ManualTimeProvider : TimeProvider
{
    private DateTimeOffset _utcNow;

    public ManualTimeProvider(DateTimeOffset initialUtcNow)
    {
        _utcNow = initialUtcNow;
    }

    public override DateTimeOffset GetUtcNow() => _utcNow;

    public void Advance(TimeSpan delta) => _utcNow += delta;
}

internal static class Program
{
    private const string TestWebhookSecret = "whsec_test_aspnet_core_starter_0123456789abcdef";
    private const string TestApiKey = "dos_sk_test_loopback_placeholder_key";

    private static int _passed;
    private static int _failed;

    public static async Task<int> Main()
    {
        Console.WriteLine("Running Dos.Law.AspNetCore offline loopback test suite...");

        await RunTestAsync("WebhookReplayCache: dedup, case-insensitivity, TTL eviction, and bounded capacity", TestReplayCacheAsync);
        await RunTestAsync("Webhook middleware & guard: all events, tamper, stale, replay, mismatch, size limit", TestWebhookEndToEndAsync);
        await RunTestAsync("LegalComplianceGuard: citation VBHN separation, invoice EXECUTION_GATE_BLOCKED, impact_basis", TestComplianceGuardEndToEndAsync);
        await RunTestAsync("LegalComplianceGuard: HS/FTA pre-HTTP validation, C/O flagging & TTHC legal-basis drift guard", TestHsFtaAndProcedureDriftGuardAsync);

        Console.WriteLine($"Summary: {_passed} passed, {_failed} failed.");
        return _failed == 0 ? 0 : 1;
    }

    private static async Task RunTestAsync(string name, Func<Task> test)
    {
        try
        {
            await test().ConfigureAwait(false);
            _passed++;
            Console.WriteLine($"  [PASS] {name}");
        }
        catch (Exception ex)
        {
            _failed++;
            Console.Error.WriteLine($"  [FAIL] {name}: {ex.Message}");
            Console.Error.WriteLine(ex);
        }
    }

    private static void Assert(bool condition, string message)
    {
        if (!condition)
        {
            throw new InvalidOperationException($"Assertion failed: {message}");
        }
    }

    private static Task TestReplayCacheAsync()
    {
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 12, 19, 12, 0, 0, TimeSpan.Zero));
        var cache = new WebhookReplayCache(ttl: TimeSpan.FromMinutes(5), maxEntries: 3, timeProvider: clock);

        Assert(!cache.TryClaim(null), "Null delivery_id must be rejected.");
        Assert(!cache.TryClaim("   "), "Blank delivery_id must be rejected.");

        var id1 = "11111111-1111-4111-8111-111111111111";
        var id2 = "22222222-2222-4222-8222-222222222222";
        var id3 = "33333333-3333-4333-8333-333333333333";
        var id4 = "44444444-4444-4444-8444-444444444444";

        Assert(cache.TryClaim(id1), "First claim of id1 should succeed.");
        Assert(!cache.TryClaim(id1.ToUpperInvariant()), "Case-variant duplicate of id1 must be rejected.");
        Assert(cache.TryClaim(id2), "First claim of id2 should succeed.");
        Assert(cache.TryClaim(id3), "First claim of id3 should succeed.");
        Assert(cache.Count == 3, "Cache should hold 3 entries.");

        // Inserting id4 evicts oldest (id1) to preserve bounded capacity.
        Assert(cache.TryClaim(id4), "First claim of id4 should succeed.");
        Assert(cache.Count == 3, "Cache count must stay bounded at maxEntries=3.");
        Assert(!cache.TryClaim(id2), "id2 should still be cached.");
        Assert(cache.TryClaim(id1), "Evicted id1 can be claimed again.");

        // Advance past TTL -> all entries expire.
        clock.Advance(TimeSpan.FromMinutes(6));
        Assert(cache.Count == 0, "All entries must expire after TTL.");
        Assert(cache.TryClaim(id4), "Expired id4 should be claimable after TTL.");

        return Task.CompletedTask;
    }

    private static async Task TestWebhookEndToEndAsync()
    {
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 12, 19, 12, 0, 0, TimeSpan.Zero));
        await using var app = DosLawEnterpriseApp.Create(
            clientOptions: new DosLawClientOptions
            {
                ApiKey = TestApiKey,
                BaseUrl = "http://127.0.0.1:1/v1/law",
            },
            webhookOptions: new DosLawWebhookOptions
            {
                WebhookPath = "/webhooks/dos-law",
                SigningSecret = TestWebhookSecret,
                Tolerance = TimeSpan.FromSeconds(300),
                MaxBodyBytes = 4096,
                ReplayTtl = TimeSpan.FromMinutes(10),
                MaxReplayEntries = 100,
            },
            timeProvider: clock,
            configureBuilder: ConfigureLoopbackTestHost);

        await app.StartAsync().ConfigureAwait(false);
        var baseUrl = GetServerAddress(app);
        using var http = new HttpClient { BaseAddress = new Uri(baseUrl) };

        // 1. Health endpoint
        var health = await http.GetFromJsonAsync<JsonElement>("/healthz").ConfigureAwait(false);
        Assert(health.GetProperty("ok").GetBoolean(), "/healthz should return ok=true.");
        Assert(health.GetProperty("sdk_version").GetString() == LawConstants.SdkVersion, "/healthz sdk_version mismatch.");

        // 2. Non-POST on webhook route -> 405
        using (var getResp = await http.GetAsync("/webhooks/dos-law").ConfigureAwait(false))
        {
            Assert(getResp.StatusCode == HttpStatusCode.MethodNotAllowed, "GET /webhooks/dos-law must return 405.");
        }

        // 3. All 4 core Legal Watch events + obligation + business risk events -> 200 OK
        var eventExpectations = new (string EventType, string ExpectedAction)[]
        {
            (WebhookEventType.DocumentPublished, "index_new_law"),
            (WebhookEventType.DocumentAmended, "invalidate_law_cache_and_diff"),
            (WebhookEventType.DocumentRepealed, "quarantine_repealed_citations"),
            (WebhookEventType.WikiStale, "refresh_legal_wiki"),
            (WebhookEventType.ObligationImpacted, "trigger_compliance_impact_review"),
            (WebhookEventType.BusinessRiskDetected, "hold_vendor_payments"),
            (WebhookEventType.BusinessStatusChanged, "audit_vendor_tax_status"),
        };

        string? firstDeliveryId = null;
        string? firstBody = null;
        SignedWebhookPayload? firstSigned = null;

        foreach (var (eventType, expectedAction) in eventExpectations)
        {
            var deliveryId = Guid.NewGuid().ToString("D");
            var body = JsonSerializer.Serialize(new
            {
                event_type = eventType,
                delivery_id = deliveryId,
                occurred_at = clock.GetUtcNow().ToString("O"),
                doc_uri = "vn/nd/2020/123-2020-nd-cp",
                doc_number = "123/2020/NĐ-CP",
                tax_code = "0101234567",
                tax_status_code = TaxStatusCode.NotOperatingAtAddress,
                previous_tax_status_code = TaxStatusCode.Active,
            });

            var signed = WebhookVerifier.SignPayload(
                TestWebhookSecret,
                body,
                timestampSec: clock.GetUtcNow().ToUnixTimeSeconds(),
                deliveryId: deliveryId);

            if (firstDeliveryId is null)
            {
                firstDeliveryId = deliveryId;
                firstBody = body;
                firstSigned = signed;
            }

            using var resp = await PostSignedWebhookAsync(http, body, signed.Headers).ConfigureAwait(false);
            Assert(resp.StatusCode == HttpStatusCode.OK, $"Expected 200 for {eventType}, got {resp.StatusCode}.");
            var json = await resp.Content.ReadFromJsonAsync<JsonElement>().ConfigureAwait(false);
            Assert(json.GetProperty("accepted").GetBoolean(), $"Expected accepted=true for {eventType}.");
            Assert(json.GetProperty("action").GetString() == expectedAction, $"Unexpected action for {eventType}.");
            Assert(json.GetProperty("delivery_id").GetString() == deliveryId, $"Unexpected delivery_id for {eventType}.");
        }

        // 4. Replay of already-accepted delivery_id -> 409 Conflict
        using (var replayResp = await PostSignedWebhookAsync(http, firstBody!, firstSigned!.Headers).ConfigureAwait(false))
        {
            Assert(replayResp.StatusCode == HttpStatusCode.Conflict, $"Expected 409 on replay, got {replayResp.StatusCode}.");
            var err = await replayResp.Content.ReadFromJsonAsync<JsonElement>().ConfigureAwait(false);
            Assert(
                err.GetProperty("error").GetProperty("code").GetString() == DosLawWebhookGuard.ErrorDuplicateDelivery,
                "Expected WEBHOOK_DUPLICATE_DELIVERY error code.");
        }

        // 5. Tampered body with valid headers -> 401 Unauthorized
        var tamperedBody = firstBody!.Replace("123/2020/", "999/2020/", StringComparison.Ordinal);
        Assert(!string.Equals(tamperedBody, firstBody, StringComparison.Ordinal), "Tampered body must differ from signed body.");
        using (var tamperResp = await PostSignedWebhookAsync(http, tamperedBody, firstSigned.Headers).ConfigureAwait(false))
        {
            Assert(tamperResp.StatusCode == HttpStatusCode.Unauthorized, $"Expected 401 on tampered body, got {tamperResp.StatusCode}.");
            var err = await tamperResp.Content.ReadFromJsonAsync<JsonElement>().ConfigureAwait(false);
            Assert(
                err.GetProperty("error").GetProperty("code").GetString() == LawErrorCode.WebhookSignatureInvalid,
                "Expected WEBHOOK_SIGNATURE_INVALID on tampered body.");
        }

        // 6. Stale timestamp outside ±300s window -> 401 Unauthorized (WEBHOOK_REPLAY_EXPIRED)
        var staleId = Guid.NewGuid().ToString("D");
        var staleBody = JsonSerializer.Serialize(new
        {
            event_type = WebhookEventType.DocumentAmended,
            delivery_id = staleId,
            occurred_at = clock.GetUtcNow().AddMinutes(-10).ToString("O"),
        });
        var staleSigned = WebhookVerifier.SignPayload(
            TestWebhookSecret,
            staleBody,
            timestampSec: clock.GetUtcNow().AddSeconds(-301).ToUnixTimeSeconds(),
            deliveryId: staleId);
        using (var staleResp = await PostSignedWebhookAsync(http, staleBody, staleSigned.Headers).ConfigureAwait(false))
        {
            Assert(staleResp.StatusCode == HttpStatusCode.Unauthorized, $"Expected 401 on stale timestamp, got {staleResp.StatusCode}.");
            var err = await staleResp.Content.ReadFromJsonAsync<JsonElement>().ConfigureAwait(false);
            Assert(
                err.GetProperty("error").GetProperty("code").GetString() == LawErrorCode.WebhookReplayExpired,
                "Expected WEBHOOK_REPLAY_EXPIRED on stale timestamp.");
        }

        // 7. Header/body delivery_id mismatch -> 401 Unauthorized
        var headerId = Guid.NewGuid().ToString("D");
        var bodyId = Guid.NewGuid().ToString("D");
        var mismatchBody = JsonSerializer.Serialize(new
        {
            event_type = WebhookEventType.DocumentPublished,
            delivery_id = bodyId,
            occurred_at = clock.GetUtcNow().ToString("O"),
        });
        var mismatchSigned = WebhookVerifier.SignPayload(
            TestWebhookSecret,
            mismatchBody,
            timestampSec: clock.GetUtcNow().ToUnixTimeSeconds(),
            deliveryId: headerId);
        using (var mismatchResp = await PostSignedWebhookAsync(http, mismatchBody, mismatchSigned.Headers).ConfigureAwait(false))
        {
            Assert(mismatchResp.StatusCode == HttpStatusCode.Unauthorized, $"Expected 401 on delivery_id mismatch, got {mismatchResp.StatusCode}.");
            var err = await mismatchResp.Content.ReadFromJsonAsync<JsonElement>().ConfigureAwait(false);
            Assert(
                err.GetProperty("error").GetProperty("reason").GetString() == "delivery_id_header_body_mismatch",
                "Expected delivery_id_header_body_mismatch reason.");
        }

        // 8. Malformed JSON with valid signature -> 400 Bad Request
        var badJson = "{not-valid-json";
        var badJsonSigned = WebhookVerifier.SignPayload(
            TestWebhookSecret,
            badJson,
            timestampSec: clock.GetUtcNow().ToUnixTimeSeconds());
        using (var badJsonResp = await PostSignedWebhookAsync(http, badJson, badJsonSigned.Headers).ConfigureAwait(false))
        {
            Assert(badJsonResp.StatusCode == HttpStatusCode.BadRequest, $"Expected 400 on malformed JSON, got {badJsonResp.StatusCode}.");
        }

        // 9. Oversized payload (> 4096 bytes) -> 413 Payload Too Large
        var hugeBody = new string('x', 5000);
        var hugeSigned = WebhookVerifier.SignPayload(
            TestWebhookSecret,
            hugeBody,
            timestampSec: clock.GetUtcNow().ToUnixTimeSeconds());
        using (var hugeResp = await PostSignedWebhookAsync(http, hugeBody, hugeSigned.Headers).ConfigureAwait(false))
        {
            Assert(hugeResp.StatusCode == HttpStatusCode.RequestEntityTooLarge, $"Expected 413 on oversized body, got {hugeResp.StatusCode}.");
            var err = await hugeResp.Content.ReadFromJsonAsync<JsonElement>().ConfigureAwait(false);
            Assert(
                err.GetProperty("error").GetProperty("code").GetString() == DosLawWebhookGuard.ErrorPayloadTooLarge,
                "Expected PAYLOAD_TOO_LARGE error code.");
        }

        await app.StopAsync().ConfigureAwait(false);
    }

    private static async Task TestComplianceGuardEndToEndAsync()
    {
        await using var mockApi = CreateMockDosLegalCoreServer();
        await mockApi.StartAsync().ConfigureAwait(false);
        var mockApiBaseUrl = GetServerAddress(mockApi) + "/v1/law";

        await using var app = DosLawEnterpriseApp.Create(
            clientOptions: new DosLawClientOptions
            {
                ApiKey = TestApiKey,
                BaseUrl = mockApiBaseUrl,
                MaxRetries = 0,
            },
            webhookOptions: new DosLawWebhookOptions
            {
                SigningSecret = TestWebhookSecret,
            },
            configureBuilder: ConfigureLoopbackTestHost);

        await app.StartAsync().ConfigureAwait(false);
        var appBaseUrl = GetServerAddress(app);
        using var http = new HttpClient { BaseAddress = new Uri(appBaseUrl) };

        // 1. Citation audit: operative decree -> ApprovedForExecution = true
        using (var resp = await http.PostAsJsonAsync("/api/compliance/citations/audit", new CitationAuditInput(
            ClaimText: "E-invoices must include seller tax code and digital signature.",
            CitedDocNumber: "123/2020/NĐ-CP",
            CitedArticle: "Điều 10",
            CitedDocUri: "vn/nd/2020/123-2020-nd-cp/art-10",
            AsOfDate: "2026-06-01")).ConfigureAwait(false))
        {
            Assert(resp.StatusCode == HttpStatusCode.OK, $"Expected 200 for operative citation audit, got {resp.StatusCode}.");
            var decision = await resp.Content.ReadFromJsonAsync<CitationAuditDecision>().ConfigureAwait(false);
            Assert(decision is not null, "CitationAuditDecision must deserialize.");
            Assert(decision!.ApprovedForExecution, "Operative supported effective citation should be approved.");
            Assert(!decision.CitedRefIsConsolidatedVbhn, "123/2020/NĐ-CP is not a VBHN.");
            Assert(decision.OperativeEvidenceUris.Count == 1, "Expected 1 operative evidence URI.");
            Assert(decision.ConsolidatedVbhnUris.Count == 1, "Expected 1 separated VBHN reference URI.");
        }

        // 2. Citation audit: consolidated VBHN -> fail-closed ApprovedForExecution = false
        using (var resp = await http.PostAsJsonAsync("/api/compliance/citations/audit", new CitationAuditInput(
            ClaimText: "VAT deduction rules under consolidated text.",
            CitedDocNumber: "01/VBHN-BTC",
            CitedDocUri: "vn/vbhn/2024/01-vbhn-btc",
            AsOfDate: "2026-06-01")).ConfigureAwait(false))
        {
            Assert(resp.StatusCode == HttpStatusCode.OK, $"Expected 200 for VBHN citation audit, got {resp.StatusCode}.");
            var decision = await resp.Content.ReadFromJsonAsync<CitationAuditDecision>().ConfigureAwait(false);
            Assert(decision is not null, "VBHN CitationAuditDecision must deserialize.");
            Assert(!decision!.ApprovedForExecution, "VBHN citation must be rejected for execution authority.");
            Assert(decision.CitedRefIsConsolidatedVbhn, "01/VBHN-BTC must be classified as VBHN.");
            Assert(decision.Warnings.Contains("VBHN_CONSOLIDATED_TEXT_NOT_OPERATIVE_AUTHORITY"), "Expected VBHN warning.");
        }

        // 3. Invoice vendor risk: clean Gate 4 approved seller -> PaymentAllowed = true
        using (var resp = await http.PostAsJsonAsync("/api/compliance/invoices/vendor-risk", new CheckInvoiceVendorRiskRequest
        {
            TaxCode = "0101234567",
            InvoiceDate = "2026-05-15",
            InvoiceAmountVnd = 12_000_000,
            InvoiceType = InvoiceType.VatEinvoice,
        }).ConfigureAwait(false))
        {
            Assert(resp.StatusCode == HttpStatusCode.OK, $"Expected 200 for clean vendor risk, got {resp.StatusCode}.");
            var decision = await resp.Content.ReadFromJsonAsync<InvoicePaymentGateDecision>().ConfigureAwait(false);
            Assert(decision is not null && decision.PaymentAllowed && !decision.HoldPayment && !decision.ExecutionGateBlocked,
                "Clean Gate 4 approved seller should allow payment.");
        }

        // 4. Invoice vendor risk: EXECUTION_GATE_BLOCKED warning -> fail-closed HoldPayment = true
        using (var resp = await http.PostAsJsonAsync("/api/compliance/invoices/vendor-risk", new CheckInvoiceVendorRiskRequest
        {
            TaxCode = "0309998887",
            InvoiceDate = "2026-05-15",
            InvoiceAmountVnd = 50_000_000,
            InvoiceType = InvoiceType.VatEinvoice,
        }).ConfigureAwait(false))
        {
            Assert(resp.StatusCode == HttpStatusCode.OK, $"Expected 200 for warning-gated vendor risk, got {resp.StatusCode}.");
            var decision = await resp.Content.ReadFromJsonAsync<InvoicePaymentGateDecision>().ConfigureAwait(false);
            Assert(decision is not null && !decision.PaymentAllowed && decision.HoldPayment && decision.ExecutionGateBlocked,
                "EXECUTION_GATE_BLOCKED warning must trigger fail-closed payment hold.");
            Assert(decision!.Reason == LawErrorCode.ExecutionGateBlocked, "Expected EXECUTION_GATE_BLOCKED reason.");
        }

        // 5. Invoice vendor risk: HTTP 422 EXECUTION_GATE_BLOCKED API error -> fail-closed HoldPayment = true
        using (var resp = await http.PostAsJsonAsync("/api/compliance/invoices/vendor-risk", new CheckInvoiceVendorRiskRequest
        {
            TaxCode = "0307776665",
            InvoiceDate = "2026-05-15",
            InvoiceAmountVnd = 25_000_000,
            InvoiceType = InvoiceType.VatEinvoice,
        }).ConfigureAwait(false))
        {
            Assert(resp.StatusCode == HttpStatusCode.OK, $"Expected 200 fail-closed decision on 422 gate error, got {resp.StatusCode}.");
            var decision = await resp.Content.ReadFromJsonAsync<InvoicePaymentGateDecision>().ConfigureAwait(false);
            Assert(decision is not null && !decision.PaymentAllowed && decision.HoldPayment && decision.ExecutionGateBlocked,
                "HTTP 422 EXECUTION_GATE_BLOCKED must trigger fail-closed payment hold.");
        }

        // 6. Invoice vendor risk: adverse notice window -> HoldPayment = true
        using (var resp = await http.PostAsJsonAsync("/api/compliance/invoices/vendor-risk", new CheckInvoiceVendorRiskRequest
        {
            TaxCode = "0305554443",
            InvoiceDate = "2026-05-15",
            InvoiceAmountVnd = 18_000_000,
            InvoiceType = InvoiceType.VatEinvoice,
        }).ConfigureAwait(false))
        {
            Assert(resp.StatusCode == HttpStatusCode.OK, $"Expected 200 for adverse vendor risk, got {resp.StatusCode}.");
            var decision = await resp.Content.ReadFromJsonAsync<InvoicePaymentGateDecision>().ConfigureAwait(false);
            Assert(decision is not null && !decision.PaymentAllowed && decision.HoldPayment && !decision.ExecutionGateBlocked,
                "Adverse notice window must hold payment.");
            Assert(decision!.TriggeringNoticeCount == 1, "Expected 1 triggering adverse notice.");
        }

        // 7. Regulatory impact audit: mapped_obligations + VBHN vs operative act separation
        using (var resp = await http.PostAsJsonAsync("/api/compliance/regulatory-impact", new AssessRegulatoryImpactRequest
        {
            DocUri = "vn/nd/2020/123-2020-nd-cp",
            DateA = "2025-01-01",
            DateB = "2025-07-01",
            EntityProfile = new EntityProfile { EntityType = EntityType.Sme, TaxMethod = TaxMethod.Deduction },
        }).ConfigureAwait(false))
        {
            Assert(resp.StatusCode == HttpStatusCode.OK, $"Expected 200 for mapped impact audit, got {resp.StatusCode}.");
            var decision = await resp.Content.ReadFromJsonAsync<RegulatoryImpactAuditDecision>().ConfigureAwait(false);
            Assert(decision is not null, "RegulatoryImpactAuditDecision must deserialize.");
            Assert(decision!.ImpactBasis == RegulatoryImpactBasis.MappedObligations, "Expected mapped_obligations basis.");
            Assert(decision.HasMappedObligationDeltas && !decision.HasUnmappedTextChange, "Expected mapped deltas only.");
            Assert(decision.OperativeAmendingActRefs.Contains("vn/nd/2025/70-2025-nd-cp"), "Operative amending act 70/2025/ND-CP missing.");
            Assert(decision.ConsolidatedVbhnSourceRefs.Contains("vn/vbhn/2025/01-vbhn-btc"), "Consolidated VBHN source missing.");
            Assert(!decision.OperativeAmendingActRefs.Any(r => CanonicalUri.IsConsolidatedLegalDocRef(docUri: r, docNumber: r)),
                "Operative amending acts list must never contain VBHN.");
        }

        // 8. Regulatory impact audit: unmapped_text_change -> manual legal review warning
        using (var resp = await http.PostAsJsonAsync("/api/compliance/regulatory-impact", new AssessRegulatoryImpactRequest
        {
            NodeUri = "vn/luat/2019/38-2019-qh14/art-44",
            DateA = "2025-01-01",
            DateB = "2026-01-01",
            EntityProfile = new EntityProfile { EntityType = EntityType.Llc, TaxMethod = TaxMethod.Deduction },
        }).ConfigureAwait(false))
        {
            Assert(resp.StatusCode == HttpStatusCode.OK, $"Expected 200 for unmapped impact audit, got {resp.StatusCode}.");
            var decision = await resp.Content.ReadFromJsonAsync<RegulatoryImpactAuditDecision>().ConfigureAwait(false);
            Assert(decision is not null, "Unmapped RegulatoryImpactAuditDecision must deserialize.");
            Assert(decision!.ImpactBasis == RegulatoryImpactBasis.UnmappedTextChange, "Expected unmapped_text_change basis.");
            Assert(decision.HasUnmappedTextChange && decision.RequiresManualLegalReview, "Unmapped text change must require manual review.");
            Assert(decision.Warnings.Contains("UNMAPPED_TEXT_CHANGE_MANUAL_REVIEW_REQUIRED"), "Expected unmapped review warning.");
        }

        await app.StopAsync().ConfigureAwait(false);
        await mockApi.StopAsync().ConfigureAwait(false);
    }

    private static async Task TestHsFtaAndProcedureDriftGuardAsync()
    {
        var mockHits = 0;
        var builder = WebApplication.CreateBuilder();
        ConfigureLoopbackTestHost(builder);
        var mockApi = builder.Build();

        mockApi.MapGet("/v1/law/hs-codes", () =>
        {
            Interlocked.Increment(ref mockHits);
            return Results.Ok(new HsCodeSearchResponse
            {
                Total = 2,
                Page = 1,
                Limit = 20,
                Items =
                [
                    new HsCodeSummary
                    {
                        Code = "85171300",
                        CodeFormatted = "8517.13.00",
                        Chapter = "85",
                        Level = 8,
                        DescriptionVi = "Dien thoai thong minh",
                        BestFtaRegime = "EVFTA",
                        SourceUrl = "https://customs.gov.vn/hs/85171300",
                    },
                    new HsCodeSummary
                    {
                        Code = "09012110",
                        CodeFormatted = "0901.21.10",
                        Chapter = "09",
                        Level = 8,
                        DescriptionVi = "Ca phe rang",
                        BestFtaRegime = "ATIGA",
                        SourceUrl = "http://evil.example/hs/09012110",
                    },
                ],
            });
        });

        mockApi.MapGet("/v1/law/hs-codes/{code}", (string code) =>
        {
            Interlocked.Increment(ref mockHits);
            if (code == "85171300")
            {
                return Results.Ok(new HsCodeDetail
                {
                    Code = "85171300",
                    CodeFormatted = "8517.13.00",
                    Chapter = "85",
                    Level = 8,
                    DescriptionVi = "Dien thoai thong minh",
                    BestFtaRegime = "EVFTA",
                    BestFtaCoForm = "EUR.1",
                    SourceDocUri = "vn/nd/2023/26-2023-nd-cp",
                    SourceUrl = "https://customs.gov.vn/hs/85171300",
                    Rates =
                    [
                        new HsTariffRate { Regime = "EVFTA", RatePct = 0, CoForm = "EUR.1" },
                        new HsTariffRate { Regime = "ATIGA", RatePct = 0, CoForm = "Form D" },
                        new HsTariffRate { Regime = "MFN", RatePct = 10 },
                    ],
                });
            }

            if (code == "84713020")
            {
                return Results.Ok(new HsCodeDetail
                {
                    Code = "84713020",
                    CodeFormatted = "8471.30.20",
                    Chapter = "84",
                    Level = 8,
                    DescriptionVi = "MFN only fixture",
                    BestFtaRegime = "EVFTA",
                    BestFtaCoForm = "EUR.1",
                    SourceUrl = "https://customs.gov.vn/hs/84713020",
                    Rates = [new HsTariffRate { Regime = "MFN", RatePct = 0 }],
                });
            }

            if (code == "84713090")
            {
                return Results.Ok(new HsCodeDetail
                {
                    Code = "84713090",
                    CodeFormatted = "8471.30.90",
                    Chapter = "84",
                    Level = 8,
                    DescriptionVi = "Empty rates fixture",
                    SourceUrl = "https://customs.gov.vn/hs/84713090",
                    Rates = [],
                });
            }

            return Results.Ok(new HsCodeDetail
            {
                Code = code,
                CodeFormatted = code,
                Chapter = code[..2],
                Level = code.Length,
                DescriptionVi = "Unsafe URL fixture",
                SourceDocUri = "vn/vbhn/2024/01-vbhn-btc",
                SourceUrl = "javascript:alert(1)",
            });
        });

        mockApi.MapGet("/v1/law/procedures", () =>
        {
            Interlocked.Increment(ref mockHits);
            return Results.Ok(new ProcedureSearchResponse
            {
                Items =
                [
                    new ProcedureSummary
                    {
                        ProcedureCode = "1.002044",
                        Slug = "dang-ky-doanh-nghiep",
                        Name = "Dang ky doanh nghiep",
                        SourceUrl = "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044",
                        HasDriftAlert = false,
                    },
                    new ProcedureSummary
                    {
                        ProcedureCode = "2.002043",
                        Slug = "thu-tuc-drift",
                        Name = "Thu tuc canh bao drift",
                        SourceUrl = "https://dichvucong.gov.vn.evil.com/phish",
                        HasDriftAlert = true,
                    },
                ],
                Pagination = new ProcedurePagination { Page = 1, PageSize = 20, TotalItems = 2, TotalPages = 1 },
                Filters = new ProcedureSearchFilters(),
            });
        });

        mockApi.MapGet("/v1/law/procedures/{codeOrSlug}", (string codeOrSlug) =>
        {
            Interlocked.Increment(ref mockHits);
            if (codeOrSlug == "1.002044")
            {
                return Results.Ok(new ProcedureDetail
                {
                    ProcedureCode = "1.002044",
                    Slug = "dang-ky-doanh-nghiep",
                    Name = "Dang ky doanh nghiep",
                    SourceUrl = "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044",
                    HasDriftAlert = false,
                    LegalBasisCount = 1,
                    LinkedLegalBasisCount = 1,
                    LegalBases =
                    [
                        new ProcedureLegalBasis
                        {
                            DocNumber = "01/2021/ND-CP",
                            DocUri = "vn/nd/2021/01-2021-nd-cp",
                            Title = "Nghi dinh dang ky doanh nghiep",
                            EffectivenessStatus = "effective",
                            DriftAlert = false,
                        },
                    ],
                });
            }

            if (codeOrSlug == "2.002043")
            {
                return Results.Ok(new ProcedureDetail
                {
                    ProcedureCode = "2.002043",
                    Slug = "thu-tuc-drift",
                    Name = "Thu tuc canh bao drift",
                    SourceUrl = "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
                    HasDriftAlert = true,
                    LegalBasisCount = 1,
                    LinkedLegalBasisCount = 1,
                    LegalBases =
                    [
                        new ProcedureLegalBasis
                        {
                            DocNumber = "78/2015/ND-CP",
                            DocUri = "vn/nd/2015/78-2015-nd-cp",
                            Title = "Nghi dinh da het hieu luc",
                            EffectivenessStatus = "expired",
                            DriftAlert = true,
                            DriftSeverity = ProcedureDriftSeverity.Expired,
                            DriftMessage = "Expired on 2021-01-04",
                        },
                    ],
                });
            }

            if (codeOrSlug == "4.000000")
            {
                return Results.Ok(new ProcedureDetail
                {
                    ProcedureCode = "4.000000",
                    Slug = "empty-bases",
                    Name = "Empty legal bases",
                    SourceUrl = "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000000",
                    HasDriftAlert = false,
                    LegalBasisCount = 0,
                    LinkedLegalBasisCount = 0,
                    LegalBases = [],
                });
            }

            if (codeOrSlug == "4.000001")
            {
                return Results.Ok(new ProcedureDetail
                {
                    ProcedureCode = "4.000001",
                    Slug = "mismatched-count",
                    Name = "Mismatched legal basis count",
                    SourceUrl = "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000001",
                    HasDriftAlert = false,
                    LegalBasisCount = 2,
                    LinkedLegalBasisCount = 2,
                    LegalBases =
                    [
                        new ProcedureLegalBasis
                        {
                            DocNumber = "10/2023/ND-CP",
                            DocUri = "vn/nd/2023/10-2023-nd-cp",
                            Title = "Nghi dinh 10/2023",
                            EffectivenessStatus = "effective",
                        },
                    ],
                });
            }

            if (codeOrSlug == "4.000002" || codeOrSlug == "4.000003")
            {
                var st = codeOrSlug == "4.000002" ? "amended" : "future_unknown_status";
                return Results.Ok(new ProcedureDetail
                {
                    ProcedureCode = codeOrSlug,
                    Slug = codeOrSlug,
                    Name = "Non-effective basis fixture",
                    SourceUrl = $"https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc={codeOrSlug}",
                    HasDriftAlert = false,
                    LegalBasisCount = 1,
                    LinkedLegalBasisCount = 1,
                    LegalBases =
                    [
                        new ProcedureLegalBasis
                        {
                            DocNumber = "10/2023/ND-CP",
                            DocUri = "vn/nd/2023/10-2023-nd-cp",
                            Title = "Nghi dinh 10/2023",
                            EffectivenessStatus = st,
                            DriftAlert = false,
                        },
                    ],
                });
            }

            if (codeOrSlug == "4.000004")
            {
                return Results.Ok(new ProcedureDetail
                {
                    ProcedureCode = "4.000004",
                    Slug = "vbhn-only-basis",
                    Name = "VBHN only basis fixture",
                    SourceUrl = "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000004",
                    HasDriftAlert = false,
                    LegalBasisCount = 1,
                    LinkedLegalBasisCount = 1,
                    LegalBases =
                    [
                        new ProcedureLegalBasis
                        {
                            DocNumber = "01/VBHN-BTC",
                            DocUri = "vn/vbhn/2024/01-vbhn-btc",
                            Title = "Van ban hop nhat 01",
                            EffectivenessStatus = "effective",
                            DriftAlert = false,
                        },
                    ],
                });
            }

            return Results.Ok(new ProcedureDetail
            {
                ProcedureCode = codeOrSlug,
                Slug = codeOrSlug,
                Name = "Unverified source",
                SourceUrl = "http://dichvucong.gov.vn/insecure",
                HasDriftAlert = false,
                LegalBasisCount = 1,
                LinkedLegalBasisCount = 1,
                LegalBases =
                [
                    new ProcedureLegalBasis
                    {
                        DocNumber = "10/2023/ND-CP",
                        DocUri = "vn/nd/2023/10-2023-nd-cp",
                        Title = "Nghi dinh 10/2023",
                        EffectivenessStatus = "effective",
                    },
                ],
            });
        });

        await mockApi.StartAsync().ConfigureAwait(false);
        var mockBaseUrl = GetServerAddress(mockApi) + "/v1/law";

        var app = DosLawEnterpriseApp.Create(
            clientOptions: new DosLawClientOptions
            {
                ApiKey = TestApiKey,
                BaseUrl = mockBaseUrl,
                MaxRetries = 0,
            },
            webhookOptions: new DosLawWebhookOptions
            {
                SigningSecret = TestWebhookSecret,
            },
            configureBuilder: ConfigureLoopbackTestHost);

        await app.StartAsync().ConfigureAwait(false);
        var guard = app.Services.GetRequiredService<LegalComplianceGuard>();

        // 1. Pre-HTTP rejections must issue ZERO network calls
        var badHs = await guard.AuditHsTariffAsync(new HsTariffLookupInput("../85171300", "EVFTA")).ConfigureAwait(false);
        Assert(!badHs.Allowed && badHs.ErrorCode == "INVALID_HS_CODE", "Traversal HS code must fail closed pre-HTTP.");

        var badRegime = await guard.AuditHsTariffAsync(new HsTariffLookupInput("8517.13.00", "UNKNOWN_FTA")).ConfigureAwait(false);
        Assert(!badRegime.Allowed && badRegime.ErrorCode == "INVALID_HS_REGIME", "Unknown FTA regime must fail closed pre-HTTP.");

        var badProc = await guard.AuditProcedureLegalBasisDriftAsync(new ProcedureDriftAuditInput("../1.002044")).ConfigureAwait(false);
        Assert(!badProc.Allowed && badProc.ErrorCode == "INVALID_PROCEDURE_CODE_OR_SLUG", "Traversal ProcedureCodeOrSlug must fail closed pre-HTTP.");

        var badLevel = await guard.SearchProceduresAsync(new ProcedureSearchQuery { Level = "galaxy" }).ConfigureAwait(false);
        Assert(!badLevel.Allowed && badLevel.ErrorCode == "INVALID_PROCEDURE_LEVEL", "Invalid procedure level must fail closed pre-HTTP.");

        Assert(Volatile.Read(ref mockHits) == 0, $"Pre-HTTP rejections must make 0 HTTP calls, saw {mockHits}.");

        // 2. Valid HS + EVFTA lookup via Minimal API endpoint
        using var http = new HttpClient { BaseAddress = new Uri(GetServerAddress(app)) };
        using (var resp = await http.PostAsJsonAsync("/api/compliance/hs/lookup", new HsTariffLookupInput("8517.13.00", "evfta", "2026-12-20")).ConfigureAwait(false))
        {
            Assert(resp.StatusCode == HttpStatusCode.OK, $"Expected 200 for HS lookup, got {resp.StatusCode}.");
            var hs = await resp.Content.ReadFromJsonAsync<HsTariffLookupDecision>().ConfigureAwait(false);
            Assert(hs is not null && hs.Allowed && hs.NormalizedHsCode == "85171300" && hs.IsFtaRegime && hs.FtaCoVerificationRequired && hs.CoForm == "EUR.1" && hs.SourceUrlVerified,
                "Valid HS + EVFTA lookup must normalize code and flag C/O verification.");
        }

        // 3. Requested ATIGA resolves Form D (not best_fta_co_form EUR.1) & MFN returns null co_form
        var atigaHs = await guard.AuditHsTariffAsync(new HsTariffLookupInput("8517.13.00", "ATIGA", "2026-12-20")).ConfigureAwait(false);
        Assert(atigaHs.Allowed && atigaHs.Regime == "ATIGA" && atigaHs.IsFtaRegime && atigaHs.CoForm == "Form D",
            "ATIGA must resolve Form D from rates[], not best_fta_co_form EUR.1.");

        var mfnHs = await guard.AuditHsTariffAsync(new HsTariffLookupInput("8517.13.00", "MFN", "2026-12-20")).ConfigureAwait(false);
        Assert(mfnHs.Allowed && !mfnHs.IsFtaRegime && !mfnHs.FtaCoVerificationRequired && mfnHs.CoForm is null,
            "Non-FTA MFN regime must not return an FTA co_form.");

        // 3b. Requested FTA regime missing from rates[] (MFN-only or empty) must fail closed
        var mfnOnlyHs = await guard.AuditHsTariffAsync(new HsTariffLookupInput("84713020", "EVFTA")).ConfigureAwait(false);
        Assert(!mfnOnlyHs.Allowed && mfnOnlyHs.ErrorCode == "HS_REGIME_RATE_NOT_FOUND",
            "Requested EVFTA with MFN-only rates[] must fail closed with HS_REGIME_RATE_NOT_FOUND.");

        var omittedRegimeMismatch = await guard.AuditHsTariffAsync(new HsTariffLookupInput("84713020")).ConfigureAwait(false);
        Assert(!omittedRegimeMismatch.Allowed && omittedRegimeMismatch.ErrorCode == "HS_REGIME_RATE_NOT_FOUND",
            "Omitted regime with unmatched best_fta_regime=EVFTA must fail closed with HS_REGIME_RATE_NOT_FOUND.");

        var emptyRatesHs = await guard.AuditHsTariffAsync(new HsTariffLookupInput("84713090", "EVFTA")).ConfigureAwait(false);
        Assert(!emptyRatesHs.Allowed && emptyRatesHs.ErrorCode == "HS_REGIME_RATE_NOT_FOUND",
            "Requested EVFTA with empty rates[] must fail closed with HS_REGIME_RATE_NOT_FOUND.");

        var emptyNoRegimeHs = await guard.AuditHsTariffAsync(new HsTariffLookupInput("84713090")).ConfigureAwait(false);
        Assert(!emptyNoRegimeHs.Allowed && emptyNoRegimeHs.ErrorCode == "HS_RATES_NOT_FOUND",
            "Empty rates[] without explicit regime must fail closed with HS_RATES_NOT_FOUND.");

        // 4. Unsafe HS source_url fails closed
        var unsafeHs = await guard.AuditHsTariffAsync(new HsTariffLookupInput("09012110")).ConfigureAwait(false);
        Assert(!unsafeHs.Allowed && unsafeHs.ErrorCode == "UNSAFE_HS_SOURCE_URL" && unsafeHs.SourceUrl is null,
            "Unsafe HS source_url must be stripped and fail closed.");

        // 4. HS search sanitizes unsafe URLs
        var hsSearch = await guard.SearchHsCodesAsync(new HsCodeSearchQuery { Q = "phone", Regime = "EVFTA" }).ConfigureAwait(false);
        Assert(hsSearch.Allowed && hsSearch.Total == 2 && hsSearch.UnverifiedSourceUrlCount == 1 && hsSearch.Items[1].SourceUrl is null,
            "HS search must strip unsafe source_url.");

        // 5. Clean TTHC procedure passes with verified dichvucong.gov.vn URL
        using (var resp = await http.PostAsJsonAsync("/api/compliance/procedures/drift-audit", new ProcedureDriftAuditInput("1.002044", "2026-12-23")).ConfigureAwait(false))
        {
            Assert(resp.StatusCode == HttpStatusCode.OK, $"Expected 200 for clean TTHC drift audit, got {resp.StatusCode}.");
            var clean = await resp.Content.ReadFromJsonAsync<ProcedureDriftAuditDecision>().ConfigureAwait(false);
            Assert(clean is not null && clean.Allowed && clean.Decision == "ALLOW_WITH_PORTAL_VERIFICATION" && clean.SourceUrlVerified && !clean.HasDriftAlert,
                "Clean TTHC procedure with verified DVCQG URL should pass.");
        }

        // 6. Expired legal basis triggers fail-closed drift hold
        var drifted = await guard.AuditProcedureLegalBasisDriftAsync(new ProcedureDriftAuditInput("2.002043", "2026-12-23")).ConfigureAwait(false);
        Assert(!drifted.Allowed && drifted.Decision == "HOLD_DRIFT_DETECTED" && drifted.HasDriftAlert && drifted.HumanReviewRequired && drifted.DriftAlerts.Count == 1 && drifted.DriftAlerts[0].DriftSeverity == ProcedureDriftSeverity.Expired,
            "Drifted TTHC procedure must fail closed with HOLD_DRIFT_DETECTED.");

        // 7. Non-HTTPS dichvucong.gov.vn URL fails closed
        var insecure = await guard.AuditProcedureLegalBasisDriftAsync(new ProcedureDriftAuditInput("3.000100")).ConfigureAwait(false);
        Assert(!insecure.Allowed && insecure.Decision == "HOLD_UNVERIFIED_SOURCE" && !insecure.SourceUrlVerified && insecure.SourceUrl is null,
            "http:// dichvucong.gov.vn URL must be stripped and fail closed.");

        // 7b. Empty legal_bases and mismatched legal_basis_count fail closed
        var emptyBases = await guard.AuditProcedureLegalBasisDriftAsync(new ProcedureDriftAuditInput("4.000000")).ConfigureAwait(false);
        Assert(!emptyBases.Allowed && emptyBases.Decision == "HOLD_NO_LEGAL_BASIS" && emptyBases.HumanReviewRequired,
            "Empty legal_bases must fail closed with HOLD_NO_LEGAL_BASIS.");

        var mismatched = await guard.AuditProcedureLegalBasisDriftAsync(new ProcedureDriftAuditInput("4.000001")).ConfigureAwait(false);
        Assert(!mismatched.Allowed && mismatched.Decision == "HOLD_UNLINKED_LEGAL_BASIS" && mismatched.UnlinkedLegalBasisCount == 1,
            "Mismatched legal_basis_count vs evaluated bases must fail closed with HOLD_UNLINKED_LEGAL_BASIS.");

        var amendedBasis = await guard.AuditProcedureLegalBasisDriftAsync(new ProcedureDriftAuditInput("4.000002")).ConfigureAwait(false);
        Assert(!amendedBasis.Allowed && amendedBasis.Decision == "HOLD_DRIFT_DETECTED",
            "Amended effectiveness_status must fail closed even when drift_alert=false.");

        var unknownStatus = await guard.AuditProcedureLegalBasisDriftAsync(new ProcedureDriftAuditInput("4.000003")).ConfigureAwait(false);
        Assert(!unknownStatus.Allowed && unknownStatus.Decision == "HOLD_DRIFT_DETECTED",
            "Unknown effectiveness_status must fail closed with HOLD_DRIFT_DETECTED.");

        var vbhnOnly = await guard.AuditProcedureLegalBasisDriftAsync(new ProcedureDriftAuditInput("4.000004")).ConfigureAwait(false);
        Assert(!vbhnOnly.Allowed && vbhnOnly.Decision == "HOLD_CONSOLIDATED_BASIS_ONLY" && vbhnOnly.ErrorCode == "TTHC_CONSOLIDATED_VBHN_ONLY",
            "VBHN-only TTHC legal_bases must fail closed with HOLD_CONSOLIDATED_BASIS_ONLY.");

        // 8. TTHC search blocks spoofed dichvucong.gov.vn.evil.com URL & aggregates drift
        var procSearch = await guard.SearchProceduresAsync(new ProcedureSearchQuery { Q = "doanh nghiep", Level = ProcedureLevel.Ministry }).ConfigureAwait(false);
        Assert(procSearch.Allowed && procSearch.HasAnyDriftAlert && procSearch.UnverifiedSourceUrlCount == 1 && procSearch.Items[1].SourceUrl is null,
            "TTHC search must block spoofed DVCQG host and aggregate drift.");

        await app.StopAsync().ConfigureAwait(false);
        await mockApi.StopAsync().ConfigureAwait(false);
    }

    private static WebApplication CreateMockDosLegalCoreServer()
    {
        var builder = WebApplication.CreateBuilder();
        ConfigureLoopbackTestHost(builder);
        var mock = builder.Build();

        mock.MapPost("/v1/law/citations/verify", async (HttpContext ctx) =>
        {
            var req = await ctx.Request.ReadFromJsonAsync<VerifyCitationRequest>().ConfigureAwait(false);
            var isVbhn = CanonicalUri.IsConsolidatedLegalDocRef(docNumber: req?.CitedDocNumber);

            if (isVbhn)
            {
                return Results.Ok(new VerifyCitationResponse
                {
                    Verdict = CitationVerdict.Supported,
                    CitationExists = true,
                    EffectiveOnDate = true,
                    EvidencePack = new EvidencePack
                    {
                        QueryAsOfDate = req?.AsOfDate ?? "2026-06-01",
                        AnswerMode = AnswerMode.Knowledge,
                        Confidence = ConfidenceLevel.High,
                        Evidence =
                        [
                            new EvidenceItem
                            {
                                NodeUri = "vn/vbhn/2024/01-vbhn-btc",
                                VersionId = "00000000-0000-4000-8000-000000000001",
                                DocNumber = "01/VBHN-BTC",
                                QualityTier = QualityTier.Gold,
                                EffectivenessAtDate = EffectivenessStatus.Effective,
                                Excerpt = "Văn bản hợp nhất tham khảo.",
                                OfficialUrl = "https://vbpl.vn/example-vbhn",
                            },
                        ],
                    },
                });
            }

            return Results.Ok(new VerifyCitationResponse
            {
                Verdict = CitationVerdict.Supported,
                CitationExists = true,
                EffectiveOnDate = true,
                EvidencePack = new EvidencePack
                {
                    QueryAsOfDate = req?.AsOfDate ?? "2026-06-01",
                    AnswerMode = AnswerMode.Execution,
                    Confidence = ConfidenceLevel.High,
                    Evidence =
                    [
                        new EvidenceItem
                        {
                            NodeUri = "vn/nd/2020/123-2020-nd-cp/art-10",
                            VersionId = "00000000-0000-4000-8000-000000000002",
                            DocNumber = "123/2020/NĐ-CP",
                            QualityTier = QualityTier.Gold,
                            EffectivenessAtDate = EffectivenessStatus.Effective,
                            Excerpt = "Nội dung của hóa đơn điện tử.",
                            OfficialUrl = "https://vbpl.vn/example-nd123",
                        },
                        new EvidenceItem
                        {
                            NodeUri = "vn/vbhn/2025/02-vbhn-btc",
                            VersionId = "00000000-0000-4000-8000-000000000003",
                            DocNumber = "02/VBHN-BTC",
                            QualityTier = QualityTier.Silver,
                            EffectivenessAtDate = EffectivenessStatus.Effective,
                            Excerpt = "Văn bản hợp nhất tham khảo thêm.",
                            OfficialUrl = "https://vbpl.vn/example-vbhn-2",
                        },
                    ],
                },
            });
        });

        mock.MapPost("/v1/law/risk/invoice-check", async (HttpContext ctx) =>
        {
            var req = await ctx.Request.ReadFromJsonAsync<CheckInvoiceVendorRiskRequest>().ConfigureAwait(false);
            var mst = req?.TaxCode ?? string.Empty;

            if (mst == "0307776665")
            {
                return Results.Json(new
                {
                    error = new
                    {
                        code = LawErrorCode.ExecutionGateBlocked,
                        message = "Gate 4 human-approved compliance rule required before execution.",
                    },
                }, statusCode: StatusCodes.Status422UnprocessableEntity);
            }

            if (mst == "0309998887")
            {
                return Results.Ok(new CheckInvoiceVendorRiskResponse
                {
                    TaxCode = mst,
                    InvoiceDate = req!.InvoiceDate,
                    TemporalVerdict = InvoiceTemporalVerdict.VerificationRequiredUnapprovedRule,
                    ApplicableRegime = new ApplicableInvoiceRegime
                    {
                        RegimeLabel = "Pending Gate 4 review",
                        Gate4Approved = false,
                    },
                    Warnings = [LawErrorCode.ExecutionGateBlocked],
                    BusinessRiskSummary = new CheckBusinessRiskResponse
                    {
                        TaxCode = mst,
                        OverallStatus = BusinessRiskOverallStatus.NoAdverseRecord,
                    },
                });
            }

            if (mst == "0305554443")
            {
                return Results.Ok(new CheckInvoiceVendorRiskResponse
                {
                    TaxCode = mst,
                    InvoiceDate = req!.InvoiceDate,
                    TemporalVerdict = InvoiceTemporalVerdict.IssuedDuringAdverseNoticeWindow,
                    ApplicableRegime = new ApplicableInvoiceRegime
                    {
                        RegimeLabel = "Post-2025-07-01 cashless regime",
                        Gate4Approved = true,
                        CashlessThresholdVnd = 5_000_000,
                        CashlessProofRequired = CashlessProofRequirement.Mandatory,
                    },
                    TriggeringNotices =
                    [
                        new RiskEvidenceSignal
                        {
                            RecordId = "00000000-0000-4000-8000-000000000010",
                            NoticeType = BusinessRiskNoticeType.TaxAbandonedAddress,
                            SourceName = "GDT Public Disclosure",
                            NoticeNumber = "TB-2026-001",
                            IssuingAuthority = "Cục Thuế TP.HCM",
                            NoticeDate = "2026-05-01",
                            StatusSummaryVerbatim = "Người nộp thuế không hoạt động tại địa chỉ đã đăng ký.",
                            SourceUrl = "https://tracuunnt.gdt.gov.vn",
                            SyncedAt = "2026-05-15T00:00:00Z",
                            MatchConfidence = BusinessRiskMatchConfidence.ExactMst,
                            IsActive = true,
                        },
                    ],
                    BusinessRiskSummary = new CheckBusinessRiskResponse
                    {
                        TaxCode = mst,
                        OverallStatus = BusinessRiskOverallStatus.AdverseBulletinRecorded,
                    },
                });
            }

            return Results.Ok(new CheckInvoiceVendorRiskResponse
            {
                TaxCode = mst,
                InvoiceDate = req!.InvoiceDate,
                TemporalVerdict = InvoiceTemporalVerdict.NoNoticeRecordedVerifyDirectly,
                ApplicableRegime = new ApplicableInvoiceRegime
                {
                    RegimeLabel = "Post-2025-07-01 cashless regime",
                    Gate4Approved = true,
                    CashlessThresholdVnd = 5_000_000,
                    CashlessProofRequired = CashlessProofRequirement.Mandatory,
                },
                BusinessRiskSummary = new CheckBusinessRiskResponse
                {
                    TaxCode = mst,
                    OverallStatus = BusinessRiskOverallStatus.NoAdverseRecord,
                    OfficialDeepLinks = new OfficialDeepLinks
                    {
                        GdtTaxpayerLookup = "https://tracuunnt.gdt.gov.vn",
                        GdtInvoiceRiskLookup = "https://tracuuhoadon.gdt.gov.vn",
                    },
                },
            });
        });

        mock.MapPost("/v1/law/compliance/impact", async (HttpContext ctx) =>
        {
            var req = await ctx.Request.ReadFromJsonAsync<AssessRegulatoryImpactRequest>().ConfigureAwait(false);
            var target = req?.NodeUri ?? req?.DocUri ?? "vn/nd/2020/123-2020-nd-cp";

            if (target.Contains("38-2019-qh14", StringComparison.Ordinal))
            {
                return Results.Ok(new AssessRegulatoryImpactResponse
                {
                    TargetUri = target,
                    DateA = req!.DateA,
                    DateB = req.DateB,
                    ImpactLevel = RegulatoryImpactLevel.Medium,
                    ImpactBasis = RegulatoryImpactBasis.UnmappedTextChange,
                    HumanReviewRequired = true,
                    DiffSummary = new RegulatoryImpactDiffSummary
                    {
                        NodeUri = target,
                        Changed = true,
                        ReplacedHunks = 2,
                        OperativeAmendingActs =
                        [
                            new OperativeAmendingAct
                            {
                                DocUri = "vn/luat/2024/56-2024-qh15",
                                DocNumber = "56/2024/QH15",
                                EffectiveDate = "2025-01-01",
                                RelationType = CoreRelationType.Amends,
                            },
                        ],
                    },
                });
            }

            return Results.Ok(new AssessRegulatoryImpactResponse
            {
                TargetUri = target,
                DateA = req!.DateA,
                DateB = req.DateB,
                ImpactLevel = RegulatoryImpactLevel.High,
                ImpactBasis = RegulatoryImpactBasis.MappedObligations,
                AffectedRuleCodes = ["EINVOICE_POS_MANDATE"],
                HumanReviewRequired = true,
                AddedObligations =
                [
                    new ComplianceObligation
                    {
                        RuleId = "00000000-0000-4000-8000-000000000099",
                        RuleCode = "EINVOICE_POS_MANDATE",
                        Domain = "einvoice",
                        Title = "POS cash register e-invoice mandate",
                        Status = "human_approved",
                    },
                ],
                DiffSummary = new RegulatoryImpactDiffSummary
                {
                    NodeUri = target,
                    Changed = true,
                    AddedHunks = 3,
                    OperativeAmendingActs =
                    [
                        new OperativeAmendingAct
                        {
                            DocUri = "vn/nd/2025/70-2025-nd-cp",
                            DocNumber = "70/2025/NĐ-CP",
                            EffectiveDate = "2025-06-01",
                            RelationType = CoreRelationType.Amends,
                        },
                        // Include a VBHN entry to verify LegalComplianceGuard classifies it out of operative acts.
                        new OperativeAmendingAct
                        {
                            DocUri = "vn/vbhn/2025/01-vbhn-btc",
                            DocNumber = "01/VBHN-BTC",
                            EffectiveDate = "2025-06-15",
                            RelationType = CoreRelationType.Amends,
                        },
                    ],
                    ConsolidatedSourceDocUri = "vn/vbhn/2025/01-vbhn-btc",
                    ConsolidatedSourceDocNumber = "01/VBHN-BTC",
                },
            });
        });

        return mock;
    }

    private static async Task<HttpResponseMessage> PostSignedWebhookAsync(
        HttpClient http,
        string rawBody,
        IReadOnlyDictionary<string, string> headers)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, "/webhooks/dos-law")
        {
            Content = new StringContent(rawBody, Encoding.UTF8, "application/json"),
        };
        foreach (var kv in headers)
        {
            req.Headers.TryAddWithoutValidation(kv.Key, kv.Value);
        }

        return await http.SendAsync(req).ConfigureAwait(false);
    }

    private static void ConfigureLoopbackTestHost(WebApplicationBuilder builder)
    {
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
    }

    private static string GetServerAddress(WebApplication app)
    {
        var server = app.Services.GetRequiredService<IServer>();
        var addresses = server.Features.Get<IServerAddressesFeature>()?.Addresses;
        var address = addresses?.FirstOrDefault()
            ?? throw new InvalidOperationException("Failed to resolve bound loopback Kestrel address.");
        return address.TrimEnd('/');
    }
}
