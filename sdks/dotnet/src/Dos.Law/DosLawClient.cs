using System.Collections.Frozen;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Dos.Law;

/// <summary>
/// Configuration options for <see cref="DosLawClient"/>.
/// </summary>
public sealed class DosLawClientOptions
{
    /// <summary>Unified DOS API key (<c>dos_sk_...</c>).</summary>
    public string? ApiKey { get; set; }

    /// <summary>REST v1 gateway base URL. Non-loopback endpoints must use <c>https://</c>.</summary>
    public string BaseUrl { get; set; } = LawConstants.DefaultBaseUrl;

    /// <summary>Per-attempt HTTP request timeout (default 30 seconds).</summary>
    public TimeSpan Timeout { get; set; } = TimeSpan.FromSeconds(30);

    /// <summary>Maximum automatic retry attempts on <c>429</c>/<c>503</c> for safe routes (0..5, default 2).</summary>
    public int MaxRetries { get; set; } = 2;

    /// <summary>Base exponential backoff delay for automatic retries (default 250ms).</summary>
    public TimeSpan RetryBaseDelay { get; set; } = TimeSpan.FromMilliseconds(250);

    /// <summary>Maximum retry delay cap, including <c>Retry-After</c> ceilings (default 10s).</summary>
    public TimeSpan RetryMaxDelay { get; set; } = TimeSpan.FromSeconds(10);

    /// <summary>Custom <c>User-Agent</c> header sent on outbound REST requests.</summary>
    public string UserAgent { get; set; } = LawClientShared.DefaultUserAgent;

    /// <summary>Optional pre-configured <see cref="System.Net.Http.HttpClient"/> instance.</summary>
    public HttpClient? HttpClient { get; set; }

    /// <summary>Optional custom <see cref="System.Net.Http.HttpMessageHandler"/> when <see cref="HttpClient"/> is not supplied.</summary>
    public HttpMessageHandler? HttpMessageHandler { get; set; }
}

internal static partial class LawClientShared
{
    internal const int MaxAllowedRetries = 5;
    internal const int MaxIssuerRunes = 120;
    internal const int MinLegalYear = 1945;
    internal const int MaxLegalYear = 2100;
    internal const string DefaultUserAgent = $"dos-law-dotnet/{LawConstants.SdkVersion}";

    [GeneratedRegex(@"\A[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\z", RegexOptions.CultureInvariant)]
    private static partial Regex UuidPattern();

    [GeneratedRegex(@"\A[0-9]{4}-[0-9]{2}-[0-9]{2}\z", RegexOptions.CultureInvariant)]
    private static partial Regex IsoDatePattern();

    private static readonly FrozenSet<string> CatalogDocTypeSet =
        LawConstants.CatalogDocTypeInputs.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> EffectivenessStatusSet =
        LawConstants.EffectivenessStatuses.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> SearchInScopeSet =
        LawConstants.SearchInScopes.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> JurisdictionScopeSet =
        LawConstants.JurisdictionScopes.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> CatalogSortSet =
        LawConstants.BrowseCatalogSorts.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> LegalLocaleSet =
        LawConstants.LegalLocales.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> InvoiceTypeSet =
        LawConstants.InvoiceTypes.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> WatchSubscriptionScopeSet =
        LawConstants.WatchSubscriptionScopes.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> WatchDeliveryModeSet =
        LawConstants.WatchDeliveryModes.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> EntityTypeSet =
        LawConstants.EntityTypes.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> TaxMethodSet =
        LawConstants.TaxMethods.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> CaseLawStatusSet =
        LawConstants.CaseLawStatuses.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> CaseLawDomainSet =
        LawConstants.CaseLawDomains.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> TemplateSourceFilterSet =
        LawConstants.TemplateSourceFilters.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> TemplateStatusFilterSet =
        LawConstants.TemplateStatusFilters.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> HsTariffRegimeSet =
        LawConstants.HsTariffRegimes.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<int> HsCodeLevelSet =
        LawConstants.HsCodeLevels.ToFrozenSet();

    private static readonly FrozenSet<string> HsTariffCurrencySet =
        LawConstants.HsTariffCurrencies.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> ProcedureLevelSet =
        LawConstants.ProcedureLevels.ToFrozenSet(StringComparer.Ordinal);

    internal const int MaxCaseLawQueryChars = 300;
    internal const int MinCaseLawYear = 2000;
    internal const int MaxCaseLawYear = 2100;
    internal const int MinCaseLawPage = 1;
    internal const int MaxCaseLawPage = 200;
    internal const int MinCaseLawLimit = 1;
    internal const int MaxCaseLawLimit = 50;

    internal const int MaxTemplateQueryChars = 200;
    internal const int MaxTemplateDomainChars = 160;
    internal const int MinTemplatePage = 1;
    internal const int MaxTemplatePage = 1000;
    internal const int MinTemplateLimit = 1;
    internal const int MaxTemplateLimit = 100;

    internal const int MaxHsQueryChars = 200;
    internal const int MinHsPage = 1;
    internal const int MaxHsPage = 200;
    internal const int MinHsLimit = 1;
    internal const int MaxHsLimit = 50;
    internal const double MaxHsCifValue = 1e15;
    internal const double MaxHsExchangeRateVnd = 1e9;
    internal const double MaxHsVatRatePct = 100.0;
    internal const double MaxHsSctRatePct = 500.0;

    internal const int MaxProcedureQueryChars = 200;
    internal const int MaxProcedureAgencyCodeChars = 64;
    internal const int MaxProcedureCategoryChars = 200;
    internal const int MinProcedurePage = 1;
    internal const int MaxProcedurePage = 1000;
    internal const int MinProcedurePageSize = 1;
    internal const int MaxProcedurePageSize = 50;

    internal static string? TrimToNull(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        return value.Trim();
    }

    internal static string ValidateApiKey(string? apiKey, string paramName)
    {
        if (string.IsNullOrWhiteSpace(apiKey))
        {
            throw new ArgumentException("A non-empty apiKey (dos_sk_...) is required.", paramName);
        }

        return apiKey;
    }

