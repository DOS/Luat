/**
 * Security controls, strict HTTPS URL allowlists, SSRF & redirect guards,
 * deep secret redaction, input validators, and CardService text sanitization
 * for `examples/gmail-addon/`.
 *
 * Zero external runtime dependencies — Node.js 22+ built-ins only.
 *
 * @license Apache-2.0
 */

export const DEFAULT_API_BASE_URL = "https://api.dos.ai/v1/law";
export const ALLOWED_API_HOST = "api.dos.ai";
export const ALLOWED_API_PATH_PREFIX = "/v1/law";

export const ALLOWED_PORTAL_HOSTS = Object.freeze(
  new Set(["luat.app", "dichvucong.gov.vn", "anle.toaan.gov.vn"])
);

export const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";
export const MAX_URL_LENGTH = 2048;
export const MAX_EMAIL_INPUT_CHARS = 30000;
export const MAX_SUBJECT_CHARS = 1000;
export const MAX_SENDER_CHARS = 500;
export const MAX_EXTRACTED_ITEMS = 20;
export const MAX_RESPONSE_BYTES = 1024 * 1024; // 1 MiB
export const DEFAULT_TIMEOUT_MS = 10000;
export const USER_AGENT = "dos-law-gmail-addon/0.51.0";

export const BILINGUAL_DISCLAIMER_EN =
  "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.";

export const BILINGUAL_DISCLAIMER_VI =
  "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.";

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en: BILINGUAL_DISCLAIMER_EN,
  vi: BILINGUAL_DISCLAIMER_VI,
});

export const VBHN_WARNING_TEXT = Object.freeze({
  vi: "Cảnh báo VBHN (Văn bản hợp nhất): Văn bản hợp nhất chỉ là tài liệu biên tập tham khảo, KHÔNG thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Hãy trích dẫn trực tiếp Luật/Nghị định/Thông tư gốc.",
  en: "VBHN (Consolidated Text) Warning: A consolidated document (Văn bản hợp nhất) is an editorial reference only and does NOT replace operative primary statutes. Cite the underlying operative Law/Decree/Circular directly.",
});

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

const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const ASCII_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MST_RE = /^(?:\d{10}|\d{10}-\d{3})$/;
const CANONICAL_URI_RE =
  /^vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*$/;
const PROCEDURE_CODE_OR_SLUG_RE =
  /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const HS_CODE_GROUPED_RE = /^(?:[0-9]{2}|[0-9]{4}(?:[.\s]?[0-9]{2}){0,2})$/;
const HS_CODE_DIGITS_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
const RFC1123_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

const SENSITIVE_KEY_RE =
  /^(?:dos_api_key|api[-_]?key|apikey|authorization|x-api-key|secret|client_secret|webhook_secret|access_token|refresh_token|id_token|token|password|passwd|cookie|set-cookie|private_key)$/i;

/**
 * Formats today's (or a given Date's) ISO calendar date (YYYY-MM-DD) in `Asia/Ho_Chi_Minh`.
 *
 * @param {Date=} now
 * @return {string}
 */
export function formatVietnamTodayIsoDate(now = new Date()) {
  const dt = now instanceof Date ? now : new Date(now);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: VIETNAM_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(dt);
}

/**
 * Validates strict calendar ISO date `YYYY-MM-DD`.
 *
 * @param {unknown} value
 * @return {boolean}
 */
