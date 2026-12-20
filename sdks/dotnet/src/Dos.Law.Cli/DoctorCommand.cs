using System.Net.Http.Headers;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Dos.Law.Cli;

/// <summary>
/// Implements the <c>dos-law-check doctor</c> diagnostic subcommand.
/// </summary>
public static class DoctorCommand
{
    private const int DefaultTimeoutMs = 15_000;
    private const string MockApiKey = "dos_sk_mock_loopback_doctor";

    private static readonly HashSet<string> AllowedFlags = new(StringComparer.Ordinal)
    {
        "base-url",
        "mcp-url",
        "api-key",
        "api-key-env",
        "mock",
        "offline",
        "timeout-ms",
        "json",
    };

    private static readonly HashSet<string> BooleanFlags = new(StringComparer.Ordinal)
    {
        "mock",
        "offline",
        "json",
    };

    /// <summary>Help text for <c>dos-law-check doctor</c>.</summary>
    public static string HelpText => """
        dos-law-check doctor — Diagnose .NET SDK runtime, URL safety, API key, REST /health, and MCP 2025-03-26 connectivity

        Usage:
          dos-law-check doctor [--base-url URL] [--mcp-url URL] [--api-key KEY] [--api-key-env VAR] [--mock|--offline] [--timeout-ms N] [--json]

        Options:
          --base-url <url>      REST v1 gateway base URL (default: https://api.dos.ai/v1/law)
          --mcp-url <url>       MCP Streamable HTTP URL (default: https://api.dos.ai/mcp/law)
          --api-key <key>       Explicit API key (redacted; prefer DOS_API_KEY / --api-key-env)
          --api-key-env <var>   Env var holding API key (default: DOS_API_KEY)
          --mock                Start an ephemeral offline loopback server for REST /health & MCP checks
          --offline             Run local runtime, URL, and API key checks only (skip network probes)
          --timeout-ms <ms>     Per-request timeout in milliseconds (default: 15000)
          --json                Emit structured machine-readable JSON report
          --help, -h            Show this help message
        """;

    private sealed class DoctorCheck
    {
        [JsonPropertyName("name")]
        public string Name { get; init; } = string.Empty;

        [JsonPropertyName("status")]
        public string Status { get; init; } = "pass";

        [JsonPropertyName("message")]
        public string Message { get; init; } = string.Empty;

        [JsonPropertyName("details")]
        public Dictionary<string, object?>? Details { get; init; }
    }

    private sealed class DoctorSummary
    {
        [JsonPropertyName("pass")]
        public int Pass { get; init; }

        [JsonPropertyName("skip")]
        public int Skip { get; init; }

        [JsonPropertyName("warn")]
        public int Warn { get; init; }

        [JsonPropertyName("fail")]
        public int Fail { get; init; }
    }

    private sealed class DoctorReport
    {
        [JsonPropertyName("ok")]
        public bool Ok { get; init; }

        [JsonPropertyName("mode")]
        public string Mode { get; init; } = "live";

        [JsonPropertyName("sdk_version")]
        public string SdkVersion { get; init; } = LawConstants.SdkVersion;

        [JsonPropertyName("dotnet_version")]
        public string DotnetVersion { get; init; } = Environment.Version.ToString();

        [JsonPropertyName("base_url")]
        public string BaseUrl { get; init; } = LawConstants.DefaultBaseUrl;

        [JsonPropertyName("mcp_url")]
        public string McpUrl { get; init; } = LawConstants.DefaultMcpUrl;

        [JsonPropertyName("checks")]
        public List<DoctorCheck> Checks { get; init; } = [];

        [JsonPropertyName("summary")]
        public DoctorSummary Summary { get; init; } = new();
    }