    internal static string ValidateEndpointUrl(string? rawUrl, string fieldName)
    {
        var trimmed = rawUrl?.Trim() ?? string.Empty;
        if (trimmed.Length == 0)
        {
            throw new ArgumentException($"doslaw: {fieldName} must not be empty.", fieldName);
        }

        if (trimmed.IndexOfAny([' ', '\t', '\r', '\n']) >= 0)
        {
            throw new ArgumentException($"doslaw: {fieldName} must not contain whitespace.", fieldName);
        }

        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out var parsed))
        {
            throw new ArgumentException($"doslaw: invalid {fieldName}: '{trimmed}'.", fieldName);
        }

        if (!string.IsNullOrEmpty(parsed.UserInfo))
        {
            throw new ArgumentException($"doslaw: {fieldName} must not include embedded credentials.", fieldName);
        }

        if (trimmed.IndexOfAny(['?', '#']) >= 0 ||
            !string.IsNullOrEmpty(parsed.Query) ||
            !string.IsNullOrEmpty(parsed.Fragment))
        {
            throw new ArgumentException($"doslaw: {fieldName} must not include query parameters or fragments.", fieldName);
        }

        var host = parsed.DnsSafeHost;
        if (string.IsNullOrEmpty(host))
        {
            throw new ArgumentException($"doslaw: {fieldName} must include a host.", fieldName);
        }

        if (parsed.Port is < 1 or > 65535)
        {
            throw new ArgumentException($"doslaw: invalid port in {fieldName}.", fieldName);
        }

        var scheme = parsed.Scheme.ToLowerInvariant();
        if (scheme == "https")
        {
            // Always allowed.
        }
        else if (scheme == "http")
        {
            if (!IsLoopbackHost(host))
            {
                throw new ArgumentException(
                    $"doslaw: {fieldName} must use https:// for non-loopback hosts (got {parsed.Authority}).",
                    fieldName);
            }
        }
        else
        {
            throw new ArgumentException(
                $"doslaw: {fieldName} must use https:// (got scheme '{parsed.Scheme}').",
                fieldName);
        }

        return trimmed.TrimEnd('/');
    }

    internal static bool IsLoopbackHost(string host)
    {
        if (string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        var unbracketed = host.TrimStart('[').TrimEnd(']');
        return IPAddress.TryParse(unbracketed, out var ip) && IPAddress.IsLoopback(ip);
    }

    internal static void ValidateTimeoutAndRetryConfig(
        TimeSpan timeout,
        int maxRetries,
        TimeSpan retryBaseDelay,
        TimeSpan retryMaxDelay)
    {
        if (timeout <= TimeSpan.Zero)
        {
            throw new ArgumentOutOfRangeException(nameof(timeout), $"doslaw: timeout must be positive, got {timeout}.");
        }

        if (maxRetries < 0 || maxRetries > MaxAllowedRetries)
        {
            throw new ArgumentOutOfRangeException(
                nameof(maxRetries),
                $"doslaw: maxRetries must be between 0 and {MaxAllowedRetries}, got {maxRetries}.");
        }

        if (retryBaseDelay < TimeSpan.Zero)
        {
            throw new ArgumentOutOfRangeException(nameof(retryBaseDelay), "doslaw: retryBaseDelay must be non-negative.");
        }

        if (retryMaxDelay < TimeSpan.Zero)
        {
            throw new ArgumentOutOfRangeException(nameof(retryMaxDelay), "doslaw: retryMaxDelay must be non-negative.");
        }
    }

    internal static HttpClient ResolveHttpClient(
        HttpClient? httpClient,
        HttpMessageHandler? handler,
        out bool ownsHttpClient)
    {
        if (httpClient is not null)
        {
            ownsHttpClient = false;
            return httpClient;
        }

        ownsHttpClient = true;
        if (handler is not null)
        {
            return new HttpClient(handler, disposeHandler: false)
            {
                Timeout = Timeout.InfiniteTimeSpan,
            };
        }

        return new HttpClient
        {
            Timeout = Timeout.InfiniteTimeSpan,
        };
    }

    internal static TimeSpan? ParseRetryAfter(HttpResponseHeaders headers)
    {
        if (headers.TryGetValues("Retry-After", out var values))
        {
            foreach (var raw in values)
            {
                var trimmed = raw?.Trim();
                if (!string.IsNullOrEmpty(trimmed) &&
                    int.TryParse(trimmed, NumberStyles.None, CultureInfo.InvariantCulture, out var secs) &&
                    secs >= 0)
                {
                    return TimeSpan.FromSeconds(secs);
                }
            }
        }

        if (headers.RetryAfter?.Delta is { } delta && delta >= TimeSpan.Zero)
        {
            return delta;
        }

        return null;
    }

    internal static TimeSpan? ComputeRetryDelay(
        int attempt,
        TimeSpan? retryAfter,
        TimeSpan baseDelay,
        TimeSpan maxDelay)
    {
        if (retryAfter.HasValue)
        {
            return retryAfter.Value > maxDelay ? null : retryAfter.Value;
        }

        var delay = baseDelay;
        for (var i = 0; i < attempt; i++)
        {
            if (delay >= maxDelay)
            {
                return maxDelay;
            }

            delay = delay > maxDelay / 2 ? maxDelay : delay * 2;
        }

        return delay > maxDelay ? maxDelay : delay;
    }

    internal static async Task<(HttpStatusCode StatusCode, HttpResponseHeaders Headers, string? ContentType, string? ContentDisposition, byte[] RawBody)> SendBinaryAttemptAsync(
        HttpClient httpClient,
        TimeSpan timeout,
        Func<HttpRequestMessage> buildRequest,
        CancellationToken cancellationToken)
    {
        using var attemptCts = timeout > TimeSpan.Zero
            ? CancellationTokenSource.CreateLinkedTokenSource(cancellationToken)
            : null;
        attemptCts?.CancelAfter(timeout);
        var effectiveToken = attemptCts?.Token ?? cancellationToken;

        using var request = buildRequest();
        try
        {
            using var response = await httpClient
                .SendAsync(request, HttpCompletionOption.ResponseContentRead, effectiveToken)
                .ConfigureAwait(false);
            var rawBody = await response.Content.ReadAsByteArrayAsync(effectiveToken).ConfigureAwait(false);
            var contentType = response.Content.Headers.ContentType?.ToString();
            string? contentDisposition = null;
            if (response.Content.Headers.TryGetValues("Content-Disposition", out var cdValues))
            {
                foreach (var v in cdValues)
                {
                    var trimmed = TrimToNull(v);
                    if (trimmed is not null)
                    {
                        contentDisposition = trimmed;
                        break;
                    }
                }
            }

            return (response.StatusCode, response.Headers, contentType, contentDisposition, rawBody);
        }
        catch (OperationCanceledException ex) when (!cancellationToken.IsCancellationRequested && attemptCts?.IsCancellationRequested == true)
        {
            throw new TimeoutException($"doslaw: HTTP request timed out after {timeout}.", ex);
        }
    }

    internal static string? ExtractFilenameFromContentDisposition(string? contentDisposition)
    {
        var clean = TrimToNull(contentDisposition);
        if (clean is null)
        {
            return null;
        }

        if (ContentDispositionHeaderValue.TryParse(clean, out var parsed))
        {
            var star = TrimToNull(parsed.FileNameStar);
            if (star is not null)
            {
                return star;
            }

            var plain = TrimToNull(parsed.FileName?.Trim('"'));
            if (plain is not null)
            {
                return plain;
            }
        }

        // Fallback parser for non-standard headers
        foreach (var rawPart in clean.Split(';'))
        {
            var part = rawPart.Trim();
            if (part.StartsWith("filename*=", StringComparison.OrdinalIgnoreCase))
            {
                var value = part["filename*=".Length..].Trim().Trim('"');
                var extIdx = value.IndexOf("''", StringComparison.Ordinal);
                var encoded = extIdx >= 0 ? value[(extIdx + 2)..] : value;
                try
                {
                    var decoded = TrimToNull(Uri.UnescapeDataString(encoded));
                    if (decoded is not null)
                    {
                        return decoded;
                    }
                }
                catch (UriFormatException)
                {
                    // Fall through to filename= if percent-encoding is malformed.
                }
            }
        }

        foreach (var rawPart in clean.Split(';'))
        {
            var part = rawPart.Trim();
            if (part.StartsWith("filename=", StringComparison.OrdinalIgnoreCase))
            {
                var value = TrimToNull(part["filename=".Length..].Trim().Trim('"'));
                if (value is not null)
                {
                    return value;
                }
            }
        }

        return null;
    }

    internal static async Task<(HttpStatusCode StatusCode, HttpResponseHeaders Headers, string? ContentType, byte[] RawBody)> SendAttemptAsync(
        HttpClient httpClient,
        TimeSpan timeout,
        Func<HttpRequestMessage> buildRequest,
        CancellationToken cancellationToken)
    {
        using var attemptCts = timeout > TimeSpan.Zero
            ? CancellationTokenSource.CreateLinkedTokenSource(cancellationToken)
            : null;
        attemptCts?.CancelAfter(timeout);
        var effectiveToken = attemptCts?.Token ?? cancellationToken;

        using var request = buildRequest();
        try
        {
            using var response = await httpClient
                .SendAsync(request, HttpCompletionOption.ResponseContentRead, effectiveToken)
                .ConfigureAwait(false);
            var rawBody = await response.Content.ReadAsByteArrayAsync(effectiveToken).ConfigureAwait(false);
            var contentType = response.Content.Headers.ContentType?.MediaType;
            return (response.StatusCode, response.Headers, contentType, rawBody);
        }
        catch (OperationCanceledException ex) when (!cancellationToken.IsCancellationRequested && attemptCts?.IsCancellationRequested == true)
        {
            throw new TimeoutException($"doslaw: HTTP request timed out after {timeout}.", ex);
        }
    }

    internal static string? ExtractRequestId(HttpResponseHeaders headers)
    {
        if (headers.TryGetValues("X-Request-Id", out var values))
        {
            foreach (var v in values)
            {
                var trimmed = TrimToNull(v);
                if (trimmed is not null)
                {
                    return trimmed;
                }
            }
        }

        return null;
    }

    internal static (string? Scope, string? Province) ValidateJurisdictionFilter(string? scope, string? province)
    {
        var cleanScope = TrimToNull(scope);
        var cleanProvince = TrimToNull(province);

        if (cleanScope is not null && !JurisdictionScopeSet.Contains(cleanScope))
        {
            throw new ArgumentException(
                $"doslaw: invalid jurisdiction scope '{cleanScope}' (must be central, provincial, or all).",
                nameof(scope));
        }

        if (string.Equals(cleanScope, JurisdictionScope.Central, StringComparison.Ordinal) && cleanProvince is not null)
        {
            throw new ArgumentException(
                "doslaw: invalid jurisdiction filter: scope 'central' cannot be combined with a province filter.");
        }

        return (cleanScope, cleanProvince);
    }

    internal static (string? DocType, string? Status, string? Issuer, int? Year, string? SearchIn) ValidateAdvancedFilters(
        string? docType,
        string? status,
        string? issuer,
        int? year,
        string? searchIn)
    {
        var cleanDocType = TrimToNull(docType);
        if (cleanDocType is not null && !CatalogDocTypeSet.Contains(cleanDocType))
        {
            throw new ArgumentException($"doslaw: invalid doc_type '{cleanDocType}'.", nameof(docType));
        }

        var cleanStatus = TrimToNull(status);
        if (cleanStatus is not null && !EffectivenessStatusSet.Contains(cleanStatus))
        {
            throw new ArgumentException($"doslaw: invalid status '{cleanStatus}'.", nameof(status));
        }

        var cleanIssuer = TrimToNull(issuer);
        if (cleanIssuer is not null && cleanIssuer.EnumerateRunes().Count() > MaxIssuerRunes)
        {
            throw new ArgumentException($"doslaw: issuer must be at most {MaxIssuerRunes} characters.", nameof(issuer));
        }

        if (year.HasValue && (year.Value < MinLegalYear || year.Value > MaxLegalYear))
        {
            throw new ArgumentOutOfRangeException(
                nameof(year),
                $"doslaw: year must be between {MinLegalYear} and {MaxLegalYear}.");
        }

        var cleanSearchIn = TrimToNull(searchIn);
        if (cleanSearchIn is not null && !SearchInScopeSet.Contains(cleanSearchIn))
        {
            throw new ArgumentException(
                $"doslaw: invalid search_in '{cleanSearchIn}' (must be all, number, title, or content).",
                nameof(searchIn));
        }

        return (cleanDocType, cleanStatus, cleanIssuer, year, cleanSearchIn);
    }

    internal static string? ValidateLocale(string? locale)
    {
        var cleanLocale = TrimToNull(locale);
        if (cleanLocale is not null && !LegalLocaleSet.Contains(cleanLocale))
        {
            throw new ArgumentException($"doslaw: invalid locale '{cleanLocale}' (must be vi or en).", nameof(locale));
        }

        return cleanLocale;
    }

    internal static string? ValidateCatalogSort(string? sort)
    {
        var cleanSort = TrimToNull(sort);
        if (cleanSort is not null && !CatalogSortSet.Contains(cleanSort))
        {
            throw new ArgumentException($"doslaw: invalid sort '{cleanSort}'.", nameof(sort));
        }

        return cleanSort;
    }

    internal static SearchLawsRequest BuildSearchLawsPayload(SearchLawsRequest? req)
    {
        if (req is null || string.IsNullOrWhiteSpace(req.Query))
        {
            throw new ArgumentException("doslaw: SearchLaws requires a non-empty Query.", nameof(req));
        }

        var (scope, province) = ValidateJurisdictionFilter(req.Scope, req.Province);
        var (docType, status, issuer, year, searchIn) = ValidateAdvancedFilters(
            req.DocType,
            req.Status,
            req.Issuer,
            req.Year,
            req.SearchIn);

        if (req.Limit is < 0)
        {
            throw new ArgumentOutOfRangeException(nameof(req), "doslaw: Limit must be non-negative.");
        }

        return new SearchLawsRequest
        {
            Query = req.Query,
            Domains = req.Domains,
            AsOfDate = TrimToNull(req.AsOfDate),
            MinTier = TrimToNull(req.MinTier),
            Limit = req.Limit is > 0 ? req.Limit : null,
            Scope = scope,
            Province = province,
            DocType = docType,
            Status = status,
            Issuer = issuer,
            Year = year,
            SearchIn = searchIn,
        };
    }

    internal static string ValidateUuid(string? value, string paramName, string label)
    {
        if (value is null || !UuidPattern().IsMatch(value))
        {
            throw new ArgumentException($"doslaw: {label} must be a valid UUID.", paramName);
        }

        return value;
    }

    internal static string ValidateIsoDate(string? value, string paramName, string label)
    {
        if (value is null ||
            !IsoDatePattern().IsMatch(value) ||
            !DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
        {
            throw new ArgumentException($"doslaw: {label} must be a valid ISO date (YYYY-MM-DD).", paramName);
        }

        return value;
    }

    internal static SubscribeChangesRequest BuildSubscribeChangesPayload(SubscribeChangesRequest? req)
    {
        ArgumentNullException.ThrowIfNull(req);

        var scope = TrimToNull(req.SubscriptionScope);
        if (scope is not null && !WatchSubscriptionScopeSet.Contains(scope))
        {
            throw new ArgumentException(
                $"doslaw: invalid subscription_scope '{scope}' (must be legal, business_risk_mst, or both).",
                nameof(req));
        }

        var deliveryMode = TrimToNull(req.DeliveryMode);
        if (deliveryMode is not null && !WatchDeliveryModeSet.Contains(deliveryMode))
        {
            throw new ArgumentException(
                $"doslaw: invalid delivery_mode '{deliveryMode}' (must be in_app_only or webhook).",
                nameof(req));
        }

        var hasDomains = req.Domains is { Count: > 0 };
        var hasDocUris = req.DocUris is { Count: > 0 };
        var isBusinessRiskOnly = string.Equals(scope, WatchSubscriptionScope.BusinessRiskMst, StringComparison.Ordinal);

        if (!isBusinessRiskOnly && !hasDomains && !hasDocUris)
        {
            throw new ArgumentException(
                "doslaw: SubscribeChanges requires at least one domain or doc_uri (unless subscription_scope is business_risk_mst).",
                nameof(req));
        }

        var webhookUrl = TrimToNull(req.WebhookUrl);
        if (string.Equals(deliveryMode, WatchDeliveryMode.Webhook, StringComparison.Ordinal) && webhookUrl is null)
        {
            throw new ArgumentException(
                "doslaw: webhook_url is required when delivery_mode is webhook.",
                nameof(req));
        }

        if (string.Equals(deliveryMode, WatchDeliveryMode.InAppOnly, StringComparison.Ordinal) && webhookUrl is not null)
        {
            throw new ArgumentException(
                "doslaw: webhook_url must be omitted or null when delivery_mode is in_app_only.",
                nameof(req));
        }

        string? entityProfileId = null;
        if (req.EntityProfileId is not null)
        {
            entityProfileId = ValidateUuid(req.EntityProfileId, nameof(req), "entity_profile_id");
        }

        return new SubscribeChangesRequest
        {
            Domains = req.Domains,
            DocUris = req.DocUris,
            EntityProfileId = entityProfileId,
            WebhookUrl = webhookUrl,
            SubscriptionScope = scope,
            DeliveryMode = deliveryMode,
        };
    }

    internal static CheckBusinessRiskRequest BuildCheckBusinessRiskPayload(CheckBusinessRiskRequest? req)
    {
        ArgumentNullException.ThrowIfNull(req);
        TaxCodeValidator.ValidateTaxCode(req.TaxCode, nameof(req));

        return new CheckBusinessRiskRequest
        {
            TaxCode = req.TaxCode,
            IncludeIndustries = req.IncludeIndustries,
            IncludeFuzzyMatches = req.IncludeFuzzyMatches,
            ForceRefresh = req.ForceRefresh,
        };
    }

    internal static CheckInvoiceVendorRiskRequest BuildCheckInvoiceVendorRiskPayload(CheckInvoiceVendorRiskRequest? req)
    {
        ArgumentNullException.ThrowIfNull(req);
        TaxCodeValidator.ValidateTaxCode(req.TaxCode, nameof(req));
        var invoiceDate = ValidateIsoDate(req.InvoiceDate, nameof(req), "invoice_date");

        if (req.InvoiceAmountVnd is { } amt && (!double.IsFinite(amt) || amt < 0))
        {
            throw new ArgumentOutOfRangeException(nameof(req), "doslaw: invoice_amount_vnd must be a finite non-negative number.");
        }

        if (req.SameDayTotalVnd is { } sameDay && (!double.IsFinite(sameDay) || sameDay < 0))
        {
            throw new ArgumentOutOfRangeException(nameof(req), "doslaw: same_day_total_vnd must be a finite non-negative number.");
        }

        var invoiceType = TrimToNull(req.InvoiceType);
        if (invoiceType is not null && !InvoiceTypeSet.Contains(invoiceType))
        {
            throw new ArgumentException(
                $"doslaw: invalid invoice_type '{invoiceType}' (must be vat_einvoice, sales_einvoice, or pos_cash_register).",
                nameof(req));
        }

        return new CheckInvoiceVendorRiskRequest
        {
            TaxCode = req.TaxCode,
            InvoiceDate = invoiceDate,
            InvoiceAmountVnd = req.InvoiceAmountVnd,
            SameDayTotalVnd = req.SameDayTotalVnd,
            InvoiceType = invoiceType,
        };
    }

    internal static AddMstWatchlistRequest BuildAddMstWatchlistPayload(AddMstWatchlistRequest? req)
    {
        ArgumentNullException.ThrowIfNull(req);

        string? subscriptionId = null;
        if (req.SubscriptionId is not null)
        {
            subscriptionId = ValidateUuid(req.SubscriptionId, nameof(req), "subscription_id");
        }

        if (req.Items is null || req.Items.Count == 0 || req.Items.Count > 500)
        {
            throw new ArgumentException("doslaw: AddMstWatchlist requires between 1 and 500 items.", nameof(req));
        }

        var normalizedItems = new List<AddMstWatchlistItemInput>(req.Items.Count);
        foreach (var item in req.Items)
        {
            if (item is null)
            {
                throw new ArgumentException("doslaw: AddMstWatchlist items cannot contain null entries.", nameof(req));
            }

            TaxCodeValidator.ValidateTaxCode(item.TaxCode, nameof(req));

            string? label = null;
            if (item.Label is not null)
            {
                var trimmedLabel = item.Label.Trim();
                if (trimmedLabel.Length is < 1 or > 120)
                {
                    throw new ArgumentException("doslaw: watchlist item label must be 1..120 non-blank characters.", nameof(req));
                }

                label = trimmedLabel;
            }

            normalizedItems.Add(new AddMstWatchlistItemInput
            {
                TaxCode = item.TaxCode,
                Label = label,
            });
        }

        return new AddMstWatchlistRequest
        {
            SubscriptionId = subscriptionId,
            Items = normalizedItems,
        };
    }

    internal static CreateBusinessRiskCorrectionRequest BuildCreateBusinessRiskCorrectionPayload(
        CreateBusinessRiskCorrectionRequest? req)
    {
        ArgumentNullException.ThrowIfNull(req);
        TaxCodeValidator.ValidateTaxCode(req.TaxCode, nameof(req));

        string? targetRecordId = null;
        if (req.TargetRecordId is not null)
        {
            targetRecordId = ValidateUuid(req.TargetRecordId, nameof(req), "target_record_id");
        }

        string? reinstatementNotice = null;
        if (req.ReinstatementNoticeNumber is not null)
        {
            var trimmedNotice = req.ReinstatementNoticeNumber.Trim();
            if (trimmedNotice.Length is < 1 or > 128)
            {
                throw new ArgumentException(
                    "doslaw: reinstatement_notice_number must be 1..128 non-blank characters.",
                    nameof(req));
            }

            reinstatementNotice = trimmedNotice;
        }

        var trimmedNote = req.EvidenceNote?.Trim() ?? string.Empty;
        if (trimmedNote.Length is < 1 or > 4000)
        {
            throw new ArgumentException(
                "doslaw: evidence_note must be 1..4000 non-blank characters.",
                nameof(req));
        }

        return new CreateBusinessRiskCorrectionRequest
        {
            TaxCode = req.TaxCode,
            TargetRecordId = targetRecordId,
            ReinstatementNoticeNumber = reinstatementNotice,
            EvidenceNote = trimmedNote,
        };
    }

    internal static AssessRegulatoryImpactRequest BuildAssessRegulatoryImpactPayload(
        AssessRegulatoryImpactRequest? req)
    {
        ArgumentNullException.ThrowIfNull(req);

        var nodeUri = TrimToNull(req.NodeUri);
        var docUri = TrimToNull(req.DocUri);
        if (nodeUri is null && docUri is null)
        {
            throw new ArgumentException(
                "doslaw: AssessRegulatoryImpact requires either NodeUri or DocUri.",
                nameof(req));
        }

        if (nodeUri is not null && !CanonicalUri.IsValidCanonicalUri(nodeUri))
        {
            throw new ArgumentException($"doslaw: invalid node_uri '{nodeUri}'.", nameof(req));
        }

        if (docUri is not null && !CanonicalUri.IsValidDocumentUri(docUri))
        {
            throw new ArgumentException($"doslaw: invalid doc_uri '{docUri}'.", nameof(req));
        }

        var dateA = ValidateIsoDate(req.DateA, nameof(req), "date_a");
        var dateB = ValidateIsoDate(req.DateB, nameof(req), "date_b");
        if (string.CompareOrdinal(dateA, dateB) > 0)
        {
            throw new ArgumentException(
                "doslaw: date_a must be less than or equal to date_b.",
                nameof(req));
        }

        string? entityProfileId = null;
        if (req.EntityProfileId is not null)
        {
            entityProfileId = ValidateUuid(req.EntityProfileId, nameof(req), "entity_profile_id");
        }

        string? projectId = null;
        if (req.ProjectId is not null)
        {
            projectId = ValidateUuid(req.ProjectId, nameof(req), "project_id");
        }

        EntityProfile? normalizedProfile = null;
        if (req.EntityProfile is { } ep)
        {
            var entityType = TrimToNull(ep.EntityType);
            if (entityType is null || !EntityTypeSet.Contains(entityType))
            {
                throw new ArgumentException(
                    $"doslaw: invalid entity_profile.entity_type '{ep.EntityType}'.",
                    nameof(req));
            }

            string? industryCode = null;
            if (ep.IndustryCode is not null)
            {
                industryCode = TrimToNull(ep.IndustryCode)
                    ?? throw new ArgumentException("doslaw: entity_profile.industry_code must not be blank.", nameof(req));
            }

            if (ep.AnnualRevenueVnd is { } rev && (!double.IsFinite(rev) || rev < 0))
            {
                throw new ArgumentOutOfRangeException(
                    nameof(req),
                    "doslaw: entity_profile.annual_revenue_vnd must be a finite non-negative number.");
            }

            if (ep.EmployeeCount is < 0)
            {
                throw new ArgumentOutOfRangeException(
                    nameof(req),
                    "doslaw: entity_profile.employee_count must be non-negative.");
            }

            string? regionCode = null;
            if (ep.RegionCode is not null)
            {
                regionCode = TrimToNull(ep.RegionCode)
                    ?? throw new ArgumentException("doslaw: entity_profile.region_code must not be blank.", nameof(req));
            }

            string? taxMethod = null;
            if (ep.TaxMethod is not null)
            {
                taxMethod = TrimToNull(ep.TaxMethod);
                if (taxMethod is null || !TaxMethodSet.Contains(taxMethod))
                {
                    throw new ArgumentException(
                        $"doslaw: invalid entity_profile.tax_method '{ep.TaxMethod}'.",
                        nameof(req));
                }
            }

            normalizedProfile = new EntityProfile
            {
                EntityType = entityType,
                IndustryCode = industryCode,
                AnnualRevenueVnd = ep.AnnualRevenueVnd,
                EmployeeCount = ep.EmployeeCount,
                RegionCode = regionCode,
                TaxMethod = taxMethod,
            };
        }

        if (normalizedProfile is null && entityProfileId is null && projectId is null)
        {
            throw new ArgumentException(
                "doslaw: AssessRegulatoryImpact requires EntityProfile, EntityProfileId, or ProjectId.",
                nameof(req));
        }

        IReadOnlyList<string>? normalizedDomains = null;
        if (req.Domains is not null)
        {
            if (req.Domains.Count > 20)
            {
                throw new ArgumentException(
                    "doslaw: domains must contain at most 20 items.",
                    nameof(req));
            }

            var domainList = new List<string>(req.Domains.Count);
            foreach (var d in req.Domains)
            {
                var trimmedDomain = TrimToNull(d)
                    ?? throw new ArgumentException("doslaw: domains entries must be non-empty strings.", nameof(req));
                domainList.Add(trimmedDomain);
            }

            normalizedDomains = domainList;
        }

        return new AssessRegulatoryImpactRequest
        {
            NodeUri = nodeUri,
            DocUri = docUri,
            DateA = dateA,
            DateB = dateB,
            EntityProfile = normalizedProfile,
            EntityProfileId = entityProfileId,
            ProjectId = projectId,
            Domains = normalizedDomains,
        };
    }

    internal static string ValidateCaseLawSlug(string? slug, string paramName)
    {
        if (!CanonicalUri.IsValidCaseLawSlug(slug))
        {
            throw new ArgumentException(
                "doslaw: invalid Supreme Court precedent slug (must be 1..160 lowercase ASCII kebab-case characters).",
                paramName);
        }

        return slug!.Trim();
    }

    internal static CaseLawSearchInput BuildCaseLawSearchPayload(CaseLawSearchInput? req)
    {
        if (req is null)
        {
            return new CaseLawSearchInput();
        }

        var cleanQ = TrimToNull(req.Q);
        if (cleanQ is not null && cleanQ.Length > MaxCaseLawQueryChars)
        {
            throw new ArgumentException(
                $"doslaw: q must be at most {MaxCaseLawQueryChars} characters.",
                nameof(req));
        }

        var cleanDomain = TrimToNull(req.Domain);
        if (cleanDomain is not null && !CaseLawDomainSet.Contains(cleanDomain))
        {
            throw new ArgumentException(
                $"doslaw: invalid case-law domain '{cleanDomain}'.",
                nameof(req));
        }

        var cleanStatus = TrimToNull(req.Status);
        if (cleanStatus is not null && !CaseLawStatusSet.Contains(cleanStatus))
        {
            throw new ArgumentException(
                $"doslaw: invalid case-law status '{cleanStatus}' (must be active, superseded, or revoked).",
                nameof(req));
        }

        if (req.Year is { } year && (year < MinCaseLawYear || year > MaxCaseLawYear))
        {
            throw new ArgumentOutOfRangeException(
                nameof(req),
                $"doslaw: year must be between {MinCaseLawYear} and {MaxCaseLawYear}.");
        }

        var cleanDocUri = TrimToNull(req.DocUri);
        if (cleanDocUri is not null && !CanonicalUri.IsValidDocumentUri(cleanDocUri))
        {
            throw new ArgumentException(
                $"doslaw: invalid doc_uri '{cleanDocUri}' (must be a canonical Vietnamese legal document URI).",
                nameof(req));
        }

        if (req.Page is { } page && (page < MinCaseLawPage || page > MaxCaseLawPage))
        {
            throw new ArgumentOutOfRangeException(
                nameof(req),
                $"doslaw: page must be between {MinCaseLawPage} and {MaxCaseLawPage}.");
        }

        if (req.Limit is { } limit && (limit < MinCaseLawLimit || limit > MaxCaseLawLimit))
        {
            throw new ArgumentOutOfRangeException(
                nameof(req),
                $"doslaw: limit must be between {MinCaseLawLimit} and {MaxCaseLawLimit}.");
        }

        return new CaseLawSearchInput
        {
            Q = cleanQ,
            Domain = cleanDomain,
            Status = cleanStatus,
            Year = req.Year,
            DocUri = cleanDocUri,
            Page = req.Page,
            Limit = req.Limit,
        };
    }

    internal static string ValidateTemplateId(string? id, string paramName)
    {
        if (!CanonicalUri.IsValidTemplateId(id))
        {
            throw new ArgumentException(
                "doslaw: invalid template id (must be proc:<id>, app:<version_id> [5..200], or curated:<slug> [9..128]).",
                paramName);
        }

        return id!.Trim();
    }

    internal static string ValidateCuratedTemplateId(string? id, string paramName)
    {
        if (!CanonicalUri.IsValidCuratedTemplateId(id))
        {
            throw new ArgumentException(
                "doslaw: invalid curated template id (must match ^curated:[a-z0-9]+(?:-[a-z0-9]+)*$, length 9..128).",
                paramName);
        }

        return id!.Trim();
    }

    internal static ListTemplatesRequest BuildListTemplatesPayload(ListTemplatesRequest? req)
    {
        if (req is null)
        {
            return new ListTemplatesRequest();
        }

        var cleanQ = TrimToNull(req.Q);
        if (cleanQ is not null && cleanQ.Length > MaxTemplateQueryChars)
        {
            throw new ArgumentException(
                $"doslaw: q must be at most {MaxTemplateQueryChars} characters.",
                nameof(req));
        }

        var cleanDomain = TrimToNull(req.Domain);
        if (cleanDomain is not null && cleanDomain.Length > MaxTemplateDomainChars)
        {
            throw new ArgumentException(
                $"doslaw: domain must be at most {MaxTemplateDomainChars} characters.",
                nameof(req));
        }

        var cleanSourceType = TrimToNull(req.SourceType);
        if (cleanSourceType is not null && !TemplateSourceFilterSet.Contains(cleanSourceType))
        {
            throw new ArgumentException(
                $"doslaw: invalid source_type '{cleanSourceType}' (must be all, curated_contract, procedure, or appendix).",
                nameof(req));
        }

        var cleanStatus = TrimToNull(req.Status);
        if (cleanStatus is not null && !TemplateStatusFilterSet.Contains(cleanStatus))
        {
            throw new ArgumentException(
                $"doslaw: invalid status '{cleanStatus}' (must be all, valid, amended, or expired).",
                nameof(req));
        }

        var cleanAsOfDate = TrimToNull(req.AsOfDate);
        if (cleanAsOfDate is not null)
        {
            cleanAsOfDate = ValidateIsoDate(cleanAsOfDate, nameof(req), "as_of_date");
        }

        if (req.Page is { } page && (page < MinTemplatePage || page > MaxTemplatePage))
        {
            throw new ArgumentOutOfRangeException(
                nameof(req),
                $"doslaw: page must be between {MinTemplatePage} and {MaxTemplatePage}.");
        }

        if (req.Limit is { } limit && (limit < MinTemplateLimit || limit > MaxTemplateLimit))
        {
            throw new ArgumentOutOfRangeException(
                nameof(req),
                $"doslaw: limit must be between {MinTemplateLimit} and {MaxTemplateLimit}.");
        }

        return new ListTemplatesRequest
        {
            Q = cleanQ,
            Domain = cleanDomain,
            SourceType = cleanSourceType,
            Status = cleanStatus,
            AsOfDate = cleanAsOfDate,
            Page = req.Page,
            Limit = req.Limit,
        };
    }

    internal static GetTemplateRequest BuildGetTemplatePayload(string? id, string? asOfDate, string idParamName, string dateParamName)
    {
        var cleanId = ValidateTemplateId(id, idParamName);
        var cleanAsOfDate = TrimToNull(asOfDate);
        if (cleanAsOfDate is not null)
        {
            cleanAsOfDate = ValidateIsoDate(cleanAsOfDate, dateParamName, "as_of_date");
        }

        return new GetTemplateRequest
        {
            Id = cleanId,
            AsOfDate = cleanAsOfDate,
        };
    }

    internal static string ValidateProcedureCodeOrSlug(string? raw, string paramName)
    {
        if (!CanonicalUri.IsValidProcedureCodeOrSlug(raw))
        {
            throw new ArgumentException(
                "doslaw: invalid procedure code or slug (must be 1..200 ASCII matching [A-Za-z0-9][A-Za-z0-9._-]{0,199}, starting with an ASCII letter or digit and with no '..').",
                paramName);
        }

        return raw!.Trim(' ');
    }

    internal static ProcedureSearchQuery BuildProcedureSearchPayload(ProcedureSearchQuery? req)
    {
        if (req is null)
        {
            return new ProcedureSearchQuery();
        }

        var cleanQ = TrimToNull(req.Q);
        if (cleanQ is not null && cleanQ.Length > MaxProcedureQueryChars)
        {
            throw new ArgumentException(
                $"doslaw: q must be at most {MaxProcedureQueryChars} characters.",
                nameof(req));
        }

        var cleanLevel = TrimToNull(req.Level)?.ToLowerInvariant();
        if (cleanLevel is not null && !ProcedureLevelSet.Contains(cleanLevel))
        {
            throw new ArgumentException(
                $"doslaw: invalid procedure level '{req.Level}' (must be ministry, province, or ward).",
                nameof(req));
        }

        var cleanAgencyCode = TrimToNull(req.AgencyCode);
        if (cleanAgencyCode is not null && cleanAgencyCode.Length > MaxProcedureAgencyCodeChars)
        {
            throw new ArgumentException(
                $"doslaw: agency_code must be at most {MaxProcedureAgencyCodeChars} characters.",
                nameof(req));
        }

        var cleanCategory = TrimToNull(req.Category);
        if (cleanCategory is not null && cleanCategory.Length > MaxProcedureCategoryChars)
        {
            throw new ArgumentException(
                $"doslaw: category must be at most {MaxProcedureCategoryChars} characters.",
                nameof(req));
        }

        if (req.Page is { } page && (page < MinProcedurePage || page > MaxProcedurePage))
        {
            throw new ArgumentOutOfRangeException(
                nameof(req),
                $"doslaw: page must be between {MinProcedurePage} and {MaxProcedurePage}.");
        }

        if (req.PageSize is { } pageSize && (pageSize < MinProcedurePageSize || pageSize > MaxProcedurePageSize))
        {
            throw new ArgumentOutOfRangeException(
                nameof(req),
                $"doslaw: page_size must be between {MinProcedurePageSize} and {MaxProcedurePageSize}.");
        }

        return new ProcedureSearchQuery
        {
            Q = cleanQ,
            Level = cleanLevel,
            AgencyCode = cleanAgencyCode,
            Category = cleanCategory,
            FullProcess = req.FullProcess,
            Page = req.Page,
            PageSize = req.PageSize,
        };
    }

    internal static GetProcedureRequest BuildGetProcedurePayload(
        string? codeOrSlug,
        string? asOfDate,
        string codeParamName,
        string dateParamName)
    {
        var cleanCode = ValidateProcedureCodeOrSlug(codeOrSlug, codeParamName);
        var cleanAsOfDate = TrimToNull(asOfDate);
        if (cleanAsOfDate is not null)
        {
            cleanAsOfDate = ValidateIsoDate(cleanAsOfDate, dateParamName, "as_of_date");
        }

        return new GetProcedureRequest
        {
            CodeOrSlug = cleanCode,
            AsOfDate = cleanAsOfDate,
        };
    }

    internal static string ValidateHsCode(string? raw, string paramName)
    {
        var normalized = CanonicalUri.NormalizeHsCodeInput(raw);
        if (normalized is null)
        {
            throw new ArgumentException(
                "doslaw: invalid HS code (must normalize to 2, 4, 6, or 8 ASCII digits; only digits, dots, and ASCII spaces allowed).",
                paramName);
        }

        return normalized;
    }

    internal static string ValidateHsChapter(string? chapter, string paramName)
    {
        if (!CanonicalUri.IsValidHsChapter(chapter))
        {
            throw new ArgumentException(
                "doslaw: invalid HS chapter (must be exactly 2 ASCII digits matching ^[0-9]{2}$).",
                paramName);
        }

        return chapter!.Trim();
    }

    internal static int ValidateHsLevel(int level, string paramName)
    {
        if (!HsCodeLevelSet.Contains(level))
        {
            throw new ArgumentOutOfRangeException(
                paramName,
                $"doslaw: invalid HS level '{level}' (must be 2, 4, 6, or 8).");
        }

        return level;
    }

    internal static string ValidateHsRegime(string? regime, string paramName)
    {
        var clean = TrimToNull(regime);
        if (clean is null || !HsTariffRegimeSet.Contains(clean))
        {
            throw new ArgumentException(
                $"doslaw: invalid HS tariff regime '{regime}'.",
                paramName);
        }

        return clean;
    }

    internal static string ValidateHsCurrency(string? currency, string paramName)
    {
        var clean = TrimToNull(currency);
        if (clean is null || !HsTariffCurrencySet.Contains(clean))
        {
            throw new ArgumentException(
                $"doslaw: invalid HS tariff currency '{currency}' (must be VND or USD).",
                paramName);
        }

        return clean;
    }

    internal static HsCodeSearchQuery BuildHsCodeSearchPayload(HsCodeSearchQuery? req)
    {
        if (req is null)
        {
            return new HsCodeSearchQuery();
        }

        var cleanQ = TrimToNull(req.Q);
        if (cleanQ is not null && cleanQ.Length > MaxHsQueryChars)
        {
            throw new ArgumentException(
                $"doslaw: q must be at most {MaxHsQueryChars} characters.",
                nameof(req));
        }

        string? cleanChapter = null;
        if (TrimToNull(req.Chapter) is not null)
        {
            cleanChapter = ValidateHsChapter(req.Chapter, nameof(req));
        }

        int? cleanLevel = null;
        if (req.Level is { } level)
        {
            cleanLevel = ValidateHsLevel(level, nameof(req));
        }

        string? cleanRegime = null;
        if (TrimToNull(req.Regime) is not null)
        {
            cleanRegime = ValidateHsRegime(req.Regime, nameof(req));
        }

        string? cleanAsOf = null;
        if (TrimToNull(req.AsOf) is { } asOf)
        {
            cleanAsOf = ValidateIsoDate(asOf, nameof(req), "as_of");
        }

        if (req.Page is { } page && (page < MinHsPage || page > MaxHsPage))
        {
            throw new ArgumentOutOfRangeException(
                nameof(req),
                $"doslaw: page must be between {MinHsPage} and {MaxHsPage}.");
        }

        if (req.Limit is { } limit && (limit < MinHsLimit || limit > MaxHsLimit))
        {
            throw new ArgumentOutOfRangeException(
                nameof(req),
                $"doslaw: limit must be between {MinHsLimit} and {MaxHsLimit}.");
        }

        return new HsCodeSearchQuery
        {
            Q = cleanQ,
            Chapter = cleanChapter,
            Level = cleanLevel,
            Regime = cleanRegime,
            AsOf = cleanAsOf,
            Page = req.Page,
            Limit = req.Limit,
        };
    }

    internal static SearchHsCodesMcpInput BuildSearchHsCodesMcpPayload(SearchHsCodesMcpInput? req)
    {
        if (req is null)
        {
            return new SearchHsCodesMcpInput();
        }

        var normalized = BuildHsCodeSearchPayload(new HsCodeSearchQuery
        {
            Q = req.Q,
            Chapter = req.Chapter,
            Level = req.Level,
            Regime = req.Regime,
            AsOf = req.AsOf,
            Page = req.Page,
            Limit = req.Limit,
        });

        return new SearchHsCodesMcpInput
        {
            Q = normalized.Q,
            Chapter = normalized.Chapter,
            Level = normalized.Level,
            Regime = normalized.Regime,
            AsOf = normalized.AsOf,
            Page = normalized.Page,
            Limit = normalized.Limit,
        };
    }

    internal static HsTariffCalculateRequest BuildHsTariffCalculatePayload(HsTariffCalculateRequest? req)
    {
        ArgumentNullException.ThrowIfNull(req);

        var cleanCode = ValidateHsCode(req.HsCode, nameof(req));

        if (!double.IsFinite(req.CifValue) || req.CifValue <= 0 || req.CifValue > MaxHsCifValue)
        {
            throw new ArgumentOutOfRangeException(
                nameof(req),
                $"doslaw: cif_value must be a finite number > 0 and <= {MaxHsCifValue:G}.");
        }

        var cleanCurrency = TrimToNull(req.Currency) is null
            ? HsTariffCurrency.Vnd
            : ValidateHsCurrency(req.Currency, nameof(req));

        if (req.ExchangeRateVnd is { } rate)
        {
            if (!double.IsFinite(rate) || rate <= 0 || rate > MaxHsExchangeRateVnd)
            {
                throw new ArgumentOutOfRangeException(
                    nameof(req),
                    $"doslaw: exchange_rate_vnd must be a finite number > 0 and <= {MaxHsExchangeRateVnd:G}.");
            }
        }
        else if (string.Equals(cleanCurrency, HsTariffCurrency.Usd, StringComparison.Ordinal))
        {
            throw new ArgumentException(
                "doslaw: exchange_rate_vnd is required when currency is 'USD'.",
                nameof(req));
        }

        var cleanRegime = TrimToNull(req.Regime) is null
            ? HsTariffRegime.Mfn
            : ValidateHsRegime(req.Regime, nameof(req));

        if (req.VatRatePct is { } vat && (!double.IsFinite(vat) || vat < 0 || vat > MaxHsVatRatePct))
        {
            throw new ArgumentOutOfRangeException(
                nameof(req),
                $"doslaw: vat_rate_pct must be a finite number between 0 and {MaxHsVatRatePct:G}.");
        }

        if (req.SctRatePct is { } sct && (!double.IsFinite(sct) || sct < 0 || sct > MaxHsSctRatePct))
        {
            throw new ArgumentOutOfRangeException(
                nameof(req),
                $"doslaw: sct_rate_pct must be a finite number between 0 and {MaxHsSctRatePct:G}.");
        }

        string? cleanAsOf = null;
        if (TrimToNull(req.AsOf) is { } asOf)
        {
            cleanAsOf = ValidateIsoDate(asOf, nameof(req), "as_of");
        }

        return new HsTariffCalculateRequest
        {
            HsCode = cleanCode,
            CifValue = req.CifValue,
            Currency = cleanCurrency,
            ExchangeRateVnd = req.ExchangeRateVnd,
            Regime = cleanRegime,
            VatRatePct = req.VatRatePct,
            SctRatePct = req.SctRatePct,
            AsOf = cleanAsOf,
        };
    }

    internal static GetHsTariffMcpInput BuildGetHsTariffMcpPayload(GetHsTariffMcpInput? req)
    {
        ArgumentNullException.ThrowIfNull(req);

        var cleanCode = ValidateHsCode(req.HsCode, nameof(req));

        string? cleanRegime = null;
        if (TrimToNull(req.Regime) is not null)
        {
            cleanRegime = ValidateHsRegime(req.Regime, nameof(req));
        }

        string? cleanAsOf = null;
        if (TrimToNull(req.AsOf) is { } asOf)
        {
            cleanAsOf = ValidateIsoDate(asOf, nameof(req), "as_of");
        }

        if (req.CifValue is { } cif && (!double.IsFinite(cif) || cif <= 0 || cif > MaxHsCifValue))
        {
            throw new ArgumentOutOfRangeException(
                nameof(req),
                $"doslaw: cif_value must be a finite number > 0 and <= {MaxHsCifValue:G}.");
        }

        string? cleanCurrency = null;
        if (TrimToNull(req.Currency) is not null)
        {
            cleanCurrency = ValidateHsCurrency(req.Currency, nameof(req));
        }

        if (req.ExchangeRateVnd is { } rate)
        {
            if (!double.IsFinite(rate) || rate <= 0 || rate > MaxHsExchangeRateVnd)
            {
                throw new ArgumentOutOfRangeException(
                    nameof(req),
                    $"doslaw: exchange_rate_vnd must be a finite number > 0 and <= {MaxHsExchangeRateVnd:G}.");
            }
        }
        else if (req.CifValue.HasValue && string.Equals(cleanCurrency, HsTariffCurrency.Usd, StringComparison.Ordinal))
        {
            throw new ArgumentException(
                "doslaw: exchange_rate_vnd is required when currency is 'USD'.",
                nameof(req));
        }

        if (req.VatRatePct is { } vat && (!double.IsFinite(vat) || vat < 0 || vat > MaxHsVatRatePct))
        {
            throw new ArgumentOutOfRangeException(
                nameof(req),
                $"doslaw: vat_rate_pct must be a finite number between 0 and {MaxHsVatRatePct:G}.");
        }

        if (req.SctRatePct is { } sct && (!double.IsFinite(sct) || sct < 0 || sct > MaxHsSctRatePct))
        {
            throw new ArgumentOutOfRangeException(
                nameof(req),
                $"doslaw: sct_rate_pct must be a finite number between 0 and {MaxHsSctRatePct:G}.");
        }

        return new GetHsTariffMcpInput
        {
            HsCode = cleanCode,
            Regime = cleanRegime,
            AsOf = cleanAsOf,
            CifValue = req.CifValue,
            Currency = cleanCurrency,
            ExchangeRateVnd = req.ExchangeRateVnd,
            VatRatePct = req.VatRatePct,
            SctRatePct = req.SctRatePct,
        };
    }

    internal static ByteArrayContent CreateJsonContent<T>(T payload)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(payload, DosLawJson.Options);
        var content = new ByteArrayContent(bytes);
        content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
        return content;
    }

    internal static LawApiException BuildApiException(
        HttpStatusCode statusCode,
        HttpResponseHeaders headers,
        byte[] rawBody,
        string fallbackMessage)
    {
        var requestId = ExtractRequestId(headers);
        var retryAfter = ParseRetryAfter(headers);
        var rawText = rawBody.Length > 0 ? Encoding.UTF8.GetString(rawBody) : null;

        string? errType = null;
        string? errCode = null;
        var message = fallbackMessage;

        if (rawBody.Length > 0)
        {
            try
            {
                var env = JsonSerializer.Deserialize<ApiErrorEnvelope>(rawBody, DosLawJson.Options);
                if (env?.Error is { } err)
                {
                    errType = err.Type;
                    errCode = err.Code;
                    if (!string.IsNullOrWhiteSpace(err.Message))
                    {
                        message = err.Message;
                    }

                    if (!string.IsNullOrWhiteSpace(err.RequestId))
                    {
                        requestId = err.RequestId.Trim();
                    }
                }
            }
            catch (JsonException)
            {
                // Ignore non-JSON error bodies and surface status + raw body.
            }
        }

        return new LawApiException(
            message: message,
            statusCode: (int)statusCode,
            code: errCode,
            errorType: errType,
            requestId: requestId,
            retryAfter: retryAfter,
            rawBody: rawText);
    }

    private sealed class ApiErrorEnvelope
    {
        [JsonPropertyName("error")]
        public ApiErrorDetail? Error { get; set; }
    }

    private sealed class ApiErrorDetail
    {
        [JsonPropertyName("type")]
        public string? Type { get; set; }

        [JsonPropertyName("code")]
        public string? Code { get; set; }

        [JsonPropertyName("message")]
        public string? Message { get; set; }

        [JsonPropertyName("request_id")]
        public string? RequestId { get; set; }
    }
}

