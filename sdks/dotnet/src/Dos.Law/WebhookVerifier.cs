using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Dos.Law;

/// <summary>
/// Exception thrown by <see cref="WebhookVerifier.AssertValidSignature(string?, ReadOnlySpan{byte}, IEnumerable{KeyValuePair{string, string}}, TimeSpan?, DateTimeOffset?)"/>
/// when webhook signature or replay verification fails.
/// </summary>
public sealed class WebhookVerificationException : Exception
{
    /// <summary>Canonical error code (<c>WEBHOOK_SIGNATURE_INVALID</c> or <c>WEBHOOK_REPLAY_EXPIRED</c>).</summary>
    public string Code { get; }

    /// <summary>Machine-readable verification failure reason.</summary>
    public string Reason { get; }

    /// <summary>Extracted <c>X-DOS-Legal-Delivery-Id</c>, if parsed before failure.</summary>
    public string? DeliveryId { get; }

    /// <summary>Extracted <c>X-DOS-Legal-Timestamp</c>, if parsed before failure.</summary>
    public long? Timestamp { get; }

    /// <summary>Initializes a new instance of <see cref="WebhookVerificationException"/>.</summary>
    public WebhookVerificationException(
        string code,
        string reason,
        string? deliveryId = null,
        long? timestamp = null)
        : base($"Webhook signature verification failed ({code}): {reason}")
    {
        Code = code;
        Reason = reason;
        DeliveryId = deliveryId;
        Timestamp = timestamp;
    }
}

/// <summary>
/// Result returned by <see cref="WebhookVerifier"/> signature verification methods.
/// </summary>
/// <param name="Valid">Whether the webhook signature and replay window checks succeeded.</param>
/// <param name="DeliveryId">Validated <c>X-DOS-Legal-Delivery-Id</c> UUID when valid or parsed.</param>
/// <param name="Timestamp">Validated Unix timestamp (seconds) when valid or parsed.</param>
/// <param name="Code">Error code when <paramref name="Valid"/> is <see langword="false"/>.</param>
/// <param name="Reason">Machine-readable failure reason when <paramref name="Valid"/> is <see langword="false"/>.</param>
public sealed record WebhookVerificationResult(
    bool Valid,
    string? DeliveryId = null,
    long? Timestamp = null,
    string? Code = null,
    string? Reason = null);

/// <summary>
/// Signed webhook payload containing computed HMAC signature and canonical delivery headers.
/// </summary>
/// <param name="TimestampSec">Unix timestamp (seconds) included in the signature.</param>
/// <param name="DeliveryId">Canonical UUID delivery identifier.</param>
/// <param name="Signature">Computed <c>v1=&lt;hex&gt;</c> HMAC-SHA256 signature.</param>
/// <param name="Headers">Canonical delivery headers ready to attach to an HTTP request.</param>
public sealed record SignedWebhookPayload(
    long TimestampSec,
    string DeliveryId,
    string Signature,
    IReadOnlyDictionary<string, string> Headers);

/// <summary>
/// Constant-time HMAC-SHA256 Legal Watch webhook signing, verification, and event parsing utilities.
/// </summary>
public static partial class WebhookVerifier
{
    /// <summary>Header carrying the Unix timestamp in seconds.</summary>
    public const string HeaderWebhookTimestamp = "X-DOS-Legal-Timestamp";

    /// <summary>Header carrying the unique delivery UUID.</summary>
    public const string HeaderWebhookDeliveryId = "X-DOS-Legal-Delivery-Id";

    /// <summary>Header carrying the v1 HMAC-SHA256 signature.</summary>
    public const string HeaderWebhookSignature = "X-DOS-Legal-Signature";

    /// <summary>Default ±5-minute (300s) replay tolerance window.</summary>
    public static readonly TimeSpan DefaultTolerance =
        TimeSpan.FromSeconds(LawConstants.DefaultWebhookToleranceSeconds);

    private const string SignaturePrefix = "v1=";

    [GeneratedRegex(@"\A[0-9a-f]{64}\z", RegexOptions.CultureInvariant)]
    private static partial Regex Hex64Pattern();

    [GeneratedRegex(@"\A[0-9]+\z", RegexOptions.CultureInvariant)]
    private static partial Regex IntegerPattern();

    [GeneratedRegex(@"\A[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\z", RegexOptions.CultureInvariant)]
    private static partial Regex UuidPattern();

    /// <summary>
    /// Computes <c>v1=&lt;hex(HMAC-SHA256(secret, "&lt;timestamp&gt;.&lt;rawBody&gt;"))&gt;</c>.
    /// </summary>
    public static string ComputeSignature(string secret, long timestampSec, ReadOnlySpan<byte> rawBody)
    {
        ArgumentNullException.ThrowIfNull(secret);
        var mac = ComputeRawHmac(secret, timestampSec, rawBody);
        return SignaturePrefix + Convert.ToHexString(mac).ToLowerInvariant();
    }

