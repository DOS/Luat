/**
 * Security controls, strict HTTPS/loopback OTLP SSRF guards, fail-closed
 * redirect & HTTP 413 body-size caps, deep secret redaction (`dos_sk_*`,
 * `dos_ag_*`, `Authorization`, `X-Api-Key`, `signing_secret_once`, webhook
 * secrets, taxpayer MST), canonical 22-tool (17 Free / 5 Paid) catalog, and
 * EN/VI non-professional-advice disclaimers.
 *
 * Zero external runtime dependencies — Node.js >= 20 ESM built-ins only.
 *
 * @license Apache-2.0
 */

export const PACKAGE_VERSION = "0.55.0";
export const USER_AGENT = `dos-law-otel-observability-pack/${PACKAGE_VERSION}`;
export const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";
export const MCP_PROTOCOL_VERSION = "2025-03-26";
export const DEFAULT_UPSTREAM_MCP_URL = "https://api.dos.ai/mcp/law";
export const DEFAULT_SERVICE_NAME = "dos-law-mcp-gateway";
export const DEFAULT_DEPLOYMENT_ENV = "production";
export const EXPECTED_MCP_TOOL_COUNT = 26;

export const MAX_URL_LENGTH = 2048;
export const DEFAULT_MAX_BODY_BYTES = 1 * 1024 * 1024; // 1 MiB
export const DEFAULT_MAX_RESPONSE_BYTES = 1 * 1024 * 1024; // 1 MiB
export const DEFAULT_TIMEOUT_MS = 10_000;

export const BILINGUAL_DISCLAIMER_EN =
  "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.";

export const BILINGUAL_DISCLAIMER_VI =
  "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.";

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en: BILINGUAL_DISCLAIMER_EN,
  vi: BILINGUAL_DISCLAIMER_VI,
});

export const FREE_MCP_TOOLS = Object.freeze([
  "search_laws",
  "get_article",
  "get_law_as_of",
  "check_effectiveness",
  "compare_versions",
  "get_related_laws",
  "get_recent_changes",
  "get_wiki_topic",
  "verify_citation",
  "search_precedents",
  "get_precedent",
  "search_templates",
  "get_template",
  "search_hs_codes",
  "get_hs_tariff",
  "search_procedures",
  "get_procedure",
  "screen_decree_141",
  "screen_decree_441",
  "check_vat_2027",
  "check_pit_bhxh_2026",
]);

export const PAID_MCP_TOOLS = Object.freeze([
  "check_obligations",
  "subscribe_changes",
  "assess_regulatory_impact",
  "check_business_risk",
  "check_invoice_vendor_risk",
]);

/**
 * Exact canonical 22-tool order matching `mcp/tools.json`.
 */
export const CANONICAL_MCP_TOOLS = Object.freeze([
  "search_laws",
  "get_article",
  "get_law_as_of",
  "check_effectiveness",
  "compare_versions",
  "get_related_laws",
  "get_recent_changes",
  "get_wiki_topic",
  "verify_citation",
  "check_obligations",
  "subscribe_changes",
  "assess_regulatory_impact",
  "search_precedents",
  "get_precedent",
  "search_templates",
  "get_template",
  "check_business_risk",
  "check_invoice_vendor_risk",
  "search_hs_codes",
  "get_hs_tariff",
  "search_procedures",
  "get_procedure",
  "screen_decree_141",
  "screen_decree_441",
  "check_vat_2027",
  "check_pit_bhxh_2026",
]);

export const TOOL_TIER_MAP = Object.freeze(
  Object.fromEntries([
    ...FREE_MCP_TOOLS.map((t) => [t, "free"]),
    ...PAID_MCP_TOOLS.map((t) => [t, "paid"]),
  ])
);

const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const CRLF_RE = /[\r\n\u0000]/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
// Requires at least one dot for remote hostnames (blocks single-label internal hosts like https://kubernetes or https://vault)
const RFC1123_FQDN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

const DATADOG_INGEST_SUFFIXES = Object.freeze([
  "datadoghq.com",
  "datadoghq.eu",
  "ddog-gov.com",
  "datadoghq.jp",
]);

