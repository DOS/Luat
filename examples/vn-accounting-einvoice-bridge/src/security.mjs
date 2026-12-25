/**
 * Hardened security controls for `examples/vn-accounting-einvoice-bridge`:
 * - Strict DOS Legal Core & official Vietnamese portal URL allowlists (SSRF & redirect guards)
 * - Pre-HTTP `dos_sk_` API key leak detection (raw & percent-encoded)
 * - Deep secret redaction across strings, Errors, headers, and nested objects
 * - Constant-time HMAC-SHA256 verification for DOS Legal Watch (`X-DOS-Legal-*`)
 *   and MISA AMIS / Fast Accounting / Base.vn webhooks
 * - Bounded `DeliveryReplayCache` with `in_flight` state and error eviction
 * - Pre-HTTP input validators (MST/CCCD, Vietnam timezone dates, amounts, TTHC codes)
 *
 * Zero external runtime dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import crypto from "node:crypto";
import net from "node:net";

export const PACKAGE_VERSION = "0.51.0";
export const DEFAULT_API_BASE_URL = "https://api.dos.ai/v1/law";
export const ALLOWED_DOS_HOSTS = Object.freeze(new Set(["api.dos.ai", "beta-api.dos.ai"]));
export const CANONICAL_DVCQG_ORIGIN = "https://dichvucong.gov.vn/";
export const CANONICAL_GDT_EINVOICE_ORIGIN = "https://hoadondientu.gdt.gov.vn/";
export const CANONICAL_LUAT_APP_ORIGIN = "https://luat.app/";
export const ALLOWED_GOV_APEX_HOSTS = Object.freeze(new Set(["vbpl.vn", "quochoi.vn"]));
export const USER_AGENT = `dos-law-vn-accounting-einvoice-bridge/${PACKAGE_VERSION}`;

export const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";
export const DEFAULT_REPLAY_TOLERANCE_SECONDS = 300;
export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_HTTP_BODY_BYTES = 64 * 1024; // 64 KiB
export const MAX_URL_LENGTH = 2048;
export const MIN_SECRET_LENGTH = 16;
export const MAX_BATCH_ITEMS = 50;

// Vietnam statutory timeline & cashless thresholds
export const MODERN_EINVOICE_START_DATE = "2022-07-01"; // Decree 123/2020/NĐ-CP mandatory e-invoice cutover
export const DECREE_70_2025_EFFECTIVE_DATE = "2025-06-01"; // Decree 70/2025/NĐ-CP amending 123/2020/NĐ-CP
export const LAW_48_2024_EFFECTIVE_DATE = "2025-07-01"; // Law 48/2024/QH15 + Decree 181/2025/NĐ-CP
export const DECREE_168_2025_EFFECTIVE_DATE = "2025-07-01"; // #545 Decree 168/2025/NĐ-CP replacing 01/2021/NĐ-CP
export const DECREE_254_2026_EFFECTIVE_DATE = "2026-07-01"; // Decree 254/2026/NĐ-CP replacing 123/2020 & 70/2025
export const LAW_48_2024_CASHLESS_THRESHOLD_VND = 5_000_000;
export const PRE_2025_CASHLESS_THRESHOLD_VND = 20_000_000;
export const MAX_AMOUNT_VND = 1e15;

export const INVOICE_TYPES = Object.freeze([
  "vat_einvoice",
  "sales_einvoice",
  "pos_cash_register",
]);

export const PROCEDURE_DRIFT_SEVERITIES = Object.freeze([
  "expired",
  "partially_repealed",
  "amended",
  "not_yet_effective",
]);

export const PROCEDURE_DRIFT_SEVERITY_LABELS = Object.freeze({
  expired: "HẾT HIỆU LỰC (expired)",
  partially_repealed: "BÃI BỎ MỘT PHẦN (partially_repealed)",
  amended: "ĐÃ SỬA ĐỔI / BỔ SUNG (amended)",
  not_yet_effective: "CHƯA CÓ HIỆU LỰC (not_yet_effective)",
});

export const BILINGUAL_DISCLAIMER_EN =
  "Not legal or tax advice. For general Vietnamese legal and e-invoice compliance reference only — always verify supplier MST status, e-invoice XML on https://hoadondientu.gdt.gov.vn/, and Administrative Procedures (TTHC) on https://dichvucong.gov.vn/, and consult a licensed lawyer or certified tax adviser before posting or filing.";

export const BILINGUAL_DISCLAIMER_VI =
  "Không phải tư vấn pháp lý hoặc thuế. Thông tin chỉ mang tính tham khảo tuân thủ hóa đơn điện tử và pháp luật Việt Nam — luôn đối chiếu trực tiếp tình trạng MST nhà cung cấp, file XML hóa đơn trên https://hoadondientu.gdt.gov.vn/ và Thủ tục hành chính (TTHC) trên https://dichvucong.gov.vn/, đồng thời tham khảo luật sư hoặc chuyên gia thuế trước khi hạch toán hoặc kê khai.";

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en: BILINGUAL_DISCLAIMER_EN,
  vi: BILINGUAL_DISCLAIMER_VI,
});

const ASCII_CONTROL_RE = /[\u0000-\u001F\u007F]/;
const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const TAX_CODE_PATTERN = /^(?:\d{10}|\d{10}-\d{3}|\d{12})$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_DELIVERY_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;
const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;
const V1_SIG_PATTERN = /^v1=[0-9a-f]{64}$/;
const HEX_64_PATTERN = /^[0-9a-f]{64}$/i;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?$/i;
const VN_DATE_PATTERN = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const PROCEDURE_CODE_OR_SLUG_RE = /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const STRICT_DECIMAL_RE = /^\d+(?:\.\d+)?$/;
const VN_DOT_THOUSANDS_RE = /^[1-9]\d{0,2}(?:\.\d{3})+$/;
const DOS_API_KEY_DETECT_RE = /dos_sk_/i;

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
  /^(?:(?:[a-z0-9_-]*[-_])?(?:api[-_]?key|secret|token|password)|[a-z0-9]*(?:ApiKey|Secret|Token|Password)|authorization|x-api-key|cookie|set-cookie|x-dos-legal-signature|x-misa-signature|x-fast-signature|x-base-signature|x-webhook-signature)$/i;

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
 * Standard hardened HTTP response headers for the compliance bridge server.
 */
