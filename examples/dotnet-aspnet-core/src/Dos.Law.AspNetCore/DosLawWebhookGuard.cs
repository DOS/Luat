using System.Text.Json;
using Microsoft.Extensions.Primitives;

namespace Dos.Law.AspNetCore;

/// <summary>
/// Configuration options for DOS Legal Watch HMAC webhook verification and replay protection.
/// </summary>
public sealed class DosLawWebhookOptions
{
    /// <summary>Webhook path intercepted by <see cref="DosLawWebhookMiddleware"/>.</summary>
    public string WebhookPath { get; set; } = "/webhooks/dos-law";

    /// <summary>HMAC-SHA256 signing secret (<c>&gt;= 16</c> characters). Fail-closed if missing or too short.</summary>
    public string SigningSecret { get; set; } = string.Empty;

    /// <summary>Timestamp replay tolerance window (default ±5 minutes / 300s).</summary>
    public TimeSpan Tolerance { get; set; } = WebhookVerifier.DefaultTolerance;

    /// <summary>Maximum accepted raw HTTP request body size in bytes (default 256 KiB).</summary>
    public int MaxBodyBytes { get; set; } = 256 * 1024;

    /// <summary>Deduplication TTL for seen <c>X-DOS-Legal-Delivery-Id</c> UUIDs (default 10 minutes).</summary>
    public TimeSpan ReplayTtl { get; set; } = TimeSpan.FromMinutes(10);

    /// <summary>Maximum number of delivery IDs kept in the bounded replay cache (default 10,000).</summary>
    public int MaxReplayEntries { get; set; } = 10_000;
}

/// <summary>
/// Result of dispatching a verified DOS Legal Watch or Business Risk <see cref="WebhookEvent"/>.
/// </summary>
public sealed record WebhookDispatchResult(
    string EventType,
    string DeliveryId,
    string Action,
    string Summary,
    string? TargetRef = null);

/// <summary>
/// Structured outcome produced by <see cref="DosLawWebhookGuard"/>.
/// </summary>
public sealed record WebhookGuardOutcome(
    int StatusCode,
    bool Accepted,
    string? ErrorCode = null,
    string? Reason = null,
    string? DeliveryId = null,
    WebhookEvent? Event = null,
    WebhookDispatchResult? DispatchResult = null);

/// <summary>
/// Fail-closed HMAC-SHA256 webhook verifier, payload size guard, replay/idempotency guard,
/// and event dispatcher for DOS Legal Watch webhooks.
/// </summary>
public sealed class DosLawWebhookGuard
{
    /// <summary>Error code returned when a request body exceeds <see cref="DosLawWebhookOptions.MaxBodyBytes"/>.</summary>
    public const string ErrorPayloadTooLarge = "PAYLOAD_TOO_LARGE";

    /// <summary>Error code returned when a valid <c>delivery_id</c> has already been processed within TTL.</summary>
    public const string ErrorDuplicateDelivery = "WEBHOOK_DUPLICATE_DELIVERY";

    /// <summary>Error code returned when verified bytes are not a valid <see cref="WebhookEvent"/> JSON object.</summary>
    public const string ErrorInvalidPayload = "INVALID_WEBHOOK_PAYLOAD";

    private readonly DosLawWebhookOptions _options;
    private readonly WebhookReplayCache _replayCache;
    private readonly TimeProvider _timeProvider;

    /// <summary>Initializes a new <see cref="DosLawWebhookGuard"/>.</summary>
    public DosLawWebhookGuard(
        DosLawWebhookOptions options,
        WebhookReplayCache? replayCache = null,
        TimeProvider? timeProvider = null)
    {
        ArgumentNullException.ThrowIfNull(options);
        if (options.MaxBodyBytes <= 0)
        {
            throw new ArgumentOutOfRangeException(nameof(options), "MaxBodyBytes must be greater than zero.");
        }

        _options = options;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _replayCache = replayCache ?? new WebhookReplayCache(
            ttl: options.ReplayTtl,
            maxEntries: options.MaxReplayEntries,
            timeProvider: _timeProvider);
    }

