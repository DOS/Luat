/**
 * Security controls, strict HTTPS/loopback URL allowlists, fail-closed SSRF &
 * redirect guards, bounded response reading, deep secret redaction, and
 * canonical EN/VI non-professional-advice disclaimers for
 * `examples/eval-langfuse-phoenix/`.
 *
 * Zero external runtime dependencies — Node.js 20+ built-ins only.
 *
 * @license Apache-2.0
 */

export const PACKAGE_VERSION = "0.46.0";
export const USER_AGENT = `dos-law-eval-langfuse-phoenix/${PACKAGE_VERSION}`;
export const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";

export const DEFAULT_DOS_API_BASE_URL = "https://api.dos.ai/v1/law";
export const DEFAULT_LANGFUSE_BASE_URL = "https://cloud.langfuse.com";
export const DEFAULT_PHOENIX_ENDPOINT = "https://app.phoenix.arize.com";

export const ALLOWED_DOS_API_HOST = "api.dos.ai";
export const ALLOWED_DOS_API_PATH_PREFIX = "/v1/law";

export const ALLOWED_LANGFUSE_HOSTS = Object.freeze(
  new Set(["cloud.langfuse.com", "us.cloud.langfuse.com"])
);

export const ALLOWED_PHOENIX_HOSTS = Object.freeze(
  new Set(["app.phoenix.arize.com"])
);

export const ALLOWED_PORTAL_HOSTS = Object.freeze(
  new Set(["luat.app", "dichvucong.gov.vn", "anle.toaan.gov.vn"])
);

export const MAX_URL_LENGTH = 2048;
export const MAX_RESPONSE_BYTES = 1024 * 1024; // 1 MiB
export const MAX_ANSWER_CHARS = 30000;
export const MAX_QUESTION_CHARS = 4000;
export const MAX_EXTRACTED_ITEMS = 25;
export const DEFAULT_TIMEOUT_MS = 10000;

export const BILINGUAL_DISCLAIMER_EN =
  "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.";

export const BILINGUAL_DISCLAIMER_VI =
  "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.";

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en: BILINGUAL_DISCLAIMER_EN,
  vi: BILINGUAL_DISCLAIMER_VI,
});

export const VBHN_WARNING_TEXT = Object.freeze({
  en: "VBHN (Consolidated Text) Warning: A consolidated document (Văn bản hợp nhất) is an editorial reference only and does NOT replace operative primary statutes. Cite the underlying operative Law/Decree/Circular directly.",
  vi: "Cảnh báo VBHN (Văn bản hợp nhất): Văn bản hợp nhất chỉ là tài liệu biên tập tham khảo, KHÔNG thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Hãy trích dẫn trực tiếp Luật/Nghị định/Thông tư gốc.",
});

const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const CRLF_RE = /[\r\n\u0000]/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const CANONICAL_URI_RE =
  /^vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*$/;
const PROCEDURE_CODE_RE =
  /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const RFC1123_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

const SENSITIVE_KEY_RE =
  /^(?:dos_api_key|langfuse_secret_key|phoenix_api_key|api[-_]?key|apikey|authorization|proxy-authorization|x-api-key|secret|secret[-_]?key|client_secret|webhook_secret|access_token|refresh_token|id_token|token|password|passwd|cookie|set-cookie|private_key)$/i;

/**
 * Formats today's (or a given Date's) ISO calendar date (`YYYY-MM-DD`) in `Asia/Ho_Chi_Minh`.
 *
 * @param {Date|string|number=} now
 * @return {string}
 */
export function formatVietnamTodayIsoDate(now = new Date()) {
  const dt = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(dt.getTime())) {
    throw new Error("Invalid Date supplied to formatVietnamTodayIsoDate.");
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: VIETNAM_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(dt);
}

/**
 * Validates strict calendar ISO date `YYYY-MM-DD` (rejects impossible dates such as `2025-02-30`).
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

/**
 * Resolves an optional `asOfDate`, validating strict `YYYY-MM-DD` or defaulting to
 * today's calendar date in `Asia/Ho_Chi_Minh`.
 *
 * @param {string|null|undefined} asOfDate
 * @param {Date=} now
 * @return {string}
 */