export function isValidIsoDate(value) {
  if (typeof value !== "string") {
    return false;
  }
  const match = ISO_DATE_RE.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function hasPathTraversal(pathname) {
  if (!pathname) return false;
  if (pathname.includes("..") || pathname.includes("\\")) return true;
  if (/%2e/i.test(pathname) || /%5c/i.test(pathname) || /%2f/i.test(pathname)) {
    return true;
  }
  return false;
}

/**
 * Validates the DOS Legal Public API base URL.
 * Production strictly permits `https://api.dos.ai/v1/law` only.
 * `allowLoopbackHttp: true` is reserved strictly for local unit tests against
 * loopback (`127.0.0.1`, `localhost`, `[::1]`) mock HTTP servers.
 *
 * @param {string} rawUrl
 * @param {{ allowLoopbackHttp?: boolean }=} options
 * @return {string}
 */
export function validateApiBaseUrl(rawUrl, options = {}) {
  const allowLoopbackHttp = options?.allowLoopbackHttp === true;
  if (
    typeof rawUrl !== "string" ||
    rawUrl.length === 0 ||
    rawUrl.length > MAX_URL_LENGTH ||
    CONTROL_OR_SPACE_RE.test(rawUrl) ||
    rawUrl.includes("\\")
  ) {
    throw new Error("Blocked disallowed API base URL.");
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid API base URL syntax.");
  }

  if (parsed.username || parsed.password) {
    throw new Error("API base URL must not contain userinfo.");
  }
  if (parsed.search || parsed.hash) {
    throw new Error("API base URL must not include query or fragment.");
  }

  const host = parsed.hostname.toLowerCase();
  const rawPathname = parsed.pathname.replace(/\/+$/, "");

  if (hasPathTraversal(parsed.pathname) || hasPathTraversal(rawUrl.slice(parsed.origin.length))) {
    throw new Error("API base URL must not contain path traversal.");
  }

  if (parsed.protocol === "https:") {
    if (host !== ALLOWED_API_HOST) {
      throw new Error(`Blocked API host outside https://${ALLOWED_API_HOST}.`);
    }
    if (parsed.port && parsed.port !== "443") {
      throw new Error("API base URL must use default HTTPS port 443.");
    }
  } else if (parsed.protocol === "http:" && allowLoopbackHttp) {
    if (!LOOPBACK_HOSTS.has(host)) {
      throw new Error("Loopback HTTP mode permits only 127.0.0.1, localhost, or [::1].");
    }
  } else {
    throw new Error("API base URL must use strict HTTPS (https://api.dos.ai/v1/law).");
  }

  if (rawPathname !== ALLOWED_API_PATH_PREFIX) {
    throw new Error(`API base URL path must be strictly ${ALLOWED_API_PATH_PREFIX}.`);
  }

  return `${parsed.origin}${ALLOWED_API_PATH_PREFIX}`;
}

/**
 * Validates a complete outbound request URL stays pinned to the allowed base origin
 * and strictly under `/v1/law/...` with no path traversal, userinfo, or fragments.
 *
 * @param {string} rawUrl
 * @param {{ allowLoopbackHttp?: boolean }=} options
 * @return {string}
 */
export function assertAllowedApiRequestUrl(rawUrl, options = {}) {
  const allowLoopbackHttp = options?.allowLoopbackHttp === true;
  if (
    typeof rawUrl !== "string" ||
    rawUrl.length === 0 ||
    rawUrl.length > MAX_URL_LENGTH ||
    CONTROL_OR_SPACE_RE.test(rawUrl) ||
    rawUrl.includes("\\")
  ) {
    throw new Error("Blocked disallowed API request URL.");
  }

  const rawPathPart = rawUrl.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]*/, "");
  const rawPathOnly = rawPathPart.split(/[?#]/)[0] || "";
  if (hasPathTraversal(rawPathOnly)) {
    throw new Error("API request path must not contain traversal segments.");
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid API request URL syntax.");
  }

  if (parsed.username || parsed.password) {
    throw new Error("API request URL must not contain userinfo.");
  }
  if (parsed.hash) {
    throw new Error("API request URL must not contain fragment.");
  }

  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === "https:") {
    if (host !== ALLOWED_API_HOST) {
      throw new Error(`Blocked API host outside https://${ALLOWED_API_HOST}.`);
    }
    if (parsed.port && parsed.port !== "443") {
      throw new Error("API request URL must use default HTTPS port 443.");
    }
  } else if (parsed.protocol === "http:" && allowLoopbackHttp) {
    if (!LOOPBACK_HOSTS.has(host)) {
      throw new Error("Loopback HTTP mode permits only 127.0.0.1, localhost, or [::1].");
    }
  } else {
    throw new Error("API request URL must use strict HTTPS.");
  }

  if (!parsed.pathname.startsWith(`${ALLOWED_API_PATH_PREFIX}/`) || hasPathTraversal(parsed.pathname)) {
    throw new Error("API request path must stay strictly under /v1/law/.");
  }

  return parsed.toString();
}

/**
 * Strictly validates an external HTTPS link for CardService buttons.
 * Allows `https://luat.app/`, `https://dichvucong.gov.vn/`, `https://anle.toaan.gov.vn/`,
 * and (when `allowGovVn: true`) verified official `*.gov.vn` hosts.
 * Returns normalized URL string or `null` when disallowed.
 *
 * @param {unknown} rawUrl
 * @param {{ allowGovVn?: boolean }=} options
 * @return {string | null}
 */
