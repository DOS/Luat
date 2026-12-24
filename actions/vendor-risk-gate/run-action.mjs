#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_RECORDS = 500;
const MAX_HS_CODES = 100;
const MAX_PROCEDURE_CODES = 100;
const MAX_HS_CODE_RAW_LENGTH = 32;
const MAX_PROCEDURE_CODE_LENGTH = 200;
const MAX_URL_LENGTH = 2048;
const MAX_SUMMARY_ROWS = 100;
const REQUEST_TIMEOUT_MS = 30_000;

export const MST_REGEX = /^(?:\d{10}|\d{10}-\d{3}|\d{12})$/;
export const HS_CODE_RAW_ALLOWED_RE = /^[0-9. ]+$/;
export const HS_CODE_NORMALIZED_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
export const TTHC_PROCEDURE_CODE_RE = /^[1-9]\.\d{6}(?:\.[A-Za-z0-9]{1,12}){0,5}$/;
export const PROCEDURE_CODE_OR_SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
export const DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ASCII_CONTROL_RE = /[\x00-\x1f\x7f]/;
const WHITESPACE_RE = /\s/;
const ALLOWED_FAIL_LEVELS = new Set(["medium", "high", "critical"]);
const ALLOWED_INVOICE_TYPES = new Set(["vat_einvoice", "sales_einvoice", "pos_cash_register"]);
const VALID_PROCEDURE_DRIFT_SEVERITIES = new Set([
  "expired",
  "partially_repealed",
  "amended",
  "not_yet_effective",
]);

export const NON_PROFESSIONAL_ADVICE_DISCLAIMER = Object.freeze({
  en: "Not legal advice, not tax advice, and not professional advice. Vendor MST risk bulletins, HS/FTA tariff classifications, and DVCQG administrative procedure (TTHC) sub-license checks are informational only; verify current filings directly on https://dichvucong.gov.vn/ or with Vietnam Customs / tax authorities and consult qualified counsel (human_review_required: true).",
  vi: "Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Kết quả kiểm tra rủi ro MST nhà cung cấp, phân loại mã HS/FTA và thủ tục hành chính (TTHC) giấy phép con chỉ mang tính tham khảo; vui lòng đối chiếu trực tiếp trên Cổng Dịch vụ công Quốc gia (https://dichvucong.gov.vn/) hoặc cơ quan Hải quan / cơ quan thuế và tham vấn chuyên gia có thẩm quyền.",
});

export const OFFLINE_HS_CODE_FIXTURES = Object.freeze({
  "84713020": Object.freeze({
    code: "84713020",
    code_formatted: "8471.30.20",
    description_vi: "Máy tính xách tay (laptop), trọng lượng không quá 10 kg",
    mfn_rate_pct: 0,
    best_fta_regime: "EVFTA",
    best_fta_rate_pct: 0,
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
  }),
  "09012110": Object.freeze({
    code: "09012110",
    code_formatted: "0901.21.10",
    description_vi: "Cà phê đã rang, chưa khử chất cafein, chưa xay",
    mfn_rate_pct: 30,
    best_fta_regime: "ATIGA",
    best_fta_rate_pct: 5,
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
  }),
  "85171300": Object.freeze({
    code: "85171300",
    code_formatted: "8517.13.00",
    description_vi: "Điện thoại thông minh (smartphones)",
    mfn_rate_pct: 0,
    best_fta_regime: "EVFTA",
    best_fta_rate_pct: 0,
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
  }),
  "87032391": Object.freeze({
    code: "87032391",
    code_formatted: "8703.23.91",
    description_vi: "Ô tô chở người loại khác, dung tích xi lanh từ 1.500 cc đến 3.000 cc",
    mfn_rate_pct: 70,
    best_fta_regime: "ATIGA",
    best_fta_rate_pct: 0,
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
  }),
});

export const OFFLINE_PROCEDURE_FIXTURES = Object.freeze({
  "1.004602": Object.freeze({
    procedure_code: "1.004602",
    name: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
    state: "PUBLISHED",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
    has_drift_alert: false,
    legal_bases: [
      {
        doc_number: "09/2017/QH14",
        effectiveness_status: "effective",
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
    ],
  }),
  "1.001193": Object.freeze({
    procedure_code: "1.001193",
    name: "Đăng ký khai sinh",
    state: "PUBLISHED",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
    has_drift_alert: false,
    legal_bases: [
      {
        doc_number: "60/2014/QH13",
        effectiveness_status: "effective",
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
    ],
  }),
  "2.002043": Object.freeze({
    procedure_code: "2.002043",
    name: "Đăng ký thành lập công ty cổ phần",
    state: "UPDATED",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
    has_drift_alert: true,
    legal_bases: [
      {
        doc_number: "01/2021/NĐ-CP",
        effectiveness_status: "expired",
        drift_alert: true,
        drift_severity: "expired",
        drift_message:
          "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01); confirm latest filing checklist on DVCQG.",
      },
    ],
  }),
  "2.002043.H26": Object.freeze({
    procedure_code: "2.002043.H26",
    name: "Đăng ký thành lập công ty cổ phần (cấp tỉnh)",
    state: "UPDATED",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
    has_drift_alert: true,
    legal_bases: [
      {
        doc_number: "01/2021/NĐ-CP",
        effectiveness_status: "expired",
        drift_alert: true,
        drift_severity: "expired",
        drift_message:
          "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01); confirm latest filing checklist on DVCQG.",
      },
    ],
  }),
});
const ALLOWED_ANNOTATION_PROPS = new Set([
  "file",
  "line",
  "endLine",
  "col",
  "endColumn",
  "title",
]);

const RISK_RANK = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

const CRITICAL_INVOICE_NOTICE_TYPES = new Set([
  "tax_high_risk_invoice",
  "tax_abandoned_address",
  "tax_status_03_ceased",
  "tax_invoice_suspension",
]);

const CRITICAL_TAX_STATUS_CODES = new Set(["01", "03", "06"]);

const NON_ADVERSE_NOTICE_TYPES = new Set(["tax_invoice_suspension_lifted"]);

const KNOWN_BUSINESS_OVERALL_STATUSES = new Set([
  "no_adverse_record",
  "tax_status_abnormal",
  "status_unverified",
  "adverse_bulletin_recorded",
  "not_found",
]);

const KNOWN_INVOICE_VERDICTS = new Set([
  "no_notice_recorded_verify_directly",
  "issued_before_notice",
  "issued_during_adverse_notice_window",
  "seller_status_abnormal_date_unknown",
  "seller_status_unverified",
  "seller_not_found",
  "verification_required_unapproved_rule",
]);

/**
 * Redacts API keys, Bearer tokens, and webhook secrets from log/summary strings.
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
 * Escapes GitHub Actions workflow command property values (`%`, CR, LF, `:`, `,`).
 */
export function escapeAnnotationProperty(value) {
  return String(value ?? "")
    .replace(/%/g, "%25")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A")
    .replace(/:/g, "%3A")
    .replace(/,/g, "%2C");
}

/**
 * Escapes GitHub Actions workflow command message data (`%`, CR, LF).
 */
export function escapeAnnotationData(value) {
  return String(value ?? "")
    .replace(/%/g, "%25")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A");
}

/**
 * Formats a GitHub Actions workflow command (`::error`, `::warning`, `::notice`).
 */
export function formatAnnotation(level, message, props = {}) {
  const propPairs = [];
  for (const [key, val] of Object.entries(props)) {
    if (!ALLOWED_ANNOTATION_PROPS.has(key) || val === undefined || val === null || val === "") {
      continue;
    }
    propPairs.push(`${key}=${escapeAnnotationProperty(val)}`);
  }
  const propsStr = propPairs.length > 0 ? ` ${propPairs.join(",")}` : "";
  return `::${level}${propsStr}::${escapeAnnotationData(message)}`;
}

function sanitizeSingleLineError(text, extraSecrets = []) {
  return redactSecrets(String(text ?? ""), extraSecrets)
    .replace(/[\r\n]+/g, " ")
    .trim();
}

function escapeMarkdownCell(value) {
  return String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\|/g, "\\|")
    .replace(/`/g, "\\`")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .trim();
}

function formatSafeMarkdownUrl(rawUrl) {
  return new URL(rawUrl).href
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29")
    .replace(/\[/g, "%5B")
    .replace(/\]/g, "%5D")
    .replace(/\|/g, "%7C")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E");
}

export function isValidMst(raw) {
  return typeof raw === "string" && MST_REGEX.test(raw.trim());
}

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

function isPrivateIpv4Octets(a, b) {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function parseDottedIpv4(host) {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const nums = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

/**
 * Returns true if the hostname is a cloud metadata, link-local, or private RFC1918/ULA IP literal.
 */
export function isSsrfBlockedHost(hostname) {
  if (typeof hostname !== "string" || hostname.length === 0) {
    return true;
  }
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (
    normalized === "metadata.google.internal" ||
    normalized === "metadata.goog" ||
    normalized === "metadata" ||
    normalized === "instance-data"
  ) {
    return true;
  }
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(normalized)) {
    return true;
  }
  const ipv4 = parseDottedIpv4(normalized);
  if (ipv4) {
    return isPrivateIpv4Octets(ipv4[0], ipv4[1]);
  }
  if (normalized.includes(":")) {
    if (
      normalized === "::" ||
      normalized === "::1" ||
      normalized === "0:0:0:0:0:0:0:0" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") ||
      normalized.startsWith("fea") ||
      normalized.startsWith("feb")
    ) {
      return true;
    }
    const v4MappedDotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(normalized);
    if (v4MappedDotted) {
      const mapped = parseDottedIpv4(v4MappedDotted[1]);
      return mapped ? isPrivateIpv4Octets(mapped[0], mapped[1]) : true;
    }
    const v4MappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
    if (v4MappedHex) {
      const hi = Number.parseInt(v4MappedHex[1], 16);
      const a = (hi >> 8) & 0xff;
      const b = hi & 0xff;
      return isPrivateIpv4Octets(a, b);
    }
  }
  return false;
}

/**
 * Allows public HTTPS URLs or local loopback HTTP URLs without embedded credentials,
 * query strings, fragments, or private/link-local/metadata IP literals.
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
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (parsed.protocol === "http:") {
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  }
  if (parsed.protocol === "https:") {
    if (host === "localhost" || isSsrfBlockedHost(host)) {
      return false;
    }
    return true;
  }
  return false;
}

/**
 * Normalizes a raw HS code input by trimming, stripping `.` and ASCII spaces,
 * and validating strict 2/4/6/8 ASCII digits. Returns `null` if invalid.
 */
export function normalizeHsCodeInput(raw) {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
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

export function isValidHsCode(raw) {
  return normalizeHsCodeInput(raw) !== null;
}

export function formatHsCodeDigits(digits) {
  if (typeof digits !== "string") return "";
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`;
  }
  if (digits.length === 6) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}`;
  }
  return digits;
}

/**
 * Strict pre-HTTP validation for DVCQG TTHC procedure codes or canonical slugs
 * (e.g. `1.004912`, `2.002043.H26`, `1-002044-dang-ky-thanh-lap-doanh-nghiep`).
 */
export function isValidProcedureCodeOrSlug(raw) {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw) || WHITESPACE_RE.test(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_PROCEDURE_CODE_LENGTH ||
    trimmed.includes("..") ||
    trimmed.includes("/") ||
    trimmed.includes("\\")
  ) {
    return false;
  }
  return PROCEDURE_CODE_OR_SLUG_RE.test(trimmed);
}

/**
 * Strict allowlist check for National Public Service Portal (DVCQG) URLs:
 * exact `https://dichvucong.gov.vn/` origin, default port (empty or 443),
 * no embedded credentials, no whitespace or ASCII control chars, length <= 2048.
 */
export function isValidDvcqgSourceUrl(raw) {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH || WHITESPACE_RE.test(trimmed)) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== "dichvucong.gov.vn" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.port !== "" && parsed.port !== "443")
  ) {
    return false;
  }
  return parsed.toString().startsWith(DVCQG_SOURCE_URL_PREFIX);
}

