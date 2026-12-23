/**
 * Zero-dependency MISA AMIS / meInvoice & Bravo 8R3 ERP webhook and batch adapter
 * for DOS Legal Core canonical REST APIs (https://api.dos.ai/v1/law).
 *
 * Canonical endpoints used:
 *   - POST /v1/law/risk/invoice-check
 *   - POST /v1/law/risk/lookup
 *   - POST /v1/law/compliance/impact
 *   - GET  /v1/law/case-law
 *   - GET  /v1/law/catalog
 *   - GET  /v1/law/hs-codes
 *   - GET  /v1/law/hs-codes/{code}
 *   - POST /v1/law/hs-codes/calculate
 *   - GET  /v1/law/procedures
 *   - GET  /v1/law/procedures/{codeOrSlug}
 */

import crypto from "node:crypto";
import http from "node:http";
import net from "node:net";

export const DEFAULT_API_BASE_URL = "https://api.dos.ai/v1/law";
export const DEFAULT_REPLAY_TOLERANCE_SECONDS = 300;
export const DEFAULT_TIMEOUT_MS = 10_000;
export const MIN_SECRET_LENGTH = 16;
export const CANONICAL_CASE_LAW_ORIGIN = "https://anle.toaan.gov.vn/";
export const CATALOG_QUERY_MAX_LENGTH = 160;
export const CATALOG_DEGRADED_WARNING =
  "Cảnh báo chế độ suy giảm (Degraded mode): Danh mục pháp luật đang trả về kết quả tạm thời/một phần (partial/fallback results). Phản hồi này không được lưu cache (Cache-Control: no-store); vui lòng thử lại sau hoặc đối chiếu trực tiếp trên nguồn chính thức.";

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
export const HS_QUERY_MAX_LENGTH = 200;
export const HS_MAX_CIF_VALUE = 1e15;
export const HS_MAX_EXCHANGE_RATE_VND = 1e9;
export const HS_NON_ADVICE_DISCLAIMER_EN =
  "Not legal advice, not tax advice, and not professional advice. Verify HS classification, FTA Rules of Origin (C/O), and customs valuation with Vietnam Customs or a licensed customs broker before filing.";
export const HS_NON_ADVICE_DISCLAIMER_VI =
  "Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Vui lòng đối chiếu phân loại mã HS, quy tắc xuất xứ FTA (C/O) và trị giá hải quan với cơ quan Hải quan Việt Nam hoặc đại lý hải quan có giấy phép trước khi khai báo.";
export const HS_NON_ADVICE_DISCLAIMER = Object.freeze({
  en: HS_NON_ADVICE_DISCLAIMER_EN,
  vi: HS_NON_ADVICE_DISCLAIMER_VI,
});

export const CANONICAL_DVCQG_ORIGIN = "https://dichvucong.gov.vn/";
export const PROCEDURE_LEVELS = Object.freeze(["ministry", "province", "ward"]);
export const PROCEDURE_DRIFT_SEVERITIES = Object.freeze([
  "expired",
  "partially_repealed",
  "amended",
  "not_yet_effective",
]);
export const PROCEDURE_DRIFT_SEVERITY_LABELS = Object.freeze({
  expired: "HẾT HIỆU LỰC (expired)",
  partially_repealed: "BÃI BỎ MỘT PHẦN (partially_repealed)",
  amended: "ĐÃ SỬA ĐỔI / BỔ SUNG (amended)",
  not_yet_effective: "CHƯA CÓ HIỆU LỰC (not_yet_effective)",
});
export const PROCEDURE_QUERY_MAX_LENGTH = 200;
export const PROCEDURE_AGENCY_CODE_MAX_LENGTH = 64;
export const PROCEDURE_CATEGORY_MAX_LENGTH = 200;
export const PROCEDURE_CODE_OR_SLUG_MAX_LENGTH = 200;
export const PROCEDURE_NON_ADVICE_DISCLAIMER_EN =
  "Not legal advice and not professional advice. Administrative procedure (TTHC) requirements, statutory fees, and legal-basis drift alerts are informational only; verify current filings directly on https://dichvucong.gov.vn/ or with the competent authority.";
export const PROCEDURE_NON_ADVICE_DISCLAIMER_VI =
  "Không phải tư vấn pháp lý hay tư vấn chuyên môn. Thông tin thủ tục hành chính (TTHC), phí/lệ phí và cảnh báo lệch căn cứ pháp lý chỉ mang tính tham khảo; vui lòng đối chiếu trực tiếp trên Cổng Dịch vụ công Quốc gia (https://dichvucong.gov.vn/) hoặc cơ quan có thẩm quyền trước khi nộp hồ sơ.";
export const PROCEDURE_NON_ADVICE_DISCLAIMER = Object.freeze({
  en: PROCEDURE_NON_ADVICE_DISCLAIMER_EN,
  vi: PROCEDURE_NON_ADVICE_DISCLAIMER_VI,
});

const PROCEDURE_LEVEL_SET = new Set(PROCEDURE_LEVELS);
const PROCEDURE_DRIFT_SEVERITY_SET = new Set(PROCEDURE_DRIFT_SEVERITIES);
const PROCEDURE_CODE_OR_SLUG_RE = /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;

const HS_TARIFF_REGIME_SET = new Set(HS_TARIFF_REGIMES);
const HS_CODE_LEVEL_SET = new Set(HS_CODE_LEVELS);
const HS_TARIFF_CURRENCY_SET = new Set(HS_TARIFF_CURRENCIES);
const HS_CODE_RAW_ALLOWED_RE = /^[0-9. ]+$/;
const HS_CODE_NORMALIZED_RE = /^(?:\d{2}|\d{4}|\d{6}|\d{8})$/;
const HS_CHAPTER_RE = /^\d{2}$/;
const ASCII_CONTROL_RE = /[\x00-\x1f\x7f]/;
const MAX_HS_HTTP_BODY_BYTES = 64 * 1024;

const TAX_CODE_PATTERN = /^(?:\d{10}|\d{10}-\d{3}|\d{12})$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;
const V1_SIG_PATTERN = /^v1=[0-9a-f]{64}$/;
const HEX_64_PATTERN = /^[0-9a-f]{64}$/i;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const VN_DATE_PATTERN = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

const PLACEHOLDER_SECRET_MARKERS = [
  "changeme",
  "change-me",
  "change_me",
  "replace-me",
  "replace_me",
  "replaceme",
  "placeholder",
  "your-secret",
  "your_secret",
  "example",
  "dummy",
  "sample-secret",
  "sample_secret",
  "default-secret",
  "default_secret",
  "test-secret",
  "test_secret",
  "secret123",
  "password",
];

const SENSITIVE_KEY_PATTERN =
  /^(?:api[-_]?key|authorization|secret|webhook[-_]?secret|signing[-_]?secret|token|access[-_]?token|password|x-dos-legal-signature|x-misa-signature|x-bravo-signature|x-erp-signature)$/i;

const TAX_ACCOUNTING_DOMAINS = new Set([
  "tax",
  "accounting",
  "einvoice",
  "e-invoices",
  "enterprise",
  "commerce",
]);

const VALID_CASE_LAW_STATUSES = new Set(["active", "superseded", "revoked"]);
const VBHN_DOC_TYPES = new Set(["vbhn", "consolidated"]);
const VBHN_NUMBER_PATTERN = /\bVBHN\b/i;

const ADVERSE_OVERALL_STATUSES = new Set([
  "tax_status_abnormal",
  "status_unverified",
  "adverse_bulletin_recorded",
  "not_found",
]);

// ---------------------------------------------------------------------------
// Secret validation & redaction
// ---------------------------------------------------------------------------

/**
 * Validate that a webhook signing secret is non-empty, at least 16 chars,
 * and not a placeholder or trivial repeated-character value.
 */
export function assertStrongSecret(secret, label = "Signing secret") {
  if (typeof secret !== "string") {
    throw new Error(`${label} is required and must be a string.`);
  }
  const trimmed = secret.trim();
  if (trimmed.length < MIN_SECRET_LENGTH) {
    throw new Error(`${label} must be at least ${MIN_SECRET_LENGTH} characters.`);
  }
  if (trimmed.startsWith("<") && trimmed.endsWith(">")) {
    throw new Error(`${label} must not be a placeholder value.`);
  }
  const lower = trimmed.toLowerCase();
  for (const marker of PLACEHOLDER_SECRET_MARKERS) {
    if (lower.includes(marker)) {
      throw new Error(`${label} must not contain placeholder marker "${marker}".`);
    }
  }
  // Reject trivial single-character or two-character repeated secrets.
  if (new Set(trimmed).size <= 2) {
    throw new Error(`${label} has insufficient entropy.`);
  }
  return trimmed;
}

/**
 * Redact API keys, Bearer tokens, and HMAC signatures from strings, errors,
 * or nested plain objects before logging or returning diagnostics.
 */
export function redactSecrets(input, seen = new WeakSet()) {
  if (typeof input === "string") {
    return input
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}\b/gi, "Bearer [REDACTED]")
      .replace(/\bdos_(?:sk|pk|whsec)_[A-Za-z0-9_-]{4,}\b/g, "[REDACTED_DOS_KEY]")
      .replace(/\bv1=[0-9a-fA-F]{32,}\b/g, "v1=[REDACTED_SIG]")
      .replace(/\bsha256=[0-9a-fA-F]{32,}\b/gi, "sha256=[REDACTED_SIG]");
  }
  if (input === null || input === undefined || typeof input !== "object") {
    return input;
  }
  if (seen.has(input)) {
    return "[Circular]";
  }
  seen.add(input);

  if (input instanceof Error) {
    return {
      name: input.name,
      message: redactSecrets(input.message, seen),
    };
  }
  if (Array.isArray(input)) {
    return input.map((item) => redactSecrets(item, seen));
  }

  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = "[REDACTED]";
    } else {
      out[key] = redactSecrets(value, seen);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Strict HTTPS / loopback SSRF guard
// ---------------------------------------------------------------------------

function isPrivateOrBlockedIpv4(ip) {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918
  if (a === 192 && b === 168) return true; // RFC 1918
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isPrivateOrBlockedIpv6(rawIp) {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, "");
  if (ip === "::1" || ip === "::") return true;
  if (ip.startsWith("fc") || ip.startsWith("fd")) return true; // ULA fc00::/7
  if (/^fe[89ab]/.test(ip)) return true; // Link-local fe80::/10
  if (ip.startsWith("ff")) return true; // Multicast ff00::/8
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice(7);
    if (net.isIP(mapped) === 4) {
      return isPrivateOrBlockedIpv4(mapped);
    }
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrBlockedIpv4(dotted);
    }
    return true; // Fail closed on unrecognized IPv4-mapped IPv6 forms
  }
  return false;
}

function isLoopbackHost(hostname) {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "[::1]" || lower === "::1";
}

/**
 * Validate an outbound API base URL against SSRF rules.
 *
 * - Production default: HTTPS only, blocking loopback, RFC 1918, link-local,
 *   cloud metadata, and internal hostnames.
 * - Local testing opt-in (`allowLoopbackHttp: true`): permits `http://127.0.0.1`,
 *   `http://localhost`, and `http://[::1]` ONLY; still blocks all non-loopback
 *   HTTP and all private/metadata IPs.
 */
export function validateApiBaseUrl(rawUrl, options = {}) {
  const { allowLoopbackHttp = false } = options;
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new Error("API base URL is required.");
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("API base URL is not a valid URL.");
  }

  if (parsed.username || parsed.password) {
    throw new Error("API base URL must not contain embedded credentials.");
  }
  if (parsed.search || parsed.hash) {
    throw new Error("API base URL must not include query parameters or fragments.");
  }

  const hostname = parsed.hostname.toLowerCase();
  const bareHost = hostname.replace(/^\[|\]$/g, "");
  const loopback = isLoopbackHost(hostname);

  if (parsed.protocol === "http:") {
    if (!allowLoopbackHttp || !loopback) {
      throw new Error("SSRF guard: plain HTTP is only allowed for loopback hosts when explicitly enabled.");
    }
  } else if (parsed.protocol !== "https:") {
    throw new Error(`SSRF guard: unsupported protocol "${parsed.protocol}".`);
  }

  if (!loopback) {
    if (
      bareHost === "metadata.google.internal" ||
      bareHost.endsWith(".internal") ||
      bareHost.endsWith(".local") ||
      bareHost.endsWith(".localhost")
    ) {
      throw new Error(`SSRF guard: blocked internal hostname "${hostname}".`);
    }
    const ipVersion = net.isIP(bareHost);
    if (ipVersion === 4 && isPrivateOrBlockedIpv4(bareHost)) {
      throw new Error(`SSRF guard: blocked private or reserved IPv4 address "${bareHost}".`);
    }
    if (ipVersion === 6 && isPrivateOrBlockedIpv6(bareHost)) {
      throw new Error(`SSRF guard: blocked private or reserved IPv6 address "${bareHost}".`);
    }
  } else if (parsed.protocol === "https:" && !allowLoopbackHttp) {
    throw new Error("SSRF guard: loopback targets require explicit allowLoopbackHttp opt-in.");
  }

  // Strip trailing slash for deterministic path joining.
  return parsed.toString().replace(/\/+$/, "");
}

// ---------------------------------------------------------------------------
// Tax code, date, and ERP payload normalizers (MISA AMIS/meInvoice & Bravo 8R3)
// ---------------------------------------------------------------------------

/**
 * Normalize and validate Vietnamese MST / branch MST / 12-digit CCCD HKD tax code.
 */
export function normalizeTaxCode(raw) {
  if (typeof raw !== "string" && typeof raw !== "number") {
    return { valid: false, reason: "MISSING_TAX_CODE", tax_code: null };
  }
  const cleaned = String(raw).trim().replace(/\s+/g, "");
  if (!TAX_CODE_PATTERN.test(cleaned)) {
    return { valid: false, reason: "INVALID_TAX_CODE_FORMAT", tax_code: null };
  }
  return { valid: true, reason: null, tax_code: cleaned };
}

