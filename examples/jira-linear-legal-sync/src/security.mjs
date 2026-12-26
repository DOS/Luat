/**
 * Security controls, strict HTTPS URL allowlists, fail-closed SSRF/redirect guards,
 * weak/placeholder secret rejection, deep secret redaction, and bounded non-evicting
 * `in_flight`/`done` replay cache for `examples/jira-linear-legal-sync`.
 *
 * Zero third-party dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import net from "node:net";

export const USER_AGENT = "dos-law-jira-linear-legal-sync/0.54.0";
export const DEFAULT_REPLAY_TOLERANCE_SECONDS = 300;
export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024; // 1 MiB hard cap
export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_URL_LENGTH = 2048;
export const MIN_SECRET_LENGTH = 16;
export const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";

export const DEFAULT_LINEAR_API_URL = "https://api.linear.app/graphql";
export const CANONICAL_LUAT_ORIGIN = "https://luat.app/";
export const CANONICAL_DVCQG_ORIGIN = "https://dichvucong.gov.vn/";
export const CANONICAL_CASE_LAW_ORIGIN = "https://anle.toaan.gov.vn/";

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en:
    "Not legal advice, not tax advice, and not professional advice. " +
    "For general legal and compliance tracking only — verify statutory effectiveness on https://luat.app/, " +
    "Administrative Procedures (TTHC) on https://dichvucong.gov.vn/, and Supreme People's Court Precedents " +
    "(Án lệ) on https://anle.toaan.gov.vn/, and consult a licensed lawyer or certified tax adviser before acting.",
  vi:
    "Không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. " +
    "Thông tin chỉ phục vụ theo dõi tuân thủ chung — vui lòng đối chiếu hiệu lực văn bản tại https://luat.app/, " +
    "Thủ tục hành chính (TTHC) tại https://dichvucong.gov.vn/, và Án lệ TANDTC tại https://anle.toaan.gov.vn/, " +
    "đồng thời tham khảo luật sư hoặc chuyên gia thuế có giấy phép trước khi quyết định.",
});

export const VBHN_SEPARATION_NOTICE = Object.freeze({
  en:
    "VBHN Separation Notice: Always cite and track operative amending/repealing legal acts " +
    "(e.g., Decree 168/2025/NĐ-CP superseding Decree 01/2021/NĐ-CP) for legal effectiveness and statutory deadlines. " +
    "Consolidated texts (Văn bản hợp nhất — VBHN) are reference-only aids and do not independently alter statutory validity.",
  vi:
    "Lưu ý tách bạch VBHN: Luôn trích dẫn và theo dõi văn bản quy phạm pháp luật gốc / văn bản sửa đổi, thay thế " +
    "(ví dụ: Nghị định 168/2025/NĐ-CP thay thế Nghị định 01/2021/NĐ-CP) để xác định hiệu lực và thời hạn tuân thủ. " +
    "Văn bản hợp nhất (VBHN) chỉ mang tính tham khảo và không tự làm thay đổi hiệu lực pháp lý.",
});

const ASCII_CONTROL_RE = /[\u0000-\u001F\u007F]/;
const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAX_CODE_RE = /^(?:\d{10}|\d{10}-\d{3}|\d{12})$/;
const ATLASSIAN_SITE_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net$/;
const CANONICAL_DOC_URI_RE =
  /^vn\/(?:hp|bl|luat|nq|pl|l|nd|qd|tt|ttlt|ct|vbhn|cv|tb|khac)\/(?:19|20|21)\d{2}\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const CANONICAL_NODE_URI_RE =
  /^vn\/(?:hp|bl|luat|nq|pl|l|nd|qd|tt|ttlt|ct|vbhn|cv|tb|khac)\/(?:19|20|21)\d{2}\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\/(?:part|ch|sec|art|cl|pt|app)-[a-z0-9-]+)*$/;

const PLACEHOLDER_SECRET_MARKERS = Object.freeze([
  "changeme",
  "change-me",
  "change_me",
  "replace-me",
  "replace_me",
  "replaceme",
  "replace_with",
  "replace-with",
  "placeholder",
  "your-secret",
  "your_secret",
  "your-token",
  "your_token",
  "your-key",
  "your_key",
  "your-site",
  "example",
  "dummy",
  "sample-secret",
  "sample_secret",
  "default-secret",
  "default_secret",
  "test-secret",
  "test_secret",
  "secret123",
  "password",
  "12345678",
  "00000000",
  "xxxxxxxx",
]);

const SENSITIVE_OBJECT_KEY_RE =
  /^(?:authorization|x-api-key|x-dos-legal-signature|cookie|set-cookie|dos_legal_webhook_secret|jira_api_token|linear_api_key|signing_secret(?:_once)?|(?:[a-z0-9_-]*[-_])?(?:api[-_]?key|api[-_]?token|secret|token|password|credential)|[a-z0-9]*(?:ApiKey|ApiToken|Secret|Token|Password|Credential))$/i;

const JSON_SECRET_KEYS =
  "authorization|x-api-key|x-dos-legal-signature|cookie|set-cookie|dos_legal_webhook_secret|jira_api_token|linear_api_key|signing_secret(?:_once)?|[a-z0-9_-]*(?:api[_-]?key|api[_-]?token|secret|token|password|credential)";

// Matches plain serialized JSON secret properties inside strings/errors.
const PLAIN_JSON_SECRET_RE = new RegExp(
  `(")(${JSON_SECRET_KEYS})\\1\\s*:\\s*"(?:\\\\.|[^"\\\\])*"`,
  "gi",
);

// Matches backslash-escaped JSON secret properties without swallowing sibling keys.
const ESCAPED_JSON_SECRET_RE = new RegExp(
  `(\\\\")(${JSON_SECRET_KEYS})\\1\\s*:\\s*\\\\"(?:\\\\\\\\|\\\\[^"]|[^"\\\\])*\\\\"`,
  "gi",
);

// Matches Authorization header patterns (including optional multi-token auth scheme prefix).
const AUTH_KV_SECRET_RE =
  /\b(Authorization)\s*([:=])\s*(?:"[^"]*"|'[^']*'|(?:\b[A-Za-z][A-Za-z0-9._-]*\s+)?[^\s,;}\]]+)/gi;

// Matches single-token key=value or Header: value patterns for sensitive credentials.
const KV_SECRET_RE =
  /\b(DOS_LEGAL_WEBHOOK_SECRET|JIRA_API_TOKEN|LINEAR_API_KEY|X-DOS-Legal-Signature)\s*([:=])\s*(?:"[^"]*"|'[^']*'|[^\s,;}\]]+)/gi;

const KNOWN_SECRET_PREFIX_RE = /^(?:dos_(?:sk|pk|whsec)_|whsec_|lin_api_|ATATT3x)/;

/**
 * Convert raw body input (`Buffer`, `Uint8Array`/TypedArray view, or string) into a `Buffer`.
 */
