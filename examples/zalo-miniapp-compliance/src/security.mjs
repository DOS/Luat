/**
 * Security controls, strict HTTPS URL allowlists, fail-closed SSRF/redirect guards,
 * deep secret redaction, CSP/HTTP headers, Vietnam timezone date defaults, and
 * pre-HTTP input validators for `examples/zalo-miniapp-compliance`.
 *
 * Zero third-party dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

export const PACKAGE_VERSION = "0.54.0";
export const DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law";
export const DVCQG_PORTAL_PREFIX = "https://dichvucong.gov.vn/";
export const LUAT_APP_PREFIX = "https://luat.app/";
export const USER_AGENT = `dos-law-zalo-miniapp-compliance/${PACKAGE_VERSION}`;
export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_REQUEST_BODY_BYTES = 64 * 1024; // 64 KiB for BFF JSON POST requests
export const MAX_URL_LENGTH = 2048;

export const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";
export const MODERN_EINVOICE_START_DATE = "2022-07-01";
export const LAW_48_2024_EFFECTIVE_DATE = "2025-07-01";
export const LAW_48_2024_CASHLESS_THRESHOLD_VND = 5_000_000;
export const PRE_2025_CASHLESS_THRESHOLD_VND = 20_000_000;
export const DECREE_168_2025_EFFECTIVE_DATE = "2025-07-01";

export const ALLOWED_DOS_HOSTS = Object.freeze(new Set(["api.dos.ai"]));
export const ALLOWED_LUAT_APP_HOSTS = Object.freeze(new Set(["luat.app"]));
export const ALLOWED_GOV_APEX_HOSTS = Object.freeze(new Set(["vbpl.vn", "quochoi.vn"]));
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

export const IMPORT_DUTY_REGIMES = Object.freeze(
  HS_TARIFF_REGIMES.filter((r) => r !== "EXPORT" && r !== "VAT" && r !== "SCT")
);

const IMPORT_DUTY_REGIME_SET = new Set(IMPORT_DUTY_REGIMES);

export const INVOICE_TYPES = Object.freeze([
  "vat_einvoice",
  "sales_einvoice",
  "pos_cash_register",
]);

const INVOICE_TYPE_SET = new Set(INVOICE_TYPES);

export const PROCEDURE_DRIFT_SEVERITIES = Object.freeze([
  "expired",
  "partially_repealed",
  "amended",
  "not_yet_effective",
]);

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en: "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.",
  vi: "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.",
});

export const STRICT_CSP_HEADER = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "require-trusted-types-for 'script'",
].join("; ");

const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CANONICAL_URI_RE =
  /^vn\/(?:hp|bl|luat|nq|pl|l|nd|qd|tt|ttlt|ct|vbhn|cv|tb|khac)\/(?:19|20|21)\d{2}\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\/(?:part|ch|sec|art|cl|pt|app)-[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const PROCEDURE_CODE_OR_SLUG_RE = /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const HS_CODE_GROUPED_RE = /^(?:[0-9]{2}|[0-9]{4}(?:[.\s]?[0-9]{2}){0,2})$/;
const HS_CODE_DIGITS_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
const TAX_CODE_RE = /^(?:\d{10}|\d{10}-\d{3}|\d{12})$/;
const DOS_API_KEY_DETECT_RE = /dos_sk_/i;
const SECRET_FIELD_NAME_RE =
  /^(?:dos_api_key|dosapikey|zalo_app_secret|zaloappsecret|app_secret|appsecret|api_key|apikey|api_token|apitoken|access_token|accesstoken|session_token|sessiontoken|refresh_token|refreshtoken|x-api-key|x_api_key|xapikey|authorization|password|secret)$/i;

/**
 * Formats a Date into a Vietnam statutory ISO date (`YYYY-MM-DD`) in `Asia/Ho_Chi_Minh`.
 */
export function formatVietnamIsoDate(date = new Date()) {
  const target = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(target.getTime())) {
    throw new Error("Invalid Date passed to formatVietnamIsoDate");
  }
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: VIETNAM_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(target);
}

