<?php

declare(strict_types=1);

namespace Dos\Law;

/**
 * Canonical Vietnamese Legal URI (ELI / AKN-inspired) parser, validator, and builder
 * matching specs/canonical-uri.md and specs/evidence-pack.schema.json.
 */
if (!class_exists(Uri::class, false)) {
    final class Uri
    {
    public const SEGMENT_PART = 'part';
    public const SEGMENT_CHAPTER = 'ch';
    public const SEGMENT_SECTION = 'sec';
    public const SEGMENT_ARTICLE = 'art';
    public const SEGMENT_CLAUSE = 'cl';
    public const SEGMENT_POINT = 'pt';
    public const SEGMENT_APPENDIX = 'app';

    private const SEGMENT_TO_NODE_TYPE = [
        self::SEGMENT_PART => 'chapter',
        self::SEGMENT_CHAPTER => 'chapter',
        self::SEGMENT_SECTION => 'section',
        self::SEGMENT_ARTICLE => 'article',
        self::SEGMENT_CLAUSE => 'clause',
        self::SEGMENT_POINT => 'point',
        self::SEGMENT_APPENDIX => 'appendix',
    ];

    private const SEGMENT_DEPTH = [
        self::SEGMENT_PART => 1,
        self::SEGMENT_CHAPTER => 2,
        self::SEGMENT_SECTION => 3,
        self::SEGMENT_ARTICLE => 4,
        self::SEGMENT_CLAUSE => 5,
        self::SEGMENT_POINT => 6,
        self::SEGMENT_APPENDIX => 1,
    ];

    private const YEAR_PATTERN = '/^(19\d{2}|20\d{2}|21\d{2})\z/';
    private const DOC_NUMBER_SLUG_PATTERN = '/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?\z/';
    private const NODE_SEGMENT_PATTERN = '/^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)\z/';
    private const VBHN_URI_PREFIX_PATTERN = '/^vn\/vbhn\//i';
    private const VBHN_DOC_NUMBER_PATTERN = '/(?:^|[\/\s-])vbhn(?:[\/\s-]|$)/iu';

    /**
     * UTF-8 precomposed Latin / Vietnamese character folding map (zero ext-intl dependency).
     */
    private const LATIN_FOLD_MAP = [
        'đ' => 'd', 'Đ' => 'd',
        'á' => 'a', 'à' => 'a', 'ả' => 'a', 'ã' => 'a', 'ạ' => 'a',
        'ă' => 'a', 'ắ' => 'a', 'ằ' => 'a', 'ẳ' => 'a', 'ẵ' => 'a', 'ặ' => 'a',
        'â' => 'a', 'ấ' => 'a', 'ầ' => 'a', 'ẩ' => 'a', 'ẫ' => 'a', 'ậ' => 'a',
        'ä' => 'a', 'å' => 'a',
        'Á' => 'a', 'À' => 'a', 'Ả' => 'a', 'Ã' => 'a', 'Ạ' => 'a',
        'Ă' => 'a', 'Ắ' => 'a', 'Ằ' => 'a', 'Ẳ' => 'a', 'Ẵ' => 'a', 'Ặ' => 'a',
        'Â' => 'a', 'Ấ' => 'a', 'Ầ' => 'a', 'Ẩ' => 'a', 'Ẫ' => 'a', 'Ậ' => 'a',
        'Ä' => 'a', 'Å' => 'a',
        'é' => 'e', 'è' => 'e', 'ẻ' => 'e', 'ẽ' => 'e', 'ẹ' => 'e',
        'ê' => 'e', 'ế' => 'e', 'ề' => 'e', 'ể' => 'e', 'ễ' => 'e', 'ệ' => 'e',
        'ë' => 'e',
        'É' => 'e', 'È' => 'e', 'Ẻ' => 'e', 'Ẽ' => 'e', 'Ẹ' => 'e',
        'Ê' => 'e', 'Ế' => 'e', 'Ề' => 'e', 'Ể' => 'e', 'Ễ' => 'e', 'Ệ' => 'e',
        'Ë' => 'e',
        'í' => 'i', 'ì' => 'i', 'ỉ' => 'i', 'ĩ' => 'i', 'ị' => 'i', 'î' => 'i', 'ï' => 'i',
        'Í' => 'i', 'Ì' => 'i', 'Ỉ' => 'i', 'Ĩ' => 'i', 'Ị' => 'i', 'Î' => 'i', 'Ï' => 'i',
        'ó' => 'o', 'ò' => 'o', 'ỏ' => 'o', 'õ' => 'o', 'ọ' => 'o',
        'ô' => 'o', 'ố' => 'o', 'ồ' => 'o', 'ổ' => 'o', 'ỗ' => 'o', 'ộ' => 'o',
        'ơ' => 'o', 'ớ' => 'o', 'ờ' => 'o', 'ở' => 'o', 'ỡ' => 'o', 'ợ' => 'o',
        'ö' => 'o', 'ø' => 'o',
        'Ó' => 'o', 'Ò' => 'o', 'Ỏ' => 'o', 'Õ' => 'o', 'Ọ' => 'o',
        'Ô' => 'o', 'Ố' => 'o', 'Ồ' => 'o', 'Ổ' => 'o', 'Ỗ' => 'o', 'Ộ' => 'o',
        'Ơ' => 'o', 'Ớ' => 'o', 'Ờ' => 'o', 'Ở' => 'o', 'Ỡ' => 'o', 'Ợ' => 'o',
        'Ö' => 'o', 'Ø' => 'o',
        'ú' => 'u', 'ù' => 'u', 'ủ' => 'u', 'ũ' => 'u', 'ụ' => 'u',
        'ư' => 'u', 'ứ' => 'u', 'ừ' => 'u', 'ử' => 'u', 'ữ' => 'u', 'ự' => 'u',
        'û' => 'u', 'ü' => 'u',
        'Ú' => 'u', 'Ù' => 'u', 'Ủ' => 'u', 'Ũ' => 'u', 'Ụ' => 'u',
        'Ư' => 'u', 'Ứ' => 'u', 'Ừ' => 'u', 'Ử' => 'u', 'Ữ' => 'u', 'Ự' => 'u',
        'Û' => 'u', 'Ü' => 'u',
        'ý' => 'y', 'ỳ' => 'y', 'ỷ' => 'y', 'ỹ' => 'y', 'ỵ' => 'y', 'ÿ' => 'y',
        'Ý' => 'y', 'Ỳ' => 'y', 'Ỷ' => 'y', 'Ỹ' => 'y', 'Ỵ' => 'y', 'Ÿ' => 'y',
        'ç' => 'c', 'Ç' => 'c',
        'ñ' => 'n', 'Ñ' => 'n',
    ];

    /**
     * Normalize a raw Vietnamese legal document number (e.g. "123/2020/NĐ-CP")
     * into a canonical lowercase ASCII hyphenated slug ("123-2020-nd-cp").
     */
    public static function normalizeDocNumber(string $rawNumber): string
    {
        // Strip NFD combining marks first via PCRE Unicode properties, then fold precomposed chars.
        $stripped = preg_replace('/\p{Mn}+/u', '', $rawNumber) ?? $rawNumber;
        $folded = strtr($stripped, self::LATIN_FOLD_MAP);
        $lower = strtolower($folded);
        $slug = preg_replace('/[^a-z0-9]+/', '-', $lower) ?? $lower;

        return trim($slug, '-');
    }

    /**
     * Parse and validate a Canonical Vietnamese Legal URI (`vn/{doc_type}/{year}/{normalized_number}[/segments...]`).
     *
     * @return array{
     *     raw: string,
     *     country: string,
     *     docType: string,
     *     year: int,
     *     normalizedNumber: string,
     *     docUri: string,
     *     segments: list<array{prefix: string, id: string}>,
     *     nodeType: string,
     *     isDocumentUri: bool
     * }|null
     */
    public static function parseCanonicalUri(string $uri): ?array
    {
        $len = strlen($uri);
        if ($len < 8 || $len > 256) {
            return null;
        }
        if (
            $uri !== trim($uri) ||
            str_contains($uri, '..') ||
            str_contains($uri, '//') ||
            str_contains($uri, '\\')
        ) {
            return null;
        }

        $parts = explode('/', $uri);
        if (count($parts) < 4) {
            return null;
        }

        [$country, $docType, $rawYear, $normalizedNumber] = $parts;
        if ($country !== 'vn') {
            return null;
        }
        if (!in_array($docType, Constants::DOC_TYPES, true)) {
            return null;
        }
        if (preg_match(self::YEAR_PATTERN, $rawYear) !== 1) {
            return null;
        }
        if (preg_match(self::DOC_NUMBER_SLUG_PATTERN, $normalizedNumber) !== 1) {
            return null;
        }

        $segments = [];
        $lastDepth = 0;
        $segCount = count($parts);
        for ($i = 4; $i < $segCount; $i++) {
            $rawSeg = $parts[$i];
            if (preg_match(self::NODE_SEGMENT_PATTERN, $rawSeg, $matches) !== 1) {
                return null;
            }
            $prefix = $matches[1];
            $id = $matches[2];
            $depth = self::SEGMENT_DEPTH[$prefix];
            if ($depth <= $lastDepth) {
                return null;
            }
            $lastDepth = $depth;
            $segments[] = ['prefix' => $prefix, 'id' => $id];
        }

        $docUri = sprintf('vn/%s/%s/%s', $docType, $rawYear, $normalizedNumber);
        $lastSeg = $segments !== [] ? $segments[count($segments) - 1] : null;
        $nodeType = $lastSeg !== null ? self::SEGMENT_TO_NODE_TYPE[$lastSeg['prefix']] : 'document';

        return [
            'raw' => $uri,
            'country' => 'vn',
            'docType' => $docType,
            'year' => (int) $rawYear,
            'normalizedNumber' => $normalizedNumber,
            'docUri' => $docUri,
            'segments' => $segments,
            'nodeType' => $nodeType,
            'isDocumentUri' => $segments === [],
        ];
    }

    /**
     * Validate a Canonical document or structural node URI and throw on failure.
     */
    public static function validateCanonicalUri(string $uri): void
    {
        if (self::parseCanonicalUri($uri) === null) {
            throw new \InvalidArgumentException(sprintf('Invalid Canonical Legal URI: %s', $uri));
        }
    }

    /**
     * Report whether $uri is a valid Canonical document or structural node URI.
     */
    public static function isValidCanonicalUri(string $uri): bool
    {
        return self::parseCanonicalUri($uri) !== null;
    }

    /**
     * Report whether $uri is a valid Canonical document URI (no structural segments).
     */
    public static function isValidDocumentUri(string $uri): bool
    {
        $parsed = self::parseCanonicalUri($uri);

        return $parsed !== null && $parsed['isDocumentUri'];
    }

    /**
     * Report whether $uri is a valid Canonical node URI.
     */
    public static function isValidNodeUri(string $uri): bool
    {
        return self::isValidCanonicalUri($uri);
    }

    /**
     * Extract the parent document URI (`vn/{doc_type}/{year}/{normalized_number}`) from any valid URI.
     */
    public static function extractDocumentUri(string $uri): string
    {
        $parsed = self::parseCanonicalUri($uri);
        if ($parsed === null) {
            throw new \InvalidArgumentException(sprintf('Invalid Canonical Legal URI: %s', $uri));
        }

        return $parsed['docUri'];
    }

    /**
     * Construct and validate a Canonical document URI from its components.
     */
    public static function buildDocumentUri(string $docType, int|string $year, string $normalizedNumber): string
    {
        $cleanType = strtolower(trim($docType));
        $cleanYear = trim((string) $year);
        $cleanNumber = strtolower(trim($normalizedNumber));
        $candidate = sprintf('vn/%s/%s/%s', $cleanType, $cleanYear, $cleanNumber);
        $parsed = self::parseCanonicalUri($candidate);
        if ($parsed === null || !$parsed['isDocumentUri']) {
            throw new \InvalidArgumentException(sprintf('Invalid Canonical Document URI components: %s', $candidate));
        }

        return $parsed['docUri'];
    }

    /**
     * Construct and validate a structural node URI under a Canonical document URI.
     *
     * @param list<array{prefix: string, id: string}> $segments
     */
    public static function buildNodeUri(string $docUri, array $segments): string
    {
        $parsedDoc = self::parseCanonicalUri($docUri);
        if ($parsedDoc === null || !$parsedDoc['isDocumentUri']) {
            throw new \InvalidArgumentException(sprintf('Invalid Canonical Document URI: %s', $docUri));
        }
        if ($segments === []) {
            return $parsedDoc['docUri'];
        }

        $parts = [];
        foreach ($segments as $seg) {
            $prefix = strtolower(trim((string) ($seg['prefix'] ?? '')));
            $id = strtolower(trim((string) ($seg['id'] ?? '')));
            $parts[] = sprintf('%s-%s', $prefix, $id);
        }

        $candidate = $parsedDoc['docUri'] . '/' . implode('/', $parts);
        $parsed = self::parseCanonicalUri($candidate);
        if ($parsed === null) {
            throw new \InvalidArgumentException(sprintf('Invalid Canonical Node URI: %s', $candidate));
        }

        return $parsed['raw'];
    }

    /**
     * Report whether $docUri or $docNumber refers to a Vietnamese consolidated
     * legal document (Văn bản hợp nhất / VBHN).
     */
    public static function isConsolidatedLegalDocRef(?string $docUri = null, ?string $docNumber = null): bool
    {
        if ($docUri !== null) {
            $trimmedUri = trim($docUri);
            if ($trimmedUri !== '') {
                if (preg_match(self::VBHN_URI_PREFIX_PATTERN, $trimmedUri) === 1) {
                    return true;
                }
                $parsed = self::parseCanonicalUri($trimmedUri);
                if ($parsed !== null && $parsed['docType'] === 'vbhn') {
                    return true;
                }
            }
        }

        if ($docNumber !== null) {
            $trimmedNumber = trim($docNumber);
            if ($trimmedNumber !== '' && preg_match(self::VBHN_DOC_NUMBER_PATTERN, $trimmedNumber) === 1) {
                return true;
            }
        }

        return false;
    }

    /**
     * Validate a Supreme Court Precedent (Án lệ) slug: trimmed, 1..160 ASCII chars
     * matching lowercase kebab-case `^[a-z0-9]+(?:-[a-z0-9]+)*$`.
     */
    public static function isValidCaseLawSlug(string $slug): bool
    {
        $trimmed = trim($slug);
        $len = strlen($trimmed);
        if ($len < 1 || $len > 160) {
            return false;
        }

        return preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $trimmed) === 1;
    }

    /**
     * Validate a Curated Contract Template ID: trimmed, length 9..128, matching
     * `^curated:[a-z0-9]+(?:-[a-z0-9]+)*$`.
     */
    public static function isValidCuratedTemplateId(string $id): bool
    {
        $trimmed = trim($id);
        $len = strlen($trimmed);
        if ($len < 9 || $len > 128) {
            return false;
        }

        return preg_match('/^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/D', $trimmed) === 1;
    }

    /**
     * Validate an Official or Curated Legal Template ID:
     * `proc:<id>`, `app:<version_id>` (trimmed, length 5..200) OR `curated:<slug>` (trimmed, length 9..128).
     */
    public static function isValidTemplateId(string $id): bool
    {
        $trimmed = trim($id);
        if (self::isValidCuratedTemplateId($trimmed)) {
            return true;
        }
        $len = strlen($trimmed);
        if ($len < 5 || $len > 200) {
            return false;
        }

        return preg_match('/^(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}$/D', $trimmed) === 1;
    }

    /**
     * Validate a Curated Contract Template `.docx` download path: length <= 160,
     * matching `/v1/law/templates/curated:<slug>/docx` where `<slug>` is lowercase kebab-case.
     */
    public static function isValidDocxDownloadPath(string $path): bool
    {
        $len = strlen($path);
        if ($len === 0 || $len > 160) {
            return false;
        }

        return preg_match('/^\/v1\/law\/templates\/curated:[a-z0-9]+(?:-[a-z0-9]+)*\/docx$/D', $path) === 1;
    }

    /**
     * Validate and normalize an official Vietnamese government template download URL.
     * Requires HTTPS, max 2048 chars, no ASCII control characters or whitespace,
     * no username/password, default port (empty or 443), and hostname matching
     * `*.gov.vn`, `vbpl.vn`, or `quochoi.vn` ONLY. Returns null if invalid.
     */
    public static function sanitizeOfficialGovDownloadUrl(?string $raw): ?string
    {
        if ($raw === null) {
            return null;
        }
        if (preg_match('/[\x00-\x1F\x7F]/', $raw) === 1) {
            return null;
        }
        $trimmed = trim($raw, ' ');
        if ($trimmed === '' || strlen($trimmed) > 2048) {
            return null;
        }
        if (preg_match('/\s/u', $trimmed) !== 0) {
            return null;
        }

        $schemePos = strpos($trimmed, '://');
        if ($schemePos === false) {
            return null;
        }
        $scheme = strtolower(substr($trimmed, 0, $schemePos));
        if ($scheme !== 'https') {
            return null;
        }

        $afterScheme = substr($trimmed, $schemePos + 3);
        $sepPos = strcspn($afterScheme, '/?#');
        $authority = substr($afterScheme, 0, $sepPos);
        $rest = substr($afterScheme, $sepPos);

        if ($authority === '' || str_contains($authority, '@') || str_ends_with($authority, ':')) {
            return null;
        }

        $parsed = parse_url($trimmed);
        if (!is_array($parsed)) {
            return null;
        }
        if (isset($parsed['user']) || isset($parsed['pass'])) {
            return null;
        }

        $hostRaw = $authority;
        if (str_contains($authority, ':')) {
            $colonParts = explode(':', $authority);
            if (count($colonParts) !== 2 || $colonParts[1] !== '443') {
                return null;
            }
            $hostRaw = $colonParts[0];
        } elseif (isset($parsed['port']) && (int) $parsed['port'] !== 443) {
            return null;
        }

        $host = strtolower($hostRaw);
        if (!self::isAllowedOfficialGovHost($host)) {
            return null;
        }

        $normalized = 'https://' . $host . $rest;
        if (strlen($normalized) > 2048) {
            return null;
        }

        return $normalized;
    }

    private static function isAllowedOfficialGovHost(string $host): bool
    {
        if ($host === '' || strlen($host) > 253 || str_starts_with($host, '.') || str_ends_with($host, '.')) {
            return false;
        }
        $labels = explode('.', $host);
        if (count($labels) < 2) {
            return false;
        }
        foreach ($labels as $label) {
            if (preg_match('/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/D', $label) !== 1) {
                return false;
            }
        }
        if ($host === 'vbpl.vn' || str_ends_with($host, '.vbpl.vn')) {
            return true;
        }
        if ($host === 'quochoi.vn' || str_ends_with($host, '.quochoi.vn')) {
            return true;
        }
        if (str_ends_with($host, '.gov.vn') && strlen($host) > strlen('.gov.vn')) {
            return true;
        }

        return false;
    }

    /**
     * Trim and normalize a raw Vietnam HS code input (e.g. "8471.30.20" or " 8471 30 20 ")
     * into a canonical 2, 4, 6, or 8 ASCII-digit code. Returns null if invalid.
     *
     * Rejects empty strings, path traversal (".."), ASCII control characters, non-ASCII
     * characters (including Unicode digits), letters, slashes, or invalid digit lengths.
     */
    public static function normalizeHsCodeInput(string $raw): ?string
    {
        if ($raw === '' || str_contains($raw, '..')) {
            return null;
        }
        if (preg_match('/\A[0-9. \t]+\z/', $raw) !== 1) {
            return null;
        }
        $normalized = str_replace(['.', ' ', "\t"], '', $raw);
        if (preg_match('/\A(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})\z/', $normalized) !== 1) {
            return null;
        }

        return $normalized;
    }

    /**
     * Report whether $regime is one of the 16 canonical preferential FTA tariff regimes.
     */
    public static function isHsFtaRegime(string $regime): bool
    {
        return in_array($regime, Constants::HS_FTA_REGIMES, true);
    }

    /**
     * Report whether $code is a canonical 2, 4, 6, or 8 ASCII-digit HS code.
     */
    public static function isValidHsCode(string $code): bool
    {
        return preg_match('/\A(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})\z/', $code) === 1;
    }

    /**
     * Report whether $chapter is a canonical 2 ASCII-digit HS chapter (`^[0-9]{2}$`).
     */
    public static function isValidHsChapter(string $chapter): bool
    {
        return preg_match('/\A[0-9]{2}\z/', $chapter) === 1;
    }

    /**
     * Report whether $raw is a strict `https://` source URL (max 2048 bytes, valid host,
     * no ASCII control characters or whitespace, and no embedded credentials/userinfo).
     */
    public static function isSafeHsSourceUrl(?string $raw): bool
    {
        if ($raw === null || $raw === '' || strlen($raw) > 2048) {
            return false;
        }
        if (preg_match('/[\x00-\x1F\x7F]/', $raw) === 1) {
            return false;
        }
        $trimmed = trim($raw, ' ');
        if ($trimmed === '' || strlen($trimmed) > 2048) {
            return false;
        }
        if (preg_match('/\s/u', $trimmed) !== 0) {
            return false;
        }

        $schemePos = strpos($trimmed, '://');
        if ($schemePos === false) {
            return false;
        }
        $scheme = strtolower(substr($trimmed, 0, $schemePos));
        if ($scheme !== 'https') {
            return false;
        }

        $afterScheme = substr($trimmed, $schemePos + 3);
        $sepPos = strcspn($afterScheme, '/?#');
        $authority = substr($afterScheme, 0, $sepPos);
        if ($authority === '' || str_contains($authority, '@') || str_ends_with($authority, ':')) {
            return false;
        }

        $parsed = parse_url($trimmed);
        if (!is_array($parsed)) {
            return false;
        }
        if (isset($parsed['user']) || isset($parsed['pass'])) {
            return false;
        }
        $host = (string) ($parsed['host'] ?? '');
        if ($host === '') {
            return false;
        }
        if (isset($parsed['port'])) {
            $port = (int) $parsed['port'];
            if ($port < 1 || $port > 65535) {
                return false;
            }
        }

        return true;
    }

    /**
     * Validate a DVCQG administrative procedure code or slug: trimmed, 1..200 ASCII chars
     * matching `^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$` and rejecting `..`.
     */
    public static function isValidProcedureCodeOrSlug(string $raw): bool
    {
        $trimmed = trim($raw);
        $len = strlen($trimmed);
        if ($len < 1 || $len > 200) {
            return false;
        }
        if (str_contains($trimmed, '..')) {
            return false;
        }

        return preg_match('/\A[A-Za-z0-9][A-Za-z0-9._-]{0,199}\z/', $trimmed) === 1;
    }

    /**
     * Report whether $raw is a strict canonical DVCQG source URL starting with
     * `https://dichvucong.gov.vn/` (max 2048 bytes, no ASCII control characters or whitespace,
     * no embedded credentials/userinfo, and exact canonical host).
     */
    public static function isValidDvcqgSourceUrl(?string $raw): bool
    {
        if ($raw === null || $raw === '' || strlen($raw) > 2048) {
            return false;
        }
        if (preg_match('/[\x00-\x1F\x7F]/', $raw) === 1) {
            return false;
        }
        if (preg_match('/\s/u', $raw) !== 0) {
            return false;
        }
        if (!str_starts_with($raw, Constants::DVCQG_SOURCE_URL_PREFIX)) {
            return false;
        }
        $parsed = parse_url($raw);
        if (!is_array($parsed)) {
            return false;
        }
        if (isset($parsed['user']) || isset($parsed['pass']) || isset($parsed['port'])) {
            return false;
        }

        return ($parsed['scheme'] ?? '') === 'https' && ($parsed['host'] ?? '') === 'dichvucong.gov.vn';
    }
    }
}

