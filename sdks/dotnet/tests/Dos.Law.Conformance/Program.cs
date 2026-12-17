using System.Collections.Concurrent;
using System.Net;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using Dos.Law;

var jsonOptions = new JsonSerializerOptions
{
    PropertyNameCaseInsensitive = true,
    DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
};

if (!TryParseArgs(args, out var modeArg, out var inputPath, out var argError))
{
    WriteOutput(new ConformanceOutput { Ok = false, Errors = [argError] }, jsonOptions);
    return 1;
}

ConformanceInput cfg;
try
{
    var rawJson = string.IsNullOrWhiteSpace(inputPath)
        ? await Console.In.ReadToEndAsync()
        : await File.ReadAllTextAsync(inputPath, Encoding.UTF8);

    cfg = JsonSerializer.Deserialize<ConformanceInput>(rawJson, jsonOptions)
        ?? throw new InvalidOperationException("conformance input JSON deserialized to null");
}
catch (Exception ex)
{
    WriteOutput(new ConformanceOutput { Ok = false, Errors = [$"read conformance input: {ex.Message}"] }, jsonOptions);
    return 1;
}

if (!TryParseModes(modeArg, out var modes, out var modeError))
{
    WriteOutput(new ConformanceOutput { Ok = false, Errors = [modeError] }, jsonOptions);
    return 1;
}

var rep = new Reporter();
var output = new ConformanceOutput();
var executed = 0;

if (modes.Contains("all") || modes.Contains("constants"))
{
    if (cfg.Constants is not null)
    {
        executed++;
        VerifyConstants(rep, cfg.Constants);
    }
    else if (!modes.Contains("all"))
    {
        rep.Check(false, "constants mode requested without constants input");
    }
}

if (modes.Contains("all") || modes.Contains("uri"))
{
    if (cfg.UriVectors is { Count: > 0 })
    {
        executed++;
        output.UriChecked = VerifyUris(rep, cfg.UriVectors);
    }
    else if (!modes.Contains("all"))
    {
        rep.Check(false, "uri mode requested without uriVectors input");
    }
}

if (modes.Contains("all") || modes.Contains("hmac"))
{
    if (cfg.HmacVectors is { Count: > 0 })
    {
        executed++;
        output.HmacResults = VerifyHmac(rep, cfg.HmacVectors, cfg.WebhookEvents);
    }
    else if (!modes.Contains("all"))
    {
        rep.Check(false, "hmac mode requested without hmacVectors input");
    }
}

if (modes.Contains("all") || modes.Contains("rest"))
{
    if (!string.IsNullOrEmpty(cfg.RestBaseUrl))
    {
        executed++;
        output.RestRoutes = await VerifyRestAsync(rep, cfg.RestBaseUrl, cfg.RestApiKey ?? string.Empty);
    }
    else if (!modes.Contains("all"))
    {
        rep.Check(false, "rest mode requested without restBaseUrl input");
    }
}

if (modes.Contains("all") || modes.Contains("mcp"))
{
    if (!string.IsNullOrEmpty(cfg.McpEndpoint))
    {
        executed++;
        output.McpTools = await VerifyMcpAsync(
            rep,
            cfg.McpEndpoint,
            cfg.McpApiKey ?? string.Empty,
            cfg.ExpectedMcpTools);
    }
    else if (!modes.Contains("all"))
    {
        rep.Check(false, "mcp mode requested without mcpEndpoint input");
    }
}

if (executed == 0)
{
    rep.Check(false, "no conformance suites executed (check --mode and JSON input)");
}

output.Errors = rep.Errors.Count > 0 ? rep.Errors : null;
output.Ok = rep.Errors.Count == 0;
WriteOutput(output, jsonOptions);
return output.Ok ? 0 : 1;

static void WriteOutput(ConformanceOutput output, JsonSerializerOptions options)
{
    Console.WriteLine(JsonSerializer.Serialize(output, options));
}

static bool TryParseArgs(string[] args, out string mode, out string inputPath, out string error)
{
    mode = "all";
    inputPath = string.Empty;
    error = string.Empty;

    for (var i = 0; i < args.Length; i++)
    {
        var arg = args[i];
        if (arg is "--mode" or "-mode")
        {
            if (i + 1 >= args.Length)
            {
                error = $"missing value for {arg}";
                return false;
            }

            mode = args[++i];
        }
        else if (arg.StartsWith("--mode=", StringComparison.Ordinal))
        {
            mode = arg["--mode=".Length..];
        }
        else if (arg.StartsWith("-mode=", StringComparison.Ordinal))
        {
            mode = arg["-mode=".Length..];
        }
        else if (arg is "--input" or "-input")
        {
            if (i + 1 >= args.Length)
            {
                error = $"missing value for {arg}";
                return false;
            }

            inputPath = args[++i];
        }
        else if (arg.StartsWith("--input=", StringComparison.Ordinal))
        {
            inputPath = arg["--input=".Length..];
        }
        else if (arg.StartsWith("-input=", StringComparison.Ordinal))
        {
            inputPath = arg["-input=".Length..];
        }
        else
        {
            error = $"unknown argument '{arg}'";
            return false;
        }
    }

    return true;
}

