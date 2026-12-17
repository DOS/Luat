using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using Dos.Law;

var runner = new TestRunner();

runner.Run("TestConstantsAndParityLists", TestConstantsAndParityLists);
runner.Run("TestCanonicalUriAndAll23SharedVectors", TestCanonicalUriAndAll23SharedVectors);
runner.RunAsync("TestWebhookVerifierAndFixturesAsync", TestWebhookVerifierAndFixturesAsync).GetAwaiter().GetResult();
runner.RunAsync("TestClientValidationAndBaseUrlAsync", TestClientValidationAndBaseUrlAsync).GetAwaiter().GetResult();
runner.RunAsync("TestAll20RestEndpointsLoopbackAsync", TestAll20RestEndpointsLoopbackAsync).GetAwaiter().GetResult();
runner.RunAsync("TestRetriesErrorMappingAndCancellationAsync", TestRetriesErrorMappingAndCancellationAsync).GetAwaiter().GetResult();
runner.RunAsync("TestMcpHandshakeSseRetriesAnd11ToolsAsync", TestMcpHandshakeSseRetriesAnd11ToolsAsync).GetAwaiter().GetResult();

return runner.Summarize();

static void TestConstantsAndParityLists()
{
    Assert.Equal("0.7.0", LawConstants.SdkVersion, "SdkVersion");
    Assert.Equal("https://api.dos.ai/v1/law", LawConstants.DefaultBaseUrl, "DefaultBaseUrl");
    Assert.Equal("https://api.dos.ai/mcp/law", LawConstants.DefaultMcpUrl, "DefaultMcpUrl");
    Assert.Equal("2025-03-26", LawConstants.McpProtocolVersion, "McpProtocolVersion");
    Assert.Equal(LawConstants.DefaultBaseUrl, DosLawClient.DefaultBaseUrl, "DosLawClient.DefaultBaseUrl");
    Assert.Equal(LawConstants.DefaultMcpUrl, DosLawMcpClient.DefaultMcpUrl, "DosLawMcpClient.DefaultMcpUrl");
    Assert.Equal(LawConstants.McpProtocolVersion, DosLawMcpClient.ProtocolVersion, "DosLawMcpClient.ProtocolVersion");

    Assert.Equal(13, LawConstants.LawErrorCodes.Count, "LawErrorCodes count");
    Assert.True(LawConstants.LawErrorCodes.Contains(LawErrorCode.AiDisabled), "LawErrorCodes must include AI_DISABLED");
    Assert.Equal(13, LawConstants.LawErrorCodes.Distinct(StringComparer.Ordinal).Count(), "LawErrorCodes unique");

    Assert.Equal(15, LawConstants.DocTypes.Count, "DocTypes count");
    Assert.Equal(28, LawConstants.CatalogDocTypeInputs.Count, "CatalogDocTypeInputs count");
    Assert.True(
        LawConstants.SearchInScopes.SequenceEqual(["all", "number", "title", "content"]),
        "SearchInScopes order");
    Assert.True(
        LawConstants.JurisdictionScopes.SequenceEqual(["central", "provincial", "all"]),
        "JurisdictionScopes order");
    Assert.True(
        LawConstants.DocumentJurisdictionScopes.SequenceEqual(["central", "provincial"]),
        "DocumentJurisdictionScopes order");

    string[] expected64 =
    [
        "ha-noi", "ho-chi-minh", "hai-phong", "da-nang", "can-tho", "thua-thien-hue",
        "an-giang", "ba-ria-vung-tau", "bac-giang", "bac-kan", "bac-lieu", "bac-ninh",
        "ben-tre", "binh-dinh", "binh-duong", "binh-phuoc", "binh-thuan", "ca-mau",
        "cao-bang", "dak-lak", "dak-nong", "dien-bien", "dong-nai", "dong-thap",
        "gia-lai", "ha-giang", "ha-nam", "ha-tinh", "hai-duong", "hau-giang",
        "hoa-binh", "hung-yen", "khanh-hoa", "kien-giang", "kon-tum", "lai-chau",
        "lam-dong", "lang-son", "lao-cai", "long-an", "nam-dinh", "nghe-an",
        "ninh-binh", "ninh-thuan", "phu-tho", "phu-yen", "quang-binh", "quang-nam",
        "quang-ngai", "quang-ninh", "quang-tri", "soc-trang", "son-la", "tay-ninh",
        "thai-binh", "thai-nguyen", "thanh-hoa", "tien-giang", "tra-vinh",
        "tuyen-quang", "vinh-long", "vinh-phuc", "yen-bai", "ha-tay",
    ];
    Assert.Equal(64, LawConstants.VietnamProvinceCodes.Count, "VietnamProvinceCodes count");
    Assert.Equal(64, LawConstants.VietnamProvinceCodes.Distinct(StringComparer.Ordinal).Count(), "VietnamProvinceCodes unique");
    Assert.True(LawConstants.VietnamProvinceCodes.SequenceEqual(expected64), "VietnamProvinceCodes canonical order");
}

static void TestCanonicalUriAndAll23SharedVectors()
{
    foreach (var dt in LawConstants.DocTypes)
    {
        var uri = $"vn/{dt}/2020/123-nd-cp";
        Assert.True(CanonicalUri.IsValidDocumentUri(uri), $"IsValidDocumentUri({uri})");
        CanonicalUri.ValidateCanonicalUri(uri);
    }

    // All 23 SHARED_URI_VECTORS from scripts/run-conformance.mjs
    (string Uri, bool ValidCanonical, bool ValidDocument, string? Country, string? DocType, int Year, string? Number, string? DocUri, string? NodeType, StructuralSegment[]? Segments)[] vectors =
    [
        ("vn/luat/2019/38-2019-qh14", true, true, "vn", "luat", 2019, "38-2019-qh14", "vn/luat/2019/38-2019-qh14", "document", []),
        ("vn/nd/2020/123-nd-cp/art-10/cl-2/pt-a", true, false, "vn", "nd", 2020, "123-nd-cp", "vn/nd/2020/123-nd-cp", "point",
            [new("art", "10"), new("cl", "2"), new("pt", "a")]),
        ("vn/nd/2020/123-nd-cp/part-1/ch-2/sec-1/art-15", true, false, "vn", "nd", 2020, "123-nd-cp", "vn/nd/2020/123-nd-cp", "article",
            [new("part", "1"), new("ch", "2"), new("sec", "1"), new("art", "15")]),
        ("vn/tt/2021/78-2021-tt-btc/app-1", true, false, "vn", "tt", 2021, "78-2021-tt-btc", "vn/tt/2021/78-2021-tt-btc", "appendix",
            [new("app", "1")]),
        ("vn/luat/2019/38-2019-qh14/art-10a/cl-2", true, false, "vn", "luat", 2019, "38-2019-qh14", "vn/luat/2019/38-2019-qh14", "clause",
            [new("art", "10a"), new("cl", "2")]),
        ("vn/nq/2025/01-2025-nq-hdnd", true, true, "vn", "nq", 2025, "01-2025-nq-hdnd", "vn/nq/2025/01-2025-nq-hdnd", "document", []),
        ("vn/hp/2013/hien-phap-2013", true, true, "vn", "hp", 2013, "hien-phap-2013", "vn/hp/2013/hien-phap-2013", "document", []),
        ("", false, false, null, null, 0, null, null, null, null),
        ("vn/nd", false, false, null, null, 0, null, null, null, null),
        ("us/nd/2020/123-nd-cp", false, false, null, null, 0, null, null, null, null),
        ("vn/unknown/2020/123-nd-cp", false, false, null, null, 0, null, null, null, null),
        ("vn/nd/1899/123-nd-cp", false, false, null, null, 0, null, null, null, null),
        ("vn/nd/2200/123-nd-cp", false, false, null, null, 0, null, null, null, null),
        ("vn/ND/2020/123-nd-cp", false, false, null, null, 0, null, null, null, null),
        ("vn/nd/2020/123-nd-cp/cl-2/art-10", false, false, null, null, 0, null, null, null, null),
        ("vn/nd/2020/123-nd-cp/part-1/app-1", false, false, null, null, 0, null, null, null, null),
        ("vn/nd/2020/123-nd-cp/art-1/art-2", false, false, null, null, 0, null, null, null, null),
        (" vn/nd/2020/123-nd-cp", false, false, null, null, 0, null, null, null, null),
        ("vn/nd/2020/../123-nd-cp", false, false, null, null, 0, null, null, null, null),
        ("vn/nd/2020//123-nd-cp", false, false, null, null, 0, null, null, null, null),
        (@"vn/nd/2020\123-nd-cp", false, false, null, null, 0, null, null, null, null),
        ("vn/nd/2020/" + new string('a', 65), false, false, null, null, 0, null, null, null, null),
        ("vn/nd/2020/123-nd-cp/art-" + new string('a', 250), false, false, null, null, 0, null, null, null, null),
    ];

    Assert.Equal(23, vectors.Length, "SHARED_URI_VECTORS length");
    foreach (var v in vectors)
    {
        Assert.Equal(v.ValidCanonical, CanonicalUri.IsValidCanonicalUri(v.Uri), $"IsValidCanonicalUri({v.Uri})");
        Assert.Equal(v.ValidDocument, CanonicalUri.IsValidDocumentUri(v.Uri), $"IsValidDocumentUri({v.Uri})");
        var parsed = CanonicalUri.ParseCanonicalUri(v.Uri);
        if (!v.ValidCanonical)
        {
            Assert.True(parsed is null, $"ParseCanonicalUri({v.Uri}) expected null");
            continue;
        }

        Assert.True(parsed is not null, $"ParseCanonicalUri({v.Uri}) expected non-null");
        Assert.Equal(v.Country!, parsed!.Country, "Country");
        Assert.Equal(v.DocType!, parsed.DocType, "DocType");
        Assert.Equal(v.Year, parsed.Year, "Year");
        Assert.Equal(v.Number!, parsed.NormalizedNumber, "NormalizedNumber");
        Assert.Equal(v.DocUri!, parsed.DocUri, "DocUri");
        Assert.Equal(v.NodeType!, parsed.NodeType, "NodeType");
        Assert.Equal(v.ValidDocument, parsed.IsDocumentUri, "IsDocumentUri");
        Assert.True(parsed.Segments.SequenceEqual(v.Segments!), $"Segments({v.Uri})");
        Assert.Equal(v.DocUri!, CanonicalUri.ExtractDocumentUri(parsed.Raw), "ExtractDocumentUri");
    }

    // Trailing newline & non-ASCII Unicode digit bypass guards in .NET Regex
    Assert.False(CanonicalUri.IsValidCanonicalUri("vn/nd/2020/123-nd-cp\n"), "Must reject trailing newline");
    Assert.False(CanonicalUri.IsValidCanonicalUri("vn/nd/20\u0662\u0660/123-nd-cp"), "Must reject Arabic-Indic Unicode digits without throwing");
    Assert.False(CanonicalUri.IsValidCanonicalUri("vn/nd/20\uff12\uff10/123-nd-cp"), "Must reject fullwidth Unicode digits without throwing");
    Assert.True(CanonicalUri.ParseCanonicalUri("vn/nd/20\u0662\u0660/123-nd-cp") is null, "ParseCanonicalUri must return null for Unicode digits");
    Assert.False(CanonicalUri.IsValidCanonicalUri(null), "Must reject null URI");

    // NormalizeDocNumber & Builders
    Assert.Equal("123-2020-nd-cp", CanonicalUri.NormalizeDocNumber("123/2020/NĐ-CP"), "Normalize NĐ-CP");
    Assert.Equal("38-2019-qh14", CanonicalUri.NormalizeDocNumber("38/2019/QH14"), "Normalize QH14");
    Assert.Equal("nghi-dinh-123-2020-nd-cp", CanonicalUri.NormalizeDocNumber("Nghị định 123/2020/NĐ-CP"), "Normalize NFC");
    Assert.Equal("nghi-dinh-01-2025-nq-hdnd", CanonicalUri.NormalizeDocNumber("Nghi\u0323 đi\u0323nh 01/2025/NQ-HĐND"), "Normalize NFD");
    Assert.Equal("a-b", CanonicalUri.NormalizeDocNumber("  --A//B--  "), "Normalize punctuation");

    var docUri = CanonicalUri.BuildDocumentUri("LUAT", 2019, "38-2019-QH14");
    Assert.Equal("vn/luat/2019/38-2019-qh14", docUri, "BuildDocumentUri");
    var nodeUri = CanonicalUri.BuildNodeUri(docUri, [new("art", "10a"), new("cl", "2")]);
    Assert.Equal("vn/luat/2019/38-2019-qh14/art-10a/cl-2", nodeUri, "BuildNodeUri");
    Assert.True(CanonicalUri.IsValidNodeUri(nodeUri), "IsValidNodeUri");
    Assert.Throws<ArgumentException>(() => CanonicalUri.ValidateCanonicalUri("bad/uri"));
}