/**
 * Builds standard hardened HTTP security headers for the BFF and static Mini App UI.
 */
export function buildSecurityHeaders({ noStore = true, contentType = null } = {}) {
  const headers = {
    "Content-Security-Policy": STRICT_CSP_HEADER,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Cache-Control": noStore ? "no-store" : "no-cache",
  };
  if (contentType) {
    headers["Content-Type"] = contentType;
  }
  return headers;
}

function matchesDosKeyRawOrDecoded(raw) {
  if (typeof raw !== "string" || !raw) return false;
  if (DOS_API_KEY_DETECT_RE.test(raw)) return true;
  let current = raw;
  for (let i = 0; i < 3; i += 1) {
    if (!current.includes("%")) break;
    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) break;
      if (DOS_API_KEY_DETECT_RE.test(decoded)) return true;
      current = decoded;
    } catch {
      break;
    }
  }
  return false;
}

/**
 * Returns true if any nested string, URL, Headers/Map/Set/URLSearchParams entry,
 * or property contains a raw or percent-encoded `dos_sk_` API key prefix.
 */
export function containsDosApiKey(value, seen = new WeakSet()) {
  if (typeof value === "string") {
    return matchesDosKeyRawOrDecoded(value);
  }
  if (!value || typeof value !== "object") {
    return false;
  }
  if (value instanceof URL) {
    return matchesDosKeyRawOrDecoded(value.href);
  }
  if (seen.has(value)) {
    return false;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((item) => containsDosApiKey(item, seen));
  }
  if (typeof Headers !== "undefined" && value instanceof Headers) {
    for (const [k, v] of value.entries()) {
      if (matchesDosKeyRawOrDecoded(k) || matchesDosKeyRawOrDecoded(v)) return true;
    }
    return false;
  }
  if (value instanceof URLSearchParams) {
    for (const [k, v] of value.entries()) {
      if (matchesDosKeyRawOrDecoded(k) || matchesDosKeyRawOrDecoded(v)) return true;
    }
    return false;
  }
  if (value instanceof Map) {
    for (const [k, v] of value.entries()) {
      if (containsDosApiKey(k, seen) || containsDosApiKey(v, seen)) return true;
    }
    return false;
  }
  if (value instanceof Set) {
    for (const item of value.values()) {
      if (containsDosApiKey(item, seen)) return true;
    }
    return false;
  }
  for (const [k, v] of Object.entries(value)) {
    if (matchesDosKeyRawOrDecoded(k) || containsDosApiKey(v, seen)) {
      return true;
    }
  }
  return false;
}

