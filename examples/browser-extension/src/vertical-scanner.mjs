/**
 * Zero-dependency offline/live Vietnam Enterprise Vertical Compliance Scanner
 * and Canonical #545 DVCQG TTHC / 21-Regime HS-FTA Quick-Check Engine
 * (`examples/browser-extension/src/vertical-scanner.mjs`).
 *
 * Pure ES module runnable in both MV3 Service Workers / Side Panel and Node 22+.
 *
 * Covers:
 * - Canonical #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP drift & DVCQG TTHC
 *   (`2.002043` Enterprise Registration / `1.001193` Birth Registration /
 *    `1.004602` International Travel Business Licensing — NEVER swap titles!)
 * - 21-regime Vietnam HS/FTA code & regime detection (`GET /v1/law/hs-codes/{code}`)
 * - Vertical 1 — Real Estate (`31/2024/QH15`, `27/2023/QH15`, `29/2023/QH15`):
 *   superseded `45/2013`, `65/2014`, `66/2014`, off-plan deposit >5%, initial >30%,
 *   pre-handover >70% domestic / >50% FDI, pre-pink-book >95%, cash payment (Art. 48).
 * - Vertical 2 — FinTech & AML (`14/2022/QH15`, `11/2023/QĐ-TTg`, `52/2024/NĐ-CP`,
 *   `2345/QĐ-NHNN`, `27/2025/TT-NHNN`, `48/2024/QH15`): superseded `101/2012/NĐ-CP`,
 *   `400M VND` LVR/STR, `10M/tx` & `20M/day` SBV biometric check, `5M VND` VAT cashless.
 * - Vertical 3 — Healthcare, Cosmetics & Supplements (`06/2011/TT-BYT`, `15/2018/NĐ-CP`,
 *   `98/2021/NĐ-CP`, `16/2012/QH13`): prohibited curative/medical claims & missing
 *   mandatory Art. 27 Vietnamese health supplement disclaimer.
 * - Vertical 4 — E-Commerce Platform Tax (`117/2025/NĐ-CP`, effective `2025-07-01`):
 *   platform VAT + PIT withholding rates (`goods` 1% + 0.5%/1%, `services` 5% + 2%/5%,
 *   `transport_or_attached_services` 3% + 1.5%/2%) & `70/2025` / `254/2026` e-invoice refs.
 *
 * @license Apache-2.0
 */

export const MAX_SCAN_TEXT_LENGTH = 200_000;

export const VERTICAL_IDS = Object.freeze([
  "all",
  "real_estate",
  "fintech_aml",
  "healthcare_cosmetics",
  "ecommerce_tax",
]);

export const VERTICAL_COMPLIANCE_DISCLAIMERS = Object.freeze({
  en: "Not legal advice, not medical advice, and not tax advice. Automated Vietnam Real Estate, FinTech/AML, Healthcare/Cosmetics/Supplements, E-Commerce Tax (Decree 117/2025/NĐ-CP), DVCQG TTHC, and HS/FTA compliance scans are informational references only. Consolidated texts (VBHN) do not replace operative primary statutes. Always verify primary legal texts on https://luat.app/, https://dichvucong.gov.vn/, and https://moh.gov.vn/ and consult licensed legal, medical, or tax professionals.",
  vi: "Không phải tư vấn pháp lý, không phải tư vấn y tế và không phải tư vấn thuế. Kết quả quét tuân thủ tự động các ngành Bất động sản, FinTech/AML, Y tế/Mỹ phẩm/TPBVSK, Thuế sàn TMĐT (Nghị định 117/2025/NĐ-CP), Thủ tục hành chính DVCQG (TTHC) và Mã HS/FTA chỉ mang tính tham khảo. Văn bản hợp nhất (VBHN) không thay thế văn bản quy phạm pháp luật gốc. Luôn đối chiếu văn bản gốc tại https://luat.app/, https://dichvucong.gov.vn/ và https://moh.gov.vn/, đồng thời tham vấn luật sư, bác sĩ/dược sĩ hoặc chuyên gia thuế có thẩm quyền.",
});

export const MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER_VI =
  "Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh";

export const CUTOVER_DATES = Object.freeze({
  DECREE_98_2021: "2022-01-01",
  DECREE_123_2020_FULL: "2022-07-01",
  AML_LAW_14_2022: "2023-03-01",
  DECISION_11_2023: "2023-12-01",
  DECREE_52_2024: "2024-07-01",
  SBV_BIOMETRIC_2345: "2024-07-01",
  CONSUMER_LAW_19_2023: "2024-07-01",
  REAL_ESTATE_TRIPLE_LAW: "2024-08-01",
  CIRCULAR_50_2024: "2025-01-01",
  DECREE_70_2025: "2025-06-01",
  DECREE_117_2025: "2025-07-01",
  DECREE_168_2025: "2025-07-01",
  VAT_LAW_48_2024: "2025-07-01",
  CIRCULAR_27_2025: "2025-11-01",
  PDPL_91_2025: "2026-01-01",
  DECREE_254_2026: "2026-07-01",
});

export const REAL_ESTATE_CAPS = Object.freeze({
  OFFPLAN_DEPOSIT_PCT: 5, // Art. 23(5) Law 29/2023/QH15
  OFFPLAN_INITIAL_PCT: 30, // Art. 25(1) Law 29/2023/QH15
  PRE_HANDOVER_DOMESTIC_PCT: 70, // Art. 25(1) Law 29/2023/QH15
  PRE_HANDOVER_FDI_PCT: 50, // Art. 25(2) Law 29/2023/QH15
  PRE_PINK_BOOK_PCT: 95, // Art. 25(3) Law 29/2023/QH15
});

export const FINTECH_AML_THRESHOLDS_VND = Object.freeze({
  AML_LVR_VND: 400_000_000, // Decision 11/2023/QĐ-TTg & Law 14/2022/QH15 Art. 25
  AML_DOMESTIC_EFT_VND: 500_000_000, // Circular 27/2025/TT-NHNN (eff. 2025-11-01)
  AML_CROSS_BORDER_EFT_REF_VND: 25_000_000, // USD 1,000 ref per Circular 27/2025/TT-NHNN
  SBV_BIOMETRIC_SINGLE_TX_VND: 10_000_000, // Decision 2345/QĐ-NHNN & Circular 50/2024/TT-NHNN
  SBV_BIOMETRIC_DAILY_VND: 20_000_000, // Decision 2345/QĐ-NHNN & Circular 50/2024/TT-NHNN
  VAT_CASHLESS_VND: 5_000_000, // Law 48/2024/QH15 & Decree 181/2025/NĐ-CP (eff. 2025-07-01)
});

/**
 * Decree 117/2025/NĐ-CP (Art. 5, effective 2025-07-01) platform VAT + PIT withholding rates
 * for household businesses and individuals selling on e-commerce platforms.
 */
export const DECREE_117_RATES = Object.freeze({
  goods: Object.freeze({
    vat_pct: 1,
    pit_resident_pct: 0.5,
    pit_non_resident_pct: 1,
  }),
  services: Object.freeze({
    vat_pct: 5,
    pit_resident_pct: 2,
    pit_non_resident_pct: 5,
  }),
  transport_or_attached_services: Object.freeze({
    vat_pct: 3,
    pit_resident_pct: 1.5,
    pit_non_resident_pct: 2,
  }),
});

/**
 * Canonical #545 DVCQG Administrative Procedures (TTHC).
 * NEVER swap titles between codes:
 * - 2.002043 -> Enterprise Registration (Đăng ký thành lập công ty cổ phần)
 * - 1.001193 -> Birth Registration (Đăng ký khai sinh)
 * - 1.004602 -> International Travel Business Licensing (Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế)
 */
export const CANONICAL_545_PROCEDURES = Object.freeze({
  "2.002043": Object.freeze({
    procedure_code: "2.002043",
    slug: "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
    name_vi: "Đăng ký thành lập công ty cổ phần",
    name_en: "Enterprise Registration",
    promulgating_agency_name: "Bộ Tài chính",
    executing_agencies: "Phòng Đăng ký kinh doanh - Sở Tài chính cấp tỉnh",
    is_full_process: true,
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
    legacy_decree: "01/2021/NĐ-CP",
    replacement_decree: "168/2025/NĐ-CP",
    drift_effective_date: CUTOVER_DATES.DECREE_168_2025,
  }),
  "1.001193": Object.freeze({
    procedure_code: "1.001193",
    slug: "1-001193-dang-ky-khai-sinh",
    name_vi: "Đăng ký khai sinh",
    name_en: "Birth Registration",
    promulgating_agency_name: "Bộ Tư pháp",
    executing_agencies: "Ủy ban nhân dân cấp xã",
    is_full_process: true,
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
    legacy_decree: null,
    replacement_decree: null,
    drift_effective_date: null,
  }),
  "1.004602": Object.freeze({
    procedure_code: "1.004602",
    slug: "1-004602-cap-giay-phep-kinh-doanh-dich-vu-lu-hanh-quoc-te",
    name_vi: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
    name_en: "International Travel Business Licensing",
    promulgating_agency_name: "Bộ Văn hóa, Thể thao và Du lịch",
    executing_agencies: "Cục Du lịch Quốc gia Việt Nam",
    is_full_process: true,
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
    legacy_decree: null,
    replacement_decree: null,
    drift_effective_date: null,
  }),
});

