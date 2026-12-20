/**
 * Zero-dependency ESM client for DOS Legal Public API v1 (`https://api.dos.ai/v1/law`).
 *
 * Canonical REST endpoints synced with `docs/openapi-v1.yaml`:
 * - POST /v1/law/search
 * - GET  /v1/law/case-law
 * - GET  /v1/law/case-law/{slug}
 * - POST /v1/law/citations/verify
 * - POST /v1/law/effectiveness
 */

export const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";
export const ALLOWED_HTTPS_HOSTS = new Set(["api.dos.ai", "beta-api.dos.ai"]);
export const PRECEDENT_URL_PREFIX = "https://anle.toaan.gov.vn/";
export const DEFAULT_TIMEOUT_MS = 15_000;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CASE_LAW_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Canonical ELI/AKN URI grammar synced with specs/canonical-uri.md and actions/audit-citations/run-action.mjs.
export const LEGAL_DOC_TYPES = new Set([
  "hp",
  "bl",
  "luat",
  "nq",
  "pl",
  "l",
  "nd",
  "qd",
  "tt",
  "ttlt",
  "ct",
  "vbhn",
  "cv",
  "tb",
  "khac",
]);

const SEGMENT_DEPTH = {
  part: 1,
  app: 1,
  ch: 2,
  sec: 3,
  art: 4,
  cl: 5,
  pt: 6,
};

const URI_YEAR_RE = /^(19\d{2}|20\d{2}|21\d{2})$/;
const URI_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const URI_SEGMENT_RE = /^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const URI_CANDIDATE_RE =
  /vn\/[a-z0-9_-]+\/[0-9]{4}\/[a-z0-9][a-z0-9-]*(?:\/[a-z0-9_-]+)*(?:#[A-Za-z0-9_-]+)?/g;

/**
 * Redacts Bearer tokens, DOS API keys, webhook secrets, and caller-supplied secret literals.
 */
export function redactSecrets(text, extraSecrets = []) {
  const literals = Array.from(
    new Set(
      extraSecrets
        .flatMap((v) => (typeof v === "string" && v ? [v, v.trim()] : []))
        .filter((v) => v.length >= 4)
    )
  ).sort((a, b) => b.length - a.length);

  let out = String(text ?? "")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/whsec_[A-Za-z0-9_.-]+/g, "whsec_[REDACTED]");

  for (const secret of literals) {
    out = out.replaceAll(secret, "[REDACTED]");
  }
  return out;
}

/**
 * Strict SSRF endpoint guard: allows pinned official DOS HTTPS hosts (`api.dos.ai`,
 * `beta-api.dos.ai`) or local loopback HTTP without embedded credentials.
 */
export function isAllowedEndpointUrl(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === "https:") {
    return ALLOWED_HTTPS_HOSTS.has(host);
  }
  if (parsed.protocol === "http:") {
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  }
  return false;
}

/**
 * Validates and normalizes the API base URL, throwing on SSRF-unsafe URLs or query/hash components.
 */
export function validateBaseUrl(raw = DEFAULT_BASE_URL) {
  const candidate = typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : DEFAULT_BASE_URL;
  if (!isAllowedEndpointUrl(candidate)) {
    throw new Error(
      "Invalid DOS Law baseUrl: must target https://api.dos.ai, https://beta-api.dos.ai, or local loopback http://127.0.0.1 / http://localhost without embedded credentials."
    );
  }
  const parsed = new URL(candidate);
  if (parsed.search || parsed.hash) {
    throw new Error("Invalid DOS Law baseUrl: query strings and fragments are not permitted.");
  }
  return candidate.replace(/\/+$/, "");
}

/**
 * Validates that a Supreme Court Precedent source URL belongs strictly to `https://anle.toaan.gov.vn/`.
 */