export function toRawBodyBuffer(rawBody) {
  if (Buffer.isBuffer(rawBody)) {
    return rawBody;
  }
  if (ArrayBuffer.isView(rawBody)) {
    return Buffer.from(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength);
  }
  return Buffer.from(String(rawBody ?? ""), "utf8");
}

// ---------------------------------------------------------------------------
// Weak / Placeholder Secret Rejection
// ---------------------------------------------------------------------------

function stripKnownSecretPrefix(value) {
  return value.replace(KNOWN_SECRET_PREFIX_RE, "");
}

function hasLowEntropy(value) {
  const core = stripKnownSecretPrefix(value);
  if (core.length < 8) return true;
  const uniqueChars = new Set(core).size;
  if (uniqueChars < 4) return true;
  // Detect simple repeating 1..4 char patterns (e.g., "abcdabcdabcdabcd")
  for (let period = 1; period <= 4; period += 1) {
    const unit = core.slice(0, period);
    if (unit.repeat(Math.ceil(core.length / period)).slice(0, core.length) === core) {
      return true;
    }
  }
  return false;
}

/**
 * Validates that a webhook signing secret is >= 16 characters, has sufficient entropy,
 * and does not match `.env.example` or common placeholder values.
 */
export function assertStrongSecret(secret, label = "DOS_LEGAL_WEBHOOK_SECRET") {
  if (typeof secret !== "string") {
    throw new Error(`${label} is required and must be a string.`);
  }
  const trimmed = secret.trim();
  if (trimmed.length < MIN_SECRET_LENGTH) {
    throw new Error(`${label} must be at least ${MIN_SECRET_LENGTH} characters.`);
  }
  if (ASCII_CONTROL_RE.test(trimmed)) {
    throw new Error(`${label} must not contain control characters.`);
  }
  if ((trimmed.startsWith("<") && trimmed.endsWith(">")) || (trimmed.startsWith("${") && trimmed.endsWith("}"))) {
    throw new Error(`${label} must not be a template placeholder.`);
  }
  const lower = trimmed.toLowerCase();
  for (const marker of PLACEHOLDER_SECRET_MARKERS) {
    if (lower.includes(marker)) {
      throw new Error(`${label} must not contain placeholder marker "${marker}".`);
    }
  }
  if (hasLowEntropy(trimmed)) {
    throw new Error(`${label} has insufficient entropy.`);
  }
  return trimmed;
}