static async Task TestWebhookVerifierAndFixturesAsync()
{
    var hmacVectorsJson = ReadFixture("tests/conformance/fixtures/hmac-vectors.json");
    using var vecDoc = JsonDocument.Parse(hmacVectorsJson);
    Assert.True(vecDoc.RootElement.GetArrayLength() >= 1, "Expected >= 1 HMAC fixture vector");

    foreach (var vec in vecDoc.RootElement.EnumerateArray())
    {
        var secret = vec.GetProperty("secret").GetString()!;
        var ts = vec.GetProperty("timestampSec").GetInt64();
        var deliveryId = vec.GetProperty("deliveryId").GetString()!;
        var rawBody = vec.GetProperty("rawBody").GetString()!;
        var expectedSig = vec.GetProperty("expectedSignature").GetString()!;

        var sig = WebhookVerifier.ComputeSignature(secret, ts, rawBody);
        Assert.Equal(expectedSig, sig, "ComputeSignature golden vector");

        var signed = WebhookVerifier.SignPayload(secret, rawBody, ts, deliveryId);
        Assert.Equal(expectedSig, signed.Signature, "SignPayload golden vector");

        var verified = WebhookVerifier.AssertValidSignature(
            secret,
            rawBody,
            signed.Headers,
            now: DateTimeOffset.FromUnixTimeSeconds(ts + 5));
        Assert.True(verified.Valid && verified.DeliveryId == deliveryId && verified.Timestamp == ts, "AssertValidSignature");
    }

    // Parse all 5 canonical webhook event types
    var eventsJson = ReadFixture("tests/conformance/fixtures/webhook-events.valid.json");
    using var eventsDoc = JsonDocument.Parse(eventsJson);
    var seenTypes = new HashSet<string>(StringComparer.Ordinal);
    foreach (var item in eventsDoc.RootElement.EnumerateArray())
    {
        var ev = WebhookVerifier.ParseWebhookEvent(item.GetRawText());
        seenTypes.Add(ev.EventType);
        if (ev.EventType == WebhookEventType.ObligationImpacted)
        {
            Assert.True(ev.GoldVerified == true, "gold_verified");
            Assert.True(ev.AffectedEntityProfiles is { Count: > 0 }, "affected_entity_profiles");
        }
    }
    Assert.Equal(5, seenTypes.Count, "5 distinct webhook event types");

    // Edge cases
    const string testSecret = "whsec_test_secret_high_entropy_1234567890";
    const long nowSec = 1765000000;
    const string deliv = "01950000-0000-7000-8000-000000000002";
    const string bodyStr = "{\"event_type\":\"legal.document.published\",\"delivery_id\":\"01950000-0000-7000-8000-000000000002\"}";
    var bodyBytes = Encoding.UTF8.GetBytes(bodyStr);

    var signedTest = WebhookVerifier.SignPayload(testSecret, bodyBytes, nowSec, deliv);

    // Case-insensitive single-value dictionary
    var ciSingle = new Dictionary<string, string>
    {
        ["x-dos-legal-timestamp"] = nowSec.ToString(CultureInfo.InvariantCulture),
        ["x-dos-legal-delivery-id"] = deliv,
        ["x-dos-legal-signature"] = signedTest.Signature,
    };
    Assert.True(
        WebhookVerifier.VerifySignature(testSecret, bodyBytes, ciSingle, now: DateTimeOffset.FromUnixTimeSeconds(nowSec + 10)).Valid,
        "CI single-value headers");

    // Multi-value dictionary (ASP.NET Core IHeaderDictionary / Dictionary<string, string[]>)
    var ciMulti = new Dictionary<string, string[]>
    {
        ["X-DOS-Legal-Timestamp"] = [nowSec.ToString(CultureInfo.InvariantCulture)],
        ["x-dos-legal-delivery-id"] = [deliv],
        ["X-DOS-Legal-Signature"] = [signedTest.Signature],
    };
    Assert.True(
        WebhookVerifier.VerifySignature(testSecret, bodyBytes, ciMulti, now: DateTimeOffset.FromUnixTimeSeconds(nowSec + 10)).Valid,
        "CI multi-value headers");

    // Auto-generated UUID + current timestamp
    var autoSigned = WebhookVerifier.SignPayload(testSecret, bodyStr);
    Assert.True(WebhookVerifier.VerifySignature(testSecret, bodyStr, autoSigned.Headers).Valid, "Auto-signed verify");

    // Tampered body -> WEBHOOK_SIGNATURE_INVALID
    var tampered = WebhookVerifier.VerifySignature(
        testSecret,
        bodyStr + " ",
        signedTest.Headers,
        now: DateTimeOffset.FromUnixTimeSeconds(nowSec));
    Assert.False(tampered.Valid, "Tampered body rejected");
    Assert.Equal(LawErrorCode.WebhookSignatureInvalid, tampered.Code, "Tampered code");
    Assert.Equal("signature_mismatch", tampered.Reason, "Tampered reason");

    var exThrown = Assert.Throws<WebhookVerificationException>(() =>
        WebhookVerifier.AssertValidSignature(testSecret, bodyStr + " ", signedTest.Headers, now: DateTimeOffset.FromUnixTimeSeconds(nowSec)));
    Assert.Equal(LawErrorCode.WebhookSignatureInvalid, exThrown.Code, "Exception code");

    // Replay past & future outside ±300s
    foreach (var badTs in new[] { nowSec - 301, nowSec + 301 })
    {
        var sig = WebhookVerifier.ComputeSignature(testSecret, badTs, bodyBytes);
        var headers = new Dictionary<string, string>
        {
            [WebhookVerifier.HeaderWebhookTimestamp] = badTs.ToString(CultureInfo.InvariantCulture),
            [WebhookVerifier.HeaderWebhookDeliveryId] = deliv,
            [WebhookVerifier.HeaderWebhookSignature] = sig,
        };
        var res = WebhookVerifier.VerifySignature(testSecret, bodyBytes, headers, now: DateTimeOffset.FromUnixTimeSeconds(nowSec));
        Assert.False(res.Valid, $"Replay rejected for ts={badTs}");
        Assert.Equal(LawErrorCode.WebhookReplayExpired, res.Code, "Replay code");
    }

    // Custom tolerance & negative tolerance
    var oldTs = nowSec - 120;
    var oldHeaders = new Dictionary<string, string>
    {
        [WebhookVerifier.HeaderWebhookTimestamp] = oldTs.ToString(CultureInfo.InvariantCulture),
        [WebhookVerifier.HeaderWebhookDeliveryId] = deliv,
        [WebhookVerifier.HeaderWebhookSignature] = WebhookVerifier.ComputeSignature(testSecret, oldTs, bodyBytes),
    };
    var customTolRes = WebhookVerifier.VerifySignature(
        testSecret,
        bodyBytes,
        oldHeaders,
        tolerance: TimeSpan.FromSeconds(60),
        now: DateTimeOffset.FromUnixTimeSeconds(nowSec));
    Assert.Equal(LawErrorCode.WebhookReplayExpired, customTolRes.Code, "Custom tolerance expired");

    var negTolRes = WebhookVerifier.VerifySignature(testSecret, bodyBytes, signedTest.Headers, tolerance: TimeSpan.FromSeconds(-1));
    Assert.Equal("invalid_tolerance_parameters", negTolRes.Reason, "Negative tolerance rejected");

    // Duplicate headers (multi-value array, case-insensitive list, comma-joined)
    var dupArray = new Dictionary<string, string[]>
    {
        ["X-DOS-Legal-Timestamp"] = [nowSec.ToString(CultureInfo.InvariantCulture), nowSec.ToString(CultureInfo.InvariantCulture)],
        ["X-DOS-Legal-Delivery-Id"] = [deliv],
        ["X-DOS-Legal-Signature"] = [signedTest.Signature],
    };
    Assert.False(WebhookVerifier.VerifySignature(testSecret, bodyBytes, dupArray, now: DateTimeOffset.FromUnixTimeSeconds(nowSec)).Valid, "Dup array rejected");

    List<KeyValuePair<string, string>> dupList =
    [
        new("x-dos-legal-timestamp", nowSec.ToString(CultureInfo.InvariantCulture)),
        new("X-DOS-Legal-Timestamp", nowSec.ToString(CultureInfo.InvariantCulture)),
        new("X-DOS-Legal-Delivery-Id", deliv),
        new("X-DOS-Legal-Signature", signedTest.Signature),
    ];
    Assert.False(WebhookVerifier.VerifySignature(testSecret, bodyBytes, dupList, now: DateTimeOffset.FromUnixTimeSeconds(nowSec)).Valid, "Dup CI list rejected");

    var commaHeaders = new Dictionary<string, string>
    {
        ["X-DOS-Legal-Timestamp"] = $"{nowSec},{nowSec}",
        ["X-DOS-Legal-Delivery-Id"] = deliv,
        ["X-DOS-Legal-Signature"] = signedTest.Signature,
    };
    Assert.False(WebhookVerifier.VerifySignature(testSecret, bodyBytes, commaHeaders, now: DateTimeOffset.FromUnixTimeSeconds(nowSec)).Valid, "Comma header rejected");

    // Short secret, bad UUID, bad hex, bad timestamp
    Assert.Equal("invalid_or_missing_secret", WebhookVerifier.VerifySignature("too-short", bodyBytes, signedTest.Headers).Reason, "Short secret");
    Assert.Equal("invalid_delivery_id_uuid", WebhookVerifier.VerifySignature(testSecret, bodyBytes, new Dictionary<string, string>(signedTest.Headers)
    {
        [WebhookVerifier.HeaderWebhookDeliveryId] = "not-a-uuid",
    }).Reason, "Bad UUID");
    Assert.Equal("invalid_signature_format", WebhookVerifier.VerifySignature(testSecret, bodyBytes, new Dictionary<string, string>(signedTest.Headers)
    {
        [WebhookVerifier.HeaderWebhookSignature] = "v1=NOT_HEX",
    }, now: DateTimeOffset.FromUnixTimeSeconds(nowSec)).Reason, "Bad hex");
    Assert.Equal("invalid_signature_version", WebhookVerifier.VerifySignature(testSecret, bodyBytes, new Dictionary<string, string>(signedTest.Headers)
    {
        [WebhookVerifier.HeaderWebhookSignature] = "v2=" + new string('a', 64),
    }, now: DateTimeOffset.FromUnixTimeSeconds(nowSec)).Reason, "Bad signature version");

    // Loopback HTTP E2E webhook delivery
    await using var server = new LoopbackHttpServer((req, _) =>
    {
        var vr = WebhookVerifier.VerifySignature(testSecret, req.BodyBytes, req.Headers);
        return vr.Valid ? (200, "{}", []) : (401, "{}", []);
    });
    using var httpClient = new HttpClient();
    using var postReq = new HttpRequestMessage(HttpMethod.Post, server.BaseUrl + "/webhook")
    {
        Content = new ByteArrayContent(bodyBytes),
    };
    foreach (var kv in autoSigned.Headers)
    {
        postReq.Headers.TryAddWithoutValidation(kv.Key, kv.Value);
    }

    using var postResp = await httpClient.SendAsync(postReq);
    Assert.Equal(HttpStatusCode.OK, postResp.StatusCode, "Webhook loopback E2E");
}

