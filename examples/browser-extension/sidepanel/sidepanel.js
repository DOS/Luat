/**
 * Luat.app Chrome/Edge MV3 Side Panel UI (bilingual VI/EN).
 *
 * Security invariants:
 * - Zero inline scripts or event handlers.
 * - Zero dynamic code execution or raw HTML injection sinks.
 * - All dynamic DOM nodes are built via document.createElement() + textContent.
 * - All external links are validated for https:// + domain allowlists and open with
 *   target="_blank" and rel="noopener noreferrer".
 *
 * @license Apache-2.0
 */

export const STORAGE_LOCALE_KEY = "dosLawLocale";
export const PENDING_LOOKUP_KEY = "dosLawPendingLookup";

export const TABS = Object.freeze(["citation", "precedent", "template", "risk"]);

const OFFICIAL_PRECEDENT_HOST = "anle.toaan.gov.vn";
const OFFICIAL_GOV_EXACT_HOSTS = new Set(["vbpl.vn", "quochoi.vn"]);
const CURATED_TEMPLATE_ID_RE = /^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DOCX_DOWNLOAD_PATH_RE =
  /^\/v1\/law\/templates\/curated:[a-z0-9]+(?:-[a-z0-9]+)*\/docx$/;
const ADVERSE_TAX_STATUS_CODES = new Set(["01", "03", "04", "05", "06"]);
const CRITICAL_INVOICE_VERDICTS = new Set([
  "issued_during_adverse_notice_window",
  "seller_not_found",
]);