export function resolveAsOfDate(asOfDate, now = new Date()) {
  if (asOfDate === undefined || asOfDate === null || String(asOfDate).trim() === "") {
    return formatVietnamTodayIsoDate(now);
  }
  const trimmed = String(asOfDate).trim();
  if (!isValidIsoDate(trimmed)) {
    throw new Error(`Invalid as_of_date "${trimmed}": expected calendar YYYY-MM-DD.`);
  }
  return trimmed;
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
  if (
    !trimmed ||
    trimmed.length > 240 ||
    trimmed.includes("..") ||
    CONTROL_OR_SPACE_RE.test(trimmed)
  ) {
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
 * Validates a DVCQG TTHC procedure code or slug.
 *
 * @param {unknown} value
 * @return {boolean}
 */
export function isValidProcedureCode(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || CONTROL_OR_SPACE_RE.test(trimmed)) return false;
  return PROCEDURE_CODE_RE.test(trimmed);
}

function hasPathTraversal(pathname) {
  if (!pathname) return false;
  if (pathname.includes("..") || pathname.includes("\\")) return true;
  if (/%2e/i.test(pathname) || /%5c/i.test(pathname) || /%2f/i.test(pathname)) {
    return true;
  }
  return false;
}

function isPrivateOrBlockedIpv4(host) {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isBlockedIpv6(hostname) {
  const raw = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!raw.includes(":")) return false;
  if (raw === "::1") return false;
  const firstSegment = raw.split(":")[0];
  if (!firstSegment) return true;
  const firstHextet = Number.parseInt(firstSegment, 16);
  if (!Number.isFinite(firstHextet) || firstHextet < 0x2000 || firstHextet > 0x3fff) {
    return true;
  }
  if (raw.startsWith("2002:") || raw.startsWith("2001:db8:") || raw === "2001:db8") {
    return true;
  }
  if (raw.startsWith("2001:0:") || raw.startsWith("2001::")) {
    return true;
  }
  return false;
}

function isBlockedInternalHostname(hostname) {
  const lower = hostname.toLowerCase();
  return (
    lower === "metadata.google.internal" ||
    lower === "metadata" ||
    lower.endsWith(".internal") ||
    lower.endsWith(".local") ||
    lower.endsWith(".localhost")
  );
}

function parseStrictBaseUrl(rawUrl, label) {
  if (
    typeof rawUrl !== "string" ||
    rawUrl.length === 0 ||
    rawUrl.length > MAX_URL_LENGTH ||
    CONTROL_OR_SPACE_RE.test(rawUrl) ||
    rawUrl.includes("\\")
  ) {
    throw new Error(`Blocked disallowed ${label} URL.`);
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid ${label} URL syntax.`);
  }

  if (parsed.username || parsed.password) {
    throw new Error(`${label} URL must not contain embedded userinfo credentials.`);
  }
  if (parsed.search || parsed.hash) {
    throw new Error(`${label} base URL must not include query string or fragment.`);
  }

  const rawAfterOrigin = rawUrl.slice(parsed.origin.length);
  if (hasPathTraversal(parsed.pathname) || hasPathTraversal(rawAfterOrigin)) {
    throw new Error(`${label} URL must not contain path traversal segments.`);
  }

  return parsed;
}

function assertAllowedHostOrLoopback(parsed, allowedHttpsHosts, label, options = {}) {
  const allowLoopbackHttp = options?.allowLoopbackHttp === true;
  const host = parsed.hostname.toLowerCase();
  if (!host || host.endsWith(".") || host.includes("..")) {
    throw new Error(`Blocked malformed ${label} hostname "${host}".`);
  }

  const isLoopback = LOOPBACK_HOSTS.has(host);

  if (isLoopback) {
    if (!allowLoopbackHttp) {
      throw new Error(
        `Loopback ${label} URL requires explicit allowLoopbackHttp opt-in.`
      );
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Unsupported protocol "${parsed.protocol}" for ${label} URL.`);
    }
    return host;
  }

  if (parsed.protocol !== "https:") {
    throw new Error(`${label} URL must use strict HTTPS.`);
  }
  if (parsed.port && parsed.port !== "443") {
    throw new Error(`${label} HTTPS URL must use default port 443.`);
  }
  if (
    isPrivateOrBlockedIpv4(host) ||
    isBlockedIpv6(host) ||
    isBlockedInternalHostname(host)
  ) {
    throw new Error(`SSRF guard blocked private or internal host "${host}" for ${label}.`);
  }
  if (!allowedHttpsHosts.has(host)) {
    const allowedList = Array.from(allowedHttpsHosts).sort().join(", ");
    throw new Error(
      `Blocked ${label} host "${host}" outside strict HTTPS allowlist (${allowedList}).`
    );
  }
  return host;
}