const SENSITIVE_KEY_RE =
  /^(?:dos_api_key|dos_agent_token|otel_backend_token|dd[-_]?api[-_]?key|api[-_]?key|apikey|authorization|proxy-authorization|x-api-key|x-dos-legal-signature|signing_secret_once|mst|tax_code|dos\.law\.signing_secret_once|dos\.law\.api_key|dos\.law\.agent_token|dos\.law\.webhook_secret|dos\.law\.tax_code|http\.request\.header\.authorization|http\.request\.header\.proxy-authorization|http\.request\.header\.x-api-key|http\.request\.header\.dd-api-key|http\.request\.header\.x-dos-legal-signature|http\.request\.header\.cookie|secret|secret[-_]?key|client_secret|webhook_secret|access_token|refresh_token|id_token|token|password|passwd|cookie|set-cookie|private_key)$/i;

/**
 * Returns `true` when `hostname` is an official Datadog ingest domain (`*.datadoghq.com`,
 * `*.datadoghq.eu`, `*.ddog-gov.com`, `*.datadoghq.jp`). Used to prevent leaking `DD_API_KEY`
 * to non-Datadog OTLP backends or plaintext loopback sidecars.
 *
 * @param {string} hostname
 * @return {boolean}
 */
export function isDatadogIngestHost(hostname) {
  const lower = String(hostname ?? "").trim().toLowerCase().replace(/\.+$/, "");
  if (!lower) return false;
  return DATADOG_INGEST_SUFFIXES.some(
    (suffix) => lower === suffix || lower.endsWith(`.${suffix}`)
  );
}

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
  if (typeof value !== "string") return false;
  const match = ISO_DATE_RE.exec(value);
  if (!match) return false;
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

function hasPathTraversal(pathname) {
  if (!pathname) return false;
  if (pathname.includes("..") || pathname.includes("\\") || /(?:^|\/)\.(?:\/|$)/.test(pathname)) {
    return true;
  }
  if (
    /%2e/i.test(pathname) ||
    /%5c/i.test(pathname) ||
    /%2f/i.test(pathname) ||
    /%252e/i.test(pathname) ||
    /%255c/i.test(pathname) ||
    /%252f/i.test(pathname)
  ) {
    return true;
  }
  return false;
}

function isPrivateOrBlockedIpv4(host) {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = nums;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local / Cloud Metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 192 && b === 0 && c === 2) return true; // RFC 5737 TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // RFC 2544 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // RFC 5737 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // RFC 5737 TEST-NET-3
  return false;
}

function isBlockedIpv6(hostname) {
  const raw = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!raw.includes(":")) return false;
  if (raw === "::1") return false;
  const firstSegment = raw.split(":")[0];
  if (!firstSegment) return true; // ::, ::ffff:..., etc.
  const firstHextet = Number.parseInt(firstSegment, 16);
  // Only global unicast 2000::/3 (excluding 6to4, doc, benchmarking, ORCHID, Teredo) is public
  if (!Number.isFinite(firstHextet) || firstHextet < 0x2000 || firstHextet > 0x3fff) {
    return true;
  }
  if (raw.startsWith("2002:") || raw.startsWith("2001:db8:") || raw === "2001:db8") {
    return true;
  }
  if (raw.startsWith("2001:0:") || raw.startsWith("2001::")) {
    return true;
  }
  if (raw.startsWith("2001:2:") || raw.startsWith("2001:10:") || raw.startsWith("2001:20:")) {
    return true;
  }
  return false;
}

function isBlockedInternalHostname(hostname) {
  const lower = hostname.toLowerCase();
  return (
    lower === "metadata.google.internal" ||
    lower === "metadata.goog" ||
    lower === "metadata.azure.internal" ||
    lower === "metadata" ||
    lower.endsWith(".internal") ||
    lower.endsWith(".local") ||
    lower.endsWith(".localhost")
  );
}

export const ALLOWED_OTLP_INTERNAL_PORTS = Object.freeze(new Set([4318, 4317, 443, 8443]));

