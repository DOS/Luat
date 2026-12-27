/**
 * Pure ESM email legal compliance core for the Microsoft Outlook & M365 Add-in
 * (`examples/outlook-addin/src/compliance-core.mjs`).
 *
 * Capabilities:
 * - Safari <16.4-safe & ReDoS-safe entity extraction from Outlook email subject,
 *   sender, and plain-text body (ZERO regex lookbehinds):
 *   1. Vietnamese Canonical ELI/AKN URIs (`vn/...`) & statute numbers (`59/2020/QH14`,
 *      `#545` superseded `01/2021/NĐ-CP` -> `168/2025/NĐ-CP`, `48/2024/QH15`, VBHN refs)
 *   2. DVCQG TTHC codes (`1.001193`, `1.004602`, `2.002043`)
 *   3. Vietnam HS codes (`8517.13.00`, `0901.21.10`, `3304.99.30`) & FTA regimes
 *   4. Supplier MST / 12-digit CCCD HKD tax codes & VND invoice amounts
 * - Fail-closed `HOLD` / `WARN` / `ALLOW` evaluators across citations, effectiveness,
 *   VBHN primary-source separation, TTHC drift, HS/FTA tariffs, and Law `48/2024/QH15`
 *   `5,000,000 VND` cashless e-invoice risk.
 * - Deterministic offline fixtures (`--offline`) and live `https://api.dos.ai/v1/law`
 *   REST v1 client (`DOS_API_KEY` server-side only).
 *
 * Zero external runtime dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import crypto from "node:crypto";
import {
  BILINGUAL_DISCLAIMER,
  buildLuatAppUriUrl,
  DECREE_168_2025_EFFECTIVE_DATE,
  DECREE_254_2026_EFFECTIVE_DATE,
  DECREE_70_2025_EFFECTIVE_DATE,
  DEFAULT_AUDIT_DEADLINE_MS,
  DEFAULT_DOS_LAW_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  fetchJsonStrict,
  formatHsCode,
  formatVietnamIsoDate,
  HS_TARIFF_REGIMES,
  isConsolidatedVbhn,
  isValidCanonicalUri,
  isValidIsoDate,
  LAW_48_2024_CASHLESS_THRESHOLD_VND,
  LAW_48_2024_EFFECTIVE_DATE,
  MAX_EMAIL_BODY_CHARS,
  MAX_EXTRACTED_ITEMS,
  MAX_SENDER_CHARS,
  MAX_SUBJECT_CHARS,
  MODERN_EINVOICE_START_DATE,
  normalizeHsCode,
  PRE_2025_CASHLESS_THRESHOLD_VND,
  redactSecrets,
  sanitizeDvcqgUrl,
  sanitizeOfficialDeepLinks,
  sanitizeOfficialLegalUrl,
  sanitizePlainText,
  validateDosLawBaseUrl,
  validateHsRegime,
  validateInvoiceType,
  validateIsoDate,
  validateProcedureCodeOrSlug,
  validateTaxCode,
  VBHN_WARNING_TEXT,
} from "./security.mjs";

const DRIFT_SEVERITY_LABELS = Object.freeze({
  expired: { vi: "Hết hiệu lực", en: "Expired" },
  partially_repealed: { vi: "Bãi bỏ một phần", en: "Partially Repealed" },
  amended: { vi: "Đã sửa đổi / bổ sung", en: "Amended" },
  not_yet_effective: { vi: "Chưa có hiệu lực", en: "Not Yet Effective" },
});

const VERDICT_RANK = Object.freeze({
  ALLOW: 1,
  WARN: 2,
  HOLD: 3,
});

const FTA_REGIME_TOKENS = Object.freeze(
  HS_TARIFF_REGIMES.filter((r) => !["MFN", "NORMAL", "EXPORT", "VAT", "SCT"].includes(r))
);

function maxVerdict(current, candidate) {
  const currRank = VERDICT_RANK[current] || 0;
  const candRank = VERDICT_RANK[candidate] || 0;
  return candRank > currRank ? candidate : current;
}

// ============================================================================
// 1. ReDoS-Safe & Safari <16.4-Safe Email Entity Extraction (ZERO lookbehinds)
// ============================================================================

function isSentenceDelimiter(text, idx) {
  const ch = text[idx];
  if (ch === "\n" || ch === ";" || ch === "!" || ch === "?") {
    return true;
  }
  if (ch === ".") {
    const prevIsDigit = idx > 0 && /\d/.test(text[idx - 1]);
    const nextIsDigit = idx + 1 < text.length && /\d/.test(text[idx + 1]);
    return !(prevIsDigit && nextIsDigit);
  }
  return false;
}

function extractEnclosingClause(text, startIdx, endIdx, maxLen = 600) {
  let left = startIdx;
  while (left > 0 && startIdx - left < maxLen && !isSentenceDelimiter(text, left - 1)) {
    left -= 1;
  }
  let right = endIdx;
  while (right < text.length && right - endIdx < maxLen && !isSentenceDelimiter(text, right)) {
    right += 1;
  }
  if (right < text.length && /[.;!?]/.test(text[right])) {
    right += 1;
  }
  const clause = text.slice(left, right).trim().replace(/\s+/g, " ");
  return clause.length <= maxLen ? clause : clause.slice(0, maxLen).trim();
}

function looksLikeDottedCalendarDate(rawGrouped) {
  const match = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(rawGrouped);
  if (!match) return false;
  const year = Number(match[1]);
  // Restrict to plausible document years (1990..2099) so HS Chapter 19 codes like 1901.10.20 are never dropped
  if (year < 1990 || year > 2099) return false;
  return isValidIsoDate(`${match[1]}-${match[2]}-${match[3]}`);
}

/**
 * Folds old-style Vietnamese open-syllable tone placement (`hoá` -> `hóa`, `toà` -> `tòa`)
 * while leaving closed syllables (`thanh toán`, `tài khoản`) untouched.
 */
function normalizeVietnameseTonePlacement(text) {
  return String(text || "").replace(
    /([Oo])([àáảãạÀÁẢÃẠ])(?![A-Za-zÀ-ỹĐđ])/g,
    (_m, o, a) => {
      const map = {
        à: "òa",
        á: "óa",
        ả: "ỏa",
        ã: "õa",
        ạ: "ọa",
        À: "ÒA",
        Á: "ÓA",
        Ả: "ỎA",
        Ã: "ÕA",
        Ạ: "ỌA",
      };
      const rep = map[a] || `${o}${a}`;
      if (o === "O" && a === a.toLowerCase()) {
        return rep[0].toUpperCase() + rep.slice(1);
      }
      return rep;
    }
  );
}

const FX_ISO_CODES_CASE_INSENSITIVE_PAT =
  "USD|EUR|JPY|CNY|RMB|GBP|SGD|KRW|AUD|CHF|THB|MYR|TWD|NZD|SEK|DKK|NOK|PLN|CZK|HUF|BGN|INR|IDR|LAK|KHR|MMK|BND|RUB|BYN|KZT|KGS|AED|SAR|ILS|CLP|MXN|BRL|ZAR|PKR|BDT|LKR|NPR|MNT";
const FX_ISO_CODES_UPPER_ONLY_PAT = "PHP|TRY|PEN";
const FX_AMD_GUARDED_PAT =
  "AMD(?![A-Za-zÀ-ỹĐđ])(?![ \\t]{1,4}(?:EPYC|Ryzen|Radeon|Threadripper|Athlon|Instinct|CPU|GPU|chip|server)(?![A-Za-zÀ-ỹĐđ]))";
const FX_ISO_CODES_PAT = `${FX_ISO_CODES_CASE_INSENSITIVE_PAT}|${FX_ISO_CODES_UPPER_ONLY_PAT}|AMD|CAD|RON|HKD`;
const FX_WHOLE_UNIT_RE = new RegExp(
  `^(?:(?:thousand|million|mn|billion|bn|nghìn|ngàn|nghin|ngan|triệu|trieu|tỷ|tỉ|ty|ti)[ \\t]{1,4})?(?:(?:US|A|C|S|HK|NZ)?\\$|€|£|¥|${FX_ISO_CODES_PAT}|euros?|(?:(?:US|U\\.S\\.|Australian|Canadian|Singapore|Hong[ \\t]+Kong)[ \\t]+)?dollars?|pounds?|yen|yuan|đô(?:[ \\t]{1,4}(?:la|Mỹ))?)$`,
  "i"
);

function parseUnitScaleMultiplier(unitNote) {
  const raw = String(unitNote || "")
    .trim()
    .replace(/^(?:đơn[ \t]{1,4}vị(?:[ \t]{1,4}tính)?|don[ \t]{1,4}vi(?:[ \t]{1,4}tinh)?|đvt|dvt|unit)[ \t]{0,4}:?[ \t]{0,4}/i, "")
    .replace(/[.,;:\s]+$/, "")
    .trim();
  if (!raw) return { recognized: false, fx: false, multiplier: 1, isEnglish: false };

  // Strict whole-note FX unit grammar (e.g. `USD`, `SEK`, `INR`, `thousand USD`, `EUR`, `Euro`, `US dollars`, `US$`, `đô la Mỹ`)
  if (FX_WHOLE_UNIT_RE.test(raw)) {
    return { recognized: true, fx: true, multiplier: 1, isEnglish: false };
  }

  // Strict whole-note VND unit-only grammar — rejects free text like `(đã bao gồm VAT)` or `(ba triệu hai trăm nghìn đồng)`
  const vndUnitMatch =
    /^(?:(tỷ|tỉ|ty|ti|billion|bn|triệu|trieu|million|mn|1[.,]?000[.,]?000|nghìn|ngàn|nghin|ngan|thousand|1[.,]?000)(?:[ \t]{0,4}(?:đồng|dong|vnđ|vnd|₫|đ))?|(?:đồng|dong|vnđ|vnd|₫|đ))$/i.exec(
      raw
    );
  if (!vndUnitMatch) {
    return { recognized: false, fx: false, multiplier: 1, isEnglish: false };
  }

  const scaleToken = (vndUnitMatch[1] || "").toLowerCase();
  if (!scaleToken) {
    return { recognized: true, fx: false, multiplier: 1, isEnglish: false };
  }
  if (/^(?:tỷ|tỉ|ty|ti|billion|bn)$/.test(scaleToken)) {
    return {
      recognized: true,
      fx: false,
      multiplier: 1_000_000_000,
      isEnglish: /^(?:billion|bn)$/.test(scaleToken),
    };
  }
  if (/^(?:triệu|trieu|million|mn|1[.,]?000[.,]?000)$/.test(scaleToken)) {
    return {
      recognized: true,
      fx: false,
      multiplier: 1_000_000,
      isEnglish: /^(?:million|mn)$/.test(scaleToken),
    };
  }
  return {
    recognized: true,
    fx: false,
    multiplier: 1_000,
    isEnglish: scaleToken === "thousand",
  };
}

function normalizeDocNumberForCompare(docNumber) {
  return String(docNumber || "")
    .trim()
    .toLowerCase()
    .replace(/đ/g, "d");
}

function isEffectiveOnOrBefore(effectiveFrom, asOfDate) {
  if (typeof effectiveFrom !== "string" || !effectiveFrom.trim()) {
    return true;
  }
  const iso = effectiveFrom.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    return true;
  }
  return iso <= asOfDate;
}

