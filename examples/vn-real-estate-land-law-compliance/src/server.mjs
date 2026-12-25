/**
 * Zero-dependency Node.js >= 20 HTTP server for `examples/vn-real-estate-land-law-compliance`.
 *
 * Security controls:
 * - Pre-HTTP `dos_sk_` API key leak rejection across inbound URL, headers, and body (raw + parsed JSON)
 * - Strict `Content-Length` pre-check + Node >=20.0.0 safe streaming body byte cap (`413 PAYLOAD_TOO_LARGE`)
 * - Destroys inbound request stream cleanly (`req.destroy()`) on oversized payload or when `res.headersSent`
 * - Hardened HTTP response security headers (`Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, etc.)
 * - Deep secret redaction on every response & error
 * - Binds `127.0.0.1` by default (place behind an authenticated internal TLS gateway in production)
 *
 * @license Apache-2.0
 */

import http from "node:http";
import {
  auditProjectBatch,
  auditRealEstateDocument,
  buildOfflineRealEstateImpact,
  DosLawRealEstateClient,
  OFFLINE_REAL_ESTATE_TEMPLATES,
  verifyCitationOffline,
} from "./auditor.mjs";
import {
  buildSarifReport,
  formatMarkdownReport,
} from "./reporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  buildSecurityHeaders,
  containsDosApiKey,
  DEFAULT_DOS_LAW_BASE_URL,
  formatVietnamIsoDate,
  isLoopbackHost,
  MAX_HTTP_BODY_BYTES,
  PACKAGE_VERSION,
  redactObjectDeep,
  redactSecrets,
  TOOL_NAME,
  validateCanonicalUri,
  validateCanonicalUriSyntax,
  validateIsoDate,
} from "./security.mjs";

const POSITIVE_INT_RE = /^\d+$/;

const SUPPORTED_OFFLINE_IMPACT_URIS = new Set([
  "vn/luat/2023/29-2023-qh15",
  "vn/luat/2014/66-2014-qh13",
  "vn/luat/2023/27-2023-qh15",
  "vn/luat/2014/65-2014-qh13",
  "vn/luat/2024/31-2024-qh15",
  "vn/luat/2013/45-2013-qh13",
  "vn/luat/2024/48-2024-qh15",
]);