export const I18N = Object.freeze({
  vi: Object.freeze({
    appTitle: "Luat.app",
    appSubtitle: "DOS.AI Legal Intelligence",
    langToggleAria: "Chuyển sang tiếng Anh",
    langToggleLabel: "EN",
    settingsAria: "Mở trang cài đặt API",
    tabBarAria: "Các quy trình tra cứu pháp lý",
    resultsAria: "Kết quả tra cứu",
    tabCitation: "Hiệu lực & Trích dẫn",
    tabPrecedent: "Án lệ TANDTC",
    tabTemplate: "Biểu mẫu .gov.vn",
    tabRisk: "Rủi ro MST & Hóa đơn",
    citationQueryLabel: "Trích dẫn, Canonical URI hoặc từ khóa",
    citationQueryPlaceholder: "Ví dụ: Điều 10 Luật Doanh nghiệp 2020 hoặc vn/luat/2020/59-2020-qh14",
    citationModeLabel: "Chế độ",
    modeEffectiveness: "Kiểm tra hiệu lực",
    modeCitation: "Xác minh trích dẫn",
    modeSearch: "Tra cứu văn bản",
    asOfDateLabel: "Ngày hiệu lực",
    submitCitation: "Tra cứu hiệu lực",
    precedentQueryLabel: "Số án lệ hoặc từ khóa pháp lý",
    precedentQueryPlaceholder: "Ví dụ: Án lệ số 08/2016/AL hoặc lãi suất nợ quá hạn",
    submitPrecedent: "Tìm Án lệ TANDTC",
    templateQueryLabel: "Tên biểu mẫu, mã mẫu hoặc thủ tục",
    templateQueryPlaceholder: "Ví dụ: 01/GTGT, giấy đề nghị đăng ký doanh nghiệp",
    submitTemplate: "Tìm biểu mẫu .gov.vn",
    riskTaxCodeLabel: "Mã số thuế (MST) hoặc CCCD",
    riskTaxCodePlaceholder: "10 chữ số, 10-3 chi nhánh hoặc 12 số CCCD",
    riskInvoiceDateLabel: "Ngày lập hóa đơn (tùy chọn)",
    submitRisk: "Kiểm tra rủi ro MST",
    emptyStateHint: "Chọn văn bản trên bất kỳ trang web nào và nhấp chuột phải, hoặc nhập truy vấn ở trên để tra cứu qua DOS.AI Law API.",
    loadingText: "Đang tra cứu qua DOS.AI Law API...",
    noResults: "Không tìm thấy kết quả phù hợp.",
    queryRequired: "Vui lòng nhập nội dung cần tra cứu.",
    runtimeUnavailable: "Không thể kết nối tới Service Worker của tiện ích.",
    lookupFailed: "Tra cứu thất bại",
    vbhnNoticeTitle: "Lưu ý tách biệt Văn bản hợp nhất (VBHN)",
    vbhnNoticeBody: "VBHN chỉ có giá trị tham khảo kỹ thuật hợp nhất và không thay thế văn bản quy phạm pháp luật gốc hoặc văn bản sửa đổi, bổ sung có hiệu lực pháp lý.",
    canonicalUriPrefix: "URI: ",
    statusEffective: "Còn hiệu lực",
    statusAmended: "Sửa đổi một phần",
    statusExpired: "Hết hiệu lực",
    statusNotYetEffective: "Chưa có hiệu lực",
    statusUnknown: "Chưa xác định",
    verdictSupported: "Trích dẫn hợp lệ",
    verdictPartiallySupported: "Hỗ trợ một phần",
    verdictContradicted: "Mâu thuẫn",
    verdictNotFound: "Không tìm thấy",
    verdictExpired: "Hết hiệu lực",
    precedentVerifiedLink: "Mở trên anle.toaan.gov.vn (chính thức)",
    precedentUnverifiedNote: "Liên kết không thuộc cổng chính thức anle.toaan.gov.vn — đã ẩn vì an toàn.",
    templateDownloadLink: "Tải biểu mẫu chính thức (.gov.vn)",
    templateBlockedLink: "Liên kết tải xuống không thuộc tên miền *.gov.vn / vbpl.vn / quochoi.vn hợp lệ — đã chặn.",
    templateFormCodePrefix: "Mã mẫu: ",
    templateSourcePrefix: "Nguồn: ",
    templateLanguagePrefix: "Ngôn ngữ: ",
    templateCategoryPrefix: "Danh mục: ",
    templatePlaceholdersHeading: "Trường cần điền:",
    templateSectionsHeading: "Cấu trúc điều khoản:",
    templateComplianceNotesHeading: "Lưu ý tuân thủ:",
    templateDocxDownloadBadge: "Tải mẫu hợp đồng (.docx)",
    templateDocxBlockedNote: "Đường dẫn tải .docx không hợp lệ — đã chặn.",
    templateDocxDownloading: "Đang tải tệp .docx...",
    templateDocxDownloadFailed: "Không thể tải tệp .docx",
    riskDecisionHold: "HOLD — TẠM DỪNG GIAO DỊCH",
    riskDecisionRefuse: "REFUSE — TỪ CHỐI / THIẾU CHỨNG CỨ",
    riskDecisionWarn: "WARN — CẢNH BÁO RỦI RO",
    riskDecisionAllow: "ALLOW — CHƯA GHI NHẬN CẢNH BÁO",
    riskFailClosedError: "Không thể xác minh rủi ro MST (cơ chế fail-closed buộc tạm dừng HOLD).",
    riskReasonRefuse: "Hệ thống không đủ bằng chứng hoặc yêu cầu từ chối giao dịch.",
    riskReasonHold: "Phát hiện rủi ro CAO/NGHIÊM TRỌNG hoặc tình trạng thuế/hóa đơn bất lợi.",
    riskReasonWarn: "Ghi nhận lưu ý hoặc cảnh báo rủi ro cần kiểm tra thủ công.",
    riskReasonAllow: "MST đang hoạt động và chưa ghi nhận thông báo rủi ro bất lợi.",
    riskTaxCodePrefix: "MST/CCCD: ",
    riskTaxStatusPrefix: "Tình trạng thuế: ",
    riskInvoiceVerdictPrefix: "Kiểm tra hóa đơn: ",
    riskNoticesHeading: "Cảnh báo ghi nhận:",
  }),
  en: Object.freeze({
    appTitle: "Luat.app",
    appSubtitle: "DOS.AI Legal Intelligence",
    langToggleAria: "Switch to Vietnamese",
    langToggleLabel: "VI",
    settingsAria: "Open API settings",
    tabBarAria: "Legal intelligence workflows",
    resultsAria: "Lookup results",
    tabCitation: "Effectiveness & Citations",
    tabPrecedent: "Supreme Court Precedents",
    tabTemplate: ".gov.vn Forms",
    tabRisk: "Tax ID & Invoice Risk",
    citationQueryLabel: "Citation, Canonical URI, or keyword",
    citationQueryPlaceholder: "e.g. Article 10 Law on Enterprises 2020 or vn/luat/2020/59-2020-qh14",
    citationModeLabel: "Mode",
    modeEffectiveness: "Check effectiveness",
    modeCitation: "Verify citation",
    modeSearch: "Search legislation",
    asOfDateLabel: "As-of date",
    submitCitation: "Check effectiveness",
    precedentQueryLabel: "Precedent number or legal keyword",
    precedentQueryPlaceholder: "e.g. Precedent 08/2016/AL or overdue interest rate",
    submitPrecedent: "Search TANDTC Precedents",
    templateQueryLabel: "Form name, form code, or procedure",
    templateQueryPlaceholder: "e.g. 01/GTGT, enterprise registration form",
    submitTemplate: "Search .gov.vn Forms",
    riskTaxCodeLabel: "Tax ID (MST) or Citizen ID (CCCD)",
    riskTaxCodePlaceholder: "10 digits, 10-3 branch, or 12-digit CCCD",
    riskInvoiceDateLabel: "Invoice issue date (optional)",
    submitRisk: "Check Tax ID Risk",
    emptyStateHint: "Select text on any webpage and right-click, or enter a query above to run a DOS.AI Law API lookup.",
    loadingText: "Querying DOS.AI Law API...",
    noResults: "No matching results found.",
    queryRequired: "Please enter a query before submitting.",
    runtimeUnavailable: "Cannot reach the extension Service Worker.",
    lookupFailed: "Lookup failed",
    vbhnNoticeTitle: "Consolidated Text (VBHN) Separation Notice",
    vbhnNoticeBody: "Official consolidated texts (VBHN) are technical reference consolidations and do not replace the operative original or amending normative acts.",
    canonicalUriPrefix: "URI: ",
    statusEffective: "Effective",
    statusAmended: "Partially amended",
    statusExpired: "Expired",
    statusNotYetEffective: "Not yet effective",
    statusUnknown: "Unknown",
    verdictSupported: "Supported",
    verdictPartiallySupported: "Partially supported",
    verdictContradicted: "Contradicted",
    verdictNotFound: "Not found",
    verdictExpired: "Expired",
    precedentVerifiedLink: "Open on anle.toaan.gov.vn (official)",
    precedentUnverifiedNote: "URL is not on the official anle.toaan.gov.vn portal — hidden for safety.",
    templateDownloadLink: "Download official form (.gov.vn)",
    templateBlockedLink: "Download URL does not match *.gov.vn / vbpl.vn / quochoi.vn HTTPS policy — blocked.",
    templateFormCodePrefix: "Form code: ",
    templateSourcePrefix: "Source: ",
    templateLanguagePrefix: "Language: ",
    templateCategoryPrefix: "Category: ",
    templatePlaceholdersHeading: "Placeholders:",
    templateSectionsHeading: "Contract sections:",
    templateComplianceNotesHeading: "Compliance notes:",
    templateDocxDownloadBadge: "Download contract (.docx)",
    templateDocxBlockedNote: "Invalid .docx download path — blocked.",
    templateDocxDownloading: "Downloading .docx...",
    templateDocxDownloadFailed: "Failed to download .docx",
    riskDecisionHold: "HOLD — PAUSE TRANSACTION",
    riskDecisionRefuse: "REFUSE — INSUFFICIENT EVIDENCE",
    riskDecisionWarn: "WARN — RISK WARNING",
    riskDecisionAllow: "ALLOW — NO ADVERSE NOTICES",
    riskFailClosedError: "Unable to verify Tax ID risk (fail-closed policy enforces HOLD).",
    riskReasonRefuse: "Insufficient evidence or explicit refusal returned.",
    riskReasonHold: "HIGH/CRITICAL risk or adverse tax/invoice status detected.",
    riskReasonWarn: "Medium risk or warning notices require manual review.",
    riskReasonAllow: "Tax ID is active with no adverse risk notices found.",
    riskTaxCodePrefix: "Tax ID / CCCD: ",
    riskTaxStatusPrefix: "Tax status: ",
    riskInvoiceVerdictPrefix: "Invoice check: ",
    riskNoticesHeading: "Recorded notices:",
  }),
});

