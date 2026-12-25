/**
 * Zero-dependency Node.js >= 20 loopback HTTP server for
 * `examples/vn-healthcare-cosmetics-dvcqg-compliance`.
 *
 * Security controls:
 * - Pre-HTTP `dos_sk_` API key leak rejection across inbound URL, headers, raw body & JSON values
 * - Node `>=20.0.0` safe request streaming (`typeof req.iterator === "function"` + fallback)
 * - Strict `Content-Length` pre-check + streaming byte cap (`413 PAYLOAD_TOO_LARGE`)
 * - Graceful `req.destroy()` after response finish on oversized payloads & when `res.headersSent`
 * - Optional constant-time HMAC-SHA256 webhook signature enforcement (`X-Compliance-Signature`)
 * - Deep secret redaction & hardened HTTP security headers (`Cache-Control: no-store`, etc.)
 *
 * Binds `127.0.0.1` by default — place behind an authenticated internal TLS gateway in production.
 *
 * @license Apache-2.0
 */

import http from "node:http";
import { PRODUCT_CATEGORIES, VnHealthcareDvcqgAuditor, parseOptionalBoolean } from "./auditor.mjs";
import {
  buildSarifReport,
  formatCsvReport,
  formatMarkdownReport,
} from "./reporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  MAX_HTTP_BODY_BYTES,
  PACKAGE_VERSION,
  TOOL_NAME,
  assertStrongSecret,
  buildSecurityHeaders,
  containsDosApiKey,
  formatVietnamIsoDate,
  redactObjectDeep,
  redactSecrets,
  validateIsoDate,
  verifyWebhookSignature,
} from "./security.mjs";

const POSITIVE_INT_RE = /^\d+$/;
const VALID_HTTP_FORMATS = new Set(["json", "markdown", "md", "csv", "sarif"]);
const VALID_HTTP_LANGS = new Set(["en", "vi", "bilingual"]);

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
    if (typeof req.iterator === "function") {
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.byteLength;
        if (total > maxBytes) {
          oversized = true;
          break;
        }
        chunks.push(buf);
      }
    } else if (typeof req.on === "function") {
      await new Promise((resolveRead, rejectRead) => {
        const cleanup = () => {
          req.off?.("data", onData);
          req.off?.("end", onEnd);
          req.off?.("error", onError);
          req.off?.("aborted", onAborted);
        };
        const onData = (chunk) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.byteLength;
          if (total > maxBytes) {
            oversized = true;
            cleanup();
            req.pause?.();
            resolveRead();
            return;
          }
          chunks.push(buf);
        };
        const onEnd = () => {
          cleanup();
          resolveRead();
        };
        const onError = (err) => {
          cleanup();
          rejectRead(err);
        };
        const onAborted = () => {
          cleanup();
          rejectRead(new Error("Request aborted"));
        };
        req.on("data", onData);
        req.on("end", onEnd);
        req.on("error", onError);
        req.on("aborted", onAborted);
      });
    } else {
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.byteLength;
        if (total > maxBytes) {
          oversized = true;
          break;
        }
        chunks.push(buf);
      }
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

