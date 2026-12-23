/**
 * Zero-dependency ESM core engine for the DOS Legal Microsoft Word Add-in Starter
 * (`examples/word-addin/`).
 *
 * Pure ES module runnable in both Office.js Task Panes and Node 22+.
 *
 * @license Apache-2.0
 */

export const DEFAULT_API_BASE_URL = "https://api.dos.ai/v1/law";
export const BETA_API_BASE_URL = "https://beta-api.dos.ai/v1/law";
export const DEFAULT_TIMEOUT_MS = 15_000;
export const MAX_URL_LENGTH = 2048;
export const MAX_SCAN_TEXT_LENGTH = 20_000;
export const MAX_EXTRACTED_ITEMS_PER_KIND = 20;

export const LEGAL_DISCLAIMERS = Object.freeze({
  vi: "Thông tin trích dẫn pháp luật, trạng thái hiệu lực, thủ tục hành chính và sàng lọc rủi ro MST chỉ mang tính tham khảo tự động, KHÔNG phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật gốc và tham vấn luật sư/chuyên gia có thẩm quyền trước khi ký kết hợp đồng.",
  en: "Legal citation verification, effectiveness status, administrative procedure details, and MST risk screening results are automated informational references only and do NOT constitute legal, tax, or professional advice. Always verify against official primary statutes and consult qualified legal/tax counsel before executing contracts.",
});

export const VBHN_WARNINGS = Object.freeze({
  vi: "Cảnh báo VBHN (Văn bản hợp nhất): Văn bản hợp nhất chỉ là tài liệu biên tập tham khảo, KHÔNG thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Hợp đồng nên trích dẫn trực tiếp Luật/Nghị định/Thông tư gốc và các văn bản sửa đổi, bổ sung liên quan.",
  en: "VBHN (Consolidated Text) Warning: A consolidated document (Văn bản hợp nhất) is an editorial reference only and does NOT replace operative primary statutes. Contracts should cite the underlying operative Law/Decree/Circular and amending instruments directly.",
});

const ALLOWED_HTTPS_API_HOSTS = new Set(["api.dos.ai", "beta-api.dos.ai"]);
const ALLOWED_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const ALLOWED_GOV_APEX_HOSTS = new Set(["vbpl.vn", "quochoi.vn"]);

const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const TAX_CODE_RE = /^(?:\d{10}|\d{10}-\d{3}|\d{12})$/;
const CANONICAL_URI_RE =
  /^vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*$/;
const PROCEDURE_CODE_OR_SLUG_RE =
  /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const DVCQG_CODE_EXACT_RE = /^[1-9]\.\d{6}(?:\.[A-Za-z0-9]{1,8})*$/;