    /// <summary>Configured webhook options.</summary>
    public DosLawWebhookOptions Options => _options;

    /// <summary>
    /// Validates body size, constant-time HMAC-SHA256 signature, replay window, JSON schema,
    /// and <c>delivery_id</c> idempotency against ASP.NET Core multi-value headers.
    /// </summary>
    public WebhookGuardOutcome ValidateAndDispatch(
        ReadOnlySpan<byte> rawBody,
        IEnumerable<KeyValuePair<string, StringValues>> headers)
    {
        ArgumentNullException.ThrowIfNull(headers);

        if (rawBody.Length > _options.MaxBodyBytes)
        {
            return new WebhookGuardOutcome(
                StatusCode: StatusCodes.Status413PayloadTooLarge,
                Accepted: false,
                ErrorCode: ErrorPayloadTooLarge,
                Reason: $"payload_exceeds_{_options.MaxBodyBytes}_bytes");
        }

        var verification = WebhookVerifier.VerifySignature(
            _options.SigningSecret,
            rawBody,
            headers,
            _options.Tolerance,
            _timeProvider.GetUtcNow());

        if (!verification.Valid || string.IsNullOrEmpty(verification.DeliveryId))
        {
            return new WebhookGuardOutcome(
                StatusCode: StatusCodes.Status401Unauthorized,
                Accepted: false,
                ErrorCode: verification.Code ?? LawErrorCode.WebhookSignatureInvalid,
                Reason: verification.Reason ?? "invalid_signature",
                DeliveryId: verification.DeliveryId);
        }

        WebhookEvent parsedEvent;
        try
        {
            parsedEvent = WebhookVerifier.ParseWebhookEvent(rawBody);
        }
        catch (JsonException)
        {
            return new WebhookGuardOutcome(
                StatusCode: StatusCodes.Status400BadRequest,
                Accepted: false,
                ErrorCode: ErrorInvalidPayload,
                Reason: "malformed_json_payload",
                DeliveryId: verification.DeliveryId);
        }

        if (string.IsNullOrWhiteSpace(parsedEvent.EventType))
        {
            return new WebhookGuardOutcome(
                StatusCode: StatusCodes.Status400BadRequest,
                Accepted: false,
                ErrorCode: ErrorInvalidPayload,
                Reason: "missing_event_type",
                DeliveryId: verification.DeliveryId);
        }

        if (!string.IsNullOrWhiteSpace(parsedEvent.DeliveryId) &&
            !string.Equals(parsedEvent.DeliveryId.Trim(), verification.DeliveryId, StringComparison.OrdinalIgnoreCase))
        {
            return new WebhookGuardOutcome(
                StatusCode: StatusCodes.Status401Unauthorized,
                Accepted: false,
                ErrorCode: LawErrorCode.WebhookSignatureInvalid,
                Reason: "delivery_id_header_body_mismatch",
                DeliveryId: verification.DeliveryId);
        }

        if (string.IsNullOrWhiteSpace(parsedEvent.DeliveryId))
        {
            parsedEvent.DeliveryId = verification.DeliveryId;
        }

        // Claim delivery_id only AFTER cryptographic verification and payload validation succeed,
        // preventing unauthenticated attackers from polluting the bounded replay cache.
        if (!_replayCache.TryClaim(verification.DeliveryId))
        {
            return new WebhookGuardOutcome(
                StatusCode: StatusCodes.Status409Conflict,
                Accepted: false,
                ErrorCode: ErrorDuplicateDelivery,
                Reason: "duplicate_delivery_id",
                DeliveryId: verification.DeliveryId);
        }

        var dispatch = DispatchEvent(parsedEvent, verification.DeliveryId);
        return new WebhookGuardOutcome(
            StatusCode: StatusCodes.Status200OK,
            Accepted: true,
            DeliveryId: verification.DeliveryId,
            Event: parsedEvent,
            DispatchResult: dispatch);
    }

