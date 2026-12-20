using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Dos.Law.Cli;

/// <summary>
/// Implements the <c>dos-law-check mcp-test</c> subcommand for Streamable HTTP MCP <c>2025-03-26</c> verification.
/// </summary>
public static class McpTestCommand
{
    private const int DefaultTimeoutMs = 15_000;
    private const string MockApiKey = "dos_sk_mock_loopback_mcptest";

    private static readonly HashSet<string> AllowedFlags = new(StringComparer.Ordinal)
    {
        "mock",
        "all",
        "endpoint",
        "api-key",
        "api-key-env",
        "tool",
        "args",
        "timeout-ms",
        "json",
    };

    private static readonly HashSet<string> BooleanFlags = new(StringComparer.Ordinal)
    {
        "mock",
        "all",
        "json",
    };

    /// <summary>
    /// 6 safe read-only smoke tools executed by <c>mcp-test --mock</c> / <c>--all</c>.
    /// Mutating <c>subscribe_changes</c> is intentionally excluded.
    /// </summary>
    public static IReadOnlyList<(string Name, Dictionary<string, object?> Args)> SafeReadOnlySmokeTools { get; } =
        Array.AsReadOnly(
        [
            (
                "search_laws",
                new Dictionary<string, object?>
                {
                    ["query"] = "hóa đơn điện tử",
                    ["limit"] = 1,
                }
            ),
            (
                "verify_citation",
                new Dictionary<string, object?>
                {
                    ["claim_text"] = "Hóa đơn điện tử phải được lập khi bán hàng hóa, cung cấp dịch vụ.",
                    ["cited_doc_number"] = "123/2020/ND-CP",
                    ["cited_article"] = "10",
                    ["as_of_date"] = "2026-01-01",
                }
            ),
            (
                "check_effectiveness",
                new Dictionary<string, object?>
                {
                    ["doc_uri_or_node_uri"] = "vn/nd/2020/123-nd-cp",
                    ["as_of_date"] = "2026-01-01",
                }
            ),
            (
                "assess_regulatory_impact",
                new Dictionary<string, object?>
                {
                    ["node_uri"] = "vn/nd/2020/123-nd-cp/art-10",
                    ["date_a"] = "2024-01-01",
                    ["date_b"] = "2025-07-01",
                    ["entity_profile"] = new Dictionary<string, object?> { ["entity_type"] = "sme" },
                    ["domains"] = new[] { "tax", "e-invoices" },
                }
            ),
            (
                "search_precedents",
                new Dictionary<string, object?>
                {
                    ["domain"] = "dan-su",
                    ["status"] = "active",
                    ["limit"] = 5,
                }
            ),
            (
                "search_templates",
                new Dictionary<string, object?>
                {
                    ["q"] = "hợp đồng",
                    ["status"] = "valid",
                    ["limit"] = 5,
                }
            ),
        ]);

    /// <summary>Help text for <c>dos-law-check mcp-test</c>.</summary>
    public static string HelpText => """
        dos-law-check mcp-test — Streamable HTTP MCP 2025-03-26 end-to-end tool verifier

        Usage:
          dos-law-check mcp-test [--mock] [--all] [--endpoint URL] [--api-key KEY] [--api-key-env VAR] [--tool NAME] [--args JSON] [--timeout-ms N] [--json]

        Options:
          --mock                Start an ephemeral offline loopback MCP 2025-03-26 server (zero network/key required)
          --all                 Run all 6 safe read-only smoke tools (NEVER calls subscribe_changes)
          --endpoint <url>      MCP Streamable HTTP endpoint (default: https://api.dos.ai/mcp/law)
          --api-key <key>       Explicit API key (redacted; prefer DOS_API_KEY / --api-key-env)
          --api-key-env <var>   Env var holding API key (default: DOS_API_KEY)
          --tool <name>         Run a single read-only MCP tool by name instead of the 6-tool smoke suite
          --args <json>         JSON object arguments for --tool
          --timeout-ms <ms>     Per-request timeout in milliseconds (default: 15000)
          --json                Output deterministic structured JSON report
          --help, -h            Show this help message
        """;

