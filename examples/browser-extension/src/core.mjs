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
export const OFFICIAL_DVCQG_HOST = "dichvucong.gov.vn";
export const DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/";
export const MAX_URL_LENGTH = 2048;

export const CANONICAL_MCP_TOOLS = Object.freeze([
  "search_laws",
  "get_article",
  "get_law_as_of",
  "check_effectiveness",
  "compare_versions",
  "get_related_laws",
  "get_recent_changes",
  "get_wiki_topic",
  "verify_citation",
  "check_obligations",
  "subscribe_changes",
  "assess_regulatory_impact",
  "search_precedents",
  "get_precedent",
  "search_templates",
  "get_template",
  "check_business_risk",
  "check_invoice_vendor_risk",
  "search_hs_codes",
  "get_hs_tariff",
  "search_procedures",
  "get_procedure",
]);

export const CANONICAL_REST_V1_OPERATIONS = Object.freeze([
  "searchLaws",
  "getArticle",
  "getLawAsOf",
  "checkEffectiveness",
  "compareVersions",
  "getRelatedLaws",
  "getRecentChanges",
  "browseCatalog",
  "getWikiTopic",
  "getWikiTopicBySlug",
  "verifyCitation",
  "checkObligations",
  "assessRegulatoryImpact",
  "subscribeChanges",
  "listWatchSubscriptions",
  "deleteWatchSubscription",
  "submitFeedback",
  "listAnnotations",
  "createAnnotation",
  "deleteAnnotation",
  "getEntitlements",
  "checkBusinessRisk",
  "checkInvoiceVendorRisk",
  "listMstWatchlist",
  "addMstWatchlistItems",
  "deleteMstWatchlistItem",
  "createBusinessRiskCorrection",
  "searchCaseLawPrecedents",
  "getCaseLawPrecedent",
  "listTemplates",
  "getTemplateById",
  "downloadTemplateDocx",
  "searchHsCodes",
  "getHsCodeDetail",
  "calculateHsTariff",
  "searchProcedures",
  "getProcedure",
]);

export {
  CANONICAL_545_PROCEDURES,
  CUTOVER_DATES,
  DECREE_117_RATES,
  ECOMMERCE_2026_CUTOVER_METADATA,
  FINTECH_AML_THRESHOLDS_VND,
  MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER_VI,
  REAL_ESTATE_CAPS,
  VERTICAL_COMPLIANCE_DISCLAIMERS,
  VERTICAL_IDS,
  calculateDecree117Withholding,
  detect545TthcAndHsInText,
  extractVndAmounts,
  getCanonical545Procedure,
  scanVietnamVerticalCompliance,
} from "./vertical-scanner.mjs";

export const PROCEDURE_LEVELS = Object.freeze(["ministry", "province", "ward"]);
export const PROCEDURE_DRIFT_SEVERITIES = Object.freeze([
  "expired",
  "partially_repealed",
  "amended",
  "not_yet_effective",
]);

export const PROCEDURE_DISCLAIMERS = Object.freeze({
  vi: "Thông tin thủ tục hành chính (TTHC), thành phần hồ sơ, lệ phí và cảnh báo hiệu lực căn cứ pháp lý chỉ mang tính tham khảo, KHÔNG phải tư vấn pháp lý hay dịch vụ hành chính công thay mặt cơ quan nhà nước. Luôn đối chiếu quyết định công bố TTHC hiện hành và nộp hồ sơ trực tiếp tại Cổng Dịch vụ công Quốc gia (https://dichvucong.gov.vn/).",
  en: "Administrative procedure (TTHC) checklists, fees, and legal-basis drift alerts are for informational reference only and do NOT constitute legal or professional advice. Always verify current promulgated procedure decisions and submit filings directly via the National Public Service Portal (https://dichvucong.gov.vn/).",
});

