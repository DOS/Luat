using System.Collections.Frozen;
using System.Globalization;
using System.Text;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Dos.Law;

/// <summary>
/// Structural hierarchy segment prefixes allowed in Canonical Vietnamese Legal URIs.
/// </summary>
public static class StructuralSegmentPrefix
{
    /// <summary>Part (<c>part</c>).</summary>
    public const string Part = "part";

    /// <summary>Chapter (<c>ch</c>).</summary>
    public const string Chapter = "ch";

    /// <summary>Section (<c>sec</c>).</summary>
    public const string Section = "sec";

    /// <summary>Article (<c>art</c>).</summary>
    public const string Article = "art";

    /// <summary>Clause (<c>cl</c>).</summary>
    public const string Clause = "cl";

    /// <summary>Point (<c>pt</c>).</summary>
    public const string Point = "pt";

    /// <summary>Appendix (<c>app</c>).</summary>
    public const string Appendix = "app";
}

/// <summary>
/// Single structural node component in a Canonical Legal URI.
/// </summary>
/// <param name="Prefix">Structural prefix (<c>part</c>, <c>ch</c>, <c>sec</c>, <c>art</c>, <c>cl</c>, <c>pt</c>, or <c>app</c>).</param>
/// <param name="Id">Normalized segment identifier (e.g., <c>10</c>, <c>10a</c>, <c>2</c>, <c>a</c>).</param>
public sealed record StructuralSegment(
    [property: JsonPropertyName("prefix")] string Prefix,
    [property: JsonPropertyName("id")] string Id);

/// <summary>
/// Parsed representation of a Canonical Vietnamese Legal URI (<c>vn/{doc_type}/{year}/{normalized_number}[/segments...]</c>).
/// </summary>
/// <param name="Raw">Original canonical URI string.</param>
/// <param name="Country">Jurisdiction code (<c>vn</c>).</param>
/// <param name="DocType">Canonical document type code.</param>
/// <param name="Year">Promulgation year (1900–2199).</param>
/// <param name="NormalizedNumber">Normalized lowercase ASCII hyphenated document number slug.</param>
/// <param name="DocUri">Parent document URI without structural segments.</param>
/// <param name="Segments">Parsed structural hierarchy segments.</param>
/// <param name="NodeType">Resolved node type (<c>document</c>, <c>chapter</c>, <c>section</c>, <c>article</c>, <c>clause</c>, <c>point</c>, or <c>appendix</c>).</param>
/// <param name="IsDocumentUri">True when the URI refers to a document root (zero structural segments).</param>
public sealed record ParsedCanonicalUri(
    string Raw,
    string Country,
    string DocType,
    int Year,
    string NormalizedNumber,
    string DocUri,
    IReadOnlyList<StructuralSegment> Segments,
    string NodeType,
    bool IsDocumentUri);

/// <summary>
/// Canonical ELI/AKN-inspired Vietnamese Legal URI parser, validator, normalizer, and builder.
/// </summary>
public static partial class CanonicalUri
{
    private static readonly FrozenSet<string> DocTypeSet =
        LawConstants.DocTypes.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> HsFtaRegimeSet =
        LawConstants.HsFtaRegimes.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenDictionary<string, string> SegmentToNodeType =
        new Dictionary<string, string>(StringComparer.Ordinal)
        {
            [StructuralSegmentPrefix.Part] = NodeType.Chapter,
            [StructuralSegmentPrefix.Chapter] = NodeType.Chapter,
            [StructuralSegmentPrefix.Section] = NodeType.Section,
            [StructuralSegmentPrefix.Article] = NodeType.Article,
            [StructuralSegmentPrefix.Clause] = NodeType.Clause,
            [StructuralSegmentPrefix.Point] = NodeType.Point,
            [StructuralSegmentPrefix.Appendix] = NodeType.Appendix,
        }.ToFrozenDictionary(StringComparer.Ordinal);

    private static readonly FrozenDictionary<string, int> SegmentDepth =
        new Dictionary<string, int>(StringComparer.Ordinal)
        {
            [StructuralSegmentPrefix.Part] = 1,
            [StructuralSegmentPrefix.Chapter] = 2,
            [StructuralSegmentPrefix.Section] = 3,
            [StructuralSegmentPrefix.Article] = 4,
            [StructuralSegmentPrefix.Clause] = 5,
            [StructuralSegmentPrefix.Point] = 6,
            [StructuralSegmentPrefix.Appendix] = 1,
        }.ToFrozenDictionary(StringComparer.Ordinal);