    /// <summary>
    /// Computes <c>v1=&lt;hex(HMAC-SHA256(secret, "&lt;timestamp&gt;.&lt;rawBody&gt;"))&gt;</c> for a UTF-8 string body.
    /// </summary>
    public static string ComputeSignature(string secret, long timestampSec, string rawBody)
    {
        ArgumentNullException.ThrowIfNull(rawBody);
        return ComputeSignature(secret, timestampSec, Encoding.UTF8.GetBytes(rawBody));
    }

    /// <summary>
    /// Signs raw webhook bytes using the DOS Legal Watch v1 HMAC-SHA256 scheme.
    /// </summary>
    public static SignedWebhookPayload SignPayload(
        string secret,
        ReadOnlySpan<byte> rawBody,
        long? timestampSec = null,
        string? deliveryId = null)
    {
        if (string.IsNullOrEmpty(secret) || secret.Length < LawConstants.MinWebhookSecretLength)
        {
            throw new ArgumentException(
                $"Webhook signing secret must be at least {LawConstants.MinWebhookSecretLength} characters.",
                nameof(secret));
        }

        var ts = timestampSec ?? DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        if (ts <= 0)
        {
            throw new ArgumentOutOfRangeException(nameof(timestampSec), $"Invalid webhook timestamp: {ts}.");
        }

        string resolvedDeliveryId;
        if (string.IsNullOrEmpty(deliveryId))
        {
            resolvedDeliveryId = Guid.NewGuid().ToString("D");
        }
        else
        {
            if (!UuidPattern().IsMatch(deliveryId))
            {
                throw new ArgumentException("Webhook deliveryId must be a valid UUID.", nameof(deliveryId));
            }

            resolvedDeliveryId = deliveryId;
        }

        var sig = ComputeSignature(secret, ts, rawBody);
        var headers = new Dictionary<string, string>(3, StringComparer.OrdinalIgnoreCase)
        {
            [HeaderWebhookTimestamp] = ts.ToString(CultureInfo.InvariantCulture),
            [HeaderWebhookDeliveryId] = resolvedDeliveryId,
            [HeaderWebhookSignature] = sig,
        };

        return new SignedWebhookPayload(ts, resolvedDeliveryId, sig, headers.AsReadOnly());
    }

    /// <summary>
    /// Signs a UTF-8 string webhook payload using the DOS Legal Watch v1 HMAC-SHA256 scheme.
    /// </summary>
    public static SignedWebhookPayload SignPayload(
        string secret,
        string rawBody,
        long? timestampSec = null,
        string? deliveryId = null)
    {
        ArgumentNullException.ThrowIfNull(rawBody);
        return SignPayload(secret, Encoding.UTF8.GetBytes(rawBody), timestampSec, deliveryId);
    }

    /// <summary>
    /// Verifies webhook headers and HMAC-SHA256 signature against single-value headers.
    /// </summary>
    public static WebhookVerificationResult VerifySignature(
        string? secret,
        ReadOnlySpan<byte> rawBody,
        IEnumerable<KeyValuePair<string, string>> headers,
        TimeSpan? tolerance = null,
        DateTimeOffset? now = null)
    {
        ArgumentNullException.ThrowIfNull(headers);
        return VerifyCore(
            secret,
            rawBody,
            target => LookupHeader(headers, target, static v => [v]),
            tolerance,
            now);
    }

    /// <summary>
    /// Verifies webhook headers and HMAC-SHA256 signature against a UTF-8 string body and single-value headers.
    /// </summary>
    public static WebhookVerificationResult VerifySignature(
        string? secret,
        string rawBody,
        IEnumerable<KeyValuePair<string, string>> headers,
        TimeSpan? tolerance = null,
        DateTimeOffset? now = null)
    {
        ArgumentNullException.ThrowIfNull(rawBody);
        return VerifySignature(secret, Encoding.UTF8.GetBytes(rawBody), headers, tolerance, now);
    }

    /// <summary>
    /// Verifies webhook headers and HMAC-SHA256 signature against multi-value headers
    /// (such as ASP.NET Core <c>IHeaderDictionary</c>, <c>HttpHeaders</c>, or <c>Dictionary&lt;string, string[]&gt;</c>).
    /// </summary>
    public static WebhookVerificationResult VerifySignature<TValues>(
        string? secret,
        ReadOnlySpan<byte> rawBody,
        IEnumerable<KeyValuePair<string, TValues>> headers,
        TimeSpan? tolerance = null,
        DateTimeOffset? now = null)
        where TValues : IEnumerable<string?>
    {
        ArgumentNullException.ThrowIfNull(headers);
        return VerifyCore(
            secret,
            rawBody,
            target => LookupHeader(headers, target, static v => v),
            tolerance,
            now);
    }

