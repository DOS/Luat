using System.Globalization;
using System.Net;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Dos.Law.Cli;

/// <summary>
/// I/O and environment abstraction for <see cref="CliApp"/> (enables in-process unit testing).
/// </summary>
public sealed class CliIo
{
    /// <summary>Standard console I/O and process environment.</summary>
    public static CliIo Default { get; } = new(
        Console.Out,
        Console.Error,
        Environment.GetEnvironmentVariable);

    /// <summary>Standard output writer.</summary>
    public TextWriter Out { get; }

    /// <summary>Standard error writer.</summary>
    public TextWriter Error { get; }

    /// <summary>Environment variable lookup function.</summary>
    public Func<string, string?> GetEnv { get; }

    /// <summary>Optional custom <see cref="HttpMessageHandler"/> factory for testing.</summary>
    public Func<HttpMessageHandler?>? CreateHttpMessageHandler { get; }

    /// <summary>Initializes a new <see cref="CliIo"/> instance.</summary>
    public CliIo(
        TextWriter stdout,
        TextWriter stderr,
        Func<string, string?> getEnv,
        Func<HttpMessageHandler?>? createHttpMessageHandler = null)
    {
        Out = stdout ?? throw new ArgumentNullException(nameof(stdout));
        Error = stderr ?? throw new ArgumentNullException(nameof(stderr));
        GetEnv = getEnv ?? throw new ArgumentNullException(nameof(getEnv));
        CreateHttpMessageHandler = createHttpMessageHandler;
    }
}

/// <summary>
/// Shared JSON serialization options for CLI output.
/// </summary>
public static class CliJson
{
    /// <summary>Indented JSON options preserving Vietnamese UTF-8 characters.</summary>
    public static JsonSerializerOptions Indented { get; } = new()
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    /// <summary>Compact JSON options preserving Vietnamese UTF-8 characters.</summary>
    public static JsonSerializerOptions Compact { get; } = new()
    {
        WriteIndented = false,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };
}

/// <summary>
/// Redacts raw API keys (<c>dos_sk_...</c>), Bearer headers, and explicitly registered secrets from output.
/// </summary>
public sealed partial class SecretRedactor
{
    [GeneratedRegex(@"Bearer\s+[^\s""',;}\]]+", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex BearerPattern();

    [GeneratedRegex(@"dos_sk_[A-Za-z0-9_.\-]+", RegexOptions.CultureInvariant)]
    private static partial Regex DosSkPattern();

    private readonly string[] _literals;

    /// <summary>Initializes a redactor for the provided secret candidates.</summary>
    public SecretRedactor(IEnumerable<string?> secrets)
    {
        var set = new HashSet<string>(StringComparer.Ordinal);
        foreach (var raw in secrets)
        {
            if (string.IsNullOrEmpty(raw))
            {
                continue;
            }

            if (raw.Length >= 4)
            {
                set.Add(raw);
            }

            var trimmed = raw.Trim();
            if (trimmed.Length >= 4)
            {
                set.Add(trimmed);
            }
        }

        _literals = set.OrderByDescending(static s => s.Length).ToArray();
    }

    /// <summary>Returns a redacted copy of <paramref name="text"/>.</summary>
    public string Redact(string text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return text;
        }

        var result = BearerPattern().Replace(text, "Bearer [REDACTED]");
        result = DosSkPattern().Replace(result, "dos_sk_[REDACTED]");
        foreach (var literal in _literals)
        {
            result = result.Replace(literal, "[REDACTED]", StringComparison.Ordinal);
        }

        return result;
    }

    /// <summary>Writes a redacted line to <paramref name="writer"/>.</summary>
    public void WriteLine(TextWriter writer, string line) => writer.WriteLine(Redact(line));
}

/// <summary>
/// Strict HTTPS endpoint validation allowing loopback hosts (<c>127.0.0.1</c>, <c>localhost</c>, <c>[::1]</c>) for mock/local tests.
/// </summary>
public static class UrlValidator
{
    /// <summary>
    /// Validates an endpoint URL and returns the normalized URL (without trailing slashes),
    /// or returns <see langword="false"/> with an error message.
    /// </summary>
    public static bool TryValidateEndpointUrl(string? rawUrl, string flagName, out string normalizedUrl, out string error)
    {
        normalizedUrl = string.Empty;
        error = string.Empty;

        var trimmed = rawUrl?.Trim() ?? string.Empty;
        if (trimmed.Length == 0)
        {
            error = $"{flagName} must not be empty.";
            return false;
        }

        foreach (var ch in trimmed)
        {
            if (ch <= 0x20 || ch == 0x7F || ch == '\\' || char.IsWhiteSpace(ch))
            {
                error = $"{flagName} must not contain whitespace, backslashes, or control characters.";
                return false;
            }
        }

        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out var parsed))
        {
            error = $"{flagName} is not a valid absolute URL.";
            return false;
        }