export function buildSecurityHeaders({ noStore = true, contentType = "application/json; charset=utf-8" } = {}) {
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

// ---------------------------------------------------------------------------
// Secret validation, pre-HTTP dos_sk_ leak prevention & deep redaction
// ---------------------------------------------------------------------------

/**
 * Enforce that a webhook signing secret is non-empty, >= 16 characters,
 * not a placeholder, and has non-trivial character entropy.
 */
export function assertStrongSecret(secret, label = "Signing secret") {
  if (typeof secret !== "string") {
    throw new Error(`${label} is required and must be a string.`);
  }
  const trimmed = secret.trim();
  if (trimmed.length < MIN_SECRET_LENGTH) {
    throw new Error(`${label} must be at least ${MIN_SECRET_LENGTH} characters.`);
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
 * Pre-HTTP leak guard: returns true if any nested string, URL, Header, Map, Set,
 * URLSearchParams, array, or plain object contains a raw or percent-encoded `dos_sk_` key.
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
 * Redact API keys, Bearer/Basic tokens, HMAC signatures, secret fields, and
 * caller-supplied secret literals deeply across strings, Errors, and objects.
 */
export function redactSecrets(input, extraSecrets = [], memo = new WeakMap(), ancestors = new Set()) {
  const literals = Array.from(
    new Set(
      (Array.isArray(extraSecrets) ? extraSecrets : [])
        .map((s) => (typeof s === "string" ? s.trim() : ""))
        .filter((s) => s.length >= 6),
    ),
  ).sort((a, b) => b.length - a.length);

  if (typeof input === "string") {
    let out = input;
    for (const secret of literals) {
      out = out.replaceAll(secret, "[REDACTED]");
    }
    out = out
      .replace(/\bBearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
      .replace(/\bBasic\s+[A-Za-z0-9+/=._-]+/gi, "Basic [REDACTED]")
      .replace(/\bdos_(?:sk|pk|whsec)_[A-Za-z0-9_.-]{4,}\b/gi, "[REDACTED_DOS_KEY]")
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

function isLoopbackHost(hostname) {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "[::1]" || lower === "::1";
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
    host.endsWith(".gov.vn") ||
    ALLOWED_GOV_APEX_HOSTS.has(host) ||
    host === "www.vbpl.vn" ||
    host === "luat.app" ||
    ALLOWED_DOS_HOSTS.has(host)
  ) {
    return parsed.toString();
  }
  return null;
}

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
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        const err = new Error(`Upstream response exceeded maximum size of ${maxBytes} bytes.`);
        err.code = "UPSTREAM_RESPONSE_TOO_LARGE";
        throw err;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(
    chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)),
  ).toString("utf8");
}

/**
 * Execute an outbound JSON request with pre-HTTP `dos_sk_` leak prevention in URL/body,
 * strict redirect blocking (`redirect: "error"` + explicit 3xx rejection), timeout,
 * bounded response size, and automatic deep secret redaction.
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

  if (containsDosApiKey(url) || (body !== undefined && containsDosApiKey(body))) {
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
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  };
  if (body !== undefined) {
    reqHeaders["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetchImpl(url, init);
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

  if (res.redirected || (res.status >= 300 && res.status < 400)) {
    return {
      ok: false,
      status: res.status,
      error: {
        code: "UPSTREAM_REDIRECT_BLOCKED",
        status: res.status,
        message: `Upstream HTTP redirect (${res.status}) is blocked by SSRF guard.`,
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

  let parsed = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: {
        code: `UPSTREAM_HTTP_${res.status}`,
        status: res.status,
        message: redactSecrets(
          parsed?.error?.message ??
            parsed?.message ??
            parsed?.error ??
            rawText.slice(0, 200) ??
            `HTTP ${res.status}`,
          secretsToRedact,
        ),
      },
      data: null,
    };
  }

  if (parsed === null || typeof parsed !== "object") {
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

  return { ok: true, status: res.status, error: null, data: parsed };
}

// ---------------------------------------------------------------------------
// Constant-time HMAC-SHA256 verification & bounded replay cache
// ---------------------------------------------------------------------------

function extractSingleHeader(headers, targetName) {
  if (!headers || typeof headers !== "object") {
    return { found: false, duplicate: false, value: null };
  }
  const needle = targetName.toLowerCase();
  let matchedValue = null;
  let matchCount = 0;

  const entries =
    typeof headers.entries === "function" ? Array.from(headers.entries()) : Object.entries(headers);

  for (const [key, rawVal] of entries) {
    if (key.toLowerCase() !== needle) continue;
    if (Array.isArray(rawVal)) {
      if (rawVal.length === 0) continue;
      if (rawVal.length > 1) {
        return { found: true, duplicate: true, value: null };
      }
      const str = String(rawVal[0]);
      if (str.includes(",")) {
        return { found: true, duplicate: true, value: null };
      }
      matchedValue = str;
      matchCount += 1;
    } else if (rawVal !== undefined && rawVal !== null) {
      const str = String(rawVal);
      if (str.includes(",")) {
        return { found: true, duplicate: true, value: null };
      }
      matchedValue = str;
      matchCount += 1;
    }
  }

  if (matchCount > 1) {
    return { found: true, duplicate: true, value: null };
  }
  if (matchCount === 0 || matchedValue === null || matchedValue.trim() === "") {
    return { found: false, duplicate: false, value: null };
  }
  return { found: true, duplicate: false, value: matchedValue.trim() };
}

function constantTimeEqualStrings(a, b) {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Bounded TTL cache for webhook `delivery_id` deduplication with `in_flight` protection
 * and eviction on handler error.
 */
export class DeliveryReplayCache {
  constructor({ ttlMs = 15 * 60 * 1000, maxEntries = 10_000 } = {}) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.entries = new Map();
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
      if (entry.state !== "in_flight") {
        this.entries.delete(id);
        return true;
      }
    }
    return false;
  }

  record(deliveryId, nowMs = Date.now(), state = "done") {
    this.prune(nowMs);
    const key = String(deliveryId).toLowerCase();
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      if (!this.#evictOldestDone()) {
        return false;
      }
    }
    this.entries.set(key, { state, expiresAt: nowMs + this.ttlMs });
    return true;
  }

  markInFlight(deliveryId, nowMs = Date.now()) {
    return this.record(deliveryId, nowMs, "in_flight");
  }

  markDone(deliveryId, nowMs = Date.now()) {
    return this.record(deliveryId, nowMs, "done");
  }

  delete(deliveryId) {
    this.entries.delete(String(deliveryId).toLowerCase());
  }
}