static bool TryParseModes(string raw, out HashSet<string> modes, out string error)
{
    HashSet<string> valid = ["all", "constants", "uri", "hmac", "rest", "mcp"];
    modes = new HashSet<string>(StringComparer.Ordinal);
    error = string.Empty;

    foreach (var part in raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
    {
        var clean = part.ToLowerInvariant();
        if (!valid.Contains(clean))
        {
            error = $"unknown conformance mode '{clean}'";
            return false;
        }

        modes.Add(clean);
    }

    if (modes.Count == 0)
    {
        error = "conformance --mode must not be empty";
        return false;
    }

    return true;
}

static bool TryRequireLoopbackEndpoint(string rawUrl, string label, out string error)
{
    error = string.Empty;
    if (!Uri.TryCreate(rawUrl.Trim(), UriKind.Absolute, out var parsed))
    {
        error = $"invalid {label} URL: '{rawUrl}'";
        return false;
    }

    var scheme = parsed.Scheme.ToLowerInvariant();
    if (scheme is not ("http" or "https"))
    {
        error = $"{label} URL must use http/https (got '{parsed.Scheme}')";
        return false;
    }

    var host = parsed.DnsSafeHost.TrimStart('[').TrimEnd(']');
    if (string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase))
    {
        return true;
    }

    if (!IPAddress.TryParse(host, out var ip) || !IPAddress.IsLoopback(ip))
    {
        error = $"{label} URL must target a loopback host (got '{host}')";
        return false;
    }

    return true;
}

static void VerifyConstants(Reporter rep, ConstantsExpectation want)
{
    rep.Check(LawConstants.DefaultBaseUrl == want.DefaultBaseUrl, $"DefaultBaseUrl = '{LawConstants.DefaultBaseUrl}', want '{want.DefaultBaseUrl}'");
    rep.Check(LawConstants.DefaultMcpUrl == want.DefaultMcpUrl, $"DefaultMcpUrl = '{LawConstants.DefaultMcpUrl}', want '{want.DefaultMcpUrl}'");
    rep.Check(LawConstants.McpProtocolVersion == want.McpProtocolVersion, $"McpProtocolVersion = '{LawConstants.McpProtocolVersion}', want '{want.McpProtocolVersion}'");

    rep.Check(
        LawConstants.VietnamProvinceCodes.SequenceEqual(want.VietnamProvinceCodes, StringComparer.Ordinal),
        $"VietnamProvinceCodes diverged from canonical list (got {LawConstants.VietnamProvinceCodes.Count}, want {want.VietnamProvinceCodes.Count})");

    rep.Check(
        LawConstants.SearchInScopes.SequenceEqual(want.SearchInScopes, StringComparer.Ordinal),
        $"SearchInScopes diverged: got [{string.Join(", ", LawConstants.SearchInScopes)}], want [{string.Join(", ", want.SearchInScopes)}]");

    if (want.LawErrorCodes is { Count: > 0 })
    {
        var gotSet = new HashSet<string>(LawConstants.LawErrorCodes, StringComparer.Ordinal);
        rep.Check(
            LawConstants.LawErrorCodes.Count == want.LawErrorCodes.Count,
            $"LawErrorCodes len = {LawConstants.LawErrorCodes.Count}, want {want.LawErrorCodes.Count}");
        foreach (var code in want.LawErrorCodes)
        {
            rep.Check(gotSet.Contains(code), $"LawErrorCodes missing '{code}'");
        }
    }
}

static int VerifyUris(Reporter rep, List<UriVector> vectors)
{
    var checkedCount = 0;
    foreach (var vec in vectors)
    {
        checkedCount++;
        var gotCanonical = CanonicalUri.IsValidCanonicalUri(vec.Uri);
        rep.Check(gotCanonical == vec.ValidCanonical, $"IsValidCanonicalUri('{vec.Uri}') = {gotCanonical}, want {vec.ValidCanonical}");

        var gotDocument = CanonicalUri.IsValidDocumentUri(vec.Uri);
        rep.Check(gotDocument == vec.ValidDocument, $"IsValidDocumentUri('{vec.Uri}') = {gotDocument}, want {vec.ValidDocument}");

        var parsed = CanonicalUri.ParseCanonicalUri(vec.Uri);
        if (!vec.ValidCanonical)
        {
            rep.Check(parsed is null, $"ParseCanonicalUri('{vec.Uri}') expected null, got {parsed}");
            continue;
        }

        rep.Check(parsed is not null, $"ParseCanonicalUri('{vec.Uri}') unexpected null");
        if (parsed is null)
        {
            continue;
        }

        rep.Check(parsed.IsDocumentUri == vec.ValidDocument, $"ParseCanonicalUri('{vec.Uri}').IsDocumentUri = {parsed.IsDocumentUri}, want {vec.ValidDocument}");
        if (!string.IsNullOrEmpty(vec.ExpectedCountry))
        {
            rep.Check(parsed.Country == vec.ExpectedCountry, $"ParseCanonicalUri('{vec.Uri}').Country = '{parsed.Country}', want '{vec.ExpectedCountry}'");
        }

        if (!string.IsNullOrEmpty(vec.ExpectedDocType))
        {
            rep.Check(parsed.DocType == vec.ExpectedDocType, $"ParseCanonicalUri('{vec.Uri}').DocType = '{parsed.DocType}', want '{vec.ExpectedDocType}'");
        }

        if (vec.ExpectedYear != 0)
        {
            rep.Check(parsed.Year == vec.ExpectedYear, $"ParseCanonicalUri('{vec.Uri}').Year = {parsed.Year}, want {vec.ExpectedYear}");
        }

        if (!string.IsNullOrEmpty(vec.ExpectedNormalizedNumber))
        {
            rep.Check(parsed.NormalizedNumber == vec.ExpectedNormalizedNumber, $"ParseCanonicalUri('{vec.Uri}').NormalizedNumber = '{parsed.NormalizedNumber}', want '{vec.ExpectedNormalizedNumber}'");
        }

        if (!string.IsNullOrEmpty(vec.ExpectedDocUri))
        {
            rep.Check(parsed.DocUri == vec.ExpectedDocUri, $"ParseCanonicalUri('{vec.Uri}').DocUri = '{parsed.DocUri}', want '{vec.ExpectedDocUri}'");
        }

        if (!string.IsNullOrEmpty(vec.ExpectedNodeType))
        {
            rep.Check(parsed.NodeType == vec.ExpectedNodeType, $"ParseCanonicalUri('{vec.Uri}').NodeType = '{parsed.NodeType}', want '{vec.ExpectedNodeType}'");
        }

        if (vec.ExpectedSegments is not null)
        {
            rep.Check(
                parsed.Segments.SequenceEqual(vec.ExpectedSegments),
                $"ParseCanonicalUri('{vec.Uri}').Segments mismatch");
        }

        try
        {
            var extractedDocUri = CanonicalUri.ExtractDocumentUri(parsed.Raw);
            rep.Check(extractedDocUri == parsed.DocUri, $"ExtractDocumentUri('{parsed.Raw}') = '{extractedDocUri}', want '{parsed.DocUri}'");
        }
        catch (Exception ex)
        {
            rep.Check(false, $"ExtractDocumentUri('{parsed.Raw}') threw: {ex.Message}");
        }
    }

    return checkedCount;
}

