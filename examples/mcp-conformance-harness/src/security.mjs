/**
 * Security controls for `examples/mcp-conformance-harness`:
 * - Strict HTTPS / loopback MCP endpoint allowlists & SSRF / private IP / metadata blocking
 * - `redirect: "manual"` fail-closed HTTP client with AbortSignal timeout & bounded response caps
 * - Deep secret redaction (`dos_sk_*`, `whsec_*`, `Bearer *`, `x-api-key`, caller secrets)
 * - Workspace output path traversal & symlink rejection (including intermediate & dangling symlinks)
 * - Vietnam timezone (`Asia/Ho_Chi_Minh`) ISO date helper, Canonical ELI/AKN URI & VBHN helpers
 *
 * Zero third-party dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import { existsSync, lstatSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export const HARNESS_VERSION = "0.56.0";
export const MCP_PROTOCOL_VERSION = "2025-03-26";
export const DEFAULT_MCP_ENDPOINT = "https://api.dos.ai/mcp/law";
export const LUAT_APP_ORIGIN_PREFIX = "https://luat.app/";
export const DVCQG_ORIGIN_PREFIX = "https://dichvucong.gov.vn/";
export const ANLE_ORIGIN_PREFIX = "https://anle.toaan.gov.vn/";
export const USER_AGENT = `dos-law-mcp-conformance-harness/${HARNESS_VERSION}`;
export const DEFAULT_TIMEOUT_MS = 15_000;
export const MIN_TIMEOUT_MS = 500;
export const MAX_TIMEOUT_MS = 60_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 4 * 1024 * 1024; // 4 MiB
export const MAX_URL_LENGTH = 2048;
export const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";

export const ALLOWED_DOS_MCP_HOSTS = Object.freeze(new Set(["api.dos.ai", "beta-api.dos.ai"]));
export const ALLOWED_DOS_MCP_PATHS = Object.freeze(new Set(["/mcp/law"]));
export const LOOPBACK_HOSTS = Object.freeze(new Set(["127.0.0.1", "localhost", "::1", "[::1]"]));
export const ALLOWED_GOV_APEX_HOSTS = Object.freeze(new Set(["vbpl.vn", "quochoi.vn"]));

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en:
    "Not legal advice, not tax advice, and not professional advice. " +
    "Automated MCP 2025-03-26 conformance results and Vietnamese legal guardrail checks are technical " +
    "and informational references only. Consolidated texts (VBHN / Văn bản hợp nhất) are non-operative " +
    "editorial references and do not replace official primary statutes. Always verify official texts on " +
    "https://luat.app/ and https://dichvucong.gov.vn/ and consult qualified legal or tax counsel.",
  vi:
    "Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. " +
    "Kết quả kiểm định tuân thủ MCP 2025-03-26 và kiểm tra rào chắn pháp lý Việt Nam chỉ mang tính " +
    "tham khảo kỹ thuật tự động. Văn bản hợp nhất (VBHN) chỉ là tài liệu biên tập tham khảo, không thay thế " +
    "văn bản quy phạm pháp luật gốc đang có hiệu lực. Luôn đối chiếu văn bản chính thức tại https://luat.app/ " +
    "và https://dichvucong.gov.vn/ đồng thời tham vấn luật sư hoặc chuyên gia thuế có thẩm quyền.",
});

export const VBHN_WARNING = Object.freeze({
  en:
    "VBHN (Consolidated Text) Notice: Consolidated texts (Văn bản hợp nhất) are non-operative editorial " +
    "references only. Cite the operative primary Law/Decree/Circular and amending statutes directly.",
  vi:
    "Cảnh báo VBHN (Văn bản hợp nhất): Văn bản hợp nhất chỉ là tài liệu biên tập tham khảo, KHÔNG thay thế " +
    "văn bản quy phạm pháp luật gốc đang có hiệu lực. Luôn trích dẫn trực tiếp Luật/Nghị định/Thông tư gốc.",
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

const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_HOST_RE = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i;
const SAFE_SESSION_ID_RE = /^[\x21-\x7E]{1,256}$/;
const URI_YEAR_RE = /^(?:19|20|21)\d{2}$/;
const URI_SLUG_RE = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;
const URI_SEGMENT_RE = /^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const SEGMENT_DEPTH = Object.freeze({
  part: 1,
  app: 1,
  ch: 2,
  sec: 3,
  art: 4,
  cl: 5,
  pt: 6,
});

/**
 * Formats a Date as `YYYY-MM-DD` in Vietnam timezone (`Asia/Ho_Chi_Minh`, UTC+7).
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
 * Validates an MCP Streamable HTTP `Mcp-Session-Id` header value (printable visible ASCII).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidMcpSessionId(value) {
  return typeof value === "string" && SAFE_SESSION_ID_RE.test(value);
}

/**
 * Redacts API keys, Bearer headers, webhook secrets, auth headers, and caller-supplied
 * secret literals (including URL-encoded variants) from strings.
 *
 * @param {unknown} text
 * @param {string[]} [extraSecrets]
 * @returns {string}
 */
