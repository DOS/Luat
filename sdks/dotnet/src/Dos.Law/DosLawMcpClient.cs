using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Dos.Law;

/// <summary>
/// Exception thrown when an MCP server returns a JSON-RPC 2.0 error envelope.
/// </summary>
public sealed class LawMcpException : Exception
{
    /// <summary>JSON-RPC 2.0 error code.</summary>
    public int Code { get; }

    /// <summary>Optional structured JSON-RPC error data.</summary>
    public JsonElement? ErrorData { get; }

    /// <summary>Initializes a new instance of <see cref="LawMcpException"/>.</summary>
    public LawMcpException(int code, string message, JsonElement? errorData = null)
        : base($"MCP JSON-RPC error {code}: {message}")
    {
        Code = code;
        ErrorData = errorData;
    }
}

/// <summary>
/// Configuration options for <see cref="DosLawMcpClient"/>.
/// </summary>
public sealed class DosLawMcpClientOptions
{
    /// <summary>Unified DOS API key (<c>dos_sk_...</c>).</summary>
    public string? ApiKey { get; set; }

    /// <summary>Streamable HTTP MCP endpoint URL. Non-loopback endpoints must use <c>https://</c>.</summary>
    public string Endpoint { get; set; } = LawConstants.DefaultMcpUrl;

    /// <summary>MCP protocol version header value (default <c>2025-03-26</c>).</summary>
    public string ProtocolVersion { get; set; } = LawConstants.McpProtocolVersion;

    /// <summary>MCP client implementation name sent in <c>initialize</c>.</summary>
    public string ClientName { get; set; } = "dos-law-dotnet";

    /// <summary>MCP client implementation version sent in <c>initialize</c>.</summary>
    public string ClientVersion { get; set; } = LawConstants.SdkVersion;

    /// <summary>Custom <c>User-Agent</c> header sent on outbound MCP requests.</summary>
    public string UserAgent { get; set; } = LawClientShared.DefaultUserAgent;

    /// <summary>Per-attempt HTTP request timeout (default 30 seconds).</summary>
    public TimeSpan Timeout { get; set; } = TimeSpan.FromSeconds(30);

    /// <summary>Maximum automatic retry attempts on <c>429</c>/<c>503</c> for safe calls (0..5, default 2).</summary>
    public int MaxRetries { get; set; } = 2;

    /// <summary>Base exponential backoff delay for automatic retries (default 250ms).</summary>
    public TimeSpan RetryBaseDelay { get; set; } = TimeSpan.FromMilliseconds(250);

    /// <summary>Maximum retry delay cap, including <c>Retry-After</c> ceilings (default 10s).</summary>
    public TimeSpan RetryMaxDelay { get; set; } = TimeSpan.FromSeconds(10);

    /// <summary>Optional pre-configured <see cref="System.Net.Http.HttpClient"/> instance.</summary>
    public HttpClient? HttpClient { get; set; }

    /// <summary>Optional custom <see cref="System.Net.Http.HttpMessageHandler"/> when <see cref="HttpClient"/> is not supplied.</summary>
    public HttpMessageHandler? HttpMessageHandler { get; set; }
}

/// <summary>
/// MCP client or server implementation metadata exchanged during <c>initialize</c>.
/// </summary>
public sealed class McpImplementation
{
    /// <summary>Implementation name.</summary>
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    /// <summary>Implementation version.</summary>
    [JsonPropertyName("version")]
    public string Version { get; set; } = string.Empty;
}

/// <summary>
/// Result payload returned by MCP <c>initialize</c>.
/// </summary>
public sealed class McpInitializeResult
{
    /// <summary>Negotiated MCP protocol version.</summary>
    [JsonPropertyName("protocolVersion")]
    public string ProtocolVersion { get; set; } = string.Empty;

    /// <summary>Optional server capability declarations.</summary>
    [JsonPropertyName("capabilities")]
    public IReadOnlyDictionary<string, JsonElement>? Capabilities { get; set; }

    /// <summary>Optional server implementation metadata.</summary>
    [JsonPropertyName("serverInfo")]
    public McpImplementation? ServerInfo { get; set; }

    /// <summary>Optional server usage instructions.</summary>
    [JsonPropertyName("instructions")]
    public string? Instructions { get; set; }
}

/// <summary>
/// Single tool definition returned by MCP <c>tools/list</c>.
/// </summary>
public sealed class McpToolDefinition
{
    /// <summary>Canonical tool name.</summary>
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    /// <summary>Optional human-readable tool description.</summary>
    [JsonPropertyName("description")]
    public string? Description { get; set; }