static List<HmacVectorOutput> VerifyHmac(
    Reporter rep,
    List<HmacVectorInput> vectors,
    List<JsonElement>? webhookEvents)
{
    var results = new List<HmacVectorOutput>(vectors.Count);

    foreach (var vec in vectors)
    {
        var rawBody = Encoding.UTF8.GetBytes(vec.RawBody);
        SignedWebhookPayload? signed = null;
        try
        {
            signed = WebhookVerifier.SignPayload(vec.Secret, rawBody, vec.TimestampSec, vec.DeliveryId);
        }
        catch (Exception ex)
        {
            rep.Check(false, $"SignPayload({vec.Name}) failed: {ex.Message}");
            continue;
        }

        rep.Check(signed.Signature == vec.ExpectedSignature, $"SignPayload({vec.Name}) signature = {signed.Signature}, want {vec.ExpectedSignature}");

        var withinWindow = DateTimeOffset.FromUnixTimeSeconds(vec.TimestampSec + 5);
        var selfRes = WebhookVerifier.VerifySignature(vec.Secret, rawBody, signed.Headers, now: withinWindow);
        rep.Check(
            selfRes.Valid && selfRes.DeliveryId == vec.DeliveryId && selfRes.Timestamp == vec.TimestampSec,
            $"DotNet self-verify({vec.Name}) failed: {selfRes}");

        void CheckCrossHeaders(string label, Dictionary<string, string>? headers)
        {
            if (headers is not { Count: > 0 })
            {
                return;
            }

            var res = WebhookVerifier.VerifySignature(vec.Secret, rawBody, headers, now: withinWindow);
            rep.Check(
                res.Valid && res.DeliveryId == vec.DeliveryId,
                $"{label}->DotNet verify({vec.Name}) failed: {res}");
        }

        CheckCrossHeaders("TS", vec.TsHeaders);
        CheckCrossHeaders("Py", vec.PyHeaders);
        CheckCrossHeaders("Go", vec.GoHeaders);

        // Replay-window rejection (both past and future outside ±300s tolerance)
        var pastRes = WebhookVerifier.VerifySignature(
            vec.Secret,
            rawBody,
            signed.Headers,
            now: DateTimeOffset.FromUnixTimeSeconds(vec.TimestampSec + 301));
        rep.Check(
            !pastRes.Valid && pastRes.Code == LawErrorCode.WebhookReplayExpired,
            $"replay past expired ({vec.Name}): expected WEBHOOK_REPLAY_EXPIRED, got {pastRes}");

        var futureRes = WebhookVerifier.VerifySignature(
            vec.Secret,
            rawBody,
            signed.Headers,
            now: DateTimeOffset.FromUnixTimeSeconds(vec.TimestampSec - 301));
        rep.Check(
            !futureRes.Valid && futureRes.Code == LawErrorCode.WebhookReplayExpired,
            $"replay future expired ({vec.Name}): expected WEBHOOK_REPLAY_EXPIRED, got {futureRes}");

        // Wrong secret rejection
        var wrongSecretRes = WebhookVerifier.VerifySignature(
            vec.Secret + "_wrong",
            rawBody,
            signed.Headers,
            now: DateTimeOffset.FromUnixTimeSeconds(vec.TimestampSec));
        rep.Check(
            !wrongSecretRes.Valid && wrongSecretRes.Code == LawErrorCode.WebhookSignatureInvalid,
            $"wrong secret ({vec.Name}): expected WEBHOOK_SIGNATURE_INVALID, got {wrongSecretRes}");

        // Tampered body rejection
        var tamperedBody = rawBody.Concat([(byte)' ']).ToArray();
        var tamperedRes = WebhookVerifier.VerifySignature(
            vec.Secret,
            tamperedBody,
            signed.Headers,
            now: DateTimeOffset.FromUnixTimeSeconds(vec.TimestampSec));
        rep.Check(
            !tamperedRes.Valid && tamperedRes.Code == LawErrorCode.WebhookSignatureInvalid,
            $"tampered body ({vec.Name}): expected WEBHOOK_SIGNATURE_INVALID, got {tamperedRes}");

        // Duplicate header rejection
        var dupHeaders = new List<KeyValuePair<string, string>>(signed.Headers)
        {
            new(WebhookVerifier.HeaderWebhookTimestamp, vec.TimestampSec.ToString()),
        };
        var dupRes = WebhookVerifier.VerifySignature(
            vec.Secret,
            rawBody,
            dupHeaders,
            now: DateTimeOffset.FromUnixTimeSeconds(vec.TimestampSec));
        rep.Check(
            !dupRes.Valid && dupRes.Code == LawErrorCode.WebhookSignatureInvalid,
            $"duplicate header ({vec.Name}): expected WEBHOOK_SIGNATURE_INVALID, got {dupRes}");

        results.Add(new HmacVectorOutput
        {
            Name = vec.Name,
            Signature = signed.Signature,
            Headers = new Dictionary<string, string>(signed.Headers, StringComparer.Ordinal),
        });
    }

    if (webhookEvents is not null)
    {
        for (var i = 0; i < webhookEvents.Count; i++)
        {
            try
            {
                var ev = WebhookVerifier.ParseWebhookEvent(webhookEvents[i].GetRawText());
                rep.Check(
                    !string.IsNullOrEmpty(ev.EventType) && !string.IsNullOrEmpty(ev.DeliveryId),
                    $"ParseWebhookEvent[{i}] missing event_type or delivery_id");
            }
            catch (Exception ex)
            {
                rep.Check(false, $"ParseWebhookEvent[{i}] failed: {ex.Message}");
            }
        }
    }

    return results;
}

