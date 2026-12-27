/**
 * Deterministic offline fixtures for Vietnam E-Commerce Seller Compliance:
 * - HS Code & 21-FTA import tariff schedules (09012110, 33049930, 85171300)
 * - DVCQG TTHC sub-license & #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP
 *   (effective 2025-07-01) legal-basis drift fixtures (`1.001193`, `1.004602`, `2.002043`)
 * - Supplier MST & Law 48/2024/QH15 5,000,000 VND cashless e-invoice risk fixtures
 *
 * @license Apache-2.0
 */

import {
  DECREE_168_2025_EFFECTIVE_DATE,
  LAW_48_2024_CASHLESS_THRESHOLD_VND,
  LAW_48_2024_EFFECTIVE_DATE,
  MODERN_EINVOICE_START_DATE,
  PRE_2025_CASHLESS_THRESHOLD_VND,
} from "./security.mjs";

export const OFFLINE_HS_CODES = Object.freeze({
  "09012110": {
    code: "09012110",
    code_formatted: "0901.21.10",
    level: 8,
    description_vi: "Cà phê đã rang, chưa khử chất cafein — Loại chưa xay",
    description_en: "Coffee, roasted, not decaffeinated — Unground",
    unit_vi: "kg",
    unit_en: "kg",
    breadcrumb: [
      { code: "09", description_vi: "Cà phê, chè, chè Paragoay và các loại gia vị" },
      { code: "0901", description_vi: "Cà phê, đã hoặc chưa rang hoặc khử chất cafein" },
      { code: "090121", description_vi: "Cà phê đã rang, chưa khử chất cafein" },
    ],
    children: [],
    source_doc_uri: "vn/nd/2023/26-nd-cp",
    source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160852",
    rates: [
      {
        regime: "MFN",
        rate_pct: 15,
        rate_text: "15%",
        co_form: null,
        source_doc_uri: "vn/nd/2023/26-nd-cp",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160852",
        valid_range: ["2023-07-15", null],
        notes: "Preferential MFN import tariff under Decree 26/2023/NĐ-CP.",
      },
      {
        regime: "NORMAL",
        rate_pct: 22.5,
        rate_text: "22.5%",
        co_form: null,
        source_doc_uri: "vn/nd/2023/26-nd-cp",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160852",
        valid_range: ["2023-07-15", null],
        notes: "Ordinary import tariff (150% of MFN).",
      },
      {
        regime: "VAT",
        rate_pct: 10,
        rate_text: "10%",
        co_form: null,
        source_doc_uri: "vn/luat/2024/48-2024-qh15",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=170000",
        valid_range: ["2025-07-01", null],
        notes: "Statutory VAT rate; verify temporary 8% VAT reduction resolution if active.",
      },
      {
        regime: "SCT",
        rate_pct: 0,
        rate_text: "0%",
        co_form: null,
        source_doc_uri: "vn/luat/2008/27-2008-qh12",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=12811",
        valid_range: ["2009-04-01", null],
        notes: "Not subject to Special Consumption Tax.",
      },
      {
        regime: "ATIGA",
        rate_pct: 0,
        rate_text: "0%",
        co_form: "Form D",
        source_doc_uri: "vn/nd/2022/126-nd-cp",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158600",
        valid_range: ["2022-12-30", "2027-12-31"],
        notes: "Requires valid ASEAN C/O Form D.",
      },
      {
        regime: "EVFTA",
        rate_pct: 0,
        rate_text: "0%",
        co_form: "EUR.1 / REX",
        source_doc_uri: "vn/nd/2022/116-nd-cp",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158585",
        valid_range: ["2022-12-30", "2027-12-31"],
        notes: "Requires EU C/O EUR.1 or REX self-certification.",
      },
      {
        regime: "CPTPP",
        rate_pct: 0,
        rate_text: "0%",
        co_form: "CPTPP C/O",
        source_doc_uri: "vn/nd/2022/115-nd-cp",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158580",
        valid_range: ["2022-12-30", "2027-12-31"],
        notes: "Requires CPTPP Certificate of Origin.",
      },
      {
        regime: "ACFTA",
        rate_pct: 0,
        rate_text: "0%",
        co_form: "Form E",
        source_doc_uri: "vn/nd/2022/118-nd-cp",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158590",
        valid_range: ["2022-12-30", "2027-12-31"],
        notes: "Requires ASEAN-China C/O Form E.",
      },
      {
        regime: "RCEP",
        rate_pct: 5,
        rate_text: "5%",
        co_form: "RCEP C/O",
        source_doc_uri: "vn/nd/2022/129-nd-cp",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158610",
        valid_range: ["2022-12-30", "2027-12-31"],
        notes: "Requires RCEP Certificate of Origin.",
      },
    ],
  },
  "33049930": {
    code: "33049930",
    code_formatted: "3304.99.30",
    level: 8,
    description_vi: "Kem dưỡng da mặt và kem dưỡng da khác",
    description_en: "Other face and skin creams and lotions",
    unit_vi: "kg",
    unit_en: "kg",
    breadcrumb: [
      { code: "33", description_vi: "Tinh dầu và các chất tựa nhựa; nước hoa, mỹ phẩm" },
      { code: "3304", description_vi: "Mỹ phẩm hoặc các chế phẩm để trang điểm và chăm sóc da" },
      { code: "330499", description_vi: "Loại khác" },
    ],
    children: [],
    source_doc_uri: "vn/nd/2023/26-nd-cp",
    source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160852",
    rates: [
      {
        regime: "MFN",
        rate_pct: 20,
        rate_text: "20%",
        co_form: null,
        source_doc_uri: "vn/nd/2023/26-nd-cp",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160852",
        valid_range: ["2023-07-15", null],
        notes: "Cosmetics require Ministry of Health product notification (Phiếu công bố mỹ phẩm) before customs clearance.",
      },
      {
        regime: "VAT",
        rate_pct: 10,
        rate_text: "10%",
        co_form: null,
        source_doc_uri: "vn/luat/2024/48-2024-qh15",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=170000",
        valid_range: ["2025-07-01", null],
        notes: "Standard 10% VAT rate.",
      },
      {
        regime: "SCT",
        rate_pct: 0,
        rate_text: "0%",
        co_form: null,
        source_doc_uri: "vn/luat/2008/27-2008-qh12",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=12811",
        valid_range: ["2009-04-01", null],
        notes: "Not subject to Special Consumption Tax.",
      },
      {
        regime: "ATIGA",
        rate_pct: 0,
        rate_text: "0%",
        co_form: "Form D",
        source_doc_uri: "vn/nd/2022/126-nd-cp",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158600",
        valid_range: ["2022-12-30", "2027-12-31"],
        notes: "Requires ASEAN C/O Form D + MoH Cosmetic Notification.",
      },
      {
        regime: "AKFTA",
        rate_pct: 0,
        rate_text: "0%",
        co_form: "Form AK",
        source_doc_uri: "vn/nd/2022/119-nd-cp",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158592",
        valid_range: ["2022-12-30", "2027-12-31"],
        notes: "Requires ASEAN-Korea C/O Form AK for K-beauty imports.",
      },
      {
        regime: "EVFTA",
        rate_pct: 0,
        rate_text: "0%",
        co_form: "EUR.1 / REX",
        source_doc_uri: "vn/nd/2022/116-nd-cp",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158585",
        valid_range: ["2022-12-30", "2027-12-31"],
        notes: "Requires EU C/O EUR.1 or REX self-certification.",
      },
      {
        regime: "ACFTA",
        rate_pct: 0,
        rate_text: "0%",
        co_form: "Form E",
        source_doc_uri: "vn/nd/2022/118-nd-cp",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158590",
        valid_range: ["2022-12-30", "2027-12-31"],
        notes: "Requires ASEAN-China C/O Form E.",
      },
    ],
  },
  "85171300": {
    code: "85171300",
    code_formatted: "8517.13.00",
    level: 8,
    description_vi: "Điện thoại thông minh (Smartphones)",
    description_en: "Smartphones",
    unit_vi: "chiếc",
    unit_en: "piece",
    breadcrumb: [
      { code: "85", description_vi: "Máy điện và thiết bị điện" },
      { code: "8517", description_vi: "Bộ điện thoại, kể cả điện thoại thông minh" },
      { code: "851713", description_vi: "Điện thoại thông minh" },
    ],
    children: [],
    source_doc_uri: "vn/nd/2023/26-nd-cp",
    source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160852",
    rates: [
      {
        regime: "MFN",
        rate_pct: 0,
        rate_text: "0%",
        co_form: null,
        source_doc_uri: "vn/nd/2023/26-nd-cp",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160852",
        valid_range: ["2023-07-15", null],
        notes: "0% MFN duty; verify MIC conformity certification (Chứng nhận hợp quy).",
      },
      {
        regime: "VAT",
        rate_pct: 10,
        rate_text: "10%",
        co_form: null,
        source_doc_uri: "vn/luat/2024/48-2024-qh15",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=170000",
        valid_range: ["2025-07-01", null],
        notes: "Standard 10% VAT rate.",
      },
      {
        regime: "ATIGA",
        rate_pct: 0,
        rate_text: "0%",
        co_form: "Form D",
        source_doc_uri: "vn/nd/2022/126-nd-cp",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158600",
        valid_range: ["2022-12-30", "2027-12-31"],
        notes: "0% under ATIGA with Form D.",
      },
    ],
  },
});