/**
 * Compute canonical DOS Legal Watch webhook signature:
 *   `v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_request_body>"))>`
 */
export function signDosLegalWatchPayload(secret, timestamp, rawBody) {
  const validSecret = assertStrongSecret(secret, "DOS Legal Watch secret");
  const tsStr = String(timestamp);
  if (!POSITIVE_INT_PATTERN.test(tsStr)) {
    throw new Error("Timestamp must be a positive integer Unix epoch in seconds.");
  }
  const bodyBuf = toRawBodyBuffer(rawBody);
  const hmac = crypto.createHmac("sha256", validSecret);
  hmac.update(`${tsStr}.`, "utf8");
  hmac.update(bodyBuf);
  return `v1=${hmac.digest("hex")}`;
}

/**
 * Verify a DOS Legal Watch webhook delivery:
 * - Strong secret (>= 16 chars, no placeholders)
 * - Missing or duplicate `X-DOS-Legal-*` headers rejected
 * - UUID format check on `X-DOS-Legal-Delivery-Id`
 * - ±300s replay tolerance on `X-DOS-Legal-Timestamp`
 * - Constant-time HMAC-SHA256 verification over `"<timestamp>.<raw_body>"`
 * - JSON object validation + matching `delivery_id` check
 * - Replay/dedup cache mutated ONLY AFTER crypto & structural checks pass
 */