static async Task<List<string>?> VerifyRestAsync(Reporter rep, string baseUrl, string apiKey)
{
    if (!TryRequireLoopbackEndpoint(baseUrl, "REST", out var loopErr))
    {
        rep.Check(false, loopErr);
        return null;
    }

    using var innerHandler = new SocketsHttpHandler { AllowAutoRedirect = false };
    using var recording = new RecordingHandler(innerHandler);
    using var client = new DosLawClient(
        apiKey,
        recording,
        new DosLawClientOptions
        {
            BaseUrl = baseUrl,
            MaxRetries = 0,
            Timeout = TimeSpan.FromSeconds(15),
        });

    using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(15));
    var ct = cts.Token;

    try
    {
        // 1. BrowseCatalog -> GET /catalog
        var cat = await client.BrowseCatalogAsync(new BrowseCatalogRequest
        {
            Domain = "tax",
            DocType = CatalogDocTypeInput.NghiDinh,
            AsOfDate = "2026-12-12",
            Status = EffectivenessStatus.Effective,
            Issuer = "Chính phủ",
            Year = 2020,
            Sort = BrowseCatalogSort.EffectiveDesc,
            Page = 1,
            Limit = 20,
            Scope = JurisdictionScope.All,
            Province = "ho-chi-minh",
        }, ct);
        rep.Check(cat.Items.Count == 3 && cat.Facets.TotalDocuments == 3 && cat.Facets.CountsByScope?.Count == 2, "BrowseCatalog response mismatch");

        // 2. SearchLaws -> POST /search
        var pack = await client.SearchLawsAsync(new SearchLawsRequest
        {
            Query = "hóa đơn điện tử",
            Domains = ["tax", "einvoice"],
            AsOfDate = "2025-12-31",
            MinTier = QualityTier.Gold,
            Limit = 10,
            Scope = JurisdictionScope.All,
            Province = "ha-noi",
            DocType = CatalogDocTypeInput.Nd,
            Status = EffectivenessStatus.Effective,
            Issuer = "Chính phủ",
            Year = 2020,
            SearchIn = SearchInScope.Content,
        }, ct);
        rep.Check(pack.Confidence == ConfidenceLevel.High && pack.Evidence.Count == 3 && pack.Evidence[0].Highlights?.Count == 2, "SearchLaws response mismatch");

        // 3. GetArticle -> GET /article
        var art = await client.GetArticleAsync(new GetArticleRequest
        {
            NodeUri = "vn/nd/2020/123-nd-cp/art-10/cl-2",
            AsOfDate = "2025-12-31",
        }, ct);
        rep.Check(art.Breadcrumbs.Count == 1 && art.EvidencePack.Evidence.Count == 1, "GetArticle response mismatch");

        // 4. GetLawAsOf -> GET /as-of
        var asOf = await client.GetLawAsOfAsync(new GetLawAsOfRequest
        {
            DocUri = "vn/nd/2020/123-nd-cp",
            AsOfDate = "2025-12-31",
            Locale = LegalLocale.En,
        }, ct);
        rep.Check(asOf.DocUri == "vn/nd/2020/123-nd-cp" && asOf.ConsolidationType == ConsolidationType.Synthesized && asOf.EvidencePack.Evidence.Count == 1, "GetLawAsOf response mismatch");

        // 5. CheckEffectiveness -> POST /effectiveness
        var eff = await client.CheckEffectivenessAsync(new CheckEffectivenessRequest
        {
            DocUriOrNodeUri = "vn/nd/2020/123-nd-cp/art-10/cl-2",
            AsOfDate = "2025-12-31",
        }, ct);
        rep.Check(eff.EffectivenessStatus == EffectivenessStatus.Effective && eff.ModifyingEdges.Count == 1, "CheckEffectiveness response mismatch");

        // 6. CompareVersions -> POST /compare
        var cmp = await client.CompareVersionsAsync(new CompareVersionsRequest
        {
            NodeUri = "vn/nd/2020/123-nd-cp/art-10/cl-2",
            DateA = "2025-01-01",
            DateB = "2026-07-01",
        }, ct);
        rep.Check(cmp.Changed && cmp.DiffHunks.Count == 1 && cmp.DiffHunks[0].Op == DiffOp.Replace, "CompareVersions response mismatch");

        // 7. GetRelatedLaws -> POST /related
        var rel = await client.GetRelatedLawsAsync(new GetRelatedLawsRequest
        {
            DocUri = "vn/nd/2020/123-nd-cp",
            RelationTypes = [CoreRelationType.Guides, CoreRelationType.Amends],
            Depth = 2,
        }, ct);
        rep.Check(rel.RootDocUri == "vn/nd/2020/123-nd-cp" && rel.Depth == 2 && rel.Edges.Count == 1, "GetRelatedLaws response mismatch");

        // 8. GetRecentChanges -> POST /recent-changes
        var chg = await client.GetRecentChangesAsync(new GetRecentChangesRequest
        {
            SinceDate = "2026-01-01",
            Domains = ["tax"],
            ImpactLevel = ImpactLevel.High,
        }, ct);
        rep.Check(chg.SinceDate == "2026-01-01" && chg.Changes.Count == 1 && chg.Changes[0].ChangeType == RecentChangeType.Amended, "GetRecentChanges response mismatch");

        // 9. GetWikiTopic -> POST /wiki/topics
        var wikiPost = await client.GetWikiTopicAsync(new GetWikiTopicRequest
        {
            SlugOrQuery = "hoa-don-dien-tu",
        }, ct);
        rep.Check(wikiPost.Slug == "hoa-don-dien-tu" && wikiPost.VerificationStatus == WikiVerificationStatus.Verified, "GetWikiTopic response mismatch");

        // 10. GetWikiTopicBySlug -> GET /wiki/topics/{slug}
        var wikiGet = await client.GetWikiTopicBySlugAsync("hoa-don-dien-tu", includeStale: true, ct);
        rep.Check(wikiGet.Slug == "hoa-don-dien-tu" && !string.IsNullOrEmpty(wikiGet.PageId), "GetWikiTopicBySlug response mismatch");

        // 11. VerifyCitation -> POST /citations/verify
        var ver = await client.VerifyCitationAsync(new VerifyCitationRequest
        {
            ClaimText = "Hóa đơn điện tử từ máy tính tiền",
            CitedDocNumber = "123/2020/ND-CP",
            CitedArticle = "Điều 10",
            AsOfDate = "2025-12-31",
        }, ct);
        rep.Check(ver.Verdict == CitationVerdict.Supported && ver.CitationExists && ver.EffectiveOnDate == true, "VerifyCitation response mismatch");

        // 12. CheckObligations -> POST /compliance/obligations
        var obl = await client.CheckObligationsAsync(new CheckObligationsRequest
        {
            EntityProfile = new EntityProfile
            {
                EntityType = EntityType.Sme,
                TaxMethod = TaxMethod.Deduction,
            },
            PeriodYM = "2026-07",
        }, ct);
        rep.Check(obl.PeriodYM == "2026-07" && obl.Obligations.Count == 1 && obl.Obligations[0].Status == "human_approved", "CheckObligations response mismatch");

        // 13. SubscribeChanges -> POST /watch/subscriptions
        var sub = await client.SubscribeChangesAsync(new SubscribeChangesRequest
        {
            Domains = ["tax"],
            DocUris = ["vn/nd/2020/123-nd-cp"],
            WebhookUrl = "https://example.com/hook",
        }, ct);
        rep.Check(!string.IsNullOrEmpty(sub.SubscriptionId) && sub.WebhookUrlHost == "example.com" && !string.IsNullOrEmpty(sub.SigningSecretOnce), "SubscribeChanges response mismatch");

        // 14. ListWatchSubscriptions -> GET /watch/subscriptions
        var subs = await client.ListWatchSubscriptionsAsync(ct);
        rep.Check(subs.Subscriptions.Count == 1 && subs.Subscriptions[0].WebhookUrlHost == "example.com", "ListWatchSubscriptions response mismatch");

        // 15. DeleteWatchSubscription -> DELETE /watch/subscriptions/{id}
        var delSub = await client.DeleteWatchSubscriptionAsync("01950000-0000-7000-8000-000000000010", ct);
        rep.Check(delSub.Deleted, "DeleteWatchSubscription response mismatch");

        // 16. SubmitFeedback -> POST /feedback
        var fb = await client.SubmitFeedbackAsync(new SubmitFeedbackRequest
        {
            Category = FeedbackCategory.TextError,
            Summary = "Clause 2 wording differs from official gazette PDF.",
            NodeUri = "vn/nd/2020/123-nd-cp/art-10/cl-2",
            PractitionerRole = PractitionerRole.Accountant,
        }, ct);
        rep.Check(!string.IsNullOrEmpty(fb.TicketId) && fb.Status == "queued_for_review" && !fb.PreviewMode, "SubmitFeedback response mismatch");

        // 17. ListAnnotations -> GET /annotations
        var anns = await client.ListAnnotationsAsync(ct);
        rep.Check(anns.Count == 1 && anns[0].Kind == AnnotationKind.Bookmark && anns[0].NodeUri == "vn/nd/2020/123-nd-cp/art-10", "ListAnnotations response mismatch");

        // 18. CreateAnnotation -> POST /annotations
        var ann = await client.CreateAnnotationAsync(new CreateAnnotationRequest
        {
            Kind = AnnotationKind.Bookmark,
            NodeUri = "vn/nd/2020/123-nd-cp/art-10",
            Title = "E-invoice",
            NoteBody = "Key provision",
        }, ct);
        rep.Check(!string.IsNullOrEmpty(ann.Id) && ann.Title == "E-invoice" && ann.NoteBody == "Key provision", "CreateAnnotation response mismatch");

        // 19. DeleteAnnotation -> DELETE /annotations/{id}
        var delAnn = await client.DeleteAnnotationAsync("01950000-0000-7000-8000-000000000020", ct);
        rep.Check(delAnn.Deleted, "DeleteAnnotation response mismatch");
    }
    catch (Exception ex)
    {
        rep.Check(false, $"REST verification threw exception: {ex.Message}");
    }

    (string Method, string Path, bool HasBody)[] expectedRoutes =
    [
        ("GET", "/v1/law/catalog", false),
        ("POST", "/v1/law/search", true),
        ("GET", "/v1/law/article", false),
        ("GET", "/v1/law/as-of", false),
        ("POST", "/v1/law/effectiveness", true),
        ("POST", "/v1/law/compare", true),
        ("POST", "/v1/law/related", true),
        ("POST", "/v1/law/recent-changes", true),
        ("POST", "/v1/law/wiki/topics", true),
        ("GET", "/v1/law/wiki/topics/hoa-don-dien-tu", false),
        ("POST", "/v1/law/citations/verify", true),
        ("POST", "/v1/law/compliance/obligations", true),
        ("POST", "/v1/law/watch/subscriptions", true),
        ("GET", "/v1/law/watch/subscriptions", false),
        ("DELETE", "/v1/law/watch/subscriptions/01950000-0000-7000-8000-000000000010", false),
        ("POST", "/v1/law/feedback", true),
        ("GET", "/v1/law/annotations", false),
        ("POST", "/v1/law/annotations", true),
        ("DELETE", "/v1/law/annotations/01950000-0000-7000-8000-000000000020", false),
    ];

    var captured = recording.Snapshot();
    rep.Check(captured.Count == expectedRoutes.Length, $"expected {expectedRoutes.Length} REST requests, captured {captured.Count}");

    var routes = new List<string>(captured.Count);
    var wantAuth = "Bearer " + apiKey;
    var wantUa = $"dos-law-dotnet/{LawConstants.SdkVersion}";

    for (var i = 0; i < captured.Count; i++)
    {
        var req = captured[i];
        var route = $"{req.Method} {req.Path}";
        routes.Add(route);
        if (i < expectedRoutes.Length)
        {
            var exp = expectedRoutes[i];
            rep.Check(
                req.Method == exp.Method && req.Path == exp.Path,
                $"REST route[{i}] = '{route}', want '{exp.Method} {exp.Path}'");
            if (exp.HasBody)
            {
                rep.Check(req.ContentType == "application/json", $"REST route[{i}] ({route}) Content-Type = '{req.ContentType}', want 'application/json'");
            }
        }

        rep.Check(req.Authorization == wantAuth, $"REST route[{i}] ({route}) Authorization mismatch");
        rep.Check(req.Accept == "application/json", $"REST route[{i}] ({route}) Accept = '{req.Accept}', want 'application/json'");
        rep.Check(req.UserAgent == wantUa, $"REST route[{i}] ({route}) User-Agent = '{req.UserAgent}', want '{wantUa}'");
    }

    if (captured.Count >= 10)
    {
        var qCatalog = ParseQuery(captured[0].RawQuery);
        rep.Check(
            qCatalog.GetValueOrDefault("domain") == "tax" &&
            qCatalog.GetValueOrDefault("doc_type") == "nghi_dinh" &&
            qCatalog.GetValueOrDefault("province") == "ho-chi-minh",
            $"BrowseCatalog query mismatch: {captured[0].RawQuery}");

        var qArticle = ParseQuery(captured[2].RawQuery);
        rep.Check(
            qArticle.GetValueOrDefault("node_uri") == "vn/nd/2020/123-nd-cp/art-10/cl-2" &&
            qArticle.GetValueOrDefault("as_of_date") == "2025-12-31",
            $"GetArticle query mismatch: {captured[2].RawQuery}");

        var qAsOf = ParseQuery(captured[3].RawQuery);
        rep.Check(
            qAsOf.GetValueOrDefault("doc_uri") == "vn/nd/2020/123-nd-cp" &&
            qAsOf.GetValueOrDefault("as_of_date") == "2025-12-31" &&
            qAsOf.GetValueOrDefault("locale") == "en",
            $"GetLawAsOf query mismatch: {captured[3].RawQuery}");

        var qWiki = ParseQuery(captured[9].RawQuery);
        rep.Check(
            qWiki.GetValueOrDefault("include_stale") == "true",
            $"GetWikiTopicBySlug query mismatch: {captured[9].RawQuery}");
    }

    return routes;
}

