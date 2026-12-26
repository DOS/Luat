/**
 * Hardened security controls, strict DOS Legal Core & official Vietnamese government URL
 * allowlists, SSRF/redirect guards, pre-HTTP `dos_sk_` leak prevention, deep secret redaction,
 * workspace symlink/path-traversal containment, CSV formula-injection neutralization, and
 * domain validators for `examples/vn-healthcare-cosmetics-dvcqg-compliance`.
 *
 * Zero external runtime dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import crypto from "node:crypto";
import { existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import net from "node:net";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export const PACKAGE_VERSION = "0.55.0";
export const TOOL_NAME = "vn-healthcare-cosmetics-dvcqg-compliance";
export const USER_AGENT = `dos-law-vn-healthcare-cosmetics-dvcqg-compliance/${PACKAGE_VERSION}`;
export const DEFAULT_API_BASE_URL = "https://api.dos.ai/v1/law";
export const ALLOWED_DOS_HOSTS = Object.freeze(new Set(["api.dos.ai", "beta-api.dos.ai"]));
export const CANONICAL_DVCQG_ORIGIN = "https://dichvucong.gov.vn/";
export const CANONICAL_MOH_ORIGIN = "https://moh.gov.vn/";
export const CANONICAL_LUAT_APP_ORIGIN = "https://luat.app/";
export const ALLOWED_GOV_APEX_HOSTS = Object.freeze(new Set(["vbpl.vn", "quochoi.vn"]));
export const LOOPBACK_HOSTS = Object.freeze(new Set(["127.0.0.1", "localhost", "::1", "[::1]"]));

export const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";
export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_HTTP_BODY_BYTES = 128 * 1024; // 128 KiB
export const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_URL_LENGTH = 2048;
export const MIN_SECRET_LENGTH = 32;
export const MAX_BATCH_PRODUCTS = 200;
export const DEFAULT_REPLAY_TOLERANCE_SECONDS = 300;

// Vietnam statutory cutover dates
export const PHARMACY_LAW_44_2024_EFFECTIVE_DATE = "2025-07-01";
export const DECREE_168_2025_EFFECTIVE_DATE = "2025-07-01";
export const DECREE_07_2023_EFFECTIVE_DATE = "2023-03-03";

export const MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER =
  "Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh";

export const BILINGUAL_DISCLAIMER_EN =
  "Not legal advice, not medical advice, and not tax advice. Automated Vietnam Ministry of Health (MOH), DVCQG Administrative Procedure (TTHC), cosmetics (Circular 06/2011/TT-BYT), food & health supplements (Decree 15/2018/NĐ-CP), medical devices (Decree 98/2021/NĐ-CP & 07/2023/NĐ-CP), pharmacy (Law 105/2016/QH13 & 44/2024/QH15), and advertising (Law 16/2012/QH13) compliance checks are informational references only. Consolidated texts (VBHN / Văn bản hợp nhất) are non-operative editorial references and do not replace official primary statutes. Always verify primary legal texts on https://luat.app/, https://dichvucong.gov.vn/, and https://moh.gov.vn/, and consult licensed Vietnamese legal, regulatory, medical, or tax professionals before filing dossiers or publishing labeling/advertising.";

export const BILINGUAL_DISCLAIMER_VI =
  "Không phải tư vấn pháp lý, không phải tư vấn y tế và không phải tư vấn thuế. Kết quả rà soát tự động quy định Bộ Y tế (BYT), Thủ tục hành chính DVCQG (TTHC), mỹ phẩm (Thông tư 06/2011/TT-BYT), thực phẩm & thực phẩm bảo vệ sức khỏe (Nghị định 15/2018/NĐ-CP), trang thiết bị y tế (Nghị định 98/2021/NĐ-CP & 07/2023/NĐ-CP), dược (Luật 105/2016/QH13 & 44/2024/QH15) và quảng cáo (Luật 16/2012/QH13) chỉ mang tính tham khảo. Văn bản hợp nhất (VBHN) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc. Luôn đối chiếu văn bản gốc tại https://luat.app/, https://dichvucong.gov.vn/ và https://moh.gov.vn/, đồng thời tham vấn luật sư, chuyên gia pháp chế y tế, bác sĩ/dược sĩ hoặc chuyên gia thuế có thẩm quyền trước khi nộp hồ sơ hoặc phát hành nhãn/quảng cáo.";

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en: BILINGUAL_DISCLAIMER_EN,
  vi: BILINGUAL_DISCLAIMER_VI,
});

export const VBHN_WARNING = Object.freeze({
  en:
    "VBHN (Consolidated Text) Notice: Consolidated texts (Văn bản hợp nhất) are non-operative editorial references only. Cite the operative primary Law/Decree/Circular and amending statutes directly in MOH dossiers, labels, and regulatory filings.",
  vi:
    "Cảnh báo VBHN (Văn bản hợp nhất): Văn bản hợp nhất chỉ là tài liệu biên tập tham khảo, KHÔNG thay thế văn bản quy phạm pháp luật gốc. Hồ sơ công bố, đăng ký lưu hành và nội dung pháp lý nên trích dẫn trực tiếp Luật/Nghị định/Thông tư gốc và các văn bản sửa đổi, bổ sung.",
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
  ]),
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

export const ASCII_CONTROL_RE = /[\u0000-\u001F\u007F]/;
const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?$/i;
const VN_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const HS_CODE_GROUPED_RE = /^(?:[0-9]{2}|[0-9]{4}(?:[.\s]?[0-9]{2}){0,2})$/;
const HS_CODE_DIGITS_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
const PROCEDURE_CODE_OR_SLUG_RE = /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const DOS_API_KEY_DETECT_RE = /dos_sk_/i;
const V1_SIG_RE = /^v1=[0-9a-f]{64}$/;
const POSITIVE_INT_RE = /^[1-9]\d*$/;
const CSV_FORMULA_LEADING_RE = /^(?:[\u0000-\u0020]*[=+\-@]|[\t\r\n])/;
const URI_YEAR_RE = /^(?:19|20|21)\d{2}$/;
const URI_SLUG_RE = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;
const URI_SEGMENT_RE = /^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;

const PLACEHOLDER_SECRET_MARKERS = [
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
];

const SENSITIVE_KEY_PATTERN =
  /^(?:(?:[a-z0-9_-]*[-_])?(?:api[-_]?key|secret|token|password)|[a-z0-9]*(?:ApiKey|Secret|Token|Password)|authorization|x-api-key|cookie|set-cookie|x-dos-legal-signature|x-compliance-signature|x-webhook-signature)$/i;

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

/**
 * Standard hardened HTTP response headers.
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

// ---------------------------------------------------------------------------
// Secret validation, pre-HTTP dos_sk_ leak prevention & deep redaction
// ---------------------------------------------------------------------------

/**
 * Enforce that a signing secret is non-empty, >= 32 bytes, not a placeholder,
 * and has non-trivial character entropy.
 */