        if (!string.IsNullOrEmpty(parsed.UserInfo))
        {
            error = $"{flagName} must not include embedded credentials.";
            return false;
        }

        var afterScheme = trimmed.IndexOf("://", StringComparison.Ordinal);
        if (afterScheme < 0)
        {
            error = $"{flagName} must include a valid scheme and authority.";
            return false;
        }

        var authorityStart = afterScheme + 3;
        var authorityEnd = trimmed.IndexOfAny(['/', '?', '#'], authorityStart);
        var rawAuthority = authorityEnd >= 0 ? trimmed[authorityStart..authorityEnd] : trimmed[authorityStart..];
        if (rawAuthority.Length == 0 || rawAuthority.Contains('@'))
        {
            error = $"{flagName} must not include embedded credentials.";
            return false;
        }

        if (trimmed.IndexOfAny(['?', '#']) >= 0 ||
            !string.IsNullOrEmpty(parsed.Query) ||
            !string.IsNullOrEmpty(parsed.Fragment))
        {
            error = $"{flagName} must not include query parameters or fragments.";
            return false;
        }

        var host = parsed.DnsSafeHost;
        if (string.IsNullOrEmpty(host))
        {
            error = $"{flagName} must include a host.";
            return false;
        }

        if (parsed.Port is < 1 or > 65535)
        {
            error = $"{flagName} includes an invalid port.";
            return false;
        }

        var scheme = parsed.Scheme.ToLowerInvariant();
        if (scheme == "https")
        {
            normalizedUrl = trimmed.TrimEnd('/');
            return true;
        }

        if (scheme == "http")
        {
            if (IsLoopbackHost(host))
            {
                normalizedUrl = trimmed.TrimEnd('/');
                return true;
            }

            error = $"{flagName} must use https:// for non-loopback hosts (loopback http://127.0.0.1, http://localhost, and http://[::1] are allowed for local/mock testing).";
            return false;
        }

        error = $"{flagName} must use https:// or local loopback http:// (got scheme '{parsed.Scheme}').";
        return false;
    }

    /// <summary>Reports whether <paramref name="host"/> is a loopback hostname or IP.</summary>
    public static bool IsLoopbackHost(string host)
    {
        if (string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        var unbracketed = host.StartsWith('[') && host.EndsWith(']') ? host[1..^1] : host;
        if (IPAddress.TryParse(unbracketed, out var ip))
        {
            return IPAddress.IsLoopback(ip);
        }

        return false;
    }
}

/// <summary>
/// Parsed CLI arguments for a subcommand.
/// </summary>
public sealed class ParsedArgs
{
    /// <summary>Positional arguments in order.</summary>
    public List<string> Positional { get; } = [];

    /// <summary>Last value seen for each long flag (without leading <c>--</c>).</summary>
    public Dictionary<string, string> Flags { get; } = new(StringComparer.Ordinal);

    /// <summary>All values seen for each long flag (without leading <c>--</c>).</summary>
    public Dictionary<string, List<string>> FlagValues { get; } = new(StringComparer.Ordinal);

    /// <summary>Value-taking flags that were passed without a value.</summary>
    public HashSet<string> MissingValueFlags { get; } = new(StringComparer.Ordinal);

    /// <summary>Boolean flags that were explicitly passed a non-boolean value via <c>--flag=value</c>.</summary>
    public Dictionary<string, string> InvalidBooleanFlagValues { get; } = new(StringComparer.Ordinal);

    /// <summary>Unknown short flags encountered (e.g. <c>-x</c>).</summary>
    public List<string> UnknownShortFlags { get; } = [];

    /// <summary>Whether <c>--help</c> or <c>-h</c> was requested.</summary>
    public bool HelpRequested { get; set; }

    /// <summary>Gets whether a boolean flag is set to true.</summary>
    public bool HasBoolFlag(string name) =>
        Flags.TryGetValue(name, out var value) && string.Equals(value, "true", StringComparison.Ordinal);

