#!/usr/bin/env node
/**
 * Zero-dependency Bitbucket Pipelines Legal Citation, TTHC/HS, Vendor Risk Gate & Legal Watch Digest runner.
 *
 * Emits:
 * - Bitbucket Code Insights JSON (`report` + `annotations` with `external_id`, `annotation_type`,
 *   `severity`, `path`, `line`, `summary`, `details`, and optional allowlisted `link`)
 * - Markdown Pull Request summary with bilingual EN/VI non-professional-advice disclaimers.
 *
 * Security controls:
 * - Strict URL allowlists (`https://api.dos.ai/v1/law`, `https://dichvucong.gov.vn/`, `https://luat.app/`)
 * - Fail-closed SSRF & `redirect: "manual"` guards (all 3xx & opaque redirects rejected)
 * - Bounded response body size & request timeouts
 * - Workspace path-traversal & segment-by-segment symlink-escape guards on all input and output paths
 * - Deep secret redaction across reports, annotations, summaries, logs, and errors
 *
 * Runtime: Node.js >= 20 built-ins only (zero third-party dependencies).
 * Pinned DOS CLI reference: @dos.ai/law@0.55.0
 *
 * @license Apache-2.0
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const PACKAGE_VERSION = "0.55.0";
export const PINNED_CLI_PACKAGE = "@dos.ai/law@0.55.0";
export const USER_AGENT = `dos-law-bitbucket-pipelines/${PACKAGE_VERSION}`;
export const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";
export const DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/";
export const LUAT_APP_ORIGIN_PREFIX = "https://luat.app/";
export const ANLE_TANDTC_PREFIX = "https://anle.toaan.gov.vn/";
export const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";

export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_AUDIT_FILES = 500;
export const MAX_RECORDS = 500;
export const MAX_URL_LENGTH = 2048;
export const MAX_BITBUCKET_ANNOTATIONS = 100;
export const MAX_BITBUCKET_SUMMARY_LEN = 450;

export const ALLOWED_DOS_HOSTS = Object.freeze(new Set(["api.dos.ai", "beta-api.dos.ai"]));
export const ALLOWED_DVCQG_HOSTS = Object.freeze(new Set(["dichvucong.gov.vn"]));
export const ALLOWED_LUAT_APP_HOSTS = Object.freeze(new Set(["luat.app"]));
export const ALLOWED_PRECEDENT_HOSTS = Object.freeze(new Set(["anle.toaan.gov.vn"]));
export const LOOPBACK_HOSTS = Object.freeze(new Set(["127.0.0.1", "localhost", "::1", "[::1]"]));
export const VALID_BITBUCKET_SEVERITIES = Object.freeze(new Set(["CRITICAL", "HIGH", "MEDIUM", "LOW"]));
export const VALID_BITBUCKET_ANNOTATION_TYPES = Object.freeze(
  new Set(["VULNERABILITY", "CODE_SMELL", "BUG"])
);

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en:
    "Not legal advice, not tax advice, and not professional advice. " +
    "Vietnamese legal citation effectiveness, superseded-decree alerts, DVCQG Administrative Procedures (TTHC), " +
    "HS/FTA tariff rates, and vendor/e-invoice MST risk bulletins are informational only; verify against official " +
    "sources on https://luat.app/ and https://dichvucong.gov.vn/ and consult qualified counsel before acting.",
  vi:
    "Không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. " +
    "Kết quả rà soát hiệu lực trích dẫn pháp luật Việt Nam, cảnh báo nghị định hết hiệu lực, Thủ tục hành chính (TTHC), " +
    "thuế suất HS/FTA và cảnh báo rủi ro MST nhà cung cấp/hóa đơn điện tử chỉ mang tính tham khảo; luôn đối chiếu nguồn " +
    "chính thức tại https://luat.app/ và https://dichvucong.gov.vn/ cũng như tham vấn chuyên gia trước khi quyết định.",
});

export const DEFAULT_WATCH_DOC_URIS = Object.freeze([
  "vn/luat/2019/38-2019-qh14",
  "vn/nd/2020/123-nd-cp",
  "vn/nd/2021/01-nd-cp",
  "vn/nd/2025/168-nd-cp",
  "vn/bl/2019/45-2019-qh14",
]);
export const DEFAULT_WATCH_PROCEDURE_CODES = Object.freeze(["1.001193", "1.004602", "2.002043"]);

const SKIP_WALK_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "dist-test",
  ".venv",
  "__pycache__",
]);

const LEGAL_DOC_TYPES = new Set([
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

const ASCII_CONTROL_RE = /[\u0000-\u001F\u007F]/;
const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const URI_YEAR_RE = /^(?:19|20|21)\d{2}$/;
const URI_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const URI_SEGMENT_RE = /^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;
export const TTHC_PROCEDURE_CODE_RE = /^[1-9]\.\d{6}(?:\.[A-Za-z0-9]{1,12}){0,5}$/;
const HS_CODE_RAW_ALLOWED_RE = /^[0-9. ]+$/;
const HS_CODE_NORMALIZED_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
export const MST_REGEX = /^(?:\d{10}|\d{10}-\d{3}|\d{12})$/;
const ALLOWED_MODES = new Set(["citation", "vendor-risk", "digest"]);
const ALLOWED_FAIL_LEVELS = new Set(["medium", "high", "critical"]);
const RISK_RANK = { low: 1, medium: 2, high: 3, critical: 4 };
const VALID_EFFECTIVENESS_STATUSES = new Set([
  "effective",
  "amended",
  "expired",
  "not_yet_effective",
]);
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
const SENSITIVE_KEY_RE =
  /(?:api[_-]?key|authorization|bearer|token|secret|password|passwd|private[_-]?key)/i;

// Issue #545 deterministic superseded decree registry
export const SUPERSEDED_DECREES = Object.freeze([
  Object.freeze({
    docNumber: "01/2021/NĐ-CP",
    canonicalUri: "vn/nd/2021/01-nd-cp",
    uriAliases: Object.freeze(["vn/nd/2021/01-nd-cp", "vn/nd/2021/01-2021-nd-cp"]),
    pattern: /0?1\/2021\/N[ĐD]-CP/giu,
    replacementDocNumber: "168/2025/NĐ-CP",
    replacementUri: "vn/nd/2025/168-nd-cp",
    effectiveStartDate: "2021-01-04",
    supersededEffectiveDate: "2025-07-01",
    driftSeverity: "expired",
    messageEn:
      "Decree 01/2021/NĐ-CP expired and was replaced by Decree 168/2025/NĐ-CP on enterprise registration (effective 2025-07-01).",
    messageVi:
      "Nghị định 01/2021/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 168/2025/NĐ-CP về đăng ký doanh nghiệp (hiệu lực từ 2025-07-01).",
  }),
]);

export const OFFLINE_LAW_FIXTURES = Object.freeze({
  "vn/nd/2021/01-nd-cp": Object.freeze({
    uri: "vn/nd/2021/01-nd-cp",
    doc_number: "01/2021/NĐ-CP",
    title: "Nghị định về đăng ký doanh nghiệp",
    effectiveness_status: "expired",
    valid_range: ["2021-01-04", "2025-07-01"],
    replaced_by_doc_number: "168/2025/NĐ-CP",
    replaced_by_uri: "vn/nd/2025/168-nd-cp",
    modifying_edges: [
      {
        relation_type: "replaces",
        source_node_uri: "vn/nd/2025/168-nd-cp",
        effective_from: "2025-07-01",
      },
    ],
  }),
  "vn/nd/2025/168-nd-cp": Object.freeze({
    uri: "vn/nd/2025/168-nd-cp",
    doc_number: "168/2025/NĐ-CP",
    title: "Nghị định về đăng ký doanh nghiệp (thay thế NĐ 01/2021/NĐ-CP)",
    effectiveness_status: "effective",
    valid_range: ["2025-07-01", null],
    modifying_edges: [],
  }),
  "vn/nd/2020/123-nd-cp": Object.freeze({
    uri: "vn/nd/2020/123-nd-cp",
    doc_number: "123/2020/NĐ-CP",
    title: "Nghị định quy định về hóa đơn, chứng từ",
    effectiveness_status: "amended",
    valid_range: ["2022-07-01", null],
    modifying_edges: [
      {
        relation_type: "amends",
        source_node_uri: "vn/nd/2025/70-nd-cp",
        effective_from: "2025-06-01",
      },
    ],
  }),
  "vn/nd/2020/123-nd-cp/art-10": Object.freeze({
    uri: "vn/nd/2020/123-nd-cp/art-10",
    doc_number: "123/2020/NĐ-CP",
    title: "Nghị định 123/2020/NĐ-CP — Điều 10 (Nội dung của hóa đơn)",
    effectiveness_status: "amended",
    valid_range: ["2022-07-01", null],
    modifying_edges: [
      {
        relation_type: "amends",
        source_node_uri: "vn/nd/2025/70-nd-cp",
        effective_from: "2025-06-01",
      },
    ],
  }),
  "vn/luat/2019/38-2019-qh14": Object.freeze({
    uri: "vn/luat/2019/38-2019-qh14",
    doc_number: "38/2019/QH14",
    title: "Luật Quản lý thuế 2019",
    effectiveness_status: "amended",
    valid_range: ["2020-07-01", null],
    modifying_edges: [
      {
        relation_type: "amends",
        source_node_uri: "vn/luat/2024/56-2024-qh15",
        effective_from: "2025-01-01",
      },
    ],
  }),
  "vn/tt/2021/78-2021-tt-btc": Object.freeze({
    uri: "vn/tt/2021/78-2021-tt-btc",
    doc_number: "78/2021/TT-BTC",
    title: "Thông tư hướng dẫn Luật Quản lý thuế và Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ",
    effectiveness_status: "effective",
    valid_range: ["2022-07-01", null],
    modifying_edges: [],
  }),
  "vn/bl/2019/45-2019-qh14": Object.freeze({
    uri: "vn/bl/2019/45-2019-qh14",
    doc_number: "45/2019/QH14",
    title: "Bộ luật Lao động 2019",
    effectiveness_status: "effective",
    valid_range: ["2021-01-01", null],
    modifying_edges: [],
  }),
  "vn/bl/2019/45-2019-qh14/art-20": Object.freeze({
    uri: "vn/bl/2019/45-2019-qh14/art-20",
    doc_number: "45/2019/QH14",
    title: "Bộ luật Lao động 2019 — Điều 20 (Loại hợp đồng lao động)",
    effectiveness_status: "effective",
    valid_range: ["2021-01-01", null],
    modifying_edges: [],
  }),
  "vn/nd/2023/26-2023-nd-cp": Object.freeze({
    uri: "vn/nd/2023/26-2023-nd-cp",
    doc_number: "26/2023/NĐ-CP",
    title: "Nghị định về Biểu thuế xuất khẩu, Biểu thuế nhập khẩu ưu đãi",
    effectiveness_status: "effective",
    valid_range: ["2023-07-15", null],
    modifying_edges: [],
  }),
});

export const OFFLINE_PROCEDURE_FIXTURES = Object.freeze({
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
        drift_effective_from: "2025-07-01",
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
        drift_effective_from: "2025-07-01",
        drift_message:
          "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01); confirm latest filing checklist on DVCQG.",
      },
    ],
  }),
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

export const OFFLINE_VENDOR_FIXTURES = Object.freeze({
  "0100109106": Object.freeze({
    riskLevel: "low",
    status: "no_adverse_record",
    invoiceVerdict: "no_notice_recorded_verify_directly",
    officialName: "Công ty Cổ phần Mẫu Hợp Lệ (Offline Fixture)",
    detail: "No adverse tax bulletin recorded in offline fixture; verify directly on live API.",
  }),
  "0312345678": Object.freeze({
    riskLevel: "medium",
    status: "status_unverified",
    invoiceVerdict: "issued_before_notice",
    officialName: "Công ty TNHH Mẫu Cần Đối Chiếu (Offline Fixture)",
    detail: "issued_before_notice — manual accounting review recommended before settlement.",
  }),
  "0108888888": Object.freeze({
    riskLevel: "high",
    status: "adverse_bulletin_recorded",
    invoiceVerdict: "seller_status_abnormal_date_unknown",
    officialName: "Công ty Mẫu Cảnh Báo Cơ Quan Thuế (Offline Fixture)",
    detail: "adverse_bulletin_recorded — hold payment until tax status is confirmed.",
  }),
  "0309999999": Object.freeze({
    riskLevel: "critical",
    status: "tax_status_abnormal",
    invoiceVerdict: "issued_during_adverse_notice_window",
    officialName: "Công ty TNHH Mẫu Rủi Ro Cao (Offline Fixture)",
    detail: "tax_abandoned_address; tax_status_code=06 — fail-closed payment HOLD.",
  }),
});

const OFFLINE_LAW_URI_ALIASES = Object.freeze({
  "vn/nd/2021/01-2021-nd-cp": "vn/nd/2021/01-nd-cp",
  "vn/nd/2025/168-2025-nd-cp": "vn/nd/2025/168-nd-cp",
  "vn/nd/2020/123-2020-nd-cp": "vn/nd/2020/123-nd-cp",
  "vn/nd/2023/26-nd-cp": "vn/nd/2023/26-2023-nd-cp",
});

// ---------------------------------------------------------------------------
// Security, Timezone, Redaction, SSRF, URL Allowlist & Workspace Path Guards
// ---------------------------------------------------------------------------

export function formatVietnamIsoDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: VIETNAM_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

export function validateIsoDate(rawDate, fieldName = "as_of_date") {
  if (typeof rawDate !== "string" || !ISO_DATE_RE.test(rawDate.trim())) {
    throw new Error(`${fieldName} must be an ISO date in YYYY-MM-DD format`);
  }
  const trimmed = rawDate.trim();
  const [y, m, d] = trimmed.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new Error(`${fieldName} "${trimmed}" is not a valid calendar date`);
  }
  return trimmed;
}

export function redactSecrets(text, extraSecrets = []) {
  let out = String(text ?? "")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/Basic\s+[A-Za-z0-9+/=_-]+/gi, "Basic [REDACTED]")
    .replace(/(https?:\/\/)([^\s/@"'`]+):([^\s/@"'`]+)@/gi, "$1[REDACTED]:[REDACTED]@")
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/whsec_[A-Za-z0-9_.-]+/g, "whsec_[REDACTED]")
    .replace(/gl(?:pat|rt|cbt|imt)-[A-Za-z0-9_.-]+/g, "gl_[REDACTED]")
    .replace(/ATBB[A-Za-z0-9_.-]{8,}/g, "ATBB[REDACTED]")
    .replace(/x-token-auth:[^\s@"'`]+/gi, "x-token-auth:[REDACTED]");

  const literals = Array.from(
    new Set(
      (Array.isArray(extraSecrets) ? extraSecrets : [])
        .flatMap((v) => (typeof v === "string" && v ? [v, v.trim()] : []))
        .filter((v) => v.length >= 4)
    )
  ).sort((a, b) => b.length - a.length);

  for (const secret of literals) {
    out = out.replaceAll(secret, "[REDACTED]");
  }
  return out;
}

export function deepRedactSecrets(value, extraSecrets = [], seen = new WeakSet()) {
  if (typeof value === "string") {
    return redactSecrets(value, extraSecrets);
  }
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (seen.has(value)) {
    return "[Circular]";
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => deepRedactSecrets(item, extraSecrets, seen));
    }
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      const safeKey = redactSecrets(key, extraSecrets);
      if (SENSITIVE_KEY_RE.test(key) && typeof val === "string" && val.trim().length > 0) {
        out[safeKey] = "[REDACTED]";
      } else {
        out[safeKey] = deepRedactSecrets(val, extraSecrets, seen);
      }
    }
    return out;
  } finally {
    seen.delete(value);
  }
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

export function isLoopbackHost(hostname) {
  const normalized = String(hostname ?? "").toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "127.0.0.1" || normalized === "localhost" || normalized === "::1";
}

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
    if (normalized === "::" || normalized === "0:0:0:0:0:0:0:0" || normalized === "::1") {
      return true;
    }
    if (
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
      return isPrivateIpv4Octets((hi >> 8) & 0xff, hi & 0xff);
    }
  }
  return false;
}

export function validateDosLawBaseUrl(
  rawUrl = DEFAULT_BASE_URL,
  { allowLoopback = false } = {}
) {
  if (typeof rawUrl !== "string") {
    throw new Error("DOS_LAW_BASE_URL must be a non-empty string");
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    throw new Error("DOS_LAW_BASE_URL is empty, too long, or contains whitespace/control chars");
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("DOS_LAW_BASE_URL is not a valid URL");
  }
  if (parsed.username || parsed.password) {
    throw new Error("DOS_LAW_BASE_URL must not contain embedded credentials");
  }
  if (parsed.search || parsed.hash) {
    throw new Error("DOS_LAW_BASE_URL must not contain query parameters or fragments");
  }
  if (parsed.pathname.includes("..") || trimmed.includes("..")) {
    throw new Error("DOS_LAW_BASE_URL must not contain path traversal segments");
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  const cleanPath = parsed.pathname.replace(/\/+$/, "");

  if (parsed.protocol === "https:" && ALLOWED_DOS_HOSTS.has(host)) {
    if (parsed.port && parsed.port !== "443") {
      throw new Error("DOS_LAW_BASE_URL must use default HTTPS port 443");
    }
    if (cleanPath !== "/v1/law") {
      throw new Error("DOS_LAW_BASE_URL path must be /v1/law");
    }
    return `${parsed.origin}${cleanPath}`;
  }

  if (
    allowLoopback &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    LOOPBACK_HOSTS.has(host)
  ) {
    if (cleanPath !== "/v1/law") {
      throw new Error("Loopback DOS_LAW_BASE_URL path must be /v1/law");
    }
    return `${parsed.origin}${cleanPath}`;
  }

  throw new Error(
    `DOS_LAW_BASE_URL host "${host}" or protocol "${parsed.protocol}" is not allowlisted (expected https://api.dos.ai/v1/law)`
  );
}

function sanitizePinnedHttpsUrl(rawUrl, allowedHosts, requiredPrefix) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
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
    parsed.username ||
    parsed.password ||
    !allowedHosts.has(parsed.hostname.toLowerCase()) ||
    (parsed.port && parsed.port !== "443")
  ) {
    return null;
  }
  return parsed.href.startsWith(requiredPrefix) ? parsed.href : null;
}

export function sanitizeDvcqgUrl(rawUrl) {
  return sanitizePinnedHttpsUrl(rawUrl, ALLOWED_DVCQG_HOSTS, DVCQG_SOURCE_URL_PREFIX);
}

export function sanitizeLuatAppUrl(rawUrl) {
  return sanitizePinnedHttpsUrl(rawUrl, ALLOWED_LUAT_APP_HOSTS, LUAT_APP_ORIGIN_PREFIX);
}

export function sanitizePrecedentUrl(rawUrl) {
  return sanitizePinnedHttpsUrl(rawUrl, ALLOWED_PRECEDENT_HOSTS, ANLE_TANDTC_PREFIX);
}

async function readBoundedText(response, maxBytes) {
  const cl = response.headers?.get?.("content-length");
  if (cl) {
    const declared = Number(cl);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`Response exceeded maximum allowed size of ${maxBytes} bytes`);
    }
  }
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8");

  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (encoder.encode(text).byteLength > maxBytes) {
      throw new Error(`Response exceeded maximum allowed size of ${maxBytes} bytes`);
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
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Response exceeded maximum allowed size of ${maxBytes} bytes`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock?.();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return decoder.decode(combined);
}

export async function fetchJsonStrict(
  url,
  {
    method = "GET",
    headers = {},
    body = undefined,
    expectedOrigin = null,
    allowLoopback = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    secretsToRedact = [],
    fetchImpl = globalThis.fetch,
  } = {}
) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch API is unavailable");
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Invalid HTTP request URL");
  }
  if (parsed.username || parsed.password) {
    throw new Error("HTTP request URL must not contain embedded credentials");
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  const loopback = isLoopbackHost(host);
  if (parsed.protocol === "http:") {
    if (!allowLoopback || !loopback) {
      throw new Error(`Plain http:// blocked by SSRF guard for host "${host}"`);
    }
  } else if (parsed.protocol === "https:") {
    if (!loopback && isSsrfBlockedHost(host)) {
      throw new Error(`SSRF guard blocked private, link-local, or metadata host "${host}"`);
    }
    if (loopback && !allowLoopback) {
      throw new Error(`Loopback host "${host}" is disabled unless allowLoopback is set`);
    }
  } else {
    throw new Error(`Unsupported protocol "${parsed.protocol}"`);
  }
  if (expectedOrigin && parsed.origin !== expectedOrigin) {
    throw new Error(`Origin mismatch blocked by SSRF guard: expected ${expectedOrigin}`);
  }

  const reqHeaders = {
    Accept: "application/json",
    "User-Agent": USER_AGENT,
    ...headers,
  };
  const init = {
    method,
    headers: reqHeaders,
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  };
  if (body !== undefined) {
    reqHeaders["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetchImpl(parsed.toString(), init);
  } catch (err) {
    throw new Error(
      redactSecrets(
        `HTTP ${method} ${parsed.origin}${parsed.pathname} failed: ${err?.message || String(err)}`,
        secretsToRedact
      )
    );
  }

  if (
    response.type === "opaqueredirect" ||
    (response.status >= 300 && response.status < 400)
  ) {
    throw new Error(
      redactSecrets(
        `HTTP ${method} ${parsed.origin}${parsed.pathname} blocked: unexpected redirect (${response.status}) is not permitted`,
        secretsToRedact
      )
    );
  }

  let rawText;
  try {
    rawText = await readBoundedText(response, maxResponseBytes);
  } catch (err) {
    throw new Error(redactSecrets(err?.message || String(err), secretsToRedact));
  }

  let data = null;
  if (rawText.trim()) {
    try {
      data = JSON.parse(rawText);
    } catch (err) {
      if (response.ok) {
        throw new Error(
          redactSecrets(
            `Invalid JSON response from ${method} ${parsed.origin}${parsed.pathname}: ${err?.message || String(err)}`,
            secretsToRedact
          )
        );
      }
      data = null;
    }
  }
  return { status: response.status, ok: response.ok, data, rawText };
}

function lstatOrNull(targetPath) {
  try {
    return lstatSync(targetPath);
  } catch {
    return null;
  }
}

export function isWithinWorkspaceRoot(workspaceRoot, targetPath) {
  const rel = relative(workspaceRoot, targetPath);
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\") && !isAbsolute(rel))
  );
}

export function assertSafeWorkspaceRoot(workspaceDir) {
  if (typeof workspaceDir !== "string" || !workspaceDir.trim() || workspaceDir.includes("\0")) {
    throw new Error("Workspace directory path must be non-empty without NUL bytes");
  }
  if (ASCII_CONTROL_RE.test(workspaceDir)) {
    throw new Error("Workspace directory path must not contain ASCII control characters");
  }
  const abs = resolve(workspaceDir);
  if (!existsSync(abs)) {
    throw new Error(`Workspace directory does not exist: "${workspaceDir}"`);
  }
  const realRoot = realpathSync(abs);
  if (!statSync(realRoot).isDirectory()) {
    throw new Error(`Workspace path is not a directory: "${workspaceDir}"`);
  }
  return realRoot;
}

function resolveCandidateInsideWorkspace(workspaceDir, rawPath) {
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    throw new Error("File path must be a non-empty string");
  }
  if (rawPath.includes("\0") || ASCII_CONTROL_RE.test(rawPath)) {
    throw new Error(`Invalid file path "${rawPath.slice(0, 64)}": control/NUL bytes disallowed`);
  }
  const trimmed = rawPath.trim();
  const posixRaw = trimmed.replace(/\\/g, "/");
  if (posixRaw.split("/").includes("..")) {
    throw new Error(`Path traversal blocked for "${trimmed}": '..' segments are disallowed`);
  }

  const resolvedInputWorkspace = resolve(workspaceDir);
  const realWorkspaceRoot = assertSafeWorkspaceRoot(workspaceDir);

  let candidateAbs;
  if (isAbsolute(trimmed) || posixRaw.startsWith("/") || /^[A-Za-z]:/.test(trimmed)) {
    const absInput = resolve(trimmed);
    if (isWithinWorkspaceRoot(realWorkspaceRoot, absInput)) {
      candidateAbs = absInput;
    } else if (isWithinWorkspaceRoot(resolvedInputWorkspace, absInput)) {
      candidateAbs = resolve(realWorkspaceRoot, relative(resolvedInputWorkspace, absInput));
    } else {
      throw new Error(`Path traversal blocked for "${trimmed}": resolves outside workspace root`);
    }
  } else {
    candidateAbs = resolve(realWorkspaceRoot, posixRaw);
  }

  if (!isWithinWorkspaceRoot(realWorkspaceRoot, candidateAbs) || candidateAbs === realWorkspaceRoot) {
    throw new Error(`Path traversal blocked for "${trimmed}": resolves outside workspace root`);
  }
  return { realWorkspaceRoot, candidateAbs, trimmed };
}

export function resolveSafeWorkspaceFile(
  workspaceDir,
  rawFilePath,
  { maxFileBytes = MAX_FILE_BYTES } = {}
) {
  const { realWorkspaceRoot, candidateAbs, trimmed } = resolveCandidateInsideWorkspace(
    workspaceDir,
    rawFilePath
  );
  const relFromRoot = relative(realWorkspaceRoot, candidateAbs).replace(/\\/g, "/");
  const segments = relFromRoot.split("/").filter(Boolean);

  let cursor = realWorkspaceRoot;
  for (const segment of segments) {
    cursor = join(cursor, segment);
    const lst = lstatOrNull(cursor);
    if (!lst) {
      throw new Error(`Target file not found: "${trimmed}"`);
    }
    if (lst.isSymbolicLink()) {
      let realTarget;
      try {
        realTarget = realpathSync(cursor);
      } catch {
        throw new Error(`Dangling symlink escape blocked for "${trimmed}"`);
      }
      if (!isWithinWorkspaceRoot(realWorkspaceRoot, realTarget) || realTarget === realWorkspaceRoot) {
        throw new Error(`Symlink escape blocked for "${trimmed}": resolves outside workspace root`);
      }
      cursor = realTarget;
    }
  }

  const finalReal = realpathSync(cursor);
  if (!isWithinWorkspaceRoot(realWorkspaceRoot, finalReal) || finalReal === realWorkspaceRoot) {
    throw new Error(`Symlink escape blocked for "${trimmed}": resolves outside workspace root`);
  }
  const st = statSync(finalReal);
  if (!st.isFile()) {
    throw new Error(`Target path is not a regular file: "${trimmed}"`);
  }
  if (st.size > maxFileBytes) {
    throw new Error(
      `Target file exceeds maximum allowed size (${st.size} > ${maxFileBytes} bytes): "${relFromRoot}"`
    );
  }

  return {
    workspaceRoot: realWorkspaceRoot,
    absPath: finalReal,
    relPath: relative(realWorkspaceRoot, finalReal).replace(/\\/g, "/"),
    sizeBytes: st.size,
  };
}

export function resolveSafeWorkspaceOutputPath(workspaceDir, rawOutPath) {
  const { realWorkspaceRoot, candidateAbs, trimmed } = resolveCandidateInsideWorkspace(
    workspaceDir,
    rawOutPath
  );
  const relFromRoot = relative(realWorkspaceRoot, candidateAbs).replace(/\\/g, "/");
  const segments = relFromRoot.split("/").filter(Boolean);

  let cursor = realWorkspaceRoot;
  for (let i = 0; i < segments.length; i += 1) {
    const nextCursor = join(cursor, segments[i]);
    const lst = lstatOrNull(nextCursor);
    if (!lst) {
      const finalPath = join(cursor, ...segments.slice(i));
      if (!isWithinWorkspaceRoot(realWorkspaceRoot, finalPath) || finalPath === realWorkspaceRoot) {
        throw new Error(`Path traversal blocked for output "${trimmed}"`);
      }
      return {
        workspaceRoot: realWorkspaceRoot,
        absPath: finalPath,
        relPath: relative(realWorkspaceRoot, finalPath).replace(/\\/g, "/"),
      };
    }
    if (lst.isSymbolicLink()) {
      let realTarget;
      try {
        realTarget = realpathSync(nextCursor);
      } catch {
        throw new Error(`Dangling symlink blocked for output "${trimmed}"`);
      }
      if (!isWithinWorkspaceRoot(realWorkspaceRoot, realTarget) || realTarget === realWorkspaceRoot) {
        throw new Error(`Symlink escape blocked for output "${trimmed}"`);
      }
      cursor = realTarget;
    } else {
      cursor = nextCursor;
    }
  }

  if (statSync(cursor).isDirectory()) {
    throw new Error(`Output path "${trimmed}" is a directory, not a file`);
  }
  return {
    workspaceRoot: realWorkspaceRoot,
    absPath: cursor,
    relPath: relative(realWorkspaceRoot, cursor).replace(/\\/g, "/"),
  };
}

function globToRegExp(globPattern) {
  const normalized = globPattern.replace(/\\/g, "/").replace(/^\.\//, "");
  let rx = "^";
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (ch === "*") {
      if (normalized[i + 1] === "*") {
        if (normalized[i + 2] === "/") {
          rx += "(?:.+/)?";
          i += 2;
        } else {
          rx += ".*";
          i += 1;
        }
      } else {
        rx += "[^/]*";
      }
    } else if (ch === "?") {
      rx += "[^/]";
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      rx += `\\${ch}`;
    } else {
      rx += ch;
    }
  }
  rx += "$";
  return new RegExp(rx);
}

function resolveSafeWorkspaceEntry(workspaceDir, rawPath, { allowMissing = false } = {}) {
  const { realWorkspaceRoot, candidateAbs, trimmed } = resolveCandidateInsideWorkspace(
    workspaceDir,
    rawPath
  );
  const relFromRoot = relative(realWorkspaceRoot, candidateAbs).replace(/\\/g, "/");
  const segments = relFromRoot.split("/").filter(Boolean);

  let cursor = realWorkspaceRoot;
  for (const segment of segments) {
    cursor = join(cursor, segment);
    const lst = lstatOrNull(cursor);
    if (!lst) {
      if (allowMissing) {
        return { exists: false, workspaceRoot: realWorkspaceRoot, absPath: null, relPath: null };
      }
      throw new Error(`Target path not found: "${trimmed}"`);
    }
    if (lst.isSymbolicLink()) {
      let realTarget;
      try {
        realTarget = realpathSync(cursor);
      } catch {
        throw new Error(`Dangling symlink escape blocked for "${trimmed}"`);
      }
      if (!isWithinWorkspaceRoot(realWorkspaceRoot, realTarget) || realTarget === realWorkspaceRoot) {
        throw new Error(`Symlink escape blocked for "${trimmed}": resolves outside workspace root`);
      }
      cursor = realTarget;
    }
  }

  const finalReal = realpathSync(cursor);
  if (!isWithinWorkspaceRoot(realWorkspaceRoot, finalReal) || finalReal === realWorkspaceRoot) {
    throw new Error(`Symlink escape blocked for "${trimmed}": resolves outside workspace root`);
  }
  return {
    exists: true,
    workspaceRoot: realWorkspaceRoot,
    absPath: finalReal,
    relPath: relative(realWorkspaceRoot, finalReal).replace(/\\/g, "/"),
    stat: statSync(finalReal),
  };
}

function walkWorkspaceRegularFiles(workspaceRoot, dir, out, seenDirs, matcher = null) {
  if (out.length >= MAX_AUDIT_FILES) return;
  const realDir = realpathSync(dir);
  if (!isWithinWorkspaceRoot(workspaceRoot, realDir) || seenDirs.has(realDir)) return;
  seenDirs.add(realDir);

  const maybePush = (absPath, st) => {
    if (!st.isFile() || st.size > MAX_FILE_BYTES) return;
    const relPath = relative(workspaceRoot, absPath).replace(/\\/g, "/");
    if (matcher && !matcher.test(relPath)) return;
    out.push({ absPath, relPath });
  };

  for (const entry of readdirSync(realDir, { withFileTypes: true })) {
    if (out.length >= MAX_AUDIT_FILES) break;
    if (SKIP_WALK_DIRS.has(entry.name)) continue;
    const full = join(realDir, entry.name);
    const lst = lstatOrNull(full);
    if (!lst) continue;
    if (lst.isSymbolicLink()) {
      let realTarget;
      try {
        realTarget = realpathSync(full);
      } catch {
        continue;
      }
      if (!isWithinWorkspaceRoot(workspaceRoot, realTarget)) continue;
      const st = statSync(realTarget);
      if (st.isDirectory()) {
        walkWorkspaceRegularFiles(workspaceRoot, realTarget, out, seenDirs, matcher);
      } else {
        maybePush(realTarget, st);
      }
      continue;
    }
    if (lst.isDirectory()) {
      walkWorkspaceRegularFiles(workspaceRoot, full, out, seenDirs, matcher);
    } else {
      maybePush(full, lst);
    }
  }
}

export function expandWorkspacePaths(workspaceDir, rawPathSpecs) {
  const realWorkspaceRoot = assertSafeWorkspaceRoot(workspaceDir);
  const specs = (Array.isArray(rawPathSpecs) ? rawPathSpecs : [rawPathSpecs])
    .flatMap((s) => String(s ?? "").split(/[\r\n,]+/))
    .map((s) => s.trim())
    .filter(Boolean);

  if (specs.length === 0) {
    throw new Error("At least one target file path or glob must be provided");
  }

  const resolvedMap = new Map();

  for (const spec of specs) {
    if (spec.includes("\0") || ASCII_CONTROL_RE.test(spec)) {
      throw new Error(`Invalid path specification "${spec.slice(0, 64)}"`);
    }
    const posixSpec = spec.replace(/\\/g, "/").replace(/^\.\//, "");
    if (posixSpec.split("/").includes("..")) {
      throw new Error(`Path traversal blocked for "${spec}": '..' segments are disallowed`);
    }

    if (/[*?]/.test(posixSpec)) {
      if (isAbsolute(spec) || posixSpec.startsWith("/") || /^[A-Za-z]:/.test(spec)) {
        throw new Error(`Absolute glob pattern blocked: "${spec}"`);
      }
      const parts = posixSpec.split("/");
      const staticParts = [];
      for (const part of parts) {
        if (/[*?]/.test(part)) break;
        if (part) staticParts.push(part);
      }
      let walkRoot = realWorkspaceRoot;
      if (staticParts.length > 0) {
        const prefixEntry = resolveSafeWorkspaceEntry(realWorkspaceRoot, staticParts.join("/"), {
          allowMissing: true,
        });
        if (!prefixEntry.exists || !prefixEntry.stat.isDirectory()) {
          continue;
        }
        walkRoot = prefixEntry.absPath;
      }
      const matched = [];
      const matcher = globToRegExp(posixSpec);
      walkWorkspaceRegularFiles(realWorkspaceRoot, walkRoot, matched, new Set(), matcher);
      for (const item of matched) {
        resolvedMap.set(item.relPath, item);
      }
      continue;
    }

    const entry = resolveSafeWorkspaceEntry(realWorkspaceRoot, spec);
    if (entry.stat.isDirectory()) {
      const dirFiles = [];
      walkWorkspaceRegularFiles(realWorkspaceRoot, entry.absPath, dirFiles, new Set(), null);
      for (const item of dirFiles) {
        resolvedMap.set(item.relPath, item);
      }
      continue;
    }

    if (!entry.stat.isFile()) {
      throw new Error(`Target path is not a regular file: "${spec}"`);
    }
    if (entry.stat.size > MAX_FILE_BYTES) {
      throw new Error(
        `Target file exceeds maximum allowed size (${entry.stat.size} > ${MAX_FILE_BYTES} bytes): "${entry.relPath}"`
      );
    }
    resolvedMap.set(entry.relPath, { absPath: entry.absPath, relPath: entry.relPath });
  }

  return Array.from(resolvedMap.values()).sort((a, b) => a.relPath.localeCompare(b.relPath));
}

// ---------------------------------------------------------------------------
// Domain Validators & Parsers
// ---------------------------------------------------------------------------

export function validateCanonicalUriSyntax(rawCandidate) {
  if (typeof rawCandidate !== "string") {
    return "Canonical URI must be a non-empty string.";
  }
  const trimmed = rawCandidate.trim();
  const hashIdx = trimmed.indexOf("#");
  const uri = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  if (uri.length < 8 || uri.length > 256 || uri.includes("..") || uri.includes("//")) {
    return "Canonical URI length or path syntax is invalid.";
  }
  const parts = uri.split("/");
  if (parts.length < 4) {
    return "Canonical URI must follow vn/{doc_type}/{year}/{normalized_number}.";
  }
  const [country, docType, yearStr, normalizedNumber, ...segments] = parts;
  if (country !== "vn") return "Canonical URI country prefix must be 'vn'.";
  if (!LEGAL_DOC_TYPES.has(docType)) return `Unknown Canonical URI doc_type "${docType}".`;
  if (!URI_YEAR_RE.test(yearStr)) {
    return `Invalid Canonical URI year "${yearStr}" (expected 1900..2199).`;
  }
  if (!URI_SLUG_RE.test(normalizedNumber)) {
    return `Invalid normalized document number slug "${normalizedNumber}".`;
  }
  let lastDepth = 0;
  for (const seg of segments) {
    const m = URI_SEGMENT_RE.exec(seg);
    if (!m) return `Invalid structural segment "${seg}" in Canonical URI.`;
    const depth = SEGMENT_DEPTH[m[1]];
    if (depth <= lastDepth) {
      return `Invalid structural hierarchy order at "${seg}" (depth must strictly increase).`;
    }
    lastDepth = depth;
  }
  return null;
}

export function validateCanonicalUri(rawUri) {
  const err = validateCanonicalUriSyntax(rawUri);
  if (err) {
    throw new Error(`Invalid Canonical URI "${String(rawUri ?? "").slice(0, 80)}": ${err}`);
  }
  const trimmed = rawUri.trim();
  const hashIdx = trimmed.indexOf("#");
  return hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
}

export function isConsolidatedVbhnRef(docUri, docNumber = "") {
  const uri = String(docUri ?? "").trim().toLowerCase();
  if (uri.startsWith("vn/vbhn/") || uri.includes("/vbhn-")) return true;
  return /\bVBHN\b/i.test(String(docNumber ?? "")) || /\/VBHN-/i.test(String(docNumber ?? ""));
}

export function buildLuatAppUriUrl(canonicalUri) {
  const valid = validateCanonicalUri(canonicalUri);
  return sanitizeLuatAppUrl(`https://luat.app/law/${valid}`);
}

export function isValidTthcProcedureCode(raw) {
  if (typeof raw !== "string" || CONTROL_OR_SPACE_RE.test(raw)) return false;
  const trimmed = raw.trim();
  if (
    trimmed.length < 8 ||
    trimmed.length > 64 ||
    trimmed.includes("..") ||
    trimmed.includes("/") ||
    trimmed.includes("\\")
  ) {
    return false;
  }
  return TTHC_PROCEDURE_CODE_RE.test(trimmed);
}

export function normalizeHsCodeInput(raw) {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) return null;
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 32 ||
    trimmed.includes("..") ||
    !HS_CODE_RAW_ALLOWED_RE.test(trimmed)
  ) {
    return null;
  }
  const digits = trimmed.replace(/[. ]+/g, "");
  return HS_CODE_NORMALIZED_RE.test(digits) ? digits : null;
}

export function formatHsCodeDigits(digits) {
  if (typeof digits !== "string") return "";
  if (digits.length === 8) return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`;
  if (digits.length === 6) return `${digits.slice(0, 4)}.${digits.slice(4, 6)}`;
  return digits;
}

export function isValidMst(raw) {
  return typeof raw === "string" && MST_REGEX.test(raw.trim());
}

export function matchSupersededDecreeByUri(canonicalUri) {
  if (typeof canonicalUri !== "string") return null;
  for (const entry of SUPERSEDED_DECREES) {
    for (const alias of entry.uriAliases) {
      if (canonicalUri === alias || canonicalUri.startsWith(`${alias}/`)) {
        return entry;
      }
    }
  }
  return null;
}

function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function getLineNumber(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi + 1;
}

function stripTrailingPunctuation(raw) {
  let out = raw;
  while (out.length > 0 && ":;,)]`\"'*_~|.".includes(out[out.length - 1])) {
    out = out.slice(0, -1);
  }
  return out;
}

function extractAuthority(rawUrl) {
  const idx = rawUrl.indexOf("://");
  if (idx === -1) return "";
  const rest = rawUrl.slice(idx + 3);
  const end = rest.search(/[/?#]/);
  return (end === -1 ? rest : rest.slice(0, end)).toLowerCase();
}

export function extractFileCitations(text, relPath = "document.md") {
  if (!text) return [];
  const lineStarts = buildLineStarts(text);
  const items = new Map();
  const consumed = new Uint8Array(text.length);
  const markConsumed = (start, end) => {
    const hi = Math.min(end, consumed.length);
    for (let i = Math.max(0, start); i < hi; i += 1) consumed[i] = 1;
  };
  const upsert = (key, factory, line) => {
    const existing = items.get(key);
    if (!existing) {
      const created = factory();
      created.filePath = relPath;
      created.line = line;
      created.lines = [line];
      items.set(key, created);
      return;
    }
    if (!existing.lines.includes(line)) {
      existing.lines.push(line);
    }
  };

  const urlRe = /https?:\/\/[^\s"'`<>()[\]{},;!*|~\\“”‘’«»…–—]+/gi;
  let match;
  while ((match = urlRe.exec(text)) !== null) {
    const start = match.index;
    let rawUrl = stripTrailingPunctuation(match[0]);
    while (rawUrl.endsWith("?")) rawUrl = rawUrl.slice(0, -1);
    if (!rawUrl) continue;
    markConsumed(start, start + rawUrl.length);
    const line = getLineNumber(lineStarts, start);
    const authority = extractAuthority(rawUrl);

    if (/(?:^|[.@])dichvucong\.gov\.vn(?=$|[.:@])/.test(authority)) {
      const safeDvcqg = sanitizeDvcqgUrl(rawUrl);
      if (!safeDvcqg) {
        upsert(
          `bad-dvcqg:${rawUrl}`,
          () => ({
            kind: "dvcqg_url",
            matchedText: rawUrl,
            sourceUrl: rawUrl,
            status: "INVALID_DVCQG_URL",
            invalid: true,
            error:
              "DVCQG URL must use exact https://dichvucong.gov.vn/ origin on default port 443 without credentials.",
            warnings: [],
          }),
          line
        );
        continue;
      }
      const maThuTuc = new URL(safeDvcqg).searchParams.get("ma_thu_tuc");
      if (maThuTuc !== null) {
        const trimmed = maThuTuc.trim();
        if (isValidTthcProcedureCode(trimmed)) {
          upsert(
            `tthc:${trimmed}`,
            () => ({
              kind: "procedure_code",
              matchedText: trimmed,
              procedureCode: trimmed,
              sourceUrl: safeDvcqg,
              status: "EXTRACTED",
              invalid: false,
              warnings: [],
            }),
            line
          );
        } else if (trimmed) {
          upsert(
            `bad-tthc:${trimmed}`,
            () => ({
              kind: "procedure_code",
              matchedText: trimmed,
              procedureCode: trimmed,
              sourceUrl: safeDvcqg,
              status: "INVALID_PROCEDURE_CODE",
              invalid: true,
              error: `Invalid DVCQG TTHC procedure code "${trimmed}".`,
              warnings: [],
            }),
            line
          );
        }
      }
      continue;
    }

    if (/(?:^|[.@])luat\.app(?=$|[.:@])/.test(authority)) {
      const safeLuat = sanitizeLuatAppUrl(rawUrl);
      if (!safeLuat) {
        upsert(
          `bad-luat:${rawUrl}`,
          () => ({
            kind: "luat_app_url",
            matchedText: rawUrl,
            sourceUrl: rawUrl,
            status: "INVALID_LUAT_APP_URL",
            invalid: true,
            error:
              "Luat.app URL must use exact https://luat.app/ origin on default port 443 without credentials.",
            warnings: [],
          }),
          line
        );
        continue;
      }
      const pathMatch = /^\/(?:law\/)?(vn\/.+)$/.exec(new URL(safeLuat).pathname);
      if (pathMatch) {
        const candidate = pathMatch[1].replace(/\/+$/, "");
        const err = validateCanonicalUriSyntax(candidate);
        if (err) {
          upsert(
            `bad-uri:${candidate}`,
            () => ({
              kind: "canonical_uri",
              matchedText: candidate,
              canonicalUri: candidate,
              sourceUrl: safeLuat,
              status: "INVALID_URI",
              invalid: true,
              error: err,
              warnings: [],
            }),
            line
          );
        } else {
          const cleanUri = candidate.split("#")[0];
          upsert(
            `uri:${cleanUri}`,
            () => ({
              kind: "canonical_uri",
              matchedText: cleanUri,
              canonicalUri: cleanUri,
              isConsolidatedVbhn: isConsolidatedVbhnRef(cleanUri),
              sourceUrl: safeLuat,
              status: "EXTRACTED",
              invalid: false,
              warnings: [],
            }),
            line
          );
        }
      }
    }
  }

  const uriRe =
    /vn\/[A-Za-z0-9_-]+\/[0-9]{4}\/[A-Za-z0-9][A-Za-z0-9-]*(?:\/[A-Za-z0-9_-]+)*(?:#[A-Za-z0-9_-]+)?/g;
  while ((match = uriRe.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0].replace(/_+$/, "");
    if (!raw || consumed[start] === 1) continue;
    const prev = text[start - 1];
    const next = text[start + raw.length];
    if (
      prev === "." ||
      (prev && /[\p{L}\p{N}_/-]/u.test(prev)) ||
      (next && /[\p{L}\p{N}_-]/u.test(next))
    ) {
      continue;
    }
    markConsumed(start, start + raw.length);
    const line = getLineNumber(lineStarts, start);
    const err = validateCanonicalUriSyntax(raw);
    if (err) {
      upsert(
        `bad-uri:${raw}`,
        () => ({
          kind: "canonical_uri",
          matchedText: raw,
          canonicalUri: raw,
          status: "INVALID_URI",
          invalid: true,
          error: err,
          warnings: [],
        }),
        line
      );
    } else {
      const cleanUri = raw.split("#")[0];
      upsert(
        `uri:${cleanUri}`,
        () => ({
          kind: "canonical_uri",
          matchedText: cleanUri,
          canonicalUri: cleanUri,
          isConsolidatedVbhn: isConsolidatedVbhnRef(cleanUri),
          status: "EXTRACTED",
          invalid: false,
          warnings: [],
        }),
        line
      );
    }
  }

  for (const decree of SUPERSEDED_DECREES) {
    decree.pattern.lastIndex = 0;
    while ((match = decree.pattern.exec(text)) !== null) {
      const start = match.index;
      if (consumed[start] === 1) continue;
      const prev = text[start - 1];
      const next = text[start + match[0].length];
      if ((prev && /[0-9/]/.test(prev)) || (next && /[A-Za-z0-9/-]/.test(next))) continue;
      const line = getLineNumber(lineStarts, start);
      upsert(
        `uri:${decree.canonicalUri}`,
        () => ({
          kind: "canonical_uri",
          matchedText: match[0],
          docNumber: decree.docNumber,
          canonicalUri: decree.canonicalUri,
          isConsolidatedVbhn: false,
          status: "EXTRACTED",
          invalid: false,
          warnings: [],
        }),
        line
      );
    }
  }

  const labeledTthcRe =
    /(?:mã\s+(?:số\s+)?(?:TTHC|thủ\s+tục(?:\s+hành\s+chính)?)|procedure[_ -]?code|ma_thu_tuc|TTHC)\s*[:=#]\s*["'`]?([0-9][^\s"'`<>()[\]{},;!*|~\\?&]*)/giu;
  while ((match = labeledTthcRe.exec(text)) !== null) {
    const raw = stripTrailingPunctuation(match[1]);
    const offset = match.index + match[0].lastIndexOf(match[1]);
    if (!raw || consumed[offset] === 1) continue;
    markConsumed(offset, offset + raw.length);
    const line = getLineNumber(lineStarts, offset);
    if (isValidTthcProcedureCode(raw)) {
      upsert(
        `tthc:${raw}`,
        () => ({
          kind: "procedure_code",
          matchedText: raw,
          procedureCode: raw,
          status: "EXTRACTED",
          invalid: false,
          warnings: [],
        }),
        line
      );
    } else {
      upsert(
        `bad-tthc:${raw}`,
        () => ({
          kind: "procedure_code",
          matchedText: raw,
          procedureCode: raw,
          status: "INVALID_PROCEDURE_CODE",
          invalid: true,
          error: `Invalid DVCQG TTHC procedure code "${raw}": expected format like 1.001193 or 2.002043.H26.`,
          warnings: [],
        }),
        line
      );
    }
  }

  const isProse = /\.(?:md|markdown|mdx|txt|rst|adoc)$/i.test(relPath);
  if (isProse) {
    const standaloneTthcRe = /[1-9]\.0\d{5}(?:\.[A-Za-z0-9]{1,12}){0,5}/g;
    while ((match = standaloneTthcRe.exec(text)) !== null) {
      const start = match.index;
      const raw = match[0];
      if (consumed[start] === 1) continue;
      const prev = text[start - 1];
      const next = text[start + raw.length];
      if ((prev && /[\p{L}\p{N}_./-]/u.test(prev)) || (next && /[\p{L}\p{N}_/-]/u.test(next))) {
        continue;
      }
      const line = getLineNumber(lineStarts, start);
      upsert(
        `tthc:${raw}`,
        () => ({
          kind: "procedure_code",
          matchedText: raw,
          procedureCode: raw,
          status: "EXTRACTED",
          invalid: false,
          warnings: [],
        }),
        line
      );
    }
  }

  const labeledHsRe =
    /(?:mã\s+(?:số\s+)?HS|hs[_ -]?codes?|hsCode)\s*[:=#]\s*["'`]?(\d{4}(?:[ ]+\d{2}){1,2}|[0-9][^\s"'`<>()[\]{},;!*|~\\?&]*)/giu;
  while ((match = labeledHsRe.exec(text)) !== null) {
    const raw = stripTrailingPunctuation(match[1]);
    const offset = match.index + match[0].lastIndexOf(match[1]);
    if (!raw || consumed[offset] === 1) continue;
    const line = getLineNumber(lineStarts, offset);
    const digits = normalizeHsCodeInput(raw);
    if (digits) {
      upsert(
        `hs:${digits}`,
        () => ({
          kind: "hs_code",
          matchedText: raw,
          hsCode: digits,
          codeFormatted: formatHsCodeDigits(digits),
          status: "EXTRACTED",
          invalid: false,
          warnings: [],
        }),
        line
      );
    } else {
      upsert(
        `bad-hs:${raw}`,
        () => ({
          kind: "hs_code",
          matchedText: raw,
          hsCode: raw,
          status: "INVALID_HS_CODE",
          invalid: true,
          error: `Invalid HS tariff code "${raw}": expected 2, 4, 6, or 8 ASCII digits.`,
          warnings: [],
        }),
        line
      );
    }
  }

  const rawLines = text.split(/\r?\n/);
  let hsColIdx = -1;
  for (let i = 0; i < rawLines.length; i += 1) {
    const ln = rawLines[i].trim();
    if (!ln.includes("|")) {
      hsColIdx = -1;
      continue;
    }
    const cells = ln
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim().replace(/^[*_`]+|[*_`]+$/g, ""));
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    const headerIdx = cells.findIndex((c) => /^(?:hs\s*code|mã\s*(?:số\s*)?hs)$/i.test(c));
    if (headerIdx !== -1) {
      hsColIdx = headerIdx;
      continue;
    }
    if (hsColIdx !== -1 && hsColIdx < cells.length) {
      const cell = cells[hsColIdx];
      if (!cell || /^[-—–]+$/.test(cell)) continue;
      const digits = normalizeHsCodeInput(cell);
      if (digits) {
        upsert(
          `hs:${digits}`,
          () => ({
            kind: "hs_code",
            matchedText: cell,
            hsCode: digits,
            codeFormatted: formatHsCodeDigits(digits),
            status: "EXTRACTED",
            invalid: false,
            warnings: [],
          }),
          i + 1
        );
      } else {
        upsert(
          `bad-hs:${cell}`,
          () => ({
            kind: "hs_code",
            matchedText: cell,
            hsCode: cell,
            status: "INVALID_HS_CODE",
            invalid: true,
            error: `Invalid HS tariff code "${cell}" in Markdown table.`,
            warnings: [],
          }),
          i + 1
        );
      }
    }
  }

  return Array.from(items.values());
}

export function parseCsvRowsWithLineNumbers(rawContent) {
  const text = String(rawContent ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let lineNum = 1;
  let rowStartLine = 1;

  for (let i = 0; i < text.length; i += 1) {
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
          field += "\n";
        } else {
          field += ch;
        }
      }
      continue;
    }
    if (ch === '"') {
      if (field.length > 0) {
        throw new Error(`Malformed CSV at line ${lineNum}: unexpected quote inside unquoted field`);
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
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      if (row.some((c) => c.trim().length > 0)) {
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
    throw new Error(`Malformed CSV at line ${rowStartLine}: unterminated quoted field`);
  }
  row.push(field);
  if (row.some((c) => c.trim().length > 0)) {
    rows.push({ line: rowStartLine, cells: row });
  }
  return rows;
}

function normalizeVendorRecord(obj, relPath, line) {
  if (typeof obj === "string") {
    return {
      source: relPath,
      line,
      taxCode: obj.trim(),
      label: undefined,
      isInvoice: false,
      invoiceDate: undefined,
      invoiceNumber: undefined,
      invoiceAmountVnd: undefined,
      sameDayTotalVnd: undefined,
      invoiceType: undefined,
    };
  }
  const taxCode = String(
    obj.tax_code ?? obj.taxCode ?? obj.mst ?? obj.tax_id ?? obj.taxId ?? ""
  ).trim();
  const label =
    String(obj.vendor_name ?? obj.vendorName ?? obj.name ?? obj.label ?? "").trim() || undefined;
  const invoiceDate = String(obj.invoice_date ?? obj.invoiceDate ?? "").trim() || undefined;
  const invoiceNumber = String(obj.invoice_number ?? obj.invoiceNumber ?? "").trim() || undefined;
  const invoiceType = String(obj.invoice_type ?? obj.invoiceType ?? "").trim() || undefined;
  const amountRaw = obj.invoice_amount_vnd ?? obj.invoiceAmountVnd ?? obj.amount_vnd;
  const sameDayRaw = obj.same_day_total_vnd ?? obj.sameDayTotalVnd;
  const invoiceAmountVnd =
    amountRaw !== undefined && amountRaw !== null && String(amountRaw).trim() !== ""
      ? Number(amountRaw)
      : undefined;
  const sameDayTotalVnd =
    sameDayRaw !== undefined && sameDayRaw !== null && String(sameDayRaw).trim() !== ""
      ? Number(sameDayRaw)
      : undefined;
  return {
    source: relPath,
    line,
    taxCode,
    label,
    isInvoice: Boolean(invoiceDate || invoiceNumber),
    invoiceDate,
    invoiceNumber,
    invoiceAmountVnd: Number.isFinite(invoiceAmountVnd) ? invoiceAmountVnd : undefined,
    sameDayTotalVnd: Number.isFinite(sameDayTotalVnd) ? sameDayTotalVnd : undefined,
    invoiceType,
  };
}

export function parseVendorManifest(rawContent, relPath) {
  const ext = extname(relPath).toLowerCase();
  if (ext === ".json") {
    const parsed = JSON.parse(rawContent);
    const list = Array.isArray(parsed)
      ? parsed
      : [...(parsed.vendors || []), ...(parsed.invoices || [])];
    if (list.length > MAX_RECORDS) {
      throw new Error(`Vendor manifest exceeds maximum ${MAX_RECORDS} records`);
    }
    const rawLines = rawContent.split(/\r?\n/);
    return list.map((item, idx) => {
      const code =
        typeof item === "string"
          ? item.trim()
          : String(item?.tax_code ?? item?.taxCode ?? item?.mst ?? "").trim();
      let foundLine = 1;
      if (code) {
        const lineIdx = rawLines.findIndex((ln) => ln.includes(code));
        if (lineIdx !== -1) foundLine = lineIdx + 1;
      }
      return normalizeVendorRecord(item, relPath, foundLine || idx + 1);
    });
  }

  const rows = parseCsvRowsWithLineNumbers(rawContent);
  if (rows.length < 2) return [];
  const headers = rows[0].cells.map((h) => h.trim().toLowerCase());
  const dataRows = rows.slice(1);
  if (dataRows.length > MAX_RECORDS) {
    throw new Error(`Vendor manifest exceeds maximum ${MAX_RECORDS} records`);
  }
  return dataRows.map(({ line, cells }) => {
    const obj = {};
    for (let c = 0; c < headers.length; c += 1) {
      if (headers[c]) obj[headers[c]] = (cells[c] ?? "").trim();
    }
    return normalizeVendorRecord(obj, relPath, line);
  });
}

// ---------------------------------------------------------------------------
// Offline & Live Evaluators
// ---------------------------------------------------------------------------

function findOfflineLawFixture(uri) {
  if (OFFLINE_LAW_FIXTURES[uri]) return { fixture: OFFLINE_LAW_FIXTURES[uri], exact: true };
  for (const [alias, canonical] of Object.entries(OFFLINE_LAW_URI_ALIASES)) {
    if (uri === alias) return { fixture: OFFLINE_LAW_FIXTURES[canonical], exact: true };
    if (uri.startsWith(`${alias}/`)) {
      const sub = uri.slice(alias.length);
      if (OFFLINE_LAW_FIXTURES[`${canonical}${sub}`]) {
        return { fixture: OFFLINE_LAW_FIXTURES[`${canonical}${sub}`], exact: true };
      }
      return { fixture: OFFLINE_LAW_FIXTURES[canonical], exact: false };
    }
  }
  for (const [baseUri, fixture] of Object.entries(OFFLINE_LAW_FIXTURES)) {
    if (uri.startsWith(`${baseUri}/`)) return { fixture, exact: false };
  }
  return { fixture: null, exact: false };
}

export function evaluateCitationOffline(item, asOfDate) {
  const validDate = validateIsoDate(asOfDate, "as_of_date");
  if (item.invalid) {
    return { ...item, mode: "offline", asOfDate: validDate, hasIssue: true, superseded: false, verified: false };
  }

  if (item.kind === "canonical_uri") {
    const uri = validateCanonicalUri(item.canonicalUri);
    const luatUrl = buildLuatAppUriUrl(uri);
    const isVbhn = Boolean(item.isConsolidatedVbhn || isConsolidatedVbhnRef(uri, item.docNumber));
    const vbhnNotices = isVbhn
      ? ["Consolidated VBHN text (Văn bản hợp nhất): cite operative statutory enactments alongside VBHN references."]
      : [];
    const supersededMatch = matchSupersededDecreeByUri(uri);
    const { fixture, exact } = findOfflineLawFixture(uri);

    if (supersededMatch) {
      const start = fixture?.valid_range?.[0] || supersededMatch.effectiveStartDate;
      if (start && validDate < start) {
        return {
          ...item,
          mode: "offline",
          asOfDate: validDate,
          docNumber: item.docNumber || supersededMatch.docNumber,
          status: "NOT_YET_EFFECTIVE",
          effectivenessStatus: "not_yet_effective",
          hasIssue: true,
          superseded: false,
          resolvedUrl: luatUrl,
          verified: false,
          warnings: [...vbhnNotices, `Statute ${supersededMatch.docNumber} was not yet effective until ${start}.`],
        };
      }
      if (validDate >= supersededMatch.supersededEffectiveDate) {
        return {
          ...item,
          mode: "offline",
          asOfDate: validDate,
          docNumber: item.docNumber || supersededMatch.docNumber,
          status: "SUPERSEDED",
          effectivenessStatus: "expired",
          hasIssue: true,
          superseded: true,
          replacementDocNumber: supersededMatch.replacementDocNumber,
          replacementUri: supersededMatch.replacementUri,
          replacementUrl: buildLuatAppUriUrl(supersededMatch.replacementUri),
          resolvedUrl: luatUrl,
          verified: false,
          warnings: [...vbhnNotices, supersededMatch.messageEn],
        };
      }
      return {
        ...item,
        mode: "offline",
        asOfDate: validDate,
        docNumber: item.docNumber || supersededMatch.docNumber,
        status: exact ? "VALID" : "OFFLINE_SYNTAX_OK",
        effectivenessStatus: exact ? "effective" : null,
        hasIssue: false,
        superseded: false,
        resolvedUrl: luatUrl,
        verified: exact,
        warnings: [
          ...vbhnNotices,
          `Note: ${supersededMatch.docNumber} was effective on ${validDate}, later replaced by ${supersededMatch.replacementDocNumber} on ${supersededMatch.supersededEffectiveDate}.`,
        ],
      };
    }

    if (fixture) {
      const [start, end] = fixture.valid_range || [null, null];
      const activeEdges = (fixture.modifying_edges || []).filter(
        (e) => !e.effective_from || validDate >= e.effective_from
      );
      let eff = fixture.effectiveness_status;
      if (start && validDate < start) eff = "not_yet_effective";
      else if (end && validDate >= end) eff = "expired";
      else if (eff === "amended" && activeEdges.length === 0) eff = "effective";

      const isExpired = eff === "expired";
      const isNotYet = eff === "not_yet_effective";
      const isAmended = eff === "amended";
      const warnings = [...vbhnNotices];
      if (isAmended) {
        const edgeDesc = activeEdges
          .map((e) => `${e.relation_type} by ${e.source_node_uri} (${e.effective_from})`)
          .join("; ");
        warnings.push(`Statute amended (${edgeDesc}); verify clause text on https://luat.app/.`);
      } else if (isNotYet) {
        warnings.push(`Statute is not yet effective until ${start}.`);
      }
      return {
        ...item,
        mode: "offline",
        asOfDate: validDate,
        docNumber: item.docNumber || fixture.doc_number,
        title: fixture.title,
        status: isExpired ? "EXPIRED" : isNotYet ? "NOT_YET_EFFECTIVE" : isAmended ? "AMENDED" : "VALID",
        effectivenessStatus: eff,
        hasIssue: isExpired || isNotYet,
        hasAdvisory: isAmended || isVbhn,
        superseded: false,
        resolvedUrl: luatUrl,
        verified: exact && !isExpired && !isNotYet,
        warnings,
      };
    }

    return {
      ...item,
      mode: "offline",
      asOfDate: validDate,
      status: "OFFLINE_SYNTAX_OK",
      effectivenessStatus: null,
      hasIssue: false,
      superseded: false,
      resolvedUrl: luatUrl,
      verified: false,
      warnings: [...vbhnNotices, "Offline syntax check only: set DOS_API_KEY for live verification."],
    };
  }

  if (item.kind === "procedure_code") {
    const fixture = OFFLINE_PROCEDURE_FIXTURES[item.procedureCode];
    if (fixture) {
      const activeDrifted = (fixture.legal_bases || []).filter(
        (b) => b.drift_alert && (!b.drift_effective_from || validDate >= b.drift_effective_from)
      );
      const hasDrift = activeDrifted.length > 0;
      const hasExpiredBasis = activeDrifted.some(
        (b) => b.effectiveness_status === "expired" || b.drift_severity === "expired"
      );
      return {
        ...item,
        mode: "offline",
        asOfDate: validDate,
        procedureName: fixture.name,
        status: hasDrift ? "DRIFT_ALERT" : "VALID",
        hasIssue: hasDrift,
        superseded: hasExpiredBasis,
        resolvedUrl: sanitizeDvcqgUrl(fixture.source_url),
        verified: true,
        warnings: activeDrifted.map((b) => b.drift_message || `${b.doc_number}: legal-basis drift`),
      };
    }
    return {
      ...item,
      mode: "offline",
      asOfDate: validDate,
      status: "OFFLINE_SYNTAX_OK",
      hasIssue: false,
      superseded: false,
      resolvedUrl: sanitizeDvcqgUrl(
        `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${encodeURIComponent(item.procedureCode)}`
      ),
      verified: false,
      warnings: ["Offline syntax check only: set DOS_API_KEY for live DVCQG drift verification."],
    };
  }

  if (item.kind === "hs_code") {
    const fixture = OFFLINE_HS_CODE_FIXTURES[item.hsCode];
    if (fixture) {
      return {
        ...item,
        mode: "offline",
        asOfDate: validDate,
        hsDescription: fixture.description_vi,
        tariffSummary: `MFN ${fixture.mfn_rate_pct}% | Best FTA: ${fixture.best_fta_regime} ${fixture.best_fta_rate_pct}% | Basis: ${fixture.source_doc_uri}`,
        status: "VALID",
        hasIssue: false,
        superseded: false,
        resolvedUrl: buildLuatAppUriUrl(fixture.source_doc_uri),
        verified: true,
        warnings: [],
      };
    }
    return {
      ...item,
      mode: "offline",
      asOfDate: validDate,
      status: "OFFLINE_SYNTAX_OK",
      hasIssue: false,
      superseded: false,
      resolvedUrl: null,
      verified: false,
      warnings: ["Offline syntax check only: set DOS_API_KEY for live Vietnam HS/FTA tariff lookup."],
    };
  }

  return { ...item, mode: "offline", asOfDate: validDate, hasIssue: Boolean(item.invalid) };
}

function higherRiskLevel(a, b) {
  return (RISK_RANK[a] ?? 0) >= (RISK_RANK[b] ?? 0) ? a : b;
}

export function classifyBusinessRisk(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Upstream /risk/lookup returned a non-object JSON payload");
  }
  let level = "low";
  const details = [];
  const explicit =
    typeof payload.risk_level === "string" && payload.risk_level.toLowerCase() in RISK_RANK
      ? payload.risk_level.toLowerCase()
      : undefined;
  if (explicit) level = higherRiskLevel(level, explicit);

  const overallStatus =
    typeof payload.overall_status === "string" ? payload.overall_status.trim() : "";
  if (!overallStatus && !explicit) {
    throw new Error("Upstream /risk/lookup payload missing required overall_status");
  }
  if (overallStatus && !KNOWN_BUSINESS_OVERALL_STATUSES.has(overallStatus) && !explicit) {
    throw new Error(`Upstream /risk/lookup returned unrecognized overall_status "${overallStatus}"`);
  }

  const profile =
    payload.entity_profile && typeof payload.entity_profile === "object"
      ? payload.entity_profile
      : {};
  const taxStatusCode = String(profile.tax_status_code ?? "");
  if (CRITICAL_TAX_STATUS_CODES.has(taxStatusCode)) {
    level = higherRiskLevel(level, "critical");
    details.push(`tax_status_code=${taxStatusCode}`);
  }
  for (const sig of Array.isArray(payload.confirmed_signals) ? payload.confirmed_signals : []) {
    if (!sig || sig.is_active === false) continue;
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
    if (noticeType) details.push(noticeType);
  }
  if (overallStatus === "adverse_bulletin_recorded" || overallStatus === "tax_status_abnormal") {
    level = higherRiskLevel(level, "high");
  } else if (overallStatus === "status_unverified" || overallStatus === "not_found") {
    level = higherRiskLevel(level, "medium");
  }
  return {
    riskLevel: level,
    status: overallStatus || "unknown",
    officialName: typeof profile.official_name === "string" ? profile.official_name : undefined,
    detail: details.length > 0 ? details.join("; ") : overallStatus || "verified",
  };
}

export function classifyInvoiceRisk(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Upstream /risk/invoice-check returned a non-object JSON payload");
  }
  let level = "low";
  const details = [];
  const explicit =
    typeof payload.risk_level === "string" && payload.risk_level.toLowerCase() in RISK_RANK
      ? payload.risk_level.toLowerCase()
      : undefined;
  if (explicit) level = higherRiskLevel(level, explicit);

  const verdict =
    typeof payload.temporal_verdict === "string" ? payload.temporal_verdict.trim() : "";
  if (!verdict && !explicit) {
    throw new Error("Upstream /risk/invoice-check payload missing required temporal_verdict");
  }
  if (verdict && !KNOWN_INVOICE_VERDICTS.has(verdict) && !explicit) {
    throw new Error(`Upstream /risk/invoice-check returned unrecognized temporal_verdict "${verdict}"`);
  }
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
  for (const sig of Array.isArray(payload.triggering_notices) ? payload.triggering_notices : []) {
    const noticeType = String(sig?.notice_type ?? "");
    if (NON_ADVERSE_NOTICE_TYPES.has(noticeType)) continue;
    if (CRITICAL_INVOICE_NOTICE_TYPES.has(noticeType)) {
      level = higherRiskLevel(level, "critical");
    } else if (noticeType) {
      level = higherRiskLevel(level, "high");
    }
    if (noticeType) details.push(noticeType);
  }
  let officialName;
  if (payload.business_risk_summary && typeof payload.business_risk_summary === "object") {
    const profile = payload.business_risk_summary.entity_profile;
    if (profile && typeof profile.official_name === "string") {
      officialName = profile.official_name;
    }
    const preservePointInTime =
      verdict === "issued_before_notice" || verdict === "no_notice_recorded_verify_directly";
    if (!preservePointInTime) {
      const biz = classifyBusinessRisk(payload.business_risk_summary);
      level = higherRiskLevel(level, biz.riskLevel);
      if (biz.detail) details.push(biz.detail);
    }
  }

  const warnings = Array.isArray(payload.warnings) ? payload.warnings.filter(Boolean) : [];
  if (warnings.length > 0) {
    level = higherRiskLevel(level, "medium");
    details.push(warnings.map(String).join("; "));
  }

  return {
    riskLevel: level,
    status: verdict || "unknown",
    officialName,
    detail: details.length > 0 ? details.join("; ") : verdict || "verified",
  };
}

class DosLawApiClient {
  constructor({ apiKey, baseUrl, allowLoopback = false, fetchImpl = globalThis.fetch }) {
    const cleanKey = String(apiKey ?? "").trim();
    if (!cleanKey) {
      throw new Error("DOS_API_KEY is required for live DOS Legal Core API calls");
    }
    this.apiKey = cleanKey;
    this.baseUrl = validateDosLawBaseUrl(baseUrl, { allowLoopback });
    this.expectedOrigin = new URL(this.baseUrl).origin;
    this.allowLoopback = Boolean(allowLoopback);
    this.fetchImpl = fetchImpl;
  }

  async #req(method, path, body = undefined) {
    return fetchJsonStrict(`${this.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body,
      expectedOrigin: this.expectedOrigin,
      allowLoopback: this.allowLoopback,
      secretsToRedact: [this.apiKey],
      fetchImpl: this.fetchImpl,
    });
  }

  async evaluateCitationLive(item, asOfDate) {
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    if (item.invalid) {
      return { ...item, mode: "live", asOfDate: validDate, hasIssue: true, verified: false };
    }
    if (item.kind === "canonical_uri") {
      const uri = validateCanonicalUri(item.canonicalUri);
      const res = await this.#req("POST", "/effectiveness", {
        doc_uri_or_node_uri: uri,
        as_of_date: validDate,
      });
      if (res.status === 404) {
        return {
          ...item,
          mode: "live",
          asOfDate: validDate,
          status: "UNRESOLVED",
          invalid: true,
          hasIssue: true,
          verified: false,
          resolvedUrl: buildLuatAppUriUrl(uri),
          error: "Canonical URI not found in DOS Legal Core registry.",
          warnings: [],
        };
      }
      if (!res.ok || !res.data || !VALID_EFFECTIVENESS_STATUSES.has(res.data.effectiveness_status)) {
        throw new Error(`Effectiveness check failed for ${uri} (HTTP ${res.status})`);
      }
      const eff = res.data.effectiveness_status;
      const supersededMatch = matchSupersededDecreeByUri(uri);
      const isExpired = eff === "expired";
      const isNotYet = eff === "not_yet_effective";
      const isAmended = eff === "amended";
      const isSuperseded = Boolean(isExpired && supersededMatch);
      const warnings = Array.isArray(res.data.warnings) ? res.data.warnings.map(String) : [];
      if (isSuperseded) warnings.unshift(supersededMatch.messageEn);
      return {
        ...item,
        mode: "live",
        asOfDate: validDate,
        status: isSuperseded
          ? "SUPERSEDED"
          : isExpired
            ? "EXPIRED"
            : isNotYet
              ? "NOT_YET_EFFECTIVE"
              : isAmended
                ? "AMENDED"
                : "VALID",
        effectivenessStatus: eff,
        hasIssue: isExpired || isNotYet,
        hasAdvisory: isAmended,
        superseded: isSuperseded,
        replacementDocNumber: isSuperseded ? supersededMatch.replacementDocNumber : undefined,
        replacementUri: isSuperseded ? supersededMatch.replacementUri : undefined,
        resolvedUrl: buildLuatAppUriUrl(uri),
        verified: !isExpired && !isNotYet,
        warnings: warnings.map((w) => redactSecrets(w, [this.apiKey])),
      };
    }

    if (item.kind === "procedure_code") {
      if (!isValidTthcProcedureCode(item.procedureCode)) {
        return { ...item, mode: "live", asOfDate: validDate, hasIssue: true, invalid: true };
      }
      const res = await this.#req(
        "GET",
        `/procedures/${encodeURIComponent(item.procedureCode)}?as_of_date=${encodeURIComponent(validDate)}`
      );
      if (res.status === 404) {
        return {
          ...item,
          mode: "live",
          asOfDate: validDate,
          status: "UNRESOLVED",
          invalid: true,
          hasIssue: true,
          verified: false,
          error: `DVCQG procedure ${item.procedureCode} not found.`,
          warnings: [],
        };
      }
      if (!res.ok || !res.data || typeof res.data !== "object") {
        throw new Error(`Procedure lookup failed for ${item.procedureCode} (HTTP ${res.status})`);
      }
      const hasDrift = Boolean(res.data.has_drift_alert);
      const drifted = (Array.isArray(res.data.legal_bases) ? res.data.legal_bases : []).filter(
        (b) => b && b.drift_alert
      );
      return {
        ...item,
        mode: "live",
        asOfDate: validDate,
        procedureName: res.data.name,
        status: hasDrift ? "DRIFT_ALERT" : "VALID",
        hasIssue: hasDrift,
        superseded: drifted.some((b) => b.effectiveness_status === "expired"),
        resolvedUrl: sanitizeDvcqgUrl(res.data.source_url),
        verified: true,
        warnings: drifted.map((b) =>
          redactSecrets(b.drift_message || `${b.doc_number}: legal-basis drift`, [this.apiKey])
        ),
      };
    }

    if (item.kind === "hs_code") {
      const digits = normalizeHsCodeInput(item.hsCode);
      if (!digits) {
        return { ...item, mode: "live", asOfDate: validDate, hasIssue: true, invalid: true };
      }
      const res = await this.#req(
        "GET",
        `/hs-codes/${encodeURIComponent(digits)}?as_of_date=${encodeURIComponent(validDate)}`
      );
      if (res.status === 404) {
        return {
          ...item,
          mode: "live",
          asOfDate: validDate,
          status: "UNRESOLVED",
          invalid: true,
          hasIssue: true,
          verified: false,
          error: `HS tariff code ${digits} not found in Vietnam nomenclature.`,
          warnings: [],
        };
      }
      if (!res.ok || !res.data || typeof res.data !== "object") {
        throw new Error(`HS lookup failed for ${digits} (HTTP ${res.status})`);
      }
      const rawBasisUri =
        typeof res.data.source_doc_uri === "string" ? res.data.source_doc_uri.trim() : "";
      const resolvedUrl = rawBasisUri
        ? validateCanonicalUriSyntax(rawBasisUri) === null
          ? buildLuatAppUriUrl(rawBasisUri)
          : sanitizeLuatAppUrl(rawBasisUri)
        : null;
      return {
        ...item,
        mode: "live",
        asOfDate: validDate,
        hsDescription: res.data.description_vi,
        status: "VALID",
        hasIssue: false,
        verified: true,
        resolvedUrl,
        warnings: [],
      };
    }
    return { ...item, mode: "live", asOfDate: validDate, hasIssue: Boolean(item.invalid) };
  }

  async checkVendorRiskLive(record) {
    const endpoint = record.isInvoice ? "/risk/invoice-check" : "/risk/lookup";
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
      : { tax_code: record.taxCode };

    const res = await this.#req("POST", endpoint, body);
    if (!res.ok) {
      throw new Error(`Upstream ${endpoint} returned HTTP ${res.status}`);
    }
    return record.isInvoice ? classifyInvoiceRisk(res.data) : classifyBusinessRisk(res.data);
  }
}

// ---------------------------------------------------------------------------
// Mode Runners & Bitbucket Code Insights Builder
// ---------------------------------------------------------------------------

function makeExternalId(parts) {
  const hash = createHash("sha256").update(parts.join("|"), "utf8").digest("hex").slice(0, 32);
  return `dos-law-${hash}`;
}

function truncateSummary(text) {
  const str = String(text ?? "").replace(/[\r\n]+/g, " ").trim();
  if (str.length <= MAX_BITBUCKET_SUMMARY_LEN) return str;
  return `${str.slice(0, MAX_BITBUCKET_SUMMARY_LEN - 3)}...`;
}

function buildAnnotation({
  annotationType = "BUG",
  severity = "HIGH",
  summary,
  details = "",
  filePath = "bitbucket-pipelines.yml",
  line = 1,
  identifier = "",
  link = null,
}) {
  const safePath = String(filePath || "bitbucket-pipelines.yml")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  const safeLine = Number.isInteger(line) && line >= 1 ? line : 1;
  const safeSeverity = VALID_BITBUCKET_SEVERITIES.has(severity) ? severity : "HIGH";
  const safeType = VALID_BITBUCKET_ANNOTATION_TYPES.has(annotationType)
    ? annotationType
    : "BUG";
  const safeLink =
    sanitizeLuatAppUrl(link) || sanitizeDvcqgUrl(link) || sanitizePrecedentUrl(link) || undefined;

  return {
    external_id: makeExternalId([safeType, safePath, String(safeLine), String(identifier || summary)]),
    annotation_type: safeType,
    severity: safeSeverity,
    path: safePath,
    line: safeLine,
    summary: truncateSummary(summary),
    ...(details ? { details: String(details).trim() } : {}),
    ...(safeLink ? { link: safeLink } : {}),
  };
}

export async function runCitationAudit({
  workspaceDir = process.cwd(),
  paths = [],
  asOfDate = formatVietnamIsoDate(),
  offline = false,
  requireLive = false,
  apiKey = "",
  baseUrl = DEFAULT_BASE_URL,
  allowLoopback = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  const validDate = validateIsoDate(asOfDate, "as_of_date");
  validateDosLawBaseUrl(baseUrl, { allowLoopback });
  if (requireLive && (offline || !String(apiKey || "").trim())) {
    throw new Error("--require-live is enabled, but DOS_API_KEY is missing or --offline was set");
  }
  const useOffline = Boolean(offline || !String(apiKey || "").trim());
  const client = useOffline
    ? null
    : new DosLawApiClient({ apiKey, baseUrl, allowLoopback, fetchImpl });

  const files = expandWorkspacePaths(workspaceDir, paths);
  const results = [];
  const annotations = [];

  for (const file of files) {
    const content = readFileSync(file.absPath, "utf8");
    const extracted = extractFileCitations(content, file.relPath);
    for (const item of extracted) {
      let evaluated;
      if (useOffline) {
        evaluated = evaluateCitationOffline(item, validDate);
      } else {
        try {
          evaluated = await client.evaluateCitationLive(item, validDate);
        } catch (err) {
          evaluated = {
            ...item,
            mode: "live",
            asOfDate: validDate,
            status: "API_ERROR",
            hasIssue: true,
            verified: false,
            error: redactSecrets(err?.message || String(err), [apiKey]),
            warnings: [],
          };
        }
      }
      results.push(evaluated);

      if (evaluated.status === "SUPERSEDED") {
        annotations.push(
          buildAnnotation({
            annotationType: "BUG",
            severity: "HIGH",
            summary: `${evaluated.docNumber || evaluated.canonicalUri} expired (replaced by ${evaluated.replacementDocNumber || "newer decree"} effective 2025-07-01).`,
            details: `Update reference to ${evaluated.replacementUri || "replacement URI"}.`,
            filePath: file.relPath,
            line: evaluated.line,
            identifier: evaluated.canonicalUri || evaluated.matchedText,
            link: evaluated.replacementUrl || evaluated.resolvedUrl,
          })
        );
      } else if (evaluated.status === "EXPIRED" || evaluated.status === "NOT_YET_EFFECTIVE") {
        annotations.push(
          buildAnnotation({
            annotationType: "BUG",
            severity: "HIGH",
            summary: `${evaluated.canonicalUri || evaluated.matchedText} is ${evaluated.status} as of ${validDate}.`,
            filePath: file.relPath,
            line: evaluated.line,
            identifier: evaluated.canonicalUri || evaluated.matchedText,
            link: evaluated.resolvedUrl,
          })
        );
      } else if (evaluated.status === "DRIFT_ALERT") {
        annotations.push(
          buildAnnotation({
            annotationType: "BUG",
            severity: evaluated.superseded ? "HIGH" : "MEDIUM",
            summary: `DVCQG TTHC ${evaluated.procedureCode}${evaluated.procedureName ? ` (${evaluated.procedureName})` : ""}: ${evaluated.warnings.join(" ") || "legal-basis drift detected."}`,
            filePath: file.relPath,
            line: evaluated.line,
            identifier: evaluated.procedureCode,
            link: evaluated.resolvedUrl,
          })
        );
      } else if (evaluated.invalid || evaluated.status === "API_ERROR") {
        annotations.push(
          buildAnnotation({
            annotationType: "VULNERABILITY",
            severity: "HIGH",
            summary: evaluated.error || `Invalid citation ${evaluated.matchedText}`,
            filePath: file.relPath,
            line: evaluated.line,
            identifier: evaluated.matchedText,
            link: evaluated.resolvedUrl,
          })
        );
      } else if (evaluated.status === "AMENDED") {
        annotations.push(
          buildAnnotation({
            annotationType: "CODE_SMELL",
            severity: "LOW",
            summary: `${evaluated.canonicalUri || evaluated.matchedText} amended as of ${validDate}: ${evaluated.warnings.join(" ")}`,
            filePath: file.relPath,
            line: evaluated.line,
            identifier: evaluated.canonicalUri || evaluated.matchedText,
            link: evaluated.resolvedUrl,
          })
        );
      }
    }
  }

  const issueCount = results.filter((r) => r.hasIssue).length;
  return deepRedactSecrets(
    {
      platform: "bitbucket-pipelines",
      mode: "citation",
      executionMode: useOffline ? "offline_dry_run" : "live",
      asOfDate: validDate,
      filesScanned: files.length,
      counts: {
        total: results.length,
        verified: results.filter((r) => r.verified).length,
        issues: issueCount,
        superseded: results.filter((r) => r.superseded).length,
        advisories: results.filter((r) => r.hasAdvisory && !r.hasIssue).length,
      },
      passed: issueCount === 0,
      results,
      annotations,
      disclaimer: BILINGUAL_DISCLAIMER,
    },
    [apiKey]
  );
}

export async function runVendorRiskGate({
  workspaceDir = process.cwd(),
  manifestPath = "",
  taxIds = [],
  hsCodes = [],
  procedureCodes = [],
  failOnLevel = "high",
  asOfDate = formatVietnamIsoDate(),
  offline = false,
  requireLive = false,
  apiKey = "",
  baseUrl = DEFAULT_BASE_URL,
  allowLoopback = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  const validDate = validateIsoDate(asOfDate, "as_of_date");
  validateDosLawBaseUrl(baseUrl, { allowLoopback });
  const normalizedFailLevel = String(failOnLevel || "high").trim().toLowerCase();
  if (!ALLOWED_FAIL_LEVELS.has(normalizedFailLevel)) {
    throw new Error(`Invalid fail-on-level "${failOnLevel}": expected medium, high, or critical`);
  }
  if (requireLive && (offline || !String(apiKey || "").trim())) {
    throw new Error("--require-live is enabled, but DOS_API_KEY is missing or --offline was set");
  }
  const useOffline = Boolean(offline || !String(apiKey || "").trim());
  const client = useOffline
    ? null
    : new DosLawApiClient({ apiKey, baseUrl, allowLoopback, fetchImpl });

  const records = [];
  if (manifestPath) {
    const safeManifest = resolveSafeWorkspaceFile(workspaceDir, manifestPath);
    const content = readFileSync(safeManifest.absPath, "utf8");
    records.push(...parseVendorManifest(content, safeManifest.relPath));
  }
  const inlineTaxIds = (Array.isArray(taxIds) ? taxIds : [taxIds])
    .flatMap((v) => String(v ?? "").split(/[\r\n,;]+/))
    .map((v) => v.trim())
    .filter(Boolean);
  for (const mst of inlineTaxIds) {
    records.push({
      source: "bitbucket-pipelines.yml",
      line: 1,
      taxCode: mst,
      label: undefined,
      isInvoice: false,
    });
  }
  const inlineHs = (Array.isArray(hsCodes) ? hsCodes : [hsCodes])
    .flatMap((v) => String(v ?? "").split(/[\r\n,;]+/))
    .map((v) => v.trim())
    .filter(Boolean);
  const inlineProcs = (Array.isArray(procedureCodes) ? procedureCodes : [procedureCodes])
    .flatMap((v) => String(v ?? "").split(/[\r\n,;]+/))
    .map((v) => v.trim())
    .filter(Boolean);

  if (records.length === 0 && inlineHs.length === 0 && inlineProcs.length === 0) {
    throw new Error(
      "Vendor risk gate requires at least one of --manifest, --tax-ids, --hs-codes, or --procedure-codes"
    );
  }

  const evaluations = [];
  const annotations = [];

  for (const rec of records) {
    if (!isValidMst(rec.taxCode)) {
      const entry = {
        ...rec,
        riskLevel: "critical",
        decision: "HOLD",
        blockPayment: true,
        status: "invalid_mst_syntax",
        detail: `Invalid Vietnamese MST/CCCD syntax "${rec.taxCode}": expected 10 digits, 10-3 branch format, or 12-digit CCCD.`,
      };
      evaluations.push(entry);
      annotations.push(
        buildAnnotation({
          annotationType: "VULNERABILITY",
          severity: "CRITICAL",
          summary: `HOLD payment — ${entry.detail}`,
          filePath: rec.source,
          line: rec.line,
          identifier: rec.taxCode || `row-${rec.line}`,
        })
      );
      continue;
    }

    if (rec.isInvoice) {
      if (!rec.invoiceDate) {
        const entry = {
          ...rec,
          riskLevel: "critical",
          decision: "HOLD",
          blockPayment: true,
          status: "missing_invoice_date",
          detail: "Missing required invoice_date (YYYY-MM-DD) for e-invoice temporal risk check.",
        };
        evaluations.push(entry);
        annotations.push(
          buildAnnotation({
            annotationType: "VULNERABILITY",
            severity: "CRITICAL",
            summary: `HOLD payment for MST ${rec.taxCode} — ${entry.detail}`,
            filePath: rec.source,
            line: rec.line,
            identifier: rec.taxCode,
          })
        );
        continue;
      }
      try {
        validateIsoDate(rec.invoiceDate, "invoice_date");
      } catch (err) {
        const entry = {
          ...rec,
          riskLevel: "critical",
          decision: "HOLD",
          blockPayment: true,
          status: "invalid_invoice_date",
          detail: err.message,
        };
        evaluations.push(entry);
        annotations.push(
          buildAnnotation({
            annotationType: "VULNERABILITY",
            severity: "CRITICAL",
            summary: `HOLD payment for MST ${rec.taxCode} — ${entry.detail}`,
            filePath: rec.source,
            line: rec.line,
            identifier: rec.taxCode,
          })
        );
        continue;
      }
    }

    let outcome;
    if (useOffline) {
      const fixture = OFFLINE_VENDOR_FIXTURES[rec.taxCode];
      if (fixture) {
        outcome = {
          riskLevel: fixture.riskLevel,
          status: rec.isInvoice ? fixture.invoiceVerdict : fixture.status,
          officialName: fixture.officialName,
          detail: fixture.detail,
        };
      } else {
        outcome = {
          riskLevel: "medium",
          status: "offline_unverified_syntax_only",
          officialName: rec.label,
          detail:
            "MST syntax is valid, but live DOS Legal Core verification is required before releasing payment.",
        };
      }
    } else {
      try {
        outcome = await client.checkVendorRiskLive(rec);
      } catch (err) {
        outcome = {
          riskLevel: "critical",
          status: "upstream_api_error_fail_closed",
          officialName: rec.label,
          detail: redactSecrets(err?.message || String(err), [apiKey]),
        };
      }
    }

    const isHold = RISK_RANK[outcome.riskLevel] >= RISK_RANK[normalizedFailLevel];
    const decision = isHold
      ? "HOLD"
      : RISK_RANK[outcome.riskLevel] >= RISK_RANK.medium
        ? "WARN"
        : "PASS";
    evaluations.push({ ...rec, ...outcome, decision, blockPayment: isHold });

    if (decision === "HOLD") {
      annotations.push(
        buildAnnotation({
          annotationType: "VULNERABILITY",
          severity: outcome.riskLevel === "critical" ? "CRITICAL" : "HIGH",
          summary: `HOLD payment for MST ${rec.taxCode}${rec.label ? ` (${rec.label})` : ""}: [${outcome.riskLevel.toUpperCase()}] ${outcome.status} — ${outcome.detail}`,
          filePath: rec.source,
          line: rec.line,
          identifier: `${rec.taxCode}:${rec.invoiceNumber || "lookup"}`,
        })
      );
    } else if (decision === "WARN") {
      annotations.push(
        buildAnnotation({
          annotationType: "CODE_SMELL",
          severity: "MEDIUM",
          summary: `WARN for MST ${rec.taxCode}${rec.label ? ` (${rec.label})` : ""}: [${outcome.riskLevel.toUpperCase()}] ${outcome.status} — ${outcome.detail}`,
          filePath: rec.source,
          line: rec.line,
          identifier: `${rec.taxCode}:${rec.invoiceNumber || "lookup"}`,
        })
      );
    }
  }

  const extraAudits = [];
  for (const rawHs of inlineHs) {
    const digits = normalizeHsCodeInput(rawHs);
    const item = digits
      ? { kind: "hs_code", matchedText: rawHs, hsCode: digits, invalid: false, warnings: [] }
      : {
          kind: "hs_code",
          matchedText: rawHs,
          hsCode: rawHs,
          status: "INVALID_HS_CODE",
          invalid: true,
          error: `Invalid HS tariff code "${rawHs}".`,
          warnings: [],
        };
    const res = useOffline
      ? evaluateCitationOffline(item, validDate)
      : await client.evaluateCitationLive(item, validDate).catch((err) => ({
          ...item,
          status: "API_ERROR",
          hasIssue: true,
          error: redactSecrets(err?.message || String(err), [apiKey]),
        }));
    extraAudits.push(res);
    if (res.hasIssue) {
      annotations.push(
        buildAnnotation({
          annotationType: "BUG",
          severity: "HIGH",
          summary: res.error || `HS code issue for ${rawHs}`,
          filePath: manifestPath || "bitbucket-pipelines.yml",
          line: 1,
          identifier: rawHs,
        })
      );
    }
  }

  for (const rawProc of inlineProcs) {
    const valid = isValidTthcProcedureCode(rawProc);
    const item = valid
      ? { kind: "procedure_code", matchedText: rawProc, procedureCode: rawProc, invalid: false, warnings: [] }
      : {
          kind: "procedure_code",
          matchedText: rawProc,
          procedureCode: rawProc,
          status: "INVALID_PROCEDURE_CODE",
          invalid: true,
          error: `Invalid DVCQG TTHC procedure code "${rawProc}".`,
          warnings: [],
        };
    const res = useOffline
      ? evaluateCitationOffline(item, validDate)
      : await client.evaluateCitationLive(item, validDate).catch((err) => ({
          ...item,
          status: "API_ERROR",
          hasIssue: true,
          error: redactSecrets(err?.message || String(err), [apiKey]),
        }));
    extraAudits.push(res);
    if (res.hasIssue) {
      annotations.push(
        buildAnnotation({
          annotationType: "BUG",
          severity: "HIGH",
          summary:
            res.error ||
            `DVCQG TTHC ${rawProc}: ${(res.warnings || []).join(" ") || "legal-basis drift alert"}`,
          filePath: manifestPath || "bitbucket-pipelines.yml",
          line: 1,
          identifier: rawProc,
          link: res.resolvedUrl,
        })
      );
    }
  }

  const holdCount = evaluations.filter((e) => e.decision === "HOLD").length;
  const warnCount = evaluations.filter((e) => e.decision === "WARN").length;
  const passCount = evaluations.filter((e) => e.decision === "PASS").length;
  const extraIssues = extraAudits.filter((e) => e.hasIssue).length;

  return deepRedactSecrets(
    {
      platform: "bitbucket-pipelines",
      mode: "vendor-risk",
      executionMode: useOffline ? "offline_dry_run" : "live",
      asOfDate: validDate,
      failOnLevel: normalizedFailLevel,
      counts: {
        total: evaluations.length + extraAudits.length,
        vendorsChecked: evaluations.length,
        hold: holdCount,
        warn: warnCount,
        pass: passCount,
        issues: holdCount + extraIssues,
      },
      passed: holdCount === 0 && extraIssues === 0,
      results: evaluations,
      extraAudits,
      annotations,
      disclaimer: BILINGUAL_DISCLAIMER,
    },
    [apiKey]
  );
}

export async function runLegalWatchDigest({
  docUris = DEFAULT_WATCH_DOC_URIS,
  procedureCodes = DEFAULT_WATCH_PROCEDURE_CODES,
  asOfDate = formatVietnamIsoDate(),
  offline = false,
  requireLive = false,
  apiKey = "",
  baseUrl = DEFAULT_BASE_URL,
  allowLoopback = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  const validDate = validateIsoDate(asOfDate, "as_of_date");
  validateDosLawBaseUrl(baseUrl, { allowLoopback });
  if (requireLive && (offline || !String(apiKey || "").trim())) {
    throw new Error("--require-live is enabled, but DOS_API_KEY is missing or --offline was set");
  }
  const useOffline = Boolean(offline || !String(apiKey || "").trim());
  const client = useOffline
    ? null
    : new DosLawApiClient({ apiKey, baseUrl, allowLoopback, fetchImpl });

  const uriList = (Array.isArray(docUris) ? docUris : [docUris])
    .flatMap((v) => String(v ?? "").split(/[\r\n,]+/))
    .map((v) => v.trim())
    .filter(Boolean);
  const procList = (Array.isArray(procedureCodes) ? procedureCodes : [procedureCodes])
    .flatMap((v) => String(v ?? "").split(/[\r\n,]+/))
    .map((v) => v.trim())
    .filter(Boolean);

  const watchedLaws = [];
  const watchedProcedures = [];
  const annotations = [];

  for (const rawUri of uriList) {
    const err = validateCanonicalUriSyntax(rawUri);
    const item = err
      ? {
          kind: "canonical_uri",
          matchedText: rawUri,
          canonicalUri: rawUri,
          status: "INVALID_URI",
          invalid: true,
          error: err,
          warnings: [],
        }
      : {
          kind: "canonical_uri",
          matchedText: rawUri,
          canonicalUri: rawUri.split("#")[0],
          isConsolidatedVbhn: isConsolidatedVbhnRef(rawUri),
          invalid: false,
          warnings: [],
        };
    const evaluated = useOffline
      ? evaluateCitationOffline(item, validDate)
      : await client.evaluateCitationLive(item, validDate).catch((e) => ({
          ...item,
          status: "API_ERROR",
          hasIssue: true,
          error: redactSecrets(e?.message || String(e), [apiKey]),
        }));
    watchedLaws.push(evaluated);
    if (evaluated.hasIssue || evaluated.status === "AMENDED") {
      annotations.push(
        buildAnnotation({
          annotationType: evaluated.hasIssue ? "BUG" : "CODE_SMELL",
          severity: evaluated.hasIssue ? "HIGH" : "LOW",
          summary:
            evaluated.error ||
            `${evaluated.canonicalUri}: status ${evaluated.status} as of ${validDate}. ${(evaluated.warnings || []).join(" ")}`.trim(),
          filePath: "workflows/bitbucket-pipelines/bitbucket-pipelines.yml",
          line: 1,
          identifier: evaluated.canonicalUri,
          link: evaluated.replacementUrl || evaluated.resolvedUrl,
        })
      );
    }
  }

  for (const rawCode of procList) {
    const valid = isValidTthcProcedureCode(rawCode);
    const item = valid
      ? { kind: "procedure_code", matchedText: rawCode, procedureCode: rawCode, invalid: false, warnings: [] }
      : {
          kind: "procedure_code",
          matchedText: rawCode,
          procedureCode: rawCode,
          status: "INVALID_PROCEDURE_CODE",
          invalid: true,
          error: `Invalid DVCQG TTHC procedure code "${rawCode}".`,
          warnings: [],
        };
    const evaluated = useOffline
      ? evaluateCitationOffline(item, validDate)
      : await client.evaluateCitationLive(item, validDate).catch((e) => ({
          ...item,
          status: "API_ERROR",
          hasIssue: true,
          error: redactSecrets(e?.message || String(e), [apiKey]),
        }));
    watchedProcedures.push(evaluated);
    if (evaluated.hasIssue) {
      annotations.push(
        buildAnnotation({
          annotationType: "BUG",
          severity: "HIGH",
          summary:
            evaluated.error ||
            `DVCQG TTHC ${rawCode}${evaluated.procedureName ? ` (${evaluated.procedureName})` : ""}: ${(evaluated.warnings || []).join(" ")}`,
          filePath: "workflows/bitbucket-pipelines/bitbucket-pipelines.yml",
          line: 1,
          identifier: rawCode,
          link: evaluated.resolvedUrl,
        })
      );
    }
  }

  const lawIssues = watchedLaws.filter((l) => l.hasIssue).length;
  const lawChanged = watchedLaws.filter((l) => l.hasIssue || l.status === "AMENDED").length;
  const procDrifts = watchedProcedures.filter((p) => p.hasIssue).length;

  return deepRedactSecrets(
    {
      platform: "bitbucket-pipelines",
      mode: "digest",
      executionMode: useOffline ? "offline_dry_run" : "live",
      asOfDate: validDate,
      counts: {
        total: watchedLaws.length + watchedProcedures.length,
        watchedLaws: watchedLaws.length,
        changedLaws: lawChanged,
        watchedProcedures: watchedProcedures.length,
        procedureDrifts: procDrifts,
        issues: lawIssues + procDrifts,
      },
      passed: lawIssues + procDrifts === 0,
      watchedLaws,
      watchedProcedures,
      annotations,
      disclaimer: BILINGUAL_DISCLAIMER,
    },
    [apiKey]
  );
}

/**
 * Formats an audit report into a strictly compliant Bitbucket Code Insights JSON payload
 * (`report` + `annotations`).
 */
