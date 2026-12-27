/**
 * Security controls, strict HTTPS URL allowlists, fail-closed SSRF & redirect guards,
 * deep secret redaction, strict CSP & CORS helpers, Vietnam timezone date defaults,
 * and pre-HTTP input validators for `examples/outlook-addin`.
 *
 * Zero external runtime dependencies — Node.js >= 20 built-ins only.
 * Safari <16.4-safe (zero regex lookbehinds).
 *
 * @license Apache-2.0
 */

export const PACKAGE_VERSION = "0.56.0";
export const DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law";
export const DVCQG_PORTAL_PREFIX = "https://dichvucong.gov.vn/";
export const LUAT_APP_PREFIX = "https://luat.app/";
export const USER_AGENT = `dos-law-outlook-addin/${PACKAGE_VERSION}`;

export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_AUDIT_DEADLINE_MS = 25_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_REQUEST_BODY_BYTES = 256 * 1024; // 256 KiB (safely accommodates 30k multi-byte UTF-8 chars)
export const MAX_URL_LENGTH = 2048;

export const MAX_EMAIL_BODY_CHARS = 30_000;
export const MAX_SUBJECT_CHARS = 1_000;
export const MAX_SENDER_CHARS = 500;
export const MAX_EXTRACTED_ITEMS = 20;

export const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";
export const MODERN_EINVOICE_START_DATE = "2022-07-01";
export const LAW_48_2024_EFFECTIVE_DATE = "2025-07-01";
export const LAW_48_2024_CASHLESS_THRESHOLD_VND = 5_000_000;
export const PRE_2025_CASHLESS_THRESHOLD_VND = 20_000_000;
export const DECREE_168_2025_EFFECTIVE_DATE = "2025-07-01";
export const DECREE_70_2025_EFFECTIVE_DATE = "2025-06-01";
export const DECREE_254_2026_EFFECTIVE_DATE = "2026-07-01";

export const ALLOWED_DOS_HOSTS = Object.freeze(new Set(["api.dos.ai"]));
export const ALLOWED_LUAT_APP_HOSTS = Object.freeze(new Set(["luat.app"]));
export const ALLOWED_GOV_APEX_HOSTS = Object.freeze(new Set(["vbpl.vn", "quochoi.vn"]));
export const ALLOWED_CASELAW_HOSTS = Object.freeze(new Set(["anle.toaan.gov.vn"]));
export const LOOPBACK_HOSTS = Object.freeze(new Set(["127.0.0.1", "localhost", "::1", "[::1]"]));

export const HS_TARIFF_REGIMES = Object.freeze([
  "MFN",
  "NORMAL",
  "EXPORT",
  "VAT",
  "SCT",
  "ATIGA",
  "ACFTA",
  "AJCEP",
  "VJEPA",
  "AKFTA",
  "AANZFTA",
  "AIFTA",
  "VKFTA",
  "VCFTA",
  "VN_EAEU",
  "CPTPP",
  "EVFTA",
  "UKVFTA",
  "RCEP",
  "AHKFTA",
  "VIFTA",
]);

const HS_TARIFF_REGIME_SET = new Set(HS_TARIFF_REGIMES);

export const INVOICE_TYPES = Object.freeze([
  "vat_einvoice",
  "sales_einvoice",
  "pos_cash_register",
]);

const INVOICE_TYPE_SET = new Set(INVOICE_TYPES);

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en: "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.",
  vi: "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.",
});

export const VBHN_WARNING_TEXT = Object.freeze({
  vi: "Cảnh báo VBHN (Văn bản hợp nhất): Văn bản hợp nhất chỉ là tài liệu biên tập tham khảo, KHÔNG thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Hãy trích dẫn trực tiếp Luật/Nghị định/Thông tư gốc.",
  en: "VBHN (Consolidated Text) Warning: A consolidated document (Văn bản hợp nhất) is an editorial reference only and does NOT replace operative primary statutes. Cite the underlying operative Law/Decree/Circular directly.",
});

