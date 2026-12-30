package ai.dos.law;

import java.net.URI;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Canonical ELI/AKN-inspired Vietnamese Legal URI parser, validator, normalizer, and builder
 * implementing {@code specs/canonical-uri.md}.
 */
public final class CanonicalUri {

    /**
     * Single structural hierarchy segment in a Canonical Legal URI
     * (e.g., {@code art-10}, {@code cl-2}, {@code pt-a}).
     */
    public record StructuralSegment(String prefix, String id) {
        public StructuralSegment {
            Objects.requireNonNull(prefix, "prefix must not be null");
            Objects.requireNonNull(id, "id must not be null");
        }
    }

    /**
     * Parsed representation of a Canonical Vietnamese Legal URI
     * ({@code vn/{doc_type}/{year}/{normalized_number}[/segments...]}).
     */
    public record ParsedCanonicalUri(
        String raw,
        String country,
        String docType,
        int year,
        String normalizedNumber,
        String docUri,
        List<StructuralSegment> segments,
        String nodeType,
        boolean isDocumentUri
    ) {
    }

    private static final Map<String, String> SEGMENT_TO_NODE_TYPE = Map.of(
        "part", "chapter",
        "ch", "chapter",
        "sec", "section",
        "art", "article",
        "cl", "clause",
        "pt", "point",
        "app", "appendix"
    );

    private static final Map<String, Integer> SEGMENT_DEPTH = Map.of(
        "part", 1,
        "app", 1,
        "ch", 2,
        "sec", 3,
        "art", 4,
        "cl", 5,
        "pt", 6
    );

    private static final Pattern YEAR_PATTERN =
        Pattern.compile("\\A(?:19|20|21)[0-9]{2}\\z");

    private static final Pattern DOC_NUMBER_SLUG_PATTERN =
        Pattern.compile("\\A[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?\\z");

    private static final Pattern NODE_SEGMENT_PATTERN =
        Pattern.compile("\\A(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)\\z");

    private static final Pattern VBHN_URI_PREFIX_PATTERN =
        Pattern.compile("\\Avn/vbhn/", Pattern.CASE_INSENSITIVE);

    private static final Pattern VBHN_DOC_NUMBER_PATTERN =
        Pattern.compile("(?:\\A|[/\\s-])vbhn(?:[/\\s-]|\\z)", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CHARACTER_CLASS);

    private static final Pattern CASE_LAW_SLUG_PATTERN =
        Pattern.compile("\\A[a-z0-9]+(?:-[a-z0-9]+)*\\z");

    private static final Pattern TEMPLATE_ID_PATTERN =
        Pattern.compile("\\A(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}\\z");

    private static final Pattern CURATED_TEMPLATE_ID_PATTERN =
        Pattern.compile("\\Acurated:[a-z0-9]+(?:-[a-z0-9]+)*\\z");

    private static final Pattern DOCX_DOWNLOAD_PATH_PATTERN =
        Pattern.compile("\\A/v1/law/templates/curated:[a-z0-9]+(?:-[a-z0-9]+)*/docx\\z");

    private static final Pattern OFFICIAL_GOV_VN_HOST_PATTERN =
        Pattern.compile("\\A(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+gov\\.vn\\z");

    private CanonicalUri() {
    }

    /**
     * Normalizes a raw Vietnamese legal document number (e.g., {@code "123/2020/NĐ-CP"})
     * into a canonical lowercase ASCII hyphenated slug ({@code "123-2020-nd-cp"}).
     */
    public static String normalizeDocNumber(String rawNumber) {
        Objects.requireNonNull(rawNumber, "rawNumber must not be null");
        String decomposed = Normalizer.normalize(rawNumber, Normalizer.Form.NFD);
        StringBuilder sb = new StringBuilder(decomposed.length());
        boolean lastHyphen = true;

        for (int i = 0; i < decomposed.length(); i++) {
            char ch = decomposed.charAt(i);
            if (Character.getType(ch) == Character.NON_SPACING_MARK) {
                continue;
            }
            char mapped;
            if (ch == 'đ' || ch == 'Đ') {
                mapped = 'd';
            } else if (ch >= 'A' && ch <= 'Z') {
                mapped = (char) (ch + ('a' - 'A'));
            } else {
                mapped = ch;
            }

            if ((mapped >= 'a' && mapped <= 'z') || (mapped >= '0' && mapped <= '9')) {
                sb.append(mapped);
                lastHyphen = false;
            } else if (!lastHyphen) {
                sb.append('-');
                lastHyphen = true;
            }
        }

        int end = sb.length();
        while (end > 0 && sb.charAt(end - 1) == '-') {
            end--;
        }
        return sb.substring(0, end);
    }