export function assertStrongSecret(secret, label = "Signing secret") {
  if (typeof secret !== "string") {
    throw new Error(`${label} is required and must be a string.`);
  }
  const trimmed = secret.trim();
  if (Buffer.byteLength(trimmed, "utf8") < MIN_SECRET_LENGTH) {
    throw new Error(`${label} must be at least ${MIN_SECRET_LENGTH} bytes.`);
  }
  if (trimmed.startsWith("<") && trimmed.endsWith(">")) {
    throw new Error(`${label} must not be a placeholder value.`);
  }
  const lower = trimmed.toLowerCase();
  for (const marker of PLACEHOLDER_SECRET_MARKERS) {
    if (lower.includes(marker)) {
      throw new Error(`${label} must not contain placeholder marker "${marker}".`);
    }
  }
  if (new Set(trimmed).size <= 2) {
    throw new Error(`${label} has insufficient entropy.`);
  }
  return trimmed;
}

function matchesDosKeyRawOrDecoded(raw) {
  if (typeof raw !== "string" || !raw) return false;
  if (DOS_API_KEY_DETECT_RE.test(raw)) return true;
  let current = raw;
  for (let i = 0; i < 3; i += 1) {
    if (!current.includes("%")) break;
    const decoded = current.replace(/%([0-7][0-9a-f])/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
    if (decoded === current) break;
    if (DOS_API_KEY_DETECT_RE.test(decoded)) return true;
    current = decoded;
  }
  return false;
}

/**
 * Pre-HTTP leak guard: returns true if any nested string, URL, Buffer, TypedArray,
 * Header, Map, Set, URLSearchParams, array, or plain object contains a raw or
 * percent-encoded `dos_sk_` key.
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
      Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("utf8"),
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
 * Redact API keys, Bearer/Basic tokens, HMAC signatures, secret fields, and
 * caller-supplied secret literals deeply across strings, Errors, arrays, and objects.
 */
export function redactSecrets(input, extraSecrets = [], memo = new WeakMap(), ancestors = new Set()) {
  const literalSet = new Set();
  for (const raw of Array.isArray(extraSecrets) ? extraSecrets : []) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (trimmed.length >= 6) {
      literalSet.add(trimmed);
      try {
        const encoded = encodeURIComponent(trimmed);
        if (encoded !== trimmed && encoded.length >= 6) {
          literalSet.add(encoded);
        }
      } catch {
        // ignore encoding edge cases
      }
    }
  }
  const literals = Array.from(literalSet).sort((a, b) => b.length - a.length);

  if (typeof input === "string") {
    let out = input;
    for (const secret of literals) {
      out = out.replaceAll(secret, "[REDACTED]");
    }
    out = out
      .replace(/\bBearer(?:\s+|%20|\+)[^\s"',;&}]+/gi, "Bearer [REDACTED]")
      .replace(/(Authorization\s*[:=]\s*)Basic\s+[A-Za-z0-9+/=._-]+/gi, "$1Basic [REDACTED]")
      .replace(/\bBasic\s+([A-Za-z0-9+/]{8,}={0,2})\b/g, (match, b64) => {
        if (b64.length % 4 !== 0) return match;
        try {
          const decoded = Buffer.from(b64, "base64").toString("utf8");
          if (/^[\x20-\x7E]+:[\x20-\x7E]+$/.test(decoded)) {
            return "Basic [REDACTED]";
          }
        } catch {
          // Not valid base64 credential
        }
        return match;
      })
      .replace(/\bdos_(?:sk|pk|whsec)_[A-Za-z0-9_.-]{4,}\b/gi, "[REDACTED_DOS_KEY]")
      .replace(/\bwhsec_[A-Za-z0-9_.-]{4,}\b/gi, "[REDACTED_WEBHOOK_SECRET]")
      .replace(/\bv1=[0-9a-fA-F]{32,}\b/g, "v1=[REDACTED_SIG]")
      .replace(/\bsha256=[0-9a-fA-F]{32,}\b/gi, "sha256=[REDACTED_SIG]")
      .replace(
        /"(dos_api_key|dosApiKey|api_key|apiKey|access_token|accessToken|webhook_secret|webhookSecret|secret|token|password|authorization|x-api-key)"\s*:\s*"(?:[^"\\]|\\.)*"/gi,
        '"$1":"[REDACTED]"',
      )
      .replace(
        /\b(dos_api_key|dosApiKey|api_key|apiKey|access_token|accessToken|webhook_secret|webhookSecret|secret|token|password|authorization)\s*=\s*[^\s&"',;]+/gi,
        "$1=[REDACTED]",
      );
    return out;
  }

  if (input === null || input === undefined || typeof input !== "object") {
    return input;
  }
  if (ancestors.has(input)) {
    return "[Circular]";
  }
  if (memo.has(input)) {
    return memo.get(input);
  }

  ancestors.add(input);
  try {
    if (input instanceof Error) {
      const errOut = {
        name: input.name,
        message: redactSecrets(input.message, literals, memo, ancestors),
      };
      memo.set(input, errOut);
      return errOut;
    }
    if (Array.isArray(input)) {
      const outArr = [];
      memo.set(input, outArr);
      for (const item of input) {
        outArr.push(redactSecrets(item, literals, memo, ancestors));
      }
      return outArr;
    }

    const outObj = {};
    memo.set(input, outObj);
    for (const [key, value] of Object.entries(input)) {
      if (SENSITIVE_KEY_PATTERN.test(key.trim())) {
        outObj[key] = "[REDACTED]";
      } else {
        outObj[key] = redactSecrets(value, literals, memo, ancestors);
      }
    }
    return outObj;
  } finally {
    ancestors.delete(input);
  }
}

export function redactObjectDeep(value, extraSecrets = []) {
  return redactSecrets(value, extraSecrets);
}

// ---------------------------------------------------------------------------
// Strict URL allowlists & SSRF / redirect guards
// ---------------------------------------------------------------------------

function isPrivateOrBlockedIpv4(ip) {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918
  if (a === 192 && b === 168) return true; // RFC 1918
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isPrivateOrBlockedIpv6(rawIp) {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, "");
  if (ip === "::1" || ip === "::") return true;
  if (ip.startsWith("fc") || ip.startsWith("fd")) return true; // ULA fc00::/7
  if (/^fe[89ab]/.test(ip)) return true; // Link-local fe80::/10
  if (ip.startsWith("ff")) return true; // Multicast ff00::/8
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice(7);
    if (net.isIP(mapped) === 4) {
      return isPrivateOrBlockedIpv4(mapped);
    }
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrBlockedIpv4(dotted);
    }
    return true;
  }
  return false;
}