    [GeneratedRegex(@"\A(?:19|20|21)[0-9]{2}\z", RegexOptions.CultureInvariant)]
    private static partial Regex YearPattern();

    [GeneratedRegex(@"\A[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?\z", RegexOptions.CultureInvariant)]
    private static partial Regex DocNumberSlugPattern();

    [GeneratedRegex(@"\A(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)\z", RegexOptions.CultureInvariant)]
    private static partial Regex NodeSegmentPattern();

    [GeneratedRegex(@"(?:\A|[/\s-])vbhn(?:[/\s-]|\z)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex VbhnDocNumberPattern();

    [GeneratedRegex(@"\A[a-z0-9]+(?:-[a-z0-9]+)*\z", RegexOptions.CultureInvariant)]
    private static partial Regex CaseLawSlugPattern();

    [GeneratedRegex(@"\A(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}\z", RegexOptions.CultureInvariant)]
    private static partial Regex TemplateIdPattern();

    [GeneratedRegex(@"\Acurated:[a-z0-9]+(?:-[a-z0-9]+)*\z", RegexOptions.CultureInvariant)]
    private static partial Regex CuratedTemplateIdPattern();

    [GeneratedRegex(@"\A/v1/law/templates/curated:[a-z0-9]+(?:-[a-z0-9]+)*/docx\z", RegexOptions.CultureInvariant)]
    private static partial Regex DocxDownloadPathPattern();

    [GeneratedRegex(@"\A(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+gov\.vn\z", RegexOptions.CultureInvariant)]
    private static partial Regex OfficialGovVnHostPattern();

    /// <summary>
    /// Normalizes a raw Vietnamese legal document number (e.g., <c>"123/2020/NĐ-CP"</c>)
    /// into a canonical lowercase ASCII hyphenated slug (<c>"123-2020-nd-cp"</c>).
    /// </summary>
    public static string NormalizeDocNumber(string rawNumber)
    {
        ArgumentNullException.ThrowIfNull(rawNumber);

        var decomposed = rawNumber.Normalize(NormalizationForm.FormD);
        var builder = new StringBuilder(decomposed.Length);
        var lastHyphen = true;

        foreach (var ch in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) == UnicodeCategory.NonSpacingMark)
            {
                continue;
            }

            var mapped = ch switch
            {
                'đ' or 'Đ' => 'd',
                >= 'A' and <= 'Z' => (char)(ch + ('a' - 'A')),
                _ => ch,
            };

            if ((mapped >= 'a' && mapped <= 'z') || (mapped >= '0' && mapped <= '9'))
            {
                builder.Append(mapped);
                lastHyphen = false;
            }
            else if (!lastHyphen)
            {
                builder.Append('-');
                lastHyphen = true;
            }
        }

        return builder.ToString().Trim('-');
    }

    /// <summary>
    /// Parses and validates a Canonical Vietnamese Legal URI matching <c>specs/canonical-uri.md</c>.
    /// Returns <see langword="null"/> if the URI is invalid.
    /// </summary>
    public static ParsedCanonicalUri? ParseCanonicalUri(string? uri) =>
        TryParseInternal(uri, out var parsed, out _) ? parsed : null;

    /// <summary>
    /// Attempts to parse and validate a Canonical Vietnamese Legal URI.
    /// </summary>
    public static bool TryParseCanonicalUri(string? uri, out ParsedCanonicalUri? parsed) =>
        TryParseInternal(uri, out parsed, out _);

    /// <summary>
    /// Validates a Canonical Vietnamese Legal URI and throws <see cref="ArgumentException"/> if invalid.
    /// </summary>
    public static void ValidateCanonicalUri(string? uri)
    {
        if (!TryParseInternal(uri, out _, out var error))
        {
            throw new ArgumentException(error, nameof(uri));
        }
    }

    /// <summary>
    /// Reports whether <paramref name="uri"/> is a valid Canonical document or structural node URI.
    /// </summary>
    public static bool IsValidCanonicalUri(string? uri) =>
        TryParseInternal(uri, out _, out _);