    /**
     * Parses and validates a Canonical Vietnamese Legal URI.
     *
     * @return {@link ParsedCanonicalUri}, or {@code null} if invalid
     */
    public static ParsedCanonicalUri parse(String uri) {
        return parseInternal(uri, null);
    }

    /**
     * Alias for {@link #parse(String)} matching cross-SDK naming.
     */
    public static ParsedCanonicalUri parseCanonicalUri(String uri) {
        return parse(uri);
    }

    /**
     * Validates a Canonical Vietnamese Legal URI, throwing {@link IllegalArgumentException} if invalid.
     */
    public static void validate(String uri) {
        StringBuilder err = new StringBuilder();
        if (parseInternal(uri, err) == null) {
            throw new IllegalArgumentException(err.toString());
        }
    }

    /**
     * Reports whether {@code uri} is a valid Canonical document or structural node URI.
     */
    public static boolean isValid(String uri) {
        return parseInternal(uri, null) != null;
    }

    /**
     * Alias for {@link #isValid(String)} matching cross-SDK naming.
     */
    public static boolean isValidCanonicalUri(String uri) {
        return isValid(uri);
    }

    /**
     * Reports whether {@code uri} is a valid Canonical document URI (zero structural segments).
     */
    public static boolean isValidDocumentUri(String uri) {
        ParsedCanonicalUri parsed = parseInternal(uri, null);
        return parsed != null && parsed.isDocumentUri();
    }

    /**
     * Reports whether {@code uri} is a valid Canonical node URI.
     */
    public static boolean isValidNodeUri(String uri) {
        return isValid(uri);
    }

    /**
     * Extracts the parent document URI ({@code vn/{doc_type}/{year}/{normalized_number}})
     * from any valid document or structural node URI.
     */
    public static String extractDocumentUri(String uri) {
        StringBuilder err = new StringBuilder();
        ParsedCanonicalUri parsed = parseInternal(uri, err);
        if (parsed == null) {
            throw new IllegalArgumentException(err.toString());
        }
        return parsed.docUri();
    }

    /**
     * Returns {@code true} when a legal document URI or document number identifies an official
     * consolidated text (Văn bản hợp nhất — VBHN) rather than an operative amending act.
     *
     * @param docUri optional Canonical document or node URI (may be {@code null})
     * @param docNumber optional official Vietnamese legal document number (may be {@code null})
     * @return {@code true} if either reference identifies a VBHN consolidated text
     */
    public static boolean isConsolidatedLegalDocRef(String docUri, String docNumber) {
        if (docUri != null) {
            String trimmedUri = docUri.strip();
            if (!trimmedUri.isEmpty()) {
                if (VBHN_URI_PREFIX_PATTERN.matcher(trimmedUri).find()) {
                    return true;
                }
                ParsedCanonicalUri parsed = parseInternal(trimmedUri, null);
                if (parsed != null && "vbhn".equals(parsed.docType())) {
                    return true;
                }
            }
        }
        if (docNumber != null) {
            String trimmedNumber = docNumber.strip();
            if (!trimmedNumber.isEmpty() && VBHN_DOC_NUMBER_PATTERN.matcher(trimmedNumber).find()) {
                return true;
            }
        }
        return false;
    }

    /**
     * Reports whether {@code slug} is a valid Supreme People's Court precedent (Án lệ) slug
     * (trimmed lowercase ASCII kebab-case, 1..160 characters).
     *
     * @param slug candidate precedent slug (may be {@code null})
     * @return {@code true} if valid; otherwise {@code false}
     */
    public static boolean isValidCaseLawSlug(String slug) {
        if (slug == null) {
            return false;
        }
        String trimmed = slug.strip();
        return !trimmed.isEmpty()
            && trimmed.length() <= 160
            && CASE_LAW_SLUG_PATTERN.matcher(trimmed).matches();
    }