const PROCEDURE_LEVEL_SET = new Set(PROCEDURE_LEVELS);
const PROCEDURE_CODE_OR_SLUG_RE = /^(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const PROCEDURE_CODE_BARE_RE = /^[1-3]\.0\d{5}(?:\.[A-Z0-9]{2,6}){0,4}$/i;
const PREFIXED_PROCEDURE_CODE_RE =
  /^(?:(?:m[aã]\s{1,3}(?:s[oố]\s{1,3})?)?(?:tthc|th[uủ]\s{1,3}t[uụ]c(?:\s{1,3}h[aà]nh\s{1,3}ch[ií]nh)?|dvcqg)(?:\s{0,2}[:#-])?\s{1,3})([1-3]\.\d{6}(?:\.[A-Z0-9]{2,6}){0,4})$/i;
const PROCEDURE_SLUG_RE = /^[1-3]-0\d{5}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const TEMPLATE_SOURCE_TYPES = Object.freeze([
  "procedure_attachment",
  "statutory_appendix",
  "curated_contract",
]);
export const TEMPLATE_SOURCE_FILTERS = Object.freeze([
  "all",
  "curated_contract",
  "procedure",
  "appendix",
]);
export const TEMPLATE_LANGUAGES = Object.freeze(["vi", "vi-en"]);
export const CURATED_CONTRACT_CATEGORIES = Object.freeze([
  "lao-dong-nhan-su",
  "thuong-mai-dich-vu",
  "bat-dong-san-thue",
  "doanh-nghiep-dau-tu",
  "dan-su",
]);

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
  vi: "Thông tin mã HS và ước tính thuế xuất nhập khẩu/FTA chỉ mang tính tham khảo, KHÔNG phải tư vấn pháp lý, tư vấn thuế, tư vấn hải quan hay dịch vụ chuyên môn. Luôn đối chiếu biểu thuế hiện hành của Bộ Tài chính, quy tắc xuất xứ C/O và quyết định phân loại của Cơ quan Hải quan Việt Nam.",
  en: "HS code and FTA tariff/duty estimates are for informational reference only and do NOT constitute legal, tax, customs, or professional advice. Always verify against current Ministry of Finance tariff decrees, C/O rules of origin, and official Vietnam Customs rulings.",
});

const HS_TARIFF_REGIME_SET = new Set(HS_TARIFF_REGIMES);
const HS_CODE_LEVEL_SET = new Set(HS_CODE_LEVELS);
const HS_TARIFF_CURRENCY_SET = new Set(HS_TARIFF_CURRENCIES);

const MAX_HS_CODE_RAW_LENGTH = 16;
const HS_CODE_RAW_ALLOWED_RE = /^[0-9. ]+$/;
const HS_CODE_NORMALIZED_RE = /^(?:\d{2}|\d{4}|\d{6}|\d{8})$/;
const HS_CHAPTER_RE = /^\d{2}$/;
const HS_8_DOTTED_RE = /^\d{4}\.\d{2}\.\d{2}$/;
const HS_8_DOTTED_4_4_RE = /^\d{4}\.\d{4}$/;
const HS_8_SPACED_RE = /^\d{4}\s\d{2}\s\d{2}$/;
const HS_8_BARE_RE = /^\d{8}$/;
const PREFIXED_HS_8_RE =
  /^(?:(?:m[aã]\s*(?:s[oố]\s*)?hs|hs\s*(?:code)?)\s*[:#-]?\s*)(\d{4}\.\d{2}\.\d{2}|\d{4}\.\d{4}|\d{4}\s\d{2}\s\d{2}|\d{8})$/i;

const ALLOWED_HTTPS_API_HOSTS = new Set(["api.dos.ai", "beta-api.dos.ai"]);
const ALLOWED_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const ALLOWED_GOV_APEX_HOSTS = new Set(["vbpl.vn", "quochoi.vn"]);

const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD_YM_RE = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TAX_CODE_RE = /^(?:\d{10}|\d{10}-\d{3}|\d{12})$/;
const PREFIXED_TAX_CODE_RE =
  /^(?:(?:m[aã]\s*s[oố]\s*thu[eế]|mst|cccd|cmnd|tax\s*(?:code|id))\s*[:#-]?\s*)(\d{10}(?:-\d{3})?|\d{12})$/i;

const TEMPLATE_ID_RE = /^(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}$/;
const CURATED_TEMPLATE_ID_RE = /^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DOCX_DOWNLOAD_PATH_RE =
  /^\/v1\/law\/templates\/curated:[a-z0-9]+(?:-[a-z0-9]+)*\/docx$/;
const CASE_LAW_SLUG_RE = /^[a-z0-9][a-z0-9-]{2,159}$/;
const CANONICAL_URI_RE = /^vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*$/;

const PRECEDENT_TEXT_RE =
  /^(?:[aáàảãạ]n\s+l[eệ]\s+(?:s[oố]\s+)?)?\d{1,3}\/\d{4}\/AL$/i;
const PRECEDENT_PREFIX_RE = /^(?:[aáàảãạ]n\s+l[eệ])(?=\s|$)/i;

const STATUTORY_NUMBER_RE =
  /\b\d{1,4}\/\d{4}\/(?:QH\d{1,2}|N[ĐD]-CP|TT-[A-ZĐ0-9-]{2,16}|TTLT-[A-ZĐ0-9-]{2,20}|Q[ĐD]-[A-ZĐ0-9-]{2,16}|NQ-[A-ZĐ0-9-]{2,16}|PL-[A-ZĐ0-9-]{2,16}|CT-[A-ZĐ0-9-]{2,16}|VBHN-[A-ZĐ0-9-]{2,16}|UBTVQH\d{1,2}|L-CTN)\b/i;

const STATUTORY_KEYWORD_PREFIX_RE =
  /^(?:(?:kho[aả]n\s+\d+[a-z]?\s+)?(?:[đd]i[eề]u\s+\d+[a-z]?\s+)?)?(?:b[oộ]\s+lu[aậ]t|lu[aậ]t|ngh[iị]\s+[đd][iị]nh|ngh[iị]\s+quy[eế]t|th[oô]ng\s+t[uư](?:\s+li[eê]n\s+t[iị]ch)?|quy[eế]t\s+[đd][iị]nh|ph[aá]p\s+l[eệ]nh|ch[iỉ]\s+th[iị]|hi[eế]n\s+ph[aá]p)(?=\s|$)/i;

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
  "adverse_bulletin_recorded",
  "tax_status_abnormal",
  "status_unverified",
  "issued_during_adverse_notice_window",
  "seller_status_abnormal_date_unknown",
  "seller_status_unverified",
  "verification_required_unapproved_rule",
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
  "issued_before_notice",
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
  "no_adverse_record",
  "no_notice_recorded_verify_directly",
  "no_adverse_notice_on_date",
]);

const ACTIVE_TAXPAYER_STATUSES = new Set(["active", "operating", "normal", "00"]);
const ADVERSE_TAX_STATUS_CODES = new Set(["01", "03", "04", "05", "06"]);
const ADVERSE_NOTICE_TYPES = new Set([
  "tax_high_risk_invoice",
  "tax_abandoned_address",
  "tax_status_03_ceased",
  "tax_invoice_suspension",
  "tax_debt_public",
  "tax_exit_ban",
  "bhxh_delinquent",
  "procurement_ban",
  "food_safety_violation",
  "securities_sanction",
  "ecommerce_violation",
]);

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
 * Validates a strict billing/compliance period string (`YYYY-MM`).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidPeriodYm(value) {
  return typeof value === "string" && PERIOD_YM_RE.test(value.trim());
}

/**
 * Validates a canonical RFC 4122 UUID string.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidUuid(value) {
  return typeof value === "string" && UUID_RE.test(value.trim());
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
 * Normalizes a 2-, 4-, 6-, or 8-digit Vietnam HS code (accepting optional `.` or ASCII space separators).
 * Returns the digit-only string or `null` if invalid.
 *
 * @param {unknown} raw
 * @returns {string | null}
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
  if (!HS_CODE_NORMALIZED_RE.test(digits)) {
    return null;
  }
  return digits;
}

/**
 * Returns `true` when `value` is a valid 2-, 4-, 6-, or 8-digit Vietnam HS code.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidHsCode(value) {
  return normalizeHsCodeInput(value) !== null;
}

/**
 * Returns `true` when `value` is a valid 2-digit HS chapter (`00`..`99`).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidHsChapter(value) {
  if (typeof value !== "string") {
    return false;
  }
  return HS_CHAPTER_RE.test(value.trim());
}

/**
 * Returns `true` when `value` is a supported Vietnam customs tariff/tax regime.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidHsTariffRegime(value) {
  return typeof value === "string" && HS_TARIFF_REGIME_SET.has(value);
}

/**
 * Returns `true` when `value` is a supported HS nomenclature level (2, 4, 6, or 8).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidHsCodeLevel(value) {
  return typeof value === "number" && HS_CODE_LEVEL_SET.has(value);
}

/**
 * Returns `true` when `value` is a supported CIF valuation currency (`VND` or `USD`).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidHsTariffCurrency(value) {
  return typeof value === "string" && HS_TARIFF_CURRENCY_SET.has(value);
}

/**
 * Formats a normalized 2/4/6/8-digit HS code for display (e.g. `84713020` -> `8471.30.20`).
 *
 * @param {unknown} raw
 * @returns {string}
 */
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

function isCompactIsoCalendarDate(digits8) {
  if (!/^(?:19|20|21)\d{6}$/.test(digits8)) {
    return false;
  }
  return isValidIsoDate(`${digits8.slice(0, 4)}-${digits8.slice(4, 6)}-${digits8.slice(6, 8)}`);
}

/**
 * Detects an 8-digit Vietnam HS code from highlighted text (e.g. `0101.21.00`,
 * `8471.30.20`, `84713020`, `HS 8471.30.20`, `Mã HS: 01012100`).
 * Strictly rejects 10-digit MST, 10-3 branch MST, 12-digit CCCD, and unprefixed YYYYMMDD dates.
 *
 * @param {unknown} rawText
 * @returns {string | null} Normalized 8-digit HS code or `null`.
 */
export function detectHsCode8(rawText) {
  if (typeof rawText !== "string") {
    return null;
  }
  const normalized = rawText.trim().replace(/\s+/g, " ");
  if (!normalized || isValidTaxCode(normalized) || PREFIXED_TAX_CODE_RE.test(normalized)) {
    return null;
  }
  const prefixed = PREFIXED_HS_8_RE.exec(normalized);
  if (prefixed) {
    return prefixed[1].replace(/[. ]+/g, "");
  }
  if (
    HS_8_DOTTED_RE.test(normalized) ||
    HS_8_DOTTED_4_4_RE.test(normalized) ||
    HS_8_SPACED_RE.test(normalized) ||
    HS_8_BARE_RE.test(normalized)
  ) {
    const digits = normalized.replace(/[. ]+/g, "");
    if (isCompactIsoCalendarDate(digits)) {
      return null;
    }
    return digits;
  }
  return null;
}

/**
 * Returns `true` when `value` is a supported DVCQG administrative procedure level.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidProcedureLevel(value) {
  return typeof value === "string" && PROCEDURE_LEVEL_SET.has(value);
}

/**
 * Validates a DVCQG procedure code (e.g. `2.002057`, `2.002043.H26`) or canonical slug
 * (`1..200` ASCII alphanumeric/dot/underscore/hyphen characters, rejecting `..`, slashes,
 * whitespace, and ASCII control characters).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidProcedureCodeOrSlug(value) {
  if (typeof value !== "string" || /[\u0000-\u001F\u007F]/.test(value)) {
    return false;
  }
  const trimmed = value.trim();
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

/**
 * Detects a DVCQG administrative procedure code from highlighted text (e.g. `2.002057`,
 * `1.004628`, `2.002043.H26`, `TTHC 2.002057`, `Mã TTHC: 1.004628`).
 * Strictly rejects 8-digit HS codes, 10-digit MST, 10-3 branch MST, 12-digit CCCD,
 * ordinary decimals (e.g. `3.14159`, `3.141592`, `25.400`), and software versions (`1.2.3`).
 *
 * @param {unknown} rawText
 * @returns {string | null} Normalized uppercase DVCQG procedure code or `null`.
 */
export function detectProcedureCode(rawText) {
  if (typeof rawText !== "string") {
    return null;
  }
  const normalized = rawText.trim().replace(/\s+/g, " ");
  if (
    !normalized ||
    isValidTaxCode(normalized) ||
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

/**
 * Returns `true` when `rawText` is a canonical DVCQG procedure slug
 * (e.g. `2-002043-dang-ky-thanh-lap-cong-ty-co-phan`).
 *
 * @param {unknown} rawText
 * @returns {boolean}
 */
export function isProcedureSlug(rawText) {
  if (typeof rawText !== "string") {
    return false;
  }
  const trimmed = rawText.trim();
  return trimmed.length <= 200 && PROCEDURE_SLUG_RE.test(trimmed);
}

/**
 * Validates and sanitizes an official DVCQG procedure source URL.
 * Strictly requires `https://dichvucong.gov.vn/...` with default port, no userinfo,
 * no control characters or whitespace, and length <= 2048.
 *
 * @param {unknown} url
 * @returns {string | null}
 */
export function sanitizeDvcqgSourceUrl(url) {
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
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== OFFICIAL_DVCQG_HOST ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.port !== "" && parsed.port !== "443")
  ) {
    return null;
  }
  return parsed.href.startsWith(DVCQG_SOURCE_URL_PREFIX) ? parsed.href : null;
}

/**
 * Returns `true` when `url` is strictly hosted on `https://dichvucong.gov.vn/`.
 *
 * @param {unknown} url
 * @returns {boolean}
 */
export function isOfficialDvcqgUrl(url) {
  return sanitizeDvcqgSourceUrl(url) !== null;
}

/**
 * Summarizes point-in-time legal-basis drift alerts on a procedure detail or summary payload.
 *
 * @param {unknown} payload
 * @returns {{ hasDriftAlert: boolean, driftedBases: object[], highestSeverity: string | null }}
 */
export function summarizeProcedureDrift(payload) {
  if (!payload || typeof payload !== "object") {
    return { hasDriftAlert: false, driftedBases: [], highestSeverity: null };
  }
  const bases = Array.isArray(payload.legal_bases) ? payload.legal_bases : [];
  const driftedBases = bases.filter(
    (lb) =>
      lb &&
      typeof lb === "object" &&
      (lb.drift_alert === true ||
        Boolean(lb.drift_severity) ||
        lb.is_partially_repealed === true ||
        lb.effectiveness_status === "expired")
  );
  const hasDriftAlert = payload.has_drift_alert === true || driftedBases.length > 0;
  let highestSeverity = null;
  for (const sev of PROCEDURE_DRIFT_SEVERITIES) {
    if (driftedBases.some((lb) => lb.drift_severity === sev)) {
      highestSeverity = sev;
      break;
    }
  }
  if (!highestSeverity && driftedBases.length > 0) {
    if (driftedBases.some((lb) => lb.effectiveness_status === "expired")) {
      highestSeverity = "expired";
    } else if (driftedBases.some((lb) => lb.is_partially_repealed === true)) {
      highestSeverity = "partially_repealed";
    }
  }
  return { hasDriftAlert, driftedBases, highestSeverity };
}

/**
 * Validates a Curated Contract Template ID (`curated:<slug>`, trimmed length 9..128).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidCuratedTemplateId(value) {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.length < 9 || trimmed.length > 128) {
    return false;
  }
  return CURATED_TEMPLATE_ID_RE.test(trimmed);
}

/**
 * Validates a canonical DOS Legal template ID (`proc:...` / `app:...`, 5..200 chars,
 * or `curated:<slug>`, 9..128 chars).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidTemplateId(value) {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.startsWith("curated:")) {
    return isValidCuratedTemplateId(trimmed);
  }
  if (trimmed.length < 5 || trimmed.length > 200) {
    return false;
  }
  return TEMPLATE_ID_RE.test(trimmed);
}

/**
 * Validates a relative `.docx` download path for a curated contract template
 * (`/v1/law/templates/curated:<slug>/docx`, max 160 chars).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidDocxDownloadPath(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 160) {
    return false;
  }
  if (!DOCX_DOWNLOAD_PATH_RE.test(value)) {
    return false;
  }
  const innerId = value.slice("/v1/law/templates/".length, -"/docx".length);
  return isValidCuratedTemplateId(innerId);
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
  let candidate;
  if (rawUrl === undefined || rawUrl === null) {
    candidate = DEFAULT_API_BASE_URL;
  } else if (typeof rawUrl === "string") {
    candidate = rawUrl.trim().length > 0 ? rawUrl.trim() : DEFAULT_API_BASE_URL;
  } else {
    throw new Error("Disallowed DOS Law API baseUrl: expected a URL string.");
  }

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

  const norm = (value) =>
    typeof value === "string" ? value.trim().toLowerCase() : "";

  const nestedSummary =
    riskPayload.business_risk_summary &&
    typeof riskPayload.business_risk_summary === "object" &&
    !Array.isArray(riskPayload.business_risk_summary)
      ? riskPayload.business_risk_summary
      : null;

  const statusFields = [
    ["overall_status", norm(riskPayload.overall_status)],
    ["risk_level", norm(riskPayload.risk_level)],
    ["temporal_verdict", norm(riskPayload.temporal_verdict)],
    ["status", norm(riskPayload.status)],
    ["business_risk_summary.overall_status", norm(nestedSummary?.overall_status)],
  ].filter(([, val]) => val.length > 0);

  const taxpayerStatuses = [
    norm(riskPayload.entity_profile?.taxpayer_status),
    norm(riskPayload.taxpayer_status),
    norm(nestedSummary?.entity_profile?.taxpayer_status),
  ].filter((val) => val.length > 0);

  const taxStatusCodes = [
    typeof riskPayload.entity_profile?.tax_status_code === "string"
      ? riskPayload.entity_profile.tax_status_code.trim()
      : "",
    typeof riskPayload.tax_status_code === "string"
      ? riskPayload.tax_status_code.trim()
      : "",
    typeof nestedSummary?.entity_profile?.tax_status_code === "string"
      ? nestedSummary.entity_profile.tax_status_code.trim()
      : "",
  ].filter((val) => val.length > 0);

  const confirmedSignals = [
    ...(Array.isArray(riskPayload.confirmed_signals)
      ? riskPayload.confirmed_signals
      : []),
    ...(Array.isArray(riskPayload.adverse_signals)
      ? riskPayload.adverse_signals
      : []),
    ...(Array.isArray(nestedSummary?.confirmed_signals)
      ? nestedSummary.confirmed_signals
      : []),
  ];

  const triggeringNotices = Array.isArray(riskPayload.triggering_notices)
    ? riskPayload.triggering_notices
    : [];
  const warnings = Array.isArray(riskPayload.warnings) ? riskPayload.warnings : [];

  const primaryStatus = statusFields[0]?.[1] ?? taxpayerStatuses[0] ?? "unknown";

  // 1. REFUSE check across all status fields & taxpayer statuses
  const refuseReasons = [];
  for (const [field, val] of statusFields) {
    if (REFUSE_STATUSES.has(val)) {
      refuseReasons.push(`Refused due to ${field}="${val}".`);
    }
  }
  for (const val of taxpayerStatuses) {
    if (REFUSE_STATUSES.has(val)) {
      refuseReasons.push(`Refused due to taxpayer_status="${val}".`);
    }
  }
  if (refuseReasons.length > 0) {
    return {
      decision: "REFUSE",
      status: primaryStatus,
      reasons: refuseReasons,
    };
  }

  // 2. HOLD check (fail-closed on any adverse, degraded, unapproved-rule, or active adverse signal)
  const holdReasons = [];
  for (const [field, val] of statusFields) {
    if (HOLD_STATUSES.has(val)) {
      holdReasons.push(`Field ${field} is "${val}".`);
    }
  }
  for (const val of taxpayerStatuses) {
    if (HOLD_STATUSES.has(val)) {
      holdReasons.push(`Taxpayer status is "${val}".`);
    }
  }
  for (const code of taxStatusCodes) {
    if (ADVERSE_TAX_STATUS_CODES.has(code)) {
      holdReasons.push(`Adverse tax registration status code "${code}".`);
    }
  }
  if (
    riskPayload.entity_profile?.degraded === true ||
    nestedSummary?.entity_profile?.degraded === true
  ) {
    holdReasons.push("Entity profile lookup is degraded/stale (fail-closed).");
  }
  if (riskPayload.applicable_regime?.gate4_approved === false) {
    holdReasons.push("Applicable statutory regime lacks Gate 4 approval (fail-closed).");
  }
  if (triggeringNotices.length > 0) {
    holdReasons.push(
      `Detected ${triggeringNotices.length} triggering adverse notice(s).`
    );
  }

  const highOrActiveAdverseSignals = confirmedSignals.filter((sig) => {
    if (!sig || typeof sig !== "object") return true;
    const sev = norm(sig.severity);
    if (sev === "high" || sev === "critical" || sev === "adverse") return true;
    const noticeType = norm(sig.notice_type);
    if (sig.is_active === true) return true;
    if (noticeType && ADVERSE_NOTICE_TYPES.has(noticeType) && sig.is_active !== false) {
      return true;
    }
    return false;
  });
  if (highOrActiveAdverseSignals.length > 0) {
    holdReasons.push(
      `Detected ${highOrActiveAdverseSignals.length} active or high/critical adverse signal(s).`
    );
  }

  if (holdReasons.length > 0) {
    return {
      decision: "HOLD",
      status: primaryStatus,
      reasons: holdReasons,
    };
  }

  // 3. Fail-closed check: any unrecognized status field cannot be downgraded to WARN/ALLOW
  const unrecognizedFields = statusFields.filter(
    ([, val]) => !ALLOW_STATUSES.has(val) && !WARN_STATUSES.has(val)
  );
  if (unrecognizedFields.length > 0) {
    return {
      decision: "HOLD",
      status: unrecognizedFields[0][1],
      reasons: unrecognizedFields.map(
        ([field, val]) =>
          `Unrecognized or unverified ${field}="${val}" (fail-closed).`
      ),
    };
  }

  // 4. WARN check
  const warnReasons = [];
  for (const [field, val] of statusFields) {
    if (WARN_STATUSES.has(val)) {
      warnReasons.push(`Field ${field} is "${val}".`);
    }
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
      status: primaryStatus,
      reasons: warnReasons,
    };
  }

  // 5. ALLOW only when at least one status field exists, EVERY status field is in ALLOW_STATUSES,
  //    and taxpayer status / code (if present) are explicitly active / "00".
  const allTaxpayerActive =
    taxpayerStatuses.every((val) => ACTIVE_TAXPAYER_STATUSES.has(val)) &&
    taxStatusCodes.every((code) => code === "00");

  if (
    statusFields.length > 0 &&
    statusFields.every(([, val]) => ALLOW_STATUSES.has(val)) &&
    allTaxpayerActive
  ) {
    return {
      decision: "ALLOW",
      status: primaryStatus,
      reasons: ["Explicitly verified low/active risk status with no adverse signals."],
    };
  }

  return {
    decision: "HOLD",
    status: primaryStatus,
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
 * 1. `"template_id"`   - `proc:...`, `app:...`, or `curated:<slug>` canonical template ID
 * 2. `"canonical_uri"` - `vn/{doc_type}/{year}/{slug}(/...)` ELI/AKN URI
 * 3. `"mst"`           - 10-digit MST, 10-3 branch MST, or 12-digit CCCD
 * 4. `"hs_code"`       - 8-digit Vietnam HS code (`0101.21.00`, `8471.30.20`, `84713020`, `Mã HS: ...`)
 * 5. `"precedent"`     - Supreme People's Court precedent (`Án lệ số 01/2016/AL` or `an-le-...`)
 * 6. `"citation"`      - Vietnamese statutory citation (`Nghị định 123/2020/NĐ-CP`, `Điều 10 Bộ luật Lao động 2019`, etc.)
 * 7. `"keyword"`       - General legal keyword fallback
 *
 * @param {unknown} rawText
 * @returns {{ intent: "template_id" | "canonical_uri" | "mst" | "hs_code" | "precedent" | "citation" | "keyword", normalized: string, raw: string }}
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

  // 4. 8-digit Vietnam HS Code (strictly non-overlapping with 10-digit MST / 12-digit CCCD)
  const hsCode8 = detectHsCode8(normalized);
  if (hsCode8) {
    return { intent: "hs_code", normalized: hsCode8, raw };
  }

  // 5. DVCQG Administrative Procedure Code (TTHC, e.g. 2.002057, 1.004628, 2.002043.H26) or slug
  const procCode = detectProcedureCode(normalized);
  if (procCode) {
    return { intent: "procedure", normalized: procCode, raw };
  }
  if (isProcedureSlug(lower)) {
    return { intent: "procedure", normalized: lower, raw };
  }

  // 6. Supreme People's Court Precedent (Án lệ TANDTC)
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
