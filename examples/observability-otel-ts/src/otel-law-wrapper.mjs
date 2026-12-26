/**
 * Zero-dependency OpenTelemetry (OTLP/HTTP JSON + W3C Trace Context) wrapper
 * for DOS Legal Core API (https://api.dos.ai/v1/law) and MCP (https://api.dos.ai/mcp/law).
 *
 * Uses only Node.js built-in modules (`node:crypto`) and Web Fetch API.
 * No third-party runtime dependencies required.
 */

import { randomBytes } from "node:crypto";

export const DEFAULT_REST_BASE_URL = "https://api.dos.ai/v1/law";
export const DEFAULT_MCP_URL = "https://api.dos.ai/mcp/law";
export const DEFAULT_SERVICE_NAME = "dos-law-client";
export const DEFAULT_SERVICE_VERSION = "0.55.0";
export const INSTRUMENTATION_SCOPE_NAME = "@dos.ai/law-otel-starter";
export const INSTRUMENTATION_SCOPE_VERSION = "0.55.0";

const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const ZERO_TRACE_ID = "0".repeat(32);
const ZERO_SPAN_ID = "0".repeat(16);

const SENSITIVE_HEADER_NAMES = new Set([
  "authorization",
  "proxy-authorization",
  "x-api-key",
  "api-key",
  "x-webhook-secret",
  "x-dos-signature",
  "x-signature",
  "cookie",
  "set-cookie",
]);

const ALLOWED_SPAN_ATTRIBUTES = new Set([
  "dos.law.operation",
  "dos.law.transport",
  "dos.law.doc_uri",
  "dos.law.verdict",
  "dos.law.confidence",
  "dos.law.risk_level",
  "dos.law.latency_ms",
  "dos.law.insufficient_evidence",
  "dos.law.risk_hold",
  "dos.law.hs.code",
  "dos.law.hs.level",
  "dos.law.hs.regime",
  "dos.law.hs.co_form",
  "dos.law.procedure.code",
  "dos.law.procedure.level",
  "dos.law.procedure.full_process",
  "dos.law.procedure.drift_alert",
  "dos.law.procedure.drift_severity",
  "dos.law.template.source_type",
  "dos.law.template.effectiveness_status",
  "dos.law.template.file_type",
  "http.request.method",
  "http.response.status_code",
  "url.path",
  "mcp.method.name",
  "mcp.tool.name",
  "error.type",
]);

const RISK_LEVEL_NORMALIZED = new Set(["NONE", "LOW", "MEDIUM", "HIGH", "CRITICAL"]);
const HIGH_RISK_LEVELS = new Set(["HIGH", "CRITICAL"]);

const HS_CODE_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
const ALLOWED_HS_REGIMES = new Set([
  "MFN", "NORMAL", "EXPORT", "VAT", "SCT",
  "ATIGA", "ACFTA", "AJCEP", "VJEPA", "AKFTA",
  "AANZFTA", "AIFTA", "VKFTA", "VCFTA", "VN_EAEU",
  "CPTPP", "EVFTA", "UKVFTA", "RCEP", "AHKFTA", "VIFTA",
]);
const ALLOWED_HS_LEVELS = new Set([2, 4, 6, 8]);
const ALLOWED_PROCEDURE_LEVELS = new Set(["ministry", "province", "ward"]);
const ALLOWED_PROCEDURE_DRIFT_SEVERITIES = new Set([
  "expired",
  "partially_repealed",
  "amended",
  "not_yet_effective",
]);
const PROCEDURE_DRIFT_SEVERITY_RANK = {
  amended: 1,
  not_yet_effective: 2,
  partially_repealed: 3,
  expired: 4,
};
const HS_OPERATIONS = new Set([
  "searchHsCodes",
  "getHsCodeDetail",
  "calculateHsTariff",
  "search_hs_codes",
  "get_hs_tariff",
]);
const PROCEDURE_OPERATIONS = new Set([
  "searchProcedures",
  "getProcedure",
  "search_procedures",
  "get_procedure",
]);
const ALLOWED_TEMPLATE_SOURCE_TYPES = new Set([
  "procedure_attachment",
  "statutory_appendix",
  "curated_contract",
]);
const ALLOWED_TEMPLATE_EFFECTIVENESS = new Set([
  "valid",
  "amended",
  "expired",
  "not_yet_effective",
  "unknown",
]);
const ALLOWED_TEMPLATE_FILE_TYPES = new Set(["docx", "doc", "pdf", "html"]);

const CANONICAL_URI_SAFE_RE = /^[a-z0-9/_-]+$/i;

// ---------------------------------------------------------------------------
// 1. W3C Trace Context (traceparent & tracestate)
// ---------------------------------------------------------------------------

/**
 * Generates a W3C-compliant 16-byte (32 lowercase hex) trace ID.
 * @returns {string}
 */
export function generateTraceId() {
  for (let i = 0; i < 5; i += 1) {
    const id = randomBytes(16).toString("hex");
    if (id !== ZERO_TRACE_ID) return id;
  }
  return "00000000000000000000000000000001";
}

/**
 * Generates a W3C-compliant 8-byte (16 lowercase hex) span ID.
 * @returns {string}
 */
export function generateSpanId() {
  for (let i = 0; i < 5; i += 1) {
    const id = randomBytes(8).toString("hex");
    if (id !== ZERO_SPAN_ID) return id;
  }
  return "0000000000000001";
}

/**
 * Parses and validates a W3C `traceparent` header (`00-<32hex>-<16hex>-<2hex>`).
 * Returns `null` if invalid.
 * @param {string | undefined | null} header
 */
export function parseTraceparent(header) {
  if (typeof header !== "string") return null;
  const trimmed = header.trim();
  const match = TRACEPARENT_RE.exec(trimmed);
  if (!match) return null;
  const [, traceId, spanId, traceFlags] = match;
  if (traceId === ZERO_TRACE_ID || spanId === ZERO_SPAN_ID) return null;
  return { version: "00", traceId, spanId, traceFlags };
}

/**
 * Formats a W3C `traceparent` header.
 * @param {{ traceId: string, spanId: string, traceFlags?: string }} ctx
 * @returns {string}
 */
export function formatTraceparent({ traceId, spanId, traceFlags = "01" }) {
  return `00-${traceId}-${spanId}-${traceFlags}`;
}

/**
 * Sanitizes an optional W3C `tracestate` header.
 * Strips CR/LF, redacts secrets/PII, and caps length to 512 chars.
 * @param {string | undefined | null} tracestate
 * @returns {string | undefined}
 */
