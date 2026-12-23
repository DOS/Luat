using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using Dos.Law;
using Dos.Law.Cli;

var runner = new TestRunner();

runner.RunAsync("TestVersionHelpAndUnknownCommandAsync", TestVersionHelpAndUnknownCommandAsync).GetAwaiter().GetResult();
runner.RunAsync("TestSecretRedactionAndStrictUrlValidationAsync", TestSecretRedactionAndStrictUrlValidationAsync).GetAwaiter().GetResult();
runner.RunAsync("TestDoctorOfflineAndMockAsync", TestDoctorOfflineAndMockAsync).GetAwaiter().GetResult();
runner.RunAsync("TestMcpTestMockAndAll6SafeToolsAsync", TestMcpTestMockAndAll6SafeToolsAsync).GetAwaiter().GetResult();
runner.RunAsync("TestTemplatesOfflineValidatorsAsync", TestTemplatesOfflineValidatorsAsync).GetAwaiter().GetResult();
runner.RunAsync("TestTemplatesRestAndDocxLoopbackAsync", TestTemplatesRestAndDocxLoopbackAsync).GetAwaiter().GetResult();
runner.RunAsync("TestCatalogPreHttpValidationAndDegradedWarningAsync", TestCatalogPreHttpValidationAndDegradedWarningAsync).GetAwaiter().GetResult();
runner.RunAsync("TestHsNormalizeAndMockModesAsync", TestHsNormalizeAndMockModesAsync).GetAwaiter().GetResult();
runner.RunAsync("TestHsPreHttpValidationLoopbackAndRedactionAsync", TestHsPreHttpValidationLoopbackAndRedactionAsync).GetAwaiter().GetResult();
runner.RunAsync("TestProceduresValidateMockAndLoopbackAsync", TestProceduresValidateMockAndLoopbackAsync).GetAwaiter().GetResult();

return runner.Summarize();

static async Task<(int ExitCode, string Stdout, string Stderr)> RunCliAsync(
    string[] args,
    Dictionary<string, string?>? env = null)
{
    var stdout = new StringWriter();
    var stderr = new StringWriter();
    var envMap = env ?? new Dictionary<string, string?>(StringComparer.Ordinal);
    var io = new CliIo(stdout, stderr, key => envMap.TryGetValue(key, out var val) ? val : null);
    var code = await CliApp.RunAsync(args, io).ConfigureAwait(false);
    return (code, stdout.ToString(), stderr.ToString());
}

static async Task TestVersionHelpAndUnknownCommandAsync()
{
    var (vCode, vOut, vErr) = await RunCliAsync(["--version"]);
    Assert.Equal(0, vCode, "--version exit code");
    Assert.True(vOut.Contains(LawConstants.SdkVersion, StringComparison.Ordinal), "--version contains SdkVersion");
    Assert.Equal(string.Empty, vErr, "--version stderr empty");

    var (hCode, hOut, _) = await RunCliAsync(["--help"]);
    Assert.Equal(0, hCode, "--help exit code");
    Assert.True(hOut.Contains("doctor", StringComparison.Ordinal), "--help lists doctor");
    Assert.True(hOut.Contains("mcp-test", StringComparison.Ordinal), "--help lists mcp-test");
    Assert.True(hOut.Contains("templates", StringComparison.Ordinal), "--help lists templates");
    Assert.True(hOut.Contains("catalog", StringComparison.Ordinal), "--help lists catalog");

    foreach (var sub in new[] { "doctor", "mcp-test", "templates", "catalog", "hs", "procedures" })
    {
        var (subCode, subOut, _) = await RunCliAsync([sub, "--help"]);
        Assert.Equal(0, subCode, $"{sub} --help exit code");
        Assert.True(subOut.Contains(sub, StringComparison.Ordinal), $"{sub} --help output");
    }

    var (unkCode, _, unkErr) = await RunCliAsync(["nonexistent-cmd"]);
    Assert.Equal(2, unkCode, "unknown command exit code");
    Assert.True(unkErr.Contains("unknown command", StringComparison.OrdinalIgnoreCase), "unknown command message");
}

static async Task TestSecretRedactionAndStrictUrlValidationAsync()
{
    // URL validation: allow https:// and loopback http://127.0.0.1 / localhost / [::1]
    Assert.True(UrlValidator.TryValidateEndpointUrl("https://api.dos.ai/v1/law", "--base-url", out _, out _), "https allowed");
    Assert.True(UrlValidator.TryValidateEndpointUrl("http://127.0.0.1:8080/v1/law", "--base-url", out _, out _), "127.0.0.1 allowed");
    Assert.True(UrlValidator.TryValidateEndpointUrl("http://localhost:8080/mcp/law", "--mcp-url", out _, out _), "localhost allowed");
    Assert.True(UrlValidator.TryValidateEndpointUrl("http://[::1]:8080/mcp/law", "--mcp-url", out _, out _), "[::1] allowed");

    // URL validation: reject non-loopback http://, credentials, query/fragment, ftp://
    Assert.False(UrlValidator.TryValidateEndpointUrl("http://api.dos.ai/v1/law", "--base-url", out _, out _), "non-loopback http rejected");
    Assert.False(UrlValidator.TryValidateEndpointUrl("https://user:pass@api.dos.ai/v1/law", "--base-url", out _, out _), "userinfo rejected");
    Assert.False(UrlValidator.TryValidateEndpointUrl("https://api.dos.ai/v1/law?x=1", "--base-url", out _, out _), "query rejected");
    Assert.False(UrlValidator.TryValidateEndpointUrl("ftp://api.dos.ai/v1/law", "--base-url", out _, out _), "ftp rejected");

    // Secret redaction: raw dos_sk_... key must NEVER leak to stdout or stderr
    const string rawSecret = "dos_sk_super_secret_test_token_999888";
    var (docCode, docOut, docErr) = await RunCliAsync(
        ["doctor", "--offline", "--api-key", rawSecret, "--json"]);
    Assert.Equal(0, docCode, "doctor --offline with api-key exit code");
    Assert.False(docOut.Contains(rawSecret, StringComparison.Ordinal), "raw secret never in stdout");
    Assert.False(docErr.Contains(rawSecret, StringComparison.Ordinal), "raw secret never in stderr");
    Assert.True(docOut.Contains("dos_sk_[REDACTED]", StringComparison.Ordinal), "redacted marker present");

    // Secret redaction on error path as well
    var redactor = new SecretRedactor([rawSecret]);
    var redacted = redactor.Redact($"Authorization: Bearer {rawSecret} failed for {rawSecret}");
    Assert.False(redacted.Contains(rawSecret, StringComparison.Ordinal), "SecretRedactor strips raw key");
    Assert.True(redacted.Contains("Bearer [REDACTED]", StringComparison.Ordinal), "SecretRedactor strips Bearer");
}

