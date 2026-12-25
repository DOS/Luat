/**
 * Zero-dependency Node.js >= 20 HTTP server for `examples/vn-accounting-einvoice-bridge`.
 *
 * Security controls:
 * - Pre-HTTP `dos_sk_` API key leak prevention across inbound URL, headers, and body
 * - Strict `Content-Length` pre-check + streaming body byte cap (413 PAYLOAD_TOO_LARGE)
 * - Constant-time HMAC-SHA256 verification for DOS Legal Watch (`X-DOS-Legal-*`) and
 *   MISA AMIS / Fast Accounting / Base.vn platform webhooks
 * - Fail-closed `requireLegalWatchActionHandler: true` by default
 * - Deep secret redaction & hardened HTTP security headers (`Cache-Control: no-store`, etc.)
 *
 * Bind to `127.0.0.1` by default and place behind an authenticated internal TLS gateway.
 *
 * @license Apache-2.0
 */

import http from "node:http";
import { VnAccountingComplianceBridge } from "./bridge.mjs";
import {
  BILINGUAL_DISCLAIMER,
  MAX_HTTP_BODY_BYTES,
  PACKAGE_VERSION,
  buildSecurityHeaders,
  containsDosApiKey,
  redactSecrets,
  verifyPlatformWebhookSignature,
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

function resolveServerRequireActionHandler(bridge, serverOptions = {}) {
  if (serverOptions && serverOptions.requireLegalWatchActionHandler !== undefined) {
    return Boolean(serverOptions.requireLegalWatchActionHandler);
  }
  if (serverOptions && serverOptions.auditOnly === true) {
    return false;
  }
  if (bridge._explicitRequireActionHandler) {
    return Boolean(bridge.requireLegalWatchActionHandler);
  }
  if (bridge.auditOnly === true) {
    return false;
  }
  return true;
}

const PLATFORM_ROUTES = Object.freeze({
  "/v1/bridge/misa-amis/webhook": "misa_amis",
  "/v1/bridge/fast-accounting/webhook": "fast_accounting",
  "/v1/bridge/base-vn/webhook": "base_vn",
});

function resolveUpstreamErrorStatus(rawStatus) {
  return typeof rawStatus === "number" && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 502;
}

/**
 * Dispatch an HTTP request against a `VnAccountingComplianceBridge` instance.
 */
export async function handleBridgeHttpRequest(
  bridge,
  req,
  res,
  {
    requireLegalWatchActionHandler,
    requirePlatformTimestamp = true,
    maxBodyBytes = MAX_HTTP_BODY_BYTES,
    nowMs = () => Date.now(),
  } = {},
) {
  const secrets = bridge.getSecretsToRedact();
  const sendJson = (status, body, extraHeaders = {}) => {
    if (res.writableEnded) return;
    const safeBody = redactSecrets(body, secrets);
    res.writeHead(status, {
      ...buildSecurityHeaders({ noStore: true }),
      ...extraHeaders,
    });
    res.end(JSON.stringify(safeBody));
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
      service: "vn-accounting-einvoice-bridge",
      version: PACKAGE_VERSION,
      offline: bridge.offline,
      platforms: ["misa_amis", "fast_accounting", "base_vn"],
    });
    return;
  }

  // 2. Platform webhooks (MISA AMIS, Fast Accounting, Base.vn)
  if (Object.hasOwn(PLATFORM_ROUTES, pathname)) {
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
          message: "Webhook payload must never contain a dos_sk_ API key.",
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    const platform = PLATFORM_ROUTES[pathname];
    const secret = bridge.platformSecrets[platform];
    const verification = verifyPlatformWebhookSignature({
      platform,
      secret,
      rawBody: rawRes.buffer,
      headers: req.headers,
      replayCache: bridge.replayCache,
      nowMs: currentNowMs,
      toleranceSeconds: bridge.replayToleranceSeconds,
      requireTimestamp: requirePlatformTimestamp,
      markInFlight: true,
    });

    if (!verification.ok) {
      sendJson(verification.status, {
        ok: false,
        error: { code: verification.code, message: verification.message },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    try {
      const responsePayload = await bridge.handlePlatformEvent(platform, verification.payload, {
        nowMs: currentNowMs,
      });
      const isUpstreamErr = (entry) =>
        entry?.ok === false && String(entry?.error?.code ?? "").startsWith("UPSTREAM_");
      const recordHasTransientFailure = (rec) =>
        isUpstreamErr(rec?.vendor_risk) ||
        (Array.isArray(rec?.citation_checks) && rec.citation_checks.some(isUpstreamErr)) ||
        (Array.isArray(rec?.citations) && rec.citations.some(isUpstreamErr)) ||
        (Array.isArray(rec?.tthc_checks) && rec.tthc_checks.some(isUpstreamErr)) ||
        (Array.isArray(rec?.tthc_alerts) && rec.tthc_alerts.some(isUpstreamErr));
      const hasTransientUpstreamFailure =
        recordHasTransientFailure(responsePayload) ||
        (Array.isArray(responsePayload?.results) &&
          responsePayload.results.some(recordHasTransientFailure));
      if (verification.deliveryId) {
        if (hasTransientUpstreamFailure) {
          bridge.replayCache.delete(verification.deliveryId);
        } else {
          bridge.replayCache.markDone(verification.deliveryId, currentNowMs);
        }
      }
      sendJson(200, { ok: true, ...responsePayload });
    } catch (err) {
      if (verification.deliveryId) {
        bridge.replayCache.delete(verification.deliveryId);
      }
      sendJson(500, {
        ok: false,
        error: {
          code: "PLATFORM_WEBHOOK_PROCESSING_FAILED",
          message: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
    }
    return;
  }

  // 3. DOS Legal Watch webhook (`X-DOS-Legal-*`)
  if (pathname === "/v1/bridge/webhooks/dos-legal") {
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
          message: "Webhook payload must never contain a dos_sk_ API key.",
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    const result = await bridge.handleDosLegalWebhook({
      rawBody: rawRes.buffer,
      headers: req.headers,
      nowMs: currentNowMs,
      requireActionHandler: requireLegalWatchActionHandler,
    });
    sendJson(result.status ?? 500, result);
    return;
  }

  // 4. Citation & VBHN verification route
  if (pathname === "/v1/bridge/citations/verify") {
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
    const result = await bridge.verifyCitation(body);
    if (!result.ok) {
      sendJson(resolveUpstreamErrorStatus(result.status), {
        ok: false,
        error: result.error,
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    sendJson(200, { ok: true, ...result.data });
    return;
  }

  // 5. DVCQG TTHC Procedures search & detail (canonical /procedures + /tthc alias)
  if (pathname === "/v1/bridge/procedures" || pathname === "/v1/bridge/tthc") {
    if (method !== "GET") {
      sendJson(
        405,
        {
          ok: false,
          error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported." },
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        { Allow: "GET" },
      );
      return;
    }
    const params = {};
    for (const key of ["q", "level"]) {
      const value = parsedUrl.searchParams.get(key);
      if (value !== null) params[key] = value;
    }
    const result = await bridge.searchProcedures(params, { nowMs: currentNowMs });
    if (!result.ok) {
      sendJson(resolveUpstreamErrorStatus(result.status), {
        ok: false,
        error: result.error,
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    sendJson(200, { ok: true, ...result.data });
    return;
  }

  const procPrefix = pathname.startsWith("/v1/bridge/procedures/")
    ? "/v1/bridge/procedures/"
    : pathname.startsWith("/v1/bridge/tthc/")
      ? "/v1/bridge/tthc/"
      : null;

  if (procPrefix) {
    if (method !== "GET") {
      sendJson(
        405,
        {
          ok: false,
          error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported." },
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        { Allow: "GET" },
      );
      return;
    }
    const rawSegment = pathname.slice(procPrefix.length);
    if (!rawSegment || rawSegment.includes("/")) {
      sendJson(400, {
        ok: false,
        error: {
          code: "INVALID_PROCEDURE_CODE_OR_SLUG",
          message: "Invalid TTHC procedure code path segment.",
        },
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
        error: {
          code: "INVALID_PROCEDURE_CODE_OR_SLUG",
          message: "Malformed percent-encoding in TTHC code.",
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    const asOfDate = parsedUrl.searchParams.get("as_of_date");
    const result = await bridge.getProcedure(decoded, {
      asOfDate: asOfDate ?? undefined,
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
    sendJson(200, { ok: true, ...result.data });
    return;
  }

  sendJson(404, {
    ok: false,
    error: { code: "NOT_FOUND", message: "Route not found." },
    disclaimer: BILINGUAL_DISCLAIMER,
  });
}

/**
 * Create a hardened zero-dependency Node `http.Server` for MISA AMIS, Fast Accounting,
 * Base.vn, and DOS Legal Watch compliance webhooks.
 */
export function createBridgeHttpServer(bridgeOrConfig = {}, serverOptions = {}) {
  const isBridgeInstance = bridgeOrConfig instanceof VnAccountingComplianceBridge;
  const bridge = isBridgeInstance
    ? bridgeOrConfig
    : new VnAccountingComplianceBridge({
        requireLegalWatchActionHandler:
          bridgeOrConfig?.requireLegalWatchActionHandler !== undefined
            ? Boolean(bridgeOrConfig.requireLegalWatchActionHandler)
            : bridgeOrConfig?.auditOnly !== true,
        ...bridgeOrConfig,
      });
  const requireLegalWatchActionHandler = resolveServerRequireActionHandler(bridge, serverOptions);
  const requirePlatformTimestamp =
    serverOptions.requirePlatformTimestamp !== undefined
      ? Boolean(serverOptions.requirePlatformTimestamp)
      : true;
  const maxBodyBytes = serverOptions.maxBodyBytes ?? MAX_HTTP_BODY_BYTES;
  const nowMs = serverOptions.nowMs ?? (() => Date.now());

  return http.createServer((req, res) => {
    void handleBridgeHttpRequest(bridge, req, res, {
      requireLegalWatchActionHandler,
      requirePlatformTimestamp,
      maxBodyBytes,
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
              bridge.getSecretsToRedact(),
            ),
          ),
        );
      }
    });
  });
}