// Global extraction patterns for Vietnamese contract text
const STATUTORY_NUMBER_GLOBAL_RE =
  /(?:(?:(?:[ĐđDd]i[eể]m\s+[a-zđ]\s+)?[Kk]ho[aả]n\s+\d+[a-z]?(?:\s*(?:,|v[aà]|ho[aặ]c)\s*(?:[ĐđDd]i[eể]m\s+[a-zđ]\s+)?(?:[Kk]ho[aả]n\s+)?\d+[a-z]?)*\s+)?(?:[ĐđDd]i[eề]u\s+\d+[a-z]?(?:\s*(?:,|v[aà]|ho[aặ]c|[đd][eế]n|-|–)\s*(?:[ĐđDd]i[eể]m\s+[a-zđ]\s+)?(?:[Kk]ho[aả]n\s+\d+[a-z]?\s+)?(?:[ĐđDd]i[eề]u\s+)?\d+[a-z]?)*\s*(?:,|c[uủ]a)?\s*)?)?(?:(?:[Bb][oộ]\s+[Ll]u[aậ]t|[Ll]u[aậ]t|[Nn]gh[iị]\s+[đd][iị]nh|[Nn]gh[iị]\s+quy[eế]t|[Tt]h[oô]ng\s+t[uư](?:\s+li[eê]n\s+t[iị]ch)?|[Qq]uy[eế]t\s+[đd][iị]nh|[Pp]h[aá]p\s+l[eệ]nh|[Cc]h[iỉ]\s+th[iị]|[Vv][aă]n\s+b[aả]n\s+h[oợ]p\s+nh[aấ]t)(?:\s+(?:(?!(?<![\p{L}\p{N}])(?:(?:v[aà]|ho[aặ]c)\s+(?:[đd]i[eể]m\s+[a-zđ]|kho[aả]n|[đd]i[eề]u\s+\d|b[oộ]\s+lu[aậ]t|lu[aậ]t(?!\s+s[uư](?![\p{L}\p{N}]))|ngh[iị]\s+[đd][iị]nh|ngh[iị]\s+quy[eế]t|th[oô]ng\s+t[uư]|quy[eế]t\s+[đd][iị]nh|ch[iỉ]\s+th[iị]|ph[aá]p\s+l[eệ]nh|v[aă]n\s+b[aả]n\s+h[oợ]p\s+nh[aấ]t|s[oố]\s|\d)|[đd]i[eề]u\s+\d|(?<!(?:ph[aá]p|b[oổ]\s+sung|c[uủ]a)\s)lu[aậ]t(?!\s+s[uư](?![\p{L}\p{N}]))|ngh[iị]\s+[đd][iị]nh|ngh[iị]\s+quy[eế]t|th[oô]ng\s+t[uư]|quy[eế]t\s+[đd][iị]nh|ch[iỉ]\s+th[iị]|ph[aá]p\s+l[eệ]nh)(?![\p{L}\p{N}]))[^.;:\n()/]){1,160}?)?\s+(?:\(\s*(?:(?:[Ll]u[aậ]t|[Nn]gh[iị]\s+[đd][iị]nh|[Tt]h[oô]ng\s+t[uư]|[Qq]uy[eế]t\s+[đd][iị]nh)\s+)?)?(?:s[oố]\s*:?\s*)?)?(?<!\d)(\d{1,4}\/\d{4}\/(?:QH\d{1,2}|N[ĐD]-CP|TT-[A-ZĐ0-9-]{2,24}|TTLT-[A-ZĐ0-9-]{2,60}|Q[ĐD]-[A-ZĐ0-9-]{2,24}|NQ-[A-ZĐ0-9-]{2,24}|PL-[A-ZĐ0-9-]{2,24}|CT-[A-ZĐ0-9-]{2,24}|VBHN-[A-ZĐ0-9-]{2,24}|UBTVQH\d{1,2}|L-CTN)|\d{1,5}\/(?:VBHN|Q[ĐD]|CT|NQ)-[A-ZĐ0-9-]{2,24})(?![\p{L}\p{N}-])/giu;

const ARTICLE_LIST_RE =
  /((?:(?:[ĐđDd]i[eể]m\s+[a-zđ]\s+)?[Kk]ho[aả]n\s+\d+[a-z]?(?:\s*(?:,|v[aà]|ho[aặ]c)\s*(?:[ĐđDd]i[eể]m\s+[a-zđ]\s+)?(?:[Kk]ho[aả]n\s+)?\d+[a-z]?)*\s+)?[ĐđDd]i[eề]u\s+\d+[a-z]?(?:\s*(?:,|v[aà]|ho[aặ]c|[đd][eế]n|-|–)\s*(?:[ĐđDd]i[eể]m\s+[a-zđ]\s+)?(?:[Kk]ho[aả]n\s+\d+[a-z]?\s+)?(?:[ĐđDd]i[eề]u\s+)?\d+[a-z]?)*)/giu;

const UNRESOLVED_ARTICLE_HINT_RE = /(?<![\p{L}\p{N}])(?:[đd]i[eề]u|kho[aả]n)\s+\d/iu;
const PRECEDING_ARTICLE_LIST_HINT_RE =
  /(?:(?:[đd]i[eề]u|kho[aả]n)\s+\d+[a-z]?(?:\.\d+)?(?:\s*(?:,|;|v[aà]|ho[aặ]c|[đd][eế]n|-|–)\s*\d+[a-z]?)*|[đd]i[eể]m\s+[a-zđ](?:\s*(?:,|v[aà]|ho[aặ]c)\s*(?:[đd]i[eể]m\s+)?[a-zđ])*)\s*(?:,|;|v[aà]|ho[aặ]c|[đd][eế]n|-|–)?\s*$/iu;
const TRAILING_PREFIX_SKIP_RE =
  /^[ \t]*(?:(?:ng[aà]y[ \t]+\d{1,2}(?:[/-]\d{1,2}[/-]\d{2,4}|[ \t]+th[aá]ng[ \t]+\d{1,2}[ \t]+n[aă]m[ \t]+\d{4})|n[aă]m[ \t]+\d{4})[ \t]*)?(?:c[uủ]a[ \t]+(?:qu[oố]c[ \t]+h[oộ]i|ch[ií]nh[ \t]+ph[uủ]|th[uủ][ \t]+t[uư][oớ]ng(?:[ \t]+ch[ií]nh[ \t]+ph[uủ])?|b[oộ][ \t]+(?:(?!(?<![\p{L}\p{N}])(?:v[aà]|ho[aặ]c|t[aạ]i|[đd]i[eề]u|kho[aả]n|[đd]i[eể]m)(?![\p{L}\p{N}]))[^.,;(\n]){1,30})[ \t]*)?(?:quy[ \t]+[đd][iị]nh[ \t]+)?(?:[,(]|(?<![\p{L}\p{N}])(?:v[aà]|ho[aặ]c)(?![\p{L}\p{N}]))?[ \t]*(?:t[aạ]i[ \t]+)?/iu;
const TRAILING_NON_STATUTE_TARGET =
  "(?:b[oộ][ \\t]+lu[aậ]t|lu[aậ]t|ngh[iị][ \\t]+[đd][iị]nh|ngh[iị][ \\t]+quy[eế]t|th[oô]ng[ \\t]+t[uư]|quy[eế]t[ \\t]+[đd][iị]nh|ch[iỉ][ \\t]+th[iị]|ph[aá]p[ \\t]+l[eệ]nh|v[aă]n[ \\t]+b[aả]n[ \\t]+h[oợ]p[ \\t]+nh[aấ]t|hi[eế]n[ \\t]+ph[aá]p|c[oô]ng[ \\t]+[uư][oớ]c|hi[eệ]p[ \\t]+[đd][iị]nh|(?:blds|bll[đd]|blttds|blhs|bltths|ldn|ltm)(?![\\p{L}\\p{N}])|(?:b[aả]n[ \\t]+)?(?:h[oợ]p[ \\t]+[đd][oồ]ng|h[đd](?![\\p{L}\\p{N}])|ph[uụ][ \\t]+l[uụ]c|[đd]i[eề]u[ \\t]+l[eệ]|th(?:[oỏ]a|o[aả])[ \\t]+thu[aậ]n|quy[ \\t]+ch[eế]|n[oộ]i[ \\t]+quy)|(?:d[uư][oớ]i[ \\t]+[đd][aâ]y|n[eê]u[ \\t]+tr[eê]n|tr[eê]n[ \\t]+[đd][aâ]y|n[aà]y)(?![\\p{L}\\p{N}])|\\d{1,4}\\/)";
const POST_ARTICLE_SUBCLAUSE_SRC =
  "(?:[ \\t]*,?[ \\t]*(?:[đd]i[eể]m[ \\t]+[a-zđ][ \\t]+)?kho[aả]n[ \\t]+\\d+[a-z]?)?";
const CONTRACT_OWN_CLAUSE_RE = new RegExp(
  `(?:[đd]i[eể]m[ \\t]+[a-zđ][ \\t]+)?(?:kho[aả]n[ \\t]+\\d+[a-z]?(?:\\.\\d+)*[ \\t]+)?[đd]i[eề]u[ \\t]+\\d+[a-z]?(?:\\.\\d+)*${POST_ARTICLE_SUBCLAUSE_SRC}[ \\t]*(?:,|c[uủ]a|trong|t[aạ]i|theo)?[ \\t]*(?:(?:b[aả]n[ \\t]+)?(?:h[oợ]p[ \\t]+[đd][oồ]ng|h[đd](?![\\p{L}\\p{N}])|ph[uụ][ \\t]+l[uụ]c|[đd]i[eề]u[ \\t]+l[eệ]|th(?:[oỏ]a|o[aả])[ \\t]+thu[aậ]n|quy[ \\t]+ch[eế]|n[oộ]i[ \\t]+quy)|(?:d[uư][oớ]i[ \\t]+[đd][aâ]y|n[eê]u[ \\t]+tr[eê]n|tr[eê]n[ \\t]+[đd][aâ]y|n[aà]y)(?![\\p{L}\\p{N}]))`,
  "giu"
);
const NEXT_STATUTE_CLAUSE_RE = new RegExp(
  `(?:[đd]i[eể]m[ \\t]+[a-zđ][ \\t]+)?(?:kho[aả]n[ \\t]+\\d+[a-z]?(?:\\.\\d+)*[ \\t]+)?[đd]i[eề]u[ \\t]+\\d+[a-z]?(?:\\.\\d+)*${POST_ARTICLE_SUBCLAUSE_SRC}[ \\t]*(?:,|c[uủ]a)?[ \\t]*(?:b[oộ][ \\t]+lu[aậ]t|lu[aậ]t|ngh[iị][ \\t]+[đd][iị]nh|ngh[iị][ \\t]+quy[eế]t|th[oô]ng[ \\t]+t[uư]|quy[eế]t[ \\t]+[đd][iị]nh|ch[iỉ][ \\t]+th[iị]|ph[aá]p[ \\t]+l[eệ]nh|v[aă]n[ \\t]+b[aả]n[ \\t]+h[oợ]p[ \\t]+nh[aấ]t|hi[eế]n[ \\t]+ph[aá]p|c[oô]ng[ \\t]+[uư][oớ]c|hi[eệ]p[ \\t]+[đd][iị]nh|(?:blds|bll[đd]|blttds|blhs|bltths|ldn|ltm)(?![\\p{L}\\p{N}])|\\d{1,4}\\/)`,
  "giu"
);
// Fail-closed allowlist: attach a trailing article ONLY when followed by end-of-clause/closing punctuation
// (`.`, `,`, `)`, `;`, `:`, `!`, `?`, newline, or end-of-text) or a list continuation (which marks unresolved),
// so trailing articles belonging to abbreviated statutes (`BLDS`, `BLLĐ`, etc.) or other nouns are NEVER mis-attached.
const TRAILING_ARTICLE_BODY_RE = new RegExp(
  `^((?:[ĐđDd]i[eể]m[ \\t]+[a-zđ][ \\t]+)?(?:[Kk]ho[aả]n[ \\t]+\\d+[a-z]?[ \\t]+)?[ĐđDd]i[eề]u[ \\t]+\\d+[a-z]?)(?![\\p{L}\\p{N}])(?=[ \\t]*(?:[).,;:\\n!?]|$|\\.(?=\\d)|(?:v[aà]|ho[aặ]c|[đd][eế]n)(?![\\p{L}\\p{N}])[ \\t]*(?:[đd]i[eể]m|kho[aả]n|[đd]i[eề]u|\\d)|[ \\t]*\\(?(?:[đd]i[eể]m|kho[aả]n)(?![\\p{L}\\p{N}])))(?!(?:\\.\\d+)*${POST_ARTICLE_SUBCLAUSE_SRC}[ \\t]*(?:,|c[uủ]a|trong|t[aạ]i|theo)?[ \\t]*${TRAILING_NON_STATUTE_TARGET})`,
  "iu"
);
const TRAILING_CONTINUATION_RE =
  /^(?:\.\d|[ \t]*\(?(?:[đd]i[eể]m|kho[aả]n)(?![\p{L}\p{N}])|[ \t]*(?:,|;|(?<![\p{L}\p{N}])(?:v[aà]|ho[aặ]c|[đd][eế]n)(?![\p{L}\p{N}])|-|–)[ \t]*(?:[đd]i[eể]m|kho[aả]n|[đd]i[eề]u|\d))/iu;
const TRAILING_ARTICLE_HINT_BODY_RE = new RegExp(
  `^(?:[đd]i[eể]m|kho[aả]n|[đd]i[eề]u)(?![\\p{L}\\p{N}])(?!(?:[ \\t]+[a-zđ\\d.]+)?(?:[ \\t]+(?:kho[aả]n|[đd]i[eề]u)[ \\t]+\\d+[a-z]?(?:\\.\\d+)*)*${POST_ARTICLE_SUBCLAUSE_SRC}[ \\t]*(?:,|c[uủ]a|trong|t[aạ]i|theo)?[ \\t]*${TRAILING_NON_STATUTE_TARGET})`,
  "iu"
);

const CANONICAL_URI_GLOBAL_RE =
  /\b(vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*)\b/gi;

const PREFIXED_TAX_TOKEN_SRC =
  "(?:\\d{10}[-–]\\d{1,6}(?!\\d)|\\d{10}[ \\t]*[-–][ \\t]*0\\d{2}(?![\\d/]|[ \\t.]+\\d)|\\d{10}[ \\t]*[-–][ \\t]*\\d{3}(?!\\d)(?![ \\t]*[\\p{L}/]|[ \\t.]+\\d)|\\d{2,4}(?:[ .]\\d{3,4}){1,3}(?:[-–]\\d{1,6}(?!\\d)|[ \\t]*[-–][ \\t]*0\\d{2}(?![\\d/]|[ \\t.]+\\d))?(?!\\d)|\\d{6,16}(?!\\d))";

const PREFIXED_TAX_LIST_GLOBAL_RE = new RegExp(
  `(?:(?:m[aã]\\s*s[oố]\\s*thu[eế]|mst)(?:\\s+c[aá]\\s+nh[aâ]n)?|c[aă]n\\s*c[uư][oớ]c(?:\\s+c[oô]ng\\s+d[aâ]n)?|ch[uứ]ng\\s*minh\\s+nh[aâ]n\\s+d[aâ]n|(?:s[oố]\\s+)?[đd][iị]nh\\s+danh\\s+c[aá]\\s+nh[aâ]n|cccd|cmnd|tax\\s*(?:code|id)|m[aã]\\s*s[oố]\\s*doanh\\s*nghi[eệ]p|msdn)(?:\\s*\\((?:mst|msdn|cccd|cmnd)\\))?\\s*(?:s[oố]|l[aà])?\\s*[:#-]?\\s*(${PREFIXED_TAX_TOKEN_SRC}(?:[ \\t]*(?:,|;|v[aà]|&)[ \\t]*${PREFIXED_TAX_TOKEN_SRC})*)`,
  "giu"
);
const PREFIXED_TAX_TOKEN_GLOBAL_RE = new RegExp(`(?<!\\d)${PREFIXED_TAX_TOKEN_SRC}`, "gu");

const BARE_TAX_CODE_GLOBAL_RE =
  /(?<!\d)(\d{10}[-–]\d{3}(?!\d)|\d{10}[ \t]*[-–][ \t]*0\d{2}(?![\d/]|[ \t.]+\d)|\d{10}[ \t]*[-–][ \t]*\d{3}(?!\d)(?![ \t]*[\p{L}/]|[ \t.]+\d)|\d{13}(?!\d)|\d{12}(?!\d)|\d{10}(?!\d))/gu;
const NON_TAX_CONTEXT_RE =
  /(?<![\p{L}\p{N}])(?:(?:[đd]i[eệ]n\s*tho[aạ]i|s[đd]t|tel|phone|mobile|hotline|fax|zalo|h[oợ]p\s*[đd][oồ]ng|h[đd]|(?:h[oó]a|ho[aá])\s*[đd][oơ]n|phi[eế]u|s[oố]\s*ti[eề]n|gi[aá]\s*tr[iị])(?![\p{L}\p{N}])(?:\s*s[oố])?\s*[:#-]?\s*|(?:s[oố]\s*t[aà]i\s*kho[aả]n|stk|t[aà]i\s*kho[aả]n|tk|account(?:\s*no\.?)?|iban|swift)(?![\p{L}\p{N}])(?:\s*(?:ng[aâ]n\s+h[aà]ng(?:\s+[\p{L}&.-]{2,20})?|s[oố]|vn[dđ]|usd|eur))*\s*[:#-]?\s*)$/iu;
const NON_TAX_SUFFIX_RE = /^(?:\/|[ \t]*(?:[đd][oồ]ng|vn[dđ]|usd|eur|%)(?![\p{L}\p{N}]))/iu;

const DVCQG_PROCEDURE_GLOBAL_RE =
  /\b([1-9]\.\d{6}(?:\.[A-Z0-9]{1,8})*)\b/g;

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

const NON_ADVERSE_NOTICE_TYPES = new Set(["tax_invoice_suspension_lifted"]);

function isSentenceDelimiter(text, idx) {
  const ch = text[idx];
  if (ch === "\n" || ch === ";" || ch === "!" || ch === "?") {
    return true;
  }
  if (ch === ".") {
    // Do not split on Vietnamese thousands separators or decimal points (e.g. 1.000.000.000)
    const prevIsDigit = idx > 0 && /\d/.test(text[idx - 1]);
    const nextIsDigit = idx + 1 < text.length && /\d/.test(text[idx + 1]);
    return !(prevIsDigit && nextIsDigit);
  }
  return false;
}

function extractEnclosingClause(text, startIdx, endIdx, maxLen = 4000) {
  let left = startIdx;
  while (left > 0 && !isSentenceDelimiter(text, left - 1)) {
    left -= 1;
  }
  let right = endIdx;
  while (right < text.length && !isSentenceDelimiter(text, right)) {
    right += 1;
  }
  if (right < text.length && /[.;!?]/.test(text[right])) {
    right += 1;
  }
  const clause = text.slice(left, right).trim().replace(/\s+/g, " ");
  if (clause.length <= maxLen) {
    return clause;
  }
  return clause.slice(0, maxLen).trim();
}
export const PROCEDURE_LEVELS = Object.freeze(["ministry", "province", "ward"]);
const PROCEDURE_LEVEL_SET = new Set(PROCEDURE_LEVELS);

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
 * Normalizes a Vietnamese taxpayer code input:
 * - Trims whitespace
 * - Normalizes spaced/en-dash branch MST (`0101234567 - 001` -> `0101234567-001`)
 * - Normalizes 13-digit unhyphenated branch MST (`0101234567001` -> `0101234567-001`)
 *
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeTaxCodeInput(value) {
  if (typeof value !== "string") {
    return "";
  }
  const trimmed = value
    .normalize("NFC")
    .replace(/[\u00AD\u001F]/g, "")
    .replace(/[\u2010\u2011\u2012\u2212\u001E]/g, "-")
    .trim()
    .replace(/[ \t]*[-–][ \t]*/, "-")
    .replace(/[ .]+/g, "");
  if (/^\d{13}$/.test(trimmed)) {
    return `${trimmed.slice(0, 10)}-${trimmed.slice(10)}`;
  }
  return trimmed;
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
  return TAX_CODE_RE.test(value.trim());
}

/**
 * Validates a canonical Vietnamese ELI/AKN legal URI (`vn/{doc_type}/{year}/{slug}(/...)`).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidCanonicalUri(value) {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim().toLowerCase();
  if (
    !trimmed ||
    trimmed.length > 240 ||
    trimmed.includes("..") ||
    CONTROL_OR_SPACE_RE.test(trimmed)
  ) {
    return false;
  }
  return CANONICAL_URI_RE.test(trimmed);
}

/**
 * Validates a DVCQG procedure code (e.g., `1.000123`, `2.002043.H26`).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidDvcqgProcedureCode(value) {
  if (typeof value !== "string") {
    return false;
  }
  return DVCQG_CODE_EXACT_RE.test(value.trim());
}

/**
 * Validates a DVCQG procedure code or slug per `docs/openapi-v1.yaml`.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidProcedureCodeOrSlug(value) {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  if (CONTROL_OR_SPACE_RE.test(trimmed)) {
    return false;
  }
  return PROCEDURE_CODE_OR_SLUG_RE.test(trimmed);
}

/**
 * Validates a procedure implementation level (`ministry`, `province`, `ward`).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidProcedureLevel(value) {
  return typeof value === "string" && PROCEDURE_LEVEL_SET.has(value);
}

/**
 * Strict SSRF guard for DOS Legal API base URLs.
 * Pinned strictly to `https://api.dos.ai`, `https://beta-api.dos.ai`, or local
 * loopback `http://127.0.0.1` / `http://localhost` / `http://[::1]` for offline tests.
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
 * Sanitizes an external HTTPS link for safe rendering in the Word Task Pane.
 * Rejects non-HTTPS, credentials, non-default ports, and control/whitespace characters.
 *
 * @param {unknown} url
 * @returns {string | null}
 */
export function sanitizeExternalHttpsUrl(url) {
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
    parsed.username ||
    parsed.password ||
    (parsed.port !== "" && parsed.port !== "443")
  ) {
    return null;
  }

  return parsed.href;
}

/**
 * Validates and sanitizes an official Vietnamese government URL
 * (`*.gov.vn`, `vbpl.vn`, or `quochoi.vn`, HTTPS-only, default port, no userinfo).
 *
 * @param {unknown} url
 * @returns {string | null}
 */
export function sanitizeOfficialGovUrl(url) {
  const safe = sanitizeExternalHttpsUrl(url);
  if (!safe) {
    return null;
  }
  const host = new URL(safe).hostname.toLowerCase();
  if (!host || host.startsWith(".") || host.endsWith(".") || host.includes("..")) {
    return null;
  }
  const isGovVn = host.endsWith(".gov.vn") && host.length > ".gov.vn".length;
  const isAllowedApex =
    ALLOWED_GOV_APEX_HOSTS.has(host) ||
    host.endsWith(".vbpl.vn") ||
    host.endsWith(".quochoi.vn");
  return isGovVn || isAllowedApex ? safe : null;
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
 * Determines whether a document, citation string, or evidence item is a
 * consolidated VBHN (Văn bản hợp nhất) rather than an operative primary statute.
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
  if (docType === "vbhn" || docType === "van_ban_hop_nhat") {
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

  const docNumber =
    typeof doc.doc_number === "string"
      ? doc.doc_number.trim()
      : typeof doc.cited_doc_number === "string"
        ? doc.cited_doc_number.trim()
        : "";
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
 * Separates legal items into operative primary statutes vs consolidated VBHN references.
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
 * Extracts legal citations, VBHN consolidated refs, canonical ELI/AKN URIs,
 * 10/13-digit MST tax codes (plus prefixed 12-digit CCCD), and DVCQG procedure
 * codes from selected Word contract text.
 *
 * @param {unknown} rawText
 * @returns {{
 *   citations: Array<{ raw: string, claimText: string, citedDocNumber: string, citedArticle: string | null, isVbhn: boolean }>,
 *   vbhnCitations: Array<{ raw: string, claimText: string, citedDocNumber: string, citedArticle: string | null, isVbhn: true }>,
 *   canonicalUris: string[],
 *   taxCodes: string[],
 *   ambiguousTaxCodes: string[],
 *   procedureCodes: string[],
 *   truncated: boolean,
 * }}
 */
export function extractContractEntities(rawText) {
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    return {
      citations: [],
      vbhnCitations: [],
      canonicalUris: [],
      taxCodes: [],
      ambiguousTaxCodes: [],
      procedureCodes: [],
      truncated: false,
    };
  }

  // Normalize Unicode NFC, map Word/Office.js typographic hyphens (U+2010..U+2012, U+2212, U+001E),
  // strip soft hyphens (U+00AD, U+001F), map Eth (U+00D0 -> Đ), map Word CR/VT breaks to LF,
  // collapse horizontal whitespace runs, and normalize spaced/en-dash hyphens inside doc-number suffixes.
  const normalizedInput = rawText
    .normalize("NFC")
    .replace(/[\u00AD\u001F]/g, "")
    .replace(/[\u2010\u2011\u2012\u2212\u001E]/g, "-")
    .replace(/\u00D0/g, "Đ")
    .replace(/\u00F0/g, "đ")
    .replace(/\r\n?|[\v\f\u2028\u2029]/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n[ \n]*/g, "\n")
    .replace(
      /(\/(?:N[ĐD]|TT|TTLT|Q[ĐD]|NQ|CT|PL|VBHN)) ?[-–] ?(?=[A-ZĐ])/giu,
      "$1-"
    );
  const truncated = normalizedInput.length > MAX_SCAN_TEXT_LENGTH;
  let text = normalizedInput;
  if (truncated) {
    let cut = MAX_SCAN_TEXT_LENGTH;
    // Move cut back to a whitespace/newline boundary so tokens like `0101234567-001` or `Điều 117` are never split
    while (cut > 0 && !/\s/.test(normalizedInput[cut - 1])) {
      cut -= 1;
    }
    text = normalizedInput.slice(0, cut > 0 ? cut : MAX_SCAN_TEXT_LENGTH);
  }

  // 1. Vietnamese statutory citations & VBHN consolidated references
  const citations = [];
  const seenCitations = new Map();
  let prevCitationEnd = -1;
  STATUTORY_NUMBER_GLOBAL_RE.lastIndex = 0;
  let match;
  while (
    (match = STATUTORY_NUMBER_GLOBAL_RE.exec(text)) !== null &&
    citations.length < MAX_EXTRACTED_ITEMS_PER_KIND
  ) {
    const rawMatch = match[0].trim().replace(/\s+/g, " ");
    const citedDocNumber = match[1].trim().toUpperCase();
    // Strip trailing statute number before extracting article list so e.g. `Điều 4, 123/2020/NĐ-CP` never creates `Điều 123`
    const prefixBeforeDoc = match[0]
      .slice(0, match[0].length - match[1].length)
      .trim()
      .replace(/\s+/g, " ");
    const articleListMatches = Array.from(prefixBeforeDoc.matchAll(ARTICLE_LIST_RE));
    const lastArticleBlock = articleListMatches.at(-1)?.[1] ?? null;

    let citedArticles = [null];
    let hadUnparsedArticle = false;
    if (lastArticleBlock) {
      // Handle `Khoản X và Khoản Y Điều Z` (multiple clauses targeting one article)
      const multiClauseMatch =
        /^([Kk]ho[aả]n\s+\d+[a-z]?(?:\s*(?:,|v[aà]|ho[aặ]c)\s*(?:[Kk]ho[aả]n\s+)?\d+[a-z]?)+)\s+([ĐđDd]i[eề]u\s+\d+[a-z]?)$/iu.exec(
          lastArticleBlock
        );
      // Handle `Điều X đến Điều Y` / `Điều X - Y` range (expand numeric ranges up to 20 articles)
      const rangeMatch =
        /^[ĐđDd]i[eề]u\s+(\d+[a-z]?)\s*(?:[đd][eế]n|-|–)\s*(?:[ĐđDd]i[eề]u\s+)?(\d+[a-z]?)$/iu.exec(
          lastArticleBlock
        );
      if (multiClauseMatch) {
        const clauseNums = Array.from(multiClauseMatch[1].matchAll(/\d+[a-z]?/gi)).map(
          (m) => m[0]
        );
        const targetArt = multiClauseMatch[2].trim();
        citedArticles = clauseNums.map((num) => `Khoản ${num} ${targetArt}`);
      } else if (rangeMatch) {
        const startNum = /^\d+$/.test(rangeMatch[1]) ? Number(rangeMatch[1]) : NaN;
        const endNum = /^\d+$/.test(rangeMatch[2]) ? Number(rangeMatch[2]) : NaN;
        if (
          Number.isInteger(startNum) &&
          Number.isInteger(endNum) &&
          endNum >= startNum &&
          endNum - startNum <= 20
        ) {
          citedArticles = [];
          for (let n = startNum; n <= endNum; n += 1) {
            citedArticles.push(`Điều ${n}`);
          }
        } else {
          citedArticles = [`Điều ${rangeMatch[1]}`, `Điều ${rangeMatch[2]}`];
          hadUnparsedArticle = true;
        }
      } else {
        const segments = lastArticleBlock
          .split(/\s*(?:,|(?<![\p{L}\p{N}])(?:v[aà]|ho[aặ]c)(?![\p{L}\p{N}]))\s*/iu)
          .map((seg) => seg.trim())
          .filter(Boolean);
        const parsed = [];
        for (const seg of segments) {
          const pairMatch =
            /^(?:([ĐđDd]i[eể]m\s+[a-zđ])\s+)?(?:([Kk]ho[aả]n\s+\d+[a-z]?)\s+)?(?:[ĐđDd]i[eề]u\s+)?(\d+[a-z]?)$/iu.exec(
              seg
            );
          if (pairMatch) {
            const prefixParts = [pairMatch[1], pairMatch[2]].filter(Boolean);
            parsed.push(
              prefixParts.length > 0
                ? `${prefixParts.join(" ")} Điều ${pairMatch[3]}`
                : `Điều ${pairMatch[3]}`
            );
          } else {
            hadUnparsedArticle = true;
          }
        }
        if (parsed.length > 0) {
          citedArticles = parsed;
        } else {
          hadUnparsedArticle = true;
        }
      }
    }

    // Guard against doc-type/number suffix mismatch (e.g. `Điều 5 Nghị định ... của Luật ... 59/2020/QH14` or `Điều 10 Luật ... 2020, 01/2021/NĐ-CP`)
    const leadingDocTypeMatch =
      /(?:^|\s)(b[oộ]\s+lu[aậ]t|lu[aậ]t|ngh[iị]\s+[đd][iị]nh|th[oô]ng\s+t[uư]|quy[eế]t\s+[đd][iị]nh)(?![\p{L}\p{N}])/iu.exec(
        prefixBeforeDoc
      );
    if (leadingDocTypeMatch && citedArticles[0] !== null) {
      const lt = leadingDocTypeMatch[1].toLowerCase();
      const mismatch =
        (/(?:b[oộ]\s+)?lu[aậ]t/.test(lt) &&
          !/\/QH\d+\b/i.test(citedDocNumber) &&
          !isConsolidatedVbhn(citedDocNumber)) ||
        (/ngh[iị]\s+[đd][iị]nh/.test(lt) && !/\/N[ĐD]-CP\b/i.test(citedDocNumber)) ||
        (/th[oô]ng\s+t[uư]/.test(lt) && !/\/TT(?:LT)?-/i.test(citedDocNumber)) ||
        (/quy[eế]t\s+[đd][iị]nh/.test(lt) && !/\/Q[ĐD]-/i.test(citedDocNumber));
      if (mismatch) {
        citedArticles = [null];
        hadUnparsedArticle = true;
      } else if (
        /(?:s[uử]a\s+[đd][oổ]i|b[oổ]\s+sung|c[uủ]a)\s+(?:[^.;\n]{0,40}\s+)?(?<!ph[aá]p\s)(?:b[oộ]\s+)?lu[aậ]t(?!\s+s[uư](?![\p{L}\p{N}]))/iu.test(
          prefixBeforeDoc
        )
      ) {
        // Amending-law title mentioning another Law (e.g. `Luật sửa đổi, bổ sung ... của Luật Doanh nghiệp số 59/2020/QH14`):
        // fail-closed by flagging `articleUnresolved` so the reviewer confirms whether the number is the amending or base law.
        hadUnparsedArticle = true;
      }
    }

    // Guard against document-first comma ambiguity: e.g. `Luật 59/2020/QH14 [date/issuer/alias], Điều 10, Nghị định 123/2020/NĐ-CP`
    // where `Điều 10,` sits in the gap after the previous statute (without `và`/`hoặc`) and before a comma-joined statute.
    if (
      prevCitationEnd >= 0 &&
      citedArticles[0] !== null &&
      /[đd]i[eề]u\s+\d+[a-z]?\s*,/iu.test(prefixBeforeDoc)
    ) {
      const gapFromPrev = text.slice(prevCitationEnd, match.index);
      const isAmbiguousDocFirstGap =
        gapFromPrev.length <= 120 &&
        !/[\n.;!?]/.test(gapFromPrev) &&
        !/(?<![\p{L}\p{N}])(?:v[aà]|ho[aặ]c)(?![\p{L}\p{N}])/iu.test(gapFromPrev);
      if (isAmbiguousDocFirstGap) {
        citedArticles = [null];
        hadUnparsedArticle = true;
        if (citations.length > 0) {
          citations[citations.length - 1].articleUnresolved = true;
        }
      }
    }
    prevCitationEnd = match.index + match[0].length;

    // Always inspect the trailing same-line text after the document number (supporting optional defined-term alias,
    // `ngày ...`, issuer, `quy định tại`, `,`, `và`) whether or not a leading article was found.
    let afterMatch = text.slice(
      match.index + match[0].length,
      match.index + match[0].length + 160
    );
    // Strip a leading parenthetical defined-term alias like `(Luật Doanh nghiệp)` or `(sau đây gọi là "Luật Doanh nghiệp")`
    // as long as it does NOT contain a doc number `/` or an article reference (`Điều`/`Khoản`/`Điểm`).
    const aliasParenMatch = /^[ \t]*\(([^()\n/]{1,80})\)/.exec(afterMatch);
    if (
      aliasParenMatch &&
      !/(?<![\p{L}\p{N}])(?:[đd]i[eể]m|kho[aả]n|[đd]i[eề]u)(?![\p{L}\p{N}])/iu.test(
        aliasParenMatch[1]
      )
    ) {
      afterMatch = afterMatch.slice(aliasParenMatch[0].length);
    }
    const skipMatch = TRAILING_PREFIX_SKIP_RE.exec(afterMatch);
    const afterPrefix = skipMatch ? afterMatch.slice(skipMatch[0].length) : afterMatch;
    const trailingMatch = TRAILING_ARTICLE_BODY_RE.exec(afterPrefix);
    if (trailingMatch) {
      const trailingArt = trailingMatch[1].trim().replace(/\s+/g, " ");
      if (citedArticles.length === 1 && citedArticles[0] === null) {
        citedArticles = [trailingArt];
      } else {
        citedArticles.push(trailingArt);
      }
      const remainderAfterTrailing = afterPrefix.slice(trailingMatch[0].length);
      if (TRAILING_CONTINUATION_RE.test(remainderAfterTrailing)) {
        hadUnparsedArticle = true;
      }
    } else if (TRAILING_ARTICLE_HINT_BODY_RE.test(afterPrefix)) {
      hadUnparsedArticle = true;
    } else {
      // Fail-closed same-clause fallback: if any non-contract, non-next-statute `Điều|Khoản \d` appears
      // later in the same clause before a sentence end or next statute reference, flag `articleUnresolved`.
      const sameClauseRest = afterMatch
        .replace(CONTRACT_OWN_CLAUSE_RE, "")
        .replace(NEXT_STATUTE_CLAUSE_RE, "")
        .split(
          /(?:\n|;|(?!(?<=\d)\.(?=\d))\.|\/|(?<![\p{L}\p{N}])(?:ngh[iị]\s+[đd][iị]nh|th[oô]ng\s+t[uư]|quy[eế]t\s+[đd][iị]nh|b[oộ]\s+lu[aậ]t|lu[aậ]t)(?![\p{L}\p{N}]))/iu
        )[0];
      if (UNRESOLVED_ARTICLE_HINT_RE.test(sameClauseRest)) {
        hadUnparsedArticle = true;
      }
    }

    const claimText =
      extractEnclosingClause(text, match.index, match.index + match[0].length) ||
      rawMatch;
    const isVbhn = isConsolidatedVbhn(rawMatch) || isConsolidatedVbhn(citedDocNumber);

    // Fail-closed: inspect text before this match (without splitting on `;` or digit-dot-digit `.` like `Điều 5.2`),
    // stripping contract own-clause references so `Theo Điều 8 của Hợp đồng này và Luật ...` does not false-flag.
    const rawBefore = text.slice(Math.max(0, match.index - 120), match.index);
    const clauseBeforeMatch = (
      rawBefore.split(/(?:\n|\/|(?!(?<=\d)\.(?=\d))\.)/g).at(-1) ?? ""
    ).replace(CONTRACT_OWN_CLAUSE_RE, "");
    const articleUnresolved =
      hadUnparsedArticle ||
      (citedArticles.length === 1 &&
        citedArticles[0] === null &&
        UNRESOLVED_ARTICLE_HINT_RE.test(clauseBeforeMatch)) ||
      PRECEDING_ARTICLE_LIST_HINT_RE.test(clauseBeforeMatch);

    for (const citedArticle of citedArticles) {
      if (citations.length >= MAX_EXTRACTED_ITEMS_PER_KIND) break;
      const dedupKey = `${citedDocNumber}|${(citedArticle ?? "").toLowerCase()}|${claimText.toLowerCase()}`;
      const existing = seenCitations.get(dedupKey);
      if (existing) {
        if (articleUnresolved) {
          existing.articleUnresolved = true;
        }
        continue;
      }
      const entry = {
        raw: rawMatch,
        claimText,
        citedDocNumber,
        citedArticle,
        articleUnresolved,
        isVbhn,
      };
      seenCitations.set(dedupKey, entry);
      citations.push(entry);
    }
  }

  const vbhnCitations = citations.filter((item) => item.isVbhn);

  // 2. Canonical ELI/AKN URIs
  const canonicalUris = [];
  const seenUris = new Set();
  CANONICAL_URI_GLOBAL_RE.lastIndex = 0;
  while (
    (match = CANONICAL_URI_GLOBAL_RE.exec(text)) !== null &&
    canonicalUris.length < MAX_EXTRACTED_ITEMS_PER_KIND
  ) {
    const uri = match[1].trim().toLowerCase();
    if (!seenUris.has(uri) && isValidCanonicalUri(uri)) {
      seenUris.add(uri);
      canonicalUris.push(uri);
    }
  }

  // 3. Vietnamese 10-digit / 13-digit MST tax codes & prefixed 12-digit CCCD
  // Pass 3a: Explicitly prefixed labels (supports connectors like `(MST):`, `số:`, `là` and comma/`và`-separated lists).
  const taxCodes = [];
  const seenTaxCodes = new Set();
  const ambiguousTaxCodes = [];
  const seenAmbiguous = new Set();
  const prefixedSpans = [];

  PREFIXED_TAX_LIST_GLOBAL_RE.lastIndex = 0;
  while (
    (match = PREFIXED_TAX_LIST_GLOBAL_RE.exec(text)) !== null &&
    taxCodes.length < MAX_EXTRACTED_ITEMS_PER_KIND
  ) {
    prefixedSpans.push([match.index, match.index + match[0].length]);
    const listSegment = match[1];
    const tokens = listSegment.match(PREFIXED_TAX_TOKEN_GLOBAL_RE) ?? [];
    for (const rawToken of tokens) {
      if (taxCodes.length >= MAX_EXTRACTED_ITEMS_PER_KIND) break;
      const normalizedToken = normalizeTaxCodeInput(rawToken);
      if (!isValidTaxCode(normalizedToken)) {
        // Malformed labelled code (e.g. 9-digit or 11-digit typo): flag in ambiguousTaxCodes, never truncate!
        if (
          !seenAmbiguous.has(normalizedToken) &&
          ambiguousTaxCodes.length < MAX_EXTRACTED_ITEMS_PER_KIND
        ) {
          seenAmbiguous.add(normalizedToken);
          ambiguousTaxCodes.push(normalizedToken);
        }
        continue;
      }
      if (!seenTaxCodes.has(normalizedToken)) {
        seenTaxCodes.add(normalizedToken);
        taxCodes.push(normalizedToken);
      }
    }
  }

  // Pass 3b: Unprefixed 10-digit / 10-3 codes.
  // 10-digit numbers starting with 03/05/07/08/09 without an explicit tax label could be
  // either an HCMC/provincial MST (e.g. 03...) or a VN mobile number:
  // - If immediately preceded by a phone or bank-account label, skip.
  // - Otherwise record in `ambiguousTaxCodes` so the UI warns the reviewer (fail-closed).
  BARE_TAX_CODE_GLOBAL_RE.lastIndex = 0;
  while (
    (match = BARE_TAX_CODE_GLOBAL_RE.exec(text)) !== null &&
    taxCodes.length < MAX_EXTRACTED_ITEMS_PER_KIND
  ) {
    const start = match.index;
    const end = start + match[0].length;
    if (prefixedSpans.some(([s, e]) => start < e && end > s)) {
      continue;
    }
    const rawBare = match[1];
    const code = normalizeTaxCodeInput(rawBare);
    if (seenTaxCodes.has(code)) {
      continue;
    }
    const prefixWindow = text.slice(Math.max(0, match.index - 40), match.index);
    const suffixWindow = text.slice(end, Math.min(text.length, end + 16));
    if (NON_TAX_CONTEXT_RE.test(prefixWindow) || NON_TAX_SUFFIX_RE.test(suffixWindow)) {
      continue;
    }
    // Unlabelled 12-digit (potential CCCD) or 13-digit (potential branch MST): flag in ambiguousTaxCodes
    if (/^\d{12,13}$/.test(rawBare)) {
      if (
        !seenAmbiguous.has(code) &&
        ambiguousTaxCodes.length < MAX_EXTRACTED_ITEMS_PER_KIND
      ) {
        seenAmbiguous.add(code);
        ambiguousTaxCodes.push(code);
      }
      continue;
    }
    const looksLikePhoneOrHcmcMst =
      code.length === 10 && /^(?:03|05|07|08|09)\d{8}$/.test(code);
    if (looksLikePhoneOrHcmcMst) {
      if (
        !seenAmbiguous.has(code) &&
        ambiguousTaxCodes.length < MAX_EXTRACTED_ITEMS_PER_KIND
      ) {
        seenAmbiguous.add(code);
        ambiguousTaxCodes.push(code);
      }
      continue;
    }
    if (isValidTaxCode(code)) {
      seenTaxCodes.add(code);
      taxCodes.push(code);
    }
  }

  // 4. DVCQG Administrative Procedure Codes (e.g. 1.000123, 2.002043.H26)
  const procedureCodes = [];
  const seenProcedures = new Set();
  DVCQG_PROCEDURE_GLOBAL_RE.lastIndex = 0;
  while (
    (match = DVCQG_PROCEDURE_GLOBAL_RE.exec(text)) !== null &&
    procedureCodes.length < MAX_EXTRACTED_ITEMS_PER_KIND
  ) {
    const code = match[1].trim();
    if (!seenProcedures.has(code) && isValidDvcqgProcedureCode(code)) {
      seenProcedures.add(code);
      procedureCodes.push(code);
    }
  }

  return {
    citations,
    vbhnCitations,
    canonicalUris,
    taxCodes,
    ambiguousTaxCodes,
    procedureCodes,
    truncated,
  };
}

/**
 * Fail-closed business/counterparty MST risk gate classifier.
 * - `REFUSE` on missing/invalid payload, `revoked`, `seller_not_found`, or `insufficient_evidence`.
 * - `HOLD` on high/critical/suspended/inactive/ceased/adverse status, adverse tax status codes,
 *   degraded profile, unapproved Gate 4 regime, active/high adverse signals, or unrecognized status.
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
  const upcomingNotices = [
    ...(Array.isArray(riskPayload.upcoming_notices)
      ? riskPayload.upcoming_notices
      : []),
    ...(Array.isArray(nestedSummary?.upcoming_notices)
      ? nestedSummary.upcoming_notices
      : []),
  ];
  const fuzzyCandidates = [
    ...(Array.isArray(riskPayload.fuzzy_candidates)
      ? riskPayload.fuzzy_candidates
      : []),
    ...(Array.isArray(nestedSummary?.fuzzy_candidates)
      ? nestedSummary.fuzzy_candidates
      : []),
  ];
  const warnings = Array.isArray(riskPayload.warnings) ? riskPayload.warnings : [];

  const primaryStatus = statusFields[0]?.[1] ?? taxpayerStatuses[0] ?? "unknown";

  // 1. REFUSE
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

  // 2. HOLD (fail-closed)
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
    const noticeType = norm(sig.notice_type);
    if (noticeType && NON_ADVERSE_NOTICE_TYPES.has(noticeType)) {
      return false;
    }
    const sev = norm(sig.severity);
    if (sev === "high" || sev === "critical" || sev === "adverse") return true;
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

  // 3. Fail-closed on unrecognized status or non-active taxpayer status / code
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
  const unrecognizedTaxpayerStatuses = taxpayerStatuses.filter(
    (val) => !ACTIVE_TAXPAYER_STATUSES.has(val)
  );
  const unrecognizedTaxStatusCodes = taxStatusCodes.filter(
    (code) => code !== "00"
  );
  if (
    unrecognizedTaxpayerStatuses.length > 0 ||
    unrecognizedTaxStatusCodes.length > 0
  ) {
    return {
      decision: "HOLD",
      status:
        unrecognizedTaxpayerStatuses[0] ??
        unrecognizedTaxStatusCodes[0] ??
        primaryStatus,
      reasons: [
        ...unrecognizedTaxpayerStatuses.map(
          (val) => `Unrecognized or unverified taxpayer_status="${val}" (fail-closed).`
        ),
        ...unrecognizedTaxStatusCodes.map(
          (code) => `Unrecognized or unverified tax_status_code="${code}" (fail-closed).`
        ),
      ],
    };
  }

  // 4. WARN
  const warnReasons = [];
  for (const [field, val] of statusFields) {
    if (WARN_STATUSES.has(val)) {
      warnReasons.push(`Field ${field} is "${val}".`);
    }
  }
  const nonExemptSignals = confirmedSignals.filter((sig) => {
    if (!sig || typeof sig !== "object") return true;
    const noticeType = norm(sig.notice_type);
    return !(noticeType && NON_ADVERSE_NOTICE_TYPES.has(noticeType));
  });
  if (nonExemptSignals.length > 0) {
    warnReasons.push(
      `Detected ${nonExemptSignals.length} confirmed risk signal(s) requiring review.`
    );
  }
  if (upcomingNotices.length > 0) {
    warnReasons.push(
      `Detected ${upcomingNotices.length} upcoming adverse notice(s) requiring review.`
    );
  }
  if (fuzzyCandidates.length > 0) {
    warnReasons.push(
      `Detected ${fuzzyCandidates.length} fuzzy match candidate(s) requiring manual verification.`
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

  // 5. ALLOW only when explicitly verified active/clean with taxpayer status or "00" tax_status_code
  const hasExplicitTaxpayerConfirmation =
    taxpayerStatuses.length > 0 || taxStatusCodes.length > 0;
  const allTaxpayerActive =
    hasExplicitTaxpayerConfirmation &&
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
 * Classifies a citation verification verdict string into UI severity (`ok` | `warn` | `danger`).
 *
 * @param {unknown} verdict
 * @returns {"ok" | "warn" | "danger"}
 */
export function classifyCitationVerdict(verdict) {
  const norm = typeof verdict === "string" ? verdict.trim().toLowerCase() : "";
  if (norm === "supported") {
    return "ok";
  }
  if (norm === "partially_supported") {
    return "warn";
  }
  return "danger";
}

/**
 * Fail-closed classifier for a full `VerifyCitationResponse` payload.
 * Returns `ok` ("VERIFIED") ONLY when all four conditions hold:
 * 1. `verdict === "supported"`
 * 2. `citation_exists === true`
 * 3. `effective_on_date === true`
 * 4. `evidence_pack?.confidence !== "insufficient_evidence"`
 *
 * @param {unknown} payload
 * @returns {{ severity: "ok" | "warn" | "danger", label: string }}
 */
export function classifyCitationResult(
  payload,
  { articleUnresolved = false } = {}
) {
  if (!payload || typeof payload !== "object") {
    return { severity: "danger", label: "INVALID" };
  }

  const verdict =
    typeof payload.verdict === "string" ? payload.verdict.trim().toLowerCase() : "";
  const confidence =
    typeof payload.evidence_pack?.confidence === "string"
      ? payload.evidence_pack.confidence.trim().toLowerCase()
      : "";

  if (payload.citation_exists !== true) {
    return { severity: "danger", label: "NOT FOUND" };
  }
  if (payload.effective_on_date === false) {
    return {
      severity: "danger",
      label: verdict === "expired" ? "EXPIRED" : "NOT EFFECTIVE ON DATE",
    };
  }
  if (confidence === "insufficient_evidence") {
    return { severity: "danger", label: "INSUFFICIENT EVIDENCE" };
  }
  if (verdict === "supported" && payload.effective_on_date === true) {
    if (payload.is_vbhn === true) {
      return { severity: "warn", label: "VBHN REFERENCE ONLY" };
    }
    if (articleUnresolved) {
      return { severity: "warn", label: "ARTICLE UNRESOLVED" };
    }
    return { severity: "ok", label: "VERIFIED" };
  }
  if (verdict === "supported" && payload.effective_on_date === null) {
    return { severity: "warn", label: "UNVERIFIED DATE" };
  }
  if (verdict === "partially_supported") {
    return { severity: "warn", label: "PARTIALLY SUPPORTED" };
  }
  return {
    severity: "danger",
    label: (verdict || "UNVERIFIED").toUpperCase(),
  };
}

/**
 * Classifies an effectiveness status into UI severity (`ok` | `warn` | `danger`).
 *
 * @param {unknown} status
 * @returns {"ok" | "warn" | "danger"}
 */
export function classifyEffectivenessStatus(status) {
  const norm = typeof status === "string" ? status.trim().toLowerCase() : "";
  if (norm === "effective") {
    return "ok";
  }
  if (norm === "amended" || norm === "not_yet_effective") {
    return "warn";
  }
  return "danger";
}

/**
 * Formats a concise, secret-redacted plain-text Word review comment summarizing
 * verification findings, VBHN warnings, and mandatory non-legal-advice disclaimer.
 *
 * @param {{
 *   lang?: "vi" | "en",
 *   heading: string,
 *   lines?: string[],
 *   hasVbhn?: boolean,
 * }} options
 * @returns {string}
 */
export function formatWordCommentText({
  lang = "vi",
  heading,
  lines = [],
  hasVbhn = false,
} = {}) {
  const locale = lang === "en" ? "en" : "vi";
  const parts = [`[Luat.app] ${String(heading ?? "").trim()}`];
  for (const line of Array.isArray(lines) ? lines : []) {
    const clean = String(line ?? "").trim();
    if (clean) {
      parts.push(`- ${clean}`);
    }
  }
  if (hasVbhn) {
    parts.push(`! ${VBHN_WARNINGS[locale]}`);
  }
  parts.push(`* ${LEGAL_DISCLAIMERS[locale]}`);
  return redactSecrets(parts.join("\n"));
}

// ============================================================================
// Corporate Legal Playbook Engine (Declarative, Zero-RegExp / ReDoS-Safe)
// ============================================================================

export const PLAYBOOK_CATEGORIES = Object.freeze([
  "nda",
  "saas",
  "cross_border_licensing",
  "fct_tax",
  "pdpa",
  "ip_ownership",
  "governing_law_arbitration",
]);

export const PLAYBOOK_SEVERITIES = Object.freeze(["high", "medium", "low"]);
export const PLAYBOOK_MODES = Object.freeze(["risk_pattern", "missing_safeguard"]);
export const MAX_PLAYBOOK_RULES = 100;
export const MAX_PLAYBOOK_PHRASES_PER_LIST = 40;
export const MAX_PLAYBOOK_PHRASE_LENGTH = 200;

const PLAYBOOK_CATEGORY_SET = new Set(PLAYBOOK_CATEGORIES);
const PLAYBOOK_SEVERITY_SET = new Set(PLAYBOOK_SEVERITIES);
const PLAYBOOK_MODE_SET = new Set(PLAYBOOK_MODES);
const PLAYBOOK_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const PLAYBOOK_RULE_ID_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
const PLAYBOOK_VERSION_RE = /^\d+\.\d+\.\d+$/;
const SINGLE_WORD_CHAR_RE = /[\p{L}\p{N}]/u;
const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const ALLOWED_PLAYBOOK_KEYS = new Set([
  "$schema",
  "schema_version",
  "id",
  "version",
  "name",
  "description",
  "disclaimers",
  "categories",
  "rules",
]);
const ALLOWED_RULE_KEYS = new Set([
  "id",
  "category",
  "severity",
  "mode",
  "title",
  "match",
  "risk_summary",
  "redline_suggestion",
  "checklist",
  "statutory_refs",
]);
const ALLOWED_MATCH_KEYS = new Set([
  "any_phrases",
  "all_phrases",
  "require_any_risk_signals",
  "trigger_clause_all_groups",
  "unless_any_phrases",
  "unless_clause_all_groups",
  "allow_exclusion_safeguard",
  "party_scoped_safeguard",
  "numeric_percent_above",
]);
const ALLOWED_NUMERIC_PERCENT_KEYS = new Set(["context_any_phrases", "threshold"]);
const ALLOWED_STATUTORY_REF_KEYS = new Set([
  "doc_number",
  "article",
  "canonical_uri",
  "note",
]);

function checkAllowedKeys(obj, allowedSet, pathLabel, errors) {
  for (const key of Object.keys(obj)) {
    if (!allowedSet.has(key)) {
      errors.push(`${pathLabel} contains unexpected property "${key}".`);
    }
  }
}

const SEVERITY_ORDER = Object.freeze({
  high: 0,
  medium: 1,
  low: 2,
});

function hasOwnForbiddenKey(obj) {
  if (!obj || typeof obj !== "object") return false;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) return true;
  }
  return false;
}

function isNonEmptyBilingualText(value) {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    !hasOwnForbiddenKey(value) &&
    typeof value.vi === "string" &&
    value.vi.trim().length > 0 &&
    typeof value.en === "string" &&
    value.en.trim().length > 0
  );
}

function validatePhraseList(list, fieldPath, errors, { required = false } = {}) {
  if (list === undefined) {
    if (required) {
      errors.push(`${fieldPath} is required and must be a non-empty array of phrases.`);
    }
    return;
  }
  if (!Array.isArray(list) || list.length === 0) {
    errors.push(`${fieldPath} must be a non-empty array of phrases.`);
    return;
  }
  if (list.length > MAX_PLAYBOOK_PHRASES_PER_LIST) {
    errors.push(`${fieldPath} exceeds maximum of ${MAX_PLAYBOOK_PHRASES_PER_LIST} phrases.`);
    return;
  }
  for (let i = 0; i < list.length; i += 1) {
    const phrase = list[i];
    if (typeof phrase !== "string") {
      errors.push(`${fieldPath}[${i}] must be a string.`);
      continue;
    }
    const trimmed = phrase.trim();
    if (trimmed.length < 2 || trimmed.length > MAX_PLAYBOOK_PHRASE_LENGTH) {
      errors.push(
        `${fieldPath}[${i}] length must be between 2 and ${MAX_PLAYBOOK_PHRASE_LENGTH} characters.`
      );
    }
  }
}

/**
 * Strictly validates a declarative Corporate Legal Playbook JSON object.
 * Rejects malformed schemas, oversized rule/phrase counts, and prototype-pollution keys.
 *
 * @param {unknown} playbook
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validatePlaybook(playbook) {
  const errors = [];
  if (!playbook || typeof playbook !== "object" || Array.isArray(playbook)) {
    return { valid: false, errors: ["Playbook must be a JSON object."] };
  }
  if (hasOwnForbiddenKey(playbook)) {
    errors.push("Playbook contains forbidden object key.");
  }
  checkAllowedKeys(playbook, ALLOWED_PLAYBOOK_KEYS, "playbook", errors);
  if (playbook.schema_version !== "1.0.0") {
    errors.push('Playbook schema_version must be "1.0.0".');
  }
  if (typeof playbook.id !== "string" || !PLAYBOOK_ID_RE.test(playbook.id)) {
    errors.push("Playbook id must be a lowercase slug (2..64 chars).");
  }
  if (typeof playbook.version !== "string" || !PLAYBOOK_VERSION_RE.test(playbook.version)) {
    errors.push("Playbook version must be a semver string (e.g. 1.0.0).");
  }
  if (!isNonEmptyBilingualText(playbook.name)) {
    errors.push("Playbook name must include non-empty vi and en strings.");
  }
  if (!isNonEmptyBilingualText(playbook.description)) {
    errors.push("Playbook description must include non-empty vi and en strings.");
  }
  if (!isNonEmptyBilingualText(playbook.disclaimers)) {
    errors.push("Playbook disclaimers must include non-empty vi and en strings.");
  }

  if (!Array.isArray(playbook.categories) || playbook.categories.length === 0) {
    errors.push("Playbook categories must be a non-empty array.");
  } else {
    for (const cat of playbook.categories) {
      if (!PLAYBOOK_CATEGORY_SET.has(cat)) {
        errors.push(`Unsupported playbook category: ${String(cat)}`);
      }
    }
  }

  if (!Array.isArray(playbook.rules) || playbook.rules.length === 0) {
    errors.push("Playbook rules must be a non-empty array.");
  } else if (playbook.rules.length > MAX_PLAYBOOK_RULES) {
    errors.push(`Playbook rules exceeds maximum of ${MAX_PLAYBOOK_RULES} rules.`);
  } else {
    const seenRuleIds = new Set();
    for (let idx = 0; idx < playbook.rules.length; idx += 1) {
      const rule = playbook.rules[idx];
      const prefix = `rules[${idx}]`;
      if (!rule || typeof rule !== "object" || Array.isArray(rule) || hasOwnForbiddenKey(rule)) {
        errors.push(`${prefix} must be a valid object.`);
        continue;
      }
      checkAllowedKeys(rule, ALLOWED_RULE_KEYS, prefix, errors);
      if (typeof rule.id !== "string" || !PLAYBOOK_RULE_ID_RE.test(rule.id)) {
        errors.push(`${prefix}.id must be a lowercase slug (3..64 chars).`);
      } else if (seenRuleIds.has(rule.id)) {
        errors.push(`Duplicate rule id: ${rule.id}`);
      } else {
        seenRuleIds.add(rule.id);
      }
      if (!PLAYBOOK_CATEGORY_SET.has(rule.category)) {
        errors.push(`${prefix}.category is invalid: ${String(rule.category)}`);
      }
      if (!PLAYBOOK_SEVERITY_SET.has(rule.severity)) {
        errors.push(`${prefix}.severity must be high, medium, or low.`);
      }
      if (!PLAYBOOK_MODE_SET.has(rule.mode)) {
        errors.push(`${prefix}.mode must be risk_pattern or missing_safeguard.`);
      }
      if (!isNonEmptyBilingualText(rule.title)) {
        errors.push(`${prefix}.title must include non-empty vi and en strings.`);
      }
      if (!isNonEmptyBilingualText(rule.risk_summary)) {
        errors.push(`${prefix}.risk_summary must include non-empty vi and en strings.`);
      }
      if (!isNonEmptyBilingualText(rule.redline_suggestion)) {
        errors.push(`${prefix}.redline_suggestion must include non-empty vi and en strings.`);
      }
      if (
        !rule.checklist ||
        typeof rule.checklist !== "object" ||
        !Array.isArray(rule.checklist.vi) ||
        rule.checklist.vi.length === 0 ||
        !Array.isArray(rule.checklist.en) ||
        rule.checklist.en.length === 0 ||
        !rule.checklist.vi.every((item) => typeof item === "string" && item.trim().length > 0) ||
        !rule.checklist.en.every((item) => typeof item === "string" && item.trim().length > 0)
      ) {
        errors.push(`${prefix}.checklist must include non-empty vi and en string arrays.`);
      }

      if (!rule.match || typeof rule.match !== "object" || Array.isArray(rule.match) || hasOwnForbiddenKey(rule.match)) {
        errors.push(`${prefix}.match must be an object.`);
      } else {
        checkAllowedKeys(rule.match, ALLOWED_MATCH_KEYS, `${prefix}.match`, errors);
        validatePhraseList(rule.match.any_phrases, `${prefix}.match.any_phrases`, errors, {
          required: true,
        });
        validatePhraseList(rule.match.all_phrases, `${prefix}.match.all_phrases`, errors);
        validatePhraseList(
          rule.match.require_any_risk_signals,
          `${prefix}.match.require_any_risk_signals`,
          errors
        );
        if (rule.match.trigger_clause_all_groups !== undefined) {
          const groups = rule.match.trigger_clause_all_groups;
          if (!Array.isArray(groups) || groups.length === 0 || groups.length > 5) {
            errors.push(`${prefix}.match.trigger_clause_all_groups must be an array of 1..5 phrase groups.`);
          } else {
            for (let g = 0; g < groups.length; g += 1) {
              validatePhraseList(
                groups[g],
                `${prefix}.match.trigger_clause_all_groups[${g}]`,
                errors,
                { required: true }
              );
            }
          }
        }
        validatePhraseList(
          rule.match.unless_any_phrases,
          `${prefix}.match.unless_any_phrases`,
          errors
        );
        if (rule.match.unless_clause_all_groups !== undefined) {
          const groups = rule.match.unless_clause_all_groups;
          if (!Array.isArray(groups) || groups.length === 0 || groups.length > 5) {
            errors.push(`${prefix}.match.unless_clause_all_groups must be an array of 1..5 phrase groups.`);
          } else {
            for (let g = 0; g < groups.length; g += 1) {
              validatePhraseList(
                groups[g],
                `${prefix}.match.unless_clause_all_groups[${g}]`,
                errors,
                { required: true }
              );
            }
          }
        }
        if (
          rule.match.allow_exclusion_safeguard !== undefined &&
          typeof rule.match.allow_exclusion_safeguard !== "boolean"
        ) {
          errors.push(`${prefix}.match.allow_exclusion_safeguard must be a boolean.`);
        }
        if (
          rule.match.party_scoped_safeguard !== undefined &&
          typeof rule.match.party_scoped_safeguard !== "boolean"
        ) {
          errors.push(`${prefix}.match.party_scoped_safeguard must be a boolean.`);
        }
        if (rule.match.numeric_percent_above !== undefined) {
          const npa = rule.match.numeric_percent_above;
          if (!npa || typeof npa !== "object" || Array.isArray(npa) || hasOwnForbiddenKey(npa)) {
            errors.push(`${prefix}.match.numeric_percent_above must be an object.`);
          } else {
            checkAllowedKeys(
              npa,
              ALLOWED_NUMERIC_PERCENT_KEYS,
              `${prefix}.match.numeric_percent_above`,
              errors
            );
            validatePhraseList(
              npa.context_any_phrases,
              `${prefix}.match.numeric_percent_above.context_any_phrases`,
              errors,
              { required: true }
            );
            if (
              typeof npa.threshold !== "number" ||
              !Number.isFinite(npa.threshold) ||
              npa.threshold < 0 ||
              npa.threshold > 100
            ) {
              errors.push(
                `${prefix}.match.numeric_percent_above.threshold must be a finite number between 0 and 100.`
              );
            }
          }
        }
      }

      if (!Array.isArray(rule.statutory_refs) || rule.statutory_refs.length === 0) {
        errors.push(`${prefix}.statutory_refs must be a non-empty array.`);
      } else {
        for (let r = 0; r < rule.statutory_refs.length; r += 1) {
          const ref = rule.statutory_refs[r];
          if (ref && typeof ref === "object" && !Array.isArray(ref)) {
            checkAllowedKeys(ref, ALLOWED_STATUTORY_REF_KEYS, `${prefix}.statutory_refs[${r}]`, errors);
          }
          if (
            !ref ||
            typeof ref !== "object" ||
            typeof ref.doc_number !== "string" ||
            ref.doc_number.trim().length < 2 ||
            !isNonEmptyBilingualText(ref.note)
          ) {
            errors.push(`${prefix}.statutory_refs[${r}] must include doc_number and bilingual note.`);
          }
          if (ref?.canonical_uri !== undefined && !isValidCanonicalUri(ref.canonical_uri)) {
            errors.push(`${prefix}.statutory_refs[${r}].canonical_uri is invalid.`);
          }
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

const VN_TONE_CANONICAL_MAP = Object.freeze({
  "oá": "óa",
  "oà": "òa",
  "oả": "ỏa",
  "oã": "õa",
  "oạ": "ọa",
  "oé": "óe",
  "oè": "òe",
  "oẻ": "ỏe",
  "oẽ": "õe",
  "oẹ": "ọe",
  "uý": "úy",
  "uỳ": "ùy",
  "uỷ": "ủy",
  "uỹ": "ũy",
  "uỵ": "ụy",
});
const VN_TONE_VARIANT_RE = /o[áàảãạéèẻẽẹ]|(?<!q)u[ýỳỷỹỵ]/g;

function normalizePlaybookString(value) {
  return String(value ?? "")
    .normalize("NFC")
    .replace(/[\u00AD\u001F]/g, "")
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212\u001E]/g, "-")
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .toLowerCase()
    .replace(VN_TONE_VARIANT_RE, (m) => VN_TONE_CANONICAL_MAP[m] ?? m)
    .replace(
      /(?<![\p{L}\p{N}])(\d{1,3})\s*\([\p{L}\s-]{2,32}\)\s*(?=(?:(?:calendar|business|working)\s+)?(?:hours?|days?|months?|giờ|ngày|tháng)(?![\p{L}\p{N}]))/giu,
      "$1 "
    )
    .replace(
      /(?<![\p{L}\p{N}])(?:(?:one\s+hundred\s+)?(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-]+(?:one|two|three|four|five|six|seven|eight|nine))?|one\s+hundred|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|one|two|three|four|five|six|seven|eight|nine|một\s+trăm(?:\s+(?:hai|ba|bốn|năm|sáu|bảy|tám|chín)\s+mươi)?|mười(?:\s+(?:một|hai|ba|bốn|năm|lăm|sáu|bảy|tám|chín))?|(?:hai|ba|bốn|năm|sáu|bảy|tám|chín)\s+mươi(?:\s+(?:mốt|một|hai|ba|bốn|tư|năm|lăm|sáu|bảy|tám|chín))?|một|hai|ba|bốn|năm|sáu|bảy|tám|chín)\s*\(0?(\d{1,3})\)(?=[\s-]+(?:(?:calendar|business|working)\s+)?(?:hours?|days?|months?|giờ|ngày|tháng)(?![\p{L}\p{N}]))/giu,
      "$1"
    )
    .replace(
      /(?<![\p{L}\p{N}])(one\s+hundred\s+(?:twenty|eighty)|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-]+(?:one|two|three|four|five|six|seven|eight|nine))?|one\s+hundred|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|one|two|three|four|five|six|seven|eight|nine)(?=[\s-]+(?:(?:calendar|business|working)\s+)?(?:hours?|days?|months?)(?![\p{L}\p{N}]))/giu,
      (m) => parseEnWordNumber(m)
    )
    .replace(
      /(?<![\p{L}\p{N}])(một\s+trăm\s+(?:hai|tám)\s+mươi|một\s+trăm|mười(?:\s+(?:một|hai|ba|bốn|năm|lăm|sáu|bảy|tám|chín))?|(?:hai|ba|bốn|năm|sáu|bảy|tám|chín)\s+mươi(?:\s+(?:mốt|một|hai|ba|bốn|tư|năm|lăm|sáu|bảy|tám|chín))?|một|hai|ba|bốn|năm|sáu|bảy|tám|chín)(?=\s+(?:giờ|ngày|tháng)(?![\p{L}\p{N}]))/giu,
      (m) => parseViWordNumber(foldVietnameseDiacritics(m))
    )
    .replace(
      /(?<![\p{L}\p{N}])(\d{1,3})-(day|hour|month)(?![\p{L}\p{N}])/giu,
      (_m, n, unit) => `${n} ${n === "1" ? unit : `${unit}s`}`
    )
    .replace(
      /(?<![\p{L}\p{N}])(\d{1,3})\s*h(?![\p{L}\p{N}])/giu,
      (_m, n) => `${n} ${n === "1" ? "hour" : "hours"}`
    )
    .replace(
      /(?<![\p{L}\p{N}])(\d{1,3})\s+calendar\s+(days?|hours?|months?)(?![\p{L}\p{N}])/giu,
      "$1 $2"
    )
    .replace(
      /(?<![\p{L}\p{N}])0([1-9])\s+(hours?|days?|months?|giờ|ngày|tháng)(?![\p{L}\p{N}])/giu,
      "$1 $2"
    )
    .replace(/\s+/g, " ")
    .trim();
}

function foldVietnameseDiacritics(normalizedLower) {
  return normalizedLower
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");
}

function isWordChar(ch) {
  return ch !== undefined && SINGLE_WORD_CHAR_RE.test(ch);
}

/**
 * Strictly linear-time, zero-RegExp, word-boundary-aware phrase search.
 * Immune to ReDoS regardless of input or declarative playbook phrase content.
 *
 * @param {string} haystack
 * @param {string} needle
 * @returns {number}
 */
function findWordBoundedPhraseIndex(haystack, needle) {
  if (!haystack || !needle) return -1;
  const checkStartBoundary = isWordChar(needle[0]);
  const checkEndBoundary = isWordChar(needle[needle.length - 1]);
  let fromIndex = 0;
  while (fromIndex <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, fromIndex);
    if (idx === -1) return -1;
    const prevOk = !checkStartBoundary || idx === 0 || !isWordChar(haystack[idx - 1]);
    const afterIdx = idx + needle.length;
    const nextOk =
      !checkEndBoundary || afterIdx >= haystack.length || !isWordChar(haystack[afterIdx]);
    if (prevOk && nextOk) {
      return idx;
    }
    fromIndex = idx + 1;
  }
  return -1;
}

const DIACRITIC_CHAR_RE = /[\u00C0-\u024F\u1E00-\u1EFF]/;

const SAFEGUARD_NEGATION_MARKERS = Object.freeze([
  "no ",
  "not ",
  "without ",
  "never ",
  "none ",
  "zero ",
  "khong co ",
  "khong ap dung ",
  "chua co ",
  "thieu ",
  "khong ",
]);

const OBLIGATION_DISCLAIMER_MARKERS = Object.freeze([
  "not required",
  "not be required",
  "not obligated",
  "not be obligated",
  "not obliged",
  "not be obliged",
  "not entitled to",
  "not be entitled to",
  "not responsible",
  "not be responsible",
  "not be liable",
  "not liable",
  "neither party shall be liable",
  "neither party is liable",
  "in no event",
  "under no circumstances",
  "no obligation",
  "no duty",
  "no right to",
  "not have the right to",
  "not have any right to",
  "exempt from",
  "khong co nghia vu",
  "khong co quyen",
  "khong chiu trach nhiem",
  "khong phai",
  "khong can",
  "khong bat buoc",
  "mien nghia vu",
]);

const STRICT_NON_PENALTY_OVERRIDE_DIACRITIC = Object.freeze([
  "bồi thường",
  "thiệt hại",
  "compensation",
  "actual damages",
  "direct damages",
  "vat",
  "gtgt",
  "lãi suất",
  "lãi chậm trả",
  "lãi chậm thanh toán",
  "tiền lãi",
  "interest",
  "chiết khấu",
  "discount",
]);

const STRICT_NON_PENALTY_OVERRIDE_FOLDED = Object.freeze([
  "boi thuong",
  "thiet hai",
  "compensation",
  "actual damages",
  "direct damages",
  "vat",
  "gtgt",
  "lai suat",
  "lai cham tra",
  "lai cham thanh toan",
  "tien lai",
  "interest",
  "chiet khau",
  "discount",
]);

const NON_PENALTY_PERCENT_CONTEXTS_DIACRITIC = Object.freeze([
  ...STRICT_NON_PENALTY_OVERRIDE_DIACRITIC,
  "đặt cọc",
  "deposit",
  "tạm ứng",
  "advance payment",
]);

const NON_PENALTY_PERCENT_CONTEXTS_FOLDED = Object.freeze([
  ...STRICT_NON_PENALTY_OVERRIDE_FOLDED,
  "dat coc",
  "deposit",
  "tam ung",
  "advance payment",
]);

const CAP_CONTINUATION_RE =
  /^(?:(?:provided\s+that\s+)?(?:(?:but(?:\s+in\s+no\s+event)?|in\s+no\s+event|under\s+no\s+circumstances|with(?:\s+a)?|subject\s+to(?:\s+a)?|nhung)\s+))?(?:up\s+to(?:\s+a\s+maximum\s+of)?|maximum(?:\s+of)?|max|capped\s+at|cap\s+of|(?:(?:which\s+)?shall\s+)?(?:not\s+)?exceed(?:ing)?|toi\s+da|khong\s+(?:vuot\s+)?qua)\b/i;

const TIER_CONTINUATION_RE =
  /^(?:(?:or|hoac|while|whereas|but|nhung)\s+)?(?:(?:(?:and\s+)?then|thereafter|followed\s+by|sau\s+do)\s+|(?:after|sau|qua)\s+\d+\s+[a-z]+\s+|(?:neu|khi)\s+[^,;:.]{1,64}\bthi\s+|(?:doi\s+voi|cho|voi)\s+[^,;:.]{1,64}\s+(?:(?:la|bang|thi)\s+)?|(?:if|for|when|where)\s+[^,;:.]{1,64}\b(?:then\s+)?(?:(?:shall|will)\s+be\s+|is\s+|are\s+)?|(?:(?:shall|will)\s+be|is|are|la|bang|(?:an\s+)?additional|them)\s+|(?:repeated|subsequent|further|material|continued|other)\s+[^,;:.]{1,40}\s+)?(?:(?:(?:which|that)\s+)?(?:(?:shall|will)\s+)?(?:increases?|rises?|escalates?|increasing|rising|escalating)\s+to\s+|tang\s+(?:len|thanh)\s+|muc\s+|of\s+|at\s+|(?:shall|will)\s+be\s+|is\s+|are\s+|la\s+|bang\s+|(?:an\s+)?additional\s+|them\s+)?\d+(?:[.,]\d+)?\s*(?:%|(?:percent|per\s+cent|phan\s+tram)\b)/i;

const TRAILING_CONDITION_BEFORE_PCT_RE = /\b(?:if|when|where|neu|khi)\b[^%]{0,64}$/i;

const CONDITION_COMPARATOR_BEFORE_PCT_RE =
  /\b(?:exceeds?|over|under|below|above|more\s+than|less\s+than|tren|qua|vuot|duoi)\s*$/i;

const RATE_INTRODUCER_BEFORE_PCT_RE =
  /(?:\b(?:is|are|be|of|equal\s+to|not\s+exceed(?:ing)?|up\s+to|la|bang|toi\s+da|khong\s+(?:vuot\s+)?qua)|:)\s*$/i;

const ESCALATION_BEFORE_PCT_RE =
  /\b(?:(?:increasing|rising|escalating)\s+to|tang\s+(?:len|thanh))\s*$/i;

const PERIOD_DELAY_CONTEXT_RE =
  /\b(?:delay|late|overdue|default|breach|cham(?!\s+nhat)|tre|vi\s+pham)\b/i;

const BARE_PHAT_BEFORE_PCT_RE =
  /(?<![\p{L}\p{N}])phạt(?=\s+(?:(?:bên\s+(?:[ab]|mua|bán|cung\s+cấp|sử\s+dụng|thuê|cho\s+thuê|vi\s+phạm)|nhà\s+cung\s+cấp|khách\s+hàng|nhà\s+thầu|công\s+ty)\s+)?(?:(?:một\s+)?(?:khoản|khỏan|số)\s+tiền\s+)?(?:(?:tối\s+đa|đến|tới|bằng|tương\s+đương|là|không\s+(?:vượt\s+)?quá)\s+)?\d+(?:[.,]\d+)?\s*(?:%|phần\s+trăm))/giu;

const LIST_ITEM_START_RE = /^(?:[-•*+]\s|\(?[a-z0-9]{1,3}[.)]\s)/i;

function detectListMarkerStyle(raw) {
  if (/^[-•*+]\s/.test(raw)) return "bullet";
  const multiMatch = /^(\d+(?:\.\d+)+)\.?\s/.exec(raw);
  if (multiMatch) return `multidot_${multiMatch[1].split(".").length}`;
  if (/^\(?\d{1,3}\)\s/.test(raw)) return "paren_num";
  if (/^\(?[a-z]{1,3}\)\s/i.test(raw)) return "paren_alpha";
  if (/^\d{1,3}\.\s/.test(raw)) return "dot_num";
  if (/^[a-z]{1,3}\.\s/i.test(raw)) return "dot_alpha";
  if (/^[^:]{2,80}:\s*\d+(?:[.,]\d+)?\s*%/.test(raw)) return "colon_item";
  return null;
}

const CONDITION_RESULT_DIACRITIC_RE = /(?<![\p{L}\p{N}])(?:then|thì)(?![\p{L}\p{N}])/iu;
const CONDITION_RESULT_FOLDED_RE =
  /\b(?:then|thi(?!\s+(?:cong|truong|hanh|nghiem|sat|diem|truoc|sau|pham|tuyen)))\b/i;

const COMPENSATION_ONLY_DIACRITIC = Object.freeze([
  "bồi thường",
  "thiệt hại",
  "compensation",
  "actual damages",
  "direct damages",
  "vat",
  "gtgt",
  "thuế gtgt",
  "uptime",
  "availability",
  "thời gian hoạt động",
]);

const COMPENSATION_ONLY_FOLDED = Object.freeze([
  "boi thuong",
  "thiet hai",
  "compensation",
  "actual damages",
  "direct damages",
  "vat",
  "gtgt",
  "thue gtgt",
  "uptime",
  "availability",
  "thoi gian hoat dong",
]);

const PER_PERIOD_RATE_RE =
  /^(?:\s*(?:mot|0?1)\s+(?:ngay|tuan|thang)\b|[^%;.]{0,120}?(?:\s*\/\s*(?:ngay|tuan|thang|day|week|month)\b|\s*(?:(?:cho\s+)?(?:moi|tung)|theo|per|each|every)\s+(?:(?:calendar|business|working|full|additional|such|late|mot|0?1)\s+)?(?:day|week|month|ngay|tuan|thang)\b|\s+a\s+(?:day|week|month)\b|\s*(?:daily|weekly|monthly)(?!\s+(?:service|contract|license|licence|hosting|maintenance|support|saas|cloud|platform|recurring|base|total|gross|net|fixed|minimum|maximum|average|fee|fees|charge|charges|subscription|invoice|payment|revenue|retainer|billing|rate|limit|cap|availability|uptime|value|amount|price|cost|installment|rent)\b)\b))/i;

const LEADING_PERIOD_RE =
  /\b(?:(?:for\s+)?(?:each|every|per)\s+(?:(?:calendar|business|working|full|additional|such|late|0?1)\s+)?(?:day|week|month)|(?:cu\s+)?(?:moi|tung)\s+(?:(?:mot|0?1)\s+)?(?:ngay|tuan|thang))\b/i;

const EN_UNITS = Object.freeze({
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
});
const EN_TENS = Object.freeze({
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
});
const VI_DIGITS = Object.freeze({
  mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, lam: 5, sau: 6, bay: 7, tam: 8, chin: 9,
});

const EN_WORD_NUM_SRC =
  "(?:one\\s+hundred|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\\s-]+(?:one|two|three|four|five|six|seven|eight|nine))?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)";

const EN_WORD_DEC_PCT_RE = new RegExp(
  `(?<![a-z0-9])(${EN_WORD_NUM_SRC})\\s+point\\s+(zero|one|two|three|four|five|six|seven|eight|nine)(?=\\s+(?:percent|per\\s+cent)(?![a-z0-9]))`,
  "gi"
);

const EN_WORD_PCT_RE = new RegExp(
  `(?<![a-z0-9])(${EN_WORD_NUM_SRC})(?=\\s+(?:percent|per\\s+cent)(?![a-z0-9]))`,
  "gi"
);

function parseEnWordNumber(phrase) {
  const clean = phrase.toLowerCase().replace(/-/g, " ").trim();
  if (clean === "zero") return "0";
  if (clean === "one hundred") return "100";
  if (clean === "one hundred twenty") return "120";
  if (clean === "one hundred eighty") return "180";
  if (clean in EN_UNITS) return String(EN_UNITS[clean]);
  const parts = clean.split(/\s+/);
  if (parts.length === 1 && parts[0] in EN_TENS) return String(EN_TENS[parts[0]]);
  if (parts.length === 2 && parts[0] in EN_TENS && parts[1] in EN_UNITS) {
    return String(EN_TENS[parts[0]] + EN_UNITS[parts[1]]);
  }
  return phrase;
}

function parseViWordNumber(phrase) {
  const clean = phrase.toLowerCase().trim();
  if (clean === "khong") return "0";
  if (clean === "mot tram") return "100";
  if (clean === "mot tram hai muoi") return "120";
  if (clean === "mot tram tam muoi") return "180";
  if (clean === "muoi") return "10";
  if (clean in VI_DIGITS) return String(VI_DIGITS[clean]);
  const parts = clean.split(/\s+/);
  if (parts[0] === "muoi" && parts.length === 2 && parts[1] in VI_DIGITS) {
    return String(10 + VI_DIGITS[parts[1]]);
  }
  if (parts[1] === "muoi" && parts[0] in VI_DIGITS) {
    const tens = VI_DIGITS[parts[0]] * 10;
    const units = parts.length === 3 && parts[2] in VI_DIGITS ? VI_DIGITS[parts[2]] : 0;
    return String(tens + units);
  }
  return phrase;
}

const VI_WORD_NUM_SRC =
  "(?:m[oộ]t\\s+tr[aă]m|m[uư][oờ]i(?:\\s+(?:m[oộ]t|hai|ba|b[oố]n|n[aă]m|l[aă]m|s[aá]u|b[aả]y|t[aá]m|ch[ií]n))?|(?:hai|ba|b[oố]n|n[aă]m|s[aá]u|b[aả]y|t[aá]m|ch[ií]n)\\s+m[uư][oơ]i(?:\\s+(?:m[oố]t|m[oộ]t|hai|ba|b[oố]n|t[uư]|n[aă]m|l[aă]m|s[aá]u|b[aả]y|t[aá]m|ch[ií]n))?|kh[oô]ng|m[oộ]t|hai|ba|b[oố]n|n[aă]m|s[aá]u|b[aả]y|t[aá]m|ch[ií]n)";

const VI_WORD_DEC_PCT_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(${VI_WORD_NUM_SRC})\\s+ph[aẩ]y\\s+(kh[oô]ng|m[oộ]t|hai|ba|b[oố]n|n[aă]m|s[aá]u|b[aả]y|t[aá]m|ch[ií]n)(?=\\s+ph[aầ]n\\s+tr[aă]m(?![\\p{L}\\p{N}]))`,
  "giu"
);

const VI_WORD_INT_PCT_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${VI_WORD_NUM_SRC})(?=\\s+ph[aầ]n\\s+tr[aă]m(?![\\p{L}\\p{N}]))`,
  "giu"
);

function normalizeWordPercentages(subText) {
  const folded = foldVietnameseDiacritics(subText);
  if (!/(?:percent|per\s+cent|phan\s+tram)/i.test(folded)) {
    return subText;
  }
  let out = subText
    .replace(EN_WORD_DEC_PCT_RE, (_m, whole, frac) => `${parseEnWordNumber(whole)}.${parseEnWordNumber(frac)}`)
    .replace(EN_WORD_PCT_RE, (m) => parseEnWordNumber(m));
  if (/ph[aầ]n\s+tr[aă]m/i.test(out)) {
    // Match Vietnamese spelled-out decimals and integers (0..100) directly before `phần trăm` while preserving diacritics elsewhere
    out = out
      .replace(
        VI_WORD_DEC_PCT_RE,
        (_m, whole, frac) =>
          `${parseViWordNumber(foldVietnameseDiacritics(whole))}.${parseViWordNumber(foldVietnameseDiacritics(frac))}`
      )
      .replace(VI_WORD_INT_PCT_RE, (m) => parseViWordNumber(foldVietnameseDiacritics(m)));
  }
  return out;
}

const STRICT_NEGATION_BRIDGE_RE =
  /^(?:(?:any|a|an|the|be|accept|assume|have|bear|tax|withholding|bi|phai|chiu|duoc|chap|nhan)(?:\s+(?:any|a|an|the|be|accept|assume|have|bear|tax|withholding|bi|phai|chiu|duoc|chap|nhan)){0,2})?$/i;

const INLINE_CAP_BEFORE_PCT_RE =
  /\b(?:up\s+to(?:\s+a\s+maximum\s+of)?|maximum(?:\s+of)?|max|capped\s+at|(?:a\s+)?cap\s+of|(?:not\s+(?:to\s+)?|(?:in\s+no\s+event|under\s+no\s+circumstances)\s+)exceed(?:ing)?|toi\s+da|khong\s+(?:vuot\s+)?qua)\s*$/i;

const AGGREGATE_CAP_SUB_RE =
  /\b(?:(?:total|aggregate|maximum|max)\s+(?:(?:total|aggregate)\s+)?(?:penalt(?:y|ies)|liquidated\s+damages)|(?:the\s+)?(?:penalt(?:y|ies)|liquidated\s+damages)\s+(?:shall\s+)?(?:not\s+exceed(?:ing)?|be\s+capped\s+at)|(?:in\s+no\s+event|under\s+no\s+circumstances)\s+shall\s+(?:the\s+)?(?:total\s+|aggregate\s+)?(?:penalt(?:y|ies)|liquidated\s+damages)\s+exceed|tong\s+(?:so\s+)?(?:muc|tien)?\s*phat|(?:muc|tien)\s+phat\s+(?:toi\s+da|khong\s+(?:vuot\s+)?qua))\b/i;

const PAYMENT_OBLIGATION_NO_BREACH_RE =
  /\b(?:payable|due\s+on|due\s+upon|paid\s+(?:on|upon|within)|on\s+signing|upon\s+signing|thanh\s+toan|ky\s+hop\s+dong)\b/i;

const NEW_OBLIGATION_SUB_RE =
  /\b(?:ben\s+(?:mua|ban|[ab]|cung\s+cap|su\s+dung)|buyer|seller|customer|vendor|provider|licensor|licensee|publisher|contractor|company)\s+(?:thanh\s+toan|tra|hoan\s+tra|nhan|huong|pay|pays|shall\s+pay|refund|shall\s+refund|receives?|retains?|earns?|shares?|gets?)\b/i;

const APPOSITIVE_PENALTY_RE =
  /^(?:as\s+(?:a\s+)?(?:penalt(?:y|ies)|liquidated\s+damages)|by\s+way\s+of\s+(?:a\s+)?(?:penalt(?:y|ies)|liquidated\s+damages)|(?:coi\s+nhu|nhu\s+la|la)\s+(?:tien\s+|muc\s+)?phat)\b/i;

const NEW_ACTION_OBLIGATION_RE =
  /^(?:(?:phai|se|can|shall|must|will)\s+)?(?:hoan\s+thanh|thuc\s+hien|ban\s+giao|cung\s+cap|dat|duy\s+tri|complete|deliver|perform|achieve|maintain|provide|supply)\b/i;

const PARTY_NAMES_LOOKAHEAD =
  "(?:(?:the|each|either)\\s+)?(?:vendor|provider|customer|buyer|seller|supplier|licensor|licensee|contractor|company|client|publisher|processor|controller|party|công\\s+ty|nhà\\s+thầu|bên\\s+(?:[ab]|bán|mua|cung\\s+cấp|sử\\s+dụng|thuê|cho\\s+thuê)|nhà\\s+cung\\s+cấp|khách\\s+hàng)(?![\\p{L}\\p{N}])";

const PARTY_CONTRAST_SPLIT_RE = new RegExp(
  `(?:,\\s*)?(?<![\\p{L}\\p{N}])(?:but|while|whereas|however|although|provided\\s+that|except(?:\\s+that)?|save\\s+(?:that|for)|other\\s+than|excluding|nhưng|tuy\\s+nhiên|mặc\\s+dù|với\\s+điều\\s+kiện|ng(?:oại|ọai)\\s+trừ|trừ\\s+(?:khi|trường\\s+hợp)|(?:and|và)(?=\\s+(?:${PARTY_NAMES_LOOKAHEAD}|(?:(?:its|their|the|such)\\s+)?(?!total\\s+|aggregate\\s+|tổng\\s+)(?:liability|trách\\s+nhiệm)(?![\\p{L}\\p{N}])))|(?<!không\\s)còn(?!\\s+lại))(?![\\p{L}\\p{N}])|,\\s*trừ(?!\\s+đi)(?![\\p{L}\\p{N}])|,\\s*(?=${PARTY_NAMES_LOOKAHEAD})`,
  "iu"
);

function preparePlaybookText(raw) {
  const normalized = normalizePlaybookString(raw);
  return {
    normalized,
    folded: foldVietnameseDiacritics(normalized),
    hasDiacritics: DIACRITIC_CHAR_RE.test(normalized),
  };
}

const TOPIC_ABSENCE_MARKERS = Object.freeze([
  "does not involve",
  "do not involve",
  "not involve",
  "does not collect",
  "no personal data is",
  "no personal data will be",
  "khong lien quan den",
  "khong thu thap",
  "khong xu ly du lieu ca nhan",
]);

const TRANSFER_ONLY_ABSENCE_MARKERS = Object.freeze([
  "no",
  "neither party may",
  "neither party shall",
  "neither party will",
  "neither party can",
  "no party may",
  "no party shall",
  "no party will",
  "no party can",
  "khong ben nao duoc",
  "khong ben nao co quyen",
  "does not transfer",
  "do not transfer",
  "no personal data shall be",
  "no personal data may be",
  "no personal data will be",
  "shall not transfer",
  "must not transfer",
  "may not transfer",
  "will not transfer",
  "shall not be",
  "must not be",
  "may not be",
  "will not be",
  "shall not use",
  "must not use",
  "may not use",
  "will not use",
  "shall not make",
  "must not make",
  "may not make",
  "will not make",
  "does not store",
  "do not store",
  "shall not store",
  "must not store",
  "may not store",
  "will not store",
  "does not host",
  "do not host",
  "shall not host",
  "must not host",
  "may not host",
  "will not host",
  "does not process",
  "do not process",
  "shall not process",
  "must not process",
  "may not process",
  "will not process",
  "khong chuyen",
  "khong duoc chuyen",
  "khong su dung",
  "khong duoc su dung",
  "khong luu tru",
  "khong duoc luu tru",
  "khong dat",
  "khong duoc dat",
  "khong xu ly",
  "khong duoc xu ly",
]);

const NDA_EXCEPTION_AFTER_PROHIBITION_RE =
  /\b(?:except|unless|other\s+than|save|ngoai\s+tru|tru\s+khi|tru\s+truong\s+hop)\b/i;

const TRAILING_SAFEGUARD_NEGATIONS = Object.freeze([
  "is not required",
  "are not required",
  "shall not be required",
  "will not be required",
  "is not obligated",
  "is not guaranteed",
  "are not guaranteed",
  "is waived",
  "are waived",
  "does not apply",
  "do not apply",
  "shall not apply",
  "is omitted",
  "is excluded",
  "khong bat buoc",
  "khong duoc ap dung",
  "khong duoc dam bao",
  "khong duoc bao dam",
  "khong ap dung",
  "duoc mien",
]);

const NDA_PROHIBITION_BEFORE_EXCLUSION_RE =
  /\b(?:shall\s+not|must\s+not|may\s+not|will\s+not|khong\s+duoc)\s+(?:make|disclose|release|publish|reveal|lam|tiet\s+lo|cong\s+bo)\b/i;

const LIABILITY_EXCLUSION_LIST_RE =
  /\b(?:neither\s+party\s+(?:shall\s+be|will\s+be|is)\s+liable|in\s+no\s+event\s+shall\s+[^;]{0,30}\bbe\s+liable|under\s+no\s+circumstances\s+shall\s+[^;]{0,30}\bbe\s+liable|shall\s+not\s+be\s+liable\s+for|khong\s+chiu\s+trach\s+nhiem)\b/i;

const LIABILITY_AFFIRMATIVE_RESET_RE =
  /\b(?:accepts|assumes|bears|shall\s+be\s+liable|is\s+liable|chiu\s+trach\s+nhiem|(?:and|va)\s+(?:has|have|shall|will|must|agrees|phai|se|co|(?:(?:its|their|the|such|all|total)\s+)*(?:liability|trach\s+nhiem)))\b/i;

/**
 * Checks whether a phrase match at `matchIdx` (length `matchLen`) in a normalized/folded
 * string is negated by a directly attached prefix (`no-`/`non-`), an obligation disclaimer
 * (before or after a safeguard), or an immediate preceding negation marker in the same sub-clause.
 */
function isNegatedAt(
  haystack,
  matchIdx,
  {
    matchLen = 0,
    checkDisclaimers = false,
    isSafeguard = false,
    isTopicTrigger = false,
    allowExclusionSafeguard = false,
    allowLiabilityListCarry = false,
  } = {}
) {
  if (isSafeguard && matchLen > 0) {
    const matchedDurFolded = foldVietnameseDiacritics(
      haystack.slice(matchIdx, matchIdx + matchLen)
    );
    if (/\b(?:days?|months?|hours?|ngay|thang|gio)\b/i.test(matchedDurFolded)) {
      const afterDur = foldVietnameseDiacritics(
        haystack.slice(matchIdx + matchLen, Math.min(haystack.length, matchIdx + matchLen + 20))
      );
      if (/^\s*lam\s+viec\b/i.test(afterDur)) {
        return true;
      }
      if (/\b(?:days?|months?|ngay|thang)\b/i.test(matchedDurFolded)) {
        const beforeDur = foldVietnameseDiacritics(
          haystack.slice(Math.max(0, matchIdx - 40), matchIdx)
        );
        if (
          /\b(?:successive|(?<!non-)renewal|initial|ky\s+han)\s*$/i.test(beforeDur) ||
          /\b(?:renews?|renewed|renewing)(?:\s+automatically)?\s+(?:for|every|each|on\s+a)(?:\s+(?:a|an|another|each|additional|further|successive))*\s*$/i.test(
            beforeDur
          ) ||
          /\bfor(?:\s+(?:a|an))?\s+(?:another|additional|further|successive)(?:\s+(?:additional|further|successive))*\s*$/i.test(
            beforeDur
          ) ||
          /(?<!\bkhong\s)(?<!\btu\s+choi\s)\bgia\s+han(?:\s+(?:them|tiep|moi|tung|mot|lan|ky|han|thoi|theo|voi|trong|chu|la))*\s*$/i.test(
            beforeDur
          ) ||
          /(?<!\bnotice\s)\b(?:periods?|terms?)\s+of\s*$/i.test(beforeDur) ||
          /^\s*(?:periods?|terms?)\b/i.test(afterDur)
        ) {
          return true;
        }
      }
    }
  }

  // Directly attached hyphenated prefix (`no-` / `non-`) only when immediately before match
  if (
    (matchIdx >= 3 && haystack.slice(matchIdx - 3, matchIdx) === "no-") ||
    (matchIdx >= 4 && haystack.slice(matchIdx - 4, matchIdx) === "non-")
  ) {
    return true;
  }

const EXCLUSION_SAFEGUARD_ALLOWED_TRAILING = new Set([
  "is excluded",
  "does not apply",
  "do not apply",
  "shall not apply",
  "khong ap dung",
  "khong duoc ap dung",
]);

  // Forward negation check for safeguards (e.g. `a transfer impact assessment is not required`, `không bắt buộc`)
  if (isSafeguard && matchLen > 0) {
    const afterStart = matchIdx + matchLen;
    const afterFolded = foldVietnameseDiacritics(
      haystack.slice(afterStart, Math.min(haystack.length, afterStart + 48))
    );
    const afterSegment =
      afterFolded
        .split(/(?:[,;.]|\b(?:and|but|or|that|which|va|nhung|hoac|ma)\b)/i)[0] ?? "";
    for (const trailingNeg of TRAILING_SAFEGUARD_NEGATIONS) {
      if (allowExclusionSafeguard && EXCLUSION_SAFEGUARD_ALLOWED_TRAILING.has(trailingNeg)) {
        continue;
      }
      if (findWordBoundedPhraseIndex(afterSegment, trailingNeg) !== -1) {
        return true;
      }
    }
    if (
      !allowExclusionSafeguard &&
      /\b(?:(?:is|are|shall\s+be|will\s+be)\s+not\s+(?:supported|provided|available|offered|included|applicable|required|obligated|obliged|prepared|filed|submitted|maintained|guaranteed|warranted|permitted|allowed|granted)\b|(?:shall|will|must|may)\s+not\s+be\s+(?:supported|provided|available|offered|included|prepared|filed|submitted|maintained|required|guaranteed|warranted|permitted|allowed|granted|returned|destroyed|deleted)\b|(?:se\s+)?khong\s+duoc\s+(?:lap|nop|cung\s+cap|ho\s+tro|ap\s+dung|dam\s+bao|bao\s+dam|hoan\s+tra|tieu\s+huy|thuc\s+hien)\b)/i.test(
        afterSegment
      )
    ) {
      return true;
    }
  }

  // Forward exclusion check for liability risk phrases (e.g. `all indirect and consequential damages are excluded` / `shall not apply`),
  // while keeping cap carve-outs (`excluded from the liability cap`) as live risk triggers.
  if (!isSafeguard && allowLiabilityListCarry && matchLen > 0) {
    const afterStart = matchIdx + matchLen;
    const afterFolded = foldVietnameseDiacritics(
      haystack.slice(afterStart, Math.min(haystack.length, afterStart + 64))
    );
    const afterSegment =
      afterFolded
        .split(/(?:[,;.]|\b(?:and|but|or|that|which|va|nhung|hoac|ma)\b)/i)[0] ?? "";
    if (
      /^\s*(?:(?:is|are|shall\s+be|will\s+be)\s+(?:hereby\s+|expressly\s+)?(?:excluded|disclaimed|waived)\b(?!\s+from\s+(?:the\s+|any\s+|this\s+)?(?:liability\s+)?(?:cap|limit(?:ation)?|ceiling)\b)|(?:shall|will|does|do)\s+not\s+apply\b|(?:duoc\s+)?loai\s+tru\b(?!\s+khoi\s+(?:gioi\s+han|muc\s+tran)\b)|khong\s+(?:duoc\s+)?ap\s+dung\b)/i.test(
        afterSegment
      )
    ) {
      return true;
    }
  }

const DIRECT_WAIVER_DISCLAIMERS = new Set([
  "not required",
  "not be required",
  "not obligated",
  "not be obligated",
  "not obliged",
  "not be obliged",
  "not entitled to",
  "not be entitled to",
  "not responsible",
  "not be responsible",
  "not liable",
  "not be liable",
  "no obligation",
  "no duty",
  "no right to",
  "not have the right to",
  "not have any right to",
  "exempt from",
  "khong co nghia vu",
  "khong co quyen",
  "khong chiu trach nhiem",
  "khong phai",
  "khong can",
  "khong bat buoc",
  "mien nghia vu",
]);

const DIRECT_WAIVER_BRIDGE_RE =
  /^(?:\s+(?:to|for|of|any|a|an|the|pay|bear|accept|incur|assume|be|subject|liable|chiu|bi|nop|tra|thuc\s+hien|thanh\s+toan|boi\s+thuong|ap\s+dung|moi|bat\s+ky))*\s*$/i;
const EXCLUSION_SAFEGUARD_ALLOWED_DISCLAIMERS = new Set([
  "no obligation",
  "no duty",
  "not liable",
  "not be liable",
  "neither party shall be liable",
  "neither party is liable",
  "khong co nghia vu",
  "khong chiu trach nhiem",
]);

  // Check same-subclause window for obligation disclaimers BEFORE splitting on `shall`/`phải`.
  // Stop at commas, semicolons, periods, `nếu không` ("otherwise"), and coordinating/contrast conjunctions.
  if (checkDisclaimers) {
    const maxLookback = isSafeguard ? 90 : 52;
    const wideStart = Math.max(0, matchIdx - maxLookback);
    const wideFolded = foldVietnameseDiacritics(haystack.slice(wideStart, matchIdx))
      .replace(/\bkhong\s+phai\s+(?:do|vi|la|tai|boi)\b/gi, " ")
      .replace(/\bneu\s+khong(?=\s+(?:phai|bi|chiu|se)\b|\s*$)/gi, ";");
    const wideSegment =
      wideFolded
        .split(
          /(?:[,;.]|\b(?:and|but|however|while|whereas|then|va|nhung|con|thi|tuy\s+nhien)\b)/i
        )
        .at(-1) ?? "";
    const cleanedWide = wideSegment.replace(
      /\b(?:in\s+no\s+event|under\s+no\s+circumstances)\s+(?:(?:later|more|longer|greater)\s+than|(?:to\s+)?exceed(?:ing)?)\b/gi,
      " "
    );
    const afterPenaltySubClause =
      haystack
        .slice(matchIdx + matchLen, Math.min(haystack.length, matchIdx + matchLen + 160))
        .split(/[,;.]/)[0] ?? "";
    const hasCapExceedAfter =
      matchLen > 0 &&
      /\b(?:exceed(?:ing)?|be\s+(?:more|less|lower)\s+than|fall\s+below)\b/i.test(
        foldVietnameseDiacritics(afterPenaltySubClause)
      );
    if (
      isSafeguard &&
      !allowExclusionSafeguard &&
      /\b(?:(?:does|do|shall|will)\s+not\s+(?:warrant|guarantee|commit|represent|offer|support)|(?:makes?|gives?)\s+no\s+(?:warrant(?:y|ies)|representation|guarantee|commitment)|khong\s+(?:cam\s+ket|bao\s+dam|dam\s+bao|ho\s+tro))\b/i.test(
        cleanedWide
      )
    ) {
      return true;
    }
    for (const disclaimer of OBLIGATION_DISCLAIMER_MARKERS) {
      if (allowExclusionSafeguard && EXCLUSION_SAFEGUARD_ALLOWED_DISCLAIMERS.has(disclaimer)) {
        continue;
      }
      if (
        hasCapExceedAfter &&
        (disclaimer === "in no event" || disclaimer === "under no circumstances")
      ) {
        continue;
      }
      const discIdx = findWordBoundedPhraseIndex(cleanedWide, disclaimer);
      if (discIdx !== -1) {
        if (!isSafeguard && DIRECT_WAIVER_DISCLAIMERS.has(disclaimer)) {
          const afterDisc = cleanedWide.slice(discIdx + disclaimer.length);
          if (DIRECT_WAIVER_BRIDGE_RE.test(afterDisc)) {
            return true;
          }
          continue;
        }
        return true;
      }
    }

    // Carry protective liability exclusions across comma-separated noun lists ONLY for
    // liability rules (`allowLiabilityListCarry`) and within the same party/contrast segment.
    if (!isSafeguard && allowLiabilityListCarry) {
      const directExclSeg =
        foldVietnameseDiacritics(
          haystack.slice(Math.max(0, matchIdx - 64), matchIdx)
        )
          .split(/(?:[,;.]|\b(?:and|but|however|while|whereas|va|nhung|con)\b)/i)
          .at(-1) ?? "";
      if (
        /\b(?:disclaims?|disclaiming|excludes?|excluding|waives?|waiving|loai\s+tru)(?:\s+(?:any|all|moi))?(?:\s+(?:liability|trach\s+nhiem))?(?:\s+(?:for|doi\s+voi|ve|cho))?\s*$/i.test(
          directExclSeg
        )
      ) {
        return true;
      }
      if (
        matchLen > 0 &&
        foldVietnameseDiacritics(haystack.slice(matchIdx, matchIdx + matchLen)).startsWith(
          "khong gioi han"
        ) &&
        /\b(?:bao\s+gom|ke\s+ca)(?:\s+(?:va|nhung|ma))?\s*$/i.test(
          foldVietnameseDiacritics(haystack.slice(Math.max(0, matchIdx - 28), matchIdx))
        )
      ) {
        return true;
      }
      const listStart = Math.max(0, matchIdx - 110);
      const rawListWindow = haystack.slice(listStart, matchIdx);
      const partyScopedWindow = rawListWindow.split(PARTY_CONTRAST_SPLIT_RE).at(-1) ?? "";
      const listFolded = foldVietnameseDiacritics(partyScopedWindow)
        .split(/[;.]/)
        .at(-1) ?? "";
      const exclMatch =
        LIABILITY_EXCLUSION_LIST_RE.exec(listFolded) ?? /\bneither\s+party(?:'s)?\b/i.exec(listFolded);
      if (exclMatch) {
        const afterExcl =
          listFolded.slice(exclMatch.index + exclMatch[0].length) +
          (matchLen > 0
            ? " " + foldVietnameseDiacritics(haystack.slice(matchIdx, matchIdx + matchLen))
            : "");
        if (!LIABILITY_AFFIRMATIVE_RESET_RE.test(afterExcl)) {
          return true;
        }
      }
    }
  }

  // For exclusion-type safeguards (e.g. `nda-missing-standard-exclusions`), reject matches
  // governed by a prohibition (`shall not make Confidential Information publicly available`)
  // UNLESS an exception marker (`except`, `unless`, `ngoại trừ`, `trừ khi`) introduces the carve-out.
  if (allowExclusionSafeguard) {
    const prohibStart = Math.max(0, matchIdx - 72);
    const prohibFolded = foldVietnameseDiacritics(haystack.slice(prohibStart, matchIdx))
      .split(/[;.]/)
      .at(-1) ?? "";
    const prohibMatch = NDA_PROHIBITION_BEFORE_EXCLUSION_RE.exec(prohibFolded);
    if (prohibMatch) {
      const afterProhib =
        prohibFolded.slice(prohibMatch.index + prohibMatch[0].length) +
        " " +
        foldVietnameseDiacritics(haystack.slice(matchIdx, Math.min(haystack.length, matchIdx + 24)));
      if (!NDA_EXCEPTION_AFTER_PROHIBITION_RE.test(afterProhib)) {
        return true;
      }
    }
  }

  const windowStart = Math.max(0, matchIdx - 36);
  const before = haystack
    .slice(windowStart, matchIdx)
    .replace(/(?<![\p{L}\p{N}])nợ(?![\p{L}\p{N}])/giu, "debt");
  const foldedBefore = foldVietnameseDiacritics(before)
    .replace(/\bkhong\s+phai\s+(?:do|vi|la|tai|boi)\b/gi, " ")
    .replace(/\bneu\s+khong(?=\s+(?:phai|bi|chiu|se)\b|\s*$)/gi, ";");

  if (isTopicTrigger) {
    const matchedSliceFolded = foldVietnameseDiacritics(
      haystack.slice(matchIdx, matchIdx + matchLen)
    );
    const isTransferTrigger = /transfer|chuyen|offshore|overseas|nuoc\s+ngoai/i.test(
      matchedSliceFolded
    );
    const topicStart = isTransferTrigger ? Math.max(0, matchIdx - 64) : windowStart;
    const topicBeforeFolded = isTransferTrigger
      ? foldVietnameseDiacritics(
          haystack
            .slice(topicStart, matchIdx)
            .replace(/(?<![\p{L}\p{N}])nợ(?![\p{L}\p{N}])/giu, "debt")
        )
          .replace(/\bkhong\s+phai\s+(?:do|vi|la|tai|boi)\b/gi, " ")
          .replace(/\bneu\s+khong(?=\s+(?:phai|bi|chiu|se)\b|\s*$)/gi, ";")
      : foldedBefore;
    const AFFIRMATIVE_CONJ_CUT_RE =
      /\b(?:and|but|va|nhung)\s+(?:(?:(?:the|each|either)\s+)?(?:vendor|provider|customer|buyer|seller|supplier|licensor|licensee|contractor|company|client|publisher|processor|controller|party|cong\s+ty|nha\s+thau|ben\s+(?:[ab]|ban|mua|cung\s+cap|su\s+dung|thue|cho\s+thue)|nha\s+cung\s+cap|khach\s+hang)\s+)?(?=(?:may|shall|will|can|must|duoc|se|co\s+quyen|co\s+the)\b(?!\s+(?:not|khong)\b))/i;
    const topicSeg =
      (topicBeforeFolded.split(/[,;:()]/).at(-1) ?? "").split(AFFIRMATIVE_CONJ_CUT_RE).at(-1) ?? "";
    const topicWithMatch =
      (
        foldVietnameseDiacritics(
          haystack.slice(topicStart, Math.min(haystack.length, matchIdx + matchLen))
        )
          .split(/[,;:()]/)
          .at(-1) ?? ""
      )
        .split(AFFIRMATIVE_CONJ_CUT_RE)
        .at(-1) ?? "";
    // Never treat qualified processing restrictions (`except`, `without`, `outside`, `ngoài`, `khi chưa`, etc.) as topic absence
    const afterTopic = foldVietnameseDiacritics(
      haystack.slice(matchIdx + matchLen).split(/[.;]/)[0] ?? ""
    );
    if (
      /\b(?:except|other\s+than|unless|until|save|without|beyond|outside(?!\s+(?:of\s+)?(?:the\s+territory\s+of\s+)?vietnam\b)|for\s+any\s+other\s+purpose|ngoai\s+tru|(?<!\bnuoc\s)ngoai|vuot\s+qua|trai\s+(?:quy\s+dinh|phap\s+luat|voi)|khong\s+dung|tru\s+khi|tru\s+truong\s+hop|truoc\s+khi|khi\s+chua|neu\s+khong|neu\s+chua|cho\s+muc\s+dich\s+khac)\b/.test(
        afterTopic
      )
    ) {
      return false;
    }
    if (
      matchedSliceFolded === "personal data" &&
      /\bno$/i.test(topicSeg.trimEnd()) &&
      /^(?:is|will\s+be|shall\s+be)\s+(?:collected|processed|stored|received|involved|handled|gathered|obtained|captured|used)\b/i.test(
        afterTopic.trimStart()
      )
    ) {
      return true;
    }
    if (
      matchedSliceFolded === "du lieu ca nhan" &&
      /\bkhong\s+co$/i.test(topicSeg.trimEnd()) &&
      /^(?:(?:nao\s+)?(?:duoc\s+)?(?:thu\s+thap|xu\s+ly|luu\s+tru|tiep\s+nhan|lien\s+quan)\b|$)/i.test(
        afterTopic.trimStart()
      )
    ) {
      return true;
    }
    if (
      isTransferTrigger &&
      /\b(?:without|except|unless|subject\s+to|tru\s+khi|tru\s+truong\s+hop|ngoai\s+tru|neu\s+khong\s+co|khi\s+chua\s+co|neu\s+chua\s+co)\b/.test(
        foldVietnameseDiacritics(haystack.slice(0, matchIdx).split(/[.;]/).at(-1) ?? "")
      )
    ) {
      return false;
    }
    const afterTopicDirect =
      afterTopic
        .split(/(?:,|\b(?:and|but|however|while|whereas|va|nhung|con|tuy\s+nhien)\b)/i)[0] ?? "";
    if (
      isTransferTrigger &&
      /\b(?:is\s+(?:strictly\s+)?prohibited|is\s+not\s+permitted|bi\s+cam|khong\s+duoc\s+phep)\b/.test(
        afterTopicDirect
      )
    ) {
      return true;
    }
    const markersToCheck = isTransferTrigger
      ? [...TOPIC_ABSENCE_MARKERS, ...TRANSFER_ONLY_ABSENCE_MARKERS]
      : TOPIC_ABSENCE_MARKERS;
    for (const marker of markersToCheck) {
      const idxBefore = findWordBoundedPhraseIndex(topicSeg, marker);
      if (idxBefore !== -1) {
        const between = topicSeg.slice(idxBefore + marker.length).trim();
        if (
          marker === "no" &&
          /\b(?:restrictions?|limits?|limitations?|prohibitions?|objections?|bans?|bars?|barriers?|han\s+che|cam|ngan\s+can)\b/i.test(
            between
          )
        ) {
          continue;
        }
        if (marker.endsWith(" not be") || marker.endsWith(" shall be") || marker.endsWith(" may be") || marker.endsWith(" will be")) {
          if (
            between === "" ||
            /^(?:directly|indirectly|lawfully|ever|further|externally|automatically|routinely|subsequently|intentionally|knowingly)$/i.test(
              between
            )
          ) {
            return true;
          }
          continue;
        }
        if (
          (marker.startsWith("neither party ") ||
            marker.startsWith("no party ") ||
            marker.startsWith("khong ben nao ")) &&
          /\b(?:opt\s+out|cancel|refuse|reject|decline|object|contest|dispute|challenge|prevent|avoid|limit|restrict|prohibit|oppose|other\s+than|liable|responsible|required|obligated|obliged|tu\s+choi|phan\s+doi|huy|ngan\s+can|khieu\s+nai|han\s+che|cam|chiu\s+trach\s+nhiem)\b/i.test(
            between
          )
        ) {
          continue;
        }
        const interveningWords = between ? between.split(/\s+/).length : 0;
        const maxGap = marker === "no" ? 1 : isTransferTrigger ? 6 : 2;
        if (interveningWords <= maxGap) {
          return true;
        }
      } else if (marker !== "no" && findWordBoundedPhraseIndex(topicWithMatch, marker) !== -1) {
        return true;
      }
    }
    return false;
  }

  // Protect `khong phai` / `khong can` before splitting on `phai` / `can`
  const protectedBefore = foldedBefore
    .replace(/\bkhong\s+phai\b/g, "khong_phai")
    .replace(/\bkhong\s+can\b/g, "khong_can");
  // Stop lookback at punctuation, conjunctions, or a new obligation verb
  // (for safeguards, carry negation across `or`/`hoặc` so `not generally known or publicly available` stays negated)
  const splitRe = isSafeguard
    ? /(?:[,;:()]|\b(?:and|but|then|shall|must|will|va|nhung|thi|phai|can)\b)/i
    : /(?:[,;:()]|\b(?:and|or|but|then|(?<!\b(?:neither|no)\s+party\s+)(?:shall|must|will)(?!\s+not\b)|va|hoac|nhung|thi|phai|can)\b)/i;
  const segment = protectedBefore.split(splitRe).at(-1) ?? "";
  if (
    (segment.includes("khong_phai") || segment.includes("khong_can")) &&
    (isSafeguard ||
      /\b(?:khong_phai|khong_can)(?:\s+(?:chiu|bi|nop|tra|thuc\s+hien|thanh\s+toan|boi\s+thuong))?\s*$/i.test(
        segment
      ))
  ) {
    return true;
  }
  // Strip enumerative, promptness, and deadline-bound phrases that are NOT negations;
  // only strip `not include`/`apply to`/`extend to`/`không bao gồm`/`không áp dụng`
  // when `allowExclusionSafeguard` is explicitly enabled on an exclusion-type rule.
  let cleanedSegment = segment
    .replace(/\bwithout\s+(?:limitation|undue\s+delay|delay)\b/g, " ")
    .replace(/\b(?:but\s+)?not\s+limited\s+to\b/g, " ")
    .replace(/\b(?:not\s+to\s+renew|khong\s+gia\s+han)\b/g, " ")
    .replace(
      /\b(?:in\s+no\s+event|under\s+no\s+circumstances)\s+(?:(?:later|more|longer|greater)\s+than|(?:to\s+)?exceed(?:ing)?)\b/g,
      " "
    )
    .replace(/\bnot\s+(?:to\s+)?exceed(?:ing)?\b/g, " ")
    .replace(/\b(?:no|not)\s+(?:later|more|longer|greater|less|fewer)\s+than\b/g, " ")
    .replace(
      /\bkhong\s+(?:gioi\s+han\s+(?:o|boi)|cham\s+(?:tre|hon)|tre\s+hon|muon\s+hon|duoi|it\s+hon|(?:vuot\s+)?qua)\b/g,
      " "
    );
  if (allowExclusionSafeguard) {
    cleanedSegment = cleanedSegment
      .replace(
        /\b(?:does\s+not|do\s+not|shall\s+not|not)\s+(?:include|apply\s+to|extend\s+to)\b/g,
        " "
      )
      .replace(/\bkhong\s+(?:bao\s+gom|ap\s+dung\s+(?:doi\s+voi|cho))\b/g, " ");
  }
  if (
    isSafeguard &&
    /\b(?:if|in\s+the\s+event|neu|truong\s+hop)\b/i.test(
      foldVietnameseDiacritics(haystack.slice(Math.max(0, matchIdx - 48), matchIdx))
    ) &&
    /\b(?:auto(?:matically)?[\s-]renew|renew(?:s|ed)?\s+automatically|tu\s+dong\s+gia\s+han)\b/i.test(
      foldVietnameseDiacritics(haystack)
    )
  ) {
    cleanedSegment = cleanedSegment
      .replace(/\b(?:does|do|shall|will)\s+not\s+(?:provide|give|send|deliver|issue)\b/g, " ")
      .replace(/\bkhong\s+(?:co\s+)?ben\s+nao\b/g, " ")
      .replace(/\bkhong\s+(?:co|gui|dua\s+ra|nhan\s+duoc|cung\s+cap)\b/g, " ");
  }
  if (
    isSafeguard &&
    matchLen > 0 &&
    /(?:background\s+ip|pre-existing\s+ip|background\s+intellectual\s+property|quyen\s+so\s+huu\s+tri\s+tue\s+co\s+san|so\s+huu\s+tri\s+tue\s+co\s+san)/i.test(
      foldVietnameseDiacritics(haystack.slice(matchIdx, matchIdx + matchLen))
    )
  ) {
    cleanedSegment = cleanedSegment
      .replace(/\b(?:does|do|shall|will)\s+not\s+(?:assign|transfer|convey|acquire|claim\s+ownership\s+of)\b/g, " ")
      .replace(/\bkhong\s+(?:chuyen\s+nhuong|chuyen\s+giao)\b/g, " ");
  }
  const prohibWindow =
    isSafeguard
      ? (
          foldVietnameseDiacritics(
            haystack.slice(Math.max(0, matchIdx - 96), matchIdx)
          )
            .split(
              /(?:[;.]|\b(?:but|however|nhung|tuy\s+nhien)\b|\b(?:shall|will|may)\s+(?!not\b)|(?<!\bkhong\s)\b(?:se|duoc)\b)/i
            )
            .at(-1) ?? ""
        )
      : "";
  const hasProhibitionInClause =
    isSafeguard &&
    /\b(?:shall\s+not|must\s+not|may\s+not|will\s+not|khong\s+duoc)\b/i.test(prohibWindow);
  if (hasProhibitionInClause) {
    // Double negative (`shall not transfer ... without completing a TIA`, `không được chuyển ... nếu không có / khi chưa có ...`)
    // makes the safeguard mandatory rather than negated.
    cleanedSegment = cleanedSegment.replace(/\b(?:without|khong\s+co|chua\s+co)\b/g, " ");
  }
  if (
    isSafeguard &&
    !allowExclusionSafeguard &&
    matchLen > 0 &&
    /(?:courts?\s+of\s+vietnam|vietnamese\s+courts?|toa\s+an\s+(?:viet\s+nam|co\s+tham\s+quyen\s+tai\s+viet\s+nam))/i.test(
      foldVietnameseDiacritics(haystack.slice(matchIdx, matchIdx + matchLen))
    ) &&
    /\b(?:enforc(?:e|ed|ing|ement)|recogni[sz](?:e|ed|ing|tion)|execution|thi\s+hanh|cong\s+nhan)\b/i.test(
      foldVietnameseDiacritics(
        haystack.slice(Math.max(0, matchIdx - 64), matchIdx)
      )
        .split(/(?:[,;.]|\b(?:and|but|however|va|nhung)\b)/i)
        .at(-1) ?? ""
    )
  ) {
    return true;
  }
  const isLegalExtentQualifier =
    isSafeguard &&
    matchLen > 0 &&
    /\b(?:extent\s+permitted\s+by\s+(?:applicable\s+)?law|pham\s+vi\s+(?:toi\s+da\s+)?phap\s+luat\s+cho\s+phep)\b/i.test(
      foldVietnameseDiacritics(haystack.slice(matchIdx, matchIdx + matchLen))
    );
  if (
    isSafeguard &&
    !allowExclusionSafeguard &&
    (/\b(?:to\s+the\s+exclusion\s+of|excluding|loai\s+tru)(?:\s+(?:the|any|all|cac))?\s*$/i.test(
      cleanedSegment
    ) ||
      (!isLegalExtentQualifier &&
        /\b(?:waives?|disclaims?|disclaiming|tu\s+bo)\b/i.test(cleanedSegment)) ||
      /\b(?:shall|must|may|will)\s+not\s+be\s+[a-z]+\s+to\b/i.test(
        foldVietnameseDiacritics(
          haystack.slice(Math.max(0, matchIdx - 64), matchIdx)
        )
          .split(/(?:[,;.]|\b(?:and|but|however|va|nhung)\b)/i)
          .at(-1) ?? ""
      ) ||
      /\bkhong\s+(?:duoc\s+)?(?:dua\s+ra|giai\s+quyet\s+tai)\b/i.test(
        foldVietnameseDiacritics(
          haystack.slice(Math.max(0, matchIdx - 64), matchIdx)
        )
          .split(/(?:[,;.]|\b(?:and|but|however|va|nhung)\b)/i)
          .at(-1) ?? ""
      ))
  ) {
    return true;
  }
  const PROHIBITION_REFUSAL_OR_EXCEPTION_RE =
    /\b(?:opt\s+out|cancel|refuse|reject|decline|object|contest|dispute|challenge|prevent|avoid|limit|restrict|prohibit|oppose|other\s+than|liable|responsible|required|obligated|obliged|tu\s+choi|phan\s+doi|huy|ngan\s+can|khieu\s+nai|han\s+che|cam|chiu\s+trach\s+nhiem)\b/i;
  if (!isSafeguard) {
    const mutMatch =
      /(?:\b(?:neither\s+party|no\s+party)\s+(?:may|shall|will|can)|\bkhong\s+ben\s+nao\s+(?:duoc|co\s+quyen))\b(.*)$/i.exec(
        cleanedSegment
      );
    if (mutMatch) {
      const afterMut = mutMatch[1].trim();
      if (
        afterMut === "" ||
        (/^[a-z]+(?:\s+[a-z]+){0,5}$/i.test(afterMut) &&
          !/\b(?:if|unless|except|until|when|where|because|as|since|so|neu|vi|boi|tru|khi)\b/i.test(
            afterMut
          ) &&
          !PROHIBITION_REFUSAL_OR_EXCEPTION_RE.test(afterMut))
      ) {
        return true;
      }
    }
  }
  for (const marker of SAFEGUARD_NEGATION_MARKERS) {
    if (marker === "thieu " && !isSafeguard) {
      continue;
    }
    if (cleanedSegment.endsWith(marker)) {
      return true;
    }
    const idx = cleanedSegment.lastIndexOf(marker);
    if (idx !== -1 && (idx === 0 || !isWordChar(cleanedSegment[idx - 1]))) {
      const between = cleanedSegment.slice(idx + marker.length).trim();
      if (isSafeguard) {
        const interveningWords = between ? between.split(/\s+/).length : 0;
        const hasPrepOrOr =
          /\b(?:or|hoac)\b/.test(between) ||
          /^(?:by|under|through|subject\s+to|pursuant\s+to|theo|tai)\b/.test(between);
        const maxWords = hasPrepOrOr ? 4 : 2;
        if (interveningWords <= maxWords) {
          return true;
        }
      } else if (
        STRICT_NEGATION_BRIDGE_RE.test(between) ||
        (marker === "not " &&
          /\b(?:shall|may|must|will)\s+$/i.test(cleanedSegment.slice(0, idx)) &&
          /^(?:be\s+)?[a-z]+(?:\s+[a-z]+){0,4}$/i.test(between) &&
          !/\b(?:if|unless|except|until|when|where|because|as|since|so)\b/i.test(between) &&
          !PROHIBITION_REFUSAL_OR_EXCEPTION_RE.test(between)) ||
        (marker === "khong " &&
          /^duoc\s+[a-z]+(?:\s+[a-z]+){0,4}$/i.test(between) &&
          !/\b(?:neu|vi|boi|tru|khi)\b/i.test(between) &&
          !PROHIBITION_REFUSAL_OR_EXCEPTION_RE.test(between))
      ) {
        return true;
      }
    }
  }
  return false;
}

function findWordBoundedMatchInString(
  haystack,
  needle,
  {
    rejectNegated = false,
    checkDisclaimers = false,
    isSafeguard = false,
    isTopicTrigger = false,
    allowExclusionSafeguard = false,
    allowLiabilityListCarry = false,
  } = {}
) {
  if (!haystack || !needle) return -1;
  const checkStartBoundary = isWordChar(needle[0]);
  const checkEndBoundary = isWordChar(needle[needle.length - 1]);
  let fromIndex = 0;
  while (fromIndex <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, fromIndex);
    if (idx === -1) return -1;
    const prevOk = !checkStartBoundary || idx === 0 || !isWordChar(haystack[idx - 1]);
    const afterIdx = idx + needle.length;
    const nextOk =
      !checkEndBoundary || afterIdx >= haystack.length || !isWordChar(haystack[afterIdx]);
    if (prevOk && nextOk) {
      if (
        !rejectNegated ||
        !isNegatedAt(haystack, idx, {
          matchLen: needle.length,
          checkDisclaimers,
          isSafeguard,
          isTopicTrigger,
          allowExclusionSafeguard,
          allowLiabilityListCarry,
        })
      ) {
        return idx;
      }
    }
    fromIndex = idx + 1;
  }
  return -1;
}

const PHRASE_NORM_CACHE = new Map();
const MAX_PHRASE_CACHE_SIZE = 2000;

function getPreparedPhrase(rawPhrase) {
  const key = String(rawPhrase ?? "");
  let cached = PHRASE_NORM_CACHE.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const normalized = normalizePlaybookString(key);
  const folded = normalized ? foldVietnameseDiacritics(normalized) : "";
  cached = { normalized, folded };
  if (PHRASE_NORM_CACHE.size >= MAX_PHRASE_CACHE_SIZE) {
    PHRASE_NORM_CACHE.clear();
  }
  PHRASE_NORM_CACHE.set(key, cached);
  return cached;
}

function findPhraseMatchInPreparedText(
  prepared,
  rawPhrase,
  {
    rejectNegated = false,
    checkDisclaimers = false,
    isSafeguard = false,
    isTopicTrigger = false,
    allowExclusionSafeguard = false,
    allowLiabilityListCarry = false,
  } = {}
) {
  const { normalized: normPhrase, folded: foldedPhrase } = getPreparedPhrase(rawPhrase);
  if (!normPhrase) return -1;
  const idx = findWordBoundedMatchInString(prepared.normalized, normPhrase, {
    rejectNegated,
    checkDisclaimers,
    isSafeguard,
    isTopicTrigger,
    allowExclusionSafeguard,
    allowLiabilityListCarry,
  });
  if (idx !== -1) {
    return idx;
  }
  // Only fall back to diacritic-folded matching when the source text itself has no diacritics,
  // preventing distinct Vietnamese words (e.g. `phát` vs `phạt`, `thuê` vs `thuế`) from colliding.
  if (!prepared.hasDiacritics) {
    return findWordBoundedMatchInString(prepared.folded, foldedPhrase, {
      rejectNegated,
      checkDisclaimers,
      isSafeguard,
      isTopicTrigger,
      allowExclusionSafeguard,
      allowLiabilityListCarry,
    });
  }
  return -1;
}

function matchPhraseInPreparedText(prepared, rawPhrase, options) {
  return findPhraseMatchInPreparedText(prepared, rawPhrase, options) !== -1;
}

function collectTermSpans(sourceText, terms, useDiacritics) {
  const spans = [];
  for (const rawTerm of terms) {
    const { normalized: normTerm, folded: foldedTerm } = getPreparedPhrase(rawTerm);
    const needle = useDiacritics ? normTerm : foldedTerm;
    if (!needle) continue;
    const checkStart = isWordChar(needle[0]);
    const checkEnd = isWordChar(needle[needle.length - 1]);
    let pos = 0;
    while (pos <= sourceText.length - needle.length) {
      const idx = sourceText.indexOf(needle, pos);
      if (idx === -1) break;
      const afterIdx = idx + needle.length;
      const prevOk = !checkStart || idx === 0 || !isWordChar(sourceText[idx - 1]);
      const nextOk = !checkEnd || afterIdx >= sourceText.length || !isWordChar(sourceText[afterIdx]);
      if (prevOk && nextOk) {
        spans.push([idx, afterIdx]);
      }
      pos = idx + 1;
    }
  }
  return spans;
}

function minSpanDistance(spans, targetStart, targetEnd) {
  let best = Infinity;
  for (const [s, e] of spans) {
    const dist =
      targetStart >= e ? targetStart - e : s >= targetEnd ? s - targetEnd : 0;
    if (dist < best) best = dist;
  }
  return best;
}

function minPrecedingSpanDistance(spans, targetStart) {
  let best = Infinity;
  for (const [, e] of spans) {
    if (e <= targetStart) {
      const dist = targetStart - e;
      if (dist < best) best = dist;
    }
  }
  return best;
}

function findNearestFollowingSpan(spans, targetEnd) {
  let best = null;
  let bestDist = Infinity;
  for (const [s, e] of spans) {
    if (s >= targetEnd) {
      const dist = s - targetEnd;
      if (dist < bestDist) {
        bestDist = dist;
        best = [s, e];
      }
    }
  }
  return best;
}

/**
 * Strictly linear-time scanner for numeric percentages bound to a penalty context
 * phrase in the SAME sub-clause (or carried into an immediately following continuation
 * sub-clause when the penalty sub-clause had no percentage yet).
 * Returns both percentages exceeding `threshold` (`above`) and compliant percentages
 * `<= threshold` (`atOrBelow`) so rules can distinguish `liquidated damages <= 5%`.
 *
 * @param {{ normalized: string, folded: string, hasDiacritics: boolean }} prepared
 * @param {string[]} contextPhrases
 * @param {number} threshold
 * @returns {{ above: string[], atOrBelow: string[] }}
 */
function scanBoundPercentages(
  prepared,
  contextPhrases,
  threshold,
  { inheritedPenalty = false } = {}
) {
  const useDiacritics = prepared.hasDiacritics;
  const fullText = useDiacritics ? prepared.normalized : prepared.folded;
  const nonPenaltyTerms = useDiacritics
    ? NON_PENALTY_PERCENT_CONTEXTS_DIACRITIC
    : NON_PENALTY_PERCENT_CONTEXTS_FOLDED;

  // Split into sub-clauses at conjunctions (`và`, `and`, `plus`, `đồng thời`), `;`, non-decimal `,`,
  // or `or`/`hoặc` introducing a tiered percentage rate (e.g. `5% if ... or 20% if ...`).
  const subClauses = fullText
    .split(
      /(?:(?<!\d),|,(?!\d)|;|(?<![\p{L}\p{N}])(?:và|va|and|plus|đồng thời|dong thoi)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])(?:or|hoặc|hoac)(?=\s+(?:(?:là|la|bằng|bang|tối\s+đa|toi\s+da|mức|muc|up\s+to|shall\s+be|is)\s+)?\d+(?:[.,]\d+)?\s*(?:%|percent|per\s+cent|phần\s+trăm|phan\s+tram)))/iu
    )
    .map((s) => s.trim())
    .filter(Boolean);

  const above = [];
  const atOrBelow = [];
  const pendingAccruing = [];
  let carriedPenalty = inheritedPenalty;
  let hadPenaltyInClause = inheritedPenalty;
  let isColonListInClause = false;
  let leadingPeriodActive = false;
  let hadCompliantCapInClause = false;
  let prevUnboundSub = null;
  let prevSubWasBreachCondition = false;
  for (const rawSub of subClauses) {
    const sub = normalizeWordPercentages(rawSub);
    // Filter out negated penalty terms (e.g. `without penalty`, `no penalty`, `không bị phạt`)
    // and `penalty-free` / `penalty free`, passing matchLen so `in no event shall total penalty exceed 20%` stays a cap.
    const rawPenaltySpans = collectTermSpans(sub, contextPhrases, useDiacritics);
    if (useDiacritics) {
      BARE_PHAT_BEFORE_PCT_RE.lastIndex = 0;
      let pm;
      while ((pm = BARE_PHAT_BEFORE_PCT_RE.exec(sub)) !== null) {
        rawPenaltySpans.push([pm.index, pm.index + pm[0].length]);
      }
    }
    const penaltySpans = rawPenaltySpans.filter(
      ([s, e]) =>
        !/^(?:-free|\s+free)(?![\p{L}\p{N}])/iu.test(sub.slice(e, e + 8)) &&
        !isNegatedAt(sub, s, { matchLen: e - s, checkDisclaimers: true })
    );
    const nonPenaltySpans = collectTermSpans(sub, nonPenaltyTerms, useDiacritics);
    const strictNonPenaltySpans = collectTermSpans(
      sub,
      useDiacritics ? STRICT_NON_PENALTY_OVERRIDE_DIACRITIC : STRICT_NON_PENALTY_OVERRIDE_FOLDED,
      useDiacritics
    );
    const compensationSpans = collectTermSpans(
      sub,
      useDiacritics ? COMPENSATION_ONLY_DIACRITIC : COMPENSATION_ONLY_FOLDED,
      useDiacritics
    );
    const subFolded = foldVietnameseDiacritics(sub);
    if (prevUnboundSub !== null && APPOSITIVE_PENALTY_RE.test(subFolded)) {
      const backScan = scanBoundPercentages(
        preparePlaybookText(`penalty ${prevUnboundSub}`),
        contextPhrases,
        threshold,
        { inheritedPenalty: true }
      );
      above.push(...backScan.above);
      atOrBelow.push(...backScan.atOrBelow);
      pendingAccruing.push(...backScan.pendingAccruing);
      prevUnboundSub = null;
    }
    if (
      LEADING_PERIOD_RE.test(subFolded) &&
      (penaltySpans.length > 0 || PERIOD_DELAY_CONTEXT_RE.test(subFolded))
    ) {
      leadingPeriodActive = true;
    }
    const isCapContinuation = hadPenaltyInClause && CAP_CONTINUATION_RE.test(subFolded);
    const isPaymentNonTier =
      PAYMENT_OBLIGATION_NO_BREACH_RE.test(subFolded) &&
      !PERIOD_DELAY_CONTEXT_RE.test(subFolded);
    const isTierContinuation =
      hadPenaltyInClause &&
      nonPenaltySpans.length === 0 &&
      !NEW_OBLIGATION_SUB_RE.test(subFolded) &&
      !isPaymentNonTier &&
      TIER_CONTINUATION_RE.test(subFolded);
    const isAggregateCapSub = hadPenaltyInClause && AGGREGATE_CAP_SUB_RE.test(subFolded);
    const wasBreachCondition = prevSubWasBreachCondition;
    prevSubWasBreachCondition =
      /\b(?:if|where|when|neu|khi)\b/i.test(subFolded) && PERIOD_DELAY_CONTEXT_RE.test(subFolded);
    const isConditionalPenaltyPayment =
      (inheritedPenalty || isColonListInClause) &&
      wasBreachCondition &&
      nonPenaltySpans.length === 0;

    if (penaltySpans.length > 0) {
      carriedPenalty = true;
      hadPenaltyInClause = true;
      if (sub.indexOf(":", penaltySpans[0][1]) !== -1) {
        isColonListInClause = true;
      }
    } else if (isCapContinuation || isTierContinuation) {
      carriedPenalty = true;
    } else if (
      nonPenaltySpans.length > 0 ||
      (!isConditionalPenaltyPayment &&
        (NEW_OBLIGATION_SUB_RE.test(subFolded) || isPaymentNonTier)) ||
      NEW_ACTION_OBLIGATION_RE.test(subFolded)
    ) {
      if (pendingAccruing.length > 0) {
        above.push(...pendingAccruing);
        pendingAccruing.length = 0;
      }
      carriedPenalty = false;
      isColonListInClause = false;
    }
    if (penaltySpans.length === 0 && !carriedPenalty) {
      prevUnboundSub =
        nonPenaltySpans.length === 0 &&
        /\d+(?:[.,]\d+)?\s*(?:%|(?:percent|per\s+cent|phan\s+tram)\b)/i.test(subFolded)
          ? rawSub
          : null;
      continue;
    }
    prevUnboundSub = null;

    let boundAnyPercentInSub = false;
    let lastBoundPctEnd = -1;
    let i = 0;
    while (i < sub.length) {
      const ch = sub[i];
      if (ch >= "0" && ch <= "9") {
        if (i > 0 && isWordChar(sub[i - 1])) {
          i += 1;
          continue;
        }
        const start = i;
        while (i < sub.length && sub[i] >= "0" && sub[i] <= "9") {
          i += 1;
        }
        if (
          i + 1 < sub.length &&
          (sub[i] === "." || sub[i] === ",") &&
          sub[i + 1] >= "0" &&
          sub[i + 1] <= "9"
        ) {
          i += 1;
          while (i < sub.length && sub[i] >= "0" && sub[i] <= "9") {
            i += 1;
          }
        }
        const rawNumStr = sub.slice(start, i);
        const numStr = rawNumStr.replace(",", ".");
        let afterNum = i;
        if (afterNum < sub.length && sub[afterNum] === ")") {
          afterNum += 1;
        }
        if (afterNum < sub.length && sub[afterNum] === " ") {
          afterNum += 1;
        }
        // Skip one short parenthesized spelled-out form between digits and unit (e.g. `20 (hai mươi) phần trăm`, `20 (twenty) percent`)
        if (afterNum < sub.length && sub[afterNum] === "(") {
          const closeParen = sub.indexOf(")", afterNum + 1);
          if (
            closeParen !== -1 &&
            closeParen - afterNum <= 36 &&
            !/[(;.]/.test(sub.slice(afterNum + 1, closeParen))
          ) {
            afterNum = closeParen + 1;
            if (afterNum < sub.length && sub[afterNum] === " ") {
              afterNum += 1;
            }
          }
        }
        let matchedUnit = null;
        let unitEnd = afterNum;
        if (sub[afterNum] === "%") {
          matchedUnit = "%";
          unitEnd = afterNum + 1;
        } else if (
          subFolded.startsWith("percent", afterNum) &&
          !isWordChar(subFolded[afterNum + 7])
        ) {
          matchedUnit = " percent";
          unitEnd = afterNum + 7;
        } else if (
          subFolded.startsWith("per cent", afterNum) &&
          !isWordChar(subFolded[afterNum + 8])
        ) {
          matchedUnit = " per cent";
          unitEnd = afterNum + 8;
        } else if (
          subFolded.startsWith("phan tram", afterNum) &&
          !isWordChar(subFolded[afterNum + 9])
        ) {
          matchedUnit = " phan tram";
          unitEnd = afterNum + 9;
        }
        if (matchedUnit) {
          const val = Number(numStr);
          if (Number.isFinite(val) && val >= 0 && val <= 1000) {
            // Skip condition-threshold percentages BEFORE the penalty term (`Nếu giao thiếu trên 10% ... thì bị phạt 5%`)
            // OR AFTER a penalty term inside a trailing condition (`A penalty of 5% if the shortfall exceeds 10%`)
            const isLeadingCondition =
              penaltySpans.length > 0 &&
              start < penaltySpans[0][0] &&
              penaltySpans[0][0] - unitEnd > 4 &&
              (useDiacritics
                ? CONDITION_RESULT_DIACRITIC_RE.test(sub.slice(unitEnd, penaltySpans[0][0]))
                : CONDITION_RESULT_FOLDED_RE.test(subFolded.slice(unitEnd, penaltySpans[0][0])));
            const prevPenaltyEnd = penaltySpans.reduce(
              (maxE, [, e]) => (e <= start && e > maxE ? e : maxE),
              -1
            );
            const trailingAnchorEnd = Math.max(lastBoundPctEnd, prevPenaltyEnd);
            const sliceAfterAnchor =
              trailingAnchorEnd >= 0 ? subFolded.slice(trailingAnchorEnd, start) : "";
            const isBreachThresholdAfterBoundRate =
              lastBoundPctEnd >= 0 &&
              /\b(?:for|on|doi\s+voi|khi)\b[^%]{0,64}(?<!\bnot\s)(?<!\bnot\s+to\s)(?<!\bkhong\s)\b(?:exceeding|exceeds?|over|above|more\s+than|vuot(?:\s+qua)?|tren|qua)\s*$/i.test(
                sliceAfterAnchor
              ) &&
              !ESCALATION_BEFORE_PCT_RE.test(sliceAfterAnchor) &&
              !INLINE_CAP_BEFORE_PCT_RE.test(sliceAfterAnchor);
            const isTrailingCondition =
              isBreachThresholdAfterBoundRate ||
              (trailingAnchorEnd >= 0 &&
                TRAILING_CONDITION_BEFORE_PCT_RE.test(sliceAfterAnchor) &&
                !ESCALATION_BEFORE_PCT_RE.test(sliceAfterAnchor) &&
                !INLINE_CAP_BEFORE_PCT_RE.test(sliceAfterAnchor) &&
                (lastBoundPctEnd >= 0 ||
                  (CONDITION_COMPARATOR_BEFORE_PCT_RE.test(sliceAfterAnchor) &&
                    !RATE_INTRODUCER_BEFORE_PCT_RE.test(sliceAfterAnchor))));
            const prevPenaltyDist = minPrecedingSpanDistance(penaltySpans, start);
            // When a penalty term already precedes the percentage in this sub-clause, base-value/breach-object
            // nouns (`đặt cọc`, `deposit`, `tạm ứng`, `advance payment`) describe the breach rather than overriding
            // the penalty rate; keep strict overrides (`bồi thường`, `VAT`, `lãi suất`, `chiết khấu`).
            const prevNonPenaltyDist = minPrecedingSpanDistance(
              prevPenaltyDist < Infinity ? strictNonPenaltySpans : nonPenaltySpans,
              start
            );
            // Apply following-noun exemption ONLY to compensation nouns (`100% of actual damages`, `100% thiệt hại`),
            // NOT base-value nouns (`20% of the deposit`, `20% giá trị đặt cọc`).
            const nextCompSpan = findNearestFollowingSpan(compensationSpans, unitEnd);
            const betweenAfter = nextCompSpan
              ? subFolded.slice(unitEnd, nextCompSpan[0]).trim()
              : null;
            const followingCompGoverns =
              betweenAfter !== null &&
              (betweenAfter === "" ||
                betweenAfter === "of" ||
                betweenAfter === "of the" ||
                betweenAfter === "gia tri");
            const anyPenaltyDist = minSpanDistance(penaltySpans, start, unitEnd);
            // If a penalty term appeared earlier in `sub` and the percentage is introduced by a copula (`is`/`là`/`bằng`),
            // a nearer non-penalty noun (e.g. `penalty for late refund of the deposit is 20%`) describes the breach, not the rate.
            const introducedAsPenaltyRate =
              penaltySpans.length > 0 &&
              prevPenaltyDist < Infinity &&
              RATE_INTRODUCER_BEFORE_PCT_RE.test(
                subFolded.slice(Math.max(0, start - 16), start)
              );
            const governedByNonPenalty =
              (!introducedAsPenaltyRate &&
                prevNonPenaltyDist < prevPenaltyDist &&
                prevNonPenaltyDist < anyPenaltyDist) ||
              followingCompGoverns;
            if (!isLeadingCondition && !isTrailingCondition && !governedByNonPenalty) {
              const hadPrevPctInSub = lastBoundPctEnd >= 0;
              boundAnyPercentInSub = true;
              lastBoundPctEnd = unitEnd;
              const formatted = `${rawNumStr}${matchedUnit.trim() === "%" ? "%" : matchedUnit}`;
              const hasTrailingPerPeriod = PER_PERIOD_RATE_RE.test(
                subFolded.slice(unitEnd, Math.min(subFolded.length, unitEnd + 160))
              );
              const isInlineCap = INLINE_CAP_BEFORE_PCT_RE.test(
                subFolded.slice(Math.max(0, start - 36), start)
              );
              const isCapForPending =
                !hasTrailingPerPeriod &&
                (isCapContinuation ||
                  isAggregateCapSub ||
                  (isInlineCap &&
                    (penaltySpans.length === 0 ||
                      AGGREGATE_CAP_SUB_RE.test(subFolded) ||
                      pendingAccruing.length === 0 ||
                      hadPrevPctInSub)));
              const isPerPeriod =
                hasTrailingPerPeriod || (!isCapForPending && leadingPeriodActive);
              if (val > threshold) {
                if (isCapForPending) {
                  pendingAccruing.length = 0;
                  hadCompliantCapInClause = false;
                }
                above.push(formatted);
              } else if (isPerPeriod) {
                if (hadCompliantCapInClause) {
                  atOrBelow.push(formatted);
                } else {
                  pendingAccruing.push(formatted);
                }
                leadingPeriodActive = false;
              } else {
                if (isCapForPending) {
                  pendingAccruing.length = 0;
                  if (AGGREGATE_CAP_SUB_RE.test(subFolded)) {
                    hadCompliantCapInClause = true;
                  }
                }
                atOrBelow.push(formatted);
              }
            }
          }
        }
        continue;
      }
      i += 1;
    }
    // Clear carried penalty context once a percentage has been bound, unless inside a
    // colon-introduced schedule (`Mức phạt vi phạm: chậm giao hàng 5%, chậm thanh toán 20%`).
    if (boundAnyPercentInSub && !isColonListInClause) {
      carriedPenalty = false;
    }
  }
  return { above, atOrBelow, pendingAccruing };
}