    /**
     * Reports whether {@code id} is a valid Curated Contract Template identifier
     * (trimmed, 9..128 chars, matching {@code ^curated:[a-z0-9]+(?:-[a-z0-9]+)*$}).
     *
     * @param id candidate curated template identifier (may be {@code null})
     * @return {@code true} if valid; otherwise {@code false}
     */
    public static boolean isValidCuratedTemplateId(String id) {
        if (id == null || id.indexOf('\r') >= 0 || id.indexOf('\n') >= 0) {
            return false;
        }
        String trimmed = id.strip();
        return trimmed.length() >= 9
            && trimmed.length() <= 128
            && CURATED_TEMPLATE_ID_PATTERN.matcher(trimmed).matches();
    }

    /**
     * Reports whether {@code id} is a valid Official or Curated Legal Template identifier
     * ({@code proc:...} or {@code app:...} of length 5..200, or {@code curated:<slug>} of length 9..128).
     *
     * @param id candidate template identifier (may be {@code null})
     * @return {@code true} if valid; otherwise {@code false}
     */
    public static boolean isValidTemplateId(String id) {
        if (id == null || id.indexOf('\r') >= 0 || id.indexOf('\n') >= 0) {
            return false;
        }
        String trimmed = id.strip();
        if (trimmed.length() >= 5
            && trimmed.length() <= 200
            && TEMPLATE_ID_PATTERN.matcher(trimmed).matches()) {
            return true;
        }
        return trimmed.length() >= 9
            && trimmed.length() <= 128
            && CURATED_TEMPLATE_ID_PATTERN.matcher(trimmed).matches();
    }

    /**
     * Reports whether {@code path} is a valid Curated Contract Template {@code .docx} download path
     * (trimmed, max 160 chars, matching {@code /v1/law/templates/curated:<slug>/docx}).
     *
     * @param path candidate download path (may be {@code null})
     * @return {@code true} if valid; otherwise {@code false}
     */
    public static boolean isValidDocxDownloadPath(String path) {
        if (path == null || path.indexOf('\r') >= 0 || path.indexOf('\n') >= 0) {
            return false;
        }
        String trimmed = path.strip();
        return trimmed.length() <= 160
            && DOCX_DOWNLOAD_PATH_PATTERN.matcher(trimmed).matches();
    }

    /**
     * Sanitizes an official Vietnamese government template download URL.
     * Enforces HTTPS-only, max 2048 characters, no ASCII control characters or whitespace,
     * no embedded credentials, default HTTPS port (no explicit port or explicit {@code 443}), and an official
     * hostname matching {@code *.gov.vn}, {@code vbpl.vn}, or {@code quochoi.vn}.
     *
     * @param rawUrl candidate download URL (may be {@code null})
     * @return sanitized URL string, or {@code null} if invalid or disallowed
     */
    public static String sanitizeOfficialGovDownloadUrl(String rawUrl) {
        if (rawUrl == null) {
            return null;
        }
        String trimmed = rawUrl.strip();
        if (trimmed.isEmpty() || trimmed.length() > 2048) {
            return null;
        }
        for (int i = 0; i < trimmed.length(); i++) {
            char ch = trimmed.charAt(i);
            if (ch <= 0x20 || ch == 0x7F || ch == '\\' || Character.isWhitespace(ch)) {
                return null;
            }
        }
        URI parsed;
        try {
            parsed = URI.create(trimmed);
        } catch (IllegalArgumentException ex) {
            return null;
        }
        if (!"https".equalsIgnoreCase(parsed.getScheme())) {
            return null;
        }
        if (parsed.getRawUserInfo() != null && !parsed.getRawUserInfo().isEmpty()) {
            return null;
        }
        String rawAuthority = parsed.getRawAuthority();
        if (rawAuthority == null || rawAuthority.isEmpty() || rawAuthority.indexOf('@') >= 0) {
            return null;
        }
        int colonIdx = rawAuthority.indexOf(':');
        if (colonIdx >= 0) {
            String rawPort = rawAuthority.substring(colonIdx + 1);
            if (!"443".equals(rawPort)) {
                return null;
            }
        }
        int port = parsed.getPort();
        if (port != -1 && port != 443) {
            return null;
        }
        String host = parsed.getHost();
        if (host == null || host.isEmpty()) {
            return null;
        }
        String lowerHost = host.toLowerCase(Locale.ROOT);
        if (!OFFICIAL_GOV_VN_HOST_PATTERN.matcher(lowerHost).matches()
            && !"vbpl.vn".equals(lowerHost)
            && !"quochoi.vn".equals(lowerHost)) {
            return null;
        }
        return trimmed;
    }

