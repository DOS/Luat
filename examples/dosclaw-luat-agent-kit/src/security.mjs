/**
 * Security controls, strict URL allowlists, Direct Agent Chat API validators,
 * SSRF guards, secret redaction, bounded HTTP reading, and mandatory EN/VI disclaimers
 * for `examples/dosclaw-luat-agent-kit`.
 *
 * Zero third-party dependencies — Node.js 20+ built-ins only.
 *
 * @license Apache-2.0
 */

export const KIT_VERSION = "0.49.0";
export const DEFAULT_AGENT_API_ORIGIN = "https://api.dos.ai";
export const CANONICAL_MCP_ENDPOINT = "https://api.dos.ai/mcp/law";
export const CANONICAL_MCP_PROTOCOL_VERSION = "2025-03-26";
export const DVCQG_ORIGIN_PREFIX = "https://dichvucong.gov.vn/";
export const PRECEDENTS_ORIGIN_PREFIX = "https://anle.toaan.gov.vn/";

export const DEFAULT_MODE = "draft";
export const ALLOWED_MODES = Object.freeze(["auto", "draft"]);
export const DEFAULT_SESSION_USER = "github-release-bot";
export const DRY_RUN_PLACEHOLDER_AGENT_ID = "00000000-0000-0000-0000-000000000000";

export const DEFAULT_TIMEOUT_MS = 120_000;
export const MIN_TIMEOUT_MS = 100;
export const MAX_TIMEOUT_MS = 300_000;
export const MAX_RESPONSE_BYTES = 512 * 1024;
export const MAX_ERROR_READ_BYTES = 8 * 1024;
export const MAX_ERROR_SNIPPET_CHARS = 240;
export const MAX_URL_LENGTH = 2048;

export const OFFICIAL_RELEASE_LINKS = Object.freeze({
  githubReleaseBase: "https://github.com/DOS/Luat/releases/tag",
  npm: "https://www.npmjs.com/package/@dos.ai/law",
  pypi: "https://pypi.org/project/dos-law/",
  docsPortal: "https://dos.github.io/Luat/",
  gitBook: "https://docs.luat.app",
});

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en:
    "Not legal advice, not tax advice, and not professional advice. " +
    "Verify statutory effectiveness, Administrative Procedures (TTHC) on https://dichvucong.gov.vn/, " +
    "and customs/tax obligations with competent authorities or a licensed professional before acting.",
  vi:
    "Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. " +
    "Vui lòng đối chiếu hiệu lực văn bản quy phạm pháp luật, Thủ tục hành chính (TTHC) tại https://dichvucong.gov.vn/ " +
    "và nghĩa vụ thuế/hải quan với cơ quan có thẩm quyền hoặc chuyên gia có giấy phép trước khi áp dụng.",
});

const STRICT_LOWERCASE_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STRICT_AGENT_API_KEY_RE = /^dos_ag_[A-Za-z0-9._~+/=-]{4,}$/;
const STRICT_SESSION_ID_RE = /^ses_[A-Za-z0-9._-]+$/;
const STRICT_TAG_RE = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const STRICT_IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._-]{1,128}$/;
const STRICT_SESSION_USER_RE = /^[A-Za-z0-9._@:-]{1,128}$/;
const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LOOPBACK_HOSTNAMES = Object.freeze(new Set(["localhost", "127.0.0.1", "::1", "[::1]"]));

export class KitValidationError extends Error {
  constructor(message, exitCode = 2) {
    super(message);
    this.name = "KitValidationError";
    this.exitCode = exitCode;
  }
}

function collectRedactionSecrets(extraSecrets = []) {
  const candidates = Array.isArray(extraSecrets)
    ? extraSecrets
    : extraSecrets
      ? [extraSecrets]
      : [];

  const envSecrets = [
    typeof process.env.DOSCLAW_LUAT_API_KEY === "string" ? process.env.DOSCLAW_LUAT_API_KEY : "",
    typeof process.env.DOS_API_KEY === "string" ? process.env.DOS_API_KEY : "",
  ];

  const variants = new Set();
  for (const raw of [...candidates, ...envSecrets]) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (trimmed.length < 4) continue;
    variants.add(trimmed);
    try {
      const encoded = encodeURIComponent(trimmed);
      if (encoded && encoded !== trimmed) {
        variants.add(encoded);
      }
    } catch {
      // Ignore malformed URI encoding edge cases.
    }
  }
  return Array.from(variants).sort((a, b) => b.length - a.length);
}