    /// <summary>Gets the string value for <paramref name="name"/>, or <see langword="null"/> if absent.</summary>
    public string? GetFlag(string name) =>
        Flags.TryGetValue(name, out var value) ? value : null;
}

/// <summary>
/// Lightweight zero-dependency argument parser for <c>dos-law-check</c> subcommands.
/// </summary>
public static class CliArgParser
{
    /// <summary>Parses <paramref name="args"/> using the specified boolean flag set.</summary>
    public static ParsedArgs Parse(ReadOnlySpan<string> args, IReadOnlySet<string> booleanFlags)
    {
        var parsed = new ParsedArgs();
        var afterDoubleDash = false;

        for (var i = 0; i < args.Length; i++)
        {
            var token = args[i];
            if (afterDoubleDash)
            {
                parsed.Positional.Add(token);
                continue;
            }

            if (token == "--")
            {
                afterDoubleDash = true;
                continue;
            }

            if (token is "-h" or "--help")
            {
                parsed.HelpRequested = true;
                continue;
            }

            if (token.StartsWith("--", StringComparison.Ordinal) && token.Length > 2)
            {
                var body = token[2..];
                var eqIdx = body.IndexOf('=');
                if (eqIdx >= 0)
                {
                    var key = body[..eqIdx];
                    var val = body[(eqIdx + 1)..];
                    if (booleanFlags.Contains(key))
                    {
                        if (val is "true" or "false")
                        {
                            RecordFlag(parsed, key, val);
                        }
                        else
                        {
                            parsed.InvalidBooleanFlagValues[key] = val;
                        }
                    }
                    else
                    {
                        RecordFlag(parsed, key, val);
                    }
                }
                else
                {
                    var key = body;
                    if (booleanFlags.Contains(key))
                    {
                        RecordFlag(parsed, key, "true");
                    }
                    else if (i + 1 < args.Length && !LooksLikeOption(args[i + 1]))
                    {
                        i++;
                        RecordFlag(parsed, key, args[i]);
                    }
                    else
                    {
                        parsed.MissingValueFlags.Add(key);
                    }
                }

                continue;
            }

            if (token.StartsWith('-') && token.Length > 1)
            {
                parsed.UnknownShortFlags.Add(token);
                continue;
            }

            parsed.Positional.Add(token);
        }

        return parsed;
    }

    private static bool LooksLikeOption(string token) =>
        token == "--" ||
        (token.StartsWith("--", StringComparison.Ordinal) && token.Length > 2) ||
        token is "-h" or "-v";

    private static void RecordFlag(ParsedArgs parsed, string key, string value)
    {
        parsed.Flags[key] = value;
        if (!parsed.FlagValues.TryGetValue(key, out var list))
        {
            list = [];
            parsed.FlagValues[key] = list;
        }

        list.Add(value);
    }

    /// <summary>Validates unknown flags, missing values, and invalid boolean flag values.</summary>
    public static bool ValidateFlags(
        string commandName,
        ParsedArgs parsed,
        IReadOnlySet<string> allowedFlags,
        Action<string> writeError)
    {
        if (parsed.UnknownShortFlags.Count > 0)
        {
            writeError($"Error: unknown option {parsed.UnknownShortFlags[0]} for {commandName}.");
            return false;
        }

        foreach (var kv in parsed.InvalidBooleanFlagValues)
        {
            writeError($"Error: --{kv.Key} does not accept a value (\"{kv.Value}\").");
            return false;
        }

        foreach (var missing in parsed.MissingValueFlags)
        {
            if (!allowedFlags.Contains(missing))
            {
                writeError($"Error: unknown option --{missing} for {commandName}.");
                return false;
            }

            writeError($"Error: --{missing} requires a value.");
            return false;
        }

        foreach (var key in parsed.Flags.Keys)
        {
            if (!allowedFlags.Contains(key))
            {
                writeError($"Error: unknown option --{key} for {commandName}.");
                return false;
            }
        }

        return true;
    }

    /// <summary>Parses a strict ASCII integer within [<paramref name="min"/>, <paramref name="max"/>].</summary>
    public static bool TryParseIntInRange(string raw, int min, int max, out int value)
    {
        value = 0;
        if (string.IsNullOrEmpty(raw))
        {
            return false;
        }

        foreach (var ch in raw)
        {
            if (ch is < '0' or > '9')
            {
                return false;
            }
        }

        return int.TryParse(raw, NumberStyles.None, CultureInfo.InvariantCulture, out value)
            && value >= min
            && value <= max;
    }

