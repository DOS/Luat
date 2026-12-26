#!/usr/bin/env node
/**
 * Hardened, zero-dependency Enterprise MCP Gateway for DOS Legal Core MCP
 * (`https://api.dos.ai/mcp/law`, Streamable HTTP MCP 2025-03-26, 22 MCP tools).
 *
 * Pure open thin-edge gateway using Node.js built-ins only (`node:http`,
 * `node:crypto`, `node:fs`, `node:string_decoder`, `node:url`).
 *
 * Security controls:
 * - Outbound upstream URL strictly pinned to `https://api.dos.ai/mcp/law`
 * - Redirect blocking (`redirect: "manual"`, fail-closed on 3xx)
 * - Inbound request & upstream response byte-size caps
 * - Centralized `DOS_API_KEY` / `DOS_API_KEY_FILE` secret management (client Auth stripped)
 * - Optional constant-time inbound `MCP_GATEWAY_AUTH_TOKEN` verification
 * - Secret redaction across all outputs (configured secrets & `dos_sk_*` on success JSON/SSE;
 *   secrets + taxpayer PII on logs, error payloads, healthchecks, and OTLP spans)
 * - W3C `traceparent` correlation + zero-dependency OTLP/HTTP JSON export hook
 *
 * @license Apache-2.0
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { pathToFileURL } from "node:url";

export const GATEWAY_VERSION = "0.55.0";
export const DEFAULT_UPSTREAM_MCP_URL = "https://api.dos.ai/mcp/law";
export const DEFAULT_MCP_PROTOCOL_VERSION = "2025-03-26";
export const EXPECTED_MCP_TOOL_COUNT = 22;
export const DEFAULT_LISTEN_HOST = "127.0.0.1";
export const DEFAULT_LISTEN_PORT = 8080;
export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_OTLP_TIMEOUT_MS = 5_000;
export const DEFAULT_MAX_BODY_BYTES = 1 * 1024 * 1024; // 1 MiB
export const DEFAULT_MAX_RESPONSE_BYTES = 4 * 1024 * 1024; // 4 MiB
export const DEFAULT_SERVICE_NAME = "dos-law-mcp-gateway";
export const USER_AGENT = `dos-law-mcp-gateway/${GATEWAY_VERSION}`;

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en:
    "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — " +
    "always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser " +
    "before making legal, tax, or filing decisions.",
  vi:
    "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế " +
    "tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế " +
    "trước khi quyết định.",
});

const ALLOWED_UPSTREAM_HOST = "api.dos.ai";
const ALLOWED_UPSTREAM_PATH = "/mcp/law";
const LOOPBACK_HOSTS = Object.freeze(new Set(["127.0.0.1", "localhost", "::1", "[::1]"]));
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;
const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const MAX_URL_LENGTH = 2048;
const MAX_SECRET_FILE_BYTES = 4096;
const SAFE_HEADER_VALUE_RE = /^[\x21-\x7E]{1,256}$/;
const SAFE_PRINTABLE_HEADER_RE = /^[\x20-\x7E\t]{1,512}$/;
const SAFE_TOOL_NAME_RE = /^[a-z][a-z0-9_.-]{0,63}$/i;
const SAFE_METHOD_NAME_RE = /^[a-z0-9_./-]{1,64}$/i;
const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const ZERO_TRACE_ID = "0".repeat(32);
const ZERO_SPAN_ID = "0".repeat(16);

const SECURITY_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-DOS-Gateway-Version": GATEWAY_VERSION,
});

// ---------------------------------------------------------------------------
// 1. Secret Redaction & API Key Loading
// ---------------------------------------------------------------------------

/**
 * Redacts ONLY configured literal secrets (`DOS_API_KEY`, `MCP_GATEWAY_AUTH_TOKEN`)
 * and explicit `dos_sk_*` API key prefixes without touching numeric fields, JSON-RPC IDs,
 * JSON syntax, or domain content (e.g., legal citations, VND amounts, timestamps) on
 * successful MCP JSON and SSE responses.
 * @param {unknown} text
 * @param {string[]} [literalSecrets]
 * @returns {string}
 */
export function redactLiteralSecrets(text, literalSecrets = []) {
  let out = String(text ?? "").replace(/\bdos_sk_[A-Za-z0-9_.-]+/gi, "dos_sk_[REDACTED]");

  const literals = Array.from(
    new Set(
      (Array.isArray(literalSecrets) ? literalSecrets : [])
        .map((s) => (typeof s === "string" ? s.trim() : ""))
        .filter((s) => s.length >= 4)
    )
  ).sort((a, b) => b.length - a.length);

  for (const secret of literals) {
    out = out.replaceAll(secret, "[REDACTED]");
  }
  return out;
}

/**
 * Redacts Bearer/Basic tokens, DOS API keys, webhook secrets, taxpayer MST,
 * emails, Vietnamese phone numbers, and any caller-supplied literal secrets.
 * Intended for logs, error payloads, healthchecks, and OTel spans (not raw success bodies).
 * @param {unknown} text
 * @param {string[]} [extraSecrets]
 * @returns {string}
 */
export function redactSecrets(text, extraSecrets = []) {
  let out = String(text ?? "")
    .replace(/\bBearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/\bBasic\s+[A-Za-z0-9+/=]{4,}/gi, "Basic [REDACTED]")
    .replace(/\bdos_sk_[A-Za-z0-9_.-]+/gi, "dos_sk_[REDACTED]")
    .replace(/\b(?:dos_)?whsec_[A-Za-z0-9_.-]+/gi, "[REDACTED_WEBHOOK_SECRET]")
    .replace(
      /\b(api[_-]?key|webhook[_-]?secret|authorization|access[_-]?token|gateway[_-]?auth[_-]?token|secret)\s*[:=]\s*[^\s,;"'{}]+/gi,
      "$1=[REDACTED]"
    )
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[REDACTED_EMAIL]")
    .replace(/(?<![0-9a-fA-F])(?:\+84|0)(?:3|5|7|8|9)(?:[\s.-]?\d){8}(?![0-9a-fA-F])/g, "[REDACTED_PHONE]")
    .replace(/(?<![0-9a-fA-F-])\d{10}(?:-\d{3})?(?![0-9a-fA-F])/g, "[REDACTED_TAX_CODE]");

  return redactLiteralSecrets(out, extraSecrets);
}

function redactUnknown(value, extraSecrets) {
  if (typeof value === "string") {
    return redactSecrets(value, extraSecrets);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactUnknown(item, extraSecrets));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactUnknown(v, extraSecrets);
    }
    return out;
  }
  return value;
}