export function sanitizeAllowedExternalUrl(rawUrl, options = {}) {
  const allowGovVn = options?.allowGovVn === true;
  if (
    typeof rawUrl !== "string" ||
    rawUrl.length === 0 ||
    rawUrl.length > MAX_URL_LENGTH ||
    CONTROL_OR_SPACE_RE.test(rawUrl) ||
    rawUrl.includes("\\")
  ) {
    return null;
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  if (parsed.port && parsed.port !== "443") {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host.length > 253 || !RFC1123_HOST_RE.test(host)) {
    return null;
  }

  const isExplicitPortal = ALLOWED_PORTAL_HOSTS.has(host);
  const isOfficialGovVn = allowGovVn && host.length > 7 && host.endsWith(".gov.vn");
  if (!isExplicitPortal && !isOfficialGovVn) {
    return null;
  }

  return parsed.toString();
}

/**
 * Strictly allows official DVCQG portal URLs under `https://dichvucong.gov.vn/`.
 *
 * @param {unknown} rawUrl
 * @return {string | null}
 */
export function sanitizeDvcqgUrl(rawUrl) {
  const safe = sanitizeAllowedExternalUrl(rawUrl, { allowGovVn: false });
  if (!safe) return null;
  return new URL(safe).hostname.toLowerCase() === "dichvucong.gov.vn" ? safe : null;
}

/**
 * Strictly allows `https://luat.app/` URLs.
 *
 * @param {unknown} rawUrl
 * @return {string | null}
 */
export function sanitizeLuatAppUrl(rawUrl) {
  const safe = sanitizeAllowedExternalUrl(rawUrl, { allowGovVn: false });
  if (!safe) return null;
  return new URL(safe).hostname.toLowerCase() === "luat.app" ? safe : null;
}

/**
 * Strictly allows `https://anle.toaan.gov.vn/` URLs.
 *
 * @param {unknown} rawUrl
 * @return {string | null}
 */
export function sanitizeCaseLawUrl(rawUrl) {
  const safe = sanitizeAllowedExternalUrl(rawUrl, { allowGovVn: false });
  if (!safe) return null;
  return new URL(safe).hostname.toLowerCase() === "anle.toaan.gov.vn" ? safe : null;
}

/**
 * Validates and normalizes a Vietnamese MST tax code (10-digit enterprise or 13-digit `XXXXXXXXXX-XXX` branch).
 *
 * @param {unknown} rawTaxCode
 * @return {{ ok: boolean, value?: string, message?: string }}
 */
export function normalizeTaxCode(rawTaxCode) {
  const text = rawTaxCode === null || rawTaxCode === undefined ? "" : String(rawTaxCode).trim();
  if (!text) {
    return { ok: false, message: "Thiếu mã số thuế (MST 10 chữ số hoặc 13 chữ số XXXXXXXXXX-XXX)." };
  }
  const normalized = text.replace(/\s+/g, "").replace(/[–—]/g, "-");
  if (!MST_RE.test(normalized)) {
    return {
      ok: false,
      message: `Mã số thuế không hợp lệ: "${text}". Chỉ chấp nhận 10 chữ số hoặc 10-3 (vd: 0101234567 hoặc 0101234567-001).`,
    };
  }
  return { ok: true, value: normalized };
}

/**
 * Validates a canonical Vietnamese ELI/AKN URI (`vn/{doc_type}/{year}/{slug}`).
 *
 * @param {unknown} value
 * @return {boolean}
 */
export function isValidCanonicalUri(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed.length > 240 || trimmed.includes("..") || CONTROL_OR_SPACE_RE.test(trimmed)) {
    return false;
  }
  return CANONICAL_URI_RE.test(trimmed);
}

/**
 * Detects whether a document number or canonical URI refers to a consolidated VBHN text
 * (Văn bản hợp nhất — editorial reference only, not operative primary statute).
 *
 * @param {unknown} value
 * @return {boolean}
 */
export function isConsolidatedVbhn(value) {
  if (typeof value !== "string" || !value.trim()) {
    return false;
  }
  return /(?:^|\/|\s|-)(?:vbhn|văn\s+bản\s+hợp\s+nhất)(?:[-/\s]|$)/i.test(value);
}

/**
 * Validates and normalizes a DVCQG procedure code (e.g. `1.001193`, `2.002043`) or slug.
 *
 * @param {unknown} rawCodeOrSlug
 * @return {{ ok: boolean, value?: string, message?: string }}
 */
export function normalizeProcedureCode(rawCodeOrSlug) {
  const cleaned =
    rawCodeOrSlug === null || rawCodeOrSlug === undefined ? "" : String(rawCodeOrSlug).trim();
  if (!cleaned) {
    return { ok: false, message: 'Thiếu mã TTHC DVCQG (vd: "1.001193" hoặc "2.002043").' };
  }
  if (CONTROL_OR_SPACE_RE.test(cleaned) || !PROCEDURE_CODE_OR_SLUG_RE.test(cleaned)) {
    return {
      ok: false,
      message: "Mã TTHC không hợp lệ: chỉ chấp nhận 1..200 ký tự ASCII [A-Za-z0-9._-] và không chứa \"..\".",
    };
  }
  return { ok: true, value: cleaned };
}

/**
 * Formats an HS digit string (2/4/6/8 digits) into grouped display form (e.g., `8517.13.00`).
 *
 * @param {string} digits
 * @return {string}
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
 * Validates and normalizes a 2, 4, 6, or 8-digit Vietnam HS code.
 *
 * @param {unknown} rawCode
 * @return {{ ok: boolean, value?: string, formatted?: string, message?: string }}
 */
