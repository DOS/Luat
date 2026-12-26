/**
 * Hardened security controls for `examples/vn-fintech-aml-payments-compliance`:
 * - Strict HTTPS URL allowlists & SSRF/IPv4/IPv6/cloud-metadata blocking
 * - `redirect: "manual"` fail-closed HTTP client with AbortSignal timeout & bounded response reader
 * - Pre-HTTP `dos_sk_` API key leak detection (raw & iterative percent-decoded)
 * - Deep secret redaction (`dos_sk_...`, `whsec_...`, `Bearer ...`, `x-api-key`, caller secrets)
 * - CSV formula-injection neutralization (Excel / Google Sheets / LibreOffice DDE guard)
 * - Workspace path-traversal & symlink rejection (final, intermediate, and dangling symlinks)
 * - Vietnam timezone (`Asia/Ho_Chi_Minh`) ISO date helpers, TaxCode & Canonical ELI/AKN URI validators
 * - VBHN (Văn bản hợp nhất) detection & primary-source separation helpers
 *
 * Zero external runtime dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import { existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export const PACKAGE_VERSION = "0.51.0";
export const TOOL_NAME = "vn-fintech-aml-payments-compliance";
export const USER_AGENT = `dos-law-vn-fintech-aml-payments-compliance/${PACKAGE_VERSION}`;
export const DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law";
export const LUAT_APP_ORIGIN_PREFIX = "https://luat.app/";
export const SBV_ORIGIN = "https://www.sbv.gov.vn/";
export const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";

export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_HTTP_BODY_BYTES = 128 * 1024; // 128 KiB
export const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_URL_LENGTH = 2048;
export const MAX_BATCH_TRANSACTIONS = 200;

export const ALLOWED_DOS_HOSTS = Object.freeze(new Set(["api.dos.ai", "beta-api.dos.ai"]));
export const ALLOWED_LUAT_APP_HOSTS = Object.freeze(new Set(["luat.app"]));
export const ALLOWED_GOV_APEX_HOSTS = Object.freeze(new Set(["vbpl.vn", "quochoi.vn"]));
export const LOOPBACK_HOSTS = Object.freeze(new Set(["127.0.0.1", "localhost", "::1", "[::1]"]));

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en:
    "Not legal advice, not tax advice, and not licensed banking, payment, or AML compliance advice. " +
    "Automated checks against Vietnam AML Law (14/2022/QH15), Decision 11/2023/QĐ-TTg, Decree 52/2024/NĐ-CP, " +
    "SBV biometric authentication rules (Decision 2345/QĐ-NHNN & Circular 17/2024/TT-NHNN), VAT Law (48/2024/QH15), " +
    "and Personal Data Protection Law (91/2025/QH15) are informational references only. Consolidated texts " +
    "(VBHN / Văn bản hợp nhất) are non-operative editorial references and do not replace official primary statutes. " +
    "Always verify primary legal texts on https://luat.app/ and official State Bank of Vietnam (https://www.sbv.gov.vn/) " +
    "or government portals, and consult licensed Vietnamese legal, tax, or AML compliance counsel before executing " +
    "disbursements, filing STR/LVR reports, or publishing payment policies.",
  vi:
    "Không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn tuân thủ ngân hàng, trung gian thanh toán " +
    "hoặc phòng chống rửa tiền (AML) có thẩm quyền. Kết quả rà soát tự động theo Luật Phòng, chống rửa tiền (14/2022/QH15), " +
    "Quyết định 11/2023/QĐ-TTg, Nghị định 52/2024/NĐ-CP, quy định xác thực sinh trắc học của NHNN (Quyết định 2345/QĐ-NHNN " +
    "& Thông tư 17/2024/TT-NHNN), Luật Thuế GTGT (48/2024/QH15) và Luật Bảo vệ dữ liệu cá nhân (91/2025/QH15) chỉ mang tính " +
    "tham khảo. Văn bản hợp nhất (VBHN) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc " +
    "đang có hiệu lực. Luôn đối chiếu văn bản gốc tại https://luat.app/ và cổng thông tin chính thức của Ngân hàng Nhà nước " +
    "Việt Nam (https://www.sbv.gov.vn/), đồng thời tham vấn luật sư, chuyên gia thuế hoặc bộ phận tuân thủ AML trước khi " +
    "giải ngân, nộp báo cáo giao dịch lớn/đáng ngờ hoặc ban hành quy chế thanh toán.",
});

export const VBHN_WARNING = Object.freeze({
  en:
    "VBHN (Consolidated Text) Notice: Consolidated texts (Văn bản hợp nhất) are non-operative editorial references " +
    "only. Cite the operative primary Law/Decree/Circular/Decision and amending statutes directly in binding FinTech, AML, and payment compliance policies.",
  vi:
    "Cảnh báo VBHN (Văn bản hợp nhất): Văn bản hợp nhất chỉ là tài liệu biên tập tham khảo, KHÔNG thay thế văn bản " +
    "quy phạm pháp luật gốc. Quy chế tuân thủ FinTech, AML và thanh toán không dùng tiền mặt cần trích dẫn trực tiếp Luật/Nghị định/Thông tư/Quyết định gốc và các văn bản sửa đổi, bổ sung.",
});

export const LEGAL_DOC_TYPES = Object.freeze(
  new Set([
    "hp",
    "bl",
    "luat",
    "nq",
    "pl",
    "l",
    "nd",
    "qd",
    "tt",
    "ttlt",
    "ct",
    "vbhn",
    "cv",
    "tb",
    "khac",
  ])
);

const SEGMENT_DEPTH = Object.freeze({
  part: 1,
  app: 1,
  ch: 2,
  sec: 3,
  art: 4,
  cl: 5,
  pt: 6,
});

export const ASCII_CONTROL_RE = /[\u0000-\u001F\u007F]/;
const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TAX_CODE_RE = /^(?:\d{10}|\d{10}-\d{3}|\d{12})$/;
const URI_YEAR_RE = /^(?:19|20|21)\d{2}$/;
const URI_SLUG_RE = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;
const URI_SEGMENT_RE = /^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const DOS_API_KEY_DETECT_RE = /dos_sk_/i;
const CSV_FORMULA_LEADING_RE = /^(?:[\u0000-\u0020]*[=+\-@]|[\t\r\n])/;

const SENSITIVE_OBJECT_KEY_RE =
  /^(?:(?:[a-z0-9_-]*[-_])?(?:api[-_]?key|secret|token|password)|[a-z0-9]*(?:ApiKey|Secret|Token|Password)|authorization|x-api-key|cookie|set-cookie)$/i;

/**
 * Standard hardened HTTP security headers.
 */
