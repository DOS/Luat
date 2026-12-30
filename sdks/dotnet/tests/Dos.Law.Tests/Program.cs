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
runner.Run("TestTaxCodeValidatorStrictAscii", TestTaxCodeValidatorStrictAscii);
runner.RunAsync("TestWebhookVerifierAndFixturesAsync", TestWebhookVerifierAndFixturesAsync).GetAwaiter().GetResult();
runner.RunAsync("TestClientValidationAndBaseUrlAsync", TestClientValidationAndBaseUrlAsync).GetAwaiter().GetResult();
runner.RunAsync("TestAll20RestEndpointsLoopbackAsync", TestAll20RestEndpointsLoopbackAsync).GetAwaiter().GetResult();
runner.RunAsync("TestBusinessRiskRestEndpointsAndValidationAsync", TestBusinessRiskRestEndpointsAndValidationAsync).GetAwaiter().GetResult();
runner.RunAsync("TestRetriesErrorMappingAndCancellationAsync", TestRetriesErrorMappingAndCancellationAsync).GetAwaiter().GetResult();
runner.RunAsync("TestMcpHandshakeSseRetriesAnd11ToolsAsync", TestMcpHandshakeSseRetriesAnd11ToolsAsync).GetAwaiter().GetResult();
runner.RunAsync("TestBusinessRiskMcpToolsAsync", TestBusinessRiskMcpToolsAsync).GetAwaiter().GetResult();
runner.RunAsync("TestCompareWordDiffFlexibleWatchAndBusinessRiskWebhooksAsync", TestCompareWordDiffFlexibleWatchAndBusinessRiskWebhooksAsync).GetAwaiter().GetResult();
runner.RunAsync("TestRegulatoryImpactRestMcpAndValidationAsync", TestRegulatoryImpactRestMcpAndValidationAsync).GetAwaiter().GetResult();
runner.RunAsync("TestCaseLawRestMcpAndValidationAsync", TestCaseLawRestMcpAndValidationAsync).GetAwaiter().GetResult();
runner.RunAsync("TestTemplatesRestMcpAndValidationAsync", TestTemplatesRestMcpAndValidationAsync).GetAwaiter().GetResult();
runner.RunAsync("TestCatalogQueryAndDegradedFlagAsync", TestCatalogQueryAndDegradedFlagAsync).GetAwaiter().GetResult();
runner.RunAsync("TestHsTariffRestMcpAndValidationAsync", TestHsTariffRestMcpAndValidationAsync).GetAwaiter().GetResult();
runner.RunAsync("TestProceduresRestMcpAndValidationAsync", TestProceduresRestMcpAndValidationAsync).GetAwaiter().GetResult();

return runner.Summarize();

static void TestConstantsAndParityLists()
{
    Assert.Equal("0.56.0", LawConstants.SdkVersion, "SdkVersion");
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

    Assert.Equal(7, LawConstants.WebhookEventTypes.Count, "WebhookEventTypes count");
    Assert.True(LawConstants.WebhookEventTypes.Contains(WebhookEventType.BusinessRiskDetected), "BusinessRiskDetected");
    Assert.True(LawConstants.WebhookEventTypes.Contains(WebhookEventType.BusinessStatusChanged), "BusinessStatusChanged");
    Assert.Equal(12, LawConstants.BusinessRiskNoticeTypes.Count, "BusinessRiskNoticeTypes count");
    Assert.Equal(3, LawConstants.InvoiceTypes.Count, "InvoiceTypes count");
    Assert.Equal(3, LawConstants.WatchSubscriptionScopes.Count, "WatchSubscriptionScopes count");
    Assert.Equal(2, LawConstants.WatchDeliveryModes.Count, "WatchDeliveryModes count");
    Assert.True(
        LawConstants.RegulatoryImpactLevels.SequenceEqual(["none", "low", "medium", "high", "critical"]),
        "RegulatoryImpactLevels order");
    Assert.True(
        LawConstants.RegulatoryImpactBases.SequenceEqual(["mapped_obligations", "unmapped_text_change", "no_change"]),
        "RegulatoryImpactBases order");
    Assert.Equal(7, LawConstants.EntityTypes.Count, "EntityTypes count");
    Assert.Equal(3, LawConstants.TaxMethods.Count, "TaxMethods count");
}