    /// <summary>Validates a strict ISO calendar date (<c>YYYY-MM-DD</c>).</summary>
    public static bool TryParseIsoDate(string raw, out string isoDate)
    {
        isoDate = string.Empty;
        if (raw.Length != 10 || raw[4] != '-' || raw[7] != '-')
        {
            return false;
        }

        if (!DateOnly.TryParseExact(raw, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
        {
            return false;
        }

        isoDate = raw;
        return true;
    }
}

/// <summary>
/// Shared formatting and secret-collection helpers across subcommands.
/// </summary>
public static class CliHelpers
{
    /// <summary>Default environment variable name holding the DOS API key.</summary>
    public const string DefaultApiKeyEnv = "DOS_API_KEY";

    /// <summary>Creates a <see cref="SecretRedactor"/> covering flag and environment API keys.</summary>
    public static SecretRedactor CreateRedactor(ParsedArgs parsed, CliIo io)
    {
        var secrets = new List<string?> { io.GetEnv(DefaultApiKeyEnv) };
        if (parsed.FlagValues.TryGetValue("api-key", out var flagKeys))
        {
            secrets.AddRange(flagKeys);
        }

        var envName = parsed.GetFlag("api-key-env")?.Trim();
        if (!string.IsNullOrEmpty(envName))
        {
            secrets.Add(io.GetEnv(envName));
        }

        return new SecretRedactor(secrets);
    }

    /// <summary>Formats a REST/MCP/network exception into a concise CLI error line.</summary>
    public static string FormatCommandError(string command, Exception ex)
    {
        if (ex is LawApiException apiEx)
        {
            var meta = new List<string> { $"HTTP {apiEx.StatusCode}" };
            if (!string.IsNullOrWhiteSpace(apiEx.Code))
            {
                meta.Add(apiEx.Code);
            }

            if (!string.IsNullOrWhiteSpace(apiEx.ErrorType))
            {
                meta.Add(apiEx.ErrorType);
            }

            var suffix = new List<string>();
            if (!string.IsNullOrWhiteSpace(apiEx.RequestId))
            {
                suffix.Add($"request_id={apiEx.RequestId}");
            }

            if (apiEx.RetryAfter.HasValue)
            {
                suffix.Add($"retry_after={(int)Math.Ceiling(apiEx.RetryAfter.Value.TotalSeconds)}s");
            }

            var suffixText = suffix.Count > 0 ? $" [{string.Join(", ", suffix)}]" : string.Empty;
            return $"Error: {command} failed ({string.Join(", ", meta)}): {apiEx.Message}{suffixText}";
        }

        return $"Error: {command} failed: {ex.Message}";
    }

    /// <summary>Resolves API key from <c>--api-key</c> or environment variable (<c>--api-key-env</c> / <c>DOS_API_KEY</c>).</summary>
    public static bool TryResolveApiKey(
        ParsedArgs parsed,
        CliIo io,
        out string apiKey,
        out string apiKeyEnv,
        out string error)
    {
        apiKey = string.Empty;
        error = string.Empty;

        var rawEnvName = parsed.GetFlag("api-key-env");
        if (rawEnvName is not null && string.IsNullOrWhiteSpace(rawEnvName))
        {
            apiKeyEnv = DefaultApiKeyEnv;
            error = "Error: --api-key-env requires a non-empty environment variable name.";
            return false;
        }

        apiKeyEnv = string.IsNullOrWhiteSpace(rawEnvName) ? DefaultApiKeyEnv : rawEnvName.Trim();

        var rawFlagKey = parsed.GetFlag("api-key");
        if (rawFlagKey is not null)
        {
            if (string.IsNullOrWhiteSpace(rawFlagKey))
            {
                error = "Error: --api-key requires a non-empty API key.";
                return false;
            }

            apiKey = rawFlagKey.Trim();
            return true;
        }

        var envVal = io.GetEnv(apiKeyEnv);
        if (string.IsNullOrWhiteSpace(envVal))
        {
            error = $"Error: API key is required. Set {apiKeyEnv} or pass --api-key <key>.";
            return false;
        }

        apiKey = envVal.Trim();
        return true;
    }

    /// <summary>Truncates whitespace-normalized text to a single terminal line.</summary>
    public static string TruncateSingleLine(string? text, int maxLen = 220)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return string.Empty;
        }

        var normalized = string.Join(' ', text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return normalized.Length <= maxLen ? normalized : string.Concat(normalized.AsSpan(0, maxLen - 3), "...");
    }
}