    /// <summary>
    /// Verifies webhook headers and HMAC-SHA256 signature against a UTF-8 string body and multi-value headers.
    /// </summary>
    public static WebhookVerificationResult VerifySignature<TValues>(
        string? secret,
        string rawBody,
        IEnumerable<KeyValuePair<string, TValues>> headers,
        TimeSpan? tolerance = null,
        DateTimeOffset? now = null)
        where TValues : IEnumerable<string?>
    {
        ArgumentNullException.ThrowIfNull(rawBody);
        return VerifySignature(secret, Encoding.UTF8.GetBytes(rawBody), headers, tolerance, now);
    }

    /// <summary>
    /// Verifies webhook headers and HMAC-SHA256 signature, throwing <see cref="WebhookVerificationException"/> on failure.
    /// </summary>
    public static WebhookVerificationResult AssertValidSignature(
        string? secret,
        ReadOnlySpan<byte> rawBody,
        IEnumerable<KeyValuePair<string, string>> headers,
        TimeSpan? tolerance = null,
        DateTimeOffset? now = null) =>
        EnsureValid(VerifySignature(secret, rawBody, headers, tolerance, now));

    /// <summary>
    /// Verifies webhook headers and HMAC-SHA256 signature for a UTF-8 string body, throwing <see cref="WebhookVerificationException"/> on failure.
    /// </summary>
    public static WebhookVerificationResult AssertValidSignature(
        string? secret,
        string rawBody,
        IEnumerable<KeyValuePair<string, string>> headers,
        TimeSpan? tolerance = null,
        DateTimeOffset? now = null)
    {
        ArgumentNullException.ThrowIfNull(rawBody);
        return AssertValidSignature(secret, Encoding.UTF8.GetBytes(rawBody), headers, tolerance, now);
    }

    /// <summary>
    /// Verifies multi-value webhook headers and HMAC-SHA256 signature, throwing <see cref="WebhookVerificationException"/> on failure.
    /// </summary>
    public static WebhookVerificationResult AssertValidSignature<TValues>(
        string? secret,
        ReadOnlySpan<byte> rawBody,
        IEnumerable<KeyValuePair<string, TValues>> headers,
        TimeSpan? tolerance = null,
        DateTimeOffset? now = null)
        where TValues : IEnumerable<string?> =>
        EnsureValid(VerifySignature(secret, rawBody, headers, tolerance, now));

    /// <summary>
    /// Verifies multi-value webhook headers and HMAC-SHA256 signature for a UTF-8 string body, throwing <see cref="WebhookVerificationException"/> on failure.
    /// </summary>
    public static WebhookVerificationResult AssertValidSignature<TValues>(
        string? secret,
        string rawBody,
        IEnumerable<KeyValuePair<string, TValues>> headers,
        TimeSpan? tolerance = null,
        DateTimeOffset? now = null)
        where TValues : IEnumerable<string?>
    {
        ArgumentNullException.ThrowIfNull(rawBody);
        return AssertValidSignature(secret, Encoding.UTF8.GetBytes(rawBody), headers, tolerance, now);
    }

    /// <summary>
    /// Deserializes a verified Legal Watch webhook payload into a <see cref="WebhookEvent"/>.
    /// </summary>
    public static WebhookEvent ParseWebhookEvent(ReadOnlySpan<byte> rawBody) =>
        JsonSerializer.Deserialize<WebhookEvent>(rawBody, DosLawJson.Options)
        ?? throw new JsonException("Webhook payload deserialized to null.");

    /// <summary>
    /// Deserializes a verified Legal Watch webhook JSON string into a <see cref="WebhookEvent"/>.
    /// </summary>
    public static WebhookEvent ParseWebhookEvent(string rawBody)
    {
        ArgumentNullException.ThrowIfNull(rawBody);
        return ParseWebhookEvent(Encoding.UTF8.GetBytes(rawBody));
    }

    private static WebhookVerificationResult EnsureValid(WebhookVerificationResult result)
    {
        if (!result.Valid)
        {
            throw new WebhookVerificationException(
                result.Code ?? LawErrorCode.WebhookSignatureInvalid,
                result.Reason ?? "invalid_signature",
                result.DeliveryId,
                result.Timestamp);
        }

        return result;
    }

    private static byte[] ComputeRawHmac(string secret, long timestampSec, ReadOnlySpan<byte> rawBody)
    {
        var keyBytes = Encoding.UTF8.GetBytes(secret);
        var prefixBytes = Encoding.UTF8.GetBytes(timestampSec.ToString(CultureInfo.InvariantCulture) + ".");
        var message = new byte[prefixBytes.Length + rawBody.Length];
        prefixBytes.CopyTo(message, 0);
        rawBody.CopyTo(message.AsSpan(prefixBytes.Length));
        return HMACSHA256.HashData(keyBytes, message);
    }