/**
 * Validates an outbound API credential (`JIRA_API_TOKEN`, `LINEAR_API_KEY`) against empty,
 * control-character, and `.env.example` placeholder values.
 */
export function assertNonPlaceholderCredential(secret, label = "API credential") {
  if (typeof secret !== "string") {
    throw new Error(`${label} is required and must be a string.`);
  }
  const trimmed = secret.trim();
  if (trimmed.length < 8) {
    throw new Error(`${label} must be at least 8 characters.`);
  }
  if (ASCII_CONTROL_RE.test(trimmed)) {
    throw new Error(`${label} must not contain control characters.`);
  }
  if ((trimmed.startsWith("<") && trimmed.endsWith(">")) || (trimmed.startsWith("${") && trimmed.endsWith("}"))) {
    throw new Error(`${label} must not be a template placeholder.`);
  }
  const lower = trimmed.toLowerCase();
  for (const marker of PLACEHOLDER_SECRET_MARKERS) {
    if (lower.includes(marker)) {
      throw new Error(`${label} must not contain placeholder marker "${marker}".`);
    }
  }
  if (hasLowEntropy(trimmed)) {
    throw new Error(`${label} has insufficient entropy.`);
  }
  return trimmed;
}

// ---------------------------------------------------------------------------
// Deep Secret Redaction
// ---------------------------------------------------------------------------

function normalizeExtraSecrets(extraSecrets) {
  return Array.from(
    new Set(
      (Array.isArray(extraSecrets) ? extraSecrets : [])
        .map((s) => (typeof s === "string" ? s.trim() : ""))
        .filter((s) => s.length >= 6),
    ),
  ).sort((a, b) => b.length - a.length);
}