/**
 * Deterministic offline HS/FTA import duty and landed-cost calculator.
 */
export function calculateOfflineHsTariff(request, defaultAsOfDate) {
  const entry = OFFLINE_HS_CODES[request.hs_code];
  if (!entry) {
    return null;
  }

  const regime = request.regime || "MFN";
  if (regime === "VAT" || regime === "SCT" || regime === "EXPORT") {
    throw new Error(
      `Regime "${regime}" is not an import duty schedule; choose MFN, NORMAL, or a preferential FTA.`
    );
  }
  const importDutyRates = entry.rates.filter(
    (r) => r.regime !== "VAT" && r.regime !== "SCT" && r.regime !== "EXPORT"
  );
  const dutyRateEntry =
    importDutyRates.find((r) => r.regime === regime) ||
    importDutyRates.find((r) => r.regime === "MFN");
  const vatRateEntry = entry.rates.find((r) => r.regime === "VAT");
  const sctRateEntry = entry.rates.find((r) => r.regime === "SCT");

  const currency = request.currency || "VND";
  const exchangeRateVnd =
    currency === "USD" ? request.exchange_rate_vnd : request.exchange_rate_vnd ?? null;
  const cifValueVnd =
    currency === "USD"
      ? Math.round(request.cif_value * exchangeRateVnd)
      : Math.round(request.cif_value);

  const importDutyRatePct = dutyRateEntry?.rate_pct ?? 0;
  const sctRatePct = request.sct_rate_pct ?? sctRateEntry?.rate_pct ?? 0;
  const vatRatePct = request.vat_rate_pct ?? vatRateEntry?.rate_pct ?? 10;

  const importDutyVnd = Math.round((cifValueVnd * importDutyRatePct) / 100);
  const sctBaseVnd = cifValueVnd + importDutyVnd;
  const sctVnd = Math.round((sctBaseVnd * sctRatePct) / 100);
  const vatBaseVnd = cifValueVnd + importDutyVnd + sctVnd;
  const vatVnd = Math.round((vatBaseVnd * vatRatePct) / 100);
  const totalTaxVnd = importDutyVnd + sctVnd + vatVnd;
  const landedCostVnd = cifValueVnd + totalTaxVnd;

  return {
    hs_code: entry.code,
    code_formatted: entry.code_formatted,
    description_vi: entry.description_vi,
    description_en: entry.description_en,
    regime: dutyRateEntry?.regime || regime,
    co_form: dutyRateEntry?.co_form ?? null,
    as_of: request.as_of || defaultAsOfDate,
    cif_value: request.cif_value,
    currency,
    exchange_rate_vnd: exchangeRateVnd,
    cif_value_vnd: cifValueVnd,
    import_duty_rate_pct: importDutyRatePct,
    import_duty_rate_text: `${importDutyRatePct}%`,
    import_duty_vnd: importDutyVnd,
    sct_rate_pct: sctRatePct,
    sct_vnd: sctVnd,
    vat_rate_pct: vatRatePct,
    vat_rate_text: `${vatRatePct}%`,
    vat_vnd: vatVnd,
    total_tax_vnd: totalTaxVnd,
    landed_cost_vnd: landedCostVnd,
    source_doc_uri: dutyRateEntry?.source_doc_uri || entry.source_doc_uri,
    source_url: dutyRateEntry?.source_url || entry.source_url,
    notes: dutyRateEntry?.notes || null,
  };
}