static async Task<List<string>?> VerifyMcpAsync(
    Reporter rep,
    string endpoint,
    string apiKey,
    List<string>? expectedTools)
{
    if (!TryRequireLoopbackEndpoint(endpoint, "MCP", out var loopErr))
    {
        rep.Check(false, loopErr);
        return null;
    }

    using var innerHandler = new SocketsHttpHandler { AllowAutoRedirect = false };
    using var recording = new RecordingHandler(innerHandler);
    using var mcp = new DosLawMcpClient(
        apiKey,
        recording,
        new DosLawMcpClientOptions
        {
            Endpoint = endpoint,
            MaxRetries = 0,
            Timeout = TimeSpan.FromSeconds(15),
        });

    using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(15));
    var ct = cts.Token;
    var called = new List<string>();

    try
    {
        var initRes = await mcp.InitializeAsync(ct);
        rep.Check(initRes.ProtocolVersion == LawConstants.McpProtocolVersion, $"MCP Initialize ProtocolVersion = '{initRes.ProtocolVersion}'");
        rep.Check(mcp.SessionId == "mock-sess-2026", $"MCP SessionId = '{mcp.SessionId}', want 'mock-sess-2026'");

        await mcp.PingAsync(ct);

        var toolsRes = await mcp.ListToolsAsync(ct);
        rep.Check(toolsRes.Tools.Count == 11, $"MCP ListTools count = {toolsRes.Tools.Count}, want 11");
        if (expectedTools is { Count: > 0 })
        {
            var gotNames = toolsRes.Tools.Select(t => t.Name).ToList();
            rep.Check(gotNames.SequenceEqual(expectedTools, StringComparer.Ordinal), "MCP tools/list diverged");
        }

        var rawRes = await mcp.CallToolAsync("search_laws", new Dictionary<string, object?> { ["query"] = "hóa đơn điện tử" }, ct);
        AssertMcpToolResult(rep, "CallTool(search_laws)", "search_laws", rawRes);

        (string Name, Func<Task<McpToolCallResult>> Call)[] toolCalls =
        [
            ("search_laws", () => mcp.SearchLawsAsync(new SearchLawsRequest { Query = "hóa đơn điện tử" }, ct)),
            ("get_article", () => mcp.GetArticleAsync(new GetArticleRequest { NodeUri = "vn/nd/2020/123-nd-cp/art-10/cl-2" }, ct)),
            ("get_law_as_of", () => mcp.GetLawAsOfAsync(new GetLawAsOfRequest { DocUri = "vn/nd/2020/123-nd-cp", AsOfDate = "2025-12-31" }, ct)),
            ("check_effectiveness", () => mcp.CheckEffectivenessAsync(new CheckEffectivenessRequest { DocUriOrNodeUri = "vn/nd/2020/123-nd-cp", AsOfDate = "2025-12-31" }, ct)),
            ("compare_versions", () => mcp.CompareVersionsAsync(new CompareVersionsRequest { NodeUri = "vn/nd/2020/123-nd-cp/art-10", DateA = "2025-01-01", DateB = "2026-07-01" }, ct)),
            ("get_related_laws", () => mcp.GetRelatedLawsAsync(new GetRelatedLawsRequest { DocUri = "vn/nd/2020/123-nd-cp", Depth = 2 }, ct)),
            ("get_recent_changes", () => mcp.GetRecentChangesAsync(new GetRecentChangesRequest { SinceDate = "2026-01-01" }, ct)),
            ("get_wiki_topic", () => mcp.GetWikiTopicAsync(new GetWikiTopicRequest { SlugOrQuery = "hoa-don-dien-tu" }, ct)),
            ("verify_citation", () => mcp.VerifyCitationAsync(new VerifyCitationRequest { ClaimText = "claim", CitedDocNumber = "123/2020/ND-CP" }, ct)),
            ("check_obligations", () => mcp.CheckObligationsAsync(new CheckObligationsRequest { EntityProfile = new EntityProfile { EntityType = EntityType.Sme }, PeriodYM = "2026-07" }, ct)),
            ("subscribe_changes", () => mcp.SubscribeChangesAsync(new SubscribeChangesRequest { Domains = ["tax"], WebhookUrl = "https://example.com/hook" }, ct)),
        ];

        foreach (var (name, call) in toolCalls)
        {
            var res = await call();
            if (AssertMcpToolResult(rep, name, name, res))
            {
                called.Add(name);
            }
        }
    }
    catch (Exception ex)
    {
        rep.Check(false, $"MCP verification threw exception: {ex.Message}");
    }

    var captured = recording.Snapshot();
    rep.Check(captured.Count == 16, $"expected 16 MCP HTTP requests, captured {captured.Count}");

    var wantAuth = "Bearer " + apiKey;
    var wantUa = $"dos-law-dotnet/{LawConstants.SdkVersion}";
    for (var i = 0; i < captured.Count; i++)
    {
        var req = captured[i];
        rep.Check(req.Method == "POST", $"MCP request[{i}] method = {req.Method}, want POST");
        rep.Check(req.Authorization == wantAuth, $"MCP request[{i}] Authorization mismatch");
        rep.Check(req.Accept == "application/json, text/event-stream", $"MCP request[{i}] Accept = '{req.Accept}'");
        rep.Check(req.ContentType == "application/json", $"MCP request[{i}] Content-Type = '{req.ContentType}'");
        rep.Check(req.UserAgent == wantUa, $"MCP request[{i}] User-Agent = '{req.UserAgent}', want '{wantUa}'");
        rep.Check(req.McpProtocolVersion == LawConstants.McpProtocolVersion, $"MCP request[{i}] MCP-Protocol-Version = '{req.McpProtocolVersion}'");
        if (i > 0)
        {
            rep.Check(req.McpSessionId == "mock-sess-2026", $"MCP request[{i}] missing Mcp-Session-Id=mock-sess-2026 (got '{req.McpSessionId}')");
        }
    }

    return called;
}