export const OUTLOOK_FRAME_ANCESTORS = Object.freeze([
  "'self'",
  "https://outlook.office.com",
  "https://outlook.office365.com",
  "https://outlook.cloud.microsoft",
  "https://outlook.live.com",
]);

/**
 * Strict CSP for Outlook Taskpane static HTML/JS/CSS assets.
 * Allows only same-origin assets plus Microsoft's official Office.js host,
 * blocks inline scripts/styles/objects/base-hijacking, and restricts framing to Outlook hosts.
 */
export const STRICT_CSP_HEADER = [
  "default-src 'none'",
  "script-src 'self' https://appsforoffice.microsoft.com",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  `frame-ancestors ${OUTLOOK_FRAME_ANCESTORS.join(" ")}`,
].join("; ");

/**
 * Strict CSP for BFF JSON API responses (never frameable, zero active content).
 */
export const API_CSP_HEADER = [
  "default-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join("; ");

const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const ASCII_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CANONICAL_URI_RE =
  /^vn\/(?:hp|bl|luat|nq|pl|l|nd|qd|tt|ttlt|ct|vbhn|cv|tb|khac)\/(?:19|20|21)\d{2}\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\/(?:part|ch|sec|art|cl|pt|app)-[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const PROCEDURE_CODE_OR_SLUG_RE = /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const HS_CODE_GROUPED_RE = /^(?:[0-9]{2}|[0-9]{4}(?:[.\s]?[0-9]{2}){0,2})$/;
const HS_CODE_DIGITS_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
const TAX_CODE_RE = /^(?:\d{10}|\d{10}-\d{3}|\d{12})$/;
const DOS_API_KEY_DETECT_RE = /dos_sk_/i;
const RFC1123_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const SECRET_FIELD_NAME_RE =
  /^(?:dos_api_key|dosapikey|api[-_]?key|apikey|api_token|apitoken|access_token|accesstoken|session_token|sessiontoken|refresh_token|refreshtoken|id_token|x-api-key|x_api_key|xapikey|authorization|password|passwd|secret|client_secret|cookie|set-cookie|private_key)$/i;

/**
 * Formats a Date into a Vietnam statutory ISO date (`YYYY-MM-DD`) in `Asia/Ho_Chi_Minh`.
 */
export function formatVietnamIsoDate(date = new Date()) {
  const target = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(target.getTime())) {
    throw new Error("Invalid Date passed to formatVietnamIsoDate");
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: VIETNAM_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(target);
}

/**
 * Builds standard hardened HTTP security headers for static taskpane assets or API JSON responses.
 */
export function buildSecurityHeaders({
  noStore = true,
  contentType = null,
  isStaticAsset = false,
  crossOriginResourcePolicy = "same-origin",
} = {}) {
  const headers = {
    "Content-Security-Policy": isStaticAsset ? STRICT_CSP_HEADER : API_CSP_HEADER,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": crossOriginResourcePolicy,
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Cache-Control": noStore ? "no-store" : "no-cache",
  };
  if (!isStaticAsset) {
    headers["X-Frame-Options"] = "DENY";
  }
  if (contentType) {
    headers["Content-Type"] = contentType;
  }
  return headers;
}

/**
 * Validates and normalizes strict CORS allowlist origins.
 * Rejects wildcard `*`, non-HTTPS remote origins, embedded credentials, paths, queries, and fragments.
 */
export function normalizeAllowedOrigins(rawOrigins = [], { allowLoopbackHttp = false } = {}) {
  const list = Array.isArray(rawOrigins)
    ? rawOrigins
    : typeof rawOrigins === "string"
      ? rawOrigins.split(",")
      : [];

  const result = new Set();
  for (const item of list) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed === "*" || trimmed.includes("*")) {
      throw new Error("CORS wildcard '*' is forbidden — configure explicit HTTPS origins only.");
    }
    if (CONTROL_OR_SPACE_RE.test(trimmed)) {
      throw new Error(`Invalid CORS origin: "${trimmed.slice(0, 64)}"`);
    }
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error(`Invalid CORS origin URL: "${trimmed.slice(0, 64)}"`);
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.origin !== trimmed) {
      throw new Error(`CORS origin must be an exact origin without path/query/credentials: "${trimmed.slice(0, 64)}"`);
    }
    const host = parsed.hostname.toLowerCase();
    const isHttps = parsed.protocol === "https:";
    const isLoopbackHttp = allowLoopbackHttp && parsed.protocol === "http:" && LOOPBACK_HOSTS.has(host);
    if (!isHttps && !isLoopbackHttp) {
      throw new Error(`CORS origin must use HTTPS: "${trimmed.slice(0, 64)}"`);
    }
    result.add(parsed.origin);
  }
  return result;
}