static async Task TestDoctorOfflineAndMockAsync()
{
    // Offline mode
    var (offCode, offOut, _) = await RunCliAsync(["doctor", "--offline", "--json"]);
    Assert.Equal(0, offCode, "doctor --offline --json exit code");
    using (var doc = JsonDocument.Parse(offOut))
    {
        Assert.True(doc.RootElement.GetProperty("ok").GetBoolean(), "doctor offline ok");
        Assert.Equal("offline", doc.RootElement.GetProperty("mode").GetString(), "doctor offline mode");
        Assert.Equal(LawConstants.SdkVersion, doc.RootElement.GetProperty("sdk_version").GetString(), "doctor sdk_version");
    }

    // Mock mode (--json)
    var (mockCode, mockOut, mockErr) = await RunCliAsync(["doctor", "--mock", "--json"]);
    Assert.Equal(0, mockCode, $"doctor --mock --json exit code (stderr: {mockErr})");
    using (var doc = JsonDocument.Parse(mockOut))
    {
        var root = doc.RootElement;
        Assert.True(root.GetProperty("ok").GetBoolean(), "doctor mock ok");
        Assert.Equal("mock", root.GetProperty("mode").GetString(), "doctor mock mode");
        var checks = root.GetProperty("checks").EnumerateArray().ToArray();
        Assert.True(checks.Any(c => c.GetProperty("name").GetString() == "rest_health" && c.GetProperty("status").GetString() == "pass"), "doctor mock rest_health pass");
        Assert.True(checks.Any(c => c.GetProperty("name").GetString() == "mcp_handshake" && c.GetProperty("status").GetString() == "pass"), "doctor mock mcp_handshake pass");
    }

    // Non-loopback http:// URL fails url_safety check
    var (badUrlCode, badUrlOut, _) = await RunCliAsync(["doctor", "--offline", "--base-url", "http://api.dos.ai/v1/law", "--json"]);
    Assert.Equal(1, badUrlCode, "doctor non-loopback http fails");
    using (var doc = JsonDocument.Parse(badUrlOut))
    {
        Assert.False(doc.RootElement.GetProperty("ok").GetBoolean(), "doctor bad url ok=false");
    }
}

static async Task TestMcpTestMockAndAll6SafeToolsAsync()
{
    var (code, stdout, stderr) = await RunCliAsync(["mcp-test", "--mock", "--all", "--json"]);
    Assert.Equal(0, code, $"mcp-test --mock --all --json exit code (stderr: {stderr})");

    using var doc = JsonDocument.Parse(stdout);
    var root = doc.RootElement;
    Assert.True(root.GetProperty("ok").GetBoolean(), "mcp-test ok=true");
    Assert.Equal("mock", root.GetProperty("mode").GetString(), "mcp-test mode=mock");
    Assert.Equal("2025-03-26", root.GetProperty("protocol_version").GetString(), "mcp-test protocol_version");
    Assert.Equal(22, root.GetProperty("tool_count").GetInt32(), "mcp-test tool_count=22");
    Assert.Equal(22, root.GetProperty("expected_tool_count").GetInt32(), "mcp-test expected_tool_count=22");
    Assert.Equal(0, root.GetProperty("missing_tools").GetArrayLength(), "mcp-test missing_tools empty");

    var stepNames = root.GetProperty("steps")
        .EnumerateArray()
        .Select(static s => (Name: s.GetProperty("name").GetString()!, Ok: s.GetProperty("ok").GetBoolean()))
        .ToArray();

    Assert.Equal(8, stepNames.Length, "initialize + tools/list + 6 safe tools = 8 steps");
    Assert.True(stepNames.All(static s => s.Ok), "all 8 mcp-test steps ok");
    Assert.Equal("initialize", stepNames[0].Name, "step 0 initialize");
    Assert.Equal("tools/list", stepNames[1].Name, "step 1 tools/list");

    string[] expectedTools =
    [
        "tools/call:search_laws",
        "tools/call:verify_citation",
        "tools/call:check_effectiveness",
        "tools/call:assess_regulatory_impact",
        "tools/call:search_precedents",
        "tools/call:search_templates",
    ];
    for (var i = 0; i < expectedTools.Length; i++)
    {
        Assert.Equal(expectedTools[i], stepNames[i + 2].Name, $"step {i + 2} is {expectedTools[i]}");
    }

    Assert.False(stepNames.Any(static s => s.Name.Contains("subscribe_changes", StringComparison.Ordinal)), "never calls subscribe_changes");

    // Explicitly requesting subscribe_changes is also rejected
    var (subCode, _, subErr) = await RunCliAsync(["mcp-test", "--mock", "--tool", "subscribe_changes"]);
    Assert.Equal(2, subCode, "mcp-test rejects --tool subscribe_changes");
    Assert.True(subErr.Contains("subscribe_changes", StringComparison.Ordinal), "error mentions subscribe_changes");
}