/**
 * Loads and validates `DOS_API_KEY` from explicit option, environment variable,
 * or mounted secret file (`DOS_API_KEY_FILE`, e.g. Docker Secrets / K8s secret volume).
 * Rejects control characters to prevent HTTP header injection.
 * @param {{ apiKey?: string, apiKeyFile?: string, env?: Record<string, string | undefined> }} [options]
 * @returns {string}
 */
export function loadApiKey({ apiKey, apiKeyFile, env = process.env } = {}) {
  let raw = "";
  if (typeof apiKey === "string" && apiKey.length > 0) {
    raw = apiKey;
  } else if (typeof env.DOS_API_KEY === "string" && env.DOS_API_KEY.length > 0) {
    raw = env.DOS_API_KEY;
  } else {
    const secretPath =
      typeof apiKeyFile === "string" && apiKeyFile.trim()
        ? apiKeyFile.trim()
        : typeof env.DOS_API_KEY_FILE === "string" && env.DOS_API_KEY_FILE.trim()
          ? env.DOS_API_KEY_FILE.trim()
          : "";
    if (secretPath) {
      const stat = statSync(secretPath);
      if (!stat.isFile() || stat.size > MAX_SECRET_FILE_BYTES) {
        throw new Error(
          `DOS_API_KEY_FILE must be a regular file no larger than ${MAX_SECRET_FILE_BYTES} bytes`
        );
      }
      raw = readFileSync(secretPath, "utf8").replace(/(?:\r?\n)+$/, "");
    }
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return "";
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    throw new Error("DOS_API_KEY contains forbidden control characters");
  }
  return trimmed;
}

/**
 * Constant-time Bearer token verification using SHA-256 digests so token length
 * or prefix mismatches cannot leak timing information.
 * @param {string | undefined} authHeader
 * @param {string} expectedToken
 * @returns {boolean}
 */
export function verifyBearerTokenConstantTime(authHeader, expectedToken) {
  if (typeof authHeader !== "string" || typeof expectedToken !== "string" || !expectedToken) {
    return false;
  }
  const match = /^Bearer\s+([^\s]+)$/i.exec(authHeader.trim());
  if (!match) {
    return false;
  }
  const providedHash = createHash("sha256").update(match[1], "utf8").digest();
  const expectedHash = createHash("sha256").update(expectedToken, "utf8").digest();
  return timingSafeEqual(providedHash, expectedHash);
}

// ---------------------------------------------------------------------------
// 2. Strict Outbound URL Allowlist & SSRF Guards
// ---------------------------------------------------------------------------

function parseStrictUrl(rawUrl, label) {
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
  if (trimmed.includes("..") || /%2e%2e/i.test(trimmed) || parsed.pathname.includes("..")) {
    throw new Error(`${label} must not contain path traversal segments`);
  }
  return parsed;
}

function isPrivateOrBlockedIpv4(host) {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = nums;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isBlockedIpv6(hostname) {
  const raw = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!raw.includes(":")) return false;
  if (raw === "::1") return false;
  const firstSegment = raw.split(":")[0];
  if (!firstSegment) return true; // starts with "::" (::, ::ffff:..., etc.)
  const firstHextet = Number.parseInt(firstSegment, 16);
  if (!Number.isFinite(firstHextet) || firstHextet < 0x2000 || firstHextet > 0x3fff) {
    return true;
  }
  if (raw.startsWith("2002:")) return true; // 6to4
  if (raw.startsWith("2001:db8:") || raw === "2001:db8") return true; // documentation
  if (raw.startsWith("2001:0:") || raw.startsWith("2001::")) return true; // Teredo
  return false;
}

function isBlockedMetadataOrInternalHost(hostname) {
  const lower = hostname.toLowerCase().replace(/\.+$/, "");
  return (
    lower === "metadata.google.internal" ||
    lower === "metadata" ||
    lower.endsWith(".internal") ||
    lower.endsWith(".local") ||
    lower.endsWith(".localhost")
  );
}

/**
 * Validates and pins the upstream DOS Legal Core MCP endpoint.
 * Production strictly allows ONLY `https://api.dos.ai/mcp/law`.
 * Loopback (`http://127.0.0.1:<port>/mcp/law`, `localhost`, `[::1]`) is permitted
 * exclusively when `allowLoopback: true` is passed programmatically (for offline tests).
 * @param {string} [rawUrl]
 * @param {{ allowLoopback?: boolean }} [options]
 * @returns {string}
 */
export function validateUpstreamMcpUrl(
  rawUrl = DEFAULT_UPSTREAM_MCP_URL,
  { allowLoopback = false } = {}
) {
  const parsed = parseStrictUrl(rawUrl, "DOS_MCP_UPSTREAM_URL");
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  const cleanPath = parsed.pathname.replace(/\/+$/, "");

  if (parsed.protocol === "https:" && host === ALLOWED_UPSTREAM_HOST) {
    if (parsed.port && parsed.port !== "443") {
      throw new Error("DOS_MCP_UPSTREAM_URL must use standard HTTPS port 443");
    }
    if (cleanPath !== ALLOWED_UPSTREAM_PATH) {
      throw new Error(`DOS_MCP_UPSTREAM_URL path must be ${ALLOWED_UPSTREAM_PATH}`);
    }
    return `https://${ALLOWED_UPSTREAM_HOST}${ALLOWED_UPSTREAM_PATH}`;
  }

  if (
    allowLoopback &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    LOOPBACK_HOSTS.has(host)
  ) {
    if (cleanPath !== ALLOWED_UPSTREAM_PATH) {
      throw new Error(`Loopback DOS_MCP_UPSTREAM_URL path must be ${ALLOWED_UPSTREAM_PATH}`);
    }
    return `${parsed.origin}${ALLOWED_UPSTREAM_PATH}`;
  }

  throw new Error(
    `SSRF guard: DOS_MCP_UPSTREAM_URL "${host}" (${parsed.protocol}) is not allowlisted; only ${DEFAULT_UPSTREAM_MCP_URL} is permitted`
  );
}

/**
 * Validates an optional OpenTelemetry OTLP/HTTP JSON collector endpoint (`POST /v1/traces`).
 * Blocks cloud metadata IPs, private RFC1918/IPv6 ranges, embedded credentials, and non-HTTPS remote URLs.
 * Allows loopback `http://127.0.0.1` / `localhost` / `[::1]` by default for sidecar collectors,
 * and allows `http://*.svc.cluster.local` only when `allowClusterLocalHttp: true`.
 * @param {string | undefined | null} rawUrl
 * @param {{ allowLoopbackHttp?: boolean, allowClusterLocalHttp?: boolean }} [options]
 * @returns {string | null}
 */