export function verifyDosLegalWatchWebhook({
  secret,
  rawBody,
  headers,
  replayCache,
  nowMs = Date.now(),
  toleranceSeconds = DEFAULT_REPLAY_TOLERANCE_SECONDS,
  markInFlight = false,
}) {
  let validSecret;
  try {
    validSecret = assertStrongSecret(secret, "DOS Legal Watch secret");
  } catch (err) {
    return {
      ok: false,
      status: 503,
      code: "WEBHOOK_SECRET_INVALID",
      message: redactSecrets(err instanceof Error ? err.message : String(err)),
    };
  }

  const tsHeader = extractSingleHeader(headers, "x-dos-legal-timestamp");
  const deliveryHeader = extractSingleHeader(headers, "x-dos-legal-delivery-id");
  const sigHeader = extractSingleHeader(headers, "x-dos-legal-signature");

  if (tsHeader.duplicate || deliveryHeader.duplicate || sigHeader.duplicate) {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_DUPLICATE_HEADER",
      message: "Duplicate X-DOS-Legal-* headers are rejected.",
    };
  }
  if (!tsHeader.found || !deliveryHeader.found || !sigHeader.found) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_HEADERS_MISSING",
      message:
        "Missing required X-DOS-Legal-Timestamp, X-DOS-Legal-Delivery-Id, or X-DOS-Legal-Signature header.",
    };
  }
  if (!UUID_PATTERN.test(deliveryHeader.value)) {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_DELIVERY_ID_INVALID",
      message: "X-DOS-Legal-Delivery-Id must be a valid UUID.",
    };
  }
  if (!POSITIVE_INT_PATTERN.test(tsHeader.value)) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_TIMESTAMP_INVALID",
      message: "X-DOS-Legal-Timestamp must be a positive integer Unix epoch in seconds.",
    };
  }

  const timestamp = Number(tsHeader.value);
  const nowSec = Math.floor(nowMs / 1000);
  if (Math.abs(nowSec - timestamp) > toleranceSeconds) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_REPLAY_EXPIRED",
      message: `Webhook timestamp is outside the ±${toleranceSeconds}s replay window.`,
    };
  }

  if (!V1_SIG_PATTERN.test(sigHeader.value)) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_SIGNATURE_INVALID",
      message: "Malformed X-DOS-Legal-Signature header.",
    };
  }

  const bodyBuf = toRawBodyBuffer(rawBody);
  const expected = signDosLegalWatchPayload(validSecret, timestamp, bodyBuf);
  if (!constantTimeEqualStrings(sigHeader.value, expected)) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_SIGNATURE_INVALID",
      message: "Webhook HMAC-SHA256 signature verification failed.",
    };
  }

  let parsedBody;
  try {
    parsedBody = JSON.parse(bodyBuf.toString("utf8"));
  } catch {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_BODY_INVALID_JSON",
      message: "Webhook body is not valid JSON.",
    };
  }

  if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_BODY_INVALID_JSON",
      message: "Webhook body must be a JSON object.",
    };
  }

  if (parsedBody.delivery_id !== undefined) {
    if (
      typeof parsedBody.delivery_id !== "string" ||
      parsedBody.delivery_id.toLowerCase() !== deliveryHeader.value.toLowerCase()
    ) {
      return {
        ok: false,
        status: 400,
        code: "WEBHOOK_DELIVERY_ID_MISMATCH",
        message: "Payload delivery_id does not match X-DOS-Legal-Delivery-Id header.",
      };
    }
  }

  const normalizedDeliveryId = deliveryHeader.value.toLowerCase();
  if (replayCache) {
    const existingState =
      typeof replayCache.getState === "function"
        ? replayCache.getState(normalizedDeliveryId, nowMs)
        : replayCache.has(normalizedDeliveryId, nowMs)
          ? "done"
          : null;
    if (existingState === "in_flight") {
      return {
        ok: false,
        status: 503,
        code: "WEBHOOK_DELIVERY_IN_FLIGHT",
        deliveryId: normalizedDeliveryId,
        message: "Webhook delivery is currently in flight; please retry shortly.",
      };
    }
    if (existingState === "done") {
      return {
        ok: false,
        status: 409,
        code: "WEBHOOK_DUPLICATE_DELIVERY",
        deliveryId: normalizedDeliveryId,
        message: "Duplicate X-DOS-Legal-Delivery-Id already processed.",
      };
    }
    const recorded =
      markInFlight && typeof replayCache.markInFlight === "function"
        ? replayCache.markInFlight(normalizedDeliveryId, nowMs)
        : replayCache.record(normalizedDeliveryId, nowMs);
    if (recorded === false) {
      return {
        ok: false,
        status: 503,
        code: "WEBHOOK_CACHE_SATURATED",
        deliveryId: normalizedDeliveryId,
        message:
          "Webhook deduplication cache is saturated with in-flight deliveries; please retry shortly.",
      };
    }
  }

  return {
    ok: true,
    status: 200,
    code: "OK",
    deliveryId: normalizedDeliveryId,
    timestamp,
    event: parsedBody,
  };
}

