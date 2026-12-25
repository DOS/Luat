/**
 * Zero-dependency Vietnam Customs, Logistics HS & 21-FTA C/O Batch Compliance Checker Engine
 * (`VnCustomsCoChecker`) calling DOS Legal Core canonical REST APIs (`https://api.dos.ai/v1/law`):
 *
 *   - GET  /v1/law/hs-codes
 *   - GET  /v1/law/hs-codes/{code}
 *   - POST /v1/law/hs-codes/calculate
 *   - GET  /v1/law/procedures/{codeOrSlug}
 *   - POST /v1/law/citations/verify
 *
 * Enforces:
 * - Fail-closed `HOLD` / `WARN` / `ALLOW` batch & line-level compliance gates
 * - MFN vs 21 canonical Vietnam tariff regimes (16 preferential FTAs + MFN/NORMAL/EXPORT/VAT/SCT)
 * - Strict C/O form vs claimed FTA & origin-country eligibility validation
 * - Deterministic cascading CIF -> Import Duty -> SCT -> VAT landed-cost & savings delta math
 *   (annotated with VAT Law `48/2024/QH15` effective `2025-07-01`)
 * - Canonical DVCQG TTHC legal-basis drift detection (`2.002043` Enterprise Establishment `#545`,
 *   `1.001193` Birth Registration, `1.004602` International Travel Licensing) & VBHN warnings
 *
 * @license Apache-2.0
 */

import { parseShipmentFeed } from "./parser.mjs";
import {
  BILINGUAL_DISCLAIMER,
  DECREE_168_2025_EFFECTIVE_DATE,
  DEFAULT_API_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  HS_TARIFF_REGIMES,
  LAW_48_2024_EFFECTIVE_DATE,
  MAX_CIF_VALUE,
  MIN_FX_RATE_VND,
  MAX_FX_RATE_VND,
  PACKAGE_VERSION,
  PREFERENTIAL_FTA_REGIMES,
  PROCEDURE_DRIFT_SEVERITIES,
  PROCEDURE_DRIFT_SEVERITY_LABELS,
  fetchJsonStrict,
  formatHsCode,
  formatVietnamIsoDate,
  isImportDutyRegime,
  isPreferentialFtaRegime,
  normalizeCountryCode,
  normalizeHsCode,
  normalizeHsRegime,
  normalizeIsoDate,
  sanitizeDvcqgSourceUrl,
  sanitizeOfficialLegalUrl,
  validateApiBaseUrl,
  validateProcedureCodeOrSlug,
} from "./security.mjs";

export * from "./security.mjs";
export * from "./parser.mjs";

const SCT_LIABLE_HEADINGS = Object.freeze(
  new Set([
    "2203", "2204", "2205", "2206", "2207", "2208",
    "2402", "2403",
    "2710",
    "8415",
    "8702", "8703", "8704", "8711",
    "8802", "8903",
    "9504",
  ]),
);

const DECISION_RANK = Object.freeze({
  ALLOW: 0,
  WARN: 1,
  HOLD: 2,
});

const PROCEDURE_DRIFT_SEVERITY_SET = new Set(PROCEDURE_DRIFT_SEVERITIES);
const VBHN_DOC_TYPES = new Set(["vbhn", "van_ban_hop_nhat", "consolidated"]);
const VBHN_NUMBER_RE = /\bVBHN\b/i;

function raiseDecision(current, next) {
  return DECISION_RANK[next] > DECISION_RANK[current] ? next : current;
}

// ---------------------------------------------------------------------------
// 21-Regime FTA, Origin-Country & C/O Form Validation Matrix
// ---------------------------------------------------------------------------

const ASEAN_COUNTRIES = ["BN", "KH", "ID", "LA", "MY", "MM", "PH", "SG", "TH", "VN", "ASEAN"];
const EU_COUNTRIES = [
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE",
  "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "EU",
];

function makePartnerSet(codes) {
  return Object.freeze(new Set(codes));
}

export const FTA_CO_RULES = Object.freeze({
  ATIGA: Object.freeze({
    regime: "ATIGA",
    name_en: "ASEAN Trade in Goods Agreement",
    name_vi: "Hiệp định Thương mại Hàng hóa ASEAN",
    canonical_co_form: "Form D",
    accepted_co_patterns: [
      /^FORM\s*D$/i,
      /^E-?FORM\s*D$/i,
      /^CO\s*FORM\s*D$/i,
      /^D$/i,
      /^ATIGA(\s+SELF[- ]?CERT(IFICATION)?)?$/i,
      /^AWSC(\s+ORIGIN\s+DECLARATION)?$/i,
    ],
    partner_countries: makePartnerSet(ASEAN_COUNTRIES),
    decree_number: "126/2022/NĐ-CP",
    decree_uri: "vn/nd/2022/126-nd-cp",
  }),
  ACFTA: Object.freeze({
    regime: "ACFTA",
    name_en: "ASEAN-China Free Trade Area",
    name_vi: "Khu vực Mậu dịch Tự do ASEAN - Trung Quốc",
    canonical_co_form: "Form E",
    accepted_co_patterns: [/^FORM\s*E$/i, /^E-?FORM\s*E$/i, /^CO\s*FORM\s*E$/i, /^E$/i, /^ACFTA$/i],
    partner_countries: makePartnerSet(["CN", ...ASEAN_COUNTRIES]),
    decree_number: "118/2022/NĐ-CP",
    decree_uri: "vn/nd/2022/118-nd-cp",
  }),
  AKFTA: Object.freeze({
    regime: "AKFTA",
    name_en: "ASEAN-Korea Free Trade Area",
    name_vi: "Khu vực Mậu dịch Tự do ASEAN - Hàn Quốc",
    canonical_co_form: "Form AK",
    accepted_co_patterns: [/^FORM\s*AK$/i, /^CO\s*FORM\s*AK$/i, /^AK$/i, /^AKFTA$/i],
    partner_countries: makePartnerSet(["KR", ...ASEAN_COUNTRIES]),
    decree_number: "119/2022/NĐ-CP",
    decree_uri: "vn/nd/2022/119-nd-cp",
  }),
  VKFTA: Object.freeze({
    regime: "VKFTA",
    name_en: "Vietnam-Korea Free Trade Agreement",
    name_vi: "Hiệp định Thương mại Tự do Việt Nam - Hàn Quốc",
    canonical_co_form: "Form VK",
    accepted_co_patterns: [/^FORM\s*(?:VK|KV)$/i, /^CO\s*FORM\s*(?:VK|KV)$/i, /^VK$/i, /^KV$/i, /^VKFTA$/i],
    partner_countries: makePartnerSet(["KR"]),
    decree_number: null,
    decree_uri: null,
  }),
  AJCEP: Object.freeze({
    regime: "AJCEP",
    name_en: "ASEAN-Japan Comprehensive Economic Partnership",
    name_vi: "Hiệp định Đối tác Kinh tế Toàn diện ASEAN - Nhật Bản",
    canonical_co_form: "Form AJ",
    accepted_co_patterns: [/^FORM\s*AJ$/i, /^CO\s*FORM\s*AJ$/i, /^AJ$/i, /^AJCEP$/i],
    partner_countries: makePartnerSet(["JP", ...ASEAN_COUNTRIES]),
    decree_number: null,
    decree_uri: null,
  }),
  VJEPA: Object.freeze({
    regime: "VJEPA",
    name_en: "Vietnam-Japan Economic Partnership Agreement",
    name_vi: "Hiệp định Đối tác Kinh tế Việt Nam - Nhật Bản",
    canonical_co_form: "Form VJ",
    accepted_co_patterns: [/^FORM\s*(?:VJ|JV)$/i, /^CO\s*FORM\s*(?:VJ|JV)$/i, /^VJ$/i, /^JV$/i, /^VJEPA$/i],
    partner_countries: makePartnerSet(["JP"]),
    decree_number: null,
    decree_uri: null,
  }),
  AANZFTA: Object.freeze({
    regime: "AANZFTA",
    name_en: "ASEAN-Australia-New Zealand Free Trade Area",
    name_vi: "Khu vực Mậu dịch Tự do ASEAN - Úc - New Zealand",
    canonical_co_form: "Form AANZ",
    accepted_co_patterns: [/^FORM\s*AANZ$/i, /^CO\s*FORM\s*AANZ$/i, /^AANZ$/i, /^AANZFTA$/i],
    partner_countries: makePartnerSet(["AU", "NZ", ...ASEAN_COUNTRIES]),
    decree_number: null,
    decree_uri: null,
  }),
  AIFTA: Object.freeze({
    regime: "AIFTA",
    name_en: "ASEAN-India Free Trade Area",
    name_vi: "Khu vực Mậu dịch Tự do ASEAN - Ấn Độ",
    canonical_co_form: "Form AI",
    accepted_co_patterns: [/^FORM\s*AI$/i, /^CO\s*FORM\s*AI$/i, /^AI$/i, /^AIFTA$/i],
    partner_countries: makePartnerSet(["IN", ...ASEAN_COUNTRIES]),
    decree_number: null,
    decree_uri: null,
  }),
  VCFTA: Object.freeze({
    regime: "VCFTA",
    name_en: "Vietnam-Chile Free Trade Agreement",
    name_vi: "Hiệp định Thương mại Tự do Việt Nam - Chi-lê",
    canonical_co_form: "Form VC",
    accepted_co_patterns: [/^FORM\s*VC$/i, /^CO\s*FORM\s*VC$/i, /^VC$/i, /^VCFTA$/i],
    partner_countries: makePartnerSet(["CL"]),
    decree_number: null,
    decree_uri: null,
  }),
  VN_EAEU: Object.freeze({
    regime: "VN_EAEU",
    name_en: "Vietnam-Eurasian Economic Union Free Trade Agreement",
    name_vi: "Hiệp định Thương mại Tự do Việt Nam - Liên minh Kinh tế Á-Âu",
    canonical_co_form: "Form EAV",
    accepted_co_patterns: [/^FORM\s*EAV$/i, /^CO\s*FORM\s*EAV$/i, /^EAV$/i, /^VN[-_ ]?EAEU$/i],
    partner_countries: makePartnerSet(["RU", "BY", "KZ", "AM", "KG"]),
    decree_number: null,
    decree_uri: null,
  }),
  CPTPP: Object.freeze({
    regime: "CPTPP",
    name_en: "Comprehensive and Progressive Agreement for Trans-Pacific Partnership",
    name_vi: "Hiệp định Đối tác Toàn diện và Tiến bộ xuyên Thái Bình Dương",
    canonical_co_form: "CPTPP C/O / Self-Cert",
    accepted_co_patterns: [
      /^FORM\s*CPTPP$/i,
      /^CPTPP(?:\s+(?:C\/O|CO|SELF[- ]?CERT(?:IFICATION)?|ORIGIN\s+CERT(?:IFICATION)?))?(?:\s*\/\s*(?:C\/O|CO|SELF[- ]?CERT(?:IFICATION)?))?$/i,
    ],
    partner_countries: makePartnerSet([
      "AU", "BN", "CA", "CL", "JP", "MY", "MX", "NZ", "PE", "SG", "GB", "VN",
    ]),
    decree_number: "115/2022/NĐ-CP",
    decree_uri: "vn/nd/2022/115-nd-cp",
  }),
  EVFTA: Object.freeze({
    regime: "EVFTA",
    name_en: "EU-Vietnam Free Trade Agreement",
    name_vi: "Hiệp định Thương mại Tự do Liên minh châu Âu - Việt Nam",
    canonical_co_form: "EUR.1 / REX",
    accepted_co_patterns: [
      /^EUR\.?\s*1$/i,
      /^FORM\s*EUR\.?\s*1$/i,
      /^REX$/i,
      /^REX\s*(?:SELF[- ]?CERT(?:IFICATION)?|DECLARATION)?$/i,
      /^EUR\.?\s*1\s*\/\s*REX$/i,
      /^EVFTA\s*(?:SELF[- ]?CERT(?:IFICATION)?|INVOICE\s+DECLARATION|ORIGIN\s+DECLARATION)$/i,
    ],
    partner_countries: makePartnerSet(EU_COUNTRIES),
    decree_number: "116/2022/NĐ-CP",
    decree_uri: "vn/nd/2022/116-nd-cp",
  }),
  UKVFTA: Object.freeze({
    regime: "UKVFTA",
    name_en: "UK-Vietnam Free Trade Agreement",
    name_vi: "Hiệp định Thương mại Tự do Vương quốc Anh - Việt Nam",
    canonical_co_form: "EUR.1 UK / UK Origin Declaration",
    accepted_co_patterns: [
      /^EUR\.?\s*1\s*UK(?:\s*\/\s*UK\s*ORIGIN\s+DECLARATION)?$/i,
      /^UK\s*(?:ORIGIN\s+DECLARATION|SELF[- ]?CERT(?:IFICATION)?)$/i,
      /^UKVFTA(\s+(?:C\/O|CO|SELF[- ]?CERT|ORIGIN\s+DECLARATION))?$/i,
      /^EUR\.?\s*1$/i,
    ],
    partner_countries: makePartnerSet(["GB"]),
    decree_number: "117/2022/NĐ-CP",
    decree_uri: "vn/nd/2022/117-nd-cp",
  }),
  RCEP: Object.freeze({
    regime: "RCEP",
    name_en: "Regional Comprehensive Economic Partnership",
    name_vi: "Hiệp định Đối tác Kinh tế Toàn diện Khu vực",
    canonical_co_form: "Form RCEP",
    accepted_co_patterns: [
      /^FORM\s*RCEP$/i,
      /^RCEP(\s+(?:C\/O|CO|DO|DECLARATION\s+OF\s+ORIGIN|SELF[- ]?CERT(?:IFICATION)?))?$/i,
    ],
    partner_countries: makePartnerSet(["AU", "CN", "JP", "KR", "NZ", ...ASEAN_COUNTRIES]),
    decree_number: "129/2022/NĐ-CP",
    decree_uri: "vn/nd/2022/129-nd-cp",
  }),
  AHKFTA: Object.freeze({
    regime: "AHKFTA",
    name_en: "ASEAN-Hong Kong, China Free Trade Agreement",
    name_vi: "Hiệp định Thương mại Tự do ASEAN - Hồng Kông (Trung Quốc)",
    canonical_co_form: "Form AHK",
    accepted_co_patterns: [/^FORM\s*AHK$/i, /^CO\s*FORM\s*AHK$/i, /^AHK$/i, /^AHKFTA$/i],
    partner_countries: makePartnerSet(["HK", ...ASEAN_COUNTRIES]),
    decree_number: "128/2022/NĐ-CP",
    decree_uri: "vn/nd/2022/128-nd-cp",
  }),
  VIFTA: Object.freeze({
    regime: "VIFTA",
    name_en: "Vietnam-Israel Free Trade Agreement",
    name_vi: "Hiệp định Thương mại Tự do Việt Nam - Israel",
    canonical_co_form: "Form VI / VIFTA Declaration",
    accepted_co_patterns: [
      /^FORM\s*VI(?:\s*\/\s*VIFTA(?:\s+INVOICE)?\s+DECLARATION)?$/i,
      /^CO\s*FORM\s*VI$/i,
      /^VIFTA(?:\s+(?:C\/O|CO|(?:INVOICE\s+)?DECLARATION|SELF[- ]?CERT))?$/i,
    ],
    partner_countries: makePartnerSet(["IL"]),
    decree_number: "131/2024/NĐ-CP",
    decree_uri: "vn/nd/2024/131-nd-cp",
  }),
});