    /**
     * Normalizes a raw Vietnam HS code input (e.g., {@code "8517.13.00"} or {@code "8517 13 00"})
     * into a canonical 2-, 4-, 6-, or 8-digit ASCII string ({@code "85171300"}).
     * Rejects empty strings, control characters, Unicode digits, letters, slashes, or invalid lengths.
     *
     * @param raw raw HS code input (may be {@code null})
     * @return normalized ASCII digit string of length 2, 4, 6, or 8, or {@code null} if invalid
     */
    public static String normalizeHsCodeInput(String raw) {
        if (raw == null) {
            return null;
        }
        for (int i = 0; i < raw.length(); i++) {
            char ch = raw.charAt(i);
            if (ch < 0x20 || ch >= 0x7F) {
                return null;
            }
        }
        String trimmed = raw.strip();
        if (trimmed.isEmpty()) {
            return null;
        }
        StringBuilder sb = new StringBuilder(trimmed.length());
        for (int i = 0; i < trimmed.length(); i++) {
            char ch = trimmed.charAt(i);
            if (ch >= '0' && ch <= '9') {
                sb.append(ch);
            } else if (ch == '.' || ch == ' ') {
                continue;
            } else {
                return null;
            }
        }
        int len = sb.length();
        return (len == 2 || len == 4 || len == 6 || len == 8) ? sb.toString() : null;
    }

    /**
     * Reports whether {@code regime} is one of the 16 preferential FTA tariff regime codes
     * (excludes {@code MFN}, {@code NORMAL}, {@code EXPORT}, {@code VAT}, and {@code SCT}).
     */
    public static boolean isHsFtaRegime(String regime) {
        if (regime == null) {
            return false;
        }
        for (int i = 0; i < regime.length(); i++) {
            char ch = regime.charAt(i);
            if (ch < 0x20 || ch >= 0x7F) {
                return false;
            }
        }
        return LawConstants.HS_FTA_REGIME_SET.contains(regime.strip());
    }

    /**
     * Reports whether {@code raw} normalizes to a valid 2-, 4-, 6-, or 8-digit Vietnam HS code.
     */
    public static boolean isValidHsCode(String raw) {
        return normalizeHsCodeInput(raw) != null;
    }

    /**
     * Reports whether {@code chapter} is a valid 2-digit ASCII HS chapter code ({@code ^[0-9]{2}$}).
     */
    public static boolean isValidHsChapter(String chapter) {
        if (chapter == null) {
            return false;
        }
        for (int i = 0; i < chapter.length(); i++) {
            char ch = chapter.charAt(i);
            if (ch < 0x20 || ch >= 0x7F) {
                return false;
            }
        }
        String trimmed = chapter.strip();
        return trimmed.length() == 2
            && trimmed.charAt(0) >= '0' && trimmed.charAt(0) <= '9'
            && trimmed.charAt(1) >= '0' && trimmed.charAt(1) <= '9';
    }