export function redactSecrets(text, extraSecrets = []) {
  let out = String(text ?? "")
    .replace(
      /(["']?authorization["']?\s*[:=]\s*["']?)(?:[A-Za-z][A-Za-z0-9._-]{0,31}(?:\s+|%20|\+))?[^\s"',;&}]+/gi,
      "$1[REDACTED]"
    )
    .replace(/Bearer(?:\s+|%20|\+)[^\s"',;&}]+/gi, "Bearer [REDACTED]")
    .replace(
      /(["']?(?:x-api-key|api[_-]?key|signing_secret_once|webhook_secret)["']?\s*[:=]\s*["']?)(?!Bearer(?:\s|%20|\+))[^\s"',;&}]+/gi,
      "$1[REDACTED]"
    )
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/whsec_[A-Za-z0-9_.-]+/g, "whsec_[REDACTED]");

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
        // Ignore URI encoding edge cases
      }
    }
  }

  for (const secret of Array.from(literals).sort((a, b) => b.length - a.length)) {
    out = out.replaceAll(secret, "[REDACTED]");
  }
  return out;
}

const SENSITIVE_OBJECT_KEY_RE =
  /^(?:authorization|x-api-key|api[_-]?key|apikey|secret|signing_secret_once|webhook_secret|token|access[_-]?token|refresh[_-]?token|password)$/i;

/**
 * Recursively redacts secrets from every string and sensitive property inside nested objects/arrays.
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

function isPrivateIpv4Octets(a, b, c = 0) {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (includes Oracle Cloud metadata 192.0.0.192)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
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
 * Returns true if hostname is a loopback host (`127.0.0.1`, `localhost`, `::1`).
 *
 * @param {unknown} hostname
 * @returns {boolean}
 */
export function isLoopbackHost(hostname) {
  const normalized = String(hostname ?? "").toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return normalized === "127.0.0.1" || normalized === "localhost" || normalized === "::1";
}