/**
 * Redacts Bearer tokens and DOS API key patterns from any user-facing error or display string.
 */
export function redactDisplayText(text, extraSecrets = []) {
  let out = String(text ?? "")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/((?:authorization|x-api-key)\s*[:=]\s*)(?!Bearer\b)[^\s"',;]+/gi, "$1[REDACTED]")
    .replace(new RegExp("dos_" + "sk_[A-Za-z0-9_.-]+", "g"), "dos_sk_[REDACTED]")
    .replace(/whsec_[A-Za-z0-9_.-]+/g, "whsec_[REDACTED]");

  for (const secret of extraSecrets) {
    if (typeof secret === "string" && secret.trim().length >= 4) {
      out = out.replaceAll(secret.trim(), "[REDACTED]");
    }
  }
  return out;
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
 * Validates that a URL is a strict HTTPS URL without embedded credentials.
 */
export function sanitizeExternalHttpsUrl(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(raw.trim());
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
  return parsed.href;
}

/**
 * Validates official Supreme People's Court Precedent URLs (`https://anle.toaan.gov.vn/...`).
 */
export function isOfficialPrecedentUrl(raw) {
  const safe = sanitizeExternalHttpsUrl(raw);
  if (!safe) {
    return false;
  }
  const parsed = new URL(safe);
  return parsed.hostname.toLowerCase() === OFFICIAL_PRECEDENT_HOST;
}

/**
 * Validates official Vietnamese government download URLs:
 * strict HTTPS on `*.gov.vn`, `vbpl.vn` / `*.vbpl.vn`, or `quochoi.vn` / `*.quochoi.vn`.
 */
export function sanitizeOfficialGovDownloadUrl(raw) {
  const safe = sanitizeExternalHttpsUrl(raw);
  if (!safe) {
    return null;
  }
  const parsed = new URL(safe);
  const host = parsed.hostname.toLowerCase();
  if (host.endsWith(".gov.vn") && host.length > ".gov.vn".length) {
    return safe;
  }
  for (const allowed of OFFICIAL_GOV_EXACT_HOSTS) {
    if (host === allowed || host.endsWith(`.${allowed}`)) {
      return safe;
    }
  }
  return null;
}

/**
 * Detects whether a legal document or effectiveness result involves an official
 * Consolidated Text (VBHN — Văn bản hợp nhất) that requires a separation notice.
 */
export function detectVbhnConsolidation(item) {
  if (!item || typeof item !== "object") {
    return false;
  }
  if (
    item.is_consolidated === true ||
    item.vbhn_notice === true ||
    (typeof item.vbhn_notice === "string" && item.vbhn_notice.trim().length > 0)
  ) {
    return true;
  }
  const docType = String(item.doc_type ?? "").toLowerCase();
  if (docType === "vbhn") {
    return true;
  }
  if (
    typeof item.consolidated_source_doc_uri === "string" &&
    item.consolidated_source_doc_uri.trim().length > 0
  ) {
    return true;
  }
  if (
    typeof item.consolidated_source_doc_number === "string" &&
    item.consolidated_source_doc_number.trim().length > 0
  ) {
    return true;
  }
  const uri = String(item.doc_uri ?? item.canonical_uri ?? item.node_uri ?? "").toLowerCase();
  if (uri.startsWith("vn/vbhn/")) {
    return true;
  }
  const docNumber = String(item.doc_number ?? "").toUpperCase();
  if (docNumber.includes("/VBHN-")) {
    return true;
  }
  return false;
}

/**
 * Fail-closed risk banner classification:
 * - Errors, missing payloads, or unknown states ALWAYS fail closed to HOLD.
 * - `REFUSE` / `insufficient_evidence` returns REFUSE.
 * - HIGH/CRITICAL risk, adverse tax status codes, or critical invoice verdicts return HOLD.
 * - MEDIUM risk or non-empty notices return WARN.
 * - Only explicit clean low-risk payloads return ALLOW.
 */
export function classifyRiskBanner(payload, error = null) {
  if (error) {
    return {
      decision: "HOLD",
      cssClass: "risk-hold",
      reasonKey: "riskFailClosedError",
    };
  }
  if (!payload || typeof payload !== "object") {
    return {
      decision: "HOLD",
      cssClass: "risk-hold",
      reasonKey: "riskFailClosedError",
    };
  }

  const rawDecision = String(payload.decision ?? payload.risk_gate?.decision ?? "").toUpperCase();
  const riskLevel = String(
    payload.risk_level ?? payload.riskLevel ?? payload.overall_status ?? ""
  ).toUpperCase();
  const taxStatusCode = String(
    payload.tax_status_code ??
      payload.taxStatusCode ??
      payload.entity_profile?.tax_status_code ??
      ""
  ).trim();
  const invoiceVerdict = String(
    payload.invoice_verdict ??
      payload.invoiceVerdict ??
      payload.temporal_verdict ??
      payload.invoice_check?.verdict ??
      ""
  ).toLowerCase();
  const notices = [
    ...(Array.isArray(payload.notices) ? payload.notices : []),
    ...(Array.isArray(payload.confirmed_signals) ? payload.confirmed_signals : []),
    ...(Array.isArray(payload.triggering_notices) ? payload.triggering_notices : []),
  ];

  if (
    rawDecision === "REFUSE" ||
    payload.refusal === true ||
    payload.insufficient_evidence === true ||
    String(payload.status ?? "").toLowerCase() === "insufficient_evidence"
  ) {
    return {
      decision: "REFUSE",
      cssClass: "risk-refuse",
      reasonKey: "riskReasonRefuse",
    };
  }

  if (
    rawDecision === "HOLD" ||
    riskLevel === "HIGH" ||
    riskLevel === "CRITICAL" ||
    ADVERSE_TAX_STATUS_CODES.has(taxStatusCode) ||
    CRITICAL_INVOICE_VERDICTS.has(invoiceVerdict)
  ) {
    return {
      decision: "HOLD",
      cssClass: "risk-hold",
      reasonKey: "riskReasonHold",
    };
  }

  if (rawDecision === "WARN" || riskLevel === "MEDIUM" || notices.length > 0) {
    return {
      decision: "WARN",
      cssClass: "risk-warn",
      reasonKey: "riskReasonWarn",
    };
  }

  if (rawDecision === "ALLOW" || (!rawDecision && riskLevel === "LOW")) {
    return {
      decision: "ALLOW",
      cssClass: "risk-allow",
      reasonKey: "riskReasonAllow",
    };
  }

  return {
    decision: "HOLD",
    cssClass: "risk-hold",
    reasonKey: "riskFailClosedError",
  };
}

/**
 * Maps a pending context-menu lookup object from `chrome.storage.session` to one of the 4 tabs.
 */
export function mapPendingLookupToTab(pending) {
  if (!pending || typeof pending !== "object") {
    return { tab: "citation", mode: "effectiveness", query: "", invoiceDate: "" };
  }
  const rawTab = String(
    pending.tab ?? pending.intent ?? pending.action ?? pending.menuItemId ?? ""
  ).toLowerCase();
  const query = String(pending.query ?? pending.text ?? pending.selectionText ?? "").trim();
  const invoiceDate = String(pending.invoiceDate ?? pending.invoice_date ?? "").trim();

  if (
    rawTab === "dos-law-risk" ||
    rawTab === "risk" ||
    rawTab === "mst" ||
    rawTab === "tax" ||
    rawTab === "invoice"
  ) {
    return { tab: "risk", mode: "risk", query, invoiceDate };
  }
  if (
    rawTab === "dos-law-template" ||
    rawTab === "template" ||
    rawTab === "template_id" ||
    rawTab === "templates" ||
    rawTab === "form"
  ) {
    return { tab: "template", mode: "template", query, invoiceDate: "" };
  }
  if (
    rawTab === "dos-law-precedent" ||
    rawTab === "precedent" ||
    rawTab === "case_law" ||
    rawTab === "case-law" ||
    rawTab === "anle"
  ) {
    return { tab: "precedent", mode: "precedent", query, invoiceDate: "" };
  }
  if (rawTab === "dos-law-auto" && query) {
    if (/^(?:proc|app):[A-Za-z0-9._-]+$/.test(query) || isValidCuratedTemplateId(query)) {
      return { tab: "template", mode: "template", query, invoiceDate: "" };
    }
    if (/^(?:(?:m[aã]\s*s[oố]\s*thu[eế]|mst|cccd)\s*[:#-]?\s*)?(?:\d{10}(?:-\d{3})?|\d{12})$/i.test(query)) {
      return { tab: "risk", mode: "risk", query, invoiceDate };
    }
    if (/\d{1,3}\/\d{4}\/AL$/i.test(query) || /^an-le-[a-z0-9-]+$/i.test(query)) {
      return { tab: "precedent", mode: "precedent", query, invoiceDate: "" };
    }
  }
  if (rawTab === "search" || rawTab === "keyword") {
    return { tab: "citation", mode: "search", query, invoiceDate: "" };
  }
  if (rawTab === "dos-law-citation" || rawTab === "citation" || rawTab === "verify_citation") {
    return { tab: "citation", mode: "citation", query, invoiceDate: "" };
  }
  return { tab: "citation", mode: "effectiveness", query, invoiceDate: "" };
}

function getDict(locale) {
  return locale === "en" ? I18N.en : I18N.vi;
}

function clearElement(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

function createEl(doc, tag, className = "", text = "") {
  const el = doc.createElement(tag);
  if (className) {
    el.setAttribute("class", className);
  }
  if (text !== "") {
    el.textContent = text;
  }
  return el;
}

/**
 * Safely creates an external anchor element only when `validator(url)` returns a valid HTTPS URL.
 */
export function createSafeExternalLink(doc, { url, label, validator = sanitizeExternalHttpsUrl, className = "ext-link" }) {
  const validated = validator(url);
  if (!validated) {
    return null;
  }
  const anchor = createEl(doc, "a", className, label);
  anchor.setAttribute("href", validated);
  anchor.setAttribute("target", "_blank");
  anchor.setAttribute("rel", "noopener noreferrer");
  return anchor;
}

function effectivenessPillMeta(rawStatus, dict) {
  const key = String(rawStatus ?? "").toLowerCase();
  if (key === "effective" || key === "active") {
    return { label: dict.statusEffective, cls: "pill pill-ok" };
  }
  if (key === "amended" || key === "partially_amended") {
    return { label: dict.statusAmended, cls: "pill pill-warn" };
  }
  if (key === "expired" || key === "revoked" || key === "superseded") {
    return { label: dict.statusExpired, cls: "pill pill-danger" };
  }
  if (key === "not_yet_effective") {
    return { label: dict.statusNotYetEffective, cls: "pill pill-warn" };
  }
  return { label: rawStatus ? String(rawStatus) : dict.statusUnknown, cls: "pill" };
}

function verdictPillMeta(rawVerdict, dict) {
  const key = String(rawVerdict ?? "").toLowerCase();
  const map = {
    supported: { label: dict.verdictSupported, cls: "pill pill-ok" },
    partially_supported: { label: dict.verdictPartiallySupported, cls: "pill pill-warn" },
    contradicted: { label: dict.verdictContradicted, cls: "pill pill-danger" },
    not_found: { label: dict.verdictNotFound, cls: "pill pill-warn" },
    expired: { label: dict.verdictExpired, cls: "pill pill-danger" },
  };
  return map[key] ?? (rawVerdict ? { label: String(rawVerdict), cls: "pill" } : null);
}

function extractItems(data) {
  if (Array.isArray(data)) {
    return data;
  }
  if (!data || typeof data !== "object") {
    return [];
  }
  if (Array.isArray(data.items)) {
    return data.items;
  }
  if (Array.isArray(data.results)) {
    return data.results;
  }
  if (Array.isArray(data.templates)) {
    return data.templates;
  }
  if (Array.isArray(data.precedents)) {
    return data.precedents;
  }
  return [data];
}

function renderVbhnNotice(doc, dict) {
  const box = createEl(doc, "div", "notice-box");
  box.setAttribute("role", "note");
  box.appendChild(createEl(doc, "p", "notice-title", dict.vbhnNoticeTitle));
  box.appendChild(createEl(doc, "p", "notice-body", dict.vbhnNoticeBody));
  return box;
}

function renderCitationResults(doc, container, data, dict) {
  const items = extractItems(data);
  if (items.length === 0) {
    container.appendChild(createEl(doc, "div", "empty-state", dict.noResults));
    return;
  }

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const card = createEl(doc, "article", "result-card");
    const title = String(item.doc_title ?? item.title ?? item.doc_number ?? item.canonical_uri ?? item.doc_uri ?? "Document");
    card.appendChild(createEl(doc, "h2", "card-title", redactDisplayText(title)));

    const badges = createEl(doc, "div", "badge-row");
    const uri = item.canonical_uri ?? item.doc_uri ?? item.node_uri;
    if (typeof uri === "string" && uri.trim().length > 0) {
      badges.appendChild(createEl(doc, "span", "pill pill-mono", `${dict.canonicalUriPrefix}${uri.trim()}`));
    }

    const effStatus = item.effectiveness_status ?? item.status;
    if (effStatus) {
      const eff = effectivenessPillMeta(effStatus, dict);
      badges.appendChild(createEl(doc, "span", eff.cls, eff.label));
    }

    const verdict = verdictPillMeta(item.verdict, dict);
    if (verdict) {
      badges.appendChild(createEl(doc, "span", verdict.cls, verdict.label));
    }

    if (badges.childNodes.length > 0) {
      card.appendChild(badges);
    }

    if (detectVbhnConsolidation(item)) {
      card.appendChild(renderVbhnNotice(doc, dict));
    }

    const snippet = item.summary ?? item.snippet ?? item.excerpt ?? item.explanation ?? item.reason;
    if (typeof snippet === "string" && snippet.trim().length > 0) {
      card.appendChild(createEl(doc, "p", "card-summary", redactDisplayText(snippet.trim())));
    }

    container.appendChild(card);
  }
}

function renderPrecedentResults(doc, container, data, dict) {
  const items = extractItems(data);
  if (items.length === 0) {
    container.appendChild(createEl(doc, "div", "empty-state", dict.noResults));
    return;
  }

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const card = createEl(doc, "article", "result-card");
    const number = item.precedent_number ?? item.number ?? item.slug ?? "";
    const title = item.title ?? item.name ?? number;
    card.appendChild(createEl(doc, "h2", "card-title", redactDisplayText(String(title))));

    const badges = createEl(doc, "div", "badge-row");
    if (number) {
      badges.appendChild(createEl(doc, "span", "pill pill-mono", String(number)));
    }
    if (item.status) {
      const statusMeta = effectivenessPillMeta(item.status, dict);
      badges.appendChild(createEl(doc, "span", statusMeta.cls, statusMeta.label));
    }
    if (badges.childNodes.length > 0) {
      card.appendChild(badges);
    }

    const summary = item.summary ?? item.legal_principle ?? item.excerpt;
    if (typeof summary === "string" && summary.trim().length > 0) {
      card.appendChild(createEl(doc, "p", "card-summary", redactDisplayText(summary.trim())));
    }

    const sourceUrl = item.source_url ?? item.official_url ?? item.url;
    const verifiedLink = createSafeExternalLink(doc, {
      url: sourceUrl,
      label: dict.precedentVerifiedLink,
      validator: (raw) => (isOfficialPrecedentUrl(raw) ? sanitizeExternalHttpsUrl(raw) : null),
    });

    if (verifiedLink) {
      card.appendChild(verifiedLink);
    } else if (sourceUrl) {
      card.appendChild(createEl(doc, "p", "muted-note", dict.precedentUnverifiedNote));
    }

    container.appendChild(card);
  }
}

function renderTemplateResults(doc, container, data, dict) {
  const items = extractItems(data);
  if (items.length === 0) {
    container.appendChild(createEl(doc, "div", "empty-state", dict.noResults));
    return;
  }

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const card = createEl(doc, "article", "result-card");
    const title = String(item.title ?? item.name ?? item.form_code ?? item.id ?? "Template");
    card.appendChild(createEl(doc, "h2", "card-title", redactDisplayText(title)));

    const badges = createEl(doc, "div", "badge-row");
    if (item.form_code) {
      badges.appendChild(
        createEl(doc, "span", "pill pill-mono", `${dict.templateFormCodePrefix}${String(item.form_code)}`)
      );
    }
    if (item.source_type) {
      badges.appendChild(
        createEl(doc, "span", "pill", `${dict.templateSourcePrefix}${String(item.source_type)}`)
      );
    }
    if (typeof item.language === "string" && item.language.trim().length > 0) {
      badges.appendChild(
        createEl(doc, "span", "pill pill-mono", `${dict.templateLanguagePrefix}${item.language.trim()}`)
      );
    }
    if (typeof item.category === "string" && item.category.trim().length > 0) {
      badges.appendChild(
        createEl(doc, "span", "pill", `${dict.templateCategoryPrefix}${item.category.trim()}`)
      );
    }
    if (item.effectiveness_status) {
      const statusMeta = effectivenessPillMeta(item.effectiveness_status, dict);
      badges.appendChild(createEl(doc, "span", statusMeta.cls, statusMeta.label));
    }
    if (badges.childNodes.length > 0) {
      card.appendChild(badges);
    }

    if (typeof item.summary === "string" && item.summary.trim().length > 0) {
      card.appendChild(createEl(doc, "p", "card-summary", redactDisplayText(item.summary.trim())));
    }

    if (item.issuing_body || item.legal_basis_doc_number) {
      const metaText = [item.issuing_body, item.legal_basis_doc_number].filter(Boolean).join(" · ");
      card.appendChild(createEl(doc, "p", "card-summary", redactDisplayText(metaText)));
    }

    const placeholders = Array.isArray(item.placeholders)
      ? item.placeholders.filter((p) => typeof p === "string" && p.trim().length > 0)
      : [];
    if (placeholders.length > 0) {
      card.appendChild(createEl(doc, "p", "notice-title", dict.templatePlaceholdersHeading));
      const list = createEl(doc, "ul", "meta-list");
      for (const placeholder of placeholders) {
        list.appendChild(createEl(doc, "li", "", redactDisplayText(placeholder.trim())));
      }
      card.appendChild(list);
    }

    const sections = Array.isArray(item.sections) ? item.sections : [];
    const validSections = sections
      .map((sec) => {
        if (typeof sec === "string") return sec.trim();
        if (sec && typeof sec === "object") {
          const heading = String(sec.heading ?? sec.title ?? "").trim();
          const body = String(sec.body ?? sec.content ?? "").trim();
          return [heading, body].filter(Boolean).join(" — ");
        }
        return "";
      })
      .filter((text) => text.length > 0);
    if (validSections.length > 0) {
      card.appendChild(createEl(doc, "p", "notice-title", dict.templateSectionsHeading));
      const list = createEl(doc, "ul", "meta-list");
      for (const secText of validSections) {
        list.appendChild(createEl(doc, "li", "", redactDisplayText(secText)));
      }
      card.appendChild(list);
    }

    const complianceNotes = Array.isArray(item.compliance_notes)
      ? item.compliance_notes.filter((n) => typeof n === "string" && n.trim().length > 0)
      : [];
    if (complianceNotes.length > 0) {
      card.appendChild(createEl(doc, "p", "notice-title", dict.templateComplianceNotesHeading));
      const list = createEl(doc, "ul", "meta-list");
      for (const note of complianceNotes) {
        list.appendChild(createEl(doc, "li", "", redactDisplayText(note.trim())));
      }
      card.appendChild(list);
    }

    if (typeof item.docx_download_path === "string" && item.docx_download_path.length > 0) {
      if (isValidDocxDownloadPath(item.docx_download_path)) {
        const curatedId = item.docx_download_path.slice(
          "/v1/law/templates/".length,
          -"/docx".length
        );
        const docxBtn = createEl(
          doc,
          "button",
          "external-link docx-download-badge",
          dict.templateDocxDownloadBadge
        );
        docxBtn.setAttribute("type", "button");
        docxBtn.setAttribute("data-curated-docx-id", curatedId);
        docxBtn.setAttribute("data-docx-path", item.docx_download_path);
        card.appendChild(docxBtn);
      } else {
        card.appendChild(createEl(doc, "p", "muted-note", dict.templateDocxBlockedNote));
      }
    }

    const downloadUrl = item.download_url ?? item.url;
    const downloadLink = createSafeExternalLink(doc, {
      url: downloadUrl,
      label: dict.templateDownloadLink,
      validator: sanitizeOfficialGovDownloadUrl,
    });
    if (downloadLink) {
      card.appendChild(downloadLink);
    } else if (downloadUrl) {
      card.appendChild(createEl(doc, "p", "muted-note", dict.templateBlockedLink));
    }

    container.appendChild(card);
  }
}

function renderRiskResults(doc, container, data, error, dict) {
  const bannerMeta = classifyRiskBanner(data, error);
  const banner = createEl(doc, "div", `risk-banner ${bannerMeta.cssClass}`);
  banner.setAttribute("role", "alert");

  const decisionLabels = {
    HOLD: dict.riskDecisionHold,
    REFUSE: dict.riskDecisionRefuse,
    WARN: dict.riskDecisionWarn,
    ALLOW: dict.riskDecisionAllow,
  };
  banner.appendChild(
    createEl(doc, "p", "risk-banner-decision", decisionLabels[bannerMeta.decision] ?? dict.riskDecisionHold)
  );
  const reasonText =
    error
      ? `${dict[bannerMeta.reasonKey]} (${redactDisplayText(error)})`
      : dict[bannerMeta.reasonKey];
  banner.appendChild(createEl(doc, "p", "risk-banner-reason", reasonText));
  container.appendChild(banner);

  if (!data || typeof data !== "object") {
    return;
  }

  const card = createEl(doc, "article", "result-card");
  const entityName = data.entity_name ?? data.company_name ?? data.taxpayer_name ?? data.tax_code ?? "";
  if (entityName) {
    card.appendChild(createEl(doc, "h2", "card-title", redactDisplayText(String(entityName))));
  }

  const badges = createEl(doc, "div", "badge-row");
  if (data.tax_code) {
    badges.appendChild(createEl(doc, "span", "pill pill-mono", `${dict.riskTaxCodePrefix}${String(data.tax_code)}`));
  }
  if (data.tax_status ?? data.tax_status_code) {
    const statusText = [data.tax_status_code, data.tax_status].filter(Boolean).join(" — ");
    badges.appendChild(createEl(doc, "span", "pill", `${dict.riskTaxStatusPrefix}${statusText}`));
  }
  const invoiceVerdict = data.invoice_verdict ?? data.invoice_check?.verdict;
  if (invoiceVerdict) {
    badges.appendChild(
      createEl(doc, "span", "pill pill-warn", `${dict.riskInvoiceVerdictPrefix}${String(invoiceVerdict)}`)
    );
  }
  if (badges.childNodes.length > 0) {
    card.appendChild(badges);
  }

  const notices = Array.isArray(data.notices) ? data.notices : [];
  if (notices.length > 0) {
    card.appendChild(createEl(doc, "p", "notice-title", dict.riskNoticesHeading));
    const list = createEl(doc, "ul", "meta-list");
    for (const notice of notices) {
      const text =
        typeof notice === "string"
          ? notice
          : [notice.notice_type ?? notice.type, notice.summary ?? notice.reason ?? notice.effective_date]
              .filter(Boolean)
              .join(": ");
      list.appendChild(createEl(doc, "li", "", redactDisplayText(text)));
    }
    card.appendChild(list);
  }

  if (card.childNodes.length > 0) {
    container.appendChild(card);
  }
}

/**
 * Pure DOM renderer for all 4 tabs (safe against XSS; testable in Node 22 with a mock Document).
 */
export function renderResultsToContainer(doc, container, tab, response, locale = "vi") {
  const dict = getDict(locale);
  clearElement(container);

  const error = response && response.ok === false ? response.error ?? dict.lookupFailed : null;
  const data = response && typeof response === "object" && "data" in response ? response.data : response;

  if (tab === "risk") {
    renderRiskResults(doc, container, data, error, dict);
    return;
  }

  if (error) {
    const errBox = createEl(doc, "div", "risk-banner risk-hold");
    errBox.setAttribute("role", "alert");
    errBox.appendChild(createEl(doc, "p", "risk-banner-decision", dict.lookupFailed));
    errBox.appendChild(createEl(doc, "p", "risk-banner-reason", redactDisplayText(error)));
    container.appendChild(errBox);
    return;
  }

  if (tab === "precedent") {
    renderPrecedentResults(doc, container, data, dict);
    return;
  }
  if (tab === "template") {
    renderTemplateResults(doc, container, data, dict);
    return;
  }
  renderCitationResults(doc, container, data, dict);
}

/**
 * Browser runtime initialization — strictly guarded so Node 22 tests can import pure helpers.
 */
async function initSidePanel() {
  let currentLocale = "vi";
  let latestLookupSeq = 0;
  let lastPendingFingerprint = "";

  const langBtn = document.getElementById("btn-lang-toggle");
  const optionsBtn = document.getElementById("btn-open-options");
  const statusBar = document.getElementById("status-bar");
  const resultsContainer = document.getElementById("results-container");
  const tabButtons = Array.from(document.querySelectorAll("[data-tab]"));
  const tabPanels = Array.from(document.querySelectorAll("[data-panel]"));

  function applyLocale(locale) {
    currentLocale = locale === "en" ? "en" : "vi";
    const dict = getDict(currentLocale);
    document.documentElement.lang = currentLocale;

    for (const el of document.querySelectorAll("[data-i18n]")) {
      const key = el.getAttribute("data-i18n");
      if (key && key in dict) {
        el.textContent = dict[key];
      }
    }
    for (const el of document.querySelectorAll("[data-i18n-placeholder]")) {
      const key = el.getAttribute("data-i18n-placeholder");
      if (key && key in dict) {
        el.setAttribute("placeholder", dict[key]);
      }
    }
    for (const el of document.querySelectorAll("[data-i18n-aria]")) {
      const key = el.getAttribute("data-i18n-aria");
      if (key && key in dict) {
        el.setAttribute("aria-label", dict[key]);
      }
    }
    if (langBtn) {
      langBtn.textContent = dict.langToggleLabel;
    }
  }

  function setStatus(message, state = "idle") {
    if (!statusBar) return;
    if (!message) {
      statusBar.hidden = true;
      statusBar.textContent = "";
      statusBar.setAttribute("class", "status-bar");
      return;
    }
    statusBar.hidden = false;
    statusBar.textContent = redactDisplayText(message);
    const cls = state === "error" ? "status-bar is-error" : state === "loading" ? "status-bar is-loading" : "status-bar";
    statusBar.setAttribute("class", cls);
  }

  function switchTab(tab) {
    if (!TABS.includes(tab)) return;
    for (const btn of tabButtons) {
      const isSelected = btn.getAttribute("data-tab") === tab;
      btn.setAttribute("aria-selected", String(isSelected));
      btn.classList.toggle("is-active", isSelected);
    }
    for (const panel of tabPanels) {
      panel.hidden = panel.getAttribute("data-panel") !== tab;
    }
  }

  async function runLookup(tab, payload) {
    const reqId = ++latestLookupSeq;
    const dict = getDict(currentLocale);
    setStatus(dict.loadingText, "loading");

    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
      setStatus(dict.runtimeUnavailable, "error");
      renderResultsToContainer(document, resultsContainer, tab, { ok: false, error: dict.runtimeUnavailable }, currentLocale);
      return;
    }

    try {
      const response = await chrome.runtime.sendMessage({
        type: "DOS_LAW_LOOKUP",
        tab,
        ...payload,
      });
      if (reqId !== latestLookupSeq) return;
      setStatus("");
      renderResultsToContainer(document, resultsContainer, tab, response ?? { ok: false, error: dict.lookupFailed }, currentLocale);
    } catch (err) {
      if (reqId !== latestLookupSeq) return;
      const msg = redactDisplayText(err instanceof Error ? err.message : String(err));
      setStatus(`${dict.lookupFailed}: ${msg}`, "error");
      renderResultsToContainer(document, resultsContainer, tab, { ok: false, error: msg }, currentLocale);
    }
  }

  async function handlePendingLookup(pending) {
    const mapped = mapPendingLookupToTab(pending);
    if (!mapped.query) return;

    const fingerprint = `${mapped.tab}|${mapped.mode}|${mapped.query}|${pending?.requestId ?? pending?.createdAt ?? pending?.timestamp ?? pending?.ts ?? ""}`;
    if (fingerprint === lastPendingFingerprint) return;
    lastPendingFingerprint = fingerprint;

    switchTab(mapped.tab);
    if (mapped.tab === "citation") {
      const input = document.getElementById("input-citation-query");
      const modeSelect = document.getElementById("select-citation-mode");
      if (input) input.value = mapped.query;
      if (modeSelect) modeSelect.value = mapped.mode;
      await runLookup("citation", { action: mapped.mode, query: mapped.query });
    } else if (mapped.tab === "precedent") {
      const input = document.getElementById("input-precedent-query");
      if (input) input.value = mapped.query;
      await runLookup("precedent", { action: "precedent", query: mapped.query });
    } else if (mapped.tab === "template") {
      const input = document.getElementById("input-template-query");
      if (input) input.value = mapped.query;
      await runLookup("template", { action: "template", query: mapped.query });
    } else if (mapped.tab === "risk") {
      const input = document.getElementById("input-risk-taxcode");
      const dateInput = document.getElementById("input-risk-invoice-date");
      if (input) input.value = mapped.query;
      if (dateInput && mapped.invoiceDate) dateInput.value = mapped.invoiceDate;
      await runLookup("risk", {
        action: mapped.invoiceDate ? "invoice_check" : "risk_lookup",
        taxCode: mapped.query,
        query: mapped.query,
        invoiceDate: mapped.invoiceDate || undefined,
      });
    }
  }

  // Load saved locale
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    try {
      const stored = await chrome.storage.local.get(STORAGE_LOCALE_KEY);
      if (stored && (stored[STORAGE_LOCALE_KEY] === "vi" || stored[STORAGE_LOCALE_KEY] === "en")) {
        currentLocale = stored[STORAGE_LOCALE_KEY];
      }
    } catch {
      // Fallback to default "vi"
    }
  }
  applyLocale(currentLocale);

  if (langBtn) {
    langBtn.addEventListener("click", async () => {
      const next = currentLocale === "vi" ? "en" : "vi";
      applyLocale(next);
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        try {
          await chrome.storage.local.set({ [STORAGE_LOCALE_KEY]: next });
        } catch {
          // Non-fatal storage error
        }
      }
    });
  }

  if (optionsBtn) {
    optionsBtn.addEventListener("click", () => {
      if (typeof chrome !== "undefined" && chrome.runtime?.openOptionsPage) {
        chrome.runtime.openOptionsPage();
      }
    });
  }

  for (const btn of tabButtons) {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-tab");
      if (target) switchTab(target);
    });
  }

  const formCitation = document.getElementById("form-citation");
  if (formCitation) {
    formCitation.addEventListener("submit", async (e) => {
      e.preventDefault();
      const query = document.getElementById("input-citation-query")?.value.trim() ?? "";
      const mode = document.getElementById("select-citation-mode")?.value ?? "effectiveness";
      const asOfDate = document.getElementById("input-citation-date")?.value.trim() ?? "";
      if (!query) {
        setStatus(getDict(currentLocale).queryRequired, "error");
        return;
      }
      await runLookup("citation", { action: mode, query, asOfDate: asOfDate || undefined });
    });
  }

  const formPrecedent = document.getElementById("form-precedent");
  if (formPrecedent) {
    formPrecedent.addEventListener("submit", async (e) => {
      e.preventDefault();
      const query = document.getElementById("input-precedent-query")?.value.trim() ?? "";
      if (!query) {
        setStatus(getDict(currentLocale).queryRequired, "error");
        return;
      }
      await runLookup("precedent", { action: "precedent", query });
    });
  }

  const formTemplate = document.getElementById("form-template");
  if (formTemplate) {
    formTemplate.addEventListener("submit", async (e) => {
      e.preventDefault();
      const query = document.getElementById("input-template-query")?.value.trim() ?? "";
      if (!query) {
        setStatus(getDict(currentLocale).queryRequired, "error");
        return;
      }
      await runLookup("template", { action: "template", query });
    });
  }

  const formRisk = document.getElementById("form-risk");
  if (formRisk) {
    formRisk.addEventListener("submit", async (e) => {
      e.preventDefault();
      const taxCode = document.getElementById("input-risk-taxcode")?.value.trim() ?? "";
      const invoiceDate = document.getElementById("input-risk-invoice-date")?.value.trim() ?? "";
      if (!taxCode) {
        setStatus(getDict(currentLocale).queryRequired, "error");
        return;
      }
      await runLookup("risk", {
        action: invoiceDate ? "invoice_check" : "risk_lookup",
        taxCode,
        query: taxCode,
        invoiceDate: invoiceDate || undefined,
      });
    });
  }

  if (resultsContainer) {
    resultsContainer.addEventListener("click", async (event) => {
      const target = event.target?.closest?.("[data-curated-docx-id]");
      if (!target) return;
      const templateId = target.getAttribute("data-curated-docx-id") ?? "";
      if (!isValidCuratedTemplateId(templateId)) return;
      const dict = getDict(currentLocale);
      if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
        setStatus(dict.runtimeUnavailable, "error");
        return;
      }
      setStatus(dict.templateDocxDownloading, "loading");
      try {
        const resp = await chrome.runtime.sendMessage({
          type: "DOS_LAW_DOWNLOAD_TEMPLATE_DOCX",
          templateId,
        });
        if (!resp?.ok || typeof resp.base64 !== "string") {
          setStatus(
            `${dict.templateDocxDownloadFailed}: ${redactDisplayText(resp?.error ?? "")}`,
            "error"
          );
          return;
        }
        const binary = atob(resp.base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        const blob = new Blob([bytes], {
          type:
            resp.contentType ||
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        });
        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.setAttribute("href", objectUrl);
        anchor.setAttribute("download", resp.filename || `${templateId.slice("curated:".length)}.docx`);
        anchor.click();
        URL.revokeObjectURL(objectUrl);
        setStatus("");
      } catch (err) {
        const msg = redactDisplayText(err instanceof Error ? err.message : String(err));
        setStatus(`${dict.templateDocxDownloadFailed}: ${msg}`, "error");
      }
    });
  }

  // Listen to session storage changes for context-menu pending lookups
  if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === "session" && changes[PENDING_LOOKUP_KEY]?.newValue) {
        void handlePendingLookup(changes[PENDING_LOOKUP_KEY].newValue);
      }
    });
  }

  // Pull any pending lookup queued before the side panel finished loading
  if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
    try {
      const pendingResp = await chrome.runtime.sendMessage({ type: "DOS_LAW_GET_PENDING_LOOKUP" });
      const pending =
        pendingResp?.pendingLookup ??
        pendingResp?.pending ??
        pendingResp?.lookup ??
        (pendingResp?.query || pendingResp?.text || pendingResp?.selectionText ? pendingResp : null);
      if (pending) {
        await handlePendingLookup(pending);
      }
    } catch {
      // Service worker may not have a pending lookup yet
    }
  }
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      void initSidePanel();
    });
  } else {
    void initSidePanel();
  }
}