static async Task TestTemplatesOfflineValidatorsAsync()
{
    // Valid IDs (zero network, no API key)
    foreach (var validId in new[] { "proc:1.000123-mau-01", "app:vn-nd-2020-123-app-1", "curated:hop-dong-dich-vu" })
    {
        var (code, outJson, _) = await RunCliAsync(["templates", "--validate-id", validId, "--json"]);
        Assert.Equal(0, code, $"validate-id valid: {validId}");
        using var doc = JsonDocument.Parse(outJson);
        Assert.True(doc.RootElement.GetProperty("valid").GetBoolean(), $"valid=true for {validId}");
    }

    // Invalid IDs
    foreach (var invalidId in new[] { "bad:123", "curated:UPPER_CASE", "proc:../etc/passwd", "x" })
    {
        var (code, outJson, _) = await RunCliAsync(["templates", "--validate-id", invalidId, "--json"]);
        Assert.Equal(1, code, $"validate-id invalid: {invalidId}");
        using var doc = JsonDocument.Parse(outJson);
        Assert.False(doc.RootElement.GetProperty("valid").GetBoolean(), $"valid=false for {invalidId}");
    }

    // Valid official gov URLs (zero network, no API key)
    foreach (var safeUrl in new[]
    {
        "https://dichvucong.gov.vn/p/home/dvc-tai-mau-01.docx",
        "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
        "https://quochoi.vn/Documents/mau.pdf",
    })
    {
        var (code, outJson, _) = await RunCliAsync(["templates", "--check-url", safeUrl, "--json"]);
        Assert.Equal(0, code, $"check-url safe: {safeUrl}");
        using var doc = JsonDocument.Parse(outJson);
        Assert.True(doc.RootElement.GetProperty("valid").GetBoolean(), $"valid=true for {safeUrl}");
        Assert.True(doc.RootElement.GetProperty("official").GetBoolean(), $"official=true for {safeUrl}");
    }

    // Rejected URLs (javascript:, http://, userinfo, non-gov host, non-443 port)
    foreach (var badUrl in new[]
    {
        "javascript:alert(1)",
        "http://dichvucong.gov.vn/mau.docx",
        "https://user:pass@vbpl.vn/mau.docx",
        "https://evil.example.com/mau.docx",
        "https://vbpl.vn:8443/mau.docx",
    })
    {
        var (code, outJson, _) = await RunCliAsync(["templates", "--check-url", badUrl, "--json"]);
        Assert.Equal(1, code, $"check-url rejected: {badUrl}");
        using var doc = JsonDocument.Parse(outJson);
        Assert.False(doc.RootElement.GetProperty("valid").GetBoolean(), $"valid=false for {badUrl}");
    }
}

static async Task TestTemplatesRestAndDocxLoopbackAsync()
{
    byte[] pkZipPayload = [0x50, 0x4B, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00, 0x44, 0x4F, 0x53];
    await using var server = CustomLoopbackServer.Start((method, path) =>
    {
        if (method == "GET" && path.StartsWith("/v1/law/templates/curated%3Ahop-dong-dich-vu/docx", StringComparison.Ordinal))
        {
            return (200, "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                new Dictionary<string, string>
                {
                    ["Content-Disposition"] = "attachment; filename=\"../../evil/hop-dong-dich-vu.docx\"",
                    ["X-Request-Id"] = "req_docx_001",
                },
                pkZipPayload);
        }

        if (method == "GET" && path.StartsWith("/v1/law/templates/curated%3Abad-binary/docx", StringComparison.Ordinal))
        {
            return (200, "application/octet-stream",
                new Dictionary<string, string>(),
                Encoding.UTF8.GetBytes("NOT_A_DOCX_FILE"));
        }

        if (method == "GET" && path.StartsWith("/v1/law/templates/proc%3A1.000123-mau-01", StringComparison.Ordinal))
        {
            var detail = JsonSerializer.SerializeToUtf8Bytes(new
            {
                id = "proc:1.000123-mau-01",
                title = "Đơn đề nghị cấp giấy chứng nhận đăng ký doanh nghiệp",
                source_type = "procedure_attachment",
                effectiveness_status = "valid",
                as_of_date = "2026-01-01",
                legal_bases = Array.Empty<object>(),
            });
            return (200, "application/json; charset=utf-8", new Dictionary<string, string>(), detail);
        }

        if (method == "GET" && path.StartsWith("/v1/law/templates", StringComparison.Ordinal))
        {
            var list = JsonSerializer.SerializeToUtf8Bytes(new
            {
                items = new[]
                {
                    new
                    {
                        id = "proc:1.000123-mau-01",
                        title = "Đơn đề nghị đăng ký doanh nghiệp",
                        source_type = "procedure_attachment",
                        effectiveness_status = "valid",
                        domain = "Doanh nghiệp",
                    },
                },
                pagination = new { page = 1, limit = 10, total_items = 1, total_pages = 1 },
                as_of_date = "2026-01-01",
                filters = new { source_type = "all", status = "all" },
                available_domains = new[] { "Doanh nghiệp" },
            });
            return (200, "application/json; charset=utf-8", new Dictionary<string, string>(), list);
        }

        return (404, "application/json", new Dictionary<string, string>(), Encoding.UTF8.GetBytes("{}"));
    });

    var env = new Dictionary<string, string?> { ["DOS_API_KEY"] = "dos_sk_test_templates_12345" };

    // List templates
    var (listCode, listOut, listErr) = await RunCliAsync(
        ["templates", "--query", "doanh nghiệp", "--base-url", server.BaseUrl, "--json"], env);
    Assert.Equal(0, listCode, $"templates list exit code (stderr: {listErr})");
    using (var doc = JsonDocument.Parse(listOut))
    {
        Assert.Equal(1, doc.RootElement.GetProperty("items").GetArrayLength(), "templates list 1 item");
    }

    // Detail template
    var (detCode, detOut, detErr) = await RunCliAsync(
        ["templates", "--id", "proc:1.000123-mau-01", "--base-url", server.BaseUrl, "--json"], env);
    Assert.Equal(0, detCode, $"templates detail exit code (stderr: {detErr})");
    using (var doc = JsonDocument.Parse(detOut))
    {
        Assert.Equal("proc:1.000123-mau-01", doc.RootElement.GetProperty("id").GetString(), "templates detail id");
    }

    // Binary .docx export with safe filename sanitization & --force overwrite guard
    var tempDir = Path.Combine(Path.GetTempPath(), $"dos-law-cli-test-{Guid.NewGuid():N}");
    Directory.CreateDirectory(tempDir);
    try
    {
        var outFile = Path.Combine(tempDir, "contract.docx");
        var (dxCode, dxOut, dxErr) = await RunCliAsync(
            ["templates", "--docx", "curated:hop-dong-dich-vu", "--out", outFile, "--base-url", server.BaseUrl, "--json"], env);
        Assert.Equal(0, dxCode, $"templates --docx exit code (stderr: {dxErr})");
        Assert.True(File.Exists(outFile), "docx file created");
        var written = await File.ReadAllBytesAsync(outFile);
        Assert.True(written.SequenceEqual(pkZipPayload), "docx binary bytes match PKZIP payload");
        using (var doc = JsonDocument.Parse(dxOut))
        {
            Assert.Equal("hop-dong-dich-vu.docx", doc.RootElement.GetProperty("filename").GetString(), "filename traversal stripped");
            Assert.Equal(pkZipPayload.Length, doc.RootElement.GetProperty("bytes").GetInt32(), "bytes count matches");
        }

        // Refuses overwrite without --force
        var (owCode, _, owErr) = await RunCliAsync(
            ["templates", "--docx", "curated:hop-dong-dich-vu", "--out", outFile, "--base-url", server.BaseUrl], env);
        Assert.Equal(1, owCode, "refuses overwrite without --force");
        Assert.True(owErr.Contains("--force", StringComparison.Ordinal), "mentions --force");

        // Succeeds with --force
        var (forceCode, _, forceErr) = await RunCliAsync(
            ["templates", "--docx", "curated:hop-dong-dich-vu", "--out", outFile, "--force", "--base-url", server.BaseUrl], env);
        Assert.Equal(0, forceCode, $"overwrite with --force succeeds (stderr: {forceErr})");

        // Rejects non-PKZIP binary payload
        var badOutFile = Path.Combine(tempDir, "bad.docx");
        var (badBinCode, _, badBinErr) = await RunCliAsync(
            ["templates", "--docx", "curated:bad-binary", "--out", badOutFile, "--base-url", server.BaseUrl], env);
        Assert.Equal(1, badBinCode, "rejects non-PKZIP binary");
        Assert.True(badBinErr.Contains("PK", StringComparison.Ordinal), "mentions PK magic header");
        Assert.False(File.Exists(badOutFile), "bad binary not written to disk");
    }
    finally
    {
        try { Directory.Delete(tempDir, recursive: true); } catch { }
    }
}

