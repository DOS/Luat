/**
 * Security controls for `examples/cloud-drive-legal-folder-auditor`:
 * - Strict HTTPS URL allowlists & SSRF/IPv4/IPv6/metadata blocking
 * - Origin pinning for DOS Legal API (`https://api.dos.ai/v1/law`),
 *   Google Drive API v3 (`https://www.googleapis.com`), and
 *   Microsoft Graph (`https://graph.microsoft.com`)
 * - Strict SharePoint `@microsoft.graph.downloadUrl` HTTPS + non-private-IP validation
 *   with zero credential forwarding across cross-origin download redirects
 * - `redirect: "manual"` fail-closed HTTP clients (`fetchJsonStrict`, `fetchBufferStrict`)
 *   with AbortSignal timeout & bounded response readers (413 / oversized guard)
 * - Deep secret redaction (`dos_sk_...`, `whsec_...`, `ya29....`, JWTs, `Bearer ...`,
 *   `x-api-key`, caller secrets & URL-encoded variants)
 * - Workspace path-traversal & symlink containment (`assertSafeWorkspaceRoot`, `resolveSafeWorkspacePath`)
 * - CSV spreadsheet formula-injection neutralization (`escapeSpreadsheetFormula`)
 * - Vietnam timezone (`Asia/Ho_Chi_Minh`) ISO date helpers, Canonical ELI/AKN URI,
 *   VBHN, DVCQG TTHC, and HS code validators
 *
 * Zero third-party dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import { existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export const DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law";
export const DEFAULT_GOOGLE_DRIVE_API_ORIGIN = "https://www.googleapis.com";
export const DEFAULT_SHAREPOINT_GRAPH_ORIGIN = "https://graph.microsoft.com";
export const LUAT_APP_ORIGIN_PREFIX = "https://luat.app/";
export const DVCQG_ORIGIN_PREFIX = "https://dichvucong.gov.vn/";
export const USER_AGENT = "dos-law-cloud-drive-legal-folder-auditor/0.51.0";
export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_JSON_BYTES = 2 * 1024 * 1024; // 2 MiB
export const DEFAULT_MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024; // 5 MiB
export const MAX_URL_LENGTH = 2048;
export const MAX_DOWNLOAD_URL_LENGTH = 4096;
export const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";

export const ALLOWED_DOS_HOSTS = Object.freeze(new Set(["api.dos.ai", "beta-api.dos.ai"]));
export const ALLOWED_GOOGLE_API_HOSTS = Object.freeze(new Set(["www.googleapis.com"]));
export const ALLOWED_MICROSOFT_GRAPH_HOSTS = Object.freeze(new Set(["graph.microsoft.com"]));
export const ALLOWED_LUAT_APP_HOSTS = Object.freeze(new Set(["luat.app"]));
export const ALLOWED_DVCQG_HOSTS = Object.freeze(new Set(["dichvucong.gov.vn"]));
export const ALLOWED_GOV_APEX_HOSTS = Object.freeze(new Set(["vbpl.vn", "quochoi.vn"]));
export const LOOPBACK_HOSTS = Object.freeze(new Set(["127.0.0.1", "localhost", "::1", "[::1]"]));

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en:
    "Not legal advice, not tax advice, and not professional advice. " +
    "Automated batch folder auditing, Vietnamese statutory citation verification, DVCQG administrative procedure " +
    "(TTHC) drift checks, and HS tariff lookups are informational references only. Consolidated texts " +
    "(VBHN / Văn bản hợp nhất) are non-operative editorial references and do not replace official primary statutes. " +
    "Always verify official primary texts on https://luat.app/ and https://dichvucong.gov.vn/ and consult " +
    "qualified legal, tax, or customs counsel before acting.",
  vi:
    "Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. " +
    "Kết quả kiểm toán hàng loạt thư mục tài liệu, xác minh trích dẫn pháp luật Việt Nam, kiểm tra sai lệch " +
    "thủ tục hành chính (TTHC) DVCQG và tra cứu mã HS chỉ mang tính tham khảo tự động. Văn bản hợp nhất " +
    "(VBHN) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. " +
    "Luôn đối chiếu văn bản chính thức tại https://luat.app/ và https://dichvucong.gov.vn/, đồng thời tham vấn " +
    "luật sư, chuyên gia thuế hoặc hải quan có thẩm quyền trước khi áp dụng.",
});

export const VBHN_WARNING = Object.freeze({
  en:
    "VBHN (Consolidated Text) Notice: Consolidated texts (Văn bản hợp nhất) are non-operative editorial references " +
    "only. Cite the operative primary Law/Decree/Circular and amending statutes directly in binding legal documents.",
  vi:
    "Cảnh báo VBHN (Văn bản hợp nhất): Văn bản hợp nhất chỉ là tài liệu biên tập tham khảo, KHÔNG thay thế văn bản " +
    "quy phạm pháp luật gốc. Tài liệu pháp lý nên trích dẫn trực tiếp Luật/Nghị định/Thông tư gốc và các văn bản sửa đổi, bổ sung.",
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
const URI_YEAR_RE = /^(?:19|20|21)\d{2}$/;
const URI_SLUG_RE = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;
const URI_SEGMENT_RE = /^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const TTHC_CODE_RE = /^[123]\.\d{6}(?:\.[A-Z]\d{2,3})?$/;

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
 * Redacts API keys, OAuth Bearer tokens (Google `ya29.*`, Microsoft JWTs, `dos_sk_*`,
 * `whsec_*`), auth headers, and caller-supplied secret literals (including URL-encoded variants).
 *
 * @param {unknown} text
 * @param {string[]} [extraSecrets]
 * @returns {string}
 */