export function buildBitbucketCodeInsightsPayload(report, extraSecrets = []) {
  const severityRank = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
  const sortedRaw = [...(report.annotations || [])].sort(
    (a, b) => (severityRank[b?.severity] ?? 0) - (severityRank[a?.severity] ?? 0)
  );
  const seenIds = new Set();
  const annotations = [];
  for (const raw of sortedRaw.slice(0, MAX_BITBUCKET_ANNOTATIONS)) {
    let extId = String(raw.external_id || makeExternalId([raw.path, String(raw.line), raw.summary]));
    let suffix = 1;
    while (seenIds.has(extId)) {
      extId = makeExternalId([raw.external_id || raw.summary, String(suffix)]);
      suffix += 1;
    }
    seenIds.add(extId);

    const ann = {
      external_id: extId,
      annotation_type: VALID_BITBUCKET_ANNOTATION_TYPES.has(raw.annotation_type)
        ? raw.annotation_type
        : "BUG",
      severity: VALID_BITBUCKET_SEVERITIES.has(raw.severity) ? raw.severity : "HIGH",
      path: String(raw.path || "bitbucket-pipelines.yml").replace(/\\/g, "/").replace(/^\/+/, ""),
      line: Number.isInteger(raw.line) && raw.line >= 1 ? raw.line : 1,
      summary: truncateSummary(redactSecrets(raw.summary || "Compliance finding", extraSecrets)),
    };
    if (raw.details) {
      ann.details = redactSecrets(String(raw.details), extraSecrets);
    }
    const safeLink =
      sanitizeLuatAppUrl(raw.link) ||
      sanitizeDvcqgUrl(raw.link) ||
      sanitizePrecedentUrl(raw.link);
    if (safeLink) {
      ann.link = safeLink;
    }
    annotations.push(ann);
  }

  const titleByMode = {
    citation: "DOS Legal Core — Citation, TTHC & HS Audit",
    "vendor-risk": "DOS Legal Core — Vendor & E-Invoice Risk Gate",
    digest: "DOS Legal Core — Vietnamese Legal Watch Digest",
  };

  const data = [
    { title: "Execution Mode", type: "TEXT", value: String(report.executionMode) },
    { title: `As-of Date (${VIETNAM_TIMEZONE})`, type: "TEXT", value: String(report.asOfDate) },
    { title: "Total Checked", type: "NUMBER", value: Number(report.counts.total || 0) },
    { title: "Blocking Issues", type: "NUMBER", value: Number(report.counts.issues || 0) },
  ];
  if (report.mode === "vendor-risk") {
    data.push(
      { title: "HOLD", type: "NUMBER", value: Number(report.counts.hold || 0) },
      { title: "WARN", type: "NUMBER", value: Number(report.counts.warn || 0) }
    );
  }

  return deepRedactSecrets(
    {
      schema: "bitbucket-code-insights-v2",
      mode: report.mode,
      executionMode: report.executionMode,
      as_of_date: report.asOfDate,
      disclaimer: BILINGUAL_DISCLAIMER,
      report: {
        title: titleByMode[report.mode] || "DOS Legal Core Compliance Report",
        details: `Checked ${report.counts.total} item(s) as of ${report.asOfDate} (${VIETNAM_TIMEZONE}); ${report.counts.issues} blocking issue(s) found.`,
        report_type: "SECURITY",
        reporter: `DOS Legal Core (${PINNED_CLI_PACKAGE})`,
        link: LUAT_APP_ORIGIN_PREFIX,
        result: report.passed ? "PASSED" : "FAILED",
        data,
      },
      annotations,
    },
    extraSecrets
  );
}

