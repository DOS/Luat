#!/usr/bin/env node
/**
 * Hardened zero-dependency Node.js >= 20 ESM BFF server for the
 * Microsoft Outlook & M365 Email Legal Compliance Add-in (`examples/outlook-addin`).
 *
 * Security Invariants:
 * - Holds `DOS_API_KEY` strictly server-side; NEVER sent to or accepted from the taskpane.
 * - Rejects client-supplied `dos_sk_` API keys pre-HTTP in headers, URL/query, or JSON body
 *   with HTTP `400 CLIENT_API_KEY_FORBIDDEN` and `Cache-Control: no-store`.
 * - Enforces strict HTTPS CORS allowlist (zero wildcard `*`, never pairs `*` with credentials).
 * - Enforces strict CSP headers on static taskpane assets and API responses.
 * - Enforces `Content-Length` pre-check + streaming request body byte cap (`413`) and HTTP `405`.
 * - Proxies upstream calls exclusively to allowlisted `https://api.dos.ai/v1/law`
 *   (or explicit loopback when `allowLoopback: true`) with `redirect: "manual"` and deep secret redaction.
 *
 * @license Apache-2.0
 */

import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  auditEmailCompliance,
  classifyProcedureDrift,
  createDosLawClient,
  evaluateInvoiceCashlessGate,
  getOfflineFixtureResponse,
  normalizeHsTariffDetail,
} from "./compliance-core.mjs";
import {
  BILINGUAL_DISCLAIMER,
  buildSecurityHeaders,
  containsDosApiKey,
  DEFAULT_DOS_LAW_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  formatVietnamIsoDate,
  LOOPBACK_HOSTS,
  MAX_EMAIL_BODY_CHARS,
  MAX_REQUEST_BODY_BYTES,
  MAX_SENDER_CHARS,
  MAX_SUBJECT_CHARS,
  normalizeAllowedOrigins,
  normalizeHsCode,
  PACKAGE_VERSION,
  redactSecrets,
  validateDosLawBaseUrl,
  validateHsRegime,
  validateInvoiceType,
  validateIsoDate,
  validateOptionalNonNegativeNumber,
  validateProcedureCodeOrSlug,
  validateTaxCode,
  VIETNAM_TIMEZONE,
} from "./security.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STARTER_ROOT = resolve(__dirname, "..");
const PUBLIC_DIR = join(STARTER_ROOT, "public");

const POSITIVE_INT_RE = /^\d+$/;
const SESSION_COOKIE_NAME = "dos_bff_session";
const MAX_JSON_NESTING_DEPTH = 32;

function exceedsJsonNestingDepth(rawText, maxDepth = MAX_JSON_NESTING_DEPTH) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < rawText.length; i += 1) {
    const ch = rawText[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{" || ch === "[") {
      depth += 1;
      if (depth > maxDepth) return true;
    } else if (ch === "}" || ch === "]") {
      depth -= 1;
    }
  }
  return false;
}

const STATIC_ASSETS = Object.freeze({
  "/": { file: join(PUBLIC_DIR, "taskpane.html"), contentType: "text/html; charset=utf-8" },
  "/index.html": { file: join(PUBLIC_DIR, "taskpane.html"), contentType: "text/html; charset=utf-8" },
  "/taskpane.html": { file: join(PUBLIC_DIR, "taskpane.html"), contentType: "text/html; charset=utf-8" },
  "/taskpane.css": { file: join(PUBLIC_DIR, "taskpane.css"), contentType: "text/css; charset=utf-8" },
  "/taskpane.js": { file: join(PUBLIC_DIR, "taskpane.js"), contentType: "text/javascript; charset=utf-8" },
  "/icons/icon-16.png": { file: join(PUBLIC_DIR, "icons", "icon-16.png"), contentType: "image/png" },
  "/icons/icon-32.png": { file: join(PUBLIC_DIR, "icons", "icon-32.png"), contentType: "image/png" },
  "/icons/icon-64.png": { file: join(PUBLIC_DIR, "icons", "icon-64.png"), contentType: "image/png" },
  "/icons/icon-80.png": { file: join(PUBLIC_DIR, "icons", "icon-80.png"), contentType: "image/png" },
  "/icons/icon-128.png": { file: join(PUBLIC_DIR, "icons", "icon-128.png"), contentType: "image/png" },
});

function parseCookieValue(cookieHeader, targetName) {
  if (typeof cookieHeader !== "string" || !cookieHeader) return "";
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    if (name === targetName) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return "";
      }
    }
  }
  return "";
}

/**
 * Loads key=value pairs from `.env` if present without overriding explicit process.env values.
 */
