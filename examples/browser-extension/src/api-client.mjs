/**
 * Zero-dependency REST v1 API client for the DOS Legal Chrome/Edge Manifest V3
 * Browser Extension Starter (`examples/browser-extension/`).
 *
 * Covers all 10 canonical REST v1 routes synced with `docs/openapi-v1.yaml`:
 * - POST /v1/law/search
 * - POST /v1/law/citations/verify
 * - POST /v1/law/effectiveness
 * - GET  /v1/law/case-law
 * - GET  /v1/law/case-law/{slug}
 * - GET  /v1/law/templates
 * - GET  /v1/law/templates/{id}
 * - GET  /v1/law/templates/{id}/docx
 * - POST /v1/law/risk/lookup
 * - POST /v1/law/risk/invoice-check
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
  isValidIsoDate,
  isValidTaxCode,
  isValidTemplateId,
  redactSecrets,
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
  };
}