/// <summary>
/// Zero-dependency async REST v1 client for the DOS Legal Core API (<c>https://api.dos.ai/v1/law</c>).
/// </summary>
public sealed class DosLawClient : IDisposable
{
    /// <summary>Production unified DOS Legal REST v1 gateway URL.</summary>
    public const string DefaultBaseUrl = LawConstants.DefaultBaseUrl;

    private readonly string _apiKey;
    private readonly string _baseUrl;
    private readonly HttpClient _httpClient;
    private readonly bool _ownsHttpClient;
    private readonly TimeSpan _timeout;
    private readonly int _maxRetries;
    private readonly TimeSpan _retryBaseDelay;
    private readonly TimeSpan _retryMaxDelay;
    private readonly string _userAgent;
    private bool _disposed;

    /// <summary>
    /// Initializes a new <see cref="DosLawClient"/> with an API key and optional configuration.
    /// </summary>
    public DosLawClient(string apiKey, DosLawClientOptions? options = null)
        : this(apiKey, options?.HttpClient, options?.HttpMessageHandler, options)
    {
    }

    /// <summary>
    /// Initializes a new <see cref="DosLawClient"/> from <see cref="DosLawClientOptions"/>.
    /// </summary>
    public DosLawClient(DosLawClientOptions options)
        : this(
            (options ?? throw new ArgumentNullException(nameof(options))).ApiKey!,
            options.HttpClient,
            options.HttpMessageHandler,
            options)
    {
    }