    /**
     * Reports whether {@code rawUrl} is a safe strict {@code https://} HS tariff source URL
     * (rejects {@code http://}, {@code javascript:}, embedded credentials/userinfo, control chars, and whitespace).
     */
    public static boolean isSafeHsSourceUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty() || rawUrl.length() > 2048) {
            return false;
        }
        for (int i = 0; i < rawUrl.length(); i++) {
            char ch = rawUrl.charAt(i);
            if (ch <= 0x20 || ch == 0x7F || ch == '\\' || Character.isWhitespace(ch)) {
                return false;
            }
        }
        URI parsed;
        try {
            parsed = URI.create(rawUrl);
        } catch (IllegalArgumentException ex) {
            return false;
        }
        if (!"https".equalsIgnoreCase(parsed.getScheme())) {
            return false;
        }
        if (parsed.getRawUserInfo() != null && !parsed.getRawUserInfo().isEmpty()) {
            return false;
        }
        String rawAuthority = parsed.getRawAuthority();
        if (rawAuthority == null || rawAuthority.isEmpty() || rawAuthority.indexOf('@') >= 0) {
            return false;
        }
        int colonIdx = rawAuthority.lastIndexOf(':');
        int closeBracketIdx = rawAuthority.lastIndexOf(']');
        if (colonIdx > closeBracketIdx) {
            String rawPort = rawAuthority.substring(colonIdx + 1);
            if (rawPort.isEmpty()) {
                return false;
            }
            try {
                int portNum = Integer.parseInt(rawPort);
                if (portNum < 1 || portNum > 65535) {
                    return false;
                }
            } catch (NumberFormatException ex) {
                return false;
            }
        }
        String host = parsed.getHost();
        if (host == null || host.isEmpty()) {
            return false;
        }
        int port = parsed.getPort();
        return port == -1 || (port >= 1 && port <= 65535);
    }

    /**
     * Reports whether {@code raw} is a valid Administrative Procedure (TTHC) code or slug
     * (trimmed ASCII {@code [A-Za-z0-9][A-Za-z0-9._-]{0,199}}, with no control characters,
     * non-ASCII characters, slashes, or {@code ..} sequences).
     *
     * @param raw candidate procedure code or slug (may be {@code null})
     * @return {@code true} if valid; otherwise {@code false}
     */
    public static boolean isValidProcedureCodeOrSlug(String raw) {
        if (raw == null) {
            return false;
        }
        for (int i = 0; i < raw.length(); i++) {
            char ch = raw.charAt(i);
            if (ch < 0x20 || ch >= 0x7F) {
                return false;
            }
        }
        String trimmed = raw.strip();
        if (trimmed.isEmpty() || trimmed.length() > 200 || trimmed.contains("..")) {
            return false;
        }
        char first = trimmed.charAt(0);
        if (!((first >= 'A' && first <= 'Z') || (first >= 'a' && first <= 'z') || (first >= '0' && first <= '9'))) {
            return false;
        }
        for (int i = 1; i < trimmed.length(); i++) {
            char ch = trimmed.charAt(i);
            if (!((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')
                    || ch == '.' || ch == '_' || ch == '-')) {
                return false;
            }
        }
        return true;
    }

    /**
     * Reports whether {@code rawUrl} is a canonical strict {@code https://dichvucong.gov.vn/}
     * National Public Service Portal (DVCQG) source URL (rejects {@code http://}, non-DVCQG hosts,
     * embedded credentials, non-default ports, control characters, backslashes, and whitespace).
     *
     * @param rawUrl candidate DVCQG source URL (may be {@code null})
     * @return {@code true} if valid; otherwise {@code false}
     */
    public static boolean isValidDvcqgSourceUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty() || rawUrl.length() > 2048) {
            return false;
        }
        if (!rawUrl.startsWith(LawConstants.DVCQG_SOURCE_URL_PREFIX)) {
            return false;
        }
        for (int i = 0; i < rawUrl.length(); i++) {
            char ch = rawUrl.charAt(i);
            if (ch <= 0x20 || ch == 0x7F || ch == '\\' || Character.isWhitespace(ch)) {
                return false;
            }
        }
        URI parsed;
        try {
            parsed = URI.create(rawUrl);
        } catch (IllegalArgumentException ex) {
            return false;
        }
        if (!"https".equalsIgnoreCase(parsed.getScheme())) {
            return false;
        }
        if (parsed.getRawUserInfo() != null && !parsed.getRawUserInfo().isEmpty()) {
            return false;
        }
        String rawAuthority = parsed.getRawAuthority();
        if (!"dichvucong.gov.vn".equals(rawAuthority)) {
            return false;
        }
        int port = parsed.getPort();
        if (port != -1 && port != 443) {
            return false;
        }
        String host = parsed.getHost();
        return host != null && "dichvucong.gov.vn".equalsIgnoreCase(host);
    }

    /**
     * Constructs and validates a Canonical document URI from its components.
     */
    public static String buildDocumentUri(String docType, int year, String normalizedNumber) {
        Objects.requireNonNull(docType, "docType must not be null");
        Objects.requireNonNull(normalizedNumber, "normalizedNumber must not be null");
        String candidate = "vn/"
            + docType.trim().toLowerCase(Locale.ROOT)
            + "/" + year
            + "/" + normalizedNumber.trim().toLowerCase(Locale.ROOT);
        ParsedCanonicalUri parsed = parseInternal(candidate, null);
        if (parsed == null || !parsed.isDocumentUri()) {
            throw new IllegalArgumentException("Invalid canonical document URI components: " + candidate);
        }
        return parsed.docUri();
    }

    /**
     * Constructs and validates a structural node URI under a Canonical document URI.
     */
    public static String buildNodeUri(String docUri, List<StructuralSegment> segments) {
        Objects.requireNonNull(segments, "segments must not be null");
        ParsedCanonicalUri parsedDoc = parseInternal(docUri, null);
        if (parsedDoc == null || !parsedDoc.isDocumentUri()) {
            throw new IllegalArgumentException("Invalid canonical document URI: " + docUri);
        }
        if (segments.isEmpty()) {
            return parsedDoc.docUri();
        }
        StringBuilder candidate = new StringBuilder(parsedDoc.docUri());
        for (StructuralSegment seg : segments) {
            candidate.append('/')
                .append(seg.prefix().trim().toLowerCase(Locale.ROOT))
                .append('-')
                .append(seg.id().trim().toLowerCase(Locale.ROOT));
        }
        StringBuilder err = new StringBuilder();
        ParsedCanonicalUri parsed = parseInternal(candidate.toString(), err);
        if (parsed == null) {
            throw new IllegalArgumentException(err.toString());
        }
        return parsed.raw();
    }

    private static ParsedCanonicalUri parseInternal(String uri, StringBuilder errOut) {
        if (uri == null || uri.length() < 8 || uri.length() > 256) {
            setErr(errOut, "Invalid canonical URI length " + (uri == null ? 0 : uri.length()) + " (must be 8..256).");
            return null;
        }
        if (!uri.equals(uri.trim())
            || uri.indexOf('\n') >= 0
            || uri.indexOf('\r') >= 0
            || uri.contains("..")
            || uri.contains("//")
            || uri.indexOf('\\') >= 0) {
            setErr(errOut, "Invalid canonical URI: unsafe whitespace, path traversal, or slashes.");
            return null;
        }

        String[] parts = uri.split("/", -1);
        if (parts.length < 4) {
            setErr(errOut, "Invalid canonical URI: expected at least 4 path segments.");
            return null;
        }

        String country = parts[0];
        String rawDocType = parts[1];
        String rawYear = parts[2];
        String normalizedNumber = parts[3];

        if (!"vn".equals(country)) {
            setErr(errOut, "Invalid canonical URI jurisdiction '" + country + "' (expected 'vn').");
            return null;
        }
        if (!LawConstants.DOC_TYPE_SET.contains(rawDocType)) {
            setErr(errOut, "Invalid canonical URI doc_type '" + rawDocType + "'.");
            return null;
        }
        if (!YEAR_PATTERN.matcher(rawYear).matches()) {
            setErr(errOut, "Invalid canonical URI year '" + rawYear + "'.");
            return null;
        }
        if (!DOC_NUMBER_SLUG_PATTERN.matcher(normalizedNumber).matches()) {
            setErr(errOut, "Invalid canonical URI normalized_number '" + normalizedNumber + "'.");
            return null;
        }

        List<StructuralSegment> segments = new ArrayList<>(Math.max(0, parts.length - 4));
        int lastDepth = 0;
        for (int i = 4; i < parts.length; i++) {
            String rawSeg = parts[i];
            Matcher m = NODE_SEGMENT_PATTERN.matcher(rawSeg);
            if (!m.matches()) {
                setErr(errOut, "Invalid canonical URI structural segment '" + rawSeg + "'.");
                return null;
            }
            String prefix = m.group(1);
            String id = m.group(2);
            int depth = SEGMENT_DEPTH.get(prefix);
            if (depth <= lastDepth) {
                setErr(errOut, "Invalid canonical URI hierarchy order at segment '" + rawSeg + "'.");
                return null;
            }
            lastDepth = depth;
            segments.add(new StructuralSegment(prefix, id));
        }

        int year = Integer.parseInt(rawYear);
        String docUri = "vn/" + rawDocType + "/" + rawYear + "/" + normalizedNumber;
        String nodeType = segments.isEmpty()
            ? "document"
            : SEGMENT_TO_NODE_TYPE.get(segments.get(segments.size() - 1).prefix());

        return new ParsedCanonicalUri(
            uri,
            "vn",
            rawDocType,
            year,
            normalizedNumber,
            docUri,
            List.copyOf(segments),
            nodeType,
            segments.isEmpty()
        );
    }

    private static void setErr(StringBuilder errOut, String msg) {
        if (errOut != null) {
            errOut.setLength(0);
            errOut.append(msg);
        }
    }
}