    /// <summary>Optional JSON Schema for input arguments.</summary>
    [JsonPropertyName("inputSchema")]
    public JsonElement? InputSchema { get; set; }

    /// <summary>Optional JSON Schema for structured output.</summary>
    [JsonPropertyName("outputSchema")]
    public JsonElement? OutputSchema { get; set; }
}

/// <summary>
/// Result payload returned by MCP <c>tools/list</c>.
/// </summary>
public sealed class McpListToolsResult
{
    /// <summary>Discovered MCP tools.</summary>
    [JsonPropertyName("tools")]
    public IReadOnlyList<McpToolDefinition> Tools { get; set; } = Array.Empty<McpToolDefinition>();
}

/// <summary>
/// Single content item returned inside <see cref="McpToolCallResult"/>.
/// </summary>
public sealed class McpContentItem
{
    /// <summary>Content type (e.g., <c>text</c>).</summary>
    [JsonPropertyName("type")]
    public string Type { get; set; } = string.Empty;

    /// <summary>Optional text payload.</summary>
    [JsonPropertyName("text")]
    public string? Text { get; set; }
}

/// <summary>
/// Result payload returned by MCP <c>tools/call</c>.
/// </summary>
public sealed class McpToolCallResult
{
    /// <summary>Text/content entries returned by the tool.</summary>
    [JsonPropertyName("content")]
    public IReadOnlyList<McpContentItem> Content { get; set; } = Array.Empty<McpContentItem>();

    /// <summary>Structured JSON output returned by the tool, if present.</summary>
    [JsonPropertyName("structuredContent")]
    public JsonElement? StructuredContent { get; set; }

    /// <summary>True if the tool execution signaled an application-level error.</summary>
    [JsonPropertyName("isError")]
    public bool IsError { get; set; }

    /// <summary>
    /// Deserializes <see cref="StructuredContent"/> into <typeparamref name="T"/>.
    /// Throws <see cref="InvalidOperationException"/> if <see cref="StructuredContent"/> is absent.
    /// </summary>
    public T DeserializeStructured<T>(JsonSerializerOptions? options = null)
    {
        if (StructuredContent is not { } element || element.ValueKind == JsonValueKind.Undefined || element.ValueKind == JsonValueKind.Null)
        {
            throw new InvalidOperationException("doslaw: MCP tool result has no structuredContent.");
        }

        return element.Deserialize<T>(options ?? DosLawJson.Options)
            ?? throw new JsonException($"doslaw: MCP structuredContent deserialized to null for {typeof(T).Name}.");
    }
}

/// <summary>
/// Streamable HTTP MCP <c>2025-03-26</c> JSON-RPC 2.0 client targeting <c>https://api.dos.ai/mcp/law</c>.
/// </summary>
public sealed class DosLawMcpClient : IDisposable
{
    /// <summary>Production unified Streamable HTTP MCP 2025-03-26 endpoint.</summary>
    public const string DefaultMcpUrl = LawConstants.DefaultMcpUrl;

    /// <summary>Supported Streamable HTTP MCP protocol version.</summary>
    public const string ProtocolVersion = LawConstants.McpProtocolVersion;

    private readonly string _apiKey;
    private readonly string _endpoint;
    private readonly string _protocolVersion;
    private readonly string _clientName;
    private readonly string _clientVersion;
    private readonly string _userAgent;
    private readonly HttpClient _httpClient;
    private readonly bool _ownsHttpClient;
    private readonly TimeSpan _timeout;
    private readonly int _maxRetries;
    private readonly TimeSpan _retryBaseDelay;
    private readonly TimeSpan _retryMaxDelay;
    private readonly object _sessionLock = new();
    private string? _sessionId;
    private long _nextId;
    private bool _disposed;

    /// <summary>
    /// Initializes a new <see cref="DosLawMcpClient"/> with an API key and optional configuration.
    /// </summary>
    public DosLawMcpClient(string apiKey, DosLawMcpClientOptions? options = null)
        : this(apiKey, options?.HttpClient, options?.HttpMessageHandler, options)
    {
    }

    /// <summary>
    /// Initializes a new <see cref="DosLawMcpClient"/> from <see cref="DosLawMcpClientOptions"/>.
    /// </summary>
    public DosLawMcpClient(DosLawMcpClientOptions options)
        : this(
            (options ?? throw new ArgumentNullException(nameof(options))).ApiKey!,
            options.HttpClient,
            options.HttpMessageHandler,
            options)
    {
    }