export function isLoopbackHost(hostname) {
  const lower = String(hostname ?? "").toLowerCase();
  return LOOPBACK_HOSTS.has(lower);
}

/**
 * Validate and normalize the DOS Legal Core REST v1 base URL against strict
 * allowlist and SSRF rules.
 */
export function validateApiBaseUrl(rawUrl = DEFAULT_API_BASE_URL, options = {}) {
  const { allowLoopbackHttp = false } = options;
  if (typeof rawUrl !== "string") {
    throw new Error("DOS_LAW_BASE_URL must be a non-empty string.");
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    throw new Error("DOS_LAW_BASE_URL is empty, too long, or contains whitespace/control characters.");
  }
  if (/(?:^|\/)\.\.(?:\/|$)/.test(trimmed)) {
    throw new Error("DOS_LAW_BASE_URL must not contain path traversal segments.");
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("DOS_LAW_BASE_URL is not a valid URL.");
  }

  if (parsed.username || parsed.password) {
    throw new Error("DOS_LAW_BASE_URL must not contain embedded credentials.");
  }
  if (parsed.search || parsed.hash) {
    throw new Error("DOS_LAW_BASE_URL must not include query parameters or fragments.");
  }
  if (parsed.pathname.includes("..")) {
    throw new Error("DOS_LAW_BASE_URL must not contain path traversal segments.");
  }

  const hostname = parsed.hostname.toLowerCase();
  const bareHost = hostname.replace(/^\[|\]$/g, "");
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  const loopback = isLoopbackHost(hostname);

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`SSRF guard: unsupported protocol "${parsed.protocol}".`);
  }

  if (loopback) {
    if (!allowLoopbackHttp) {
      throw new Error("SSRF guard: loopback targets require explicit allowLoopbackHttp opt-in.");
    }
    if (cleanPath !== "/v1/law") {
      throw new Error("SSRF guard: loopback DOS_LAW_BASE_URL path must be /v1/law.");
    }
    return `${parsed.origin}${cleanPath}`;
  }

  if (parsed.protocol !== "https:") {
    throw new Error("SSRF guard: plain HTTP is forbidden for non-loopback targets.");
  }

  if (
    bareHost === "metadata.google.internal" ||
    bareHost.endsWith(".internal") ||
    bareHost.endsWith(".local") ||
    bareHost.endsWith(".localhost")
  ) {
    throw new Error(`SSRF guard: blocked internal hostname "${hostname}".`);
  }

  const ipVersion = net.isIP(bareHost);
  if (ipVersion === 4 && isPrivateOrBlockedIpv4(bareHost)) {
    throw new Error(`SSRF guard: blocked private or reserved IPv4 address "${bareHost}".`);
  }
  if (ipVersion === 6 && isPrivateOrBlockedIpv6(bareHost)) {
    throw new Error(`SSRF guard: blocked private or reserved IPv6 address "${bareHost}".`);
  }

  if (!ALLOWED_DOS_HOSTS.has(hostname)) {
    throw new Error(
      `SSRF guard: host "${hostname}" is not in the DOS Legal Core allowlist (expected https://api.dos.ai/v1/law).`,
    );
  }
  if (parsed.port && parsed.port !== "443") {
    throw new Error("SSRF guard: non-default port is not allowed for DOS Legal Core API.");
  }
  if (cleanPath !== "/v1/law") {
    throw new Error("DOS_LAW_BASE_URL path must be /v1/law.");
  }

  return `${parsed.origin}${cleanPath}`;
}

