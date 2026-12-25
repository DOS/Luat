/**
 * Zero-dependency Node.js >= 20 HTTP server for `examples/vn-customs-logistics-co-checker`.
 *
 * Security controls:
 * - Pre-HTTP `dos_sk_` API key leak prevention across inbound URL, headers, and body
 * - Strict `Content-Length` pre-check + streaming body byte cap (`413 PAYLOAD_TOO_LARGE`)
 * - Optional constant-time HMAC-SHA256 webhook signature enforcement (`X-Customs-Signature`)
 * - Deep secret redaction & hardened HTTP security headers (`Cache-Control: no-store`, etc.)
 *
 * Bind to `127.0.0.1` by default and place behind an authenticated internal TLS gateway.
 *
 * @license Apache-2.0
 */

import http from "node:http";
import { VnCustomsCoChecker } from "./checker.mjs";
import { formatCsvReport, formatMarkdownReport } from "./reporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  HS_TARIFF_REGIMES,
  MAX_HTTP_BODY_BYTES,
  PACKAGE_VERSION,
  assertStrongSecret,
  buildSecurityHeaders,
  containsDosApiKey,
  redactSecrets,
  verifyWebhookSignature,
} from "./security.mjs";

const POSITIVE_INT_RE = /^\d+$/;

function closeExcessStreamAfterResponse(req, res) {
  req.on("error", () => {});
  res.once("finish", () => {
    if (!req.destroyed) {
      req.destroy();
    }
  });
}

async function readBoundedRawBody(req, maxBytes = MAX_HTTP_BODY_BYTES) {
  const rawContentLength = req.headers["content-length"];
  if (typeof rawContentLength === "string" && POSITIVE_INT_RE.test(rawContentLength.trim())) {
    const declared = Number(rawContentLength.trim());
    if (declared > maxBytes) {
      return {
        ok: false,
        status: 413,
        closeConnection: true,
        error: {
          code: "PAYLOAD_TOO_LARGE",
          message: `Request body exceeds ${maxBytes} bytes.`,
        },
      };
    }
  }

  const chunks = [];
  let total = 0;
  let oversized = false;
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        oversized = true;
        break;
      }
      chunks.push(buf);
    }
  } catch {
    return {
      ok: false,
      status: 400,
      closeConnection: false,
      error: { code: "BODY_STREAM_ERROR", message: "Failed to read request body stream." },
    };
  }

  if (oversized) {
    return {
      ok: false,
      status: 413,
      closeConnection: true,
      error: {
        code: "PAYLOAD_TOO_LARGE",
        message: `Request body exceeds ${maxBytes} bytes.`,
      },
    };
  }

  return { ok: true, status: 200, buffer: Buffer.concat(chunks) };
}

function resolveUpstreamErrorStatus(rawStatus) {
  return typeof rawStatus === "number" && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 502;
}

/**
 * Dispatch an HTTP request against a `VnCustomsCoChecker` instance.
 */