/**
 * Validate C/O form and origin country eligibility against a claimed tariff regime.
 */
export function validateCoEligibility({ ftaClaimed, coForm, coNumber, originCountry }) {
  const regime = normalizeHsRegime(ftaClaimed);
  if (!regime || !isImportDutyRegime(regime)) {
    return {
      ok: false,
      gate_decision: "HOLD",
      code: "UNSUPPORTED_FTA_REGIME",
      expected_co_form: null,
      reason_en: `Unsupported import duty/FTA regime "${String(ftaClaimed ?? "")}". Expected MFN, NORMAL, or one of the 16 Vietnam FTA regimes.`,
      reason_vi: `Biểu thuế nhập khẩu / FTA "${String(ftaClaimed ?? "")}" không hợp lệ. Vui lòng dùng MFN, NORMAL hoặc một trong 16 biểu thuế FTA của Việt Nam.`,
    };
  }

  if (!isPreferentialFtaRegime(regime)) {
    return {
      ok: true,
      gate_decision: "ALLOW",
      code: "NON_PREFERENTIAL_NO_CO_REQUIRED",
      expected_co_form: null,
      reason_en: `${regime} does not require a preferential FTA Certificate of Origin (C/O).`,
      reason_vi: `Biểu thuế ${regime} không yêu cầu C/O ưu đãi FTA.`,
    };
  }

  const rule = FTA_CO_RULES[regime];
  const normalizedCountry = originCountry ? normalizeCountryCode(originCountry) : null;
  if (!normalizedCountry) {
    return {
      ok: false,
      gate_decision: "HOLD",
      code: "MISSING_ORIGIN_COUNTRY",
      expected_co_form: rule.canonical_co_form,
      reason_en: `HOLD — Preferential FTA ${regime} requires a valid ISO origin_country to verify partner eligibility.`,
      reason_vi: `TẠM DỪNG (HOLD) — Khai báo biểu thuế ưu đãi ${regime} bắt buộc có mã nước xuất xứ (origin_country) hợp lệ để kiểm tra điều kiện thành viên.`,
    };
  }
  if (!rule.partner_countries.has(normalizedCountry)) {
    return {
      ok: false,
      gate_decision: "HOLD",
      code: "ORIGIN_COUNTRY_INELIGIBLE_FOR_FTA",
      expected_co_form: rule.canonical_co_form,
      reason_en: `HOLD — Origin country "${normalizedCountry}" is not an eligible partner under ${regime} (${rule.name_en}). Switch to an eligible FTA or MFN.`,
      reason_vi: `TẠM DỪNG (HOLD) — Nước xuất xứ "${normalizedCountry}" không thuộc nhóm nước thành viên áp dụng ${regime} (${rule.name_vi}). Cần chuyển sang FTA phù hợp hoặc MFN.`,
    };
  }

  const cleanedForm = typeof coForm === "string" ? coForm.trim() : "";
  if (!cleanedForm) {
    return {
      ok: false,
      gate_decision: "HOLD",
      code: "MISSING_CO_FORM",
      expected_co_form: rule.canonical_co_form,
      reason_en: `HOLD — Preferential FTA ${regime} claimed without a Certificate of Origin form (expected ${rule.canonical_co_form}).`,
      reason_vi: `TẠM DỪNG (HOLD) — Khai báo thuế suất ưu đãi đặc biệt ${regime} nhưng thiếu mẫu C/O (yêu cầu ${rule.canonical_co_form}).`,
    };
  }

  const matched = rule.accepted_co_patterns.some((pattern) => pattern.test(cleanedForm));
  if (!matched) {
    return {
      ok: false,
      gate_decision: "HOLD",
      code: "CO_FORM_MISMATCH",
      expected_co_form: rule.canonical_co_form,
      reason_en: `HOLD — C/O form "${cleanedForm}" does not match claimed FTA ${regime} (expected ${rule.canonical_co_form}).`,
      reason_vi: `TẠM DỪNG (HOLD) — Mẫu C/O "${cleanedForm}" không khớp với hiệp định ${regime} đã khai báo (yêu cầu ${rule.canonical_co_form}).`,
    };
  }

  const cleanedNumber = typeof coNumber === "string" ? coNumber.trim() : "";
  if (!cleanedNumber) {
    return {
      ok: true,
      gate_decision: "WARN",
      code: "MISSING_CO_NUMBER",
      expected_co_form: rule.canonical_co_form,
      reason_en: `WARN — C/O form "${cleanedForm}" matches ${regime}, but co_number is blank. Confirm original C/O reference or REX/self-certification number before VNACCS transmission.`,
      reason_vi: `CẢNH BÁO (WARN) — Mẫu C/O "${cleanedForm}" khớp ${regime} nhưng thiếu số C/O (co_number). Cần bổ sung số C/O hoặc mã REX/tự chứng nhận trước khi truyền tờ khai VNACCS.`,
    };
  }

  return {
    ok: true,
    gate_decision: "ALLOW",
    code: "CO_FORM_VERIFIED",
    expected_co_form: rule.canonical_co_form,
    reason_en: `C/O "${cleanedForm}" (${cleanedNumber}) matches ${regime} (${rule.canonical_co_form}).`,
    reason_vi: `Mẫu C/O "${cleanedForm}" (số ${cleanedNumber}) phù hợp với biểu thuế ưu đãi ${regime} (${rule.canonical_co_form}).`,
  };
}

/**
 * Resolve the operative Vietnam VAT statutory regime for a declaration date (`YYYY-MM-DD`).
 */
export function resolveVatStatutoryRegime(declarationDate) {
  const date = normalizeIsoDate(declarationDate);
  if (!date) {
    return {
      declaration_date: null,
      vat_law: null,
      implementing_decree: null,
      is_law_48_2024: false,
      label_en: "Invalid declaration date",
      label_vi: "Ngày tờ khai không hợp lệ",
    };
  }
  if (date >= LAW_48_2024_EFFECTIVE_DATE) {
    return {
      declaration_date: date,
      vat_law: "48/2024/QH15",
      implementing_decree: "181/2025/NĐ-CP",
      is_law_48_2024: true,
      label_en: "VAT Law 48/2024/QH15 & Decree 181/2025/NĐ-CP (effective 2025-07-01)",
      label_vi: "Luật Thuế GTGT 48/2024/QH15 & Nghị định 181/2025/NĐ-CP (hiệu lực từ 01/07/2025)",
    };
  }
  return {
    declaration_date: date,
    vat_law: "13/2008/QH12",
    implementing_decree: "209/2013/NĐ-CP",
    is_law_48_2024: false,
    label_en: "Prior VAT Law 13/2008/QH12 (pre-2025-07-01)",
    label_vi: "Luật Thuế GTGT 13/2008/QH12 (trước thời điểm 01/07/2025)",
  };
}

/**
 * Detect whether a cited document is a non-operative VBHN (Văn bản hợp nhất) editorial text.
 */
export function detectVbhnCitation(docNumber, docUri = "", docType = "") {
  const numStr = String(docNumber ?? "").trim();
  const uriStr = String(docUri ?? "").trim().toLowerCase();
  const typeStr = String(docType ?? "").trim().toLowerCase();
  const isVbhn =
    VBHN_DOC_TYPES.has(typeStr) ||
    uriStr.startsWith("vn/vbhn/") ||
    VBHN_NUMBER_RE.test(numStr);

  if (!isVbhn) {
    return { is_vbhn: false, is_reference_only: false, warning_en: null, warning_vi: null };
  }
  return {
    is_vbhn: true,
    is_reference_only: true,
    warning_en: `VBHN (${numStr || docUri}) is a non-operative editorial consolidated text. Always cite the operative underlying Law/Decree and amending acts.`,
    warning_vi: `VBHN (${numStr || docUri}) là Văn bản hợp nhất chỉ mang tính tham khảo biên tập, không có hiệu lực thay thế văn bản gốc. Luôn viện dẫn Luật/Nghị định gốc đang có hiệu lực.`,
  };
}

/**
 * Extract structured legal-basis drift alerts from a DVCQG `ProcedureDetail` payload.
 */