export function isValidPrecedentSourceUrl(raw) {
  if (typeof raw !== "string" || !raw.startsWith(PRECEDENT_URL_PREFIX)) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    parsed.hostname.toLowerCase() === "anle.toaan.gov.vn" &&
    !parsed.username &&
    !parsed.password &&
    (parsed.port === "" || parsed.port === "443") &&
    parsed.pathname.startsWith("/")
  );
}

/**
 * Validates strict YYYY-MM-DD calendar dates.
 */
export function isValidIsoDate(raw) {
  if (typeof raw !== "string" || !ISO_DATE_RE.test(raw)) {
    return false;
  }
  const [yRaw, mRaw, dRaw] = raw.split("-");
  const year = Number(yRaw);
  const month = Number(mRaw);
  const day = Number(dRaw);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Validates a Canonical ELI/AKN URI string according to `specs/canonical-uri.md`.
 */
export function validateCanonicalUri(rawCandidate) {
  if (typeof rawCandidate !== "string" || rawCandidate.trim().length === 0) {
    return { valid: false, uri: "", error: "Canonical URI must be a non-empty string." };
  }
  const trimmed = rawCandidate.trim();
  const hashIdx = trimmed.indexOf("#");
  const uri = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;

  if (uri.length < 8 || uri.length > 256 || uri.includes("..") || uri.includes("//")) {
    return { valid: false, uri: trimmed, error: "Canonical URI length or path syntax is invalid." };
  }
  const parts = uri.split("/");
  if (parts.length < 4) {
    return {
      valid: false,
      uri: trimmed,
      error: "Canonical URI must follow vn/{doc_type}/{year}/{normalized_number}.",
    };
  }
  const [country, docType, yearStr, normalizedNumber, ...segments] = parts;
  if (country !== "vn") {
    return { valid: false, uri: trimmed, error: "Canonical URI country prefix must be 'vn'." };
  }
  if (!LEGAL_DOC_TYPES.has(docType)) {
    return { valid: false, uri: trimmed, error: `Unknown Canonical URI doc_type "${docType}".` };
  }
  if (!URI_YEAR_RE.test(yearStr)) {
    return {
      valid: false,
      uri: trimmed,
      error: `Invalid Canonical URI year "${yearStr}" (expected 1900..2199).`,
    };
  }
  if (!URI_SLUG_RE.test(normalizedNumber)) {
    return {
      valid: false,
      uri: trimmed,
      error: `Invalid normalized document number slug "${normalizedNumber}".`,
    };
  }
  let lastDepth = 0;
  for (const seg of segments) {
    const m = URI_SEGMENT_RE.exec(seg);
    if (!m) {
      return {
        valid: false,
        uri: trimmed,
        error: `Invalid structural segment "${seg}" in Canonical URI.`,
      };
    }
    const depth = SEGMENT_DEPTH[m[1]];
    if (depth <= lastDepth) {
      return {
        valid: false,
        uri: trimmed,
        error: `Invalid structural hierarchy order at "${seg}" (depth must strictly increase).`,
      };
    }
    lastDepth = depth;
  }
  return {
    valid: true,
    uri,
    docType,
    year: Number(yearStr),
    normalizedNumber,
    segments,
    error: null,
  };
}

function isUriBoundaryChar(ch) {
  if (!ch) return false;
  if (ch === "/" || ch === "-" || ch === "_") return true;
  return /[\p{L}\p{N}\p{M}]/u.test(ch);
}

/**
 * Extracts Canonical ELI/AKN URI occurrences (both valid and malformed) with 0-based line/character offsets.
 */
export function extractCanonicalUris(text) {
  if (typeof text !== "string" || text.length === 0) {
    return [];
  }
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      lineStarts.push(i + 1);
    }
  }
  const getLineCol = (offset) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lineStarts[mid] <= offset) lo = mid + 1;
      else hi = mid - 1;
    }
    return { line: hi, character: offset - lineStarts[hi] };
  };

  const results = [];
  URI_CANDIDATE_RE.lastIndex = 0;
  let match;
  while ((match = URI_CANDIDATE_RE.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];
    const end = start + raw.length;
    if (isUriBoundaryChar(text[start - 1]) || isUriBoundaryChar(text[end])) {
      continue;
    }
    const validation = validateCanonicalUri(raw);
    const startPos = getLineCol(start);
    const endPos = getLineCol(end);
    results.push({
      raw,
      uri: validation.uri || raw,
      start,
      end,
      line: startPos.line,
      character: startPos.character,
      endLine: endPos.line,
      endCharacter: endPos.character,
      valid: validation.valid,
      docType: validation.docType ?? null,
      error: validation.error,
    });
  }
  return results;
}