export function normalizeHsCode(rawCode) {
  const text = rawCode === null || rawCode === undefined ? "" : String(rawCode).trim();
  if (!text) {
    return { ok: false, message: "Thiếu mã HS (2, 4, 6 hoặc 8 chữ số, vd: 8517.13.00)." };
  }
  if (!HS_CODE_GROUPED_RE.test(text)) {
    return {
      ok: false,
      message: `Mã HS không hợp lệ: "${text}". Chỉ chấp nhận 2, 4, 6 hoặc 8 chữ số.`,
    };
  }
  const digits = text.replace(/[.\s]/g, "");
  if (!HS_CODE_DIGITS_RE.test(digits)) {
    return { ok: false, message: `Mã HS không hợp lệ sau khi chuẩn hóa: "${text}".` };
  }
  return { ok: true, value: digits, formatted: formatHsCode(digits) };
}

/**
 * Validates optional HS tariff regime against the 21 canonical regimes.
 *
 * @param {unknown} regime
 * @return {{ ok: boolean, value?: string, message?: string }}
 */
export function normalizeHsRegime(regime) {
  if (regime === undefined || regime === null || String(regime).trim() === "") {
    return { ok: true, value: "" };
  }
  const clean = String(regime).trim().toUpperCase();
  if (!HS_TARIFF_REGIME_SET.has(clean)) {
    return { ok: false, message: `Biểu thuế regime không hợp lệ: "${clean}".` };
  }
  return { ok: true, value: clean };
}

function redactStringSecrets(text, literals) {
  let out = text
    .replace(/\bBearer\s+[^\s"',;}\]]+/gi, "Bearer [REDACTED]")
    .replace(/\bdos_(?:sk|pk|whsec)_[A-Za-z0-9_.-]{4,}/g, "dos_sk_[REDACTED]")
    .replace(/\bwhsec_[A-Za-z0-9_.-]{4,}/g, "whsec_[REDACTED]")
    .replace(
      /\b(DOS_API_KEY|x-api-key|api_key|apiKey|authorization|access_token|refresh_token|client_secret)\s*([:=])\s*("[^"]*"|'[^']*'|[^\s"',;}\]]+)/gi,
      (_m, key, sep) => `${key}${sep} [REDACTED]`
    )
    .replace(
      /"(DOS_API_KEY|dos_api_key|api_key|apiKey|authorization|x-api-key|secret|client_secret|webhook_secret|access_token|refresh_token|token|password)"\s*:\s*"[^"]*"/gi,
      (_m, key) => `"${key}":"[REDACTED]"`
    );

  for (const secret of literals) {
    out = out.split(secret).join("[REDACTED]");
  }
  return out;
}

/**
 * Deeply redacts `DOS_API_KEY`, `dos_sk_...`, `Bearer ...`, `x-api-key`, JSON secret fields,
 * and arbitrary caller-supplied secrets from strings, Errors, arrays, and nested objects.
 *
 * @param {unknown} input
 * @param {string[]=} extraSecrets
 * @param {WeakSet<object>=} seen
 * @return {unknown}
 */
export function redactSecrets(input, extraSecrets = [], seen = new WeakSet()) {
  const literals = Array.from(
    new Set(
      (Array.isArray(extraSecrets) ? extraSecrets : [])
        .map((s) => (typeof s === "string" ? s.trim() : ""))
        .filter((s) => s.length >= 6)
    )
  ).sort((a, b) => b.length - a.length);

  if (typeof input === "string") {
    return redactStringSecrets(input, literals);
  }
  if (input instanceof Error) {
    return redactStringSecrets(input.message || String(input), literals);
  }
  if (input === null || input === undefined || typeof input !== "object") {
    return input;
  }
  if (seen.has(input)) {
    return "[Circular]";
  }
  seen.add(input);

  if (Array.isArray(input)) {
    return input.map((item) => redactSecrets(item, literals, seen));
  }

  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = redactSecrets(v, literals, seen);
    }
  }
  return out;
}

/**
 * Escapes HTML special characters and strips dangerous ASCII control chars before
 * inserting untrusted text into Google Apps Script `CardService` widgets (which interpret
 * a subset of HTML tags such as `<a>`, `<b>`, `<font>`). Guarantees zero HTML/link injection.
 *
 * @param {unknown} value
 * @param {number=} maxLen
 * @return {string}
 */
export function escapeCardText(value, maxLen = 4000) {
  const raw = String(value ?? "").replace(ASCII_CONTROL_RE, "");
  const bounded = raw.length > maxLen ? `${raw.slice(0, maxLen)}…` : raw;
  return bounded
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
