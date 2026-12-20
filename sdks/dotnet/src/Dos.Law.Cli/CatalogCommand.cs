using System.Text;
using System.Text.Json;

namespace Dos.Law.Cli;

/// <summary>
/// Implements the <c>dos-law-check catalog</c> subcommand (<c>GET /v1/law/catalog</c>) with pre-HTTP <c>q</c> validation and degraded-mode warnings.
/// </summary>
public static class CatalogCommand
{
    /// <summary>Exact degraded warning line printed in human output when <see cref="CatalogResponse.Degraded"/> is <see langword="true"/>.</summary>
    public const string DegradedWarningLine =
        "Warning: catalog response is degraded (partial/fallback results; Cache-Control: no-store).";

    private static readonly HashSet<string> AllowedFlags = new(StringComparer.Ordinal)
    {
        "q",
        "query",
        "domain",
        "doc-type",
        "scope",
        "province",
        "as-of",
        "status",
        "issuer",
        "year",
        "sort",
        "page",
        "limit",
        "base-url",
        "api-key",
        "api-key-env",
        "json",
    };

    private static readonly HashSet<string> BooleanFlags = new(StringComparer.Ordinal)
    {
        "json",
    };

    private static readonly HashSet<string> ValidDocTypes =
        LawConstants.CatalogDocTypeInputs.ToHashSet(StringComparer.Ordinal);

    private static readonly HashSet<string> ValidStatuses =
        LawConstants.EffectivenessStatuses.ToHashSet(StringComparer.Ordinal);

    private static readonly HashSet<string> ValidScopes =
        LawConstants.JurisdictionScopes.ToHashSet(StringComparer.Ordinal);

    private static readonly HashSet<string> ValidSorts =
        LawConstants.BrowseCatalogSorts.ToHashSet(StringComparer.Ordinal);

    /// <summary>Help text for <c>dos-law-check catalog</c>.</summary>
    public static string HelpText => $"""
        dos-law-check catalog — Browse and search the Vietnamese Legal Catalog (/v1/law/catalog)

        Usage:
          dos-law-check catalog [query] [--q TEXT] [--query TEXT] [--domain SLUG] [--doc-type TYPE] [--scope central|provincial|all] [--province CODE_OR_NAME] [--as-of YYYY-MM-DD] [--status effective|amended|expired|not_yet_effective] [--issuer TEXT] [--year YYYY] [--sort issued_desc|effective_desc|doc_number_asc] [--page N] [--limit N] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]

        Notes:
          [query], --q, and --query are trimmed and capped at {LawConstants.CatalogQueryMaxLength} characters.
          Conflicting query values or queries > {LawConstants.CatalogQueryMaxLength} characters fail before any HTTP call with exit code 2.
          When the response has degraded=true, human output prints a warning line while --json remains pure JSON.
        """;

    /// <summary>Runs <c>dos-law-check catalog</c>.</summary>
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

        if (!CliArgParser.ValidateFlags("catalog", parsed, AllowedFlags, WriteErr))
        {
            return 2;
        }

        var isJson = parsed.HasBoolFlag("json");

        if (parsed.Positional.Count > 1)
        {
            WriteErr($"Error: unexpected argument \"{parsed.Positional[1]}\" for catalog (quote multi-word queries, e.g. dos-law-check catalog \"hóa đơn điện tử\").");
            return 2;
        }

        // Pre-HTTP q validation (exit code 2 on conflicting values or length > 160)
        var suppliedQueries = new List<string>();
        if (parsed.Positional.Count == 1)
        {
            suppliedQueries.Add(parsed.Positional[0]);
        }

        if (parsed.FlagValues.TryGetValue("q", out var qVals))
        {
            suppliedQueries.AddRange(qVals);
        }

        if (parsed.FlagValues.TryGetValue("query", out var queryVals))
        {
            suppliedQueries.AddRange(queryVals);
        }