static async Task TestClientValidationAndBaseUrlAsync()
{
    Assert.Throws<ArgumentException>(() => new DosLawClient(""));
    Assert.Throws<ArgumentException>(() => new DosLawClient("   "));
    Assert.Throws<ArgumentOutOfRangeException>(() => new DosLawClient("dos_sk_test", new DosLawClientOptions { MaxRetries = -1 }));
    Assert.Throws<ArgumentOutOfRangeException>(() => new DosLawClient("dos_sk_test", new DosLawClientOptions { MaxRetries = 6 }));
    Assert.Throws<ArgumentOutOfRangeException>(() => new DosLawClient("dos_sk_test", new DosLawClientOptions { Timeout = TimeSpan.Zero }));
    Assert.Throws<ArgumentOutOfRangeException>(() => new DosLawClient("dos_sk_test", new DosLawClientOptions { RetryBaseDelay = TimeSpan.FromMilliseconds(-1) }));
    Assert.Throws<ArgumentOutOfRangeException>(() => new DosLawClient("dos_sk_test", new DosLawClientOptions { RetryMaxDelay = TimeSpan.FromMilliseconds(-1) }));

    string[] rejectedUrls =
    [
        "",
        "http://api.dos.ai/v1/law",
        "http://example.com/v1/law",
        "http://10.0.0.1:8080/v1/law",
        "https://user:pass@api.dos.ai/v1/law",
        "https://api.dos.ai/v1/law?foo=bar",
        "https://api.dos.ai/v1/law?",
        "https://api.dos.ai/v1/law#frag",
        "https://api.dos.ai/v1/law#",
        "ftp://api.dos.ai/v1/law",
        "https://api.dos.ai/v1/law withspace",
    ];
    foreach (var badUrl in rejectedUrls)
    {
        Assert.Throws<ArgumentException>(() => new DosLawClient("dos_sk_test", new DosLawClientOptions { BaseUrl = badUrl }));
    }

    string[] allowedLoopback =
    [
        "http://127.0.0.1:8080/v1/law",
        "http://localhost:8080/v1/law/",
        "http://[::1]:8080/v1/law",
    ];
    foreach (var okUrl in allowedLoopback)
    {
        using var c = new DosLawClient("dos_sk_test", new DosLawClientOptions { BaseUrl = okUrl });
    }

    var seenUrls = new List<string>();
    var seenUas = new List<string>();
    var handler = new StubMessageHandler(req =>
    {
        seenUrls.Add(req.RequestUri!.ToString());
        seenUas.Add(req.Headers.UserAgent.ToString());
        return StubMessageHandler.JsonResponse(200, "{\"openapi\":\"3.1.0\"}");
    });

    using (var c1 = new DosLawClient("dos_sk_test", handler, new DosLawClientOptions
    {
        BaseUrl = "https://api.dos.ai/v1/law/",
        UserAgent = "erp-sync/1.2.3",
    }))
    {
        await c1.SearchLawsAsync(new SearchLawsRequest { Query = "thuế" });
        await c1.GetOpenApiSpecAsync();
    }

    using (var c2 = new DosLawClient("dos_sk_test", handler, new DosLawClientOptions
    {
        BaseUrl = "https://beta-api.dos.ai/v1/law///",
    }))
    {
        await c2.BrowseCatalogAsync(new BrowseCatalogRequest { Domain = "tax" });
    }

    Assert.True(
        seenUrls.SequenceEqual([
            "https://api.dos.ai/v1/law/search",
            "https://api.dos.ai/v1/law/openapi.json",
            "https://beta-api.dos.ai/v1/law/catalog?domain=tax",
        ]),
        "URL trailing slash joining");
    Assert.Equal("erp-sync/1.2.3", seenUas[0], "Custom User-Agent");
    Assert.Equal($"dos-law-dotnet/{LawConstants.SdkVersion}", seenUas[2], "Default User-Agent");

    // Validation conflicts must fail BEFORE any HTTP call
    var httpCalls = 0;
    var zeroCallHandler = new StubMessageHandler(_ =>
    {
        httpCalls++;
        return StubMessageHandler.JsonResponse(200, "{}");
    });

    using var valClient = new DosLawClient("dos_sk_test", zeroCallHandler, new DosLawClientOptions
    {
        BaseUrl = "http://127.0.0.1:9999/v1/law",
    });

    await Assert.ThrowsAsync<ArgumentException>(() => valClient.SearchLawsAsync(new SearchLawsRequest
    {
        Query = "thuế",
        Scope = JurisdictionScope.Central,
        Province = "ha-noi",
    }));
    await Assert.ThrowsAsync<ArgumentException>(() => valClient.BrowseCatalogAsync(new BrowseCatalogRequest
    {
        Scope = JurisdictionScope.Central,
        Province = "Thành phố Hà Nội",
    }));

    SearchLawsRequest?[] invalidSearches =
    [
        null,
        new SearchLawsRequest { Query = "   " },
        new SearchLawsRequest { Query = "thuế", DocType = "invalid_type" },
        new SearchLawsRequest { Query = "thuế", Status = "unknown_status" },
        new SearchLawsRequest { Query = "thuế", Issuer = new string('a', 121) },
        new SearchLawsRequest { Query = "thuế", Year = 1900 },
        new SearchLawsRequest { Query = "thuế", Year = 2101 },
        new SearchLawsRequest { Query = "thuế", SearchIn = "body" },
        new SearchLawsRequest { Query = "thuế", Limit = -1 },
    ];
    foreach (var bad in invalidSearches)
    {
        await Assert.ThrowsAsync<ArgumentException>(() => valClient.SearchLawsAsync(bad!));
    }

    await Assert.ThrowsAsync<ArgumentException>(() => valClient.CheckObligationsAsync(new CheckObligationsRequest { PeriodYM = "2026-07" }));
    await Assert.ThrowsAsync<ArgumentException>(() => valClient.GetLawAsOfAsync(new GetLawAsOfRequest
    {
        DocUri = "vn/nd/2020/123-nd-cp",
        AsOfDate = "2025-12-31",
        Locale = "fr",
    }));
    Assert.Equal(0, httpCalls, "Validation errors must execute 0 HTTP calls");

    // Options-only & DI HttpClient constructors + external HttpClient non-disposal
    using (var optsOnly = new DosLawClient(new DosLawClientOptions
    {
        ApiKey = "dos_sk_test",
        BaseUrl = "http://127.0.0.1:9999/v1/law",
        HttpMessageHandler = zeroCallHandler,
    }))
    {
        Assert.True(optsOnly is not null, "Options-only constructor");
    }

    using var externalHttp = new HttpClient(zeroCallHandler);
    var diClient = new DosLawClient(externalHttp, new DosLawClientOptions
    {
        ApiKey = "dos_sk_test",
        BaseUrl = "http://127.0.0.1:9999/v1/law",
    });
    diClient.Dispose();
    await Assert.ThrowsAsync<ObjectDisposedException>(() => diClient.ListAnnotationsAsync());
    await externalHttp.SendAsync(new HttpRequestMessage(HttpMethod.Get, "http://127.0.0.1:9999/ping"));
    Assert.Equal(1, httpCalls, "External HttpClient must remain usable after DosLawClient.Dispose()");

    // 2xx empty or literal null JSON body must throw JsonException instead of returning null
    var nullBodyHandler = new StubMessageHandler(req =>
        req.RequestUri!.AbsolutePath.Contains("/empty/", StringComparison.Ordinal)
            ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent([]) }
            : StubMessageHandler.JsonResponse(200, "null"));
    using var nullBodyClient = new DosLawClient("dos_sk_test", nullBodyHandler, new DosLawClientOptions
    {
        BaseUrl = "http://127.0.0.1:9999/v1/law",
    });
    await Assert.ThrowsAsync<JsonException>(() => nullBodyClient.ListAnnotationsAsync());
    using var emptyBodyClient = new DosLawClient("dos_sk_test", nullBodyHandler, new DosLawClientOptions
    {
        BaseUrl = "http://127.0.0.1:9999/v1/law/empty",
    });
    await Assert.ThrowsAsync<JsonException>(() => emptyBodyClient.GetOpenApiSpecAsync());
}