export function validateOtlpEndpoint(
  rawUrl,
  { allowLoopbackHttp = true, allowClusterLocalHttp = false } = {}
) {
  if (rawUrl === undefined || rawUrl === null || String(rawUrl).trim() === "") {
    return null;
  }
  const parsed = parseStrictUrl(String(rawUrl), "OTEL_EXPORTER_OTLP_ENDPOINT");
  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== "https:" && protocol !== "http:") {
    throw new Error(`SSRF guard: unsupported OTLP protocol "${protocol}"`);
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  const tracesPath = cleanPath.endsWith("/v1/traces") ? cleanPath : `${cleanPath}/v1/traces`;

  if (LOOPBACK_HOSTS.has(host)) {
    if (protocol === "http:" && !allowLoopbackHttp) {
      throw new Error("SSRF guard: OTLP HTTP loopback is disabled");
    }
    return `${parsed.origin}${tracesPath}`;
  }

  if (
    allowClusterLocalHttp &&
    protocol === "http:" &&
    host.endsWith(".svc.cluster.local") &&
    !isPrivateOrBlockedIpv4(host) &&
    !isBlockedIpv6(host)
  ) {
    return `${parsed.origin}${tracesPath}`;
  }

  if (protocol !== "https:") {
    throw new Error("SSRF guard: non-loopback OTLP collector endpoint must use HTTPS");
  }

  if (
    isPrivateOrBlockedIpv4(host) ||
    isBlockedIpv6(host) ||
    isBlockedMetadataOrInternalHost(host)
  ) {
    throw new Error(`SSRF guard: blocked private or internal OTLP host "${host}"`);
  }

  return `${parsed.origin}${tracesPath}`;
}

// ---------------------------------------------------------------------------
// 3. W3C Trace Context & Zero-Dependency OTLP/HTTP JSON Export Hook
// ---------------------------------------------------------------------------

function generateHexId(byteLen, zeroValue) {
  for (let i = 0; i < 5; i += 1) {
    const id = randomBytes(byteLen).toString("hex");
    if (id !== zeroValue) return id;
  }
  return `${"0".repeat(byteLen * 2 - 1)}1`;
}

export function parseTraceparent(header) {
  if (typeof header !== "string") return null;
  const match = TRACEPARENT_RE.exec(header.trim());
  if (!match) return null;
  const [, traceId, spanId, traceFlags] = match;
  if (traceId === ZERO_TRACE_ID || spanId === ZERO_SPAN_ID) return null;
  return { version: "00", traceId, spanId, traceFlags };
}

export function createSpanContext(parentHeader) {
  const parent = parseTraceparent(parentHeader);
  const traceId = parent ? parent.traceId : generateHexId(16, ZERO_TRACE_ID);
  const parentSpanId = parent ? parent.spanId : undefined;
  const spanId = generateHexId(8, ZERO_SPAN_ID);
  const traceFlags = parent ? parent.traceFlags : "01";
  return {
    traceId,
    spanId,
    parentSpanId,
    traceFlags,
    traceparent: `00-${traceId}-${spanId}-${traceFlags}`,
  };
}

function toOtlpAttribute(key, value) {
  if (typeof value === "boolean") {
    return { key, value: { boolValue: value } };
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return Number.isInteger(value)
      ? { key, value: { intValue: String(value) } }
      : { key, value: { doubleValue: value } };
  }
  return { key, value: { stringValue: String(value) } };
}

function buildOtlpTracePayload({
  serviceName,
  spanCtx,
  spanName,
  startTimeUnixNano,
  endTimeUnixNano,
  statusCode,
  attributes,
}) {
  const otlpAttrs = [];
  for (const [key, val] of Object.entries(attributes)) {
    if (val === undefined || val === null || val === "") continue;
    otlpAttrs.push(toOtlpAttribute(key, val));
  }

  const span = {
    traceId: spanCtx.traceId,
    spanId: spanCtx.spanId,
    name: spanName,
    kind: 2, // SPAN_KIND_SERVER
    startTimeUnixNano: String(startTimeUnixNano),
    endTimeUnixNano: String(endTimeUnixNano),
    attributes: otlpAttrs,
    status: { code: statusCode >= 500 || statusCode === 0 ? 2 : 1 },
  };
  if (spanCtx.parentSpanId) {
    span.parentSpanId = spanCtx.parentSpanId;
  }

  return {
    resourceSpans: [
      {
        resource: {
          attributes: [
            toOtlpAttribute("service.name", serviceName),
            toOtlpAttribute("service.version", GATEWAY_VERSION),
          ],
        },
        scopeSpans: [
          {
            scope: {
              name: "@dos.ai/law-mcp-gateway",
              version: GATEWAY_VERSION,
            },
            spans: [span],
          },
        ],
      },
    ],
  };
}

async function exportOtlpSpan({
  otlpTracesUrl,
  payload,
  fetchImpl,
  timeoutMs,
  secretsToRedact,
  onLog,
}) {
  if (!otlpTracesUrl) return;
  try {
    const res = await fetchImpl(otlpTracesUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
      },
      body: JSON.stringify(payload),
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel?.().catch(() => {});
      onLog("warn", {
        event: "otel_export_blocked",
        reason: `OTLP redirect (${res.status}) rejected`,
      });
      return;
    }
    await res.body?.cancel?.().catch(() => {});
    if (!res.ok) {
      onLog("warn", {
        event: "otel_export_failed",
        http_status: res.status,
      });
    }
  } catch (err) {
    onLog("warn", {
      event: "otel_export_error",
      error: redactSecrets(err?.message || String(err), secretsToRedact),
    });
  }
}

// ---------------------------------------------------------------------------
// 4. HTTP Body & JSON-RPC Helpers
// ---------------------------------------------------------------------------

class HttpRequestError extends Error {
  constructor(status, message, jsonRpcCode = null, jsonRpcId = null) {
    super(message);
    this.status = status;
    this.jsonRpcCode = jsonRpcCode;
    this.jsonRpcId = jsonRpcId;
  }
}

class ResponseTooLargeError extends Error {
  constructor(maxBytes) {
    super(`Upstream response exceeded maximum allowed size of ${maxBytes} bytes`);
    this.name = "ResponseTooLargeError";
  }
}

const MAX_JSONRPC_BATCH_SIZE = 50;

function parseAllowedOrigins(rawOrigins) {
  const allowed = new Set();
  const entries = Array.isArray(rawOrigins)
    ? rawOrigins
    : typeof rawOrigins === "string"
      ? rawOrigins.split(",")
      : [];
  for (const entry of entries) {
    const trimmed = String(entry ?? "").trim();
    if (!trimmed) continue;
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error(`Invalid origin in MCP_ALLOWED_ORIGINS: ${JSON.stringify(trimmed)}`);
    }
    if (
      (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
      parsed.origin !== trimmed.replace(/\/+$/, "")
    ) {
      throw new Error(`MCP_ALLOWED_ORIGINS entries must be exact http(s) origins: ${JSON.stringify(trimmed)}`);
    }
    allowed.add(parsed.origin.toLowerCase());
  }
  return allowed;
}