const PLATFORM_HEADER_CONFIG = Object.freeze({
  misa_amis: {
    label: "MISA AMIS webhook secret",
    sigHeaders: ["x-misa-signature", "x-webhook-signature"],
    tsHeaders: ["x-misa-timestamp", "x-webhook-timestamp"],
    deliveryHeaders: ["x-misa-delivery-id", "x-webhook-delivery-id"],
  },
  fast_accounting: {
    label: "Fast Accounting webhook secret",
    sigHeaders: ["x-fast-signature", "x-webhook-signature"],
    tsHeaders: ["x-fast-timestamp", "x-webhook-timestamp"],
    deliveryHeaders: ["x-fast-delivery-id", "x-webhook-delivery-id"],
  },
  base_vn: {
    label: "Base.vn webhook secret",
    sigHeaders: ["x-base-signature", "x-webhook-signature"],
    tsHeaders: ["x-base-timestamp", "x-webhook-timestamp"],
    deliveryHeaders: ["x-base-delivery-id", "x-webhook-delivery-id"],
  },
});

function extractExclusiveHeader(headers, names) {
  let matched = { found: false, duplicate: false, value: null, name: null };
  for (const name of names) {
    const candidate = extractSingleHeader(headers, name);
    if (candidate.duplicate) {
      return { found: true, duplicate: true, value: null, name };
    }
    if (candidate.found) {
      if (matched.found) {
        return { found: true, duplicate: true, value: null, name };
      }
      matched = { ...candidate, name };
    }
  }
  return matched;
}

/**
 * Sign an inbound MISA AMIS / Fast Accounting / Base.vn webhook payload.
 * When `timestamp` is provided, computes `v1=<hmac(secret, "<timestamp>.<rawBody>")>`;
 * otherwise computes `sha256=<hmac(secret, rawBody)>`.
 */