    private sealed class McpStepResult
    {
        [JsonPropertyName("name")]
        public string Name { get; init; } = string.Empty;

        [JsonPropertyName("ok")]
        public bool Ok { get; init; }

        [JsonPropertyName("duration_ms")]
        public long DurationMs { get; init; }

        [JsonPropertyName("detail")]
        public string Detail { get; init; } = string.Empty;

        [JsonPropertyName("error")]
        public string? Error { get; init; }
    }

    private sealed class McpTestReport
    {
        [JsonPropertyName("ok")]
        public bool Ok { get; init; }

        [JsonPropertyName("mode")]
        public string Mode { get; init; } = "live";

        [JsonPropertyName("endpoint")]
        public string Endpoint { get; init; } = LawConstants.DefaultMcpUrl;

        [JsonPropertyName("protocol_version")]
        public string? ProtocolVersion { get; init; }

        [JsonPropertyName("tool_count")]
        public int ToolCount { get; init; }

        [JsonPropertyName("expected_tool_count")]
        public int ExpectedToolCount { get; init; } = MockLoopbackServer.CanonicalMcpTools.Count;

        [JsonPropertyName("missing_tools")]
        public string[] MissingTools { get; init; } = Array.Empty<string>();

        [JsonPropertyName("steps")]
        public List<McpStepResult> Steps { get; init; } = [];

        [JsonPropertyName("total_duration_ms")]
        public long TotalDurationMs { get; init; }
    }

    /// <summary>Runs <c>dos-law-check mcp-test</c>.</summary>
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

        if (!CliArgParser.ValidateFlags("mcp-test", parsed, AllowedFlags, WriteErr))
        {
            return 2;
        }

        if (parsed.Positional.Count > 0)
        {
            WriteErr($"Error: unexpected argument \"{parsed.Positional[0]}\" for mcp-test.");
            return 2;
        }

        var isMock = parsed.HasBoolFlag("mock");
        var isAll = parsed.HasBoolFlag("all");
        var isJson = parsed.HasBoolFlag("json");
        var singleTool = parsed.GetFlag("tool")?.Trim();
        var rawToolArgs = parsed.GetFlag("args");

        if (isAll && singleTool is not null)
        {
            WriteErr("Error: --all and --tool are mutually exclusive.");
            return 2;
        }

        if (singleTool is not null && string.IsNullOrWhiteSpace(singleTool))
        {
            WriteErr("Error: --tool requires a non-empty tool name.");
            return 2;
        }

        if (singleTool is not null && string.Equals(singleTool, "subscribe_changes", StringComparison.Ordinal))
        {
            WriteErr("Error: mcp-test refuses to call mutating tool 'subscribe_changes'.");
            return 2;
        }

        if (rawToolArgs is not null && singleTool is null)
        {
            WriteErr("Error: --args can only be used with --tool.");
            return 2;
        }