/**
 * Offline DVCQG Administrative Procedure (TTHC) fixtures including #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP drift.
 */
export function getOfflineProcedure(codeOrSlug, asOfDate) {
  const normalized = String(codeOrSlug || "").trim();
  const isPostDecree168 = asOfDate >= DECREE_168_2025_EFFECTIVE_DATE;

  if (normalized === "1.001193") {
    return {
      procedure_code: "1.001193",
      slug: "1-001193",
      name: "Đăng ký thành lập doanh nghiệp tư nhân",
      promulgating_agency_name: "Bộ Tài chính",
      executing_agencies: "Phòng Đăng ký kinh doanh - Sở Tài chính cấp tỉnh",
      decision_number: "2354/QĐ-BTC",
      is_ministry: false,
      is_province: true,
      is_ward: false,
      is_full_process: true,
      is_offline_only: false,
      as_of_date: asOfDate,
      source_url:
        "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
      execution_methods: [
        {
          submission_method: "Trực tuyến toàn trình qua Cổng Thông tin quốc gia về đăng ký doanh nghiệp",
          processing_time: "03",
          processing_time_unit: "Ngày làm việc",
          fees: [
            {
              type: "Lệ phí đăng ký doanh nghiệp",
              value: "0",
              currency_name: "VNĐ",
              description: "Miễn lệ phí khi nộp hồ sơ qua mạng thông tin điện tử",
            },
          ],
        },
      ],
      execution_cases: [
        {
          case_name: "Đăng ký mới doanh nghiệp tư nhân",
          profile_components: [
            {
              name: "Giấy đề nghị đăng ký doanh nghiệp",
              original_qty: 1,
              copy_qty: 0,
              required: true,
            },
            {
              name: "Bản sao giấy tờ pháp lý của chủ doanh nghiệp tư nhân",
              original_qty: 0,
              copy_qty: 1,
              required: true,
            },
          ],
        },
      ],
      legal_basis_count: 2,
      linked_legal_basis_count: 2,
      has_drift_alert: false,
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
          doc_number: "168/2025/NĐ-CP",
          doc_uri: "vn/nd/2025/168-nd-cp",
          linked_doc_title: "Nghị định 168/2025/NĐ-CP về đăng ký doanh nghiệp (thay thế 01/2021/NĐ-CP từ 2025-07-01)",
          effectiveness_status: isPostDecree168 ? "effective" : "not_yet_effective",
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
      name: "Đăng ký hoạt động chi nhánh, văn phòng đại diện / địa điểm kinh doanh TMĐT",
      promulgating_agency_name: "Bộ Tài chính",
      executing_agencies: "Phòng Đăng ký kinh doanh cấp tỉnh",
      decision_number: "2354/QĐ-BTC",
      is_ministry: false,
      is_province: true,
      is_ward: false,
      is_full_process: true,
      is_offline_only: false,
      as_of_date: asOfDate,
      source_url:
        "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
      execution_methods: [
        {
          submission_method: "Trực tuyến toàn trình trên DVCQG / Đăng ký kinh doanh",
          processing_time: "03",
          processing_time_unit: "Ngày làm việc",
          fees: [
            {
              type: "Lệ phí đăng ký địa điểm kinh doanh",
              value: "0",
              currency_name: "VNĐ",
              description: "Miễn lệ phí nộp trực tuyến",
            },
          ],
        },
      ],
      execution_cases: [
        {
          case_name: "Thông báo lập địa điểm kinh doanh / kho hàng TMĐT",
          profile_components: [
            {
              name: "Thông báo lập địa điểm kinh doanh / chi nhánh",
              original_qty: 1,
              copy_qty: 0,
              required: true,
            },
          ],
        },
      ],
      legal_basis_count: 2,
      linked_legal_basis_count: 2,
      has_drift_alert: false,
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
          doc_number: "168/2025/NĐ-CP",
          doc_uri: "vn/nd/2025/168-nd-cp",
          linked_doc_title: "Nghị định 168/2025/NĐ-CP về đăng ký doanh nghiệp",
          effectiveness_status: isPostDecree168 ? "effective" : "not_yet_effective",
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
      name: "Đăng ký thành lập công ty cổ phần (mẫu cảnh báo trôi căn cứ pháp lý #545)",
      promulgating_agency_name: "Bộ Tài chính",
      executing_agencies: "Phòng Đăng ký kinh doanh - Sở Tài chính cấp tỉnh",
      decision_number: "1523/QĐ-BKHĐT",
      is_ministry: false,
      is_province: true,
      is_ward: false,
      is_full_process: true,
      is_offline_only: false,
      as_of_date: asOfDate,
      source_url: `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${encodeURIComponent(normalized)}`,
      execution_methods: [
        {
          submission_method: "Trực tuyến toàn trình hoặc trực tiếp tại Bộ phận Một cửa",
          processing_time: "03",
          processing_time_unit: "Ngày làm việc",
          fees: [
            {
              type: "Lệ phí đăng ký doanh nghiệp",
              value: "50,000",
              currency_name: "VNĐ",
              description: "Miễn phí khi nộp hồ sơ trực tuyến",
            },
          ],
        },
      ],
      execution_cases: [
        {
          case_name: "Đăng ký thành lập mới công ty cổ phần bán hàng TMĐT",
          profile_components: [
            {
              name: "Giấy đề nghị đăng ký doanh nghiệp",
              original_qty: 1,
              copy_qty: 0,
              required: true,
            },
            {
              name: "Điều lệ công ty và Danh sách cổ đông sáng lập",
              original_qty: 1,
              copy_qty: 0,
              required: true,
            },
          ],
        },
      ],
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
            ? "[expired] 01/2021/NĐ-CP: Decree 01/2021/NĐ-CP expired and was superseded by Decree 168/2025/NĐ-CP effective 2025-07-01; verify updated dossier templates on DVCQG."
            : null,
          superseded_by: {
            doc_number: "168/2025/NĐ-CP",
            doc_uri: "vn/nd/2025/168-nd-cp",
            effective_date: DECREE_168_2025_EFFECTIVE_DATE,
          },
        },
      ],
    };
  }

  return null;
}