/**
 * Strictly allowlist canonical `https://dichvucong.gov.vn/...` DVCQG portal URLs.
 */
export function sanitizeDvcqgSourceUrl(rawUrl) {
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
    parsed.hostname.toLowerCase() !== "dichvucong.gov.vn" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.port !== "" && parsed.port !== "443")
  ) {
    return null;
  }
  const normalized = parsed.toString();
  return normalized.startsWith(CANONICAL_DVCQG_ORIGIN) ? normalized : null;
}

/**
 * Strictly allowlist official Vietnamese government/legal URLs (`*.gov.vn`, `vbpl.vn`,
 * `quochoi.vn`, `luat.app`, or `api.dos.ai`). Returns `null` if off-origin or invalid.
 */
export function sanitizeOfficialLegalUrl(rawUrl) {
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
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.port !== "" && parsed.port !== "443")
  ) {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    (host.endsWith(".gov.vn") && host.length > ".gov.vn".length) ||
    ALLOWED_GOV_APEX_HOSTS.has(host) ||
    host === "www.vbpl.vn" ||
    host === "luat.app" ||
    ALLOWED_DOS_HOSTS.has(host)
  ) {
    return parsed.toString();
  }
  return null;
}

// ---------------------------------------------------------------------------
// Workspace path-traversal & symlink containment
// ---------------------------------------------------------------------------

function lstatOrNull(targetPath) {
  try {
    return lstatSync(targetPath);
  } catch {
    return null;
  }
}

function isWithinRoot(realRoot, candidateAbs) {
  if (candidateAbs === realRoot) return true;
  const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
  return candidateAbs.startsWith(prefix);
}

export function assertSafeWorkspaceRoot(rawRoot) {
  if (typeof rawRoot !== "string" || !rawRoot.trim() || rawRoot.includes("\0")) {
    throw new Error("Workspace root must be a valid directory path.");
  }
  const absRoot = resolve(rawRoot);
  if (!existsSync(absRoot)) {
    throw new Error(`Workspace root does not exist: "${rawRoot}".`);
  }
  const lst = lstatSync(absRoot);
  if (lst.isSymbolicLink()) {
    throw new Error(`Workspace root must not be a symlink: "${rawRoot}".`);
  }
  const st = statSync(absRoot);
  if (!st.isDirectory()) {
    throw new Error(`Workspace root is not a directory: "${rawRoot}".`);
  }
  return realpathSync(absRoot);
}

/**
 * Resolve a target file path strictly inside `workspaceRoot`, rejecting path traversal,
 * null bytes, and final/intermediate/dangling symlinks.
 */
