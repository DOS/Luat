/**
 * Hardened zero-dependency Node.js >= 20 Loopback HTTP server for
 * `examples/vn-ecommerce-platform-tax-compliance`.
 *
 * Security controls:
 * - Binds `127.0.0.1` by default (place behind an authenticated internal TLS gateway in production)
 * - Node >= 20.0.0 safe request streaming (`typeof req.iterator === "function"` + fallbacks)
 * - Strict `Content-Length` pre-check + streaming body byte cap (`413 PAYLOAD_TOO_LARGE`)
 * - `req.destroy()` cleanup when `res.headersSent` on unexpected errors
 * - Pre-HTTP `dos_sk_` API key leak rejection across inbound URL, headers, raw body, and parsed JSON
 * - Deep secret redaction & hardened HTTP security headers (`Cache-Control: no-store`, etc.)
 *
 * @license Apache-2.0
 */

import http from "node:http";
import {
  auditPolicyDocument,
  auditSettlementBatch,
  buildOfflineBusinessRiskFixture,
  buildOfflineEcommerceTaxImpact,
  DECREE_252_2026_EFFECTIVE_DATE,
  DosLawEcommerceClient,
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
  validateCanonicalUri,
  validateCanonicalUriSyntax,
  validateIsoDate,
  validateVietnamCccd,
  validateVietnamMst,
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

async function parseJsonRequestBody(req, res, { maxBodyBytes, sendJson }) {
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
    parsed = JSON.parse(rawRes.buffer.toString("utf8").replace(/^\uFEFF/, ""));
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

function isAllowedLoopbackHostHeader(rawHost, allowedHosts) {
  if (typeof rawHost !== "string" || !rawHost.trim()) return true;
  let parsed;
  try {
    parsed = new URL(`http://${rawHost.trim()}`);
  } catch {
    return false;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (isLoopbackHost(hostname)) return true;
  return allowedHosts instanceof Set && allowedHosts.has(hostname);
}

function isAllowedLoopbackOriginHeader(rawOrigin, allowedHosts) {
  if (typeof rawOrigin !== "string" || !rawOrigin.trim()) return true;
  let parsed;
  try {
    parsed = new URL(rawOrigin.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  const hostname = parsed.hostname.toLowerCase();
  if (isLoopbackHost(hostname)) return true;
  return allowedHosts instanceof Set && allowedHosts.has(hostname);
}

/**
 * Dispatches an HTTP request for the Vietnam E-Commerce Platform Tax compliance server.
 */
export async function handleEcommerceTaxHttpRequest(config, req, res) {
  const {
    offline = false,
    apiKey = "",
    baseUrl = DEFAULT_DOS_LAW_BASE_URL,
    allowLoopback = false,
    fetchImpl = globalThis.fetch,
    maxBodyBytes = MAX_HTTP_BODY_BYTES,
    defaultAsOfDate = null,
    allowedHosts = new Set(),
    nowImpl = () => new Date(),
  } = config;

  const allowedHostSet =
    allowedHosts instanceof Set
      ? allowedHosts
      : new Set(Array.isArray(allowedHosts) ? allowedHosts.map((h) => String(h).toLowerCase()) : []);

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

  // DNS-rebinding & cross-origin browser abuse protection for loopback server
  if (!isAllowedLoopbackHostHeader(req.headers.host, allowedHostSet)) {
    sendJson(403, {
      ok: false,
      error: {
        code: "FORBIDDEN_HOST",
        message: "Host header is not an allowed loopback host (DNS-rebinding guard).",
      },
      disclaimer: BILINGUAL_DISCLAIMER,
    });
    return;
  }
  if (!isAllowedLoopbackOriginHeader(req.headers.origin, allowedHostSet)) {
    sendJson(403, {
      ok: false,
      error: {
        code: "FORBIDDEN_ORIGIN",
        message: "Cross-origin browser requests are rejected by the loopback compliance server.",
      },
      disclaimer: BILINGUAL_DISCLAIMER,
    });
    return;
  }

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
        "POST /v1/ecommerce-tax/audit/settlement",
        "POST /v1/ecommerce-tax/audit/policy",
        "POST /v1/ecommerce-tax/citations/verify",
        "POST /v1/ecommerce-tax/effectiveness",
        "POST /v1/ecommerce-tax/risk/lookup",
        "POST /v1/ecommerce-tax/compliance/impact",
      ],
    });
    return;
  }

  // 2. Audit CSV or JSON settlement batch
  if (pathname === "/v1/ecommerce-tax/audit/settlement") {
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
          message: "Request body must never contain a dos_sk_ API key.",
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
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
    const queryAsOf = parsedUrl.searchParams.get("as_of_date") ?? defaultAsOfDate ?? null;
    const includeImpact = parsedUrl.searchParams.get("include_impact") === "true";

    const strippedRawText = rawText.replace(/^\uFEFF/, "");
    if (
      inputFormat === "json" ||
      strippedRawText.trimStart().startsWith("{") ||
      strippedRawText.trimStart().startsWith("[")
    ) {
      try {
        const decoded = JSON.parse(strippedRawText);
        if (containsDosApiKey(decoded)) {
          sendJson(400, {
            ok: false,
            error: {
              code: "CLIENT_API_KEY_FORBIDDEN",
              message: "Request payload must never carry a dos_sk_ API key (raw or escaped).",
            },
            disclaimer: BILINGUAL_DISCLAIMER,
          });
          return;
        }
      } catch {
        // Let auditSettlementBatch report structured parse error
      }
    }

    try {
      const report = await auditSettlementBatch({
        input: rawText,
        format: inputFormat,
        filename: inputFormat === "csv" ? "inline-settlement.csv" : "inline-settlement.json",
        asOfDate: queryAsOf,
        includeImpact,
        offline,
        apiKey,
        baseUrl,
        allowLoopback,
        fetchImpl,
        nowImpl,
      });

      if (outputFormat === "csv") {
        sendText(200, formatCsvReport(report, { secretsToRedact: secrets }), "text/csv; charset=utf-8");
        return;
      }
      if (outputFormat === "sarif") {
        sendJson(200, buildSarifReport(report, { secretsToRedact: secrets }), {
          "Content-Type": "application/sarif+json; charset=utf-8",
        });
        return;
      }
      if (outputFormat === "markdown" || outputFormat === "md") {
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
          code: "INVALID_SETTLEMENT_BATCH",
          message: redactSecrets(err?.message || String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
    }
    return;
  }

  // 3. Audit inline platform/seller policy document (`.md` / `.txt`)
  if (pathname === "/v1/ecommerce-tax/audit/policy") {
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
      const report = await auditPolicyDocument({
        content: body.content,
        filename: sanitizeInlineFilename(body.filename, "inline-policy.md"),
        asOfDate: body.as_of_date ?? defaultAsOfDate ?? null,
        includeImpact: body.include_impact === true,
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
      if (fmt === "csv") {
        sendText(200, formatCsvReport(report, { secretsToRedact: secrets }), "text/csv; charset=utf-8");
        return;
      }
      if (fmt === "markdown" || fmt === "md") {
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
          code: "INVALID_POLICY_DOCUMENT",
          message: redactSecrets(err?.message || String(err), secrets),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
    }
    return;
  }

  // 4. Direct citation verification proxy
  if (pathname === "/v1/ecommerce-tax/citations/verify") {
    if (method !== "POST") {
      sendJson(
        405,
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is supported." }, disclaimer: BILINGUAL_DISCLAIMER },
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
      const rawDate = body.as_of_date ?? defaultAsOfDate;
      asOfDate = rawDate ? validateIsoDate(rawDate, "as_of_date") : formatVietnamIsoDate(nowImpl());
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_AS_OF_DATE", message: redactSecrets(err?.message || String(err), secrets) },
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
        : await new DosLawEcommerceClient({ apiKey, baseUrl, allowLoopback, fetchImpl }).verifyCitation(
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
  if (pathname === "/v1/ecommerce-tax/effectiveness") {
    if (method !== "POST") {
      sendJson(
        405,
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is supported." }, disclaimer: BILINGUAL_DISCLAIMER },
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
      const rawDate = body.as_of_date ?? defaultAsOfDate;
      asOfDate = rawDate ? validateIsoDate(rawDate, "as_of_date") : formatVietnamIsoDate(nowImpl());
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_AS_OF_DATE", message: redactSecrets(err?.message || String(err), secrets) },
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
        : await new DosLawEcommerceClient({ apiKey, baseUrl, allowLoopback, fetchImpl }).checkEffectiveness(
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

  // 6. Seller MST/CCCD business risk lookup (POST JSON only)
  if (pathname === "/v1/ecommerce-tax/risk/lookup") {
    if (method !== "POST") {
      sendJson(
        405,
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is supported." }, disclaimer: BILINGUAL_DISCLAIMER },
        { Allow: "POST" }
      );
      return;
    }
    const body = await parseJsonRequestBody(req, res, { maxBodyBytes, sendJson });
    if (!body) return;
    const mstCheck = validateVietnamMst(body.tax_code);
    const cccdCheck = !mstCheck.valid ? validateVietnamCccd(body.tax_code) : null;
    const validCode = mstCheck.valid ? mstCheck.tax_code : cccdCheck?.valid ? cccdCheck.cccd : null;
    if (!validCode) {
      sendJson(400, {
        ok: false,
        error: {
          code: "INVALID_TAX_CODE",
          message: `tax_code must be a valid 10/13-digit Vietnam enterprise MST (with check digit) or 12-digit CCCD (${mstCheck.reason}).`,
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }
    try {
      const risk = offline
        ? buildOfflineBusinessRiskFixture(validCode, new Date(nowImpl()).toISOString())
        : await new DosLawEcommerceClient({ apiKey, baseUrl, allowLoopback, fetchImpl }).lookupBusinessRisk(
            validCode
          );
      sendJson(200, { ok: true, risk, disclaimer: BILINGUAL_DISCLAIMER });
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

  // 7. Regulatory impact assessment (POST /v1/law/compliance/impact)
  if (pathname === "/v1/ecommerce-tax/compliance/impact") {
    if (method !== "POST") {
      sendJson(
        405,
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is supported." }, disclaimer: BILINGUAL_DISCLAIMER },
        { Allow: "POST" }
      );
      return;
    }
    const body = await parseJsonRequestBody(req, res, { maxBodyBytes, sendJson });
    if (!body) return;
    let docUri;
    let dateA;
    let dateB;
    try {
      const rawB = body.date_b ?? defaultAsOfDate;
      dateB = rawB ? validateIsoDate(rawB, "date_b") : formatVietnamIsoDate(nowImpl());
      const defaultDateA = dateB < "2025-06-30" ? dateB : "2025-06-30";
      dateA = body.date_a ? validateIsoDate(body.date_a, "date_a") : defaultDateA;
      if (dateA > dateB) {
        throw new Error(`date_a (${dateA}) must be <= date_b (${dateB})`);
      }
      const defaultDocUri =
        dateB >= DECREE_252_2026_EFFECTIVE_DATE
          ? "vn/nd/2026/252-nd-cp"
          : "vn/nd/2025/117-nd-cp";
      docUri = validateCanonicalUri(body.doc_uri || defaultDocUri);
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
      const impact = offline
        ? buildOfflineEcommerceTaxImpact({
            docUri,
            dateA,
            dateB,
            entityProfile: body.entity_profile,
          })
        : await new DosLawEcommerceClient({ apiKey, baseUrl, allowLoopback, fetchImpl }).assessComplianceImpact({
            docUri,
            dateA,
            dateB,
            entityProfile: body.entity_profile,
            domains: body.domains || ["tax", "ecommerce", "consumer_protection"],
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

  sendJson(404, {
    ok: false,
    error: { code: "NOT_FOUND", message: "Route not found." },
    disclaimer: BILINGUAL_DISCLAIMER,
  });
}

/**
 * Creates a hardened zero-dependency `http.Server` for Vietnam E-Commerce Platform Tax checks.
 */
export function createEcommerceTaxServer(config = {}) {
  return http.createServer((req, res) => {
    void handleEcommerceTaxHttpRequest(config, req, res).catch((err) => {
      if (res.headersSent) {
        if (!req.destroyed) {
          req.destroy();
        }
        if (!res.writableEnded) {
          res.end();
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