    /// <summary>Runs <c>dos-law-check doctor</c>.</summary>
    public static async Task<int> RunAsync(string[] args, CliIo io, CancellationToken ct = default)
    {
        var parsed = CliArgParser.Parse(args, BooleanFlags);
        if (parsed.HelpRequested)
        {
            io.Out.WriteLine(HelpText);
            return 0;
        }

        var redactor = CliHelpers.CreateRedactor(parsed, io);
        void WriteOut(string line) => redactor.WriteLine(io.Out, line);
        void WriteErr(string line) => redactor.WriteLine(io.Error, line);

        if (!CliArgParser.ValidateFlags("doctor", parsed, AllowedFlags, WriteErr))
        {
            return 2;
        }

        if (parsed.Positional.Count > 0)
        {
            WriteErr($"Error: unexpected argument \"{parsed.Positional[0]}\" for doctor.");
            return 2;
        }

        var isMock = parsed.HasBoolFlag("mock");
        var isOffline = parsed.HasBoolFlag("offline");
        var isJson = parsed.HasBoolFlag("json");

        if (isMock && isOffline)
        {
            WriteErr("Error: --mock and --offline are mutually exclusive.");
            return 2;
        }

        var timeoutMs = DefaultTimeoutMs;
        if (parsed.GetFlag("timeout-ms") is { } rawTimeout)
        {
            if (!CliArgParser.TryParseIntInRange(rawTimeout, 500, 120_000, out timeoutMs))
            {
                WriteErr("Error: --timeout-ms must be an integer between 500 and 120000.");
                return 2;
            }
        }

        var rawEnvName = parsed.GetFlag("api-key-env");
        if (rawEnvName is not null && string.IsNullOrWhiteSpace(rawEnvName))
        {
            WriteErr("Error: --api-key-env requires a non-empty environment variable name.");
            return 2;
        }

        var apiKeyEnv = string.IsNullOrWhiteSpace(rawEnvName) ? CliHelpers.DefaultApiKeyEnv : rawEnvName.Trim();
        var explicitApiKey = parsed.GetFlag("api-key");
        var rawApiKey = explicitApiKey ?? io.GetEnv(apiKeyEnv);

        var rawBaseUrl = parsed.GetFlag("base-url") ?? LawConstants.DefaultBaseUrl;
        var rawMcpUrl = parsed.GetFlag("mcp-url") ?? LawConstants.DefaultMcpUrl;

        var checks = new List<DoctorCheck>();

        // 1. SDK version check
        checks.Add(new DoctorCheck
        {
            Name = "sdk_version",
            Status = "pass",
            Message = $"Dos.Law SDK version {LawConstants.SdkVersion}.",
            Details = new Dictionary<string, object?> { ["sdk_version"] = LawConstants.SdkVersion },
        });

        // 2. .NET runtime check
        var runtimeMajor = Environment.Version.Major;
        var runtimeOk = runtimeMajor >= 8;
        checks.Add(new DoctorCheck
        {
            Name = "dotnet_runtime",
            Status = runtimeOk ? "pass" : "fail",
            Message = runtimeOk
                ? $"{RuntimeInformation.FrameworkDescription} satisfies >= .NET 8 requirement."
                : $"{RuntimeInformation.FrameworkDescription} does not satisfy >= .NET 8 requirement.",
            Details = new Dictionary<string, object?>
            {
                ["version"] = Environment.Version.ToString(),
                ["framework"] = RuntimeInformation.FrameworkDescription,
                ["major"] = runtimeMajor,
                ["required_major"] = 8,
            },
        });

        // 3. URL safety check (validate user-supplied URLs even in --offline/--mock)
        var baseUrlValid = UrlValidator.TryValidateEndpointUrl(rawBaseUrl, "--base-url", out var normalizedBaseUrl, out var baseUrlErr);
        var mcpUrlValid = UrlValidator.TryValidateEndpointUrl(rawMcpUrl, "--mcp-url", out var normalizedMcpUrl, out var mcpUrlErr);

        if (baseUrlValid && mcpUrlValid)
        {
            checks.Add(new DoctorCheck
            {
                Name = "url_safety",
                Status = "pass",
                Message = "REST base URL and MCP endpoint satisfy strict HTTPS / loopback policy.",
                Details = new Dictionary<string, object?>
                {
                    ["base_url"] = normalizedBaseUrl,
                    ["mcp_url"] = normalizedMcpUrl,
                },
            });
        }
        else
        {
            var errMsg = !baseUrlValid ? baseUrlErr : mcpUrlErr;
            checks.Add(new DoctorCheck
            {
                Name = "url_safety",
                Status = "fail",
                Message = errMsg,
                Details = new Dictionary<string, object?>
                {
                    ["base_url_valid"] = baseUrlValid,
                    ["mcp_url_valid"] = mcpUrlValid,
                },
            });
        }

        // 4. API key presence & prefix check (always redacted)
        checks.Add(CheckApiKey(apiKeyEnv, explicitApiKey is not null ? "flag:--api-key" : $"env:{apiKeyEnv}", rawApiKey, isMock));

        MockLoopbackServer? mockServer = null;
        var effectiveBaseUrl = baseUrlValid ? normalizedBaseUrl : "<invalid>";
        var effectiveMcpUrl = mcpUrlValid ? normalizedMcpUrl : "<invalid>";
        var effectiveApiKey = string.IsNullOrWhiteSpace(rawApiKey) ? null : rawApiKey.Trim();

        try
        {
            if (isMock && baseUrlValid && mcpUrlValid)
            {
                mockServer = MockLoopbackServer.Start();
                effectiveBaseUrl = mockServer.BaseUrl;
                effectiveMcpUrl = mockServer.McpEndpoint;
                effectiveApiKey ??= MockApiKey;
            }

            if (isOffline)
            {
                checks.Add(new DoctorCheck
                {
                    Name = "rest_health",
                    Status = "skip",
                    Message = "Skipped REST /health probe in --offline mode.",
                });
                checks.Add(new DoctorCheck
                {
                    Name = "mcp_handshake",
                    Status = "skip",
                    Message = "Skipped MCP initialize/tools/list probe in --offline mode.",
                });
            }
            else if (!baseUrlValid || !mcpUrlValid)
            {
                checks.Add(new DoctorCheck
                {
                    Name = "rest_health",
                    Status = "skip",
                    Message = "Skipped REST /health probe because endpoint URL validation failed.",
                });
                checks.Add(new DoctorCheck
                {
                    Name = "mcp_handshake",
                    Status = "skip",
                    Message = "Skipped MCP handshake because endpoint URL validation failed.",
                });
            }
            else
            {
                checks.Add(await CheckRestHealthAsync(effectiveBaseUrl, effectiveApiKey, timeoutMs, io, redactor, ct).ConfigureAwait(false));
                checks.Add(await CheckMcpHandshakeAsync(effectiveMcpUrl, effectiveApiKey, apiKeyEnv, timeoutMs, io, redactor, ct).ConfigureAwait(false));
            }
        }
        finally
        {
            if (mockServer is not null)
            {
                await mockServer.DisposeAsync().ConfigureAwait(false);
            }
        }

        var pass = checks.Count(static c => c.Status == "pass");
        var skip = checks.Count(static c => c.Status == "skip");
        var warn = checks.Count(static c => c.Status == "warn");
        var fail = checks.Count(static c => c.Status == "fail");
        var ok = fail == 0;

        var report = new DoctorReport
        {
            Ok = ok,
            Mode = isMock ? "mock" : isOffline ? "offline" : "live",
            SdkVersion = LawConstants.SdkVersion,
            DotnetVersion = Environment.Version.ToString(),
            BaseUrl = effectiveBaseUrl,
            McpUrl = effectiveMcpUrl,
            Checks = checks,
            Summary = new DoctorSummary { Pass = pass, Skip = skip, Warn = warn, Fail = fail },
        };

        if (isJson)
        {
            WriteOut(JsonSerializer.Serialize(report, CliJson.Indented));
        }
        else
        {
            WriteOut($"dos-law-check doctor ({report.Mode}) — SDK {report.SdkVersion} / .NET {report.DotnetVersion}");
            WriteOut($"  REST: {report.BaseUrl}");
            WriteOut($"  MCP:  {report.McpUrl}");
            WriteOut(string.Empty);
            foreach (var check in checks)
            {
                WriteOut($"  [{check.Status.ToUpperInvariant()}] {check.Name}: {check.Message}");
            }

            WriteOut(string.Empty);
            WriteOut($"Summary: {pass} pass, {warn} warn, {skip} skip, {fail} fail -> {(ok ? "OK" : "FAILED")}");
        }

        return ok ? 0 : 1;
    }

