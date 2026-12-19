package ai.dos.law;

import java.util.regex.Pattern;

/**
 * Strict ASCII validator and classifier for Vietnamese tax codes
 * (10-digit enterprise MST, 10-3 branch MST, or 12-digit CCCD household business HKD).
 *
 * <p>Uses strict ASCII {@code [0-9]} with {@code \A...\z} anchors (never Unicode {@code \d}
 * or {@code $}, which would match Arabic-Indic/fullwidth digits or trailing newlines).
 */
public final class TaxCode {

    /** Strict ASCII regex for Vietnamese MST / branch MST / 12-digit CCCD HKD. */
    public static final String PATTERN_STRING = "\\A(?:[0-9]{10}(?:-[0-9]{3})?|[0-9]{12})\\z";

    private static final Pattern TAX_CODE_PATTERN = Pattern.compile(PATTERN_STRING);

    public static final String KIND_ENTERPRISE = "enterprise";
    public static final String KIND_BRANCH = "branch";
    public static final String KIND_HOUSEHOLD = "household";

    private TaxCode() {
    }

    /**
     * Reports whether {@code code} is a syntactically valid ASCII Vietnamese tax code.
     * Rejects Unicode digits (e.g., Arabic-Indic or fullwidth), whitespace, and trailing newlines.
     */
    public static boolean isValid(String code) {
        return code != null && TAX_CODE_PATTERN.matcher(code).matches();
    }

    /**
     * Validates {@code code}, throwing {@link IllegalArgumentException} if invalid.
     */
    public static void validate(String code) {
        if (!isValid(code)) {
            throw new IllegalArgumentException(
                "Expected a valid Vietnamese tax code (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD)."
            );
        }
    }

    /**
     * Classifies a valid Vietnamese tax code into {@code "enterprise"} (10 digits),
     * {@code "branch"} (10-3 digits), or {@code "household"} (12-digit CCCD).
     *
     * @throws IllegalArgumentException if {@code code} is not a valid ASCII Vietnamese tax code
     */
    public static String classifyKind(String code) {
        validate(code);
        if (code.length() == 12) {
            return KIND_HOUSEHOLD;
        }
        if (code.indexOf('-') >= 0) {
            return KIND_BRANCH;
        }
        return KIND_ENTERPRISE;
    }
}