export function loadLocalEnvFile(envPath = join(STARTER_ROOT, ".env")) {
  if (!existsSync(envPath)) return false;
  const raw = readFileSync(envPath, "utf8");
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Z0-9_]+$/.test(key) || Object.hasOwn(process.env, key)) continue;
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    process.env[key] = val;
  }
  return true;
}

function timingSafeEqualUtf8(a, b) {
  const bufA = Buffer.from(String(a), "utf8");
  const bufB = Buffer.from(String(b), "utf8");
  if (bufA.byteLength !== bufB.byteLength) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function sendJson(res, statusCode, payload, extraHeaders = {}, secretsToRedact = []) {
  if (res.writableEnded) return;
  const safePayload = redactSecrets(payload, secretsToRedact);
  const body = JSON.stringify(safePayload);
  res.writeHead(statusCode, {
    ...buildSecurityHeaders({
      noStore: true,
      contentType: "application/json; charset=utf-8",
      isStaticAsset: false,
    }),
    ...extraHeaders,
  });
  res.end(body);
}

function closeExcessRequestBodyAfterResponse(req, res) {
  req.on("error", () => {});
  res.once("finish", () => {
    if (!req.destroyed) {
      req.destroy();
    }
  });
}

async function readJsonBodyBounded(req, maxBytes) {
  const rawContentLength = req.headers["content-length"];
  if (typeof rawContentLength === "string" && POSITIVE_INT_RE.test(rawContentLength.trim())) {
    const declared = Number(rawContentLength.trim());
    if (declared > maxBytes) {
      return {
        ok: false,
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        message: `Request body exceeds ${maxBytes} byte limit.`,
      };
    }
  }

  return new Promise((resolveBody) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolveBody(result);
    };

    req.on("data", (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        // Pause instead of destroying socket so HTTP 413 flushes cleanly on chunked uploads
        req.pause();
        finish({
          ok: false,
          status: 413,
          code: "PAYLOAD_TOO_LARGE",
          message: `Request body exceeds ${maxBytes} byte limit.`,
        });
        return;
      }
      chunks.push(buf);
    });

    req.on("error", () => {
      finish({
        ok: false,
        status: 400,
        code: "BODY_STREAM_ERROR",
        message: "Failed to read request body.",
      });
    });

    req.on("end", () => {
      if (settled) return;
      const rawText = Buffer.concat(chunks).toString("utf8").trim();
      if (!rawText) {
        finish({
          ok: false,
          status: 400,
          code: "EMPTY_JSON_BODY",
          message: "Request JSON body is required.",
        });
        return;
      }
      if (exceedsJsonNestingDepth(rawText, MAX_JSON_NESTING_DEPTH)) {
        finish({
          ok: false,
          status: 400,
          code: "JSON_TOO_DEEP",
          message: `JSON nesting depth exceeds maximum allowed limit (${MAX_JSON_NESTING_DEPTH}).`,
        });
        return;
      }
      try {
        const parsed = JSON.parse(rawText);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          finish({
            ok: false,
            status: 400,
            code: "INVALID_JSON_OBJECT",
            message: "Request body must be a JSON object.",
          });
          return;
        }
        finish({ ok: true, body: parsed });
      } catch {
        finish({
          ok: false,
          status: 400,
          code: "INVALID_JSON",
          message: "Malformed JSON request body.",
        });
      }
    });
  });
}

/**
 * Creates a hardened Node.js HTTP request handler for the Outlook Compliance BFF.
 */