function isValidCalendarDate(year, month, day) {
  if (year < 1945 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

const ISO_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?$/i;

/**
 * Normalize ISO YYYY-MM-DD, ISO-8601 timestamp (converted to Asia/Ho_Chi_Minh UTC+7
 * when a Z or numeric offset is present), or Vietnamese DD/MM/YYYY date into
 * canonical YYYY-MM-DD format.
 */
export function normalizeIsoDate(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const isoMatch = ISO_DATE_PATTERN.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    return isValidCalendarDate(year, month, day) ? trimmed : null;
  }

  const tsMatch = ISO_TIMESTAMP_PATTERN.exec(trimmed);
  if (tsMatch) {
    const year = Number(tsMatch[1]);
    const month = Number(tsMatch[2]);
    const day = Number(tsMatch[3]);
    if (!isValidCalendarDate(year, month, day)) return null;
    const tz = tsMatch[7];
    if (tz) {
      const parsedMs = Date.parse(trimmed);
      if (!Number.isFinite(parsedMs)) return null;
      // Convert UTC epoch to Vietnam local date (Asia/Ho_Chi_Minh, fixed UTC+7)
      const vnDate = new Date(parsedMs + 7 * 60 * 60 * 1000);
      return `${String(vnDate.getUTCFullYear()).padStart(4, "0")}-${String(vnDate.getUTCMonth() + 1).padStart(2, "0")}-${String(vnDate.getUTCDate()).padStart(2, "0")}`;
    }
    return `${tsMatch[1]}-${tsMatch[2]}-${tsMatch[3]}`;
  }

  const vnMatch = VN_DATE_PATTERN.exec(trimmed);
  if (vnMatch) {
    const day = Number(vnMatch[1]);
    const month = Number(vnMatch[2]);
    const year = Number(vnMatch[3]);
    if (!isValidCalendarDate(year, month, day)) return null;
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  return null;
}

/**
 * Map MISA / Bravo invoice type indicators to canonical OpenAPI InvoiceType enum.
 */
export function normalizeInvoiceType(raw) {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const key = String(raw).trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (
    key === "vat_einvoice" ||
    key === "1" ||
    key === "01gtkt" ||
    key === "gtgt" ||
    key === "vat" ||
    key === "hoa_don_gtgt"
  ) {
    return "vat_einvoice";
  }
  if (
    key === "sales_einvoice" ||
    key === "2" ||
    key === "02gttt" ||
    key === "sales" ||
    key === "ban_hang" ||
    key === "hoa_don_ban_hang"
  ) {
    return "sales_einvoice";
  }
  if (
    key === "pos_cash_register" ||
    key === "m" ||
    key === "pos" ||
    key === "may_tinh_tien" ||
    key === "cash_register"
  ) {
    return "pos_cash_register";
  }
  return undefined;
}

function normalizeNonNegativeAmount(raw) {
  if (raw === undefined || raw === null || raw === "") return { valid: true, value: undefined };
  const num = typeof raw === "number" ? raw : Number(String(raw).replace(/,/g, "").trim());
  if (!Number.isFinite(num) || num < 0) {
    return { valid: false, value: undefined };
  }
  return { valid: true, value: num };
}

function buildCanonicalErpNormalization({
  erp,
  rawTaxCode,
  rawInvDate,
  rawInvNo,
  rawInvSeries,
  rawTotalAmount,
  rawSameDayTotal,
  rawInvoiceType,
  includeIndustries,
  includeFuzzyMatches,
  forceRefresh,
}) {
  const errors = [];
  const taxResult = normalizeTaxCode(rawTaxCode);
  if (!taxResult.valid) {
    errors.push(taxResult.reason);
  }

  const isPresent = (v) => v !== undefined && v !== null && String(v).trim() !== "";
  const hasInvoiceDate = isPresent(rawInvDate);
  const hasOtherInvoiceField =
    isPresent(rawInvNo) ||
    isPresent(rawInvSeries) ||
    isPresent(rawTotalAmount) ||
    isPresent(rawSameDayTotal) ||
    isPresent(rawInvoiceType);
  const isInvoiceRecord = hasInvoiceDate || hasOtherInvoiceField;

  const invoiceDate = hasInvoiceDate ? normalizeIsoDate(String(rawInvDate)) : null;
  if (hasInvoiceDate && !invoiceDate) {
    errors.push("INVALID_INVOICE_DATE");
  } else if (hasOtherInvoiceField && !hasInvoiceDate) {
    errors.push("MISSING_INVOICE_DATE");
  }

  const amountResult = normalizeNonNegativeAmount(rawTotalAmount);
  if (!amountResult.valid) {
    errors.push("INVALID_INVOICE_AMOUNT");
  }

  const sameDayResult = normalizeNonNegativeAmount(rawSameDayTotal);
  if (!sameDayResult.valid) {
    errors.push("INVALID_SAME_DAY_TOTAL");
  }

  const invoiceType = normalizeInvoiceType(rawInvoiceType);
  if (rawInvoiceType !== undefined && rawInvoiceType !== null && String(rawInvoiceType).trim() !== "" && !invoiceType) {
    errors.push("INVALID_INVOICE_TYPE");
  }

  const metadata = {
    erp,
    invoice_no: rawInvNo !== undefined && rawInvNo !== null ? String(rawInvNo).trim() || null : null,
    invoice_series: rawInvSeries !== undefined && rawInvSeries !== null ? String(rawInvSeries).trim() || null : null,
  };

  if (errors.length > 0) {
    return {
      erp,
      kind: isInvoiceRecord ? "invoice" : "vendor",
      valid: false,
      errors,
      metadata,
      invoiceCheckRequest: null,
      businessRiskRequest: null,
    };
  }

  if (isInvoiceRecord) {
    // Exact CheckInvoiceVendorRiskRequest (additionalProperties: false)
    const invoiceCheckRequest = {
      tax_code: taxResult.tax_code,
      invoice_date: invoiceDate,
    };
    if (amountResult.value !== undefined) {
      invoiceCheckRequest.invoice_amount_vnd = amountResult.value;
    }
    if (sameDayResult.value !== undefined) {
      invoiceCheckRequest.same_day_total_vnd = sameDayResult.value;
    }
    if (invoiceType !== undefined) {
      invoiceCheckRequest.invoice_type = invoiceType;
    }
    return {
      erp,
      kind: "invoice",
      valid: true,
      errors: [],
      metadata,
      invoiceCheckRequest,
      businessRiskRequest: null,
    };
  }

  // Exact CheckBusinessRiskRequest (additionalProperties: false)
  const businessRiskRequest = {
    tax_code: taxResult.tax_code,
  };
  if (typeof includeIndustries === "boolean") {
    businessRiskRequest.include_industries = includeIndustries;
  }
  if (typeof includeFuzzyMatches === "boolean") {
    businessRiskRequest.include_fuzzy_matches = includeFuzzyMatches;
  }
  if (typeof forceRefresh === "boolean") {
    businessRiskRequest.force_refresh = forceRefresh;
  }

  return {
    erp,
    kind: "vendor",
    valid: true,
    errors: [],
    metadata,
    invoiceCheckRequest: null,
    businessRiskRequest,
  };
}

/**
 * Normalize a MISA AMIS Accounting / meInvoice webhook or batch record
 * into an exact CheckInvoiceVendorRiskRequest or CheckBusinessRiskRequest.
 */
export function normalizeMisaPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      erp: "misa",
      kind: "vendor",
      valid: false,
      errors: ["INVALID_PAYLOAD"],
      metadata: { erp: "misa", invoice_no: null, invoice_series: null },
      invoiceCheckRequest: null,
      businessRiskRequest: null,
    };
  }

  return buildCanonicalErpNormalization({
    erp: "misa",
    rawTaxCode: payload.SellerTaxCode ?? payload.TaxCode,
    rawInvDate: payload.InvDate,
    rawInvNo: payload.InvNo,
    rawInvSeries: payload.InvSeries,
    rawTotalAmount: payload.TotalAmount,
    rawSameDayTotal: payload.SameDayTotalAmount,
    rawInvoiceType: payload.InvoiceType,
    includeIndustries: payload.IncludeIndustries,
    includeFuzzyMatches: payload.IncludeFuzzyMatches,
    forceRefresh: payload.ForceRefresh,
  });
}

/**
 * Normalize a Bravo 8R3 ERP webhook or batch record
 * into an exact CheckInvoiceVendorRiskRequest or CheckBusinessRiskRequest.
 */
export function normalizeBravoPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      erp: "bravo",
      kind: "vendor",
      valid: false,
      errors: ["INVALID_PAYLOAD"],
      metadata: { erp: "bravo", invoice_no: null, invoice_series: null },
      invoiceCheckRequest: null,
      businessRiskRequest: null,
    };
  }

  return buildCanonicalErpNormalization({
    erp: "bravo",
    rawTaxCode: payload.MaSoThue ?? payload.MaSoThueNCC,
    rawInvDate: payload.NgayHoaDon,
    rawInvNo: payload.SoHoaDon,
    rawInvSeries: payload.KyHieuHD,
    rawTotalAmount: payload.TongTienThanhToan,
    rawSameDayTotal: payload.TongTienTrongNgay,
    rawInvoiceType: payload.LoaiHoaDon,
    includeIndustries: payload.IncludeIndustries,
    includeFuzzyMatches: payload.IncludeFuzzyMatches,
    forceRefresh: payload.ForceRefresh,
  });
}

// ---------------------------------------------------------------------------
// Constant-time HMAC-SHA256 verification & replay/dedup cache
// ---------------------------------------------------------------------------

function extractSingleHeader(headers, targetName) {
  if (!headers || typeof headers !== "object") {
    return { found: false, duplicate: false, value: null };
  }
  const needle = targetName.toLowerCase();
  let matchedValue = null;
  let matchCount = 0;

  const entries =
    typeof headers.entries === "function" ? Array.from(headers.entries()) : Object.entries(headers);

  for (const [key, rawVal] of entries) {
    if (key.toLowerCase() !== needle) continue;
    if (Array.isArray(rawVal)) {
      if (rawVal.length === 0) continue;
      if (rawVal.length > 1) {
        return { found: true, duplicate: true, value: null };
      }
      matchedValue = String(rawVal[0]);
      matchCount += 1;
    } else if (rawVal !== undefined && rawVal !== null) {
      const str = String(rawVal);
      if (str.includes(",")) {
        return { found: true, duplicate: true, value: null };
      }
      matchedValue = str;
      matchCount += 1;
    }
  }

  if (matchCount > 1) {
    return { found: true, duplicate: true, value: null };
  }
  if (matchCount === 0 || matchedValue === null || matchedValue.trim() === "") {
    return { found: false, duplicate: false, value: null };
  }
  return { found: true, duplicate: false, value: matchedValue.trim() };
}

function constantTimeEqualStrings(a, b) {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Bounded TTL cache for DOS Legal Watch X-DOS-Legal-Delivery-Id deduplication.
 */
export class DeliveryReplayCache {
  constructor({ ttlMs = 15 * 60 * 1000, maxEntries = 10_000 } = {}) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.entries = new Map();
  }

  prune(nowMs = Date.now()) {
    for (const [id, expiresAt] of this.entries.entries()) {
      if (expiresAt <= nowMs) {
        this.entries.delete(id);
      }
    }
  }

  has(deliveryId, nowMs = Date.now()) {
    this.prune(nowMs);
    const expiresAt = this.entries.get(deliveryId);
    return expiresAt !== undefined && expiresAt > nowMs;
  }

  record(deliveryId, nowMs = Date.now()) {
    this.prune(nowMs);
    if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(deliveryId, nowMs + this.ttlMs);
  }
}

/**
 * Compute HMAC-SHA256 signature for an inbound ERP webhook payload.
 */
export function signErpWebhookPayload(secret, rawBody, prefix = "sha256=") {
  const validSecret = assertStrongSecret(secret, "ERP webhook secret");
  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), "utf8");
  const hex = crypto.createHmac("sha256", validSecret).update(bodyBuf).digest("hex");
  return `${prefix}${hex}`;
}

/**
 * Verify inbound MISA / Bravo ERP webhook HMAC-SHA256 signature in constant time.
 * Rejects missing, short (< 16 chars), or placeholder secrets.
 */
export function verifyErpWebhookSignature({
  secret,
  rawBody,
  headers,
  headerNames = ["x-erp-signature", "x-misa-signature", "x-bravo-signature"],
}) {
  try {
    const validSecret = assertStrongSecret(secret, "ERP webhook secret");
    if (rawBody === undefined || rawBody === null) {
      return { ok: false, code: "ERP_BODY_MISSING", message: "Raw request body is required." };
    }

    let sigHeader = { found: false, duplicate: false, value: null };
    for (const name of headerNames) {
      const candidate = extractSingleHeader(headers, name);
      if (candidate.duplicate) {
        return { ok: false, code: "ERP_SIGNATURE_DUPLICATE", message: `Duplicate ${name} header.` };
      }
      if (candidate.found) {
        if (sigHeader.found) {
          return { ok: false, code: "ERP_SIGNATURE_DUPLICATE", message: "Multiple ERP signature headers supplied." };
        }
        sigHeader = candidate;
      }
    }

    if (!sigHeader.found) {
      return { ok: false, code: "ERP_SIGNATURE_MISSING", message: "Missing ERP webhook signature header." };
    }

    const rawSig = sigHeader.value.startsWith("sha256=") ? sigHeader.value.slice(7) : sigHeader.value;
    if (!HEX_64_PATTERN.test(rawSig)) {
      return { ok: false, code: "ERP_SIGNATURE_INVALID", message: "Malformed ERP webhook signature." };
    }

    const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), "utf8");
    const expectedHex = crypto.createHmac("sha256", validSecret).update(bodyBuf).digest("hex");

    if (!constantTimeEqualStrings(rawSig.toLowerCase(), expectedHex)) {
      return { ok: false, code: "ERP_SIGNATURE_INVALID", message: "ERP webhook signature mismatch." };
    }
    return { ok: true, code: "OK" };
  } catch (err) {
    return {
      ok: false,
      code: "ERP_SECRET_INVALID",
      message: redactSecrets(err instanceof Error ? err.message : String(err)),
    };
  }
}