const DEFAULT_OFFICIAL_DEEP_LINKS = Object.freeze({
  gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
  gdt_invoice_risk_lookup: "https://tracuuhoadon.gdt.gov.vn/",
  gdt_public_disclosure: "https://www.gdt.gov.vn/",
});

const DEFAULT_COVERAGE_DISCLAIMERS = Object.freeze([
  "DOS Legal Core aggregates public Vietnamese tax/regulatory bulletins only; absence of an adverse record is NOT a guarantee of tax authority approval.",
  "Always verify the original e-invoice XML/tax-authority code directly on https://tracuuhoadon.gdt.gov.vn/ and taxpayer status on https://tracuunnt.gdt.gov.vn/.",
]);

/**
 * Offline supplier MST business risk lookup fixture (`POST /v1/law/risk/lookup`).
 */
export function getOfflineBusinessRisk(taxCode) {
  if (taxCode === "0312345678") {
    return {
      tax_code: "0312345678",
      overall_status: "adverse_bulletin_recorded",
      entity_profile: {
        taxpayer_name: "CÔNG TY TNHH MẪU CẢNH BÁO RỦI RO (OFFLINE FIXTURE)",
        taxpayer_status: "ceased",
        tax_status_code: "03",
        tax_status_verbatim: "NNT ngừng hoạt động nhưng chưa hoàn thành thủ tục chấm dứt hiệu lực MST",
        degraded: false,
      },
      confirmed_signals: [
        {
          notice_type: "tax_abandoned_address",
          notice_number: "TB-2026-00412/CCT",
          issuing_authority: "Chi cục Thuế khu vực II",
          effective_from: "2026-01-10",
          effective_to: null,
          severity: "high",
          is_active: true,
          source_url: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
        },
      ],
      upcoming_notices: [],
      fuzzy_candidates: [],
      official_deep_links: { ...DEFAULT_OFFICIAL_DEEP_LINKS },
      coverage_disclaimers: [...DEFAULT_COVERAGE_DISCLAIMERS],
    };
  }

  if (taxCode === "0109999999") {
    return {
      tax_code: "0109999999",
      overall_status: "not_found",
      entity_profile: null,
      confirmed_signals: [],
      upcoming_notices: [],
      fuzzy_candidates: [],
      official_deep_links: { ...DEFAULT_OFFICIAL_DEEP_LINKS },
      coverage_disclaimers: [...DEFAULT_COVERAGE_DISCLAIMERS],
    };
  }

  return {
    tax_code: taxCode,
    overall_status: "no_adverse_record",
    entity_profile: {
      taxpayer_name: "CÔNG TY TNHH NHÀ CUNG CẤP HỢP LỆ MẪU (OFFLINE FIXTURE)",
      taxpayer_status: "active",
      tax_status_code: "00",
      tax_status_verbatim: "NNT đang hoạt động (đã được cấp GCN ĐKT)",
      degraded: false,
    },
    confirmed_signals: [],
    upcoming_notices: [],
    fuzzy_candidates: [],
    official_deep_links: { ...DEFAULT_OFFICIAL_DEEP_LINKS },
    coverage_disclaimers: [...DEFAULT_COVERAGE_DISCLAIMERS],
  };
}

