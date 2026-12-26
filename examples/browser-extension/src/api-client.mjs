/**
 * Zero-dependency REST v1 API client for the DOS Legal Chrome/Edge Manifest V3
 * Browser Extension Starter (`examples/browser-extension/`).
 *
 * Covers all 37 canonical REST v1 operations (full 22-tool MCP parity) synced with
 * `docs/openapi-v1.yaml`:
 * - POST /v1/law/search
 * - GET  /v1/law/article
 * - GET  /v1/law/as-of
 * - POST /v1/law/effectiveness
 * - POST /v1/law/compare
 * - POST /v1/law/related
 * - POST /v1/law/recent-changes
 * - GET  /v1/law/catalog
 * - POST /v1/law/wiki/topics
 * - GET  /v1/law/wiki/topics/{slug}
 * - POST /v1/law/citations/verify
 * - POST /v1/law/compliance/obligations
 * - POST /v1/law/compliance/impact
 * - POST /v1/law/watch/subscriptions
 * - GET  /v1/law/watch/subscriptions
 * - DELETE /v1/law/watch/subscriptions/{id}
 * - POST /v1/law/feedback
 * - GET  /v1/law/annotations
 * - POST /v1/law/annotations
 * - DELETE /v1/law/annotations/{id}
 * - GET  /v1/law/entitlements
 * - POST /v1/law/risk/lookup
 * - POST /v1/law/risk/invoice-check
 * - GET  /v1/law/risk/watchlist
 * - POST /v1/law/risk/watchlist
 * - DELETE /v1/law/risk/watchlist/{id}
 * - POST /v1/law/risk/corrections
 * - GET  /v1/law/case-law
 * - GET  /v1/law/case-law/{slug}
 * - GET  /v1/law/templates
 * - GET  /v1/law/templates/{id}
 * - GET  /v1/law/templates/{id}/docx
 * - GET  /v1/law/hs-codes
 * - GET  /v1/law/hs-codes/{code}
 * - POST /v1/law/hs-codes/calculate
 * - GET  /v1/law/procedures
 * - GET  /v1/law/procedures/{codeOrSlug}
 *
 * @license Apache-2.0
 */

import {
  DEFAULT_API_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  assertAllowedApiBaseUrl,
  isAllowedApiBaseUrl,
  isOfficialPrecedentUrl,
  isValidCaseLawSlug,
  isValidCuratedTemplateId,
  isValidDocxDownloadPath,
  isValidHsChapter,
  isValidHsCodeLevel,
  isValidHsTariffCurrency,
  isValidHsTariffRegime,
  isValidIsoDate,
  isValidPeriodYm,
  isValidProcedureCodeOrSlug,
  isValidProcedureLevel,
  isValidTaxCode,
  isValidTemplateId,
  isValidUuid,
  normalizeHsCodeInput,
  redactSecrets,
  sanitizeDvcqgSourceUrl,
  sanitizeOfficialGovDownloadUrl,
} from "./core.mjs";

/**
 * Structured API error with secret-redacted message and X-Request-Id diagnostics.
 */
