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
import { readFileSync } from "node:fs";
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
  MAX_REQUEST_BODY_BYTES,
  normalizeAllowedOrigins,
  normalizeHsCode,
  PACKAGE_VERSION,
  redactSecrets,
  sanitizePlainText,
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

const STATIC_ASSETS = Object.freeze({
  "/": { file: join(PUBLIC_DIR, "taskpane.html"), contentType: "text/html; charset=utf-8" },
  "/index.html": { file: join(PUBLIC_DIR, "taskpane.html"), contentType: "text/html; charset=utf-8" },
  "/taskpane.html": { file: join(PUBLIC_DIR, "taskpane.html"), contentType: "text/html; charset=utf-8" },
  "/taskpane.css": { file: join(PUBLIC_DIR, "taskpane.css"), contentType: "text/css; charset=utf-8" },
  "/taskpane.js": { file: join(PUBLIC_DIR, "taskpane.js"), contentType: "text/javascript; charset=utf-8" },
});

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

  const chunks = [];
  let total = 0;
  try {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        return {
          ok: false,
          status: 413,
          code: "PAYLOAD_TOO_LARGE",
          message: `Request body exceeds ${maxBytes} byte limit.`,
        };
      }
      chunks.push(buf);
    }
  } catch {
    return {
      ok: false,
      status: 400,
      code: "BODY_STREAM_ERROR",
      message: "Failed to read request body.",
    };
  }

  const rawText = Buffer.concat(chunks).toString("utf8").trim();
  if (!rawText) {
    return {
      ok: false,
      status: 400,
      code: "EMPTY_JSON_BODY",
      message: "Request JSON body is required.",
    };
  }

  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ok: false,
        status: 400,
        code: "INVALID_JSON_OBJECT",
        message: "Request body must be a JSON object.",
      };
    }
    return { ok: true, body: parsed };
  } catch {
    return {
      ok: false,
      status: 400,
      code: "INVALID_JSON",
      message: "Malformed JSON request body.",
    };
  }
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

  function verifyOptionalSession(req, res, corsHeaders) {
    if (!cleanSessionToken) return true;
    const authHeader = String(req.headers.authorization || "").trim();
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const token = match ? match[1].trim() : "";
    if (!token || !timingSafeEqualUtf8(token, cleanSessionToken)) {
      sendJson(
        res,
        401,
        {
          ok: false,
          degraded: true,
          code: "UNAUTHORIZED_SESSION",
          message: "Valid BFF Bearer session token is required.",
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        corsHeaders,
        allSecretsToRedact
      );
      return false;
    }
    return true;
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

  return async function handleRequest(req, res) {
    const corsHeaders = buildCorsHeaders(req);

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
      res.writeHead(200, {
        ...buildSecurityHeaders({
          noStore: false,
          contentType: asset.contentType,
          isStaticAsset: true,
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
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        corsHeaders,
        allSecretsToRedact
      );
      return;
    }

    // Protected Outlook BFF API routes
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

      const subject = sanitizePlainText(parsedBody.body.subject || "", 1000);
      const sender = sanitizePlainText(parsedBody.body.sender || "", 500);
      const body = sanitizePlainText(parsedBody.body.body || "", 30000);

      if (!subject.trim() && !body.trim()) {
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
          { subject, sender, body },
          {
            offline,
            client: liveClient,
            asOfDate,
            invoiceDate,
            invoiceAmountVnd,
            sameDayTotalVnd,
            invoiceType,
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
        invoiceDate = parsedBody.body.invoice_date
          ? validateIsoDate(parsedBody.body.invoice_date, "invoice_date")
          : defaultAsOfDate;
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
        sendJson(
          res,
          200,
          {
            ok: true,
            mode: offline ? "offline" : "live",
            data: classifyProcedureDrift(resp.data),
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
          : await liveClient.getHsTariff(digits, { regime, asOfDate });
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
        sendJson(
          res,
          200,
          {
            ok: true,
            mode: offline ? "offline" : "live",
            data: normalizeHsTariffDetail(resp.data, regime),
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
  };
}

/**
 * Creates an HTTP or HTTPS Node.js server instance for the Outlook Compliance BFF.
 */
export function createBffServer(options = {}) {
  const handler = createBffRequestHandler(options);
  if (options.tlsCert && options.tlsKey) {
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
  const args = process.argv.slice(2);
  const offline = args.includes("--offline") || process.env.BFF_OFFLINE === "true";
  const host = process.env.BFF_HOST || "127.0.0.1";
  const port = Number(process.env.BFF_PORT || 3443);
  const tlsCert = process.env.BFF_TLS_CERT || "";
  const tlsKey = process.env.BFF_TLS_KEY || "";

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