/**
 * Offline point-in-time supplier e-invoice risk & Law 48/2024/QH15 5,000,000 VND cashless gate.
 */
export function getOfflineInvoiceRisk({
  tax_code: taxCode,
  invoice_date: invoiceDate,
  invoice_amount_vnd: invoiceAmountVnd,
  same_day_total_vnd: sameDayTotalVnd,
  invoice_type: invoiceType = "vat_einvoice",
}) {
  const businessRisk = getOfflineBusinessRisk(taxCode);
  const warnings = [];

  if (invoiceDate < MODERN_EINVOICE_START_DATE) {
    warnings.push(
      "OUT_OF_MODERN_EINVOICE_WINDOW: Mandatory e-invoicing under Decree 123/2020/NĐ-CP took full effect on 2022-07-01. Perform manual legacy invoice verification."
    );
  }

  const isLaw48Regime = invoiceDate >= LAW_48_2024_EFFECTIVE_DATE;
  const thresholdVnd = isLaw48Regime
    ? LAW_48_2024_CASHLESS_THRESHOLD_VND
    : PRE_2025_CASHLESS_THRESHOLD_VND;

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

  const applicableRegime =
    invoiceDate < MODERN_EINVOICE_START_DATE
      ? null
      : {
          regime_label: isLaw48Regime
            ? "Law 48/2024/QH15 (VAT Law 2024 — 5,000,000 VND cashless threshold effective 2025-07-01)"
            : "Pre-2025-07-01 VAT Law regime (20,000,000 VND cashless threshold)",
          gate4_approved: true,
          cashless_threshold_vnd: thresholdVnd,
          cashless_proof_required: cashlessProofRequired,
        };

  let temporalVerdict = "no_notice_recorded_verify_directly";
  let triggeringNotices = [];
  let earliestSubsequentDate = null;

  if (taxCode === "0312345678") {
    if (invoiceDate >= "2026-01-10") {
      temporalVerdict = "issued_during_adverse_notice_window";
      triggeringNotices = [
        {
          notice_type: "tax_abandoned_address",
          notice_number: "TB-2026-00412/CCT",
          issuing_authority: "Chi cục Thuế khu vực II",
          effective_from: "2026-01-10",
          effective_to: null,
          source_url: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
        },
      ];
    } else {
      temporalVerdict = "issued_before_notice";
      earliestSubsequentDate = "2026-01-10";
    }
  } else if (taxCode === "0109999999") {
    temporalVerdict = "seller_not_found";
  }

  if (cashlessProofRequired === "mandatory" && isLaw48Regime) {
    warnings.push(
      `Law 48/2024/QH15 cashless payment proof is MANDATORY (amount/same-day total >= ${LAW_48_2024_CASHLESS_THRESHOLD_VND.toLocaleString("en-US")} VND effective 2025-07-01). Retain bank transfer slip / non-cash voucher for VAT input deduction.`
    );
  }

  return {
    tax_code: taxCode,
    invoice_date: invoiceDate,
    invoice_type: invoiceType,
    temporal_verdict: temporalVerdict,
    applicable_regime: applicableRegime,
    earliest_subsequent_adverse_notice_date: earliestSubsequentDate,
    triggering_notices: triggeringNotices,
    statutory_citations: [
      {
        node_uri: "vn/luat/2024/48-2024-qh15",
        doc_number: "48/2024/QH15",
        heading: "Luật Thuế giá trị gia tăng 2024 (hiệu lực 2025-07-01 — ngưỡng chứng từ thanh toán không dùng tiền mặt 5.000.000 VNĐ)",
      },
      invoiceDate >= "2026-07-01"
        ? {
            node_uri: "vn/nd/2026/254-nd-cp",
            doc_number: "254/2026/NĐ-CP",
            heading:
              "Nghị định 254/2026/NĐ-CP quy định về hóa đơn, chứng từ (thay thế NĐ 123/2020/NĐ-CP & 70/2025/NĐ-CP từ 2026-07-01; ngoại lệ chuyển tiếp biên lai giấy Điều 44(2) đến 2026-12-31)",
          }
        : {
            node_uri: "vn/nd/2020/123-nd-cp",
            doc_number: "123/2020/NĐ-CP",
            heading: "Nghị định 123/2020/NĐ-CP quy định về hóa đơn, chứng từ",
          },
      {
        node_uri: "vn/nd/2020/125-nd-cp",
        doc_number: "125/2020/NĐ-CP",
        heading: "Nghị định 125/2020/NĐ-CP xử phạt vi phạm hành chính về thuế, hóa đơn",
      },
    ],
    explanatory_dossier_checklist: [
      {
        item_code: "CONTRACT_PO",
        title_vi: "Hợp đồng kinh tế / Đơn đặt hàng / Xác nhận đơn hàng trên sàn TMĐT",
        required_level: "mandatory",
        notes_vi: "Đối chiếu tên hàng hóa, số lượng, đơn giá khớp hóa đơn điện tử.",
      },
      {
        item_code: "CASHLESS_PAYMENT_PROOF",
        title_vi: "Chứng từ thanh toán không dùng tiền mặt (UNC ngân hàng / ví thanh toán hợp lệ)",
        required_level: cashlessProofRequired === "mandatory" ? "mandatory" : "conditional",
        notes_vi:
          "Bắt buộc từ 01/07/2025 đối với hóa đơn hoặc tổng hóa đơn cùng ngày từ 5.000.000 VNĐ theo Luật 48/2024/QH15.",
      },
      {
        item_code: "WAREHOUSE_DELIVERY",
        title_vi: "Phiếu xuất kho, biên bản giao nhận hàng hóa và vận đơn (Shopee/TikTok Shop/Lazada/3PL)",
        required_level: "mandatory",
        notes_vi: "Chứng minh giao dịch mua bán có thực khi giải trình với cơ quan thuế.",
      },
    ],
    warnings,
    business_risk_summary: businessRisk,
  };
}