/**
 * Returns true if hostname is a cloud metadata, link-local, loopback, private RFC1918/CGNAT/ULA,
 * multicast/reserved, or internal hostname blocked by SSRF policy.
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
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal") ||
    normalized === "metadata.google.internal" ||
    normalized === "metadata.goog" ||
    normalized === "metadata" ||
    normalized === "instance-data"
  ) {
    return true;
  }

  // Decimal, octal, or hex numeric IPv4 encodings (e.g., 2130706433, 0x7f000001)
  if (/^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(normalized)) {
    return true;
  }
  // Shorthand dotted numeric IPv4 (e.g. 127.1, 10.0.1, 0177.0.0.1)
  if (/^(?:0x[0-9a-f]+|\d+)(?:\.(?:0x[0-9a-f]+|\d+)){1,3}$/i.test(normalized)) {
    const ipv4 = parseDottedIpv4(normalized);
    if (!ipv4) return true;
    // Reject leading-zero octal octets
    if (normalized.split(".").some((part) => part.length > 1 && part.startsWith("0"))) {
      return true;
    }
    return isPrivateIpv4Octets(ipv4[0], ipv4[1], ipv4[2]);
  }

  if (normalized.includes(":")) {
    if (
      normalized === "::" ||
      normalized === "0:0:0:0:0:0:0:0" ||
      normalized === "::1" ||
      normalized === "0:0:0:0:0:0:0:1"
    ) {
      return true;
    }
    if (
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") ||
      normalized.startsWith("fea") ||
      normalized.startsWith("feb") ||
      normalized.startsWith("ff")
    ) {
      return true;
    }
    const v4MappedDotted = /^(?:::|(?:0+:){5})ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(normalized);
    if (v4MappedDotted) {
      const mapped = parseDottedIpv4(v4MappedDotted[1]);
      return mapped ? isPrivateIpv4Octets(mapped[0], mapped[1], mapped[2]) : true;
    }
    const v4MappedHex = /^(?:::|(?:0+:){5})ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
    if (v4MappedHex) {
      const hi = parseInt(v4MappedHex[1], 16);
      const lo = parseInt(v4MappedHex[2], 16);
      const a = (hi >> 8) & 0xff;
      const b = hi & 0xff;
      const c = (lo >> 8) & 0xff;
      return isPrivateIpv4Octets(a, b, c);
    }
  }

  return false;
}

function parseStrictUrl(rawUrl, label, { allowQuery = false } = {}) {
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
  if (!allowQuery && (parsed.search || parsed.hash)) {
    throw new Error(`${label} must not contain query parameters or fragments`);
  }
  if (parsed.hash) {
    throw new Error(`${label} must not contain URL fragments`);
  }
  if (parsed.pathname.includes("..") || trimmed.includes("..")) {
    throw new Error(`${label} must not contain path traversal segments`);
  }
  return parsed;
}

/**
 * Validates and normalizes the target Streamable HTTP MCP endpoint URL.
 *
 * Strict allowlist:
 * 1. Canonical DOS MCP hosts (`https://api.dos.ai/mcp/law` or `https://beta-api.dos.ai/mcp/law`, port 443)
 * 2. Local loopback (`http://127.0.0.1:<port>/...`, `http://localhost:<port>/...`, `http://[::1]:<port>/...`)
 *    ONLY when `allowLoopback: true`.
 * 3. Explicitly allowlisted third-party HTTPS MCP proxy hosts via `allowCustomHttpsHosts`, still strictly
 *    enforcing `https:`, non-SSRF public hosts, and no embedded credentials.
 *
 * @param {string} [rawUrl]
 * @param {{ allowLoopback?: boolean, allowCustomHttpsHosts?: string[] }} [options]
 * @returns {string}
 */
export function validateMcpEndpointUrl(
  rawUrl = DEFAULT_MCP_ENDPOINT,
  { allowLoopback = false, allowCustomHttpsHosts = [] } = {}
) {
  const parsed = parseStrictUrl(rawUrl, "MCP endpoint");
  const host = parsed.hostname.toLowerCase();
  const cleanPath = parsed.pathname.replace(/\/+$/, "") || "/";

  if (parsed.protocol === "https:" && ALLOWED_DOS_MCP_HOSTS.has(host)) {
    if (parsed.port && parsed.port !== "443") {
      throw new Error("DOS MCP endpoint must use default HTTPS port 443");
    }
    if (!ALLOWED_DOS_MCP_PATHS.has(cleanPath)) {
      throw new Error(`DOS MCP endpoint path must be /mcp/law (got "${cleanPath}")`);
    }
    return `${parsed.origin}${cleanPath}`;
  }

  if (
    allowLoopback &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    LOOPBACK_HOSTS.has(host)
  ) {
    if (cleanPath !== "/mcp/law" && cleanPath !== "/mcp") {
      throw new Error(
        `Loopback MCP endpoint path must be /mcp/law or /mcp (got "${cleanPath}")`
      );
    }
    return `${parsed.origin}${cleanPath}`;
  }

  const normalizedCustomHosts = new Set(
    (Array.isArray(allowCustomHttpsHosts) ? allowCustomHttpsHosts : [])
      .map((h) => String(h ?? "").trim().toLowerCase())
      .filter((h) => h.length > 0 && SAFE_HOST_RE.test(h))
  );

  if (parsed.protocol === "https:" && normalizedCustomHosts.has(host)) {
    if (isLoopbackHost(host) || isSsrfBlockedHost(host)) {
      throw new Error(`Custom MCP host "${host}" is blocked by SSRF policy`);
    }
    if (parsed.port && parsed.port !== "443") {
      throw new Error("Custom HTTPS MCP endpoint must use default HTTPS port 443");
    }
    if (cleanPath === "/") {
      throw new Error("Custom HTTPS MCP endpoint must specify an explicit MCP path (e.g., /mcp/law)");
    }
    return `${parsed.origin}${cleanPath}`;
  }

  throw new Error(
    `MCP endpoint "${parsed.origin}${cleanPath}" is not allowlisted (expected https://api.dos.ai/mcp/law or loopback with --allow-loopback)`
  );
}