export function resolveSafeWorkspacePath(workspaceRoot, rawTargetPath, { mustExist = true } = {}) {
  const lexicalRoot = resolve(workspaceRoot);
  const realRoot = assertSafeWorkspaceRoot(workspaceRoot);
  if (typeof rawTargetPath !== "string" || !rawTargetPath.trim() || rawTargetPath.includes("\0")) {
    throw new Error("Target file path must be a non-empty string without null bytes.");
  }
  if (ASCII_CONTROL_RE.test(rawTargetPath)) {
    throw new Error("Target file path contains control characters.");
  }
  let candidate;
  if (isAbsolute(rawTargetPath)) {
    const absTarget = resolve(rawTargetPath);
    if (isWithinRoot(realRoot, absTarget)) {
      candidate = absTarget;
    } else if (isWithinRoot(lexicalRoot, absTarget)) {
      // Rebase lexical workspace root (e.g. macOS /tmp -> /private/tmp) onto realRoot while keeping per-segment symlink checks
      candidate = resolve(realRoot, relative(lexicalRoot, absTarget));
    } else {
      candidate = absTarget;
    }
  } else {
    candidate = resolve(realRoot, rawTargetPath);
  }

  if (!isWithinRoot(realRoot, candidate) || candidate === realRoot) {
    throw new Error(
      `Path traversal blocked for "${rawTargetPath}": resolves outside workspace root.`,
    );
  }

  const relFromRoot = relative(realRoot, candidate).replace(/\\/g, "/");
  const segments = relFromRoot.split("/").filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg === "." || seg === "..")) {
    throw new Error(`Path traversal blocked for "${rawTargetPath}".`);
  }

  let cursor = realRoot;
  for (let i = 0; i < segments.length; i += 1) {
    cursor = join(cursor, segments[i]);
    const lst = lstatOrNull(cursor);

    if (!lst) {
      if (mustExist) {
        throw new Error(`File not found inside workspace: "${rawTargetPath}".`);
      }
      const parentReal = realpathSync(resolve(cursor, ".."));
      const remaining = segments.slice(i);
      const safeAbs = join(parentReal, ...remaining);
      if (!isWithinRoot(realRoot, safeAbs) || safeAbs === realRoot) {
        throw new Error(
          `Path traversal blocked for "${rawTargetPath}": resolves outside workspace root.`,
        );
      }
      return {
        absPath: safeAbs,
        relPath: relative(realRoot, safeAbs).replace(/\\/g, "/"),
      };
    }

    if (lst.isSymbolicLink()) {
      throw new Error(
        `Symlink blocked inside workspace for "${rawTargetPath}": symlinks are disallowed.`,
      );
    }
  }

  const finalReal = realpathSync(cursor);
  if (!isWithinRoot(realRoot, finalReal) || finalReal === realRoot) {
    throw new Error(
      `Symlink/path traversal blocked for "${rawTargetPath}": resolves outside workspace root.`,
    );
  }

  return {
    absPath: finalReal,
    relPath: relFromRoot,
  };
}

// ---------------------------------------------------------------------------
// Strict outbound HTTP JSON client (redirect: "manual", timeout, byte cap)
// ---------------------------------------------------------------------------

async function readBoundedResponseText(response, maxBytes) {
  const rawContentLength =
    typeof response.headers?.get === "function"
      ? response.headers.get("content-length")
      : (response.headers?.["content-length"] ?? response.headers?.["Content-Length"] ?? null);
  if (typeof rawContentLength === "string" && /^\d+$/.test(rawContentLength.trim())) {
    const declaredBytes = Number(rawContentLength.trim());
    if (declaredBytes > maxBytes) {
      await response.body?.cancel?.().catch(() => {});
      const err = new Error(`Upstream response exceeded maximum size of ${maxBytes} bytes.`);
      err.code = "UPSTREAM_RESPONSE_TOO_LARGE";
      throw err;
    }
  }

  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      const err = new Error(`Upstream response exceeded maximum size of ${maxBytes} bytes.`);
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
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          const err = new Error(`Upstream response exceeded maximum size of ${maxBytes} bytes.`);
          err.code = "UPSTREAM_RESPONSE_TOO_LARGE";
          throw err;
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock?.();
  }

  return Buffer.concat(
    chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)),
  ).toString("utf8");
}

/**
 * Execute an outbound JSON request with pre-HTTP `dos_sk_` leak prevention,
 * strict redirect blocking (`redirect: "manual"` + explicit 3xx/opaqueredirect rejection),
 * timeout, bounded response size, and automatic deep secret redaction.
 */
