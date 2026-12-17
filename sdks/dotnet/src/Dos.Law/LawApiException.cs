namespace Dos.Law;

/// <summary>
/// Exception thrown when the DOS Legal REST API or Commercial Gateway returns a non-success HTTP status.
/// </summary>
public sealed class LawApiException : Exception
{
    /// <summary>HTTP status code returned by the server.</summary>
    public int StatusCode { get; }

    /// <summary>Canonical <see cref="LawErrorCode"/> or gateway error code, when provided.</summary>
    public string? Code { get; }

    /// <summary>Gateway error type (e.g., <c>permission_error</c>, <c>insufficient_quota</c>), when provided.</summary>
    public string? ErrorType { get; }

    /// <summary>Request diagnostic identifier from <c>X-Request-Id</c> or the JSON error body.</summary>
    public string? RequestId { get; }

    /// <summary>Parsed <c>Retry-After</c> duration when present on <c>429</c>/<c>503</c> responses.</summary>
    public TimeSpan? RetryAfter { get; }

    /// <summary>Raw response body string, if available.</summary>
    public string? RawBody { get; }

    /// <summary>
    /// Initializes a new instance of <see cref="LawApiException"/>.
    /// </summary>
    public LawApiException(
        string message,
        int statusCode,
        string? code = null,
        string? errorType = null,
        string? requestId = null,
        TimeSpan? retryAfter = null,
        string? rawBody = null,
        Exception? innerException = null)
        : base(FormatMessage(statusCode, code, requestId, message), innerException)
    {
        StatusCode = statusCode;
        Code = string.IsNullOrWhiteSpace(code) ? null : code;
        ErrorType = string.IsNullOrWhiteSpace(errorType) ? null : errorType;
        RequestId = string.IsNullOrWhiteSpace(requestId) ? null : requestId;
        RetryAfter = retryAfter;
        RawBody = rawBody;
    }

    private static string FormatMessage(int statusCode, string? code, string? requestId, string message)
    {
        var cleanCode = string.IsNullOrWhiteSpace(code) ? null : code;
        var cleanReqId = string.IsNullOrWhiteSpace(requestId) ? null : requestId;
        if (cleanCode is not null && cleanReqId is not null)
        {
            return $"doslaw: HTTP {statusCode} ({cleanCode}, request_id={cleanReqId}): {message}";
        }

        if (cleanCode is not null)
        {
            return $"doslaw: HTTP {statusCode} ({cleanCode}): {message}";
        }

        return $"doslaw: HTTP {statusCode}: {message}";
    }
}