/**
 * Compute canonical DOS Legal Watch webhook signature:
 *   v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_request_body>"))>
 */
export function signDosLegalWatchPayload(secret, timestamp, rawBody) {
  const validSecret = assertStrongSecret(secret, "DOS Legal Watch secret");
  const tsStr = String(timestamp);
  if (!POSITIVE_INT_PATTERN.test(tsStr)) {
    throw new Error("Timestamp must be a positive integer Unix epoch in seconds.");
  }
  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), "utf8");
  const hmac = crypto.createHmac("sha256", validSecret);
  hmac.update(`${tsStr}.`, "utf8");
  hmac.update(bodyBuf);
  return `v1=${hmac.digest("hex")}`;
}

/**
 * Verify a DOS Legal Watch webhook delivery following docs/authentication.md:
 *   1. Secret >= 16 chars (no placeholders)
 *   2. Reject missing or duplicate X-DOS-Legal-* headers
 *   3. Validate X-DOS-Legal-Delivery-Id UUID format
 *   4. Verify X-DOS-Legal-Timestamp within ±300s replay window
 *   5. Constant-time HMAC-SHA256 verification of "<timestamp>.<raw_body>"
 *   6. Deduplicate delivery_id ONLY AFTER cryptographic verification succeeds
 */
export function verifyDosLegalWatchWebhook({
  secret,
  rawBody,
  headers,
  replayCache,
  nowMs = Date.now(),
  toleranceSeconds = DEFAULT_REPLAY_TOLERANCE_SECONDS,
}) {
  let validSecret;
  try {
    validSecret = assertStrongSecret(secret, "DOS Legal Watch secret");
  } catch (err) {
    return {
      ok: false,
      status: 500,
      code: "WEBHOOK_SECRET_INVALID",
      message: redactSecrets(err instanceof Error ? err.message : String(err)),
    };
  }

  const tsHeader = extractSingleHeader(headers, "x-dos-legal-timestamp");
  const deliveryHeader = extractSingleHeader(headers, "x-dos-legal-delivery-id");
  const sigHeader = extractSingleHeader(headers, "x-dos-legal-signature");

  if (tsHeader.duplicate || deliveryHeader.duplicate || sigHeader.duplicate) {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_DUPLICATE_HEADER",
      message: "Duplicate X-DOS-Legal-* headers are rejected.",
    };
  }
  if (!tsHeader.found || !deliveryHeader.found || !sigHeader.found) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_HEADERS_MISSING",
      message: "Missing required X-DOS-Legal-Timestamp, X-DOS-Legal-Delivery-Id, or X-DOS-Legal-Signature header.",
    };
  }
  if (!UUID_PATTERN.test(deliveryHeader.value)) {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_DELIVERY_ID_INVALID",
      message: "X-DOS-Legal-Delivery-Id must be a valid UUID.",
    };
  }
  if (!POSITIVE_INT_PATTERN.test(tsHeader.value)) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_TIMESTAMP_INVALID",
      message: "X-DOS-Legal-Timestamp must be a positive integer Unix epoch in seconds.",
    };
  }

  const timestamp = Number(tsHeader.value);
  const nowSec = Math.floor(nowMs / 1000);
  if (Math.abs(nowSec - timestamp) > toleranceSeconds) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_REPLAY_EXPIRED",
      message: `Webhook timestamp is outside the ±${toleranceSeconds}s replay window.`,
    };
  }

  if (!V1_SIG_PATTERN.test(sigHeader.value)) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_SIGNATURE_INVALID",
      message: "Malformed X-DOS-Legal-Signature header.",
    };
  }

  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ""), "utf8");
  const expected = signDosLegalWatchPayload(validSecret, timestamp, bodyBuf);
  if (!constantTimeEqualStrings(sigHeader.value, expected)) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_SIGNATURE_INVALID",
      message: "Webhook HMAC-SHA256 signature verification failed.",
    };
  }

  let parsedBody;
  try {
    parsedBody = JSON.parse(bodyBuf.toString("utf8"));
  } catch {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_BODY_INVALID_JSON",
      message: "Webhook body is not valid JSON.",
    };
  }

  if (
    parsedBody &&
    typeof parsedBody.delivery_id === "string" &&
    parsedBody.delivery_id.toLowerCase() !== deliveryHeader.value.toLowerCase()
  ) {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_DELIVERY_ID_MISMATCH",
      message: "Payload delivery_id does not match X-DOS-Legal-Delivery-Id header.",
    };
  }

  const normalizedDeliveryId = deliveryHeader.value.toLowerCase();
  if (replayCache) {
    if (replayCache.has(normalizedDeliveryId, nowMs)) {
      return {
        ok: false,
        status: 409,
        code: "WEBHOOK_DUPLICATE_DELIVERY",
        deliveryId: normalizedDeliveryId,
        message: "Duplicate X-DOS-Legal-Delivery-Id already processed.",
      };
    }
    replayCache.record(normalizedDeliveryId, nowMs);
  }

  return {
    ok: true,
    status: 200,
    code: "OK",
    deliveryId: normalizedDeliveryId,
    timestamp,
    event: parsedBody,
  };
}

// ---------------------------------------------------------------------------
// Strict fail-closed accounting gate
// ---------------------------------------------------------------------------

/**
 * Evaluate a DOS Legal Core risk response (or upstream/validation failure)
 * into a strict fail-closed ERP accounting posting gate.
 *
 * Fail-closed rules:
 * - HOLD (`block_posting: true`) on:
 *   - invalid MST or payload normalization error
 *   - upstream non-2xx / transport failure / malformed response
 *   - HIGH or CRITICAL risk
 *   - `applicable_regime === null` or `applicable_regime.gate4_approved !== true`
 *   - `issued_during_adverse_notice_window`, `seller_not_found`,
 *     `seller_status_abnormal_date_unknown`, `seller_status_unverified`,
 *     `verification_required_unapproved_rule`
 *   - non-`no_adverse_record` business risk status or active adverse findings
 * - Preserves point-in-time `issued_before_notice` when `gate4_approved === true`
 *   and `triggering_notices` is empty (ALLOW_WITH_DOSSIER, `block_posting: false`,
 *   requiring retention of the explanatory dossier checklist).
 */
export function evaluateAccountingGate({
  kind,
  normalization,
  upstreamError = null,
  response = null,
}) {
  const baseMeta = normalization?.metadata ?? { erp: "unknown", invoice_no: null, invoice_series: null };

  if (normalization && !normalization.valid) {
    return {
      decision: "HOLD",
      block_posting: true,
      risk_level: "CRITICAL",
      reasons: normalization.errors.slice(),
      temporal_verdict: null,
      point_in_time_preserved: false,
      earliest_subsequent_adverse_notice_date: null,
      cashless_proof_required: null,
      cashless_threshold_vnd: null,
      explanatory_dossier_checklist: [],
      metadata: baseMeta,
    };
  }

  if (upstreamError || !response || typeof response !== "object") {
    return {
      decision: "HOLD",
      block_posting: true,
      risk_level: "HIGH",
      reasons: [upstreamError?.code ?? "UPSTREAM_UNAVAILABLE"],
      upstream_status: upstreamError?.status ?? null,
      upstream_message: upstreamError ? redactSecrets(upstreamError.message ?? "Upstream error") : "Missing upstream response",
      temporal_verdict: null,
      point_in_time_preserved: false,
      earliest_subsequent_adverse_notice_date: null,
      cashless_proof_required: null,
      cashless_threshold_vnd: null,
      explanatory_dossier_checklist: [],
      metadata: baseMeta,
    };
  }

  if (kind === "invoice") {
    const verdict = response.temporal_verdict;
    const regime = response.applicable_regime;
    const triggeringNotices = Array.isArray(response.triggering_notices) ? response.triggering_notices : [];
    const summaryStatus = response.business_risk_summary?.overall_status;
    const confirmedSignals = Array.isArray(response.business_risk_summary?.confirmed_signals)
      ? response.business_risk_summary.confirmed_signals
      : [];
    const degraded = response.business_risk_summary?.entity_profile?.degraded === true;
    const checklist = Array.isArray(response.explanatory_dossier_checklist)
      ? response.explanatory_dossier_checklist
      : [];

    const reasons = [];
    let riskLevel = "LOW";

    if (!regime || regime.gate4_approved !== true) {
      reasons.push("GATE4_NOT_APPROVED");
      riskLevel = "HIGH";
    }
    if (triggeringNotices.length > 0) {
      reasons.push("TRIGGERING_ADVERSE_NOTICES");
      riskLevel = "CRITICAL";
    }
    if (degraded) {
      reasons.push("TAXPAYER_PROVIDER_DEGRADED");
      riskLevel = riskLevel === "CRITICAL" ? "CRITICAL" : "HIGH";
    }

    if (verdict === "issued_during_adverse_notice_window") {
      reasons.push("ISSUED_DURING_ADVERSE_NOTICE_WINDOW");
      riskLevel = "CRITICAL";
    } else if (verdict === "issued_before_notice") {
      // Point-in-time historical exception: invoice pre-dates subsequent adverse notice.
      // Only allow with mandatory dossier if Gate 4 is approved, no triggering notices
      // overlap the invoice date, and taxpayer provider is not degraded.
      if (reasons.length === 0) {
        return {
          decision: "ALLOW_WITH_DOSSIER",
          block_posting: false,
          risk_level: "MEDIUM",
          reasons: ["ISSUED_BEFORE_SUBSEQUENT_ADVERSE_NOTICE"],
          temporal_verdict: "issued_before_notice",
          point_in_time_preserved: true,
          earliest_subsequent_adverse_notice_date: response.earliest_subsequent_adverse_notice_date ?? null,
          cashless_proof_required: regime.cashless_proof_required ?? null,
          cashless_threshold_vnd: regime.cashless_threshold_vnd ?? null,
          explanatory_dossier_checklist: checklist,
          statutory_citations: Array.isArray(response.statutory_citations) ? response.statutory_citations : [],
          metadata: baseMeta,
        };
      }
    } else if (verdict === "no_notice_recorded_verify_directly") {
      if (summaryStatus !== "no_adverse_record") {
        reasons.push(`NON_CLEAN_BUSINESS_STATUS:${summaryStatus ?? "unknown"}`);
        riskLevel = riskLevel === "CRITICAL" ? "CRITICAL" : "HIGH";
      }
      if (confirmedSignals.some((s) => s && s.is_active !== false)) {
        reasons.push("ACTIVE_CONFIRMED_RISK_SIGNALS");
        riskLevel = "CRITICAL";
      }
    } else {
      // seller_status_abnormal_date_unknown, seller_status_unverified,
      // seller_not_found, verification_required_unapproved_rule, or unknown verdict
      reasons.push(`ADVERSE_TEMPORAL_VERDICT:${verdict ?? "unknown"}`);
      riskLevel = riskLevel === "CRITICAL" ? "CRITICAL" : "HIGH";
    }

    if (reasons.length > 0) {
      return {
        decision: "HOLD",
        block_posting: true,
        risk_level: riskLevel,
        reasons,
        temporal_verdict: verdict ?? null,
        point_in_time_preserved: verdict === "issued_before_notice",
        earliest_subsequent_adverse_notice_date: response.earliest_subsequent_adverse_notice_date ?? null,
        cashless_proof_required: regime?.cashless_proof_required ?? null,
        cashless_threshold_vnd: regime?.cashless_threshold_vnd ?? null,
        explanatory_dossier_checklist: checklist,
        statutory_citations: Array.isArray(response.statutory_citations) ? response.statutory_citations : [],
        metadata: baseMeta,
      };
    }

    return {
      decision: "ALLOW",
      block_posting: false,
      risk_level: "LOW",
      reasons: [],
      temporal_verdict: verdict,
      point_in_time_preserved: false,
      earliest_subsequent_adverse_notice_date: response.earliest_subsequent_adverse_notice_date ?? null,
      cashless_proof_required: regime.cashless_proof_required ?? null,
      cashless_threshold_vnd: regime.cashless_threshold_vnd ?? null,
      explanatory_dossier_checklist: checklist,
      statutory_citations: Array.isArray(response.statutory_citations) ? response.statutory_citations : [],
      metadata: baseMeta,
    };
  }

  // Vendor-only CheckBusinessRiskResponse
  const overallStatus = response.overall_status;
  const confirmedSignals = Array.isArray(response.confirmed_signals) ? response.confirmed_signals : [];
  const degraded = response.entity_profile?.degraded === true;
  const reasons = [];
  let riskLevel = "LOW";

  if (overallStatus !== "no_adverse_record") {
    reasons.push(`ADVERSE_BUSINESS_STATUS:${overallStatus ?? "unknown"}`);
    riskLevel =
      overallStatus === "adverse_bulletin_recorded" || overallStatus === "tax_status_abnormal"
        ? "CRITICAL"
        : ADVERSE_OVERALL_STATUSES.has(overallStatus)
          ? "HIGH"
          : "HIGH";
  }
  if (confirmedSignals.some((s) => s && s.is_active !== false)) {
    reasons.push("ACTIVE_CONFIRMED_RISK_SIGNALS");
    riskLevel = "CRITICAL";
  }
  if (degraded) {
    reasons.push("TAXPAYER_PROVIDER_DEGRADED");
    riskLevel = riskLevel === "CRITICAL" ? "CRITICAL" : "HIGH";
  }

  if (reasons.length > 0) {
    return {
      decision: "HOLD",
      block_posting: true,
      risk_level: riskLevel,
      reasons,
      overall_status: overallStatus ?? null,
      temporal_verdict: null,
      point_in_time_preserved: false,
      earliest_subsequent_adverse_notice_date: null,
      cashless_proof_required: null,
      cashless_threshold_vnd: null,
      explanatory_dossier_checklist: [],
      metadata: baseMeta,
    };
  }

  return {
    decision: "ALLOW",
    block_posting: false,
    risk_level: "LOW",
    reasons: [],
    overall_status: overallStatus,
    temporal_verdict: null,
    point_in_time_preserved: false,
    earliest_subsequent_adverse_notice_date: null,
    cashless_proof_required: null,
    cashless_threshold_vnd: null,
    explanatory_dossier_checklist: [],
    metadata: baseMeta,
  };
}