function matchesDosKeyRawOrDecoded(raw) {
  if (typeof raw !== "string" || !raw) return false;
  if (DOS_API_KEY_DETECT_RE.test(raw)) return true;
  let current = raw;
  for (let i = 0; i < 3; i += 1) {
    if (!current.includes("%")) break;
    // Decode only valid `%XX` hex escapes so stray literal `%` (e.g. `VAT 10% ... dos%5Fsk_abc`) never disables detection
    const decoded = current.replace(/%[0-9A-Fa-f]{2}/g, (hex) =>
      String.fromCharCode(parseInt(hex.slice(1), 16))
    );
    if (decoded === current) break;
    if (DOS_API_KEY_DETECT_RE.test(decoded)) return true;
    current = decoded;
  }
  return false;
}

/**
 * Iteratively checks whether any nested string, URL, Headers/Map/Set/URLSearchParams entry,
 * or object property contains a raw or percent-encoded `dos_sk_` API key prefix.
 * Uses an explicit work stack (zero call-stack recursion — immune to deeply nested JSON DoS).
 */
export function containsDosApiKey(value) {
  const seen = new WeakSet();
  const stack = [value];

  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current === "string") {
      if (matchesDosKeyRawOrDecoded(current)) return true;
      continue;
    }
    if (!current || typeof current !== "object") {
      continue;
    }
    if (current instanceof URL) {
      if (matchesDosKeyRawOrDecoded(current.href)) return true;
      continue;
    }
    if (seen.has(current)) {
      continue;
    }
    seen.add(current);

    if (Array.isArray(current)) {
      for (let i = 0; i < current.length; i += 1) {
        stack.push(current[i]);
      }
      continue;
    }
    if (typeof Headers !== "undefined" && current instanceof Headers) {
      for (const [k, v] of current.entries()) {
        if (matchesDosKeyRawOrDecoded(k) || matchesDosKeyRawOrDecoded(v)) return true;
      }
      continue;
    }
    if (current instanceof URLSearchParams) {
      for (const [k, v] of current.entries()) {
        if (matchesDosKeyRawOrDecoded(k) || matchesDosKeyRawOrDecoded(v)) return true;
      }
      continue;
    }
    if (current instanceof Map) {
      for (const [k, v] of current.entries()) {
        stack.push(k, v);
      }
      continue;
    }
    if (current instanceof Set) {
      for (const item of current.values()) {
        stack.push(item);
      }
      continue;
    }
    for (const [k, v] of Object.entries(current)) {
      if (matchesDosKeyRawOrDecoded(k)) return true;
      stack.push(v);
    }
  }
  return false;
}

/**
 * Redacts `DOS_API_KEY` (`dos_sk_...`), `Bearer ...` / `Basic ...` headers,
 * JSON secret fields, query secret params, and explicit caller-supplied secret literals.
 */