if (!function_exists('Dos\\Law\\isValidCanonicalUri')) {
    function normalizeDocNumber(string $rawNumber): string
    {
        return Uri::normalizeDocNumber($rawNumber);
    }

    function parseCanonicalUri(string $uri): ?array
    {
        return Uri::parseCanonicalUri($uri);
    }

    function validateCanonicalUri(string $uri): void
    {
        Uri::validateCanonicalUri($uri);
    }

    function isValidCanonicalUri(string $uri): bool
    {
        return Uri::isValidCanonicalUri($uri);
    }

    function isValidDocumentUri(string $uri): bool
    {
        return Uri::isValidDocumentUri($uri);
    }

    function isValidNodeUri(string $uri): bool
    {
        return Uri::isValidNodeUri($uri);
    }

    function extractDocumentUri(string $uri): string
    {
        return Uri::extractDocumentUri($uri);
    }

    function buildDocumentUri(string $docType, int|string $year, string $normalizedNumber): string
    {
        return Uri::buildDocumentUri($docType, $year, $normalizedNumber);
    }

    /**
     * @param list<array{prefix: string, id: string}> $segments
     */
    function buildNodeUri(string $docUri, array $segments): string
    {
        return Uri::buildNodeUri($docUri, $segments);
    }

    function isConsolidatedLegalDocRef(?string $docUri = null, ?string $docNumber = null): bool
    {
        return Uri::isConsolidatedLegalDocRef($docUri, $docNumber);
    }

    function isValidCaseLawSlug(string $slug): bool
    {
        return Uri::isValidCaseLawSlug($slug);
    }

    function isValidCuratedTemplateId(string $id): bool
    {
        return Uri::isValidCuratedTemplateId($id);
    }

    function isValidTemplateId(string $id): bool
    {
        return Uri::isValidTemplateId($id);
    }

    function isValidDocxDownloadPath(string $path): bool
    {
        return Uri::isValidDocxDownloadPath($path);
    }

    function normalizeHsCodeInput(string $raw): ?string
    {
        return Uri::normalizeHsCodeInput($raw);
    }

    function isHsFtaRegime(string $regime): bool
    {
        return Uri::isHsFtaRegime($regime);
    }

    function isValidHsCode(string $code): bool
    {
        return Uri::isValidHsCode($code);
    }

    function isValidHsChapter(string $chapter): bool
    {
        return Uri::isValidHsChapter($chapter);
    }

    function isSafeHsSourceUrl(?string $raw): bool
    {
        return Uri::isSafeHsSourceUrl($raw);
    }

    function isValidProcedureCodeOrSlug(string $raw): bool
    {
        return Uri::isValidProcedureCodeOrSlug($raw);
    }

    function isValidDvcqgSourceUrl(?string $raw): bool
    {
        return Uri::isValidDvcqgSourceUrl($raw);
    }

    function sanitizeOfficialGovDownloadUrl(?string $raw): ?string
    {
        return Uri::sanitizeOfficialGovDownloadUrl($raw);
    }
}
