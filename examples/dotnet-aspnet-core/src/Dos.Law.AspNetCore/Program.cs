using Dos.Law;
using Dos.Law.AspNetCore;

var app = DosLawEnterpriseApp.Create(args);
await app.RunAsync();

namespace Dos.Law.AspNetCore
{
    /// <summary>
    /// Reusable ASP.NET Core 8+ Minimal API application factory for both production hosting
    /// and zero-dependency offline loopback Kestrel integration tests.
    /// </summary>
    public static class DosLawEnterpriseApp
    {
        /// <summary>
        /// Builds and configures the ASP.NET Core Minimal API host with HMAC webhook middleware
        /// and legal compliance guard endpoints.
        /// </summary>
        public static WebApplication Create(
            string[]? args = null,
            DosLawClientOptions? clientOptions = null,
            DosLawWebhookOptions? webhookOptions = null,
            TimeProvider? timeProvider = null,
            Action<WebApplicationBuilder>? configureBuilder = null)
        {
            var builder = WebApplication.CreateBuilder(args ?? Array.Empty<string>());
            configureBuilder?.Invoke(builder);

            var resolvedClientOptions = clientOptions ?? new DosLawClientOptions
            {
                ApiKey = Environment.GetEnvironmentVariable("DOS_API_KEY") ?? "dos_sk_unconfigured_placeholder",
                BaseUrl = Environment.GetEnvironmentVariable("DOS_LAW_BASE_URL") ?? LawConstants.DefaultBaseUrl,
            };

            var resolvedWebhookOptions = webhookOptions ?? new DosLawWebhookOptions
            {
                WebhookPath = Environment.GetEnvironmentVariable("DOS_LEGAL_WEBHOOK_PATH") ?? "/webhooks/dos-law",
                SigningSecret = Environment.GetEnvironmentVariable("DOS_LEGAL_WEBHOOK_SECRET") ?? string.Empty,
                Tolerance = TimeSpan.FromSeconds(ParsePositiveInt("DOS_LEGAL_WEBHOOK_TOLERANCE_SECONDS", LawConstants.DefaultWebhookToleranceSeconds)),
                MaxBodyBytes = ParsePositiveInt("DOS_LEGAL_WEBHOOK_MAX_BODY_BYTES", 256 * 1024),
            };

            var resolvedTime = timeProvider ?? TimeProvider.System;

            builder.Services.AddSingleton(resolvedTime);
            builder.Services.AddSingleton(resolvedWebhookOptions);
            builder.Services.AddSingleton(sp => new WebhookReplayCache(
                ttl: resolvedWebhookOptions.ReplayTtl,
                maxEntries: resolvedWebhookOptions.MaxReplayEntries,
                timeProvider: sp.GetRequiredService<TimeProvider>()));
            builder.Services.AddSingleton(sp => new DosLawWebhookGuard(
                sp.GetRequiredService<DosLawWebhookOptions>(),
                sp.GetRequiredService<WebhookReplayCache>(),
                sp.GetRequiredService<TimeProvider>()));
            builder.Services.AddSingleton<DosLawWebhookMiddleware>();
            builder.Services.AddSingleton(_ => new DosLawClient(resolvedClientOptions));
            builder.Services.AddSingleton<LegalComplianceGuard>();

            var app = builder.Build();
            app.UseMiddleware<DosLawWebhookMiddleware>();

            app.MapGet("/healthz", () => Results.Ok(new
            {
                ok = true,
                service = "dos-law-aspnet-core",
                sdk_version = LawConstants.SdkVersion,
            }));

            app.MapPost(resolvedWebhookOptions.WebhookPath, (HttpContext httpContext) =>
            {
                if (!httpContext.Items.TryGetValue(DosLawWebhookMiddleware.DispatchResultItemKey, out var rawDispatch) ||
                    rawDispatch is not WebhookDispatchResult dispatch)
                {
                    return Results.Json(new
                    {
                        error = new
                        {
                            code = LawErrorCode.WebhookSignatureInvalid,
                            reason = "missing_verified_webhook_context",
                        },
                    }, statusCode: StatusCodes.Status401Unauthorized);
                }

                return Results.Ok(new
                {
                    accepted = true,
                    delivery_id = dispatch.DeliveryId,
                    event_type = dispatch.EventType,
                    action = dispatch.Action,
                    summary = dispatch.Summary,
                    target_ref = dispatch.TargetRef,
                });
            });

            app.MapPost("/api/compliance/citations/audit", async (
                CitationAuditInput input,
                LegalComplianceGuard guard,
                CancellationToken ct) =>
            {
                try
                {
                    var decision = await guard.AuditCitationAsync(input, ct).ConfigureAwait(false);
                    return Results.Ok(decision);
                }
                catch (ArgumentException ex)
                {
                    return Results.BadRequest(new { error = new { code = "INVALID_REQUEST", message = ex.Message } });
                }
            });

            app.MapPost("/api/compliance/invoices/vendor-risk", async (
                CheckInvoiceVendorRiskRequest request,
                LegalComplianceGuard guard,
                CancellationToken ct) =>
            {
                try
                {
                    var decision = await guard.EvaluateInvoiceVendorRiskAsync(request, ct).ConfigureAwait(false);
                    return Results.Ok(decision);
                }
                catch (ArgumentException ex)
                {
                    return Results.BadRequest(new { error = new { code = "INVALID_REQUEST", message = ex.Message } });
                }
            });

            app.MapPost("/api/compliance/regulatory-impact", async (
                AssessRegulatoryImpactRequest request,
                LegalComplianceGuard guard,
                CancellationToken ct) =>
            {
                try
                {
                    var decision = await guard.AuditRegulatoryImpactAsync(request, ct).ConfigureAwait(false);
                    return Results.Ok(decision);
                }
                catch (ArgumentException ex)
                {
                    return Results.BadRequest(new { error = new { code = "INVALID_REQUEST", message = ex.Message } });
                }
            });

            app.MapPost("/api/compliance/hs/lookup", async (
                HsTariffLookupInput input,
                LegalComplianceGuard guard,
                CancellationToken ct) =>
            {
                var decision = await guard.AuditHsTariffAsync(input, ct).ConfigureAwait(false);
                return Results.Ok(decision);
            });

            app.MapPost("/api/compliance/procedures/drift-audit", async (
                ProcedureDriftAuditInput input,
                LegalComplianceGuard guard,
                CancellationToken ct) =>
            {
                var decision = await guard.AuditProcedureLegalBasisDriftAsync(input, ct).ConfigureAwait(false);
                return Results.Ok(decision);
            });

            return app;
        }

        private static int ParsePositiveInt(string envVar, int fallback)
        {
            var raw = Environment.GetEnvironmentVariable(envVar);
            return int.TryParse(raw, out var parsed) && parsed > 0 ? parsed : fallback;
        }
    }
}