export function redactSecretsInString(text, extraSecrets = []) {
  let out = String(text ?? "");

  const literals = Array.from(
    new Set(
      (Array.isArray(extraSecrets) ? extraSecrets : [])
        .map((s) => (typeof s === "string" ? s.trim() : ""))
        .filter((s) => s.length >= 6)
    )
  ).sort((a, b) => b.length - a.length);

  for (const secret of literals) {
    out = out.replaceAll(secret, "[REDACTED]");
  }

  out = out
    .replace(/\b(Authorization\s*[:=]\s*)Basic\s+[A-Za-z0-9+/=._-]+/gi, "$1Basic [REDACTED]")
    .replace(/\bBasic\s+[A-Za-z0-9+/]{16,}={0,2}(?=$|[\s"',;}\]])/g, "Basic [REDACTED]")
    .replace(/Bearer\s+[^\s"',;}\]]+/gi, "Bearer [REDACTED]")
    .replace(/dos_(?:sk|pk|whsec)_[A-Za-z0-9_.-]*/gi, "dos_sk_[REDACTED]")
    .replace(
      /"(DOS_API_KEY|dos_api_key|dosApiKey|api_key|apiKey|api_token|apiToken|access_token|accessToken|session_token|sessionToken|refresh_token|refreshToken|token|password|secret|client_secret|authorization|x-api-key|x_api_key)"\s*:\s*"(?:[^"\\]|\\.)*"/gi,
      '"$1":"[REDACTED]"'
    )
    .replace(
      /\b(DOS_API_KEY|dos_api_key|dosApiKey|api_key|apiKey|api_token|apiToken|access_token|accessToken|session_token|sessionToken|refresh_token|refreshToken|token|password|secret|client_secret|authorization|x-api-key)\s*([:=])\s*[^\s&"',;}\]]+/gi,
      "$1$2[REDACTED]"
    );

  return out;
}

/**
 * Deeply redacts secrets across strings, Errors, arrays, and nested plain objects.
 */
export function redactSecrets(value, extraSecrets = [], seen = new WeakMap()) {
  if (typeof value === "string") {
    return redactSecretsInString(value, extraSecrets);
  }
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (value instanceof Error) {
    return redactSecretsInString(value.message, extraSecrets);
  }
  if (seen.has(value)) {
    return seen.get(value);
  }
  if (Array.isArray(value)) {
    const outArr = [];
    seen.set(value, outArr);
    for (const item of value) {
      outArr.push(redactSecrets(item, extraSecrets, seen));
    }
    return outArr;
  }

  const outObj = {};
  seen.set(value, outObj);
  for (const [key, val] of Object.entries(value)) {
    if (SECRET_FIELD_NAME_RE.test(key.trim())) {
      outObj[key] = "[REDACTED]";
    } else {
      outObj[key] = redactSecrets(val, extraSecrets, seen);
    }
  }
  return outObj;
}

function hasPathTraversal(pathname) {
  if (!pathname) return false;
  if (pathname.includes("..") || pathname.includes("\\")) return true;
  if (/%2e/i.test(pathname) || /%5c/i.test(pathname) || /%2f/i.test(pathname)) {
    return true;
  }
  return false;
}

function parseStrictBaseUrl(rawUrl, label) {
  if (typeof rawUrl !== "string") {
    throw new Error(`${label} must be a non-empty string`);
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed) || trimmed.includes("\\")) {
    throw new Error(`${label} is empty, too long, or contains disallowed characters`);
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${label} is not a valid URL`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${label} must not contain embedded credentials`);
  }
  if (parsed.search || parsed.hash) {
    throw new Error(`${label} must not contain query parameters or fragments`);
  }
  if (hasPathTraversal(parsed.pathname) || hasPathTraversal(trimmed.slice(parsed.origin.length))) {
    throw new Error(`${label} must not contain path traversal segments`);
  }
  return parsed;
}

/**
 * Validates and normalizes the DOS Legal Core REST v1 base URL.
 * Production strictly permits `https://api.dos.ai/v1/law` only.
 * `allowLoopback: true` is reserved strictly for local unit tests against loopback servers.
 */
export function validateDosLawBaseUrl(
  rawUrl = DEFAULT_DOS_LAW_BASE_URL,
  { allowLoopback = false } = {}
) {
  const parsed = parseStrictBaseUrl(rawUrl, "DOS_LAW_BASE_URL");
  const host = parsed.hostname.toLowerCase();
  const cleanPath = parsed.pathname.replace(/\/+$/, "");

  if (parsed.protocol === "https:" && ALLOWED_DOS_HOSTS.has(host)) {
    if (parsed.port && parsed.port !== "443") {
      throw new Error("DOS_LAW_BASE_URL must not specify a non-default port");
    }
    if (cleanPath !== "/v1/law") {
      throw new Error("DOS_LAW_BASE_URL path must be /v1/law");
    }
    return `${parsed.origin}${cleanPath}`;
  }

  if (
    allowLoopback &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    LOOPBACK_HOSTS.has(host)
  ) {
    if (cleanPath !== "/v1/law") {
      throw new Error("Loopback DOS_LAW_BASE_URL path must be /v1/law");
    }
    return `${parsed.origin}${cleanPath}`;
  }

  throw new Error(
    `DOS_LAW_BASE_URL host "${host}" or protocol "${parsed.protocol}" is not allowlisted (expected https://api.dos.ai/v1/law)`
  );
}

/**
 * Asserts a complete outbound DOS Legal Core request URL stays pinned under `/v1/law/`.
 */
export function assertAllowedDosLawRequestUrl(rawUrl, { allowLoopback = false } = {}) {
  if (
    typeof rawUrl !== "string" ||
    !rawUrl ||
    rawUrl.length > MAX_URL_LENGTH ||
    CONTROL_OR_SPACE_RE.test(rawUrl) ||
    rawUrl.includes("\\")
  ) {
    throw new Error("Blocked disallowed DOS Legal Core request URL.");
  }
  const rawPathPart = rawUrl.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]*/, "");
  const rawPathOnly = rawPathPart.split(/[?#]/)[0] || "";
  if (hasPathTraversal(rawPathOnly)) {
    throw new Error("DOS Legal Core request path must not contain traversal segments.");
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid DOS Legal Core request URL syntax.");
  }
  if (parsed.username || parsed.password || parsed.hash) {
    throw new Error("DOS Legal Core request URL must not contain credentials or fragments.");
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === "https:" && ALLOWED_DOS_HOSTS.has(host)) {
    if (parsed.port && parsed.port !== "443") {
      throw new Error("DOS Legal Core request URL must use default HTTPS port.");
    }
  } else if (
    allowLoopback &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    LOOPBACK_HOSTS.has(host)
  ) {
    // Allowed strictly for loopback tests
  } else {
    throw new Error(`Blocked outbound host "${host}" outside https://api.dos.ai/v1/law.`);
  }
  if (!parsed.pathname.startsWith("/v1/law/") || hasPathTraversal(parsed.pathname)) {
    throw new Error("DOS Legal Core request path must stay strictly under /v1/law/.");
  }
  return parsed.toString();
}

/**
 * Strictly validates an official DVCQG portal URL (`https://dichvucong.gov.vn/...`).
 */
export function sanitizeDvcqgUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed) || trimmed.includes("\\")) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) {
    return null;
  }
  if (parsed.hostname.toLowerCase() !== "dichvucong.gov.vn") {
    return null;
  }
  return parsed.href.startsWith(DVCQG_PORTAL_PREFIX) ? parsed.href : null;
}