static async Task TestAll20RestEndpointsLoopbackAsync()
{
    var captured = new List<CapturedServerRequest>();
    await using var server = new LoopbackHttpServer((req, _) =>
    {
        captured.Add(req);
        if (req.Method == "GET" && req.Path == "/v1/law/annotations")
        {
            return (200, "[{\"id\":\"01950000-0000-7000-8000-000000000020\",\"kind\":\"bookmark\",\"nodeUri\":\"vn/nd/2020/123-nd-cp/art-10\",\"title\":\"Bookmark\",\"updatedAt\":\"2026-12-10T02:00:00Z\"}]", []);
        }

        if (req.Method == "POST" && req.Path == "/v1/law/annotations")
        {
            return (201, "{\"id\":\"01950000-0000-7000-8000-000000000020\",\"kind\":\"bookmark\",\"nodeUri\":\"vn/nd/2020/123-nd-cp/art-10\",\"title\":\"E-invoice\",\"noteBody\":\"Key provision\",\"updatedAt\":\"2026-12-10T02:00:00Z\"}", []);
        }

        if (req.Method == "POST" && req.Path == "/v1/law/feedback")
        {
            return (201, "{\"ticketId\":\"01950000-0000-7000-8000-000000000030\",\"status\":\"queued_for_review\",\"submittedAt\":\"2026-12-10T02:00:00Z\",\"category\":\"text_error\",\"sanitizedTarget\":\"vn/nd/2020/123-nd-cp/art-10/cl-2\",\"previewMode\":false}", []);
        }

        if (req.Method == "POST" && req.Path == "/v1/law/watch/subscriptions")
        {
            return (201, "{\"subscription_id\":\"01950000-0000-7000-8000-000000000010\",\"domains\":[\"tax\"],\"doc_uris\":[],\"entity_profile_id\":null,\"webhook_url_host\":\"example.com\",\"signing_secret_once\":\"whsec_generated_123456789012345678901234\",\"created_at\":\"2026-12-10T02:00:00Z\"}", []);
        }

        if (req.Method == "GET" && req.Path == "/v1/law/watch/subscriptions")
        {
            return (200, "{\"subscriptions\":[{\"subscription_id\":\"01950000-0000-7000-8000-000000000010\",\"domains\":[\"tax\"],\"doc_uris\":[],\"entity_profile_id\":null,\"webhook_url_host\":\"example.com\",\"active\":true,\"created_at\":\"2026-12-10T02:00:00Z\"}]}", []);
        }

        if (req.Method == "POST" && req.Path == "/v1/law/citations/verify")
        {
            return (200, "{\"verdict\":\"supported\",\"citation_exists\":true,\"effective_on_date\":true,\"evidence_pack\":{\"query_as_of_date\":\"2026-12-12\",\"answer_mode\":\"knowledge\",\"confidence\":\"high\",\"evidence\":[],\"wiki_context\":[],\"warnings\":[]}}", []);
        }

        return (200, "{\"ok\":true,\"deleted\":true,\"verdict\":\"supported\"}", []);
    });

    using var client = new DosLawClient("dos_sk_test_key", new DosLawClientOptions
    {
        BaseUrl = server.BaseUrl + "/v1/law",
    });

    await client.BrowseCatalogAsync(new BrowseCatalogRequest
    {
        Domain = "tax",
        DocType = CatalogDocTypeInput.NghiDinh,
        AsOfDate = "2026-12-12",
        Status = EffectivenessStatus.Effective,
        Issuer = "Bộ Tài chính & Thuế",
        Year = 2020,
        Sort = BrowseCatalogSort.EffectiveDesc,
        Page = 2,
        Limit = 50,
        Scope = JurisdictionScope.Provincial,
        Province = "ho-chi-minh",
    });
    await client.SearchLawsAsync(new SearchLawsRequest
    {
        Query = "hóa đơn điện tử",
        Domains = ["tax"],
        AsOfDate = "2026-01-01",
        MinTier = QualityTier.Gold,
        Limit = 10,
        Scope = JurisdictionScope.All,
        Province = "ha-noi",
        DocType = CatalogDocTypeInput.Nd,
        Status = EffectivenessStatus.Amended,
        Issuer = "  Chính phủ  ",
        Year = 2020,
        SearchIn = SearchInScope.Content,
    });
    await client.GetArticleAsync(new GetArticleRequest { NodeUri = "vn/nd/2020/123-nd-cp/art-10", AsOfDate = "2025-12-31" });
    await client.GetLawAsOfAsync(new GetLawAsOfRequest { DocUri = "vn/nd/2020/123-nd-cp", AsOfDate = "2025-12-31", Locale = LegalLocale.En });
    await client.CheckEffectivenessAsync(new CheckEffectivenessRequest { DocUriOrNodeUri = "vn/nd/2020/123-nd-cp", AsOfDate = "2025-12-31" });
    await client.CompareVersionsAsync(new CompareVersionsRequest { NodeUri = "vn/nd/2020/123-nd-cp/art-10", DateA = "2025-01-01", DateB = "2026-07-01" });
    await client.GetRelatedLawsAsync(new GetRelatedLawsRequest { DocUri = "vn/nd/2020/123-nd-cp", Depth = 2 });
    await client.GetRecentChangesAsync(new GetRecentChangesRequest { SinceDate = "2026-01-01", Domains = ["tax"] });
    await client.GetWikiTopicAsync(new GetWikiTopicRequest { SlugOrQuery = "hoa-don-dien-tu" });
    await client.GetWikiTopicBySlugAsync("hoa-don-dien-tu", includeStale: true);
    var verRes = await client.VerifyCitationAsync(new VerifyCitationRequest { ClaimText = "claim", CitedDocNumber = "123/2020/ND-CP" });
    Assert.Equal(CitationVerdict.Supported, verRes.Verdict, "VerifyCitation verdict");
    await client.CheckObligationsAsync(new CheckObligationsRequest { EntityProfile = new EntityProfile { EntityType = EntityType.Sme }, PeriodYM = "2026-07" });
    var subs = await client.ListWatchSubscriptionsAsync();
    Assert.Equal(1, subs.Subscriptions.Count, "ListWatchSubscriptions count");
    var sub = await client.SubscribeChangesAsync(new SubscribeChangesRequest { Domains = ["tax"], WebhookUrl = "https://example.com/hook" });
    Assert.Equal("example.com", sub.WebhookUrlHost, "SubscribeChanges host");
    await client.DeleteWatchSubscriptionAsync("01950000-0000-7000-8000-000000000010");
    var receipt = await client.SubmitFeedbackAsync(new SubmitFeedbackRequest
    {
        Category = FeedbackCategory.TextError,
        Summary = "Clause 2 wording differs from official gazette PDF.",
        NodeUri = "vn/nd/2020/123-nd-cp/art-10/cl-2",
        PractitionerRole = PractitionerRole.Accountant,
    });
    Assert.True(!string.IsNullOrEmpty(receipt.TicketId) && !receipt.PreviewMode, "SubmitFeedback receipt");
    var anns = await client.ListAnnotationsAsync();
    Assert.Equal(1, anns.Count, "ListAnnotations count");
    var ann = await client.CreateAnnotationAsync(new CreateAnnotationRequest
    {
        Kind = AnnotationKind.Bookmark,
        NodeUri = "vn/nd/2020/123-nd-cp/art-10",
        Title = "E-invoice",
    });
    Assert.True(!string.IsNullOrEmpty(ann.Id), "CreateAnnotation id");
    await client.DeleteAnnotationAsync("01950000-0000-7000-8000-000000000020");
    var spec = await client.GetOpenApiSpecAsync();
    Assert.True(spec.GetProperty("ok").GetBoolean(), "GetOpenApiSpec");

    string[] expectedRoutes =
    [
        "GET /v1/law/catalog",
        "POST /v1/law/search",
        "GET /v1/law/article",
        "GET /v1/law/as-of",
        "POST /v1/law/effectiveness",
        "POST /v1/law/compare",
        "POST /v1/law/related",
        "POST /v1/law/recent-changes",
        "POST /v1/law/wiki/topics",
        "GET /v1/law/wiki/topics/hoa-don-dien-tu",
        "POST /v1/law/citations/verify",
        "POST /v1/law/compliance/obligations",
        "GET /v1/law/watch/subscriptions",
        "POST /v1/law/watch/subscriptions",
        "DELETE /v1/law/watch/subscriptions/01950000-0000-7000-8000-000000000010",
        "POST /v1/law/feedback",
        "GET /v1/law/annotations",
        "POST /v1/law/annotations",
        "DELETE /v1/law/annotations/01950000-0000-7000-8000-000000000020",
        "GET /v1/law/openapi.json",
    ];
    Assert.Equal(expectedRoutes.Length, captured.Count, "Captured REST route count");
    for (var i = 0; i < expectedRoutes.Length; i++)
    {
        Assert.Equal(expectedRoutes[i], $"{captured[i].Method} {captured[i].Path}", $"Route[{i}]");
        Assert.Equal("Bearer dos_sk_test_key", captured[i].GetHeader("Authorization"), $"Auth[{i}]");
    }

    Assert.True(captured[0].RawQuery.Contains("province=ho-chi-minh", StringComparison.Ordinal), "Catalog province query");
    Assert.True(captured[0].RawQuery.Contains("issuer=" + Uri.EscapeDataString("Bộ Tài chính & Thuế"), StringComparison.Ordinal), "Catalog issuer escaping");
    Assert.True(captured[1].BodyText.Contains("\"issuer\":\"Chính phủ\"", StringComparison.Ordinal), "SearchLaws trimmed issuer");
    Assert.True(captured[1].BodyText.Contains("\"search_in\":\"content\"", StringComparison.Ordinal), "SearchLaws search_in");
    Assert.True(captured[3].RawQuery.Contains("locale=en", StringComparison.Ordinal), "GetLawAsOf locale");
    Assert.True(captured[9].RawQuery.Contains("include_stale=true", StringComparison.Ordinal), "GetWikiTopicBySlug include_stale");
    Assert.False(captured[13].BodyText.Contains("tenant_org_id", StringComparison.Ordinal), "SubscribeChanges MUST NEVER send tenant_org_id");
}