export function extractProcedureDriftAlerts(detail) {
  const legalBases = Array.isArray(detail?.legal_bases) ? detail.legal_bases : [];
  const alerts = [];
  for (const basis of legalBases) {
    if (!basis || typeof basis !== "object") continue;
    const rawSeverity =
      typeof basis.drift_severity === "string" ? basis.drift_severity.trim() : null;
    const severity =
      rawSeverity && PROCEDURE_DRIFT_SEVERITY_SET.has(rawSeverity) ? rawSeverity : null;
    if (basis.drift_alert !== true && severity === null) {
      continue;
    }
    alerts.push({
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

// ---------------------------------------------------------------------------
// Deterministic Offline Fixtures (HS Codes, DVCQG TTHC, Statutory Citations)
// ---------------------------------------------------------------------------

function makeRate(hsCode, regime, ratePct, coForm, sourceDocUri, sourceUrl, notes, validFrom = "2022-12-30", validTo = "2027-12-31") {
  return {
    id: `00000000-0000-4000-8000-${hsCode.padEnd(8, "0")}${String(HS_TARIFF_REGIMES.indexOf(regime) + 1).padStart(4, "0")}`,
    hs_code: hsCode,
    regime,
    rate_pct: ratePct,
    rate_text: `${ratePct}%`,
    in_quota_rate_pct: null,
    out_quota_rate_pct: null,
    co_form: coForm,
    source_doc_uri: sourceDocUri,
    source_url: sourceUrl,
    notes,
    effective_year: Number(validFrom.slice(0, 4)),
    valid_range: [validFrom, validTo],
    updated_at: "2026-07-01T00:00:00Z",
  };
}

const VBPL_26_2023 = "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160852";
const VBPL_48_2024 = null;
const VBPL_SCT = "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=12811";
const VBPL_FTA = null;

export const OFFLINE_HS_CODES = Object.freeze({
  "85171300": Object.freeze({
    code: "85171300",
    code_formatted: "8517.13.00",
    parent_code: "851713",
    level: 8,
    chapter: "85",
    description_vi: "Điện thoại thông minh (Smartphones)",
    description_en: "Smartphones",
    unit_vi: "chiếc",
    unit_en: "piece",
    source_doc_uri: "vn/nd/2023/26-nd-cp",
    source_url: VBPL_26_2023,
    valid_range: ["2023-07-15", null],
    updated_at: "2026-07-01T00:00:00Z",
    breadcrumb: [
      { code: "85", code_formatted: "85", level: 2, description_vi: "Máy điện và thiết bị điện", description_en: "Electrical machinery and equipment" },
      { code: "8517", code_formatted: "8517", level: 4, description_vi: "Bộ điện thoại, kể cả điện thoại thông minh", description_en: "Telephone sets, including smartphones" },
      { code: "851713", code_formatted: "8517.13", level: 6, description_vi: "Điện thoại thông minh", description_en: "Smartphones" },
    ],
    children: [],
    specialized_inspection_note:
      "Verify MIC/MST telecommunications conformity certification (Chứng nhận hợp quy) and import permit rules where applicable.",
    rates: [
      makeRate("85171300", "MFN", 0, null, "vn/nd/2023/26-nd-cp", VBPL_26_2023, "0% MFN under Decree 26/2023/NĐ-CP.", "2023-07-15", null),
      makeRate("85171300", "NORMAL", 0, null, "vn/nd/2023/26-nd-cp", VBPL_26_2023, "0% Ordinary import duty.", "2023-07-15", null),
      makeRate("85171300", "VAT", 10, null, "vn/luat/2008/13-2008-qh12", null, "Standard 10% VAT under Law 13/2008/QH12 (pre-2025-07-01).", "2009-01-01", "2025-06-30"),
      makeRate("85171300", "VAT", 10, null, "vn/luat/2024/48-2024-qh15", VBPL_48_2024, "Standard 10% VAT under Law 48/2024/QH15.", "2025-07-01", null),
      makeRate("85171300", "SCT", 0, null, "vn/luat/2008/27-2008-qh12", VBPL_SCT, "Not subject to SCT.", "2009-04-01", null),
      makeRate("85171300", "ATIGA", 0, "Form D", "vn/nd/2022/126-nd-cp", VBPL_FTA, "0% ATIGA with Form D."),
      makeRate("85171300", "ACFTA", 0, "Form E", "vn/nd/2022/118-nd-cp", VBPL_FTA, "0% ACFTA with Form E."),
      makeRate("85171300", "AKFTA", 0, "Form AK", "vn/nd/2022/119-nd-cp", VBPL_FTA, "0% AKFTA with Form AK."),
      makeRate("85171300", "VKFTA", 0, "Form VK", null, VBPL_FTA, "0% VKFTA with Form VK."),
      makeRate("85171300", "EVFTA", 0, "EUR.1 / REX", "vn/nd/2022/116-nd-cp", VBPL_FTA, "0% EVFTA with EUR.1 or REX."),
      makeRate("85171300", "CPTPP", 0, "CPTPP C/O", "vn/nd/2022/115-nd-cp", VBPL_FTA, "0% CPTPP with CPTPP self-certification."),
      makeRate("85171300", "RCEP", 0, "Form RCEP", "vn/nd/2022/129-nd-cp", VBPL_FTA, "0% RCEP with Form RCEP."),
    ],
  }),
  "09012110": Object.freeze({
    code: "09012110",
    code_formatted: "0901.21.10",
    parent_code: "090121",
    level: 8,
    chapter: "09",
    description_vi: "Cà phê đã rang, chưa khử chất cafein — Loại chưa xay",
    description_en: "Coffee, roasted, not decaffeinated — Unground",
    unit_vi: "kg",
    unit_en: "kg",
    source_doc_uri: "vn/nd/2023/26-nd-cp",
    source_url: VBPL_26_2023,
    valid_range: ["2023-07-15", null],
    updated_at: "2026-07-01T00:00:00Z",
    breadcrumb: [
      { code: "09", code_formatted: "09", level: 2, description_vi: "Cà phê, chè, chè Paragoay và các loại gia vị", description_en: "Coffee, tea, maté and spices" },
      { code: "0901", code_formatted: "0901", level: 4, description_vi: "Cà phê, đã hoặc chưa rang hoặc khử chất cafein", description_en: "Coffee, whether or not roasted or decaffeinated" },
      { code: "090121", code_formatted: "0901.21", level: 6, description_vi: "Cà phê đã rang, chưa khử chất cafein", description_en: "Coffee, roasted, not decaffeinated" },
    ],
    children: [],
    specialized_inspection_note:
      "Verify food safety self-declaration (Tự công bố sản phẩm) and plant quarantine rules if applicable.",
    rates: [
      makeRate("09012110", "MFN", 15, null, "vn/nd/2023/26-nd-cp", VBPL_26_2023, "15% MFN under Decree 26/2023/NĐ-CP.", "2023-07-15", null),
      makeRate("09012110", "NORMAL", 22.5, null, "vn/nd/2023/26-nd-cp", VBPL_26_2023, "22.5% Ordinary tariff (150% of MFN).", "2023-07-15", null),
      makeRate("09012110", "VAT", 10, null, "vn/luat/2008/13-2008-qh12", null, "Standard 10% VAT under Law 13/2008/QH12 (pre-2025-07-01).", "2009-01-01", "2025-06-30"),
      makeRate("09012110", "VAT", 10, null, "vn/luat/2024/48-2024-qh15", VBPL_48_2024, "Standard 10% VAT (check temporary 8% reduction if active).", "2025-07-01", null),
      makeRate("09012110", "SCT", 0, null, "vn/luat/2008/27-2008-qh12", VBPL_SCT, "Not subject to SCT.", "2009-04-01", null),
      makeRate("09012110", "ATIGA", 0, "Form D", "vn/nd/2022/126-nd-cp", VBPL_FTA, "0% ATIGA with ASEAN Form D."),
      makeRate("09012110", "EVFTA", 0, "EUR.1 / REX", "vn/nd/2022/116-nd-cp", VBPL_FTA, "0% EVFTA with EUR.1 or REX self-certification."),
      makeRate("09012110", "UKVFTA", 0, "EUR.1 UK", "vn/nd/2022/117-nd-cp", VBPL_FTA, "0% UKVFTA with UK origin declaration."),
      makeRate("09012110", "CPTPP", 0, "CPTPP C/O", "vn/nd/2022/115-nd-cp", VBPL_FTA, "0% CPTPP with CPTPP self-certification."),
      makeRate("09012110", "ACFTA", 0, "Form E", "vn/nd/2022/118-nd-cp", VBPL_FTA, "0% ACFTA with Form E."),
      makeRate("09012110", "RCEP", 5, "Form RCEP", "vn/nd/2022/129-nd-cp", VBPL_FTA, "5% RCEP with Form RCEP."),
    ],
  }),
  "33049930": Object.freeze({
    code: "33049930",
    code_formatted: "3304.99.30",
    parent_code: "330499",
    level: 8,
    chapter: "33",
    description_vi: "Kem dưỡng da mặt và kem dưỡng da khác",
    description_en: "Other face and skin creams and lotions",
    unit_vi: "kg",
    unit_en: "kg",
    source_doc_uri: "vn/nd/2023/26-nd-cp",
    source_url: VBPL_26_2023,
    valid_range: ["2023-07-15", null],
    updated_at: "2026-07-01T00:00:00Z",
    breadcrumb: [
      { code: "33", code_formatted: "33", level: 2, description_vi: "Tinh dầu và các chất tựa nhựa; nước hoa, mỹ phẩm", description_en: "Essential oils, perfumery, cosmetic preparations" },
      { code: "3304", code_formatted: "3304", level: 4, description_vi: "Mỹ phẩm hoặc các chế phẩm để trang điểm và chăm sóc da", description_en: "Beauty or make-up and skin-care preparations" },
      { code: "330499", code_formatted: "3304.99", level: 6, description_vi: "Loại khác", description_en: "Other" },
    ],
    children: [],
    specialized_inspection_note:
      "Requires Ministry of Health Cosmetic Product Notification (Phiếu công bố sản phẩm mỹ phẩm) prior to customs clearance.",
    rates: [
      makeRate("33049930", "MFN", 20, null, "vn/nd/2023/26-nd-cp", VBPL_26_2023, "20% MFN under Decree 26/2023/NĐ-CP.", "2023-07-15", null),
      makeRate("33049930", "NORMAL", 30, null, "vn/nd/2023/26-nd-cp", VBPL_26_2023, "30% Ordinary tariff.", "2023-07-15", null),
      makeRate("33049930", "VAT", 10, null, "vn/luat/2008/13-2008-qh12", null, "Standard 10% VAT under Law 13/2008/QH12 (pre-2025-07-01).", "2009-01-01", "2025-06-30"),
      makeRate("33049930", "VAT", 10, null, "vn/luat/2024/48-2024-qh15", VBPL_48_2024, "Standard 10% VAT under Law 48/2024/QH15.", "2025-07-01", null),
      makeRate("33049930", "SCT", 0, null, "vn/luat/2008/27-2008-qh12", VBPL_SCT, "Not subject to SCT.", "2009-04-01", null),
      makeRate("33049930", "ATIGA", 0, "Form D", "vn/nd/2022/126-nd-cp", VBPL_FTA, "0% ATIGA with Form D."),
      makeRate("33049930", "AKFTA", 0, "Form AK", "vn/nd/2022/119-nd-cp", VBPL_FTA, "0% AKFTA with Form AK."),
      makeRate("33049930", "VKFTA", 0, "Form VK", null, VBPL_FTA, "0% VKFTA with Form VK."),
      makeRate("33049930", "EVFTA", 0, "EUR.1 / REX", "vn/nd/2022/116-nd-cp", VBPL_FTA, "0% EVFTA with EUR.1 or REX."),
      makeRate("33049930", "UKVFTA", 0, "EUR.1 UK", "vn/nd/2022/117-nd-cp", VBPL_FTA, "0% UKVFTA with UK origin declaration."),
      makeRate("33049930", "ACFTA", 0, "Form E", "vn/nd/2022/118-nd-cp", VBPL_FTA, "0% ACFTA with Form E."),
      makeRate("33049930", "AJCEP", 0, "Form AJ", null, VBPL_FTA, "0% AJCEP with Form AJ."),
      makeRate("33049930", "VJEPA", 0, "Form VJ", null, VBPL_FTA, "0% VJEPA with Form VJ."),
      makeRate("33049930", "CPTPP", 0, "CPTPP C/O", "vn/nd/2022/115-nd-cp", VBPL_FTA, "0% CPTPP with CPTPP self-certification."),
      makeRate("33049930", "RCEP", 10, "Form RCEP", "vn/nd/2022/129-nd-cp", VBPL_FTA, "10% RCEP with Form RCEP."),
    ],
  }),
  "87032363": Object.freeze({
    code: "87032363",
    code_formatted: "8703.23.63",
    parent_code: "870323",
    level: 8,
    chapter: "87",
    description_vi: "Xe ô tô chở người dưới 9 chỗ (kể cả lái xe), dung tích xi lanh trên 1.500 cc đến 2.000 cc, loại sedan",
    description_en: "Passenger motor cars (<= 9 seats, spark-ignition 1,500cc–2,000cc, sedan)",
    unit_vi: "chiếc",
    unit_en: "unit",
    source_doc_uri: "vn/nd/2023/26-nd-cp",
    source_url: VBPL_26_2023,
    valid_range: ["2023-07-15", null],
    updated_at: "2026-07-01T00:00:00Z",
    breadcrumb: [
      { code: "87", code_formatted: "87", level: 2, description_vi: "Xe trừ phương tiện chạy trên đường sắt", description_en: "Vehicles other than railway or tramway rolling-stock" },
      { code: "8703", code_formatted: "8703", level: 4, description_vi: "Xe ô tô và các loại xe khác có động cơ thiết kế chủ yếu để chở người", description_en: "Motor cars and other motor vehicles principally designed for the transport of persons" },
      { code: "870323", code_formatted: "8703.23", level: 6, description_vi: "Dung tích xi lanh trên 1.500 cc nhưng không quá 3.000 cc", description_en: "Of a cylinder capacity exceeding 1,500 cc but not exceeding 3,000 cc" },
    ],
    children: [],
    specialized_inspection_note:
      "Requires Vietnam Register technical safety & environmental quality inspection (Đăng kiểm chất lượng an toàn kỹ thuật và bảo vệ môi trường) and Decree 116/2017/NĐ-CP auto import eligibility.",
    rates: [
      makeRate("87032363", "MFN", 64, null, "vn/nd/2023/26-nd-cp", VBPL_26_2023, "64% MFN under Decree 26/2023/NĐ-CP.", "2023-07-15", null),
      makeRate("87032363", "NORMAL", 96, null, "vn/nd/2023/26-nd-cp", VBPL_26_2023, "96% Ordinary import tariff.", "2023-07-15", null),
      makeRate("87032363", "SCT", 40, null, "vn/luat/2008/27-2008-qh12", VBPL_SCT, "40% Special Consumption Tax (1,500cc–2,000cc passenger cars).", "2018-01-01", null),
      makeRate("87032363", "VAT", 10, null, "vn/luat/2008/13-2008-qh12", null, "10% VAT calculated on CIF + Import Duty + SCT (pre-2025-07-01).", "2009-01-01", "2025-06-30"),
      makeRate("87032363", "VAT", 10, null, "vn/luat/2024/48-2024-qh15", VBPL_48_2024, "10% VAT calculated on CIF + Import Duty + SCT.", "2025-07-01", null),
      makeRate("87032363", "ATIGA", 0, "Form D", "vn/nd/2022/126-nd-cp", VBPL_FTA, "0% ATIGA with ASEAN Form D (subject to RVC >= 40%)."),
      makeRate("87032363", "EVFTA", 35.4, "EUR.1 / REX", "vn/nd/2022/116-nd-cp", VBPL_FTA, "35.4% phased EVFTA tariff with EUR.1 / REX."),
      makeRate("87032363", "UKVFTA", 35.4, "EUR.1 UK", "vn/nd/2022/117-nd-cp", VBPL_FTA, "35.4% phased UKVFTA tariff with EUR.1 UK."),
      makeRate("87032363", "CPTPP", 32, "CPTPP C/O", "vn/nd/2022/115-nd-cp", VBPL_FTA, "32% phased CPTPP tariff with CPTPP certification."),
      makeRate("87032363", "RCEP", 64, "Form RCEP", "vn/nd/2022/129-nd-cp", VBPL_FTA, "64% RCEP schedule (no immediate preference vs MFN)."),
    ],
  }),
  "84713020": Object.freeze({
    code: "84713020",
    code_formatted: "8471.30.20",
    parent_code: "847130",
    level: 8,
    chapter: "84",
    description_vi: "Máy tính xách tay (laptop), trọng lượng không quá 10 kg",
    description_en: "Portable automatic data processing machines (laptops), weight <= 10 kg",
    unit_vi: "chiếc",
    unit_en: "unit",
    source_doc_uri: "vn/nd/2023/26-nd-cp",
    source_url: VBPL_26_2023,
    valid_range: ["2023-07-15", null],
    updated_at: "2026-07-01T00:00:00Z",
    breadcrumb: [
      { code: "84", code_formatted: "84", level: 2, description_vi: "Lò phản ứng hạt nhân, nồi hơi, máy và thiết bị cơ khí", description_en: "Nuclear reactors, boilers, machinery" },
      { code: "8471", code_formatted: "8471", level: 4, description_vi: "Máy xử lý dữ liệu tự động", description_en: "Automatic data processing machines" },
      { code: "847130", code_formatted: "8471.30", level: 6, description_vi: "Máy xử lý dữ liệu tự động xách tay, trọng lượng không quá 10 kg", description_en: "Portable automatic data processing machines, weighing not more than 10 kg" },
    ],
    children: [],
    specialized_inspection_note:
      "Verify energy efficiency labeling and lithium-battery transport safety compliance.",
    rates: [
      makeRate("84713020", "MFN", 0, null, "vn/nd/2023/26-nd-cp", VBPL_26_2023, "0% MFN under ITA / Decree 26/2023/NĐ-CP.", "2023-07-15", null),
      makeRate("84713020", "VAT", 10, null, "vn/luat/2008/13-2008-qh12", null, "Standard 10% VAT (pre-2025-07-01).", "2009-01-01", "2025-06-30"),
      makeRate("84713020", "VAT", 10, null, "vn/luat/2024/48-2024-qh15", VBPL_48_2024, "Standard 10% VAT.", "2025-07-01", null),
      makeRate("84713020", "SCT", 0, null, "vn/luat/2008/27-2008-qh12", VBPL_SCT, "Not subject to SCT.", "2009-04-01", null),
      makeRate("84713020", "EVFTA", 0, "EUR.1 / REX", "vn/nd/2022/116-nd-cp", VBPL_FTA, "0% EVFTA."),
      makeRate("84713020", "ATIGA", 0, "Form D", "vn/nd/2022/126-nd-cp", VBPL_FTA, "0% ATIGA."),
      makeRate("84713020", "ACFTA", 0, "Form E", "vn/nd/2022/118-nd-cp", VBPL_FTA, "0% ACFTA."),
      makeRate("84713020", "CPTPP", 0, "CPTPP C/O", "vn/nd/2022/115-nd-cp", VBPL_FTA, "0% CPTPP."),
      makeRate("84713020", "RCEP", 0, "Form RCEP", "vn/nd/2022/129-nd-cp", VBPL_FTA, "0% RCEP."),
    ],
  }),
});

/**
 * Deterministic offline DVCQG Administrative Procedure (TTHC) fixtures preserving exact
 * canonical codes:
 * - `2.002043` / `2.002043.H26`: Enterprise Establishment (`#545` Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP`)
 * - `1.001193`: Birth Registration (`Đăng ký khai sinh`)
 * - `1.004602`: International Travel Licensing (`Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế`)
 */
export function getOfflineProcedure(codeOrSlug, asOfDate) {
  const normalized = String(codeOrSlug ?? "").trim();
  const isPostDecree168 = asOfDate >= DECREE_168_2025_EFFECTIVE_DATE;

  if (normalized === "1.001193") {
    return {
      procedure_code: "1.001193",
      slug: "1-001193",
      name: "Đăng ký khai sinh",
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

function buildOfflineCitationFixture(request) {
  const asOfDate = request.as_of_date || formatVietnamIsoDate();
  const doc = String(request.cited_doc_number || "").trim();
  const normDoc = doc.toUpperCase().replace(/\s+/g, "").replace(/Đ/g, "D");
  const vbhn = detectVbhnCitation(doc);

  if (vbhn.is_vbhn) {
    return {
      verdict: "partially_supported",
      citation_exists: true,
      effective_on_date: true,
      evidence_pack: {
        query_as_of_date: asOfDate,
        answer_mode: "verified_only",
        confidence: 0.72,
        evidence: [
          {
            node_uri: "vn/vbhn/2025/08-vbhn-btc",
            doc_number: doc,
            doc_type: "vbhn",
            excerpt: "Văn bản hợp nhất chỉ mang tính tham khảo biên tập (non-operative).",
          },
        ],
        wiki_context: [],
        warnings: [vbhn.warning_en],
      },
    };
  }

  if (normDoc === "01/2021/ND-CP" || normDoc === "01/2021") {
    const expired = asOfDate >= DECREE_168_2025_EFFECTIVE_DATE;
    return {
      verdict: expired ? "expired" : "supported",
      citation_exists: true,
      effective_on_date: !expired,
      evidence_pack: {
        query_as_of_date: asOfDate,
        answer_mode: "verified_only",
        confidence: 0.96,
        evidence: [
          {
            node_uri: "vn/nd/2021/01-nd-cp",
            doc_number: "01/2021/NĐ-CP",
            doc_type: "nd",
            excerpt: expired
              ? "Nghị định 01/2021/NĐ-CP đã hết hiệu lực từ 01/07/2025, được thay thế bởi Nghị định 168/2025/NĐ-CP."
              : "Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp.",
          },
        ],
        wiki_context: [],
        warnings: expired ? ["Replaced by Decree 168/2025/NĐ-CP effective 2025-07-01 (#545)."] : [],
      },
    };
  }

  const KNOWN_STATUTES = [
    { keys: ["13/2008/QH12", "13/2008"], num: "13/2008/QH12", uri: "vn/luat/2008/13-2008-qh12", eff: "2009-01-01", exp: "2025-07-01", type: "luat", excerpt: "Luật Thuế giá trị gia tăng 2008 (hết hiệu lực từ 01/07/2025, thay thế bởi Luật 48/2024/QH15)." },
    { keys: ["48/2024/QH15", "48/2024"], num: "48/2024/QH15", uri: "vn/luat/2024/48-2024-qh15", eff: "2025-07-01", exp: null, type: "luat", excerpt: "Luật Thuế giá trị gia tăng 2024 (hiệu lực từ 01/07/2025)." },
    { keys: ["181/2025/ND-CP", "181/2025"], num: "181/2025/NĐ-CP", uri: "vn/nd/2025/181-nd-cp", eff: "2025-07-01", exp: null, type: "nd", excerpt: "Nghị định 181/2025/NĐ-CP quy định chi tiết thi hành Luật Thuế GTGT 48/2024/QH15." },
    { keys: ["168/2025/ND-CP", "168/2025"], num: "168/2025/NĐ-CP", uri: "vn/nd/2025/168-nd-cp", eff: "2025-07-01", exp: null, type: "nd", excerpt: "Nghị định 168/2025/NĐ-CP về đăng ký doanh nghiệp (thay thế 01/2021/NĐ-CP)." },
    { keys: ["26/2023/ND-CP", "26/2023"], num: "26/2023/NĐ-CP", uri: "vn/nd/2023/26-nd-cp", eff: "2023-07-15", exp: null, type: "nd", excerpt: "Nghị định 26/2023/NĐ-CP về Biểu thuế xuất khẩu, Biểu thuế nhập khẩu ưu đãi (MFN)." },
    { keys: ["116/2022/ND-CP", "116/2022"], num: "116/2022/NĐ-CP", uri: "vn/nd/2022/116-nd-cp", eff: "2022-12-30", exp: null, type: "nd", excerpt: "Nghị định 116/2022/NĐ-CP về Biểu thuế nhập khẩu ưu đãi đặc biệt EVFTA." },
    { keys: ["126/2022/ND-CP", "126/2022"], num: "126/2022/NĐ-CP", uri: "vn/nd/2022/126-nd-cp", eff: "2022-12-30", exp: null, type: "nd", excerpt: "Nghị định 126/2022/NĐ-CP về Biểu thuế nhập khẩu ưu đãi đặc biệt ATIGA." },
    { keys: ["115/2022/ND-CP", "115/2022"], num: "115/2022/NĐ-CP", uri: "vn/nd/2022/115-nd-cp", eff: "2022-12-30", exp: null, type: "nd", excerpt: "Nghị định 115/2022/NĐ-CP về Biểu thuế nhập khẩu ưu đãi đặc biệt CPTPP." },
    { keys: ["118/2022/ND-CP", "118/2022"], num: "118/2022/NĐ-CP", uri: "vn/nd/2022/118-nd-cp", eff: "2022-12-30", exp: null, type: "nd", excerpt: "Nghị định 118/2022/NĐ-CP về Biểu thuế nhập khẩu ưu đãi đặc biệt ACFTA." },
    { keys: ["129/2022/ND-CP", "129/2022"], num: "129/2022/NĐ-CP", uri: "vn/nd/2022/129-nd-cp", eff: "2022-12-30", exp: null, type: "nd", excerpt: "Nghị định 129/2022/NĐ-CP về Biểu thuế nhập khẩu ưu đãi đặc biệt RCEP." },
  ];

  for (const st of KNOWN_STATUTES) {
    if (st.keys.includes(normDoc)) {
      const notYet = asOfDate < st.eff;
      const expired = Boolean(st.exp && asOfDate >= st.exp);
      const effective = !notYet && !expired;
      return {
        verdict: expired ? "expired" : notYet ? "not_yet_effective" : "supported",
        citation_exists: true,
        effective_on_date: effective,
        evidence_pack: {
          query_as_of_date: asOfDate,
          answer_mode: "verified_only",
          confidence: 0.95,
          evidence: [
            {
              node_uri: st.uri,
              doc_number: st.num,
              doc_type: st.type,
              excerpt: st.excerpt,
            },
          ],
          wiki_context: [],
          warnings: expired
            ? [`${st.num} expired on ${st.exp}.`]
            : notYet
              ? [`${st.num} takes effect on ${st.eff}.`]
              : [],
        },
      };
    }
  }

  return {
    verdict: "not_found",
    citation_exists: false,
    effective_on_date: false,
    evidence_pack: {
      query_as_of_date: asOfDate,
      answer_mode: "verified_only",
      confidence: 0,
      evidence: [],
      wiki_context: [],
      warnings: ["Citation not found in offline fixture catalog; verify against live DOS Legal Core."],
    },
  };
}

/**
 * Deterministic cascading landed-duty, SCT, and VAT math in VND.
 */
export function computeLandedDutyBreakdown({
  cifValueVnd,
  importDutyRatePct,
  sctRatePct = 0,
  vatRatePct = 10,
}) {
  const cif = Math.round(cifValueVnd);
  const dutyVnd = Math.round((cif * importDutyRatePct) / 100);
  const sctBaseVnd = cif + dutyVnd;
  const sctVnd = Math.round((sctBaseVnd * sctRatePct) / 100);
  const vatBaseVnd = cif + dutyVnd + sctVnd;
  const vatVnd = Math.round((vatBaseVnd * vatRatePct) / 100);
  const totalTaxVnd = dutyVnd + sctVnd + vatVnd;
  const landedCostVnd = cif + totalTaxVnd;

  return {
    cif_value_vnd: cif,
    import_duty_rate_pct: importDutyRatePct,
    import_duty_vnd: dutyVnd,
    sct_rate_pct: sctRatePct,
    sct_base_vnd: sctBaseVnd,
    sct_vnd: sctVnd,
    vat_rate_pct: vatRatePct,
    vat_base_vnd: vatBaseVnd,
    vat_vnd: vatVnd,
    total_tax_vnd: totalTaxVnd,
    landed_cost_vnd: landedCostVnd,
  };
}

function sanitizeHsDetailUrls(detail) {
  if (!detail || typeof detail !== "object") return detail;
  return {
    ...detail,
    source_url: sanitizeOfficialLegalUrl(detail.source_url),
    rates: Array.isArray(detail.rates)
      ? detail.rates.map((r) => ({
          ...r,
          source_url: sanitizeOfficialLegalUrl(r?.source_url),
        }))
      : [],
  };
}

function findRateEntryByRegime(rates, regime) {
  return (Array.isArray(rates) ? rates : []).find(
    (r) =>
      r &&
      typeof r === "object" &&
      String(r.regime ?? "").toUpperCase() === regime,
  );
}

function findRateByRegime(rates, regime) {
  const entry = findRateEntryByRegime(rates, regime);
  if (entry && typeof entry.rate_pct === "number" && Number.isFinite(entry.rate_pct)) {
    return entry;
  }
  return undefined;
}

function hasUnresolvedTariffQuota(rateEntry) {
  if (!rateEntry || typeof rateEntry !== "object") return false;
  const inQ = rateEntry.in_quota_rate_pct;
  const outQ = rateEntry.out_quota_rate_pct;
  const hasIn = typeof inQ === "number" && Number.isFinite(inQ) && inQ !== rateEntry.rate_pct;
  const hasOut = typeof outQ === "number" && Number.isFinite(outQ) && outQ !== rateEntry.rate_pct;
  return hasIn || hasOut;
}

/**
 * Evaluate all eligible preferential FTA options for a given HS code's rates and origin country.
 */
export function evaluateFtaAlternatives({
  rates,
  originCountry,
  cifValueVnd,
  sctRatePct,
  vatRatePct,
}) {
  const normalizedCountry = originCountry ? normalizeCountryCode(originCountry) : null;
  const options = [];

  for (const regime of PREFERENTIAL_FTA_REGIMES) {
    const rateEntry = findRateByRegime(rates, regime);
    if (!rateEntry) continue;
    const rule = FTA_CO_RULES[regime];
    const originEligible = normalizedCountry ? rule.partner_countries.has(normalizedCountry) : false;
    const quotaGated = hasUnresolvedTariffQuota(rateEntry);
    const breakdown = computeLandedDutyBreakdown({
      cifValueVnd,
      importDutyRatePct: rateEntry.rate_pct,
      sctRatePct,
      vatRatePct,
    });
    options.push({
      regime,
      rate_pct: rateEntry.rate_pct,
      co_form: rateEntry.co_form ?? rule.canonical_co_form,
      origin_eligible: originEligible,
      quota_gated: quotaGated,
      in_quota_rate_pct: rateEntry.in_quota_rate_pct ?? null,
      out_quota_rate_pct: rateEntry.out_quota_rate_pct ?? null,
      total_tax_vnd: breakdown.total_tax_vnd,
      import_duty_vnd: breakdown.import_duty_vnd,
      source_doc_uri: rateEntry.source_doc_uri ?? rule.decree_uri,
    });
  }

  const eligible = options
    .filter((o) => o.origin_eligible && !o.quota_gated)
    .sort((a, b) => a.total_tax_vnd - b.total_tax_vnd || a.rate_pct - b.rate_pct || a.regime.localeCompare(b.regime));

  return {
    all_available_ftas: options,
    eligible_ftas: eligible,
    best_eligible_fta: eligible[0] ?? null,
  };
}

// ---------------------------------------------------------------------------
// Main Customs & C/O Batch Compliance Checker Class
// ---------------------------------------------------------------------------

export class VnCustomsCoChecker {
  constructor(config = {}) {
    this.offline = Boolean(config.offline);
    this.allowLoopbackHttp = Boolean(config.allowLoopbackHttp);
    this.baseUrl = validateApiBaseUrl(config.baseUrl ?? DEFAULT_API_BASE_URL, {
      allowLoopbackHttp: this.allowLoopbackHttp,
    });
    this.apiKey = typeof config.apiKey === "string" ? config.apiKey.trim() : "";
    this.webhookSecret = typeof config.webhookSecret === "string" ? config.webhookSecret.trim() : "";
    this.defaultFxRateVnd =
      typeof config.defaultFxRateVnd === "number" &&
      Number.isFinite(config.defaultFxRateVnd) &&
      config.defaultFxRateVnd > 0
        ? config.defaultFxRateVnd
        : undefined;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxResponseBytes = config.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch;
  }

  getSecretsToRedact() {
    return [this.apiKey, this.webhookSecret].filter(
      (s) => typeof s === "string" && s.trim().length >= 6,
    );
  }

  #authHeaders() {
    const headers = {};
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    return headers;
  }

  /**
   * Search Vietnam HS codes (`GET /v1/law/hs-codes`).
   */
  async searchHsCodes(query = {}, { nowMs = Date.now() } = {}) {
    const params = new URLSearchParams();
    if (typeof query.q === "string" && query.q.trim()) params.set("q", query.q.trim().slice(0, 200));
    let chapterFilter = null;
    if (query.chapter !== undefined && query.chapter !== null && query.chapter !== "") {
      const ch = String(query.chapter).trim();
      if (!/^\d{2}$/.test(ch)) {
        return {
          ok: false,
          status: 400,
          error: { code: "INVALID_HS_CHAPTER", message: `Invalid HS chapter "${ch}" (expected 2 digits).` },
          data: null,
        };
      }
      chapterFilter = ch;
      params.set("chapter", ch);
    }
    let levelFilter = null;
    if (query.level !== undefined && query.level !== null && query.level !== "") {
      const lv = Number(query.level);
      if (![2, 4, 6, 8].includes(lv)) {
        return {
          ok: false,
          status: 400,
          error: { code: "INVALID_HS_LEVEL", message: `Invalid HS level "${query.level}" (expected 2, 4, 6, or 8).` },
          data: null,
        };
      }
      levelFilter = lv;
      params.set("level", String(lv));
    }
    if (query.regime) {
      const reg = normalizeHsRegime(query.regime);
      if (!reg) {
        return {
          ok: false,
          status: 400,
          error: { code: "INVALID_HS_REGIME", message: `Unsupported tariff regime "${query.regime}".` },
          data: null,
        };
      }
      params.set("regime", reg);
    }
    const asOf = query.as_of ? normalizeIsoDate(query.as_of) : formatVietnamIsoDate(nowMs);
    if (query.as_of && !asOf) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_AS_OF_DATE", message: "as_of must be a valid ISO date (YYYY-MM-DD)." },
        data: null,
      };
    }
    let pageNum = 1;
    if (query.page !== undefined && query.page !== null && query.page !== "") {
      const p = Number(query.page);
      if (!Number.isInteger(p) || p < 1 || p > 200) {
        return {
          ok: false,
          status: 400,
          error: { code: "INVALID_PAGE", message: "page must be an integer between 1 and 200." },
          data: null,
        };
      }
      pageNum = p;
      params.set("page", String(p));
    }
    let limitNum = 20;
    if (query.limit !== undefined && query.limit !== null && query.limit !== "") {
      const l = Number(query.limit);
      if (!Number.isInteger(l) || l < 1 || l > 50) {
        return {
          ok: false,
          status: 400,
          error: { code: "INVALID_LIMIT", message: "limit must be an integer between 1 and 50." },
          data: null,
        };
      }
      limitNum = l;
      params.set("limit", String(l));
    }
    if (query.as_of) params.set("as_of", asOf);

    if (this.offline) {
      const needle = (query.q ?? "").trim().toLowerCase();
      const chapter = chapterFilter;
      const regimeFilter = query.regime ? normalizeHsRegime(query.regime) : null;
      const isDateInRange = (range, d) => {
        if (!Array.isArray(range) || range.length < 2 || !d) return true;
        const [start, end] = range;
        if (start && d < start) return false;
        if (end && d > end) return false;
        return true;
      };
      const items = Object.values(OFFLINE_HS_CODES)
        .filter((entry) => {
          if (!isDateInRange(entry.valid_range, asOf)) return false;
          if (chapter && entry.chapter !== chapter) return false;
          if (levelFilter !== null && entry.level !== levelFilter) return false;
          const activeRates = entry.rates.filter((r) => isDateInRange(r.valid_range, asOf));
          if (regimeFilter && !activeRates.some((r) => r.regime === regimeFilter)) return false;
          if (!needle) return true;
          return (
            entry.code.includes(needle.replace(/[.\s]/g, "")) ||
            entry.code_formatted.toLowerCase().includes(needle) ||
            entry.description_vi.toLowerCase().includes(needle) ||
            entry.description_en.toLowerCase().includes(needle)
          );
        })
        .map((entry) => {
          const activeRates = entry.rates.filter((r) => isDateInRange(r.valid_range, asOf));
          const mfn = findRateByRegime(activeRates, "MFN");
          const bestFta = activeRates
            .filter((r) => isPreferentialFtaRegime(r.regime))
            .sort((a, b) => a.rate_pct - b.rate_pct)[0];
          return {
            code: entry.code,
            code_formatted: entry.code_formatted,
            parent_code: entry.parent_code,
            level: entry.level,
            chapter: entry.chapter,
            description_vi: entry.description_vi,
            description_en: entry.description_en,
            unit_vi: entry.unit_vi,
            unit_en: entry.unit_en,
            source_doc_uri: entry.source_doc_uri,
            source_url: entry.source_url,
            valid_range: entry.valid_range,
            updated_at: entry.updated_at,
            mfn_rate_pct: mfn?.rate_pct ?? null,
            mfn_rate_text: mfn?.rate_text ?? null,
            best_fta_regime: bestFta?.regime ?? null,
            best_fta_rate_pct: bestFta?.rate_pct ?? null,
            best_fta_rate_text: bestFta?.rate_text ?? null,
            best_fta_co_form: bestFta?.co_form ?? null,
          };
        });
      const startIdx = (pageNum - 1) * limitNum;
      const pagedItems = items.slice(startIdx, startIdx + limitNum);
      return {
        ok: true,
        status: 200,
        error: null,
        data: { items: pagedItems, total: items.length, page: pageNum, limit: limitNum, as_of: asOf },
      };
    }

    const qs = params.toString();
    const url = `${this.baseUrl}/hs-codes${qs ? `?${qs}` : ""}`;
    const res = await fetchJsonStrict(url, {
      method: "GET",
      headers: this.#authHeaders(),
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: this.getSecretsToRedact(),
      fetchImpl: this.fetchImpl,
    });
    if (!res.ok) return res;
    return {
      ...res,
      data: {
        ...res.data,
        items: Array.isArray(res.data?.items)
          ? res.data.items.map((item) =>
              item && typeof item === "object"
                ? { ...item, source_url: sanitizeOfficialLegalUrl(item.source_url) }
                : item,
            )
          : [],
      },
    };
  }

  /**
   * Fetch HS code detail and 21-regime tariff schedule (`GET /v1/law/hs-codes/{code}`).
   */
  async getHsTariff(rawCode, { regime = undefined, asOf = undefined, nowMs = Date.now() } = {}) {
    const code = normalizeHsCode(rawCode);
    if (!code) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_HS_CODE", message: `Invalid Vietnam HS code: "${String(rawCode ?? "")}".` },
        data: null,
      };
    }

    const normalizedRegime = regime ? normalizeHsRegime(regime) : null;
    if (regime && !normalizedRegime) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_HS_REGIME", message: `Unsupported tariff regime "${regime}".` },
        data: null,
      };
    }

    const resolvedAsOf = asOf ? normalizeIsoDate(asOf) : formatVietnamIsoDate(nowMs);
    if (asOf && !resolvedAsOf) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_AS_OF_DATE", message: "as_of must be a valid ISO date (YYYY-MM-DD)." },
        data: null,
      };
    }

    if (this.offline) {
      const fixture = OFFLINE_HS_CODES[code];
      if (!fixture) {
        return {
          ok: false,
          status: 404,
          error: {
            code: "HS_CODE_NOT_FOUND",
            message: `HS code "${code}" not found in offline fixtures (supported: ${Object.keys(OFFLINE_HS_CODES).join(", ")}).`,
          },
          data: null,
        };
      }
      const inRange = (range) => {
        if (!Array.isArray(range) || range.length < 2 || !resolvedAsOf) return true;
        const [start, end] = range;
        if (start && resolvedAsOf < start) return false;
        if (end && resolvedAsOf > end) return false;
        return true;
      };
      const dateActiveRates = inRange(fixture.valid_range)
        ? fixture.rates.filter((r) => inRange(r.valid_range))
        : [];
      const filteredRates = normalizedRegime
        ? dateActiveRates.filter((r) => r.regime === normalizedRegime)
        : dateActiveRates;
      const bestPref =
        dateActiveRates
          .filter((r) => isPreferentialFtaRegime(r.regime))
          .sort((a, b) => a.rate_pct - b.rate_pct)[0] ?? null;
      return {
        ok: true,
        status: 200,
        error: null,
        data: sanitizeHsDetailUrls({
          ...fixture,
          rates: filteredRates,
          best_preferential_rate: bestPref,
          as_of: resolvedAsOf,
        }),
      };
    }

    const params = new URLSearchParams();
    if (normalizedRegime) params.set("regime", normalizedRegime);
    if (resolvedAsOf) params.set("as_of", resolvedAsOf);
    const qs = params.toString();
    const url = `${this.baseUrl}/hs-codes/${encodeURIComponent(code)}${qs ? `?${qs}` : ""}`;
    const res = await fetchJsonStrict(url, {
      method: "GET",
      headers: this.#authHeaders(),
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: this.getSecretsToRedact(),
      fetchImpl: this.fetchImpl,
    });
    if (!res.ok) return res;
    return { ...res, data: sanitizeHsDetailUrls(res.data) };
  }

  /**
   * Calculate deterministic import duty, SCT, VAT, and landed cost via
   * `POST /v1/law/hs-codes/calculate` (with deterministic offline fallback).
   */
  async calculateHsTariff(request, { nowMs = Date.now() } = {}) {
    const code = normalizeHsCode(request?.hs_code);
    if (!code || code.length !== 8) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_HS_CODE", message: "calculateHsTariff requires an exact 8-digit HS code." },
        data: null,
      };
    }
    const cifValue = request?.cif_value;
    if (typeof cifValue !== "number" || !Number.isFinite(cifValue) || cifValue <= 0 || cifValue > MAX_CIF_VALUE) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_CIF_VALUE", message: "cif_value must be a finite positive JSON number." },
        data: null,
      };
    }
    const currency = String(request?.currency ?? "VND").trim().toUpperCase();
    if (currency !== "VND" && currency !== "USD") {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_CURRENCY", message: 'currency must be "VND" or "USD".' },
        data: null,
      };
    }
    let fxRate;
    if (request?.exchange_rate_vnd !== undefined && request?.exchange_rate_vnd !== null && request?.exchange_rate_vnd !== "") {
      if (
        typeof request.exchange_rate_vnd !== "number" ||
        !Number.isFinite(request.exchange_rate_vnd) ||
        request.exchange_rate_vnd < MIN_FX_RATE_VND ||
        request.exchange_rate_vnd > MAX_FX_RATE_VND
      ) {
        return {
          ok: false,
          status: 400,
          error: {
            code: "INVALID_FX_RATE",
            message: `exchange_rate_vnd must be a finite number between ${MIN_FX_RATE_VND} and ${MAX_FX_RATE_VND}.`,
          },
          data: null,
        };
      }
      fxRate = request.exchange_rate_vnd;
    }
    if (currency === "USD" && fxRate === undefined) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_FX_RATE", message: "exchange_rate_vnd is required and must be positive when currency is USD." },
        data: null,
      };
    }
    const regime = normalizeHsRegime(request?.regime ?? "MFN");
    if (!regime || !isImportDutyRegime(regime)) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_IMPORT_DUTY_REGIME", message: `Unsupported import duty regime "${request?.regime}".` },
        data: null,
      };
    }
    const asOf = request?.as_of ? normalizeIsoDate(request.as_of) : formatVietnamIsoDate(nowMs);
    if (request?.as_of && !asOf) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_AS_OF_DATE", message: "as_of must be a valid ISO date (YYYY-MM-DD)." },
        data: null,
      };
    }

    let sctRateOverride;
    if (request?.sct_rate_pct !== undefined) {
      if (
        typeof request.sct_rate_pct !== "number" ||
        !Number.isFinite(request.sct_rate_pct) ||
        request.sct_rate_pct < 0 ||
        request.sct_rate_pct > 500
      ) {
        return {
          ok: false,
          status: 400,
          error: {
            code: "INVALID_TAX_RATE_OVERRIDE",
            message: "sct_rate_pct must be a finite number between 0 and 500.",
          },
          data: null,
        };
      }
      sctRateOverride = request.sct_rate_pct;
    }

    let vatRateOverride;
    if (request?.vat_rate_pct !== undefined) {
      if (
        typeof request.vat_rate_pct !== "number" ||
        !Number.isFinite(request.vat_rate_pct) ||
        request.vat_rate_pct < 0 ||
        request.vat_rate_pct > 100
      ) {
        return {
          ok: false,
          status: 400,
          error: {
            code: "INVALID_TAX_RATE_OVERRIDE",
            message: "vat_rate_pct must be a finite number between 0 and 100.",
          },
          data: null,
        };
      }
      vatRateOverride = request.vat_rate_pct;
    }

    const payload = {
      hs_code: code,
      cif_value: cifValue,
      currency,
      ...(currency === "USD" && fxRate !== undefined ? { exchange_rate_vnd: fxRate } : {}),
      regime,
      as_of: asOf,
      ...(sctRateOverride !== undefined ? { sct_rate_pct: sctRateOverride } : {}),
      ...(vatRateOverride !== undefined ? { vat_rate_pct: vatRateOverride } : {}),
    };

    if (this.offline) {
      const detailRes = await this.getHsTariff(code, { asOf, nowMs });
      if (!detailRes.ok) return detailRes;
      const rates = detailRes.data.rates ?? [];
      const dutyEntry = findRateByRegime(rates, regime);
      if (!dutyEntry) {
        return {
          ok: false,
          status: 404,
          error: { code: "CLAIMED_FTA_RATE_UNAVAILABLE", message: `No ${regime} rate available for HS ${code} on ${asOf}.` },
          data: null,
        };
      }
      const vatEntry = findRateByRegime(rates, "VAT");
      const sctEntry = findRateByRegime(rates, "SCT");
      if (vatRateOverride === undefined && !vatEntry) {
        return {
          ok: false,
          status: 422,
          error: { code: "TAX_RATE_UNRESOLVED", message: `No active VAT rate available for HS ${code} on ${asOf}.` },
          data: null,
        };
      }
      const cifVnd = currency === "USD" ? Math.round(cifValue * fxRate) : Math.round(cifValue);
      const breakdown = computeLandedDutyBreakdown({
        cifValueVnd: cifVnd,
        importDutyRatePct: dutyEntry.rate_pct,
        sctRatePct: sctRateOverride !== undefined ? sctRateOverride : (sctEntry?.rate_pct ?? 0),
        vatRatePct: vatRateOverride !== undefined ? vatRateOverride : vatEntry.rate_pct,
      });
      return {
        ok: true,
        status: 200,
        error: null,
        data: {
          hs_code: code,
          code_formatted: detailRes.data.code_formatted,
          description_vi: detailRes.data.description_vi,
          regime,
          co_form: dutyEntry.co_form ?? null,
          as_of: asOf,
          cif_value: cifValue,
          currency,
          exchange_rate_vnd: currency === "USD" ? fxRate : null,
          cif_value_vnd: breakdown.cif_value_vnd,
          import_duty_rate_pct: breakdown.import_duty_rate_pct,
          import_duty_rate_text: `${breakdown.import_duty_rate_pct}%`,
          import_duty_vnd: breakdown.import_duty_vnd,
          sct_rate_pct: breakdown.sct_rate_pct,
          sct_vnd: breakdown.sct_vnd,
          vat_rate_pct: breakdown.vat_rate_pct,
          vat_rate_text: `${breakdown.vat_rate_pct}%`,
          vat_vnd: breakdown.vat_vnd,
          total_tax_vnd: breakdown.total_tax_vnd,
          landed_cost_vnd: breakdown.landed_cost_vnd,
          source_doc_uri: dutyEntry.source_doc_uri ?? detailRes.data.source_doc_uri,
          notes: dutyEntry.notes ?? null,
        },
      };
    }

    return fetchJsonStrict(`${this.baseUrl}/hs-codes/calculate`, {
      method: "POST",
      headers: this.#authHeaders(),
      body: payload,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: this.getSecretsToRedact(),
      fetchImpl: this.fetchImpl,
    });
  }

  /**
   * Fetch DVCQG Administrative Procedure (TTHC) detail & legal-basis drift alerts
   * (`GET /v1/law/procedures/{codeOrSlug}`).
   */
  async getProcedure(codeOrSlug, { asOfDate = undefined, nowMs = Date.now() } = {}) {
    const cleanCode = validateProcedureCodeOrSlug(codeOrSlug);
    if (!cleanCode) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_PROCEDURE_CODE", message: `Invalid TTHC procedure code "${String(codeOrSlug ?? "")}".` },
        data: null,
      };
    }
    const resolvedDate = asOfDate ? normalizeIsoDate(asOfDate) : formatVietnamIsoDate(nowMs);
    if (asOfDate && !resolvedDate) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_AS_OF_DATE", message: "as_of_date must be YYYY-MM-DD." },
        data: null,
      };
    }

    if (this.offline) {
      const fixture = getOfflineProcedure(cleanCode, resolvedDate);
      if (!fixture) {
        return {
          ok: false,
          status: 404,
          error: {
            code: "PROCEDURE_NOT_FOUND",
            message: `TTHC procedure "${cleanCode}" not found in offline fixtures (supported: 1.001193, 1.004602, 2.002043).`,
          },
          data: null,
        };
      }
      const driftAlerts = extractProcedureDriftAlerts(fixture);
      return {
        ok: true,
        status: 200,
        error: null,
        data: {
          ...fixture,
          source_url: sanitizeDvcqgSourceUrl(fixture.source_url),
          has_drift_alert: driftAlerts.length > 0 || Boolean(fixture.has_drift_alert),
          drift_alerts: driftAlerts,
        },
      };
    }

    const params = new URLSearchParams();
    if (resolvedDate) params.set("as_of_date", resolvedDate);
    const url = `${this.baseUrl}/procedures/${encodeURIComponent(cleanCode)}?${params.toString()}`;
    const res = await fetchJsonStrict(url, {
      method: "GET",
      headers: this.#authHeaders(),
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: this.getSecretsToRedact(),
      fetchImpl: this.fetchImpl,
    });
    if (!res.ok) return res;
    const driftAlerts = extractProcedureDriftAlerts(res.data);
    return {
      ...res,
      data: {
        ...res.data,
        source_url: sanitizeDvcqgSourceUrl(res.data?.source_url),
        has_drift_alert: driftAlerts.length > 0 || Boolean(res.data?.has_drift_alert),
        drift_alerts: driftAlerts,
      },
    };
  }

  /**
   * Verify a Vietnamese legal citation & detect VBHN non-operative references
   * (`POST /v1/law/citations/verify`).
   */
  async verifyCitation(request, { nowMs = Date.now() } = {}) {
    const citedDocNumber = String(request?.cited_doc_number ?? "").trim();
    if (!citedDocNumber) {
      return {
        ok: false,
        status: 400,
        error: { code: "MISSING_CITED_DOC_NUMBER", message: "cited_doc_number is required." },
        data: null,
      };
    }
    const asOfDate = request?.as_of_date
      ? normalizeIsoDate(request.as_of_date)
      : formatVietnamIsoDate(nowMs);
    if (request?.as_of_date && !asOfDate) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_AS_OF_DATE", message: "as_of_date must be YYYY-MM-DD." },
        data: null,
      };
    }
    const body = {
      cited_doc_number: citedDocNumber,
      claim_text: String(request?.claim_text ?? `Customs/FTA statutory verification for ${citedDocNumber}`).trim(),
      as_of_date: asOfDate,
    };

    const vbhn = detectVbhnCitation(citedDocNumber);

    if (this.offline) {
      const fixture = buildOfflineCitationFixture(body);
      return {
        ok: true,
        status: 200,
        error: null,
        data: {
          ...fixture,
          vbhn,
        },
      };
    }

    const res = await fetchJsonStrict(`${this.baseUrl}/citations/verify`, {
      method: "POST",
      headers: this.#authHeaders(),
      body,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: this.getSecretsToRedact(),
      fetchImpl: this.fetchImpl,
    });
    if (!res.ok) return res;
    const normDoc = (s) => String(s ?? "").trim().toUpperCase();
    const citedNorm = normDoc(citedDocNumber);
    const matchingEvidence = (res.data?.evidence_pack?.evidence ?? []).find(
      (ev) => ev && normDoc(ev.doc_number) === citedNorm,
    );
    const evidenceVbhn = matchingEvidence
      ? detectVbhnCitation(
          matchingEvidence.doc_number ?? "",
          matchingEvidence.node_uri ?? "",
          matchingEvidence.doc_type ?? "",
        )
      : { is_vbhn: false, is_reference_only: false, warning_en: null, warning_vi: null };
    const resolvedVbhn = vbhn.is_vbhn ? vbhn : evidenceVbhn;
    return {
      ...res,
      data: {
        ...res.data,
        vbhn: resolvedVbhn,
      },
    };
  }

  /**
   * Evaluate one normalized shipment declaration line item with fail-closed gates.
   */
  async evaluateShipmentLine(line, { nowMs = Date.now(), verifyStatutoryCitations = false, _cache = null } = {}) {
    const findings = [];
    let decision = "ALLOW";
    const addFinding = (severity, code, messageEn, messageVi) => {
      decision = raiseDecision(decision, severity);
      findings.push({
        severity,
        code,
        message_en: messageEn,
        message_vi: messageVi,
      });
    };

    const lineId = String(line?.line_id ?? "LINE-001").trim() || "LINE-001";
    const rawHs = String(line?.hs_code ?? "").trim();
    const hsDigits = normalizeHsCode(rawHs);
    const description = String(line?.description ?? "").trim();
    const originCountry = line?.origin_country ? normalizeCountryCode(line.origin_country) : null;
    const ftaRaw = String(line?.fta_claimed ?? "MFN").trim() || "MFN";
    const ftaRegime = normalizeHsRegime(ftaRaw);
    const coForm = line?.co_form ? String(line.co_form).trim() : null;
    const coNumber = line?.co_number ? String(line.co_number).trim() : null;

    const usedDefaultDate =
      Boolean(line?.declaration_date_from_default) || line?.declaration_date == null;
    const rawDate = line?.declaration_date ?? formatVietnamIsoDate(nowMs);
    const declarationDate = normalizeIsoDate(rawDate);
    const vatRegime = resolveVatStatutoryRegime(declarationDate);

    // 1. Pre-HTTP fail-closed input validation
    if (!hsDigits || hsDigits.length !== 8) {
      addFinding(
        "HOLD",
        "INVALID_HS_CODE",
        `Invalid or non-8-digit Vietnam HS tariff code "${rawHs}". Exact 8-digit national tariff line is required for VNACCS customs duty assessment.`,
        `Mã HS "${rawHs}" không hợp lệ hoặc chưa đủ 8 chữ số. Tờ khai VNACCS yêu cầu mã HS chi tiết 8 chữ số.`,
      );
    }

    if (!declarationDate) {
      addFinding(
        "HOLD",
        "INVALID_DECLARATION_DATE",
        `Invalid declaration_date "${String(rawDate)}". Expected YYYY-MM-DD or DD/MM/YYYY.`,
        `Ngày tờ khai "${String(rawDate)}" không hợp lệ. Yêu cầu định dạng YYYY-MM-DD hoặc DD/MM/YYYY.`,
      );
    } else if (usedDefaultDate) {
      addFinding(
        "WARN",
        "DEFAULT_DECLARATION_DATE_APPLIED",
        `WARN — declaration_date was omitted; defaulted to ${declarationDate}. Provide explicit declaration_date to lock point-in-time tariff & VAT rules.`,
        `CẢNH BÁO (WARN) — Thiếu ngày tờ khai (declaration_date); tạm áp dụng ngày ${declarationDate}. Cần cung cấp ngày tờ khai chính xác để đối chiếu biểu thuế và Luật GTGT theo thời điểm.`,
      );
    }

    if (line?.origin_country && !originCountry) {
      addFinding(
        "HOLD",
        "INVALID_ORIGIN_COUNTRY",
        `Invalid origin_country "${String(line.origin_country)}". Expected ISO 3166-1 alpha-2 country code (e.g. TH, DE, CN, KR, JP).`,
        `Mã nước xuất xứ "${String(line.origin_country)}" không hợp lệ. Yêu cầu mã ISO 2 ký tự (VD: TH, DE, CN, KR, JP).`,
      );
    } else if (!originCountry && ftaRegime && !isPreferentialFtaRegime(ftaRegime)) {
      addFinding(
        "WARN",
        "MISSING_ORIGIN_COUNTRY",
        `WARN — origin_country is blank on ${ftaRegime} line; declare ISO origin country for customs statistical filing and FTA savings comparison.`,
        `CẢNH BÁO (WARN) — Thiếu mã nước xuất xứ (origin_country) trên dòng khai báo ${ftaRegime}; cần bổ sung để hoàn thiện tờ khai hải quan và đối chiếu ưu đãi FTA.`,
      );
    }

    // Resolve CIF value in VND (and verify USD vs VND consistency when both are provided)
    let cifValueVnd = null;
    const rawCifVnd = line?.cif_value_vnd;
    const rawCifUsd = line?.cif_value_usd;
    const usedDefaultFx =
      Boolean(line?.fx_rate_from_default) ||
      (line?.fx_rate_vnd == null && this.defaultFxRateVnd !== undefined);
    const rawFx = line?.fx_rate_vnd ?? this.defaultFxRateVnd;

    if (rawCifVnd !== undefined) {
      if (typeof rawCifVnd !== "number" || !Number.isFinite(rawCifVnd) || rawCifVnd <= 0 || rawCifVnd > MAX_CIF_VALUE) {
        addFinding(
          "HOLD",
          "INVALID_CIF_VALUE",
          `Invalid cif_value_vnd (${String(rawCifVnd)}). Must be a positive finite number.`,
          `Trị giá CIF (VNĐ) không hợp lệ (${String(rawCifVnd)}). Phải là số dương hợp lệ.`,
        );
      } else {
        cifValueVnd = Math.round(rawCifVnd);
      }
      if (rawCifUsd !== undefined) {
        if (typeof rawCifUsd !== "number" || !Number.isFinite(rawCifUsd) || rawCifUsd <= 0 || rawCifUsd > MAX_CIF_VALUE) {
          addFinding(
            "HOLD",
            "INVALID_CIF_VALUE",
            `Invalid cif_value_usd (${String(rawCifUsd)}). Must be a positive finite number.`,
            `Trị giá CIF (USD) không hợp lệ (${String(rawCifUsd)}). Phải là số dương hợp lệ.`,
          );
        } else if (typeof rawFx !== "number" || !Number.isFinite(rawFx) || rawFx < MIN_FX_RATE_VND || rawFx > MAX_FX_RATE_VND) {
          addFinding(
            "HOLD",
            "MISSING_OR_INVALID_FX_RATE",
            `HOLD — Both cif_value_usd and cif_value_vnd were provided without a valid fx_rate_vnd >= ${MIN_FX_RATE_VND} (got ${String(rawFx)}); cannot verify currency consistency.`,
            `TẠM DỪNG (HOLD) — Khai báo đồng thời cif_value_usd và cif_value_vnd nhưng thiếu hoặc sai tỷ giá fx_rate_vnd >= ${MIN_FX_RATE_VND} (${String(rawFx)}); không thể đối chiếu khớp trị giá.`,
          );
        } else if (cifValueVnd !== null) {
          if (usedDefaultFx) {
            addFinding(
              "WARN",
              "DEFAULT_FX_RATE_APPLIED",
              `WARN — Fallback default fx_rate_vnd (${rawFx.toLocaleString("en-US")}) was applied; supply the official customs exchange rate for ${declarationDate ?? "declaration_date"}.`,
              `CẢNH BÁO (WARN) — Đã dùng tỷ giá mặc định (${rawFx.toLocaleString("vi-VN")}); vui lòng cung cấp tỷ giá hải quan chính thức cho ngày ${declarationDate ?? "tờ khai"}.`,
            );
          }
          const expectedVnd = Math.round(rawCifUsd * rawFx);
          const toleranceVnd = Math.max(1000, Math.round(expectedVnd * 0.01));
          if (Math.abs(cifValueVnd - expectedVnd) > toleranceVnd) {
            addFinding(
              "HOLD",
              "CIF_CURRENCY_MISMATCH",
              `HOLD — cif_value_vnd (${cifValueVnd.toLocaleString("en-US")}) conflicts with cif_value_usd * fx_rate_vnd (${expectedVnd.toLocaleString("en-US")} VND). Reconcile invoice currency values before filing.`,
              `TẠM DỪNG (HOLD) — Trị giá cif_value_vnd (${cifValueVnd.toLocaleString("vi-VN")}) mâu thuẫn với cif_value_usd * fx_rate_vnd (${expectedVnd.toLocaleString("vi-VN")} VNĐ). Cần đối chiếu lại trị giá hóa đơn.`,
            );
          }
        }
      }
    } else if (rawCifUsd !== undefined) {
      if (typeof rawCifUsd !== "number" || !Number.isFinite(rawCifUsd) || rawCifUsd <= 0 || rawCifUsd > MAX_CIF_VALUE) {
        addFinding(
          "HOLD",
          "INVALID_CIF_VALUE",
          `Invalid cif_value_usd (${String(rawCifUsd)}). Must be a positive finite number.`,
          `Trị giá CIF (USD) không hợp lệ (${String(rawCifUsd)}). Phải là số dương hợp lệ.`,
        );
      } else if (typeof rawFx !== "number" || !Number.isFinite(rawFx) || rawFx < MIN_FX_RATE_VND || rawFx > MAX_FX_RATE_VND) {
        addFinding(
          "HOLD",
          "MISSING_OR_INVALID_FX_RATE",
          `USD CIF value requires a valid fx_rate_vnd >= ${MIN_FX_RATE_VND} (got ${String(rawFx)}).`,
          `Trị giá CIF theo USD bắt buộc có tỷ giá hải quan fx_rate_vnd >= ${MIN_FX_RATE_VND} hợp lệ (nhận được ${String(rawFx)}).`,
        );
      } else {
        if (usedDefaultFx) {
          addFinding(
            "WARN",
            "DEFAULT_FX_RATE_APPLIED",
            `WARN — Fallback default fx_rate_vnd (${rawFx.toLocaleString("en-US")}) was applied; supply the official customs exchange rate for ${declarationDate ?? "declaration_date"}.`,
            `CẢNH BÁO (WARN) — Đã dùng tỷ giá mặc định (${rawFx.toLocaleString("vi-VN")}); vui lòng cung cấp tỷ giá hải quan chính thức cho ngày ${declarationDate ?? "tờ khai"}.`,
          );
        }
        cifValueVnd = Math.round(rawCifUsd * rawFx);
      }
    } else {
      addFinding(
        "HOLD",
        "MISSING_CIF_VALUE",
        "Missing both cif_value_vnd and cif_value_usd on shipment line.",
        "Thiếu cả cif_value_vnd và cif_value_usd trên dòng hàng.",
      );
    }

    // 2. Validate C/O form & origin eligibility for claimed FTA
    const coValidation = validateCoEligibility({
      ftaClaimed: ftaRaw,
      coForm,
      coNumber,
      originCountry,
    });
    if (coValidation.gate_decision !== "ALLOW") {
      addFinding(
        coValidation.gate_decision,
        coValidation.code,
        coValidation.reason_en,
        coValidation.reason_vi,
      );
    }

    // 3. Lookup HS code & 21-regime tariffs via DOS Legal Core (with per-batch memoization)
    let hsDetail = null;
    if (hsDigits && hsDigits.length === 8 && declarationDate) {
      const hsCacheKey = `${hsDigits}@${declarationDate}`;
      let hsRes;
      if (_cache?.hs?.has(hsCacheKey)) {
        hsRes = _cache.hs.get(hsCacheKey);
      } else {
        hsRes = await this.getHsTariff(hsDigits, { asOf: declarationDate, nowMs });
        if (_cache?.hs) _cache.hs.set(hsCacheKey, hsRes);
      }
      if (!hsRes.ok) {
        const failCode =
          hsRes.status === 404 ? "HS_CODE_NOT_FOUND" : "UPSTREAM_HS_LOOKUP_FAILED";
        addFinding(
          "HOLD",
          failCode,
          `HOLD — Unable to verify HS ${formatHsCode(hsDigits)} tariff schedule: ${hsRes.error?.message ?? "Upstream lookup error"}.`,
          `TẠM DỪNG (HOLD) — Không thể xác minh biểu thuế mã HS ${formatHsCode(hsDigits)}: ${hsRes.error?.message ?? "Lỗi kết nối máy chủ"}.`,
        );
      } else {
        hsDetail = hsRes.data;
      }
    }

    // 4. Compute MFN vs Claimed Regime Duty / SCT / VAT & Best Eligible FTA Delta
    let mfnCalc = null;
    let claimedCalc = null;
    let ftaComparison = null;
    let mfnVsClaimedSavingsVnd = 0;
    let additionalPotentialSavingsVnd = 0;

    if (hsDetail && cifValueVnd !== null) {
      const rates = Array.isArray(hsDetail.rates) ? hsDetail.rates : [];
      const mfnEntry = findRateEntryByRegime(rates, "MFN");
      const vatEntry = findRateEntryByRegime(rates, "VAT");
      const sctEntry = findRateEntryByRegime(rates, "SCT");

      let taxRatesResolved = true;

      let mfnRatePct = null;
      if (mfnEntry && typeof mfnEntry.rate_pct === "number" && Number.isFinite(mfnEntry.rate_pct)) {
        mfnRatePct = mfnEntry.rate_pct;
        if (hasUnresolvedTariffQuota(mfnEntry)) {
          addFinding(
            "HOLD",
            "TARIFF_QUOTA_UNRESOLVED",
            `HOLD — HS ${hsDetail.code_formatted} MFN tariff is subject to tariff-rate quota (in_quota=${String(mfnEntry.in_quota_rate_pct)}%, out_quota=${String(mfnEntry.out_quota_rate_pct)}%); verify MOIT quota license before filing.`,
            `TẠM DỪNG (HOLD) — Thuế suất MFN của mã HS ${hsDetail.code_formatted} thuộc diện hạn ngạch thuế quan (trong hạn ngạch=${String(mfnEntry.in_quota_rate_pct)}%, ngoài hạn ngạch=${String(mfnEntry.out_quota_rate_pct)}%); cần xác minh giấy phép hạn ngạch.`,
          );
        }
      } else {
        taxRatesResolved = false;
        addFinding(
          "HOLD",
          "TAX_RATE_UNRESOLVED",
          `HOLD — HS ${hsDetail.code_formatted} has missing or non-numeric MFN rate (${String(mfnEntry?.rate_text ?? "missing")}). Manual customs tariff verification required.`,
          `TẠM DỪNG (HOLD) — Mã HS ${hsDetail.code_formatted} thiếu thuế suất MFN hoặc thuế suất không phải tỷ lệ phần trăm (${String(mfnEntry?.rate_text ?? "thiếu")}). Cần kiểm tra biểu thuế thủ công.`,
        );
      }

      let vatRatePct = null;
      if (line?.vat_rate_pct !== undefined) {
        if (
          typeof line.vat_rate_pct === "number" &&
          Number.isFinite(line.vat_rate_pct) &&
          line.vat_rate_pct >= 0 &&
          line.vat_rate_pct <= 100
        ) {
          vatRatePct = line.vat_rate_pct;
          if (
            vatEntry &&
            typeof vatEntry.rate_pct === "number" &&
            Number.isFinite(vatEntry.rate_pct) &&
            vatRatePct !== vatEntry.rate_pct
          ) {
            addFinding(
              "WARN",
              "TAX_RATE_OVERRIDE_MISMATCH",
              `WARN — Explicit vat_rate_pct override (${vatRatePct}%) differs from published VAT schedule (${vatEntry.rate_pct}%) for HS ${hsDetail.code_formatted}; confirm statutory reduction/exemption basis.`,
              `CẢNH BÁO (WARN) — Thuế suất GTGT khai đè (${vatRatePct}%) khác với biểu thuế công bố (${vatEntry.rate_pct}%) cho mã HS ${hsDetail.code_formatted}; cần đối chiếu căn cứ giảm/miễn thuế.`,
            );
          } else if (!vatEntry || typeof vatEntry.rate_pct !== "number" || !Number.isFinite(vatEntry.rate_pct)) {
            addFinding(
              "WARN",
              "TAX_RATE_OVERRIDE_UNVERIFIED",
              `WARN — Explicit vat_rate_pct (${vatRatePct}%) was supplied because published VAT rate is unresolved; confirm statutory VAT basis manually.`,
              `CẢNH BÁO (WARN) — Đã dùng thuế suất GTGT khai tay (${vatRatePct}%) do biểu thuế công bố chưa xác định; cần đối chiếu căn cứ pháp lý.`,
            );
          }
        } else {
          taxRatesResolved = false;
          addFinding(
            "HOLD",
            "INVALID_TAX_RATE_OVERRIDE",
            `HOLD — Invalid vat_rate_pct override (${String(line.vat_rate_pct)}); expected finite percentage 0..100.`,
            `TẠM DỪNG (HOLD) — Thuế suất GTGT ghi đè không hợp lệ (${String(line.vat_rate_pct)}); yêu cầu số từ 0 đến 100.`,
          );
        }
      } else if (vatEntry && typeof vatEntry.rate_pct === "number" && Number.isFinite(vatEntry.rate_pct)) {
        vatRatePct = vatEntry.rate_pct;
      } else {
        taxRatesResolved = false;
        addFinding(
          "HOLD",
          "TAX_RATE_UNRESOLVED",
          `HOLD — HS ${hsDetail.code_formatted} has missing or non-numeric VAT rate (${String(vatEntry?.rate_text ?? "missing")}). Provide explicit vat_rate_pct or verify statutory VAT schedule.`,
          `TẠM DỪNG (HOLD) — Mã HS ${hsDetail.code_formatted} thiếu thuế suất GTGT hoặc thuế suất chưa xác định (${String(vatEntry?.rate_text ?? "thiếu")}). Cần kiểm tra hoặc khai báo vat_rate_pct hợp lệ.`,
        );
      }

      let sctRatePct = 0;
      if (line?.sct_rate_pct !== undefined) {
        if (
          typeof line.sct_rate_pct === "number" &&
          Number.isFinite(line.sct_rate_pct) &&
          line.sct_rate_pct >= 0 &&
          line.sct_rate_pct <= 500
        ) {
          sctRatePct = line.sct_rate_pct;
          if (
            sctEntry &&
            typeof sctEntry.rate_pct === "number" &&
            Number.isFinite(sctEntry.rate_pct) &&
            sctRatePct !== sctEntry.rate_pct
          ) {
            addFinding(
              "WARN",
              "TAX_RATE_OVERRIDE_MISMATCH",
              `WARN — Explicit sct_rate_pct override (${sctRatePct}%) differs from published SCT schedule (${sctEntry.rate_pct}%) for HS ${hsDetail.code_formatted}; verify Special Consumption Tax basis.`,
              `CẢNH BÁO (WARN) — Thuế suất TTĐB khai đè (${sctRatePct}%) khác với biểu thuế công bố (${sctEntry.rate_pct}%) cho mã HS ${hsDetail.code_formatted}; cần đối chiếu căn cứ thuế TTĐB.`,
            );
          } else if (!sctEntry || typeof sctEntry.rate_pct !== "number" || !Number.isFinite(sctEntry.rate_pct)) {
            addFinding(
              "WARN",
              "TAX_RATE_OVERRIDE_UNVERIFIED",
              `WARN — Explicit sct_rate_pct (${sctRatePct}%) was supplied because published SCT rate is unresolved; confirm Special Consumption Tax schedule manually.`,
              `CẢNH BÁO (WARN) — Đã dùng thuế suất TTĐB khai tay (${sctRatePct}%) do biểu thuế công bố chưa xác định; cần đối chiếu căn cứ thuế TTĐB.`,
            );
          }
        } else {
          taxRatesResolved = false;
          addFinding(
            "HOLD",
            "INVALID_TAX_RATE_OVERRIDE",
            `HOLD — Invalid sct_rate_pct override (${String(line.sct_rate_pct)}); expected finite percentage 0..500.`,
            `TẠM DỪNG (HOLD) — Thuế suất TTĐB ghi đè không hợp lệ (${String(line.sct_rate_pct)}); yêu cầu số từ 0 đến 500.`,
          );
        }
      } else if (sctEntry) {
        if (typeof sctEntry.rate_pct === "number" && Number.isFinite(sctEntry.rate_pct)) {
          sctRatePct = sctEntry.rate_pct;
        } else {
          taxRatesResolved = false;
          addFinding(
            "HOLD",
            "TAX_RATE_UNRESOLVED",
            `HOLD — HS ${hsDetail.code_formatted} has an unresolved/non-numeric SCT rate (${String(sctEntry.rate_text ?? "null")}). Provide explicit sct_rate_pct or verify Special Consumption Tax rules.`,
            `TẠM DỪNG (HOLD) — Mã HS ${hsDetail.code_formatted} có thuế suất TTĐB chưa xác định (${String(sctEntry.rate_text ?? "null")}). Cần cung cấp sct_rate_pct hợp lệ hoặc xác minh biểu thuế TTĐB.`,
          );
        }
      } else if (SCT_LIABLE_HEADINGS.has(hsDigits.slice(0, 4))) {
        taxRatesResolved = false;
        addFinding(
          "HOLD",
          "TAX_RATE_UNRESOLVED",
          `HOLD — HS ${hsDetail.code_formatted} falls under excisable heading ${hsDigits.slice(0, 4)} but no SCT rate was returned; supply explicit sct_rate_pct or verify Special Consumption Tax rules before filing.`,
          `TẠM DỪNG (HOLD) — Mã HS ${hsDetail.code_formatted} thuộc nhóm hàng chịu thuế TTĐB (${hsDigits.slice(0, 4)}) nhưng không có thuế suất TTĐB trả về; cần cung cấp sct_rate_pct hợp lệ hoặc xác minh biểu thuế TTĐB.`,
        );
      } else {
        addFinding(
          "WARN",
          "SCT_RATE_NOT_RETURNED",
          `WARN — Upstream tariff schedule omitted an explicit SCT row for HS ${hsDetail.code_formatted}; assuming 0% SCT — confirm item is not excisable.`,
          `CẢNH BÁO (WARN) — Biểu thuế trả về không có dòng thuế TTĐB cho mã HS ${hsDetail.code_formatted}; tạm tính 0% TTĐB — cần xác nhận hàng hóa không thuộc diện chịu thuế TTĐB.`,
        );
      }

      if (taxRatesResolved && mfnRatePct !== null && vatRatePct !== null) {
        mfnCalc = computeLandedDutyBreakdown({
          cifValueVnd,
          importDutyRatePct: mfnRatePct,
          sctRatePct,
          vatRatePct,
        });

        if (ftaRegime && isImportDutyRegime(ftaRegime)) {
          const claimedRateEntry = findRateByRegime(rates, ftaRegime);
          if (!claimedRateEntry) {
            addFinding(
              "HOLD",
              "CLAIMED_FTA_RATE_UNAVAILABLE",
              `HOLD — HS ${hsDetail.code_formatted} has no active numeric tariff rate published for claimed regime ${ftaRegime} as of ${declarationDate}. Verify exclusion list or switch to MFN.`,
              `TẠM DỪNG (HOLD) — Mã HS ${hsDetail.code_formatted} không có thuế suất hiệu lực theo biểu thuế ${ftaRegime} tại ngày ${declarationDate}. Kiểm tra danh mục loại trừ hoặc chuyển sang MFN.`,
            );
            claimedCalc = { ...mfnCalc, regime: "MFN_FALLBACK_PREVIEW" };
          } else {
            if (ftaRegime !== "MFN" && hasUnresolvedTariffQuota(claimedRateEntry)) {
              addFinding(
                "HOLD",
                "TARIFF_QUOTA_UNRESOLVED",
                `HOLD — HS ${hsDetail.code_formatted} ${ftaRegime} tariff is subject to tariff-rate quota (in_quota=${String(claimedRateEntry.in_quota_rate_pct)}%, out_quota=${String(claimedRateEntry.out_quota_rate_pct)}%); verify quota allocation before claiming preferential duty.`,
                `TẠM DỪNG (HOLD) — Thuế suất ${ftaRegime} của mã HS ${hsDetail.code_formatted} thuộc diện hạn ngạch thuế quan (trong hạn ngạch=${String(claimedRateEntry.in_quota_rate_pct)}%, ngoài hạn ngạch=${String(claimedRateEntry.out_quota_rate_pct)}%); cần xác minh hạn ngạch trước khi áp thuế ưu đãi.`,
              );
            }
            claimedCalc = {
              ...computeLandedDutyBreakdown({
                cifValueVnd,
                importDutyRatePct: claimedRateEntry.rate_pct,
                sctRatePct,
                vatRatePct,
              }),
              regime: ftaRegime,
              source_doc_uri: claimedRateEntry.source_doc_uri ?? null,
              source_url: claimedRateEntry.source_url ?? null,
            };
            mfnVsClaimedSavingsVnd = mfnCalc.total_tax_vnd - claimedCalc.total_tax_vnd;
            if (claimedCalc.total_tax_vnd > mfnCalc.total_tax_vnd) {
              const excessVnd = claimedCalc.total_tax_vnd - mfnCalc.total_tax_vnd;
              addFinding(
                "WARN",
                "SUBOPTIMAL_HIGHER_THAN_MFN",
                `WARN — Claimed regime ${ftaRegime} (${claimedRateEntry.rate_pct}%) costs ${excessVnd.toLocaleString("en-US")} VND more in total tax than MFN (${mfnRatePct}%). Verify MFN eligibility.`,
                `CẢNH BÁO (WARN) — Biểu thuế khai báo ${ftaRegime} (${claimedRateEntry.rate_pct}%) có tổng thuế cao hơn MFN (${mfnRatePct}%) là ${excessVnd.toLocaleString("vi-VN")} VNĐ. Kiểm tra khả năng áp dụng MFN.`,
              );
            }
          }
        }

        ftaComparison = evaluateFtaAlternatives({
          rates,
          originCountry,
          cifValueVnd,
          sctRatePct,
          vatRatePct,
        });

        const bestFta = ftaComparison.best_eligible_fta;
        const baselineCalc =
          coValidation.ok &&
          !findings.some((f) => f.severity === "HOLD" && f.code === "TARIFF_QUOTA_UNRESOLVED")
            ? claimedCalc
            : mfnCalc;
        if (bestFta && baselineCalc) {
          const potentialDelta = baselineCalc.total_tax_vnd - bestFta.total_tax_vnd;
          if (potentialDelta > 0 && (bestFta.regime !== ftaRegime || !coValidation.ok)) {
            additionalPotentialSavingsVnd = potentialDelta;
            addFinding(
              "WARN",
              "SUBOPTIMAL_FTA_CHOICE",
              `WARN — Suboptimal tariff regime (${ftaRegime}): origin ${originCountry ?? "declared"} qualifies for ${bestFta.regime} at ${bestFta.rate_pct}% (C/O ${bestFta.co_form}), saving an additional ${potentialDelta.toLocaleString("en-US")} VND in total import tax.`,
              `CẢNH BÁO (WARN) — Chưa tối ưu biểu thuế (${ftaRegime}): xuất xứ ${originCountry ?? "khai báo"} có thể áp dụng ${bestFta.regime} thuế suất ${bestFta.rate_pct}% (C/O ${bestFta.co_form}), tiết kiệm thêm ${potentialDelta.toLocaleString("vi-VN")} VNĐ tổng thuế.`,
            );
          }
        }
      }
    }

    // 5. Optional DVCQG TTHC specialized-inspection legal-basis drift check
    let procedureCheck = null;
    if (line?.procedure_code) {
      const procCacheKey = `${line.procedure_code}@${declarationDate ?? ""}`;
      let procRes;
      if (_cache?.procedures?.has(procCacheKey)) {
        procRes = _cache.procedures.get(procCacheKey);
      } else {
        procRes = await this.getProcedure(line.procedure_code, {
          asOfDate: declarationDate ?? undefined,
          nowMs,
        });
        if (_cache?.procedures) _cache.procedures.set(procCacheKey, procRes);
      }
      if (!procRes.ok) {
        addFinding(
          "HOLD",
          "UPSTREAM_TTHC_LOOKUP_FAILED",
          `HOLD — Failed to verify DVCQG TTHC procedure "${line.procedure_code}": ${procRes.error?.message ?? "Upstream error"}.`,
          `TẠM DỪNG (HOLD) — Không thể xác minh TTHC DVCQG "${line.procedure_code}": ${procRes.error?.message ?? "Lỗi máy chủ"}.`,
        );
        procedureCheck = { ok: false, procedure_code: line.procedure_code, error: procRes.error };
      } else {
        procedureCheck = {
          ok: true,
          procedure_code: procRes.data.procedure_code,
          name: procRes.data.name,
          source_url: procRes.data.source_url,
          has_drift_alert: procRes.data.has_drift_alert,
          drift_alerts: procRes.data.drift_alerts,
        };
        if (procRes.data.has_drift_alert) {
          const alertText = procRes.data.drift_alerts
            .map((a) => `${a.doc_number} (${a.drift_severity ?? "drift"})`)
            .join(", ");
          addFinding(
            "WARN",
            "TTHC_LEGAL_BASIS_DRIFT",
            `WARN — DVCQG procedure ${procRes.data.procedure_code} (${procRes.data.name}) has legal-basis drift: ${alertText || "verify latest dossier on DVCQG"}.`,
            `CẢNH BÁO (WARN) — TTHC DVCQG ${procRes.data.procedure_code} (${procRes.data.name}) có cảnh báo lệch căn cứ pháp lý: ${alertText || "cần kiểm tra lại hồ sơ trên DVCQG"}.`,
          );
        }
      }
    }

    // 6. Optional statutory citation / VBHN verification
    let citationCheck = null;
    const docToVerify =
      line?.cited_doc_number ??
      (verifyStatutoryCitations && vatRegime.vat_law ? vatRegime.vat_law : null);
    if (docToVerify) {
      const citCacheKey = `${docToVerify}@${declarationDate ?? ""}`;
      let citRes;
      if (_cache?.citations?.has(citCacheKey)) {
        citRes = _cache.citations.get(citCacheKey);
      } else {
        citRes = await this.verifyCitation(
          {
            cited_doc_number: docToVerify,
            claim_text: `Verify statutory citation ${docToVerify} effective on ${declarationDate ?? "declaration_date"}`,
            as_of_date: declarationDate ?? undefined,
          },
          { nowMs },
        );
        if (_cache?.citations) _cache.citations.set(citCacheKey, citRes);
      }
      if (!citRes.ok) {
        addFinding(
          "HOLD",
          "UPSTREAM_CITATION_VERIFY_FAILED",
          `HOLD — Failed to verify statutory citation "${docToVerify}": ${citRes.error?.message ?? "Upstream error"}.`,
          `TẠM DỪNG (HOLD) — Không thể xác minh trích dẫn pháp lý "${docToVerify}": ${citRes.error?.message ?? "Lỗi máy chủ"}.`,
        );
        citationCheck = { ok: false, cited_doc_number: docToVerify, error: citRes.error };
      } else {
        citationCheck = {
          ok: true,
          cited_doc_number: docToVerify,
          verdict: citRes.data.verdict,
          citation_exists: citRes.data.citation_exists,
          effective_on_date: citRes.data.effective_on_date,
          vbhn: citRes.data.vbhn,
        };
        // Evaluate VBHN non-operative warning independently of expiry / existence HOLD gates
        if (citRes.data.vbhn?.is_vbhn) {
          addFinding(
            "WARN",
            "VBHN_NON_OPERATIVE_REFERENCE",
            citRes.data.vbhn.warning_en,
            citRes.data.vbhn.warning_vi,
          );
        }

        const verdict = String(citRes.data.verdict ?? "").trim().toLowerCase();
        if (
          citRes.data.citation_exists !== true ||
          verdict === "not_found" ||
          verdict === "contradicted" ||
          verdict === "expired" ||
          verdict === "not_yet_effective" ||
          citRes.data.effective_on_date === false ||
          (verdict !== "supported" && verdict !== "partially_supported")
        ) {
          let code;
          if (
            citRes.data.citation_exists !== true ||
            verdict === "not_found" ||
            verdict === "contradicted"
          ) {
            code = "CITED_STATUTE_UNVERIFIED";
          } else if (verdict === "not_yet_effective") {
            code = "CITED_STATUTE_NOT_YET_EFFECTIVE";
          } else if (verdict === "expired") {
            code = "CITED_STATUTE_EXPIRED";
          } else if (citRes.data.effective_on_date === false) {
            code = "CITED_STATUTE_NOT_EFFECTIVE_ON_DATE";
          } else {
            code = "CITED_STATUTE_UNVERIFIED";
          }
          addFinding(
            "HOLD",
            code,
            `HOLD — Cited legal document "${docToVerify}" failed verification (verdict=${verdict || "unknown"}, exists=${String(citRes.data.citation_exists)}, effective=${String(citRes.data.effective_on_date)}) on ${declarationDate}.`,
            `TẠM DỪNG (HOLD) — Văn bản pháp lý viện dẫn "${docToVerify}" không đạt xác minh (verdict=${verdict || "unknown"}, exists=${String(citRes.data.citation_exists)}, effective=${String(citRes.data.effective_on_date)}) vào ngày ${declarationDate}.`,
          );
        } else if (verdict === "partially_supported" || citRes.data.effective_on_date !== true) {
          if (!citRes.data.vbhn?.is_vbhn) {
            addFinding(
              "WARN",
              "CITED_STATUTE_PARTIAL_OR_UNCONFIRMED_DATE",
              `WARN — Cited legal document "${docToVerify}" is only partially supported or lacks a confirmed effective date on ${declarationDate}; verify operative text manually.`,
              `CẢNH BÁO (WARN) — Văn bản pháp lý viện dẫn "${docToVerify}" chỉ được xác minh một phần hoặc chưa xác định rõ hiệu lực vào ngày ${declarationDate}; cần kiểm tra văn bản gốc.`,
            );
          }
        }
      }
    }

    const SAVINGS_BLOCKING_CODES = new Set([
      "TARIFF_QUOTA_UNRESOLVED",
      "CIF_CURRENCY_MISMATCH",
      "INVALID_CIF_VALUE",
      "MISSING_OR_INVALID_FX_RATE",
      "TAX_RATE_UNRESOLVED",
      "CLAIMED_FTA_RATE_UNAVAILABLE",
    ]);
    const savingsEligible =
      coValidation.ok === true &&
      !findings.some((f) => f.severity === "HOLD" && SAVINGS_BLOCKING_CODES.has(f.code));

    return {
      line_id: lineId,
      decision,
      hs_code: hsDigits ?? rawHs,
      hs_code_formatted: hsDigits ? formatHsCode(hsDigits) : rawHs,
      description: description || hsDetail?.description_en || hsDetail?.description_vi || "",
      description_vi: hsDetail?.description_vi ?? null,
      origin_country: originCountry ?? (line?.origin_country || null),
      declaration_date: declarationDate,
      vat_regime: vatRegime,
      fta_claimed: ftaRegime ?? ftaRaw,
      co_form: coForm,
      co_number: coNumber,
      co_validation: coValidation,
      cif_value_usd: typeof rawCifUsd === "number" && Number.isFinite(rawCifUsd) ? rawCifUsd : null,
      fx_rate_vnd: typeof rawFx === "number" && Number.isFinite(rawFx) ? rawFx : null,
      cif_value_vnd: cifValueVnd,
      mfn_calculation: mfnCalc,
      claimed_calculation: claimedCalc,
      savings_eligible: savingsEligible,
      mfn_vs_claimed_savings_vnd: mfnVsClaimedSavingsVnd,
      best_eligible_fta: ftaComparison?.best_eligible_fta ?? null,
      additional_potential_savings_vnd: additionalPotentialSavingsVnd,
      specialized_inspection_note: hsDetail?.specialized_inspection_note ?? null,
      procedure_check: procedureCheck,
      citation_check: citationCheck,
      findings,
    };
  }

  /**
   * Parse and evaluate a full VNACCS / Commercial Invoice CSV or JSON shipment batch.
   */
  async checkBatch(
    input,
    {
      format = "auto",
      defaultFxRateVnd = this.defaultFxRateVnd,
      defaultDeclarationDate = null,
      verifyStatutoryCitations = false,
      nowMs = Date.now(),
    } = {},
  ) {
    const parsed = parseShipmentFeed(input, {
      format,
      defaultFxRateVnd,
      defaultDeclarationDate: defaultDeclarationDate ?? formatVietnamIsoDate(nowMs),
    });

    const results = [];
    const batchCache = { hs: new Map(), procedures: new Map(), citations: new Map() };
    let batchDecision = "ALLOW";
    let allowCount = 0;
    let warnCount = 0;
    let holdCount = 0;
    let totalCifVnd = 0;
    let totalMfnTaxVnd = 0;
    let totalClaimedTaxVnd = 0;
    let totalSavingsVnd = 0;
    let totalHeldIneligibleSavingsVnd = 0;
    let totalAdditionalSavingsVnd = 0;

    for (const line of parsed.lines) {
      const lineResult = await this.evaluateShipmentLine(line, {
        nowMs,
        verifyStatutoryCitations,
        _cache: batchCache,
      });
      results.push(lineResult);
      batchDecision = raiseDecision(batchDecision, lineResult.decision);
      if (lineResult.decision === "HOLD") holdCount += 1;
      else if (lineResult.decision === "WARN") warnCount += 1;
      else allowCount += 1;

      if (typeof lineResult.cif_value_vnd === "number") totalCifVnd += lineResult.cif_value_vnd;
      if (typeof lineResult.mfn_calculation?.total_tax_vnd === "number") {
        totalMfnTaxVnd += lineResult.mfn_calculation.total_tax_vnd;
      }
      const savingsEligible = lineResult.savings_eligible === true;
      if (savingsEligible && typeof lineResult.claimed_calculation?.total_tax_vnd === "number") {
        totalClaimedTaxVnd += lineResult.claimed_calculation.total_tax_vnd;
        totalSavingsVnd += lineResult.mfn_vs_claimed_savings_vnd ?? 0;
      } else if (!savingsEligible && typeof lineResult.mfn_calculation?.total_tax_vnd === "number") {
        totalClaimedTaxVnd += lineResult.mfn_calculation.total_tax_vnd;
        totalHeldIneligibleSavingsVnd += Math.max(0, lineResult.mfn_vs_claimed_savings_vnd ?? 0);
      }
      const hasUnreliableCif = lineResult.findings.some(
        (f) =>
          f.severity === "HOLD" &&
          (f.code === "CIF_CURRENCY_MISMATCH" ||
            f.code === "INVALID_CIF_VALUE" ||
            f.code === "MISSING_OR_INVALID_FX_RATE"),
      );
      if (!hasUnreliableCif) {
        totalAdditionalSavingsVnd += lineResult.additional_potential_savings_vnd ?? 0;
      }
    }

    return {
      ok: true,
      service: "vn-customs-logistics-co-checker",
      version: PACKAGE_VERSION,
      mode: this.offline ? "offline" : "live",
      source_format: parsed.source_format,
      declaration_id: parsed.declaration_id,
      evaluated_at: new Date(nowMs).toISOString(),
      decision: batchDecision,
      supported_regimes_count: HS_TARIFF_REGIMES.length,
      counts: {
        total: results.length,
        allow: allowCount,
        warn: warnCount,
        hold: holdCount,
      },
      totals: {
        total_cif_vnd: totalCifVnd,
        total_mfn_tax_vnd: totalMfnTaxVnd,
        total_claimed_tax_vnd: totalClaimedTaxVnd,
        total_mfn_vs_claimed_savings_vnd: totalSavingsVnd,
        total_held_ineligible_savings_vnd: totalHeldIneligibleSavingsVnd,
        total_additional_potential_savings_vnd: totalAdditionalSavingsVnd,
      },
      lines: results,
      disclaimer: BILINGUAL_DISCLAIMER,
    };
  }
}

export function createVnCustomsCoChecker(config = {}) {
  return new VnCustomsCoChecker(config);
}
