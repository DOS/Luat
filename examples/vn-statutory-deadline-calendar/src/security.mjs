/**
 * Hardened security controls for `examples/vn-statutory-deadline-calendar`:
 * - Strict DOS Legal Core REST v1 URL allowlist & outbound webhook SSRF/DNS-pinning/redirect guards
 * - Pre-HTTP `dos_sk_` API key leak detection (raw & percent-encoded)
 * - Pre-HTTP rejection of server-bound organization fields supplied by clients
 * - Deep secret redaction across strings, Errors, headers, and nested objects
 * - Strict HTTP `Host` header allowlist guard (anti-DNS-rebinding for local subscription server)
 * - Bounded upstream response reading & constant-time HMAC-SHA256 webhook signing
 *
 * Zero external runtime dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import crypto from "node:crypto";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";

export const PACKAGE_VERSION = "0.51.0";
export const DEFAULT_API_BASE_URL = "https://api.dos.ai/v1/law";
export const ALLOWED_DOS_HOSTS = Object.freeze(new Set(["api.dos.ai", "beta-api.dos.ai"]));
export const ALLOWED_GOV_APEX_HOSTS = Object.freeze(new Set(["vbpl.vn", "quochoi.vn"]));
export const USER_AGENT = `dos-law-vn-statutory-deadline-calendar/${PACKAGE_VERSION}`;

export const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";
export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_HTTP_BODY_BYTES = 64 * 1024; // 64 KiB
export const MAX_URL_LENGTH = 2048;
export const MIN_SECRET_LENGTH = 16;

export const BILINGUAL_DISCLAIMER_EN =
  "Not legal or tax advice. For general Vietnamese statutory compliance calendar reference only — deadlines, holiday extensions, and enterprise-specific obligations may change by official Government/Ministry notices. Always verify against official statutory texts on https://luat.app/, https://thuedientu.gdt.gov.vn/, https://dichvucong.baohiemxahoi.gov.vn/, and https://dichvucong.gov.vn/, and consult a licensed lawyer or certified tax adviser before filing.";

export const BILINGUAL_DISCLAIMER_VI =
  "Không phải tư vấn pháp lý hoặc thuế. Lịch nghĩa vụ chỉ mang tính tham khảo chung theo quy định pháp luật Việt Nam — thời hạn kê khai, lịch nghỉ lễ/bù và nghĩa vụ cụ thể của doanh nghiệp có thể thay đổi theo thông báo chính thức của cơ quan nhà nước. Luôn đối chiếu văn bản quy phạm pháp luật chính thức trên https://luat.app/, https://thuedientu.gdt.gov.vn/, https://dichvucong.baohiemxahoi.gov.vn/ và https://dichvucong.gov.vn/, đồng thời tham khảo luật sư hoặc chuyên gia thuế trước khi kê khai, nộp thuế hoặc đóng BHXH.";

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en: BILINGUAL_DISCLAIMER_EN,
  vi: BILINGUAL_DISCLAIMER_VI,
});

const ASCII_CONTROL_RE = /[\u0000-\u001F\u007F]/;
const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const DOS_API_KEY_DETECT_RE = /dos_sk_/i;
const SERVER_BOUND_TENANT_KEY = ["tenant", "org", "id"].join("_");
const SERVER_BOUND_TENANT_CAMEL = ["tenant", "Org", "Id"].join("");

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
  /^(?:(?:[a-z0-9_-]*[-_])?(?:api[-_]?key|secret|token|password)|[a-z0-9]*(?:ApiKey|Secret|Token|Password)|authorization|x-api-key|cookie|set-cookie|x-dos-legal-signature|x-dos-calendar-signature|x-webhook-signature)$/i;

/**
 * Standard hardened HTTP response headers for the calendar subscription server.
 */
export function buildSecurityHeaders({
  noStore = true,
  cacheControl = null,
  contentType = "application/json; charset=utf-8",
} = {}) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": cacheControl ?? (noStore ? "no-store" : "no-cache"),
  };
  if (contentType) {
    headers["Content-Type"] = contentType;
  }
  return headers;
}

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

/**
 * Sign an outbound calendar webhook payload with HMAC-SHA256 (`v1=<hex>`).
 */
