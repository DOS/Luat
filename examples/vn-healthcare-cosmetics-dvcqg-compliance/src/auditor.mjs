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
  /(?:thực\s+phẩm\s+(?:này|bảo\s+vệ\s+sức\s+khỏe\s+này)\s+)?(?:không\s+phải\s+là\s+thuốc\s+và\s+)?không\s+có\s+tác\s+dụng\s+thay\s+thế\s+thuốc\s+chữa\s+bệnh/gi;

export const PROHIBITED_CURATIVE_CLAIM_PATTERNS = Object.freeze([
  Object.freeze({
    id: "vn-chua-benh",
    label: "chữa bệnh / chữa khỏi / chữa dứt điểm",
    regex: /\bchữa\s+(?:bệnh|khỏi|dứt\s+điểm|triệt\s+để|tận\s+gốc|ung\s+thư|tiểu\s+đường|huyết\s+áp)\b/gi,
    basis: ["15/2018/NĐ-CP", "16/2012/QH13", "06/2011/TT-BYT"],
  }),
  Object.freeze({
    id: "vn-dieu-tri",
    label: "điều trị dứt điểm / điều trị bệnh / đặc trị",
    regex: /\b(?:điều\s+trị\s+(?:dứt\s+điểm|khỏi|bệnh|triệt\s+để|tận\s+gốc|ung\s+thư)|đặc\s+trị)\b/gi,
    basis: ["15/2018/NĐ-CP", "16/2012/QH13", "06/2011/TT-BYT"],
  }),
  Object.freeze({
    id: "vn-tri-khoi",
    label: "trị khỏi / trị dứt điểm",
    regex: /\btrị\s+(?:khỏi|dứt\s+điểm|tận\s+gốc|triệt\s+để)\b/gi,
    basis: ["15/2018/NĐ-CP", "16/2012/QH13", "06/2011/TT-BYT"],
  }),
  Object.freeze({
    id: "vn-thay-the-thuoc",
    label: "thay thế thuốc chữa bệnh / tác dụng như thuốc",
    regex: /\b(?:thay\s+thế\s+thuốc(?:\s+chữa\s+bệnh)?|(?:có\s+)?tác\s+dụng\s+như\s+thuốc|như\s+thuốc\s+chữa\s+bệnh)\b/gi,
    basis: ["15/2018/NĐ-CP", "16/2012/QH13"],
  }),
  Object.freeze({
    id: "vn-bac-si-khuyen-dung",
    label: "bác sĩ khuyên dùng / bệnh viện khuyên dùng (prohibited medical endorsement)",
    regex: /\b(?:bác\s+sĩ|dược\s+sĩ|bệnh\s+viện|cơ\s+sở\s+y\s+tế)\s+(?:khuyên\s+dùng|bảo\s+chứng|cam\s+kết\s+khỏi)\b/gi,
    basis: ["15/2018/NĐ-CP", "16/2012/QH13"],
  }),
  Object.freeze({
    id: "en-curative-claims",
    label: "cures disease / treats cancer / replaces medicine / miracle cure",
    regex: /\b(?:cures?\s+(?:disease|cancer|diabetes|illness|hypertension)|treats?\s+(?:cancer|disease|diabetes|hypertension)|replaces?\s+(?:medicine|prescription\s+drugs?)|miracle\s+cure|clinical\s+cure)\b/gi,
    basis: ["15/2018/NĐ-CP", "16/2012/QH13", "06/2011/TT-BYT"],
  }),
]);

/**
 * Strip the exact negated mandatory disclaimer phrase while preserving newline positions
 * so compliant health-supplement disclaimers never false-positive as curative claims.
 */
function maskMandatoryDisclaimerPreservingLines(rawText) {
  return String(rawText ?? "").replace(NEGATED_DISCLAIMER_RE, (match) =>
    match.replace(/[^\r\n]/g, " "),
  );
}

/**
 * Scan marketing/labeling text for prohibited curative/medical claims on cosmetics,
 * functional foods/health supplements, and ordinary foods.
 */