    private static (bool Single, string? Value) LookupHeader<TValue>(
        IEnumerable<KeyValuePair<string, TValue>> headers,
        string targetName,
        Func<TValue, IEnumerable<string?>> expand)
    {
        string? found = null;
        var count = 0;
        foreach (var kv in headers)
        {
            if (!string.Equals(kv.Key, targetName, StringComparison.OrdinalIgnoreCase) || kv.Value is null)
            {
                continue;
            }

            foreach (var val in expand(kv.Value))
            {
                if (val is null)
                {
                    continue;
                }

                count++;
                if (count > 1 || val.Contains(','))
                {
                    return (false, null);
                }

                found = val;
            }
        }

        return (true, found);
    }

    private static WebhookVerificationResult VerifyCore(
        string? secret,
        ReadOnlySpan<byte> rawBody,
        Func<string, (bool Single, string? Value)> lookupHeader,
        TimeSpan? tolerance,
        DateTimeOffset? now)
    {
        if (string.IsNullOrEmpty(secret) || secret.Length < LawConstants.MinWebhookSecretLength)
        {
            return Invalid("invalid_or_missing_secret");
        }

        var (tsSingle, rawTs) = lookupHeader(HeaderWebhookTimestamp);
        if (!tsSingle)
        {
            return Invalid("duplicate_x-dos-legal-timestamp_header");
        }

        var (delivSingle, rawDeliveryId) = lookupHeader(HeaderWebhookDeliveryId);
        if (!delivSingle)
        {
            return Invalid("duplicate_x-dos-legal-delivery-id_header");
        }

        var (sigSingle, rawSig) = lookupHeader(HeaderWebhookSignature);
        if (!sigSingle)
        {
            return Invalid("duplicate_x-dos-legal-signature_header");
        }

        var tsStr = rawTs?.Trim() ?? string.Empty;
        var deliveryId = rawDeliveryId?.Trim() ?? string.Empty;
        var signature = rawSig?.Trim() ?? string.Empty;

        if (tsStr.Length == 0)
        {
            return Invalid("missing_timestamp_header");
        }

        if (deliveryId.Length == 0)
        {
            return Invalid("missing_delivery_id_header");
        }

        if (!UuidPattern().IsMatch(deliveryId))
        {
            return Invalid("invalid_delivery_id_uuid");
        }

        if (signature.Length == 0)
        {
            return Invalid("missing_signature_header");
        }

        if (!IntegerPattern().IsMatch(tsStr))
        {
            return Invalid("invalid_timestamp_format");
        }

        if (!long.TryParse(tsStr, NumberStyles.None, CultureInfo.InvariantCulture, out var timestamp) || timestamp <= 0)
        {
            return Invalid("invalid_timestamp_value");
        }

        var effectiveTolerance = tolerance ?? DefaultTolerance;
        if (effectiveTolerance < TimeSpan.Zero)
        {
            return Invalid("invalid_tolerance_parameters", deliveryId, timestamp);
        }

        var nowSec = (now ?? DateTimeOffset.UtcNow).ToUnixTimeSeconds();
        var skewSec = Math.Abs((decimal)nowSec - timestamp);
        if (skewSec > (decimal)effectiveTolerance.TotalSeconds)
        {
            return new WebhookVerificationResult(
                Valid: false,
                DeliveryId: deliveryId,
                Timestamp: timestamp,
                Code: LawErrorCode.WebhookReplayExpired,
                Reason: "timestamp_outside_tolerance");
        }

        if (!signature.StartsWith(SignaturePrefix, StringComparison.Ordinal))
        {
            return Invalid("invalid_signature_version", deliveryId, timestamp);
        }

        var providedHex = signature[SignaturePrefix.Length..];
        if (!Hex64Pattern().IsMatch(providedHex))
        {
            return Invalid("invalid_signature_format", deliveryId, timestamp);
        }

        var providedMac = Convert.FromHexString(providedHex);
        var expectedMac = ComputeRawHmac(secret, timestamp, rawBody);

        if (!CryptographicOperations.FixedTimeEquals(expectedMac, providedMac))
        {
            return Invalid("signature_mismatch", deliveryId, timestamp);
        }

        return new WebhookVerificationResult(
            Valid: true,
            DeliveryId: deliveryId,
            Timestamp: timestamp);
    }

    private static WebhookVerificationResult Invalid(
        string reason,
        string? deliveryId = null,
        long? timestamp = null) =>
        new(
            Valid: false,
            DeliveryId: deliveryId,
            Timestamp: timestamp,
            Code: LawErrorCode.WebhookSignatureInvalid,
            Reason: reason);
}