    private static DoctorCheck CheckApiKey(string apiKeyEnv, string source, string? rawApiKey, bool isMock)
    {
        if (rawApiKey is null)
        {
            return new DoctorCheck
            {
                Name = "api_key",
                Status = isMock ? "pass" : "skip",
                Message = isMock
                    ? "Using ephemeral loopback mock credentials (no live API key required)."
                    : $"Environment variable {apiKeyEnv} is not set; authenticated MCP checks will be skipped.",
                Details = new Dictionary<string, object?>
                {
                    ["source"] = source,
                    ["present"] = false,
                    ["mock"] = isMock,
                },
            };
        }

        var trimmed = rawApiKey.Trim();
        if (trimmed.Length == 0)
        {
            return new DoctorCheck
            {
                Name = "api_key",
                Status = "fail",
                Message = $"API key from {source} is blank.",
                Details = new Dictionary<string, object?> { ["source"] = source, ["present"] = true, ["blank"] = true },
            };
        }

        if (!trimmed.StartsWith("dos_sk_", StringComparison.Ordinal))
        {
            return new DoctorCheck
            {
                Name = "api_key",
                Status = "warn",
                Message = $"API key from {source} is present ([REDACTED]) but does not start with \"dos_sk_\".",
                Details = new Dictionary<string, object?>
                {
                    ["source"] = source,
                    ["present"] = true,
                    ["has_dos_sk_prefix"] = false,
                },
            };
        }

        if (trimmed.Length <= "dos_sk_".Length)
        {
            return new DoctorCheck
            {
                Name = "api_key",
                Status = "fail",
                Message = $"API key from {source} only contains the \"dos_sk_\" prefix without a key suffix.",
                Details = new Dictionary<string, object?>
                {
                    ["source"] = source,
                    ["present"] = true,
                    ["has_dos_sk_prefix"] = true,
                },
            };
        }

        return new DoctorCheck
        {
            Name = "api_key",
            Status = "pass",
            Message = $"API key from {source} is present with expected \"dos_sk_\" prefix (dos_sk_[REDACTED]).",
            Details = new Dictionary<string, object?>
            {
                ["source"] = source,
                ["present"] = true,
                ["has_dos_sk_prefix"] = true,
            },
        };
    }