function closeExcessStreamAfterResponse(req, res) {
  req.on("error", () => {});
  const destroyReq = () => {
    if (!req.destroyed) {
      req.destroy();
    }
  };
  res.once("finish", destroyReq);
  res.once("close", destroyReq);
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
    const iterable =
      typeof req.iterator === "function" ? req.iterator({ destroyOnReturn: false }) : req;
    for await (const chunk of iterable) {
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

function isAllowedRequestHost(rawHostHeader, allowedHosts = null) {
  if (rawHostHeader === undefined || rawHostHeader === null) return true;
  if (typeof rawHostHeader !== "string" || !rawHostHeader.trim()) return false;
  const trimmed = rawHostHeader.trim().toLowerCase();
  let hostname;
  try {
    const parsed = new URL(`http://${trimmed}`);
    if (
      parsed.username ||
      parsed.password ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash
    ) {
      return false;
    }
    hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return false;
  }
  if (Array.isArray(allowedHosts) && allowedHosts.length > 0) {
    return allowedHosts.some(
      (h) => String(h).trim().toLowerCase().replace(/^\[|\]$/g, "") === hostname
    );
  }
  return isLoopbackHost(hostname);
}

async function parseJsonRequestBody(req, res, { maxBodyBytes, sendJson }) {
  const contentType = String(req.headers?.["content-type"] ?? "").toLowerCase();
  const mimeType = contentType.split(";")[0].trim();
  if (mimeType !== "application/json") {
    sendJson(415, {
      ok: false,
      error: {
        code: "UNSUPPORTED_MEDIA_TYPE",
        message: "Content-Type must be application/json.",
      },
      disclaimer: BILINGUAL_DISCLAIMER,
    });
    return null;
  }

  const rawRes = await readBoundedRawBody(req, maxBodyBytes);
  if (!rawRes.ok) {
    if (rawRes.closeConnection) closeExcessStreamAfterResponse(req, res);
    sendJson(
      rawRes.status,
      { ok: false, error: rawRes.error, disclaimer: BILINGUAL_DISCLAIMER },
      rawRes.closeConnection ? { Connection: "close" } : {}
    );
    return null;
  }

  if (containsDosApiKey(rawRes.buffer)) {
    sendJson(400, {
      ok: false,
      error: {
        code: "CLIENT_API_KEY_FORBIDDEN",
        message:
          "Request payload must never carry a dos_sk_ API key; DOS_API_KEY stays strictly server-side.",
      },
      disclaimer: BILINGUAL_DISCLAIMER,
    });
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(rawRes.buffer.toString("utf8"));
  } catch {
    sendJson(400, {
      ok: false,
      error: { code: "INVALID_JSON", message: "Request body is not valid JSON." },
      disclaimer: BILINGUAL_DISCLAIMER,
    });
    return null;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    sendJson(400, {
      ok: false,
      error: { code: "INVALID_PAYLOAD", message: "Request body must be a JSON object." },
      disclaimer: BILINGUAL_DISCLAIMER,
    });
    return null;
  }

  if (containsDosApiKey(parsed)) {
    sendJson(400, {
      ok: false,
      error: {
        code: "CLIENT_API_KEY_FORBIDDEN",
        message:
          "Request payload must never carry a dos_sk_ API key (raw or escaped); DOS_API_KEY stays strictly server-side.",
      },
      disclaimer: BILINGUAL_DISCLAIMER,
    });
    return null;
  }

  return parsed;
}

function sanitizeInlineFilename(raw) {
  if (typeof raw !== "string" || !raw.trim()) return "inline-real-estate-contract.md";
  const cleaned = raw
    .trim()
    .replace(/[\u0000-\u001F\u007F`\\]/g, "")
    .replace(/^\/+/, "")
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== "..")
    .join("/")
    .slice(0, 128);
  return cleaned || "inline-real-estate-contract.md";
}

/**
 * Handles an HTTP request for the Vietnam Real Estate & Land Law compliance server.
 */
export async function handleRealEstateHttpRequest(config, req, res) {
  const {
    offline = false,
    apiKey = "",
    baseUrl = DEFAULT_DOS_LAW_BASE_URL,
    allowLoopback = false,
    fetchImpl = globalThis.fetch,
    maxBodyBytes = MAX_HTTP_BODY_BYTES,
    defaultAsOfDate = null,
    nowImpl = () => new Date(),
  } = config;

  const secrets = apiKey ? [apiKey] : [];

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

  // DNS-rebinding guard: reject non-loopback Host headers unless explicitly allowlisted
  if (!isAllowedRequestHost(req.headers?.host, config.allowedHosts)) {
    sendJson(403, {
      ok: false,
      error: {
        code: "FORBIDDEN_HOST",
        message: "Request Host header is not allowlisted for this loopback compliance server.",
      },
      disclaimer: BILINGUAL_DISCLAIMER,
    });
    return;
  }

  // Pre-HTTP dos_sk_ API key leak rejection on inbound URL & headers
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

  // 1. Health check
  if (pathname === "/healthz") {
    if (method !== "GET") {
      sendJson(
        405,
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported." } },
        { Allow: "GET" }
      );
      return;
    }
    sendJson(200, {
      ok: true,
      service: TOOL_NAME,
      version: PACKAGE_VERSION,
      offline: Boolean(offline),
      endpoints: [
        "GET /healthz",
        "POST /v1/real-estate/audit/document",
        "POST /v1/real-estate/audit/batch",
        "POST /v1/real-estate/citations/verify",
        "POST /v1/real-estate/effectiveness",
        "POST /v1/real-estate/compliance/impact",
        "GET /v1/real-estate/templates",
      ],
    });
    return;
  }

  // 2. Audit inline real estate contract (.md/.txt text)
  if (pathname === "/v1/real-estate/audit/document") {
    if (method !== "POST") {
      sendJson(
        405,
        {
          ok: false,
          error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is supported." },
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        { Allow: "POST" }
      );
      return;
    }
    const body = await parseJsonRequestBody(req, res, { maxBodyBytes, sendJson });
    if (!body) return;
    try {
      const report = await auditRealEstateDocument({
        content: body.content,
        filename: sanitizeInlineFilename(body.filename),
        asOfDate: body.as_of_date ?? defaultAsOfDate ?? null,
        includeImpact: Boolean(body.include_impact),
        includeTemplates: Boolean(body.include_templates),
        entityProfile: body.entity_profile,
        offline,
        apiKey,
        baseUrl,
        allowLoopback,
        fetchImpl,
        nowImpl,
      });
      const fmt = String(body.format || parsedUrl.searchParams.get("format") || "json").toLowerCase();
      if (fmt === "sarif") {
        sendJson(200, buildSarifReport(report, { secretsToRedact: secrets }), {
          "Content-Type": "application/sarif+json; charset=utf-8",
        });
        return;
      }
      if (fmt === "markdown") {
        sendText(
          200,
          formatMarkdownReport(report, { secretsToRedact: secrets }),
          "text/markdown; charset=utf-8"
        );
        return;
      }
      sendJson(200, { ok: true, ...report });
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: {
          code: "AUDIT_DOCUMENT_INVALID",
          message: redactSecrets(err?.message || String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
    }
    return;
  }

  // 3. Audit JSON project/transaction batch
  if (pathname === "/v1/real-estate/audit/batch") {
    if (method !== "POST") {
      sendJson(
        405,
        {
          ok: false,
          error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is supported." },
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        { Allow: "POST" }
      );
      return;
    }
    const body = await parseJsonRequestBody(req, res, { maxBodyBytes, sendJson });
    if (!body) return;
    try {
      const queryAsOfOverride = parsedUrl.searchParams.get("as_of_date");
      const batchInput =
        !body.as_of_date && defaultAsOfDate ? { ...body, as_of_date: defaultAsOfDate } : body;
      const report = await auditProjectBatch({
        batch: batchInput,
        asOfDate: queryAsOfOverride ?? null,
        includeImpact: Boolean(body.include_impact),
        includeTemplates: Boolean(body.include_templates),
        offline,
        apiKey,
        baseUrl,
        allowLoopback,
        fetchImpl,
        nowImpl,
      });
      const fmt = String(body.format || parsedUrl.searchParams.get("format") || "json").toLowerCase();
      if (fmt === "sarif") {
        sendJson(200, buildSarifReport(report, { secretsToRedact: secrets }), {
          "Content-Type": "application/sarif+json; charset=utf-8",
        });
        return;
      }
      if (fmt === "markdown") {
        sendText(
          200,
          formatMarkdownReport(report, { secretsToRedact: secrets }),
          "text/markdown; charset=utf-8"
        );
        return;
      }
      sendJson(200, { ok: true, ...report });
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: {
          code: "AUDIT_BATCH_INVALID",
          message: redactSecrets(err?.message || String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
    }
    return;
  }

  // 4. Direct citation verification proxy
  if (pathname === "/v1/real-estate/citations/verify") {
    if (method !== "POST") {
      sendJson(
        405,
        {
          ok: false,
          error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is supported." },
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        { Allow: "POST" }
      );
      return;
    }
    const body = await parseJsonRequestBody(req, res, { maxBodyBytes, sendJson });
    if (!body) return;
    if (
      typeof body.cited_doc_number !== "string" ||
      !body.cited_doc_number.trim() ||
      body.cited_doc_number.trim().length > 128
    ) {
      sendJson(400, {
        ok: false,
        error: {
          code: "INVALID_CITATION",
          message: "cited_doc_number must be a 1..128 character string.",
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    if (
      body.claim_text !== undefined &&
      (typeof body.claim_text !== "string" || !body.claim_text.trim())
    ) {
      sendJson(400, {
        ok: false,
        error: {
          code: "INVALID_CLAIM_TEXT",
          message: "claim_text must be a non-empty string when provided.",
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    let asOfDate;
    try {
      const effectiveRawDate = body.as_of_date ?? defaultAsOfDate;
      asOfDate = effectiveRawDate
        ? validateIsoDate(effectiveRawDate, "as_of_date")
        : formatVietnamIsoDate(nowImpl());
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: {
          code: "INVALID_AS_OF_DATE",
          message: redactSecrets(err?.message || String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    try {
      const citation = {
        kind: "doc_number",
        raw: body.cited_doc_number.trim(),
        citedDocNumber: body.cited_doc_number.trim(),
        citedArticle: typeof body.cited_article === "string" ? body.cited_article.trim() : null,
        claimText:
          typeof body.claim_text === "string"
            ? body.claim_text.trim()
            : body.cited_doc_number.trim(),
        line: 1,
      };
      const result = offline
        ? verifyCitationOffline(citation, asOfDate)
        : await new DosLawRealEstateClient({
            apiKey,
            baseUrl,
            allowLoopback,
            fetchImpl,
          }).verifyCitation(citation, asOfDate);
      sendJson(200, { ok: true, result, disclaimer: BILINGUAL_DISCLAIMER });
    } catch (err) {
      sendJson(502, {
        ok: false,
        error: {
          code: "CITATION_VERIFY_FAILED",
          message: redactSecrets(err?.message || String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
    }
    return;
  }

  // 5. Point-in-time effectiveness check
  if (pathname === "/v1/real-estate/effectiveness") {
    if (method !== "POST") {
      sendJson(
        405,
        {
          ok: false,
          error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is supported." },
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        { Allow: "POST" }
      );
      return;
    }
    const body = await parseJsonRequestBody(req, res, { maxBodyBytes, sendJson });
    if (!body) return;
    const rawUri = body.doc_uri_or_node_uri || body.doc_uri;
    const syntaxErr = validateCanonicalUriSyntax(rawUri);
    if (syntaxErr) {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_CANONICAL_URI", message: syntaxErr },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    let asOfDate;
    try {
      const effectiveRawDate = body.as_of_date ?? defaultAsOfDate;
      asOfDate = effectiveRawDate
        ? validateIsoDate(effectiveRawDate, "as_of_date")
        : formatVietnamIsoDate(nowImpl());
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: {
          code: "INVALID_AS_OF_DATE",
          message: redactSecrets(err?.message || String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    try {
      const normalizedUri = validateCanonicalUri(rawUri);
      const citation = {
        kind: "canonical_uri",
        raw: rawUri.trim(),
        canonicalUri: normalizedUri,
        claimText: `Effectiveness check for ${normalizedUri}`,
        line: 1,
        invalidSyntax: false,
      };
      const result = offline
        ? verifyCitationOffline(citation, asOfDate)
        : await new DosLawRealEstateClient({
            apiKey,
            baseUrl,
            allowLoopback,
            fetchImpl,
          }).checkEffectiveness(citation, asOfDate);
      sendJson(200, { ok: true, result, disclaimer: BILINGUAL_DISCLAIMER });
    } catch (err) {
      sendJson(502, {
        ok: false,
        error: {
          code: "EFFECTIVENESS_CHECK_FAILED",
          message: redactSecrets(err?.message || String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
    }
    return;
  }

  // 6. Regulatory impact delta (2024-08-01 triple-law cutover & VAT 48/2024/QH15)
  if (pathname === "/v1/real-estate/compliance/impact") {
    if (method !== "POST") {
      sendJson(
        405,
        {
          ok: false,
          error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is supported." },
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        { Allow: "POST" }
      );
      return;
    }
    const body = await parseJsonRequestBody(req, res, { maxBodyBytes, sendJson });
    if (!body) return;
    let dateA;
    let dateB;
    let docUri;
    try {
      dateA = body.date_a ? validateIsoDate(body.date_a, "date_a") : "2024-07-31";
      const effectiveDateB = body.date_b ?? defaultAsOfDate;
      dateB = effectiveDateB
        ? validateIsoDate(effectiveDateB, "date_b")
        : formatVietnamIsoDate(nowImpl());
      if (dateA > dateB) {
        throw new Error(`date_a (${dateA}) must be <= date_b (${dateB})`);
      }
      const rawDocUri = body.doc_uri || "vn/luat/2023/29-2023-qh15";
      const uriErr = validateCanonicalUriSyntax(rawDocUri);
      if (uriErr) {
        throw new Error(uriErr);
      }
      docUri = validateCanonicalUri(rawDocUri);
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: {
          code: "INVALID_COMPLIANCE_IMPACT_PARAMS",
          message: redactSecrets(err?.message || String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    try {
      if (offline && !SUPPORTED_OFFLINE_IMPACT_URIS.has(docUri.toLowerCase())) {
        sendJson(400, {
          ok: false,
          error: {
            code: "UNSUPPORTED_OFFLINE_IMPACT_URI",
            message: `Offline impact fixture supports ${Array.from(SUPPORTED_OFFLINE_IMPACT_URIS).join(", ")} (got "${docUri}"). Run in live mode for other statutes.`,
          },
          disclaimer: BILINGUAL_DISCLAIMER,
        });
        return;
      }
      const impact = offline
        ? buildOfflineRealEstateImpact({
            docUri,
            dateA,
            dateB,
            entityProfile: body.entity_profile,
          })
        : await new DosLawRealEstateClient({
            apiKey,
            baseUrl,
            allowLoopback,
            fetchImpl,
          }).assessComplianceImpact({
            docUri,
            dateA,
            dateB,
            entityProfile: body.entity_profile,
            domains: body.domains || ["land", "real_estate", "housing"],
          });
      sendJson(200, { ok: true, impact, disclaimer: BILINGUAL_DISCLAIMER });
    } catch (err) {
      sendJson(502, {
        ok: false,
        error: {
          code: "COMPLIANCE_IMPACT_FAILED",
          message: redactSecrets(err?.message || String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
    }
    return;
  }

  // 7. Official Real Estate & Land templates lookup
  if (pathname === "/v1/real-estate/templates") {
    if (method !== "GET") {
      sendJson(
        405,
        {
          ok: false,
          error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported." },
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        { Allow: "GET" }
      );
      return;
    }
    const q = parsedUrl.searchParams.get("q") || "hợp đồng mua bán nhà ở";
    const domain = parsedUrl.searchParams.get("domain") || "real_estate";
    let asOfDate;
    try {
      const effectiveTplDate = parsedUrl.searchParams.get("as_of_date") ?? defaultAsOfDate;
      asOfDate = effectiveTplDate
        ? validateIsoDate(effectiveTplDate, "as_of_date")
        : formatVietnamIsoDate(nowImpl());
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: {
          code: "INVALID_AS_OF_DATE",
          message: redactSecrets(err?.message || String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    try {
      const templates = offline
        ? { mode: "offline_dry_run", as_of_date: asOfDate, items: OFFLINE_REAL_ESTATE_TEMPLATES }
        : await new DosLawRealEstateClient({
            apiKey,
            baseUrl,
            allowLoopback,
            fetchImpl,
          }).listTemplates({
            q,
            domain,
            asOfDate,
          });
      sendJson(200, { ok: true, ...templates, disclaimer: BILINGUAL_DISCLAIMER });
    } catch (err) {
      sendJson(502, {
        ok: false,
        error: {
          code: "TEMPLATES_QUERY_FAILED",
          message: redactSecrets(err?.message || String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
    }
    return;
  }

  sendJson(404, {
    ok: false,
    error: { code: "NOT_FOUND", message: "Route not found." },
    disclaimer: BILINGUAL_DISCLAIMER,
  });
}

/**
 * Creates a hardened zero-dependency `http.Server` for Vietnam Real Estate & Land Law compliance checks.
 */
export function createRealEstateComplianceServer(config = {}) {
  return http.createServer((req, res) => {
    void handleRealEstateHttpRequest(config, req, res).catch((err) => {
      if (!res.headersSent) {
        const secrets = config.apiKey ? [config.apiKey] : [];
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
              secrets
            )
          )
        );
      } else {
        if (!req.destroyed) {
          req.destroy();
        }
        if (!res.writableEnded) {
          res.destroy();
        }
      }
    });
  });
}