export function signCalendarWebhookPayload(secret, timestampSeconds, rawBody) {
  const strongSecret = assertStrongSecret(secret, "CALENDAR_WEBHOOK_SECRET");
  const ts = Number(timestampSeconds);
  if (!Number.isInteger(ts) || ts <= 0) {
    throw new Error("Webhook timestamp must be a positive integer Unix epoch in seconds.");
  }
  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ""), "utf8");
  const mac = crypto.createHmac("sha256", strongSecret);
  mac.update(`${ts}.`);
  mac.update(bodyBuf);
  return `v1=${mac.digest("hex")}`;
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
 * URLSearchParams, Buffer, array, or plain object contains a raw or percent-encoded `dos_sk_` key.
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
 * Returns true if any object key (or URLSearchParams key) attempts to pass the
 * server-bound tenant organization identifier from the client side.
 */
export function containsServerBoundTenantField(value, seen = new WeakSet()) {
  if (!value || typeof value !== "object") {
    return false;
  }
  if (value instanceof URLSearchParams) {
    for (const k of value.keys()) {
      const lower = k.toLowerCase();
      if (lower === SERVER_BOUND_TENANT_KEY || k === SERVER_BOUND_TENANT_CAMEL) {
        return true;
      }
    }
    return false;
  }
  if (seen.has(value)) {
    return false;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((item) => containsServerBoundTenantField(item, seen));
  }
  for (const [k, v] of Object.entries(value)) {
    const lower = k.toLowerCase();
    if (lower === SERVER_BOUND_TENANT_KEY || k === SERVER_BOUND_TENANT_CAMEL) {
      return true;
    }
    if (containsServerBoundTenantField(v, seen)) {
      return true;
    }
  }
  return false;
}

/**
 * Deeply redact API keys, Bearer/Basic tokens, Slack/Teams webhook tokens, HMAC signatures,
 * secret fields, and caller-supplied secret literals across strings, Errors, arrays, and objects.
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
      .replace(
        /(https:\/\/hooks\.slack\.com\/services\/)[^\s"',;]+/gi,
        "$1[REDACTED_WEBHOOK_PATH]",
      )
      .replace(
        /(https:\/\/[^\s"',;]*webhook\.office\.com\/webhookb2\/)[^\s"',;]+/gi,
        "$1[REDACTED_WEBHOOK_PATH]",
      )
      .replace(/\bv1=[0-9a-fA-F]{32,}\b/g, "v1=[REDACTED_SIG]")
      .replace(/\bsha256=[0-9a-fA-F]{32,}\b/gi, "sha256=[REDACTED_SIG]")
      .replace(
        /"(dos_api_key|dosApiKey|api_key|apiKey|access_token|accessToken|webhook_secret|webhookSecret|secret|token|password|authorization|x-api-key)"\s*:\s*"(?:[^"\\]|\\.)*"/gi,
        '"$1":"[REDACTED]"',
      )
      .replace(
        /\b(dos_api_key|dosApiKey|api_key|apiKey|access_token|accessToken|webhook_secret|webhookSecret|secret|token|password|authorization|sig)\s*=\s*[^\s&"',;]+/gi,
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
// IP classification, URL allowlists & SSRF / DNS-pinning / redirect guards
// ---------------------------------------------------------------------------

export function isPrivateOrBlockedIpv4(ip) {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true; // RFC 1918
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

export function isPrivateOrBlockedIpv6(rawIp) {
  const ip = String(rawIp ?? "").toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (!ip || ip === "::1" || ip === "::") return true;
  if (ip.startsWith("fc") || ip.startsWith("fd")) return true; // ULA fc00::/7
  if (/^fe[89ab]/.test(ip)) return true; // Link-local fe80::/10
  if (ip.startsWith("ff")) return true; // Multicast ff00::/8
  if (ip.startsWith("2001:db8:")) return true;
  if (ip.startsWith("64:ff9b:")) return true;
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

export function isPrivateOrBlockedIp(rawIp) {
  const bare = String(rawIp ?? "").trim().replace(/^\[|\]$/g, "").split("%")[0];
  const version = net.isIP(bare);
  if (version === 4) return isPrivateOrBlockedIpv4(bare);
  if (version === 6) return isPrivateOrBlockedIpv6(bare);
  return true;
}

export function isLoopbackHost(hostname) {
  const lower = String(hostname ?? "").toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "[::1]" || lower === "::1";
}

function isBlockedInternalHostname(bareHost) {
  return (
    bareHost === "localhost" ||
    bareHost === "metadata.google.internal" ||
    bareHost === "metadata" ||
    bareHost.endsWith(".internal") ||
    bareHost.endsWith(".local") ||
    bareHost.endsWith(".localhost") ||
    bareHost.endsWith(".arpa")
  );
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
  if (isBlockedInternalHostname(bareHost)) {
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
 * Synchronous structural SSRF validation for outbound reminder webhook URLs.
 */