    /// <summary>
    /// Reports whether <paramref name="uri"/> is a valid Canonical document URI (without structural segments).
    /// </summary>
    public static bool IsValidDocumentUri(string? uri) =>
        TryParseInternal(uri, out var parsed, out _) && parsed is { IsDocumentUri: true };

    /// <summary>
    /// Reports whether <paramref name="uri"/> is a valid Canonical node URI.
    /// </summary>
    public static bool IsValidNodeUri(string? uri) => IsValidCanonicalUri(uri);

    /// <summary>
    /// Extracts the parent document URI (<c>vn/{doc_type}/{year}/{normalized_number}</c>)
    /// from any valid document or structural node URI.
    /// </summary>
    public static string ExtractDocumentUri(string uri)
    {
        if (!TryParseInternal(uri, out var parsed, out var error) || parsed is null)
        {
            throw new ArgumentException(error, nameof(uri));
        }

        return parsed.DocUri;
    }

    /// <summary>
    /// Returns <see langword="true"/> when a legal document URI or document number identifies an official
    /// consolidated text (Văn bản hợp nhất — VBHN) rather than an operative amending act.
    /// </summary>
    /// <param name="docUri">Optional Canonical document or node URI.</param>
    /// <param name="docNumber">Optional official Vietnamese legal document number.</param>
    /// <returns><see langword="true"/> if either reference identifies a VBHN consolidated text; otherwise <see langword="false"/>.</returns>
    public static bool IsConsolidatedLegalDocRef(string? docUri = null, string? docNumber = null)
    {
        if (!string.IsNullOrWhiteSpace(docUri))
        {
            var trimmedUri = docUri.Trim();
            if (trimmedUri.StartsWith("vn/vbhn/", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            if (TryParseInternal(trimmedUri, out var parsed, out _) &&
                string.Equals(parsed?.DocType, DocType.Vbhn, StringComparison.Ordinal))
            {
                return true;
            }
        }

        if (!string.IsNullOrWhiteSpace(docNumber))
        {
            if (VbhnDocNumberPattern().IsMatch(docNumber.Trim()))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>
    /// Reports whether <paramref name="slug"/> is a valid Supreme People's Court precedent (Án lệ) slug
    /// (trimmed lowercase ASCII kebab-case, 1..160 characters).
    /// </summary>
    /// <param name="slug">Candidate precedent slug (may be <see langword="null"/>).</param>
    /// <returns><see langword="true"/> if valid; otherwise <see langword="false"/>.</returns>
    public static bool IsValidCaseLawSlug(string? slug)
    {
        if (slug is null)
        {
            return false;
        }

        var trimmed = slug.Trim();
        return trimmed.Length is >= 1 and <= 160 && CaseLawSlugPattern().IsMatch(trimmed);
    }

    /// <summary>
    /// Reports whether <paramref name="id"/> is a valid Curated Contract Template identifier
    /// (trimmed, 9..128 chars, matching <c>^curated:[a-z0-9]+(?:-[a-z0-9]+)*$</c>).
    /// </summary>
    /// <param name="id">Candidate curated template identifier (may be <see langword="null"/>).</param>
    /// <returns><see langword="true"/> if valid; otherwise <see langword="false"/>.</returns>
    public static bool IsValidCuratedTemplateId(string? id)
    {
        if (id is null || id.IndexOfAny(['\r', '\n']) >= 0)
        {
            return false;
        }

        var trimmed = id.Trim();
        return trimmed.Length is >= 9 and <= 128 && CuratedTemplateIdPattern().IsMatch(trimmed);
    }

    /// <summary>
    /// Reports whether <paramref name="id"/> is a valid Official or Curated Legal Template identifier
    /// (<c>proc:...</c> or <c>app:...</c> of length 5..200, or <c>curated:&lt;slug&gt;</c> of length 9..128).
    /// </summary>
    /// <param name="id">Candidate template identifier (may be <see langword="null"/>).</param>
    /// <returns><see langword="true"/> if valid; otherwise <see langword="false"/>.</returns>
    public static bool IsValidTemplateId(string? id)
    {
        if (id is null || id.IndexOfAny(['\r', '\n']) >= 0)
        {
            return false;
        }

        var trimmed = id.Trim();
        if (trimmed.Length is >= 5 and <= 200 && TemplateIdPattern().IsMatch(trimmed))
        {
            return true;
        }

        return trimmed.Length is >= 9 and <= 128 && CuratedTemplateIdPattern().IsMatch(trimmed);
    }

    /// <summary>
    /// Reports whether <paramref name="path"/> is a valid Curated Contract Template <c>.docx</c> download path
    /// (trimmed, max 160 chars, matching <c>^/v1/law/templates/curated:[a-z0-9]+(?:-[a-z0-9]+)*/docx$</c>).
    /// </summary>
    /// <param name="path">Candidate download path (may be <see langword="null"/>).</param>
    /// <returns><see langword="true"/> if valid; otherwise <see langword="false"/>.</returns>
    public static bool IsValidDocxDownloadPath(string? path)
    {
        if (path is null || path.IndexOfAny(['\r', '\n']) >= 0)
        {
            return false;
        }

        var trimmed = path.Trim();
        return trimmed.Length <= 160 && DocxDownloadPathPattern().IsMatch(trimmed);
    }

    /// <summary>
    /// Sanitizes an official Vietnamese government template download URL.
    /// Enforces HTTPS-only, max 2048 characters, no ASCII control characters or whitespace,
    /// no embedded credentials, default HTTPS port (no explicit port or explicit <c>443</c>), and an official
    /// hostname matching <c>*.gov.vn</c>, <c>vbpl.vn</c>, or <c>quochoi.vn</c>.
    /// </summary>
    /// <param name="rawUrl">Candidate download URL (may be <see langword="null"/>).</param>
    /// <returns>The sanitized URL string, or <see langword="null"/> if invalid or disallowed.</returns>
    public static string? SanitizeOfficialGovDownloadUrl(string? rawUrl)
    {
        if (rawUrl is null)
        {
            return null;
        }

        var trimmed = rawUrl.Trim();
        if (trimmed.Length is < 1 or > 2048)
        {
            return null;
        }

        foreach (var ch in trimmed)
        {
            if (ch <= 0x20 || ch == 0x7F || ch == '\\' || char.IsWhiteSpace(ch))
            {
                return null;
            }
        }

        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out var parsed))
        {
            return null;
        }

        if (!string.Equals(parsed.Scheme, "https", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        if (!string.IsNullOrEmpty(parsed.UserInfo))
        {
            return null;
        }

        if (!parsed.IsDefaultPort || parsed.Port != 443)
        {
            return null;
        }

        // Guard against raw authority quirks such as empty port ("https://vbpl.vn:/file.pdf") or "@".
        var afterScheme = trimmed.IndexOf("://", StringComparison.Ordinal);
        if (afterScheme < 0)
        {
            return null;
        }

        var authorityStart = afterScheme + 3;
        var authorityEnd = trimmed.IndexOfAny(['/', '?', '#'], authorityStart);
        var rawAuthority = authorityEnd >= 0
            ? trimmed[authorityStart..authorityEnd]
            : trimmed[authorityStart..];
        if (rawAuthority.Length == 0 || rawAuthority.Contains('@'))
        {
            return null;
        }

        var colonIdx = rawAuthority.IndexOf(':');
        if (colonIdx >= 0)
        {
            var rawPort = rawAuthority[(colonIdx + 1)..];
            if (!string.Equals(rawPort, "443", StringComparison.Ordinal))
            {
                return null;
            }
        }

        var host = parsed.DnsSafeHost.ToLowerInvariant();
        if (host.Length == 0)
        {
            return null;
        }

        if (!OfficialGovVnHostPattern().IsMatch(host) && host is not ("vbpl.vn" or "quochoi.vn"))
        {
            return null;
        }

        return trimmed;
    }

    /// <summary>
    /// Normalizes a raw Vietnam HS code input (e.g., <c>"8517.13.00"</c> or <c>"8517 13 00"</c>)
    /// into a canonical 2-, 4-, 6-, or 8-digit ASCII string (<c>"85171300"</c>).
    /// Rejects empty strings, control characters, Unicode digits, letters, slashes, or invalid lengths.
    /// </summary>
    /// <param name="raw">Raw HS code input (may be <see langword="null"/>).</param>
    /// <returns>Normalized ASCII digit string of length 2, 4, 6, or 8, or <see langword="null"/> if invalid.</returns>
    public static string? NormalizeHsCodeInput(string? raw)
    {
        if (raw is null)
        {
            return null;
        }

        foreach (var ch in raw)
        {
            if (ch < 0x20 || ch >= 0x7F)
            {
                return null;
            }
        }

        var trimmed = raw.Trim(' ');
        if (trimmed.Length == 0)
        {
            return null;
        }

        var sb = new StringBuilder(trimmed.Length);
        foreach (var ch in trimmed)
        {
            if (ch is >= '0' and <= '9')
            {
                sb.Append(ch);
            }
            else if (ch is '.' or ' ')
            {
                continue;
            }
            else
            {
                return null;
            }
        }

        return sb.Length is 2 or 4 or 6 or 8 ? sb.ToString() : null;
    }

    /// <summary>
    /// Reports whether <paramref name="regime"/> is one of the 16 preferential FTA tariff regime codes
    /// (excludes <c>MFN</c>, <c>NORMAL</c>, <c>EXPORT</c>, <c>VAT</c>, and <c>SCT</c>).
    /// </summary>
    public static bool IsHsFtaRegime(string? regime)
    {
        if (regime is null)
        {
            return false;
        }

        foreach (var ch in regime)
        {
            if (ch < 0x20 || ch >= 0x7F)
            {
                return false;
            }
        }

        return HsFtaRegimeSet.Contains(regime.Trim(' '));
    }

    /// <summary>
    /// Reports whether <paramref name="raw"/> normalizes to a valid 2-, 4-, 6-, or 8-digit Vietnam HS code.
    /// </summary>
    public static bool IsValidHsCode(string? raw) =>
        NormalizeHsCodeInput(raw) is not null;

    /// <summary>
    /// Reports whether <paramref name="chapter"/> is a valid 2-digit ASCII HS chapter code (<c>^[0-9]{2}$</c>).
    /// </summary>
    public static bool IsValidHsChapter(string? chapter)
    {
        if (chapter is null)
        {
            return false;
        }

        foreach (var ch in chapter)
        {
            if (ch < 0x20 || ch >= 0x7F)
            {
                return false;
            }
        }

        var trimmed = chapter.Trim(' ');
        return trimmed.Length == 2 &&
            trimmed[0] is >= '0' and <= '9' &&
            trimmed[1] is >= '0' and <= '9';
    }

    /// <summary>
    /// Reports whether <paramref name="rawUrl"/> is a safe strict <c>https://</c> HS tariff source URL
    /// (rejects <c>http://</c>, <c>javascript:</c>, embedded credentials/userinfo, control chars, and whitespace).
    /// </summary>
    public static bool IsSafeHsSourceUrl(string? rawUrl)
    {
        if (rawUrl is null || rawUrl.Length is < 1 or > 2048)
        {
            return false;
        }

        foreach (var ch in rawUrl)
        {
            if (ch <= 0x20 || ch == 0x7F || ch == '\\' || char.IsWhiteSpace(ch))
            {
                return false;
            }
        }

        if (!Uri.TryCreate(rawUrl, UriKind.Absolute, out var parsed))
        {
            return false;
        }

        if (!string.Equals(parsed.Scheme, "https", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        if (!string.IsNullOrEmpty(parsed.UserInfo))
        {
            return false;
        }

        var afterScheme = rawUrl.IndexOf("://", StringComparison.Ordinal);
        if (afterScheme < 0)
        {
            return false;
        }

        var authorityStart = afterScheme + 3;
        var authorityEnd = rawUrl.IndexOfAny(['/', '?', '#'], authorityStart);
        var rawAuthority = authorityEnd >= 0
            ? rawUrl[authorityStart..authorityEnd]
            : rawUrl[authorityStart..];
        if (rawAuthority.Length == 0 || rawAuthority.Contains('@'))
        {
            return false;
        }

        var colonIdx = rawAuthority.LastIndexOf(':');
        var closeBracketIdx = rawAuthority.LastIndexOf(']');
        if (colonIdx > closeBracketIdx)
        {
            var rawPort = rawAuthority[(colonIdx + 1)..];
            if (rawPort.Length == 0 || !int.TryParse(rawPort, NumberStyles.None, CultureInfo.InvariantCulture, out var portNum) || portNum is < 1 or > 65535)
            {
                return false;
            }
        }

        return !string.IsNullOrEmpty(parsed.DnsSafeHost) && parsed.Port is >= 1 and <= 65535;
    }

    /// <summary>
    /// Reports whether <paramref name="raw"/> is a valid Administrative Procedure (TTHC) code or slug
    /// (trimmed ASCII <c>[A-Za-z0-9][A-Za-z0-9._-]{0,199}</c>, with no control characters,
    /// non-ASCII characters, slashes, or <c>..</c> traversal sequences).
    /// </summary>
    /// <param name="raw">Candidate procedure code or slug (may be <see langword="null"/>).</param>
    /// <returns><see langword="true"/> if valid; otherwise <see langword="false"/>.</returns>
    public static bool IsValidProcedureCodeOrSlug(string? raw)
    {
        if (raw is null)
        {
            return false;
        }

        foreach (var ch in raw)
        {
            if (ch < 0x20 || ch >= 0x7F)
            {
                return false;
            }
        }

        var trimmed = raw.Trim(' ');
        if (trimmed.Length is < 1 or > 200)
        {
            return false;
        }

        if (trimmed.Contains("..", StringComparison.Ordinal))
        {
            return false;
        }

        if (trimmed[0] is not ((>= 'A' and <= 'Z') or (>= 'a' and <= 'z') or (>= '0' and <= '9')))
        {
            return false;
        }

        for (var i = 1; i < trimmed.Length; i++)
        {
            var ch = trimmed[i];
            if (ch is not ((>= 'A' and <= 'Z') or (>= 'a' and <= 'z') or (>= '0' and <= '9') or '.' or '_' or '-'))
            {
                return false;
            }
        }

        return true;
    }

    /// <summary>
    /// Reports whether <paramref name="rawUrl"/> is a canonical strict <c>https://dichvucong.gov.vn/</c>
    /// National Public Service Portal (DVCQG) source URL (rejects <c>http://</c>, non-DVCQG hosts,
    /// embedded credentials, non-default ports, control characters, backslashes, and whitespace).
    /// </summary>
    /// <param name="rawUrl">Candidate DVCQG source URL (may be <see langword="null"/>).</param>
    /// <returns><see langword="true"/> if valid; otherwise <see langword="false"/>.</returns>
    public static bool IsValidDvcqgSourceUrl(string? rawUrl)
    {
        if (rawUrl is null || rawUrl.Length is < 1 or > 2048)
        {
            return false;
        }

        if (!rawUrl.StartsWith(LawConstants.DvcqgSourceUrlPrefix, StringComparison.Ordinal))
        {
            return false;
        }

        foreach (var ch in rawUrl)
        {
            if (ch <= 0x20 || ch == 0x7F || ch == '\\' || char.IsWhiteSpace(ch))
            {
                return false;
            }
        }

        if (!Uri.TryCreate(rawUrl, UriKind.Absolute, out var parsed))
        {
            return false;
        }

        if (!string.Equals(parsed.Scheme, "https", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        if (!string.IsNullOrEmpty(parsed.UserInfo))
        {
            return false;
        }

        if (!parsed.IsDefaultPort || parsed.Port != 443)
        {
            return false;
        }

        var authorityStart = "https://".Length;
        var authorityEnd = rawUrl.IndexOfAny(['/', '?', '#'], authorityStart);
        var rawAuthority = authorityEnd >= 0
            ? rawUrl[authorityStart..authorityEnd]
            : rawUrl[authorityStart..];
        if (!string.Equals(rawAuthority, "dichvucong.gov.vn", StringComparison.Ordinal))
        {
            return false;
        }

        return string.Equals(parsed.DnsSafeHost, "dichvucong.gov.vn", StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>
    /// Constructs and validates a Canonical document URI from its components.
    /// </summary>
    public static string BuildDocumentUri(string docType, int year, string normalizedNumber)
    {
        ArgumentNullException.ThrowIfNull(docType);
        ArgumentNullException.ThrowIfNull(normalizedNumber);

        var cleanType = docType.Trim().ToLowerInvariant();
        var cleanYear = year.ToString(CultureInfo.InvariantCulture);
        var cleanNumber = normalizedNumber.Trim().ToLowerInvariant();
        var candidate = $"vn/{cleanType}/{cleanYear}/{cleanNumber}";

        if (!TryParseInternal(candidate, out var parsed, out _) || parsed is not { IsDocumentUri: true })
        {
            throw new ArgumentException($"Invalid canonical document URI components: {candidate}");
        }

        return parsed.DocUri;
    }

    /// <summary>
    /// Constructs and validates a structural node URI under a Canonical document URI.
    /// </summary>
    public static string BuildNodeUri(string docUri, IEnumerable<StructuralSegment> segments)
    {
        ArgumentNullException.ThrowIfNull(segments);

        if (!TryParseInternal(docUri, out var parsedDoc, out _) || parsedDoc is not { IsDocumentUri: true })
        {
            throw new ArgumentException($"Invalid canonical document URI: {docUri}", nameof(docUri));
        }

        var parts = new List<string>();
        foreach (var seg in segments)
        {
            var prefix = seg.Prefix?.Trim().ToLowerInvariant() ?? string.Empty;
            var id = seg.Id?.Trim().ToLowerInvariant() ?? string.Empty;
            parts.Add($"{prefix}-{id}");
        }

        if (parts.Count == 0)
        {
            return parsedDoc.DocUri;
        }

        var candidate = $"{parsedDoc.DocUri}/{string.Join('/', parts)}";
        if (!TryParseInternal(candidate, out var parsed, out var error) || parsed is null)
        {
            throw new ArgumentException(error, nameof(segments));
        }

        return parsed.Raw;
    }

    private static bool TryParseInternal(string? uri, out ParsedCanonicalUri? parsed, out string error)
    {
        parsed = null;
        if (uri is null || uri.Length < 8 || uri.Length > 256)
        {
            error = $"Invalid canonical URI length {(uri?.Length ?? 0)} (must be 8..256).";
            return false;
        }

        if (uri != uri.Trim() ||
            uri.Contains('\n') ||
            uri.Contains('\r') ||
            uri.Contains("..", StringComparison.Ordinal) ||
            uri.Contains("//", StringComparison.Ordinal) ||
            uri.Contains('\\'))
        {
            error = "Invalid canonical URI: unsafe whitespace, path traversal, or slashes.";
            return false;
        }

        var parts = uri.Split('/');
        if (parts.Length < 4)
        {
            error = "Invalid canonical URI: expected at least 4 path segments.";
            return false;
        }

        var country = parts[0];
        var rawDocType = parts[1];
        var rawYear = parts[2];
        var normalizedNumber = parts[3];

        if (!string.Equals(country, "vn", StringComparison.Ordinal))
        {
            error = $"Invalid canonical URI jurisdiction '{country}' (expected 'vn').";
            return false;
        }

        if (!DocTypeSet.Contains(rawDocType))
        {
            error = $"Invalid canonical URI doc_type '{rawDocType}'.";
            return false;
        }

        if (!YearPattern().IsMatch(rawYear))
        {
            error = $"Invalid canonical URI year '{rawYear}'.";
            return false;
        }

        if (!DocNumberSlugPattern().IsMatch(normalizedNumber))
        {
            error = $"Invalid canonical URI normalized_number '{normalizedNumber}'.";
            return false;
        }

        var segments = new List<StructuralSegment>(parts.Length - 4);
        var lastDepth = 0;
        for (var i = 4; i < parts.Length; i++)
        {
            var rawSeg = parts[i];
            var match = NodeSegmentPattern().Match(rawSeg);
            if (!match.Success)
            {
                error = $"Invalid canonical URI structural segment '{rawSeg}'.";
                return false;
            }

            var prefix = match.Groups[1].Value;
            var id = match.Groups[2].Value;
            var depth = SegmentDepth[prefix];
            if (depth <= lastDepth)
            {
                error = $"Invalid canonical URI hierarchy order at segment '{rawSeg}'.";
                return false;
            }

            lastDepth = depth;
            segments.Add(new StructuralSegment(prefix, id));
        }

        var year = int.Parse(rawYear, NumberStyles.None, CultureInfo.InvariantCulture);
        var docUri = $"vn/{rawDocType}/{rawYear}/{normalizedNumber}";
        var nodeType = segments.Count > 0 ? SegmentToNodeType[segments[^1].Prefix] : Dos.Law.NodeType.Document;

        parsed = new ParsedCanonicalUri(
            Raw: uri,
            Country: "vn",
            DocType: rawDocType,
            Year: year,
            NormalizedNumber: normalizedNumber,
            DocUri: docUri,
            Segments: segments.AsReadOnly(),
            NodeType: nodeType,
            IsDocumentUri: segments.Count == 0);
        error = string.Empty;
        return true;
    }
}