function redactStringValue(rawText, literals) {
  // Redact exact caller-supplied secret literals FIRST so prefix regexes cannot
  // partially mutate base64 (`+`, `/`, `=`) or colon-delimited tokens and leak suffixes.
  let out = rawText;
  for (const secret of literals) {
    out = out.replaceAll(secret, "[REDACTED]");
  }

  out = out
    .replace(ESCAPED_JSON_SECRET_RE, (_m, q, key) => `${q}${key}${q}:${q}[REDACTED]${q}`)
    .replace(PLAIN_JSON_SECRET_RE, (_m, q, key) => `${q}${key}${q}:${q}[REDACTED]${q}`)
    .replace(/\bBearer\s+[^\s"',;}\]]+/gi, "Bearer [REDACTED]")
    .replace(/\bBasic\s+[A-Za-z0-9+/=]{6,}/gi, "Basic [REDACTED]")
    .replace(AUTH_KV_SECRET_RE, (_m, key, sep) => `${key}${sep}[REDACTED]`)
    .replace(KV_SECRET_RE, (_m, key, sep) => `${key}${sep}[REDACTED]`)
    .replace(/\bdos_(?:sk|pk|whsec)_[^\s"',;}\]]{4,}/g, "[REDACTED_DOS_KEY]")
    .replace(/\bwhsec_[^\s"',;}\]]{4,}/g, "whsec_[REDACTED]")
    .replace(/\bATATT3x[^\s"',;}\]]{8,}/g, "ATATT3x[REDACTED]")
    .replace(/\blin_api_[^\s"',;}\]]{4,}/g, "lin_api_[REDACTED]")
    .replace(/\bv1=[0-9a-fA-F]{32,}\b/g, "v1=[REDACTED_SIG]");

  return out;
}

/**
 * Deeply redacts `DOS_LEGAL_WEBHOOK_SECRET`, `JIRA_API_TOKEN`, `LINEAR_API_KEY`,
 * `Authorization`, `Basic ...`, `Bearer ...`, `v1=...` signatures, serialized JSON secret fields
 * inside strings/errors, and caller-supplied literal secrets across strings, Errors, arrays, and objects.
 */
export function redactSecrets(input, extraSecrets = [], seen = new WeakSet()) {
  const literals = normalizeExtraSecrets(extraSecrets);

  if (typeof input === "string") {
    return redactStringValue(input, literals);
  }

  if (input === null || input === undefined || typeof input !== "object") {
    return input;
  }

  if (seen.has(input)) {
    return "[Circular]";
  }
  seen.add(input);

  if (input instanceof Error) {
    const out = {
      name: input.name,
      message: redactStringValue(String(input.message ?? ""), literals),
    };
    if (input.code !== undefined) {
      out.code = redactSecrets(input.code, literals, seen);
    }
    if (input.status !== undefined) {
      out.status = input.status;
    }
    if (input.cause !== undefined) {
      out.cause = redactSecrets(input.cause, literals, seen);
    }
    return out;
  }

  if (Array.isArray(input)) {
    return input.map((item) => redactSecrets(item, literals, seen));
  }

  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (SENSITIVE_OBJECT_KEY_RE.test(key)) {
      out[key] = "[REDACTED]";
    } else {
      out[key] = redactSecrets(value, literals, seen);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Strict HTTPS URL Allowlists & SSRF Guards
// ---------------------------------------------------------------------------

function isPrivateOrBlockedIpv4(ip) {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918
  if (a === 192 && b === 168) return true; // RFC 1918
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isPrivateOrBlockedIpv6(rawIp) {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, "");
  if (ip === "::1" || ip === "::") return true;
  if (ip.startsWith("fc") || ip.startsWith("fd")) return true; // ULA
  if (/^fe[89ab]/.test(ip)) return true; // Link-local
  if (ip.startsWith("ff")) return true; // Multicast
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice(7);
    if (net.isIP(mapped) === 4) {
      return isPrivateOrBlockedIpv4(mapped);
    }
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      return isPrivateOrBlockedIpv4(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
    }
    return true;
  }
  return false;
}

function isLoopbackHost(hostname) {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1" || lower === "[::1]";
}

function parseStrictBaseUrl(rawUrl, label) {
  if (typeof rawUrl !== "string") {
    throw new Error(`${label} must be a non-empty string.`);
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    throw new Error(`${label} is empty, too long, or contains whitespace/control characters.`);
  }
  if (/(?:^|\/)\.\.(?:\/|$)/.test(trimmed)) {
    throw new Error(`${label} must not contain path traversal segments.`);
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${label} is not a valid URL.`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${label} must not contain embedded credentials.`);
  }
  if (parsed.search || parsed.hash) {
    throw new Error(`${label} must not contain query parameters or fragments.`);
  }
  if (parsed.pathname.includes("..")) {
    throw new Error(`${label} must not contain path traversal segments.`);
  }
  return parsed;
}

function assertPublicHostname(hostname, label) {
  const bare = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    bare === "metadata.google.internal" ||
    bare.endsWith(".internal") ||
    bare.endsWith(".local") ||
    bare.endsWith(".localhost")
  ) {
    throw new Error(`SSRF guard: ${label} blocked internal hostname "${hostname}".`);
  }
  const ipVer = net.isIP(bare);
  if (ipVer === 4 && isPrivateOrBlockedIpv4(bare)) {
    throw new Error(`SSRF guard: ${label} blocked private or reserved IPv4 "${bare}".`);
  }
  if (ipVer === 6 && isPrivateOrBlockedIpv6(bare)) {
    throw new Error(`SSRF guard: ${label} blocked private or reserved IPv6 "${bare}".`);
  }
}

/**
 * Validates and normalizes Jira Cloud REST API v3 base URL:
 *   `https://<site>.atlassian.net/rest/api/3/` (normalized without trailing slash).
 * Loopback HTTP/HTTPS is permitted ONLY when `{ allowLoopback: true }` is explicitly set for tests.
 */
export function validateJiraBaseUrl(rawUrl, { allowLoopback = false } = {}) {
  const parsed = parseStrictBaseUrl(rawUrl, "JIRA_BASE_URL");
  const hostname = parsed.hostname.toLowerCase();
  const cleanPath = parsed.pathname.replace(/\/+$/, "");

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`SSRF guard: JIRA_BASE_URL unsupported protocol "${parsed.protocol}".`);
  }

  if (isLoopbackHost(hostname)) {
    if (!allowLoopback) {
      throw new Error("SSRF guard: loopback JIRA_BASE_URL requires explicit allowLoopback opt-in.");
    }
    if (cleanPath !== "/rest/api/3") {
      throw new Error("Loopback JIRA_BASE_URL path must be /rest/api/3.");
    }
    return `${parsed.origin}${cleanPath}`;
  }

  if (parsed.protocol !== "https:") {
    throw new Error("SSRF guard: JIRA_BASE_URL must use https://.");
  }
  assertPublicHostname(hostname, "JIRA_BASE_URL");

  if (!ATLASSIAN_SITE_RE.test(hostname)) {
    throw new Error(
      `SSRF guard: JIRA_BASE_URL host "${hostname}" is not allowlisted (expected https://<site>.atlassian.net/rest/api/3/).`,
    );
  }
  if (parsed.port && parsed.port !== "443") {
    throw new Error("SSRF guard: JIRA_BASE_URL must not specify a non-default port.");
  }
  if (cleanPath !== "/rest/api/3") {
    throw new Error("JIRA_BASE_URL path must be /rest/api/3.");
  }
  return `${parsed.origin}${cleanPath}`;
}

/**
 * Validates and normalizes Linear GraphQL API URL:
 *   `https://api.linear.app/graphql`.
 * Loopback HTTP/HTTPS is permitted ONLY when `{ allowLoopback: true }` is explicitly set for tests.
 */
export function validateLinearApiUrl(rawUrl = DEFAULT_LINEAR_API_URL, { allowLoopback = false } = {}) {
  const parsed = parseStrictBaseUrl(rawUrl, "LINEAR_API_URL");
  const hostname = parsed.hostname.toLowerCase();
  const cleanPath = parsed.pathname.replace(/\/+$/, "");

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`SSRF guard: LINEAR_API_URL unsupported protocol "${parsed.protocol}".`);
  }

  if (isLoopbackHost(hostname)) {
    if (!allowLoopback) {
      throw new Error("SSRF guard: loopback LINEAR_API_URL requires explicit allowLoopback opt-in.");
    }
    if (cleanPath !== "/graphql") {
      throw new Error("Loopback LINEAR_API_URL path must be /graphql.");
    }
    return `${parsed.origin}${cleanPath}`;
  }

  if (parsed.protocol !== "https:") {
    throw new Error("SSRF guard: LINEAR_API_URL must use https://.");
  }
  assertPublicHostname(hostname, "LINEAR_API_URL");

  if (hostname !== "api.linear.app") {
    throw new Error(
      `SSRF guard: LINEAR_API_URL host "${hostname}" is not allowlisted (expected https://api.linear.app/graphql).`,
    );
  }
  if (parsed.port && parsed.port !== "443") {
    throw new Error("SSRF guard: LINEAR_API_URL must not specify a non-default port.");
  }
  if (cleanPath !== "/graphql") {
    throw new Error("LINEAR_API_URL path must be /graphql.");
  }
  return `${parsed.origin}${cleanPath}`;
}

function sanitizeExactOriginUrl(rawUrl, expectedHost, expectedOriginPrefix) {
  if (typeof rawUrl !== "string" || ASCII_CONTROL_RE.test(rawUrl)) {
    return null;
  }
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
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== expectedHost ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.port !== "" && parsed.port !== "443")
  ) {
    return null;
  }
  const normalized = parsed.toString();
  return normalized.startsWith(expectedOriginPrefix) ? normalized : null;
}

export function sanitizeLuatAppUrl(rawUrl) {
  return sanitizeExactOriginUrl(rawUrl, "luat.app", CANONICAL_LUAT_ORIGIN);
}

export function sanitizeDvcqgUrl(rawUrl) {
  return sanitizeExactOriginUrl(rawUrl, "dichvucong.gov.vn", CANONICAL_DVCQG_ORIGIN);
}

export function sanitizeCaseLawUrl(rawUrl) {
  return sanitizeExactOriginUrl(rawUrl, "anle.toaan.gov.vn", CANONICAL_CASE_LAW_ORIGIN);
}

/**
 * Strictly allowlists clickable legal reference URLs to:
 * - `https://luat.app/`
 * - `https://dichvucong.gov.vn/`
 * - `https://anle.toaan.gov.vn/`
 * Returns `null` for any off-origin, non-HTTPS, or malformed URL.
 */
export function sanitizeAllowedReferenceUrl(rawUrl) {
  return sanitizeLuatAppUrl(rawUrl) ?? sanitizeDvcqgUrl(rawUrl) ?? sanitizeCaseLawUrl(rawUrl);
}

/**
 * Builds an allowlisted `https://luat.app/` deep link from a validated Canonical ELI/AKN URI.
 */
export function buildCanonicalLuatUrl(canonicalUri) {
  if (typeof canonicalUri !== "string" || !CANONICAL_NODE_URI_RE.test(canonicalUri.trim())) {
    return null;
  }
  const clean = canonicalUri.trim();
  return sanitizeLuatAppUrl(`${CANONICAL_LUAT_ORIGIN}uri/${clean}`);
}

// ---------------------------------------------------------------------------
// Date, Timezone (#546), and Schema Field Validators
// ---------------------------------------------------------------------------

/**
 * Formats a Date as `YYYY-MM-DD` in Vietnam time (`Asia/Ho_Chi_Minh`, UTC+7).
 */
export function formatVietnamIsoDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: VIETNAM_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

export function isValidIsoDate(raw) {
  if (typeof raw !== "string") return false;
  const match = ISO_DATE_RE.exec(raw);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1945 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

export function validateIsoDate(raw, fieldName = "date") {
  const trimmed = typeof raw === "string" ? raw.trim() : raw;
  if (!isValidIsoDate(trimmed)) {
    throw new Error(`${fieldName} must be a valid calendar date in YYYY-MM-DD format.`);
  }
  return trimmed;
}

export function isValidUuid(value) {
  return typeof value === "string" && UUID_RE.test(value);
}

export function isValidCanonicalDocUri(value) {
  return typeof value === "string" && value.length >= 8 && value.length <= 256 && CANONICAL_DOC_URI_RE.test(value);
}

export function isValidCanonicalNodeUri(value) {
  return typeof value === "string" && value.length >= 8 && value.length <= 256 && CANONICAL_NODE_URI_RE.test(value);
}

export function isValidTaxCode(value) {
  return typeof value === "string" && TAX_CODE_RE.test(value);
}

// ---------------------------------------------------------------------------
// Fail-Closed Outbound JSON HTTP Client (`redirect: "manual"`, size cap, timeout)
// ---------------------------------------------------------------------------

async function readBoundedResponseText(response, maxBytes) {
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      const err = new Error(`Upstream response exceeded maximum allowed size of ${maxBytes} bytes.`);
      err.code = "UPSTREAM_RESPONSE_TOO_LARGE";
      throw err;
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
        const err = new Error(`Upstream response exceeded maximum allowed size of ${maxBytes} bytes.`);
        err.code = "UPSTREAM_RESPONSE_TOO_LARGE";
        throw err;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString("utf8");
}

/**
 * Executes a strict outbound JSON HTTP request with:
 * - `redirect: "manual"` + fail-closed rejection of any 3xx / redirected response (SSRF guard)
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
  } = {},
) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch API is unavailable (requires Node.js >= 20).");
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("timeoutMs must be a positive number.");
  }
  if (!Number.isFinite(maxResponseBytes) || maxResponseBytes <= 0) {
    throw new Error("maxResponseBytes must be a positive number.");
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
    reqHeaders["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetchImpl(url, init);
  } catch (err) {
    const wrapped = new Error(
      redactSecrets(`HTTP ${method} ${url} failed: ${err?.message || String(err)}`, secretsToRedact),
    );
    wrapped.code = err?.name === "TimeoutError" ? "UPSTREAM_TIMEOUT" : "UPSTREAM_NETWORK_ERROR";
    throw wrapped;
  }

  if (
    response.type === "opaqueredirect" ||
    response.redirected ||
    (response.status >= 300 && response.status < 400)
  ) {
    await response.body?.cancel?.().catch(() => {});
    const err = new Error(
      redactSecrets(
        `HTTP ${method} ${url} blocked by SSRF guard: unexpected redirect (${response.status}).`,
        secretsToRedact,
      ),
    );
    err.code = "UPSTREAM_REDIRECT_BLOCKED";
    err.status = response.status;
    throw err;
  }

  let rawText;
  try {
    rawText = await readBoundedResponseText(response, maxResponseBytes);
  } catch (err) {
    const wrapped = new Error(redactSecrets(err?.message || String(err), secretsToRedact));
    wrapped.code = err?.code || "UPSTREAM_READ_ERROR";
    wrapped.status = response.status;
    throw wrapped;
  }

  if (!response.ok) {
    const snippet = redactSecrets(rawText.slice(0, 400), secretsToRedact);
    const err = new Error(
      redactSecrets(`HTTP ${response.status} from ${method} ${url}: ${snippet}`, secretsToRedact),
    );
    err.code = `UPSTREAM_HTTP_${response.status}`;
    err.status = response.status;
    throw err;
  }

  if (!rawText.trim()) {
    return {};
  }

  try {
    return JSON.parse(rawText);
  } catch (err) {
    const wrapped = new Error(
      redactSecrets(`Invalid JSON response from ${method} ${url}: ${err?.message || String(err)}`, secretsToRedact),
    );
    wrapped.code = "UPSTREAM_INVALID_JSON";
    wrapped.status = response.status;
    throw wrapped;
  }
}

// ---------------------------------------------------------------------------
// Bounded `in_flight` / `done` Deduplication Cache (NEVER evicts `in_flight`)
// ---------------------------------------------------------------------------

/**
 * Bounded TTL deduplication cache for `X-DOS-Legal-Delivery-Id` values.
 *
 * Critical safety invariant:
 * - Entries in `"in_flight"` state are NEVER evicted for capacity.
 * - When the cache is at `maxEntries` and every live entry is `"in_flight"`,
 *   `tryAcquireInFlight` returns `{ acquired: false, reason: "capacity_full" }`
 *   so the webhook server responds with HTTP 503 without dispatching.
 * - On downstream dispatch failure, call `releaseInFlight(deliveryId)` so DOS
 *   Legal Watch retries are accepted.
 */
export class DeliveryReplayCache {
  constructor({ ttlMs = 15 * 60 * 1000, inFlightTtlMs = 15 * 60 * 1000, maxEntries = 10_000 } = {}) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new Error("DeliveryReplayCache maxEntries must be a positive integer.");
    }
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new Error("DeliveryReplayCache ttlMs must be a positive number.");
    }
    if (!Number.isFinite(inFlightTtlMs) || inFlightTtlMs <= 0) {
      throw new Error("DeliveryReplayCache inFlightTtlMs must be a positive number.");
    }
    this.ttlMs = ttlMs;
    this.inFlightTtlMs = inFlightTtlMs;
    this.maxEntries = maxEntries;
    this.entries = new Map();
  }

  get size() {
    return this.entries.size;
  }

  prune(nowMs = Date.now()) {
    for (const [id, entry] of this.entries.entries()) {
      if (entry.expiresAt <= nowMs) {
        this.entries.delete(id);
      }
    }
  }

  getState(deliveryId, nowMs = Date.now()) {
    this.prune(nowMs);
    const key = String(deliveryId).toLowerCase();
    const entry = this.entries.get(key);
    return entry && entry.expiresAt > nowMs ? entry.state : null;
  }

  has(deliveryId, nowMs = Date.now()) {
    return this.getState(deliveryId, nowMs) !== null;
  }

  #evictOldestDone() {
    for (const [id, entry] of this.entries.entries()) {
      if (entry.state === "done") {
        this.entries.delete(id);
        return true;
      }
    }
    return false;
  }

  /**
   * Atomically checks existing state and acquires `"in_flight"` for `deliveryId`.
   * Returns an ownership `token` so a stale worker cannot release a newer worker's lock.
   * Never evicts `"in_flight"` entries.
   */
  tryAcquireInFlight(deliveryId, nowMs = Date.now()) {
    this.prune(nowMs);
    const key = String(deliveryId).toLowerCase();
    const existing = this.entries.get(key);
    if (existing) {
      return { acquired: false, reason: existing.state, token: null };
    }
    if (this.entries.size >= this.maxEntries) {
      const evicted = this.#evictOldestDone();
      if (!evicted) {
        return { acquired: false, reason: "capacity_full", token: null };
      }
    }
    const token = Symbol("in_flight");
    this.entries.set(key, {
      state: "in_flight",
      token,
      expiresAt: nowMs + this.inFlightTtlMs,
    });
    return { acquired: true, reason: "acquired", token };
  }

  /**
   * Marks a delivery as `"done"` after successful downstream dispatch.
   * Never evicts `"in_flight"` entries.
   */
  markDone(deliveryId, nowMs = Date.now()) {
    this.prune(nowMs);
    const key = String(deliveryId).toLowerCase();
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const evicted = this.#evictOldestDone();
      if (!evicted) {
        return false;
      }
    }
    this.entries.set(key, {
      state: "done",
      token: null,
      expiresAt: nowMs + this.ttlMs,
    });
    return true;
  }

  /**
   * Releases an `"in_flight"` entry on dispatch failure so DOS Legal Watch can retry.
   * When `token` is provided, only releases if the entry's ownership token matches.
   * Never removes a `"done"` entry.
   */
  releaseInFlight(deliveryId, token = undefined) {
    const key = String(deliveryId).toLowerCase();
    const existing = this.entries.get(key);
    if (existing && existing.state === "in_flight") {
      if (token !== undefined && existing.token !== token) {
        return false;
      }
      this.entries.delete(key);
      return true;
    }
    return false;
  }

  inFlightCount(nowMs = Date.now()) {
    this.prune(nowMs);
    let count = 0;
    for (const entry of this.entries.values()) {
      if (entry.state === "in_flight") count += 1;
    }
    return count;
  }
}