export function validateWebhookUrlSync(rawUrl, options = {}) {
  const { allowLoopbackHttp = false } = options;
  if (typeof rawUrl !== "string") {
    throw new Error("Webhook URL must be a non-empty string.");
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    throw new Error("Webhook URL is empty, too long, or contains whitespace/control characters.");
  }
  if (containsDosApiKey(trimmed)) {
    throw new Error("Webhook URL must never contain a dos_sk_ API key.");
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Webhook URL is not a valid URL.");
  }

  if (parsed.username || parsed.password) {
    throw new Error("SSRF guard: webhook URL must not contain embedded credentials.");
  }
  if (parsed.hash) {
    throw new Error("SSRF guard: webhook URL must not contain URL fragments.");
  }

  const hostname = parsed.hostname.toLowerCase();
  const bareHost = hostname.replace(/^\[|\]$/g, "");
  const loopback = isLoopbackHost(hostname);

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`SSRF guard: unsupported webhook protocol "${parsed.protocol}".`);
  }

  if (loopback) {
    if (!allowLoopbackHttp) {
      throw new Error("SSRF guard: loopback webhook targets require explicit allowLoopbackHttp opt-in.");
    }
    return parsed.toString();
  }

  if (parsed.protocol !== "https:") {
    throw new Error("SSRF guard: outbound webhooks must use https://.");
  }
  if (parsed.port && parsed.port !== "443") {
    throw new Error("SSRF guard: outbound webhooks only permit default HTTPS port 443.");
  }
  if (isBlockedInternalHostname(bareHost)) {
    throw new Error(`SSRF guard: blocked internal webhook hostname "${hostname}".`);
  }

  const ipVersion = net.isIP(bareHost);
  if (ipVersion === 4 && isPrivateOrBlockedIpv4(bareHost)) {
    throw new Error(`SSRF guard: blocked private or reserved IPv4 webhook target "${bareHost}".`);
  }
  if (ipVersion === 6 && isPrivateOrBlockedIpv6(bareHost)) {
    throw new Error(`SSRF guard: blocked private or reserved IPv6 webhook target "${bareHost}".`);
  }
  if (ipVersion !== 0) {
    throw new Error("SSRF guard: raw IP literal webhook targets are forbidden; use a public HTTPS hostname.");
  }
  if (!bareHost.includes(".")) {
    throw new Error(`SSRF guard: webhook hostname "${hostname}" must be a fully qualified domain name.`);
  }

  return parsed.toString();
}

/**
 * Resolve & validate an outbound webhook URL and return both the normalized URL
 * and the verified resolved IP address/family for DNS-pinned connections (prevents
 * TOCTOU DNS rebinding between validation and TCP connect).
 */
export async function resolveValidatedWebhookTarget(rawUrl, options = {}) {
  const { allowLoopbackHttp = false, dnsLookup = dns.promises.lookup } = options;
  const normalized = validateWebhookUrlSync(rawUrl, { allowLoopbackHttp });
  const parsed = new URL(normalized);
  const bareHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");

  if (isLoopbackHost(bareHost) && allowLoopbackHttp) {
    const family = bareHost === "::1" ? 6 : 4;
    const address = bareHost === "localhost" ? "127.0.0.1" : bareHost;
    return { url: normalized, address, family, loopback: true };
  }

  let records;
  try {
    records = await dnsLookup(bareHost, { all: true, verbatim: true });
  } catch (err) {
    throw new Error(
      `SSRF guard: DNS resolution failed for webhook host "${bareHost}" (${err instanceof Error ? err.message : String(err)}).`,
    );
  }

  const list = Array.isArray(records) ? records : records ? [records] : [];
  if (list.length === 0) {
    throw new Error(`SSRF guard: webhook host "${bareHost}" returned no DNS address records.`);
  }

  const verified = [];
  for (const record of list) {
    const addr = typeof record === "string" ? record : record?.address;
    if (!addr || isPrivateOrBlockedIp(addr)) {
      throw new Error(
        `SSRF guard: webhook host "${bareHost}" resolved to blocked private/reserved address "${addr ?? "unknown"}".`,
      );
    }
    const fam = net.isIP(addr);
    verified.push({ address: addr, family: fam });
  }

  return {
    url: normalized,
    address: verified[0].address,
    family: verified[0].family,
    loopback: false,
  };
}

