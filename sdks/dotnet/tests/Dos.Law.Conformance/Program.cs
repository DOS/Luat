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

var businessRiskAdvertised = cfg.EnableBusinessRisk;
var regulatoryImpactAdvertised = cfg.EnableRegulatoryImpact;
var caseLawAdvertised = cfg.EnableCaseLaw;
var templatesAdvertised = cfg.EnableTemplates;
var curatedDocxAdvertised = cfg.EnableCuratedDocx;
var catalogQueryAdvertised = cfg.EnableCatalogQuery;
var hsTariffAdvertised = cfg.EnableHsTariff;
var proceduresAdvertised = cfg.EnableProcedures;

if (modes.Contains("all") || modes.Contains("mcp"))
{
    if (!string.IsNullOrEmpty(cfg.McpEndpoint))
    {
        executed++;
        var (mcpTools, advertisedBusinessRisk, advertisedRegulatoryImpact, advertisedCaseLaw, advertisedTemplates, advertisedHsTariff, advertisedProcedures) = await VerifyMcpAsync(
            rep,
            cfg.McpEndpoint,
            cfg.McpApiKey ?? string.Empty,
            cfg.ExpectedMcpTools,
            cfg.EnableBusinessRisk,
            cfg.EnableRegulatoryImpact,
            cfg.EnableCaseLaw,
            cfg.EnableTemplates,
            cfg.EnableHsTariff,
            cfg.EnableProcedures);
        output.McpTools = mcpTools;
        if (advertisedBusinessRisk)
        {
            businessRiskAdvertised = true;
        }

        if (advertisedRegulatoryImpact)
        {
            regulatoryImpactAdvertised = true;
        }

        if (advertisedCaseLaw)
        {
            caseLawAdvertised = true;
        }

        if (advertisedTemplates)
        {
            templatesAdvertised = true;
        }

        if (advertisedHsTariff)
        {
            hsTariffAdvertised = true;
        }

        if (advertisedProcedures)
        {
            proceduresAdvertised = true;
        }
    }
    else if (!modes.Contains("all"))
    {
        rep.Check(false, "mcp mode requested without mcpEndpoint input");
    }
}

if (modes.Contains("all") || modes.Contains("rest"))
{
    if (!string.IsNullOrEmpty(cfg.RestBaseUrl))
    {
        executed++;
        output.RestRoutes = await VerifyRestAsync(
            rep,
            cfg.RestBaseUrl,
            cfg.RestApiKey ?? string.Empty,
            businessRiskAdvertised,
            regulatoryImpactAdvertised,
            caseLawAdvertised,
            templatesAdvertised,
            curatedDocxAdvertised,
            catalogQueryAdvertised,
            hsTariffAdvertised,
            proceduresAdvertised);
    }
    else if (!modes.Contains("all"))
    {
        rep.Check(false, "rest mode requested without restBaseUrl input");
    }
}