static async Task TestCatalogPreHttpValidationAndDegradedWarningAsync()
{
    var requestPaths = new ConcurrentQueue<string>();
    var degradedFlag = false;

    await using var server = CustomLoopbackServer.Start((method, path) =>
    {
        requestPaths.Enqueue($"{method} {path}");
        var payload = JsonSerializer.SerializeToUtf8Bytes(new
        {
            items = new[]
            {
                new
                {
                    doc_uri = "vn/nd/2020/123-nd-cp",
                    doc_number = "123/2020/NĐ-CP",
                    title = "Nghị định về hóa đơn, chứng từ",
                    doc_type = "nd",
                    doc_type_label = "Nghị định",
                    issuer = "Chính phủ",
                    effectiveness_status = "effective",
                    quality_tier = "gold",
                    domains = new[] { "tax" },
                },
            },
            pagination = new { page = 1, limit = 10, total_items = 1, total_pages = 1 },
            facets = new
            {
                total_documents = 1,
                counts_by_domain = Array.Empty<object>(),
                counts_by_doc_type = Array.Empty<object>(),
            },
            as_of_date = "2026-01-01",
            degraded = degradedFlag,
        });
        return (200, "application/json; charset=utf-8", new Dictionary<string, string>(), payload);
    });

    var env = new Dictionary<string, string?> { ["DOS_API_KEY"] = "dos_sk_test_catalog_12345" };

    // 1. Conflicting positional and --q rejected pre-HTTP with exit code 2
    var (conflictCode, _, conflictErr) = await RunCliAsync(
        ["catalog", "thuế", "--q", "hóa đơn", "--base-url", server.BaseUrl], env);
    Assert.Equal(2, conflictCode, "conflicting positional and --q returns exit 2");
    Assert.True(conflictErr.Contains("conflicting", StringComparison.OrdinalIgnoreCase), "conflicting error message");
    Assert.Equal(0, requestPaths.Count, "zero HTTP calls on conflicting catalog query");

    // 2. Conflicting --q and --query rejected pre-HTTP with exit code 2
    var (conflict2Code, _, _) = await RunCliAsync(
        ["catalog", "--q", "thuế", "--query", "doanh nghiệp", "--base-url", server.BaseUrl], env);
    Assert.Equal(2, conflict2Code, "conflicting --q and --query returns exit 2");
    Assert.Equal(0, requestPaths.Count, "zero HTTP calls on conflicting --q/--query");

    // 3. > 160 chars rejected pre-HTTP with exit code 2
    var over160 = new string('a', 161);
    var (longCode, _, longErr) = await RunCliAsync(
        ["catalog", "--q", over160, "--base-url", server.BaseUrl], env);
    Assert.Equal(2, longCode, ">160 chars returns exit 2");
    Assert.True(longErr.Contains("160", StringComparison.Ordinal), ">160 error mentions 160");
    Assert.Equal(0, requestPaths.Count, "zero HTTP calls on >160 char query");

    // 4. Trimmed q forwarded to GET /catalog?q=...
    degradedFlag = false;
    var (okCode, okOut, okErr) = await RunCliAsync(
        ["catalog", "--q", "  hóa đơn  ", "--base-url", server.BaseUrl], env);
    Assert.Equal(0, okCode, $"catalog normal exit code (stderr: {okErr})");
    Assert.Equal(1, requestPaths.Count, "1 HTTP call made");
    Assert.True(requestPaths.TryDequeue(out var capturedPath) && capturedPath.Contains("q=", StringComparison.Ordinal), "q forwarded in query string");
    Assert.False(okOut.Contains(CatalogCommand.DegradedWarningLine, StringComparison.Ordinal), "no degraded warning when degraded=false");

    // 5. Degraded=true prints exact warning line in human output
    degradedFlag = true;
    var (degCode, degOut, _) = await RunCliAsync(
        ["catalog", "--q", "hóa đơn", "--base-url", server.BaseUrl], env);
    Assert.Equal(0, degCode, "catalog degraded human exit code");
    Assert.True(degOut.Contains(CatalogCommand.DegradedWarningLine, StringComparison.Ordinal), "degraded warning printed in human output");

    // 6. Degraded=true under --json stays pure valid JSON (no warning text mixed into stdout)
    var (degJsonCode, degJsonOut, _) = await RunCliAsync(
        ["catalog", "--q", "hóa đơn", "--base-url", server.BaseUrl, "--json"], env);
    Assert.Equal(0, degJsonCode, "catalog degraded --json exit code");
    Assert.False(degJsonOut.Contains(CatalogCommand.DegradedWarningLine, StringComparison.Ordinal), "no warning text in --json stdout");
    using var degDoc = JsonDocument.Parse(degJsonOut);
    Assert.True(degDoc.RootElement.GetProperty("degraded").GetBoolean(), "json contains degraded=true");
}