    /// <summary>
    /// Initializes a new <see cref="DosLawMcpClient"/> using an injected <see cref="HttpClient"/>.
    /// </summary>
    public DosLawMcpClient(HttpClient httpClient, DosLawMcpClientOptions options)
        : this(
            (options ?? throw new ArgumentNullException(nameof(options))).ApiKey!,
            httpClient ?? throw new ArgumentNullException(nameof(httpClient)),
            null,
            options)
    {
    }

    /// <summary>
    /// Initializes a new <see cref="DosLawMcpClient"/> using an API key and injected <see cref="HttpClient"/>.
    /// </summary>
    public DosLawMcpClient(string apiKey, HttpClient httpClient, DosLawMcpClientOptions? options = null)
        : this(apiKey, httpClient ?? throw new ArgumentNullException(nameof(httpClient)), null, options)
    {
    }

    /// <summary>
    /// Initializes a new <see cref="DosLawMcpClient"/> using an API key and custom <see cref="HttpMessageHandler"/>.
    /// </summary>
    public DosLawMcpClient(string apiKey, HttpMessageHandler handler, DosLawMcpClientOptions? options = null)
        : this(apiKey, null, handler ?? throw new ArgumentNullException(nameof(handler)), options)
    {
    }

    private DosLawMcpClient(
        string apiKey,
        HttpClient? httpClient,
        HttpMessageHandler? handler,
        DosLawMcpClientOptions? options)
    {
        _apiKey = LawClientShared.ValidateApiKey(apiKey, nameof(apiKey));
        var opts = options ?? new DosLawMcpClientOptions();

        _endpoint = LawClientShared.ValidateEndpointUrl(opts.Endpoint, nameof(opts.Endpoint));
        LawClientShared.ValidateTimeoutAndRetryConfig(
            opts.Timeout,
            opts.MaxRetries,
            opts.RetryBaseDelay,
            opts.RetryMaxDelay);

        _protocolVersion = LawClientShared.TrimToNull(opts.ProtocolVersion) ?? ProtocolVersion;
        _clientName = LawClientShared.TrimToNull(opts.ClientName) ?? "dos-law-dotnet";
        _clientVersion = LawClientShared.TrimToNull(opts.ClientVersion) ?? LawConstants.SdkVersion;
        _userAgent = LawClientShared.TrimToNull(opts.UserAgent) ?? LawClientShared.DefaultUserAgent;
        _timeout = opts.Timeout;
        _maxRetries = opts.MaxRetries;
        _retryBaseDelay = opts.RetryBaseDelay;
        _retryMaxDelay = opts.RetryMaxDelay;
        _httpClient = LawClientShared.ResolveHttpClient(httpClient, handler, out _ownsHttpClient);
    }

    /// <summary>
    /// Current <c>Mcp-Session-Id</c> negotiated with the MCP server, if any.
    /// </summary>
    public string? SessionId
    {
        get
        {
            lock (_sessionLock)
            {
                return _sessionId;
            }
        }
    }

    /// <summary>
    /// Performs the full MCP <c>2025-03-26</c> initialization handshake:
    /// sends <c>initialize</c> followed by the <c>notifications/initialized</c> notification.
    /// </summary>
    public async Task<McpInitializeResult> InitializeAsync(CancellationToken cancellationToken = default)
    {
        var initParams = new InitializeParams
        {
            ProtocolVersion = _protocolVersion,
            Capabilities = new Dictionary<string, object>(),
            ClientInfo = new McpImplementation
            {
                Name = _clientName,
                Version = _clientVersion,
            },
        };

        var result = await RpcAsync<InitializeParams, McpInitializeResult>(
            "initialize",
            initParams,
            retryable: true,
            cancellationToken).ConfigureAwait(false);

        await NotifyAsync("notifications/initialized", null, cancellationToken).ConfigureAwait(false);
        return result;
    }

    /// <summary>Sends an MCP JSON-RPC <c>ping</c> health check.</summary>
    public async Task PingAsync(CancellationToken cancellationToken = default) =>
        await RpcCoreAsync<object>("ping", null, retryable: true, cancellationToken).ConfigureAwait(false);

    /// <summary>Calls <c>tools/list</c> to discover available MCP tools.</summary>
    public Task<McpListToolsResult> ListToolsAsync(CancellationToken cancellationToken = default) =>
        RpcAsync<object, McpListToolsResult>("tools/list", null, retryable: true, cancellationToken);

    /// <summary>
    /// Invokes a named MCP tool via <c>tools/call</c>.
    /// Mutating <c>subscribe_changes</c> calls are never automatically retried.
    /// </summary>
    public Task<McpToolCallResult> CallToolAsync(
        string name,
        object? arguments = null,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(name))
        {
            throw new ArgumentException("doslaw: CallToolAsync requires a non-empty tool name.", nameof(name));
        }

