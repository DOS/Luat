import 'dart:async';
import 'dart:convert';
import 'dart:io';

/// Default unauthenticated Free-tier DOS Legal API base URL.
const String defaultDirectFreeBaseUrl = 'https://api.dos.ai/v1/law';

/// Canonical Vietnamese Supreme People's Court Precedent portal prefix.
const String anleSourceUrlPrefix = 'https://anle.toaan.gov.vn/';

/// Canonical Vietnamese National Public Service Portal (DVCQG) prefix.
const String dvcqgSourceUrlPrefix = 'https://dichvucong.gov.vn/';

/// Maximum length of trimmed catalog `q` search query.
const int catalogQueryMaxLength = 160;

/// Maximum length of trimmed HS Code search query.
const int hsCodeQueryMaxLength = 200;

/// Maximum length of trimmed TTHC Procedure search query.
const int procedureQueryMaxLength = 200;

/// Explicit EN/VI non-professional-advice disclaimers for HS customs & TTHC lookups.
const String hsCustomsDisclaimerEn =
    'Informational customs tariff & FTA estimate only — not a binding customs ruling '
    'or licensed customs broker advice. Verify HS classification, C/O '
    'rules of origin, and official tariff schedules before filing customs declarations.';
const String hsCustomsDisclaimerVi =
    'Thông tin ước tính thuế suất HS và ưu đãi FTA chỉ mang tính tham khảo, '
    'không phải thông báo xác định trước mã số hay tư vấn pháp lý/hải quan chính thức. '
    'Vui lòng đối chiếu Biểu thuế hiện hành và quy tắc xuất xứ C/O trước khi khai báo hải quan.';
const String tthcProcedureDisclaimerEn =
    'Informational administrative procedure (TTHC) summary only — not legal advice. '
    'Verify current dossier requirements, fees, and legal bases on '
    'https://dichvucong.gov.vn/ or with the competent Vietnamese authority.';
const String tthcProcedureDisclaimerVi =
    'Thông tin thủ tục hành chính (TTHC) chỉ mang tính tham khảo, không phải '
    'tư vấn pháp lý chính thức. Vui lòng đối chiếu thành phần hồ sơ, phí/lệ phí '
    'và căn cứ pháp lý mới nhất tại https://dichvucong.gov.vn/ hoặc cơ quan có thẩm quyền.';

/// Supported HS tariff regimes (MFN, NORMAL, EXPORT, VAT, SCT, and 16 Vietnam FTAs).
const Set<String> hsTariffRegimes = <String>{
  'MFN',
  'NORMAL',
  'EXPORT',
  'VAT',
  'SCT',
  'ATIGA',
  'ACFTA',
  'AJCEP',
  'VJEPA',
  'AKFTA',
  'AANZFTA',
  'AIFTA',
  'VKFTA',
  'VCFTA',
  'VN_EAEU',
  'CPTPP',
  'EVFTA',
  'UKVFTA',
  'RCEP',
  'AHKFTA',
  'VIFTA',
};

const Set<int> hsCodeLevels = <int>{2, 4, 6, 8};
const Set<String> hsTariffCurrencies = <String>{'VND', 'USD'};
const Set<String> procedureLevels = <String>{'ministry', 'province', 'ward'};

/// Maximum length of trimmed full-text legal search query.
const int searchQueryMaxLength = 500;

/// Maximum HTTP response payload size read into mobile memory (2 MiB).
const int defaultMaxResponseBytes = 2 * 1024 * 1024;

/// Editorial badge for consolidated Vietnamese legal documents (Văn bản hợp nhất).
const String vbhnEditorialBadge =
    'VBHN — Văn bản hợp nhất (tham khảo biên tập, không phải văn bản quy phạm pháp luật gốc)';

/// Default warning surfaced when the catalog endpoint responds in degraded mode.
const String degradedCatalogWarning =
    'Catalog is operating in degraded fallback mode; results are not cached.';

/// Canonical Vietnamese legal document types supported by DOS Legal API.
const Set<String> legalDocTypes = <String>{
  'hp',
  'bl',
  'luat',
  'nq',
  'pl',
  'l',
  'nd',
  'qd',
  'tt',
  'ttlt',
  'ct',
  'vbhn',
  'cv',
  'tb',
  'khac',
};

const Map<String, int> _segmentDepth = <String, int>{
  'part': 1,
  'ch': 2,
  'sec': 3,
  'art': 4,
  'cl': 5,
  'pt': 6,
  'app': 1,
};

const Map<String, String> _segmentToNodeType = <String, String>{
  'part': 'chapter',
  'ch': 'chapter',
  'sec': 'section',
  'art': 'article',
  'cl': 'clause',
  'pt': 'point',
  'app': 'appendix',
};

const Set<String> _strictLoopbackHosts = <String>{
  'localhost',
  '127.0.0.1',
  '::1',
};

final RegExp _yearPattern = RegExp(r'^(19\d{2}|20\d{2}|21\d{2})$');
final RegExp _docNumberSlugPattern =
    RegExp(r'^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$');
final RegExp _nodeSegmentPattern =
    RegExp(r'^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$');
final RegExp _consolidatedUriPrefixPattern =
    RegExp(r'^vn/vbhn/', caseSensitive: false);
final RegExp _consolidatedDocNumberPattern =
    RegExp(r'(?:^|[/\s-])vbhn(?:[/\s-]|$)', caseSensitive: false);
final RegExp _isoDatePattern = RegExp(r'^(\d{4})-(\d{2})-(\d{2})$');
final RegExp _curatedTemplateIdPattern =
    RegExp(r'^curated:[a-z0-9]+(?:-[a-z0-9]+)*$');
final RegExp _templateIdPattern = RegExp(
  r'^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$',
);
final RegExp _docxExportPathPattern = RegExp(
  r'^/(?:v1|api)/law/templates/curated:[a-z0-9]+(?:-[a-z0-9]+)*/docx$',
);
final RegExp _asciiControlPattern = RegExp(r'[\x00-\x1F\x7F]');
final RegExp _whitespacePattern = RegExp(r'\s');
final RegExp _dosSecretKeyPattern =
    RegExp(r'dos_sk_[A-Za-z0-9._-]*', caseSensitive: false);
final RegExp _bearerSecretPattern =
    RegExp(r'Bearer\s+[A-Za-z0-9._~+/=-]+', caseSensitive: false);
final RegExp _headerSecretPattern = RegExp(
  r'(authorization|x-api-key)\s*:\s*[^\s,;]+',
  caseSensitive: false,
);
final RegExp _hsCodeRawAllowedPattern = RegExp(r'^[0-9. ]+$');
final RegExp _hsCodeNormalizedPattern =
    RegExp(r'^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$');
final RegExp _hsChapterPattern = RegExp(r'^[0-9]{2}$');
final RegExp _procedureCodeOrSlugPattern =
    RegExp(r'^(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$');
final RegExp _onlyDotsPattern = RegExp(r'^\.+$');
final RegExp _officialLegalHostnamePattern = RegExp(
  r'^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:gov\.vn|vbpl\.vn|quochoi\.vn)$|^(?:vbpl\.vn|quochoi\.vn|api\.dos\.ai)$',
);

/// Operating mode for [DosLawMobileClient].
enum LawClientMode {
  /// Routes requests through your own backend-for-frontend (`/api/law/*`)
  /// using a short-lived user session token. Required for Paid DOS Legal API
  /// capabilities so commercial API keys never ship inside mobile binaries.
  bff,

  /// Calls unauthenticated Free-tier DOS Legal API endpoints directly
  /// (`https://api.dos.ai/v1/law/*`) without sending any `Authorization` header.
  directFree,
}

/// Thrown when a mobile security invariant is violated (e.g. attempting to
/// embed a `dos_sk_` commercial API key in a mobile binary, or using an
/// insecure non-loopback `http://` base URL).
final class MobileSecurityException implements Exception {
  MobileSecurityException(String message) : message = redactSecrets(message);

  final String message;

  @override
  String toString() => 'MobileSecurityException: $message';
}

/// Thrown when the DOS Legal API or BFF returns a non-2xx HTTP status or
/// unreadable response payload.
final class DosLawApiException implements Exception {
  DosLawApiException({
    required this.statusCode,
    required String code,
    required String message,
    this.retryAfterSeconds,
    Iterable<String> extraSecrets = const <String>[],
  })  : code = redactSecrets(code, extraSecrets: extraSecrets),
        message = redactSecrets(message, extraSecrets: extraSecrets);

  final int statusCode;
  final String code;
  final String message;
  final int? retryAfterSeconds;

  @override
  String toString() => 'DosLawApiException($statusCode, $code): $message';
}

/// Redacts commercial DOS API keys, Bearer tokens, auth headers, and any
/// caller-supplied secret strings before surfacing errors or logs on mobile.
String redactSecrets(
  String input, {
  Iterable<String> extraSecrets = const <String>[],
}) {
  var sanitized = input
      .replaceAll(_dosSecretKeyPattern, '[REDACTED_DOS_KEY]')
      .replaceAll(_bearerSecretPattern, 'Bearer [REDACTED]')
      .replaceAllMapped(
        _headerSecretPattern,
        (Match match) => '${match.group(1)}: [REDACTED]',
      );

  for (final secret in extraSecrets) {
    final trimmed = secret.trim();
    if (trimmed.length >= 4) {
      sanitized = sanitized.replaceAll(trimmed, '[REDACTED]');
    }
  }
  return sanitized;
}

/// Rejects any `dos_sk_` commercial API key on mobile devices.
///
/// Mobile APK/IPA bundles can be decompiled or intercepted; commercial DOS API
/// keys must live only on your server-side BFF.
void assertNoMobileApiKey(String? value, {String fieldName = 'token'}) {
  if (value == null) {
    return;
  }
  final trimmed = value.trim();
  if (trimmed.isEmpty) {
    return;
  }
  final lower = trimmed.toLowerCase();
  if (lower.startsWith('dos_sk_') || _dosSecretKeyPattern.hasMatch(trimmed)) {
    throw MobileSecurityException(
      'Forbidden commercial DOS API key detected in "$fieldName". '
      'Mobile APK/IPA binaries must NEVER embed commercial API keys; '
      'route Paid calls through a server BFF with short-lived session tokens.',
    );
  }
}

/// Validates that [rawUrl] uses `https://` OR a strict literal loopback
/// `http://` host (`127.0.0.1`, `localhost`, or `[::1]`) with zero DNS lookup.
Uri validateMobileBaseUrl(String rawUrl) {
  final trimmed = rawUrl.trim();
  if (trimmed.isEmpty ||
      _asciiControlPattern.hasMatch(trimmed) ||
      _whitespacePattern.hasMatch(trimmed)) {
    throw MobileSecurityException('Base URL must be a non-empty valid URL.');
  }

  assertNoMobileApiKey(trimmed, fieldName: 'baseUrl');

  final parsed = Uri.tryParse(trimmed);
  if (parsed == null || !parsed.hasScheme || parsed.host.isEmpty) {
    throw MobileSecurityException(
      'Base URL must include a valid scheme and host.',
    );
  }
  if (parsed.userInfo.isNotEmpty) {
    throw MobileSecurityException(
      'Base URL must not contain embedded userinfo credentials.',
    );
  }
  if (parsed.hasQuery || parsed.hasFragment) {
    throw MobileSecurityException(
      'Base URL must not contain query parameters or fragments.',
    );
  }

  final scheme = parsed.scheme.toLowerCase();
  final host = parsed.host.toLowerCase();

  if (scheme == 'https') {
    // Valid encrypted transport.
  } else if (scheme == 'http') {
    // Strict literal/IP loopback check — zero DNS resolution, rejects
    // `localhost.evil.com`, `127.0.0.1.evil.com`, `0.0.0.0`, and LAN IPs.
    if (!_strictLoopbackHosts.contains(host)) {
      throw MobileSecurityException(
        'Insecure http:// base URL is allowed only for strict loopback hosts '
        '(127.0.0.1, localhost, ::1); got host "$host". Use https:// instead.',
      );
    }
  } else {
    throw MobileSecurityException(
      'Unsupported base URL scheme "$scheme". Only https:// (or loopback http://) is allowed.',
    );
  }

  final cleanPath = parsed.path.replaceFirst(RegExp(r'/+$'), '');
  return parsed.replace(path: cleanPath);
}

/// Validates an ISO-8601 `YYYY-MM-DD` calendar date string.
bool isValidIsoDate(String value) {
  final match = _isoDatePattern.firstMatch(value.trim());
  if (match == null) {
    return false;
  }
  final year = int.tryParse(match.group(1)!);
  final month = int.tryParse(match.group(2)!);
  final day = int.tryParse(match.group(3)!);
  if (year == null || month == null || day == null) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  final dt = DateTime.utc(year, month, day);
  return dt.year == year && dt.month == month && dt.day == day;
}