if (businessRiskAdvertised)
{
    VerifyTaxCodeValidator(rep);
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

    string[] canonicalImpactBases = ["mapped_obligations", "unmapped_text_change", "no_change"];
    rep.Check(
        LawConstants.RegulatoryImpactBases.SequenceEqual(canonicalImpactBases, StringComparer.Ordinal),
        $"RegulatoryImpactBases diverged: got [{string.Join(", ", LawConstants.RegulatoryImpactBases)}]");
    if (want.RegulatoryImpactBases is { Count: > 0 })
    {
        rep.Check(
            LawConstants.RegulatoryImpactBases.SequenceEqual(want.RegulatoryImpactBases, StringComparer.Ordinal),
            $"RegulatoryImpactBases diverged from expectation: got [{string.Join(", ", LawConstants.RegulatoryImpactBases)}], want [{string.Join(", ", want.RegulatoryImpactBases)}]");
    }

    string[] canonicalCaseLawStatuses = ["active", "superseded", "revoked"];
    rep.Check(
        LawConstants.CaseLawStatuses.SequenceEqual(canonicalCaseLawStatuses, StringComparer.Ordinal),
        $"CaseLawStatuses diverged: got [{string.Join(", ", LawConstants.CaseLawStatuses)}]");
    if (want.CaseLawStatuses is { Count: > 0 })
    {
        rep.Check(
            LawConstants.CaseLawStatuses.SequenceEqual(want.CaseLawStatuses, StringComparer.Ordinal),
            $"CaseLawStatuses diverged from expectation: got [{string.Join(", ", LawConstants.CaseLawStatuses)}], want [{string.Join(", ", want.CaseLawStatuses)}]");
    }

    string[] canonicalCaseLawDomains =
    [
        "dan-su",
        "hinh-su",
        "hanh-chinh",
        "kinh-doanh-thuong-mai",
        "lao-dong",
        "hon-nhan-gia-dinh",
        "dat-dai",
        "thue-tai-chinh",
        "khac",
    ];
    rep.Check(
        LawConstants.CaseLawDomains.SequenceEqual(canonicalCaseLawDomains, StringComparer.Ordinal),
        $"CaseLawDomains diverged: got [{string.Join(", ", LawConstants.CaseLawDomains)}]");
    if (want.CaseLawDomains is { Count: > 0 })
    {
        rep.Check(
            LawConstants.CaseLawDomains.SequenceEqual(want.CaseLawDomains, StringComparer.Ordinal),
            $"CaseLawDomains diverged from expectation: got [{string.Join(", ", LawConstants.CaseLawDomains)}], want [{string.Join(", ", want.CaseLawDomains)}]");
    }

    rep.Check(
        LawConstants.AnleSourceUrlPrefix == "https://anle.toaan.gov.vn/",
        $"AnleSourceUrlPrefix = '{LawConstants.AnleSourceUrlPrefix}', want 'https://anle.toaan.gov.vn/'");

    rep.Check(
        LawConstants.CatalogQueryMaxLength == 160,
        $"CatalogQueryMaxLength = {LawConstants.CatalogQueryMaxLength}, want 160");
    if (want.CatalogQueryMaxLength is { } wantCatalogQueryMaxLength)
    {
        rep.Check(
            LawConstants.CatalogQueryMaxLength == wantCatalogQueryMaxLength,
            $"CatalogQueryMaxLength = {LawConstants.CatalogQueryMaxLength}, want {wantCatalogQueryMaxLength}");
    }

    string[] canonicalTemplateSourceTypes = ["procedure_attachment", "statutory_appendix", "curated_contract"];
    rep.Check(
        LawConstants.TemplateSourceTypes.SequenceEqual(canonicalTemplateSourceTypes, StringComparer.Ordinal),
        $"TemplateSourceTypes diverged: got [{string.Join(", ", LawConstants.TemplateSourceTypes)}]");
    if (want.TemplateSourceTypes is { Count: > 0 })
    {
        rep.Check(
            LawConstants.TemplateSourceTypes.SequenceEqual(want.TemplateSourceTypes, StringComparer.Ordinal),
            $"TemplateSourceTypes diverged from expectation");
    }

    string[] canonicalTemplateSourceFilters = ["all", "curated_contract", "procedure", "appendix"];
    rep.Check(
        LawConstants.TemplateSourceFilters.SequenceEqual(canonicalTemplateSourceFilters, StringComparer.Ordinal),
        $"TemplateSourceFilters diverged: got [{string.Join(", ", LawConstants.TemplateSourceFilters)}]");
    if (want.TemplateSourceFilters is { Count: > 0 })
    {
        rep.Check(
            LawConstants.TemplateSourceFilters.SequenceEqual(want.TemplateSourceFilters, StringComparer.Ordinal),
            $"TemplateSourceFilters diverged from expectation");
    }

    string[] canonicalTemplateLanguages = ["vi", "vi-en"];
    rep.Check(
        LawConstants.TemplateLanguages.SequenceEqual(canonicalTemplateLanguages, StringComparer.Ordinal),
        $"TemplateLanguages diverged: got [{string.Join(", ", LawConstants.TemplateLanguages)}]");
    if (want.TemplateLanguages is { Count: > 0 })
    {
        rep.Check(
            LawConstants.TemplateLanguages.SequenceEqual(want.TemplateLanguages, StringComparer.Ordinal),
            $"TemplateLanguages diverged from expectation");
    }

    string[] canonicalCuratedContractCategories =
    [
        "lao-dong-nhan-su",
        "thuong-mai-dich-vu",
        "bat-dong-san-thue",
        "doanh-nghiep-dau-tu",
        "dan-su",
    ];
    rep.Check(
        LawConstants.CuratedContractCategories.SequenceEqual(canonicalCuratedContractCategories, StringComparer.Ordinal),
        $"CuratedContractCategories diverged: got [{string.Join(", ", LawConstants.CuratedContractCategories)}]");
    if (want.CuratedContractCategories is { Count: > 0 })
    {
        rep.Check(
            LawConstants.CuratedContractCategories.SequenceEqual(want.CuratedContractCategories, StringComparer.Ordinal),
            $"CuratedContractCategories diverged from expectation");
    }

    string[] canonicalTemplateEffectivenessStatuses = ["valid", "amended", "expired", "not_yet_effective", "unknown"];
    rep.Check(
        LawConstants.TemplateEffectivenessStatuses.SequenceEqual(canonicalTemplateEffectivenessStatuses, StringComparer.Ordinal),
        $"TemplateEffectivenessStatuses diverged: got [{string.Join(", ", LawConstants.TemplateEffectivenessStatuses)}]");
    if (want.TemplateEffectivenessStatuses is { Count: > 0 })
    {
        rep.Check(
            LawConstants.TemplateEffectivenessStatuses.SequenceEqual(want.TemplateEffectivenessStatuses, StringComparer.Ordinal),
            $"TemplateEffectivenessStatuses diverged from expectation");
    }

    string[] canonicalTemplateStatusFilters = ["all", "valid", "amended", "expired"];
    rep.Check(
        LawConstants.TemplateStatusFilters.SequenceEqual(canonicalTemplateStatusFilters, StringComparer.Ordinal),
        $"TemplateStatusFilters diverged: got [{string.Join(", ", LawConstants.TemplateStatusFilters)}]");
    if (want.TemplateStatusFilters is { Count: > 0 })
    {
        rep.Check(
            LawConstants.TemplateStatusFilters.SequenceEqual(want.TemplateStatusFilters, StringComparer.Ordinal),
            $"TemplateStatusFilters diverged from expectation");
    }

    string[] canonicalTemplateFileTypes = ["docx", "doc", "pdf", "html"];
    rep.Check(
        LawConstants.TemplateFileTypes.SequenceEqual(canonicalTemplateFileTypes, StringComparer.Ordinal),
        $"TemplateFileTypes diverged: got [{string.Join(", ", LawConstants.TemplateFileTypes)}]");
    if (want.TemplateFileTypes is { Count: > 0 })
    {
        rep.Check(
            LawConstants.TemplateFileTypes.SequenceEqual(want.TemplateFileTypes, StringComparer.Ordinal),
            $"TemplateFileTypes diverged from expectation");
    }

    string[] canonicalHsTariffRegimes =
    [
        "MFN", "NORMAL", "EXPORT", "VAT", "SCT",
        "ATIGA", "ACFTA", "AJCEP", "VJEPA", "AKFTA", "AANZFTA", "AIFTA",
        "VKFTA", "VCFTA", "VN_EAEU", "CPTPP", "EVFTA", "UKVFTA", "RCEP", "AHKFTA", "VIFTA",
    ];
    rep.Check(
        LawConstants.HsTariffRegimes.SequenceEqual(canonicalHsTariffRegimes, StringComparer.Ordinal),
        $"HsTariffRegimes diverged: got [{string.Join(", ", LawConstants.HsTariffRegimes)}]");
    if (want.HsTariffRegimes is { Count: > 0 })
    {
        rep.Check(
            LawConstants.HsTariffRegimes.SequenceEqual(want.HsTariffRegimes, StringComparer.Ordinal),
            "HsTariffRegimes diverged from expectation");
    }

    string[] canonicalHsFtaRegimes =
    [
        "ATIGA", "ACFTA", "AJCEP", "VJEPA", "AKFTA", "AANZFTA", "AIFTA",
        "VKFTA", "VCFTA", "VN_EAEU", "CPTPP", "EVFTA", "UKVFTA", "RCEP", "AHKFTA", "VIFTA",
    ];
    rep.Check(
        LawConstants.HsFtaRegimes.SequenceEqual(canonicalHsFtaRegimes, StringComparer.Ordinal),
        $"HsFtaRegimes diverged: got [{string.Join(", ", LawConstants.HsFtaRegimes)}]");
    if (want.HsFtaRegimes is { Count: > 0 })
    {
        rep.Check(
            LawConstants.HsFtaRegimes.SequenceEqual(want.HsFtaRegimes, StringComparer.Ordinal),
            "HsFtaRegimes diverged from expectation");
    }

    int[] canonicalHsCodeLevels = [2, 4, 6, 8];
    rep.Check(
        LawConstants.HsCodeLevels.SequenceEqual(canonicalHsCodeLevels),
        $"HsCodeLevels diverged: got [{string.Join(", ", LawConstants.HsCodeLevels)}]");
    if (want.HsCodeLevels is { Count: > 0 })
    {
        rep.Check(
            LawConstants.HsCodeLevels.SequenceEqual(want.HsCodeLevels),
            "HsCodeLevels diverged from expectation");
    }

    string[] canonicalHsTariffCurrencies = ["VND", "USD"];
    rep.Check(
        LawConstants.HsTariffCurrencies.SequenceEqual(canonicalHsTariffCurrencies, StringComparer.Ordinal),
        $"HsTariffCurrencies diverged: got [{string.Join(", ", LawConstants.HsTariffCurrencies)}]");
    if (want.HsTariffCurrencies is { Count: > 0 })
    {
        rep.Check(
            LawConstants.HsTariffCurrencies.SequenceEqual(want.HsTariffCurrencies, StringComparer.Ordinal),
            "HsTariffCurrencies diverged from expectation");
    }

    string[] canonicalHsMcpToolNames = ["search_hs_codes", "get_hs_tariff"];
    rep.Check(
        LawConstants.HsMcpToolNames.SequenceEqual(canonicalHsMcpToolNames, StringComparer.Ordinal),
        $"HsMcpToolNames diverged: got [{string.Join(", ", LawConstants.HsMcpToolNames)}]");
    if (want.HsMcpToolNames is { Count: > 0 })
    {
        rep.Check(
            LawConstants.HsMcpToolNames.SequenceEqual(want.HsMcpToolNames, StringComparer.Ordinal),
            "HsMcpToolNames diverged from expectation");
    }

    rep.Check(
        LawConstants.DvcqgSourceUrlPrefix == "https://dichvucong.gov.vn/",
        $"DvcqgSourceUrlPrefix = '{LawConstants.DvcqgSourceUrlPrefix}', want 'https://dichvucong.gov.vn/'");
    if (!string.IsNullOrEmpty(want.DvcqgSourceUrlPrefix))
    {
        rep.Check(
            LawConstants.DvcqgSourceUrlPrefix == want.DvcqgSourceUrlPrefix,
            $"DvcqgSourceUrlPrefix = '{LawConstants.DvcqgSourceUrlPrefix}', want '{want.DvcqgSourceUrlPrefix}'");
    }

    string[] canonicalProcedureLevels = ["ministry", "province", "ward"];
    rep.Check(
        LawConstants.ProcedureLevels.SequenceEqual(canonicalProcedureLevels, StringComparer.Ordinal),
        $"ProcedureLevels diverged: got [{string.Join(", ", LawConstants.ProcedureLevels)}]");
    if (want.ProcedureLevels is { Count: > 0 })
    {
        rep.Check(
            LawConstants.ProcedureLevels.SequenceEqual(want.ProcedureLevels, StringComparer.Ordinal),
            "ProcedureLevels diverged from expectation");
    }

    string[] canonicalProcedureDriftSeverities = ["expired", "partially_repealed", "amended", "not_yet_effective"];
    rep.Check(
        LawConstants.ProcedureDriftSeverities.SequenceEqual(canonicalProcedureDriftSeverities, StringComparer.Ordinal),
        $"ProcedureDriftSeverities diverged: got [{string.Join(", ", LawConstants.ProcedureDriftSeverities)}]");
    if (want.ProcedureDriftSeverities is { Count: > 0 })
    {
        rep.Check(
            LawConstants.ProcedureDriftSeverities.SequenceEqual(want.ProcedureDriftSeverities, StringComparer.Ordinal),
            "ProcedureDriftSeverities diverged from expectation");
    }

    string[] canonicalProcedureMcpToolNames = ["search_procedures", "get_procedure"];
    rep.Check(
        LawConstants.ProcedureMcpToolNames.SequenceEqual(canonicalProcedureMcpToolNames, StringComparer.Ordinal),
        $"ProcedureMcpToolNames diverged: got [{string.Join(", ", LawConstants.ProcedureMcpToolNames)}]");
    if (want.ProcedureMcpToolNames is { Count: > 0 })
    {
        rep.Check(
            LawConstants.ProcedureMcpToolNames.SequenceEqual(want.ProcedureMcpToolNames, StringComparer.Ordinal),
            "ProcedureMcpToolNames diverged from expectation");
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

    // Golden VBHN consolidated legal document reference checks (#11148)
    (string? DocUri, string? DocNumber, bool Expected)[] vbhnVectors =
    [
        ("vn/vbhn/2026/03-vbhn-btc", null, true),
        ("VN/VBHN/2026/03-VBHN-BTC/art-4", null, true),
        ("vn/nd/2025/181-nd-cp", "03/VBHN-BTC", true),
        ("not-a-uri", "12-vbhn-2026", true),
        (null, "03 VBHN BTC", true),
        ("vn/nd/2026/144-nd-cp", "144/2026/NĐ-CP", false),
        (null, "03/VBHN2026-BTC", false),
        (null, null, false),
    ];
    foreach (var (docUri, docNumber, expected) in vbhnVectors)
    {
        var got = CanonicalUri.IsConsolidatedLegalDocRef(docUri, docNumber);
        rep.Check(
            got == expected,
            $"IsConsolidatedLegalDocRef('{docUri}', '{docNumber}') = {got}, want {expected}");
    }

    // Golden Supreme Court Precedent (Án lệ) slug validator checks (#11206)
    (string? Slug, bool Expected)[] caseLawSlugVectors =
    [
        ("an-le-so-01-2016-al", true),
        ("  an-le-so-01-2016-al  ", true),
        ("a", true),
        (new string('a', 160), true),
        (null, false),
        ("", false),
        ("   ", false),
        (new string('a', 161), false),
        ("An-Le-01", false),
        ("an_le_01", false),
        ("-an-le-01", false),
        ("an-le-01-", false),
        ("an--le-01", false),
        ("an-le/01", false),
    ];
    foreach (var (slug, expected) in caseLawSlugVectors)
    {
        var got = CanonicalUri.IsValidCaseLawSlug(slug);
        rep.Check(got == expected, $"IsValidCaseLawSlug('{slug}') = {got}, want {expected}");
    }

    // Golden Official Legal Template ID & gov download URL sanitizer checks (#11333, #11357)
    (string? Id, bool Expected)[] templateIdVectors =
    [
        ("proc:1.000001_0", true),
        ("  app:vn-tt-2021-80-app-1  ", true),
        ("app:a", true),
        ("curated:hop-dong-lao-dong", true),
        ("  curated:a  ", true),
        (null, false),
        ("", false),
        ("other:123", false),
        ("proc:-bad", false),
        ("proc:a/b", false),
        ("curated:Bad-Slug", false),
    ];
    foreach (var (id, expected) in templateIdVectors)
    {
        var got = CanonicalUri.IsValidTemplateId(id);
        rep.Check(got == expected, $"IsValidTemplateId('{id}') = {got}, want {expected}");
    }

    rep.Check(CanonicalUri.IsValidCuratedTemplateId("curated:hop-dong-lao-dong"), "IsValidCuratedTemplateId accepts valid slug");
    rep.Check(!CanonicalUri.IsValidCuratedTemplateId("proc:1.000001_0"), "IsValidCuratedTemplateId rejects proc:");
    rep.Check(
        CanonicalUri.IsValidDocxDownloadPath("/v1/law/templates/curated:hop-dong-lao-dong/docx"),
        "IsValidDocxDownloadPath accepts valid path");
    rep.Check(
        !CanonicalUri.IsValidDocxDownloadPath("/v1/law/templates/proc:1.000001_0/docx"),
        "IsValidDocxDownloadPath rejects proc: path");

    rep.Check(
        CanonicalUri.SanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn/files/mau-01.docx") == "https://dichvucong.gov.vn/files/mau-01.docx",
        "SanitizeOfficialGovDownloadUrl should accept *.gov.vn HTTPS");
    rep.Check(
        CanonicalUri.SanitizeOfficialGovDownloadUrl("https://vbpl.vn/FileData/mau.pdf") == "https://vbpl.vn/FileData/mau.pdf",
        "SanitizeOfficialGovDownloadUrl should accept vbpl.vn HTTPS");
    rep.Check(
        CanonicalUri.SanitizeOfficialGovDownloadUrl("https://quochoi.vn/forms/mau.doc") == "https://quochoi.vn/forms/mau.doc",
        "SanitizeOfficialGovDownloadUrl should accept quochoi.vn HTTPS");
    rep.Check(
        CanonicalUri.SanitizeOfficialGovDownloadUrl("http://dichvucong.gov.vn/files/mau.docx") is null,
        "SanitizeOfficialGovDownloadUrl must reject HTTP");
    rep.Check(
        CanonicalUri.SanitizeOfficialGovDownloadUrl("https://evil.com/mau.docx") is null,
        "SanitizeOfficialGovDownloadUrl must reject non-gov host");

    // Golden HS Code & FTA Tariff helper checks (DOS/DOS.AI#11576)
    rep.Check(CanonicalUri.NormalizeHsCodeInput("8517.13.00") == "85171300", "NormalizeHsCodeInput 8-digit dotted");
    rep.Check(CanonicalUri.NormalizeHsCodeInput("  8517 13 00  ") == "85171300", "NormalizeHsCodeInput 8-digit spaced");
    rep.Check(CanonicalUri.NormalizeHsCodeInput("85") == "85", "NormalizeHsCodeInput 2-digit");
    rep.Check(CanonicalUri.NormalizeHsCodeInput("8517") == "8517", "NormalizeHsCodeInput 4-digit");
    rep.Check(CanonicalUri.NormalizeHsCodeInput("8517.13") == "851713", "NormalizeHsCodeInput 6-digit");
    rep.Check(CanonicalUri.NormalizeHsCodeInput("851") is null, "NormalizeHsCodeInput rejects 3-digit");
    rep.Check(CanonicalUri.NormalizeHsCodeInput("8517.13.00\n") is null, "NormalizeHsCodeInput rejects newline");
    rep.Check(CanonicalUri.NormalizeHsCodeInput("\uff18\uff15\uff11\uff17") is null, "NormalizeHsCodeInput rejects fullwidth digits");
    rep.Check(CanonicalUri.NormalizeHsCodeInput("../8517") is null, "NormalizeHsCodeInput rejects path traversal");
    rep.Check(CanonicalUri.IsValidHsCode("8517.13.00"), "IsValidHsCode accepts valid");
    rep.Check(!CanonicalUri.IsValidHsCode("8517A"), "IsValidHsCode rejects letters");
    rep.Check(CanonicalUri.IsHsFtaRegime("EVFTA"), "IsHsFtaRegime accepts EVFTA");
    rep.Check(!CanonicalUri.IsHsFtaRegime("MFN"), "IsHsFtaRegime rejects MFN");
    rep.Check(CanonicalUri.IsValidHsChapter("85"), "IsValidHsChapter accepts 85");
    rep.Check(!CanonicalUri.IsValidHsChapter("851"), "IsValidHsChapter rejects 3-digit");
    rep.Check(CanonicalUri.IsSafeHsSourceUrl("https://customs.gov.vn/hs/85171300"), "IsSafeHsSourceUrl accepts https");
    rep.Check(!CanonicalUri.IsSafeHsSourceUrl("http://customs.gov.vn/hs/85171300"), "IsSafeHsSourceUrl rejects http");
    rep.Check(!CanonicalUri.IsSafeHsSourceUrl("javascript:alert(1)"), "IsSafeHsSourceUrl rejects javascript:");
    rep.Check(!CanonicalUri.IsSafeHsSourceUrl("https://user:pass@customs.gov.vn/hs"), "IsSafeHsSourceUrl rejects userinfo");

    // Golden Administrative Procedures (TTHC) validator checks (DOS/DOS.AI#11643)
    rep.Check(CanonicalUri.IsValidProcedureCodeOrSlug("1.002044"), "IsValidProcedureCodeOrSlug accepts numeric dotted code");
    rep.Check(CanonicalUri.IsValidProcedureCodeOrSlug("2.002043.H26"), "IsValidProcedureCodeOrSlug accepts code with suffix");
    rep.Check(CanonicalUri.IsValidProcedureCodeOrSlug("2-002043-dang-ky-thanh-lap-cong-ty-co-phan"), "IsValidProcedureCodeOrSlug accepts slug");
    rep.Check(!CanonicalUri.IsValidProcedureCodeOrSlug("."), "IsValidProcedureCodeOrSlug rejects dot");
    rep.Check(!CanonicalUri.IsValidProcedureCodeOrSlug(".."), "IsValidProcedureCodeOrSlug rejects double dot");
    rep.Check(!CanonicalUri.IsValidProcedureCodeOrSlug("..."), "IsValidProcedureCodeOrSlug rejects triple dot");
    rep.Check(!CanonicalUri.IsValidProcedureCodeOrSlug("---"), "IsValidProcedureCodeOrSlug rejects punctuation-only");
    rep.Check(!CanonicalUri.IsValidProcedureCodeOrSlug("2.002043/extra"), "IsValidProcedureCodeOrSlug rejects slash");
    rep.Check(!CanonicalUri.IsValidProcedureCodeOrSlug("1.002044\n"), "IsValidProcedureCodeOrSlug rejects newline");
    rep.Check(CanonicalUri.IsValidDvcqgSourceUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044"), "IsValidDvcqgSourceUrl accepts canonical DVCQG URL");
    rep.Check(!CanonicalUri.IsValidDvcqgSourceUrl("http://dichvucong.gov.vn/p/home/dvc.html"), "IsValidDvcqgSourceUrl rejects http");
    rep.Check(!CanonicalUri.IsValidDvcqgSourceUrl("https://dichvucong.gov.vn.evil.com/p/home"), "IsValidDvcqgSourceUrl rejects suffix hijack");
    rep.Check(!CanonicalUri.IsValidDvcqgSourceUrl("https://user:pass@dichvucong.gov.vn/p/home"), "IsValidDvcqgSourceUrl rejects userinfo");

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

static void VerifyTaxCodeValidator(Reporter rep)
{
    rep.Check(TaxCodeValidator.IsValidTaxCode("0101234567"), "TaxCodeValidator should accept 10-digit enterprise MST");
    rep.Check(TaxCodeValidator.IsValidTaxCode("0101234567-001"), "TaxCodeValidator should accept 10-3 branch MST");
    rep.Check(TaxCodeValidator.IsValidTaxCode("079090001234"), "TaxCodeValidator should accept 12-digit CCCD HKD");
    rep.Check(TaxCodeValidator.ClassifyTaxCodeKind("0101234567") == BusinessEntityKind.Enterprise, "ClassifyTaxCodeKind 10-digit");
    rep.Check(TaxCodeValidator.ClassifyTaxCodeKind("0101234567-001") == BusinessEntityKind.Branch, "ClassifyTaxCodeKind 10-3");
    rep.Check(TaxCodeValidator.ClassifyTaxCodeKind("079090001234") == BusinessEntityKind.Household, "ClassifyTaxCodeKind 12-digit");

    // Strict ASCII guards (reject Unicode digits, newlines, whitespace, invalid lengths)
    rep.Check(!TaxCodeValidator.IsValidTaxCode("0101234567\n"), "TaxCodeValidator must reject trailing newline");
    rep.Check(!TaxCodeValidator.IsValidTaxCode("01012345\u0666\u0667"), "TaxCodeValidator must reject Arabic-Indic digits");
    rep.Check(!TaxCodeValidator.IsValidTaxCode("01012345\uff16\uff17"), "TaxCodeValidator must reject fullwidth digits");
    rep.Check(!TaxCodeValidator.IsValidTaxCode("010123456"), "TaxCodeValidator must reject 9-digit code");
    rep.Check(!TaxCodeValidator.IsValidTaxCode(" 0101234567"), "TaxCodeValidator must reject leading whitespace");
}

static async Task<List<string>?> VerifyRestAsync(
    Reporter rep,
    string baseUrl,
    string apiKey,
    bool enableBusinessRisk,
    bool enableRegulatoryImpact,
    bool enableCaseLaw,
    bool enableTemplates,
    bool enableCuratedDocx,
    bool enableCatalogQuery,
    bool enableHsTariff,
    bool enableProcedures)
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
            Q = enableCatalogQuery ? "  hóa đơn điện tử  " : null,
        }, ct);
        rep.Check(cat.Items.Count == 3 && cat.Facets.TotalDocuments == 3 && cat.Facets.CountsByScope?.Count == 2, "BrowseCatalog response mismatch");
        if (enableCatalogQuery)
        {
            var rejectedOverlong = false;
            try
            {
                await client.BrowseCatalogAsync(new BrowseCatalogRequest
                {
                    Q = new string('a', LawConstants.CatalogQueryMaxLength + 1),
                }, ct);
            }
            catch (ArgumentException)
            {
                rejectedOverlong = true;
            }

            rep.Check(rejectedOverlong, "BrowseCatalog must reject q > 160 characters client-side");
        }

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

        if (enableBusinessRisk)
        {
            // 20. GetEntitlements -> GET /entitlements
            var ent = await client.GetEntitlementsAsync(ct);
            rep.Check(!string.IsNullOrEmpty(ent.Tier) && !string.IsNullOrEmpty(ent.WatchlistPlan) && ent.WatchlistMaxMsts >= 5, "GetEntitlements response mismatch");

            // 21. CheckBusinessRisk -> POST /risk/lookup (JSON POST body, never query string)
            var risk = await client.CheckBusinessRiskAsync(new CheckBusinessRiskRequest
            {
                TaxCode = "0101234567",
                IncludeIndustries = true,
                IncludeFuzzyMatches = false,
            }, ct);
            rep.Check(risk.TaxCode == "0101234567" && !string.IsNullOrEmpty(risk.OverallStatus), "CheckBusinessRisk response mismatch");

            // 22. CheckInvoiceVendorRisk -> POST /risk/invoice-check
            var inv = await client.CheckInvoiceVendorRiskAsync(new CheckInvoiceVendorRiskRequest
            {
                TaxCode = "0101234567",
                InvoiceDate = "2025-08-15",
                InvoiceAmountVnd = 10_000_000,
                InvoiceType = InvoiceType.VatEinvoice,
            }, ct);
            rep.Check(inv.TaxCode == "0101234567" && !string.IsNullOrEmpty(inv.TemporalVerdict), "CheckInvoiceVendorRisk response mismatch");

            // 23. ListMstWatchlist -> GET /risk/watchlist
            var wl = await client.ListMstWatchlistAsync(new ListMstWatchlistQuery { Limit = 50, Offset = 0 }, ct);
            rep.Check(!string.IsNullOrEmpty(wl.WatchlistPlan) && wl.WatchlistMaxMsts >= 5, "ListMstWatchlist response mismatch");

            // 24. AddMstWatchlist -> POST /risk/watchlist
            var added = await client.AddMstWatchlistAsync(new AddMstWatchlistRequest
            {
                Items = [new AddMstWatchlistItemInput { TaxCode = "0101234567", Label = "Vendor A" }],
            }, ct);
            rep.Check(!string.IsNullOrEmpty(added.SubscriptionId), "AddMstWatchlist response mismatch");

            // 25. DeleteMstWatchlistItem -> DELETE /risk/watchlist/{id}
            var delWl = await client.DeleteMstWatchlistItemAsync("01950000-0000-7000-8000-000000000030", ct);
            rep.Check(delWl.Deleted && delWl.ItemId == "01950000-0000-7000-8000-000000000030", "DeleteMstWatchlistItem response mismatch");

            // 26. CreateBusinessRiskCorrection -> POST /risk/corrections
            var corr = await client.CreateBusinessRiskCorrectionAsync(new CreateBusinessRiskCorrectionRequest
            {
                TaxCode = "0101234567",
                ReinstatementNoticeNumber = "TB-2026-001",
                EvidenceNote = "Taxpayer status restored to 00 per official notice.",
            }, ct);
            rep.Check(!string.IsNullOrEmpty(corr.RequestId) && corr.TaxCode == "0101234567", "CreateBusinessRiskCorrection response mismatch");
        }

        if (enableRegulatoryImpact)
        {
            // 27. AssessRegulatoryImpact -> POST /compliance/impact
            var impact = await client.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
            {
                NodeUri = "vn/nd/2020/123-nd-cp/art-10/cl-2",
                DateA = "2025-01-01",
                DateB = "2026-07-01",
                EntityProfile = new EntityProfile
                {
                    EntityType = EntityType.Sme,
                    TaxMethod = TaxMethod.Deduction,
                },
            }, ct);
            rep.Check(
                !string.IsNullOrEmpty(impact.TargetUri) &&
                !string.IsNullOrEmpty(impact.ImpactLevel) &&
                impact.HumanReviewRequired &&
                impact.DiffSummary is not null,
                "AssessRegulatoryImpact response mismatch");
            if (impact.ImpactBasis is not null)
            {
                rep.Check(
                    LawConstants.RegulatoryImpactBases.Contains(impact.ImpactBasis, StringComparer.Ordinal),
                    $"AssessRegulatoryImpact unexpected impact_basis '{impact.ImpactBasis}'");
            }

            if (impact.DiffSummary?.OperativeAmendingActs is not null)
            {
                foreach (var act in impact.DiffSummary.OperativeAmendingActs)
                {
                    rep.Check(
                        CanonicalUri.IsValidDocumentUri(act.DocUri),
                        $"AssessRegulatoryImpact operative_amending_acts invalid doc_uri '{act.DocUri}'");
                }
            }

            if (impact.DiffSummary?.ConsolidatedSourceDocUri is not null)
            {
                rep.Check(
                    CanonicalUri.IsValidDocumentUri(impact.DiffSummary.ConsolidatedSourceDocUri) &&
                    CanonicalUri.IsConsolidatedLegalDocRef(
                        impact.DiffSummary.ConsolidatedSourceDocUri,
                        impact.DiffSummary.ConsolidatedSourceDocNumber),
                    $"AssessRegulatoryImpact invalid consolidated_source_doc_uri '{impact.DiffSummary.ConsolidatedSourceDocUri}'");
            }
        }

        if (enableCaseLaw)
        {
            // 28. SearchCaseLawPrecedents -> GET /case-law
            var caseLawSearch = await client.SearchCaseLawPrecedentsAsync(new CaseLawSearchInput
            {
                Domain = CaseLawDomain.DanSu,
                Status = CaseLawStatus.Active,
                Page = 1,
                Limit = 20,
            }, ct);
            rep.Check(
                caseLawSearch.Items.Count >= 1 &&
                caseLawSearch.Facets is not null &&
                caseLawSearch.Total >= caseLawSearch.Items.Count,
                "SearchCaseLawPrecedents response mismatch");

            // 29. GetCaseLawPrecedent -> GET /case-law/{slug}
            var precedent = await client.GetCaseLawPrecedentAsync("an-le-so-01-2016-al", ct);
            rep.Check(
                precedent.Slug == "an-le-so-01-2016-al" &&
                !string.IsNullOrEmpty(precedent.PrecedentNumber) &&
                precedent.SourceUrl.StartsWith(LawConstants.AnleSourceUrlPrefix, StringComparison.Ordinal) &&
                precedent.LegalBases is not null,
                "GetCaseLawPrecedent response mismatch");
        }

        if (enableTemplates)
        {
            // 30. ListTemplates -> GET /templates
            var templates = await client.ListTemplatesAsync(new ListTemplatesRequest
            {
                SourceType = TemplateSourceFilter.Procedure,
                Status = TemplateStatusFilter.Valid,
                Page = 1,
                Limit = 20,
            }, ct);
            rep.Check(
                templates.Items.Count >= 1 &&
                templates.Pagination is not null &&
                templates.Filters is not null,
                "ListTemplates response mismatch");

            // 31. GetTemplateById -> GET /templates/{id}
            var tpl = await client.GetTemplateByIdAsync("proc:1.000001_0", asOfDate: "2026-12-20", ct);
            rep.Check(
                tpl.Id == "proc:1.000001_0" &&
                !string.IsNullOrEmpty(tpl.Title) &&
                tpl.LegalBases is not null,
                "GetTemplateById response mismatch");
        }

        if (enableCuratedDocx)
        {
            // 32. DownloadTemplateDocx -> GET /templates/{id}/docx
            var docx = await client.DownloadTemplateDocxAsync("curated:hop-dong-lao-dong", ct);
            rep.Check(
                docx.Data.Length > 0 &&
                !string.IsNullOrEmpty(docx.ContentType),
                "DownloadTemplateDocx response mismatch");
        }

        if (enableHsTariff)
        {
            // 33. SearchHsCodes -> GET /hs-codes
            var hsSearch = await client.SearchHsCodesAsync(new HsCodeSearchQuery
            {
                Q = "điện thoại",
                Chapter = "85",
                Level = 8,
                Regime = HsTariffRegime.Mfn,
                AsOf = "2026-12-20",
                Page = 1,
                Limit = 20,
            }, ct);
            rep.Check(
                hsSearch.Items.Count >= 1 &&
                hsSearch.Total >= hsSearch.Items.Count,
                "SearchHsCodes response mismatch");

            // 34. GetHsCodeDetail -> GET /hs-codes/{code}
            var hsDetail = await client.GetHsCodeDetailAsync("8517.13.00", regime: HsTariffRegime.Evfta, asOf: "2026-12-20", ct);
            rep.Check(
                hsDetail.Code == "85171300" &&
                !string.IsNullOrEmpty(hsDetail.DescriptionVi) &&
                hsDetail.Rates is not null,
                "GetHsCodeDetail response mismatch");

            // 35. CalculateHsTariff -> POST /hs-codes/calculate
            var hsCalc = await client.CalculateHsTariffAsync(new HsTariffCalculateRequest
            {
                HsCode = "8517.13.00",
                CifValue = 10_000,
                Currency = HsTariffCurrency.Usd,
                ExchangeRateVnd = 25_000,
                Regime = HsTariffRegime.Evfta,
                AsOf = "2026-12-20",
            }, ct);
            rep.Check(
                hsCalc.HsCode == "85171300" &&
                hsCalc.LandedCostVnd >= hsCalc.CifValueVnd,
                "CalculateHsTariff response mismatch");
        }

        if (enableProcedures)
        {
            // 36. SearchProcedures -> GET /procedures
            var procSearch = await client.SearchProceduresAsync(new ProcedureSearchQuery
            {
                Q = "đăng ký doanh nghiệp",
                Level = ProcedureLevel.Province,
                FullProcess = true,
                Page = 1,
                PageSize = 20,
            }, ct);
            rep.Check(
                procSearch.Items.Count >= 1 &&
                procSearch.Pagination is not null &&
                procSearch.Filters is not null,
                "SearchProcedures response mismatch");

            // 37. GetProcedure -> GET /procedures/{codeOrSlug}
            var procDetail = await client.GetProcedureAsync("1.002044", asOfDate: "2026-12-20", ct);
            rep.Check(
                procDetail.ProcedureCode == "1.002044" &&
                !string.IsNullOrEmpty(procDetail.Name) &&
                CanonicalUri.IsValidDvcqgSourceUrl(procDetail.SourceUrl) &&
                procDetail.LegalBases is not null,
                "GetProcedure response mismatch");
        }
    }
    catch (Exception ex)
    {
        rep.Check(false, $"REST verification threw exception: {ex.Message}");
    }

    var expectedRoutesList = new List<(string Method, string Path, bool HasBody)>
    {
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
    };
    if (enableBusinessRisk)
    {
        expectedRoutesList.Add(("GET", "/v1/law/entitlements", false));
        expectedRoutesList.Add(("POST", "/v1/law/risk/lookup", true));
        expectedRoutesList.Add(("POST", "/v1/law/risk/invoice-check", true));
        expectedRoutesList.Add(("GET", "/v1/law/risk/watchlist", false));
        expectedRoutesList.Add(("POST", "/v1/law/risk/watchlist", true));
        expectedRoutesList.Add(("DELETE", "/v1/law/risk/watchlist/01950000-0000-7000-8000-000000000030", false));
        expectedRoutesList.Add(("POST", "/v1/law/risk/corrections", true));
    }

    if (enableRegulatoryImpact)
    {
        expectedRoutesList.Add(("POST", "/v1/law/compliance/impact", true));
    }

    if (enableCaseLaw)
    {
        expectedRoutesList.Add(("GET", "/v1/law/case-law", false));
        expectedRoutesList.Add(("GET", "/v1/law/case-law/an-le-so-01-2016-al", false));
    }

    if (enableTemplates)
    {
        expectedRoutesList.Add(("GET", "/v1/law/templates", false));
        expectedRoutesList.Add(("GET", "/v1/law/templates/proc%3A1.000001_0", false));
    }

    if (enableCuratedDocx)
    {
        expectedRoutesList.Add(("GET", "/v1/law/templates/curated%3Ahop-dong-lao-dong/docx", false));
    }

    if (enableHsTariff)
    {
        expectedRoutesList.Add(("GET", "/v1/law/hs-codes", false));
        expectedRoutesList.Add(("GET", "/v1/law/hs-codes/85171300", false));
        expectedRoutesList.Add(("POST", "/v1/law/hs-codes/calculate", true));
    }

    if (enableProcedures)
    {
        expectedRoutesList.Add(("GET", "/v1/law/procedures", false));
        expectedRoutesList.Add(("GET", "/v1/law/procedures/1.002044", false));
    }

    var expectedRoutes = expectedRoutesList.ToArray();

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
        var wantAccept = req.Path.EndsWith("/docx", StringComparison.Ordinal)
            ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/json"
            : "application/json";
        rep.Check(req.Accept == wantAccept, $"REST route[{i}] ({route}) Accept = '{req.Accept}', want '{wantAccept}'");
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
        if (enableCatalogQuery)
        {
            rep.Check(
                qCatalog.GetValueOrDefault("q") == "hóa đơn điện tử",
                $"BrowseCatalog q query mismatch: {captured[0].RawQuery}");
        }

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