export function sanitizeTracestate(tracestate) {
  if (typeof tracestate !== "string") return undefined;
  const cleaned = redactSensitiveString(tracestate.replace(/[\r\n]+/g, "").trim());
  if (!cleaned) return undefined;
  return cleaned.slice(0, 512);
}

/**
 * Creates a new span trace context, inheriting `traceId` and `parentSpanId`
 * when a valid `parentTraceparent` is provided.
 * @param {{ parentTraceparent?: string, tracestate?: string, sampled?: boolean }} [opts]
 */
export function createTraceContext(opts = {}) {
  const parent = parseTraceparent(opts.parentTraceparent);
  const traceId = parent ? parent.traceId : generateTraceId();
  const parentSpanId = parent ? parent.spanId : undefined;
  const spanId = generateSpanId();
  const traceFlags = parent ? parent.traceFlags : opts.sampled === false ? "00" : "01";
  const traceparent = formatTraceparent({ traceId, spanId, traceFlags });
  const tracestate = sanitizeTracestate(opts.tracestate);
  return { traceId, spanId, parentSpanId, traceFlags, traceparent, tracestate };
}

// ---------------------------------------------------------------------------
// 2. Strict HTTPS / Loopback SSRF Guard
// ---------------------------------------------------------------------------

function isPrivateOrBlockedIpv4(host) {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = nums;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback, handled separately)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isLoopbackHost(hostname) {
  const lower = hostname.toLowerCase();
  return (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "::1" ||
    lower === "[::1]"
  );
}

function isBlockedIpv6(hostname) {
  const raw = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!raw.includes(":")) return false;
  if (raw === "::1") return false; // loopback handled separately by isLoopbackHost
  // Block unspecified, IPv4-mapped, IPv4-compatible, link-local, ULA, multicast,
  // NAT64 (64:ff9b::/96), Teredo (2001::/32), Documentation (2001:db8::/32), 6to4 (2002::/16).
  // Allow only public global unicast 2000::/3 (first hextet 0x2000..0x3fff) excluding special ranges.
  const firstSegment = raw.split(":")[0];
  if (!firstSegment) return true; // starts with "::" (::, ::ffff:..., ::a9fe:...)
  const firstHextet = Number.parseInt(firstSegment, 16);
  if (!Number.isFinite(firstHextet) || firstHextet < 0x2000 || firstHextet > 0x3fff) {
    return true;
  }
  if (raw.startsWith("2002:")) return true; // 6to4 (embeds IPv4)
  if (raw.startsWith("2001:db8:") || raw === "2001:db8") return true; // documentation
  if (raw.startsWith("2001:0:") || raw.startsWith("2001::")) return true; // Teredo
  return false;
}

function isBlockedInternalHostname(hostname) {
  const lower = hostname.toLowerCase();
  if (
    lower === "metadata.google.internal" ||
    lower === "metadata" ||
    lower.endsWith(".internal") ||
    lower.endsWith(".local") ||
    lower.endsWith(".localhost")
  ) {
    return true;
  }
  return false;
}

/**
 * Validates that an endpoint URL is either:
 * - `https://` to a public, non-private, non-metadata host; OR
 * - `http://` (or `https://`) strictly to a loopback host (`127.0.0.1`, `localhost`, `[::1]`)
 *   when `allowLoopbackHttp` is enabled (default: `true`).
 *
 * Throws an `Error` if the URL violates the SSRF guard.
 * @param {string} rawUrl
 * @param {{ allowLoopbackHttp?: boolean }} [options]
 * @returns {URL}
 */
export function validateSafeEndpoint(rawUrl, options = {}) {
  const allowLoopbackHttp = options.allowLoopbackHttp ?? true;
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new Error("SSRF guard: endpoint URL must be a non-empty string");
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("SSRF guard: invalid endpoint URL");
  }

  if (parsed.username || parsed.password) {
    throw new Error("SSRF guard: embedded credentials in URL are forbidden");
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== "https:" && protocol !== "http:") {
    throw new Error(`SSRF guard: unsupported protocol "${protocol}"`);
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  const loopback = isLoopbackHost(hostname);

  if (loopback) {
    if (protocol === "http:" && !allowLoopbackHttp) {
      throw new Error("SSRF guard: HTTP loopback is disabled");
    }
    return parsed;
  }

  if (protocol !== "https:") {
    throw new Error("SSRF guard: non-loopback endpoints must use HTTPS");
  }

  if (
    isPrivateOrBlockedIpv4(hostname) ||
    isBlockedIpv6(hostname) ||
    isBlockedInternalHostname(hostname)
  ) {
    throw new Error(`SSRF guard: blocked private or internal host "${hostname}"`);
  }

  return parsed;
}

// ---------------------------------------------------------------------------
// 3. Strict Secret & Taxpayer PII Redaction
// ---------------------------------------------------------------------------

/**
 * Redacts API keys (`dos_sk_*`), Bearer tokens, webhook secrets, emails,
 * Vietnamese phone numbers, and 10-digit/13-digit taxpayer MST codes.
 * @param {string} input
 * @returns {string}
 */
export function redactSensitiveString(input) {
  if (typeof input !== "string") return "";
  let out = input;

  // Redact DOS API keys (dos_sk_*) and webhook secrets (whsec_* / dos_whsec_*)
  out = out.replace(/\bdos_sk_[A-Za-z0-9_-]{3,}/gi, "[REDACTED_API_KEY]");
  out = out.replace(/\b(?:dos_)?whsec_[A-Za-z0-9_-]{3,}/gi, "[REDACTED_WEBHOOK_SECRET]");

  // Redact Authorization Bearer and Basic tokens
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{4,}/gi, "Bearer [REDACTED]");
  out = out.replace(/\bBasic\s+[A-Za-z0-9+/=]{4,}/gi, "Basic [REDACTED]");

  // Redact key=value secret & domain PII patterns
  out = out.replace(
    /\b(api[_-]?key|webhook[_-]?secret|authorization|access[_-]?token|secret|cif[_-]?value(?:_vnd)?|landed[_-]?cost(?:_vnd)?|applicant[_-]?name|dossier[_-]?payload|template[_-]?body)\s*[:=]\s*[^\s,;]+/gi,
    "$1=[REDACTED]"
  );

  // Redact emails
  out = out.replace(
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    "[REDACTED_EMAIL]"
  );

  // Preserve valid W3C traceparent tokens (00-<32hex>-<16hex>-<2hex>) so random hex runs
  // of 10 digits inside traceId/spanId are never corrupted by phone/MST redaction.
  const preservedTraceparents = [];
  out = out.replace(
    /\b00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}\b/g,
    (match) => {
      if (!parseTraceparent(match)) return match;
      const idx = preservedTraceparents.length;
      preservedTraceparents.push(match);
      return `\u0000W3C_TP_${idx}\u0000`;
    }
  );

  // Redact Vietnamese phone numbers (+84 or 0 followed by 9 digits, optional spaces/dashes)
  out = out.replace(
    /(?<!\d)(?:\+84|0)(?:3|5|7|8|9)(?:[\s.-]?\d){8}(?!\d)/g,
    "[REDACTED_PHONE]"
  );

  // Redact Vietnamese taxpayer MST (10 digits, optional -3 digits branch)
  out = out.replace(/(?<![0-9a-fA-F-])\d{10}(?:-\d{3})?(?![0-9a-fA-F])/g, "[REDACTED_TAX_CODE]");

  if (preservedTraceparents.length > 0) {
    out = out.replace(/\u0000W3C_TP_(\d+)\u0000/g, (_, idx) => preservedTraceparents[Number(idx)]);
  }

  return out;
}