        var req = new BrowseCatalogRequest();
        if (suppliedQueries.Count > 0)
        {
            var trimmedDistinct = suppliedQueries
                .Select(static v => v.Trim())
                .Distinct(StringComparer.Ordinal)
                .ToArray();

            if (trimmedDistinct.Length > 1)
            {
                WriteErr("Error: conflicting catalog query values supplied; pass only one of [query], --q, or --query.");
                return 2;
            }

            var queryText = trimmedDistinct[0];
            if (queryText.Length > LawConstants.CatalogQueryMaxLength)
            {
                WriteErr($"Error: catalog query must be at most {LawConstants.CatalogQueryMaxLength} characters (got {queryText.Length}).");
                return 2;
            }

            if (queryText.Length > 0)
            {
                req.Q = queryText;
            }
        }

        if (parsed.GetFlag("domain") is { } rawDomain)
        {
            var trimmed = rawDomain.Trim();
            if (trimmed.Length == 0)
            {
                WriteErr("Error: --domain requires a non-empty value.");
                return 2;
            }

            req.Domain = trimmed;
        }

        if (parsed.GetFlag("doc-type") is { } rawDocType)
        {
            if (!ValidDocTypes.Contains(rawDocType))
            {
                WriteErr($"Error: invalid --doc-type \"{rawDocType}\".");
                return 2;
            }

            req.DocType = rawDocType;
        }

        if (parsed.GetFlag("scope") is { } rawScope)
        {
            if (!ValidScopes.Contains(rawScope))
            {
                WriteErr("Error: --scope must be one of: central, provincial, all.");
                return 2;
            }

            req.Scope = rawScope;
        }

        if (parsed.GetFlag("province") is { } rawProvince)
        {
            var trimmed = rawProvince.Trim();
            if (trimmed.Length is 0 or > 120)
            {
                WriteErr("Error: --province must be between 1 and 120 characters.");
                return 2;
            }

            req.Province = trimmed;
        }

        if (string.Equals(req.Scope, JurisdictionScope.Central, StringComparison.Ordinal) && req.Province is not null)
        {
            WriteErr("Error: --scope central cannot be combined with --province.");
            return 2;
        }

        if (parsed.GetFlag("as-of") is { } rawAsOf)
        {
            if (!CliArgParser.TryParseIsoDate(rawAsOf, out var validDate))
            {
                WriteErr($"Error: --as-of must be a valid YYYY-MM-DD date (got \"{rawAsOf}\").");
                return 2;
            }

            req.AsOfDate = validDate;
        }

        if (parsed.GetFlag("status") is { } rawStatus)
        {
            if (!ValidStatuses.Contains(rawStatus))
            {
                WriteErr("Error: --status must be one of: effective, amended, expired, not_yet_effective.");
                return 2;
            }

            req.Status = rawStatus;
        }

        if (parsed.GetFlag("issuer") is { } rawIssuer)
        {
            var trimmed = rawIssuer.Trim();
            if (trimmed.Length is 0 or > 120)
            {
                WriteErr("Error: --issuer must be between 1 and 120 characters.");
                return 2;
            }

            req.Issuer = trimmed;
        }

        if (parsed.GetFlag("year") is { } rawYear)
        {
            if (!CliArgParser.TryParseIntInRange(rawYear, 1945, 2100, out var year))
            {
                WriteErr("Error: --year must be an integer between 1945 and 2100.");
                return 2;
            }

            req.Year = year;
        }

        if (parsed.GetFlag("sort") is { } rawSort)
        {
            if (!ValidSorts.Contains(rawSort))
            {
                WriteErr("Error: --sort must be one of: issued_desc, effective_desc, doc_number_asc.");
                return 2;
            }

            req.Sort = rawSort;
        }

        if (parsed.GetFlag("page") is { } rawPage)
        {
            if (!CliArgParser.TryParseIntInRange(rawPage, 1, 500, out var page))
            {
                WriteErr("Error: --page must be an integer between 1 and 500.");
                return 2;
            }

            req.Page = page;
        }