/**
 * Validates the DOS Legal Public API base URL.
 * Strictly permits `https://api.dos.ai/v1/law`, or explicit loopback HTTP/HTTPS
 * when `allowLoopbackHttp: true` (reserved for local tests).
 *
 * @param {string} rawUrl
 * @param {{ allowLoopbackHttp?: boolean }=} options
 * @return {string}
 */
export function validateDosApiBaseUrl(rawUrl, options = {}) {
  const parsed = parseStrictBaseUrl(rawUrl, "DOS Legal API");
  assertAllowedHostOrLoopback(
    parsed,
    new Set([ALLOWED_DOS_API_HOST]),
    "DOS Legal API",
    options
  );
  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  if (normalizedPath !== ALLOWED_DOS_API_PATH_PREFIX) {
    throw new Error(
      `DOS Legal API base URL path must be strictly ${ALLOWED_DOS_API_PATH_PREFIX}.`
    );
  }
  return `${parsed.origin}${ALLOWED_DOS_API_PATH_PREFIX}`;
}

/**
 * Validates a complete outbound DOS Legal API request URL stays pinned to
 * `https://api.dos.ai/v1/law/...` (or loopback `/v1/law/...` when explicitly opted in).
 *
 * @param {string} rawUrl
 * @param {{ allowLoopbackHttp?: boolean }=} options
 * @return {string}
 */
export function assertAllowedDosRequestUrl(rawUrl, options = {}) {
  if (
    typeof rawUrl !== "string" ||
    rawUrl.length === 0 ||
    rawUrl.length > MAX_URL_LENGTH ||
    CONTROL_OR_SPACE_RE.test(rawUrl) ||
    rawUrl.includes("\\")
  ) {
    throw new Error("Blocked disallowed DOS Legal API request URL.");
  }

  const rawPathPart = rawUrl.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]*/, "");
  const rawPathOnly = rawPathPart.split(/[?#]/)[0] || "";
  if (hasPathTraversal(rawPathOnly)) {
    throw new Error("DOS Legal API request URL must not contain path traversal.");
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid DOS Legal API request URL syntax.");
  }

  if (parsed.username || parsed.password) {
    throw new Error("DOS Legal API request URL must not contain userinfo.");
  }
  if (parsed.hash) {
    throw new Error("DOS Legal API request URL must not contain fragment.");
  }

  assertAllowedHostOrLoopback(
    parsed,
    new Set([ALLOWED_DOS_API_HOST]),
    "DOS Legal API",
    options
  );

  if (
    !parsed.pathname.startsWith(`${ALLOWED_DOS_API_PATH_PREFIX}/`) ||
    hasPathTraversal(parsed.pathname)
  ) {
    throw new Error("DOS Legal API request path must stay strictly under /v1/law/.");
  }

  return parsed.toString();
}

/**
 * Validates the Langfuse base URL against strict HTTPS allowlist
 * (`https://cloud.langfuse.com`, `https://us.cloud.langfuse.com`) or explicit loopback.
 *
 * @param {string} rawUrl
 * @param {{ allowLoopbackHttp?: boolean }=} options
 * @return {string}
 */
export function validateLangfuseBaseUrl(rawUrl, options = {}) {
  const parsed = parseStrictBaseUrl(rawUrl, "Langfuse");
  assertAllowedHostOrLoopback(parsed, ALLOWED_LANGFUSE_HOSTS, "Langfuse", options);
  const cleanedPath = parsed.pathname
    .replace(/\/+$/, "")
    .replace(/\/api\/public\/ingestion$/i, "");
  return `${parsed.origin}${cleanedPath}`;
}

/**
 * Validates the Arize Phoenix OTLP endpoint against strict HTTPS allowlist
 * (`https://app.phoenix.arize.com`) or explicit loopback.
 *
 * @param {string} rawUrl
 * @param {{ allowLoopbackHttp?: boolean }=} options
 * @return {string}
 */
export function validatePhoenixEndpoint(rawUrl, options = {}) {
  const parsed = parseStrictBaseUrl(rawUrl, "Arize Phoenix");
  assertAllowedHostOrLoopback(parsed, ALLOWED_PHOENIX_HOSTS, "Arize Phoenix", options);
  const cleanedPath = parsed.pathname
    .replace(/\/+$/, "")
    .replace(/\/v1\/traces$/i, "");
  return `${parsed.origin}${cleanedPath}`;
}

/**
 * Strictly validates an official Vietnamese legal/DVCQG portal HTTPS link.
 * Returns normalized URL string or `null` when disallowed.
 *
 * @param {unknown} rawUrl
 * @return {string | null}
 */
export function sanitizeAllowedPortalUrl(rawUrl) {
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
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return null;
  }
  if (parsed.port && parsed.port !== "443") {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host.endsWith(".") || host.length > 253 || !RFC1123_HOST_RE.test(host)) {
    return null;
  }
  if (!ALLOWED_PORTAL_HOSTS.has(host)) {
    return null;
  }
  return parsed.toString();
}

