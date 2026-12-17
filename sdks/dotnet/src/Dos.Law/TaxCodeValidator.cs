using System.Text.RegularExpressions;

namespace Dos.Law;

/// <summary>
/// Strict ASCII validator and classifier for Vietnamese tax codes (MST / branch MST / 12-digit CCCD HKD).
/// </summary>
public static partial class TaxCodeValidator
{
    /// <summary>
    /// Strict ASCII regular expression matching 10-digit enterprise MST, 10-3 branch MST,
    /// or 12-digit household/individual CCCD tax code (never matches Unicode digits or trailing newlines).
    /// </summary>
    public const string Pattern = @"\A(?:[0-9]{10}(?:-[0-9]{3})?|[0-9]{12})\z";

    [GeneratedRegex(Pattern, RegexOptions.CultureInvariant)]
    private static partial Regex TaxCodeRegex();

    /// <summary>
    /// Reports whether <paramref name="code"/> is a syntactically valid ASCII Vietnamese tax code
    /// (<c>0101234567</c>, <c>0101234567-001</c>, or <c>079090001234</c>).
    /// Rejects Unicode digits (e.g., Arabic-Indic or fullwidth), whitespace, and trailing newlines.
    /// </summary>
    /// <param name="code">Candidate Vietnamese tax code string.</param>
    /// <returns><see langword="true"/> if valid; otherwise <see langword="false"/>.</returns>
    public static bool IsValidTaxCode(string? code) =>
        code is not null && TaxCodeRegex().IsMatch(code);

    /// <summary>
    /// Validates <paramref name="code"/> and throws <see cref="ArgumentException"/> if it is not a valid ASCII Vietnamese tax code.
    /// </summary>
    /// <param name="code">Candidate Vietnamese tax code string.</param>
    /// <param name="paramName">Optional parameter name for the thrown <see cref="ArgumentException"/>.</param>
    public static void ValidateTaxCode(string? code, string paramName = "code")
    {
        if (!IsValidTaxCode(code))
        {
            throw new ArgumentException(
                "Expected a valid Vietnamese tax code (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD).",
                paramName);
        }
    }

    /// <summary>
    /// Classifies a syntactically valid Vietnamese tax code into
    /// <see cref="BusinessEntityKind.Enterprise"/> (10 digits),
    /// <see cref="BusinessEntityKind.Branch"/> (10-3 digits), or
    /// <see cref="BusinessEntityKind.Household"/> (12-digit CCCD).
    /// Throws <see cref="ArgumentException"/> if <paramref name="code"/> is invalid.
    /// </summary>
    /// <param name="code">Syntactically valid Vietnamese tax code.</param>
    /// <returns>One of <c>enterprise</c>, <c>branch</c>, or <c>household</c>.</returns>
    public static string ClassifyTaxCodeKind(string code)
    {
        ValidateTaxCode(code, nameof(code));

        if (code.Length == 12)
        {
            return BusinessEntityKind.Household;
        }

        if (code.Contains('-', StringComparison.Ordinal))
        {
            return BusinessEntityKind.Branch;
        }

        return BusinessEntityKind.Enterprise;
    }
}