async function runBounded(items, concurrency, fn) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  async function worker() {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= items.length) return;
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}
function parseVndAmountNumber(rawDigits) {
  const cleaned = String(rawDigits || "").replace(/[.,\s]/g, "");
  if (!/^\d{4,15}$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

/**
 * Parses a Vietnamese scaled numeric prefix (e.g., before `triệu`, `tỷ`, `k`, `nghìn`):
 * - `1.250` / `6.500` (dot-thousands grouping `^\d{1,3}(?:\.\d{3})+$`) -> integer `1250` / `6500`
 * - `4,125` / `6,5` (comma decimal) -> float `4.125` / `6.5`
 * - `6.5` / `1.25` (1–2 digit dot decimal) -> float `6.5` / `1.25`
 */
function parseScaledVietnameseNumber(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (/^\d{1,3}(?:\.\d{3}){1,5}(?:,\d{1,4})?$/.test(s)) {
    const floatVal = Number(s.replaceAll(".", "").replace(",", "."));
    return Number.isFinite(floatVal) && floatVal > 0 ? floatVal : null;
  }
  const floatVal = Number(s.replace(",", "."));
  return Number.isFinite(floatVal) && floatVal > 0 ? floatVal : null;
}

function parseScaledEnglishNumber(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  let normalized = s;
  if (/^\d{1,3}(?:,\d{3}){1,5}(?:\.\d+)?$/.test(s)) {
    normalized = s.replaceAll(",", "");
  } else if (/^\d{1,5},\d{1,2}$/.test(s)) {
    normalized = s.replace(",", ".");
  }
  const floatVal = Number(normalized);
  return Number.isFinite(floatVal) && floatVal > 0 ? floatVal : null;
}

/**
 * Extracts Vietnamese legal, procedural, customs, and tax entities from an Outlook email.
 * Uses strictly linear-time patterns with ZERO regex lookbehinds (Safari <16.4-safe).
 */
export function extractEmailEntities(email, options = {}) {
  const input = email && typeof email === "object" ? email : {};
  const maxBodyChars = Math.min(
    Math.max(Number(options.maxBodyChars) || MAX_EMAIL_BODY_CHARS, 100),
    MAX_EMAIL_BODY_CHARS
  );
  const maxItems = Math.min(
    Math.max(Number(options.maxItems) || MAX_EXTRACTED_ITEMS, 1),
    MAX_EXTRACTED_ITEMS
  );

  const rawSubject = typeof input.subject === "string" ? input.subject.normalize("NFC") : "";
  const rawSender = typeof input.sender === "string" ? input.sender.normalize("NFC") : "";
  const rawBody = typeof input.body === "string" ? input.body.normalize("NFC") : "";

  const truncated =
    rawSubject.length > MAX_SUBJECT_CHARS ||
    rawSender.length > MAX_SENDER_CHARS ||
    rawBody.length > maxBodyChars;

  const subject = sanitizePlainText(rawSubject, MAX_SUBJECT_CHARS);
  const sender = sanitizePlainText(rawSender, MAX_SENDER_CHARS);
  const body = sanitizePlainText(rawBody, maxBodyChars);

  const normSubject = normalizeVietnameseTonePlacement(subject);
  const normSender = normalizeVietnameseTonePlacement(sender);
  const normBody = normalizeVietnameseTonePlacement(body);
  const subjectEndOffset = normSubject ? normSubject.length : 0;
  const combined = [normSubject, normSender, normBody].filter(Boolean).join("\n");
  let entitiesTruncated = false;

  // 1. Vietnamese MST / 12-digit CCCD HKD tax codes (order-independent buyer vs supplier resolution)
  const rawTaxCandidates = [];
  const mstBaseLabel =
    "(?:MST|MSDN|CCCD|M[ãa][ \\t]{1,4}s[ốo][ \\t]{1,4}(?:thu[ếe]|doanh[ \\t]{1,4}nghi[ệe]p)|Tax(?:[ \\t]{1,4}(?:ID|Code|No\\.?))|VAT(?:[ \\t]{1,4}(?:ID|No\\.?))|TIN)";
  const mstSinglePat =
    "(?:\\d{13}|\\d{12}|\\d{10}(?:-\\d{3}(?!\\d)|[ \\t]{1,2}-[ \\t]{1,2}\\d{3}(?=$|[\\r\\n,.;:)\\]]))?)";
  const mstSingleTokenRe = new RegExp(mstSinglePat, "g");
  const mstListSepPat =
    "(?:[ \\t]{0,4}(?:\\([^)\\r\\n]{1,48}\\)[ \\t]{0,4})?(?:(?:[,;/&]|hoặc|or|và|and)[ \\t]{0,4}|\\r?\\n[ \\t]{0,4}(?:[-•*+][ \\t]+)?))";
  const labeledMstRe = new RegExp(
    `(?:^|[\\s([,;:|])(?:(buyer|customer|seller|supplier|vendor)[ \\t]{1,4})?${mstBaseLabel}(?:[ \\t]{0,4}\\/[ \\t]{0,4}${mstBaseLabel})?(?:[ \\t]{1,4}(?:(?:của|of)[ \\t]{1,4})?((?:bên|người)[ \\t]{1,4}(?:bán|mua)(?:[ \\t]{1,4}hàng)?|khách[ \\t]{1,4}hàng|NCC|nhà[ \\t]{1,4}cung[ \\t]{1,4}cấp|DN|doanh[ \\t]{1,4}nghiệp|HKD|(?:công[ \\t]{1,4}ty|đơn[ \\t]{1,4}vị)(?:[ \\t]{1,4}chúng[ \\t]{1,4}tôi)?|chúng[ \\t]{1,4}tôi|(?:our[ \\t]{1,4})?company))?(?:[ \\t]{0,4}\\([^)\\n]{1,32}\\))?[ \\t]{0,8}(?:[:#—–-](?:[ \\t]{0,8}|\\r?\\n[ \\t]{0,8})|(?:là|is)[ \\t]{1,4})?(${mstSinglePat}(?:${mstListSepPat}${mstSinglePat}){0,9})(?!\\d)`,
    "gi"
  );
  const samePartySubfieldRe =
    /^(?:tên(?:[ \t]+(?:công[ \t]+ty|đơn[ \t]+vị|doanh[ \t]+nghiệp|khách[ \t]+hàng|người[ \t]+mua))?|họ(?:[ \t]+và)?[ \t]+tên|company(?:[ \t]+name)?|name|địa[ \t]+chỉ|điện[ \t]+thoại|số[ \t]+điện[ \t]+thoại|sđt|tel|phone|fax|email|website|web|đại[ \t]+diện|người[ \t]+đại[ \t]+diện|chức[ \t]+vụ|tài[ \t]+khoản|số[ \t]+tài[ \t]+khoản|stk|ngân[ \t]+hàng|address|representative|bank|account|mst|msdn|cccd|mã[ \t]+số[ \t]+(?:thuế|doanh[ \t]+nghiệp)|tax[ \t]+(?:code|id))$/i;
  const bulletPrefixRe = /^(?:[-•*+][ \t]+|\d{1,2}[.)][ \t]+|[a-z][.)][ \t]+)/i;
  const claimedBuyerHeadingPositions = new Set();
  const matchedTaxDigitSpans = new Set();
  const matchedTaxRanges = [];
  let hasAmbiguousMstContinuation = false;

  const isUnderUnclaimedBuyerHeading = (matchIndex, matchText) => {
    const leadingSepLen = /^[\s([,;:|]/.test(matchText) ? 1 : 0;
    const mstLabelStart = matchIndex + leadingSepLen;
    const windowStart = Math.max(0, mstLabelStart - 1500);
    const headingWindow = combined.slice(windowStart, mstLabelStart);
    const blocks = headingWindow.split(/\r?\n[ \t]*\r?\n/);
    const blockText = blocks[blocks.length - 1] || "";
    const blockStartAbs = mstLabelStart - blockText.length;

    const buyerHeadingRe =
      /(?:^|\r?\n)[ \t]{0,4}(?:(?:[-•*+]|[0-9]{1,2}[.)]|[a-z][.)])[ \t]+)?(?:(?:bên|người|đơn[ \t]+vị)[ \t]+mua(?:[ \t]+hàng)?|khách[ \t]+hàng|buyer|customer|bill[ \t]+to|(?:bên|party)[ \t]+[A-Z][ \t]{0,4}(?:\([ \t]{0,4}(?:bên[ \t]+mua|người[ \t]+mua|đơn[ \t]+vị[ \t]+mua|khách[ \t]+hàng|buyer)[^)\r\n]{0,24}\)|-[ \t]{0,4}(?:bên[ \t]+mua|người[ \t]+mua|khách[ \t]+hàng|buyer)))(?:[ \t]{0,4}\([^)\r\n]{1,32}\))?[ \t]{0,4}(?::|(?=\r?\n|$))/gi;
    let lastBuyerAbsPos = -1;
    let lastBuyerEndInBlock = -1;
    let hm;
    while ((hm = buyerHeadingRe.exec(blockText)) !== null) {
      lastBuyerAbsPos = blockStartAbs + hm.index;
      lastBuyerEndInBlock = hm.index + hm[0].length;
    }
    if (lastBuyerEndInBlock < 0 || claimedBuyerHeadingPositions.has(lastBuyerAbsPos)) {
      return false;
    }
    const afterBuyer = blockText.slice(lastBuyerEndInBlock);
    const sellerPhraseRe =
      /(?:(?:bên|người|đơn[ \t]+vị)[ \t]+bán|(?:bên|nhà)[ \t]+cung[ \t]+cấp|\bncc\b|\bseller\b|\bsupplier\b|\bvendor\b|nhà[ \t]+thầu|đơn[ \t]+vị[ \t]+thụ[ \t]+hưởng|(?:công[ \t]+ty[ \t]+)?chúng[ \t]+tôi|\bour[ \t]+company\b)/i;
    const hasLaterSellerMarker =
      sellerPhraseRe.test(afterBuyer) ||
      /(?:^|\r?\n)[ \t]{0,4}(?:bên|party)[ \t]+[A-Z]\b/i.test(afterBuyer);

    const linesAfterBuyer = afterBuyer.split(/\r?\n/);
    let allLinesValidSubfields = true;
    if (linesAfterBuyer.length > 1) {
      for (let li = 1; li < linesAfterBuyer.length - 1; li += 1) {
        const line = linesAfterBuyer[li].trim();
        if (!line) continue;
        const colonIdx = line.indexOf(":");
        if (colonIdx <= 0) {
          allLinesValidSubfields = false;
          break;
        }
        const labelPart = line.slice(0, colonIdx).trim().replace(bulletPrefixRe, "").trim();
        const parts = labelPart.split("/").map((p) => p.trim()).filter(Boolean);
        if (parts.length === 0 || !parts.every((p) => samePartySubfieldRe.test(p))) {
          allLinesValidSubfields = false;
          break;
        }
      }
      const mstLinePrefix = linesAfterBuyer[linesAfterBuyer.length - 1]
        .trim()
        .replace(bulletPrefixRe, "")
        .trim();
      if (mstLinePrefix && !/^[-•*+,(;:|]+$/.test(mstLinePrefix)) {
        allLinesValidSubfields = false;
      }
    }

    if (!hasLaterSellerMarker && allLinesValidSubfields) {
      claimedBuyerHeadingPositions.add(lastBuyerAbsPos);
      return true;
    }
    return false;
  };

  const isFalseVietnameseTinMatch = (matchIndex, matchText) => {
    const tinMatch =
      /^[\s([,;:|]*(?:(?:buyer|customer|seller|supplier|vendor)[ \t]+)?(tin)(?![A-Za-zÀ-ỹĐđ])/i.exec(
        matchText
      );
    if (!tinMatch) return false;
    // Lowercase/mixed-case `tin` / `Tin` in Vietnamese prose (`nhắn tin`, `Thông tin:`) is never English `TIN`
    if (tinMatch[1] !== "TIN") return true;
    const lineStart = combined.lastIndexOf("\n", matchIndex) + 1;
    const leadingSepLen = /^[\s([,;:|]/.test(matchText) ? 1 : 0;
    const beforeTin = combined.slice(Math.max(lineStart, matchIndex + leadingSepLen - 24), matchIndex + leadingSepLen);
    return /(?:thông|nhắn|bản|đưa|báo|nhận|gửi|tổng|cổng|mẩu|nguồn)[ \t]+$/i.test(beforeTin);
  };

  const mstContinuationAmountFollowRe =
    /^[ \t]{0,4}(?:VNĐ|VND|₫|đ(?!\/c(?![A-Za-zÀ-ỹĐđ]))|đồng|dong|k|thousand|nghìn|ngàn|nghin|ngan|triệu|trieu|tr|million|mn|m|tỷ|tỉ|ty|ti|billion|bn|b|USD|EUR|euros?|(?:US[ \t]+)?dollars?|(?:US|A|C|S|HK|NZ)?\$|€|£|¥)(?![A-Za-z0-9À-ỹĐđ])/i;

  let m;
  while ((m = labeledMstRe.exec(combined)) !== null) {
    if (isFalseVietnameseTinMatch(m.index, m[0])) continue;
    const preRole = (m[1] || "").trim().toLowerCase();
    const postRole = (m[2] || "").trim().toLowerCase();
    const rawCodeTokens = m[3].match(mstSingleTokenRe) || [];
    const validCodes = [];
    let searchCursor = m.index + m[0].indexOf(m[3]);
    let effectiveMatchEnd = m.index;
    for (let ti = 0; ti < rawCodeTokens.length; ti += 1) {
      const rawCode = rawCodeTokens[ti];
      const tokPos = combined.indexOf(rawCode, searchCursor);
      const tokEnd = tokPos >= 0 ? tokPos + rawCode.length : m.index + m[0].length;
      if (tokPos >= 0) searchCursor = tokEnd;
      // For continuation tokens after the first MST (e.g. across a newline/comma):
      // - Token followed immediately by a currency/scale suffix (`MST: 0101234567, 1200000000 VND`) is a monetary amount, NOT a second MST
      // - `07x`/`08x`/`09x` are strictly Vietnamese phone numbers (province MST prefixes stop at 64) -> ignore
      // - `03[2-9]`/`05[2689]` (10 digits = 3-digit prefix + 7 digits) overlap mobile & province 03/05 MST -> route to `hasUnparsedTaxCode` WARN (never false HOLD)
      if (ti > 0) {
        if (tokPos >= 0 && mstContinuationAmountFollowRe.test(combined.slice(tokEnd, tokEnd + 32))) {
          continue;
        }
        if (/^0[789]\d{8}$/.test(rawCode)) continue;
        if (/^0(?:3[2-9]|5[2689])\d{7}$/.test(rawCode)) {
          hasAmbiguousMstContinuation = true;
          continue;
        }
      }
      const normalizedRawCode = /^\d{13}$/.test(rawCode)
        ? `${rawCode.slice(0, 10)}-${rawCode.slice(10)}`
        : rawCode;
      try {
        const validCode = validateTaxCode(normalizedRawCode);
        validCodes.push(validCode);
        matchedTaxDigitSpans.add(validCode.replace(/\D/g, ""));
        if (tokEnd > effectiveMatchEnd) effectiveMatchEnd = tokEnd;
      } catch {
        // skip invalid token
      }
    }
    if (validCodes.length === 0) continue;
    matchedTaxRanges.push([m.index, Math.max(effectiveMatchEnd, m.index + 1)]);

    const isExplicitSeller =
      /^(?:seller|supplier|vendor)$/.test(preRole) ||
      /^(?:(?:bên|người)[ \t]+bán(?:[ \t]+hàng)?|ncc|nhà[ \t]+cung[ \t]+cấp|(?:(?:công[ \t]+ty|đơn[ \t]+vị)[ \t]+)?chúng[ \t]+tôi|our[ \t]+company)$/.test(
        postRole
      );
    let isBuyer =
      /^(?:buyer|customer)$/.test(preRole) ||
      /^(?:(?:bên|người)[ \t]+mua(?:[ \t]+hàng)?|khách[ \t]+hàng)$/.test(postRole);

    // Screen a bare `CCCD` label ONLY when it has household-business (`HKD`/`hộ kinh doanh`) context or an explicit seller role,
    // and NEVER when preceded by a signatory/personal-ID label (`Người đại diện`, `Giám đốc`, `representative`, etc.).
    const isBareCccdLabel =
      /^[\s([,;:|]*(?:(?:buyer|customer|seller|supplier|vendor)[ \t]+)?cccd(?![ \t]*\/[ \t]*(?:mst|msdn|m[ãa][ \t]+s[ốo]))/i.test(
        m[0]
      );
    if (isBareCccdLabel) {
      const lineStart = combined.lastIndexOf("\n", m.index) + 1;
      const sameLineBefore = combined.slice(Math.max(lineStart, m.index - 80), m.index);
      const personalLabelRe =
        /(?:người[ \t]+đại[ \t]+diện|đại[ \t]+diện|giám[ \t]+đốc|chủ[ \t]+tịch|kế[ \t]+toán|liên[ \t]+hệ|người[ \t]+ký|\bsignatory\b|\brepresentative\b|\bdirector\b)/i;
      const hkdContextSlice = combined.slice(Math.max(0, m.index - 80), Math.min(combined.length, m.index + m[0].length + 40));
      const hasHkdContext =
        postRole === "hkd" ||
        /(?:\bhkd\b|hộ[ \t]+kinh[ \t]+doanh|ho[ \t]+kinh[ \t]+doanh|chủ[ \t]+hộ|cá[ \t]+nhân[ \t]+kinh[ \t]+doanh)/i.test(
          hkdContextSlice
        );
      if (personalLabelRe.test(sameLineBefore) || (!hasHkdContext && !isExplicitSeller)) {
        continue;
      }
    }

    if (!preRole && !postRole && isUnderUnclaimedBuyerHeading(m.index, m[0])) {
      isBuyer = true;
    }

    for (const validCode of validCodes) {
      rawTaxCandidates.push({
        code: validCode,
        role: isExplicitSeller ? "seller" : isBuyer ? "buyer" : "unlabeled",
      });
    }
  }

  // 1a-2. Spaced or dotted labeled tax codes (`Mã số thuế: 0 3 0 9 9 9 8 8 8 8`, `MST: 0309 998 888`)
  const spacedMstRe = new RegExp(
    `(?:^|[\\s([,;:|])(?:(buyer|customer|seller|supplier|vendor)[ \\t]{1,4})?${mstBaseLabel}(?:[ \\t]{0,4}\\/[ \\t]{0,4}${mstBaseLabel})?(?:[ \\t]{1,4}(?:(?:của|of)[ \\t]{1,4})?((?:bên|người)[ \\t]{1,4}(?:bán|mua)(?:[ \\t]{1,4}hàng)?|khách[ \\t]{1,4}hàng|NCC|nhà[ \\t]{1,4}cung[ \\t]{1,4}cấp|DN|doanh[ \\t]{1,4}nghiệp|HKD|(?:công[ \\t]{1,4}ty|đơn[ \\t]{1,4}vị)(?:[ \\t]{1,4}chúng[ \\t]{1,4}tôi)?|chúng[ \\t]{1,4}tôi|(?:our[ \\t]{1,4})?company))?(?:[ \\t]{0,4}\\([^)\\n]{1,32}\\))?[ \\t]{0,8}(?:[:#—–-][ \\t]{0,8}|(?:là|is)[ \\t]{1,4})?((?:\\d[ .]?){9,12}\\d)(?!\\d)`,
    "gi"
  );
  while ((m = spacedMstRe.exec(combined)) !== null) {
    if (isFalseVietnameseTinMatch(m.index, m[0])) continue;
    const startIdx = m.index;
    const endIdx = m.index + m[0].length;
    if (matchedTaxRanges.some(([s, e]) => startIdx < e && endIdx > s)) continue;
    const rawSpaced = m[3];
    if (!/[ .]/.test(rawSpaced)) continue;
    const collapsed = rawSpaced.replace(/[ .]/g, "");
    if (!/^(?:\d{10}|\d{12}|\d{13})$/.test(collapsed)) continue;
    const normalized = collapsed.length === 13 ? `${collapsed.slice(0, 10)}-${collapsed.slice(10)}` : collapsed;
    let validCode;
    try {
      validCode = validateTaxCode(normalized);
    } catch {
      continue;
    }
    matchedTaxDigitSpans.add(validCode.replace(/\D/g, ""));
    matchedTaxRanges.push([startIdx, endIdx]);
    const preRole = (m[1] || "").trim().toLowerCase();
    const postRole = (m[2] || "").trim().toLowerCase();
    const isExplicitSeller =
      /^(?:seller|supplier|vendor)$/.test(preRole) ||
      /^(?:(?:bên|người)[ \t]+bán(?:[ \t]+hàng)?|ncc|nhà[ \t]+cung[ \t]+cấp|(?:(?:công[ \t]+ty|đơn[ \t]+vị)[ \t]+)?chúng[ \t]+tôi|our[ \t]+company)$/.test(
        postRole
      );
    let isBuyer =
      /^(?:buyer|customer)$/.test(preRole) ||
      /^(?:(?:bên|người)[ \t]+mua(?:[ \t]+hàng)?|khách[ \t]+hàng)$/.test(postRole);
    const isBareCccdSpaced =
      /^[\s([,;:|]*(?:(?:buyer|customer|seller|supplier|vendor)[ \t]+)?cccd(?![ \t]*\/[ \t]*(?:mst|msdn|m[ãa][ \t]+s[ốo]))/i.test(
        m[0]
      );
    if (isBareCccdSpaced) {
      const lineStart = combined.lastIndexOf("\n", startIdx) + 1;
      const sameLineBefore = combined.slice(Math.max(lineStart, startIdx - 80), startIdx);
      const personalLabelRe =
        /(?:người[ \t]+đại[ \t]+diện|đại[ \t]+diện|giám[ \t]+đốc|chủ[ \t]+tịch|kế[ \t]+toán|liên[ \t]+hệ|người[ \t]+ký|\bsignatory\b|\brepresentative\b|\bdirector\b)/i;
      const hkdContextSlice = combined.slice(Math.max(0, startIdx - 80), Math.min(combined.length, endIdx + 40));
      const hasHkdContext =
        postRole === "hkd" ||
        /(?:\bhkd\b|hộ[ \t]+kinh[ \t]+doanh|ho[ \t]+kinh[ \t]+doanh|chủ[ \t]+hộ|cá[ \t]+nhân[ \t]+kinh[ \t]+doanh)/i.test(
          hkdContextSlice
        );
      if (personalLabelRe.test(sameLineBefore) || (!hasHkdContext && !isExplicitSeller)) {
        continue;
      }
    }
    if (!preRole && !postRole && isUnderUnclaimedBuyerHeading(startIdx, m[0])) {
      isBuyer = true;
    }
    rawTaxCandidates.push({
      code: validCode,
      role: isExplicitSeller ? "seller" : isBuyer ? "buyer" : "unlabeled",
    });
  }

  // 1b. Standalone 13-digit Vietnamese branch MST (`XXXXXXXXXX-XXX`), skipping phone/fax/account numbers (`Hotline: 0901234567-101`, `TK: ...`)
  const phoneOrAccountLabelRe =
    /(?:^|[\s([,;:|])(?:sđt|đt|dđ|điện[ \t]+thoại|di[ \t]+động|tel|phone|mobile|hotline|fax|zalo|stk|tk|tài[ \t]+khoản|account)(?![A-Za-zÀ-ỹĐđ])/i;
  const branchMstRe = /(?:^|[^\d])(\d{10}-\d{3})(?![\d-])/g;
  while ((m = branchMstRe.exec(combined)) !== null) {
    if (/^0[789]\d{8}-/.test(m[1])) continue;
    const numStart = m.index + (/^[^\d]/.test(m[0]) ? 1 : 0);
    const lineStart = combined.lastIndexOf("\n", numStart) + 1;
    const beforeBranch = combined.slice(Math.max(lineStart, numStart - 32), numStart);
    if (phoneOrAccountLabelRe.test(beforeBranch)) continue;
    let validCode;
    try {
      validCode = validateTaxCode(m[1]);
    } catch {
      continue;
    }
    matchedTaxDigitSpans.add(validCode.replace(/\D/g, ""));
    rawTaxCandidates.push({ code: validCode, role: "unlabeled" });
  }

  // Order-independent resolution: explicit seller role wins; otherwise any buyer-classified MST is excluded from supplier screening
  const explicitSellerCodes = new Set(
    rawTaxCandidates.filter((c) => c.role === "seller").map((c) => c.code)
  );
  const buyerRoleCodes = new Set(
    rawTaxCandidates
      .filter((c) => c.role === "buyer" && !explicitSellerCodes.has(c.code))
      .map((c) => c.code)
  );

  const taxCodes = [];
  const seenTaxCodes = new Set();
  const buyerTaxCodes = [];
  const seenBuyerTaxCodes = new Set();

  for (const cand of rawTaxCandidates) {
    if (buyerRoleCodes.has(cand.code)) {
      if (seenBuyerTaxCodes.has(cand.code)) continue;
      if (buyerTaxCodes.length >= maxItems) {
        entitiesTruncated = true;
        continue;
      }
      seenBuyerTaxCodes.add(cand.code);
      buyerTaxCodes.push(cand.code);
    } else {
      if (seenTaxCodes.has(cand.code)) continue;
      if (taxCodes.length >= maxItems) {
        entitiesTruncated = true;
        continue;
      }
      seenTaxCodes.add(cand.code);
      taxCodes.push(cand.code);
    }
  }

  // 2. Canonical ELI/AKN URIs (`vn/{doc_type}/{year}/{slug}`)
  const canonicalUris = [];
  const seenUris = new Set();
  const uriRe = /\b(vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*)\b/gi;
  while ((m = uriRe.exec(combined)) !== null) {
    const candidate = m[1].toLowerCase();
    if (!seenUris.has(candidate) && isValidCanonicalUri(candidate)) {
      if (canonicalUris.length >= maxItems) {
        entitiesTruncated = true;
        continue;
      }
      seenUris.add(candidate);
      canonicalUris.push(candidate);
    }
  }

  // 3. Vietnamese Statutory Citations & VBHN references (lookbehind-free)
  const citations = [];
  const seenCitations = new Set();
  const docNumRe =
    /(?:^|[^\d])(\d{1,5}\/\d{4}\/(?:QH\d{1,2}|N[ĐD]-CP|TT-[A-ZĐ0-9-]{2,24}|TTLT-[A-ZĐ0-9-]{2,36}|Q[ĐD]-[A-ZĐ0-9-]{2,24}|NQ-[A-ZĐ0-9-]{2,24}|PL-[A-ZĐ0-9-]{2,24}|CT-[A-ZĐ0-9-]{2,24}|VBHN-[A-ZĐ0-9-]{2,24}|UBTVQH\d{1,2}|L-CTN)|\d{1,5}\/(?:VBHN|Q[ĐD]|CT|NQ)-[A-ZĐ0-9-]{2,24})(?![A-Za-z0-9ĐđÀ-ỹ]|-[A-Za-z0-9ĐđÀ-ỹ])/gi;
  const leadingArticleRe =
    /(?:Điểm[ \t]{1,4}[a-zđ][ \t]{1,4})?(?:Khoản[ \t]{1,4}\d{1,3}[a-z]?[ \t]{1,4})?Điều[ \t]{1,4}\d{1,4}[a-z]?/gi;

  let prevDocEnd = 0;
  while ((m = docNumRe.exec(combined)) !== null) {
    const rawDocNum = m[1];
    const citedDocNumber = rawDocNum.replace(/-+$/, "");
    const fullMatch = m[0];
    const leadingOffset = fullMatch.length - rawDocNum.length;
    const docStart = m.index + leadingOffset;
    const docEnd = docStart + citedDocNumber.length;
    // Start window strictly after the previous citation so earlier articles never bleed into later statutes
    const beforeWindow = combined.slice(Math.max(prevDocEnd, docStart - 90), docStart);
    const afterWindow = combined.slice(docEnd, Math.min(combined.length, docEnd + 50));
    prevDocEnd = docEnd;

    const citedArticles = [];
    const lastSentenceBreak = Math.max(
      beforeWindow.lastIndexOf("\n"),
      beforeWindow.lastIndexOf(";"),
      beforeWindow.lastIndexOf(".")
    );
    const localBefore =
      lastSentenceBreak >= 0 ? beforeWindow.slice(lastSentenceBreak + 1) : beforeWindow;
    const leadMatches = localBefore.match(leadingArticleRe);
    if (leadMatches && leadMatches.length > 0) {
      for (const art of leadMatches) {
        const cleanArt = art.trim();
        if (cleanArt && !citedArticles.includes(cleanArt)) {
          citedArticles.push(cleanArt);
        }
      }
    } else {
      const trailMatch = afterWindow.match(
        /^[ \t]{0,4}(?:,|tại|\()?[ \t]{0,4}((?:Điểm[ \t]{1,4}[a-zđ][ \t]{1,4})?(?:Khoản[ \t]{1,4}\d{1,3}[a-z]?[ \t]{1,4})?Điều[ \t]{1,4}\d{1,4}[a-z]?)(?=\s|[).,;:\n!?]|$)/i
      );
      if (trailMatch) {
        const afterArticle = afterWindow.slice(trailMatch.index + trailMatch[0].length);
        const belongsToNextStatute =
          /^[ \t]{1,4}(?:(?:của|thuộc|tại)[ \t]{1,4})?(?:Luật|Nghị[ \t]{1,4}định|Thông[ \t]{1,4}tư|Quyết[ \t]{1,4}định|Nghị[ \t]{1,4}quyết|Pháp[ \t]{1,4}lệnh|Bộ[ \t]{1,4}luật|\d{1,5}\/\d{4}\/)/i.test(
            afterArticle
          );
        if (!belongsToNextStatute) {
          citedArticles.push(trailMatch[1].trim());
        }
      }
    }

    if (citedArticles.length === 0) {
      citedArticles.push("");
    }

    const claimText = extractEnclosingClause(combined, docStart, docEnd, 600);
    const normalizedClaimKey = claimText.trim().replace(/\s+/g, " ").toLowerCase();
    for (const citedArticle of citedArticles) {
      const key = `${citedDocNumber.toLowerCase()}|${citedArticle.toLowerCase()}|${normalizedClaimKey}`;
      if (!seenCitations.has(key)) {
        if (citations.length >= maxItems) {
          entitiesTruncated = true;
          continue;
        }
        seenCitations.add(key);
        citations.push({
          raw: citedArticle ? `${citedArticle} ${citedDocNumber}` : citedDocNumber,
          claimText,
          citedDocNumber,
          citedArticle,
          isVbhn: isConsolidatedVbhn(citedDocNumber),
        });
      }
    }
  }

  // 4. DVCQG TTHC Procedure Codes (`1.001193`, `1.004602`, `2.002043`, `2.002043.H26`)
  // Uses Vietnamese-aware trailing boundary so `2.002043.Hồ sơ` extracts `2.002043` instead of `2.002043.H`.
  const procedureCodes = [];
  const seenProcs = new Set();
  const procRe = /(?:^|[^A-Za-z0-9À-ỹĐđ])([1-9]\.\d{6}(?:\.[A-Z0-9]{1,8})*)(?![A-Za-z0-9À-ỹĐđ])/g;
  while ((m = procRe.exec(combined)) !== null) {
    const code = m[1];
    if (!seenProcs.has(code)) {
      if (procedureCodes.length >= maxItems) {
        entitiesTruncated = true;
        continue;
      }
      seenProcs.add(code);
      procedureCodes.push(code);
    }
  }

  // 5. Vietnam HS Codes (`8517.13.00`, `0901.21.10`, `3304.99.30`, or labeled `HS: 85171300`)
  const hsCodes = [];
  const seenHs = new Set();
  const pushHs = (raw) => {
    // Skip bare 4-digit nomenclature years (`HS 2022`, `HS 2017`) — HS Chapter 20 headings stop at 2009
    if (/^20[1-9]\d$/.test(String(raw || "").trim())) return;
    let digits;
    try {
      digits = normalizeHsCode(raw);
    } catch {
      return;
    }
    if (seenHs.has(digits)) return;
    if (hsCodes.length >= maxItems) {
      entitiesTruncated = true;
      return;
    }
    seenHs.add(digits);
    hsCodes.push({ code: digits, formatted: formatHsCode(digits) });
  };

  // 5a. Unlabeled grouped 8-digit HS codes only (`XXXX.XX.XX`), allowing sentence-ending period
  // and skipping dotted calendar dates (`2025.07.01`); avoids false positives on decimals like `USD 1500.00`.
  const groupedHsRe = /(?:^|[^\d.])(\d{4}\.\d{2}\.\d{2})(?!\d|\.\d)/g;
  while ((m = groupedHsRe.exec(combined)) !== null) {
    if (!looksLikeDottedCalendarDate(m[1])) {
      pushHs(m[1]);
    }
  }

  // 5b. Labeled 4/6/8-digit HS codes and HS-labelled lists (`Mã HS 8517.13.00, 2008.11.10`),
  // preserving codes like `2008.11.10` (HS Chapter 20) that would otherwise look like calendar dates.
  // Subsequent list items must be dotted (`XXXX.XX[.XX]`) or 8-digit (`XXXXXXXX` / `XXXX XX XX`) so
  // trailing quantities or years (`Mã HS 8517.13.00, 1500 chiếc`) are never captured as extra HS codes.
  // Uses a monotonic O(n) continuation loop so lists with >20 items reliably trigger `entitiesTruncated`.
  const labeledHsHeadRe =
    /(?:^|[\s([,;:|])(?:M[ãa][ \t]{1,4}HS|HS(?:[ \t]{1,4}(?:codes?|tariff))?)[ \t]{0,8}(?:[:#—–-][ \t]{0,8})?(\d{4} \d{2} \d{2}|\d{4}(?:\.?\d{2}){0,2})(?!\d)/gi;
  const labeledHsContinuationRe =
    /^[ \t]{0,4}(?:[,;/&]|và|and)[ \t]{0,4}(\d{4} \d{2} \d{2}|\d{4}\.\d{2}(?:\.\d{2})?|\d{8})(?!\d)/i;
  while ((m = labeledHsHeadRe.exec(combined)) !== null) {
    pushHs(m[1]);
    let cursor = m.index + m[0].length;
    while (cursor < combined.length) {
      const nextMatch = labeledHsContinuationRe.exec(combined.slice(cursor, cursor + 32));
      if (!nextMatch) break;
      pushHs(nextMatch[1]);
      cursor += nextMatch[0].length;
    }
    labeledHsHeadRe.lastIndex = cursor;
  }

  // 6. Mentioned FTA regimes in email appearance order (`EVFTA`, `ATIGA`, `CPTPP`, `AKFTA`, `VN-EAEU` -> `VN_EAEU`, ...)
  const ftaHits = [];
  const upperCombined = combined.toUpperCase();
  for (const regime of FTA_REGIME_TOKENS) {
    const pattern = regime === "VN_EAEU" ? "\\bVN[-_ ]EAEU\\b" : `\\b${regime}\\b`;
    const hit = new RegExp(pattern).exec(upperCombined);
    if (hit) {
      ftaHits.push({ regime, index: hit.index });
    }
  }
  ftaHits.sort((a, b) => a.index - b.index);
  const ftaRegimes = ftaHits.map((h) => h.regime);

  // 7. VND Invoice Amounts (`6.500.000 VNĐ`, `12 000 000 VNĐ`, `6.500.000đ`, `VND 6,500,000`, `6tr5`, `6,5tr`, `1,2 tỷ`)
  const invoiceAmountsVnd = [];
  const seenAmounts = new Set();
  const amountOccurrences = [];
  let runningMaxAmountVnd = null;
  const numericSpan = (matchObj, rawNum, searchEnd = matchObj[0].length) => {
    const slice = matchObj[0].slice(0, searchEnd);
    const pos = rawNum ? slice.lastIndexOf(rawNum) : -1;
    if (pos >= 0) {
      return [matchObj.index + pos, matchObj.index + pos + rawNum.length];
    }
    const lead = /^[\s([,;:|]/.test(matchObj[0]) || /^[^\dA-Za-zÀ-ỹĐđ₫]/.test(matchObj[0]) ? 1 : 0;
    return [matchObj.index + lead, matchObj.index + matchObj[0].length];
  };
  const pushAmount = (val, span = null) => {
    if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) {
      return;
    }
    if (runningMaxAmountVnd === null || val > runningMaxAmountVnd) {
      runningMaxAmountVnd = val;
    }
    if (Array.isArray(span) && span.length === 2 && span[0] >= 0 && span[1] > span[0]) {
      const [spanStart, spanEnd] = span;
      const overlapping = amountOccurrences.filter((o) => o.start < spanEnd && spanStart < o.end);
      if (overlapping.length > 0) {
        // Fail-closed: if multiple parsers match the same span (e.g. `3.000k VNĐ` parsed as 3,000 by English-scaled
        // and 3,000,000 by Vietnamese dot-thousands), keep the higher VND value rather than first-writer-wins.
        for (const entry of overlapping) {
          if (val > entry.amount) entry.amount = val;
        }
      } else if (amountOccurrences.length < 100) {
        amountOccurrences.push({
          amount: val,
          start: spanStart,
          end: spanEnd,
          inSubject: subjectEndOffset > 0 && spanEnd <= subjectEndOffset,
        });
      } else {
        entitiesTruncated = true;
      }
    }
    if (seenAmounts.has(val)) return;
    if (invoiceAmountsVnd.length >= maxItems) {
      entitiesTruncated = true;
      return;
    }
    seenAmounts.add(val);
    invoiceAmountsVnd.push(val);
  };

  const hasInvoiceContext =
    /(?:hóa[ \t]{1,4}đơn|hoa[ \t]{1,4}don|thanh[ \t]{1,4}toán|thanh[ \t]{1,4}toan|chuyển[ \t]{1,4}khoản|chuyen[ \t]{1,4}khoan|đặt[ \t]{1,4}cọc|dat[ \t]{1,4}coc|\be-?invoice\b|\binvoice\b|\bpayment\b)/i.test(
      combined
    );

  const fxCodePat = `(?:(?:${FX_ISO_CODES_PAT}|euros?|(?:(?:US|U\\.S\\.|Australian|Canadian|Singapore|Hong[ \\t]+Kong)[ \\t]+)?dollars?|pounds?|yen|yuan)(?![A-Za-z0-9À-ỹĐđ])|(?:US|A|C|S|HK|NZ)?\\$|€|£|¥|đô(?:[ \\t]{1,4}(?:la|Mỹ)|(?![ \\t]{1,4}(?:thị|đốc|vật|hộ|thành|sát|lương)))(?![A-Za-zÀ-ỹĐđ]))`;
  const fxPrefixPat = `(?:(?:US|A|C|S|HK|NZ)?\\$|€|£|¥|(?:${FX_ISO_CODES_CASE_INSENSITIVE_PAT})(?![A-Za-zÀ-ỹĐđ])|RON(?![A-Za-zÀ-ỹĐđ])(?![ \\t]{0,4}9\\d(?!(?:\\d|[.,]\\d)))|CAD(?![A-Za-zÀ-ỹĐđ])(?![ \\t]{0,4}(?:19|20)\\d{2}(?!(?:\\d|[.,]\\d)))|HKD(?![A-Za-zÀ-ỹĐđ])(?![ \\t]{0,4}\\)?[ \\t]{0,4}(?::[ \\t]{0,4})?\\d{10,12}(?!\\d)))`;
  const fxUpperOnlyPrefixPat = `(?:(?:TRY|PEN)(?![A-Za-zÀ-ỹĐđ])|${FX_AMD_GUARDED_PAT}|PHP(?![A-Za-zÀ-ỹĐđ])(?![ \\t]{0,4}\\d{1,2}\\.\\d{1,2}(?!(?:\\d|[.,]\\d))))`;
  const fxLookahead = `(?![ \\t]{0,4}${fxCodePat})`;
  let hasLabeledForeignCurrency = false;

  // Detect document/table unit declarations (`Đơn vị tính: 1.000 đồng`, `ĐVT: nghìn đồng. Tổng cộng: 12.500`, `Unit: thousand VND, Total: 12,500`)
  // and standalone table column unit headers (`Thành tiền (nghìn đồng)`, `Đơn vị tính (nghìn đồng)`) with no number on that line.
  const strictUnitHeaderPrefixPat =
    "(?:(?:Đơn[ \\t]{1,4}vị[ \\t]{1,4}tính|Don[ \\t]{1,4}vi[ \\t]{1,4}tinh|ĐVT|DVT)(?:[ \\t]{0,4}:[ \\t]{0,4}|[ \\t]{1,4})|(?:Đơn[ \\t]{1,4}vị|Unit)[ \\t]{0,4}:[ \\t]{0,4})";
  const unitDeclValPat = `(?:(?:thousand|million|mn|billion|bn|nghìn|ngàn|nghin|ngan|triệu|trieu|tỷ|tỉ|ty|ti)[ \\t]{1,4})?(?:(?:US|A|C|S|HK|NZ)?\\$|€|£|¥|${FX_ISO_CODES_PAT}|euros?|(?:US[ \\t]+)?dollars?|đô(?:[ \\t]{1,4}(?:la|Mỹ))?)|(?:tỷ|tỉ|ty|ti|billion|bn|triệu|trieu|million|mn|1[.,]?000[.,]?000|nghìn|ngàn|nghin|ngan|thousand|1[.,]?000)(?:[ \\t]{0,4}(?:đồng|dong|vnđ|vnd|₫|đ))?`;
  const unitDeclRe = new RegExp(
    `(?:^|[\\s([,;:|])${strictUnitHeaderPrefixPat}(${unitDeclValPat})(?=$|[\\r\\n.,;)|\\t]|(?:[ \\t]{1,4}(?:Tổng|Giá|Số|Thành|Total|Invoice|Grand|Sub|Payment|Amount|Hóa|MST)))`,
    "gi"
  );
  const unitDeclRanges = [];
  const tableScaledUnits = new Map();
  let unparsedUnitHeaderWithScale = false;
  while ((m = unitDeclRe.exec(combined)) !== null) {
    const parsedUnit = parseUnitScaleMultiplier(m[1]);
    if (parsedUnit.recognized && parsedUnit.fx) {
      hasLabeledForeignCurrency = true;
      unitDeclRanges.push([m.index, m.index + m[0].length]);
    } else if (parsedUnit.recognized && parsedUnit.multiplier > 1) {
      tableScaledUnits.set(parsedUnit.multiplier, parsedUnit);
      unitDeclRanges.push([m.index, m.index + m[0].length]);
    }
  }

  // Standalone table column unit headers (`Thành tiền (nghìn đồng)`, `Thành tiền (nghìn đồng)\tGhi chú`, `Đơn vị tính (nghìn đồng)`)
  const columnUnitHeaderRe =
    /(?:^|[\s([,;:|])(?:Đơn[ \t]{1,4}vị(?:[ \t]{1,4}tính)?|Don[ \t]{1,4}vi(?:[ \t]{1,4}tinh)?|ĐVT|DVT|Unit|Thành[ \t]{1,4}tiền|Số[ \t]{1,4}tiền|Đơn[ \t]{1,4}giá|Giá[ \t]{1,4}trị(?:[ \t]{1,4}(?:hóa[ \t]{1,4}đơn|thanh[ \t]{1,4}toán))?|Tổng[ \t]{1,4}(?:cộng|tiền|giá[ \t]{1,4}trị|thanh[ \t]{1,4}toán)|Amount|Total|Price|Value)[ \t]{0,4}\(([^)\r\n]{1,32})\)(?=[ \t]*(?:[\r\n|;]|$)|[ ]*\t)/gi;
  while ((m = columnUnitHeaderRe.exec(combined)) !== null) {
    const parsedUnit = parseUnitScaleMultiplier(m[1]);
    if (parsedUnit.recognized && parsedUnit.fx) {
      hasLabeledForeignCurrency = true;
      unitDeclRanges.push([m.index, m.index + m[0].length]);
    } else if (parsedUnit.recognized && parsedUnit.multiplier > 1) {
      tableScaledUnits.set(parsedUnit.multiplier, parsedUnit);
      unitDeclRanges.push([m.index, m.index + m[0].length]);
    }
  }

  let textForAmountScan = combined;
  if (unitDeclRanges.length > 0) {
    unitDeclRanges.sort((a, b) => a[0] - b[0]);
    const parts = [];
    let cursor = 0;
    for (const [start, end] of unitDeclRanges) {
      if (start > cursor) parts.push(combined.slice(cursor, start));
      if (end > cursor) {
        parts.push(" ".repeat(end - Math.max(start, cursor)));
        cursor = end;
      }
    }
    if (cursor < combined.length) parts.push(combined.slice(cursor));
    textForAmountScan = parts.join("");
  }

  // If any remaining strict unit header starts with an unparsed scale token (stopping at `.`/`,`/`;`), fail closed as ambiguous
  const remainingUnitHeaderRe = new RegExp(
    `(?:^|[\\s([,;:|])${strictUnitHeaderPrefixPat}([^\\r\\n.,;()|\\t]{1,32})`,
    "gi"
  );
  while ((m = remainingUnitHeaderRe.exec(textForAmountScan)) !== null) {
    const valTrim = m[1].trim();
    if (/^(?:nghìn|ngàn|triệu|tỷ|tỉ|thousand|million|billion|1[.,]?000(?:[.,]?000)?)(?![A-Za-z0-9À-ỹĐđ])/i.test(valTrim)) {
      unparsedUnitHeaderWithScale = true;
      break;
    }
  }

  const ambiguousTableUnitScale = tableScaledUnits.size > 1 || unparsedUnitHeaderWithScale;
  const tableUnitScale =
    !ambiguousTableUnitScale && tableScaledUnits.size === 1
      ? [...tableScaledUnits.values()][0]
      : null;

  // Bank-account label guard shared by BOTH suffix (`STK: 19036812345678 VND`) and prefix (`Số tài khoản (VND): 19036812345678`)
  const bankAccountPrefixRe =
    /(?:số[ \t]{1,4}tài[ \t]{1,4}khoản|tài[ \t]{1,4}khoản|\bstk\b|\btk\b|\baccount(?:[ \t]{1,4}(?:no\.?|number|#))?|\bacc(?:t)?\.?(?:[ \t]{1,4}no\.?)?|\biban\b)[ \t]{0,8}(?:ngân[ \t]{1,4}hàng[ \t]{0,8})?(?:\([^)\r\n]{1,16}\)[ \t]{0,4})?[:#—–-]?[ \t]{0,4}\(?[ \t]{0,4}$/i;

  // Single-separator consistent grouping (`6.500.000`, `6,500,000`, `12 000 000`) — never mixes separators across adjacent numbers (`SL 10 500.000đ` -> `500,000`)
  const consistentGroupedPat = "\\d{1,3}(?:(?:\\.\\d{3}){1,5}|(?:,\\d{3}){1,5}|(?: \\d{3}){1,5})";

  const allScaleSuffixesPat =
    "(?:k|thousand|nghìn|ngàn|nghin|ngan|triệu|trieu|tr|million|mn|m|tỷ|tỉ|ty|ti|billion|bn|b)";

  let maxAmbiguousScaledAmountVnd = null;
  const recordAmbiguousAmount = (upperVnd) => {
    if (typeof upperVnd === "number" && Number.isFinite(upperVnd) && upperVnd > 0) {
      if (maxAmbiguousScaledAmountVnd === null || upperVnd > maxAmbiguousScaledAmountVnd) {
        maxAmbiguousScaledAmountVnd = upperVnd;
      }
    }
  };
  const recordAmbiguousDotThousands = (rawNum, mult) => {
    if (mult >= 1_000 && /^\d{1,3}(?:\.\d{3}){1,5}$/.test(rawNum)) {
      const vnVal = parseScaledVietnameseNumber(rawNum);
      if (vnVal !== null) {
        recordAmbiguousAmount(Math.round(vnVal * mult));
      }
    }
  };
  const recordAmbiguousCommaThousands = (rawNum, mult) => {
    if (mult >= 1_000_000 && /^\d{1,3}(?:,\d{3}){1,5}$/.test(rawNum)) {
      const intVal = Number(rawNum.replaceAll(",", ""));
      if (Number.isFinite(intVal) && intVal > 0) {
        recordAmbiguousAmount(Math.round(intVal * mult));
      }
    }
  };

  // 7a. Suffix currency (`6.500.000 VNĐ`, `12 000 000 VNĐ`, `6,500,000.00 VND`, `6.500.000đ`, `12.000.000 đồng`, `12.000.000 dong`),
  // excluding compound words like `đồng thời` / `đồng ý`, address abbreviations (`Đ/c`, ungrouped + ` Đ. <Street>`),
  // leading-zero phone numbers, ungrouped bank account numbers, and matched MST tax codes.
  // Repetition bounded to `{1,5}` so scans remain strictly O(n) linear even on crafted digit-group inputs.
  const fullVndRe = new RegExp(
    `(?:^|[^\\d])(${consistentGroupedPat}|\\d{5,15})(?:[.,]\\d{2})?[ \\t]{0,4}(VNĐ|VND|₫|đ(?!\\/c(?![A-Za-zÀ-ỹĐđ]))|đồng(?![ \\t]{1,4}(?:thời|ý|bộ|hành|nghiệp|tình|thuận))|dong(?![ \\t]{1,4}(?:thoi|y|bo|hanh|nghiep|tinh|thuan)))(?![A-Za-z0-9À-ỹĐđ])`,
    "gi"
  );
  while ((m = fullVndRe.exec(textForAmountScan)) !== null) {
    const leadingNonDigitLen = /^[^\d]/.test(m[0]) ? 1 : 0;
    const numStart = m.index + leadingNonDigitLen;
    // Guard against starting mid-number on malformed mixed separators (`6.500,000 VNĐ` -> fail-closed WARN, never 500,000)
    if (numStart >= 2 && /\d[.,]$/.test(textForAmountScan.slice(numStart - 2, numStart))) {
      const mixedPrefix = textForAmountScan.slice(Math.max(0, numStart - 16), numStart);
      const mixedHead = /(\d{1,3}(?:[.,]\d{3})*[.,])$/.exec(mixedPrefix);
      const fullMixedVal = parseVndAmountNumber((mixedHead ? mixedHead[1] : "") + m[1]);
      if (fullMixedVal !== null) recordAmbiguousAmount(fullMixedVal);
      continue;
    }
    if (/^0\d+$/.test(m[1])) continue;
    // Skip ungrouped number followed by uppercase ` Đ. <Street>` address abbreviation (e.g. `12345678 Đ. Lê Lợi`),
    // while ALWAYS accepting sentence-ending `12.000.000đ. Kính mong...`
    if (/^\d+$/.test(m[1]) && m[2] === "Đ") {
      const afterCurrency = textForAmountScan.slice(m.index + m[0].length);
      if (/^\.[ \t]{0,4}[A-Za-zÀ-ỹĐđ]/.test(afterCurrency)) continue;
    }
    const rawDigitsOnly = m[1].replace(/\D/g, "");
    if (matchedTaxDigitSpans.has(rawDigitsOnly)) continue;
    const lineStart = textForAmountScan.lastIndexOf("\n", m.index) + 1;
    const prefixBefore = textForAmountScan.slice(Math.max(lineStart, m.index - 48), numStart);
    if (/^\d+$/.test(m[1]) && bankAccountPrefixRe.test(prefixBefore)) {
      const isPaymentIntoAccount =
        /(?:thanh[ \t]+toán|chuyển[ \t]+khoản|chuyển|nộp)[ \t]+vào[ \t]+tài[ \t]+khoản[ \t]*$/i.test(
          prefixBefore
        );
      if (m[1].length <= 8 || isPaymentIntoAccount) {
        const ambVal = parseVndAmountNumber(m[1]);
        if (ambVal !== null) recordAmbiguousAmount(ambVal);
      }
      continue;
    }
    const parsed = parseVndAmountNumber(m[1]);
    if (parsed !== null) pushAmount(parsed, numericSpan(m, m[1]));
  }

  // 7b. Prefix currency (`VND 6,500,000`, `₫12,000,000`, `Số tiền (VNĐ): 12.000.000`, `VND 12 000 000`, `VNĐ: 6.500.000,00`),
  // deferring explicit scale suffixes (`M`/`mn`/`million`/`thousand`/`k`/`B`/`bn`/`billion`/`trieu`/`ty`/`nghin`) to scaled parsers and
  // skipping ungrouped bank account numbers (`Số tài khoản (VND): 19036812345678`, `STK VND: ...`), leading-zero IDs, and matched MST tax codes.
  const prefixVndRe = new RegExp(
    `(?:^|[\\s([,;:|])(?:VNĐ|VND|₫)[ \\t]{0,4}\\)?[ \\t]{0,4}(?::[ \\t]{0,4})?(${consistentGroupedPat}|\\d{5,15})(?:[.,]\\d{2})?(?![ \\t]{0,4}${allScaleSuffixesPat}(?![A-Za-z0-9À-ỹĐđ]))(?!\\d)`,
    "gi"
  );
  while ((m = prefixVndRe.exec(textForAmountScan)) !== null) {
    // Guard against truncated match on malformed mixed separators (`VND 6.500,000`, `VND 6,500.000` -> fail-closed WARN, never 6,500)
    const trailingMixed = /^(?:[.,]\d{3}){1,4}(?!\d)/.exec(
      textForAmountScan.slice(m.index + m[0].length)
    );
    if (trailingMixed) {
      const fullMixedVal = parseVndAmountNumber(m[1] + trailingMixed[0]);
      if (fullMixedVal !== null) recordAmbiguousAmount(fullMixedVal);
      continue;
    }
    if (/^0\d+$/.test(m[1])) continue;
    const rawDigitsOnly = m[1].replace(/\D/g, "");
    if (matchedTaxDigitSpans.has(rawDigitsOnly)) continue;
    const lineStart = textForAmountScan.lastIndexOf("\n", m.index) + 1;
    const prefixBefore = textForAmountScan.slice(Math.max(lineStart, m.index - 48), m.index);
    if (/^\d+$/.test(m[1]) && bankAccountPrefixRe.test(prefixBefore)) {
      const isPaymentIntoAccount =
        /(?:thanh[ \t]+toán|chuyển[ \t]+khoản|chuyển|nộp)[ \t]+vào[ \t]+tài[ \t]+khoản[ \t]*$/i.test(
          prefixBefore
        );
      if (m[1].length <= 8 || isPaymentIntoAccount) {
        const ambVal = parseVndAmountNumber(m[1]);
        if (ambVal !== null) recordAmbiguousAmount(ambVal);
      }
      continue;
    }
    const parsed = parseVndAmountNumber(m[1]);
    if (parsed !== null) pushAmount(parsed, numericSpan(m, m[1]));
  }

  // 7b-2. Currency-less labeled totals (`Tổng cộng: 6.500.000,00`, `Tổng: 12000000`, `Giá trị hóa đơn: 12.000.000`,
  // `Total: 12,000,000`, `Tổng cộng: 6.500 (nghìn đồng)`, `Số tiền (triệu đồng): 1.250,5`),
  // applying recognized label/trailing/table unit-note multipliers while skipping totals that already carry an explicit VND currency suffix.
  const totalLabelPat =
    "(?:Tổng[ \\t]{1,4}cộng(?:[ \\t]{1,4}(?:số[ \\t]{1,4})?tiền(?:[ \\t]{1,4}thanh[ \\t]{1,4}toán)?)?|Tổng[ \\t]{1,4}(?:(?:số[ \\t]{1,4})?tiền|giá[ \\t]{1,4}trị)(?:[ \\t]{1,4}(?:thanh[ \\t]{1,4}toán|hợp[ \\t]{1,4}đồng|đơn[ \\t]{1,4}hàng|hóa[ \\t]{1,4}đơn))?|Tổng[ \\t]{1,4}thanh[ \\t]{1,4}toán|Tổng(?=[ \\t]{0,4}(?:\\([^)\\n]{1,48}\\)[ \\t]{0,4})?:)|Giá[ \\t]{1,4}trị(?:[ \\t]{1,4}(?:hóa[ \\t]{1,4}đơn|đơn[ \\t]{1,4}hàng|hợp[ \\t]{1,4}đồng|thanh[ \\t]{1,4}toán))?|Số[ \\t]{1,4}tiền(?:[ \\t]{1,4}(?:thanh[ \\t]{1,4}toán|hóa[ \\t]{1,4}đơn))?|Thành[ \\t]{1,4}tiền|Invoice[ \\t]{1,4}(?:total|amount|value)|(?:Grand[ \\t]{1,4}|Sub)?total(?:[ \\t]{1,4}(?:amount|due|payable|value))?|(?:Payment[ \\t]{1,4}amount|Amount[ \\t]{1,4}due))";
  const explicitVndSuffixLookahead =
    "(?![ \\t]{0,4}(?:VNĐ|VND|₫|đ(?!\\/c(?![A-Za-zÀ-ỹĐđ]))|đồng(?![ \\t]{1,4}(?:thời|ý|bộ|hành|nghiệp|tình|thuận))|dong(?![ \\t]{1,4}(?:thoi|y|bo|hanh|nghiep|tinh|thuan)))(?![A-Za-z0-9À-ỹĐđ]))";
  // Quantity-unit guard with strict Vietnamese trailing boundary and exclusions for non-quantity phrases
  // (`Đơn vị thụ hưởng`, `Đơn vị bán/mua/phát hành`, `Bộ phận kế toán`, `Bộ luật`, `Bộ Tài chính`).
  const quantityUnitSuffixPat =
    "(?:sản[ \\t]+phẩm|chiếc|cái|hộp|thùng|kg|tấn|lít|mét|m2|bộ(?![ \\t]+(?:phận|luật|tài[ \\t]+chính|công[ \\t]+thương|kế[ \\t]+hoạch))|đơn[ \\t]+vị(?![ \\t]+(?:thụ[ \\t]+hưởng|bán|mua|phát[ \\t]+hành|cung[ \\t]+cấp|nhận|ký|thanh[ \\t]+toán))|pcs|units|items|files|pages|days|months|years|records|rows|employees|users|seats)(?![A-Za-zÀ-ỹĐđ])";
  const labeledTotalVndRe = new RegExp(
    `(?:^|[\\s([,;:|])${totalLabelPat}(?:[ \\t]{0,4}\\(([^)\\n]{1,48})\\))?(?:[ \\t]{0,4}:[ \\t]{0,4}|[ \\t]{1,4}(?:(?:là|is)[ \\t]{1,4})?)(${consistentGroupedPat}(?:[.,]\\d{1,3})?|\\d{1,15}(?:[.,]\\d{1,3})?)(?![., ]?\\d)(?![ \\t]{0,4}${allScaleSuffixesPat}(?![A-Za-z0-9À-ỹĐđ]))${explicitVndSuffixLookahead}${fxLookahead}(?![ \\t]{0,4}${quantityUnitSuffixPat})(?:[ \\t]{0,4}\\(([^)\\n]{1,64})\\))?`,
    "gi"
  );
  while ((m = labeledTotalVndRe.exec(textForAmountScan)) !== null) {
    const tailCut = m[3] !== undefined ? m[0].lastIndexOf("(") : m[0].length;
    const searchSlice = tailCut >= 0 ? m[0].slice(0, tailCut) : m[0];
    const numPosInMatch = searchSlice.lastIndexOf(m[2]);
    const numStartAbs = numPosInMatch >= 0 ? m.index + numPosInMatch : m.index;
    const numEndAbs = numPosInMatch >= 0 ? numStartAbs + m[2].length : m.index + m[0].length;
    const trailingMixedTotal = /^(?:[.,]\d{3}){1,4}(?!\d)/.exec(
      textForAmountScan.slice(numEndAbs)
    );
    if (trailingMixedTotal) {
      const fullMixedVal = parseVndAmountNumber(m[2] + trailingMixedTotal[0]);
      if (fullMixedVal !== null) recordAmbiguousAmount(fullMixedVal);
      continue;
    }
    const labelUnitInfo = parseUnitScaleMultiplier(m[1] || "");
    const trailingUnitInfo = parseUnitScaleMultiplier(m[3] || "");
    const recognizedExplicit = labelUnitInfo.recognized
      ? labelUnitInfo
      : trailingUnitInfo.recognized
        ? trailingUnitInfo
        : null;
    let unitInfo;
    if (recognizedExplicit) {
      if (recognizedExplicit.fx) {
        hasLabeledForeignCurrency = true;
        continue;
      }
      unitInfo = recognizedExplicit;
    } else if (ambiguousTableUnitScale) {
      // Fail-closed: ambiguous conflicting table unit headers -> do not emit a misleading unscaled total
      continue;
    } else if (tableUnitScale) {
      unitInfo = tableUnitScale;
    } else {
      unitInfo = { recognized: false, fx: false, multiplier: 1, isEnglish: false };
    }

    const { multiplier, isEnglish } = unitInfo;
    const rawNumStr = m[2];
    const totalSpan = [numStartAbs, numEndAbs];

    if (multiplier === 1_000) {
      if (/^\d{1,3}(?:[.,]\d{3}){1,5}$/.test(rawNumStr)) {
        const intThousand = Number(rawNumStr.replace(/[.,]/g, ""));
        if (Number.isFinite(intThousand) && intThousand > 0) {
          pushAmount(Math.round(intThousand * 1_000), totalSpan);
        }
      } else if (/^\d{1,3}(?:,\d{3}){1,5}\.\d{1,3}$/.test(rawNumStr)) {
        const scaled = parseScaledEnglishNumber(rawNumStr);
        if (scaled !== null) pushAmount(Math.round(scaled * 1_000), totalSpan);
      } else {
        const scaled = parseScaledVietnameseNumber(rawNumStr);
        if (scaled !== null) pushAmount(Math.round(scaled * 1_000), totalSpan);
      }
    } else if (multiplier > 1) {
      const scaled = isEnglish
        ? parseScaledEnglishNumber(rawNumStr)
        : parseScaledVietnameseNumber(rawNumStr);
      if (scaled !== null) pushAmount(Math.round(scaled * multiplier), totalSpan);
      if (isEnglish) {
        recordAmbiguousDotThousands(rawNumStr, multiplier);
      } else {
        recordAmbiguousCommaThousands(rawNumStr, multiplier);
      }
    } else {
      // Strip optional trailing 2-digit cents on unscaled grouped-thousand VND strings (`6.500.000,00` -> `6.500.000`)
      const groupedWithCents = /^(\d{1,3}(?:[., ]\d{3}){1,5})[.,]\d{2}$/.exec(rawNumStr);
      const cleanNumStr = groupedWithCents ? groupedWithCents[1] : rawNumStr;
      const intPart = cleanNumStr.replace(/[.,]\d{2}$/, (tail, _offset, whole) =>
        /^\d{1,3}(?:[., ]\d{3}){1,5}$/.test(whole) ? tail : ""
      );
      const parsed = parseVndAmountNumber(intPart);
      if (parsed !== null) pushAmount(parsed, totalSpan);
    }
  }

  const nonMoneyCountLookahead =
    "(?![ \\t]{1,4}(?:người|khách|user|cổ[ \\t]+phiếu|cổ[ \\t]+phần|tấn|kg|lít|mét|m2|m3|ha|hecta|sản[ \\t]+phẩm|chiếc|cái|hộp|thùng|bộ(?![ \\t]+(?:phận|luật|tài[ \\t]+chính|công[ \\t]+thương|kế[ \\t]+hoạch))|đơn[ \\t]+vị(?![ \\t]+(?:thụ[ \\t]+hưởng|bán|mua|phát[ \\t]+hành|cung[ \\t]+cấp|nhận|ký|thanh[ \\t]+toán))|lượt|trang|bản|file|căn|xe|cây|con|viên|gói|chai|lon|pcs|units|items|users|shares|tons|tonnes|views|clicks|downloads|records|rows)(?![A-Za-zÀ-ỹĐđ]))";

  // 7b-2.5. Compound Vietnamese million+thousand shorthand (`12tr500k`, `12tr500k VND`, `12 triệu 500 nghìn`, `12 triệu 500k`)
  // and billion+million shorthand (`1 tỷ 200 triệu`, `1tỷ200tr`), masking matched spans so trailing `500k VND` is not double-parsed.
  const compoundRanges = [];
  const compoundMillionThousandRe = new RegExp(
    `(?:^|[^\\d.,])(\\d{1,5})[ \\t]{0,2}(?:triệu|trieu|tr)[ \\t]{0,2}(\\d{1,3})[ \\t]{0,2}(?:k|nghìn|ngàn|nghin|ngan)(?:[ \\t]{0,4}(VNĐ|VND|đồng|dong|₫|đ(?!\\/c(?![A-Za-zÀ-ỹĐđ]))))?(?![A-Za-z0-9À-ỹĐđ])${fxLookahead}`,
    "gi"
  );
  while ((m = compoundMillionThousandRe.exec(textForAmountScan)) !== null) {
    const millions = Number(m[1]);
    const thousands = Number(m[2]);
    if (Number.isFinite(millions) && Number.isFinite(thousands) && millions >= 0 && thousands >= 0 && (millions > 0 || thousands > 0)) {
      const lead = /^[^\d]/.test(m[0]) ? 1 : 0;
      const span = [m.index + lead, m.index + m[0].length];
      pushAmount(Math.round(millions * 1_000_000 + thousands * 1_000), span);
      compoundRanges.push(span);
    }
  }
  const compoundBillionMillionRe = new RegExp(
    `(?:^|[^\\d.,])(\\d{1,4})[ \\t]{0,2}(?:tỷ|tỉ)[ \\t]{0,2}(\\d{1,3})[ \\t]{0,2}(?:triệu|trieu|tr)(?:[ \\t]{0,4}(VNĐ|VND|đồng|dong|₫|đ(?!\\/c(?![A-Za-zÀ-ỹĐđ]))))?(?![A-Za-z0-9À-ỹĐđ])${fxLookahead}`,
    "gi"
  );
  while ((m = compoundBillionMillionRe.exec(textForAmountScan)) !== null) {
    const billions = Number(m[1]);
    const millions = Number(m[2]);
    if (Number.isFinite(billions) && Number.isFinite(millions) && (billions > 0 || millions > 0)) {
      const lead = /^[^\d]/.test(m[0]) ? 1 : 0;
      const span = [m.index + lead, m.index + m[0].length];
      pushAmount(Math.round(billions * 1_000_000_000 + millions * 1_000_000), span);
      compoundRanges.push(span);
    }
  }
  if (compoundRanges.length > 0) {
    compoundRanges.sort((a, b) => a[0] - b[0]);
    const parts = [];
    let cursor = 0;
    for (const [start, end] of compoundRanges) {
      if (start > cursor) parts.push(textForAmountScan.slice(cursor, start));
      if (end > cursor) {
        parts.push(" ".repeat(end - Math.max(start, cursor)));
        cursor = end;
      }
    }
    if (cursor < textForAmountScan.length) parts.push(textForAmountScan.slice(cursor));
    textForAmountScan = parts.join("");
  }

  // 7b-3. English scaled VND amounts (`6.5 million VND`, `6,5M VND`, `VND 12,5M`, `12 million đồng`, `VND12 million`,
  // `VND: 12 million`, `Amount (VND): 12 million`, `6,500 thousand VND`, `1,250M VND`, `VND 6.500M`, `1.2bn VND`, `Invoice total: 12 million`)
  const englishNumPat =
    "(?:\\d{1,3}(?:,\\d{3}){1,5}(?:\\.\\d{1,3})?|\\d{1,3}(?:\\.\\d{3}){1,5}(?:,\\d{1,2})?|\\d{1,5}(?:[.,]\\d{1,3})?)";
  const englishScaleUnitPat = "(thousand|million|billion|mn|bn|m|b|k)";
  const englishScaledVndRe = new RegExp(
    `(?:(?:^|[\\s([,;:|])(?:VNĐ|VND|₫)[ \\t]{0,4}\\)?[ \\t]{0,4}(?::[ \\t]{0,4})?(${englishNumPat})[ \\t]{0,4}${englishScaleUnitPat}(?![A-Za-z0-9À-ỹĐđ])|(?:^|[^\\d.,])(${englishNumPat})[ \\t]{0,4}${englishScaleUnitPat}[ \\t]{0,4}(?:VNĐ|VND|đồng|dong|₫|đ(?!\\/c(?![A-Za-zÀ-ỹĐđ])))(?![A-Za-z0-9À-ỹĐđ]))`,
    "gi"
  );
  const scaleToMultiplier = (unit) => {
    const u = String(unit || "").toLowerCase();
    if (u === "billion" || u === "bn" || u === "b") return 1_000_000_000;
    if (u === "thousand" || u === "k") return 1_000;
    return 1_000_000;
  };
  while ((m = englishScaledVndRe.exec(textForAmountScan)) !== null) {
    const numRaw = m[1] || m[3];
    const unit = m[2] || m[4] || "";
    const mult = scaleToMultiplier(unit);
    const val = parseScaledEnglishNumber(numRaw);
    if (val !== null) {
      pushAmount(Math.round(val * mult), numericSpan(m, numRaw));
    }
    recordAmbiguousDotThousands(numRaw, mult);
  }

  // Currency-less labeled English-scaled totals (`Invoice total: 12 million`, `Invoice total: 12M`, `Tổng cộng: 6,5M`,
  // `Tổng cộng: 1.250M`, `Total: 1.2B`, `Total amount: 6,500 thousand`) — skips lowercase `m`/`b` (meters like `Tổng: 25 m`).
  const labeledEnglishScaledRe = new RegExp(
    `(?:^|[\\s([,;:|])${totalLabelPat}(?:[ \\t]{0,4}\\(([^)\\n]{1,48})\\))?(?:[ \\t]{0,4}:[ \\t]{0,4}|[ \\t]{1,4}(?:(?:là|is)[ \\t]{1,4})?)(${englishNumPat})[ \\t]{0,4}${englishScaleUnitPat}(?![A-Za-z0-9À-ỹĐđ])${fxLookahead}${nonMoneyCountLookahead}`,
    "gi"
  );
  while ((m = labeledEnglishScaledRe.exec(textForAmountScan)) !== null) {
    const scaleTok = m[3] || "";
    const noteInfo = parseUnitScaleMultiplier(m[1] || "");
    if (noteInfo.recognized && noteInfo.fx) {
      hasLabeledForeignCurrency = true;
      continue;
    }
    const rawNum = m[2];
    const mult = scaleToMultiplier(scaleTok);
    // Lowercase single-letter `m`/`b` without an explicit VND marker:
    // - After money-specific labels (`Invoice total: 12m`, `Amount due: 12m`, `Payment amount: 12m`, `Số tiền: 12m`, `Thành tiền: 12m`)
    //   record as an ambiguous scaled figure so the audit fails closed to WARN.
    // - After generic labels like bare `Tổng: 25 m` skip as a length in metres.
    if (scaleTok === "m" || scaleTok === "b") {
      const isMoneySpecificLabel =
        /^[\s([,;:|]*(?:invoice[ \t]+(?:total|amount|value)|grand[ \t]+total|(?:sub)?total[ \t]+(?:amount|due|payable|value)|amount[ \t]+due|payment[ \t]+amount|giá[ \t]+trị(?:[ \t]+(?:hóa[ \t]+đơn|đơn[ \t]+hàng|hợp[ \t]+đồng|thanh[ \t]+toán))?|số[ \t]+tiền|thành[ \t]+tiền|tổng[ \t]+(?:cộng[ \t]+(?:số[ \t]+)?tiền|(?:số[ \t]+)?tiền|thanh[ \t]+toán))/i.test(
          m[0]
        );
      if (isMoneySpecificLabel) {
        const val = parseScaledEnglishNumber(rawNum);
        if (val !== null) {
          const upperVnd = Math.round(val * mult);
          if (maxAmbiguousScaledAmountVnd === null || upperVnd > maxAmbiguousScaledAmountVnd) {
            maxAmbiguousScaledAmountVnd = upperVnd;
          }
        }
      }
      continue;
    }
    const isVietnameseLabel = /^[\s([,;:|]*(?:tổng|giá|số|thành)/i.test(m[0]);
    const isDotThousandsShape = /^\d{1,3}(?:\.\d{3}){1,5}(?:,\d{1,2})?$/.test(rawNum);
    const scaledSpan = numericSpan(m, rawNum, Math.max(0, m[0].length - scaleTok.length));
    if (isDotThousandsShape && isVietnameseLabel) {
      const vnVal = parseScaledVietnameseNumber(rawNum);
      if (vnVal !== null) pushAmount(Math.round(vnVal * mult), scaledSpan);
    } else {
      const val = parseScaledEnglishNumber(rawNum);
      if (val !== null) {
        pushAmount(Math.round(val * mult), scaledSpan);
      }
      recordAmbiguousDotThousands(rawNum, mult);
    }
  }

  const nonMoneyCountFollowRe =
    /^[ \t]{1,4}(?:người|khách|user|cổ[ \t]+phiếu|cổ[ \t]+phần|tấn|kg|lít|mét|m2|m3|ha|hecta|sản[ \t]+phẩm|chiếc|cái|hộp|thùng|bộ(?![ \t]+(?:phận|luật|tài[ \t]+chính|công[ \t]+thương|kế[ \t]+hoạch))|đơn[ \t]+vị(?![ \t]+(?:thụ[ \t]+hưởng|bán|mua|phát[ \t]+hành|cung[ \t]+cấp|nhận|ký|thanh[ \t]+toán))|lượt|trang|bản|file|căn|xe|cây|con|viên|gói|chai|lon|pcs|units|items|users|shares|tons|tonnes|views|clicks|downloads|records|rows)(?![A-Za-zÀ-ỹĐđ])/i;
  const optionalVndCaptureSuffix =
    "(?:[ \\t]{0,4}(VNĐ|VND|đồng|dong|₫|đ(?!\\/c(?![A-Za-zÀ-ỹĐđ]))))?(?![A-Za-z0-9À-ỹĐđ])";

  const pushOrWarnIfCountNoun = (amountVnd, hasCurrency, matchObj, rawNum = "") => {
    const matchEndIdx = matchObj.index + matchObj[0].length;
    if (!hasCurrency && nonMoneyCountFollowRe.test(textForAmountScan.slice(matchEndIdx))) {
      // Outside invoice/payment context (`10 triệu người dùng`), ignore; inside invoice/payment context (`12 triệu gói bảo trì`), fail-closed WARN
      if (hasInvoiceContext) {
        recordAmbiguousAmount(amountVnd);
      }
      return;
    }
    pushAmount(amountVnd, numericSpan(matchObj, rawNum));
  };

  // 7c. Million shorthand (`6,5tr`, `6.5 triệu`, `12 trieu dong`, `4,125 triệu`, `1.250 triệu`, `6tr5`), excluding FX & non-money counts
  const compactMillionVndRe = new RegExp(
    `(?:^|[^\\d.,])(\\d{1,5})tr(\\d{1,3})${optionalVndCaptureSuffix}${fxLookahead}`,
    "gi"
  );
  while ((m = compactMillionVndRe.exec(textForAmountScan)) !== null) {
    const whole = Number(m[1]);
    const frac = Number(`0.${m[2]}`);
    if (Number.isFinite(whole) && Number.isFinite(frac) && whole + frac > 0) {
      pushOrWarnIfCountNoun(Math.round((whole + frac) * 1_000_000), Boolean(m[3]), m, m[1]);
    }
  }

  const millionVndRe = new RegExp(
    `(?:^|[^\\d.,])(\\d{1,3}(?:\\.\\d{3}){1,5}(?:,\\d{1,3})?|\\d{1,3}(?:,\\d{3}){1,5}|\\d{1,5}(?:[.,]\\d{1,3})?)[ \\t]{0,4}(?:triệu|trieu|tr)${optionalVndCaptureSuffix}${fxLookahead}`,
    "gi"
  );
  while ((m = millionVndRe.exec(textForAmountScan)) !== null) {
    const val = parseScaledVietnameseNumber(m[1]);
    if (val !== null) {
      pushOrWarnIfCountNoun(Math.round(val * 1_000_000), Boolean(m[2]), m, m[1]);
    }
    recordAmbiguousCommaThousands(m[1], 1_000_000);
  }

  // 7d. Billion shorthand (`1,2 tỷ`, `1,2 ty dong`, `1.5 tỉ VNĐ`, `2tỷ đồng`, `1tỷ2`), excluding FX & non-money counts.
  // Unaccented `ty`/`ti` requires an explicit VND currency suffix so ordinary words like `2 ti vi` ("2 TVs") never false-positive.
  const explicitVndRequiredCaptureSuffix =
    "[ \\t]{0,4}(VNĐ|VND|đồng|dong|₫|đ(?!\\/c(?![A-Za-zÀ-ỹĐđ])))(?![A-Za-z0-9À-ỹĐđ])";
  const compactBillionVndRe = new RegExp(
    `(?:^|[^\\d.,])(\\d{1,4})(?:tỷ|tỉ)(\\d{1,3})${optionalVndCaptureSuffix}${fxLookahead}`,
    "gi"
  );
  while ((m = compactBillionVndRe.exec(textForAmountScan)) !== null) {
    const whole = Number(m[1]);
    const frac = Number(`0.${m[2]}`);
    if (Number.isFinite(whole) && Number.isFinite(frac) && whole + frac > 0) {
      pushOrWarnIfCountNoun(Math.round((whole + frac) * 1_000_000_000), Boolean(m[3]), m, m[1]);
    }
  }

  const billionVndRe = new RegExp(
    `(?:^|[^\\d.,])(\\d{1,3}(?:\\.\\d{3}){1,5}(?:,\\d{1,4})?|\\d{1,3}(?:,\\d{3}){1,5}|\\d{1,4}(?:[.,]\\d{1,4})?)[ \\t]{0,4}(?:(?:tỷ|tỉ)${optionalVndCaptureSuffix}|(?:ty|ti)${explicitVndRequiredCaptureSuffix})${fxLookahead}`,
    "gi"
  );
  while ((m = billionVndRe.exec(textForAmountScan)) !== null) {
    const val = parseScaledVietnameseNumber(m[1]);
    if (val !== null) {
      pushOrWarnIfCountNoun(Math.round(val * 1_000_000_000), Boolean(m[2] || m[3]), m, m[1]);
    }
    recordAmbiguousCommaThousands(m[1], 1_000_000_000);
  }

  // 7e. Thousand shorthand (`6.500k`, `6,500k VND`, `6.500 nghìn`, `6.500 nghin`, `6.500 ngan`), excluding FX & non-money counts
  const thousandVndRe = new RegExp(
    `(?:^|[^\\d.,])(\\d{1,3}(?:[.,]\\d{3}){1,5}|\\d{4,7})[ \\t]{0,4}(?:nghìn|ngàn|nghin|ngan|k)${optionalVndCaptureSuffix}${fxLookahead}`,
    "gi"
  );
  while ((m = thousandVndRe.exec(textForAmountScan)) !== null) {
    const intThousand = Number(m[1].replace(/[.,]/g, ""));
    if (Number.isFinite(intThousand) && intThousand > 0) {
      pushOrWarnIfCountNoun(Math.round(intThousand * 1_000), Boolean(m[2]), m, m[1]);
    }
  }

  // When a scaled table unit header (`Thành tiền (nghìn đồng)`, `ĐVT: 1.000 đồng`) is present,
  // also scan standalone or tab/pipe-delimited numeric cells on subsequent lines (`12.500`, `Dịch vụ A\t12.500`)
  // and record the scaled figure as ambiguous so scaled table line items never fall through silently.
  if (tableUnitScale && tableUnitScale.multiplier > 1) {
    const standaloneCellRe =
      /(?:^|[\r\n|\t])[ ]*(\d{1,3}(?:(?:\.\d{3}){1,4}|(?:,\d{3}){1,4})(?:[.,]\d{1,2})?|\d{1,9}(?:[.,]\d{1,2})?)[ ]*(?=$|[\r\n|\t])/g;
    while ((m = standaloneCellRe.exec(textForAmountScan)) !== null) {
      const cellRaw = m[1];
      const cellDigits = cellRaw.replace(/\D/g, "");
      if (matchedTaxDigitSpans.has(cellDigits)) continue;
      let scaledCellVnd = null;
      if (tableUnitScale.multiplier === 1_000) {
        if (/^\d{1,3}(?:[.,]\d{3}){1,4}$/.test(cellRaw)) {
          const intVal = Number(cellRaw.replace(/[.,]/g, ""));
          if (Number.isFinite(intVal) && intVal > 0) scaledCellVnd = Math.round(intVal * 1_000);
        } else {
          const val = parseScaledVietnameseNumber(cellRaw);
          if (val !== null) scaledCellVnd = Math.round(val * 1_000);
        }
      } else {
        const val = tableUnitScale.isEnglish
          ? parseScaledEnglishNumber(cellRaw)
          : parseScaledVietnameseNumber(cellRaw);
        if (val !== null) scaledCellVnd = Math.round(val * tableUnitScale.multiplier);
      }
      if (scaledCellVnd !== null) {
        recordAmbiguousAmount(scaledCellVnd);
      }
    }
  }

  // Mask matched MST/CCCD spans (e.g. `MST HKD 001090012345`) before FX & unclassified-amount scans
  // so Vietnamese household-business ("hộ kinh doanh" / HKD) tax labels never false-positive as Hong Kong dollars.
  let textWithoutMatchedTaxSpans = combined;
  if (matchedTaxRanges.length > 0) {
    matchedTaxRanges.sort((a, b) => a[0] - b[0]);
    const parts = [];
    let cursor = 0;
    for (const [start, end] of matchedTaxRanges) {
      if (start > cursor) parts.push(combined.slice(cursor, start));
      if (end > cursor) {
        parts.push(" ".repeat(end - Math.max(start, cursor)));
        cursor = end;
      }
    }
    if (cursor < combined.length) parts.push(combined.slice(cursor));
    textWithoutMatchedTaxSpans = parts.join("");
  }

  // Fail-closed unclassified numeric fallback in invoice context (strictly linear `{2,5}` grouped OR ungrouped 7-12 digit figures):
  // catches novel/unlabeled large numbers >= threshold when no currency suffix or recognized total label is attached,
  // while excluding tax codes, phone numbers, bank accounts, and invoice/order/reference IDs.
  let maxUnclassifiedGroupedAmountVnd = null;
  if (hasInvoiceContext) {
    const nonAmountIdPrefixRe =
      /(?:số[ \t]{1,4}hóa[ \t]{1,4}đơn|hóa[ \t]{1,4}đơn[ \t]{1,4}số|số[ \t]{1,4}hđ|\binvoice[ \t]{1,4}(?:no\.?|number|id|#)|mã[ \t]{1,4}đơn|\border[ \t]{1,4}(?:no\.?|id|#)|\bpo[ \t]{0,4}#?|\bref(?:erence)?|\bsđt\b|số[ \t]{1,4}điện[ \t]{1,4}thoại|điện[ \t]{1,4}thoại|\btel\b|\bphone\b|\bmobile\b|\bhotline\b|\bfax\b|\bzalo\b|mã[ \t]{1,4}tra[ \t]{1,4}cứu|mã[ \t]{1,4}cơ[ \t]{1,4}quan[ \t]{1,4}thuế|mã[ \t]{1,4}cqt|mã[ \t]{1,4}hs|\bhs(?:[ \t]{1,4}(?:codes?|tariff))?)[ \t]{0,8}[:#—–-]?[ \t]{0,4}\+?$/i;
    const unclassifiedNumRe = new RegExp(
      `(?:^|[^\\d.,])(\\d{1,3}(?:(?:\\.\\d{3}){2,5}|(?:,\\d{3}){2,5}|(?: \\d{3}){2,5})|[1-9]\\d{6,11})(?:[.,]\\d{2})?(?![.,]?\\d)(?![ \\t]{0,4}${allScaleSuffixesPat}(?![A-Za-z0-9À-ỹĐđ]))${fxLookahead}(?![ \\t]{0,4}${quantityUnitSuffixPat})`,
      "gi"
    );
    const fxBeforeRe = new RegExp(`${fxPrefixPat}[ \\t]{0,4}$`, "i");
    while ((m = unclassifiedNumRe.exec(textWithoutMatchedTaxSpans)) !== null) {
      if (/^0/.test(m[1])) continue;
      const leadingNonDigitLen = /^[^\d]/.test(m[0]) ? 1 : 0;
      const numStart = m.index + leadingNonDigitLen;
      const lineStart = textWithoutMatchedTaxSpans.lastIndexOf("\n", numStart) + 1;
      const beforeSlice = textWithoutMatchedTaxSpans.slice(Math.max(lineStart, numStart - 48), numStart);
      if (fxBeforeRe.test(beforeSlice) || nonAmountIdPrefixRe.test(beforeSlice)) continue;
      if (/^\d+$/.test(m[1]) && bankAccountPrefixRe.test(beforeSlice)) continue;
      const rawDigitsOnly = m[1].replace(/\D/g, "");
      if (matchedTaxDigitSpans.has(rawDigitsOnly)) continue;
      // Skip international Vietnam phone numbers (`+84901234567`) even without an explicit phone label
      if (beforeSlice.endsWith("+") && /^84\d{9,10}$/.test(rawDigitsOnly)) continue;
      // Skip bare 8-digit YYYYMMDD dates (`20260701`) and 10-digit ungrouped numbers that look like tax/phone IDs when leading zero
      if (/^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(rawDigitsOnly)) continue;
      const val = parseVndAmountNumber(m[1]);
      if (val !== null && (maxUnclassifiedGroupedAmountVnd === null || val > maxUnclassifiedGroupedAmountVnd)) {
        maxUnclassifiedGroupedAmountVnd = val;
      }
    }

    // Fail-closed fallback for remaining unlabeled English-scaled figures in invoice context (`payment of 12 million`, `deposit 12M`),
    // skipping lowercase single-letter `m`/`b` (lengths like `305 m`).
    const unclassifiedEngScaleRe = new RegExp(
      `(?:^|[^\\d.,])(${englishNumPat})(?:[ \\t]{1,4}(thousand|million|billion|mn|bn)|[ \\t]{0,2}(M|B))(?![A-Za-z0-9À-ỹĐđ])${fxLookahead}${nonMoneyCountLookahead}`,
      "gi"
    );
    while ((m = unclassifiedEngScaleRe.exec(textWithoutMatchedTaxSpans)) !== null) {
      if (m[3] === "m" || m[3] === "b") continue;
      const leadingNonDigitLen = /^[^\d]/.test(m[0]) ? 1 : 0;
      const numStart = m.index + leadingNonDigitLen;
      const lineStart = textWithoutMatchedTaxSpans.lastIndexOf("\n", numStart) + 1;
      const beforeSlice = textWithoutMatchedTaxSpans.slice(Math.max(lineStart, numStart - 24), numStart);
      if (fxBeforeRe.test(beforeSlice)) continue;
      const baseVal = parseScaledEnglishNumber(m[1]);
      const scaleTok = m[2] || m[3] || "";
      if (baseVal !== null && scaleTok) {
        const mult = scaleToMultiplier(scaleTok);
        const scaledVal = Math.round(baseVal * mult);
        if (maxUnclassifiedGroupedAmountVnd === null || scaledVal > maxUnclassifiedGroupedAmountVnd) {
          maxUnclassifiedGroupedAmountVnd = scaledVal;
        }
        recordAmbiguousDotThousands(m[1], mult);
      }
    }

    // Fail-closed fallback for unaccented currency-less `<number> ty|ti` in invoice context (`Hoa don 1,2 ty`),
    // excluding ordinary compounds like `2 ti vi` ("2 TVs") and non-money count nouns.
    const unclassifiedUnaccentedBillionRe = new RegExp(
      `(?:^|[^\\d.,])(\\d{1,3}(?:\\.\\d{3}){1,5}(?:,\\d{1,4})?|\\d{1,4}(?:[.,]\\d{1,4})?)[ \\t]{0,4}(?:ty|ti)(?![A-Za-z0-9À-ỹĐđ])(?![ \\t]{1,4}vi(?![A-Za-zÀ-ỹĐđ]))${fxLookahead}${nonMoneyCountLookahead}`,
      "gi"
    );
    while ((m = unclassifiedUnaccentedBillionRe.exec(textWithoutMatchedTaxSpans)) !== null) {
      const leadingNonDigitLen = /^[^\d]/.test(m[0]) ? 1 : 0;
      const numStart = m.index + leadingNonDigitLen;
      const lineStart = textWithoutMatchedTaxSpans.lastIndexOf("\n", numStart) + 1;
      const beforeSlice = textWithoutMatchedTaxSpans.slice(Math.max(lineStart, numStart - 24), numStart);
      if (fxBeforeRe.test(beforeSlice)) continue;
      const val = parseScaledVietnameseNumber(m[1]);
      if (val !== null) {
        const scaledVal = Math.round(val * 1_000_000_000);
        if (maxUnclassifiedGroupedAmountVnd === null || scaledVal > maxUnclassifiedGroupedAmountVnd) {
          maxUnclassifiedGroupedAmountVnd = scaledVal;
        }
      }
    }
  }

  // Strictly O(n) linear FX scan (bounded consistent `{1,5}` / `{1,15}` digit groups; word-like codes PHP/TRY/PEN/AMD require uppercase
  // and exclude software/hardware names like `PHP 8.2`, `try 2`, `2 AMD EPYC`)
  const fxCaseInsensitiveSuffixPat = `(?:(?:${FX_ISO_CODES_CASE_INSENSITIVE_PAT}|CAD|RON|HKD|euros?|(?:(?:US|U\\.S\\.|Australian|Canadian|Singapore|Hong[ \\t]+Kong)[ \\t]+)?dollars?|pounds?|yen|yuan)(?![A-Za-z0-9À-ỹĐđ])|(?:US|A|C|S|HK|NZ)?\\$|€|£|¥|đô(?:[ \\t]{1,4}(?:la|Mỹ)|(?![ \\t]{1,4}(?:thị|đốc|vật|hộ|thành|sát|lương)))(?![A-Za-zÀ-ỹĐđ]))`;
  const hasForeignCurrencyAmount =
    hasLabeledForeignCurrency ||
    new RegExp(
      `(?:(?:^|[\\s([,;:|])${fxPrefixPat}[ \\t]{0,4}\\)?[ \\t]{0,4}(?::[ \\t]{0,4})?\\d|(?:^|[^\\d])(?:${consistentGroupedPat}|\\d{1,15})(?:[.,]\\d{1,3})?[ \\t]{0,4}(?:${allScaleSuffixesPat}[ \\t]{0,4})?${fxCaseInsensitiveSuffixPat})`,
      "i"
    ).test(textWithoutMatchedTaxSpans) ||
    new RegExp(
      `(?:(?:^|[\\s([,;:|])${fxUpperOnlyPrefixPat}[ \\t]{0,4}\\)?[ \\t]{0,4}(?::[ \\t]{0,4})?\\d|(?:^|[^\\d])(?:${consistentGroupedPat}|\\d{1,15})(?:[.,]\\d{1,3})?[ \\t]{0,4}(?:${allScaleSuffixesPat}[ \\t]{0,4})?(?:${FX_ISO_CODES_UPPER_ONLY_PAT}|${FX_AMD_GUARDED_PAT})(?![A-Za-z0-9À-ỹĐđ]))`
    ).test(textWithoutMatchedTaxSpans);

  // Detect any unparsed MST/CCCD label followed on the same line by a 10-, 12-, or 13-digit number (contiguous or spaced),
  // OR an unmatched 10-, 12-, or 13-digit code immediately following a matched MST range on the same or next line (fail-closed WARN).
  const unparsedMstLineRe =
    /(?:^|[\s([,;:|])(?:MST|MSDN|M[ãa][ \t]{1,4}s[ốo][ \t]{1,4}(?:thu[ếe]|doanh[ \t]{1,4}nghi[ệe]p)|Tax[ \t]{1,4}(?:ID|Code|No\.?))[^\r\n]{0,48}?(?:^|[^\d])((?:\d[ .]?){9,12}\d)(?!\d)/gi;
  let hasUnparsedTaxCode = hasAmbiguousMstContinuation;
  while (!hasUnparsedTaxCode && (m = unparsedMstLineRe.exec(textWithoutMatchedTaxSpans)) !== null) {
    const digitsOnly = m[1].replace(/[ .]/g, "");
    if (/^(?:\d{10}|\d{12}|\d{13})$/.test(digitsOnly) && !matchedTaxDigitSpans.has(digitsOnly)) {
      hasUnparsedTaxCode = true;
      break;
    }
  }
  if (!hasUnparsedTaxCode && matchedTaxRanges.length > 0) {
    const trailingTaxCodeRe = /(?:^|[^\d])(\d{13}|\d{12}|\d{10})(?!\d)/g;
    for (const [, endIdx] of matchedTaxRanges) {
      const nl1 = textWithoutMatchedTaxSpans.indexOf("\n", endIdx);
      const nl2 = nl1 >= 0 ? textWithoutMatchedTaxSpans.indexOf("\n", nl1 + 1) : -1;
      const tailEnd = nl2 >= 0 ? nl2 : Math.min(textWithoutMatchedTaxSpans.length, endIdx + 120);
      const tailSlice = textWithoutMatchedTaxSpans.slice(endIdx, tailEnd);
      trailingTaxCodeRe.lastIndex = 0;
      let tm;
      while ((tm = trailingTaxCodeRe.exec(tailSlice)) !== null) {
        if (/^0[789]\d{8}$/.test(tm[1])) continue;
        const beforeToken = tailSlice.slice(Math.max(0, tm.index - 24), tm.index);
        if (!matchedTaxDigitSpans.has(tm[1]) && !phoneOrAccountLabelRe.test(beforeToken)) {
          hasUnparsedTaxCode = true;
          break;
        }
      }
      if (hasUnparsedTaxCode) break;
    }
  }

  // 8. Labeled invoice issue dates (`Ngày hóa đơn: 15/06/2021`, `Ngày HĐ: 05/07/2025`, `Invoice date: 2026-02-01`)
  // Collects all distinct valid dates, skips abbreviated `Ngày HĐ` when near `hợp đồng` (contract), marks remaining `Ngày HĐ`
  // as ambiguous, and flags multi-date emails & ambiguous English slash dates (`Invoice date: 07/01/2025`).
  const extractedInvoiceDates = [];
  const seenInvDates = new Set();
  let invoiceDateAmbiguous = false;
  let hasExplicitNonAbbreviatedInvDate = false;
  const labeledInvDateRe =
    /(?:^|[\s([,;:|])(?:Ngày[ \t]{1,4}(?:lập[ \t]{1,4}|phát[ \t]{1,4}hành[ \t]{1,4})?(?:hóa[ \t]{1,4}đơn|HĐ)|Invoice[ \t]{1,4}(?:issue[ \t]{1,4})?date)[ \t]{0,4}(?::[ \t]{0,4}|[ \t]{1,4})(?:(\d{4}-\d{2}-\d{2})|(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4}))(?!\d)/gi;
  while ((m = labeledInvDateRe.exec(combined)) !== null) {
    const isAbbreviatedHdLabel = /ngày[ \t]+(?:lập[ \t]+|phát[ \t]+hành[ \t]+)?hđ(?![A-Za-zÀ-ỹĐđ])/i.test(m[0]);
    if (isAbbreviatedHdLabel) {
      const nearbyBefore = combined.slice(Math.max(0, m.index - 64), m.index);
      if (/hợp[ \t]+đồng/i.test(nearbyBefore)) {
        continue;
      }
      invoiceDateAmbiguous = true;
    } else {
      hasExplicitNonAbbreviatedInvDate = true;
    }
    const isEnglishInvLabel = /^[\s([,;:|]*invoice[ \t]+/i.test(m[0]);
    if (m[1]) {
      if (isValidIsoDate(m[1]) && !seenInvDates.has(m[1])) {
        seenInvDates.add(m[1]);
        extractedInvoiceDates.push(m[1]);
      }
    } else if (m[2] && m[3] && m[4]) {
      const p1 = Number(m[2]);
      const p2 = Number(m[3]);
      const year = m[4];
      const dmyIso = `${year}-${String(p2).padStart(2, "0")}-${String(p1).padStart(2, "0")}`;
      const mdyIso = `${year}-${String(p1).padStart(2, "0")}-${String(p2).padStart(2, "0")}`;
      if (isEnglishInvLabel && p1 <= 12 && p2 <= 12 && p1 !== p2) {
        // Ambiguous US MM/DD vs international DD/MM under English `Invoice date:` label — record both and flag ambiguous
        invoiceDateAmbiguous = true;
        if (isValidIsoDate(dmyIso) && !seenInvDates.has(dmyIso)) {
          seenInvDates.add(dmyIso);
          extractedInvoiceDates.push(dmyIso);
        }
        if (isValidIsoDate(mdyIso) && !seenInvDates.has(mdyIso)) {
          seenInvDates.add(mdyIso);
          extractedInvoiceDates.push(mdyIso);
        }
      } else if (isEnglishInvLabel && p1 <= 12 && p2 > 12 && isValidIsoDate(mdyIso)) {
        if (!seenInvDates.has(mdyIso)) {
          seenInvDates.add(mdyIso);
          extractedInvoiceDates.push(mdyIso);
        }
      } else if (isValidIsoDate(dmyIso)) {
        if (!seenInvDates.has(dmyIso)) {
          seenInvDates.add(dmyIso);
          extractedInvoiceDates.push(dmyIso);
        }
      }
    }
  }
  if (extractedInvoiceDates.length > 1) {
    invoiceDateAmbiguous = true;
  }
  const invoiceDateOnlyFromAbbreviatedHd =
    extractedInvoiceDates.length > 0 && !hasExplicitNonAbbreviatedInvDate;
  // Pick the strictest date when multiple/ambiguous dates exist:
  // pre-modern (< 2022-07-01) triggers HOLD first; otherwise latest date applies the stricter Law 48/2024 5M threshold.
  let extractedInvoiceDate = null;
  if (extractedInvoiceDates.length === 1) {
    extractedInvoiceDate = extractedInvoiceDates[0];
  } else if (extractedInvoiceDates.length > 1) {
    const sortedDates = [...extractedInvoiceDates].sort();
    const preModern = sortedDates.find((d) => d < MODERN_EINVOICE_START_DATE);
    extractedInvoiceDate = preModern || sortedDates[sortedDates.length - 1];
  }

  const bodyAmountOccurrences = amountOccurrences.filter((o) => !o.inSubject);
  const subjectAmountOccurrences = amountOccurrences.filter((o) => o.inSubject);
  const combinedAmountOccurrences =
    bodyAmountOccurrences.length > 0
      ? [
          ...bodyAmountOccurrences,
          ...subjectAmountOccurrences.filter(
            (s) => !bodyAmountOccurrences.some((b) => b.amount === s.amount)
          ),
        ]
      : subjectAmountOccurrences;
  const invoiceAmountOccurrencesVnd = combinedAmountOccurrences.map((o) => o.amount);
  const invoiceAmountSumVnd =
    invoiceAmountOccurrencesVnd.length > 0
      ? invoiceAmountOccurrencesVnd.reduce((acc, v) => acc + v, 0)
      : null;

  return {
    taxCodes,
    buyerTaxCodes,
    canonicalUris,
    citations,
    procedureCodes,
    hsCodes,
    ftaRegimes,
    invoiceAmountsVnd,
    invoiceAmountOccurrencesVnd,
    invoiceAmountSumVnd,
    maxInvoiceAmountVnd: runningMaxAmountVnd,
    maxUnclassifiedGroupedAmountVnd,
    maxAmbiguousScaledAmountVnd,
    extractedInvoiceDate,
    extractedInvoiceDates,
    invoiceDateAmbiguous,
    invoiceDateOnlyFromAbbreviatedHd,
    ambiguousTableUnitScale,
    hasUnparsedTaxCode,
    hasInvoiceContext,
    hasForeignCurrencyAmount,
    truncated,
    entitiesTruncated,
    stats: {
      inputChars: rawSubject.length + rawSender.length + rawBody.length,
      scannedChars: combined.length,
    },
  };
}

// ============================================================================
// 2. Fail-Closed Compliance Classifiers (HOLD / WARN / ALLOW)
// ============================================================================

export function partitionOperativeAndVbhn(evidenceItems) {
  const operative = [];
  const consolidatedVbhn = [];
  const list = Array.isArray(evidenceItems) ? evidenceItems : [];
  for (const rawItem of list) {
    const item = rawItem && typeof rawItem === "object" ? rawItem : {};
    const docNum = String(item.doc_number || item.node_uri || item.canonical_uri || item.uri || "");
    const docType = String(item.doc_type || "").toLowerCase();
    if (docType === "vbhn" || isConsolidatedVbhn(docNum)) {
      consolidatedVbhn.push(item);
    } else {
      operative.push(item);
    }
  }
  return { operative, consolidatedVbhn };
}

export function classifyCitationVerification(payload, options = {}) {
  const locale = options.lang === "en" ? "en" : "vi";
  const citedDocNumber = String(options.citedDocNumber || "");

  if (!payload || typeof payload !== "object") {
    return {
      decision: "HOLD",
      label: "INVALID",
      verdict: "invalid",
      citation_exists: false,
      effective_on_date: null,
      is_vbhn: Boolean(options.isVbhn),
      vbhn_warning: options.isVbhn ? VBHN_WARNING_TEXT[locale] : "",
      operative_evidence: [],
      vbhn_evidence: [],
      luat_url: null,
      warnings: ["Invalid citation verification payload — fail-closed HOLD."],
    };
  }

  const verdict = typeof payload.verdict === "string" ? payload.verdict.trim().toLowerCase() : "";
  const evidencePack =
    payload.evidence_pack && typeof payload.evidence_pack === "object" ? payload.evidence_pack : {};
  const confidence =
    typeof evidencePack.confidence === "string" ? evidencePack.confidence.trim().toLowerCase() : "";
  const partitioned = partitionOperativeAndVbhn(evidencePack.evidence);
  const isVbhn =
    options.isVbhn === true ||
    isConsolidatedVbhn(citedDocNumber) ||
    (partitioned.consolidatedVbhn.length > 0 && partitioned.operative.length === 0);

  const packWarnings = Array.isArray(evidencePack.warnings) ? evidencePack.warnings : [];
  const topWarnings = Array.isArray(payload.warnings) ? payload.warnings : [];
  const warnings = [...packWarnings, ...topWarnings].map((w) => String(w)).filter(Boolean);

  const citedDocNorm = normalizeDocNumberForCompare(citedDocNumber);
  const evidenceSearchOrder = isVbhn
    ? [...partitioned.consolidatedVbhn, ...partitioned.operative]
    : [...partitioned.operative, ...partitioned.consolidatedVbhn];
  const exactDocEvidence = citedDocNorm
    ? evidenceSearchOrder.find(
        (item) => normalizeDocNumberForCompare(item?.doc_number) === citedDocNorm
      ) || null
    : null;
  const primaryEvidence = citedDocNorm
    ? exactDocEvidence || (isVbhn ? partitioned.consolidatedVbhn[0] || null : null)
    : isVbhn
      ? partitioned.consolidatedVbhn[0] || partitioned.operative[0] || null
      : partitioned.operative[0] || partitioned.consolidatedVbhn[0] || null;
  const primaryEffAtDate =
    typeof primaryEvidence?.effectiveness_at_date === "string"
      ? primaryEvidence.effectiveness_at_date.trim().toLowerCase()
      : "";
  const effectiveAsOf =
    typeof options.asOfDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(options.asOfDate)
      ? options.asOfDate
      : typeof payload.as_of_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(payload.as_of_date)
        ? payload.as_of_date
        : formatVietnamIsoDate(new Date());

  const relatedMods = Array.isArray(primaryEvidence?.related_modifications)
    ? primaryEvidence.related_modifications
    : [];
  const incomingReplacementMods = relatedMods.filter((rm) => {
    const rel = String(rm?.relation_type || "").trim().toLowerCase();
    return /^(?:replaced_by|repealed_by|superseded_by|abolished_by)$/.test(rel);
  });
  const activeReplacementMods = incomingReplacementMods.filter((rm) =>
    isEffectiveOnOrBefore(rm?.effective_from, effectiveAsOf)
  );
  const activeSuspendedMods = relatedMods.filter((rm) => {
    const rel = String(rm?.relation_type || "").trim().toLowerCase();
    return rel === "suspended_by" && isEffectiveOnOrBefore(rm?.effective_from, effectiveAsOf);
  });
  const activePartialRepealMods = relatedMods.filter((rm) => {
    const rel = String(rm?.relation_type || "").trim().toLowerCase();
    return rel === "partially_repealed_by" && isEffectiveOnOrBefore(rm?.effective_from, effectiveAsOf);
  });
  const activeAmendedMods = relatedMods.filter((rm) => {
    const rel = String(rm?.relation_type || "").trim().toLowerCase();
    return rel === "amended_by" && isEffectiveOnOrBefore(rm?.effective_from, effectiveAsOf);
  });
  const replacementMods = incomingReplacementMods
    .map((rm) => {
      const target = String(rm?.target_doc || rm?.target_uri || "").trim();
      const effFrom =
        typeof rm?.effective_from === "string" && rm.effective_from.trim()
          ? ` (${rm.effective_from.trim()})`
          : "";
      return target ? `${target}${effFrom}` : "";
    })
    .filter(Boolean);
  const replacedBy =
    replacementMods.length > 0
      ? replacementMods.join(", ")
      : typeof primaryEvidence?.replaced_by === "string" && primaryEvidence.replaced_by.trim()
        ? primaryEvidence.replaced_by.trim()
        : null;

  let luatUrl = sanitizeOfficialLegalUrl(primaryEvidence?.official_url);
  if (!luatUrl && typeof primaryEvidence?.node_uri === "string") {
    try {
      luatUrl = buildLuatAppUriUrl(primaryEvidence.node_uri);
    } catch {
      luatUrl = null;
    }
  }

  let decision = "HOLD";
  let label = (verdict || "UNVERIFIED").toUpperCase();

  if (payload.citation_exists !== true) {
    decision = "HOLD";
    label = "NOT FOUND";
  } else if (
    payload.effective_on_date === false ||
    verdict === "expired" ||
    verdict === "contradicted" ||
    primaryEffAtDate === "expired" ||
    primaryEffAtDate === "not_yet_effective" ||
    activeReplacementMods.length > 0 ||
    activeSuspendedMods.length > 0
  ) {
    decision = "HOLD";
    label =
      verdict === "expired" || primaryEffAtDate === "expired" || activeReplacementMods.length > 0
        ? "EXPIRED"
        : activeSuspendedMods.length > 0
          ? "SUSPENDED"
          : verdict === "contradicted"
            ? "CONTRADICTED"
            : "NOT EFFECTIVE";
  } else if (confidence === "insufficient_evidence") {
    decision = "HOLD";
    label = "INSUFFICIENT EVIDENCE";
  } else if (verdict === "supported" && payload.effective_on_date === true) {
    if (isVbhn) {
      decision = "WARN";
      label = "VBHN REFERENCE ONLY";
    } else if (activePartialRepealMods.length > 0) {
      decision = "WARN";
      label = "PARTIALLY REPEALED";
    } else if (primaryEffAtDate === "amended" || activeAmendedMods.length > 0) {
      decision = "WARN";
      label = "AMENDED";
    } else {
      decision = "ALLOW";
      label = "VERIFIED";
    }
  } else if (verdict === "supported" && payload.effective_on_date === null) {
    decision = "WARN";
    label = "UNVERIFIED DATE";
  } else if (verdict === "partially_supported") {
    decision = "WARN";
    label = "PARTIALLY SUPPORTED";
  }

  return {
    decision,
    label,
    verdict: verdict || "not_found",
    citation_exists: payload.citation_exists === true,
    effective_on_date: payload.effective_on_date !== undefined ? payload.effective_on_date : null,
    effectiveness_at_date: primaryEffAtDate || null,
    is_vbhn: isVbhn,
    vbhn_warning: isVbhn ? VBHN_WARNING_TEXT[locale] : "",
    replaced_by: replacedBy,
    node_uri: typeof primaryEvidence?.node_uri === "string" ? primaryEvidence.node_uri : null,
    luat_url: luatUrl,
    operative_evidence: partitioned.operative,
    vbhn_evidence: partitioned.consolidatedVbhn,
    warnings,
  };
}

export function classifyEffectivenessStatus(payload, options = {}) {
  const locale = options.lang === "en" ? "en" : "vi";
  const canonicalUri = String(options.canonicalUri || "");
  let luatUrl = null;
  if (canonicalUri) {
    try {
      luatUrl = buildLuatAppUriUrl(canonicalUri);
    } catch {
      luatUrl = null;
    }
  }

  if (!payload || typeof payload !== "object") {
    return {
      decision: "HOLD",
      effectiveness_status: "unknown",
      is_vbhn: isConsolidatedVbhn(canonicalUri),
      vbhn_warning: isConsolidatedVbhn(canonicalUri) ? VBHN_WARNING_TEXT[locale] : "",
      replaced_by: "",
      luat_url: luatUrl,
      warnings: ["Invalid effectiveness response — fail-closed HOLD."],
    };
  }

  const effStatus = String(payload.effectiveness_status || "unknown").toLowerCase();
  const resolvedUri = String(payload.uri || canonicalUri || "");
  const isVbhn =
    isConsolidatedVbhn(resolvedUri) ||
    isConsolidatedVbhn(canonicalUri) ||
    isConsolidatedVbhn(payload.doc_number || "");

  const edges = Array.isArray(payload.modifying_edges)
    ? payload.modifying_edges
    : Array.isArray(payload.modifying_documents)
      ? payload.modifying_documents
      : [];
  const replacedBy = edges
    .map((e) => {
      const ref = String(e?.source_node_uri || e?.doc_number || e?.target_uri || e?.source_uri || "");
      const rel = e?.relation_type ? `${e.relation_type}: ` : "";
      const effFrom = e?.effective_from ? ` (${e.effective_from})` : "";
      return ref ? `${rel}${ref}${effFrom}` : "";
    })
    .filter(Boolean)
    .join(", ");

  const effectiveAsOf =
    typeof options.asOfDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(options.asOfDate)
      ? options.asOfDate
      : typeof payload.as_of_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(payload.as_of_date)
        ? payload.as_of_date
        : formatVietnamIsoDate(new Date());
  const hasActiveRepealOrSuspendEdge = edges.some((e) => {
    const rel = String(e?.relation_type || "").trim().toLowerCase();
    return (
      /^(?:repeals|replaces|abolishes|supersedes|suspends|repealed_by|replaced_by|superseded_by|abolished_by|suspended_by)$/.test(
        rel
      ) && isEffectiveOnOrBefore(e?.effective_from, effectiveAsOf)
    );
  });
  const hasActivePartialRepealOrAmendEdge = edges.some((e) => {
    const rel = String(e?.relation_type || "").trim().toLowerCase();
    return (
      /^(?:partially_repeals|partially_repealed_by|amends|amended_by)$/.test(rel) &&
      isEffectiveOnOrBefore(e?.effective_from, effectiveAsOf)
    );
  });

  const warnings = Array.isArray(payload.warnings)
    ? payload.warnings.map((w) => String(w)).filter(Boolean)
    : [];

  let decision = "HOLD";
  if (
    effStatus === "expired" ||
    effStatus === "repealed" ||
    effStatus === "not_yet_effective" ||
    hasActiveRepealOrSuspendEdge
  ) {
    decision = "HOLD";
  } else if (effStatus === "amended" || hasActivePartialRepealOrAmendEdge) {
    decision = "WARN";
  } else if (effStatus === "effective") {
    decision = isVbhn ? "WARN" : "ALLOW";
  } else {
    decision = "HOLD";
  }

  return {
    decision,
    uri: resolvedUri,
    effectiveness_status: effStatus || "unknown",
    is_vbhn: isVbhn,
    vbhn_warning: isVbhn ? VBHN_WARNING_TEXT[locale] : "",
    replaced_by: replacedBy,
    modifying_edges: edges,
    luat_url: luatUrl,
    warnings,
  };
}

export function classifyProcedureDrift(payload) {
  if (!payload || typeof payload !== "object" || typeof payload.procedure_code !== "string" || !payload.procedure_code.trim()) {
    return {
      ok: false,
      decision: "HOLD",
      procedure_code: "",
      name: "",
      has_drift_alert: true,
      unlinked_basis_count: 0,
      drift_alerts: [],
      source_url: null,
      message: "Invalid /procedures/{code} payload — missing procedure_code.",
    };
  }

  const legalBases = Array.isArray(payload.legal_bases) ? payload.legal_bases : [];
  const driftAlerts = legalBases
    .filter((lb) => lb && (lb.drift_alert === true || (lb.drift_severity && lb.drift_severity !== "none")))
    .map((lb) => {
      const derivedSev =
        typeof lb.drift_severity === "string" && lb.drift_severity.trim()
          ? lb.drift_severity.trim()
          : lb.is_partially_repealed === true
            ? "partially_repealed"
            : typeof lb.effectiveness_status === "string" &&
                lb.effectiveness_status.trim() &&
                lb.effectiveness_status.trim().toLowerCase() !== "effective"
              ? lb.effectiveness_status.trim()
              : "unknown";
      const sev = derivedSev.toLowerCase();
      let luatUrl = null;
      if (typeof lb.doc_uri === "string" && lb.doc_uri) {
        try {
          luatUrl = buildLuatAppUriUrl(lb.doc_uri);
        } catch {
          luatUrl = null;
        }
      }
      return {
        doc_number: String(lb.doc_number || lb.raw_code || ""),
        doc_uri: typeof lb.doc_uri === "string" ? lb.doc_uri : null,
        luat_url: luatUrl,
        drift_severity: sev,
        drift_severity_vi: DRIFT_SEVERITY_LABELS[sev]?.vi || "Cần rà soát",
        drift_message: String(lb.drift_message || ""),
        superseded_by: lb.superseded_by ?? null,
      };
    });

  const hasDrift = Boolean(payload.has_drift_alert) || driftAlerts.length > 0;
  const totalBases = Number(payload.legal_basis_count) || legalBases.length;
  const linkedBases =
    Number(payload.linked_legal_basis_count) || legalBases.filter((lb) => lb?.doc_uri).length;
  const unlinkedBasisCount = Math.max(0, totalBases - linkedBases);

  const hasSevereDrift = driftAlerts.some(
    (b) =>
      b.drift_severity === "expired" ||
      b.drift_severity === "partially_repealed" ||
      b.drift_severity === "unknown"
  );

  let decision = "ALLOW";
  if (hasSevereDrift || (hasDrift && driftAlerts.length === 0)) {
    decision = "HOLD";
  } else if (hasDrift || unlinkedBasisCount > 0) {
    decision = "WARN";
  }

  const safeSourceUrl = sanitizeDvcqgUrl(payload.source_url);
  return {
    ok: true,
    decision,
    procedure_code: payload.procedure_code,
    slug: String(payload.slug || ""),
    name: String(payload.name || ""),
    promulgating_agency_name: String(
      payload.promulgating_agency_name || payload.promulgating_agency_code || ""
    ),
    executing_agencies: String(payload.executing_agencies || ""),
    is_full_process: Boolean(payload.is_full_process),
    as_of_date: payload.as_of_date || null,
    has_drift_alert: hasDrift,
    unlinked_basis_count: unlinkedBasisCount,
    drift_alerts: driftAlerts,
    source_url: safeSourceUrl,
    source_url_verified: safeSourceUrl !== null,
  };
}

export function normalizeHsTariffDetail(payload, requestedRegimeOrList = null) {
  if (
    !payload ||
    typeof payload !== "object" ||
    typeof payload.code !== "string" ||
    !payload.code.trim() ||
    !Array.isArray(payload.rates)
  ) {
    return {
      ok: false,
      decision: "WARN",
      code: "",
      code_formatted: "",
      description_vi: "",
      description_en: "",
      mfn_rate_pct: null,
      vat_rate_pct: null,
      best_fta: null,
      co_reminder: null,
      co_reminders: [],
      rates: [],
      source_url: null,
      luat_url: null,
      message: "Invalid /hs-codes/{code} payload — missing code or rates.",
    };
  }

  const nonFtaRegimes = new Set(["MFN", "NORMAL", "EXPORT", "VAT", "SCT"]);
  const rates = payload.rates.map((r) => ({
    ...r,
    source_url: sanitizeOfficialLegalUrl(r?.source_url),
  }));
  const mfnEntry = rates.find((r) => r?.regime === "MFN") || null;
  const vatEntry = rates.find((r) => r?.regime === "VAT") || null;
  const ftaRates = rates
    .filter((r) => r && typeof r.rate_pct === "number" && !nonFtaRegimes.has(r.regime))
    .sort((a, b) => a.rate_pct - b.rate_pct);

  const requestedList = Array.isArray(requestedRegimeOrList)
    ? requestedRegimeOrList.filter((r) => typeof r === "string" && r.trim())
    : typeof requestedRegimeOrList === "string" && requestedRegimeOrList.trim()
      ? [requestedRegimeOrList.trim()]
      : [];
  const primaryRequested = requestedList[0] || null;
  const exactRequestedRate = primaryRequested
    ? rates.find((r) => r?.regime === primaryRequested && typeof r.rate_pct === "number") || null
    : null;
  const exactRequestedFta =
    primaryRequested && !nonFtaRegimes.has(primaryRequested)
      ? ftaRates.find((r) => r.regime === primaryRequested) || null
      : null;
  const selectedFta = exactRequestedFta || ftaRates[0] || null;
  const resolvedMfnRate = payload.mfn_rate_pct ?? mfnEntry?.rate_pct ?? null;
  const mfnText = resolvedMfnRate !== null ? `${resolvedMfnRate}%` : "N/A";
  const missingRequestedRegimes = requestedList.filter(
    (reg) => !rates.some((r) => r?.regime === reg && typeof r.rate_pct === "number")
  );
  const requestedRegimeMissing = missingRequestedRegimes.length > 0;
  const hasMissingRequestedFta = missingRequestedRegimes.some((reg) => !nonFtaRegimes.has(reg));

  function buildReminderForRegime(regimeName) {
    if (nonFtaRegimes.has(regimeName)) return null;
    const match = ftaRates.find((r) => r.regime === regimeName) || null;
    if (match) {
      return {
        regime: match.regime,
        co_form: match.co_form ?? null,
        en: `Preferential ${match.regime} rate (${match.rate_pct}%) requires a valid Certificate of Origin (${match.co_form || "applicable C/O"}) — otherwise MFN (${mfnText}) applies.`,
        vi: `Thuế ưu đãi ${match.regime} (${match.rate_pct}%) KHÔNG tự động áp dụng — cần C/O hợp lệ (${match.co_form || "C/O theo hiệp định"}), nếu không áp dụng thuế MFN (${mfnText}).`,
      };
    }
    if (ftaRates[0]) {
      return {
        regime: regimeName,
        co_form: ftaRates[0].co_form ?? null,
        missing: true,
        en: `No ${regimeName} rate indexed for this HS line — lowest available is ${ftaRates[0].regime} (${ftaRates[0].rate_pct}% with ${ftaRates[0].co_form || "applicable C/O"}); MFN fallback is ${mfnText}.`,
        vi: `Chưa có biểu thuế ${regimeName} cho mã HS này — mức thấp nhất là ${ftaRates[0].regime} (${ftaRates[0].rate_pct}%, cần ${ftaRates[0].co_form || "C/O hợp lệ"}); thuế MFN dự phòng là ${mfnText}.`,
      };
    }
    return {
      regime: regimeName,
      co_form: null,
      missing: true,
      en: `No ${regimeName} preferential rate indexed for this HS line — MFN (${mfnText}) applies unless verified under an applicable FTA schedule.`,
      vi: `Chưa có biểu thuế ưu đãi ${regimeName} cho mã HS này — áp dụng thuế MFN (${mfnText}) trừ khi đối chiếu được biểu thuế FTA phù hợp.`,
    };
  }

  const ftaRequestedList = requestedList.filter((r) => !nonFtaRegimes.has(r));
  const coReminders =
    requestedList.length > 0
      ? ftaRequestedList.map(buildReminderForRegime).filter(Boolean)
      : selectedFta
        ? [buildReminderForRegime(selectedFta.regime)].filter(Boolean)
        : [];

  let luatUrl = null;
  if (typeof payload.source_doc_uri === "string" && payload.source_doc_uri) {
    try {
      luatUrl = buildLuatAppUriUrl(payload.source_doc_uri);
    } catch {
      luatUrl = null;
    }
  }

  return {
    ok: true,
    decision: hasMissingRequestedFta ? "WARN" : "ALLOW",
    code: payload.code,
    code_formatted: payload.code_formatted || formatHsCode(payload.code),
    description_vi: String(payload.description_vi || ""),
    description_en: String(payload.description_en || ""),
    mfn_rate_pct: resolvedMfnRate,
    vat_rate_pct: vatEntry?.rate_pct ?? null,
    requested_regime: primaryRequested,
    requested_regimes: requestedList,
    requested_rate: exactRequestedRate,
    requested_regime_missing: requestedRegimeMissing,
    best_fta: selectedFta,
    co_reminder: coReminders[0] || null,
    co_reminders: coReminders,
    rates,
    source_doc_uri: typeof payload.source_doc_uri === "string" ? payload.source_doc_uri : null,
    source_url: sanitizeOfficialLegalUrl(payload.source_url),
    luat_url: luatUrl,
  };
}

export function classifyVendorRisk(payload) {
  if (!payload || typeof payload !== "object") {
    return {
      decision: "HOLD",
      overall_status: "invalid_response",
      tax_code: "",
      official_name: "",
      tax_status_verbatim: "",
      degraded: true,
      confirmed_signals: [],
      official_deep_links: {},
      reason_en: "Invalid supplier risk payload — fail closed (HOLD).",
      reason_vi: "Dữ liệu rủi ro nhà cung cấp không hợp lệ — tạm giữ (HOLD).",
    };
  }

  const taxCode = typeof payload.tax_code === "string" ? payload.tax_code : "";
  const overallStatus = typeof payload.overall_status === "string" ? payload.overall_status.trim() : "";
  const profile =
    payload.entity_profile && typeof payload.entity_profile === "object" ? payload.entity_profile : {};
  const confirmedSignals = (Array.isArray(payload.confirmed_signals) ? payload.confirmed_signals : []).map(
    (sig) => ({
      notice_type: String(sig?.notice_type || "signal"),
      notice_number: String(sig?.notice_number || ""),
      notice_date: String(sig?.notice_date || sig?.effective_from || ""),
      issuing_authority: String(sig?.issuing_authority || ""),
      status_summary_verbatim: String(sig?.status_summary_verbatim || ""),
      is_active: sig?.is_active !== false,
      source_url: sanitizeOfficialLegalUrl(sig?.source_url),
    })
  );
  const activeSignals = confirmedSignals.filter((s) => s.is_active !== false);
  const upcomingNotices = Array.isArray(payload.upcoming_notices) ? payload.upcoming_notices : [];
  const safeDeepLinks = sanitizeOfficialDeepLinks(payload.official_deep_links);

  let decision = "HOLD";
  let reasonEn = "Unknown supplier risk status — fail closed (HOLD).";
  let reasonVi = "Trạng thái rủi ro không xác định — tạm giữ thanh toán (HOLD).";

  if (
    overallStatus === "adverse_bulletin_recorded" ||
    overallStatus === "tax_status_abnormal" ||
    overallStatus === "not_found" ||
    activeSignals.length > 0
  ) {
    decision = "HOLD";
    reasonEn =
      overallStatus === "not_found"
        ? "Supplier MST not found in taxpayer registry — hold payment and verify on GDT portals."
        : "Adverse tax bulletin or abnormal taxpayer status recorded — hold payment & escalate.";
    reasonVi =
      overallStatus === "not_found"
        ? "Không tìm thấy MST nhà cung cấp — tạm giữ thanh toán (HOLD) và đối chiếu trên cổng Tổng cục Thuế."
        : "Có cảnh báo thuế hoặc trạng thái NNT bất thường — tạm giữ thanh toán (HOLD) và rà soát.";
  } else if (overallStatus === "status_unverified" || profile.degraded === true || upcomingNotices.length > 0) {
    decision = "WARN";
    reasonEn = "Supplier profile is degraded/unverified or has upcoming notices — verify directly on GDT portals.";
    reasonVi = "Hồ sơ MST chưa xác minh đầy đủ hoặc có thông báo sắp hiệu lực — kiểm tra trực tiếp trên cổng Thuế.";
  } else if (overallStatus === "no_adverse_record") {
    decision = "ALLOW";
    reasonEn = "No adverse public bulletin indexed — still verify directly on official GDT portals.";
    reasonVi = "Chưa ghi nhận cảnh báo công khai — vẫn cần đối chiếu trực tiếp trên cổng Tổng cục Thuế.";
  }

  return {
    decision,
    overall_status: overallStatus || "unknown",
    tax_code: taxCode,
    official_name: String(profile.official_name || profile.taxpayer_name || ""),
    tax_status_code: String(profile.tax_status_code || ""),
    tax_status_verbatim: String(profile.tax_status_verbatim || ""),
    degraded: profile.degraded === true,
    confirmed_signals: confirmedSignals,
    upcoming_notices: upcomingNotices,
    official_deep_links: safeDeepLinks,
    reason_en: reasonEn,
    reason_vi: reasonVi,
  };
}

const ART_44_2_NOTE_VI =
  "ngoại lệ chuyển tiếp biên lai giấy tại Điều 44(2) áp dụng đến hết 2026-12-31";

/**
 * E-invoice decree lifecycle for the offline fixtures (parity with `#703` / PR #705):
 * 123/2020/NĐ-CP and 70/2025/NĐ-CP stay in force through 2026-06-30 and are replaced by
 * 254/2026/NĐ-CP from 2026-07-01. `01/VBHN-BTC` consolidates 123/2020 and follows its cutover.
 */
const OFFLINE_EINVOICE_STATUTES = Object.freeze([
  Object.freeze({
    docNumber: "123/2020/NĐ-CP",
    docType: "nd",
    nodeUri: "vn/nd/2020/123-2020-nd-cp",
    uris: Object.freeze(["vn/nd/2020/123-2020-nd-cp", "vn/nd/2020/123-nd-cp"]),
    title: "Nghị định 123/2020/NĐ-CP quy định về hóa đơn, chứng từ",
    start: MODERN_EINVOICE_START_DATE,
    end: DECREE_254_2026_EFFECTIVE_DATE,
    amendedFrom: DECREE_70_2025_EFFECTIVE_DATE,
  }),
  Object.freeze({
    docNumber: "70/2025/NĐ-CP",
    docType: "nd",
    nodeUri: "vn/nd/2025/70-2025-nd-cp",
    uris: Object.freeze(["vn/nd/2025/70-2025-nd-cp", "vn/nd/2025/70-nd-cp"]),
    title: "Nghị định 70/2025/NĐ-CP sửa đổi Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ",
    start: DECREE_70_2025_EFFECTIVE_DATE,
    end: DECREE_254_2026_EFFECTIVE_DATE,
  }),
  Object.freeze({
    docNumber: "254/2026/NĐ-CP",
    docType: "nd",
    nodeUri: "vn/nd/2026/254-nd-cp",
    uris: Object.freeze(["vn/nd/2026/254-nd-cp", "vn/nd/2026/254-2026-nd-cp"]),
    title:
      "Nghị định 254/2026/NĐ-CP quy định về hóa đơn, chứng từ (thay thế NĐ 123/2020/NĐ-CP & 70/2025/NĐ-CP)",
    start: DECREE_254_2026_EFFECTIVE_DATE,
    end: null,
  }),
  Object.freeze({
    docNumber: "01/VBHN-BTC",
    docType: "vbhn",
    nodeUri: "vn/vbhn/2024/01-vbhn-btc",
    uris: Object.freeze(["vn/vbhn/2024/01-vbhn-btc"]),
    title: "Văn bản hợp nhất 01/VBHN-BTC (tài liệu biên tập tham khảo — không thay thế văn bản gốc)",
    start: "2024-01-01",
    end: DECREE_254_2026_EFFECTIVE_DATE,
  }),
]);

function findOfflineEinvoiceStatuteByDocNumber(upperDocNumber) {
  const normalized = upperDocNumber.replace(/ND-CP$/, "NĐ-CP");
  return OFFLINE_EINVOICE_STATUTES.find((statute) => statute.docNumber === normalized) || null;
}

function findOfflineEinvoiceStatuteByUri(uri) {
  return (
    OFFLINE_EINVOICE_STATUTES.find((statute) =>
      statute.uris.some((base) => uri === base || uri.startsWith(`${base}/`))
    ) || null
  );
}

function evaluateOfflineEinvoiceStatute(statute, asOf) {
  const { docNumber, start, end, amendedFrom } = statute;
  const warnings = statute.docType === "vbhn" ? [VBHN_WARNING_TEXT.vi] : [];
  if (asOf < start) {
    warnings.push(`${docNumber} chưa có hiệu lực tại ngày tra cứu (hiệu lực từ ${start}).`);
    return { status: "not_yet_effective", inForce: false, modifyingEdges: [], warnings };
  }
  if (end && asOf >= end) {
    warnings.push(
      statute.docType === "vbhn"
        ? `Văn bản gốc Nghị định 123/2020/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 254/2026/NĐ-CP có hiệu lực từ ${end} (${ART_44_2_NOTE_VI}).`
        : `Nghị định ${docNumber} đã hết hiệu lực và được thay thế bởi Nghị định 254/2026/NĐ-CP có hiệu lực từ ${end} (${ART_44_2_NOTE_VI}).`
    );
    return {
      status: "expired",
      inForce: false,
      modifyingEdges: [
        {
          relation_type: "replaced_by",
          source_node_uri: "vn/nd/2026/254-nd-cp",
          effective_from: end,
        },
      ],
      warnings,
    };
  }
  if (amendedFrom && asOf >= amendedFrom) {
    warnings.push(`Nghị định ${docNumber} được sửa đổi, bổ sung bởi Nghị định 70/2025/NĐ-CP từ ${amendedFrom}.`);
    return {
      status: "amended",
      inForce: true,
      modifyingEdges: [
        {
          relation_type: "amended_by",
          source_node_uri: "vn/nd/2025/70-2025-nd-cp",
          effective_from: amendedFrom,
        },
      ],
      warnings,
    };
  }
  return { status: "effective", inForce: true, modifyingEdges: [], warnings };
}

function buildOfflineEinvoiceEvidence(statute, asOf) {
  const { status } = evaluateOfflineEinvoiceStatute(statute, asOf);
  return {
    doc_number: statute.docNumber,
    doc_type: statute.docType,
    node_uri: statute.nodeUri,
    title: statute.title,
    effective_date: statute.start,
    effectiveness_at_date: status,
    ...(status === "expired" ? { replaced_by: "254/2026/NĐ-CP" } : {}),
    official_url: `https://luat.app/law/${statute.nodeUri}`,
  };
}

/**
 * Evaluates point-in-time e-invoice risk + Law 48/2024/QH15 5,000,000 VND cashless payment gate.
 * Always emits canonical `decision`: `"HOLD" | "WARN" | "ALLOW"`.
 */
export function evaluateInvoiceCashlessGate(
  data,
  { invoiceDate, invoiceAmountVnd, sameDayTotalVnd, businessSummaryDegraded = false }
) {
  const warnings = Array.isArray(data?.warnings) ? [...data.warnings] : [];
  const verdict = data?.temporal_verdict || "seller_status_unverified";
  const regime = data?.applicable_regime ?? null;

  const outOfModernWindow =
    invoiceDate < MODERN_EINVOICE_START_DATE ||
    warnings.some((w) => String(w).includes("OUT_OF_MODERN_EINVOICE_WINDOW"));

  const executionGateBlocked =
    warnings.some((w) => String(w).includes("EXECUTION_GATE_BLOCKED")) ||
    verdict === "verification_required_unapproved_rule" ||
    regime?.gate4_approved !== true;

  const isLaw48Effective = invoiceDate >= LAW_48_2024_EFFECTIVE_DATE;
  const statutoryThresholdVnd = isLaw48Effective
    ? LAW_48_2024_CASHLESS_THRESHOLD_VND
    : PRE_2025_CASHLESS_THRESHOLD_VND;

  const effectiveAmountVnd = Math.max(
    typeof invoiceAmountVnd === "number" ? invoiceAmountVnd : -1,
    typeof sameDayTotalVnd === "number" ? sameDayTotalVnd : -1
  );

  let effectiveThresholdVnd;
  if (outOfModernWindow) {
    effectiveThresholdVnd = null;
  } else if (executionGateBlocked) {
    effectiveThresholdVnd =
      typeof regime?.cashless_threshold_vnd === "number" && Number.isFinite(regime.cashless_threshold_vnd)
        ? regime.cashless_threshold_vnd
        : null;
  } else if (isLaw48Effective) {
    // Unconditionally enforce Law 48/2024/QH15 5,000,000 VND statutory threshold
    effectiveThresholdVnd = LAW_48_2024_CASHLESS_THRESHOLD_VND;
  } else {
    const upstreamThreshold =
      typeof regime?.cashless_threshold_vnd === "number" &&
      Number.isFinite(regime.cashless_threshold_vnd) &&
      regime.cashless_threshold_vnd > 0
        ? regime.cashless_threshold_vnd
        : statutoryThresholdVnd;
    effectiveThresholdVnd = Math.min(upstreamThreshold, statutoryThresholdVnd);
  }

  let cashlessProofRequired = regime?.cashless_proof_required ?? null;
  if (!outOfModernWindow && !executionGateBlocked) {
    if (effectiveAmountVnd >= effectiveThresholdVnd) {
      cashlessProofRequired = "mandatory";
    } else if (!cashlessProofRequired) {
      if (effectiveAmountVnd >= 0) {
        cashlessProofRequired =
          typeof sameDayTotalVnd === "number" ? "recommended" : "conditional_on_same_day_total";
      } else {
        cashlessProofRequired = "unknown_amount";
      }
    }
  }

  let decision = "HOLD";
  let gateAction = "HOLD";
  let degraded = Boolean(businessSummaryDegraded);
  let automatedTaxAdviceBlocked = false;
  let reasonEn = "Escalate to licensed tax adviser before VAT/CIT deduction.";
  let reasonVi = "Chuyển kế toán trưởng hoặc chuyên gia thuế kiểm tra trước khi khấu trừ thuế.";

  if (outOfModernWindow) {
    decision = "HOLD";
    gateAction = "HOLD";
    degraded = true;
    automatedTaxAdviceBlocked = true;
    reasonEn =
      "OUT_OF_MODERN_EINVOICE_WINDOW: invoice_date is before 2022-07-01 (Decree 123/2020/NĐ-CP cutover). Perform manual verification.";
    reasonVi =
      "OUT_OF_MODERN_EINVOICE_WINDOW: Ngày hóa đơn trước 01/07/2022 (mốc bắt buộc hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP). Cần kiểm tra thủ công.";
  } else if (executionGateBlocked) {
    decision = "HOLD";
    gateAction = "HOLD";
    degraded = true;
    automatedTaxAdviceBlocked = true;
    reasonEn =
      "EXECUTION_GATE_BLOCKED: Tax rule is not Gate 4 human-approved — automated VAT/CIT evaluation halted fail-closed.";
    reasonVi =
      "EXECUTION_GATE_BLOCKED: Quy tắc thuế chưa được duyệt Gate 4 — dừng đánh giá tự động và chuyển chuyên gia thuế.";
  } else if (
    businessSummaryDegraded ||
    verdict === "seller_not_found" ||
    verdict === "issued_during_adverse_notice_window" ||
    verdict === "seller_status_abnormal_date_unknown" ||
    verdict === "seller_status_unverified" ||
    verdict === "issued_before_notice"
  ) {
    decision = "HOLD";
    gateAction = verdict === "seller_not_found" ? "REFUSE" : "HOLD";
    degraded = degraded || verdict === "seller_status_unverified";
    reasonEn =
      verdict === "seller_not_found"
        ? "Supplier MST not found — hold/refuse invoice until verified on GDT portals."
        : `High supplier/invoice risk (${verdict}) — hold payment and compile explanatory dossier.`;
    reasonVi =
      verdict === "seller_not_found"
        ? "Không tìm thấy MST người bán — tạm giữ/từ chối hóa đơn cho đến khi xác minh trên cổng Tổng cục Thuế."
        : `Rủi ro hóa đơn/nhà cung cấp cao (${verdict}) — tạm giữ thanh toán (HOLD) và chuẩn bị hồ sơ giải trình.`;
  } else if (verdict === "no_notice_recorded_verify_directly") {
    if (cashlessProofRequired === "mandatory") {
      decision = "WARN";
      gateAction = "VERIFY_CASHLESS_AND_GDT";
      const lawNameEn = isLaw48Effective ? "Law 48/2024/QH15" : "prior VAT Law (< 2025-07-01)";
      const lawNameVi = isLaw48Effective ? "Luật 48/2024/QH15" : "Luật Thuế GTGT trước 01/07/2025";
      reasonEn = `No adverse notice indexed, but ${lawNameEn} non-cash payment proof is MANDATORY (>= ${effectiveThresholdVnd.toLocaleString("en-US")} VND). Verify invoice XML on GDT portal.`;
      reasonVi = `Chưa ghi nhận cảnh báo rủi ro, nhưng BẮT BUỘC chứng từ thanh toán không dùng tiền mặt theo ${lawNameVi} (>= ${effectiveThresholdVnd.toLocaleString("vi-VN")} VNĐ). Đối chiếu hóa đơn trên cổng Tổng cục Thuế.`;
    } else if (cashlessProofRequired === "unknown_amount") {
      decision = "WARN";
      gateAction = "VERIFY_AMOUNT_AND_GDT";
      const lawNameEn = isLaw48Effective ? "Law 48/2024/QH15" : "prior VAT Law (< 2025-07-01)";
      const lawNameVi = isLaw48Effective ? "Luật 48/2024/QH15" : "Luật Thuế GTGT trước 01/07/2025";
      reasonEn = `No adverse notice indexed, but invoice_amount_vnd is missing — provide invoice amount to evaluate the ${lawNameEn} ${effectiveThresholdVnd.toLocaleString("en-US")} VND cashless threshold and verify XML on GDT portal.`;
      reasonVi = `Chưa ghi nhận cảnh báo rủi ro, nhưng thiếu giá trị hóa đơn (invoice_amount_vnd) — cần nhập số tiền để đánh giá ngưỡng không dùng tiền mặt ${effectiveThresholdVnd.toLocaleString("vi-VN")} VNĐ theo ${lawNameVi} và đối chiếu trên cổng Tổng cục Thuế.`;
    } else {
      decision = "ALLOW";
      gateAction = "PROCEED_VERIFY_DIRECTLY";
      reasonEn =
        "No adverse notice indexed — verify invoice XML on https://tracuuhoadon.gdt.gov.vn/ and monitor same-day aggregate totals.";
      reasonVi =
        "Chưa ghi nhận cảnh báo rủi ro — vẫn cần đối chiếu mã hóa đơn trên https://tracuuhoadon.gdt.gov.vn/ và cộng dồn tổng hóa đơn cùng ngày.";
    }
  }

  return {
    decision,
    gate_action: gateAction,
    degraded,
    automated_tax_advice_blocked: automatedTaxAdviceBlocked,
    temporal_verdict: verdict,
    reason_en: reasonEn,
    reason_vi: reasonVi,
    cashless_gate: {
      law_reference: isLaw48Effective ? "Law 48/2024/QH15" : "Prior VAT Law (< 2025-07-01)",
      effective_date: isLaw48Effective ? LAW_48_2024_EFFECTIVE_DATE : MODERN_EINVOICE_START_DATE,
      threshold_vnd: effectiveThresholdVnd,
      cashless_proof_required: cashlessProofRequired,
      invoice_amount_vnd: invoiceAmountVnd ?? null,
      same_day_total_vnd: sameDayTotalVnd ?? null,
    },
    official_deep_links: sanitizeOfficialDeepLinks(
      data?.official_deep_links || data?.business_risk_summary?.official_deep_links
    ),
    statutory_citations: Array.isArray(data?.statutory_citations) ? data.statutory_citations : [],
    explanatory_dossier_checklist: Array.isArray(data?.explanatory_dossier_checklist)
      ? data.explanatory_dossier_checklist
      : [],
    warnings,
  };
}

// ============================================================================
// 3. Deterministic Offline Fixtures (#545 & Law 48/2024/QH15 Parity)
// ============================================================================

const BASE_DEEP_LINKS = Object.freeze({
  gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
  gdt_invoice_risk_lookup: "https://tracuuhoadon.gdt.gov.vn/",
  gdt_public_disclosure: "https://www.gdt.gov.vn/",
  court_judgments_search: "https://anle.toaan.gov.vn/",
});

export function getOfflineFixtureResponse(method, path, body = null, queryParams = null, defaultAsOfDate = "") {
  const effectiveDate = isValidIsoDate(defaultAsOfDate)
    ? defaultAsOfDate
    : formatVietnamIsoDate();
  const upperMethod = String(method || "GET").toUpperCase();

  // POST /risk/lookup
  if (upperMethod === "POST" && path === "/risk/lookup") {
    const taxCode = String(body?.tax_code || "").trim();
    if (taxCode === "0101234567" || taxCode === "001090012345") {
      return {
        ok: true,
        status: 200,
        data: {
          tax_code: taxCode,
          evaluated_at: `${effectiveDate}T09:00:00+07:00`,
          entity_profile: {
            entity_kind: taxCode.length === 12 ? "household_business" : "enterprise",
            official_name:
              taxCode.length === 12
                ? "HỘ KINH DOANH MINH ANH (OFFLINE FIXTURE)"
                : "CÔNG TY TNHH CÔNG NGHỆ MINH ANH (OFFLINE FIXTURE)",
            tax_status_code: "00",
            tax_status_verbatim: "NNT đang hoạt động (đã được cấp GCN ĐKT)",
            degraded: false,
          },
          overall_status: "no_adverse_record",
          confirmed_signals: [],
          upcoming_notices: [],
          official_deep_links: { ...BASE_DEEP_LINKS },
          coverage_disclaimers: [BILINGUAL_DISCLAIMER.vi],
        },
      };
    }

    if (taxCode === "0309998888" || taxCode === "0309998888-001" || taxCode === "0312345678") {
      return {
        ok: true,
        status: 200,
        data: {
          tax_code: taxCode,
          evaluated_at: `${effectiveDate}T09:00:00+07:00`,
          entity_profile: {
            entity_kind: taxCode.includes("-") ? "branch" : "enterprise",
            official_name: "CÔNG TY TNHH THƯƠNG MẠI RỦI RO MẪU (OFFLINE FIXTURE)",
            tax_status_code: "06",
            tax_status_verbatim: "NNT không hoạt động tại địa chỉ đã đăng ký",
            degraded: false,
          },
          overall_status: "adverse_bulletin_recorded",
          confirmed_signals: [
            {
              notice_type: "tax_abandoned_address",
              notice_number: "TB-2025/CCT-Q1",
              issuing_authority: "Chi cục Thuế khu vực II",
              notice_date: "2025-07-15",
              effective_from: "2025-07-15",
              status_summary_verbatim:
                "Thông báo người nộp thuế không hoạt động tại địa chỉ đã đăng ký.",
              source_url: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
              is_active: true,
            },
          ],
          upcoming_notices: [],
          official_deep_links: { ...BASE_DEEP_LINKS },
          coverage_disclaimers: [BILINGUAL_DISCLAIMER.vi],
        },
      };
    }

    if (taxCode === "0100000000") {
      return {
        ok: true,
        status: 200,
        data: {
          tax_code: taxCode,
          evaluated_at: `${effectiveDate}T09:00:00+07:00`,
          entity_profile: {
            entity_kind: "enterprise",
            official_name: null,
            tax_status_code: "unknown",
            tax_status_verbatim: "Không thể xác minh trạng thái từ cổng thuế",
            degraded: true,
          },
          overall_status: "status_unverified",
          confirmed_signals: [],
          upcoming_notices: [],
          official_deep_links: { ...BASE_DEEP_LINKS },
          coverage_disclaimers: [BILINGUAL_DISCLAIMER.vi],
        },
      };
    }

    return {
      ok: true,
      status: 200,
      data: {
        tax_code: taxCode,
        evaluated_at: `${effectiveDate}T09:00:00+07:00`,
        entity_profile: {
          entity_kind: "unknown",
          official_name: null,
          tax_status_code: "not_found",
          tax_status_verbatim: "Không tìm thấy mã số thuế trong tập dữ liệu offline",
          degraded: false,
        },
        overall_status: "not_found",
        confirmed_signals: [],
        upcoming_notices: [],
        official_deep_links: { ...BASE_DEEP_LINKS },
        coverage_disclaimers: [BILINGUAL_DISCLAIMER.vi],
      },
    };
  }

  // POST /risk/invoice-check
  if (upperMethod === "POST" && path === "/risk/invoice-check") {
    const taxCode = String(body?.tax_code || "").trim();
    const invoiceDate = isValidIsoDate(body?.invoice_date) ? body.invoice_date : effectiveDate;
    const invoiceAmountVnd = typeof body?.invoice_amount_vnd === "number" ? body.invoice_amount_vnd : undefined;
    const sameDayTotalVnd = typeof body?.same_day_total_vnd === "number" ? body.same_day_total_vnd : undefined;
    const invoiceType = body?.invoice_type || "vat_einvoice";

    const riskResp = getOfflineFixtureResponse("POST", "/risk/lookup", { tax_code: taxCode }, null, effectiveDate);
    const businessRisk = riskResp.data;
    const warnings = [];

    if (invoiceDate < MODERN_EINVOICE_START_DATE) {
      warnings.push(
        "OUT_OF_MODERN_EINVOICE_WINDOW: Mandatory e-invoicing under Decree 123/2020/NĐ-CP took full effect on 2022-07-01."
      );
    }

    const einvoiceDecree = findOfflineEinvoiceStatuteByDocNumber(
      invoiceDate >= DECREE_254_2026_EFFECTIVE_DATE ? "254/2026/NĐ-CP" : "123/2020/NĐ-CP"
    );
    const isLaw48 = invoiceDate >= LAW_48_2024_EFFECTIVE_DATE;
    const thresholdVnd = isLaw48 ? LAW_48_2024_CASHLESS_THRESHOLD_VND : PRE_2025_CASHLESS_THRESHOLD_VND;
    const effectiveAmount = Math.max(
      typeof invoiceAmountVnd === "number" ? invoiceAmountVnd : -1,
      typeof sameDayTotalVnd === "number" ? sameDayTotalVnd : -1
    );

    let cashlessProofRequired = "unknown_amount";
    if (effectiveAmount >= thresholdVnd) {
      cashlessProofRequired = "mandatory";
    } else if (effectiveAmount >= 0) {
      cashlessProofRequired =
        typeof sameDayTotalVnd === "number" ? "recommended" : "conditional_on_same_day_total";
    }

    let temporalVerdict = "no_notice_recorded_verify_directly";
    if (businessRisk.overall_status === "not_found") {
      temporalVerdict = "seller_not_found";
    } else if (businessRisk.overall_status === "adverse_bulletin_recorded") {
      temporalVerdict = invoiceDate >= "2025-07-15" ? "issued_during_adverse_notice_window" : "issued_before_notice";
    } else if (businessRisk.overall_status === "status_unverified") {
      temporalVerdict = "seller_status_unverified";
    }

    if (cashlessProofRequired === "mandatory" && isLaw48) {
      warnings.push(
        `Law 48/2024/QH15 non-cash payment proof is MANDATORY (amount/same-day total >= ${LAW_48_2024_CASHLESS_THRESHOLD_VND.toLocaleString("en-US")} VND effective 2025-07-01).`
      );
    }

    return {
      ok: true,
      status: 200,
      data: {
        tax_code: taxCode,
        invoice_date: invoiceDate,
        invoice_type: invoiceType,
        temporal_verdict: temporalVerdict,
        applicable_regime:
          invoiceDate < MODERN_EINVOICE_START_DATE
            ? null
            : {
                regime_label: isLaw48
                  ? "Law 48/2024/QH15 (VAT Law 2024 — 5,000,000 VND cashless threshold effective 2025-07-01)"
                  : "Pre-2025-07-01 VAT Law regime (20,000,000 VND cashless threshold)",
                gate4_approved: true,
                cashless_threshold_vnd: thresholdVnd,
                cashless_proof_required: cashlessProofRequired,
              },
        statutory_citations: [
          {
            node_uri: "vn/luat/2024/48-2024-qh15",
            doc_number: "48/2024/QH15",
            luat_url: "https://luat.app/law/vn/luat/2024/48-2024-qh15",
            heading: "Luật Thuế GTGT 2024 (ngưỡng không dùng tiền mặt 5.000.000 VNĐ từ 01/07/2025)",
          },
          {
            node_uri: einvoiceDecree.nodeUri,
            doc_number: einvoiceDecree.docNumber,
            luat_url: `https://luat.app/law/${einvoiceDecree.nodeUri}`,
            heading: einvoiceDecree.title,
          },
        ],
        explanatory_dossier_checklist: [
          {
            item_code: "CONTRACT_PO",
            title_vi: "Hợp đồng kinh tế / Đơn đặt hàng (PO)",
            required_level: "mandatory",
            notes_vi: "Đối chiếu tên hàng hóa, số lượng, đơn giá khớp hóa đơn điện tử.",
          },
          {
            item_code: "CASHLESS_PAYMENT_PROOF",
            title_vi: "Chứng từ thanh toán không dùng tiền mặt (UNC ngân hàng)",
            required_level: cashlessProofRequired === "mandatory" ? "mandatory" : "conditional",
            notes_vi: "Bắt buộc từ 01/07/2025 đối với hóa đơn hoặc tổng cùng ngày >= 5.000.000 VNĐ theo Luật 48/2024/QH15.",
          },
        ],
        warnings,
        official_deep_links: { ...BASE_DEEP_LINKS },
        business_risk_summary: businessRisk,
      },
    };
  }

  // POST /citations/verify
  if (upperMethod === "POST" && path === "/citations/verify") {
    const docNum = String(body?.cited_doc_number || "").trim();
    const asOf = isValidIsoDate(body?.as_of_date) ? body.as_of_date : effectiveDate;
    const upper = docNum.toUpperCase();

    if (upper === "01/2021/NĐ-CP" || upper === "01/2021/ND-CP") {
      const isExpired = asOf >= DECREE_168_2025_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          verdict: isExpired ? "expired" : "supported",
          citation_exists: true,
          effective_on_date: !isExpired,
          evidence_pack: {
            query_as_of_date: asOf,
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [
              {
                doc_number: "01/2021/NĐ-CP",
                doc_type: "nd",
                node_uri: "vn/nd/2021/01-2021-nd-cp",
                title: "Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp",
                effective_date: "2021-01-04",
                effectiveness_at_date: isExpired ? "expired" : "effective",
                replaced_by: "168/2025/NĐ-CP",
                official_url: "https://luat.app/law/vn/nd/2021/01-2021-nd-cp",
              },
            ],
            wiki_context: [],
            warnings: isExpired
              ? [
                  "Nghị định 01/2021/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 168/2025/NĐ-CP có hiệu lực từ 2025-07-01.",
                ]
              : [],
          },
        },
      };
    }

    if (upper === "168/2025/NĐ-CP" || upper === "168/2025/ND-CP") {
      const isEffective = asOf >= DECREE_168_2025_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          verdict: isEffective ? "supported" : "not_yet_effective",
          citation_exists: true,
          effective_on_date: isEffective,
          evidence_pack: {
            query_as_of_date: asOf,
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [
              {
                doc_number: "168/2025/NĐ-CP",
                doc_type: "nd",
                node_uri: "vn/nd/2025/168-2025-nd-cp",
                title: "Nghị định 168/2025/NĐ-CP về đăng ký doanh nghiệp",
                effective_date: DECREE_168_2025_EFFECTIVE_DATE,
                effectiveness_at_date: isEffective ? "effective" : "not_yet_effective",
                official_url: "https://luat.app/law/vn/nd/2025/168-2025-nd-cp",
              },
            ],
            wiki_context: [],
            warnings: isEffective ? [] : ["Nghị định 168/2025/NĐ-CP chưa có hiệu lực tại ngày tra cứu."],
          },
        },
      };
    }

    if (upper === "59/2020/QH14") {
      const isEffective = asOf >= "2021-01-01";
      return {
        ok: true,
        status: 200,
        data: {
          verdict: isEffective ? "supported" : "not_yet_effective",
          citation_exists: true,
          effective_on_date: isEffective,
          evidence_pack: {
            query_as_of_date: asOf,
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [
              {
                doc_number: "59/2020/QH14",
                doc_type: "luat",
                node_uri: "vn/luat/2020/59-2020-qh14",
                title: "Luật Doanh nghiệp 2020 (59/2020/QH14)",
                effective_date: "2021-01-01",
                effectiveness_at_date: isEffective ? "effective" : "not_yet_effective",
                official_url: "https://luat.app/law/vn/luat/2020/59-2020-qh14",
              },
            ],
            wiki_context: [],
            warnings: [],
          },
        },
      };
    }

    if (upper === "48/2024/QH15") {
      const isEffective = asOf >= LAW_48_2024_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          verdict: isEffective ? "supported" : "not_yet_effective",
          citation_exists: true,
          effective_on_date: isEffective,
          evidence_pack: {
            query_as_of_date: asOf,
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [
              {
                doc_number: "48/2024/QH15",
                doc_type: "luat",
                node_uri: "vn/luat/2024/48-2024-qh15",
                title: "Luật Thuế giá trị gia tăng 2024 (48/2024/QH15)",
                effective_date: LAW_48_2024_EFFECTIVE_DATE,
                effectiveness_at_date: isEffective ? "effective" : "not_yet_effective",
                official_url: "https://luat.app/law/vn/luat/2024/48-2024-qh15",
              },
            ],
            wiki_context: [],
            warnings: [],
          },
        },
      };
    }

    const einvoiceStatute = findOfflineEinvoiceStatuteByDocNumber(upper);
    if (einvoiceStatute) {
      const evaluation = evaluateOfflineEinvoiceStatute(einvoiceStatute, asOf);
      const isVbhn = einvoiceStatute.docType === "vbhn";
      const evidence = [buildOfflineEinvoiceEvidence(einvoiceStatute, asOf)];
      if (isVbhn) {
        evidence.push(
          buildOfflineEinvoiceEvidence(findOfflineEinvoiceStatuteByDocNumber("123/2020/NĐ-CP"), asOf)
        );
      }
      return {
        ok: true,
        status: 200,
        data: {
          verdict: evaluation.inForce ? "supported" : evaluation.status,
          citation_exists: true,
          effective_on_date: evaluation.inForce,
          evidence_pack: {
            query_as_of_date: asOf,
            answer_mode: "knowledge",
            confidence: isVbhn ? "medium" : "high",
            evidence,
            wiki_context: [],
            warnings: evaluation.warnings,
          },
        },
      };
    }

    // Other VBHN references do not inherit the 123/2020 -> 254/2026 cutover.
    if (isConsolidatedVbhn(docNum)) {
      return {
        ok: true,
        status: 200,
        data: {
          verdict: "supported",
          citation_exists: true,
          effective_on_date: true,
          evidence_pack: {
            query_as_of_date: asOf,
            answer_mode: "knowledge",
            confidence: "medium",
            evidence: [
              {
                doc_number: docNum,
                doc_type: "vbhn",
                title: `Văn bản hợp nhất ${docNum} (tài liệu biên tập tham khảo — không thay thế văn bản gốc)`,
              },
            ],
            wiki_context: [],
            warnings: [VBHN_WARNING_TEXT.vi],
          },
        },
      };
    }

    return {
      ok: true,
      status: 200,
      data: {
        verdict: "not_found",
        citation_exists: false,
        effective_on_date: null,
        evidence_pack: {
          query_as_of_date: asOf,
          answer_mode: "abstain",
          confidence: "insufficient_evidence",
          evidence: [],
          wiki_context: [],
          warnings: [`Không tìm thấy văn bản "${docNum}" trong tập dữ liệu offline.`],
        },
      },
    };
  }

  // POST /effectiveness
  if (upperMethod === "POST" && path === "/effectiveness") {
    const uri = String(body?.doc_uri_or_node_uri || "").trim().toLowerCase();
    const asOf = isValidIsoDate(body?.as_of_date) ? body.as_of_date : effectiveDate;

    if (uri === "vn/nd/2021/01-2021-nd-cp" || uri === "vn/nd/2021/01-nd-cp") {
      const expired = asOf >= DECREE_168_2025_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          uri,
          as_of_date: asOf,
          effectiveness_status: expired ? "expired" : "effective",
          valid_range: ["2021-01-04", DECREE_168_2025_EFFECTIVE_DATE],
          modifying_edges: expired
            ? [
                {
                  relation_type: "replaced_by",
                  source_node_uri: "vn/nd/2025/168-2025-nd-cp",
                  effective_from: DECREE_168_2025_EFFECTIVE_DATE,
                },
              ]
            : [],
          warnings: expired
            ? ["Nghị định 01/2021/NĐ-CP hết hiệu lực từ 2025-07-01 (thay thế bởi Nghị định 168/2025/NĐ-CP)."]
            : [],
        },
      };
    }

    if (uri === "vn/nd/2025/168-2025-nd-cp" || uri === "vn/nd/2025/168-nd-cp") {
      const isEff = asOf >= DECREE_168_2025_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          uri,
          as_of_date: asOf,
          effectiveness_status: isEff ? "effective" : "not_yet_effective",
          valid_range: [DECREE_168_2025_EFFECTIVE_DATE, null],
          modifying_edges: [],
          warnings: isEff ? [] : ["Nghị định 168/2025/NĐ-CP chưa có hiệu lực (từ 2025-07-01)."],
        },
      };
    }

    const einvoiceStatute = findOfflineEinvoiceStatuteByUri(uri);
    if (einvoiceStatute) {
      const evaluation = evaluateOfflineEinvoiceStatute(einvoiceStatute, asOf);
      return {
        ok: true,
        status: 200,
        data: {
          uri,
          as_of_date: asOf,
          effectiveness_status: evaluation.status,
          valid_range: [einvoiceStatute.start, einvoiceStatute.end],
          modifying_edges: evaluation.modifyingEdges,
          warnings: evaluation.warnings,
        },
      };
    }

    if (isConsolidatedVbhn(uri)) {
      return {
        ok: true,
        status: 200,
        data: {
          uri,
          as_of_date: asOf,
          effectiveness_status: "effective",
          valid_range: ["2024-01-01", null],
          modifying_edges: [],
          warnings: [VBHN_WARNING_TEXT.vi],
        },
      };
    }

    const knownEffectiveDates = {
      "vn/luat/2020/59-2020-qh14": "2021-01-01",
      "vn/luat/2024/48-2024-qh15": LAW_48_2024_EFFECTIVE_DATE,
      "vn/nd/2023/26-2023-nd-cp": "2023-07-15",
    };

    if (Object.hasOwn(knownEffectiveDates, uri)) {
      const start = knownEffectiveDates[uri];
      const isEff = asOf >= start;
      return {
        ok: true,
        status: 200,
        data: {
          uri,
          as_of_date: asOf,
          effectiveness_status: isEff ? "effective" : "not_yet_effective",
          valid_range: [start, null],
          modifying_edges: [],
          warnings: isEff ? [] : [`Văn bản ${uri} chưa có hiệu lực (hiệu lực từ ${start}).`],
        },
      };
    }

    return {
      ok: true,
      status: 200,
      data: {
        uri,
        as_of_date: asOf,
        effectiveness_status: "unknown",
        valid_range: null,
        modifying_edges: [],
        warnings: [`Không tìm thấy Canonical URI "${uri}" trong tập dữ liệu offline — fail-closed HOLD.`],
      },
    };
  }

  // GET /procedures/{code}
  if (upperMethod === "GET" && path.startsWith("/procedures/")) {
    const code = decodeURIComponent(path.slice("/procedures/".length));
    const asOf = isValidIsoDate(queryParams?.as_of_date) ? queryParams.as_of_date : effectiveDate;
    const postDecree168 = asOf >= DECREE_168_2025_EFFECTIVE_DATE;

    if (code === "2.002043" || code.startsWith("2.002043.")) {
      return {
        ok: true,
        status: 200,
        data: {
          procedure_code: code,
          slug: "dang-ky-thanh-lap-doanh-nghiep",
          name: "Đăng ký thành lập doanh nghiệp (mẫu cảnh báo trôi căn cứ pháp lý #545)",
          promulgating_agency_name: "Bộ Tài chính",
          executing_agencies: "Phòng Đăng ký kinh doanh - Sở Tài chính cấp tỉnh",
          is_full_process: true,
          has_drift_alert: postDecree168,
          legal_basis_count: 2,
          linked_legal_basis_count: 2,
          as_of_date: asOf,
          source_url: `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${encodeURIComponent(code)}`,
          legal_bases: [
            {
              doc_number: "59/2020/QH14",
              doc_uri: "vn/luat/2020/59-2020-qh14",
              drift_alert: false,
              drift_severity: null,
              drift_message: "",
            },
            {
              doc_number: "01/2021/NĐ-CP",
              doc_uri: "vn/nd/2021/01-2021-nd-cp",
              drift_alert: postDecree168,
              drift_severity: postDecree168 ? "expired" : null,
              drift_message: postDecree168
                ? "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01)."
                : "",
              superseded_by: postDecree168
                ? {
                    doc_number: "168/2025/NĐ-CP",
                    doc_uri: "vn/nd/2025/168-2025-nd-cp",
                    effective_date: DECREE_168_2025_EFFECTIVE_DATE,
                  }
                : null,
            },
          ],
        },
      };
    }

    if (code === "1.001193") {
      return {
        ok: true,
        status: 200,
        data: {
          procedure_code: "1.001193",
          slug: "dang-ky-thue-lan-dau",
          name: "Đăng ký thuế lần đầu đối với tổ chức, doanh nghiệp",
          promulgating_agency_name: "Bộ Tài chính",
          executing_agencies: "Cơ quan thuế quản lý trực tiếp",
          is_full_process: true,
          has_drift_alert: false,
          legal_basis_count: 1,
          linked_legal_basis_count: 1,
          as_of_date: asOf,
          source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
          legal_bases: [
            {
              doc_number: "38/2019/QH14",
              doc_uri: "vn/luat/2019/38-2019-qh14",
              drift_alert: false,
              drift_severity: null,
              drift_message: "",
            },
          ],
        },
      };
    }

    if (code === "1.004602") {
      const postDecree254 = asOf >= DECREE_254_2026_EFFECTIVE_DATE;
      return {
        ok: true,
        status: 200,
        data: {
          procedure_code: "1.004602",
          slug: "dang-ky-su-dung-hoa-don-dien-tu",
          name: "Đăng ký, thay đổi thông tin sử dụng hóa đơn điện tử",
          promulgating_agency_name: "Bộ Tài chính",
          executing_agencies: "Cơ quan thuế quản lý trực tiếp",
          is_full_process: true,
          has_drift_alert: postDecree254,
          legal_basis_count: 1,
          linked_legal_basis_count: 1,
          as_of_date: asOf,
          source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
          legal_bases: [
            {
              doc_number: "123/2020/NĐ-CP",
              doc_uri: "vn/nd/2020/123-2020-nd-cp",
              drift_alert: postDecree254,
              drift_severity: postDecree254 ? "expired" : null,
              drift_message: postDecree254
                ? "Legal basis 123/2020/NĐ-CP expired (replaced by Decree 254/2026/NĐ-CP effective 2026-07-01; Art. 44(2) paper-receipt transitional exception until 2026-12-31)."
                : "",
              superseded_by: postDecree254
                ? {
                    doc_number: "254/2026/NĐ-CP",
                    doc_uri: "vn/nd/2026/254-nd-cp",
                    effective_date: DECREE_254_2026_EFFECTIVE_DATE,
                  }
                : null,
            },
          ],
        },
      };
    }

    return { ok: false, status: 404, message: `Offline fixture not found for TTHC ${code}` };
  }

  // GET /hs-codes/{code}
  if (upperMethod === "GET" && path.startsWith("/hs-codes/")) {
    const code = decodeURIComponent(path.slice("/hs-codes/".length));
    if (code === "85171300") {
      return {
        ok: true,
        status: 200,
        data: {
          code: "85171300",
          code_formatted: "8517.13.00",
          level: 8,
          description_vi: "Điện thoại thông minh (Smartphones)",
          description_en: "Smartphones",
          mfn_rate_pct: 0,
          source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
          source_url: "https://luat.app/law/vn/nd/2023/26-2023-nd-cp",
          rates: [
            { regime: "MFN", rate_pct: 0, rate_text: "0%", co_form: null },
            { regime: "EVFTA", rate_pct: 0, rate_text: "0%", co_form: "EUR.1 / REX" },
            { regime: "ATIGA", rate_pct: 0, rate_text: "0%", co_form: "Form D" },
            { regime: "VAT", rate_pct: 10, rate_text: "10%", co_form: null },
          ],
        },
      };
    }
    if (code === "09012110") {
      return {
        ok: true,
        status: 200,
        data: {
          code: "09012110",
          code_formatted: "0901.21.10",
          level: 8,
          description_vi: "Cà phê đã rang, chưa khử chất cafein, chưa xay",
          description_en: "Coffee, roasted, not decaffeinated, unground",
          mfn_rate_pct: 15,
          source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
          source_url: "https://luat.app/law/vn/nd/2023/26-2023-nd-cp",
          rates: [
            { regime: "MFN", rate_pct: 15, rate_text: "15%", co_form: null },
            { regime: "EVFTA", rate_pct: 0, rate_text: "0%", co_form: "EUR.1 / REX" },
            { regime: "CPTPP", rate_pct: 0, rate_text: "0%", co_form: "CPTPP C/O" },
            { regime: "VAT", rate_pct: 10, rate_text: "10%", co_form: null },
          ],
        },
      };
    }
    if (code === "33049930") {
      return {
        ok: true,
        status: 200,
        data: {
          code: "33049930",
          code_formatted: "3304.99.30",
          level: 8,
          description_vi: "Kem dưỡng da mặt và kem dưỡng da khác",
          description_en: "Other face and skin creams and lotions",
          mfn_rate_pct: 20,
          source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
          source_url: "https://luat.app/law/vn/nd/2023/26-2023-nd-cp",
          rates: [
            { regime: "MFN", rate_pct: 20, rate_text: "20%", co_form: null },
            { regime: "AKFTA", rate_pct: 0, rate_text: "0%", co_form: "Form AK" },
            { regime: "EVFTA", rate_pct: 0, rate_text: "0%", co_form: "EUR.1 / REX" },
            { regime: "VAT", rate_pct: 10, rate_text: "10%", co_form: null },
          ],
        },
      };
    }
    return { ok: false, status: 404, message: `Offline fixture not found for HS ${code}` };
  }

  return { ok: false, status: 404, message: `Unknown offline endpoint: ${upperMethod} ${path}` };
}

// ============================================================================
// 4. Server-Side DOS Legal Core REST v1 Client + Email Compliance Orchestrator
// ============================================================================

export function createDosLawClient({
  apiKey = "",
  baseUrl = DEFAULT_DOS_LAW_BASE_URL,
  allowLoopback = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
  fetchImpl = globalThis.fetch,
  secretsToRedact = [],
} = {}) {
  const validatedBaseUrl = validateDosLawBaseUrl(baseUrl, { allowLoopback });
  const cleanApiKey = typeof apiKey === "string" ? apiKey.trim() : "";
  const allSecrets = [...(cleanApiKey ? [cleanApiKey] : []), ...secretsToRedact];

  async function request(method, path, { body = undefined, queryParams = null } = {}) {
    if (!cleanApiKey) {
      const err = new Error("Server-side DOS_API_KEY is not configured for live BFF requests.");
      err.code = "BFF_MISSING_API_KEY";
      err.status = 503;
      throw err;
    }

    let url = `${validatedBaseUrl}${path}`;
    if (queryParams && typeof queryParams === "object") {
      const qs = Object.entries(queryParams)
        .filter(([, v]) => v !== undefined && v !== null && String(v) !== "")
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join("&");
      if (qs) url += `?${qs}`;
    }

    return fetchJsonStrict(url, {
      method,
      headers: {
        Authorization: `Bearer ${cleanApiKey}`,
        "X-Request-Id": `outlook-addin-${crypto.randomUUID()}`,
      },
      body,
      timeoutMs,
      maxResponseBytes,
      allowLoopback,
      secretsToRedact: allSecrets,
      fetchImpl,
    });
  }

  return {
    baseUrl: validatedBaseUrl,
    request,
    verifyCitation({ claimText, citedDocNumber, citedArticle = "", asOfDate }) {
      const payload = {
        claim_text: String(claimText || "").slice(0, 4000),
        cited_doc_number: String(citedDocNumber || "").slice(0, 128),
        as_of_date: validateIsoDate(asOfDate, "as_of_date"),
      };
      if (citedArticle && String(citedArticle).trim()) {
        payload.cited_article = String(citedArticle).trim().slice(0, 128);
      }
      return request("POST", "/citations/verify", { body: payload });
    },
    checkEffectiveness(uri, asOfDate) {
      return request("POST", "/effectiveness", {
        body: {
          doc_uri_or_node_uri: String(uri || "").trim().toLowerCase(),
          as_of_date: validateIsoDate(asOfDate, "as_of_date"),
        },
      });
    },
    getProcedure(code, asOfDate) {
      const validCode = validateProcedureCodeOrSlug(code);
      return request("GET", `/procedures/${encodeURIComponent(validCode)}`, {
        queryParams: { as_of_date: validateIsoDate(asOfDate, "as_of_date") },
      });
    },
    getHsTariff(code, { regime = null, asOfDate = null } = {}) {
      const digits = normalizeHsCode(code);
      const validRegime = validateHsRegime(regime);
      const queryParams = {};
      if (validRegime) queryParams.regime = validRegime;
      if (asOfDate) queryParams.as_of = validateIsoDate(asOfDate, "as_of");
      return request("GET", `/hs-codes/${encodeURIComponent(digits)}`, { queryParams });
    },
    lookupVendorRisk(taxCode) {
      const validMst = validateTaxCode(taxCode);
      return request("POST", "/risk/lookup", { body: { tax_code: validMst } });
    },
    checkInvoiceRisk({ taxCode, invoiceDate, invoiceAmountVnd, sameDayTotalVnd, invoiceType = "vat_einvoice" }) {
      const validMst = validateTaxCode(taxCode);
      const validDate = validateIsoDate(invoiceDate, "invoice_date");
      const validType = validateInvoiceType(invoiceType);
      const body = {
        tax_code: validMst,
        invoice_date: validDate,
        invoice_type: validType,
      };
      if (typeof invoiceAmountVnd === "number") body.invoice_amount_vnd = invoiceAmountVnd;
      if (typeof sameDayTotalVnd === "number") body.same_day_total_vnd = sameDayTotalVnd;
      return request("POST", "/risk/invoice-check", { body });
    },
  };
}

/**
 * End-to-end Outlook email legal compliance audit orchestrator.
 * Runs in deterministic offline mode (`offline: true`) or against live `https://api.dos.ai/v1/law`.
 */
export async function auditEmailCompliance(emailInput, options = {}) {
  const lang = options.lang === "en" ? "en" : "vi";
  const offline = options.offline === true;
  const asOfDate = options.asOfDate
    ? validateIsoDate(options.asOfDate, "as_of_date")
    : formatVietnamIsoDate(options.now ? options.now() : new Date());
  const extracted = extractEmailEntities(emailInput);
  const callerProvidedInvoiceDate = Boolean(options.invoiceDate);
  let explicitInvoiceDate = options.invoiceDate
    ? validateIsoDate(options.invoiceDate, "invoice_date")
    : extracted.extractedInvoiceDate || null;
  // When an invoice date came ONLY from abbreviated `Ngày HĐ`, evaluate against the stricter of that date and `asOfDate`:
  // keep `< 2022-07-01` (pre-modern HOLD), otherwise take the later date so an ambiguous contract date never relaxes Law 48/2024 5M.
  if (
    !callerProvidedInvoiceDate &&
    explicitInvoiceDate &&
    extracted.invoiceDateOnlyFromAbbreviatedHd &&
    explicitInvoiceDate >= MODERN_EINVOICE_START_DATE &&
    asOfDate > explicitInvoiceDate
  ) {
    explicitInvoiceDate = asOfDate;
  }
  const invoiceDate = explicitInvoiceDate || asOfDate;
  const invoiceDateProvided = explicitInvoiceDate !== null;
  const invoiceDateAmbiguous = !callerProvidedInvoiceDate && Boolean(extracted.invoiceDateAmbiguous);

  const client = offline
    ? null
    : options.client ||
      createDosLawClient({
        apiKey: options.apiKey,
        baseUrl: options.baseUrl,
        allowLoopback: options.allowLoopback === true,
        timeoutMs: options.timeoutMs,
        maxResponseBytes: options.maxResponseBytes,
        fetchImpl: options.fetchImpl,
        secretsToRedact: options.secretsToRedact,
      });

  const secretsToRedact = [
    ...(typeof options.apiKey === "string" && options.apiKey.trim() ? [options.apiKey.trim()] : []),
    ...(Array.isArray(options.secretsToRedact) ? options.secretsToRedact : []),
  ];

  const inputTruncated = Boolean(extracted.truncated || options.inputTruncated === true);
  const entitiesTruncated = Boolean(extracted.entitiesTruncated);
  const effectiveAmountVnd =
    typeof options.invoiceAmountVnd === "number"
      ? options.invoiceAmountVnd
      : extracted.maxInvoiceAmountVnd ?? undefined;
  const effectiveSameDayVnd =
    typeof options.sameDayTotalVnd === "number" ? options.sameDayTotalVnd : undefined;

  const fxNeedsConversion =
    Boolean(extracted.hasForeignCurrencyAmount) && options.invoiceAmountVnd === undefined;
  const applicableThresholdVnd =
    invoiceDate < MODERN_EINVOICE_START_DATE
      ? null
      : invoiceDate >= LAW_48_2024_EFFECTIVE_DATE
        ? LAW_48_2024_CASHLESS_THRESHOLD_VND
        : PRE_2025_CASHLESS_THRESHOLD_VND;
  const hasUnclassifiedThresholdAmount =
    options.invoiceAmountVnd === undefined &&
    extracted.hasInvoiceContext &&
    typeof extracted.maxUnclassifiedGroupedAmountVnd === "number" &&
    applicableThresholdVnd !== null &&
    extracted.maxUnclassifiedGroupedAmountVnd >= applicableThresholdVnd &&
    (effectiveAmountVnd === undefined || extracted.maxUnclassifiedGroupedAmountVnd > effectiveAmountVnd);
  const hasAmbiguousScaledThresholdAmount =
    options.invoiceAmountVnd === undefined &&
    typeof extracted.maxAmbiguousScaledAmountVnd === "number" &&
    applicableThresholdVnd !== null &&
    extracted.maxAmbiguousScaledAmountVnd >= applicableThresholdVnd &&
    (effectiveAmountVnd === undefined || extracted.maxAmbiguousScaledAmountVnd > effectiveAmountVnd);
  const hasAmbiguousUnitScale =
    options.invoiceAmountVnd === undefined && Boolean(extracted.ambiguousTableUnitScale);
  const hasMultipleInvoiceAmountsWithoutSameDayTotal =
    effectiveSameDayVnd === undefined &&
    applicableThresholdVnd !== null &&
    Array.isArray(extracted.invoiceAmountOccurrencesVnd) &&
    extracted.invoiceAmountOccurrencesVnd.length > 1;
  const multiInvoiceSumVnd =
    typeof extracted.invoiceAmountSumVnd === "number" ? extracted.invoiceAmountSumVnd : null;
  const multiInvoiceMeetsThreshold =
    hasMultipleInvoiceAmountsWithoutSameDayTotal &&
    multiInvoiceSumVnd !== null &&
    multiInvoiceSumVnd >= applicableThresholdVnd;
  const hasUnparsedTaxCode = Boolean(extracted.hasUnparsedTaxCode);
  let overallVerdict =
    inputTruncated ||
    entitiesTruncated ||
    fxNeedsConversion ||
    hasUnclassifiedThresholdAmount ||
    hasAmbiguousScaledThresholdAmount ||
    hasAmbiguousUnitScale ||
    multiInvoiceMeetsThreshold ||
    hasUnparsedTaxCode
      ? "WARN"
      : "ALLOW";
  const callErrors = [];
  const concurrency = Math.min(Math.max(1, Number(options.concurrency) || 4), 8);
  const totalTimeoutMs =
    Number(options.totalTimeoutMs) > 0 ? Number(options.totalTimeoutMs) : DEFAULT_AUDIT_DEADLINE_MS;
  const deadlineAt = Date.now() + totalTimeoutMs;

  function withAuditDeadline(promiseFactory) {
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 0) {
      const err = new Error(`Overall email audit deadline (${totalTimeoutMs}ms) exceeded.`);
      err.code = "AUDIT_DEADLINE_EXCEEDED";
      return Promise.reject(err);
    }
    let timer;
    return Promise.race([
      Promise.resolve().then(promiseFactory),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => {
          const err = new Error(`Overall email audit deadline (${totalTimeoutMs}ms) exceeded.`);
          err.code = "AUDIT_DEADLINE_EXCEEDED";
          reject(err);
        }, remainingMs);
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }

  // 1. Audit statutory citations (bounded concurrency + total audit deadline)
  const citationResults = await runBounded(extracted.citations, concurrency, async (cit) => {
    try {
      const resp = offline
        ? getOfflineFixtureResponse(
            "POST",
            "/citations/verify",
            {
              claim_text: cit.claimText,
              cited_doc_number: cit.citedDocNumber,
              cited_article: cit.citedArticle,
              as_of_date: asOfDate,
            },
            null,
            asOfDate
          )
        : await withAuditDeadline(() =>
            client.verifyCitation({
              claimText: cit.claimText,
              citedDocNumber: cit.citedDocNumber,
              citedArticle: cit.citedArticle,
              asOfDate,
            })
          );
      const classified = classifyCitationVerification(resp?.data, {
        isVbhn: cit.isVbhn,
        citedDocNumber: cit.citedDocNumber,
        asOfDate,
        lang,
      });
      overallVerdict = maxVerdict(overallVerdict, classified.decision);
      return {
        raw: cit.raw,
        claim_text: cit.claimText,
        citedDocNumber: cit.citedDocNumber,
        citedArticle: cit.citedArticle,
        ...classified,
      };
    } catch (err) {
      overallVerdict = maxVerdict(overallVerdict, "HOLD");
      const safeMsg = redactSecrets(err, secretsToRedact);
      callErrors.push({ scope: "citation", target: cit.citedDocNumber, decision: "HOLD", message: safeMsg });
      return {
        raw: cit.raw,
        claim_text: cit.claimText,
        citedDocNumber: cit.citedDocNumber,
        citedArticle: cit.citedArticle,
        decision: "HOLD",
        label: "ERROR",
        is_vbhn: cit.isVbhn,
        vbhn_warning: cit.isVbhn ? VBHN_WARNING_TEXT[lang] : "",
        warnings: [safeMsg],
      };
    }
  });

  // 2. Audit Canonical ELI/AKN URIs via /effectiveness
  const uriResults = await runBounded(extracted.canonicalUris, concurrency, async (uri) => {
    try {
      const resp = offline
        ? getOfflineFixtureResponse(
            "POST",
            "/effectiveness",
            { doc_uri_or_node_uri: uri, as_of_date: asOfDate },
            null,
            asOfDate
          )
        : await withAuditDeadline(() => client.checkEffectiveness(uri, asOfDate));
      const classified = classifyEffectivenessStatus(resp?.data, { canonicalUri: uri, asOfDate, lang });
      overallVerdict = maxVerdict(overallVerdict, classified.decision);
      return { uri, ...classified };
    } catch (err) {
      overallVerdict = maxVerdict(overallVerdict, "HOLD");
      const safeMsg = redactSecrets(err, secretsToRedact);
      callErrors.push({ scope: "effectiveness", target: uri, decision: "HOLD", message: safeMsg });
      return { uri, decision: "HOLD", effectiveness_status: "error", warnings: [safeMsg] };
    }
  });

  // 3. Audit DVCQG TTHC Procedures
  const procedureResults = await runBounded(extracted.procedureCodes, concurrency, async (code) => {
    try {
      const resp = offline
        ? getOfflineFixtureResponse(
            "GET",
            `/procedures/${encodeURIComponent(code)}`,
            null,
            { as_of_date: asOfDate },
            asOfDate
          )
        : await withAuditDeadline(() => client.getProcedure(code, asOfDate));
      const classified = resp?.ok
        ? classifyProcedureDrift(resp.data)
        : {
            ok: false,
            decision: "WARN",
            procedure_code: code,
            name: "",
            has_drift_alert: false,
            drift_alerts: [],
            source_url: null,
            message: resp?.message || `Procedure ${code} not found.`,
          };
      overallVerdict = maxVerdict(overallVerdict, classified.decision);
      return classified;
    } catch (err) {
      if (err?.status === 404) {
        overallVerdict = maxVerdict(overallVerdict, "WARN");
        return {
          ok: false,
          decision: "WARN",
          procedure_code: code,
          name: "",
          has_drift_alert: false,
          drift_alerts: [],
          source_url: null,
          message: redactSecrets(err, secretsToRedact),
        };
      }
      overallVerdict = maxVerdict(overallVerdict, "HOLD");
      const safeMsg = redactSecrets(err, secretsToRedact);
      callErrors.push({ scope: "procedure", target: code, decision: "HOLD", message: safeMsg });
      return {
        ok: false,
        decision: "HOLD",
        procedure_code: code,
        has_drift_alert: true,
        drift_alerts: [],
        source_url: null,
        message: safeMsg,
      };
    }
  });

  // 4. Audit HS / FTA Tariff Codes (fetch full schedule without upstream regime filter so MFN/VAT remain intact)
  const hsResults = await runBounded(extracted.hsCodes, concurrency, async (hs) => {
    try {
      const resp = offline
        ? getOfflineFixtureResponse(
            "GET",
            `/hs-codes/${encodeURIComponent(hs.code)}`,
            null,
            { as_of: asOfDate },
            asOfDate
          )
        : await withAuditDeadline(() => client.getHsTariff(hs.code, { asOfDate }));
      const normalized = resp?.ok
        ? normalizeHsTariffDetail(resp.data, extracted.ftaRegimes)
        : {
            ok: false,
            decision: "WARN",
            code: hs.code,
            code_formatted: hs.formatted,
            rates: [],
            source_url: null,
            luat_url: null,
            message: resp?.message || `HS code ${hs.formatted} not found.`,
          };
      overallVerdict = maxVerdict(overallVerdict, normalized.decision);
      return normalized;
    } catch (err) {
      const isDeadline = err?.code === "AUDIT_DEADLINE_EXCEEDED";
      const hsErrDecision = isDeadline ? "HOLD" : "WARN";
      overallVerdict = maxVerdict(overallVerdict, hsErrDecision);
      const safeMsg = redactSecrets(err, secretsToRedact);
      callErrors.push({ scope: "hs_code", target: hs.code, decision: hsErrDecision, message: safeMsg });
      return {
        ok: false,
        decision: isDeadline ? "HOLD" : "WARN",
        code: hs.code,
        code_formatted: hs.formatted,
        rates: [],
        source_url: null,
        luat_url: null,
        message: safeMsg,
      };
    }
  });

  // 5. Audit Supplier MST Risk & Law 48/2024/QH15 5,000,000 VND Cashless Invoice Gate
  const supplierResults = [];
  const invoiceResults = [];
  const taxAuditPairs = await runBounded(extracted.taxCodes, concurrency, async (taxCode) => {
    let businessDegraded = false;
    let supplierEntry;
    try {
      const riskResp = offline
        ? getOfflineFixtureResponse("POST", "/risk/lookup", { tax_code: taxCode }, null, asOfDate)
        : await withAuditDeadline(() => client.lookupVendorRisk(taxCode));
      const classifiedRisk = classifyVendorRisk(riskResp?.data);
      businessDegraded = classifiedRisk.degraded === true;
      overallVerdict = maxVerdict(overallVerdict, classifiedRisk.decision);
      supplierEntry = classifiedRisk;
    } catch (err) {
      businessDegraded = true;
      overallVerdict = maxVerdict(overallVerdict, "HOLD");
      const safeMsg = redactSecrets(err, secretsToRedact);
      callErrors.push({ scope: "supplier_risk", target: taxCode, decision: "HOLD", message: safeMsg });
      supplierEntry = {
        decision: "HOLD",
        tax_code: taxCode,
        overall_status: "error",
        degraded: true,
        confirmed_signals: [],
        official_deep_links: {},
        reason_en: safeMsg,
        reason_vi: safeMsg,
      };
    }

    const shouldRunInvoiceGate =
      effectiveAmountVnd !== undefined ||
      effectiveSameDayVnd !== undefined ||
      invoiceDateProvided ||
      extracted.hasInvoiceContext;
    let invoiceEntry = null;
    if (shouldRunInvoiceGate) {
      try {
        const invResp = offline
          ? getOfflineFixtureResponse(
              "POST",
              "/risk/invoice-check",
              {
                tax_code: taxCode,
                invoice_date: invoiceDate,
                invoice_amount_vnd: effectiveAmountVnd,
                same_day_total_vnd: effectiveSameDayVnd,
                invoice_type: options.invoiceType || "vat_einvoice",
              },
              null,
              asOfDate
            )
          : await withAuditDeadline(() =>
              client.checkInvoiceRisk({
                taxCode,
                invoiceDate,
                invoiceAmountVnd: effectiveAmountVnd,
                sameDayTotalVnd: effectiveSameDayVnd,
                invoiceType: options.invoiceType || "vat_einvoice",
              })
            );
        const gate = evaluateInvoiceCashlessGate(invResp?.data, {
          invoiceDate,
          invoiceAmountVnd: effectiveAmountVnd,
          sameDayTotalVnd: effectiveSameDayVnd,
          businessSummaryDegraded: businessDegraded,
        });
        overallVerdict = maxVerdict(overallVerdict, gate.decision);
        invoiceEntry = {
          tax_code: taxCode,
          invoice_date: invoiceDate,
          ...gate,
        };
      } catch (err) {
        overallVerdict = maxVerdict(overallVerdict, "HOLD");
        const safeMsg = redactSecrets(err, secretsToRedact);
        callErrors.push({ scope: "invoice_risk", target: taxCode, decision: "HOLD", message: safeMsg });
        invoiceEntry = {
          tax_code: taxCode,
          invoice_date: invoiceDate,
          decision: "HOLD",
          gate_action: "HOLD",
          degraded: true,
          reason_en: safeMsg,
          reason_vi: safeMsg,
          cashless_gate: {
            law_reference: "Law 48/2024/QH15",
            threshold_vnd: LAW_48_2024_CASHLESS_THRESHOLD_VND,
            cashless_proof_required: "unknown_amount",
            invoice_amount_vnd: effectiveAmountVnd ?? null,
            same_day_total_vnd: effectiveSameDayVnd ?? null,
          },
        };
      }
    }
    return { supplierEntry, invoiceEntry };
  });

  for (const pair of taxAuditPairs) {
    if (pair?.supplierEntry) supplierResults.push(pair.supplierEntry);
    if (pair?.invoiceEntry) invoiceResults.push(pair.invoiceEntry);
  }

  // 5b. Fail-closed cashless gate whenever an invoice amount, same-day total, explicit/extracted invoiceDate, or invoice context has NO Supplier MST
  if (
    extracted.taxCodes.length === 0 &&
    (effectiveAmountVnd !== undefined ||
      effectiveSameDayVnd !== undefined ||
      invoiceDateProvided ||
      extracted.hasInvoiceContext)
  ) {
    const isLaw48Effective = invoiceDate >= LAW_48_2024_EFFECTIVE_DATE;
    const outOfModernWindow = invoiceDate < MODERN_EINVOICE_START_DATE;
    const thresholdVnd = outOfModernWindow
      ? null
      : isLaw48Effective
        ? LAW_48_2024_CASHLESS_THRESHOLD_VND
        : PRE_2025_CASHLESS_THRESHOLD_VND;
    const effectiveCheckAmount = Math.max(
      typeof effectiveAmountVnd === "number" ? effectiveAmountVnd : -1,
      typeof effectiveSameDayVnd === "number" ? effectiveSameDayVnd : -1
    );
    const meetsThreshold =
      !outOfModernWindow && thresholdVnd !== null && effectiveCheckAmount >= thresholdVnd;
    const missingDecision = outOfModernWindow || meetsThreshold ? "HOLD" : "WARN";
    overallVerdict = maxVerdict(overallVerdict, missingDecision);

    invoiceResults.push({
      tax_code: null,
      invoice_date: invoiceDate,
      decision: missingDecision,
      gate_action: missingDecision === "HOLD" ? "HOLD" : "VERIFY_SUPPLIER_MST_AND_GDT",
      degraded: false,
      automated_tax_advice_blocked: outOfModernWindow,
      temporal_verdict: "supplier_mst_missing",
      reason_en: meetsThreshold
        ? `Invoice amount (>= ${thresholdVnd.toLocaleString("en-US")} VND) triggers mandatory cashless payment proof under ${isLaw48Effective ? "Law 48/2024/QH15" : "prior VAT Law"}, but NO valid Supplier MST/CCCD was found in the email — hold payment and verify supplier MST on GDT portals.`
        : outOfModernWindow
          ? "OUT_OF_MODERN_EINVOICE_WINDOW (< 2022-07-01) and no Supplier MST was detected — manual verification required."
          : "Invoice amount/date detected without a valid Supplier MST/CCCD — verify supplier tax code directly on GDT portals.",
      reason_vi: meetsThreshold
        ? `Giá trị hóa đơn (>= ${thresholdVnd.toLocaleString("vi-VN")} VNĐ) bắt buộc chứng từ không dùng tiền mặt theo ${isLaw48Effective ? "Luật 48/2024/QH15" : "Luật Thuế GTGT trước 01/07/2025"}, nhưng KHÔNG tìm thấy MST/CCCD nhà cung cấp trong email — tạm giữ thanh toán (HOLD) và xác minh MST trên cổng Tổng cục Thuế.`
        : outOfModernWindow
          ? "OUT_OF_MODERN_EINVOICE_WINDOW (trước 01/07/2022) và thiếu MST nhà cung cấp — cần kiểm tra thủ công."
          : "Phát hiện thông tin hóa đơn nhưng thiếu MST/CCCD nhà cung cấp — cần đối chiếu MST trực tiếp trên cổng Tổng cục Thuế.",
      cashless_gate: {
        law_reference: isLaw48Effective ? "Law 48/2024/QH15" : "Prior VAT Law (< 2025-07-01)",
        effective_date: isLaw48Effective ? LAW_48_2024_EFFECTIVE_DATE : MODERN_EINVOICE_START_DATE,
        threshold_vnd: thresholdVnd,
        cashless_proof_required: meetsThreshold
          ? "mandatory"
          : effectiveCheckAmount >= 0
            ? typeof effectiveSameDayVnd === "number"
              ? "recommended"
              : "conditional_on_same_day_total"
            : "unknown_amount",
        invoice_amount_vnd: effectiveAmountVnd ?? null,
        same_day_total_vnd: effectiveSameDayVnd ?? null,
      },
      official_deep_links: { ...BASE_DEEP_LINKS },
      statutory_citations: [],
      explanatory_dossier_checklist: [],
      warnings: ["SUPPLIER_MST_MISSING: No 10-digit MST, 10-3 branch MST, or 12-digit CCCD HKD detected in email."],
    });
  }

  const invoiceDateAssumed = invoiceResults.length > 0 && !invoiceDateProvided;
  const invoiceDateNeedsAttention =
    invoiceResults.length > 0 && (invoiceDateAssumed || invoiceDateAmbiguous);
  if (invoiceDateNeedsAttention) {
    overallVerdict = maxVerdict(overallVerdict, "WARN");
  }

  const invoiceDateWarning = invoiceDateAmbiguous && invoiceResults.length > 0
    ? {
        assumed_invoice_date: invoiceDate,
        candidate_dates: extracted.extractedInvoiceDates,
        en: `Multiple or ambiguous invoice dates detected (${extracted.extractedInvoiceDates.join(", ")}); evaluated using the strictest date (${invoiceDate}). Enter the exact Invoice Date explicitly to verify each invoice individually.`,
        vi: `Phát hiện nhiều ngày hóa đơn hoặc định dạng ngày không rõ ràng (${extracted.extractedInvoiceDates.join(", ")}); hệ thống đã tạm kiểm tra theo ngày chặt nhất (${invoiceDate}). Cần nhập rõ Ngày lập hóa đơn cho từng hóa đơn.`,
      }
    : invoiceDateAssumed
      ? {
          assumed_invoice_date: invoiceDate,
          en: `Invoice issue date was not provided or detected in the email; point-in-time invoice screening used ${invoiceDate} (as_of_date). Enter the exact Invoice Date to verify Law 48/2024/QH15 temporal windows and historical GDT notices.`,
          vi: `Chưa cung cấp hoặc trích xuất được ngày lập hóa đơn từ email; kiểm tra hóa đơn tạm dùng ngày ${invoiceDate} (ngày hiệu lực). Cần nhập đúng Ngày lập hóa đơn để đối chiếu mốc Luật 48/2024/QH15 và lịch sử cảnh báo Tổng cục Thuế tại thời điểm xuất hóa đơn.`,
        }
      : null;

  const truncationWarning =
    inputTruncated || entitiesTruncated
      ? {
          en: "Incomplete scan warning: Email text exceeded 30,000 characters or contained more than 20 entities per category. Remaining items were not scanned — review the full email manually.",
          vi: "Cảnh báo quét chưa đầy đủ: Nội dung email vượt quá 30.000 ký tự hoặc có hơn 20 thực thể trong một nhóm. Các mục vượt giới hạn chưa được kiểm tra — cần rà soát thủ công toàn bộ email.",
        }
      : null;

  const foreignCurrencyWarning = fxNeedsConversion
    ? {
        en: "Foreign-currency amount detected (e.g., USD/EUR). Convert the total invoice value to VND using the applicable customs/bank FX rate and enter it explicitly to evaluate the Law 48/2024/QH15 5,000,000 VND cashless payment threshold.",
        vi: "Phát hiện giá trị ngoại tệ (ví dụ USD/EUR) trong email. Cần quy đổi tổng giá trị hóa đơn sang VNĐ theo tỷ giá ngân hàng/hải quan và nhập rõ để kiểm tra ngưỡng thanh toán không dùng tiền mặt 5.000.000 VNĐ theo Luật 48/2024/QH15.",
      }
    : null;

  const unclassifiedAmountWarning = hasUnclassifiedThresholdAmount
    ? {
        amount_vnd: extracted.maxUnclassifiedGroupedAmountVnd,
        threshold_vnd: applicableThresholdVnd,
        en: `Unlabeled grouped numeric figure (${extracted.maxUnclassifiedGroupedAmountVnd.toLocaleString("en-US")}) >= ${applicableThresholdVnd.toLocaleString("en-US")} VND cashless threshold detected in invoice context. Confirm whether it is the invoice total and enter it explicitly to verify Law 48/2024/QH15 cashless proof.`,
        vi: `Phát hiện con số nhóm nghìn chưa gắn đơn vị tiền tệ (${extracted.maxUnclassifiedGroupedAmountVnd.toLocaleString("vi-VN")}) >= ngưỡng không dùng tiền mặt ${applicableThresholdVnd.toLocaleString("vi-VN")} VNĐ trong ngữ cảnh hóa đơn. Cần xác minh đây có phải tổng giá trị hóa đơn không và nhập rõ để kiểm tra chứng từ không dùng tiền mặt theo Luật 48/2024/QH15.`,
      }
    : hasAmbiguousScaledThresholdAmount
      ? {
          amount_vnd: extracted.maxAmbiguousScaledAmountVnd,
          threshold_vnd: applicableThresholdVnd,
          en: `Ambiguous dot-grouped scaled figure (up to ${extracted.maxAmbiguousScaledAmountVnd.toLocaleString("en-US")} VND if read as Vietnamese dot-thousands) >= ${applicableThresholdVnd.toLocaleString("en-US")} VND threshold. Enter the exact VND invoice total explicitly to verify Law 48/2024/QH15 cashless proof.`,
          vi: `Phát hiện số có dấu chấm kèm đơn vị rút gọn dễ gây nhầm lẫn (tối đa ${extracted.maxAmbiguousScaledAmountVnd.toLocaleString("vi-VN")} VNĐ nếu hiểu theo dấu chấm phân nghìn tiếng Việt) >= ngưỡng ${applicableThresholdVnd.toLocaleString("vi-VN")} VNĐ. Cần nhập rõ tổng giá trị hóa đơn bằng VNĐ để kiểm tra chứng từ không dùng tiền mặt theo Luật 48/2024/QH15.`,
        }
      : hasAmbiguousUnitScale
      ? {
          amount_vnd: null,
          threshold_vnd: applicableThresholdVnd,
          en: "Conflicting unit-scale headers (e.g., 1,000 VND and million VND) detected in the email. Enter the exact VND invoice total explicitly to evaluate Law 48/2024/QH15 cashless proof.",
          vi: "Phát hiện nhiều đơn vị tính trái ngược nhau (ví dụ: 1.000 đồng và triệu đồng) trong email. Cần nhập rõ tổng giá trị hóa đơn bằng VNĐ để kiểm tra chứng từ không dùng tiền mặt theo Luật 48/2024/QH15.",
        }
      : null;

  const multiInvoiceWarning = multiInvoiceMeetsThreshold
    ? {
        detected_amounts_vnd: extracted.invoiceAmountOccurrencesVnd,
        sum_vnd: multiInvoiceSumVnd,
        threshold_vnd: applicableThresholdVnd,
        meets_threshold: true,
        en: `Multiple VND invoice amounts detected (${extracted.invoiceAmountOccurrencesVnd.map((v) => v.toLocaleString("en-US")).join(" + ")} = ${multiInvoiceSumVnd.toLocaleString("en-US")} VND >= ${applicableThresholdVnd.toLocaleString("en-US")} VND cashless threshold) without an explicit same_day_total_vnd. Verify whether these are split same-day invoices from the same supplier requiring mandatory non-cash payment proof under ${invoiceDate >= LAW_48_2024_EFFECTIVE_DATE ? "Law 48/2024/QH15" : "prior VAT Law"}.`,
        vi: `Phát hiện nhiều khoản tiền hóa đơn VNĐ (${extracted.invoiceAmountOccurrencesVnd.map((v) => v.toLocaleString("vi-VN")).join(" + ")} = ${multiInvoiceSumVnd.toLocaleString("vi-VN")} VNĐ >= ngưỡng không dùng tiền mặt ${applicableThresholdVnd.toLocaleString("vi-VN")} VNĐ) nhưng chưa nhập tổng cùng ngày (same_day_total_vnd). Cần rà soát khả năng tách nhiều hóa đơn cùng ngày của cùng nhà cung cấp bắt buộc thanh toán không dùng tiền mặt theo ${invoiceDate >= LAW_48_2024_EFFECTIVE_DATE ? "Luật 48/2024/QH15" : "Luật Thuế GTGT trước 01/07/2025"}.`,
      }
    : null;

  const unparsedTaxCodeWarning = hasUnparsedTaxCode
    ? {
        en: "An MST/Tax ID label followed by a 10- or 12-digit number could not be automatically parsed. Verify the supplier tax code directly on GDT portals.",
        vi: "Phát hiện nhãn MST/Mã số thuế kèm chuỗi 10 hoặc 12 chữ số nhưng chưa phân tách được tự động. Cần kiểm tra trực tiếp MST nhà cung cấp trên cổng Tổng cục Thuế.",
      }
    : null;

  return redactSecrets(
    {
      ok: true,
      mode: offline ? "offline" : "live",
      as_of_date: asOfDate,
      invoice_date: invoiceDate,
      overall_verdict: overallVerdict,
      truncation_warning: truncationWarning,
      foreign_currency_warning: foreignCurrencyWarning,
      unclassified_amount_warning: unclassifiedAmountWarning,
      multi_invoice_warning: multiInvoiceWarning,
      unparsed_tax_code_warning: unparsedTaxCodeWarning,
      invoice_date_warning: invoiceDateWarning,
      invoice_date_provided: invoiceDateProvided,
      extracted: {
        tax_codes: extracted.taxCodes,
        buyer_tax_codes: extracted.buyerTaxCodes,
        canonical_uris: extracted.canonicalUris,
        citations_count: extracted.citations.length,
        procedure_codes: extracted.procedureCodes,
        hs_codes: extracted.hsCodes,
        fta_regimes: extracted.ftaRegimes,
        invoice_amounts_vnd: extracted.invoiceAmountsVnd,
        truncated: inputTruncated,
        entities_truncated: entitiesTruncated,
      },
      citation_results: citationResults,
      uri_results: uriResults,
      procedure_results: procedureResults,
      hs_results: hsResults,
      supplier_results: supplierResults,
      invoice_results: invoiceResults,
      errors: callErrors,
      disclaimer: BILINGUAL_DISCLAIMER,
    },
    secretsToRedact
  );
}