/**
 * Validates an OpenTelemetry OTLP/HTTP collector URL with strict SSRF, private-IP,
 * metadata-host, port-allowlist, embedded-credential, and path-traversal guards.
 *
 * - Remote collectors MUST use `https://` and resolve to a non-private, non-internal FQDN.
 * - Loopback (`127.0.0.1`, `localhost`, `[::1]`) requires explicit `allowLoopbackHttp: true`
 *   and restricts ports to standard OTLP collector ports (`4318`, `4317`, `443`, `8443`) unless
 *   explicit ephemeral ports are pinned via `allowedLoopbackPorts`.
 * - In-cluster Kubernetes (`*.svc.cluster.local`) requires explicit `allowClusterLocalHttp: true`
 *   and restricts ports to standard OTLP collector ports (`4318`, `4317`, `443`, `8443`).
 *
 * @param {string} rawUrl
 * @param {{
 *   allowLoopbackHttp?: boolean,
 *   allowClusterLocalHttp?: boolean,
 *   allowedLoopbackPorts?: number[],
 *   signal?: "base" | "traces" | "metrics",
 * }=} options
 * @return {string}
 */
export function validateOtlpEndpoint(rawUrl, options = {}) {
  const allowLoopbackHttp = options?.allowLoopbackHttp === true;
  const allowClusterLocalHttp = options?.allowClusterLocalHttp === true;
  const signal = options?.signal ?? "base";
  const allowedLoopbackPorts = new Set([
    ...ALLOWED_OTLP_INTERNAL_PORTS,
    ...(Array.isArray(options?.allowedLoopbackPorts)
      ? options.allowedLoopbackPorts.filter((p) => Number.isInteger(p) && p >= 1 && p <= 65535)
      : []),
  ]);

  if (
    typeof rawUrl !== "string" ||
    rawUrl.length === 0 ||
    rawUrl.length > MAX_URL_LENGTH ||
    CONTROL_OR_SPACE_RE.test(rawUrl) ||
    rawUrl.includes("\\")
  ) {
    throw new Error("SSRF guard: OTLP endpoint URL is empty, too long, or contains forbidden characters.");
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("SSRF guard: OTLP endpoint URL is not valid URL syntax.");
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== "https:" && protocol !== "http:") {
    throw new Error(`SSRF guard: unsupported OTLP protocol "${protocol}".`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("SSRF guard: OTLP endpoint URL must not contain embedded credentials.");
  }
  if (parsed.search || parsed.hash) {
    throw new Error("SSRF guard: OTLP endpoint URL must not contain query parameters or fragments.");
  }

  if (parsed.port === "0") {
    throw new Error("SSRF guard: OTLP endpoint URL must not specify port 0.");
  }

  // Extract raw path directly from rawUrl (independent of IDN/punycode origin length changes)
  const schemeEnd = rawUrl.indexOf("://");
  const rawPathStart = schemeEnd >= 0 ? rawUrl.indexOf("/", schemeEnd + 3) : -1;
  const rawAfterOrigin = rawPathStart >= 0 ? rawUrl.slice(rawPathStart) : "";
  if (hasPathTraversal(parsed.pathname) || hasPathTraversal(rawAfterOrigin)) {
    throw new Error("SSRF guard: OTLP endpoint URL must not contain path traversal segments.");
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host.endsWith(".") || host.includes("..")) {
    throw new Error(`SSRF guard: malformed OTLP hostname "${host}".`);
  }

  const normalizedBasePath = parsed.pathname
    .replace(/\/+$/, "")
    .replace(/\/v1\/(?:traces|metrics)$/i, "");

  const finalize = () => {
    if (signal === "traces") return `${parsed.origin}${normalizedBasePath}/v1/traces`;
    if (signal === "metrics") return `${parsed.origin}${normalizedBasePath}/v1/metrics`;
    return `${parsed.origin}${normalizedBasePath}`;
  };

  const effectivePort = parsed.port ? Number(parsed.port) : protocol === "https:" ? 443 : 80;

  if (LOOPBACK_HOSTS.has(host)) {
    if (!allowLoopbackHttp) {
      throw new Error("SSRF guard: loopback OTLP endpoint requires explicit allowLoopbackHttp opt-in.");
    }
    if (!allowedLoopbackPorts.has(effectivePort)) {
      throw new Error(
        `SSRF guard: loopback OTLP port ${effectivePort} is not allowlisted (permitted: 4318, 4317, 443, 8443).`
      );
    }
    return finalize();
  }

  if (
    allowClusterLocalHttp &&
    (protocol === "http:" || protocol === "https:") &&
    host.endsWith(".svc.cluster.local") &&
    RFC1123_FQDN_RE.test(host) &&
    !isPrivateOrBlockedIpv4(host) &&
    !isBlockedIpv6(host)
  ) {
    if (!ALLOWED_OTLP_INTERNAL_PORTS.has(effectivePort)) {
      throw new Error(
        `SSRF guard: cluster-local OTLP port ${effectivePort} is not allowlisted (permitted: 4318, 4317, 443, 8443).`
      );
    }
    return finalize();
  }

  if (protocol !== "https:") {
    throw new Error("SSRF guard: non-loopback OTLP collector endpoint must use strict HTTPS.");
  }

  if (
    isPrivateOrBlockedIpv4(host) ||
    isBlockedIpv6(host) ||
    isBlockedInternalHostname(host)
  ) {
    throw new Error(`SSRF guard: blocked private, metadata, or internal OTLP host "${host}".`);
  }

  if (!host.includes(":") && !RFC1123_FQDN_RE.test(host)) {
    throw new Error(`SSRF guard: invalid or single-label internal OTLP hostname "${host}".`);
  }

  return finalize();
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
    // Serialized or escaped JSON secret fields (handles both `"key":"val"` and `\"key\":\"val\"`)
    .replace(
      /(\\?)"((?:http\.request\.header\.)?(?:DOS_API_KEY|dos_api_key|DOS_AGENT_TOKEN|dos_agent_token|OTEL_BACKEND_TOKEN|DD[-_]?API[-_]?KEY|x-api-key|x-dos-legal-signature|api[-_]?key|apikey|authorization|proxy-authorization|signing_secret_once|webhook_secret|secret[-_]?key|secretKey|client_secret|access_token|refresh_token|id_token|secret|token|password|passwd|cookie|set-cookie|private_key))(\1)"\s*:\s*\1"(?:\\.|[^"\\])*\1"/gi,
      (_m, esc, key) => `${esc}"${key}${esc}":${esc}"[REDACTED]${esc}"`
    )
    // Authorization header with any auth scheme (Bearer, Basic, Token, ApiKey, Digest, etc.)
    .replace(
      /\b((?:Proxy-)?Authorization)\s*([:=])\s*(?:Bearer|Basic|Token|ApiKey|Digest|AWS4-HMAC-SHA256|[A-Za-z0-9._-]+)\s+[^\s"',;}\]]+/gi,
      (_m, key, sep) => `${key}${sep}[REDACTED]`
    )
    // Standalone Bearer / Basic schemes
    .replace(/\bBearer\s+[^\s"',;}\]]+/gi, "Bearer [REDACTED]")
    .replace(/\bBasic\s+[A-Za-z0-9+/=_-]{4,}/gi, "Basic [REDACTED]")
    // DOS API keys (`dos_sk_*`), DOS agent tokens (`dos_ag_*`), and webhook secrets (supports base64 chars & underscore prefixes)
    .replace(/(?<![A-Za-z0-9])dos_sk_[A-Za-z0-9_./+=-]{3,}/gi, "dos_sk_[REDACTED]")
    .replace(/(?<![A-Za-z0-9])dos_ag_[A-Za-z0-9_./+=-]{3,}/gi, "dos_ag_[REDACTED]")
    .replace(/(?<![A-Za-z0-9])(?:dos_)?whsec_[A-Za-z0-9_./+=-]{3,}/gi, "[REDACTED_WEBHOOK_SECRET]")
    // Key=value or Key: value inline secret pairs
    .replace(
      /\b((?:http\.request\.header\.)?(?:DOS_API_KEY|DOS_AGENT_TOKEN|OTEL_BACKEND_TOKEN|DD[-_]?API[-_]?KEY|X-Api-Key|x-api-key|X-DOS-Legal-Signature|Authorization|authorization|Proxy-Authorization|signing_secret_once|api[-_]?key|apikey|webhook_secret|client_secret|access_token|refresh_token|id_token|secret[-_]?key|secretKey|secret|password|passwd|cookie|set-cookie|private_key))\s*([:=])\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s"',;}\]]+)/gi,
      (_m, key, sep) => `${key}${sep}[REDACTED]`
    )
    // Vietnamese taxpayer MST (10-digit or 10-3 branch; catches MST-0101234567-001 without touching 12-hex UUID tails)
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[REDACTED_EMAIL]")
    .replace(
      /(?<![0-9a-fA-F])(?:\+84|0)(?:3|5|7|8|9)(?:[\s.-]?\d){8}(?![0-9a-fA-F])/g,
      "[REDACTED_PHONE]"
    )
    .replace(/(?<![0-9a-fA-F])\d{10}(?:-\d{3})?(?![0-9a-fA-F])/g, "[REDACTED_TAX_CODE]");

  for (const secret of literals) {
    out = out.split(secret).join("[REDACTED]");
  }
  return out;
}

/**
 * Deeply redacts `dos_sk_*`, `dos_ag_*`, `Authorization`, `X-Api-Key`, `DD-API-KEY`,
 * `signing_secret_once`, webhook secrets, Bearer/Basic tokens, taxpayer MST PII,
 * and caller-supplied literals from strings, Errors, arrays, and nested objects.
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

const UNREDACTED_SECRET_PATTERNS = [
  /(?<![A-Za-z0-9])dos_sk_(?!\[REDACTED\]|replace_me\b)[A-Za-z0-9_./+=-]{6,}/i,
  /(?<![A-Za-z0-9])dos_ag_(?!\[REDACTED\]|replace_me\b)[A-Za-z0-9_./+=-]{6,}/i,
  /(?<![A-Za-z0-9])(?:dos_)?whsec_(?!\[REDACTED\])[A-Za-z0-9_./+=-]{6,}/i,
  /\bBearer\s+(?!\[REDACTED\]|\$\{env:[A-Z0-9_]+\})[^\s"',;}\]]{6,}/i,
  /\bBasic\s+(?!\[REDACTED\])[A-Za-z0-9+/=_-]{6,}/i,
  /\\?"signing_secret_once\\?"\s*:\s*\\?"(?!\[REDACTED\])[^"\\]{8,}\\?"/i,
  /\b(?:signing_secret_once|X-Api-Key|DD-API-KEY|X-DOS-Legal-Signature)\s*[:=]\s*(?!\[REDACTED\]|\$\{env:[A-Z0-9_]+\})[^\s"',;}\]]{6,}/i,
  /\b(?:Proxy-)?Authorization\s*[:=]\s*(?!\[REDACTED\]|Bearer\s+\[REDACTED\]|Basic\s+\[REDACTED\]|"Bearer\s+\$\{env:)[^\s"',;}\]]{6,}/i,
];

/**
 * Checks whether a serialized telemetry string still contains any unredacted secret pattern
 * or caller-supplied literal secret.
 *
 * @param {string} serialized
 * @param {string[]=} extraSecrets
 * @return {boolean}
 */
export function hasUnredactedSecret(serialized, extraSecrets = []) {
  const text = String(serialized ?? "");
  for (const re of UNREDACTED_SECRET_PATTERNS) {
    if (re.test(text)) return true;
  }
  for (const secret of Array.isArray(extraSecrets) ? extraSecrets : []) {
    if (typeof secret === "string" && secret.trim().length >= 6 && text.includes(secret.trim())) {
      return true;
    }
  }
  return false;
}

export class HttpPayloadTooLargeError extends Error {
  constructor(maxBytes) {
    super(`Request payload exceeded maximum allowed size of ${maxBytes} bytes.`);
    this.name = "HttpPayloadTooLargeError";
    this.status = 413;
  }
}

export class HttpBadRequestError extends Error {
  constructor(message) {
    super(message);
    this.name = "HttpBadRequestError";
    this.status = 400;
  }
}

/**
 * Reads an inbound Node.js HTTP request body with a strict byte cap, throwing
 * `HttpPayloadTooLargeError` (HTTP `413`) as soon as declared `Content-Length` or
 * streamed bytes exceed `maxBodyBytes`.
 *
 * @param {import("node:http").IncomingMessage} req
 * @param {number=} maxBodyBytes
 * @return {Promise<string>}
 */
export function readRequestBodyBounded(req, maxBodyBytes = DEFAULT_MAX_BODY_BYTES) {
  const limit =
    Number.isInteger(maxBodyBytes) && maxBodyBytes > 0 ? maxBodyBytes : DEFAULT_MAX_BODY_BYTES;

  return new Promise((resolveBody, rejectBody) => {
    const rawContentLength = req.headers["content-length"];
    if (rawContentLength !== undefined) {
      const clStr = Array.isArray(rawContentLength) ? rawContentLength[0] : rawContentLength;
      if (!/^\d+$/.test(String(clStr).trim())) {
        rejectBody(new HttpBadRequestError("Invalid Content-Length header."));
        return;
      }
      const declared = Number(clStr);
      if (!Number.isSafeInteger(declared) || declared > limit) {
        rejectBody(new HttpPayloadTooLargeError(limit));
        return;
      }
    }

    const chunks = [];
    let total = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      req.pause();
      rejectBody(err);
    };

    req.on("data", (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > limit) {
        fail(new HttpPayloadTooLargeError(limit));
        return;
      }
      chunks.push(buf);
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolveBody(Buffer.concat(chunks).toString("utf8"));
    });

    req.on("error", (err) => {
      fail(new HttpBadRequestError(`Request stream error: ${err.message}`));
    });

    req.on("close", () => {
      if (!settled && !req.complete) {
        fail(new HttpBadRequestError("Client aborted request stream before completion."));
      }
    });
  });
}