static bool AssertMcpToolResult(Reporter rep, string label, string expectedTool, McpToolCallResult res)
{
    try
    {
        var payload = res.DeserializeStructured<McpToolEchoPayload>();
        var ok = !res.IsError && payload.Ok && payload.Tool == expectedTool && payload.Session == "seen";
        rep.Check(ok, $"MCP tool {label} unexpected result: isError={res.IsError}, tool={payload.Tool}, session={payload.Session}");
        return ok;
    }
    catch (Exception ex)
    {
        rep.Check(false, $"MCP tool {label} DeserializeStructured failed: {ex.Message}");
        return false;
    }
}

static Dictionary<string, string> ParseQuery(string rawQuery)
{
    var dict = new Dictionary<string, string>(StringComparer.Ordinal);
    var trimmed = rawQuery.TrimStart('?');
    if (trimmed.Length == 0)
    {
        return dict;
    }

    foreach (var pair in trimmed.Split('&', StringSplitOptions.RemoveEmptyEntries))
    {
        var eq = pair.IndexOf('=');
        if (eq < 0)
        {
            dict[Uri.UnescapeDataString(pair)] = string.Empty;
        }
        else
        {
            dict[Uri.UnescapeDataString(pair[..eq])] = Uri.UnescapeDataString(pair[(eq + 1)..]);
        }
    }

    return dict;
}

