/**
 * Zero-dependency Vietnam Healthcare, Cosmetics, Functional Foods / Health Supplements,
 * Pharmacy & Medical Device MOH / DVCQG Compliance Auditor Engine
 * (`examples/vn-healthcare-cosmetics-dvcqg-compliance/src/auditor.mjs`).
 *
 * Canonical DOS Legal Core REST v1 endpoints (`https://api.dos.ai/v1/law`):
 * - `GET  /v1/law/procedures/{code}`
 * - `GET  /v1/law/hs-codes/{code}`
 * - `POST /v1/law/citations/verify`
 * - `POST /v1/law/effectiveness`
 *
 * Enforces point-in-time `as_of_date` (`Asia/Ho_Chi_Minh`) statutory rules:
 * - Cosmetics (`06/2011/TT-BYT`, `09/2015/TT-BYT`)
 * - Health Supplements vs Ordinary Foods (`15/2018/NĐ-CP`, mandatory disclaimer & ad confirmation)
 * - Medical Devices Class A/B vs Class C/D (`98/2021/NĐ-CP` amended by `07/2023/NĐ-CP`)
 * - Pharmacy (`105/2016/QH13` amended by `44/2024/QH15` effective `2025-07-01`)
 * - Prohibited curative/medical claim scanner (`15/2018/NĐ-CP`, Advertising Law `16/2012/QH13`)
 * - Canonical `#545` DVCQG TTHC codes (`2.002043` Enterprise Registration, `1.001193` Birth
 *   Registration, `1.004602` International Travel Business Licensing), Decree `01/2021/NĐ-CP`
 *   -> `168/2025/NĐ-CP` drift, and VBHN non-operative separation.
 *
 * @license Apache-2.0
 */

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { extname } from "node:path";

import {
  MEDICAL_DEVICE_CLASSES,
  PRODUCT_CATEGORIES,
  normalizeProductCategory,
  parseProductDossierFeed,
} from "./parser.mjs";
import {
  BILINGUAL_DISCLAIMER,
  DECREE_07_2023_EFFECTIVE_DATE,
  DECREE_168_2025_EFFECTIVE_DATE,
  DEFAULT_API_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER,
  MAX_DOCUMENT_BYTES,
  PACKAGE_VERSION,
  PHARMACY_LAW_44_2024_EFFECTIVE_DATE,
  TOOL_NAME,
  VBHN_WARNING,
  assertSafeWorkspaceRoot,
  buildLuatAppUriUrl,
  fetchJsonStrict,
  formatHsCode,
  formatVietnamIsoDate,
  isConsolidatedVbhn,
  normalizeHsCode,
  normalizeHsRegime,
  normalizeIsoDate,
  partitionOperativeAndVbhn,
  redactSecrets,
  resolveSafeWorkspacePath,
  sanitizeDvcqgSourceUrl,
  sanitizeOfficialLegalUrl,
  validateApiBaseUrl,
  validateCanonicalUriSyntax,
  validateIsoDate,
  validateProcedureCodeOrSlug,
} from "./security.mjs";

export * from "./security.mjs";
export * from "./parser.mjs";

export const SEVERITY_RANK = Object.freeze({
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  none: 0,
});

const DECISION_RANK = Object.freeze({
  ALLOW: 0,
  WARN: 1,
  HOLD: 2,
});

const VALID_VERIFY_VERDICTS = new Set([
  "supported",
  "partially_supported",
  "contradicted",
  "not_found",
  "expired",
]);

const VALID_EFFECTIVENESS_STATUSES = new Set([
  "effective",
  "amended",
  "expired",
  "not_yet_effective",
]);

const MAX_LIVE_CITATIONS_PER_AUDIT = 100;
const EXPIRY_SOON_DAYS = 60;

function raiseDecision(current, next) {
  return DECISION_RANK[next] > DECISION_RANK[current] ? next : current;
}

function decisionFromSeverity(severity) {
  if (severity === "critical" || severity === "high") return "HOLD";
  if (severity === "medium" || severity === "low") return "WARN";
  return "ALLOW";
}

function daysBetweenIsoDates(fromIso, toIso) {
  const fromMs = Date.parse(`${fromIso}T00:00:00Z`);
  const toMs = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((toMs - fromMs) / 86_400_000);
}

// ---------------------------------------------------------------------------
// Prohibited curative / medical claims & mandatory supplement disclaimer
// ---------------------------------------------------------------------------

const NEGATED_DISCLAIMER_RE =
  /(?:thực\s+phẩm\s+(?:này|bảo\s+vệ\s+sức\s+khỏe\s+này)\s+)?(?:không\s+phải\s+(?:là\s+)?thuốc(?:\s+chữa\s+bệnh)?(?:\s+và\s+không\s+(?:có\s+tác\s+dụng|dùng(?:\s+để)?|được)\s+thay\s+thế\s+thuốc(?:\s+chữa\s+bệnh)?)?|không\s+(?:có\s+tác\s+dụng|dùng(?:\s+để)?|được)\s+thay\s+thế\s+thuốc(?:\s+chữa\s+bệnh)?)/giu;

const UNICODE_BOUNDARY_START = "(?<![\\p{L}\\p{M}\\p{N}_])";
const UNICODE_BOUNDARY_END = "(?![\\p{L}\\p{M}\\p{N}_])";
const VN_CURATIVE_MODIFIER =
  "(?:(?:các|được|hiệu\\s+quả|mọi|nhiều|lành|nhanh|ngay|bách|hết|dứt|sạch|tăng)\\s+){0,2}";
const VN_CURATIVE_TARGETS =
  "(?:bệnh(?!\\s+viện)|khỏi|dứt\\s+điểm|triệt\\s+để|tận\\s+gốc|ung\\s+thư|tiểu\\s+đường|đái\\s+tháo\\s+đường|(?:cao\\s+|tăng\\s+)?huyết\\s+áp|viêm|đau|thoái\\s+hóa|loét|mụn|nám|dị\\s+ứng|mất\\s+ngủ|gout|gút|sỏi\\s+thận|sỏi\\s+mật|gan|thận|dạ\\s+dày|xương\\s+khớp|tim\\s+mạch|trĩ|hen|xoang|ho|cảm\\s+cúm|covid[- ]?19)";

function buildUnicodeBoundaryRegex(patternBody) {
  return new RegExp(`${UNICODE_BOUNDARY_START}${patternBody}${UNICODE_BOUNDARY_END}`, "giu");
}

export const PROHIBITED_CURATIVE_CLAIM_PATTERNS = Object.freeze([
  Object.freeze({
    id: "vn-chua-benh",
    label: "chữa bệnh / chữa khỏi / chữa dứt điểm / chữa ung thư / chữa viêm / chữa tiểu đường",
    regex: buildUnicodeBoundaryRegex(`chữa\\s+${VN_CURATIVE_MODIFIER}${VN_CURATIVE_TARGETS}`),
    basis: ["15/2018/NĐ-CP", "16/2012/QH13", "06/2011/TT-BYT"],
  }),
  Object.freeze({
    id: "vn-dieu-tri",
    label: "điều trị dứt điểm / điều trị bệnh / điều trị viêm / điều trị tiểu đường / đặc trị",
    regex: buildUnicodeBoundaryRegex(
      `(?:điều\\s+trị\\s+${VN_CURATIVE_MODIFIER}${VN_CURATIVE_TARGETS}|đặc\\s+trị)`,
    ),
    basis: ["15/2018/NĐ-CP", "16/2012/QH13", "06/2011/TT-BYT"],
  }),
  Object.freeze({
    id: "vn-tri-khoi",
    label: "trị khỏi / trị dứt điểm / trị ung thư / trị bệnh / chữa trị ...",
    regex: buildUnicodeBoundaryRegex(
      `(?<!(?:quản|giá|chính|điều)\\s+)(?:chữa\\s+)?trị\\s+${VN_CURATIVE_MODIFIER}${VN_CURATIVE_TARGETS}`,
    ),
    basis: ["15/2018/NĐ-CP", "16/2012/QH13", "06/2011/TT-BYT"],
  }),
  Object.freeze({
    id: "vn-thay-the-thuoc",
    label: "thay thế thuốc chữa bệnh / tác dụng như thuốc",
    regex: buildUnicodeBoundaryRegex(
      "(?:thay\\s+thế\\s+thuốc(?:\\s+chữa\\s+bệnh)?|(?:có\\s+)?tác\\s+dụng\\s+như\\s+thuốc|như\\s+thuốc\\s+chữa\\s+bệnh)",
    ),
    basis: ["15/2018/NĐ-CP", "16/2012/QH13"],
  }),
  Object.freeze({
    id: "vn-bac-si-khuyen-dung",
    label: "bác sĩ/sỹ khuyên dùng / bệnh viện khuyên dùng (prohibited medical endorsement)",
    regex: buildUnicodeBoundaryRegex(
      "(?:bác\\s+s[ĩỹ]|dược\\s+s[ĩỹ]|bệnh\\s+viện|cơ\\s+sở\\s+y\\s+tế)\\s+(?:khuyên\\s+dùng|bảo\\s+chứng|cam\\s+kết\\s+khỏi)",
    ),
    basis: ["15/2018/NĐ-CP", "16/2012/QH13"],
  }),
  Object.freeze({
    id: "en-curative-claims",
    label: "cures disease(s) / treats cancer(s) / replaces medicine(s) / miracle cure(s)",
    regex: buildUnicodeBoundaryRegex(
      "(?:cures?\\s+(?:(?:all|any|many)\\s+)?(?:diseases?|cancers?|diabetes|illness(?:es)?|hypertension|arthritis|covid[- ]?19)|treats?\\s+(?:(?:all|any|many)\\s+)?(?:cancers?|diseases?|diabetes|illness(?:es)?|hypertension|arthritis|covid[- ]?19)|replaces?\\s+(?:medicines?|prescription\\s+drugs?)|miracle\\s+cures?|clinical\\s+cures?)",
    ),
    basis: ["15/2018/NĐ-CP", "16/2012/QH13", "06/2011/TT-BYT"],
  }),
]);

export const ALLOWED_REGISTRATION_TYPES = Object.freeze({
  cosmetics: Object.freeze(new Set(["cosmetic_notification"])),
  health_supplement: Object.freeze(new Set(["product_registration"])),
  ordinary_food: Object.freeze(new Set(["self_declaration"])),
  medical_device_ab: Object.freeze(new Set(["applicable_standards_declaration"])),
  medical_device_cd: Object.freeze(new Set(["circulation_registration"])),
  pharmacy: Object.freeze(new Set(["drug_circulation_registration"])),
});

function stripHtmlCommentsLinear(text, collapseInline) {
  let out = "";
  let pos = 0;
  while (pos < text.length) {
    const start = text.indexOf("<!--", pos);
    if (start === -1) {
      out += text.slice(pos);
      break;
    }
    const end = text.indexOf("-->", start + 4);
    if (end === -1) {
      // No closer left in document — stop searching immediately (strict O(n))
      out += text.slice(pos);
      break;
    }
    out += text.slice(pos, start);
    const comment = text.slice(start, end + 3);
    out += comment.replace(/[^\r\n]/g, collapseInline ? "" : " ");
    pos = end + 3;
  }
  return out;
}