/**
 * Validates a `subscribe_changes` webhook URL: strictly requires public HTTPS, no embedded
 * credentials, no path traversal, and blocks loopback / RFC1918 / link-local / cloud metadata SSRF targets.
 *
 * @param {unknown} rawUrl
 * @returns {string}
 */
export function validateWebhookUrl(rawUrl) {
  const parsed = parseStrictUrl(rawUrl, "webhook_url", { allowQuery: true });
  if (parsed.protocol !== "https:") {
    throw new Error("webhook_url must use the https:// scheme");
  }
  const host = parsed.hostname.toLowerCase();
  if (isLoopbackHost(host) || isSsrfBlockedHost(host)) {
    throw new Error(`webhook_url host "${host}" is blocked by SSRF policy`);
  }
  if (!host.includes(".")) {
    throw new Error(`webhook_url host "${host}" must be a fully-qualified public domain`);
  }
  return parsed.href;
}

/**
 * Strictly validates an official DVCQG procedure URL (`https://dichvucong.gov.vn/...`).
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
    parsed.hostname.toLowerCase() !== "dichvucong.gov.vn" ||
    (parsed.port && parsed.port !== "443") ||
    parsed.pathname.includes("..") ||
    !parsed.href.startsWith(DVCQG_ORIGIN_PREFIX)
  ) {
    return null;
  }
  return parsed.href;
}

/**
 * Strictly validates a safe HTTPS non-SSRF provenance URL (e.g., for HS tariff or statute sources).
 *
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
export function sanitizeSafeHttpsUrl(rawUrl) {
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
  if (isLoopbackHost(host) || isSsrfBlockedHost(host) || !host.includes(".")) {
    return null;
  }
  return parsed.href;
}

/**
 * Validates Canonical ELI/AKN Vietnamese Legal URI syntax.
 *
 * @param {unknown} rawCandidate
 * @returns {boolean}
 */
export function isValidCanonicalUri(rawCandidate) {
  if (typeof rawCandidate !== "string") return false;
  const trimmed = rawCandidate.trim().toLowerCase();
  const hashIdx = trimmed.indexOf("#");
  const uri = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  if (uri.length < 8 || uri.length > 256 || uri.includes("..") || uri.includes("//")) {
    return false;
  }
  const parts = uri.split("/");
  if (parts.length < 4) return false;
  const [country, docType, yearStr, normalizedNumber, ...segments] = parts;
  if (country !== "vn" || !LEGAL_DOC_TYPES.has(docType)) return false;
  if (!URI_YEAR_RE.test(yearStr) || !URI_SLUG_RE.test(normalizedNumber)) return false;
  let lastDepth = 0;
  for (const seg of segments) {
    const match = URI_SEGMENT_RE.exec(seg);
    if (!match) return false;
    const depth = SEGMENT_DEPTH[match[1]];
    if (depth <= lastDepth) return false;
    lastDepth = depth;
  }
  return true;
}

/**
 * Determines whether a citation string, URI, or structured payload refers to a consolidated
 * VBHN (Văn bản hợp nhất) document rather than an operative primary statute.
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
  const candidates = [
    doc.doc_uri,
    doc.node_uri,
    doc.uri,
    doc.doc_number,
    doc.title,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim().length > 0 && isConsolidatedVbhn(candidate)) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves an output or input file path strictly inside `workspaceRoot`, rejecting
 * path traversal (`..`) and symlinks (including intermediate and dangling symlinks).
 *
 * @param {string} targetPath
 * @param {string} [workspaceRoot]
 * @returns {string}
 */