/**
 * Returns a redacted copy of HTTP headers safe for diagnostics.
 * @param {Record<string, string | undefined>} headers
 * @returns {Record<string, string>}
 */
export function redactHeaders(headers = {}) {
  const safe = {};
  for (const [k, v] of Object.entries(headers)) {
    if (v === undefined || v === null) continue;
    const lower = k.toLowerCase();
    if (SENSITIVE_HEADER_NAMES.has(lower)) {
      safe[k] = "[REDACTED]";
    } else if (lower === "traceparent" && parseTraceparent(String(v))) {
      safe[k] = String(v).trim();
    } else {
      safe[k] = redactSensitiveString(String(v));
    }
  }
  return safe;
}

/**
 * Filters span attributes through an explicit allowlist and redacts all string values.
 * @param {Record<string, unknown>} rawAttrs
 * @returns {Record<string, string | number | boolean>}
 */
export function sanitizeSpanAttributes(rawAttrs = {}) {
  const safe = {};
  for (const [key, value] of Object.entries(rawAttrs)) {
    if (!ALLOWED_SPAN_ATTRIBUTES.has(key)) continue;
    if (value === undefined || value === null) continue;
    if (typeof value === "boolean") {
      safe[key] = value;
    } else if (typeof value === "number" && Number.isFinite(value)) {
      safe[key] = value;
    } else if (typeof value === "string") {
      const cleaned = redactSensitiveString(value).trim();
      if (cleaned) {
        safe[key] = cleaned.slice(0, 256);
      }
    }
  }
  return safe;
}

// ---------------------------------------------------------------------------
// 4. Semantic Attribute Extraction for DOS Legal Core API
// ---------------------------------------------------------------------------

function normalizeRiskLevel(raw) {
  if (typeof raw !== "string") return undefined;
  const upper = raw.trim().toUpperCase();
  return RISK_LEVEL_NORMALIZED.has(upper) ? upper : undefined;
}

function deriveRiskLevelFromResponse(responseBody) {
  if (!responseBody || typeof responseBody !== "object") return undefined;

  const explicit =
    normalizeRiskLevel(responseBody.risk_level) ??
    normalizeRiskLevel(responseBody.impact_level);
  if (explicit) return explicit;

  // CheckInvoiceVendorRiskResponse.temporal_verdict
  const temporal = responseBody.temporal_verdict;
  if (typeof temporal === "string") {
    if (temporal === "issued_during_adverse_notice_window") return "CRITICAL";
    if (
      temporal === "seller_status_abnormal_date_unknown" ||
      temporal === "seller_not_found"
    ) {
      return "HIGH";
    }
    if (
      temporal === "seller_status_unverified" ||
      temporal === "verification_required_unapproved_rule"
    ) {
      return "MEDIUM";
    }
    if (
      temporal === "issued_before_notice" ||
      temporal === "no_notice_recorded_verify_directly"
    ) {
      return "LOW";
    }
  }

  // CheckBusinessRiskResponse.overall_status (top-level or nested in business_risk_summary)
  const overall =
    responseBody.overall_status ?? responseBody.business_risk_summary?.overall_status;
  if (typeof overall === "string") {
    if (overall === "adverse_bulletin_recorded") return "CRITICAL";
    if (overall === "tax_status_abnormal") return "HIGH";
    if (overall === "status_unverified" || overall === "not_found") return "MEDIUM";
    if (overall === "no_adverse_record") return "LOW";
  }

  return undefined;
}

function extractSafeDocUri(payload, responseBody) {
  const candidates = [
    payload?.doc_uri,
    payload?.node_uri,
    responseBody?.doc_uri,
    responseBody?.node_uri,
    responseBody?.evidence?.[0]?.node_uri,
    responseBody?.evidence_pack?.evidence?.[0]?.node_uri,
    responseBody?.statutory_citations?.[0]?.node_uri,
    responseBody?.items?.[0]?.slug,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && CANONICAL_URI_SAFE_RE.test(candidate.trim())) {
      return candidate.trim().slice(0, 180);
    }
  }
  return undefined;
}

/**
 * Extracts safe `dos.law.*` semantic attributes from a REST or MCP call.
 * Never extracts raw taxpayer PII, raw queries, or raw contract text.
 */