export function signPlatformWebhookPayload(secret, rawBody, { timestamp = null, prefix } = {}) {
  const validSecret = assertStrongSecret(secret, "Platform webhook secret");
  const bodyBuf = toRawBodyBuffer(rawBody);
  const hmac = crypto.createHmac("sha256", validSecret);
  if (timestamp !== null && timestamp !== undefined) {
    const tsStr = String(timestamp);
    if (!POSITIVE_INT_PATTERN.test(tsStr)) {
      throw new Error("Platform webhook timestamp must be a positive integer Unix epoch in seconds.");
    }
    hmac.update(`${tsStr}.`, "utf8");
    hmac.update(bodyBuf);
    return `${prefix ?? "v1="}${hmac.digest("hex")}`;
  }
  hmac.update(bodyBuf);
  return `${prefix ?? "sha256="}${hmac.digest("hex")}`;
}

/**
 * Verify an inbound MISA AMIS, Fast Accounting, or Base.vn webhook using constant-time
 * HMAC-SHA256, optional ±300s timestamp replay protection, and optional delivery-ID deduplication.
 */
export function verifyPlatformWebhookSignature({
  platform,
  secret,
  rawBody,
  headers,
  replayCache = null,
  nowMs = Date.now(),
  toleranceSeconds = DEFAULT_REPLAY_TOLERANCE_SECONDS,
  requireTimestamp = false,
  markInFlight = false,
}) {
  const cfg = PLATFORM_HEADER_CONFIG[platform];
  if (!cfg) {
    return {
      ok: false,
      status: 400,
      code: "UNSUPPORTED_PLATFORM",
      message: `Unsupported platform "${String(platform)}".`,
    };
  }

  let validSecret;
  try {
    validSecret = assertStrongSecret(secret, cfg.label);
  } catch (err) {
    return {
      ok: false,
      status: 503,
      code: "PLATFORM_SECRET_INVALID",
      message: redactSecrets(err instanceof Error ? err.message : String(err)),
    };
  }

  if (rawBody === undefined || rawBody === null) {
    return {
      ok: false,
      status: 400,
      code: "PLATFORM_BODY_MISSING",
      message: "Raw request body is required.",
    };
  }

  const sigHeader = extractExclusiveHeader(headers, cfg.sigHeaders);
  const tsHeader = extractExclusiveHeader(headers, cfg.tsHeaders);
  const deliveryHeader = extractExclusiveHeader(headers, cfg.deliveryHeaders);

  if (sigHeader.duplicate || tsHeader.duplicate || deliveryHeader.duplicate) {
    return {
      ok: false,
      status: 400,
      code: "PLATFORM_DUPLICATE_HEADER",
      message: "Duplicate webhook authentication headers are rejected.",
    };
  }

  if (!sigHeader.found) {
    return {
      ok: false,
      status: 401,
      code: "PLATFORM_SIGNATURE_MISSING",
      message: `Missing required signature header (${cfg.sigHeaders[0]}).`,
    };
  }

  if (requireTimestamp && !tsHeader.found) {
    return {
      ok: false,
      status: 401,
      code: "PLATFORM_TIMESTAMP_MISSING",
      message: `Missing required timestamp header (${cfg.tsHeaders[0]}).`,
    };
  }

  let timestamp = null;
  if (tsHeader.found) {
    if (!POSITIVE_INT_PATTERN.test(tsHeader.value)) {
      return {
        ok: false,
        status: 401,
        code: "PLATFORM_TIMESTAMP_INVALID",
        message: "Webhook timestamp must be a positive integer Unix epoch in seconds.",
      };
    }
    timestamp = Number(tsHeader.value);
    const nowSec = Math.floor(nowMs / 1000);
    if (Math.abs(nowSec - timestamp) > toleranceSeconds) {
      return {
        ok: false,
        status: 401,
        code: "PLATFORM_REPLAY_EXPIRED",
        message: `Platform webhook timestamp is outside the ±${toleranceSeconds}s replay window.`,
      };
    }
  }

  if (deliveryHeader.found && !SAFE_DELIVERY_ID_PATTERN.test(deliveryHeader.value)) {
    return {
      ok: false,
      status: 400,
      code: "PLATFORM_DELIVERY_ID_INVALID",
      message: "Webhook delivery ID header has invalid format.",
    };
  }

  const bodyBuf = toRawBodyBuffer(rawBody);
  let providedHex = sigHeader.value;
  if (providedHex.startsWith("v1=")) {
    if (timestamp === null) {
      return {
        ok: false,
        status: 401,
        code: "PLATFORM_TIMESTAMP_MISSING",
        message: "v1= platform webhook signatures require a matching timestamp header.",
      };
    }
    providedHex = providedHex.slice(3);
  } else if (providedHex.startsWith("sha256=")) {
    providedHex = providedHex.slice(7);
  }

  if (!HEX_64_PATTERN.test(providedHex)) {
    return {
      ok: false,
      status: 401,
      code: "PLATFORM_SIGNATURE_INVALID",
      message: "Malformed platform webhook HMAC-SHA256 signature.",
    };
  }

  const hmac = crypto.createHmac("sha256", validSecret);
  if (timestamp !== null) {
    hmac.update(`${timestamp}.`, "utf8");
  }
  hmac.update(bodyBuf);
  const expectedHex = hmac.digest("hex");

  if (!constantTimeEqualStrings(providedHex.toLowerCase(), expectedHex)) {
    return {
      ok: false,
      status: 401,
      code: "PLATFORM_SIGNATURE_INVALID",
      message: "Platform webhook HMAC-SHA256 signature mismatch.",
    };
  }

  let parsedBody;
  try {
    parsedBody = JSON.parse(bodyBuf.toString("utf8"));
  } catch {
    return {
      ok: false,
      status: 400,
      code: "PLATFORM_BODY_INVALID_JSON",
      message: "Platform webhook body is not valid JSON.",
    };
  }

  if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
    return {
      ok: false,
      status: 400,
      code: "PLATFORM_BODY_INVALID_JSON",
      message: "Platform webhook body must be a JSON object.",
    };
  }

  const deliveryId = deliveryHeader.found ? `${platform}:${deliveryHeader.value.toLowerCase()}` : null;
  if (replayCache && deliveryId) {
    const existingState = replayCache.getState(deliveryId, nowMs);
    if (existingState === "in_flight") {
      return {
        ok: false,
        status: 503,
        code: "WEBHOOK_DELIVERY_IN_FLIGHT",
        deliveryId,
        message: "Webhook delivery is currently in flight; please retry shortly.",
      };
    }
    if (existingState === "done") {
      return {
        ok: false,
        status: 409,
        code: "WEBHOOK_DUPLICATE_DELIVERY",
        deliveryId,
        message: "Duplicate platform webhook delivery ID already processed.",
      };
    }
    const recorded = markInFlight
      ? replayCache.markInFlight(deliveryId, nowMs)
      : replayCache.record(deliveryId, nowMs);
    if (recorded === false) {
      return {
        ok: false,
        status: 503,
        code: "WEBHOOK_CACHE_SATURATED",
        deliveryId,
        message: "Webhook deduplication cache is saturated; please retry shortly.",
      };
    }
  }

  return {
    ok: true,
    status: 200,
    code: "OK",
    deliveryId,
    timestamp,
    payload: parsedBody,
  };
}