export function scanProhibitedClaims(rawText) {
  const masked = maskMandatoryDisclaimerPreservingLines(rawText);
  const lines = masked.split(/\r?\n/);
  const origLines = String(rawText ?? "").split(/\r?\n/);
  const matches = [];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineText = lines[idx];
    if (!lineText.trim()) continue;
    const seenOnLine = new Set();
    for (const pattern of PROHIBITED_CURATIVE_CLAIM_PATTERNS) {
      pattern.regex.lastIndex = 0;
      let m;
      while ((m = pattern.regex.exec(lineText)) !== null) {
        const matchedPhrase = m[0].trim();
        const dedupeKey = `${pattern.id}:${matchedPhrase.toLowerCase()}`;
        if (seenOnLine.has(dedupeKey)) continue;
        seenOnLine.add(dedupeKey);
        matches.push({
          patternId: pattern.id,
          label: pattern.label,
          matchedPhrase,
          line: idx + 1,
          excerpt: (origLines[idx] ?? matchedPhrase).trim().slice(0, 240),
          statutoryRefs: pattern.basis,
        });
      }
    }
  }
  return matches;
}

/**
 * Check whether text includes the exact mandatory Vietnamese health-supplement disclaimer
 * required under Decree 15/2018/NĐ-CP Art. 27(2):
 * "Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh".
 */