const HS_21_REGIMES = Object.freeze([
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

const UNICODE_BOUNDARY_START = "(?<![\\p{L}\\p{M}\\p{N}_])";
const UNICODE_BOUNDARY_END = "(?![\\p{L}\\p{M}\\p{N}_])";

function buildBoundaryRegex(body) {
  return new RegExp(`${UNICODE_BOUNDARY_START}${body}${UNICODE_BOUNDARY_END}`, "giu");
}

function buildTestBoundaryRegex(body) {
  return new RegExp(`${UNICODE_BOUNDARY_START}(?:${body})${UNICODE_BOUNDARY_END}`, "iu");
}

const HS_CUSTOMS_CONTEXT_RE = buildTestBoundaryRegex(
  "hs|m[aã]\\s*hs|h[aả]i\\s*quan|bi[eể]u\\s*thu[eế]|fta|c\\/o|cif|customs|tariff"
);

const VBHN_TEXT_RE = buildTestBoundaryRegex(
  "vn\\/vbhn\\/[a-z0-9\\/_-]+|\\d{1,4}\\/vbhn-[a-zđ0-9-]+|v[aă]n\\s+b[aả]n\\s+h[oợ]p\\s+nh[aấ]t"
);

const REAL_ESTATE_CONTEXT_RE = buildTestBoundaryRegex(
  "b[aấ]t\\s+[đd][oộ]ng\\s+s[aả]n|ch[uủ]\\s+[đd][aầ]u\\s+t[uư]|c[aă]n\\s+h[oộ]|nh[aà]\\s+[oở]|d[uự]\\s+[aá]n\\s+nh[aà]\\s+[oở]|s[aà]n\\s+giao\\s+d[iị]ch\\s+b[đd]s|s[oổ]\\s+h[oồ]ng|s[oổ]\\s+[đd][oỏ]|quy[eề]n\\s+s[uử]\\s+d[uụ]ng\\s+[đd][aấ]t|b[aà]n\\s+giao\\s+(?:nh[aà]|c[aă]n\\s+h[oộ])|real\\s+estate|off[- ]?plan|developer|pink[- ]?book|lurc|29\\/2023\\/qh15|31\\/2024\\/qh15|27\\/2023\\/qh15|66\\/2014\\/qh13|65\\/2014\\/qh13|45\\/2013\\/qh13"
);

const REAL_ESTATE_OFFPLAN_CONTEXT_RE = buildTestBoundaryRegex(
  "h[iì]nh\\s+th[aà]nh\\s+trong\\s+t[uư][oơ]ng\\s+lai|off[- ]?plan|d[uự]\\s+[aá]n\\s+nh[aà]\\s+[oở]|c[aă]n\\s+h[oộ]|ch[uủ]\\s+[đd][aầ]u\\s+t[uư]|developer|29\\/2023\\/qh15|66\\/2014\\/qh13"
);

const REAL_ESTATE_FDI_CONTEXT_RE = buildTestBoundaryRegex(
  "fdi|foreign[- ]invested|v[oố]n\\s+[đd][aầ]u\\s+t[uư]\\s+n[uư][oớ]c\\s+ngo[aà]i|ch[uủ]\\s+[đd][aầ]u\\s+t[uư]\\s+n[uư][oớ]c\\s+ngo[aà]i"
);

const ELECTRONIC_TRANSFER_CONTEXT_RE = buildTestBoundaryRegex(
  "chuy[eể]n\\s+kho[aả]n|chuy[eể]n\\s+ti[eề]n|v[ií]\\s+[đd]i[eệ]n\\s+t[uử]|thanh\\s+to[aá]n\\s+tr[uự]c\\s+tuy[eế]n|sinh\\s+tr[aắ]c\\s+h[oọ]c|e[- ]?wallet|bank\\s+transfer|wire\\s+transfer|online\\s+transfer|biometric|2345\\/q[đd]-nhnn|50\\/2024\\/tt-nhnn|52\\/2024\\/n[đd]-cp"
);

const AML_TX_CONTEXT_RE = buildTestBoundaryRegex(
  "giao\\s+d[iị]ch|chuy[eể]n\\s+kho[aả]n|chuy[eể]n\\s+ti[eề]n|r[uú]t\\s+ti[eề]n|n[oộ]p\\s+ti[eề]n|thanh\\s+to[aá]n|v[ií]\\s+[đd]i[eệ]n\\s+t[uử]|r[uử]a\\s+ti[eề]n|aml|kyc|edd|eft|lvr|nhnn|sbv|transfer|disbursement|payment|deposit\\s+cash|wire|14\\/2022\\/qh15|11\\/2023\\/q[đd]-ttg|27\\/2025\\/tt-nhnn|52\\/2024\\/n[đd]-cp|101\\/2012\\/n[đd]-cp"
);

const COSMETICS_OR_SUPPLEMENT_CONTEXT_RE = buildTestBoundaryRegex(
  "m[yỹ]\\s+ph[aẩ]m|kem\\s+(?:d[uư][oỡ]ng|b[oô]i|tr[iị])|serum|son\\s+m[oô]i|s[uữ]a\\s+r[uử]a\\s+m[aặ]t|th[uự]c\\s+ph[aẩ]m\\s+(?:b[aả]o\\s+v[eệ]\\s+s[uứ]c\\s+kh(?:[oỏ]e|o[eẻ])|ch[uứ]c\\s+n[aă]ng)|tpbvsk|vi[eê]n\\s+u[oố]ng|collagen|cosmetic|skincare|health\\s+supplement|dietary\\s+supplement|functional\\s+food|06\\/2011\\/tt-byt|15\\/2018\\/n[đd]-cp|98\\/2021\\/n[đd]-cp"
);

const HEALTH_SUPPLEMENT_CONTEXT_RE = buildTestBoundaryRegex(
  "th[uự]c\\s+ph[aẩ]m\\s+(?:b[aả]o\\s+v[eệ]\\s+s[uứ]c\\s+kh(?:[oỏ]e|o[eẻ])|ch[uứ]c\\s+n[aă]ng)|tpbvsk|health\\s+supplement|dietary\\s+supplement|functional\\s+food"
);

const ECOMMERCE_CONTEXT_RE = buildTestBoundaryRegex(
  "117\\/2025(?:\\/n[đd]-cp)?(?!\\/)|th[uư][oơ]ng\\s+m[aạ]i\\s+[đd]i[eệ]n\\s+t[uử]|s[aà]n\\s+tm[đd]t|shopee|tiktok\\s+shop|lazada|tiki|sendo|e[- ]?commerce\\s+platform|marketplace\\s+seller|household\\s+(?:business|seller)|h[oộ]\\s+kinh\\s+doanh"
);

const HS_21_REGIME_RE = new RegExp(
  `\\b(${HS_21_REGIMES.join("|")})\\b`,
  "gi"
);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDateLocal(value) {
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

function getVietnamTodayIso(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(now);
}

function resolveAsOfDate(rawDate) {
  if (typeof rawDate === "string" && isValidIsoDateLocal(rawDate.trim())) {
    return rawDate.trim();
  }
  return getVietnamTodayIso();
}

/**
 * Returns the canonical #545 offline procedure quick-check record for `2.002043`
 * (including `2.002043.H26`), `1.001193`, or `1.004602`, evaluated at `asOfDate`.
 *
 * @param {string} code
 * @param {string} [asOfDate]
 */
export function getCanonical545Procedure(code, asOfDate) {
  if (typeof code !== "string") {
    return null;
  }
  const normalized = code.trim().toUpperCase();
  const baseCode = normalized.startsWith("2.002043.")
    ? "2.002043"
    : normalized;
  const entry = CANONICAL_545_PROCEDURES[baseCode];
  if (!entry) {
    return null;
  }
  const effectiveDate = resolveAsOfDate(asOfDate);
  const hasDrift =
    Boolean(entry.drift_effective_date) &&
    effectiveDate >= entry.drift_effective_date;

  const legalBases =
    baseCode === "2.002043"
      ? [
          {
            doc_number: "59/2020/QH14",
            doc_uri: "vn/luat/2020/59-2020-qh14",
            title: "Luật Doanh nghiệp 2020",
            effectiveness_status: "effective",
            drift_alert: false,
            drift_severity: null,
            drift_message: null,
          },
          {
            doc_number: "01/2021/NĐ-CP",
            doc_uri: "vn/nd/2021/01-nd-cp",
            title: "Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp",
            effectiveness_status: hasDrift ? "expired" : "effective",
            drift_alert: hasDrift,
            drift_severity: hasDrift ? "expired" : null,
            drift_message: hasDrift
              ? "[expired] 01/2021/NĐ-CP replaced by 168/2025/NĐ-CP effective 2025-07-01 (#545)."
              : null,
          },
        ]
      : baseCode === "1.001193"
        ? [
            {
              doc_number: "60/2014/QH13",
              doc_uri: "vn/luat/2014/60-2014-qh13",
              title: "Luật Hộ tịch 2014",
              effectiveness_status: "effective",
              drift_alert: false,
              drift_severity: null,
              drift_message: null,
            },
          ]
        : [
            {
              doc_number: "09/2017/QH14",
              doc_uri: "vn/luat/2017/09-2017-qh14",
              title: "Luật Du lịch 2017",
              effectiveness_status: "effective",
              drift_alert: false,
              drift_severity: null,
              drift_message: null,
            },
          ];

  return {
    procedure_code: normalized,
    slug: normalized === baseCode ? entry.slug : normalized.toLowerCase().replaceAll(".", "-"),
    name: entry.name_vi,
    name_vi: entry.name_vi,
    name_en: entry.name_en,
    promulgating_agency_name: entry.promulgating_agency_name,
    executing_agencies: entry.executing_agencies,
    is_full_process: entry.is_full_process,
    as_of_date: effectiveDate,
    has_drift_alert: hasDrift,
    decision: hasDrift ? "HOLD" : "ALLOW",
    source_url: `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${encodeURIComponent(normalized)}`,
    recommended_endpoint: `GET /v1/law/procedures/${encodeURIComponent(normalized)}`,
    legal_bases: legalBases,
  };
}

/**
 * Calculates Decree 117/2025/NĐ-CP platform VAT and PIT withholding amounts
 * for household/individual e-commerce sellers.
 *
 * @param {{ category: "goods" | "services" | "transport_or_attached_services", grossAmountVnd: number, residency?: "resident" | "non_resident" }} params
 */
export function calculateDecree117Withholding({
  category = "goods",
  grossAmountVnd = 0,
  residency = "resident",
} = {}) {
  const rateRow = DECREE_117_RATES[category];
  if (!rateRow) {
    throw new Error(
      `Invalid Decree 117 supply category "${category}": expected goods, services, or transport_or_attached_services.`
    );
  }
  if (
    typeof grossAmountVnd !== "number" ||
    !Number.isFinite(grossAmountVnd) ||
    grossAmountVnd < 0
  ) {
    throw new Error("grossAmountVnd must be a finite non-negative number.");
  }
  const normalizedResidency =
    residency === "non_resident" ? "non_resident" : "resident";
  const vatPct = rateRow.vat_pct;
  const pitPct =
    normalizedResidency === "non_resident"
      ? rateRow.pit_non_resident_pct
      : rateRow.pit_resident_pct;
  const vatVnd = Math.round((grossAmountVnd * vatPct) / 100);
  const pitVnd = Math.round((grossAmountVnd * pitPct) / 100);
  return {
    category,
    residency: normalizedResidency,
    gross_amount_vnd: grossAmountVnd,
    vat_pct: vatPct,
    pit_pct: pitPct,
    total_withholding_pct: Number((vatPct + pitPct).toFixed(2)),
    vat_vnd: vatVnd,
    pit_vnd: pitVnd,
    total_withholding_vnd: vatVnd + pitVnd,
    net_settlement_vnd: grossAmountVnd - vatVnd - pitVnd,
    legal_basis: "117/2025/NĐ-CP",
    effective_date: CUTOVER_DATES.DECREE_117_2025,
  };
}

function isCompactIsoDate8(digits8) {
  if (!/^(?:19\d{2}|20\d{2})\d{4}$/.test(digits8)) {
    return false;
  }
  return isValidIsoDateLocal(
    `${digits8.slice(0, 4)}-${digits8.slice(4, 6)}-${digits8.slice(6, 8)}`
  );
}

/**
 * Extracts DVCQG TTHC codes, 8-digit HS codes, and 21-regime FTA tokens from free text.
 * Rejects 10-digit MST, 12-digit CCCD, and compact YYYYMMDD dates.
 *
 * @param {string} text
 * @param {string} [asOfDate]
 */
export function detect545TthcAndHsInText(text, asOfDate) {
  const safeText =
    typeof text === "string"
      ? text.slice(0, MAX_SCAN_TEXT_LENGTH).normalize("NFC")
      : "";
  const effectiveDate = resolveAsOfDate(asOfDate);

  const tthcSet = new Set();
  const tthcRe =
    /(?<![A-Za-z0-9._])(?<!(?:proc|app):)([1-3]\.0\d{5}(?:\.[A-Z0-9]{2,6}){0,4})(?![A-Za-z0-9]|\.[A-Za-z0-9])/gi;
  for (const m of safeText.matchAll(tthcRe)) {
    tthcSet.add(m[1].toUpperCase());
  }

  const hsSet = new Set();
  const hasHsContext = HS_CUSTOMS_CONTEXT_RE.test(safeText);
  // 1a. Standard 4.2.2 dotted 8-digit HS codes (e.g. 8471.30.20, 2101.11.11) — allow newline/tab/rate after, reject 0912.34.56.78
  const hsDotted422Re = /(?<![\d.])(\d{4}\.\d{2}\.\d{2})(?!\.?\d)/g;
  for (const m of safeText.matchAll(hsDotted422Re)) {
    const digits = m[1].replace(/\./g, "");
    if (hasHsContext || !isCompactIsoDate8(digits)) {
      hsSet.add(digits);
    }
  }
  // 1b. 4.4 dotted or spaced 4-2-2 HS codes require explicit HS/customs context (reject phone numbers 0912 34 56 78 / 028.3822.1234)
  if (hasHsContext) {
    const hsDotted44Re = /(?<![\d.])(\d{4}\.\d{4})(?!\.?\d)/g;
    for (const m of safeText.matchAll(hsDotted44Re)) {
      hsSet.add(m[1].replace(/\./g, ""));
    }
    const hsSpacedRe = /(?<![\d.])(\d{4} \d{2} \d{2})(?!\d)(?! \d{2}(?!%))/g;
    for (const m of safeText.matchAll(hsSpacedRe)) {
      hsSet.add(m[1].replace(/ +/g, ""));
    }
  }
  // 2. Explicitly prefixed bare 8-digit HS codes (e.g. "Mã HS: 19011020", "HS 21011111") — never reject as dates, require left word boundary (avoid "6 months 20250101")
  const hsPrefixedRe =
    /(?<![\p{L}\p{M}\p{N}_])(?:m[aã]\s*(?:s[oố]\s*)?hs|hs\s*(?:code)?)\s*[:#-]?\s*(\d{8})(?!\d)/giu;
  for (const m of safeText.matchAll(hsPrefixedRe)) {
    hsSet.add(m[1]);
  }

  const regimeSet = new Set();
  for (const m of safeText.matchAll(HS_21_REGIME_RE)) {
    const token = m[1].toUpperCase();
    // Require HS/customs/FTA/tariff context for generic tokens ("NORMAL", "EXPORT", "VAT", "SCT")
    if (token === "NORMAL" || token === "EXPORT" || token === "VAT" || token === "SCT") {
      if (hsSet.size > 0 || HS_CUSTOMS_CONTEXT_RE.test(safeText)) {
        regimeSet.add(token);
      }
    } else {
      regimeSet.add(token);
    }
  }

  const detectedTthc = Array.from(tthcSet).map((code) => {
    const canonical = getCanonical545Procedure(code, effectiveDate);
    if (canonical) {
      return canonical;
    }
    return {
      procedure_code: code,
      name: null,
      name_vi: null,
      name_en: null,
      has_drift_alert: false,
      decision: "ALLOW",
      source_url: `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${encodeURIComponent(code)}`,
      recommended_endpoint: `GET /v1/law/procedures/${encodeURIComponent(code)}`,
    };
  });

  const detectedHs = Array.from(hsSet).map((digits) => ({
    code: digits,
    code_formatted: `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`,
    recommended_endpoint: `GET /v1/law/hs-codes/${digits}`,
  }));

  return {
    tthc: detectedTthc,
    hs: detectedHs,
    regimes: Array.from(regimeSet),
  };
}

/**
 * Parses Vietnamese & English monetary amounts in VND from a text snippet.
 * Supports:
 * - `450.000.000 VND`, `450,000,000 đồng`, `5000000 đ`
 * - `400 triệu`, `400 triệu đồng`, `400M VND`, `400tr`, `1.5 tỷ đồng`, `1,5 tỷ`
 *
 * @param {string} text
 * @returns {Array<{ amountVnd: number, matchedText: string, index: number }>}
 */
export function extractVndAmounts(text) {
  const safeText =
    typeof text === "string"
      ? text.slice(0, MAX_SCAN_TEXT_LENGTH).normalize("NFC")
      : "";
  const results = [];
  const seenSpans = new Set();

  function pushAmount(amountVnd, matchedText, index) {
    if (!Number.isFinite(amountVnd) || amountVnd <= 0) return;
    const key = `${index}:${amountVnd}`;
    if (seenSpans.has(key)) return;
    seenSpans.add(key);
    results.push({ amountVnd, matchedText, index });
  }

  function computeScaled(numToken, unitToken) {
    const unit = unitToken.toLowerCase();
    const isBillion =
      (unit.startsWith("t") && unit !== "tr" && !unit.startsWith("tri")) ||
      unit === "billion" ||
      unit === "bn";
    // Treat dot-grouped thousands (e.g. "1.200 tỷ", "1.200.000 tỷ", "1.200 triệu") or comma-grouped thousands before triệu/million
    // Require non-zero leading digit so "0.500 tỷ" stays decimal 0.5 tỷ (500M VND), not 500 tỷ
    const isDotGroupedThousands = /^[1-9]\d{0,2}(?:\.\d{3})+$/.test(numToken);
    const isCommaGroupedThousands = /^[1-9]\d{0,2}(?:,\d{3})+$/.test(numToken);
    const rawNum =
      isDotGroupedThousands || (!isBillion && isCommaGroupedThousands)
        ? numToken.replace(/[.,]/g, "")
        : numToken.replace(",", ".");
    const num = Number(rawNum);
    if (!Number.isFinite(num) || num <= 0) return Number.NaN;
    return Math.round(num * (isBillion ? 1_000_000_000 : 1_000_000));
  }

  // 1a. Prefix-currency scaled forms: "VND 450 million", "VND 450M", "₫ 1.5 tỷ"
  const prefixScaledRe =
    /(?:(?<![\p{L}\p{M}\p{N}])(?:vnd|vn[đd])|₫)\s*(\d{1,3}(?:[.,]\d{3})+|\d{1,6}(?:[.,]\d{1,3})?)\s*(t[ỷỉ]|billion|bn|million|mn|tri[eệ]u|tr|m)(?![\p{L}\p{M}\p{N}])/giu;
  const covered = new Uint8Array(safeText.length);
  const markCovered = (start, end) => {
    covered.fill(1, Math.max(0, start), Math.min(safeText.length, end));
  };
  const isCovered = (idx) => idx >= 0 && idx < covered.length && covered[idx] === 1;

  for (const m of safeText.matchAll(prefixScaledRe)) {
    const amountVnd = computeScaled(m[1], m[2]);
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (Number.isFinite(amountVnd) && amountVnd > 0) {
      markCovered(start, end);
      pushAmount(amountVnd, m[0].trim(), start);
    }
  }

  const FOREIGN_PREFIX_RE = /(?:[$€£¥]|(?:usd|eur|gbp|jpy|sgd|aud|cny|rmb|krw|usdt|usdc|btc|eth)\s*)$/iu;
  const FOREIGN_SUFFIX_RE =
    /^\s*(?:[$€£¥]|(?:usd|eur|gbp|jpy|sgd|aud|cny|rmb|krw|usdt|usdc|btc|eth|dollars?|euros?|pounds?)(?![\p{L}\p{M}\p{N}]))/iu;
  const COUNT_NOUN_SUFFIX_RE =
    /^\s*(?:users?|customers?|accounts?|downloads?|views?|people|ng[uư][oờ]i|kh[aá]ch\s+h[aà]ng|t[aà]i\s+kho[aả]n|l[uư][oợ]t)(?![\p{L}\p{M}\p{N}])/iu;

  // 1b. Suffix/unit-scaled forms:
  //     - English "million"/"mn"/"billion"/"bn"/"M" REQUIRE an explicit VND/đồng/₫ marker (avoid "500 million users" / "10 million USD")
  //     - Vietnamese "tỷ"/"tỉ" reject ratio/rate compounds ("tỷ lệ", "tỷ giá", "tỷ suất", "tỷ trọng", "tỷ số")
  //     - Vietnamese "triệu"/"tr"/"tỷ"/"tỉ" reject adjacent foreign currency ("10 triệu USD") or count nouns ("5 triệu người") when no explicit VND marker was captured
  const scaledRe =
    /(?<![\d.,])(\d{1,3}(?:[.,]\d{3})+|\d{1,6}(?:[.,]\d{1,3})?)\s*(t[ỷỉ](?!\s+(?:l[eệ]|gi[aá]|su[aấ]t|tr[oọ]ng|s[oố])(?![\p{L}\p{M}\p{N}]))|tri[eệ]u|tr|(?:billion|bn|million|mn|m)(?=\s*(?:vnd|vn[đd]|₫|[đd][oồ]ng|\/(?:tx|day|gd|ng[aà]y|l[aầ]n))))(?![\p{L}\p{M}\p{N}])(\s*(?:vnd|vn[đd]|₫|[đd][oồ]ng|[đd](?![\p{L}\p{M}\p{N}])))?/giu;
  for (const m of safeText.matchAll(scaledRe)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (isCovered(start)) continue;
    const beforeSnippet = safeText.slice(Math.max(0, start - 10), start);
    const afterSnippet = safeText.slice(end, Math.min(safeText.length, end + 24));
    const hasExplicitVndSuffix = Boolean(m[3] && m[3].trim());
    if (
      FOREIGN_PREFIX_RE.test(beforeSnippet) ||
      FOREIGN_SUFFIX_RE.test(afterSnippet) ||
      (!hasExplicitVndSuffix && COUNT_NOUN_SUFFIX_RE.test(afterSnippet))
    ) {
      continue;
    }
    const amountVnd = computeScaled(m[1], m[2]);
    if (Number.isFinite(amountVnd) && amountVnd > 0) {
      markCovered(start, end);
      pushAmount(amountVnd, m[0].trim(), start);
    }
  }

  // 2a. Prefix-currency full numeric forms: "VND 450,000,000", "VND 450,000,000.00", "₫450.000.000"
  const prefixFullRe =
    /(?:(?<![\p{L}\p{M}\p{N}])(?:vnd|vn[đd])|₫)\s*(\d{1,3}(?:[.,]\d{3}){1,4}|\d{6,15})(?:[.,]\d{1,2})?(?!(?:\d|[.,]\d))/giu;
  for (const m of safeText.matchAll(prefixFullRe)) {
    const start = m.index ?? 0;
    if (isCovered(start)) continue;
    const digits = m[1].replace(/[.,]/g, "");
    const num = Number(digits);
    if (Number.isFinite(num) && num > 0) {
      markCovered(start, start + m[0].length);
      pushAmount(num, m[0].trim(), start);
    }
  }

  // 2b. Suffix-currency full numeric forms: "400.000.000 VND", "450,000,000.00 VND", "5.000.000₫"
  const fullRe =
    /(?<![\d.,])(\d{1,3}(?:[.,]\d{3}){1,4}|\d{6,15})(?:[.,]\d{1,2})?\s*(?:vnd|vn[đd]|₫|[đd][oồ]ng|[đd](?![\p{L}\p{M}\p{N}]))/giu;
  for (const m of safeText.matchAll(fullRe)) {
    const start = m.index ?? 0;
    if (isCovered(start)) continue;
    const digits = m[1].replace(/[.,]/g, "");
    const num = Number(digits);
    pushAmount(num, m[0].trim(), start);
  }

  return results;
}

/**
 * Extracts USD amounts from text (e.g. "10 triệu USD", "USD 10 million", "$5 million",
 * "USD 50,000.00", "$5,000.00", "50,000.00 USD") for Circular 27/2025/TT-NHNN cross-border EFT >= USD 1,000 checks.
 */
function extractUsdAmounts(text) {
  const safeText =
    typeof text === "string"
      ? text.slice(0, MAX_SCAN_TEXT_LENGTH).normalize("NFC")
      : "";
  const out = [];
  const usdNum = "(\\d{1,3}(?:[.,]\\d{3})+|\\d{1,6}(?:[.,]\\d{1,3})?)";
  const usdScale = "(t[ỷỉ]|billion|bn|million|mn|tri[eệ]u|tr|m)(?![\\p{L}\\p{M}\\p{N}])";
  const usdSuffix = "(?:usd|us\\s*dollars?|\\$)(?![\\p{L}\\p{M}\\p{N}])";
  // Require a currency marker either as prefix ("USD 10 million", "$5 million") or as suffix ("10 triệu USD", "10 million USD")
  const scaledUsdRe = new RegExp(
    `(?:(?:(?<![\\p{L}\\p{M}\\p{N}])usd\\s*|\\$\\s*)${usdNum}\\s*${usdScale}(?:\\s*${usdSuffix})?|(?<![\\d.,])${usdNum}\\s*${usdScale}\\s*${usdSuffix})`,
    "giu"
  );
  for (const m of safeText.matchAll(scaledUsdRe)) {
    const raw = m[1] ?? m[3];
    const u = (m[2] ?? m[4]).toLowerCase();
    const isBillion = (u.startsWith("t") && u !== "tr" && !u.startsWith("tri")) || u === "billion" || u === "bn";
    const isDotGrouped = /^[1-9]\d{0,2}(?:\.\d{3})+$/.test(raw);
    const isCommaGrouped = /^[1-9]\d{0,2}(?:,\d{3})+$/.test(raw);
    const rawNum =
      isDotGrouped || (!isBillion && isCommaGrouped)
        ? raw.replace(/[.,]/g, "")
        : raw.replace(",", ".");
    const num = Number(rawNum);
    if (Number.isFinite(num) && num > 0) {
      out.push({
        amountUsd: Math.round(num * (isBillion ? 1_000_000_000 : 1_000_000)),
        matchedText: m[0].trim(),
        index: m.index ?? 0,
      });
    }
  }
  const plainUsdRe =
    /(?:(?:(?<![\p{L}\p{M}\p{N}])usd\s*|\$\s*)(\d{1,3}(?:[.,]\d{3})+|\d{4,12})(?:[.,]\d{1,2})?(?!(?:\d|[.,]\d|\s*(?:t[ỷỉ]|billion|bn|million|mn|tri[eệ]u|tr|m)(?![\p{L}\p{M}\p{N}])))|(?<![\d.,])(\d{1,3}(?:[.,]\d{3})+|\d{4,12})(?:[.,]\d{1,2})?\s*(?:usd|us\s*dollars?)(?![\p{L}\p{M}\p{N}]))/giu;
  for (const m of safeText.matchAll(plainUsdRe)) {
    const digits = (m[1] ?? m[2]).replace(/[.,]/g, "");
    const num = Number(digits);
    if (Number.isFinite(num) && num > 0) {
      out.push({ amountUsd: num, matchedText: m[0].trim(), index: m.index ?? 0 });
    }
  }
  return out;
}

function extractClauseBoundsAt(text, matchIndex, maxRadius = 500) {
  const minBound = Math.max(0, matchIndex - maxRadius);
  const maxBound = Math.min(text.length, matchIndex + maxRadius);
  let start = minBound;
  for (let i = matchIndex - 1; i >= minBound; i -= 1) {
    const ch = text[i];
    if (ch === ";" || ch === "\n" || ch === "\r") {
      start = i + 1;
      break;
    }
    // Treat sentence-ending period (not decimal/thousand separator between digits) as clause break
    if (ch === "." && !(/\d/.test(text[i - 1] ?? "") && /\d/.test(text[i + 1] ?? ""))) {
      start = i + 1;
      break;
    }
  }
  let end = maxBound;
  for (let i = matchIndex; i < maxBound; i += 1) {
    const ch = text[i];
    if (ch === ";" || ch === "\n" || ch === "\r") {
      end = i;
      break;
    }
    if (ch === "." && !(/\d/.test(text[i - 1] ?? "") && /\d/.test(text[i + 1] ?? ""))) {
      end = i;
      break;
    }
  }
  return { clause: text.slice(start, end), start, end };
}

function extractClauseAt(text, matchIndex, maxRadius = 500) {
  return extractClauseBoundsAt(text, matchIndex, maxRadius).clause;
}

const EXCLUSIVE_UPPER_BOUND_RE =
  /(?:(?<![\p{L}\p{M}\p{N}])(?:d[uư][oớ]i|ch[uư]a\s+[đd][eế]n|nh[oỏ]\s+h[oơ]n|[ií]t\s+h[oơ]n|under|below|less\s+than|fewer\s+than)\s*|(?<![<>=])<(?!\s*=)\s*)$/iu;
const NEGATED_UPPER_BOUND_RE =
  /(?<![\p{L}\p{M}\p{N}])(?:kh[oô]ng|not|no)\s+(?:d[uư][oớ]i|ch[uư]a\s+[đd][eế]n|nh[oỏ]\s+h[oơ]n|[ií]t\s+h[oơ]n|under|below|less\s+than|fewer\s+than)\s*$/iu;

function isExclusiveUpperBound(text, matchIndex) {
  const before = text.slice(Math.max(0, matchIndex - 32), matchIndex);
  if (NEGATED_UPPER_BOUND_RE.test(before)) return false;
  return EXCLUSIVE_UPPER_BOUND_RE.test(before);
}

function parsePercentage(raw) {
  const num = Number(String(raw ?? "").replace(",", "."));
  return Number.isFinite(num) ? num : Number.NaN;
}

function isNegatedCashPhrase(text, matchIndex, matchLength = 0) {
  const before = text.slice(Math.max(0, matchIndex - 64), matchIndex).toLowerCase();
  const filler =
    "(?:(?:m[oọ]i|t[aấ]t\\s+c[aả]|b[aấ]t\\s+k[yỳ])\\s+)?(?:(?:vi[eệ]c|ph[eé]p|h[iì]nh\\s+th[uứ]c|ph[uư][oơ]ng\\s+th[uứ]c)\\s+)?";
  const enNegAction = "(?:be\\s+|accept\\s+|receive\\s+|allow\\s+|permit\\s+)?";
  const prefixNegated = new RegExp(
    `(?:non-\\s*|non\\s+|cashless\\s+|thay\\s+v[iì]\\s+|kh[oô]ng\\s+d[uù]ng\\s+|kh[oô]ng\\s+[đd][uư][oợ]c\\s+(?:ph[eé]p\\s+)?|kh[oô]ng\\s+(?:nh[aậ]n|ch[aấ]p\\s+nh[aậ]n)\\s+|kh[oô]ng\\s+thanh\\s+to[aá]n\\s+(?:b[aằ]ng\\s+)?|kh[oô]ng\\s+|phi\\s+|tr[aá]nh\\s+|(?:nghi[eê]m\\s+)?c[aấ]m\\s+|(?:must\\s+not|may\\s+not|shall\\s+not|cannot|can't|do\\s+not|does\\s+not|will\\s+not|never|not)\\s+${enNegAction}|no\\s+)${filler}$`,
    "iu"
  ).test(before);
  if (prefixNegated) return true;

  if (matchLength > 0) {
    const matchedSpan = text.slice(matchIndex, matchIndex + matchLength).toLowerCase();
    // Only treat an internal negation as exempt when it directly governs the final "bằng tiền mặt" / "tiền mặt" / "in cash"
    if (
      /(?:kh[oô]ng(?:\s+(?:ph[aả]i|d[uù]ng|[đd][uư][oợ]c(?:\s+ph[eé]p)?|nh[aậ]n|ch[aấ]p\s+nh[aậ]n))?|thay\s+v[iì]|(?:nghi[eê]m\s+)?c[aấ]m)\s+(?:(?:vi[eệ]c|ph[eé]p|th[uự]c\s+hi[eệ]n|chi\s+tr[aả])\s+)?(?:b[aằ]ng\s+)?ti[eề]n\s+m[aặ]t$/iu.test(
        matchedSpan
      ) ||
      /(?:not|never|no|instead\s+of|rather\s+than)\s+(?:in|by)\s+cash$/iu.test(matchedSpan) ||
      /\bneither\b(?:[^.;\n]|\.(?=\d)){0,30}\bnor\s+(?:(?:in|by)\s+)?cash$/iu.test(matchedSpan) ||
      /\b(?:must\s+not|may\s+not|shall\s+not|cannot|can't|do\s+not|does\s+not|will\s+not|never)\s+(?:be\s+)?(?:pay|paid|make|made|settle|settled|collect|collected|accept|accepted|receive|received|allowed|permitted)\b/iu.test(
        matchedSpan
      )
    ) {
      return true;
    }
    const { clause, start: clauseStart } = extractClauseBoundsAt(text, matchIndex);
    const afterStart = Math.max(0, matchIndex + matchLength - clauseStart);
    const after = clause.slice(afterStart, afterStart + 64).toLowerCase();
    if (
      /^\s*(?:(?:is|are|be|shall\s+be|will\s+be)\s+(?:strictly\s+)?)?(?:prohibited|forbidden|banned|disallowed|not\s+(?:accepted|allowed|permitted|valid)|b[iị]\s+(?:nghi[eê]m\s+)?c[aấ]m|kh[oô]ng\s+[đd][uư][oợ]c\s+(?:ch[aấ]p\s+nh[aậ]n|(?:cho\s+)?ph[eé]p|[aá]p\s+d[uụ]ng|th[uự]c\s+hi[eệ]n))/iu.test(
        after
      )
    ) {
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Healthcare / Cosmetics / Supplements prohibited curative claim patterns
// (aligned with examples/vn-healthcare-cosmetics-dvcqg-compliance/src/auditor.mjs)
// ---------------------------------------------------------------------------

const NEGATED_SUPPLEMENT_DISCLAIMER_RE =
  /(?:th[uự]c\s+ph[aẩ]m\s+(?:n[aà]y|b[aả]o\s+v[eệ]\s+s[uứ]c\s+kh(?:[oỏ]e|o[eẻ])\s+n[aà]y)\s+)?(?:kh[oô]ng\s+ph[aả]i\s+(?:l[aà]\s+)?thu[oố]c(?:\s+ch[uữ]a\s+b[eệ]nh)?(?:(?:\s*,\s*(?:v[aà]\s+)?|\s+v[aà]\s+)kh[oô]ng\s+(?:(?:c[oó]\s+t[aá]c\s+d[uụ]ng|d[uù]ng(?:\s+[đd][eể])?|[đd][uư][oợ]c)\s+)?thay\s+th[eế]\s+thu[oố]c(?:\s+ch[uữ]a\s+b[eệ]nh)?)?|kh[oô]ng\s+(?:(?:c[oó]\s+t[aá]c\s+d[uụ]ng|d[uù]ng(?:\s+[đd][eể])?|[đd][uư][oợ]c)\s+)?thay\s+th[eế]\s+thu[oố]c(?:\s+ch[uữ]a\s+b[eệ]nh)?)/giu;

const MANDATORY_DISCLAIMER_PRESENT_RE =
  /th[uự]c\s+ph[aẩ]m\s+(?:n[aà]y|b[aả]o\s+v[eệ]\s+s[uứ]c\s+kh(?:[oỏ]e|o[eẻ])\s+n[aà]y)\s+kh[oô]ng\s+ph[aả]i\s+(?:l[aà]\s+)?thu[oố]c(?:\s*[,;.]\s*(?:v[aà]\s+)?|\s+v[aà]\s+)kh[oô]ng\s+c[oó]\s+t[aá]c\s+d[uụ]ng\s+thay\s+th[eế]\s+thu[oố]c\s+ch[uữ]a\s+b[eệ]nh/iu;

const VN_CURATIVE_MODIFIER =
  "(?:(?:c[aá]c|[đd][uư][oợ]c|hi[eệ]u\\s+qu[aả]|m[oọ]i|nhi[eề]u|l[aà]nh|nhanh|ngay|b[aá]ch|h[eế]t|d[uứ]t|s[aạ]ch|t[aă]ng)\\s+){0,2}";
const VN_CURATIVE_TARGETS =
  "(?:b[eệ]nh(?!\\s+vi[eệ]n)|kh[oỏ]i|d[uứ]t\\s+[đd]i[eể]m|tri[eệ]t\\s+[đd][eể]|t[aậ]n\\s+g[oố]c|ung\\s+th[uư]|ti[eể]u\\s+[đd][uư][oờ]ng|[đd][aá]i\\s+th[aá]o\\s+[đd][uư][oờ]ng|(?:cao\\s+|t[aă]ng\\s+)?huy[eế]t\\s+[aá]p|vi[eê]m|[đd]au|tho[aá]i\\s+h[oó]a|lo[eé]t|m[uụ]n|n[aá]m|d[iị]\\s+[uứ]ng|m[aấ]t\\s+ng[uủ]|gout|g[uú]t|s[oỏ]i\\s+th[aậ]n|s[oỏ]i\\s+m[aậ]t|gan|th[aậ]n|d[aạ]\\s+d[aà]y|x[uư][oơ]ng\\s+kh[oớ]p|tim\\s+m[aạ]ch|tr[iĩ]|hen|xoang|ho|c[aả]m\\s+c[uú]m|covid[- ]?19)";

const PROHIBITED_CURATIVE_PATTERNS = Object.freeze([
  Object.freeze({
    id: "hc-curative-chua",
    regex: buildBoundaryRegex(`ch[uữ]a\\s+${VN_CURATIVE_MODIFIER}${VN_CURATIVE_TARGETS}`),
    statute: "15/2018/NĐ-CP Art. 27; 16/2012/QH13; 06/2011/TT-BYT",
  }),
  Object.freeze({
    id: "hc-curative-dieu-tri",
    regex: buildBoundaryRegex(
      `(?:[đd]i[eề]u\\s+tr[iị]\\s+${VN_CURATIVE_MODIFIER}${VN_CURATIVE_TARGETS}|[đd][aặ]c\\s+tr[iị])`
    ),
    statute: "15/2018/NĐ-CP Art. 27; 16/2012/QH13; 06/2011/TT-BYT",
  }),
  Object.freeze({
    id: "hc-curative-tri",
    regex: buildBoundaryRegex(
      `(?<!(?:qu[aả]n|gi[aá]|ch[ií]nh|[đd]i[eề]u)\\s+)(?:ch[uữ]a\\s+)?tr[iị]\\s+${VN_CURATIVE_MODIFIER}${VN_CURATIVE_TARGETS}`
    ),
    statute: "15/2018/NĐ-CP Art. 27; 16/2012/QH13; 06/2011/TT-BYT",
  }),
  Object.freeze({
    id: "hc-curative-replace-drug",
    regex: buildBoundaryRegex(
      "(?:thay\\s+th[eế]\\s+thu[oố]c(?:\\s+ch[uữ]a\\s+b[eệ]nh)?|(?:c[oó]\\s+)?t[aá]c\\s+d[uụ]ng\\s+nh[uư]\\s+thu[oố]c|nh[uư]\\s+thu[oố]c\\s+ch[uữ]a\\s+b[eệ]nh)"
    ),
    statute: "15/2018/NĐ-CP Art. 27; 16/2012/QH13",
  }),
  Object.freeze({
    id: "hc-curative-doctor-endorse",
    regex: buildBoundaryRegex(
      "(?:b[aá]c\\s+s[ĩỹ]|d[uư][oợ]c\\s+s[ĩỹ]|b[eệ]nh\\s+vi[eệ]n|c[oơ]\\s+s[oở]\\s+y\\s+t[eế])\\s+(?:khuy[eê]n\\s+d[uù]ng|b[aả]o\\s+ch[uứ]ng|cam\\s+k[eế]t\\s+kh[oỏ]i)"
    ),
    statute: "15/2018/NĐ-CP Art. 27; 16/2012/QH13",
  }),
  Object.freeze({
    id: "hc-curative-en",
    regex: buildBoundaryRegex(
      "(?:cures?\\s+(?:(?:all|any|many)\\s+)?(?:diseases?|cancers?|diabetes|illness(?:es)?|hypertension|arthritis|acne|melasma|covid[- ]?19)|treats?\\s+(?:(?:all|any|many)\\s+)?(?:cancers?|diseases?|diabetes|illness(?:es)?|hypertension|arthritis|covid[- ]?19)|replaces?\\s+(?:medicines?|prescription\\s+drugs?)|miracle\\s+cures?|clinical\\s+cures?)"
    ),
    statute: "15/2018/NĐ-CP Art. 27; 16/2012/QH13; 06/2011/TT-BYT",
  }),
]);

/**
 * Runs deterministic offline Vietnam compliance scanning across:
 * - `#545` Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP`, DVCQG TTHC (`2.002043` / `1.001193` / `1.004602`),
 *   21-regime HS/FTA detection, and VBHN separation
 * - Vertical 1: Real Estate (`31/2024/QH15`, `27/2023/QH15`, `29/2023/QH15`)
 * - Vertical 2: FinTech & AML (`14/2022/QH15`, `11/2023/QĐ-TTg`, `52/2024/NĐ-CP`, `2345/QĐ-NHNN`, `27/2025/TT-NHNN`, `48/2024/QH15`)
 * - Vertical 3: Healthcare, Cosmetics & Supplements (`06/2011/TT-BYT`, `15/2018/NĐ-CP`, `98/2021/NĐ-CP`, `16/2012/QH13`)
 * - Vertical 4: E-Commerce Platform Tax (`117/2025/NĐ-CP`, `70/2025/NĐ-CP`, `254/2026/NĐ-CP`)
 *
 * @param {string} rawText
 * @param {{ vertical?: string, asOfDate?: string }} [options]
 */
export function scanVietnamVerticalCompliance(rawText, options = {}) {
  const truncated = typeof rawText === "string" && rawText.length > MAX_SCAN_TEXT_LENGTH;
  const text =
    typeof rawText === "string"
      ? rawText.slice(0, MAX_SCAN_TEXT_LENGTH).normalize("NFC").trim()
      : "";
  const vertical = VERTICAL_IDS.includes(options.vertical)
    ? options.vertical
    : "all";
  const asOfDate = resolveAsOfDate(options.asOfDate);

  const findings = [];
  const seenKeys = new Set();

  function addFinding(finding) {
    const key = `${finding.vertical}|${finding.code}|${finding.matched_text}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    findings.push(finding);
  }

  const shouldScan = (targetVertical) =>
    vertical === "all" || vertical === targetVertical;

  // -------------------------------------------------------------------------
  // 0. Canonical #545 TTHC / HS-FTA & VBHN detection (always active)
  // -------------------------------------------------------------------------
  const detected545 = detect545TthcAndHsInText(text, asOfDate);

  // Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP drift (#545)
  const decree01Match = /\b01\/2021\/N[ĐD]-CP\b/i.exec(text);
  if (decree01Match && asOfDate >= CUTOVER_DATES.DECREE_168_2025) {
    addFinding({
      id: "tthc-545-decree-01-2021-expired",
      vertical: "tthc_hs_545",
      severity: "high",
      decision: "HOLD",
      code: "DECREE_01_2021_SUPERSEDED",
      statute: "01/2021/NĐ-CP -> 168/2025/NĐ-CP (#545)",
      title_vi: "Nghị định 01/2021/NĐ-CP đã hết hiệu lực (#545)",
      title_en: "Superseded Decree 01/2021/NĐ-CP (#545 Legal-Basis Drift)",
      detail_vi:
        "Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp đã hết hiệu lực và được thay thế bởi Nghị định 168/2025/NĐ-CP từ 01/07/2025.",
      detail_en:
        "Decree 01/2021/NĐ-CP on enterprise registration expired on 2025-07-01 and was replaced by Decree 168/2025/NĐ-CP.",
      matched_text: decree01Match[0],
      recommended_endpoint: "POST /v1/law/effectiveness",
    });
  }

  for (const proc of detected545.tthc) {
    if (proc.has_drift_alert) {
      addFinding({
        id: `tthc-545-drift-${proc.procedure_code}`,
        vertical: "tthc_hs_545",
        severity: "high",
        decision: "HOLD",
        code: "TTHC_545_LEGAL_BASIS_DRIFT",
        statute: `${proc.procedure_code} · 01/2021/NĐ-CP -> 168/2025/NĐ-CP`,
        title_vi: `Cảnh báo sai lệch căn cứ TTHC ${proc.procedure_code} — ${proc.name_vi}`,
        title_en: `TTHC Legal-Basis Drift ${proc.procedure_code} — ${proc.name_en}`,
        detail_vi: `Thủ tục ${proc.procedure_code} (${proc.name_vi}) viện dẫn Nghị định 01/2021/NĐ-CP đã được thay thế bởi Nghị định 168/2025/NĐ-CP từ 01/07/2025.`,
        detail_en: `Procedure ${proc.procedure_code} (${proc.name_en}) cites Decree 01/2021/NĐ-CP, superseded by Decree 168/2025/NĐ-CP effective 2025-07-01.`,
        matched_text: proc.procedure_code,
        recommended_endpoint: proc.recommended_endpoint,
      });
    }
  }

  const vbhnMatch = VBHN_TEXT_RE.exec(text);
  const vbhnDetected = Boolean(vbhnMatch);
  if (vbhnDetected) {
    addFinding({
      id: "vbhn-non-operative-citation",
      vertical: "tthc_hs_545",
      severity: "medium",
      decision: "WARN",
      code: "VBHN_CONSOLIDATED_TEXT_REFERENCE",
      statute: "VBHN Separation Policy",
      title_vi: "Trích dẫn Văn bản hợp nhất (VBHN) — không phải văn bản gốc",
      title_en: "Consolidated Text (VBHN) Citation — Non-Operative Reference",
      detail_vi:
        "Văn bản hợp nhất (VBHN) chỉ mang tính tham khảo biên tập, không thay thế Luật/Nghị định/Thông tư gốc và các văn bản sửa đổi, bổ sung.",
      detail_en:
        "Official consolidated texts (VBHN) are non-operative editorial references and must not replace operative primary statutes in contracts or filings.",
      matched_text: vbhnMatch[0],
      recommended_endpoint: "POST /v1/law/effectiveness",
    });
  }

  const vndAmounts = extractVndAmounts(text);

  // -------------------------------------------------------------------------
  // 1. Real Estate Vertical (31/2024/QH15, 27/2023/QH15, 29/2023/QH15, eff. 2024-08-01)
  // -------------------------------------------------------------------------
  if (
    vertical === "real_estate" &&
    text.length > 0 &&
    asOfDate < CUTOVER_DATES.REAL_ESTATE_TRIPLE_LAW
  ) {
    addFinding({
      id: "re-pre-2024-cutover-notice",
      vertical: "real_estate",
      severity: "medium",
      decision: "WARN",
      code: "RE_PRE_2024_CUTOVER_NOT_EVALUATED",
      statute: "31/2024/QH15; 27/2023/QH15; 29/2023/QH15 (eff. 2024-08-01)",
      title_vi: `Bộ quy tắc BĐS 2024 chưa áp dụng tại ngày ${asOfDate} (hiệu lực từ 01/08/2024)`,
      title_en: `2024 Real Estate rules not evaluated for ${asOfDate} (effective 2024-08-01)`,
      detail_vi:
        "Bộ quy tắc kiểm tra BĐS offline đối chiếu theo Luật 31/2024/QH15, 27/2023/QH15 và 29/2023/QH15 (hiệu lực từ 01/08/2024). Với ngày trước 01/08/2024, cần rà soát theo Luật 45/2013/QH13, 65/2014/QH13 và 66/2014/QH13.",
      detail_en:
        "Offline real estate compliance checks evaluate Laws 31/2024/QH15, 27/2023/QH15, and 29/2023/QH15 (effective 2024-08-01). For earlier dates, verify historical rules under Laws 45/2013/QH13, 65/2014/QH13, and 66/2014/QH13.",
      matched_text: `as_of_date=${asOfDate}`,
      recommended_endpoint: "POST /v1/law/effectiveness",
    });
  }

  if (
    shouldScan("real_estate") &&
    text.length > 0 &&
    asOfDate >= CUTOVER_DATES.REAL_ESTATE_TRIPLE_LAW
  ) {
    const legacyRealEstateStatutes = [
      {
        code: "RE_SUPERSEDED_LAND_LAW_2013",
        re: buildTestBoundaryRegex("45\\/2013(?:\\/qh13)?(?!\\/)|lu[aậ]t\\s+[đd][aấ]t\\s+[đd]ai(?:\\s+n[aă]m)?\\s+2013"),
        oldDoc: "45/2013/QH13",
        newDoc: "31/2024/QH15",
        labelVi: "Luật Đất đai 2013 (45/2013/QH13)",
        labelEn: "Land Law 2013 (45/2013/QH13)",
      },
      {
        code: "RE_SUPERSEDED_HOUSING_LAW_2014",
        re: buildTestBoundaryRegex("65\\/2014(?:\\/qh13)?(?!\\/)|lu[aậ]t\\s+nh[aà]\\s+[oở](?:\\s+n[aă]m)?\\s+2014"),
        oldDoc: "65/2014/QH13",
        newDoc: "27/2023/QH15",
        labelVi: "Luật Nhà ở 2014 (65/2014/QH13)",
        labelEn: "Housing Law 2014 (65/2014/QH13)",
      },
      {
        code: "RE_SUPERSEDED_RE_BUSINESS_LAW_2014",
        re: buildTestBoundaryRegex("66\\/2014(?:\\/qh13)?(?!\\/)|lu[aậ]t\\s+kinh\\s+doanh\\s+b[aấ]t\\s+[đd][oộ]ng\\s+s[aả]n(?:\\s+n[aă]m)?\\s+2014"),
        oldDoc: "66/2014/QH13",
        newDoc: "29/2023/QH15",
        labelVi: "Luật Kinh doanh bất động sản 2014 (66/2014/QH13)",
        labelEn: "Real Estate Business Law 2014 (66/2014/QH13)",
      },
    ];
    for (const item of legacyRealEstateStatutes) {
      const m = item.re.exec(text);
      if (m) {
        addFinding({
          id: item.code.toLowerCase(),
          vertical: "real_estate",
          severity: "high",
          decision: "HOLD",
          code: item.code,
          statute: `${item.oldDoc} -> ${item.newDoc} (eff. 2024-08-01)`,
          title_vi: `Viện dẫn văn bản hết hiệu lực: ${item.labelVi}`,
          title_en: `Superseded statute cited: ${item.labelEn}`,
          detail_vi: `${item.labelVi} đã hết hiệu lực từ 01/08/2024 (theo Luật 43/2024/QH15) và được thay thế bởi ${item.newDoc}.`,
          detail_en: `${item.labelEn} expired on 2024-08-01 (accelerated by Law 43/2024/QH15) and was replaced by ${item.newDoc}.`,
          matched_text: m[0],
          recommended_endpoint: "POST /v1/law/effectiveness",
        });
      }
    }

    const hasRealEstateContext =
      vertical === "real_estate" || REAL_ESTATE_CONTEXT_RE.test(text);
    const hasOffPlanContext =
      vertical === "real_estate" || REAL_ESTATE_OFFPLAN_CONTEXT_RE.test(text);

    if (hasRealEstateContext) {
      const milestoneConjBreak =
        "(?<![\\p{L}\\p{M}\\p{N}])(?:v[aà]|and|then|r[oồ]i|sau\\s+[đd][oó]|ti[eế]p\\s+theo|ho[aặ]c|or)(?![\\p{L}\\p{M}\\p{N}])";
      const precedingPercentBoundRe = new RegExp(
        `\\d\\s*%(?:(?!${milestoneConjBreak})[^,.;\\n]){0,24}$`,
        "iu"
      );
      const milestoneObjectRePart =
        "khi\\s+nh[aậ]n\\s+(?:b[aà]n\\s+giao|nh[aà]|c[aă]n\\s+h[oộ]|s[oổ]|gi[aấ]y\\s+ch[uứ]ng\\s+nh[aậ]n)";
      const nextMilestoneAfterPctRe = new RegExp(
        `^(?:(?!${milestoneConjBreak})[^,.;%\\n]){0,25}?(?:tr[uư][oớ]c\\s+(?:khi\\s+)?(?:b[aà]n\\s+giao|(?:[đd][uư][oợ]c\\s+)?(?:c[aấ]p\\s+)?(?:s[oổ]\\s+h[oồ]ng|s[oổ]\\s+[đd][oỏ]|gi[aấ]y\\s+ch[uứ]ng\\s+nh[aậ]n|gcnqsd[đd]))|ch[uư]a\\s+(?:[đd][uư][oợ]c\\s+)?(?:c[aấ]p\\s+)?(?:s[oổ]\\s+h[oồ]ng|s[oổ]\\s+[đd][oỏ])|pre[- ]?handover|before\\s+(?:handover|pink[- ]?book|lurc|certificate)|prior\\s+to\\s+handover|pre[- ]?pink[- ]?book|sau\\s+khi\\s+(?:b[aà]n\\s+giao|c[aấ]p)|${milestoneObjectRePart})`,
        "iu"
      );

      // Off-plan statutory caps (Art. 23(5) & Art. 25(1)-(2) Law 29/2023/QH15) apply ONLY to off-plan housing
      if (hasOffPlanContext) {
        // Off-plan deposit > 5% (Art. 23(5) Law 29/2023/QH15)
        // Allow grouped VND numbers, "(" and equivalence commas before percentage,
        // while excluding "(bao gồm tiền đặt cọc): 30%", "5% deposit and 25% on signing", and sentence breaks
        const depositForwardRe =
          /(?:[đd][aặ]t\s+c[oọ]c|ti[eề]n\s+c[oọ]c|off[- ]?plan\s+deposit|reservation\s+deposit|deposit)(?:[^,;.)%\n]|[.,](?=\d)|,(?=\s*(?:t[uư][oơ]ng\s+[đd][uư][oơ]ng|t[uư][oơ]ng\s+[uứ]ng|b[aằ]ng|chi[eế]m|equivalent\s+to|equal\s+to|representing))){0,75}?(\d{1,3}(?:[.,]\d{1,2})?)\s*%/giu;
        const depositBackwardRe =
          /(\d{1,3}(?:[.,]\d{1,2})?)\s*%[^,;.()%\n]{0,20}?(?:off[- ]?plan\s+deposit|reservation\s+deposit|deposit|[đd][aặ]t\s+c[oọ]c|ti[eề]n\s+c[oọ]c)/giu;
        const depositIncludedBeforeRe =
          /(?:bao\s+g[oồ]m(?:\s+c[aả])?|g[oồ]m(?:\s+c[aả])?|including(?:\s+the)?)\s+(?:ti[eề]n\s+)?$/iu;
        const depositBackwardRejectGapRe =
          /(?<![\p{L}\p{M}\p{N}])(?:bao\s+g[oồ]m|g[oồ]m|including|sau\s+khi|after|v[aà]|and|of(?:\s+the)?)(?![\p{L}\p{M}\p{N}])|[-–—]/iu;
        const depositShareCueRe =
          /(?<![\p{L}\p{M}\p{N}])(?:ho[aà]n\s+tr[aả]|ho[aà]n\s+l[aạ]i|tr[aả]\s+l[aạ]i|b[oồ]i\s+th[uư][oờ]ng|ph[aạ]t|m[aấ]t|kh[aấ]u\s+tr[uừ]|gi[uữ]\s+l[aạ]i|refund(?:s|ed|able)?|return(?:s|ed)?|forfeit(?:s|ed|ure)?|penalty|penali[sz]ed|deduct(?:s|ed)?|reimburs(?:e|ed))(?!\p{L}|\p{M}|\p{N})/giu;
        const negatedShareCueBeforeRe =
          /(?:(?<![\p{L}\p{M}\p{N}])(?:kh[oô]ng(?:\s+[đd][uư][oợ]c)?|ch[uư]a|not|no)|non-?)\s*$/iu;
        const hasAffirmativeDepositShareCue = (snippet) => {
          for (const sm of snippet.matchAll(depositShareCueRe)) {
            const smIdx = sm.index ?? 0;
            const beforeCue = snippet.slice(Math.max(0, smIdx - 20), smIdx);
            if (!negatedShareCueBeforeRe.test(beforeCue)) {
              return true;
            }
          }
          return false;
        };
        const depositForwardRejectGapRe =
          /(?<![\p{L}\p{M}\p{N}])(?:v[aà]|and|then|sau\s+[đd][oó]|ti[eế]p\s+theo)(?![\p{L}\p{M}\p{N}])/iu;
        const initialPaymentCueRe =
          /(?:thanh\s+to[aá]n\s+(?:l[aầ]n|[đd][oợ]t)|[đd][oợ]t\s+\d|initial\s+payment|first\s+(?:installment|payment))/iu;
        const depositMatches = [
          ...Array.from(text.matchAll(depositForwardRe), (m) => ({ m, backward: false })),
          ...Array.from(text.matchAll(depositBackwardRe), (m) => ({ m, backward: true })),
        ];
        for (const { m, backward } of depositMatches) {
          const matchIdx = m.index ?? 0;
          const { start: clauseOffset } = extractClauseBoundsAt(text, matchIdx);
          const beforeDeposit = text.slice(Math.max(clauseOffset, matchIdx - 32), matchIdx);
          if (depositIncludedBeforeRe.test(beforeDeposit)) continue;
          if (initialPaymentCueRe.test(m[0])) continue;
          if (backward) {
            if (depositBackwardRejectGapRe.test(m[0])) continue;
            const precedingInClause = text.slice(clauseOffset, matchIdx);
            const subClauseBefore = precedingInClause.split(",").pop() ?? "";
            if (
              initialPaymentCueRe.test(subClauseBefore) ||
              hasAffirmativeDepositShareCue(subClauseBefore)
            ) {
              continue;
            }
          } else {
            if (precedingPercentBoundRe.test(beforeDeposit)) continue;
            if (depositForwardRejectGapRe.test(m[0])) continue;
            if (
              hasAffirmativeDepositShareCue(m[0]) ||
              hasAffirmativeDepositShareCue(beforeDeposit)
            ) {
              continue;
            }
          }
          const pct = parsePercentage(m[1]);
          if (pct > REAL_ESTATE_CAPS.OFFPLAN_DEPOSIT_PCT && pct <= 100) {
            addFinding({
              id: "re-offplan-deposit-cap",
              vertical: "real_estate",
              severity: "critical",
              decision: "HOLD",
              code: "RE_OFFPLAN_DEPOSIT_EXCEEDS_5_PCT",
              statute: "29/2023/QH15 Art. 23(5)",
              title_vi: `Tiền đặt cọc BĐS hình thành trong tương lai vượt trần 5% (${pct}%)`,
              title_en: `Off-plan real estate deposit exceeds 5% statutory cap (${pct}%)`,
              detail_vi: `Khoản 5 Điều 23 Luật Kinh doanh BĐS 29/2023/QH15 giới hạn tiền đặt cọc tối đa 5% giá bán/thuê mua nhà ở hình thành trong tương lai (phát hiện ${pct}%).`,
              detail_en: `Article 23(5) of Real Estate Business Law 29/2023/QH15 caps off-plan deposits at 5% of the sale/lease-purchase price (detected ${pct}%).`,
              matched_text: m[0].trim(),
              recommended_endpoint: "POST /v1/law/citations/verify",
            });
          }
        }

        // Off-plan initial payment > 30% (Art. 25(1) Law 29/2023/QH15) — allow adverbial commas & grouped numbers, plus backward "40% initial payment"
        const initialMilestoneBreak =
          `(?:[đd][oợ]t\\s+(?:[2-9]|\\d{2,})|installment\\s+(?:[2-9]|\\d{2,})|payment\\s+(?:[2-9]|\\d{2,})|tr[uư][oớ]c\\s+(?:khi\\s+)?b[aà]n\\s+giao|pre[- ]?handover|before\\s+handover|sau\\s+khi\\s+b[aà]n\\s+giao|s[oổ]\\s+h[oồ]ng|s[oổ]\\s+[đd][oỏ]|pink[- ]?book|${milestoneObjectRePart})`;
        const initialPayForwardRe = new RegExp(
          `(?:thanh\\s+to[aá]n\\s+(?:l[aầ]n|[đd][oợ]t)\\s+[đd][aầ]u|[đd][oợ]t\\s+1(?!\\d)|[đd][oợ]t\\s+[đd][aầ]u|initial\\s+payment|first\\s+(?:installment|payment))(?:(?!${initialMilestoneBreak})(?:[^;.%\\n]|\\.(?=\\d))){0,65}?(\\d{1,3}(?:[.,]\\d{1,2})?)\\s*%`,
          "giu"
        );
        const initialPayBackwardRe =
          /(\d{1,3}(?:[.,]\d{1,2})?)\s*%[^,;.()%\n]{0,20}?(?:initial\s+payment|first\s+(?:installment|payment)|thanh\s+to[aá]n\s+(?:l[aầ]n|[đd][oợ]t)\s+[đd][aầ]u|[đd][oợ]t\s+1(?!\d)|[đd][oợ]t\s+[đd][aầ]u)/giu;
        const initialMatches = [
          ...Array.from(text.matchAll(initialPayForwardRe), (m) => ({ m, backward: false })),
          ...Array.from(text.matchAll(initialPayBackwardRe), (m) => ({ m, backward: true })),
        ];
        for (const { m, backward } of initialMatches) {
          const matchIdx = m.index ?? 0;
          if (backward) {
            if (depositBackwardRejectGapRe.test(m[0])) continue;
            const { start: clauseOffset } = extractClauseBoundsAt(text, matchIdx);
            const subBefore = text.slice(clauseOffset, matchIdx).split(",").pop() ?? "";
            if (new RegExp(initialMilestoneBreak, "iu").test(subBefore)) continue;
          } else {
            const beforePhrase = text.slice(Math.max(0, matchIdx - 32), matchIdx);
            if (precedingPercentBoundRe.test(beforePhrase)) continue;
            const afterMatch = text.slice(matchIdx + m[0].length, matchIdx + m[0].length + 48);
            if (nextMilestoneAfterPctRe.test(afterMatch)) continue;
          }
          const pct = parsePercentage(m[1]);
          if (pct > REAL_ESTATE_CAPS.OFFPLAN_INITIAL_PCT && pct <= 100) {
            addFinding({
              id: "re-offplan-initial-cap",
              vertical: "real_estate",
              severity: "critical",
              decision: "HOLD",
              code: "RE_OFFPLAN_INITIAL_EXCEEDS_30_PCT",
              statute: "29/2023/QH15 Art. 25(1)",
              title_vi: `Thanh toán lần đầu vượt trần 30% giá trị hợp đồng (${pct}%)`,
              title_en: `Off-plan initial payment exceeds 30% cap (${pct}%)`,
              detail_vi: `Khoản 1 Điều 25 Luật 29/2023/QH15 giới hạn thanh toán lần đầu (bao gồm tiền đặt cọc) không quá 30% giá trị hợp đồng (phát hiện ${pct}%).`,
              detail_en: `Article 25(1) of Law 29/2023/QH15 caps the initial payment (including deposit) at 30% of contract value (detected ${pct}%).`,
              matched_text: m[0].trim(),
              recommended_endpoint: "POST /v1/law/citations/verify",
            });
          }
        }

        // Pre-handover cumulative payment > 70% domestic or > 50% FDI (Art. 25(1)-(2) Law 29/2023/QH15)
        // Allow commas in adverbial clauses ("Trước khi bàn giao nhà, bên mua thanh toán 80%"), stop at ;, newline, sentence period, or another milestone
        const milestoneBreak =
          `(?:[đd][oợ]t\\s+\\d|sau\\s+khi|khi\\s+(?:b[aà]n\\s+giao|c[aấ]p)|${milestoneObjectRePart}|upon\\s+(?:handover|certificate|lurc)|after\\s+(?:handover|pink[- ]?book|lurc|certificate)|at\\s+handover)`;
        const milestoneGapForward = `(?:(?!${milestoneBreak})(?:[^;.%\\n]|\\.(?=\\d))){0,65}?`;
        const milestoneGapBackward = `(?:(?!${milestoneBreak})(?:[^;.%\\n]|\\.(?=\\d))){0,45}?`;
        const postMilestoneBeforeRe = new RegExp(
          `(?:sau\\s+khi|khi\\s+(?:b[aà]n\\s+giao|c[aấ]p)|${milestoneObjectRePart}|upon\\s+(?:handover|certificate|lurc)|after\\s+(?:handover|pink[- ]?book|lurc|certificate)|at\\s+handover)`,
          "iu"
        );
        const docHasFdi = REAL_ESTATE_FDI_CONTEXT_RE.test(text);
        const preHandoverForwardRe = new RegExp(
          `(?:tr[uư][oớ]c\\s+(?:khi\\s+)?b[aà]n\\s+giao|pre[- ]?handover|before\\s+handover|prior\\s+to\\s+handover)${milestoneGapForward}(\\d{1,3}(?:[.,]\\d{1,2})?)\\s*%`,
          "giu"
        );
        const preHandoverBackwardRe = new RegExp(
          `(\\d{1,3}(?:[.,]\\d{1,2})?)\\s*%${milestoneGapBackward}(?:tr[uư][oớ]c\\s+(?:khi\\s+)?b[aà]n\\s+giao|pre[- ]?handover|before\\s+handover|prior\\s+to\\s+handover)`,
          "giu"
        );
        const preHandoverMatches = [
          ...Array.from(text.matchAll(preHandoverForwardRe), (m) => ({ m, backward: false })),
          ...Array.from(text.matchAll(preHandoverBackwardRe), (m) => ({ m, backward: true })),
        ];
        const subClauseSplitRe =
          /(?:,|(?<![\p{L}\p{M}\p{N}])(?:v[aà]|c[oò]n|trong\s+khi|whereas|while|and)(?![\p{L}\p{M}\p{N}]))/giu;
        const domesticCueRe = /(?:trong\s+n[uư][oớ]c|n[oộ]i\s+[đd][iị]a|domestic)/iu;
        for (const { m, backward } of preHandoverMatches) {
          const pct = parsePercentage(m[1]);
          if (!Number.isFinite(pct) || pct > 100) continue;
          const matchIdx = m.index ?? 0;
          const { clause, start: clauseOffset } = extractClauseBoundsAt(text, matchIdx);
          if (backward) {
            const subBefore = text.slice(clauseOffset, matchIdx).split(",").pop() ?? "";
            if (postMilestoneBeforeRe.test(subBefore)) continue;
          } else {
            const beforePhrase = text.slice(Math.max(0, matchIdx - 32), matchIdx);
            if (precedingPercentBoundRe.test(beforePhrase)) continue;
            const afterMatch = text.slice(matchIdx + m[0].length, matchIdx + m[0].length + 48);
            if (nextMilestoneAfterPctRe.test(afterMatch)) continue;
          }
          // Scope FDI/domestic classification to the comma/conjunction sub-clause containing this match
          const relStart = Math.max(0, matchIdx - clauseOffset);
          let subStart = 0;
          let subEnd = clause.length;
          for (const sm of clause.matchAll(subClauseSplitRe)) {
            const sIdx = sm.index ?? 0;
            const sEnd = sIdx + sm[0].length;
            if (sEnd <= relStart) {
              subStart = sEnd;
            } else if (sIdx >= relStart + m[0].length) {
              subEnd = sIdx;
              break;
            }
          }
          const subClause = clause.slice(subStart, subEnd);
          const subIsFdi = REAL_ESTATE_FDI_CONTEXT_RE.test(subClause);
          const subIsDomestic = domesticCueRe.test(subClause);
          const clauseIsFdi = subIsFdi || (!subIsDomestic && REAL_ESTATE_FDI_CONTEXT_RE.test(clause));
          const clauseIsDomestic = subIsDomestic || (!subIsFdi && domesticCueRe.test(clause));
          if (clauseIsFdi && !clauseIsDomestic && pct > REAL_ESTATE_CAPS.PRE_HANDOVER_FDI_PCT) {
            addFinding({
              id: "re-prehandover-fdi-cap",
              vertical: "real_estate",
              severity: "critical",
              decision: "HOLD",
              code: "RE_PRE_HANDOVER_FDI_EXCEEDS_50_PCT",
              statute: "29/2023/QH15 Art. 25(2)",
              title_vi: `Thu tiền trước bàn giao vượt trần 50% đối với chủ đầu tư FDI (${pct}%)`,
              title_en: `FDI developer pre-handover collection exceeds 50% cap (${pct}%)`,
              detail_vi: `Khoản 2 Điều 25 Luật 29/2023/QH15 giới hạn tổng số tiền thu trước khi bàn giao không quá 50% đối với doanh nghiệp có vốn đầu tư nước ngoài (phát hiện ${pct}%).`,
              detail_en: `Article 25(2) of Law 29/2023/QH15 caps pre-handover cumulative collection at 50% for foreign-invested (FDI) developers (detected ${pct}%).`,
              matched_text: m[0].trim(),
              recommended_endpoint: "POST /v1/law/citations/verify",
            });
          } else if (pct > REAL_ESTATE_CAPS.PRE_HANDOVER_DOMESTIC_PCT) {
            addFinding({
              id: "re-prehandover-domestic-cap",
              vertical: "real_estate",
              severity: "critical",
              decision: "HOLD",
              code: "RE_PRE_HANDOVER_DOMESTIC_EXCEEDS_70_PCT",
              statute: "29/2023/QH15 Art. 25(1)",
              title_vi: `Thu tiền trước bàn giao vượt trần 70% (${pct}%)`,
              title_en: `Pre-handover cumulative collection exceeds 70% cap (${pct}%)`,
              detail_vi: `Khoản 1 Điều 25 Luật 29/2023/QH15 giới hạn tổng số tiền thu trước khi bàn giao nhà ở hình thành trong tương lai không quá 70% giá trị hợp đồng (phát hiện ${pct}%).`,
              detail_en: `Article 25(1) of Law 29/2023/QH15 caps domestic developer pre-handover collection at 70% of contract value (detected ${pct}%).`,
              matched_text: m[0].trim(),
              recommended_endpoint: "POST /v1/law/citations/verify",
            });
          } else if ((clauseIsFdi || (!clauseIsDomestic && docHasFdi)) && pct > REAL_ESTATE_CAPS.PRE_HANDOVER_FDI_PCT) {
            addFinding({
              id: "re-prehandover-fdi-review",
              vertical: "real_estate",
              severity: "medium",
              decision: "WARN",
              code: "RE_PRE_HANDOVER_FDI_VERIFY_50_PCT",
              statute: "29/2023/QH15 Art. 25(2)",
              title_vi: `Cần xác minh trần 50% trước bàn giao cho chủ đầu tư FDI (${pct}%)`,
              title_en: `Verify 50% FDI pre-handover collection cap (${pct}%)`,
              detail_vi: `Tài liệu có đề cập doanh nghiệp FDI; nếu chủ đầu tư là tổ chức kinh tế có vốn đầu tư nước ngoài, Khoản 2 Điều 25 Luật 29/2023/QH15 giới hạn thu trước bàn giao tối đa 50% (phát hiện ${pct}%).`,
              detail_en: `Document references an FDI developer; if the seller is foreign-invested, Art. 25(2) of Law 29/2023/QH15 caps pre-handover collection at 50% (detected ${pct}%).`,
              matched_text: m[0].trim(),
              recommended_endpoint: "POST /v1/law/citations/verify",
            });
          }
        }
      }

      // Pre-pink-book / pre-LURC > 95% (Art. 25(3) Law 29/2023/QH15)
      const pinkBookMilestoneBreak =
        `(?:[đd][oợ]t\\s+\\d|sau\\s+khi|khi\\s+(?:b[aà]n\\s+giao|c[aấ]p)|${milestoneObjectRePart}|upon\\s+(?:handover|certificate|lurc)|after\\s+(?:handover|pink[- ]?book|lurc|certificate))`;
      const pinkBookGapForward = `(?:(?!${pinkBookMilestoneBreak})(?:[^;.%\\n]|\\.(?=\\d))){0,65}?`;
      const pinkBookGapBackward = `(?:(?!${pinkBookMilestoneBreak})(?:[^;.%\\n]|\\.(?=\\d))){0,45}?`;
      const pinkBookPostBeforeRe = new RegExp(
        `(?:sau\\s+khi|khi\\s+c[aấ]p|${milestoneObjectRePart}|upon\\s+(?:certificate|lurc)|after\\s+(?:pink[- ]?book|lurc|certificate))`,
        "iu"
      );
      const prePinkBookPhrase =
        "(?:(?:tr[uư][oớ]c\\s+(?:khi\\s+)?|ch[uư]a\\s+)(?:[đd][uư][oợ]c\\s+)?(?:c[aấ]p\\s+)?(?:s[oổ]\\s+h[oồ]ng|s[oổ]\\s+[đd][oỏ]|gi[aấ]y\\s+ch[uứ]ng\\s+nh[aậ]n|gcnqsd[đd])|pre[- ]?pink[- ]?book|before\\s+(?:pink[- ]?book|lurc|certificate))";
      const prePinkBookForwardRe = new RegExp(
        `${prePinkBookPhrase}${pinkBookGapForward}(\\d{1,3}(?:[.,]\\d{1,2})?)\\s*%`,
        "giu"
      );
      const prePinkBookBackwardRe = new RegExp(
        `(\\d{1,3}(?:[.,]\\d{1,2})?)\\s*%${pinkBookGapBackward}${prePinkBookPhrase}`,
        "giu"
      );
      const prePinkBookMatches = [
        ...Array.from(text.matchAll(prePinkBookForwardRe), (m) => ({ m, backward: false })),
        ...Array.from(text.matchAll(prePinkBookBackwardRe), (m) => ({ m, backward: true })),
      ];
      for (const { m, backward } of prePinkBookMatches) {
        const matchIdx = m.index ?? 0;
        if (backward) {
          const { start: clauseOffset } = extractClauseBoundsAt(text, matchIdx);
          const subBefore = text.slice(clauseOffset, matchIdx).split(",").pop() ?? "";
          if (pinkBookPostBeforeRe.test(subBefore)) continue;
        } else {
          const beforePhrase = text.slice(Math.max(0, matchIdx - 32), matchIdx);
          if (precedingPercentBoundRe.test(beforePhrase)) continue;
          const afterMatch = text.slice(matchIdx + m[0].length, matchIdx + m[0].length + 48);
          if (nextMilestoneAfterPctRe.test(afterMatch)) continue;
        }
        const pct = parsePercentage(m[1]);
        if (pct > REAL_ESTATE_CAPS.PRE_PINK_BOOK_PCT && pct <= 100) {
          addFinding({
            id: "re-pre-pink-book-cap",
            vertical: "real_estate",
            severity: "critical",
            decision: "HOLD",
            code: "RE_PRE_PINK_BOOK_EXCEEDS_95_PCT",
            statute: "29/2023/QH15 Art. 25(3)",
            title_vi: `Thu tiền trước khi cấp Sổ hồng/GCN vượt trần 95% (${pct}%)`,
            title_en: `Pre-pink-book (LURC) collection exceeds 95% cap (${pct}%)`,
            detail_vi: `Khoản 3 Điều 25 Luật 29/2023/QH15 nghiêm cấm thu quá 95% giá trị hợp đồng khi bên mua chưa được cấp Giấy chứng nhận quyền sử dụng đất, quyền sở hữu tài sản gắn liền với đất (phát hiện ${pct}%).`,
            detail_en: `Article 25(3) of Law 29/2023/QH15 prohibits collecting more than 95% of contract value prior to issuance of the Land Use Rights / Ownership Certificate ("pink book") (detected ${pct}%).`,
            matched_text: m[0].trim(),
            recommended_endpoint: "POST /v1/law/citations/verify",
          });
        }
      }

      // Art. 48 Law 29/2023/QH15: Mandatory non-cash bank payment for real estate business enterprises
      // Allow dot-grouped VND numbers (e.g. "500.000.000 VND", "6.5M") inside the gap while stopping at sentence periods
      const cashVerbRePart = `${UNICODE_BOUNDARY_START}(?:thanh\\s+to[aá]n|[đd][aặ]t\\s+c[oọ]c|nh[aậ]n|[đd][oó]ng|(?<!b[aà]n\\s+)giao|n[oộ]p|thu|tr[aả])${UNICODE_BOUNDARY_END}`;
      const cashStopRePart = `(?:ti[eề]n\\s+m[aặ]t|${cashVerbRePart})`;
      const cashGapChar = "(?:[^.;\\n]|\\.(?=\\d))";
      const viCashTerminalLead = "(?:b[aằ]ng|(?:ho[aặ]c|hay|v[aà])(?:\\s+b[aằ]ng)?|(?<=\\d|\\s)(?:vnd|vn[đd]|₫|[đd][oồ]ng|[đd]|tri[eệ]u|tr|t[ỷỉ]))";
      const enCashVerbRePart = `${UNICODE_BOUNDARY_START}(?:pay|pays|paid|payable|payments?|settle|settled|collect|collected)${UNICODE_BOUNDARY_END}`;
      const enCashTerminalRePart = `${UNICODE_BOUNDARY_START}(?:in|by|or|and)\\s+cash${UNICODE_BOUNDARY_END}`;
      const enCashStopRePart = `(?:${enCashTerminalRePart}|${enCashVerbRePart})`;
      const cashRe = new RegExp(
        `(?:${cashVerbRePart}(?:\\s+(?:b[aằ]ng\\s+)?ti[eề]n\\s+m[aặ]t|(?:(?!${cashStopRePart})${cashGapChar}){1,60}?${viCashTerminalLead}\\s+ti[eề]n\\s+m[aặ]t)|${enCashVerbRePart}(?:\\s+(?:in|by)\\s+cash|(?:(?!${enCashStopRePart})${cashGapChar}){1,60}?${enCashTerminalRePart})|${UNICODE_BOUNDARY_START}cash\\s+payments?${UNICODE_BOUNDARY_END})`,
        "giu"
      );
      for (const m of text.matchAll(cashRe)) {
        if (isNegatedCashPhrase(text, m.index ?? 0, m[0].length)) continue;
        addFinding({
          id: "re-art48-cash-payment",
          vertical: "real_estate",
          severity: "high",
          decision: "HOLD",
          code: "RE_ART48_CASH_PAYMENT_PROHIBITED",
          statute: "29/2023/QH15 Art. 48",
          title_vi: "Thanh toán tiền mặt trong giao dịch doanh nghiệp BĐS (vi phạm Điều 48)",
          title_en: "Cash payment in real estate enterprise transaction (Art. 48 violation)",
          detail_vi:
            "Điều 48 Luật Kinh doanh BĐS 29/2023/QH15 bắt buộc chủ đầu tư dự án và doanh nghiệp kinh doanh BĐS nhận tiền thanh toán thông qua tài khoản mở tại tổ chức tín dụng trong nước hoặc chi nhánh ngân hàng nước ngoài hoạt động hợp pháp tại Việt Nam.",
          detail_en:
            "Article 48 of Law 29/2023/QH15 mandates that project developers and real estate business enterprises receive contract payments via bank accounts at licensed credit institutions in Vietnam (cash prohibited).",
          matched_text: m[0].trim(),
          recommended_endpoint: "POST /v1/law/citations/verify",
        });
        break;
      }
    }
  }

  // -------------------------------------------------------------------------
  // 2. FinTech & AML Vertical (14/2022/QH15, 11/2023/QĐ-TTg, 52/2024/NĐ-CP, 2345/QĐ-NHNN, 27/2025/TT-NHNN)
  // -------------------------------------------------------------------------
  if (shouldScan("fintech_aml") && text.length > 0) {
    // Superseded Decree 101/2012/NĐ-CP -> 52/2024/NĐ-CP (do not match 101/2012/TT-BTC)
    const decree101Match = buildTestBoundaryRegex("101\\/2012(?:\\/n[đd]-cp)?(?!\\/)").exec(text);
    if (decree101Match && asOfDate >= CUTOVER_DATES.DECREE_52_2024) {
      addFinding({
        id: "fintech-decree-101-2012-superseded",
        vertical: "fintech_aml",
        severity: "high",
        decision: "HOLD",
        code: "FINTECH_DECREE_101_2012_SUPERSEDED",
        statute: "101/2012/NĐ-CP -> 52/2024/NĐ-CP (eff. 2024-07-01)",
        title_vi: "Nghị định 101/2012/NĐ-CP về thanh toán không dùng tiền mặt đã hết hiệu lực",
        title_en: "Superseded Cashless Payment Decree 101/2012/NĐ-CP",
        detail_vi:
          "Nghị định 101/2012/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 52/2024/NĐ-CP từ 01/07/2024.",
        detail_en:
          "Decree 101/2012/NĐ-CP on non-cash payments expired on 2024-07-01 and was replaced by Decree 52/2024/NĐ-CP.",
        matched_text: decree101Match[0],
        recommended_endpoint: "POST /v1/law/effectiveness",
      });
    }

    // Superseded AML Law 07/2012/QH13, Decision 20/2013/QĐ-TTg, Circular 09/2023/TT-NHNN
    const legacyFintechStatutes = [
      {
        code: "FINTECH_AML_LAW_07_2012_SUPERSEDED",
        re: /\b07\/2012\/QH13\b/i,
        cutover: CUTOVER_DATES.AML_LAW_14_2022,
        oldDoc: "07/2012/QH13",
        newDoc: "14/2022/QH15",
      },
      {
        code: "FINTECH_DECISION_20_2013_SUPERSEDED",
        re: /\b20\/2013\/Q[ĐD]-TTg\b/i,
        cutover: CUTOVER_DATES.DECISION_11_2023,
        oldDoc: "20/2013/QĐ-TTg",
        newDoc: "11/2023/QĐ-TTg",
      },
      {
        code: "FINTECH_CIRCULAR_09_2023_SUPERSEDED",
        re: /\b09\/2023\/TT-NHNN\b/i,
        cutover: CUTOVER_DATES.CIRCULAR_27_2025,
        oldDoc: "09/2023/TT-NHNN",
        newDoc: "27/2025/TT-NHNN",
      },
    ];
    for (const item of legacyFintechStatutes) {
      const m = item.re.exec(text);
      if (m && asOfDate >= item.cutover) {
        addFinding({
          id: item.code.toLowerCase(),
          vertical: "fintech_aml",
          severity: "high",
          decision: "HOLD",
          code: item.code,
          statute: `${item.oldDoc} -> ${item.newDoc} (eff. ${item.cutover})`,
          title_vi: `Văn bản AML/NHNN hết hiệu lực: ${item.oldDoc}`,
          title_en: `Superseded AML/SBV instrument cited: ${item.oldDoc}`,
          detail_vi: `${item.oldDoc} đã được thay thế bởi ${item.newDoc} từ ${item.cutover}.`,
          detail_en: `${item.oldDoc} was superseded by ${item.newDoc} effective ${item.cutover}.`,
          matched_text: m[0],
          recommended_endpoint: "POST /v1/law/effectiveness",
        });
      }
    }

    const hasAmlTxContext =
      vertical === "fintech_aml" || AML_TX_CONTEXT_RE.test(text);

    // 400M VND AML LVR (eff. 2023-12-01) / 500M VND Domestic EFT (eff. 2025-11-01) — select MAX qualifying amount
    // Skip exclusive upper bounds at threshold (e.g. "dưới 400 triệu đồng", "under 400M VND")
    const maxLvrVndAmount = vndAmounts.reduce((best, cur) => {
      if (
        cur.amountVnd === FINTECH_AML_THRESHOLDS_VND.AML_LVR_VND &&
        isExclusiveUpperBound(text, cur.index)
      ) {
        return best;
      }
      return !best || cur.amountVnd > best.amountVnd ? cur : best;
    }, null);
    if (
      asOfDate >= CUTOVER_DATES.DECISION_11_2023 &&
      hasAmlTxContext &&
      maxLvrVndAmount &&
      maxLvrVndAmount.amountVnd >= FINTECH_AML_THRESHOLDS_VND.AML_LVR_VND
    ) {
      const triggersEft =
        asOfDate >= CUTOVER_DATES.CIRCULAR_27_2025 &&
        vndAmounts.some(
          (cur) =>
            cur.amountVnd >= FINTECH_AML_THRESHOLDS_VND.AML_DOMESTIC_EFT_VND &&
            !(
              cur.amountVnd === FINTECH_AML_THRESHOLDS_VND.AML_DOMESTIC_EFT_VND &&
              isExclusiveUpperBound(text, cur.index)
            )
        );
      addFinding({
        id: "fintech-aml-400m-lvr",
        vertical: "fintech_aml",
        severity: "high",
        decision: "HOLD",
        code: triggersEft ? "FINTECH_AML_LVR_AND_EFT_TRIGGERED" : "FINTECH_AML_400M_LVR_TRIGGERED",
        statute: triggersEft
          ? "14/2022/QH15 Art. 25; 11/2023/QĐ-TTg; 27/2025/TT-NHNN"
          : "14/2022/QH15 Art. 25; 11/2023/QĐ-TTg",
        title_vi: triggersEft
          ? `Kích hoạt ngưỡng báo cáo AML ≥ 400 triệu & EFT nội địa ≥ 500 triệu VND (${maxLvrVndAmount.matchedText})`
          : `Kích hoạt ngưỡng báo cáo giao dịch giá trị lớn AML ≥ 400 triệu VND (${maxLvrVndAmount.matchedText})`,
        title_en: triggersEft
          ? `AML Large-Value (>=400M VND) & Domestic EFT (>=500M VND) Reporting Triggered (${maxLvrVndAmount.matchedText})`
          : `AML Large-Value Transaction Report (LVR >= 400M VND) Triggered (${maxLvrVndAmount.matchedText})`,
        detail_vi: triggersEft
          ? "Giao dịch từ 400.000.000 VND trở lên phải rà soát báo cáo giá trị lớn (LVR) theo QĐ 11/2023/QĐ-TTg & Luật 14/2022/QH15; chuyển tiền điện tử nội địa ≥ 500.000.000 VND hoặc quốc tế ≥ 1.000 USD phải báo cáo EFT theo TT 27/2025/TT-NHNN."
          : "Giao dịch từ 400.000.000 VND trở lên phải rà soát báo cáo giao dịch có giá trị lớn (LVR) gửi Cục Phòng, chống rửa tiền (NHNN) theo QĐ 11/2023/QĐ-TTg & Điều 25 Luật 14/2022/QH15.",
        detail_en: triggersEft
          ? "Transactions >= 400,000,000 VND trigger mandatory AML Large-Value Reporting (Decision 11/2023/QĐ-TTg & Law 14/2022/QH15); domestic EFT >= 500,000,000 VND or cross-border >= USD 1,000 triggers EFT reporting under Circular 27/2025/TT-NHNN."
          : "Transactions >= 400,000,000 VND trigger mandatory AML Large-Value Transaction Reporting (LVR) to the SBV AML Department under Decision 11/2023/QĐ-TTg & Art. 25 Law 14/2022/QH15.",
        matched_text: maxLvrVndAmount.matchedText,
        recommended_endpoint: "POST /v1/law/risk/lookup",
      });
    }

    // Cross-border USD EFT >= USD 1,000 (Circular 27/2025/TT-NHNN, eff. 2025-11-01)
    if (asOfDate >= CUTOVER_DATES.CIRCULAR_27_2025 && hasAmlTxContext) {
      const usdAmounts = extractUsdAmounts(text);
      const maxUsd = usdAmounts.reduce((best, cur) => {
        if (cur.amountUsd === 1_000 && isExclusiveUpperBound(text, cur.index)) {
          return best;
        }
        return !best || cur.amountUsd > best.amountUsd ? cur : best;
      }, null);
      if (maxUsd && maxUsd.amountUsd >= 1_000) {
        const hasCrossBorderCue = new RegExp(
          `(?:${UNICODE_BOUNDARY_START}(?:qu[oố]c\\s+t[eế]|xuy[eê]n\\s+bi[eê]n\\s+gi[oớ]i|n[uư][oớ]c\\s+ngo[aà]i|cross[- ]?border|overseas|international\\s+(?:wire|transfer|remittance|payment)|foreign\\s+(?:account|bank|beneficiary|remittance)|swift|iban|wire\\s+transfer|remittance|offshore|singapore|hong\\s*kong|united\\s+states|usa|japan|korea|europe|australia)${UNICODE_BOUNDARY_END}|${UNICODE_BOUNDARY_START}u\\.s\\.(?![\\p{L}\\p{M}\\p{N}]))`,
          "iu"
        ).test(text);
        addFinding({
          id: "fintech-aml-cross-border-usd-eft",
          vertical: "fintech_aml",
          severity: hasCrossBorderCue ? "high" : "medium",
          decision: hasCrossBorderCue ? "HOLD" : "WARN",
          code: hasCrossBorderCue
            ? "FINTECH_AML_CROSS_BORDER_EFT_TRIGGERED"
            : "FINTECH_AML_CROSS_BORDER_EFT_VERIFY",
          statute: "14/2022/QH15; 27/2025/TT-NHNN (eff. 2025-11-01)",
          title_vi: hasCrossBorderCue
            ? `Kích hoạt ngưỡng báo cáo chuyển tiền điện tử quốc tế ≥ 1.000 USD (${maxUsd.matchedText})`
            : `Phát hiện giao dịch ≥ 1.000 USD (${maxUsd.matchedText}) — xác minh yếu tố xuyên biên giới`,
          title_en: hasCrossBorderCue
            ? `Cross-Border EFT Reporting Triggered >= USD 1,000 (${maxUsd.matchedText})`
            : `USD Transaction >= USD 1,000 (${maxUsd.matchedText}) — Verify Cross-Border EFT Status`,
          detail_vi: hasCrossBorderCue
            ? "Chuyển tiền điện tử xuyên biên giới từ 1.000 USD trở lên mỗi giao dịch bắt buộc báo cáo Cục Phòng, chống rửa tiền (NHNN) theo Thông tư 27/2025/TT-NHNN (hiệu lực 01/11/2025)."
            : "Nếu khoản thanh toán bằng USD này là chuyển tiền điện tử xuyên biên giới từ 1.000 USD trở lên, tổ chức cung ứng dịch vụ thanh toán phải báo cáo EFT theo Thông tư 27/2025/TT-NHNN.",
          detail_en: hasCrossBorderCue
            ? "Cross-border electronic transfers >= USD 1,000 per transaction trigger mandatory EFT reporting to the SBV AML Department under Circular 27/2025/TT-NHNN (effective 2025-11-01)."
            : "If this USD payment involves a cross-border electronic transfer >= USD 1,000, EFT reporting to the SBV AML Department applies under Circular 27/2025/TT-NHNN.",
          matched_text: maxUsd.matchedText,
          recommended_endpoint: "POST /v1/law/risk/lookup",
        });
      }
    }

    // Suspicious Transaction / Structuring (STR) cues (eff. 2023-03-01; uppercase STR only with AML context)
    if (asOfDate >= CUTOVER_DATES.AML_LAW_14_2022) {
      const strPhraseMatch =
        /(?:chia\s+nh[oỏ]\s+giao\s+d[iị]ch|t[aá]ch\s+nh[oỏ]\s+(?:giao\s+d[iị]ch|l[eệ]nh\s+chuy[eể]n)|giao\s+d[iị]ch\s+[đd][aá]ng\s+ng[oờ]|n[eé]\s+ng[uư][oỡ]ng\s+b[aá]o\s+c[aá]o|smurfing|structuring\s+(?:transfers?|transactions?)|suspicious\s+transaction\s+report)/iu.exec(
          text
        );
      const strAcronymMatch = hasAmlTxContext
        ? /(?<![A-Za-z0-9.])STR(?![A-Za-z0-9.])/.exec(text)
        : null;
      const strMatch = strPhraseMatch ?? strAcronymMatch;
      if (strMatch) {
        addFinding({
          id: "fintech-aml-str-signal",
          vertical: "fintech_aml",
          severity: "critical",
          decision: "HOLD",
          code: "FINTECH_AML_STR_STRUCTURING_SIGNAL",
          statute:
            asOfDate >= CUTOVER_DATES.CIRCULAR_27_2025
              ? "14/2022/QH15 Art. 26–33; 27/2025/TT-NHNN"
              : "14/2022/QH15 Art. 26–33",
          title_vi: "Phát hiện dấu hiệu giao dịch đáng ngờ / chia nhỏ né ngưỡng AML (STR)",
          title_en: "Suspicious Transaction / AML Structuring Signal (STR)",
          detail_vi:
            "Phát hiện dấu hiệu chia nhỏ giao dịch hoặc giao dịch đáng ngờ. Cần tạm dừng xử lý tự động, thẩm định tăng cường (EDD) và xem xét lập báo cáo STR gửi Cục Phòng, chống rửa tiền (NHNN) theo Luật 14/2022/QH15.",
          detail_en:
            "Potential structuring or suspicious transaction signal detected. Pause automated disbursement, run Enhanced Due Diligence (EDD), and evaluate filing an STR with SBV AML Department under Law 14/2022/QH15.",
          matched_text: strMatch[0].trim(),
          recommended_endpoint: "POST /v1/law/risk/lookup",
        });
      }
    }

    // SBV Biometric Check (>10M VND/tx or >20M VND/day — 2345/QĐ-NHNN & 50/2024/TT-NHNN, eff. 2024-07-01)
    if (asOfDate >= CUTOVER_DATES.SBV_BIOMETRIC_2345) {
      const hasElectronicTransferContext =
        vertical === "fintech_aml" || ELECTRONIC_TRANSFER_CONTEXT_RE.test(text);
      const bypassRe =
        /(?:kh[oô]ng\s+(?:c[aầ]n|y[eê]u\s+c[aầ]u|b[aắ]t\s+bu[oộ]c)\s+(?:x[aá]c\s+th[uự]c\s+)?sinh\s+tr[aắ]c\s+h[oọ]c|b[oỏ]\s+qua\s+sinh\s+tr[aắ]c|ch[iỉ]\s+(?:c[aầ]n|d[uù]ng)\s+otp|no\s+biometric|without\s+biometric|skip\s+biometric|otp[- ]only)/giu;
      const exemptSub10mRe =
        /(?:[đd][eế]n|d[uư][oớ]i|kh[oô]ng\s+qu[aá]|t[oố]i\s+[đd]a|<=|≤|under|below|up\s+to|at\s+most)\s*(?:10\s*(?:tri[eệ]u|tr|million|m\b)|10[.,]000[.,]000)/iu;

      const dailyCueAfterRe = /^\s*(?:\/\s*(?:ng[aà]y|day)|m[oỗ]i\s+ng[aà]y|trong\s+ng[aà]y|h[aà]ng\s+ng[aà]y|daily|per\s+day)/iu;
      const dailyCueBeforeRe =
        /(?:daily|per\s+day|trong\s+ng[aà]y|h[aà]ng\s+ng[aà]y|m[oỗ]i\s+ng[aà]y)[^.;\n]{0,28}$/iu;
      const negatedUpperCapBeforeRe =
        /(?:kh[oô]ng\s+(?:v[uư][oợ]t\s+)?qu[aá]|t[oố]i\s+[đd]a|<=|≤|at\s+most|up\s+to|no\s+more\s+than)\s*$/iu;
      const exclusiveLowerBeforeRe =
        /(?:(?<![\p{L}\p{M}\p{N}])(?:tr[eê]n|h[oơ]n|v[uư][oợ]t(?:\s+qu[aá])?|qu[aá]|over|above|more\s+than|greater\s+than|exceeding)\s*|(?<![<>=])>(?!\s*=)\s*)$/iu;
      const exclusiveLowerAfterRe = /^\s*(?:tr[oở]\s+l[eê]n|or\s+more|and\s+above|\+)/iu;

      const exceedsSbvLimit = (sourceText, amt) => {
        const beforeAmt = sourceText.slice(Math.max(0, amt.index - 32), amt.index);
        const afterAmt = sourceText.slice(
          amt.index + amt.matchedText.length,
          amt.index + amt.matchedText.length + 24
        );
        const isDaily = dailyCueAfterRe.test(afterAmt) || dailyCueBeforeRe.test(beforeAmt);
        const limit = isDaily
          ? FINTECH_AML_THRESHOLDS_VND.SBV_BIOMETRIC_DAILY_VND
          : FINTECH_AML_THRESHOLDS_VND.SBV_BIOMETRIC_SINGLE_TX_VND;
        if (amt.amountVnd > limit) {
          return { exceeds: true, isDaily };
        }
        if (amt.amountVnd === limit) {
          const hasLowerBound =
            !negatedUpperCapBeforeRe.test(beforeAmt) &&
            (exclusiveLowerBeforeRe.test(beforeAmt) || exclusiveLowerAfterRe.test(afterAmt));
          return { exceeds: hasLowerBound, isDaily };
        }
        return { exceeds: false, isDaily };
      };

      const bypassSubSplitRe =
        /(?:,(?!\d)|(?<![\p{L}\p{M}\p{N}])(?:c[oò]n|nh[uư]ng|trong\s+khi|whereas|while|but|however)(?![\p{L}\p{M}\p{N}]))/giu;
      const positiveBioReqAfterRe =
        /^[^,.;\n]{0,40}?(?:(?:b[aắ]t\s+bu[oộ]c|ph[aả]i|y[eê]u\s+c[aầ]u)\s+(?:x[aá]c\s+th[uự]c\s+)?sinh\s+tr[aắ]c|(?:must|requires?)\s+(?:strong\s+)?biometric)/iu;

      const bypassProhibBeforeRe =
        /(?:kh[oô]ng\s+[đd][uư][oợ]c(?:\s+ph[eé]p)?|(?:nghi[eê]m\s+)?c[aấ]m|must\s+not|may\s+not|shall\s+not|cannot|can't|never|prohibited\s+from|forbidden\s+to)\s*(?:(?:vi[eệ]c|ph[eé]p|be)\s+)?$/iu;
      const bypassClauseNegatorRe =
        /(?<![\p{L}\p{M}\p{N}])(?:no\s+(?:[\p{L}-]+\s+){0,2}(?:transfer|transaction|payment|customer|user|order|wire|remittance|disbursement|withdrawal)|not\s+(?:allowed|permitted|proceed|execute)|cannot|can't|must\s+not|may\s+not|shall\s+not|never|prohibited|forbidden)(?![\p{L}\p{M}\p{N}])/iu;
      const bypassProhibAfterRe =
        /^\s*(?:(?:is|are|shall\s+be)\s+)?(?:prohibited|forbidden|not\s+(?:allowed|permitted)|b[iị]\s+(?:nghi[eê]m\s+)?c[aấ]m|kh[oô]ng\s+[đd][uư][oợ]c\s+(?:cho\s+)?ph[eé]p)/iu;

      let activeBypassMatch = null;
      let bypassClauseExceedsLimit = false;
      for (const bm of text.matchAll(bypassRe)) {
        const bmIdx = bm.index ?? 0;
        const { clause, start: clauseOffset } = extractClauseBoundsAt(text, bmIdx);
        const relBm = Math.max(0, bmIdx - clauseOffset);
        // Split clause into comma/contrast segments so amounts in a separate positive-requirement sub-clause don't pollute this bypass,
        // while falling back to the nearest preceding amount-bearing sub-clause when a comma precedes the bypass phrase (e.g. "Chuyển khoản 50 triệu, không cần sinh trắc học")
        const segments = [];
        let segStart = 0;
        for (const sm of clause.matchAll(bypassSubSplitRe)) {
          const sIdx = sm.index ?? 0;
          segments.push({ start: segStart, end: sIdx, text: clause.slice(segStart, sIdx) });
          segStart = sIdx + sm[0].length;
        }
        segments.push({ start: segStart, end: clause.length, text: clause.slice(segStart) });

        let bmSegIdx = segments.findIndex((seg) => relBm >= seg.start && relBm <= seg.end);
        if (bmSegIdx < 0) bmSegIdx = segments.length - 1;

        const bmSeg = segments[bmSegIdx];
        const beforeBmInSeg = bmSeg.text.slice(0, Math.max(0, relBm - bmSeg.start));
        const afterBmInSeg = bmSeg.text.slice(Math.max(0, relBm - bmSeg.start + bm[0].length));
        if (
          bypassProhibBeforeRe.test(beforeBmInSeg) ||
          bypassProhibAfterRe.test(afterBmInSeg) ||
          (/without\s+biometric|no\s+biometric|skip\s+biometric|otp[- ]only/iu.test(bm[0]) &&
            bypassClauseNegatorRe.test(beforeBmInSeg))
        ) {
          continue;
        }

        const filterBypassAmounts = (segText) =>
          extractVndAmounts(segText).filter((amt) => {
            const afterAmt = segText.slice(amt.index + amt.matchedText.length);
            return !positiveBioReqAfterRe.test(afterAmt);
          });

        let evalSegText = segments[bmSegIdx].text;
        let clauseAmounts = filterBypassAmounts(evalSegText);
        if (clauseAmounts.length === 0) {
          for (let i = bmSegIdx - 1; i >= 0; i -= 1) {
            const prevText = segments[i].text;
            const prevAmounts = filterBypassAmounts(prevText);
            if (prevAmounts.length > 0 || exemptSub10mRe.test(prevText)) {
              evalSegText = prevText;
              clauseAmounts = prevAmounts;
              break;
            }
          }
        }

        // Classify each amount as daily (<= 20M exempt) vs per-transaction (<= 10M exempt), honoring "trên 10 triệu" / "10 triệu trở lên"
        const clauseExceedsAnyLimit = clauseAmounts.some(
          (amt) => exceedsSbvLimit(evalSegText, amt).exceeds
        );
        if (clauseAmounts.length > 0 && !clauseExceedsAnyLimit) {
          continue;
        }
        if (clauseAmounts.length === 0 && exemptSub10mRe.test(evalSegText)) {
          continue;
        }
        activeBypassMatch = bm;
        if (clauseExceedsAnyLimit) {
          bypassClauseExceedsLimit = true;
          break;
        }
      }

      const bioTx = vndAmounts.reduce((best, cur) => {
        const { exceeds } = exceedsSbvLimit(text, cur);
        if (!exceeds) return best;
        return !best || cur.amountVnd > best.amountVnd ? cur : best;
      }, null);
      if (hasElectronicTransferContext && (bioTx || activeBypassMatch)) {
        const isCriticalBypass = Boolean(activeBypassMatch && bypassClauseExceedsLimit);
        const exceedsDaily =
          Boolean(
            bioTx &&
              (bioTx.amountVnd > FINTECH_AML_THRESHOLDS_VND.SBV_BIOMETRIC_DAILY_VND ||
                (bioTx.amountVnd === FINTECH_AML_THRESHOLDS_VND.SBV_BIOMETRIC_DAILY_VND &&
                  exceedsSbvLimit(text, bioTx).isDaily))
          );
        addFinding({
          id: "fintech-sbv-biometric-gate",
          vertical: "fintech_aml",
          severity: isCriticalBypass ? "critical" : "medium",
          decision: isCriticalBypass ? "HOLD" : "WARN",
          code: isCriticalBypass
            ? "FINTECH_SBV_BIOMETRIC_BYPASS_VIOLATION"
            : "FINTECH_SBV_BIOMETRIC_REQUIRED",
          statute:
            asOfDate >= CUTOVER_DATES.CIRCULAR_50_2024
              ? "2345/QĐ-NHNN; 50/2024/TT-NHNN; 17/2024/TT-NHNN"
              : "2345/QĐ-NHNN; 17/2024/TT-NHNN",
          title_vi: isCriticalBypass
            ? "Vi phạm yêu cầu xác thực sinh trắc học NHNN (>10 triệu/gd hoặc >20 triệu/ngày)"
            : activeBypassMatch
              ? "Chính sách bỏ qua sinh trắc học — cần đối chiếu ngưỡng >10 triệu/gd & >20 triệu/ngày"
              : exceedsDaily
                ? `Cần xác thực sinh trắc học NHNN (>10 triệu/gd & >20 triệu/ngày — ${bioTx.matchedText})`
                : `Cần xác thực sinh trắc học NHNN (>10 triệu/gd — ${bioTx.matchedText})`,
          title_en: isCriticalBypass
            ? "SBV Biometric Authentication Bypass Detected (>10M/tx or >20M/day)"
            : activeBypassMatch
              ? "Biometric bypass clause — verify >10M/tx & >20M/day SBV thresholds"
              : exceedsDaily
                ? `SBV Biometric Verification Required (>10M/tx & >20M/day — ${bioTx.matchedText})`
                : `SBV Biometric Verification Required (>10M/tx — ${bioTx.matchedText})`,
          detail_vi:
            "Theo QĐ 2345/QĐ-NHNN (chuẩn hóa tại TT 50/2024/TT-NHNN) & TT 17/2024/TT-NHNN, giao dịch chuyển tiền điện tử trên 10.000.000 VND/lần hoặc tổng trên 20.000.000 VND/ngày bắt buộc xác thực sinh trắc học khớp CCCD gắn chip / VNeID.",
          detail_en:
            "Under SBV Decision 2345/QĐ-NHNN (codified in Circular 50/2024/TT-NHNN) & Circular 17/2024/TT-NHNN, electronic transfers > 10,000,000 VND per transaction or > 20,000,000 VND cumulative daily require strong biometric matching against chip-ID / VNeID.",
          matched_text: (isCriticalBypass || !bioTx ? activeBypassMatch[0] : bioTx.matchedText).trim(),
          recommended_endpoint: "POST /v1/law/citations/verify",
        });
      }
    }
  }

  if ((shouldScan("fintech_aml") || shouldScan("ecommerce_tax")) && text.length > 0 && asOfDate >= CUTOVER_DATES.VAT_LAW_48_2024) {
    const vatFindingVertical =
      vertical === "ecommerce_tax" ? "ecommerce_tax" : "fintech_aml";
    const legacy20mToken = "(?<![\\d.,])(?:20\\s*(?:tri[eệ]u|million|m\\b)|20[.,]000[.,]000)(?!(?:\\d|[.,]\\d))";
    const thresholdCue = "(?:ng[uư][oỡ]ng|t[uừ]\\s+|tr[eê]n\\s+|>=|≥|threshold|minimum|above|from)";
    const legacy20mVat = new RegExp(
      `(?:(?:h[oó]a\\s+[đd][oơ]n|thu[eế]\\s+gtgt|vat|kh[aấ]u\\s+tr[uừ]\\s+(?:thu[eế]|gtgt))[^.;\\n]{0,65}?${thresholdCue}[^.;\\n]{0,25}?${legacy20mToken}|${thresholdCue}[^.;\\n]{0,20}?${legacy20mToken}[^.;\\n]{0,55}?(?:kh[oô]ng\\s+d[uù]ng\\s+ti[eề]n\\s+m[aặ]t|kh[aấ]u\\s+tr[uừ]\\s+(?:thu[eế]|gtgt)|vat\\s+deduct|cashless\\s+threshold|input\\s+vat))`,
      "iu"
    ).exec(text);
    if (legacy20mVat) {
      addFinding({
        id: "fintech-vat-5m-legacy-20m",
        vertical: vatFindingVertical,
        severity: "high",
        decision: "HOLD",
        code: "VAT_CASHLESS_LEGACY_20M_THRESHOLD",
        statute: "48/2024/QH15; 181/2025/NĐ-CP (eff. 2025-07-01)",
        title_vi: "Ngưỡng chứng từ không dùng tiền mặt VAT đã giảm từ 20 triệu xuống 5 triệu VND",
        title_en: "Outdated 20M VND VAT cashless threshold (reduced to 5M VND from 2025-07-01)",
        detail_vi:
          "Từ 01/07/2025 theo Luật Thuế GTGT 48/2024/QH15 & Nghị định 181/2025/NĐ-CP, hàng hóa dịch vụ mua vào từ 5.000.000 VND trở lên (đã gồm GTGT) phải có chứng từ thanh toán không dùng tiền mặt để được khấu trừ thuế GTGT đầu vào.",
        detail_en:
          "Effective 2025-07-01 under VAT Law 48/2024/QH15 & Decree 181/2025/NĐ-CP, purchases >= 5,000,000 VND (VAT-inclusive) require non-cash payment proof for input VAT deduction (replacing the legacy 20,000,000 VND threshold).",
        matched_text: legacy20mVat[0].trim(),
        recommended_endpoint: "POST /v1/law/risk/invoice-check",
      });
    }

    const vatCashVerbPart = `${UNICODE_BOUNDARY_START}(?:thanh\\s+to[aá]n|[đd][aặ]t\\s+c[oọ]c|nh[aậ]n|[đd][oó]ng|(?<!b[aà]n\\s+)giao|tr[aả]|n[oộ]p|thu)${UNICODE_BOUNDARY_END}`;
    const vatCashStopPart = `(?:ti[eề]n\\s+m[aặ]t|${vatCashVerbPart})`;
    const vatCashGapChar = "(?:[^.;\\n]|\\.(?=\\d))";
    const vatViCashTerminalLead = "(?:b[aằ]ng|(?:ho[aặ]c|hay|v[aà])(?:\\s+b[aằ]ng)?|(?<=\\d|\\s)(?:vnd|vn[đd]|₫|[đd][oồ]ng|[đd]|tri[eệ]u|tr|t[ỷỉ]))";
    const vatEnCashVerbPart = `${UNICODE_BOUNDARY_START}(?:pay|pays|paid|payable|payments?|settle|settled|collect|collected)${UNICODE_BOUNDARY_END}`;
    const vatEnCashTerminalPart = `${UNICODE_BOUNDARY_START}(?:in|by|or|and)\\s+cash${UNICODE_BOUNDARY_END}`;
    const vatEnCashStopPart = `(?:${vatEnCashTerminalPart}|${vatEnCashVerbPart})`;
    const cashPaymentRe = new RegExp(
      `(?:${vatCashVerbPart}(?:\\s+(?:b[aằ]ng\\s+)?ti[eề]n\\s+m[aặ]t|(?:(?!${vatCashStopPart})${vatCashGapChar}){1,60}?${vatViCashTerminalLead}\\s+ti[eề]n\\s+m[aặ]t)|h[oó]a\\s+[đd][oơ]n\\s+ti[eề]n\\s+m[aặ]t|cod\\s+ti[eề]n\\s+m[aặ]t|${vatEnCashVerbPart}(?:\\s+(?:in|by)\\s+cash|(?:(?!${vatEnCashStopPart})${vatCashGapChar}){1,60}?${vatEnCashTerminalPart})|${UNICODE_BOUNDARY_START}(?:cash\\s+invoice|cash\\s+payments?|cod\\s+cash)${UNICODE_BOUNDARY_END})`,
      "giu"
    );
    for (const cashPaymentMatch of text.matchAll(cashPaymentRe)) {
      if (isNegatedCashPhrase(text, cashPaymentMatch.index ?? 0, cashPaymentMatch[0].length)) continue;
      const clause = extractClauseAt(text, cashPaymentMatch.index ?? 0);
      const clauseAmounts = extractVndAmounts(clause);
      const clauseVatCashTx = clauseAmounts.reduce(
        (best, cur) => {
          if (
            cur.amountVnd === FINTECH_AML_THRESHOLDS_VND.VAT_CASHLESS_VND &&
            isExclusiveUpperBound(clause, cur.index)
          ) {
            return best;
          }
          return cur.amountVnd >= FINTECH_AML_THRESHOLDS_VND.VAT_CASHLESS_VND &&
            (!best || cur.amountVnd > best.amountVnd)
            ? cur
            : best;
        },
        null
      );
      if (!clauseVatCashTx) continue;
      addFinding({
        id: "fintech-vat-5m-cash-invoice",
        vertical: vatFindingVertical,
        severity: "high",
        decision: "HOLD",
        code: "VAT_CASHLESS_5M_THRESHOLD_RISK",
        statute: "48/2024/QH15; 181/2025/NĐ-CP",
        title_vi: `Thanh toán tiền mặt ≥ 5 triệu VND (${clauseVatCashTx.matchedText}) — không đủ điều kiện khấu trừ VAT`,
        title_en: `Cash payment >= 5M VND (${clauseVatCashTx.matchedText}) — Input VAT deduction at risk`,
        detail_vi:
          "Khoản chi/hóa đơn từ 5.000.000 VND trở lên thanh toán bằng tiền mặt không đáp ứng điều kiện khấu trừ thuế GTGT đầu vào theo Luật 48/2024/QH15 & NĐ 181/2025/NĐ-CP.",
        detail_en:
          "Cash payments >= 5,000,000 VND fail the mandatory non-cash payment proof rule for input VAT credit under Law 48/2024/QH15 & Decree 181/2025/NĐ-CP.",
        matched_text: `${cashPaymentMatch[0].trim()} (${clauseVatCashTx.matchedText})`,
        recommended_endpoint: "POST /v1/law/risk/invoice-check",
      });
      break;
    }
  }

  // -------------------------------------------------------------------------
  // 3. Healthcare, Cosmetics & Supplements (06/2011/TT-BYT, 15/2018/NĐ-CP, 98/2021/NĐ-CP, 16/2012/QH13)
  // -------------------------------------------------------------------------
  if (shouldScan("healthcare_cosmetics") && text.length > 0) {
    // Mask negated statutory disclaimer first so it never triggers curative-claim false positives
    const maskedForCurative = text.replace(
      NEGATED_SUPPLEMENT_DISCLAIMER_RE,
      (m) => " ".repeat(m.length)
    );

    const hasCosmeticsOrSupplementContext =
      vertical === "healthcare_cosmetics" || COSMETICS_OR_SUPPLEMENT_CONTEXT_RE.test(text);

    if (hasCosmeticsOrSupplementContext) {
      const curativeNegationBeforeRe =
        /(?:kh[oô]ng(?:\s+(?:c[oó]\s+(?:t[aá]c\s+d[uụ]ng|kh[aả]\s+n[aă]ng)|d[uù]ng(?:\s+[đd][eể])?|nh[aằ]m(?:\s+m[uụ]c\s+[đd][ií]ch)?|ph[aả]i(?:\s+l[aà])?|[đd][uư][oợ]c))?|does\s+not|doesn't|do\s+not|don't|cannot|can't|not\s+(?:intended\s+to|meant\s+to|for|a))\s+$/iu;
      for (const pattern of PROHIBITED_CURATIVE_PATTERNS) {
        for (const m of maskedForCurative.matchAll(pattern.regex)) {
          const matchIdx = m.index ?? 0;
          const beforeClaim = maskedForCurative.slice(Math.max(0, matchIdx - 48), matchIdx);
          if (curativeNegationBeforeRe.test(beforeClaim)) {
            continue;
          }
          addFinding({
            id: pattern.id,
            vertical: "healthcare_cosmetics",
            severity: "critical",
            decision: "HOLD",
            code: "HC_PROHIBITED_CURATIVE_CLAIM",
            statute: pattern.statute,
            title_vi: `Phát hiện nội dung quảng cáo/nhãn cấm gây hiểu nhầm như thuốc chữa bệnh ("${m[0].trim()}")`,
            title_en: `Prohibited curative/medical claim on cosmetics or supplements ("${m[0].trim()}")`,
            detail_vi:
              "Nghị định 15/2018/NĐ-CP (Điều 27), Thông tư 06/2011/TT-BYT và Luật Quảng cáo 16/2012/QH13 nghiêm cấm sử dụng từ ngữ chữa bệnh, điều trị, đặc trị, thay thế thuốc hoặc hình ảnh/lời khuyên bác sĩ cho mỹ phẩm và thực phẩm bảo vệ sức khỏe.",
            detail_en:
              "Decree 15/2018/NĐ-CP (Art. 27), Circular 06/2011/TT-BYT, and Advertising Law 16/2012/QH13 prohibit curative/medical claims, drug-equivalence phrasing, or doctor endorsements for cosmetics and health supplements.",
            matched_text: m[0].trim(),
            recommended_endpoint: "POST /v1/law/citations/verify",
          });
          break;
        }
      }
    }

    // Missing mandatory Art. 27 Vietnamese health supplement disclaimer
    const isHealthSupplementText = HEALTH_SUPPLEMENT_CONTEXT_RE.test(text);
    if (isHealthSupplementText && !MANDATORY_DISCLAIMER_PRESENT_RE.test(text)) {
      addFinding({
        id: "hc-missing-art27-disclaimer",
        vertical: "healthcare_cosmetics",
        severity: "high",
        decision: "HOLD",
        code: "HC_MISSING_ART27_SUPPLEMENT_DISCLAIMER",
        statute: "15/2018/NĐ-CP Art. 27(3)",
        title_vi: "Thiếu khuyến cáo bắt buộc Điều 27 NĐ 15/2018/NĐ-CP cho thực phẩm bảo vệ sức khỏe",
        title_en: "Missing mandatory Art. 27 Vietnamese health supplement disclaimer (Decree 15/2018/NĐ-CP)",
        detail_vi: `Nội dung quảng cáo/nhãn thực phẩm bảo vệ sức khỏe bắt buộc ghi rõ: "${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER_VI}".`,
        detail_en: `Health supplement / functional food ads and labels must include the verbatim Vietnamese warning under Art. 27(3) Decree 15/2018/NĐ-CP: "${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER_VI}".`,
        matched_text: "Missing Art. 27 disclaimer",
        recommended_endpoint: "POST /v1/law/citations/verify",
      });
    }

    // Superseded medical device Decree 36/2016/NĐ-CP -> 98/2021/NĐ-CP (eff. 2022-01-01)
    const legacyMedDeviceMatch = /\b(?:36\/2016\/N[ĐD]-CP|169\/2018\/N[ĐD]-CP)\b/i.exec(text);
    if (legacyMedDeviceMatch && asOfDate >= CUTOVER_DATES.DECREE_98_2021) {
      addFinding({
        id: "hc-med-device-decree-superseded",
        vertical: "healthcare_cosmetics",
        severity: "high",
        decision: "HOLD",
        code: "HC_MEDICAL_DEVICE_DECREE_SUPERSEDED",
        statute: "36/2016/NĐ-CP -> 98/2021/NĐ-CP & 07/2023/NĐ-CP",
        title_vi: `Nghị định quản lý trang thiết bị y tế đã hết hiệu lực (${legacyMedDeviceMatch[0]})`,
        title_en: `Superseded medical device decree cited (${legacyMedDeviceMatch[0]})`,
        detail_vi:
          "Nghị định 36/2016/NĐ-CP (sửa đổi bởi 169/2018/NĐ-CP) đã được thay thế bởi Nghị định 98/2021/NĐ-CP (sửa đổi, bổ sung bởi Nghị định 07/2023/NĐ-CP).",
        detail_en:
          "Decree 36/2016/NĐ-CP (as amended by 169/2018/NĐ-CP) was replaced by Decree 98/2021/NĐ-CP (amended by Decree 07/2023/NĐ-CP).",
        matched_text: legacyMedDeviceMatch[0],
        recommended_endpoint: "POST /v1/law/effectiveness",
      });
    }
  }

  // -------------------------------------------------------------------------
  // 4. E-Commerce Platform Tax Vertical (117/2025/NĐ-CP, 70/2025/NĐ-CP, 254/2026/NĐ-CP)
  // -------------------------------------------------------------------------
  let ecommerceTriggered = vertical === "ecommerce_tax";
  if (shouldScan("ecommerce_tax") && text.length > 0) {
    const hasEcommerceContext =
      vertical === "ecommerce_tax" || ECOMMERCE_CONTEXT_RE.test(text);
    if (hasEcommerceContext) {
      ecommerceTriggered = true;
    }

    // Platform refusing / skipping mandatory withholding post-2025-07-01 (Decree 117/2025/NĐ-CP)
    if (hasEcommerceContext && asOfDate >= CUTOVER_DATES.DECREE_117_2025) {
      const noWithholdMatch =
        /(?:(?:s[aà]n(?:\s+(?:tm[đd]t|th[uư][oơ]ng\s+m[aạ]i\s+[đd]i[eệ]n\s+t[uử]))?(?:\s+(?:c[oó]\s+ch[uứ]c\s+n[aă]ng\s+thanh\s+to[aá]n|shopee|tiktok\s+shop|lazada|tiki|sendo))?|shopee|tiktok\s+shop|lazada|tiki|sendo)\s+(?:kh[oô]ng|ch[uư]a)\s+kh[aấ]u\s+tr[uừ]\s+thu[eế]|kh[oô]ng\s+kh[aấ]u\s+tr[uừ]\s+(?:thu[eế]\s+)?thay|ng[uư][oờ]i\s+b[aá]n\s+t[uự]\s+k[eê]\s+khai\s+to[aà]n\s+b[oộ]|platform\s+(?:does\s+not|will\s+not|won't)\s+withhold|no\s+platform\s+withholding|skip\s+withholding)/iu.exec(
          text
        );
      if (noWithholdMatch) {
        addFinding({
          id: "ecom-117-no-withholding",
          vertical: "ecommerce_tax",
          severity: "critical",
          decision: "HOLD",
          code: "ECOM_DECREE_117_WITHHOLDING_OMITTED",
          statute: "117/2025/NĐ-CP Art. 4–5 (eff. 2025-07-01)",
          title_vi: "Sàn TMĐT có chức năng thanh toán không khấu trừ thuế thay HKD/cá nhân (NĐ 117/2025/NĐ-CP)",
          title_en: "Payment-enabled e-commerce platform omitting Decree 117/2025/NĐ-CP withholding",
          detail_vi:
            "Từ 01/07/2025 theo Nghị định 117/2025/NĐ-CP, tổ chức quản lý sàn TMĐT có chức năng thanh toán phải khấu trừ, nộp thuế GTGT + TNCN thay cho hộ, cá nhân kinh doanh: Hàng hóa (GTGT 1% + TNCN 0,5% cư trú / 1% không cư trú), Dịch vụ (5% + 2%/5%), Vận tải/dịch vụ gắn với hàng hóa (3% + 1,5%/2%).",
          detail_en:
            "Effective 2025-07-01 under Decree 117/2025/NĐ-CP, payment-enabled e-commerce platforms must withhold VAT + PIT for household/individual sellers: goods (1% VAT + 0.5%/1% PIT), services (5% VAT + 2%/5% PIT), transport/attached services (3% VAT + 1.5%/2% PIT).",
          matched_text: noWithholdMatch[0].trim(),
          recommended_endpoint: "POST /v1/law/compliance/obligations",
        });
      }
    }

    // Legacy e-invoice decrees (51/2010/NĐ-CP, 119/2018/NĐ-CP) & unamended 123/2020/NĐ-CP vs 70/2025 & 254/2026
    const legacyEinvoiceMatch = /\b(?:51\/2010\/N[ĐD]-CP|119\/2018\/N[ĐD]-CP)\b/i.exec(text);
    if (legacyEinvoiceMatch && asOfDate >= CUTOVER_DATES.DECREE_123_2020_FULL) {
      addFinding({
        id: "ecom-legacy-einvoice-decree",
        vertical: "ecommerce_tax",
        severity: "high",
        decision: "HOLD",
        code: "ECOM_LEGACY_EINVOICE_DECREE",
        statute: `${legacyEinvoiceMatch[0]} -> 123/2020/NĐ-CP, 70/2025/NĐ-CP, 254/2026/NĐ-CP`,
        title_vi: `Nghị định hóa đơn điện tử đã hết hiệu lực (${legacyEinvoiceMatch[0]})`,
        title_en: `Superseded e-invoice decree cited (${legacyEinvoiceMatch[0]})`,
        detail_vi:
          "Văn bản hóa đơn điện tử cũ đã hết hiệu lực; cần cập nhật theo Nghị định 123/2020/NĐ-CP được sửa đổi bởi Nghị định 70/2025/NĐ-CP (từ 01/06/2025) và Nghị định 254/2026/NĐ-CP (từ 01/07/2026).",
        detail_en:
          "Legacy e-invoice decree expired; update references to Decree 123/2020/NĐ-CP as amended by Decree 70/2025/NĐ-CP (eff. 2025-06-01) and Decree 254/2026/NĐ-CP (eff. 2026-07-01).",
        matched_text: legacyEinvoiceMatch[0],
        recommended_endpoint: "POST /v1/law/effectiveness",
      });
    }

    const decree123Match = /\b123\/2020\/N[ĐD]-CP\b/i.exec(text);
    const mentions70 = /\b70\/2025(?:\/N[ĐD]-CP)?\b/i.test(text);
    const mentions254 = /\b254\/2026(?:\/N[ĐD]-CP)?\b/i.test(text);
    const hasRequiredAmendments =
      asOfDate >= CUTOVER_DATES.DECREE_254_2026
        ? mentions254
        : mentions70 || mentions254;
    if (
      decree123Match &&
      !hasRequiredAmendments &&
      asOfDate >= CUTOVER_DATES.DECREE_70_2025
    ) {
      const targetAmendment =
        asOfDate >= CUTOVER_DATES.DECREE_254_2026
          ? "70/2025/NĐ-CP & 254/2026/NĐ-CP"
          : "70/2025/NĐ-CP";
      addFinding({
        id: "ecom-decree-123-amendment-drift",
        vertical: "ecommerce_tax",
        severity: "medium",
        decision: "WARN",
        code: "ECOM_EINVOICE_AMENDMENT_UPDATE",
        statute: `123/2020/NĐ-CP amended by ${targetAmendment}`,
        title_vi: `Nghị định 123/2020/NĐ-CP cần cập nhật sửa đổi (${targetAmendment})`,
        title_en: `Decree 123/2020/NĐ-CP amended — verify ${targetAmendment} updates`,
        detail_vi: `Nghị định 123/2020/NĐ-CP đã được sửa đổi, bổ sung bởi ${targetAmendment} (hóa đơn điện tử từ máy tính tiền, sàn TMĐT ủy nhiệm lập hóa đơn).`,
        detail_en: `Decree 123/2020/NĐ-CP was amended by ${targetAmendment} (POS e-invoices, e-commerce platform invoice delegation).`,
        matched_text: decree123Match[0],
        recommended_endpoint: "POST /v1/law/effectiveness",
      });
    }

    // Superseded Consumer Protection Law 59/2010/QH12 -> 19/2023/QH15 (do not match 59/2010/NĐ-CP)
    const consumerLegacyMatch = buildTestBoundaryRegex("59\\/2010(?:\\/qh12)?(?!\\/)").exec(text);
    if (consumerLegacyMatch && asOfDate >= CUTOVER_DATES.CONSUMER_LAW_19_2023) {
      addFinding({
        id: "ecom-consumer-law-59-2010",
        vertical: "ecommerce_tax",
        severity: "high",
        decision: "HOLD",
        code: "ECOM_CONSUMER_LAW_59_2010_SUPERSEDED",
        statute: "59/2010/QH12 -> 19/2023/QH15 (eff. 2024-07-01)",
        title_vi: "Luật Bảo vệ quyền lợi người tiêu dùng 2010 (59/2010/QH12) đã hết hiệu lực",
        title_en: "Superseded Consumer Protection Law 59/2010/QH12",
        detail_vi:
          "Luật 59/2010/QH12 đã được thay thế bởi Luật Bảo vệ quyền lợi người tiêu dùng 19/2023/QH15 từ 01/07/2024.",
        detail_en:
          "Law 59/2010/QH12 was replaced by Consumer Protection Law 19/2023/QH15 effective 2024-07-01.",
        matched_text: consumerLegacyMatch[0],
        recommended_endpoint: "POST /v1/law/effectiveness",
      });
    }
  }

  // Compute aggregate fail-closed decision
  let holdCount = 0;
  let warnCount = 0;
  const byVertical = {
    tthc_hs_545: 0,
    real_estate: 0,
    fintech_aml: 0,
    healthcare_cosmetics: 0,
    ecommerce_tax: 0,
  };
  for (const f of findings) {
    if (f.decision === "HOLD") holdCount += 1;
    else warnCount += 1;
    if (f.vertical in byVertical) {
      byVertical[f.vertical] += 1;
    }
  }
  const decision =
    holdCount > 0 ? "HOLD" : warnCount > 0 || truncated ? "WARN" : "ALLOW";

  return {
    decision,
    vertical,
    as_of_date: asOfDate,
    truncated,
    summary: {
      total_findings: findings.length,
      hold_count: holdCount,
      warn_count: warnCount,
      by_vertical: byVertical,
    },
    findings,
    detected_tthc_codes: detected545.tthc,
    detected_hs_codes: detected545.hs,
    detected_fta_regimes: detected545.regimes,
    vbhn_detected: vbhnDetected,
    ...(ecommerceTriggered ? { ecommerce_rate_schedule: DECREE_117_RATES } : {}),
    disclaimer: VERTICAL_COMPLIANCE_DISCLAIMERS,
  };
}