static async Task<(List<string>? Tools, bool BusinessRiskAdvertised, bool RegulatoryImpactAdvertised, bool CaseLawAdvertised, bool TemplatesAdvertised, bool HsTariffAdvertised, bool ProceduresAdvertised)> VerifyMcpAsync(
    Reporter rep,
    string endpoint,
    string apiKey,
    List<string>? expectedTools,
    bool enableBusinessRisk,
    bool enableRegulatoryImpact,
    bool enableCaseLaw,
    bool enableTemplates,
    bool enableHsTariff,
    bool enableProcedures)
{
    if (!TryRequireLoopbackEndpoint(endpoint, "MCP", out var loopErr))
    {
        rep.Check(false, loopErr);
        return (null, false, false, false, false, false, false);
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
    var hasBusinessRisk = enableBusinessRisk;
    var hasRegulatoryImpact = enableRegulatoryImpact;
    var hasCaseLaw = enableCaseLaw;
    var hasTemplates = enableTemplates;
    var hasHsTariff = enableHsTariff;
    var hasProcedures = enableProcedures;

    try
    {
        var initRes = await mcp.InitializeAsync(ct);
        rep.Check(initRes.ProtocolVersion == LawConstants.McpProtocolVersion, $"MCP Initialize ProtocolVersion = '{initRes.ProtocolVersion}'");
        rep.Check(mcp.SessionId == "mock-sess-2026", $"MCP SessionId = '{mcp.SessionId}', want 'mock-sess-2026'");

        await mcp.PingAsync(ct);

        var toolsRes = await mcp.ListToolsAsync(ct);
        rep.Check(toolsRes.Tools.Count is 11 or 13 or 14 or 16 or 18 or 20 or 22 or 25 or 26, $"MCP ListTools count = {toolsRes.Tools.Count}, want 11, 13, 14, 16, 18, 20, 22, 25, or 26");
        if (toolsRes.Tools.Any(t => string.Equals(t.Name, "check_business_risk", StringComparison.Ordinal)))
        {
            hasBusinessRisk = true;
        }

        if (toolsRes.Tools.Any(t => string.Equals(t.Name, "assess_regulatory_impact", StringComparison.Ordinal)))
        {
            hasRegulatoryImpact = true;
        }

        if (toolsRes.Tools.Any(t => string.Equals(t.Name, "search_precedents", StringComparison.Ordinal)))
        {
            hasCaseLaw = true;
        }

        if (toolsRes.Tools.Any(t => string.Equals(t.Name, "search_templates", StringComparison.Ordinal)))
        {
            hasTemplates = true;
        }

        if (toolsRes.Tools.Any(t => string.Equals(t.Name, "search_hs_codes", StringComparison.Ordinal)))
        {
            hasHsTariff = true;
        }

        if (toolsRes.Tools.Any(t => string.Equals(t.Name, "search_procedures", StringComparison.Ordinal)))
        {
            hasProcedures = true;
        }

        if (expectedTools is { Count: > 0 })
        {
            var gotNames = toolsRes.Tools.Select(t => t.Name).ToList();
            rep.Check(gotNames.SequenceEqual(expectedTools, StringComparer.Ordinal), "MCP tools/list diverged");
        }

        var rawRes = await mcp.CallToolAsync("search_laws", new Dictionary<string, object?> { ["query"] = "hóa đơn điện tử" }, ct);
        AssertMcpToolResult(rep, "CallTool(search_laws)", "search_laws", rawRes);

        var toolCalls = new List<(string Name, Func<Task<McpToolCallResult>> Call)>
        {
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
        };

        if (hasBusinessRisk)
        {
            toolCalls.Add(("check_business_risk", () => mcp.CheckBusinessRiskAsync(new CheckBusinessRiskRequest { TaxCode = "0101234567" }, ct)));
            toolCalls.Add(("check_invoice_vendor_risk", () => mcp.CheckInvoiceVendorRiskAsync(new CheckInvoiceVendorRiskRequest { TaxCode = "0101234567", InvoiceDate = "2025-08-15" }, ct)));
        }

        if (hasRegulatoryImpact)
        {
            toolCalls.Add(("assess_regulatory_impact", () => mcp.AssessRegulatoryImpactAsync(new AssessRegulatoryImpactRequest
            {
                NodeUri = "vn/nd/2020/123-nd-cp/art-10/cl-2",
                DateA = "2025-01-01",
                DateB = "2026-07-01",
                EntityProfile = new EntityProfile { EntityType = EntityType.Sme, TaxMethod = TaxMethod.Deduction },
            }, ct)));
        }

        if (hasCaseLaw)
        {
            toolCalls.Add(("search_precedents", () => mcp.SearchPrecedentsAsync(new CaseLawSearchInput
            {
                Domain = CaseLawDomain.DanSu,
                Status = CaseLawStatus.Active,
                Page = 1,
                Limit = 20,
            }, ct)));
            toolCalls.Add(("get_precedent", () => mcp.GetPrecedentAsync(new GetCaseLawPrecedentInput
            {
                Slug = "an-le-so-01-2016-al",
            }, ct)));
        }

        if (hasTemplates)
        {
            toolCalls.Add(("search_templates", () => mcp.SearchTemplatesAsync(new ListTemplatesRequest
            {
                SourceType = TemplateSourceFilter.Procedure,
                Status = TemplateStatusFilter.Valid,
                Page = 1,
                Limit = 20,
            }, ct)));
            toolCalls.Add(("get_template", () => mcp.GetTemplateAsync(new GetTemplateRequest
            {
                Id = "proc:1.000001_0",
                AsOfDate = "2026-12-20",
            }, ct)));
        }

        if (hasHsTariff)
        {
            toolCalls.Add(("search_hs_codes", () => mcp.SearchHsCodesAsync(new SearchHsCodesMcpInput
            {
                Q = "điện thoại",
                Chapter = "85",
                Level = 8,
                Regime = HsTariffRegime.Mfn,
                Page = 1,
                Limit = 20,
            }, ct)));
            toolCalls.Add(("get_hs_tariff", () => mcp.GetHsTariffAsync(new GetHsTariffMcpInput
            {
                HsCode = "8517.13.00",
                Regime = HsTariffRegime.Evfta,
                AsOf = "2026-12-20",
            }, ct)));
        }

        if (hasProcedures)
        {
            toolCalls.Add(("search_procedures", () => mcp.SearchProceduresAsync(new ProcedureSearchQuery
            {
                Q = "đăng ký doanh nghiệp",
                Level = ProcedureLevel.Province,
                FullProcess = true,
                Page = 1,
                PageSize = 20,
            }, ct)));
            toolCalls.Add(("get_procedure", () => mcp.GetProcedureAsync(new GetProcedureRequest
            {
                CodeOrSlug = "1.002044",
                AsOfDate = "2026-12-20",
            }, ct)));
        }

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

    var expectedRequests = 16 + (hasBusinessRisk ? 2 : 0) + (hasRegulatoryImpact ? 1 : 0) + (hasCaseLaw ? 2 : 0) + (hasTemplates ? 2 : 0) + (hasHsTariff ? 2 : 0) + (hasProcedures ? 2 : 0);
    var captured = recording.Snapshot();
    rep.Check(captured.Count == expectedRequests, $"expected {expectedRequests} MCP HTTP requests, captured {captured.Count}");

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

    return (called, hasBusinessRisk, hasRegulatoryImpact, hasCaseLaw, hasTemplates, hasHsTariff, hasProcedures);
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

    [JsonPropertyName("regulatoryImpactBases")]
    public List<string>? RegulatoryImpactBases { get; set; }

    [JsonPropertyName("caseLawStatuses")]
    public List<string>? CaseLawStatuses { get; set; }

    [JsonPropertyName("caseLawDomains")]
    public List<string>? CaseLawDomains { get; set; }

    [JsonPropertyName("templateSourceTypes")]
    public List<string>? TemplateSourceTypes { get; set; }

    [JsonPropertyName("templateSourceFilters")]
    public List<string>? TemplateSourceFilters { get; set; }

    [JsonPropertyName("templateEffectivenessStatuses")]
    public List<string>? TemplateEffectivenessStatuses { get; set; }

    [JsonPropertyName("templateStatusFilters")]
    public List<string>? TemplateStatusFilters { get; set; }

    [JsonPropertyName("templateFileTypes")]
    public List<string>? TemplateFileTypes { get; set; }

    [JsonPropertyName("templateLanguages")]
    public List<string>? TemplateLanguages { get; set; }

    [JsonPropertyName("curatedContractCategories")]
    public List<string>? CuratedContractCategories { get; set; }

    [JsonPropertyName("catalogQueryMaxLength")]
    public int? CatalogQueryMaxLength { get; set; }

    [JsonPropertyName("hsTariffRegimes")]
    public List<string>? HsTariffRegimes { get; set; }

    [JsonPropertyName("hsFtaRegimes")]
    public List<string>? HsFtaRegimes { get; set; }

    [JsonPropertyName("hsCodeLevels")]
    public List<int>? HsCodeLevels { get; set; }

    [JsonPropertyName("hsTariffCurrencies")]
    public List<string>? HsTariffCurrencies { get; set; }

    [JsonPropertyName("hsMcpToolNames")]
    public List<string>? HsMcpToolNames { get; set; }

    [JsonPropertyName("dvcqgSourceUrlPrefix")]
    public string? DvcqgSourceUrlPrefix { get; set; }

    [JsonPropertyName("procedureLevels")]
    public List<string>? ProcedureLevels { get; set; }

    [JsonPropertyName("procedureDriftSeverities")]
    public List<string>? ProcedureDriftSeverities { get; set; }

    [JsonPropertyName("procedureMcpToolNames")]
    public List<string>? ProcedureMcpToolNames { get; set; }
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

    [JsonPropertyName("enableBusinessRisk")]
    public bool EnableBusinessRisk { get; set; }

    [JsonPropertyName("enableRegulatoryImpact")]
    public bool EnableRegulatoryImpact { get; set; }

    [JsonPropertyName("enableCaseLaw")]
    public bool EnableCaseLaw { get; set; }

    [JsonPropertyName("enableTemplates")]
    public bool EnableTemplates { get; set; }

    [JsonPropertyName("enableCuratedDocx")]
    public bool EnableCuratedDocx { get; set; }

    [JsonPropertyName("enableCatalogQuery")]
    public bool EnableCatalogQuery { get; set; }

    [JsonPropertyName("enableHsTariff")]
    public bool EnableHsTariff { get; set; }

    [JsonPropertyName("enableProcedures")]
    public bool EnableProcedures { get; set; }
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