/**
 * Full async SSRF validation for outbound reminder webhook URLs.
 */
export async function validateWebhookUrl(rawUrl, options = {}) {
  const target = await resolveValidatedWebhookTarget(rawUrl, options);
  return target.url;
}

/**
 * Send a JSON POST request to a DNS-pinned validated target using `node:https` / `node:http`
 * so TCP connects strictly to the pre-verified IP address (eliminating TOCTOU DNS rebinding)
 * while preserving HTTPS SNI/certificate verification and rejecting all 3xx redirects.
 */
export async function postJsonPinned(
  target,
  {
    headers = {},
    body,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    secretsToRedact = [],
    allowTextResponse = true,
  } = {},
) {
  if (containsDosApiKey(target.url) || (body !== undefined && containsDosApiKey(body))) {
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
  if (body !== undefined && containsServerBoundTenantField(body)) {
    return {
      ok: false,
      status: null,
      error: {
        code: "FORBIDDEN_SERVER_BOUND_FIELD",
        status: null,
        message:
          "Blocked outbound request: server-bound organization identifiers must never be sent by the client.",
      },
      data: null,
    };
  }

  const parsed = new URL(target.url);
  const isHttps = parsed.protocol === "https:";
  const transport = isHttps ? https : http;
  const payloadStr = typeof body === "string" ? body : JSON.stringify(body ?? {});
  const payloadBuf = Buffer.from(payloadStr, "utf8");

  return new Promise((resolvePromise) => {
    let settled = false;
    const finish = (result) => {
      if (!settled) {
        settled = true;
        resolvePromise(result);
      }
    };

    const reqOptions = {
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port ? Number(parsed.port) : isHttps ? 443 : 80,
      path: `${parsed.pathname}${parsed.search}`,
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "Content-Length": String(payloadBuf.byteLength),
        "User-Agent": USER_AGENT,
        ...headers,
      },
      lookup: (_hostname, lookupOpts, cb) => {
        const callback = typeof lookupOpts === "function" ? lookupOpts : cb;
        if (typeof lookupOpts === "object" && lookupOpts?.all) {
          callback(null, [{ address: target.address, family: target.family }]);
          return;
        }
        callback(null, target.address, target.family);
      },
      ...(isHttps ? { servername: parsed.hostname } : {}),
      timeout: timeoutMs,
      signal: AbortSignal.timeout(timeoutMs),
    };

    const req = transport.request(reqOptions, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        res.destroy();
        finish({
          ok: false,
          status,
          error: {
            code: "UPSTREAM_REDIRECT_BLOCKED",
            status,
            message: `Blocked HTTP ${status} redirect from upstream target.`,
          },
          data: null,
        });
        return;
      }

      const declared = res.headers["content-length"];
      if (typeof declared === "string" && /^\d+$/.test(declared.trim())) {
        if (Number(declared.trim()) > maxResponseBytes) {
          res.destroy();
          finish({
            ok: false,
            status,
            error: {
              code: "UPSTREAM_RESPONSE_TOO_LARGE",
              status,
              message: `Upstream response exceeded maximum size of ${maxResponseBytes} bytes.`,
            },
            data: null,
          });
          return;
        }
      }

      const chunks = [];
      let total = 0;
      res.on("data", (chunk) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.byteLength;
        if (total > maxResponseBytes) {
          res.destroy();
          finish({
            ok: false,
            status,
            error: {
              code: "UPSTREAM_RESPONSE_TOO_LARGE",
              status,
              message: `Upstream response exceeded maximum size of ${maxResponseBytes} bytes.`,
            },
            data: null,
          });
          return;
        }
        chunks.push(buf);
      });

      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        const isOk = status >= 200 && status < 300;
        let parsedBody = null;
        if (text.trim().length > 0) {
          try {
            parsedBody = JSON.parse(text);
          } catch {
            if (!allowTextResponse || !isOk) {
              finish({
                ok: false,
                status,
                error: {
                  code: isOk ? "UPSTREAM_INVALID_JSON" : "UPSTREAM_HTTP_ERROR",
                  status,
                  message: redactSecrets(text.slice(0, 400), secretsToRedact),
                },
                data: null,
              });
              return;
            }
            parsedBody = { raw_text: redactSecrets(text.slice(0, 400), secretsToRedact) };
          }
        }
        if (!isOk) {
          const msg = parsedBody?.error?.message ?? parsedBody?.message ?? (text ? text.slice(0, 400) : `HTTP ${status}`);
          finish({
            ok: false,
            status,
            error: {
              code: parsedBody?.error?.code ?? `UPSTREAM_HTTP_${status}`,
              status,
              message: redactSecrets(String(msg), secretsToRedact),
            },
            data: null,
          });
          return;
        }
        finish({ ok: true, status, error: null, data: parsedBody });
      });

      res.on("error", (err) => {
        finish({
          ok: false,
          status,
          error: {
            code: "UPSTREAM_READ_ERROR",
            status,
            message: redactSecrets(err instanceof Error ? err.message : String(err), secretsToRedact),
          },
          data: null,
        });
      });
    });

    req.on("timeout", () => {
      req.destroy(Object.assign(new Error("Request timed out"), { name: "TimeoutError" }));
    });

    req.on("error", (err) => {
      const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError";
      finish({
        ok: false,
        status: null,
        error: {
          code: isTimeout ? "UPSTREAM_TIMEOUT" : "UPSTREAM_NETWORK_ERROR",
          status: null,
          message: redactSecrets(err instanceof Error ? err.message : String(err), secretsToRedact),
        },
        data: null,
      });
    });

    req.end(payloadBuf);
  });
}