static async Task TestHsNormalizeAndMockModesAsync()
{
    var (helpCode, helpOut, _) = await RunCliAsync(["hs", "--help"]);
    Assert.Equal(0, helpCode, "hs --help exit code");
    Assert.True(helpOut.Contains("--normalize", StringComparison.Ordinal), "hs --help lists --normalize");
    Assert.True(helpOut.Contains("EVFTA", StringComparison.Ordinal), "hs --help lists EVFTA");

    var (normCode, normOut, normErr) = await RunCliAsync(["hs", "--normalize", "8471.30.20"]);
    Assert.Equal(0, normCode, "hs --normalize valid text");
    Assert.Equal("84713020", normOut.Trim(), "hs --normalize output");
    Assert.Equal(string.Empty, normErr, "hs --normalize stderr empty");

    var (normJsonCode, normJsonOut, _) = await RunCliAsync(["hs", "--normalize", " 0901 21 10 ", "--json"]);
    Assert.Equal(0, normJsonCode, "hs --normalize valid json");
    using (var doc = JsonDocument.Parse(normJsonOut))
    {
        Assert.True(doc.RootElement.GetProperty("valid").GetBoolean(), "valid=true");
        Assert.Equal("09012110", doc.RootElement.GetProperty("code").GetString(), "code");
        Assert.Equal("0901.21.10", doc.RootElement.GetProperty("code_formatted").GetString(), "code_formatted");
        Assert.Equal("09", doc.RootElement.GetProperty("chapter").GetString(), "chapter");
    }

    var (badCode, badOut, _) = await RunCliAsync(["hs", "--normalize", "8471..20", "--json"]);
    Assert.Equal(1, badCode, "hs --normalize invalid json exit 1");
    using (var doc = JsonDocument.Parse(badOut))
    {
        Assert.False(doc.RootElement.GetProperty("valid").GetBoolean(), "valid=false");
        Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty("code").ValueKind, "code=null");
    }

    var (sCode, sOut, _) = await RunCliAsync(["hs", "search", "laptop", "--mock", "--json"]);
    Assert.Equal(0, sCode, "hs search --mock");
    using (var doc = JsonDocument.Parse(sOut))
    {
        Assert.Equal(1, doc.RootElement.GetProperty("total").GetInt32(), "mock search total");
    }

    var (dCode, dOut, _) = await RunCliAsync(["hs", "detail", "0901.21.10", "--regime", "EVFTA", "--mock", "--json"]);
    Assert.Equal(0, dCode, "hs detail --mock");
    using (var doc = JsonDocument.Parse(dOut))
    {
        Assert.Equal("09012110", doc.RootElement.GetProperty("code").GetString(), "mock detail code");
    }

    var (cCode, cOut, _) = await RunCliAsync([
        "hs", "calc", "0901.21.10", "--cif", "1000", "--currency", "USD",
        "--exchange-rate", "25000", "--regime", "EVFTA", "--mock", "--json"
    ]);
    Assert.Equal(0, cCode, "hs calc --mock");
    using (var doc = JsonDocument.Parse(cOut))
    {
        Assert.Equal("09012110", doc.RootElement.GetProperty("hs_code").GetString(), "mock calc hs_code");
        Assert.Equal(27500000, doc.RootElement.GetProperty("landed_cost_vnd").GetDouble(), "mock calc landed_cost_vnd");
    }

    // 1e15 boundary prints full decimal (no scientific notation)
    var (bigCode, bigOut, bigErr) = await RunCliAsync([
        "hs", "calc", "84713020", "--cif", "1000000000000000", "--mock"
    ]);
    Assert.Equal(0, bigCode, $"hs calc 1e15 failed: {bigErr}");
    Assert.True(bigOut.Contains("1000000000000000 VND", StringComparison.Ordinal), "1e15 formatted without scientific notation");
    Assert.False(bigOut.Contains("E+", StringComparison.OrdinalIgnoreCase), "no scientific notation in 1e15 output");

    // All 21 canonical regimes pass pre-HTTP validation in mock mode
    Assert.Equal(21, LawConstants.HsTariffRegimes.Count, "21 canonical regimes");
    foreach (var regime in LawConstants.HsTariffRegimes)
    {
        var (rCode, _, rErr) = await RunCliAsync([
            "hs", "calc", "84713020", "--cif", "1000000", "--regime", regime, "--mock", "--json"
        ]);
        Assert.Equal(0, rCode, $"regime {regime} failed: {rErr}");
    }
}