export function extractLawSemantics({
  operation,
  transport = "rest",
  payload,
  responseBody,
  statusCode,
  latencyMs,
}) {
  const docUri = extractSafeDocUri(payload, responseBody);
  const verdict =
    typeof responseBody?.verdict === "string"
      ? responseBody.verdict
      : typeof responseBody?.temporal_verdict === "string"
        ? responseBody.temporal_verdict
        : typeof responseBody?.overall_status === "string"
          ? responseBody.overall_status
          : typeof responseBody?.status === "string"
            ? responseBody.status
            : undefined;

  const confidence =
    typeof responseBody?.confidence === "string"
      ? responseBody.confidence
      : typeof responseBody?.evidence_pack?.confidence === "string"
        ? responseBody.evidence_pack.confidence
        : undefined;

  const riskLevel = deriveRiskLevelFromResponse(responseBody);
  const insufficientEvidence = confidence === "insufficient_evidence";
  const riskHold = riskLevel !== undefined && HIGH_RISK_LEVELS.has(riskLevel);

  // HS Code / FTA tariff semantic attributes (dos.law.hs.*) — never export CIF/customs values
  // HsTariffCalculateResponse has hs_code/regime/co_form (no level);
  // HsCodeDetail has code/level/rates[{regime, co_form}].
  const rawHsCode =
    typeof responseBody?.hs_code === "string"
      ? responseBody.hs_code.trim()
      : typeof responseBody?.code === "string" &&
          ("rates" in responseBody || "code_formatted" in responseBody || "level" in responseBody)
        ? responseBody.code.trim()
        : typeof payload?.hs_code === "string"
          ? payload.hs_code.trim()
          : undefined;
  const hsCode = rawHsCode && HS_CODE_RE.test(rawHsCode) ? rawHsCode : undefined;
  const rawHsLevel = responseBody?.level ?? payload?.level;
  const hsLevel =
    typeof rawHsLevel === "number" && ALLOWED_HS_LEVELS.has(rawHsLevel)
      ? rawHsLevel
      : hsCode && ALLOWED_HS_LEVELS.has(hsCode.length)
        ? hsCode.length
        : undefined;
  const reqHsRegime =
    typeof payload?.regime === "string" && ALLOWED_HS_REGIMES.has(payload.regime.trim().toUpperCase())
      ? payload.regime.trim().toUpperCase()
      : undefined;
  let hsRegime =
    typeof responseBody?.regime === "string" &&
    ALLOWED_HS_REGIMES.has(responseBody.regime.trim().toUpperCase())
      ? responseBody.regime.trim().toUpperCase()
      : reqHsRegime &&
          (hsCode !== undefined || Array.isArray(responseBody?.rates) || HS_OPERATIONS.has(operation))
        ? reqHsRegime
        : undefined;
  let hsCoForm =
    typeof responseBody?.co_form === "string" && responseBody.co_form.trim()
      ? responseBody.co_form.trim()
      : undefined;
  if (Array.isArray(responseBody?.rates) && responseBody.rates.length > 0) {
    const chosenRate = hsRegime
      ? responseBody.rates.find(
          (r) => typeof r?.regime === "string" && r.regime.trim().toUpperCase() === hsRegime
        )
      : responseBody.rates.find((r) => r && typeof r === "object");
    if (chosenRate) {
      if (
        !hsRegime &&
        typeof chosenRate.regime === "string" &&
        ALLOWED_HS_REGIMES.has(chosenRate.regime.trim().toUpperCase())
      ) {
        hsRegime = chosenRate.regime.trim().toUpperCase();
      }
      if (!hsCoForm && typeof chosenRate.co_form === "string" && chosenRate.co_form.trim()) {
        hsCoForm = chosenRate.co_form.trim();
      }
    }
  }

  // Administrative Procedures / TTHC semantic attributes (dos.law.procedure.*)
  const procCode =
    typeof responseBody?.procedure_code === "string" && responseBody.procedure_code.trim()
      ? responseBody.procedure_code.trim()
      : undefined;
  let procLevel;
  if (
    typeof responseBody?.level === "string" &&
    ALLOWED_PROCEDURE_LEVELS.has(responseBody.level.trim().toLowerCase())
  ) {
    procLevel = responseBody.level.trim().toLowerCase();
  } else if (responseBody?.is_ministry === true) {
    procLevel = "ministry";
  } else if (responseBody?.is_province === true) {
    procLevel = "province";
  } else if (responseBody?.is_ward === true) {
    procLevel = "ward";
  }
  const procFullProcess =
    typeof responseBody?.is_full_process === "boolean" ? responseBody.is_full_process : undefined;
  const isProcedureList =
    Array.isArray(responseBody?.items) &&
    responseBody.items.some((it) => it && typeof it === "object" && typeof it.has_drift_alert === "boolean");
  const procedureDriftAlert =
    responseBody?.has_drift_alert === true ||
    (isProcedureList && responseBody.items.some((it) => it?.has_drift_alert === true));
  const procDriftAttr =
    typeof responseBody?.has_drift_alert === "boolean"
      ? responseBody.has_drift_alert
      : isProcedureList
        ? procedureDriftAlert
        : undefined;
  const isProcedureCall =
    PROCEDURE_OPERATIONS.has(operation) ||
    typeof responseBody?.has_drift_alert === "boolean" ||
    isProcedureList;
  let procDriftSeverity;
  if (
    typeof responseBody?.drift_severity === "string" &&
    ALLOWED_PROCEDURE_DRIFT_SEVERITIES.has(responseBody.drift_severity.trim().toLowerCase())
  ) {
    procDriftSeverity = responseBody.drift_severity.trim().toLowerCase();
  } else if (Array.isArray(responseBody?.legal_bases)) {
    let worstRank = 0;
    for (const basis of responseBody.legal_bases) {
      if (typeof basis?.drift_severity === "string") {
        const cand = basis.drift_severity.trim().toLowerCase();
        const rank = PROCEDURE_DRIFT_SEVERITY_RANK[cand] ?? 0;
        if (rank > worstRank) {
          worstRank = rank;
          procDriftSeverity = cand;
        }
      }
    }
  }

  // Legal Templates & Curated Contracts semantic attributes (dos.law.template.*)
  const rawTmplSource =
    typeof responseBody?.source_type === "string"
      ? responseBody.source_type.trim().toLowerCase()
      : undefined;
  const tmplSourceType =
    rawTmplSource && ALLOWED_TEMPLATE_SOURCE_TYPES.has(rawTmplSource) ? rawTmplSource : undefined;
  const rawTmplEff =
    typeof responseBody?.effectiveness_status === "string"
      ? responseBody.effectiveness_status.trim().toLowerCase()
      : undefined;
  const isTemplateResponse =
    responseBody &&
    typeof responseBody === "object" &&
    ("source_type" in responseBody || "file_type" in responseBody || "form_code" in responseBody);
  const tmplEffectiveness =
    isTemplateResponse && rawTmplEff && ALLOWED_TEMPLATE_EFFECTIVENESS.has(rawTmplEff)
      ? rawTmplEff
      : undefined;
  const rawTmplFileType =
    typeof responseBody?.file_type === "string"
      ? responseBody.file_type.trim().toLowerCase()
      : undefined;
  const tmplFileType =
    rawTmplFileType && ALLOWED_TEMPLATE_FILE_TYPES.has(rawTmplFileType)
      ? rawTmplFileType
      : undefined;

  return {
    attributes: sanitizeSpanAttributes({
      "dos.law.operation": operation,
      "dos.law.transport": transport,
      "dos.law.doc_uri": docUri,
      "dos.law.verdict": verdict,
      "dos.law.confidence": confidence,
      "dos.law.risk_level": riskLevel,
      "dos.law.latency_ms": Number.isFinite(latencyMs) ? Number(latencyMs.toFixed(2)) : undefined,
      "dos.law.insufficient_evidence": insufficientEvidence,
      "dos.law.risk_hold": riskHold,
      "dos.law.hs.code": hsCode,
      "dos.law.hs.level": hsLevel,
      "dos.law.hs.regime": hsRegime,
      "dos.law.hs.co_form": hsCoForm,
      "dos.law.procedure.code": procCode,
      "dos.law.procedure.level": procLevel,
      "dos.law.procedure.full_process": procFullProcess,
      "dos.law.procedure.drift_alert": procDriftAttr,
      "dos.law.procedure.drift_severity": procDriftSeverity,
      "dos.law.template.source_type": tmplSourceType,
      "dos.law.template.effectiveness_status": tmplEffectiveness,
      "dos.law.template.file_type": tmplFileType,
      "http.response.status_code": statusCode,
    }),
    insufficientEvidence,
    riskHold,
    procedureDriftAlert,
    isProcedureCall,
    riskLevel,
    confidence,
    verdict,
  };
}