export async function fetchJsonStrict(
  url,
  {
    method = "GET",
    headers = {},
    body = undefined,
    expectedOrigin = null,
    allowLoopbackHttp = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    secretsToRedact = [],
    fetchImpl = globalThis.fetch,
  } = {},
) {
  if (typeof fetchImpl !== "function") {
    return {
      ok: false,
      status: null,
      error: {
        code: "FETCH_UNAVAILABLE",
        status: null,
        message: "Global fetch API is unavailable (requires Node.js >= 20).",
      },
      data: null,
    };
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return {
      ok: false,
      status: null,
      error: { code: "INVALID_URL", status: null, message: "Invalid outbound request URL." },
      data: null,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      status: null,
      error: {
        code: "SSRF_BLOCKED",
        status: null,
        message: "Outbound request URL must not contain embedded credentials.",
      },
      data: null,
    };
  }

  const host = parsed.hostname.toLowerCase();
  const bareHost = host.replace(/^\[|\]$/g, "");
  const loopback = isLoopbackHost(host);

  if (loopback && !allowLoopbackHttp) {
    return {
      ok: false,
      status: null,
      error: {
        code: "SSRF_BLOCKED",
        status: null,
        message: `SSRF guard blocked loopback host "${host}" unless allowLoopbackHttp is enabled.`,
      },
      data: null,
    };
  }
  if (parsed.protocol !== "https:" && !(allowLoopbackHttp && parsed.protocol === "http:" && loopback)) {
    return {
      ok: false,
      status: null,
      error: {
        code: "SSRF_BLOCKED",
        status: null,
        message: `SSRF guard blocked outbound protocol "${parsed.protocol}" for host "${host}".`,
      },
      data: null,
    };
  }
  if (!loopback) {
    const ipVer = net.isIP(bareHost);
    if (
      (ipVer === 4 && isPrivateOrBlockedIpv4(bareHost)) ||
      (ipVer === 6 && isPrivateOrBlockedIpv6(bareHost)) ||
      bareHost === "metadata.google.internal" ||
      bareHost.endsWith(".internal") ||
      bareHost.endsWith(".local") ||
      bareHost.endsWith(".localhost") ||
      !ALLOWED_DOS_HOSTS.has(host) ||
      (parsed.port && parsed.port !== "443")
    ) {
      return {
        ok: false,
        status: null,
        error: {
          code: "SSRF_BLOCKED",
          status: null,
          message: `SSRF guard blocked outbound request to host "${host}".`,
        },
        data: null,
      };
    }
  }
  if (expectedOrigin && parsed.origin !== expectedOrigin) {
    return {
      ok: false,
      status: null,
      error: {
        code: "SSRF_ORIGIN_MISMATCH",
        status: null,
        message: `Outbound origin "${parsed.origin}" does not match expected origin "${expectedOrigin}".`,
      },
      data: null,
    };
  }

  if (containsDosApiKey(parsed.href) || (body !== undefined && containsDosApiKey(body))) {
    return {
      ok: false,
      status: null,
      error: {
        code: "PRE_HTTP_SECRET_LEAK_BLOCKED",
        status: null,
        message: "Blocked outbound request: dos_sk_ API key must never appear in URL or JSON body.",
      },
      data: null,
    };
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
    init.body = typeof body === "string" ? body : JSON.stringify(body);
  }

  let res;
  try {
    res = await fetchImpl(parsed.href, init);
  } catch (err) {
    return {
      ok: false,
      status: null,
      error: {
        code: "UPSTREAM_NETWORK_ERROR",
        status: null,
        message: redactSecrets(err instanceof Error ? err.message : String(err), secretsToRedact),
      },
      data: null,
    };
  }

  if (res.redirected || res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
    await res.body?.cancel?.().catch(() => {});
    return {
      ok: false,
      status: res.status,
      error: {
        code: "UPSTREAM_REDIRECT_BLOCKED",
        status: res.status,
        message: `Upstream HTTP redirect (${res.status}) is blocked fail-closed by SSRF guard.`,
      },
      data: null,
    };
  }

  let rawText;
  try {
    rawText = await readBoundedResponseText(res, maxResponseBytes);
  } catch (err) {
    const code =
      err && typeof err === "object" && err.code === "UPSTREAM_RESPONSE_TOO_LARGE"
        ? "UPSTREAM_RESPONSE_TOO_LARGE"
        : "UPSTREAM_NETWORK_ERROR";
    return {
      ok: false,
      status: res.status,
      error: {
        code,
        status: res.status,
        message: redactSecrets(err instanceof Error ? err.message : String(err), secretsToRedact),
      },
      data: null,
    };
  }

  let parsedBody = null;
  try {
    parsedBody = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsedBody = null;
  }

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: {
        code: `UPSTREAM_HTTP_${res.status}`,
        status: res.status,
        message: redactSecrets(
          parsedBody?.error?.message ??
            parsedBody?.message ??
            parsedBody?.error ??
            rawText.slice(0, 200) ??
            `HTTP ${res.status}`,
          secretsToRedact,
        ),
      },
      data: null,
    };
  }

  if (parsedBody === null || typeof parsedBody !== "object") {
    return {
      ok: false,
      status: res.status,
      error: {
        code: "UPSTREAM_INVALID_JSON",
        status: res.status,
        message: "Upstream returned non-JSON response.",
      },
      data: null,
    };
  }

  return { ok: true, status: res.status, error: null, data: parsedBody };
}

// ---------------------------------------------------------------------------
// Constant-time HMAC-SHA256 webhook helper (optional inbound webhook auth)
// ---------------------------------------------------------------------------

export function signWebhookPayload(
  secret,
  timestampSeconds,
  rawBody,
  { method = undefined, path = undefined } = {},
) {
  const strongSecret = assertStrongSecret(secret, "Webhook secret");
  const ts = String(timestampSeconds);
  const bodyBuf = toRawBodyBuffer(rawBody);
  const prefix =
    method && path
      ? `${ts}.${String(method).toUpperCase()}.${String(path)}.`
      : `${ts}.`;
  const payload = Buffer.concat([Buffer.from(prefix, "utf8"), bodyBuf]);
  const digest = crypto.createHmac("sha256", strongSecret).update(payload).digest("hex");
  return `v1=${digest}`;
}