        var retryable = !string.Equals(name, "subscribe_changes", StringComparison.Ordinal);
        var rpcParams = new CallToolParams
        {
            Name = name,
            Arguments = arguments ?? new Dictionary<string, object?>(),
        };

        return RpcAsync<CallToolParams, McpToolCallResult>(
            "tools/call",
            rpcParams,
            retryable,
            cancellationToken);
    }

    // Typed convenience helpers for all 16 canonical MCP tools:

    /// <summary>Calls the <c>search_laws</c> MCP tool after validating jurisdiction and search filters.</summary>
    public Task<McpToolCallResult> SearchLawsAsync(
        SearchLawsRequest request,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildSearchLawsPayload(request);
        return CallToolAsync("search_laws", payload, cancellationToken);
    }

    /// <summary>Calls the <c>get_article</c> MCP tool.</summary>
    public Task<McpToolCallResult> GetArticleAsync(
        GetArticleRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || string.IsNullOrWhiteSpace(request.NodeUri))
        {
            throw new ArgumentException("doslaw: MCP GetArticleAsync requires a non-empty NodeUri.", nameof(request));
        }

        return CallToolAsync("get_article", request, cancellationToken);
    }

    /// <summary>Calls the <c>get_law_as_of</c> MCP tool.</summary>
    public Task<McpToolCallResult> GetLawAsOfAsync(
        GetLawAsOfRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || string.IsNullOrWhiteSpace(request.DocUri) || string.IsNullOrWhiteSpace(request.AsOfDate))
        {
            throw new ArgumentException(
                "doslaw: MCP GetLawAsOfAsync requires non-empty DocUri and AsOfDate.",
                nameof(request));
        }

        var payload = new GetLawAsOfRequest
        {
            DocUri = request.DocUri,
            AsOfDate = request.AsOfDate,
            Locale = LawClientShared.ValidateLocale(request.Locale),
        };
        return CallToolAsync("get_law_as_of", payload, cancellationToken);
    }

    /// <summary>Calls the <c>check_effectiveness</c> MCP tool.</summary>
    public Task<McpToolCallResult> CheckEffectivenessAsync(
        CheckEffectivenessRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || string.IsNullOrWhiteSpace(request.DocUriOrNodeUri) || string.IsNullOrWhiteSpace(request.AsOfDate))
        {
            throw new ArgumentException(
                "doslaw: MCP CheckEffectivenessAsync requires non-empty DocUriOrNodeUri and AsOfDate.",
                nameof(request));
        }

        return CallToolAsync("check_effectiveness", request, cancellationToken);
    }

    /// <summary>Calls the <c>compare_versions</c> MCP tool.</summary>
    public Task<McpToolCallResult> CompareVersionsAsync(
        CompareVersionsRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null ||
            string.IsNullOrWhiteSpace(request.NodeUri) ||
            string.IsNullOrWhiteSpace(request.DateA) ||
            string.IsNullOrWhiteSpace(request.DateB))
        {
            throw new ArgumentException(
                "doslaw: MCP CompareVersionsAsync requires non-empty NodeUri, DateA, and DateB.",
                nameof(request));
        }

        return CallToolAsync("compare_versions", request, cancellationToken);
    }

    /// <summary>Calls the <c>get_related_laws</c> MCP tool.</summary>
    public Task<McpToolCallResult> GetRelatedLawsAsync(
        GetRelatedLawsRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || string.IsNullOrWhiteSpace(request.DocUri))
        {
            throw new ArgumentException("doslaw: MCP GetRelatedLawsAsync requires a non-empty DocUri.", nameof(request));
        }

        return CallToolAsync("get_related_laws", request, cancellationToken);
    }

    /// <summary>Calls the <c>get_recent_changes</c> MCP tool.</summary>
    public Task<McpToolCallResult> GetRecentChangesAsync(
        GetRecentChangesRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || string.IsNullOrWhiteSpace(request.SinceDate))
        {
            throw new ArgumentException("doslaw: MCP GetRecentChangesAsync requires a non-empty SinceDate.", nameof(request));
        }

        return CallToolAsync("get_recent_changes", request, cancellationToken);
    }

    /// <summary>Calls the <c>get_wiki_topic</c> MCP tool.</summary>
    public Task<McpToolCallResult> GetWikiTopicAsync(
        GetWikiTopicRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || string.IsNullOrWhiteSpace(request.SlugOrQuery))
        {
            throw new ArgumentException("doslaw: MCP GetWikiTopicAsync requires a non-empty SlugOrQuery.", nameof(request));
        }

        return CallToolAsync("get_wiki_topic", request, cancellationToken);
    }

    /// <summary>Calls the <c>verify_citation</c> MCP tool.</summary>
    public Task<McpToolCallResult> VerifyCitationAsync(
        VerifyCitationRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null ||
            string.IsNullOrWhiteSpace(request.ClaimText) ||
            string.IsNullOrWhiteSpace(request.CitedDocNumber))
        {
            throw new ArgumentException(
                "doslaw: MCP VerifyCitationAsync requires non-empty ClaimText and CitedDocNumber.",
                nameof(request));
        }

        return CallToolAsync("verify_citation", request, cancellationToken);
    }

    /// <summary>Calls the <c>check_obligations</c> MCP tool.</summary>
    public Task<McpToolCallResult> CheckObligationsAsync(
        CheckObligationsRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || (request.EntityProfile is null && string.IsNullOrWhiteSpace(request.EntityProfileId)))
        {
            throw new ArgumentException(
                "doslaw: MCP CheckObligationsAsync requires either EntityProfile or EntityProfileId.",
                nameof(request));
        }

        if (string.IsNullOrWhiteSpace(request.PeriodYM))
        {
            throw new ArgumentException("doslaw: MCP CheckObligationsAsync requires a non-empty PeriodYM.", nameof(request));
        }

        return CallToolAsync("check_obligations", request, cancellationToken);
    }

    /// <summary>
    /// Calls the <c>subscribe_changes</c> MCP tool (never sends <c>tenant_org_id</c>, never auto-retried).
    /// </summary>
    public Task<McpToolCallResult> SubscribeChangesAsync(
        SubscribeChangesRequest request,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildSubscribeChangesPayload(request);
        return CallToolAsync("subscribe_changes", payload, cancellationToken);
    }

    /// <summary>Calls the <c>check_business_risk</c> MCP tool.</summary>
    public Task<McpToolCallResult> CheckBusinessRiskAsync(
        CheckBusinessRiskRequest request,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildCheckBusinessRiskPayload(request);
        return CallToolAsync("check_business_risk", payload, cancellationToken);
    }

    /// <summary>Calls the <c>check_invoice_vendor_risk</c> MCP tool.</summary>
    public Task<McpToolCallResult> CheckInvoiceVendorRiskAsync(
        CheckInvoiceVendorRiskRequest request,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildCheckInvoiceVendorRiskPayload(request);
        return CallToolAsync("check_invoice_vendor_risk", payload, cancellationToken);
    }

    /// <summary>Calls the <c>assess_regulatory_impact</c> MCP tool.</summary>
    public Task<McpToolCallResult> AssessRegulatoryImpactAsync(
        AssessRegulatoryImpactRequest request,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildAssessRegulatoryImpactPayload(request);
        return CallToolAsync("assess_regulatory_impact", payload, cancellationToken);
    }

    /// <summary>Calls the <c>search_precedents</c> MCP tool to search official Supreme People's Court precedents (Án lệ).</summary>
    public Task<McpToolCallResult> SearchPrecedentsAsync(
        CaseLawSearchInput? request = null,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildCaseLawSearchPayload(request);
        return CallToolAsync("search_precedents", payload, cancellationToken);
    }

    /// <summary>Calls the <c>get_precedent</c> MCP tool to fetch full details of a Supreme People's Court precedent by slug.</summary>
    public Task<McpToolCallResult> GetPrecedentAsync(
        GetCaseLawPrecedentInput request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        var cleanSlug = LawClientShared.ValidateCaseLawSlug(request.Slug, nameof(request));
        return CallToolAsync("get_precedent", new GetCaseLawPrecedentInput { Slug = cleanSlug }, cancellationToken);
    }

    /// <summary>Calls the <c>get_precedent</c> MCP tool by canonical precedent slug.</summary>
    public Task<McpToolCallResult> GetPrecedentAsync(
        string slug,
        CancellationToken cancellationToken = default)
    {
        var cleanSlug = LawClientShared.ValidateCaseLawSlug(slug, nameof(slug));
        return CallToolAsync("get_precedent", new GetCaseLawPrecedentInput { Slug = cleanSlug }, cancellationToken);
    }

    /// <summary>Calls the <c>search_templates</c> MCP tool to search Official Vietnamese Legal Templates and Administrative Forms.</summary>
    public Task<McpToolCallResult> SearchTemplatesAsync(
        ListTemplatesRequest? request = null,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildListTemplatesPayload(request);
        return CallToolAsync("search_templates", payload, cancellationToken);
    }

    /// <summary>Calls the <c>get_template</c> MCP tool to fetch full details of an Official Legal Template by ID.</summary>
    public Task<McpToolCallResult> GetTemplateAsync(
        GetTemplateRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        var payload = LawClientShared.BuildGetTemplatePayload(request.Id, request.AsOfDate, nameof(request), nameof(request));
        return CallToolAsync("get_template", payload, cancellationToken);
    }

    /// <summary>Calls the <c>get_template</c> MCP tool by canonical template ID and optional <c>as_of_date</c>.</summary>
    public Task<McpToolCallResult> GetTemplateAsync(
        string id,
        string? asOfDate = null,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildGetTemplatePayload(id, asOfDate, nameof(id), nameof(asOfDate));
        return CallToolAsync("get_template", payload, cancellationToken);
    }

    /// <summary>Calls the <c>search_hs_codes</c> MCP tool to search Vietnam HS nomenclature codes with MFN &amp; FTA tariff highlights.</summary>
    public Task<McpToolCallResult> SearchHsCodesAsync(
        SearchHsCodesMcpInput? request = null,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildSearchHsCodesMcpPayload(request);
        return CallToolAsync("search_hs_codes", payload, cancellationToken);
    }

    /// <summary>Calls the <c>get_hs_tariff</c> MCP tool to fetch HS tariff rates and optional landed cost calculation.</summary>
    public Task<McpToolCallResult> GetHsTariffAsync(
        GetHsTariffMcpInput request,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildGetHsTariffMcpPayload(request);
        return CallToolAsync("get_hs_tariff", payload, cancellationToken);
    }

    /// <summary>Calls the <c>get_hs_tariff</c> MCP tool by HS code with optional <c>regime</c> and <c>as_of</c> date.</summary>
    public Task<McpToolCallResult> GetHsTariffAsync(
        string hsCode,
        string? regime = null,
        string? asOf = null,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildGetHsTariffMcpPayload(new GetHsTariffMcpInput
        {
            HsCode = hsCode,
            Regime = regime,
            AsOf = asOf,
        });
        return CallToolAsync("get_hs_tariff", payload, cancellationToken);
    }

    /// <summary>Calls the <c>search_procedures</c> MCP tool to search Vietnamese Administrative Procedures (TTHC).</summary>
    public Task<McpToolCallResult> SearchProceduresAsync(
        ProcedureSearchQuery? request = null,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildProcedureSearchPayload(request);
        return CallToolAsync("search_procedures", payload, cancellationToken);
    }

    /// <summary>Calls the <c>get_procedure</c> MCP tool to fetch full details of an Administrative Procedure (TTHC) by code or slug.</summary>
    public Task<McpToolCallResult> GetProcedureAsync(
        GetProcedureRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        var payload = LawClientShared.BuildGetProcedurePayload(
            request.CodeOrSlug,
            request.AsOfDate,
            nameof(request),
            nameof(request));
        return CallToolAsync("get_procedure", payload, cancellationToken);
    }

    /// <summary>Calls the <c>get_procedure</c> MCP tool by official procedure code or slug with optional <c>as_of_date</c>.</summary>
    public Task<McpToolCallResult> GetProcedureAsync(
        string codeOrSlug,
        string? asOfDate = null,
        CancellationToken cancellationToken = default)
    {
        var payload = LawClientShared.BuildGetProcedurePayload(
            codeOrSlug,
            asOfDate,
            nameof(codeOrSlug),
            nameof(asOfDate));
        return CallToolAsync("get_procedure", payload, cancellationToken);
    }

    /// <summary>Calls the <c>screen_decree_141</c> MCP tool for Decree 141/2026/NĐ-CP compliance screening.</summary>
    public Task<McpToolCallResult> ScreenDecree141Async(
        IReadOnlyDictionary<string, object?> arguments,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(arguments);
        return CallToolAsync("screen_decree_141", arguments, cancellationToken);
    }

    /// <summary>Calls the <c>screen_decree_441</c> MCP tool for Decree 441/2026/NĐ-CP compliance screening.</summary>
    public Task<McpToolCallResult> ScreenDecree441Async(
        IReadOnlyDictionary<string, object?> arguments,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(arguments);
        return CallToolAsync("screen_decree_441", arguments, cancellationToken);
    }

    /// <summary>Calls the <c>check_vat_2027</c> MCP tool for Vietnam VAT 2027 cutover (8% -&gt; 10%) screening.</summary>
    public Task<McpToolCallResult> CheckVat2027Async(
        IReadOnlyDictionary<string, object?> arguments,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(arguments);
        return CallToolAsync("check_vat_2027", arguments, cancellationToken);
    }

    /// <summary>Calls the <c>check_pit_bhxh_2026</c> MCP tool for Vietnam PIT (Law 109/2025/QH15 &amp; Decree 253/2026/NĐ-CP) and compulsory BHXH/BHYT/BHTN screening.</summary>
    public Task<McpToolCallResult> CheckPitBhxh2026Async(
        IReadOnlyDictionary<string, object?> arguments,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(arguments);
        return CallToolAsync("check_pit_bhxh_2026", arguments, cancellationToken);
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

    private void CaptureSessionId(HttpResponseHeaders headers)
    {
        if (headers.TryGetValues("Mcp-Session-Id", out var values))
        {
            foreach (var v in values)
            {
                var trimmed = LawClientShared.TrimToNull(v);
                if (trimmed is not null)
                {
                    lock (_sessionLock)
                    {
                        _sessionId = trimmed;
                    }

                    break;
                }
            }
        }
    }

    private HttpRequestMessage BuildMcpRequest<T>(T payload)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, _endpoint);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _apiKey);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("text/event-stream"));
        req.Headers.TryAddWithoutValidation("MCP-Protocol-Version", _protocolVersion);
        req.Headers.TryAddWithoutValidation("User-Agent", _userAgent);

        if (SessionId is { } sid)
        {
            req.Headers.TryAddWithoutValidation("Mcp-Session-Id", sid);
        }

        req.Content = LawClientShared.CreateJsonContent(payload);
        return req;
    }

    private async Task NotifyAsync(
        string method,
        object? parameters,
        CancellationToken cancellationToken)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);

        var payload = new JsonRpcRequest<object?>
        {
            JsonRpc = "2.0",
            Id = null,
            Method = method,
            Params = parameters,
        };

        var (statusCode, headers, _, rawBody) = await LawClientShared
            .SendAttemptAsync(_httpClient, _timeout, () => BuildMcpRequest(payload), cancellationToken)
            .ConfigureAwait(false);

        CaptureSessionId(headers);

        var codeInt = (int)statusCode;
        if (codeInt is < 200 or >= 300)
        {
            throw LawClientShared.BuildApiException(
                statusCode,
                headers,
                rawBody,
                $"MCP notification HTTP {codeInt}");
        }
    }

    private async Task<TResult> RpcAsync<TParams, TResult>(
        string method,
        TParams? parameters,
        bool retryable,
        CancellationToken cancellationToken)
    {
        var resultElem = await RpcCoreAsync(method, parameters, retryable, cancellationToken).ConfigureAwait(false);
        if (resultElem is not { } elem || elem.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null)
        {
            throw new JsonException($"doslaw: MCP response for '{method}' had missing or null result.");
        }

        return elem.Deserialize<TResult>(DosLawJson.Options)
            ?? throw new JsonException($"doslaw: MCP result for '{method}' deserialized to null.");
    }

    private async Task<JsonElement?> RpcCoreAsync<TParams>(
        string method,
        TParams? parameters,
        bool retryable,
        CancellationToken cancellationToken)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);

        var id = Interlocked.Increment(ref _nextId);
        var payload = new JsonRpcRequest<TParams?>
        {
            JsonRpc = "2.0",
            Id = id,
            Method = method,
            Params = parameters,
        };

        for (var attempt = 0; ; attempt++)
        {
            cancellationToken.ThrowIfCancellationRequested();

            var (statusCode, headers, contentType, rawBody) = await LawClientShared
                .SendAttemptAsync(_httpClient, _timeout, () => BuildMcpRequest(payload), cancellationToken)
                .ConfigureAwait(false);

            CaptureSessionId(headers);

            var codeInt = (int)statusCode;
            var isJsonContent = contentType?.Contains("application/json", StringComparison.OrdinalIgnoreCase) ?? false;
            var isSseContent = contentType?.Contains("text/event-stream", StringComparison.OrdinalIgnoreCase) ?? false;

            if (codeInt is < 200 or >= 300)
            {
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

                if (rawBody.Length > 0 && isJsonContent)
                {
                    try
                    {
                        var errEnv = JsonSerializer.Deserialize<JsonRpcResponse>(rawBody, DosLawJson.Options);
                        if (errEnv?.Error is { } rpcErr)
                        {
                            throw new LawMcpException(rpcErr.Code, rpcErr.Message, rpcErr.Data);
                        }
                    }
                    catch (JsonException)
                    {
                        // Fall through to HTTP LawApiException.
                    }
                }

                throw LawClientShared.BuildApiException(
                    statusCode,
                    headers,
                    rawBody,
                    $"MCP HTTP {codeInt}");
            }

            if (rawBody.Length == 0)
            {
                throw new JsonException($"doslaw: MCP HTTP {codeInt} returned an empty body for '{method}'.");
            }

            var envelope = isSseContent
                ? ParseSseJsonRpc(Encoding.UTF8.GetString(rawBody), id)
                : JsonSerializer.Deserialize<JsonRpcResponse>(rawBody, DosLawJson.Options)
                  ?? throw new JsonException("doslaw: MCP JSON-RPC response deserialized to null.");

            if (envelope.Error is { } envErr)
            {
                throw new LawMcpException(envErr.Code, envErr.Message, envErr.Data);
            }

            return envelope.Result;
        }
    }

    internal static JsonRpcResponse ParseSseJsonRpc(string rawSse, long? expectedId = null)
    {
        var dataLines = new List<string>();
        JsonRpcResponse? lastMatching = null;
        JsonRpcResponse? lastFallback = null;

        void FlushEvent()
        {
            if (dataLines.Count == 0)
            {
                return;
            }

            var payload = string.Join('\n', dataLines).Trim();
            dataLines.Clear();
            if (payload.Length == 0 || string.Equals(payload, "[DONE]", StringComparison.Ordinal))
            {
                return;
            }

            var parsed = JsonSerializer.Deserialize<JsonRpcResponse>(payload, DosLawJson.Options)
                ?? throw new JsonException("doslaw: MCP SSE JSON-RPC payload deserialized to null.");

            // Ignore JSON-RPC server notifications / requests that carry neither result nor error.
            var hasResult = parsed.Result is { ValueKind: not JsonValueKind.Undefined };
            var hasError = parsed.Error is not null;
            if (!hasResult && !hasError)
            {
                return;
            }

            if (!expectedId.HasValue)
            {
                lastMatching = parsed;
                return;
            }

            if (parsed.Id is { ValueKind: JsonValueKind.Number } idElem &&
                idElem.TryGetInt64(out var parsedId))
            {
                if (parsedId == expectedId.Value)
                {
                    lastMatching = parsed;
                }

                return;
            }

            if (parsed.Id is null || parsed.Id.Value.ValueKind == JsonValueKind.Null)
            {
                lastFallback = parsed;
            }
        }

        using var reader = new StringReader(rawSse);
        string? line;
        while ((line = reader.ReadLine()) is not null)
        {
            if (line.StartsWith("data:", StringComparison.Ordinal))
            {
                dataLines.Add(line[5..].TrimStart(' ', '\t'));
            }
            else if (string.IsNullOrWhiteSpace(line))
            {
                FlushEvent();
            }
        }

        FlushEvent();

        return lastMatching
            ?? lastFallback
            ?? throw new InvalidOperationException("doslaw: MCP SSE stream ended without a matching JSON-RPC payload.");
    }

    private sealed class InitializeParams
    {
        [JsonPropertyName("protocolVersion")]
        public string ProtocolVersion { get; set; } = string.Empty;

        [JsonPropertyName("capabilities")]
        public IDictionary<string, object> Capabilities { get; set; } = new Dictionary<string, object>();

        [JsonPropertyName("clientInfo")]
        public McpImplementation ClientInfo { get; set; } = new();
    }

    private sealed class CallToolParams
    {
        [JsonPropertyName("name")]
        public string Name { get; set; } = string.Empty;

        [JsonPropertyName("arguments")]
        public object Arguments { get; set; } = new();
    }

    private sealed class JsonRpcRequest<TParams>
    {
        [JsonPropertyName("jsonrpc")]
        public string JsonRpc { get; set; } = "2.0";

        [JsonPropertyName("id")]
        public long? Id { get; set; }

        [JsonPropertyName("method")]
        public string Method { get; set; } = string.Empty;

        [JsonPropertyName("params")]
        public TParams? Params { get; set; }
    }

    internal sealed class JsonRpcResponse
    {
        [JsonPropertyName("jsonrpc")]
        public string JsonRpc { get; set; } = "2.0";

        [JsonPropertyName("id")]
        public JsonElement? Id { get; set; }

        [JsonPropertyName("result")]
        public JsonElement? Result { get; set; }

        [JsonPropertyName("error")]
        public JsonRpcErrorBody? Error { get; set; }
    }

    internal sealed class JsonRpcErrorBody
    {
        [JsonPropertyName("code")]
        public int Code { get; set; }

        [JsonPropertyName("message")]
        public string Message { get; set; } = string.Empty;

        [JsonPropertyName("data")]
        public JsonElement? Data { get; set; }
    }
}