/**
 * Builds a bounded excerpt centered around the first matched phrase so long clauses
 * (>320 chars) never clip out the actual triggering phrase.
 */
function buildCenteredExcerpt(rawClause, matchedPhrases, maxLen = 320) {
  const clean = String(rawClause ?? "").trim().replace(/\s+/g, " ");
  if (clean.length <= maxLen) {
    return clean;
  }
  const foldedClean = foldVietnameseDiacritics(normalizePlaybookString(clean));
  let hitIdx = -1;
  let hitLen = 0;
  for (const phrase of matchedPhrases) {
    const foldedPhrase = foldVietnameseDiacritics(normalizePlaybookString(phrase));
    const idx = findWordBoundedPhraseIndex(foldedClean, foldedPhrase);
    if (idx !== -1 && (hitIdx === -1 || idx < hitIdx)) {
      hitIdx = idx;
      hitLen = foldedPhrase.length;
    }
  }
  if (hitIdx === -1) {
    return `${clean.slice(0, maxLen - 3).trim()}...`;
  }
  // Map proportional position back into `clean` (lengths are equal or nearly equal after NFC/whitespace collapse)
  const ratio = foldedClean.length > 0 ? clean.length / foldedClean.length : 1;
  const approxCenter = Math.round((hitIdx + hitLen / 2) * ratio);
  const half = Math.floor((maxLen - 6) / 2);
  let start = Math.max(0, approxCenter - half);
  let end = Math.min(clean.length, start + (maxLen - 6));
  if (end === clean.length) {
    start = Math.max(0, clean.length - (maxLen - 6));
  }
  if (start > 0) {
    const nextSpace = clean.indexOf(" ", start);
    if (nextSpace !== -1 && nextSpace < start + 20) {
      start = nextSpace + 1;
    }
  }
  if (end < clean.length) {
    const prevSpace = clean.lastIndexOf(" ", end);
    if (prevSpace !== -1 && prevSpace > end - 20) {
      end = prevSpace;
    }
  }
  const prefix = start > 0 ? "..." : "";
  const suffix = end < clean.length ? "..." : "";
  return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
}