function isExactJsonContentType(rawContentType) {
  if (typeof rawContentType !== "string") return false;
  const mediaType = rawContentType.split(";")[0].trim().toLowerCase();
  return mediaType === "application/json";
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePositiveInt(raw, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const num = Number(raw);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new Error(`Expected integer in [${min}, ${max}], got ${JSON.stringify(raw)}`);
  }
  return num;
}

function readRequestBodyBounded(req, maxBodyBytes) {
  return new Promise((resolveBody, rejectBody) => {
    const rawContentLength = req.headers["content-length"];
    if (rawContentLength !== undefined) {
      const clStr = Array.isArray(rawContentLength) ? rawContentLength[0] : rawContentLength;
      if (!/^\d+$/.test(String(clStr).trim())) {
        rejectBody(new HttpRequestError(400, "Invalid Content-Length header", -32600, null));
        return;
      }
      const declared = Number(clStr);
      if (!Number.isSafeInteger(declared) || declared > maxBodyBytes) {
        rejectBody(
          new HttpRequestError(
            413,
            `Request payload exceeds maximum allowed size of ${maxBodyBytes} bytes`,
            -32600,
            null
          )
        );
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
      if (total > maxBodyBytes) {
        fail(
          new HttpRequestError(
            413,
            `Request payload exceeds maximum allowed size of ${maxBodyBytes} bytes`,
            -32600,
            null
          )
        );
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
      fail(new HttpRequestError(400, `Request stream error: ${err.message}`, -32600, null));
    });
  });
}

async function readBoundedResponseText(response, maxBytes) {
  const rawContentLength = response.headers.get("content-length");
  if (rawContentLength && /^\d+$/.test(rawContentLength.trim())) {
    const declared = Number(rawContentLength.trim());
    if (Number.isSafeInteger(declared) && declared > maxBytes) {
      await response.body?.cancel?.().catch(() => {});
      throw new ResponseTooLargeError(maxBytes);
    }
  }

  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new ResponseTooLargeError(maxBytes);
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
        throw new ResponseTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(
    chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))
  ).toString("utf8");
}

function validateSingleJsonRpcMessage(msg) {
  if (!isPlainObject(msg)) {
    throw new HttpRequestError(
      400,
      "Invalid Request: each JSON-RPC 2.0 message must be an object",
      -32600,
      null
    );
  }

  if (msg.jsonrpc !== "2.0") {
    throw new HttpRequestError(
      400,
      'Invalid Request: "jsonrpc" must be "2.0"',
      -32600,
      null
    );
  }

  const hasOwnId = Object.prototype.hasOwnProperty.call(msg, "id");
  const rawId = hasOwnId ? msg.id : undefined;
  const validId =
    rawId === undefined ||
    rawId === null ||
    typeof rawId === "string" ||
    (typeof rawId === "number" && Number.isFinite(rawId));
  if (!validId) {
    throw new HttpRequestError(
      400,
      "Invalid Request: id must be string, finite number, or null",
      -32600,
      null
    );
  }

  const hasMethod = typeof msg.method === "string" && msg.method.length > 0;
  const isClientResponse =
    hasOwnId &&
    rawId !== undefined &&
    (Object.prototype.hasOwnProperty.call(msg, "result") ||
      Object.prototype.hasOwnProperty.call(msg, "error"));

  if (!hasMethod && !isClientResponse) {
    throw new HttpRequestError(
      400,
      "Invalid Request: missing non-empty method",
      -32600,
      hasOwnId ? rawId : null
    );
  }

  const safeMethod =
    hasMethod && SAFE_METHOD_NAME_RE.test(msg.method) ? msg.method : "client_response";
  const rawTool =
    safeMethod === "tools/call" && isPlainObject(msg.params) ? msg.params.name : undefined;
  const safeTool =
    typeof rawTool === "string" && SAFE_TOOL_NAME_RE.test(rawTool) ? rawTool : undefined;

  return {
    requestId: hasOwnId && rawId !== undefined ? rawId : null,
    hasRequestId: hasOwnId && rawId !== undefined,
    mcpMethod: safeMethod,
    mcpTool: safeTool,
  };
}

function validateJsonRpcPayload(rawBody) {
  if (!rawBody.trim()) {
    throw new HttpRequestError(400, "Empty JSON-RPC request body", -32700, null);
  }
  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new HttpRequestError(400, "Parse error: invalid JSON payload", -32700, null);
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      throw new HttpRequestError(
        400,
        "Invalid Request: JSON-RPC batch array must not be empty",
        -32600,
        null
      );
    }
    if (parsed.length > MAX_JSONRPC_BATCH_SIZE) {
      throw new HttpRequestError(
        400,
        `Invalid Request: JSON-RPC batch exceeds maximum of ${MAX_JSONRPC_BATCH_SIZE} items`,
        -32600,
        null
      );
    }
    const items = parsed.map(validateSingleJsonRpcMessage);
    const requestIds = items.filter((i) => i.hasRequestId).map((i) => i.requestId);
    return {
      parsed,
      requestId: requestIds.length === 1 ? requestIds[0] : null,
      requestIds,
      hasRequestId: requestIds.length > 0,
      mcpMethod: items.length === 1 ? items[0].mcpMethod : "batch",
      mcpTool: items.length === 1 ? items[0].mcpTool : undefined,
    };
  }

  if (!isPlainObject(parsed)) {
    throw new HttpRequestError(
      400,
      "Invalid Request: expected a JSON-RPC 2.0 object or batch array",
      -32600,
      null
    );
  }

  const single = validateSingleJsonRpcMessage(parsed);
  return {
    parsed,
    ...single,
    requestIds: single.hasRequestId ? [single.requestId] : [],
  };
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body, "utf8"),
    ...extraHeaders,
  });
  res.end(body);
}

function sendJsonRpcError(res, status, id, code, message, extraHeaders = {}) {
  sendJson(
    res,
    status,
    {
      jsonrpc: "2.0",
      id: id ?? null,
      error: {
        code,
        message,
      },
    },
    extraHeaders
  );
}

function pickSafeHeader(rawHeader) {
  if (typeof rawHeader !== "string") return undefined;
  const trimmed = rawHeader.trim();
  return SAFE_HEADER_VALUE_RE.test(trimmed) ? trimmed : undefined;
}

function pickSafePrintableHeader(rawHeader) {
  if (typeof rawHeader !== "string") return undefined;
  const trimmed = rawHeader.trim();
  return SAFE_PRINTABLE_HEADER_RE.test(trimmed) ? trimmed : undefined;
}