export function verifyWebhookSignature({
  secret,
  rawBody,
  headers,
  method = undefined,
  path = undefined,
  signatureHeader = "x-compliance-signature",
  timestampHeader = "x-compliance-timestamp",
  nowMs = Date.now(),
  toleranceSeconds = DEFAULT_REPLAY_TOLERANCE_SECONDS,
}) {
  let strongSecret;
  try {
    strongSecret = assertStrongSecret(secret, "Webhook secret");
  } catch (err) {
    return { ok: false, status: 500, code: "WEBHOOK_SECRET_MISCONFIGURED", message: err.message };
  }

  const getSingle = (name) => {
    const needle = name.toLowerCase();
    let found = null;
    let count = 0;
    const entries =
      typeof headers?.entries === "function"
        ? Array.from(headers.entries())
        : Object.entries(headers ?? {});
    for (const [k, v] of entries) {
      if (k.toLowerCase() !== needle) continue;
      if (Array.isArray(v)) {
        if (v.length > 1) return { duplicate: true, value: null };
        if (v.length === 1) {
          const s = String(v[0]);
          if (s.includes(",")) return { duplicate: true, value: null };
          found = s.trim();
          count += 1;
        }
      } else if (v !== undefined && v !== null) {
        const s = String(v);
        if (s.includes(",")) return { duplicate: true, value: null };
        found = s.trim();
        count += 1;
      }
    }
    if (count > 1) return { duplicate: true, value: null };
    return { duplicate: false, value: found || null };
  };

  const sigHdr = getSingle(signatureHeader);
  const tsHdr = getSingle(timestampHeader);
  if (sigHdr.duplicate || tsHdr.duplicate) {
    return {
      ok: false,
      status: 401,
      code: "DUPLICATE_WEBHOOK_HEADER",
      message: "Duplicate authentication headers are not allowed.",
    };
  }
  if (!sigHdr.value || !tsHdr.value) {
    return {
      ok: false,
      status: 401,
      code: "MISSING_WEBHOOK_AUTH",
      message: `Missing required ${signatureHeader} or ${timestampHeader} header.`,
    };
  }
  if (!POSITIVE_INT_RE.test(tsHdr.value) || !V1_SIG_RE.test(sigHdr.value)) {
    return {
      ok: false,
      status: 401,
      code: "MALFORMED_WEBHOOK_SIGNATURE",
      message: "Malformed webhook timestamp or v1 signature.",
    };
  }

  const tsSec = Number(tsHdr.value);
  const nowSec = Math.floor(nowMs / 1000);
  if (Math.abs(nowSec - tsSec) > toleranceSeconds) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_TIMESTAMP_OUT_OF_WINDOW",
      message: `Webhook timestamp exceeds ±${toleranceSeconds}s replay window.`,
    };
  }

  const expected = signWebhookPayload(strongSecret, tsSec, rawBody, { method, path });
  const bufA = Buffer.from(sigHdr.value, "utf8");
  const bufB = Buffer.from(expected, "utf8");
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return {
      ok: false,
      status: 401,
      code: "INVALID_WEBHOOK_SIGNATURE",
      message: "Webhook HMAC-SHA256 signature verification failed.",
    };
  }

  return { ok: true, status: 200, code: "OK", message: "Verified." };
}

// ---------------------------------------------------------------------------
// Pre-HTTP domain validators (dates, HS codes, TTHC, Canonical ELI/AKN URI, VBHN)
// ---------------------------------------------------------------------------

export function formatVietnamIsoDate(date = new Date()) {
  const target = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(target.getTime())) {
    throw new Error("Invalid Date passed to formatVietnamIsoDate.");
  }
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: VIETNAM_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(target);
}

function isRealCalendarDate(year, month, day) {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function normalizeIsoDate(rawDate) {
  if (typeof rawDate !== "string") return null;
  const trimmed = rawDate.trim();
  if (!trimmed || ASCII_CONTROL_RE.test(trimmed)) return null;

  let m = ISO_DATE_RE.exec(trimmed);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    return isRealCalendarDate(y, mo, d) ? trimmed : null;
  }

  m = ISO_TIMESTAMP_RE.exec(trimmed);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const hh = Number(m[4]);
    const mm = Number(m[5]);
    const ss = m[6] !== undefined ? Number(m[6]) : 0;
    const tz = m[7];
    if (!isRealCalendarDate(y, mo, d) || hh > 23 || mm > 59 || ss > 59) return null;
    if (tz) {
      const parsedMs = Date.parse(trimmed);
      if (Number.isNaN(parsedMs)) return null;
      return formatVietnamIsoDate(new Date(parsedMs));
    }
    return `${m[1]}-${m[2]}-${m[3]}`;
  }

  m = VN_DATE_RE.exec(trimmed);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    const y = Number(m[3]);
    if (!isRealCalendarDate(y, mo, d)) return null;
    return `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }

  return null;
}

export function validateIsoDate(rawDate, fieldName = "as_of_date") {
  if (typeof rawDate !== "string" || !ISO_DATE_RE.test(rawDate.trim())) {
    throw new Error(`${fieldName} must be an ISO date in YYYY-MM-DD format.`);
  }
  const normalized = normalizeIsoDate(rawDate.trim());
  if (!normalized) {
    throw new Error(`${fieldName} "${rawDate.trim()}" is not a valid calendar date.`);
  }
  return normalized;
}

export function normalizeHsCode(rawCode) {
  if (typeof rawCode !== "string" && typeof rawCode !== "number") return null;
  const trimmed = String(rawCode).trim();
  if (!trimmed || trimmed.length > 16 || ASCII_CONTROL_RE.test(trimmed)) {
    return null;
  }
  if (!HS_CODE_GROUPED_RE.test(trimmed)) {
    return null;
  }
  const digits = trimmed.replace(/[.\s]/g, "");
  if (!HS_CODE_DIGITS_RE.test(digits)) {
    return null;
  }
  return digits;
}

export function formatHsCode(digits) {
  const clean = normalizeHsCode(digits);
  if (!clean) return String(digits ?? "");
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}.${clean.slice(4, 6)}.${clean.slice(6, 8)}`;
  }
  if (clean.length === 6) {
    return `${clean.slice(0, 4)}.${clean.slice(4, 6)}`;
  }
  return clean;
}