    private static async Task<DoctorCheck> CheckRestHealthAsync(
        string baseUrl,
        string? apiKey,
        int timeoutMs,
        CliIo io,
        SecretRedactor redactor,
        CancellationToken ct)
    {
        var healthUrl = $"{baseUrl.TrimEnd('/')}/health";
        try
        {
            var customHandler = io.CreateHttpMessageHandler?.Invoke();
            using var http = customHandler is not null
                ? new HttpClient(customHandler, disposeHandler: true)
                : new HttpClient();
            http.Timeout = TimeSpan.FromMilliseconds(timeoutMs);

            using var req = new HttpRequestMessage(HttpMethod.Get, healthUrl);
            req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            req.Headers.TryAddWithoutValidation("User-Agent", $"dos-law-dotnet-cli/{LawConstants.SdkVersion}");
            if (!string.IsNullOrWhiteSpace(apiKey))
            {
                req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
            }

            using var resp = await http.SendAsync(req, ct).ConfigureAwait(false);
            var statusInt = (int)resp.StatusCode;
            var body = await resp.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode)
            {
                return new DoctorCheck
                {
                    Name = "rest_health",
                    Status = "fail",
                    Message = redactor.Redact($"GET {healthUrl} returned HTTP {statusInt}."),
                    Details = new Dictionary<string, object?> { ["url"] = healthUrl, ["status"] = statusInt },
                };
            }

            using var doc = JsonDocument.Parse(string.IsNullOrWhiteSpace(body) ? "{}" : body);
            var healthStatus = doc.RootElement.ValueKind == JsonValueKind.Object &&
                               doc.RootElement.TryGetProperty("status", out var sProp) &&
                               sProp.ValueKind == JsonValueKind.String
                ? sProp.GetString()
                : "ok";

            return new DoctorCheck
            {
                Name = "rest_health",
                Status = "pass",
                Message = $"GET {healthUrl} succeeded (HTTP {statusInt}, status={healthStatus}).",
                Details = new Dictionary<string, object?>
                {
                    ["url"] = healthUrl,
                    ["status"] = statusInt,
                    ["health_status"] = healthStatus,
                },
            };
        }
        catch (Exception ex)
        {
            return new DoctorCheck
            {
                Name = "rest_health",
                Status = "fail",
                Message = redactor.Redact($"GET {healthUrl} failed: {ex.Message}"),
                Details = new Dictionary<string, object?> { ["url"] = healthUrl },
            };
        }
    }

    private static async Task<DoctorCheck> CheckMcpHandshakeAsync(
        string mcpUrl,
        string? apiKey,
        string apiKeyEnv,
        int timeoutMs,
        CliIo io,
        SecretRedactor redactor,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(apiKey))
        {
            return new DoctorCheck
            {
                Name = "mcp_handshake",
                Status = "skip",
                Message = $"Skipped MCP initialize/tools/list because {apiKeyEnv} is not set.",
                Details = new Dictionary<string, object?> { ["endpoint"] = mcpUrl },
            };
        }

        try
        {
            var options = new DosLawMcpClientOptions
            {
                ApiKey = apiKey,
                Endpoint = mcpUrl,
                Timeout = TimeSpan.FromMilliseconds(timeoutMs),
                MaxRetries = 0,
                HttpMessageHandler = io.CreateHttpMessageHandler?.Invoke(),
            };

            using var mcp = new DosLawMcpClient(options);
            var init = await mcp.InitializeAsync(ct).ConfigureAwait(false);
            var toolsResult = await mcp.ListToolsAsync(ct).ConfigureAwait(false);
            var discovered = toolsResult.Tools.Select(static t => t.Name).ToHashSet(StringComparer.Ordinal);
            var missing = MockLoopbackServer.CanonicalMcpTools.Where(t => !discovered.Contains(t)).ToArray();

            var ok = missing.Length == 0;
            return new DoctorCheck
            {
                Name = "mcp_handshake",
                Status = ok ? "pass" : "fail",
                Message = ok
                    ? $"MCP {init.ProtocolVersion} handshake succeeded ({toolsResult.Tools.Count} tools; all {MockLoopbackServer.CanonicalMcpTools.Count} canonical tools present)."
                    : $"MCP {init.ProtocolVersion} missing {missing.Length} canonical tool(s): {string.Join(", ", missing)}.",
                Details = new Dictionary<string, object?>
                {
                    ["endpoint"] = mcpUrl,
                    ["protocol_version"] = init.ProtocolVersion,
                    ["tool_count"] = toolsResult.Tools.Count,
                    ["expected_tool_count"] = MockLoopbackServer.CanonicalMcpTools.Count,
                    ["missing_tools"] = missing,
                },
            };
        }
        catch (Exception ex)
        {
            return new DoctorCheck
            {
                Name = "mcp_handshake",
                Status = "fail",
                Message = redactor.Redact($"MCP handshake against {mcpUrl} failed: {ex.Message}"),
                Details = new Dictionary<string, object?> { ["endpoint"] = mcpUrl },
            };
        }
    }
}