export function isSafeHttpsSourceUrl(raw) {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH || WHITESPACE_RE.test(trimmed)) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  return (
    parsed.protocol === "https:" &&
    parsed.username === "" &&
    parsed.password === "" &&
    host !== "localhost" &&
    !isSsrfBlockedHost(host)
  );
}

export function getTodayUtcPlus7(now = new Date()) {
  const shifted = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

/**
 * Parses inline `hs-codes` (newline, comma, or semicolon separated), deduplicating valid normalized codes.
 */
export function parseHsCodesInput(raw) {
  const tokens = String(raw ?? "")
    .split(/[\r\n,;]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

  const items = [];
  const seen = new Set();
  for (const token of tokens) {
    const normalized = normalizeHsCodeInput(token);
    const dedupeKey = normalized ? `valid:${normalized}` : `invalid:${token}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    items.push({
      raw: token,
      normalized,
      formatted: normalized ? formatHsCodeDigits(normalized) : token,
      valid: normalized !== null,
    });
  }

  if (items.length > MAX_HS_CODES) {
    throw new Error(
      `Input 'hs-codes' contains ${items.length} unique codes, exceeding the maximum of ${MAX_HS_CODES} per run.`
    );
  }
  return items;
}

/**
 * Parses inline `procedure-codes` (newline, comma, or semicolon separated), deduplicating entries.
 */
export function parseProcedureCodesInput(raw) {
  const tokens = String(raw ?? "")
    .split(/[\r\n,;]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

  const items = [];
  const seen = new Set();
  for (const token of tokens) {
    if (seen.has(token)) continue;
    seen.add(token);
    items.push({
      raw: token,
      codeOrSlug: token,
      valid: isValidProcedureCodeOrSlug(token),
    });
  }

  if (items.length > MAX_PROCEDURE_CODES) {
    throw new Error(
      `Input 'procedure-codes' contains ${items.length} unique codes/slugs, exceeding the maximum of ${MAX_PROCEDURE_CODES} per run.`
    );
  }
  return items;
}

function getInputEnv(env, name) {
  const upperUnderscore = `INPUT_${name.toUpperCase().replace(/-/g, "_")}`;
  const upperHyphen = `INPUT_${name.toUpperCase()}`;
  return env[upperUnderscore] ?? env[upperHyphen];
}

function parseBooleanInput(raw, defaultValue, inputName) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return defaultValue;
  }
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  throw new Error(
    `Invalid boolean value for '${inputName}': expected "true" or "false", got "${raw}".`
  );
}

/**
 * Parses and validates action inputs from `INPUT_*` environment variables.
 */
export function parseActionInputs(env = process.env) {
  const manifestPath = (getInputEnv(env, "manifest-path") ?? "").trim();
  const taxIdsRaw = (getInputEnv(env, "tax-ids") ?? "").trim();
  const hsCodesRaw = (getInputEnv(env, "hs-codes") ?? "").trim();
  const procedureCodesRaw = (getInputEnv(env, "procedure-codes") ?? "").trim();
  const asOfDate = (getInputEnv(env, "as-of-date") ?? "").trim();
  const failOnLevel = (getInputEnv(env, "fail-on-level") ?? "high").trim().toLowerCase() || "high";
  const apiKey = (getInputEnv(env, "api-key") ?? "").trim();
  const rawBaseUrl = (getInputEnv(env, "base-url") ?? "").trim() || DEFAULT_BASE_URL;
  const summary = parseBooleanInput(getInputEnv(env, "summary"), true, "summary");
  const requireLive = parseBooleanInput(getInputEnv(env, "require-live"), false, "require-live");

  if (!manifestPath && !taxIdsRaw && !hsCodesRaw && !procedureCodesRaw) {
    throw new Error(
      "At least one of 'manifest-path', 'tax-ids', 'hs-codes', or 'procedure-codes' must be provided."
    );
  }

  if (asOfDate && !isValidIsoDate(asOfDate)) {
    throw new Error(`Invalid 'as-of-date': expected YYYY-MM-DD, got "${asOfDate}".`);
  }

  if (!ALLOWED_FAIL_LEVELS.has(failOnLevel)) {
    throw new Error(
      `Invalid 'fail-on-level': expected "medium", "high", or "critical", got "${failOnLevel}".`
    );
  }

  if (!isAllowedEndpointUrl(rawBaseUrl)) {
    throw new Error(
      "Invalid 'base-url': must use public https:// or local loopback http://127.0.0.1 / http://localhost / http://[::1] without embedded credentials, query strings, or private/metadata IP literals."
    );
  }

  if (requireLive && !apiKey) {
    throw new Error(
      "Input 'require-live' is true, but 'api-key' was not provided. Failing closed without running offline fallback."
    );
  }

  return {
    manifestPath: manifestPath || undefined,
    taxIdsRaw: taxIdsRaw || undefined,
    hsCodesRaw: hsCodesRaw || undefined,
    procedureCodesRaw: procedureCodesRaw || undefined,
    asOfDate: asOfDate || undefined,
    failOnLevel,
    apiKey: apiKey || undefined,
    baseUrl: rawBaseUrl.replace(/\/+$/, ""),
    summary,
    requireLive,
  };
}

function isWithinWorkspace(workspaceRoot, targetPath) {
  const rel = relative(workspaceRoot, targetPath);
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\") && !isAbsolute(rel))
  );
}

function resolveWithExistingAncestor(targetPath) {
  const missingSegments = [];
  let cursor = resolve(targetPath);
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) {
      return resolve(targetPath);
    }
    missingSegments.unshift(relative(parent, cursor));
    cursor = parent;
  }
  const realBase = realpathSync(cursor);
  return missingSegments.length > 0 ? join(realBase, ...missingSegments) : realBase;
}

/**
 * Safely resolves a single manifest file inside the workspace root, blocking
 * `..` traversal, out-of-workspace absolute paths, and escaping symlinks.
 */
export function resolveWorkspaceManifestPath(rawPath, workspaceDir) {
  const workspaceRoot = realpathSync(resolve(workspaceDir));
  const trimmed = String(rawPath ?? "").trim();

  if (!trimmed || trimmed.includes("\0") || trimmed === "-") {
    throw new Error(`Invalid 'manifest-path' "${trimmed}": must be a workspace file path.`);
  }

  const posixRaw = trimmed.replace(/\\/g, "/");
  if (posixRaw.split("/").includes("..")) {
    throw new Error(
      `Path traversal blocked for "${trimmed}": '..' segments are disallowed.`
    );
  }

  let candidateAbs;
  if (isAbsolute(trimmed) || posixRaw.startsWith("/") || /^[A-Za-z]:/.test(trimmed)) {
    candidateAbs = resolveWithExistingAncestor(trimmed);
  } else {
    candidateAbs = resolve(workspaceRoot, posixRaw);
  }

  if (!isWithinWorkspace(workspaceRoot, candidateAbs) || candidateAbs === workspaceRoot) {
    throw new Error(
      `Path traversal blocked for "${trimmed}": path resolves outside workspace root.`
    );
  }

  if (!existsSync(candidateAbs)) {
    throw new Error(`Manifest file not found in workspace: "${trimmed}".`);
  }

  const realTarget = realpathSync(candidateAbs);
  if (!isWithinWorkspace(workspaceRoot, realTarget) || realTarget === workspaceRoot) {
    throw new Error(
      `Path traversal blocked for "${trimmed}": symlink resolves outside workspace root.`
    );
  }

  const stat = statSync(realTarget);
  if (!stat.isFile()) {
    throw new Error(`Manifest path "${trimmed}" is not a regular file.`);
  }
  if (stat.size > MAX_MANIFEST_BYTES) {
    throw new Error(
      `Manifest file "${trimmed}" exceeds maximum size of ${MAX_MANIFEST_BYTES} bytes.`
    );
  }

  const relPath = relative(workspaceRoot, realTarget).replace(/\\/g, "/");
  return { workspaceRoot, absPath: realTarget, relPath };
}

/**
 * RFC-4180 CSV parser supporting quoted values, escaped double-quotes, and CRLF/LF.
 */
export function parseCsvRowsWithLineNumbers(rawContent) {
  const text = String(rawContent ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let lineNum = 1;
  let rowStartLine = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\r") {
          if (text[i + 1] === "\n") i += 1;
          lineNum += 1;
          field += "\n";
        } else if (ch === "\n") {
          lineNum += 1;
          field += ch;
        } else {
          field += ch;
        }
      }
      continue;
    }

    if (ch === '"') {
      if (field.length > 0) {
        throw new Error(`Malformed CSV at line ${lineNum}: unexpected quote character inside unquoted field.`);
      }
      inQuotes = true;
      continue;
    }
    if (ch === ",") {
      row.push(field);
      field = "";
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim().length > 0)) {
        rows.push({ line: rowStartLine, cells: row });
      }
      row = [];
      lineNum += 1;
      rowStartLine = lineNum;
      continue;
    }
    field += ch;
  }

  if (inQuotes) {
    throw new Error(`Malformed CSV at line ${rowStartLine}: unterminated quoted field.`);
  }

  row.push(field);
  if (row.some((cell) => cell.trim().length > 0)) {
    rows.push({ line: rowStartLine, cells: row });
  }

  return rows;
}

export function parseCsvRows(rawContent) {
  return parseCsvRowsWithLineNumbers(rawContent).map((r) => r.cells);
}

function parseOptionalNumber(raw, fieldName, recordDesc) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return undefined;
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(
      `Invalid '${fieldName}' for ${recordDesc}: expected a non-negative number, got "${raw}".`
    );
  }
  return num;
}

function normalizeRecordObject(obj, source, rowNumber, options = {}) {
  const forceInvoice = Boolean(options.forceInvoice);
  if (typeof obj === "string") {
    if (forceInvoice) {
      throw new Error(
        `Missing 'invoice_date' for invoice record at ${source} row ${rowNumber} (MST "${obj.trim() || "<empty>"}"): YYYY-MM-DD is required for /risk/invoice-check.`
      );
    }
    return {
      source,
      row: rowNumber,
      taxCode: obj.trim(),
      label: undefined,
      isInvoice: false,
      invoiceDate: undefined,
      invoiceNumber: undefined,
      invoiceSymbol: undefined,
      invoiceAmountVnd: undefined,
      sameDayTotalVnd: undefined,
      invoiceType: undefined,
    };
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new Error(`Invalid manifest entry at ${source} row ${rowNumber}: expected object or MST string.`);
  }

  const taxCode = String(
    obj.tax_code ?? obj.taxCode ?? obj.taxcode ?? obj.mst ?? obj.tax_id ?? obj.taxId ?? obj.taxid ?? ""
  ).trim();
  const labelRaw =
    obj.name ?? obj.vendor_name ?? obj.vendorName ?? obj.vendorname ?? obj.label ?? "";
  const label = String(labelRaw).trim() || undefined;

  const invoiceDateRaw = String(
    obj.invoice_date ?? obj.invoiceDate ?? obj.invoicedate ?? ""
  ).trim();
  const invoiceNumberRaw = String(
    obj.invoice_number ?? obj.invoiceNumber ?? obj.invoicenumber ?? ""
  ).trim();
  const invoiceSymbolRaw = String(
    obj.invoice_symbol ?? obj.invoiceSymbol ?? obj.invoicesymbol ?? ""
  ).trim();
  const invoiceTypeRaw = String(
    obj.invoice_type ?? obj.invoiceType ?? obj.invoicetype ?? ""
  ).trim();

  const isInvoice = forceInvoice || Boolean(invoiceDateRaw || invoiceNumberRaw || invoiceSymbolRaw);
  const recordDesc = `${source} row ${rowNumber} (MST "${taxCode || "<empty>"}")`;

  const invoiceAmountVnd = parseOptionalNumber(
    obj.invoice_amount_vnd ??
      obj.invoiceAmountVnd ??
      obj.invoiceamountvnd ??
      obj.amount_vnd ??
      obj.amountVnd ??
      obj.amountvnd,
    "invoice_amount_vnd",
    recordDesc
  );
  const sameDayTotalVnd = parseOptionalNumber(
    obj.same_day_total_vnd ?? obj.sameDayTotalVnd ?? obj.samedaytotalvnd,
    "same_day_total_vnd",
    recordDesc
  );

  if (invoiceTypeRaw && !ALLOWED_INVOICE_TYPES.has(invoiceTypeRaw)) {
    throw new Error(
      `Invalid 'invoice_type' for ${recordDesc}: expected one of ${Array.from(ALLOWED_INVOICE_TYPES).join(", ")}, got "${invoiceTypeRaw}".`
    );
  }

  if (isInvoice) {
    if (!invoiceDateRaw) {
      throw new Error(
        `Missing 'invoice_date' for invoice record at ${recordDesc}: YYYY-MM-DD is required for /risk/invoice-check.`
      );
    }
    if (!isValidIsoDate(invoiceDateRaw)) {
      throw new Error(
        `Invalid 'invoice_date' for ${recordDesc}: expected YYYY-MM-DD, got "${invoiceDateRaw}".`
      );
    }
  }

  return {
    source,
    row: rowNumber,
    taxCode,
    label,
    isInvoice,
    invoiceDate: invoiceDateRaw || undefined,
    invoiceNumber: invoiceNumberRaw || undefined,
    invoiceSymbol: invoiceSymbolRaw || undefined,
    invoiceAmountVnd,
    sameDayTotalVnd,
    invoiceType: invoiceTypeRaw || undefined,
  };
}

/**
 * Parses inline `tax-ids` (newline, comma, or semicolon separated).
 */
export function parseInlineTaxIds(raw) {
  const tokens = String(raw ?? "")
    .split(/[\r\n,;]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

  return tokens.map((taxCode, idx) => ({
    source: "tax-ids",
    row: idx + 1,
    taxCode,
    label: undefined,
    isInvoice: false,
    invoiceDate: undefined,
    invoiceNumber: undefined,
    invoiceSymbol: undefined,
    invoiceAmountVnd: undefined,
    sameDayTotalVnd: undefined,
    invoiceType: undefined,
  }));
}

/**
 * Parses a JSON or CSV manifest file into normalized vendor/invoice records.
 */
export function parseManifestContent(content, relPath) {
  const trimmed = String(content ?? "").replace(/^\uFEFF/, "").trim();
  if (!trimmed) {
    throw new Error(`Manifest file "${relPath}" is empty.`);
  }

  const ext = extname(relPath).toLowerCase();
  const looksJson = ext === ".json" || trimmed.startsWith("[") || trimmed.startsWith("{");

  if (looksJson) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      throw new Error(
        `Failed to parse JSON manifest "${relPath}": ${err instanceof Error ? err.message : String(err)}`
      );
    }

    let rawEntries = [];
    if (Array.isArray(parsed)) {
      rawEntries = parsed.map((entry) => ({ entry, forceInvoice: false }));
    } else if (parsed && typeof parsed === "object") {
      const arrays = [
        ...(Array.isArray(parsed.vendors)
          ? parsed.vendors.map((entry) => ({ entry, forceInvoice: false }))
          : []),
        ...(Array.isArray(parsed.invoices)
          ? parsed.invoices.map((entry) => ({ entry, forceInvoice: true }))
          : []),
        ...(Array.isArray(parsed.items)
          ? parsed.items.map((entry) => ({ entry, forceInvoice: false }))
          : []),
        ...(Array.isArray(parsed.records)
          ? parsed.records.map((entry) => ({ entry, forceInvoice: false }))
          : []),
      ];
      if (arrays.length === 0) {
        throw new Error(
          `JSON manifest "${relPath}" must be an array or an object containing 'vendors', 'invoices', 'items', or 'records'.`
        );
      }
      rawEntries = arrays;
    } else {
      throw new Error(`JSON manifest "${relPath}" must contain a JSON array or object.`);
    }

    if (rawEntries.length === 0) {
      throw new Error(`JSON manifest "${relPath}" contains no vendor or invoice records.`);
    }

    return rawEntries.map(({ entry, forceInvoice }, idx) =>
      normalizeRecordObject(entry, relPath, idx + 1, { forceInvoice })
    );
  }

  const rows = parseCsvRowsWithLineNumbers(trimmed);
  if (rows.length < 2) {
    throw new Error(
      `CSV manifest "${relPath}" must include a header row and at least one data row.`
    );
  }

  const headers = rows[0].cells.map((h) =>
    h
      .trim()
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .toLowerCase()
      .replace(/[\s-]+/g, "_")
  );
  const hasTaxCol = headers.some((h) =>
    ["tax_code", "taxcode", "mst", "tax_id", "taxid"].includes(h)
  );
  if (!hasTaxCol) {
    throw new Error(
      `CSV manifest "${relPath}" is missing a tax ID column (expected 'tax_code', 'mst', or 'tax_id').`
    );
  }

  const records = [];
  for (let r = 1; r < rows.length; r++) {
    const { line, cells } = rows[r];
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (!key) continue;
      obj[key] = (cells[c] ?? "").trim();
    }
    records.push(normalizeRecordObject(obj, relPath, line));
  }

  return records;
}

function higherRiskLevel(a, b) {
  return (RISK_RANK[a] ?? 0) >= (RISK_RANK[b] ?? 0) ? a : b;
}

function parseExplicitRiskLevel(value) {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized in RISK_RANK) {
    return normalized;
  }
  return undefined;
}

/**
 * Classifies a `POST /risk/lookup` (`CheckBusinessRiskResponse`) payload into
 * `low` | `medium` | `high` | `critical`.
 */
export function classifyBusinessRisk(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Upstream /risk/lookup returned a non-object JSON payload.");
  }

  let level = "low";
  const details = [];

  const explicit = parseExplicitRiskLevel(payload.risk_level);
  if (explicit) {
    level = higherRiskLevel(level, explicit);
  }

  const overallStatusRaw = typeof payload.overall_status === "string" ? payload.overall_status.trim() : "";
  if (!overallStatusRaw && !explicit) {
    throw new Error("Upstream /risk/lookup payload is missing required 'overall_status'.");
  }
  const overallStatus = overallStatusRaw || "unknown";
  if (overallStatusRaw && !KNOWN_BUSINESS_OVERALL_STATUSES.has(overallStatusRaw) && !explicit) {
    throw new Error(`Upstream /risk/lookup returned unrecognized 'overall_status': "${overallStatusRaw}".`);
  }

  const profile = payload.entity_profile && typeof payload.entity_profile === "object" ? payload.entity_profile : {};
  const taxStatusCode = String(profile.tax_status_code ?? "");
  const confirmedSignals = Array.isArray(payload.confirmed_signals)
    ? payload.confirmed_signals
    : [];
  const upcomingNotices = Array.isArray(payload.upcoming_notices)
    ? payload.upcoming_notices
    : [];

  const activeSignals = confirmedSignals.filter((s) => s && s.is_active !== false);

  if (CRITICAL_TAX_STATUS_CODES.has(taxStatusCode)) {
    level = higherRiskLevel(level, "critical");
    details.push(`tax_status_code=${taxStatusCode}`);
  }

  for (const sig of activeSignals) {
    const noticeType = String(sig.notice_type ?? "");
    if (NON_ADVERSE_NOTICE_TYPES.has(noticeType)) {
      details.push(noticeType);
      continue;
    }
    if (CRITICAL_INVOICE_NOTICE_TYPES.has(noticeType)) {
      level = higherRiskLevel(level, "critical");
    } else if (noticeType) {
      level = higherRiskLevel(level, "high");
    }
    if (noticeType) {
      details.push(noticeType);
    }
  }

  if (overallStatus === "adverse_bulletin_recorded" || overallStatus === "tax_status_abnormal") {
    level = higherRiskLevel(level, "high");
  } else if (overallStatus === "status_unverified" || overallStatus === "not_found") {
    level = higherRiskLevel(level, "medium");
  }

  if (upcomingNotices.length > 0) {
    level = higherRiskLevel(level, "medium");
    details.push(`${upcomingNotices.length} upcoming notice(s)`);
  }

  if (profile.degraded === true) {
    level = higherRiskLevel(level, "medium");
    details.push("degraded lookup");
  }

  const detailStr =
    details.length > 0
      ? details.join("; ")
      : profile.tax_status_verbatim || profile.official_name || overallStatus;

  return {
    riskLevel: level,
    status: overallStatus,
    officialName: typeof profile.official_name === "string" ? profile.official_name : undefined,
    detail: String(detailStr),
  };
}

/**
 * Classifies a `POST /risk/invoice-check` (`CheckInvoiceVendorRiskResponse`) payload into
 * `low` | `medium` | `high` | `critical`.
 */
export function classifyInvoiceRisk(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Upstream /risk/invoice-check returned a non-object JSON payload.");
  }

  let level = "low";
  const details = [];

  const explicit = parseExplicitRiskLevel(payload.risk_level);
  if (explicit) {
    level = higherRiskLevel(level, explicit);
  }

  const verdictRaw = typeof payload.temporal_verdict === "string" ? payload.temporal_verdict.trim() : "";
  if (!verdictRaw && !explicit) {
    throw new Error("Upstream /risk/invoice-check payload is missing required 'temporal_verdict'.");
  }
  const verdict = verdictRaw || "unknown";
  if (verdictRaw && !KNOWN_INVOICE_VERDICTS.has(verdictRaw) && !explicit) {
    throw new Error(`Upstream /risk/invoice-check returned unrecognized 'temporal_verdict': "${verdictRaw}".`);
  }

  const triggeringNotices = Array.isArray(payload.triggering_notices)
    ? payload.triggering_notices
    : [];
  const warnings = Array.isArray(payload.warnings) ? payload.warnings : [];

  if (verdict === "issued_during_adverse_notice_window") {
    level = higherRiskLevel(level, "critical");
  } else if (
    verdict === "seller_status_abnormal_date_unknown" ||
    verdict === "seller_not_found"
  ) {
    level = higherRiskLevel(level, "high");
  } else if (
    verdict === "issued_before_notice" ||
    verdict === "seller_status_unverified" ||
    verdict === "verification_required_unapproved_rule"
  ) {
    level = higherRiskLevel(level, "medium");
  }

  for (const sig of triggeringNotices) {
    const noticeType = String(sig?.notice_type ?? "");
    if (NON_ADVERSE_NOTICE_TYPES.has(noticeType)) {
      details.push(noticeType);
      continue;
    }
    if (CRITICAL_INVOICE_NOTICE_TYPES.has(noticeType)) {
      level = higherRiskLevel(level, "critical");
    } else if (noticeType) {
      level = higherRiskLevel(level, "high");
    }
    if (noticeType) {
      details.push(noticeType);
    }
  }

  let officialName;
  if (payload.business_risk_summary && typeof payload.business_risk_summary === "object") {
    const profile = payload.business_risk_summary.entity_profile;
    if (profile && typeof profile.official_name === "string") {
      officialName = profile.official_name;
    }
    // Preserve point-in-time temporal verdicts: do not let current seller status override
    // invoices issued before an adverse notice or when no adverse notice was recorded.
    const preservePointInTime =
      verdict === "issued_before_notice" ||
      verdict === "no_notice_recorded_verify_directly";
    if (!preservePointInTime) {
      const biz = classifyBusinessRisk(payload.business_risk_summary);
      level = higherRiskLevel(level, biz.riskLevel);
    }
  }

  if (warnings.length > 0) {
    level = higherRiskLevel(level, "medium");
    details.push(warnings.join("; "));
  }

  if (payload.applicable_regime?.cashless_proof_required === "mandatory") {
    details.push("cashless proof mandatory");
  }

  return {
    riskLevel: level,
    status: verdict,
    officialName,
    detail: details.length > 0 ? details.join("; ") : verdict,
  };
}

async function readBoundedResponseText(response, maxBytes, endpoint, taxCode) {
  const contentLength = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error(
      `Upstream ${endpoint} response for MST "${taxCode}" exceeded maximum size of ${maxBytes} bytes.`
    );
  }
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error(
        `Upstream ${endpoint} response for MST "${taxCode}" exceeded maximum size of ${maxBytes} bytes.`
      );
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(
          `Upstream ${endpoint} response for MST "${taxCode}" exceeded maximum size of ${maxBytes} bytes.`
        );
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

async function callRiskApi({ baseUrl, apiKey, record, fetchImpl }) {
  const endpoint = record.isInvoice ? "/risk/invoice-check" : "/risk/lookup";
  const url = `${baseUrl}${endpoint}`;

  const body = record.isInvoice
    ? {
        tax_code: record.taxCode,
        invoice_date: record.invoiceDate,
        ...(record.invoiceAmountVnd !== undefined
          ? { invoice_amount_vnd: record.invoiceAmountVnd }
          : {}),
        ...(record.sameDayTotalVnd !== undefined
          ? { same_day_total_vnd: record.sameDayTotalVnd }
          : {}),
        ...(record.invoiceType ? { invoice_type: record.invoiceType } : {}),
      }
    : {
        tax_code: record.taxCode,
      };

  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": "dos-vendor-risk-gate-action/0.19.0",
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(
      `Upstream request to ${endpoint} failed for MST "${record.taxCode}": ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  const rawText = await readBoundedResponseText(
    response,
    MAX_RESPONSE_BYTES,
    endpoint,
    record.taxCode
  );
  if (!response.ok) {
    const snippet = rawText.replace(/[\r\n]+/g, " ").slice(0, 300).trim();
    throw new Error(
      `Upstream ${endpoint} returned HTTP ${response.status} for MST "${record.taxCode}"${
        snippet ? `: ${snippet}` : ""
      }`
    );
  }

  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch (err) {
    throw new Error(
      `Upstream ${endpoint} returned invalid JSON for MST "${record.taxCode}": ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  return record.isInvoice ? classifyInvoiceRisk(payload) : classifyBusinessRisk(payload);
}

/**
 * Classifies a `GET /hs-codes/{code}` (`HsCodeDetail`) payload into
 * `low` | `medium` | `high` | `critical`.
 */
export function classifyHsCodeDetail(payload, normalizedCode, asOfDate = undefined) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`Upstream /hs-codes/${normalizedCode} returned a non-object JSON payload.`);
  }
  if (typeof payload.code !== "string" || normalizeHsCodeInput(payload.code) !== normalizedCode) {
    throw new Error(`Malformed or mismatched HsCodeDetail payload from /hs-codes/${normalizedCode}.`);
  }

  let hasValidRange = false;
  if (payload.valid_range === null) {
    hasValidRange = false;
  } else if (
    Array.isArray(payload.valid_range) &&
    payload.valid_range.length === 2 &&
    typeof payload.valid_range[0] === "string" &&
    isValidIsoDate(payload.valid_range[0]) &&
    (payload.valid_range[1] === null ||
      (typeof payload.valid_range[1] === "string" && isValidIsoDate(payload.valid_range[1])))
  ) {
    hasValidRange = true;
  } else {
    throw new Error(`Malformed or missing valid_range in HsCodeDetail payload from /hs-codes/${normalizedCode}.`);
  }

  const details = [];
  let status = "VALID";
  let riskLevel = "low";

  if (!hasValidRange) {
    details.push("effective valid_range unspecified; verify with Vietnam Customs");
  } else {
    const evalDate = asOfDate || getTodayUtcPlus7();
    const [rangeStart, rangeEnd] = payload.valid_range;
    if (evalDate < rangeStart) {
      status = "NOT_YET_EFFECTIVE";
      riskLevel = "high";
      details.push(`Not yet effective until ${rangeStart}`);
    } else if (typeof rangeEnd === "string" && evalDate >= rangeEnd) {
      status = "EXPIRED";
      riskLevel = "high";
      details.push(`Expired on ${rangeEnd}`);
    }
  }

  let mfnRatePct = typeof payload.mfn_rate_pct === "number" ? payload.mfn_rate_pct : undefined;
  let bestFtaRegime =
    typeof payload.best_fta_regime === "string" && payload.best_fta_regime.trim()
      ? payload.best_fta_regime.trim()
      : undefined;
  let bestFtaRatePct =
    typeof payload.best_fta_rate_pct === "number" ? payload.best_fta_rate_pct : undefined;

  if (Array.isArray(payload.rates)) {
    const mfnEntry = payload.rates.find(
      (r) => r && typeof r === "object" && String(r.regime ?? "").toUpperCase() === "MFN"
    );
    if (mfnEntry && typeof mfnEntry.rate_pct === "number") {
      mfnRatePct = mfnEntry.rate_pct;
    }
  }
  if (
    payload.best_preferential_rate &&
    typeof payload.best_preferential_rate === "object" &&
    !Array.isArray(payload.best_preferential_rate)
  ) {
    if (typeof payload.best_preferential_rate.regime === "string") {
      bestFtaRegime = payload.best_preferential_rate.regime.trim() || bestFtaRegime;
    }
    if (typeof payload.best_preferential_rate.rate_pct === "number") {
      bestFtaRatePct = payload.best_preferential_rate.rate_pct;
    }
  }

  if (mfnRatePct !== undefined) {
    details.push(`MFN ${mfnRatePct}%`);
  }
  if (bestFtaRegime && bestFtaRatePct !== undefined) {
    details.push(`Best FTA ${bestFtaRegime} ${bestFtaRatePct}%`);
  }
  if (typeof payload.source_doc_uri === "string" && payload.source_doc_uri.trim()) {
    details.push(payload.source_doc_uri.trim());
  }
  if (payload.source_url && !isSafeHttpsSourceUrl(String(payload.source_url))) {
    details.push("untrusted source_url ignored");
  }

  return {
    code: normalizedCode,
    codeFormatted:
      typeof payload.code_formatted === "string" && payload.code_formatted.trim()
        ? payload.code_formatted.trim()
        : formatHsCodeDigits(normalizedCode),
    description:
      typeof payload.description_vi === "string" && payload.description_vi.trim()
        ? payload.description_vi.trim()
        : typeof payload.description_en === "string" && payload.description_en.trim()
          ? payload.description_en.trim()
          : undefined,
    riskLevel,
    status,
    detail: details.length > 0 ? details.join("; ") : "Verified in Vietnam HS tariff schedule",
  };
}

/**
 * Classifies a `GET /procedures/{codeOrSlug}` (`ProcedureDetail`) payload,
 * strictly enforcing the `https://dichvucong.gov.vn/` URL allowlist.
 */
export function classifyProcedureDetail(payload, requestedCodeOrSlug) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(
      `Upstream /procedures/${requestedCodeOrSlug} returned a non-object JSON payload.`
    );
  }
  const sourceUrl = typeof payload.source_url === "string" ? payload.source_url.trim() : "";
  if (!isValidDvcqgSourceUrl(sourceUrl)) {
    throw new Error(
      `Invalid procedure source_url "${sourceUrl}" for "${requestedCodeOrSlug}": must match "${DVCQG_SOURCE_URL_PREFIX}".`
    );
  }
  if (typeof payload.has_drift_alert !== "boolean") {
    throw new Error(
      `Invalid procedure has_drift_alert for "${requestedCodeOrSlug}": expected boolean.`
    );
  }
  if (!Array.isArray(payload.legal_bases)) {
    throw new Error(
      `Invalid procedure legal_bases for "${requestedCodeOrSlug}": expected array.`
    );
  }
  if (typeof payload.procedure_code !== "string" || payload.procedure_code.trim().length === 0) {
    throw new Error(
      `Missing or empty procedure_code for "${requestedCodeOrSlug}".`
    );
  }
  if (typeof payload.state !== "string" || payload.state.trim().length === 0) {
    throw new Error(
      `Missing or empty procedure state for "${requestedCodeOrSlug}".`
    );
  }
  if (
    TTHC_PROCEDURE_CODE_RE.test(requestedCodeOrSlug) &&
    payload.procedure_code.trim() !== requestedCodeOrSlug
  ) {
    throw new Error(
      `Mismatched procedure_code "${payload.procedure_code}" for requested "${requestedCodeOrSlug}".`
    );
  }

  const driftedBases = [];
  let hasSevereDrift = false;
  for (const lb of payload.legal_bases) {
    if (!lb || typeof lb !== "object" || Array.isArray(lb)) {
      throw new Error(
        `Invalid legal_bases item for "${requestedCodeOrSlug}": expected JSON object.`
      );
    }
    let driftSeverity = null;
    if (
      lb.drift_severity !== undefined &&
      lb.drift_severity !== null &&
      String(lb.drift_severity).trim() !== ""
    ) {
      const normalizedSeverity = String(lb.drift_severity).trim();
      if (!VALID_PROCEDURE_DRIFT_SEVERITIES.has(normalizedSeverity)) {
        throw new Error(
          `Invalid procedure drift_severity "${normalizedSeverity}" for "${requestedCodeOrSlug}".`
        );
      }
      driftSeverity = normalizedSeverity;
    }
    const isDrifted =
      Boolean(lb.drift_alert) || Boolean(lb.is_partially_repealed) || driftSeverity !== null;
    if (isDrifted) {
      if (
        driftSeverity === "expired" ||
        driftSeverity === "partially_repealed" ||
        Boolean(lb.is_partially_repealed)
      ) {
        hasSevereDrift = true;
      }
      const docNum = typeof lb.doc_number === "string" ? lb.doc_number.trim() : "";
      const sevLabel = driftSeverity || (lb.is_partially_repealed ? "partially_repealed" : "drift");
      const msg = typeof lb.drift_message === "string" && lb.drift_message.trim()
        ? lb.drift_message.trim()
        : `${docNum || "legal basis"} (${sevLabel})`;
      driftedBases.push(docNum && !msg.includes(docNum) ? `${docNum} (${sevLabel}): ${msg}` : msg);
    }
  }

  const stateUpper = typeof payload.state === "string" ? payload.state.trim().toUpperCase() : "";
  const isExpired =
    stateUpper === "EXPIRED" || stateUpper === "REPEALED" || stateUpper === "ABOLISHED";
  const hasDriftAlert = Boolean(payload.has_drift_alert) || driftedBases.length > 0;

  let status = "VALID";
  let riskLevel = "low";
  const details = [];

  if (isExpired) {
    status = "EXPIRED";
    riskLevel = "critical";
    details.push(`Procedure state is ${stateUpper}`);
  } else if (hasDriftAlert) {
    status = "DRIFT_ALERT";
    riskLevel = hasSevereDrift ? "high" : "medium";
    if (driftedBases.length > 0) {
      details.push(`Legal-basis drift: ${driftedBases.join("; ")}`);
    } else {
      details.push("Legal-basis drift alert detected; verify latest dossier on DVCQG");
    }
  } else {
    details.push(stateUpper ? `State: ${stateUpper}` : "Verified on DVCQG");
  }

  return {
    procedureCode:
      typeof payload.procedure_code === "string" && payload.procedure_code.trim()
        ? payload.procedure_code.trim()
        : requestedCodeOrSlug,
    name: typeof payload.name === "string" && payload.name.trim() ? payload.name.trim() : undefined,
    sourceUrl,
    hasDriftAlert: isExpired || hasDriftAlert,
    riskLevel,
    status,
    detail: details.join("; "),
  };
}

async function callHsCodeApi({ baseUrl, apiKey, code, asOfDate, fetchImpl }) {
  const qs = asOfDate ? `?as_of=${encodeURIComponent(asOfDate)}` : "";
  const endpoint = `/hs-codes/${encodeURIComponent(code)}`;
  const url = `${baseUrl}${endpoint}${qs}`;

  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
        "User-Agent": "dos-vendor-risk-gate-action/0.19.0",
      },
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(
      `Upstream request to ${endpoint} failed for HS code "${code}": ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  const rawText = await readBoundedResponseText(response, MAX_RESPONSE_BYTES, endpoint, code);
  if (response.status === 404) {
    return {
      code,
      codeFormatted: formatHsCodeDigits(code),
      description: undefined,
      riskLevel: "critical",
      status: "UNRESOLVED",
      detail: "HS tariff code not found in Vietnam tariff schedule.",
    };
  }
  if (!response.ok) {
    const snippet = rawText.replace(/[\r\n]+/g, " ").slice(0, 300).trim();
    throw new Error(
      `Upstream ${endpoint} returned HTTP ${response.status} for HS code "${code}"${
        snippet ? `: ${snippet}` : ""
      }`
    );
  }

  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch (err) {
    throw new Error(
      `Upstream ${endpoint} returned invalid JSON for HS code "${code}": ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  return classifyHsCodeDetail(payload, code, asOfDate);
}

async function callProcedureApi({ baseUrl, apiKey, codeOrSlug, asOfDate, fetchImpl }) {
  const qs = asOfDate ? `?as_of_date=${encodeURIComponent(asOfDate)}` : "";
  const endpoint = `/procedures/${encodeURIComponent(codeOrSlug)}`;
  const url = `${baseUrl}${endpoint}${qs}`;

  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
        "User-Agent": "dos-vendor-risk-gate-action/0.19.0",
      },
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(
      `Upstream request to ${endpoint} failed for procedure "${codeOrSlug}": ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  const rawText = await readBoundedResponseText(response, MAX_RESPONSE_BYTES, endpoint, codeOrSlug);
  if (response.status === 404) {
    return {
      procedureCode: codeOrSlug,
      name: undefined,
      sourceUrl: undefined,
      hasDriftAlert: true,
      riskLevel: "critical",
      status: "UNRESOLVED",
      detail: "Procedure code not found in DVCQG registry.",
    };
  }
  if (!response.ok) {
    const snippet = rawText.replace(/[\r\n]+/g, " ").slice(0, 300).trim();
    throw new Error(
      `Upstream ${endpoint} returned HTTP ${response.status} for procedure "${codeOrSlug}"${
        snippet ? `: ${snippet}` : ""
      }`
    );
  }

  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch (err) {
    throw new Error(
      `Upstream ${endpoint} returned invalid JSON for procedure "${codeOrSlug}": ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  return classifyProcedureDetail(payload, codeOrSlug);
}

/**
 * Renders a Markdown compliance summary table for `$GITHUB_STEP_SUMMARY`.
 */
export function renderStepSummary({
  mode,
  failOnLevel,
  results = [],
  hsResults = [],
  procedureResults = [],
  checked = 0,
  flagged = 0,
  highRisk = 0,
  hsChecked = 0,
  hsFlagged = 0,
  proceduresChecked = 0,
  procedureDrifts = 0,
  passed,
  fatalError,
}) {
  const modeLabel =
    mode === "offline"
      ? "Offline MST / HS / TTHC syntax validation & dry-run fixtures"
      : "Live DOS Legal Core API risk & compliance verification";
  const lines = [
    "### DOS Vendor & Invoice Risk Gate",
    "",
    `- **Mode:** ${modeLabel}`,
    `- **Fail threshold:** \`${failOnLevel}\``,
    `- **Result:** ${passed ? "**PASS**" : "**FAIL**"}`,
    `- **MST Checked:** ${checked} | **Flagged:** ${flagged} | **High-Risk:** ${highRisk}`,
  ];

  if (hsChecked > 0 || hsResults.length > 0) {
    lines.push(`- **HS Tariff Codes Checked:** ${hsChecked} | **HS Flagged:** ${hsFlagged}`);
  }
  if (proceduresChecked > 0 || procedureResults.length > 0) {
    lines.push(
      `- **TTHC Sub-License Procedures Checked:** ${proceduresChecked} | **Drift / Alerts:** ${procedureDrifts}`
    );
  }
  lines.push("");

  if (fatalError) {
    lines.push(`> **Error:** ${escapeMarkdownCell(fatalError)}`, "");
  }

  if (results.length > 0) {
    lines.push("| Tax ID (MST) | Vendor / Ref | Type | Risk Level | Status / Verdict | Detail |");
    lines.push("| --- | --- | --- | --- | --- | --- |");

    const displayed = results.slice(0, MAX_SUMMARY_ROWS);
    for (const item of displayed) {
      const refParts = [];
      if (item.label) refParts.push(item.label);
      else if (item.officialName) refParts.push(item.officialName);
      if (item.invoiceSymbol || item.invoiceNumber) {
        refParts.push([item.invoiceSymbol, item.invoiceNumber].filter(Boolean).join("/"));
      }
      if (item.invoiceDate) {
        refParts.push(item.invoiceDate);
      }
      const refDisplay = refParts.length > 0 ? refParts.join(" · ") : "—";

      lines.push(
        `| \`${escapeMarkdownCell(item.taxCode || "<empty>")}\` | ${escapeMarkdownCell(refDisplay)} | ${item.isInvoice ? "Invoice" : "Vendor"} | **${escapeMarkdownCell(item.riskLevel.toUpperCase())}** | ${escapeMarkdownCell(item.status)} | ${escapeMarkdownCell(item.detail)} |`
      );
    }

    if (results.length > MAX_SUMMARY_ROWS) {
      lines.push("", `_Showing first ${MAX_SUMMARY_ROWS} of ${results.length} records._`);
    }
    lines.push("");
  }

  if (hsResults.length > 0) {
    lines.push("#### HS/FTA Tariff Compliance Checks", "");
    lines.push("| HS Code | Description | Risk Level | Status | Detail |");
    lines.push("| --- | --- | --- | --- | --- |");
    const displayedHs = hsResults.slice(0, MAX_SUMMARY_ROWS);
    for (const item of displayedHs) {
      lines.push(
        `| \`${escapeMarkdownCell(item.codeFormatted || item.code)}\` | ${escapeMarkdownCell(item.description || "—")} | **${escapeMarkdownCell(item.riskLevel.toUpperCase())}** | ${escapeMarkdownCell(item.status)} | ${escapeMarkdownCell(item.detail)} |`
      );
    }
    lines.push("");
  }

  if (procedureResults.length > 0) {
    lines.push("#### DVCQG TTHC Sub-License Compliance Checks", "");
    lines.push("| Procedure Code | Name | Risk Level | Status | Official DVCQG Source | Detail |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    const displayedProcs = procedureResults.slice(0, MAX_SUMMARY_ROWS);
    for (const item of displayedProcs) {
      const sourceCell =
        item.sourceUrl && isValidDvcqgSourceUrl(item.sourceUrl)
          ? `[DVCQG](${formatSafeMarkdownUrl(item.sourceUrl)})`
          : "—";
      lines.push(
        `| \`${escapeMarkdownCell(item.procedureCode)}\` | ${escapeMarkdownCell(item.name || "—")} | **${escapeMarkdownCell(item.riskLevel.toUpperCase())}** | ${escapeMarkdownCell(item.status)} | ${sourceCell} | ${escapeMarkdownCell(item.detail)} |`
      );
    }
    lines.push("");
  }

  if (results.length === 0 && hsResults.length === 0 && procedureResults.length === 0) {
    lines.push("_No vendor, invoice, HS tariff, or TTHC procedure records were evaluated._", "");
  }

  lines.push(
    `> **Disclaimer (EN):** ${NON_PROFESSIONAL_ADVICE_DISCLAIMER.en}`,
    ">",
    `> **Khuyến cáo (VI):** ${NON_PROFESSIONAL_ADVICE_DISCLAIMER.vi}`,
    ""
  );
  return lines.join("\n");
}

function writeGithubOutputs(outputFile, outputs) {
  if (!outputFile) return;
  const payload = [
    `checked=${outputs.checked}`,
    `flagged=${outputs.flagged}`,
    `high-risk=${outputs.highRisk}`,
    `hs-checked=${outputs.hsChecked ?? 0}`,
    `hs-flagged=${outputs.hsFlagged ?? 0}`,
    `procedures-checked=${outputs.proceduresChecked ?? 0}`,
    `procedure-drifts=${outputs.procedureDrifts ?? 0}`,
    `passed=${outputs.passed ? "true" : "false"}`,
    "",
  ].join("\n");
  appendFileSync(outputFile, payload, "utf8");
}

function writeGithubSummary(summaryFile, markdown) {
  if (!summaryFile) return;
  appendFileSync(summaryFile, markdown, "utf8");
}

/**
 * Executes the vendor-risk-gate GitHub Action workflow.
 */
export async function runAction(options = {}) {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const stdout = options.stdout ?? ((line) => console.log(line));
  const stderr = options.stderr ?? ((line) => console.error(line));
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  const secretList = [
    getInputEnv(env, "api-key"),
    env.DOS_API_KEY,
    env.DOS_LEGAL_WEBHOOK_SECRET,
  ].filter((v) => typeof v === "string" && v.trim().length > 0);

  const logOut = (line) => stdout(redactSecrets(line, secretList));
  const logErr = (line) => stderr(sanitizeSingleLineError(line, secretList));

  let inputs;
  let offline = !((getInputEnv(env, "api-key") ?? "").trim());
  let failOnLevel = "high";
  let summaryEnabled = true;
  try {
    summaryEnabled = parseBooleanInput(getInputEnv(env, "summary"), true, "summary");
  } catch {
    summaryEnabled = true;
  }

  const results = [];
  const hsResults = [];
  const procedureResults = [];
  let counts = {
    checked: 0,
    flagged: 0,
    highRisk: 0,
    hsChecked: 0,
    hsFlagged: 0,
    proceduresChecked: 0,
    procedureDrifts: 0,
    passed: false,
  };
  let exitCode = 1;
  let fatalError = null;

  const buildCounts = (passed) => ({
    checked: results.length,
    flagged: results.filter((r) => (RISK_RANK[r.riskLevel] ?? 0) >= RISK_RANK.medium).length,
    highRisk: results.filter((r) => (RISK_RANK[r.riskLevel] ?? 0) >= RISK_RANK.high).length,
    hsChecked: hsResults.length,
    hsFlagged: hsResults.filter((r) => (RISK_RANK[r.riskLevel] ?? 0) >= RISK_RANK.medium).length,
    proceduresChecked: procedureResults.length,
    procedureDrifts: procedureResults.filter((r) => r.hasDriftAlert || (RISK_RANK[r.riskLevel] ?? 0) >= RISK_RANK.medium).length,
    passed,
  });

  try {
    try {
      inputs = parseActionInputs(env);
      summaryEnabled = inputs.summary;
      offline = !inputs.apiKey;
      failOnLevel = inputs.failOnLevel;
    } catch (err) {
      const msg = sanitizeSingleLineError(
        err instanceof Error ? err.message : String(err),
        secretList
      );
      fatalError = msg;
      logOut(formatAnnotation("error", msg, { title: "Vendor Risk Gate Configuration Error" }));
      logErr(msg);
      return { exitCode: 1, ...counts };
    }

    const records = [];
    let hsItems = [];
    let procedureItems = [];
    try {
      if (inputs.manifestPath) {
        const workspaceDir = env.GITHUB_WORKSPACE?.trim() || cwd;
        const resolved = resolveWorkspaceManifestPath(inputs.manifestPath, workspaceDir);
        const content = readFileSync(resolved.absPath, "utf8");
        records.push(...parseManifestContent(content, resolved.relPath));
      }
      if (inputs.taxIdsRaw) {
        records.push(...parseInlineTaxIds(inputs.taxIdsRaw));
      }
      if (inputs.hsCodesRaw) {
        hsItems = parseHsCodesInput(inputs.hsCodesRaw);
      }
      if (inputs.procedureCodesRaw) {
        procedureItems = parseProcedureCodesInput(inputs.procedureCodesRaw);
      }
      if (records.length === 0 && hsItems.length === 0 && procedureItems.length === 0) {
        throw new Error(
          "No vendor, invoice, HS tariff, or TTHC procedure records found in inputs."
        );
      }
      if (records.length > MAX_RECORDS) {
        throw new Error(
          `Input contains ${records.length} records, exceeding the maximum of ${MAX_RECORDS} records per run.`
        );
      }
    } catch (err) {
      const msg = sanitizeSingleLineError(
        err instanceof Error ? err.message : String(err),
        secretList
      );
      fatalError = msg;
      logOut(formatAnnotation("error", msg, { title: "Vendor Risk Gate Input Error" }));
      logErr(msg);
      return { exitCode: 1, ...counts };
    }

    // Step 1: Strict pre-HTTP regex syntax validation across MSTs, HS codes, and TTHC procedures.
    const invalidMstRecords = records.filter((record) => !isValidMst(record.taxCode));
    const invalidHsItems = hsItems.filter((item) => !item.valid);
    const invalidProcItems = procedureItems.filter((item) => !item.valid);

    if (invalidMstRecords.length > 0 || invalidHsItems.length > 0 || invalidProcItems.length > 0) {
      for (const record of records) {
        const valid = isValidMst(record.taxCode);
        const entry = {
          ...record,
          riskLevel: valid ? "low" : "critical",
          status: valid ? "SYNTAX_OK" : "INVALID_MST",
          detail: valid
            ? "MST syntax valid"
            : `Malformed Vietnamese MST "${record.taxCode}" (expected 10 digits, 10-3 branch format, or 12-digit CCCD tax code).`,
        };
        results.push(entry);
        if (!valid) {
          logOut(
            formatAnnotation("error", entry.detail, {
              ...(record.source !== "tax-ids" ? { file: record.source, line: record.row } : {}),
              title: "Vendor Risk Gate (INVALID_MST)",
            })
          );
        }
      }

      for (const item of hsItems) {
        const entry = {
          code: item.normalized || item.raw,
          codeFormatted: item.formatted,
          description: undefined,
          riskLevel: item.valid ? "low" : "critical",
          status: item.valid ? "SYNTAX_OK" : "INVALID_HS_CODE",
          detail: item.valid
            ? "HS code syntax valid"
            : `Malformed Vietnam HS tariff code "${item.raw}" (expected 2, 4, 6, or 8 ASCII digits with optional dots/spaces).`,
        };
        hsResults.push(entry);
        if (!item.valid) {
          logOut(
            formatAnnotation("error", entry.detail, {
              title: "Vendor Risk Gate (INVALID_HS_CODE)",
            })
          );
        }
      }

      for (const item of procedureItems) {
        const entry = {
          procedureCode: item.codeOrSlug,
          name: undefined,
          sourceUrl: undefined,
          hasDriftAlert: !item.valid,
          riskLevel: item.valid ? "low" : "critical",
          status: item.valid ? "SYNTAX_OK" : "INVALID_PROCEDURE_CODE",
          detail: item.valid
            ? "TTHC procedure code syntax valid"
            : `Malformed DVCQG TTHC procedure code/slug "${item.raw}" (expected 1..${MAX_PROCEDURE_CODE_LENGTH} ASCII [A-Za-z0-9._-] starting with alphanumeric, no "..").`,
        };
        procedureResults.push(entry);
        if (!item.valid) {
          logOut(
            formatAnnotation("error", entry.detail, {
              title: "Vendor Risk Gate (INVALID_PROCEDURE_CODE)",
            })
          );
        }
      }

      counts = buildCounts(false);
      const errParts = [];
      if (invalidMstRecords.length > 0) {
        errParts.push(`${invalidMstRecords.length} malformed Vietnamese MST tax code(s)`);
      }
      if (invalidHsItems.length > 0) {
        errParts.push(`${invalidHsItems.length} malformed Vietnam HS tariff code(s)`);
      }
      if (invalidProcItems.length > 0) {
        errParts.push(`${invalidProcItems.length} malformed DVCQG TTHC procedure code(s)`);
      }
      fatalError = `Found ${errParts.join(", ")}. Failing closed.`;
      logErr(fatalError);
      return { exitCode: 1, ...counts };
    }

    // Step 2: Offline dry-run mode (no api-key, require-live=false)
    if (offline) {
      for (const record of records) {
        results.push({
          ...record,
          riskLevel: "low",
          status: "SYNTAX_OK",
          detail: "Offline MST syntax valid (no live API check performed).",
        });
      }

      for (const item of hsItems) {
        const fixture = OFFLINE_HS_CODE_FIXTURES[item.normalized];
        if (fixture) {
          hsResults.push({
            code: fixture.code,
            codeFormatted: fixture.code_formatted,
            description: fixture.description_vi,
            riskLevel: "low",
            status: "OFFLINE_FIXTURE",
            detail: `Offline fixture: MFN ${fixture.mfn_rate_pct}%; Best FTA ${fixture.best_fta_regime} ${fixture.best_fta_rate_pct}%; ${fixture.source_doc_uri}`,
          });
        } else {
          hsResults.push({
            code: item.normalized,
            codeFormatted: item.formatted,
            description: undefined,
            riskLevel: "low",
            status: "OFFLINE_VALIDATED",
            detail: "Offline HS syntax valid (no live API check performed).",
          });
        }
      }

      for (const item of procedureItems) {
        const fixture = OFFLINE_PROCEDURE_FIXTURES[item.codeOrSlug];
        if (fixture && isValidDvcqgSourceUrl(fixture.source_url)) {
          procedureResults.push({
            procedureCode: fixture.procedure_code,
            name: fixture.name,
            sourceUrl: fixture.source_url,
            hasDriftAlert: false,
            riskLevel: "low",
            status: "OFFLINE_FIXTURE",
            detail: `Offline fixture: state=${fixture.state}${fixture.has_drift_alert ? " (sample drift fixture; run live mode for current legal-basis audit)" : ""}`,
          });
        } else {
          procedureResults.push({
            procedureCode: item.codeOrSlug,
            name: undefined,
            sourceUrl: undefined,
            hasDriftAlert: false,
            riskLevel: "low",
            status: "OFFLINE_VALIDATED",
            detail: "Offline TTHC syntax valid (no live API check performed).",
          });
        }
      }

      counts = buildCounts(true);
      exitCode = 0;
      logOut(
        formatAnnotation(
          "notice",
          `Offline syntax validation passed (${results.length} MST, ${hsResults.length} HS, ${procedureResults.length} TTHC).`,
          { title: "Vendor Risk Gate (Offline)" }
        )
      );
      return { exitCode, ...counts };
    }

    // Step 3: Live API mode
    const thresholdRank = RISK_RANK[inputs.failOnLevel];
    let thresholdBreached = false;

    for (const record of records) {
      let evaluation;
      try {
        evaluation = await callRiskApi({
          baseUrl: inputs.baseUrl,
          apiKey: inputs.apiKey,
          record,
          fetchImpl,
        });
      } catch (err) {
        const msg = sanitizeSingleLineError(
          err instanceof Error ? err.message : String(err),
          secretList
        );
        fatalError = msg;
        logOut(
          formatAnnotation("error", msg, {
            ...(record.source !== "tax-ids" ? { file: record.source, line: record.row } : {}),
            title: "Vendor Risk Gate Upstream Error",
          })
        );
        logErr(msg);
        counts = buildCounts(false);
        return { exitCode: 1, ...counts };
      }

      const entry = {
        ...record,
        riskLevel: evaluation.riskLevel,
        status: evaluation.status,
        officialName: evaluation.officialName,
        detail: evaluation.detail,
      };
      results.push(entry);

      const rank = RISK_RANK[entry.riskLevel] ?? 0;
      if (rank >= thresholdRank) {
        thresholdBreached = true;
        logOut(
          formatAnnotation(
            "error",
            `[${entry.riskLevel.toUpperCase()}] MST ${entry.taxCode}: ${entry.status} — ${entry.detail}`,
            {
              ...(record.source !== "tax-ids" ? { file: record.source, line: record.row } : {}),
              title: `Vendor Risk Gate (${entry.riskLevel.toUpperCase()})`,
            }
          )
        );
      } else if (rank >= RISK_RANK.medium) {
        logOut(
          formatAnnotation(
            "warning",
            `[${entry.riskLevel.toUpperCase()}] MST ${entry.taxCode}: ${entry.status} — ${entry.detail}`,
            {
              ...(record.source !== "tax-ids" ? { file: record.source, line: record.row } : {}),
              title: `Vendor Risk Gate (${entry.riskLevel.toUpperCase()})`,
            }
          )
        );
      }
    }

    for (const item of hsItems) {
      let evaluation;
      try {
        evaluation = await callHsCodeApi({
          baseUrl: inputs.baseUrl,
          apiKey: inputs.apiKey,
          code: item.normalized,
          asOfDate: inputs.asOfDate,
          fetchImpl,
        });
      } catch (err) {
        const msg = sanitizeSingleLineError(
          err instanceof Error ? err.message : String(err),
          secretList
        );
        fatalError = msg;
        logOut(formatAnnotation("error", msg, { title: "Vendor Risk Gate HS Upstream Error" }));
        logErr(msg);
        counts = buildCounts(false);
        return { exitCode: 1, ...counts };
      }

      hsResults.push(evaluation);
      const rank = RISK_RANK[evaluation.riskLevel] ?? 0;
      if (rank >= thresholdRank) {
        thresholdBreached = true;
        logOut(
          formatAnnotation(
            "error",
            `[${evaluation.riskLevel.toUpperCase()}] HS ${evaluation.codeFormatted}: ${evaluation.status} — ${evaluation.detail}`,
            { title: `Vendor Risk Gate HS (${evaluation.riskLevel.toUpperCase()})` }
          )
        );
      } else if (rank >= RISK_RANK.medium) {
        logOut(
          formatAnnotation(
            "warning",
            `[${evaluation.riskLevel.toUpperCase()}] HS ${evaluation.codeFormatted}: ${evaluation.status} — ${evaluation.detail}`,
            { title: `Vendor Risk Gate HS (${evaluation.riskLevel.toUpperCase()})` }
          )
        );
      }
    }

    for (const item of procedureItems) {
      let evaluation;
      try {
        evaluation = await callProcedureApi({
          baseUrl: inputs.baseUrl,
          apiKey: inputs.apiKey,
          codeOrSlug: item.codeOrSlug,
          asOfDate: inputs.asOfDate,
          fetchImpl,
        });
      } catch (err) {
        const msg = sanitizeSingleLineError(
          err instanceof Error ? err.message : String(err),
          secretList
        );
        fatalError = msg;
        logOut(formatAnnotation("error", msg, { title: "Vendor Risk Gate TTHC Upstream Error" }));
        logErr(msg);
        counts = buildCounts(false);
        return { exitCode: 1, ...counts };
      }

      procedureResults.push(evaluation);
      const rank = RISK_RANK[evaluation.riskLevel] ?? 0;
      if (rank >= thresholdRank) {
        thresholdBreached = true;
        logOut(
          formatAnnotation(
            "error",
            `[${evaluation.riskLevel.toUpperCase()}] TTHC ${evaluation.procedureCode}: ${evaluation.status} — ${evaluation.detail}`,
            { title: `Vendor Risk Gate TTHC (${evaluation.riskLevel.toUpperCase()})` }
          )
        );
      } else if (rank >= RISK_RANK.medium) {
        logOut(
          formatAnnotation(
            "warning",
            `[${evaluation.riskLevel.toUpperCase()}] TTHC ${evaluation.procedureCode}: ${evaluation.status} — ${evaluation.detail}`,
            { title: `Vendor Risk Gate TTHC (${evaluation.riskLevel.toUpperCase()})` }
          )
        );
      }
    }

    const passed = !thresholdBreached;
    counts = buildCounts(passed);
    exitCode = passed ? 0 : 1;
    return { exitCode, ...counts };
  } finally {
    try {
      writeGithubOutputs(env.GITHUB_OUTPUT, counts);
    } catch (err) {
      logErr(`Failed to write GITHUB_OUTPUT: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (summaryEnabled && env.GITHUB_STEP_SUMMARY) {
      try {
        const md = redactSecrets(
          renderStepSummary({
            mode: offline ? "offline" : "live",
            failOnLevel,
            results,
            hsResults,
            procedureResults,
            ...counts,
            fatalError,
          }),
          secretList
        );
        writeGithubSummary(env.GITHUB_STEP_SUMMARY, md);
      } catch (err) {
        logErr(
          `Failed to write GITHUB_STEP_SUMMARY: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }
}

function isExecutedDirectly() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(entry));
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  runAction()
    .then((res) => {
      process.exit(res.exitCode);
    })
    .catch((err) => {
      const msg = sanitizeSingleLineError(err instanceof Error ? err.message : String(err));
      console.log(formatAnnotation("error", msg, { title: "Vendor Risk Gate Fatal Error" }));
      console.error(msg);
      process.exit(1);
    });
}