function extractAnsweredIdsFromSseEvent(eventBlock) {
  const dataLines = [];
  for (const rawLine of eventBlock.split(/\r?\n/)) {
    if (rawLine.startsWith("data:")) {
      const val = rawLine.slice(5);
      dataLines.push(val.startsWith(" ") ? val.slice(1) : val);
    }
  }
  if (dataLines.length === 0) return [];
  try {
    const parsed = JSON.parse(dataLines.join("\n"));
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const ids = [];
    for (const item of items) {
      if (
        isPlainObject(item) &&
        Object.prototype.hasOwnProperty.call(item, "id") &&
        !Object.prototype.hasOwnProperty.call(item, "method") &&
        (Object.prototype.hasOwnProperty.call(item, "result") ||
          Object.prototype.hasOwnProperty.call(item, "error"))
      ) {
        ids.push(item.id);
      }
    }
    return ids;
  } catch {
    return [];
  }
}

function writeSseJsonRpcErrors(res, unansweredIds, code, message) {
  if (res.destroyed || res.writableEnded) return;
  for (const id of unansweredIds) {
    res.write(
      `event: message\ndata: ${JSON.stringify({
        jsonrpc: "2.0",
        id,
        error: { code, message },
      })}\n\n`
    );
  }
}

// ---------------------------------------------------------------------------
// 5. Hardened Enterprise MCP Gateway Server Factory
// ---------------------------------------------------------------------------

/**
 * Creates a hardened, zero-dependency HTTP/MCP gateway server.
 *
 * @param {object} [options]
 * @param {string} [options.apiKey] DOS API key (falls back to `DOS_API_KEY` / `DOS_API_KEY_FILE`)
 * @param {string} [options.apiKeyFile] Optional secret file path
 * @param {boolean} [options.requireApiKey] Fail-fast if API key is missing (default: `true`)
 * @param {string} [options.upstreamUrl] Pinned upstream URL (default: `https://api.dos.ai/mcp/law`)
 * @param {boolean} [options.allowLoopbackUpstream] Test-only flag permitting loopback `/mcp/law`
 * @param {string} [options.gatewayAuthToken] Optional internal bearer token for inbound clients
 * @param {string} [options.protocolVersion] Default MCP protocol version (`2025-03-26`)
 * @param {number} [options.timeoutMs] Upstream timeout in milliseconds (default: 30000)
 * @param {number} [options.maxBodyBytes] Max inbound request size in bytes (default: 1 MiB)
 * @param {number} [options.maxResponseBytes] Max upstream response size in bytes (default: 4 MiB)
 * @param {string | null} [options.otlpEndpoint] Optional OTLP/HTTP collector base URL
 * @param {boolean} [options.allowClusterLocalOtlpHttp] Permit `http://*.svc.cluster.local` OTLP collector
 * @param {number} [options.otlpTimeoutMs] OTLP export timeout in ms (default: 5000)
 * @param {string} [options.serviceName] OTel `service.name` (default: `dos-law-mcp-gateway`)
 * @param {typeof globalThis.fetch} [options.fetchImpl] Injectable Fetch implementation
 * @param {(level: string, record: Record<string, unknown>) => void} [options.logger] Structured logger
 * @param {Record<string, string | undefined>} [options.env] Environment map (default: `process.env`)
 */