// ---------------------------------------------------------------------------
// Pre-HTTP input validators
// ---------------------------------------------------------------------------

/**
 * Normalize and validate Vietnamese MST (10-digit), branch MST (10-3), or 12-digit CCCD HKD tax code.
 */
export function normalizeTaxCode(raw) {
  if (typeof raw !== "string" && typeof raw !== "number") {
    return { valid: false, reason: "MISSING_TAX_CODE", tax_code: null };
  }
  const cleaned = String(raw).trim().replace(/\s+/g, "");
  if (!cleaned) {
    return { valid: false, reason: "MISSING_TAX_CODE", tax_code: null };
  }
  if (!TAX_CODE_PATTERN.test(cleaned)) {
    return { valid: false, reason: "INVALID_TAX_CODE_FORMAT", tax_code: null };
  }
  return { valid: true, reason: null, tax_code: cleaned };
}

function isValidCalendarDate(year, month, day) {
  if (year < 1945 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * Format a Date as canonical ISO `YYYY-MM-DD` in Vietnam time (`Asia/Ho_Chi_Minh`, UTC+7).
 */
export function formatVietnamIsoDate(date = new Date()) {
  const target = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(target.getTime())) {
    throw new Error("Invalid Date passed to formatVietnamIsoDate.");
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: VIETNAM_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(target);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

/**
 * Normalize ISO `YYYY-MM-DD`, ISO-8601 timestamp (converted to `Asia/Ho_Chi_Minh` when tz present),
 * or Vietnamese slash dates (`DD/MM/YYYY`) into canonical `YYYY-MM-DD`.
 */
export function normalizeIsoDate(raw, { allowSlashDates = true } = {}) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const isoMatch = ISO_DATE_PATTERN.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    return isValidCalendarDate(year, month, day) ? trimmed : null;
  }

  const tsMatch = ISO_TIMESTAMP_PATTERN.exec(trimmed);
  if (tsMatch) {
    const year = Number(tsMatch[1]);
    const month = Number(tsMatch[2]);
    const day = Number(tsMatch[3]);
    if (!isValidCalendarDate(year, month, day)) return null;
    if (tsMatch[7]) {
      const parsed = new Date(trimmed);
      if (Number.isNaN(parsed.getTime())) return null;
      return formatVietnamIsoDate(parsed);
    }
    return `${tsMatch[1]}-${tsMatch[2]}-${tsMatch[3]}`;
  }

  if (allowSlashDates) {
    const vnMatch = VN_DATE_PATTERN.exec(trimmed);
    if (vnMatch) {
      const day = Number(vnMatch[1]);
      const month = Number(vnMatch[2]);
      const year = Number(vnMatch[3]);
      if (!isValidCalendarDate(year, month, day)) return null;
      return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }

  return null;
}

/**
 * Strictly parse an unambiguous non-negative VND amount (rejects locale-ambiguous strings like
 * `"6.500.000"` or `"6,500,000"`, NaN, Infinity, booleans, or negative values).
 */
export function parseStrictNonNegativeAmount(raw, fieldName = "total_amount_vnd") {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
    return { valid: true, value: undefined, error: null };
  }
  if (typeof raw === "boolean") {
    return { valid: false, value: null, error: `${fieldName} must be a finite number.` };
  }
  let num;
  if (typeof raw === "number") {
    num = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!STRICT_DECIMAL_RE.test(trimmed) || VN_DOT_THOUSANDS_RE.test(trimmed)) {
      return {
        valid: false,
        value: null,
        error: `${fieldName} must be an unambiguous non-negative number without thousands separators.`,
      };
    }
    num = Number(trimmed);
  } else {
    return { valid: false, value: null, error: `${fieldName} must be a finite number.` };
  }
  if (!Number.isFinite(num) || num < 0 || num > MAX_AMOUNT_VND) {
    return {
      valid: false,
      value: null,
      error: `${fieldName} must be between 0 and ${MAX_AMOUNT_VND}.`,
    };
  }
  return { valid: true, value: num, error: null };
}