// ---------------------------------------------------------------------------
// 5. In-Memory Metrics Aggregator
// ---------------------------------------------------------------------------

function percentile(sortedNumbers, p) {
  if (sortedNumbers.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sortedNumbers.length) - 1;
  const idx = Math.max(0, Math.min(sortedNumbers.length - 1, rank));
  return Number(sortedNumbers[idx].toFixed(2));
}

export class LawMetricsAggregator {
  /**
   * @param {{ maxLatencySamples?: number }} [options]
   */
  constructor(options = {}) {
    this.maxLatencySamples = options.maxLatencySamples ?? 10_000;
    this.reset();
  }

  reset() {
    this.totalCalls = 0;
    this.errorCount = 0;
    this.insufficientEvidenceCount = 0;
    this.riskHoldCount = 0;
    this.procedureCallCount = 0;
    this.procedureDriftAlertCount = 0;
    /** @type {number[]} */
    this.latenciesMs = [];
    /** @type {Map<string, { calls: number, errors: number, insufficientEvidence: number, riskHolds: number, procedureDriftAlerts: number }>} */
    this.byOperation = new Map();
  }

  /**
   * Records a single completed call.
   * @param {{ operation: string, latencyMs: number, isError: boolean, insufficientEvidence?: boolean, riskHold?: boolean, procedureDriftAlert?: boolean, isProcedureCall?: boolean }} sample
   */
  record({
    operation,
    latencyMs,
    isError,
    insufficientEvidence = false,
    riskHold = false,
    procedureDriftAlert = false,
    isProcedureCall = false,
  }) {
    this.totalCalls += 1;
    if (isError) this.errorCount += 1;
    if (insufficientEvidence) this.insufficientEvidenceCount += 1;
    if (riskHold) this.riskHoldCount += 1;
    if (isProcedureCall || procedureDriftAlert) this.procedureCallCount += 1;
    if (procedureDriftAlert) this.procedureDriftAlertCount += 1;

    if (Number.isFinite(latencyMs) && latencyMs >= 0) {
      if (this.latenciesMs.length >= this.maxLatencySamples) {
        this.latenciesMs.shift();
      }
      this.latenciesMs.push(latencyMs);
    }

    const opKey = redactSensitiveString(String(operation || "unknown")).slice(0, 64);
    const existing = this.byOperation.get(opKey) ?? {
      calls: 0,
      errors: 0,
      insufficientEvidence: 0,
      riskHolds: 0,
      procedureDriftAlerts: 0,
    };
    existing.calls += 1;
    if (isError) existing.errors += 1;
    if (insufficientEvidence) existing.insufficientEvidence += 1;
    if (riskHold) existing.riskHolds += 1;
    if (procedureDriftAlert) existing.procedureDriftAlerts += 1;
    this.byOperation.set(opKey, existing);
  }

  snapshot() {
    const sorted = [...this.latenciesMs].sort((a, b) => a - b);
    const denom = this.totalCalls || 1;
    const byOperation = {};
    for (const [k, v] of this.byOperation.entries()) {
      byOperation[k] = { ...v };
    }
    return {
      totalCalls: this.totalCalls,
      errorCount: this.errorCount,
      errorRate: this.totalCalls === 0 ? 0 : Number((this.errorCount / denom).toFixed(4)),
      p50LatencyMs: percentile(sorted, 50),
      p95LatencyMs: percentile(sorted, 95),
      insufficientEvidenceCount: this.insufficientEvidenceCount,
      insufficientEvidenceRate:
        this.totalCalls === 0
          ? 0
          : Number((this.insufficientEvidenceCount / denom).toFixed(4)),
      riskHoldCount: this.riskHoldCount,
      riskHoldRate:
        this.totalCalls === 0 ? 0 : Number((this.riskHoldCount / denom).toFixed(4)),
      procedureCallCount: this.procedureCallCount,
      procedureDriftAlertCount: this.procedureDriftAlertCount,
      procedureDriftAlertRate:
        this.procedureCallCount === 0
          ? 0
          : Number((this.procedureDriftAlertCount / this.procedureCallCount).toFixed(4)),
      byOperation,
    };
  }
}

// ---------------------------------------------------------------------------
// 6. Zero-Dep OTLP/HTTP JSON Exporter (/v1/traces & /v1/metrics)
// ---------------------------------------------------------------------------

function toOtlpAnyValue(value) {
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number") {
    if (Number.isInteger(value)) return { intValue: String(value) };
    return { doubleValue: value };
  }
  return { stringValue: redactSensitiveString(String(value)) };
}

function toOtlpAttributes(record = {}) {
  const attrs = [];
  for (const [key, value] of Object.entries(record)) {
    if (value === undefined || value === null) continue;
    attrs.push({ key, value: toOtlpAnyValue(value) });
  }
  return attrs;
}

function nowUnixNanoString() {
  return (BigInt(Date.now()) * 1_000_000n).toString();
}

export class OtlpHttpJsonExporter {
  /**
   * @param {{
   *   endpoint?: string,
   *   headers?: Record<string, string>,
   *   serviceName?: string,
   *   serviceVersion?: string,
   *   timeoutMs?: number,
   *   allowLoopbackHttp?: boolean,
   * }} [options]
   */
  constructor(options = {}) {
    const rawEndpoint =
      options.endpoint ?? process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? "http://127.0.0.1:4318";
    this.endpointUrl = validateSafeEndpoint(rawEndpoint, {
      allowLoopbackHttp: options.allowLoopbackHttp ?? true,
    });
    this.headers = { ...(options.headers ?? {}) };
    this.serviceName = redactSensitiveString(options.serviceName ?? DEFAULT_SERVICE_NAME);
    this.serviceVersion = redactSensitiveString(
      options.serviceVersion ?? DEFAULT_SERVICE_VERSION
    );
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.startTimeUnixNano = nowUnixNanoString();
  }

