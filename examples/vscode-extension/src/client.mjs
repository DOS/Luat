/**
 * Zero-dependency ESM client for DOS Legal Public API v1 (`https://api.dos.ai/v1/law`).
 *
 * Full 37-operation REST v1 parity synced with `docs/openapi-v1.yaml` and 22-tool
 * MCP 2025-03-26 parity (`https://api.dos.ai/mcp/law`).
 */

export const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";
export const ALLOWED_HTTPS_HOSTS = new Set(["api.dos.ai", "beta-api.dos.ai"]);
export const PRECEDENT_URL_PREFIX = "https://anle.toaan.gov.vn/";
export const DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/";
export const DEFAULT_TIMEOUT_MS = 15_000;

export const PROCEDURE_LEVELS = Object.freeze(["ministry", "province", "ward"]);
export const PROCEDURE_DRIFT_SEVERITIES = Object.freeze([
  "expired",
  "partially_repealed",
  "amended",
  "not_yet_effective",
]);

export const PROCEDURE_DISCLAIMERS = Object.freeze({
  vi: "Lưu ý miễn trừ trách nhiệm: Thông tin thủ tục hành chính (TTHC), thành phần hồ sơ, lệ phí và cảnh báo hiệu lực căn cứ pháp lý chỉ mang tính tham khảo, KHÔNG phải tư vấn pháp lý hay dịch vụ hành chính công thay mặt cơ quan nhà nước. Luôn đối chiếu quyết định công bố TTHC hiện hành tại https://dichvucong.gov.vn/.",
  en: "Disclaimer: Administrative procedure (TTHC) checklists, fees, and legal-basis drift alerts are for informational reference only and do NOT constitute legal or professional advice. Always verify current promulgated procedure decisions on https://dichvucong.gov.vn/.",
});