    /// <summary>
    /// Initializes a new <see cref="DosLawClient"/> using an injected <see cref="HttpClient"/> (e.g., via <c>IHttpClientFactory</c> DI).
    /// </summary>
    public DosLawClient(HttpClient httpClient, DosLawClientOptions options)
        : this(
            (options ?? throw new ArgumentNullException(nameof(options))).ApiKey!,
            httpClient ?? throw new ArgumentNullException(nameof(httpClient)),
            null,
            options)
    {
    }

    /// <summary>
    /// Initializes a new <see cref="DosLawClient"/> using an API key and injected <see cref="HttpClient"/>.
    /// </summary>
    public DosLawClient(string apiKey, HttpClient httpClient, DosLawClientOptions? options = null)
        : this(apiKey, httpClient ?? throw new ArgumentNullException(nameof(httpClient)), null, options)
    {
    }

    /// <summary>
    /// Initializes a new <see cref="DosLawClient"/> using an API key and custom <see cref="HttpMessageHandler"/>.
    /// </summary>
    public DosLawClient(string apiKey, HttpMessageHandler handler, DosLawClientOptions? options = null)
        : this(apiKey, null, handler ?? throw new ArgumentNullException(nameof(handler)), options)
    {
    }

    private DosLawClient(
        string apiKey,
        HttpClient? httpClient,
        HttpMessageHandler? handler,
        DosLawClientOptions? options)
    {
        _apiKey = LawClientShared.ValidateApiKey(apiKey, nameof(apiKey));
        var opts = options ?? new DosLawClientOptions();

        _baseUrl = LawClientShared.ValidateEndpointUrl(opts.BaseUrl, nameof(opts.BaseUrl));
        LawClientShared.ValidateTimeoutAndRetryConfig(
            opts.Timeout,
            opts.MaxRetries,
            opts.RetryBaseDelay,
            opts.RetryMaxDelay);

        _timeout = opts.Timeout;
        _maxRetries = opts.MaxRetries;
        _retryBaseDelay = opts.RetryBaseDelay;
        _retryMaxDelay = opts.RetryMaxDelay;
        _userAgent = LawClientShared.TrimToNull(opts.UserAgent) ?? LawClientShared.DefaultUserAgent;
        _httpClient = LawClientShared.ResolveHttpClient(httpClient, handler, out _ownsHttpClient);
    }