// ---------------------------------------------------------------------------
// VBHN separation & Case Law enrichment helpers
// ---------------------------------------------------------------------------

/**
 * Separate operative amending acts from reference-only consolidated texts (VBHN)
 * in a POST /v1/law/compliance/impact response.
 */
export function extractVbhnSeparation(impactResponse) {
  const diff = impactResponse?.diff_summary ?? {};
  const operativeAmendingActs = Array.isArray(diff.operative_amending_acts)
    ? diff.operative_amending_acts.map((act) => ({
        doc_uri: act.doc_uri,
        doc_number: act.doc_number ?? null,
        effective_date: act.effective_date ?? null,
        relation_type: act.relation_type ?? "amends",
        affected_node_uris: Array.isArray(act.affected_node_uris) ? act.affected_node_uris : [],
      }))
    : [];

  if (operativeAmendingActs.length === 0 && diff.amending_doc_uri) {
    operativeAmendingActs.push({
      doc_uri: diff.amending_doc_uri,
      doc_number: diff.amending_doc_number ?? null,
      effective_date: diff.amendment_effective_date ?? null,
      relation_type: "amends",
      affected_node_uris: [],
    });
  }

  const consolidatedReferenceVbhn =
    diff.consolidated_source_doc_uri || diff.consolidated_source_doc_number
      ? {
          doc_uri: diff.consolidated_source_doc_uri ?? null,
          doc_number: diff.consolidated_source_doc_number ?? null,
          effective_date: diff.consolidated_source_effective_date ?? null,
          is_reference_only: true,
        }
      : null;

  return {
    operative_amending_acts: operativeAmendingActs,
    consolidated_reference_vbhn: consolidatedReferenceVbhn,
    human_review_required: impactResponse?.human_review_required !== false,
  };
}

/**
 * Normalize and strictly validate Supreme People's Court Precedents (Án lệ TANDTC)
 * from GET /v1/law/case-law, enforcing https://anle.toaan.gov.vn/ source_url
 * and canonical lifecycle status.
 */
export function sanitizeCaseLawItems(caseLawResponse) {
  const items = Array.isArray(caseLawResponse?.items) ? caseLawResponse.items : [];
  const validated = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    if (
      typeof item.source_url !== "string" ||
      !item.source_url.startsWith(CANONICAL_CASE_LAW_ORIGIN)
    ) {
      continue;
    }
    const status = VALID_CASE_LAW_STATUSES.has(item.status) ? item.status : null;
    if (!status) continue;
    validated.push({
      slug: item.slug,
      precedent_number: item.precedent_number,
      title: item.title,
      status,
      domain_slug: item.domain_slug ?? null,
      source_url: item.source_url,
      effective_date: item.effective_date ?? null,
    });
  }
  return validated;
}

// ---------------------------------------------------------------------------
// GET /v1/law/catalog query validation, VBHN marking & degraded warning
// ---------------------------------------------------------------------------

function parseBoundedIntParam(raw, { name, min, max }) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return { valid: true, value: undefined };
  }
  if (typeof raw === "boolean") {
    return { valid: false, message: `${name} must be an integer between ${min} and ${max}.` };
  }
  const str = String(raw).trim();
  if (!/^\d+$/.test(str)) {
    return { valid: false, message: `${name} must be an integer between ${min} and ${max}.` };
  }
  const parsed = Number(str);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return { valid: false, message: `${name} must be an integer between ${min} and ${max}.` };
  }
  return { valid: true, value: parsed };
}

/**
 * Validate and normalize GET /v1/law/catalog query parameters client-side
 * before issuing any upstream HTTP request.
 *
 * - `q`: trimmed string, max 160 chars (`CATALOG_QUERY_MAX_LENGTH`).
 *   Whitespace-only values are omitted; trimmed length > 160 is rejected.
 * - Supports `domain`, `doc_type`, `status`, `year`, `page`, `limit`.
 */
export function normalizeCatalogQuery(params = {}) {
  if (params === null || typeof params !== "object" || Array.isArray(params)) {
    return {
      valid: false,
      code: "INVALID_CATALOG_QUERY",
      message: "Catalog query parameters must be an object.",
      query: null,
    };
  }

  const query = {};

  if (params.q !== undefined && params.q !== null) {
    if (typeof params.q !== "string") {
      return {
        valid: false,
        code: "INVALID_CATALOG_QUERY",
        message: `Catalog query q must be a string of at most ${CATALOG_QUERY_MAX_LENGTH} characters.`,
        query: null,
      };
    }
    const trimmedQ = params.q.trim();
    if (trimmedQ.length > CATALOG_QUERY_MAX_LENGTH) {
      return {
        valid: false,
        code: "CATALOG_QUERY_TOO_LONG",
        message: `Catalog query q must be at most ${CATALOG_QUERY_MAX_LENGTH} characters after trimming.`,
        query: null,
      };
    }
    if (trimmedQ.length > 0) {
      query.q = trimmedQ;
    }
  }

  for (const key of ["domain", "doc_type", "status"]) {
    const rawVal = params[key];
    if (rawVal === undefined || rawVal === null) continue;
    if (typeof rawVal !== "string") {
      return {
        valid: false,
        code: "INVALID_CATALOG_PARAM",
        message: `${key} must be a string.`,
        query: null,
      };
    }
    const trimmed = rawVal.trim();
    if (trimmed.length > 0) {
      query[key] = trimmed;
    }
  }

  const yearRes = parseBoundedIntParam(params.year, { name: "year", min: 1945, max: 2100 });
  if (!yearRes.valid) {
    return { valid: false, code: "INVALID_CATALOG_PARAM", message: yearRes.message, query: null };
  }
  if (yearRes.value !== undefined) {
    query.year = yearRes.value;
  }

  const pageRes = parseBoundedIntParam(params.page, { name: "page", min: 1, max: 10_000 });
  if (!pageRes.valid) {
    return { valid: false, code: "INVALID_CATALOG_PARAM", message: pageRes.message, query: null };
  }
  if (pageRes.value !== undefined) {
    query.page = pageRes.value;
  }

  const limitRes = parseBoundedIntParam(params.limit, { name: "limit", min: 1, max: 100 });
  if (!limitRes.valid) {
    return { valid: false, code: "INVALID_CATALOG_PARAM", message: limitRes.message, query: null };
  }
  if (limitRes.value !== undefined) {
    query.limit = limitRes.value;
  }

  return { valid: true, code: "OK", message: null, query };
}

/**
 * Annotate GET /v1/law/catalog items so VBHN (Văn bản hợp nhất) consolidated texts
 * are explicitly flagged as editorial, non-operative references.
 */
export function annotateCatalogItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const docType = typeof item.doc_type === "string" ? item.doc_type.trim().toLowerCase() : "";
      const docUri = typeof item.doc_uri === "string" ? item.doc_uri.trim().toLowerCase() : "";
      const docNumber = typeof item.doc_number === "string" ? item.doc_number : "";
      const isVbhn =
        VBHN_DOC_TYPES.has(docType) ||
        docUri.startsWith("vn/vbhn/") ||
        VBHN_NUMBER_PATTERN.test(docNumber);

      return {
        ...item,
        is_vbhn: isVbhn,
        is_reference_only: isVbhn,
        vbhn_notice: isVbhn
          ? "VBHN (Văn bản hợp nhất) — editorial consolidated reference only, non-operative; cite the underlying operative statute and amending acts."
          : null,
      };
    });
}

// ---------------------------------------------------------------------------
// HS Code & FTA customs duty pre-HTTP validation helpers
// ---------------------------------------------------------------------------

/**
 * Normalize and validate a Vietnam HS code (2, 4, 6, or 8 ASCII digits;
 * optional `.` or ASCII space separators). Rejects control chars, `..`,
 * letters, slashes, and invalid digit lengths. Returns `null` if invalid.
 */
export function normalizeHsCodeInput(raw) {
  if (typeof raw !== "string") {
    return null;
  }
  if (ASCII_CONTROL_RE.test(raw)) {
    return null;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 20 ||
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

const STRICT_DECIMAL_RE = /^\d+(?:\.\d+)?$/;
const VN_DOT_THOUSANDS_RE = /^[1-9]\d{0,2}(?:\.\d{3})+$/;

function parseOptionalFiniteNumber(raw, { name, min, max, exclusiveMin = false }) {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
    return { valid: true, value: undefined };
  }
  if (typeof raw === "boolean") {
    return { valid: false, message: `${name} must be a finite number.` };
  }
  let num;
  if (typeof raw === "number") {
    num = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return { valid: true, value: undefined };
    // Reject ambiguous locale separators (e.g. "1.500,50", "8,5", "25.400", "150.000")
    if (!STRICT_DECIMAL_RE.test(trimmed) || VN_DOT_THOUSANDS_RE.test(trimmed)) {
      return {
        valid: false,
        message: `${name} must be an unambiguous non-negative decimal number (no commas or dot thousands separators).`,
      };
    }
    num = Number(trimmed);
  } else {
    return { valid: false, message: `${name} must be a finite number.` };
  }
  if (!Number.isFinite(num)) {
    return { valid: false, message: `${name} must be a finite number.` };
  }
  if (exclusiveMin ? num <= min : num < min) {
    return {
      valid: false,
      message: `${name} must be ${exclusiveMin ? "greater than" : "at least"} ${min}.`,
    };
  }
  if (num > max) {
    return { valid: false, message: `${name} must be at most ${max}.` };
  }
  return { valid: true, value: num };
}

/**
 * Validate and normalize `GET /v1/law/hs-codes` query parameters before HTTP.
 */
export function normalizeHsSearchQuery(params = {}) {
  if (params === null || typeof params !== "object" || Array.isArray(params)) {
    return {
      valid: false,
      code: "INVALID_HS_QUERY",
      message: "HS code search parameters must be an object.",
      query: null,
    };
  }

  const query = {};

  if (params.q !== undefined && params.q !== null) {
    if (typeof params.q !== "string") {
      return {
        valid: false,
        code: "INVALID_HS_QUERY",
        message: `q must be a string of length 1..${HS_QUERY_MAX_LENGTH}.`,
        query: null,
      };
    }
    if (ASCII_CONTROL_RE.test(params.q)) {
      return {
        valid: false,
        code: "INVALID_HS_QUERY",
        message: "q must not contain ASCII control characters.",
        query: null,
      };
    }
    const trimmedQ = params.q.trim();
    if (trimmedQ.length > HS_QUERY_MAX_LENGTH) {
      return {
        valid: false,
        code: "HS_QUERY_TOO_LONG",
        message: `q must be at most ${HS_QUERY_MAX_LENGTH} characters after trimming.`,
        query: null,
      };
    }
    if (trimmedQ.length > 0) {
      query.q = trimmedQ;
    }
  }

  if (params.chapter !== undefined && params.chapter !== null && String(params.chapter).trim() !== "") {
    if (typeof params.chapter !== "string" && typeof params.chapter !== "number") {
      return {
        valid: false,
        code: "INVALID_HS_CHAPTER",
        message: "chapter must be a 2-digit ASCII HS chapter (00..99).",
        query: null,
      };
    }
    const rawChapter = String(params.chapter).trim();
    if (ASCII_CONTROL_RE.test(rawChapter) || !HS_CHAPTER_RE.test(rawChapter)) {
      return {
        valid: false,
        code: "INVALID_HS_CHAPTER",
        message: "chapter must be a 2-digit ASCII HS chapter (00..99).",
        query: null,
      };
    }
    query.chapter = rawChapter;
  }

  if (params.level !== undefined && params.level !== null && String(params.level).trim() !== "") {
    const levelRes = parseBoundedIntParam(params.level, { name: "level", min: 2, max: 8 });
    if (!levelRes.valid || !HS_CODE_LEVEL_SET.has(levelRes.value)) {
      return {
        valid: false,
        code: "INVALID_HS_LEVEL",
        message: `level must be one of ${HS_CODE_LEVELS.join(", ")}.`,
        query: null,
      };
    }
    query.level = levelRes.value;
  }

  if (params.regime !== undefined && params.regime !== null && String(params.regime).trim() !== "") {
    if (typeof params.regime !== "string") {
      return {
        valid: false,
        code: "INVALID_HS_REGIME",
        message: `regime must be one of ${HS_TARIFF_REGIMES.join(", ")}.`,
        query: null,
      };
    }
    const normalizedRegime = params.regime.trim().toUpperCase();
    if (!HS_TARIFF_REGIME_SET.has(normalizedRegime)) {
      return {
        valid: false,
        code: "INVALID_HS_REGIME",
        message: `Invalid regime "${params.regime}". Expected one of ${HS_TARIFF_REGIMES.join(", ")}.`,
        query: null,
      };
    }
    query.regime = normalizedRegime;
  }

  if (params.as_of !== undefined && params.as_of !== null && String(params.as_of).trim() !== "") {
    const isoDate = normalizeIsoDate(String(params.as_of));
    if (!isoDate) {
      return {
        valid: false,
        code: "INVALID_AS_OF_DATE",
        message: "as_of must be a valid calendar date (YYYY-MM-DD or DD/MM/YYYY).",
        query: null,
      };
    }
    query.as_of = isoDate;
  }

  const pageRes = parseBoundedIntParam(params.page, { name: "page", min: 1, max: 200 });
  if (!pageRes.valid) {
    return { valid: false, code: "INVALID_HS_PARAM", message: pageRes.message, query: null };
  }
  if (pageRes.value !== undefined) {
    query.page = pageRes.value;
  }

  const limitRes = parseBoundedIntParam(params.limit, { name: "limit", min: 1, max: 50 });
  if (!limitRes.valid) {
    return { valid: false, code: "INVALID_HS_PARAM", message: limitRes.message, query: null };
  }
  if (limitRes.value !== undefined) {
    query.limit = limitRes.value;
  }

  return { valid: true, code: "OK", message: null, query };
}

/**
 * Validate `GET /v1/law/hs-codes/{code}` path code and query options before HTTP.
 */
export function normalizeHsDetailOptions(code, options = {}) {
  const hsCode = normalizeHsCodeInput(code);
  if (!hsCode) {
    return {
      valid: false,
      code: "INVALID_HS_CODE",
      message: "code must be a valid HS code (2, 4, 6, or 8 ASCII digits; optional '.' or space separators).",
      hsCode: null,
      query: null,
    };
  }
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    return {
      valid: false,
      code: "INVALID_HS_QUERY",
      message: "HS code detail options must be an object.",
      hsCode: null,
      query: null,
    };
  }

  const query = {};
  if (options.regime !== undefined && options.regime !== null && String(options.regime).trim() !== "") {
    if (typeof options.regime !== "string") {
      return {
        valid: false,
        code: "INVALID_HS_REGIME",
        message: `regime must be one of ${HS_TARIFF_REGIMES.join(", ")}.`,
        hsCode: null,
        query: null,
      };
    }
    const normalizedRegime = options.regime.trim().toUpperCase();
    if (!HS_TARIFF_REGIME_SET.has(normalizedRegime)) {
      return {
        valid: false,
        code: "INVALID_HS_REGIME",
        message: `Invalid regime "${options.regime}". Expected one of ${HS_TARIFF_REGIMES.join(", ")}.`,
        hsCode: null,
        query: null,
      };
    }
    query.regime = normalizedRegime;
  }

  if (options.as_of !== undefined && options.as_of !== null && String(options.as_of).trim() !== "") {
    const isoDate = normalizeIsoDate(String(options.as_of));
    if (!isoDate) {
      return {
        valid: false,
        code: "INVALID_AS_OF_DATE",
        message: "as_of must be a valid calendar date (YYYY-MM-DD or DD/MM/YYYY).",
        hsCode: null,
        query: null,
      };
    }
    query.as_of = isoDate;
  }

  return { valid: true, code: "OK", message: null, hsCode, query };
}