    /// <summary>
    /// Maps a verified <see cref="WebhookEvent"/> to its enterprise workflow action.
    /// Covers all 4 core Legal Watch events plus compliance &amp; Business Risk events.
    /// </summary>
    public static WebhookDispatchResult DispatchEvent(WebhookEvent evt, string verifiedDeliveryId)
    {
        ArgumentNullException.ThrowIfNull(evt);
        var targetRef = evt.NodeUri ?? evt.DocUri ?? evt.TaxCode;

        return evt.EventType switch
        {
            WebhookEventType.DocumentPublished => new WebhookDispatchResult(
                EventType: evt.EventType,
                DeliveryId: verifiedDeliveryId,
                Action: "index_new_law",
                Summary: $"New legal instrument published: {evt.DocNumber ?? targetRef ?? "unknown"}.",
                TargetRef: targetRef),

            WebhookEventType.DocumentAmended => new WebhookDispatchResult(
                EventType: evt.EventType,
                DeliveryId: verifiedDeliveryId,
                Action: "invalidate_law_cache_and_diff",
                Summary: $"Legal instrument amended: {evt.DocNumber ?? targetRef ?? "unknown"}; schedule clause diff & regulatory impact review.",
                TargetRef: targetRef),

            WebhookEventType.DocumentRepealed => new WebhookDispatchResult(
                EventType: evt.EventType,
                DeliveryId: verifiedDeliveryId,
                Action: "quarantine_repealed_citations",
                Summary: $"Legal instrument repealed: {evt.DocNumber ?? targetRef ?? "unknown"}; flag dependent templates and policies.",
                TargetRef: targetRef),

            WebhookEventType.WikiStale => new WebhookDispatchResult(
                EventType: evt.EventType,
                DeliveryId: verifiedDeliveryId,
                Action: "refresh_legal_wiki",
                Summary: $"Legal Wiki synthesis marked stale for {targetRef ?? "topic"}; refresh cached summaries.",
                TargetRef: targetRef),

            WebhookEventType.ObligationImpacted => new WebhookDispatchResult(
                EventType: evt.EventType,
                DeliveryId: verifiedDeliveryId,
                Action: "trigger_compliance_impact_review",
                Summary: $"Statutory compliance obligation impacted ({evt.DocNumber ?? targetRef ?? "rule"}); escalate to legal reviewer.",
                TargetRef: targetRef),

            WebhookEventType.BusinessRiskDetected => new WebhookDispatchResult(
                EventType: evt.EventType,
                DeliveryId: verifiedDeliveryId,
                Action: "hold_vendor_payments",
                Summary: $"Adverse Business Risk signal detected for MST {evt.TaxCode ?? "unknown"}; hold pending ERP invoice payouts.",
                TargetRef: targetRef),

            WebhookEventType.BusinessStatusChanged => new WebhookDispatchResult(
                EventType: evt.EventType,
                DeliveryId: verifiedDeliveryId,
                Action: "audit_vendor_tax_status",
                Summary: $"Taxpayer status changed for MST {evt.TaxCode ?? "unknown"} ({evt.PreviousTaxStatusCode ?? "?"} -> {evt.TaxStatusCode ?? "?"}).",
                TargetRef: targetRef),

            _ => new WebhookDispatchResult(
                EventType: evt.EventType,
                DeliveryId: verifiedDeliveryId,
                Action: "log_unrecognized_event",
                Summary: $"Accepted forward-compatible webhook event '{evt.EventType}' for audit logging.",
                TargetRef: targetRef),
        };
    }
}

/// <summary>
/// ASP.NET Core <see cref="IMiddleware"/> enforcing bounded raw-body reads, constant-time HMAC-SHA256
/// signature verification, ±5-minute replay window checks, and <c>delivery_id</c> idempotency
/// on the configured DOS Legal Watch webhook path.
/// </summary>
public sealed class DosLawWebhookMiddleware : IMiddleware
{
    /// <summary><see cref="HttpContext.Items"/> key for the verified <see cref="WebhookEvent"/>.</summary>
    public const string VerifiedEventItemKey = "DosLaw.Webhook.VerifiedEvent";