    /// <summary>Calls <c>GET /catalog</c> with optional domain, doc_type, temporal, jurisdiction, and pagination filters.</summary>
    public Task<CatalogResponse> BrowseCatalogAsync(
        BrowseCatalogRequest? request = null,
        CancellationToken cancellationToken = default)
    {
        var query = BuildBrowseCatalogQuery(request);
        return SendAsync<object, CatalogResponse>(HttpMethod.Get, "/catalog", query, null, retryable: true, cancellationToken);
    }

    /// <summary>Calls <c>POST /search</c> for hybrid bitemporal Vietnamese legal search.</summary>
    public Task<EvidencePack> SearchLawsAsync(
        SearchLawsRequest request,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildSearchLawsPayload(request);
        return SendAsync<SearchLawsRequest, EvidencePack>(HttpMethod.Post, "/search", null, payload, retryable: true, cancellationToken);
    }

    /// <summary>Calls <c>GET /article</c> to fetch an exact clause/article by Canonical URI.</summary>
    public Task<GetArticleResponse> GetArticleAsync(
        GetArticleRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || string.IsNullOrWhiteSpace(request.NodeUri))
        {
            throw new ArgumentException("doslaw: GetArticleAsync requires a non-empty NodeUri.", nameof(request));
        }

        var query = new List<KeyValuePair<string, string>>
        {
            new("node_uri", request.NodeUri),
        };
        if (LawClientShared.TrimToNull(request.AsOfDate) is { } asOf)
        {
            query.Add(new("as_of_date", asOf));
        }