export function normalizeHsRegime(rawRegime) {
  if (rawRegime === undefined || rawRegime === null || rawRegime === "") {
    return null;
  }
  if (typeof rawRegime !== "string") return null;
  const upper = rawRegime.trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (upper === "VNEAEU" || upper === "EAEU") {
    return "VN_EAEU";
  }
  return HS_TARIFF_REGIME_SET.has(upper) ? upper : null;
}

export function validateProcedureCodeOrSlug(rawCode) {
  if (typeof rawCode !== "string") return null;
  const trimmed = rawCode.trim();
  if (!PROCEDURE_CODE_OR_SLUG_RE.test(trimmed)) {
    return null;
  }
  return trimmed;
}

/**
 * Validate a DOS canonical ELI/AKN URI (`vn/{doc_type}/{year}/{slug}[/{segment}...]`).
 * Returns `null` when valid, or an error string when invalid.
 */
export function validateCanonicalUriSyntax(uri) {
  if (typeof uri !== "string" || !uri.trim()) {
    return "Canonical URI must be a non-empty string.";
  }
  const trimmed = uri.trim();
  if (trimmed.length > 256 || CONTROL_OR_SPACE_RE.test(trimmed) || trimmed.includes("..")) {
    return "Canonical URI contains forbidden characters or exceeds 256 chars.";
  }
  const parts = trimmed.split("/");
  if (parts.length < 4 || parts[0] !== "vn") {
    return "Canonical URI must start with vn/{doc_type}/{year}/{slug}.";
  }
  if (!LEGAL_DOC_TYPES.has(parts[1])) {
    return `Unsupported doc_type "${parts[1]}" in canonical URI.`;
  }
  if (!URI_YEAR_RE.test(parts[2])) {
    return `Invalid year "${parts[2]}" in canonical URI.`;
  }
  if (!URI_SLUG_RE.test(parts[3])) {
    return `Invalid document slug "${parts[3]}" in canonical URI.`;
  }
  let prevDepth = 0;
  for (let i = 4; i < parts.length; i += 1) {
    const m = URI_SEGMENT_RE.exec(parts[i]);
    if (!m) {
      return `Invalid structural segment "${parts[i]}" in canonical URI.`;
    }
    const depth = SEGMENT_DEPTH[m[1]];
    if (depth <= prevDepth) {
      return `Out-of-order structural segment "${parts[i]}" in canonical URI.`;
    }
    prevDepth = depth;
  }
  return null;
}

export function buildLuatAppUriUrl(uri) {
  if (validateCanonicalUriSyntax(uri)) return null;
  return `${CANONICAL_LUAT_APP_ORIGIN}van-ban/${uri
    .trim()
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/")}`;
}

/**
 * Returns true if a document number, doc_type, or canonical URI refers to a
 * non-operative consolidated text (VBHN / Văn bản hợp nhất).
 */
export function isConsolidatedVbhn(input) {
  if (!input) return false;
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (/^vn\/vbhn\//i.test(trimmed)) return true;
    if (/\bVBHN\b/i.test(trimmed)) return true;
    if (/văn\s+bản\s+hợp\s+nhất/i.test(trimmed)) return true;
    return false;
  }
  if (typeof input === "object") {
    const docType = String(input.doc_type ?? input.docType ?? "").toLowerCase();
    if (docType === "vbhn" || docType === "van_ban_hop_nhat" || docType === "consolidated") {
      return true;
    }
    return (
      isConsolidatedVbhn(input.doc_number ?? input.docNumber) ||
      isConsolidatedVbhn(input.doc_uri ?? input.docUri ?? input.node_uri ?? input.canonicalUri) ||
      isConsolidatedVbhn(input.title)
    );
  }
  return false;
}

/**
 * Separate operative primary statutes from non-operative VBHN consolidated texts.
 */
export function partitionOperativeAndVbhn(items) {
  const operative = [];
  const consolidatedVbhn = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (isConsolidatedVbhn(item)) {
      consolidatedVbhn.push(item);
    } else {
      operative.push(item);
    }
  }
  return { operative, consolidatedVbhn };
}