export function createBffRequestHandler({
  apiKey = process.env.DOS_API_KEY || "",
  dosLawBaseUrl = process.env.DOS_LAW_BASE_URL || DEFAULT_DOS_LAW_BASE_URL,
  bffSessionToken = process.env.BFF_SESSION_TOKEN || "",
  allowedOrigins = process.env.BFF_ALLOWED_ORIGINS || "",
  offline = process.env.BFF_OFFLINE === "true",
  allowLoopback = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
  maxBodyBytes = MAX_REQUEST_BODY_BYTES,
  now = () => new Date(),
  fetchImpl = globalThis.fetch,
  secretsToRedact = [],
} = {}) {
  const cleanApiKey = typeof apiKey === "string" ? apiKey.trim() : "";
  const cleanSessionToken = typeof bffSessionToken === "string" ? bffSessionToken.trim() : "";

  if (cleanSessionToken && containsDosApiKey(cleanSessionToken)) {
    throw new Error(
      "BFF_SESSION_TOKEN must NEVER be a dos_sk_ DOS API key; use a separate short-lived session secret."
    );
  }

  const validatedDosBaseUrl = validateDosLawBaseUrl(dosLawBaseUrl, { allowLoopback });
  const allowedOriginSet = normalizeAllowedOrigins(allowedOrigins, {
    allowLoopbackHttp: allowLoopback,
  });

  const allSecretsToRedact = [
    ...(cleanApiKey ? [cleanApiKey] : []),
    ...(cleanSessionToken ? [cleanSessionToken] : []),
    ...secretsToRedact,
  ];

  const liveClient = offline
    ? null
    : createDosLawClient({
        apiKey: cleanApiKey,
        baseUrl: validatedDosBaseUrl,
        allowLoopback,
        timeoutMs,
        maxResponseBytes,
        fetchImpl,
        secretsToRedact: allSecretsToRedact,
      });

  // Preload static taskpane assets from explicit allowlist (zero arbitrary file reads)
  const staticCache = new Map();
  for (const [routePath, meta] of Object.entries(STATIC_ASSETS)) {
    staticCache.set(routePath, {
      contentType: meta.contentType,
      body: readFileSync(meta.file),
    });
  }

  function buildCorsHeaders(req) {
    const origin = req.headers.origin;
    if (typeof origin === "string" && allowedOriginSet.has(origin)) {
      return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Credentials": "true",
        Vary: "Origin",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      };
    }
    return {};
  }

  function rejectClientDosKeyIfPresent(req, res, corsHeaders, extraPayload = null) {
    const hasKeyInHeaders = Object.entries(req.headers || {}).some(
      ([k, v]) =>
        k.toLowerCase() === "x-api-key" ||
        containsDosApiKey(k) ||
        containsDosApiKey(v)
    );
    const hasKeyInUrl = containsDosApiKey(req.url || "");
    const hasKeyInBody = extraPayload !== null && containsDosApiKey(extraPayload);

    if (hasKeyInHeaders || hasKeyInUrl || hasKeyInBody) {
      sendJson(
        res,
        400,
        {
          ok: false,
          degraded: true,
          code: "CLIENT_API_KEY_FORBIDDEN",
          message:
            "Clients must never send dos_sk_ API keys to the BFF. Keep DOS_API_KEY strictly in server-side BFF environment variables.",
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        corsHeaders,
        allSecretsToRedact
      );
      return true;
    }
    return false;
  }

  function isTrustedHostHeader(hostHeader) {
    if (!hostHeader) return false;
    let parsedHost;
    try {
      parsedHost = new URL(`http://${hostHeader}`);
    } catch {
      return false;
    }
    const hostname = parsedHost.hostname.toLowerCase();
    if (LOOPBACK_HOSTS.has(hostname)) return true;
    for (const allowed of allowedOriginSet) {
      try {
        if (new URL(allowed).host.toLowerCase() === hostHeader.toLowerCase()) {
          return true;
        }
      } catch {
        // ignore
      }
    }
    return false;
  }

  function verifyOriginAllowed(req, res, corsHeaders) {
    const origin = req.headers.origin;
    if (typeof origin === "string" && origin.trim()) {
      const hostHeader = String(req.headers.host || "").trim();
      const isHttps =
        Boolean(req.socket?.encrypted) ||
        String(req.headers["x-forwarded-proto"] || "").toLowerCase() === "https";
      const sameOrigin =
        isTrustedHostHeader(hostHeader) ? `${isHttps ? "https" : "http"}://${hostHeader}` : "";
      if (origin !== sameOrigin && !allowedOriginSet.has(origin)) {
        sendJson(
          res,
          403,
          {
            ok: false,
            degraded: true,
            code: "FORBIDDEN_ORIGIN",
            message: "Cross-origin POST request from a non-allowlisted Origin is forbidden.",
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
        return false;
      }
    }
    return true;
  }

  function verifyPostOriginAndContentType(req, res, corsHeaders) {
    if (!verifyOriginAllowed(req, res, corsHeaders)) {
      return false;
    }

    const contentType = String(req.headers["content-type"] || "").trim().toLowerCase();
    if (!contentType || !contentType.startsWith("application/json")) {
      sendJson(
        res,
        415,
        {
          ok: false,
          degraded: true,
          code: "UNSUPPORTED_MEDIA_TYPE",
          message: "Content-Type must be application/json.",
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        corsHeaders,
        allSecretsToRedact
      );
      return false;
    }
    return true;
  }

  function isSessionAuthenticated(req) {
    if (!cleanSessionToken) return true;
    const authHeader = String(req.headers.authorization || "").trim();
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const bearerToken = match ? match[1].trim() : "";
    if (bearerToken && timingSafeEqualUtf8(bearerToken, cleanSessionToken)) {
      return true;
    }
    const cookieToken = parseCookieValue(req.headers.cookie, SESSION_COOKIE_NAME);
    return Boolean(cookieToken && timingSafeEqualUtf8(cookieToken, cleanSessionToken));
  }

  function verifyOptionalSession(req, res, corsHeaders) {
    if (isSessionAuthenticated(req)) return true;
    sendJson(
      res,
      401,
      {
        ok: false,
        degraded: true,
        code: "UNAUTHORIZED_SESSION",
        message:
          "Valid BFF session (HttpOnly cookie via POST /api/outlook/session or Authorization: Bearer token) is required.",
        disclaimer: BILINGUAL_DISCLAIMER,
      },
      corsHeaders,
      allSecretsToRedact
    );
    return false;
  }

  function buildSessionCookieHeader(req, tokenValue, { clear = false } = {}) {
    const isHttps =
      Boolean(req.socket?.encrypted) ||
      String(req.headers["x-forwarded-proto"] || "").toLowerCase() === "https";
    const sameSite = isHttps ? "None; Secure; Partitioned" : "Lax";
    const maxAge = clear ? "Max-Age=0" : "Max-Age=28800";
    const encoded = clear ? "" : encodeURIComponent(tokenValue);
    return `${SESSION_COOKIE_NAME}=${encoded}; Path=/api; HttpOnly; SameSite=${sameSite}; ${maxAge}`;
  }

  function handleUpstreamError(res, err, corsHeaders) {
    const upstreamStatus = typeof err?.status === "number" ? err.status : 0;
    const isGateBlocked = err?.code === "EXECUTION_GATE_BLOCKED" || upstreamStatus === 402;
    const status =
      upstreamStatus === 404
        ? 404
        : isGateBlocked
          ? 402
          : upstreamStatus === 429
            ? 429
            : upstreamStatus === 503 || err?.code === "BFF_MISSING_API_KEY"
              ? 503
              : 502;

    sendJson(
      res,
      status,
      {
        ok: false,
        degraded: true,
        decision: "HOLD",
        code: err?.code || "UPSTREAM_DEGRADED",
        message: err instanceof Error ? err.message : String(err),
        automated_tax_advice_blocked: isGateBlocked,
        disclaimer: BILINGUAL_DISCLAIMER,
      },
      corsHeaders,
      allSecretsToRedact
    );
  }

  async function dispatchRequest(req, res, corsHeaders) {
    // Pre-HTTP dos_sk_ guard on headers & URL before any routing
    if (rejectClientDosKeyIfPresent(req, res, corsHeaders)) {
      closeExcessRequestBodyAfterResponse(req, res);
      return;
    }

    const rawReqUrl = typeof req.url === "string" ? req.url : "/";
    if (!rawReqUrl.startsWith("/") || rawReqUrl.startsWith("//")) {
      sendJson(
        res,
        400,
        {
          ok: false,
          degraded: true,
          code: "INVALID_REQUEST_URL",
          message: "Request URL must be an origin-form path.",
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        corsHeaders,
        allSecretsToRedact
      );
      return;
    }

    let url;
    try {
      url = new URL(rawReqUrl, "http://127.0.0.1");
    } catch {
      sendJson(
        res,
        400,
        {
          ok: false,
          degraded: true,
          code: "INVALID_REQUEST_URL",
          message: "Malformed request URL.",
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        corsHeaders,
        allSecretsToRedact
      );
      return;
    }

    const pathname = url.pathname;
    const method = (req.method || "GET").toUpperCase();

    // CORS preflight for API routes
    if (method === "OPTIONS" && pathname.startsWith("/api/")) {
      res.writeHead(204, {
        ...buildSecurityHeaders({ noStore: true, isStaticAsset: false }),
        ...corsHeaders,
      });
      res.end();
      return;
    }

    // Static Outlook Taskpane assets (strict allowlist)
    if (staticCache.has(pathname)) {
      if (method !== "GET" && method !== "HEAD") {
        sendJson(
          res,
          405,
          {
            ok: false,
            code: "METHOD_NOT_ALLOWED",
            message: "Only GET and HEAD are allowed for static taskpane assets.",
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          { Allow: "GET, HEAD", ...corsHeaders },
          allSecretsToRedact
        );
        return;
      }
      const asset = staticCache.get(pathname);
      const isIcon = pathname.startsWith("/icons/");
      res.writeHead(200, {
        ...buildSecurityHeaders({
          noStore: false,
          contentType: asset.contentType,
          isStaticAsset: true,
          crossOriginResourcePolicy: isIcon ? "cross-origin" : "same-origin",
        }),
        "Content-Length": String(asset.body.byteLength),
      });
      if (method === "HEAD") {
        res.end();
      } else {
        res.end(asset.body);
      }
      return;
    }

    // Health endpoint
    if (pathname === "/api/healthz" || pathname === "/healthz") {
      if (method !== "GET" && method !== "HEAD") {
        sendJson(
          res,
          405,
          { ok: false, code: "METHOD_NOT_ALLOWED", message: "Only GET is allowed on /api/healthz." },
          { Allow: "GET, HEAD", ...corsHeaders },
          allSecretsToRedact
        );
        return;
      }
      const defaultAsOfDate = formatVietnamIsoDate(now());
      sendJson(
        res,
        200,
        {
          ok: true,
          version: PACKAGE_VERSION,
          mode: offline ? "offline" : "live",
          timezone: VIETNAM_TIMEZONE,
          default_as_of_date: defaultAsOfDate,
          session_required: Boolean(cleanSessionToken),
          session_authenticated: isSessionAuthenticated(req),
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        corsHeaders,
        allSecretsToRedact
      );
      return;
    }

    // Protected Outlook BFF API routes — enforce DNS-rebinding Host guard on ALL /api/outlook/* routes (GET & POST)
    if (!pathname.startsWith("/api/outlook/")) {
      sendJson(
        res,
        404,
        {
          ok: false,
          code: "NOT_FOUND",
          message: "Route not found.",
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        corsHeaders,
        allSecretsToRedact
      );
      return;
    }

    const hostHeader = String(req.headers.host || "").trim();
    if (hostHeader && !isTrustedHostHeader(hostHeader)) {
      sendJson(
        res,
        403,
        {
          ok: false,
          degraded: true,
          code: "FORBIDDEN_HOST",
          message: "Request Host header is not a trusted loopback or allowlisted BFF host.",
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        corsHeaders,
        allSecretsToRedact
      );
      return;
    }

    // Session cookie exchange (`POST /api/outlook/session`) & logout (`POST /api/outlook/logout`)
    if (pathname === "/api/outlook/session") {
      if (method !== "POST") {
        sendJson(
          res,
          405,
          { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use POST JSON for /api/outlook/session." },
          { Allow: "POST, OPTIONS", ...corsHeaders },
          allSecretsToRedact
        );
        return;
      }
      if (!cleanSessionToken) {
        sendJson(
          res,
          200,
          { ok: true, session_required: false, authenticated: true, disclaimer: BILINGUAL_DISCLAIMER },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }
      if (!verifyPostOriginAndContentType(req, res, corsHeaders)) {
        closeExcessRequestBodyAfterResponse(req, res);
        return;
      }
      const parsedBody = await readJsonBodyBounded(req, Math.min(maxBodyBytes, 4096));
      if (!parsedBody.ok) {
        if (parsedBody.status === 413) closeExcessRequestBodyAfterResponse(req, res);
        sendJson(
          res,
          parsedBody.status,
          { ok: false, code: parsedBody.code, message: parsedBody.message, disclaimer: BILINGUAL_DISCLAIMER },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }
      if (rejectClientDosKeyIfPresent(req, res, corsHeaders, parsedBody.body)) {
        return;
      }
      const candidate = typeof parsedBody.body.session_token === "string" ? parsedBody.body.session_token.trim() : "";
      if (!candidate || !timingSafeEqualUtf8(candidate, cleanSessionToken)) {
        sendJson(
          res,
          401,
          {
            ok: false,
            code: "UNAUTHORIZED_SESSION",
            message: "Invalid BFF session token.",
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }
      sendJson(
        res,
        200,
        { ok: true, session_required: true, authenticated: true, disclaimer: BILINGUAL_DISCLAIMER },
        { "Set-Cookie": buildSessionCookieHeader(req, cleanSessionToken), ...corsHeaders },
        allSecretsToRedact
      );
      return;
    }

    if (pathname === "/api/outlook/logout") {
      if (method !== "POST") {
        sendJson(
          res,
          405,
          { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use POST for /api/outlook/logout." },
          { Allow: "POST, OPTIONS", ...corsHeaders },
          allSecretsToRedact
        );
        return;
      }
      if (!verifyOriginAllowed(req, res, corsHeaders)) {
        closeExcessRequestBodyAfterResponse(req, res);
        return;
      }
      sendJson(
        res,
        200,
        { ok: true, authenticated: false, disclaimer: BILINGUAL_DISCLAIMER },
        {
          "Set-Cookie": buildSessionCookieHeader(req, "", { clear: true }),
          ...corsHeaders,
        },
        allSecretsToRedact
      );
      return;
    }

    if (!verifyOptionalSession(req, res, corsHeaders)) {
      closeExcessRequestBodyAfterResponse(req, res);
      return;
    }

    const defaultAsOfDate = formatVietnamIsoDate(now());

    // 1. POST /api/outlook/audit-email
    if (pathname === "/api/outlook/audit-email") {
      if (method !== "POST") {
        sendJson(
          res,
          405,
          { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use POST JSON for /api/outlook/audit-email." },
          { Allow: "POST, OPTIONS", ...corsHeaders },
          allSecretsToRedact
        );
        return;
      }

      if (!verifyPostOriginAndContentType(req, res, corsHeaders)) {
        closeExcessRequestBodyAfterResponse(req, res);
        return;
      }

      const parsedBody = await readJsonBodyBounded(req, maxBodyBytes);
      if (!parsedBody.ok) {
        if (parsedBody.status === 413) {
          closeExcessRequestBodyAfterResponse(req, res);
        }
        sendJson(
          res,
          parsedBody.status,
          {
            ok: false,
            degraded: true,
            code: parsedBody.code,
            message: parsedBody.message,
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      if (rejectClientDosKeyIfPresent(req, res, corsHeaders, parsedBody.body)) {
        return;
      }

      let asOfDate = defaultAsOfDate;
      let invoiceDate;
      let invoiceAmountVnd;
      let sameDayTotalVnd;
      let invoiceType = "vat_einvoice";

      try {
        if (parsedBody.body.as_of_date) {
          asOfDate = validateIsoDate(parsedBody.body.as_of_date, "as_of_date");
        }
        if (parsedBody.body.invoice_date) {
          invoiceDate = validateIsoDate(parsedBody.body.invoice_date, "invoice_date");
        }
        invoiceAmountVnd = validateOptionalNonNegativeNumber(
          parsedBody.body.invoice_amount_vnd,
          "invoice_amount_vnd"
        );
        sameDayTotalVnd = validateOptionalNonNegativeNumber(
          parsedBody.body.same_day_total_vnd,
          "same_day_total_vnd"
        );
        invoiceType = validateInvoiceType(parsedBody.body.invoice_type);
      } catch (err) {
        sendJson(
          res,
          400,
          {
            ok: false,
            code: "VALIDATION_ERROR",
            message: err instanceof Error ? err.message : String(err),
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      const rawSubject = typeof parsedBody.body.subject === "string" ? parsedBody.body.subject : "";
      const rawSender = typeof parsedBody.body.sender === "string" ? parsedBody.body.sender : "";
      const rawBody = typeof parsedBody.body.body === "string" ? parsedBody.body.body : "";
      const inputTruncated =
        parsedBody.body.client_truncated === true ||
        rawSubject.length > MAX_SUBJECT_CHARS ||
        rawSender.length > MAX_SENDER_CHARS ||
        rawBody.length > MAX_EMAIL_BODY_CHARS;

      if (!rawSubject.trim() && !rawBody.trim()) {
        sendJson(
          res,
          400,
          {
            ok: false,
            code: "EMPTY_EMAIL_CONTENT",
            message: "Provide a non-empty email subject or body to audit.",
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      try {
        const report = await auditEmailCompliance(
          { subject: rawSubject, sender: rawSender, body: rawBody },
          {
            offline,
            client: liveClient,
            asOfDate,
            invoiceDate,
            invoiceAmountVnd,
            sameDayTotalVnd,
            invoiceType,
            inputTruncated,
            lang: parsedBody.body.lang === "en" ? "en" : "vi",
            now,
            secretsToRedact: allSecretsToRedact,
          }
        );
        sendJson(res, 200, report, corsHeaders, allSecretsToRedact);
      } catch (err) {
        handleUpstreamError(res, err, corsHeaders);
      }
      return;
    }

    // 2. POST /api/outlook/invoice-check (Strict POST JSON body — never MST in URL)
    if (pathname === "/api/outlook/invoice-check") {
      if (method !== "POST") {
        sendJson(
          res,
          405,
          { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use POST JSON for /api/outlook/invoice-check." },
          { Allow: "POST, OPTIONS", ...corsHeaders },
          allSecretsToRedact
        );
        return;
      }

      if (!verifyPostOriginAndContentType(req, res, corsHeaders)) {
        closeExcessRequestBodyAfterResponse(req, res);
        return;
      }

      const parsedBody = await readJsonBodyBounded(req, maxBodyBytes);
      if (!parsedBody.ok) {
        if (parsedBody.status === 413) {
          closeExcessRequestBodyAfterResponse(req, res);
        }
        sendJson(
          res,
          parsedBody.status,
          {
            ok: false,
            degraded: true,
            code: parsedBody.code,
            message: parsedBody.message,
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      if (rejectClientDosKeyIfPresent(req, res, corsHeaders, parsedBody.body)) {
        return;
      }

      let taxCode;
      let invoiceDate;
      let invoiceAmountVnd;
      let sameDayTotalVnd;
      let invoiceType;

      try {
        taxCode = validateTaxCode(parsedBody.body.tax_code);
        invoiceDate = validateIsoDate(parsedBody.body.invoice_date, "invoice_date");
        invoiceAmountVnd = validateOptionalNonNegativeNumber(
          parsedBody.body.invoice_amount_vnd,
          "invoice_amount_vnd"
        );
        sameDayTotalVnd = validateOptionalNonNegativeNumber(
          parsedBody.body.same_day_total_vnd,
          "same_day_total_vnd"
        );
        invoiceType = validateInvoiceType(parsedBody.body.invoice_type);
      } catch (err) {
        sendJson(
          res,
          400,
          {
            ok: false,
            code: "VALIDATION_ERROR",
            message: err instanceof Error ? err.message : String(err),
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      try {
        const resp = offline
          ? getOfflineFixtureResponse(
              "POST",
              "/risk/invoice-check",
              {
                tax_code: taxCode,
                invoice_date: invoiceDate,
                invoice_amount_vnd: invoiceAmountVnd,
                same_day_total_vnd: sameDayTotalVnd,
                invoice_type: invoiceType,
              },
              null,
              defaultAsOfDate
            )
          : await liveClient.checkInvoiceRisk({
              taxCode,
              invoiceDate,
              invoiceAmountVnd,
              sameDayTotalVnd,
              invoiceType,
            });
        const gate = evaluateInvoiceCashlessGate(resp?.data, {
          invoiceDate,
          invoiceAmountVnd,
          sameDayTotalVnd,
          businessSummaryDegraded: resp?.data?.business_risk_summary?.entity_profile?.degraded === true,
        });
        sendJson(
          res,
          200,
          {
            ok: true,
            mode: offline ? "offline" : "live",
            tax_code: taxCode,
            invoice_date: invoiceDate,
            ...gate,
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
      } catch (err) {
        handleUpstreamError(res, err, corsHeaders);
      }
      return;
    }

    // 3. GET /api/outlook/procedures/:code
    if (pathname.startsWith("/api/outlook/procedures/")) {
      if (method !== "GET") {
        sendJson(
          res,
          405,
          { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use GET for /api/outlook/procedures/:code." },
          { Allow: "GET, OPTIONS", ...corsHeaders },
          allSecretsToRedact
        );
        return;
      }

      let code;
      let asOfDate = defaultAsOfDate;
      try {
        const rawCode = decodeURIComponent(pathname.slice("/api/outlook/procedures/".length));
        code = validateProcedureCodeOrSlug(rawCode);
        const qDate = url.searchParams.get("as_of_date");
        if (qDate) asOfDate = validateIsoDate(qDate, "as_of_date");
      } catch (err) {
        sendJson(
          res,
          400,
          {
            ok: false,
            code: "VALIDATION_ERROR",
            message: err instanceof Error ? err.message : String(err),
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      try {
        const resp = offline
          ? getOfflineFixtureResponse("GET", `/procedures/${encodeURIComponent(code)}`, null, { as_of_date: asOfDate }, defaultAsOfDate)
          : await liveClient.getProcedure(code, asOfDate);
        if (!resp?.ok) {
          sendJson(
            res,
            resp?.status || 404,
            {
              ok: false,
              code: "PROCEDURE_NOT_FOUND",
              message: resp?.message || `Procedure "${code}" not found.`,
              disclaimer: BILINGUAL_DISCLAIMER,
            },
            corsHeaders,
            allSecretsToRedact
          );
          return;
        }
        const classifiedProc = classifyProcedureDrift(resp.data);
        if (!classifiedProc.ok) {
          sendJson(
            res,
            502,
            {
              ok: false,
              code: "UPSTREAM_INVALID_PAYLOAD",
              message: classifiedProc.message || "Malformed upstream procedure payload.",
              disclaimer: BILINGUAL_DISCLAIMER,
            },
            corsHeaders,
            allSecretsToRedact
          );
          return;
        }
        sendJson(
          res,
          200,
          {
            ok: true,
            mode: offline ? "offline" : "live",
            data: classifiedProc,
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
      } catch (err) {
        handleUpstreamError(res, err, corsHeaders);
      }
      return;
    }

    // 4. GET /api/outlook/hs-codes/:code
    if (pathname.startsWith("/api/outlook/hs-codes/")) {
      if (method !== "GET") {
        sendJson(
          res,
          405,
          { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use GET for /api/outlook/hs-codes/:code." },
          { Allow: "GET, OPTIONS", ...corsHeaders },
          allSecretsToRedact
        );
        return;
      }

      let digits;
      let regime = null;
      let asOfDate = defaultAsOfDate;
      try {
        const rawCode = decodeURIComponent(pathname.slice("/api/outlook/hs-codes/".length));
        digits = normalizeHsCode(rawCode);
        const qRegime = url.searchParams.get("regime");
        if (qRegime) regime = validateHsRegime(qRegime);
        const qDate = url.searchParams.get("as_of");
        if (qDate) asOfDate = validateIsoDate(qDate, "as_of");
      } catch (err) {
        sendJson(
          res,
          400,
          {
            ok: false,
            code: "VALIDATION_ERROR",
            message: err instanceof Error ? err.message : String(err),
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      try {
        const resp = offline
          ? getOfflineFixtureResponse("GET", `/hs-codes/${encodeURIComponent(digits)}`, null, { as_of: asOfDate }, defaultAsOfDate)
          : await liveClient.getHsTariff(digits, { asOfDate });
        if (!resp?.ok) {
          sendJson(
            res,
            resp?.status || 404,
            {
              ok: false,
              code: "HS_CODE_NOT_FOUND",
              message: resp?.message || `HS code "${digits}" not found.`,
              disclaimer: BILINGUAL_DISCLAIMER,
            },
            corsHeaders,
            allSecretsToRedact
          );
          return;
        }
        const normalizedHs = normalizeHsTariffDetail(resp.data, regime);
        if (!normalizedHs.ok) {
          sendJson(
            res,
            502,
            {
              ok: false,
              code: "UPSTREAM_INVALID_PAYLOAD",
              message: normalizedHs.message || "Malformed upstream HS tariff payload.",
              disclaimer: BILINGUAL_DISCLAIMER,
            },
            corsHeaders,
            allSecretsToRedact
          );
          return;
        }
        sendJson(
          res,
          200,
          {
            ok: true,
            mode: offline ? "offline" : "live",
            data: normalizedHs,
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
      } catch (err) {
        handleUpstreamError(res, err, corsHeaders);
      }
      return;
    }

    sendJson(
      res,
      404,
      {
        ok: false,
        code: "NOT_FOUND",
        message: "API route not found.",
        disclaimer: BILINGUAL_DISCLAIMER,
      },
      corsHeaders,
      allSecretsToRedact
    );
  }

  return function handleRequest(req, res) {
    const corsHeaders = buildCorsHeaders(req);
    Promise.resolve(dispatchRequest(req, res, corsHeaders)).catch((err) => {
      sendJson(
        res,
        500,
        {
          ok: false,
          degraded: true,
          decision: "HOLD",
          code: "INTERNAL_BFF_ERROR",
          message: err instanceof Error ? err.message : "Unexpected BFF error.",
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        corsHeaders,
        allSecretsToRedact
      );
    });
  };
}

/**
 * Creates an HTTP or HTTPS Node.js server instance for the Outlook Compliance BFF.
 */
export function createBffServer(options = {}) {
  const hasCert = Boolean(options.tlsCert);
  const hasKey = Boolean(options.tlsKey);
  if (hasCert !== hasKey) {
    throw new Error("Both BFF_TLS_CERT and BFF_TLS_KEY must be configured together for HTTPS mode.");
  }
  const handler = createBffRequestHandler(options);
  if (hasCert && hasKey) {
    return https.createServer(
      {
        cert: readFileSync(options.tlsCert),
        key: readFileSync(options.tlsKey),
      },
      handler
    );
  }
  return http.createServer(handler);
}

// CLI execution when invoked directly (`node src/bff-server.mjs [--offline]`)
const isMainModule =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  loadLocalEnvFile();
  const args = process.argv.slice(2);
  const offline = args.includes("--offline") || process.env.BFF_OFFLINE === "true";
  const host = (process.env.BFF_HOST || "127.0.0.1").trim();
  const port = Number(process.env.BFF_PORT || 3443);
  const tlsCert = process.env.BFF_TLS_CERT || "";
  const tlsKey = process.env.BFF_TLS_KEY || "";
  const hasSessionToken = Boolean((process.env.BFF_SESSION_TOKEN || "").trim());
  const allowProxyAuth = process.env.BFF_ALLOW_UNAUTHENTICATED_PROXY === "true";
  const isLoopback = LOOPBACK_HOSTS.has(host.toLowerCase());

  if (!offline && !hasSessionToken && !allowProxyAuth) {
    if (!isLoopback) {
      throw new Error(
        `Refusing to start live BFF on non-loopback host "${host}" without BFF_SESSION_TOKEN (or explicit BFF_ALLOW_UNAUTHENTICATED_PROXY=true behind an authenticating reverse proxy).`
      );
    }
    console.warn(
      "[dos-law-outlook-addin] WARNING: Live BFF started on loopback without BFF_SESSION_TOKEN. Configure BFF_SESSION_TOKEN or an authenticating reverse proxy before exposing this service."
    );
  }

  const server = createBffServer({
    offline,
    tlsCert: tlsCert || undefined,
    tlsKey: tlsKey || undefined,
  });

  server.listen(port, host, () => {
    const scheme = tlsCert && tlsKey ? "https" : "http";
    console.log(
      `[dos-law-outlook-addin v${PACKAGE_VERSION}] BFF listening on ${scheme}://${host}:${port} (mode=${offline ? "offline" : "live"})`
    );
  });
}
