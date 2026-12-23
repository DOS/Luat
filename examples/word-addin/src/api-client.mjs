/**
 * Zero-dependency REST v1 API client for the DOS Legal Microsoft Word Add-in Starter
 * (`examples/word-addin/`).
 *
 * Covers the 4 core corporate contract review workflows synced with `docs/openapi-v1.yaml`:
 * - POST /v1/law/citations/verify
 * - POST /v1/law/effectiveness (canonical per docs/openapi-v1.yaml)
 * - POST /v1/law/risk/lookup (strictly POST JSON — never MST in URLs)
 * - GET  /v1/law/procedures & GET /v1/law/procedures/{codeOrSlug}
 *
 * Security guarantees:
 * - Strict SSRF allowlist (`https://api.dos.ai`, `https://beta-api.dos.ai`, or local loopback HTTP)
 * - `redirect: "error"` on every outbound request
 * - Bounded AbortController timeout
 * - Secret redaction (`dos_sk_...`, `Bearer ...`, `x-api-key`, `whsec_...`) on all errors
 *
 * @license Apache-2.0
 */

import {
  DEFAULT_API_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  assertAllowedApiBaseUrl,
  classifyRiskGate,
  extractContractEntities,
  isAllowedApiBaseUrl,
  isConsolidatedVbhn,
  isValidCanonicalUri,
  isValidIsoDate,
  isValidProcedureCodeOrSlug,
  isValidProcedureLevel,
  isValidTaxCode,
  normalizeTaxCodeInput,
  partitionOperativeAndVbhn,
  redactSecrets,
  sanitizeOfficialGovUrl,
} from "./core.mjs";

/**
 * Structured API error with secret-redacted message and X-Request-Id diagnostics.
 */