internal sealed class Reporter
{
    public List<string> Errors { get; } = [];

    public void Check(bool condition, string message)
    {
        if (!condition)
        {
            Errors.Add(message);
        }
    }
}

internal sealed record CapturedHttpRequest(
    string Method,
    string Path,
    string RawQuery,
    string Authorization,
    string Accept,
    string ContentType,
    string UserAgent,
    string McpSessionId,
    string McpProtocolVersion);

internal sealed class RecordingHandler : DelegatingHandler
{
    private readonly ConcurrentQueue<CapturedHttpRequest> _requests = new();

    public RecordingHandler(HttpMessageHandler innerHandler) : base(innerHandler)
    {
    }

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        static string FirstHeader(System.Net.Http.Headers.HttpHeaders headers, string name) =>
            headers.TryGetValues(name, out var vals) ? string.Join(", ", vals) : string.Empty;

        _requests.Enqueue(new CapturedHttpRequest(
            Method: request.Method.Method,
            Path: request.RequestUri?.AbsolutePath ?? string.Empty,
            RawQuery: request.RequestUri?.Query ?? string.Empty,
            Authorization: request.Headers.Authorization?.ToString() ?? string.Empty,
            Accept: request.Headers.Accept.ToString(),
            ContentType: request.Content?.Headers.ContentType?.ToString() ?? string.Empty,
            UserAgent: FirstHeader(request.Headers, "User-Agent"),
            McpSessionId: FirstHeader(request.Headers, "Mcp-Session-Id"),
            McpProtocolVersion: FirstHeader(request.Headers, "MCP-Protocol-Version")));