/**
 * Validate and normalize `POST /v1/law/hs-codes/calculate` payloads (supporting both
 * canonical OpenAPI keys and MISA/Bravo Vietnamese ERP field aliases) before HTTP.
 */
export function normalizeHsCalculateRequest(payload = {}) {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      valid: false,
      code: "INVALID_HS_CALCULATE_PAYLOAD",
      message: "HS tariff calculation payload must be a JSON object.",
      body: null,
    };
  }

  const rawHsCode = payload.hs_code ?? payload.HsCode ?? payload.MaHS;
  const hsCode = normalizeHsCodeInput(rawHsCode);
  if (!hsCode) {
    return {
      valid: false,
      code: "INVALID_HS_CODE",
      message: "hs_code must be a valid HS code (2, 4, 6, or 8 ASCII digits; optional '.' or space separators).",
      body: null,
    };
  }

  const rawCif = payload.cif_value ?? payload.CifValue ?? payload.TriGiaCIF;
  if (rawCif === undefined || rawCif === null || (typeof rawCif === "string" && rawCif.trim() === "")) {
    return {
      valid: false,
      code: "INVALID_CIF_VALUE",
      message: "cif_value is required and must be a finite positive number <= 1e15.",
      body: null,
    };
  }
  const cifRes = parseOptionalFiniteNumber(rawCif, {
    name: "cif_value",
    min: 0,
    max: HS_MAX_CIF_VALUE,
    exclusiveMin: true,
  });
  if (!cifRes.valid || cifRes.value === undefined) {
    return {
      valid: false,
      code: "INVALID_CIF_VALUE",
      message: cifRes.message ?? "cif_value must be a finite positive number <= 1e15.",
      body: null,
    };
  }

  const rawCurrency = payload.currency ?? payload.Currency ?? payload.LoaiTien;
  let currency;
  if (rawCurrency !== undefined && rawCurrency !== null && String(rawCurrency).trim() !== "") {
    if (typeof rawCurrency !== "string") {
      return {
        valid: false,
        code: "INVALID_CURRENCY",
        message: `currency must be one of ${HS_TARIFF_CURRENCIES.join(", ")}.`,
        body: null,
      };
    }
    const normalizedCurrency = rawCurrency.trim().toUpperCase();
    if (!HS_TARIFF_CURRENCY_SET.has(normalizedCurrency)) {
      return {
        valid: false,
        code: "INVALID_CURRENCY",
        message: `Invalid currency "${rawCurrency}". Expected one of ${HS_TARIFF_CURRENCIES.join(", ")}.`,
        body: null,
      };
    }
    currency = normalizedCurrency;
  }

  const rawFx = payload.exchange_rate_vnd ?? payload.ExchangeRateVnd ?? payload.TyGiaVND;
  const fxRes = parseOptionalFiniteNumber(rawFx, {
    name: "exchange_rate_vnd",
    min: 0,
    max: HS_MAX_EXCHANGE_RATE_VND,
    exclusiveMin: true,
  });
  if (!fxRes.valid) {
    return {
      valid: false,
      code: "INVALID_EXCHANGE_RATE",
      message: fxRes.message,
      body: null,
    };
  }
  if (currency === "USD" && fxRes.value === undefined) {
    return {
      valid: false,
      code: "MISSING_EXCHANGE_RATE",
      message: "exchange_rate_vnd is required when currency is 'USD'.",
      body: null,
    };
  }

  const rawRegime = payload.regime ?? payload.Regime ?? payload.HiepDinhFTA;
  let regime;
  if (rawRegime !== undefined && rawRegime !== null && String(rawRegime).trim() !== "") {
    if (typeof rawRegime !== "string") {
      return {
        valid: false,
        code: "INVALID_HS_REGIME",
        message: `regime must be one of ${HS_TARIFF_REGIMES.join(", ")}.`,
        body: null,
      };
    }
    const normalizedRegime = rawRegime.trim().toUpperCase();
    if (!HS_TARIFF_REGIME_SET.has(normalizedRegime)) {
      return {
        valid: false,
        code: "INVALID_HS_REGIME",
        message: `Invalid regime "${rawRegime}". Expected one of ${HS_TARIFF_REGIMES.join(", ")}.`,
        body: null,
      };
    }
    regime = normalizedRegime;
  }

  const rawVat = payload.vat_rate_pct ?? payload.VatRatePct ?? payload.ThueSuatVAT;
  const vatRes = parseOptionalFiniteNumber(rawVat, {
    name: "vat_rate_pct",
    min: 0,
    max: 100,
  });
  if (!vatRes.valid) {
    return {
      valid: false,
      code: "INVALID_VAT_RATE",
      message: vatRes.message,
      body: null,
    };
  }

  const rawSct = payload.sct_rate_pct ?? payload.SctRatePct ?? payload.ThueSuatTTDB;
  const sctRes = parseOptionalFiniteNumber(rawSct, {
    name: "sct_rate_pct",
    min: 0,
    max: 500,
  });
  if (!sctRes.valid) {
    return {
      valid: false,
      code: "INVALID_SCT_RATE",
      message: sctRes.message,
      body: null,
    };
  }

  const rawAsOf = payload.as_of ?? payload.AsOf ?? payload.NgayToKhai;
  let asOf;
  if (rawAsOf !== undefined && rawAsOf !== null && String(rawAsOf).trim() !== "") {
    const isoDate = normalizeIsoDate(String(rawAsOf));
    if (!isoDate) {
      return {
        valid: false,
        code: "INVALID_AS_OF_DATE",
        message: "as_of must be a valid calendar date (YYYY-MM-DD or DD/MM/YYYY).",
        body: null,
      };
    }
    asOf = isoDate;
  }

  const body = {
    hs_code: hsCode,
    cif_value: cifRes.value,
  };
  if (currency !== undefined) body.currency = currency;
  if (fxRes.value !== undefined) body.exchange_rate_vnd = fxRes.value;
  if (regime !== undefined) body.regime = regime;
  if (vatRes.value !== undefined) body.vat_rate_pct = vatRes.value;
  if (sctRes.value !== undefined) body.sct_rate_pct = sctRes.value;
  if (asOf !== undefined) body.as_of = asOf;

  return { valid: true, code: "OK", message: null, body };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Strictly allowlist canonical `https://dichvucong.gov.vn/...` portal URLs.
 * Rejects non-HTTPS schemes, lookalike domains, userinfo, non-443 ports, and control chars.
 */
export function sanitizeDvcqgSourceUrl(rawUrl) {
  if (typeof rawUrl !== "string" || ASCII_CONTROL_RE.test(rawUrl)) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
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
  const normalized = parsed.toString();
  return normalized.startsWith(CANONICAL_DVCQG_ORIGIN) ? normalized : null;
}

/**
 * Validate and normalize a DVCQG `ProcedureCodeOrSlug` path identifier before HTTP.
 * Enforces OpenAPI pattern `^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$`.
 */
export function normalizeProcedureCodeOrSlug(raw) {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return null;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > PROCEDURE_CODE_OR_SLUG_MAX_LENGTH ||
    !PROCEDURE_CODE_OR_SLUG_RE.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

function parseOptionalBooleanParam(raw, name) {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
    return { valid: true, value: undefined };
  }
  if (typeof raw === "boolean") {
    return { valid: true, value: raw };
  }
  if (typeof raw === "string") {
    const lower = raw.trim().toLowerCase();
    if (lower === "true") return { valid: true, value: true };
    if (lower === "false") return { valid: true, value: false };
  }
  return { valid: false, message: `${name} must be a boolean ('true' or 'false').` };
}

/**
 * Validate and normalize `GET /v1/law/procedures` query parameters before HTTP.
 */
export function normalizeProcedureSearchQuery(params = {}) {
  if (params === null || typeof params !== "object" || Array.isArray(params)) {
    return {
      valid: false,
      code: "INVALID_PROCEDURE_QUERY",
      message: "Procedure search parameters must be an object.",
      query: null,
    };
  }

  const query = {};

  if (params.q !== undefined && params.q !== null) {
    if (typeof params.q !== "string") {
      return {
        valid: false,
        code: "INVALID_PROCEDURE_QUERY",
        message: `q must be a string of length 1..${PROCEDURE_QUERY_MAX_LENGTH}.`,
        query: null,
      };
    }
    if (ASCII_CONTROL_RE.test(params.q)) {
      return {
        valid: false,
        code: "INVALID_PROCEDURE_QUERY",
        message: "q must not contain ASCII control characters.",
        query: null,
      };
    }
    const trimmedQ = params.q.trim();
    if (trimmedQ.length > PROCEDURE_QUERY_MAX_LENGTH) {
      return {
        valid: false,
        code: "PROCEDURE_QUERY_TOO_LONG",
        message: `q must be at most ${PROCEDURE_QUERY_MAX_LENGTH} characters after trimming.`,
        query: null,
      };
    }
    if (trimmedQ.length > 0) {
      query.q = trimmedQ;
    }
  }

  if (params.level !== undefined && params.level !== null && String(params.level).trim() !== "") {
    if (typeof params.level !== "string" || ASCII_CONTROL_RE.test(params.level)) {
      return {
        valid: false,
        code: "INVALID_PROCEDURE_LEVEL",
        message: `level must be one of ${PROCEDURE_LEVELS.join(", ")}.`,
        query: null,
      };
    }
    const normalizedLevel = params.level.trim().toLowerCase();
    if (!PROCEDURE_LEVEL_SET.has(normalizedLevel)) {
      return {
        valid: false,
        code: "INVALID_PROCEDURE_LEVEL",
        message: `Invalid level "${params.level}". Expected one of ${PROCEDURE_LEVELS.join(", ")}.`,
        query: null,
      };
    }
    query.level = normalizedLevel;
  }

  if (params.agency_code !== undefined && params.agency_code !== null) {
    if (typeof params.agency_code !== "string" || ASCII_CONTROL_RE.test(params.agency_code)) {
      return {
        valid: false,
        code: "INVALID_PROCEDURE_AGENCY_CODE",
        message: `agency_code must be a string of length 1..${PROCEDURE_AGENCY_CODE_MAX_LENGTH}.`,
        query: null,
      };
    }
    const trimmedAgency = params.agency_code.trim();
    if (trimmedAgency.length > PROCEDURE_AGENCY_CODE_MAX_LENGTH) {
      return {
        valid: false,
        code: "INVALID_PROCEDURE_AGENCY_CODE",
        message: `agency_code must be at most ${PROCEDURE_AGENCY_CODE_MAX_LENGTH} characters after trimming.`,
        query: null,
      };
    }
    if (trimmedAgency.length > 0) {
      query.agency_code = trimmedAgency;
    }
  }

  if (params.category !== undefined && params.category !== null) {
    if (typeof params.category !== "string" || ASCII_CONTROL_RE.test(params.category)) {
      return {
        valid: false,
        code: "INVALID_PROCEDURE_CATEGORY",
        message: `category must be a string of length 1..${PROCEDURE_CATEGORY_MAX_LENGTH}.`,
        query: null,
      };
    }
    const trimmedCategory = params.category.trim();
    if (trimmedCategory.length > PROCEDURE_CATEGORY_MAX_LENGTH) {
      return {
        valid: false,
        code: "INVALID_PROCEDURE_CATEGORY",
        message: `category must be at most ${PROCEDURE_CATEGORY_MAX_LENGTH} characters after trimming.`,
        query: null,
      };
    }
    if (trimmedCategory.length > 0) {
      query.category = trimmedCategory;
    }
  }

  const fullProcessRes = parseOptionalBooleanParam(params.full_process, "full_process");
  if (!fullProcessRes.valid) {
    return {
      valid: false,
      code: "INVALID_PROCEDURE_PARAM",
      message: fullProcessRes.message,
      query: null,
    };
  }
  if (fullProcessRes.value !== undefined) {
    query.full_process = fullProcessRes.value;
  }

  const pageRes = parseBoundedIntParam(params.page, { name: "page", min: 1, max: 1000 });
  if (!pageRes.valid) {
    return { valid: false, code: "INVALID_PROCEDURE_PARAM", message: pageRes.message, query: null };
  }
  if (pageRes.value !== undefined) {
    query.page = pageRes.value;
  }

  const pageSizeRes = parseBoundedIntParam(params.page_size, { name: "page_size", min: 1, max: 50 });
  if (!pageSizeRes.valid) {
    return {
      valid: false,
      code: "INVALID_PROCEDURE_PARAM",
      message: pageSizeRes.message,
      query: null,
    };
  }
  if (pageSizeRes.value !== undefined) {
    query.page_size = pageSizeRes.value;
  }

  return { valid: true, code: "OK", message: null, query };
}