function escapeMd(val) {
  return String(val ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
}

export function buildMarkdownSummary(report) {
  const lines = [
    `## DOS Legal Core — Bitbucket Pipelines ${report.mode} Gate`,
    "",
    `- **Execution Mode:** \`${report.executionMode}\``,
    `- **As-of Date (${VIETNAM_TIMEZONE}):** \`${report.asOfDate}\``,
    `- **Code Insights Result:** \`${report.passed ? "PASSED" : "FAILED"}\``,
    `- **Total Checked:** ${report.counts.total}`,
    `- **Blocking Issues:** ${report.counts.issues}`,
  ];
  if (report.mode === "vendor-risk") {
    lines.push(
      `- **Vendor Decisions:** HOLD=${report.counts.hold} | WARN=${report.counts.warn} | PASS=${report.counts.pass} (threshold: \`${report.failOnLevel}\`)`
    );
  }
  lines.push("");

  if (report.annotations.length > 0) {
    lines.push(
      "### Code Insights Annotations",
      "",
      "| Severity | Type | Location | Summary |",
      "| --- | --- | --- | --- |"
    );
    for (const a of report.annotations.slice(0, MAX_BITBUCKET_ANNOTATIONS)) {
      lines.push(
        `| \`${escapeMd(a.severity)}\` | \`${escapeMd(a.annotation_type)}\` | \`${escapeMd(a.path)}:${a.line}\` | ${escapeMd(a.summary)} |`
      );
    }
    lines.push("");
  } else {
    lines.push("_No blocking compliance annotations detected._", "");
  }

  lines.push(
    "---",
    `> **EN Disclaimer:** ${BILINGUAL_DISCLAIMER.en}`,
    ">",
    `> **Lưu ý (VI):** ${BILINGUAL_DISCLAIMER.vi}`,
    ""
  );
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// CLI Argument Parser & Entrypoint
// ---------------------------------------------------------------------------

export function printUsage() {
  return [
    `DOS Legal Core — Bitbucket Pipelines Compliance Gate (${PINNED_CLI_PACKAGE})`,
    "",
    "Usage:",
    "  node scripts/bitbucket-legal-gate.mjs --mode citation|vendor-risk|digest [options]",
    "",
    "Options:",
    "  --mode <mode>                  citation | vendor-risk | digest (default: citation)",
    "  --offline                      Run deterministic offline fixtures (#545 parity, zero network calls)",
    "  --require-live                 Fail closed if DOS_API_KEY is missing or --offline is passed",
    "  --as-of <YYYY-MM-DD>           Point-in-time date (defaults to today in Asia/Ho_Chi_Minh)",
    "  --fail-on-issues               Exit non-zero when blocking issues are detected",
    "  --no-fail-on-issues            Do not exit non-zero on findings (reporting-only run)",
    "  --fail-on-level <level>        Vendor risk HOLD threshold: medium | high | critical (default: high)",
    "  --paths <p1,p2>                Comma-separated file paths or globs (citation mode)",
    "  --path <p>                     Repeatable single file path or glob (citation mode)",
    "  --manifest <path>              CSV or JSON vendor/e-invoice manifest path (vendor-risk mode)",
    "  --tax-ids <mst1,mst2>          Comma-separated Vietnamese MST/CCCD codes (vendor-risk mode)",
    "  --hs-codes <c1,c2>             Comma-separated HS tariff codes (vendor-risk mode)",
    "  --procedure-codes <p1,p2>      Comma-separated DVCQG TTHC procedure codes",
    "  --doc-uris <u1,u2>             Comma-separated Canonical ELI/AKN URIs (digest mode)",
    "  --output-insights <path>       Write Bitbucket Code Insights JSON (`report` + `annotations`)",
    "  --output-report <path>         Alias for --output-insights",
    "  --output-summary <path>        Write Markdown PR summary inside workspace",
    "  --output-json <path>           Write full structured JSON report inside workspace",
    "  --base-url <url>               DOS Legal Core REST base URL (default: https://api.dos.ai/v1/law)",
    "  --workspace <dir>              Workspace root directory (default: process.cwd())",
    "  --allow-loopback               Allow http://127.0.0.1 / localhost base URL for local tests",
    "  -h, --help                     Show this help message",
  ].join("\n");
}

export function parseCliArgs(argv, env = process.env) {
  const opts = {
    mode: "citation",
    offline: false,
    requireLive: false,
    asOfDate: formatVietnamIsoDate(),
    failOnIssues: null,
    failOnLevel: "high",
    paths: [],
    manifestPath: "",
    taxIds: [],
    hsCodes: [],
    procedureCodes: [],
    docUris: [],
    outputInsights: "",
    outputSummary: "",
    outputJson: "",
    baseUrl: env.DOS_LAW_BASE_URL || DEFAULT_BASE_URL,
    workspaceDir: process.cwd(),
    allowLoopback: false,
    help: false,
  };

  const nextVal = (i, flag) => {
    const val = argv[i + 1];
    if (val === undefined || (val.startsWith("--") && val.length > 2)) {
      throw new Error(`Missing required value for ${flag}`);
    }
    return val;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    const eqIdx = raw.indexOf("=");
    const flag = eqIdx >= 0 ? raw.slice(0, eqIdx) : raw;
    const inlineVal = eqIdx >= 0 ? raw.slice(eqIdx + 1) : undefined;
    const consumeVal = () => (inlineVal !== undefined ? inlineVal : ((i += 1), nextVal(i - 1, flag)));

    switch (flag) {
      case "-h":
      case "--help":
        opts.help = true;
        break;
      case "--mode":
        opts.mode = consumeVal().trim().toLowerCase();
        break;
      case "--offline":
        opts.offline = inlineVal === undefined ? true : inlineVal.toLowerCase() === "true";
        break;
      case "--require-live":
        opts.requireLive = inlineVal === undefined ? true : inlineVal.toLowerCase() === "true";
        break;
      case "--as-of":
        opts.asOfDate = validateIsoDate(consumeVal(), "--as-of");
        break;
      case "--fail-on-issues":
        opts.failOnIssues = inlineVal === undefined ? true : inlineVal.toLowerCase() === "true";
        break;
      case "--no-fail-on-issues":
        opts.failOnIssues = false;
        break;
      case "--fail-on-level":
        opts.failOnLevel = consumeVal().trim().toLowerCase();
        break;
      case "--paths":
      case "--path":
        opts.paths.push(consumeVal());
        break;
      case "--manifest":
        opts.manifestPath = consumeVal();
        break;
      case "--tax-ids":
        opts.taxIds.push(consumeVal());
        break;
      case "--hs-codes":
        opts.hsCodes.push(consumeVal());
        break;
      case "--procedure-codes":
        opts.procedureCodes.push(consumeVal());
        break;
      case "--doc-uris":
        opts.docUris.push(consumeVal());
        break;
      case "--output-insights":
      case "--output-report":
        opts.outputInsights = consumeVal();
        break;
      case "--output-summary":
        opts.outputSummary = consumeVal();
        break;
      case "--output-json":
        opts.outputJson = consumeVal();
        break;
      case "--base-url":
        opts.baseUrl = consumeVal();
        break;
      case "--workspace":
        opts.workspaceDir = consumeVal();
        break;
      case "--allow-loopback":
        opts.allowLoopback = inlineVal === undefined ? true : inlineVal.toLowerCase() === "true";
        break;
      default:
        throw new Error(`Unknown CLI argument: "${flag}"`);
    }
  }

  if (!ALLOWED_MODES.has(opts.mode)) {
    throw new Error(`Invalid --mode "${opts.mode}": expected citation, vendor-risk, or digest`);
  }
  return opts;
}

export async function runCli(argv = process.argv.slice(2), env = process.env, { fetchImpl } = {}) {
  const opts = parseCliArgs(argv, env);
  if (opts.help) {
    return { exitCode: 0, helpText: printUsage() };
  }

  const apiKey = String(env.DOS_API_KEY || "").trim();
  const effectiveFailOnIssues =
    opts.failOnIssues !== null ? opts.failOnIssues : opts.mode === "vendor-risk";

  let report;
  if (opts.mode === "citation") {
    report = await runCitationAudit({
      workspaceDir: opts.workspaceDir,
      paths: opts.paths,
      asOfDate: opts.asOfDate,
      offline: opts.offline,
      requireLive: opts.requireLive,
      apiKey,
      baseUrl: opts.baseUrl,
      allowLoopback: opts.allowLoopback,
      fetchImpl,
    });
  } else if (opts.mode === "vendor-risk") {
    report = await runVendorRiskGate({
      workspaceDir: opts.workspaceDir,
      manifestPath: opts.manifestPath,
      taxIds: opts.taxIds,
      hsCodes: opts.hsCodes,
      procedureCodes: opts.procedureCodes,
      failOnLevel: opts.failOnLevel,
      asOfDate: opts.asOfDate,
      offline: opts.offline,
      requireLive: opts.requireLive,
      apiKey,
      baseUrl: opts.baseUrl,
      allowLoopback: opts.allowLoopback,
      fetchImpl,
    });
  } else {
    report = await runLegalWatchDigest({
      docUris: opts.docUris.length > 0 ? opts.docUris : DEFAULT_WATCH_DOC_URIS,
      procedureCodes:
        opts.procedureCodes.length > 0 ? opts.procedureCodes : DEFAULT_WATCH_PROCEDURE_CODES,
      asOfDate: opts.asOfDate,
      offline: opts.offline,
      requireLive: opts.requireLive,
      apiKey,
      baseUrl: opts.baseUrl,
      allowLoopback: opts.allowLoopback,
      fetchImpl,
    });
  }

  const codeInsights = buildBitbucketCodeInsightsPayload(report, [apiKey]);
  const summaryMarkdown = redactSecrets(buildMarkdownSummary(report), [apiKey]);

  if (opts.outputInsights) {
    const safeOut = resolveSafeWorkspaceOutputPath(opts.workspaceDir, opts.outputInsights);
    mkdirSync(dirname(safeOut.absPath), { recursive: true });
    writeFileSync(safeOut.absPath, `${JSON.stringify(codeInsights, null, 2)}\n`, "utf8");
  }
  if (opts.outputSummary) {
    const safeOut = resolveSafeWorkspaceOutputPath(opts.workspaceDir, opts.outputSummary);
    mkdirSync(dirname(safeOut.absPath), { recursive: true });
    writeFileSync(safeOut.absPath, summaryMarkdown, "utf8");
  }
  if (opts.outputJson) {
    const safeOut = resolveSafeWorkspaceOutputPath(opts.workspaceDir, opts.outputJson);
    mkdirSync(dirname(safeOut.absPath), { recursive: true });
    writeFileSync(safeOut.absPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  const exitCode = effectiveFailOnIssues && !report.passed ? 1 : 0;
  return { exitCode, report, codeInsights, summaryMarkdown };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli(process.argv.slice(2), process.env)
    .then((res) => {
      if (res.helpText) {
        process.stdout.write(`${res.helpText}\n`);
        process.exit(0);
      }
      process.stdout.write(
        `[dos-bitbucket-legal-gate] mode=${res.report.mode} execution=${res.report.executionMode} as_of=${res.report.asOfDate} checked=${res.report.counts.total} issues=${res.report.counts.issues} result=${res.codeInsights.report.result}\n`
      );
      process.exit(res.exitCode);
    })
    .catch((err) => {
      const safeMsg = redactSecrets(err?.message || String(err), [process.env.DOS_API_KEY || ""]);
      process.stderr.write(`[dos-bitbucket-legal-gate] ERROR: ${safeMsg}\n`);
      process.exit(1);
    });
}