static async Task TestHsPreHttpValidationLoopbackAndRedactionAsync()
{
    const string secret = "dos_sk_dotnet_hs_secret_776655";
    var hits = 0;

    await using var server = CustomLoopbackServer.Start((method, path) =>
    {
        Interlocked.Increment(ref hits);
        if (method == "GET" && path.StartsWith("/v1/law/hs-codes?", StringComparison.Ordinal))
        {
            const string body = """
                {
                  "items": [{
                    "code": "84713020",
                    "code_formatted": "8471.30.20",
                    "parent_code": "847130",
                    "level": 8,
                    "chapter": "84",
                    "description_vi": "Máy tính xách tay",
                    "description_en": "Laptops",
                    "mfn_rate_pct": 0,
                    "mfn_rate_text": "0%",
                    "best_fta_regime": "ATIGA",
                    "best_fta_rate_pct": 0,
                    "best_fta_rate_text": "0%",
                    "best_fta_co_form": "Form D",
                    "valid_range": ["2023-07-15", null],
                    "updated_at": "2026-12-20T00:00:00.000Z"
                  }],
                  "total": 1,
                  "page": 1,
                  "limit": 5,
                  "as_of": "2026-12-21"
                }
                """;
            return (200, "application/json", new Dictionary<string, string>(), Encoding.UTF8.GetBytes(body));
        }

        if (method == "GET" && path.StartsWith("/v1/law/hs-codes/84713020", StringComparison.Ordinal))
        {
            const string body = """
                {
                  "code": "84713020",
                  "code_formatted": "8471.30.20",
                  "parent_code": "847130",
                  "level": 8,
                  "chapter": "84",
                  "description_vi": "Máy tính xách tay",
                  "as_of": "2026-12-21",
                  "breadcrumb": [],
                  "children": [],
                  "rates": [{
                    "id": "rate-84713020-atiga",
                    "hs_code": "84713020",
                    "regime": "ATIGA",
                    "rate_pct": 0,
                    "rate_text": "0%",
                    "co_form": "Form D",
                    "valid_range": ["2026-01-01", "2026-12-31"],
                    "updated_at": "2026-12-20T00:00:00.000Z"
                  }]
                }
                """;
            return (200, "application/json", new Dictionary<string, string>(), Encoding.UTF8.GetBytes(body));
        }

        if (method == "POST" && path == "/v1/law/hs-codes/calculate")
        {
            const string body = """
                {
                  "hs_code": "87032351",
                  "code_formatted": "8703.23.51",
                  "description_vi": "Xe ô tô sedan",
                  "regime": "MFN",
                  "as_of": "2026-12-21",
                  "cif_value": 500000000,
                  "currency": "VND",
                  "cif_value_vnd": 500000000,
                  "import_duty_rate_pct": 45,
                  "import_duty_rate_text": "45%",
                  "import_duty_vnd": 225000000,
                  "sct_rate_pct": 0,
                  "sct_vnd": 0,
                  "vat_rate_pct": 10,
                  "vat_rate_text": "10%",
                  "vat_vnd": 72500000,
                  "total_tax_vnd": 297500000,
                  "landed_cost_vnd": 797500000,
                  "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
                  "notes": "Loopback test"
                }
                """;
            return (200, "application/json", new Dictionary<string, string>(), Encoding.UTF8.GetBytes(body));
        }

        if (method == "GET" && path.StartsWith("/v1/law/hs-codes/99999999", StringComparison.Ordinal))
        {
            var errBody = "{\"error\":{\"code\":\"unauthorized\",\"message\":\"Bad Bearer " + secret + " (" + secret + ")\"}}";
            return (401, "application/json", new Dictionary<string, string>(), Encoding.UTF8.GetBytes(errBody));
        }

        return (404, "application/json", new Dictionary<string, string>(), Encoding.UTF8.GetBytes("{}"));
    });

    var env = new Dictionary<string, string?>(StringComparer.Ordinal) { ["DOS_API_KEY"] = secret };

    // Pre-HTTP validation failures must NOT hit server
    string[][] preHttpCases =
    [
        ["hs", "search", "--regime", "INVALID_REGIME", "--endpoint", server.BaseUrl],
        ["hs", "search", "--chapter", "8", "--endpoint", server.BaseUrl],
        ["hs", "detail", "84..30", "--endpoint", server.BaseUrl],
        ["hs", "calc", "84713020", "--cif", "-5", "--endpoint", server.BaseUrl],
        ["hs", "calc", "84713020", "--cif", "100", "--currency", "USD", "--endpoint", server.BaseUrl],
        ["hs", "search", "--endpoint", "http://example.com/v1/law"],
    ];
    foreach (var tc in preHttpCases)
    {
        var (code, _, _) = await RunCliAsync(tc, env);
        Assert.Equal(2, code, $"expected exit 2 for {string.Join(' ', tc)}");
    }

    Assert.Equal(0, Volatile.Read(ref hits), "0 HTTP calls on pre-HTTP validation errors");

    // Loopback search with --endpoint
    var (sCode, sOut, sErr) = await RunCliAsync(
        ["hs", "search", "laptop", "--regime", "EVFTA", "--limit", "5", "--endpoint", server.BaseUrl, "--json"],
        env);
    Assert.Equal(0, sCode, $"loopback hs search failed: {sErr}");
    Assert.True(sOut.Contains("84713020", StringComparison.Ordinal), "loopback search contains 84713020");

    // Loopback detail
    var (dCode, dOut, dErr) = await RunCliAsync(
        ["hs", "detail", "8471.30.20", "--regime", "ATIGA", "--base-url", server.BaseUrl],
        env);
    Assert.Equal(0, dCode, $"loopback hs detail failed: {dErr}");
    Assert.True(dOut.Contains("Form D", StringComparison.Ordinal), "loopback detail contains Form D");

    // Loopback calc
    var (cCode, cOut, cErr) = await RunCliAsync(
        ["hs", "calc", "8703.23.51", "--cif", "500000000", "--regime", "MFN", "--base-url", server.BaseUrl],
        env);
    Assert.Equal(0, cCode, $"loopback hs calc failed: {cErr}");
    Assert.True(cOut.Contains("Landed Cost: 797500000 VND", StringComparison.Ordinal), "loopback calc landed cost");

    // Secret redaction on 401 error
    var (eCode, eOut, eErr) = await RunCliAsync(
        ["hs", "detail", "99999999", "--base-url", server.BaseUrl],
        env);
    Assert.Equal(1, eCode, "401 returns exit 1");
    Assert.False(eOut.Contains(secret, StringComparison.Ordinal), "no secret in stdout");
    Assert.False(eErr.Contains(secret, StringComparison.Ordinal), "no secret in stderr");
    Assert.True(eErr.Contains("[REDACTED]", StringComparison.Ordinal), "[REDACTED] present in stderr");
}