/**
 * Redacts `DOS_API_KEY` (`dos_sk_...`), `ZALO_APP_SECRET`, `Bearer ...` / `Basic ...` headers,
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
    .replace(/Basic\s+[A-Za-z0-9+/=._-]+/gi, "Basic [REDACTED]")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/dos_sk_[A-Za-z0-9_.-]*/gi, "dos_sk_[REDACTED]")
    .replace(
      /"(dos_api_key|dosApiKey|zalo_app_secret|zaloAppSecret|app_secret|appSecret|api_key|apiKey|api_token|apiToken|access_token|accessToken|session_token|sessionToken|refresh_token|refreshToken|token|password|secret|authorization|x-api-key|x_api_key)"\s*:\s*"(?:[^"\\]|\\.)*"/gi,
      '"$1":"[REDACTED]"'
    )
    .replace(
      /\b(dos_api_key|dosApiKey|zalo_app_secret|zaloAppSecret|app_secret|appSecret|api_key|apiKey|api_token|apiToken|access_token|accessToken|session_token|sessionToken|refresh_token|refreshToken|token|password|secret|authorization)\s*=\s*[^\s&"',;]+/gi,
      "$1=[REDACTED]"
    )
    .replace(/\b(?:zalo_secret|secret)_[A-Za-z0-9_.-]{8,}/gi, "secret_[REDACTED]");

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

function parseStrictBaseUrl(rawUrl, label) {
  if (typeof rawUrl !== "string") {
    throw new Error(`${label} must be a non-empty string`);
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    throw new Error(`${label} is empty, too long, or contains whitespace/control characters`);
  }
  if (/(?:^|\/)\.\.(?:\/|$)/.test(trimmed)) {
    throw new Error(`${label} must not contain path traversal segments`);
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
  if (parsed.pathname.includes("..")) {
    throw new Error(`${label} must not contain path traversal segments`);
  }
  return parsed;
}

/**
 * Validates and normalizes the DOS Legal Core REST v1 base URL.
 * Allows ONLY `https://api.dos.ai/v1/law`, plus exact loopback HTTP/HTTPS
 * exclusively when `allowLoopback: true` (for offline loopback tests).
 */
export function validateDosLawBaseUrl(
  rawUrl = DEFAULT_DOS_LAW_BASE_URL,
  { allowLoopback = false } = {}
) {
  const parsed = parseStrictBaseUrl(rawUrl, "DOS_LAW_BASE_URL");
  const host = parsed.hostname.toLowerCase();
  const cleanPath = parsed.pathname.replace(/\/+$/, "");

  if (parsed.protocol === "https:" && ALLOWED_DOS_HOSTS.has(host)) {
    if (parsed.port) {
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
 * Strictly validates a DVCQG TTHC portal URL (`https://dichvucong.gov.vn/...`).
 * Returns `null` if invalid or off-origin.
 */
export function sanitizeDvcqgUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
    return null;
  }
  if (parsed.hostname.toLowerCase() !== "dichvucong.gov.vn") {
    return null;
  }
  if (!parsed.href.startsWith(DVCQG_PORTAL_PREFIX)) {
    return null;
  }
  return parsed.href;
}

/**
 * Strictly validates a Luat.app reference URL (`https://luat.app/...`).
 * Returns `null` if invalid or off-origin.
 */
export function sanitizeLuatAppUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
    return null;
  }
  if (!ALLOWED_LUAT_APP_HOSTS.has(parsed.hostname.toLowerCase())) {
    return null;
  }
  if (!parsed.href.startsWith(LUAT_APP_PREFIX)) {
    return null;
  }
  return parsed.href;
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
 * `quochoi.vn`, `https://luat.app/...`, or `https://api.dos.ai/v1/law...`).
 * Returns `null` if invalid or off-origin.
 */
export function sanitizeOfficialLegalUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
      host
    )
  ) {
    return null;
  }
  const isGovVn = host.endsWith(".gov.vn") && host.length > ".gov.vn".length;
  const isAllowedApex =
    ALLOWED_GOV_APEX_HOSTS.has(host) ||
    Array.from(ALLOWED_GOV_APEX_HOSTS).some((apex) => host.endsWith(`.${apex}`));
  const isLuatApp = ALLOWED_LUAT_APP_HOSTS.has(host);
  const isDosLaw =
    ALLOWED_DOS_HOSTS.has(host) &&
    (parsed.pathname === "/v1/law" || parsed.pathname.startsWith("/v1/law/"));

  if (!isGovVn && !isAllowedApex && !isLuatApp && !isDosLaw) {
    return null;
  }
  return parsed.href;
}

/**
 * Sanitizes an object of official deep links (e.g. GDT taxpayer & invoice portals).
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
 * Validates a Canonical ELI/AKN Vietnamese Legal URI.
 */