const BARE_CLAUSE_NUMBER_RE = /^(?:(?:section|article|clause|[đd]i[eề]u|kho[aả]n)\s+)?(?:\d+(?:\.\d+)*|[a-zA-Z])\.$/iu;

const TITLE_ABBREV_RE = /(?:^|[\s(])(?:mr|ms|mrs|dr|tp|st|vs)$/i;
const REF_ABBREV_RE = /(?:^|[\s(])(?:no|art|sec)$/i;
const CORP_ABBREV_RE = /(?:^|[\s(])(?:co|ltd|inc|corp|pte|llc|etc)$/i;

function isAbbreviationDot(text, i, start) {
  if (text[i] !== "." || i + 1 >= text.length || text[i + 1] === "\n") {
    return false;
  }
  const before = text.slice(Math.max(start, i - 10), i);
  if (TITLE_ABBREV_RE.test(before)) {
    return true;
  }
  const after = text.slice(i + 1, Math.min(text.length, i + 16));
  if (REF_ABBREV_RE.test(before)) {
    return /^\s*\d/.test(after);
  }
  if (CORP_ABBREV_RE.test(before)) {
    return (
      text[i + 1] === "," ||
      /^\s+[a-zà-ỹ]/u.test(after) ||
      /^\s+(?:co|ltd|inc|corp|pte|llc)\b/i.test(after)
    );
  }
  return false;
}

function splitContractClauses(text) {
  const rawSegments = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (isSentenceDelimiter(text, i)) {
      if (isAbbreviationDot(text, i, start)) {
        continue;
      }
      const end = /[.;!?]/.test(text[i]) ? i + 1 : i;
      const rawSlice = text.slice(start, end);
      const slice = rawSlice.trim().replace(/\s+/g, " ");
      if (slice.length > 0) {
        const leadingWsLen = rawSlice.length - rawSlice.trimStart().length;
        const startsNewLine =
          start === 0 ||
          /[\r\n]/.test(text[start - 1]) ||
          /[\r\n]/.test(rawSlice.slice(0, leadingWsLen));
        rawSegments.push({ text: slice, startsNewLine });
      }
      start = i + 1;
    }
  }
  if (start < text.length) {
    const rawTail = text.slice(start);
    const tail = rawTail.trim().replace(/\s+/g, " ");
    if (tail.length > 0) {
      const leadingWsLen = rawTail.length - rawTail.trimStart().length;
      const startsNewLine =
        start === 0 ||
        /[\r\n]/.test(text[start - 1]) ||
        /[\r\n]/.test(rawTail.slice(0, leadingWsLen));
      rawSegments.push({ text: tail, startsNewLine });
    }
  }

const BARE_HEADING_VERB_OR_PCT_RE =
  /(?:%|(?<![\p{L}\p{N}])(?:percent|per\s+cent|ph[aầ]n\s+tr[aă]m|shall|must|will|may|is|are|was|were|be|been|has|have|applies|apply|renews?|extends?|pays?|owes?|incurs?|bears?|accepts?|disclaims?|excludes?|waives?|notifies?|notify|transfers?|processes?|returns?|destroys?|phải|sẽ|được|chịu|bị|là|có|không|áp\s+dụng|gia\s+hạn|thanh\s+toán|chuyển|thông\s+báo|hoàn\s+trả|tiêu\s+hủy)(?![\p{L}\p{N}]))/iu;

function isBareSectionHeading(seg) {
  if (seg.length === 0 || seg.length > 64) return false;
  if (/[.;?!:]/.test(seg.slice(-1)) || seg.includes(":")) return false;
  return !BARE_HEADING_VERB_OR_PCT_RE.test(seg);
}

  // Merge bare list-item numbering (e.g. `1.`, `2.`, `Điều 1.`) and bare section headings
  // (e.g. `7. Liquidated Damages\nTotal liquidated damages shall not exceed 8%.`) with the following clause,
  // while keeping the bare heading separate from the body so numeric penalty scanning does not bind a
  // heading word like `Penalties` in `5. Payment and Penalties` to an ordinary payment instalment.
  const merged = [];
  let pendingHeading = null;
  let pendingHeadingNewLine = true;
  for (let i = 0; i < rawSegments.length; i += 1) {
    const { text: seg, startsNewLine } = rawSegments[i];
    if (BARE_CLAUSE_NUMBER_RE.test(seg) && i + 1 < rawSegments.length) {
      rawSegments[i + 1] = {
        text: `${seg} ${rawSegments[i + 1].text}`,
        startsNewLine,
      };
      continue;
    }
    if (isBareSectionHeading(seg) && i + 1 < rawSegments.length) {
      if (!pendingHeading) {
        pendingHeadingNewLine = startsNewLine;
      }
      pendingHeading = pendingHeading ? `${pendingHeading} — ${seg}` : seg;
      continue;
    }
    if (pendingHeading) {
      merged.push({
        raw: `${pendingHeading} — ${seg}`,
        heading: pendingHeading,
        bodyRaw: seg,
        startsNewLine: pendingHeadingNewLine,
      });
      pendingHeading = null;
    } else {
      merged.push({ raw: seg, heading: null, bodyRaw: null, startsNewLine });
    }
  }

  return merged.map(({ raw, heading, bodyRaw, startsNewLine }) => ({
    raw,
    ...preparePlaybookText(raw),
    heading: heading ? preparePlaybookText(heading) : null,
    body: bodyRaw ? preparePlaybookText(bodyRaw) : null,
    startsNewLine,
  }));
}

/**
 * Evaluates contract text offline against a declarative Corporate Legal Playbook JSON ruleset.
 * Uses strictly linear-time, zero-RegExp phrase matching (ReDoS-safe) and returns bilingual
 * EN/VI redline suggestions, checklists, statutory reference starting points, and disclaimer.
 *
 * @param {unknown} rawText
 * @param {unknown} playbook
 * @param {{ lang?: "vi" | "en", categories?: string[] | null }} [options]
 * @returns {{
 *   playbookId: string,
 *   playbookVersion: string,
 *   playbookName: string,
 *   lang: "vi" | "en",
 *   truncated: boolean,
 *   summary: {
 *     totalRulesEvaluated: number,
 *     matchedCount: number,
 *     passedCount: number,
 *     highCount: number,
 *     mediumCount: number,
 *     lowCount: number,
 *     overallRisk: "HIGH" | "MEDIUM" | "LOW" | "CLEAR",
 *   },
 *   findings: Array<{
 *     ruleId: string,
 *     category: string,
 *     severity: "high" | "medium" | "low",
 *     mode: "risk_pattern" | "missing_safeguard",
 *     title: string,
 *     matchedPhrases: string[],
 *     matchedExcerpt: string,
 *     riskSummary: string,
 *     redlineSuggestion: string,
 *     checklist: string[],
 *     statutoryRefs: Array<{ doc_number: string, article?: string, canonical_uri?: string, note: string }>,
 *   }>,
 *   passedRules: Array<{
 *     ruleId: string,
 *     category: string,
 *     title: string,
 *     matchedSafeguards: string[],
 *   }>,
 *   disclaimer: string,
 * }}
 */
export function evaluatePlaybook(rawText, playbook, { lang = "vi", categories = null } = {}) {
  const validation = validatePlaybook(playbook);
  if (!validation.valid) {
    throw new Error(`Invalid playbook: ${validation.errors.join(" ")}`);
  }

  const locale = lang === "en" ? "en" : "vi";
  let categoryFilter = null;
  if (Array.isArray(categories) && categories.length > 0) {
    const unknown = categories.filter((c) => !PLAYBOOK_CATEGORY_SET.has(c));
    if (unknown.length > 0) {
      throw new Error(`Unknown playbook category: ${unknown.map(String).join(", ")}`);
    }
    categoryFilter = new Set(categories);
  }

  const activeRules = playbook.rules.filter(
    (rule) => !categoryFilter || categoryFilter.has(rule.category)
  );

  const disclaimer = playbook.disclaimers?.[locale] || LEGAL_DISCLAIMERS[locale];

  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    return {
      playbookId: playbook.id,
      playbookVersion: playbook.version,
      playbookName: playbook.name[locale],
      lang: locale,
      truncated: false,
      summary: {
        totalRulesEvaluated: activeRules.length,
        matchedCount: 0,
        passedCount: 0,
        highCount: 0,
        mediumCount: 0,
        lowCount: 0,
        overallRisk: "CLEAR",
      },
      findings: [],
      passedRules: [],
      disclaimer,
    };
  }

  const normalizedInput = rawText
    .normalize("NFC")
    .replace(/[\u00AD\u001F]/g, "")
    .replace(/\r\n?|[\v\f\u2028\u2029]/g, "\n");
  const truncated = normalizedInput.length > MAX_SCAN_TEXT_LENGTH;
  let boundedText = normalizedInput;
  if (truncated) {
    let cut = MAX_SCAN_TEXT_LENGTH;
    while (cut > 0 && !/\s/.test(normalizedInput[cut - 1])) {
      cut -= 1;
    }
    boundedText = normalizedInput.slice(0, cut > 0 ? cut : MAX_SCAN_TEXT_LENGTH);
  }

  const preparedFull = preparePlaybookText(boundedText);
  const clauses = splitContractClauses(boundedText);

  const findings = [];
  const passedRules = [];

  for (const rule of activeRules) {
    const isRiskPattern = rule.mode === "risk_pattern";

    if (Array.isArray(rule.match.all_phrases)) {
      const allOk = rule.match.all_phrases.every((phrase) =>
        matchPhraseInPreparedText(preparedFull, phrase)
      );
      if (!allOk) {
        continue;
      }
    }

    let riskSignalMatches = [];
    if (Array.isArray(rule.match.require_any_risk_signals)) {
      riskSignalMatches = rule.match.require_any_risk_signals.filter((phrase) =>
        matchPhraseInPreparedText(preparedFull, phrase, {
          rejectNegated: isRiskPattern,
          checkDisclaimers: isRiskPattern,
        })
      );
      if (riskSignalMatches.length === 0) {
        continue;
      }
    }

    // Collect every triggering clause with its matched triggers
    const rulePhraseOpts = {
      rejectNegated: true,
      checkDisclaimers: isRiskPattern,
      isTopicTrigger: !isRiskPattern,
      allowLiabilityListCarry: rule.match.party_scoped_safeguard === true,
    };
    const matchTriggerGroupsInScope = (scope) => {
      if (
        !Array.isArray(rule.match.trigger_clause_all_groups) ||
        rule.match.trigger_clause_all_groups.length === 0
      ) {
        return null;
      }
      const hits = [];
      const hitIndices = [];
      for (const group of rule.match.trigger_clause_all_groups) {
        let matchedPhrase = null;
        let matchedIdx = -1;
        for (const p of group) {
          const idx = findPhraseMatchInPreparedText(scope, p, rulePhraseOpts);
          if (idx !== -1) {
            matchedPhrase = p;
            matchedIdx = idx;
            break;
          }
        }
        if (matchedPhrase === null) return null;
        hits.push(matchedPhrase);
        hitIndices.push(matchedIdx);
      }
      // For party-scoped subject-predicate trigger groups (e.g. `liability` ... `is unlimited`),
      // require the subject noun to precede the predicate, not be inside `limitation of liability`
      // or a non-liability responsibility verb (`có trách nhiệm cung cấp`), and not be separated by
      // an unrelated SaaS usage/capacity subject (`users`, `usage`, `storage`, `người dùng`, `dung lượng`).
      if (rule.match.party_scoped_safeguard === true && hitIndices.length === 2) {
        if (hits[0] === "liability") {
          let subjIdx = hitIndices[0];
          while (
            subjIdx !== -1 &&
            /\blimitation\s+of\s*$/i.test(
              scope.normalized.slice(Math.max(0, subjIdx - 20), subjIdx)
            )
          ) {
            const nextRel = findWordBoundedPhraseIndex(
              scope.normalized.slice(subjIdx + "liability".length),
              "liability"
            );
            subjIdx = nextRel === -1 ? -1 : subjIdx + "liability".length + nextRel;
          }
          if (subjIdx === -1) {
            return null;
          }
          hitIndices[0] = subjIdx;
        }
        if (hitIndices[0] >= hitIndices[1]) {
          return null;
        }
        const betweenFolded = foldVietnameseDiacritics(
          scope.normalized.slice(hitIndices[0], hitIndices[1])
        ).trimEnd();
        const isLiabilityComplement =
          /^(?:liability\s+(?:for|arising\s+from|relating\s+to|with\s+respect\s+to)|trach\s+nhiem(?:\s+boi\s+thuong)?(?:\s+cua\s+[^,]{1,32})?\s+(?:doi\s+voi|ve))\b/i.test(
            betweenFolded
          );
        if (
          !isLiabilityComplement &&
          /\b(?:users?|usage|storage|bandwidth|seats?|accounts?|requests?|api\s+calls?|licenses?|nguoi\s+dung|truy\s+cap|dung\s+luong|bang\s+thong|tai\s+khoan|luot\s+goi|so\s+luong)\s*$/i.test(
            betweenFolded
          )
        ) {
          return null;
        }
        const isNonLiabilityDuty = (text) =>
          /\bco\s+trach\s+nhiem\s+(?!boi\s+thuong\b|chiu\b|thanh\s+toan\b)[a-z]+/i.test(text) ||
          /\bchiu\s+trach\s+nhiem\s+(?:cung\s+cap|ho\s+tro|bao\s+tri|thuc\s+hien|van\s+hanh|bao\s+mat)\b/i.test(
            text
          );
        if (hits[0] === "trách nhiệm") {
          let subjIdx = hitIndices[0];
          const isDutyAt = (idx) => {
            const around = foldVietnameseDiacritics(
              scope.normalized.slice(Math.max(0, idx - 8), Math.min(scope.normalized.length, idx + 32))
            );
            return isNonLiabilityDuty(around);
          };
          while (subjIdx !== -1 && isDutyAt(subjIdx)) {
            const nextRel = findWordBoundedPhraseIndex(
              scope.normalized.slice(subjIdx + "trách nhiệm".length),
              "trách nhiệm"
            );
            subjIdx = nextRel === -1 ? -1 : subjIdx + "trách nhiệm".length + nextRel;
          }
          if (subjIdx === -1 || subjIdx >= hitIndices[1]) {
            return null;
          }
          hitIndices[0] = subjIdx;
        }
        const aroundFirstFolded = foldVietnameseDiacritics(
          scope.normalized.slice(Math.max(0, hitIndices[0] - 8), Math.min(scope.normalized.length, hitIndices[0] + 32))
        );
        if (isNonLiabilityDuty(aroundFirstFolded)) {
          return null;
        }
        if (hits[1] === "không giới hạn") {
          const beforePred = foldVietnameseDiacritics(
            scope.normalized.slice(Math.max(0, hitIndices[1] - 24), hitIndices[1])
          );
          const afterPred = foldVietnameseDiacritics(
            scope.normalized.slice(
              hitIndices[1] + hits[1].length,
              Math.min(scope.normalized.length, hitIndices[1] + hits[1].length + 14)
            )
          );
          if (
            /\b(?:bao\s+gom|ke\s+ca)(?:\s+(?:va|nhung|ma))?\s*$/i.test(beforePred) ||
            /^\s*(?:o|boi|so\s+lan|so\s+luong|thoi\s+gian|dung\s+luong|luot)\b/i.test(afterPred)
          ) {
            return null;
          }
        }
      }
      return hits;
    };

    const triggeringClauses = [];
    let listPenaltyLeadIn = false;
    let listLeadInStyle = null;
    let listMarkerStyle = null;
    const openAccruings = [];
    let prevClauseWasCompliantCap = false;
    let activeSectionAggregateCap = false;
    let prevClauseBoundPenaltySemi = false;
    for (let ci = 0; ci < clauses.length; ci += 1) {
      const clause = clauses[ci];
      const phraseHits = rule.match.any_phrases.filter((phrase) =>
        matchPhraseInPreparedText(clause, phrase, rulePhraseOpts)
      );
      if (
        Array.isArray(rule.match.trigger_clause_all_groups) &&
        rule.match.trigger_clause_all_groups.length > 0
      ) {
        const triggerScopes =
          rule.match.party_scoped_safeguard === true
            ? clause.raw
                .split(PARTY_CONTRAST_SPLIT_RE)
                .map((s) => s.trim())
                .filter(Boolean)
                .map((s) => preparePlaybookText(s))
            : [clause];
        for (const scope of triggerScopes) {
          const hits = matchTriggerGroupsInScope(scope);
          if (hits) {
            const anchorHit = hits[hits.length - 1];
            if (!phraseHits.includes(anchorHit)) {
              phraseHits.push(anchorHit);
            }
          }
        }
      }
      let numericHits = [];
      let allBoundPercentagesCompliant = false;
      if (rule.match.numeric_percent_above) {
        const { context_any_phrases: ctxPhrases, threshold } = rule.match.numeric_percent_above;
        const currentMarkerStyle = detectListMarkerStyle(clause.raw);
        const closesOuterSection =
          Boolean(clause.heading) ||
          (listLeadInStyle !== null && currentMarkerStyle === listLeadInStyle);
        if (closesOuterSection) {
          activeSectionAggregateCap = false;
        }
        const matchesListStyle =
          !closesOuterSection &&
          currentMarkerStyle !== null &&
          (listMarkerStyle === null || currentMarkerStyle === listMarkerStyle);
        const isSameLineContinuation =
          listPenaltyLeadIn &&
          !closesOuterSection &&
          currentMarkerStyle === null &&
          !clause.startsNewLine;
        const isListContinuation =
          listPenaltyLeadIn &&
          !closesOuterSection &&
          (matchesListStyle ||
            isSameLineContinuation ||
            (ci > 0 && clauses[ci - 1].raw.endsWith(";")) ||
            (ci > 0 && clauses[ci - 1].raw.endsWith(":")));
        if (isListContinuation && listMarkerStyle === null && currentMarkerStyle !== null) {
          listMarkerStyle = currentMarkerStyle;
        }
        const isSemicolonTierContinuation =
          prevClauseBoundPenaltySemi && TIER_CONTINUATION_RE.test(clause.folded);
        let headingPenaltyCarry = false;
        const pctScanTarget = clause.body ?? clause;
        if (clause.heading && clause.body) {
          const headingHasPenalty = ctxPhrases.some((p) =>
            matchPhraseInPreparedText(clause.heading, p, { checkNegation: false })
          );
          if (headingHasPenalty) {
            const bodyFolded = clause.body.folded;
            const bodyHasPaymentOrDeposit =
              /\b(?:deposit|advance\s+payment|down\s+payment|install?ment|milestone\s+payment|upon\s+signing|upon\s+delivery|dat\s+coc|tam\s+ung|thanh\s+toan|ky\s+ket)\b/i.test(
                bodyFolded
              ) || NEW_OBLIGATION_SUB_RE.test(bodyFolded);
            const bodyHasBreachOrDelay =
              /\b(?:breach|default|delay|late|overdue|fail(?:s|ure)?|penalty|penalties|liquidated\s+damages|vi\s+pham|cham|tre|phat)\b/i.test(
                bodyFolded
              );
            headingPenaltyCarry = !bodyHasPaymentOrDeposit || bodyHasBreachOrDelay;
          }
        }
        const isFollowingCapAfterAccruing =
          openAccruings.some((acc) => acc.clauseIdx === ci - 1) &&
          CAP_CONTINUATION_RE.test(clause.folded);
        const pctScan = scanBoundPercentages(pctScanTarget, ctxPhrases, threshold, {
          inheritedPenalty:
            isListContinuation ||
            isSemicolonTierContinuation ||
            headingPenaltyCarry ||
            isFollowingCapAfterAccruing,
        });
        prevClauseBoundPenaltySemi =
          clause.raw.endsWith(";") &&
          (pctScan.above.length > 0 ||
            pctScan.atOrBelow.length > 0 ||
            pctScan.pendingAccruing.length > 0);
        const isFollowingCap =
          (AGGREGATE_CAP_SUB_RE.test(clause.folded) ||
            CAP_CONTINUATION_RE.test(clause.folded)) &&
          pctScan.atOrBelow.length > 0 &&
          pctScan.above.length === 0 &&
          pctScan.pendingAccruing.length === 0;
        let specificCapBreach = null;
        if (isFollowingCap) {
          const capBreachMatch =
            /\b(?:penalt(?:y|ies)|liquidated\s+damages)\s+for\s+(?!breach\b|any\s+breach\b|all\s+breaches\b|violations?\b|non-performance\b)([a-z0-9\s]{3,32}?)\s+(?:shall|will|is|are|may|not|capped)\b/i.exec(
              clause.folded
            ) ??
            /\bphat\s+(?:doi\s+voi|cho|vi)\s+(?!vi\s+pham\b|moi\s+vi\s+pham\b)([a-z0-9\s]{3,32}?)\s+(?:khong|toi\s+da|la)\b/i.exec(
              clause.folded
            );
          specificCapBreach = capBreachMatch ? capBreachMatch[1].trim() : null;
        }
        if (openAccruings.length > 0 && isFollowingCap) {
          const remainingAccruings = [];
          for (const acc of openAccruings) {
            const coversAcc =
              !specificCapBreach || clauses[acc.clauseIdx].folded.includes(specificCapBreach);
            if (coversAcc) {
              for (const prevTrigger of triggeringClauses) {
                if (prevTrigger.idx === acc.clauseIdx && !prevTrigger.hasNumericHit) {
                  prevTrigger.allBoundPercentagesCompliant = true;
                }
              }
            } else {
              remainingAccruings.push(acc);
            }
          }
          openAccruings.length = 0;
          openAccruings.push(...remainingAccruings);
        }
        const hasCompliantCapContext = prevClauseWasCompliantCap || activeSectionAggregateCap;
        const effectivePendingList = hasCompliantCapContext ? [] : pctScan.pendingAccruing;
        for (const rate of effectivePendingList) {
          openAccruings.push({ clauseIdx: ci, rate });
        }
        numericHits = pctScan.above;
        allBoundPercentagesCompliant =
          pctScan.above.length === 0 &&
          (pctScan.atOrBelow.length > 0 ||
            (pctScan.pendingAccruing.length > 0 && hasCompliantCapContext)) &&
          effectivePendingList.length === 0;

        // Keep `prevClauseWasCompliantCap` set through consecutive accruing clauses under a shared cap,
        // and keep an overall section aggregate cap active until the next section heading/outer marker.
        if (isFollowingCap && effectivePendingList.length === 0) {
          prevClauseWasCompliantCap = true;
          if (AGGREGATE_CAP_SUB_RE.test(clause.folded) && !specificCapBreach) {
            activeSectionAggregateCap = true;
          }
        } else if (pctScan.pendingAccruing.length === 0) {
          prevClauseWasCompliantCap = false;
        }

        // Track colon list lead-ins (e.g. `Mức phạt vi phạm như sau:\n- Chậm giao hàng: 20%`
        // or `Mức phạt vi phạm như sau: chậm giao hàng 5%; chậm thanh toán 20%.`) as well as
        // numbered sub-clause schedules under a penalty section heading (`Điều 8. Phạt vi phạm\n8.1 ...`).
        // Never treat a completed item ending in `;` (without a colon schedule) as a lead-in.
        const hasPenaltyTermHere = ctxPhrases.some((p) =>
          matchPhraseInPreparedText(clause, p, { rejectNegated: true, checkDisclaimers: true })
        );
        const opensSchedule =
          hasPenaltyTermHere &&
          (clause.raw.endsWith(":") ||
            (clause.raw.includes(":") && clause.raw.endsWith(";")));
        const bodyMarkerStyle = clause.body ? detectListMarkerStyle(clause.body.normalized) : null;
        if (opensSchedule) {
          listPenaltyLeadIn = true;
          listLeadInStyle = currentMarkerStyle;
          listMarkerStyle = null;
        } else if (headingPenaltyCarry && bodyMarkerStyle !== null) {
          listPenaltyLeadIn = true;
          listLeadInStyle = clause.heading ? detectListMarkerStyle(clause.heading.normalized) : null;
          listMarkerStyle = bodyMarkerStyle;
        } else if (!isListContinuation) {
          listPenaltyLeadIn = false;
          listLeadInStyle = null;
          listMarkerStyle = null;
        }
      }
      if (phraseHits.length > 0 || numericHits.length > 0) {
        triggeringClauses.push({
          idx: ci,
          hasNumericHit: numericHits.length > 0,
          allBoundPercentagesCompliant,
          phrases: Array.from(new Set([...phraseHits, ...numericHits, ...riskSignalMatches])),
        });
      }
    }
    for (const acc of openAccruings) {
      triggeringClauses.push({
        idx: acc.clauseIdx,
        hasNumericHit: true,
        allBoundPercentagesCompliant: false,
        phrases: [acc.rate],
      });
    }

    if (triggeringClauses.length === 0) {
      continue;
    }

    const unlessPhrases = Array.isArray(rule.match.unless_any_phrases)
      ? rule.match.unless_any_phrases
      : [];
    const unlessGroups = Array.isArray(rule.match.unless_clause_all_groups)
      ? rule.match.unless_clause_all_groups
      : [];
    const allowExclusionSafeguard = rule.match.allow_exclusion_safeguard === true;
    const safeguardOpts = {
      rejectNegated: true,
      checkDisclaimers: true,
      isSafeguard: true,
      allowExclusionSafeguard,
    };

    const matchClauseGroups = (clause) => {
      if (unlessGroups.length === 0) return [];
      const firstHit = unlessGroups[0].find((p) =>
        matchPhraseInPreparedText(clause, p, safeguardOpts)
      );
      if (!firstHit) return [];
      if (unlessGroups.length === 1) return [firstHit];
      // Require groups 1..N (e.g. `personal data breach` + `24/48/72 hours`) to co-occur within the
      // same conjunction-delimited sub-clause so an unrelated deadline (`service outages within 24 hours
      // and personal data breach within 30 days`) cannot satisfy the safeguard.
      const rawSubs = clause.raw
        .split(
          /(?:;|,?\s+(?:provided\s+that|but|while|whereas|tuy\s+nhiên|nhưng)\s+|\s+(?:and|và|va)\s+(?!(?:in\s+(?:no|any)\s+event|no\s+later|not\s+(?:later|exceed(?:ing)?|to\s+exceed)|within|không\s+quá|trong\s+vòng)(?![\p{L}\p{N}])))/iu
        )
        .flatMap((seg) => {
          const commaParts = seg.split(",").map((s) => s.trim()).filter(Boolean);
          if (commaParts.length <= 1) return commaParts;
          const out = [commaParts[0]];
          for (let ci = 1; ci < commaParts.length; ci += 1) {
            if (
              /\b(?:hours?|days?|months?|years?|gio|ngay|thang|nam)\b/i.test(
                foldVietnameseDiacritics(out[out.length - 1])
              )
            ) {
              out.push(commaParts[ci]);
            } else {
              out[out.length - 1] = `${out[out.length - 1]}, ${commaParts[ci]}`;
            }
          }
          return out;
        })
        .map((s) => s.trim())
        .filter(Boolean);
      // Merge coordinated recipients/nouns (`Controller and the competent authority within 72 hours`)
      // whenever the left fragment has no time-duration unit of its own; keep splitting when the left
      // fragment already carries a duration (`service outages within 24 hours` / `one-year terms`).
      const subEntries = [];
      const NEW_ACTION_PART_RE =
        /^(?:(?:the\s+)?(?:provider|vendor|licensor|supplier|customer|client|buyer|processor|controller|party|either\s+party|ben\s+[ab]|nha\s+cung\s+cap|khach\s+hang)\s+(?:may|shall|will|must|can|gives?|changes?|modifies?|increases?|notifies?|restores?|phai|se|duoc|co\s+quyen)\b|(?:shall|must|may|will|restore|remediate|fix|resolve|pay|change|modify|increase|update|provide|deliver|return|destroy|implement|maintain|khac\s+phuc|sua\s+chua|thay\s+doi|tang|cap\s+nhat|cung\s+cap|thanh\s+toan)\b|(?:all\s+|the\s+)?(?:invoices?|fees?|payments?|charges?|bills?|hoa\s+don|phi\s+dich\s+vu)\s+(?:are|is|shall\s+be|will\s+be|phai|duoc)\b)/i;
      const groupPhraseSet = new Set(
        unlessGroups.flat().map((p) => getPreparedPhrase(p).folded)
      );
      const ruleHasDurationGroup = unlessGroups.some((g) =>
        g.some((p) => /\b(?:hours?|days?|months?|years?|gio|ngay|thang|nam)\b/i.test(getPreparedPhrase(p).folded))
      );
      for (const part of rawSubs) {
        const foldedPart = foldVietnameseDiacritics(part);
        const leadingVerb = foldedPart
          .replace(/^(?:shall|must|may|will|phai|se)\s+/i, "")
          .split(/\s+/)[0];
        const leadsWithRuleGroupTerm =
          Boolean(leadingVerb) &&
          (groupPhraseSet.has(leadingVerb) ||
            (leadingVerb === "thong" && foldedPart.startsWith("thong bao")));
        const startsNewAction = !leadsWithRuleGroupTerm && NEW_ACTION_PART_RE.test(foldedPart);
        if (
          subEntries.length > 0 &&
          !startsNewAction &&
          (!ruleHasDurationGroup ||
            !/\b(?:hours?|days?|months?|years?|gio|ngay|thang|nam)\b/i.test(
              foldVietnameseDiacritics(subEntries[subEntries.length - 1].text)
            ))
        ) {
          subEntries[subEntries.length - 1].text = `${subEntries[subEntries.length - 1].text} and ${part}`;
        } else {
          subEntries.push({ text: part, startsNewAction });
        }
      }
      const preparedEntries =
        subEntries.length > 1
          ? subEntries.map((e) => ({ prepared: preparePlaybookText(e.text), startsNewAction: e.startsNewAction }))
          : [{ prepared: clause, startsNewAction: false }];
      for (const entry of preparedEntries) {
        const localFirstHit = unlessGroups[0].find((p) =>
          matchPhraseInPreparedText(entry.prepared, p, safeguardOpts)
        );
        const effectiveFirstHit = localFirstHit ?? (!entry.startsNewAction ? firstHit : null);
        if (!effectiveFirstHit) {
          continue;
        }
        const restHits = [];
        let allMatched = true;
        for (let gi = 1; gi < unlessGroups.length; gi += 1) {
          const hit = unlessGroups[gi].find(
            (p) =>
              !(p === "unless" && /\bunless\s+otherwise\s+agreed\b/i.test(entry.prepared.folded)) &&
              matchPhraseInPreparedText(entry.prepared, p, safeguardOpts)
          );
          if (!hit) {
            allMatched = false;
            break;
          }
          restHits.push(hit);
        }
        if (allMatched) {
          if (
            rule.id === "pdpa-breach-notification-72h" &&
            (restHits[0] === "security incident" ||
              restHits[0] === "security breach" ||
              restHits[0] === "sự cố bảo mật" ||
              restHits[0] === "sự cố an ninh") &&
            !/\b(?:personal\s+data|du\s+lieu\s+ca\s+nhan)\b/i.test(clause.folded)
          ) {
            continue;
          }
          if (
            rule.id === "saas-auto-renewal" &&
            (restHits[0] === "unless" || restHits[0] === "trừ khi") &&
            !/\b(?:auto(?:matically)?[\s-](?:be\s+)?(?:renew(?:s|ed|al)?|extend(?:s|ed)?)|renew(?:s|ed)?\s+automatically|tu\s+dong(?:\s+duoc)?\s+gia\s+han|(?:before|prior\s+to)\s+(?:the\s+)?(?:expiry|expiration|end\s+of\s+(?:the\s+)?(?:initial\s+|current\s+|then[-\s]current\s+|applicable\s+|renewal\s+|such\s+)?term|renewal)|truoc\s+(?:ngay\s+)?het\s+han|truoc\s+khi\s+gia\s+han)\b/i.test(
              entry.prepared.folded
            )
          ) {
            continue;
          }
          return [effectiveFirstHit, ...restHits];
        }
      }
      return [];
    };

    if (rule.mode === "missing_safeguard") {
      // Document-wide safeguard search across all clauses (e.g., NDA title in Section 1, return/destroy in Section 8).
      // For `allow_exclusion_safeguard` rules (NDA carve-outs), require a real exclusion/exception marker
      // in the matching clause or carried forward from a list lead-in so affirmative inclusions
      // (`Confidential Information includes information independently developed...`) cannot suppress findings;
      // compelled-disclosure phrases (`required by law`, `court order`, etc.) allow confidentiality context.
      const STRICT_EXCLUSION_MARKER_RE =
        /\b(?:exclud(?:e|es|ed|ing)|exclusions?|does\s+not\s+include|do\s+not\s+include|shall\s+not\s+include|not\s+include|not\s+apply|not\s+extend\s+to|no\s+obligation|no\s+duty|exempt(?:ed|ion)?|carve[\s-]out|except(?:ions?)?|other\s+than|save\s+for|khong\s+bao\s+gom|khong\s+ap\s+dung|khong\s+duoc\s+xem\s+la|khong\s+duoc\s+coi\s+la|khong\s+co\s+nghia\s+vu|ngoai\s+tru|loai\s+tru|tru\s+truong\s+hop|tru\s+khi)\b/i;
      const LOOSE_NDA_CONTEXT_RE =
        /\b(?:confidential|non-disclosure|disclos(?:e|ed|ure)|thong\s+tin\s+mat|bao\s+mat|tiet\s+lo)\b/i;
      const isCompelledDisclosurePhrase = (phrase) =>
        /(?:required\s+by|compelled\s+by|pursuant\s+to\s+a\s+court\s+order|theo\s+yeu\s+cau\s+cua\s+co\s+quan\s+nha\s+nuoc)/i.test(
          getPreparedPhrase(phrase).folded
        );
      const computeContextCarryFlags = (re) => {
        const flags = new Array(clauses.length);
        let carryFromPrev = false;
        for (let i = 0; i < clauses.length; i += 1) {
          const selfMatch = re.test(clauses[i].folded);
          const hasCtx = selfMatch || carryFromPrev;
          flags[i] = hasCtx;
          const raw = clauses[i].raw;
          const isListOrLeadIn =
            raw.endsWith(":") || raw.endsWith(";") || detectListMarkerStyle(raw) !== null;
          if (!isListOrLeadIn) {
            carryFromPrev = false;
          } else if (raw.endsWith(":")) {
            carryFromPrev = selfMatch;
          } else {
            carryFromPrev = hasCtx;
          }
        }
        return flags;
      };
      const strictExclusionContextByClause = allowExclusionSafeguard
        ? computeContextCarryFlags(STRICT_EXCLUSION_MARKER_RE)
        : null;
      const looseExclusionContextByClause = allowExclusionSafeguard
        ? computeContextCarryFlags(LOOSE_NDA_CONTEXT_RE)
        : null;
      const clauseHasExclusionContext = (ci, phrase = null) => {
        if (rule.id === "nda-perpetual-or-missing-return") {
          const cf = clauses[ci].folded;
          const mentionsConf =
            /\b(?:confidential|non-disclosure|thong\s+tin\s+mat|tai\s+lieu\s+mat|bao\s+mat)\b/i.test(
              cf
            );
          const mentionsNonNdaObject =
            /\b(?:software|program|application|game|hardware|equipment|devices?|phan\s+mem|thiet\s+bi|phan\s+cung)\b/i.test(
              cf
            );
          if (!mentionsConf && mentionsNonNdaObject) {
            return false;
          }
          return true;
        }
        if (!allowExclusionSafeguard) return true;
        if (strictExclusionContextByClause[ci] === true) return true;
        if (phrase && isCompelledDisclosurePhrase(phrase)) {
          return looseExclusionContextByClause[ci] === true;
        }
        return false;
      };
      const safeguardMatches = unlessPhrases.filter((phrase) =>
        clauses.some(
          (clause, ci) =>
            matchPhraseInPreparedText(clause, phrase, safeguardOpts) &&
            clauseHasExclusionContext(ci, phrase)
        )
      );
      if (safeguardMatches.length === 0 && unlessGroups.length > 0) {
        for (let ci = 0; ci < clauses.length; ci += 1) {
          if (!clauseHasExclusionContext(ci)) continue;
          const coHits = matchClauseGroups(clauses[ci]);
          if (coHits.length > 0) {
            safeguardMatches.push(coHits.join(" + "));
            break;
          }
        }
      }
      if (safeguardMatches.length > 0) {
        passedRules.push({
          ruleId: rule.id,
          category: rule.category,
          title: rule.title[locale],
          matchedSafeguards: safeguardMatches,
        });
        continue;
      }

      const firstTrigger = triggeringClauses[0];
      const matchedPhrases = Array.from(
        new Set(triggeringClauses.flatMap((t) => t.phrases))
      );
      findings.push({
        ruleId: rule.id,
        category: rule.category,
        severity: rule.severity,
        mode: rule.mode,
        title: rule.title[locale],
        matchedPhrases,
        matchedExcerpt: buildCenteredExcerpt(
          clauses[firstTrigger.idx].raw,
          firstTrigger.phrases,
          320
        ),
        riskSummary: rule.risk_summary[locale],
        redlineSuggestion: rule.redline_suggestion[locale],
        checklist: [...rule.checklist[locale]],
        statutoryRefs: rule.statutory_refs.map((ref) => ({
          doc_number: ref.doc_number,
          ...(ref.article ? { article: ref.article } : {}),
          ...(ref.canonical_uri ? { canonical_uri: ref.canonical_uri } : {}),
          note: ref.note[locale],
        })),
      });
      continue;
    }

    // `risk_pattern`: evaluate EVERY triggering clause strictly within that clause itself.
    // For party-scoped rules (e.g. `saas-unlimited-liability`), split on party-contrast boundaries
    // so Party A's cap never hides Party B's unlimited liability in the same sentence.
    const partyScopedSafeguard = rule.match.party_scoped_safeguard === true;
    const allSafeguardsFound = new Set();
    let firstUnguarded = null;
    for (const trigger of triggeringClauses) {
      const triggerClause = clauses[trigger.idx];
      let effectiveSegments = [triggerClause];
      if (partyScopedSafeguard) {
        const contrastParts = triggerClause.raw
          .split(PARTY_CONTRAST_SPLIT_RE)
          .map((part) => part.trim())
          .filter(Boolean);
        if (contrastParts.length > 1) {
          const triggeredParts = contrastParts
            .map((rawPart) => ({ raw: rawPart, ...preparePlaybookText(rawPart) }))
            .filter(
              (seg) =>
                rule.match.any_phrases.some((p) =>
                  matchPhraseInPreparedText(seg, p, rulePhraseOpts)
                ) || matchTriggerGroupsInScope(seg) !== null
            );
          if (triggeredParts.length > 0) {
            effectiveSegments = triggeredParts;
          }
        }
      }
      let clauseUnguarded = false;
      for (const seg of effectiveSegments) {
        let localSafeguards = [];
        if (!trigger.hasNumericHit) {
          localSafeguards = unlessPhrases.filter((phrase) =>
            matchPhraseInPreparedText(seg, phrase, safeguardOpts)
          );
          const isProviderOnlyRenewalOptOut = (foldedText) => {
            if (rule.id !== "saas-auto-renewal") return false;
            const hasProviderSubject =
              /\b(?:the\s+)?(?:provider|vendor|licensor|supplier|nha\s+cung\s+cap)\s+(?:(?:may|shall|will|can|co\s+quyen|duoc)\s+)?(?:gives?|provides?|sends?|delivers?|notifies?|opts?\s+out|terminates?|gui|thong\s+bao|tu\s+choi|cham\s+dut)\b/i.test(
                foldedText
              );
            const hasProviderPassive =
              /\b(?:terminated|cancelled|canceled|given|sent|delivered|issued|notified|notice|cham\s+dut|huy\s+bo|gui|thong\s+bao)\s+(?:by|boi)\s+(?:the\s+)?(?:provider|vendor|licensor|supplier|nha\s+cung\s+cap)\b/i.test(
                foldedText
              );
            if (!hasProviderSubject && !hasProviderPassive) return false;
            const hasCustomerOrMutualSubject =
              /\b(?:either\s+party|both\s+parties|each\s+party|the\s+parties|(?:the\s+)?(?:customer|client|buyer|licensee|subscriber|khach\s+hang|ben\s+su\s+dung|mot\s+ben|moi\s+ben|hai\s+ben|cac\s+ben))\s+(?:(?:or|and|hoac|va)\s+(?:the\s+)?(?:provider|vendor|licensor|supplier|customer|client|buyer|licensee|subscriber|nha\s+cung\s+cap|khach\s+hang)\s+)?(?:(?:may|shall|will|can|co\s+quyen|duoc)\s+)?(?:gives?|provides?|sends?|delivers?|notifies?|opts?\s+out|terminates?|gui|thong\s+bao|tu\s+choi|cham\s+dut)\b/i.test(
                foldedText
              );
            const hasCustomerOrMutualPassive =
              /\b(?:by|boi)\s+(?:(?:the\s+)?(?:provider|vendor|licensor|supplier|nha\s+cung\s+cap)\s+(?:or|and|hoac|va)\s+)?(?:either\s+party|both\s+parties|each\s+party|the\s+parties|(?:the\s+)?(?:customer|client|buyer|licensee|subscriber|khach\s+hang|ben\s+su\s+dung|mot\s+ben|moi\s+ben|hai\s+ben|cac\s+ben))\b/i.test(
                foldedText
              );
            return !hasCustomerOrMutualSubject && !hasCustomerOrMutualPassive;
          };
          const RENEWAL_EXPIRY_LINK_RE =
            /\b(?:(?:before|prior\s+to)\s+(?:the\s+)?(?:expiry|expiration|end\s+of\s+(?:the\s+)?(?:initial\s+|current\s+|then[-\s]current\s+|applicable\s+|renewal\s+|such\s+)?term|renewal)|truoc\s+(?:ngay\s+)?het\s+han|truoc\s+khi\s+gia\s+han)\b/i;
          const RENEWAL_EXPLICIT_OPTOUT_TERMS = new Set([
            "non-renewal",
            "opt out",
            "opt-out",
            "not to renew",
            "từ chối gia hạn",
            "không gia hạn",
            "không muốn gia hạn",
            "không có nhu cầu gia hạn",
            "không tiếp tục gia hạn",
          ]);
          if (localSafeguards.length === 0 && unlessGroups.length > 0) {
            const coHits = matchClauseGroups(seg);
            const isBreachOnlyTermination =
              rule.id === "saas-auto-renewal" &&
              coHits.length > 0 &&
              !RENEWAL_EXPLICIT_OPTOUT_TERMS.has(coHits[1]) &&
              !RENEWAL_EXPIRY_LINK_RE.test(seg.folded) &&
              /\b(?:for\s+(?:any\s+)?(?:material\s+|uncured\s+)?(?:breach|default|cause)|do\s+vi\s+pham|vi\s+pham\s+nghiem\s+trong)\b/i.test(
                seg.folded
              );
            if (
              coHits.length > 0 &&
              !isProviderOnlyRenewalOptOut(seg.folded) &&
              !isBreachOnlyTermination
            ) {
              localSafeguards.push(coHits.join(" + "));
            }
          }
          if (
            localSafeguards.length === 0 &&
            rule.id === "saas-auto-renewal" &&
            unlessGroups.length > 0
          ) {
            for (const adjIdx of [trigger.idx + 1, trigger.idx - 1]) {
              if (adjIdx < 0 || adjIdx >= clauses.length) continue;
              const adjClause = clauses[adjIdx];
              const adjCoHits = matchClauseGroups(adjClause);
              const isRenewalSpecificAdj =
                adjCoHits.length > 0 &&
                (RENEWAL_EXPLICIT_OPTOUT_TERMS.has(adjCoHits[1]) ||
                  RENEWAL_EXPIRY_LINK_RE.test(adjClause.folded));
              if (
                isRenewalSpecificAdj &&
                adjCoHits[1] !== "unless" &&
                adjCoHits[1] !== "trừ khi" &&
                !isProviderOnlyRenewalOptOut(adjClause.folded)
              ) {
                localSafeguards.push(adjCoHits.join(" + "));
                break;
              }
            }
          }
          if (localSafeguards.length === 0 && trigger.allBoundPercentagesCompliant) {
            localSafeguards.push(`<= ${rule.match.numeric_percent_above.threshold}%`);
          }
        }
        if (localSafeguards.length > 0) {
          for (const sg of localSafeguards) allSafeguardsFound.add(sg);
        } else {
          clauseUnguarded = true;
        }
      }
      if (clauseUnguarded && !firstUnguarded) {
        firstUnguarded = trigger;
      }
    }

    if (!firstUnguarded) {
      passedRules.push({
        ruleId: rule.id,
        category: rule.category,
        title: rule.title[locale],
        matchedSafeguards: Array.from(allSafeguardsFound),
      });
      continue;
    }

    findings.push({
      ruleId: rule.id,
      category: rule.category,
      severity: rule.severity,
      mode: rule.mode,
      title: rule.title[locale],
      matchedPhrases: firstUnguarded.phrases,
      matchedExcerpt: buildCenteredExcerpt(
        clauses[firstUnguarded.idx].raw,
        firstUnguarded.phrases,
        320
      ),
      riskSummary: rule.risk_summary[locale],
      redlineSuggestion: rule.redline_suggestion[locale],
      checklist: [...rule.checklist[locale]],
      statutoryRefs: rule.statutory_refs.map((ref) => ({
        doc_number: ref.doc_number,
        ...(ref.article ? { article: ref.article } : {}),
        ...(ref.canonical_uri ? { canonical_uri: ref.canonical_uri } : {}),
        note: ref.note[locale],
      })),
    });
  }

  findings.sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));

  const highCount = findings.filter((f) => f.severity === "high").length;
  const mediumCount = findings.filter((f) => f.severity === "medium").length;
  const lowCount = findings.filter((f) => f.severity === "low").length;
  const overallRisk =
    highCount > 0
      ? "HIGH"
      : mediumCount > 0
        ? "MEDIUM"
        : lowCount > 0
          ? "LOW"
          : truncated
            ? "INCOMPLETE"
            : "CLEAR";

  return {
    playbookId: playbook.id,
    playbookVersion: playbook.version,
    playbookName: playbook.name[locale],
    lang: locale,
    truncated,
    summary: {
      totalRulesEvaluated: activeRules.length,
      matchedCount: findings.length,
      passedCount: passedRules.length,
      highCount,
      mediumCount,
      lowCount,
      overallRisk,
    },
    findings,
    passedRules,
    disclaimer,
  };
}