    /// <summary><see cref="HttpContext.Items"/> key for the <see cref="WebhookDispatchResult"/>.</summary>
    public const string DispatchResultItemKey = "DosLaw.Webhook.DispatchResult";

    private readonly DosLawWebhookGuard _guard;

    /// <summary>Initializes a new <see cref="DosLawWebhookMiddleware"/>.</summary>
    public DosLawWebhookMiddleware(DosLawWebhookGuard guard)
    {
        _guard = guard ?? throw new ArgumentNullException(nameof(guard));
    }

    /// <inheritdoc />
    public async Task InvokeAsync(HttpContext context, RequestDelegate next)
    {
        if (!context.Request.Path.Equals(_guard.Options.WebhookPath, StringComparison.OrdinalIgnoreCase))
        {
            await next(context).ConfigureAwait(false);
            return;
        }

        if (!HttpMethods.IsPost(context.Request.Method))
        {
            context.Response.StatusCode = StatusCodes.Status405MethodNotAllowed;
            context.Response.Headers.Allow = HttpMethods.Post;
            await context.Response.WriteAsJsonAsync(new
            {
                error = new
                {
                    code = "METHOD_NOT_ALLOWED",
                    reason = "webhook_requires_post",
                },
            }, context.RequestAborted).ConfigureAwait(false);
            return;
        }

        var maxBytes = _guard.Options.MaxBodyBytes;
        if (context.Request.ContentLength is { } contentLength && contentLength > maxBytes)
        {
            await WriteErrorAsync(
                context,
                StatusCodes.Status413PayloadTooLarge,
                DosLawWebhookGuard.ErrorPayloadTooLarge,
                $"payload_exceeds_{maxBytes}_bytes",
                null).ConfigureAwait(false);
            return;
        }

        var (tooLarge, rawBody) = await ReadBoundedBodyAsync(
            context.Request.Body,
            maxBytes,
            context.RequestAborted).ConfigureAwait(false);

        if (tooLarge)
        {
            await WriteErrorAsync(
                context,
                StatusCodes.Status413PayloadTooLarge,
                DosLawWebhookGuard.ErrorPayloadTooLarge,
                $"payload_exceeds_{maxBytes}_bytes",
                null).ConfigureAwait(false);
            return;
        }

        var outcome = _guard.ValidateAndDispatch(rawBody, context.Request.Headers);
        if (!outcome.Accepted || outcome.Event is null || outcome.DispatchResult is null)
        {
            await WriteErrorAsync(
                context,
                outcome.StatusCode,
                outcome.ErrorCode ?? LawErrorCode.WebhookSignatureInvalid,
                outcome.Reason ?? "verification_failed",
                outcome.DeliveryId).ConfigureAwait(false);
            return;
        }

        context.Items[VerifiedEventItemKey] = outcome.Event;
        context.Items[DispatchResultItemKey] = outcome.DispatchResult;
        await next(context).ConfigureAwait(false);
    }

    private static async Task<(bool TooLarge, byte[] Body)> ReadBoundedBodyAsync(
        Stream body,
        int maxBytes,
        CancellationToken cancellationToken)
    {
        using var ms = new MemoryStream(Math.Min(maxBytes, 8192));
        var buffer = new byte[8192];
        var total = 0;

        while (true)
        {
            var read = await body.ReadAsync(buffer.AsMemory(0, buffer.Length), cancellationToken).ConfigureAwait(false);
            if (read == 0)
            {
                return (false, ms.ToArray());
            }

            total += read;
            if (total > maxBytes)
            {
                return (true, Array.Empty<byte>());
            }

            ms.Write(buffer, 0, read);
        }
    }

    private static Task WriteErrorAsync(
        HttpContext context,
        int statusCode,
        string code,
        string reason,
        string? deliveryId)
    {
        context.Response.StatusCode = statusCode;
        return context.Response.WriteAsJsonAsync(new
        {
            error = new
            {
                code,
                reason,
                delivery_id = deliveryId,
            },
        }, context.RequestAborted);
    }
}