static async Task TestRetriesErrorMappingAndCancellationAsync()
{
    var attempt = 0;
    await using var retryServer = new LoopbackHttpServer((_, _) =>
    {
        var n = Interlocked.Increment(ref attempt);
        if (n == 1)
        {
            return (429, "{\"error\":{\"type\":\"rate_limit_error\",\"code\":\"rate_limit_exceeded\",\"message\":\"Slow down\"}}", [("Retry-After", "0")]);
        }

        if (n == 2)
        {
            return (503, "{\"error\":{\"type\":\"server_error\",\"code\":\"INTERNAL_ERROR\",\"message\":\"Temporary outage\"}}", []);
        }

        return (200, "{\"query_as_of_date\":\"2026-12-12\",\"answer_mode\":\"knowledge\",\"confidence\":\"high\",\"evidence\":[],\"wiki_context\":[],\"warnings\":[]}", []);
    });

    using var retryClient = new DosLawClient("dos_sk_retry", new DosLawClientOptions
    {
        BaseUrl = retryServer.BaseUrl + "/v1/law",
        MaxRetries = 2,
        RetryBaseDelay = TimeSpan.FromMilliseconds(1),
        RetryMaxDelay = TimeSpan.FromMilliseconds(50),
    });
    var pack = await retryClient.SearchLawsAsync(new SearchLawsRequest { Query = "thuế" });
    Assert.Equal(ConfidenceLevel.High, pack.Confidence, "Retry outcome confidence");
    Assert.Equal(3, attempt, "Retry attempts count");

    // Retry-After > RetryMaxDelay fails immediately without sleeping/retrying
    var capCalls = 0;
    const string secretKey = "dos_sk_secret_never_leak";
    await using var capServer = new LoopbackHttpServer((_, _) =>
    {
        Interlocked.Increment(ref capCalls);
        return (
            429,
            "{\"error\":{\"type\":\"rate_limit_error\",\"code\":\"free_daily_limit_exceeded\",\"message\":\"Daily cap exceeded\"}}",
            [("Retry-After", "3600"), ("X-Request-Id", "req-gw-429")]);
    });

    using var capClient = new DosLawClient(secretKey, new DosLawClientOptions
    {
        BaseUrl = capServer.BaseUrl + "/v1/law",
        MaxRetries = 2,
        RetryBaseDelay = TimeSpan.FromMilliseconds(1),
        RetryMaxDelay = TimeSpan.FromSeconds(10),
    });
    var capEx = await Assert.ThrowsAsync<LawApiException>(() => capClient.SearchLawsAsync(new SearchLawsRequest { Query = "thuế" }));
    Assert.Equal(429, capEx.StatusCode, "Cap 429 status");
    Assert.Equal(TimeSpan.FromSeconds(3600), capEx.RetryAfter, "Cap RetryAfter");
    Assert.Equal("req-gw-429", capEx.RequestId, "Cap X-Request-Id");
    Assert.Equal(1, capCalls, "Retry-After > maxDelay must only call once");
    Assert.False(capEx.ToString().Contains(secretKey, StringComparison.Ordinal), "API key must never leak in exception");

    // Never retry mutating routes on 503
    var writeCalls = 0;
    await using var writeServer = new LoopbackHttpServer((_, _) =>
    {
        Interlocked.Increment(ref writeCalls);
        return (503, "{\"error\":{\"code\":\"INTERNAL_ERROR\",\"message\":\"Busy\"}}", []);
    });

    using var writeClient = new DosLawClient("dos_sk_write", new DosLawClientOptions
    {
        BaseUrl = writeServer.BaseUrl + "/v1/law",
        MaxRetries = 3,
        RetryBaseDelay = TimeSpan.FromMilliseconds(1),
        RetryMaxDelay = TimeSpan.FromMilliseconds(50),
    });

    await Assert.ThrowsAsync<LawApiException>(() => writeClient.SubscribeChangesAsync(new SubscribeChangesRequest { Domains = ["tax"], WebhookUrl = "https://example.com/hook" }));
    await Assert.ThrowsAsync<LawApiException>(() => writeClient.SubmitFeedbackAsync(new SubmitFeedbackRequest { Category = FeedbackCategory.TextError, Summary = "Test summary." }));
    await Assert.ThrowsAsync<LawApiException>(() => writeClient.CreateAnnotationAsync(new CreateAnnotationRequest { Kind = AnnotationKind.Bookmark, NodeUri = "vn/nd/2020/123-nd-cp/art-10", Title = "BM" }));
    Assert.Equal(3, writeCalls, "Mutating routes must never auto-retry");

    // CancellationToken cancels retry sleep promptly
    using var slowClient = new DosLawClient("dos_sk_ctx", new DosLawClientOptions
    {
        BaseUrl = writeServer.BaseUrl + "/v1/law",
        MaxRetries = 3,
        RetryBaseDelay = TimeSpan.FromSeconds(5),
        RetryMaxDelay = TimeSpan.FromSeconds(10),
    });
    using var cts = new CancellationTokenSource(TimeSpan.FromMilliseconds(25));
    await Assert.ThrowsAsync<TaskCanceledException>(() => slowClient.BrowseCatalogAsync(cancellationToken: cts.Token));

    // Error mapping (402, 403 AI_DISABLED) + Fixtures deserialization
    var enrichedPackJson = ReadFixture("tests/conformance/fixtures/evidence-pack.enriched.valid.json");
    var catalogJson = ReadFixture("tests/conformance/fixtures/browse-catalog.valid.json");
    await using var errServer = new LoopbackHttpServer((req, _) => req.Path switch
    {
        "/v1/law/annotations" => (402, "{\"error\":{\"type\":\"insufficient_quota\",\"code\":\"tier_entitlement_required\",\"message\":\"Requires Usage-Based Cloud or Enterprise.\"}}", [("X-Request-Id", "req-gw-402")]),
        "/v1/law/as-of" => (403, "{\"error\":{\"type\":\"permission_error\",\"code\":\"AI_DISABLED\",\"message\":\"AI synthesis disabled for tenant.\",\"request_id\":\"req_ai_disabled\"}}", []),
        "/v1/law/search" => (200, enrichedPackJson, []),
        "/v1/law/catalog" => (200, catalogJson, []),
        _ => (404, "{}", []),
    });

    using var errClient = new DosLawClient("dos_sk_test", new DosLawClientOptions
    {
        BaseUrl = errServer.BaseUrl + "/v1/law",
        MaxRetries = 0,
    });

    var ex402 = await Assert.ThrowsAsync<LawApiException>(() => errClient.ListAnnotationsAsync());
    Assert.Equal(402, ex402.StatusCode, "402 status");
    Assert.Equal(GatewayErrorType.InsufficientQuota, ex402.ErrorType, "402 error type");
    Assert.Equal("tier_entitlement_required", ex402.Code, "402 code");
    Assert.Equal("req-gw-402", ex402.RequestId, "402 request_id");

    var ex403 = await Assert.ThrowsAsync<LawApiException>(() => errClient.GetLawAsOfAsync(new GetLawAsOfRequest
    {
        DocUri = "vn/nd/2020/123-nd-cp",
        AsOfDate = "2025-12-31",
        Locale = LegalLocale.En,
    }));
    Assert.Equal(403, ex403.StatusCode, "403 status");
    Assert.Equal(LawErrorCode.AiDisabled, ex403.Code, "403 AI_DISABLED");
    Assert.Equal("req_ai_disabled", ex403.RequestId, "403 request_id");

    var enrichedPack = await errClient.SearchLawsAsync(new SearchLawsRequest { Query = "hóa đơn" });
    Assert.Equal(3, enrichedPack.Evidence.Count, "Enriched evidence count");
    Assert.Equal(2, enrichedPack.Evidence[0].Highlights?.Count ?? 0, "Highlights count");
    Assert.Equal(DocumentJurisdictionScope.Provincial, enrichedPack.Evidence[2].JurisdictionScope, "Provincial scope");
    Assert.Equal("ha-noi", enrichedPack.Evidence[2].ProvinceCode, "Provincial code");

    var catalog = await errClient.BrowseCatalogAsync();
    Assert.Equal(3, catalog.Items.Count, "Catalog items count");
    Assert.Equal(3, catalog.Facets.TotalDocuments, "Catalog total_documents");
    Assert.Equal(2, catalog.Facets.CountsByScope?.Count ?? 0, "Catalog counts_by_scope");
    Assert.Equal(1, catalog.Facets.CountsByProvince?.Count ?? 0, "Catalog counts_by_province");
}