static async Task TestProceduresValidateMockAndLoopbackAsync()
{
    // 1. Offline --validate-code valid & invalid
    var (vOkCode, vOkOut, vOkErr) = await RunCliAsync(["procedures", "--validate-code", "2.002043"]);
    Assert.Equal(0, vOkCode, "validate-code valid exit 0");
    Assert.Equal("2.002043", vOkOut.Trim(), "validate-code text output");
    Assert.Equal(string.Empty, vOkErr, "validate-code valid stderr empty");

    var (vJsonCode, vJsonOut, _) = await RunCliAsync(["procedures", "--validate-code", "2-002043-dang-ky-thanh-lap-cong-ty-co-phan", "--json"]);
    Assert.Equal(0, vJsonCode, "validate-code json exit 0");
    using (var doc = JsonDocument.Parse(vJsonOut))
    {
        Assert.True(doc.RootElement.GetProperty("valid").GetBoolean(), "validate-code json valid=true");
        Assert.Equal("2-002043-dang-ky-thanh-lap-cong-ty-co-phan", doc.RootElement.GetProperty("normalized").GetString(), "normalized slug");
    }

    var (vBadCode, vBadOut, _) = await RunCliAsync(["procedures", "--validate-code", "../etc/passwd", "--json"]);
    Assert.Equal(1, vBadCode, "validate-code invalid exit 1");
    using (var doc = JsonDocument.Parse(vBadOut))
    {
        Assert.False(doc.RootElement.GetProperty("valid").GetBoolean(), "validate-code json valid=false");
        Assert.True(doc.RootElement.GetProperty("normalized").ValueKind == JsonValueKind.Null, "normalized null");
    }

    // 2. Offline --mock search & detail
    var (sCode, sOut, sErr) = await RunCliAsync(["procedures", "search", "công ty", "--level", "province", "--full-process", "--mock", "--json"]);
    Assert.Equal(0, sCode, $"mock search exit 0 (err={sErr})");
    using (var doc = JsonDocument.Parse(sOut))
    {
        var items = doc.RootElement.GetProperty("items");
        Assert.Equal(1, items.GetArrayLength(), "mock search 1 matching item");
        Assert.Equal("2.002043", items[0].GetProperty("procedure_code").GetString(), "mock search procedure_code");
    }

    var (fpFalseCode, fpFalseOut, _) = await RunCliAsync(["procedures", "search", "--full-process=false", "--mock"]);
    Assert.Equal(0, fpFalseCode, "mock search full-process=false exit 0");
    Assert.True(fpFalseOut.Contains("1.007410", StringComparison.Ordinal), "ward non-full-process item present");
    Assert.False(fpFalseOut.Contains("2.002043", StringComparison.Ordinal), "full-process item filtered out");

    var (dCode, dOut, dErr) = await RunCliAsync(["procedures", "detail", "2.002043", "--as-of", "2026-06-01", "--mock", "--json"]);
    Assert.Equal(0, dCode, $"mock detail exit 0 (err={dErr})");
    using (var doc = JsonDocument.Parse(dOut))
    {
        Assert.Equal("2.002043", doc.RootElement.GetProperty("procedure_code").GetString(), "mock detail procedure_code");
        Assert.Equal("2026-06-01", doc.RootElement.GetProperty("as_of_date").GetString(), "mock detail as_of_date");
    }

    // 3. Invalid args rejected
    var (badLvlCode, _, _) = await RunCliAsync(["procedures", "search", "--level", "nope", "--mock"]);
    Assert.Equal(2, badLvlCode, "invalid level exit 2");
    var (badDateCode, _, _) = await RunCliAsync(["procedures", "detail", "2.002043", "--as-of", "2026-02-30", "--mock"]);
    Assert.Equal(2, badDateCode, "invalid date exit 2");
    var (badUrlCode, _, _) = await RunCliAsync(["procedures", "search", "--base-url", "http://api.example.com/v1/law", "--api-key", "dos_sk_test_12345678"]);
    Assert.Equal(2, badUrlCode, "non-loopback http exit 2");

    // 4. Live loopback search, detail, and secret redaction on 401
    const string secret = "dos_sk_dotnet_proc_secret_987654321";
    await using var server = CustomLoopbackServer.Start((method, path) =>
    {
        if (method == "GET" && path.StartsWith("/v1/law/procedures?", StringComparison.Ordinal))
        {
            var body = """{"items":[{"id":"id1","dvcqg_id":"id1","procedure_code":"2.002043","slug":"2-002043-test","name":"Đăng ký doanh nghiệp","formality_type":"STANDARD","state":"UPDATED","decision_number":null,"decision_date":null,"publication_date":null,"promulgating_agency_code":"G12","promulgating_agency_name":"Bộ Tài chính","executing_agencies":null,"is_ministry":false,"is_province":true,"is_ward":false,"is_other_agency":false,"is_full_process":true,"is_non_territorial":false,"is_offline_only":false,"categories":["Doanh nghiệp"],"source_url":"https://dichvucong.gov.vn/p/home/test","source_updated_at":null,"legal_basis_count":1,"linked_legal_basis_count":1,"has_drift_alert":false}],"pagination":{"page":1,"page_size":10,"total_items":1,"total_pages":1},"filters":{"q":"doanh nghiệp","level":"province","agency_code":"G12","category":null,"full_process":true}}""";
            return (200, "application/json", [], Encoding.UTF8.GetBytes(body));
        }

        if (method == "GET" && path.StartsWith("/v1/law/procedures/2.002043", StringComparison.Ordinal))
        {
            var body = """{"id":"id1","dvcqg_id":"id1","procedure_code":"2.002043","slug":"2-002043-test","name":"Đăng ký doanh nghiệp","formality_type":"STANDARD","state":"UPDATED","decision_number":null,"decision_date":null,"publication_date":null,"promulgating_agency_code":"G12","promulgating_agency_name":"Bộ Tài chính","executing_agencies":null,"is_ministry":false,"is_province":true,"is_ward":false,"is_other_agency":false,"is_full_process":true,"is_non_territorial":false,"is_offline_only":false,"categories":["Doanh nghiệp"],"source_url":"https://dichvucong.gov.vn/p/home/test","source_updated_at":null,"legal_basis_count":1,"linked_legal_basis_count":1,"has_drift_alert":true,"executing_agencies_details":[],"categories_details":[],"subject_types":[],"results":[],"execution_methods":[],"execution_steps":[],"execution_cases":[],"requirements_and_conditions":null,"legal_bases":[],"attachments":[],"as_of_date":"2026-07-01","content_sha256":"abc"}""";
            return (200, "application/json", [], Encoding.UTF8.GetBytes(body));
        }

        var errBody = "{\"error\":{\"code\":\"UNAUTHORIZED\",\"message\":\"Rejected key " + secret + "\"}}";
        return (401, "application/json", [], Encoding.UTF8.GetBytes(errBody));
    });

    var env = new Dictionary<string, string?>(StringComparer.Ordinal) { ["DOS_API_KEY"] = secret };
    var (lsCode, lsOut, lsErr) = await RunCliAsync(
        ["procedures", "search", "doanh nghiệp", "--level", "province", "--agency-code", "G12", "--full-process", "--page-size", "10", "--base-url", server.BaseUrl, "--json"],
        env);
    Assert.Equal(0, lsCode, $"live search exit 0 (err={lsErr})");
    Assert.True(lsOut.Contains("2.002043", StringComparison.Ordinal), "live search contains 2.002043");

    var (ldCode, ldOut, ldErr) = await RunCliAsync(
        ["procedures", "detail", "2.002043", "--as-of", "2026-07-01", "--endpoint", server.BaseUrl, "--json"],
        env);
    Assert.Equal(0, ldCode, $"live detail exit 0 (err={ldErr})");
    Assert.True(ldOut.Contains("2026-07-01", StringComparison.Ordinal), "live detail contains as_of_date");

    var (leCode, leOut, leErr) = await RunCliAsync(
        ["procedures", "detail", "9.999999", "--base-url", server.BaseUrl, "--api-key", secret]);
    Assert.Equal(1, leCode, "live 401 exit 1");
    Assert.False(leOut.Contains(secret, StringComparison.Ordinal), "no secret in stdout");
    Assert.False(leErr.Contains(secret, StringComparison.Ordinal), "no secret in stderr");
    Assert.True(leErr.Contains("[REDACTED]", StringComparison.Ordinal), "[REDACTED] present in stderr");
}