export function validateCanonicalUri(rawUri) {
  if (typeof rawUri !== "string") {
    throw new Error("Canonical URI must be a non-empty string");
  }
  const trimmed = rawUri.trim();
  if (!trimmed || trimmed.length > 256 || !CANONICAL_URI_RE.test(trimmed)) {
    throw new Error(`Invalid Canonical URI: "${trimmed.slice(0, 80)}"`);
  }
  return trimmed;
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
 * Normalizes and validates a 2, 4, 6, or 8-digit Vietnam HS code (e.g., `0901.21.10` -> `09012110`).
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
 * Normalizes and validates an exact 8-digit Vietnam national tariff line HS code for calculation.
 */
export function validateHsCode8(rawCode) {
  const digits = normalizeHsCode(rawCode);
  if (digits.length !== 8) {
    throw new Error(
      `Import duty calculation requires an exact 8-digit Vietnam HS code (got "${digits}")`
    );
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
 * Validates an optional import duty regime for `POST /hs-codes/calculate` (MFN, NORMAL, or 16 FTAs;
 * rejects non-import-duty schedules VAT, SCT, EXPORT to prevent double-taxation or zero-duty bugs).
 */
export function validateImportDutyRegime(rawRegime) {
  if (rawRegime === undefined || rawRegime === "") {
    return "MFN";
  }
  if (typeof rawRegime !== "string") {
    throw new Error("HS import duty regime must be a string");
  }
  const upper = rawRegime.trim().toUpperCase();
  if (!IMPORT_DUTY_REGIME_SET.has(upper)) {
    throw new Error(
      `Unsupported import duty regime "${upper}" for calculation (use MFN, NORMAL, or one of the 16 FTA regimes; VAT/SCT/EXPORT are not import duty regimes)`
    );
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
  const trimmed = rawTaxCode.trim();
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
    throw new Error(
      `invoice_type must be one of: ${INVOICE_TYPES.join(", ")}`
    );
  }
  return rawType.trim();
}

/**
 * Validates a strictly positive finite number within bounds.
 */
export function validatePositiveNumber(value, fieldName, { max = 1e15 } = {}) {
  const num = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof num !== "number" || !Number.isFinite(num) || num <= 0 || num > max) {
    throw new Error(`${fieldName} must be a finite positive number <= ${max}`);
  }
  return num;
}

/**
 * Validates an optional non-negative finite number within bounds.
 * Explicitly rejects `null` so malformed JSON numeric values (`NaN` -> `null`) fail closed.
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
 * Validates an optional percentage within `0..max`.
 * Explicitly rejects `null` so malformed JSON numeric values fail closed.
 */
export function validateOptionalPct(value, fieldName, { max = 100 } = {}) {
  if (value === undefined || value === "") {
    return undefined;
  }
  if (value === null) {
    throw new Error(`${fieldName} must be a finite percentage between 0 and ${max} (received null)`);
  }
  const num = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof num !== "number" || !Number.isFinite(num) || num < 0 || num > max) {
    throw new Error(`${fieldName} must be a finite percentage between 0 and ${max}`);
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
  if (!response.body) {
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
    secretsToRedact = [],
    fetchImpl = globalThis.fetch,
  } = {}
) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch API is unavailable (requires Node.js >= 20)");
  }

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
    response = await fetchImpl(url, init);
  } catch (err) {
    const wrapped = new Error(
      redactSecretsInString(
        `HTTP ${method} ${url} failed: ${err?.message || String(err)}`,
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
        `HTTP ${method} ${url} blocked: unexpected redirect (${response.status}) is not permitted`,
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

  if (!response.ok) {
    const snippet = redactSecretsInString(rawText.slice(0, 300), secretsToRedact);
    const error = new Error(
      redactSecretsInString(
        `HTTP ${response.status} from ${method} ${url}: ${snippet}`,
        secretsToRedact
      )
    );
    error.status = response.status;
    let parsedErr = null;
    try {
      parsedErr = rawText.trim() ? JSON.parse(rawText) : null;
      if (parsedErr && typeof parsedErr === "object") {
        error.upstreamError = redactSecrets(parsedErr, secretsToRedact);
      }
    } catch {
      // Ignore non-JSON error body
    }
    const upstreamCode = parsedErr?.code || parsedErr?.error?.code;
    error.code =
      response.status === 402 || upstreamCode === "EXECUTION_GATE_BLOCKED"
        ? "EXECUTION_GATE_BLOCKED"
        : "UPSTREAM_HTTP_ERROR";
    throw error;
  }

  if (!rawText.trim()) {
    return {};
  }

  try {
    return JSON.parse(rawText);
  } catch (err) {
    const wrapped = new Error(
      redactSecretsInString(
        `Invalid JSON response from ${method} ${url}: ${err?.message || String(err)}`,
        secretsToRedact
      )
    );
    wrapped.code = "UPSTREAM_INVALID_JSON";
    throw wrapped;
  }
}