  _buildResource() {
    return {
      attributes: toOtlpAttributes({
        "service.name": this.serviceName,
        "service.version": this.serviceVersion,
      }),
    };
  }

  _resolveSignalUrl(signalPath) {
    const base = this.endpointUrl
      .toString()
      .replace(/\/+$/, "")
      .replace(/\/v1\/(?:traces|metrics|logs)$/i, "");
    return `${base}${signalPath}`;
  }

  /**
   * Encodes spans into an OTLP/HTTP JSON `ExportTraceServiceRequest`.
   * @param {Array<object>} spans
   */
  encodeTracesPayload(spans) {
    return {
      resourceSpans: [
        {
          resource: this._buildResource(),
          scopeSpans: [
            {
              scope: {
                name: INSTRUMENTATION_SCOPE_NAME,
                version: INSTRUMENTATION_SCOPE_VERSION,
              },
              spans: spans.map((s) => {
                const encoded = {
                  traceId: s.traceId,
                  spanId: s.spanId,
                  name: redactSensitiveString(s.name),
                  kind: 3, // SPAN_KIND_CLIENT
                  startTimeUnixNano: String(s.startTimeUnixNano),
                  endTimeUnixNano: String(s.endTimeUnixNano),
                  attributes: toOtlpAttributes(sanitizeSpanAttributes(s.attributes)),
                  status: {
                    code: s.statusCode ?? 1, // 1=OK, 2=ERROR
                    ...(s.statusMessage
                      ? { message: redactSensitiveString(s.statusMessage).slice(0, 256) }
                      : {}),
                  },
                };
                if (s.parentSpanId) {
                  encoded.parentSpanId = s.parentSpanId;
                }
                return encoded;
              }),
            },
          ],
        },
      ],
    };
  }

  /**
   * Encodes a `LawMetricsAggregator.snapshot()` into an OTLP/HTTP JSON
   * `ExportMetricsServiceRequest`.
   */
  encodeMetricsPayload(snapshot) {
    const timeUnixNano = nowUnixNanoString();
    const startTimeUnixNano = this.startTimeUnixNano;

    const metrics = [
      {
        name: "dos.law.client.calls",
        description: "Total DOS Legal Core API calls",
        unit: "1",
        sum: {
          aggregationTemporality: 2, // CUMULATIVE
          isMonotonic: true,
          dataPoints: [
            {
              startTimeUnixNano,
              timeUnixNano,
              asInt: String(snapshot.totalCalls),
            },
          ],
        },
      },
      {
        name: "dos.law.client.errors",
        description: "Total failed DOS Legal Core API calls",
        unit: "1",
        sum: {
          aggregationTemporality: 2,
          isMonotonic: true,
          dataPoints: [
            {
              startTimeUnixNano,
              timeUnixNano,
              asInt: String(snapshot.errorCount),
            },
          ],
        },
      },
      {
        name: "dos.law.client.error_rate",
        description: "Ratio of failed DOS Legal Core API calls",
        unit: "1",
        gauge: {
          dataPoints: [{ timeUnixNano, asDouble: snapshot.errorRate }],
        },
      },
      {
        name: "dos.law.client.latency.p50",
        description: "p50 latency of DOS Legal Core API calls",
        unit: "ms",
        gauge: {
          dataPoints: [{ timeUnixNano, asDouble: snapshot.p50LatencyMs }],
        },
      },
      {
        name: "dos.law.client.latency.p95",
        description: "p95 latency of DOS Legal Core API calls",
        unit: "ms",
        gauge: {
          dataPoints: [{ timeUnixNano, asDouble: snapshot.p95LatencyMs }],
        },
      },
      {
        name: "dos.law.client.insufficient_evidence_rate",
        description: "Ratio of responses with confidence=insufficient_evidence",
        unit: "1",
        gauge: {
          dataPoints: [{ timeUnixNano, asDouble: snapshot.insufficientEvidenceRate }],
        },
      },
      {
        name: "dos.law.client.risk_hold_rate",
        description: "Ratio of responses triggering HIGH or CRITICAL risk hold",
        unit: "1",
        gauge: {
          dataPoints: [{ timeUnixNano, asDouble: snapshot.riskHoldRate }],
        },
      },
      {
        name: "dos.law.client.procedure_drift_alert_rate",
        description: "Ratio of Administrative Procedure (TTHC) responses with legal-basis drift alerts",
        unit: "1",
        gauge: {
          dataPoints: [{ timeUnixNano, asDouble: snapshot.procedureDriftAlertRate ?? 0 }],
        },
      },
    ];

    return {
      resourceMetrics: [
        {
          resource: this._buildResource(),
          scopeMetrics: [
            {
              scope: {
                name: INSTRUMENTATION_SCOPE_NAME,
                version: INSTRUMENTATION_SCOPE_VERSION,
              },
              metrics,
            },
          ],
        },
      ],
    };
  }