function sanitizeInlineFilename(raw) {
  if (typeof raw !== "string" || !raw.trim()) return "inline-ad-copy.md";
  const cleaned = raw
    .trim()
    .replace(/[\u0000-\u001F\u007F`\\]/g, "")
    .replace(/^\/+/, "")
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== "..")
    .join("/")
    .slice(0, 128);
  return cleaned || "inline-ad-copy.md";
}

function resolveUpstreamErrorStatus(rawStatus) {
  return typeof rawStatus === "number" && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 502;
}

/**
 * Dispatch an HTTP request against a `VnHealthcareDvcqgAuditor` instance.
 */
export async function handleHealthcareHttpRequest(
  auditor,
  req,
  res,
  {
    maxBodyBytes = MAX_HTTP_BODY_BYTES,
    requireWebhookSignature = false,
    defaultAsOfDate = null,
    nowMs = () => Date.now(),
  } = {},
) {
  const secrets = auditor.getSecretsToRedact();

  const sendJson = (status, body, extraHeaders = {}) => {
    if (res.writableEnded) return;
    const safeBody = redactObjectDeep(body, secrets);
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
      service: TOOL_NAME,
      version: PACKAGE_VERSION,
      offline: auditor.offline,
      categories: PRODUCT_CATEGORIES,
    });
    return;
  }

  const enforceWebhookAuth = (rawBodyBuf = Buffer.alloc(0)) => {
    if (!requireWebhookSignature) return true;
    const sigCheck = verifyWebhookSignature({
      secret: auditor.webhookSecret,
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

  const resolveRequestAsOfDate = (bodyDate = null) => {
    const queryDate = (parsedUrl.searchParams.get("as_of_date") || "").trim();
    const raw = queryDate || bodyDate || defaultAsOfDate;
    return raw ? validateIsoDate(raw, "as_of_date") : formatVietnamIsoDate(new Date(currentNowMs));
  };

  const respondWithFormat = (report, format, lang) => {
    if (format === "csv") {
      sendText(200, formatCsvReport(report, { secretsToRedact: secrets }), "text/csv; charset=utf-8");
      return;
    }
    if (format === "markdown" || format === "md") {
      sendText(
        200,
        formatMarkdownReport(report, { lang, secretsToRedact: secrets }),
        "text/markdown; charset=utf-8",
      );
      return;
    }
    if (format === "sarif") {
      sendJson(200, buildSarifReport(report, { lang, secretsToRedact: secrets }));
      return;
    }
    sendJson(200, report);
  };

  // 2. Product Dossiers Batch Audit (`POST /v1/healthcare/audit/dossiers`)
  if (pathname === "/v1/healthcare/audit/dossiers") {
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
    if (!enforceWebhookAuth(rawRes.buffer)) return;

    const rawText = rawRes.buffer.toString("utf8");
    const cleanText = rawText.startsWith("\uFEFF") ? rawText.slice(1) : rawText;
    const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
    const inputFormat = contentType.includes("text/csv")
      ? "csv"
      : contentType.includes("application/json")
        ? "json"
        : "auto";
    const outputFormat = (parsedUrl.searchParams.get("format") ?? "json").trim().toLowerCase();
    const lang = (parsedUrl.searchParams.get("lang") ?? "bilingual").trim().toLowerCase();
    if (!VALID_HTTP_FORMATS.has(outputFormat) || !VALID_HTTP_LANGS.has(lang)) {
      sendJson(400, {
        ok: false,
        error: {
          code: "INVALID_QUERY_PARAM",
          message: `Unsupported format="${outputFormat}" or lang="${lang}" (expected format=json|markdown|md|csv|sarif, lang=bilingual|en|vi).`,
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    if (
      inputFormat === "json" ||
      cleanText.trimStart().startsWith("{") ||
      cleanText.trimStart().startsWith("[")
    ) {
      try {
        const decoded = JSON.parse(cleanText);
        if (containsDosApiKey(decoded)) {
          sendJson(400, {
            ok: false,
            error: {
              code: "CLIENT_API_KEY_FORBIDDEN",
              message: "Request JSON must never contain a dos_sk_ API key (raw or escaped).",
            },
            disclaimer: BILINGUAL_DISCLAIMER,
          });
          return;
        }
      } catch {
        // handled cleanly by parser below
      }
    }

    try {
      const explicitQueryDate = parsedUrl.searchParams.get("as_of_date");
      const asOfDate = explicitQueryDate ? validateIsoDate(explicitQueryDate, "as_of_date") : null;
      const fallbackAsOfDate = defaultAsOfDate
        ? validateIsoDate(defaultAsOfDate, "as_of_date")
        : null;
      const report = await auditor.auditDossierBatch(rawText, {
        format: inputFormat,
        asOfDate,
        fallbackAsOfDate,
        nowMs: currentNowMs,
      });
      respondWithFormat(report, outputFormat, lang);
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: {
          code: "INVALID_DOSSIER_BATCH",
          message: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
    }
    return;
  }

  // 3. Ad / Labeling Copy Audit (`POST /v1/healthcare/audit/copy`)
  if (pathname === "/v1/healthcare/audit/copy") {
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
    if (!enforceWebhookAuth(rawRes.buffer)) return;

    const outputFormat = (parsedUrl.searchParams.get("format") ?? "json").trim().toLowerCase();
    const lang = (parsedUrl.searchParams.get("lang") ?? "bilingual").trim().toLowerCase();
    if (!VALID_HTTP_FORMATS.has(outputFormat) || !VALID_HTTP_LANGS.has(lang)) {
      sendJson(400, {
        ok: false,
        error: {
          code: "INVALID_QUERY_PARAM",
          message: `Unsupported format="${outputFormat}" or lang="${lang}" (expected format=json|markdown|md|csv|sarif, lang=bilingual|en|vi).`,
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
    const mediaType = contentType.split(";")[0].trim();
    const ALLOWED_COPY_MEDIA_TYPES = new Set(["", "application/json", "text/plain", "text/markdown"]);
    if (!ALLOWED_COPY_MEDIA_TYPES.has(mediaType)) {
      sendJson(415, {
        ok: false,
        error: {
          code: "UNSUPPORTED_MEDIA_TYPE",
          message: `Unsupported Content-Type "${mediaType}" (expected application/json, text/plain, or text/markdown).`,
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    const rawText = rawRes.buffer.toString("utf8");
    const cleanText = rawText.startsWith("\uFEFF") ? rawText.slice(1) : rawText;

    let text = cleanText;
    let filename = "inline-ad-copy.md";
    let category = parsedUrl.searchParams.get("category") ?? null;
    let hasAdvertising = false;
    try {
      const qAd = parsedUrl.searchParams.get("has_advertising");
      if (qAd !== null) {
        hasAdvertising = parseOptionalBoolean(qAd, "has_advertising", false);
      }
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_COPY_AUDIT_REQUEST", message: err.message },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    let bodyAsOfDate = null;

    if (
      mediaType === "application/json" ||
      ((mediaType === "" || mediaType === "text/plain") && cleanText.trimStart().startsWith("{"))
    ) {
      let body;
      try {
        body = JSON.parse(cleanText);
      } catch {
        sendJson(400, {
          ok: false,
          error: { code: "INVALID_JSON", message: "Request body is not valid JSON." },
          disclaimer: BILINGUAL_DISCLAIMER,
        });
        return;
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        sendJson(400, {
          ok: false,
          error: { code: "INVALID_PAYLOAD", message: "Request body must be a JSON object." },
          disclaimer: BILINGUAL_DISCLAIMER,
        });
        return;
      }
      if (containsDosApiKey(body)) {
        sendJson(400, {
          ok: false,
          error: {
            code: "CLIENT_API_KEY_FORBIDDEN",
            message: "Request JSON must never contain a dos_sk_ API key (raw or escaped).",
          },
          disclaimer: BILINGUAL_DISCLAIMER,
        });
        return;
      }
      const ALLOWED_COPY_BODY_KEYS = new Set([
        "text",
        "filename",
        "category",
        "has_advertising",
        "as_of_date",
      ]);
      const unknownCopyKeys = Object.keys(body).filter((k) => !ALLOWED_COPY_BODY_KEYS.has(k));
      if (unknownCopyKeys.length > 0) {
        sendJson(400, {
          ok: false,
          error: {
            code: "UNKNOWN_PAYLOAD_FIELD",
            message: `Unrecognized JSON field(s): ${unknownCopyKeys.join(", ")} (allowed: text, filename, category, has_advertising, as_of_date).`,
          },
          disclaimer: BILINGUAL_DISCLAIMER,
        });
        return;
      }
      if (typeof body.text !== "string" || !body.text.trim()) {
        sendJson(400, {
          ok: false,
          error: { code: "MISSING_COPY_TEXT", message: 'JSON body must include non-empty "text".' },
          disclaimer: BILINGUAL_DISCLAIMER,
        });
        return;
      }
      text = body.text;
      filename = sanitizeInlineFilename(body.filename);
      if (body.category !== undefined) category = body.category;
      if (body.has_advertising !== undefined && body.has_advertising !== null) {
        try {
          hasAdvertising = parseOptionalBoolean(body.has_advertising, "has_advertising", false);
        } catch (err) {
          sendJson(400, {
            ok: false,
            error: { code: "INVALID_COPY_AUDIT_REQUEST", message: err.message },
            disclaimer: BILINGUAL_DISCLAIMER,
          });
          return;
        }
      }
      if (body.as_of_date) bodyAsOfDate = body.as_of_date;
    }

    try {
      const asOfDate = resolveRequestAsOfDate(bodyAsOfDate);
      const report = await auditor.auditCopyText(text, {
        relPath: filename,
        category,
        hasAdvertising,
        asOfDate,
        nowMs: currentNowMs,
      });
      respondWithFormat(report, outputFormat, lang);
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: {
          code: "INVALID_COPY_AUDIT_REQUEST",
          message: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
    }
    return;
  }

  // 4. DVCQG TTHC Procedure Lookup (`GET /v1/healthcare/procedures/:code`)
  if (pathname.startsWith("/v1/healthcare/procedures/")) {
    if (method !== "GET") {
      sendJson(
        405,
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported." } },
        { Allow: "GET" },
      );
      return;
    }
    if (!enforceWebhookAuth()) return;

    const rawSegment = pathname.slice("/v1/healthcare/procedures/".length);
    if (!rawSegment || rawSegment.includes("/")) {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_PROCEDURE_CODE", message: "Invalid TTHC procedure code segment." },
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

    let asOfDate;
    try {
      asOfDate = resolveRequestAsOfDate();
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_AS_OF_DATE", message: err.message },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    const result = await auditor.getProcedure(decoded, { asOfDate, nowMs: currentNowMs });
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

  // 5. HS Code & FTA Tariff Lookup (`GET /v1/healthcare/hs-codes/:code`)
  if (pathname.startsWith("/v1/healthcare/hs-codes/")) {
    if (method !== "GET") {
      sendJson(
        405,
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported." } },
        { Allow: "GET" },
      );
      return;
    }
    if (!enforceWebhookAuth()) return;

    const rawSegment = pathname.slice("/v1/healthcare/hs-codes/".length);
    if (!rawSegment || rawSegment.includes("/")) {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_HS_CODE", message: "Invalid HS code path segment." },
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
        error: { code: "INVALID_HS_CODE", message: "Malformed percent-encoding in HS code." },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    let asOfDate;
    try {
      asOfDate = resolveRequestAsOfDate();
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_AS_OF_DATE", message: err.message },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    const result = await auditor.getHsCode(decoded, {
      regime: parsedUrl.searchParams.get("regime") ?? null,
      asOfDate,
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

  // 6. Citation Verification (`POST /v1/healthcare/citations/verify`)
  if (pathname === "/v1/healthcare/citations/verify") {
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
    if (!enforceWebhookAuth(rawRes.buffer)) return;

    let body;
    try {
      const rawJsonText = rawRes.buffer.toString("utf8");
      body = JSON.parse(rawJsonText.startsWith("\uFEFF") ? rawJsonText.slice(1) : rawJsonText);
    } catch {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_JSON", message: "Request body is not valid JSON." },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    if (!body || typeof body !== "object" || Array.isArray(body) || containsDosApiKey(body)) {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_PAYLOAD", message: "Invalid JSON object or forbidden key." },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    const citedDocNumber = String(body.cited_doc_number ?? "").trim();
    if (!citedDocNumber) {
      sendJson(400, {
        ok: false,
        error: { code: "MISSING_CITATION", message: "cited_doc_number is required." },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    let asOfDate;
    try {
      asOfDate = resolveRequestAsOfDate(body.as_of_date);
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_AS_OF_DATE", message: err.message },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    try {
      const result = await auditor.verifyCitation(
        { citedDocNumber, claimText: body.claim_text || `Reference to ${citedDocNumber}` },
        asOfDate,
      );
      sendJson(200, { ok: true, result, disclaimer: BILINGUAL_DISCLAIMER });
    } catch (err) {
      sendJson(502, {
        ok: false,
        error: {
          code: "CITATION_VERIFY_FAILED",
          message: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
    }
    return;
  }

  // 7. Point-in-Time Effectiveness (`POST /v1/healthcare/effectiveness`)
  if (pathname === "/v1/healthcare/effectiveness") {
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
    if (!enforceWebhookAuth(rawRes.buffer)) return;

    let body;
    try {
      const rawJsonText = rawRes.buffer.toString("utf8");
      body = JSON.parse(rawJsonText.startsWith("\uFEFF") ? rawJsonText.slice(1) : rawJsonText);
    } catch {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_JSON", message: "Request body is not valid JSON." },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    if (!body || typeof body !== "object" || Array.isArray(body) || containsDosApiKey(body)) {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_PAYLOAD", message: "Invalid JSON object or forbidden key." },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    let asOfDate;
    try {
      asOfDate = resolveRequestAsOfDate(body.as_of_date);
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_AS_OF_DATE", message: err.message },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    const targetUri = body.doc_uri_or_node_uri ?? body.node_uri;
    const resEff = await auditor.checkEffectiveness(targetUri, asOfDate);
    if (!resEff.ok) {
      sendJson(resolveUpstreamErrorStatus(resEff.status), {
        ok: false,
        error: resEff.error,
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    sendJson(200, { ok: true, ...resEff.data, disclaimer: BILINGUAL_DISCLAIMER });
    return;
  }

  sendJson(404, {
    ok: false,
    error: { code: "NOT_FOUND", message: "Route not found." },
    disclaimer: BILINGUAL_DISCLAIMER,
  });
}

/**
 * Create a hardened zero-dependency `http.Server` for Vietnam Healthcare, Cosmetics,
 * Supplements, Pharmacy & Medical Device DVCQG compliance checks.
 */
export function createHealthcareComplianceServer(auditorOrOptions = {}, serverOptions = {}) {
  const auditor =
    auditorOrOptions instanceof VnHealthcareDvcqgAuditor
      ? auditorOrOptions
      : new VnHealthcareDvcqgAuditor(auditorOrOptions);

  const rawOpts =
    auditorOrOptions instanceof VnHealthcareDvcqgAuditor
      ? serverOptions
      : {
          maxBodyBytes: auditorOrOptions.maxBodyBytes,
          requireWebhookSignature: auditorOrOptions.requireWebhookSignature,
          defaultAsOfDate: auditorOrOptions.defaultAsOfDate,
          nowMs: auditorOrOptions.nowMs,
          ...serverOptions,
        };

  // Auto-enforce HMAC signature verification whenever webhookSecret is configured unless explicitly opted out
  const opts = {
    ...rawOpts,
    requireWebhookSignature:
      rawOpts.requireWebhookSignature === undefined
        ? Boolean(auditor.webhookSecret)
        : Boolean(rawOpts.requireWebhookSignature),
  };

  if (opts.requireWebhookSignature) {
    assertStrongSecret(auditor.webhookSecret, "COMPLIANCE_WEBHOOK_SECRET");
  }

  return http.createServer((req, res) => {
    void handleHealthcareHttpRequest(auditor, req, res, opts).catch((err) => {
      if (!res.headersSent) {
        const secrets = auditor.getSecretsToRedact();
        res.writeHead(500, buildSecurityHeaders({ noStore: true }));
        res.end(
          JSON.stringify(
            redactObjectDeep(
              {
                ok: false,
                error: {
                  code: "INTERNAL_SERVER_ERROR",
                  message: err instanceof Error ? err.message : String(err),
                },
                disclaimer: BILINGUAL_DISCLAIMER,
              },
              secrets,
            ),
          ),
        );
      } else {
        if (!req.destroyed) req.destroy();
        if (!res.destroyed) res.destroy();
      }
    });
  });
}
