using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;

namespace Dos.Law.Cli;

/// <summary>
/// Ephemeral loopback HTTP/1.1 mock server built purely on <see cref="TcpListener"/> (zero external dependencies)
/// for offline <c>doctor --mock</c> and <c>mcp-test --mock</c> execution across Linux, macOS, and Windows.
/// </summary>
public sealed class MockLoopbackServer : IAsyncDisposable
{
    /// <summary>All 20 canonical DOS Legal MCP tool names in schema order.</summary>
    public static IReadOnlyList<string> CanonicalMcpTools { get; } = Array.AsReadOnly(
    [
        "search_laws",
        "get_article",
        "get_law_as_of",
        "check_effectiveness",
        "compare_versions",
        "get_related_laws",
        "get_recent_changes",
        "get_wiki_topic",
        "verify_citation",
        "check_obligations",
        "subscribe_changes",
        "check_business_risk",
        "check_invoice_vendor_risk",
        "search_hs_codes",
        "get_hs_tariff",
        "search_procedures",
        "get_procedure",
        "assess_regulatory_impact",
        "search_precedents",
        "get_precedent",
        "search_templates",
        "get_template",
    ]);

    private const string MockSessionId = "dos-law-mock-session-001";

    private readonly TcpListener _listener;
    private readonly CancellationTokenSource _cts = new();
    private readonly Task _acceptLoop;
    private readonly ConcurrentQueue<string> _calledTools = new();
    private bool _disposed;

    /// <summary>Loopback base URL for REST endpoints (e.g., <c>http://127.0.0.1:12345/v1/law</c>).</summary>
    public string BaseUrl { get; }

    /// <summary>Loopback URL for Streamable HTTP MCP <c>2025-03-26</c> (e.g., <c>http://127.0.0.1:12345/mcp/law</c>).</summary>
    public string McpEndpoint { get; }

    /// <summary>Ordered snapshot of MCP tool names invoked via <c>tools/call</c>.</summary>
    public IReadOnlyList<string> CalledTools => _calledTools.ToArray();

    private MockLoopbackServer(TcpListener listener, int port)
    {
        _listener = listener;
        BaseUrl = $"http://127.0.0.1:{port}/v1/law";
        McpEndpoint = $"http://127.0.0.1:{port}/mcp/law";
        _acceptLoop = Task.Run(() => AcceptLoopAsync(_cts.Token));
    }