        return SendAsync<object, GetArticleResponse>(HttpMethod.Get, "/article", query, null, retryable: true, cancellationToken);
    }

    /// <summary>Calls <c>GET /as-of</c> to reconstruct a point-in-time consolidated document view.</summary>
    public Task<LawAsOfResponse> GetLawAsOfAsync(
        GetLawAsOfRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || string.IsNullOrWhiteSpace(request.DocUri) || string.IsNullOrWhiteSpace(request.AsOfDate))
        {
            throw new ArgumentException("doslaw: GetLawAsOfAsync requires non-empty DocUri and AsOfDate.", nameof(request));
        }

        var query = new List<KeyValuePair<string, string>>
        {
            new("doc_uri", request.DocUri),
            new("as_of_date", request.AsOfDate),
        };
        if (LawClientShared.ValidateLocale(request.Locale) is { } locale)
        {
            query.Add(new("locale", locale));
        }

        return SendAsync<object, LawAsOfResponse>(HttpMethod.Get, "/as-of", query, null, retryable: true, cancellationToken);
    }

    /// <summary>Calls <c>POST /effectiveness</c> for deterministic point-in-time effectiveness verification.</summary>
    public Task<CheckEffectivenessResponse> CheckEffectivenessAsync(
        CheckEffectivenessRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || string.IsNullOrWhiteSpace(request.DocUriOrNodeUri) || string.IsNullOrWhiteSpace(request.AsOfDate))
        {
            throw new ArgumentException(
                "doslaw: CheckEffectivenessAsync requires non-empty DocUriOrNodeUri and AsOfDate.",
                nameof(request));
        }

        return SendAsync<CheckEffectivenessRequest, CheckEffectivenessResponse>(
            HttpMethod.Post, "/effectiveness", null, request, retryable: true, cancellationToken);
    }

    /// <summary>Calls <c>POST /compare</c> for a clause-level diff between two legal dates.</summary>
    public Task<CompareVersionsResponse> CompareVersionsAsync(
        CompareVersionsRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null ||
            string.IsNullOrWhiteSpace(request.NodeUri) ||
            string.IsNullOrWhiteSpace(request.DateA) ||
            string.IsNullOrWhiteSpace(request.DateB))
        {
            throw new ArgumentException(
                "doslaw: CompareVersionsAsync requires non-empty NodeUri, DateA, and DateB.",
                nameof(request));
        }

        return SendAsync<CompareVersionsRequest, CompareVersionsResponse>(
            HttpMethod.Post, "/compare", null, request, retryable: true, cancellationToken);
    }

    /// <summary>Calls <c>POST /related</c> for recursive temporal knowledge graph traversal.</summary>
    public Task<GetRelatedLawsResponse> GetRelatedLawsAsync(
        GetRelatedLawsRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || string.IsNullOrWhiteSpace(request.DocUri))
        {
            throw new ArgumentException("doslaw: GetRelatedLawsAsync requires a non-empty DocUri.", nameof(request));
        }

        return SendAsync<GetRelatedLawsRequest, GetRelatedLawsResponse>(
            HttpMethod.Post, "/related", null, request, retryable: true, cancellationToken);
    }

    /// <summary>Calls <c>POST /recent-changes</c> to list newly published, amended, repealed, or upcoming legal changes.</summary>
    public Task<GetRecentChangesResponse> GetRecentChangesAsync(
        GetRecentChangesRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || string.IsNullOrWhiteSpace(request.SinceDate))
        {
            throw new ArgumentException("doslaw: GetRecentChangesAsync requires a non-empty SinceDate.", nameof(request));
        }

        return SendAsync<GetRecentChangesRequest, GetRecentChangesResponse>(
            HttpMethod.Post, "/recent-changes", null, request, retryable: true, cancellationToken);
    }

    /// <summary>Calls <c>POST /wiki/topics</c> to fetch a derived Legal Wiki synthesis by slug or query.</summary>
    public Task<GetWikiTopicResponse> GetWikiTopicAsync(
        GetWikiTopicRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || string.IsNullOrWhiteSpace(request.SlugOrQuery))
        {
            throw new ArgumentException("doslaw: GetWikiTopicAsync requires a non-empty SlugOrQuery.", nameof(request));
        }

        return SendAsync<GetWikiTopicRequest, GetWikiTopicResponse>(
            HttpMethod.Post, "/wiki/topics", null, request, retryable: true, cancellationToken);
    }

    /// <summary>Calls <c>GET /wiki/topics/{slug}</c> to fetch a derived Legal Wiki synthesis by exact slug.</summary>
    public Task<GetWikiTopicResponse> GetWikiTopicBySlugAsync(
        string slug,
        bool? includeStale = null,
        CancellationToken cancellationToken = default)
    {
        var cleanSlug = LawClientShared.TrimToNull(slug)
            ?? throw new ArgumentException("doslaw: GetWikiTopicBySlugAsync requires a non-empty slug.", nameof(slug));

        List<KeyValuePair<string, string>>? query = null;
        if (includeStale.HasValue)
        {
            query = [new("include_stale", includeStale.Value ? "true" : "false")];
        }

        return SendAsync<object, GetWikiTopicResponse>(
            HttpMethod.Get,
            "/wiki/topics/" + Uri.EscapeDataString(cleanSlug),
            query,
            null,
            retryable: true,
            cancellationToken);
    }

    /// <summary>Calls <c>POST /citations/verify</c> for anti-hallucination citation verification.</summary>
    public Task<VerifyCitationResponse> VerifyCitationAsync(
        VerifyCitationRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null ||
            string.IsNullOrWhiteSpace(request.ClaimText) ||
            string.IsNullOrWhiteSpace(request.CitedDocNumber))
        {
            throw new ArgumentException(
                "doslaw: VerifyCitationAsync requires non-empty ClaimText and CitedDocNumber.",
                nameof(request));
        }

        return SendAsync<VerifyCitationRequest, VerifyCitationResponse>(
            HttpMethod.Post, "/citations/verify", null, request, retryable: true, cancellationToken);
    }

    /// <summary>Calls <c>POST /compliance/obligations</c> to query human-approved statutory compliance rules.</summary>
    public Task<CheckObligationsResponse> CheckObligationsAsync(
        CheckObligationsRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || (request.EntityProfile is null && string.IsNullOrWhiteSpace(request.EntityProfileId)))
        {
            throw new ArgumentException(
                "doslaw: CheckObligationsAsync requires either EntityProfile or EntityProfileId.",
                nameof(request));
        }

        if (string.IsNullOrWhiteSpace(request.PeriodYM))
        {
            throw new ArgumentException("doslaw: CheckObligationsAsync requires a non-empty PeriodYM.", nameof(request));
        }

        return SendAsync<CheckObligationsRequest, CheckObligationsResponse>(
            HttpMethod.Post, "/compliance/obligations", null, request, retryable: true, cancellationToken);
    }

    /// <summary>
    /// Calls <c>POST /compliance/impact</c> for deterministic before-vs-after regulatory impact assessment
    /// correlating clause-level legal diffs between <c>date_a</c> and <c>date_b</c> with human-approved compliance obligations.
    /// </summary>
    public Task<AssessRegulatoryImpactResponse> AssessRegulatoryImpactAsync(
        AssessRegulatoryImpactRequest request,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildAssessRegulatoryImpactPayload(request);
        return SendAsync<AssessRegulatoryImpactRequest, AssessRegulatoryImpactResponse>(
            HttpMethod.Post, "/compliance/impact", null, payload, retryable: true, cancellationToken);
    }

    /// <summary>Calls <c>GET /watch/subscriptions</c> to list active Legal Watch webhook subscriptions.</summary>
    public Task<ListWatchSubscriptionsResponse> ListWatchSubscriptionsAsync(
        CancellationToken cancellationToken = default) =>
        SendAsync<object, ListWatchSubscriptionsResponse>(
            HttpMethod.Get, "/watch/subscriptions", null, null, retryable: true, cancellationToken);

    /// <summary>
    /// Calls <c>POST /watch/subscriptions</c> to create a Legal Watch in-app or HMAC webhook subscription.
    /// Note: <c>tenant_org_id</c> is bound server-side and is never sent; this mutating call is never auto-retried.
    /// </summary>
    public Task<SubscribeChangesResponse> SubscribeChangesAsync(
        SubscribeChangesRequest request,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildSubscribeChangesPayload(request);

        return SendAsync<SubscribeChangesRequest, SubscribeChangesResponse>(
            HttpMethod.Post, "/watch/subscriptions", null, payload, retryable: false, cancellationToken);
    }

    /// <summary>Calls <c>DELETE /watch/subscriptions/{id}</c>.</summary>
    public Task<DeleteWatchSubscriptionResponse> DeleteWatchSubscriptionAsync(
        string subscriptionId,
        CancellationToken cancellationToken = default)
    {
        var cleanId = LawClientShared.TrimToNull(subscriptionId)
            ?? throw new ArgumentException(
                "doslaw: DeleteWatchSubscriptionAsync requires a non-empty subscriptionId.",
                nameof(subscriptionId));

        return SendAsync<object, DeleteWatchSubscriptionResponse>(
            HttpMethod.Delete,
            "/watch/subscriptions/" + Uri.EscapeDataString(cleanId),
            null,
            null,
            retryable: true,
            cancellationToken);
    }

    /// <summary>Calls <c>POST /feedback</c> to submit practitioner legal feedback (non-retryable).</summary>
    public Task<FeedbackSubmissionReceipt> SubmitFeedbackAsync(
        SubmitFeedbackRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null ||
            string.IsNullOrWhiteSpace(request.Category) ||
            string.IsNullOrWhiteSpace(request.Summary))
        {
            throw new ArgumentException(
                "doslaw: SubmitFeedbackAsync requires non-empty Category and Summary.",
                nameof(request));
        }

        return SendAsync<SubmitFeedbackRequest, FeedbackSubmissionReceipt>(
            HttpMethod.Post, "/feedback", null, request, retryable: false, cancellationToken);
    }

    /// <summary>Calls <c>GET /annotations</c> to list tenant-isolated legal bookmarks, notes, and watchlists.</summary>
    public Task<IReadOnlyList<TenantAnnotation>> ListAnnotationsAsync(
        CancellationToken cancellationToken = default) =>
        SendAsync<object, IReadOnlyList<TenantAnnotation>>(
            HttpMethod.Get, "/annotations", null, null, retryable: true, cancellationToken);

    /// <summary>Calls <c>POST /annotations</c> to create a tenant-isolated annotation (non-retryable).</summary>
    public Task<TenantAnnotation> CreateAnnotationAsync(
        CreateAnnotationRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null ||
            string.IsNullOrWhiteSpace(request.Kind) ||
            string.IsNullOrWhiteSpace(request.NodeUri) ||
            string.IsNullOrWhiteSpace(request.Title))
        {
            throw new ArgumentException(
                "doslaw: CreateAnnotationAsync requires non-empty Kind, NodeUri, and Title.",
                nameof(request));
        }

        return SendAsync<CreateAnnotationRequest, TenantAnnotation>(
            HttpMethod.Post, "/annotations", null, request, retryable: false, cancellationToken);
    }

    /// <summary>Calls <c>DELETE /annotations/{id}</c>.</summary>
    public Task<DeleteAnnotationResponse> DeleteAnnotationAsync(
        string annotationId,
        CancellationToken cancellationToken = default)
    {
        var cleanId = LawClientShared.TrimToNull(annotationId)
            ?? throw new ArgumentException(
                "doslaw: DeleteAnnotationAsync requires a non-empty annotationId.",
                nameof(annotationId));

        return SendAsync<object, DeleteAnnotationResponse>(
            HttpMethod.Delete,
            "/annotations/" + Uri.EscapeDataString(cleanId),
            null,
            null,
            retryable: true,
            cancellationToken);
    }

    /// <summary>Calls <c>GET /entitlements</c> to fetch the authenticated tenant's commercial tier and MST watchlist plan.</summary>
    public Task<LawEntitlementsResponse> GetEntitlementsAsync(
        CancellationToken cancellationToken = default) =>
        SendAsync<object, LawEntitlementsResponse>(
            HttpMethod.Get, "/entitlements", null, null, retryable: true, cancellationToken);

    /// <summary>
    /// Calls <c>POST /risk/lookup</c> with a JSON body (never query string) to look up Vietnamese taxpayer status
    /// and public Business Risk bulletins.
    /// </summary>
    public Task<CheckBusinessRiskResponse> CheckBusinessRiskAsync(
        CheckBusinessRiskRequest request,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildCheckBusinessRiskPayload(request);
        return SendAsync<CheckBusinessRiskRequest, CheckBusinessRiskResponse>(
            HttpMethod.Post, "/risk/lookup", null, payload, retryable: true, cancellationToken);
    }

    /// <summary>
    /// Calls <c>POST /risk/invoice-check</c> to evaluate point-in-time Vietnamese e-invoice vendor legal risk.
    /// </summary>
    public Task<CheckInvoiceVendorRiskResponse> CheckInvoiceVendorRiskAsync(
        CheckInvoiceVendorRiskRequest request,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildCheckInvoiceVendorRiskPayload(request);
        return SendAsync<CheckInvoiceVendorRiskRequest, CheckInvoiceVendorRiskResponse>(
            HttpMethod.Post, "/risk/invoice-check", null, payload, retryable: true, cancellationToken);
    }

    /// <summary>Calls <c>GET /risk/watchlist</c> to list the tenant's watched MSTs.</summary>
    public Task<ListMstWatchlistResponse> ListMstWatchlistAsync(
        ListMstWatchlistQuery? query = null,
        CancellationToken cancellationToken = default)
    {
        List<KeyValuePair<string, string>>? queryParams = null;
        if (query is not null)
        {
            if (query.Limit is { } limit && (limit < 1 || limit > 500))
            {
                throw new ArgumentOutOfRangeException(nameof(query), "doslaw: Limit must be between 1 and 500.");
            }

            if (query.Offset is { } offset && (offset < 0 || offset > 10_000))
            {
                throw new ArgumentOutOfRangeException(nameof(query), "doslaw: Offset must be between 0 and 10000.");
            }

            queryParams = [];
            if (query.Limit.HasValue)
            {
                queryParams.Add(new("limit", query.Limit.Value.ToString(CultureInfo.InvariantCulture)));
            }

            if (query.Offset.HasValue)
            {
                queryParams.Add(new("offset", query.Offset.Value.ToString(CultureInfo.InvariantCulture)));
            }

            if (queryParams.Count == 0)
            {
                queryParams = null;
            }
        }

        return SendAsync<object, ListMstWatchlistResponse>(
            HttpMethod.Get, "/risk/watchlist", queryParams, null, retryable: true, cancellationToken);
    }

    /// <summary>Calls <c>POST /risk/watchlist</c> to add MSTs to the tenant's watchlist (non-retryable).</summary>
    public Task<AddMstWatchlistResponse> AddMstWatchlistAsync(
        AddMstWatchlistRequest request,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildAddMstWatchlistPayload(request);
        return SendAsync<AddMstWatchlistRequest, AddMstWatchlistResponse>(
            HttpMethod.Post, "/risk/watchlist", null, payload, retryable: false, cancellationToken);
    }

    /// <summary>Calls <c>DELETE /risk/watchlist/{id}</c> to remove a watched MST item by UUID.</summary>
    public Task<DeleteMstWatchlistItemResponse> DeleteMstWatchlistItemAsync(
        string itemId,
        CancellationToken cancellationToken = default)
    {
        var validId = LawClientShared.ValidateUuid(itemId, nameof(itemId), "itemId");
        return SendAsync<object, DeleteMstWatchlistItemResponse>(
            HttpMethod.Delete,
            "/risk/watchlist/" + Uri.EscapeDataString(validId),
            null,
            null,
            retryable: true,
            cancellationToken);
    }

    /// <summary>Calls <c>POST /risk/corrections</c> to submit a right-of-correction request (non-retryable).</summary>
    public Task<CreateBusinessRiskCorrectionResponse> CreateBusinessRiskCorrectionAsync(
        CreateBusinessRiskCorrectionRequest request,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildCreateBusinessRiskCorrectionPayload(request);
        return SendAsync<CreateBusinessRiskCorrectionRequest, CreateBusinessRiskCorrectionResponse>(
            HttpMethod.Post, "/risk/corrections", null, payload, retryable: false, cancellationToken);
    }

    /// <summary>
    /// Calls <c>GET /case-law</c> to search official Vietnam Supreme People's Court precedents (Án lệ TANDTC)
    /// with optional keyword, domain, status, year, cited statutory <c>doc_uri</c>, and pagination filters.
    /// </summary>
    public Task<CaseLawSearchOutput> SearchCaseLawPrecedentsAsync(
        CaseLawSearchInput? request = null,
        CancellationToken cancellationToken = default)
    {
        var normalized = LawClientShared.BuildCaseLawSearchPayload(request);
        var query = BuildCaseLawSearchQuery(normalized);
        return SendAsync<object, CaseLawSearchOutput>(
            HttpMethod.Get, "/case-law", query, null, retryable: true, cancellationToken);
    }

    /// <summary>
    /// Calls <c>GET /case-law/{slug}</c> to fetch full details of an official Supreme People's Court precedent (Án lệ)
    /// including full text and linked statutory legal bases.
    /// </summary>
    public Task<CaseLawPrecedentDetail> GetCaseLawPrecedentAsync(
        string slug,
        CancellationToken cancellationToken = default)
    {
        var cleanSlug = LawClientShared.ValidateCaseLawSlug(slug, nameof(slug));
        return SendAsync<object, CaseLawPrecedentDetail>(
            HttpMethod.Get,
            "/case-law/" + Uri.EscapeDataString(cleanSlug),
            null,
            null,
            retryable: true,
            cancellationToken);
    }

    /// <summary>
    /// Calls <c>GET /case-law/{slug}</c> using a <see cref="GetCaseLawPrecedentInput"/> payload.
    /// </summary>
    public Task<CaseLawPrecedentDetail> GetCaseLawPrecedentAsync(
        GetCaseLawPrecedentInput request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        var cleanSlug = LawClientShared.ValidateCaseLawSlug(request.Slug, nameof(request));
        return SendAsync<object, CaseLawPrecedentDetail>(
            HttpMethod.Get,
            "/case-law/" + Uri.EscapeDataString(cleanSlug),
            null,
            null,
            retryable: true,
            cancellationToken);
    }

    /// <summary>
    /// Calls <c>GET /templates</c> to search Official Vietnamese Legal Templates and Administrative Forms
    /// with optional keyword, domain, source type, effectiveness status, point-in-time date, and pagination filters.
    /// </summary>
    public Task<TemplatesListResponse> ListTemplatesAsync(
        ListTemplatesRequest? request = null,
        CancellationToken cancellationToken = default)
    {
        var normalized = LawClientShared.BuildListTemplatesPayload(request);
        var query = BuildListTemplatesQuery(normalized);
        return SendAsync<object, TemplatesListResponse>(
            HttpMethod.Get, "/templates", query, null, retryable: true, cancellationToken);
    }

    /// <summary>
    /// Calls <c>GET /templates/{id}</c> to fetch full details of an Official Legal Template by canonical ID
    /// (with safe URL-encoding of <c>:</c> as <c>%3A</c> on the wire).
    /// </summary>
    public Task<TemplateDetail> GetTemplateByIdAsync(
        string id,
        string? asOfDate = null,
        CancellationToken cancellationToken = default)
    {
        var normalized = LawClientShared.BuildGetTemplatePayload(id, asOfDate, nameof(id), nameof(asOfDate));
        List<KeyValuePair<string, string>>? query = normalized.AsOfDate is not null
            ? [new("as_of_date", normalized.AsOfDate)]
            : null;
        return SendAsync<object, TemplateDetail>(
            HttpMethod.Get,
            "/templates/" + Uri.EscapeDataString(normalized.Id),
            query,
            null,
            retryable: true,
            cancellationToken);
    }

    /// <summary>
    /// Calls <c>GET /templates/{id}</c> using a <see cref="GetTemplateRequest"/> payload.
    /// </summary>
    public Task<TemplateDetail> GetTemplateByIdAsync(
        GetTemplateRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        var normalized = LawClientShared.BuildGetTemplatePayload(request.Id, request.AsOfDate, nameof(request), nameof(request));
        List<KeyValuePair<string, string>>? query = normalized.AsOfDate is not null
            ? [new("as_of_date", normalized.AsOfDate)]
            : null;
        return SendAsync<object, TemplateDetail>(
            HttpMethod.Get,
            "/templates/" + Uri.EscapeDataString(normalized.Id),
            query,
            null,
            retryable: true,
            cancellationToken);
    }

    /// <summary>
    /// Calls <c>GET /templates/{id}/docx</c> to download a Curated Contract Template as raw binary OOXML (<c>.docx</c>) bytes.
    /// Strictly validates <paramref name="id"/> as a curated template ID (<c>curated:&lt;slug&gt;</c>),
    /// percent-encodes <c>:</c> as <c>%3A</c> on the wire, preserves raw binary bytes, and parses JSON
    /// <see cref="LawApiException"/> payloads on 4xx/5xx responses.
    /// </summary>
    public async Task<TemplateDocxDownload> DownloadTemplateDocxAsync(
        string id,
        CancellationToken cancellationToken = default)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);

        var cleanId = LawClientShared.ValidateCuratedTemplateId(id, nameof(id));
        var path = "/templates/" + Uri.EscapeDataString(cleanId) + "/docx";
        var targetUrl = _baseUrl + path;

        for (var attempt = 0; ; attempt++)
        {
            cancellationToken.ThrowIfCancellationRequested();

            HttpRequestMessage BuildRequest()
            {
                var req = new HttpRequestMessage(HttpMethod.Get, targetUrl);
                req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _apiKey);
                req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.openxmlformats-officedocument.wordprocessingml.document"));
                req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                req.Headers.TryAddWithoutValidation("User-Agent", _userAgent);
                return req;
            }

            var (statusCode, headers, contentType, contentDisposition, rawBody) = await LawClientShared
                .SendBinaryAttemptAsync(_httpClient, _timeout, BuildRequest, cancellationToken)
                .ConfigureAwait(false);

            var codeInt = (int)statusCode;
            if (codeInt is >= 200 and < 300)
            {
                if (rawBody.Length == 0)
                {
                    throw new LawApiException(
                        message: $"doslaw: unexpected empty 2xx binary response body from {path}.",
                        statusCode: codeInt,
                        code: LawErrorCode.InternalError,
                        requestId: LawClientShared.ExtractRequestId(headers));
                }

                return new TemplateDocxDownload(
                    Data: rawBody,
                    ContentType: contentType ?? "application/octet-stream",
                    ContentDisposition: contentDisposition,
                    Filename: LawClientShared.ExtractFilenameFromContentDisposition(contentDisposition),
                    RequestId: LawClientShared.ExtractRequestId(headers));
            }

            if ((statusCode == HttpStatusCode.TooManyRequests || statusCode == HttpStatusCode.ServiceUnavailable) &&
                attempt < _maxRetries)
            {
                var retryAfter = LawClientShared.ParseRetryAfter(headers);
                var delay = LawClientShared.ComputeRetryDelay(attempt, retryAfter, _retryBaseDelay, _retryMaxDelay);
                if (delay.HasValue)
                {
                    if (delay.Value > TimeSpan.Zero)
                    {
                        await Task.Delay(delay.Value, cancellationToken).ConfigureAwait(false);
                    }
                    else
                    {
                        cancellationToken.ThrowIfCancellationRequested();
                    }

                    continue;
                }
            }

            throw LawClientShared.BuildApiException(
                statusCode,
                headers,
                rawBody,
                $"HTTP {codeInt} from {path}");
        }
    }

    /// <summary>Calls <c>GET /openapi.json</c> to fetch the live OpenAPI 3.1 document.</summary>
    public Task<JsonElement> GetOpenApiSpecAsync(CancellationToken cancellationToken = default) =>
        SendAsync<object, JsonElement>(
            HttpMethod.Get, "/openapi.json", null, null, retryable: true, cancellationToken);

    /// <summary>
    /// Calls <c>GET /hs-codes</c> to search Vietnam HS nomenclature codes (2/4/6/8 digits)
    /// with MFN and best preferential FTA tariff highlights.
    /// </summary>
    public Task<HsCodeSearchResponse> SearchHsCodesAsync(
        HsCodeSearchQuery? query = null,
        CancellationToken cancellationToken = default)
    {
        var normalized = LawClientShared.BuildHsCodeSearchPayload(query);
        var queryParams = BuildHsCodeSearchQuery(normalized);
        return SendAsync<object, HsCodeSearchResponse>(
            HttpMethod.Get, "/hs-codes", queryParams, null, retryable: true, cancellationToken);
    }

    /// <summary>
    /// Calls <c>GET /hs-codes/{code}</c> to fetch full nomenclature breadcrumb, child subheadings,
    /// and statutory MFN/VAT/SCT/FTA tariff rates for a normalized 2-, 4-, 6-, or 8-digit HS code.
    /// </summary>
    public Task<HsCodeDetail> GetHsCodeDetailAsync(
        string code,
        string? regime = null,
        string? asOf = null,
        CancellationToken cancellationToken = default)
    {
        var normalizedCode = LawClientShared.ValidateHsCode(code, nameof(code));
        List<KeyValuePair<string, string>>? query = null;

        if (LawClientShared.TrimToNull(regime) is not null)
        {
            var cleanRegime = LawClientShared.ValidateHsRegime(regime, nameof(regime));
            query ??= [];
            query.Add(new("regime", cleanRegime));
        }

        if (LawClientShared.TrimToNull(asOf) is { } trimmedAsOf)
        {
            var cleanAsOf = LawClientShared.ValidateIsoDate(trimmedAsOf, nameof(asOf), "as_of");
            query ??= [];
            query.Add(new("as_of", cleanAsOf));
        }

        return SendAsync<object, HsCodeDetail>(
            HttpMethod.Get,
            "/hs-codes/" + Uri.EscapeDataString(normalizedCode),
            query,
            null,
            retryable: true,
            cancellationToken);
    }

    /// <summary>
    /// Calls <c>POST /hs-codes/calculate</c> for deterministic Vietnam import duty, SCT, VAT,
    /// and landed cost estimation under MFN or preferential FTA tariff regimes.
    /// </summary>
    public Task<HsTariffCalculateResponse> CalculateHsTariffAsync(
        HsTariffCalculateRequest request,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildHsTariffCalculatePayload(request);
        return SendAsync<HsTariffCalculateRequest, HsTariffCalculateResponse>(
            HttpMethod.Post, "/hs-codes/calculate", null, payload, retryable: true, cancellationToken);
    }

    /// <summary>
    /// Calls <c>GET /procedures</c> to search Vietnamese Administrative Procedures (Thủ tục hành chính — TTHC)
    /// with optional keyword, execution level, promulgating agency code, category, full-process, and pagination filters.
    /// </summary>
    public Task<ProcedureSearchResponse> SearchProceduresAsync(
        ProcedureSearchQuery? query = null,
        CancellationToken cancellationToken = default)
    {
        var normalized = LawClientShared.BuildProcedureSearchPayload(query);
        var queryParams = BuildProcedureSearchQuery(normalized);
        return SendAsync<object, ProcedureSearchResponse>(
            HttpMethod.Get, "/procedures", queryParams, null, retryable: true, cancellationToken);
    }

    /// <summary>
    /// Calls <c>GET /procedures/{codeOrSlug}</c> to fetch full details of a Vietnamese Administrative Procedure (TTHC)
    /// including execution steps, dossier components, official form attachments, and live Legal-Basis Drift Alerts.
    /// </summary>
    public Task<ProcedureDetail> GetProcedureAsync(
        string codeOrSlug,
        string? asOfDate = null,
        CancellationToken cancellationToken = default)
    {
        var normalized = LawClientShared.BuildGetProcedurePayload(
            codeOrSlug,
            asOfDate,
            nameof(codeOrSlug),
            nameof(asOfDate));
        List<KeyValuePair<string, string>>? query = normalized.AsOfDate is not null
            ? [new("as_of_date", normalized.AsOfDate)]
            : null;
        return SendAsync<object, ProcedureDetail>(
            HttpMethod.Get,
            "/procedures/" + Uri.EscapeDataString(normalized.CodeOrSlug),
            query,
            null,
            retryable: true,
            cancellationToken);
    }

    /// <summary>
    /// Calls <c>GET /procedures/{codeOrSlug}</c> using a <see cref="GetProcedureRequest"/> payload.
    /// </summary>
    public Task<ProcedureDetail> GetProcedureAsync(
        GetProcedureRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        var normalized = LawClientShared.BuildGetProcedurePayload(
            request.CodeOrSlug,
            request.AsOfDate,
            nameof(request),
            nameof(request));
        List<KeyValuePair<string, string>>? query = normalized.AsOfDate is not null
            ? [new("as_of_date", normalized.AsOfDate)]
            : null;
        return SendAsync<object, ProcedureDetail>(
            HttpMethod.Get,
            "/procedures/" + Uri.EscapeDataString(normalized.CodeOrSlug),
            query,
            null,
            retryable: true,
            cancellationToken);
    }

    /// <inheritdoc />
    public void Dispose()
    {
        if (!_disposed)
        {
            if (_ownsHttpClient)
            {
                _httpClient.Dispose();
            }

            _disposed = true;
        }
    }

    private static List<KeyValuePair<string, string>>? BuildBrowseCatalogQuery(BrowseCatalogRequest? req)
    {
        if (req is null)
        {
            return null;
        }

        var (scope, province) = LawClientShared.ValidateJurisdictionFilter(req.Scope, req.Province);
        var (docType, status, issuer, year, _) = LawClientShared.ValidateAdvancedFilters(
            req.DocType,
            req.Status,
            req.Issuer,
            req.Year,
            null);
        var sort = LawClientShared.ValidateCatalogSort(req.Sort);

        var cleanQ = LawClientShared.TrimToNull(req.Q);
        if (cleanQ is not null && cleanQ.Length > LawConstants.CatalogQueryMaxLength)
        {
            throw new ArgumentException(
                $"doslaw: q must be at most {LawConstants.CatalogQueryMaxLength} characters.",
                nameof(req));
        }

        if (req.Page is < 0)
        {
            throw new ArgumentOutOfRangeException(nameof(req), "doslaw: Page must be non-negative.");
        }

        if (req.Limit is < 0)
        {
            throw new ArgumentOutOfRangeException(nameof(req), "doslaw: Limit must be non-negative.");
        }

        var query = new List<KeyValuePair<string, string>>();
        if (LawClientShared.TrimToNull(req.Domain) is { } domain)
        {
            query.Add(new("domain", domain));
        }

        if (docType is not null)
        {
            query.Add(new("doc_type", docType));
        }

        if (LawClientShared.TrimToNull(req.AsOfDate) is { } asOf)
        {
            query.Add(new("as_of_date", asOf));
        }

        if (status is not null)
        {
            query.Add(new("status", status));
        }

        if (issuer is not null)
        {
            query.Add(new("issuer", issuer));
        }

        if (year.HasValue)
        {
            query.Add(new("year", year.Value.ToString(CultureInfo.InvariantCulture)));
        }

        if (sort is not null)
        {
            query.Add(new("sort", sort));
        }

        if (req.Page is > 0)
        {
            query.Add(new("page", req.Page.Value.ToString(CultureInfo.InvariantCulture)));
        }

        if (req.Limit is > 0)
        {
            query.Add(new("limit", req.Limit.Value.ToString(CultureInfo.InvariantCulture)));
        }

        if (scope is not null)
        {
            query.Add(new("scope", scope));
        }

        if (province is not null)
        {
            query.Add(new("province", province));
        }

        if (cleanQ is not null)
        {
            query.Add(new("q", cleanQ));
        }

        return query.Count > 0 ? query : null;
    }

    private static List<KeyValuePair<string, string>>? BuildCaseLawSearchQuery(CaseLawSearchInput req)
    {
        var query = new List<KeyValuePair<string, string>>();
        if (req.Q is not null)
        {
            query.Add(new("q", req.Q));
        }

        if (req.Domain is not null)
        {
            query.Add(new("domain", req.Domain));
        }

        if (req.Status is not null)
        {
            query.Add(new("status", req.Status));
        }

        if (req.Year.HasValue)
        {
            query.Add(new("year", req.Year.Value.ToString(CultureInfo.InvariantCulture)));
        }

        if (req.DocUri is not null)
        {
            query.Add(new("doc_uri", req.DocUri));
        }

        if (req.Page.HasValue)
        {
            query.Add(new("page", req.Page.Value.ToString(CultureInfo.InvariantCulture)));
        }

        if (req.Limit.HasValue)
        {
            query.Add(new("limit", req.Limit.Value.ToString(CultureInfo.InvariantCulture)));
        }

        return query.Count > 0 ? query : null;
    }

    private static List<KeyValuePair<string, string>>? BuildListTemplatesQuery(ListTemplatesRequest req)
    {
        var query = new List<KeyValuePair<string, string>>();
        if (req.Q is not null)
        {
            query.Add(new("q", req.Q));
        }

        if (req.Domain is not null)
        {
            query.Add(new("domain", req.Domain));
        }

        if (req.SourceType is not null)
        {
            query.Add(new("source_type", req.SourceType));
        }

        if (req.Status is not null)
        {
            query.Add(new("status", req.Status));
        }

        if (req.AsOfDate is not null)
        {
            query.Add(new("as_of_date", req.AsOfDate));
        }

        if (req.Page.HasValue)
        {
            query.Add(new("page", req.Page.Value.ToString(CultureInfo.InvariantCulture)));
        }

        if (req.Limit.HasValue)
        {
            query.Add(new("limit", req.Limit.Value.ToString(CultureInfo.InvariantCulture)));
        }

        return query.Count > 0 ? query : null;
    }

    private static List<KeyValuePair<string, string>>? BuildHsCodeSearchQuery(HsCodeSearchQuery req)
    {
        var query = new List<KeyValuePair<string, string>>();
        if (req.Q is not null)
        {
            query.Add(new("q", req.Q));
        }

        if (req.Chapter is not null)
        {
            query.Add(new("chapter", req.Chapter));
        }

        if (req.Level.HasValue)
        {
            query.Add(new("level", req.Level.Value.ToString(CultureInfo.InvariantCulture)));
        }

        if (req.Regime is not null)
        {
            query.Add(new("regime", req.Regime));
        }

        if (req.AsOf is not null)
        {
            query.Add(new("as_of", req.AsOf));
        }

        if (req.Page.HasValue)
        {
            query.Add(new("page", req.Page.Value.ToString(CultureInfo.InvariantCulture)));
        }

        if (req.Limit.HasValue)
        {
            query.Add(new("limit", req.Limit.Value.ToString(CultureInfo.InvariantCulture)));
        }

        return query.Count > 0 ? query : null;
    }

    private static List<KeyValuePair<string, string>>? BuildProcedureSearchQuery(ProcedureSearchQuery req)
    {
        var query = new List<KeyValuePair<string, string>>();
        if (req.Q is not null)
        {
            query.Add(new("q", req.Q));
        }

        if (req.Level is not null)
        {
            query.Add(new("level", req.Level));
        }

        if (req.AgencyCode is not null)
        {
            query.Add(new("agency_code", req.AgencyCode));
        }

        if (req.Category is not null)
        {
            query.Add(new("category", req.Category));
        }

        if (req.FullProcess.HasValue)
        {
            query.Add(new("full_process", req.FullProcess.Value ? "true" : "false"));
        }

        if (req.Page.HasValue)
        {
            query.Add(new("page", req.Page.Value.ToString(CultureInfo.InvariantCulture)));
        }

        if (req.PageSize.HasValue)
        {
            query.Add(new("page_size", req.PageSize.Value.ToString(CultureInfo.InvariantCulture)));
        }

        return query.Count > 0 ? query : null;
    }

    private async Task<TResponse> SendAsync<TRequest, TResponse>(
        HttpMethod method,
        string path,
        List<KeyValuePair<string, string>>? query,
        TRequest? body,
        bool retryable,
        CancellationToken cancellationToken)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);

        var targetUrl = _baseUrl + path;
        if (query is { Count: > 0 })
        {
            var sb = new StringBuilder(targetUrl.Length + query.Count * 24);
            sb.Append(targetUrl);
            for (var i = 0; i < query.Count; i++)
            {
                sb.Append(i == 0 ? '?' : '&');
                sb.Append(Uri.EscapeDataString(query[i].Key));
                sb.Append('=');
                sb.Append(Uri.EscapeDataString(query[i].Value));
            }

            targetUrl = sb.ToString();
        }

        for (var attempt = 0; ; attempt++)
        {
            cancellationToken.ThrowIfCancellationRequested();

            HttpRequestMessage BuildRequest()
            {
                var req = new HttpRequestMessage(method, targetUrl);
                req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _apiKey);
                req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                req.Headers.TryAddWithoutValidation("User-Agent", _userAgent);
                if (body is not null)
                {
                    req.Content = LawClientShared.CreateJsonContent(body);
                }

                return req;
            }

            var (statusCode, headers, _, rawBody) = await LawClientShared
                .SendAttemptAsync(_httpClient, _timeout, BuildRequest, cancellationToken)
                .ConfigureAwait(false);

            var codeInt = (int)statusCode;
            if (codeInt is >= 200 and < 300)
            {
                if (rawBody.Length == 0)
                {
                    throw new JsonException($"doslaw: unexpected empty 2xx response body from {path}.");
                }

                var decoded = JsonSerializer.Deserialize<TResponse>(rawBody, DosLawJson.Options)
                    ?? throw new JsonException($"doslaw: unexpected null JSON response body from {path}.");
                return decoded;
            }

            if (retryable &&
                (statusCode == HttpStatusCode.TooManyRequests || statusCode == HttpStatusCode.ServiceUnavailable) &&
                attempt < _maxRetries)
            {
                var retryAfter = LawClientShared.ParseRetryAfter(headers);
                var delay = LawClientShared.ComputeRetryDelay(attempt, retryAfter, _retryBaseDelay, _retryMaxDelay);
                if (delay.HasValue)
                {
                    if (delay.Value > TimeSpan.Zero)
                    {
                        await Task.Delay(delay.Value, cancellationToken).ConfigureAwait(false);
                    }
                    else
                    {
                        cancellationToken.ThrowIfCancellationRequested();
                    }

                    continue;
                }
            }

            throw LawClientShared.BuildApiException(
                statusCode,
                headers,
                rawBody,
                $"HTTP {codeInt} from {path}");
        }
    }
}