const PROCEDURE_LEVEL_SET = new Set(PROCEDURE_LEVELS);
const PROCEDURE_CODE_OR_SLUG_RE = /^(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const PROCEDURE_CODE_BARE_RE = /^[1-3]\.0\d{5}(?:\.[A-Z0-9]{2,6}){0,4}$/i;
const PREFIXED_PROCEDURE_CODE_RE =
  /^(?:(?:m[aã]\s{1,3}(?:s[oố]\s{1,3})?)?(?:tthc|th[uủ]\s{1,3}t[uụ]c(?:\s{1,3}h[aà]nh\s{1,3}ch[ií]nh)?|dvcqg)(?:\s{0,2}[:#-])?\s{1,3})([1-3]\.\d{6}(?:\.[A-Z0-9]{2,6}){0,4})$/i;
const PROCEDURE_CODE_INLINE_RE =
  /(?:(?:m[aã]\s{1,3}(?:s[oố]\s{1,3})?)?(?:tthc|th[uủ]\s{1,3}t[uụ]c(?:\s{1,3}h[aà]nh\s{1,3}ch[ií]nh)?|dvcqg)(?:\s{0,2}[:#-])?\s{1,3})?([1-3]\.\d{6}(?:\.[A-Z0-9]{2,6}){0,4})/gi;
const PROCEDURE_SLUG_RE = /^[1-3]-0\d{5}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const HS_TARIFF_REGIMES = Object.freeze([
  "MFN",
  "NORMAL",
  "EXPORT",
  "VAT",
  "SCT",
  "ATIGA",
  "ACFTA",
  "AJCEP",
  "VJEPA",
  "AKFTA",
  "AANZFTA",
  "AIFTA",
  "VKFTA",
  "VCFTA",
  "VN_EAEU",
  "CPTPP",
  "EVFTA",
  "UKVFTA",
  "RCEP",
  "AHKFTA",
  "VIFTA",
]);

export const HS_FTA_REGIMES = Object.freeze([
  "ATIGA",
  "ACFTA",
  "AJCEP",
  "VJEPA",
  "AKFTA",
  "AANZFTA",
  "AIFTA",
  "VKFTA",
  "VCFTA",
  "VN_EAEU",
  "CPTPP",
  "EVFTA",
  "UKVFTA",
  "RCEP",
  "AHKFTA",
  "VIFTA",
]);

export const HS_CODE_LEVELS = Object.freeze([2, 4, 6, 8]);
export const HS_TARIFF_CURRENCIES = Object.freeze(["VND", "USD"]);

export const HS_TARIFF_DISCLAIMERS = Object.freeze({
  vi: "Lưu ý miễn trừ trách nhiệm: Thông tin mã HS và ước tính thuế xuất nhập khẩu/FTA chỉ mang tính tham khảo, KHÔNG phải tư vấn pháp lý, tư vấn thuế, tư vấn hải quan hay dịch vụ chuyên môn. Luôn đối chiếu biểu thuế Bộ Tài chính và quyết định phân loại của Cơ quan Hải quan.",
  en: "Disclaimer: HS code and FTA tariff/duty estimates are for informational reference only and do NOT constitute legal, tax, customs, or professional advice. Always verify against current Ministry of Finance decrees and official Vietnam Customs rulings.",
});

const HS_TARIFF_REGIME_SET = new Set(HS_TARIFF_REGIMES);
const HS_CODE_LEVEL_SET = new Set(HS_CODE_LEVELS);
const HS_TARIFF_CURRENCY_SET = new Set(HS_TARIFF_CURRENCIES);
const MAX_HS_CODE_RAW_LENGTH = 16;
const HS_CODE_RAW_ALLOWED_RE = /^[0-9. ]+$/;
const HS_CODE_NORMALIZED_RE = /^(?:\d{2}|\d{4}|\d{6}|\d{8})$/;
const HS_CHAPTER_RE = /^\d{2}$/;
const TAX_CODE_RE = /^(?:\d{10}|\d{10}-\d{3}|\d{12})$/;
const PREFIXED_TAX_CODE_RE =
  /^(?:(?:m[aã]\s*s[oố]\s*thu[eế]|mst|cccd|cmnd|tax\s*(?:code|id))\s*[:#-]?\s*)(\d{10}(?:-\d{3})?|\d{12})$/i;
const HS_8_DOTTED_RE = /^\d{4}\.\d{2}\.\d{2}$/;
const HS_8_DOTTED_4_4_RE = /^\d{4}\.\d{4}$/;
const HS_8_SPACED_RE = /^\d{4}\s\d{2}\s\d{2}$/;
const HS_8_BARE_RE = /^\d{8}$/;
const PREFIXED_HS_8_RE =
  /^(?:(?:m[aã]\s*(?:s[oố]\s*)?hs|hs\s*(?:code)?)\s*[:#-]?\s*)(\d{4}\.\d{2}\.\d{2}|\d{4}\.\d{4}|\d{4}\s\d{2}\s\d{2}|\d{8})$/i;
const HS_8_INLINE_RE =
  /(?:(?:m[aã]\s{1,3}(?:s[oố]\s{1,3})?hs|hs(?:\s{1,3}code)?)(?:\s{0,2}[:#-])?\s{1,3})?(\d{4}\.\d{2}\.\d{2}|\d{4}\.\d{4}|\d{8})/gi;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CASE_LAW_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SAFE_RESOURCE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const FORBIDDEN_TENANT_FIELD = ["tenant", "org", "id"].join("_");

function assertSafePathSegment(value, label) {
  if (typeof value !== "string" || /[\u0000-\u001F\u007F]/.test(value)) {
    throw new Error(`Invalid ${label}: must be a safe non-empty ASCII identifier.`);
  }
  const trimmed = value.trim();
  if (
    !trimmed ||
    trimmed.includes("..") ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    !SAFE_RESOURCE_ID_RE.test(trimmed)
  ) {
    throw new Error(`Invalid ${label} "${trimmed}": path traversal or disallowed characters rejected.`);
  }
  return trimmed;
}

function assertNoForbiddenTenantKey(payload, depth = 0) {
  if (depth > 8 || !payload || typeof payload !== "object") return;
  if (Array.isArray(payload)) {
    for (const item of payload) assertNoForbiddenTenantKey(item, depth + 1);
    return;
  }
  for (const [k, v] of Object.entries(payload)) {
    if (k === FORBIDDEN_TENANT_FIELD || k === "tenantOrgId") {
      throw new Error(
        "Forbidden field: server-bound tenant identity is derived from Bearer token and must not be sent."
      );
    }
    assertNoForbiddenTenantKey(v, depth + 1);
  }
}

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
    .replace(
      /Bearer\s+(?!\$\{(?:input:dos_api_key|env:DOS_API_KEY)\})[^\s"',;]+/gi,
      "Bearer [REDACTED]"
    )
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
 * Validates that a DVCQG procedure source URL belongs strictly to `https://dichvucong.gov.vn/`.
 */
export function sanitizeDvcqgSourceUrl(raw) {
  if (
    typeof raw !== "string" ||
    raw.length === 0 ||
    raw.length > 2048 ||
    /[\u0000-\u001F\u007F\s]/.test(raw)
  ) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== "dichvucong.gov.vn" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.port !== "" && parsed.port !== "443")
  ) {
    return null;
  }
  return parsed.href.startsWith(DVCQG_SOURCE_URL_PREFIX) ? parsed.href : null;
}

export function isValidDvcqgSourceUrl(raw) {
  return sanitizeDvcqgSourceUrl(raw) !== null;
}

export function isValidProcedureLevel(raw) {
  return typeof raw === "string" && PROCEDURE_LEVEL_SET.has(raw);
}

export function isValidProcedureCodeOrSlug(raw) {
  if (typeof raw !== "string" || /[\u0000-\u001F\u007F]/.test(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length < 1 ||
    trimmed.length > 200 ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("..") ||
    /^\.+$/.test(trimmed)
  ) {
    return false;
  }
  return PROCEDURE_CODE_OR_SLUG_RE.test(trimmed);
}

export function isProcedureSlug(raw) {
  if (typeof raw !== "string") {
    return false;
  }
  const trimmed = raw.trim();
  return trimmed.length <= 200 && PROCEDURE_SLUG_RE.test(trimmed);
}

/**
 * Detects a DVCQG procedure code (e.g. `2.002057`, `1.004628`, `2.002043.H26`, `TTHC 2.002057`),
 * strictly rejecting 8-digit HS codes, 10-digit MST, 10-3 branch MST, 12-digit CCCD,
 * ordinary decimals (`3.141592`, `25.400`), and versions (`1.2.3`).
 */
export function detectProcedureCode(rawText) {
  if (typeof rawText !== "string") {
    return null;
  }
  const normalized = rawText.trim().replace(/\s+/g, " ");
  if (
    !normalized ||
    TAX_CODE_RE.test(normalized) ||
    PREFIXED_TAX_CODE_RE.test(normalized) ||
    detectHsCode8(normalized) !== null
  ) {
    return null;
  }
  const prefixed = PREFIXED_PROCEDURE_CODE_RE.exec(normalized);
  if (prefixed) {
    return prefixed[1].toUpperCase();
  }
  if (PROCEDURE_CODE_BARE_RE.test(normalized)) {
    return normalized.toUpperCase();
  }
  return null;
}

function isProcedureBoundaryChar(ch) {
  if (!ch) return false;
  if (ch === "/" || ch === "-" || ch === "_" || ch === ":") return true;
  return /[\p{L}\p{N}\p{M}]/u.test(ch);
}

/**
 * Extracts DVCQG administrative procedure codes from Markdown/plaintext with 0-based line/character offsets.
 * Rejects HS codes, MST, CCCD, ordinary decimals, software versions, `proc:...` template IDs, and Canonical URIs.
 */
export function extractProcedureCodes(text) {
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
  PROCEDURE_CODE_INLINE_RE.lastIndex = 0;
  let match;
  while ((match = PROCEDURE_CODE_INLINE_RE.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];
    const codeRaw = match[1];
    const end = start + raw.length;
    const prevChar = text[start - 1];
    const nextChar = text[end];
    if (isProcedureBoundaryChar(prevChar) || isProcedureBoundaryChar(nextChar)) {
      continue;
    }
    if (prevChar === "." && /\d/.test(text[start - 2] ?? "")) {
      continue;
    }
    if (nextChar === "." && /[A-Za-z0-9]/.test(text[end + 1] ?? "")) {
      continue;
    }
    const isUnprefixed = raw === codeRaw;
    if (isUnprefixed && !PROCEDURE_CODE_BARE_RE.test(codeRaw)) {
      continue;
    }
    const startPos = getLineCol(start);
    const endPos = getLineCol(end);
    results.push({
      raw,
      code: codeRaw.toUpperCase(),
      start,
      end,
      line: startPos.line,
      character: startPos.character,
      endLine: endPos.line,
      endCharacter: endPos.character,
    });
  }
  return results;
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
 * Normalizes a 2-, 4-, 6-, or 8-digit Vietnam HS code (accepting optional `.` or ASCII spaces).
 */
export function normalizeHsCodeInput(raw) {
  if (typeof raw !== "string" || /[\u0000-\u001F\u007F]/.test(raw)) {
    return null;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_HS_CODE_RAW_LENGTH ||
    trimmed.includes("..") ||
    !HS_CODE_RAW_ALLOWED_RE.test(trimmed)
  ) {
    return null;
  }
  const digits = trimmed.replace(/[. ]+/g, "");
  return HS_CODE_NORMALIZED_RE.test(digits) ? digits : null;
}

export function isValidHsCode(raw) {
  return normalizeHsCodeInput(raw) !== null;
}

export function isValidHsChapter(raw) {
  return typeof raw === "string" && HS_CHAPTER_RE.test(raw.trim());
}

export function isValidHsTariffRegime(raw) {
  return typeof raw === "string" && HS_TARIFF_REGIME_SET.has(raw);
}

export function isValidHsTariffCurrency(raw) {
  return typeof raw === "string" && HS_TARIFF_CURRENCY_SET.has(raw);
}

export function formatHsCodeDisplay(raw) {
  const digits = normalizeHsCodeInput(raw);
  if (!digits) {
    return typeof raw === "string" ? raw.trim() : "";
  }
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`;
  }
  if (digits.length === 6) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}`;
  }
  return digits;
}

/**
 * Detects an 8-digit Vietnam HS code from standalone text, strictly rejecting
 * 10-digit MST, 10-3 branch MST, and 12-digit CCCD values.
 */
export function detectHsCode8(rawText) {
  if (typeof rawText !== "string") {
    return null;
  }
  const normalized = rawText.trim().replace(/\s+/g, " ");
  if (!normalized || TAX_CODE_RE.test(normalized) || PREFIXED_TAX_CODE_RE.test(normalized)) {
    return null;
  }
  if (
    HS_8_DOTTED_RE.test(normalized) ||
    HS_8_DOTTED_4_4_RE.test(normalized) ||
    HS_8_SPACED_RE.test(normalized) ||
    HS_8_BARE_RE.test(normalized)
  ) {
    return normalized.replace(/[. ]+/g, "");
  }
  const prefixed = PREFIXED_HS_8_RE.exec(normalized);
  if (prefixed) {
    return prefixed[1].replace(/[. ]+/g, "");
  }
  return null;
}

function isHsBoundaryChar(ch) {
  if (!ch) return false;
  if (ch === "/" || ch === "-" || ch === "_") return true;
  return /[\p{L}\p{N}\p{M}]/u.test(ch);
}

function isCompactIsoCalendarDate(digits8) {
  if (!/^(?:19|20|21)\d{6}$/.test(digits8)) {
    return false;
  }
  const iso = `${digits8.slice(0, 4)}-${digits8.slice(4, 6)}-${digits8.slice(6, 8)}`;
  return isValidIsoDate(iso);
}

/**
 * Extracts 8-digit Vietnam HS code occurrences from Markdown/plaintext with 0-based line/character offsets.
 * Enforces strict boundaries so 10-digit MST, 10-3 branch MST, 12-digit CCCD, compact YYYYMMDD dates,
 * and Canonical URIs never false-positive, while allowing end-of-sentence punctuation (e.g. `8471.30.20.`).
 */
export function extractHsCodes(text) {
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
  HS_8_INLINE_RE.lastIndex = 0;
  let match;
  while ((match = HS_8_INLINE_RE.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];
    const end = start + raw.length;
    const prevChar = text[start - 1];
    const nextChar = text[end];
    if (isHsBoundaryChar(prevChar) || isHsBoundaryChar(nextChar)) {
      continue;
    }
    if (prevChar === "." && /\d/.test(text[start - 2] ?? "")) {
      continue;
    }
    if (nextChar === "." && /\d/.test(text[end + 1] ?? "")) {
      continue;
    }
    const digits = match[1].replace(/[. ]+/g, "");
    if (!HS_8_BARE_RE.test(digits)) {
      continue;
    }
    // Exclude unprefixed compact/dotted YYYYMMDD calendar dates (e.g. 20261222, 2026.12.22) in prose
    const isUnprefixed = raw === match[1];
    if (isUnprefixed && isCompactIsoCalendarDate(digits)) {
      continue;
    }
    const startPos = getLineCol(start);
    const endPos = getLineCol(end);
    results.push({
      raw,
      code: digits,
      formatted: formatHsCodeDisplay(digits),
      start,
      end,
      line: startPos.line,
      character: startPos.character,
      endLine: endPos.line,
      endCharacter: endPos.character,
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
    if (body !== undefined) {
      assertNoForbiddenTenantKey(body);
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
        parsed?.error?.message || rawText.slice(0, 300) || `HTTP ${response.status}`;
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

    /**
     * GET /v1/law/hs-codes
     */
    async searchHsCodes(params = {}) {
      const query = {};
      if (params.q !== undefined && params.q !== null && params.q !== "") {
        const trimmedQ = typeof params.q === "string" ? params.q.trim() : "";
        if (trimmedQ.length < 1 || trimmedQ.length > 200) {
          throw new Error("searchHsCodes q must be between 1 and 200 characters.");
        }
        query.q = trimmedQ;
      }
      if (params.chapter !== undefined && params.chapter !== null && params.chapter !== "") {
        if (!isValidHsChapter(params.chapter)) {
          throw new Error(`Invalid HS chapter "${params.chapter}": expected 2 digits (00..99).`);
        }
        query.chapter = params.chapter.trim();
      }
      if (params.level !== undefined && params.level !== null && params.level !== "") {
        const lvl = Number(params.level);
        if (!HS_CODE_LEVEL_SET.has(lvl)) {
          throw new Error(`Invalid HS level "${params.level}": expected 2, 4, 6, or 8.`);
        }
        query.level = lvl;
      }
      if (params.regime !== undefined && params.regime !== null && params.regime !== "") {
        const regime = String(params.regime).trim().toUpperCase();
        if (!isValidHsTariffRegime(regime)) {
          throw new Error(`Invalid HS tariff regime "${params.regime}".`);
        }
        query.regime = regime;
      }
      const asOf = params.asOf ?? params.as_of;
      if (asOf !== undefined && asOf !== null && asOf !== "") {
        if (!isValidIsoDate(asOf)) {
          throw new Error(`Invalid as_of "${asOf}" (expected YYYY-MM-DD).`);
        }
        query.as_of = asOf;
      }
      if (Number.isInteger(params.page) && params.page >= 1 && params.page <= 200) {
        query.page = params.page;
      }
      if (Number.isInteger(params.limit) && params.limit >= 1 && params.limit <= 50) {
        query.limit = params.limit;
      }
      return requestJson("GET", "/hs-codes", { query });
    },

    /**
     * GET /v1/law/hs-codes/{code}
     */
    async getHsCodeDetail(code, params = {}) {
      const normalizedCode = normalizeHsCodeInput(code);
      if (!normalizedCode) {
        throw new Error(
          `Invalid HS code "${String(code ?? "")}": expected 2, 4, 6, or 8 ASCII digits.`
        );
      }
      const query = {};
      if (params.regime !== undefined && params.regime !== null && params.regime !== "") {
        const regime = String(params.regime).trim().toUpperCase();
        if (!isValidHsTariffRegime(regime)) {
          throw new Error(`Invalid HS tariff regime "${params.regime}".`);
        }
        query.regime = regime;
      }
      const asOf = params.asOf ?? params.as_of;
      if (asOf !== undefined && asOf !== null && asOf !== "") {
        if (!isValidIsoDate(asOf)) {
          throw new Error(`Invalid as_of "${asOf}" (expected YYYY-MM-DD).`);
        }
        query.as_of = asOf;
      }
      return requestJson("GET", `/hs-codes/${encodeURIComponent(normalizedCode)}`, { query });
    },

    /**
     * POST /v1/law/hs-codes/calculate
     */
    async calculateHsTariff(params) {
      const hsCode = normalizeHsCodeInput(params?.hsCode ?? params?.hs_code ?? params?.code);
      if (!hsCode) {
        throw new Error("calculateHsTariff requires a valid 2-, 4-, 6-, or 8-digit HS code.");
      }
      const cifValue = params?.cifValue ?? params?.cif_value;
      if (
        typeof cifValue !== "number" ||
        !Number.isFinite(cifValue) ||
        cifValue <= 0 ||
        cifValue > 1e15
      ) {
        throw new Error("cif_value must be a finite positive number (<= 1e15).");
      }
      const payload = { hs_code: hsCode, cif_value: cifValue };
      const rawCurrency = params?.currency;
      if (rawCurrency !== undefined && rawCurrency !== null && rawCurrency !== "") {
        const currency = String(rawCurrency).trim().toUpperCase();
        if (!isValidHsTariffCurrency(currency)) {
          throw new Error(`Invalid currency "${rawCurrency}": expected VND or USD.`);
        }
        payload.currency = currency;
      }
      const fx = params?.exchangeRateVnd ?? params?.exchange_rate_vnd;
      if (fx !== undefined && fx !== null && fx !== "") {
        if (typeof fx !== "number" || !Number.isFinite(fx) || fx <= 0 || fx > 1e9) {
          throw new Error("exchange_rate_vnd must be a finite positive number (<= 1e9).");
        }
        payload.exchange_rate_vnd = fx;
      }
      if (payload.currency === "USD" && payload.exchange_rate_vnd === undefined) {
        throw new Error("exchange_rate_vnd is required when currency is 'USD'.");
      }
      const rawRegime = params?.regime;
      if (rawRegime !== undefined && rawRegime !== null && rawRegime !== "") {
        const regime = String(rawRegime).trim().toUpperCase();
        if (!isValidHsTariffRegime(regime)) {
          throw new Error(`Invalid HS tariff regime "${rawRegime}".`);
        }
        payload.regime = regime;
      }
      const vatPct = params?.vatRatePct ?? params?.vat_rate_pct;
      if (vatPct !== undefined && vatPct !== null && vatPct !== "") {
        if (typeof vatPct !== "number" || !Number.isFinite(vatPct) || vatPct < 0 || vatPct > 100) {
          throw new Error("vat_rate_pct must be between 0 and 100.");
        }
        payload.vat_rate_pct = vatPct;
      }
      const sctPct = params?.sctRatePct ?? params?.sct_rate_pct;
      if (sctPct !== undefined && sctPct !== null && sctPct !== "") {
        if (typeof sctPct !== "number" || !Number.isFinite(sctPct) || sctPct < 0 || sctPct > 500) {
          throw new Error("sct_rate_pct must be between 0 and 500.");
        }
        payload.sct_rate_pct = sctPct;
      }
      const asOf = params?.asOf ?? params?.as_of;
      if (asOf !== undefined && asOf !== null && asOf !== "") {
        if (!isValidIsoDate(asOf)) {
          throw new Error(`Invalid as_of "${asOf}" (expected YYYY-MM-DD).`);
        }
        payload.as_of = asOf;
      }
      return requestJson("POST", "/hs-codes/calculate", { body: payload });
    },

    /**
     * GET /v1/law/procedures
     */
    async searchProcedures(params = {}) {
      const query = {};
      if (params.q !== undefined && params.q !== null && params.q !== "") {
        const trimmedQ = typeof params.q === "string" ? params.q.trim() : "";
        if (trimmedQ.length < 1 || trimmedQ.length > 200) {
          throw new Error("searchProcedures q must be between 1 and 200 characters.");
        }
        query.q = trimmedQ;
      }
      if (params.level !== undefined && params.level !== null && params.level !== "") {
        const level = String(params.level).trim().toLowerCase();
        if (!isValidProcedureLevel(level)) {
          throw new Error(`Invalid procedure level "${params.level}": expected ministry, province, or ward.`);
        }
        query.level = level;
      }
      const agencyCode = params.agencyCode ?? params.agency_code;
      if (agencyCode !== undefined && agencyCode !== null && agencyCode !== "") {
        const trimmedAgency = String(agencyCode).trim();
        if (trimmedAgency.length < 1 || trimmedAgency.length > 64) {
          throw new Error("agency_code must be between 1 and 64 characters.");
        }
        query.agency_code = trimmedAgency;
      }
      if (params.category !== undefined && params.category !== null && params.category !== "") {
        const trimmedCategory = String(params.category).trim();
        if (trimmedCategory.length < 1 || trimmedCategory.length > 200) {
          throw new Error("category must be between 1 and 200 characters.");
        }
        query.category = trimmedCategory;
      }
      const fullProcess = params.fullProcess ?? params.full_process;
      if (typeof fullProcess === "boolean") {
        query.full_process = fullProcess;
      }
      if (Number.isInteger(params.page) && params.page >= 1 && params.page <= 1000) {
        query.page = params.page;
      }
      const pageSize = params.pageSize ?? params.page_size;
      if (Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 50) {
        query.page_size = pageSize;
      }
      const data = await requestJson("GET", "/procedures", { query });
      const items = Array.isArray(data.items) ? data.items : [];
      return {
        ...data,
        items: items.map((item) => {
          const sanitized = sanitizeDvcqgSourceUrl(item?.source_url);
          return {
            ...item,
            sanitized_source_url: sanitized,
            source_url_valid: sanitized !== null,
          };
        }),
      };
    },

    /**
     * GET /v1/law/procedures/{codeOrSlug}
     */
    async getProcedureDetail(codeOrSlug, params = {}) {
      const normalized = typeof codeOrSlug === "string" ? codeOrSlug.trim() : "";
      if (!isValidProcedureCodeOrSlug(normalized)) {
        throw new Error(
          `Invalid procedure codeOrSlug "${normalized}": expected 1..200 ASCII alphanumeric/dot/underscore/hyphen chars (no '..').`
        );
      }
      const query = {};
      const asOfDate = params.asOfDate ?? params.as_of_date;
      if (asOfDate !== undefined && asOfDate !== null && asOfDate !== "") {
        if (!isValidIsoDate(asOfDate)) {
          throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
        }
        query.as_of_date = asOfDate;
      }
      const data = await requestJson("GET", `/procedures/${encodeURIComponent(normalized)}`, { query });
      const sanitized = sanitizeDvcqgSourceUrl(data?.source_url);
      return {
        ...data,
        sanitized_source_url: sanitized,
        source_url_valid: sanitized !== null,
      };
    },

    /**
     * Alias matching OpenAPI v1 operationId `getProcedure` (`GET /v1/law/procedures/{codeOrSlug}`).
     */
    async getProcedure(codeOrSlug, params = {}) {
      return this.getProcedureDetail(codeOrSlug, params);
    },

    /**
     * GET /v1/law/article
     */
    async getArticle(params) {
      const uri = typeof params?.nodeUri === "string"
        ? params.nodeUri.trim()
        : typeof params?.node_uri === "string"
          ? params.node_uri.trim()
          : "";
      const validation = validateCanonicalUri(uri);
      if (!validation.valid) {
        throw new Error(`Invalid Canonical URI "${uri}": ${validation.error}`);
      }
      const query = { node_uri: validation.uri };
      const asOfDate = params?.asOfDate ?? params?.as_of_date;
      if (asOfDate) {
        if (!isValidIsoDate(asOfDate)) {
          throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
        }
        query.as_of_date = asOfDate;
      }
      return requestJson("GET", "/article", { query });
    },

    /**
     * GET /v1/law/as-of
     */
    async getLawAsOf(params) {
      const docUri = typeof params?.docUri === "string"
        ? params.docUri.trim()
        : typeof params?.doc_uri === "string"
          ? params.doc_uri.trim()
          : "";
      const validation = validateCanonicalUri(docUri);
      if (!validation.valid) {
        throw new Error(`Invalid Canonical URI "${docUri}": ${validation.error}`);
      }
      const asOfDate = String(params?.asOfDate ?? params?.as_of_date ?? todayIsoDate()).trim();
      if (!isValidIsoDate(asOfDate)) {
        throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
      }
      const query = { doc_uri: validation.uri, as_of_date: asOfDate };
      if (params?.locale === "vi" || params?.locale === "en") {
        query.locale = params.locale;
      }
      return requestJson("GET", "/as-of", { query });
    },

    /**
     * POST /v1/law/compare
     */
    async compareVersions(params) {
      const uri = String(params?.nodeUri ?? params?.node_uri ?? params?.docUri ?? params?.doc_uri ?? "").trim();
      const validation = validateCanonicalUri(uri);
      if (!validation.valid) {
        throw new Error(`Invalid Canonical URI "${uri}": ${validation.error}`);
      }
      const dateA = String(params?.dateA ?? params?.date_a ?? "").trim();
      const dateB = String(params?.dateB ?? params?.date_b ?? "").trim();
      if (!isValidIsoDate(dateA) || !isValidIsoDate(dateB)) {
        throw new Error("compareVersions requires valid YYYY-MM-DD date_a and date_b.");
      }
      return requestJson("POST", "/compare", {
        body: { node_uri: validation.uri, date_a: dateA, date_b: dateB },
      });
    },

    /**
     * POST /v1/law/related
     */
    async getRelatedLaws(params) {
      const uri = String(params?.docUri ?? params?.doc_uri ?? params?.nodeUri ?? params?.node_uri ?? "").trim();
      const validation = validateCanonicalUri(uri);
      if (!validation.valid) {
        throw new Error(`Invalid Canonical URI "${uri}": ${validation.error}`);
      }
      const payload = { doc_uri: validation.uri };
      const relationTypes = params?.relationTypes ?? params?.relation_types;
      if (Array.isArray(relationTypes) && relationTypes.length > 0) {
        payload.relation_types = relationTypes;
      }
      if (Number.isInteger(params?.depth) && params.depth >= 1 && params.depth <= 3) {
        payload.depth = params.depth;
      }
      return requestJson("POST", "/related", { body: payload });
    },

    /**
     * POST /v1/law/recent-changes
     */
    async getRecentChanges(params) {
      const sinceDate = String(params?.sinceDate ?? params?.since_date ?? params?.since ?? "").trim();
      if (!isValidIsoDate(sinceDate)) {
        throw new Error(`getRecentChanges requires a valid YYYY-MM-DD since_date (got "${sinceDate}").`);
      }
      const payload = { since_date: sinceDate };
      const domains = params?.domains ?? (params?.domain ? [params.domain] : undefined);
      if (Array.isArray(domains) && domains.length > 0) {
        payload.domains = domains;
      }
      const impactLevel = params?.impactLevel ?? params?.impact_level;
      if (impactLevel) {
        if (!["low", "medium", "high", "critical"].includes(impactLevel)) {
          throw new Error(`Invalid impact_level "${impactLevel}".`);
        }
        payload.impact_level = impactLevel;
      }
      return requestJson("POST", "/recent-changes", { body: payload });
    },

    /**
     * GET /v1/law/catalog
     */
    async browseCatalog(params = {}) {
      const asOfDate = params.asOfDate ?? params.as_of_date;
      if (asOfDate !== undefined && asOfDate !== null && asOfDate !== "" && !isValidIsoDate(asOfDate)) {
        throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
      }
      const query = {
        q: params.q?.trim() || undefined,
        domain: params.domain?.trim() || undefined,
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
     * POST /v1/law/wiki/topics
     */
    async getWikiTopic(params) {
      const slugOrQuery = String(
        params?.slugOrQuery ?? params?.slug_or_query ?? params?.topic ?? params?.query ?? ""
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
     * GET /v1/law/wiki/topics/{slug}
     */
    async getWikiTopicBySlug(slug, params = {}) {
      const safeSlug = assertSafePathSegment(slug, "wiki topic slug");
      const includeStale = params?.includeStale ?? params?.include_stale;
      const query = typeof includeStale === "boolean" ? { include_stale: includeStale } : undefined;
      return requestJson("GET", `/wiki/topics/${encodeURIComponent(safeSlug)}`, { query });
    },

    /**
     * POST /v1/law/compliance/obligations
     */
    async checkObligations(params = {}) {
      assertNoForbiddenTenantKey(params);
      return requestJson("POST", "/compliance/obligations", { body: params });
    },

    /**
     * POST /v1/law/compliance/impact
     */
    async assessRegulatoryImpact(params = {}) {
      assertNoForbiddenTenantKey(params);
      return requestJson("POST", "/compliance/impact", { body: params });
    },

    /**
     * POST /v1/law/watch/subscriptions
     */
    async subscribeChanges(params = {}) {
      assertNoForbiddenTenantKey(params);
      return requestJson("POST", "/watch/subscriptions", { body: params });
    },

    /**
     * GET /v1/law/watch/subscriptions
     */
    async listWatchSubscriptions(params = {}) {
      const query = {
        page: Number.isInteger(params.page) ? params.page : undefined,
        limit: Number.isInteger(params.limit) ? params.limit : undefined,
      };
      return requestJson("GET", "/watch/subscriptions", { query });
    },

    /**
     * DELETE /v1/law/watch/subscriptions/{id}
     */
    async deleteWatchSubscription(id) {
      const safeId = assertSafePathSegment(id, "subscription id");
      return requestJson("DELETE", `/watch/subscriptions/${encodeURIComponent(safeId)}`);
    },

    /**
     * POST /v1/law/feedback
     */
    async submitFeedback(params = {}) {
      assertNoForbiddenTenantKey(params);
      return requestJson("POST", "/feedback", { body: params });
    },

    /**
     * GET /v1/law/annotations
     */
    async listAnnotations(params = {}) {
      const query = {
        node_uri: params.nodeUri ?? params.node_uri ?? undefined,
        page: Number.isInteger(params.page) ? params.page : undefined,
        limit: Number.isInteger(params.limit) ? params.limit : undefined,
      };
      return requestJson("GET", "/annotations", { query });
    },

    /**
     * POST /v1/law/annotations
     */
    async createAnnotation(params = {}) {
      assertNoForbiddenTenantKey(params);
      return requestJson("POST", "/annotations", { body: params });
    },

    /**
     * DELETE /v1/law/annotations/{id}
     */
    async deleteAnnotation(id) {
      const safeId = assertSafePathSegment(id, "annotation id");
      return requestJson("DELETE", `/annotations/${encodeURIComponent(safeId)}`);
    },

    /**
     * GET /v1/law/entitlements
     */
    async getEntitlements() {
      return requestJson("GET", "/entitlements");
    },

    /**
     * POST /v1/law/risk/lookup (POST JSON only — never puts MST in URL query/logs)
     */
    async checkBusinessRisk(params) {
      const taxCode = String(params?.taxCode ?? params?.tax_code ?? "").trim();
      if (!TAX_CODE_RE.test(taxCode)) {
        throw new Error("checkBusinessRisk requires a valid 10-digit, 10-3 branch, or 12-digit tax_code.");
      }
      const payload = { tax_code: taxCode };
      const includeIndustries = params?.includeIndustries ?? params?.include_industries;
      if (typeof includeIndustries === "boolean") {
        payload.include_industries = includeIndustries;
      }
      const includeFuzzyMatches = params?.includeFuzzyMatches ?? params?.include_fuzzy_matches;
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
     * POST /v1/law/risk/invoice-check (POST JSON only; strict CheckInvoiceVendorRiskRequest schema)
     */
    async checkInvoiceVendorRisk(params) {
      const taxCode = String(
        params?.taxCode ?? params?.tax_code ?? params?.sellerTaxCode ?? params?.seller_tax_code ?? ""
      ).trim();
      if (!TAX_CODE_RE.test(taxCode)) {
        throw new Error("checkInvoiceVendorRisk requires a valid 10-digit, 10-3 branch, or 12-digit tax_code.");
      }
      const invoiceDate = String(params?.invoiceDate ?? params?.invoice_date ?? "").trim();
      if (!isValidIsoDate(invoiceDate)) {
        throw new Error(
          `checkInvoiceVendorRisk requires a valid YYYY-MM-DD invoice_date (got "${invoiceDate}").`
        );
      }
      const payload = {
        tax_code: taxCode,
        invoice_date: invoiceDate,
      };
      const amountVnd = params?.invoiceAmountVnd ?? params?.invoice_amount_vnd;
      if (amountVnd !== undefined && amountVnd !== null) {
        if (typeof amountVnd !== "number" || !Number.isFinite(amountVnd) || amountVnd < 0) {
          throw new Error("invoice_amount_vnd must be a finite number >= 0.");
        }
        payload.invoice_amount_vnd = amountVnd;
      }
      const sameDayTotalVnd = params?.sameDayTotalVnd ?? params?.same_day_total_vnd;
      if (sameDayTotalVnd !== undefined && sameDayTotalVnd !== null) {
        if (
          typeof sameDayTotalVnd !== "number" ||
          !Number.isFinite(sameDayTotalVnd) ||
          sameDayTotalVnd < 0
        ) {
          throw new Error("same_day_total_vnd must be a finite number >= 0.");
        }
        payload.same_day_total_vnd = sameDayTotalVnd;
      }
      const invoiceType = params?.invoiceType ?? params?.invoice_type;
      if (typeof invoiceType === "string" && invoiceType.trim()) {
        payload.invoice_type = invoiceType.trim();
      }
      return requestJson("POST", "/risk/invoice-check", { body: payload });
    },

    /**
     * GET /v1/law/risk/watchlist
     */
    async listMstWatchlist(params = {}) {
      const query = {
        limit: Number.isInteger(params.limit) ? params.limit : undefined,
        offset: Number.isInteger(params.offset) && params.offset >= 0 ? params.offset : undefined,
      };
      return requestJson("GET", "/risk/watchlist", { query });
    },

    /**
     * POST /v1/law/risk/watchlist
     */
    async addMstWatchlistItems(params = {}) {
      assertNoForbiddenTenantKey(params);
      return requestJson("POST", "/risk/watchlist", { body: params });
    },

    /**
     * DELETE /v1/law/risk/watchlist/{id}
     */
    async deleteMstWatchlistItem(id) {
      const safeId = assertSafePathSegment(id, "watchlist item id");
      return requestJson("DELETE", `/risk/watchlist/${encodeURIComponent(safeId)}`);
    },

    /**
     * POST /v1/law/risk/corrections
     */
    async createBusinessRiskCorrection(params = {}) {
      assertNoForbiddenTenantKey(params);
      return requestJson("POST", "/risk/corrections", { body: params });
    },

    /**
     * GET /v1/law/templates
     */
    async listTemplates(params = {}) {
      const asOfDate = params.asOfDate ?? params.as_of_date;
      if (asOfDate !== undefined && asOfDate !== null && asOfDate !== "" && !isValidIsoDate(asOfDate)) {
        throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
      }
      const query = {
        q: params.q?.trim() || undefined,
        domain: params.domain?.trim() || undefined,
        source_type: params.sourceType ?? params.source_type ?? undefined,
        status: params.status || undefined,
        as_of_date: asOfDate || undefined,
        page: Number.isInteger(params.page) ? params.page : undefined,
        limit: Number.isInteger(params.limit) ? params.limit : undefined,
      };
      return requestJson("GET", "/templates", { query });
    },

    /**
     * GET /v1/law/templates/{id}
     */
    async getTemplateById(id, params = {}) {
      const safeId = assertSafePathSegment(id, "template id");
      const asOfDate = params?.asOfDate ?? params?.as_of_date;
      if (asOfDate !== undefined && asOfDate !== null && asOfDate !== "" && !isValidIsoDate(asOfDate)) {
        throw new Error(`Invalid as_of_date "${asOfDate}" (expected YYYY-MM-DD).`);
      }
      const query = asOfDate ? { as_of_date: asOfDate } : undefined;
      return requestJson("GET", `/templates/${encodeURIComponent(safeId)}`, { query });
    },

    /**
     * GET /v1/law/templates/{id}/docx
     */
    async downloadTemplateDocx(id) {
      const safeId = assertSafePathSegment(id, "template id");
      const fullUrl = `${normalizedBaseUrl}/templates/${encodeURIComponent(safeId)}/docx`;
      if (!isAllowedEndpointUrl(fullUrl)) {
        throw new DosLawApiError("Blocked request to disallowed endpoint URL.", {
          code: "SSRF_BLOCKED",
        });
      }
      const headers = {
        Accept: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      };
      if (trimmedKey) {
        headers.Authorization = `Bearer ${trimmedKey}`;
      }
      let response;
      try {
        response = await fetchImpl(fullUrl, {
          method: "GET",
          headers,
          redirect: "error",
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        const safeMsg = redactSecrets(err?.message || String(err), [trimmedKey]);
        throw new DosLawApiError(`DOS Law network error: ${safeMsg}`, {
          code: "NETWORK_ERROR",
        });
      }
      if (!response.ok) {
        const rawErr = await response.text().catch(() => "");
        const safeMsg = redactSecrets(rawErr.slice(0, 300) || `HTTP ${response.status}`, [trimmedKey]);
        throw new DosLawApiError(`DOS Law API error (${response.status}): ${safeMsg}`, {
          status: response.status,
          code: `HTTP_${response.status}`,
          requestId: response.headers?.get?.("x-request-id") ?? null,
        });
      }
      return {
        contentType:
          response.headers?.get?.("content-type") ??
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        data: new Uint8Array(await response.arrayBuffer()),
      };
    },
  };
}