export async function handleCheckerHttpRequest(
  checker,
  req,
  res,
  {
    maxBodyBytes = MAX_HTTP_BODY_BYTES,
    requireWebhookSignature = false,
    nowMs = () => Date.now(),
  } = {},
) {
  const secrets = checker.getSecretsToRedact();
  const sendJson = (status, body, extraHeaders = {}) => {
    if (res.writableEnded) return;
    const safeBody = redactSecrets(body, secrets);
    res.writeHead(status, {
      ...buildSecurityHeaders({ noStore: true }),
      ...extraHeaders,
    });
    res.end(JSON.stringify(safeBody));
  };

  const sendText = (status, text, contentType, extraHeaders = {}) => {
    if (res.writableEnded) return;
    res.writeHead(status, {
      ...buildSecurityHeaders({ noStore: true, contentType }),
      ...extraHeaders,
    });
    res.end(redactSecrets(text, secrets));
  };

  // Pre-HTTP dos_sk_ leak guard on inbound URL & headers
  if (containsDosApiKey(req.url) || containsDosApiKey(req.headers)) {
    sendJson(400, {
      ok: false,
      error: {
        code: "CLIENT_API_KEY_FORBIDDEN",
        message:
          "Client requests must never carry a dos_sk_ API key in headers or URL; DOS_API_KEY stays strictly server-side.",
      },
      disclaimer: BILINGUAL_DISCLAIMER,
    });
    return;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
  } catch {
    sendJson(400, {
      ok: false,
      error: { code: "INVALID_REQUEST_URL", message: "Malformed request URL." },
      disclaimer: BILINGUAL_DISCLAIMER,
    });
    return;
  }

  const method = (req.method ?? "GET").toUpperCase();
  const pathname = parsedUrl.pathname;
  const currentNowMs = typeof nowMs === "function" ? nowMs() : Number(nowMs);

  // 1. Health check
  if (pathname === "/healthz") {
    if (method !== "GET") {
      sendJson(
        405,
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported." } },
        { Allow: "GET" },
      );
      return;
    }
    sendJson(200, {
      ok: true,
      service: "vn-customs-logistics-co-checker",
      version: PACKAGE_VERSION,
      offline: checker.offline,
      regimes_supported: HS_TARIFF_REGIMES.length,
    });
    return;
  }

  const enforceWebhookAuth = (rawBodyBuf = Buffer.alloc(0)) => {
    if (!requireWebhookSignature) return true;
    const sigCheck = verifyWebhookSignature({
      secret: checker.webhookSecret,
      rawBody: rawBodyBuf,
      headers: req.headers,
      method,
      path: `${pathname}${parsedUrl.search}`,
      nowMs: currentNowMs,
    });
    if (!sigCheck.ok) {
      sendJson(sigCheck.status, {
        ok: false,
        error: { code: sigCheck.code, message: sigCheck.message },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return false;
    }
    return true;
  };

  // 2. Batch VNACCS / Commercial Invoice CSV or JSON checker
  if (pathname === "/v1/customs/check") {
    if (method !== "POST") {
      sendJson(
        405,
        {
          ok: false,
          error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is supported." },
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        { Allow: "POST" },
      );
      return;
    }

    const rawRes = await readBoundedRawBody(req, maxBodyBytes);
    if (!rawRes.ok) {
      if (rawRes.closeConnection) closeExcessStreamAfterResponse(req, res);
      sendJson(
        rawRes.status,
        { ok: false, error: rawRes.error, disclaimer: BILINGUAL_DISCLAIMER },
        rawRes.closeConnection ? { Connection: "close" } : {},
      );
      return;
    }

    if (containsDosApiKey(rawRes.buffer)) {
      sendJson(400, {
        ok: false,
        error: {
          code: "CLIENT_API_KEY_FORBIDDEN",
          message: "Request body must never contain a dos_sk_ API key.",
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    if (!enforceWebhookAuth(rawRes.buffer)) {
      return;
    }

    const rawText = rawRes.buffer.toString("utf8");
    const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
    const inputFormat = contentType.includes("text/csv")
      ? "csv"
      : contentType.includes("application/json")
        ? "json"
        : "auto";
    const outputFormat = (parsedUrl.searchParams.get("format") ?? "json").trim().toLowerCase();
    const verifyCitations = parsedUrl.searchParams.get("verify_citations") === "true";

    try {
      const report = await checker.checkBatch(rawText, {
        format: inputFormat,
        verifyStatutoryCitations: verifyCitations,
        nowMs: currentNowMs,
      });

      if (outputFormat === "csv") {
        sendText(200, formatCsvReport(report, secrets), "text/csv; charset=utf-8");
        return;
      }
      if (outputFormat === "markdown" || outputFormat === "md") {
        sendText(200, formatMarkdownReport(report, secrets), "text/markdown; charset=utf-8");
        return;
      }
      sendJson(200, report);
      return;
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: {
          code: "INVALID_SHIPMENT_BATCH",
          message: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
  }

  // 3. HS Code Search (`GET /v1/customs/hs-codes`)
  if (pathname === "/v1/customs/hs-codes") {
    if (method !== "GET") {
      sendJson(
        405,
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported." } },
        { Allow: "GET" },
      );
      return;
    }
    if (!enforceWebhookAuth()) {
      return;
    }
    const result = await checker.searchHsCodes(
      {
        q: parsedUrl.searchParams.get("q") ?? undefined,
        chapter: parsedUrl.searchParams.get("chapter") ?? undefined,
        level: parsedUrl.searchParams.get("level") ?? undefined,
        regime: parsedUrl.searchParams.get("regime") ?? undefined,
        as_of: parsedUrl.searchParams.get("as_of") ?? undefined,
        page: parsedUrl.searchParams.get("page") ?? undefined,
        limit: parsedUrl.searchParams.get("limit") ?? undefined,
      },
      { nowMs: currentNowMs },
    );
    if (!result.ok) {
      sendJson(resolveUpstreamErrorStatus(result.status), {
        ok: false,
        error: result.error,
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    sendJson(200, { ok: true, ...result.data, disclaimer: BILINGUAL_DISCLAIMER });
    return;
  }

  // 3b. HS Code Tariff Calculator (`POST /v1/customs/hs-codes/calculate`)
  if (pathname === "/v1/customs/hs-codes/calculate") {
    if (method !== "POST") {
      sendJson(
        405,
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is supported." } },
        { Allow: "POST" },
      );
      return;
    }
    const rawRes = await readBoundedRawBody(req, maxBodyBytes);
    if (!rawRes.ok) {
      if (rawRes.closeConnection) closeExcessStreamAfterResponse(req, res);
      sendJson(
        rawRes.status,
        { ok: false, error: rawRes.error, disclaimer: BILINGUAL_DISCLAIMER },
        rawRes.closeConnection ? { Connection: "close" } : {},
      );
      return;
    }
    if (containsDosApiKey(rawRes.buffer)) {
      sendJson(400, {
        ok: false,
        error: {
          code: "CLIENT_API_KEY_FORBIDDEN",
          message: "Request body must never contain a dos_sk_ API key.",
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    if (!enforceWebhookAuth(rawRes.buffer)) {
      return;
    }
    let body;
    try {
      body = JSON.parse(rawRes.buffer.toString("utf8"));
    } catch {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_JSON", message: "Request body is not valid JSON." },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    const result = await checker.calculateHsTariff(body, { nowMs: currentNowMs });
    if (!result.ok) {
      sendJson(resolveUpstreamErrorStatus(result.status), {
        ok: false,
        error: result.error,
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    sendJson(200, { ok: true, ...result.data, disclaimer: BILINGUAL_DISCLAIMER });
    return;
  }

  // 4. HS Code Tariff Detail (`GET /v1/customs/hs-codes/:code` or `/:code/tariff`)
  if (pathname.startsWith("/v1/customs/hs-codes/")) {
    if (method !== "GET") {
      sendJson(
        405,
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported." } },
        { Allow: "GET" },
      );
      return;
    }
    if (!enforceWebhookAuth()) {
      return;
    }
    const rest = pathname.slice("/v1/customs/hs-codes/".length);
    const segments = rest.split("/").filter(Boolean);
    if (segments.length === 0 || segments.length > 2 || (segments.length === 2 && segments[1] !== "tariff")) {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_HS_ROUTE", message: "Expected /v1/customs/hs-codes/:code or /:code/tariff." },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    let decodedCode;
    try {
      decodedCode = decodeURIComponent(segments[0]);
    } catch {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_HS_CODE", message: "Malformed percent-encoding in HS code." },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    const result = await checker.getHsTariff(decodedCode, {
      regime: parsedUrl.searchParams.get("regime") ?? undefined,
      asOf: parsedUrl.searchParams.get("as_of") ?? undefined,
      nowMs: currentNowMs,
    });
    if (!result.ok) {
      sendJson(resolveUpstreamErrorStatus(result.status), {
        ok: false,
        error: result.error,
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    sendJson(200, { ok: true, ...result.data, disclaimer: BILINGUAL_DISCLAIMER });
    return;
  }

  // 5. DVCQG TTHC Procedure Lookup (`GET /v1/customs/procedures/:code`)
  if (pathname.startsWith("/v1/customs/procedures/")) {
    if (method !== "GET") {
      sendJson(
        405,
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported." } },
        { Allow: "GET" },
      );
      return;
    }
    if (!enforceWebhookAuth()) {
      return;
    }
    const rawSegment = pathname.slice("/v1/customs/procedures/".length);
    if (!rawSegment || rawSegment.includes("/")) {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_PROCEDURE_CODE", message: "Invalid TTHC procedure code path segment." },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    let decoded;
    try {
      decoded = decodeURIComponent(rawSegment);
    } catch {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_PROCEDURE_CODE", message: "Malformed percent-encoding in TTHC code." },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    const result = await checker.getProcedure(decoded, {
      asOfDate: parsedUrl.searchParams.get("as_of_date") ?? undefined,
      nowMs: currentNowMs,
    });
    if (!result.ok) {
      sendJson(resolveUpstreamErrorStatus(result.status), {
        ok: false,
        error: result.error,
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    sendJson(200, { ok: true, ...result.data, disclaimer: BILINGUAL_DISCLAIMER });
    return;
  }

  // 6. Citation & VBHN Verification (`POST /v1/customs/citations/verify`)
  if (pathname === "/v1/customs/citations/verify") {
    if (method !== "POST") {
      sendJson(
        405,
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is supported." } },
        { Allow: "POST" },
      );
      return;
    }
    const rawRes = await readBoundedRawBody(req, maxBodyBytes);
    if (!rawRes.ok) {
      if (rawRes.closeConnection) closeExcessStreamAfterResponse(req, res);
      sendJson(
        rawRes.status,
        { ok: false, error: rawRes.error, disclaimer: BILINGUAL_DISCLAIMER },
        rawRes.closeConnection ? { Connection: "close" } : {},
      );
      return;
    }
    if (containsDosApiKey(rawRes.buffer)) {
      sendJson(400, {
        ok: false,
        error: {
          code: "CLIENT_API_KEY_FORBIDDEN",
          message: "Request body must never contain a dos_sk_ API key.",
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    if (!enforceWebhookAuth(rawRes.buffer)) {
      return;
    }
    let body;
    try {
      body = JSON.parse(rawRes.buffer.toString("utf8"));
    } catch {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_JSON", message: "Request body is not valid JSON." },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    const result = await checker.verifyCitation(body, { nowMs: currentNowMs });
    if (!result.ok) {
      sendJson(resolveUpstreamErrorStatus(result.status), {
        ok: false,
        error: result.error,
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    sendJson(200, { ok: true, ...result.data, disclaimer: BILINGUAL_DISCLAIMER });
    return;
  }

  sendJson(404, {
    ok: false,
    error: { code: "NOT_FOUND", message: "Route not found." },
    disclaimer: BILINGUAL_DISCLAIMER,
  });
}

/**
 * Create a hardened zero-dependency Node `http.Server` for Vietnam Customs HS & FTA C/O checks.
 */
export function createCustomsCheckerHttpServer(checkerOrConfig = {}, serverOptions = {}) {
  const isInstance = checkerOrConfig instanceof VnCustomsCoChecker;
  const checker = isInstance ? checkerOrConfig : new VnCustomsCoChecker(checkerOrConfig);
  const maxBodyBytes = serverOptions.maxBodyBytes ?? MAX_HTTP_BODY_BYTES;
  const requireWebhookSignature =
    serverOptions.requireWebhookSignature !== undefined
      ? Boolean(serverOptions.requireWebhookSignature)
      : Boolean(checker.webhookSecret);
  if (requireWebhookSignature) {
    assertStrongSecret(checker.webhookSecret, "CHECKER_WEBHOOK_SECRET");
  }
  const nowMs = serverOptions.nowMs ?? (() => Date.now());

  return http.createServer((req, res) => {
    void handleCheckerHttpRequest(checker, req, res, {
      maxBodyBytes,
      requireWebhookSignature,
      nowMs,
    }).catch((err) => {
      if (!res.headersSent) {
        res.writeHead(500, buildSecurityHeaders({ noStore: true }));
        res.end(
          JSON.stringify(
            redactSecrets(
              {
                ok: false,
                error: {
                  code: "INTERNAL_SERVER_ERROR",
                  message: err instanceof Error ? err.message : String(err),
                },
                disclaimer: BILINGUAL_DISCLAIMER,
              },
              checker.getSecretsToRedact(),
            ),
          ),
        );
      }
    });
  });
}
