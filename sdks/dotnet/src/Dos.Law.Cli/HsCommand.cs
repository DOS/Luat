using System.Globalization;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Dos.Law.Cli;

/// <summary>
/// Implements the <c>dos-law-check hs</c> subcommand (<c>/v1/law/hs-codes</c>) supporting
/// <c>--normalize</c>, <c>search</c>, <c>detail</c>, and <c>calc</c> with offline <c>--mock</c> fixtures.
/// </summary>
public static class HsCommand
{
    private const string MockAsOf = "2026-12-21";
    private const string MockUpdatedAt = "2026-12-20T00:00:00.000Z";
    private const string InvalidCodeReason =
        "HS code must contain 2, 4, 6, or 8 ASCII digits (optional '.' or ASCII space separators; no Unicode digits, letters, or '..').";

    private static readonly JsonSerializerOptions IndentedWithNulls = new()
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        DefaultIgnoreCondition = JsonIgnoreCondition.Never,
    };

    private static readonly HashSet<string> BooleanFlags = new(StringComparer.Ordinal)
    {
        "json",
        "mock",
    };

    private static readonly HashSet<string> NormalizeBooleanFlags = new(StringComparer.Ordinal)
    {
        "json",
    };

    private static readonly HashSet<string> NormalizeAllowedFlags = new(StringComparer.Ordinal)
    {
        "normalize",
        "json",
    };

    private static readonly HashSet<string> SearchAllowedFlags = new(StringComparer.Ordinal)
    {
        "query",
        "chapter",
        "level",
        "regime",
        "as-of",
        "page",
        "limit",
        "mock",
        "json",
        "base-url",
        "endpoint",
        "api-key",
        "api-key-env",
    };

    private static readonly HashSet<string> DetailAllowedFlags = new(StringComparer.Ordinal)
    {
        "regime",
        "as-of",
        "mock",
        "json",
        "base-url",
        "endpoint",
        "api-key",
        "api-key-env",
    };

    private static readonly HashSet<string> CalcAllowedFlags = new(StringComparer.Ordinal)
    {
        "cif",
        "currency",
        "exchange-rate",
        "regime",
        "vat",
        "sct",
        "as-of",
        "mock",
        "json",
        "base-url",
        "endpoint",
        "api-key",
        "api-key-env",
    };

    private static readonly HashSet<string> ValidRegimes =
        LawConstants.HsTariffRegimes.ToHashSet(StringComparer.Ordinal);

    private static readonly HashSet<int> ValidLevels =
        LawConstants.HsCodeLevels.ToHashSet();

    private static readonly HashSet<string> ValidCurrencies =
        LawConstants.HsTariffCurrencies.ToHashSet(StringComparer.Ordinal);

    private static readonly string RegimeListText = string.Join(", ", LawConstants.HsTariffRegimes);

    /// <summary>Help text for <c>dos-law-check hs</c>.</summary>
    public static string HelpText => $"""
        dos-law-check hs — Search/inspect Vietnam HS codes & tariff rates, calculate landed tax, and normalize HS codes offline (/v1/law/hs-codes)

        Usage:
          dos-law-check hs --normalize <raw_code> [--json]
          dos-law-check hs search [query] [--query TEXT] [--chapter 00-99] [--level 2|4|6|8] [--regime MFN|EVFTA|...] [--as-of YYYY-MM-DD] [--page N] [--limit N] [--mock] [--base-url URL | --endpoint URL] [--api-key KEY] [--api-key-env VAR] [--json]
          dos-law-check hs detail <code> [--regime MFN|EVFTA|...] [--as-of YYYY-MM-DD] [--mock] [--base-url URL | --endpoint URL] [--api-key KEY] [--api-key-env VAR] [--json]
          dos-law-check hs calc <code> --cif <amount> [--currency VND|USD] [--exchange-rate VND] [--regime MFN|EVFTA|...] [--vat PCT] [--sct PCT] [--as-of YYYY-MM-DD] [--mock] [--base-url URL | --endpoint URL] [--api-key KEY] [--api-key-env VAR] [--json]

        Offline Modes (zero network, no API key required):
          --normalize <raw_code>   Validate & normalize a raw HS code to canonical 2/4/6/8 ASCII digits (exit 0 valid, 1 invalid)
          --mock                   Return deterministic offline fixtures for search, detail, or calc

        Regimes:
          {RegimeListText}

        Security:
          --base-url / --endpoint enforces https:// or loopback http://127.0.0.1 / http://localhost / http://[::1].
          API keys are never printed (prefer DOS_API_KEY / --api-key-env over --api-key).
        """;

    /// <summary>Runs <c>dos-law-check hs</c>.</summary>
    public static async Task<int> RunAsync(string[] args, CliIo io, CancellationToken ct = default)
    {
        if (args.Length == 0 || WantsHelp(args) || args[0] == "help")
        {
            io.Out.WriteLine(HelpText);
            return 0;
        }

        if (HasNormalizeFlag(args))
        {
            return RunNormalize(args, io);
        }

        var subcommand = args[0];
        if (subcommand.StartsWith('-'))
        {
            var redactor = CreateRawRedactor(args, io);
            redactor.WriteLine(io.Error, "Error: hs requires a subcommand (search, detail, calc) or --normalize <raw_code>.");
            return 2;
        }

        var rest = args.Length > 1 ? args[1..] : Array.Empty<string>();
        return subcommand switch
        {
            "search" => await RunSearchAsync(rest, io, ct).ConfigureAwait(false),
            "detail" => await RunDetailAsync(rest, io, ct).ConfigureAwait(false),
            "calc" => await RunCalcAsync(rest, io, ct).ConfigureAwait(false),
            _ => HandleUnknownSubcommand(subcommand, args, io),
        };
    }

    private static int HandleUnknownSubcommand(string subcommand, string[] rawArgs, CliIo io)
    {
        var redactor = CreateRawRedactor(rawArgs, io);
        redactor.WriteLine(
            io.Error,
            $"Error: unknown hs subcommand \"{subcommand}\". Expected search, detail, calc, or --normalize <raw_code>.");
        return 2;
    }

    private static int RunNormalize(string[] args, CliIo io)
    {
        var parsed = CliArgParser.Parse(args, NormalizeBooleanFlags);
        var redactor = CreateRawRedactor(args, io);
        void WriteOut(string line) => redactor.WriteLine(io.Out, line);
        void WriteErr(string line) => redactor.WriteLine(io.Error, line);

        if (parsed.Positional.Count > 0)
        {
            WriteErr($"Error: --normalize cannot be combined with subcommand \"{parsed.Positional[0]}\".");
            return 2;
        }

        if (!CliArgParser.ValidateFlags("hs --normalize", parsed, NormalizeAllowedFlags, WriteErr))
        {
            return 2;
        }

        var rawCode = parsed.GetFlag("normalize") ?? string.Empty;
        var isJson = parsed.HasBoolFlag("json");
        var normalized = NormalizeHsCodeCli(rawCode);

        if (normalized is null)
        {
            if (isJson)
            {
                WriteOut(JsonSerializer.Serialize(
                    new HsNormalizeInvalidOutput
                    {
                        Valid = false,
                        Input = rawCode,
                        Code = null,
                        Reason = InvalidCodeReason,
                    },
                    IndentedWithNulls));
            }
            else
            {
                WriteErr($"Error: invalid HS code \"{rawCode}\". {InvalidCodeReason}");
            }

            return 1;
        }

        if (isJson)
        {
            WriteOut(JsonSerializer.Serialize(
                new HsNormalizeValidOutput
                {
                    Valid = true,
                    Input = rawCode,
                    Code = normalized,
                    CodeFormatted = FormatHsCodeDigits(normalized),
                    Level = normalized.Length,
                    Chapter = normalized[..2],
                },
                IndentedWithNulls));
        }
        else
        {
            WriteOut(normalized);
        }

        return 0;
    }

    private static async Task<int> RunSearchAsync(string[] args, CliIo io, CancellationToken ct)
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

        if (!CliArgParser.ValidateFlags("hs search", parsed, SearchAllowedFlags, WriteErr))
        {
            return 2;
        }

        if (parsed.Positional.Count > 1)
        {
            WriteErr($"Error: unexpected argument \"{parsed.Positional[1]}\" for hs search.");
            return 2;
        }

        var posQuery = parsed.Positional.Count == 1 ? parsed.Positional[0] : null;
        var flagQuery = parsed.GetFlag("query");
        if (posQuery is not null && flagQuery is not null)
        {
            WriteErr("Error: specify search query either positionally or with --query, not both.");
            return 2;
        }

        var query = new HsCodeSearchQuery();
        var rawQuery = posQuery ?? flagQuery;
        if (rawQuery is not null)
        {
            var trimmed = rawQuery.Trim();
            if (trimmed.Length is < 1 or > 200)
            {
                WriteErr("Error: search query must be between 1 and 200 non-whitespace characters.");
                return 2;
            }

            query.Q = trimmed;
        }

        if (parsed.GetFlag("chapter") is { } rawChapter)
        {
            var trimmed = rawChapter.Trim();
            if (!CanonicalUri.IsValidHsChapter(trimmed))
            {
                WriteErr("Error: --chapter must be a 2-digit ASCII HS chapter (00..99).");
                return 2;
            }

            query.Chapter = trimmed;
        }

        if (parsed.GetFlag("level") is { } rawLevel)
        {
            if (!CliArgParser.TryParseIntInRange(rawLevel, 2, 8, out var level) || !ValidLevels.Contains(level))
            {
                WriteErr("Error: --level must be one of 2, 4, 6, 8.");
                return 2;
            }

            query.Level = level;
        }

        if (parsed.GetFlag("regime") is { } rawRegime)
        {
            if (!ValidRegimes.Contains(rawRegime))
            {
                WriteErr($"Error: invalid --regime \"{rawRegime}\". Expected one of: {RegimeListText}.");
                return 2;
            }

            query.Regime = rawRegime;
        }

        if (parsed.GetFlag("as-of") is { } rawAsOf)
        {
            if (!CliArgParser.TryParseIsoDate(rawAsOf, out var isoDate))
            {
                WriteErr("Error: --as-of must be a valid ISO date (YYYY-MM-DD).");
                return 2;
            }

            query.AsOf = isoDate;
        }

        if (parsed.GetFlag("page") is { } rawPage)
        {
            if (!CliArgParser.TryParseIntInRange(rawPage, 1, 200, out var page))
            {
                WriteErr("Error: --page must be an integer between 1 and 200.");
                return 2;
            }

            query.Page = page;
        }

        if (parsed.GetFlag("limit") is { } rawLimit)
        {
            if (!CliArgParser.TryParseIntInRange(rawLimit, 1, 50, out var limit))
            {
                WriteErr("Error: --limit must be an integer between 1 and 50.");
                return 2;
            }

            query.Limit = limit;
        }

        var isJson = parsed.HasBoolFlag("json");
        if (parsed.HasBoolFlag("mock"))
        {
            var mockResp = BuildMockSearchResponse(query);
            WriteOut(isJson ? JsonSerializer.Serialize(mockResp, CliJson.Indented) : FormatSearchSummary(mockResp));
            return 0;
        }

        if (!TryResolveBaseUrl(parsed, out var baseUrl, out var urlErr))
        {
            WriteErr(urlErr);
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
            var resp = await client.SearchHsCodesAsync(query, ct).ConfigureAwait(false);
            WriteOut(isJson ? JsonSerializer.Serialize(resp, CliJson.Indented) : FormatSearchSummary(resp));
            return 0;
        }
        catch (Exception ex)
        {
            WriteErr(CliHelpers.FormatCommandError("hs search", ex));
            return 1;
        }
    }

    private static async Task<int> RunDetailAsync(string[] args, CliIo io, CancellationToken ct)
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

        if (!CliArgParser.ValidateFlags("hs detail", parsed, DetailAllowedFlags, WriteErr))
        {
            return 2;
        }

        if (parsed.Positional.Count == 0)
        {
            WriteErr("Error: hs detail requires a <code> argument (e.g., 8471.30.20).");
            return 2;
        }

        if (parsed.Positional.Count > 1)
        {
            WriteErr($"Error: unexpected argument \"{parsed.Positional[1]}\" for hs detail.");
            return 2;
        }

        var rawCode = parsed.Positional[0];
        var normalizedCode = NormalizeHsCodeCli(rawCode);
        if (normalizedCode is null)
        {
            WriteErr($"Error: invalid HS code \"{rawCode}\". Expected 2, 4, 6, or 8 ASCII digits (optional '.' or ASCII space separators).");
            return 2;
        }

        string? regime = null;
        if (parsed.GetFlag("regime") is { } rawRegime)
        {
            if (!ValidRegimes.Contains(rawRegime))
            {
                WriteErr($"Error: invalid --regime \"{rawRegime}\". Expected one of: {RegimeListText}.");
                return 2;
            }

            regime = rawRegime;
        }

        string? asOf = null;
        if (parsed.GetFlag("as-of") is { } rawAsOf)
        {
            if (!CliArgParser.TryParseIsoDate(rawAsOf, out var isoDate))
            {
                WriteErr("Error: --as-of must be a valid ISO date (YYYY-MM-DD).");
                return 2;
            }

            asOf = isoDate;
        }

        var isJson = parsed.HasBoolFlag("json");
        if (parsed.HasBoolFlag("mock"))
        {
            var mockDetail = BuildMockDetailResponse(normalizedCode, regime, asOf);
            WriteOut(isJson ? JsonSerializer.Serialize(mockDetail, CliJson.Indented) : FormatDetailSummary(mockDetail));
            return 0;
        }

        if (!TryResolveBaseUrl(parsed, out var baseUrl, out var urlErr))
        {
            WriteErr(urlErr);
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
            var detail = await client.GetHsCodeDetailAsync(normalizedCode, regime, asOf, ct).ConfigureAwait(false);
            WriteOut(isJson ? JsonSerializer.Serialize(detail, CliJson.Indented) : FormatDetailSummary(detail));
            return 0;
        }
        catch (Exception ex)
        {
            WriteErr(CliHelpers.FormatCommandError("hs detail", ex));
            return 1;
        }
    }

    private static async Task<int> RunCalcAsync(string[] args, CliIo io, CancellationToken ct)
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

        if (!CliArgParser.ValidateFlags("hs calc", parsed, CalcAllowedFlags, WriteErr))
        {
            return 2;
        }

        if (parsed.Positional.Count == 0)
        {
            WriteErr("Error: hs calc requires a <code> argument (e.g., 8471.30.20).");
            return 2;
        }

        if (parsed.Positional.Count > 1)
        {
            WriteErr($"Error: unexpected argument \"{parsed.Positional[1]}\" for hs calc.");
            return 2;
        }

        var rawCode = parsed.Positional[0];
        var normalizedCode = NormalizeHsCodeCli(rawCode);
        if (normalizedCode is null)
        {
            WriteErr($"Error: invalid HS code \"{rawCode}\". Expected 2, 4, 6, or 8 ASCII digits (optional '.' or ASCII space separators).");
            return 2;
        }

        var rawCif = parsed.GetFlag("cif");
        if (rawCif is null)
        {
            WriteErr("Error: hs calc requires --cif <amount>.");
            return 2;
        }

        if (!TryParseFiniteDouble(rawCif, out var cifValue) || cifValue <= 0 || cifValue > 1e15)
        {
            WriteErr("Error: --cif must be a finite positive number less than or equal to 1e15.");
            return 2;
        }

        var currency = HsTariffCurrency.Vnd;
        if (parsed.GetFlag("currency") is { } rawCurrency)
        {
            if (!ValidCurrencies.Contains(rawCurrency))
            {
                WriteErr($"Error: invalid --currency \"{rawCurrency}\". Expected one of: {string.Join(", ", LawConstants.HsTariffCurrencies)}.");
                return 2;
            }

            currency = rawCurrency;
        }

        double? exchangeRateVnd = null;
        if (parsed.GetFlag("exchange-rate") is { } rawRate)
        {
            if (!TryParseFiniteDouble(rawRate, out var rate) || rate <= 0 || rate > 1e9)
            {
                WriteErr("Error: --exchange-rate must be a finite positive number less than or equal to 1e9.");
                return 2;
            }

            exchangeRateVnd = rate;
        }

        if (string.Equals(currency, HsTariffCurrency.Usd, StringComparison.Ordinal) && exchangeRateVnd is null)
        {
            WriteErr("Error: --exchange-rate is required when --currency is 'USD'.");
            return 2;
        }

        var regime = HsTariffRegime.Mfn;
        if (parsed.GetFlag("regime") is { } rawRegime)
        {
            if (!ValidRegimes.Contains(rawRegime))
            {
                WriteErr($"Error: invalid --regime \"{rawRegime}\". Expected one of: {RegimeListText}.");
                return 2;
            }

            regime = rawRegime;
        }

        double? vatRatePct = null;
        if (parsed.GetFlag("vat") is { } rawVat)
        {
            if (!TryParseFiniteDouble(rawVat, out var vat) || vat < 0 || vat > 100)
            {
                WriteErr("Error: --vat must be a finite number between 0 and 100.");
                return 2;
            }

            vatRatePct = vat;
        }

        double? sctRatePct = null;
        if (parsed.GetFlag("sct") is { } rawSct)
        {
            if (!TryParseFiniteDouble(rawSct, out var sct) || sct < 0 || sct > 500)
            {
                WriteErr("Error: --sct must be a finite number between 0 and 500.");
                return 2;
            }

            sctRatePct = sct;
        }

        string? asOf = null;
        if (parsed.GetFlag("as-of") is { } rawAsOf)
        {
            if (!CliArgParser.TryParseIsoDate(rawAsOf, out var isoDate))
            {
                WriteErr("Error: --as-of must be a valid ISO date (YYYY-MM-DD).");
                return 2;
            }

            asOf = isoDate;
        }

        var req = new HsTariffCalculateRequest
        {
            HsCode = normalizedCode,
            CifValue = cifValue,
            Currency = currency,
            ExchangeRateVnd = exchangeRateVnd,
            Regime = regime,
            VatRatePct = vatRatePct,
            SctRatePct = sctRatePct,
            AsOf = asOf,
        };

        var isJson = parsed.HasBoolFlag("json");
        if (parsed.HasBoolFlag("mock"))
        {
            var mockResp = BuildMockCalculateResponse(req);
            WriteOut(isJson ? JsonSerializer.Serialize(mockResp, CliJson.Indented) : FormatCalcSummary(mockResp));
            return 0;
        }

        if (!TryResolveBaseUrl(parsed, out var baseUrl, out var urlErr))
        {
            WriteErr(urlErr);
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
            var resp = await client.CalculateHsTariffAsync(req, ct).ConfigureAwait(false);
            WriteOut(isJson ? JsonSerializer.Serialize(resp, CliJson.Indented) : FormatCalcSummary(resp));
            return 0;
        }
        catch (Exception ex)
        {
            WriteErr(CliHelpers.FormatCommandError("hs calc", ex));
            return 1;
        }
    }

    private static string? NormalizeHsCodeCli(string raw)
    {
        if (string.IsNullOrEmpty(raw) || raw.Contains("..", StringComparison.Ordinal))
        {
            return null;
        }

        return CanonicalUri.NormalizeHsCodeInput(raw);
    }

    private static string FormatHsCodeDigits(string code) => code.Length switch
    {
        2 => code,
        4 => $"{code[..2]}.{code[2..4]}",
        6 => $"{code[..4]}.{code[4..6]}",
        8 => $"{code[..4]}.{code[4..6]}.{code[6..8]}",
        _ => code,
    };

    private static string FormatNum(double v) =>
        Math.Truncate(v) == v && Math.Abs(v) < 1e15
            ? ((long)v).ToString(CultureInfo.InvariantCulture)
            : v.ToString("0.####################", CultureInfo.InvariantCulture);

    private static bool TryParseFiniteDouble(string raw, out double value)
    {
        var trimmed = raw.Trim();
        if (trimmed.Length == 0)
        {
            value = 0;
            return false;
        }

        return double.TryParse(trimmed, NumberStyles.Float, CultureInfo.InvariantCulture, out value)
            && double.IsFinite(value);
    }

    private static bool WantsHelp(string[] args)
    {
        foreach (var tok in args)
        {
            if (tok == "--") break;
            if (tok is "-h" or "--help") return true;
        }

        return false;
    }

    private static bool HasNormalizeFlag(string[] args)
    {
        foreach (var tok in args)
        {
            if (tok == "--") break;
            if (tok == "--normalize" || tok.StartsWith("--normalize=", StringComparison.Ordinal)) return true;
        }

        return false;
    }

    private static SecretRedactor CreateRawRedactor(string[] args, CliIo io)
    {
        var secrets = new List<string?> { io.GetEnv(CliHelpers.DefaultApiKeyEnv) };
        for (var i = 0; i < args.Length; i++)
        {
            var tok = args[i];
            if (tok == "--api-key" && i + 1 < args.Length)
            {
                secrets.Add(args[i + 1]);
            }
            else if (tok.StartsWith("--api-key=", StringComparison.Ordinal))
            {
                secrets.Add(tok["--api-key=".Length..]);
            }
            else if (tok == "--api-key-env" && i + 1 < args.Length)
            {
                var name = args[i + 1].Trim();
                if (name.Length > 0) secrets.Add(io.GetEnv(name));
            }
            else if (tok.StartsWith("--api-key-env=", StringComparison.Ordinal))
            {
                var name = tok["--api-key-env=".Length..].Trim();
                if (name.Length > 0) secrets.Add(io.GetEnv(name));
            }
        }

        return new SecretRedactor(secrets);
    }

    private static bool TryResolveBaseUrl(ParsedArgs parsed, out string baseUrl, out string error)
    {
        baseUrl = string.Empty;
        error = string.Empty;

        var baseFlag = parsed.GetFlag("base-url");
        var endpointFlag = parsed.GetFlag("endpoint");
        if (baseFlag is not null && endpointFlag is not null &&
            !string.Equals(baseFlag.Trim(), endpointFlag.Trim(), StringComparison.Ordinal))
        {
            error = "Error: conflicting --base-url and --endpoint values supplied; pass only one.";
            return false;
        }

        var raw = baseFlag ?? endpointFlag ?? LawConstants.DefaultBaseUrl;
        var flagName = baseFlag is not null ? "--base-url" : (endpointFlag is not null ? "--endpoint" : "--base-url");
        if (!UrlValidator.TryValidateEndpointUrl(raw, flagName, out baseUrl, out var urlErr))
        {
            error = $"Error: {urlErr}";
            return false;
        }

        return true;
    }

    private static HsCodeSummary[] CreateMockCatalog() =>
    [
        new HsCodeSummary
        {
            Code = "84713020",
            CodeFormatted = "8471.30.20",
            ParentCode = "847130",
            Level = 8,
            Chapter = "84",
            DescriptionVi = "Máy tính xách tay kể cả notebook và subnotebook",
            DescriptionEn = "Laptops including notebooks and subnotebooks",
            UnitVi = "Cái/chiếc",
            UnitEn = "Unit",
            SourceDocUri = "vn/nd/2023/26-2023-nd-cp",
            SourceUrl = "https://customs.gov.vn/index.jsp?pageId=5281",
            ValidRange = ["2023-07-15", null],
            MfnRatePct = 0,
            MfnRateText = "0%",
            BestFtaRegime = HsTariffRegime.Atiga,
            BestFtaRatePct = 0,
            BestFtaRateText = "0%",
            BestFtaCoForm = "Form D",
            UpdatedAt = MockUpdatedAt,
        },
        new HsCodeSummary
        {
            Code = "09012110",
            CodeFormatted = "0901.21.10",
            ParentCode = "090121",
            Level = 8,
            Chapter = "09",
            DescriptionVi = "Cà phê đã rang, chưa khử chất caffein, chưa xay",
            DescriptionEn = "Coffee, roasted, not decaffeinated, unground",
            UnitVi = "Kg",
            UnitEn = "Kg",
            SourceDocUri = "vn/nd/2023/26-2023-nd-cp",
            SourceUrl = "https://customs.gov.vn/index.jsp?pageId=5281",
            ValidRange = ["2023-07-15", null],
            MfnRatePct = 30,
            MfnRateText = "30%",
            BestFtaRegime = HsTariffRegime.Evfta,
            BestFtaRatePct = 0,
            BestFtaRateText = "0%",
            BestFtaCoForm = "EUR.1 / REX",
            UpdatedAt = MockUpdatedAt,
        },
        new HsCodeSummary
        {
            Code = "87032351",
            CodeFormatted = "8703.23.51",
            ParentCode = "870323",
            Level = 8,
            Chapter = "87",
            DescriptionVi = "Xe ô tô chở người loại sedan, dung tích xi lanh trên 1.500 cc đến 2.000 cc",
            DescriptionEn = "Motor cars (sedan), cylinder capacity > 1,500 cc to 2,000 cc",
            UnitVi = "Chiếc",
            UnitEn = "Unit",
            SourceDocUri = "vn/nd/2023/26-2023-nd-cp",
            SourceUrl = "https://customs.gov.vn/index.jsp?pageId=5281",
            ValidRange = ["2023-07-15", null],
            MfnRatePct = 45,
            MfnRateText = "45%",
            BestFtaRegime = HsTariffRegime.Atiga,
            BestFtaRatePct = 0,
            BestFtaRateText = "0%",
            BestFtaCoForm = "Form D",
            UpdatedAt = MockUpdatedAt,
        },
    ];

    private static HsCodeSearchResponse BuildMockSearchResponse(HsCodeSearchQuery query)
    {
        var qLower = query.Q?.ToLowerInvariant();
        var qDigits = query.Q?.Replace(".", string.Empty, StringComparison.Ordinal)
            .Replace(" ", string.Empty, StringComparison.Ordinal);

        var filtered = CreateMockCatalog().Where(item =>
        {
            if (query.Chapter is not null && !string.Equals(item.Chapter, query.Chapter, StringComparison.Ordinal))
            {
                return false;
            }

            if (query.Level.HasValue && item.Level != query.Level.Value)
            {
                return false;
            }

            if (qLower is not null)
            {
                var hay = $"{item.Code} {item.CodeFormatted} {item.DescriptionVi} {item.DescriptionEn ?? string.Empty}".ToLowerInvariant();
                var digitsMatch = !string.IsNullOrEmpty(qDigits) && item.Code.Contains(qDigits, StringComparison.Ordinal);
                if (!hay.Contains(qLower, StringComparison.Ordinal) && !digitsMatch)
                {
                    return false;
                }
            }

            return true;
        }).ToList();

        var page = query.Page ?? 1;
        var limit = query.Limit ?? 20;
        var start = (page - 1) * limit;
        var items = start >= filtered.Count
            ? Array.Empty<HsCodeSummary>()
            : filtered.Skip(start).Take(limit).ToArray();

        return new HsCodeSearchResponse
        {
            Items = items,
            Total = filtered.Count,
            Page = page,
            Limit = limit,
            AsOf = query.AsOf ?? MockAsOf,
        };
    }

    private static List<HsTariffRate> BuildMockRates(string code, double mfnRatePct, string? regimeFilter)
    {
        var all = new List<HsTariffRate>
        {
            new()
            {
                Id = $"rate-{code}-mfn",
                HsCode = code,
                Regime = HsTariffRegime.Mfn,
                RatePct = mfnRatePct,
                RateText = $"{FormatNum(mfnRatePct)}%",
                SourceDocUri = "vn/nd/2023/26-2023-nd-cp",
                SourceUrl = "https://customs.gov.vn/index.jsp?pageId=5281",
                Notes = "Preferential import tariff (MFN).",
                EffectiveYear = 2026,
                IsOverlay = false,
                ValidRange = ["2023-07-15", null],
                UpdatedAt = MockUpdatedAt,
            },
            new()
            {
                Id = $"rate-{code}-evfta",
                HsCode = code,
                Regime = HsTariffRegime.Evfta,
                RatePct = 0,
                RateText = "0%",
                CoForm = "EUR.1 / REX",
                SourceDocUri = "vn/nd/2022/116-2022-nd-cp",
                SourceUrl = "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158612",
                Notes = "Requires valid EUR.1 or REX self-certification.",
                EffectiveYear = 2026,
                IsOverlay = false,
                ValidRange = ["2026-01-01", "2026-12-31"],
                UpdatedAt = MockUpdatedAt,
            },
            new()
            {
                Id = $"rate-{code}-atiga",
                HsCode = code,
                Regime = HsTariffRegime.Atiga,
                RatePct = 0,
                RateText = "0%",
                CoForm = "Form D",
                SourceDocUri = "vn/nd/2022/126-2022-nd-cp",
                SourceUrl = "https://customs.gov.vn/index.jsp?pageId=5281",
                Notes = "Requires valid ASEAN C/O Form D.",
                EffectiveYear = 2026,
                IsOverlay = false,
                ValidRange = ["2026-01-01", "2026-12-31"],
                UpdatedAt = MockUpdatedAt,
            },
        };

        if (regimeFilter is null)
        {
            return all;
        }

        var matched = all.Where(r => string.Equals(r.Regime, regimeFilter, StringComparison.Ordinal)).ToList();
        if (matched.Count > 0)
        {
            return matched;
        }

        var ratePct = regimeFilter switch
        {
            HsTariffRegime.Vat => 10.0,
            HsTariffRegime.Normal => Math.Round(mfnRatePct * 1.5, MidpointRounding.AwayFromZero),
            _ => 0.0,
        };
        return
        [
            new HsTariffRate
            {
                Id = $"rate-{code}-{regimeFilter.ToLowerInvariant()}",
                HsCode = code,
                Regime = regimeFilter,
                RatePct = ratePct,
                RateText = $"{FormatNum(ratePct)}%",
                CoForm = CanonicalUri.IsHsFtaRegime(regimeFilter) ? $"C/O {regimeFilter}" : null,
                SourceDocUri = "vn/nd/2023/26-2023-nd-cp",
                SourceUrl = "https://customs.gov.vn/index.jsp?pageId=5281",
                EffectiveYear = 2026,
                IsOverlay = false,
                ValidRange = ["2026-01-01", "2026-12-31"],
                UpdatedAt = MockUpdatedAt,
            },
        ];
    }

    private static HsCodeDetail BuildMockDetailResponse(string normalizedCode, string? regime, string? asOf)
    {
        var existing = CreateMockCatalog().FirstOrDefault(i => string.Equals(i.Code, normalizedCode, StringComparison.Ordinal));
        var level = normalizedCode.Length;
        var chapter = normalizedCode[..2];
        var formatted = FormatHsCodeDigits(normalizedCode);

        var mfnRatePct = existing?.MfnRatePct ?? 10.0;
        var rates = BuildMockRates(normalizedCode, mfnRatePct, regime);
        var bestPref = rates.FirstOrDefault(r => string.Equals(r.Regime, HsTariffRegime.Evfta, StringComparison.Ordinal))
            ?? rates.FirstOrDefault(r => CanonicalUri.IsHsFtaRegime(r.Regime));

        var breadcrumb = new List<HsCodeBreadcrumbItem>
        {
            new()
            {
                Code = chapter,
                CodeFormatted = chapter,
                Level = 2,
                DescriptionVi = $"Chương {chapter}",
                DescriptionEn = $"Chapter {chapter}",
            },
        };
        if (level >= 4)
        {
            var code4 = normalizedCode[..4];
            var fmt4 = FormatHsCodeDigits(code4);
            breadcrumb.Add(new HsCodeBreadcrumbItem
            {
                Code = code4,
                CodeFormatted = fmt4,
                Level = 4,
                DescriptionVi = $"Nhóm {fmt4}",
                DescriptionEn = $"Heading {fmt4}",
            });
        }

        return new HsCodeDetail
        {
            Code = normalizedCode,
            CodeFormatted = existing?.CodeFormatted ?? formatted,
            ParentCode = existing?.ParentCode ?? (level > 2 ? normalizedCode[..(level - 2)] : null),
            Level = existing?.Level ?? level,
            Chapter = existing?.Chapter ?? chapter,
            DescriptionVi = existing?.DescriptionVi ?? $"Hàng hóa thuộc mã HS {formatted} (mock fixture)",
            DescriptionEn = existing?.DescriptionEn ?? $"Goods classified under HS {formatted} (mock fixture)",
            UnitVi = existing?.UnitVi ?? "Cái/chiếc",
            UnitEn = existing?.UnitEn ?? "Unit",
            SourceDocUri = existing?.SourceDocUri ?? "vn/nd/2023/26-2023-nd-cp",
            SourceUrl = existing?.SourceUrl ?? "https://customs.gov.vn/index.jsp?pageId=5281",
            ValidRange = existing?.ValidRange ?? ["2023-07-15", null],
            MfnRatePct = mfnRatePct,
            MfnRateText = existing?.MfnRateText ?? $"{FormatNum(mfnRatePct)}%",
            BestFtaRegime = existing?.BestFtaRegime ?? HsTariffRegime.Evfta,
            BestFtaRatePct = existing?.BestFtaRatePct ?? 0,
            BestFtaRateText = existing?.BestFtaRateText ?? "0%",
            BestFtaCoForm = existing?.BestFtaCoForm ?? "EUR.1 / REX",
            UpdatedAt = existing?.UpdatedAt ?? MockUpdatedAt,
            AsOf = asOf ?? MockAsOf,
            Breadcrumb = breadcrumb,
            Children = Array.Empty<HsCodeSummary>(),
            Rates = rates,
            BestPreferentialRate = bestPref,
        };
    }

    private static HsTariffCalculateResponse BuildMockCalculateResponse(HsTariffCalculateRequest req)
    {
        var existing = CreateMockCatalog().FirstOrDefault(i => string.Equals(i.Code, req.HsCode, StringComparison.Ordinal));
        var currency = req.Currency ?? HsTariffCurrency.Vnd;
        var regime = req.Regime ?? HsTariffRegime.Mfn;
        var cifValueVnd = string.Equals(currency, HsTariffCurrency.Usd, StringComparison.Ordinal) && req.ExchangeRateVnd.HasValue
            ? Math.Round(req.CifValue * req.ExchangeRateVnd.Value, MidpointRounding.AwayFromZero)
            : Math.Round(req.CifValue, MidpointRounding.AwayFromZero);

        var baseMfn = existing?.MfnRatePct ?? 10.0;
        var importDutyRatePct = regime switch
        {
            HsTariffRegime.Mfn => baseMfn,
            HsTariffRegime.Normal => Math.Round(baseMfn * 1.5, MidpointRounding.AwayFromZero),
            _ => 0.0,
        };
        var importDutyVnd = Math.Round((cifValueVnd * importDutyRatePct) / 100.0, MidpointRounding.AwayFromZero);
        var sctRatePct = req.SctRatePct ?? 0.0;
        var sctVnd = Math.Round(((cifValueVnd + importDutyVnd) * sctRatePct) / 100.0, MidpointRounding.AwayFromZero);
        var vatRatePct = req.VatRatePct ?? 10.0;
        var vatVnd = Math.Round(((cifValueVnd + importDutyVnd + sctVnd) * vatRatePct) / 100.0, MidpointRounding.AwayFromZero);
        var totalTaxVnd = importDutyVnd + sctVnd + vatVnd;
        var landedCostVnd = cifValueVnd + totalTaxVnd;

        var coForm = regime switch
        {
            HsTariffRegime.Evfta => "EUR.1 / REX",
            HsTariffRegime.Atiga => "Form D",
            HsTariffRegime.Mfn or HsTariffRegime.Normal or HsTariffRegime.Export or HsTariffRegime.Vat or HsTariffRegime.Sct => null,
            _ => $"C/O {regime}",
        };

        var formatted = FormatHsCodeDigits(req.HsCode);
        return new HsTariffCalculateResponse
        {
            HsCode = req.HsCode,
            CodeFormatted = formatted,
            DescriptionVi = existing?.DescriptionVi ?? $"Hàng hóa thuộc mã HS {formatted} (mock fixture)",
            Regime = regime,
            CoForm = coForm,
            AsOf = req.AsOf ?? MockAsOf,
            CifValue = req.CifValue,
            Currency = currency,
            ExchangeRateVnd = req.ExchangeRateVnd,
            CifValueVnd = cifValueVnd,
            ImportDutyRatePct = importDutyRatePct,
            ImportDutyRateText = $"{FormatNum(importDutyRatePct)}%",
            ImportDutyVnd = importDutyVnd,
            SctRatePct = sctRatePct,
            SctVnd = sctVnd,
            VatRatePct = vatRatePct,
            VatRateText = $"{FormatNum(vatRatePct)}%",
            VatVnd = vatVnd,
            TotalTaxVnd = totalTaxVnd,
            LandedCostVnd = landedCostVnd,
            SourceDocUri = string.Equals(regime, HsTariffRegime.Evfta, StringComparison.Ordinal)
                ? "vn/nd/2022/116-2022-nd-cp"
                : "vn/nd/2023/26-2023-nd-cp",
            Notes = coForm is not null
                ? $"Offline mock calculation. Preferential rate requires valid {coForm}."
                : "Offline mock calculation.",
        };
    }

    private static string FormatSearchSummary(HsCodeSearchResponse output)
    {
        var sb = new StringBuilder();
        var asOfLabel = string.IsNullOrWhiteSpace(output.AsOf) ? "latest" : output.AsOf;
        sb.AppendLine($"Vietnam HS Codes (as of {asOfLabel}) — {output.Total} matching item(s) (page {output.Page}, limit {output.Limit})");
        if (output.Items.Count == 0)
        {
            sb.AppendLine();
            sb.Append("No matching HS codes found.");
            return sb.ToString();
        }

        sb.AppendLine();
        sb.AppendLine("Items:");
        for (var i = 0; i < output.Items.Count; i++)
        {
            var item = output.Items[i];
            var mfn = !string.IsNullOrWhiteSpace(item.MfnRateText)
                ? item.MfnRateText
                : (item.MfnRatePct.HasValue ? $"{FormatNum(item.MfnRatePct.Value)}%" : "n/a");
            var fta = "none";
            if (!string.IsNullOrWhiteSpace(item.BestFtaRegime))
            {
                var rate = !string.IsNullOrWhiteSpace(item.BestFtaRateText)
                    ? item.BestFtaRateText
                    : (item.BestFtaRatePct.HasValue ? $"{FormatNum(item.BestFtaRatePct.Value)}%" : "n/a");
                var co = !string.IsNullOrWhiteSpace(item.BestFtaCoForm) ? $" ({item.BestFtaCoForm})" : string.Empty;
                fta = $"{item.BestFtaRegime} {rate}{co}";
            }

            sb.AppendLine($"  {i + 1}. {item.CodeFormatted} ({item.Code}, level {item.Level}, ch.{item.Chapter}) — {item.DescriptionVi}");
            sb.AppendLine($"     MFN: {mfn} | Best FTA: {fta}");
        }

        return sb.ToString().TrimEnd();
    }

    private static string FormatDetailSummary(HsCodeDetail detail)
    {
        var sb = new StringBuilder();
        sb.AppendLine($"HS Code: {detail.CodeFormatted} ({detail.Code}) — Level {detail.Level}, Chapter {detail.Chapter}");
        sb.AppendLine($"Description (VI): {detail.DescriptionVi}");
        if (!string.IsNullOrWhiteSpace(detail.DescriptionEn))
        {
            sb.AppendLine($"Description (EN): {detail.DescriptionEn}");
        }

        if (!string.IsNullOrWhiteSpace(detail.AsOf))
        {
            sb.AppendLine($"As of: {detail.AsOf}");
        }

        if (!string.IsNullOrWhiteSpace(detail.SourceDocUri))
        {
            sb.AppendLine($"Source URI: {detail.SourceDocUri}");
        }

        if (detail.Rates.Count > 0)
        {
            sb.AppendLine();
            sb.AppendLine("Tariff Rates:");
            foreach (var rate in detail.Rates)
            {
                var label = !string.IsNullOrWhiteSpace(rate.RateText)
                    ? rate.RateText
                    : (rate.RatePct.HasValue ? $"{FormatNum(rate.RatePct.Value)}%" : "n/a");
                var co = !string.IsNullOrWhiteSpace(rate.CoForm) ? $" | C/O: {rate.CoForm}" : string.Empty;
                sb.AppendLine($"  - {rate.Regime}: {label}{co}");
            }
        }

        return sb.ToString().TrimEnd();
    }

    private static string FormatCalcSummary(HsTariffCalculateResponse res)
    {
        var dutyLabel = !string.IsNullOrWhiteSpace(res.ImportDutyRateText)
            ? res.ImportDutyRateText
            : $"{FormatNum(res.ImportDutyRatePct ?? 0)}%";
        var sctLabel = res.SctRatePct.HasValue ? $"{FormatNum(res.SctRatePct.Value)}%" : "n/a";
        var vatLabel = !string.IsNullOrWhiteSpace(res.VatRateText)
            ? res.VatRateText
            : (res.VatRatePct.HasValue ? $"{FormatNum(res.VatRatePct.Value)}%" : "n/a");

        var sb = new StringBuilder();
        sb.AppendLine($"HS Tariff Calculation: {res.CodeFormatted} ({res.HsCode}) — Regime: {res.Regime}");
        sb.AppendLine($"Description: {res.DescriptionVi}");
        sb.AppendLine($"CIF: {FormatNum(res.CifValue)} {res.Currency} ({FormatNum(res.CifValueVnd)} VND)");
        sb.AppendLine($"Import Duty ({dutyLabel}): {FormatNum(res.ImportDutyVnd)} VND");
        sb.AppendLine($"SCT ({sctLabel}): {FormatNum(res.SctVnd)} VND");
        sb.AppendLine($"VAT ({vatLabel}): {FormatNum(res.VatVnd)} VND");
        sb.AppendLine($"Total Tax: {FormatNum(res.TotalTaxVnd)} VND");
        sb.AppendLine($"Landed Cost: {FormatNum(res.LandedCostVnd)} VND");
        if (!string.IsNullOrWhiteSpace(res.CoForm))
        {
            sb.AppendLine($"C/O Form: {res.CoForm}");
        }

        if (!string.IsNullOrWhiteSpace(res.SourceDocUri))
        {
            sb.AppendLine($"Legal Basis: {res.SourceDocUri}");
        }

        if (!string.IsNullOrWhiteSpace(res.Notes))
        {
            sb.AppendLine($"Notes: {res.Notes}");
        }

        return sb.ToString().TrimEnd();
    }

    private sealed class HsNormalizeValidOutput
    {
        [JsonPropertyName("valid")]
        public bool Valid { get; init; }

        [JsonPropertyName("input")]
        public string Input { get; init; } = string.Empty;

        [JsonPropertyName("code")]
        public string Code { get; init; } = string.Empty;

        [JsonPropertyName("code_formatted")]
        public string CodeFormatted { get; init; } = string.Empty;

        [JsonPropertyName("level")]
        public int Level { get; init; }

        [JsonPropertyName("chapter")]
        public string Chapter { get; init; } = string.Empty;
    }

    private sealed class HsNormalizeInvalidOutput
    {
        [JsonPropertyName("valid")]
        public bool Valid { get; init; }

        [JsonPropertyName("input")]
        public string Input { get; init; } = string.Empty;

        [JsonPropertyName("code")]
        public string? Code { get; init; }

        [JsonPropertyName("reason")]
        public string Reason { get; init; } = string.Empty;
    }
}