/**
 * Strictly allowlist official Vietnamese legal/government portal URLs for calendar VEVENT URLs.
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

/**
 * Strict HTTP `Host` header validator to protect the local `.ics` subscription server
 * against DNS rebinding and host-header injection.
 */
export function validateHostHeader(hostHeader, { allowedHosts = ["127.0.0.1", "localhost", "::1"] } = {}) {
  if (typeof hostHeader !== "string") {
    return { ok: false, reason: "Missing Host header." };
  }
  const trimmed = hostHeader.trim();
  if (!trimmed || trimmed.length > 255 || CONTROL_OR_SPACE_RE.test(trimmed)) {
    return { ok: false, reason: "Malformed Host header." };
  }

  let hostname;
  let port = "";
  if (trimmed.startsWith("[")) {
    const match = /^\[([0-9a-fA-F:]+)\](?::(\d{1,5}))?$/.exec(trimmed);
    if (!match) {
      return { ok: false, reason: "Invalid IPv6 Host header syntax." };
    }
    hostname = match[1].toLowerCase();
    port = match[2] ?? "";
  } else {
    const parts = trimmed.split(":");
    if (parts.length > 2) {
      return { ok: false, reason: "Invalid Host header syntax." };
    }
    hostname = parts[0].toLowerCase();
    port = parts[1] ?? "";
  }

  if (port !== "") {
    if (!/^\d{1,5}$/.test(port)) {
      return { ok: false, reason: "Invalid Host header port." };
    }
    const portNum = Number(port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return { ok: false, reason: "Host header port out of range." };
    }
  }

  const normalizedAllowed = new Set(
    allowedHosts.map((h) => String(h).trim().toLowerCase().replace(/^\[|\]$/g, "")),
  );
  if (!normalizedAllowed.has(hostname)) {
    return { ok: false, reason: `Host "${hostname}" is not in allowedHosts.` };
  }

  return { ok: true, hostname, port: port ? Number(port) : null };
}

async function cancelOrDestroyBody(body) {
  if (!body) return;
  try {
    if (typeof body.cancel === "function") {
      await body.cancel();
    } else if (typeof body.destroy === "function") {
      body.destroy();
    }
  } catch {
    // Ignore stream teardown errors while discarding rejected responses.
  }
}