export class DosLawWordAddinApiError extends Error {
  constructor(
    message,
    { status = 0, code = "UNKNOWN_ERROR", requestId = null } = {}
  ) {
    super(message);
    this.name = "DosLawWordAddinApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

function generateRequestId() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `word-${globalThis.crypto.randomUUID()}`;
  }
  return `word-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export function formatVietnamTodayIsoDate(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(date);
}

/**
 * Creates a zero-dependency REST v1 client for the DOS Legal Word Add-in.
 *
 * @param {{
 *   baseUrl?: string,
 *   apiKey?: string,
 *   fetchImpl?: typeof globalThis.fetch,
 *   timeoutMs?: number,
 *   nowImpl?: () => Date,
 * }} [options]
 */
export function createWordAddinApiClient({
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
      throw new DosLawWordAddinApiError(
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
        throw new DosLawWordAddinApiError(safeMsg, {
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
        throw new DosLawWordAddinApiError(safeMsg, {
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
      throw new DosLawWordAddinApiError(safeFullMsg, {
        status: response.status,
        code: redactSecrets(String(errCode), secretList),
        requestId: parsed?.error?.request_id ?? responseRequestId,
      });
    }

    if (parsed === null || typeof parsed !== "object") {
      throw new DosLawWordAddinApiError(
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

  const client = {
    baseUrl: normalizedBaseUrl,

    /**
     * 1. POST /v1/law/citations/verify
     * Verifies a legal citation against primary statutes and separates VBHN evidence.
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
        claim_text: claimText.slice(0, 4000),
        cited_doc_number: citedDocNumber.slice(0, 128),
      };

      const citedArticle = String(
        params?.citedArticle ?? params?.cited_article ?? ""
      ).trim();
      if (citedArticle) {
        payload.cited_article = citedArticle.slice(0, 128);
      }

      const asOfDate = params?.asOfDate ?? params?.as_of_date;
      if (asOfDate !== undefined && asOfDate !== null && asOfDate !== "") {
        if (!isValidIsoDate(asOfDate)) {
          throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
        }
        payload.as_of_date = asOfDate;
      }

      const data = await requestJson("POST", "/citations/verify", { body: payload });
      const evidenceItems = Array.isArray(data?.evidence_pack?.evidence)
        ? data.evidence_pack.evidence
        : [];
      const partitioned = partitionOperativeAndVbhn(evidenceItems);
      const isVbhn = isConsolidatedVbhn(citedDocNumber);

      return {
        ...data,
        is_vbhn: isVbhn,
        operative_evidence: partitioned.operative,
        vbhn_evidence: partitioned.consolidatedVbhn,
      };
    },

    /**
     * 2. POST /v1/law/effectiveness (canonical per docs/openapi-v1.yaml)
     * Checks point-in-time legal effectiveness of a canonical ELI/AKN URI.
     */
    async checkEffectiveness(params) {
      const uri = String(
        params?.docUriOrNodeUri ??
          params?.doc_uri_or_node_uri ??
          params?.uri ??
          ""
      )
        .trim()
        .toLowerCase();

      if (!isValidCanonicalUri(uri)) {
        throw new Error(
          `Invalid canonical URI "${uri}": expected vn/{doc_type}/{year}/{slug}(/...).`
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

      const data = await requestJson("POST", "/effectiveness", {
        body: {
          doc_uri_or_node_uri: uri,
          as_of_date: asOfDate,
        },
      });

      return {
        ...data,
        is_vbhn: isConsolidatedVbhn(uri) || isConsolidatedVbhn(data),
      };
    },

    /**
     * 3. POST /v1/law/risk/lookup
     * Strictly POST JSON (never GET) to keep MST/CCCD out of URLs and access logs.
     * Attaches a fail-closed `risk_gate` (`ALLOW` | `WARN` | `HOLD` | `REFUSE`).
     */
    async lookupBusinessRisk(params) {
      const taxCode = normalizeTaxCodeInput(
        String(params?.taxCode ?? params?.tax_code ?? "")
      );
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

      const data = await requestJson("POST", "/risk/lookup", { body: payload });
      return {
        ...data,
        risk_gate: classifyRiskGate(data),
      };
    },

    /**
     * 4a. GET /v1/law/procedures
     * Searches Vietnamese Administrative Procedures (TTHC) from DVCQG.
     */
    async searchProcedures(params = {}) {
      const query = {};
      if (params.q !== undefined && params.q !== null && params.q !== "") {
        const trimmedQ = String(params.q).trim();
        if (trimmedQ.length < 1 || trimmedQ.length > 200) {
          throw new Error("q must be between 1 and 200 characters.");
        }
        query.q = trimmedQ;
      }
      if (params.level !== undefined && params.level !== null && params.level !== "") {
        if (!isValidProcedureLevel(params.level)) {
          throw new Error(
            `Invalid procedure level "${params.level}": expected ministry, province, or ward.`
          );
        }
        query.level = params.level;
      }
      const agencyCode = params.agencyCode ?? params.agency_code;
      if (typeof agencyCode === "string" && agencyCode.trim().length > 0) {
        query.agency_code = agencyCode.trim().slice(0, 64);
      }
      if (typeof params.category === "string" && params.category.trim().length > 0) {
        query.category = params.category.trim().slice(0, 200);
      }
      const fullProcess = params.fullProcess ?? params.full_process;
      if (typeof fullProcess === "boolean") {
        query.full_process = String(fullProcess);
      }
      if (Number.isInteger(params.page) && params.page >= 1) {
        query.page = params.page;
      }
      const pageSize = params.pageSize ?? params.page_size ?? params.limit;
      if (Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 50) {
        query.page_size = pageSize;
      }

      const data = await requestJson("GET", "/procedures", { query });
      if (Array.isArray(data.items)) {
        return {
          ...data,
          items: data.items.map((item) => ({
            ...item,
            sanitized_source_url: sanitizeOfficialGovUrl(item?.source_url),
          })),
        };
      }
      return data;
    },

    /**
     * 4b. GET /v1/law/procedures/{codeOrSlug}
     * Retrieves full DVCQG Administrative Procedure detail & legal-basis drift alerts.
     */
    async getProcedure(codeOrSlug, asOfDate) {
      const normalized = typeof codeOrSlug === "string" ? codeOrSlug.trim() : "";
      if (!isValidProcedureCodeOrSlug(normalized)) {
        throw new Error(
          `Invalid procedure codeOrSlug "${normalized}": expected 1..200 safe ASCII characters without "..".`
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
        `/procedures/${encodeURIComponent(normalized)}`,
        { query }
      );
      return {
        ...data,
        sanitized_source_url: sanitizeOfficialGovUrl(data?.source_url),
      };
    },

    /**
     * High-level contract clause scanner: extracts citations, VBHN refs, canonical URIs,
     * MST tax codes, and DVCQG procedure codes from selected Word text and verifies them
     * with bounded concurrency and per-item error isolation.
     */
    async scanContractSelection(selectionText, { asOfDate, maxPerKind = 5 } = {}) {
      let effectiveDate;
      if (asOfDate === undefined || asOfDate === null || asOfDate === "") {
        effectiveDate = formatVietnamTodayIsoDate(nowImpl());
      } else if (isValidIsoDate(asOfDate)) {
        effectiveDate = asOfDate;
      } else {
        throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
      }
      const entities = extractContractEntities(selectionText);
      const limit = Math.max(1, Math.min(Number(maxPerKind) || 5, 10));

      const citationResults = [];
      for (const cite of entities.citations.slice(0, limit)) {
        try {
          const result = await client.verifyCitation({
            claimText: cite.claimText || cite.raw,
            citedDocNumber: cite.citedDocNumber,
            citedArticle: cite.citedArticle ?? undefined,
            asOfDate: effectiveDate,
          });
          citationResults.push({ ok: true, input: cite, data: result });
        } catch (err) {
          citationResults.push({
            ok: false,
            input: cite,
            error: redactSecrets(err?.message ?? String(err), secretList),
          });
        }
      }

      const effectivenessResults = [];
      for (const uri of entities.canonicalUris.slice(0, limit)) {
        try {
          const result = await client.checkEffectiveness({
            docUriOrNodeUri: uri,
            asOfDate: effectiveDate,
          });
          effectivenessResults.push({ ok: true, input: uri, data: result });
        } catch (err) {
          effectivenessResults.push({
            ok: false,
            input: uri,
            error: redactSecrets(err?.message ?? String(err), secretList),
          });
        }
      }

      const riskResults = [];
      for (const taxCode of entities.taxCodes.slice(0, limit)) {
        try {
          const result = await client.lookupBusinessRisk({ taxCode });
          riskResults.push({ ok: true, input: taxCode, data: result });
        } catch (err) {
          riskResults.push({
            ok: false,
            input: taxCode,
            error: redactSecrets(err?.message ?? String(err), secretList),
          });
        }
      }

      const procedureResults = [];
      for (const code of entities.procedureCodes.slice(0, limit)) {
        try {
          const result = await client.getProcedure(code, effectiveDate);
          procedureResults.push({ ok: true, input: code, data: result });
        } catch (err) {
          procedureResults.push({
            ok: false,
            input: code,
            error: redactSecrets(err?.message ?? String(err), secretList),
          });
        }
      }

      const skipped = {
        citations: Math.max(0, entities.citations.length - citationResults.length),
        canonicalUris: Math.max(
          0,
          entities.canonicalUris.length - effectivenessResults.length
        ),
        taxCodes: Math.max(0, entities.taxCodes.length - riskResults.length),
        procedureCodes: Math.max(
          0,
          entities.procedureCodes.length - procedureResults.length
        ),
      };

      return {
        asOfDate: effectiveDate,
        truncated: entities.truncated,
        skipped,
        ambiguousTaxCodes: entities.ambiguousTaxCodes,
        entities,
        citationResults,
        effectivenessResults,
        riskResults,
        procedureResults,
      };
    },
  };

  return client;
}