/// Parsed representation of a canonical Vietnamese ELI/AKN legal URI.
final class ParsedCanonicalUri {
  const ParsedCanonicalUri({
    required this.raw,
    required this.docType,
    required this.year,
    required this.normalizedNumber,
    required this.docUri,
    required this.nodeType,
    required this.isDocumentUri,
  });

  final String raw;
  final String docType;
  final int year;
  final String normalizedNumber;
  final String docUri;
  final String nodeType;
  final bool isDocumentUri;
}

/// Parses a canonical Vietnamese ELI/AKN legal URI (e.g.
/// `vn/nd/2020/123-nd-cp` or `vn/bl/2019/45-2019-qh14/art-35`).
/// Returns `null` if invalid.
ParsedCanonicalUri? parseCanonicalUri(String uri) {
  if (uri.length < 8 || uri.length > 256) {
    return null;
  }
  if (uri != uri.trim() ||
      uri.contains('..') ||
      uri.contains('//') ||
      uri.contains(r'\')) {
    return null;
  }

  final parts = uri.split('/');
  if (parts.length < 4) {
    return null;
  }

  final country = parts[0];
  final docType = parts[1];
  final rawYear = parts[2];
  final normalizedNumber = parts[3];

  if (country != 'vn' ||
      !legalDocTypes.contains(docType) ||
      !_yearPattern.hasMatch(rawYear) ||
      !_docNumberSlugPattern.hasMatch(normalizedNumber)) {
    return null;
  }

  var lastDepth = 0;
  String? lastPrefix;
  for (var i = 4; i < parts.length; i++) {
    final segMatch = _nodeSegmentPattern.firstMatch(parts[i]);
    if (segMatch == null) {
      return null;
    }
    final prefix = segMatch.group(1)!;
    final depth = _segmentDepth[prefix]!;
    if (depth <= lastDepth) {
      return null;
    }
    lastDepth = depth;
    lastPrefix = prefix;
  }

  final docUri = 'vn/$docType/$rawYear/$normalizedNumber';
  final nodeType =
      lastPrefix != null ? _segmentToNodeType[lastPrefix]! : 'document';

  return ParsedCanonicalUri(
    raw: uri,
    docType: docType,
    year: int.parse(rawYear),
    normalizedNumber: normalizedNumber,
    docUri: docUri,
    nodeType: nodeType,
    isDocumentUri: parts.length == 4,
  );
}

/// Returns `true` when [uri] is a valid canonical Vietnamese ELI/AKN URI.
bool isValidCanonicalUri(String uri) => parseCanonicalUri(uri) != null;

/// Returns `true` when the legal document URI or document number identifies a
/// consolidated editorial document (Văn bản hợp nhất — VBHN).
bool isConsolidatedLegalDocRef({String? docUri, String? docNumber}) {
  final trimmedUri = docUri?.trim() ?? '';
  if (trimmedUri.isNotEmpty) {
    if (_consolidatedUriPrefixPattern.hasMatch(trimmedUri)) {
      return true;
    }
    if (parseCanonicalUri(trimmedUri)?.docType == 'vbhn') {
      return true;
    }
  }

  final trimmedNumber = docNumber?.trim() ?? '';
  if (trimmedNumber.isNotEmpty) {
    return _consolidatedDocNumberPattern.hasMatch(trimmedNumber);
  }
  return false;
}

/// Validates that [rawUrl] is an official Supreme People's Court Precedent
/// portal URL under `https://anle.toaan.gov.vn/`.
bool isAllowedAnlePortalUrl(String? rawUrl) {
  if (rawUrl == null) {
    return false;
  }
  final trimmed = rawUrl.trim();
  if (trimmed.isEmpty ||
      trimmed.length > 2048 ||
      _asciiControlPattern.hasMatch(trimmed) ||
      _whitespacePattern.hasMatch(trimmed) ||
      !trimmed.startsWith(anleSourceUrlPrefix)) {
    return false;
  }
  final parsed = Uri.tryParse(trimmed);
  if (parsed == null) {
    return false;
  }
  if (parsed.scheme.toLowerCase() != 'https' ||
      parsed.host.toLowerCase() != 'anle.toaan.gov.vn' ||
      parsed.userInfo.isNotEmpty) {
    return false;
  }
  if (parsed.hasPort && parsed.port != 443) {
    return false;
  }
  return true;
}

/// Validates and parses an official Án lệ TANDTC portal URL, throwing
/// [MobileSecurityException] if the URL is outside `https://anle.toaan.gov.vn/`.
Uri validateAnlePortalUrl(String rawUrl) {
  if (!isAllowedAnlePortalUrl(rawUrl)) {
    throw MobileSecurityException(
      'Untrusted Án lệ portal URL rejected. Only $anleSourceUrlPrefix URLs are permitted.',
    );
  }
  return Uri.parse(rawUrl.trim());
}

/// Normalizes a 2-, 4-, 6-, or 8-digit ASCII HS code (stripping `.` or space
/// separators). Returns `null` if invalid.
String? normalizeHsCodeInput(String raw) {
  if (_asciiControlPattern.hasMatch(raw)) {
    return null;
  }
  final trimmed = raw.trim();
  if (trimmed.isEmpty ||
      trimmed.length > 24 ||
      trimmed.contains('..') ||
      !_hsCodeRawAllowedPattern.hasMatch(trimmed)) {
    return null;
  }
  final digits = trimmed.replaceAll(RegExp(r'[. ]+'), '');
  if (!_hsCodeNormalizedPattern.hasMatch(digits)) {
    return null;
  }
  return digits;
}

/// Returns `true` when [raw] is a valid 2-, 4-, 6-, or 8-digit HS code.
bool isValidHsCode(String raw) => normalizeHsCodeInput(raw) != null;

/// Returns `true` when [raw] is a 2-digit ASCII HS chapter (`00`..`99`).
bool isValidHsChapter(String raw) {
  if (_asciiControlPattern.hasMatch(raw)) {
    return false;
  }
  return _hsChapterPattern.hasMatch(raw.trim());
}

/// Returns `true` when [raw] is a valid TTHC procedure code or slug
/// (`1..200` ASCII `[A-Za-z0-9._-]`, rejecting `..`, slashes, and control chars).
bool isValidProcedureCodeOrSlug(String raw) {
  if (_asciiControlPattern.hasMatch(raw)) {
    return false;
  }
  final trimmed = raw.trim();
  if (trimmed.isEmpty ||
      trimmed.length > 200 ||
      trimmed == '.' ||
      trimmed == '..' ||
      trimmed.contains('..') ||
      _onlyDotsPattern.hasMatch(trimmed)) {
    return false;
  }
  return _procedureCodeOrSlugPattern.hasMatch(trimmed);
}

/// Validates that [rawUrl] is an official National Public Service Portal (DVCQG)
/// URL strictly under `https://dichvucong.gov.vn/`.
bool isAllowedDvcqgPortalUrl(String? rawUrl) {
  if (rawUrl == null) {
    return false;
  }
  final trimmed = rawUrl.trim();
  if (trimmed.isEmpty ||
      trimmed.length > 2048 ||
      _asciiControlPattern.hasMatch(trimmed) ||
      _whitespacePattern.hasMatch(trimmed) ||
      !trimmed.startsWith(dvcqgSourceUrlPrefix)) {
    return false;
  }
  final parsed = Uri.tryParse(trimmed);
  if (parsed == null) {
    return false;
  }
  if (parsed.scheme.toLowerCase() != 'https' ||
      parsed.host.toLowerCase() != 'dichvucong.gov.vn' ||
      parsed.userInfo.isNotEmpty) {
    return false;
  }
  if (parsed.hasPort && parsed.port != 443) {
    return false;
  }
  return true;
}

/// Validates and parses an official DVCQG portal URL, throwing
/// [MobileSecurityException] if the URL is outside `https://dichvucong.gov.vn/`.
Uri validateDvcqgPortalUrl(String rawUrl) {
  if (!isAllowedDvcqgPortalUrl(rawUrl)) {
    throw MobileSecurityException(
      'Untrusted DVCQG portal URL rejected. Only $dvcqgSourceUrlPrefix URLs are permitted.',
    );
  }
  return Uri.parse(rawUrl.trim());
}

/// Validates an official Vietnamese legal `https://` source URL (`*.gov.vn`,
/// `vbpl.vn`, `quochoi.vn`, `api.dos.ai`) on default port 443 with no credentials,
/// control chars, or whitespace.
bool isSafeHttpsSourceUrl(String? rawUrl) {
  if (rawUrl == null) {
    return false;
  }
  final trimmed = rawUrl.trim();
  if (trimmed.isEmpty ||
      trimmed.length > 2048 ||
      _asciiControlPattern.hasMatch(trimmed) ||
      _whitespacePattern.hasMatch(trimmed)) {
    return false;
  }
  final parsed = Uri.tryParse(trimmed);
  if (parsed == null ||
      parsed.scheme.toLowerCase() != 'https' ||
      parsed.host.isEmpty ||
      parsed.userInfo.isNotEmpty ||
      (parsed.hasPort && parsed.port != 443)) {
    return false;
  }
  return _officialLegalHostnamePattern.hasMatch(parsed.host.toLowerCase());
}

/// Returns `true` when [id] is a valid `curated:*` template identifier.
bool isValidCuratedTemplateId(String id) {
  if (_asciiControlPattern.hasMatch(id)) {
    return false;
  }
  final trimmed = id.trim();
  return trimmed.length >= 9 &&
      trimmed.length <= 128 &&
      _curatedTemplateIdPattern.hasMatch(trimmed);
}

/// Returns `true` when [id] is a valid `curated:*`, `proc:*`, or `app:*`
/// template identifier.
bool isValidTemplateId(String id) {
  if (_asciiControlPattern.hasMatch(id)) {
    return false;
  }
  final trimmed = id.trim();
  if (trimmed.startsWith('curated:')) {
    return isValidCuratedTemplateId(trimmed);
  }
  return trimmed.length >= 5 &&
      trimmed.length <= 200 &&
      _templateIdPattern.hasMatch(trimmed);
}

/// Validates a `.docx` template export path or URL.
///
/// Accepts canonical relative paths (`/v1/law/templates/curated:<slug>/docx` or
/// `/api/law/templates/curated:<slug>/docx`) or absolute URLs matching
/// [allowedBaseUri] (or `https://api.dos.ai`) with a canonical `.docx` path.
bool isValidDocxExportUrl(String? rawUrl, {Uri? allowedBaseUri}) {
  if (rawUrl == null) {
    return false;
  }
  final trimmed = rawUrl.trim();
  if (trimmed.isEmpty ||
      trimmed.length > 512 ||
      _asciiControlPattern.hasMatch(trimmed) ||
      _whitespacePattern.hasMatch(trimmed) ||
      trimmed.contains('..') ||
      trimmed.contains(r'\')) {
    return false;
  }

  if (trimmed.startsWith('/')) {
    return _docxExportPathPattern.hasMatch(trimmed);
  }

  final parsed = Uri.tryParse(trimmed);
  if (parsed == null ||
      !parsed.hasScheme ||
      parsed.host.isEmpty ||
      parsed.userInfo.isNotEmpty ||
      parsed.hasQuery ||
      parsed.hasFragment) {
    return false;
  }

  if (!_docxExportPathPattern.hasMatch(parsed.path)) {
    return false;
  }

  final scheme = parsed.scheme.toLowerCase();
  final host = parsed.host.toLowerCase();

  if (allowedBaseUri != null) {
    final sameScheme = scheme == allowedBaseUri.scheme.toLowerCase();
    final sameHost = host == allowedBaseUri.host.toLowerCase();
    final samePort = _effectivePort(parsed) == _effectivePort(allowedBaseUri);
    if (sameScheme && sameHost && samePort) {
      return true;
    }
  }

  return scheme == 'https' &&
      host == 'api.dos.ai' &&
      (!parsed.hasPort || parsed.port == 443);
}

int _effectivePort(Uri uri) {
  if (uri.hasPort) {
    return uri.port;
  }
  return uri.scheme.toLowerCase() == 'https' ? 443 : 80;
}

bool _hasNoStoreDirective(String? cacheControlHeader) {
  if (cacheControlHeader == null || cacheControlHeader.trim().isEmpty) {
    return false;
  }
  final directives = cacheControlHeader.toLowerCase().split(',');
  for (final rawDirective in directives) {
    final token = rawDirective.trim().split('=').first.trim();
    if (token == 'no-store') {
      return true;
    }
  }
  return false;
}

final class _CacheEntry<V> {
  const _CacheEntry(this.value, this.expiresAt);

  final V value;
  final DateTime expiresAt;
}

/// Bounded in-memory LRU+TTL cache that refuses to cache `degraded == true`
/// payloads or HTTP responses with `Cache-Control: no-store`.
final class BoundedTtlCache<V> {
  BoundedTtlCache({
    this.maxEntries = 64,
    this.ttl = const Duration(minutes: 5),
    DateTime Function()? clock,
  }) : _clock = clock ?? DateTime.now {
    if (maxEntries < 1) {
      throw ArgumentError.value(maxEntries, 'maxEntries', 'Must be >= 1.');
    }
    if (ttl <= Duration.zero) {
      throw ArgumentError.value(ttl, 'ttl', 'Must be > Duration.zero.');
    }
  }

  final int maxEntries;
  final Duration ttl;
  final DateTime Function() _clock;
  final Map<String, _CacheEntry<V>> _entries = <String, _CacheEntry<V>>{};

  int get length => _entries.length;

  V? get(String key) {
    final entry = _entries.remove(key);
    if (entry == null) {
      return null;
    }
    if (!_clock().isBefore(entry.expiresAt)) {
      return null;
    }
    // Re-insert to maintain LRU recency order.
    _entries[key] = entry;
    return entry.value;
  }

  /// Stores [value] unless [isDegraded] is `true` or [cacheControlHeader]
  /// contains `no-store`. Returns `true` if cached, `false` if bypassed.
  bool put(
    String key,
    V value, {
    required bool isDegraded,
    String? cacheControlHeader,
  }) {
    if (isDegraded || _hasNoStoreDirective(cacheControlHeader)) {
      _entries.remove(key);
      return false;
    }
    final now = _clock();
    _entries.remove(key);
    while (_entries.length >= maxEntries) {
      _entries.remove(_entries.keys.first);
    }
    _entries[key] = _CacheEntry<V>(value, now.add(ttl));
    return true;
  }

  void clear() => _entries.clear();
}

/// Configuration for [DosLawMobileClient].
final class DosLawMobileClientConfig {
  DosLawMobileClientConfig({
    this.mode = LawClientMode.bff,
    String? baseUrl,
    this.sessionTokenProvider,
    String? apiKey,
    Map<String, String> defaultHeaders = const <String, String>{},
    this.timeout = const Duration(seconds: 15),
    this.cacheMaxEntries = 64,
    this.cacheTtl = const Duration(minutes: 5),
    this.maxResponseBytes = defaultMaxResponseBytes,
    this.clock,
  })  : baseUrl = _resolveBaseUrl(mode, baseUrl),
        defaultHeaders = Map<String, String>.unmodifiable(defaultHeaders) {
    if (apiKey != null && apiKey.trim().isNotEmpty) {
      assertNoMobileApiKey(apiKey, fieldName: 'apiKey');
      throw MobileSecurityException(
        'Do not pass a hardcoded apiKey to DosLawMobileClientConfig. '
        'Use LawClientMode.bff with sessionTokenProvider or LawClientMode.directFree.',
      );
    }
    for (final entry in this.defaultHeaders.entries) {
      assertNoMobileApiKey(entry.value, fieldName: 'defaultHeaders[${entry.key}]');
      final lowerHeader = entry.key.trim().toLowerCase();
      if (lowerHeader == 'x-api-key' ||
          lowerHeader == 'authorization' ||
          lowerHeader == 'proxy-authorization' ||
          lowerHeader == 'cookie') {
        throw MobileSecurityException(
          'Header "$lowerHeader" is forbidden in defaultHeaders. '
          'Use LawClientMode.bff with sessionTokenProvider for user sessions.',
        );
      }
    }
    if (timeout <= Duration.zero) {
      throw ArgumentError.value(timeout, 'timeout', 'Must be > Duration.zero.');
    }
    if (cacheMaxEntries < 1) {
      throw ArgumentError.value(
        cacheMaxEntries,
        'cacheMaxEntries',
        'Must be >= 1.',
      );
    }
    if (cacheTtl <= Duration.zero) {
      throw ArgumentError.value(
        cacheTtl,
        'cacheTtl',
        'Must be > Duration.zero.',
      );
    }
    if (maxResponseBytes < 1024) {
      throw ArgumentError.value(
        maxResponseBytes,
        'maxResponseBytes',
        'Must be >= 1024.',
      );
    }
    validateMobileBaseUrl(this.baseUrl);
  }

  /// Convenience factory for BFF mode (`/api/law/*`).
  factory DosLawMobileClientConfig.bff({
    required String baseUrl,
    FutureOr<String?> Function()? sessionTokenProvider,
    Map<String, String> defaultHeaders = const <String, String>{},
    Duration timeout = const Duration(seconds: 15),
    int cacheMaxEntries = 64,
    Duration cacheTtl = const Duration(minutes: 5),
    DateTime Function()? clock,
  }) {
    return DosLawMobileClientConfig(
      mode: LawClientMode.bff,
      baseUrl: baseUrl,
      sessionTokenProvider: sessionTokenProvider,
      defaultHeaders: defaultHeaders,
      timeout: timeout,
      cacheMaxEntries: cacheMaxEntries,
      cacheTtl: cacheTtl,
      clock: clock,
    );
  }

  /// Convenience factory for unauthenticated Free-tier mode
  /// (`https://api.dos.ai/v1/law/*`).
  factory DosLawMobileClientConfig.directFree({
    String baseUrl = defaultDirectFreeBaseUrl,
    Map<String, String> defaultHeaders = const <String, String>{},
    Duration timeout = const Duration(seconds: 15),
    int cacheMaxEntries = 64,
    Duration cacheTtl = const Duration(minutes: 5),
    DateTime Function()? clock,
  }) {
    return DosLawMobileClientConfig(
      mode: LawClientMode.directFree,
      baseUrl: baseUrl,
      defaultHeaders: defaultHeaders,
      timeout: timeout,
      cacheMaxEntries: cacheMaxEntries,
      cacheTtl: cacheTtl,
      clock: clock,
    );
  }

  final LawClientMode mode;
  final String baseUrl;
  final FutureOr<String?> Function()? sessionTokenProvider;
  final Map<String, String> defaultHeaders;
  final Duration timeout;
  final int cacheMaxEntries;
  final Duration cacheTtl;
  final int maxResponseBytes;
  final DateTime Function()? clock;

  static String _resolveBaseUrl(LawClientMode mode, String? rawBaseUrl) {
    final trimmed = rawBaseUrl?.trim() ?? '';
    if (trimmed.isNotEmpty) {
      return trimmed;
    }
    if (mode == LawClientMode.directFree) {
      return defaultDirectFreeBaseUrl;
    }
    throw MobileSecurityException(
      'baseUrl is required when mode is LawClientMode.bff (e.g. https://your-app.example.com/api/law).',
    );
  }
}

/// Citation item returned inside an [EvidencePack].
final class LegalCitation {
  const LegalCitation({
    required this.nodeUri,
    required this.docNumber,
    required this.title,
    required this.excerpt,
    required this.effectiveStatus,
    required this.score,
    required this.isConsolidatedVbhn,
    required this.editorialBadge,
  });

  factory LegalCitation.fromJson(Map<String, Object?> json) {
    final nodeUri = _asString(json['node_uri']) ?? _asString(json['doc_uri']) ?? '';
    final docNumber = _asString(json['doc_number']) ?? '';
    final isVbhn = (json['is_consolidated_vbhn'] == true) ||
        isConsolidatedLegalDocRef(docUri: nodeUri, docNumber: docNumber);
    return LegalCitation(
      nodeUri: nodeUri,
      docNumber: docNumber,
      title: _asString(json['title']) ?? '',
      excerpt: _asString(json['excerpt']) ?? _asString(json['text']) ?? '',
      effectiveStatus: _asString(json['effectiveness_at_date']) ??
          _asString(json['effective_status']) ??
          _asString(json['status']) ??
          'unknown',
      score: _asDouble(json['score']),
      isConsolidatedVbhn: isVbhn,
      editorialBadge: isVbhn
          ? (_asString(json['editorial_badge']) ?? vbhnEditorialBadge)
          : null,
    );
  }

  final String nodeUri;
  final String docNumber;
  final String title;
  final String excerpt;
  final String effectiveStatus;
  final double? score;
  final bool isConsolidatedVbhn;
  final String? editorialBadge;
}

/// Response payload for [DosLawMobileClient.searchLaws].
final class EvidencePack {
  const EvidencePack({
    required this.query,
    required this.asOfDate,
    required this.total,
    required this.evidence,
    this.fromCache = false,
  });

  factory EvidencePack.fromJson(
    Map<String, Object?> json, {
    required String fallbackQuery,
  }) {
    final rawEvidence = _asObjectList(json['evidence']);
    final items = rawEvidence
        .map(LegalCitation.fromJson)
        .toList(growable: false);
    return EvidencePack(
      query: _asString(json['query']) ?? fallbackQuery,
      asOfDate:
          _asString(json['query_as_of_date']) ?? _asString(json['as_of_date']),
      total: _asInt(json['total']) ?? items.length,
      evidence: items,
    );
  }

  final String query;
  final String? asOfDate;
  final int total;
  final List<LegalCitation> evidence;
  final bool fromCache;

  EvidencePack copyWith({bool? fromCache}) {
    return EvidencePack(
      query: query,
      asOfDate: asOfDate,
      total: total,
      evidence: evidence,
      fromCache: fromCache ?? this.fromCache,
    );
  }
}

/// Catalog document item returned by [DosLawMobileClient.browseCatalog].
final class CatalogItem {
  const CatalogItem({
    required this.docUri,
    required this.docNumber,
    required this.title,
    required this.docType,
    required this.issuer,
    required this.status,
    required this.effectiveDate,
    required this.isConsolidatedVbhn,
    required this.editorialBadge,
  });

  factory CatalogItem.fromJson(Map<String, Object?> json) {
    final docUri = _asString(json['doc_uri']) ?? '';
    final docNumber = _asString(json['doc_number']) ?? '';
    final isVbhn = (json['is_consolidated_vbhn'] == true) ||
        isConsolidatedLegalDocRef(docUri: docUri, docNumber: docNumber);
    return CatalogItem(
      docUri: docUri,
      docNumber: docNumber,
      title: _asString(json['title']) ?? '',
      docType: _asString(json['doc_type']) ?? '',
      issuer: _asString(json['issuer']),
      status: _asString(json['effectiveness_status']) ??
          _asString(json['status']) ??
          'unknown',
      effectiveDate: _asString(json['effective_date']),
      isConsolidatedVbhn: isVbhn,
      editorialBadge: isVbhn
          ? (_asString(json['editorial_badge']) ?? vbhnEditorialBadge)
          : null,
    );
  }

  final String docUri;
  final String docNumber;
  final String title;
  final String docType;
  final String? issuer;
  final String status;
  final String? effectiveDate;
  final bool isConsolidatedVbhn;
  final String? editorialBadge;
}

/// Response payload for [DosLawMobileClient.browseCatalog].
final class CatalogBrowseResult {
  const CatalogBrowseResult({
    required this.items,
    required this.page,
    required this.limit,
    required this.total,
    required this.degraded,
    required this.warning,
    this.fromCache = false,
  });

  factory CatalogBrowseResult.fromJson(Map<String, Object?> json) {
    final items = _asObjectList(json['items'])
        .map(CatalogItem.fromJson)
        .toList(growable: false);
    final pagination = _asJsonMap(json['pagination']);
    final degraded = json['degraded'] == true;
    final upstreamWarning = _asString(json['warning']);
    return CatalogBrowseResult(
      items: items,
      page: _asInt(pagination?['page']) ?? _asInt(json['page']) ?? 1,
      limit: _asInt(pagination?['limit']) ??
          _asInt(json['limit']) ??
          items.length,
      total: _asInt(pagination?['total_items']) ??
          _asInt(pagination?['total']) ??
          _asInt(json['total']) ??
          items.length,
      degraded: degraded,
      warning: degraded
          ? (upstreamWarning ?? degradedCatalogWarning)
          : upstreamWarning,
    );
  }

  final List<CatalogItem> items;
  final int page;
  final int limit;
  final int total;
  final bool degraded;
  final String? warning;
  final bool fromCache;

  CatalogBrowseResult copyWith({bool? fromCache}) {
    return CatalogBrowseResult(
      items: items,
      page: page,
      limit: limit,
      total: total,
      degraded: degraded,
      warning: warning,
      fromCache: fromCache ?? this.fromCache,
    );
  }
}

/// Response payload for [DosLawMobileClient.checkEffectiveness].
final class EffectivenessResult {
  const EffectivenessResult({
    required this.uri,
    required this.docNumber,
    required this.asOfDate,
    required this.status,
    required this.effectiveFrom,
    required this.effectiveTo,
    required this.summary,
    required this.isConsolidatedVbhn,
    required this.editorialBadge,
    this.fromCache = false,
  });

  factory EffectivenessResult.fromJson(
    Map<String, Object?> json, {
    required String fallbackUri,
  }) {
    final uri = _asString(json['uri']) ?? fallbackUri;
    final docNumber = _asString(json['doc_number']);
    final isVbhn = (json['is_consolidated_vbhn'] == true) ||
        isConsolidatedLegalDocRef(docUri: uri, docNumber: docNumber);
    final validRange = _asStringList(json['valid_range']);
    final effectiveFrom = (validRange.isNotEmpty ? validRange[0] : null) ??
        _asString(json['effective_from']);
    final effectiveTo = (validRange.length >= 2 ? validRange[1] : null) ??
        _asString(json['effective_to']);
    return EffectivenessResult(
      uri: uri,
      docNumber: docNumber,
      asOfDate: _asString(json['as_of_date']),
      status: _asString(json['effectiveness_status']) ??
          _asString(json['status']) ??
          'unknown',
      effectiveFrom: effectiveFrom,
      effectiveTo: effectiveTo,
      summary: _asString(json['summary']),
      isConsolidatedVbhn: isVbhn,
      editorialBadge: isVbhn
          ? (_asString(json['editorial_badge']) ?? vbhnEditorialBadge)
          : null,
    );
  }

  final String uri;
  final String? docNumber;
  final String? asOfDate;
  final String status;
  final String? effectiveFrom;
  final String? effectiveTo;
  final String? summary;
  final bool isConsolidatedVbhn;
  final String? editorialBadge;
  final bool fromCache;

  EffectivenessResult copyWith({bool? fromCache}) {
    return EffectivenessResult(
      uri: uri,
      docNumber: docNumber,
      asOfDate: asOfDate,
      status: status,
      effectiveFrom: effectiveFrom,
      effectiveTo: effectiveTo,
      summary: summary,
      isConsolidatedVbhn: isConsolidatedVbhn,
      editorialBadge: editorialBadge,
      fromCache: fromCache ?? this.fromCache,
    );
  }
}

/// Precedent item (Án lệ TANDTC) with fail-closed `anle.toaan.gov.vn` guard.
final class PrecedentItem {
  const PrecedentItem({
    required this.slug,
    required this.number,
    required this.title,
    required this.summary,
    required this.status,
    required this.sourceUrl,
    required this.isOfficialAnleSource,
    required this.legalBases,
  });

  factory PrecedentItem.fromJson(Map<String, Object?> json) {
    final rawSourceUrl = _asString(json['source_url']);
    final allowed = isAllowedAnlePortalUrl(rawSourceUrl);
    return PrecedentItem(
      slug: _asString(json['slug']) ?? '',
      number:
          _asString(json['precedent_number']) ?? _asString(json['number']) ?? '',
      title: _asString(json['title']) ?? '',
      summary: _asString(json['situation_summary']) ??
          _asString(json['legal_issue']) ??
          _asString(json['summary']) ??
          '',
      status: _asString(json['status']) ?? 'unknown',
      sourceUrl: allowed ? rawSourceUrl!.trim() : null,
      isOfficialAnleSource: allowed,
      legalBases: _asLegalBasisList(json['legal_bases']),
    );
  }

  final String slug;
  final String number;
  final String title;
  final String summary;
  final String status;

  /// Only populated when the upstream `source_url` passes
  /// [isAllowedAnlePortalUrl] (`https://anle.toaan.gov.vn/`).
  final String? sourceUrl;
  final bool isOfficialAnleSource;
  final List<String> legalBases;
}

/// Response payload for [DosLawMobileClient.searchPrecedents].
final class PrecedentSearchResult {
  const PrecedentSearchResult({
    required this.items,
    required this.total,
    required this.page,
    required this.limit,
    this.fromCache = false,
  });

  factory PrecedentSearchResult.fromJson(Map<String, Object?> json) {
    final items = _asObjectList(json['items'])
        .map(PrecedentItem.fromJson)
        .toList(growable: false);
    final pagination = _asJsonMap(json['pagination']);
    return PrecedentSearchResult(
      items: items,
      total: _asInt(pagination?['total_items']) ??
          _asInt(pagination?['total']) ??
          _asInt(json['total']) ??
          items.length,
      page: _asInt(pagination?['page']) ?? _asInt(json['page']) ?? 1,
      limit: _asInt(pagination?['limit']) ??
          _asInt(json['limit']) ??
          items.length,
    );
  }

  final List<PrecedentItem> items;
  final int total;
  final int page;
  final int limit;
  final bool fromCache;

  PrecedentSearchResult copyWith({bool? fromCache}) {
    return PrecedentSearchResult(
      items: items,
      total: total,
      page: page,
      limit: limit,
      fromCache: fromCache ?? this.fromCache,
    );
  }
}

/// Summary item returned by [DosLawMobileClient.listTemplates].
final class LegalTemplateSummary {
  const LegalTemplateSummary({
    required this.id,
    required this.title,
    required this.domain,
    required this.sourceType,
    required this.status,
    required this.docxDownloadPath,
    required this.docxExportUrl,
    required this.supportsDocxExport,
  });

  factory LegalTemplateSummary.fromJson(
    Map<String, Object?> json, {
    required Uri allowedBaseUri,
  }) {
    final rawDocxPath = _asString(json['docx_download_path']);
    final rawExportUrl = _asString(json['docx_export_url']) ?? rawDocxPath;
    final resolvedExportUrl = _validateAndResolveDocxUrl(
      rawExportUrl,
      allowedBaseUri: allowedBaseUri,
    );
    return LegalTemplateSummary(
      id: _asString(json['id']) ?? '',
      title: _asString(json['title']) ?? '',
      domain: _asString(json['domain']) ?? '',
      sourceType: _asString(json['source_type']) ?? '',
      status: _asString(json['effectiveness_status']) ??
          _asString(json['status']) ??
          'unknown',
      docxDownloadPath:
          isValidDocxExportUrl(rawDocxPath, allowedBaseUri: allowedBaseUri)
              ? rawDocxPath!.trim()
              : null,
      docxExportUrl: resolvedExportUrl,
      supportsDocxExport: resolvedExportUrl != null,
    );
  }

  final String id;
  final String title;
  final String domain;
  final String sourceType;
  final String status;
  final String? docxDownloadPath;
  final String? docxExportUrl;
  final bool supportsDocxExport;
}

/// Response payload for [DosLawMobileClient.listTemplates].
final class TemplateListResult {
  const TemplateListResult({
    required this.items,
    required this.total,
    required this.page,
    required this.limit,
    this.fromCache = false,
  });

  factory TemplateListResult.fromJson(
    Map<String, Object?> json, {
    required Uri allowedBaseUri,
  }) {
    final items = _asObjectList(json['items'])
        .map(
          (Map<String, Object?> item) => LegalTemplateSummary.fromJson(
            item,
            allowedBaseUri: allowedBaseUri,
          ),
        )
        .toList(growable: false);
    final pagination = _asJsonMap(json['pagination']);
    return TemplateListResult(
      items: items,
      total: _asInt(pagination?['total_items']) ??
          _asInt(pagination?['total']) ??
          _asInt(json['total']) ??
          items.length,
      page: _asInt(pagination?['page']) ?? _asInt(json['page']) ?? 1,
      limit: _asInt(pagination?['limit']) ??
          _asInt(json['limit']) ??
          items.length,
    );
  }

  final List<LegalTemplateSummary> items;
  final int total;
  final int page;
  final int limit;
  final bool fromCache;

  TemplateListResult copyWith({bool? fromCache}) {
    return TemplateListResult(
      items: items,
      total: total,
      page: page,
      limit: limit,
      fromCache: fromCache ?? this.fromCache,
    );
  }
}

/// Detailed template payload returned by [DosLawMobileClient.getTemplate].
final class LegalTemplateDetail {
  const LegalTemplateDetail({
    required this.id,
    required this.title,
    required this.domain,
    required this.sourceType,
    required this.status,
    required this.summary,
    required this.fields,
    required this.legalBases,
    required this.docxDownloadPath,
    required this.docxExportUrl,
    required this.supportsDocxExport,
    this.fromCache = false,
  });

  factory LegalTemplateDetail.fromJson(
    Map<String, Object?> json, {
    required Uri allowedBaseUri,
  }) {
    final rawDocxPath = _asString(json['docx_download_path']);
    final rawExportUrl = _asString(json['docx_export_url']) ?? rawDocxPath;
    final resolvedExportUrl = _validateAndResolveDocxUrl(
      rawExportUrl,
      allowedBaseUri: allowedBaseUri,
    );
    return LegalTemplateDetail(
      id: _asString(json['id']) ?? '',
      title: _asString(json['title']) ?? '',
      domain: _asString(json['domain']) ?? '',
      sourceType: _asString(json['source_type']) ?? '',
      status: _asString(json['effectiveness_status']) ??
          _asString(json['status']) ??
          'unknown',
      summary: _asString(json['summary']) ?? '',
      fields: _asStringList(json['placeholders'] ?? json['fields']),
      legalBases: _asLegalBasisList(json['legal_bases']),
      docxDownloadPath:
          isValidDocxExportUrl(rawDocxPath, allowedBaseUri: allowedBaseUri)
              ? rawDocxPath!.trim()
              : null,
      docxExportUrl: resolvedExportUrl,
      supportsDocxExport: resolvedExportUrl != null,
    );
  }

  final String id;
  final String title;
  final String domain;
  final String sourceType;
  final String status;
  final String summary;
  final List<String> fields;
  final List<String> legalBases;
  final String? docxDownloadPath;
  final String? docxExportUrl;
  final bool supportsDocxExport;
  final bool fromCache;

  LegalTemplateDetail copyWith({bool? fromCache}) {
    return LegalTemplateDetail(
      id: id,
      title: title,
      domain: domain,
      sourceType: sourceType,
      status: status,
      summary: summary,
      fields: fields,
      legalBases: legalBases,
      docxDownloadPath: docxDownloadPath,
      docxExportUrl: docxExportUrl,
      supportsDocxExport: supportsDocxExport,
      fromCache: fromCache ?? this.fromCache,
    );
  }
}

/// Summary item returned by [DosLawMobileClient.searchHsCodes] and [HsCodeDetail.children].
final class HsCodeSummary {
  const HsCodeSummary({
    required this.code,
    required this.codeFormatted,
    required this.chapter,
    required this.level,
    required this.descriptionVi,
    required this.descriptionEn,
    required this.mfnRatePct,
    required this.mfnRateText,
    required this.bestFtaRegime,
    required this.bestFtaRatePct,
    required this.bestFtaRateText,
    required this.bestFtaCoForm,
    required this.sourceDocUri,
    required this.sourceUrl,
  });

  factory HsCodeSummary.fromJson(Map<String, Object?> json) {
    final rawSourceUrl = _asString(json['source_url']);
    return HsCodeSummary(
      code: _asString(json['code']) ?? '',
      codeFormatted:
          _asString(json['code_formatted']) ?? _asString(json['code']) ?? '',
      chapter: _asString(json['chapter']) ?? '',
      level: _asInt(json['level']) ?? 8,
      descriptionVi: _asString(json['description_vi']) ?? '',
      descriptionEn: _asString(json['description_en']),
      mfnRatePct: _asDouble(json['mfn_rate_pct']),
      mfnRateText: _asString(json['mfn_rate_text']),
      bestFtaRegime: _asString(json['best_fta_regime']),
      bestFtaRatePct: _asDouble(json['best_fta_rate_pct']),
      bestFtaRateText: _asString(json['best_fta_rate_text']),
      bestFtaCoForm: _asString(json['best_fta_co_form']),
      sourceDocUri: _asString(json['source_doc_uri']),
      sourceUrl:
          isSafeHttpsSourceUrl(rawSourceUrl) ? rawSourceUrl!.trim() : null,
    );
  }

  final String code;
  final String codeFormatted;
  final String chapter;
  final int level;
  final String descriptionVi;
  final String? descriptionEn;
  final double? mfnRatePct;
  final String? mfnRateText;
  final String? bestFtaRegime;
  final double? bestFtaRatePct;
  final String? bestFtaRateText;
  final String? bestFtaCoForm;
  final String? sourceDocUri;
  final String? sourceUrl;
}

/// Tariff rate entry inside [HsCodeDetail.rates].
final class HsTariffRate {
  const HsTariffRate({
    required this.id,
    required this.hsCode,
    required this.regime,
    required this.ratePct,
    required this.rateText,
    required this.coForm,
    required this.sourceDocUri,
    required this.sourceUrl,
    required this.notes,
  });

  factory HsTariffRate.fromJson(Map<String, Object?> json) {
    final rawSourceUrl = _asString(json['source_url']);
    return HsTariffRate(
      id: _asString(json['id']) ?? '',
      hsCode: _asString(json['hs_code']) ?? '',
      regime: _asString(json['regime']) ?? '',
      ratePct: _asDouble(json['rate_pct']),
      rateText: _asString(json['rate_text']),
      coForm: _asString(json['co_form']),
      sourceDocUri: _asString(json['source_doc_uri']),
      sourceUrl:
          isSafeHttpsSourceUrl(rawSourceUrl) ? rawSourceUrl!.trim() : null,
      notes: _asString(json['notes']),
    );
  }

  final String id;
  final String hsCode;
  final String regime;
  final double? ratePct;
  final String? rateText;
  final String? coForm;
  final String? sourceDocUri;
  final String? sourceUrl;
  final String? notes;
}

/// Response payload for [DosLawMobileClient.searchHsCodes].
final class HsCodeSearchResult {
  const HsCodeSearchResult({
    required this.items,
    required this.total,
    required this.page,
    required this.limit,
    required this.asOf,
    required this.disclaimerEn,
    required this.disclaimerVi,
    this.fromCache = false,
  });

  factory HsCodeSearchResult.fromJson(Map<String, Object?> json) {
    final items = _asObjectList(json['items'])
        .map(HsCodeSummary.fromJson)
        .toList(growable: false);
    return HsCodeSearchResult(
      items: items,
      total: _asInt(json['total']) ?? items.length,
      page: _asInt(json['page']) ?? 1,
      limit: _asInt(json['limit']) ?? items.length,
      asOf: _asString(json['as_of']),
      disclaimerEn: hsCustomsDisclaimerEn,
      disclaimerVi: hsCustomsDisclaimerVi,
    );
  }

  final List<HsCodeSummary> items;
  final int total;
  final int page;
  final int limit;
  final String? asOf;
  final String disclaimerEn;
  final String disclaimerVi;
  final bool fromCache;

  HsCodeSearchResult copyWith({bool? fromCache}) {
    return HsCodeSearchResult(
      items: items,
      total: total,
      page: page,
      limit: limit,
      asOf: asOf,
      disclaimerEn: disclaimerEn,
      disclaimerVi: disclaimerVi,
      fromCache: fromCache ?? this.fromCache,
    );
  }
}

/// Detailed HS Code & tariff schedule returned by [DosLawMobileClient.getHsCodeDetail].
final class HsCodeDetail {
  const HsCodeDetail({
    required this.summary,
    required this.asOf,
    required this.rates,
    required this.children,
    required this.disclaimerEn,
    required this.disclaimerVi,
    this.fromCache = false,
  });

  factory HsCodeDetail.fromJson(Map<String, Object?> json) {
    return HsCodeDetail(
      summary: HsCodeSummary.fromJson(json),
      asOf: _asString(json['as_of']),
      rates: _asObjectList(json['rates'])
          .map(HsTariffRate.fromJson)
          .toList(growable: false),
      children: _asObjectList(json['children'])
          .map(HsCodeSummary.fromJson)
          .toList(growable: false),
      disclaimerEn: hsCustomsDisclaimerEn,
      disclaimerVi: hsCustomsDisclaimerVi,
    );
  }

  final HsCodeSummary summary;
  final String? asOf;
  final List<HsTariffRate> rates;
  final List<HsCodeSummary> children;
  final String disclaimerEn;
  final String disclaimerVi;
  final bool fromCache;

  HsCodeDetail copyWith({bool? fromCache}) {
    return HsCodeDetail(
      summary: summary,
      asOf: asOf,
      rates: rates,
      children: children,
      disclaimerEn: disclaimerEn,
      disclaimerVi: disclaimerVi,
      fromCache: fromCache ?? this.fromCache,
    );
  }
}

/// Tariff & landed cost estimate returned by [DosLawMobileClient.calculateHsTariff].
final class HsTariffCalculationResult {
  const HsTariffCalculationResult({
    required this.hsCode,
    required this.codeFormatted,
    required this.descriptionVi,
    required this.regime,
    required this.coForm,
    required this.asOf,
    required this.cifValue,
    required this.currency,
    required this.exchangeRateVnd,
    required this.cifValueVnd,
    required this.importDutyVnd,
    required this.sctVnd,
    required this.vatVnd,
    required this.totalTaxVnd,
    required this.landedCostVnd,
    required this.sourceDocUri,
    required this.disclaimerEn,
    required this.disclaimerVi,
    this.fromCache = false,
  });

  factory HsTariffCalculationResult.fromJson(Map<String, Object?> json) {
    return HsTariffCalculationResult(
      hsCode: _asString(json['hs_code']) ?? '',
      codeFormatted: _asString(json['code_formatted']) ?? '',
      descriptionVi: _asString(json['description_vi']) ?? '',
      regime: _asString(json['regime']) ?? '',
      coForm: _asString(json['co_form']),
      asOf: _asString(json['as_of']) ?? '',
      cifValue: _asDouble(json['cif_value']) ?? 0,
      currency: _asString(json['currency']) ?? 'VND',
      exchangeRateVnd: _asDouble(json['exchange_rate_vnd']),
      cifValueVnd: _asDouble(json['cif_value_vnd']) ?? 0,
      importDutyVnd: _asDouble(json['import_duty_vnd']) ?? 0,
      sctVnd: _asDouble(json['sct_vnd']) ?? 0,
      vatVnd: _asDouble(json['vat_vnd']) ?? 0,
      totalTaxVnd: _asDouble(json['total_tax_vnd']) ?? 0,
      landedCostVnd: _asDouble(json['landed_cost_vnd']) ?? 0,
      sourceDocUri: _asString(json['source_doc_uri']),
      disclaimerEn: hsCustomsDisclaimerEn,
      disclaimerVi: hsCustomsDisclaimerVi,
    );
  }

  final String hsCode;
  final String codeFormatted;
  final String descriptionVi;
  final String regime;
  final String? coForm;
  final String asOf;
  final double cifValue;
  final String currency;
  final double? exchangeRateVnd;
  final double cifValueVnd;
  final double importDutyVnd;
  final double sctVnd;
  final double vatVnd;
  final double totalTaxVnd;
  final double landedCostVnd;
  final String? sourceDocUri;
  final String disclaimerEn;
  final String disclaimerVi;
  final bool fromCache;

  HsTariffCalculationResult copyWith({bool? fromCache}) {
    return HsTariffCalculationResult(
      hsCode: hsCode,
      codeFormatted: codeFormatted,
      descriptionVi: descriptionVi,
      regime: regime,
      coForm: coForm,
      asOf: asOf,
      cifValue: cifValue,
      currency: currency,
      exchangeRateVnd: exchangeRateVnd,
      cifValueVnd: cifValueVnd,
      importDutyVnd: importDutyVnd,
      sctVnd: sctVnd,
      vatVnd: vatVnd,
      totalTaxVnd: totalTaxVnd,
      landedCostVnd: landedCostVnd,
      sourceDocUri: sourceDocUri,
      disclaimerEn: disclaimerEn,
      disclaimerVi: disclaimerVi,
      fromCache: fromCache ?? this.fromCache,
    );
  }
}

/// Summary item for a Vietnamese Administrative Procedure (TTHC) with strict
/// `https://dichvucong.gov.vn/` portal URL allowlist enforcement.
final class ProcedureSummary {
  const ProcedureSummary({
    required this.id,
    required this.procedureCode,
    required this.slug,
    required this.name,
    required this.promulgatingAgencyName,
    required this.isFullProcess,
    required this.hasDriftAlert,
    required this.legalBasisCount,
    required this.sourceUrl,
    required this.isOfficialDvcqgSource,
  });

  factory ProcedureSummary.fromJson(Map<String, Object?> json) {
    final rawSourceUrl = _asString(json['source_url']);
    final allowed = isAllowedDvcqgPortalUrl(rawSourceUrl);
    return ProcedureSummary(
      id: _asString(json['id']) ?? '',
      procedureCode: _asString(json['procedure_code']) ?? '',
      slug: _asString(json['slug']) ?? '',
      name: _asString(json['name']) ?? '',
      promulgatingAgencyName: _asString(json['promulgating_agency_name']),
      isFullProcess: json['is_full_process'] == true,
      hasDriftAlert: json['has_drift_alert'] == true,
      legalBasisCount: _asInt(json['legal_basis_count']) ?? 0,
      sourceUrl: allowed ? rawSourceUrl!.trim() : null,
      isOfficialDvcqgSource: allowed,
    );
  }

  final String id;
  final String procedureCode;
  final String slug;
  final String name;
  final String? promulgatingAgencyName;
  final bool isFullProcess;
  final bool hasDriftAlert;
  final int legalBasisCount;

  /// Only populated when upstream `source_url` passes [isAllowedDvcqgPortalUrl]
  /// (`https://dichvucong.gov.vn/`).
  final String? sourceUrl;
  final bool isOfficialDvcqgSource;
}

/// Response payload for [DosLawMobileClient.searchProcedures].
final class ProcedureSearchResult {
  const ProcedureSearchResult({
    required this.items,
    required this.page,
    required this.pageSize,
    required this.totalItems,
    required this.disclaimerEn,
    required this.disclaimerVi,
    this.fromCache = false,
  });

  factory ProcedureSearchResult.fromJson(Map<String, Object?> json) {
    final items = _asObjectList(json['items'])
        .map(ProcedureSummary.fromJson)
        .toList(growable: false);
    final pagination = _asJsonMap(json['pagination']);
    return ProcedureSearchResult(
      items: items,
      page: _asInt(pagination?['page']) ?? _asInt(json['page']) ?? 1,
      pageSize: _asInt(pagination?['page_size']) ??
          _asInt(json['page_size']) ??
          items.length,
      totalItems: _asInt(pagination?['total_items']) ??
          _asInt(json['total']) ??
          items.length,
      disclaimerEn: tthcProcedureDisclaimerEn,
      disclaimerVi: tthcProcedureDisclaimerVi,
    );
  }

  final List<ProcedureSummary> items;
  final int page;
  final int pageSize;
  final int totalItems;
  final String disclaimerEn;
  final String disclaimerVi;
  final bool fromCache;

  ProcedureSearchResult copyWith({bool? fromCache}) {
    return ProcedureSearchResult(
      items: items,
      page: page,
      pageSize: pageSize,
      totalItems: totalItems,
      disclaimerEn: disclaimerEn,
      disclaimerVi: disclaimerVi,
      fromCache: fromCache ?? this.fromCache,
    );
  }
}

/// Detailed TTHC payload returned by [DosLawMobileClient.getProcedure].
final class ProcedureDetail {
  const ProcedureDetail({
    required this.summary,
    required this.asOfDate,
    required this.requirementsAndConditions,
    required this.legalBases,
    required this.disclaimerEn,
    required this.disclaimerVi,
    this.fromCache = false,
  });

  factory ProcedureDetail.fromJson(Map<String, Object?> json) {
    return ProcedureDetail(
      summary: ProcedureSummary.fromJson(json),
      asOfDate: _asString(json['as_of_date']),
      requirementsAndConditions: _asString(json['requirements_and_conditions']),
      legalBases: _asLegalBasisList(json['legal_bases']),
      disclaimerEn: tthcProcedureDisclaimerEn,
      disclaimerVi: tthcProcedureDisclaimerVi,
    );
  }

  final ProcedureSummary summary;
  final String? asOfDate;
  final String? requirementsAndConditions;
  final List<String> legalBases;
  final String disclaimerEn;
  final String disclaimerVi;
  final bool fromCache;

  ProcedureDetail copyWith({bool? fromCache}) {
    return ProcedureDetail(
      summary: summary,
      asOfDate: asOfDate,
      requirementsAndConditions: requirementsAndConditions,
      legalBases: legalBases,
      disclaimerEn: disclaimerEn,
      disclaimerVi: disclaimerVi,
      fromCache: fromCache ?? this.fromCache,
    );
  }
}

final class _JsonHttpResponse {
  const _JsonHttpResponse({
    required this.body,
    required this.cacheControl,
  });

  final Map<String, Object?> body;
  final String? cacheControl;
}

/// Pure Dart 3 stdlib (`dart:io`, `dart:convert`, `dart:async`) mobile client
/// for the DOS Legal API.
final class DosLawMobileClient {
  DosLawMobileClient(
    this.config, {
    HttpClient? httpClient,
  })  : _baseUri = validateMobileBaseUrl(config.baseUrl),
        _httpClient = httpClient ?? HttpClient(),
        _cache = BoundedTtlCache<Object>(
          maxEntries: config.cacheMaxEntries,
          ttl: config.cacheTtl,
          clock: config.clock,
        ) {
    _httpClient.connectionTimeout = config.timeout;
  }

  final DosLawMobileClientConfig config;
  final Uri _baseUri;
  final HttpClient _httpClient;
  final BoundedTtlCache<Object> _cache;
  bool _closed = false;
  String? _lastSessionToken;
  bool _hasSeenSessionToken = false;
  int _sessionGeneration = 0;

  /// Validated base URI used for all outbound requests.
  Uri get baseUri => _baseUri;

  /// Number of live entries currently stored in the bounded TTL cache.
  int get cacheLength => _cache.length;

  /// Clears all cached responses.
  void clearCache() => _cache.clear();

  /// Closes the underlying [HttpClient] and clears the in-memory cache.
  void close({bool force = false}) {
    if (_closed) {
      return;
    }
    _closed = true;
    _cache.clear();
    _httpClient.close(force: force);
  }

  /// Resolves a validated `.docx` export URL for a `curated:*` template.
  Uri resolveValidatedDocxExportUrl(
    String templateId, {
    String? rawDocxPath,
  }) {
    final trimmedId = templateId.trim();
    if (!isValidCuratedTemplateId(trimmedId)) {
      throw ArgumentError.value(
        templateId,
        'templateId',
        'Only curated:* templates support .docx export.',
      );
    }

    if (rawDocxPath != null && rawDocxPath.trim().isNotEmpty) {
      final resolved = _validateAndResolveDocxUrl(
        rawDocxPath,
        allowedBaseUri: _baseUri,
      );
      if (resolved == null) {
        throw MobileSecurityException(
          'Untrusted or malformed .docx export URL rejected.',
        );
      }
      return Uri.parse(resolved);
    }

    final basePrefix = _baseUri.path.isEmpty
        ? (config.mode == LawClientMode.bff ? '/api/law' : '/v1/law')
        : _baseUri.path;
    final defaultPath = '$basePrefix/templates/$trimmedId/docx';
    final candidate = _baseUri.replace(path: defaultPath).toString();
    if (!isValidDocxExportUrl(candidate, allowedBaseUri: _baseUri)) {
      throw MobileSecurityException(
        'Resolved .docx export URL failed canonical path validation.',
      );
    }
    return Uri.parse(candidate);
  }

  /// 1. Full-text & semantic legal search returning an [EvidencePack] with
  /// VBHN editorial badge annotations.
  Future<EvidencePack> searchLaws({
    required String query,
    List<String>? domains,
    String? asOfDate,
    int? limit,
    String? scope,
    String? province,
  }) async {
    _ensureOpen();
    final trimmedQuery = query.trim();
    if (trimmedQuery.isEmpty || trimmedQuery.length > searchQueryMaxLength) {
      throw ArgumentError.value(
        query,
        'query',
        'Trimmed query must be between 1 and $searchQueryMaxLength characters.',
      );
    }
    if (asOfDate != null && asOfDate.trim().isNotEmpty && !isValidIsoDate(asOfDate)) {
      throw ArgumentError.value(
        asOfDate,
        'asOfDate',
        'asOfDate must be a valid YYYY-MM-DD date.',
      );
    }
    if (limit != null && (limit < 1 || limit > 50)) {
      throw ArgumentError.value(limit, 'limit', 'limit must be between 1 and 50.');
    }

    final payload = <String, Object?>{
      'query': trimmedQuery,
      if (domains != null && domains.isNotEmpty) 'domains': domains,
      if (asOfDate != null && asOfDate.trim().isNotEmpty)
        'as_of_date': asOfDate.trim(),
      if (limit != null) 'limit': limit,
      if (scope != null && scope.trim().isNotEmpty) 'scope': scope.trim(),
      if (province != null && province.trim().isNotEmpty)
        'province': province.trim(),
    };

    final session = await _resolveSession();
    final cacheKey = 'g${session.generation}:POST:/search:${jsonEncode(payload)}';
    final cached = _cache.get(cacheKey);
    if (cached is EvidencePack) {
      return cached.copyWith(fromCache: true);
    }

    final response = await _sendJson(
      method: 'POST',
      endpointPath: '/search',
      body: payload,
      sessionToken: session.token,
    );
    final pack = EvidencePack.fromJson(
      response.body,
      fallbackQuery: trimmedQuery,
    );
    _putIfCurrentSession(
      session.generation,
      cacheKey,
      pack,
      isDegraded: response.body['degraded'] == true,
      cacheControlHeader: response.cacheControl,
    );
    return pack;
  }

  /// 2. Browse the Vietnamese legal catalog.
  ///
  /// When [q] is provided, its trimmed length MUST be between 1 and 160
  /// characters; invalid values throw [ArgumentError] BEFORE any HTTP call.
  /// Responses with `degraded == true` or `Cache-Control: no-store` are NEVER
  /// cached.
  Future<CatalogBrowseResult> browseCatalog({
    String? q,
    String? domain,
    String? docType,
    String? status,
    String? issuer,
    int? year,
    String? asOfDate,
    String? scope,
    String? province,
    String? sort,
    int? page,
    int? limit,
  }) async {
    _ensureOpen();
    String? normalizedQ;
    if (q != null) {
      final trimmed = q.trim();
      if (trimmed.isEmpty || trimmed.length > catalogQueryMaxLength) {
        throw ArgumentError.value(
          q,
          'q',
          'Trimmed q must be between 1 and $catalogQueryMaxLength characters.',
        );
      }
      normalizedQ = trimmed;
    }
    if (asOfDate != null && asOfDate.trim().isNotEmpty && !isValidIsoDate(asOfDate)) {
      throw ArgumentError.value(
        asOfDate,
        'asOfDate',
        'asOfDate must be a valid YYYY-MM-DD date.',
      );
    }
    if (page != null && page < 1) {
      throw ArgumentError.value(page, 'page', 'page must be >= 1.');
    }
    if (limit != null && (limit < 1 || limit > 50)) {
      throw ArgumentError.value(limit, 'limit', 'limit must be between 1 and 50.');
    }

    final queryParams = <String, String>{
      if (normalizedQ != null) 'q': normalizedQ,
      if (domain != null && domain.trim().isNotEmpty) 'domain': domain.trim(),
      if (docType != null && docType.trim().isNotEmpty)
        'doc_type': docType.trim(),
      if (status != null && status.trim().isNotEmpty) 'status': status.trim(),
      if (issuer != null && issuer.trim().isNotEmpty) 'issuer': issuer.trim(),
      if (year != null) 'year': '$year',
      if (asOfDate != null && asOfDate.trim().isNotEmpty)
        'as_of_date': asOfDate.trim(),
      if (scope != null && scope.trim().isNotEmpty) 'scope': scope.trim(),
      if (province != null && province.trim().isNotEmpty)
        'province': province.trim(),
      if (sort != null && sort.trim().isNotEmpty) 'sort': sort.trim(),
      if (page != null) 'page': '$page',
      if (limit != null) 'limit': '$limit',
    };

    final session = await _resolveSession();
    final cacheKey =
        'g${session.generation}:GET:/catalog:${_canonicalQueryKey(queryParams)}';
    final cached = _cache.get(cacheKey);
    if (cached is CatalogBrowseResult) {
      return cached.copyWith(fromCache: true);
    }

    final response = await _sendJson(
      method: 'GET',
      endpointPath: '/catalog',
      queryParameters: queryParams,
      sessionToken: session.token,
    );
    final result = CatalogBrowseResult.fromJson(response.body);
    _putIfCurrentSession(
      session.generation,
      cacheKey,
      result,
      isDegraded: result.degraded,
      cacheControlHeader: response.cacheControl,
    );
    return result;
  }

  /// 3. Point-in-time effectiveness check with pre-HTTP canonical ELI/AKN URI
  /// validation and VBHN editorial badge detection.
  Future<EffectivenessResult> checkEffectiveness({
    required String uri,
    String? asOfDate,
  }) async {
    _ensureOpen();
    final trimmedUri = uri.trim();
    if (!isValidCanonicalUri(trimmedUri)) {
      throw ArgumentError.value(
        uri,
        'uri',
        'uri must be a valid canonical Vietnamese ELI/AKN URI (e.g. vn/nd/2020/123-nd-cp).',
      );
    }
    if (asOfDate != null && asOfDate.trim().isNotEmpty && !isValidIsoDate(asOfDate)) {
      throw ArgumentError.value(
        asOfDate,
        'asOfDate',
        'asOfDate must be a valid YYYY-MM-DD date.',
      );
    }

    final effectiveAsOfDate =
        (asOfDate != null && asOfDate.trim().isNotEmpty)
            ? asOfDate.trim()
            : _todayUtcIsoDate(config.clock);

    final payload = <String, Object?>{
      'doc_uri_or_node_uri': trimmedUri,
      'as_of_date': effectiveAsOfDate,
    };

    final session = await _resolveSession();
    final cacheKey =
        'g${session.generation}:POST:/effectiveness:${jsonEncode(payload)}';
    final cached = _cache.get(cacheKey);
    if (cached is EffectivenessResult) {
      return cached.copyWith(fromCache: true);
    }

    final response = await _sendJson(
      method: 'POST',
      endpointPath: '/effectiveness',
      body: payload,
      sessionToken: session.token,
    );
    final result = EffectivenessResult.fromJson(
      response.body,
      fallbackUri: trimmedUri,
    );
    _putIfCurrentSession(
      session.generation,
      cacheKey,
      result,
      isDegraded: response.body['degraded'] == true,
      cacheControlHeader: response.cacheControl,
    );
    return result;
  }

  /// 4. Search Vietnamese Supreme People's Court Precedents (Án lệ TANDTC)
  /// with strict `https://anle.toaan.gov.vn/` portal URL allowlist filtering.
  Future<PrecedentSearchResult> searchPrecedents({
    String? q,
    String? domain,
    String? status,
    int? page,
    int? limit,
  }) async {
    _ensureOpen();
    String? normalizedQ;
    if (q != null) {
      final trimmed = q.trim();
      if (trimmed.isEmpty || trimmed.length > catalogQueryMaxLength) {
        throw ArgumentError.value(
          q,
          'q',
          'Trimmed q must be between 1 and $catalogQueryMaxLength characters.',
        );
      }
      normalizedQ = trimmed;
    }
    if (page != null && page < 1) {
      throw ArgumentError.value(page, 'page', 'page must be >= 1.');
    }
    if (limit != null && (limit < 1 || limit > 50)) {
      throw ArgumentError.value(limit, 'limit', 'limit must be between 1 and 50.');
    }

    final queryParams = <String, String>{
      if (normalizedQ != null) 'q': normalizedQ,
      if (domain != null && domain.trim().isNotEmpty) 'domain': domain.trim(),
      if (status != null && status.trim().isNotEmpty) 'status': status.trim(),
      if (page != null) 'page': '$page',
      if (limit != null) 'limit': '$limit',
    };

    final session = await _resolveSession();
    final cacheKey =
        'g${session.generation}:GET:/case-law:${_canonicalQueryKey(queryParams)}';
    final cached = _cache.get(cacheKey);
    if (cached is PrecedentSearchResult) {
      return cached.copyWith(fromCache: true);
    }

    final response = await _sendJson(
      method: 'GET',
      endpointPath: '/case-law',
      queryParameters: queryParams,
      sessionToken: session.token,
    );
    final result = PrecedentSearchResult.fromJson(response.body);
    _putIfCurrentSession(
      session.generation,
      cacheKey,
      result,
      isDegraded: response.body['degraded'] == true,
      cacheControlHeader: response.cacheControl,
    );
    return result;
  }

  /// 5a. List legal templates with validated `.docx` export URLs.
  Future<TemplateListResult> listTemplates({
    String? q,
    String? domain,
    String? sourceType,
    String? status,
    bool docxOnly = false,
    int? page,
    int? limit,
  }) async {
    _ensureOpen();
    String? normalizedQ;
    if (q != null) {
      final trimmed = q.trim();
      if (trimmed.isEmpty || trimmed.length > catalogQueryMaxLength) {
        throw ArgumentError.value(
          q,
          'q',
          'Trimmed q must be between 1 and $catalogQueryMaxLength characters.',
        );
      }
      normalizedQ = trimmed;
    }
    if (page != null && page < 1) {
      throw ArgumentError.value(page, 'page', 'page must be >= 1.');
    }
    if (limit != null && (limit < 1 || limit > 100)) {
      throw ArgumentError.value(limit, 'limit', 'limit must be between 1 and 100.');
    }

    final effectiveSourceType =
        (sourceType != null && sourceType.trim().isNotEmpty)
            ? sourceType.trim()
            : (docxOnly ? 'curated_contract' : null);

    final queryParams = <String, String>{
      if (normalizedQ != null) 'q': normalizedQ,
      if (domain != null && domain.trim().isNotEmpty) 'domain': domain.trim(),
      if (effectiveSourceType != null) 'source_type': effectiveSourceType,
      if (status != null && status.trim().isNotEmpty) 'status': status.trim(),
      if (page != null) 'page': '$page',
      if (limit != null) 'limit': '$limit',
    };

    final session = await _resolveSession();
    final cacheKey =
        'g${session.generation}:GET:/templates:${_canonicalQueryKey(queryParams)}';
    final cached = _cache.get(cacheKey);
    if (cached is TemplateListResult) {
      return cached.copyWith(fromCache: true);
    }

    final response = await _sendJson(
      method: 'GET',
      endpointPath: '/templates',
      queryParameters: queryParams,
      sessionToken: session.token,
    );
    final result = TemplateListResult.fromJson(
      response.body,
      allowedBaseUri: _baseUri,
    );
    _putIfCurrentSession(
      session.generation,
      cacheKey,
      result,
      isDegraded: response.body['degraded'] == true,
      cacheControlHeader: response.cacheControl,
    );
    return result;
  }

  /// 5b. Fetch a single legal template by ID with validated `.docx` export URL.
  Future<LegalTemplateDetail> getTemplate(
    String templateId, {
    String? asOfDate,
  }) async {
    _ensureOpen();
    final trimmedId = templateId.trim();
    if (!isValidTemplateId(trimmedId)) {
      throw ArgumentError.value(
        templateId,
        'templateId',
        'templateId must be a valid curated:*, proc:*, or app:* identifier.',
      );
    }
    if (asOfDate != null && asOfDate.trim().isNotEmpty && !isValidIsoDate(asOfDate)) {
      throw ArgumentError.value(
        asOfDate,
        'asOfDate',
        'asOfDate must be a valid YYYY-MM-DD date.',
      );
    }

    final queryParams = <String, String>{
      if (asOfDate != null && asOfDate.trim().isNotEmpty)
        'as_of_date': asOfDate.trim(),
    };
    final session = await _resolveSession();
    final cacheKey =
        'g${session.generation}:GET:/templates/$trimmedId:${_canonicalQueryKey(queryParams)}';
    final cached = _cache.get(cacheKey);
    if (cached is LegalTemplateDetail) {
      return cached.copyWith(fromCache: true);
    }

    final response = await _sendJson(
      method: 'GET',
      endpointPath: '/templates/$trimmedId',
      queryParameters: queryParams,
      sessionToken: session.token,
    );
    final detail = LegalTemplateDetail.fromJson(
      response.body,
      allowedBaseUri: _baseUri,
    );
    _putIfCurrentSession(
      session.generation,
      cacheKey,
      detail,
      isDegraded: response.body['degraded'] == true,
      cacheControlHeader: response.cacheControl,
    );
    return detail;
  }

  /// 6a. Search Vietnamese HS Codes & FTA tariff summaries (`GET /hs-codes`).
  Future<HsCodeSearchResult> searchHsCodes({
    String? q,
    String? chapter,
    int? level,
    String? regime,
    String? asOf,
    int? page,
    int? limit,
  }) async {
    _ensureOpen();
    String? normalizedQ;
    if (q != null) {
      final trimmed = q.trim();
      if (trimmed.isEmpty || trimmed.length > hsCodeQueryMaxLength) {
        throw ArgumentError.value(
          q,
          'q',
          'Trimmed q must be between 1 and $hsCodeQueryMaxLength characters.',
        );
      }
      normalizedQ = trimmed;
    }
    if (chapter != null && !isValidHsChapter(chapter)) {
      throw ArgumentError.value(
        chapter,
        'chapter',
        'chapter must be a 2-digit ASCII HS chapter (00..99).',
      );
    }
    if (level != null && !hsCodeLevels.contains(level)) {
      throw ArgumentError.value(
        level,
        'level',
        'level must be one of 2, 4, 6, or 8.',
      );
    }
    if (regime != null && !hsTariffRegimes.contains(regime)) {
      throw ArgumentError.value(
        regime,
        'regime',
        'Invalid HS tariff regime.',
      );
    }
    if (asOf != null && asOf.trim().isNotEmpty && !isValidIsoDate(asOf)) {
      throw ArgumentError.value(
        asOf,
        'asOf',
        'asOf must be a valid YYYY-MM-DD date.',
      );
    }
    if (page != null && (page < 1 || page > 200)) {
      throw ArgumentError.value(page, 'page', 'page must be between 1 and 200.');
    }
    if (limit != null && (limit < 1 || limit > 50)) {
      throw ArgumentError.value(limit, 'limit', 'limit must be between 1 and 50.');
    }

    final queryParams = <String, String>{
      if (normalizedQ != null) 'q': normalizedQ,
      if (chapter != null) 'chapter': chapter.trim(),
      if (level != null) 'level': '$level',
      if (regime != null) 'regime': regime,
      if (asOf != null && asOf.trim().isNotEmpty) 'as_of': asOf.trim(),
      if (page != null) 'page': '$page',
      if (limit != null) 'limit': '$limit',
    };

    final session = await _resolveSession();
    final cacheKey =
        'g${session.generation}:GET:/hs-codes:${_canonicalQueryKey(queryParams)}';
    final cached = _cache.get(cacheKey);
    if (cached is HsCodeSearchResult) {
      return cached.copyWith(fromCache: true);
    }

    final response = await _sendJson(
      method: 'GET',
      endpointPath: '/hs-codes',
      queryParameters: queryParams,
      sessionToken: session.token,
    );
    final result = HsCodeSearchResult.fromJson(response.body);
    _putIfCurrentSession(
      session.generation,
      cacheKey,
      result,
      isDegraded: response.body['degraded'] == true,
      cacheControlHeader: response.cacheControl,
    );
    return result;
  }

  /// 6b. Fetch HS Code detail and MFN/FTA tariff rates (`GET /hs-codes/{code}`).
  Future<HsCodeDetail> getHsCodeDetail(
    String code, {
    String? regime,
    String? asOf,
  }) async {
    _ensureOpen();
    final normalizedCode = normalizeHsCodeInput(code);
    if (normalizedCode == null) {
      throw ArgumentError.value(
        code,
        'code',
        'code must be a valid 2-, 4-, 6-, or 8-digit HS code.',
      );
    }
    if (regime != null && !hsTariffRegimes.contains(regime)) {
      throw ArgumentError.value(regime, 'regime', 'Invalid HS tariff regime.');
    }
    if (asOf != null && asOf.trim().isNotEmpty && !isValidIsoDate(asOf)) {
      throw ArgumentError.value(
        asOf,
        'asOf',
        'asOf must be a valid YYYY-MM-DD date.',
      );
    }

    final queryParams = <String, String>{
      if (regime != null) 'regime': regime,
      if (asOf != null && asOf.trim().isNotEmpty) 'as_of': asOf.trim(),
    };

    final session = await _resolveSession();
    final cacheKey =
        'g${session.generation}:GET:/hs-codes/$normalizedCode:${_canonicalQueryKey(queryParams)}';
    final cached = _cache.get(cacheKey);
    if (cached is HsCodeDetail) {
      return cached.copyWith(fromCache: true);
    }

    final response = await _sendJson(
      method: 'GET',
      endpointPath: '/hs-codes/$normalizedCode',
      queryParameters: queryParams,
      sessionToken: session.token,
    );
    final detail = HsCodeDetail.fromJson(response.body);
    _putIfCurrentSession(
      session.generation,
      cacheKey,
      detail,
      isDegraded: response.body['degraded'] == true,
      cacheControlHeader: response.cacheControl,
    );
    return detail;
  }

  /// 6c. Calculate Vietnam import duty, SCT, VAT, and landed cost
  /// (`POST /hs-codes/calculate`).
  Future<HsTariffCalculationResult> calculateHsTariff({
    required String hsCode,
    required double cifValue,
    String? currency,
    double? exchangeRateVnd,
    String? regime,
    double? vatRatePct,
    double? sctRatePct,
    String? asOf,
  }) async {
    _ensureOpen();
    final normalizedCode = normalizeHsCodeInput(hsCode);
    if (normalizedCode == null) {
      throw ArgumentError.value(
        hsCode,
        'hsCode',
        'hsCode must be a valid 2-, 4-, 6-, or 8-digit HS code.',
      );
    }
    if (!cifValue.isFinite || cifValue <= 0 || cifValue > 1e15) {
      throw ArgumentError.value(
        cifValue,
        'cifValue',
        'cifValue must be a finite positive number <= 1e15.',
      );
    }
    if (currency != null && !hsTariffCurrencies.contains(currency)) {
      throw ArgumentError.value(
        currency,
        'currency',
        'currency must be VND or USD.',
      );
    }
    if (exchangeRateVnd != null &&
        (!exchangeRateVnd.isFinite ||
            exchangeRateVnd <= 0 ||
            exchangeRateVnd > 1e9)) {
      throw ArgumentError.value(
        exchangeRateVnd,
        'exchangeRateVnd',
        'exchangeRateVnd must be a finite positive number <= 1e9.',
      );
    }
    if (currency == 'USD' && exchangeRateVnd == null) {
      throw ArgumentError.value(
        exchangeRateVnd,
        'exchangeRateVnd',
        'exchangeRateVnd is required when currency is USD.',
      );
    }
    if (regime != null && !hsTariffRegimes.contains(regime)) {
      throw ArgumentError.value(regime, 'regime', 'Invalid HS tariff regime.');
    }
    if (vatRatePct != null &&
        (!vatRatePct.isFinite || vatRatePct < 0 || vatRatePct > 100)) {
      throw ArgumentError.value(
        vatRatePct,
        'vatRatePct',
        'vatRatePct must be between 0 and 100.',
      );
    }
    if (sctRatePct != null &&
        (!sctRatePct.isFinite || sctRatePct < 0 || sctRatePct > 500)) {
      throw ArgumentError.value(
        sctRatePct,
        'sctRatePct',
        'sctRatePct must be between 0 and 500.',
      );
    }
    if (asOf != null && asOf.trim().isNotEmpty && !isValidIsoDate(asOf)) {
      throw ArgumentError.value(
        asOf,
        'asOf',
        'asOf must be a valid YYYY-MM-DD date.',
      );
    }

    final payload = <String, Object?>{
      'hs_code': normalizedCode,
      'cif_value': cifValue,
      if (currency != null) 'currency': currency,
      if (exchangeRateVnd != null) 'exchange_rate_vnd': exchangeRateVnd,
      if (regime != null) 'regime': regime,
      if (vatRatePct != null) 'vat_rate_pct': vatRatePct,
      if (sctRatePct != null) 'sct_rate_pct': sctRatePct,
      if (asOf != null && asOf.trim().isNotEmpty) 'as_of': asOf.trim(),
    };

    final session = await _resolveSession();
    final cacheKey =
        'g${session.generation}:POST:/hs-codes/calculate:${jsonEncode(payload)}';
    final cached = _cache.get(cacheKey);
    if (cached is HsTariffCalculationResult) {
      return cached.copyWith(fromCache: true);
    }

    final response = await _sendJson(
      method: 'POST',
      endpointPath: '/hs-codes/calculate',
      body: payload,
      sessionToken: session.token,
    );
    final result = HsTariffCalculationResult.fromJson(response.body);
    _putIfCurrentSession(
      session.generation,
      cacheKey,
      result,
      isDegraded: response.body['degraded'] == true,
      cacheControlHeader: response.cacheControl,
    );
    return result;
  }

  /// 7a. Search Vietnamese Administrative Procedures (TTHC) with strict
  /// `https://dichvucong.gov.vn/` portal URL allowlist enforcement
  /// (`GET /procedures`).
  Future<ProcedureSearchResult> searchProcedures({
    String? q,
    String? level,
    String? agencyCode,
    String? category,
    bool? fullProcess,
    int? page,
    int? pageSize,
  }) async {
    _ensureOpen();
    String? normalizedQ;
    if (q != null) {
      final trimmed = q.trim();
      if (trimmed.isEmpty || trimmed.length > procedureQueryMaxLength) {
        throw ArgumentError.value(
          q,
          'q',
          'Trimmed q must be between 1 and $procedureQueryMaxLength characters.',
        );
      }
      normalizedQ = trimmed;
    }
    if (level != null && !procedureLevels.contains(level)) {
      throw ArgumentError.value(
        level,
        'level',
        'level must be ministry, province, or ward.',
      );
    }
    if (agencyCode != null) {
      final trimmed = agencyCode.trim();
      if (trimmed.isEmpty || trimmed.length > 64) {
        throw ArgumentError.value(
          agencyCode,
          'agencyCode',
          'agencyCode must be between 1 and 64 characters.',
        );
      }
    }
    if (category != null) {
      final trimmed = category.trim();
      if (trimmed.isEmpty || trimmed.length > 200) {
        throw ArgumentError.value(
          category,
          'category',
          'category must be between 1 and 200 characters.',
        );
      }
    }
    if (page != null && (page < 1 || page > 1000)) {
      throw ArgumentError.value(page, 'page', 'page must be between 1 and 1000.');
    }
    if (pageSize != null && (pageSize < 1 || pageSize > 50)) {
      throw ArgumentError.value(
        pageSize,
        'pageSize',
        'pageSize must be between 1 and 50.',
      );
    }

    final queryParams = <String, String>{
      if (normalizedQ != null) 'q': normalizedQ,
      if (level != null) 'level': level,
      if (agencyCode != null && agencyCode.trim().isNotEmpty)
        'agency_code': agencyCode.trim(),
      if (category != null && category.trim().isNotEmpty)
        'category': category.trim(),
      if (fullProcess != null) 'full_process': fullProcess ? 'true' : 'false',
      if (page != null) 'page': '$page',
      if (pageSize != null) 'page_size': '$pageSize',
    };

    final session = await _resolveSession();
    final cacheKey =
        'g${session.generation}:GET:/procedures:${_canonicalQueryKey(queryParams)}';
    final cached = _cache.get(cacheKey);
    if (cached is ProcedureSearchResult) {
      return cached.copyWith(fromCache: true);
    }

    final response = await _sendJson(
      method: 'GET',
      endpointPath: '/procedures',
      queryParameters: queryParams,
      sessionToken: session.token,
    );
    final result = ProcedureSearchResult.fromJson(response.body);
    _putIfCurrentSession(
      session.generation,
      cacheKey,
      result,
      isDegraded: response.body['degraded'] == true,
      cacheControlHeader: response.cacheControl,
    );
    return result;
  }

  /// 7b. Fetch a single TTHC Administrative Procedure detail by code or slug
  /// with strict `https://dichvucong.gov.vn/` portal URL allowlist enforcement
  /// (`GET /procedures/{codeOrSlug}`).
  Future<ProcedureDetail> getProcedure(
    String codeOrSlug, {
    String? asOfDate,
  }) async {
    _ensureOpen();
    final trimmed = codeOrSlug.trim();
    if (!isValidProcedureCodeOrSlug(trimmed)) {
      throw ArgumentError.value(
        codeOrSlug,
        'codeOrSlug',
        'codeOrSlug must be a valid TTHC procedure code or slug.',
      );
    }
    if (asOfDate != null &&
        asOfDate.trim().isNotEmpty &&
        !isValidIsoDate(asOfDate)) {
      throw ArgumentError.value(
        asOfDate,
        'asOfDate',
        'asOfDate must be a valid YYYY-MM-DD date.',
      );
    }

    final queryParams = <String, String>{
      if (asOfDate != null && asOfDate.trim().isNotEmpty)
        'as_of_date': asOfDate.trim(),
    };

    final session = await _resolveSession();
    final cacheKey =
        'g${session.generation}:GET:/procedures/$trimmed:${_canonicalQueryKey(queryParams)}';
    final cached = _cache.get(cacheKey);
    if (cached is ProcedureDetail) {
      return cached.copyWith(fromCache: true);
    }

    final response = await _sendJson(
      method: 'GET',
      endpointPath: '/procedures/${Uri.encodeComponent(trimmed)}',
      queryParameters: queryParams,
      sessionToken: session.token,
    );
    final detail = ProcedureDetail.fromJson(response.body);
    _putIfCurrentSession(
      session.generation,
      cacheKey,
      detail,
      isDegraded: response.body['degraded'] == true,
      cacheControlHeader: response.cacheControl,
    );
    return detail;
  }

  void _ensureOpen() {
    if (_closed) {
      throw StateError('DosLawMobileClient has been closed.');
    }
  }

  Uri _buildEndpointUri(
    String endpointPath,
    Map<String, String> queryParameters,
  ) {
    final normalizedEndpoint =
        endpointPath.startsWith('/') ? endpointPath : '/$endpointPath';
    final combinedPath = '${_baseUri.path}$normalizedEndpoint';
    return _baseUri.replace(
      path: combinedPath,
      queryParameters: queryParameters.isEmpty ? null : queryParameters,
    );
  }

  void _putIfCurrentSession(
    int requestGeneration,
    String key,
    Object value, {
    required bool isDegraded,
    String? cacheControlHeader,
  }) {
    if (_closed || requestGeneration != _sessionGeneration) {
      return;
    }
    _cache.put(
      key,
      value,
      isDegraded: isDegraded,
      cacheControlHeader: cacheControlHeader,
    );
  }

  Future<({String? token, int generation})> _resolveSession() async {
    final provider = config.sessionTokenProvider;
    if (provider == null) {
      return (token: null, generation: _sessionGeneration);
    }
    final rawToken = await provider();
    // Always enforce the mobile secret guard even if caller misconfigured mode.
    assertNoMobileApiKey(rawToken, fieldName: 'sessionTokenProvider');
    if (config.mode != LawClientMode.bff) {
      return (token: null, generation: _sessionGeneration);
    }
    final trimmed = rawToken?.trim() ?? '';
    final normalized = trimmed.isEmpty ? null : trimmed;
    if (_hasSeenSessionToken && _lastSessionToken != normalized) {
      // Increment generation & clear cache whenever the active BFF session
      // changes (e.g. logout/login) so in-flight or cached responses from User A
      // can never be stored or served to User B.
      _sessionGeneration += 1;
      _cache.clear();
    }
    _hasSeenSessionToken = true;
    _lastSessionToken = normalized;
    return (token: normalized, generation: _sessionGeneration);
  }

  Future<_JsonHttpResponse> _sendJson({
    required String method,
    required String endpointPath,
    required String? sessionToken,
    Map<String, String> queryParameters = const <String, String>{},
    Map<String, Object?>? body,
  }) async {
    final extraSecrets = <String>[
      if (sessionToken != null) sessionToken,
    ];
    final uri = _buildEndpointUri(endpointPath, queryParameters);

    try {
      final request = await _httpClient
          .openUrl(method, uri)
          .timeout(config.timeout);
      request.followRedirects = false;

      request.headers.set(HttpHeaders.acceptHeader, 'application/json');
      request.headers.set(
        HttpHeaders.userAgentHeader,
        'dos-law-flutter-starter/0.42.0',
      );

      for (final entry in config.defaultHeaders.entries) {
        request.headers.set(entry.key, entry.value);
      }

      if (config.mode == LawClientMode.bff && sessionToken != null) {
        request.headers.set(
          HttpHeaders.authorizationHeader,
          'Bearer $sessionToken',
        );
      }

      if (body != null) {
        final encoded = utf8.encode(jsonEncode(body));
        request.headers.contentType = ContentType.json;
        request.contentLength = encoded.length;
        request.add(encoded);
      }

      final response = await request.close().timeout(config.timeout);
      final rawText = await _readResponseText(response);
      final cacheControlValues =
          response.headers[HttpHeaders.cacheControlHeader];
      final cacheControl =
          (cacheControlValues != null && cacheControlValues.isNotEmpty)
              ? cacheControlValues.join(', ')
              : null;

      if (response.statusCode < 200 || response.statusCode >= 300) {
        final retryAfterValues =
            response.headers[HttpHeaders.retryAfterHeader];
        final retryAfterHeader =
            (retryAfterValues != null && retryAfterValues.isNotEmpty)
                ? retryAfterValues.first
                : null;
        final retryAfterSeconds =
            retryAfterHeader != null ? int.tryParse(retryAfterHeader) : null;
        String errorCode = 'HTTP_${response.statusCode}';
        final fallbackText = rawText
            .replaceAll(_asciiControlPattern, ' ')
            .trim();
        final truncatedFallback = fallbackText.length > 512
            ? '${fallbackText.substring(0, 512)}...'
            : fallbackText;
        String errorMessage = truncatedFallback.isNotEmpty
            ? truncatedFallback
            : 'Request failed with HTTP ${response.statusCode}.';

        final parsedError = _tryDecodeJsonMap(rawText);
        if (parsedError != null) {
          errorCode = _asString(parsedError['code']) ??
              _asString(parsedError['error']) ??
              errorCode;
          errorMessage = _asString(parsedError['message']) ??
              _asString(parsedError['detail']) ??
              errorMessage;
        }

        throw DosLawApiException(
          statusCode: response.statusCode,
          code: errorCode,
          message: errorMessage,
          retryAfterSeconds: retryAfterSeconds,
          extraSecrets: extraSecrets,
        );
      }

      final parsedMap = _tryDecodeJsonMap(rawText);
      if (parsedMap == null) {
        throw DosLawApiException(
          statusCode: response.statusCode,
          code: 'INVALID_JSON_RESPONSE',
          message: 'Expected a JSON object response from DOS Legal API.',
          extraSecrets: extraSecrets,
        );
      }

      return _JsonHttpResponse(
        body: parsedMap,
        cacheControl: cacheControl,
      );
    } on MobileSecurityException {
      rethrow;
    } on DosLawApiException {
      rethrow;
    } on TimeoutException {
      throw DosLawApiException(
        statusCode: 504,
        code: 'REQUEST_TIMEOUT',
        message: 'DOS Legal API request timed out after ${config.timeout.inSeconds}s.',
        extraSecrets: extraSecrets,
      );
    } on Object catch (error) {
      throw DosLawApiException(
        statusCode: 503,
        code: 'NETWORK_ERROR',
        message: error.toString(),
        extraSecrets: extraSecrets,
      );
    }
  }

  Future<String> _readResponseText(HttpClientResponse response) async {
    final bytes = <int>[];
    await for (final chunk in response.timeout(config.timeout)) {
      if (bytes.length + chunk.length > config.maxResponseBytes) {
        throw DosLawApiException(
          statusCode: 502,
          code: 'RESPONSE_TOO_LARGE',
          message:
              'Response exceeded maxResponseBytes (${config.maxResponseBytes}).',
        );
      }
      bytes.addAll(chunk);
    }
    return utf8.decode(bytes, allowMalformed: true);
  }
}

String _canonicalQueryKey(Map<String, String> params) {
  if (params.isEmpty) {
    return '';
  }
  final keys = params.keys.toList()..sort();
  return keys
      .map((String k) => '${Uri.encodeQueryComponent(k)}=${Uri.encodeQueryComponent(params[k]!)}')
      .join('&');
}

String? _validateAndResolveDocxUrl(
  String? rawUrl, {
  required Uri allowedBaseUri,
}) {
  if (!isValidDocxExportUrl(rawUrl, allowedBaseUri: allowedBaseUri)) {
    return null;
  }
  final trimmed = rawUrl!.trim();
  if (trimmed.startsWith('/')) {
    return allowedBaseUri.replace(path: trimmed, queryParameters: null).toString();
  }
  return trimmed;
}

Map<String, Object?>? _tryDecodeJsonMap(String rawText) {
  if (rawText.trim().isEmpty) {
    return null;
  }
  try {
    final decoded = jsonDecode(rawText);
    if (decoded is Map<Object?, Object?>) {
      return decoded.map(
        (Object? key, Object? value) => MapEntry<String, Object?>(
          key.toString(),
          value,
        ),
      );
    }
  } on FormatException {
    return null;
  }
  return null;
}

String? _asString(Object? value) {
  if (value is String) {
    return value;
  }
  return null;
}

int? _asInt(Object? value) {
  if (value is int) {
    return value;
  }
  if (value is num) {
    return value.toInt();
  }
  return null;
}

double? _asDouble(Object? value) {
  if (value is double) {
    return value;
  }
  if (value is num) {
    return value.toDouble();
  }
  return null;
}

List<Map<String, Object?>> _asObjectList(Object? value) {
  if (value is! List<Object?>) {
    return const <Map<String, Object?>>[];
  }
  final results = <Map<String, Object?>>[];
  for (final element in value) {
    if (element is Map<Object?, Object?>) {
      results.add(
        element.map(
          (Object? key, Object? item) =>
              MapEntry<String, Object?>(key.toString(), item),
        ),
      );
    }
  }
  return results;
}

List<String> _asStringList(Object? value) {
  if (value is! List<Object?>) {
    return const <String>[];
  }
  return value.whereType<String>().toList(growable: false);
}

Map<String, Object?>? _asJsonMap(Object? value) {
  if (value is Map<Object?, Object?>) {
    return value.map(
      (Object? key, Object? item) =>
          MapEntry<String, Object?>(key.toString(), item),
    );
  }
  return null;
}

List<String> _asLegalBasisList(Object? value) {
  if (value is! List<Object?>) {
    return const <String>[];
  }
  final results = <String>[];
  for (final element in value) {
    if (element is String) {
      results.add(element);
    } else if (element is Map<Object?, Object?>) {
      final docUri = _asString(element['doc_uri']) ??
          _asString(element['node_uri']) ??
          _asString(element['doc_number']) ??
          _asString(element['doc_title']);
      if (docUri != null && docUri.isNotEmpty) {
        results.add(docUri);
      }
    }
  }
  return results;
}

String _todayUtcIsoDate(DateTime Function()? clock) {
  final now = (clock ?? DateTime.now)().toUtc();
  final y = now.year.toString().padLeft(4, '0');
  final m = now.month.toString().padLeft(2, '0');
  final d = now.day.toString().padLeft(2, '0');
  return '$y-$m-$d';
}