/**
 * Strictly validates a Luat.app reference URL (`https://luat.app/...`).
 */
export function sanitizeLuatAppUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed) || trimmed.includes("\\")) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) {
    return null;
  }
  if (!ALLOWED_LUAT_APP_HOSTS.has(parsed.hostname.toLowerCase())) {
    return null;
  }
  return parsed.href.startsWith(LUAT_APP_PREFIX) ? parsed.href : null;
}

/**
 * Builds a validated `https://luat.app/law/<canonicalUri>` URL.
 */
export function buildLuatAppUriUrl(uri) {
  const validUri = validateCanonicalUri(uri);
  return sanitizeLuatAppUrl(`https://luat.app/law/${validUri}`);
}

/**
 * Strictly validates an official Vietnamese legal/tax source URL (`*.gov.vn`, `vbpl.vn`,
 * `quochoi.vn`, `anle.toaan.gov.vn`, `https://luat.app/...`, or `https://api.dos.ai/v1/law...`).
 */
export function sanitizeOfficialLegalUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed) || trimmed.includes("\\")) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host.length > 253 || !RFC1123_HOST_RE.test(host)) {
    return null;
  }
  const isGovVn = host.endsWith(".gov.vn") && host.length > ".gov.vn".length;
  const isAllowedApex =
    ALLOWED_GOV_APEX_HOSTS.has(host) ||
    Array.from(ALLOWED_GOV_APEX_HOSTS).some((apex) => host.endsWith(`.${apex}`));
  const isLuatApp = ALLOWED_LUAT_APP_HOSTS.has(host);
  const isCaseLaw = ALLOWED_CASELAW_HOSTS.has(host);
  const isDosLaw =
    ALLOWED_DOS_HOSTS.has(host) &&
    (parsed.pathname === "/v1/law" || parsed.pathname.startsWith("/v1/law/"));

  if (!isGovVn && !isAllowedApex && !isLuatApp && !isCaseLaw && !isDosLaw) {
    return null;
  }
  return parsed.href;
}