/**
 * Validate `GET /v1/law/procedures/{codeOrSlug}` path identifier and `as_of_date` before HTTP.
 */
export function normalizeProcedureDetailOptions(codeOrSlug, options = {}) {
  const normalizedCode = normalizeProcedureCodeOrSlug(codeOrSlug);
  if (!normalizedCode) {
    return {
      valid: false,
      code: "INVALID_PROCEDURE_CODE_OR_SLUG",
      message:
        "codeOrSlug must be 1..200 safe ASCII chars ([A-Za-z0-9._-]), contain at least one alphanumeric char, and not contain '..'.",
      codeOrSlug: null,
      query: null,
    };
  }
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    return {
      valid: false,
      code: "INVALID_PROCEDURE_QUERY",
      message: "Procedure detail options must be an object.",
      codeOrSlug: null,
      query: null,
    };
  }

  const query = {};
  if (
    options.as_of_date !== undefined &&
    options.as_of_date !== null &&
    String(options.as_of_date).trim() !== ""
  ) {
    const isoDate = normalizeIsoDate(String(options.as_of_date));
    if (!isoDate) {
      return {
        valid: false,
        code: "INVALID_AS_OF_DATE",
        message: "as_of_date must be a valid calendar date (YYYY-MM-DD or DD/MM/YYYY).",
        codeOrSlug: null,
        query: null,
      };
    }
    query.as_of_date = isoDate;
  }

  return { valid: true, code: "OK", message: null, codeOrSlug: normalizedCode, query };
}

/**
 * Extract structured legal-basis drift alerts from a `ProcedureDetail` payload.
 */
export function extractProcedureDriftAlerts(detail) {
  const legalBases = Array.isArray(detail?.legal_bases) ? detail.legal_bases : [];
  const alerts = [];
  for (const basis of legalBases) {
    if (!basis || typeof basis !== "object") continue;
    const rawSeverity = typeof basis.drift_severity === "string" ? basis.drift_severity.trim() : null;
    const severity =
      rawSeverity && PROCEDURE_DRIFT_SEVERITY_SET.has(rawSeverity) ? rawSeverity : null;
    if (basis.drift_alert !== true && severity === null) {
      continue;
    }
    alerts.push({
      id: basis.id ?? null,
      doc_number: basis.doc_number ?? basis.raw_code ?? "N/A",
      title: basis.linked_doc_title ?? basis.title ?? "",
      doc_uri: basis.doc_uri ?? null,
      effectiveness_status: basis.effectiveness_status ?? null,
      is_partially_repealed: Boolean(basis.is_partially_repealed),
      drift_severity: severity,
      drift_severity_label: severity ? PROCEDURE_DRIFT_SEVERITY_LABELS[severity] : "DRIFT ALERT",
      drift_message: basis.drift_message ?? null,
    });
  }
  return alerts;
}

/**
 * Count legal-basis entries that could not be linked to a canonical VBQPPL document
 * (`doc_uri === null` or `legal_basis_count > linked_legal_basis_count`).
 */
export function countUnlinkedLegalBases(detail) {
  const totalCount =
    typeof detail?.legal_basis_count === "number" && Number.isFinite(detail.legal_basis_count)
      ? Math.max(0, Math.trunc(detail.legal_basis_count))
      : 0;
  const linkedCount =
    typeof detail?.linked_legal_basis_count === "number" &&
    Number.isFinite(detail.linked_legal_basis_count)
      ? Math.max(0, Math.trunc(detail.linked_legal_basis_count))
      : 0;
  const counterGap = Math.max(0, totalCount - linkedCount);
  const legalBases = Array.isArray(detail?.legal_bases) ? detail.legal_bases : [];
  const arrayUnlinked = legalBases.filter(
    (basis) =>
      basis &&
      typeof basis === "object" &&
      (typeof basis.doc_uri !== "string" || basis.doc_uri.trim() === ""),
  ).length;
  return Math.max(counterGap, arrayUnlinked);
}

function sanitizeProcedureSummary(item) {
  if (!item || typeof item !== "object") return item;
  const safeUrl = sanitizeDvcqgSourceUrl(item.source_url);
  return {
    ...item,
    source_url: safeUrl,
    source_url_verified: safeUrl !== null,
  };
}

/**
 * Render an XSS-safe HTML summary for a TTHC procedure detail and its legal-basis drift alerts.
 */
export function formatProcedureDetailHtml(detail) {
  const code = detail?.procedure_code ?? detail?.slug ?? "N/A";
  const name = detail?.name ?? "Administrative Procedure (TTHC)";
  const agency = detail?.promulgating_agency_name ?? detail?.executing_agencies ?? "N/A";
  const asOfDate = detail?.as_of_date ?? "N/A";
  const safeSourceUrl = sanitizeDvcqgSourceUrl(detail?.source_url);
  const driftAlerts = Array.isArray(detail?.drift_alerts)
    ? detail.drift_alerts
    : extractProcedureDriftAlerts(detail);
  const hasDrift = Boolean(detail?.has_drift_alert) || driftAlerts.length > 0;
  const unlinkedCount =
    typeof detail?.unlinked_legal_basis_count === "number" &&
    Number.isFinite(detail.unlinked_legal_basis_count)
      ? Math.max(0, Math.trunc(detail.unlinked_legal_basis_count))
      : countUnlinkedLegalBases(detail);

  const heading = `[DOS Legal] TTHC ${code} — ${name}`;
  const metaLines = [
    `Procedure Code: ${code}`,
    `Agency: ${agency}`,
    `Full-Process Online: ${detail?.is_full_process ? "Yes (DVC trực tuyến toàn trình)" : "No / Partial"}`,
    `As-of Date: ${asOfDate}`,
    `Legal Bases Linked: ${detail?.linked_legal_basis_count ?? 0}/${detail?.legal_basis_count ?? 0}`,
  ];

  const metaHtml = metaLines.map((line) => `<li>${escapeHtml(line)}</li>`).join("");

  let driftHtml = "";
  if (hasDrift) {
    const alertItems =
      driftAlerts.length > 0
        ? driftAlerts
            .map((alert) => {
              const label = alert.drift_severity_label || alert.drift_severity || "DRIFT";
              const msg = alert.drift_message ? ` — ${alert.drift_message}` : "";
              const uri = alert.doc_uri ? ` [${alert.doc_uri}]` : "";
              return `<li><strong>${escapeHtml(label)}</strong>: ${escapeHtml(alert.doc_number)} (${escapeHtml(alert.title)})${escapeHtml(msg)}${escapeHtml(uri)}</li>`;
            })
            .join("")
        : `<li>${escapeHtml("Legal-basis drift detected; verify linked VBQPPL effectiveness before filing.")}</li>`;
    driftHtml +=
      `<p><strong>${escapeHtml("⚠️ CẢNH BÁO LỆCH CĂN CỨ PHÁP LÝ (LEGAL-BASIS DRIFT ALERT)")}</strong></p>` +
      `<ul>${alertItems}</ul>`;
  }
  if (unlinkedCount > 0) {
    driftHtml +=
      `<p><strong>${escapeHtml("⚠️ CẢNH BÁO CĂN CỨ CHƯA LIÊN KẾT (UNLINKED LEGAL BASES)")}</strong>: ` +
      `${escapeHtml(`${unlinkedCount} legal basis document(s) not linked to VBQPPL; drift could not be verified automatically — please verify manually on https://dichvucong.gov.vn/.`)}</p>`;
  }
  if (!hasDrift && unlinkedCount === 0) {
    driftHtml = `<p>${escapeHtml(`No legal-basis drift detected as of ${asOfDate}.`)}</p>`;
  }

  const sourceHtml = safeSourceUrl
    ? `<p>Official DVCQG Source: <a href="${escapeHtml(safeSourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(safeSourceUrl)}</a></p>`
    : `<p>${escapeHtml("Official DVCQG Source: Unverified or unavailable (blocked non-dichvucong.gov.vn URL).")}</p>`;

  return (
    `<p><strong>${escapeHtml(heading)}</strong></p>` +
    `<ul>${metaHtml}</ul>` +
    driftHtml +
    sourceHtml +
    `<p><small><strong>Disclaimer (EN):</strong> ${escapeHtml(PROCEDURE_NON_ADVICE_DISCLAIMER_EN)}<br/>` +
    `<strong>Miễn trừ trách nhiệm (VI):</strong> ${escapeHtml(PROCEDURE_NON_ADVICE_DISCLAIMER_VI)}</small></p>`
  );
}

// ---------------------------------------------------------------------------
// ErpLegalAdapter client & webhook handler
// ---------------------------------------------------------------------------

export class ErpLegalAdapter {
  constructor({
    apiKey,
    baseUrl = DEFAULT_API_BASE_URL,
    allowLoopbackHttp = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    replayCache = new DeliveryReplayCache(),
    fetchImpl = globalThis.fetch,
  } = {}) {
    if (typeof apiKey !== "string" || apiKey.trim().length === 0) {
      throw new Error("apiKey is required.");
    }
    this.apiKey = apiKey.trim();
    this.baseUrl = validateApiBaseUrl(baseUrl, { allowLoopbackHttp });
    this.timeoutMs = timeoutMs;
    this.replayCache = replayCache;
    this.fetchImpl = fetchImpl;
  }