/**
 * Validates an outbound HTTP header value contains no CRLF/NUL injection characters.
 *
 * @param {string} value
 * @param {string} name
 * @return {string}
 */
export function assertSafeHeaderValue(value, name) {
  if (typeof value !== "string" || CRLF_RE.test(value)) {
    throw new Error(`Invalid HTTP header value for "${name}".`);
  }
  return value;
}

function redactStringSecrets(text, literals) {
  let out = text
    // Serialized JSON secret fields (including escaped quotes inside string values)
    .replace(
      /"(DOS_API_KEY|dos_api_key|LANGFUSE_SECRET_KEY|langfuse_secret_key|PHOENIX_API_KEY|phoenix_api_key|api[-_]?key|apikey|authorization|proxy-authorization|x-api-key|secret|secret[-_]?key|secretKey|client_secret|webhook_secret|access_token|refresh_token|id_token|token|password|passwd|cookie|set-cookie|private_key)"\s*:\s*"(?:\\.|[^"\\])*"/gi,
      (_m, key) => `"${key}":"[REDACTED]"`
    )
    // Authorization Bearer / Basic schemes
    .replace(/\bBearer\s+[^\s"',;}\]]+/gi, "Bearer [REDACTED]")
    .replace(/\bBasic\s+[A-Za-z0-9+/=_-]{4,}/gi, "Basic [REDACTED]")
    // Well-known secret token prefixes
    .replace(/\bdos_(?:sk|pk|whsec)_[A-Za-z0-9_.-]{4,}/g, "dos_sk_[REDACTED]")
    .replace(/\bwhsec_[A-Za-z0-9_.-]{4,}/g, "whsec_[REDACTED]")
    .replace(/\bsk-lf-[A-Za-z0-9_.-]{4,}/g, "sk-lf-[REDACTED]")
    .replace(/\bphx_[A-Za-z0-9_.-]{4,}/g, "phx_[REDACTED]")
    // Key=value / Key: value secret pairs (quoted or unquoted, supporting escaped quotes)
    .replace(
      /\b(DOS_API_KEY|LANGFUSE_SECRET_KEY|PHOENIX_API_KEY|x-api-key|api[-_]?key|apikey|authorization|proxy-authorization|access_token|refresh_token|id_token|client_secret|webhook_secret|secret[-_]?key|secretKey|secret|token|password|passwd|cookie|set-cookie|private_key)\s*([:=])\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s"',;}\]]+)/gi,
      (_m, key, sep) => `${key}${sep}[REDACTED]`
    );

  for (const secret of literals) {
    out = out.split(secret).join("[REDACTED]");
  }
  return out;
}

/**
 * Deeply redacts `DOS_API_KEY`, `LANGFUSE_SECRET_KEY`, `PHOENIX_API_KEY`,
 * `Basic ...`, `Bearer ...`, serialized JSON secret fields, and caller-supplied
 * literals from strings, Errors, arrays, and nested objects.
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

  try {
    if (Array.isArray(input)) {
      return input.map((item) => redactSecrets(item, literals, seen));
    }

    const out = {};
    for (const [key, value] of Object.entries(input)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactSecrets(value, literals, seen);
      }
    }
    return out;
  } finally {
    seen.delete(input);
  }
}

/**
 * Reads an HTTP `Response` body as UTF-8 text with a strict byte cap.
 * Aborts and cancels the underlying stream immediately if the cap is exceeded.
 *
 * @param {Response} response
 * @param {number=} maxBytes
 * @return {Promise<string>}
 */
export async function readBoundedResponseText(response, maxBytes = MAX_RESPONSE_BYTES) {
  const limit = Number.isInteger(maxBytes) && maxBytes > 0 ? maxBytes : MAX_RESPONSE_BYTES;
  const contentLengthHeader = response.headers?.get?.("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > limit) {
      await response.body?.cancel?.().catch(() => {});
      throw new Error(`HTTP response exceeded maximum size cap (${limit} bytes).`);
    }
  }

  if (!response.body || typeof response.body.getReader !== "function") {
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength > limit) {
      throw new Error(`HTTP response exceeded maximum size cap (${limit} bytes).`);
    }
    return new TextDecoder("utf-8").decode(buf);
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > limit) {
        await reader.cancel().catch(() => {});
        throw new Error(`HTTP response exceeded maximum size cap (${limit} bytes).`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(merged);
}

/**
 * Hardened `fetch` helper enforcing `redirect: "manual"` fail-closed SSRF guard,
 * timeout via `AbortSignal.timeout`, bounded response size, and secret-redacted
 * errors & response JSON.
 *
 * @param {string} url
 * @param {{
 *   method?: string,
 *   headers?: Record<string, string>,
 *   body?: string,
 *   timeoutMs?: number,
 *   maxResponseBytes?: number,
 *   extraSecrets?: string[],
 *   fetchImpl?: typeof fetch,
 * }=} options
 * @return {Promise<{ status: number, ok: boolean, text: string, json: unknown }>}
 */
export async function safeFetchJson(url, options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs =
    Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_TIMEOUT_MS;
  const maxResponseBytes =
    Number.isInteger(options.maxResponseBytes) && options.maxResponseBytes > 0
      ? options.maxResponseBytes
      : MAX_RESPONSE_BYTES;
  const extraSecrets = Array.isArray(options.extraSecrets) ? options.extraSecrets : [];

  const sanitizedHeaders = { "user-agent": USER_AGENT };
  for (const [key, val] of Object.entries(options.headers ?? {})) {
    if (val === undefined || val === null) continue;
    sanitizedHeaders[key] = assertSafeHeaderValue(String(val), key);
  }

  let res;
  try {
    res = await fetchImpl(url, {
      method: options.method ?? "GET",
      headers: sanitizedHeaders,
      ...(options.body !== undefined ? { body: options.body } : {}),
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new Error(`Outbound request failed: ${redactSecrets(err, extraSecrets)}`);
  }

  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
    await res.body?.cancel?.().catch(() => {});
    throw new Error(
      `SSRF guard blocked HTTP redirect (status ${res.status}); redirects are forbidden.`
    );
  }

  let rawText;
  try {
    rawText = await readBoundedResponseText(res, maxResponseBytes);
  } catch (err) {
    throw new Error(`Outbound response read failed: ${redactSecrets(err, extraSecrets)}`);
  }

  let parsed = null;
  if (rawText.trim().length > 0) {
    try {
      parsed = redactSecrets(JSON.parse(rawText), extraSecrets);
    } catch {
      parsed = null;
    }
  }

  return {
    status: res.status,
    ok: res.ok,
    text: String(redactSecrets(rawText, extraSecrets)),
    json: parsed,
  };
}