export function redactSecrets(text, extraSecrets = []) {
  let out = String(text ?? "")
    .replace(/Bearer(?:\s+|%20|\+)[^\s"',;&}]+/gi, "Bearer [REDACTED]")
    .replace(
      /(["']?(?:authorization|x-api-key|api[_-]?key|access[_-]?token|refresh[_-]?token)["']?\s*[:=]\s*["']?)(?!Bearer(?:\s|%20|\+))[^\s"',;&}]+/gi,
      "$1[REDACTED]"
    )
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/whsec_[A-Za-z0-9_.-]+/g, "whsec_[REDACTED]")
    .replace(/\bya29\.[A-Za-z0-9_.-]{10,}/g, "ya29.[REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_JWT]");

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

const SENSITIVE_OBJECT_KEY_RE =
  /^(?:authorization|x-api-key|api[_-]?key|apikey|secret|token|access[_-]?token|refresh[_-]?token|google[_-]?access[_-]?token|sharepoint[_-]?access[_-]?token)$/i;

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

/**
 * Prevents spreadsheet formula injection (CWE-1236) when writing untrusted strings to CSV cells.
 * Neutralizes leading `=`, `+`, `-`, `@`, `\t`, `\r` (and leading spaces before `=`, `+`, `-`, `@`).
 *
 * @param {unknown} value
 * @returns {string}
 */
export function escapeSpreadsheetFormula(value) {
  const str = String(value ?? "");
  if (/^(?:[=+\-@\t\r]|[ ]+[=+\-@])/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function isPrivateIpv4Octets(a, b) {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true; // Multicast & reserved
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
 * Returns true if hostname is a cloud metadata, link-local, loopback, internal DNS,
 * or private RFC1918/CGNAT/ULA IP literal.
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
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".internal") ||
    normalized.endsWith(".local")
  ) {
    return true;
  }

  // Block integer, hex, and octal single-label IP encodings
  if (/^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(normalized)) {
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
      normalized.startsWith("feb")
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

function parseStrictBaseUrl(rawUrl, label, { maxLength = MAX_URL_LENGTH, allowQuery = false } = {}) {
  if (typeof rawUrl !== "string") {
    throw new Error(`${label} must be a non-empty string`);
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > maxLength || CONTROL_OR_SPACE_RE.test(trimmed)) {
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
  if (!allowQuery && (parsed.search || parsed.hash)) {
    throw new Error(`${label} must not contain query parameters or fragments`);
  }
  if (parsed.hash) {
    throw new Error(`${label} must not contain URL fragments`);
  }
  if (parsed.pathname.includes("..") || (!allowQuery && trimmed.includes(".."))) {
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
 * Validates Google Drive API v3 origin (`https://www.googleapis.com`, port 443;
 * or local loopback strictly when `allowLoopback: true`).
 *
 * @param {string} [rawUrl]
 * @param {{ allowLoopback?: boolean }} [options]
 * @returns {string}
 */
export function validateGoogleDriveApiBaseUrl(
  rawUrl = DEFAULT_GOOGLE_DRIVE_API_ORIGIN,
  { allowLoopback = false } = {}
) {
  const parsed = parseStrictBaseUrl(rawUrl, "GOOGLE_DRIVE_API_BASE_URL");
  const host = parsed.hostname.toLowerCase();
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  if (cleanPath !== "" && cleanPath !== "/") {
    throw new Error("GOOGLE_DRIVE_API_BASE_URL must be an origin without extra path segments");
  }

  if (parsed.protocol === "https:" && ALLOWED_GOOGLE_API_HOSTS.has(host)) {
    if (parsed.port && parsed.port !== "443") {
      throw new Error("GOOGLE_DRIVE_API_BASE_URL must use default HTTPS port 443");
    }
    return parsed.origin;
  }

  if (
    allowLoopback &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    LOOPBACK_HOSTS.has(host)
  ) {
    return parsed.origin;
  }

  throw new Error(
    `GOOGLE_DRIVE_API_BASE_URL host "${host}" or protocol "${parsed.protocol}" is not allowlisted (expected https://www.googleapis.com)`
  );
}

/**
 * Validates Microsoft Graph API origin (`https://graph.microsoft.com`, port 443;
 * or local loopback strictly when `allowLoopback: true`).
 *
 * @param {string} [rawUrl]
 * @param {{ allowLoopback?: boolean }} [options]
 * @returns {string}
 */
export function validateSharePointGraphBaseUrl(
  rawUrl = DEFAULT_SHAREPOINT_GRAPH_ORIGIN,
  { allowLoopback = false } = {}
) {
  const parsed = parseStrictBaseUrl(rawUrl, "SHAREPOINT_GRAPH_BASE_URL");
  const host = parsed.hostname.toLowerCase();
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  if (cleanPath !== "" && cleanPath !== "/") {
    throw new Error("SHAREPOINT_GRAPH_BASE_URL must be an origin without extra path segments");
  }

  if (parsed.protocol === "https:" && ALLOWED_MICROSOFT_GRAPH_HOSTS.has(host)) {
    if (parsed.port && parsed.port !== "443") {
      throw new Error("SHAREPOINT_GRAPH_BASE_URL must use default HTTPS port 443");
    }
    return parsed.origin;
  }

  if (
    allowLoopback &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    LOOPBACK_HOSTS.has(host)
  ) {
    return parsed.origin;
  }

  throw new Error(
    `SHAREPOINT_GRAPH_BASE_URL host "${host}" or protocol "${parsed.protocol}" is not allowlisted (expected https://graph.microsoft.com)`
  );
}

/**
 * Validates a Microsoft Graph `@microsoft.graph.downloadUrl` or `/content` redirect target:
 * - Strictly requires `https:` (or loopback `http:`/`https:` ONLY when `allowLoopback: true`)
 * - Rejects embedded credentials, control chars, whitespace, path traversal, and fragments
 * - Blocks ALL private RFC1918, CGNAT, link-local, metadata, IPv6 ULA/mapped, and loopback hosts
 *   (loopback allowed solely in explicit `allowLoopback: true` local test mode)
 *
 * @param {unknown} rawUrl
 * @param {{ allowLoopback?: boolean }} [options]
 * @returns {string}
 */
export function validateSharePointDownloadUrl(rawUrl, { allowLoopback = false } = {}) {
  const parsed = parseStrictBaseUrl(rawUrl, "SharePoint downloadUrl", {
    maxLength: MAX_DOWNLOAD_URL_LENGTH,
    allowQuery: true,
  });
  const host = parsed.hostname.toLowerCase();
  const loopback = isLoopbackHost(host);

  if (parsed.protocol === "https:") {
    if (loopback) {
      if (!allowLoopback) {
        throw new Error(`SharePoint downloadUrl blocked loopback host "${host}"`);
      }
      return parsed.href;
    }
    if (isSsrfBlockedHost(host)) {
      throw new Error(`SharePoint downloadUrl blocked by SSRF guard for host "${host}"`);
    }
    if (parsed.port && parsed.port !== "443") {
      throw new Error("SharePoint downloadUrl must use default HTTPS port 443");
    }
    return parsed.href;
  }

  if (parsed.protocol === "http:" && allowLoopback && loopback) {
    return parsed.href;
  }

  throw new Error(
    `SharePoint downloadUrl must use HTTPS on a non-private host (got "${parsed.protocol}//${host}")`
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
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    !ALLOWED_LUAT_APP_HOSTS.has(parsed.hostname.toLowerCase()) ||
    (parsed.port && parsed.port !== "443")
  ) {
    return null;
  }
  return parsed.href.startsWith(LUAT_APP_ORIGIN_PREFIX) ? parsed.href : null;
}

/**
 * Strictly validates a DVCQG portal URL (`https://dichvucong.gov.vn/...`).
 *
 * @param {unknown} rawUrl
 * @returns {string | null}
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
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    !ALLOWED_DVCQG_HOSTS.has(parsed.hostname.toLowerCase()) ||
    (parsed.port && parsed.port !== "443")
  ) {
    return null;
  }
  return parsed.href.startsWith(DVCQG_ORIGIN_PREFIX) ? parsed.href : null;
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

export function isValidTthcProcedureCode(rawCode) {
  return typeof rawCode === "string" && TTHC_CODE_RE.test(rawCode.trim());
}

export function validateProcedureCode(rawCode) {
  const trimmed = typeof rawCode === "string" ? rawCode.trim() : "";
  if (!TTHC_CODE_RE.test(trimmed)) {
    throw new Error(`Invalid DVCQG TTHC procedure code "${String(rawCode ?? "").slice(0, 40)}"`);
  }
  return trimmed;
}

export function normalizeHsCodeInput(rawCode) {
  if (typeof rawCode !== "string") return null;
  const digits = rawCode.replace(/[\s.]/g, "");
  if (!/^(?:\d{4}|\d{6}|\d{8})$/.test(digits)) return null;
  return digits;
}

export function formatHsCodeDigits(digits) {
  const clean = normalizeHsCodeInput(digits);
  if (!clean) return String(digits ?? "");
  if (clean.length === 8) return `${clean.slice(0, 4)}.${clean.slice(4, 6)}.${clean.slice(6, 8)}`;
  if (clean.length === 6) return `${clean.slice(0, 4)}.${clean.slice(4, 6)}`;
  return clean;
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
    [doc.doc_uri, doc.node_uri, doc.canonicalUri, doc.uri].find(
      (candidate) => typeof candidate === "string" && candidate.trim().length > 0
    ) ?? "";
  const lowerUri = uri.trim().toLowerCase();
  if (lowerUri.startsWith("vn/vbhn/") || lowerUri.includes("/vbhn-")) {
    return true;
  }
  const docNumber =
    [doc.doc_number, doc.citedDocNumber, doc.cited_doc_number].find(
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

/**
 * Sanitizes an untrusted cloud filename/segment for display and virtual relative paths,
 * rejecting path traversal, control chars, or empty names. When `allowSlashes: true`
 * (e.g. Google Drive item names such as `Nghị định 01/2021/NĐ-CP.docx` or `Q1/2025`),
 * encodes `/` and `\` as U+2215 DIVISION SLASH (`∕`) so virtual display paths stay safe
 * while the item remains auditable by ID.
 *
 * @param {unknown} rawName
 * @param {{ allowSlashes?: boolean }} [options]
 * @returns {string}
 */
export function sanitizeCloudSegment(rawName, { allowSlashes = false } = {}) {
  if (typeof rawName !== "string") {
    throw new Error("Cloud item name must be a string");
  }
  const wellFormed =
    typeof rawName.toWellFormed === "function"
      ? rawName.toWellFormed()
      : rawName.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
  const trimmed = wellFormed.trim();
  if (
    !trimmed ||
    trimmed.length > 255 ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("\0") ||
    ASCII_CONTROL_RE.test(trimmed)
  ) {
    throw new Error(`Unsafe cloud item name rejected: "${String(rawName).slice(0, 64)}"`);
  }
  if (trimmed.includes("/") || trimmed.includes("\\")) {
    if (!allowSlashes) {
      throw new Error(`Unsafe cloud item name rejected: "${String(rawName).slice(0, 64)}"`);
    }
    return trimmed.replace(/[/\\]/g, "\u2215");
  }
  return trimmed;
}

async function readBoundedBytes(response, maxBytes) {
  const contentLengthHeader = response.headers?.get?.("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`Response exceeded maximum allowed size of ${maxBytes} bytes (413 guard)`);
    }
  }

  if (!response.body || typeof response.body.getReader !== "function") {
    const arrBuf = await response.arrayBuffer();
    if (arrBuf.byteLength > maxBytes) {
      throw new Error(`Response exceeded maximum allowed size of ${maxBytes} bytes (413 guard)`);
    }
    return Buffer.from(arrBuf);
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
          throw new Error(
            `Response exceeded maximum allowed size of ${maxBytes} bytes (413 guard)`
          );
        }
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
      }
    }
  } finally {
    reader.releaseLock?.();
  }

  return Buffer.concat(chunks, total);
}

function assertValidRequestUrl(url, { expectedOrigin = null, allowLoopback = false } = {}) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Invalid HTTP request URL");
  }
  if (parsed.username || parsed.password) {
    throw new Error("HTTP request URL must not contain embedded credentials");
  }
  const host = parsed.hostname.toLowerCase();
  const loopback = isLoopbackHost(host);
  if (parsed.protocol === "http:") {
    if (!allowLoopback || !loopback) {
      throw new Error(`Plain http:// blocked by SSRF guard for host "${host}"`);
    }
  } else if (parsed.protocol === "https:") {
    if (!loopback && isSsrfBlockedHost(host)) {
      throw new Error(`SSRF guard blocked private, link-local, or metadata host "${host}"`);
    }
    if (loopback && !allowLoopback) {
      throw new Error(`Loopback host "${host}" is disabled unless allowLoopback is set`);
    }
  } else {
    throw new Error(`Unsupported protocol "${parsed.protocol}"`);
  }
  if (expectedOrigin && parsed.origin !== expectedOrigin) {
    throw new Error(`Origin mismatch blocked by SSRF guard: expected ${expectedOrigin}`);
  }
  return parsed;
}

function parseRetryAfterMs(headerVal, maxMs = 60_000) {
  if (typeof headerVal !== "string" || !headerVal.trim()) return null;
  const trimmed = headerVal.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const secs = Number(trimmed);
    if (Number.isFinite(secs) && secs >= 0) {
      return Math.min(Math.round(secs * 1000), maxMs);
    }
  }
  const ts = Date.parse(trimmed);
  if (Number.isFinite(ts)) {
    const delta = ts - Date.now();
    return Math.min(Math.max(0, delta), maxMs);
  }
  return null;
}

/**
 * Executes a strict JSON HTTP request with:
 * - expected-origin pin & SSRF host check
 * - `redirect: "manual"` (all 3xx & opaque redirects rejected fail-closed)
 * - `AbortSignal.timeout(timeoutMs)`
 * - bounded response body size (`maxResponseBytes`)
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
    maxResponseBytes = DEFAULT_MAX_JSON_BYTES,
    secretsToRedact = [],
    fetchImpl = globalThis.fetch,
  } = {}
) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch API is unavailable");
  }

  const parsed = assertValidRequestUrl(url, { expectedOrigin, allowLoopback });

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
    response = await fetchImpl(parsed.toString(), init);
  } catch (err) {
    throw new Error(
      redactSecrets(
        `HTTP ${method} ${parsed.origin}${parsed.pathname} failed: ${err?.message || String(err)}`,
        secretsToRedact
      )
    );
  }

  if (
    response.type === "opaqueredirect" ||
    (response.status >= 300 && response.status < 400)
  ) {
    throw new Error(
      redactSecrets(
        `HTTP ${method} ${parsed.origin}${parsed.pathname} blocked: unexpected redirect (${response.status}) is not permitted`,
        secretsToRedact
      )
    );
  }

  let rawBytes;
  try {
    rawBytes = await readBoundedBytes(response, maxResponseBytes);
  } catch (err) {
    throw new Error(redactSecrets(err?.message || String(err), secretsToRedact));
  }

  const rawText = rawBytes.toString("utf8");
  let data = null;
  if (rawText.trim()) {
    try {
      data = JSON.parse(rawText);
    } catch (err) {
      if (response.ok) {
        throw new Error(
          redactSecrets(
            `Invalid JSON response from ${method} ${parsed.origin}${parsed.pathname}: ${err?.message || String(err)}`,
            secretsToRedact
          )
        );
      }
      data = null;
    }
  }

  return {
    status: response.status,
    ok: response.ok,
    data,
    rawText,
    retryAfterMs: parseRetryAfterMs(response.headers?.get?.("retry-after")),
  };
}

/**
 * Executes a strict binary HTTP download with:
 * - expected-origin pin & SSRF host check
 * - `redirect: "manual"` (rejects 3xx fail-closed by default; optionally supports
 *   a single validated cross-origin download redirect when `followValidatedDownloadRedirect: true`
 *   with ALL `Authorization` / `Cookie` / `x-api-key` headers stripped!)
 * - `AbortSignal.timeout(timeoutMs)`
 * - bounded response body size (`maxResponseBytes`)
 * - secret redaction on every error path
 */
export async function fetchBufferStrict(
  url,
  {
    method = "GET",
    headers = {},
    expectedOrigin = null,
    allowLoopback = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_DOWNLOAD_BYTES,
    followValidatedDownloadRedirect = false,
    secretsToRedact = [],
    fetchImpl = globalThis.fetch,
  } = {}
) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch API is unavailable");
  }

  const parsed = assertValidRequestUrl(url, { expectedOrigin, allowLoopback });

  const reqHeaders = {
    "User-Agent": USER_AGENT,
    ...headers,
  };

  let response;
  try {
    response = await fetchImpl(parsed.toString(), {
      method,
      headers: reqHeaders,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new Error(
      redactSecrets(
        `HTTP ${method} ${parsed.origin}${parsed.pathname} failed: ${err?.message || String(err)}`,
        secretsToRedact
      )
    );
  }

  if (
    response.type === "opaqueredirect" ||
    (response.status >= 300 && response.status < 400)
  ) {
    if (!followValidatedDownloadRedirect) {
      throw new Error(
        redactSecrets(
          `HTTP ${method} ${parsed.origin}${parsed.pathname} blocked: unexpected redirect (${response.status}) is not permitted`,
          secretsToRedact
        )
      );
    }

    const location = response.headers?.get?.("location");
    if (!location) {
      throw new Error(
        redactSecrets(
          `HTTP ${method} ${parsed.origin}${parsed.pathname} redirect (${response.status}) missing Location header`,
          secretsToRedact
        )
      );
    }

    let resolvedRedirect;
    try {
      resolvedRedirect = new URL(location, parsed.toString()).toString();
    } catch {
      throw new Error("SharePoint download redirect contained an invalid Location URL");
    }

    // Validate the redirected download URL strictly (HTTPS + non-private-IP + no creds)
    const safeRedirectUrl = validateSharePointDownloadUrl(resolvedRedirect, { allowLoopback });

    // Strip ALL sensitive credential headers before following the cross-origin download hop!
    const strippedHeaders = { "User-Agent": USER_AGENT };
    let redirectResponse;
    try {
      redirectResponse = await fetchImpl(safeRedirectUrl, {
        method: "GET",
        headers: strippedHeaders,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const safeTarget = new URL(safeRedirectUrl);
      throw new Error(
        redactSecrets(
          `Download redirect GET ${safeTarget.origin}${safeTarget.pathname} failed: ${err?.message || String(err)}`,
          secretsToRedact
        )
      );
    }

    if (
      redirectResponse.type === "opaqueredirect" ||
      (redirectResponse.status >= 300 && redirectResponse.status < 400)
    ) {
      throw new Error(
        redactSecrets(
          `Chained download redirect (${redirectResponse.status}) blocked fail-closed`,
          secretsToRedact
        )
      );
    }

    let redirectBuffer;
    try {
      redirectBuffer = await readBoundedBytes(redirectResponse, maxResponseBytes);
    } catch (err) {
      throw new Error(redactSecrets(err?.message || String(err), secretsToRedact));
    }

    return {
      status: redirectResponse.status,
      ok: redirectResponse.ok,
      buffer: redirectBuffer,
      contentType: redirectResponse.headers?.get?.("content-type") || "",
      redirectedToOrigin: new URL(safeRedirectUrl).origin,
      retryAfterMs: parseRetryAfterMs(redirectResponse.headers?.get?.("retry-after")),
    };
  }

  let buffer;
  try {
    buffer = await readBoundedBytes(response, maxResponseBytes);
  } catch (err) {
    throw new Error(redactSecrets(err?.message || String(err), secretsToRedact));
  }

  return {
    status: response.status,
    ok: response.ok,
    buffer,
    contentType: response.headers?.get?.("content-type") || "",
    redirectedToOrigin: null,
    retryAfterMs: parseRetryAfterMs(response.headers?.get?.("retry-after")),
  };
}