/**
 * Sanitizes an object of official deep links (e.g. GDT taxpayer & e-invoice portals).
 */
export function sanitizeOfficialDeepLinks(rawLinks) {
  if (!rawLinks || typeof rawLinks !== "object" || Array.isArray(rawLinks)) {
    return {};
  }
  const safe = {};
  for (const [key, val] of Object.entries(rawLinks)) {
    if (typeof val === "string") {
      const clean = sanitizeOfficialLegalUrl(val);
      if (clean) {
        safe[key] = clean;
      }
    }
  }
  return safe;
}

/**
 * Strips unsafe ASCII control characters, normalizes Unicode non-breaking/narrow spaces
 * (`&nbsp;` / `Intl.NumberFormat`), maps Icelandic Eth lookalikes (`Ð`/`ð` U+00D0/U+00F0 -> `Đ`/`đ`),
 * normalizes hyphens/en-dashes/minus (`‐`..`–`, `−`) to ASCII `-`, and closes spaced hyphens in
 * Vietnamese statute suffixes (`01/2021/NĐ - CP` -> `01/2021/NĐ-CP`).
 */
export function sanitizePlainText(value, maxChars = MAX_EMAIL_BODY_CHARS) {
  if (typeof value !== "string") return "";
  const cleaned = value
    .normalize("NFC")
    .replace(ASCII_CONTROL_RE, "")
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/[\u00A0\u2000-\u200A\u202F]/g, " ")
    .replace(/[\u2010-\u2013\u2212]/g, "-")
    .replace(/\u00D0/g, "Đ")
    .replace(/\u00F0/g, "đ")
    .replace(/(\/(?:N[ĐD]|TT|TTLT|Q[ĐD]|NQ|CT|PL|VBHN))[ \t]{0,2}-[ \t]{0,2}(?=[A-ZĐ])/gi, "$1-");
  return cleaned.length > maxChars ? cleaned.slice(0, maxChars) : cleaned;
}

/**
 * Validates a strict ISO calendar date (`YYYY-MM-DD`).
 */
export function validateIsoDate(rawDate, fieldName = "as_of_date") {
  if (typeof rawDate !== "string" || !ISO_DATE_RE.test(rawDate.trim())) {
    throw new Error(`${fieldName} must be an ISO date in YYYY-MM-DD format`);
  }
  const trimmed = rawDate.trim();
  const [y, m, d] = trimmed.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new Error(`${fieldName} "${trimmed}" is not a valid calendar date`);
  }
  return trimmed;
}

/**
 * Checks whether a value is a valid calendar ISO date (`YYYY-MM-DD`).
 */