  async _postJson(signalPath, payload) {
    const url = this._resolveSignalUrl(signalPath);
    const res = await fetch(url, {
      method: "POST",
      headers: {
        ...this.headers,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`OTLP export to ${signalPath} failed with HTTP ${res.status}`);
    }
    return { status: res.status };
  }

  async exportTraces(spans) {
    if (!Array.isArray(spans) || spans.length === 0) return { exported: 0 };
    const payload = this.encodeTracesPayload(spans);
    await this._postJson("/v1/traces", payload);
    return { exported: spans.length };
  }

  async exportMetrics(snapshot) {
    const payload = this.encodeMetricsPayload(snapshot);
    await this._postJson("/v1/metrics", payload);
    return { exported: true };
  }
}

// ---------------------------------------------------------------------------
// 7. Instrumented DOS Legal Core API & MCP Wrapper Client
// ---------------------------------------------------------------------------

/**
 * Creates a zero-dependency OpenTelemetry-instrumented client for
 * `https://api.dos.ai/v1/law` (REST) and `https://api.dos.ai/mcp/law` (MCP).
 *
 * @param {{
 *   apiKey?: string,
 *   baseUrl?: string,
 *   mcpUrl?: string,
 *   otlpEndpoint?: string,
 *   otlpHeaders?: Record<string, string>,
 *   serviceName?: string,
 *   serviceVersion?: string,
 *   timeoutMs?: number,
 *   allowLoopbackHttp?: boolean,
 *   autoExport?: boolean,
 *   maxPendingSpans?: number,
 *   onExportError?: (err: unknown) => void,
 * }} [options]
 */
export function createInstrumentedLawClient(options = {}) {
  const allowLoopbackHttp = options.allowLoopbackHttp ?? true;
  const baseUrl = validateSafeEndpoint(options.baseUrl ?? DEFAULT_REST_BASE_URL, {
    allowLoopbackHttp,
  })
    .toString()
    .replace(/\/+$/, "");

  const mcpUrl = validateSafeEndpoint(options.mcpUrl ?? DEFAULT_MCP_URL, {
    allowLoopbackHttp,
  }).toString();

  const apiKey = options.apiKey ?? process.env.DOS_LAW_API_KEY ?? "";
  const timeoutMs = options.timeoutMs ?? 15_000;
  const autoExport = options.autoExport ?? false;
  const maxPendingSpans = options.maxPendingSpans ?? 10_000;
  const onExportError = options.onExportError;

  const exporter = new OtlpHttpJsonExporter({
    endpoint: options.otlpEndpoint,
    headers: options.otlpHeaders,
    serviceName: options.serviceName,
    serviceVersion: options.serviceVersion,
    timeoutMs: Math.min(timeoutMs, 10_000),
    allowLoopbackHttp,
  });

  const metrics = new LawMetricsAggregator();
  /** @type {Array<object>} */
  const pendingSpans = [];

  function enqueueSpan(span) {
    if (pendingSpans.length >= maxPendingSpans) {
      pendingSpans.splice(0, pendingSpans.length - maxPendingSpans + 1);
    }
    pendingSpans.push(span);
  }

  async function recordAndMaybeExport(span) {
    enqueueSpan(span);
    if (autoExport) {
      try {
        await flushTraces();
      } catch (err) {
        if (typeof onExportError === "function") {
          try {
            onExportError(err);
          } catch {
            // Never let a telemetry error hook break the business call
          }
        }
      }
    }
  }

  /**
   * Executes an instrumented REST request against `<baseUrl><path>`.
   */
  async function requestRest({
    operation,
    method = "POST",
    path,
    query,
    body,
    parentTraceparent,
    tracestate,
  }) {
    const traceCtx = createTraceContext({ parentTraceparent, tracestate });
    const cleanPath = path.startsWith("/") ? path : `/${path}`;
    const targetUrl = new URL(`${baseUrl}${cleanPath}`);

    if (query && typeof query === "object") {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null) {
          targetUrl.searchParams.set(k, String(v));
        }
      }
    }

    const headers = {
      accept: "application/json",
      traceparent: traceCtx.traceparent,
    };
    if (traceCtx.tracestate) {
      headers.tracestate = traceCtx.tracestate;
    }
    if (apiKey) {
      headers.authorization = `Bearer ${apiKey}`;
    }
    if (body !== undefined) {
      headers["content-type"] = "application/json";
    }

    const startWallMs = Date.now();
    const startHr = process.hrtime.bigint();
    const startTimeUnixNano = (BigInt(startWallMs) * 1_000_000n).toString();

    let statusCode;
    let responseBody;
    let caughtError;

    try {
      const res = await fetch(targetUrl, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      statusCode = res.status;
      const text = await res.text();
      if (text) {
        try {
          responseBody = JSON.parse(text);
        } catch {
          responseBody = { raw_unparsed: true };
        }
      }
      if (!res.ok) {
        caughtError = new Error(`DOS Legal Core API HTTP ${statusCode} on ${operation}`);
      }
    } catch (err) {
      caughtError = err instanceof Error ? err : new Error(String(err));
    }

    const elapsedNs = process.hrtime.bigint() - startHr;
    const latencyMs = Number(elapsedNs) / 1_000_000;
    const endTimeUnixNano = (BigInt(startTimeUnixNano) + elapsedNs).toString();

    const semantics = extractLawSemantics({
      operation,
      transport: "rest",
      payload: body ?? query,
      responseBody,
      statusCode,
      latencyMs,
    });

    const isError = Boolean(caughtError) || (statusCode !== undefined && statusCode >= 400);

    const span = {
      traceId: traceCtx.traceId,
      spanId: traceCtx.spanId,
      parentSpanId: traceCtx.parentSpanId,
      name: `dos.law.${operation}`,
      startTimeUnixNano,
      endTimeUnixNano,
      attributes: sanitizeSpanAttributes({
        ...semantics.attributes,
        "http.request.method": method.toUpperCase(),
        "url.path": targetUrl.pathname,
        ...(isError ? { "error.type": caughtError?.name ?? `HTTP_${statusCode}` } : {}),
      }),
      statusCode: isError ? 2 : 1,
      statusMessage: isError ? redactSensitiveString(caughtError?.message ?? `HTTP ${statusCode}`) : undefined,
    };

    metrics.record({
      operation,
      latencyMs,
      isError,
      insufficientEvidence: semantics.insufficientEvidence,
      riskHold: semantics.riskHold,
      procedureDriftAlert: semantics.procedureDriftAlert,
      isProcedureCall: semantics.isProcedureCall,
    });

    await recordAndMaybeExport(span);

    if (caughtError) {
      throw caughtError;
    }

    return {
      status: statusCode,
      data: responseBody,
      traceparent: traceCtx.traceparent,
      span,
    };
  }