/**
 * Formats a secret-redacted plain-text Word review comment summarizing
 * Playbook findings, redline suggestions, and mandatory non-legal-advice disclaimer.
 *
 * @param {ReturnType<typeof evaluatePlaybook>} evaluation
 * @param {{ lang?: "vi" | "en", maxFindings?: number }} [options]
 * @returns {string}
 */
export function formatPlaybookRedlineComment(
  evaluation,
  { lang, maxFindings = 5 } = {}
) {
  const locale = lang === "en" || (!lang && evaluation?.lang === "en") ? "en" : "vi";
  const overall = evaluation?.summary?.overallRisk ?? "CLEAR";
  const heading =
    locale === "en"
      ? `Playbook Review (${evaluation?.playbookId ?? "playbook"}) — Overall Risk: ${overall}`
      : `Rà soát Playbook (${evaluation?.playbookId ?? "playbook"}) — Mức rủi ro: ${overall}`;

  const allFindings = Array.isArray(evaluation?.findings) ? evaluation.findings : [];
  const cap = Math.max(1, maxFindings);
  const shownFindings = allFindings.slice(0, cap);
  const lines = shownFindings.map(
    (f) => `[${String(f.severity ?? "medium").toUpperCase()}] ${f.title} -> ${f.redlineSuggestion}`
  );
  if (allFindings.length > shownFindings.length) {
    const omitted = allFindings.length - shownFindings.length;
    lines.push(
      locale === "en"
        ? `... and ${omitted} more finding(s) not shown (review full Playbook results in the Task Pane).`
        : `... và còn ${omitted} phát hiện khác chưa hiển thị (xem đầy đủ trong thẻ Playbook).`
    );
  }
  if (evaluation?.truncated) {
    lines.push(
      locale === "en"
        ? "Warning: input text exceeded 20,000 characters and was truncated; split long contracts to review remaining clauses."
        : "Cảnh báo: văn bản vượt quá 20.000 ký tự nên đã bị cắt ngắn; hãy chia nhỏ hợp đồng để rà soát phần còn lại."
    );
  }
  if (lines.length === 0) {
    lines.push(
      locale === "en"
        ? "No playbook redline triggers matched the selected clause."
        : "Không phát hiện điều khoản rủi ro theo Playbook trong đoạn chọn."
    );
  }
  return formatWordCommentText({
    lang: locale,
    heading,
    lines,
    hasVbhn: false,
  });
}