  async #requestJson(path, { method = "GET", body = undefined, query = undefined } = {}) {
    const url = new URL(`${this.baseUrl}${path}`);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && String(v).trim() !== "") {
          url.searchParams.set(k, String(v));
        }
      }
    }

    const headers = {
      Accept: "application/json",
      Authorization: `Bearer ${this.apiKey}`,
    };
    const init = {
      method,
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(this.timeoutMs),
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    let res;
    let rawText;
    try {
      res = await this.fetchImpl(url.toString(), init);
      rawText = await res.text();
    } catch (err) {
      return {
        ok: false,
        status: null,
        error: {
          code: "UPSTREAM_NETWORK_ERROR",
          status: null,
          message: redactSecrets(err instanceof Error ? err.message : String(err)),
        },
        data: null,
      };
    }

    let parsed = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: {
          code: `UPSTREAM_HTTP_${res.status}`,
          status: res.status,
          message: redactSecrets(parsed?.message ?? parsed?.error ?? rawText.slice(0, 200) ?? `HTTP ${res.status}`),
        },
        data: null,
      };
    }

    if (parsed === null || typeof parsed !== "object") {
      return {
        ok: false,
        status: res.status,
        error: {
          code: "UPSTREAM_INVALID_JSON",
          status: res.status,
          message: "Upstream returned non-JSON response.",
        },
        data: null,
      };
    }

    return { ok: true, status: res.status, error: null, data: parsed };
  }

  checkInvoiceVendorRisk(request) {
    return this.#requestJson("/risk/invoice-check", { method: "POST", body: request });
  }

  checkBusinessRisk(request) {
    return this.#requestJson("/risk/lookup", { method: "POST", body: request });
  }

  assessRegulatoryImpact(request) {
    return this.#requestJson("/compliance/impact", { method: "POST", body: request });
  }

  searchCaseLaw(query = {}) {
    return this.#requestJson("/case-law", { method: "GET", query });
  }

  /**
   * Browse the canonical DOS Legal Core catalog (`GET /v1/law/catalog`).
   *
   * - Validates `q` client-side (trim, omit whitespace-only, reject > 160 chars
   *   with HTTP 400 BEFORE issuing any upstream HTTP call).
   * - Propagates `degraded: true` with `degraded_warning` and `Cache-Control: no-store`.
   * - Marks VBHN consolidated texts as non-operative editorial references.
   */
  async browseCatalog(params = {}) {
    const normalized = normalizeCatalogQuery(params);
    if (!normalized.valid) {
      return {
        ok: false,
        status: 400,
        headers: { "Cache-Control": "no-store" },
        error: {
          code: normalized.code,
          status: 400,
          message: normalized.message,
        },
        data: null,
      };
    }

    const res = await this.#requestJson("/catalog", { method: "GET", query: normalized.query });
    if (!res.ok) {
      return {
        ok: false,
        status: 502,
        headers: { "Cache-Control": "no-store" },
        error: res.error,
        data: null,
      };
    }

    const degraded = res.data?.degraded === true;
    const degradedWarning = degraded ? CATALOG_DEGRADED_WARNING : null;
    const headers = degraded ? { "Cache-Control": "no-store" } : {};
    const items = annotateCatalogItems(res.data?.items);

    return {
      ok: true,
      status: res.status,
      headers,
      error: null,
      data: {
        ...res.data,
        items,
        has_vbhn_references: items.some((item) => item.is_vbhn),
        degraded,
        degraded_warning: degradedWarning,
      },
    };
  }

  /**
   * Handle `GET /v1/erp/catalog` HTTP requests for MISA / Bravo ERP integrations.
   * Rejects `q > 160` chars with HTTP 400 before calling upstream and sets
   * `Cache-Control: no-store` whenever `degraded === true`.
   */
  async handleCatalogHttpRequest(req, res) {
    const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (parsedUrl.pathname !== "/v1/erp/catalog") {
      res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: "Route not found." } }));
      return;
    }
    if ((req.method ?? "GET").toUpperCase() !== "GET") {
      res.writeHead(405, {
        "Content-Type": "application/json; charset=utf-8",
        Allow: "GET",
      });
      res.end(
        JSON.stringify({
          ok: false,
          error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported on /v1/erp/catalog." },
        }),
      );
      return;
    }

    const params = {};
    for (const key of ["q", "domain", "doc_type", "status", "year", "page", "limit"]) {
      const value = parsedUrl.searchParams.get(key);
      if (value !== null) {
        params[key] = value;
      }
    }

    const result = await this.browseCatalog(params);
    const responseHeaders = {
      "Content-Type": "application/json; charset=utf-8",
      ...result.headers,
    };

    if (!result.ok) {
      res.writeHead(result.status ?? 502, responseHeaders);
      res.end(JSON.stringify({ ok: false, error: result.error }));
      return;
    }

    res.writeHead(200, responseHeaders);
    res.end(JSON.stringify({ ...result.data, ok: true }));
  }

  /**
   * Search Vietnam HS codes & tariff summary (`GET /v1/law/hs-codes`).
   * Validates `q`, `chapter`, `level`, `regime`, `as_of`, `page`, and `limit`
   * before issuing any upstream HTTP request and attaches bilingual disclaimers.
   */
  async searchHsCodes(params = {}) {
    const normalized = normalizeHsSearchQuery(params);
    if (!normalized.valid) {
      return {
        ok: false,
        status: 400,
        headers: { "Cache-Control": "no-store" },
        error: {
          code: normalized.code,
          status: 400,
          message: normalized.message,
        },
        data: null,
        disclaimer: HS_NON_ADVICE_DISCLAIMER,
      };
    }

    const res = await this.#requestJson("/hs-codes", { method: "GET", query: normalized.query });
    if (!res.ok) {
      return {
        ok: false,
        status: 502,
        headers: { "Cache-Control": "no-store" },
        error: res.error,
        data: null,
        disclaimer: HS_NON_ADVICE_DISCLAIMER,
      };
    }

    return {
      ok: true,
      status: res.status,
      headers: {},
      error: null,
      data: {
        ...res.data,
        disclaimer: HS_NON_ADVICE_DISCLAIMER,
      },
      disclaimer: HS_NON_ADVICE_DISCLAIMER,
    };
  }

  /**
   * Fetch HS code detail and MFN/FTA/VAT/SCT tariff rates (`GET /v1/law/hs-codes/{code}`).
   */
  async getHsCodeDetail(code, options = {}) {
    const normalized = normalizeHsDetailOptions(code, options);
    if (!normalized.valid) {
      return {
        ok: false,
        status: 400,
        headers: { "Cache-Control": "no-store" },
        error: {
          code: normalized.code,
          status: 400,
          message: normalized.message,
        },
        data: null,
        disclaimer: HS_NON_ADVICE_DISCLAIMER,
      };
    }

    const res = await this.#requestJson(`/hs-codes/${encodeURIComponent(normalized.hsCode)}`, {
      method: "GET",
      query: Object.keys(normalized.query).length > 0 ? normalized.query : undefined,
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status === 404 ? 404 : 502,
        headers: { "Cache-Control": "no-store" },
        error: res.error,
        data: null,
        disclaimer: HS_NON_ADVICE_DISCLAIMER,
      };
    }

    return {
      ok: true,
      status: res.status,
      headers: {},
      error: null,
      data: {
        ...res.data,
        disclaimer: HS_NON_ADVICE_DISCLAIMER,
      },
      disclaimer: HS_NON_ADVICE_DISCLAIMER,
    };
  }

  /**
   * Calculate Vietnam import duty, SCT, VAT, and landed cost (`POST /v1/law/hs-codes/calculate`).
   * Validates HS code, CIF value, currency/exchange rate, regime, VAT/SCT rates, and as_of date
   * before issuing any upstream HTTP request.
   */
  async calculateHsTariff(payload = {}) {
    const normalized = normalizeHsCalculateRequest(payload);
    if (!normalized.valid) {
      return {
        ok: false,
        status: 400,
        headers: { "Cache-Control": "no-store" },
        error: {
          code: normalized.code,
          status: 400,
          message: normalized.message,
        },
        data: null,
        disclaimer: HS_NON_ADVICE_DISCLAIMER,
      };
    }

    const res = await this.#requestJson("/hs-codes/calculate", {
      method: "POST",
      body: normalized.body,
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status === 404 ? 404 : 502,
        headers: { "Cache-Control": "no-store" },
        error: res.error,
        data: null,
        disclaimer: HS_NON_ADVICE_DISCLAIMER,
      };
    }

    return {
      ok: true,
      status: res.status,
      headers: {},
      error: null,
      data: {
        ...res.data,
        disclaimer: HS_NON_ADVICE_DISCLAIMER,
      },
      disclaimer: HS_NON_ADVICE_DISCLAIMER,
    };
  }

  /**
   * Search Vietnam Administrative Procedures (TTHC) (`GET /v1/law/procedures`).
   * Validates `q`, `level`, `agency_code`, `category`, `full_process`, `page`, and
   * `page_size` before HTTP, strictly allowlists `https://dichvucong.gov.vn/` source URLs,
   * and attaches bilingual EN/VI non-professional-advice disclaimers.
   */
  async searchProcedures(params = {}) {
    const normalized = normalizeProcedureSearchQuery(params);
    if (!normalized.valid) {
      return {
        ok: false,
        status: 400,
        headers: { "Cache-Control": "no-store" },
        error: {
          code: normalized.code,
          status: 400,
          message: normalized.message,
        },
        data: null,
        disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
      };
    }

    const res = await this.#requestJson("/procedures", {
      method: "GET",
      query: Object.keys(normalized.query).length > 0 ? normalized.query : undefined,
    });
    if (!res.ok) {
      return {
        ok: false,
        status: 502,
        headers: { "Cache-Control": "no-store" },
        error: res.error,
        data: null,
        disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
      };
    }

    const items = Array.isArray(res.data?.items)
      ? res.data.items.map((item) => sanitizeProcedureSummary(item))
      : [];

    return {
      ok: true,
      status: res.status,
      headers: {},
      error: null,
      data: {
        ...res.data,
        items,
        has_any_drift_alert: items.some((item) => Boolean(item?.has_drift_alert)),
        disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
      },
      disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
    };
  }

  /**
   * Fetch full Administrative Procedure (TTHC) detail & legal-basis drift alerts
   * (`GET /v1/law/procedures/{codeOrSlug}`).
   * Enforces strict `ProcedureCodeOrSlug` and `https://dichvucong.gov.vn/` validation,
   * extracts structured `drift_alerts`, renders XSS-safe `chatter_html`, and attaches
   * bilingual EN/VI non-professional-advice disclaimers.
   */
  async getProcedureDetail(codeOrSlug, options = {}) {
    const normalized = normalizeProcedureDetailOptions(codeOrSlug, options);
    if (!normalized.valid) {
      return {
        ok: false,
        status: 400,
        headers: { "Cache-Control": "no-store" },
        error: {
          code: normalized.code,
          status: 400,
          message: normalized.message,
        },
        data: null,
        disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
      };
    }

    const res = await this.#requestJson(
      `/procedures/${encodeURIComponent(normalized.codeOrSlug)}`,
      {
        method: "GET",
        query: Object.keys(normalized.query).length > 0 ? normalized.query : undefined,
      },
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status === 404 ? 404 : 502,
        headers: { "Cache-Control": "no-store" },
        error: res.error,
        data: null,
        disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
      };
    }

    const safeSourceUrl = sanitizeDvcqgSourceUrl(res.data?.source_url);
    const driftAlerts = extractProcedureDriftAlerts(res.data);
    const hasDriftAlert = Boolean(res.data?.has_drift_alert) || driftAlerts.length > 0;
    const unlinkedLegalBasisCount = countUnlinkedLegalBases(res.data);
    const enriched = {
      ...res.data,
      source_url: safeSourceUrl,
      source_url_verified: safeSourceUrl !== null,
      has_drift_alert: hasDriftAlert,
      drift_alert_count: driftAlerts.length,
      drift_alerts: driftAlerts,
      unlinked_legal_basis_count: unlinkedLegalBasisCount,
      human_review_required: hasDriftAlert || unlinkedLegalBasisCount > 0,
      disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
    };
    enriched.chatter_html = formatProcedureDetailHtml(enriched);

    return {
      ok: true,
      status: res.status,
      headers: {},
      error: null,
      data: enriched,
      disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
    };
  }

  async #readBoundedJsonBody(req) {
    const chunks = [];
    let total = 0;
    let oversized = false;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_HS_HTTP_BODY_BYTES) {
        oversized = true;
        break;
      }
      chunks.push(buf);
    }
    if (oversized) {
      return {
        ok: false,
        status: 413,
        closeConnection: true,
        error: {
          code: "PAYLOAD_TOO_LARGE",
          message: `Request body exceeds ${MAX_HS_HTTP_BODY_BYTES} bytes.`,
        },
      };
    }
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    if (!raw) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_JSON", message: "Request body must be a JSON object." },
      };
    }
    try {
      const parsed = JSON.parse(raw);
      return { ok: true, status: 200, data: parsed };
    } catch {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_JSON", message: "Request body is not valid JSON." },
      };
    }
  }

  /**
   * Dispatch ERP HTTP requests for:
   *   - `GET  /v1/erp/catalog`
   *   - `GET  /v1/erp/hs-codes`
   *   - `GET  /v1/erp/hs-codes/:code`
   *   - `POST /v1/erp/hs-codes/calculate`
   *   - `GET  /v1/erp/procedures`
   *   - `GET  /v1/erp/procedures/:codeOrSlug`
   */
  async handleHttpRequest(req, res) {
    const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const method = (req.method ?? "GET").toUpperCase();
    const pathname = parsedUrl.pathname;

    if (pathname === "/v1/erp/catalog") {
      return this.handleCatalogHttpRequest(req, res);
    }

    if (pathname === "/v1/erp/hs-codes") {
      if (method !== "GET") {
        res.writeHead(405, { "Content-Type": "application/json; charset=utf-8", Allow: "GET" });
        res.end(
          JSON.stringify({
            ok: false,
            error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported on /v1/erp/hs-codes." },
            disclaimer: HS_NON_ADVICE_DISCLAIMER,
          }),
        );
        return;
      }
      const params = {};
      for (const key of ["q", "chapter", "level", "regime", "as_of", "page", "limit"]) {
        const value = parsedUrl.searchParams.get(key);
        if (value !== null) params[key] = value;
      }
      const result = await this.searchHsCodes(params);
      const responseHeaders = { "Content-Type": "application/json; charset=utf-8", ...result.headers };
      if (!result.ok) {
        res.writeHead(result.status ?? 502, responseHeaders);
        res.end(JSON.stringify({ ok: false, error: result.error, disclaimer: result.disclaimer }));
        return;
      }
      res.writeHead(200, responseHeaders);
      res.end(JSON.stringify({ ...result.data, ok: true }));
      return;
    }

    if (pathname === "/v1/erp/hs-codes/calculate") {
      if (method !== "POST") {
        res.writeHead(405, { "Content-Type": "application/json; charset=utf-8", Allow: "POST" });
        res.end(
          JSON.stringify({
            ok: false,
            error: {
              code: "METHOD_NOT_ALLOWED",
              message: "Only POST is supported on /v1/erp/hs-codes/calculate.",
            },
            disclaimer: HS_NON_ADVICE_DISCLAIMER,
          }),
        );
        return;
      }
      const bodyRes = await this.#readBoundedJsonBody(req);
      if (!bodyRes.ok) {
        res.writeHead(bodyRes.status, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          ...(bodyRes.closeConnection ? { Connection: "close" } : {}),
        });
        res.end(JSON.stringify({ ok: false, error: bodyRes.error, disclaimer: HS_NON_ADVICE_DISCLAIMER }));
        return;
      }
      const result = await this.calculateHsTariff(bodyRes.data);
      const responseHeaders = { "Content-Type": "application/json; charset=utf-8", ...result.headers };
      if (!result.ok) {
        res.writeHead(result.status ?? 502, responseHeaders);
        res.end(JSON.stringify({ ok: false, error: result.error, disclaimer: result.disclaimer }));
        return;
      }
      res.writeHead(200, responseHeaders);
      res.end(JSON.stringify({ ...result.data, ok: true }));
      return;
    }

    if (pathname.startsWith("/v1/erp/hs-codes/")) {
      if (method !== "GET") {
        res.writeHead(405, { "Content-Type": "application/json; charset=utf-8", Allow: "GET" });
        res.end(
          JSON.stringify({
            ok: false,
            error: {
              code: "METHOD_NOT_ALLOWED",
              message: "Only GET is supported on /v1/erp/hs-codes/{code}.",
            },
            disclaimer: HS_NON_ADVICE_DISCLAIMER,
          }),
        );
        return;
      }
      const rawSegment = pathname.slice("/v1/erp/hs-codes/".length);
      if (rawSegment.includes("/")) {
        res.writeHead(400, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(
          JSON.stringify({
            ok: false,
            error: { code: "INVALID_HS_CODE", message: "Invalid HS code path segment." },
            disclaimer: HS_NON_ADVICE_DISCLAIMER,
          }),
        );
        return;
      }
      let decodedCode;
      try {
        decodedCode = decodeURIComponent(rawSegment);
      } catch {
        res.writeHead(400, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(
          JSON.stringify({
            ok: false,
            error: { code: "INVALID_HS_CODE", message: "Malformed percent-encoding in HS code." },
            disclaimer: HS_NON_ADVICE_DISCLAIMER,
          }),
        );
        return;
      }
      const options = {};
      for (const key of ["regime", "as_of"]) {
        const value = parsedUrl.searchParams.get(key);
        if (value !== null) options[key] = value;
      }
      const result = await this.getHsCodeDetail(decodedCode, options);
      const responseHeaders = { "Content-Type": "application/json; charset=utf-8", ...result.headers };
      if (!result.ok) {
        res.writeHead(result.status ?? 502, responseHeaders);
        res.end(JSON.stringify({ ok: false, error: result.error, disclaimer: result.disclaimer }));
        return;
      }
      res.writeHead(200, responseHeaders);
      res.end(JSON.stringify({ ...result.data, ok: true }));
      return;
    }

    if (pathname === "/v1/erp/procedures") {
      if (method !== "GET") {
        res.writeHead(405, { "Content-Type": "application/json; charset=utf-8", Allow: "GET" });
        res.end(
          JSON.stringify({
            ok: false,
            error: {
              code: "METHOD_NOT_ALLOWED",
              message: "Only GET is supported on /v1/erp/procedures.",
            },
            disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
          }),
        );
        return;
      }
      const params = {};
      for (const key of ["q", "level", "agency_code", "category", "full_process", "page", "page_size"]) {
        const value = parsedUrl.searchParams.get(key);
        if (value !== null) params[key] = value;
      }
      const result = await this.searchProcedures(params);
      const responseHeaders = { "Content-Type": "application/json; charset=utf-8", ...result.headers };
      if (!result.ok) {
        res.writeHead(result.status ?? 502, responseHeaders);
        res.end(JSON.stringify({ ok: false, error: result.error, disclaimer: result.disclaimer }));
        return;
      }
      res.writeHead(200, responseHeaders);
      res.end(JSON.stringify({ ...result.data, ok: true }));
      return;
    }

    if (pathname.startsWith("/v1/erp/procedures/")) {
      if (method !== "GET") {
        res.writeHead(405, { "Content-Type": "application/json; charset=utf-8", Allow: "GET" });
        res.end(
          JSON.stringify({
            ok: false,
            error: {
              code: "METHOD_NOT_ALLOWED",
              message: "Only GET is supported on /v1/erp/procedures/{codeOrSlug}.",
            },
            disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
          }),
        );
        return;
      }
      const rawSegment = pathname.slice("/v1/erp/procedures/".length);
      if (rawSegment.includes("/")) {
        res.writeHead(400, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(
          JSON.stringify({
            ok: false,
            error: {
              code: "INVALID_PROCEDURE_CODE_OR_SLUG",
              message: "Invalid procedure codeOrSlug path segment.",
            },
            disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
          }),
        );
        return;
      }
      let decodedCode;
      try {
        decodedCode = decodeURIComponent(rawSegment);
      } catch {
        res.writeHead(400, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(
          JSON.stringify({
            ok: false,
            error: {
              code: "INVALID_PROCEDURE_CODE_OR_SLUG",
              message: "Malformed percent-encoding in procedure codeOrSlug.",
            },
            disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
          }),
        );
        return;
      }
      const options = {};
      const asOfDate = parsedUrl.searchParams.get("as_of_date");
      if (asOfDate !== null) options.as_of_date = asOfDate;
      const result = await this.getProcedureDetail(decodedCode, options);
      const responseHeaders = { "Content-Type": "application/json; charset=utf-8", ...result.headers };
      if (!result.ok) {
        res.writeHead(result.status ?? 502, responseHeaders);
        res.end(JSON.stringify({ ok: false, error: result.error, disclaimer: result.disclaimer }));
        return;
      }
      res.writeHead(200, responseHeaders);
      res.end(JSON.stringify({ ...result.data, ok: true }));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: "Route not found." } }));
  }

  async #evaluateNormalizedRecord(normalization) {
    if (!normalization.valid) {
      return evaluateAccountingGate({ kind: normalization.kind, normalization });
    }
    const result =
      normalization.kind === "invoice"
        ? await this.checkInvoiceVendorRisk(normalization.invoiceCheckRequest)
        : await this.checkBusinessRisk(normalization.businessRiskRequest);

    if (!result.ok) {
      return evaluateAccountingGate({
        kind: normalization.kind,
        normalization,
        upstreamError: result.error,
      });
    }

    return evaluateAccountingGate({
      kind: normalization.kind,
      normalization,
      response: result.data,
    });
  }

  async #handleErpWebhook({ erp, rawBody, headers, secret }) {
    const headerNames =
      erp === "misa"
        ? ["x-misa-signature", "x-erp-signature"]
        : ["x-bravo-signature", "x-erp-signature"];

    const verification = verifyErpWebhookSignature({ secret, rawBody, headers, headerNames });
    if (!verification.ok) {
      return {
        ok: false,
        status: verification.code === "ERP_SECRET_INVALID" ? 500 : 401,
        code: verification.code,
        message: verification.message,
        gate: {
          decision: "HOLD",
          block_posting: true,
          risk_level: "CRITICAL",
          reasons: [verification.code],
        },
      };
    }

    let payload;
    try {
      const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody);
      payload = JSON.parse(bodyStr);
    } catch {
      return {
        ok: false,
        status: 400,
        code: "ERP_BODY_INVALID_JSON",
        message: "ERP webhook payload is not valid JSON.",
        gate: {
          decision: "HOLD",
          block_posting: true,
          risk_level: "CRITICAL",
          reasons: ["ERP_BODY_INVALID_JSON"],
        },
      };
    }

    const normalization = erp === "misa" ? normalizeMisaPayload(payload) : normalizeBravoPayload(payload);
    const gate = await this.#evaluateNormalizedRecord(normalization);
    return {
      ok: true,
      status: 200,
      code: "OK",
      normalization,
      gate,
    };
  }

  handleMisaWebhook({ rawBody, headers, secret }) {
    return this.#handleErpWebhook({ erp: "misa", rawBody, headers, secret });
  }

  handleBravoWebhook({ rawBody, headers, secret }) {
    return this.#handleErpWebhook({ erp: "bravo", rawBody, headers, secret });
  }

  async processBatch(records, erp = "misa") {
    if (!Array.isArray(records)) {
      throw new Error("records must be an array.");
    }
    const normalizer = erp === "bravo" ? normalizeBravoPayload : normalizeMisaPayload;
    const results = [];
    for (const record of records) {
      const normalization = normalizer(record);
      const gate = await this.#evaluateNormalizedRecord(normalization);
      results.push({ normalization, gate });
    }
    return results;
  }

  /**
   * Handle inbound DOS Legal Watch webhooks.
   * For tax/accounting/e-invoice law updates, automatically enriches with:
   *   - POST /v1/law/compliance/impact (preserving VBHN vs operative amending act separation)
   *   - GET  /v1/law/case-law (validating https://anle.toaan.gov.vn/ & status)
   */
  async handleLegalWatchWebhook({
    rawBody,
    headers,
    secret,
    nowMs = Date.now(),
    toleranceSeconds = DEFAULT_REPLAY_TOLERANCE_SECONDS,
    entityProfile = { entity_type: "sme", tax_method: "deduction" },
    dateA = null,
    dateB = null,
  }) {
    const verification = verifyDosLegalWatchWebhook({
      secret,
      rawBody,
      headers,
      replayCache: this.replayCache,
      nowMs,
      toleranceSeconds,
    });

    if (!verification.ok) {
      return {
        ok: false,
        status: verification.status,
        code: verification.code,
        message: verification.message,
      };
    }

    const event = verification.event;
    const domains = Array.isArray(event?.domains) ? event.domains : [];
    const isTaxAccountingEvent =
      domains.some((d) => TAX_ACCOUNTING_DOMAINS.has(String(d).toLowerCase())) &&
      typeof event?.event_type === "string" &&
      event.event_type.startsWith("legal.");

    let complianceImpact = null;
    let vbhnSeparation = null;
    let caseLaw = [];
    const enrichmentWarnings = [];

    if (isTaxAccountingEvent && (event.doc_uri || event.node_uri)) {
      const targetDateB =
        normalizeIsoDate(dateB) ??
        normalizeIsoDate(event.effective_from) ??
        new Date(nowMs).toISOString().slice(0, 10);
      const targetDateA =
        normalizeIsoDate(dateA) ??
        new Date(Date.parse(`${targetDateB}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

      const impactRequest = {
        date_a: targetDateA <= targetDateB ? targetDateA : targetDateB,
        date_b: targetDateB,
        entity_profile: entityProfile,
      };
      if (event.node_uri) {
        impactRequest.node_uri = event.node_uri;
      } else {
        impactRequest.doc_uri = event.doc_uri;
      }
      if (domains.length > 0) {
        impactRequest.domains = domains;
      }

      const [impactRes, caseLawRes] = await Promise.all([
        this.assessRegulatoryImpact(impactRequest),
        this.searchCaseLaw({
          doc_uri: event.doc_uri,
          domain: "thue-tai-chinh",
          limit: 10,
        }),
      ]);

      if (impactRes.ok) {
        complianceImpact = impactRes.data;
        vbhnSeparation = extractVbhnSeparation(impactRes.data);
      } else {
        enrichmentWarnings.push(`COMPLIANCE_IMPACT_UNAVAILABLE:${impactRes.error.code}`);
      }

      if (caseLawRes.ok) {
        caseLaw = sanitizeCaseLawItems(caseLawRes.data);
      } else {
        enrichmentWarnings.push(`CASE_LAW_UNAVAILABLE:${caseLawRes.error.code}`);
      }
    }

    return {
      ok: true,
      status: 200,
      code: "OK",
      deliveryId: verification.deliveryId,
      timestamp: verification.timestamp,
      event,
      enrichment: {
        tax_accounting_enriched: isTaxAccountingEvent,
        compliance_impact: complianceImpact,
        vbhn_separation: vbhnSeparation,
        case_law: caseLaw,
        warnings: enrichmentWarnings,
      },
    };
  }
}

export function createErpLegalAdapter(config) {
  return new ErpLegalAdapter(config);
}

/**
 * Standalone helper to browse `GET /v1/law/catalog` using an existing adapter or config.
 */
export async function browseCatalog(adapterOrConfig, params = {}) {
  const adapter =
    adapterOrConfig instanceof ErpLegalAdapter
      ? adapterOrConfig
      : new ErpLegalAdapter(adapterOrConfig);
  return adapter.browseCatalog(params);
}

/**
 * Standalone helpers for HS Code lookup & FTA customs duty calculation.
 */
export async function searchHsCodes(adapterOrConfig, params = {}) {
  const adapter =
    adapterOrConfig instanceof ErpLegalAdapter
      ? adapterOrConfig
      : new ErpLegalAdapter(adapterOrConfig);
  return adapter.searchHsCodes(params);
}

export async function getHsCodeDetail(adapterOrConfig, code, options = {}) {
  const adapter =
    adapterOrConfig instanceof ErpLegalAdapter
      ? adapterOrConfig
      : new ErpLegalAdapter(adapterOrConfig);
  return adapter.getHsCodeDetail(code, options);
}

export async function calculateHsTariff(adapterOrConfig, payload = {}) {
  const adapter =
    adapterOrConfig instanceof ErpLegalAdapter
      ? adapterOrConfig
      : new ErpLegalAdapter(adapterOrConfig);
  return adapter.calculateHsTariff(payload);
}

/**
 * Standalone helpers for Administrative Procedures (TTHC) & Legal-Basis Drift lookup.
 */
export async function searchProcedures(adapterOrConfig, params = {}) {
  const adapter =
    adapterOrConfig instanceof ErpLegalAdapter
      ? adapterOrConfig
      : new ErpLegalAdapter(adapterOrConfig);
  return adapter.searchProcedures(params);
}

export async function getProcedureDetail(adapterOrConfig, codeOrSlug, options = {}) {
  const adapter =
    adapterOrConfig instanceof ErpLegalAdapter
      ? adapterOrConfig
      : new ErpLegalAdapter(adapterOrConfig);
  return adapter.getProcedureDetail(codeOrSlug, options);
}

/**
 * Create a zero-dependency Node `http.Server` exposing:
 *   - `GET  /v1/erp/catalog`
 *   - `GET  /v1/erp/hs-codes`
 *   - `GET  /v1/erp/hs-codes/{code}`
 *   - `POST /v1/erp/hs-codes/calculate`
 *   - `GET  /v1/erp/procedures`
 *   - `GET  /v1/erp/procedures/{codeOrSlug}`
 * backed by the provided `ErpLegalAdapter`.
 */
export function createErpHttpServer(adapterOrConfig) {
  const adapter =
    adapterOrConfig instanceof ErpLegalAdapter
      ? adapterOrConfig
      : new ErpLegalAdapter(adapterOrConfig);
  return http.createServer((req, res) => {
    void adapter.handleHttpRequest(req, res).catch((err) => {
      if (!res.headersSent) {
        res.writeHead(500, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(
          JSON.stringify({
            ok: false,
            error: {
              code: "INTERNAL_ERROR",
              message: redactSecrets(err instanceof Error ? err.message : String(err)),
            },
          }),
        );
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });
}