sealed class CustomLoopbackServer : IAsyncDisposable
{
    private readonly TcpListener _listener;
    private readonly Func<string, string, (int Status, string ContentType, Dictionary<string, string> Headers, byte[] Body)> _handler;
    private readonly CancellationTokenSource _cts = new();
    private readonly Task _loop;

    public string BaseUrl { get; }

    private CustomLoopbackServer(
        TcpListener listener,
        int port,
        Func<string, string, (int, string, Dictionary<string, string>, byte[])> handler)
    {
        _listener = listener;
        _handler = handler;
        BaseUrl = $"http://127.0.0.1:{port}/v1/law";
        _loop = Task.Run(() => AcceptAsync(_cts.Token));
    }

    public static CustomLoopbackServer Start(
        Func<string, string, (int Status, string ContentType, Dictionary<string, string> Headers, byte[] Body)> handler)
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        return new CustomLoopbackServer(listener, port, handler);
    }

    private async Task AcceptAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            TcpClient client;
            try
            {
                client = await _listener.AcceptTcpClientAsync(ct).ConfigureAwait(false);
            }
            catch
            {
                break;
            }

            _ = Task.Run(() => HandleAsync(client, ct), CancellationToken.None);
        }
    }

    private async Task HandleAsync(TcpClient client, CancellationToken ct)
    {
        using (client)
        {
            try
            {
                using var stream = client.GetStream();
                var buf = new byte[4096];
                var read = await stream.ReadAsync(buf, ct).ConfigureAwait(false);
                if (read <= 0) return;

                var text = Encoding.ASCII.GetString(buf, 0, read);
                var firstLine = text.Split("\r\n")[0];
                var parts = firstLine.Split(' ', StringSplitOptions.RemoveEmptyEntries);
                var method = parts.Length > 0 ? parts[0] : "GET";
                var path = parts.Length > 1 ? parts[1] : "/";

                var (status, contentType, headers, body) = _handler(method, path);
                var sb = new StringBuilder();
                sb.Append("HTTP/1.1 ").Append(status).Append(status == 200 ? " OK" : " Error").Append("\r\n");
                sb.Append("Content-Type: ").Append(contentType).Append("\r\n");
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
            catch
            {
                // Ignore client disconnect.
            }
        }
    }

    public async ValueTask DisposeAsync()
    {
        await _cts.CancelAsync().ConfigureAwait(false);
        try { _listener.Stop(); } catch { }
        try { await _loop.WaitAsync(TimeSpan.FromSeconds(2)).ConfigureAwait(false); } catch { }
        _cts.Dispose();
    }
}

sealed class TestRunner
{
    private int _passed;
    private int _failed;

    public async Task RunAsync(string name, Func<Task> test)
    {
        try
        {
            await test().ConfigureAwait(false);
            _passed++;
            Console.WriteLine($"PASS: {name}");
        }
        catch (Exception ex)
        {
            _failed++;
            Console.Error.WriteLine($"FAIL: {name}: {ex.Message}");
        }
    }

    public int Summarize()
    {
        Console.WriteLine($"\nDos.Law.Cli.Tests summary: {_passed} passed, {_failed} failed.");
        return _failed == 0 ? 0 : 1;
    }
}

static class Assert
{
    public static void True(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException($"Assertion failed (expected true): {message}");
    }

    public static void False(bool condition, string message)
    {
        if (condition) throw new InvalidOperationException($"Assertion failed (expected false): {message}");
    }

    public static void Equal<T>(T expected, T actual, string message)
    {
        if (!EqualityComparer<T>.Default.Equals(expected, actual))
        {
            throw new InvalidOperationException($"Assertion failed ({message}): expected '{expected}', got '{actual}'.");
        }
    }
}