        return base.SendAsync(request, cancellationToken);
    }

    public List<CapturedHttpRequest> Snapshot() => [.. _requests];
}

internal sealed class UriVector
{
    [JsonPropertyName("uri")]
    public string Uri { get; set; } = string.Empty;

    [JsonPropertyName("validCanonical")]
    public bool ValidCanonical { get; set; }

    [JsonPropertyName("validDocument")]
    public bool ValidDocument { get; set; }

    [JsonPropertyName("expectedCountry")]
    public string? ExpectedCountry { get; set; }

    [JsonPropertyName("expectedDocType")]
    public string? ExpectedDocType { get; set; }

    [JsonPropertyName("expectedYear")]
    public int ExpectedYear { get; set; }

    [JsonPropertyName("expectedNormalizedNumber")]
    public string? ExpectedNormalizedNumber { get; set; }

    [JsonPropertyName("expectedDocURI")]
    public string? ExpectedDocUri { get; set; }

    [JsonPropertyName("expectedNodeType")]
    public string? ExpectedNodeType { get; set; }

    [JsonPropertyName("expectedSegments")]
    public List<StructuralSegment>? ExpectedSegments { get; set; }
}

internal sealed class HmacVectorInput
{
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    [JsonPropertyName("secret")]
    public string Secret { get; set; } = string.Empty;

    [JsonPropertyName("timestampSec")]
    public long TimestampSec { get; set; }

    [JsonPropertyName("deliveryId")]
    public string DeliveryId { get; set; } = string.Empty;

    [JsonPropertyName("rawBody")]
    public string RawBody { get; set; } = string.Empty;

    [JsonPropertyName("expectedSignature")]
    public string ExpectedSignature { get; set; } = string.Empty;

    [JsonPropertyName("tsHeaders")]
    public Dictionary<string, string>? TsHeaders { get; set; }

    [JsonPropertyName("pyHeaders")]
    public Dictionary<string, string>? PyHeaders { get; set; }

    [JsonPropertyName("goHeaders")]
    public Dictionary<string, string>? GoHeaders { get; set; }
}

internal sealed class ConstantsExpectation
{
    [JsonPropertyName("defaultBaseUrl")]
    public string DefaultBaseUrl { get; set; } = string.Empty;

    [JsonPropertyName("defaultMcpUrl")]
    public string DefaultMcpUrl { get; set; } = string.Empty;

    [JsonPropertyName("mcpProtocolVersion")]
    public string McpProtocolVersion { get; set; } = string.Empty;

    [JsonPropertyName("vietnamProvinceCodes")]
    public List<string> VietnamProvinceCodes { get; set; } = [];

    [JsonPropertyName("searchInScopes")]
    public List<string> SearchInScopes { get; set; } = [];

    [JsonPropertyName("lawErrorCodes")]
    public List<string>? LawErrorCodes { get; set; }
}

internal sealed class ConformanceInput
{
    [JsonPropertyName("constants")]
    public ConstantsExpectation? Constants { get; set; }

    [JsonPropertyName("uriVectors")]
    public List<UriVector>? UriVectors { get; set; }

    [JsonPropertyName("hmacVectors")]
    public List<HmacVectorInput>? HmacVectors { get; set; }

    [JsonPropertyName("webhookEvents")]
    public List<JsonElement>? WebhookEvents { get; set; }

    [JsonPropertyName("restBaseUrl")]
    public string? RestBaseUrl { get; set; }

    [JsonPropertyName("restApiKey")]
    public string? RestApiKey { get; set; }

    [JsonPropertyName("mcpEndpoint")]
    public string? McpEndpoint { get; set; }

    [JsonPropertyName("mcpApiKey")]
    public string? McpApiKey { get; set; }

    [JsonPropertyName("expectedMcpTools")]
    public List<string>? ExpectedMcpTools { get; set; }
}

internal sealed class HmacVectorOutput
{
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    [JsonPropertyName("signature")]
    public string Signature { get; set; } = string.Empty;

    [JsonPropertyName("headers")]
    public Dictionary<string, string> Headers { get; set; } = [];
}

internal sealed class ConformanceOutput
{
    [JsonPropertyName("ok")]
    public bool Ok { get; set; }

    [JsonPropertyName("uriChecked")]
    public int UriChecked { get; set; }

    [JsonPropertyName("hmacResults")]
    public List<HmacVectorOutput>? HmacResults { get; set; }

    [JsonPropertyName("restRoutes")]
    public List<string>? RestRoutes { get; set; }

    [JsonPropertyName("mcpTools")]
    public List<string>? McpTools { get; set; }

    [JsonPropertyName("errors")]
    public List<string>? Errors { get; set; }
}

internal sealed class McpToolEchoPayload
{
    [JsonPropertyName("ok")]
    public bool Ok { get; set; }

    [JsonPropertyName("tool")]
    public string Tool { get; set; } = string.Empty;

    [JsonPropertyName("session")]
    public string Session { get; set; } = string.Empty;
}