static async Task TestMcpHandshakeSseRetriesAnd11ToolsAsync()
{
    Assert.Throws<ArgumentException>(() => new DosLawMcpClient(""));
    Assert.Throws<ArgumentException>(() => new DosLawMcpClient("dos_sk_test", new DosLawMcpClientOptions { Endpoint = "http://api.dos.ai/mcp/law" }));
    using (var okLoop = new DosLawMcpClient("dos_sk_test", new DosLawMcpClientOptions { Endpoint = "http://127.0.0.1:8787/mcp" })) { }
    using (var okHttps = new DosLawMcpClient("dos_sk_test", new DosLawMcpClientOptions { Endpoint = "https://api.dos.ai/mcp/law" })) { }

    // 1. Handshake & Ping
    var handshakeReqs = new List<CapturedServerRequest>();
    await using (var srv = new LoopbackHttpServer((req, _) =>
    {
        handshakeReqs.Add(req);
        using var doc = JsonDocument.Parse(req.BodyText);
        var method = doc.RootElement.GetProperty("method").GetString();
        if (method == "initialize")
        {
            var id = doc.RootElement.GetProperty("id").GetInt64();
            var body = JsonSerializer.Serialize(new
            {
                jsonrpc = "2.0",
                id,
                result = new
                {
                    protocolVersion = LawConstants.McpProtocolVersion,
                    capabilities = new { tools = new { listChanged = false } },
                    serverInfo = new { name = "dos-luat-mock", version = "1.0.0" },
                },
            });
            return (200, body, [("Mcp-Session-Id", "sess-dotnet-001")]);
        }

        if (method == "notifications/initialized")
        {
            return (202, string.Empty, []);
        }

        if (method == "ping")
        {
            var id = doc.RootElement.GetProperty("id").GetInt64();
            return (200, $"{{\"jsonrpc\":\"2.0\",\"id\":{id},\"result\":{{}}}}", []);
        }

        return (404, "{}", []);
    }))
    {
        using var mcp = new DosLawMcpClient("dos_sk_test", new DosLawMcpClientOptions { Endpoint = srv.BaseUrl });
        var init = await mcp.InitializeAsync();
        Assert.Equal(LawConstants.McpProtocolVersion, init.ProtocolVersion, "MCP ProtocolVersion");
        Assert.Equal("sess-dotnet-001", mcp.SessionId, "MCP SessionId");
        await mcp.PingAsync();

        Assert.Equal(3, handshakeReqs.Count, "3 handshake+ping requests");
        Assert.Equal(LawConstants.McpProtocolVersion, handshakeReqs[0].GetHeader("MCP-Protocol-Version"), "MCP-Protocol-Version");
        Assert.Equal("Bearer dos_sk_test", handshakeReqs[0].GetHeader("Authorization"), "Auth");
        Assert.False(handshakeReqs[1].BodyText.Contains("\"id\"", StringComparison.Ordinal), "notifications/initialized must omit id");
        Assert.Equal("sess-dotnet-001", handshakeReqs[1].GetHeader("Mcp-Session-Id"), "SessionId on notification");
        Assert.Equal("sess-dotnet-001", handshakeReqs[2].GetHeader("Mcp-Session-Id"), "SessionId on ping");
    }

    // 2. SSE parsing including >70KB payload, server notifications, and JSON-RPC id matching
    var largeDesc = string.Concat(Enumerable.Repeat("Điều 10 Hóa đơn điện tử ", 3500));
    var sseBody = string.Join("\n",
    [
        "event: message",
        "data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\",\"params\":{\"progress\":50}}",
        "",
        "event: progress",
        "data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"tools\":[{\"name\":\"placeholder\"}]}}",
        "",
        "event: message",
        $"data: {{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{{\"tools\":[{{\"name\":\"search_laws\",\"description\":{JsonSerializer.Serialize(largeDesc)}}}]}}}}",
        "",
        "event: message",
        "data: {\"jsonrpc\":\"2.0\",\"id\":999,\"result\":{\"tools\":[{\"name\":\"wrong_id\"}]}}",
        "",
        "event: message",
        "data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/tools/list_changed\"}",
        "",
        "data: [DONE]",
        "",
    ]);
    await using (var sseSrv = new LoopbackHttpServer((_, _) => (200, sseBody, [("Content-Type", "text/event-stream")])))
    {
        using var mcp = new DosLawMcpClient("dos_sk_test", new DosLawMcpClientOptions { Endpoint = sseSrv.BaseUrl });
        var tools = await mcp.ListToolsAsync();
        Assert.Equal(1, tools.Tools.Count, "SSE tools count");
        Assert.Equal("search_laws", tools.Tools[0].Name, "SSE tool name");
        Assert.Equal(largeDesc.Length, tools.Tools[0].Description?.Length ?? 0, "SSE large payload preserved");
    }

    // 2b. MCP null result rejection & DI HttpClient non-disposal
    await using (var nullMcpSrv = new LoopbackHttpServer((_, _) => (200, "{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":null}", [])))
    {
        using var optsOnlyMcp = new DosLawMcpClient(new DosLawMcpClientOptions
        {
            ApiKey = "dos_sk_test",
            Endpoint = nullMcpSrv.BaseUrl,
        });
        await Assert.ThrowsAsync<JsonException>(() => optsOnlyMcp.ListToolsAsync());

        using var sharedHttp = new HttpClient();
        var diMcp = new DosLawMcpClient(sharedHttp, new DosLawMcpClientOptions
        {
            ApiKey = "dos_sk_test",
            Endpoint = nullMcpSrv.BaseUrl,
        });
        diMcp.Dispose();
        await Assert.ThrowsAsync<ObjectDisposedException>(() => diMcp.PingAsync());
        using var checkResp = await sharedHttp.GetAsync(nullMcpSrv.BaseUrl);
        Assert.Equal(HttpStatusCode.OK, checkResp.StatusCode, "External HttpClient survives DosLawMcpClient.Dispose()");
    }

    // 3. Retries, JSON-RPC errors, non-retryable subscribe_changes, and all 11 concurrent tool calls
    var readAttempts = 0;
    var writeAttempts = 0;
    var seenTools = new ConcurrentDictionary<string, JsonElement>(StringComparer.Ordinal);
    await using var toolsSrv = new LoopbackHttpServer((req, _) =>
    {
        using var doc = JsonDocument.Parse(req.BodyText);
        var id = doc.RootElement.GetProperty("id").GetInt64();
        var method = doc.RootElement.GetProperty("method").GetString();

        if (method == "tools/list")
        {
            if (Interlocked.Increment(ref readAttempts) == 1)
            {
                return (503, "temporarily unavailable", []);
            }

            return (200, $"{{\"jsonrpc\":\"2.0\",\"id\":{id},\"result\":{{\"tools\":[{{\"name\":\"search_laws\"}}]}}}}", []);
        }

        if (method == "tools/call")
        {
            var prm = doc.RootElement.GetProperty("params");
            var toolName = prm.GetProperty("name").GetString()!;
            var argsElem = prm.GetProperty("arguments").Clone();

            if (toolName == "unknown_tool")
            {
                return (400, $"{{\"jsonrpc\":\"2.0\",\"id\":{id},\"error\":{{\"code\":-32602,\"message\":\"Unknown MCP tool\"}}}}", []);
            }

            if (toolName == "subscribe_changes" && Interlocked.Increment(ref writeAttempts) == 1)
            {
                return (503, "busy", []);
            }

            seenTools[toolName] = argsElem;
            var resBody = JsonSerializer.Serialize(new
            {
                jsonrpc = "2.0",
                id,
                result = new
                {
                    content = new[] { new { type = "text", text = "{}" } },
                    structuredContent = new { ok = true, tool = toolName },
                    isError = false,
                },
            });
            return (200, resBody, []);
        }

        return (404, "{}", []);
    });

    using var mcpClient = new DosLawMcpClient("dos_sk_test", new DosLawMcpClientOptions
    {
        Endpoint = toolsSrv.BaseUrl,
        MaxRetries = 2,
        RetryBaseDelay = TimeSpan.FromMilliseconds(1),
        RetryMaxDelay = TimeSpan.FromMilliseconds(50),
    });

    var listed = await mcpClient.ListToolsAsync();
    Assert.Equal(1, listed.Tools.Count, "ListTools after 503 retry");
    Assert.Equal(2, readAttempts, "ListTools attempt count");

    var mcpEx = await Assert.ThrowsAsync<LawMcpException>(() => mcpClient.CallToolAsync("unknown_tool"));
    Assert.Equal(-32602, mcpEx.Code, "MCP JSON-RPC error code");

    await Assert.ThrowsAsync<LawApiException>(() => mcpClient.SubscribeChangesAsync(new SubscribeChangesRequest
    {
        Domains = ["tax"],
        WebhookUrl = "https://example.com/hook",
    }));
    Assert.Equal(1, writeAttempts, "subscribe_changes must never auto-retry");

    await Assert.ThrowsAsync<ArgumentException>(() => mcpClient.SearchLawsAsync(new SearchLawsRequest
    {
        Query = "thuế",
        Scope = JurisdictionScope.Central,
        Province = "ha-noi",
    }));

    Task[] concurrentCalls =
    [
        mcpClient.SearchLawsAsync(new SearchLawsRequest { Query = "hóa đơn", DocType = CatalogDocTypeInput.Nd, SearchIn = SearchInScope.Content }),
        mcpClient.GetArticleAsync(new GetArticleRequest { NodeUri = "vn/nd/2020/123-nd-cp/art-10" }),
        mcpClient.GetLawAsOfAsync(new GetLawAsOfRequest { DocUri = "vn/nd/2020/123-nd-cp", AsOfDate = "2025-12-31", Locale = LegalLocale.En }),
        Task.Run(async () =>
        {
            var r = await mcpClient.CheckEffectivenessAsync(new CheckEffectivenessRequest { DocUriOrNodeUri = "vn/nd/2020/123-nd-cp", AsOfDate = "2025-12-31" });
            var parsed = r.DeserializeStructured<Dictionary<string, JsonElement>>();
            Assert.True(parsed["ok"].GetBoolean(), "DeserializeStructured");
        }),
        mcpClient.CompareVersionsAsync(new CompareVersionsRequest { NodeUri = "vn/nd/2020/123-nd-cp/art-10", DateA = "2025-01-01", DateB = "2026-07-01" }),
        mcpClient.GetRelatedLawsAsync(new GetRelatedLawsRequest { DocUri = "vn/nd/2020/123-nd-cp", Depth = 2 }),
        mcpClient.GetRecentChangesAsync(new GetRecentChangesRequest { SinceDate = "2026-01-01", Domains = ["tax"] }),
        mcpClient.GetWikiTopicAsync(new GetWikiTopicRequest { SlugOrQuery = "hoa-don-dien-tu" }),
        mcpClient.VerifyCitationAsync(new VerifyCitationRequest { ClaimText = "claim", CitedDocNumber = "123/2020/ND-CP" }),
        mcpClient.CheckObligationsAsync(new CheckObligationsRequest { EntityProfile = new EntityProfile { EntityType = EntityType.Sme }, PeriodYM = "2026-07" }),
    ];
    await Task.WhenAll(concurrentCalls);

    Assert.Equal(10, seenTools.Count, "10 concurrent tool helpers invoked");
    Assert.Equal("en", seenTools["get_law_as_of"].GetProperty("locale").GetString(), "get_law_as_of locale=en");
}

static string ReadFixture(string repoRelativePath)
{
    var dir = new DirectoryInfo(Directory.GetCurrentDirectory());
    while (dir is not null)
    {
        var candidate = Path.Combine(dir.FullName, repoRelativePath);
        if (File.Exists(candidate))
        {
            return File.ReadAllText(candidate, Encoding.UTF8);
        }

        dir = dir.Parent;
    }

    dir = new DirectoryInfo(AppContext.BaseDirectory);
    while (dir is not null)
    {
        var candidate = Path.Combine(dir.FullName, repoRelativePath);
        if (File.Exists(candidate))
        {
            return File.ReadAllText(candidate, Encoding.UTF8);
        }

        dir = dir.Parent;
    }

    throw new FileNotFoundException($"Could not locate fixture '{repoRelativePath}' from current or base directory.");
}

internal sealed class TestRunner
{
    private int _passed;
    private int _failed;

    public void Run(string name, Action test)
    {
        try
        {
            test();
            _passed++;
            Console.WriteLine($"PASS  {name}");
        }
        catch (Exception ex)
        {
            _failed++;
            Console.Error.WriteLine($"FAIL  {name}: {ex.Message}");
        }
    }

    public async Task RunAsync(string name, Func<Task> test)
    {
        try
        {
            await test();
            _passed++;
            Console.WriteLine($"PASS  {name}");
        }
        catch (Exception ex)
        {
            _failed++;
            Console.Error.WriteLine($"FAIL  {name}: {ex.Message}");
        }
    }

    public int Summarize()
    {
        Console.WriteLine($"Summary: {_passed} passed, {_failed} failed.");
        return _failed == 0 ? 0 : 1;
    }
}

internal static class Assert
{
    public static void True(bool condition, string message)
    {
        if (!condition)
        {
            throw new InvalidOperationException(message);
        }
    }

    public static void False(bool condition, string message)
    {
        if (condition)
        {
            throw new InvalidOperationException(message);
        }
    }

    public static void Equal<T>(T expected, T actual, string message)
    {
        if (!EqualityComparer<T>.Default.Equals(expected, actual))
        {
            throw new InvalidOperationException($"{message}: expected '{expected}', got '{actual}'");
        }
    }

    public static TException Throws<TException>(Action action) where TException : Exception
    {
        try
        {
            action();
        }
        catch (TException ex)
        {
            return ex;
        }
        catch (Exception ex)
        {
            throw new InvalidOperationException($"Expected {typeof(TException).Name}, got {ex.GetType().Name}: {ex.Message}");
        }

        throw new InvalidOperationException($"Expected {typeof(TException).Name}, but no exception was thrown.");
    }

    public static async Task<TException> ThrowsAsync<TException>(Func<Task> action) where TException : Exception
    {
        try
        {
            await action();
        }
        catch (TException ex)
        {
            return ex;
        }
        catch (Exception ex)
        {
            throw new InvalidOperationException($"Expected {typeof(TException).Name}, got {ex.GetType().Name}: {ex.Message}");
        }

        throw new InvalidOperationException($"Expected {typeof(TException).Name}, but no exception was thrown.");
    }
}

internal sealed class StubMessageHandler : HttpMessageHandler
{
    private readonly Func<HttpRequestMessage, HttpResponseMessage> _responder;

    public StubMessageHandler(Func<HttpRequestMessage, HttpResponseMessage> responder)
    {
        _responder = responder;
    }

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
        Task.FromResult(_responder(request));

    public static HttpResponseMessage JsonResponse(int statusCode, string json)
    {
        var resp = new HttpResponseMessage((HttpStatusCode)statusCode)
        {
            Content = new StringContent(json, Encoding.UTF8, "application/json"),
        };
        return resp;
    }
}

internal sealed record CapturedServerRequest(
    string Method,
    string Path,
    string RawQuery,
    Dictionary<string, string> Headers,
    byte[] BodyBytes,
    string BodyText)
{
    public string GetHeader(string name) =>
        Headers.TryGetValue(name, out var val) ? val : string.Empty;
}

internal sealed class LoopbackHttpServer : IAsyncDisposable
{
    private readonly TcpListener _listener;
    private readonly CancellationTokenSource _cts = new();
    private readonly Task _acceptLoop;
    private readonly Func<CapturedServerRequest, CancellationToken, (int Status, string Body, (string Key, string Value)[] Headers)> _handler;

    public string BaseUrl { get; }

    public LoopbackHttpServer(
        Func<CapturedServerRequest, CancellationToken, (int Status, string Body, (string Key, string Value)[] Headers)> handler)
    {
        _handler = handler;
        _listener = new TcpListener(IPAddress.Loopback, 0);
        _listener.Start();
        var port = ((IPEndPoint)_listener.LocalEndpoint).Port;
        BaseUrl = $"http://127.0.0.1:{port}";
        _acceptLoop = Task.Run(() => AcceptLoopAsync(_cts.Token));
    }

    private async Task AcceptLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            TcpClient client;
            try
            {
                client = await _listener.AcceptTcpClientAsync(ct);
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (ObjectDisposedException)
            {
                break;
            }

            _ = Task.Run(() => HandleClientAsync(client, ct), ct);
        }
    }

    private async Task HandleClientAsync(TcpClient client, CancellationToken ct)
    {
        using (client)
        await using (var stream = client.GetStream())
        {
            var req = await ReadHttpRequestAsync(stream, ct);
            if (req is null)
            {
                return;
            }

            var (status, body, extraHeaders) = _handler(req, ct);
            var bodyBytes = Encoding.UTF8.GetBytes(body);
            var sb = new StringBuilder();
            sb.Append($"HTTP/1.1 {status} {ReasonPhrase(status)}\r\n");

            var hasContentType = extraHeaders.Any(h => string.Equals(h.Key, "Content-Type", StringComparison.OrdinalIgnoreCase));
            if (!hasContentType)
            {
                sb.Append("Content-Type: application/json; charset=utf-8\r\n");
            }

            sb.Append($"Content-Length: {bodyBytes.Length}\r\n");
            sb.Append("Connection: close\r\n");
            foreach (var (k, v) in extraHeaders)
            {
                sb.Append($"{k}: {v}\r\n");
            }

            sb.Append("\r\n");

            var headerBytes = Encoding.ASCII.GetBytes(sb.ToString());
            await stream.WriteAsync(headerBytes, ct);
            if (bodyBytes.Length > 0)
            {
                await stream.WriteAsync(bodyBytes, ct);
            }

            await stream.FlushAsync(ct);
        }
    }

    private static async Task<CapturedServerRequest?> ReadHttpRequestAsync(NetworkStream stream, CancellationToken ct)
    {
        var buffer = new byte[8192];
        using var ms = new MemoryStream();
        var headerEnd = -1;

        while (headerEnd < 0)
        {
            var read = await stream.ReadAsync(buffer, ct);
            if (read == 0)
            {
                return null;
            }

            ms.Write(buffer, 0, read);
            headerEnd = FindHeaderEnd(ms.GetBuffer(), (int)ms.Length);
        }

        var allBytes = ms.GetBuffer();
        var headerText = Encoding.ASCII.GetString(allBytes, 0, headerEnd);
        var lines = headerText.Split("\r\n");
        var requestParts = lines[0].Split(' ');
        var method = requestParts[0];
        var rawTarget = requestParts[1];
        var qIdx = rawTarget.IndexOf('?');
        var path = qIdx >= 0 ? rawTarget[..qIdx] : rawTarget;
        var rawQuery = qIdx >= 0 ? rawTarget[qIdx..] : string.Empty;

        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (var i = 1; i < lines.Length; i++)
        {
            var colon = lines[i].IndexOf(':');
            if (colon > 0)
            {
                var k = lines[i][..colon].Trim();
                var v = lines[i][(colon + 1)..].Trim();
                headers[k] = headers.TryGetValue(k, out var existing) ? $"{existing},{v}" : v;
            }
        }

        var contentLength = 0;
        if (headers.TryGetValue("Content-Length", out var clStr))
        {
            int.TryParse(clStr, NumberStyles.None, CultureInfo.InvariantCulture, out contentLength);
        }

        var bodyStart = headerEnd + 4;
        var bodySoFar = (int)ms.Length - bodyStart;
        var bodyBytes = new byte[contentLength];
        if (contentLength > 0)
        {
            var copyLen = Math.Min(bodySoFar, contentLength);
            Buffer.BlockCopy(allBytes, bodyStart, bodyBytes, 0, copyLen);
            var offset = copyLen;
            while (offset < contentLength)
            {
                var read = await stream.ReadAsync(bodyBytes.AsMemory(offset, contentLength - offset), ct);
                if (read == 0)
                {
                    break;
                }

                offset += read;
            }
        }

        return new CapturedServerRequest(
            Method: method,
            Path: path,
            RawQuery: rawQuery,
            Headers: headers,
            BodyBytes: bodyBytes,
            BodyText: Encoding.UTF8.GetString(bodyBytes));
    }

    private static int FindHeaderEnd(byte[] buffer, int length) =>
        buffer.AsSpan(0, length).IndexOf("\r\n\r\n"u8);

    private static string ReasonPhrase(int status) => status switch
    {
        200 => "OK",
        201 => "Created",
        202 => "Accepted",
        400 => "Bad Request",
        401 => "Unauthorized",
        402 => "Payment Required",
        403 => "Forbidden",
        404 => "Not Found",
        429 => "Too Many Requests",
        503 => "Service Unavailable",
        _ => "Status",
    };

    public async ValueTask DisposeAsync()
    {
        _cts.Cancel();
        _listener.Stop();
        try
        {
            await _acceptLoop;
        }
        catch
        {
            // Ignore shutdown exceptions.
        }

        _cts.Dispose();
    }
}