export function buildSecurityHeaders({
  noStore = true,
  contentType = "application/json; charset=utf-8",
} = {}) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": noStore ? "no-store" : "no-cache",
  };
  if (contentType) {
    headers["Content-Type"] = contentType;
  }
  return headers;
}

/**
 * Neutralize spreadsheet formula injection (DDE / Excel / Google Sheets / LibreOffice)
 * before exporting CSV cells.
 *
 * Pure finite JavaScript numbers are returned as canonical decimal strings; all other values
 * whose string representation starts with optional whitespace/control characters followed by
 * `=`, `+`, `-`, `@` or leading `\t` / `\r` / `\n` are prefixed with a single quote (`'`).
 */
export function neutralizeCsvFormula(value) {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  const str = String(value);
  if (!str) {
    return "";
  }
  if (CSV_FORMULA_LEADING_RE.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Formats a Date as `YYYY-MM-DD` in Vietnam time (`Asia/Ho_Chi_Minh`, UTC+7).
 *
 * @param {Date} [date]
 * @returns {string}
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

/**
 * Validates a strict ISO calendar date (`YYYY-MM-DD`), rejecting impossible dates like `2026-02-30`.
 *
 * @param {unknown} rawDate
 * @param {string} [fieldName]
 * @returns {string}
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
 * Validates a Vietnamese tax code (10-digit enterprise MST, 10-3 branch MST, or 12-digit CCCD HKD).
 *
 * @param {unknown} rawTaxCode
 * @returns {string}
 */
export function validateTaxCode(rawTaxCode) {
  if (typeof rawTaxCode !== "string") {
    throw new Error("tax_code must be a string matching 10 digits, 10-3 branch MST, or 12-digit CCCD");
  }
  const trimmed = rawTaxCode.trim();
  if (!TAX_CODE_RE.test(trimmed)) {
    throw new Error(
      `Invalid Vietnamese tax_code "${trimmed.slice(0, 32)}" (expected 10 digits, 10-3 branch MST, or 12-digit CCCD)`
    );
  }
  return trimmed;
}

export function isValidTaxCode(rawTaxCode) {
  return typeof rawTaxCode === "string" && TAX_CODE_RE.test(rawTaxCode.trim());
}

function matchesDosKeyRawOrDecoded(raw) {
  if (typeof raw !== "string" || !raw) return false;
  if (DOS_API_KEY_DETECT_RE.test(raw)) return true;
  let current = raw;
  for (let i = 0; i < 3; i += 1) {
    if (!current.includes("%")) break;
    const decoded = current.replace(/%([0-7][0-9a-f])/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    );
    if (decoded === current) break;
    if (DOS_API_KEY_DETECT_RE.test(decoded)) return true;
    current = decoded;
  }
  return false;
}

/**
 * Pre-HTTP leak guard: returns true if any nested string, URL, Buffer, Header, Map, Set,
 * URLSearchParams, array, or plain object contains a raw or percent-encoded `dos_sk_` key.
 *
 * @param {unknown} value
 * @param {WeakSet<object>} [seen]
 * @returns {boolean}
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
  if (Buffer.isBuffer(value)) {
    return matchesDosKeyRawOrDecoded(value.toString("utf8"));
  }
  if (ArrayBuffer.isView(value)) {
    return matchesDosKeyRawOrDecoded(
      Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("utf8")
    );
  }
  if (seen.has(value)) {
    return false;
  }
  seen.add(value);
  try {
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
  } finally {
    seen.delete(value);
  }
}

/**
 * Redacts API keys, Bearer/Basic tokens, webhook secrets, auth headers, and caller-supplied
 * secret literals (including URL-encoded variants) from strings.
 *
 * @param {unknown} text
 * @param {string[]} [extraSecrets]
 * @returns {string}
 */
export function redactSecrets(text, extraSecrets = []) {
  let out = String(text ?? "")
    .replace(/Bearer(?:\s+|%20|\+)[^\s"',;&}]+/gi, "Bearer [REDACTED]")
    .replace(/(["']?authorization["']?\s*[:=]\s*["']?)Basic(?:\s+|%20|\+)[A-Za-z0-9+/=._-]+/gi, "$1Basic [REDACTED]")
    .replace(
      /(["']?(?:authorization|x-api-key|api[_-]?key)["']?\s*[:=]\s*["']?)(?!(?:Bearer|Basic)(?:\s|%20|\+))[^\s"',;&}]+/gi,
      "$1[REDACTED]"
    )
    .replace(/dos_(?:sk|pk|whsec)_[A-Za-z0-9_.-]+/gi, "[REDACTED_DOS_KEY]")
    .replace(/whsec_[A-Za-z0-9_.-]+/gi, "whsec_[REDACTED]");

  const literals = new Set();
  for (const raw of Array.isArray(extraSecrets) ? extraSecrets : []) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (trimmed.length >= 4) {
      literals.add(trimmed);
      try {
        const encoded = encodeURIComponent(trimmed);
        if (encoded !== trimmed && encoded.length >= 4) {
          literals.add(encoded);
        }
      } catch {
        // Ignore encoding edge cases
      }
    }
  }

  for (const secret of Array.from(literals).sort((a, b) => b.length - a.length)) {
    out = out.replaceAll(secret, "[REDACTED]");
  }
  return out;
}

/**
 * Recursively redacts secrets from every string inside nested objects and arrays.
 *
 * @template T
 * @param {T} value
 * @param {string[]} [extraSecrets]
 * @param {WeakSet<object>} [seen]
 * @returns {T}
 */
export function redactObjectDeep(value, extraSecrets = [], seen = new WeakSet()) {
  if (typeof value === "string") {
    return /** @type {any} */ (redactSecrets(value, extraSecrets));
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (seen.has(value)) {
    return /** @type {any} */ ("[Circular]");
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return /** @type {any} */ (value.map((item) => redactObjectDeep(item, extraSecrets, seen)));
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (typeof v === "string" && SENSITIVE_OBJECT_KEY_RE.test(k) && v.trim().length > 0) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactObjectDeep(v, extraSecrets, seen);
      }
    }
    return /** @type {any} */ (out);
  } finally {
    seen.delete(value);
  }
}

function isPrivateIpv4Octets(a, b) {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true; // Multicast, reserved, broadcast
  return false;
}

function parseDottedIpv4(host) {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const nums = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

/**
 * Returns true if hostname is a cloud metadata, link-local, loopback, or private RFC1918/ULA IP literal.
 *
 * @param {unknown} hostname
 * @returns {boolean}
 */
export function isSsrfBlockedHost(hostname) {
  if (typeof hostname !== "string" || hostname.length === 0) {
    return true;
  }
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (
    normalized === "metadata.google.internal" ||
    normalized === "metadata.goog" ||
    normalized === "metadata" ||
    normalized === "instance-data" ||
    normalized.endsWith(".internal") ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".localhost")
  ) {
    return true;
  }

  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(normalized)) {
    return true;
  }

  const ipv4 = parseDottedIpv4(normalized);
  if (ipv4) {
    return isPrivateIpv4Octets(ipv4[0], ipv4[1]);
  }

  if (normalized.includes(":")) {
    if (normalized === "::" || normalized === "0:0:0:0:0:0:0:0" || normalized === "::1") {
      return true;
    }
    if (
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") ||
      normalized.startsWith("fea") ||
      normalized.startsWith("feb") ||
      normalized.startsWith("ff") ||
      normalized.startsWith("64:ff9b:") ||
      normalized.startsWith("::ffff:0:")
    ) {
      return true;
    }
    const v4MappedDotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(normalized);
    if (v4MappedDotted) {
      const mapped = parseDottedIpv4(v4MappedDotted[1]);
      return mapped ? isPrivateIpv4Octets(mapped[0], mapped[1]) : true;
    }
    const v4MappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
    if (v4MappedHex) {
      const hi = parseInt(v4MappedHex[1], 16);
      const a = (hi >> 8) & 0xff;
      const b = hi & 0xff;
      return isPrivateIpv4Octets(a, b);
    }
  }

  return false;
}

export function isLoopbackHost(hostname) {
  const normalized = String(hostname ?? "").toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "127.0.0.1" || normalized === "localhost" || normalized === "::1";
}

function parseStrictBaseUrl(rawUrl, label) {
  if (typeof rawUrl !== "string") {
    throw new Error(`${label} must be a non-empty string`);
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    throw new Error(`${label} is empty, too long, or contains whitespace/control characters`);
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
  if (parsed.pathname.includes("..") || trimmed.includes("..")) {
    throw new Error(`${label} must not contain path traversal segments`);
  }
  return parsed;
}

/**
 * Validates and normalizes the DOS Legal Core REST v1 base URL.
 * Strictly allows `https://api.dos.ai/v1/law` or `https://beta-api.dos.ai/v1/law`
 * on default HTTPS port 443, plus local loopback HTTP/HTTPS exclusively when `allowLoopback: true`.
 *
 * @param {string} [rawUrl]
 * @param {{ allowLoopback?: boolean }} [options]
 * @returns {string}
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
      throw new Error("DOS_LAW_BASE_URL must use default HTTPS port 443");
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
 * Strictly validates a Luat.app portal URL (`https://luat.app/...`).
 *
 * @param {unknown} rawUrl
 * @returns {string | null}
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
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return null;
  }
  if (
    !ALLOWED_LUAT_APP_HOSTS.has(parsed.hostname.toLowerCase()) ||
    (parsed.port && parsed.port !== "443")
  ) {
    return null;
  }
  if (!parsed.href.startsWith(LUAT_APP_ORIGIN_PREFIX)) {
    return null;
  }
  return parsed.href;
}

/**
 * Strictly validates an official legal source URL (`https://luat.app/`, `*.gov.vn`,
 * `vbpl.vn`, `quochoi.vn`, or `https://api.dos.ai/`).
 *
 * @param {unknown} rawUrl
 * @returns {string | null}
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
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    (parsed.port && parsed.port !== "443")
  ) {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (isLoopbackHost(host) || isSsrfBlockedHost(host)) {
    return null;
  }
  const isLuatApp = ALLOWED_LUAT_APP_HOSTS.has(host);
  const isGovVn = host.endsWith(".gov.vn") && host.length > ".gov.vn".length;
  const isAllowedApex =
    ALLOWED_GOV_APEX_HOSTS.has(host) ||
    Array.from(ALLOWED_GOV_APEX_HOSTS).some((apex) => host.endsWith(`.${apex}`));
  const isDosApi = ALLOWED_DOS_HOSTS.has(host);
  if (!isLuatApp && !isGovVn && !isAllowedApex && !isDosApi) {
    return null;
  }
  return parsed.href;
}

/**
 * Validates Canonical ELI/AKN Vietnamese Legal URI syntax and returns an error string or `null`.
 *
 * @param {unknown} rawCandidate
 * @returns {string | null}
 */
export function validateCanonicalUriSyntax(rawCandidate) {
  if (typeof rawCandidate !== "string") {
    return "Canonical URI must be a non-empty string.";
  }
  const trimmed = rawCandidate.trim().toLowerCase();
  const hashIdx = trimmed.indexOf("#");
  const uri = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  if (uri.length < 8 || uri.length > 256 || uri.includes("..") || uri.includes("//")) {
    return "Canonical URI length or path syntax is invalid.";
  }
  const parts = uri.split("/");
  if (parts.length < 4) {
    return "Canonical URI must follow vn/{doc_type}/{year}/{normalized_number}.";
  }
  const [country, docType, yearStr, normalizedNumber, ...segments] = parts;
  if (country !== "vn") {
    return "Canonical URI country prefix must be 'vn'.";
  }
  if (!LEGAL_DOC_TYPES.has(docType)) {
    return `Unknown Canonical URI doc_type "${docType}".`;
  }
  if (!URI_YEAR_RE.test(yearStr)) {
    return `Invalid Canonical URI year "${yearStr}" (expected 1900..2199).`;
  }
  if (!URI_SLUG_RE.test(normalizedNumber)) {
    return `Invalid normalized document number slug "${normalizedNumber}".`;
  }
  let lastDepth = 0;
  for (const seg of segments) {
    const m = URI_SEGMENT_RE.exec(seg);
    if (!m) {
      return `Invalid structural segment "${seg}" in Canonical URI.`;
    }
    const depth = SEGMENT_DEPTH[m[1]];
    if (depth <= lastDepth) {
      return `Invalid structural hierarchy order at "${seg}" (depth must strictly increase).`;
    }
    lastDepth = depth;
  }
  return null;
}

export function validateCanonicalUri(rawUri) {
  const err = validateCanonicalUriSyntax(rawUri);
  if (err) {
    throw new Error(`Invalid Canonical URI "${String(rawUri ?? "").slice(0, 80)}": ${err}`);
  }
  const trimmed = rawUri.trim().toLowerCase();
  const hashIdx = trimmed.indexOf("#");
  return hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
}

export function buildLuatAppUriUrl(canonicalUri) {
  const valid = validateCanonicalUri(canonicalUri);
  return sanitizeLuatAppUrl(`https://luat.app/law/${valid}`);
}

/**
 * Determines whether a citation string, URI, or evidence object is a consolidated
 * VBHN (Văn bản hợp nhất) rather than an operative primary statute.
 *
 * @param {unknown} doc
 * @returns {boolean}
 */
export function isConsolidatedVbhn(doc) {
  if (!doc) return false;
  if (typeof doc === "string") {
    const trimmed = doc.trim();
    const lower = trimmed.toLowerCase();
    return (
      lower.startsWith("vn/vbhn/") ||
      lower.includes("/vbhn-") ||
      /\bVBHN\b/i.test(trimmed) ||
      /\/VBHN-/i.test(trimmed) ||
      /v[aă]n\s+b[aả]n\s+h[oợ]p\s+nh[aấ]t/i.test(trimmed)
    );
  }
  if (typeof doc !== "object") return false;
  if (doc.is_consolidated === true || doc.consolidation_type === "official_consolidated") {
    return true;
  }
  if (doc.isVbhn === true || doc.is_vbhn === true) {
    return true;
  }
  const docType = typeof doc.doc_type === "string" ? doc.doc_type.trim().toLowerCase() : "";
  if (docType === "vbhn" || docType === "van_ban_hop_nhat") {
    return true;
  }
  const uri =
    [doc.doc_uri, doc.node_uri, doc.canonicalUri, doc.canonical_uri, doc.uri].find(
      (candidate) => typeof candidate === "string" && candidate.trim().length > 0
    ) ?? "";
  const lowerUri = uri.trim().toLowerCase();
  if (lowerUri.startsWith("vn/vbhn/") || lowerUri.includes("/vbhn-")) {
    return true;
  }
  const docNumber =
    [doc.doc_number, doc.docNumber, doc.citedDocNumber, doc.cited_doc_number].find(
      (candidate) => typeof candidate === "string" && candidate.trim().length > 0
    )?.trim() ?? "";
  if (/\bVBHN\b/i.test(docNumber) || /\/VBHN-/i.test(docNumber)) {
    return true;
  }
  const title = typeof doc.title === "string" ? doc.title.trim() : "";
  return /v[aă]n\s+b[aả]n\s+h[oợ]p\s+nh[aấ]t/i.test(title);
}

/**
 * Separates items into operative primary statutes vs consolidated VBHN editorial references.
 *
 * @template T
 * @param {T[]} items
 * @returns {{ operative: T[], consolidatedVbhn: T[] }}
 */
export function partitionOperativeAndVbhn(items) {
  const operative = [];
  const consolidatedVbhn = [];
  if (!Array.isArray(items)) {
    return { operative, consolidatedVbhn };
  }
  for (const item of items) {
    if (isConsolidatedVbhn(item)) {
      consolidatedVbhn.push(item);
    } else {
      operative.push(item);
    }
  }
  return { operative, consolidatedVbhn };
}

function lstatOrNull(targetPath) {
  try {
    return lstatSync(targetPath);
  } catch {
    return null;
  }
}

export function isWithinRoot(rootDir, targetPath) {
  const rel = relative(rootDir, targetPath);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * Validates that `workspaceDir` exists and is a directory, returning its canonical realpath.
 *
 * @param {string} workspaceDir
 * @returns {string}
 */
export function assertSafeWorkspaceRoot(workspaceDir) {
  if (typeof workspaceDir !== "string" || !workspaceDir.trim() || workspaceDir.includes("\0")) {
    throw new Error("Workspace directory path must be a non-empty path without NUL bytes");
  }
  const abs = resolve(workspaceDir);
  if (!existsSync(abs)) {
    throw new Error(`Workspace directory does not exist: "${workspaceDir}"`);
  }
  const realRoot = realpathSync(abs);
  const st = statSync(realRoot);
  if (!st.isDirectory()) {
    throw new Error(`Workspace path is not a directory: "${workspaceDir}"`);
  }
  return realRoot;
}

/**
 * Resolves a file path strictly inside `workspaceRoot`, rejecting:
 * - NUL bytes and ASCII control characters
 * - `..` path traversal segments
 * - paths resolving outside `workspaceRoot`
 * - ALL symlinks (final file symlinks, intermediate directory symlinks, and dangling symlinks)
 *
 * @param {string} workspaceRoot
 * @param {string} rawTargetPath
 * @param {{ mustExist?: boolean }} [options]
 * @returns {{ absPath: string, relPath: string }}
 */
export function resolveSafeWorkspacePath(workspaceRoot, rawTargetPath, { mustExist = true } = {}) {
  if (typeof rawTargetPath !== "string" || !rawTargetPath.trim()) {
    throw new Error("File path must be a non-empty string");
  }
  if (rawTargetPath.includes("\0") || ASCII_CONTROL_RE.test(rawTargetPath)) {
    throw new Error(
      `Invalid file path "${rawTargetPath.slice(0, 64)}": control/NUL bytes disallowed`
    );
  }
  const posixRaw = rawTargetPath.replace(/\\/g, "/");
  if (posixRaw.split("/").includes("..")) {
    throw new Error(
      `Path traversal blocked for "${rawTargetPath}": '..' segments are disallowed`
    );
  }

  const realRoot = assertSafeWorkspaceRoot(workspaceRoot);
  let candidateAbs;
  if (isAbsolute(rawTargetPath) || posixRaw.startsWith("/") || /^[A-Za-z]:/.test(rawTargetPath)) {
    const resolvedInput = resolve(rawTargetPath);
    if (isWithinRoot(realRoot, resolvedInput)) {
      candidateAbs = resolvedInput;
    } else {
      const unresolvedRoot = resolve(workspaceRoot);
      if (isWithinRoot(unresolvedRoot, resolvedInput)) {
        const relUnresolved = relative(unresolvedRoot, resolvedInput);
        candidateAbs = resolve(realRoot, relUnresolved);
      } else {
        throw new Error(
          `Path traversal blocked for "${rawTargetPath}": resolves outside workspace root`
        );
      }
    }
  } else {
    candidateAbs = resolve(realRoot, rawTargetPath);
  }

  if (!isWithinRoot(realRoot, candidateAbs) || candidateAbs === realRoot) {
    throw new Error(
      `Path traversal blocked for "${rawTargetPath}": resolves outside workspace root`
    );
  }

  const relFromRoot = relative(realRoot, candidateAbs).replace(/\\/g, "/");
  const segments = relFromRoot.split("/").filter(Boolean);

  let cursor = realRoot;
  for (let i = 0; i < segments.length; i += 1) {
    cursor = join(cursor, segments[i]);
    const lst = lstatOrNull(cursor);

    if (!lst) {
      if (mustExist) {
        throw new Error(`File not found inside workspace: "${rawTargetPath}"`);
      }
      const parentReal = realpathSync(resolve(cursor, ".."));
      const remaining = segments.slice(i);
      const safeAbs = join(parentReal, ...remaining);
      if (!isWithinRoot(realRoot, safeAbs) || safeAbs === realRoot) {
        throw new Error(
          `Path traversal blocked for "${rawTargetPath}": resolves outside workspace root`
        );
      }
      return {
        absPath: safeAbs,
        relPath: relative(realRoot, safeAbs).replace(/\\/g, "/"),
      };
    }

    if (lst.isSymbolicLink()) {
      throw new Error(
        `Symlink blocked inside workspace for "${rawTargetPath}": symlinks are disallowed`
      );
    }
  }

  const finalReal = realpathSync(cursor);
  if (!isWithinRoot(realRoot, finalReal) || finalReal === realRoot) {
    throw new Error(
      `Symlink/path traversal blocked for "${rawTargetPath}": resolves outside workspace root`
    );
  }

  return {
    absPath: finalReal,
    relPath: relFromRoot,
  };
}

async function readBoundedText(response, maxBytes) {
  const contentLengthHeader = response.headers?.get?.("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`Response exceeded maximum allowed size of ${maxBytes} bytes`);
    }
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8");

  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (encoder.encode(text).byteLength > maxBytes) {
      throw new Error(`Response exceeded maximum allowed size of ${maxBytes} bytes`);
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
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Response exceeded maximum allowed size of ${maxBytes} bytes`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock?.();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return decoder.decode(combined);
}

/**
 * Executes a strict JSON HTTP request with:
 * - expected-origin pin & SSRF host check
 * - `redirect: "manual"` (all 3xx & opaque redirects rejected fail-closed)
 * - `AbortSignal.timeout(timeoutMs)`
 * - bounded response body size (`maxResponseBytes`)
 * - pre-HTTP `dos_sk_` leak detection in URL & body
 * - secret redaction on every error path
 */
export async function fetchJsonStrict(
  url,
  {
    method = "GET",
    headers = {},
    body = undefined,
    expectedOrigin = null,
    allowLoopback = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    secretsToRedact = [],
    fetchImpl = globalThis.fetch,
  } = {}
) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch API is unavailable");
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Invalid request URL");
  }

  if (parsed.username || parsed.password) {
    throw new Error("Outbound request URL must not contain embedded credentials");
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopback = isLoopbackHost(host);
  if (parsed.protocol !== "https:" && !(allowLoopback && parsed.protocol === "http:" && isLoopback)) {
    throw new Error(`Outbound protocol "${parsed.protocol}" is disallowed for host "${host}"`);
  }
  if (!isLoopback && isSsrfBlockedHost(host)) {
    throw new Error(`SSRF guard blocked outbound request to private/metadata host "${host}"`);
  }
  if (isLoopback && !allowLoopback) {
    throw new Error(`Outbound loopback host "${host}" is blocked unless allowLoopback is enabled`);
  }
  if (expectedOrigin && parsed.origin !== expectedOrigin) {
    throw new Error(`Outbound origin "${parsed.origin}" does not match expected origin "${expectedOrigin}"`);
  }
  if (containsDosApiKey(parsed.href) || (body !== undefined && containsDosApiKey(body))) {
    throw new Error(
      "CLIENT_API_KEY_FORBIDDEN: Outbound URL or request body must never contain a dos_sk_ API key"
    );
  }

  let response;
  try {
    response = await fetchImpl(parsed.href, {
      method,
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
        ...headers,
      },
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new Error(
      redactSecrets(`Network error calling DOS Legal API: ${err?.message || String(err)}`, secretsToRedact)
    );
  }

  if (
    response.type === "opaqueredirect" ||
    (response.status >= 300 && response.status < 400) ||
    response.redirected
  ) {
    throw new Error(
      redactSecrets(
        `Redirect blocked fail-closed (HTTP ${response.status}) from DOS Legal API`,
        secretsToRedact
      )
    );
  }

  let rawText;
  try {
    rawText = await readBoundedText(response, maxResponseBytes);
  } catch (err) {
    throw new Error(redactSecrets(err?.message || String(err), secretsToRedact));
  }

  let data = null;
  if (rawText.trim().length > 0) {
    try {
      data = JSON.parse(rawText);
    } catch {
      if (response.ok) {
        throw new Error("DOS Legal API returned malformed JSON payload");
      }
    }
  }

  return {
    ok: response.ok,
    status: response.status,
    data,
    rawText: redactSecrets(rawText, secretsToRedact),
  };
}