static void TestTaxCodeValidatorStrictAscii()
{
    Assert.True(TaxCodeValidator.IsValidTaxCode("0101234567"), "10-digit enterprise");
    Assert.True(TaxCodeValidator.IsValidTaxCode("0101234567-001"), "10-3 branch");
    Assert.True(TaxCodeValidator.IsValidTaxCode("079090001234"), "12-digit CCCD HKD");

    Assert.Equal(BusinessEntityKind.Enterprise, TaxCodeValidator.ClassifyTaxCodeKind("0101234567"), "Classify enterprise");
    Assert.Equal(BusinessEntityKind.Branch, TaxCodeValidator.ClassifyTaxCodeKind("0101234567-001"), "Classify branch");
    Assert.Equal(BusinessEntityKind.Household, TaxCodeValidator.ClassifyTaxCodeKind("079090001234"), "Classify household");

    string?[] invalidCodes =
    [
        null,
        "",
        "   ",
        "010123456",
        "01012345678",
        "0101234567890",
        "0101234567-01",
        "0101234567-0001",
        "0101234567-",
        "0101234567\n",
        "\n0101234567",
        " 0101234567",
        "0101234567 ",
        "010123456A",
        "01012345\u0666\u0667",
        "01012345\uff16\uff17",
        "\u0966101234567",
        "0101234567-\u0660\u0660\u0661",
    ];

    foreach (var bad in invalidCodes)
    {
        Assert.False(TaxCodeValidator.IsValidTaxCode(bad), $"IsValidTaxCode should reject '{bad}'");
        Assert.Throws<ArgumentException>(() => TaxCodeValidator.ValidateTaxCode(bad));
        Assert.Throws<ArgumentException>(() => TaxCodeValidator.ClassifyTaxCodeKind(bad!));
    }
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

    // Golden VBHN consolidated legal document reference vectors (#11148)
    (string? DocUri, string? DocNumber, bool Expected, string Label)[] vbhnVectors =
    [
        ("vn/vbhn/2026/03-vbhn-btc", null, true, "canonical vbhn doc URI"),
        ("vn/vbhn/2026/03-vbhn-btc/art-4", null, true, "canonical vbhn node URI"),
        ("VN/VBHN/2026/03-VBHN-BTC", null, true, "uppercase vbhn URI prefix"),
        ("  vn/vbhn/2026/03-vbhn-btc  ", null, true, "trimmed vbhn URI"),
        ("vn/nd/2025/181-nd-cp", "03/VBHN-BTC", true, "non-vbhn URI with VBHN doc number"),
        ("not-a-uri", "03/VBHN-BTC", true, "malformed URI falls back to doc number"),
        (null, "03/VBHN-BTC", true, "slash-hyphen VBHN doc number"),
        (null, "VBHN", true, "bare uppercase VBHN"),
        (null, "vbhn", true, "bare lowercase vbhn"),
        (null, "03 VBHN BTC", true, "space-delimited VBHN"),
        (null, "03\u00A0VBHN\u00A0BTC", true, "NBSP-delimited VBHN"),
        (null, "12-vbhn-2026", true, "hyphen-delimited vbhn"),
        (null, "VBHN/03", true, "leading VBHN slash"),
        (null, "03/vbhn", true, "trailing vbhn slash"),
        ("vn/nd/2026/144-nd-cp", "144/2026/NĐ-CP", false, "operative amending decree"),
        ("vn/nd/2026/144-nd-cp", null, false, "non-vbhn URI only"),
        (null, "03/VBHN2026-BTC", false, "vbhn attached to digits"),
        (null, "myvbhn", false, "vbhn substring inside word"),
        (null, "03_VBHN_BTC", false, "underscore-delimited VBHN"),
        (null, null, false, "both null"),
        ("   ", "   ", false, "both whitespace"),
    ];
    foreach (var v in vbhnVectors)
    {
        Assert.Equal(
            v.Expected,
            CanonicalUri.IsConsolidatedLegalDocRef(v.DocUri, v.DocNumber),
            $"IsConsolidatedLegalDocRef ({v.Label})");
    }
    Assert.False(CanonicalUri.IsConsolidatedLegalDocRef(), "IsConsolidatedLegalDocRef default args");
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

static async Task TestBusinessRiskRestEndpointsAndValidationAsync()
{
    const string subId = "01950000-0000-7000-8000-000000000101";
    const string itemId = "01950000-0000-7000-8000-000000000102";
    const string recordId = "01950000-0000-7000-8000-000000000103";
    const string corrId = "01950000-0000-7000-8000-000000000104";

    var requests = new ConcurrentQueue<CapturedServerRequest>();
    var addAttempts = 0;
    var corrAttempts = 0;

    await using var server = new LoopbackHttpServer((req, _) =>
    {
        requests.Enqueue(req);

        return (req.Method, req.Path) switch
        {
            ("GET", "/v1/law/entitlements") => (200, """
                {"tier":"enterprise","watchlist_plan":"business","watchlist_max_msts":200,"can_write":true}
                """, []),
            ("POST", "/v1/law/risk/lookup") => (200, $$"""
                {
                  "tax_code": "0101234567",
                  "evaluated_at": "2026-12-17T08:00:00Z",
                  "entity_profile": {
                    "entity_kind": "enterprise",
                    "official_name": "CONG TY TNHH DEMO",
                    "official_address": "Ha Noi",
                    "tax_department": "Cuc Thue TP Ha Noi",
                    "tax_status_code": "00",
                    "tax_status_verbatim": "NNT dang hoat dong",
                    "primary_industry": {"code": "6201", "name": "Lap trinh may vi tinh"},
                    "industries": [{"code": "6201", "name": "Lap trinh may vi tinh"}],
                    "provider": "casso_idkit",
                    "degraded": false,
                    "fetched_at": "2026-12-17T07:59:00Z"
                  },
                  "overall_status": "no_adverse_record",
                  "confirmed_signals": [],
                  "upcoming_notices": [],
                  "fuzzy_candidates": [],
                  "official_deep_links": {
                    "gdt_taxpayer_lookup": "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
                    "gdt_invoice_risk_lookup": "https://tracuuhoadon.gdt.gov.vn/",
                    "gdt_public_disclosure": "https://congkhaithongtin.gdt.gov.vn/",
                    "moj_secured_transactions": "https://dktructuyen.moj.gov.vn/",
                    "procurement_violators": "https://muasamcong.mof.gov.vn/",
                    "court_judgments_search": "https://congbobanan.toaan.gov.vn/"
                  },
                  "coverage_disclaimers": ["Verify directly on official portals."]
                }
                """, []),
            ("POST", "/v1/law/risk/invoice-check") => (200, $$"""
                {
                  "tax_code": "0101234567",
                  "invoice_date": "2025-08-15",
                  "temporal_verdict": "no_notice_recorded_verify_directly",
                  "applicable_regime": {
                    "regime_label": "Law 48/2024/QH15 (>= 2025-07-01)",
                    "gate4_approved": true,
                    "cashless_threshold_vnd": 5000000,
                    "cashless_proof_required": "mandatory"
                  },
                  "earliest_subsequent_adverse_notice_date": null,
                  "triggering_notices": [],
                  "statutory_citations": [
                    {"node_uri": "vn/luat/2024/48-2024-qh15/art-14", "doc_number": "48/2024/QH15", "heading": "Dieu 14"}
                  ],
                  "explanatory_dossier_checklist": [
                    {"item_code": "BANK_SLIP", "title_vi": "Chung tu thanh toan khong dung tien mat", "required_level": "mandatory", "notes_vi": "Bat buoc tu 5 trieu VND"}
                  ],
                  "warnings": [],
                  "business_risk_summary": {
                    "tax_code": "0101234567",
                    "evaluated_at": "2026-12-17T08:00:00Z",
                    "entity_profile": {
                      "entity_kind": "enterprise",
                      "official_name": "CONG TY TNHH DEMO",
                      "official_address": "Ha Noi",
                      "tax_department": "Cuc Thue TP Ha Noi",
                      "tax_status_code": "00",
                      "tax_status_verbatim": "NNT dang hoat dong",
                      "primary_industry": null,
                      "industries": [],
                      "provider": "casso_idkit",
                      "degraded": false,
                      "fetched_at": "2026-12-17T07:59:00Z"
                    },
                    "overall_status": "no_adverse_record",
                    "confirmed_signals": [],
                    "fuzzy_candidates": [],
                    "official_deep_links": {
                      "gdt_taxpayer_lookup": "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
                      "gdt_invoice_risk_lookup": "https://tracuuhoadon.gdt.gov.vn/",
                      "gdt_public_disclosure": "https://congkhaithongtin.gdt.gov.vn/",
                      "moj_secured_transactions": "https://dktructuyen.moj.gov.vn/",
                      "procurement_violators": "https://muasamcong.mof.gov.vn/",
                      "court_judgments_search": "https://congbobanan.toaan.gov.vn/"
                    },
                    "coverage_disclaimers": ["Verify directly on official portals."]
                  }
                }
                """, []),
            ("GET", "/v1/law/risk/watchlist") => (200, $$"""
                {
                  "subscription_id": "{{subId}}",
                  "items": [
                    {
                      "item_id": "{{itemId}}",
                      "subscription_id": "{{subId}}",
                      "tax_code": "0101234567",
                      "label": "Vendor A",
                      "last_tax_status_code": "00",
                      "last_active_risk_count": 0,
                      "last_risk_digest": "sha256:abc",
                      "last_checked_at": "2026-12-17T06:00:00Z",
                      "created_at": "2026-12-01T00:00:00Z",
                      "updated_at": "2026-12-17T06:00:00Z"
                    }
                  ],
                  "total": 1,
                  "watchlist_plan": "business",
                  "watchlist_max_msts": 200,
                  "sweep_cadence": "daily"
                }
                """, []),
            ("POST", "/v1/law/risk/watchlist") => Interlocked.Increment(ref addAttempts) == 1
                ? (201, $$"""
                    {
                      "subscription_id": "{{subId}}",
                      "added": [
                        {
                          "item_id": "{{itemId}}",
                          "subscription_id": "{{subId}}",
                          "tax_code": "0101234567",
                          "label": "Vendor A",
                          "last_tax_status_code": null,
                          "last_active_risk_count": 0,
                          "last_risk_digest": null,
                          "last_checked_at": null,
                          "created_at": "2026-12-17T08:00:00Z",
                          "updated_at": "2026-12-17T08:00:00Z"
                        }
                      ],
                      "skipped_duplicates": [],
                      "total_watched": 1,
                      "watchlist_max_msts": 200
                    }
                    """, [])
                : (503, """{"error":{"code":"INTERNAL_ERROR","message":"busy"}}""", []),
            ("DELETE", $"/v1/law/risk/watchlist/{itemId}") => (200, $$"""
                {"deleted":true,"item_id":"{{itemId}}","tax_code":"0101234567","total_watched":0}
                """, []),
            ("POST", "/v1/law/risk/corrections") => Interlocked.Increment(ref corrAttempts) == 1
                ? (201, $$"""
                    {"request_id":"{{corrId}}","tax_code":"0101234567","status":"open","created_at":"2026-12-17T08:05:00Z"}
                    """, [])
                : (503, """{"error":{"code":"INTERNAL_ERROR","message":"busy"}}""", []),
            _ => (404, """{"error":{"code":"NOT_FOUND","message":"not found"}}""", []),
        };
    });

    using var client = new DosLawClient("dos_sk_test_key", new DosLawClientOptions
    {
        BaseUrl = server.BaseUrl + "/v1/law",
        MaxRetries = 2,
        RetryBaseDelay = TimeSpan.FromMilliseconds(1),
    });

    var ent = await client.GetEntitlementsAsync();
    Assert.Equal(LawCommercialTier.Enterprise, ent.Tier, "Entitlements.Tier");
    Assert.Equal(WatchlistPlan.Business, ent.WatchlistPlan, "Entitlements.WatchlistPlan");
    Assert.Equal(200, ent.WatchlistMaxMsts, "Entitlements.WatchlistMaxMsts");
    Assert.True(ent.CanWrite, "Entitlements.CanWrite");

    var risk = await client.CheckBusinessRiskAsync(new CheckBusinessRiskRequest
    {
        TaxCode = "0101234567",
        IncludeIndustries = true,
        IncludeFuzzyMatches = false,
        ForceRefresh = false,
    });
    Assert.Equal("0101234567", risk.TaxCode, "Risk.TaxCode");
    Assert.Equal(BusinessRiskOverallStatus.NoAdverseRecord, risk.OverallStatus, "Risk.OverallStatus");
    Assert.Equal(BusinessEntityKind.Enterprise, risk.EntityProfile.EntityKind, "Risk.EntityKind");
    Assert.Equal("6201", risk.EntityProfile.PrimaryIndustry?.Code, "Risk.PrimaryIndustry");

    var inv = await client.CheckInvoiceVendorRiskAsync(new CheckInvoiceVendorRiskRequest
    {
        TaxCode = "0101234567",
        InvoiceDate = "2025-08-15",
        InvoiceAmountVnd = 10_000_000,
        SameDayTotalVnd = 12_000_000,
        InvoiceType = InvoiceType.VatEinvoice,
    });
    Assert.Equal(InvoiceTemporalVerdict.NoNoticeRecordedVerifyDirectly, inv.TemporalVerdict, "Inv.TemporalVerdict");
    Assert.Equal(true, inv.ApplicableRegime?.Gate4Approved, "Inv.Gate4Approved");
    Assert.Equal(5_000_000d, inv.ApplicableRegime?.CashlessThresholdVnd, "Inv.Threshold");
    Assert.Equal(1, inv.StatutoryCitations.Count, "Inv.Citations");
    Assert.Equal(1, inv.ExplanatoryDossierChecklist.Count, "Inv.Checklist");

    var wl = await client.ListMstWatchlistAsync(new ListMstWatchlistQuery { Limit = 50, Offset = 0 });
    Assert.Equal(subId, wl.SubscriptionId, "Watchlist.SubId");
    Assert.Equal(1, wl.Items.Count, "Watchlist.Items.Count");
    Assert.Equal(WatchSweepCadence.Daily, wl.SweepCadence, "Watchlist.SweepCadence");

    var added = await client.AddMstWatchlistAsync(new AddMstWatchlistRequest
    {
        SubscriptionId = subId,
        Items = [new AddMstWatchlistItemInput { TaxCode = "0101234567", Label = "Vendor A" }],
    });
    Assert.Equal(subId, added.SubscriptionId, "AddWatchlist.SubId");
    Assert.Equal(1, added.Added.Count, "AddWatchlist.Added.Count");

    // Verify POST /risk/watchlist is non-retryable on 503
    await Assert.ThrowsAsync<LawApiException>(() => client.AddMstWatchlistAsync(new AddMstWatchlistRequest
    {
        Items = [new AddMstWatchlistItemInput { TaxCode = "0101234567" }],
    }));
    Assert.Equal(2, addAttempts, "AddMstWatchlist must not auto-retry on 503");

    var del = await client.DeleteMstWatchlistItemAsync(itemId);
    Assert.True(del.Deleted, "DeleteWatchlist.Deleted");
    Assert.Equal(itemId, del.ItemId, "DeleteWatchlist.ItemId");

    var corr = await client.CreateBusinessRiskCorrectionAsync(new CreateBusinessRiskCorrectionRequest
    {
        TaxCode = "0101234567",
        TargetRecordId = recordId,
        ReinstatementNoticeNumber = "TB-2026-001",
        EvidenceNote = "Reinstated per official GDT notice.",
    });
    Assert.Equal(corrId, corr.RequestId, "Correction.RequestId");
    Assert.Equal(BusinessRiskCorrectionStatus.Open, corr.Status, "Correction.Status");

    // Verify POST /risk/corrections is non-retryable on 503
    await Assert.ThrowsAsync<LawApiException>(() => client.CreateBusinessRiskCorrectionAsync(new CreateBusinessRiskCorrectionRequest
    {
        TaxCode = "0101234567",
        EvidenceNote = "Retry guard check.",
    }));
    Assert.Equal(2, corrAttempts, "CreateBusinessRiskCorrection must not auto-retry on 503");

    // Verify POST /risk/lookup strictly used JSON POST body and never query string
    var captured = requests.ToArray();
    var lookupReq = captured.Single(r => r.Path == "/v1/law/risk/lookup");
    Assert.Equal("POST", lookupReq.Method, "Lookup method must be POST");
    Assert.Equal("", lookupReq.RawQuery, "Lookup must never put tax_code in query string");
    Assert.True(lookupReq.BodyText.Contains("\"tax_code\":\"0101234567\"", StringComparison.Ordinal), "Lookup JSON body must contain tax_code");

    var listReq = captured.Single(r => r.Method == "GET" && r.Path == "/v1/law/risk/watchlist");
    Assert.Equal("?limit=50&offset=0", listReq.RawQuery, "ListMstWatchlist query string");

    // Client-side validation guards
    await Assert.ThrowsAsync<ArgumentException>(() => client.CheckBusinessRiskAsync(new CheckBusinessRiskRequest { TaxCode = "01012345\u0666\u0667" }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.CheckBusinessRiskAsync(new CheckBusinessRiskRequest { TaxCode = "0101234567\n" }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.CheckInvoiceVendorRiskAsync(new CheckInvoiceVendorRiskRequest { TaxCode = "0101234567", InvoiceDate = "2025-02-30" }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.CheckInvoiceVendorRiskAsync(new CheckInvoiceVendorRiskRequest { TaxCode = "0101234567", InvoiceDate = "2025-08-15", InvoiceAmountVnd = -1 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.CheckInvoiceVendorRiskAsync(new CheckInvoiceVendorRiskRequest { TaxCode = "0101234567", InvoiceDate = "2025-08-15", SameDayTotalVnd = double.NaN }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.CheckInvoiceVendorRiskAsync(new CheckInvoiceVendorRiskRequest { TaxCode = "0101234567", InvoiceDate = "2025-08-15", InvoiceType = "paper" }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.ListMstWatchlistAsync(new ListMstWatchlistQuery { Limit = 0 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.ListMstWatchlistAsync(new ListMstWatchlistQuery { Limit = 501 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.ListMstWatchlistAsync(new ListMstWatchlistQuery { Offset = -1 }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.AddMstWatchlistAsync(new AddMstWatchlistRequest { Items = [] }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.AddMstWatchlistAsync(new AddMstWatchlistRequest { SubscriptionId = "not-a-uuid", Items = [new AddMstWatchlistItemInput { TaxCode = "0101234567" }] }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.AddMstWatchlistAsync(new AddMstWatchlistRequest { Items = [new AddMstWatchlistItemInput { TaxCode = "0101234567", Label = "   " }] }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.DeleteMstWatchlistItemAsync("not-a-uuid"));
    await Assert.ThrowsAsync<ArgumentException>(() => client.DeleteMstWatchlistItemAsync($"{itemId}\n"));
    await Assert.ThrowsAsync<ArgumentException>(() => client.CreateBusinessRiskCorrectionAsync(new CreateBusinessRiskCorrectionRequest { TaxCode = "0101234567", EvidenceNote = "   " }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.CreateBusinessRiskCorrectionAsync(new CreateBusinessRiskCorrectionRequest { TaxCode = "0101234567", TargetRecordId = "bad-uuid", EvidenceNote = "valid" }));
}

static async Task TestBusinessRiskMcpToolsAsync()
{
    var calledTools = new ConcurrentQueue<string>();

    await using var server = new LoopbackHttpServer((req, _) =>
    {
        using var doc = JsonDocument.Parse(req.BodyText);
        var root = doc.RootElement;
        var method = root.GetProperty("method").GetString();
        var id = root.TryGetProperty("id", out var idEl) && idEl.ValueKind == JsonValueKind.Number ? idEl.GetInt64() : 0;

        if (method == "initialize")
        {
            return (200, $$"""{"jsonrpc":"2.0","id":{{id}},"result":{"protocolVersion":"2025-03-26","capabilities":{},"serverInfo":{"name":"mock","version":"1.0"} } }""",
                [("Mcp-Session-Id", "sess-br-1")]);
        }

        if (method == "notifications/initialized")
        {
            return (202, "", []);
        }

        if (method == "tools/call")
        {
            var p = root.GetProperty("params");
            var name = p.GetProperty("name").GetString()!;
            calledTools.Enqueue(name);

            if (name == "check_business_risk")
            {
                return (200, $$"""
                    {
                      "jsonrpc":"2.0","id":{{id}},
                      "result":{
                        "content":[{"type":"text","text":"ok"}],
                        "structuredContent":{
                          "tax_code":"0101234567",
                          "evaluated_at":"2026-12-17T08:00:00Z",
                          "entity_profile":{
                            "entity_kind":"enterprise","official_name":"CONG TY TNHH DEMO",
                            "official_address":"Ha Noi","tax_department":"Cuc Thue TP Ha Noi",
                            "tax_status_code":"00","tax_status_verbatim":"Dang hoat dong",
                            "primary_industry":null,"industries":[],"provider":"casso_idkit",
                            "degraded":false,"fetched_at":"2026-12-17T08:00:00Z"
                          },
                          "overall_status":"no_adverse_record",
                          "confirmed_signals":[],
                          "fuzzy_candidates":[],
                          "official_deep_links":{
                            "gdt_taxpayer_lookup":"https://tracuunnt.gdt.gov.vn/",
                            "gdt_invoice_risk_lookup":"https://tracuuhoadon.gdt.gov.vn/",
                            "gdt_public_disclosure":"https://congkhaithongtin.gdt.gov.vn/",
                            "moj_secured_transactions":"https://dktructuyen.moj.gov.vn/",
                            "procurement_violators":"https://muasamcong.mof.gov.vn/",
                            "court_judgments_search":"https://congbobanan.toaan.gov.vn/"
                          },
                          "coverage_disclaimers":["Verify on GDT."]
                        }
                      }
                    }
                    """, []);
            }

            if (name == "check_invoice_vendor_risk")
            {
                return (200, $$"""
                    {
                      "jsonrpc":"2.0","id":{{id}},
                      "result":{
                        "content":[{"type":"text","text":"ok"}],
                        "structuredContent":{
                          "tax_code":"0101234567",
                          "invoice_date":"2025-08-15",
                          "temporal_verdict":"no_notice_recorded_verify_directly",
                          "applicable_regime":{"regime_label":"Law 48/2024","gate4_approved":true,"cashless_threshold_vnd":5000000,"cashless_proof_required":"mandatory"},
                          "earliest_subsequent_adverse_notice_date":null,
                          "triggering_notices":[],
                          "statutory_citations":[],
                          "explanatory_dossier_checklist":[],
                          "warnings":[],
                          "business_risk_summary":{
                            "tax_code":"0101234567","evaluated_at":"2026-12-17T08:00:00Z",
                            "entity_profile":{"entity_kind":"enterprise","official_name":"CONG TY TNHH DEMO","official_address":null,"tax_department":null,"tax_status_code":"00","tax_status_verbatim":null,"primary_industry":null,"industries":[],"provider":"casso_idkit","degraded":false,"fetched_at":"2026-12-17T08:00:00Z"},
                            "overall_status":"no_adverse_record","confirmed_signals":[],"fuzzy_candidates":[],
                            "official_deep_links":{"gdt_taxpayer_lookup":"https://tracuunnt.gdt.gov.vn/","gdt_invoice_risk_lookup":"https://tracuuhoadon.gdt.gov.vn/","gdt_public_disclosure":"https://congkhaithongtin.gdt.gov.vn/","moj_secured_transactions":"https://dktructuyen.moj.gov.vn/","procurement_violators":"https://muasamcong.mof.gov.vn/","court_judgments_search":"https://congbobanan.toaan.gov.vn/"},
                            "coverage_disclaimers":["Verify on GDT."]
                          }
                        }
                      }
                    }
                    """, []);
            }
        }

        return (400, """{"jsonrpc":"2.0","id":0,"error":{"code":-32601,"message":"unknown"}}""", []);
    });

    using var mcp = new DosLawMcpClient("dos_sk_test_key", new DosLawMcpClientOptions
    {
        Endpoint = server.BaseUrl + "/mcp/law",
        MaxRetries = 0,
    });

    await mcp.InitializeAsync();

    var riskRes = await mcp.CheckBusinessRiskAsync(new CheckBusinessRiskRequest { TaxCode = "0101234567" });
    var risk = riskRes.DeserializeStructured<CheckBusinessRiskResponse>();
    Assert.Equal("0101234567", risk.TaxCode, "MCP CheckBusinessRisk tax_code");
    Assert.Equal(BusinessRiskOverallStatus.NoAdverseRecord, risk.OverallStatus, "MCP CheckBusinessRisk overall_status");

    var invRes = await mcp.CheckInvoiceVendorRiskAsync(new CheckInvoiceVendorRiskRequest
    {
        TaxCode = "0101234567",
        InvoiceDate = "2025-08-15",
        InvoiceAmountVnd = 10_000_000,
    });
    var inv = invRes.DeserializeStructured<CheckInvoiceVendorRiskResponse>();
    Assert.Equal(InvoiceTemporalVerdict.NoNoticeRecordedVerifyDirectly, inv.TemporalVerdict, "MCP CheckInvoiceVendorRisk verdict");

    Assert.True(calledTools.ToArray().SequenceEqual(["check_business_risk", "check_invoice_vendor_risk"]), "MCP tool names");

    await Assert.ThrowsAsync<ArgumentException>(() => mcp.CheckBusinessRiskAsync(new CheckBusinessRiskRequest { TaxCode = "bad" }));
    await Assert.ThrowsAsync<ArgumentException>(() => mcp.CheckInvoiceVendorRiskAsync(new CheckInvoiceVendorRiskRequest { TaxCode = "0101234567", InvoiceDate = "bad" }));
}

static async Task TestCompareWordDiffFlexibleWatchAndBusinessRiskWebhooksAsync()
{
    // 1. CompareVersionsResponse word_diff_ops & amendment metadata
    var cmpJson = """
        {
          "node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
          "date_a": "2025-01-01",
          "date_b": "2026-07-01",
          "version_a_id": "01950000-0000-7000-8000-000000000201",
          "version_b_id": "01950000-0000-7000-8000-000000000202",
          "changed": true,
          "diff_hunks": [{"op": "replace", "text_a": "old", "text_b": "new"}],
          "word_diff_ops": [
            {"type": "equal", "text": "Dieu 10 "},
            {"type": "delete", "text": "old"},
            {"type": "insert", "text": "new"}
          ],
          "amending_doc_number": "70/2025/ND-CP",
          "amending_doc_uri": "vn/nd/2025/70-2025-nd-cp",
          "amendment_effective_date": "2025-06-01",
          "prior_version_date": "2022-07-01"
        }
        """;
    var cmp = JsonSerializer.Deserialize<CompareVersionsResponse>(cmpJson)!;
    Assert.Equal(3, cmp.WordDiffOps?.Count ?? 0, "WordDiffOps count");
    Assert.Equal(WordDiffOpType.Insert, cmp.WordDiffOps![2].Type, "WordDiffOps[2].Type");
    Assert.Equal("70/2025/ND-CP", cmp.AmendingDocNumber, "AmendingDocNumber");
    Assert.Equal("vn/nd/2025/70-2025-nd-cp", cmp.AmendingDocUri, "AmendingDocUri");
    Assert.Equal("2025-06-01", cmp.AmendmentEffectiveDate, "AmendmentEffectiveDate");
    Assert.Equal("2022-07-01", cmp.PriorVersionDate, "PriorVersionDate");

    // 2. Flexible SubscribeChanges (doc_uris-only, in_app_only, business_risk_mst, no tenant_org_id)
    var watchBodies = new ConcurrentQueue<string>();
    await using var server = new LoopbackHttpServer((req, _) =>
    {
        watchBodies.Enqueue(req.BodyText);
        return (201, """
            {
              "subscription_id": "01950000-0000-7000-8000-000000000210",
              "domains": [],
              "doc_uris": ["vn/nd/2020/123-nd-cp"],
              "entity_profile_id": null,
              "webhook_url_host": null,
              "signing_secret_once": null,
              "subscription_scope": "business_risk_mst",
              "delivery_mode": "in_app_only",
              "created_at": "2026-12-17T08:00:00Z"
            }
            """, []);
    });

    using var client = new DosLawClient("dos_sk_test_key", new DosLawClientOptions
    {
        BaseUrl = server.BaseUrl + "/v1/law",
        MaxRetries = 0,
    });

    // doc_uris-only + in_app_only
    var sub1 = await client.SubscribeChangesAsync(new SubscribeChangesRequest
    {
        DocUris = ["vn/nd/2020/123-nd-cp"],
        DeliveryMode = WatchDeliveryMode.InAppOnly,
    });
    Assert.True(sub1.WebhookUrlHost is null && sub1.SigningSecretOnce is null, "Nullable webhook fields for in_app_only");
    Assert.Equal(WatchDeliveryMode.InAppOnly, sub1.DeliveryMode, "DeliveryMode");

    // business_risk_mst without domains or doc_uris
    var sub2 = await client.SubscribeChangesAsync(new SubscribeChangesRequest
    {
        SubscriptionScope = WatchSubscriptionScope.BusinessRiskMst,
        DeliveryMode = WatchDeliveryMode.InAppOnly,
    });
    Assert.Equal(WatchSubscriptionScope.BusinessRiskMst, sub2.SubscriptionScope, "SubscriptionScope");

    foreach (var body in watchBodies)
    {
        Assert.False(body.Contains("tenant_org_id", StringComparison.Ordinal), "Must never send tenant_org_id");
    }

    // Invalid SubscribeChanges combinations
    await Assert.ThrowsAsync<ArgumentException>(() => client.SubscribeChangesAsync(new SubscribeChangesRequest()));
    await Assert.ThrowsAsync<ArgumentException>(() => client.SubscribeChangesAsync(new SubscribeChangesRequest
    {
        Domains = ["tax"],
        DeliveryMode = WatchDeliveryMode.InAppOnly,
        WebhookUrl = "https://example.com/hook",
    }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.SubscribeChangesAsync(new SubscribeChangesRequest
    {
        Domains = ["tax"],
        DeliveryMode = WatchDeliveryMode.Webhook,
    }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.SubscribeChangesAsync(new SubscribeChangesRequest
    {
        Domains = ["tax"],
        SubscriptionScope = "invalid_scope",
    }));

    // 3. Business Risk WebhookEvent parsing (business.risk.detected & business.status.changed + optional node_uri)
    var riskDetectedJson = """
        {
          "event_type": "business.risk.detected",
          "delivery_id": "01950000-0000-7000-8000-000000000220",
          "occurred_at": "2026-12-17T08:00:00Z",
          "node_uri": "vn/nd/2020/123-nd-cp/art-10",
          "domains": [],
          "tax_code": "0101234567",
          "tax_status_code": "06",
          "effective_from": "2026-12-10",
          "summary": "Taxpayer abandoned registered address.",
          "provenance": {
            "record_id": "01950000-0000-7000-8000-000000000221",
            "notice_type": "tax_abandoned_address",
            "source_name": "GDT Public Disclosure",
            "notice_number": "TB-99/2026",
            "issuing_authority": "Cuc Thue TP Ha Noi",
            "notice_date": "2026-12-10",
            "effective_from": "2026-12-10",
            "effective_to": null,
            "status_summary_verbatim": "NNT khong hoat dong tai dia chi da dang ky",
            "amount_vnd": null,
            "source_url": "https://congkhaithongtin.gdt.gov.vn/notice/99",
            "synced_at": "2026-12-17T07:00:00Z",
            "match_confidence": "exact_mst",
            "is_active": true
          }
        }
        """;
    var ev1 = WebhookVerifier.ParseWebhookEvent(riskDetectedJson);
    Assert.Equal(WebhookEventType.BusinessRiskDetected, ev1.EventType, "ev1.EventType");
    Assert.Equal("0101234567", ev1.TaxCode, "ev1.TaxCode");
    Assert.Equal(TaxStatusCode.NotOperatingAtAddress, ev1.TaxStatusCode, "ev1.TaxStatusCode");
    Assert.Equal("vn/nd/2020/123-nd-cp/art-10", ev1.NodeUri, "ev1.NodeUri");
    Assert.Equal(BusinessRiskNoticeType.TaxAbandonedAddress, ev1.Provenance?.NoticeType, "ev1.Provenance.NoticeType");

    var statusChangedJson = """
        {
          "event_type": "business.status.changed",
          "delivery_id": "01950000-0000-7000-8000-000000000222",
          "occurred_at": "2026-12-17T09:00:00Z",
          "domains": [],
          "tax_code": "0101234567",
          "tax_status_code": "00",
          "previous_tax_status_code": "06",
          "summary": "Taxpayer status restored to 00.",
          "provenance": null
        }
        """;
    var ev2 = WebhookVerifier.ParseWebhookEvent(statusChangedJson);
    Assert.Equal(WebhookEventType.BusinessStatusChanged, ev2.EventType, "ev2.EventType");
    Assert.Equal(TaxStatusCode.Active, ev2.TaxStatusCode, "ev2.TaxStatusCode");
    Assert.Equal(TaxStatusCode.NotOperatingAtAddress, ev2.PreviousTaxStatusCode, "ev2.PreviousTaxStatusCode");
    Assert.True(ev2.Provenance is null, "ev2.Provenance nullable");
}

static async Task TestRegulatoryImpactRestMcpAndValidationAsync()
{
    const string ruleAddedId = "01950000-0000-7000-8000-000000000301";
    const string ruleModBeforeId = "01950000-0000-7000-8000-000000000302";
    const string ruleModAfterId = "01950000-0000-7000-8000-000000000303";
    const string ruleRemovedId = "01950000-0000-7000-8000-000000000304";
    const string verAId = "01950000-0000-7000-8000-000000000310";
    const string verBId = "01950000-0000-7000-8000-000000000311";
    const string profileId = "01950000-0000-7000-8000-000000000320";
    const string projectId = "01950000-0000-7000-8000-000000000321";

    var sampleResponseJson = $$"""
        {
          "target_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
          "date_a": "2025-01-01",
          "date_b": "2026-07-01",
          "impact_level": "high",
          "added_obligations": [
            {
              "rule_id": "{{ruleAddedId}}",
              "rule_code": "POS_EINVOICE_SYNC",
              "domain": "einvoice",
              "title": "Sync POS cash register e-invoices with GDT",
              "due_date": "2026-07-20",
              "status": "human_approved",
              "source_version_ids": ["{{verBId}}"],
              "details_jsonb": {"frequency": "monthly"}
            }
          ],
          "modified_obligations": [
            {
              "rule_code": "VAT_MONTHLY_FILING",
              "domain": "tax",
              "title": "Monthly VAT filing deadline",
              "before": {
                "rule_id": "{{ruleModBeforeId}}",
                "rule_code": "VAT_MONTHLY_FILING",
                "domain": "tax",
                "title": "Monthly VAT filing deadline",
                "due_date": "2025-01-20",
                "status": "human_approved",
                "source_version_ids": ["{{verAId}}"],
                "details_jsonb": {"threshold_vnd": 20000000}
              },
              "after": {
                "rule_id": "{{ruleModAfterId}}",
                "rule_code": "VAT_MONTHLY_FILING",
                "domain": "tax",
                "title": "Monthly VAT filing deadline",
                "due_date": "2026-07-20",
                "status": "human_approved",
                "source_version_ids": ["{{verBId}}"],
                "details_jsonb": {"threshold_vnd": 5000000}
              },
              "changed_fields": ["due_date", "details_jsonb.threshold_vnd"],
              "change_summary": "Cashless threshold lowered from 20M VND to 5M VND."
            }
          ],
          "removed_obligations": [
            {
              "rule_id": "{{ruleRemovedId}}",
              "rule_code": "LEGACY_PAPER_INVOICE",
              "domain": "einvoice",
              "title": "Legacy paper invoice reporting",
              "due_date": null,
              "status": "human_approved",
              "source_version_ids": ["{{verAId}}"],
              "details_jsonb": {}
            }
          ],
          "affected_rule_codes": ["POS_EINVOICE_SYNC", "VAT_MONTHLY_FILING", "LEGACY_PAPER_INVOICE"],
          "action_items": ["Upgrade POS e-invoice connector before 2026-07-01."],
          "transition_notes": ["Existing paper invoice stock expires on 2026-06-30."],
          "diff_summary": {
            "node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
            "version_a_id": "{{verAId}}",
            "version_b_id": "{{verBId}}",
            "changed": true,
            "added_hunks": 1,
            "deleted_hunks": 0,
            "replaced_hunks": 2,
            "amending_doc_number": "70/2025/ND-CP",
            "amending_doc_uri": "vn/nd/2025/70-2025-nd-cp",
            "amendment_effective_date": "2025-06-01"
          },
          "source_version_ids": ["{{verAId}}", "{{verBId}}"],
          "human_review_required": true,
          "warnings": []
        }
        """;

    var capturedRest = new ConcurrentQueue<CapturedServerRequest>();
    var restCalls = 0;

    await using var restServer = new LoopbackHttpServer((req, _) =>
    {
        capturedRest.Enqueue(req);
        if (req.Method == "POST" && req.Path == "/v1/law/compliance/impact")
        {
            if (Interlocked.Increment(ref restCalls) == 1)
            {
                return (503, """{"error":{"code":"INTERNAL_ERROR","message":"transient"}}""", []);
            }

            if (req.BodyText.Contains("181-nd-cp", StringComparison.Ordinal))
            {
                return (200, $$"""
                    {
                      "target_uri": "vn/nd/2025/181-nd-cp",
                      "date_a": "2026-01-01",
                      "date_b": "2026-12-01",
                      "impact_level": "low",
                      "impact_basis": "unmapped_text_change",
                      "added_obligations": [],
                      "modified_obligations": [],
                      "removed_obligations": [],
                      "affected_rule_codes": [],
                      "action_items": [],
                      "transition_notes": [],
                      "diff_summary": {
                        "node_uri": "vn/nd/2025/181-nd-cp",
                        "version_a_id": "{{verAId}}",
                        "version_b_id": "{{verBId}}",
                        "changed": true,
                        "added_hunks": 2,
                        "deleted_hunks": 0,
                        "replaced_hunks": 1,
                        "amending_doc_number": null,
                        "amending_doc_uri": null,
                        "amendment_effective_date": null,
                        "operative_amending_acts": [
                          {
                            "doc_uri": "vn/nd/2026/144-nd-cp",
                            "doc_number": "144/2026/NĐ-CP",
                            "effective_date": "2026-06-20",
                            "relation_type": "amends",
                            "affected_node_uris": ["vn/nd/2025/181-nd-cp/art-4"]
                          },
                          {
                            "doc_uri": "vn/nd/2026/421-nd-cp",
                            "doc_number": "421/2026/NĐ-CP",
                            "effective_date": "2026-11-26",
                            "relation_type": "amends",
                            "affected_node_uris": ["vn/nd/2025/181-nd-cp/app-2"]
                          }
                        ],
                        "consolidated_source_doc_number": "03/VBHN-BTC",
                        "consolidated_source_doc_uri": "vn/vbhn/2026/03-vbhn-btc",
                        "consolidated_source_effective_date": "2026-11-26"
                      },
                      "source_version_ids": ["{{verAId}}", "{{verBId}}"],
                      "human_review_required": true,
                      "warnings": []
                    }
                    """, []);
            }

            return (200, sampleResponseJson, []);
        }

        return (404, """{"error":{"code":"NOT_FOUND","message":"not found"}}""", []);
    });

    using var client = new DosLawClient("dos_sk_test_key", new DosLawClientOptions
    {
        BaseUrl = restServer.BaseUrl + "/v1/law",
        MaxRetries = 2,
        RetryBaseDelay = TimeSpan.FromMilliseconds(1),
    });

    // 1. REST call with NodeUri + EntityProfile + Domains (verifies retry on 503 for idempotent POST)
    var impact1 = await client.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
    {
        NodeUri = "vn/nd/2020/123-nd-cp/art-10/cl-2",
        DateA = "2025-01-01",
        DateB = "2026-07-01",
        EntityProfile = new EntityProfile
        {
            EntityType = EntityType.Sme,
            IndustryCode = "6201",
            AnnualRevenueVnd = 50_000_000_000,
            EmployeeCount = 45,
            RegionCode = "ha-noi",
            TaxMethod = TaxMethod.Deduction,
        },
        Domains = ["tax", "einvoice"],
    });

    Assert.Equal(2, restCalls, "AssessRegulatoryImpactAsync should auto-retry on 503");
    Assert.Equal("vn/nd/2020/123-nd-cp/art-10/cl-2", impact1.TargetUri, "TargetUri");
    Assert.Equal(RegulatoryImpactLevel.High, impact1.ImpactLevel, "ImpactLevel");
    Assert.True(impact1.HumanReviewRequired, "HumanReviewRequired");
    Assert.Equal(1, impact1.AddedObligations.Count, "AddedObligations.Count");
    Assert.Equal("POS_EINVOICE_SYNC", impact1.AddedObligations[0].RuleCode, "AddedObligations[0].RuleCode");
    Assert.Equal(1, impact1.ModifiedObligations.Count, "ModifiedObligations.Count");
    Assert.Equal("VAT_MONTHLY_FILING", impact1.ModifiedObligations[0].RuleCode, "ModifiedObligations[0].RuleCode");
    Assert.Equal(2, impact1.ModifiedObligations[0].ChangedFields.Count, "ChangedFields.Count");
    Assert.Equal(ruleModBeforeId, impact1.ModifiedObligations[0].Before.RuleId, "Before.RuleId");
    Assert.Equal(ruleModAfterId, impact1.ModifiedObligations[0].After.RuleId, "After.RuleId");
    Assert.Equal(1, impact1.RemovedObligations.Count, "RemovedObligations.Count");
    Assert.Equal(3, impact1.AffectedRuleCodes.Count, "AffectedRuleCodes.Count");
    Assert.Equal(1, impact1.ActionItems.Count, "ActionItems.Count");
    Assert.Equal(1, impact1.TransitionNotes.Count, "TransitionNotes.Count");
    Assert.True(impact1.DiffSummary.Changed, "DiffSummary.Changed");
    Assert.Equal(1, impact1.DiffSummary.AddedHunks, "DiffSummary.AddedHunks");
    Assert.Equal(2, impact1.DiffSummary.ReplacedHunks, "DiffSummary.ReplacedHunks");
    Assert.Equal("70/2025/ND-CP", impact1.DiffSummary.AmendingDocNumber, "DiffSummary.AmendingDocNumber");
    Assert.Equal("vn/nd/2025/70-2025-nd-cp", impact1.DiffSummary.AmendingDocUri, "DiffSummary.AmendingDocUri");
    Assert.Equal("2025-06-01", impact1.DiffSummary.AmendmentEffectiveDate, "DiffSummary.AmendmentEffectiveDate");
    Assert.True(impact1.ImpactBasis is null, "ImpactBasis optional when omitted");
    Assert.True(impact1.DiffSummary.OperativeAmendingActs is null, "OperativeAmendingActs optional when omitted");
    Assert.True(impact1.DiffSummary.ConsolidatedSourceDocUri is null, "ConsolidatedSourceDocUri optional when omitted");
    Assert.Equal(2, impact1.SourceVersionIds.Count, "SourceVersionIds.Count");

    // 1b. REST call exercising #11148 impact_basis, operative_amending_acts, and VBHN consolidated source fields
    var impactVbhn = await client.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
    {
        DocUri = "vn/nd/2025/181-nd-cp",
        DateA = "2026-01-01",
        DateB = "2026-12-01",
        EntityProfile = new EntityProfile { EntityType = EntityType.Sme },
    });
    Assert.Equal(RegulatoryImpactLevel.Low, impactVbhn.ImpactLevel, "VBHN ImpactLevel");
    Assert.Equal(RegulatoryImpactBasis.UnmappedTextChange, impactVbhn.ImpactBasis, "VBHN ImpactBasis");
    Assert.True(impactVbhn.DiffSummary.AmendingDocNumber is null, "VBHN AmendingDocNumber null");
    Assert.True(impactVbhn.DiffSummary.AmendingDocUri is null, "VBHN AmendingDocUri null");
    Assert.Equal("03/VBHN-BTC", impactVbhn.DiffSummary.ConsolidatedSourceDocNumber, "ConsolidatedSourceDocNumber");
    Assert.Equal("vn/vbhn/2026/03-vbhn-btc", impactVbhn.DiffSummary.ConsolidatedSourceDocUri, "ConsolidatedSourceDocUri");
    Assert.Equal("2026-11-26", impactVbhn.DiffSummary.ConsolidatedSourceEffectiveDate, "ConsolidatedSourceEffectiveDate");
    Assert.True(
        CanonicalUri.IsConsolidatedLegalDocRef(
            impactVbhn.DiffSummary.ConsolidatedSourceDocUri,
            impactVbhn.DiffSummary.ConsolidatedSourceDocNumber),
        "Consolidated source recognized as VBHN");
    Assert.True(impactVbhn.DiffSummary.OperativeAmendingActs is { Count: 2 }, "OperativeAmendingActs count");
    Assert.Equal("vn/nd/2026/144-nd-cp", impactVbhn.DiffSummary.OperativeAmendingActs![0].DocUri, "Act[0].DocUri");
    Assert.Equal("144/2026/NĐ-CP", impactVbhn.DiffSummary.OperativeAmendingActs[0].DocNumber, "Act[0].DocNumber");
    Assert.Equal("2026-06-20", impactVbhn.DiffSummary.OperativeAmendingActs[0].EffectiveDate, "Act[0].EffectiveDate");
    Assert.Equal("amends", impactVbhn.DiffSummary.OperativeAmendingActs[0].RelationType, "Act[0].RelationType");
    Assert.True(
        impactVbhn.DiffSummary.OperativeAmendingActs[0].AffectedNodeUris!.SequenceEqual(["vn/nd/2025/181-nd-cp/art-4"]),
        "Act[0].AffectedNodeUris");
    Assert.False(
        CanonicalUri.IsConsolidatedLegalDocRef(
            impactVbhn.DiffSummary.OperativeAmendingActs[0].DocUri,
            impactVbhn.DiffSummary.OperativeAmendingActs[0].DocNumber),
        "Operative amending act is not VBHN");

    // 2. REST call with DocUri + EntityProfileId (equal dates allowed: date_a == date_b)
    var impact2 = await client.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
    {
        DocUri = "vn/nd/2020/123-nd-cp",
        DateA = "2026-07-01",
        DateB = "2026-07-01",
        EntityProfileId = profileId,
    });
    Assert.True(impact2.HumanReviewRequired, "DocUri + EntityProfileId HumanReviewRequired");

    // 3. REST call with DocUri + ProjectId
    var impact3 = await client.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
    {
        DocUri = "vn/nd/2020/123-nd-cp",
        DateA = "2025-01-01",
        DateB = "2026-07-01",
        ProjectId = projectId,
    });
    Assert.True(impact3.HumanReviewRequired, "DocUri + ProjectId HumanReviewRequired");

    // 4. MCP assess_regulatory_impact tool call
    var calledTools = new ConcurrentQueue<string>();
    await using var mcpServer = new LoopbackHttpServer((req, _) =>
    {
        using var doc = JsonDocument.Parse(req.BodyText);
        var root = doc.RootElement;
        var method = root.GetProperty("method").GetString();
        var id = root.TryGetProperty("id", out var idEl) && idEl.ValueKind == JsonValueKind.Number ? idEl.GetInt64() : 0;

        if (method == "initialize")
        {
            return (200, $$"""{"jsonrpc":"2.0","id":{{id}},"result":{"protocolVersion":"2025-03-26","capabilities":{},"serverInfo":{"name":"mock","version":"1.0"} } }""",
                [("Mcp-Session-Id", "sess-impact-1")]);
        }

        if (method == "notifications/initialized")
        {
            return (202, "", []);
        }

        if (method == "tools/call")
        {
            var p = root.GetProperty("params");
            var name = p.GetProperty("name").GetString()!;
            calledTools.Enqueue(name);
            if (name == "assess_regulatory_impact")
            {
                return (200, $$"""
                    {
                      "jsonrpc":"2.0","id":{{id}},
                      "result":{
                        "content":[{"type":"text","text":"impact assessed"}],
                        "structuredContent":{{sampleResponseJson}}
                      }
                    }
                    """, []);
            }
        }

        return (400, """{"jsonrpc":"2.0","id":0,"error":{"code":-32601,"message":"unknown"}}""", []);
    });

    using var mcp = new DosLawMcpClient("dos_sk_test_key", new DosLawMcpClientOptions
    {
        Endpoint = mcpServer.BaseUrl + "/mcp/law",
        MaxRetries = 0,
    });
    await mcp.InitializeAsync();

    var mcpRes = await mcp.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
    {
        NodeUri = "vn/nd/2020/123-nd-cp/art-10/cl-2",
        DateA = "2025-01-01",
        DateB = "2026-07-01",
        EntityProfile = new EntityProfile { EntityType = EntityType.Sme },
    });
    var mcpImpact = mcpRes.DeserializeStructured<AssessRegulatoryImpactResponse>();
    Assert.Equal(RegulatoryImpactLevel.High, mcpImpact.ImpactLevel, "MCP ImpactLevel");
    Assert.True(mcpImpact.HumanReviewRequired, "MCP HumanReviewRequired");
    Assert.True(calledTools.ToArray().SequenceEqual(["assess_regulatory_impact"]), "MCP tool name");

    // 5. Strict client-side validation guards (REST & MCP)
    await Assert.ThrowsAsync<ArgumentNullException>(() => client.AssessRegulatoryImpactAsync(null!));
    await Assert.ThrowsAsync<ArgumentNullException>(() => mcp.AssessRegulatoryImpactAsync(null!));

    // Missing both NodeUri and DocUri
    await Assert.ThrowsAsync<ArgumentException>(() => client.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
    {
        DateA = "2025-01-01",
        DateB = "2026-07-01",
        EntityProfile = new EntityProfile { EntityType = EntityType.Sme },
    }));

    // Invalid NodeUri / DocUri
    await Assert.ThrowsAsync<ArgumentException>(() => client.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
    {
        NodeUri = "invalid/uri",
        DateA = "2025-01-01",
        DateB = "2026-07-01",
        EntityProfile = new EntityProfile { EntityType = EntityType.Sme },
    }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
    {
        DocUri = "vn/nd/2020/123-nd-cp/art-10", // node URI, not document URI
        DateA = "2025-01-01",
        DateB = "2026-07-01",
        EntityProfile = new EntityProfile { EntityType = EntityType.Sme },
    }));

    // Missing EntityProfile, EntityProfileId, and ProjectId
    await Assert.ThrowsAsync<ArgumentException>(() => client.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
    {
        NodeUri = "vn/nd/2020/123-nd-cp/art-10/cl-2",
        DateA = "2025-01-01",
        DateB = "2026-07-01",
    }));

    // Inverted date range (date_a > date_b) and invalid ISO dates
    await Assert.ThrowsAsync<ArgumentException>(() => client.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
    {
        NodeUri = "vn/nd/2020/123-nd-cp/art-10/cl-2",
        DateA = "2026-07-02",
        DateB = "2026-07-01",
        EntityProfile = new EntityProfile { EntityType = EntityType.Sme },
    }));
    await Assert.ThrowsAsync<ArgumentException>(() => mcp.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
    {
        NodeUri = "vn/nd/2020/123-nd-cp/art-10/cl-2",
        DateA = "2025-02-30",
        DateB = "2026-07-01",
        EntityProfile = new EntityProfile { EntityType = EntityType.Sme },
    }));

    // Invalid UUIDs
    await Assert.ThrowsAsync<ArgumentException>(() => client.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
    {
        DocUri = "vn/nd/2020/123-nd-cp",
        DateA = "2025-01-01",
        DateB = "2026-07-01",
        EntityProfileId = "not-a-uuid",
    }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
    {
        DocUri = "vn/nd/2020/123-nd-cp",
        DateA = "2025-01-01",
        DateB = "2026-07-01",
        ProjectId = "not-a-uuid",
    }));

    // Invalid EntityProfile fields & Domains limits
    await Assert.ThrowsAsync<ArgumentException>(() => client.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
    {
        DocUri = "vn/nd/2020/123-nd-cp",
        DateA = "2025-01-01",
        DateB = "2026-07-01",
        EntityProfile = new EntityProfile { EntityType = "corporation" },
    }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
    {
        DocUri = "vn/nd/2020/123-nd-cp",
        DateA = "2025-01-01",
        DateB = "2026-07-01",
        EntityProfile = new EntityProfile { EntityType = EntityType.Sme, AnnualRevenueVnd = -1 },
    }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
    {
        DocUri = "vn/nd/2020/123-nd-cp",
        DateA = "2025-01-01",
        DateB = "2026-07-01",
        EntityProfile = new EntityProfile { EntityType = EntityType.Sme },
        Domains = Enumerable.Range(0, 21).Select(i => $"domain-{i}").ToArray(),
    }));
}

static async Task TestCaseLawRestMcpAndValidationAsync()
{
    // 1. Constants parity
    Assert.Equal("https://anle.toaan.gov.vn/", LawConstants.AnleSourceUrlPrefix, "AnleSourceUrlPrefix");
    Assert.True(
        LawConstants.CaseLawStatuses.SequenceEqual(["active", "superseded", "revoked"]),
        "CaseLawStatuses exact order");
    Assert.True(
        LawConstants.CaseLawDomains.SequenceEqual([
            "dan-su",
            "hinh-su",
            "hanh-chinh",
            "kinh-doanh-thuong-mai",
            "lao-dong",
            "hon-nhan-gia-dinh",
            "dat-dai",
            "thue-tai-chinh",
            "khac",
        ]),
        "CaseLawDomains exact order");

    // 2. Null-safe slug validator (^[a-z0-9]+(?:-[a-z0-9]+)*$, trimmed, 1..160)
    Assert.True(CanonicalUri.IsValidCaseLawSlug("an-le-so-01-2016-al"), "valid slug");
    Assert.True(CanonicalUri.IsValidCaseLawSlug("  an-le-so-01-2016-al  "), "trimmed valid slug");
    Assert.True(CanonicalUri.IsValidCaseLawSlug("a"), "1-char slug");
    Assert.True(CanonicalUri.IsValidCaseLawSlug(new string('a', 160)), "160-char slug");
    Assert.False(CanonicalUri.IsValidCaseLawSlug(null), "null slug");
    Assert.False(CanonicalUri.IsValidCaseLawSlug(""), "empty slug");
    Assert.False(CanonicalUri.IsValidCaseLawSlug("   "), "blank slug");
    Assert.False(CanonicalUri.IsValidCaseLawSlug(new string('a', 161)), "161-char slug");
    Assert.False(CanonicalUri.IsValidCaseLawSlug("An-Le-01"), "uppercase slug");
    Assert.False(CanonicalUri.IsValidCaseLawSlug("an_le_01"), "underscore slug");
    Assert.False(CanonicalUri.IsValidCaseLawSlug("-an-le-01"), "leading hyphen slug");
    Assert.False(CanonicalUri.IsValidCaseLawSlug("an-le-01-"), "trailing hyphen slug");
    Assert.False(CanonicalUri.IsValidCaseLawSlug("an--le-01"), "double hyphen slug");
    Assert.False(CanonicalUri.IsValidCaseLawSlug("an-le/01"), "slash in slug");
    Assert.False(CanonicalUri.IsValidCaseLawSlug("án-lệ-01"), "non-ASCII slug");
    Assert.False(CanonicalUri.IsValidCaseLawSlug("an-le\n01"), "newline in slug");

    const string precedentId = "01950000-0000-7000-8000-000000000401";
    const string basisId1 = "01950000-0000-7000-8000-000000000411";
    const string basisId2 = "01950000-0000-7000-8000-000000000412";

    var searchJson = $$"""
        {
          "items": [
            {
              "id": "{{precedentId}}",
              "slug": "an-le-so-01-2016-al",
              "precedent_number": "01/2016/AL",
              "title": "Án lệ số 01/2016/AL về vụ án giết người",
              "decision_number": "220/QĐ-CA",
              "promulgated_date": "2016-04-06",
              "effective_date": "2016-06-01",
              "status": "active",
              "domain_slug": "hinh-su",
              "legal_issue": "Xác định tội danh đồng phạm giết người hay cố ý gây thương tích.",
              "situation_summary": "Bị cáo thuê người đánh nạn nhân nhưng không hạn chế hung khí.",
              "legal_solution": "Tòa án xác định bị cáo phải chịu trách nhiệm về tội giết người.",
              "source_url": "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND000001",
              "updated_at": "2026-12-19T10:00:00Z",
              "legal_basis_count": 2,
              "linked_legal_basis_count": 1
            }
          ],
          "total": 1,
          "page": 1,
          "limit": 20,
          "facets": {
            "domains": [{"domain_slug": "hinh-su", "count": 1}],
            "statuses": [{"status": "active", "count": 1}],
            "years": [{"year": 2016, "count": 1}]
          }
        }
        """;

    var detailJson = $$"""
        {
          "id": "{{precedentId}}",
          "slug": "an-le-so-01-2016-al",
          "precedent_number": "01/2016/AL",
          "title": "Án lệ số 01/2016/AL về vụ án giết người",
          "decision_number": "220/QĐ-CA",
          "promulgated_date": "2016-04-06",
          "effective_date": "2016-06-01",
          "status": "active",
          "domain_slug": "hinh-su",
          "legal_issue": "Xác định tội danh đồng phạm giết người hay cố ý gây thương tích.",
          "situation_summary": "Bị cáo thuê người đánh nạn nhân nhưng không hạn chế hung khí.",
          "legal_solution": "Tòa án xác định bị cáo phải chịu trách nhiệm về tội giết người.",
          "source_url": "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND000001",
          "updated_at": "2026-12-19T10:00:00Z",
          "legal_basis_count": 2,
          "linked_legal_basis_count": 1,
          "full_text": "Nội dung toàn văn Án lệ số 01/2016/AL...",
          "legal_bases": [
            {
              "id": "{{basisId1}}",
              "citation_text": "Điều 93 Bộ luật Hình sự năm 1999",
              "doc_uri": "vn/bl/2015/100-2015-qh13",
              "node_uri": "vn/bl/2015/100-2015-qh13/art-123",
              "linked_doc_title": "Bộ luật Hình sự",
              "ordinal": 0
            },
            {
              "id": "{{basisId2}}",
              "citation_text": "Nghị quyết số 04/2019/NQ-HĐTP",
              "doc_uri": null,
              "node_uri": null,
              "linked_doc_title": null,
              "ordinal": 1
            }
          ]
        }
        """;

    var capturedRest = new ConcurrentQueue<CapturedServerRequest>();
    var searchHits = 0;

    await using var restServer = new LoopbackHttpServer((req, _) =>
    {
        capturedRest.Enqueue(req);
        if (req.Method == "GET" && req.Path == "/v1/law/case-law")
        {
            if (Interlocked.Increment(ref searchHits) == 1)
            {
                return (503, """{"error":{"code":"INTERNAL_ERROR","message":"transient"}}""", []);
            }

            return (200, searchJson, []);
        }

        if (req.Method == "GET" && req.Path == "/v1/law/case-law/an-le-so-01-2016-al")
        {
            return (200, detailJson, []);
        }

        return (404, """{"error":{"code":"NOT_FOUND","message":"not found"}}""", []);
    });

    using var client = new DosLawClient("dos_sk_test_key", new DosLawClientOptions
    {
        BaseUrl = restServer.BaseUrl + "/v1/law",
        MaxRetries = 2,
        RetryBaseDelay = TimeSpan.FromMilliseconds(1),
    });

    // 3. REST SearchCaseLawPrecedentsAsync (with retry on 503 + all query params)
    var searchOut = await client.SearchCaseLawPrecedentsAsync(new CaseLawSearchInput
    {
        Q = "  giết người  ",
        Domain = CaseLawDomain.HinhSu,
        Status = CaseLawStatus.Active,
        Year = 2016,
        DocUri = "vn/bl/2015/100-2015-qh13",
        Page = 1,
        Limit = 20,
    });
    Assert.Equal(2, searchHits, "SearchCaseLawPrecedentsAsync should auto-retry on 503");
    Assert.Equal(1, searchOut.Total, "searchOut.Total");
    Assert.Equal(1, searchOut.Items.Count, "searchOut.Items.Count");
    Assert.Equal("an-le-so-01-2016-al", searchOut.Items[0].Slug, "searchOut.Items[0].Slug");
    Assert.Equal("01/2016/AL", searchOut.Items[0].PrecedentNumber, "PrecedentNumber");
    Assert.True(searchOut.Items[0].SourceUrl.StartsWith(LawConstants.AnleSourceUrlPrefix, StringComparison.Ordinal), "SourceUrl prefix");
    Assert.Equal(1, searchOut.Facets.Domains.Count, "Facets.Domains.Count");
    Assert.Equal(CaseLawDomain.HinhSu, searchOut.Facets.Domains[0].DomainSlug, "Facets.Domains[0].DomainSlug");
    Assert.Equal(CaseLawStatus.Active, searchOut.Facets.Statuses[0].Status, "Facets.Statuses[0].Status");
    Assert.Equal(2016, searchOut.Facets.Years[0].Year, "Facets.Years[0].Year");

    // Null input allowed
    var emptyOut = await client.SearchCaseLawPrecedentsAsync();
    Assert.Equal(1, emptyOut.Total, "empty SearchCaseLawPrecedentsAsync");

    // 4. REST GetCaseLawPrecedentAsync (string + input model overloads)
    var detail1 = await client.GetCaseLawPrecedentAsync("  an-le-so-01-2016-al  ");
    Assert.Equal("an-le-so-01-2016-al", detail1.Slug, "detail1.Slug");
    Assert.Equal("Nội dung toàn văn Án lệ số 01/2016/AL...", detail1.FullText, "detail1.FullText");
    Assert.Equal(2, detail1.LegalBases.Count, "detail1.LegalBases.Count");
    Assert.Equal("vn/bl/2015/100-2015-qh13", detail1.LegalBases[0].DocUri, "LegalBases[0].DocUri");
    Assert.True(detail1.LegalBases[1].DocUri is null && detail1.LegalBases[1].NodeUri is null, "LegalBases[1] nullable URIs");

    var detail2 = await client.GetCaseLawPrecedentAsync(new GetCaseLawPrecedentInput { Slug = "an-le-so-01-2016-al" });
    Assert.Equal(precedentId, detail2.Id, "detail2.Id");

    // 5. MCP search_precedents & get_precedent
    var calledTools = new ConcurrentQueue<string>();
    await using var mcpServer = new LoopbackHttpServer((req, _) =>
    {
        using var doc = JsonDocument.Parse(req.BodyText);
        var root = doc.RootElement;
        var method = root.GetProperty("method").GetString();
        var id = root.TryGetProperty("id", out var idEl) && idEl.ValueKind == JsonValueKind.Number ? idEl.GetInt64() : 0;

        if (method == "initialize")
        {
            return (200, $$"""{"jsonrpc":"2.0","id":{{id}},"result":{"protocolVersion":"2025-03-26","capabilities":{},"serverInfo":{"name":"mock","version":"1.0"} } }""",
                [("Mcp-Session-Id", "sess-caselaw-1")]);
        }

        if (method == "notifications/initialized")
        {
            return (202, "", []);
        }

        if (method == "tools/call")
        {
            var p = root.GetProperty("params");
            var name = p.GetProperty("name").GetString()!;
            calledTools.Enqueue(name);
            var payload = name == "search_precedents" ? searchJson : detailJson;
            return (200, $$"""
                {
                  "jsonrpc":"2.0","id":{{id}},
                  "result":{
                    "content":[{"type":"text","text":"ok"}],
                    "structuredContent":{{payload}}
                  }
                }
                """, []);
        }

        return (400, """{"jsonrpc":"2.0","id":0,"error":{"code":-32601,"message":"unknown"}}""", []);
    });

    using var mcp = new DosLawMcpClient("dos_sk_test_key", new DosLawMcpClientOptions
    {
        Endpoint = mcpServer.BaseUrl + "/mcp/law",
        MaxRetries = 0,
    });
    await mcp.InitializeAsync();

    var mcpSearchRes = await mcp.SearchPrecedentsAsync(new CaseLawSearchInput { Domain = CaseLawDomain.HinhSu, Page = 1, Limit = 10 });
    var mcpSearch = mcpSearchRes.DeserializeStructured<CaseLawSearchOutput>();
    Assert.Equal(1, mcpSearch.Total, "MCP search_precedents total");

    var mcpDetailRes = await mcp.GetPrecedentAsync(new GetCaseLawPrecedentInput { Slug = "an-le-so-01-2016-al" });
    var mcpDetail = mcpDetailRes.DeserializeStructured<CaseLawPrecedentDetail>();
    Assert.Equal("01/2016/AL", mcpDetail.PrecedentNumber, "MCP get_precedent precedent_number");

    var mcpDetailByStrRes = await mcp.GetPrecedentAsync("an-le-so-01-2016-al");
    Assert.Equal("an-le-so-01-2016-al", mcpDetailByStrRes.DeserializeStructured<CaseLawPrecedentDetail>().Slug, "MCP get_precedent string overload");

    Assert.True(calledTools.ToArray().SequenceEqual(["search_precedents", "get_precedent", "get_precedent"]), "MCP tool names");

    // 6. Strict client-side validation guards (REST & MCP)
    await Assert.ThrowsAsync<ArgumentException>(() => client.SearchCaseLawPrecedentsAsync(new CaseLawSearchInput { Q = new string('a', 301) }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.SearchCaseLawPrecedentsAsync(new CaseLawSearchInput { Domain = "unknown-domain" }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.SearchCaseLawPrecedentsAsync(new CaseLawSearchInput { Status = "archived" }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.SearchCaseLawPrecedentsAsync(new CaseLawSearchInput { Year = 1999 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.SearchCaseLawPrecedentsAsync(new CaseLawSearchInput { Year = 2101 }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.SearchCaseLawPrecedentsAsync(new CaseLawSearchInput { DocUri = "vn/bl/2015/100-2015-qh13/art-123" }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.SearchCaseLawPrecedentsAsync(new CaseLawSearchInput { Page = 0 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.SearchCaseLawPrecedentsAsync(new CaseLawSearchInput { Page = 201 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.SearchCaseLawPrecedentsAsync(new CaseLawSearchInput { Limit = 0 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.SearchCaseLawPrecedentsAsync(new CaseLawSearchInput { Limit = 51 }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.GetCaseLawPrecedentAsync("Invalid_Slug!"));
    await Assert.ThrowsAsync<ArgumentNullException>(() => client.GetCaseLawPrecedentAsync((GetCaseLawPrecedentInput)null!));
    await Assert.ThrowsAsync<ArgumentException>(() => mcp.SearchPrecedentsAsync(new CaseLawSearchInput { Domain = "bad" }));
    await Assert.ThrowsAsync<ArgumentException>(() => mcp.GetPrecedentAsync(new GetCaseLawPrecedentInput { Slug = "../etc/passwd" }));
    await Assert.ThrowsAsync<ArgumentNullException>(() => mcp.GetPrecedentAsync((GetCaseLawPrecedentInput)null!));
}

static async Task TestTemplatesRestMcpAndValidationAsync()
{
    // 1. Constants parity
    Assert.True(
        LawConstants.TemplateSourceTypes.SequenceEqual(["procedure_attachment", "statutory_appendix", "curated_contract"]),
        "TemplateSourceTypes exact order");
    Assert.True(
        LawConstants.TemplateSourceFilters.SequenceEqual(["all", "curated_contract", "procedure", "appendix"]),
        "TemplateSourceFilters exact order");
    Assert.True(
        LawConstants.TemplateLanguages.SequenceEqual(["vi", "vi-en"]),
        "TemplateLanguages exact order");
    Assert.True(
        LawConstants.CuratedContractCategories.SequenceEqual([
            "lao-dong-nhan-su",
            "thuong-mai-dich-vu",
            "bat-dong-san-thue",
            "doanh-nghiep-dau-tu",
            "dan-su",
        ]),
        "CuratedContractCategories exact order");
    Assert.True(
        LawConstants.TemplateEffectivenessStatuses.SequenceEqual(["valid", "amended", "expired", "not_yet_effective", "unknown"]),
        "TemplateEffectivenessStatuses exact order");
    Assert.True(
        LawConstants.TemplateStatusFilters.SequenceEqual(["all", "valid", "amended", "expired"]),
        "TemplateStatusFilters exact order");
    Assert.True(
        LawConstants.TemplateFileTypes.SequenceEqual(["docx", "doc", "pdf", "html"]),
        "TemplateFileTypes exact order");

    // 2. Template ID & Curated Template ID & Docx download path validators
    Assert.True(CanonicalUri.IsValidTemplateId("proc:1.000001_0"), "valid proc id");
    Assert.True(CanonicalUri.IsValidTemplateId("  app:vn-tt-2021-80-app-1  "), "trimmed valid app id");
    Assert.True(CanonicalUri.IsValidTemplateId("app:a"), "5-char min valid id");
    Assert.True(CanonicalUri.IsValidTemplateId("proc:" + new string('a', 191)), "196-char max valid id");
    Assert.True(CanonicalUri.IsValidTemplateId("curated:hop-dong-lao-dong"), "valid curated id via IsValidTemplateId");
    Assert.True(CanonicalUri.IsValidCuratedTemplateId("curated:a"), "9-char min valid curated id");
    Assert.True(CanonicalUri.IsValidCuratedTemplateId("  curated:hop-dong-lao-dong-2026  "), "trimmed valid curated id");
    Assert.True(CanonicalUri.IsValidCuratedTemplateId("curated:" + new string('a', 120)), "128-char max valid curated id");
    Assert.False(CanonicalUri.IsValidCuratedTemplateId("curated:" + new string('a', 121)), "129-char curated id rejected");
    Assert.False(CanonicalUri.IsValidCuratedTemplateId("curated:"), "8-char curated id too short");
    Assert.False(CanonicalUri.IsValidCuratedTemplateId("proc:1.000001_0"), "proc id rejected by IsValidCuratedTemplateId");
    Assert.False(CanonicalUri.IsValidCuratedTemplateId("app:vn-tt-2021-80-app-1"), "app id rejected by IsValidCuratedTemplateId");
    Assert.False(CanonicalUri.IsValidCuratedTemplateId("curated:Hop-Dong"), "uppercase curated id rejected");
    Assert.False(CanonicalUri.IsValidCuratedTemplateId("curated:hop_dong"), "underscore curated id rejected");
    Assert.False(CanonicalUri.IsValidCuratedTemplateId("curated:-hop-dong"), "leading hyphen curated id rejected");
    Assert.False(CanonicalUri.IsValidCuratedTemplateId("curated:hop-dong-"), "trailing hyphen curated id rejected");
    Assert.False(CanonicalUri.IsValidCuratedTemplateId("curated:hop--dong"), "double hyphen curated id rejected");
    Assert.False(CanonicalUri.IsValidCuratedTemplateId("curated:hop-dong\n"), "newline curated id rejected");
    Assert.False(CanonicalUri.IsValidCuratedTemplateId(null), "null curated id rejected");
    Assert.True(CanonicalUri.IsValidDocxDownloadPath("/v1/law/templates/curated:hop-dong-lao-dong/docx"), "valid docx download path");
    Assert.True(CanonicalUri.IsValidDocxDownloadPath("  /v1/law/templates/curated:a/docx  "), "trimmed valid docx download path");
    Assert.True(CanonicalUri.IsValidDocxDownloadPath("/v1/law/templates/curated:" + new string('a', 129) + "/docx"), "160-char docx path accepted");
    Assert.False(CanonicalUri.IsValidDocxDownloadPath("/v1/law/templates/curated:" + new string('a', 130) + "/docx"), "161-char docx path rejected");
    Assert.False(CanonicalUri.IsValidDocxDownloadPath("/v1/law/templates/proc:1.000001_0/docx"), "proc docx path rejected");
    Assert.False(CanonicalUri.IsValidDocxDownloadPath("/v1/law/templates/curated:hop-dong/pdf"), "non-docx path rejected");
    Assert.False(CanonicalUri.IsValidDocxDownloadPath("https://api.dos.ai/v1/law/templates/curated:hop-dong/docx"), "absolute URL rejected");
    Assert.False(CanonicalUri.IsValidDocxDownloadPath("/v1/law/templates/curated:hop-dong/docx\n"), "newline docx path rejected");
    Assert.False(CanonicalUri.IsValidDocxDownloadPath(null), "null docx path rejected");
    Assert.False(CanonicalUri.IsValidTemplateId(null), "null id");
    Assert.False(CanonicalUri.IsValidTemplateId(""), "empty id");
    Assert.False(CanonicalUri.IsValidTemplateId("   "), "blank id");
    Assert.False(CanonicalUri.IsValidTemplateId("app:"), "4-char too short");
    Assert.False(CanonicalUri.IsValidTemplateId("proc:" + new string('a', 192)), "exceeds regex 191-char suffix");
    Assert.False(CanonicalUri.IsValidTemplateId("other:12345"), "invalid prefix");
    Assert.False(CanonicalUri.IsValidTemplateId("PROC:12345"), "uppercase prefix");
    Assert.False(CanonicalUri.IsValidTemplateId("proc:-bad"), "leading hyphen in suffix");
    Assert.False(CanonicalUri.IsValidTemplateId("proc:.bad"), "leading dot in suffix");
    Assert.False(CanonicalUri.IsValidTemplateId("proc:_bad"), "leading underscore in suffix");
    Assert.False(CanonicalUri.IsValidTemplateId("proc:a/b"), "slash in id");
    Assert.False(CanonicalUri.IsValidTemplateId("proc:a\nb"), "newline in id");
    Assert.False(CanonicalUri.IsValidTemplateId("proc:1.0\n"), "trailing newline in id");

    // 3. Official gov download URL sanitizer
    Assert.Equal(
        "https://dichvucong.gov.vn/files/mau-01.docx",
        CanonicalUri.SanitizeOfficialGovDownloadUrl("  https://dichvucong.gov.vn/files/mau-01.docx  "),
        "*.gov.vn HTTPS");
    Assert.Equal(
        "https://csdl.dichvucong.gov.vn:443/forms/01.pdf?v=1",
        CanonicalUri.SanitizeOfficialGovDownloadUrl("https://csdl.dichvucong.gov.vn:443/forms/01.pdf?v=1"),
        "*.gov.vn explicit port 443");
    Assert.Equal(
        "https://vbpl.vn/FileData/mau.doc",
        CanonicalUri.SanitizeOfficialGovDownloadUrl("https://vbpl.vn/FileData/mau.doc"),
        "vbpl.vn HTTPS");
    Assert.Equal(
        "https://quochoi.vn/forms/mau.html",
        CanonicalUri.SanitizeOfficialGovDownloadUrl("https://quochoi.vn/forms/mau.html"),
        "quochoi.vn HTTPS");
    Assert.True(CanonicalUri.SanitizeOfficialGovDownloadUrl(null) is null, "null URL");
    Assert.True(CanonicalUri.SanitizeOfficialGovDownloadUrl("") is null, "empty URL");
    Assert.True(CanonicalUri.SanitizeOfficialGovDownloadUrl("http://dichvucong.gov.vn/mau.docx") is null, "HTTP rejected");
    Assert.True(CanonicalUri.SanitizeOfficialGovDownloadUrl("javascript:alert(1)") is null, "javascript scheme rejected");
    Assert.True(CanonicalUri.SanitizeOfficialGovDownloadUrl("https://gov.vn/mau.docx") is null, "bare gov.vn rejected");
    Assert.True(CanonicalUri.SanitizeOfficialGovDownloadUrl("https://evil-gov.vn/mau.docx") is null, "evil-gov.vn rejected");
    Assert.True(CanonicalUri.SanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn.evil.com/mau.docx") is null, "gov.vn suffix hijack rejected");
    Assert.True(CanonicalUri.SanitizeOfficialGovDownloadUrl("https://vbpl.vn.evil.com/mau.docx") is null, "vbpl.vn suffix hijack rejected");
    Assert.True(CanonicalUri.SanitizeOfficialGovDownloadUrl("https://www.vbpl.vn/FileData/mau.doc") is null, "vbpl.vn subdomain rejected");
    Assert.True(CanonicalUri.SanitizeOfficialGovDownloadUrl("https://sub.quochoi.vn/forms/mau.html") is null, "quochoi.vn subdomain rejected");
    Assert.True(CanonicalUri.SanitizeOfficialGovDownloadUrl("https://user:pass@dichvucong.gov.vn/mau.docx") is null, "credentials rejected");
    Assert.True(CanonicalUri.SanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn:8443/mau.docx") is null, "non-443 port rejected");
    Assert.True(CanonicalUri.SanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn/mau 01.docx") is null, "whitespace rejected");
    Assert.True(CanonicalUri.SanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn/mau\t01.docx") is null, "control char rejected");
    Assert.True(CanonicalUri.SanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn/" + new string('a', 2040)) is null, ">2048 chars rejected");

    var listJson = """
        {
          "items": [
            {
              "id": "proc:1.000001_0",
              "title": "Tờ khai thuế giá trị gia tăng (Mẫu số 01/GTGT)",
              "form_code": "01/GTGT",
              "source_type": "procedure_attachment",
              "domain": "tax",
              "issuing_body": "Bộ Tài chính",
              "legal_basis_doc_uri": "vn/tt/2021/80-2021-tt-btc",
              "legal_basis_doc_number": "80/2021/TT-BTC",
              "effectiveness_status": "valid",
              "download_url": "https://dichvucong.gov.vn/files/01-gtgt.docx",
              "file_type": "docx",
              "reader_node_uri": null,
              "procedure_code": "1.000001",
              "procedure_slug": "khai-thue-gtgt",
              "procedure_name": "Khai thuế giá trị gia tăng",
              "updated_at": "2026-12-20T00:00:00Z"
            }
          ],
          "pagination": {
            "page": 1,
            "limit": 20,
            "total_items": 1,
            "total_pages": 1
          },
          "as_of_date": "2026-12-20",
          "filters": {
            "q": "GTGT",
            "domain": "tax",
            "source_type": "procedure",
            "status": "valid"
          },
          "counts_by_source": {
            "all": 1,
            "procedure": 1,
            "appendix": 0
          },
          "available_domains": ["tax", "enterprise"]
        }
        """;

    var detailJson = """
        {
          "id": "proc:1.000001_0",
          "title": "Tờ khai thuế giá trị gia tăng (Mẫu số 01/GTGT)",
          "form_code": "01/GTGT",
          "source_type": "procedure_attachment",
          "domain": "tax",
          "issuing_body": "Bộ Tài chính",
          "legal_basis_doc_uri": "vn/tt/2021/80-2021-tt-btc",
          "legal_basis_doc_number": "80/2021/TT-BTC",
          "effectiveness_status": "valid",
          "download_url": "https://dichvucong.gov.vn/files/01-gtgt.docx",
          "file_type": "docx",
          "reader_node_uri": null,
          "procedure_code": "1.000001",
          "procedure_slug": "khai-thue-gtgt",
          "procedure_name": "Khai thuế giá trị gia tăng",
          "updated_at": "2026-12-20T00:00:00Z",
          "as_of_date": "2026-12-20",
          "file_name": "01-gtgt.docx",
          "component_name": "Tờ khai thuế GTGT",
          "preview_text": "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM...",
          "legal_bases": [
            {
              "doc_uri": "vn/tt/2021/80-2021-tt-btc",
              "doc_number": "80/2021/TT-BTC",
              "doc_title": "Thông tư 80/2021/TT-BTC",
              "effectiveness_status": "valid"
            }
          ],
          "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000001"
        }
        """;

    var capturedRest = new ConcurrentQueue<CapturedServerRequest>();
    var listHits = 0;

    await using var restServer = new LoopbackHttpServer((req, _) =>
    {
        capturedRest.Enqueue(req);
        if (req.Method == "GET" && req.Path == "/v1/law/templates")
        {
            if (Interlocked.Increment(ref listHits) == 1)
            {
                return (503, """{"error":{"code":"INTERNAL_ERROR","message":"transient"}}""", []);
            }

            return (200, listJson, []);
        }

        if (req.Method == "GET" && req.Path == "/v1/law/templates/proc%3A1.000001_0")
        {
            return (200, detailJson, []);
        }

        return (404, """{"error":{"code":"NOT_FOUND","message":"not found"}}""", []);
    });

    using var client = new DosLawClient("dos_sk_test_key", new DosLawClientOptions
    {
        BaseUrl = restServer.BaseUrl + "/v1/law",
        MaxRetries = 2,
        RetryBaseDelay = TimeSpan.FromMilliseconds(1),
    });

    // 4. REST ListTemplatesAsync (verifies retry on 503 + query encoding)
    var listed = await client.ListTemplatesAsync(new ListTemplatesRequest
    {
        Q = "GTGT",
        Domain = "tax",
        SourceType = TemplateSourceFilter.Procedure,
        Status = TemplateStatusFilter.Valid,
        AsOfDate = "2026-12-20",
        Page = 1,
        Limit = 20,
    });
    Assert.Equal(2, listHits, "ListTemplatesAsync should auto-retry on 503");
    Assert.Equal(1, listed.Items.Count, "listed.Items.Count");
    Assert.Equal("proc:1.000001_0", listed.Items[0].Id, "listed.Items[0].Id");
    Assert.Equal(TemplateSourceType.ProcedureAttachment, listed.Items[0].SourceType, "SourceType");
    Assert.Equal(TemplateEffectivenessStatus.Valid, listed.Items[0].EffectivenessStatus, "EffectivenessStatus");
    Assert.Equal(TemplateFileType.Docx, listed.Items[0].FileType, "FileType");
    Assert.Equal(1, listed.Pagination.TotalItems, "Pagination.TotalItems");
    Assert.Equal(1, listed.CountsBySource?.Procedure ?? 0, "CountsBySource.Procedure");
    Assert.Equal(2, listed.AvailableDomains.Count, "AvailableDomains.Count");

    // 5. REST GetTemplateByIdAsync (verifies ':' encoded as %3A on wire + as_of_date query)
    var detail = await client.GetTemplateByIdAsync("  proc:1.000001_0  ", asOfDate: "2026-12-20");
    Assert.Equal("proc:1.000001_0", detail.Id, "detail.Id");
    Assert.Equal("01-gtgt.docx", detail.FileName, "detail.FileName");
    Assert.Equal(1, detail.LegalBases.Count, "detail.LegalBases.Count");
    Assert.Equal("80/2021/TT-BTC", detail.LegalBases[0].DocNumber, "LegalBases[0].DocNumber");

    var detail2 = await client.GetTemplateByIdAsync(new GetTemplateRequest { Id = "proc:1.000001_0" });
    Assert.Equal("proc:1.000001_0", detail2.Id, "detail2.Id");

    var detailReq = capturedRest.First(r => r.Path == "/v1/law/templates/proc%3A1.000001_0");
    Assert.True(detailReq.RawQuery.Contains("as_of_date=2026-12-20", StringComparison.Ordinal), "as_of_date forwarded on wire");

    // 6. MCP search_templates & get_template
    var calledTools = new ConcurrentQueue<string>();
    await using var mcpServer = new LoopbackHttpServer((req, _) =>
    {
        using var doc = JsonDocument.Parse(req.BodyText);
        var root = doc.RootElement;
        var method = root.GetProperty("method").GetString();
        var id = root.TryGetProperty("id", out var idEl) && idEl.ValueKind == JsonValueKind.Number ? idEl.GetInt64() : 0;

        if (method == "initialize")
        {
            return (200, $$"""{"jsonrpc":"2.0","id":{{id}},"result":{"protocolVersion":"2025-03-26","capabilities":{},"serverInfo":{"name":"mock","version":"1.0"} } }""",
                [("Mcp-Session-Id", "sess-tpl-1")]);
        }

        if (method == "notifications/initialized")
        {
            return (202, "", []);
        }

        if (method == "tools/call")
        {
            var p = root.GetProperty("params");
            var name = p.GetProperty("name").GetString()!;
            calledTools.Enqueue(name);
            if (name == "search_templates")
            {
                return (200, $$"""{"jsonrpc":"2.0","id":{{id}},"result":{"content":[{"type":"text","text":"ok"}],"structuredContent":{{listJson}} } }""", []);
            }

            if (name == "get_template")
            {
                return (200, $$"""{"jsonrpc":"2.0","id":{{id}},"result":{"content":[{"type":"text","text":"ok"}],"structuredContent":{{detailJson}} } }""", []);
            }
        }

        return (400, """{"jsonrpc":"2.0","id":0,"error":{"code":-32601,"message":"unknown"}}""", []);
    });

    using var mcp = new DosLawMcpClient("dos_sk_test_key", new DosLawMcpClientOptions
    {
        Endpoint = mcpServer.BaseUrl + "/mcp/law",
        MaxRetries = 0,
    });
    await mcp.InitializeAsync();

    var mcpListRes = await mcp.SearchTemplatesAsync(new ListTemplatesRequest
    {
        Q = "GTGT",
        SourceType = TemplateSourceFilter.Procedure,
        Status = TemplateStatusFilter.Valid,
    });
    var mcpListed = mcpListRes.DeserializeStructured<TemplatesListResponse>();
    Assert.Equal(1, mcpListed.Items.Count, "MCP search_templates Items.Count");

    var mcpDetailRes = await mcp.GetTemplateAsync("proc:1.000001_0", asOfDate: "2026-12-20");
    var mcpDetail = mcpDetailRes.DeserializeStructured<TemplateDetail>();
    Assert.Equal("proc:1.000001_0", mcpDetail.Id, "MCP get_template Id");
    Assert.True(calledTools.ToArray().SequenceEqual(["search_templates", "get_template"]), "MCP template tool names");

    // 7. Strict client-side validation guards (REST & MCP)
    await Assert.ThrowsAsync<ArgumentException>(() => client.ListTemplatesAsync(new ListTemplatesRequest { Q = new string('a', 201) }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.ListTemplatesAsync(new ListTemplatesRequest { Domain = new string('d', 161) }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.ListTemplatesAsync(new ListTemplatesRequest { SourceType = "invalid" }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.ListTemplatesAsync(new ListTemplatesRequest { Status = "not_yet_effective" }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.ListTemplatesAsync(new ListTemplatesRequest { AsOfDate = "2026-02-30" }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.ListTemplatesAsync(new ListTemplatesRequest { Page = 0 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.ListTemplatesAsync(new ListTemplatesRequest { Page = 1001 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.ListTemplatesAsync(new ListTemplatesRequest { Limit = 0 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.ListTemplatesAsync(new ListTemplatesRequest { Limit = 101 }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.GetTemplateByIdAsync("bad:id"));
    await Assert.ThrowsAsync<ArgumentException>(() => client.GetTemplateByIdAsync("proc:1.000001_0", asOfDate: "bad-date"));
    await Assert.ThrowsAsync<ArgumentNullException>(() => client.GetTemplateByIdAsync((GetTemplateRequest)null!));
    await Assert.ThrowsAsync<ArgumentException>(() => mcp.SearchTemplatesAsync(new ListTemplatesRequest { SourceType = "bad" }));
    await Assert.ThrowsAsync<ArgumentException>(() => mcp.GetTemplateAsync("../etc/passwd"));
    await Assert.ThrowsAsync<ArgumentNullException>(() => mcp.GetTemplateAsync((GetTemplateRequest)null!));

    // 8. Curated Contract Templates structured models + binary .docx export (#11357)
    var curatedListJson = """
        {
          "items": [
            {
              "id": "curated:hop-dong-lao-dong",
              "title": "Hợp đồng lao động không xác định thời hạn",
              "source_type": "curated_contract",
              "domain": "labor",
              "effectiveness_status": "valid",
              "file_type": "docx",
              "language": "vi-en",
              "category": "lao-dong-nhan-su",
              "summary": "Mẫu hợp đồng lao động chuẩn Bộ luật Lao động 2019",
              "placeholders": ["{{employer_name}}", "{{employee_name}}"],
              "docx_download_path": "/v1/law/templates/curated:hop-dong-lao-dong/docx",
              "updated_at": "2026-12-20T00:00:00Z"
            }
          ],
          "pagination": { "page": 1, "limit": 20, "total_items": 1, "total_pages": 1 },
          "as_of_date": "2026-12-20",
          "filters": { "q": null, "domain": null, "source_type": "curated_contract", "status": "all" },
          "counts_by_source": { "all": 10, "procedure": 5, "appendix": 3, "curated_contract": 2 },
          "available_domains": ["labor"]
        }
        """;

    var curatedDetailJson = """
        {
          "id": "curated:hop-dong-lao-dong",
          "title": "Hợp đồng lao động không xác định thời hạn",
          "source_type": "curated_contract",
          "domain": "labor",
          "effectiveness_status": "valid",
          "file_type": "docx",
          "as_of_date": "2026-12-20",
          "language": "vi-en",
          "category": "lao-dong-nhan-su",
          "summary": "Mẫu hợp đồng lao động chuẩn Bộ luật Lao động 2019",
          "placeholders": ["{{employer_name}}", "{{employee_name}}"],
          "sections": [
            {
              "heading": "Điều 1. Công việc và địa điểm làm việc",
              "heading_en": "Article 1. Job and Workplace",
              "clauses": ["Bên B làm việc tại trụ sở Bên A."],
              "clauses_en": ["Party B works at Party A's headquarters."],
              "legal_basis": "Điều 21 Bộ luật Lao động 2019",
              "order": 1
            }
          ],
          "curated_legal_bases": [
            {
              "doc_uri": "vn/bl/2019/45-2019-qh14",
              "doc_number": "45/2019/QH14",
              "doc_title": "Bộ luật Lao động 2019",
              "article": "Điều 21",
              "note": "Nội dung chủ yếu của hợp đồng lao động",
              "effectiveness_status": "valid"
            }
          ],
          "compliance_notes": ["Kiểm tra mức lương tối thiểu vùng hiện hành."],
          "docx_download_path": "/v1/law/templates/curated:hop-dong-lao-dong/docx",
          "legal_bases": []
        }
        """;

    // Includes PKZIP magic header + non-UTF-8 binary bytes to prove verbatim byte preservation.
    byte[] fakeDocxBytes = [0x50, 0x4B, 0x03, 0x04, 0x14, 0x00, 0xFF, 0xFE, 0x00, 0x80, 0x99, 0xAB];
    var docxHits = 0;
    var capturedDocx = new ConcurrentQueue<CapturedServerRequest>();

    await using var curatedServer = new LoopbackHttpServer((req, _) =>
    {
        capturedDocx.Enqueue(req);
        if (req.Method == "GET" && req.Path == "/v1/law/templates")
        {
            return (200, Encoding.UTF8.GetBytes(curatedListJson), [("Content-Type", "application/json; charset=utf-8")]);
        }

        if (req.Method == "GET" && req.Path == "/v1/law/templates/curated%3Ahop-dong-lao-dong")
        {
            return (200, Encoding.UTF8.GetBytes(curatedDetailJson), [("Content-Type", "application/json; charset=utf-8")]);
        }

        if (req.Method == "GET" && req.Path == "/v1/law/templates/curated%3Ahop-dong-lao-dong/docx")
        {
            if (Interlocked.Increment(ref docxHits) == 1)
            {
                return (503, Encoding.UTF8.GetBytes("""{"error":{"code":"INTERNAL_ERROR","message":"transient"}}"""),
                    [("Content-Type", "application/json; charset=utf-8")]);
            }

            return (200, fakeDocxBytes, [
                ("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
                ("Content-Disposition", "attachment; filename=\"hop-dong-lao-dong.docx\""),
                ("X-Request-Id", "req-docx-001"),
            ]);
        }

        if (req.Method == "GET" && req.Path == "/v1/law/templates/curated%3Aunicode-name/docx")
        {
            return (200, fakeDocxBytes, [
                ("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
                ("Content-Disposition", "attachment; filename*=UTF-8''hop-dong-2026.docx"),
                ("X-Request-Id", "req-docx-002"),
            ]);
        }

        if (req.Method == "GET" && req.Path == "/v1/law/templates/curated%3Amissing-tpl/docx")
        {
            return (404, Encoding.UTF8.GetBytes("""{"error":{"type":"not_found","code":"NOT_FOUND","message":"Curated template not found","request_id":"req-docx-404"}}"""),
                [("Content-Type", "application/json; charset=utf-8"), ("X-Request-Id", "req-docx-404")]);
        }

        return (404, Encoding.UTF8.GetBytes("""{"error":{"code":"NOT_FOUND","message":"not found"}}"""),
            [("Content-Type", "application/json; charset=utf-8")]);
    });

    using var curatedClient = new DosLawClient("dos_sk_test_key", new DosLawClientOptions
    {
        BaseUrl = curatedServer.BaseUrl + "/v1/law",
        MaxRetries = 2,
        RetryBaseDelay = TimeSpan.FromMilliseconds(1),
    });

    var curatedList = await curatedClient.ListTemplatesAsync(new ListTemplatesRequest
    {
        SourceType = TemplateSourceFilter.CuratedContract,
    });
    Assert.Equal(1, curatedList.Items.Count, "curatedList.Items.Count");
    Assert.Equal(TemplateSourceType.CuratedContract, curatedList.Items[0].SourceType, "curated SourceType");
    Assert.Equal(TemplateLanguage.ViEn, curatedList.Items[0].Language, "curated Language");
    Assert.Equal(CuratedContractCategory.LaoDongNhanSu, curatedList.Items[0].Category, "curated Category");
    Assert.Equal(2, curatedList.CountsBySource?.CuratedContract, "CountsBySource.CuratedContract");
    Assert.True(CanonicalUri.IsValidDocxDownloadPath(curatedList.Items[0].DocxDownloadPath), "DocxDownloadPath valid");

    var curatedDetail = await curatedClient.GetTemplateByIdAsync("curated:hop-dong-lao-dong");
    Assert.Equal("curated:hop-dong-lao-dong", curatedDetail.Id, "curatedDetail.Id");
    Assert.Equal(1, curatedDetail.Sections?.Count, "curatedDetail.Sections.Count");
    Assert.Equal("Article 1. Job and Workplace", curatedDetail.Sections?[0].HeadingEn, "curatedDetail.Sections[0].HeadingEn");
    Assert.Equal(1, curatedDetail.CuratedLegalBases?.Count, "curatedDetail.CuratedLegalBases.Count");
    Assert.Equal("Điều 21", curatedDetail.CuratedLegalBases?[0].Article, "curatedDetail.CuratedLegalBases[0].Article");
    Assert.Equal(1, curatedDetail.ComplianceNotes?.Count, "curatedDetail.ComplianceNotes.Count");

    var docx = await curatedClient.DownloadTemplateDocxAsync("  curated:hop-dong-lao-dong  ");
    Assert.Equal(2, docxHits, "DownloadTemplateDocxAsync should auto-retry on 503");
    Assert.True(docx.Data.SequenceEqual(fakeDocxBytes), "DownloadTemplateDocxAsync must preserve raw binary bytes");
    Assert.Equal("application/vnd.openxmlformats-officedocument.wordprocessingml.document", docx.ContentType, "docx.ContentType");
    Assert.Equal("attachment; filename=\"hop-dong-lao-dong.docx\"", docx.ContentDisposition, "docx.ContentDisposition");
    Assert.Equal("hop-dong-lao-dong.docx", docx.Filename, "docx.Filename");
    Assert.Equal("req-docx-001", docx.RequestId, "docx.RequestId");

    var docxStar = await curatedClient.DownloadTemplateDocxAsync("curated:unicode-name");
    Assert.Equal("hop-dong-2026.docx", docxStar.Filename, "RFC 5987 filename* parsed");

    var apiErr = await Assert.ThrowsAsync<LawApiException>(() => curatedClient.DownloadTemplateDocxAsync("curated:missing-tpl"));
    Assert.Equal(404, apiErr.StatusCode, "docx 404 status");
    Assert.Equal(LawErrorCode.NotFound, apiErr.Code, "docx 404 error code");
    Assert.Equal("req-docx-404", apiErr.RequestId, "docx 404 requestId");

    await Assert.ThrowsAsync<ArgumentException>(() => curatedClient.DownloadTemplateDocxAsync("proc:1.000001_0"));
    await Assert.ThrowsAsync<ArgumentException>(() => curatedClient.DownloadTemplateDocxAsync("app:vn-tt-2021-80-app-1"));
    await Assert.ThrowsAsync<ArgumentException>(() => curatedClient.DownloadTemplateDocxAsync("curated:Bad_Slug"));
    await Assert.ThrowsAsync<ArgumentException>(() => curatedClient.DownloadTemplateDocxAsync(""));
}

static async Task TestCatalogQueryAndDegradedFlagAsync()
{
    Assert.Equal(160, LawConstants.CatalogQueryMaxLength, "CatalogQueryMaxLength");

    var seenQueries = new ConcurrentQueue<string>();
    var responseIndex = 0;
    string[] payloads =
    [
        """{"items":[],"pagination":{"page":1,"limit":20,"total_items":0,"total_pages":0},"facets":{"total_documents":0,"counts_by_domain":[],"counts_by_doc_type":[]},"as_of_date":"2026-12-20","degraded":true}""",
        """{"items":[],"pagination":{"page":1,"limit":20,"total_items":0,"total_pages":0},"facets":{"total_documents":0,"counts_by_domain":[],"counts_by_doc_type":[]},"as_of_date":"2026-12-20","degraded":false}""",
        """{"items":[],"pagination":{"page":1,"limit":20,"total_items":0,"total_pages":0},"facets":{"total_documents":0,"counts_by_domain":[],"counts_by_doc_type":[]},"as_of_date":"2026-12-20"}""",
    ];

    await using var server = new LoopbackHttpServer((req, _) =>
    {
        seenQueries.Enqueue(req.RawQuery);
        var idx = Interlocked.Increment(ref responseIndex) - 1;
        var body = payloads[Math.Min(idx, payloads.Length - 1)];
        return (200, body, Array.Empty<(string, string)>());
    });

    using var client = new DosLawClient("dos_sk_test", new DosLawClientOptions
    {
        BaseUrl = server.BaseUrl + "/v1/law",
        MaxRetries = 0,
    });

    // 1. Trimmed q forwarded + degraded=true deserialized
    var res1 = await client.BrowseCatalogAsync(new BrowseCatalogRequest
    {
        Domain = "tax",
        Q = "  hóa đơn điện tử  ",
    });
    Assert.Equal(true, res1.Degraded, "CatalogResponse.Degraded true");
    Assert.True(seenQueries.TryDequeue(out var q1), "expected query 1");
    Assert.True(
        q1!.Contains("domain=tax", StringComparison.Ordinal) &&
        q1.Contains("q=" + Uri.EscapeDataString("hóa đơn điện tử"), StringComparison.Ordinal),
        $"trimmed q must be forwarded on wire, got '{q1}'");

    // 2. Whitespace-only q cleanly omitted + degraded=false deserialized
    var res2 = await client.BrowseCatalogAsync(new BrowseCatalogRequest
    {
        Domain = "tax",
        Q = "   \t\n  ",
    });
    Assert.Equal(false, res2.Degraded, "CatalogResponse.Degraded false");
    Assert.True(seenQueries.TryDequeue(out var q2), "expected query 2");
    Assert.False(q2!.Contains("q=", StringComparison.Ordinal), $"whitespace-only q must be omitted, got '{q2}'");

    // 3. Exact 160-char trimmed q (with surrounding whitespace) succeeds + omitted degraded -> null
    var exact160 = new string('a', LawConstants.CatalogQueryMaxLength);
    var res3 = await client.BrowseCatalogAsync(new BrowseCatalogRequest
    {
        Q = "  " + exact160 + "  ",
    });
    Assert.Equal((bool?)null, res3.Degraded, "CatalogResponse.Degraded null when omitted");
    Assert.True(seenQueries.TryDequeue(out var q3), "expected query 3");
    Assert.Equal("?q=" + exact160, q3, "exact 160-char trimmed q forwarded");

    // 4. Trimmed length > 160 throws ArgumentException before sending HTTP request
    var countBefore = responseIndex;
    await Assert.ThrowsAsync<ArgumentException>(() => client.BrowseCatalogAsync(new BrowseCatalogRequest
    {
        Q = new string('a', LawConstants.CatalogQueryMaxLength + 1),
    }));
    Assert.Equal(countBefore, responseIndex, "q > 160 must fail client-side with 0 HTTP calls");
}

static async Task TestHsTariffRestMcpAndValidationAsync()
{
    // 1. Constants parity
    string[] expected21Regimes =
    [
        "MFN", "NORMAL", "EXPORT", "VAT", "SCT",
        "ATIGA", "ACFTA", "AJCEP", "VJEPA", "AKFTA", "AANZFTA", "AIFTA",
        "VKFTA", "VCFTA", "VN_EAEU", "CPTPP", "EVFTA", "UKVFTA", "RCEP", "AHKFTA", "VIFTA",
    ];
    string[] expected16Fta =
    [
        "ATIGA", "ACFTA", "AJCEP", "VJEPA", "AKFTA", "AANZFTA", "AIFTA",
        "VKFTA", "VCFTA", "VN_EAEU", "CPTPP", "EVFTA", "UKVFTA", "RCEP", "AHKFTA", "VIFTA",
    ];
    Assert.Equal(21, LawConstants.HsTariffRegimes.Count, "HsTariffRegimes count");
    Assert.True(LawConstants.HsTariffRegimes.SequenceEqual(expected21Regimes, StringComparer.Ordinal), "HsTariffRegimes exact order");
    Assert.Equal(16, LawConstants.HsFtaRegimes.Count, "HsFtaRegimes count");
    Assert.True(LawConstants.HsFtaRegimes.SequenceEqual(expected16Fta, StringComparer.Ordinal), "HsFtaRegimes exact order");
    Assert.True(LawConstants.HsCodeLevels.SequenceEqual([2, 4, 6, 8]), "HsCodeLevels exact order");
    Assert.True(LawConstants.HsTariffCurrencies.SequenceEqual(["VND", "USD"], StringComparer.Ordinal), "HsTariffCurrencies exact order");
    Assert.True(LawConstants.HsMcpToolNames.SequenceEqual(["search_hs_codes", "get_hs_tariff"], StringComparer.Ordinal), "HsMcpToolNames exact order");

    // 2. Normalization & helper guards
    Assert.Equal("85", CanonicalUri.NormalizeHsCodeInput("85"), "2-digit HS");
    Assert.Equal("8517", CanonicalUri.NormalizeHsCodeInput("8517"), "4-digit HS");
    Assert.Equal("851713", CanonicalUri.NormalizeHsCodeInput("8517.13"), "6-digit HS dotted");
    Assert.Equal("85171300", CanonicalUri.NormalizeHsCodeInput("  8517.13.00  "), "8-digit HS dotted trimmed");
    Assert.Equal("85171300", CanonicalUri.NormalizeHsCodeInput("8517 13 00"), "8-digit HS spaced");
    Assert.True(CanonicalUri.NormalizeHsCodeInput(null) is null, "null HS rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("") is null, "empty HS rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("   ") is null, "blank HS rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("...") is null, "dots-only HS rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("8") is null, "1-digit HS rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("851") is null, "3-digit HS rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("85171") is null, "5-digit HS rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("8517130") is null, "7-digit HS rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("851713009") is null, "9-digit HS rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("8517.13.00\n") is null, "newline HS rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("8517\t1300") is null, "tab control char HS rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("8517\r1300") is null, "CR control char HS rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("\uff18\uff15\uff11\uff17") is null, "fullwidth Unicode digits rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("\u0668\u0665\u0661\u0667") is null, "Arabic-Indic Unicode digits rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("8517A") is null, "letters rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("../8517") is null, "path traversal rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("8517/13") is null, "slash rejected");
    Assert.True(CanonicalUri.NormalizeHsCodeInput("\u00A08517") is null, "NBSP rejected");

    Assert.True(CanonicalUri.IsValidHsCode("8517.13.00"), "IsValidHsCode valid");
    Assert.False(CanonicalUri.IsValidHsCode("8517-13"), "IsValidHsCode rejects hyphen");

    foreach (var r in expected16Fta)
    {
        Assert.True(CanonicalUri.IsHsFtaRegime(r), $"IsHsFtaRegime({r}) should be true");
    }

    foreach (var nonFta in new[] { "MFN", "NORMAL", "EXPORT", "VAT", "SCT", "evfta", "EVFTA\n", "", null })
    {
        Assert.False(CanonicalUri.IsHsFtaRegime(nonFta), $"IsHsFtaRegime({nonFta}) should be false");
    }

    Assert.True(CanonicalUri.IsValidHsChapter("01"), "IsValidHsChapter 01");
    Assert.True(CanonicalUri.IsValidHsChapter("  85  "), "IsValidHsChapter trimmed");
    Assert.False(CanonicalUri.IsValidHsChapter("8"), "IsValidHsChapter 1-digit");
    Assert.False(CanonicalUri.IsValidHsChapter("851"), "IsValidHsChapter 3-digit");
    Assert.False(CanonicalUri.IsValidHsChapter("85\n"), "IsValidHsChapter newline");
    Assert.False(CanonicalUri.IsValidHsChapter("\u00A085"), "IsValidHsChapter NBSP");
    Assert.False(CanonicalUri.IsValidHsChapter("\uff18\uff15"), "IsValidHsChapter fullwidth");
    Assert.False(CanonicalUri.IsValidHsChapter(null), "IsValidHsChapter null");

    Assert.True(CanonicalUri.IsSafeHsSourceUrl("https://customs.gov.vn/hs/85171300"), "IsSafeHsSourceUrl valid https");
    Assert.True(CanonicalUri.IsSafeHsSourceUrl("https://wtocenter.vn:443/fta?code=8517"), "IsSafeHsSourceUrl valid https with port");
    Assert.False(CanonicalUri.IsSafeHsSourceUrl("http://customs.gov.vn/hs/85171300"), "IsSafeHsSourceUrl rejects http");
    Assert.False(CanonicalUri.IsSafeHsSourceUrl("javascript:alert(1)"), "IsSafeHsSourceUrl rejects javascript:");
    Assert.False(CanonicalUri.IsSafeHsSourceUrl("https://user:pass@customs.gov.vn/hs"), "IsSafeHsSourceUrl rejects credentials");
    Assert.False(CanonicalUri.IsSafeHsSourceUrl("https://customs.gov.vn:/hs"), "IsSafeHsSourceUrl rejects empty port");
    Assert.False(CanonicalUri.IsSafeHsSourceUrl("https://customs.gov.vn/hs 1"), "IsSafeHsSourceUrl rejects whitespace");
    Assert.False(CanonicalUri.IsSafeHsSourceUrl("https://customs.gov.vn/hs\r\n"), "IsSafeHsSourceUrl rejects trailing CRLF");
    Assert.False(CanonicalUri.IsSafeHsSourceUrl("\nhttps://customs.gov.vn/hs"), "IsSafeHsSourceUrl rejects leading LF");
    Assert.False(CanonicalUri.IsSafeHsSourceUrl(null), "IsSafeHsSourceUrl rejects null");

    // 3. Loopback REST tests for GET /hs-codes, GET /hs-codes/{code}, POST /hs-codes/calculate
    var searchJson = """
        {
          "items": [
            {
              "code": "85171300",
              "code_formatted": "8517.13.00",
              "chapter": "85",
              "level": 8,
              "parent_code": "851713",
              "description_vi": "Điện thoại thông minh",
              "description_en": "Smartphones",
              "unit_vi": "Chiếc",
              "unit_en": "Unit",
              "mfn_rate_pct": 0,
              "mfn_rate_text": "0%",
              "best_fta_regime": "EVFTA",
              "best_fta_rate_pct": 0,
              "best_fta_rate_text": "0%",
              "best_fta_co_form": "EUR.1",
              "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
              "source_url": "https://customs.gov.vn/hs/85171300",
              "valid_range": ["2023-07-15", null],
              "updated_at": "2026-12-20T00:00:00Z"
            }
          ],
          "total": 1,
          "page": 1,
          "limit": 20,
          "as_of": "2026-12-20"
        }
        """;

    var detailJson = """
        {
          "code": "85171300",
          "code_formatted": "8517.13.00",
          "chapter": "85",
          "level": 8,
          "parent_code": "851713",
          "description_vi": "Điện thoại thông minh",
          "description_en": "Smartphones",
          "unit_vi": "Chiếc",
          "unit_en": "Unit",
          "mfn_rate_pct": 0,
          "mfn_rate_text": "0%",
          "best_fta_regime": "EVFTA",
          "best_fta_rate_pct": 0,
          "best_fta_rate_text": "0%",
          "best_fta_co_form": "EUR.1",
          "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
          "source_url": "https://customs.gov.vn/hs/85171300",
          "valid_range": ["2023-07-15", null],
          "updated_at": "2026-12-20T00:00:00Z",
          "as_of": "2026-12-20",
          "breadcrumb": [
            { "code": "85", "code_formatted": "85", "level": 2, "description_vi": "Máy điện và thiết bị điện", "description_en": "Electrical machinery" }
          ],
          "children": [],
          "rates": [
            {
              "id": "01950000-0000-7000-8000-000000000101",
              "hs_code": "85171300",
              "regime": "EVFTA",
              "rate_pct": 0,
              "rate_text": "0%",
              "in_quota_rate_pct": null,
              "out_quota_rate_pct": null,
              "co_form": "EUR.1",
              "source_doc_uri": "vn/nd/2022/116-2022-nd-cp",
              "source_url": "https://customs.gov.vn/fta/evfta",
              "notes": null,
              "effective_year": 2026,
              "is_overlay": false,
              "valid_range": ["2026-01-01", "2026-12-31"],
              "updated_at": "2026-12-20T00:00:00Z"
            }
          ],
          "best_preferential_rate": {
            "id": "01950000-0000-7000-8000-000000000101",
            "hs_code": "85171300",
            "regime": "EVFTA",
            "rate_pct": 0,
            "rate_text": "0%",
            "in_quota_rate_pct": null,
            "out_quota_rate_pct": null,
            "co_form": "EUR.1",
            "source_doc_uri": "vn/nd/2022/116-2022-nd-cp",
            "source_url": "https://customs.gov.vn/fta/evfta",
            "notes": null,
            "effective_year": 2026,
            "is_overlay": false,
            "valid_range": ["2026-01-01", "2026-12-31"],
            "updated_at": "2026-12-20T00:00:00Z"
          }
        }
        """;

    var calcJson = """
        {
          "hs_code": "85171300",
          "code_formatted": "8517.13.00",
          "description_vi": "Điện thoại thông minh",
          "as_of": "2026-12-20",
          "regime": "EVFTA",
          "co_form": "EUR.1",
          "currency": "USD",
          "cif_value": 10000,
          "exchange_rate_vnd": 25000,
          "cif_value_vnd": 250000000,
          "import_duty_rate_pct": 0,
          "import_duty_rate_text": "0%",
          "import_duty_vnd": 0,
          "sct_rate_pct": null,
          "sct_vnd": 0,
          "vat_rate_pct": 10,
          "vat_rate_text": "10%",
          "vat_vnd": 25000000,
          "total_tax_vnd": 25000000,
          "landed_cost_vnd": 275000000,
          "source_doc_uri": "vn/nd/2022/116-2022-nd-cp",
          "notes": null
        }
        """;

    var capturedRest = new ConcurrentQueue<CapturedServerRequest>();
    var searchHits = 0;

    await using var restServer = new LoopbackHttpServer((req, _) =>
    {
        capturedRest.Enqueue(req);
        if (req.Method == "GET" && req.Path == "/v1/law/hs-codes")
        {
            if (Interlocked.Increment(ref searchHits) == 1)
            {
                return (503, """{"error":{"code":"INTERNAL_ERROR","message":"transient"}}""", []);
            }

            return (200, searchJson, []);
        }

        if (req.Method == "GET" && req.Path == "/v1/law/hs-codes/85171300")
        {
            return (200, detailJson, []);
        }

        if (req.Method == "POST" && req.Path == "/v1/law/hs-codes/calculate")
        {
            return (200, calcJson, []);
        }

        return (404, """{"error":{"code":"NOT_FOUND","message":"not found"}}""", []);
    });

    using var client = new DosLawClient("dos_sk_test_key", new DosLawClientOptions
    {
        BaseUrl = restServer.BaseUrl + "/v1/law",
        MaxRetries = 2,
        RetryBaseDelay = TimeSpan.FromMilliseconds(1),
    });

    var searchRes = await client.SearchHsCodesAsync(new HsCodeSearchQuery
    {
        Q = "điện thoại",
        Chapter = "85",
        Level = 8,
        Regime = HsTariffRegime.Evfta,
        AsOf = "2026-12-20",
        Page = 1,
        Limit = 20,
    });
    Assert.Equal(2, searchHits, "SearchHsCodesAsync auto-retries on 503");
    Assert.Equal(1, searchRes.Total, "searchRes.Total");
    Assert.Equal("85171300", searchRes.Items[0].Code, "searchRes.Items[0].Code");
    Assert.Equal("EVFTA", searchRes.Items[0].BestFtaRegime, "BestFtaRegime");

    var detailRes = await client.GetHsCodeDetailAsync("  8517.13.00  ", regime: HsTariffRegime.Evfta, asOf: "2026-12-20");
    Assert.Equal("85171300", detailRes.Code, "detailRes.Code");
    Assert.Equal(1, detailRes.Breadcrumb.Count, "detailRes.Breadcrumb.Count");
    Assert.Equal(1, detailRes.Rates.Count, "detailRes.Rates.Count");
    Assert.Equal("EUR.1", detailRes.BestPreferentialRate?.CoForm, "BestPreferentialRate.CoForm");

    var calcRes = await client.CalculateHsTariffAsync(new HsTariffCalculateRequest
    {
        HsCode = "8517.13.00",
        CifValue = 10_000,
        Currency = HsTariffCurrency.Usd,
        ExchangeRateVnd = 25_000,
        Regime = HsTariffRegime.Evfta,
        VatRatePct = 10,
        SctRatePct = 0,
        AsOf = "2026-12-20",
    });
    Assert.Equal("85171300", calcRes.HsCode, "calcRes.HsCode");
    Assert.Equal(275_000_000d, calcRes.LandedCostVnd, "calcRes.LandedCostVnd");

    var calcReq = capturedRest.First(r => r.Path == "/v1/law/hs-codes/calculate");
    Assert.True(calcReq.BodyText.Contains("\"hs_code\":\"85171300\"", StringComparison.Ordinal), "normalized hs_code sent in JSON body");

    // 4. MCP search_hs_codes & get_hs_tariff
    var calledTools = new ConcurrentQueue<string>();
    await using var mcpServer = new LoopbackHttpServer((req, _) =>
    {
        using var doc = JsonDocument.Parse(req.BodyText);
        var root = doc.RootElement;
        var method = root.GetProperty("method").GetString();
        var id = root.TryGetProperty("id", out var idEl) && idEl.ValueKind == JsonValueKind.Number ? idEl.GetInt64() : 0;

        if (method == "initialize")
        {
            return (200, $$"""{"jsonrpc":"2.0","id":{{id}},"result":{"protocolVersion":"2025-03-26","capabilities":{},"serverInfo":{"name":"mock","version":"1.0"} } }""",
                [("Mcp-Session-Id", "sess-hs-1")]);
        }

        if (method == "notifications/initialized")
        {
            return (202, "", []);
        }

        if (method == "tools/call")
        {
            var p = root.GetProperty("params");
            var name = p.GetProperty("name").GetString()!;
            calledTools.Enqueue(name);
            var sc = name == "search_hs_codes" ? searchJson : detailJson;
            return (200, $$"""{"jsonrpc":"2.0","id":{{id}},"result":{"content":[{"type":"text","text":"ok"}],"structuredContent":{{sc}} } }""", []);
        }

        return (400, """{"jsonrpc":"2.0","id":0,"error":{"code":-32601,"message":"unknown"}}""", []);
    });

    using var mcp = new DosLawMcpClient("dos_sk_test_key", new DosLawMcpClientOptions
    {
        Endpoint = mcpServer.BaseUrl + "/mcp/law",
        MaxRetries = 0,
    });
    await mcp.InitializeAsync();

    var mcpSearchRes = await mcp.SearchHsCodesAsync(new SearchHsCodesMcpInput { Q = "điện thoại", Chapter = "85", Level = 8 });
    Assert.Equal(1, mcpSearchRes.DeserializeStructured<HsCodeSearchResponse>().Total, "MCP search_hs_codes Total");

    var mcpTariffRes = await mcp.GetHsTariffAsync(new GetHsTariffMcpInput { HsCode = "8517.13.00", Regime = HsTariffRegime.Evfta, AsOf = "2026-12-20" });
    Assert.Equal("85171300", mcpTariffRes.DeserializeStructured<HsCodeDetail>().Code, "MCP get_hs_tariff Code");

    var mcpTariffStrRes = await mcp.GetHsTariffAsync("8517.13.00", regime: HsTariffRegime.Mfn);
    Assert.Equal("85171300", mcpTariffStrRes.DeserializeStructured<HsCodeDetail>().Code, "MCP get_hs_tariff string overload");

    Assert.True(calledTools.ToArray().SequenceEqual(["search_hs_codes", "get_hs_tariff", "get_hs_tariff"]), "MCP HS tool names");

    // 5. Strict client-side validation guards (REST & MCP)
    await Assert.ThrowsAsync<ArgumentException>(() => client.SearchHsCodesAsync(new HsCodeSearchQuery { Q = new string('a', 201) }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.SearchHsCodesAsync(new HsCodeSearchQuery { Chapter = "8" }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.SearchHsCodesAsync(new HsCodeSearchQuery { Level = 3 }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.SearchHsCodesAsync(new HsCodeSearchQuery { Regime = "BAD_FTA" }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.SearchHsCodesAsync(new HsCodeSearchQuery { AsOf = "2026-02-30" }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.SearchHsCodesAsync(new HsCodeSearchQuery { Page = 0 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.SearchHsCodesAsync(new HsCodeSearchQuery { Page = 201 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.SearchHsCodesAsync(new HsCodeSearchQuery { Limit = 0 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.SearchHsCodesAsync(new HsCodeSearchQuery { Limit = 51 }));

    await Assert.ThrowsAsync<ArgumentException>(() => client.GetHsCodeDetailAsync("../8517"));
    await Assert.ThrowsAsync<ArgumentException>(() => client.GetHsCodeDetailAsync("8517.13.00", regime: "INVALID"));
    await Assert.ThrowsAsync<ArgumentException>(() => client.GetHsCodeDetailAsync("8517.13.00", asOf: "bad-date"));

    await Assert.ThrowsAsync<ArgumentNullException>(() => client.CalculateHsTariffAsync(null!));
    await Assert.ThrowsAsync<ArgumentException>(() => client.CalculateHsTariffAsync(new HsTariffCalculateRequest { HsCode = "851", CifValue = 100 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.CalculateHsTariffAsync(new HsTariffCalculateRequest { HsCode = "8517", CifValue = 0 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.CalculateHsTariffAsync(new HsTariffCalculateRequest { HsCode = "8517", CifValue = double.NaN }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.CalculateHsTariffAsync(new HsTariffCalculateRequest { HsCode = "8517", CifValue = 1e15 + 1 }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.CalculateHsTariffAsync(new HsTariffCalculateRequest { HsCode = "8517", CifValue = 100, Currency = "EUR" }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.CalculateHsTariffAsync(new HsTariffCalculateRequest { HsCode = "8517", CifValue = 100, Currency = "USD" }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.CalculateHsTariffAsync(new HsTariffCalculateRequest { HsCode = "8517", CifValue = 100, Currency = "USD", ExchangeRateVnd = 0 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.CalculateHsTariffAsync(new HsTariffCalculateRequest { HsCode = "8517", CifValue = 100, Currency = "USD", ExchangeRateVnd = 1e9 + 1 }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.CalculateHsTariffAsync(new HsTariffCalculateRequest { HsCode = "8517", CifValue = 100, Regime = "UNKNOWN" }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.CalculateHsTariffAsync(new HsTariffCalculateRequest { HsCode = "8517", CifValue = 100, VatRatePct = -1 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.CalculateHsTariffAsync(new HsTariffCalculateRequest { HsCode = "8517", CifValue = 100, VatRatePct = 100.1 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.CalculateHsTariffAsync(new HsTariffCalculateRequest { HsCode = "8517", CifValue = 100, SctRatePct = -0.1 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.CalculateHsTariffAsync(new HsTariffCalculateRequest { HsCode = "8517", CifValue = 100, SctRatePct = 500.1 }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.CalculateHsTariffAsync(new HsTariffCalculateRequest { HsCode = "8517", CifValue = 100, AsOf = "2026-13-01" }));

    await Assert.ThrowsAsync<ArgumentException>(() => mcp.SearchHsCodesAsync(new SearchHsCodesMcpInput { Chapter = "AB" }));
    await Assert.ThrowsAsync<ArgumentNullException>(() => mcp.GetHsTariffAsync((GetHsTariffMcpInput)null!));
    await Assert.ThrowsAsync<ArgumentException>(() => mcp.GetHsTariffAsync("8517A"));
    await Assert.ThrowsAsync<ArgumentException>(() => mcp.GetHsTariffAsync(new GetHsTariffMcpInput { HsCode = "8517", CifValue = 100, Currency = "USD" }));
}

static async Task TestProceduresRestMcpAndValidationAsync()
{
    // 1. Constants parity
    Assert.Equal("https://dichvucong.gov.vn/", LawConstants.DvcqgSourceUrlPrefix, "DvcqgSourceUrlPrefix");
    Assert.True(
        LawConstants.ProcedureLevels.SequenceEqual(["ministry", "province", "ward"]),
        "ProcedureLevels exact order");
    Assert.True(
        LawConstants.ProcedureDriftSeverities.SequenceEqual(["expired", "partially_repealed", "amended", "not_yet_effective"]),
        "ProcedureDriftSeverities exact order");
    Assert.True(
        LawConstants.ProcedureMcpToolNames.SequenceEqual(["search_procedures", "get_procedure"]),
        "ProcedureMcpToolNames exact order");

    // 2. Strict ProcedureCodeOrSlug validator
    Assert.True(CanonicalUri.IsValidProcedureCodeOrSlug("1.002044"), "numeric dotted code");
    Assert.True(CanonicalUri.IsValidProcedureCodeOrSlug("2.002043.H26"), "code with suffix");
    Assert.True(CanonicalUri.IsValidProcedureCodeOrSlug("  2.002043.H26  "), "trimmed valid code");
    Assert.True(CanonicalUri.IsValidProcedureCodeOrSlug("2-002043-dang-ky-thanh-lap-cong-ty-co-phan"), "canonical slug");
    Assert.True(CanonicalUri.IsValidProcedureCodeOrSlug(new string('a', 200)), "200-char max slug");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug(null), "null code");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug(""), "empty code");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug("   "), "blank code");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug("."), "single dot rejected");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug(".."), "double dot rejected");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug("..."), "triple dot rejected");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug("---"), "hyphens-only rejected");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug("___"), "underscores-only rejected");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug(".leading"), "leading dot rejected");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug("_leading"), "leading underscore rejected");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug("-leading"), "leading hyphen rejected");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug("1..2"), "double dot rejected");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug("1..002044"), "embedded double dot rejected");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug("2.002043/extra"), "slash rejected");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug("2.002043\\extra"), "backslash rejected");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug("1.002044\n"), "newline rejected");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug("1.002044\t"), "tab rejected");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug("thủ-tục-01"), "non-ASCII rejected");
    Assert.False(CanonicalUri.IsValidProcedureCodeOrSlug(new string('a', 201)), "201-char slug rejected");

    // 3. Strict DVCQG source URL validator
    Assert.True(
        CanonicalUri.IsValidDvcqgSourceUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044"),
        "valid DVCQG detail URL");
    Assert.False(CanonicalUri.IsValidDvcqgSourceUrl(null), "null DVCQG URL");
    Assert.False(CanonicalUri.IsValidDvcqgSourceUrl(""), "empty DVCQG URL");
    Assert.False(CanonicalUri.IsValidDvcqgSourceUrl("http://dichvucong.gov.vn/p/home"), "HTTP DVCQG URL rejected");
    Assert.False(CanonicalUri.IsValidDvcqgSourceUrl("https://dichvucong.gov.vn.evil.com/p/home"), "suffix hijack rejected");
    Assert.False(CanonicalUri.IsValidDvcqgSourceUrl("https://evil.com/https://dichvucong.gov.vn/"), "prefix hijack rejected");
    Assert.False(CanonicalUri.IsValidDvcqgSourceUrl("https://user:pass@dichvucong.gov.vn/p/home"), "userinfo rejected");
    Assert.False(CanonicalUri.IsValidDvcqgSourceUrl("https://dichvucong.gov.vn:8443/p/home"), "non-443 port rejected");
    Assert.False(CanonicalUri.IsValidDvcqgSourceUrl("https://dichvucong.gov.vn/p/home\n"), "newline in URL rejected");
    Assert.False(CanonicalUri.IsValidDvcqgSourceUrl("https://dichvucong.gov.vn/p/home path"), "space in URL rejected");

    const string procId = "01950000-0000-7000-8000-000000000601";
    const string basisId = "01950000-0000-7000-8000-000000000611";
    const string attachId = "01950000-0000-7000-8000-000000000621";

    var searchJson = $$"""
        {
          "items": [
            {
              "id": "{{procId}}",
              "dvcqg_id": "1002044",
              "procedure_code": "1.002044",
              "slug": "1-002044-dang-ky-thanh-lap-cong-ty-tnhh",
              "name": "Đăng ký thành lập công ty trách nhiệm hữu hạn",
              "formality_type": "TTHC được luật giao quy định chi tiết",
              "state": "published",
              "decision_number": "1322/QĐ-BKHĐT",
              "decision_date": "2024-06-10",
              "publication_date": "2024-06-12",
              "promulgating_agency_code": "G12",
              "promulgating_agency_name": "Bộ Tài chính",
              "executing_agencies": "Sở Tài chính",
              "is_ministry": false,
              "is_province": true,
              "is_ward": false,
              "is_other_agency": false,
              "is_full_process": true,
              "is_non_territorial": false,
              "is_offline_only": false,
              "categories": ["Thành lập và hoạt động của doanh nghiệp"],
              "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044",
              "source_updated_at": "2026-12-20T08:00:00Z",
              "legal_basis_count": 2,
              "linked_legal_basis_count": 1,
              "has_drift_alert": true
            }
          ],
          "pagination": {
            "page": 1,
            "page_size": 20,
            "total_items": 1,
            "total_pages": 1
          },
          "filters": {
            "q": "đăng ký doanh nghiệp",
            "level": "province",
            "agency_code": "G12",
            "category": "Thành lập và hoạt động của doanh nghiệp",
            "full_process": true
          }
        }
        """;

    var detailJson = $$"""
        {
          "id": "{{procId}}",
          "dvcqg_id": "1002044",
          "procedure_code": "1.002044",
          "slug": "1-002044-dang-ky-thanh-lap-cong-ty-tnhh",
          "name": "Đăng ký thành lập công ty trách nhiệm hữu hạn",
          "formality_type": "TTHC được luật giao quy định chi tiết",
          "state": "published",
          "decision_number": "1322/QĐ-BKHĐT",
          "decision_date": "2024-06-10",
          "publication_date": "2024-06-12",
          "promulgating_agency_code": "G12",
          "promulgating_agency_name": "Bộ Tài chính",
          "executing_agencies": "Sở Tài chính",
          "is_ministry": false,
          "is_province": true,
          "is_ward": false,
          "is_other_agency": false,
          "is_full_process": true,
          "is_non_territorial": false,
          "is_offline_only": false,
          "categories": ["Thành lập và hoạt động của doanh nghiệp"],
          "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044",
          "source_updated_at": "2026-12-20T08:00:00Z",
          "legal_basis_count": 1,
          "linked_legal_basis_count": 1,
          "has_drift_alert": true,
          "executing_agencies_details": [{"id": "ag-1", "code": "G12", "name": "Sở Tài chính"}],
          "categories_details": [{"id": "cat-1", "code": "DN", "name": "Thành lập và hoạt động của doanh nghiệp"}],
          "subject_types": [{"id": "sub-1", "code": "ORG", "name": "Doanh nghiệp"}],
          "results": [{"id": "res-1", "code": "ERC", "name": "Giấy chứng nhận đăng ký doanh nghiệp"}],
          "execution_methods": [
            {
              "submission_method": "Trực tuyến",
              "processing_time": 3,
              "processing_time_unit": "Ngày làm việc",
              "description": "Nộp hồ sơ qua Cổng thông tin quốc gia về đăng ký doanh nghiệp",
              "fees": [{"type": "Lệ phí", "value": 0, "currency_name": "Đồng", "description": "Miễn lệ phí đăng ký trực tuyến"}]
            }
          ],
          "execution_steps": [
            {"step_order": 1, "name": "Nộp hồ sơ", "description": "Người nộp hồ sơ kê khai thông tin trực tuyến."}
          ],
          "execution_cases": [
            {
              "name": "Trường hợp thông thường",
              "profile_components": [
                {
                  "profile_component_id": "pc-1",
                  "code": "PHU_LUC_I_2",
                  "name": "Giấy đề nghị đăng ký doanh nghiệp",
                  "original_qty": 1,
                  "copy_qty": 0,
                  "required": true,
                  "attachments": [{"id": "file-1", "file_name": "phu-luc-i-2.docx"}]
                }
              ]
            }
          ],
          "requirements_and_conditions": "Doanh nghiệp có ngành nghề kinh doanh không bị cấm.",
          "legal_bases": [
            {
              "id": "{{basisId}}",
              "raw_code": "01/2021/NĐ-CP",
              "doc_number": "01/2021/NĐ-CP",
              "title": "Nghị định về đăng ký doanh nghiệp",
              "ordinal": 0,
              "doc_uri": "vn/nd/2021/01-2021-nd-cp",
              "linked_doc_title": "Nghị định 01/2021/NĐ-CP",
              "effectiveness_status": "amended",
              "is_partially_repealed": false,
              "drift_alert": true,
              "drift_severity": "amended",
              "drift_message": "Văn bản căn cứ pháp lý đã được sửa đổi, bổ sung."
            }
          ],
          "attachments": [
            {
              "id": "{{attachId}}",
              "dvcqg_file_id": "file-1",
              "file_name": "phu-luc-i-2.docx",
              "component_name": "Giấy đề nghị đăng ký doanh nghiệp",
              "case_name": "Trường hợp thông thường",
              "storage_uri": null,
              "mime_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
              "byte_size": 24576,
              "ordinal": 0
            }
          ],
          "as_of_date": "2026-12-20",
          "content_sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
        }
        """;

    var capturedRest = new ConcurrentQueue<CapturedServerRequest>();
    await using var restServer = new LoopbackHttpServer((req, _) =>
    {
        capturedRest.Enqueue(req);
        if (req.Method == "GET" && req.Path == "/v1/law/procedures")
        {
            return (200, searchJson, []);
        }

        if (req.Method == "GET" && req.Path == "/v1/law/procedures/1.002044")
        {
            return (200, detailJson, []);
        }

        return (404, """{"error":{"code":"NOT_FOUND","message":"not found"}}""", []);
    });

    using var client = new DosLawClient("dos_sk_test_key", new DosLawClientOptions
    {
        BaseUrl = restServer.BaseUrl + "/v1/law",
        MaxRetries = 0,
    });

    // 4. REST SearchProceduresAsync
    var searchRes = await client.SearchProceduresAsync(new ProcedureSearchQuery
    {
        Q = "  đăng ký doanh nghiệp  ",
        Level = "PROVINCE",
        AgencyCode = "G12",
        Category = "Thành lập và hoạt động của doanh nghiệp",
        FullProcess = true,
        Page = 1,
        PageSize = 20,
    });
    Assert.Equal(1, searchRes.Items.Count, "searchRes.Items.Count");
    Assert.Equal("1.002044", searchRes.Items[0].ProcedureCode, "ProcedureCode");
    Assert.True(searchRes.Items[0].HasDriftAlert, "HasDriftAlert");
    Assert.Equal(1, searchRes.Pagination.TotalItems, "TotalItems");
    Assert.Equal("province", searchRes.Filters.Level, "Filters.Level");

    var firstRestReq = capturedRest.ToArray()[0];
    Assert.True(firstRestReq.RawQuery.Contains("level=province", StringComparison.Ordinal), "level query normalized");
    Assert.True(firstRestReq.RawQuery.Contains("full_process=true", StringComparison.Ordinal), "full_process query param");
    Assert.True(firstRestReq.RawQuery.Contains("page_size=20", StringComparison.Ordinal), "page_size query param");

    // Empty query allowed
    var emptySearch = await client.SearchProceduresAsync();
    Assert.Equal(1, emptySearch.Items.Count, "empty SearchProceduresAsync");

    // 5. REST GetProcedureAsync (both overloads)
    var detail1 = await client.GetProcedureAsync("  1.002044  ", asOfDate: "2026-12-20");
    Assert.Equal("1.002044", detail1.ProcedureCode, "detail1.ProcedureCode");
    Assert.Equal("2026-12-20", detail1.AsOfDate, "detail1.AsOfDate");
    Assert.Equal(1, detail1.LegalBases.Count, "detail1.LegalBases.Count");
    Assert.Equal(ProcedureDriftSeverity.Amended, detail1.LegalBases[0].DriftSeverity, "DriftSeverity");
    Assert.Equal(1, detail1.Attachments.Count, "detail1.Attachments.Count");
    Assert.Equal(1, detail1.ExecutionMethods.Count, "detail1.ExecutionMethods.Count");
    Assert.Equal(1, detail1.ExecutionSteps.Count, "detail1.ExecutionSteps.Count");
    Assert.Equal(1, detail1.ExecutionCases.Count, "detail1.ExecutionCases.Count");

    var detail2 = await client.GetProcedureAsync(new GetProcedureRequest { CodeOrSlug = "1.002044" });
    Assert.Equal(procId, detail2.Id, "detail2.Id");

    // 6. MCP search_procedures & get_procedure
    var calledTools = new ConcurrentQueue<string>();
    await using var mcpServer = new LoopbackHttpServer((req, _) =>
    {
        using var doc = JsonDocument.Parse(req.BodyText);
        var root = doc.RootElement;
        var method = root.GetProperty("method").GetString();
        var id = root.TryGetProperty("id", out var idEl) && idEl.ValueKind == JsonValueKind.Number ? idEl.GetInt64() : 0;

        if (method == "initialize")
        {
            return (200, $$"""{"jsonrpc":"2.0","id":{{id}},"result":{"protocolVersion":"2025-03-26","capabilities":{},"serverInfo":{"name":"mock","version":"1.0"} } }""",
                [("Mcp-Session-Id", "sess-proc-1")]);
        }

        if (method == "notifications/initialized")
        {
            return (202, "", []);
        }

        if (method == "tools/call")
        {
            var p = root.GetProperty("params");
            var name = p.GetProperty("name").GetString()!;
            calledTools.Enqueue(name);
            var payload = name == "search_procedures" ? searchJson : detailJson;
            return (200, $$"""
                {
                  "jsonrpc":"2.0","id":{{id}},
                  "result":{
                    "content":[{"type":"text","text":"ok"}],
                    "structuredContent":{{payload}}
                  }
                }
                """, []);
        }

        return (400, """{"jsonrpc":"2.0","id":0,"error":{"code":-32601,"message":"unknown"}}""", []);
    });

    using var mcp = new DosLawMcpClient("dos_sk_test_key", new DosLawMcpClientOptions
    {
        Endpoint = mcpServer.BaseUrl + "/mcp/law",
        MaxRetries = 0,
    });
    await mcp.InitializeAsync();

    var mcpSearchRes = await mcp.SearchProceduresAsync(new ProcedureSearchQuery { Level = ProcedureLevel.Province, Page = 1, PageSize = 20 });
    Assert.Equal(1, mcpSearchRes.DeserializeStructured<ProcedureSearchResponse>().Items.Count, "MCP search_procedures items");

    var mcpDetailRes = await mcp.GetProcedureAsync(new GetProcedureRequest { CodeOrSlug = "1.002044", AsOfDate = "2026-12-20" });
    Assert.Equal("1.002044", mcpDetailRes.DeserializeStructured<ProcedureDetail>().ProcedureCode, "MCP get_procedure code");

    var mcpDetailStrRes = await mcp.GetProcedureAsync("1.002044");
    Assert.Equal(procId, mcpDetailStrRes.DeserializeStructured<ProcedureDetail>().Id, "MCP get_procedure string overload");

    Assert.True(calledTools.ToArray().SequenceEqual(["search_procedures", "get_procedure", "get_procedure"]), "MCP tool names");

    // 7. Strict client-side validation guards (REST & MCP)
    await Assert.ThrowsAsync<ArgumentException>(() => client.SearchProceduresAsync(new ProcedureSearchQuery { Q = new string('a', 201) }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.SearchProceduresAsync(new ProcedureSearchQuery { Level = "district" }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.SearchProceduresAsync(new ProcedureSearchQuery { AgencyCode = new string('A', 65) }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.SearchProceduresAsync(new ProcedureSearchQuery { Category = new string('c', 201) }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.SearchProceduresAsync(new ProcedureSearchQuery { Page = 0 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.SearchProceduresAsync(new ProcedureSearchQuery { Page = 1001 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.SearchProceduresAsync(new ProcedureSearchQuery { PageSize = 0 }));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => client.SearchProceduresAsync(new ProcedureSearchQuery { PageSize = 51 }));
    await Assert.ThrowsAsync<ArgumentException>(() => client.GetProcedureAsync(".."));
    await Assert.ThrowsAsync<ArgumentException>(() => client.GetProcedureAsync("2.002043/extra"));
    await Assert.ThrowsAsync<ArgumentException>(() => client.GetProcedureAsync("1.002044", asOfDate: "2026-13-01"));
    await Assert.ThrowsAsync<ArgumentNullException>(() => client.GetProcedureAsync((GetProcedureRequest)null!));
    await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => mcp.SearchProceduresAsync(new ProcedureSearchQuery { PageSize = 51 }));
    await Assert.ThrowsAsync<ArgumentException>(() => mcp.GetProcedureAsync("..."));
    await Assert.ThrowsAsync<ArgumentNullException>(() => mcp.GetProcedureAsync((GetProcedureRequest)null!));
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
    private readonly Func<CapturedServerRequest, CancellationToken, (int Status, byte[] Body, (string Key, string Value)[] Headers)> _handler;

    public string BaseUrl { get; }

    public LoopbackHttpServer(
        Func<CapturedServerRequest, CancellationToken, (int Status, string Body, (string Key, string Value)[] Headers)> handler)
        : this((req, ct) =>
        {
            var (status, body, headers) = handler(req, ct);
            return (status, Encoding.UTF8.GetBytes(body), headers);
        })
    {
    }

    public LoopbackHttpServer(
        Func<CapturedServerRequest, CancellationToken, (int Status, byte[] Body, (string Key, string Value)[] Headers)> handler)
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

            var (status, bodyBytes, extraHeaders) = _handler(req, ct);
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