export function createGatewayServer(options = {}) {
  const env = options.env ?? process.env;
  const requireApiKey = options.requireApiKey ?? true;

  const apiKey = loadApiKey({
    apiKey: options.apiKey,
    apiKeyFile: options.apiKeyFile,
    env,
  });
  if (requireApiKey && !apiKey) {
    throw new Error(
      "Missing DOS_API_KEY (or DOS_API_KEY_FILE). Refusing to start gateway without upstream credentials."
    );
  }

  const rawGatewayToken =
    options.gatewayAuthToken !== undefined
      ? options.gatewayAuthToken
      : (env.MCP_GATEWAY_AUTH_TOKEN ?? "");
  const gatewayAuthToken = String(rawGatewayToken).trim();
  if (gatewayAuthToken && CONTROL_CHAR_RE.test(gatewayAuthToken)) {
    throw new Error("MCP_GATEWAY_AUTH_TOKEN contains forbidden control characters");
  }

  const upstreamUrl = validateUpstreamMcpUrl(
    options.upstreamUrl ?? env.DOS_MCP_UPSTREAM_URL ?? DEFAULT_UPSTREAM_MCP_URL,
    { allowLoopback: options.allowLoopbackUpstream === true }
  );
  const upstreamHost = new URL(upstreamUrl).hostname;

  const allowClusterLocalOtlpHttp =
    options.allowClusterLocalOtlpHttp === true ||
    String(env.OTEL_ALLOW_INSECURE_CLUSTER_HTTP ?? "").toLowerCase() === "true";

  const allowedOrigins = parseAllowedOrigins(
    options.allowedOrigins !== undefined ? options.allowedOrigins : env.MCP_ALLOWED_ORIGINS
  );

  const otlpTracesUrl = validateOtlpEndpoint(
    options.otlpEndpoint !== undefined ? options.otlpEndpoint : env.OTEL_EXPORTER_OTLP_ENDPOINT,
    { allowLoopbackHttp: true, allowClusterLocalHttp: allowClusterLocalOtlpHttp }
  );

  const protocolVersion =
    pickSafeHeader(options.protocolVersion ?? env.MCP_PROTOCOL_VERSION) ??
    DEFAULT_MCP_PROTOCOL_VERSION;
  const timeoutMs = parsePositiveInt(
    options.timeoutMs ?? env.MCP_UPSTREAM_TIMEOUT_MS,
    DEFAULT_TIMEOUT_MS,
    { min: 100, max: 300_000 }
  );
  const otlpTimeoutMs = parsePositiveInt(
    options.otlpTimeoutMs,
    DEFAULT_OTLP_TIMEOUT_MS,
    { min: 100, max: 30_000 }
  );
  const maxBodyBytes = parsePositiveInt(
    options.maxBodyBytes ?? env.MCP_MAX_BODY_BYTES,
    DEFAULT_MAX_BODY_BYTES,
    { min: 128, max: 16 * 1024 * 1024 }
  );
  const maxResponseBytes = parsePositiveInt(
    options.maxResponseBytes ?? env.MCP_MAX_RESPONSE_BYTES,
    DEFAULT_MAX_RESPONSE_BYTES,
    { min: 128, max: 32 * 1024 * 1024 }
  );
  const serviceName =
    String(options.serviceName ?? env.OTEL_SERVICE_NAME ?? DEFAULT_SERVICE_NAME).trim() ||
    DEFAULT_SERVICE_NAME;

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch API is unavailable (requires Node.js >= 22)");
  }

  const secretsToRedact = [apiKey, gatewayAuthToken].filter(Boolean);
  const startedAtMs = Date.now();
  const pendingExports = new Set();

  const onLog =
    options.logger ??
    ((level, record) => {
      const { trace_id, span_id, ...rest } = record ?? {};
      const safeRecord = {
        timestamp: new Date().toISOString(),
        level,
        service: serviceName,
        ...redactUnknown(rest, secretsToRedact),
        ...(typeof trace_id === "string" ? { trace_id } : {}),
        ...(typeof span_id === "string" ? { span_id } : {}),
      };
      const line = `${JSON.stringify(safeRecord)}\n`;
      if (level === "error" || level === "warn") {
        process.stderr.write(line);
      } else {
        process.stdout.write(line);
      }
    });

  const enqueueOtlpExport = (exportInput) => {
    if (!otlpTracesUrl) return;
    const payload = buildOtlpTracePayload({ serviceName, ...exportInput });
    const promise = exportOtlpSpan({
      otlpTracesUrl,
      payload,
      fetchImpl,
      timeoutMs: otlpTimeoutMs,
      secretsToRedact,
      onLog,
    }).finally(() => {
      pendingExports.delete(promise);
    });
    pendingExports.add(promise);
  };

  const handleRequest = async (req, res) => {
    let pathname = "/";
    try {
      pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    } catch {
      sendJson(res, 400, { error: "malformed_request_url" });
      return;
    }

    const method = (req.method || "GET").toUpperCase();

    // 1. Liveness probe (/healthz) — zero secrets exposed
    if (pathname === "/healthz") {
      if (method !== "GET") {
        sendJson(res, 405, { error: "method_not_allowed" }, { Allow: "GET" });
        return;
      }
      sendJson(res, 200, {
        status: "ok",
        service: serviceName,
        version: GATEWAY_VERSION,
        uptime_seconds: Math.floor((Date.now() - startedAtMs) / 1000),
        upstream_host: upstreamHost,
        protocol_version: protocolVersion,
        mcp_tools: EXPECTED_MCP_TOOL_COUNT,
        otel_enabled: Boolean(otlpTracesUrl),
      });
      return;
    }

    // 2. Readiness probe (/readyz) — zero secrets exposed
    if (pathname === "/readyz") {
      if (method !== "GET") {
        sendJson(res, 405, { error: "method_not_allowed" }, { Allow: "GET" });
        return;
      }
      const configured = Boolean(apiKey);
      sendJson(res, configured ? 200 : 503, {
        status: configured ? "ready" : "not_ready",
        configured,
        upstream: upstreamUrl,
        protocol_version: protocolVersion,
        mcp_tools: EXPECTED_MCP_TOOL_COUNT,
      });
      return;
    }

    // 3. Streamable HTTP MCP gateway routes (/mcp and /mcp/law)
    if (pathname !== "/mcp" && pathname !== "/mcp/law") {
      sendJson(res, 404, { error: "not_found" });
      return;
    }

    if (method !== "POST" && method !== "DELETE") {
      sendJson(res, 405, { error: "method_not_allowed" }, { Allow: "POST, DELETE" });
      return;
    }

    // MCP 2025-03-26 DNS rebinding / CSRF Origin validation:
    // Non-browser MCP clients omit Origin; any browser-sent Origin must be explicitly allowlisted.
    const rawOrigin = Array.isArray(req.headers.origin)
      ? req.headers.origin[0]
      : req.headers.origin;
    if (rawOrigin !== undefined) {
      const normalizedOrigin = String(rawOrigin).trim().toLowerCase().replace(/\/+$/, "");
      if (!normalizedOrigin || !allowedOrigins.has(normalizedOrigin)) {
        sendJsonRpcError(
          res,
          403,
          null,
          -32003,
          "Forbidden: Origin header is not allowlisted"
        );
        return;
      }
    }

    // Optional inbound client bearer token verification (constant-time)
    if (gatewayAuthToken) {
      const inboundAuth = Array.isArray(req.headers.authorization)
        ? req.headers.authorization[0]
        : req.headers.authorization;
      if (!verifyBearerTokenConstantTime(inboundAuth, gatewayAuthToken)) {
        sendJsonRpcError(
          res,
          401,
          null,
          -32001,
          "Unauthorized: valid gateway bearer token required",
          { "WWW-Authenticate": 'Bearer realm="dos-law-mcp-gateway"' }
        );
        return;
      }
    }

    if (!apiKey) {
      sendJsonRpcError(res, 503, null, -32603, "Gateway upstream credentials are not configured");
      return;
    }

    const spanStartNs = BigInt(Date.now()) * 1_000_000n;
    const hrStart = process.hrtime.bigint();
    const incomingTraceparent = Array.isArray(req.headers.traceparent)
      ? req.headers.traceparent[0]
      : req.headers.traceparent;
    const spanCtx = createSpanContext(incomingTraceparent);

    let jsonRpcMeta = {
      parsed: undefined,
      requestId: null,
      requestIds: [],
      hasRequestId: false,
      mcpMethod: method === "DELETE" ? "session/delete" : "unknown",
      mcpTool: undefined,
    };

    if (method === "POST") {
      const rawContentType = Array.isArray(req.headers["content-type"])
        ? req.headers["content-type"][0]
        : (req.headers["content-type"] ?? "");
      if (!isExactJsonContentType(rawContentType)) {
        sendJsonRpcError(
          res,
          415,
          null,
          -32600,
          "Unsupported Media Type: Content-Type must be application/json",
          { traceparent: spanCtx.traceparent }
        );
        return;
      }

      let rawBody;
      try {
        rawBody = await readRequestBodyBounded(req, maxBodyBytes);
        jsonRpcMeta = validateJsonRpcPayload(rawBody);
      } catch (err) {
        const status = err instanceof HttpRequestError ? err.status : 400;
        const code = err instanceof HttpRequestError && err.jsonRpcCode ? err.jsonRpcCode : -32600;
        const id = err instanceof HttpRequestError ? err.jsonRpcId : null;
        const extra = { traceparent: spanCtx.traceparent };
        if (status === 413) {
          extra.Connection = "close";
        }
        sendJsonRpcError(
          res,
          status,
          id,
          code,
          redactSecrets(err?.message || "Invalid request", secretsToRedact),
          extra
        );
        return;
      }
    }

    // Build strictly allowlisted upstream headers (client Authorization / Cookie stripped)
    const upstreamHeaders = {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version":
        pickSafeHeader(
          Array.isArray(req.headers["mcp-protocol-version"])
            ? req.headers["mcp-protocol-version"][0]
            : req.headers["mcp-protocol-version"]
        ) ?? protocolVersion,
      "User-Agent": USER_AGENT,
      traceparent: spanCtx.traceparent,
    };
    if (method === "POST") {
      upstreamHeaders["Content-Type"] = "application/json";
    }

    const clientSessionId = pickSafeHeader(
      Array.isArray(req.headers["mcp-session-id"])
        ? req.headers["mcp-session-id"][0]
        : req.headers["mcp-session-id"]
    );
    if (clientSessionId) {
      upstreamHeaders["Mcp-Session-Id"] = clientSessionId;
    }

    const clientTracestate = pickSafePrintableHeader(
      Array.isArray(req.headers.tracestate)
        ? req.headers.tracestate[0]
        : req.headers.tracestate
    );
    if (clientTracestate) {
      upstreamHeaders.tracestate = redactSecrets(clientTracestate, secretsToRedact);
    }

    const controller = new AbortController();
    let timedOut = false;
    let clientAborted = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const onClientClose = () => {
      if (!res.writableEnded) {
        clientAborted = true;
        controller.abort();
      }
    };
    res.on("close", onClientClose);

    let finalStatus = 502;
    let errorType;
    const unansweredIds = new Map(
      jsonRpcMeta.requestIds.map((id) => [JSON.stringify(id), id])
    );

    try {
      const upstreamRes = await fetchImpl(upstreamUrl, {
        method,
        headers: upstreamHeaders,
        body: method === "POST" ? JSON.stringify(jsonRpcMeta.parsed) : undefined,
        redirect: "manual",
        signal: controller.signal,
      });

      // Fail-closed on all 3xx redirects so DOS_API_KEY is never forwarded off-origin
      if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
        await upstreamRes.body?.cancel?.().catch(() => {});
        finalStatus = 502;
        errorType = "upstream_redirect_blocked";
        sendJsonRpcError(
          res,
          502,
          jsonRpcMeta.requestId,
          -32603,
          `Upstream redirect (${upstreamRes.status}) blocked by gateway security policy`,
          { traceparent: spanCtx.traceparent }
        );
        return;
      }

      const forwardHeaders = {
        ...SECURITY_HEADERS,
        traceparent: spanCtx.traceparent,
      };
      for (const h of [
        "mcp-session-id",
        "mcp-protocol-version",
        "x-request-id",
        "x-ratelimit-limit",
        "x-ratelimit-remaining",
        "x-ratelimit-reset",
      ]) {
        const val = pickSafeHeader(upstreamRes.headers.get(h) ?? undefined);
        if (val) {
          forwardHeaders[h] = val;
        }
      }
      const retryAfter = pickSafePrintableHeader(upstreamRes.headers.get("retry-after") ?? undefined);
      if (retryAfter) {
        forwardHeaders["retry-after"] = retryAfter;
      }

      // 202 / 204 notifications or session termination
      if (upstreamRes.status === 202 || upstreamRes.status === 204) {
        await upstreamRes.body?.cancel?.().catch(() => {});
        finalStatus = upstreamRes.status;
        res.writeHead(upstreamRes.status, forwardHeaders);
        res.end();
        return;
      }

      const upstreamContentType = (upstreamRes.headers.get("content-type") ?? "").toLowerCase();

      // Streamable HTTP SSE passthrough with whole-event buffering, literal-secret redaction & byte cap
      if (upstreamContentType.includes("text/event-stream") && upstreamRes.body) {
        finalStatus = upstreamRes.status;
        res.writeHead(upstreamRes.status, {
          ...forwardHeaders,
          "Content-Type": "text/event-stream; charset=utf-8",
        });

        const reader = upstreamRes.body.getReader();
        const decoder = new StringDecoder("utf8");
        let totalBytes = 0;
        let eventBuf = "";
        const flushCompleteEvents = () => {
          while (true) {
            const match = /\r?\n\r?\n/.exec(eventBuf);
            if (!match) break;
            const completeEvent = eventBuf.slice(0, match.index);
            eventBuf = eventBuf.slice(match.index + match[0].length);
            if (!completeEvent.trim()) continue;
            for (const answeredId of extractAnsweredIdsFromSseEvent(completeEvent)) {
              unansweredIds.delete(JSON.stringify(answeredId));
            }
            if (!res.destroyed && !res.writableEnded) {
              res.write(`${redactLiteralSecrets(completeEvent, secretsToRedact)}\n\n`);
            }
          }
        };

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            totalBytes += value.byteLength;
            if (totalBytes > maxResponseBytes) {
              errorType = "upstream_stream_too_large";
              eventBuf = ""; // discard incomplete trailing event so injected error stays valid SSE
              await reader.cancel().catch(() => {});
              writeSseJsonRpcErrors(
                res,
                Array.from(unansweredIds.values()),
                -32603,
                `Upstream SSE stream exceeded maximum size of ${maxResponseBytes} bytes`
              );
              break;
            }
            eventBuf += decoder.write(Buffer.from(value));
            flushCompleteEvents();
          }
          if (errorType !== "upstream_stream_too_large") {
            eventBuf += decoder.end();
            flushCompleteEvents();
            const trailing = eventBuf.trim();
            if (trailing && !res.destroyed && !res.writableEnded) {
              for (const answeredId of extractAnsweredIdsFromSseEvent(trailing)) {
                unansweredIds.delete(JSON.stringify(answeredId));
              }
              res.write(`${redactLiteralSecrets(trailing, secretsToRedact)}\n\n`);
            }
          }
        } finally {
          reader.releaseLock();
        }
        if (!res.destroyed && !res.writableEnded) {
          res.end();
        }
        return;
      }

      // Bounded JSON / text response handling
      let rawText;
      try {
        rawText = await readBoundedResponseText(upstreamRes, maxResponseBytes);
      } catch (err) {
        if (err instanceof ResponseTooLargeError) {
          finalStatus = 502;
          errorType = "upstream_response_too_large";
          sendJsonRpcError(
            res,
            502,
            jsonRpcMeta.requestId,
            -32603,
            redactSecrets(err.message, secretsToRedact),
            { traceparent: spanCtx.traceparent }
          );
          return;
        }
        throw err;
      }

      finalStatus = upstreamRes.status;
      if (!rawText.trim()) {
        res.writeHead(upstreamRes.status, forwardHeaders);
        res.end();
        return;
      }

      let safeOutText;
      let outContentType = "application/json; charset=utf-8";
      try {
        const parsedRes = JSON.parse(rawText);
        if (isPlainObject(parsedRes) && parsedRes.error !== undefined) {
          // Preserve JSON-RPC correlation id verbatim while scrubbing error details
          safeOutText = JSON.stringify({
            ...parsedRes,
            error: redactUnknown(parsedRes.error, secretsToRedact),
          });
        } else if (!upstreamRes.ok) {
          if (isPlainObject(parsedRes)) {
            const preservedId = Object.prototype.hasOwnProperty.call(parsedRes, "id")
              ? { id: parsedRes.id }
              : {};
            safeOutText = JSON.stringify({
              ...redactUnknown(parsedRes, secretsToRedact),
              ...preservedId,
            });
          } else {
            safeOutText = JSON.stringify(redactUnknown(parsedRes, secretsToRedact));
          }
        } else {
          // Successful MCP payload: scrub ONLY configured literal secrets, never numbers/IDs/legal text
          safeOutText = redactLiteralSecrets(rawText, secretsToRedact);
        }
      } catch {
        safeOutText = upstreamRes.ok
          ? redactLiteralSecrets(rawText, secretsToRedact)
          : redactSecrets(rawText, secretsToRedact);
        outContentType = upstreamContentType.includes("text/plain")
          ? "text/plain; charset=utf-8"
          : "application/json; charset=utf-8";
      }

      res.writeHead(upstreamRes.status, {
        ...forwardHeaders,
        "Content-Type": outContentType,
        "Content-Length": Buffer.byteLength(safeOutText, "utf8"),
      });
      res.end(safeOutText);
    } catch (err) {
      if (res.headersSent || res.destroyed || res.writableEnded) {
        if (timedOut) {
          finalStatus = 504;
          errorType = "upstream_stream_timeout";
        } else if (clientAborted) {
          finalStatus = 499;
          errorType = "client_disconnected";
        } else {
          finalStatus = 502;
          errorType = "upstream_stream_error";
        }
        if (!res.destroyed && !res.writableEnded) {
          try {
            const errorMsg = timedOut
              ? `Upstream MCP stream timed out after ${timeoutMs}ms`
              : redactSecrets(
                  `Upstream MCP stream failed: ${err?.message || String(err)}`,
                  secretsToRedact
                );
            writeSseJsonRpcErrors(
              res,
              Array.from(unansweredIds.values()),
              -32603,
              errorMsg
            );
            res.end();
          } catch {
            res.destroy();
          }
        }
        return;
      }

      if (timedOut) {
        finalStatus = 504;
        errorType = "upstream_timeout";
        sendJsonRpcError(
          res,
          504,
          jsonRpcMeta.requestId,
          -32603,
          `Upstream MCP request timed out after ${timeoutMs}ms`,
          { traceparent: spanCtx.traceparent }
        );
      } else {
        finalStatus = 502;
        errorType = "upstream_network_error";
        sendJsonRpcError(
          res,
          502,
          jsonRpcMeta.requestId,
          -32603,
          redactSecrets(
            `Upstream MCP request failed: ${err?.message || String(err)}`,
            secretsToRedact
          ),
          { traceparent: spanCtx.traceparent }
        );
      }
    } finally {
      clearTimeout(timer);
      res.off("close", onClientClose);

      const latencyMs = Number((Number(process.hrtime.bigint() - hrStart) / 1e6).toFixed(2));
      const spanEndNs = spanStartNs + BigInt(Math.max(1, Math.round(latencyMs * 1e6)));

      onLog(finalStatus >= 500 ? "error" : "info", {
        event: "mcp_proxy_request",
        http_method: method,
        path: pathname,
        mcp_method: jsonRpcMeta.mcpMethod,
        mcp_tool: jsonRpcMeta.mcpTool,
        http_status: finalStatus,
        latency_ms: latencyMs,
        trace_id: spanCtx.traceId,
        span_id: spanCtx.spanId,
        error_type: errorType,
      });

      enqueueOtlpExport({
        spanCtx,
        spanName: jsonRpcMeta.mcpTool
          ? `mcp.tool.${jsonRpcMeta.mcpTool}`
          : `mcp.${jsonRpcMeta.mcpMethod}`,
        startTimeUnixNano: spanStartNs,
        endTimeUnixNano: spanEndNs,
        statusCode: finalStatus,
        attributes: {
          "dos.law.transport": "mcp",
          "dos.law.latency_ms": latencyMs,
          "http.request.method": method,
          "http.response.status_code": finalStatus,
          "mcp.method.name": jsonRpcMeta.mcpMethod,
          "mcp.tool.name": jsonRpcMeta.mcpTool,
          "error.type": errorType,
        },
      });
    }
  };

  const server = createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      onLog("error", {
        event: "unhandled_request_error",
        error: redactSecrets(err?.message || String(err), secretsToRedact),
      });
      if (!res.headersSent && !res.destroyed && !res.writableEnded) {
        sendJsonRpcError(res, 500, null, -32603, "Internal gateway error");
      } else if (!res.destroyed && !res.writableEnded) {
        res.end();
      }
    });
  });

  // Harden Node.js HTTP server timeouts against Slowloris attacks
  server.requestTimeout = Math.max(timeoutMs + 5_000, 35_000);
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;

  return {
    server,
    config: Object.freeze({
      version: GATEWAY_VERSION,
      upstreamUrl,
      protocolVersion,
      timeoutMs,
      otlpTimeoutMs,
      maxBodyBytes,
      maxResponseBytes,
      otelEnabled: Boolean(otlpTracesUrl),
      gatewayAuthEnabled: Boolean(gatewayAuthToken),
      serviceName,
    }),
    flushTelemetry: async () => {
      await Promise.allSettled(Array.from(pendingExports));
    },
  };
}