export function resolveSafeWorkspacePath(targetPath, workspaceRoot = process.cwd()) {
  if (typeof targetPath !== "string" || targetPath.trim().length === 0) {
    throw new Error("Path must be a non-empty string");
  }
  if (/[\u0000-\u001F\u007F]/.test(targetPath)) {
    throw new Error("Path contains illegal control characters");
  }
  const absRoot = resolve(workspaceRoot);
  const canonicalRoot = realpathSync(absRoot);
  let candidate;
  if (isAbsolute(targetPath)) {
    const absTarget = resolve(targetPath);
    const relFromAbs = relative(absRoot, absTarget);
    if (
      relFromAbs !== "" &&
      relFromAbs !== ".." &&
      !relFromAbs.startsWith(`..${sep}`) &&
      !isAbsolute(relFromAbs)
    ) {
      candidate = resolve(canonicalRoot, relFromAbs);
    } else {
      candidate = absTarget;
    }
  } else {
    candidate = resolve(canonicalRoot, targetPath);
  }

  const rel = relative(canonicalRoot, candidate);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`Path "${targetPath}" escapes workspace root "${canonicalRoot}"`);
  }

  // Walk every path segment under canonicalRoot to block existing & dangling symlinks
  const segments = rel.split(sep).filter(Boolean);
  let cursor = canonicalRoot;
  for (const segment of segments) {
    cursor = join(cursor, segment);
    try {
      const stat = lstatSync(cursor);
      if (stat.isSymbolicLink()) {
        throw new Error(`Symlink rejected at path "${cursor}"`);
      }
    } catch (err) {
      if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
        // Non-existent leaf/parent segments are allowed for --out destinations
        break;
      }
      throw err;
    }
  }

  if (existsSync(candidate)) {
    const realCandidate = realpathSync(candidate);
    const realRel = relative(canonicalRoot, realCandidate);
    if (realRel === ".." || realRel.startsWith(`..${sep}`) || isAbsolute(realRel)) {
      throw new Error(`Resolved path "${targetPath}" escapes workspace root`);
    }
  }

  return candidate;
}

/**
 * Streams and reads a Response body as UTF-8 text while enforcing a strict maximum byte limit.
 *
 * @param {Response} response
 * @param {number} [maxBytes]
 * @returns {Promise<string>}
 */
export async function readBoundedText(response, maxBytes = DEFAULT_MAX_RESPONSE_BYTES) {
  const contentLengthHeader = response.headers?.get?.("content-length");
  if (contentLengthHeader !== null && contentLengthHeader !== undefined) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      if (response.body?.cancel) {
        await response.body.cancel().catch(() => {});
      }
      throw new Error(`Response Content-Length ${declared} exceeds limit of ${maxBytes} bytes`);
    }
  }

  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    const byteLength = Buffer.byteLength(text, "utf8");
    if (byteLength > maxBytes) {
      throw new Error(`Response body (${byteLength} bytes) exceeds limit of ${maxBytes} bytes`);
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
        throw new Error(`Response body exceeded limit of ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(
    chunks.map((chunk) => Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength))
  ).toString("utf8");
}

/**
 * Fail-closed HTTP fetch enforcing `redirect: "manual"`, strict timeout, bounded response cap,
 * and secret redaction on any thrown errors.
 *
 * @param {string} url
 * @param {object} [options]
 * @param {string} [options.method]
 * @param {Record<string, string>} [options.headers]
 * @param {string} [options.body]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.maxResponseBytes]
 * @param {string[]} [options.extraSecrets]
 * @param {typeof globalThis.fetch} [options.fetchImpl]
 * @returns {Promise<{ status: number, headers: Headers, text: string }>}
 */
export async function safeFetch(
  url,
  {
    method = "POST",
    headers = {},
    body,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    extraSecrets = [],
    fetchImpl = globalThis.fetch,
  } = {}
) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch API is unavailable (Node.js >= 20 required)");
  }
  const boundedTimeout = Math.min(Math.max(Number(timeoutMs) || DEFAULT_TIMEOUT_MS, MIN_TIMEOUT_MS), MAX_TIMEOUT_MS);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Request timed out after ${boundedTimeout}ms`)), boundedTimeout);
  if (typeof timer.unref === "function") {
    timer.unref();
  }

  try {
    const response = await fetchImpl(url, {
      method,
      headers,
      body,
      redirect: "manual",
      signal: controller.signal,
    });

    if (response.status >= 300 && response.status < 400) {
      if (response.body?.cancel) {
        await response.body.cancel().catch(() => {});
      }
      const location = redactSecrets(response.headers?.get?.("location") ?? "", extraSecrets);
      throw new Error(
        `Fail-closed redirect rejection: HTTP ${response.status} redirect to "${location || "(missing location)"}" is forbidden`
      );
    }

    const text = await readBoundedText(response, maxResponseBytes);
    return {
      status: response.status,
      headers: response.headers,
      text,
    };
  } catch (err) {
    const msg = redactSecrets(err instanceof Error ? err.message : String(err), extraSecrets);
    throw new Error(msg);
  } finally {
    clearTimeout(timer);
  }
}
