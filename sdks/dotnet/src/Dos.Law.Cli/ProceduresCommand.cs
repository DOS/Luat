using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Dos.Law.Cli;

/// <summary>
/// Implements the <c>dos-law-check procedures</c> subcommand (<c>/v1/law/procedures</c>) supporting
/// <c>--validate-code</c>, <c>search</c>, and <c>detail</c> with offline <c>--mock</c> fixtures.
/// </summary>
public static class ProceduresCommand
{
    private const string MockAsOf = "2026-12-23";
    private const string MockUpdatedAt = "2026-12-20T00:00:00.000Z";
    private const string MockSha256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
    private const string InvalidCodeReason =
        "Procedure code or slug must be 1..200 ASCII alphanumeric, '.', '_', or '-' characters (starting with an alphanumeric), rejecting '..' and slashes.";

    private static readonly JsonSerializerOptions IndentedWithNulls = new()
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        DefaultIgnoreCondition = JsonIgnoreCondition.Never,
    };

    private static readonly HashSet<string> ValidateBooleanFlags = new(StringComparer.Ordinal)
    {
        "json",
    };

    private static readonly HashSet<string> ValidateAllowedFlags = new(StringComparer.Ordinal)
    {
        "validate-code",
        "json",
    };

    private static readonly HashSet<string> SearchBooleanFlags = new(StringComparer.Ordinal)
    {
        "json",
        "mock",
        "full-process",
    };

    private static readonly HashSet<string> SearchAllowedFlags = new(StringComparer.Ordinal)
    {
        "query",
        "q",
        "level",
        "agency-code",
        "category",
        "full-process",
        "page",
        "page-size",
        "limit",
        "mock",
        "json",
        "base-url",
        "endpoint",
        "api-key",
        "api-key-env",
    };

    private static readonly HashSet<string> DetailBooleanFlags = new(StringComparer.Ordinal)
    {
        "json",
        "mock",
    };

    private static readonly HashSet<string> DetailAllowedFlags = new(StringComparer.Ordinal)
    {
        "as-of",
        "as-of-date",
        "mock",
        "json",
        "base-url",
        "endpoint",
        "api-key",
        "api-key-env",
    };

    private static readonly HashSet<string> ValidLevels = new(StringComparer.Ordinal)
    {
        "ministry",
        "province",
        "ward",
    };

    private static bool IsValidProcedureCodeOrSlugCli(string raw)
    {
        if (!CanonicalUri.IsValidProcedureCodeOrSlug(raw))
        {
            return false;
        }

        var trimmed = raw.Trim();
        return trimmed.Length > 0 && char.IsAsciiLetterOrDigit(trimmed[0]);
    }

    /// <summary>Help text for <c>dos-law-check procedures</c>.</summary>
    public static string HelpText => """
        dos-law-check procedures — Search & inspect Vietnam Administrative Procedures (TTHC) with Legal-Basis Drift Alerts (/v1/law/procedures)

        Usage:
          dos-law-check procedures --validate-code <code_or_slug> [--json]
          dos-law-check procedures search [query] [--query TEXT | --q TEXT] [--level ministry|province|ward] [--agency-code CODE] [--category TEXT] [--full-process[=true|false]] [--page N] [--page-size 1..50] [--mock] [--base-url URL | --endpoint URL] [--api-key KEY] [--api-key-env VAR] [--json]
          dos-law-check procedures detail <code_or_slug> [--as-of YYYY-MM-DD] [--mock] [--base-url URL | --endpoint URL] [--api-key KEY] [--api-key-env VAR] [--json]

        Offline Modes (zero network, no API key required):
          --validate-code <val>    Validate a procedure code (e.g. 2.002043) or slug offline (exit 0 valid, 1 invalid)
          --mock                   Return deterministic offline TTHC fixtures for search or detail

        Levels:
          ministry, province, ward

        Security:
          --base-url / --endpoint enforces https:// or loopback http://127.0.0.1 / http://localhost / http://[::1].
          API keys are never printed (prefer DOS_API_KEY / --api-key-env over --api-key).
        """;

    /// <summary>Runs <c>dos-law-check procedures</c>.</summary>
    public static async Task<int> RunAsync(string[] args, CliIo io, CancellationToken ct = default)
    {
        if (args.Length == 0 || WantsHelp(args) || args[0] == "help")
        {
            io.Out.WriteLine(HelpText);
            return 0;
        }

        if (HasValidateCodeFlag(args))
        {
            return RunValidateCode(args, io);
        }

        var subcommand = args[0];
        if (subcommand.StartsWith('-'))
        {
            var redactor = CreateRawRedactor(args, io);
            redactor.WriteLine(io.Error, "Error: procedures requires a subcommand (search, detail) or --validate-code <code_or_slug>.");
            return 2;
        }

        var rest = args.Length > 1 ? args[1..] : Array.Empty<string>();
        return subcommand switch
        {
            "search" => await RunSearchAsync(rest, io, ct).ConfigureAwait(false),
            "detail" => await RunDetailAsync(rest, io, ct).ConfigureAwait(false),
            _ => HandleUnknownSubcommand(subcommand, args, io),
        };
    }

    private static int HandleUnknownSubcommand(string subcommand, string[] rawArgs, CliIo io)
    {
        var redactor = CreateRawRedactor(rawArgs, io);
        redactor.WriteLine(
            io.Error,
            $"Error: unknown procedures subcommand \"{subcommand}\". Expected search, detail, or --validate-code <code_or_slug>.");
        return 2;
    }

    private static int RunValidateCode(string[] args, CliIo io)
    {
        var parsed = CliArgParser.Parse(args, ValidateBooleanFlags);
        var redactor = CreateRawRedactor(args, io);
        void WriteOut(string line) => redactor.WriteLine(io.Out, line);
        void WriteErr(string line) => redactor.WriteLine(io.Error, line);

        if (parsed.Positional.Count > 0)
        {
            WriteErr($"Error: --validate-code cannot be combined with subcommand \"{parsed.Positional[0]}\".");
            return 2;
        }

        if (!CliArgParser.ValidateFlags("procedures --validate-code", parsed, ValidateAllowedFlags, WriteErr))
        {
            return 2;
        }

        var rawCode = parsed.GetFlag("validate-code") ?? string.Empty;
        var isJson = parsed.HasBoolFlag("json");

        if (!IsValidProcedureCodeOrSlugCli(rawCode))
        {
            if (isJson)
            {
                WriteOut(JsonSerializer.Serialize(new
                {
                    valid = false,
                    input = rawCode,
                    normalized = (string?)null,
                    reason = InvalidCodeReason,
                }, IndentedWithNulls));
            }
            else
            {
                WriteErr($"Error: invalid procedure code or slug \"{rawCode}\". {InvalidCodeReason}");
            }

            return 1;
        }

        var normalized = rawCode.Trim();
        if (isJson)
        {
            WriteOut(JsonSerializer.Serialize(new
            {
                valid = true,
                input = rawCode,
                normalized,
            }, IndentedWithNulls));
        }
        else
        {
            WriteOut(normalized);
        }

        return 0;
    }

    private static async Task<int> RunSearchAsync(string[] args, CliIo io, CancellationToken ct)
    {
        if (WantsHelp(args))
        {
            io.Out.WriteLine(HelpText);
            return 0;
        }

        var parsed = CliArgParser.Parse(args, SearchBooleanFlags);
        var redactor = CreateRawRedactor(args, io);
        void WriteOut(string line) => redactor.WriteLine(io.Out, line);
        void WriteErr(string line) => redactor.WriteLine(io.Error, line);

        if (!CliArgParser.ValidateFlags("procedures search", parsed, SearchAllowedFlags, WriteErr))
        {
            return 2;
        }

        if (parsed.Positional.Count > 1)
        {
            WriteErr($"Error: unexpected argument \"{parsed.Positional[1]}\" for procedures search.");
            return 2;
        }

        var posQuery = parsed.Positional.Count == 1 ? parsed.Positional[0] : null;
        var flagQuery = parsed.GetFlag("query");
        var flagQ = parsed.GetFlag("q");
        if (flagQuery is not null && flagQ is not null)
        {
            WriteErr("Error: specify either --query or --q, not both.");
            return 2;
        }

        if (posQuery is not null && (flagQuery is not null || flagQ is not null))
        {
            WriteErr("Error: specify search query either positionally or via --query/--q, not both.");
            return 2;
        }

        var query = new ProcedureSearchQuery();
        var rawQuery = posQuery ?? flagQuery ?? flagQ;
        if (rawQuery is not null)
        {
            var trimmed = rawQuery.Trim();
            if (trimmed.Length < 1 || trimmed.Length > 200)
            {
                WriteErr("Error: query must be between 1 and 200 non-whitespace characters.");
                return 2;
            }

            query.Q = trimmed;
        }

        if (parsed.GetFlag("level") is { } rawLevel)
        {
            var normalized = rawLevel.Trim().ToLowerInvariant();
            if (!ValidLevels.Contains(normalized))
            {
                WriteErr("Error: --level must be one of ministry, province, ward.");
                return 2;
            }

            query.Level = normalized;
        }

        if (parsed.GetFlag("agency-code") is { } rawAgency)
        {
            var trimmed = rawAgency.Trim();
            if (trimmed.Length < 1 || trimmed.Length > 64)
            {
                WriteErr("Error: --agency-code must be between 1 and 64 non-whitespace characters.");
                return 2;
            }

            query.AgencyCode = trimmed;
        }

        if (parsed.GetFlag("category") is { } rawCategory)
        {
            var trimmed = rawCategory.Trim();
            if (trimmed.Length < 1 || trimmed.Length > 200)
            {
                WriteErr("Error: --category must be between 1 and 200 non-whitespace characters.");
                return 2;
            }

            query.Category = trimmed;
        }

        if (parsed.GetFlag("full-process") is { } rawFullProcess)
        {
            query.FullProcess = string.Equals(rawFullProcess, "true", StringComparison.Ordinal);
        }

        if (parsed.GetFlag("page") is { } rawPage)
        {
            if (!CliArgParser.TryParseIntInRange(rawPage, 1, 1000, out var page))
            {
                WriteErr("Error: --page must be an integer between 1 and 1000.");
                return 2;
            }

            query.Page = page;
        }

        var flagPs = parsed.GetFlag("page-size");
        var flagLimit = parsed.GetFlag("limit");
        if (flagPs is not null && flagLimit is not null)
        {
            WriteErr("Error: specify either --page-size or --limit, not both.");
            return 2;
        }

        var rawSize = flagPs ?? flagLimit;
        if (rawSize is not null)
        {
            var flagName = flagPs is not null ? "--page-size" : "--limit";
            if (!CliArgParser.TryParseIntInRange(rawSize, 1, 50, out var size))
            {
                WriteErr($"Error: {flagName} must be an integer between 1 and 50.");
                return 2;
            }

            query.PageSize = size;
        }

        var isJson = parsed.HasBoolFlag("json");
        if (parsed.HasBoolFlag("mock"))
        {
            var mockResp = BuildMockSearchResponse(query);
            WriteOut(isJson ? JsonSerializer.Serialize(mockResp, IndentedWithNulls) : FormatSearchSummary(mockResp));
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
            var resp = await client.SearchProceduresAsync(query, ct).ConfigureAwait(false);
            WriteOut(isJson ? JsonSerializer.Serialize(resp, IndentedWithNulls) : FormatSearchSummary(resp));
            return 0;
        }
        catch (Exception ex)
        {
            WriteErr(CliHelpers.FormatCommandError("procedures search", ex));
            return 1;
        }
    }

    private static async Task<int> RunDetailAsync(string[] args, CliIo io, CancellationToken ct)
    {
        if (WantsHelp(args))
        {
            io.Out.WriteLine(HelpText);
            return 0;
        }

        var parsed = CliArgParser.Parse(args, DetailBooleanFlags);
        var redactor = CreateRawRedactor(args, io);
        void WriteOut(string line) => redactor.WriteLine(io.Out, line);
        void WriteErr(string line) => redactor.WriteLine(io.Error, line);

        if (!CliArgParser.ValidateFlags("procedures detail", parsed, DetailAllowedFlags, WriteErr))
        {
            return 2;
        }

        if (parsed.Positional.Count < 1)
        {
            WriteErr("Error: procedures detail requires a <code_or_slug> argument.");
            return 2;
        }

        if (parsed.Positional.Count > 1)
        {
            WriteErr($"Error: unexpected argument \"{parsed.Positional[1]}\" for procedures detail.");
            return 2;
        }

        var rawCode = parsed.Positional[0];
        if (!IsValidProcedureCodeOrSlugCli(rawCode))
        {
            WriteErr($"Error: invalid procedure code or slug \"{rawCode}\". {InvalidCodeReason}");
            return 2;
        }

        var codeOrSlug = rawCode.Trim();

        var flagAsOf = parsed.GetFlag("as-of");
        var flagAsOfDate = parsed.GetFlag("as-of-date");
        if (flagAsOf is not null && flagAsOfDate is not null)
        {
            WriteErr("Error: specify either --as-of or --as-of-date, not both.");
            return 2;
        }

        string? asOfDate = null;
        var rawAsOf = flagAsOf ?? flagAsOfDate;
        if (rawAsOf is not null)
        {
            if (!CliArgParser.TryParseIsoDate(rawAsOf, out var isoDate))
            {
                WriteErr("Error: --as-of must be a valid YYYY-MM-DD date.");
                return 2;
            }

            asOfDate = isoDate;
        }

        var isJson = parsed.HasBoolFlag("json");
        if (parsed.HasBoolFlag("mock"))
        {
            var mockDetail = BuildMockDetailResponse(codeOrSlug, asOfDate);
            WriteOut(isJson ? JsonSerializer.Serialize(mockDetail, IndentedWithNulls) : FormatDetailSummary(mockDetail));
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
            var detail = await client.GetProcedureAsync(codeOrSlug, asOfDate, ct).ConfigureAwait(false);
            WriteOut(isJson ? JsonSerializer.Serialize(detail, IndentedWithNulls) : FormatDetailSummary(detail));
            return 0;
        }
        catch (Exception ex)
        {
            WriteErr(CliHelpers.FormatCommandError("procedures detail", ex));
            return 1;
        }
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

    private static bool HasValidateCodeFlag(string[] args)
    {
        foreach (var tok in args)
        {
            if (tok == "--") break;
            if (tok == "--validate-code" || tok.StartsWith("--validate-code=", StringComparison.Ordinal))
            {
                return true;
            }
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
        var baseFlag = parsed.GetFlag("base-url");
        var endpointFlag = parsed.GetFlag("endpoint");
        if (baseFlag is not null && endpointFlag is not null &&
            !string.Equals(baseFlag.Trim(), endpointFlag.Trim(), StringComparison.Ordinal))
        {
            baseUrl = string.Empty;
            error = "Error: conflicting --base-url and --endpoint values supplied; pass only one.";
            return false;
        }

        var raw = baseFlag ?? endpointFlag ?? LawConstants.DefaultBaseUrl;
        var flagName = baseFlag is not null ? "--base-url" : (endpointFlag is not null ? "--endpoint" : "--base-url");
        if (!UrlValidator.TryValidateEndpointUrl(raw, flagName, out baseUrl, out var err))
        {
            error = "Error: " + err;
            return false;
        }

        error = string.Empty;
        return true;
    }

    private static List<ProcedureDetail> CreateMockCatalog() =>
    [
        new ProcedureDetail
        {
            Id = "019d2bfc-e1a1-723a-9dd8-0513fa05b150",
            DvcqgId = "019d2bfc-e1a1-723a-9dd8-0513fa05b150",
            ProcedureCode = "2.002043",
            Slug = "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
            Name = "Đăng ký thành lập công ty cổ phần",
            FormalityType = "STANDARD",
            State = "UPDATED",
            DecisionNumber = "2370/BTC-QĐ",
            DecisionDate = "2026-08-24",
            PublicationDate = "2026-08-27",
            PromulgatingAgencyCode = "G12",
            PromulgatingAgencyName = "Bộ Tài chính",
            ExecutingAgencies = "Sở Tài chính các tỉnh, thành phố",
            IsMinistry = false,
            IsProvince = true,
            IsWard = false,
            IsOtherAgency = false,
            IsFullProcess = true,
            IsNonTerritorial = false,
            IsOfflineOnly = false,
            Categories = ["Thành lập và hoạt động của doanh nghiệp"],
            SourceUrl = "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
            SourceUpdatedAt = MockUpdatedAt,
            LegalBasisCount = 2,
            LinkedLegalBasisCount = 2,
            HasDriftAlert = true,
            ExecutingAgenciesDetails =
            [
                new ProcedureNamedRef { Code = "G12.SO", Name = "Cơ quan đăng ký kinh doanh cấp tỉnh (Sở Tài chính)" },
            ],
            CategoriesDetails =
            [
                new ProcedureNamedRef { Code = "DN-01", Name = "Thành lập và hoạt động của doanh nghiệp" },
            ],
            SubjectTypes =
            [
                new ProcedureNamedRef { Code = "DT1", Name = "Công dân Việt Nam" },
                new ProcedureNamedRef { Code = "DT2", Name = "Tổ chức, cá nhân trong nước và nước ngoài" },
            ],
            Results =
            [
                new ProcedureNamedRef { Name = "Giấy chứng nhận đăng ký doanh nghiệp" },
            ],
            ExecutionMethods =
            [
                new ProcedureExecutionMethod
                {
                    SubmissionMethod = "ONLINE",
                    ProcessingTime = 3,
                    ProcessingTimeUnit = "WORKING_DAY",
                    Description = "Nộp hồ sơ qua Cổng Dịch vụ công quốc gia.",
                    Fees =
                    [
                        new ProcedureFee
                        {
                            Type = "FEE",
                            Value = 0,
                            CurrencyName = "VNĐ",
                            Description = "Miễn lệ phí đăng ký doanh nghiệp qua mạng điện tử.",
                        },
                    ],
                },
            ],
            ExecutionSteps =
            [
                new ProcedureExecutionStep
                {
                    StepOrder = 1,
                    Name = "Chuẩn bị và nộp hồ sơ đăng ký thành lập",
                    Description = "Chuẩn bị hồ sơ và nộp trực tuyến hoặc trực tiếp.",
                },
                new ProcedureExecutionStep
                {
                    StepOrder = 2,
                    Name = "Tiếp nhận và trả kết quả",
                    Description = "Trong 03 ngày làm việc cấp Giấy chứng nhận đăng ký doanh nghiệp.",
                },
            ],
            ExecutionCases =
            [
                new ProcedureExecutionCase
                {
                    Name = "Hồ sơ đăng ký thành lập mới",
                    ProfileComponents =
                    [
                        new ProcedureProfileComponent
                        {
                            ProfileComponentId = "019fa6ef-0001-7000-8000-000000000001",
                            Code = "000.00.00.G12-001",
                            Name = "Giấy đề nghị đăng ký doanh nghiệp theo mẫu quy định.",
                            OriginalQty = 1,
                            CopyQty = 0,
                            Required = true,
                            Attachments =
                            [
                                new ProcedureProfileAttachmentRef
                                {
                                    Id = "019fa6f1-b43a-701e-8301-216a97fa1935",
                                    FileName = "Mau-giay-de-nghi-DKDN.docx",
                                },
                            ],
                        },
                    ],
                },
            ],
            RequirementsAndConditions = "Tên doanh nghiệp không trùng hoặc gây nhầm lẫn; ngành nghề không bị cấm.",
            LegalBases =
            [
                new ProcedureLegalBasis
                {
                    Id = "019fa6f0-0001-7000-8000-000000000001",
                    RawCode = "59/2020/QH14",
                    DocNumber = "59/2020/QH14",
                    Title = "Luật Doanh nghiệp",
                    Ordinal = 1,
                    DocUri = "vn/luat/2020/59-2020-qh14",
                    LinkedDocTitle = "Luật Doanh nghiệp 2020",
                    EffectivenessStatus = "amended",
                    IsPartiallyRepealed = false,
                    DriftAlert = true,
                    DriftSeverity = "amended",
                    DriftMessage = "Văn bản căn cứ pháp lý đã được sửa đổi, bổ sung.",
                },
                new ProcedureLegalBasis
                {
                    Id = "019fa6f0-0001-7000-8000-000000000002",
                    RawCode = "01/2021/NĐ-CP",
                    DocNumber = "01/2021/NĐ-CP",
                    Title = "Nghị định về đăng ký doanh nghiệp",
                    Ordinal = 2,
                    DocUri = "vn/nd/2021/01-2021-nd-cp",
                    LinkedDocTitle = "Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp",
                    EffectivenessStatus = "expired",
                    IsPartiallyRepealed = false,
                    DriftAlert = true,
                    DriftSeverity = "expired",
                    DriftMessage = "Văn bản căn cứ pháp lý đã hết hiệu lực, được thay thế bởi Nghị định 168/2025/NĐ-CP từ ngày 2025-07-01.",
                },
            ],
            Attachments =
            [
                new ProcedureAttachment
                {
                    Id = "019fa6f1-b43a-701e-8301-216a97fa1935",
                    DvcqgFileId = "file-2002043-01",
                    FileName = "Mau-giay-de-nghi-DKDN.docx",
                    ComponentName = "Giấy đề nghị đăng ký doanh nghiệp theo mẫu quy định.",
                    CaseName = "Hồ sơ đăng ký thành lập mới",
                    StorageUri = null,
                    MimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    ByteSize = 48120,
                    Ordinal = 1,
                },
            ],
            AsOfDate = MockAsOf,
            ContentSha256 = MockSha256,
        },
        new ProcedureDetail
        {
            Id = "019d2bfc-e1a1-723a-9dd8-0513fa05b151",
            DvcqgId = "019d2bfc-e1a1-723a-9dd8-0513fa05b151",
            ProcedureCode = "1.004602",
            Slug = "1-004602-cap-giay-phep-kinh-doanh-lu-hanh-quoc-te",
            Name = "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
            FormalityType = "STANDARD",
            State = "PUBLISHED",
            DecisionNumber = "1200/QĐ-BVHTTDL",
            DecisionDate = "2025-05-12",
            PublicationDate = "2025-05-15",
            PromulgatingAgencyCode = "G16",
            PromulgatingAgencyName = "Bộ Văn hóa, Thể thao và Du lịch",
            ExecutingAgencies = "Cục Du lịch Quốc gia Việt Nam",
            IsMinistry = true,
            IsProvince = false,
            IsWard = false,
            IsOtherAgency = false,
            IsFullProcess = true,
            IsNonTerritorial = false,
            IsOfflineOnly = false,
            Categories = ["Du lịch"],
            SourceUrl = "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
            SourceUpdatedAt = MockUpdatedAt,
            LegalBasisCount = 1,
            LinkedLegalBasisCount = 1,
            HasDriftAlert = false,
            ExecutingAgenciesDetails = [new ProcedureNamedRef { Code = "G16.CDL", Name = "Cục Du lịch Quốc gia Việt Nam" }],
            CategoriesDetails = [new ProcedureNamedRef { Code = "DL-01", Name = "Du lịch" }],
            SubjectTypes = [new ProcedureNamedRef { Code = "DT2", Name = "Doanh nghiệp" }],
            Results = [new ProcedureNamedRef { Name = "Giấy phép kinh doanh dịch vụ lữ hành quốc tế" }],
            ExecutionMethods =
            [
                new ProcedureExecutionMethod
                {
                    SubmissionMethod = "ONLINE",
                    ProcessingTime = 10,
                    ProcessingTimeUnit = "WORKING_DAY",
                    Description = "Nộp trực tuyến qua Cổng Dịch vụ công quốc gia.",
                    Fees =
                    [
                        new ProcedureFee
                        {
                            Type = "FEE",
                            Value = 3000000,
                            CurrencyName = "VNĐ",
                            Description = "Phí thẩm định cấp Giấy phép kinh doanh lữ hành quốc tế.",
                        },
                    ],
                },
            ],
            ExecutionSteps =
            [
                new ProcedureExecutionStep
                {
                    StepOrder = 1,
                    Name = "Nộp hồ sơ đề nghị cấp phép",
                    Description = "Doanh nghiệp nộp hồ sơ đến Cục Du lịch Quốc gia Việt Nam.",
                },
            ],
            ExecutionCases = [],
            RequirementsAndConditions = "Ký quỹ kinh doanh dịch vụ lữ hành quốc tế tại ngân hàng theo quy định.",
            LegalBases =
            [
                new ProcedureLegalBasis
                {
                    Id = "019fa6f0-0002-7000-8000-000000000001",
                    RawCode = "09/2017/QH14",
                    DocNumber = "09/2017/QH14",
                    Title = "Luật Du lịch",
                    Ordinal = 1,
                    DocUri = "vn/luat/2017/09-2017-qh14",
                    LinkedDocTitle = "Luật Du lịch 2017",
                    EffectivenessStatus = "effective",
                    IsPartiallyRepealed = false,
                    DriftAlert = false,
                },
            ],
            Attachments = [],
            AsOfDate = MockAsOf,
            ContentSha256 = MockSha256,
        },
        new ProcedureDetail
        {
            Id = "019d2bfc-e1a1-723a-9dd8-0513fa05b152",
            DvcqgId = "019d2bfc-e1a1-723a-9dd8-0513fa05b152",
            ProcedureCode = "1.001193",
            Slug = "1-001193-dang-ky-khai-sinh",
            Name = "Đăng ký khai sinh",
            FormalityType = "STANDARD",
            State = "PUBLISHED",
            DecisionNumber = "1872/QĐ-BTP",
            DecisionDate = "2024-09-04",
            PublicationDate = "2024-09-05",
            PromulgatingAgencyCode = "G18",
            PromulgatingAgencyName = "Bộ Tư pháp",
            ExecutingAgencies = "Ủy ban nhân dân cấp xã",
            IsMinistry = false,
            IsProvince = false,
            IsWard = true,
            IsOtherAgency = false,
            IsFullProcess = false,
            IsNonTerritorial = false,
            IsOfflineOnly = false,
            Categories = ["Hộ tịch"],
            SourceUrl = "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
            SourceUpdatedAt = MockUpdatedAt,
            LegalBasisCount = 1,
            LinkedLegalBasisCount = 1,
            HasDriftAlert = false,
            ExecutingAgenciesDetails = [new ProcedureNamedRef { Code = "G18.XA", Name = "Ủy ban nhân dân cấp xã" }],
            CategoriesDetails = [new ProcedureNamedRef { Code = "HT-01", Name = "Hộ tịch" }],
            SubjectTypes = [new ProcedureNamedRef { Code = "DT1", Name = "Công dân Việt Nam" }],
            Results = [new ProcedureNamedRef { Name = "Giấy khai sinh" }],
            ExecutionMethods =
            [
                new ProcedureExecutionMethod
                {
                    SubmissionMethod = "DIRECT",
                    ProcessingTime = 1,
                    ProcessingTimeUnit = "WORKING_DAY",
                    Description = "Nộp trực tiếp tại UBND cấp xã hoặc trực tuyến.",
                    Fees =
                    [
                        new ProcedureFee
                        {
                            Type = "FEE",
                            Value = 0,
                            CurrencyName = "VNĐ",
                            Description = "Miễn lệ phí đăng ký khai sinh đúng hạn.",
                        },
                    ],
                },
            ],
            ExecutionSteps =
            [
                new ProcedureExecutionStep
                {
                    StepOrder = 1,
                    Name = "Nộp tờ khai đăng ký khai sinh",
                    Description = "Người đi đăng ký nộp tờ khai và giấy chứng sinh.",
                },
            ],
            ExecutionCases = [],
            RequirementsAndConditions = null,
            LegalBases =
            [
                new ProcedureLegalBasis
                {
                    Id = "019fa6f0-0003-7000-8000-000000000001",
                    RawCode = "60/2014/QH13",
                    DocNumber = "60/2014/QH13",
                    Title = "Luật Hộ tịch",
                    Ordinal = 1,
                    DocUri = "vn/luat/2014/60-2014-qh13",
                    LinkedDocTitle = "Luật Hộ tịch 2014",
                    EffectivenessStatus = "effective",
                    IsPartiallyRepealed = false,
                    DriftAlert = false,
                },
            ],
            Attachments = [],
            AsOfDate = MockAsOf,
            ContentSha256 = MockSha256,
        },
    ];

    private static ProcedureSummary ToSummary(ProcedureDetail d) => new()
    {
        Id = d.Id,
        DvcqgId = d.DvcqgId,
        ProcedureCode = d.ProcedureCode,
        Slug = d.Slug,
        Name = d.Name,
        FormalityType = d.FormalityType,
        State = d.State,
        DecisionNumber = d.DecisionNumber,
        DecisionDate = d.DecisionDate,
        PublicationDate = d.PublicationDate,
        PromulgatingAgencyCode = d.PromulgatingAgencyCode,
        PromulgatingAgencyName = d.PromulgatingAgencyName,
        ExecutingAgencies = d.ExecutingAgencies,
        IsMinistry = d.IsMinistry,
        IsProvince = d.IsProvince,
        IsWard = d.IsWard,
        IsOtherAgency = d.IsOtherAgency,
        IsFullProcess = d.IsFullProcess,
        IsNonTerritorial = d.IsNonTerritorial,
        IsOfflineOnly = d.IsOfflineOnly,
        Categories = d.Categories,
        SourceUrl = d.SourceUrl,
        SourceUpdatedAt = d.SourceUpdatedAt,
        LegalBasisCount = d.LegalBasisCount,
        LinkedLegalBasisCount = d.LinkedLegalBasisCount,
        HasDriftAlert = d.HasDriftAlert,
    };

    private static ProcedureSearchResponse BuildMockSearchResponse(ProcedureSearchQuery query)
    {
        var qLower = query.Q?.ToLowerInvariant();
        var agencyUpper = query.AgencyCode?.ToUpperInvariant();
        var categoryLower = query.Category?.ToLowerInvariant();

        var filtered = new List<ProcedureSummary>();
        foreach (var item in CreateMockCatalog())
        {
            if (query.Level == "ministry" && !item.IsMinistry) continue;
            if (query.Level == "province" && !item.IsProvince) continue;
            if (query.Level == "ward" && !item.IsWard) continue;
            if (agencyUpper is not null && !string.Equals(item.PromulgatingAgencyCode?.ToUpperInvariant(), agencyUpper, StringComparison.Ordinal))
            {
                continue;
            }

            if (categoryLower is not null && !item.Categories.Any(c => c.ToLowerInvariant().Contains(categoryLower, StringComparison.Ordinal)))
            {
                continue;
            }

            if (query.FullProcess.HasValue && item.IsFullProcess != query.FullProcess.Value)
            {
                continue;
            }

            if (qLower is not null)
            {
                var hay = string.Join(" ", [
                    item.ProcedureCode,
                    item.Slug,
                    item.Name,
                    item.PromulgatingAgencyName ?? string.Empty,
                    ..item.Categories,
                ]).ToLowerInvariant();
                if (!hay.Contains(qLower, StringComparison.Ordinal))
                {
                    continue;
                }
            }

            filtered.Add(ToSummary(item));
        }

        var page = query.Page ?? 1;
        var pageSize = query.PageSize ?? 20;
        var totalItems = filtered.Count;
        var totalPages = totalItems == 0 ? 0 : (totalItems + pageSize - 1) / pageSize;
        var start = (page - 1) * pageSize;
        var items = start < totalItems
            ? filtered.Skip(start).Take(pageSize).ToList()
            : [];

        return new ProcedureSearchResponse
        {
            Items = items,
            Pagination = new ProcedurePagination
            {
                Page = page,
                PageSize = pageSize,
                TotalItems = totalItems,
                TotalPages = totalPages,
            },
            Filters = new ProcedureSearchFilters
            {
                Q = query.Q,
                Level = query.Level,
                AgencyCode = query.AgencyCode,
                Category = query.Category,
                FullProcess = query.FullProcess,
            },
        };
    }

    private static ProcedureDetail BuildMockDetailResponse(string codeOrSlug, string? asOfDate)
    {
        var target = codeOrSlug.ToLowerInvariant();
        var effectiveAsOf = asOfDate ?? MockAsOf;
        var catalog = CreateMockCatalog();
        foreach (var item in catalog)
        {
            if (string.Equals(item.ProcedureCode, codeOrSlug, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(item.Slug, codeOrSlug, StringComparison.OrdinalIgnoreCase))
            {
                item.AsOfDate = effectiveAsOf;
                return item;
            }
        }

        var fallback = catalog[0];
        fallback.ProcedureCode = codeOrSlug;
        fallback.Slug = Regex.Replace(target, "[^a-z0-9]+", "-").Trim('-');
        fallback.Name = $"Thủ tục hành chính {codeOrSlug} (mock fixture)";
        fallback.SourceUrl = $"https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc={Uri.EscapeDataString(codeOrSlug)}";
        fallback.AsOfDate = effectiveAsOf;
        return fallback;
    }

    private static string FormatSearchSummary(ProcedureSearchResponse output)
    {
        var sb = new StringBuilder();
        var totalPages = Math.Max(1, output.Pagination.TotalPages);
        sb.AppendLine($"Vietnam Administrative Procedures (TTHC) — {output.Pagination.TotalItems} matching item(s) (page {output.Pagination.Page}/{totalPages}, page_size {output.Pagination.PageSize})");
        if (output.Items.Count == 0)
        {
            sb.AppendLine();
            sb.Append("No matching administrative procedures found.");
            return sb.ToString();
        }

        sb.AppendLine();
        sb.AppendLine("Items:");
        for (var i = 0; i < output.Items.Count; i++)
        {
            var item = output.Items[i];
            var levels = new List<string>();
            if (item.IsMinistry) levels.Add("ministry");
            if (item.IsProvince) levels.Add("province");
            if (item.IsWard) levels.Add("ward");
            var levelLabel = levels.Count > 0 ? string.Join("/", levels) : "other";
            var drift = item.HasDriftAlert ? " [DRIFT ALERT]" : string.Empty;
            var agency = string.IsNullOrEmpty(item.PromulgatingAgencyName) ? "n/a" : item.PromulgatingAgencyName;
            sb.AppendLine($"  {i + 1}. {item.ProcedureCode} — {item.Name}{drift}");
            sb.Append($"     Agency: {agency} | Level: {levelLabel} | Full-process: {(item.IsFullProcess ? "yes" : "no")} | Legal bases: {item.LinkedLegalBasisCount}/{item.LegalBasisCount}");
            if (i < output.Items.Count - 1) sb.AppendLine();
        }

        return sb.ToString();
    }

    private static string FormatDetailSummary(ProcedureDetail detail)
    {
        var lines = new List<string>
        {
            $"Procedure: {detail.ProcedureCode} — {detail.Name}",
            $"Slug: {detail.Slug}",
            $"Agency: {detail.PromulgatingAgencyName ?? "n/a"}{(string.IsNullOrEmpty(detail.PromulgatingAgencyCode) ? string.Empty : $" ({detail.PromulgatingAgencyCode})")}",
            $"As of: {detail.AsOfDate}",
            $"Full-process online: {(detail.IsFullProcess ? "yes" : "no")} | Drift alert: {(detail.HasDriftAlert ? "YES" : "no")}",
            $"Source URL: {detail.SourceUrl}",
        };
        if (detail.LegalBases.Count > 0)
        {
            lines.Add(string.Empty);
            lines.Add("Legal Bases:");
            foreach (var basis in detail.LegalBases)
            {
                var uri = string.IsNullOrEmpty(basis.DocUri) ? string.Empty : $" ({basis.DocUri})";
                var drift = basis.DriftAlert ? $" [DRIFT: {basis.DriftSeverity ?? "alert"}]" : string.Empty;
                lines.Add($"  - {basis.DocNumber}: {basis.Title}{uri}{drift}");
            }
        }

        if (detail.ExecutionSteps.Count > 0)
        {
            lines.Add(string.Empty);
            lines.Add("Execution Steps:");
            foreach (var step in detail.ExecutionSteps)
            {
                var title = string.IsNullOrEmpty(step.Name) ? string.Empty : $"{step.Name}: ";
                lines.Add($"  {step.StepOrder}. {title}{step.Description}");
            }
        }

        return string.Join(Environment.NewLine, lines);
    }
}