async function readBoundedResponseText(response, maxBytes) {
  const rawContentLength =
    typeof response.headers?.get === "function"
      ? response.headers.get("content-length")
      : (response.headers?.["content-length"] ?? response.headers?.["Content-Length"] ?? null);
  if (typeof rawContentLength === "string" && /^\d+$/.test(rawContentLength.trim())) {
    const declaredBytes = Number(rawContentLength.trim());
    if (declaredBytes > maxBytes) {
      await cancelOrDestroyBody(response.body);
      const err = new Error(`Upstream response exceeded maximum size of ${maxBytes} bytes.`);
      err.code = "UPSTREAM_RESPONSE_TOO_LARGE";
      throw err;
    }
  }

  if (!response.body || typeof response.body.getReader !== "function") {
    if (response.body && typeof response.body[Symbol.asyncIterator] === "function") {
      const chunks = [];
      let total = 0;
      for await (const chunk of response.body) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.byteLength;
        if (total > maxBytes) {
          await cancelOrDestroyBody(response.body);
          const err = new Error(`Upstream response exceeded maximum size of ${maxBytes} bytes.`);
          err.code = "UPSTREAM_RESPONSE_TOO_LARGE";
          throw err;
        }
        chunks.push(buf);
      }
      return Buffer.concat(chunks).toString("utf8");
    }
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
 * Execute an outbound JSON request with pre-HTTP `dos_sk_` leak prevention, server-bound
 * tenant field rejection, strict redirect blocking (`redirect: "error"` + explicit 3xx
 * rejection), timeout, bounded response reading, and deep secret redaction.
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
    allowTextResponse = false,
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

  if (body !== undefined && containsServerBoundTenantField(body)) {
    return {
      ok: false,
      status: null,
      error: {
        code: "FORBIDDEN_SERVER_BOUND_FIELD",
        status: null,
        message:
          "Blocked outbound request: server-bound organization identifiers must never be sent by the client.",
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
    init.body = typeof body === "string" ? body : JSON.stringify(body);
  }

  let res;
  try {
    res = await fetchImpl(url, init);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError";
    return {
      ok: false,
      status: null,
      error: {
        code: isTimeout ? "UPSTREAM_TIMEOUT" : "UPSTREAM_NETWORK_ERROR",
        status: null,
        message: redactSecrets(rawMsg, secretsToRedact),
      },
      data: null,
    };
  }

  if (res.status >= 300 && res.status < 400) {
    await cancelOrDestroyBody(res.body);
    return {
      ok: false,
      status: res.status,
      error: {
        code: "UPSTREAM_REDIRECT_BLOCKED",
        status: res.status,
        message: `Blocked HTTP ${res.status} redirect from upstream target.`,
      },
      data: null,
    };
  }

  let text;
  try {
    text = await readBoundedResponseText(res, maxResponseBytes);
  } catch (err) {
    return {
      ok: false,
      status: res.status,
      error: {
        code: err?.code ?? "UPSTREAM_READ_ERROR",
        status: res.status,
        message: redactSecrets(err instanceof Error ? err.message : String(err), secretsToRedact),
      },
      data: null,
    };
  }

  let parsed = null;
  if (text.trim().length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      if (!allowTextResponse || !res.ok) {
        return {
          ok: false,
          status: res.status,
          error: {
            code: res.ok ? "UPSTREAM_INVALID_JSON" : "UPSTREAM_HTTP_ERROR",
            status: res.status,
            message: redactSecrets(text.slice(0, 400), secretsToRedact),
          },
          data: null,
        };
      }
      parsed = { raw_text: redactSecrets(text.slice(0, 400), secretsToRedact) };
    }
  }

  if (!res.ok) {
    const errMsg =
      parsed?.error?.message ??
      parsed?.message ??
      (text ? text.slice(0, 400) : `HTTP ${res.status}`);
    return {
      ok: false,
      status: res.status,
      error: {
        code: parsed?.error?.code ?? `UPSTREAM_HTTP_${res.status}`,
        status: res.status,
        message: redactSecrets(String(errMsg), secretsToRedact),
      },
      data: null,
    };
  }

  return { ok: true, status: res.status, error: null, data: parsed };
}