  /**
   * Executes an instrumented Streamable HTTP MCP JSON-RPC 2.0 `tools/call`
   * against `https://api.dos.ai/mcp/law` (or configured `mcpUrl`).
   */
  async function callMcpTool({ toolName, args = {}, parentTraceparent, tracestate }) {
    const traceCtx = createTraceContext({ parentTraceparent, tracestate });
    const headers = {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      traceparent: traceCtx.traceparent,
    };
    if (traceCtx.tracestate) {
      headers.tracestate = traceCtx.tracestate;
    }
    if (apiKey) {
      headers.authorization = `Bearer ${apiKey}`;
    }

    const rpcBody = {
      jsonrpc: "2.0",
      id: traceCtx.spanId,
      method: "tools/call",
      params: {
        name: toolName,
        arguments: args,
      },
    };

    const startWallMs = Date.now();
    const startHr = process.hrtime.bigint();
    const startTimeUnixNano = (BigInt(startWallMs) * 1_000_000n).toString();

    let statusCode;
    let rpcResponse;
    let parsedToolPayload;
    let caughtError;

    try {
      const res = await fetch(mcpUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(rpcBody),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      statusCode = res.status;
      const contentType = res.headers.get("content-type") ?? "";
      const rawText = await res.text();
      if (rawText) {
        if (contentType.includes("text/event-stream")) {
          const dataLines = rawText
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim())
            .filter(Boolean);
          const lastData = dataLines[dataLines.length - 1];
          if (lastData) {
            try {
              rpcResponse = JSON.parse(lastData);
            } catch {
              rpcResponse = undefined;
            }
          }
        } else {
          try {
            rpcResponse = JSON.parse(rawText);
          } catch {
            rpcResponse = undefined;
          }
        }
      }
      if (!res.ok) {
        caughtError = new Error(`DOS MCP HTTP ${statusCode} on ${toolName}`);
      } else if (!rpcResponse) {
        caughtError = new Error(`DOS MCP returned non-JSON body on ${toolName}`);
      } else if (rpcResponse?.error) {
        caughtError = new Error(
          `DOS MCP JSON-RPC error ${rpcResponse.error.code ?? "unknown"} on ${toolName}`
        );
      } else if (rpcResponse?.result?.isError === true) {
        caughtError = new Error(`DOS MCP tool returned isError=true on ${toolName}`);
      } else if (rpcResponse?.result?.structuredContent) {
        parsedToolPayload = rpcResponse.result.structuredContent;
      } else if (typeof rpcResponse?.result?.content?.[0]?.text === "string") {
        try {
          parsedToolPayload = JSON.parse(rpcResponse.result.content[0].text);
        } catch {
          parsedToolPayload = undefined;
        }
      }
    } catch (err) {
      caughtError = err instanceof Error ? err : new Error(String(err));
    }

    const elapsedNs = process.hrtime.bigint() - startHr;
    const latencyMs = Number(elapsedNs) / 1_000_000;
    const endTimeUnixNano = (BigInt(startTimeUnixNano) + elapsedNs).toString();

    const semantics = extractLawSemantics({
      operation: toolName,
      transport: "mcp",
      payload: args,
      responseBody: parsedToolPayload,
      statusCode,
      latencyMs,
    });

    const isError = Boolean(caughtError) || (statusCode !== undefined && statusCode >= 400);

    const span = {
      traceId: traceCtx.traceId,
      spanId: traceCtx.spanId,
      parentSpanId: traceCtx.parentSpanId,
      name: `dos.law.mcp.${toolName}`,
      startTimeUnixNano,
      endTimeUnixNano,
      attributes: sanitizeSpanAttributes({
        ...semantics.attributes,
        "http.request.method": "POST",
        "url.path": new URL(mcpUrl).pathname,
        "mcp.method.name": "tools/call",
        "mcp.tool.name": toolName,
        ...(isError ? { "error.type": caughtError?.name ?? `HTTP_${statusCode}` } : {}),
      }),
      statusCode: isError ? 2 : 1,
      statusMessage: isError ? redactSensitiveString(caughtError?.message ?? `HTTP ${statusCode}`) : undefined,
    };

    metrics.record({
      operation: `mcp:${toolName}`,
      latencyMs,
      isError,
      insufficientEvidence: semantics.insufficientEvidence,
      riskHold: semantics.riskHold,
      procedureDriftAlert: semantics.procedureDriftAlert,
      isProcedureCall: semantics.isProcedureCall,
    });

    await recordAndMaybeExport(span);

    if (caughtError) {
      throw caughtError;
    }

    return {
      status: statusCode,
      data: rpcResponse,
      structuredContent: parsedToolPayload,
      traceparent: traceCtx.traceparent,
      span,
    };
  }

  async function flushTraces() {
    if (pendingSpans.length === 0) return { exported: 0 };
    const batch = pendingSpans.splice(0, pendingSpans.length);
    try {
      return await exporter.exportTraces(batch);
    } catch (err) {
      // Re-queue on export failure while respecting maxPendingSpans cap
      const combined = [...batch, ...pendingSpans];
      pendingSpans.length = 0;
      pendingSpans.push(...combined.slice(-maxPendingSpans));
      throw err;
    }
  }

  async function flushMetrics() {
    return exporter.exportMetrics(metrics.snapshot());
  }

  async function flush() {
    const traces = await flushTraces();
    const metricsRes = await flushMetrics();
    return { traces, metrics: metricsRes };
  }

  return {
    // Canonical OpenAPI v1 convenience wrappers
    searchLaws: (body, opts = {}) =>
      requestRest({ operation: "searchLaws", method: "POST", path: "/search", body, ...opts }),
    verifyCitation: (body, opts = {}) =>
      requestRest({
        operation: "verifyCitation",
        method: "POST",
        path: "/citations/verify",
        body,
        ...opts,
      }),
    checkBusinessRisk: (body, opts = {}) =>
      requestRest({
        operation: "checkBusinessRisk",
        method: "POST",
        path: "/risk/lookup",
        body,
        ...opts,
      }),
    checkInvoiceVendorRisk: (body, opts = {}) =>
      requestRest({
        operation: "checkInvoiceVendorRisk",
        method: "POST",
        path: "/risk/invoice-check",
        body,
        ...opts,
      }),
    searchCaseLawPrecedents: (query, opts = {}) =>
      requestRest({
        operation: "searchCaseLawPrecedents",
        method: "GET",
        path: "/case-law",
        query,
        ...opts,
      }),
    getArticle: (query, opts = {}) =>
      requestRest({ operation: "getArticle", method: "GET", path: "/article", query, ...opts }),
    listTemplates: (query, opts = {}) =>
      requestRest({ operation: "listTemplates", method: "GET", path: "/templates", query, ...opts }),
    getTemplateById: (id, query, opts = {}) =>
      requestRest({
        operation: "getTemplateById",
        method: "GET",
        path: `/templates/${encodeURIComponent(String(id).trim())}`,
        query,
        ...opts,
      }),
    searchHsCodes: (query, opts = {}) =>
      requestRest({ operation: "searchHsCodes", method: "GET", path: "/hs-codes", query, ...opts }),
    getHsCodeDetail: (code, query, opts = {}) =>
      requestRest({
        operation: "getHsCodeDetail",
        method: "GET",
        path: `/hs-codes/${encodeURIComponent(String(code).trim())}`,
        query,
        ...opts,
      }),
    calculateHsTariff: (body, opts = {}) =>
      requestRest({
        operation: "calculateHsTariff",
        method: "POST",
        path: "/hs-codes/calculate",
        body,
        ...opts,
      }),
    searchProcedures: (query, opts = {}) =>
      requestRest({
        operation: "searchProcedures",
        method: "GET",
        path: "/procedures",
        query,
        ...opts,
      }),
    getProcedure: (codeOrSlug, query, opts = {}) =>
      requestRest({
        operation: "getProcedure",
        method: "GET",
        path: `/procedures/${encodeURIComponent(String(codeOrSlug).trim())}`,
        query,
        ...opts,
      }),

    // Generic REST & MCP helpers
    requestRest,
    callMcpTool,

    // Observability lifecycle
    getMetricsSnapshot: () => metrics.snapshot(),
    getPendingSpanCount: () => pendingSpans.length,
    flushTraces,
    flushMetrics,
    flush,
    exporter,
  };
}