/**
 * Reads an HTTP `Response` body as UTF-8 text with a strict byte cap, canceling
 * the underlying stream immediately if the cap is exceeded.
 *
 * @param {Response} response
 * @param {number=} maxBytes
 * @return {Promise<string>}
 */
export async function readBoundedResponseText(response, maxBytes = DEFAULT_MAX_RESPONSE_BYTES) {
  const limit =
    Number.isInteger(maxBytes) && maxBytes > 0 ? maxBytes : DEFAULT_MAX_RESPONSE_BYTES;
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
 * timeout via `AbortSignal.timeout`, bounded request/response sizes, CRLF header
 * checks, and deep secret redaction.
 *
 * @param {string} url
 * @param {{
 *   method?: string,
 *   headers?: Record<string, string>,
 *   body?: string,
 *   timeoutMs?: number,
 *   maxBodyBytes?: number,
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
  const maxBodyBytes =
    Number.isInteger(options.maxBodyBytes) && options.maxBodyBytes > 0
      ? options.maxBodyBytes
      : DEFAULT_MAX_BODY_BYTES;
  const maxResponseBytes =
    Number.isInteger(options.maxResponseBytes) && options.maxResponseBytes > 0
      ? options.maxResponseBytes
      : DEFAULT_MAX_RESPONSE_BYTES;
  const extraSecrets = Array.isArray(options.extraSecrets) ? options.extraSecrets : [];

  if (options.body !== undefined && Buffer.byteLength(String(options.body), "utf8") > maxBodyBytes) {
    throw new HttpPayloadTooLargeError(maxBodyBytes);
  }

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
    throw new Error(`Outbound OTLP request failed: ${redactSecrets(err, extraSecrets)}`);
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
    throw new Error(`Outbound OTLP response read failed: ${redactSecrets(err, extraSecrets)}`);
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
