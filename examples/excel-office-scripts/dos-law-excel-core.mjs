/**
 * Zero-dependency Node-testable core logic for DOS Legal Excel Office Scripts.
 * Mirrors payload building, Canonical URI validation, citation parsing,
 * Vietnamese effectiveness/verdict label mapping, formula-injection escaping,
 * pre-fetched Power Automate payload formatting, HS/FTA tariff estimation, and
 * REST v1 execution against https://api.dos.ai/v1/law (or loopback test URLs).
 *
 * Disclaimer: Not legal advice, not tax advice, and not professional advice.
 *
 * @license Apache-2.0
 */

export const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";
export const DEFAULT_TIMEOUT_MS = 15000;
export const MAX_QUERY_CHARS = 1000;
export const MAX_CLAIM_CHARS = 4000;
export const MAX_DOC_NUMBER_CHARS = 128;
export const MAX_DOMAINS = 20;
export const MAX_URL_LENGTH = 2048;

export const TEMPLATE_SOURCE_FILTERS = Object.freeze([
  "all",
  "curated_contract",
  "procedure",
  "appendix",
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

export const HS_TARIFF_CURRENCIES = Object.freeze(["VND", "USD"]);

export const HS_PREFERENTIAL_FTA_REGIMES = Object.freeze([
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

export const PROCEDURE_LEVELS = Object.freeze(["ministry", "province", "ward"]);

export const PROCEDURE_DRIFT_SEVERITY_VI = Object.freeze({
  expired: "Hết hiệu lực",
  partially_repealed: "Bãi bỏ một phần",
  amended: "Đã sửa đổi",
  not_yet_effective: "Chưa có hiệu lực",
});

export const NON_ADVICE_DISCLAIMER =
  "Not legal advice, not tax advice, and not professional advice.";
export const NON_ADVICE_DISCLAIMER_VI =
  "Không phải tư vấn pháp lý, không phải tư vấn thuế và không phải tư vấn chuyên môn.";
export const DEGRADED_RESPONSE_WARNING =
  "Cảnh báo: Phản hồi API đang ở trạng thái suy giảm (degraded / Cache-Control: no-store); không nên lưu cache kết quả tạm thời.";
export const OFFICIAL_DVCQG_SAMPLE_CODES = Object.freeze([
  "1.001193",
  "1.004602",
  "2.002043",
]);

export const OFFLINE_PROCEDURE_PARITY_FIXTURES = Object.freeze({
  "1.001193": Object.freeze({
    procedure_code: "1.001193",
    slug: "dang-ky-khai-sinh",
    name: "Đăng ký khai sinh",
    promulgating_agency_name: "Bộ Tư pháp",
    is_ward: true,
    is_full_process: true,
    as_of_date: "2026-01-01",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    has_drift_alert: false,
    legal_bases: [
      {
        doc_number: "60/2014/QH13",
        doc_uri: "vn/luat/2014/60-2014-qh13",
        effectiveness_status: "effective",
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
    ],
  }),
  "1.004602": Object.freeze({
    procedure_code: "1.004602",
    slug: "cap-giay-phep-kinh-doanh-dich-vu-lu-hanh-quoc-te",
    name: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
    promulgating_agency_name: "Bộ Văn hóa, Thể thao và Du lịch",
    is_ministry: true,
    is_full_process: true,
    as_of_date: "2026-01-01",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    has_drift_alert: false,
    legal_bases: [
      {
        doc_number: "09/2017/QH14",
        doc_uri: "vn/luat/2017/09-2017-qh14",
        effectiveness_status: "effective",
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
    ],
  }),
  "2.002043": Object.freeze({
    procedure_code: "2.002043",
    slug: "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
    name: "Đăng ký thành lập công ty cổ phần",
    promulgating_agency_name: "Bộ Tài chính",
    is_province: true,
    is_full_process: true,
    as_of_date: "2026-01-01",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
    legal_basis_count: 2,
    linked_legal_basis_count: 2,
    has_drift_alert: true,
    legal_bases: [
      {
        doc_number: "59/2020/QH14",
        doc_uri: "vn/luat/2020/59-2020-qh14",
        effectiveness_status: "effective",
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
      {
        doc_number: "01/2021/NĐ-CP",
        doc_uri: "vn/nd/2021/01-2021-nd-cp",
        effectiveness_status: "expired",
        drift_alert: true,
        drift_severity: "expired",
        drift_message:
          "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01); confirm latest filing checklist on DVCQG.",
      },
    ],
  }),
});

export const OFFLINE_HS_TARIFF_FIXTURES = Object.freeze({
  "09012110": Object.freeze({
    code: "09012110",
    code_formatted: "0901.21.10",
    description_vi: "Cà phê đã rang, chưa khử chất cafein, chưa xay",
    mfn_rate_pct: 30,
    mfn_rate_text: "30%",
    best_fta_regime: "EVFTA",
    best_fta_rate_pct: 0,
    best_fta_rate_text: "0%",
    best_fta_co_form: "EUR.1 / REX",
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
    as_of: "2026-01-01",
    rates: [
      {
        regime: "MFN",
        rate_pct: 30,
        rate_text: "30%",
        co_form: null,
        source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
        valid_range: ["2023-07-15", null],
      },
      {
        regime: "EVFTA",
        rate_pct: 0,
        rate_text: "0%",
        co_form: "EUR.1 / REX",
        source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
        valid_range: ["2026-01-01", null],
      },
      {
        regime: "ATIGA",
        rate_pct: 5,
        rate_text: "5%",
        co_form: "Form D",
        source_doc_uri: "vn/nd/2022/126-2022-nd-cp",
        valid_range: ["2022-12-30", null],
      },
    ],
  }),
});

const HS_CODE_DIGITS_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
const HS_CODE_GROUPED_RE = /^(?:[0-9]{2}|[0-9]{4}(?:[.\s]?[0-9]{2}){0,2})$/;
const HS_CHAPTER_RE = /^[0-9]{2}$/;
const PROCEDURE_CODE_OR_SLUG_RE = /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CANONICAL_URI_RE =
  /^vn\/(?:hp|bl|luat|nq|pl|l|nd|qd|tt|ttlt|ct|vbhn|cv|tb|khac)\/(?:19|20|21)\d{2}\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\/(?:part|ch|sec|art|cl|pt|app)-[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const CURATED_TEMPLATE_ID_RE = /^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TEMPLATE_ID_RE = /^(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}$/;
const DOCX_DOWNLOAD_PATH_RE =
  /^\/v1\/law\/templates\/curated:[a-z0-9]+(?:-[a-z0-9]+)*\/docx$/;
const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const ALLOWED_GOV_APEX_HOSTS = new Set(["vbpl.vn", "quochoi.vn"]);
const SEGMENT_DEPTH = {
  part: 1,
  app: 1,
  ch: 2,
  sec: 3,
  art: 4,
  cl: 5,
  pt: 6,
};
const SEGMENT_RE = /^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;

export const EFFECTIVENESS_STATUS_VI = Object.freeze({
  effective: "Còn hiệu lực",
  amended: "Sửa đổi một phần",
  expired: "Hết hiệu lực",
  not_yet_effective: "Chưa có hiệu lực",
});

export const VERDICT_LABELS_VI = Object.freeze({
  supported: "Hợp lệ (Có căn cứ)",
  partially_supported: "Hỗ trợ một phần (Cần kiểm tra thêm)",
  contradicted: "Mâu thuẫn với văn bản gốc",
  not_found: "Không tìm thấy căn cứ",
  expired: "Hết hiệu lực tại mốc ngày tra cứu",
});

const PLACEHOLDER_API_KEYS = new Set([
  "dos_sk_...",
  "your_api_key",
  "your-dos-api-key",
  "paste_your_dos_api_key",
  "changeme",
]);

/**
 * Redacts API keys and Bearer tokens from error strings or spreadsheet output.
 */
export function sanitizeSecrets(text, extraSecrets = []) {
  let out = String(text ?? "")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/whsec_[A-Za-z0-9_.-]+/g, "whsec_[REDACTED]");

  const literals = Array.from(
    new Set(
      (Array.isArray(extraSecrets) ? extraSecrets : [])
        .map((s) => (typeof s === "string" ? s.trim() : ""))
        .filter((s) => s.length >= 6)
    )
  ).sort((a, b) => b.length - a.length);

  for (const secret of literals) {
    out = out.replaceAll(secret, "[REDACTED]");
  }
  return out;
}

/**
 * Prevents spreadsheet formula injection when writing external strings to cells.
 */
export function escapeSpreadsheetFormula(value) {
  const str = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(str)) {
    return "'" + str;
  }
  return str;
}

/**
 * Returns true if the base URL is HTTPS or a local loopback HTTP test server without credentials.
 */
export function isAllowedBaseUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  if (parsed.protocol === "https:") {
    return true;
  }
  if (parsed.protocol === "http:") {
    const host = parsed.hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  }
  return false;
}

/**
 * Validates a runtime DOS API key without embedding or logging secrets.
 */
export function validateApiKey(apiKey) {
  const clean = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!clean) {
    return {
      ok: false,
      message:
        "Thiếu API key: Vui lòng truyền tham số apiKey khi chạy trong Excel (hoặc dùng bước HTTP của Power Automate). Lấy khóa tại https://app.dos.ai.",
    };
  }
  if (
    PLACEHOLDER_API_KEYS.has(clean.toLowerCase()) ||
    clean.includes("...") ||
    /\s/.test(clean)
  ) {
    return {
      ok: false,
      message:
        "API key không hợp lệ: Vui lòng thay giá trị mẫu bằng khóa dos_sk_... thực tế từ https://app.dos.ai.",
    };
  }
  return { ok: true, value: clean };
}

/**
 * Returns today's YYYY-MM-DD date string in Asia/Ho_Chi_Minh timezone.
 */
export function getTodayIsoDate(timeZone = "Asia/Ho_Chi_Minh") {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/**
 * Validates an ISO-8601 YYYY-MM-DD calendar date.
 */
export function validateAsOfDate(rawDate, options = {}) {
  const { allowEmpty = false, defaultToToday = false, today } = options;
  const text = rawDate === null || rawDate === undefined ? "" : String(rawDate).trim();

  if (!text) {
    if (defaultToToday) {
      return { ok: true, value: today || getTodayIsoDate() };
    }
    if (allowEmpty) {
      return { ok: true, value: "" };
    }
    return {
      ok: false,
      message: "Thiếu ngày hiệu lực as_of_date: Vui lòng nhập theo định dạng YYYY-MM-DD (vd: 2026-07-01).",
    };
  }

  if (!ISO_DATE_RE.test(text)) {
    return {
      ok: false,
      message: `Ngày không đúng định dạng YYYY-MM-DD ("${text}"). Ví dụ hợp lệ: 2026-07-01.`,
    };
  }

  const [yStr, mStr, dStr] = text.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const dt = new Date(Date.UTC(year, month - 1, day));
  const validCalendarDate =
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day;

  if (!validCalendarDate) {
    return {
      ok: false,
      message: `Ngày lịch không tồn tại ("${text}"). Vui lòng kiểm tra lại định dạng YYYY-MM-DD.`,
    };
  }

  return { ok: true, value: text };
}

/**
 * Checks Canonical ELI/AKN URI grammar, length (8..256), and strictly increasing segment depths.
 */
export function isCanonicalUri(value) {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.length < 8 || trimmed.length > 256 || !CANONICAL_URI_RE.test(trimmed)) {
    return false;
  }
  const segments = trimmed.split("/").slice(4);
  let lastDepth = 0;
  for (const seg of segments) {
    const match = seg.match(SEGMENT_RE);
    if (!match) {
      return false;
    }
    const depth = SEGMENT_DEPTH[match[1]];
    if (!depth || depth <= lastDepth) {
      return false;
    }
    lastDepth = depth;
  }
  return true;
}

/**
 * Validates a Curated Contract Template ID (`curated:<slug>`, trimmed length 9..128).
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
 * Validates a canonical DOS Legal template ID (`proc:...`, `app:...`, 5..200 chars,
 * or `curated:<slug>`, 9..128 chars).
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
 * Validates and sanitizes an official Vietnamese government HTTPS download URL.
 * Enforces HTTPS-only, max 2048 chars, no control chars or whitespace, no userinfo,
 * default HTTPS port only, and hostname matching `*.gov.vn`, `vbpl.vn`, or `quochoi.vn`.
 */
export function sanitizeOfficialGovDownloadUrl(url) {
  if (
    typeof url !== "string" ||
    url.length === 0 ||
    url.length > MAX_URL_LENGTH ||
    url.includes("\\") ||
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
 * Resolves a validated curated `.docx` download path against the pinned API origin.
 */
export function resolveDocxDownloadUrl(docxPath, baseUrl = DEFAULT_BASE_URL) {
  if (!isValidDocxDownloadPath(docxPath) || !isAllowedBaseUrl(baseUrl)) {
    return "";
  }
  try {
    const origin = new URL(baseUrl.trim()).origin;
    return `${origin}${docxPath}`;
  } catch {
    return "";
  }
}

/**
 * Parses a Vietnamese citation string into cited_doc_number, cited_article, and claim_text.
 */
export function parseCitationString(rawText) {
  const text = String(rawText ?? "").trim().replace(/\s+/g, " ");
  const docMatch = text.match(/\d{1,5}(?:\/\d{4})?\/[A-Za-z0-9ĐđÀ-ỹ-]+/i);
  const articleMatch = text.match(
    /(?:Điểm\s+[a-zđ0-9]+\s+)?(?:Khoản\s+\d+[a-z]?\s+)?Điều\s+\d+[a-z]?/i
  );
  return {
    claimText: text.slice(0, MAX_CLAIM_CHARS),
    citedDocNumber: (docMatch ? docMatch[0] : text).slice(0, MAX_DOC_NUMBER_CHARS),
    citedArticle: articleMatch ? articleMatch[0].trim().slice(0, MAX_DOC_NUMBER_CHARS) : "",
  };
}

export function normalizeDomains(domains) {
  if (domains === null || domains === undefined || domains === "") {
    return [];
  }
  const rawList = Array.isArray(domains) ? domains : String(domains).split(",");
  const cleaned = [];
  for (const item of rawList) {
    const parts = String(item ?? "").split(",");
    for (const part of parts) {
      const token = part.trim();
      if (token && !cleaned.includes(token)) {
        cleaned.push(token);
      }
    }
  }
  return cleaned.slice(0, MAX_DOMAINS);
}

export function normalizeLimit(limit, defaultVal = 3) {
  if (limit === null || limit === undefined || limit === "") {
    return defaultVal;
  }
  const parsed = Number.parseInt(String(limit), 10);
  if (!Number.isFinite(parsed)) {
    return defaultVal;
  }
  return Math.min(Math.max(parsed, 1), 50);
}

export function mapEffectivenessStatusVi(status) {
  return EFFECTIVENESS_STATUS_VI[status] || status || "Chưa rõ";
}

export function mapVerdictVi(verdict) {
  return VERDICT_LABELS_VI[verdict] || verdict || "Chưa rõ";
}

export function formatValidRange(validRange) {
  if (!Array.isArray(validRange) || validRange.length !== 2) {
    return "Không rõ";
  }
  return `${validRange[0] || "..."} → ${validRange[1] || "hiện tại"}`;
}

export function buildSearchPayload({ query, domains, limit = 3, asOfDate = "" }) {
  const cleanQuery = String(query ?? "").trim().slice(0, MAX_QUERY_CHARS);
  if (!cleanQuery) {
    return { ok: false, message: "Thiếu nội dung truy vấn tra cứu pháp luật." };
  }

  const dateCheck = validateAsOfDate(asOfDate, { allowEmpty: true });
  if (!dateCheck.ok) {
    return dateCheck;
  }

  const payload = {
    query: cleanQuery,
    limit: normalizeLimit(limit, 3),
  };
  const parsedDomains = normalizeDomains(domains);
  if (parsedDomains.length > 0) {
    payload.domains = parsedDomains;
  }
  if (dateCheck.value) {
    payload.as_of_date = dateCheck.value;
  }
  return { ok: true, payload };
}

export function buildEffectivenessPayload({ docUriOrNodeUri, asOfDate }) {
  const cleanUri = String(docUriOrNodeUri ?? "").trim();
  if (!cleanUri) {
    return { ok: false, message: "Thiếu Canonical URI để kiểm tra hiệu lực." };
  }
  const dateCheck = validateAsOfDate(asOfDate, { defaultToToday: true });
  if (!dateCheck.ok) {
    return dateCheck;
  }
  return {
    ok: true,
    payload: {
      doc_uri_or_node_uri: cleanUri,
      as_of_date: dateCheck.value,
    },
  };
}

export function buildVerifyCitationPayload({
  claimText,
  citedDocNumber,
  citedArticle = "",
  asOfDate = "",
}) {
  const cleanClaim = String(claimText ?? "").trim().slice(0, MAX_CLAIM_CHARS);
  const cleanDoc = String(citedDocNumber ?? "").trim().slice(0, MAX_DOC_NUMBER_CHARS);
  if (!cleanClaim || !cleanDoc) {
    return { ok: false, message: "Thiếu trích dẫn hoặc số hiệu văn bản cần xác minh." };
  }
  const dateCheck = validateAsOfDate(asOfDate, { allowEmpty: true });
  if (!dateCheck.ok) {
    return dateCheck;
  }
  const payload = {
    claim_text: cleanClaim,
    cited_doc_number: cleanDoc,
  };
  if (citedArticle && String(citedArticle).trim()) {
    payload.cited_article = String(citedArticle).trim().slice(0, MAX_DOC_NUMBER_CHARS);
  }
  if (dateCheck.value) {
    payload.as_of_date = dateCheck.value;
  }
  return { ok: true, payload };
}

/**
 * Formats REST API v1 HTTP errors in clear Vietnamese while sanitizing secrets.
 */
export function formatHttpErrorVi(status, parsedBody, headers = {}, extraSecrets = []) {
  const errObj = parsedBody && typeof parsedBody === "object" && parsedBody.error ? parsedBody.error : {};
  const errCode = errObj.code ? String(errObj.code) : "";
  const errMsg = sanitizeSecrets(errObj.message ? String(errObj.message) : "", extraSecrets);
  const reqId =
    errObj.request_id ||
    headers["x-request-id"] ||
    headers["X-Request-Id"] ||
    "";
  const reqSuffix = reqId ? ` [Request-Id: ${sanitizeSecrets(reqId, extraSecrets)}]` : "";

  if (status === 401) {
    return (
      "Lỗi 401 (UNAUTHORIZED): API key không hợp lệ hoặc đã hết hạn. " +
      "Kiểm tra lại tham số apiKey hoặc Secure Input trong Power Automate." +
      reqSuffix
    );
  }
  if (status === 402) {
    return (
      "Lỗi 402 (Payment Required): Tài khoản đã hết hạn mức hoặc tính năng yêu cầu nâng cấp gói / nạp credit tại https://app.dos.ai/billing." +
      reqSuffix
    );
  }
  if (status === 429) {
    const retryAfter = headers["retry-after"] || headers["Retry-After"] || "";
    const retryNote = retryAfter
      ? ` Vui lòng thử lại sau ${String(retryAfter).trim()} giây.`
      : " Vui lòng thử lại sau ít phút hoặc giảm số dòng chạy đồng thời.";
    return `Lỗi 429 (Rate Limit): Vượt giới hạn tần suất gọi API.${retryNote}${reqSuffix}`;
  }
  if (status === 503 && errCode === "AI_DISABLED") {
    return `Lỗi 503 (AI_DISABLED): Tính năng AI đang bị tắt cho tổ chức/môi trường.${reqSuffix}`;
  }
  return (
    `Lỗi API HTTP ${status}` +
    (errCode ? ` (${errCode})` : "") +
    (errMsg ? `: ${errMsg}` : "") +
    reqSuffix
  );
}

function readHeadersMap(responseHeaders) {
  const out = {};
  if (!responseHeaders) {
    return out;
  }
  if (typeof responseHeaders.forEach === "function") {
    responseHeaders.forEach((value, key) => {
      out[String(key).toLowerCase()] = String(value);
    });
    return out;
  }
  for (const [k, v] of Object.entries(responseHeaders)) {
    out[String(k).toLowerCase()] = String(v);
  }
  return out;
}

export function isDegradedOrNoStoreResponse(data, headersMap = {}) {
  let cc = "";
  if (headersMap && typeof headersMap === "object") {
    if (typeof headersMap.get === "function") {
      cc = String(headersMap.get("cache-control") ?? headersMap.get("Cache-Control") ?? "");
    } else {
      for (const [k, v] of Object.entries(headersMap)) {
        if (String(k).toLowerCase() === "cache-control") {
          cc = String(v ?? "");
          break;
        }
      }
    }
  }
  if (cc.toLowerCase().includes("no-store")) {
    return true;
  }
  if (data && typeof data === "object") {
    if (
      data.degraded === true ||
      data.status === "degraded" ||
      data.confidence === "degraded" ||
      data.evidence_pack?.degraded === true
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Summarizes HS/FTA tariff schedule (`rates[]`, `co_form`, and MFN vs FTA rate comparison).
 */
export function summarizeHsTariffRegime(detail, requestedRegime = "") {
  const rec = detail && typeof detail === "object" ? detail : {};
  const rates = Array.isArray(rec.rates) ? rec.rates : [];
  const cleanReq = String(requestedRegime ?? "").trim().toUpperCase();

  const mfnEntry = rates.find((r) => String(r?.regime ?? "").toUpperCase() === "MFN");
  const mfnRatePct =
    typeof rec.mfn_rate_pct === "number" && Number.isFinite(rec.mfn_rate_pct)
      ? rec.mfn_rate_pct
      : typeof mfnEntry?.rate_pct === "number" && Number.isFinite(mfnEntry.rate_pct)
      ? mfnEntry.rate_pct
      : null;
  const mfnRateText = String(
    rec.mfn_rate_text ??
      (mfnRatePct !== null ? `${mfnRatePct}%` : mfnEntry?.rate_text ?? "N/A")
  );

  const selectedEntry = cleanReq
    ? rates.find((r) => String(r?.regime ?? "").toUpperCase() === cleanReq)
    : rates.find((r) => String(r?.regime ?? "").toUpperCase() === String(rec.best_fta_regime ?? "").toUpperCase());

  const selectedRegime = cleanReq || String(rec.best_fta_regime ?? selectedEntry?.regime ?? "");
  const selectedRatePct =
    typeof selectedEntry?.rate_pct === "number" && Number.isFinite(selectedEntry.rate_pct)
      ? selectedEntry.rate_pct
      : !cleanReq && typeof rec.best_fta_rate_pct === "number" && Number.isFinite(rec.best_fta_rate_pct)
      ? rec.best_fta_rate_pct
      : null;
  const selectedRateText = String(
    selectedEntry?.rate_text ??
      (selectedRatePct !== null
        ? `${selectedRatePct}%`
        : !cleanReq
        ? rec.best_fta_rate_text ?? "N/A"
        : "N/A")
  );
  const selectedCoForm = String(
    selectedEntry?.co_form ?? (!cleanReq ? rec.best_fta_co_form ?? "" : "")
  );
  const isPreferentialFta =
    selectedRegime !== "" && HS_PREFERENTIAL_FTA_REGIMES.includes(selectedRegime);
  const mfnVsFtaDeltaPct =
    mfnRatePct !== null && selectedRatePct !== null && isPreferentialFta
      ? Number((mfnRatePct - selectedRatePct).toFixed(2))
      : null;

  const targetSummary = selectedRegime
    ? `${selectedRegime}: ${selectedRateText}${selectedCoForm ? ` (C/O ${selectedCoForm})` : ""}`
    : "Không có FTA";
  const savingsSuffix =
    mfnVsFtaDeltaPct !== null && mfnVsFtaDeltaPct > 0
      ? ` (tiết kiệm ${mfnVsFtaDeltaPct}%)`
      : "";
  const comparison = `MFN ${mfnRateText} | ${targetSummary}${savingsSuffix}`;

  return {
    mfnRatePct,
    mfnRateText,
    selectedRegime,
    selectedRatePct,
    selectedRateText,
    selectedCoForm,
    mfnVsFtaDeltaPct,
    targetSummary,
    comparison,
  };
}

/**
 * Audits DVCQG Administrative Procedure (TTHC) legal bases for drift (expired / replaced /
 * partially repealed / amended / not yet effective) and sanitizes the official DVCQG URL.
 */
export function auditProcedureLegalBasisDrift(procedureDetail) {
  const d = procedureDetail && typeof procedureDetail === "object" ? procedureDetail : {};
  const legalBases = Array.isArray(d.legal_bases) ? d.legal_bases : [];
  const drifted = legalBases.filter(
    (lb) =>
      lb &&
      (lb.drift_alert === true ||
        lb.effectiveness_status === "expired" ||
        lb.effectiveness_status === "partially_repealed" ||
        lb.is_partially_repealed === true)
  );
  const hasDriftAlert = Boolean(d.has_drift_alert) || drifted.length > 0;
  const expiredCount = drifted.filter(
    (lb) => lb.drift_severity === "expired" || lb.effectiveness_status === "expired"
  ).length;
  const amendedCount = drifted.filter(
    (lb) => lb.drift_severity === "amended" || lb.effectiveness_status === "amended"
  ).length;
  const driftedDocNumbers = drifted
    .map((lb) => String(lb.doc_number || lb.raw_code || "").trim())
    .filter(Boolean);
  const driftDetails = drifted
    .slice(0, 5)
    .map((lb) => {
      const rawSev = lb.drift_severity || lb.effectiveness_status || "cần kiểm tra";
      const sev = PROCEDURE_DRIFT_SEVERITY_VI[rawSev] || String(rawSev);
      const docLabel = String(lb.doc_number || lb.raw_code || "");
      const uriPart = lb.doc_uri ? ` (${String(lb.doc_uri)})` : "";
      const msgPart = lb.drift_message ? `: ${String(lb.drift_message)}` : "";
      return `${docLabel} [${sev}]${uriPart}${msgPart}`;
    })
    .join("; ");

  return {
    hasDriftAlert,
    driftCount: drifted.length,
    expiredCount,
    amendedCount,
    driftedDocNumbers,
    driftDetails,
    verifiedSourceUrl: sanitizeDvcqgSourceUrl(String(d.source_url ?? "")),
  };
}

/**
 * Executes a REST v1 call against https://api.dos.ai/v1/law (or loopback test URL).
 */
export async function callDosLawApi({
  baseUrl = DEFAULT_BASE_URL,
  apiKey,
  method = "POST",
  path,
  body = undefined,
  query = undefined,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const keyCheck = validateApiKey(apiKey);
  if (!keyCheck.ok) {
    return { ok: false, status: 0, message: keyCheck.message };
  }
  if (!isAllowedBaseUrl(baseUrl)) {
    return {
      ok: false,
      status: 0,
      message: "URL dịch vụ không hợp lệ: chỉ cho phép HTTPS (hoặc HTTP loopback khi kiểm thử).",
    };
  }
  if (typeof fetchImpl !== "function") {
    return { ok: false, status: 0, message: "Môi trường hiện tại không hỗ trợ fetch()." };
  }

  let url = baseUrl.replace(/\/+$/, "") + path;
  if (query && typeof query === "object") {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && String(v) !== "") {
        params.set(k, String(v));
      }
    }
    const qs = params.toString();
    if (qs) {
      url += `?${qs}`;
    }
  }

  const headers = {
    Authorization: `Bearer ${keyCheck.value}`,
    Accept: "application/json",
  };
  const init = {
    method: method.toUpperCase(),
    headers,
    redirect: "error",
  };
  if (body !== undefined && body !== null) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let controller;
  let timer;
  if (typeof AbortController === "function" && Number.isFinite(timeoutMs) && timeoutMs > 0) {
    controller = new AbortController();
    init.signal = controller.signal;
    timer = setTimeout(() => controller.abort(), timeoutMs);
  }

  let response;
  try {
    response = await fetchImpl(url, init);
  } catch (err) {
    const msg = sanitizeSecrets(err && err.message ? err.message : String(err), [keyCheck.value]);
    return {
      ok: false,
      status: 0,
      message: `Lỗi kết nối tới api.dos.ai: ${msg}`,
    };
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }

  const rawText = typeof response.text === "function" ? await response.text() : "";
  let parsed = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }

  const headersMap = readHeadersMap(response.headers);
  if (response.status >= 200 && response.status < 300) {
    const data = parsed ?? {};
    return {
      ok: true,
      status: response.status,
      data,
      headers: headersMap,
      degraded: isDegradedOrNoStoreResponse(data, headersMap),
    };
  }

  return {
    ok: false,
    status: response.status,
    data: parsed,
    message: formatHttpErrorVi(response.status, parsed, headersMap, [keyCheck.value]),
  };
}

/**
 * Formats a /search EvidencePack payload into Vietnamese spreadsheet cells.
 */
export function formatSearchEvidencePack(pack) {
  const safePack = pack || {};
  const evidence = Array.isArray(safePack.evidence) ? safePack.evidence : [];
  const warnings = Array.isArray(safePack.warnings) ? [...safePack.warnings] : [];

  if (safePack.confidence === "insufficient_evidence" || evidence.length === 0) {
    const emptyMsg =
      "Không đủ căn cứ pháp lý xác thực cho truy vấn này." +
      (warnings.length > 0 ? ` Lưu ý: ${warnings.join(" | ")}` : "");
    return {
      ok: true,
      canonicalUri: "",
      docNumber: "",
      statusVi: "Không đủ căn cứ",
      validRange: null,
      validRangeText: "",
      officialUrl: "",
      notes: emptyMsg,
      summary: emptyMsg,
      evidence: [],
      warnings,
    };
  }

  const top = evidence[0] || {};
  if (evidence.some((item) => item && item.quality_tier === "silver")) {
    warnings.push("Có nguồn mức silver: khuyến nghị đối chiếu văn bản gốc.");
  }

  const lines = evidence.map((item, idx) => {
    const statusLabel = mapEffectivenessStatusVi(item.effectiveness_at_date);
    const rangeLabel = formatValidRange(item.valid_range);
    const heading = item.breadcrumb || item.title || "";
    const snippet = String(item.excerpt || "").trim().replace(/\s+/g, " ").slice(0, 220);
    return (
      `[${idx + 1}] ${item.doc_number || "N/A"}` +
      (heading ? ` — ${heading}` : "") +
      ` | ${statusLabel} (${rangeLabel})` +
      ` | URI: ${item.node_uri || ""}` +
      ` | Nguồn: ${item.official_url || ""}` +
      (snippet ? `\n    Trích: ${snippet}` : "")
    );
  });
  if (warnings.length > 0) {
    lines.push(`Lưu ý: ${warnings.join(" | ")}`);
  }

  const statusVi = mapEffectivenessStatusVi(top.effectiveness_at_date);
  const validRangeText = formatValidRange(top.valid_range);
  const notesParts = [];
  if (top.doc_number) notesParts.push(top.doc_number);
  if (evidence.length > 1) notesParts.push(`Tổng ${evidence.length} căn cứ`);
  if (warnings.length > 0) notesParts.push(`Lưu ý: ${warnings.join(" | ")}`);

  return {
    ok: true,
    canonicalUri: top.node_uri || "",
    docNumber: top.doc_number || "",
    statusVi,
    validRange: top.valid_range || null,
    validRangeText,
    officialUrl: top.official_url || "",
    notes: notesParts.join(" | "),
    summary: lines.join("\n"),
    evidence,
    warnings,
  };
}

/**
 * Formats a /effectiveness payload into Vietnamese spreadsheet cells.
 */
export function formatEffectivenessResponse(eff, meta = {}) {
  const safeEff = eff || {};
  const finalUri = safeEff.uri || meta.fallbackUri || "";
  let docNumber = meta.docNumber || "";
  const officialUrl = meta.officialUrl || "";
  const extraNotes = [...(meta.extraNotes || [])];
  if (docNumber && !extraNotes.includes(docNumber)) {
    extraNotes.unshift(docNumber);
  }
  if (meta.hasSilver) {
    extraNotes.push("Có nguồn mức silver: khuyến nghị đối chiếu văn bản gốc.");
  }

  const statusVi = mapEffectivenessStatusVi(safeEff.effectiveness_status);
  const validRangeText = formatValidRange(safeEff.valid_range);
  const edges = Array.isArray(safeEff.modifying_edges) ? safeEff.modifying_edges : [];
  const warnings = Array.isArray(safeEff.warnings) ? safeEff.warnings : [];

  if (edges.length > 0) {
    const edgeText = edges
      .slice(0, 3)
      .map(
        (e) =>
          `${e.relation_type || "modified_by"}: ${e.source_node_uri || ""}` +
          (e.effective_from ? ` (${e.effective_from})` : "")
      )
      .join("; ");
    extraNotes.push(`Tác động: ${edgeText}`);
  }
  if (warnings.length > 0) {
    extraNotes.push(`Lưu ý: ${warnings.join(" | ")}`);
  }

  const summaryParts = [
    `${statusVi} (mốc ${safeEff.as_of_date || meta.asOfDate || ""})${docNumber ? ` — ${docNumber}` : ""}`,
    `Khoảng hiệu lực: ${validRangeText}`,
    `URI: ${finalUri}`,
  ];
  if (officialUrl) summaryParts.push(`Nguồn: ${officialUrl}`);
  if (extraNotes.length > 0) summaryParts.push(extraNotes.join(" | "));

  return {
    ok: true,
    canonicalUri: finalUri,
    docNumber,
    asOfDate: safeEff.as_of_date || meta.asOfDate || "",
    effectivenessStatus: safeEff.effectiveness_status || "",
    statusVi,
    validRange: safeEff.valid_range || null,
    validRangeText,
    officialUrl,
    modifyingEdges: edges,
    warnings,
    notes: extraNotes.join(" | "),
    summary: summaryParts.join(" | "),
  };
}

/**
 * Formats a /citations/verify payload into Vietnamese spreadsheet cells.
 */
export function formatVerifyCitationResponse(
  res,
  fallbackUri = "",
  fallbackDocNumber = "",
  uriExistenceOnly = false
) {
  const safeRes = res || {};
  const verdict = String(safeRes.verdict || "");
  const verdictVi =
    uriExistenceOnly && verdict === "supported"
      ? "URI tồn tại (Có căn cứ)"
      : mapVerdictVi(verdict);
  const evidence = Array.isArray(safeRes.evidence_pack?.evidence)
    ? safeRes.evidence_pack.evidence
    : [];
  const top = evidence[0] || {};
  const warnings = Array.isArray(safeRes.evidence_pack?.warnings)
    ? [...safeRes.evidence_pack.warnings]
    : [];
  if (top.quality_tier === "silver") {
    warnings.push("Nguồn mức silver: khuyến nghị đối chiếu văn bản gốc.");
  }

  const effText =
    safeRes.effective_on_date === true
      ? "Còn hiệu lực"
      : safeRes.effective_on_date === false
      ? "Không còn hiệu lực"
      : "Chưa xác định hiệu lực";

  const canonicalUri = top.node_uri || fallbackUri || "";
  const validRangeText = formatValidRange(top.valid_range);
  const officialUrl = top.official_url || "";
  const notesParts = [
    `Tồn tại: ${safeRes.citation_exists ? "Có" : "Không"}`,
    `Hiệu lực: ${effText}`,
  ];
  if (uriExistenceOnly) {
    notesParts.push("Kiểm tra tồn tại URI (không phải nhận định tự do)");
  }
  if (top.doc_number) notesParts.unshift(top.doc_number);
  if (warnings.length > 0) notesParts.push(`Lưu ý: ${warnings.join(" | ")}`);

  const summaryParts = [
    verdictVi,
    `Tồn tại: ${safeRes.citation_exists ? "Có" : "Không"}`,
    `Hiệu lực: ${effText}`,
  ];
  if (canonicalUri) summaryParts.push(`URI: ${canonicalUri}`);
  if (officialUrl) summaryParts.push(`Nguồn: ${officialUrl}`);
  if (warnings.length > 0) summaryParts.push(`Lưu ý: ${warnings.join(" | ")}`);

  return {
    ok: true,
    verdict: safeRes.verdict || "",
    citationExists: Boolean(safeRes.citation_exists),
    effectiveOnDate: safeRes.effective_on_date ?? null,
    canonicalUri,
    docNumber: top.doc_number || fallbackDocNumber || "",
    statusVi: verdictVi,
    validRange: top.valid_range || null,
    validRangeText,
    officialUrl,
    warnings,
    notes: notesParts.join(" | "),
    summary: summaryParts.join(" | "),
  };
}

/**
 * Searches Vietnamese legal provisions via POST /v1/law/search.
 */
export async function traCuuLuat({
  query,
  domains = "",
  limit = 3,
  asOfDate = "",
  apiKey,
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
}) {
  const built = buildSearchPayload({ query, domains, limit, asOfDate });
  if (!built.ok) {
    return {
      ok: false,
      canonicalUri: "",
      statusVi: "Lỗi đầu vào",
      validRangeText: "",
      officialUrl: "",
      notes: built.message,
      summary: built.message,
      evidence: [],
      warnings: [],
    };
  }

  const res = await callDosLawApi({
    baseUrl,
    apiKey,
    method: "POST",
    path: "/search",
    body: built.payload,
    fetchImpl,
  });
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      canonicalUri: "",
      statusVi: `Lỗi HTTP ${res.status || "kết nối"}`,
      validRangeText: "",
      officialUrl: "",
      notes: res.message,
      summary: res.message,
      evidence: [],
      warnings: [],
    };
  }

  return formatSearchEvidencePack(res.data);
}

/**
 * Checks point-in-time effectiveness via POST /v1/law/effectiveness,
 * resolving non-URI citations through POST /v1/law/citations/verify first.
 */
export async function kiemTraHieuLuc({
  uriOrCitation,
  asOfDate = "",
  apiKey,
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
  enrichOfficialUrl = true,
}) {
  const target = String(uriOrCitation ?? "").trim();
  if (!target) {
    const msg = "Thiếu Canonical URI hoặc trích dẫn văn bản cần kiểm tra hiệu lực.";
    return {
      ok: false,
      canonicalUri: "",
      statusVi: "Lỗi đầu vào",
      validRangeText: "",
      officialUrl: "",
      notes: msg,
      summary: msg,
    };
  }

  const dateCheck = validateAsOfDate(asOfDate, { defaultToToday: true });
  if (!dateCheck.ok) {
    return {
      ok: false,
      canonicalUri: isCanonicalUri(target) ? target : "",
      statusVi: "Lỗi ngày tra cứu",
      validRangeText: "",
      officialUrl: "",
      notes: dateCheck.message,
      summary: dateCheck.message,
    };
  }
  const dateStr = dateCheck.value;

  let resolvedUri = target;
  let docNumber = "";
  let officialUrl = "";
  let hasSilver = false;

  if (!isCanonicalUri(target)) {
    const parsed = parseCitationString(target);
    const verifyBuilt = buildVerifyCitationPayload({
      claimText: parsed.claimText,
      citedDocNumber: parsed.citedDocNumber,
      citedArticle: parsed.citedArticle,
      asOfDate: dateStr,
    });
    if (!verifyBuilt.ok) {
      return {
        ok: false,
        canonicalUri: "",
        statusVi: "Lỗi đầu vào",
        validRangeText: "",
        officialUrl: "",
        notes: verifyBuilt.message,
        summary: verifyBuilt.message,
      };
    }

    const verifyRes = await callDosLawApi({
      baseUrl,
      apiKey,
      method: "POST",
      path: "/citations/verify",
      body: verifyBuilt.payload,
      fetchImpl,
    });
    if (!verifyRes.ok) {
      return {
        ok: false,
        status: verifyRes.status,
        canonicalUri: "",
        statusVi: `Lỗi HTTP ${verifyRes.status || "kết nối"}`,
        validRangeText: "",
        officialUrl: "",
        notes: verifyRes.message,
        summary: verifyRes.message,
      };
    }

    const vData = verifyRes.data || {};
    const vEvidence = Array.isArray(vData.evidence_pack?.evidence)
      ? vData.evidence_pack.evidence
      : [];
    const allowedVerdicts = new Set(["supported", "partially_supported", "expired"]);
    const verdictBlocked =
      vData.citation_exists === false ||
      (vData.verdict && !allowedVerdicts.has(vData.verdict));

    if (verdictBlocked || vEvidence.length === 0 || !vEvidence[0]?.node_uri) {
      const verdictStatus =
        vData.verdict === "contradicted"
          ? mapVerdictVi("contradicted")
          : "Không tìm thấy căn cứ";
      const notFoundMsg =
        vData.verdict === "contradicted"
          ? `Trích dẫn "${target}" mâu thuẫn với văn bản gốc tại ngày ${dateStr}.`
          : `Không tìm thấy Canonical URI xác thực cho "${target}" tại ngày ${dateStr}.`;
      return {
        ok: true,
        canonicalUri: "",
        statusVi: verdictStatus,
        validRangeText: "",
        officialUrl: vEvidence[0]?.official_url || "",
        notes: notFoundMsg,
        summary: notFoundMsg,
      };
    }
    resolvedUri = vEvidence[0].node_uri;
    docNumber = vEvidence[0].doc_number || "";
    officialUrl = vEvidence[0].official_url || "";
    hasSilver = vEvidence[0].quality_tier === "silver";
  }

  const effRes = await callDosLawApi({
    baseUrl,
    apiKey,
    method: "POST",
    path: "/effectiveness",
    body: {
      doc_uri_or_node_uri: resolvedUri,
      as_of_date: dateStr,
    },
    fetchImpl,
  });
  if (!effRes.ok) {
    return {
      ok: false,
      status: effRes.status,
      canonicalUri: resolvedUri,
      statusVi: `Lỗi HTTP ${effRes.status || "kết nối"}`,
      validRangeText: "",
      officialUrl,
      notes: effRes.message,
      summary: effRes.message,
    };
  }

  const eff = effRes.data || {};
  const finalUri = eff.uri || resolvedUri;

  // Best-effort official_url lookup via GET /article when caller passed a Canonical URI directly.
  if (enrichOfficialUrl && !officialUrl && finalUri) {
    const artRes = await callDosLawApi({
      baseUrl,
      apiKey,
      method: "GET",
      path: "/article",
      query: { node_uri: finalUri, as_of_date: dateStr },
      fetchImpl,
    });
    if (artRes.ok) {
      const topArt = artRes.data?.evidence_pack?.evidence?.[0];
      if (topArt?.official_url) {
        officialUrl = topArt.official_url;
      }
      if (!docNumber && topArt?.doc_number) {
        docNumber = topArt.doc_number;
      }
      if (topArt?.quality_tier === "silver") {
        hasSilver = true;
      }
    }
  }

  return formatEffectivenessResponse(eff, {
    fallbackUri: resolvedUri,
    docNumber,
    officialUrl,
    hasSilver,
    asOfDate: dateStr,
  });
}

/**
 * Verifies a Vietnamese legal claim/citation against POST /v1/law/citations/verify.
 */
export async function xacMinhTrichDan({
  citation,
  asOfDate = "",
  apiKey,
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
}) {
  const cleanCitation = String(citation ?? "").trim();
  if (!cleanCitation) {
    const msg = "Thiếu trích dẫn cần xác minh.";
    return {
      ok: false,
      canonicalUri: "",
      statusVi: "Lỗi đầu vào",
      validRangeText: "",
      officialUrl: "",
      notes: msg,
      summary: msg,
    };
  }

  const dateCheck = validateAsOfDate(asOfDate, { allowEmpty: true });
  if (!dateCheck.ok) {
    return {
      ok: false,
      canonicalUri: isCanonicalUri(cleanCitation) ? cleanCitation : "",
      statusVi: "Lỗi ngày tra cứu",
      validRangeText: "",
      officialUrl: "",
      notes: dateCheck.message,
      summary: dateCheck.message,
    };
  }
  const dateStr = dateCheck.value;

  let citedDocNumber = "";
  let citedArticle = "";
  let claimText = cleanCitation;
  const uriExistenceOnly = isCanonicalUri(cleanCitation);

  if (uriExistenceOnly) {
    const artRes = await callDosLawApi({
      baseUrl,
      apiKey,
      method: "GET",
      path: "/article",
      query: {
        node_uri: cleanCitation,
        ...(dateStr ? { as_of_date: dateStr } : {}),
      },
      fetchImpl,
    });
    if (!artRes.ok) {
      if (artRes.status === 404) {
        const notFoundMsg = `Không tìm thấy căn cứ cho Canonical URI: ${cleanCitation}`;
        return {
          ok: true,
          verdict: "not_found",
          citationExists: false,
          effectiveOnDate: null,
          canonicalUri: cleanCitation,
          docNumber: "",
          statusVi: "Không tìm thấy căn cứ",
          validRangeText: "",
          officialUrl: "",
          notes: notFoundMsg,
          summary: notFoundMsg,
        };
      }
      return {
        ok: false,
        status: artRes.status,
        canonicalUri: cleanCitation,
        statusVi: `Lỗi HTTP ${artRes.status || "kết nối"}`,
        validRangeText: "",
        officialUrl: "",
        notes: artRes.message,
        summary: artRes.message,
      };
    }
    const artEv = Array.isArray(artRes.data?.evidence_pack?.evidence)
      ? artRes.data.evidence_pack.evidence
      : [];
    if (artEv.length === 0 || !artEv[0]?.doc_number) {
      const notFoundMsg = `Không tìm thấy căn cứ cho Canonical URI: ${cleanCitation}`;
      return {
        ok: true,
        verdict: "not_found",
        citationExists: false,
        effectiveOnDate: null,
        canonicalUri: cleanCitation,
        docNumber: "",
        statusVi: "Không tìm thấy căn cứ",
        validRangeText: "",
        officialUrl: "",
        notes: notFoundMsg,
        summary: notFoundMsg,
      };
    }
    citedDocNumber = artEv[0].doc_number;
    claimText = artEv[0].excerpt || cleanCitation;
  } else {
    const parsed = parseCitationString(cleanCitation);
    citedDocNumber = parsed.citedDocNumber;
    citedArticle = parsed.citedArticle;
    claimText = parsed.claimText;
  }

  const built = buildVerifyCitationPayload({
    claimText,
    citedDocNumber,
    citedArticle,
    asOfDate: dateStr,
  });
  if (!built.ok) {
    return {
      ok: false,
      canonicalUri: "",
      statusVi: "Lỗi đầu vào",
      validRangeText: "",
      officialUrl: "",
      notes: built.message,
      summary: built.message,
    };
  }

  const verifyRes = await callDosLawApi({
    baseUrl,
    apiKey,
    method: "POST",
    path: "/citations/verify",
    body: built.payload,
    fetchImpl,
  });
  if (!verifyRes.ok) {
    return {
      ok: false,
      status: verifyRes.status,
      canonicalUri: "",
      statusVi: `Lỗi HTTP ${verifyRes.status || "kết nối"}`,
      validRangeText: "",
      officialUrl: "",
      notes: verifyRes.message,
      summary: verifyRes.message,
    };
  }

  return formatVerifyCitationResponse(
    verifyRes.data,
    uriExistenceOnly ? cleanCitation : "",
    citedDocNumber,
    uriExistenceOnly
  );
}

/**
 * Normalizes batch mode keywords from Vietnamese or English table cells.
 * Avoids loose substring matching (e.g. "kiem tra" stays default effectiveness check).
 */
export function normalizeBatchMode(rawMode) {
  const normalized = String(rawMode ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[\s-]+/g, "_");

  if (
    !normalized ||
    normalized === "hieu_luc" ||
    normalized === "kiem_tra_hieu_luc" ||
    normalized === "effectiveness" ||
    normalized === "effect"
  ) {
    return "kiem_tra_hieu_luc";
  }
  if (
    normalized === "xac_minh" ||
    normalized === "xac_minh_trich_dan" ||
    normalized === "verify" ||
    normalized === "verify_citation"
  ) {
    return "xac_minh_trich_dan";
  }
  if (
    normalized === "tra_cuu" ||
    normalized === "tra_cuu_luat" ||
    normalized === "search"
  ) {
    return "tra_cuu";
  }
  return null;
}

/**
 * Normalizes spreadsheet headers (lowercase, ASCII, collapsed spaces) and resolves
 * input/output column positions safely without overwriting user note/status columns.
 */
export function normalizeHeader(text) {
  return String(text ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/\s+/g, " ");
}

function findColumnIndexFromPool(headers, pool, aliases, exactOnly = false) {
  for (const alias of aliases) {
    for (const i of pool) {
      const norm = normalizeHeader(headers[i]);
      if (norm && norm === alias) {
        return i;
      }
    }
  }
  if (exactOnly) {
    return -1;
  }
  for (const alias of aliases) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const wordRe = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`);
    for (const i of pool) {
      const norm = normalizeHeader(headers[i]);
      if (norm && wordRe.test(norm)) {
        return i;
      }
    }
  }
  return -1;
}

export function resolveBatchColumns(initialHeaders) {
  const headers = [...initialHeaders];
  const reservedOutputAliases = [
    "canonical uri",
    "canonical uri (chuan hoa)",
    "node_uri",
    "trang thai hieu luc",
    "trang thai hieu luc (ket qua)",
    "khoang hieu luc (valid_range)",
    "khoang hieu luc (ket qua)",
    "khoang hieu luc",
    "valid_range",
    "nguon chinh thuc (official_url)",
    "nguon chinh thuc (ket qua)",
    "nguon chinh thuc",
    "official_url",
    "ghi chu / canh bao",
    "ghi chu / canh bao (ket qua)",
  ];
  const isReservedOutput = (h) => reservedOutputAliases.includes(normalizeHeader(h));

  const nonOutputIndices = [];
  for (let i = 0; i < headers.length; i += 1) {
    if (!isReservedOutput(headers[i])) {
      nonOutputIndices.push(i);
    }
  }

  let inputCol = findColumnIndexFromPool(headers, nonOutputIndices, [
    "trich dan / uri",
    "trich dan",
    "citation",
    "van ban",
    "truy van",
    "query",
    "uri",
  ]);
  if (inputCol < 0) {
    inputCol = 0;
  }

  const optionalPool = nonOutputIndices.filter((i) => i !== inputCol);
  const modeCol = findColumnIndexFromPool(headers, optionalPool, [
    "che do",
    "hanh dong",
    "mode",
    "action",
  ]);
  const dateCol = findColumnIndexFromPool(headers, optionalPool, [
    "ngay tra cuu",
    "moc ngay",
    "as_of_date",
    "as of date",
  ]);
  const domainCol = findColumnIndexFromPool(headers, optionalPool, [
    "linh vuc",
    "domains",
    "domain",
  ]);

  const inputColsSet = new Set([inputCol]);
  if (modeCol >= 0) inputColsSet.add(modeCol);
  if (dateCol >= 0) inputColsSet.add(dateCol);
  if (domainCol >= 0) inputColsSet.add(domainCol);

  const outputSpec = [
    {
      name: "Canonical URI",
      fallbackName: "Canonical URI (Chuẩn hóa)",
      aliases: ["canonical uri (chuan hoa)", "canonical uri", "node_uri"],
    },
    {
      name: "Trạng thái hiệu lực",
      fallbackName: "Trạng thái hiệu lực (Kết quả)",
      aliases: ["trang thai hieu luc (ket qua)", "trang thai hieu luc"],
    },
    {
      name: "Khoảng hiệu lực (valid_range)",
      fallbackName: "Khoảng hiệu lực (Kết quả)",
      aliases: ["khoang hieu luc (valid_range)", "khoang hieu luc (ket qua)", "khoang hieu luc", "valid_range"],
    },
    {
      name: "Nguồn chính thức (official_url)",
      fallbackName: "Nguồn chính thức (Kết quả)",
      aliases: ["nguon chinh thuc (official_url)", "nguon chinh thuc (ket qua)", "nguon chinh thuc", "official_url"],
    },
    {
      name: "Ghi chú / Cảnh báo",
      fallbackName: "Ghi chú / Cảnh báo (Kết quả)",
      aliases: ["ghi chu / canh bao (ket qua)", "ghi chu / canh bao"],
    },
  ];

  const outputPool = [];
  for (let i = 0; i < headers.length; i += 1) {
    if (!inputColsSet.has(i)) {
      outputPool.push(i);
    }
  }

  const outputColIndices = [];
  for (const colDef of outputSpec) {
    let idx = findColumnIndexFromPool(headers, outputPool, colDef.aliases, true);
    if (idx < 0) {
      idx = headers.length;
      const collidesWithInput = Array.from(inputColsSet).some(
        (k) => normalizeHeader(headers[k]) === normalizeHeader(colDef.name)
      );
      const headerLabel = collidesWithInput ? colDef.fallbackName : colDef.name;
      headers.push(headerLabel);
    }
    outputColIndices.push(idx);
  }

  return {
    effectiveInputCol: inputCol,
    modeCol,
    dateCol,
    domainCol,
    outputColIndices,
    headers,
  };
}

/**
 * Formats pre-fetched REST v1 payloads passed from Power Automate HTTP actions
 * (where Power Automate holds the API key via Secure Inputs and the script performs zero fetch() calls).
 */
export function formatPreFetchedBatchRows(preFetchedItems, expectedRowCount = null) {
  if (!Array.isArray(preFetchedItems)) {
    throw new Error("Tham số preFetchedJson phải là một mảng JSON ([...]) khớp từng dòng của bảng.");
  }
  if (expectedRowCount !== null && preFetchedItems.length !== expectedRowCount) {
    throw new Error(
      `Số phần tử trong preFetchedJson (${preFetchedItems.length}) không khớp số dòng trong bảng (${expectedRowCount}).`
    );
  }
  return preFetchedItems.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item) || Object.keys(item).length === 0) {
      return {
        ok: true,
        skipped: true,
        canonicalUri: "",
        statusVi: "",
        validRangeText: "",
        officialUrl: "",
        notes: "",
      };
    }
    const hasHttpStatus = typeof item.statusCode === "number" && Number.isFinite(item.statusCode);
    const wrappedBody =
      hasHttpStatus && item.body && typeof item.body === "object" && !Array.isArray(item.body)
        ? item.body
        : null;
    const rawHeaders =
      item.headers && typeof item.headers === "object" && !Array.isArray(item.headers)
        ? item.headers
        : null;
    const payload = wrappedBody || item;
    const rowDegraded = isDegradedOrNoStoreResponse(payload, rawHeaders);
    const requestedRegime = String(
      item.requestedRegime ?? item.requested_regime ?? payload.requestedRegime ?? ""
    ).trim();

    let formatted;
    if (hasHttpStatus && item.statusCode >= 400) {
      const errObj = payload.error && typeof payload.error === "object" ? payload.error : {};
      const errCode = errObj.code ? String(errObj.code) : "";
      const errMsg = sanitizeSecrets(
        String(errObj.message ?? payload.message ?? (typeof payload.error === "string" ? payload.error : ""))
      );
      formatted = {
        ok: false,
        canonicalUri: "",
        statusVi: `Lỗi HTTP ${item.statusCode}${errCode ? ` (${errCode})` : ""}`,
        validRangeText: "",
        officialUrl: "",
        notes: errMsg || `Power Automate HTTP trả về mã lỗi ${item.statusCode}.`,
      };
    } else if (
      payload.error !== undefined &&
      payload.error !== null &&
      payload.error !== false &&
      payload.error !== ""
    ) {
      if (typeof payload.error === "object") {
        const errCode = payload.error.code ? String(payload.error.code) : "";
        const errMsg = sanitizeSecrets(payload.error.message ? String(payload.error.message) : "");
        formatted = {
          ok: false,
          canonicalUri: "",
          statusVi: errCode ? `Lỗi API (${errCode})` : "Lỗi API",
          validRangeText: "",
          officialUrl: "",
          notes: errMsg || "Lỗi phản hồi từ API DOS.",
        };
      } else {
        formatted = {
          ok: false,
          canonicalUri: "",
          statusVi: "Lỗi API",
          validRangeText: "",
          officialUrl: "",
          notes: sanitizeSecrets(String(payload.error)),
        };
      }
    } else if ("hs_code" in payload && typeof payload.landed_cost_vnd === "number") {
      const regimeOut = String(payload.regime ?? "MFN");
      const coFormOut = String(payload.co_form ?? "");
      const totalTax = Number(payload.total_tax_vnd ?? 0);
      const landed = Number(payload.landed_cost_vnd);
      formatted = {
        ok: true,
        canonicalUri: String(payload.source_doc_uri ?? payload.hs_code ?? ""),
        statusVi: `${regimeOut} | Tổng thuế: ${totalTax} VND`,
        validRangeText: String(payload.as_of ?? ""),
        officialUrl: "",
        notes:
          `Landed Cost: ${landed} VND${coFormOut ? ` | C/O: ${coFormOut}` : ""}` +
          (payload.notes ? ` | ${String(payload.notes)}` : ""),
      };
    } else if ("code" in payload && Array.isArray(payload.rates)) {
      const hsSummary = summarizeHsTariffRegime(payload, requestedRegime);
      formatted = {
        ok: true,
        canonicalUri: String(payload.source_doc_uri ?? payload.code ?? ""),
        statusVi: hsSummary.comparison,
        validRangeText: formatValidRange(payload.valid_range),
        officialUrl: sanitizeOfficialGovDownloadUrl(String(payload.source_url ?? "")) || "",
        notes:
          `${String(payload.description_vi ?? "")} | ${payload.rates.length} biểu thuế` +
          (hsSummary.selectedCoForm ? ` | C/O: ${hsSummary.selectedCoForm}` : ""),
      };
    } else if ("procedure_code" in payload) {
      const driftAudit = auditProcedureLegalBasisDrift(payload);
      const statusVi = driftAudit.hasDriftAlert
        ? `CẢNH BÁO BIẾN ĐỘNG (${driftAudit.driftCount} căn cứ)`
        : "Ổn định (Không có drift)";
      formatted = {
        ok: true,
        canonicalUri: String(payload.procedure_code ?? ""),
        statusVi,
        validRangeText: String(payload.as_of_date ?? ""),
        officialUrl: driftAudit.verifiedSourceUrl,
        notes: driftAudit.hasDriftAlert
          ? `${String(payload.name ?? "")} | Drift: ${driftAudit.driftDetails}`
          : String(payload.name ?? ""),
      };
    } else if ("effectiveness_status" in payload) {
      formatted = formatEffectivenessResponse(payload, {
        docNumber: String(payload.doc_number ?? ""),
        officialUrl: String(payload.official_url ?? ""),
        hasSilver: Boolean(payload.has_silver ?? payload.quality_tier === "silver"),
        asOfDate: String(payload.as_of_date ?? ""),
      });
    } else if ("verdict" in payload) {
      formatted = formatVerifyCitationResponse(payload);
    } else if ("evidence" in payload) {
      formatted = formatSearchEvidencePack(payload);
    } else {
      formatted = {
        ok: Boolean(payload.ok ?? true),
        canonicalUri: String(payload.canonicalUri ?? payload.node_uri ?? payload.uri ?? ""),
        statusVi: String(payload.statusVi ?? payload.status ?? ""),
        validRangeText: String(payload.validRangeText ?? formatValidRange(payload.valid_range)),
        officialUrl: String(payload.officialUrl ?? payload.official_url ?? ""),
        notes: sanitizeSecrets(String(payload.notes ?? payload.message ?? "")),
      };
    }

    if (formatted.ok && rowDegraded && !String(formatted.notes || "").includes(DEGRADED_RESPONSE_WARNING)) {
      formatted = {
        ...formatted,
        notes: formatted.notes
          ? `${formatted.notes} | ${DEGRADED_RESPONSE_WARNING}`
          : DEGRADED_RESPONSE_WARNING,
      };
    }

    return {
      ok: Boolean(formatted.ok),
      canonicalUri: escapeSpreadsheetFormula(formatted.canonicalUri || ""),
      statusVi: escapeSpreadsheetFormula(formatted.statusVi || ""),
      validRangeText: escapeSpreadsheetFormula(formatted.validRangeText || ""),
      officialUrl: escapeSpreadsheetFormula(formatted.officialUrl || ""),
      notes: escapeSpreadsheetFormula(sanitizeSecrets(formatted.notes || "")),
    };
  });
}

/**
 * Executes batch checks over structured rows and returns formula-safe Vietnamese cell values.
 */
export async function runBatchRows(
  rows,
  { apiKey, defaultAsOfDate = "", baseUrl = DEFAULT_BASE_URL, fetchImpl = globalThis.fetch }
) {
  const results = [];
  for (const row of rows) {
    const input = String(row?.input ?? "").trim();
    if (!input) {
      results.push({
        canonicalUri: "",
        statusVi: "",
        validRangeText: "",
        officialUrl: "",
        notes: "",
        ok: true,
        skipped: true,
      });
      continue;
    }

    const mode = normalizeBatchMode(row?.mode);
    const asOfDate = String(row?.asOfDate ?? "").trim() || defaultAsOfDate;

    let res;
    if (mode === null) {
      res = {
        ok: false,
        canonicalUri: "",
        statusVi: "Lỗi chế độ",
        validRangeText: "",
        officialUrl: "",
        notes: `Chế độ không hợp lệ ("${String(row?.mode ?? "").trim()}"). Chỉ hỗ trợ: hieu_luc, xac_minh, tra_cuu.`,
      };
    } else if (mode === "tra_cuu") {
      res = await traCuuLuat({
        query: input,
        domains: row?.domains || "",
        limit: row?.limit || 3,
        asOfDate,
        apiKey,
        baseUrl,
        fetchImpl,
      });
    } else if (mode === "xac_minh_trich_dan") {
      res = await xacMinhTrichDan({
        citation: input,
        asOfDate,
        apiKey,
        baseUrl,
        fetchImpl,
      });
    } else {
      res = await kiemTraHieuLuc({
        uriOrCitation: input,
        asOfDate,
        apiKey,
        baseUrl,
        fetchImpl,
      });
    }

    results.push({
      ok: Boolean(res.ok),
      status: res.status,
      skipped: false,
      canonicalUri: escapeSpreadsheetFormula(res.canonicalUri || ""),
      statusVi: escapeSpreadsheetFormula(res.statusVi || ""),
      validRangeText: escapeSpreadsheetFormula(res.validRangeText || ""),
      officialUrl: escapeSpreadsheetFormula(res.officialUrl || ""),
      notes: escapeSpreadsheetFormula(res.notes || ""),
    });

    if (!res.ok && (res.status === 401 || res.status === 402 || res.status === 429)) {
      break;
    }
  }
  return results;
}

function mapTemplateEffectivenessStatusVi(status) {
  if (status === "valid") {
    return "Còn hiệu lực";
  }
  return mapEffectivenessStatusVi(status);
}

/**
 * Batch-searches Vietnamese official `.gov.vn` templates and curated `.docx` contracts
 * via `GET /v1/law/templates` with strict URL sanitization and formula-injection escaping.
 */
export async function lookupTemplatesBatch(
  rows,
  { apiKey, defaultAsOfDate = "", baseUrl = DEFAULT_BASE_URL, fetchImpl = globalThis.fetch } = {}
) {
  const results = [];
  const rowList = Array.isArray(rows) ? rows : [];

  for (const row of rowList) {
    const query = String(row?.query ?? row?.input ?? "").trim().slice(0, 200);
    const domain = String(row?.domain ?? "").trim().slice(0, 160);
    const rawSourceType = String(row?.sourceType ?? row?.source_type ?? "").trim().toLowerCase();
    const sourceType = rawSourceType || "all";

    if (!query && !domain && !rawSourceType) {
      results.push({
        ok: true,
        skipped: true,
        templateId: "",
        title: "",
        formCode: "",
        sourceType: "",
        statusVi: "",
        downloadUrl: "",
        notes: "",
        summary: "",
        items: [],
      });
      continue;
    }

    if (!TEMPLATE_SOURCE_FILTERS.includes(sourceType)) {
      const errMsg =
        `Tham số source_type không hợp lệ ("${rawSourceType}"). ` +
        `Chỉ chấp nhận: ${TEMPLATE_SOURCE_FILTERS.join(", ")}.`;
      results.push({
        ok: false,
        skipped: false,
        templateId: "",
        title: "",
        formCode: "",
        sourceType: "",
        statusVi: "Lỗi đầu vào",
        downloadUrl: "",
        notes: escapeSpreadsheetFormula(errMsg),
        summary: escapeSpreadsheetFormula(errMsg),
        items: [],
      });
      continue;
    }

    const rawDate = String(row?.asOfDate ?? row?.as_of_date ?? "").trim() || defaultAsOfDate;
    const dateCheck = validateAsOfDate(rawDate, { allowEmpty: true });
    if (!dateCheck.ok) {
      results.push({
        ok: false,
        skipped: false,
        templateId: "",
        title: "",
        formCode: "",
        sourceType: "",
        statusVi: "Lỗi ngày tra cứu",
        downloadUrl: "",
        notes: escapeSpreadsheetFormula(dateCheck.message),
        summary: escapeSpreadsheetFormula(dateCheck.message),
        items: [],
      });
      continue;
    }

    const parsedLimit = Number.parseInt(String(row?.limit ?? ""), 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 100) : 10;

    const queryParams = {
      source_type: sourceType,
      limit,
    };
    if (query) queryParams.q = query;
    if (domain) queryParams.domain = domain;
    if (dateCheck.value) queryParams.as_of_date = dateCheck.value;

    const apiRes = await callDosLawApi({
      baseUrl,
      apiKey,
      method: "GET",
      path: "/templates",
      query: queryParams,
      fetchImpl,
    });
    if (!apiRes.ok) {
      const safeErr = escapeSpreadsheetFormula(sanitizeSecrets(apiRes.message, [apiKey]));
      results.push({
        ok: false,
        status: apiRes.status,
        skipped: false,
        templateId: "",
        title: "",
        formCode: "",
        sourceType: "",
        statusVi: escapeSpreadsheetFormula(`Lỗi HTTP ${apiRes.status || "kết nối"}`),
        downloadUrl: "",
        notes: safeErr,
        summary: safeErr,
        items: [],
      });
      if (apiRes.status === 401 || apiRes.status === 402 || apiRes.status === 429) {
        break;
      }
      continue;
    }

    const rawItems = Array.isArray(apiRes.data?.items) ? apiRes.data.items : [];
    const safeItems = rawItems.map((item) => {
      const rec = item && typeof item === "object" ? item : {};
      const itemSource = String(rec.source_type ?? "");
      let verifiedUrl = "";
      if (itemSource === "curated_contract") {
        verifiedUrl = resolveDocxDownloadUrl(rec.docx_download_path, baseUrl);
      }
      if (!verifiedUrl) {
        verifiedUrl =
          sanitizeOfficialGovDownloadUrl(rec.download_url) ||
          sanitizeOfficialGovDownloadUrl(rec.source_url) ||
          "";
      }
      return {
        id: escapeSpreadsheetFormula(String(rec.id ?? "")),
        title: escapeSpreadsheetFormula(String(rec.title ?? "")),
        formCode: escapeSpreadsheetFormula(String(rec.form_code ?? "")),
        sourceType: escapeSpreadsheetFormula(itemSource),
        effectivenessStatus: escapeSpreadsheetFormula(String(rec.effectiveness_status ?? "")),
        statusVi: escapeSpreadsheetFormula(
          mapTemplateEffectivenessStatusVi(String(rec.effectiveness_status ?? ""))
        ),
        downloadUrl: escapeSpreadsheetFormula(verifiedUrl),
      };
    });

    if (safeItems.length === 0) {
      const emptyMsg = "Không tìm thấy biểu mẫu pháp lý phù hợp.";
      results.push({
        ok: true,
        status: apiRes.status,
        skipped: false,
        templateId: "",
        title: "",
        formCode: "",
        sourceType: "",
        statusVi: "Không tìm thấy",
        downloadUrl: "",
        notes: emptyMsg,
        summary: emptyMsg,
        items: [],
      });
      continue;
    }

    const top = safeItems[0];
    const notesParts = [top.title];
    if (top.formCode) notesParts.push(`Mã: ${top.formCode}`);
    if (safeItems.length > 1) notesParts.push(`Tổng ${safeItems.length} biểu mẫu`);
    const summaryText = safeItems
      .slice(0, 5)
      .map(
        (it, idx) =>
          `[${idx + 1}] ${it.id} — ${it.title} (${it.sourceType} | ${it.statusVi})` +
          (it.downloadUrl ? ` | ${it.downloadUrl}` : "")
      )
      .join("\n");

    results.push({
      ok: true,
      status: apiRes.status,
      skipped: false,
      templateId: top.id,
      title: top.title,
      formCode: top.formCode,
      sourceType: top.sourceType,
      statusVi: top.statusVi,
      downloadUrl: top.downloadUrl,
      notes: escapeSpreadsheetFormula(sanitizeSecrets(notesParts.filter(Boolean).join(" | "), [apiKey])),
      summary: escapeSpreadsheetFormula(sanitizeSecrets(summaryText, [apiKey])),
      items: safeItems,
    });
  }

  return results;
}

/**
 * Batch-fetches curated contract `.docx` metadata via `GET /v1/law/templates/{id}`
 * enforcing strict `curated:<slug>` validation, pinned `.docx` download path validation,
 * redirect blocking, secret redaction, and spreadsheet formula-injection neutralization.
 */
export async function lookupCuratedContractBatch(
  rows,
  { apiKey, defaultAsOfDate = "", baseUrl = DEFAULT_BASE_URL, fetchImpl = globalThis.fetch } = {}
) {
  const results = [];
  const rowList = Array.isArray(rows) ? rows : [];

  for (const row of rowList) {
    const rawId =
      typeof row === "string"
        ? row
        : String(row?.curatedId ?? row?.id ?? row?.input ?? "");
    const cleanId = rawId.trim();
    if (!cleanId) {
      results.push({
        ok: true,
        skipped: true,
        curatedId: "",
        title: "",
        language: "",
        statusVi: "",
        placeholdersSummary: "",
        complianceNotes: "",
        docxDownloadUrl: "",
        notes: "",
        summary: "",
      });
      continue;
    }

    if (!isValidCuratedTemplateId(cleanId)) {
      const errMsg =
        `ID hợp đồng mẫu không hợp lệ ("${cleanId}"). ` +
        `Phải có dạng curated:<slug> chữ thường gạch nối (độ dài 9..128).`;
      results.push({
        ok: false,
        skipped: false,
        curatedId: escapeSpreadsheetFormula(cleanId),
        title: "",
        language: "",
        statusVi: "Lỗi đầu vào",
        placeholdersSummary: "",
        complianceNotes: "",
        docxDownloadUrl: "",
        notes: escapeSpreadsheetFormula(errMsg),
        summary: escapeSpreadsheetFormula(errMsg),
      });
      continue;
    }

    const rawDate =
      typeof row === "object" && row !== null
        ? String(row.asOfDate ?? row.as_of_date ?? "").trim() || defaultAsOfDate
        : defaultAsOfDate;
    const dateCheck = validateAsOfDate(rawDate, { allowEmpty: true });
    if (!dateCheck.ok) {
      results.push({
        ok: false,
        skipped: false,
        curatedId: escapeSpreadsheetFormula(cleanId),
        title: "",
        language: "",
        statusVi: "Lỗi ngày tra cứu",
        placeholdersSummary: "",
        complianceNotes: "",
        docxDownloadUrl: "",
        notes: escapeSpreadsheetFormula(dateCheck.message),
        summary: escapeSpreadsheetFormula(dateCheck.message),
      });
      continue;
    }

    const apiRes = await callDosLawApi({
      baseUrl,
      apiKey,
      method: "GET",
      path: `/templates/${encodeURIComponent(cleanId)}`,
      query: dateCheck.value ? { as_of_date: dateCheck.value } : undefined,
      fetchImpl,
    });
    if (!apiRes.ok) {
      const safeErr = escapeSpreadsheetFormula(sanitizeSecrets(apiRes.message, [apiKey]));
      results.push({
        ok: false,
        status: apiRes.status,
        skipped: false,
        curatedId: escapeSpreadsheetFormula(cleanId),
        title: "",
        language: "",
        statusVi: escapeSpreadsheetFormula(`Lỗi HTTP ${apiRes.status || "kết nối"}`),
        placeholdersSummary: "",
        complianceNotes: "",
        docxDownloadUrl: "",
        notes: safeErr,
        summary: safeErr,
      });
      if (apiRes.status === 401 || apiRes.status === 402 || apiRes.status === 429) {
        break;
      }
      continue;
    }

    const detail = apiRes.data || {};
    const resolvedId = String(detail.id ?? cleanId);
    const title = String(detail.title ?? "");
    const language = String(detail.language ?? "vi");
    const statusVi = mapTemplateEffectivenessStatusVi(String(detail.effectiveness_status ?? ""));
    const placeholders = Array.isArray(detail.placeholders)
      ? detail.placeholders.map((p) => String(p ?? "").trim()).filter(Boolean)
      : [];
    const placeholdersSummary =
      placeholders.length > 0
        ? `${placeholders.length} biến: ${placeholders.slice(0, 15).join(", ")}${
            placeholders.length > 15 ? ", ..." : ""
          }`
        : "Không có biến cần điền";
    const complianceList = Array.isArray(detail.compliance_notes)
      ? detail.compliance_notes.map((n) => String(n ?? "").trim()).filter(Boolean)
      : [];
    const complianceNotes =
      complianceList.length > 0 ? complianceList.join(" | ") : "Không có lưu ý bổ sung";
    const docxDownloadUrl = resolveDocxDownloadUrl(detail.docx_download_path, baseUrl);

    const summaryParts = [
      `${title || resolvedId} (${language})`,
      `Hiệu lực: ${statusVi}`,
      `Biến: ${placeholdersSummary}`,
    ];
    if (docxDownloadUrl) summaryParts.push(`DOCX: ${docxDownloadUrl}`);
    if (complianceList.length > 0) summaryParts.push(`Lưu ý: ${complianceNotes}`);

    const notesParts = [`Ngôn ngữ: ${language}`, placeholdersSummary];
    if (complianceList.length > 0) notesParts.push(`Lưu ý: ${complianceNotes}`);

    results.push({
      ok: true,
      status: apiRes.status,
      skipped: false,
      curatedId: escapeSpreadsheetFormula(resolvedId),
      title: escapeSpreadsheetFormula(title),
      language: escapeSpreadsheetFormula(language),
      statusVi: escapeSpreadsheetFormula(statusVi),
      placeholdersSummary: escapeSpreadsheetFormula(sanitizeSecrets(placeholdersSummary, [apiKey])),
      complianceNotes: escapeSpreadsheetFormula(sanitizeSecrets(complianceNotes, [apiKey])),
      docxDownloadUrl: escapeSpreadsheetFormula(docxDownloadUrl),
      notes: escapeSpreadsheetFormula(sanitizeSecrets(notesParts.join(" | "), [apiKey])),
      summary: escapeSpreadsheetFormula(sanitizeSecrets(summaryParts.join(" | "), [apiKey])),
    });
  }

  return results;
}

/**
 * Strictly validates and normalizes a Vietnam HS code (2, 4, 6, or 8 digits; allows dots/spaces).
 * Rejects letters, path traversal characters, formula prefixes, or truncated leading-zero codes.
 */
export function normalizeHsCodeInput(rawCode) {
  const cleaned = String(rawCode ?? "").trim();
  if (!cleaned) {
    return {
      ok: false,
      message:
        'Thiếu mã HS: Vui lòng nhập mã HS gồm 2, 4, 6 hoặc 8 chữ số (vd: "09012110" hoặc "0901.21.10").',
    };
  }
  if (!/^[0-9.\s]+$/.test(cleaned)) {
    return {
      ok: false,
      message:
        'Mã HS không hợp lệ: Chỉ chấp nhận chữ số, dấu chấm hoặc khoảng trắng (vd: "0901.21.10").',
    };
  }
  if (!HS_CODE_GROUPED_RE.test(cleaned)) {
    return {
      ok: false,
      message:
        'Mã HS không hợp lệ: Định dạng nhóm chữ số sai (vd: "09", "0901", "0901.21", "0901.21.10"). Lưu ý định dạng ô là Text để tránh mất số 0 ở đầu hoặc chuyển thành số thập phân.',
    };
  }
  const digits = cleaned.replace(/[.\s]+/g, "");
  if (!HS_CODE_DIGITS_RE.test(digits)) {
    return {
      ok: false,
      message:
        'Mã HS không hợp lệ: Phải gồm đúng 2, 4, 6 hoặc 8 chữ số (vd: "09012110"). Lưu ý định dạng ô là Text để giữ số 0 ở đầu.',
    };
  }
  return { ok: true, value: digits };
}

function parseStrictSpreadsheetNumber(rawValue, label) {
  if (typeof rawValue === "number") {
    if (!Number.isFinite(rawValue)) {
      return { ok: false, message: `${label} không hợp lệ: phải là số hữu hạn.` };
    }
    return { ok: true, value: rawValue };
  }
  const text = String(rawValue ?? "").trim();
  if (!text) {
    return { ok: false, message: `Thiếu ${label}.` };
  }
  if (text.includes(",") || /^\d{1,3}(?:\.\d{3})+$/.test(text)) {
    return {
      ok: false,
      message: `${label} chứa dấu phân cách hàng nghìn mơ hồ ("${text}"). Vui lòng định dạng ô là Number hoặc nhập số không có dấu phân cách (vd: 10000 hoặc 25500).`,
    };
  }
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(text)) {
    return { ok: false, message: `${label} không hợp lệ ("${text}").` };
  }
  const n = Number(text);
  if (!Number.isFinite(n)) {
    return { ok: false, message: `${label} không hợp lệ ("${text}").` };
  }
  return { ok: true, value: n };
}

/**
 * Validates and builds a POST /v1/law/hs-codes/calculate request payload.
 * Strictly requires exchange_rate_vnd > 0 whenever currency is "USD".
 */
export function buildHsTariffCalculatePayload({
  hsCode,
  cifValue,
  currency = "",
  exchangeRateVnd = "",
  regime = "MFN",
  asOf = "",
  sctRatePct = "",
  vatRatePct = "",
} = {}) {
  const hsCheck = normalizeHsCodeInput(hsCode);
  if (!hsCheck.ok) {
    return hsCheck;
  }

  const cifParsed = parseStrictSpreadsheetNumber(cifValue, "Trị giá CIF (cif_value)");
  if (!cifParsed.ok) {
    return cifParsed;
  }
  const parsedCif = cifParsed.value;
  if (!Number.isFinite(parsedCif) || parsedCif <= 0 || parsedCif > 1_000_000_000_000_000) {
    return {
      ok: false,
      message: "Trị giá CIF (cif_value) không hợp lệ: Phải là số dương (> 0 và <= 1e15).",
    };
  }

  const rawCurrency = String(currency ?? "").trim().toUpperCase();
  const rawRate = typeof exchangeRateVnd === "number" ? exchangeRateVnd : String(exchangeRateVnd ?? "").trim();
  if (!rawCurrency && rawRate !== "") {
    return {
      ok: false,
      message:
        'Thiếu tiền tệ (currency) trong khi có nhập tỷ giá quy đổi. Vui lòng ghi rõ "USD" hoặc "VND".',
    };
  }
  const cleanCurrency = rawCurrency || "VND";
  if (!HS_TARIFF_CURRENCIES.includes(cleanCurrency)) {
    return {
      ok: false,
      message: `Tiền tệ (currency) không hợp lệ ("${cleanCurrency}"). Chỉ chấp nhận: VND, USD.`,
    };
  }
  let parsedRate = null;
  if (cleanCurrency === "USD") {
    if (rawRate === "") {
      return {
        ok: false,
        message:
          'Thiếu hoặc sai tỷ giá quy đổi (exchange_rate_vnd): Khi currency="USD", bắt buộc truyền exchange_rate_vnd > 0 (vd: 25500).',
      };
    }
    const rateParsed = parseStrictSpreadsheetNumber(rawRate, "Tỷ giá quy đổi (exchange_rate_vnd)");
    if (!rateParsed.ok) {
      return rateParsed;
    }
    parsedRate = rateParsed.value;
    if (!Number.isFinite(parsedRate) || parsedRate <= 0 || parsedRate > 1_000_000_000) {
      return {
        ok: false,
        message:
          'Thiếu hoặc sai tỷ giá quy đổi (exchange_rate_vnd): Khi currency="USD", bắt buộc truyền exchange_rate_vnd > 0 (vd: 25500).',
      };
    }
  } else if (rawRate !== "") {
    const rateParsed = parseStrictSpreadsheetNumber(rawRate, "Tỷ giá quy đổi (exchange_rate_vnd)");
    if (!rateParsed.ok) {
      return rateParsed;
    }
    parsedRate = rateParsed.value;
    if (!Number.isFinite(parsedRate) || parsedRate <= 0 || parsedRate > 1_000_000_000) {
      return {
        ok: false,
        message: "Tỷ giá quy đổi (exchange_rate_vnd) phải là số dương (> 0).",
      };
    }
  }

  const cleanRegime = String(regime ?? "").trim().toUpperCase() || "MFN";
  if (!HS_TARIFF_REGIMES.includes(cleanRegime)) {
    return {
      ok: false,
      message: `Biểu thuế (regime) không hợp lệ ("${cleanRegime}"). Chỉ chấp nhận 21 biểu thuế chuẩn (MFN, EVFTA, ATIGA, CPTPP, ...).`,
    };
  }

  const dateCheck = validateAsOfDate(asOf, { allowEmpty: true });
  if (!dateCheck.ok) {
    return dateCheck;
  }

  const payload = {
    hs_code: hsCheck.value,
    cif_value: parsedCif,
    currency: cleanCurrency,
    regime: cleanRegime,
  };
  if (parsedRate !== null) {
    payload.exchange_rate_vnd = parsedRate;
  }
  if (dateCheck.value) {
    payload.as_of = dateCheck.value;
  }

  const rawSct = String(sctRatePct ?? "").trim();
  if (rawSct !== "") {
    const parsedSct = Number(rawSct);
    if (!Number.isFinite(parsedSct) || parsedSct < 0 || parsedSct > 500) {
      return {
        ok: false,
        message: "Thuế suất TTĐB (sct_rate_pct) phải nằm trong khoảng 0..500.",
      };
    }
    payload.sct_rate_pct = parsedSct;
  }

  const rawVat = String(vatRatePct ?? "").trim();
  if (rawVat !== "") {
    const parsedVat = Number(rawVat);
    if (!Number.isFinite(parsedVat) || parsedVat < 0 || parsedVat > 100) {
      return {
        ok: false,
        message: "Thuế suất GTGT (vat_rate_pct) phải nằm trong khoảng 0..100.",
      };
    }
    payload.vat_rate_pct = parsedVat;
  }

  return { ok: true, payload };
}

/**
 * Searches Vietnam HS nomenclature & MFN/FTA tariff highlights via GET /v1/law/hs-codes.
 * Not legal advice, not tax advice, and not professional advice.
 */
export async function traCuuMaHs({
  query = "",
  chapter = "",
  level = "",
  regime = "",
  asOf = "",
  limit = 10,
  apiKey,
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
} = {}) {
  const cleanQuery = String(query ?? "").trim().slice(0, 200);
  const cleanChapter = String(chapter ?? "").trim();
  const cleanRegime = String(regime ?? "").trim().toUpperCase();
  const rawLevel = String(level ?? "").trim();

  if (!cleanQuery && !cleanChapter && !cleanRegime) {
    const msg = "Thiếu điều kiện tra cứu mã HS (cần nhập query, chapter hoặc regime).";
    return {
      ok: false,
      hsCode: "",
      statusVi: "Lỗi đầu vào",
      notes: msg,
      summary: msg,
      items: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }
  if (cleanChapter && !HS_CHAPTER_RE.test(cleanChapter)) {
    const msg = 'Chương HS (chapter) phải gồm đúng 2 chữ số (00..99, vd: "09").';
    return {
      ok: false,
      hsCode: "",
      statusVi: "Lỗi đầu vào",
      notes: msg,
      summary: msg,
      items: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }
  if (cleanRegime && !HS_TARIFF_REGIMES.includes(cleanRegime)) {
    const msg = `Biểu thuế (regime) không hợp lệ ("${cleanRegime}").`;
    return {
      ok: false,
      hsCode: "",
      statusVi: "Lỗi đầu vào",
      notes: escapeSpreadsheetFormula(msg),
      summary: escapeSpreadsheetFormula(msg),
      items: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  let parsedLevel = null;
  if (rawLevel !== "") {
    const lvl = Number.parseInt(rawLevel, 10);
    if (![2, 4, 6, 8].includes(lvl)) {
      const msg = "Cấp mã HS (level) chỉ chấp nhận 2, 4, 6 hoặc 8.";
      return {
        ok: false,
        hsCode: "",
        statusVi: "Lỗi đầu vào",
        notes: msg,
        summary: msg,
        items: [],
        disclaimer: NON_ADVICE_DISCLAIMER,
      };
    }
    parsedLevel = lvl;
  }

  const dateCheck = validateAsOfDate(asOf, { allowEmpty: true });
  if (!dateCheck.ok) {
    return {
      ok: false,
      hsCode: "",
      statusVi: "Lỗi ngày tra cứu",
      notes: dateCheck.message,
      summary: dateCheck.message,
      items: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const parsedLimit = Number.parseInt(String(limit ?? ""), 10);
  const queryParams = {
    limit: Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 50) : 10,
  };
  if (cleanQuery) queryParams.q = cleanQuery;
  if (cleanChapter) queryParams.chapter = cleanChapter;
  if (parsedLevel !== null) queryParams.level = parsedLevel;
  if (cleanRegime) queryParams.regime = cleanRegime;
  if (dateCheck.value) queryParams.as_of = dateCheck.value;

  const apiRes = await callDosLawApi({
    baseUrl,
    apiKey,
    method: "GET",
    path: "/hs-codes",
    query: queryParams,
    fetchImpl,
  });
  if (!apiRes.ok) {
    const safeErr = escapeSpreadsheetFormula(sanitizeSecrets(apiRes.message, [apiKey]));
    return {
      ok: false,
      status: apiRes.status,
      hsCode: "",
      statusVi: escapeSpreadsheetFormula(`Lỗi HTTP ${apiRes.status || "kết nối"}`),
      notes: safeErr,
      summary: safeErr,
      items: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const rawItems = apiRes.data?.items;
  if (!Array.isArray(rawItems)) {
    const errMsg = "Lỗi phản hồi API: Phản hồi /hs-codes không hợp lệ (thiếu mảng items).";
    return {
      ok: false,
      status: apiRes.status,
      hsCode: "",
      statusVi: "Lỗi phản hồi API",
      notes: errMsg,
      summary: errMsg,
      items: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }
  const safeItems = rawItems.map((it) => {
    const rec = it && typeof it === "object" ? it : {};
    return {
      code: escapeSpreadsheetFormula(String(rec.code ?? "")),
      codeFormatted: escapeSpreadsheetFormula(String(rec.code_formatted ?? rec.code ?? "")),
      descriptionVi: escapeSpreadsheetFormula(String(rec.description_vi ?? "")),
      unitVi: escapeSpreadsheetFormula(String(rec.unit_vi ?? "")),
      mfnRateText: escapeSpreadsheetFormula(
        String(
          rec.mfn_rate_text ??
            (rec.mfn_rate_pct !== null && rec.mfn_rate_pct !== undefined
              ? `${rec.mfn_rate_pct}%`
              : "")
        )
      ),
      bestFtaRegime: escapeSpreadsheetFormula(String(rec.best_fta_regime ?? "")),
      bestFtaRateText: escapeSpreadsheetFormula(
        String(
          rec.best_fta_rate_text ??
            (rec.best_fta_rate_pct !== null && rec.best_fta_rate_pct !== undefined
              ? `${rec.best_fta_rate_pct}%`
              : "")
        )
      ),
      bestFtaCoForm: escapeSpreadsheetFormula(String(rec.best_fta_co_form ?? "")),
      sourceDocUri: escapeSpreadsheetFormula(String(rec.source_doc_uri ?? "")),
    };
  });

  if (safeItems.length === 0) {
    const emptyMsg = "Không tìm thấy mã HS phù hợp.";
    return {
      ok: true,
      status: apiRes.status,
      hsCode: "",
      statusVi: "Không tìm thấy",
      notes: emptyMsg,
      summary: emptyMsg,
      items: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const top = safeItems[0];
  const summaryLines = safeItems
    .slice(0, 5)
    .map(
      (it, idx) =>
        `[${idx + 1}] ${it.codeFormatted || it.code} — ${it.descriptionVi}` +
        (it.mfnRateText ? ` | MFN: ${it.mfnRateText}` : "") +
        (it.bestFtaRegime ? ` | Best FTA: ${it.bestFtaRegime} ${it.bestFtaRateText}` : "")
    );
  if (apiRes.degraded) {
    summaryLines.push(DEGRADED_RESPONSE_WARNING);
  }
  summaryLines.push(`Lưu ý: ${NON_ADVICE_DISCLAIMER}`);

  return {
    ok: true,
    status: apiRes.status,
    degraded: Boolean(apiRes.degraded),
    hsCode: top.code,
    codeFormatted: top.codeFormatted,
    descriptionVi: top.descriptionVi,
    mfnRateText: top.mfnRateText,
    bestFtaRegime: top.bestFtaRegime,
    bestFtaRateText: top.bestFtaRateText,
    sourceDocUri: top.sourceDocUri,
    statusVi: `Tìm thấy ${safeItems.length} mã HS`,
    notes: escapeSpreadsheetFormula(
      sanitizeSecrets(
        `${top.descriptionVi}${top.mfnRateText ? ` | MFN: ${top.mfnRateText}` : ""}${
          top.bestFtaRegime ? ` | ${top.bestFtaRegime}: ${top.bestFtaRateText}` : ""
        }${apiRes.degraded ? ` | ${DEGRADED_RESPONSE_WARNING}` : ""}`,
        [apiKey]
      )
    ),
    summary: escapeSpreadsheetFormula(sanitizeSecrets(summaryLines.join("\n"), [apiKey])),
    items: safeItems,
    disclaimer: NON_ADVICE_DISCLAIMER,
  };
}

/**
 * Fetches full Vietnam HS code detail & active MFN/FTA/VAT/SCT schedules via GET /v1/law/hs-codes/{code}.
 * Not legal advice, not tax advice, and not professional advice.
 */
export async function chiTietMaHs({
  hsCode,
  regime = "",
  asOf = "",
  apiKey,
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
} = {}) {
  const hsCheck = normalizeHsCodeInput(hsCode);
  if (!hsCheck.ok) {
    return {
      ok: false,
      hsCode: "",
      statusVi: "Lỗi mã HS",
      notes: escapeSpreadsheetFormula(hsCheck.message),
      summary: escapeSpreadsheetFormula(hsCheck.message),
      rates: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const cleanRegime = String(regime ?? "").trim().toUpperCase();
  if (cleanRegime && !HS_TARIFF_REGIMES.includes(cleanRegime)) {
    const msg = `Biểu thuế (regime) không hợp lệ ("${cleanRegime}").`;
    return {
      ok: false,
      hsCode: hsCheck.value,
      statusVi: "Lỗi đầu vào",
      notes: escapeSpreadsheetFormula(msg),
      summary: escapeSpreadsheetFormula(msg),
      rates: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const dateCheck = validateAsOfDate(asOf, { defaultToToday: true });
  if (!dateCheck.ok) {
    return {
      ok: false,
      hsCode: hsCheck.value,
      statusVi: "Lỗi ngày tra cứu",
      notes: dateCheck.message,
      summary: dateCheck.message,
      rates: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const queryParams = {};
  if (cleanRegime) queryParams.regime = cleanRegime;
  if (dateCheck.value) queryParams.as_of = dateCheck.value;

  const apiRes = await callDosLawApi({
    baseUrl,
    apiKey,
    method: "GET",
    path: `/hs-codes/${encodeURIComponent(hsCheck.value)}`,
    query: Object.keys(queryParams).length > 0 ? queryParams : undefined,
    fetchImpl,
  });
  if (!apiRes.ok) {
    const safeErr = escapeSpreadsheetFormula(sanitizeSecrets(apiRes.message, [apiKey]));
    return {
      ok: false,
      status: apiRes.status,
      hsCode: hsCheck.value,
      statusVi: escapeSpreadsheetFormula(`Lỗi HTTP ${apiRes.status || "kết nối"}`),
      notes: safeErr,
      summary: safeErr,
      rates: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const detail = apiRes.data || {};
  if (typeof detail.code !== "string" || !detail.code.trim() || !Array.isArray(detail.rates)) {
    const errMsg =
      "Lỗi phản hồi API: Phản hồi /hs-codes/{code} không hợp lệ (thiếu trường code hoặc mảng rates).";
    return {
      ok: false,
      status: apiRes.status,
      hsCode: hsCheck.value,
      statusVi: "Lỗi phản hồi API",
      notes: errMsg,
      summary: errMsg,
      rates: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }
  const rates = detail.rates.map((r) => ({
        regime: escapeSpreadsheetFormula(String(r?.regime ?? "")),
        ratePct: r?.rate_pct ?? null,
        rateText: escapeSpreadsheetFormula(
          String(
            r?.rate_text ??
              (r?.rate_pct !== null && r?.rate_pct !== undefined ? `${r.rate_pct}%` : "")
          )
        ),
        coForm: escapeSpreadsheetFormula(String(r?.co_form ?? "")),
        sourceDocUri: escapeSpreadsheetFormula(String(r?.source_doc_uri ?? "")),
        validRangeText: escapeSpreadsheetFormula(formatValidRange(r?.valid_range)),
      }));

  const hsSummary = summarizeHsTariffRegime(detail, cleanRegime);
  const mfnText = hsSummary.mfnRateText;

  const summary =
    `${detail.code_formatted || detail.code || hsCheck.value} — ${detail.description_vi || ""} ` +
    `| ${hsSummary.comparison} | ${rates.length} biểu thuế` +
    (apiRes.degraded ? ` | ${DEGRADED_RESPONSE_WARNING}` : "") +
    ` | ${NON_ADVICE_DISCLAIMER}`;

  return {
    ok: true,
    status: apiRes.status,
    degraded: Boolean(apiRes.degraded),
    hsCode: escapeSpreadsheetFormula(String(detail.code ?? hsCheck.value)),
    codeFormatted: escapeSpreadsheetFormula(
      String(detail.code_formatted ?? detail.code ?? hsCheck.value)
    ),
    descriptionVi: escapeSpreadsheetFormula(String(detail.description_vi ?? "")),
    asOf: escapeSpreadsheetFormula(String(detail.as_of ?? dateCheck.value ?? "")),
    mfnRatePct: hsSummary.mfnRatePct,
    mfnRateText: escapeSpreadsheetFormula(mfnText),
    selectedRegime: escapeSpreadsheetFormula(hsSummary.selectedRegime),
    selectedRatePct: hsSummary.selectedRatePct,
    selectedRateText: escapeSpreadsheetFormula(hsSummary.selectedRateText),
    selectedCoForm: escapeSpreadsheetFormula(hsSummary.selectedCoForm),
    coForm: escapeSpreadsheetFormula(hsSummary.selectedCoForm),
    mfnVsFtaDeltaPct: hsSummary.mfnVsFtaDeltaPct,
    mfnVsFtaComparison: escapeSpreadsheetFormula(hsSummary.comparison),
    bestFtaRegime: escapeSpreadsheetFormula(String(detail.best_fta_regime ?? "")),
    bestFtaRateText: escapeSpreadsheetFormula(
      String(
        detail.best_fta_rate_text ??
          (detail.best_fta_rate_pct !== null && detail.best_fta_rate_pct !== undefined
            ? `${detail.best_fta_rate_pct}%`
            : "")
      )
    ),
    bestFtaCoForm: escapeSpreadsheetFormula(String(detail.best_fta_co_form ?? "")),
    sourceDocUri: escapeSpreadsheetFormula(String(detail.source_doc_uri ?? "")),
    statusVi: escapeSpreadsheetFormula(hsSummary.comparison),
    notes: escapeSpreadsheetFormula(
      sanitizeSecrets(
        `${detail.description_vi || ""} | ${rates.length} biểu thuế` +
          (hsSummary.selectedCoForm ? ` | C/O: ${hsSummary.selectedCoForm}` : "") +
          (apiRes.degraded ? ` | ${DEGRADED_RESPONSE_WARNING}` : ""),
        [apiKey]
      )
    ),
    summary: escapeSpreadsheetFormula(sanitizeSecrets(summary, [apiKey])),
    rates,
    disclaimer: NON_ADVICE_DISCLAIMER,
  };
}

/**
 * Deterministic Vietnam import duty, SCT, VAT, and VND landed-cost estimator
 * via POST /v1/law/hs-codes/calculate.
 * Not legal advice, not tax advice, and not professional advice.
 */
export async function tinhThueNhapKhauHs({
  hsCode,
  cifValue,
  currency = "",
  exchangeRateVnd = "",
  regime = "MFN",
  asOf = "",
  sctRatePct = "",
  vatRatePct = "",
  apiKey,
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
} = {}) {
  const built = buildHsTariffCalculatePayload({
    hsCode,
    cifValue,
    currency,
    exchangeRateVnd,
    regime,
    asOf,
    sctRatePct,
    vatRatePct,
  });
  if (!built.ok) {
    return {
      ok: false,
      hsCode: "",
      statusVi: "Lỗi đầu vào",
      notes: escapeSpreadsheetFormula(built.message),
      summary: escapeSpreadsheetFormula(built.message),
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const apiRes = await callDosLawApi({
    baseUrl,
    apiKey,
    method: "POST",
    path: "/hs-codes/calculate",
    body: built.payload,
    fetchImpl,
  });
  if (!apiRes.ok) {
    const safeErr = escapeSpreadsheetFormula(sanitizeSecrets(apiRes.message, [apiKey]));
    return {
      ok: false,
      status: apiRes.status,
      hsCode: built.payload.hs_code,
      statusVi: escapeSpreadsheetFormula(`Lỗi HTTP ${apiRes.status || "kết nối"}`),
      notes: safeErr,
      summary: safeErr,
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const calc = apiRes.data || {};
  for (const field of [
    "cif_value_vnd",
    "import_duty_vnd",
    "sct_vnd",
    "vat_vnd",
    "total_tax_vnd",
    "landed_cost_vnd",
  ]) {
    if (typeof calc[field] !== "number" || !Number.isFinite(calc[field])) {
      const errMsg = `Lỗi phản hồi API: Thiếu hoặc sai trường số tiền bắt buộc (${field}) từ /hs-codes/calculate.`;
      return {
        ok: false,
        status: apiRes.status,
        hsCode: built.payload.hs_code,
        statusVi: "Lỗi phản hồi API",
        notes: escapeSpreadsheetFormula(errMsg),
        summary: escapeSpreadsheetFormula(errMsg),
        disclaimer: NON_ADVICE_DISCLAIMER,
      };
    }
  }
  const regimeOut = String(calc.regime ?? built.payload.regime);
  const coFormOut = String(calc.co_form ?? "");
  const importDutyVnd = calc.import_duty_vnd;
  const sctVnd = calc.sct_vnd;
  const vatVnd = calc.vat_vnd;
  const totalTaxVnd = calc.total_tax_vnd;
  const landedCostVnd = calc.landed_cost_vnd;
  const cifValueVnd = calc.cif_value_vnd;

  const summary =
    `${calc.code_formatted || calc.hs_code || built.payload.hs_code} (${regimeOut}` +
    `${coFormOut ? `, C/O ${coFormOut}` : ""}) | CIF: ${cifValueVnd} VND ` +
    `| Thuế NK: ${importDutyVnd} VND (${calc.import_duty_rate_text || ""}) ` +
    `| TTĐB: ${sctVnd} VND | VAT: ${vatVnd} VND (${calc.vat_rate_text || ""}) ` +
    `| Tổng thuế: ${totalTaxVnd} VND | Landed Cost: ${landedCostVnd} VND` +
    (apiRes.degraded ? ` | ${DEGRADED_RESPONSE_WARNING}` : "") +
    ` | ${NON_ADVICE_DISCLAIMER}`;

  return {
    ok: true,
    status: apiRes.status,
    degraded: Boolean(apiRes.degraded),
    hsCode: escapeSpreadsheetFormula(String(calc.hs_code ?? built.payload.hs_code)),
    codeFormatted: escapeSpreadsheetFormula(
      String(calc.code_formatted ?? calc.hs_code ?? built.payload.hs_code)
    ),
    descriptionVi: escapeSpreadsheetFormula(String(calc.description_vi ?? "")),
    regime: escapeSpreadsheetFormula(regimeOut),
    coForm: escapeSpreadsheetFormula(coFormOut),
    asOf: escapeSpreadsheetFormula(String(calc.as_of ?? "")),
    cifValueVnd,
    importDutyRateText: escapeSpreadsheetFormula(String(calc.import_duty_rate_text ?? "")),
    importDutyVnd,
    sctVnd,
    vatRateText: escapeSpreadsheetFormula(String(calc.vat_rate_text ?? "")),
    vatVnd,
    totalTaxVnd,
    landedCostVnd,
    sourceDocUri: escapeSpreadsheetFormula(String(calc.source_doc_uri ?? "")),
    statusVi: escapeSpreadsheetFormula(`${regimeOut} | Tổng thuế: ${totalTaxVnd} VND`),
    notes: escapeSpreadsheetFormula(
      sanitizeSecrets(
        `Landed Cost: ${landedCostVnd} VND${coFormOut ? ` | C/O: ${coFormOut}` : ""}${
          calc.notes ? ` | ${calc.notes}` : ""
        }${apiRes.degraded ? ` | ${DEGRADED_RESPONSE_WARNING}` : ""}`,
        [apiKey]
      )
    ),
    summary: escapeSpreadsheetFormula(sanitizeSecrets(summary, [apiKey])),
    disclaimer: NON_ADVICE_DISCLAIMER,
  };
}

/**
 * Batch HS/FTA tariff lookup & landed-cost calculator over spreadsheet rows.
 * - Rows with `cifValue`/`cif_value` invoke `tinhThueNhapKhauHs`.
 * - Rows with a valid 2/4/6/8-digit `hsCode`/`hs_code` (and no `cifValue`) invoke `chiTietMaHs`.
 * - Other non-empty rows invoke `traCuuMaHs`.
 * Stops early on HTTP 401/402/429 to protect quota.
 */
export async function lookupHsTariffBatch(
  rows,
  { apiKey, defaultAsOfDate = "", baseUrl = DEFAULT_BASE_URL, fetchImpl = globalThis.fetch } = {}
) {
  const results = [];
  const rowList = Array.isArray(rows) ? rows : [];

  for (const row of rowList) {
    const hsCodeRaw = String(row?.hsCode ?? row?.hs_code ?? "").trim();
    const queryRaw = String(row?.query ?? row?.input ?? "").trim();
    const cifVal = row?.cifValue ?? row?.cif_value;
    const cifRaw = String(cifVal ?? "").trim();
    const regimeRaw = String(row?.regime ?? "").trim();
    const asOfRaw = String(row?.asOf ?? row?.as_of ?? row?.asOfDate ?? "").trim() || defaultAsOfDate;

    if (!hsCodeRaw && !queryRaw && !cifRaw) {
      results.push({
        ok: true,
        skipped: true,
        hsCode: "",
        statusVi: "",
        notes: "",
        summary: "",
        disclaimer: NON_ADVICE_DISCLAIMER,
      });
      continue;
    }

    let res;
    if (cifRaw !== "") {
      res = await tinhThueNhapKhauHs({
        hsCode: hsCodeRaw || queryRaw,
        cifValue: cifVal,
        currency: row?.currency ?? "",
        exchangeRateVnd: row?.exchangeRateVnd ?? row?.exchange_rate_vnd ?? "",
        regime: regimeRaw || "MFN",
        asOf: asOfRaw,
        sctRatePct: row?.sctRatePct ?? row?.sct_rate_pct ?? "",
        vatRatePct: row?.vatRatePct ?? row?.vat_rate_pct ?? "",
        apiKey,
        baseUrl,
        fetchImpl,
      });
    } else if (hsCodeRaw) {
      res = await chiTietMaHs({
        hsCode: hsCodeRaw,
        regime: regimeRaw,
        asOf: asOfRaw,
        apiKey,
        baseUrl,
        fetchImpl,
      });
    } else {
      res = await traCuuMaHs({
        query: queryRaw,
        chapter: row?.chapter ?? "",
        level: row?.level ?? "",
        regime: regimeRaw,
        asOf: asOfRaw,
        limit: row?.limit ?? 10,
        apiKey,
        baseUrl,
        fetchImpl,
      });
    }

    results.push({
      ...res,
      skipped: false,
    });

    if (!res.ok && (res.status === 401 || res.status === 402 || res.status === 429)) {
      break;
    }
  }

  return results;
}

/**
 * Strictly validates a DVCQG Administrative Procedure (TTHC) code or slug
 * matching OpenAPI pattern: ^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$.
 */
export function normalizeProcedureCodeOrSlug(rawCodeOrSlug) {
  let cleaned = "";
  if (typeof rawCodeOrSlug === "number") {
    if (!Number.isFinite(rawCodeOrSlug) || rawCodeOrSlug <= 0 || Number.isInteger(rawCodeOrSlug) || rawCodeOrSlug >= 100) {
      return {
        ok: false,
        message:
          'Mã TTHC dạng số không hợp lệ: Vui lòng định dạng ô là Text (vd: "1.000120" hoặc "2.002043.H26") để giữ đủ chữ số 0 ở cuối.',
      };
    }
    cleaned = rawCodeOrSlug.toFixed(6);
  } else {
    cleaned = String(rawCodeOrSlug ?? "").trim();
  }
  if (!cleaned) {
    return {
      ok: false,
      message:
        'Thiếu mã TTHC (codeOrSlug): Vui lòng nhập mã thủ tục DVCQG (vd: "1.000123") hoặc slug hợp lệ.',
    };
  }
  if (CONTROL_OR_SPACE_RE.test(cleaned) || !PROCEDURE_CODE_OR_SLUG_RE.test(cleaned)) {
    return {
      ok: false,
      message:
        'Mã TTHC không hợp lệ: Chỉ chấp nhận 1..200 ký tự ASCII [A-Za-z0-9._-], chứa ít nhất 1 chữ/số và không chứa ".." hoặc ký tự điều hướng.',
    };
  }
  return { ok: true, value: cleaned };
}

/**
 * Enforces strict https://dichvucong.gov.vn/ URL allowlist for DVCQG procedure source_url.
 */
export function sanitizeDvcqgSourceUrl(url) {
  if (
    typeof url !== "string" ||
    url.length === 0 ||
    url.length > MAX_URL_LENGTH ||
    CONTROL_OR_SPACE_RE.test(url)
  ) {
    return "";
  }
  const match = url.match(/^https:\/\/([^/?#\\]+)((?:\/[^?#\\]*)?(?:\?[^#\\]*)?(?:#[^\\]*)?)$/i);
  if (!match) {
    return "";
  }
  const authority = match[1];
  const rest = match[2] || "/";
  if (authority.includes("@")) {
    return "";
  }
  let hostPart = authority;
  const colonIdx = authority.indexOf(":");
  if (colonIdx !== -1) {
    if (authority.slice(colonIdx + 1) !== "443") {
      return "";
    }
    hostPart = authority.slice(0, colonIdx);
  }
  if (hostPart.toLowerCase() !== "dichvucong.gov.vn") {
    return "";
  }
  const normalizedRest = rest.startsWith("/") ? rest : `/${rest}`;
  return `https://dichvucong.gov.vn${normalizedRest}`;
}

function parseOptionalBooleanInput(rawVal, label) {
  if (rawVal === null || rawVal === undefined || rawVal === "") {
    return { ok: true, value: null };
  }
  if (typeof rawVal === "boolean") {
    return { ok: true, value: rawVal };
  }
  const text = String(rawVal).trim().toLowerCase();
  if (!text) {
    return { ok: true, value: null };
  }
  if (text === "true" || text === "1" || text === "yes" || text === "co" || text === "có") {
    return { ok: true, value: true };
  }
  if (text === "false" || text === "0" || text === "no" || text === "khong" || text === "không") {
    return { ok: true, value: false };
  }
  return {
    ok: false,
    message: `Tham số ${label} không hợp lệ ("${String(rawVal)}"). Chỉ chấp nhận true hoặc false.`,
  };
}

/**
 * Searches Vietnamese Administrative Procedures (TTHC) via GET /v1/law/procedures.
 * Enforces https://dichvucong.gov.vn/ URL allowlist & formula-injection neutralization.
 * Not legal advice, not tax advice, and not professional advice.
 */
export async function traCuuThuTucHanhChinh({
  query = "",
  level = "",
  agencyCode = "",
  category = "",
  fullProcess = "",
  pageSize = 10,
  apiKey,
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
} = {}) {
  const cleanQuery = String(query ?? "").trim();
  const cleanLevel = String(level ?? "").trim().toLowerCase();
  const cleanAgency = String(agencyCode ?? "").trim();
  const cleanCategory = String(category ?? "").trim();

  const fpCheck = parseOptionalBooleanInput(fullProcess, "full_process");
  if (!fpCheck.ok) {
    return {
      ok: false,
      procedureCode: "",
      hasDriftAlert: false,
      statusVi: "Lỗi đầu vào",
      sourceUrl: "",
      notes: escapeSpreadsheetFormula(fpCheck.message),
      summary: escapeSpreadsheetFormula(fpCheck.message),
      items: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  if (!cleanQuery && !cleanLevel && !cleanAgency && !cleanCategory && fpCheck.value === null) {
    const msg =
      "Thiếu điều kiện tra cứu TTHC (cần nhập query, level, agencyCode, category hoặc fullProcess).";
    return {
      ok: false,
      procedureCode: "",
      hasDriftAlert: false,
      statusVi: "Lỗi đầu vào",
      sourceUrl: "",
      notes: msg,
      summary: msg,
      items: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }
  if (cleanQuery.length > 200 || /[\u0000-\u001F\u007F]/.test(cleanQuery)) {
    const msg = "Từ khóa TTHC (q) tối đa 200 ký tự và không chứa ký tự điều khiển.";
    return {
      ok: false,
      procedureCode: "",
      hasDriftAlert: false,
      statusVi: "Lỗi đầu vào",
      sourceUrl: "",
      notes: msg,
      summary: msg,
      items: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }
  if (cleanLevel && !PROCEDURE_LEVELS.includes(cleanLevel)) {
    const msg = `Cấp thực hiện TTHC (level) không hợp lệ ("${cleanLevel}"). Chỉ chấp nhận: ministry, province, ward.`;
    return {
      ok: false,
      procedureCode: "",
      hasDriftAlert: false,
      statusVi: "Lỗi đầu vào",
      sourceUrl: "",
      notes: escapeSpreadsheetFormula(msg),
      summary: escapeSpreadsheetFormula(msg),
      items: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }
  if (cleanAgency && (cleanAgency.length > 64 || /[\u0000-\u001F\u007F]/.test(cleanAgency))) {
    const msg = "Mã cơ quan (agency_code) tối đa 64 ký tự và không chứa ký tự điều khiển.";
    return {
      ok: false,
      procedureCode: "",
      hasDriftAlert: false,
      statusVi: "Lỗi đầu vào",
      sourceUrl: "",
      notes: msg,
      summary: msg,
      items: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }
  if (cleanCategory && (cleanCategory.length > 200 || /[\u0000-\u001F\u007F]/.test(cleanCategory))) {
    const msg = "Lĩnh vực TTHC (category) tối đa 200 ký tự và không chứa ký tự điều khiển.";
    return {
      ok: false,
      procedureCode: "",
      hasDriftAlert: false,
      statusVi: "Lỗi đầu vào",
      sourceUrl: "",
      notes: msg,
      summary: msg,
      items: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const parsedSize = Number.parseInt(String(pageSize ?? ""), 10);
  const queryParams = {
    page: 1,
    page_size: Number.isFinite(parsedSize) ? Math.min(Math.max(parsedSize, 1), 50) : 10,
  };
  if (cleanQuery) queryParams.q = cleanQuery;
  if (cleanLevel) queryParams.level = cleanLevel;
  if (cleanAgency) queryParams.agency_code = cleanAgency;
  if (cleanCategory) queryParams.category = cleanCategory;
  if (fpCheck.value !== null) queryParams.full_process = fpCheck.value ? "true" : "false";

  const apiRes = await callDosLawApi({
    baseUrl,
    apiKey,
    method: "GET",
    path: "/procedures",
    query: queryParams,
    fetchImpl,
  });
  if (!apiRes.ok) {
    const safeErr = escapeSpreadsheetFormula(sanitizeSecrets(apiRes.message, [apiKey]));
    return {
      ok: false,
      status: apiRes.status,
      procedureCode: "",
      hasDriftAlert: false,
      statusVi: escapeSpreadsheetFormula(`Lỗi HTTP ${apiRes.status || "kết nối"}`),
      sourceUrl: "",
      notes: safeErr,
      summary: safeErr,
      items: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const rawItems = apiRes.data?.items;
  if (!Array.isArray(rawItems)) {
    const errMsg = "Lỗi phản hồi API: Phản hồi /procedures không hợp lệ (thiếu mảng items).";
    return {
      ok: false,
      status: apiRes.status,
      procedureCode: "",
      hasDriftAlert: false,
      statusVi: "Lỗi phản hồi API",
      sourceUrl: "",
      notes: errMsg,
      summary: errMsg,
      items: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const safeItems = rawItems.map((it) => {
    const rec = it && typeof it === "object" ? it : {};
    const verifiedUrl = sanitizeDvcqgSourceUrl(String(rec.source_url ?? ""));
    return {
      procedureCode: escapeSpreadsheetFormula(String(rec.procedure_code ?? "")),
      slug: escapeSpreadsheetFormula(String(rec.slug ?? "")),
      name: escapeSpreadsheetFormula(String(rec.name ?? "")),
      promulgatingAgencyName: escapeSpreadsheetFormula(
        String(rec.promulgating_agency_name ?? rec.promulgating_agency_code ?? "")
      ),
      isFullProcess: Boolean(rec.is_full_process),
      legalBasisCount: Number(rec.legal_basis_count ?? 0),
      linkedLegalBasisCount: Number(rec.linked_legal_basis_count ?? 0),
      hasDriftAlert: Boolean(rec.has_drift_alert),
      sourceUrl: escapeSpreadsheetFormula(verifiedUrl),
    };
  });

  if (safeItems.length === 0) {
    const emptyMsg = "Không tìm thấy Thủ tục hành chính phù hợp.";
    return {
      ok: true,
      status: apiRes.status,
      procedureCode: "",
      hasDriftAlert: false,
      statusVi: "Không tìm thấy",
      sourceUrl: "",
      notes: emptyMsg,
      summary: `${emptyMsg} ${NON_ADVICE_DISCLAIMER}`,
      items: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const top = safeItems[0];
  const driftedItems = safeItems.filter((it) => it.hasDriftAlert);
  const anyDrift = driftedItems.length > 0;
  const driftedCodes = driftedItems
    .slice(0, 5)
    .map((it) => it.procedureCode)
    .filter(Boolean)
    .join(", ");
  const summaryLines = safeItems.slice(0, 5).map(
    (it, idx) =>
      `[${idx + 1}] ${it.procedureCode} — ${it.name}` +
      ` | ${it.hasDriftAlert ? "CẢNH BÁO DRIFT" : "Ổn định"}` +
      (it.sourceUrl ? ` | ${it.sourceUrl}` : "")
  );
  if (apiRes.degraded) {
    summaryLines.push(DEGRADED_RESPONSE_WARNING);
  }
  summaryLines.push(`Lưu ý: ${NON_ADVICE_DISCLAIMER}`);

  return {
    ok: true,
    status: apiRes.status,
    degraded: Boolean(apiRes.degraded),
    procedureCode: top.procedureCode,
    name: top.name,
    hasDriftAlert: anyDrift,
    anyDriftAlert: anyDrift,
    driftCount: driftedItems.length,
    sourceUrl: top.sourceUrl,
    statusVi: anyDrift
      ? `CẢNH BÁO BIẾN ĐỘNG (${driftedItems.length}/${safeItems.length} TTHC)`
      : `Ổn định (${safeItems.length} TTHC)`,
    notes: escapeSpreadsheetFormula(
      sanitizeSecrets(
        `${top.name} | ${top.linkedLegalBasisCount}/${top.legalBasisCount} VBQPPL` +
          (driftedCodes ? ` | Drift: ${driftedCodes}` : "") +
          (apiRes.degraded ? ` | ${DEGRADED_RESPONSE_WARNING}` : ""),
        [apiKey]
      )
    ),
    summary: escapeSpreadsheetFormula(sanitizeSecrets(summaryLines.join("\n"), [apiKey])),
    items: safeItems,
    disclaimer: NON_ADVICE_DISCLAIMER,
  };
}

/**
 * Fetches full Vietnamese Administrative Procedure (TTHC) detail & legal-basis drift alerts
 * via GET /v1/law/procedures/{codeOrSlug}.
 * Not legal advice, not tax advice, and not professional advice.
 */
export async function chiTietThuTucHanhChinh({
  codeOrSlug,
  asOfDate = "",
  apiKey,
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
} = {}) {
  const codeCheck = normalizeProcedureCodeOrSlug(codeOrSlug);
  if (!codeCheck.ok) {
    return {
      ok: false,
      procedureCode: "",
      hasDriftAlert: false,
      driftCount: 0,
      statusVi: "Lỗi mã TTHC",
      sourceUrl: "",
      notes: escapeSpreadsheetFormula(codeCheck.message),
      summary: escapeSpreadsheetFormula(codeCheck.message),
      legalBases: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const dateCheck = validateAsOfDate(asOfDate, { defaultToToday: true });
  if (!dateCheck.ok) {
    return {
      ok: false,
      procedureCode: codeCheck.value,
      hasDriftAlert: false,
      driftCount: 0,
      statusVi: "Lỗi ngày tra cứu",
      sourceUrl: "",
      notes: escapeSpreadsheetFormula(dateCheck.message),
      summary: escapeSpreadsheetFormula(dateCheck.message),
      legalBases: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const apiRes = await callDosLawApi({
    baseUrl,
    apiKey,
    method: "GET",
    path: `/procedures/${encodeURIComponent(codeCheck.value)}`,
    query: dateCheck.value ? { as_of_date: dateCheck.value } : undefined,
    fetchImpl,
  });
  if (!apiRes.ok) {
    const safeErr = escapeSpreadsheetFormula(sanitizeSecrets(apiRes.message, [apiKey]));
    return {
      ok: false,
      status: apiRes.status,
      procedureCode: codeCheck.value,
      hasDriftAlert: false,
      driftCount: 0,
      statusVi: escapeSpreadsheetFormula(`Lỗi HTTP ${apiRes.status || "kết nối"}`),
      sourceUrl: "",
      notes: safeErr,
      summary: safeErr,
      legalBases: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const d = apiRes.data || {};
  if (typeof d.procedure_code !== "string" || !d.procedure_code.trim()) {
    const errMsg =
      "Lỗi phản hồi API: Phản hồi /procedures/{codeOrSlug} không hợp lệ (thiếu procedure_code).";
    return {
      ok: false,
      status: apiRes.status,
      procedureCode: codeCheck.value,
      hasDriftAlert: false,
      driftCount: 0,
      statusVi: "Lỗi phản hồi API",
      sourceUrl: "",
      notes: errMsg,
      summary: errMsg,
      legalBases: [],
      disclaimer: NON_ADVICE_DISCLAIMER,
    };
  }

  const legalBases = Array.isArray(d.legal_bases) ? d.legal_bases : [];
  const driftAudit = auditProcedureLegalBasisDrift(d);
  const verifiedUrl = driftAudit.verifiedSourceUrl;
  const hasDrift = driftAudit.hasDriftAlert;
  const driftDetails = driftAudit.driftDetails;

  const cases = Array.isArray(d.execution_cases) ? d.execution_cases : [];
  let componentCount = 0;
  for (const c of cases) {
    if (c && Array.isArray(c.profile_components)) {
      componentCount += c.profile_components.length;
    }
  }
  const attachmentCount = Array.isArray(d.attachments) ? d.attachments.length : 0;

  const statusVi = hasDrift
    ? `CẢNH BÁO BIẾN ĐỘNG (${driftAudit.driftCount} căn cứ)`
    : "Ổn định (Không có drift)";
  const notesText =
    (hasDrift
      ? `${String(d.name || "")} | Drift: ${driftDetails} | Hồ sơ: ${componentCount} giấy tờ / ${attachmentCount} mẫu`
      : `${String(d.name || "")} | Hồ sơ: ${componentCount} giấy tờ / ${attachmentCount} mẫu`) +
    (apiRes.degraded ? ` | ${DEGRADED_RESPONSE_WARNING}` : "");
  const summaryText =
    `${String(d.procedure_code)} — ${String(d.name || "")} | ${statusVi}` +
    (hasDrift && driftDetails ? ` | Căn cứ biến động: ${driftDetails}` : "") +
    (verifiedUrl ? ` | Nguồn: ${verifiedUrl}` : "") +
    (apiRes.degraded ? ` | ${DEGRADED_RESPONSE_WARNING}` : "") +
    ` | ${NON_ADVICE_DISCLAIMER}`;

  return {
    ok: true,
    status: apiRes.status,
    degraded: Boolean(apiRes.degraded),
    procedureCode: escapeSpreadsheetFormula(String(d.procedure_code)),
    slug: escapeSpreadsheetFormula(String(d.slug ?? "")),
    name: escapeSpreadsheetFormula(String(d.name ?? "")),
    asOfDate: escapeSpreadsheetFormula(String(d.as_of_date ?? dateCheck.value ?? "")),
    hasDriftAlert: hasDrift,
    driftCount: driftAudit.driftCount,
    expiredCount: driftAudit.expiredCount,
    amendedCount: driftAudit.amendedCount,
    driftedDocNumbers: driftAudit.driftedDocNumbers.map((n) => escapeSpreadsheetFormula(n)),
    statusVi: escapeSpreadsheetFormula(statusVi),
    sourceUrl: escapeSpreadsheetFormula(verifiedUrl),
    notes: escapeSpreadsheetFormula(sanitizeSecrets(notesText, [apiKey])),
    summary: escapeSpreadsheetFormula(sanitizeSecrets(summaryText, [apiKey])),
    legalBases: legalBases.map((lb) => ({
      docNumber: escapeSpreadsheetFormula(String(lb?.doc_number ?? "")),
      docUri: escapeSpreadsheetFormula(String(lb?.doc_uri ?? "")),
      effectivenessStatus: escapeSpreadsheetFormula(String(lb?.effectiveness_status ?? "")),
      driftAlert: Boolean(lb?.drift_alert),
      driftSeverity: escapeSpreadsheetFormula(String(lb?.drift_severity ?? "")),
      driftMessage: escapeSpreadsheetFormula(String(lb?.drift_message ?? "")),
    })),
    disclaimer: NON_ADVICE_DISCLAIMER,
  };
}

/**
 * Batch Administrative Procedures (TTHC) lookup & legal-basis drift audit over spreadsheet rows.
 * - Rows with `procedureCode`/`codeOrSlug`/`procedure_code` invoke `chiTietThuTucHanhChinh`.
 * - Other non-empty rows invoke `traCuuThuTucHanhChinh`.
 * Stops early on HTTP 401/402/429 to protect quota.
 */
export async function lookupProceduresBatch(
  rows,
  { apiKey, defaultAsOfDate = "", baseUrl = DEFAULT_BASE_URL, fetchImpl = globalThis.fetch } = {}
) {
  const results = [];
  const rowList = Array.isArray(rows) ? rows : [];

  for (const row of rowList) {
    const rawCodeVal = row?.procedureCode ?? row?.codeOrSlug ?? row?.procedure_code;
    const codeRaw = String(rawCodeVal ?? "").trim();
    const queryRaw = String(row?.query ?? row?.input ?? "").trim();
    const levelRaw = String(row?.level ?? "").trim();
    const agencyRaw = String(row?.agencyCode ?? row?.agency_code ?? "").trim();
    const categoryRaw = String(row?.category ?? "").trim();
    const fullProcessRaw = row?.fullProcess ?? row?.full_process ?? "";
    const asOfRaw =
      String(row?.asOfDate ?? row?.as_of_date ?? "").trim() || defaultAsOfDate;

    if (
      !codeRaw &&
      !queryRaw &&
      !levelRaw &&
      !agencyRaw &&
      !categoryRaw &&
      String(fullProcessRaw).trim() === ""
    ) {
      results.push({
        ok: true,
        skipped: true,
        procedureCode: "",
        hasDriftAlert: false,
        statusVi: "",
        sourceUrl: "",
        notes: "",
        summary: "",
        disclaimer: NON_ADVICE_DISCLAIMER,
      });
      continue;
    }

    let res;
    if (codeRaw) {
      res = await chiTietThuTucHanhChinh({
        codeOrSlug: rawCodeVal,
        asOfDate: asOfRaw,
        apiKey,
        baseUrl,
        fetchImpl,
      });
    } else {
      res = await traCuuThuTucHanhChinh({
        query: queryRaw,
        level: levelRaw,
        agencyCode: agencyRaw,
        category: categoryRaw,
        fullProcess: fullProcessRaw,
        pageSize: row?.pageSize ?? row?.page_size ?? 10,
        apiKey,
        baseUrl,
        fetchImpl,
      });
    }

    results.push({
      ...res,
      skipped: false,
    });

    if (!res.ok && (res.status === 401 || res.status === 402 || res.status === 429)) {
      break;
    }
  }

  return results;
}