        object? customToolArgs = null;
        if (rawToolArgs is not null)
        {
            try
            {
                using var doc = JsonDocument.Parse(rawToolArgs);
                if (doc.RootElement.ValueKind != JsonValueKind.Object)
                {
                    WriteErr("Error: --args must be a JSON object.");
                    return 2;
                }

                customToolArgs = doc.RootElement.Clone();
            }
            catch (JsonException ex)
            {
                WriteErr($"Error: invalid --args JSON: {ex.Message}");
                return 2;
            }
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

        var rawEndpoint = parsed.GetFlag("endpoint");
        if (isMock && rawEndpoint is not null)
        {
            WriteErr("Error: --mock and --endpoint are mutually exclusive.");
            return 2;
        }

        var endpoint = LawConstants.DefaultMcpUrl;
        if (!isMock)
        {
            var candidate = rawEndpoint ?? LawConstants.DefaultMcpUrl;
            if (!UrlValidator.TryValidateEndpointUrl(candidate, "--endpoint", out endpoint, out var urlErr))
            {
                WriteErr($"Error: {urlErr}");
                return 2;
            }
        }

        string apiKey;
        if (isMock)
        {
            apiKey = MockApiKey;
        }
        else if (!CliHelpers.TryResolveApiKey(parsed, io, out apiKey, out _, out var keyErr))
        {
            WriteErr(keyErr);
            return 1;
        }

        var totalSw = Stopwatch.StartNew();
        var steps = new List<McpStepResult>();
        string? protocolVersion = null;
        var toolCount = 0;
        var missingTools = Array.Empty<string>();

        MockLoopbackServer? mockServer = null;
        try
        {
            if (isMock)
            {
                mockServer = MockLoopbackServer.Start();
                endpoint = mockServer.McpEndpoint;
            }

            using var mcp = new DosLawMcpClient(new DosLawMcpClientOptions
            {
                ApiKey = apiKey,
                Endpoint = endpoint,
                Timeout = TimeSpan.FromMilliseconds(timeoutMs),
                MaxRetries = 0,
                HttpMessageHandler = io.CreateHttpMessageHandler?.Invoke(),
            });

            // Step 1: initialize
            var initSw = Stopwatch.StartNew();
            try
            {
                var init = await mcp.InitializeAsync(ct).ConfigureAwait(false);
                initSw.Stop();
                protocolVersion = init.ProtocolVersion;
                var versionOk = string.Equals(protocolVersion, LawConstants.McpProtocolVersion, StringComparison.Ordinal);
                steps.Add(new McpStepResult
                {
                    Name = "initialize",
                    Ok = versionOk,
                    DurationMs = initSw.ElapsedMilliseconds,
                    Detail = $"protocolVersion={protocolVersion}, server={init.ServerInfo?.Name ?? "unknown"}",
                    Error = versionOk ? null : $"Expected protocolVersion {LawConstants.McpProtocolVersion}, got {protocolVersion}.",
                });
            }
            catch (Exception ex)
            {
                initSw.Stop();
                steps.Add(new McpStepResult
                {
                    Name = "initialize",
                    Ok = false,
                    DurationMs = initSw.ElapsedMilliseconds,
                    Detail = "MCP initialize handshake failed.",
                    Error = redactor.Redact(ex.Message),
                });
            }

            // Step 2: tools/list
            if (steps.All(static s => s.Ok))
            {
                var listSw = Stopwatch.StartNew();
                try
                {
                    var listResult = await mcp.ListToolsAsync(ct).ConfigureAwait(false);
                    listSw.Stop();
                    toolCount = listResult.Tools.Count;
                    var discovered = listResult.Tools.Select(static t => t.Name).ToHashSet(StringComparer.Ordinal);
                    missingTools = MockLoopbackServer.CanonicalMcpTools
                        .Where(t => !discovered.Contains(t))
                        .ToArray();

                    var listOk = missingTools.Length == 0 && toolCount >= MockLoopbackServer.CanonicalMcpTools.Count;
                    steps.Add(new McpStepResult
                    {
                        Name = "tools/list",
                        Ok = listOk,
                        DurationMs = listSw.ElapsedMilliseconds,
                        Detail = $"discovered {toolCount} tool(s); expected {MockLoopbackServer.CanonicalMcpTools.Count} canonical tools",
                        Error = listOk ? null : $"Missing canonical tool(s): {string.Join(", ", missingTools)}",
                    });
                }
                catch (Exception ex)
                {
                    listSw.Stop();
                    steps.Add(new McpStepResult
                    {
                        Name = "tools/list",
                        Ok = false,
                        DurationMs = listSw.ElapsedMilliseconds,
                        Detail = "MCP tools/list failed.",
                        Error = redactor.Redact(ex.Message),
                    });
                }
            }

            // Step 3+: tools/call (6 safe read-only smoke tools under --all or --mock default, or single --tool)
            if (steps.All(static s => s.Ok))
            {
                IReadOnlyList<(string Name, object Args)> calls;
                if (singleTool is not null)
                {
                    var matchedSmoke = SafeReadOnlySmokeTools.FirstOrDefault(t => string.Equals(t.Name, singleTool, StringComparison.Ordinal));
                    var toolArgsObj = customToolArgs ?? (object)(matchedSmoke.Args ?? new Dictionary<string, object?>());
                    calls = [(singleTool, toolArgsObj)];
                }
                else
                {
                    // Run all 6 safe read-only smoke tools (both --all and default --mock/live smoke suite).
                    calls = SafeReadOnlySmokeTools.Select(static t => (t.Name, (object)t.Args)).ToArray();
                }

                foreach (var (toolName, toolArgs) in calls)
                {
                    var callSw = Stopwatch.StartNew();
                    try
                    {
                        var callResult = await mcp.CallToolAsync(toolName, toolArgs, ct).ConfigureAwait(false);
                        callSw.Stop();
                        var hasStructured = callResult.StructuredContent.HasValue &&
                                            callResult.StructuredContent.Value.ValueKind != JsonValueKind.Null &&
                                            callResult.StructuredContent.Value.ValueKind != JsonValueKind.Undefined;
                        var hasContent = callResult.Content.Count > 0;
                        var callOk = !callResult.IsError && (hasStructured || hasContent);
                        steps.Add(new McpStepResult
                        {
                            Name = $"tools/call:{toolName}",
                            Ok = callOk,
                            DurationMs = callSw.ElapsedMilliseconds,
                            Detail = callOk
                                ? $"content={callResult.Content.Count}, structured={hasStructured}"
                                : "MCP tool returned error or empty payload.",
                            Error = callOk ? null : "Tool returned isError=true or empty content.",
                        });
                    }
                    catch (Exception ex)
                    {
                        callSw.Stop();
                        steps.Add(new McpStepResult
                        {
                            Name = $"tools/call:{toolName}",
                            Ok = false,
                            DurationMs = callSw.ElapsedMilliseconds,
                            Detail = $"MCP tools/call '{toolName}' failed.",
                            Error = redactor.Redact(ex.Message),
                        });
                    }
                }
            }
        }
        finally
        {
            if (mockServer is not null)
            {
                await mockServer.DisposeAsync().ConfigureAwait(false);
            }
        }

        totalSw.Stop();
        var overallOk = steps.Count > 0 && steps.All(static s => s.Ok) && missingTools.Length == 0;
        var report = new McpTestReport
        {
            Ok = overallOk,
            Mode = isMock ? "mock" : "live",
            Endpoint = endpoint,
            ProtocolVersion = protocolVersion,
            ToolCount = toolCount,
            ExpectedToolCount = MockLoopbackServer.CanonicalMcpTools.Count,
            MissingTools = missingTools,
            Steps = steps,
            TotalDurationMs = totalSw.ElapsedMilliseconds,
        };

        if (isJson)
        {
            WriteOut(JsonSerializer.Serialize(report, CliJson.Indented));
        }
        else
        {
            WriteOut($"dos-law-check mcp-test ({report.Mode}) -> {report.Endpoint}");
            WriteOut($"  Protocol: {report.ProtocolVersion ?? "n/a"} | Tools: {report.ToolCount}/{report.ExpectedToolCount}");
            WriteOut(string.Empty);
            foreach (var step in steps)
            {
                var badge = step.Ok ? "PASS" : "FAIL";
                WriteOut($"  [{badge}] {step.Name} ({step.DurationMs} ms) — {step.Detail}");
                if (!string.IsNullOrEmpty(step.Error))
                {
                    WriteOut($"         Error: {step.Error}");
                }
            }

            WriteOut(string.Empty);
            WriteOut($"Result: {(overallOk ? "PASS" : "FAIL")} ({steps.Count(static s => s.Ok)}/{steps.Count} steps passed in {report.TotalDurationMs} ms)");
        }

        return overallOk ? 0 : 1;
    }
}