export function isValidIsoDate(value) {
  try {
    validateIsoDate(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates a Canonical ELI/AKN Vietnamese Legal URI.
 */
export function validateCanonicalUri(rawUri) {
  if (typeof rawUri !== "string") {
    throw new Error("Canonical URI must be a non-empty string");
  }
  const trimmed = rawUri.trim().toLowerCase();
  if (!trimmed || trimmed.length > 256 || !CANONICAL_URI_RE.test(trimmed)) {
    throw new Error(`Invalid Canonical URI: "${trimmed.slice(0, 80)}"`);
  }
  return trimmed;
}

export function isValidCanonicalUri(rawUri) {
  try {
    validateCanonicalUri(rawUri);
    return true;
  } catch {
    return false;
  }
}

/**
 * Detects whether a document number or canonical URI refers to a consolidated VBHN text.
 */
export function isConsolidatedVbhn(value) {
  if (typeof value !== "string" || !value.trim()) {
    return false;
  }
  return /(?:^|\/|\s|-)(?:vbhn|văn\s+bản\s+hợp\s+nhất)(?:[-/\s]|$)/i.test(value);
}

/**
 * Validates a DVCQG Administrative Procedure (TTHC) code or slug (e.g., `1.001193`, `2.002043`).
 */
export function validateProcedureCodeOrSlug(rawCode) {
  if (typeof rawCode !== "string") {
    throw new Error("Procedure code or slug must be a non-empty string");
  }
  const trimmed = rawCode.trim();
  if (!PROCEDURE_CODE_OR_SLUG_RE.test(trimmed)) {
    throw new Error(`Invalid TTHC procedure code or slug: "${trimmed.slice(0, 80)}"`);
  }
  return trimmed;
}

/**
 * Formats an HS digit string (2/4/6/8 digits) into grouped display form (e.g., `8517.13.00`).
 */
export function formatHsCode(digits) {
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`;
  }
  if (digits.length === 6) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}`;
  }
  return digits;
}

/**
 * Normalizes and validates a 2, 4, 6, or 8-digit Vietnam HS code (`0901.21.10` -> `09012110`).
 */
export function normalizeHsCode(rawCode) {
  if (typeof rawCode !== "string") {
    throw new Error("HS code must be a non-empty string");
  }
  const trimmed = rawCode.trim();
  if (!trimmed || trimmed.length > 16 || !HS_CODE_GROUPED_RE.test(trimmed)) {
    throw new Error(`Invalid HS code format: "${trimmed.slice(0, 32)}"`);
  }
  const digits = trimmed.replace(/[.\s]/g, "");
  if (!HS_CODE_DIGITS_RE.test(digits)) {
    throw new Error(`HS code must contain 2, 4, 6, or 8 digits: "${trimmed.slice(0, 32)}"`);
  }
  return digits;
}

/**
 * Validates an optional HS tariff / FTA regime against the 21 canonical regimes.
 */
export function validateHsRegime(rawRegime) {
  if (rawRegime === undefined || rawRegime === null || rawRegime === "") {
    return null;
  }
  if (typeof rawRegime !== "string") {
    throw new Error("HS tariff regime must be a string");
  }
  const upper = rawRegime.trim().toUpperCase();
  if (!HS_TARIFF_REGIME_SET.has(upper)) {
    throw new Error(`Unsupported HS tariff regime "${upper}"`);
  }
  return upper;
}

/**
 * Validates a Vietnamese taxpayer MST (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD).
 */
export function validateTaxCode(rawTaxCode) {
  if (typeof rawTaxCode !== "string") {
    throw new Error("tax_code must be a string");
  }
  const trimmed = rawTaxCode.trim().replace(/\s+/g, "").replace(/[–—]/g, "-");
  if (!TAX_CODE_RE.test(trimmed)) {
    throw new Error(
      "tax_code must be a valid 10-digit MST, 10-3 branch MST (NNNNNNNNNN-NNN), or 12-digit CCCD HKD"
    );
  }
  return trimmed;
}

/**
 * Validates an optional e-invoice type.
 */
export function validateInvoiceType(rawType) {
  if (rawType === undefined || rawType === null || rawType === "") {
    return "vat_einvoice";
  }
  if (typeof rawType !== "string" || !INVOICE_TYPE_SET.has(rawType.trim())) {
    throw new Error(`invoice_type must be one of: ${INVOICE_TYPES.join(", ")}`);
  }
  return rawType.trim();
}

/**
 * Validates an optional non-negative finite number within bounds.
 * Explicitly rejects `null` so malformed JSON numeric values fail closed.
 */
export function validateOptionalNonNegativeNumber(value, fieldName, { max = 1e15 } = {}) {
  if (value === undefined || value === "") {
    return undefined;
  }
  if (value === null) {
    throw new Error(`${fieldName} must be a finite non-negative number (received null)`);
  }
  const num = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof num !== "number" || !Number.isFinite(num) || num < 0 || num > max) {
    throw new Error(`${fieldName} must be a finite non-negative number <= ${max}`);
  }
  return num;
}

/**
 * Reads a Fetch Response body up to `maxBytes`, aborting early if exceeded.
 */
export async function readBoundedText(response, maxBytes) {
  const makeSizeError = () => {
    const err = new Error(`Response exceeded maximum allowed size of ${maxBytes} bytes`);
    err.code = "RESPONSE_TOO_LARGE";
    return err;
  };
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw makeSizeError();
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw makeSizeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(
    chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))
  ).toString("utf8");
}