// ---------------------------------------------------------------------------
// 6. CLI Entrypoint
// ---------------------------------------------------------------------------

function main() {
  const listenHost = (process.env.MCP_GATEWAY_HOST || DEFAULT_LISTEN_HOST).trim();
  const listenPort = parsePositiveInt(process.env.MCP_GATEWAY_PORT, DEFAULT_LISTEN_PORT, {
    min: 1,
    max: 65535,
  });

  const { server, config, flushTelemetry } = createGatewayServer({
    requireApiKey: true,
    allowLoopbackUpstream: false,
  });

  server.listen(listenPort, listenHost, () => {
    process.stdout.write(
      `${JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "info",
        event: "gateway_started",
        service: config.serviceName,
        version: config.version,
        listen: `http://${listenHost}:${listenPort}`,
        upstream: config.upstreamUrl,
        protocol_version: config.protocolVersion,
        mcp_tools: EXPECTED_MCP_TOOL_COUNT,
        gateway_auth_enabled: config.gatewayAuthEnabled,
        otel_enabled: config.otelEnabled,
      })}\n`
    );
  });

  const shutdown = (signal) => {
    process.stdout.write(
      `${JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "info",
        event: "gateway_stopping",
        signal,
      })}\n`
    );
    server.close(async () => {
      await flushTelemetry();
      process.exit(0);
    });
    const drainDeadlineMs = config.timeoutMs + config.otlpTimeoutMs + 5_000;
    setTimeout(() => process.exit(1), drainDeadlineMs).unref();
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main();
}