export function checkMandatorySupplementDisclaimer(rawText) {
  const normalized = String(rawText ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  const target = MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER.toLowerCase();
  return normalized.includes(target);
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

export const OFFLINE_HS_FIXTURES = Object.freeze({
  "33049930": Object.freeze({
    code: "33049930",
    formatted_code: "3304.99.30",
    chapter: "33",
    description_en: "Other face and skin creams and lotions (cosmetics)",
    description_vi: "Kem và sữa dưỡng da mặt hoặc da khác (mỹ phẩm)",
    category_hint: "cosmetics",
    specialized_inspection: "MOH Cosmetic Notification Receipt (Circular 06/2011/TT-BYT)",
    rates: Object.freeze({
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
    formatted_code: "2106.90.72",
    chapter: "21",
    description_en: "Food supplements / health supplements based on extracts, vitamins or minerals",
    description_vi: "Thực phẩm bảo vệ sức khỏe / bổ sung dinh dưỡng",
    category_hint: "health_supplement",
    specialized_inspection: "MOH/VFA Product Registration Certificate (Decree 15/2018/NĐ-CP)",
    rates: Object.freeze({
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
    formatted_code: "2106.90.99",
    chapter: "21",
    description_en: "Other prepackaged food preparations not elsewhere specified",
    description_vi: "Chế phẩm thực phẩm bao gói sẵn khác chưa được chi tiết ở nơi khác",
    category_hint: "ordinary_food",
    specialized_inspection: "Food Self-Declaration (Decree 15/2018/NĐ-CP Art. 4–5)",
    rates: Object.freeze({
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
    formatted_code: "9018.90.90",
    chapter: "90",
    description_en: "Other medical, surgical, dental or veterinary instruments and appliances",
    description_vi: "Thiết bị, dụng cụ y tế, phẫu thuật, nha khoa khác",
    category_hint: "medical_device",
    specialized_inspection:
      "MOH Medical Device Classification & Standards Declaration (Class A/B) or Circulation Registration (Class C/D) per Decree 98/2021/NĐ-CP & 07/2023/NĐ-CP",
    rates: Object.freeze({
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
    formatted_code: "3004.90.99",
    chapter: "30",
    description_en: "Other medicaments consisting of mixed or unmixed products for therapeutic or prophylactic uses",
    description_vi: "Thuốc khác gồm sản phẩm đã hoặc chưa pha trộn dùng để phòng hoặc chữa bệnh",
    category_hint: "pharmacy",
    specialized_inspection:
      "MOH/DAV Drug Circulation Registration (Pharmacy Law 105/2016/QH13 & 44/2024/QH15)",
    rates: Object.freeze({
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
  /\b(\d{1,4}\/\d{4}\/(?:QH\d{1,2}|NĐ-CP|ND-CP|TT-BYT|TT-BTC|TT-BCT|TT-BKHĐT|TTLT-[A-ZĐ-]+|QĐ-TTg|QD-TTg|QĐ-BYT|UBTVQH\d{1,2})|\d{1,4}\/VBHN-[A-ZĐ]+)\b/gi;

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
  for (const fixture of Object.values(OFFLINE_STATUTE_FIXTURES)) {
    if (normalizeDocNumberKey(fixture.doc_number) === normDoc) {
      return fixture;
    }
    if (fixture.canonical_uri.toLowerCase() === raw.toLowerCase()) {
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
      node_uri: canonicalUri,
      as_of_date: validDate,
      effectiveness_status: "not_found",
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
    node_uri: fixture.canonical_uri,
    doc_number: fixture.doc_number,
    title: fixture.title,
    as_of_date: validDate,
    valid_from: fixture.valid_from,
    expired_on: fixture.expired_on,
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

export class VnHealthcareDvcqgAuditor {
  constructor({
    offline = false,
    apiKey = "",
    baseUrl = DEFAULT_API_BASE_URL,
    allowLoopbackHttp = false,
    webhookSecret = "",
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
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
    this.cache = new Map();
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
    if (this.cache.has(cacheKey)) {
      return { ok: true, status: 200, error: null, data: this.cache.get(cacheKey) };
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

    const sanitized = {
      ...res.data,
      source_url: sanitizeDvcqgSourceUrl(res.data?.source_url),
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
      const data = {
        ...fixture,
        as_of: effectiveDate,
        requested_regime: cleanRegime,
        requested_rate_pct:
          cleanRegime && Object.hasOwn(fixture.rates, cleanRegime)
            ? fixture.rates[cleanRegime]
            : null,
      };
      return { ok: true, status: 200, error: null, data };
    }

    const cacheKey = `hs:${cleanCode}:${cleanRegime || "ALL"}:${effectiveDate}`;
    if (this.cache.has(cacheKey)) {
      return { ok: true, status: 200, error: null, data: this.cache.get(cacheKey) };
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

    this.cache.set(cacheKey, res.data);
    return res;
  }

  async verifyCitation(citationInput, asOfDate) {
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    if (this.offline) {
      return verifyCitationOffline(citationInput, validDate);
    }

    const rawRef =
      typeof citationInput === "string"
        ? citationInput
        : citationInput.citedDocNumber || citationInput.canonicalUri || citationInput.raw;
    const docNumber = normalizeDocNumberKey(rawRef);
    const line = typeof citationInput === "object" && citationInput?.line ? citationInput.line : 1;
    const productId = typeof citationInput === "object" ? citationInput?.productId || null : null;
    const claimText = redactSecrets(
      String(
        (typeof citationInput === "object" && citationInput?.claimText) ||
          `Reference to ${docNumber}`,
      ).trim(),
      this.getSecretsToRedact(),
    ).slice(0, 1000);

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

    const res = await fetchJsonStrict(`${this.baseUrl}/effectiveness`, {
      method: "POST",
      headers,
      body: {
        node_uri: canonicalUri.trim(),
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
      typeof res.data.effectiveness_status !== "string" ||
      !VALID_EFFECTIVENESS_STATUSES.has(res.data.effectiveness_status)
    ) {
      return {
        ok: false,
        status: 502,
        error: {
          code: "MALFORMED_EFFECTIVENESS_RESPONSE",
          message: `Malformed /v1/law/effectiveness response for ${canonicalUri}.`,
        },
        data: null,
      };
    }
    return res;
  }

  // -------------------------------------------------------------------------
  // Product Dossier Batch Audit
  // -------------------------------------------------------------------------

  async auditDossierBatch(
    input,
    { format = "auto", asOfDate = null, relPath = null, nowMs = Date.now() } = {},
  ) {
    const defaultDate = asOfDate
      ? validateIsoDate(asOfDate, "as_of_date")
      : formatVietnamIsoDate(new Date(nowMs));

    const parsed = parseProductDossierFeed(input, {
      format,
      defaultAsOfDate: defaultDate,
    });

    const batchAsOfDate = parsed.as_of_date
      ? validateIsoDate(normalizeIsoDate(parsed.as_of_date) || parsed.as_of_date, "as_of_date")
      : defaultDate;

    const evaluatedProducts = [];
    const allFindings = [];
    const citationResults = [];
    const procedureChecks = [];
    const hsChecks = [];

    let batchDecision = "ALLOW";
    let liveCitationCalls = 0;

    for (const product of parsed.products) {
      const findings = [];
      const rowAsOfDate = product.as_of_date
        ? normalizeIsoDate(product.as_of_date) || batchAsOfDate
        : batchAsOfDate;

      const addFinding = (f) => {
        const record = {
          ...f,
          productId: product.product_id,
          line: product.row_number,
        };
        findings.push(record);
        allFindings.push(record);
      };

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
        } else if (
          product.registration_type &&
          product.registration_type !== "cosmetic_notification"
        ) {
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
        } else if (product.registration_type === "self_declaration") {
          addFinding({
            source: "dossier_rule",
            ruleId: "supplement-wrong-self-declaration",
            category: "registration_gate",
            severity: "critical",
            excerpt: `registration_type=self_declaration (${product.registration_number})`,
            title: {
              en: "Health supplement unlawfully uses ordinary food self-declaration (Tự công bố)",
              vi: "Thực phẩm bảo vệ sức khỏe sử dụng sai hồ sơ Tự công bố (bắt buộc Đăng ký bản công bố theo NĐ 15/2018/NĐ-CP)",
            },
            riskSummary: {
              en: "Under Decree 15/2018/NĐ-CP Art. 6(1), health supplements are excluded from self-declaration and require formal MOH/VFA Product Registration Certificates.",
              vi: "Theo Khoản 1 Điều 6 Nghị định 15/2018/NĐ-CP, thực phẩm bảo vệ sức khỏe không thuộc diện tự công bố mà phải đăng ký bản công bố sản phẩm.",
            },
            remediation: {
              en: "Replace self-declaration with a MOH/VFA Giấy tiếp nhận đăng ký bản công bố sản phẩm.",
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
          } else if (
            product.registration_type === "applicable_standards_declaration" ||
            product.registration_type === "self_declaration"
          ) {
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
                en: "Applicable Standards Declaration only covers Class A/B devices; Class C/D devices strictly require MOH Circulation Registration under Decree 98/2021/NĐ-CP.",
                vi: "Công bố tiêu chuẩn áp dụng chỉ áp dụng cho TTBYT loại A/B; loại C/D bắt buộc đăng ký lưu hành tại Bộ Y tế.",
              },
              remediation: {
                en: "Submit a Class C/D Circulation Registration dossier (CSDT) to MOH.",
                vi: "Nộp hồ sơ đăng ký lưu hành TTBYT loại C/D (hồ sơ CSDT) tại Bộ Y tế.",
              },
              statutoryRefs: ["98/2021/NĐ-CP", "07/2023/NĐ-CP"],
            });
          }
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
        }

        if (product.pharmacy_ecommerce && product.prescription_drug) {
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

      // 4. Prohibited curative/medical claims scan on cosmetics, health supplements & ordinary foods
      if (
        product.label_or_ad_copy &&
        (product.category === "cosmetics" ||
          product.category === "health_supplement" ||
          product.category === "ordinary_food")
      ) {
        const claimMatches = scanProhibitedClaims(product.label_or_ad_copy);
        for (const match of claimMatches) {
          addFinding({
            source: "claim_scanner",
            ruleId: "prohibited-curative-claim",
            category: "advertising_claims",
            severity: "critical",
            excerpt: match.excerpt,
            title: {
              en: `Prohibited curative/medical claim on ${product.category}: "${match.matchedPhrase}"`,
              vi: `Nội dung quảng cáo/nhãn ${product.category} chứa tuyên bố chữa bệnh bị cấm: "${match.matchedPhrase}"`,
            },
            riskSummary: {
              en: "Decree 15/2018/NĐ-CP Art. 27, Advertising Law 16/2012/QH13 Art. 8, and Circular 06/2011/TT-BYT strictly prohibit claiming cosmetics or food/supplements cure, treat, or replace medicine.",
              vi: "Điều 27 NĐ 15/2018/NĐ-CP, Điều 8 Luật Quảng cáo 16/2012/QH13 và TT 06/2011/TT-BYT nghiêm cấm quảng cáo mỹ phẩm/thực phẩm có tác dụng chữa bệnh, điều trị hoặc thay thế thuốc.",
            },
            remediation: {
              en: `Remove prohibited phrase "${match.matchedPhrase}" and align claims strictly with approved MOH dossier wording.`,
              vi: `Gỡ bỏ cụm từ bị cấm "${match.matchedPhrase}" và chỉ sử dụng công dụng đúng theo hồ sơ đã công bố/xác nhận.`,
            },
            statutoryRefs: match.statutoryRefs,
          });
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
        } else {
          hsCheck = {
            product_id: product.product_id,
            code: hsRes.data.code || normalizeHsCode(product.hs_code),
            formatted_code: hsRes.data.formatted_code || formatHsCode(product.hs_code),
            requested_regime: product.fta_claimed ? normalizeHsRegime(product.fta_claimed) : null,
            requested_rate_pct: hsRes.data.requested_rate_pct ?? null,
            specialized_inspection: hsRes.data.specialized_inspection ?? null,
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
        rowCitations.push({
          raw: product.cited_doc_number,
          citedDocNumber: normalizeDocNumberKey(product.cited_doc_number),
          canonicalUri: null,
          isVbhn: isConsolidatedVbhn(product.cited_doc_number),
          line: product.row_number,
          productId: product.product_id,
          claimText: `${product.product_id} cites ${product.cited_doc_number}`,
        });
      }
      if (product.label_or_ad_copy) {
        for (const extracted of extractCitationsFromText(product.label_or_ad_copy)) {
          rowCitations.push({
            ...extracted,
            line: product.row_number,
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
        hs_code: hsCheck?.formatted_code ?? product.hs_code,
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
      hasAdvertising = true,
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

    const inferredCategory =
      (category ? normalizeProductCategory(category) : null) || inferCategoryFromDocument(rawText);

    const allFindings = [];
    const citationResults = [];

    // 1. Prohibited curative / medical claims
    if (inferredCategory !== "pharmacy" && inferredCategory !== "medical_device") {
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

    // 2. Mandatory health supplement disclaimer check
    if (
      inferredCategory === "health_supplement" &&
      hasAdvertising &&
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
  const lower = String(rawText ?? "").toLowerCase();
  if (/thực\s+phẩm\s+bảo\s+vệ\s+sức\s+khỏe|health\s+supplement|tpbvsk|functional\s+food/i.test(lower)) {
    return "health_supplement";
  }
  if (/mỹ\s+phẩm|cosmetic|06\/2011\/tt-byt|phiếu\s+công\s+bố\s+sản\s+phẩm\s+mỹ\s+phẩm/i.test(lower)) {
    return "cosmetics";
  }
  if (/trang\s+thiết\s+bị\s+y\s+tế|medical\s+device|98\/2021\/nđ-cp|07\/2023\/nđ-cp/i.test(lower)) {
    return "medical_device";
  }
  if (/thuốc\s+kê\s+đơn|luật\s+dược|44\/2024\/qh15|105\/2016\/qh13/i.test(lower)) {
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
    relPath: safe.relPath,
    nowMs,
  });
}

export async function auditCopyDocument({
  filePath,
  workspaceRoot = process.cwd(),
  category = null,
  hasAdvertising = true,
  asOfDate = null,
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
    asOfDate,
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