/**
 * Executes a strict JSON HTTP request with:
 * - pinned URL allowlist enforcement (`assertAllowedDosLawRequestUrl`)
 * - `redirect: "manual"` (all 3xx redirects rejected fail-closed)
 * - `AbortSignal.timeout(timeoutMs)`
 * - bounded response body size (`maxResponseBytes`)
 * - deep secret redaction on every error path
 */
export async function fetchJsonStrict(
  url,
  {
    method = "GET",
    headers = {},
    body = undefined,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    allowLoopback = false,
    secretsToRedact = [],
    fetchImpl = globalThis.fetch,
  } = {}
) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch API is unavailable (requires Node.js >= 20)");
  }

  const safeUrl = assertAllowedDosLawRequestUrl(url, { allowLoopback });

  const reqHeaders = {
    Accept: "application/json",
    "User-Agent": USER_AGENT,
    ...headers,
  };

  const init = {
    method,
    headers: reqHeaders,
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  };

  if (body !== undefined) {
    reqHeaders["Content-Type"] = "application/json; charset=utf-8";
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetchImpl(safeUrl, init);
  } catch (err) {
    const wrapped = new Error(
      redactSecretsInString(
        `HTTP ${method} ${safeUrl} failed: ${err?.message || String(err)}`,
        secretsToRedact
      )
    );
    wrapped.code = "UPSTREAM_NETWORK_ERROR";
    throw wrapped;
  }

  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    await response.body?.cancel?.().catch(() => {});
    const wrapped = new Error(
      redactSecretsInString(
        `HTTP ${method} ${safeUrl} blocked: unexpected redirect (${response.status}) is not permitted`,
        secretsToRedact
      )
    );
    wrapped.code = "UPSTREAM_REDIRECT_BLOCKED";
    wrapped.status = response.status;
    throw wrapped;
  }

  let rawText;
  try {
    rawText = await readBoundedText(response, maxResponseBytes);
  } catch (err) {
    const wrapped = new Error(
      redactSecretsInString(err?.message || String(err), secretsToRedact)
    );
    wrapped.code =
      err?.code === "RESPONSE_TOO_LARGE"
        ? "UPSTREAM_RESPONSE_TOO_LARGE"
        : "UPSTREAM_NETWORK_ERROR";
    throw wrapped;
  }

  let parsed = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }

  if (response.status >= 200 && response.status < 300) {
    if (!parsed || typeof parsed !== "object") {
      const wrapped = new Error("Upstream API returned invalid JSON payload.");
      wrapped.code = "UPSTREAM_INVALID_JSON";
      wrapped.status = response.status;
      throw wrapped;
    }
    return { ok: true, status: response.status, data: parsed };
  }

  const errObj = parsed && typeof parsed.error === "object" && parsed.error ? parsed.error : {};
  const errCode = redactSecretsInString(String(errObj.code || `HTTP_${response.status}`), secretsToRedact);
  const errMsg = redactSecretsInString(
    String(errObj.message || rawText.slice(0, 300) || `HTTP ${response.status}`),
    secretsToRedact
  );
  const wrapped = new Error(`Upstream API HTTP ${response.status} (${errCode}): ${errMsg}`);
  wrapped.code = errCode;
  wrapped.status = response.status;
  throw wrapped;
}