function redactPreservingTrailingPunct(prefix, token) {
  const match = token.match(/^([\s\S]*?)([",;}\])]+)$/);
  if (match && match[1].length > 0) {
    return `${prefix}[REDACTED]${match[2]}`;
  }
  return `${prefix}[REDACTED]`;
}

/**
 * Redacts `dos_ag_*`, `dos_sk_*`, `ses_*`, Bearer/Authorization headers,
 * sensitive query string tokens, and arbitrary caller-supplied secrets.
 */
export function redactSecrets(text, extraSecrets = []) {
  if (typeof text !== "string") return "";
  let out = text;
  for (const secret of collectRedactionSecrets(extraSecrets)) {
    out = out.replaceAll(secret, "[REDACTED]");
  }
  return out
    .replace(/dos_ag_(?!\[REDACTED\])[^\s"'`\\,;&)}\]]+/g, "dos_ag_[REDACTED]")
    .replace(/dos_sk_(?!\[REDACTED\])[^\s"'`\\,;&)}\]]+/g, "dos_sk_[REDACTED]")
    .replace(/(?<![A-Za-z0-9])ses_(?!\[REDACTED\])[A-Za-z0-9._-]+/g, "ses_[REDACTED]")
    .replace(
      /Bearer\s+(?!\[REDACTED\])(?!dos_ag_\[REDACTED\])(?!dos_sk_\[REDACTED\])([^\s"']+)/gi,
      (_full, token) => redactPreservingTrailingPunct("Bearer ", token)
    )
    .replace(
      /(["']?authorization["']?\s*[:=]\s*["']?)(?!Bearer\s+\[REDACTED\])(?!Bearer\s+dos_ag_\[REDACTED\])(?!Bearer\s+dos_sk_\[REDACTED\])(?!\[REDACTED\])((?:(?:Basic|Digest|Token|ApiKey)\s+)?[^\s"']+)/gi,
      (_full, prefix, token) => redactPreservingTrailingPunct(prefix, token)
    )
    .replace(
      /((?:\\?"|')?(?:signing_secret_once|signing_secret|webhook_secret|client_secret|api_?key|access_?token|session_?id|secret|token)(?:\\?"|')?\s*[:=]\s*)(?:(\\")([^"\\]*(?:\\.[^"\\]*)*)(\\")|(")([^"]*)(")|(')([^']*)('))/gi,
      (full, prefix, escOpen, escVal, escClose, dOpen, dVal, dClose, sOpen, sVal, sClose) => {
        const open = escOpen ?? dOpen ?? sOpen ?? "";
        const val = escVal ?? dVal ?? sVal ?? "";
        const close = escClose ?? dClose ?? sClose ?? "";
        if (!val || val.includes("[REDACTED]")) return full;
        return `${prefix}${open}[REDACTED]${close}`;
      }
    )
    .replace(
      /(?<![A-Za-z0-9_-])((?:signing_secret_once|signing_secret|webhook_secret|client_secret|api_?key|access_?token|session_?id|secret|token)\s*[:=]\s*)(?!null\b|true\b|false\b|undefined\b|\[REDACTED\])([^\s"'`\\,;&)}\]]+)/gi,
      (_full, prefix, token) => redactPreservingTrailingPunct(prefix, token)
    )
    .replace(
      /([?&](?:api_?key|token|access_token|secret|session_?id)=)[^&#\s"']+/gi,
      "$1[REDACTED]"
    );
}

const SENSITIVE_OBJECT_KEY_RE =
  /^(?:authorization|api_?key|access_?token|token|secret|client_secret|signing_secret|signing_secret_once|webhook_secret|session_?id)$/i;

export function redactValueDeep(value, extraSecrets = []) {
  if (typeof value === "string") {
    return redactSecrets(value, extraSecrets);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValueDeep(item, extraSecrets));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const safeKey = redactSecrets(k, extraSecrets);
      if (SENSITIVE_OBJECT_KEY_RE.test(k) && v !== null && v !== undefined) {
        if (typeof v === "string" && v.includes("[REDACTED]")) {
          out[safeKey] = redactSecrets(v, extraSecrets);
        } else {
          out[safeKey] = "[REDACTED]";
        }
      } else {
        out[safeKey] = redactValueDeep(v, extraSecrets);
      }
    }
    return out;
  }
  return value;
}

export function summarizeErrorSnippet(rawText, extraSecrets = []) {
  const cleaned = redactSecrets(String(rawText ?? ""), extraSecrets)
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= MAX_ERROR_SNIPPET_CHARS) {
    return cleaned;
  }
  return `${cleaned.slice(0, MAX_ERROR_SNIPPET_CHARS)}...`;
}

export function isLoopbackHostname(hostname) {
  return LOOPBACK_HOSTNAMES.has(String(hostname ?? "").toLowerCase());
}

export function validateAgentId(rawAgentId) {
  if (typeof rawAgentId !== "string") {
    throw new KitValidationError(
      "DOSCLAW_LUAT_AGENT_ID must be a strict 36-char lowercase UUID"
    );
  }
  const trimmed = rawAgentId.trim();
  if (!STRICT_LOWERCASE_UUID_RE.test(trimmed)) {
    throw new KitValidationError(
      "DOSCLAW_LUAT_AGENT_ID must be a strict 36-char lowercase UUID (^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$)"
    );
  }
  return trimmed;
}

export function validateAgentApiKey(rawKey) {
  if (typeof rawKey !== "string") {
    throw new KitValidationError(
      "DOSCLAW_LUAT_API_KEY must be a non-empty per-agent API key starting with dos_ag_"
    );
  }
  const trimmed = rawKey.trim();
  if (!STRICT_AGENT_API_KEY_RE.test(trimmed)) {
    throw new KitValidationError(
      "DOSCLAW_LUAT_API_KEY must start with 'dos_ag_' and contain only valid token characters (no whitespace or control characters)"
    );
  }
  return trimmed;
}

export function validateSessionId(rawSessionId) {
  if (typeof rawSessionId !== "string" || !STRICT_SESSION_ID_RE.test(rawSessionId.trim())) {
    throw new KitValidationError(
      "Invalid DOS Claw session id (expected ses_*)"
    );
  }
  return rawSessionId.trim();
}

export function validateIdempotencyKey(rawKey) {
  if (typeof rawKey !== "string" || !STRICT_IDEMPOTENCY_KEY_RE.test(rawKey.trim())) {
    throw new KitValidationError(
      `Invalid Idempotency-Key "${redactSecrets(String(rawKey ?? ""))}": expected 1..128 chars of [A-Za-z0-9._-]`
    );
  }
  return rawKey.trim();
}

export function validateSessionUser(rawUser = DEFAULT_SESSION_USER) {
  const candidate =
    typeof rawUser === "string" && rawUser.trim().length > 0
      ? rawUser.trim()
      : DEFAULT_SESSION_USER;
  if (!STRICT_SESSION_USER_RE.test(candidate)) {
    throw new KitValidationError(
      `Invalid session user "${redactSecrets(candidate)}": expected [A-Za-z0-9._@:-]{1,128}`
    );
  }
  return candidate;
}

export function validateReleaseTag(rawTag) {
  if (typeof rawTag !== "string" || rawTag.trim().length === 0) {
    throw new KitValidationError(
      "Release tag is required (expected semver tag like v0.49.0)"
    );
  }
  const trimmed = rawTag.trim();
  const match = trimmed.match(STRICT_TAG_RE);
  if (!match) {
    throw new KitValidationError(
      `Invalid release tag "${redactSecrets(trimmed)}": expected semver tag like v0.49.0`
    );
  }
  const version = match[1];
  const tag = `v${version}`;
  const idempotencyKey = validateIdempotencyKey(`dos-luat-release-${tag}`);
  return { tag, version, idempotencyKey };
}

export function validateMode(rawMode) {
  const candidate =
    typeof rawMode === "string" && rawMode.trim().length > 0
      ? rawMode.trim()
      : DEFAULT_MODE;
  if (!ALLOWED_MODES.includes(candidate)) {
    throw new KitValidationError(
      `Invalid mode "${redactSecrets(candidate)}": expected one of ${ALLOWED_MODES.join(", ")}`
    );
  }
  return candidate;
}

/**
 * Strictly pins the Direct Agent Chat API origin to `https://api.dos.ai`
 * (or loopback `http`/`https` ONLY when `allowLoopbackForTest: true`).
 */
export function validateBaseUrl(rawUrl = DEFAULT_AGENT_API_ORIGIN, options = {}) {
  const { allowLoopbackForTest = false } = options;
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new KitValidationError("baseUrl must be a non-empty URL");
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    throw new KitValidationError("baseUrl contains whitespace, control characters, or exceeds max length");
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new KitValidationError(`Invalid baseUrl: ${redactSecrets(trimmed)}`);
  }

  if (parsed.username || parsed.password) {
    throw new KitValidationError("baseUrl must not embed credentials");
  }
  if (parsed.search || parsed.hash) {
    throw new KitValidationError("baseUrl must not contain query parameters or fragments");
  }
  if (parsed.pathname !== "" && parsed.pathname !== "/") {
    throw new KitValidationError(
      `baseUrl must be an origin without a path prefix (got pathname "${parsed.pathname}")`
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  if (parsed.protocol === "https:" && hostname === "api.dos.ai" && parsed.port === "") {
    return DEFAULT_AGENT_API_ORIGIN;
  }

  if (
    allowLoopbackForTest &&
    isLoopbackHostname(hostname) &&
    (parsed.protocol === "http:" || parsed.protocol === "https:")
  ) {
    return parsed.origin;
  }

  throw new KitValidationError(
    `Refusing untrusted baseUrl "${parsed.origin}": only ${DEFAULT_AGENT_API_ORIGIN} is allowed${
      allowLoopbackForTest ? " (or loopback http/https with allowLoopbackForTest)" : ""
    }`
  );
}

/**
 * Strictly validates the canonical DOS Legal Core MCP Streamable HTTP endpoint (`https://api.dos.ai/mcp/law`).
 */
export function validateMcpEndpointUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new KitValidationError("MCP endpoint URL must be a non-empty string");
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    throw new KitValidationError("MCP endpoint URL contains invalid characters");
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new KitValidationError(`Invalid MCP endpoint URL: ${redactSecrets(trimmed)}`);
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== "api.dos.ai" ||
    parsed.port !== "" ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.pathname !== "/mcp/law"
  ) {
    throw new KitValidationError(
      `MCP endpoint must strictly match ${CANONICAL_MCP_ENDPOINT}`
    );
  }
  return CANONICAL_MCP_ENDPOINT;
}

/**
 * Strictly validates a DVCQG TTHC portal URL (`https://dichvucong.gov.vn/...`).
 * Returns normalized URL string or `null` if invalid/off-origin.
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
    parsed.port ||
    parsed.hostname.toLowerCase() !== "dichvucong.gov.vn"
  ) {
    return null;
  }
  if (!parsed.href.startsWith(DVCQG_ORIGIN_PREFIX)) {
    return null;
  }
  return parsed.href;
}

/**
 * Strictly validates an official Supreme People's Court Precedent URL (`https://anle.toaan.gov.vn/...`).
 */
export function sanitizePrecedentUrl(rawUrl) {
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
    parsed.port ||
    parsed.hostname.toLowerCase() !== "anle.toaan.gov.vn"
  ) {
    return null;
  }
  if (!parsed.href.startsWith(PRECEDENTS_ORIGIN_PREFIX)) {
    return null;
  }
  return parsed.href;
}

function isPrivateOrBlockedIpHost(hostname) {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  if (host.includes(":")) {
    if (
      host === "::1" ||
      host === "::" ||
      /^::[0-9a-f]{1,4}(?::[0-9a-f]{1,4})?$/.test(host) ||
      host.startsWith("64:ff9b:") ||
      /^f[cd][0-9a-f]{0,2}:/.test(host) ||
      /^fe[89ab][0-9a-f]:/.test(host) ||
      host.startsWith("::ffff:")
    ) {
      return true;
    }
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b, c] = ipv4Match.slice(1).map(Number);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validates `subscribe_changes.webhook_url`: strictly HTTPS-only with SSRF host blocking.
 */
export function validateWebhookUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new KitValidationError("webhook_url must be a non-empty HTTPS URL");
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    throw new KitValidationError("webhook_url contains invalid whitespace or control characters");
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new KitValidationError("webhook_url is not a valid URL");
  }
  if (parsed.protocol !== "https:") {
    throw new KitValidationError("webhook_url must use https://");
  }
  if (parsed.username || parsed.password) {
    throw new KitValidationError("webhook_url must not embed credentials");
  }
  if (isPrivateOrBlockedIpHost(parsed.hostname)) {
    throw new KitValidationError(
      `webhook_url host "${parsed.hostname}" is blocked by SSRF policy`
    );
  }
  return parsed.href;
}

export function validateIsoDate(rawDate, fieldName = "as_of_date") {
  if (typeof rawDate !== "string" || !ISO_DATE_RE.test(rawDate.trim())) {
    throw new KitValidationError(`${fieldName} must be an ISO date in YYYY-MM-DD format`);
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
    throw new KitValidationError(`${fieldName} "${trimmed}" is not a valid calendar date`);
  }
  return trimmed;
}

export function validateTimeoutMs(rawTimeout) {
  if (rawTimeout === undefined || rawTimeout === null || rawTimeout === "") {
    return DEFAULT_TIMEOUT_MS;
  }
  const num = Number(rawTimeout);
  if (!Number.isInteger(num) || num < MIN_TIMEOUT_MS || num > MAX_TIMEOUT_MS) {
    throw new KitValidationError(
      `timeoutMs must be an integer between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`
    );
  }
  return num;
}

export async function readBoundedResponseText(
  response,
  maxBytes,
  { truncateOnLimit = false } = {}
) {
  const contentLengthRaw = response.headers?.get?.("content-length");
  if (contentLengthRaw !== null && contentLengthRaw !== undefined) {
    const declared = Number(contentLengthRaw);
    if (Number.isFinite(declared) && declared > maxBytes && !truncateOnLimit) {
      try {
        await response.body?.cancel?.();
      } catch {
        // Ignore stream cancellation errors.
      }
      throw new Error(`Response body exceeds maximum allowed size of ${maxBytes} bytes`);
    }
  }

  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    const byteLength = Buffer.byteLength(text, "utf8");
    if (byteLength > maxBytes) {
      if (truncateOnLimit) {
        return Buffer.from(text, "utf8").subarray(0, maxBytes).toString("utf8");
      }
      throw new Error(`Response body exceeds maximum allowed size of ${maxBytes} bytes`);
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const chunk = value instanceof Uint8Array ? value : Buffer.from(value);
      if (totalBytes + chunk.byteLength > maxBytes) {
        if (truncateOnLimit) {
          const remaining = Math.max(0, maxBytes - totalBytes);
          if (remaining > 0) {
            chunks.push(chunk.subarray(0, remaining));
          }
          await reader.cancel();
          break;
        }
        await reader.cancel();
        throw new Error(`Response body exceeds maximum allowed size of ${maxBytes} bytes`);
      }
      chunks.push(chunk);
      totalBytes += chunk.byteLength;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore if already released.
    }
  }

  return Buffer.concat(chunks).toString("utf8");
}