/**
 * Map Vietnamese e-invoice type strings/codes to canonical OpenAPI `InvoiceType` enum.
 */
export function normalizeInvoiceType(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return undefined;
  }
  const key = String(raw).trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (
    key === "vat_einvoice" ||
    key === "1" ||
    key === "01gtkt" ||
    key === "gtgt" ||
    key === "vat" ||
    key === "hoa_don_gtgt"
  ) {
    return "vat_einvoice";
  }
  if (
    key === "sales_einvoice" ||
    key === "2" ||
    key === "02gttt" ||
    key === "sales" ||
    key === "ban_hang" ||
    key === "hoa_don_ban_hang"
  ) {
    return "sales_einvoice";
  }
  if (
    key === "pos_cash_register" ||
    key === "m" ||
    key === "pos" ||
    key === "may_tinh_tien" ||
    key === "cash_register"
  ) {
    return "pos_cash_register";
  }
  return null;
}

/**
 * Validate a canonical DVCQG Administrative Procedure (TTHC) code or slug pre-HTTP.
 */
export function validateProcedureCodeOrSlug(raw) {
  if (typeof raw !== "string") {
    return { valid: false, codeOrSlug: null, error: "Procedure code or slug must be a string." };
  }
  const trimmed = raw.trim();
  if (!PROCEDURE_CODE_OR_SLUG_RE.test(trimmed)) {
    return {
      valid: false,
      codeOrSlug: null,
      error: "Procedure code or slug must match ^[A-Za-z0-9._-]{1,200}$ without '..'.",
    };
  }
  return { valid: true, codeOrSlug: trimmed, error: null };
}