const BLOCK_HTML_TAGS = new Set([
  "br",
  "p",
  "div",
  "li",
  "ul",
  "ol",
  "tr",
  "td",
  "th",
  "hr",
  "blockquote",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

/**
 * Strict linear-time HTML tag validator over `text[start..end]` (where `text[start] === "<"`
 * and `text[end] === ">"`). Returns lowercase tag name ONLY when the entire span is valid
 * HTML tag syntax (`</tag>` or `<tag attr="val" ... />`); returns `null` for natural prose
 * like `<mg/ngày ...>`, `<a 100%, chữa bệnh ...>`, or `<chữa bệnh>`.
 */
function parseValidHtmlTag(text, start, end) {
  let i = start + 1;
  const isClosing = text[i] === "/";
  if (isClosing) i += 1;
  const nameStart = i;
  if (i >= end || !/[a-zA-Z]/.test(text[i])) return null;
  i += 1;
  while (i < end && /[a-zA-Z0-9:-]/.test(text[i])) {
    i += 1;
  }
  const tagName = text.slice(nameStart, i).toLowerCase();

  if (isClosing) {
    while (i < end && (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r")) {
      i += 1;
    }
    return i === end ? tagName : null;
  }

  // Opening or self-closing tag: must be followed only by whitespace, valid ASCII attributes, and optional '/'
  while (i < end) {
    const wsStart = i;
    while (i < end && (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r")) {
      i += 1;
    }
    if (i === end) return tagName;
    if (text[i] === "/" && i + 1 === end) return tagName;
    if (i === wsStart) return null; // missing whitespace before attribute

    // Attribute name must start with ASCII letter / '_' / ':'
    if (!/[a-zA-Z_:]/.test(text[i])) return null;
    i += 1;
    while (i < end && /[a-zA-Z0-9_.:-]/.test(text[i])) {
      i += 1;
    }

    // Optional whitespace + '=' + value
    const afterName = i;
    while (i < end && (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r")) {
      i += 1;
    }
    if (i < end && text[i] === "=") {
      i += 1;
      while (i < end && (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r")) {
        i += 1;
      }
      if (i >= end) return null;
      if (text[i] === '"' || text[i] === "'") {
        const quote = text[i];
        i += 1;
        while (i < end && text[i] !== quote) {
          i += 1;
        }
        if (i >= end) return null; // unclosed quote inside tag
        i += 1;
      } else {
        const valStart = i;
        while (
          i < end &&
          text[i] !== " " &&
          text[i] !== "\t" &&
          text[i] !== "\n" &&
          text[i] !== "\r" &&
          text[i] !== '"' &&
          text[i] !== "'" &&
          text[i] !== "=" &&
          text[i] !== "<" &&
          text[i] !== "`"
        ) {
          i += 1;
        }
        if (i === valStart) return null;
      }
    } else {
      i = afterName;
    }
  }
  return tagName;
}

/**
 * Single-pass O(n) HTML tag stripper supporting multi-line tags (`<span\nclass="x">`),
 * stray `<` characters (`Chỉ < 7 ngày chữa <b>bệnh</b>`), and non-HTML angle expressions
 * (`<mg/ngày ...>`, `<a 100%, chữa bệnh ... >`, `<chữa bệnh>`), while preserving every newline.
 * Because `nextLt < nextGt` skips every stray `<` in O(1), `parseValidHtmlTag` inspects each
 * character in `text` at most once across the entire pass.
 */
function stripHtmlTagsLinear(text, collapseInline) {
  if (!text.includes("<")) return text;
  let out = "";
  let pos = 0;
  let nextGt = -1;
  let nextLt = -1;
  while (pos < text.length) {
    const start = text.indexOf("<", pos);
    if (start === -1) {
      out += text.slice(pos);
      break;
    }
    if (nextGt <= start) {
      nextGt = text.indexOf(">", start + 1);
    }
    if (nextGt === -1) {
      out += text.slice(pos);
      break;
    }
    if (nextLt <= start) {
      nextLt = text.indexOf("<", start + 1);
    }
    // Stray '<' before another '<' -> replace only this '<' with space
    if (nextLt !== -1 && nextLt < nextGt) {
      out += text.slice(pos, start);
      out += " ";
      pos = start + 1;
      continue;
    }
    const tagName = parseValidHtmlTag(text, start, nextGt);
    if (tagName !== null) {
      out += text.slice(pos, start);
      const rawTag = text.slice(start, nextGt + 1);
      if (collapseInline && !BLOCK_HTML_TAGS.has(tagName)) {
        out += rawTag.replace(/[^\r\n]/g, "");
      } else {
        out += rawTag.replace(/[^\r\n]/g, " ");
      }
      pos = nextGt + 1;
    } else {
      // Not a valid HTML tag: replace ONLY '<' with space and resume at start + 1 (never discard prose)
      out += text.slice(pos, start);
      out += " ";
      pos = start + 1;
    }
  }
  return out.replace(/>/g, " ");
}

function decodeHtmlEntitiesLinear(text) {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-fA-F]{1,6})|([a-zA-Z]{2,12}));/g, (m, dec, hex, named) => {
    if (named) {
      const lower = named.toLowerCase();
      if (lower === "nbsp") return " ";
      if (lower === "amp") return "&";
      if (lower === "lt") return "<";
      if (lower === "gt") return ">";
      if (lower === "quot") return '"';
      if (lower === "apos") return "'";
      return m;
    }
    const codePoint = dec ? Number.parseInt(dec, 10) : Number.parseInt(hex, 16);
    if (!Number.isInteger(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) return m;
    if (codePoint === 160) return " ";
    if (codePoint === 10 || codePoint === 13) return " ";
    try {
      return String.fromCodePoint(codePoint);
    } catch {
      return m;
    }
  });
}

const VALID_MARKDOWN_LINK_DEST_RE =
  /^(?:[^\s()<>]+|<[^<>\r\n]+>)(?:\s+(?:"[^"\r\n]*"|'[^'\r\n]*'))?$/;

function unwrapMarkdownLinksLineLinear(line) {
  let out = "";
  let pos = 0;
  while (pos < line.length) {
    const mid = line.indexOf("](", pos);
    if (mid === -1) {
      out += line.slice(pos);
      break;
    }
    // Bounded backward scan in [pos, mid) — every char visited at most once total (strict O(n))
    let open = -1;
    for (let j = mid - 1; j >= pos; j -= 1) {
      if (line[j] === "]") break;
      if (line[j] === "[") {
        open = j;
        break;
      }
    }
    if (open === -1) {
      out += line.slice(pos, mid + 2);
      pos = mid + 2;
      continue;
    }
    const closeParen = line.indexOf(")", mid + 2);
    if (closeParen === -1) {
      out += line.slice(pos);
      break;
    }
    const rawDest = line.slice(mid + 2, closeParen).trim();
    if (!VALID_MARKDOWN_LINK_DEST_RE.test(rawDest)) {
      // Non-link prose inside `(...)` (e.g. "[chi tiết]( chữa bệnh ung thư )") — NEVER drop it!
      out += line.slice(pos, mid + 2);
      pos = mid + 2;
      continue;
    }
    out += line.slice(pos, open);
    out += line.slice(open + 1, mid);
    pos = closeParen + 1;
  }
  return out;
}

function unwrapMarkdownLinksLinear(text) {
  if (!text.includes("](")) return text;
  return text
    .split("\n")
    .map((line) => (line.includes("](") ? unwrapMarkdownLinksLineLinear(line) : line))
    .join("\n");
}

const VN_TONE_FOLD_MAP = Object.freeze({
  oá: "óa", oà: "òa", oả: "ỏa", oã: "õa", oạ: "ọa",
  oé: "óe", oè: "òe", oẻ: "ỏe", oẽ: "õe", oẹ: "ọe",
  uý: "úy", uỳ: "ùy", uỷ: "ủy", uỹ: "ũy", uỵ: "ụy",
  Oá: "Óa", Oà: "Òa", Oả: "Ỏa", Oã: "Õa", Oạ: "Ọa",
  Oé: "Óe", Oè: "Òe", Oẻ: "Ỏe", Oẽ: "Õe", Oẹ: "Ọe",
  Uý: "Úy", Uỳ: "Ùy", Uỷ: "Ủy", Uỹ: "Ũy", Uỵ: "Ụy",
  OÁ: "ÓA", OÀ: "ÒA", OẢ: "ỎA", OÃ: "ÕA", OẠ: "ỌA",
  OÉ: "ÓE", OÈ: "ÒE", OẺ: "ỎE", OẼ: "ÕE", OẸ: "ỌE",
  UÝ: "ÚY", UỲ: "ÙY", UỶ: "ỦY", UỸ: "ŨY", UỴ: "ỤY",
});
// Only fold syllable-final open diphthongs (e.g. hoá->hóa, khoẻ->khỏe, tuý->túy), NEVER closed syllables like thoái/toàn/loét
const VN_TONE_FOLD_RE =
  /(?:o[áàảãạéèẻẽẹ]|u[ýỳỷỹỵ]|O[áàảãạéèẻẽẹÁÀẢÃẠÉÈẺẼẸ]|U[ýỳỷỹỵÝỲỶỸỴ])(?![\p{L}\p{M}])/gu;

/**
 * Normalize Vietnamese tone placement variants (new-style `oá`/`oẻ`/`uý` -> old-style `óa`/`ỏe`/`úy`)
 * so both spellings (`thoái hoá`/`thoái hóa`, `sức khoẻ`/`sức khỏe`) match deterministically.
 */
function normalizeVietnameseOrthography(nfcText) {
  return nfcText.replace(VN_TONE_FOLD_RE, (m) => VN_TONE_FOLD_MAP[m] ?? m);
}

/**
 * Strip Markdown emphasis/links/blockquote markers, HTML comments, inline HTML tags,
 * HTML numeric/named entities, and zero-width characters (both raw and entity-decoded)
 * in guaranteed O(n) linear time while preserving newlines and folding VN tone variants.
 */
function stripMarkupPreservingLines(nfcText, { collapseInline = false } = {}) {
  const inlineReplacement = collapseInline ? "" : " ";
  const withoutZw = nfcText.replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "");
  // Strip Markdown blockquote markers BEFORE HTML tag stripping so a blockquote `>` can never close an earlier stray `<`
  const withoutBlockquotes = withoutZw.replace(
    /(^|\n)([ \t]*>+[ \t]*)/g,
    (_, nl, prefix) => `${nl}${" ".repeat(prefix.length)}`,
  );
  const withoutComments = stripHtmlCommentsLinear(withoutBlockquotes, collapseInline);
  const withoutTags = stripHtmlTagsLinear(withoutComments, collapseInline);
  const decoded = normalizeVietnameseOrthography(
    decodeHtmlEntitiesLinear(withoutTags)
      .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "")
      .normalize("NFC"),
  );
  const unwrapped = unwrapMarkdownLinksLinear(decoded);
  return unwrapped.replace(/[*_~`]/g, inlineReplacement);
}

const PATIENT_CONSULT_CAUTION_RE =
  /(?:người|bệnh\s+nhân)\s+đang\s+(?:được\s+)?(?:điều\s+trị|chữa\s+trị)(?:\s+(?:bệnh(?:\s+(?:tiểu\s+đường|đái\s+tháo\s+đường|ung\s+thư|(?:cao\s+|tăng\s+)?huyết\s+áp|gan|thận|tim\s+mạch))?|tiểu\s+đường|đái\s+tháo\s+đường|(?:cao\s+|tăng\s+)?huyết\s+áp))?\s*(?:(?:,|nên|phải)\s*)?(?:cần\s+)?(?:hỏi|tham\s+khảo)\s+ý\s+kiến\s+bác\s+s[ĩỹ]/giu;

const PATIENT_SAFETY_CAUTION_RE =
  /(?:người|bệnh\s+nhân)\s+đang\s+(?:được\s+)?(?:điều\s+trị|chữa\s+trị)(?!\s+(?:bệnh\s+)?(?:dứt\s+điểm|khỏi|tận\s+gốc|triệt\s+để|ung\s+thư|tiểu\s+đường|đái\s+tháo\s+đường|(?:cao\s+|tăng\s+)?huyết\s+áp))(?:\s+bệnh)?/giu;

const EN_NEGATED_DISCLAIMER_RE =
  /(?:does\s+not|do\s+not|is\s+not\s+intended\s+to|not\s+intended\s+to|cannot|can\s+not)\s+(?:replaces?\s+(?:medicines?|prescription\s+drugs?)|(?:diagnose|treat|cure|prevent)(?:,\s*(?:diagnose|treat|cure|prevent))*(?:(?:,\s*|\s+)(?:or|and)\s+(?:diagnose|treat|cure|prevent))?\s+(?:any\s+)?(?:diseases?|cancers?|diabetes|illness(?:es)?|hypertension))/giu;

const STATUTORY_HEALTHCARE_TITLE_RE =
  /khám\s+(?:bệnh(?:\s*,\s*|\s+)(?:và\s+)?)?chữa\s+bệnh/giu;

/**
 * Strip the exact negated mandatory disclaimer phrase, negated English disclaimers, statutory
 * medical-examination titles ("Luật Khám bệnh, chữa bệnh"), and standard patient safety cautions
 * while preserving newline positions so compliant references never false-positive.
 */
function maskMandatoryDisclaimerPreservingLines(rawText, { collapseInline = false } = {}) {
  const plain = stripMarkupPreservingLines(String(rawText ?? "").normalize("NFC"), {
    collapseInline,
  });
  return plain
    .replace(NEGATED_DISCLAIMER_RE, (match) => match.replace(/[^\r\n]/g, " "))
    .replace(EN_NEGATED_DISCLAIMER_RE, (match) => match.replace(/[^\r\n]/g, " "))
    .replace(STATUTORY_HEALTHCARE_TITLE_RE, (match) => match.replace(/[^\r\n]/g, " "))
    .replace(PATIENT_CONSULT_CAUTION_RE, (match) => match.replace(/[^\r\n]/g, " "))
    .replace(PATIENT_SAFETY_CAUTION_RE, (match) => match.replace(/[^\r\n]/g, " "));
}

function buildNewlineOffsets(text) {
  const offsets = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\n") offsets.push(i);
  }
  return offsets;
}

function lineNumberFromOffsets(newlineOffsets, offset) {
  let lo = 0;
  let hi = newlineOffsets.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (newlineOffsets[mid] < offset) lo = mid + 1;
    else hi = mid;
  }
  return lo + 1;
}

/**
 * Scan marketing/labeling text for prohibited curative/medical claims on cosmetics,
 * functional foods/health supplements, and ordinary foods.
 * Uses NFC Unicode normalization, multi-pass O(n) markup stripping (spaced, intra-word collapsed,
 * and angle-bracket-unwrapped), precomputed binary-searched line offsets, and Unicode boundaries.
 */
export function scanProhibitedClaims(rawText) {
  const nfcText = String(rawText ?? "").normalize("NFC");
  const variants = [
    maskMandatoryDisclaimerPreservingLines(nfcText, { collapseInline: false }),
    maskMandatoryDisclaimerPreservingLines(nfcText, { collapseInline: true }),
  ];
  const origLines = nfcText.split(/\r?\n/);
  const matches = [];
  const seen = new Set();

  for (const masked of variants) {
    const nlOffsets = buildNewlineOffsets(masked);
    for (const pattern of PROHIBITED_CURATIVE_CLAIM_PATTERNS) {
      pattern.regex.lastIndex = 0;
      let m;
      while ((m = pattern.regex.exec(masked)) !== null) {
        const matchedPhrase = m[0].replace(/\s+/g, " ").trim();
        const line = lineNumberFromOffsets(nlOffsets, m.index);
        const dedupeKey = `${line}:${pattern.id}:${matchedPhrase.toLowerCase()}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        const lineExcerpt = (origLines[line - 1] ?? matchedPhrase).trim();
        const excerpt =
          lineExcerpt.toLowerCase().includes(matchedPhrase.toLowerCase())
            ? lineExcerpt.slice(0, 240)
            : `${lineExcerpt} (${matchedPhrase})`.slice(0, 240);
        matches.push({
          patternId: pattern.id,
          label: pattern.label,
          matchedPhrase,
          line,
          excerpt,
          statutoryRefs: pattern.basis,
        });
      }
    }
  }
  matches.sort((a, b) => a.line - b.line);
  return matches;
}

/**
 * Check whether text includes the exact mandatory Vietnamese health-supplement disclaimer
 * required under Decree 15/2018/NĐ-CP Art. 27(2):
 * "Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh".
 */
export function checkMandatorySupplementDisclaimer(rawText) {
  const nfc = String(rawText ?? "").normalize("NFC");
  const target = MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER.normalize("NFC").toLowerCase();
  for (const collapseInline of [false, true]) {
    const normalized = stripMarkupPreservingLines(nfc, { collapseInline })
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    if (normalized.includes(target)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Offline Statutory, HS Code & Canonical #545 DVCQG TTHC Fixtures
// ---------------------------------------------------------------------------

export const OFFLINE_STATUTE_FIXTURES = Object.freeze({
  "06/2011/TT-BYT": Object.freeze({
    doc_number: "06/2011/TT-BYT",
    canonical_uri: "vn/tt/2011/06-2011-tt-byt",
    title: "Thông tư quy định về quản lý mỹ phẩm",
    valid_from: "2011-04-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "09/2015/TT-BYT": Object.freeze({
    doc_number: "09/2015/TT-BYT",
    canonical_uri: "vn/tt/2015/09-2015-tt-byt",
    title: "Thông tư quy định về xác nhận nội dung quảng cáo đối với sản phẩm, hàng hóa, dịch vụ đặc biệt thuộc lĩnh vực quản lý của Bộ Y tế",
    valid_from: "2015-07-16",
    expired_on: null,
    is_vbhn: false,
  }),
  "15/2018/NĐ-CP": Object.freeze({
    doc_number: "15/2018/NĐ-CP",
    canonical_uri: "vn/nd/2018/15-2018-nd-cp",
    uri_aliases: Object.freeze(["vn/nd/2018/15-nd-cp"]),
    title: "Nghị định quy định chi tiết thi hành một số điều của Luật An toàn thực phẩm",
    valid_from: "2018-02-02",
    expired_on: null,
    is_vbhn: false,
  }),
  "38/2012/NĐ-CP": Object.freeze({
    doc_number: "38/2012/NĐ-CP",
    canonical_uri: "vn/nd/2012/38-2012-nd-cp",
    title: "Nghị định hướng dẫn Luật An toàn thực phẩm 2012 (đã hết hiệu lực)",
    valid_from: "2012-06-11",
    expired_on: "2018-02-02",
    replaced_by_doc_number: "15/2018/NĐ-CP",
    replaced_by_uri: "vn/nd/2018/15-2018-nd-cp",
    is_vbhn: false,
  }),
  "16/2012/QH13": Object.freeze({
    doc_number: "16/2012/QH13",
    canonical_uri: "vn/luat/2012/16-2012-qh13",
    title: "Luật Quảng cáo 2012",
    valid_from: "2013-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "98/2021/NĐ-CP": Object.freeze({
    doc_number: "98/2021/NĐ-CP",
    canonical_uri: "vn/nd/2021/98-2021-nd-cp",
    title: "Nghị định về quản lý trang thiết bị y tế (sửa đổi bởi NĐ 07/2023/NĐ-CP)",
    valid_from: "2022-01-01",
    expired_on: null,
    amended_by_doc_number: "07/2023/NĐ-CP",
    amended_on: DECREE_07_2023_EFFECTIVE_DATE,
    is_vbhn: false,
  }),
  "36/2016/NĐ-CP": Object.freeze({
    doc_number: "36/2016/NĐ-CP",
    canonical_uri: "vn/nd/2016/36-2016-nd-cp",
    title: "Nghị định về quản lý trang thiết bị y tế 2016 (đã hết hiệu lực)",
    valid_from: "2016-07-01",
    expired_on: "2022-01-01",
    replaced_by_doc_number: "98/2021/NĐ-CP",
    replaced_by_uri: "vn/nd/2021/98-2021-nd-cp",
    is_vbhn: false,
  }),
  "07/2023/NĐ-CP": Object.freeze({
    doc_number: "07/2023/NĐ-CP",
    canonical_uri: "vn/nd/2023/07-2023-nd-cp",
    title: "Nghị định sửa đổi, bổ sung một số điều của Nghị định 98/2021/NĐ-CP về quản lý trang thiết bị y tế",
    valid_from: DECREE_07_2023_EFFECTIVE_DATE,
    expired_on: null,
    is_vbhn: false,
  }),
  "105/2016/QH13": Object.freeze({
    doc_number: "105/2016/QH13",
    canonical_uri: "vn/luat/2016/105-2016-qh13",
    title: "Luật Dược 2016 (sửa đổi, bổ sung bởi Luật 44/2024/QH15 từ 01/07/2025)",
    valid_from: "2017-01-01",
    expired_on: null,
    amended_by_doc_number: "44/2024/QH15",
    amended_on: PHARMACY_LAW_44_2024_EFFECTIVE_DATE,
    is_vbhn: false,
  }),
  "44/2024/QH15": Object.freeze({
    doc_number: "44/2024/QH15",
    canonical_uri: "vn/luat/2024/44-2024-qh15",
    title: "Luật sửa đổi, bổ sung một số điều của Luật Dược (hiệu lực từ 01/07/2025)",
    valid_from: PHARMACY_LAW_44_2024_EFFECTIVE_DATE,
    expired_on: null,
    is_vbhn: false,
  }),
  "117/2020/NĐ-CP": Object.freeze({
    doc_number: "117/2020/NĐ-CP",
    canonical_uri: "vn/nd/2020/117-2020-nd-cp",
    title: "Nghị định quy định xử phạt vi phạm hành chính trong lĩnh vực y tế",
    valid_from: "2020-11-15",
    expired_on: null,
    is_vbhn: false,
  }),
  "01/2021/NĐ-CP": Object.freeze({
    doc_number: "01/2021/NĐ-CP",
    canonical_uri: "vn/nd/2021/01-nd-cp",
    uri_aliases: Object.freeze(["vn/nd/2021/01-2021-nd-cp"]),
    title: "Nghị định về đăng ký doanh nghiệp (hết hiệu lực từ 01/07/2025 — #545)",
    valid_from: "2021-01-04",
    expired_on: DECREE_168_2025_EFFECTIVE_DATE,
    replaced_by_doc_number: "168/2025/NĐ-CP",
    replaced_by_uri: "vn/nd/2025/168-nd-cp",
    is_vbhn: false,
  }),
  "168/2025/NĐ-CP": Object.freeze({
    doc_number: "168/2025/NĐ-CP",
    canonical_uri: "vn/nd/2025/168-nd-cp",
    uri_aliases: Object.freeze(["vn/nd/2025/168-2025-nd-cp"]),
    title: "Nghị định về đăng ký doanh nghiệp (thay thế NĐ 01/2021/NĐ-CP từ 01/07/2025 — #545)",
    valid_from: DECREE_168_2025_EFFECTIVE_DATE,
    expired_on: null,
    is_vbhn: false,
  }),
  "07/VBHN-BYT": Object.freeze({
    doc_number: "07/VBHN-BYT",
    canonical_uri: "vn/vbhn/2023/07-vbhn-byt",
    title: "Văn bản hợp nhất Nghị định quản lý trang thiết bị y tế (chỉ mang tính biên tập tham khảo — non-operative)",
    valid_from: "2023-04-01",
    expired_on: null,
    is_vbhn: true,
    primary_doc_number: "98/2021/NĐ-CP & 07/2023/NĐ-CP",
    primary_uri: "vn/nd/2021/98-2021-nd-cp",
  }),
  "04/VBHN-BYT": Object.freeze({
    doc_number: "04/VBHN-BYT",
    canonical_uri: "vn/vbhn/2021/04-vbhn-byt",
    title: "Văn bản hợp nhất Thông tư quản lý mỹ phẩm (chỉ mang tính biên tập tham khảo — non-operative)",
    valid_from: "2021-05-01",
    expired_on: null,
    is_vbhn: true,
    primary_doc_number: "06/2011/TT-BYT",
    primary_uri: "vn/tt/2011/06-2011-tt-byt",
  }),
});

function buildOfflineRateEntries(rateMap) {
  const coFormByRegime = {
    ATIGA: "Form D",
    ACFTA: "Form E",
    VKFTA: "Form VK",
    EVFTA: "EUR.1 / REX",
    CPTPP: "CPTPP C/O / Self-Cert",
    RCEP: "Form RCEP",
  };
  return Object.freeze(
    Object.entries(rateMap).map(([regime, rate_pct]) =>
      Object.freeze({
        regime,
        rate_pct,
        rate_text: `${rate_pct}%`,
        co_form: coFormByRegime[regime] ?? null,
      }),
    ),
  );
}

/**
 * Offline HS fixtures matching DOS Legal Core OpenAPI `HsCodeDetail` schema
 * (`code`, `code_formatted`, `chapter`, `description_vi`, `description_en`, `rates[]`).
 */
export const OFFLINE_HS_FIXTURES = Object.freeze({
  "33049930": Object.freeze({
    code: "33049930",
    code_formatted: "3304.99.30",
    parent_code: "330499",
    level: 8,
    chapter: "33",
    description_en: "Other face and skin creams and lotions (cosmetics)",
    description_vi: "Kem và sữa dưỡng da mặt hoặc da khác (mỹ phẩm)",
    rates: buildOfflineRateEntries({
      MFN: 20,
      ATIGA: 0,
      EVFTA: 0,
      CPTPP: 0,
      VKFTA: 0,
      RCEP: 5,
      ACFTA: 0,
      VAT: 10,
    }),
  }),
  "21069072": Object.freeze({
    code: "21069072",
    code_formatted: "2106.90.72",
    parent_code: "210690",
    level: 8,
    chapter: "21",
    description_en: "Food supplements / health supplements based on extracts, vitamins or minerals",
    description_vi: "Thực phẩm bảo vệ sức khỏe / bổ sung dinh dưỡng",
    rates: buildOfflineRateEntries({
      MFN: 15,
      ATIGA: 0,
      EVFTA: 0,
      CPTPP: 0,
      VKFTA: 5,
      RCEP: 5,
      ACFTA: 0,
      VAT: 10,
    }),
  }),
  "21069099": Object.freeze({
    code: "21069099",
    code_formatted: "2106.90.99",
    parent_code: "210690",
    level: 8,
    chapter: "21",
    description_en: "Other prepackaged food preparations not elsewhere specified",
    description_vi: "Chế phẩm thực phẩm bao gói sẵn khác chưa được chi tiết ở nơi khác",
    rates: buildOfflineRateEntries({
      MFN: 15,
      ATIGA: 0,
      EVFTA: 0,
      CPTPP: 0,
      RCEP: 5,
      ACFTA: 0,
      VAT: 10,
    }),
  }),
  "90189090": Object.freeze({
    code: "90189090",
    code_formatted: "9018.90.90",
    parent_code: "901890",
    level: 8,
    chapter: "90",
    description_en: "Other medical, surgical, dental or veterinary instruments and appliances",
    description_vi: "Thiết bị, dụng cụ y tế, phẫu thuật, nha khoa khác",
    rates: buildOfflineRateEntries({
      MFN: 0,
      ATIGA: 0,
      EVFTA: 0,
      CPTPP: 0,
      RCEP: 0,
      VAT: 5,
    }),
  }),
  "30049099": Object.freeze({
    code: "30049099",
    code_formatted: "3004.90.99",
    parent_code: "300490",
    level: 8,
    chapter: "30",
    description_en: "Other medicaments consisting of mixed or unmixed products for therapeutic or prophylactic uses",
    description_vi: "Thuốc khác gồm sản phẩm đã hoặc chưa pha trộn dùng để phòng hoặc chữa bệnh",
    rates: buildOfflineRateEntries({
      MFN: 5,
      ATIGA: 0,
      EVFTA: 0,
      CPTPP: 0,
      RCEP: 2.5,
      VAT: 5,
    }),
  }),
});

/**
 * Deterministic offline DVCQG Administrative Procedure (TTHC) fixtures preserving exact
 * canonical `#545` codes (NEVER swap titles):
 * - `2.002043` / `2.002043.H26`: Enterprise Registration (`Đăng ký thành lập công ty cổ phần`)
 * - `1.001193`: Birth Registration (`Đăng ký khai sinh`)
 * - `1.004602`: International Travel Business Licensing (`Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế`)
 */
export function getOfflineProcedure(codeOrSlug, asOfDate) {
  const normalized = String(codeOrSlug ?? "").trim();
  const isPostDecree168 = asOfDate >= DECREE_168_2025_EFFECTIVE_DATE;

  if (normalized === "1.001193") {
    return {
      procedure_code: "1.001193",
      slug: "1-001193",
      name: "Đăng ký khai sinh",
      name_en: "Birth Registration",
      promulgating_agency_name: "Bộ Tư pháp",
      executing_agencies: "Ủy ban nhân dân cấp xã",
      is_full_process: true,
      as_of_date: asOfDate,
      source_url:
        "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
      legal_basis_count: 1,
      linked_legal_basis_count: 1,
      has_drift_alert: false,
      legal_bases: [
        {
          doc_number: "60/2014/QH13",
          doc_uri: "vn/luat/2014/60-2014-qh13",
          linked_doc_title: "Luật Hộ tịch 2014",
          effectiveness_status: "effective",
          is_partially_repealed: false,
          drift_alert: false,
          drift_severity: null,
          drift_message: null,
        },
      ],
    };
  }

  if (normalized === "1.004602") {
    return {
      procedure_code: "1.004602",
      slug: "1-004602",
      name: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
      name_en: "International Travel Business Licensing",
      promulgating_agency_name: "Bộ Văn hóa, Thể thao và Du lịch",
      executing_agencies: "Cục Du lịch Quốc gia Việt Nam",
      is_full_process: true,
      as_of_date: asOfDate,
      source_url:
        "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
      legal_basis_count: 1,
      linked_legal_basis_count: 1,
      has_drift_alert: false,
      legal_bases: [
        {
          doc_number: "09/2017/QH14",
          doc_uri: "vn/luat/2017/09-2017-qh14",
          linked_doc_title: "Luật Du lịch 2017",
          effectiveness_status: "effective",
          is_partially_repealed: false,
          drift_alert: false,
          drift_severity: null,
          drift_message: null,
        },
      ],
    };
  }

  if (normalized === "2.002043" || normalized.startsWith("2.002043.")) {
    return {
      procedure_code: normalized,
      slug: normalized.replaceAll(".", "-"),
      name: "Đăng ký thành lập công ty cổ phần",
      name_en: "Enterprise Registration",
      promulgating_agency_name: "Bộ Tài chính",
      executing_agencies: "Phòng Đăng ký kinh doanh - Sở Tài chính cấp tỉnh",
      is_full_process: true,
      as_of_date: asOfDate,
      source_url: `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${encodeURIComponent(normalized)}`,
      legal_basis_count: 2,
      linked_legal_basis_count: 2,
      has_drift_alert: isPostDecree168,
      legal_bases: [
        {
          doc_number: "59/2020/QH14",
          doc_uri: "vn/luat/2020/59-2020-qh14",
          linked_doc_title: "Luật Doanh nghiệp 2020",
          effectiveness_status: "effective",
          is_partially_repealed: false,
          drift_alert: false,
          drift_severity: null,
          drift_message: null,
        },
        {
          doc_number: "01/2021/NĐ-CP",
          doc_uri: "vn/nd/2021/01-nd-cp",
          linked_doc_title: "Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp",
          effectiveness_status: isPostDecree168 ? "expired" : "effective",
          is_partially_repealed: false,
          drift_alert: isPostDecree168,
          drift_severity: isPostDecree168 ? "expired" : null,
          drift_message: isPostDecree168
            ? "[expired] 01/2021/NĐ-CP: Decree 01/2021/NĐ-CP expired and was replaced by Decree 168/2025/NĐ-CP effective 2025-07-01 (#545)."
            : null,
        },
      ],
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// Citation Extraction & Offline Statute Evaluation
// ---------------------------------------------------------------------------

const CITATION_DOC_NUMBER_RE =
  /\b(\d{1,4}\/\d{4}\/(?:QH\d{1,2}|UBTVQH\d{1,2}|(?:NĐ|ND|NQ|TT|TTLT|QĐ|QD|CT|PL|LCTN)-[A-ZĐ0-9-]+)|\d{1,4}\/VBHN-[A-ZĐ0-9-]+)\b/giu;

const CANONICAL_URI_IN_TEXT_RE = /\b(vn\/[a-z]+\/(?:19|20|21)\d{2}\/[a-z0-9._-]+(?:\/(?:part|ch|sec|art|cl|pt|app)-[a-z0-9-]+)*)\b/gi;

function normalizeDocNumberKey(raw) {
  return String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/ND-CP/g, "NĐ-CP")
    .replace(/QD-/g, "QĐ-");
}

function findOfflineStatuteFixture(rawDocOrUri) {
  const raw = String(rawDocOrUri ?? "").trim();
  if (!raw) return null;
  const normDoc = normalizeDocNumberKey(raw);
  const lowerRaw = raw.toLowerCase();
  const uriParts = lowerRaw.split("/");
  const docLevelUri =
    uriParts.length >= 4 && uriParts[0] === "vn" ? uriParts.slice(0, 4).join("/") : lowerRaw;

  for (const fixture of Object.values(OFFLINE_STATUTE_FIXTURES)) {
    if (normalizeDocNumberKey(fixture.doc_number) === normDoc) {
      return fixture;
    }
    if (fixture.canonical_uri.toLowerCase() === docLevelUri) {
      return fixture;
    }
    if (
      Array.isArray(fixture.uri_aliases) &&
      fixture.uri_aliases.some((alias) => alias.toLowerCase() === docLevelUri)
    ) {
      return fixture;
    }
  }
  return null;
}

/**
 * Extract Vietnamese statutory citations and canonical ELI/AKN URIs from text with line numbers.
 */
export function extractCitationsFromText(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  const extracted = [];
  const seen = new Set();

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    CITATION_DOC_NUMBER_RE.lastIndex = 0;
    let m;
    while ((m = CITATION_DOC_NUMBER_RE.exec(line)) !== null) {
      const normalized = normalizeDocNumberKey(m[1]);
      const dedupeKey = `doc:${normalized}:${i + 1}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      extracted.push({
        raw: m[1],
        citedDocNumber: normalized,
        canonicalUri: null,
        isVbhn: isConsolidatedVbhn(normalized),
        line: i + 1,
        claimText: line.trim().slice(0, 240),
      });
    }

    CANONICAL_URI_IN_TEXT_RE.lastIndex = 0;
    while ((m = CANONICAL_URI_IN_TEXT_RE.exec(line)) !== null) {
      const uri = m[1].toLowerCase();
      if (validateCanonicalUriSyntax(uri)) continue;
      const dedupeKey = `uri:${uri}:${i + 1}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      extracted.push({
        raw: uri,
        citedDocNumber: null,
        canonicalUri: uri,
        isVbhn: isConsolidatedVbhn(uri),
        line: i + 1,
        claimText: line.trim().slice(0, 240),
      });
    }
  }
  return extracted;
}

export function verifyCitationOffline(citationInput, asOfDate) {
  const validDate = validateIsoDate(asOfDate, "as_of_date");
  const rawRef =
    typeof citationInput === "string"
      ? citationInput
      : citationInput.citedDocNumber || citationInput.canonicalUri || citationInput.raw;
  const line = typeof citationInput === "object" && citationInput?.line ? citationInput.line : 1;
  const productId = typeof citationInput === "object" ? citationInput?.productId || null : null;
  const claimText =
    (typeof citationInput === "object" && citationInput?.claimText) || `Reference to ${rawRef}`;

  const fixture = findOfflineStatuteFixture(rawRef);
  const citedIsVbhn = Boolean(fixture?.is_vbhn || isConsolidatedVbhn(rawRef));

  if (citedIsVbhn) {
    const docNum = fixture?.doc_number || normalizeDocNumberKey(rawRef);
    const primaryHint = fixture?.primary_doc_number
      ? ` Cite operative primary statute ${fixture.primary_doc_number} directly.`
      : " Cite the operative primary Law/Decree/Circular directly.";
    return {
      raw: rawRef,
      docNumber: docNum,
      canonicalUri: fixture?.canonical_uri || null,
      line,
      productId,
      isVbhn: true,
      status: "VBHN_NON_OPERATIVE",
      verdict: "partially_supported",
      resolvedUrl: fixture?.canonical_uri ? buildLuatAppUriUrl(fixture.canonical_uri) : null,
      warnings: [VBHN_WARNING.en],
      finding: {
        source: "citation",
        ruleId: "citation-vbhn-non-operative",
        category: "vbhn_separation",
        severity: "medium",
        line,
        productId,
        excerpt: claimText,
        title: {
          en: `Non-operative consolidated text (VBHN) cited: ${docNum}`,
          vi: `Viện dẫn Văn bản hợp nhất (VBHN) không có giá trị pháp lý thay thế văn bản gốc: ${docNum}`,
        },
        riskSummary: {
          en: `${VBHN_WARNING.en}`,
          vi: `${VBHN_WARNING.vi}`,
        },
        remediation: {
          en: `Replace ${docNum} with operative primary statute(s).${primaryHint}`,
          vi: `Thay thế ${docNum} bằng văn bản quy phạm pháp luật gốc đang có hiệu lực (${fixture?.primary_doc_number || "Luật/Nghị định/Thông tư gốc"}).`,
        },
        statutoryRefs: fixture?.primary_doc_number ? [fixture.primary_doc_number] : [],
      },
    };
  }

  if (!fixture) {
    return {
      raw: rawRef,
      docNumber: normalizeDocNumberKey(rawRef),
      canonicalUri: null,
      line,
      productId,
      isVbhn: false,
      status: "UNVERIFIED_OFFLINE",
      verdict: "not_found",
      resolvedUrl: null,
      warnings: [
        "Not in deterministic offline healthcare/DVCQG fixture set — verify live via POST /v1/law/citations/verify.",
      ],
      finding: {
        source: "citation",
        ruleId: "citation-not-found",
        category: "citation_verification",
        severity: "medium",
        line,
        productId,
        excerpt: claimText,
        title: {
          en: `Statutory citation not in offline healthcare fixture set: ${rawRef}`,
          vi: `Trích dẫn chưa có trong bộ dữ liệu ngoại tuyến y tế/DVCQG: ${rawRef}`,
        },
        riskSummary: {
          en: `Could not verify ${rawRef} offline as of ${validDate}.`,
          vi: `Không thể xác minh ngoại tuyến số hiệu ${rawRef} tại ngày ${validDate}.`,
        },
        remediation: {
          en: "Run live verification against https://api.dos.ai/v1/law (POST /v1/law/citations/verify) or verify on https://luat.app/.",
          vi: "Chạy xác minh trực tuyến qua https://api.dos.ai/v1/law (POST /v1/law/citations/verify) hoặc đối chiếu trên https://luat.app/.",
        },
        statutoryRefs: [],
      },
    };
  }

  const resolvedUrl = buildLuatAppUriUrl(fixture.canonical_uri);

  if (fixture.expired_on && validDate >= fixture.expired_on) {
    return {
      raw: rawRef,
      docNumber: fixture.doc_number,
      canonicalUri: fixture.canonical_uri,
      line,
      productId,
      isVbhn: false,
      status: "EXPIRED_SUPERSEDED",
      verdict: "expired",
      resolvedUrl,
      warnings: [
        `${fixture.doc_number} expired on ${fixture.expired_on} and was replaced by ${fixture.replaced_by_doc_number}.`,
      ],
      finding: {
        source: "citation",
        ruleId: "citation-expired-superseded",
        category: "citation_verification",
        severity: "critical",
        line,
        productId,
        excerpt: claimText,
        title: {
          en: `Expired/superseded statute cited: ${fixture.doc_number} (replaced by ${fixture.replaced_by_doc_number})`,
          vi: `Viện dẫn văn bản đã hết hiệu lực: ${fixture.doc_number} (đã được thay thế bởi ${fixture.replaced_by_doc_number})`,
        },
        riskSummary: {
          en: `${fixture.doc_number} expired on ${fixture.expired_on} (as_of_date=${validDate}) and was superseded by ${fixture.replaced_by_doc_number}.`,
          vi: `${fixture.doc_number} đã hết hiệu lực từ ${fixture.expired_on} (tại ngày ${validDate}) và được thay thế bởi ${fixture.replaced_by_doc_number}.`,
        },
        remediation: {
          en: `Replace ${fixture.doc_number} with ${fixture.replaced_by_doc_number} (${fixture.replaced_by_uri}).`,
          vi: `Cập nhật trích dẫn từ ${fixture.doc_number} sang ${fixture.replaced_by_doc_number} (${fixture.replaced_by_uri}).`,
        },
        statutoryRefs: [fixture.replaced_by_doc_number],
      },
    };
  }

  if (fixture.valid_from && validDate < fixture.valid_from) {
    return {
      raw: rawRef,
      docNumber: fixture.doc_number,
      canonicalUri: fixture.canonical_uri,
      line,
      productId,
      isVbhn: false,
      status: "NOT_YET_EFFECTIVE",
      verdict: "partially_supported",
      resolvedUrl,
      warnings: [`${fixture.doc_number} is not effective until ${fixture.valid_from}.`],
      finding: {
        source: "citation",
        ruleId: "citation-not-yet-effective",
        category: "citation_verification",
        severity: "high",
        line,
        productId,
        excerpt: claimText,
        title: {
          en: `Statute not yet effective on ${validDate}: ${fixture.doc_number}`,
          vi: `Văn bản chưa có hiệu lực tại ngày ${validDate}: ${fixture.doc_number}`,
        },
        riskSummary: {
          en: `${fixture.doc_number} takes effect on ${fixture.valid_from}, which is after as_of_date ${validDate}.`,
          vi: `${fixture.doc_number} có hiệu lực từ ${fixture.valid_from}, sau ngày kiểm tra ${validDate}.`,
        },
        remediation: {
          en: `Cite the statute operative on ${validDate} or note the future effective date ${fixture.valid_from}.`,
          vi: `Viện dẫn văn bản có hiệu lực tại ${validDate} hoặc ghi rõ ngày hiệu lực ${fixture.valid_from}.`,
        },
        statutoryRefs: [fixture.doc_number],
      },
    };
  }

  const amendedNotice =
    fixture.amended_by_doc_number && fixture.amended_on && validDate >= fixture.amended_on
      ? `Amended by ${fixture.amended_by_doc_number} effective ${fixture.amended_on}.`
      : null;

  return {
    raw: rawRef,
    docNumber: fixture.doc_number,
    canonicalUri: fixture.canonical_uri,
    line,
    productId,
    isVbhn: false,
    status: amendedNotice ? "AMENDED_EFFECTIVE" : "EFFECTIVE",
    verdict: "supported",
    resolvedUrl,
    warnings: amendedNotice ? [amendedNotice] : [],
    finding: null,
  };
}

export function checkEffectivenessOffline(canonicalUri, asOfDate) {
  const validDate = validateIsoDate(asOfDate, "as_of_date");
  const uriErr = validateCanonicalUriSyntax(canonicalUri);
  if (uriErr) {
    throw new Error(uriErr);
  }
  const fixture = findOfflineStatuteFixture(canonicalUri);
  if (!fixture) {
    return {
      uri: canonicalUri,
      node_uri: canonicalUri,
      as_of_date: validDate,
      effectiveness_status: "not_found",
      valid_range: null,
      modifying_edges: [],
      warnings: ["URI not found in deterministic offline healthcare fixture set."],
      is_vbhn: isConsolidatedVbhn(canonicalUri),
      resolved_url: buildLuatAppUriUrl(canonicalUri),
      message: "URI not found in deterministic offline healthcare fixture set.",
    };
  }
  let status = "effective";
  if (fixture.expired_on && validDate >= fixture.expired_on) {
    status = "expired";
  } else if (fixture.valid_from && validDate < fixture.valid_from) {
    status = "not_yet_effective";
  } else if (fixture.amended_on && validDate >= fixture.amended_on) {
    status = "amended";
  }
  return {
    uri: fixture.canonical_uri,
    node_uri: fixture.canonical_uri,
    doc_number: fixture.doc_number,
    title: fixture.title,
    as_of_date: validDate,
    valid_from: fixture.valid_from,
    expired_on: fixture.expired_on,
    valid_range: [fixture.valid_from, fixture.expired_on],
    modifying_edges: [],
    warnings: fixture.is_vbhn ? [VBHN_WARNING.en] : [],
    effectiveness_status: status,
    replaced_by_doc_number: fixture.replaced_by_doc_number ?? null,
    amended_by_doc_number: fixture.amended_by_doc_number ?? null,
    is_vbhn: fixture.is_vbhn,
    resolved_url: buildLuatAppUriUrl(fixture.canonical_uri),
  };
}

// ---------------------------------------------------------------------------
// Auditor Class (Live DOS Legal Core REST v1 + Deterministic Offline Mode)
// ---------------------------------------------------------------------------

class BoundedLruCache {
  constructor({ maxEntries = 500, ttlMs = 300_000 } = {}) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    this.map = new Map();
  }

  get(key) {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      return undefined;
    }
    // Refresh LRU order
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key, value) {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) this.map.delete(oldestKey);
    }
    this.map.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }
}

export class VnHealthcareDvcqgAuditor {
  constructor({
    offline = false,
    apiKey = "",
    baseUrl = DEFAULT_API_BASE_URL,
    allowLoopbackHttp = false,
    webhookSecret = "",
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    cacheMaxEntries = 500,
    cacheTtlMs = 300_000,
    fetchImpl = globalThis.fetch,
  } = {}) {
    this.offline = Boolean(offline);
    this.apiKey = typeof apiKey === "string" ? apiKey.trim() : "";
    this.webhookSecret = typeof webhookSecret === "string" ? webhookSecret.trim() : "";
    this.allowLoopbackHttp = Boolean(allowLoopbackHttp);
    this.baseUrl = validateApiBaseUrl(baseUrl || DEFAULT_API_BASE_URL, {
      allowLoopbackHttp: this.allowLoopbackHttp,
    });
    this.expectedOrigin = new URL(this.baseUrl).origin;
    this.timeoutMs = timeoutMs;
    this.maxResponseBytes = maxResponseBytes;
    this.fetchImpl = fetchImpl;
    this.cache = new BoundedLruCache({ maxEntries: cacheMaxEntries, ttlMs: cacheTtlMs });
  }

  getSecretsToRedact() {
    const out = [];
    if (this.apiKey) out.push(this.apiKey);
    if (this.webhookSecret) out.push(this.webhookSecret);
    return out;
  }

  #buildAuthHeaders() {
    if (!this.apiKey) {
      throw new Error(
        "DOS_API_KEY is required in live mode (obtain a key at https://luat.app/api-mcp or pass --offline).",
      );
    }
    return {
      Authorization: `Bearer ${this.apiKey}`,
    };
  }

  async getProcedure(codeOrSlug, { asOfDate = null, nowMs = Date.now() } = {}) {
    const cleanCode = validateProcedureCodeOrSlug(codeOrSlug);
    if (!cleanCode) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_PROCEDURE_CODE", message: "Invalid DVCQG TTHC procedure code." },
        data: null,
      };
    }
    const effectiveDate = asOfDate
      ? validateIsoDate(asOfDate, "as_of_date")
      : formatVietnamIsoDate(new Date(nowMs));

    if (this.offline) {
      const fixture = getOfflineProcedure(cleanCode, effectiveDate);
      if (!fixture) {
        return {
          ok: false,
          status: 404,
          error: {
            code: "PROCEDURE_NOT_FOUND",
            message: `TTHC procedure "${cleanCode}" not found in offline fixtures (canonical #545 fixtures: 2.002043, 1.001193, 1.004602).`,
          },
          data: null,
        };
      }
      return { ok: true, status: 200, error: null, data: fixture };
    }

    const cacheKey = `proc:${cleanCode}:${effectiveDate}`;
    const cached = this.cache.get(cacheKey);
    if (cached !== undefined) {
      return { ok: true, status: 200, error: null, data: cached };
    }

    let headers;
    try {
      headers = this.#buildAuthHeaders();
    } catch (err) {
      return {
        ok: false,
        status: 500,
        error: { code: "MISSING_API_KEY", message: err.message },
        data: null,
      };
    }

    const params = new URLSearchParams({ as_of_date: effectiveDate });
    const url = `${this.baseUrl}/procedures/${encodeURIComponent(cleanCode)}?${params.toString()}`;
    const res = await fetchJsonStrict(url, {
      method: "GET",
      headers,
      expectedOrigin: this.expectedOrigin,
      allowLoopbackHttp: this.allowLoopbackHttp,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: this.getSecretsToRedact(),
      fetchImpl: this.fetchImpl,
    });
    if (!res.ok) return res;

    if (
      !res.data ||
      typeof res.data !== "object" ||
      Array.isArray(res.data) ||
      typeof res.data.procedure_code !== "string" ||
      !res.data.procedure_code.trim() ||
      typeof res.data.has_drift_alert !== "boolean" ||
      !Array.isArray(res.data.legal_bases)
    ) {
      return {
        ok: false,
        status: 502,
        error: {
          code: "MALFORMED_PROCEDURE_RESPONSE",
          message: `Malformed /v1/law/procedures/${cleanCode} response (missing procedure_code, has_drift_alert, or legal_bases[]).`,
        },
        data: null,
      };
    }

    const sanitized = {
      ...res.data,
      source_url: sanitizeDvcqgSourceUrl(res.data.source_url),
    };
    this.cache.set(cacheKey, sanitized);
    return { ok: true, status: res.status, error: null, data: sanitized };
  }

  async getHsCode(rawCode, { regime = null, asOfDate = null, nowMs = Date.now() } = {}) {
    const cleanCode = normalizeHsCode(rawCode);
    if (!cleanCode) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_HS_CODE", message: `Invalid Vietnam HS code "${rawCode}".` },
        data: null,
      };
    }
    const cleanRegime = regime ? normalizeHsRegime(regime) : null;
    if (regime && !cleanRegime) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_HS_REGIME", message: `Unsupported HS tariff regime "${regime}".` },
        data: null,
      };
    }
    const effectiveDate = asOfDate
      ? validateIsoDate(asOfDate, "as_of_date")
      : formatVietnamIsoDate(new Date(nowMs));

    if (this.offline) {
      const fixture = OFFLINE_HS_FIXTURES[cleanCode];
      if (!fixture) {
        return {
          ok: false,
          status: 404,
          error: {
            code: "HS_CODE_NOT_FOUND",
            message: `HS code "${formatHsCode(cleanCode)}" not found in offline healthcare fixtures (supported: 3304.99.30, 2106.90.72, 2106.90.99, 9018.90.90, 3004.90.99).`,
          },
          data: null,
        };
      }
      const filteredRates = cleanRegime
        ? fixture.rates.filter((r) => r.regime === cleanRegime)
        : fixture.rates;
      const data = {
        ...fixture,
        as_of: effectiveDate,
        rates: filteredRates,
      };
      return { ok: true, status: 200, error: null, data };
    }

    const cacheKey = `hs:${cleanCode}:${cleanRegime || "ALL"}:${effectiveDate}`;
    const cached = this.cache.get(cacheKey);
    if (cached !== undefined) {
      return { ok: true, status: 200, error: null, data: cached };
    }

    let headers;
    try {
      headers = this.#buildAuthHeaders();
    } catch (err) {
      return {
        ok: false,
        status: 500,
        error: { code: "MISSING_API_KEY", message: err.message },
        data: null,
      };
    }

    const params = new URLSearchParams({ as_of: effectiveDate });
    if (cleanRegime) params.set("regime", cleanRegime);
    const url = `${this.baseUrl}/hs-codes/${encodeURIComponent(cleanCode)}?${params.toString()}`;
    const res = await fetchJsonStrict(url, {
      method: "GET",
      headers,
      expectedOrigin: this.expectedOrigin,
      allowLoopbackHttp: this.allowLoopbackHttp,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: this.getSecretsToRedact(),
      fetchImpl: this.fetchImpl,
    });
    if (!res.ok) return res;

    if (
      !res.data ||
      typeof res.data !== "object" ||
      Array.isArray(res.data) ||
      typeof res.data.code !== "string" ||
      !Array.isArray(res.data.rates)
    ) {
      return {
        ok: false,
        status: 502,
        error: {
          code: "MALFORMED_HS_RESPONSE",
          message: `Malformed /v1/law/hs-codes/${cleanCode} response (expected OpenAPI HsCodeDetail with code and rates[]).`,
        },
        data: null,
      };
    }

    this.cache.set(cacheKey, res.data);
    return res;
  }

  async verifyCitation(citationInput, asOfDate) {
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    if (this.offline) {
      return verifyCitationOffline(citationInput, validDate);
    }

    const line = typeof citationInput === "object" && citationInput?.line ? citationInput.line : 1;
    const productId = typeof citationInput === "object" ? citationInput?.productId || null : null;
    const rawRef =
      typeof citationInput === "string"
        ? citationInput.trim()
        : (citationInput.citedDocNumber || citationInput.canonicalUri || citationInput.raw || "").trim();
    const explicitCanonicalUri =
      typeof citationInput === "object" && citationInput?.canonicalUri && !citationInput?.citedDocNumber
        ? citationInput.canonicalUri.trim()
        : !validateCanonicalUriSyntax(rawRef)
          ? rawRef
          : null;
    const claimText = redactSecrets(
      String(
        (typeof citationInput === "object" && citationInput?.claimText) ||
          `Reference to ${rawRef}`,
      ).trim(),
      this.getSecretsToRedact(),
    ).slice(0, 1000);

    // Route canonical ELI/AKN URIs (e.g. vn/nd/2018/15-2018-nd-cp) through /v1/law/effectiveness
    if (explicitCanonicalUri) {
      const effRes = await this.checkEffectiveness(explicitCanonicalUri, validDate);
      if (!effRes.ok) {
        throw new Error(
          redactSecrets(
            `Effectiveness check failed for ${explicitCanonicalUri} (${effRes.error?.code || "ERROR"}): ${effRes.error?.message || "Upstream error"}`,
            this.getSecretsToRedact(),
          ),
        );
      }
      const eff = effRes.data;
      const citedIsVbhn = Boolean(isConsolidatedVbhn(explicitCanonicalUri) || eff.is_vbhn);
      const effStatus = eff.effectiveness_status;
      const resolvedUrl = buildLuatAppUriUrl(explicitCanonicalUri);
      const warnings = [];
      let status = "EFFECTIVE";
      let verdict = "supported";
      let finding = null;

      if (effStatus === "expired") {
        status = "EXPIRED_SUPERSEDED";
        verdict = "expired";
        finding = {
          source: "citation",
          ruleId: "citation-expired-superseded",
          category: "citation_verification",
          severity: "critical",
          line,
          productId,
          excerpt: claimText,
          title: {
            en: `Expired/superseded canonical URI cited: ${explicitCanonicalUri}`,
            vi: `Viện dẫn URI văn bản đã hết hiệu lực: ${explicitCanonicalUri}`,
          },
          riskSummary: {
            en: `DOS Legal Core reports ${explicitCanonicalUri} is expired as of ${validDate}.`,
            vi: `DOS Legal Core xác nhận ${explicitCanonicalUri} đã hết hiệu lực tại ngày ${validDate}.`,
          },
          remediation: {
            en: `Replace ${explicitCanonicalUri} with the operative primary statute URI effective on ${validDate}.`,
            vi: `Thay thế ${explicitCanonicalUri} bằng văn bản quy phạm đang có hiệu lực tại ngày ${validDate}.`,
          },
          statutoryRefs: eff.replaced_by_doc_number ? [eff.replaced_by_doc_number] : [],
        };
      } else if (effStatus === "not_yet_effective") {
        status = "NOT_YET_EFFECTIVE";
        verdict = "partially_supported";
        finding = {
          source: "citation",
          ruleId: "citation-not-yet-effective",
          category: "citation_verification",
          severity: "high",
          line,
          productId,
          excerpt: claimText,
          title: {
            en: `Canonical URI not yet effective on ${validDate}: ${explicitCanonicalUri}`,
            vi: `URI văn bản chưa có hiệu lực tại ngày ${validDate}: ${explicitCanonicalUri}`,
          },
          riskSummary: {
            en: `DOS Legal Core reports ${explicitCanonicalUri} is not yet effective on ${validDate}.`,
            vi: `DOS Legal Core xác nhận ${explicitCanonicalUri} chưa có hiệu lực tại ngày ${validDate}.`,
          },
          remediation: {
            en: `Cite the statute operative on ${validDate}.`,
            vi: `Viện dẫn văn bản có hiệu lực tại ngày ${validDate}.`,
          },
          statutoryRefs: [],
        };
      } else if (citedIsVbhn) {
        status = "VBHN_NON_OPERATIVE";
        verdict = "partially_supported";
        warnings.push(VBHN_WARNING.en);
        finding = {
          source: "citation",
          ruleId: "citation-vbhn-non-operative",
          category: "vbhn_separation",
          severity: "medium",
          line,
          productId,
          excerpt: claimText,
          title: {
            en: `Non-operative consolidated text (VBHN) URI cited: ${explicitCanonicalUri}`,
            vi: `Viện dẫn URI Văn bản hợp nhất (VBHN) không thay thế văn bản gốc: ${explicitCanonicalUri}`,
          },
          riskSummary: { en: VBHN_WARNING.en, vi: VBHN_WARNING.vi },
          remediation: {
            en: `Cite operative primary statutes directly instead of ${explicitCanonicalUri}.`,
            vi: `Trích dẫn trực tiếp Luật/Nghị định/Thông tư gốc thay cho ${explicitCanonicalUri}.`,
          },
          statutoryRefs: [],
        };
      } else if (effStatus === "amended") {
        status = "AMENDED_EFFECTIVE";
      }

      return {
        raw: rawRef,
        docNumber: eff.doc_number || explicitCanonicalUri,
        canonicalUri: explicitCanonicalUri,
        line,
        productId,
        isVbhn: citedIsVbhn,
        status,
        verdict,
        resolvedUrl,
        warnings,
        finding,
      };
    }

    const docNumber = normalizeDocNumberKey(rawRef);
    const cacheKey = `cit:${docNumber}:${validDate}:${createHash("sha256").update(claimText).digest("hex").slice(0, 12)}`;
    let apiData = this.cache.get(cacheKey);
    if (!apiData) {
      const headers = this.#buildAuthHeaders();
      const res = await fetchJsonStrict(`${this.baseUrl}/citations/verify`, {
        method: "POST",
        headers,
        body: {
          claim_text: claimText,
          cited_doc_number: docNumber,
          as_of_date: validDate,
        },
        expectedOrigin: this.expectedOrigin,
        allowLoopbackHttp: this.allowLoopbackHttp,
        timeoutMs: this.timeoutMs,
        maxResponseBytes: this.maxResponseBytes,
        secretsToRedact: this.getSecretsToRedact(),
        fetchImpl: this.fetchImpl,
      });
      if (!res.ok) {
        throw new Error(
          redactSecrets(
            `Citation verify failed for ${docNumber} (${res.error?.code || "ERROR"}): ${res.error?.message || "Upstream error"}`,
            this.getSecretsToRedact(),
          ),
        );
      }
      if (
        !res.data ||
        typeof res.data !== "object" ||
        Array.isArray(res.data) ||
        typeof res.data.verdict !== "string" ||
        !VALID_VERIFY_VERDICTS.has(res.data.verdict) ||
        typeof res.data.citation_exists !== "boolean" ||
        (res.data.effective_on_date !== null && typeof res.data.effective_on_date !== "boolean")
      ) {
        throw new Error(`Malformed /v1/law/citations/verify response for ${docNumber}.`);
      }
      apiData = res.data;
      this.cache.set(cacheKey, apiData);
    }

    const evidenceItems = Array.isArray(apiData.evidence_pack?.evidence)
      ? apiData.evidence_pack.evidence
      : [];
    const partitioned = partitionOperativeAndVbhn(evidenceItems);
    const citedIsVbhn = Boolean(
      (typeof citationInput === "object" && citationInput?.isVbhn) ||
        isConsolidatedVbhn(docNumber) ||
        (partitioned.operative.length === 0 && partitioned.consolidatedVbhn.length > 0),
    );
    const verdict = apiData.verdict;
    const confidence = apiData.evidence_pack?.confidence ?? null;
    const warnings = Array.isArray(apiData.evidence_pack?.warnings)
      ? apiData.evidence_pack.warnings.map((w) => redactSecrets(String(w), this.getSecretsToRedact()))
      : [];
    const firstOp = partitioned.operative[0];
    const firstUri = firstOp?.doc_uri || firstOp?.node_uri || null;
    const resolvedUrl =
      sanitizeOfficialLegalUrl(firstOp?.official_url || firstOp?.source_url) ||
      (firstUri && !validateCanonicalUriSyntax(firstUri) ? buildLuatAppUriUrl(firstUri) : null);

    let status = "EFFECTIVE";
    let finding = null;

    if (verdict === "expired" || verdict === "contradicted") {
      status = verdict === "expired" ? "EXPIRED_SUPERSEDED" : "CONTRADICTED";
      finding = {
        source: "citation",
        ruleId: verdict === "expired" ? "citation-expired-superseded" : "citation-contradicted",
        category: "citation_verification",
        severity: "critical",
        line,
        productId,
        excerpt: claimText,
        title: {
          en: `Citation ${docNumber} verdict: ${verdict}`,
          vi: `Trích dẫn ${docNumber} có kết luận: ${verdict}`,
        },
        riskSummary: {
          en: `DOS Legal Core reported "${verdict}" for ${docNumber} as of ${validDate}.`,
          vi: `DOS Legal Core xác định ${docNumber} có trạng thái "${verdict}" tại ngày ${validDate}.`,
        },
        remediation: {
          en: `Replace or remove ${docNumber} with the operative primary statute effective on ${validDate}.`,
          vi: `Cập nhật hoặc gỡ bỏ ${docNumber} theo văn bản quy phạm có hiệu lực tại ngày ${validDate}.`,
        },
        statutoryRefs: [],
      };
    } else if (verdict === "not_found" || apiData.citation_exists === false) {
      status = "NOT_FOUND";
      finding = {
        source: "citation",
        ruleId: "citation-not-found",
        category: "citation_verification",
        severity: "high",
        line,
        productId,
        excerpt: claimText,
        title: {
          en: `Citation not found in DOS Legal registry: ${docNumber}`,
          vi: `Không tìm thấy số hiệu văn bản trên hệ thống: ${docNumber}`,
        },
        riskSummary: {
          en: `Citation ${docNumber} could not be matched to an official primary statute.`,
          vi: `Không xác minh được số hiệu ${docNumber} trong cơ sở dữ liệu pháp luật chính thức.`,
        },
        remediation: {
          en: `Verify exact statutory number for "${docNumber}" on https://luat.app/.`,
          vi: `Kiểm tra lại số hiệu chính xác của "${docNumber}" trên https://luat.app/.`,
        },
        statutoryRefs: [],
      };
    } else if (apiData.effective_on_date === false) {
      status = "NOT_EFFECTIVE_ON_DATE";
      finding = {
        source: "citation",
        ruleId: "citation-not-yet-effective",
        category: "citation_verification",
        severity: "high",
        line,
        productId,
        excerpt: claimText,
        title: {
          en: `Statute not effective on ${validDate}: ${docNumber}`,
          vi: `Văn bản chưa có hiệu lực tại ngày ${validDate}: ${docNumber}`,
        },
        riskSummary: {
          en: `DOS Legal Core reports ${docNumber} is not effective on ${validDate}.`,
          vi: `DOS Legal Core xác nhận ${docNumber} không có hiệu lực tại ngày ${validDate}.`,
        },
        remediation: {
          en: `Cite the statute operative on ${validDate}.`,
          vi: `Viện dẫn văn bản có hiệu lực tại ngày ${validDate}.`,
        },
        statutoryRefs: [],
      };
    } else if (citedIsVbhn) {
      status = "VBHN_NON_OPERATIVE";
      warnings.unshift(VBHN_WARNING.en);
      finding = {
        source: "citation",
        ruleId: "citation-vbhn-non-operative",
        category: "vbhn_separation",
        severity: "medium",
        line,
        productId,
        excerpt: claimText,
        title: {
          en: `Non-operative consolidated text (VBHN) cited: ${docNumber}`,
          vi: `Viện dẫn Văn bản hợp nhất (VBHN) không thay thế văn bản gốc: ${docNumber}`,
        },
        riskSummary: { en: VBHN_WARNING.en, vi: VBHN_WARNING.vi },
        remediation: {
          en: `Cite operative primary statutes directly instead of ${docNumber}.`,
          vi: `Trích dẫn trực tiếp Luật/Nghị định/Thông tư gốc thay cho ${docNumber}.`,
        },
        statutoryRefs: [],
      };
    } else if (
      confidence === "insufficient_evidence" ||
      verdict !== "supported" ||
      apiData.citation_exists !== true ||
      apiData.effective_on_date !== true
    ) {
      // Fail-closed: only verdict==="supported" && citation_exists===true && effective_on_date===true passes
      status = confidence === "insufficient_evidence" ? "INSUFFICIENT_EVIDENCE" : "UNVERIFIED_FAIL_CLOSED";
      finding = {
        source: "citation",
        ruleId:
          confidence === "insufficient_evidence"
            ? "citation-insufficient-evidence"
            : "citation-unverified-fail-closed",
        category: "citation_verification",
        severity: "high",
        line,
        productId,
        excerpt: claimText,
        title: {
          en: `Citation ${docNumber} failed strict verification (verdict=${verdict}, effective_on_date=${String(apiData.effective_on_date)}, confidence=${String(confidence)})`,
          vi: `Trích dẫn ${docNumber} không đạt xác minh nghiêm ngặt (verdict=${verdict}, effective_on_date=${String(apiData.effective_on_date)}, confidence=${String(confidence)})`,
        },
        riskSummary: {
          en: `Fail-closed gate requires verdict="supported", citation_exists=true, effective_on_date=true, and sufficient evidence for ${docNumber} on ${validDate}.`,
          vi: `Cơ chế fail-closed yêu cầu verdict="supported", citation_exists=true, effective_on_date=true và đủ bằng chứng pháp lý cho ${docNumber} tại ngày ${validDate}.`,
        },
        remediation: {
          en: `Manually verify the operative primary text of ${docNumber} on https://luat.app/ before proceeding.`,
          vi: `Đối chiếu thủ công văn bản gốc ${docNumber} tại https://luat.app/ trước khi tiếp tục.`,
        },
        statutoryRefs: [],
      };
    }

    return {
      raw: rawRef,
      docNumber,
      canonicalUri: firstUri,
      line,
      productId,
      isVbhn: citedIsVbhn,
      status,
      verdict,
      resolvedUrl,
      warnings,
      finding,
    };
  }

  async checkEffectiveness(canonicalUri, asOfDate) {
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const uriErr = validateCanonicalUriSyntax(canonicalUri);
    if (uriErr) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_CANONICAL_URI", message: uriErr },
        data: null,
      };
    }
    if (this.offline) {
      return {
        ok: true,
        status: 200,
        error: null,
        data: checkEffectivenessOffline(canonicalUri, validDate),
      };
    }

    let headers;
    try {
      headers = this.#buildAuthHeaders();
    } catch (err) {
      return {
        ok: false,
        status: 500,
        error: { code: "MISSING_API_KEY", message: err.message },
        data: null,
      };
    }

    const cacheKey = `eff:${canonicalUri.trim()}:${validDate}`;
    const cached = this.cache.get(cacheKey);
    if (cached !== undefined) {
      return { ok: true, status: 200, error: null, data: cached };
    }

    const res = await fetchJsonStrict(`${this.baseUrl}/effectiveness`, {
      method: "POST",
      headers,
      body: {
        doc_uri_or_node_uri: canonicalUri.trim(),
        as_of_date: validDate,
      },
      expectedOrigin: this.expectedOrigin,
      allowLoopbackHttp: this.allowLoopbackHttp,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: this.getSecretsToRedact(),
      fetchImpl: this.fetchImpl,
    });
    if (!res.ok) return res;

    if (
      !res.data ||
      typeof res.data !== "object" ||
      Array.isArray(res.data) ||
      typeof res.data.uri !== "string" ||
      typeof res.data.effectiveness_status !== "string" ||
      !VALID_EFFECTIVENESS_STATUSES.has(res.data.effectiveness_status) ||
      !Array.isArray(res.data.modifying_edges) ||
      !Array.isArray(res.data.warnings)
    ) {
      return {
        ok: false,
        status: 502,
        error: {
          code: "MALFORMED_EFFECTIVENESS_RESPONSE",
          message: `Malformed /v1/law/effectiveness response for ${canonicalUri} (expected OpenAPI CheckEffectivenessResponse).`,
        },
        data: null,
      };
    }
    this.cache.set(cacheKey, res.data);
    return res;
  }

  // -------------------------------------------------------------------------
  // Product Dossier Batch Audit
  // -------------------------------------------------------------------------

  async auditDossierBatch(
    input,
    {
      format = "auto",
      asOfDate = null,
      fallbackAsOfDate = null,
      relPath = null,
      nowMs = Date.now(),
    } = {},
  ) {
    const explicitAsOfDate = asOfDate ? validateIsoDate(asOfDate, "as_of_date") : null;
    const fallbackDate = fallbackAsOfDate
      ? validateIsoDate(fallbackAsOfDate, "as_of_date")
      : formatVietnamIsoDate(new Date(nowMs));

    const parsed = parseProductDossierFeed(input, {
      format,
      defaultAsOfDate: fallbackDate,
      explicitAsOfDate,
    });

    const batchAsOfDate = explicitAsOfDate
      ? explicitAsOfDate
      : parsed.as_of_date
        ? validateIsoDate(normalizeIsoDate(parsed.as_of_date) || parsed.as_of_date, "as_of_date")
        : fallbackDate;

    const evaluatedProducts = [];
    const allFindings = [];
    const citationResults = [];
    const procedureChecks = [];
    const hsChecks = [];

    let batchDecision = "ALLOW";
    let liveCitationCalls = 0;

    if (Array.isArray(parsed.unknown_envelope_fields) && parsed.unknown_envelope_fields.length > 0) {
      allFindings.push({
        source: "dossier_rule",
        ruleId: "unknown-envelope-field",
        category: "schema_validation",
        severity: "medium",
        line: 1,
        productId: null,
        excerpt: `unknown_envelope_fields=${parsed.unknown_envelope_fields.join(", ")}`,
        title: {
          en: `Unrecognized JSON envelope field(s): ${parsed.unknown_envelope_fields.join(", ")}`,
          vi: `Phát hiện trường không hợp lệ ở cấp envelope JSON: ${parsed.unknown_envelope_fields.join(", ")}`,
        },
        riskSummary: {
          en: "Mistyped envelope keys (such as asOfDate instead of as_of_date) could silently change point-in-time cutover evaluation.",
          vi: "Tên trường viết sai (như asOfDate thay vì as_of_date) có thể làm sai lệch ngày kiểm tra mốc hiệu lực.",
        },
        remediation: {
          en: "Use canonical envelope keys (batch_id, as_of_date, products).",
          vi: "Sử dụng đúng khóa chuẩn của envelope (batch_id, as_of_date, products).",
        },
        statutoryRefs: [],
      });
      batchDecision = raiseDecision(batchDecision, "WARN");
    }

    for (const product of parsed.products) {
      const findings = [];
      const addFinding = (f) => {
        const record = {
          ...f,
          productId: product.product_id,
          line: product.source_line || product.row_number,
        };
        findings.push(record);
        allFindings.push(record);
      };

      let rowAsOfDate = batchAsOfDate;
      if (product.explicit_as_of_date) {
        const normalizedRowDate = normalizeIsoDate(product.explicit_as_of_date);
        if (!normalizedRowDate) {
          addFinding({
            source: "dossier_rule",
            ruleId: "invalid-as-of-date",
            category: "registration_gate",
            severity: "high",
            excerpt: `as_of_date=${product.explicit_as_of_date}`,
            title: {
              en: `Malformed row-level as_of_date "${product.explicit_as_of_date}"`,
              vi: `Ngày kiểm tra as_of_date không hợp lệ ở dòng sản phẩm: "${product.explicit_as_of_date}"`,
            },
            riskSummary: {
              en: "Cannot evaluate point-in-time statutory cutovers reliably when as_of_date is malformed (fail-closed).",
              vi: "Không thể đánh giá mốc hiệu lực văn bản theo thời điểm khi as_of_date sai định dạng (fail-closed).",
            },
            remediation: {
              en: "Provide a valid ISO calendar date (YYYY-MM-DD).",
              vi: "Cung cấp ngày lịch hợp lệ theo chuẩn ISO (YYYY-MM-DD).",
            },
            statutoryRefs: [],
          });
        } else {
          rowAsOfDate = explicitAsOfDate ?? normalizedRowDate;
        }
      }

      // 0. Flag unrecognized / misspelled dossier fields (prevents silent typo bypasses like has_advertisement)
      if (Array.isArray(product.unknown_fields) && product.unknown_fields.length > 0) {
        addFinding({
          source: "dossier_rule",
          ruleId: "unknown-dossier-field",
          category: "schema_validation",
          severity: "medium",
          excerpt: `unknown_fields=${product.unknown_fields.join(", ")}`,
          title: {
            en: `Unrecognized dossier field(s) ignored: ${product.unknown_fields.join(", ")}`,
            vi: `Phát hiện cột/trường dữ liệu không hợp lệ trong hồ sơ: ${product.unknown_fields.join(", ")}`,
          },
          riskSummary: {
            en: "Misspelled compliance fields (such as has_advertisement instead of has_advertising) could silently bypass statutory gates if unflagged.",
            vi: "Tên trường viết sai chính tả (như has_advertisement thay vì has_advertising) có thể vô tình bỏ qua kiểm tra tuân thủ.",
          },
          remediation: {
            en: "Rename unrecognized fields to canonical schema column names or remove unused columns.",
            vi: "Đổi tên cột theo đúng chuẩn lược đồ hoặc loại bỏ cột không sử dụng.",
          },
          statutoryRefs: [],
        });
      }

      // 1. Validate category
      if (!product.category) {
        addFinding({
          source: "dossier_rule",
          ruleId: "invalid-product-category",
          category: "registration_gate",
          severity: "critical",
          excerpt: `category=${product.raw_category ?? "(empty)"}`,
          title: {
            en: `Unsupported or missing product category "${product.raw_category ?? ""}"`,
            vi: `Nhóm sản phẩm không hợp lệ hoặc bị bỏ trống: "${product.raw_category ?? ""}"`,
          },
          riskSummary: {
            en: `Cannot determine MOH/DVCQG registration gate without a valid category (${PRODUCT_CATEGORIES.join(", ")}).`,
            vi: `Không thể xác định yêu cầu công bố/đăng ký Bộ Y tế khi thiếu nhóm sản phẩm hợp lệ (${PRODUCT_CATEGORIES.join(", ")}).`,
          },
          remediation: {
            en: `Set category to one of: ${PRODUCT_CATEGORIES.join(", ")}.`,
            vi: `Đặt category thuộc một trong các giá trị: ${PRODUCT_CATEGORIES.join(", ")}.`,
          },
          statutoryRefs: ["06/2011/TT-BYT", "15/2018/NĐ-CP", "98/2021/NĐ-CP", "105/2016/QH13"],
        });
      }

      // 2. Category-specific MOH/DVCQG registration & statutory gates
      if (product.category === "cosmetics") {
        if (!product.registration_number) {
          addFinding({
            source: "dossier_rule",
            ruleId: "cosmetics-missing-notification-receipt",
            category: "registration_gate",
            severity: "critical",
            excerpt: product.product_name || product.product_id,
            title: {
              en: "Missing Cosmetic Product Notification Receipt (Phiếu công bố sản phẩm mỹ phẩm)",
              vi: "Thiếu Số tiếp nhận Phiếu công bố sản phẩm mỹ phẩm (Thông tư 06/2011/TT-BYT)",
            },
            riskSummary: {
              en: "Cosmetics cannot legally circulate in Vietnam without a MOH/DOH Cosmetic Product Notification Receipt under Circular 06/2011/TT-BYT Art. 3.",
              vi: "Mỹ phẩm không được phép lưu thông tại Việt Nam nếu chưa có Số tiếp nhận Phiếu công bố sản phẩm mỹ phẩm theo Điều 3 Thông tư 06/2011/TT-BYT.",
            },
            remediation: {
              en: "File a Cosmetic Product Notification dossier via the National Single Window / DVCQG before import or distribution.",
              vi: "Nộp hồ sơ công bố sản phẩm mỹ phẩm trên Cổng thông tin một cửa quốc gia / DVCQG trước khi nhập khẩu hoặc lưu hành.",
            },
            statutoryRefs: ["06/2011/TT-BYT", "117/2020/NĐ-CP"],
          });
        } else if (!product.registration_type) {
          addFinding({
            source: "dossier_rule",
            ruleId: "registration-type-missing",
            category: "registration_gate",
            severity: "medium",
            excerpt: `cosmetics registration_number=${product.registration_number} (registration_type omitted)`,
            title: {
              en: "Cosmetic dossier omits registration_type (expected cosmetic_notification)",
              vi: "Hồ sơ mỹ phẩm bỏ trống registration_type (yêu cầu cosmetic_notification theo TT 06/2011/TT-BYT)",
            },
            riskSummary: {
              en: "Cannot verify that the supplied number is a valid MOH Cosmetic Notification Receipt without an explicit registration_type.",
              vi: "Không thể xác minh số hồ sơ đã cung cấp là Phiếu công bố mỹ phẩm hợp lệ khi thiếu registration_type.",
            },
            remediation: {
              en: 'Set registration_type to "cosmetic_notification".',
              vi: 'Bổ sung registration_type là "cosmetic_notification".',
            },
            statutoryRefs: ["06/2011/TT-BYT"],
          });
        } else if (!ALLOWED_REGISTRATION_TYPES.cosmetics.has(product.registration_type)) {
          addFinding({
            source: "dossier_rule",
            ruleId: "cosmetics-wrong-dossier-type",
            category: "registration_gate",
            severity: "critical",
            excerpt: `registration_type=${product.registration_type}`,
            title: {
              en: `Invalid dossier type "${product.registration_type}" for cosmetics`,
              vi: `Loại hồ sơ "${product.registration_type}" không phù hợp cho mỹ phẩm`,
            },
            riskSummary: {
              en: "Cosmetics require a Cosmetic Product Notification Receipt (Phiếu công bố sản phẩm mỹ phẩm), not food self-declaration or other dossier types.",
              vi: "Mỹ phẩm bắt buộc phải có Phiếu công bố sản phẩm mỹ phẩm theo Thông tư 06/2011/TT-BYT, không được sử dụng tự công bố thực phẩm.",
            },
            remediation: {
              en: "Obtain a valid cosmetic_notification receipt under Circular 06/2011/TT-BYT.",
              vi: "Thực hiện thủ tục cấp Phiếu công bố sản phẩm mỹ phẩm theo Thông tư 06/2011/TT-BYT.",
            },
            statutoryRefs: ["06/2011/TT-BYT"],
          });
        }

        if (product.has_advertising && !product.ad_confirmation_number) {
          addFinding({
            source: "dossier_rule",
            ruleId: "advertising-missing-confirmation",
            category: "advertising_gate",
            severity: "high",
            excerpt: product.product_name || product.product_id,
            title: {
              en: "Cosmetic advertising missing MOH/DOH Advertising Content Confirmation",
              vi: "Quảng cáo mỹ phẩm thiếu Giấy xác nhận nội dung quảng cáo (Thông tư 09/2015/TT-BYT)",
            },
            riskSummary: {
              en: "Advertising cosmetics in Vietnam requires prior Advertising Content Confirmation (Giấy xác nhận nội dung quảng cáo) under Circular 09/2015/TT-BYT and Advertising Law 16/2012/QH13.",
              vi: "Quảng cáo mỹ phẩm phải có Giấy xác nhận nội dung quảng cáo trước khi phát hành theo Thông tư 09/2015/TT-BYT và Luật Quảng cáo 16/2012/QH13.",
            },
            remediation: {
              en: "Obtain Giấy xác nhận nội dung quảng cáo mỹ phẩm from the competent Department of Health before publishing ads.",
              vi: "Xin cấp Giấy xác nhận nội dung quảng cáo mỹ phẩm tại Sở Y tế có thẩm quyền trước khi chạy quảng cáo.",
            },
            statutoryRefs: ["09/2015/TT-BYT", "16/2012/QH13"],
          });
        }
      } else if (product.category === "health_supplement") {
        if (!product.registration_number) {
          addFinding({
            source: "dossier_rule",
            ruleId: "supplement-missing-registration-certificate",
            category: "registration_gate",
            severity: "critical",
            excerpt: product.product_name || product.product_id,
            title: {
              en: "Missing Health Supplement Product Registration Certificate (Giấy tiếp nhận đăng ký bản công bố sản phẩm)",
              vi: "Thiếu Giấy tiếp nhận đăng ký bản công bố sản phẩm đối với Thực phẩm bảo vệ sức khỏe (NĐ 15/2018/NĐ-CP)",
            },
            riskSummary: {
              en: "Health supplements (Thực phẩm bảo vệ sức khỏe) MUST register product declarations with MOH/VFA under Decree 15/2018/NĐ-CP Art. 6–8; self-declaration is prohibited.",
              vi: "Thực phẩm bảo vệ sức khỏe bắt buộc phải đăng ký bản công bố sản phẩm tại Cục ATTP/Bộ Y tế theo Điều 6–8 Nghị định 15/2018/NĐ-CP.",
            },
            remediation: {
              en: "Obtain Giấy tiếp nhận đăng ký bản công bố sản phẩm from MOH/VFA before market circulation.",
              vi: "Nộp hồ sơ đăng ký bản công bố sản phẩm tại Cục An toàn thực phẩm (Bộ Y tế) trước khi lưu thông.",
            },
            statutoryRefs: ["15/2018/NĐ-CP"],
          });
        } else if (!product.registration_type) {
          addFinding({
            source: "dossier_rule",
            ruleId: "registration-type-missing",
            category: "registration_gate",
            severity: "high",
            excerpt: `health_supplement registration_number=${product.registration_number} (registration_type omitted)`,
            title: {
              en: "Health supplement dossier omits registration_type (must declare product_registration)",
              vi: "Hồ sơ Thực phẩm bảo vệ sức khỏe thiếu registration_type (bắt buộc khai báo product_registration theo NĐ 15/2018/NĐ-CP)",
            },
            riskSummary: {
              en: "Health supplements cannot use food self-declaration; omitting registration_type prevents verifying a MOH/VFA Product Registration Certificate (fail-closed).",
              vi: "Thực phẩm bảo vệ sức khỏe không được tự công bố; bỏ trống registration_type khiến không thể xác minh Giấy tiếp nhận đăng ký bản công bố (fail-closed).",
            },
            remediation: {
              en: 'Set registration_type to "product_registration" once verified against MOH/VFA.',
              vi: 'Bổ sung registration_type là "product_registration" sau khi đối chiếu Giấy tiếp nhận tại Cục ATTP.',
            },
            statutoryRefs: ["15/2018/NĐ-CP"],
          });
        } else if (!ALLOWED_REGISTRATION_TYPES.health_supplement.has(product.registration_type)) {
          const isSelfDecl = product.registration_type === "self_declaration";
          addFinding({
            source: "dossier_rule",
            ruleId: isSelfDecl
              ? "supplement-wrong-self-declaration"
              : "supplement-wrong-dossier-type",
            category: "registration_gate",
            severity: "critical",
            excerpt: `registration_type=${product.registration_type} (${product.registration_number})`,
            title: isSelfDecl
              ? {
                  en: "Health supplement unlawfully uses ordinary food self-declaration (Tự công bố)",
                  vi: "Thực phẩm bảo vệ sức khỏe sử dụng sai hồ sơ Tự công bố (bắt buộc Đăng ký bản công bố theo NĐ 15/2018/NĐ-CP)",
                }
              : {
                  en: `Invalid dossier type "${product.registration_type}" for health supplement (must be product_registration)`,
                  vi: `Loại hồ sơ "${product.registration_type}" không hợp lệ cho Thực phẩm bảo vệ sức khỏe (bắt buộc product_registration theo NĐ 15/2018/NĐ-CP)`,
                },
            riskSummary: {
              en: "Under Decree 15/2018/NĐ-CP Art. 6(1), health supplements strictly require formal MOH/VFA Product Registration Certificates (product_registration).",
              vi: "Theo Khoản 1 Điều 6 Nghị định 15/2018/NĐ-CP, thực phẩm bảo vệ sức khỏe bắt buộc có Giấy tiếp nhận đăng ký bản công bố sản phẩm (product_registration).",
            },
            remediation: {
              en: "Replace with a valid MOH/VFA Giấy tiếp nhận đăng ký bản công bố sản phẩm.",
              vi: "Thực hiện thủ tục cấp Giấy tiếp nhận đăng ký bản công bố sản phẩm tại Cục ATTP.",
            },
            statutoryRefs: ["15/2018/NĐ-CP"],
          });
        }

        if (product.has_advertising && !product.ad_confirmation_number) {
          addFinding({
            source: "dossier_rule",
            ruleId: "advertising-missing-confirmation",
            category: "advertising_gate",
            severity: "high",
            excerpt: product.product_name || product.product_id,
            title: {
              en: "Health supplement advertising missing Giấy xác nhận nội dung quảng cáo",
              vi: "Quảng cáo Thực phẩm bảo vệ sức khỏe thiếu Giấy xác nhận nội dung quảng cáo (NĐ 15/2018/NĐ-CP Điều 26–27)",
            },
            riskSummary: {
              en: "Decree 15/2018/NĐ-CP Art. 26–27 requires pre-publication Advertising Content Confirmation from MOH/VFA for all health supplement advertisements.",
              vi: "Điều 26–27 Nghị định 15/2018/NĐ-CP bắt buộc có Giấy xác nhận nội dung quảng cáo trước khi quảng cáo thực phẩm bảo vệ sức khỏe.",
            },
            remediation: {
              en: "Apply for Giấy xác nhận nội dung quảng cáo via DVCQG / VFA prior to launching campaigns.",
              vi: "Đăng ký cấp Giấy xác nhận nội dung quảng cáo tại Cục ATTP trước khi phát hành quảng cáo.",
            },
            statutoryRefs: ["15/2018/NĐ-CP", "16/2012/QH13"],
          });
        }

        // Mandatory health supplement disclaimer check whenever copy exists or product is advertised
        if (product.has_advertising || product.label_or_ad_copy.length > 0) {
          if (!checkMandatorySupplementDisclaimer(product.label_or_ad_copy)) {
            addFinding({
              source: "dossier_rule",
              ruleId: "supplement-missing-mandatory-disclaimer",
              category: "mandatory_disclaimer",
              severity: "critical",
              excerpt: product.label_or_ad_copy.slice(0, 200) || "(missing label/ad copy)",
              title: {
                en: `Health supplement copy/label missing mandatory disclaimer: "${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}"`,
                vi: `Nhãn/quảng cáo Thực phẩm bảo vệ sức khỏe thiếu khuyến cáo bắt buộc: "${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}"`,
              },
              riskSummary: {
                en: `Decree 15/2018/NĐ-CP Art. 27(2) mandates the exact warning "${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}" on health supplement labels and advertisements.`,
                vi: `Khoản 2 Điều 27 Nghị định 15/2018/NĐ-CP bắt buộc ghi rõ khuyến cáo "${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}" trên nhãn và nội dung quảng cáo.`,
              },
              remediation: {
                en: `Add verbatim warning: "${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}".`,
                vi: `Bổ sung nguyên văn khuyến cáo: "${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}".`,
              },
              statutoryRefs: ["15/2018/NĐ-CP", "16/2012/QH13"],
            });
          }
        }
      } else if (product.category === "ordinary_food") {
        if (!product.registration_number) {
          addFinding({
            source: "dossier_rule",
            ruleId: "ordinary-food-missing-self-declaration",
            category: "registration_gate",
            severity: "high",
            excerpt: product.product_name || product.product_id,
            title: {
              en: "Ordinary prepackaged food missing Self-Declaration (Tự công bố sản phẩm)",
              vi: "Thực phẩm thường bao gói sẵn thiếu hồ sơ Tự công bố sản phẩm (NĐ 15/2018/NĐ-CP Điều 4–5)",
            },
            riskSummary: {
              en: "Prepackaged ordinary foods require a filed Self-Declaration (Tự công bố sản phẩm) under Decree 15/2018/NĐ-CP Art. 4–5.",
              vi: "Thực phẩm đã qua chế biến bao gói sẵn phải thực hiện Tự công bố sản phẩm theo Điều 4–5 Nghị định 15/2018/NĐ-CP.",
            },
            remediation: {
              en: "Publish and submit a Self-Declaration dossier (Form 01, Decree 15/2018/NĐ-CP) to the provincial food safety authority.",
              vi: "Công bố và nộp Bản tự công bố sản phẩm (Mẫu số 01, NĐ 15/2018/NĐ-CP) tới cơ quan quản lý an toàn thực phẩm địa phương.",
            },
            statutoryRefs: ["15/2018/NĐ-CP"],
          });
        } else if (!product.registration_type) {
          addFinding({
            source: "dossier_rule",
            ruleId: "registration-type-missing",
            category: "registration_gate",
            severity: "medium",
            excerpt: `ordinary_food registration_number=${product.registration_number} (registration_type omitted)`,
            title: {
              en: "Ordinary food dossier omits registration_type (expected self_declaration)",
              vi: "Hồ sơ thực phẩm thường thiếu registration_type (yêu cầu self_declaration theo NĐ 15/2018/NĐ-CP)",
            },
            riskSummary: {
              en: "Explicit registration_type is required to confirm a Self-Declaration (Tự công bố sản phẩm).",
              vi: "Cần khai báo rõ registration_type để xác nhận hồ sơ Tự công bố sản phẩm.",
            },
            remediation: {
              en: 'Set registration_type to "self_declaration".',
              vi: 'Bổ sung registration_type là "self_declaration".',
            },
            statutoryRefs: ["15/2018/NĐ-CP"],
          });
        } else if (!ALLOWED_REGISTRATION_TYPES.ordinary_food.has(product.registration_type)) {
          addFinding({
            source: "dossier_rule",
            ruleId: "ordinary-food-wrong-dossier-type",
            category: "registration_gate",
            severity: "critical",
            excerpt: `registration_type=${product.registration_type}`,
            title: {
              en: `Invalid dossier type "${product.registration_type}" for ordinary food (expected self_declaration)`,
              vi: `Loại hồ sơ "${product.registration_type}" không hợp lệ cho thực phẩm thường (yêu cầu self_declaration theo NĐ 15/2018/NĐ-CP)`,
            },
            riskSummary: {
              en: "Ordinary prepackaged foods must be filed under Self-Declaration (self_declaration) per Decree 15/2018/NĐ-CP Art. 4–5.",
              vi: "Thực phẩm thường bao gói sẵn phải sử dụng hồ sơ Tự công bố sản phẩm (self_declaration) theo Điều 4–5 NĐ 15/2018/NĐ-CP.",
            },
            remediation: {
              en: "File a valid Self-Declaration (self_declaration) dossier.",
              vi: "Nộp hồ sơ Tự công bố sản phẩm (self_declaration) hợp lệ.",
            },
            statutoryRefs: ["15/2018/NĐ-CP"],
          });
        }
      } else if (product.category === "medical_device") {
        if (!product.device_class || !MEDICAL_DEVICE_CLASSES.includes(product.device_class)) {
          addFinding({
            source: "dossier_rule",
            ruleId: "medical-device-missing-class",
            category: "registration_gate",
            severity: "critical",
            excerpt: `device_class=${product.raw_device_class ?? "(missing)"}`,
            title: {
              en: "Medical device missing valid risk classification (Class A, B, C, or D)",
              vi: "Trang thiết bị y tế thiếu phân loại mức độ rủi ro hợp lệ (Loại A, B, C hoặc D theo NĐ 98/2021/NĐ-CP)",
            },
            riskSummary: {
              en: "Decree 98/2021/NĐ-CP Art. 4–5 & 22 requires risk classification (Class A/B vs C/D) to determine whether Standards Declaration or Circulation Registration applies.",
              vi: "Nghị định 98/2021/NĐ-CP yêu cầu phân loại TTBYT (Loại A/B so với Loại C/D) làm căn cứ áp dụng công bố tiêu chuẩn hay đăng ký lưu hành.",
            },
            remediation: {
              en: "Classify the medical device (A, B, C, or D) per Decree 98/2021/NĐ-CP amended by Decree 07/2023/NĐ-CP.",
              vi: "Thực hiện phân loại trang thiết bị y tế (A, B, C hoặc D) theo NĐ 98/2021/NĐ-CP (sửa đổi bởi NĐ 07/2023/NĐ-CP).",
            },
            statutoryRefs: ["98/2021/NĐ-CP", "07/2023/NĐ-CP"],
          });
        } else if (product.device_class === "A" || product.device_class === "B") {
          if (!product.registration_number) {
            addFinding({
              source: "dossier_rule",
              ruleId: "medical-device-ab-missing-standards-declaration",
              category: "registration_gate",
              severity: "critical",
              excerpt: `Class ${product.device_class}: ${product.product_name || product.product_id}`,
              title: {
                en: `Medical Device Class ${product.device_class} missing Declaration of Applicable Standards (Số công bố tiêu chuẩn áp dụng)`,
                vi: `TTBYT Loại ${product.device_class} thiếu Số công bố tiêu chuẩn áp dụng (NĐ 98/2021/NĐ-CP Điều 22–23)`,
              },
              riskSummary: {
                en: `Class ${product.device_class} medical devices require a Declaration of Applicable Standards submitted to the provincial Department of Health under Decree 98/2021/NĐ-CP Art. 22–23.`,
                vi: `TTBYT Loại ${product.device_class} phải có Số công bố tiêu chuẩn áp dụng tại Sở Y tế theo Điều 22–23 Nghị định 98/2021/NĐ-CP.`,
              },
              remediation: {
                en: "File Declaration of Applicable Standards on the MOH Medical Device Portal (dmec.moh.gov.vn) / DVCQG.",
                vi: "Nộp hồ sơ công bố tiêu chuẩn áp dụng TTBYT loại A/B trên cổng trực tuyến của Bộ Y tế / DVCQG.",
              },
              statutoryRefs: ["98/2021/NĐ-CP", "07/2023/NĐ-CP"],
            });
          } else if (!product.registration_type) {
            addFinding({
              source: "dossier_rule",
              ruleId: "registration-type-missing",
              category: "registration_gate",
              severity: "medium",
              excerpt: `Class ${product.device_class} registration_number=${product.registration_number} (registration_type omitted)`,
              title: {
                en: `Medical Device Class ${product.device_class} omits registration_type (expected applicable_standards_declaration)`,
                vi: `TTBYT Loại ${product.device_class} thiếu registration_type (yêu cầu applicable_standards_declaration)`,
              },
              riskSummary: {
                en: `Explicit registration_type is required to verify Class ${product.device_class} Standards Declaration under Decree 98/2021/NĐ-CP.`,
                vi: `Cần khai báo registration_type để xác nhận Công bố tiêu chuẩn áp dụng cho TTBYT loại ${product.device_class}.`,
              },
              remediation: {
                en: 'Set registration_type to "applicable_standards_declaration".',
                vi: 'Bổ sung registration_type là "applicable_standards_declaration".',
              },
              statutoryRefs: ["98/2021/NĐ-CP", "07/2023/NĐ-CP"],
            });
          } else if (!ALLOWED_REGISTRATION_TYPES.medical_device_ab.has(product.registration_type)) {
            addFinding({
              source: "dossier_rule",
              ruleId: "medical-device-ab-wrong-dossier-type",
              category: "registration_gate",
              severity: "critical",
              excerpt: `Class ${product.device_class} with registration_type=${product.registration_type}`,
              title: {
                en: `Medical Device Class ${product.device_class} invalid dossier type "${product.registration_type}" (expected applicable_standards_declaration)`,
                vi: `TTBYT Loại ${product.device_class} dùng sai loại hồ sơ "${product.registration_type}" (yêu cầu applicable_standards_declaration)`,
              },
              riskSummary: {
                en: `Class ${product.device_class} devices must use Declaration of Applicable Standards (applicable_standards_declaration) under Decree 98/2021/NĐ-CP Art. 22–23.`,
                vi: `TTBYT Loại ${product.device_class} phải sử dụng Công bố tiêu chuẩn áp dụng (applicable_standards_declaration) theo NĐ 98/2021/NĐ-CP.`,
              },
              remediation: {
                en: "Submit a valid applicable_standards_declaration dossier to the Department of Health.",
                vi: "Nộp hồ sơ Công bố tiêu chuẩn áp dụng hợp lệ tại Sở Y tế.",
              },
              statutoryRefs: ["98/2021/NĐ-CP", "07/2023/NĐ-CP"],
            });
          }
        } else {
          // Class C / D
          if (!product.registration_number) {
            addFinding({
              source: "dossier_rule",
              ruleId: "medical-device-cd-missing-circulation-number",
              category: "registration_gate",
              severity: "critical",
              excerpt: `Class ${product.device_class}: ${product.product_name || product.product_id}`,
              title: {
                en: `Medical Device Class ${product.device_class} missing MOH Circulation Registration Number (Số đăng ký lưu hành)`,
                vi: `TTBYT Loại ${product.device_class} thiếu Số đăng ký lưu hành của Bộ Y tế (NĐ 98/2021/NĐ-CP & NĐ 07/2023/NĐ-CP)`,
              },
              riskSummary: {
                en: `High-risk Class ${product.device_class} medical devices require MOH Circulation Registration (Số đăng ký lưu hành) under Decree 98/2021/NĐ-CP Art. 22 & 24 (amended by Decree 07/2023/NĐ-CP).`,
                vi: `TTBYT rủi ro cao Loại ${product.device_class} bắt buộc có Số đăng ký lưu hành do Bộ Y tế cấp theo NĐ 98/2021/NĐ-CP và NĐ 07/2023/NĐ-CP.`,
              },
              remediation: {
                en: "Obtain MOH Circulation Registration Number (or verify valid transitional license extension under Decree 07/2023/NĐ-CP) before import/sale.",
                vi: "Xin cấp Số đăng ký lưu hành TTBYT loại C/D tại Bộ Y tế (hoặc xác minh gia hạn chuyển tiếp hợp lệ theo NĐ 07/2023/NĐ-CP).",
              },
              statutoryRefs: ["98/2021/NĐ-CP", "07/2023/NĐ-CP"],
            });
          } else if (!product.registration_type) {
            addFinding({
              source: "dossier_rule",
              ruleId: "registration-type-missing",
              category: "registration_gate",
              severity: "high",
              excerpt: `Class ${product.device_class} registration_number=${product.registration_number} (registration_type omitted)`,
              title: {
                en: `Medical Device Class ${product.device_class} omits registration_type (must declare circulation_registration)`,
                vi: `TTBYT Loại ${product.device_class} thiếu registration_type (bắt buộc khai báo circulation_registration theo NĐ 98/2021/NĐ-CP)`,
              },
              riskSummary: {
                en: `High-risk Class ${product.device_class} devices cannot use standards declaration; omitting registration_type prevents verifying a MOH Circulation Registration Number (fail-closed).`,
                vi: `TTBYT rủi ro cao Loại ${product.device_class} không được dùng công bố tiêu chuẩn áp dụng; thiếu registration_type không thể xác minh Số đăng ký lưu hành (fail-closed).`,
              },
              remediation: {
                en: 'Set registration_type to "circulation_registration" after confirming MOH circulation number.',
                vi: 'Bổ sung registration_type là "circulation_registration" sau khi xác nhận Số đăng ký lưu hành Bộ Y tế.',
              },
              statutoryRefs: ["98/2021/NĐ-CP", "07/2023/NĐ-CP"],
            });
          } else if (!ALLOWED_REGISTRATION_TYPES.medical_device_cd.has(product.registration_type)) {
            addFinding({
              source: "dossier_rule",
              ruleId: "medical-device-cd-wrong-dossier-type",
              category: "registration_gate",
              severity: "critical",
              excerpt: `Class ${product.device_class} with registration_type=${product.registration_type}`,
              title: {
                en: `Medical Device Class ${product.device_class} cannot use "${product.registration_type}" — MOH Circulation Registration required`,
                vi: `TTBYT Loại ${product.device_class} không được dùng "${product.registration_type}" — bắt buộc có Số đăng ký lưu hành`,
              },
              riskSummary: {
                en: "Class C/D devices strictly require MOH Circulation Registration (circulation_registration) under Decree 98/2021/NĐ-CP.",
                vi: "TTBYT loại C/D bắt buộc đăng ký lưu hành (circulation_registration) tại Bộ Y tế theo NĐ 98/2021/NĐ-CP.",
              },
              remediation: {
                en: "Submit a Class C/D Circulation Registration dossier (CSDT) to MOH.",
                vi: "Nộp hồ sơ đăng ký lưu hành TTBYT loại C/D (hồ sơ CSDT) tại Bộ Y tế.",
              },
              statutoryRefs: ["98/2021/NĐ-CP", "07/2023/NĐ-CP"],
            });
          }
        }

        if (product.has_advertising && !product.ad_confirmation_number) {
          addFinding({
            source: "dossier_rule",
            ruleId: "medical-device-advertising-disclosure-missing",
            category: "advertising_gate",
            severity: "medium",
            excerpt: product.product_name || product.product_id,
            title: {
              en: "Medical device advertising missing MOH Portal disclosure / confirmation reference (Decree 98/2021/NĐ-CP Art. 62)",
              vi: "Quảng cáo trang thiết bị y tế thiếu số công khai / xác nhận nội dung quảng cáo trên Cổng TTBYT (NĐ 98/2021/NĐ-CP Điều 62)",
            },
            riskSummary: {
              en: "Decree 98/2021/NĐ-CP Art. 62 (amended by 07/2023/NĐ-CP) and Advertising Law 16/2012/QH13 require prior public disclosure of medical device advertising content on the MOH portal before publication.",
              vi: "Điều 62 Nghị định 98/2021/NĐ-CP (sửa đổi bởi NĐ 07/2023/NĐ-CP) và Luật Quảng cáo 16/2012/QH13 yêu cầu công khai nội dung quảng cáo TTBYT trên Cổng thông tin điện tử Bộ Y tế trước khi thực hiện.",
            },
            remediation: {
              en: "Publish advertising disclosure on dmec.moh.gov.vn and record the reference in ad_confirmation_number.",
              vi: "Công khai nội dung quảng cáo trên Cổng TTBYT (dmec.moh.gov.vn) và ghi nhận mã hồ sơ vào ad_confirmation_number.",
            },
            statutoryRefs: ["98/2021/NĐ-CP", "07/2023/NĐ-CP", "16/2012/QH13"],
          });
        }
      } else if (product.category === "pharmacy") {
        if (!product.registration_number) {
          addFinding({
            source: "dossier_rule",
            ruleId: "pharmacy-missing-circulation-registration",
            category: "registration_gate",
            severity: "critical",
            excerpt: product.product_name || product.product_id,
            title: {
              en: "Pharmaceutical product missing MOH/DAV Drug Circulation Registration Number",
              vi: "Dược phẩm thiếu Giấy đăng ký lưu hành thuốc tại Việt Nam (Luật Dược 105/2016/QH13 & 44/2024/QH15)",
            },
            riskSummary: {
              en: "Drugs must hold a valid Drug Circulation Registration Certificate (Giấy đăng ký lưu hành thuốc) under Pharmacy Law 105/2016/QH13 (amended by Law 44/2024/QH15).",
              vi: "Thuốc lưu hành tại Việt Nam bắt buộc phải có Giấy đăng ký lưu hành theo Luật Dược 105/2016/QH13 (sửa đổi bởi Luật 44/2024/QH15).",
            },
            remediation: {
              en: "Obtain valid Drug Circulation Registration from MOH / Drug Administration of Vietnam (DAV).",
              vi: "Xin cấp Giấy đăng ký lưu hành thuốc tại Cục Quản lý Dược (Bộ Y tế).",
            },
            statutoryRefs: ["105/2016/QH13", "44/2024/QH15"],
          });
        } else if (!product.registration_type) {
          addFinding({
            source: "dossier_rule",
            ruleId: "registration-type-missing",
            category: "registration_gate",
            severity: "medium",
            excerpt: `pharmacy registration_number=${product.registration_number} (registration_type omitted)`,
            title: {
              en: "Pharmaceutical dossier omits registration_type (expected drug_circulation_registration)",
              vi: "Hồ sơ dược phẩm thiếu registration_type (yêu cầu drug_circulation_registration)",
            },
            riskSummary: {
              en: "Explicit registration_type is required to confirm a MOH/DAV Drug Circulation Registration Certificate.",
              vi: "Cần khai báo rõ registration_type để xác nhận Giấy đăng ký lưu hành thuốc.",
            },
            remediation: {
              en: 'Set registration_type to "drug_circulation_registration".',
              vi: 'Bổ sung registration_type là "drug_circulation_registration".',
            },
            statutoryRefs: ["105/2016/QH13", "44/2024/QH15"],
          });
        } else if (!ALLOWED_REGISTRATION_TYPES.pharmacy.has(product.registration_type)) {
          addFinding({
            source: "dossier_rule",
            ruleId: "pharmacy-wrong-dossier-type",
            category: "registration_gate",
            severity: "critical",
            excerpt: `registration_type=${product.registration_type}`,
            title: {
              en: `Invalid dossier type "${product.registration_type}" for pharmaceutical product (expected drug_circulation_registration)`,
              vi: `Loại hồ sơ "${product.registration_type}" không hợp lệ cho dược phẩm (bắt buộc drug_circulation_registration)`,
            },
            riskSummary: {
              en: "Pharmaceuticals strictly require MOH/DAV Drug Circulation Registration (drug_circulation_registration) under Pharmacy Law 105/2016/QH13 & 44/2024/QH15.",
              vi: "Dược phẩm bắt buộc sử dụng Giấy đăng ký lưu hành thuốc (drug_circulation_registration) theo Luật Dược 105/2016/QH13 & 44/2024/QH15.",
            },
            remediation: {
              en: "Provide a valid MOH/DAV drug_circulation_registration certificate.",
              vi: "Cung cấp Giấy đăng ký lưu hành thuốc (drug_circulation_registration) do Cục Quản lý Dược cấp.",
            },
            statutoryRefs: ["105/2016/QH13", "44/2024/QH15"],
          });
        }

        if (product.pharmacy_ecommerce && product.prescription_drug === null) {
          addFinding({
            source: "dossier_rule",
            ruleId: "pharmacy-prescription-status-unknown",
            category: "pharmacy_ecommerce_gate",
            severity: "high",
            excerpt: `${product.product_id}: pharmacy_ecommerce=true, prescription_drug=(omitted)`,
            title: {
              en: "Online pharmacy product omits prescription_drug status (Rx vs OTC unknown — fail-closed)",
              vi: "Thuốc kinh doanh trực tuyến bỏ trống trạng thái thuốc kê đơn prescription_drug (fail-closed theo Luật 44/2024/QH15)",
            },
            riskSummary: {
              en: "Pharmacy Law 44/2024/QH15 treats online retail of prescription (Rx) and non-prescription (OTC) drugs differently; omitting prescription_drug cannot default to OTC.",
              vi: "Luật Dược sửa đổi 44/2024/QH15 áp dụng chế độ quản lý khác nhau giữa thuốc kê đơn và không kê đơn khi bán trực tuyến; không được mặc định là OTC.",
            },
            remediation: {
              en: "Explicitly set prescription_drug to true (Rx) or false (OTC) verified against MOH/DAV registration.",
              vi: "Khai báo rõ prescription_drug là true (thuốc kê đơn) hoặc false (không kê đơn) theo Giấy đăng ký lưu hành.",
            },
            statutoryRefs: ["44/2024/QH15", "105/2016/QH13"],
          });
        } else if (product.pharmacy_ecommerce && product.prescription_drug === true) {
          if (rowAsOfDate >= PHARMACY_LAW_44_2024_EFFECTIVE_DATE) {
            addFinding({
              source: "dossier_rule",
              ruleId: "pharmacy-44-2024-ecommerce-prescription-restricted",
              category: "pharmacy_ecommerce_gate",
              severity: "critical",
              excerpt: `${product.product_id}: pharmacy_ecommerce=true, prescription_drug=true (as_of=${rowAsOfDate})`,
              title: {
                en: "Retail e-commerce of prescription drug restricted under Pharmacy Law 44/2024/QH15 (effective 2025-07-01)",
                vi: "Bán lẻ trực tuyến thuốc kê đơn bị hạn chế theo Luật Dược sửa đổi 44/2024/QH15 (hiệu lực 01/07/2025)",
              },
              riskSummary: {
                en: "Effective 2025-07-01, Law 44/2024/QH15 restricts e-commerce retail of prescription drugs (except specific MOH-authorized epidemic/medical isolation exemptions) and mandates online pharmacist consultation & licensing.",
                vi: "Từ 01/07/2025, Luật 44/2024/QH15 hạn chế bán lẻ trực tuyến thuốc kê đơn (trừ trường hợp cách ly y tế/dịch bệnh nhóm A theo quy định Bộ Y tế) và yêu cầu tư vấn dược sĩ trực tuyến.",
              },
              remediation: {
                en: "Block prescription-drug online checkout or restrict strictly to MOH-compliant epidemic exemption workflows under Law 44/2024/QH15.",
                vi: "Chặn đặt mua trực tuyến thuốc kê đơn hoặc chỉ áp dụng đúng quy trình miễn trừ cách ly y tế theo Luật 44/2024/QH15.",
              },
              statutoryRefs: ["44/2024/QH15", "105/2016/QH13"],
            });
          } else {
            addFinding({
              source: "dossier_rule",
              ruleId: "pharmacy-44-2024-transition-advisory",
              category: "pharmacy_ecommerce_gate",
              severity: "medium",
              excerpt: `${product.product_id}: pre-cutover as_of=${rowAsOfDate}`,
              title: {
                en: "Upcoming Pharmacy Law 44/2024/QH15 e-commerce restriction effective 2025-07-01",
                vi: "Cảnh báo chuyển tiếp: Luật Dược sửa đổi 44/2024/QH15 có hiệu lực từ 01/07/2025 về bán thuốc trực tuyến",
              },
              riskSummary: {
                en: `As of ${rowAsOfDate}, Law 44/2024/QH15 takes effect on 2025-07-01 and restricts online retail of prescription drugs.`,
                vi: `Tại ngày ${rowAsOfDate}, Luật 44/2024/QH15 sẽ có hiệu lực từ 01/07/2025 và siết chặt bán lẻ trực tuyến thuốc kê đơn.`,
              },
              remediation: {
                en: "Prepare e-commerce catalog controls to disable prescription-drug online sales before 2025-07-01.",
                vi: "Chuẩn bị cơ chế kiểm soát danh mục thương mại điện tử để ngừng bán trực tuyến thuốc kê đơn trước ngày 01/07/2025.",
              },
              statutoryRefs: ["44/2024/QH15", "105/2016/QH13"],
            });
          }
        } else if (
          product.pharmacy_ecommerce &&
          rowAsOfDate >= PHARMACY_LAW_44_2024_EFFECTIVE_DATE
        ) {
          addFinding({
            source: "dossier_rule",
            ruleId: "pharmacy-44-2024-ecommerce-otc-notice",
            category: "pharmacy_ecommerce_gate",
            severity: "low",
            excerpt: `${product.product_id}: OTC pharmacy e-commerce (as_of=${rowAsOfDate})`,
            title: {
              en: "OTC pharmacy e-commerce requires pharmacist consultation & MOH/DOH notification under Law 44/2024/QH15",
              vi: "Kinh doanh thuốc không kê đơn trực tuyến phải có tư vấn dược sĩ và thông báo cơ quan y tế theo Luật 44/2024/QH15",
            },
            riskSummary: {
              en: "Law 44/2024/QH15 permits online OTC drug sales only by licensed pharmacy establishments meeting e-commerce platform, remote pharmacist consultation, and authority notification duties.",
              vi: "Luật 44/2024/QH15 chỉ cho phép cơ sở có Giấy chứng nhận đủ điều kiện kinh doanh dược bán thuốc không kê đơn trực tuyến khi đáp ứng tư vấn dược sĩ và thông báo cơ quan quản lý.",
            },
            remediation: {
              en: "Verify pharmacy e-commerce notification on DVCQG/DOH and log remote pharmacist consultation.",
              vi: "Xác minh thông báo bán thuốc trực tuyến tại Sở Y tế/DVCQG và lưu nhật ký tư vấn của dược sĩ.",
            },
            statutoryRefs: ["44/2024/QH15", "105/2016/QH13"],
          });
        }

        if (product.has_advertising) {
          if (product.prescription_drug === true) {
            addFinding({
              source: "dossier_rule",
              ruleId: "pharmacy-prescription-advertising-prohibited",
              category: "advertising_gate",
              severity: "critical",
              excerpt: `${product.product_id}: has_advertising=true, prescription_drug=true`,
              title: {
                en: "Advertising prescription drugs to the public is strictly prohibited (Advertising Law 16/2012/QH13 Art. 7)",
                vi: "Nghiêm cấm quảng cáo thuốc kê đơn tới công chúng (Điều 7 Luật Quảng cáo 16/2012/QH13 & Luật Dược 105/2016/QH13)",
              },
              riskSummary: {
                en: "Advertising Law 16/2012/QH13 Art. 7(5) and Pharmacy Law 105/2016/QH13 strictly prohibit public advertising of prescription drugs (Rx).",
                vi: "Khoản 5 Điều 7 Luật Quảng cáo 16/2012/QH13 và Luật Dược 105/2016/QH13 nghiêm cấm quảng cáo thuốc kê đơn ra công chúng.",
              },
              remediation: {
                en: "Immediately halt public advertising for this prescription drug; restrict scientific information solely to licensed healthcare practitioners per MOH rules.",
                vi: "Ngừng ngay quảng cáo công khai đối với thuốc kê đơn; chỉ được cung cấp thông tin thuốc chuyên môn cho người hành nghề y, dược theo quy định Bộ Y tế.",
              },
              statutoryRefs: ["16/2012/QH13", "105/2016/QH13", "44/2024/QH15"],
            });
          } else if (product.prescription_drug === null) {
            addFinding({
              source: "dossier_rule",
              ruleId: "pharmacy-advertising-prescription-status-unknown",
              category: "advertising_gate",
              severity: "high",
              excerpt: `${product.product_id}: has_advertising=true, prescription_drug=(omitted)`,
              title: {
                en: "Advertised drug omits prescription_drug status (cannot confirm OTC eligibility — fail-closed)",
                vi: "Thuốc có quảng cáo nhưng bỏ trống trạng thái kê đơn prescription_drug (fail-closed theo Luật Quảng cáo 16/2012/QH13)",
              },
              riskSummary: {
                en: "Prescription drugs cannot be advertised publicly; omitting prescription_drug prevents confirming OTC advertising eligibility.",
                vi: "Thuốc kê đơn bị cấm quảng cáo; bỏ trống prescription_drug khiến không thể xác minh điều kiện quảng cáo thuốc không kê đơn.",
              },
              remediation: {
                en: "Set prescription_drug explicitly to true or false and obtain DAV Advertising Content Confirmation for OTC drugs.",
                vi: "Khai báo rõ prescription_drug là true/false và xin Giấy xác nhận nội dung quảng cáo tại Cục Quản lý Dược đối với thuốc OTC.",
              },
              statutoryRefs: ["16/2012/QH13", "105/2016/QH13", "44/2024/QH15"],
            });
          } else if (!product.ad_confirmation_number) {
            addFinding({
              source: "dossier_rule",
              ruleId: "advertising-missing-confirmation",
              category: "advertising_gate",
              severity: "high",
              excerpt: product.product_name || product.product_id,
              title: {
                en: "OTC drug advertising missing MOH/DAV Advertising Content Confirmation (Giấy xác nhận nội dung quảng cáo thuốc)",
                vi: "Quảng cáo thuốc không kê đơn thiếu Giấy xác nhận nội dung quảng cáo thuốc của Cục Quản lý Dược",
              },
              riskSummary: {
                en: "Advertising OTC drugs requires prior Advertising Content Confirmation under Pharmacy Law 105/2016/QH13 Art. 79, Advertising Law 16/2012/QH13, and Circular 09/2015/TT-BYT.",
                vi: "Quảng cáo thuốc không kê đơn bắt buộc có Giấy xác nhận nội dung quảng cáo thuốc trước khi phát hành theo Luật Dược 105/2016/QH13 và Luật Quảng cáo 16/2012/QH13.",
              },
              remediation: {
                en: "Obtain Giấy xác nhận nội dung quảng cáo thuốc from MOH/DAV before publishing ads.",
                vi: "Xin cấp Giấy xác nhận nội dung quảng cáo thuốc tại Cục Quản lý Dược (Bộ Y tế) trước khi phát hành.",
              },
              statutoryRefs: ["105/2016/QH13", "16/2012/QH13", "09/2015/TT-BYT"],
            });
          }
        }
      }

      // 3. Registration expiry check against point-in-time as_of_date
      if (product.registration_expiry_date) {
        const expIso = normalizeIsoDate(product.registration_expiry_date);
        if (!expIso) {
          addFinding({
            source: "dossier_rule",
            ruleId: "invalid-expiry-date",
            category: "registration_gate",
            severity: "high",
            excerpt: `registration_expiry_date=${product.registration_expiry_date}`,
            title: {
              en: `Malformed registration expiry date "${product.registration_expiry_date}"`,
              vi: `Ngày hết hạn hồ sơ không hợp lệ: "${product.registration_expiry_date}"`,
            },
            riskSummary: {
              en: "Cannot verify validity period of MOH registration/notification receipt.",
              vi: "Không thể xác minh hiệu lực thời hạn của Phiếu công bố / Giấy đăng ký lưu hành.",
            },
            remediation: {
              en: "Provide registration_expiry_date in ISO YYYY-MM-DD format.",
              vi: "Cung cấp ngày hết hạn theo chuẩn ISO YYYY-MM-DD.",
            },
            statutoryRefs: [],
          });
        } else if (rowAsOfDate > expIso) {
          addFinding({
            source: "dossier_rule",
            ruleId: "registration-expired",
            category: "registration_gate",
            severity: "critical",
            excerpt: `expired=${expIso} < as_of=${rowAsOfDate}`,
            title: {
              en: `MOH registration/notification expired on ${expIso} (as_of=${rowAsOfDate})`,
              vi: `Giấy đăng ký / Phiếu công bố đã hết hiệu lực từ ${expIso} (tại ngày ${rowAsOfDate})`,
            },
            riskSummary: {
              en: `Registration ${product.registration_number || "(unset)"} expired before ${rowAsOfDate}; continued circulation violates MOH regulations.`,
              vi: `Hồ sơ ${product.registration_number || "(chưa rõ)"} đã quá hạn hiệu lực tại ${rowAsOfDate}; tiếp tục lưu hành vi phạm quy định Bộ Y tế.`,
            },
            remediation: {
              en: "Renew the registration/notification receipt via DVCQG / MOH before importing or selling.",
              vi: "Gia hạn hoặc công bố lại hồ sơ trên DVCQG / Bộ Y tế trước khi nhập khẩu hoặc phân phối.",
            },
            statutoryRefs: ["06/2011/TT-BYT", "98/2021/NĐ-CP", "105/2016/QH13"],
          });
        } else {
          const daysLeft = daysBetweenIsoDates(rowAsOfDate, expIso);
          if (daysLeft <= EXPIRY_SOON_DAYS) {
            addFinding({
              source: "dossier_rule",
              ruleId: "registration-expiring-soon",
              category: "registration_gate",
              severity: "medium",
              excerpt: `expires=${expIso} (${daysLeft}d remaining)`,
              title: {
                en: `MOH registration expires in ${daysLeft} days (${expIso})`,
                vi: `Hồ sơ công bố/đăng ký sắp hết hạn sau ${daysLeft} ngày (${expIso})`,
              },
              riskSummary: {
                en: "Renewal review cycles at MOH/DOH can exceed 30–60 days.",
                vi: "Thời gian thẩm định gia hạn tại Bộ Y tế / Sở Y tế thường kéo dài 30–60 ngày.",
              },
              remediation: {
                en: "Initiate renewal dossier filing immediately.",
                vi: "Khởi tạo hồ sơ gia hạn ngay để tránh gián đoạn lưu hành.",
              },
              statutoryRefs: [],
            });
          }
        }
      }

      // 3b. Flag unknown advertising status when copy is supplied without has_advertising or ad_confirmation_number
      if (
        product.has_advertising === null &&
        product.label_or_ad_copy.length > 0 &&
        !product.ad_confirmation_number &&
        (product.category === "cosmetics" ||
          product.category === "health_supplement" ||
          product.category === "medical_device" ||
          product.category === "pharmacy")
      ) {
        addFinding({
          source: "dossier_rule",
          ruleId: "advertising-status-unknown",
          category: "advertising_gate",
          severity: "medium",
          excerpt: `${product.product_id}: label_or_ad_copy present, has_advertising omitted`,
          title: {
            en: `Product "${product.product_id}" includes label/ad copy with has_advertising omitted`,
            vi: `Sản phẩm "${product.product_id}" có nội dung nhãn/quảng cáo nhưng bỏ trống cờ has_advertising`,
          },
          riskSummary: {
            en: "Cannot determine whether the supplied text is label-only or active advertising copy requiring MOH/DOH confirmation (XNQC).",
            vi: "Không thể xác định nội dung cung cấp chỉ là nhãn sản phẩm hay nội dung quảng cáo cần Giấy xác nhận nội dung quảng cáo (XNQC).",
          },
          remediation: {
            en: "Explicitly set has_advertising to true (with ad_confirmation_number) or false.",
            vi: "Khai báo rõ has_advertising là true (kèm ad_confirmation_number) hoặc false.",
          },
          statutoryRefs: ["15/2018/NĐ-CP", "09/2015/TT-BYT", "16/2012/QH13"],
        });
      }

      // 4. Prohibited curative/medical claims scan on product_name AND label_or_ad_copy
      if (
        product.category === "cosmetics" ||
        product.category === "health_supplement" ||
        product.category === "ordinary_food"
      ) {
        const scanTargets = [];
        if (product.product_name) {
          scanTargets.push({ fieldLabel: "product_name", text: product.product_name });
        }
        if (product.label_or_ad_copy) {
          scanTargets.push({ fieldLabel: "label_or_ad_copy", text: product.label_or_ad_copy });
        }
        for (const target of scanTargets) {
          const claimMatches = scanProhibitedClaims(target.text);
          for (const match of claimMatches) {
            addFinding({
              source: "claim_scanner",
              ruleId: "prohibited-curative-claim",
              category: "advertising_claims",
              severity: "critical",
              excerpt: `${target.fieldLabel}: ${match.excerpt}`,
              title: {
                en: `Prohibited curative/medical claim in ${target.fieldLabel} on ${product.category}: "${match.matchedPhrase}"`,
                vi: `Nội dung ${target.fieldLabel} của ${product.category} chứa tuyên bố chữa bệnh bị cấm: "${match.matchedPhrase}"`,
              },
              riskSummary: {
                en: "Decree 15/2018/NĐ-CP Art. 27, Advertising Law 16/2012/QH13 Art. 8, and Circular 06/2011/TT-BYT strictly prohibit claiming cosmetics or food/supplements cure, treat, or replace medicine.",
                vi: "Điều 27 NĐ 15/2018/NĐ-CP, Điều 8 Luật Quảng cáo 16/2012/QH13 và TT 06/2011/TT-BYT nghiêm cấm quảng cáo hoặc đặt tên mỹ phẩm/thực phẩm có tác dụng chữa bệnh, điều trị hoặc thay thế thuốc.",
              },
              remediation: {
                en: `Remove prohibited phrase "${match.matchedPhrase}" from ${target.fieldLabel} and align strictly with approved MOH dossier wording.`,
                vi: `Gỡ bỏ cụm từ bị cấm "${match.matchedPhrase}" khỏi ${target.fieldLabel} và chỉ sử dụng công dụng đúng theo hồ sơ đã công bố/xác nhận.`,
              },
              statutoryRefs: match.statutoryRefs,
            });
          }
        }
      }

      // 5. Optional HS code & FTA schedule verification
      let hsCheck = null;
      if (product.hs_code) {
        const hsRes = await this.getHsCode(product.hs_code, {
          regime: product.fta_claimed,
          asOfDate: rowAsOfDate,
          nowMs,
        });
        if (!hsRes.ok) {
          addFinding({
            source: "hs_verification",
            ruleId: "hs-code-verification-failed",
            category: "hs_fta_verification",
            severity: "high",
            excerpt: `hs_code=${product.hs_code} (${hsRes.error?.code || "ERROR"})`,
            title: {
              en: `HS code verification failed for "${product.hs_code}"`,
              vi: `Xác minh mã HS "${product.hs_code}" thất bại`,
            },
            riskSummary: {
              en: hsRes.error?.message || "HS code lookup failed (fail-closed).",
              vi: hsRes.error?.message || "Không thể tra cứu mã HS (fail-closed).",
            },
            remediation: {
              en: "Verify 8-digit Vietnam HS code via GET /v1/law/hs-codes/{code} before customs clearance.",
              vi: "Đối chiếu mã HS 8 chữ số qua GET /v1/law/hs-codes/{code} trước khi làm thủ tục hải quan.",
            },
            statutoryRefs: [],
          });
        } else if (!Array.isArray(hsRes.data?.rates)) {
          addFinding({
            source: "hs_verification",
            ruleId: "hs-code-malformed-response",
            category: "hs_fta_verification",
            severity: "high",
            excerpt: `hs_code=${product.hs_code}`,
            title: {
              en: `Malformed HS tariff schedule response for "${product.hs_code}"`,
              vi: `Phản hồi biểu thuế mã HS "${product.hs_code}" sai cấu trúc OpenAPI`,
            },
            riskSummary: {
              en: "Expected OpenAPI HsCodeDetail with rates[] array; failing closed.",
              vi: "Phản hồi thiếu mảng rates[] chuẩn OpenAPI HsCodeDetail (fail-closed).",
            },
            remediation: {
              en: "Verify HS schedule directly via GET /v1/law/hs-codes/{code}.",
              vi: "Kiểm tra lại biểu thuế trực tiếp qua GET /v1/law/hs-codes/{code}.",
            },
            statutoryRefs: [],
          });
        } else {
          const requestedRegime = product.fta_claimed
            ? normalizeHsRegime(product.fta_claimed)
            : null;
          const matchedRate = requestedRegime
            ? hsRes.data.rates.find((r) => r && r.regime === requestedRegime) ?? null
            : null;
          const requestedRatePct =
            matchedRate && typeof matchedRate.rate_pct === "number" ? matchedRate.rate_pct : null;

          if (requestedRegime && requestedRatePct === null) {
            addFinding({
              source: "hs_verification",
              ruleId: "hs-fta-regime-not-found",
              category: "hs_fta_verification",
              severity: "high",
              excerpt: `hs_code=${product.hs_code}, fta_claimed=${requestedRegime}`,
              title: {
                en: `Claimed FTA/tariff regime "${requestedRegime}" not available for HS ${hsRes.data.code_formatted || formatHsCode(product.hs_code)}`,
                vi: `Không tìm thấy thuế suất biểu thuế "${requestedRegime}" cho mã HS ${hsRes.data.code_formatted || formatHsCode(product.hs_code)}`,
              },
              riskSummary: {
                en: `DOS Legal Core HsCodeDetail.rates[] has no applicable numeric rate for regime "${requestedRegime}" on ${rowAsOfDate}.`,
                vi: `Biểu thuế HsCodeDetail.rates[] không có thuế suất áp dụng cho "${requestedRegime}" tại ngày ${rowAsOfDate}.`,
              },
              remediation: {
                en: "Verify FTA eligibility and C/O form or fall back to MFN rate.",
                vi: "Kiểm tra lại điều kiện hưởng ưu đãi FTA và mẫu C/O hoặc áp dụng thuế suất MFN.",
              },
              statutoryRefs: [],
            });
          }

          hsCheck = {
            product_id: product.product_id,
            code: hsRes.data.code || normalizeHsCode(product.hs_code),
            code_formatted: hsRes.data.code_formatted || formatHsCode(product.hs_code),
            requested_regime: requestedRegime,
            requested_rate_pct: requestedRatePct,
            co_form: matchedRate?.co_form ?? null,
          };
          hsChecks.push(hsCheck);
        }
      }

      // 6. Optional DVCQG TTHC procedure verification & legal-basis drift check
      let procCheck = null;
      if (product.procedure_code) {
        const procRes = await this.getProcedure(product.procedure_code, {
          asOfDate: rowAsOfDate,
          nowMs,
        });
        if (!procRes.ok) {
          addFinding({
            source: "dvcqg_tthc",
            ruleId: "dvcqg-procedure-verification-failed",
            category: "dvcqg_tthc",
            severity: "high",
            excerpt: `procedure_code=${product.procedure_code}`,
            title: {
              en: `DVCQG TTHC lookup failed for "${product.procedure_code}"`,
              vi: `Tra cứu Thủ tục hành chính DVCQG "${product.procedure_code}" thất bại`,
            },
            riskSummary: {
              en: procRes.error?.message || "Unable to verify DVCQG procedure code.",
              vi: procRes.error?.message || "Không thể xác minh mã TTHC trên DVCQG.",
            },
            remediation: {
              en: "Verify canonical DVCQG code via GET /v1/law/procedures/{code} or https://dichvucong.gov.vn/.",
              vi: "Kiểm tra mã TTHC chuẩn qua GET /v1/law/procedures/{code} hoặc tại https://dichvucong.gov.vn/.",
            },
            statutoryRefs: [],
          });
        } else {
          procCheck = {
            product_id: product.product_id,
            procedure_code: procRes.data.procedure_code,
            name: procRes.data.name,
            source_url: sanitizeDvcqgSourceUrl(procRes.data.source_url),
            has_drift_alert: Boolean(procRes.data.has_drift_alert),
            legal_bases: procRes.data.legal_bases || [],
          };
          procedureChecks.push(procCheck);

          if (procRes.data.has_drift_alert) {
            const drifting = (procRes.data.legal_bases || []).filter((lb) => lb.drift_alert);
            const driftDocs = drifting.map((lb) => lb.doc_number).join(", ") || "legal basis";
            addFinding({
              source: "dvcqg_tthc",
              ruleId: "dvcqg-procedure-legal-basis-drift",
              category: "dvcqg_tthc",
              severity: "high",
              excerpt: `${procRes.data.procedure_code} (${procRes.data.name}): ${driftDocs}`,
              title: {
                en: `DVCQG procedure ${procRes.data.procedure_code} has expired/drifted legal basis (${driftDocs})`,
                vi: `Thủ tục DVCQG ${procRes.data.procedure_code} có căn cứ pháp lý đã hết hiệu lực/thay đổi (${driftDocs})`,
              },
              riskSummary: {
                en:
                  drifting.map((d) => d.drift_message).filter(Boolean).join(" ") ||
                  `Procedure ${procRes.data.procedure_code} references outdated primary legislation as of ${rowAsOfDate}.`,
                vi: `Thủ tục ${procRes.data.procedure_code} (${procRes.data.name}) đang liệt kê căn cứ pháp lý đã hết hiệu lực hoặc được sửa đổi tại ngày ${rowAsOfDate}.`,
              },
              remediation: {
                en: "Confirm latest operative statute (e.g., Decree 168/2025/NĐ-CP replacing 01/2021/NĐ-CP for 2.002043) before filing.",
                vi: "Đối chiếu văn bản quy phạm pháp luật mới nhất đang có hiệu lực (ví dụ NĐ 168/2025/NĐ-CP thay thế NĐ 01/2021/NĐ-CP cho mã 2.002043) trước khi nộp hồ sơ.",
              },
              statutoryRefs: drifting.map((d) => d.doc_number).filter(Boolean),
            });
          }
        }
      }

      // 7. Statutory citation verification (explicit cited_doc_number + inline citations in copy)
      const rowCitations = [];
      if (product.cited_doc_number) {
        const isUri = !validateCanonicalUriSyntax(product.cited_doc_number);
        rowCitations.push({
          raw: product.cited_doc_number,
          citedDocNumber: isUri ? null : normalizeDocNumberKey(product.cited_doc_number),
          canonicalUri: isUri ? product.cited_doc_number.trim().toLowerCase() : null,
          isVbhn: isConsolidatedVbhn(product.cited_doc_number),
          line: product.source_line || product.row_number,
          productId: product.product_id,
          claimText: `${product.product_id} cites ${product.cited_doc_number}`,
        });
      }
      if (product.label_or_ad_copy) {
        for (const extracted of extractCitationsFromText(product.label_or_ad_copy)) {
          rowCitations.push({
            ...extracted,
            line: product.source_line || product.row_number,
            productId: product.product_id,
          });
        }
      }

      for (const cit of rowCitations) {
        if (!this.offline && liveCitationCalls >= MAX_LIVE_CITATIONS_PER_AUDIT) {
          addFinding({
            source: "citation",
            ruleId: "citation-verification-cap-exceeded",
            category: "citation_verification",
            severity: "high",
            excerpt: cit.raw,
            title: {
              en: `Live citation verification cap (${MAX_LIVE_CITATIONS_PER_AUDIT}) exceeded`,
              vi: `Vượt giới hạn số lượng xác minh trích dẫn trực tuyến (${MAX_LIVE_CITATIONS_PER_AUDIT})`,
            },
            riskSummary: {
              en: "Remaining citations were not verified live (fail-closed).",
              vi: "Các trích dẫn vượt ngưỡng chưa được xác minh trực tuyến (fail-closed).",
            },
            remediation: {
              en: "Split the batch into smaller chunks.",
              vi: "Chia nhỏ lô hồ sơ để xác minh đầy đủ.",
            },
            statutoryRefs: [],
          });
          break;
        }
        try {
          if (!this.offline) liveCitationCalls += 1;
          const verified = await this.verifyCitation(cit, rowAsOfDate);
          citationResults.push(verified);
          if (verified.finding) {
            addFinding(verified.finding);
          }
        } catch (err) {
          addFinding({
            source: "citation",
            ruleId: "citation-verification-error",
            category: "citation_verification",
            severity: "high",
            excerpt: cit.raw,
            title: {
              en: `Fail-closed citation verification error for ${cit.raw}`,
              vi: `Lỗi xác minh trích dẫn (fail-closed) cho ${cit.raw}`,
            },
            riskSummary: {
              en: redactSecrets(err instanceof Error ? err.message : String(err), this.getSecretsToRedact()),
              vi: redactSecrets(err instanceof Error ? err.message : String(err), this.getSecretsToRedact()),
            },
            remediation: {
              en: "Retry when DOS Legal Core is reachable or verify on https://luat.app/.",
              vi: "Thử lại khi kết nối DOS Legal Core ổn định hoặc tra cứu tại https://luat.app/.",
            },
            statutoryRefs: [],
          });
        }
      }

      let productDecision = "ALLOW";
      for (const f of findings) {
        productDecision = raiseDecision(productDecision, decisionFromSeverity(f.severity));
      }
      batchDecision = raiseDecision(batchDecision, productDecision);

      evaluatedProducts.push({
        product_id: product.product_id,
        product_name: product.product_name,
        category: product.category,
        device_class: product.device_class,
        registration_number: product.registration_number,
        registration_type: product.registration_type,
        registration_expiry_date: product.registration_expiry_date,
        ad_confirmation_number: product.ad_confirmation_number,
        has_advertising: product.has_advertising,
        hs_code: hsCheck?.code_formatted ?? product.hs_code,
        fta_claimed: product.fta_claimed,
        procedure_code: product.procedure_code,
        as_of_date: rowAsOfDate,
        decision: productDecision,
        findings,
        hs_verification: hsCheck,
        procedure_verification: procCheck,
      });
    }

    const decisionCounts = { allow: 0, warn: 0, hold: 0 };
    for (const p of evaluatedProducts) {
      if (p.decision === "HOLD") decisionCounts.hold += 1;
      else if (p.decision === "WARN") decisionCounts.warn += 1;
      else decisionCounts.allow += 1;
    }

    const summary = buildSeveritySummary(allFindings);
    const partitionedCitations = partitionCitationResults(citationResults);

    return {
      kind: "product_dossiers_batch",
      tool: TOOL_NAME,
      version: PACKAGE_VERSION,
      mode: this.offline ? "offline" : "live",
      asOfDate: batchAsOfDate,
      decision: batchDecision,
      batch: {
        batchId: parsed.batch_id || "DOSSIER-BATCH",
        sourceFormat: parsed.source_format,
        relPath: relPath || `inline-dossiers.${parsed.source_format}`,
        productCount: evaluatedProducts.length,
        decisionCounts,
      },
      summary,
      products: evaluatedProducts,
      allFindings,
      citations: partitionedCitations,
      procedures: procedureChecks,
      hsCodes: hsChecks,
      disclaimer: BILINGUAL_DISCLAIMER,
    };
  }

  // -------------------------------------------------------------------------
  // Marketing / Labeling Copy Document Audit (.md / .txt)
  // -------------------------------------------------------------------------

  async auditCopyText(
    rawText,
    {
      relPath = "inline-ad-copy.md",
      category = null,
      hasAdvertising = false,
      asOfDate = null,
      nowMs = Date.now(),
    } = {},
  ) {
    if (typeof rawText !== "string") {
      throw new Error("Ad/label copy text must be a string.");
    }
    const byteSize = Buffer.byteLength(rawText, "utf8");
    if (byteSize > MAX_DOCUMENT_BYTES) {
      throw new Error(`Document exceeds maximum allowed size of ${MAX_DOCUMENT_BYTES} bytes.`);
    }

    const effectiveDate = asOfDate
      ? validateIsoDate(asOfDate, "as_of_date")
      : formatVietnamIsoDate(new Date(nowMs));

    let explicitCategory = null;
    if (category !== null && category !== undefined && String(category).trim() !== "") {
      explicitCategory = normalizeProductCategory(String(category));
      if (!explicitCategory) {
        throw new Error(
          `Invalid --category "${category}" (expected one of: ${PRODUCT_CATEGORIES.join(", ")}).`,
        );
      }
    }
    const inferredCategory = explicitCategory || inferCategoryFromDocument(rawText);

    const allFindings = [];
    const citationResults = [];

    // 1. Prohibited curative / medical claims — ONLY skip when caller EXPLICITLY declares pharmacy or medical_device
    if (explicitCategory !== "pharmacy" && explicitCategory !== "medical_device") {
      const claimMatches = scanProhibitedClaims(rawText);
      for (const match of claimMatches) {
        allFindings.push({
          source: "claim_scanner",
          ruleId: "prohibited-curative-claim",
          category: "advertising_claims",
          severity: "critical",
          line: match.line,
          productId: null,
          excerpt: match.excerpt,
          title: {
            en: `Prohibited curative/medical claim detected: "${match.matchedPhrase}"`,
            vi: `Phát hiện tuyên bố chữa bệnh/điều trị bị cấm trong nội dung quảng cáo/nhãn: "${match.matchedPhrase}"`,
          },
          riskSummary: {
            en: "Decree 15/2018/NĐ-CP Art. 27, Advertising Law 16/2012/QH13 Art. 8, and Circular 06/2011/TT-BYT prohibit curative/medical claims on functional foods and cosmetics.",
            vi: "Điều 27 NĐ 15/2018/NĐ-CP, Điều 8 Luật Quảng cáo 16/2012/QH13 và TT 06/2011/TT-BYT nghiêm cấm gán công dụng chữa bệnh cho mỹ phẩm và thực phẩm bảo vệ sức khỏe.",
          },
          remediation: {
            en: `Remove "${match.matchedPhrase}" and keep claims strictly within approved MOH dossier scope.`,
            vi: `Gỡ bỏ "${match.matchedPhrase}" và chỉ nêu công dụng theo đúng hồ sơ đã công bố/xác nhận.`,
          },
          statutoryRefs: match.statutoryRefs,
        });
      }
    }

    // 2. Mandatory health supplement disclaimer check (applies to BOTH labels and advertisements per Decree 15/2018/NĐ-CP Art. 27(2))
    if (
      inferredCategory === "health_supplement" &&
      !checkMandatorySupplementDisclaimer(rawText)
    ) {
      allFindings.push({
        source: "copy_rule",
        ruleId: "supplement-missing-mandatory-disclaimer",
        category: "mandatory_disclaimer",
        severity: "critical",
        line: 1,
        productId: null,
        excerpt: "(missing verbatim mandatory disclaimer)",
        title: {
          en: `Health supplement ad/label copy missing mandatory disclaimer: "${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}"`,
          vi: `Nội dung quảng cáo/nhãn Thực phẩm bảo vệ sức khỏe thiếu khuyến cáo bắt buộc: "${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}"`,
        },
        riskSummary: {
          en: `Decree 15/2018/NĐ-CP Art. 27(2) mandates displaying "${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}".`,
          vi: `Khoản 2 Điều 27 NĐ 15/2018/NĐ-CP bắt buộc hiển thị nguyên văn "${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}".`,
        },
        remediation: {
          en: `Insert verbatim warning: "${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}".`,
          vi: `Bổ sung nguyên văn: "${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}".`,
        },
        statutoryRefs: ["15/2018/NĐ-CP", "16/2012/QH13"],
      });
    }

    // 2b. When explicitly audited as advertising copy, enforce category-specific advertising gates
    if (hasAdvertising) {
      const nfcCopy = String(rawText ?? "").normalize("NFC");
      const plainCopy = stripMarkupPreservingLines(nfcCopy, { collapseInline: true });
      const hasXnqcRef =
        /(?:\b\d{1,6}\/\d{4}\/(?:[A-ZĐ]{2,12}-)?XNQC(?:-[A-ZĐ]{2,12})?\b|\bXNQC[-:\s#]+\d{1,6}\/\d{4}(?:\/[A-Z0-9Đ-]+)?\b|giấy\s+xác\s+nhận\s+nội\s+dung\s+quảng\s+cáo(?:\s+số)?\s*(?:[:#-]\s*)?\d{1,6}\/\d{4}\/[A-Z0-9Đ-]{2,})/iu.test(
          plainCopy,
        );
      const hasDeviceDisclosureRef =
        hasXnqcRef ||
        /(?:dmec\.moh\.gov\.vn\/[^\s`"'<>]{2,120}|công\s+khai\s+nội\s+dung\s+quảng\s+cáo(?:\s+số)?\s*(?:[:#-]\s*)?[A-Z0-9/_-]{0,32}\d{2,}[A-Z0-9/_-]{0,32})/iu.test(
          plainCopy,
        );

      if (
        (inferredCategory === "health_supplement" || inferredCategory === "cosmetics") &&
        !hasXnqcRef
      ) {
        allFindings.push({
          source: "copy_rule",
          ruleId: "advertising-missing-confirmation",
          category: "advertising_gate",
          severity: "high",
          line: 1,
          productId: null,
          excerpt: "(no valid XNQC confirmation number found in ad copy)",
          title: {
            en: `Advertising copy for ${inferredCategory} omits a valid MOH/DOH Advertising Content Confirmation (XNQC) number`,
            vi: `Nội dung quảng cáo ${inferredCategory} thiếu mã số Giấy xác nhận nội dung quảng cáo (XNQC) hợp lệ`,
          },
          riskSummary: {
            en: "Publishing ads for health supplements or cosmetics without prior Giấy xác nhận nội dung quảng cáo violates Decree 15/2018/NĐ-CP Art. 26–27, Circular 09/2015/TT-BYT, and Advertising Law 16/2012/QH13.",
            vi: "Phát hành quảng cáo thực phẩm bảo vệ sức khỏe hoặc mỹ phẩm khi chưa có Giấy xác nhận nội dung quảng cáo vi phạm NĐ 15/2018/NĐ-CP, TT 09/2015/TT-BYT và Luật Quảng cáo 16/2012/QH13.",
          },
          remediation: {
            en: "Include the approved Giấy xác nhận nội dung quảng cáo (XNQC) number (e.g. 00998/2025/ATTP-XNQC) and align copy with the confirmed script.",
            vi: "Bổ sung số Giấy xác nhận nội dung quảng cáo (XNQC) đã được cấp (ví dụ 00998/2025/ATTP-XNQC) và đảm bảo nội dung đúng kịch bản được duyệt.",
          },
          statutoryRefs: ["15/2018/NĐ-CP", "09/2015/TT-BYT", "16/2012/QH13"],
        });
      } else if (inferredCategory === "medical_device" && !hasDeviceDisclosureRef) {
        allFindings.push({
          source: "copy_rule",
          ruleId: "medical-device-advertising-disclosure-missing",
          category: "advertising_gate",
          severity: "medium",
          line: 1,
          productId: null,
          excerpt: "(no MOH Medical Device Portal disclosure reference number/URL found in ad copy)",
          title: {
            en: "Medical device advertising copy omits MOH Portal disclosure reference (Decree 98/2021/NĐ-CP Art. 62)",
            vi: "Nội dung quảng cáo TTBYT thiếu thông tin công khai quảng cáo trên Cổng TTBYT Bộ Y tế (NĐ 98/2021/NĐ-CP Điều 62)",
          },
          riskSummary: {
            en: "Decree 98/2021/NĐ-CP Art. 62 (amended by 07/2023/NĐ-CP) requires prior disclosure on dmec.moh.gov.vn before advertising medical devices.",
            vi: "Điều 62 NĐ 98/2021/NĐ-CP yêu cầu công khai nội dung quảng cáo trên dmec.moh.gov.vn trước khi phát hành.",
          },
          remediation: {
            en: "Publish medical device advertising disclosure on dmec.moh.gov.vn and include the reference number/URL.",
            vi: "Công khai nội dung quảng cáo trên dmec.moh.gov.vn và ghi nhận mã hồ sơ/đường dẫn công khai.",
          },
          statutoryRefs: ["98/2021/NĐ-CP", "07/2023/NĐ-CP", "16/2012/QH13"],
        });
      } else if (inferredCategory === "pharmacy") {
        // Mask ONLY explicit negations ("không phải thuốc kê đơn", "non-prescription drug") and test both stripped markup variants
        const rxVariants = [
          stripMarkupPreservingLines(nfcCopy, { collapseInline: false }),
          stripMarkupPreservingLines(nfcCopy, { collapseInline: true }),
        ];
        const mentionsRx = rxVariants.some((variant) => {
          const maskedForRx = variant.replace(
            /(?:không\s+phải(?:\s+là)?\s+thuốc\s+kê\s+đơn|không\s+bán\s+theo\s+đơn|không\s+(?:cần\s+)?dùng(?:\s+thuốc)?(?:\s+này)?\s+theo\s+đơn|not\s+a\s+prescription[-\s]+(?:drug|medicine|medication)|non[-\s]?prescription[-\s]+(?:drugs?|medicines?|medications?))/giu,
            " ",
          );
          return /(?:thuốc\s+kê\s+đơn|bán\s+theo\s+đơn|(?:chỉ\s+)?dùng(?:\s+thuốc)?(?:\s+này)?\s+theo\s+đơn|prescription[-\s]+(?:drugs?|medicines?|medications?))/iu.test(
            maskedForRx,
          );
        });
        if (mentionsRx) {
          allFindings.push({
            source: "copy_rule",
            ruleId: "pharmacy-prescription-advertising-prohibited",
            category: "advertising_gate",
            severity: "critical",
            line: 1,
            productId: null,
            excerpt: "(prescription drug advertising copy)",
            title: {
              en: "Advertising prescription drugs to the public is strictly prohibited (Advertising Law 16/2012/QH13 Art. 7)",
              vi: "Nghiêm cấm quảng cáo thuốc kê đơn tới công chúng (Điều 7 Luật Quảng cáo 16/2012/QH13)",
            },
            riskSummary: {
              en: "Advertising Law 16/2012/QH13 Art. 7(5) bans public advertising of prescription drugs.",
              vi: "Khoản 5 Điều 7 Luật Quảng cáo 16/2012/QH13 cấm quảng cáo thuốc kê đơn ra công chúng.",
            },
            remediation: {
              en: "Remove public advertising copy for prescription drugs.",
              vi: "Gỡ bỏ nội dung quảng cáo công khai đối với thuốc kê đơn.",
            },
            statutoryRefs: ["16/2012/QH13", "105/2016/QH13", "44/2024/QH15"],
          });
        } else if (!hasXnqcRef) {
          allFindings.push({
            source: "copy_rule",
            ruleId: "advertising-missing-confirmation",
            category: "advertising_gate",
            severity: "high",
            line: 1,
            productId: null,
            excerpt: "(no valid DAV XNQC confirmation number found)",
            title: {
              en: "OTC pharmaceutical advertising copy omits a valid MOH/DAV Advertising Content Confirmation (XNQC) number",
              vi: "Nội dung quảng cáo thuốc không kê đơn thiếu mã số Giấy xác nhận nội dung quảng cáo thuốc (XNQC)",
            },
            riskSummary: {
              en: "Pharmacy Law 105/2016/QH13 Art. 79 and Advertising Law 16/2012/QH13 require DAV Advertising Content Confirmation before advertising OTC drugs.",
              vi: "Điều 79 Luật Dược 105/2016/QH13 và Luật Quảng cáo 16/2012/QH13 bắt buộc có Giấy xác nhận nội dung quảng cáo thuốc trước khi quảng cáo thuốc OTC.",
            },
            remediation: {
              en: "Obtain and cite the DAV Giấy xác nhận nội dung quảng cáo thuốc (XNQC) number.",
              vi: "Xin cấp và ghi nhận mã số Giấy xác nhận nội dung quảng cáo thuốc (XNQC) tại Cục Quản lý Dược.",
            },
            statutoryRefs: ["105/2016/QH13", "16/2012/QH13", "09/2015/TT-BYT"],
          });
        }
      }
    }

    // 3. Extract & verify statutory citations (including VBHN separation & #545 01->168 drift)
    const extracted = extractCitationsFromText(rawText);
    let liveCalls = 0;
    for (const cit of extracted) {
      if (!this.offline && liveCalls >= MAX_LIVE_CITATIONS_PER_AUDIT) {
        allFindings.push({
          source: "citation",
          ruleId: "citation-verification-cap-exceeded",
          category: "citation_verification",
          severity: "high",
          line: cit.line,
          productId: null,
          excerpt: cit.raw,
          title: {
            en: `Live citation verification cap (${MAX_LIVE_CITATIONS_PER_AUDIT}) exceeded`,
            vi: `Vượt giới hạn xác minh trích dẫn trực tuyến (${MAX_LIVE_CITATIONS_PER_AUDIT})`,
          },
          riskSummary: {
            en: "Remaining citations were not verified live (fail-closed).",
            vi: "Các trích dẫn còn lại chưa được xác minh trực tuyến (fail-closed).",
          },
          remediation: {
            en: "Split the document into smaller files.",
            vi: "Chia nhỏ tài liệu để xác minh đầy đủ.",
          },
          statutoryRefs: [],
        });
        break;
      }
      try {
        if (!this.offline) liveCalls += 1;
        const verified = await this.verifyCitation(cit, effectiveDate);
        citationResults.push(verified);
        if (verified.finding) {
          allFindings.push(verified.finding);
        }
      } catch (err) {
        allFindings.push({
          source: "citation",
          ruleId: "citation-verification-error",
          category: "citation_verification",
          severity: "high",
          line: cit.line,
          productId: null,
          excerpt: cit.raw,
          title: {
            en: `Fail-closed citation verification error for ${cit.raw}`,
            vi: `Lỗi xác minh trích dẫn (fail-closed) cho ${cit.raw}`,
          },
          riskSummary: {
            en: redactSecrets(err instanceof Error ? err.message : String(err), this.getSecretsToRedact()),
            vi: redactSecrets(err instanceof Error ? err.message : String(err), this.getSecretsToRedact()),
          },
          remediation: {
            en: "Retry live verification or inspect primary text on https://luat.app/.",
            vi: "Thử lại xác minh trực tuyến hoặc tra cứu tại https://luat.app/.",
          },
          statutoryRefs: [],
        });
      }
    }

    let decision = "ALLOW";
    for (const f of allFindings) {
      decision = raiseDecision(decision, decisionFromSeverity(f.severity));
    }

    return {
      kind: "copy_document",
      tool: TOOL_NAME,
      version: PACKAGE_VERSION,
      mode: this.offline ? "offline" : "live",
      asOfDate: effectiveDate,
      decision,
      document: {
        relPath,
        format: extname(relPath).replace(/^\./, "").toLowerCase() || "md",
        byteSize,
        inferredCategory,
      },
      summary: buildSeveritySummary(allFindings),
      allFindings,
      citations: partitionCitationResults(citationResults),
      procedures: [],
      hsCodes: [],
      disclaimer: BILINGUAL_DISCLAIMER,
    };
  }
}

function inferCategoryFromDocument(rawText) {
  const lower = stripMarkupPreservingLines(String(rawText ?? "").normalize("NFC"), {
    collapseInline: true,
  })
    .replace(/\s+/g, " ")
    .toLowerCase();
  if (
    /thực\s+phẩm\s+bảo\s+vệ\s+sức\s+khỏe|thực\s+phẩm\s+chức\s+năng|health\s+supplement|tpbvsk|functional\s+food/i.test(
      lower,
    )
  ) {
    return "health_supplement";
  }
  if (/mỹ\s+phẩm|cosmetic|06\/2011\/tt-byt|phiếu\s+công\s+bố\s+sản\s+phẩm\s+mỹ\s+phẩm/i.test(lower)) {
    return "cosmetics";
  }
  if (/(?:trang\s+)?thiết\s+bị\s+y\s+tế|medical\s+device|98\/2021\/nđ-cp|07\/2023\/nđ-cp/i.test(lower)) {
    return "medical_device";
  }
  if (
    /thuốc\s+kê\s+đơn|thuốc\s+không\s+kê\s+đơn|\botc\b|luật\s+dược|44\/2024\/qh15|105\/2016\/qh13/i.test(
      lower,
    )
  ) {
    return "pharmacy";
  }
  return "health_supplement";
}

function buildSeveritySummary(findings) {
  const summary = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    totalFindings: findings.length,
  };
  for (const f of findings) {
    if (f.severity === "critical") summary.critical += 1;
    else if (f.severity === "high") summary.high += 1;
    else if (f.severity === "medium") summary.medium += 1;
    else if (f.severity === "low") summary.low += 1;
  }
  return summary;
}

function partitionCitationResults(citationResults) {
  const operative = [];
  const consolidatedVbhn = [];
  let expiredOrSupersededCount = 0;

  for (const c of citationResults) {
    if (c.isVbhn) {
      consolidatedVbhn.push(c);
    } else {
      operative.push(c);
      if (c.status === "EXPIRED_SUPERSEDED" || c.verdict === "expired") {
        expiredOrSupersededCount += 1;
      }
    }
  }
  return {
    totalCitations: citationResults.length,
    operativeCount: operative.length,
    vbhnCount: consolidatedVbhn.length,
    expiredOrSupersededCount,
    operative,
    consolidatedVbhn,
  };
}

// ---------------------------------------------------------------------------
// High-level Convenience Functions (File-based & Factory)
// ---------------------------------------------------------------------------

export function createVnHealthcareDvcqgAuditor(options = {}) {
  return new VnHealthcareDvcqgAuditor(options);
}

export async function auditProductDossiers({
  filePath,
  workspaceRoot = process.cwd(),
  asOfDate = null,
  fallbackAsOfDate = null,
  offline = false,
  apiKey = "",
  baseUrl = DEFAULT_API_BASE_URL,
  allowLoopbackHttp = false,
  fetchImpl = globalThis.fetch,
  nowMs = Date.now(),
}) {
  assertSafeWorkspaceRoot(workspaceRoot);
  const safe = resolveSafeWorkspacePath(workspaceRoot, filePath, { mustExist: true });
  const st = statSync(safe.absPath);
  if (!st.isFile()) {
    throw new Error(`Target path is not a regular file: "${filePath}".`);
  }
  if (st.size > MAX_DOCUMENT_BYTES) {
    throw new Error(`Target file exceeds maximum allowed size of ${MAX_DOCUMENT_BYTES} bytes.`);
  }
  const raw = readFileSync(safe.absPath, "utf8");
  const ext = extname(safe.absPath).toLowerCase();
  const format = ext === ".csv" ? "csv" : ext === ".json" ? "json" : "auto";
  const auditor = createVnHealthcareDvcqgAuditor({
    offline,
    apiKey,
    baseUrl,
    allowLoopbackHttp,
    fetchImpl,
  });
  return auditor.auditDossierBatch(raw, {
    format,
    asOfDate,
    fallbackAsOfDate,
    relPath: safe.relPath,
    nowMs,
  });
}

export async function auditCopyDocument({
  filePath,
  workspaceRoot = process.cwd(),
  category = null,
  hasAdvertising = false,
  asOfDate = null,
  fallbackAsOfDate = null,
  offline = false,
  apiKey = "",
  baseUrl = DEFAULT_API_BASE_URL,
  allowLoopbackHttp = false,
  fetchImpl = globalThis.fetch,
  nowMs = Date.now(),
}) {
  assertSafeWorkspaceRoot(workspaceRoot);
  const safe = resolveSafeWorkspacePath(workspaceRoot, filePath, { mustExist: true });
  const st = statSync(safe.absPath);
  if (!st.isFile()) {
    throw new Error(`Target path is not a regular file: "${filePath}".`);
  }
  if (st.size > MAX_DOCUMENT_BYTES) {
    throw new Error(`Target file exceeds maximum allowed size of ${MAX_DOCUMENT_BYTES} bytes.`);
  }
  const raw = readFileSync(safe.absPath, "utf8");
  const auditor = createVnHealthcareDvcqgAuditor({
    offline,
    apiKey,
    baseUrl,
    allowLoopbackHttp,
    fetchImpl,
  });
  return auditor.auditCopyText(raw, {
    relPath: safe.relPath,
    category,
    hasAdvertising,
    asOfDate: asOfDate ?? fallbackAsOfDate,
    nowMs,
  });
}

export async function auditHealthcareTarget(options) {
  const ext = extname(String(options.filePath || "")).toLowerCase();
  if (ext === ".csv" || ext === ".json") {
    return auditProductDossiers(options);
  }
  if (ext === ".md" || ext === ".txt") {
    return auditCopyDocument(options);
  }
  throw new Error(
    `Unsupported target file extension "${ext || "(none)"}". Expected .csv, .json, .md, or .txt.`,
  );
}