    /// <summary>Starts a new ephemeral loopback mock server on an available OS-assigned port.</summary>
    public static MockLoopbackServer Start()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        return new MockLoopbackServer(listener, port);
    }

    private async Task AcceptLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            TcpClient? client = null;
            try
            {
                client = await _listener.AcceptTcpClientAsync(ct).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (ObjectDisposedException)
            {
                break;
            }
            catch (SocketException)
            {
                break;
            }

            _ = Task.Run(() => HandleClientAsync(client, ct), CancellationToken.None);
        }
    }

    private async Task HandleClientAsync(TcpClient client, CancellationToken ct)
    {
        using (client)
        {
            try
            {
                client.ReceiveTimeout = 5000;
                client.SendTimeout = 5000;
                using var stream = client.GetStream();

                var request = await ReadHttpRequestAsync(stream, ct).ConfigureAwait(false);
                if (request is null)
                {
                    return;
                }

                var (statusCode, statusText, extraHeaders, responseBody) = RouteRequest(request);
                await WriteHttpResponseAsync(stream, statusCode, statusText, extraHeaders, responseBody, ct)
                    .ConfigureAwait(false);
            }
            catch
            {
                // Ignore transient client disconnect errors in ephemeral mock server.
            }
        }
    }

    private (int StatusCode, string StatusText, Dictionary<string, string> Headers, byte[] Body) RouteRequest(
        HttpRequestData req)
    {
        var path = req.Path;
        var qIdx = path.IndexOf('?');
        if (qIdx >= 0)
        {
            path = path[..qIdx];
        }

        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            ["Content-Type"] = "application/json; charset=utf-8",
            ["X-Request-Id"] = "req_mock_loopback_001",
        };

        if (string.Equals(req.Method, "GET", StringComparison.OrdinalIgnoreCase) &&
            (path is "/health" or "/v1/law/health"))
        {
            var payload = JsonSerializer.SerializeToUtf8Bytes(new
            {
                status = "ok",
                service = "dos-law-mock",
                version = LawConstants.SdkVersion,
                mode = "mock",
            }, CliJson.Compact);
            return (200, "OK", headers, payload);
        }

        if (string.Equals(req.Method, "GET", StringComparison.OrdinalIgnoreCase) &&
            (path is "/openapi.json" or "/v1/law/openapi.json"))
        {
            var payload = JsonSerializer.SerializeToUtf8Bytes(new
            {
                openapi = "3.1.0",
                info = new { title = "DOS Legal Core API (Mock)", version = LawConstants.SdkVersion },
                paths = new Dictionary<string, object>
                {
                    ["/health"] = new { },
                    ["/catalog"] = new { },
                    ["/templates"] = new { },
                },
            }, CliJson.Compact);
            return (200, "OK", headers, payload);
        }

        if (string.Equals(req.Method, "POST", StringComparison.OrdinalIgnoreCase) &&
            (path is "/mcp" or "/mcp/law"))
        {
            return HandleMcpRequest(req.Body, headers);
        }

        var notFound = JsonSerializer.SerializeToUtf8Bytes(new
        {
            error = new
            {
                code = "NOT_FOUND",
                type = "not_found",
                message = $"Mock route not found: {req.Method} {path}",
            },
        }, CliJson.Compact);
        return (404, "Not Found", headers, notFound);
    }

    private (int StatusCode, string StatusText, Dictionary<string, string> Headers, byte[] Body) HandleMcpRequest(
        byte[] body,
        Dictionary<string, string> headers)
    {
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(body);
        }
        catch
        {
            var parseErr = JsonSerializer.SerializeToUtf8Bytes(new
            {
                jsonrpc = "2.0",
                id = (object?)null,
                error = new { code = -32700, message = "Parse error" },
            }, CliJson.Compact);
            return (400, "Bad Request", headers, parseErr);
        }

        using (doc)
        {
            var root = doc.RootElement;
            var method = root.TryGetProperty("method", out var mProp) && mProp.ValueKind == JsonValueKind.String
                ? mProp.GetString() ?? string.Empty
                : string.Empty;
            var hasId = root.TryGetProperty("id", out var idProp) && idProp.ValueKind != JsonValueKind.Null && idProp.ValueKind != JsonValueKind.Undefined;

            if (method == "notifications/initialized" || !hasId)
            {
                headers["Mcp-Session-Id"] = MockSessionId;
                return (202, "Accepted", headers, Array.Empty<byte>());
            }

            object idValue = idProp.ValueKind switch
            {
                JsonValueKind.Number when idProp.TryGetInt64(out var n) => n,
                JsonValueKind.String => idProp.GetString() ?? "1",
                _ => 1,
            };

            headers["Mcp-Session-Id"] = MockSessionId;

            if (method == "initialize")
            {
                var result = new
                {
                    jsonrpc = "2.0",
                    id = idValue,
                    result = new
                    {
                        protocolVersion = LawConstants.McpProtocolVersion,
                        capabilities = new { tools = new { listChanged = false } },
                        serverInfo = new { name = "dos-law-mock-mcp", version = LawConstants.SdkVersion },
                    },
                };
                return (200, "OK", headers, JsonSerializer.SerializeToUtf8Bytes(result, CliJson.Compact));
            }

            if (method == "tools/list")
            {
                var tools = CanonicalMcpTools.Select(static name => new
                {
                    name,
                    description = $"Mock canonical DOS Legal MCP tool '{name}'.",
                    inputSchema = new { type = "object", properties = new Dictionary<string, object>() },
                }).ToArray();

                var result = new
                {
                    jsonrpc = "2.0",
                    id = idValue,
                    result = new { tools },
                };
                return (200, "OK", headers, JsonSerializer.SerializeToUtf8Bytes(result, CliJson.Compact));
            }

            if (method == "tools/call")
            {
                var toolName = string.Empty;
                JsonElement argsElement = default;
                if (root.TryGetProperty("params", out var paramsProp) && paramsProp.ValueKind == JsonValueKind.Object)
                {
                    if (paramsProp.TryGetProperty("name", out var nameProp) && nameProp.ValueKind == JsonValueKind.String)
                    {
                        toolName = nameProp.GetString() ?? string.Empty;
                    }

                    paramsProp.TryGetProperty("arguments", out argsElement);
                }

                if (!CanonicalMcpTools.Contains(toolName, StringComparer.Ordinal))
                {
                    var unknownErr = JsonSerializer.SerializeToUtf8Bytes(new
                    {
                        jsonrpc = "2.0",
                        id = idValue,
                        error = new { code = -32602, message = $"Unknown tool: {toolName}" },
                    }, CliJson.Compact);
                    return (200, "OK", headers, unknownErr);
                }

                _calledTools.Enqueue(toolName);
                var structured = BuildMockToolFixture(toolName, argsElement);
                var textSummary = JsonSerializer.Serialize(structured, CliJson.Compact);
                var result = new
                {
                    jsonrpc = "2.0",
                    id = idValue,
                    result = new
                    {
                        content = new[] { new { type = "text", text = textSummary } },
                        structuredContent = structured,
                        isError = false,
                    },
                };
                return (200, "OK", headers, JsonSerializer.SerializeToUtf8Bytes(result, CliJson.Compact));
            }

            var methodNotFound = JsonSerializer.SerializeToUtf8Bytes(new
            {
                jsonrpc = "2.0",
                id = idValue,
                error = new { code = -32601, message = $"Method not found: {method}" },
            }, CliJson.Compact);
            return (200, "OK", headers, methodNotFound);
        }
    }

    private static object BuildMockToolFixture(string toolName, JsonElement args)
    {
        static string GetStringArg(JsonElement el, string key, string fallback)
        {
            if (el.ValueKind == JsonValueKind.Object &&
                el.TryGetProperty(key, out var prop) &&
                prop.ValueKind == JsonValueKind.String)
            {
                var v = prop.GetString();
                if (!string.IsNullOrEmpty(v))
                {
                    return v;
                }
            }

            return fallback;
        }

        return toolName switch
        {
            "search_laws" => new
            {
                query_as_of_date = "2026-01-01",
                answer_mode = "grounded",
                confidence = "high",
                evidence = new[]
                {
                    new
                    {
                        node_uri = "vn/nd/2020/123-nd-cp/art-10",
                        version_id = "ver_mock_123_2020_art10",
                        doc_number = "123/2020/ND-CP",
                        quality_tier = "gold",
                        effectiveness_at_date = "effective",
                        valid_range = new[] { "2022-07-01", (string?)null },
                        excerpt = "Nội dung của hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP.",
                        official_url = "https://luat.app/vn/nd/2020/123-nd-cp/art-10",
                    },
                },
                echo_query = GetStringArg(args, "query", "hóa đơn điện tử"),
            },
            "verify_citation" => new
            {
                verdict = "supported",
                confidence = "high",
                cited_doc_number = GetStringArg(args, "cited_doc_number", "123/2020/ND-CP"),
                matched_node_uri = "vn/nd/2020/123-nd-cp/art-10",
                as_of_date = GetStringArg(args, "as_of_date", "2026-01-01"),
                rationale = "Mock fixture: citation matches effective decree text.",
            },
            "check_effectiveness" => new
            {
                uri = GetStringArg(args, "doc_uri_or_node_uri", "vn/nd/2020/123-nd-cp"),
                as_of_date = GetStringArg(args, "as_of_date", "2026-01-01"),
                effectiveness_status = "effective",
                valid_range = new[] { "2022-07-01", (string?)null },
                modifying_edges = Array.Empty<object>(),
            },
            "assess_regulatory_impact" => new
            {
                target_uri = GetStringArg(args, "node_uri", "vn/nd/2020/123-nd-cp/art-10"),
                date_a = GetStringArg(args, "date_a", "2024-01-01"),
                date_b = GetStringArg(args, "date_b", "2025-07-01"),
                impact_level = "medium",
                human_review_required = true,
                summary = "Mock fixture: regulatory impact assessment completed.",
            },
            "search_precedents" => new
            {
                items = new[]
                {
                    new
                    {
                        id = "01960000-0000-7000-8000-000000000001",
                        slug = "an-le-so-01-2016-al",
                        precedent_number = "Án lệ số 01/2016/AL",
                        title = "Về vụ án Giết người",
                        status = GetStringArg(args, "status", "active"),
                        domain_slug = GetStringArg(args, "domain", "dan-su"),
                        source_url = "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND000001",
                    },
                },
                total = 1,
                page = 1,
                limit = 5,
            },
            "search_templates" => new
            {
                items = new[]
                {
                    new
                    {
                        id = "proc:1.000123-mau-01",
                        title = "Đơn đề nghị cấp giấy chứng nhận đăng ký doanh nghiệp",
                        form_code = "Mẫu số 01",
                        source_type = "procedure_attachment",
                        domain = "Doanh nghiệp",
                        effectiveness_status = "valid",
                        download_url = "https://dichvucong.gov.vn/p/home/dvc-tai-mau-01.docx",
                        file_type = "docx",
                    },
                },
                pagination = new { page = 1, limit = 5, total_items = 1, total_pages = 1 },
                as_of_date = "2026-01-01",
            },
            _ => new
            {
                ok = true,
                tool = toolName,
                mock = true,
            },
        };
    }

    private sealed record HttpRequestData(string Method, string Path, Dictionary<string, string> Headers, byte[] Body);

    private static async Task<HttpRequestData?> ReadHttpRequestAsync(NetworkStream stream, CancellationToken ct)
    {
        var buffer = new byte[4096];
        using var headerMs = new MemoryStream();
        var headerEndIndex = -1;

        while (headerEndIndex < 0)
        {
            var read = await stream.ReadAsync(buffer.AsMemory(0, buffer.Length), ct).ConfigureAwait(false);
            if (read == 0)
            {
                return null;
            }

            headerMs.Write(buffer, 0, read);
            if (headerMs.Length > 65536)
            {
                return null;
            }

            var current = headerMs.GetBuffer();
            var len = (int)headerMs.Length;
            for (var i = 0; i <= len - 4; i++)
            {
                if (current[i] == '\r' && current[i + 1] == '\n' && current[i + 2] == '\r' && current[i + 3] == '\n')
                {
                    headerEndIndex = i;
                    break;
                }
            }
        }

        var allBytes = headerMs.ToArray();
        var headerText = Encoding.ASCII.GetString(allBytes, 0, headerEndIndex);
        var lines = headerText.Split("\r\n");
        if (lines.Length == 0)
        {
            return null;
        }

        var reqParts = lines[0].Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (reqParts.Length < 2)
        {
            return null;
        }

        var method = reqParts[0];
        var path = reqParts[1];
        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (var i = 1; i < lines.Length; i++)
        {
            var colon = lines[i].IndexOf(':');
            if (colon > 0)
            {
                var k = lines[i][..colon].Trim();
                var v = lines[i][(colon + 1)..].Trim();
                headers[k] = v;
            }
        }

        var bodyStart = headerEndIndex + 4;
        var initialBodyLen = allBytes.Length - bodyStart;
        var contentLength = 0;
        if (headers.TryGetValue("Content-Length", out var clRaw) &&
            int.TryParse(clRaw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsedCl) &&
            parsedCl > 0)
        {
            contentLength = parsedCl;
        }

        using var bodyMs = new MemoryStream();
        if (initialBodyLen > 0)
        {
            var take = contentLength > 0 ? Math.Min(initialBodyLen, contentLength) : initialBodyLen;
            bodyMs.Write(allBytes, bodyStart, take);
        }

        while (bodyMs.Length < contentLength)
        {
            var remaining = contentLength - (int)bodyMs.Length;
            var read = await stream.ReadAsync(buffer.AsMemory(0, Math.Min(buffer.Length, remaining)), ct)
                .ConfigureAwait(false);
            if (read == 0)
            {
                break;
            }

            bodyMs.Write(buffer, 0, read);
        }

        return new HttpRequestData(method, path, headers, bodyMs.ToArray());
    }

    private static async Task WriteHttpResponseAsync(
        NetworkStream stream,
        int statusCode,
        string statusText,
        Dictionary<string, string> headers,
        byte[] body,
        CancellationToken ct)
    {
        var sb = new StringBuilder();
        sb.Append("HTTP/1.1 ").Append(statusCode).Append(' ').Append(statusText).Append("\r\n");
        foreach (var kv in headers)
        {
            sb.Append(kv.Key).Append(": ").Append(kv.Value).Append("\r\n");
        }

        sb.Append("Content-Length: ").Append(body.Length.ToString(CultureInfo.InvariantCulture)).Append("\r\n");
        sb.Append("Connection: close\r\n\r\n");

        var headerBytes = Encoding.ASCII.GetBytes(sb.ToString());
        await stream.WriteAsync(headerBytes, ct).ConfigureAwait(false);
        if (body.Length > 0)
        {
            await stream.WriteAsync(body, ct).ConfigureAwait(false);
        }

        await stream.FlushAsync(ct).ConfigureAwait(false);
    }

    /// <inheritdoc />
    public async ValueTask DisposeAsync()
    {
        if (_disposed)
        {
            return;
        }

        _disposed = true;
        await _cts.CancelAsync().ConfigureAwait(false);
        try
        {
            _listener.Stop();
        }
        catch
        {
            // Ignore shutdown errors.
        }

        try
        {
            await _acceptLoop.WaitAsync(TimeSpan.FromSeconds(2)).ConfigureAwait(false);
        }
        catch
        {
            // Ignore cancellation/timeout during teardown.
        }

        _cts.Dispose();
    }
}
