/**
 * Zero-dependency Node.js >= 20 HTTP server for `examples/vn-fintech-aml-payments-compliance`.
 *
 * Security controls:
 * - Pre-HTTP `dos_sk_` API key leak rejection across inbound URL, headers, raw body & decoded JSON
 * - Strict `Content-Length` pre-check + Node >= 20 safe streaming body cap (`413 PAYLOAD_TOO_LARGE`)
 * - Hardened HTTP response security headers (`Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, etc.)
 * - Deep secret redaction on every response & error; `req.destroy()` when `res.headersSent`
 * - Binds `127.0.0.1` by default (place behind an authenticated internal TLS gateway in production)
 *
 * @license Apache-2.0
 */

import http from "node:http";
import {
  auditComplianceDocument,
  auditPaymentBatch,
  DosLawFintechClient,
  lookupCounterpartyRiskOffline,
  verifyCitationOffline,
} from "./auditor.mjs";
import {
  buildSarifReport,
  formatCsvReport,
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
  validateCanonicalUriSyntax,
  validateIsoDate,
  validateTaxCode,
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

function parseMediaType(rawContentType) {
  return String(rawContentType ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
}

function isAllowedLoopbackHostHeader(rawHost) {
  if (typeof rawHost !== "string" || !rawHost.trim()) return true;
  try {
    const parsed = new URL(`http://${rawHost.trim()}`);
    return isLoopbackHost(parsed.hostname);
  } catch {
    return false;
  }
}

function isAllowedLoopbackOriginHeader(rawOrigin) {
  if (typeof rawOrigin !== "string" || !rawOrigin.trim()) return true;
  try {
    const parsed = new URL(rawOrigin.trim());
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      isLoopbackHost(parsed.hostname)
    );
  } catch {
    return false;
  }
}

async function parseJsonRequestBody(req, res, { maxBodyBytes, sendJson }) {
  const mediaType = parseMediaType(req.headers["content-type"]);
  if (mediaType !== "application/json") {
    sendJson(415, {
      ok: false,
      error: {
        code: "UNSUPPORTED_MEDIA_TYPE",
        message: 'Content-Type must be "application/json".',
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

  const rawJsonText = rawRes.buffer.toString("utf8").replace(/^\uFEFF/, "");
  let parsed;
  try {
    parsed = JSON.parse(rawJsonText);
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

  // Re-check decoded JSON values to block \uXXXX unicode-escape dos_sk_ bypasses
  let hasLeakedKey = false;
  try {
    hasLeakedKey = containsDosApiKey(parsed);
  } catch {
    sendJson(400, {
      ok: false,
      error: {
        code: "INVALID_PAYLOAD",
        message: "Request JSON nesting depth exceeded safe inspection limits.",
      },
      disclaimer: BILINGUAL_DISCLAIMER,
    });
    return null;
  }
  if (hasLeakedKey) {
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

function sanitizeInlineFilename(raw, fallback = "inline-policy.md") {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  const cleaned = raw
    .trim()
    .replace(/[\u0000-\u001F\u007F`\\]/g, "")
    .replace(/^\/+/, "")
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== "..")
    .join("/")
    .slice(0, 128);
  return cleaned || fallback;
}

/**
 * Handles an HTTP request for the Vietnam FinTech, Cashless Payments & AML compliance server.
 */
export async function handleFintechHttpRequest(config, req, res) {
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

  // Anti-DNS-rebinding & cross-origin browser CSRF guard on loopback server
  if (!isAllowedLoopbackHostHeader(req.headers.host)) {
    sendJson(403, {
      ok: false,
      error: {
        code: "FORBIDDEN_HOST",
        message: "Host header must target a loopback interface (127.0.0.1 / localhost / [::1]).",
      },
      disclaimer: BILINGUAL_DISCLAIMER,
    });
    return;
  }
  if (!isAllowedLoopbackOriginHeader(req.headers.origin)) {
    sendJson(403, {
      ok: false,
      error: {
        code: "FORBIDDEN_ORIGIN",
        message: "Cross-origin browser requests to the loopback compliance server are forbidden.",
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
        "POST /v1/fintech/audit/batch",
        "POST /v1/fintech/audit/document",
        "POST /v1/fintech/citations/verify",
        "POST /v1/fintech/effectiveness",
        "POST /v1/fintech/risk/lookup",
      ],
    });
    return;
  }

  // 2. Audit payment / disbursement batch (CSV or JSON)
  if (pathname === "/v1/fintech/audit/batch") {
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
    const mediaType = parseMediaType(req.headers["content-type"]);
    if (mediaType !== "application/json" && mediaType !== "text/csv") {
      sendJson(415, {
        ok: false,
        error: {
          code: "UNSUPPORTED_MEDIA_TYPE",
          message: 'Content-Type must be "application/json" or "text/csv".',
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    const rawRes = await readBoundedRawBody(req, maxBodyBytes);
    if (!rawRes.ok) {
      if (rawRes.closeConnection) closeExcessStreamAfterResponse(req, res);
      sendJson(
        rawRes.status,
        { ok: false, error: rawRes.error, disclaimer: BILINGUAL_DISCLAIMER },
        rawRes.closeConnection ? { Connection: "close" } : {}
      );
      return;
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
      return;
    }

    const rawText = rawRes.buffer.toString("utf8");
    const strippedText = rawText.replace(/^\uFEFF/, "");
    const inputFormat = mediaType === "text/csv" ? "csv" : "json";
    if (inputFormat === "json") {
      let decoded;
      let parsedOk = false;
      try {
        decoded = JSON.parse(strippedText);
        parsedOk = true;
      } catch {
        // Defer invalid JSON error to parsePaymentBatch below
      }
      if (parsedOk) {
        let hasLeakedKey = false;
        try {
          hasLeakedKey = containsDosApiKey(decoded);
        } catch {
          sendJson(400, {
            ok: false,
            error: {
              code: "INVALID_PAYLOAD",
              message: "Request JSON nesting depth exceeded safe inspection limits.",
            },
            disclaimer: BILINGUAL_DISCLAIMER,
          });
          return;
        }
        if (hasLeakedKey) {
          sendJson(400, {
            ok: false,
            error: {
              code: "CLIENT_API_KEY_FORBIDDEN",
              message:
                "Request payload must never carry a dos_sk_ API key (raw or escaped); DOS_API_KEY stays strictly server-side.",
            },
            disclaimer: BILINGUAL_DISCLAIMER,
          });
          return;
        }
      }
    }

    const outFmt = (parsedUrl.searchParams.get("format") || "json").trim().toLowerCase();
    const queryAsOf = parsedUrl.searchParams.get("as_of_date");
    const skipRisk = parsedUrl.searchParams.get("skip_risk_lookup") === "true";

    try {
      const report = await auditPaymentBatch({
        input: rawText,
        format: inputFormat,
        filename: inputFormat === "csv" ? "inline-batch.csv" : "inline-batch.json",
        asOfDate: queryAsOf ?? null,
        fallbackAsOfDate: defaultAsOfDate ?? null,
        checkCounterpartyRisk: !skipRisk,
        offline,
        apiKey,
        baseUrl,
        allowLoopback,
        fetchImpl,
        nowImpl,
      });
      if (outFmt === "csv") {
        sendText(200, formatCsvReport(report, { secretsToRedact: secrets }), "text/csv; charset=utf-8");
        return;
      }
      if (outFmt === "markdown" || outFmt === "md") {
        sendText(
          200,
          formatMarkdownReport(report, { secretsToRedact: secrets }),
          "text/markdown; charset=utf-8"
        );
        return;
      }
      if (outFmt === "sarif") {
        sendJson(200, buildSarifReport(report, { secretsToRedact: secrets }), {
          "Content-Type": "application/sarif+json; charset=utf-8",
        });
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

  // 3. Audit FinTech / AML / Privacy policy document (.md / .txt)
  if (pathname === "/v1/fintech/audit/document") {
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
      const report = await auditComplianceDocument({
        content: body.content,
        filename: sanitizeInlineFilename(body.filename, "inline-policy.md"),
        asOfDate: body.as_of_date ?? defaultAsOfDate ?? null,
        offline,
        apiKey,
        baseUrl,
        allowLoopback,
        fetchImpl,
        nowImpl,
      });
      const outFmt = String(body.format || parsedUrl.searchParams.get("format") || "json").toLowerCase();
      if (outFmt === "sarif") {
        sendJson(200, buildSarifReport(report, { secretsToRedact: secrets }), {
          "Content-Type": "application/sarif+json; charset=utf-8",
        });
        return;
      }
      if (outFmt === "csv") {
        sendText(200, formatCsvReport(report, { secretsToRedact: secrets }), "text/csv; charset=utf-8");
        return;
      }
      if (outFmt === "markdown" || outFmt === "md") {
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

  // 4. Direct citation verification proxy
  if (pathname === "/v1/fintech/citations/verify") {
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
        error: { code: "INVALID_CITATION", message: "cited_doc_number must be a 1..128 character string." },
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
          typeof body.claim_text === "string" && body.claim_text.trim()
            ? body.claim_text.trim()
            : body.cited_doc_number.trim(),
        line: 1,
      };
      const result = offline
        ? verifyCitationOffline(citation, asOfDate)
        : await new DosLawFintechClient({ apiKey, baseUrl, allowLoopback, fetchImpl }).verifyCitation(
            citation,
            asOfDate
          );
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
  if (pathname === "/v1/fintech/effectiveness") {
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
      const citation = {
        kind: "canonical_uri",
        raw: rawUri.trim(),
        canonicalUri: rawUri.trim().toLowerCase(),
        claimText: `Effectiveness check for ${rawUri.trim()}`,
        line: 1,
        invalidSyntax: false,
      };
      const result = offline
        ? verifyCitationOffline(citation, asOfDate)
        : await new DosLawFintechClient({ apiKey, baseUrl, allowLoopback, fetchImpl }).checkEffectiveness(
            citation,
            asOfDate
          );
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

  // 6. Counterparty business risk lookup (POST JSON only — never GET)
  if (pathname === "/v1/fintech/risk/lookup") {
    if (method !== "POST") {
      sendJson(
        405,
        {
          ok: false,
          error: {
            code: "METHOD_NOT_ALLOWED",
            message: "Only POST JSON is supported (tax_code must never appear in GET URLs).",
          },
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        { Allow: "POST" }
      );
      return;
    }
    const body = await parseJsonRequestBody(req, res, { maxBodyBytes, sendJson });
    if (!body) return;
    let taxCode;
    try {
      taxCode = validateTaxCode(body.tax_code);
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: {
          code: "INVALID_TAX_CODE",
          message: redactSecrets(err?.message || String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    try {
      const result = offline
        ? lookupCounterpartyRiskOffline(taxCode)
        : await new DosLawFintechClient({ apiKey, baseUrl, allowLoopback, fetchImpl }).lookupCounterpartyRisk(
            taxCode,
            {
              includeIndustries: Boolean(body.include_industries),
              includeFuzzyMatches: Boolean(body.include_fuzzy_matches),
            }
          );
      sendJson(200, { ok: true, result, disclaimer: BILINGUAL_DISCLAIMER });
    } catch (err) {
      sendJson(502, {
        ok: false,
        error: {
          code: "RISK_LOOKUP_FAILED",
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
 * Creates a hardened zero-dependency `http.Server` for Vietnam FinTech, Cashless Payments & AML checks.
 */
export function createFintechComplianceServer(config = {}) {
  return http.createServer((req, res) => {
    void handleFintechHttpRequest(config, req, res).catch((err) => {
      if (res.headersSent) {
        if (!req.destroyed) {
          req.destroy();
        }
        return;
      }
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
    });
  });
}