        if (parsed.GetFlag("limit") is { } rawLimit)
        {
            if (!CliArgParser.TryParseIntInRange(rawLimit, 1, 50, out var limit))
            {
                WriteErr("Error: --limit must be an integer between 1 and 50.");
                return 2;
            }

            req.Limit = limit;
        }

        var rawBaseUrl = parsed.GetFlag("base-url") ?? LawConstants.DefaultBaseUrl;
        if (!UrlValidator.TryValidateEndpointUrl(rawBaseUrl, "--base-url", out var baseUrl, out var urlErr))
        {
            WriteErr($"Error: {urlErr}");
            return 2;
        }

        if (!CliHelpers.TryResolveApiKey(parsed, io, out var apiKey, out _, out var keyErr))
        {
            WriteErr(keyErr);
            return 1;
        }

        using var client = new DosLawClient(new DosLawClientOptions
        {
            ApiKey = apiKey,
            BaseUrl = baseUrl,
            MaxRetries = 0,
            HttpMessageHandler = io.CreateHttpMessageHandler?.Invoke(),
        });

        try
        {
            var result = await client.BrowseCatalogAsync(req, ct).ConfigureAwait(false);
            if (isJson)
            {
                WriteOut(JsonSerializer.Serialize(result, CliJson.Indented));
            }
            else
            {
                WriteOut(FormatCatalogSummary(result));
            }

            return 0;
        }
        catch (Exception ex)
        {
            WriteErr(CliHelpers.FormatCommandError("catalog", ex));
            return 1;
        }
    }

    /// <summary>Formats a <see cref="CatalogResponse"/> into a human-readable terminal summary.</summary>
    public static string FormatCatalogSummary(CatalogResponse output)
    {
        var totalDocs = output.Facets.TotalDocuments > 0 ? output.Facets.TotalDocuments : output.Pagination.TotalItems;
        var sb = new StringBuilder();
        sb.AppendLine($"Legal Catalog (as of {output.AsOfDate}) — {totalDocs} total document(s) (page {output.Pagination.Page}/{output.Pagination.TotalPages}, limit {output.Pagination.Limit}, matching {output.Pagination.TotalItems})");

        if (output.Degraded == true)
        {
            sb.AppendLine(DegradedWarningLine);
        }

        if (output.Items.Count == 0)
        {
            sb.AppendLine();
            sb.Append("No matching documents found.");
            return sb.ToString();
        }

        sb.AppendLine();
        sb.AppendLine("Items:");
        for (var i = 0; i < output.Items.Count; i++)
        {
            var item = output.Items[i];
            var typeLabel = string.IsNullOrWhiteSpace(item.DocTypeLabel) ? item.DocType : item.DocTypeLabel;
            sb.AppendLine($"  {i + 1}. [{typeLabel}] {item.DocNumber} | {item.EffectivenessStatus} | {item.Title}");
            sb.AppendLine($"     URI: {item.DocUri} | Issuer: {item.Issuer} | Tier: {item.QualityTier}");
            var meta = new List<string>();
            if (!string.IsNullOrWhiteSpace(item.JurisdictionScope)) meta.Add($"Scope: {item.JurisdictionScope}");
            if (!string.IsNullOrWhiteSpace(item.ProvinceName)) meta.Add($"Province: {item.ProvinceName}");
            else if (!string.IsNullOrWhiteSpace(item.ProvinceCode)) meta.Add($"Province: {item.ProvinceCode}");
            if (!string.IsNullOrWhiteSpace(item.IssuedDate)) meta.Add($"Issued: {item.IssuedDate}");
            if (!string.IsNullOrWhiteSpace(item.EffectiveDate)) meta.Add($"Effective: {item.EffectiveDate}");
            if (item.Domains.Count > 0) meta.Add($"Domains: {string.Join(", ", item.Domains)}");
            if (meta.Count > 0)
            {
                sb.AppendLine($"     {string.Join(" | ", meta)}");
            }
        }

        return sb.ToString().TrimEnd();
    }
}