export class DosLawExtensionApiError extends Error {
  constructor(
    message,
    { status = 0, code = "UNKNOWN_ERROR", requestId = null } = {}
  ) {
    super(message);
    this.name = "DosLawExtensionApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

function generateRequestId() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `ext-${globalThis.crypto.randomUUID()}`;
  }
  return `ext-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function formatVietnamTodayIsoDate(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(date);
}

function sanitizeFilename(raw) {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const base = trimmed.split(/[/\\]/).pop()?.trim() ?? "";
  if (
    !base ||
    base === "." ||
    base === ".." ||
    /[\u0000-\u001F\u007F/\\]/.test(base)
  ) {
    return null;
  }
  return base;
}

function parseContentDispositionFilename(header) {
  if (typeof header !== "string" || !header.trim()) {
    return null;
  }
  const parts = header.split(";").slice(1);
  let plainFilename = null;
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    const val = part.slice(eq + 1).trim();
    if (key === "filename*") {
      const idx = val.indexOf("''");
      const encoded = (idx >= 0 ? val.slice(idx + 2) : val).replace(/^"|"$/g, "");
      try {
        const decoded = decodeURIComponent(encoded);
        const safe = sanitizeFilename(decoded);
        if (safe) return safe;
      } catch {
        // Ignore malformed percent-encoding and fall back to plain filename
      }
    } else if (key === "filename" && plainFilename === null) {
      const unquoted = val
        .replace(/^"|"$/g, "")
        .replace(/\\"/g, '"');
      plainFilename = sanitizeFilename(unquoted);
    }
  }
  return plainFilename;
}

/**
 * Creates a zero-dependency REST v1 client for the DOS Legal Browser Extension.
 *
 * @param {{
 *   baseUrl?: string,
 *   apiKey?: string,
 *   fetchImpl?: typeof globalThis.fetch,
 *   timeoutMs?: number,
 *   nowImpl?: () => Date,
 * }} [options]
 */
export function createDosLawExtensionClient({
  baseUrl = DEFAULT_API_BASE_URL,
  apiKey = "",
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  nowImpl = () => new Date(),
} = {}) {
  const normalizedBaseUrl = assertAllowedApiBaseUrl(baseUrl);
  const trimmedApiKey = typeof apiKey === "string" ? apiKey.trim() : "";

  if (typeof fetchImpl !== "function") {
    throw new Error("A Fetch API implementation (fetchImpl) is required.");
  }
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("timeoutMs must be a positive finite number.");
  }

  const secretList = trimmedApiKey ? [trimmedApiKey] : [];

  async function requestJson(method, path, { query, body, requestId } = {}) {
    const url = new URL(`${normalizedBaseUrl}${path}`);
    if (query && typeof query === "object") {
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null || value === "") {
          continue;
        }
        url.searchParams.set(key, String(value));
      }
    }

    const endpointOriginPath = `${url.origin}${url.pathname}`;
    if (!isAllowedApiBaseUrl(endpointOriginPath)) {
      throw new DosLawExtensionApiError(
        "Blocked request to disallowed API endpoint.",
        { code: "SSRF_BLOCKED" }
      );
    }

    const outboundRequestId =
      typeof requestId === "string" && requestId.trim().length > 0
        ? requestId.trim()
        : generateRequestId();

    const headers = {
      Accept: "application/json",
      "X-Request-Id": outboundRequestId,
    };
    if (trimmedApiKey) {
      headers.Authorization = `Bearer ${trimmedApiKey}`;
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    let response;
    let responseRequestId = outboundRequestId;
    let rawText = "";
    try {
      try {
        response = await fetchImpl(url.toString(), {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          redirect: "error",
          signal: controller.signal,
        });
      } catch (err) {
        const isAbort =
          controller.signal.aborted ||
          err?.name === "AbortError" ||
          err?.name === "TimeoutError";
        const rawMsg =
          (controller.signal.aborted && controller.signal.reason?.message) ||
          err?.message ||
          String(err);
        const safeMsg = redactSecrets(
          `DOS Law ${isAbort ? "timeout" : "network"} error: ${rawMsg}`,
          secretList
        );
        throw new DosLawExtensionApiError(safeMsg, {
          code: isAbort ? "TIMEOUT" : "NETWORK_ERROR",
          requestId: outboundRequestId,
        });
      }

      responseRequestId =
        response.headers?.get?.("x-request-id") ?? outboundRequestId;

      try {
        if (typeof response.text === "function") {
          rawText = await response.text();
        } else if (typeof response.json === "function") {
          rawText = JSON.stringify(await response.json());
        } else {
          rawText = "";
        }
      } catch (err) {
        const isAbort =
          controller.signal.aborted ||
          err?.name === "AbortError" ||
          err?.name === "TimeoutError";
        const rawMsg =
          (controller.signal.aborted && controller.signal.reason?.message) ||
          err?.message ||
          String(err);
        const safeMsg = redactSecrets(
          isAbort
            ? `DOS Law timeout error while reading response: ${rawMsg}`
            : `Failed to read DOS Law API response: ${rawMsg}`,
          secretList
        );
        throw new DosLawExtensionApiError(safeMsg, {
          status: response.status,
          code: isAbort ? "TIMEOUT" : "RESPONSE_READ_ERROR",
          requestId: responseRequestId,
        });
      }
    } finally {
      clearTimeout(timer);
    }

    let parsed = null;
    if (rawText.trim().length > 0) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const errCode = parsed?.error?.code ?? `HTTP_${response.status}`;
      const rawErrMsg =
        parsed?.error?.message ??
        (rawText.trim().slice(0, 300) || `HTTP ${response.status}`);
      const safeFullMsg = redactSecrets(
        `DOS Law API error (${response.status} ${errCode}): ${rawErrMsg}`,
        secretList
      );
      throw new DosLawExtensionApiError(safeFullMsg, {
        status: response.status,
        code: redactSecrets(String(errCode), secretList),
        requestId: parsed?.error?.request_id ?? responseRequestId,
      });
    }

    if (parsed === null || typeof parsed !== "object") {
      throw new DosLawExtensionApiError(
        "DOS Law API returned an invalid JSON payload.",
        {
          status: response.status,
          code: "INVALID_RESPONSE",
          requestId: responseRequestId,
        }
      );
    }

    return parsed;
  }

  return {
    baseUrl: normalizedBaseUrl,

    /**
     * 1. POST /v1/law/search
     */
    async searchLaws(params) {
      const queryText =
        typeof params?.query === "string" ? params.query.trim() : "";
      if (!queryText) {
        throw new Error("searchLaws requires a non-empty query string.");
      }

      const payload = { query: queryText };
      const asOfDate = params.asOfDate ?? params.as_of_date;
      if (asOfDate !== undefined && asOfDate !== null && asOfDate !== "") {
        if (!isValidIsoDate(asOfDate)) {
          throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
        }
        payload.as_of_date = asOfDate;
      }

      if (Array.isArray(params.domains) && params.domains.length > 0) {
        payload.domains = params.domains;
      }
      const minTier = params.minTier ?? params.min_tier;
      if (minTier) payload.min_tier = minTier;
      const docType = params.docType ?? params.doc_type;
      if (docType) payload.doc_type = docType;
      if (params.status) payload.status = params.status;
      if (params.issuer) payload.issuer = params.issuer;
      if (Number.isInteger(params.year)) payload.year = params.year;
      const searchIn = params.searchIn ?? params.search_in;
      if (searchIn) payload.search_in = searchIn;
      if (params.scope) payload.scope = params.scope;
      if (params.province) payload.province = params.province;
      if (Number.isInteger(params.limit)) payload.limit = params.limit;

      return requestJson("POST", "/search", { body: payload });
    },

    /**
     * 2. POST /v1/law/citations/verify
     */
    async verifyCitation(params) {
      const claimText = String(params?.claimText ?? params?.claim_text ?? "").trim();
      const citedDocNumber = String(
        params?.citedDocNumber ?? params?.cited_doc_number ?? ""
      ).trim();

      if (!claimText || !citedDocNumber) {
        throw new Error(
          "verifyCitation requires non-empty claim_text and cited_doc_number."
        );
      }

      const payload = {
        claim_text: claimText,
        cited_doc_number: citedDocNumber,
      };
      const citedArticle = String(
        params?.citedArticle ?? params?.cited_article ?? ""
      ).trim();
      if (citedArticle) {
        payload.cited_article = citedArticle;
      }
      const asOfDate = params?.asOfDate ?? params?.as_of_date;
      if (asOfDate !== undefined && asOfDate !== null && asOfDate !== "") {
        if (!isValidIsoDate(asOfDate)) {
          throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
        }
        payload.as_of_date = asOfDate;
      }

      return requestJson("POST", "/citations/verify", { body: payload });
    },

    /**
     * 3. POST /v1/law/effectiveness (canonical per docs/openapi-v1.yaml)
     */
    async checkEffectiveness(params) {
      const uri = String(
        params?.docUriOrNodeUri ??
          params?.doc_uri_or_node_uri ??
          params?.uri ??
          ""
      ).trim();
      if (!uri) {
        throw new Error(
          "checkEffectiveness requires a non-empty doc_uri_or_node_uri."
        );
      }

      const asOfDate = String(
        params?.asOfDate ??
          params?.as_of_date ??
          formatVietnamTodayIsoDate(nowImpl())
      ).trim();
      if (!isValidIsoDate(asOfDate)) {
        throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
      }

      return requestJson("POST", "/effectiveness", {
        body: {
          doc_uri_or_node_uri: uri,
          as_of_date: asOfDate,
        },
      });
    },

    /**
     * 4. GET /v1/law/case-law
     */
    async listCaseLaw(params = {}) {
      const query = {
        q: typeof params.q === "string" ? params.q.trim() : undefined,
        domain: params.domain || undefined,
        status: params.status || undefined,
        year: Number.isInteger(params.year) ? params.year : undefined,
        doc_uri:
          typeof (params.docUri ?? params.doc_uri) === "string"
            ? String(params.docUri ?? params.doc_uri).trim()
            : undefined,
        page: Number.isInteger(params.page) ? params.page : undefined,
        limit: Number.isInteger(params.limit) ? params.limit : undefined,
      };

      const data = await requestJson("GET", "/case-law", { query });
      if (Array.isArray(data.items)) {
        return {
          ...data,
          items: data.items.map((item) => ({
            ...item,
            source_url_valid: isOfficialPrecedentUrl(item?.source_url),
          })),
        };
      }
      return data;
    },

    /**
     * 5. GET /v1/law/case-law/{slug}
     */
    async getCaseLaw(slug) {
      const normalized = typeof slug === "string" ? slug.trim() : "";
      if (!isValidCaseLawSlug(normalized)) {
        throw new Error(
          `Invalid case-law slug "${normalized}": expected lowercase kebab-case ASCII (3..160 chars).`
        );
      }

      const data = await requestJson(
        "GET",
        `/case-law/${encodeURIComponent(normalized)}`
      );
      return {
        ...data,
        source_url_valid: isOfficialPrecedentUrl(data?.source_url),
      };
    },

    /**
     * 6. GET /v1/law/templates
     */
    async listTemplates(params = {}) {
      const asOfDate = params.asOfDate ?? params.as_of_date;
      if (asOfDate !== undefined && asOfDate !== null && asOfDate !== "") {
        if (!isValidIsoDate(asOfDate)) {
          throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
        }
      }

      const query = {
        q: typeof params.q === "string" ? params.q.trim() : undefined,
        domain: params.domain || undefined,
        source_type: params.sourceType ?? params.source_type ?? undefined,
        status: params.status || undefined,
        as_of_date: asOfDate || undefined,
        page: Number.isInteger(params.page) ? params.page : undefined,
        limit: Number.isInteger(params.limit) ? params.limit : undefined,
      };

      const data = await requestJson("GET", "/templates", { query });
      if (Array.isArray(data.items)) {
        return {
          ...data,
          items: data.items.map((item) => ({
            ...item,
            sanitized_download_url: sanitizeOfficialGovDownloadUrl(
              item?.download_url
            ),
            docx_download_path_valid: isValidDocxDownloadPath(
              item?.docx_download_path
            ),
          })),
        };
      }
      return data;
    },

    /**
     * 7. GET /v1/law/templates/{id}
     * Encodes `{id}` via `encodeURIComponent` so `:` becomes `%3A`.
     */
    async getTemplateById(id, asOfDate) {
      const normalizedId = typeof id === "string" ? id.trim() : "";
      if (!isValidTemplateId(normalizedId)) {
        throw new Error(
          `Invalid template id "${normalizedId}": expected proc:<slug>, app:<slug>, or curated:<slug>.`
        );
      }

      const query = {};
      if (asOfDate !== undefined && asOfDate !== null && asOfDate !== "") {
        if (!isValidIsoDate(asOfDate)) {
          throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
        }
        query.as_of_date = asOfDate;
      }

      const data = await requestJson(
        "GET",
        `/templates/${encodeURIComponent(normalizedId)}`,
        { query }
      );

      return {
        ...data,
        sanitized_download_url: sanitizeOfficialGovDownloadUrl(data?.download_url),
        sanitized_source_url: sanitizeOfficialGovDownloadUrl(data?.source_url),
        docx_download_path_valid: isValidDocxDownloadPath(data?.docx_download_path),
      };
    },

    /**
     * 8. GET /v1/law/templates/{id}/docx
     * Downloads binary `.docx` bytes for a curated contract template (`curated:<slug>`).
     * Enforces `redirect: "error"` and SSRF allowlist.
     */
    async downloadTemplateDocx(id, { requestId } = {}) {
      const normalizedId = typeof id === "string" ? id.trim() : "";
      if (!isValidCuratedTemplateId(normalizedId)) {
        throw new Error(
          `Invalid curated template id "${normalizedId}": expected curated:<slug> (9..128 chars).`
        );
      }

      const url = new URL(
        `${normalizedBaseUrl}/templates/${encodeURIComponent(normalizedId)}/docx`
      );
      const endpointOriginPath = `${url.origin}${url.pathname}`;
      if (!isAllowedApiBaseUrl(endpointOriginPath)) {
        throw new DosLawExtensionApiError(
          "Blocked request to disallowed API endpoint.",
          { code: "SSRF_BLOCKED" }
        );
      }

      const outboundRequestId =
        typeof requestId === "string" && requestId.trim().length > 0
          ? requestId.trim()
          : generateRequestId();

      const headers = {
        Accept:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/octet-stream, application/json",
        "X-Request-Id": outboundRequestId,
      };
      if (trimmedApiKey) {
        headers.Authorization = `Bearer ${trimmedApiKey}`;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      let response;
      let responseRequestId = outboundRequestId;
      try {
        try {
          response = await fetchImpl(url.toString(), {
            method: "GET",
            headers,
            redirect: "error",
            signal: controller.signal,
          });
        } catch (err) {
          const isAbort =
            controller.signal.aborted ||
            err?.name === "AbortError" ||
            err?.name === "TimeoutError";
          const rawMsg =
            (controller.signal.aborted && controller.signal.reason?.message) ||
            err?.message ||
            String(err);
          const safeMsg = redactSecrets(
            `DOS Law ${isAbort ? "timeout" : "network"} error: ${rawMsg}`,
            secretList
          );
          throw new DosLawExtensionApiError(safeMsg, {
            code: isAbort ? "TIMEOUT" : "NETWORK_ERROR",
            requestId: outboundRequestId,
          });
        }

        responseRequestId =
          response.headers?.get?.("x-request-id") ?? outboundRequestId;

        if (!response.ok) {
          let rawText = "";
          try {
            if (typeof response.text === "function") {
              rawText = await response.text();
            }
          } catch {
            rawText = "";
          }
          let parsed = null;
          if (rawText.trim().length > 0) {
            try {
              parsed = JSON.parse(rawText);
            } catch {
              parsed = null;
            }
          }
          const errCode = parsed?.error?.code ?? `HTTP_${response.status}`;
          const rawErrMsg =
            parsed?.error?.message ??
            (rawText.trim().slice(0, 300) || `HTTP ${response.status}`);
          const safeFullMsg = redactSecrets(
            `DOS Law API error (${response.status} ${errCode}): ${rawErrMsg}`,
            secretList
          );
          throw new DosLawExtensionApiError(safeFullMsg, {
            status: response.status,
            code: redactSecrets(String(errCode), secretList),
            requestId: parsed?.error?.request_id ?? responseRequestId,
          });
        }

        let bytes;
        try {
          if (typeof response.arrayBuffer === "function") {
            bytes = new Uint8Array(await response.arrayBuffer());
          } else if (typeof response.bytes === "function") {
            bytes = new Uint8Array(await response.bytes());
          } else {
            bytes = new Uint8Array(0);
          }
        } catch (err) {
          const isAbort =
            controller.signal.aborted ||
            err?.name === "AbortError" ||
            err?.name === "TimeoutError";
          const rawMsg =
            (controller.signal.aborted && controller.signal.reason?.message) ||
            err?.message ||
            String(err);
          const safeMsg = redactSecrets(
            isAbort
              ? `DOS Law timeout error while reading .docx response: ${rawMsg}`
              : `Failed to read DOS Law .docx response: ${rawMsg}`,
            secretList
          );
          throw new DosLawExtensionApiError(safeMsg, {
            status: response.status,
            code: isAbort ? "TIMEOUT" : "RESPONSE_READ_ERROR",
            requestId: responseRequestId,
          });
        }

        const contentType = response.headers?.get?.("content-type") ?? "";
        const contentDisposition =
          response.headers?.get?.("content-disposition") ?? null;
        const filename = parseContentDispositionFilename(contentDisposition);

        return {
          bytes,
          contentType,
          contentDisposition,
          filename,
          requestId: responseRequestId,
        };
      } finally {
        clearTimeout(timer);
      }
    },

    /**
     * 8. POST /v1/law/risk/lookup
     */
    async lookupBusinessRisk(params) {
      const taxCode = String(params?.taxCode ?? params?.tax_code ?? "").trim();
      if (!isValidTaxCode(taxCode)) {
        throw new Error(
          `Invalid tax_code "${taxCode}": expected 10-digit MST, 10-3 branch MST, or 12-digit CCCD.`
        );
      }

      const payload = { tax_code: taxCode };
      const includeIndustries =
        params?.includeIndustries ?? params?.include_industries;
      if (typeof includeIndustries === "boolean") {
        payload.include_industries = includeIndustries;
      }
      const includeFuzzyMatches =
        params?.includeFuzzyMatches ?? params?.include_fuzzy_matches;
      if (typeof includeFuzzyMatches === "boolean") {
        payload.include_fuzzy_matches = includeFuzzyMatches;
      }
      const forceRefresh = params?.forceRefresh ?? params?.force_refresh;
      if (typeof forceRefresh === "boolean") {
        payload.force_refresh = forceRefresh;
      }

      return requestJson("POST", "/risk/lookup", { body: payload });
    },

    /**
     * 9. POST /v1/law/risk/invoice-check
     */
    async checkInvoiceVendorRisk(params) {
      const taxCode = String(params?.taxCode ?? params?.tax_code ?? "").trim();
      if (!isValidTaxCode(taxCode)) {
        throw new Error(
          `Invalid tax_code "${taxCode}": expected 10-digit MST, 10-3 branch MST, or 12-digit CCCD.`
        );
      }

      const invoiceDate = String(
        params?.invoiceDate ?? params?.invoice_date ?? ""
      ).trim();
      if (!isValidIsoDate(invoiceDate)) {
        throw new Error(
          `Invalid invoice_date "${invoiceDate}" (expected YYYY-MM-DD).`
        );
      }

      const payload = {
        tax_code: taxCode,
        invoice_date: invoiceDate,
      };
      const invoiceAmountVnd =
        params?.invoiceAmountVnd ?? params?.invoice_amount_vnd;
      if (invoiceAmountVnd !== undefined && invoiceAmountVnd !== null) {
        if (
          typeof invoiceAmountVnd !== "number" ||
          !Number.isFinite(invoiceAmountVnd) ||
          invoiceAmountVnd < 0
        ) {
          throw new Error(
            "Invalid invoice_amount_vnd: expected a non-negative finite number."
          );
        }
        payload.invoice_amount_vnd = invoiceAmountVnd;
      }
      const sameDayTotalVnd =
        params?.sameDayTotalVnd ?? params?.same_day_total_vnd;
      if (sameDayTotalVnd !== undefined && sameDayTotalVnd !== null) {
        if (
          typeof sameDayTotalVnd !== "number" ||
          !Number.isFinite(sameDayTotalVnd) ||
          sameDayTotalVnd < 0
        ) {
          throw new Error(
            "Invalid same_day_total_vnd: expected a non-negative finite number."
          );
        }
        payload.same_day_total_vnd = sameDayTotalVnd;
      }
      const invoiceType = params?.invoiceType ?? params?.invoice_type;
      if (typeof invoiceType === "string" && invoiceType.trim().length > 0) {
        payload.invoice_type = invoiceType.trim();
      }

      return requestJson("POST", "/risk/invoice-check", { body: payload });
    },

    /**
     * 11. GET /v1/law/hs-codes
     */
    async searchHsCodes(params = {}) {
      const query = {};
      if (params.q !== undefined && params.q !== null && params.q !== "") {
        if (typeof params.q !== "string") {
          throw new Error("q must be a non-empty string (1..200 chars).");
        }
        const trimmedQ = params.q.trim();
        if (trimmedQ.length < 1 || trimmedQ.length > 200) {
          throw new Error("q must be between 1 and 200 non-whitespace characters.");
        }
        query.q = trimmedQ;
      }

      if (params.chapter !== undefined && params.chapter !== null && params.chapter !== "") {
        if (!isValidHsChapter(params.chapter)) {
          throw new Error(`Invalid chapter "${params.chapter}": expected 2-digit HS chapter (00..99).`);
        }
        query.chapter = params.chapter.trim();
      }

      if (params.level !== undefined && params.level !== null && params.level !== "") {
        const numericLevel = typeof params.level === "number" ? params.level : Number(params.level);
        if (!isValidHsCodeLevel(numericLevel)) {
          throw new Error(`Invalid level "${params.level}": expected 2, 4, 6, or 8.`);
        }
        query.level = numericLevel;
      }

      if (params.regime !== undefined && params.regime !== null && params.regime !== "") {
        const regime = String(params.regime).trim().toUpperCase();
        if (!isValidHsTariffRegime(regime)) {
          throw new Error(`Invalid regime "${params.regime}".`);
        }
        query.regime = regime;
      }

      const asOf = params.asOf ?? params.as_of ?? params.asOfDate ?? params.as_of_date;
      if (asOf !== undefined && asOf !== null && asOf !== "") {
        if (!isValidIsoDate(asOf)) {
          throw new Error(`Invalid as_of "${asOf}" (expected YYYY-MM-DD).`);
        }
        query.as_of = asOf;
      }

      if (params.page !== undefined && params.page !== null) {
        if (!Number.isInteger(params.page) || params.page < 1 || params.page > 200) {
          throw new Error("page must be an integer between 1 and 200.");
        }
        query.page = params.page;
      }

      if (params.limit !== undefined && params.limit !== null) {
        if (!Number.isInteger(params.limit) || params.limit < 1 || params.limit > 50) {
          throw new Error("limit must be an integer between 1 and 50.");
        }
        query.limit = params.limit;
      }

      const data = await requestJson("GET", "/hs-codes", { query });
      if (Array.isArray(data.items)) {
        return {
          ...data,
          items: data.items.map((item) => ({
            ...item,
            sanitized_source_url: sanitizeOfficialGovDownloadUrl(item?.source_url),
          })),
        };
      }
      return data;
    },

    /**
     * 12. GET /v1/law/hs-codes/{code}
     */
    async getHsCodeDetail(code, params = {}) {
      const normalizedCode = normalizeHsCodeInput(code);
      if (!normalizedCode) {
        throw new Error(
          `Invalid hs_code "${String(code ?? "")}": expected 2, 4, 6, or 8 ASCII digits (optional '.' or space separators).`
        );
      }

      const query = {};
      if (params.regime !== undefined && params.regime !== null && params.regime !== "") {
        const regime = String(params.regime).trim().toUpperCase();
        if (!isValidHsTariffRegime(regime)) {
          throw new Error(`Invalid regime "${params.regime}".`);
        }
        query.regime = regime;
      }

      const asOf = params.asOf ?? params.as_of ?? params.asOfDate ?? params.as_of_date;
      if (asOf !== undefined && asOf !== null && asOf !== "") {
        if (!isValidIsoDate(asOf)) {
          throw new Error(`Invalid as_of "${asOf}" (expected YYYY-MM-DD).`);
        }
        query.as_of = asOf;
      }

      const data = await requestJson(
        "GET",
        `/hs-codes/${encodeURIComponent(normalizedCode)}`,
        { query }
      );
      return {
        ...data,
        sanitized_source_url: sanitizeOfficialGovDownloadUrl(data?.source_url),
        rates: Array.isArray(data?.rates)
          ? data.rates.map((r) => ({
              ...r,
              sanitized_source_url: sanitizeOfficialGovDownloadUrl(r?.source_url),
            }))
          : data?.rates,
      };
    },

    /**
     * 13. POST /v1/law/hs-codes/calculate
     */
    async calculateHsTariff(params) {
      const rawCode = params?.hsCode ?? params?.hs_code ?? params?.code;
      const hsCode = normalizeHsCodeInput(rawCode);
      if (!hsCode) {
        throw new Error(
          `Invalid hs_code "${String(rawCode ?? "")}": expected 2, 4, 6, or 8 ASCII digits.`
        );
      }

      const cifValue = params?.cifValue ?? params?.cif_value;
      if (
        typeof cifValue !== "number" ||
        !Number.isFinite(cifValue) ||
        cifValue <= 0 ||
        cifValue > 1e15
      ) {
        throw new Error(
          "cif_value must be a finite positive number less than or equal to 1e15."
        );
      }

      const payload = {
        hs_code: hsCode,
        cif_value: cifValue,
      };

      const rawCurrency = params?.currency;
      if (rawCurrency !== undefined && rawCurrency !== null && rawCurrency !== "") {
        const currency = String(rawCurrency).trim().toUpperCase();
        if (!isValidHsTariffCurrency(currency)) {
          throw new Error(`Invalid currency "${rawCurrency}": expected VND or USD.`);
        }
        payload.currency = currency;
      }

      const exchangeRateVnd = params?.exchangeRateVnd ?? params?.exchange_rate_vnd;
      if (exchangeRateVnd !== undefined && exchangeRateVnd !== null && exchangeRateVnd !== "") {
        if (
          typeof exchangeRateVnd !== "number" ||
          !Number.isFinite(exchangeRateVnd) ||
          exchangeRateVnd <= 0 ||
          exchangeRateVnd > 1e9
        ) {
          throw new Error(
            "exchange_rate_vnd must be a finite positive number less than or equal to 1e9."
          );
        }
        payload.exchange_rate_vnd = exchangeRateVnd;
      }
      if (payload.currency === "USD" && payload.exchange_rate_vnd === undefined) {
        throw new Error("exchange_rate_vnd is required when currency is 'USD'.");
      }

      const rawRegime = params?.regime;
      if (rawRegime !== undefined && rawRegime !== null && rawRegime !== "") {
        const regime = String(rawRegime).trim().toUpperCase();
        if (!isValidHsTariffRegime(regime)) {
          throw new Error(`Invalid regime "${rawRegime}".`);
        }
        payload.regime = regime;
      }

      const vatRatePct = params?.vatRatePct ?? params?.vat_rate_pct;
      if (vatRatePct !== undefined && vatRatePct !== null && vatRatePct !== "") {
        if (
          typeof vatRatePct !== "number" ||
          !Number.isFinite(vatRatePct) ||
          vatRatePct < 0 ||
          vatRatePct > 100
        ) {
          throw new Error("vat_rate_pct must be a finite number between 0 and 100.");
        }
        payload.vat_rate_pct = vatRatePct;
      }

      const sctRatePct = params?.sctRatePct ?? params?.sct_rate_pct;
      if (sctRatePct !== undefined && sctRatePct !== null && sctRatePct !== "") {
        if (
          typeof sctRatePct !== "number" ||
          !Number.isFinite(sctRatePct) ||
          sctRatePct < 0 ||
          sctRatePct > 500
        ) {
          throw new Error("sct_rate_pct must be a finite number between 0 and 500.");
        }
        payload.sct_rate_pct = sctRatePct;
      }

      const asOf = params?.asOf ?? params?.as_of ?? params?.asOfDate ?? params?.as_of_date;
      if (asOf !== undefined && asOf !== null && asOf !== "") {
        if (!isValidIsoDate(asOf)) {
          throw new Error(`Invalid as_of "${asOf}" (expected YYYY-MM-DD).`);
        }
        payload.as_of = asOf;
      }

      return requestJson("POST", "/hs-codes/calculate", { body: payload });
    },

    /**
     * 14. GET /v1/law/procedures
     */
    async searchProcedures(params = {}) {
      const query = {};
      if (params.q !== undefined && params.q !== null && params.q !== "") {
        if (typeof params.q !== "string") {
          throw new Error("q must be a non-empty string (1..200 chars).");
        }
        const trimmedQ = params.q.trim();
        if (trimmedQ.length < 1 || trimmedQ.length > 200) {
          throw new Error("q must be between 1 and 200 non-whitespace characters.");
        }
        query.q = trimmedQ;
      }

      if (params.level !== undefined && params.level !== null && params.level !== "") {
        const level = String(params.level).trim().toLowerCase();
        if (!isValidProcedureLevel(level)) {
          throw new Error(`Invalid level "${params.level}": expected ministry, province, or ward.`);
        }
        query.level = level;
      }

      const agencyCode = params.agencyCode ?? params.agency_code;
      if (agencyCode !== undefined && agencyCode !== null && agencyCode !== "") {
        if (typeof agencyCode !== "string") {
          throw new Error("agency_code must be a non-empty string (1..64 chars).");
        }
        const trimmedAgency = agencyCode.trim();
        if (trimmedAgency.length < 1 || trimmedAgency.length > 64) {
          throw new Error("agency_code must be between 1 and 64 non-whitespace characters.");
        }
        query.agency_code = trimmedAgency;
      }

      if (params.category !== undefined && params.category !== null && params.category !== "") {
        if (typeof params.category !== "string") {
          throw new Error("category must be a non-empty string (1..200 chars).");
        }
        const trimmedCategory = params.category.trim();
        if (trimmedCategory.length < 1 || trimmedCategory.length > 200) {
          throw new Error("category must be between 1 and 200 non-whitespace characters.");
        }
        query.category = trimmedCategory;
      }

      const fullProcess = params.fullProcess ?? params.full_process;
      if (fullProcess !== undefined && fullProcess !== null && fullProcess !== "") {
        if (typeof fullProcess !== "boolean") {
          throw new Error("full_process must be a boolean.");
        }
        query.full_process = fullProcess;
      }

      if (params.page !== undefined && params.page !== null) {
        if (!Number.isInteger(params.page) || params.page < 1 || params.page > 1000) {
          throw new Error("page must be an integer between 1 and 1000.");
        }
        query.page = params.page;
      }

      const pageSize = params.pageSize ?? params.page_size;
      if (pageSize !== undefined && pageSize !== null) {
        if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) {
          throw new Error("page_size must be an integer between 1 and 50.");
        }
        query.page_size = pageSize;
      }

      const data = await requestJson("GET", "/procedures", { query });
      if (Array.isArray(data.items)) {
        return {
          ...data,
          items: data.items.map((item) => {
            const sanitized = sanitizeDvcqgSourceUrl(item?.source_url);
            return {
              ...item,
              sanitized_source_url: sanitized,
              source_url_valid: sanitized !== null,
            };
          }),
        };
      }
      return data;
    },

    /**
     * 15. GET /v1/law/procedures/{codeOrSlug}
     */
    async getProcedureDetail(codeOrSlug, params = {}) {
      const normalized = typeof codeOrSlug === "string" ? codeOrSlug.trim() : "";
      if (!isValidProcedureCodeOrSlug(normalized)) {
        throw new Error(
          `Invalid procedure codeOrSlug "${normalized}": expected 1..200 ASCII alphanumeric/dot/underscore/hyphen chars (no '..' or slashes).`
        );
      }

      const query = {};
      const asOfDate = params?.asOfDate ?? params?.as_of_date;
      if (asOfDate !== undefined && asOfDate !== null && asOfDate !== "") {
        if (!isValidIsoDate(asOfDate)) {
          throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
        }
        query.as_of_date = asOfDate;
      }

      const data = await requestJson(
        "GET",
        `/procedures/${encodeURIComponent(normalized)}`,
        { query }
      );
      const sanitized = sanitizeDvcqgSourceUrl(data?.source_url);
      return {
        ...data,
        sanitized_source_url: sanitized,
        source_url_valid: sanitized !== null,
      };
    },

    /**
     * OpenAPI operationId aliases for full 37-operation parity.
     */
    async checkBusinessRisk(params) {
      return this.lookupBusinessRisk(params);
    },
    async searchCaseLawPrecedents(params = {}) {
      return this.listCaseLaw(params);
    },
    async getCaseLawPrecedent(slug) {
      return this.getCaseLaw(slug);
    },
    async getProcedure(codeOrSlug, params = {}) {
      return this.getProcedureDetail(codeOrSlug, params);
    },

    /**
     * 16. GET /v1/law/article
     */
    async getArticle(params) {
      const nodeUri = String(params?.nodeUri ?? params?.node_uri ?? "").trim();
      if (!nodeUri) {
        throw new Error("getArticle requires a non-empty node_uri.");
      }
      const query = { node_uri: nodeUri };
      const asOfDate = params?.asOfDate ?? params?.as_of_date;
      if (asOfDate !== undefined && asOfDate !== null && asOfDate !== "") {
        if (!isValidIsoDate(asOfDate)) {
          throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
        }
        query.as_of_date = asOfDate;
      }
      return requestJson("GET", "/article", { query });
    },

    /**
     * 17. GET /v1/law/as-of
     */
    async getLawAsOf(params) {
      const docUri = String(params?.docUri ?? params?.doc_uri ?? "").trim();
      if (!docUri) {
        throw new Error("getLawAsOf requires a non-empty doc_uri.");
      }
      const asOfDate = String(
        params?.asOfDate ?? params?.as_of_date ?? formatVietnamTodayIsoDate(nowImpl())
      ).trim();
      if (!isValidIsoDate(asOfDate)) {
        throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
      }
      const query = { doc_uri: docUri, as_of_date: asOfDate };
      if (params?.locale === "vi" || params?.locale === "en") {
        query.locale = params.locale;
      }
      return requestJson("GET", "/as-of", { query });
    },

    /**
     * 18. POST /v1/law/compare
     */
    async compareVersions(params) {
      const nodeUri = String(params?.nodeUri ?? params?.node_uri ?? "").trim();
      const dateA = String(params?.dateA ?? params?.date_a ?? "").trim();
      const dateB = String(params?.dateB ?? params?.date_b ?? "").trim();
      if (!nodeUri) {
        throw new Error("compareVersions requires a non-empty node_uri.");
      }
      if (!isValidIsoDate(dateA) || !isValidIsoDate(dateB)) {
        throw new Error("compareVersions requires valid YYYY-MM-DD date_a and date_b.");
      }
      return requestJson("POST", "/compare", {
        body: { node_uri: nodeUri, date_a: dateA, date_b: dateB },
      });
    },

    /**
     * 19. POST /v1/law/related
     */
    async getRelatedLaws(params) {
      const docUri = String(params?.docUri ?? params?.doc_uri ?? "").trim();
      if (!docUri) {
        throw new Error("getRelatedLaws requires a non-empty doc_uri.");
      }
      const payload = { doc_uri: docUri };
      const relationTypes = params?.relationTypes ?? params?.relation_types;
      if (Array.isArray(relationTypes) && relationTypes.length > 0) {
        payload.relation_types = relationTypes;
      }
      if (Number.isInteger(params?.depth)) {
        if (params.depth < 1 || params.depth > 3) {
          throw new Error("depth must be an integer between 1 and 3.");
        }
        payload.depth = params.depth;
      }
      return requestJson("POST", "/related", { body: payload });
    },

    /**
     * 20. POST /v1/law/recent-changes
     */
    async getRecentChanges(params) {
      const sinceDate = String(params?.sinceDate ?? params?.since_date ?? "").trim();
      if (!isValidIsoDate(sinceDate)) {
        throw new Error(`Invalid since_date "${sinceDate}" (expected YYYY-MM-DD).`);
      }
      const payload = { since_date: sinceDate };
      if (Array.isArray(params?.domains) && params.domains.length > 0) {
        payload.domains = params.domains;
      }
      const impactLevel = params?.impactLevel ?? params?.impact_level;
      if (impactLevel) {
        payload.impact_level = impactLevel;
      }
      return requestJson("POST", "/recent-changes", { body: payload });
    },

    /**
     * 21. GET /v1/law/catalog
     */
    async browseCatalog(params = {}) {
      const asOfDate = params.asOfDate ?? params.as_of_date;
      if (asOfDate !== undefined && asOfDate !== null && asOfDate !== "") {
        if (!isValidIsoDate(asOfDate)) {
          throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
        }
      }
      if (params.scope === "central" && params.province) {
        throw new Error("Cannot combine scope='central' with province.");
      }
      const query = {
        q: typeof params.q === "string" ? params.q.trim() || undefined : undefined,
        domain: params.domain || undefined,
        doc_type: params.docType ?? params.doc_type ?? undefined,
        as_of_date: asOfDate || undefined,
        status: params.status || undefined,
        issuer: params.issuer || undefined,
        year: Number.isInteger(params.year) ? params.year : undefined,
        scope: params.scope || undefined,
        province: params.province || undefined,
        sort: params.sort || undefined,
        page: Number.isInteger(params.page) ? params.page : undefined,
        limit: Number.isInteger(params.limit) ? params.limit : undefined,
      };
      return requestJson("GET", "/catalog", { query });
    },

    /**
     * 22. POST /v1/law/wiki/topics
     */
    async getWikiTopic(params) {
      const slugOrQuery = String(
        params?.slugOrQuery ?? params?.slug_or_query ?? params?.query ?? ""
      ).trim();
      if (!slugOrQuery) {
        throw new Error("getWikiTopic requires a non-empty slug_or_query.");
      }
      const payload = { slug_or_query: slugOrQuery };
      const includeStale = params?.includeStale ?? params?.include_stale;
      if (typeof includeStale === "boolean") {
        payload.include_stale = includeStale;
      }
      return requestJson("POST", "/wiki/topics", { body: payload });
    },

    /**
     * 23. GET /v1/law/wiki/topics/{slug}
     */
    async getWikiTopicBySlug(slug, params = {}) {
      const normalized = typeof slug === "string" ? slug.trim() : "";
      if (!isValidCaseLawSlug(normalized)) {
        throw new Error(`Invalid wiki topic slug "${normalized}".`);
      }
      const query = {};
      const includeStale = params?.includeStale ?? params?.include_stale;
      if (typeof includeStale === "boolean") {
        query.include_stale = includeStale;
      }
      return requestJson("GET", `/wiki/topics/${encodeURIComponent(normalized)}`, { query });
    },

    /**
     * 24. POST /v1/law/compliance/obligations
     */
    async checkObligations(params) {
      const periodYm = String(params?.periodYm ?? params?.period_ym ?? "").trim();
      if (!isValidPeriodYm(periodYm)) {
        throw new Error(`Invalid period_ym "${periodYm}" (expected YYYY-MM).`);
      }
      const entityProfile = params?.entityProfile ?? params?.entity_profile;
      const rawProfileId = params?.entityProfileId ?? params?.entity_profile_id;
      const entityProfileId =
        typeof rawProfileId === "string" && rawProfileId.trim().length > 0
          ? rawProfileId.trim()
          : undefined;
      if (!entityProfile && !entityProfileId) {
        throw new Error("checkObligations requires entity_profile or entity_profile_id.");
      }
      if (entityProfileId !== undefined && !isValidUuid(entityProfileId)) {
        throw new Error(`Invalid entity_profile_id "${entityProfileId}" (expected UUID).`);
      }
      const payload = { period_ym: periodYm };
      if (entityProfile && typeof entityProfile === "object") {
        payload.entity_profile = entityProfile;
      }
      if (entityProfileId) {
        payload.entity_profile_id = entityProfileId.trim();
      }
      return requestJson("POST", "/compliance/obligations", { body: payload });
    },

    /**
     * 25. POST /v1/law/compliance/impact
     */
    async assessRegulatoryImpact(params) {
      const nodeUri = String(params?.nodeUri ?? params?.node_uri ?? "").trim();
      const docUri = String(params?.docUri ?? params?.doc_uri ?? "").trim();
      const dateA = String(params?.dateA ?? params?.date_a ?? "").trim();
      const dateB = String(params?.dateB ?? params?.date_b ?? "").trim();
      if (!nodeUri && !docUri) {
        throw new Error("assessRegulatoryImpact requires node_uri or doc_uri.");
      }
      if (!isValidIsoDate(dateA) || !isValidIsoDate(dateB) || dateA > dateB) {
        throw new Error("assessRegulatoryImpact requires valid YYYY-MM-DD date_a <= date_b.");
      }
      const entityProfile = params?.entityProfile ?? params?.entity_profile;
      const entityProfileId = params?.entityProfileId ?? params?.entity_profile_id;
      const projectId = params?.projectId ?? params?.project_id;
      if (!entityProfile && !entityProfileId && !projectId) {
        throw new Error(
          "assessRegulatoryImpact requires entity_profile, entity_profile_id, or project_id."
        );
      }
      const payload = { date_a: dateA, date_b: dateB };
      if (nodeUri) payload.node_uri = nodeUri;
      if (docUri) payload.doc_uri = docUri;
      if (entityProfile && typeof entityProfile === "object") {
        payload.entity_profile = entityProfile;
      }
      if (entityProfileId) {
        if (!isValidUuid(entityProfileId)) {
          throw new Error(`Invalid entity_profile_id "${entityProfileId}".`);
        }
        payload.entity_profile_id = entityProfileId.trim();
      }
      if (projectId) {
        if (!isValidUuid(projectId)) {
          throw new Error(`Invalid project_id "${projectId}".`);
        }
        payload.project_id = projectId.trim();
      }
      if (Array.isArray(params?.domains) && params.domains.length > 0) {
        payload.domains = params.domains;
      }
      return requestJson("POST", "/compliance/impact", { body: payload });
    },

    /**
     * 26. POST /v1/law/watch/subscriptions
     */
    async subscribeChanges(params = {}) {
      const payload = {};
      if (Array.isArray(params.domains)) payload.domains = params.domains;
      const docUris = params.docUris ?? params.doc_uris;
      if (Array.isArray(docUris)) payload.doc_uris = docUris;
      const entityProfileId = params.entityProfileId ?? params.entity_profile_id;
      if (entityProfileId) {
        if (!isValidUuid(entityProfileId)) {
          throw new Error(`Invalid entity_profile_id "${entityProfileId}".`);
        }
        payload.entity_profile_id = entityProfileId.trim();
      }
      const deliveryMode = params.deliveryMode ?? params.delivery_mode;
      if (deliveryMode) payload.delivery_mode = deliveryMode;
      const webhookUrl = params.webhookUrl ?? params.webhook_url;
      if (webhookUrl !== undefined) payload.webhook_url = webhookUrl;
      const subscriptionScope = params.subscriptionScope ?? params.subscription_scope;
      if (subscriptionScope) payload.subscription_scope = subscriptionScope;
      return requestJson("POST", "/watch/subscriptions", { body: payload });
    },

    /**
     * 27. GET /v1/law/watch/subscriptions
     */
    async listWatchSubscriptions() {
      return requestJson("GET", "/watch/subscriptions");
    },

    /**
     * 28. DELETE /v1/law/watch/subscriptions/{id}
     */
    async deleteWatchSubscription(id) {
      const normalized = typeof id === "string" ? id.trim() : "";
      if (!isValidUuid(normalized)) {
        throw new Error(`Invalid subscription id "${normalized}" (expected UUID).`);
      }
      return requestJson("DELETE", `/watch/subscriptions/${encodeURIComponent(normalized)}`);
    },

    /**
     * 29. POST /v1/law/feedback
     */
    async submitFeedback(params) {
      const category = String(params?.category ?? "").trim();
      const summary = String(params?.summary ?? "").trim();
      if (!category || summary.length < 10) {
        throw new Error("submitFeedback requires category and summary (>= 10 chars).");
      }
      const payload = { category, summary };
      const nodeUri = params?.nodeUri ?? params?.node_uri;
      if (nodeUri) payload.node_uri = String(nodeUri).trim();
      const docNumber = params?.docNumber ?? params?.doc_number;
      if (docNumber) payload.doc_number = String(docNumber).trim();
      const asOfDate = params?.asOfDate ?? params?.as_of_date;
      if (asOfDate) {
        if (!isValidIsoDate(asOfDate)) {
          throw new Error(`Invalid as_of_date "${asOfDate}".`);
        }
        payload.as_of_date = asOfDate;
      }
      const officialRefUrl = params?.officialReferenceUrl ?? params?.official_reference_url;
      if (officialRefUrl) {
        const sanitized = sanitizeOfficialGovDownloadUrl(officialRefUrl);
        if (!sanitized) {
          throw new Error("official_reference_url must be a valid official .gov.vn HTTPS URL.");
        }
        payload.official_reference_url = sanitized;
      }
      const practitionerRole = params?.practitionerRole ?? params?.practitioner_role;
      if (practitionerRole) {
        payload.practitioner_role = String(practitionerRole).trim();
      }
      return requestJson("POST", "/feedback", { body: payload });
    },

    /**
     * 30. GET /v1/law/annotations
     */
    async listAnnotations() {
      return requestJson("GET", "/annotations");
    },

    /**
     * 31. POST /v1/law/annotations
     */
    async createAnnotation(params) {
      const kind = String(params?.kind ?? "").trim();
      const nodeUri = String(params?.nodeUri ?? params?.node_uri ?? "").trim();
      const title = String(params?.title ?? "").trim();
      if (!kind || !nodeUri || !title) {
        throw new Error("createAnnotation requires kind, node_uri, and title.");
      }
      const payload = { kind, node_uri: nodeUri, title };
      const noteBody = params?.noteBody ?? params?.note_body;
      if (typeof noteBody === "string" && noteBody.trim()) {
        payload.note_body = noteBody.trim();
      }
      return requestJson("POST", "/annotations", { body: payload });
    },

    /**
     * 32. DELETE /v1/law/annotations/{id}
     */
    async deleteAnnotation(id) {
      const normalized = typeof id === "string" ? id.trim() : "";
      if (!isValidUuid(normalized)) {
        throw new Error(`Invalid annotation id "${normalized}" (expected UUID).`);
      }
      return requestJson("DELETE", `/annotations/${encodeURIComponent(normalized)}`);
    },

    /**
     * 33. GET /v1/law/entitlements
     */
    async getEntitlements() {
      return requestJson("GET", "/entitlements");
    },

    /**
     * 34. GET /v1/law/risk/watchlist
     */
    async listMstWatchlist(params = {}) {
      const query = {
        limit: Number.isInteger(params.limit) ? params.limit : undefined,
        offset: Number.isInteger(params.offset) ? params.offset : undefined,
      };
      return requestJson("GET", "/risk/watchlist", { query });
    },

    /**
     * 35. POST /v1/law/risk/watchlist
     */
    async addMstWatchlistItems(params) {
      if (!Array.isArray(params?.items) || params.items.length === 0) {
        throw new Error("addMstWatchlistItems requires a non-empty items array.");
      }
      const payload = { items: params.items };
      const subscriptionId = params?.subscriptionId ?? params?.subscription_id;
      if (subscriptionId) {
        if (!isValidUuid(subscriptionId)) {
          throw new Error(`Invalid subscription_id "${subscriptionId}" (expected UUID).`);
        }
        payload.subscription_id = subscriptionId.trim();
      }
      return requestJson("POST", "/risk/watchlist", { body: payload });
    },

    /**
     * 36. DELETE /v1/law/risk/watchlist/{id}
     */
    async deleteMstWatchlistItem(id) {
      const normalized = typeof id === "string" ? id.trim() : "";
      if (!isValidUuid(normalized)) {
        throw new Error(`Invalid watchlist item id "${normalized}" (expected UUID).`);
      }
      return requestJson("DELETE", `/risk/watchlist/${encodeURIComponent(normalized)}`);
    },

    /**
     * 37. POST /v1/law/risk/corrections
     */
    async createBusinessRiskCorrection(params) {
      const taxCode = String(params?.taxCode ?? params?.tax_code ?? "").trim();
      const evidenceNote = String(params?.evidenceNote ?? params?.evidence_note ?? "").trim();
      if (!isValidTaxCode(taxCode)) {
        throw new Error(`Invalid tax_code "${taxCode}".`);
      }
      if (!evidenceNote) {
        throw new Error("createBusinessRiskCorrection requires a non-empty evidence_note.");
      }
      const payload = { tax_code: taxCode, evidence_note: evidenceNote };
      const targetRecordId = params?.targetRecordId ?? params?.target_record_id;
      if (targetRecordId !== undefined && targetRecordId !== null) {
        if (!isValidUuid(targetRecordId)) {
          throw new Error(`Invalid target_record_id "${targetRecordId}" (expected UUID).`);
        }
        payload.target_record_id = targetRecordId.trim();
      }
      const noticeNum =
        params?.reinstatementNoticeNumber ?? params?.reinstatement_notice_number;
      if (typeof noticeNum === "string" && noticeNum.trim()) {
        payload.reinstatement_notice_number = noticeNum.trim();
      }
      return requestJson("POST", "/risk/corrections", { body: payload });
    },
  };
}
