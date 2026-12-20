/**
 * Zero-dependency ESM core engine for the DOS Legal Chrome/Edge Manifest V3
 * Browser Extension Starter (`examples/browser-extension/`).
 *
 * Pure ES module runnable in both MV3 Service Workers / Side Panel and Node 22+.
 *
 * @license Apache-2.0
 */

export const DEFAULT_API_BASE_URL = "https://api.dos.ai/v1/law";
export const BETA_API_BASE_URL = "https://beta-api.dos.ai/v1/law";
export const DEFAULT_TIMEOUT_MS = 15_000;
export const OFFICIAL_PRECEDENT_HOST = "anle.toaan.gov.vn";
export const MAX_URL_LENGTH = 2048;

const ALLOWED_HTTPS_API_HOSTS = new Set(["api.dos.ai", "beta-api.dos.ai"]);
const ALLOWED_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const ALLOWED_GOV_APEX_HOSTS = new Set(["vbpl.vn", "quochoi.vn"]);

const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const TAX_CODE_RE = /^(?:\d{10}|\d{10}-\d{3}|\d{12})$/;
const PREFIXED_TAX_CODE_RE =
  /^(?:(?:m[aã]\s*s[oố]\s*thu[eế]|mst|cccd|cmnd|tax\s*(?:code|id))\s*[:#-]?\s*)(\d{10}(?:-\d{3})?|\d{12})$/i;

const TEMPLATE_ID_RE = /^(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}$/;
const CASE_LAW_SLUG_RE = /^[a-z0-9][a-z0-9-]{2,159}$/;
const CANONICAL_URI_RE = /^vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*$/;

const PRECEDENT_TEXT_RE =
  /^(?:[aáàảãạ]n\s+l[eệ]\s+(?:s[oố]\s+)?)?\d{1,3}\/\d{4}\/AL$/i;
const PRECEDENT_PREFIX_RE = /^(?:[aáàảãạ]n\s+l[eệ])\b/i;

const STATUTORY_NUMBER_RE =
  /\b\d{1,4}\/\d{4}\/(?:QH\d{1,2}|N[ĐD]-CP|TT-[A-ZĐ0-9-]{2,16}|TTLT-[A-ZĐ0-9-]{2,20}|Q[ĐD]-[A-ZĐ0-9-]{2,16}|NQ-[A-ZĐ0-9-]{2,16}|PL-[A-ZĐ0-9-]{2,16}|CT-[A-ZĐ0-9-]{2,16}|VBHN-[A-ZĐ0-9-]{2,16}|UBTVQH\d{1,2}|L-CTN)\b/i;

const STATUTORY_KEYWORD_PREFIX_RE =
  /^(?:(?:kho[aả]n\s+\d+[a-z]?\s+)?(?:[đd]i[eề]u\s+\d+[a-z]?\s+)?)?(?:b[oộ]\s+lu[aậ]t|lu[aậ]t|ngh[iị]\s+[đd][iị]nh|ngh[iị]\s+quy[eế]t|th[oô]ng\s+t[uư](?:\s+li[eê]n\s+t[iị]ch)?|quy[eế]t\s+[đd][iị]nh|ph[aá]p\s+l[eệ]nh|ch[iỉ]\s+th[iị]|hi[eế]n\s+ph[aá]p)\b/i;

const STATUTORY_YEAR_OR_NUM_RE = /\b(?:19\d{2}|20\d{2}|\d{1,4}\/\d{4})\b/;

const REFUSE_STATUSES = new Set([
  "refuse",
  "refused",
  "revoked",
  "seller_not_found",
  "insufficient_evidence",
  "not_found",
]);

const HOLD_STATUSES = new Set([
  "high",
  "critical",
  "hold",
  "blocked",
  "adverse",
  "suspended",
  "inactive",
  "ceased",
  "dissolved",
  "abandoned",
  "closed",
  "terminated",
  "issued_during_adverse_notice_window",
]);

const WARN_STATUSES = new Set([
  "medium",
  "moderate",
  "warn",
  "warning",
  "caution",
  "review",
  "watch",
  "partial_coverage",
  "issued_near_notice_window",
]);

const ALLOW_STATUSES = new Set([
  "low",
  "clear",
  "clean",
  "active",
  "normal",
  "safe",
  "allow",
  "operating",
  "verified_active",
  "no_adverse_notice_on_date",
]);

const ACTIVE_TAXPAYER_STATUSES = new Set(["active", "operating", "normal", "00"]);
const ADVERSE_TAX_STATUS_CODES = new Set(["01", "03", "04", "05", "06"]);

/**
 * Validates a strict ISO-8601 calendar date (`YYYY-MM-DD`).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidIsoDate(value) {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) {
    return false;
  }
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Validates a Vietnamese taxpayer code:
 * - 10-digit enterprise MST (`0101234567`)
 * - 13-digit branch MST (`0101234567-001`)
 * - 12-digit personal CCCD (`001090012345`)
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidTaxCode(value) {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  return TAX_CODE_RE.test(trimmed);
}

/**
 * Validates a canonical DOS Legal template ID (`proc:...` or `app:...`, 5..200 chars).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidTemplateId(value) {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.length < 5 || trimmed.length > 200) {
    return false;
  }
  return TEMPLATE_ID_RE.test(trimmed);
}

/**
 * Validates a lowercase kebab-case ASCII Supreme Court Precedent slug (3..160 chars).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidCaseLawSlug(value) {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  if (!CASE_LAW_SLUG_RE.test(trimmed)) {
    return false;
  }
  return !trimmed.endsWith("-") && !trimmed.includes("--");
}

/**
 * Validates and sanitizes an official Vietnamese government download URL.
 * Enforces HTTPS-only, max 2048 chars, no control chars or whitespace, no userinfo,
 * default HTTPS port only, and hostname matching `*.gov.vn`, `vbpl.vn`, or `quochoi.vn`.
 *
 * @param {unknown} url
 * @returns {string | null} Canonical sanitized URL string or `null` if rejected.
 */
export function sanitizeOfficialGovDownloadUrl(url) {
  if (
    typeof url !== "string" ||
    url.length === 0 ||
    url.length > MAX_URL_LENGTH ||
    CONTROL_OR_SPACE_RE.test(url)
  ) {
    return null;
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  if (parsed.port !== "" && parsed.port !== "443") {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host.startsWith(".") || host.endsWith(".") || host.includes("..")) {
    return null;
  }

  const isGovVn = host.endsWith(".gov.vn") && host.length > ".gov.vn".length;
  const isAllowedApex =
    ALLOWED_GOV_APEX_HOSTS.has(host) ||
    host.endsWith(".vbpl.vn") ||
    host.endsWith(".quochoi.vn");

  if (!isGovVn && !isAllowedApex) {
    return null;
  }

  return parsed.href;
}

/**
 * Validates that a precedent source URL is strictly hosted on `https://anle.toaan.gov.vn`
 * with default port, no userinfo, and no control characters or whitespace.
 *
 * @param {unknown} url
 * @returns {boolean}
 */
export function isOfficialPrecedentUrl(url) {
  if (
    typeof url !== "string" ||
    url.length === 0 ||
    url.length > MAX_URL_LENGTH ||
    CONTROL_OR_SPACE_RE.test(url)
  ) {
    return false;
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  return (
    parsed.protocol === "https:" &&
    parsed.hostname.toLowerCase() === OFFICIAL_PRECEDENT_HOST &&
    !parsed.username &&
    !parsed.password &&
    (parsed.port === "" || parsed.port === "443")
  );
}

/**
 * Strict SSRF guard for DOS Legal API base URLs.
 * Pinned strictly to `https://api.dos.ai`, `https://beta-api.dos.ai`, or local
 * loopback `http://127.0.0.1` / `http://localhost` / `http://[::1]` for offline tests.
 * Rejects userinfo, query strings, fragments, control chars, private/metadata IPs,
 * arbitrary hosts, and retired hosts.
 *
 * @param {unknown} url
 * @returns {boolean}
 */
export function isAllowedApiBaseUrl(url) {
  if (
    typeof url !== "string" ||
    url.length === 0 ||
    url.length > MAX_URL_LENGTH ||
    CONTROL_OR_SPACE_RE.test(url)
  ) {
    return false;
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === "https:") {
    return (
      ALLOWED_HTTPS_API_HOSTS.has(host) &&
      (parsed.port === "" || parsed.port === "443")
    );
  }

  if (parsed.protocol === "http:") {
    return ALLOWED_LOOPBACK_HOSTS.has(host);
  }

  return false;
}

/**
 * Validates and normalizes an API base URL (stripping trailing slashes),
 * throwing if the URL fails the strict SSRF allowlist.
 *
 * @param {unknown} [rawUrl]
 * @returns {string}
 */
export function assertAllowedApiBaseUrl(rawUrl = DEFAULT_API_BASE_URL) {
  const candidate =
    typeof rawUrl === "string" && rawUrl.trim().length > 0
      ? rawUrl.trim()
      : DEFAULT_API_BASE_URL;

  if (!isAllowedApiBaseUrl(candidate)) {
    throw new Error(
      "Disallowed DOS Law API baseUrl: must target https://api.dos.ai, https://beta-api.dos.ai, or local loopback http://127.0.0.1 / http://localhost / http://[::1]."
    );
  }

  const parsed = new URL(candidate);
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
}

/**
 * Redacts `dos_sk_...` API keys, `Bearer ...` tokens, webhook secrets,
 * auth headers, and any caller-supplied secret literals from text.
 *
 * @param {unknown} text
 * @param {string[]} [extraSecrets]
 * @returns {string}
 */
export function redactSecrets(text, extraSecrets = []) {
  let out = String(text ?? "")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(
      /((?:authorization|x-api-key)\s*[:=]\s*)(?!Bearer\b)[^\s"',;]+/gi,
      "$1[REDACTED]"
    )
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/whsec_[A-Za-z0-9_.-]+/g, "whsec_[REDACTED]");

  const literals = Array.from(
    new Set(
      (Array.isArray(extraSecrets) ? extraSecrets : [])
        .map((item) => (typeof item === "string" ? item.trim() : ""))
        .filter((item) => item.length >= 4)
    )
  ).sort((a, b) => b.length - a.length);

  for (const secret of literals) {
    out = out.replaceAll(secret, "[REDACTED]");
  }

  return out;
}

/**
 * Fail-closed business/vendor risk gate classifier.
 * - `REFUSE` on missing/invalid payload, `revoked`, `seller_not_found`, or `insufficient_evidence`.
 * - `HOLD` on high/critical/suspended/inactive/ceased/adverse status, adverse tax status codes,
 *   high/critical confirmed signals, or any unrecognized/unverified status (fail-closed).
 * - `WARN` on medium/moderate/warning status or non-critical warnings/signals.
 * - `ALLOW` ONLY when explicitly verified low/active/clean with no adverse signals.
 *
 * @param {unknown} riskPayload
 * @returns {{ decision: "ALLOW" | "WARN" | "HOLD" | "REFUSE", status: string, reasons: string[] }}
 */
export function classifyRiskGate(riskPayload) {
  if (!riskPayload || typeof riskPayload !== "object" || Array.isArray(riskPayload)) {
    return {
      decision: "REFUSE",
      status: "missing",
      reasons: ["Missing or invalid risk payload (fail-closed)."],
    };
  }

  const rawOverall =
    riskPayload.overall_status ??
    riskPayload.risk_level ??
    riskPayload.temporal_verdict ??
    riskPayload.status ??
    "";
  const overall =
    typeof rawOverall === "string" ? rawOverall.trim().toLowerCase() : "";

  const rawTaxpayerStatus =
    riskPayload.entity_profile?.taxpayer_status ??
    riskPayload.taxpayer_status ??
    "";
  const taxpayerStatus =
    typeof rawTaxpayerStatus === "string"
      ? rawTaxpayerStatus.trim().toLowerCase()
      : "";

  const rawTaxCodeStatus =
    riskPayload.entity_profile?.tax_status_code ??
    riskPayload.tax_status_code ??
    "";
  const taxStatusCode =
    typeof rawTaxCodeStatus === "string" ? rawTaxCodeStatus.trim() : "";

  const temporalVerdict =
    typeof riskPayload.temporal_verdict === "string"
      ? riskPayload.temporal_verdict.trim().toLowerCase()
      : "";

  const confirmedSignals = Array.isArray(riskPayload.confirmed_signals)
    ? riskPayload.confirmed_signals
    : Array.isArray(riskPayload.adverse_signals)
      ? riskPayload.adverse_signals
      : [];

  const warnings = Array.isArray(riskPayload.warnings) ? riskPayload.warnings : [];

  if (
    REFUSE_STATUSES.has(overall) ||
    REFUSE_STATUSES.has(taxpayerStatus) ||
    REFUSE_STATUSES.has(temporalVerdict)
  ) {
    return {
      decision: "REFUSE",
      status: overall || temporalVerdict || taxpayerStatus || "refused",
      reasons: [
        `Refused due to status "${overall || temporalVerdict || taxpayerStatus}".`,
      ],
    };
  }

  const holdReasons = [];
  if (HOLD_STATUSES.has(overall)) {
    holdReasons.push(`Overall risk status is "${overall}".`);
  }
  if (HOLD_STATUSES.has(temporalVerdict) && temporalVerdict !== overall) {
    holdReasons.push(`Invoice temporal verdict is "${temporalVerdict}".`);
  }
  if (taxpayerStatus && HOLD_STATUSES.has(taxpayerStatus)) {
    holdReasons.push(`Taxpayer status is "${taxpayerStatus}".`);
  }
  if (taxStatusCode && ADVERSE_TAX_STATUS_CODES.has(taxStatusCode)) {
    holdReasons.push(`Adverse tax registration status code "${taxStatusCode}".`);
  }

  const highSignals = confirmedSignals.filter((sig) => {
    const sev =
      typeof sig?.severity === "string" ? sig.severity.trim().toLowerCase() : "";
    return sev === "high" || sev === "critical" || sev === "adverse";
  });
  if (highSignals.length > 0) {
    holdReasons.push(
      `Detected ${highSignals.length} high/critical confirmed adverse signal(s).`
    );
  }

  if (holdReasons.length > 0) {
    return {
      decision: "HOLD",
      status: overall || taxpayerStatus || "hold",
      reasons: holdReasons,
    };
  }

  const warnReasons = [];
  if (WARN_STATUSES.has(overall)) {
    warnReasons.push(`Overall risk status is "${overall}".`);
  }
  if (WARN_STATUSES.has(temporalVerdict) && temporalVerdict !== overall) {
    warnReasons.push(`Invoice temporal verdict is "${temporalVerdict}".`);
  }
  if (confirmedSignals.length > 0) {
    warnReasons.push(
      `Detected ${confirmedSignals.length} confirmed risk signal(s) requiring review.`
    );
  }
  if (warnings.length > 0) {
    warnReasons.push(`Payload includes ${warnings.length} warning(s).`);
  }

  if (warnReasons.length > 0) {
    return {
      decision: "WARN",
      status: overall || "warn",
      reasons: warnReasons,
    };
  }

  const taxpayerVerifiedOrAbsent =
    (!taxpayerStatus || ACTIVE_TAXPAYER_STATUSES.has(taxpayerStatus)) &&
    (!taxStatusCode || taxStatusCode === "00");

  if (ALLOW_STATUSES.has(overall) && taxpayerVerifiedOrAbsent) {
    return {
      decision: "ALLOW",
      status: overall,
      reasons: ["Explicitly verified low/active risk status with no adverse signals."],
    };
  }

  return {
    decision: "HOLD",
    status: overall || "unknown",
    reasons: ["Unrecognized or unverified risk status (fail-closed)."],
  };
}

/**
 * Determines whether a document or evidence item is a consolidated VBHN
 * (Văn bản hợp nhất) rather than an operative statutory instrument.
 *
 * @param {unknown} doc
 * @returns {boolean}
 */
export function isConsolidatedVbhn(doc) {
  if (!doc) {
    return false;
  }

  if (typeof doc === "string") {
    const trimmed = doc.trim();
    const lower = trimmed.toLowerCase();
    return (
      lower.startsWith("vn/vbhn/") ||
      lower.includes("/vbhn-") ||
      /\bVBHN\b/i.test(trimmed) ||
      /\/VBHN-/i.test(trimmed) ||
      /v[aă]n\s+b[aả]n\s+h[oợ]p\s+nh[aấ]t/i.test(trimmed)
    );
  }

  if (typeof doc !== "object") {
    return false;
  }

  if (
    doc.is_consolidated === true ||
    doc.consolidation_type === "official_consolidated"
  ) {
    return true;
  }

  const docType =
    typeof doc.doc_type === "string" ? doc.doc_type.trim().toLowerCase() : "";
  if (docType === "vbhn") {
    return true;
  }

  const uri =
    typeof doc.doc_uri === "string"
      ? doc.doc_uri
      : typeof doc.node_uri === "string"
        ? doc.node_uri
        : typeof doc.uri === "string"
          ? doc.uri
          : "";
  const lowerUri = uri.trim().toLowerCase();
  if (lowerUri.startsWith("vn/vbhn/") || lowerUri.includes("/vbhn-")) {
    return true;
  }

  const docNumber = typeof doc.doc_number === "string" ? doc.doc_number.trim() : "";
  if (/\bVBHN\b/i.test(docNumber) || /\/VBHN-/i.test(docNumber)) {
    return true;
  }

  const title = typeof doc.title === "string" ? doc.title.trim() : "";
  if (/v[aă]n\s+b[aả]n\s+h[oợ]p\s+nh[aấ]t/i.test(title)) {
    return true;
  }

  return false;
}

/**
 * Separates an array of legal documents or evidence items into operative
 * statutory instruments vs consolidated VBHN documents.
 *
 * @template T
 * @param {T[]} items
 * @returns {{ operative: T[], consolidatedVbhn: T[] }}
 */
export function partitionOperativeAndVbhn(items) {
  const operative = [];
  const consolidatedVbhn = [];
  if (!Array.isArray(items)) {
    return { operative, consolidatedVbhn };
  }
  for (const item of items) {
    if (isConsolidatedVbhn(item)) {
      consolidatedVbhn.push(item);
    } else {
      operative.push(item);
    }
  }
  return { operative, consolidatedVbhn };
}

/**
 * Detects user selection intent from highlighted browser text and returns
 * `{ intent, normalized, raw }`.
 *
 * Intents (in priority order):
 * 1. `"template_id"`   - `proc:...` or `app:...` canonical template ID
 * 2. `"canonical_uri"` - `vn/{doc_type}/{year}/{slug}(/...)` ELI/AKN URI
 * 3. `"mst"`           - 10-digit MST, 10-3 branch MST, or 12-digit CCCD
 * 4. `"precedent"`     - Supreme People's Court precedent (`Án lệ số 01/2016/AL` or `an-le-...`)
 * 5. `"citation"`      - Vietnamese statutory citation (`Nghị định 123/2020/NĐ-CP`, `Điều 10 Bộ luật Lao động 2019`, etc.)
 * 6. `"keyword"`       - General legal keyword fallback
 *
 * @param {unknown} rawText
 * @returns {{ intent: "template_id" | "canonical_uri" | "mst" | "precedent" | "citation" | "keyword", normalized: string, raw: string }}
 */
export function detectSelectionIntent(rawText) {
  const raw = typeof rawText === "string" ? rawText : "";
  const normalized = raw.trim().replace(/\s+/g, " ");

  if (!normalized) {
    return { intent: "keyword", normalized: "", raw };
  }

  // 1. Canonical template ID (proc:... or app:...)
  if (isValidTemplateId(normalized)) {
    return { intent: "template_id", normalized, raw };
  }

  // 2. Canonical ELI/AKN URI (vn/{doc_type}/{year}/{slug}...)
  const lower = normalized.toLowerCase();
  if (
    !normalized.includes("..") &&
    !CONTROL_OR_SPACE_RE.test(normalized) &&
    CANONICAL_URI_RE.test(lower)
  ) {
    return { intent: "canonical_uri", normalized: lower, raw };
  }

  // 3. Vietnamese Tax Code (10-digit MST, 10-3 branch MST, or 12-digit CCCD)
  if (isValidTaxCode(normalized)) {
    return { intent: "mst", normalized, raw };
  }
  const prefixedMst = PREFIXED_TAX_CODE_RE.exec(normalized);
  if (prefixedMst && isValidTaxCode(prefixedMst[1])) {
    return { intent: "mst", normalized: prefixedMst[1], raw };
  }

  // 4. Supreme People's Court Precedent (Án lệ TANDTC)
  if (
    PRECEDENT_TEXT_RE.test(normalized) ||
    (PRECEDENT_PREFIX_RE.test(normalized) &&
      (/\b\d{1,3}\/\d{4}\/AL\b/i.test(normalized) || /\bs[oố]\s+\d{1,3}\b/i.test(normalized))) ||
    (lower.startsWith("an-le-") && isValidCaseLawSlug(lower))
  ) {
    return {
      intent: "precedent",
      normalized: lower.startsWith("an-le-") ? lower : normalized,
      raw,
    };
  }

  // 5. Vietnamese Statutory Citation
  if (
    STATUTORY_NUMBER_RE.test(normalized) ||
    (STATUTORY_KEYWORD_PREFIX_RE.test(normalized) &&
      STATUTORY_YEAR_OR_NUM_RE.test(normalized))
  ) {
    return { intent: "citation", normalized, raw };
  }

  // 6. Keyword fallback
  return { intent: "keyword", normalized, raw };
}