/**
 * Detects whether a legal document reference is a consolidated VBHN text (Văn bản hợp nhất),
 * which must be separated from operative statutory enactments.
 */
export function isConsolidatedLegalDocRef(docUri, docNumber, docType) {
  const normalizedType = typeof docType === "string" ? docType.trim().toLowerCase() : "";
  if (normalizedType === "vbhn") {
    return true;
  }
  const uri = typeof docUri === "string" ? docUri.trim().toLowerCase() : "";
  if (uri.startsWith("vn/vbhn/") || uri.includes("/vbhn-")) {
    return true;
  }
  const num = typeof docNumber === "string" ? docNumber.trim() : "";
  if (/\bVBHN\b/i.test(num) || /\/VBHN-/i.test(num)) {
    return true;
  }
  return false;
}

/**
 * Separates operative statutory amending acts from consolidated VBHN references
 * (`consolidated_source_doc_uri`, `consolidated_source_doc_number`, `consolidated_source_effective_date`).
 */
export function separateOperativeFromConsolidated(diffSummary = {}) {
  const operative = [];
  const consolidated = [];
  const seen = new Set();

  const addConsolidated = (docUri, docNumber, effectiveDate) => {
    const uri = typeof docUri === "string" ? docUri.trim() : "";
    const num = typeof docNumber === "string" ? docNumber.trim() : "";
    const eff = typeof effectiveDate === "string" ? effectiveDate.trim() : "";
    if (!uri && !num) return;
    const key = `${uri.toLowerCase()}|${num.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    consolidated.push({
      doc_uri: uri || null,
      doc_number: num || null,
      effective_date: eff || null,
    });
  };

  const acts = Array.isArray(diffSummary?.operative_amending_acts)
    ? diffSummary.operative_amending_acts
    : [];
  for (const act of acts) {
    if (!act || typeof act !== "object") continue;
    if (isConsolidatedLegalDocRef(act.doc_uri, act.doc_number, act.doc_type)) {
      addConsolidated(act.doc_uri, act.doc_number, act.effective_date);
      continue;
    }
    operative.push(act);
  }

  addConsolidated(
    diffSummary?.consolidated_source_doc_uri,
    diffSummary?.consolidated_source_doc_number,
    diffSummary?.consolidated_source_effective_date
  );

  return { operative, consolidated };
}

/**
 * Partitions an EvidencePack into operative statutory evidence vs consolidated VBHN items,
 * and evaluates fail-closed `insufficient_evidence` status.
 */
export function partitionEvidencePack(evidencePack) {
  const evidence = Array.isArray(evidencePack?.evidence) ? evidencePack.evidence : [];
  const warnings = Array.isArray(evidencePack?.warnings) ? [...evidencePack.warnings] : [];
  const confidence = evidencePack?.confidence ?? "insufficient_evidence";

  const operative = [];
  const consolidatedVbhn = [];

  for (const item of evidence) {
    if (!item || typeof item !== "object") continue;
    if (isConsolidatedLegalDocRef(item.node_uri, item.doc_number, item.doc_type)) {
      consolidatedVbhn.push(item);
    } else {
      operative.push(item);
    }
  }

  const isInsufficientEvidence =
    confidence === "insufficient_evidence" || evidence.length === 0;

  return {
    confidence,
    isInsufficientEvidence,
    operative,
    consolidatedVbhn,
    warnings,
  };
}

/**
 * Structured error whose message is always secret-redacted.
 */
export class DosLawApiError extends Error {
  constructor(message, { status = 0, code = "UNKNOWN_ERROR", requestId = null } = {}) {
    super(message);
    this.name = "DosLawApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

/**
 * Creates a zero-dependency DOS Legal Public API v1 client.
 */
export function createDosLawClient({
  baseUrl = DEFAULT_BASE_URL,
  apiKey = "",
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const normalizedBaseUrl = validateBaseUrl(baseUrl);
  const trimmedKey = typeof apiKey === "string" ? apiKey.trim() : "";

  if (typeof fetchImpl !== "function") {
    throw new Error("A Fetch API implementation is required.");
  }

  async function requestJson(method, path, { query, body } = {}) {
    const url = new URL(`${normalizedBaseUrl}${path}`);
    if (query && typeof query === "object") {
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null || value === "") continue;
        url.searchParams.set(key, String(value));
      }
    }

    const fullUrl = url.toString();
    if (!isAllowedEndpointUrl(fullUrl)) {
      throw new DosLawApiError("Blocked request to disallowed endpoint URL.", {
        code: "SSRF_BLOCKED",
      });
    }

    const headers = {
      Accept: "application/json",
    };
    if (trimmedKey) {
      headers.Authorization = `Bearer ${trimmedKey}`;
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    let response;
    try {
      response = await fetchImpl(fullUrl, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const safeMsg = redactSecrets(err?.message || String(err), [trimmedKey]);
      throw new DosLawApiError(`DOS Law network error: ${safeMsg}`, {
        code: "NETWORK_ERROR",
      });
    }

    const requestId = response.headers?.get?.("x-request-id") ?? null;
    const rawText = await response.text();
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
        parsed?.error?.message ?? rawText.slice(0, 300) ?? `HTTP ${response.status}`;
      const safeMsg = redactSecrets(rawErrMsg, [trimmedKey]);
      throw new DosLawApiError(`DOS Law API error (${response.status} ${errCode}): ${safeMsg}`, {
        status: response.status,
        code: errCode,
        requestId: parsed?.error?.request_id ?? requestId,
      });
    }

    if (parsed === null || typeof parsed !== "object") {
      throw new DosLawApiError("DOS Law API returned invalid JSON payload.", {
        status: response.status,
        code: "INVALID_RESPONSE",
        requestId,
      });
    }

    return parsed;
  }

  return {
    baseUrl: normalizedBaseUrl,

    /**
     * POST /v1/law/search
     */
    async searchLaws(params) {
      const queryText = typeof params?.query === "string" ? params.query.trim() : "";
      if (!queryText) {
        throw new Error("searchLaws requires a non-empty query.");
      }
      const payload = { query: queryText };
      if (params.asOfDate) {
        if (!isValidIsoDate(params.asOfDate)) {
          throw new Error(`Invalid asOfDate "${params.asOfDate}" (expected YYYY-MM-DD).`);
        }
        payload.as_of_date = params.asOfDate;
      }
      if (Array.isArray(params.domains) && params.domains.length > 0) payload.domains = params.domains;
      if (params.minTier) payload.min_tier = params.minTier;
      if (params.docType) payload.doc_type = params.docType;
      if (params.status) payload.status = params.status;
      if (params.issuer) payload.issuer = params.issuer;
      if (Number.isInteger(params.year)) payload.year = params.year;
      if (params.searchIn) payload.search_in = params.searchIn;
      if (params.scope) payload.scope = params.scope;
      if (params.province) payload.province = params.province;
      if (Number.isInteger(params.limit)) payload.limit = params.limit;

      const data = await requestJson("POST", "/search", { body: payload });
      return {
        ...data,
        _partition: partitionEvidencePack(data),
      };
    },

    /**
     * GET /v1/law/case-law
     */
    async searchCaseLawPrecedents(params = {}) {
      const query = {
        q: params.q?.trim() || undefined,
        domain: params.domain || undefined,
        status: params.status || undefined,
        year: Number.isInteger(params.year) ? params.year : undefined,
        doc_uri: params.docUri?.trim() || undefined,
        page: Number.isInteger(params.page) ? params.page : undefined,
        limit: Number.isInteger(params.limit) ? params.limit : undefined,
      };
      const data = await requestJson("GET", "/case-law", { query });
      const items = Array.isArray(data.items) ? data.items : [];
      const validatedItems = items.map((item) => ({
        ...item,
        source_url_valid: isValidPrecedentSourceUrl(item?.source_url),
      }));
      return {
        ...data,
        items: validatedItems,
      };
    },

    /**
     * GET /v1/law/case-law/{slug}
     */
    async getCaseLawPrecedent(slug) {
      const normalized = typeof slug === "string" ? slug.trim() : "";
      if (
        normalized.length < 1 ||
        normalized.length > 160 ||
        !CASE_LAW_SLUG_RE.test(normalized)
      ) {
        throw new Error(
          `Invalid precedent slug "${normalized}": must be lowercase kebab-case ASCII (1..160 chars).`
        );
      }
      const data = await requestJson("GET", `/case-law/${normalized}`);
      if (!isValidPrecedentSourceUrl(data?.source_url)) {
        throw new DosLawApiError(
          "Precedent detail rejected: source_url must strictly start with https://anle.toaan.gov.vn/.",
          { code: "INVALID_PRECEDENT_SOURCE_URL" }
        );
      }
      return {
        ...data,
        source_url_valid: true,
      };
    },

    /**
     * POST /v1/law/citations/verify
     */
    async verifyCitation(params) {
      const claimText = typeof params?.claimText === "string" ? params.claimText.trim() : "";
      const citedDocNumber =
        typeof params?.citedDocNumber === "string" ? params.citedDocNumber.trim() : "";
      if (!claimText || !citedDocNumber) {
        throw new Error("verifyCitation requires non-empty claimText and citedDocNumber.");
      }
      if (claimText.length > 4000) {
        throw new Error("verifyCitation claimText must be at most 4000 characters.");
      }
      if (citedDocNumber.length > 128) {
        throw new Error("verifyCitation citedDocNumber must be at most 128 characters.");
      }
      const payload = {
        claim_text: claimText,
        cited_doc_number: citedDocNumber,
      };
      if (params.citedArticle?.trim()) {
        const citedArticle = params.citedArticle.trim();
        if (citedArticle.length > 128) {
          throw new Error("verifyCitation citedArticle must be at most 128 characters.");
        }
        payload.cited_article = citedArticle;
      }
      if (params.asOfDate) {
        if (!isValidIsoDate(params.asOfDate)) {
          throw new Error(`Invalid asOfDate "${params.asOfDate}" (expected YYYY-MM-DD).`);
        }
        payload.as_of_date = params.asOfDate;
      }
      const data = await requestJson("POST", "/citations/verify", { body: payload });
      return {
        ...data,
        _partition: partitionEvidencePack(data?.evidence_pack),
      };
    },

    /**
     * POST /v1/law/effectiveness
     */
    async checkEffectiveness(params) {
      const uri =
        typeof params?.docUriOrNodeUri === "string" ? params.docUriOrNodeUri.trim() : "";
      const validation = validateCanonicalUri(uri);
      if (!validation.valid) {
        throw new Error(`Invalid Canonical URI "${uri}": ${validation.error}`);
      }
      const asOfDate = params?.asOfDate ? String(params.asOfDate).trim() : todayIsoDate();
      if (!isValidIsoDate(asOfDate)) {
        throw new Error(`Invalid asOfDate "${asOfDate}" (expected YYYY-MM-DD).`);
      }
      return requestJson("POST", "/effectiveness", {
        body: {
          doc_uri_or_node_uri: validation.uri,
          as_of_date: asOfDate,
        },
      });
    },
  };
}
