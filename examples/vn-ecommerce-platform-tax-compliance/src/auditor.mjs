/**
 * Zero-dependency Vietnam E-Commerce Platform & Household Seller Tax (Decree 117/2025/NĐ-CP)
 * Compliance Engine (`examples/vn-ecommerce-platform-tax-compliance/src/auditor.mjs`).
 *
 * Audits:
 * 1. E-commerce marketplace seller settlement batches (RFC 4180 CSV & JSON: Shopee, TikTok Shop, Lazada)
 * 2. Platform & seller tax/consumer protection policies (`.md`, `.txt`)
 *
 * Canonical DOS Legal Core REST v1 endpoints (`https://api.dos.ai/v1/law`):
 * - `POST /v1/law/citations/verify`
 * - `POST /v1/law/effectiveness`
 * - `POST /v1/law/risk/lookup`
 * - `POST /v1/law/compliance/impact` (server-bound tenant identity via Bearer token only)
 *
 * Statutory coverage (point-in-time `as_of_date`, `Asia/Ho_Chi_Minh`):
 * - Platform VAT & PIT withholding: Decree `117/2025/NĐ-CP` (`2025-07-01`..`2026-06-30`) -> replaced on
 *   `2026-07-01` by Tax Administration Decree `252/2026/NĐ-CP` (Art. 74(3)(a)-(b),(d) replacing `126/2020/NĐ-CP`,
 *   `91/2022/NĐ-CP`, `117/2025/NĐ-CP`; Ch. III Arts. 43–46 & Art. 44(2)(b) highest-rate fallback, guiding Law `108/2025/QH15`)
 * - E-Commerce governance: Decree `52/2013/NĐ-CP` amended by `85/2021/NĐ-CP` (through `2026-06-30`) -> replaced on
 *   `2026-07-01` by E-Commerce Law `122/2025/QH15` & Decree `248/2026/NĐ-CP` (with Art. 53 transition through `2027-06-30`
 *   for platforms/websites/apps confirmed or registered before `2026-07-01`)
 * - Consumer Protection Law `19/2023/QH15` (`2024-07-01`, replacing `59/2010/QH12`)
 * - VAT Law `48/2024/QH15` & Decree `181/2025/NĐ-CP` (`2025-07-01`, `5,000,000 VND` cashless threshold)
 * - E-Invoice Decrees `123/2020/NĐ-CP` -> `70/2025/NĐ-CP` (`2025-06-01`) -> `254/2026/NĐ-CP` (`2026-07-01`)
 * - Tax Administration Law `108/2025/QH15` Art. 52 (`2026-01-01` HKD declaration/e-invoice transition; general cutover `2026-07-01` replacing `38/2019/QH14`)
 * - `#545` Enterprise Registration Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` (`2025-07-01`)
 * - VBHN (*Văn bản hợp nhất*) non-operative primary-source separation
 *
 * @license Apache-2.0
 */

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { extname } from "node:path";
import { parseSettlementFeed } from "./parser.mjs";
import {
  BILINGUAL_DISCLAIMER,
  buildLuatAppUriUrl,
  DEFAULT_DOS_LAW_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  fetchJsonStrict,
  formatVietnamIsoDate,
  isConsolidatedVbhn,
  MAX_BATCH_ROWS,
  MAX_DOCUMENT_BYTES,
  normalizeIsoDate,
  normalizeSellerTaxCode,
  PACKAGE_VERSION,
  partitionOperativeAndVbhn,
  redactSecrets,
  resolveSafeWorkspacePath,
  sanitizeOfficialLegalUrl,
  TOOL_NAME,
  validateCanonicalUri,
  validateCanonicalUriSyntax,
  validateDosLawBaseUrl,
  validateIsoDate,
  validateVietnamCccd,
  validateVietnamMst,
  VBHN_WARNING,
} from "./security.mjs";

export * from "./security.mjs";
export * from "./parser.mjs";

// ---------------------------------------------------------------------------
// Statutory cutover dates, thresholds & Decree 117/2025/NĐ-CP rate schedule
// ---------------------------------------------------------------------------

export const CONSUMER_LAW_19_2023_EFFECTIVE_DATE = "2024-07-01";
export const DECREE_70_2025_EFFECTIVE_DATE = "2025-06-01";
export const DECREE_117_2025_EFFECTIVE_DATE = "2025-07-01";
export const LAW_48_2024_EFFECTIVE_DATE = "2025-07-01";
export const DECREE_168_2025_EFFECTIVE_DATE = "2025-07-01";
export const LAW_108_2025_HKD_EFFECTIVE_DATE = "2026-01-01"; // Art. 52 HKD declaration & e-invoice transition
export const LAW_108_2025_EFFECTIVE_DATE = "2026-07-01"; // General cutover replacing Law 38/2019/QH14
export const LAW_122_2025_EFFECTIVE_DATE = "2026-07-01"; // E-Commerce Law 122/2025/QH15 (passed 2025-12-10)
export const DECREE_248_2026_EFFECTIVE_DATE = "2026-07-01"; // E-Commerce Decree 248/2026/NĐ-CP (repealing 52/2013 & 85/2021)
export const DECREE_248_2026_ART53_TRANSITION_END_DATE = "2027-06-30"; // Art. 53 transition for pre-2026-07-01 MOIT confirmations
export const DECREE_252_2026_EFFECTIVE_DATE = "2026-07-01"; // Tax Admin Decree 252/2026/NĐ-CP (Art. 74(3) replacing 117/2025, 126/2020, 91/2022)
export const DECREE_254_2026_EFFECTIVE_DATE = "2026-07-01";

export const LAW_48_2024_CASHLESS_THRESHOLD_VND = 5_000_000;
export const PRE_2025_CASHLESS_THRESHOLD_VND = 20_000_000;
export const HKD_EINVOICE_POS_REVENUE_THRESHOLD_VND = 1_000_000_000;
export const MAX_LIVE_REQUESTS_PER_AUDIT = MAX_BATCH_ROWS * 2 + 20;

export const SEVERITY_RANK = Object.freeze({
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  none: 0,
});

export const SELLER_TYPES = Object.freeze([
  "household_business",
  "individual",
  "corporate",
]);

export const RESIDENCY_STATUSES = Object.freeze(["resident", "non_resident"]);

export const SUPPLY_CATEGORIES = Object.freeze([
  "goods",
  "services",
  "transport_or_attached_services",
]);

/**
 * Platform VAT & PIT withholding rates for household businesses and individuals selling on
 * payment-enabled e-commerce platforms:
 * - `2025-07-01`..`2026-06-30`: Decree `117/2025/NĐ-CP` (Art. 5)
 * - From `2026-07-01`: Decree `252/2026/NĐ-CP` (Ch. III, Arts. 43–46, guiding Law `108/2025/QH15`),
 *   referencing applicable % rates under current VAT/PIT/CIT laws (resident individual:
 *   goods 1%+0.5%=1.5%, services 5%+2%=7%, transport/attached 3%+1.5%=4.5%).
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
 * Decree `252/2026/NĐ-CP` Art. 44(2)(b) (effective `2026-07-01`) highest-rate fallback:
 * When the platform cannot determine whether a transaction is goods vs. services (or specific
 * service category), it MUST withhold at the highest applicable % rate under tax law.
 */
export const DECREE_252_ART44_2B_FALLBACK_RATE = Object.freeze({
  vat_pct: 5,
  pit_resident_pct: 2,
  pit_non_resident_pct: 5,
});

const SELLER_TYPE_SET = new Set(SELLER_TYPES);
const RESIDENCY_SET = new Set(RESIDENCY_STATUSES);
const SUPPLY_CATEGORY_SET = new Set(SUPPLY_CATEGORIES);
const CASHLESS_PAYMENT_METHODS = new Set([
  "bank_transfer",
  "platform_escrow",
  "e_wallet",
  "ewallet",
  "card",
  "napas",
  "vietqr",
  "cashless",
  "chuyen_khoan",
  "khong_dung_tien_mat",
]);
const CASH_PAYMENT_METHODS = new Set(["cash", "cod_cash"]);
const VALID_ENTITY_TYPES = new Set([
  "sme",
  "hkd",
  "llc",
  "jsc",
  "fdi",
  "individual",
  "other",
]);
const NON_ADVERSE_NOTICE_TYPES = new Set(["tax_invoice_suspension_lifted"]);

// ---------------------------------------------------------------------------
// Deterministic Offline Statutory Fixtures (Point-in-Time)
// ---------------------------------------------------------------------------

export const OFFLINE_STATUTE_FIXTURES = Object.freeze({
  "117/2025/NĐ-CP": Object.freeze({
    doc_number: "117/2025/NĐ-CP",
    canonical_uri: "vn/nd/2025/117-nd-cp",
    title: "Nghị định quy định quản lý thuế đối với hoạt động kinh doanh trên nền tảng thương mại điện tử, nền tảng số của hộ, cá nhân (hết hiệu lực từ 01/07/2026, thay thế bởi Nghị định 252/2026/NĐ-CP Điều 74(3)(d))",
    valid_from: "2025-07-01",
    expired_on: "2026-07-01",
    replaced_by_doc_number: "252/2026/NĐ-CP",
    replaced_by_uri: "vn/nd/2026/252-nd-cp",
    repeal_clause: "Art. 74(3)(d) Decree 252/2026/NĐ-CP",
    is_vbhn: false,
  }),
  "252/2026/NĐ-CP": Object.freeze({
    doc_number: "252/2026/NĐ-CP",
    canonical_uri: "vn/nd/2026/252-nd-cp",
    title: "Nghị định quy định chi tiết một số điều của Luật Quản lý thuế 108/2025/QH15 (ban hành 30/06/2026, hiệu lực từ 01/07/2026; Chương III Điều 43-46 khấu trừ thuế sàn TMĐT; Điều 74(3) thay thế NĐ 117/2025/NĐ-CP, 126/2020/NĐ-CP & 91/2022/NĐ-CP)",
    valid_from: "2026-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "122/2025/QH15": Object.freeze({
    doc_number: "122/2025/QH15",
    canonical_uri: "vn/luat/2025/122-2025-qh15",
    title: "Luật Thương mại điện tử 2025 (thông qua 10/12/2025, hiệu lực từ 01/07/2026)",
    valid_from: "2026-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "248/2026/NĐ-CP": Object.freeze({
    doc_number: "248/2026/NĐ-CP",
    canonical_uri: "vn/nd/2026/248-nd-cp",
    title: "Nghị định quy định chi tiết một số điều và biện pháp thi hành Luật Thương mại điện tử 122/2025/QH15 (ban hành 30/06/2026, hiệu lực từ 01/07/2026; bãi bỏ NĐ 52/2013/NĐ-CP & NĐ 85/2021/NĐ-CP, trừ chuyển tiếp Điều 53 đến 30/06/2027)",
    valid_from: "2026-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "52/2013/NĐ-CP": Object.freeze({
    doc_number: "52/2013/NĐ-CP",
    canonical_uri: "vn/nd/2013/52-nd-cp",
    title: "Nghị định về thương mại điện tử (được sửa đổi, bổ sung bởi Nghị định 85/2021/NĐ-CP; hết hiệu lực từ 01/07/2026 theo Luật 122/2025/QH15 & Nghị định 248/2026/NĐ-CP, trừ chuyển tiếp Điều 53 đến 30/06/2027)",
    valid_from: "2013-07-01",
    expired_on: "2026-07-01",
    amended_by_doc_number: "85/2021/NĐ-CP",
    amended_on: "2022-01-01",
    replaced_by_doc_number: "248/2026/NĐ-CP",
    replaced_by_statutes: Object.freeze(["122/2025/QH15", "248/2026/NĐ-CP"]),
    replaced_by_uri: "vn/nd/2026/248-nd-cp",
    transition_statute: "248/2026/NĐ-CP",
    transition_article: "Art. 53",
    transition_end_date: "2027-06-30",
    is_vbhn: false,
  }),
  "85/2021/NĐ-CP": Object.freeze({
    doc_number: "85/2021/NĐ-CP",
    canonical_uri: "vn/nd/2021/85-nd-cp",
    title: "Nghị định sửa đổi, bổ sung một số điều của Nghị định 52/2013/NĐ-CP về thương mại điện tử (hết hiệu lực từ 01/07/2026 theo Luật 122/2025/QH15 & Nghị định 248/2026/NĐ-CP, trừ chuyển tiếp Điều 53 đến 30/06/2027)",
    valid_from: "2022-01-01",
    expired_on: "2026-07-01",
    replaced_by_doc_number: "248/2026/NĐ-CP",
    replaced_by_statutes: Object.freeze(["122/2025/QH15", "248/2026/NĐ-CP"]),
    replaced_by_uri: "vn/nd/2026/248-nd-cp",
    transition_statute: "248/2026/NĐ-CP",
    transition_article: "Art. 53",
    transition_end_date: "2027-06-30",
    is_vbhn: false,
  }),
  "59/2010/QH12": Object.freeze({
    doc_number: "59/2010/QH12",
    canonical_uri: "vn/luat/2010/59-2010-qh12",
    title: "Luật Bảo vệ quyền lợi người tiêu dùng 2010 (hết hiệu lực từ 01/07/2024)",
    valid_from: "2011-07-01",
    expired_on: "2024-07-01",
    replaced_by_doc_number: "19/2023/QH15",
    replaced_by_uri: "vn/luat/2023/19-2023-qh15",
    is_vbhn: false,
  }),
  "19/2023/QH15": Object.freeze({
    doc_number: "19/2023/QH15",
    canonical_uri: "vn/luat/2023/19-2023-qh15",
    title: "Luật Bảo vệ quyền lợi người tiêu dùng 2023 (hiệu lực từ 01/07/2024)",
    valid_from: "2024-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "38/2019/QH14": Object.freeze({
    doc_number: "38/2019/QH14",
    canonical_uri: "vn/luat/2019/38-2019-qh14",
    title: "Luật Quản lý thuế 2019 (hết hiệu lực chung từ 01/07/2026; riêng quy định HKD chuyển tiếp từ 01/01/2026 theo Điều 52 Luật 108/2025/QH15)",
    valid_from: "2020-07-01",
    expired_on: "2026-07-01",
    replaced_by_doc_number: "108/2025/QH15",
    replaced_by_uri: "vn/luat/2025/108-2025-qh15",
    is_vbhn: false,
  }),
  "56/2024/QH15": Object.freeze({
    doc_number: "56/2024/QH15",
    canonical_uri: "vn/luat/2024/56-2024-qh15",
    title: "Luật sửa đổi, bổ sung một số điều của Luật Chứng khoán, Luật Kế toán, Luật Quản lý thuế...",
    valid_from: "2025-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "108/2025/QH15": Object.freeze({
    doc_number: "108/2025/QH15",
    canonical_uri: "vn/luat/2025/108-2025-qh15",
    title: "Luật Quản lý thuế 2025 (hiệu lực chung từ 01/07/2026; Điều 52 về kê khai & hóa đơn HKD hiệu lực từ 01/01/2026)",
    valid_from: "2026-07-01",
    early_hkd_valid_from: "2026-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "13/2008/QH12": Object.freeze({
    doc_number: "13/2008/QH12",
    canonical_uri: "vn/luat/2008/13-2008-qh12",
    title: "Luật Thuế giá trị gia tăng 2008 (hết hiệu lực từ 01/07/2025)",
    valid_from: "2009-01-01",
    expired_on: "2025-07-01",
    replaced_by_doc_number: "48/2024/QH15",
    replaced_by_uri: "vn/luat/2024/48-2024-qh15",
    is_vbhn: false,
  }),
  "48/2024/QH15": Object.freeze({
    doc_number: "48/2024/QH15",
    canonical_uri: "vn/luat/2024/48-2024-qh15",
    title: "Luật Thuế giá trị gia tăng 2024 (hiệu lực từ 01/07/2025 — sửa đổi bởi 90/2025/QH15 & 149/2025/QH15; ngưỡng không dùng tiền mặt 5.000.000 VNĐ)",
    valid_from: "2025-07-01",
    expired_on: null,
    amendments: Object.freeze([
      Object.freeze({ doc_number: "90/2025/QH15", effective_from: "2025-07-01" }),
      Object.freeze({ doc_number: "149/2025/QH15", effective_from: "2026-01-01" }),
    ]),
    is_vbhn: false,
  }),
  "181/2025/NĐ-CP": Object.freeze({
    doc_number: "181/2025/NĐ-CP",
    canonical_uri: "vn/nd/2025/181-nd-cp",
    title: "Nghị định quy định chi tiết thi hành một số điều của Luật Thuế giá trị gia tăng 48/2024/QH15",
    valid_from: "2025-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "123/2020/NĐ-CP": Object.freeze({
    doc_number: "123/2020/NĐ-CP",
    canonical_uri: "vn/nd/2020/123-nd-cp",
    title: "Nghị định quy định về hóa đơn, chứng từ (sửa đổi bởi 70/2025/NĐ-CP; thay thế bởi 254/2026/NĐ-CP từ 01/07/2026)",
    valid_from: "2022-07-01",
    expired_on: "2026-07-01",
    amended_by_doc_number: "70/2025/NĐ-CP",
    amended_on: "2025-06-01",
    replaced_by_doc_number: "254/2026/NĐ-CP",
    replaced_by_uri: "vn/nd/2026/254-nd-cp",
    is_vbhn: false,
  }),
  "70/2025/NĐ-CP": Object.freeze({
    doc_number: "70/2025/NĐ-CP",
    canonical_uri: "vn/nd/2025/70-nd-cp",
    title: "Nghị định sửa đổi, bổ sung Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ (thay thế bởi 254/2026/NĐ-CP từ 01/07/2026)",
    valid_from: "2025-06-01",
    expired_on: "2026-07-01",
    replaced_by_doc_number: "254/2026/NĐ-CP",
    replaced_by_uri: "vn/nd/2026/254-nd-cp",
    is_vbhn: false,
  }),
  "254/2026/NĐ-CP": Object.freeze({
    doc_number: "254/2026/NĐ-CP",
    canonical_uri: "vn/nd/2026/254-nd-cp",
    title: "Nghị định quy định về hóa đơn, chứng từ (thay thế 123/2020/NĐ-CP & 70/2025/NĐ-CP từ 01/07/2026)",
    valid_from: "2026-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "01/2021/NĐ-CP": Object.freeze({
    doc_number: "01/2021/NĐ-CP",
    canonical_uri: "vn/nd/2021/01-nd-cp",
    title: "Nghị định về đăng ký doanh nghiệp (hết hiệu lực từ 01/07/2025)",
    valid_from: "2021-01-04",
    expired_on: "2025-07-01",
    replaced_by_doc_number: "168/2025/NĐ-CP",
    replaced_by_uri: "vn/nd/2025/168-nd-cp",
    is_vbhn: false,
  }),
  "168/2025/NĐ-CP": Object.freeze({
    doc_number: "168/2025/NĐ-CP",
    canonical_uri: "vn/nd/2025/168-nd-cp",
    title: "Nghị định về đăng ký doanh nghiệp (thay thế NĐ 01/2021/NĐ-CP từ 01/07/2025)",
    valid_from: "2025-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "126/2020/NĐ-CP": Object.freeze({
    doc_number: "126/2020/NĐ-CP",
    canonical_uri: "vn/nd/2020/126-nd-cp",
    title: "Nghị định quy định chi tiết một số điều của Luật Quản lý thuế (sửa đổi bởi NĐ 91/2022/NĐ-CP; hết hiệu lực từ 01/07/2026, thay thế bởi NĐ 252/2026/NĐ-CP Điều 74(3)(a))",
    valid_from: "2020-12-05",
    expired_on: "2026-07-01",
    amended_by_doc_number: "91/2022/NĐ-CP",
    amended_on: "2022-10-30",
    replaced_by_doc_number: "252/2026/NĐ-CP",
    replaced_by_uri: "vn/nd/2026/252-nd-cp",
    repeal_clause: "Art. 74(3)(a) Decree 252/2026/NĐ-CP",
    is_vbhn: false,
  }),
  "91/2022/NĐ-CP": Object.freeze({
    doc_number: "91/2022/NĐ-CP",
    canonical_uri: "vn/nd/2022/91-nd-cp",
    title: "Nghị định sửa đổi, bổ sung một số điều của Nghị định 126/2020/NĐ-CP (cung cấp thông tin sàn TMĐT; hết hiệu lực từ 01/07/2026, thay thế bởi NĐ 252/2026/NĐ-CP Điều 74(3)(b))",
    valid_from: "2022-10-30",
    expired_on: "2026-07-01",
    replaced_by_doc_number: "252/2026/NĐ-CP",
    replaced_by_uri: "vn/nd/2026/252-nd-cp",
    repeal_clause: "Art. 74(3)(b) Decree 252/2026/NĐ-CP",
    is_vbhn: false,
  }),
  "40/2021/TT-BTC": Object.freeze({
    doc_number: "40/2021/TT-BTC",
    canonical_uri: "vn/tt/2021/40-2021-tt-btc",
    title: "Thông tư hướng dẫn thuế GTGT, thuế TNCN và quản lý thuế đối với hộ kinh doanh, cá nhân kinh doanh",
    valid_from: "2021-08-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "86/2024/TT-BTC": Object.freeze({
    doc_number: "86/2024/TT-BTC",
    canonical_uri: "vn/tt/2024/86-2024-tt-btc",
    title: "Thông tư quy định về đăng ký thuế (sử dụng số định danh cá nhân / CCCD 12 số thay MST cá nhân từ 01/07/2025)",
    valid_from: "2025-02-06",
    expired_on: null,
    is_vbhn: false,
  }),
  "15/VBHN-BTC": Object.freeze({
    doc_number: "15/VBHN-BTC",
    canonical_uri: "vn/vbhn/2023/15-vbhn-btc",
    title: "Văn bản hợp nhất về quản lý thuế hộ kinh doanh (chỉ mang tính biên tập tham khảo, không thay thế văn bản gốc)",
    valid_from: "2023-06-01",
    expired_on: null,
    is_vbhn: true,
    primary_doc_number: "117/2025/NĐ-CP & 40/2021/TT-BTC",
    primary_uri: "vn/nd/2025/117-nd-cp",
    primary_doc_number_from_2026_07_01: "108/2025/QH15, 252/2026/NĐ-CP & 40/2021/TT-BTC",
    primary_uri_from_2026_07_01: "vn/nd/2026/252-nd-cp",
  }),
  "01/VBHN-BCT": Object.freeze({
    doc_number: "01/VBHN-BCT",
    canonical_uri: "vn/vbhn/2022/01-vbhn-bct",
    title: "Văn bản hợp nhất Nghị định về thương mại điện tử (chỉ mang tính biên tập tham khảo)",
    valid_from: "2022-03-01",
    expired_on: null,
    is_vbhn: true,
    primary_doc_number: "52/2013/NĐ-CP & 85/2021/NĐ-CP",
    primary_uri: "vn/nd/2013/52-nd-cp",
    primary_doc_number_from_2026_07_01: "122/2025/QH15 & 248/2026/NĐ-CP",
    primary_uri_from_2026_07_01: "vn/nd/2026/248-nd-cp",
  }),
});

const URI_TO_FIXTURE_MAP = (() => {
  const map = new Map();
  for (const [docNum, fixture] of Object.entries(OFFLINE_STATUTE_FIXTURES)) {
    map.set(fixture.canonical_uri, fixture);
    if (fixture.canonical_uri.startsWith("vn/nd/")) {
      const parts = fixture.canonical_uri.split("/");
      if (parts.length === 4) {
        const alias = `vn/nd/${parts[2]}/${parts[3].replace("-nd-cp", `-${parts[2]}-nd-cp`)}`;
        if (alias !== fixture.canonical_uri) {
          map.set(alias, fixture);
        }
      }
    }
    map.set(docNum.toUpperCase(), fixture);
    map.set(docNum.toUpperCase().replace(/\/NĐ-CP$/, "/ND-CP"), fixture);
  }
  return map;
})();

const STATUTORY_NUMBER_RE =
  /(?<!\d)(\d{1,4}\/\d{4}\/(?:QH\d{1,2}|N[ĐD]-CP|TT-[A-ZĐ0-9-]{2,24}|TTLT-[A-ZĐ0-9-]{2,40}|Q[ĐD]-[A-ZĐ0-9-]{2,24}|NQ-[A-ZĐ0-9-]{2,24}|PL-[A-ZĐ0-9-]{2,24}|CT-[A-ZĐ0-9-]{2,24}|VBHN-[A-ZĐ0-9-]{2,24}|UBTVQH\d{1,2})|\d{1,5}\/(?:VBHN|Q[ĐD]|CT|NQ)-[A-ZĐ0-9-]{2,24})(?![\p{L}\p{N}-])/giu;
const ARTICLE_REF_RE = /((?:[ĐđDd]i[eề]u|\bArt\.?|\bArticle)\s+\d+[a-z]?)(?![\p{L}\p{N}])/giu;
const FOLLOWING_ARTICLE_RE = /^\s*[,(]?\s*((?:[ĐđDd]i[eề]u|\bArt\.?|\bArticle)\s+\d+[a-z]?)(?![\p{L}\p{N}])/iu;
const FOLLOWED_BY_STATUTE_RE =
  /^\s*(?:(?:của|of)\s+)?(?:(?:luật|bộ\s+luật|nghị\s+định|thông\s+tư|quyết\s+định|nghị\s+quyết|law|decree|circular|code)(?![\p{L}\p{N}])|\d{1,4}\/\d{4}\/)/iu;

function extractContextWindow(rawLine, matchIndex, matchLength, maxLen = 320) {
  const trimmed = rawLine.trim();
  if (trimmed.length <= maxLen) return trimmed;
  const half = Math.floor((maxLen - matchLength) / 2);
  const start = Math.max(0, Math.min(matchIndex - half, rawLine.length - maxLen));
  return rawLine.slice(start, start + maxLen).trim();
}
const CANONICAL_URI_RE =
  /(?<![\w.-])(vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*)\b/gi;

function normalizeDocNumber(raw) {
  return String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\/ND-CP$/, "/NĐ-CP")
    .replace(/\/QD-/, "/QĐ-");
}

function normalizeCitationText(text) {
  return String(text ?? "")
    .normalize("NFC")
    .replace(/[\u00AD\u001F]/g, "")
    .replace(/[\u2010\u2011\u2012\u2212\u001E]/g, "-")
    .replace(/\u00D0/g, "Đ")
    .replace(/\u00F0/g, "đ");
}

function lookupOfflineFixture(citation) {
  if (citation.canonicalUri) {
    const uri = citation.canonicalUri.toLowerCase();
    if (URI_TO_FIXTURE_MAP.has(uri)) return URI_TO_FIXTURE_MAP.get(uri);
    for (const [baseUri, fixture] of URI_TO_FIXTURE_MAP.entries()) {
      if (baseUri.startsWith("vn/") && uri.startsWith(`${baseUri}/`)) {
        return fixture;
      }
    }
  }
  if (citation.citedDocNumber) {
    const key = normalizeDocNumber(citation.citedDocNumber);
    if (Object.hasOwn(OFFLINE_STATUTE_FIXTURES, key)) return OFFLINE_STATUTE_FIXTURES[key];
    if (URI_TO_FIXTURE_MAP.has(key)) return URI_TO_FIXTURE_MAP.get(key);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Point-in-Time Statutory Timeline & Decree 117/2025/NĐ-CP Computation Engine
// ---------------------------------------------------------------------------

/**
 * Resolves the operative Vietnam e-commerce tax, e-invoice, VAT cashless threshold,
 * consumer protection, HKD tax administration, and enterprise registration statutes at `asOfDate`.
 */
export function resolveEcommerceTaxTimeline(asOfDate) {
  const date = validateIsoDate(asOfDate, "as_of_date");

  const platformWithholdingActive = date >= DECREE_117_2025_EFFECTIVE_DATE;
  const decree252Active = date >= DECREE_252_2026_EFFECTIVE_DATE;
  const decree117Active = platformWithholdingActive && !decree252Active;
  const law122Active = date >= LAW_122_2025_EFFECTIVE_DATE;
  const decree248Active = date >= DECREE_248_2026_EFFECTIVE_DATE;
  const art53TransitionActive =
    decree248Active && date <= DECREE_248_2026_ART53_TRANSITION_END_DATE;
  const law48Active = date >= LAW_48_2024_EFFECTIVE_DATE;
  const consumerLaw19Active = date >= CONSUMER_LAW_19_2023_EFFECTIVE_DATE;
  const decree168Active = date >= DECREE_168_2025_EFFECTIVE_DATE;
  const law108HkdActive = date >= LAW_108_2025_HKD_EFFECTIVE_DATE;
  const law108GeneralActive = date >= LAW_108_2025_EFFECTIVE_DATE;

  let operativeEinvoiceDecree = "123/2020/NĐ-CP";
  let amendingEinvoiceDecree = null;
  if (date >= DECREE_254_2026_EFFECTIVE_DATE) {
    operativeEinvoiceDecree = "254/2026/NĐ-CP";
  } else if (date >= DECREE_70_2025_EFFECTIVE_DATE) {
    operativeEinvoiceDecree = "123/2020/NĐ-CP";
    amendingEinvoiceDecree = "70/2025/NĐ-CP";
  }

  let platformWithholdingStatute = "pre_117_2025_seller_self_declaration";
  if (decree252Active) {
    platformWithholdingStatute = "252/2026/NĐ-CP";
  } else if (decree117Active) {
    platformWithholdingStatute = "117/2025/NĐ-CP";
  }

  return {
    as_of_date: date,
    platform_withholding_active: platformWithholdingActive,
    decree_117_2025_active: decree117Active,
    decree_252_2026_active: decree252Active,
    platform_withholding_statute: platformWithholdingStatute,
    ecommerce_law: law122Active ? "122/2025/QH15" : null,
    ecommerce_decree: decree248Active ? "248/2026/NĐ-CP" : "52/2013/NĐ-CP",
    ecommerce_amending_decree: decree248Active
      ? null
      : date >= "2022-01-01"
        ? "85/2021/NĐ-CP"
        : null,
    decree_248_2026_active: decree248Active,
    ecommerce_art_53_transition_active: art53TransitionActive,
    ecommerce_art_53_transition_end_date: decree248Active
      ? DECREE_248_2026_ART53_TRANSITION_END_DATE
      : null,
    consumer_protection_law: consumerLaw19Active ? "19/2023/QH15" : "59/2010/QH12",
    vat_law: law48Active ? "48/2024/QH15" : "13/2008/QH12",
    vat_implementing_decree: law48Active ? "181/2025/NĐ-CP" : "209/2013/NĐ-CP",
    cashless_threshold_vnd: law48Active
      ? LAW_48_2024_CASHLESS_THRESHOLD_VND
      : PRE_2025_CASHLESS_THRESHOLD_VND,
    operative_einvoice_decree: operativeEinvoiceDecree,
    amending_einvoice_decree: amendingEinvoiceDecree,
    tax_administration_law: law108GeneralActive ? "108/2025/QH15" : "38/2019/QH14",
    tax_administration_decree: decree252Active
      ? "252/2026/NĐ-CP"
      : date >= "2022-10-30"
        ? "91/2022/NĐ-CP"
        : "126/2020/NĐ-CP",
    hkd_law_108_art_52_active: law108HkdActive,
    enterprise_registration_decree: decree168Active ? "168/2025/NĐ-CP" : "01/2021/NĐ-CP",
  };
}

/**
 * Computes exact statutory VAT and PIT withholding for a single marketplace order settlement:
 * - `2025-07-01`..`2026-06-30`: Decree `117/2025/NĐ-CP` (Art. 5)
 * - From `2026-07-01`: Decree `252/2026/NĐ-CP` (Ch. III, Arts. 43–46, guiding Law `108/2025/QH15`),
 *   including Art. 44(2)(b) highest-rate fallback (`5% VAT + 2% resident / 5% non-resident PIT`)
 *   whenever the platform cannot determine goods vs. services (or specific service category).
 */
export function computePlatformWithholding({
  sellerType,
  residencyStatus,
  supplyCategory,
  grossRevenueVnd,
  platformHasPayment = true,
  settlementDate,
}) {
  const validDate = validateIsoDate(settlementDate, "settlement_date");
  const isPlatformWithholdingActive = validDate >= DECREE_117_2025_EFFECTIVE_DATE;
  const isDecree252Active = validDate >= DECREE_252_2026_EFFECTIVE_DATE;
  const isDecree117Active = isPlatformWithholdingActive && !isDecree252Active;
  const operativeStatute = isDecree252Active
    ? "252/2026/NĐ-CP"
    : isDecree117Active
      ? "117/2025/NĐ-CP"
      : "pre_117_2025_seller_self_declaration";

  const baseFlags = {
    operative_statute: operativeStatute,
    platform_withholding_active: isPlatformWithholdingActive,
    decree_117_active: isDecree117Active,
    decree_252_active: isDecree252Active,
    highest_rate_fallback_applied: false,
  };

  if (sellerType === "corporate") {
    return {
      ...baseFlags,
      withholding_applicable: false,
      reason: "CORPORATE_SELLER_EXCLUDED",
      vat_rate_pct: 0,
      pit_rate_pct: 0,
      expected_vat_vnd: 0,
      expected_pit_vnd: 0,
      expected_total_withheld_vnd: 0,
    };
  }

  if (!isPlatformWithholdingActive) {
    return {
      ...baseFlags,
      withholding_applicable: false,
      reason: "PRE_DECREE_117_CUTOVER",
      vat_rate_pct: 0,
      pit_rate_pct: 0,
      expected_vat_vnd: 0,
      expected_pit_vnd: 0,
      expected_total_withheld_vnd: 0,
    };
  }

  if (platformHasPayment === false) {
    return {
      ...baseFlags,
      withholding_applicable: false,
      reason: "NON_PAYMENT_PLATFORM_SELLER_SELF_DECLARE",
      vat_rate_pct: 0,
      pit_rate_pct: 0,
      expected_vat_vnd: 0,
      expected_pit_vnd: 0,
      expected_total_withheld_vnd: 0,
    };
  }

  if (sellerType !== "household_business" && sellerType !== "individual") {
    return {
      ...baseFlags,
      withholding_applicable: null,
      reason: "INSUFFICIENT_OR_INVALID_INPUTS",
      vat_rate_pct: null,
      pit_rate_pct: null,
      expected_vat_vnd: null,
      expected_pit_vnd: null,
      expected_total_withheld_vnd: null,
    };
  }

  const hasValidResidencyAndGross =
    RESIDENCY_SET.has(residencyStatus) &&
    typeof grossRevenueVnd === "number" &&
    Number.isFinite(grossRevenueVnd) &&
    grossRevenueVnd >= 0;

  if (!hasValidResidencyAndGross) {
    return {
      ...baseFlags,
      withholding_applicable: true,
      reason: "INSUFFICIENT_OR_INVALID_INPUTS",
      vat_rate_pct: null,
      pit_rate_pct: null,
      expected_vat_vnd: null,
      expected_pit_vnd: null,
      expected_total_withheld_vnd: null,
    };
  }

  if (!SUPPLY_CATEGORY_SET.has(supplyCategory)) {
    // Decree 252/2026/NĐ-CP Art. 44(2)(b) (from 2026-07-01): when the platform cannot determine
    // whether a transaction is goods vs. services (or specific service category), it MUST withhold
    // at the highest applicable % rate under tax law (5% VAT + 2% resident / 5% non-resident PIT).
    if (isDecree252Active) {
      const vatRate = DECREE_252_ART44_2B_FALLBACK_RATE.vat_pct;
      const pitRate =
        residencyStatus === "non_resident"
          ? DECREE_252_ART44_2B_FALLBACK_RATE.pit_non_resident_pct
          : DECREE_252_ART44_2B_FALLBACK_RATE.pit_resident_pct;
      const expectedVat = Math.round((grossRevenueVnd * vatRate) / 100);
      const expectedPit = Math.round((grossRevenueVnd * pitRate) / 100);
      return {
        ...baseFlags,
        withholding_applicable: true,
        reason: "DECREE_252_2026_ART44_2B_HIGHEST_RATE_FALLBACK",
        highest_rate_fallback_applied: true,
        vat_rate_pct: vatRate,
        pit_rate_pct: pitRate,
        expected_vat_vnd: expectedVat,
        expected_pit_vnd: expectedPit,
        expected_total_withheld_vnd: expectedVat + expectedPit,
      };
    }

    return {
      ...baseFlags,
      withholding_applicable: true,
      reason: "INSUFFICIENT_OR_INVALID_INPUTS",
      vat_rate_pct: null,
      pit_rate_pct: null,
      expected_vat_vnd: null,
      expected_pit_vnd: null,
      expected_total_withheld_vnd: null,
    };
  }

  const rateRow = DECREE_117_RATES[supplyCategory];
  const vatRate = rateRow.vat_pct;
  const pitRate =
    residencyStatus === "non_resident"
      ? rateRow.pit_non_resident_pct
      : rateRow.pit_resident_pct;

  const expectedVat = Math.round((grossRevenueVnd * vatRate) / 100);
  const expectedPit = Math.round((grossRevenueVnd * pitRate) / 100);

  return {
    ...baseFlags,
    withholding_applicable: true,
    reason: isDecree252Active
      ? "DECREE_252_2026_MANDATORY_WITHHOLDING"
      : "DECREE_117_2025_MANDATORY_WITHHOLDING",
    vat_rate_pct: vatRate,
    pit_rate_pct: pitRate,
    expected_vat_vnd: expectedVat,
    expected_pit_vnd: expectedPit,
    expected_total_withheld_vnd: expectedVat + expectedPit,
  };
}

/**
 * Backward-compatible alias for `computePlatformWithholding`.
 */
export const computeDecree117Withholding = computePlatformWithholding;

// ---------------------------------------------------------------------------
// Citation Extraction & Point-in-Time Verification (Offline & Live)
// ---------------------------------------------------------------------------

const LEGAL_CLAUSE_SPLIT_RE = /(?:;|(?<!\b(?:Arts?|Nos?|Secs?|Cls?|Pts?|Ch|vs))\.(?=\s|$))+/iu;
const ART_53_LEGACY_DOC_RE = /(?:52\/2013|52-nd-cp|85\/2021|85-nd-cp)/i;

function splitLegalClauses(text) {
  return normalizeCitationText(text || "")
    .split(LEGAL_CLAUSE_SPLIT_RE)
    .map((c) => c.trim())
    .filter(Boolean);
}

function escapeRegexLiteral(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function collectStatuteIdentifiers(docNumberOrUri) {
  const raw = String(docNumberOrUri || "").trim().toLowerCase();
  const ids = new Set();
  const fixture = lookupOfflineFixture({
    citedDocNumber: raw.startsWith("vn/") ? null : docNumberOrUri,
    canonicalUri: raw.startsWith("vn/") ? raw : null,
  });
  const addId = (s) => {
    const clean = String(s || "").trim().toLowerCase();
    if (clean.length >= 4) ids.add(clean);
  };
  if (fixture) {
    addId(fixture.canonical_uri);
    if (fixture.canonical_uri.startsWith("vn/nd/")) {
      const parts = fixture.canonical_uri.split("/");
      if (parts.length === 4) {
        addId(`vn/nd/${parts[2]}/${parts[3].replace("-nd-cp", `-${parts[2]}-nd-cp`)}`);
      }
    }
    const lowerDoc = fixture.doc_number.toLowerCase();
    addId(lowerDoc);
    addId(lowerDoc.replace(/\/nđ-cp$/, "/nd-cp"));
    addId(lowerDoc.split("/").slice(0, 2).join("/"));
  } else if (raw) {
    addId(raw);
    if (!raw.startsWith("vn/")) {
      addId(raw.replace(/\/nđ-cp$/, "/nd-cp"));
      addId(raw.split("/").slice(0, 2).join("/"));
    }
  }
  // Sort longest-first so full URIs/doc numbers match before shorter num/year prefixes
  return Array.from(ids).sort((a, b) => b.length - a.length);
}

function buildStatuteIdentifierRegex(ids, flags) {
  const alts = ids.map((id) => {
    const escaped = escapeRegexLiteral(id);
    if (/^\d+\/\d{4}$/.test(id)) {
      return `(?<!\\d)${escaped}(?![\\d/])`;
    }
    return `(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}-])`;
  });
  return new RegExp(`(?:${alts.join("|")})`, flags.includes("u") ? flags : `${flags}u`);
}

const ART_53_PRIOR_CONFIRMATION_RE =
  /(?:(?:confirmed|registered|confirmation|registration)[^;\n]{0,200}(?:before|prior\s+to)\s+(?:2026-07-01|july\s+1,?\s*2026|1\s+july\s+2026|0?1\/0?7\/2026)|(?:before|prior\s+to)\s+(?:2026-07-01|july\s+1,?\s*2026|1\s+july\s+2026|0?1\/0?7\/2026)[^;\n]{0,200}(?:confirmed|registered|confirmation|registration)|(?:prior|legacy)\s+(?:moit\s+)?(?:confirmation|registration)|(?:đã\s+(?:được\s+)?)?(?:đăng\s+ký|xác\s+nhận)[^;\n]{0,200}trước\s+(?:ngày\s+)?(?:0?1\/0?7\/2026|2026-07-01|0?1\s+tháng\s+0?7\s+năm\s+2026)|trước\s+(?:ngày\s+)?(?:0?1\/0?7\/2026|2026-07-01|0?1\s+tháng\s+0?7\s+năm\s+2026)[^;\n]{0,200}(?:đăng\s+ký|xác\s+nhận))/iu;
const ART_53_STATUTE_248_RE =
  /(?:(?<!\d)248\/2026(?:\/n[đd]-cp)?(?![\p{L}\p{N}-]|\/)|(?<![\p{L}\p{N}])248(?:-2026)?-nd-cp(?![\p{L}\p{N}-]))/iu;
const ART_53_NEGATED_TRANSITION_RE =
  /(?:\bnot\b|\binstead\s+of\b|\brather\s+than\b|không\s+(?:phải|theo)|thay\s+vì)\s+(?:(?:the\s+)?(?:decree|nghị\s+định)\s+)?(?:248\/2026|248-nd-cp|art(?:icle)?\.?\s*53|điều\s+53)/iu;
const ART_53_NEGATED_PRIOR_REG_RE =
  /(?:(?:\b(?:not|never)\b|(?<!\p{L})(?:chưa|không)(?!\p{L}))(?:\s+(?:yet|previously|formerly|been|được))*\s+(?:confirmed|registered|đăng\s+ký|xác\s+nhận)|\bunregistered\b|\bwithout\s+prior\s+(?:moit\s+)?(?:confirmation|registration)\b)/iu;
const ART_53_POST_CUTOVER_REG_DATE_RE =
  /(?:registered|confirmed|launched|established|đăng\s+ký|xác\s+nhận|thành\s+lập)\s+(?:with\s+moit\s+)?(?:in|on|from|since|vào|từ)\s+(?:(?:july|august|september|october|november|december|aug|sep|sept|oct|nov|dec)\s+(?:\d{1,2},?\s+)?2026|2026-(?:0[7-9]|1[0-2])-\d{2}|202[7-9]-\d{2}-\d{2}|(?:tháng\s+)?(?:[7-9]|1[0-2])(?:\/|\s+năm\s+)2026)/iu;
const ART_53_MENTION_RE =
  /(?:điều\s+53|dieu\s+53|\bart(?:icle)?\.?\s*53\b|chuyển\s+tiếp|transition(?:al)?)/iu;

function isClauseArt53Transitional(clause, docNumberOrUri, validDate, nextClause = null) {
  if (
    !validDate ||
    validDate < DECREE_248_2026_EFFECTIVE_DATE ||
    validDate > DECREE_248_2026_ART53_TRANSITION_END_DATE
  ) {
    return false;
  }
  if (!ART_53_LEGACY_DOC_RE.test(String(docNumberOrUri || "").toLowerCase())) {
    return false;
  }
  if (
    ART_53_NEGATED_TRANSITION_RE.test(clause) ||
    ART_53_NEGATED_PRIOR_REG_RE.test(clause) ||
    ART_53_POST_CUTOVER_REG_DATE_RE.test(clause)
  ) {
    return false;
  }
  if (!ART_53_PRIOR_CONFIRMATION_RE.test(clause)) {
    return false;
  }
  const hasTransitionInClause =
    ART_53_STATUTE_248_RE.test(clause) &&
    ART_53_MENTION_RE.test(clause);
  if (hasTransitionInClause) {
    return true;
  }
  if (
    nextClause &&
    !ART_53_NEGATED_TRANSITION_RE.test(nextClause) &&
    !ART_53_NEGATED_PRIOR_REG_RE.test(nextClause) &&
    !ART_53_POST_CUTOVER_REG_DATE_RE.test(nextClause) &&
    ART_53_STATUTE_248_RE.test(nextClause) &&
    ART_53_MENTION_RE.test(nextClause)
  ) {
    return true;
  }
  return false;
}

const HIST_OPERATIVE_PREFIX_RE =
  /(?:\b(?:under|pursuant\s+to|in\s+accordance\s+with|based\s+on|per|comply\s+with|withheld\s+(?:at|under|per|by)|deducted\s+(?:at|under|per|by)|applied\s+(?:at|under|per|by)|still\s+(?:applies|apply|uses|use|withholds|withhold|operates|operate|follows|follow)|applies|uses|follows|governs|continues?\s+(?:to\s+)?(?:withhold|apply|use|operate|follow))\b|(?<!\p{L})(?:theo|căn\s+cứ(?:\s+vào)?|dựa\s+trên|phù\s+hợp\s+với|vẫn\s+(?:áp\s+dụng|khấu\s+trừ|dùng|thực\s+hiện)|áp\s+dụng|tiếp\s+tục\s+(?:áp\s+dụng|khấu\s+trừ)))\s*(?:(?:the\s+)?(?:decree|law|circular|nghị\s+định|luật|thông\s+tư)\s+)?(?:no\.?\s*)?$/iu;
const HIST_OPERATIVE_SUFFIX_RE =
  /^\s*(?:\b(?:governs?|still\s+applies|applies|remains?\s+(?:in\s+force|operative|effective|applicable))\b|(?<!\p{L})(?:vẫn\s+(?:còn\s+)?(?:có\s+hiệu\s+lực|áp\s+dụng)|đang\s+có\s+hiệu\s+lực))/iu;
const HIST_BETWEEN_OPERATIVE_VERB_GLOBAL_RE =
  /(?:\b(?:withholds?|withheld|withholding|deducts?|deducted|deducting|appl(?:y|ies|ied|ying)|uses?|using|follows?|operat(?:es?|ing)|governs?|continues?|still|under|pursuant|accordance|based|per|not|but|however|yet|while|whereas)\b|(?<!\p{L})(?:khấu\s+trừ|áp\s+dụng|dùng|thực\s+hiện|theo|căn\s+cứ|dựa\s+trên|phù\s+hợp|tiếp\s+tục|vẫn|nhưng|tuy\s+nhiên|không(?!\s+còn(?!\p{L})))(?!\p{L}))/giu;
const HIST_CESSATION_PREFIX_RE =
  /(?:\b(?:ceased|ceases|cease)\s+to|\bno\s+longer|\bdiscontinued|\bended|\babolished|(?<!\p{L})(?:không\s+còn|chấm\s+dứt|ngừng|hết\s+hiệu\s+lực))\s*$/iu;
const HIST_CESSATION_VERB_RE =
  /^(?:appl(?:y|ies|ied|ying)|operat(?:es?|ing)|áp\s+dụng|thực\s+hiện)$/iu;
const HIST_FORWARD_VERB_RE =
  /(?:\breplac(?:e|es|ed|ing)\b|\bsupersed(?:e|es|ed|ing)\b|\brepeal(?:s|ed|ing)?\b|(?<!\p{L})(?:thay\s+thế|bãi\s+bỏ)(?!\p{L}))/giu;
const HIST_PASSIVE_VERB_RE =
  /(?:(?:(?:was|is|has\s+been)\s+)?(?:replaced|superseded|repealed)\s+by|(?:đã\s+)?(?:được\s+)?thay\s+thế\s+(?:bởi|bằng)|(?:đã\s+)?bị\s+bãi\s+bỏ\s+(?:bởi|theo|bằng))/giu;
const HIST_NEGATED_REPLACE_VERB_PREFIX_RE =
  /(?:\b(?:not|never|cannot|can['’]t|won['’]t|doesn['’]t|don['’]t|didn['’]t|hasn['’]t|haven['’]t)\b|(?<!\p{L})(?:không|chưa)(?!\p{L}))(?:\s+(?:yet|been|được|bị|còn|hề))*\s*$/iu;

function hasPositionInRange(sortedPositions, start, end) {
  if (sortedPositions.length === 0 || start >= end) return false;
  let lo = 0;
  let hi = sortedPositions.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedPositions[mid] < start) lo = mid + 1;
    else hi = mid;
  }
  return lo < sortedPositions.length && sortedPositions[lo] < end;
}

function isClauseHistoricalReplacement(
  clause,
  expiredGlobalRe,
  repGlobalRe,
  validDate,
  transitionEndDate = null
) {
  if (!repGlobalRe) return false;
  if (
    transitionEndDate &&
    validDate > transitionEndDate &&
    /(?:điều\s+53|dieu\s+53|\bart(?:icle)?\.?\s*53\b|chuyển\s+tiếp|transition(?:al)?|continues?\s+operating|tiếp\s+tục\s+hoạt\s+động)/iu.test(
      clause
    )
  ) {
    return false;
  }

  const repIndexes = [];
  repGlobalRe.lastIndex = 0;
  let rm;
  while ((rm = repGlobalRe.exec(clause)) !== null) {
    repIndexes.push({ repId: rm[0], idx: rm.index });
  }
  if (repIndexes.length === 0) return false;

  const uniqueRepIds = Array.from(new Set(repIndexes.map((r) => r.repId)));
  const negatesReplacement = uniqueRepIds.some((repId) =>
    new RegExp(
      `(?:\\bnot\\b|không\\s+(?:phải|theo))\\s+(?:(?:the\\s+)?(?:decree|law|nghị\\s+định|luật)\\s+)?(?:no\\.?\\s*)?${escapeRegexLiteral(repId)}`,
      "iu"
    ).test(clause)
  );
  if (negatesReplacement) return false;

  const rawExpiredOccurrences = [];
  expiredGlobalRe.lastIndex = 0;
  let occ;
  while ((occ = expiredGlobalRe.exec(clause)) !== null) {
    rawExpiredOccurrences.push({ idx: occ.index, len: occ[0].length });
  }
  if (rawExpiredOccurrences.length === 0) return false;

  // Merge adjacent identifiers of the same statute (e.g. "117/2025/NĐ-CP (vn/nd/2025/117-nd-cp)")
  // into a single occurrence so dual doc-number + URI references share one replacement verb.
  const expiredOccurrences = [];
  for (const item of rawExpiredOccurrences) {
    const prev = expiredOccurrences[expiredOccurrences.length - 1];
    if (prev) {
      const gap = clause.slice(prev.idx + prev.len, item.idx);
      if (/^[\s,;:()\[\]{}\/–—-]*$/u.test(gap)) {
        prev.len = item.idx + item.len - prev.idx;
        continue;
      }
    }
    expiredOccurrences.push({ ...item });
  }

  // Precompute all operative-verb positions once per clause in O(clause.length) time
  // so every forward/passive replacement verb check runs in O(log M) without rescanning spans.
  const operativePositions = [];
  HIST_BETWEEN_OPERATIVE_VERB_GLOBAL_RE.lastIndex = 0;
  let om;
  while ((om = HIST_BETWEEN_OPERATIVE_VERB_GLOBAL_RE.exec(clause)) !== null) {
    if (
      HIST_CESSATION_VERB_RE.test(om[0]) &&
      HIST_CESSATION_PREFIX_RE.test(clause.slice(Math.max(0, om.index - 32), om.index))
    ) {
      continue;
    }
    operativePositions.push(om.index);
  }

  let fwdPtr = 0;
  let bwdPtr = 0;
  return expiredOccurrences.every(({ idx: expiredIdx, len: expiredLen }, occPos) => {
    const prevExpiredEnd =
      occPos > 0
        ? expiredOccurrences[occPos - 1].idx + expiredOccurrences[occPos - 1].len
        : 0;
    const nextExpiredStart =
      occPos + 1 < expiredOccurrences.length
        ? expiredOccurrences[occPos + 1].idx
        : clause.length;
    const beforeOcc = clause.slice(Math.max(0, expiredIdx - 80), expiredIdx);
    const afterOcc = clause.slice(expiredIdx + expiredLen, expiredIdx + expiredLen + 80);
    if (HIST_OPERATIVE_PREFIX_RE.test(beforeOcc) || HIST_OPERATIVE_SUFFIX_RE.test(afterOcc)) {
      return false;
    }

    while (fwdPtr < repIndexes.length && repIndexes[fwdPtr].idx < prevExpiredEnd) {
      fwdPtr += 1;
    }
    if (fwdPtr < repIndexes.length && repIndexes[fwdPtr].idx < expiredIdx) {
      const earliestRepIdx = repIndexes[fwdPtr].idx;
      const span = clause.slice(earliestRepIdx, expiredIdx);
      HIST_FORWARD_VERB_RE.lastIndex = 0;
      let m;
      while ((m = HIST_FORWARD_VERB_RE.exec(span)) !== null) {
        const beforeVerb = span.slice(Math.max(0, m.index - 40), m.index);
        const verbAbsEnd = earliestRepIdx + m.index + m[0].length;
        if (
          !HIST_NEGATED_REPLACE_VERB_PREFIX_RE.test(beforeVerb) &&
          !hasPositionInRange(operativePositions, verbAbsEnd, expiredIdx)
        ) {
          return true;
        }
      }
    }

    while (bwdPtr < repIndexes.length && repIndexes[bwdPtr].idx <= expiredIdx) {
      bwdPtr += 1;
    }
    let bwdEnd = bwdPtr;
    while (bwdEnd < repIndexes.length && repIndexes[bwdEnd].idx <= nextExpiredStart) {
      bwdEnd += 1;
    }
    if (bwdEnd > bwdPtr) {
      const spanStart = expiredIdx + expiredLen;
      const latestRepIdx = repIndexes[bwdEnd - 1].idx;
      const span = clause.slice(spanStart, latestRepIdx);
      HIST_PASSIVE_VERB_RE.lastIndex = 0;
      let repCursor = bwdPtr;
      let m;
      while ((m = HIST_PASSIVE_VERB_RE.exec(span)) !== null) {
        const verbAbsStart = spanStart + m.index;
        const verbAbsEnd = verbAbsStart + m[0].length;
        while (repCursor < bwdEnd && repIndexes[repCursor].idx < verbAbsEnd) {
          repCursor += 1;
        }
        if (repCursor >= bwdEnd) break;
        const beforeVerbTail = span.slice(Math.max(0, m.index - 40), m.index);
        if (
          !HIST_NEGATED_REPLACE_VERB_PREFIX_RE.test(beforeVerbTail) &&
          !hasPositionInRange(operativePositions, spanStart, verbAbsStart) &&
          !hasPositionInRange(operativePositions, verbAbsEnd, repIndexes[repCursor].idx)
        ) {
          return true;
        }
      }
    }

    return false;
  });
}

const MAX_EXTRACTED_CITATIONS = 500;
const CITATION_PARA_CONTEXT = new WeakMap();

function attachCitationParaContext(citation, paraContext) {
  if (citation && paraContext) {
    CITATION_PARA_CONTEXT.set(citation, paraContext);
  }
  return citation;
}

/**
 * Classifies an expired-statute citation across its full paragraph context:
 * Every clause mentioning the expired statute (by doc number OR canonical URI) must independently
 * qualify as either a lawful Art. 53 legacy confirmation transition (2026-07-01..2027-06-30) or a
 * non-operative historical replacement reference; if ANY clause (or this citation's own clause)
 * is operative or unqualified, returns `null` so the citation fails closed as `EXPIRED`.
 *
 * When invoked on citations extracted via `extractLegalCitations`, classifies against the full
 * non-serialized shared paragraph context (`CITATION_PARA_CONTEXT`) with per-(paragraph, statute)
 * caching so clauses over 480 characters are never truncated and memory stays O(paragraph size).
 */
function classifyExpiredCitationContext(
  docNumberOrUri,
  replacementStatutes,
  claimText,
  validDate,
  { transitionEndDate = null, paraContext = null } = {}
) {
  const expiredIds = collectStatuteIdentifiers(docNumberOrUri);
  if (expiredIds.length === 0) return null;
  const expiredIdRe = buildStatuteIdentifierRegex(expiredIds, "iu");
  const expiredGlobalRe = buildStatuteIdentifierRegex(expiredIds, "giu");

  const replacementIdList = Array.isArray(replacementStatutes)
    ? Array.from(new Set(replacementStatutes.flatMap((doc) => collectStatuteIdentifiers(doc)))).sort(
        (a, b) => b.length - a.length
      )
    : [];
  const repGlobalRe =
    replacementIdList.length > 0
      ? buildStatuteIdentifierRegex(replacementIdList, "giu")
      : null;

  const classifySingle = (clause, nextClause = null) => {
    if (isClauseArt53Transitional(clause, docNumberOrUri, validDate, nextClause)) {
      return "TRANSITIONAL";
    }
    if (
      isClauseHistoricalReplacement(
        clause,
        expiredGlobalRe,
        repGlobalRe,
        validDate,
        transitionEndDate
      )
    ) {
      return "HISTORICAL_REFERENCE";
    }
    return null;
  };

  const nextNonEmptyClause = (clauseList, idx) => {
    for (let j = idx + 1; j < clauseList.length; j += 1) {
      if (clauseList[j]) return clauseList[j];
    }
    return null;
  };

  if (paraContext?.paraState) {
    const { paraState, clauseIndex } = paraContext;
    const cacheKey = `${String(docNumberOrUri || "").toLowerCase()}|${validDate}|${transitionEndDate || ""}|${replacementIdList.join(",")}`;
    let cached = paraState.classificationCache.get(cacheKey);
    if (!cached) {
      if (!paraState.normalizedClauses) {
        paraState.normalizedClauses = paraState.clauses.map((c) =>
          normalizeCitationText(c).toLowerCase().trim()
        );
      }
      const clauseStatusMap = new Map();
      let matchingCount = 0;
      let allValid = true;
      for (let idx = 0; idx < paraState.normalizedClauses.length; idx += 1) {
        const clause = paraState.normalizedClauses[idx];
        if (!clause || !expiredIdRe.test(clause)) continue;
        matchingCount += 1;
        const status = classifySingle(clause, nextNonEmptyClause(paraState.normalizedClauses, idx));
        clauseStatusMap.set(idx, status);
        if (status === null) {
          allValid = false;
        }
      }
      cached = { allValid: matchingCount > 0 && allValid, clauseStatusMap };
      paraState.classificationCache.set(cacheKey, cached);
    }
    if (!cached.allValid) return null;
    const ownStatus = cached.clauseStatusMap.get(clauseIndex) ?? null;
    return ownStatus;
  }

  const normalizedClaim = normalizeCitationText(claimText || "").toLowerCase();
  if (!normalizedClaim) return null;
  const clauses = splitLegalClauses(normalizedClaim);
  const statuses = [];
  for (let idx = 0; idx < clauses.length; idx += 1) {
    const clause = clauses[idx];
    if (!clause || !expiredIdRe.test(clause)) continue;
    statuses.push(classifySingle(clause, nextNonEmptyClause(clauses, idx)));
  }
  if (statuses.length === 0 || statuses.some((s) => s === null)) {
    return null;
  }
  return statuses.includes("TRANSITIONAL") ? "TRANSITIONAL" : "HISTORICAL_REFERENCE";
}

const LEGAL_CLAUSE_SPLIT_GLOBAL_RE = /(?:;|(?<!\b(?:Arts?|Nos?|Secs?|Cls?|Pts?|Ch|vs))\.(?=\s|$))+/giu;

function computeClauseSpans(text) {
  const starts = [];
  const clauses = [];
  LEGAL_CLAUSE_SPLIT_GLOBAL_RE.lastIndex = 0;
  let lastEnd = 0;
  let m;
  while ((m = LEGAL_CLAUSE_SPLIT_GLOBAL_RE.exec(text)) !== null) {
    starts.push(lastEnd);
    clauses.push(text.slice(lastEnd, m.index).trim());
    lastEnd = m.index + m[0].length;
  }
  starts.push(lastEnd);
  clauses.push(text.slice(lastEnd).trim());
  return { starts, clauses };
}

function findClauseIndex(clauseStarts, pos) {
  let lo = 0;
  let hi = clauseStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (clauseStarts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function buildLineParagraphContexts(lines) {
  const contexts = new Array(lines.length);
  let nextParaId = 1;
  let block = null;
  const flush = () => {
    if (!block) return;
    const joined = block.parts.join(" ");
    const spans = computeClauseSpans(joined);
    const paraState = {
      id: nextParaId++,
      text: joined,
      clauseStarts: spans.starts,
      clauses: spans.clauses,
      normalizedClauses: null,
      classificationCache: new Map(),
    };
    for (const entry of block.entries) {
      contexts[entry.lineIdx] = { paraState, offset: entry.offset };
    }
    block = null;
  };
  for (let i = 0; i < lines.length; i += 1) {
    const normalized = normalizeCitationText(lines[i] ?? "");
    const trimmed = normalized.trim();
    if (!trimmed) {
      flush();
      const paraState = {
        id: nextParaId++,
        text: normalized,
        clauseStarts: [0],
        clauses: [""],
        normalizedClauses: null,
        classificationCache: new Map(),
      };
      contexts[i] = {
        paraState,
        offset: normalized.length - normalized.trimStart().length,
      };
      continue;
    }
    const isHeading = /^#{1,6}\s/.test(trimmed);
    const isTableRow =
      /^\|/.test(trimmed) || (trimmed.includes("|") && /^\|?[^|]+\|[^|]+/.test(trimmed));
    const isListItem = /^(?:[-*+]\s|\d+[.)]\s|>)/.test(trimmed);
    if (isHeading || isTableRow) {
      flush();
      const spans = computeClauseSpans(normalized);
      const paraState = {
        id: nextParaId++,
        text: normalized,
        clauseStarts: spans.starts,
        clauses: spans.clauses,
        normalizedClauses: null,
        classificationCache: new Map(),
      };
      contexts[i] = {
        paraState,
        offset: normalized.length - normalized.trimStart().length,
      };
      continue;
    }
    if (!block || isListItem) {
      flush();
      block = {
        parts: [trimmed],
        length: trimmed.length,
        entries: [{ lineIdx: i, offset: 0 }],
      };
    } else {
      const offset = block.length + 1;
      block.parts.push(trimmed);
      block.length += 1 + trimmed.length;
      block.entries.push({ lineIdx: i, offset });
    }
  }
  flush();
  return contexts;
}

/**
 * Extracts Vietnamese statutory numbers and Canonical ELI/AKN URIs from lines of text,
 * separating operative primary statutes from non-operative VBHN consolidated texts.
 */
export function extractLegalCitations(lines) {
  const all = [];
  const seen = new Set();
  const paragraphContexts = buildLineParagraphContexts(lines);
  let truncated = false;

  for (let i = 0; i < lines.length; i += 1) {
    if (truncated) break;
    const rawLine = normalizeCitationText(lines[i] ?? "");
    const lineNum = i + 1;
    const lineCtx = paragraphContexts[i];
    const paraState = lineCtx?.paraState || {
      id: -(i + 1),
      text: rawLine,
      clauseStarts: [0],
      clauses: [rawLine.trim()],
      normalizedClauses: null,
      classificationCache: new Map(),
    };
    const leadingSpaces = rawLine.length - rawLine.trimStart().length;
    const lineOffsetInPara = (lineCtx?.offset || 0) - leadingSpaces;

    CANONICAL_URI_RE.lastIndex = 0;
    let uriMatch;
    while ((uriMatch = CANONICAL_URI_RE.exec(rawLine)) !== null) {
      const candidate = uriMatch[1].toLowerCase();
      const paraMatchPos = Math.max(0, lineOffsetInPara + uriMatch.index);
      const clauseIndex = findClauseIndex(paraState.clauseStarts, paraMatchPos);
      const dedupeKey = `uri:${paraState.id}:${clauseIndex}:${candidate}`;
      if (seen.has(dedupeKey)) continue;
      if (all.length >= MAX_EXTRACTED_CITATIONS) {
        truncated = true;
        break;
      }
      seen.add(dedupeKey);
      const syntaxError = validateCanonicalUriSyntax(candidate);
      const citObj = {
        kind: "canonical_uri",
        raw: uriMatch[1],
        canonicalUri: candidate,
        citedDocNumber: null,
        citedArticle: null,
        line: lineNum,
        claimText: extractContextWindow(paraState.text, paraMatchPos, uriMatch[0].length, 480),
        invalidSyntax: Boolean(syntaxError),
        syntaxError,
        isVbhn: isConsolidatedVbhn(candidate),
      };
      attachCitationParaContext(citObj, { paraState, clauseIndex });
      all.push(citObj);
    }

    if (truncated) break;

    STATUTORY_NUMBER_RE.lastIndex = 0;
    let docMatch;
    let lastDocEnd = 0;
    while ((docMatch = STATUTORY_NUMBER_RE.exec(rawLine)) !== null) {
      const docNumber = normalizeDocNumber(docMatch[1]);
      const prefixStart = Math.max(lastDocEnd, docMatch.index - 120);
      const prefixWindow = rawLine.slice(prefixStart, docMatch.index);
      const docEnd = docMatch.index + docMatch[0].length;
      lastDocEnd = docEnd;
      let citedArticle = null;
      ARTICLE_REF_RE.lastIndex = 0;
      let artMatch;
      while ((artMatch = ARTICLE_REF_RE.exec(prefixWindow)) !== null) {
        citedArticle = artMatch[1];
      }
      if (!citedArticle) {
        const suffixWindow = rawLine.slice(docEnd, docEnd + 72);
        const followMatch = FOLLOWING_ARTICLE_RE.exec(suffixWindow);
        if (followMatch) {
          const afterArt = suffixWindow.slice(followMatch[0].length);
          if (!FOLLOWED_BY_STATUTE_RE.test(afterArt)) {
            citedArticle = followMatch[1];
            lastDocEnd = docEnd + followMatch[0].length;
          }
        }
      }

      const paraMatchPos = Math.max(0, lineOffsetInPara + docMatch.index);
      const clauseIndex = findClauseIndex(paraState.clauseStarts, paraMatchPos);
      const dedupeKey = `doc:${paraState.id}:${clauseIndex}:${docNumber}:${(citedArticle || "").toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      if (all.length >= MAX_EXTRACTED_CITATIONS) {
        truncated = true;
        break;
      }
      seen.add(dedupeKey);

      const citObj = {
        kind: "doc_number",
        raw: docMatch[1],
        citedDocNumber: docNumber,
        citedArticle,
        canonicalUri: null,
        line: lineNum,
        claimText: extractContextWindow(paraState.text, paraMatchPos, docMatch[0].length, 480),
        invalidSyntax: false,
        syntaxError: null,
        isVbhn: isConsolidatedVbhn(docNumber),
      };
      attachCitationParaContext(citObj, { paraState, clauseIndex });
      all.push(citObj);
    }
  }

  const partitioned = partitionOperativeAndVbhn(all);
  return {
    all,
    operative: partitioned.operative,
    consolidatedVbhn: partitioned.consolidatedVbhn,
    truncated,
  };
}

/**
 * Deterministic offline citation verification at `asOfDate`.
 */
export function verifyCitationOffline(citation, asOfDate) {
  const validDate = validateIsoDate(asOfDate, "as_of_date");

  if (citation.invalidSyntax) {
    return {
      ...citation,
      mode: "offline",
      asOfDate: validDate,
      docNumber: citation.raw,
      verdict: "invalid_syntax",
      status: "INVALID_SYNTAX",
      severity: "high",
      verified: false,
      superseded: false,
      isVbhn: Boolean(citation.isVbhn),
      resolvedUrl: null,
      warnings: [citation.syntaxError || "Invalid canonical ELI/AKN URI syntax."],
      finding: {
        source: "citation",
        ruleId: "citation-invalid-uri",
        category: "citation_verification",
        severity: "high",
        line: citation.line ?? null,
        orderId: citation.orderId || null,
        sellerId: citation.sellerId || null,
        excerpt: citation.claimText || citation.raw,
        title: {
          en: `Invalid canonical legal URI: ${citation.raw}`,
          vi: `Canonical URI pháp luật không hợp lệ: ${citation.raw}`,
        },
        riskSummary: {
          en: citation.syntaxError || "Canonical URI does not conform to vn/{doc_type}/{year}/{slug}.",
          vi: `Định dạng Canonical URI không hợp lệ (${citation.syntaxError || "sai cấu trúc ELI/AKN"}).`,
        },
        remediation: {
          en: "Replace with a valid canonical URI (vn/{doc_type}/{year}/{slug}) verified via https://luat.app/.",
          vi: "Thay thế bằng Canonical URI hợp lệ (vn/{doc_type}/{year}/{slug}) đã đối chiếu tại https://luat.app/.",
        },
        statutoryRefs: [],
      },
    };
  }

  const fixture = lookupOfflineFixture(citation);
  const isVbhn = Boolean(citation.isVbhn || fixture?.is_vbhn || isConsolidatedVbhn(citation));

  if (isVbhn) {
    const usePost2026Primary =
      validDate >= DECREE_252_2026_EFFECTIVE_DATE &&
      Boolean(fixture?.primary_doc_number_from_2026_07_01);
    const primaryRef =
      (usePost2026Primary ? fixture.primary_doc_number_from_2026_07_01 : fixture?.primary_doc_number) ||
      "underlying operative Law/Decree";
    const primaryUri = usePost2026Primary ? fixture.primary_uri_from_2026_07_01 : fixture?.primary_uri;
    const resolvedUrl =
      primaryUri && !validateCanonicalUriSyntax(primaryUri)
        ? buildLuatAppUriUrl(primaryUri)
        : null;
    return {
      ...citation,
      mode: "offline",
      asOfDate: validDate,
      docNumber: fixture?.doc_number || citation.citedDocNumber || citation.raw,
      canonicalUri: citation.canonicalUri || fixture?.canonical_uri || null,
      title: fixture?.title || "Consolidated Text (Văn bản hợp nhất — non-operative)",
      verdict: fixture ? "vbhn_non_operative" : "vbhn_unverified_offline",
      status: fixture ? "VBHN_NON_OPERATIVE" : "VBHN_UNVERIFIED_OFFLINE",
      severity: "medium",
      verified: Boolean(fixture),
      superseded: false,
      isVbhn: true,
      resolvedUrl,
      warnings: fixture
        ? [VBHN_WARNING.en]
        : [
            VBHN_WARNING.en,
            `Consolidated text ${citation.citedDocNumber || citation.raw} is not in the offline fixture set; verify live via https://api.dos.ai/v1/law.`,
          ],
      finding: {
        source: "citation",
        ruleId: "citation-vbhn-non-operative",
        category: "vbhn_separation",
        severity: "medium",
        line: citation.line ?? null,
        orderId: citation.orderId || null,
        sellerId: citation.sellerId || null,
        excerpt: citation.claimText || citation.raw,
        title: {
          en: `Non-operative consolidated text (VBHN) cited: ${fixture?.doc_number || citation.raw}`,
          vi: `Trích dẫn Văn bản hợp nhất (VBHN) không có hiệu lực thay thế văn bản gốc: ${fixture?.doc_number || citation.raw}`,
        },
        riskSummary: {
          en: VBHN_WARNING.en,
          vi: VBHN_WARNING.vi,
        },
        remediation: {
          en: `Cite the operative primary statute directly (${primaryRef}) instead of relying on the editorial VBHN text.`,
          vi: `Viện dẫn trực tiếp văn bản quy phạm pháp luật gốc (${primaryRef}) thay vì chỉ dẫn chiếu VBHN.`,
        },
        statutoryRefs: fixture ? [primaryRef] : [],
      },
    };
  }

  if (fixture) {
    const resolvedUrl = buildLuatAppUriUrl(fixture.canonical_uri);
    const citesEarlyArt52 =
      Boolean(fixture.early_hkd_valid_from) &&
      (citation.citedArticle
        ? /^(?:điều|dieu|art\.?|article)\s+52$/iu.test(String(citation.citedArticle).trim())
        : /\/art-52(?:\/|$)/i.test(String(citation.canonicalUri || "")));
    const effectiveValidFrom = citesEarlyArt52 ? fixture.early_hkd_valid_from : fixture.valid_from;

    if (validDate < effectiveValidFrom) {
      return {
        ...citation,
        mode: "offline",
        asOfDate: validDate,
        docNumber: fixture.doc_number,
        canonicalUri: citation.canonicalUri || fixture.canonical_uri,
        title: fixture.title,
        verdict: "not_yet_effective",
        status: "NOT_YET_EFFECTIVE",
        severity: "medium",
        verified: false,
        superseded: false,
        isVbhn: false,
        resolvedUrl,
        warnings: [
          `${fixture.doc_number} takes effect on ${effectiveValidFrom} (not yet effective as of ${validDate}).`,
        ],
        finding: {
          source: "citation",
          ruleId: "citation-not-yet-effective",
          category: "citation_verification",
          severity: "medium",
          line: citation.line ?? null,
          orderId: citation.orderId || null,
          sellerId: citation.sellerId || null,
          excerpt: citation.claimText || citation.raw,
          title: {
            en: `Statute ${fixture.doc_number} is not yet effective on ${validDate}`,
            vi: `Văn bản ${fixture.doc_number} chưa có hiệu lực vào ngày ${validDate}`,
          },
          riskSummary: {
            en: `${fixture.doc_number} enters into force on ${effectiveValidFrom}. Citing it as operative on ${validDate} causes temporal compliance drift.`,
            vi: `${fixture.doc_number} có hiệu lực từ ${effectiveValidFrom}, chưa áp dụng tại thời điểm ${validDate}.`,
          },
          remediation: {
            en: `Cite the operative statute in force on ${validDate} and note the ${effectiveValidFrom} transition separately.`,
            vi: `Dẫn chiếu văn bản đang có hiệu lực tại ngày ${validDate} và ghi chú riêng mốc chuyển tiếp ${effectiveValidFrom}.`,
          },
          statutoryRefs: [fixture.doc_number],
        },
      };
    }

    if (fixture.expired_on && validDate >= fixture.expired_on) {
      const replacementStatutes = Array.isArray(fixture.replaced_by_statutes) && fixture.replaced_by_statutes.length > 0
        ? fixture.replaced_by_statutes
        : fixture.replaced_by_doc_number
          ? [fixture.replaced_by_doc_number]
          : [];
      const replacementLabel =
        replacementStatutes.length > 0 ? replacementStatutes.join(" & ") : "successor statute";

      // Recognize lawful Art. 53 transition (2026-07-01..2027-06-30) and/or non-operative
      // historical replacement references — every clause citing this decree must qualify.
      const contextStatus = classifyExpiredCitationContext(
        fixture.doc_number,
        replacementStatutes,
        citation.claimText,
        validDate,
        {
          transitionEndDate: fixture.transition_end_date || null,
          paraContext: CITATION_PARA_CONTEXT.get(citation) || null,
        }
      );
      if (contextStatus === "TRANSITIONAL" && fixture.transition_statute && fixture.transition_end_date) {
        return {
          ...citation,
          mode: "offline",
          asOfDate: validDate,
          docNumber: fixture.doc_number,
          canonicalUri: citation.canonicalUri || fixture.canonical_uri,
          title: fixture.title,
          verdict: "transitional",
          status: "TRANSITIONAL",
          severity: null,
          verified: true,
          superseded: false,
          transitional: true,
          transitionEndDate: fixture.transition_end_date,
          replacedBy: fixture.replaced_by_doc_number || null,
          isVbhn: false,
          resolvedUrl,
          warnings: [
            `${fixture.doc_number} was repealed on ${fixture.expired_on} by ${replacementLabel}; recognized solely under ${fixture.transition_statute} ${fixture.transition_article} legacy MOIT confirmation transition through ${fixture.transition_end_date}.`,
          ],
          finding: null,
        };
      }
      if (contextStatus === "HISTORICAL_REFERENCE") {
        return {
          ...citation,
          mode: "offline",
          asOfDate: validDate,
          docNumber: fixture.doc_number,
          canonicalUri: citation.canonicalUri || fixture.canonical_uri,
          title: fixture.title,
          verdict: "historical_reference",
          status: "HISTORICAL_REFERENCE",
          severity: null,
          verified: true,
          superseded: false,
          historicalReference: true,
          replacedBy: fixture.replaced_by_doc_number || null,
          isVbhn: false,
          resolvedUrl,
          warnings: [
            `${fixture.doc_number} expired on ${fixture.expired_on}; cited in historical/replacement context alongside operative ${replacementLabel}.`,
          ],
          finding: null,
        };
      }

      const transitionNoteEn =
        fixture.transition_statute && fixture.transition_end_date
          ? validDate <= fixture.transition_end_date
            ? ` Only pre-${fixture.expired_on} MOIT confirmations remain eligible for ${fixture.transition_statute} ${fixture.transition_article} transition through ${fixture.transition_end_date} while amending dossiers.`
            : ` The ${fixture.transition_statute} ${fixture.transition_article} legacy transition window also ended on ${fixture.transition_end_date}.`
          : "";
      const transitionNoteVi =
        fixture.transition_statute && fixture.transition_end_date
          ? validDate <= fixture.transition_end_date
            ? ` Chỉ các nền tảng đã được xác nhận/đăng ký trước ${fixture.expired_on} mới được chuyển tiếp theo Điều 53 ${fixture.transition_statute} đến hết ${fixture.transition_end_date} trong khi nộp hồ sơ sửa đổi.`
            : ` Thời hạn chuyển tiếp theo Điều 53 ${fixture.transition_statute} cũng đã chấm dứt vào ${fixture.transition_end_date}.`
          : "";

      return {
        ...citation,
        mode: "offline",
        asOfDate: validDate,
        docNumber: fixture.doc_number,
        canonicalUri: citation.canonicalUri || fixture.canonical_uri,
        title: fixture.title,
        verdict: "expired",
        status: "EXPIRED",
        severity: "high",
        verified: false,
        superseded: true,
        replacedBy: fixture.replaced_by_doc_number || null,
        isVbhn: false,
        resolvedUrl,
        warnings: [
          `${fixture.doc_number} expired/was superseded on ${fixture.expired_on}; replaced by ${replacementLabel}.${transitionNoteEn}`,
        ],
        finding: {
          source: "citation",
          ruleId: "citation-expired-superseded",
          category: "citation_verification",
          severity: "high",
          line: citation.line ?? null,
          orderId: citation.orderId || null,
          sellerId: citation.sellerId || null,
          excerpt: citation.claimText || citation.raw,
          title: {
            en: `Expired/superseded statute cited: ${fixture.doc_number} (replaced by ${replacementLabel} from ${fixture.expired_on})`,
            vi: `Trích dẫn văn bản đã hết hiệu lực: ${fixture.doc_number} (thay thế bởi ${replacementLabel} từ ${fixture.expired_on})`,
          },
          riskSummary: {
            en: `${fixture.doc_number} ceased to apply on ${fixture.expired_on} and was replaced by ${replacementLabel}.${transitionNoteEn} Relying on expired law exposes platform terms and tax workflows to audit findings.`,
            vi: `${fixture.doc_number} đã hết hiệu lực/được thay thế từ ngày ${fixture.expired_on} bởi ${replacementLabel}.${transitionNoteVi}`,
          },
          remediation: {
            en: `Update citation from ${fixture.doc_number} to operative statute ${replacementLabel} (verified at https://luat.app/).`,
            vi: `Cập nhật dẫn chiếu từ ${fixture.doc_number} sang văn bản đang có hiệu lực ${replacementLabel}.`,
          },
          statutoryRefs: [fixture.doc_number, ...replacementStatutes],
        },
      };
    }

    const activeAmendments = [];
    if (Array.isArray(fixture.amendments)) {
      for (const am of fixture.amendments) {
        if (am && am.effective_from && validDate >= am.effective_from) {
          activeAmendments.push(am);
        }
      }
    } else if (fixture.amended_on && validDate >= fixture.amended_on && fixture.amended_by_doc_number) {
      activeAmendments.push({
        doc_number: fixture.amended_by_doc_number,
        effective_from: fixture.amended_on,
      });
    }
    const isAmended = activeAmendments.length > 0;
    return {
      ...citation,
      mode: "offline",
      asOfDate: validDate,
      docNumber: fixture.doc_number,
      canonicalUri: citation.canonicalUri || fixture.canonical_uri,
      title: fixture.title,
      verdict: "supported",
      status: isAmended ? "AMENDED" : "EFFECTIVE",
      severity: null,
      verified: true,
      superseded: false,
      isVbhn: false,
      resolvedUrl,
      warnings: isAmended
        ? [
            `${fixture.doc_number} was amended by ${activeAmendments.map((a) => `${a.doc_number} (${a.effective_from})`).join(", ")}.`,
          ]
        : [],
      finding: null,
    };
  }

  return {
    ...citation,
    mode: "offline",
    asOfDate: validDate,
    docNumber: citation.citedDocNumber || citation.raw,
    canonicalUri: citation.canonicalUri || null,
    title: null,
    verdict: "unverified_offline",
    status: "UNVERIFIED_OFFLINE",
    severity: "medium",
    verified: false,
    superseded: false,
    isVbhn: false,
    resolvedUrl:
      citation.canonicalUri && !validateCanonicalUriSyntax(citation.canonicalUri)
        ? buildLuatAppUriUrl(citation.canonicalUri)
        : null,
    warnings: [
      `Citation ${citation.citedDocNumber || citation.raw} is not in the offline fixture set; verify live via https://api.dos.ai/v1/law.`,
    ],
    finding: {
      source: "citation",
      ruleId: "citation-unverified-offline",
      category: "citation_verification",
      severity: "medium",
      line: citation.line ?? null,
      orderId: citation.orderId || null,
      sellerId: citation.sellerId || null,
      excerpt: citation.claimText || citation.raw,
      title: {
        en: `Citation ${citation.citedDocNumber || citation.raw} requires live DOS Legal API verification`,
        vi: `Trích dẫn ${citation.citedDocNumber || citation.raw} cần xác minh trực tuyến qua DOS Legal API`,
      },
      riskSummary: {
        en: "Offline fixture table does not include this document number; run live verification with DOS_API_KEY.",
        vi: "Bộ dữ liệu ngoại tuyến chưa có văn bản này; hãy chạy chế độ trực tuyến với DOS_API_KEY để đối chiếu chính thức.",
      },
      remediation: {
        en: "Run without --offline (with server-side DOS_API_KEY) to verify via POST /v1/law/citations/verify.",
        vi: "Chạy chế độ trực tuyến (có DOS_API_KEY phía máy chủ) để xác minh qua POST /v1/law/citations/verify.",
      },
      statutoryRefs: [],
    },
  };
}

// ---------------------------------------------------------------------------
// Offline Business Risk Lookup & Regulatory Impact Fixtures
// ---------------------------------------------------------------------------

export const OFFLINE_CLEAN_CORPORATE_MSTS = Object.freeze(new Set(["0101234565", "0100112437"]));

export function buildOfflineBusinessRiskFixture(taxCode, nowIso = new Date().toISOString()) {
  const deepLinks = {
    gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
    gdt_einvoice_lookup: "https://hoadondientu.gdt.gov.vn/",
    gdt_ecommerce_portal: "https://thuongmaidientu.gdt.gov.vn/",
    business_registry_lookup: "https://dangkykinhdoanh.gov.vn/",
  };

  if (taxCode === "0309999997") {
    return {
      tax_code: taxCode,
      evaluated_at: nowIso,
      entity_profile: {
        tax_code: taxCode,
        entity_kind: "enterprise",
        company_name: "CÔNG TY TNHH TMĐT RỦI RO MẪU (OFFLINE FIXTURE)",
        tax_status_code: "06",
        tax_status_verbatim: "NNT không hoạt động tại địa chỉ đã đăng ký",
        degraded: false,
      },
      overall_status: "adverse_bulletin_recorded",
      confirmed_signals: [
        {
          notice_type: "tax_abandoned_address",
          notice_number: "TB-2026/CCT-Q1-117",
          notice_date: "2026-06-20",
          is_active: true,
          source_url: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
        },
      ],
      upcoming_notices: [],
      fuzzy_candidates: [],
      official_deep_links: deepLinks,
      coverage_disclaimers: [BILINGUAL_DISCLAIMER.vi],
    };
  }

  if (taxCode === "0102030405") {
    return {
      tax_code: taxCode,
      evaluated_at: nowIso,
      entity_profile: {
        tax_code: taxCode,
        entity_kind: "not_found",
        company_name: null,
        tax_status_code: null,
        tax_status_verbatim: "Không tìm thấy thông tin NNT",
        degraded: false,
      },
      overall_status: "not_found",
      confirmed_signals: [],
      upcoming_notices: [],
      fuzzy_candidates: [],
      official_deep_links: deepLinks,
      coverage_disclaimers: [BILINGUAL_DISCLAIMER.vi],
    };
  }

  if (OFFLINE_CLEAN_CORPORATE_MSTS.has(taxCode)) {
    return {
      tax_code: taxCode,
      evaluated_at: nowIso,
      entity_profile: {
        tax_code: taxCode,
        entity_kind: "enterprise",
        company_name: "CÔNG TY CỔ PHẦN THƯƠNG MẠI ĐIỆN TỬ MẪU (OFFLINE)",
        tax_status_code: "00",
        tax_status_verbatim: "NNT đang hoạt động (đã được cấp GCN ĐKT)",
        degraded: false,
      },
      overall_status: "no_adverse_record",
      confirmed_signals: [],
      upcoming_notices: [],
      fuzzy_candidates: [],
      official_deep_links: deepLinks,
      coverage_disclaimers: [BILINGUAL_DISCLAIMER.vi],
    };
  }

  // Fail-closed: unknown MSTs/CCCDs in offline mode must NEVER return a fabricated clean status
  return {
    tax_code: taxCode,
    evaluated_at: nowIso,
    entity_profile: {
      tax_code: taxCode,
      entity_kind: "not_found",
      company_name: null,
      tax_status_code: null,
      tax_status_verbatim: "Chưa xác minh ngoại tuyến (cần chạy chế độ trực tuyến với DOS_API_KEY)",
      degraded: true,
    },
    overall_status: "status_unverified",
    confirmed_signals: [],
    upcoming_notices: [],
    fuzzy_candidates: [],
    official_deep_links: deepLinks,
    coverage_disclaimers: [BILINGUAL_DISCLAIMER.vi],
  };
}

export function sanitizeEntityProfile(profile) {
  const safe = { entity_type: "llc" };
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) {
    return safe;
  }
  if (typeof profile.entity_type === "string" && VALID_ENTITY_TYPES.has(profile.entity_type.trim())) {
    safe.entity_type = profile.entity_type.trim();
  }
  if (typeof profile.industry_code === "string" && profile.industry_code.trim()) {
    safe.industry_code = profile.industry_code.trim().slice(0, 64);
  }
  if (
    typeof profile.annual_revenue_vnd === "number" &&
    Number.isFinite(profile.annual_revenue_vnd) &&
    profile.annual_revenue_vnd >= 0
  ) {
    safe.annual_revenue_vnd = profile.annual_revenue_vnd;
  }
  if (
    typeof profile.employee_count === "number" &&
    Number.isInteger(profile.employee_count) &&
    profile.employee_count >= 0
  ) {
    safe.employee_count = profile.employee_count;
  }
  if (typeof profile.region_code === "string" && profile.region_code.trim()) {
    safe.region_code = profile.region_code.trim().slice(0, 64);
  }
  if (
    typeof profile.tax_method === "string" &&
    ["deduction", "direct", "presumptive"].includes(profile.tax_method.trim())
  ) {
    safe.tax_method = profile.tax_method.trim();
  }
  return safe;
}

const SUPPORTED_OFFLINE_IMPACT_URIS = Object.freeze(
  new Set([
    "vn/nd/2025/117-nd-cp",
    "vn/nd/2026/252-nd-cp",
    "vn/nd/2026/248-nd-cp",
    "vn/luat/2025/122-2025-qh15",
    "vn/luat/2025/108-2025-qh15",
    "vn/luat/2024/48-2024-qh15",
    "vn/nd/2026/254-nd-cp",
  ])
);

/**
 * Deterministic offline regulatory impact delta for 2025-2026 e-commerce & tax reforms
 * (`117/2025/NĐ-CP` -> `252/2026/NĐ-CP`, `52/2013` + `85/2021` -> `122/2025/QH15` + `248/2026/NĐ-CP`,
 * `108/2025/QH15`, `48/2024/QH15`, and `254/2026/NĐ-CP`).
 */
export function buildOfflineEcommerceTaxImpact({
  docUri = null,
  dateA = "2025-06-30",
  dateB = "2026-07-15",
  entityProfile = { entity_type: "llc", industry_code: "ecommerce_marketplace" },
} = {}) {
  const validA = validateIsoDate(dateA, "date_a");
  const validB = validateIsoDate(dateB, "date_b");
  if (validA > validB) {
    throw new Error(`date_a (${validA}) must be <= date_b (${validB})`);
  }
  const defaultDocUri =
    validB >= DECREE_252_2026_EFFECTIVE_DATE ? "vn/nd/2026/252-nd-cp" : "vn/nd/2025/117-nd-cp";
  const rawDocUri = String(docUri || defaultDocUri).trim().toLowerCase();
  const normalizedUri = !validateCanonicalUriSyntax(rawDocUri)
    ? validateCanonicalUri(rawDocUri)
    : rawDocUri.split("#")[0];
  if (!SUPPORTED_OFFLINE_IMPACT_URIS.has(normalizedUri)) {
    return {
      mode: "offline_unverified",
      target_uri: normalizedUri,
      date_a: validA,
      date_b: validB,
      entity_profile: sanitizeEntityProfile(entityProfile),
      impact_level: "unverified_offline",
      added_obligations: [],
      modified_obligations: [],
      removed_obligations: [],
      affected_rule_codes: [],
      action_items: [
        `Run live POST /v1/law/compliance/impact against https://api.dos.ai/v1/law for ${normalizedUri}.`,
      ],
      transition_notes: [],
      human_review_required: true,
      warnings: [
        `Offline impact fixture does not cover "${normalizedUri}"; verify live via POST /v1/law/compliance/impact.`,
      ],
    };
  }

  const isAllOrDecree117 = normalizedUri === "vn/nd/2025/117-nd-cp";
  const isDecree252 = normalizedUri === "vn/nd/2026/252-nd-cp";
  const isDecree248 = normalizedUri === "vn/nd/2026/248-nd-cp";
  const isLaw122 = normalizedUri === "vn/luat/2025/122-2025-qh15";
  const isLaw48 = normalizedUri === "vn/luat/2024/48-2024-qh15";
  const isLaw108 = normalizedUri === "vn/luat/2025/108-2025-qh15";
  const isDecree254 = normalizedUri === "vn/nd/2026/254-nd-cp";
  const isPrimaryTaxBundle = isAllOrDecree117 || isDecree252;

  const crossesDecree117 =
    validA < DECREE_117_2025_EFFECTIVE_DATE && validB >= DECREE_117_2025_EFFECTIVE_DATE;
  const crossesLaw108Hkd =
    validA < LAW_108_2025_HKD_EFFECTIVE_DATE && validB >= LAW_108_2025_HKD_EFFECTIVE_DATE;
  const crossesLaw108General =
    validA < LAW_108_2025_EFFECTIVE_DATE && validB >= LAW_108_2025_EFFECTIVE_DATE;
  const crossesDecree252 =
    validA < DECREE_252_2026_EFFECTIVE_DATE && validB >= DECREE_252_2026_EFFECTIVE_DATE;
  const crossesDecree248 =
    validA < DECREE_248_2026_EFFECTIVE_DATE && validB >= DECREE_248_2026_EFFECTIVE_DATE;
  const crossesDecree254 =
    validA < DECREE_254_2026_EFFECTIVE_DATE && validB >= DECREE_254_2026_EFFECTIVE_DATE;

  const added = [];
  const modified = [];
  const actionItems = [];

  if (crossesDecree117 && isPrimaryTaxBundle) {
    added.push(
      {
        rule_code: "DECREE-117-2025-WITHHOLDING",
        domain: "tax",
        title:
          "Mandatory platform VAT & PIT withholding on payment-enabled e-commerce platforms for household/individual sellers (Goods 1%/0.5%-1%, Services 5%/2%-5%, Transport/Attached 3%/1.5%-2%)",
        effective_from: DECREE_117_2025_EFFECTIVE_DATE,
      },
      {
        rule_code: "LAW-48-2024-5M-CASHLESS",
        domain: "tax",
        title:
          "VAT Law 48/2024/QH15 & Decree 181/2025/NĐ-CP unconditional 5,000,000 VND cashless payment threshold for input VAT deduction",
        effective_from: LAW_48_2024_EFFECTIVE_DATE,
      },
      {
        rule_code: "DECREE-168-2025-ENTERPRISE-REG",
        domain: "enterprise",
        title:
          "Decree 168/2025/NĐ-CP replaces Decree 01/2021/NĐ-CP for enterprise & HKD registration verification (#545)",
        effective_from: DECREE_168_2025_EFFECTIVE_DATE,
      }
    );
    actionItems.push(
      "Enable automated platform VAT & PIT withholding on every completed settlement for household/individual sellers on payment-enabled platforms from 2025-07-01 (Decree 117/2025/NĐ-CP -> Decree 252/2026/NĐ-CP from 2026-07-01).",
      "Collect and verify 10-digit MST or 12-digit CCCD (Circular 86/2024/TT-BTC) and residency status for all marketplace sellers.",
      "Enforce the Law 48/2024/QH15 5,000,000 VND cashless settlement gate for corporate B2B e-invoices."
    );
  } else if (crossesDecree117 && isLaw48) {
    added.push({
      rule_code: "LAW-48-2024-5M-CASHLESS",
      domain: "tax",
      title:
        "VAT Law 48/2024/QH15 & Decree 181/2025/NĐ-CP unconditional 5,000,000 VND cashless payment threshold for input VAT deduction",
      effective_from: LAW_48_2024_EFFECTIVE_DATE,
    });
    actionItems.push(
      "Enforce the Law 48/2024/QH15 5,000,000 VND cashless settlement gate for corporate B2B e-invoices."
    );
  }

  if (crossesLaw108Hkd && (isPrimaryTaxBundle || isLaw108)) {
    added.push({
      rule_code: "LAW-108-2025-ART52-HKD-DECLARATION",
      domain: "tax",
      title:
        "Tax Administration Law 108/2025/QH15 Art. 52 transitions household businesses from presumptive tax to declaration & e-invoice compliance (general Law 108/2025 cutover: 2026-07-01)",
      effective_from: LAW_108_2025_HKD_EFFECTIVE_DATE,
    });
    actionItems.push(
      "Update seller onboarding policies and HKD guidance from Law 38/2019/QH14 presumptive tax to Law 108/2025/QH15 Art. 52 declaration & e-invoice compliance (HKD effective 2026-01-01; general Law 108/2025 effective 2026-07-01)."
    );
  }

  if (crossesLaw108General && (isPrimaryTaxBundle || isLaw108)) {
    modified.push({
      rule_code: "LAW-108-2025-GENERAL-CUTOVER",
      domain: "tax",
      change_summary:
        "Tax Administration Law 108/2025/QH15 takes general effect on 2026-07-01, replacing Law 38/2019/QH14 across tax administration workflows (following Art. 52 HKD transition on 2026-01-01).",
      effective_from: LAW_108_2025_EFFECTIVE_DATE,
    });
    actionItems.push(
      "Replace remaining Law 38/2019/QH14 tax administration citations and workflows with Law 108/2025/QH15 effective 2026-07-01."
    );
  }

  if (crossesDecree252 && isPrimaryTaxBundle) {
    modified.push({
      rule_code: "DECREE-252-2026-WITHHOLDING-REPLACEMENT",
      domain: "tax",
      change_summary:
        "Decree 252/2026/NĐ-CP (Art. 74(3)(a)-(b),(d), effective 2026-07-01) replaces Decrees 117/2025/NĐ-CP, 126/2020/NĐ-CP, and 91/2022/NĐ-CP; Ch. III (Arts. 43-46) governs platform withholding and Art. 44(2)(b) mandates highest-rate withholding when goods vs. services cannot be determined.",
      effective_from: DECREE_252_2026_EFFECTIVE_DATE,
    });
    actionItems.push(
      "Update platform withholding legal basis from Decree 117/2025/NĐ-CP & 91/2022/NĐ-CP to Decree 252/2026/NĐ-CP (Arts. 43-46) and enforce Art. 44(2)(b) highest-rate fallback (5% VAT + 2% resident / 5% non-resident PIT) for undetermined transactions from 2026-07-01."
    );
  }

  if (crossesDecree248 && (isPrimaryTaxBundle || isDecree248 || isLaw122)) {
    modified.push({
      rule_code: "LAW-122-2025-DECREE-248-2026-ECOMMERCE",
      domain: "ecommerce",
      change_summary:
        "E-Commerce Law 122/2025/QH15 & Decree 248/2026/NĐ-CP (effective 2026-07-01) repeal Decrees 52/2013/NĐ-CP and 85/2021/NĐ-CP, subject to Art. 53 transition through 2027-06-30 for pre-2026-07-01 confirmed/registered platforms.",
      effective_from: DECREE_248_2026_EFFECTIVE_DATE,
    });
    actionItems.push(
      "Update marketplace registration & seller KYC terms from Decrees 52/2013/NĐ-CP & 85/2021/NĐ-CP to E-Commerce Law 122/2025/QH15 & Decree 248/2026/NĐ-CP (legacy MOIT confirmations must file dossier amendments by 2027-06-30 under Art. 53)."
    );
  }

  if (crossesDecree254 && (isPrimaryTaxBundle || isDecree254)) {
    modified.push({
      rule_code: "DECREE-254-2026-EINVOICE",
      domain: "tax",
      change_summary:
        "Decree 254/2026/NĐ-CP replaces Decrees 123/2020/NĐ-CP and 70/2025/NĐ-CP for e-invoices and POS receipts from 2026-07-01.",
    });
    actionItems.push(
      "Migrate corporate & HKD e-invoice citations and XML integrations from Decree 123/2020/NĐ-CP & 70/2025/NĐ-CP to Decree 254/2026/NĐ-CP (effective 2026-07-01)."
    );
  }

  const hasHighImpact = added.length > 0 || modified.length > 0;

  return {
    mode: "offline_dry_run",
    target_uri: normalizedUri,
    date_a: validA,
    date_b: validB,
    entity_profile: sanitizeEntityProfile(entityProfile),
    impact_level: hasHighImpact ? "high" : "low",
    added_obligations: added,
    modified_obligations: modified,
    removed_obligations: [],
    affected_rule_codes: [
      ...added.map((a) => a.rule_code),
      ...modified.map((m) => m.rule_code),
    ],
    action_items:
      actionItems.length > 0
        ? actionItems
        : [
            "Continue monitoring Decree 252/2026/NĐ-CP, E-Commerce Law 122/2025/QH15, Decree 248/2026/NĐ-CP (Art. 53 deadline 2027-06-30), and Law 108/2025/QH15 implementing circulars.",
          ],
    transition_notes: [
      "Decree 117/2025/NĐ-CP effective 2025-07-01..2026-06-30; Law 108/2025/QH15 Art. 52 effective 2026-01-01; Decree 252/2026/NĐ-CP, Law 122/2025/QH15, Decree 248/2026/NĐ-CP & Decree 254/2026/NĐ-CP effective 2026-07-01 (Art. 53 legacy MOIT transition ends 2027-06-30).",
    ],
    human_review_required: true,
    warnings: [
      "Offline deterministic fixture; verify live obligations via POST /v1/law/compliance/impact on https://api.dos.ai/v1/law.",
    ],
  };
}

// ---------------------------------------------------------------------------
// Live DOS Legal Core REST v1 Client
// ---------------------------------------------------------------------------

function sanitizeRiskSignals(signals) {
  if (!Array.isArray(signals)) return [];
  return signals
    .filter((s) => s && typeof s === "object")
    .map((s) => ({
      ...s,
      ...(Object.hasOwn(s, "source_url")
        ? { source_url: sanitizeOfficialLegalUrl(s.source_url) }
        : {}),
    }));
}

function sanitizeOfficialDeepLinks(deepLinks) {
  if (!deepLinks || typeof deepLinks !== "object" || Array.isArray(deepLinks)) {
    return {};
  }
  const safe = {};
  for (const [k, v] of Object.entries(deepLinks)) {
    safe[k] = typeof v === "string" ? sanitizeOfficialLegalUrl(v) : null;
  }
  return safe;
}

function sanitizeBusinessRiskResponse(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return data;
  }
  return {
    ...data,
    confirmed_signals: sanitizeRiskSignals(data.confirmed_signals),
    upcoming_notices: sanitizeRiskSignals(data.upcoming_notices),
    ...(Object.hasOwn(data, "official_deep_links")
      ? { official_deep_links: sanitizeOfficialDeepLinks(data.official_deep_links) }
      : {}),
  };
}

/**
 * Zero-dependency DOS Legal Core REST v1 client calling:
 * - POST /v1/law/citations/verify
 * - POST /v1/law/effectiveness
 * - POST /v1/law/risk/lookup
 * - POST /v1/law/compliance/impact
 */
export class DosLawEcommerceClient {
  constructor({
    apiKey = "",
    baseUrl = DEFAULT_DOS_LAW_BASE_URL,
    allowLoopback = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    auditDeadlineMs = 45_000,
    maxConsecutiveFailures = 3,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    fetchImpl = globalThis.fetch,
  } = {}) {
    this.apiKey = typeof apiKey === "string" ? apiKey.trim() : "";
    this.baseUrl = validateDosLawBaseUrl(baseUrl, { allowLoopback });
    this.expectedOrigin = new URL(this.baseUrl).origin;
    this.allowLoopback = Boolean(allowLoopback);
    this.timeoutMs = timeoutMs;
    this.maxResponseBytes = maxResponseBytes;
    this.fetchImpl = fetchImpl;
    this.cache = new Map();
    this.failedCache = new Map();
    this.maxRequests = MAX_LIVE_REQUESTS_PER_AUDIT;
    this.requestCount = 0;
    this.maxConsecutiveFailures =
      Number.isInteger(maxConsecutiveFailures) && maxConsecutiveFailures > 0
        ? maxConsecutiveFailures
        : 3;
    this.consecutiveFailures = 0;
    this.circuitTrippedReason = null;
    this.deadlineAt =
      Number.isFinite(auditDeadlineMs) && auditDeadlineMs > 0
        ? Date.now() + auditDeadlineMs
        : Infinity;
  }

  getSecretsToRedact() {
    return this.apiKey ? [this.apiKey] : [];
  }

  #recordUpstreamFailure(reason) {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.maxConsecutiveFailures) {
      this.circuitTrippedReason = `Live DOS Legal API circuit breaker tripped after ${this.consecutiveFailures} consecutive failures (${reason}); short-circuiting remaining lookups (fail-closed HOLD).`;
    }
  }

  async #post(path, bodyObj) {
    if (this.circuitTrippedReason) {
      throw new Error(this.circuitTrippedReason);
    }
    const remainingMs = this.deadlineAt - Date.now();
    if (remainingMs <= 0) {
      this.circuitTrippedReason =
        "Live DOS Legal API overall audit deadline exceeded; short-circuiting remaining lookups (fail-closed HOLD).";
      throw new Error(this.circuitTrippedReason);
    }
    this.requestCount += 1;
    if (this.requestCount > this.maxRequests) {
      throw new Error(
        `Live DOS Legal API request cap (${this.maxRequests}) exceeded for a single audit.`
      );
    }
    const headers = { "Content-Type": "application/json" };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    const effectiveTimeoutMs = Math.max(1, Math.min(this.timeoutMs, remainingMs));
    let res;
    try {
      res = await fetchJsonStrict(`${this.baseUrl}${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify(bodyObj),
        expectedOrigin: this.expectedOrigin,
        allowLoopback: this.allowLoopback,
        timeoutMs: effectiveTimeoutMs,
        maxResponseBytes: this.maxResponseBytes,
        secretsToRedact: this.getSecretsToRedact(),
        fetchImpl: this.fetchImpl,
      });
    } catch (err) {
      const msg = err?.message || String(err);
      this.#recordUpstreamFailure(msg);
      throw err;
    }
    if (!res.ok && (res.status >= 500 || res.status === 429)) {
      this.#recordUpstreamFailure(`HTTP ${res.status}`);
    } else {
      this.consecutiveFailures = 0;
    }
    return res;
  }

  async verifyCitation(citation, asOfDate) {
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const docNumber = normalizeDocNumber(citation.citedDocNumber || citation.raw);
    if (!docNumber || docNumber.length > 128) {
      throw new Error("cited_doc_number must be 1..128 characters.");
    }
    const rawClaim =
      String(citation.claimText || `Reference to ${docNumber}`).trim() || `Reference to ${docNumber}`;
    const claimText = redactSecrets(rawClaim, this.getSecretsToRedact()).slice(0, 1000);
    const cacheKey = `cit:${docNumber}:${citation.citedArticle || ""}:${validDate}:${createHash("sha256").update(claimText).digest("hex").slice(0, 10)}`;

    if (this.failedCache.has(cacheKey)) {
      throw new Error(this.failedCache.get(cacheKey));
    }
    let apiData = this.cache.get(cacheKey);
    if (!apiData) {
      const payload = {
        claim_text: claimText,
        cited_doc_number: docNumber,
        as_of_date: validDate,
      };
      const trimmedArticle =
        citation.citedArticle !== undefined && citation.citedArticle !== null
          ? String(citation.citedArticle).trim().slice(0, 128)
          : "";
      if (trimmedArticle) {
        payload.cited_article = trimmedArticle;
      }
      try {
        const res = await this.#post("/citations/verify", payload);
        if (!res.ok || !res.data || typeof res.data !== "object") {
          throw new Error(
            `POST /citations/verify failed with HTTP ${res.status}: ${res.rawText.slice(0, 200)}`
          );
        }
        apiData = res.data;
        this.cache.set(cacheKey, apiData);
      } catch (err) {
        const msg = err?.message || String(err);
        this.failedCache.set(cacheKey, msg);
        throw err;
      }
    }

    const evidenceItems = Array.isArray(apiData.evidence_pack?.evidence)
      ? apiData.evidence_pack.evidence
      : [];
    const partitioned = partitionOperativeAndVbhn(evidenceItems);
    const isVbhn =
      Boolean(citation.isVbhn || isConsolidatedVbhn(docNumber)) ||
      (partitioned.operative.length === 0 && partitioned.consolidatedVbhn.length > 0);

    const verdict = typeof apiData.verdict === "string" ? apiData.verdict : "not_found";
    const firstUri =
      partitioned.operative[0]?.node_uri ||
      partitioned.operative[0]?.doc_uri ||
      evidenceItems[0]?.node_uri ||
      null;
    const resolvedUrl =
      firstUri && !validateCanonicalUriSyntax(firstUri) ? buildLuatAppUriUrl(firstUri) : null;

    if (verdict === "not_found" || verdict === "contradicted" || apiData.citation_exists === false) {
      return {
        ...citation,
        mode: "live",
        asOfDate: validDate,
        docNumber,
        canonicalUri: firstUri,
        verdict,
        status: verdict.toUpperCase(),
        severity: "high",
        verified: false,
        superseded: false,
        isVbhn,
        resolvedUrl,
        warnings: Array.isArray(apiData.evidence_pack?.warnings) ? apiData.evidence_pack.warnings : [],
        finding: {
          source: "citation",
          ruleId: "citation-not-found",
          category: "citation_verification",
          severity: "high",
          line: citation.line ?? null,
          orderId: citation.orderId || null,
          sellerId: citation.sellerId || null,
          excerpt: citation.claimText || citation.raw,
          title: {
            en: `Citation ${docNumber} returned verdict "${verdict}" from DOS Legal Core`,
            vi: `Trích dẫn ${docNumber} có kết quả xác minh "${verdict}" từ DOS Legal Core`,
          },
          riskSummary: {
            en: `Citation could not be verified as supported (${verdict}) on ${validDate}.`,
            vi: `Không thể xác nhận tính hợp lệ của trích dẫn ${docNumber} (${verdict}) vào ngày ${validDate}.`,
          },
          remediation: {
            en: "Verify exact statutory document number and article on https://luat.app/.",
            vi: "Kiểm tra lại chính xác số hiệu và điều khoản văn bản trên https://luat.app/.",
          },
          statutoryRefs: [docNumber],
        },
      };
    }

    if (verdict === "expired" || apiData.effective_on_date === false) {
      const apiWarnings = Array.isArray(apiData.evidence_pack?.warnings)
        ? apiData.evidence_pack.warnings
        : [];
      const firstEv = partitioned.operative[0] || evidenceItems[0] || null;
      const firstEffStatus =
        typeof firstEv?.effectiveness_at_date === "string"
          ? firstEv.effectiveness_at_date.toLowerCase()
          : null;
      const firstValidStart =
        Array.isArray(firstEv?.valid_range) && typeof firstEv.valid_range[0] === "string"
          ? firstEv.valid_range[0]
          : null;
      const firstEffDate = firstEv?.effective_date || firstValidStart || null;
      const isNotYetEffective =
        verdict !== "expired" &&
        (firstEffStatus === "not_yet_effective" ||
          (typeof firstValidStart === "string" && firstValidStart > validDate) ||
          (typeof firstEffDate === "string" && firstEffDate > validDate) ||
          apiWarnings.some((w) => /not[_ ]yet[_ ]effective/i.test(String(w))));

      if (isNotYetEffective) {
        return {
          ...citation,
          mode: "live",
          asOfDate: validDate,
          docNumber,
          canonicalUri: firstUri,
          verdict: "not_yet_effective",
          status: "NOT_YET_EFFECTIVE",
          severity: "medium",
          verified: false,
          superseded: false,
          isVbhn,
          resolvedUrl,
          warnings: apiWarnings,
          finding: {
            source: "citation",
            ruleId: "citation-not-yet-effective",
            category: "citation_verification",
            severity: "medium",
            line: citation.line ?? null,
            orderId: citation.orderId || null,
            sellerId: citation.sellerId || null,
            excerpt: citation.claimText || citation.raw,
            title: {
              en: `Statute ${docNumber} is not yet effective on ${validDate}`,
              vi: `Văn bản ${docNumber} chưa có hiệu lực vào ngày ${validDate}`,
            },
            riskSummary: {
              en: `DOS Legal Core verified ${docNumber} as not yet effective on ${validDate}${firstEffDate ? ` (effective ${firstEffDate})` : ""}.`,
              vi: `DOS Legal Core xác nhận văn bản ${docNumber} chưa có hiệu lực vào ngày ${validDate}${firstEffDate ? ` (hiệu lực từ ${firstEffDate})` : ""}.`,
            },
            remediation: {
              en: `Cite the operative statute effective on ${validDate}.`,
              vi: `Dẫn chiếu văn bản đang có hiệu lực tại ngày ${validDate}.`,
            },
            statutoryRefs: [docNumber],
          },
        };
      }

      // Live parity for Decree 248/2026/NĐ-CP Art. 53 transition & historical replacement context
      const liveFixture = lookupOfflineFixture({ citedDocNumber: docNumber, canonicalUri: firstUri });
      const liveReplacements = Array.isArray(liveFixture?.replaced_by_statutes)
        ? liveFixture.replaced_by_statutes
        : liveFixture?.replaced_by_doc_number
          ? [liveFixture.replaced_by_doc_number]
          : [];
      const liveContextStatus = !isVbhn
        ? classifyExpiredCitationContext(
            liveFixture?.doc_number || docNumber,
            liveReplacements,
            citation.claimText,
            validDate,
            {
              transitionEndDate: liveFixture?.transition_end_date || null,
              paraContext: CITATION_PARA_CONTEXT.get(citation) || null,
            }
          )
        : null;
      if (liveContextStatus === "TRANSITIONAL") {
        return {
          ...citation,
          mode: "live",
          asOfDate: validDate,
          docNumber,
          canonicalUri: firstUri,
          verdict: "transitional",
          status: "TRANSITIONAL",
          severity: null,
          verified: true,
          superseded: false,
          transitional: true,
          transitionEndDate: DECREE_248_2026_ART53_TRANSITION_END_DATE,
          replacedBy: "248/2026/NĐ-CP",
          isVbhn: false,
          resolvedUrl,
          warnings: [
            ...apiWarnings,
            `${docNumber} was repealed on 2026-07-01 by 122/2025/QH15 & 248/2026/NĐ-CP; recognized solely under Decree 248/2026/NĐ-CP Art. 53 legacy MOIT confirmation transition through ${DECREE_248_2026_ART53_TRANSITION_END_DATE}.`,
          ],
          finding: null,
        };
      }
      if (liveContextStatus === "HISTORICAL_REFERENCE") {
        return {
          ...citation,
          mode: "live",
          asOfDate: validDate,
          docNumber,
          canonicalUri: firstUri,
          verdict: "historical_reference",
          status: "HISTORICAL_REFERENCE",
          severity: null,
          verified: true,
          superseded: false,
          historicalReference: true,
          replacedBy: liveFixture?.replaced_by_doc_number || null,
          isVbhn: false,
          resolvedUrl,
          warnings: [
            ...apiWarnings,
            `${docNumber} expired; cited in historical/replacement context alongside operative ${liveReplacements.join(" & ")}.`,
          ],
          finding: null,
        };
      }

      return {
        ...citation,
        mode: "live",
        asOfDate: validDate,
        docNumber,
        canonicalUri: firstUri,
        verdict: "expired",
        status: "EXPIRED",
        severity: "high",
        verified: false,
        superseded: true,
        isVbhn,
        resolvedUrl,
        warnings: apiWarnings,
        finding: {
          source: "citation",
          ruleId: "citation-expired-superseded",
          category: "citation_verification",
          severity: "high",
          line: citation.line ?? null,
          orderId: citation.orderId || null,
          sellerId: citation.sellerId || null,
          excerpt: citation.claimText || citation.raw,
          title: {
            en: `Expired or non-effective statute cited as of ${validDate}: ${docNumber}`,
            vi: `Văn bản đã hết hiệu lực tại ngày ${validDate}: ${docNumber}`,
          },
          riskSummary: {
            en: `DOS Legal Core verified ${docNumber} as expired/not effective on ${validDate}.`,
            vi: `DOS Legal Core xác nhận văn bản ${docNumber} không còn hiệu lực tại ngày ${validDate}.`,
          },
          remediation: {
            en: "Replace with the currently effective primary statute verified on https://luat.app/.",
            vi: "Thay thế bằng văn bản quy phạm pháp luật gốc đang có hiệu lực tại https://luat.app/.",
          },
          statutoryRefs: [docNumber],
        },
      };
    }

    const confidence = apiData.evidence_pack?.confidence;
    if (
      (verdict !== "supported" && verdict !== "partially_supported") ||
      apiData.citation_exists !== true ||
      apiData.effective_on_date !== true ||
      confidence === "insufficient_evidence"
    ) {
      return {
        ...citation,
        mode: "live",
        asOfDate: validDate,
        docNumber,
        canonicalUri: firstUri,
        verdict,
        status: "UNVERIFIED_LIVE",
        severity: "high",
        verified: false,
        superseded: false,
        isVbhn,
        resolvedUrl,
        warnings: Array.isArray(apiData.evidence_pack?.warnings) ? apiData.evidence_pack.warnings : [],
        finding: {
          source: "citation",
          ruleId: "citation-unverified-live",
          category: "citation_verification",
          severity: "high",
          line: citation.line ?? null,
          orderId: citation.orderId || null,
          sellerId: citation.sellerId || null,
          excerpt: citation.claimText || citation.raw,
          title: {
            en: `Fail-closed HOLD: citation ${docNumber} could not be confirmed effective on ${validDate} (effective_on_date=${String(apiData.effective_on_date)}, confidence=${String(confidence ?? "unknown")})`,
            vi: `Tạm dừng an toàn (HOLD): không đủ căn cứ xác nhận hiệu lực của ${docNumber} tại ngày ${validDate} (effective_on_date=${String(apiData.effective_on_date)}, confidence=${String(confidence ?? "unknown")})`,
          },
          riskSummary: {
            en: "DOS Legal Core did not confirm effective_on_date=true with sufficient evidence. Fail closed until manually verified.",
            vi: "DOS Legal Core chưa xác nhận đủ bằng chứng hiệu lực tại ngày kiểm tra. Tạm dừng để đối chiếu thủ công.",
          },
          remediation: {
            en: "Verify exact statute and effective period directly on https://luat.app/.",
            vi: "Đối chiếu trực tiếp văn bản và thời điểm hiệu lực trên https://luat.app/.",
          },
          statutoryRefs: [docNumber],
        },
      };
    }

    if (verdict === "partially_supported") {
      return {
        ...citation,
        mode: "live",
        asOfDate: validDate,
        docNumber,
        canonicalUri: firstUri,
        verdict,
        status: "PARTIALLY_SUPPORTED",
        severity: "medium",
        verified: false,
        superseded: false,
        isVbhn,
        resolvedUrl,
        warnings: Array.isArray(apiData.evidence_pack?.warnings) ? apiData.evidence_pack.warnings : [],
        finding: {
          source: "citation",
          ruleId: "citation-partially-supported",
          category: "citation_verification",
          severity: "medium",
          line: citation.line ?? null,
          orderId: citation.orderId || null,
          sellerId: citation.sellerId || null,
          excerpt: citation.claimText || citation.raw,
          title: {
            en: `Citation ${docNumber} is only partially supported by DOS Legal Core on ${validDate}`,
            vi: `Trích dẫn ${docNumber} chỉ được hỗ trợ một phần bởi DOS Legal Core tại ngày ${validDate}`,
          },
          riskSummary: {
            en: `Claim text citing ${docNumber} may omit statutory conditions, exceptions, or amendments.`,
            vi: `Nội dung dẫn chiếu ${docNumber} có thể chưa phản ánh đầy đủ điều kiện, ngoại lệ hoặc nội dung sửa đổi.`,
          },
          remediation: {
            en: "Review the exact primary statutory text on https://luat.app/ and tighten the policy wording.",
            vi: "Đối chiếu trực tiếp điều khoản gốc trên https://luat.app/ và chỉnh sửa lại câu chữ quy chế.",
          },
          statutoryRefs: [docNumber],
        },
      };
    }

    if (isVbhn) {
      return {
        ...citation,
        mode: "live",
        asOfDate: validDate,
        docNumber,
        canonicalUri: firstUri,
        verdict: "vbhn_non_operative",
        status: "VBHN_NON_OPERATIVE",
        severity: "medium",
        verified: true,
        superseded: false,
        isVbhn: true,
        resolvedUrl,
        warnings: [VBHN_WARNING.en],
        finding: {
          source: "citation",
          ruleId: "citation-vbhn-non-operative",
          category: "vbhn_separation",
          severity: "medium",
          line: citation.line ?? null,
          orderId: citation.orderId || null,
          sellerId: citation.sellerId || null,
          excerpt: citation.claimText || citation.raw,
          title: {
            en: `Non-operative consolidated text (VBHN) cited: ${docNumber}`,
            vi: `Trích dẫn Văn bản hợp nhất (VBHN) không thay thế văn bản gốc: ${docNumber}`,
          },
          riskSummary: { en: VBHN_WARNING.en, vi: VBHN_WARNING.vi },
          remediation: {
            en: "Cite the operative primary Law/Decree and amending acts directly.",
            vi: "Viện dẫn trực tiếp Luật/Nghị định gốc và các văn bản sửa đổi, bổ sung.",
          },
          statutoryRefs: [docNumber],
        },
      };
    }

    return {
      ...citation,
      mode: "live",
      asOfDate: validDate,
      docNumber,
      canonicalUri: firstUri,
      verdict,
      status: "EFFECTIVE",
      severity: null,
      verified: true,
      superseded: false,
      isVbhn: false,
      resolvedUrl,
      warnings: Array.isArray(apiData.evidence_pack?.warnings) ? apiData.evidence_pack.warnings : [],
      finding: null,
    };
  }

  async checkEffectiveness(citation, asOfDate) {
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const uri = validateCanonicalUri(citation.canonicalUri || citation.raw || "");

    const cacheKey = `eff:${uri}:${validDate}`;
    if (this.failedCache.has(cacheKey)) {
      throw new Error(this.failedCache.get(cacheKey));
    }
    let apiData = this.cache.get(cacheKey);
    if (!apiData) {
      try {
        const res = await this.#post("/effectiveness", {
          doc_uri_or_node_uri: uri,
          as_of_date: validDate,
        });
        if (!res.ok || !res.data || typeof res.data !== "object") {
          throw new Error(
            `POST /effectiveness failed with HTTP ${res.status}: ${res.rawText.slice(0, 200)}`
          );
        }
        apiData = res.data;
        this.cache.set(cacheKey, apiData);
      } catch (err) {
        const msg = err?.message || String(err);
        this.failedCache.set(cacheKey, msg);
        throw err;
      }
    }

    const effStatus = String(apiData.effectiveness_status || "unknown").toLowerCase();
    const resolvedUrl = buildLuatAppUriUrl(uri);
    const isVbhn = Boolean(citation.isVbhn || isConsolidatedVbhn(uri));

    if (effStatus === "expired") {
      // Live parity for Decree 248/2026/NĐ-CP Art. 53 transition & historical replacement context
      const liveUriFixture = lookupOfflineFixture({ canonicalUri: uri, citedDocNumber: citation.citedDocNumber });
      const liveUriReplacements = Array.isArray(liveUriFixture?.replaced_by_statutes)
        ? liveUriFixture.replaced_by_statutes
        : liveUriFixture?.replaced_by_doc_number
          ? [liveUriFixture.replaced_by_doc_number]
          : [];
      const liveUriContextStatus = !isVbhn
        ? classifyExpiredCitationContext(
            liveUriFixture?.doc_number || uri,
            liveUriReplacements,
            citation.claimText,
            validDate,
            {
              transitionEndDate: liveUriFixture?.transition_end_date || null,
              paraContext: CITATION_PARA_CONTEXT.get(citation) || null,
            }
          )
        : null;
      if (liveUriContextStatus === "TRANSITIONAL") {
        return {
          ...citation,
          mode: "live",
          asOfDate: validDate,
          docNumber: citation.citedDocNumber || uri,
          canonicalUri: uri,
          verdict: "transitional",
          status: "TRANSITIONAL",
          severity: null,
          verified: true,
          superseded: false,
          transitional: true,
          transitionEndDate: DECREE_248_2026_ART53_TRANSITION_END_DATE,
          replacedBy: "248/2026/NĐ-CP",
          isVbhn: false,
          resolvedUrl,
          warnings: [
            ...(Array.isArray(apiData.warnings) ? apiData.warnings : []),
            `${uri} was repealed on 2026-07-01 by 122/2025/QH15 & 248/2026/NĐ-CP; recognized solely under Decree 248/2026/NĐ-CP Art. 53 legacy MOIT confirmation transition through ${DECREE_248_2026_ART53_TRANSITION_END_DATE}.`,
          ],
          finding: null,
        };
      }
      if (liveUriContextStatus === "HISTORICAL_REFERENCE") {
        return {
          ...citation,
          mode: "live",
          asOfDate: validDate,
          docNumber: citation.citedDocNumber || uri,
          canonicalUri: uri,
          verdict: "historical_reference",
          status: "HISTORICAL_REFERENCE",
          severity: null,
          verified: true,
          superseded: false,
          historicalReference: true,
          replacedBy: liveUriFixture?.replaced_by_doc_number || null,
          isVbhn: false,
          resolvedUrl,
          warnings: [
            ...(Array.isArray(apiData.warnings) ? apiData.warnings : []),
            `${uri} expired; cited in historical/replacement context alongside operative ${liveUriReplacements.join(" & ")}.`,
          ],
          finding: null,
        };
      }

      return {
        ...citation,
        mode: "live",
        asOfDate: validDate,
        docNumber: citation.citedDocNumber || uri,
        canonicalUri: uri,
        verdict: "expired",
        status: "EXPIRED",
        severity: "high",
        verified: false,
        superseded: true,
        isVbhn,
        resolvedUrl,
        warnings: Array.isArray(apiData.warnings) ? apiData.warnings : [],
        finding: {
          source: "citation",
          ruleId: "citation-expired-superseded",
          category: "citation_verification",
          severity: "high",
          line: citation.line ?? null,
          orderId: citation.orderId || null,
          sellerId: citation.sellerId || null,
          excerpt: citation.claimText || uri,
          title: {
            en: `Canonical URI ${uri} is expired on ${validDate}`,
            vi: `Văn bản ${uri} đã hết hiệu lực vào ngày ${validDate}`,
          },
          riskSummary: {
            en: `DOS Legal Core effectiveness status is "expired" as of ${validDate}.`,
            vi: `DOS Legal Core xác nhận trạng thái hiệu lực là "expired" tại ngày ${validDate}.`,
          },
          remediation: {
            en: "Replace with the operative successor Canonical URI verified via https://luat.app/.",
            vi: "Thay thế bằng Canonical URI văn bản kế thừa đang có hiệu lực trên https://luat.app/.",
          },
          statutoryRefs: [uri],
        },
      };
    }

    if (effStatus === "not_yet_effective") {
      return {
        ...citation,
        mode: "live",
        asOfDate: validDate,
        docNumber: citation.citedDocNumber || uri,
        canonicalUri: uri,
        verdict: "not_yet_effective",
        status: "NOT_YET_EFFECTIVE",
        severity: "medium",
        verified: false,
        superseded: false,
        isVbhn,
        resolvedUrl,
        warnings: Array.isArray(apiData.warnings) ? apiData.warnings : [],
        finding: {
          source: "citation",
          ruleId: "citation-not-yet-effective",
          category: "citation_verification",
          severity: "medium",
          line: citation.line ?? null,
          orderId: citation.orderId || null,
          sellerId: citation.sellerId || null,
          excerpt: citation.claimText || uri,
          title: {
            en: `Canonical URI ${uri} is not yet effective on ${validDate}`,
            vi: `Văn bản ${uri} chưa có hiệu lực vào ngày ${validDate}`,
          },
          riskSummary: {
            en: `DOS Legal Core effectiveness status is "not_yet_effective" as of ${validDate}.`,
            vi: `DOS Legal Core xác nhận trạng thái "not_yet_effective" vào ngày ${validDate}.`,
          },
          remediation: {
            en: `Cite the operative statute effective on ${validDate}.`,
            vi: `Dẫn chiếu văn bản đang có hiệu lực vào ngày ${validDate}.`,
          },
          statutoryRefs: [uri],
        },
      };
    }

    if (effStatus !== "effective" && effStatus !== "amended") {
      return {
        ...citation,
        mode: "live",
        asOfDate: validDate,
        docNumber: citation.citedDocNumber || uri,
        canonicalUri: uri,
        verdict: "unverified_live",
        status: "UNVERIFIED_LIVE",
        severity: "high",
        verified: false,
        superseded: false,
        isVbhn,
        resolvedUrl,
        warnings: Array.isArray(apiData.warnings) ? apiData.warnings : [],
        finding: {
          source: "citation",
          ruleId: "citation-unverified-live",
          category: "citation_verification",
          severity: "high",
          line: citation.line ?? null,
          orderId: citation.orderId || null,
          sellerId: citation.sellerId || null,
          excerpt: citation.claimText || uri,
          title: {
            en: `Fail-closed HOLD: unexpected effectiveness_status "${effStatus}" for ${uri} on ${validDate}`,
            vi: `Tạm dừng an toàn (HOLD): trạng thái hiệu lực không xác định "${effStatus}" đối với ${uri} tại ngày ${validDate}`,
          },
          riskSummary: {
            en: "DOS Legal Core returned an out-of-contract effectiveness status; only effective and amended are allowed.",
            vi: "Trạng thái hiệu lực trả về không nằm trong tập hợp lệ (effective/amended). Tạm dừng để xác minh thủ công.",
          },
          remediation: {
            en: "Verify statutory effectiveness directly on https://luat.app/.",
            vi: "Đối chiếu hiệu lực văn bản trực tiếp tại https://luat.app/.",
          },
          statutoryRefs: [uri],
        },
      };
    }

    if (isVbhn) {
      return {
        ...citation,
        mode: "live",
        asOfDate: validDate,
        docNumber: citation.citedDocNumber || uri,
        canonicalUri: uri,
        verdict: "vbhn_non_operative",
        status: "VBHN_NON_OPERATIVE",
        severity: "medium",
        verified: true,
        superseded: false,
        isVbhn: true,
        resolvedUrl,
        warnings: [VBHN_WARNING.en],
        finding: {
          source: "citation",
          ruleId: "citation-vbhn-non-operative",
          category: "vbhn_separation",
          severity: "medium",
          line: citation.line ?? null,
          orderId: citation.orderId || null,
          sellerId: citation.sellerId || null,
          excerpt: citation.claimText || uri,
          title: {
            en: `Non-operative consolidated text (VBHN) cited: ${uri}`,
            vi: `Trích dẫn Văn bản hợp nhất (VBHN) không thay thế văn bản gốc: ${uri}`,
          },
          riskSummary: { en: VBHN_WARNING.en, vi: VBHN_WARNING.vi },
          remediation: {
            en: "Cite the operative primary Law/Decree and amending acts directly.",
            vi: "Viện dẫn trực tiếp Luật/Nghị định gốc và các văn bản sửa đổi, bổ sung.",
          },
          statutoryRefs: [uri],
        },
      };
    }

    return {
      ...citation,
      mode: "live",
      asOfDate: validDate,
      docNumber: citation.citedDocNumber || uri,
      canonicalUri: uri,
      verdict: "supported",
      status: effStatus.toUpperCase(),
      severity: null,
      verified: true,
      superseded: false,
      isVbhn: false,
      resolvedUrl,
      warnings: Array.isArray(apiData.warnings) ? apiData.warnings : [],
      finding: null,
    };
  }

  async lookupBusinessRisk(taxCode) {
    const mstCheck = validateVietnamMst(taxCode);
    const cccdCheck = !mstCheck.valid ? validateVietnamCccd(taxCode) : null;
    const validCode = mstCheck.valid ? mstCheck.tax_code : cccdCheck?.valid ? cccdCheck.cccd : null;
    if (!validCode) {
      throw new Error(`Invalid Vietnamese tax_code "${String(taxCode ?? "")}" for risk lookup.`);
    }
    const cacheKey = `risk:${validCode}`;
    if (this.failedCache.has(cacheKey)) {
      throw new Error(this.failedCache.get(cacheKey));
    }
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey);
    }
    try {
      const res = await this.#post("/risk/lookup", {
        tax_code: validCode,
        include_industries: false,
        include_fuzzy_matches: false,
      });
      if (!res.ok || !res.data || typeof res.data !== "object") {
        throw new Error(
          `POST /risk/lookup failed with HTTP ${res.status}: ${res.rawText.slice(0, 200)}`
        );
      }
      const sanitized = sanitizeBusinessRiskResponse(res.data);
      this.cache.set(cacheKey, sanitized);
      return sanitized;
    } catch (err) {
      const msg = err?.message || String(err);
      this.failedCache.set(cacheKey, msg);
      throw err;
    }
  }

  async assessComplianceImpact({
    docUri = "vn/nd/2025/117-nd-cp",
    dateA = "2025-06-30",
    dateB,
    entityProfile = { entity_type: "llc", industry_code: "ecommerce_marketplace" },
    domains = ["tax", "ecommerce", "consumer_protection"],
  } = {}) {
    const normalizedDocUri = validateCanonicalUri(docUri);
    const validA = validateIsoDate(dateA, "date_a");
    const validB = validateIsoDate(dateB, "date_b");
    if (validA > validB) {
      throw new Error(`date_a (${validA}) must be <= date_b (${validB})`);
    }
    const cleanDomains = Array.isArray(domains)
      ? domains
          .filter((d) => typeof d === "string")
          .map((d) => d.trim())
          .filter(Boolean)
          .slice(0, 20)
      : [];
    const res = await this.#post("/compliance/impact", {
      doc_uri: normalizedDocUri,
      date_a: validA,
      date_b: validB,
      entity_profile: sanitizeEntityProfile(entityProfile),
      domains: cleanDomains.length > 0 ? cleanDomains : ["tax"],
    });
    if (!res.ok || !res.data || typeof res.data !== "object") {
      throw new Error(
        `POST /compliance/impact failed with HTTP ${res.status}: ${res.rawText.slice(0, 200)}`
      );
    }
    return {
      mode: "live",
      ...res.data,
      human_review_required: true,
    };
  }
}

// ---------------------------------------------------------------------------
// Decision & Summary Helpers (Fail-Closed)
// ---------------------------------------------------------------------------

function deriveFailClosedDecision(findings) {
  let decision = "ALLOW";
  for (const f of findings) {
    if (f.severity === "critical" || f.severity === "high") {
      return "HOLD";
    }
    if (f.severity === "medium") {
      decision = "WARN";
    }
  }
  return decision;
}

function summarizeFindings(findings) {
  const counts = { critical: 0, high: 0, medium: 0, low: 0, totalFindings: findings.length };
  for (const f of findings) {
    if (f.severity === "critical") counts.critical += 1;
    else if (f.severity === "high") counts.high += 1;
    else if (f.severity === "medium") counts.medium += 1;
    else counts.low += 1;
  }
  return counts;
}

function countActiveAdverseSignals(signals) {
  return (Array.isArray(signals) ? signals : []).filter(
    (s) =>
      s &&
      typeof s === "object" &&
      s.is_active !== false &&
      !NON_ADVERSE_NOTICE_TYPES.has(s.notice_type)
  ).length;
}

function maskPersonalId(raw) {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (s.length <= 4) return "*".repeat(s.length);
  return `${"*".repeat(s.length - 4)}${s.slice(-4)}`;
}

function hasActiveAdverseSignal(signals) {
  return countActiveAdverseSignals(signals) > 0;
}

// ---------------------------------------------------------------------------
// 1. Settlement Batch Auditor (CSV & JSON — Decree 117/2025/NĐ-CP + Corporate E-Invoice)
// ---------------------------------------------------------------------------

async function verifySingleCitation(citation, asOfDate, { offline, client }) {
  if (offline) {
    return verifyCitationOffline(citation, asOfDate);
  }
  try {
    if (citation.kind === "canonical_uri") {
      return await client.checkEffectiveness(citation, asOfDate);
    }
    return await client.verifyCitation(citation, asOfDate);
  } catch (err) {
    return {
      ...citation,
      mode: "live_error",
      asOfDate,
      docNumber: citation.citedDocNumber || citation.canonicalUri || citation.raw,
      verdict: "verification_failed",
      status: "VERIFICATION_FAILED",
      severity: "high",
      verified: false,
      superseded: false,
      isVbhn: Boolean(citation.isVbhn),
      resolvedUrl: null,
      warnings: [err?.message || String(err)],
      finding: {
        source: "citation",
        ruleId: "dos-api-verification-failed",
        category: "citation_verification",
        severity: "high",
        line: citation.line ?? null,
        orderId: citation.orderId || null,
        sellerId: citation.sellerId || null,
        excerpt: citation.claimText || citation.raw,
        title: {
          en: `Fail-closed HOLD: live DOS Legal API verification failed for ${citation.raw}`,
          vi: `Tạm dừng an toàn (HOLD): lỗi kết nối DOS Legal API khi xác minh ${citation.raw}`,
        },
        riskSummary: {
          en: err?.message || String(err),
          vi: `Không thể xác minh trực tuyến văn bản ${citation.raw}: ${err?.message || String(err)}`,
        },
        remediation: {
          en: "Verify DOS_API_KEY and network connectivity to https://api.dos.ai/v1/law, or run with --offline for deterministic fixtures.",
          vi: "Kiểm tra DOS_API_KEY và kết nối tới https://api.dos.ai/v1/law, hoặc chạy --offline để dùng dữ liệu mẫu.",
        },
        statutoryRefs: [],
      },
    };
  }
}

/**
 * Audits a Vietnam e-commerce platform seller settlement batch (CSV or JSON)
 * against Decree 117/2025/NĐ-CP, Law 48/2024/QH15, E-Invoice Decrees 123/2020 -> 70/2025 -> 254/2026,
 * Law 108/2025/QH15 Art. 52, and corporate MST check-digit + tax risk lookup.
 */
export async function auditSettlementBatch({
  filePath = null,
  input = null,
  format = "auto",
  filename = null,
  workspaceRoot = process.cwd(),
  asOfDate = null,
  includeImpact = false,
  entityProfile = null,
  offline = false,
  apiKey = "",
  baseUrl = DEFAULT_DOS_LAW_BASE_URL,
  allowLoopback = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  auditDeadlineMs = 45_000,
  maxConsecutiveFailures = 3,
  fetchImpl = globalThis.fetch,
  nowImpl = () => new Date(),
} = {}) {
  let rawFeed = input;
  let relPath = filename || "inline-settlement-batch.json";
  let byteSize = 0;

  if (filePath) {
    const safe = resolveSafeWorkspacePath(workspaceRoot, filePath, { mustExist: true });
    const st = statSync(safe.absPath);
    if (!st.isFile()) {
      throw new Error(`Target is not a regular file: "${filePath}"`);
    }
    if (st.size > MAX_DOCUMENT_BYTES) {
      throw new Error(
        `Settlement file "${safe.relPath}" (${st.size} bytes) exceeds ${MAX_DOCUMENT_BYTES} byte cap.`
      );
    }
    rawFeed = readFileSync(safe.absPath, "utf8");
    relPath = safe.relPath;
    byteSize = st.size;
    if (format === "auto") {
      const ext = extname(safe.absPath).toLowerCase();
      if (ext === ".csv") format = "csv";
      else if (ext === ".json") format = "json";
    }
  } else if (rawFeed === null || rawFeed === undefined) {
    throw new Error("Either filePath or input is required to audit a settlement batch.");
  } else {
    byteSize = Buffer.byteLength(
      typeof rawFeed === "string" ? rawFeed : JSON.stringify(rawFeed),
      "utf8"
    );
    if (byteSize > MAX_DOCUMENT_BYTES) {
      throw new Error(`Settlement payload exceeds ${MAX_DOCUMENT_BYTES} byte cap.`);
    }
  }

  const nowDate = nowImpl();
  const nowIso = nowDate instanceof Date ? nowDate.toISOString() : new Date(nowDate).toISOString();
  const explicitAsOf = asOfDate ? validateIsoDate(asOfDate, "as_of_date") : null;
  const fallbackToday = formatVietnamIsoDate(nowDate);

  const parsedBatch = parseSettlementFeed(rawFeed, {
    format,
    defaultSettlementDate: null,
  });

  let normalizedBatchAsOfDate = null;
  if (parsedBatch.batch_as_of_date !== null && parsedBatch.batch_as_of_date !== undefined) {
    normalizedBatchAsOfDate = normalizeIsoDate(parsedBatch.batch_as_of_date);
    if (!normalizedBatchAsOfDate) {
      throw new Error(
        `Invalid batch as_of_date "${String(parsedBatch.batch_as_of_date)}" (expected valid YYYY-MM-DD or DD/MM/YYYY date).`
      );
    }
  }

  let normalizedBatchSettlementDate = null;
  if (parsedBatch.batch_settlement_date !== null && parsedBatch.batch_settlement_date !== undefined) {
    normalizedBatchSettlementDate = normalizeIsoDate(parsedBatch.batch_settlement_date);
    if (!normalizedBatchSettlementDate) {
      throw new Error(
        `Invalid batch settlement_date "${String(parsedBatch.batch_settlement_date)}" (expected valid YYYY-MM-DD or DD/MM/YYYY date).`
      );
    }
  }

  const batchDefaultDate =
    explicitAsOf || normalizedBatchAsOfDate || normalizedBatchSettlementDate || fallbackToday;

  const client = offline
    ? null
    : new DosLawEcommerceClient({
        apiKey,
        baseUrl,
        allowLoopback,
        timeoutMs,
        auditDeadlineMs,
        maxConsecutiveFailures,
        fetchImpl,
      });

  const orderResults = [];
  const allFindings = [];
  const citationVerifications = [];

  let totalGrossRevenueVnd = 0;
  let totalExpectedVatVnd = 0;
  let totalExpectedPitVnd = 0;
  let totalWithheldVatVnd = 0;
  let totalWithheldPitVnd = 0;
  let totalShortfallVnd = 0;

  for (const order of parsedBatch.orders) {
    const orderFindings = [];
    const physicalLine = order.source_line ?? null;
    const pushFinding = (f) => {
      const full = {
        ...f,
        orderId: order.order_id,
        sellerId: order.seller_id,
        line: physicalLine,
      };
      orderFindings.push(full);
      allFindings.push(full);
    };

    // 1. Validate settlement_date (fail-closed if neither row nor envelope provides a settlement_date)
    const hasExplicitSettlementDate = Boolean(order.settlement_date || normalizedBatchSettlementDate);
    const effectiveRawDate =
      order.settlement_date || normalizedBatchSettlementDate || explicitAsOf || batchDefaultDate;
    const normalizedDate = normalizeIsoDate(effectiveRawDate);
    const effectiveDate = normalizedDate || batchDefaultDate;
    const timeline = resolveEcommerceTaxTimeline(effectiveDate);
    const withholdingStatute = timeline.decree_252_2026_active
      ? "252/2026/NĐ-CP"
      : "117/2025/NĐ-CP";
    const withholdingRefs = timeline.decree_252_2026_active
      ? ["252/2026/NĐ-CP", "108/2025/QH15"]
      : ["117/2025/NĐ-CP"];
    const withholdingLabelEn = timeline.decree_252_2026_active
      ? "Decree 252/2026/NĐ-CP"
      : "Decree 117/2025/NĐ-CP";
    const withholdingLabelVi = timeline.decree_252_2026_active
      ? "Nghị định 252/2026/NĐ-CP"
      : "Nghị định 117/2025/NĐ-CP";
    const withholdingArtEn = timeline.decree_252_2026_active
      ? "Decree 252/2026/NĐ-CP (Arts. 43-46)"
      : "Decree 117/2025/NĐ-CP (Art. 5)";
    const withholdingArtVi = timeline.decree_252_2026_active
      ? "Nghị định 252/2026/NĐ-CP (Điều 43-46)"
      : "Nghị định 117/2025/NĐ-CP (Điều 5)";
    const sellerIdArtEn = timeline.decree_252_2026_active
      ? "Decree 252/2026/NĐ-CP (Ch. III, Arts. 43-46)"
      : "Decree 117/2025/NĐ-CP (Art. 11)";
    const sellerIdArtVi = timeline.decree_252_2026_active
      ? "Nghị định 252/2026/NĐ-CP (Chương III, Điều 43-46)"
      : "Nghị định 117/2025/NĐ-CP (Điều 11)";

    if (!hasExplicitSettlementDate) {
      pushFinding({
        source: "settlement",
        ruleId: "settlement-date-missing",
        category: "input_validation",
        severity: "high",
        excerpt: `order_id=${order.order_id} settlement_date=missing`,
        title: {
          en: `Missing settlement_date on order ${order.order_id} (cannot verify ${withholdingLabelEn} cutover)`,
          vi: `Thiếu ngày đối soát/thanh toán (settlement_date) tại đơn ${order.order_id} (không thể xác định mốc hiệu lực ${withholdingLabelVi})`,
        },
        riskSummary: {
          en: "Every order must record an explicit settlement_date (or batch-level settlement_date) so point-in-time statutory cutovers cannot be bypassed via --as-of.",
          vi: "Mỗi đơn hàng bắt buộc có settlement_date (hoặc settlement_date cấp lô) để xác định đúng mốc hiệu lực pháp luật theo thời điểm.",
        },
        remediation: {
          en: "Populate settlement_date (YYYY-MM-DD) on every settlement row or batch envelope.",
          vi: "Bổ sung settlement_date (YYYY-MM-DD) trên từng dòng đối soát hoặc cấp lô.",
        },
        statutoryRefs: withholdingRefs,
      });
    } else if (!normalizedDate) {
      pushFinding({
        source: "settlement",
        ruleId: "settlement-date-invalid",
        category: "input_validation",
        severity: "high",
        excerpt: `order_id=${order.order_id} settlement_date=${String(effectiveRawDate)}`,
        title: {
          en: `Invalid settlement date "${String(effectiveRawDate)}" on order ${order.order_id}`,
          vi: `Ngày đối soát/thanh toán không hợp lệ "${String(effectiveRawDate)}" tại đơn ${order.order_id}`,
        },
        riskSummary: {
          en: "Point-in-time statutory cutovers (Decree 117/2025/NĐ-CP 2025-07-01, Law 48/2024/QH15 2025-07-01, Decree 252/2026/NĐ-CP & Decree 254/2026/NĐ-CP 2026-07-01) require a valid calendar date.",
          vi: "Xác định hiệu lực pháp luật theo thời điểm (NĐ 117/2025, Luật 48/2024, NĐ 252/2026 & NĐ 254/2026) yêu cầu ngày hợp lệ định dạng YYYY-MM-DD.",
        },
        remediation: {
          en: "Provide a valid ISO YYYY-MM-DD or DD/MM/YYYY settlement_date.",
          vi: "Cung cấp settlement_date hợp lệ theo định dạng YYYY-MM-DD hoặc DD/MM/YYYY.",
        },
        statutoryRefs: withholdingRefs,
      });
    }

    // 2. Validate platform_has_payment
    if (order.platform_has_payment === null) {
      pushFinding({
        source: "settlement",
        ruleId: "platform-payment-flag-invalid",
        category: "input_validation",
        severity: "high",
        excerpt: `order_id=${order.order_id} platform=${order.platform}`,
        title: {
          en: `Invalid platform_has_payment boolean on order ${order.order_id}`,
          vi: `Giá trị platform_has_payment không hợp lệ tại đơn ${order.order_id}`,
        },
        riskSummary: {
          en: `${withholdingLabelEn} withholding obligation depends on whether the e-commerce platform provides payment functionality.`,
          vi: `Nghĩa vụ khấu trừ thuế theo ${withholdingLabelVi} phụ thuộc vào việc sàn có chức năng thanh toán hay không.`,
        },
        remediation: {
          en: "Set platform_has_payment to true or false.",
          vi: "Đặt platform_has_payment thành true hoặc false.",
        },
        statutoryRefs: withholdingRefs,
      });
    }

    // 3. Validate seller_type & gross_revenue_vnd
    if (!SELLER_TYPE_SET.has(order.seller_type)) {
      pushFinding({
        source: "settlement",
        ruleId: "seller-type-invalid",
        category: "input_validation",
        severity: "high",
        excerpt: `order_id=${order.order_id} seller_type=${order.seller_type}`,
        title: {
          en: `Unsupported seller_type "${order.seller_type}" on order ${order.order_id}`,
          vi: `Loại người bán không hợp lệ "${order.seller_type}" tại đơn ${order.order_id}`,
        },
        riskSummary: {
          en: `Seller type must be household_business, individual, or corporate to determine ${withholdingLabelEn} withholding scope.`,
          vi: `Loại người bán phải là household_business, individual hoặc corporate để xác định đối tượng khấu trừ theo ${withholdingLabelVi}.`,
        },
        remediation: {
          en: "Classify seller_type as household_business, individual, or corporate.",
          vi: "Phân loại seller_type là household_business, individual hoặc corporate.",
        },
        statutoryRefs: withholdingRefs,
      });
    }

    const grossValid =
      typeof order.gross_revenue_vnd === "number" &&
      Number.isFinite(order.gross_revenue_vnd) &&
      order.gross_revenue_vnd >= 0;
    if (!grossValid) {
      pushFinding({
        source: "settlement",
        ruleId: "gross-revenue-invalid",
        category: "input_validation",
        severity: "high",
        excerpt: `order_id=${order.order_id} gross_revenue_vnd invalid`,
        title: {
          en: `Missing or ambiguous gross_revenue_vnd on order ${order.order_id}`,
          vi: `Thiếu hoặc sai định dạng doanh thu (gross_revenue_vnd) tại đơn ${order.order_id}`,
        },
        riskSummary: {
          en: "Gross settlement revenue must be an unambiguous non-negative VND number without locale thousands separators.",
          vi: "Doanh thu thanh toán phải là số tiền VNĐ không âm, không dùng dấu chấm phân cách hàng nghìn gây nhầm lẫn.",
        },
        remediation: {
          en: "Supply an integer or decimal VND number (e.g. 5000000 instead of 5.000.000).",
          vi: "Nhập số tiền VNĐ chuẩn không dấu phân cách (ví dụ: 5000000 thay vì 5.000.000).",
        },
        statutoryRefs: withholdingRefs,
      });
    }

    const vatWithheldInvalid = Number.isNaN(order.vat_withheld_vnd);
    const pitWithheldInvalid = Number.isNaN(order.pit_withheld_vnd);
    if (vatWithheldInvalid || pitWithheldInvalid) {
      pushFinding({
        source: "settlement",
        ruleId: "withheld-amount-invalid",
        category: "input_validation",
        severity: "high",
        excerpt: `order_id=${order.order_id} invalid withheld tax amount`,
        title: {
          en: `Malformed vat_withheld_vnd or pit_withheld_vnd on order ${order.order_id}`,
          vi: `Số thuế GTGT/TNCN khấu trừ không hợp lệ tại đơn ${order.order_id}`,
        },
        riskSummary: {
          en: "Withheld VAT/PIT amounts must be unambiguous non-negative numbers.",
          vi: "Số thuế GTGT/TNCN đã khấu trừ phải là số không âm hợp lệ.",
        },
        remediation: {
          en: "Fix malformed withheld tax amounts in the settlement export.",
          vi: "Sửa lại định dạng số tiền thuế đã khấu trừ trong tệp đối soát.",
        },
        statutoryRefs: withholdingRefs,
      });
    }

    const actualVatWithheld =
      typeof order.vat_withheld_vnd === "number" && Number.isFinite(order.vat_withheld_vnd)
        ? order.vat_withheld_vnd
        : 0;
    const actualPitWithheld =
      typeof order.pit_withheld_vnd === "number" && Number.isFinite(order.pit_withheld_vnd)
        ? order.pit_withheld_vnd
        : 0;

    // 4. Compute platform VAT & PIT withholding (Decree 117/2025 -> Decree 252/2026)
    const calc = computePlatformWithholding({
      sellerType: order.seller_type,
      residencyStatus: order.residency_status,
      supplyCategory: order.supply_category,
      grossRevenueVnd: grossValid ? order.gross_revenue_vnd : NaN,
      platformHasPayment: order.platform_has_payment !== false,
      settlementDate: effectiveDate,
    });

    let businessRisk = null;
    let sellerIdStatus = { valid: false, kind: null, value: null, reason: "UNCHECKED" };

    // 5. Seller-type-specific compliance rules
    if (order.seller_type === "household_business" || order.seller_type === "individual") {
      // 5a. Residency check
      if (!RESIDENCY_SET.has(order.residency_status)) {
        pushFinding({
          source: timeline.decree_252_2026_active ? "decree_252" : "decree_117",
          ruleId: "seller-residency-unknown",
          category: "seller_kyc_tax_id",
          severity: "high",
          excerpt: `order_id=${order.order_id} seller_id=${order.seller_id} residency=${String(order.residency_status)}`,
          title: {
            en: `Missing or invalid residency_status for ${order.seller_type} seller ${order.seller_id}`,
            vi: `Thiếu hoặc sai tình trạng cư trú (resident/non_resident) cho người bán ${order.seller_id}`,
          },
          riskSummary: {
            en: `${withholdingArtEn} applies different PIT withholding rates for resident vs non-resident individuals (e.g. 0.5% vs 1% for goods; 2% vs 5% for services).`,
            vi: `${withholdingArtVi} áp dụng thuế suất TNCN khác nhau giữa cá nhân cư trú và không cư trú (hàng hóa 0,5% vs 1%; dịch vụ 2% vs 5%).`,
          },
          remediation: {
            en: "Verify seller KYC residency_status ('resident' or 'non_resident') before payout.",
            vi: "Xác minh tình trạng cư trú ('resident' hoặc 'non_resident') trong hồ sơ KYC người bán trước khi thanh toán.",
          },
          statutoryRefs: withholdingRefs,
        });
      }

      // 5b. Supply category check (with Decree 252/2026/NĐ-CP Art. 44(2)(b) highest-rate fallback from 2026-07-01)
      if (
        timeline.decree_252_2026_active &&
        order.supply_category === "unclassified" &&
        calc.highest_rate_fallback_applied === true
      ) {
        pushFinding({
          source: "decree_252",
          ruleId: "decree-252-art44-2b-highest-rate-fallback",
          category: "decree_252_withholding",
          severity: "low",
          excerpt: `order_id=${order.order_id} supply_category=unclassified applied_vat=${calc.vat_rate_pct}% applied_pit=${calc.pit_rate_pct}%`,
          title: {
            en: `Undetermined supply_category on order ${order.order_id}: Decree 252/2026/NĐ-CP Art. 44(2)(b) highest-rate fallback applied`,
            vi: `Đơn ${order.order_id} chưa xác định được hàng hóa/dịch vụ: áp dụng mức khấu trừ cao nhất theo Điều 44(2)(b) NĐ 252/2026/NĐ-CP`,
          },
          riskSummary: {
            en: "Under Decree 252/2026/NĐ-CP Art. 44(2)(b), when the platform cannot determine goods vs. services (or specific service category), it must withhold at the highest applicable rate (5% VAT + 2% resident / 5% non-resident PIT).",
            vi: "Theo điểm b khoản 2 Điều 44 Nghị định 252/2026/NĐ-CP, khi không xác định được hàng hóa hay dịch vụ (hoặc từng loại dịch vụ), sàn phải khấu trừ theo tỷ lệ % cao nhất (5% GTGT + 2% TNCN cư trú / 5% không cư trú).",
          },
          remediation: {
            en: "Maintain full highest-rate withholding or classify the SKU into goods, services, or transport_or_attached_services.",
            vi: "Duy trì khấu trừ theo tỷ lệ cao nhất hoặc phân loại chính xác ngành hàng sang goods, services hoặc transport_or_attached_services.",
          },
          statutoryRefs: ["252/2026/NĐ-CP", "108/2025/QH15"],
        });
      } else if (
        !SUPPLY_CATEGORY_SET.has(order.supply_category) &&
        !(timeline.decree_252_2026_active && order.supply_category === "unclassified")
      ) {
        pushFinding({
          source: timeline.decree_252_2026_active ? "decree_252" : "decree_117",
          ruleId: "supply-category-invalid",
          category: timeline.decree_252_2026_active
            ? "decree_252_withholding"
            : "decree_117_withholding",
          severity: "high",
          excerpt: `order_id=${order.order_id} supply_category=${String(order.supply_category)}`,
          title: {
            en: `Missing or invalid supply_category "${String(order.supply_category)}" on order ${order.order_id}`,
            vi: `Thiếu hoặc sai nhóm hàng hóa/dịch vụ "${String(order.supply_category)}" tại đơn ${order.order_id}`,
          },
          riskSummary: {
            en: timeline.decree_252_2026_active
              ? "Supply category must be classified into goods, services, or transport_or_attached_services (or explicitly marked 'unclassified' and withheld at the Art. 44(2)(b) highest rate of 5% VAT + 2%/5% PIT under Decree 252/2026/NĐ-CP)."
              : "Supply category must be classified into goods, services, or transport_or_attached_services to compute statutory VAT & PIT withholding rates under Decree 117/2025/NĐ-CP.",
            vi: timeline.decree_252_2026_active
              ? "Phải phân loại goods, services, transport_or_attached_services (hoặc ghi rõ 'unclassified' và khấu trừ mức cao nhất 5% GTGT + 2%/5% TNCN theo Điều 44(2)(b) NĐ 252/2026/NĐ-CP)."
              : "Phải phân loại nhóm hàng hóa (goods), dịch vụ (services), hoặc vận tải/dịch vụ gắn với hàng hóa (transport_or_attached_services) theo Nghị định 117/2025/NĐ-CP.",
          },
          remediation: {
            en: timeline.decree_252_2026_active
              ? "Map SKU/order category to goods, services, or transport_or_attached_services, or tag as 'unclassified' with full Art. 44(2)(b) highest-rate withholding."
              : "Map SKU/order category to goods, services, or transport_or_attached_services.",
            vi: timeline.decree_252_2026_active
              ? "Ánh xạ ngành hàng sang goods, services, transport_or_attached_services hoặc đánh dấu 'unclassified' và khấu trừ đủ mức cao nhất theo Điều 44(2)(b)."
              : "Ánh xạ ngành hàng sang goods, services hoặc transport_or_attached_services.",
          },
          statutoryRefs: withholdingRefs,
        });
      }

      // 5c. Seller identity completeness (MST / 12-digit CCCD / foreign ID — mask personal PII in output)
      if (order.residency_status === "non_resident") {
        const foreignId =
          order.seller_passport_or_foreign_id || order.seller_tax_id || order.seller_cccd;
        if (typeof foreignId === "string" && foreignId.trim().length >= 6) {
          sellerIdStatus = {
            valid: true,
            kind: "foreign_id_or_passport",
            value: maskPersonalId(foreignId.trim()),
            reason: null,
          };
        } else {
          sellerIdStatus = { valid: false, kind: null, value: null, reason: "MISSING_NON_RESIDENT_ID" };
          pushFinding({
            source: timeline.decree_252_2026_active ? "decree_252" : "decree_117",
            ruleId: "seller-non-resident-id-missing",
            category: "seller_kyc_tax_id",
            severity: "high",
            excerpt: `order_id=${order.order_id} seller_id=${order.seller_id} (non_resident)`,
            title: {
              en: `Non-resident seller ${order.seller_id} missing passport / foreign tax ID`,
              vi: `Người bán không cư trú ${order.seller_id} thiếu số hộ chiếu / mã số thuế nước ngoài`,
            },
            riskSummary: {
              en: `${sellerIdArtEn} requires platforms to collect and transmit complete identification records for non-resident sellers.`,
              vi: `${sellerIdArtVi} yêu cầu sàn thu thập đầy đủ định danh cá nhân/hộ chiếu đối với người bán không cư trú.`,
            },
            remediation: {
              en: "Collect valid passport or foreign tax ID before releasing settlement payout.",
              vi: "Thu thập số hộ chiếu hoặc mã số thuế nước ngoài hợp lệ trước khi giải ngân đối soát.",
            },
            statutoryRefs: timeline.decree_252_2026_active
              ? ["252/2026/NĐ-CP", "108/2025/QH15", "86/2024/TT-BTC", "248/2026/NĐ-CP"]
              : ["117/2025/NĐ-CP", "86/2024/TT-BTC"],
          });
        }
      } else {
        const primaryCandidate = order.seller_tax_id || order.seller_cccd;
        const taxCheck = normalizeSellerTaxCode(primaryCandidate);
        const cccdFallback =
          !taxCheck.valid && order.seller_cccd ? validateVietnamCccd(order.seller_cccd) : null;
        if (taxCheck.valid) {
          sellerIdStatus = {
            ...taxCheck,
            value: taxCheck.kind === "cccd" ? maskPersonalId(taxCheck.value) : taxCheck.value,
          };
        } else if (cccdFallback?.valid) {
          sellerIdStatus = {
            valid: true,
            kind: "cccd",
            value: maskPersonalId(cccdFallback.cccd),
            reason: null,
          };
        } else {
          sellerIdStatus = taxCheck;
          pushFinding({
            source: timeline.decree_252_2026_active ? "decree_252" : "decree_117",
            ruleId: "seller-identity-missing-or-invalid",
            category: "seller_kyc_tax_id",
            severity: "high",
            excerpt: `order_id=${order.order_id} seller_id=${order.seller_id} tax_id=${maskPersonalId(order.seller_tax_id) || "none"} cccd=${maskPersonalId(order.seller_cccd) || "none"}`,
            title: {
              en: `Household/individual seller ${order.seller_id} missing or invalid MST / 12-digit CCCD (${taxCheck.reason})`,
              vi: `Người bán HKD/cá nhân ${order.seller_id} thiếu hoặc sai định dạng MST / CCCD 12 số (${taxCheck.reason})`,
            },
            riskSummary: {
              en: `${sellerIdArtEn} and Circular 86/2024/TT-BTC require verified 10-digit MST or 12-digit CCCD/personal identification number for tax withholding vouchers and GDT reporting.`,
              vi: `${sellerIdArtVi} và Thông tư 86/2024/TT-BTC yêu cầu MST 10 số hợp lệ hoặc CCCD/ĐDCN 12 số để lập chứng từ khấu trừ thuế và báo cáo cơ quan Thuế.`,
            },
            remediation: {
              en: "Block payout until the seller submits a verified 12-digit CCCD or valid 10-digit MST.",
              vi: "Tạm giữ quyết toán cho đến khi người bán cập nhật CCCD 12 số hoặc MST 10 số hợp lệ.",
            },
            statutoryRefs: timeline.decree_252_2026_active
              ? ["252/2026/NĐ-CP", "108/2025/QH15", "86/2024/TT-BTC", "248/2026/NĐ-CP"]
              : ["117/2025/NĐ-CP", "86/2024/TT-BTC", "91/2022/NĐ-CP"],
          });
        }
      }

      // 5d. Pre-2025-07-01 vs Post-2025-07-01 platform withholding gate (117/2025 -> 252/2026)
      if (!timeline.platform_withholding_active) {
        if (actualVatWithheld > 0 || actualPitWithheld > 0) {
          pushFinding({
            source: "decree_117",
            ruleId: "decree-117-pre-effective-withholding",
            category: "point_in_time_cutover",
            severity: "medium",
            excerpt: `order_id=${order.order_id} settlement_date=${effectiveDate} vat=${actualVatWithheld} pit=${actualPitWithheld}`,
            title: {
              en: `Withholding applied on ${effectiveDate} before Decree 117/2025/NĐ-CP effective date (2025-07-01)`,
              vi: `Đã khấu trừ thuế ngày ${effectiveDate} trước thời điểm hiệu lực Nghị định 117/2025/NĐ-CP (01/07/2025)`,
            },
            riskSummary: {
              en: "Decree 117/2025/NĐ-CP mandatory platform withholding takes effect on 2025-07-01. Confirm contractual authorization under Circular 40/2021/TT-BTC for pre-cutover deductions.",
              vi: "Nghị định 117/2025/NĐ-CP có hiệu lực từ 01/07/2025. Kiểm tra thỏa thuận ủy quyền khai thay/nộp thay theo Thông tư 40/2021/TT-BTC nếu khấu trừ trước ngày này.",
            },
            remediation: {
              en: "Verify seller authorization or refund premature Decree 117 withholding prior to 2025-07-01.",
              vi: "Đối chiếu văn bản ủy quyền khai thay hoặc hoàn trả khoản khấu trừ trước mốc 01/07/2025.",
            },
            statutoryRefs: ["117/2025/NĐ-CP", "40/2021/TT-BTC"],
          });
        }
      } else if (order.platform_has_payment === false) {
        pushFinding({
          source: timeline.decree_252_2026_active ? "decree_252" : "decree_117",
          ruleId: "decree-117-non-payment-self-declaration",
          category: timeline.decree_252_2026_active
            ? "decree_252_withholding"
            : "decree_117_withholding",
          severity: "medium",
          excerpt: `order_id=${order.order_id} platform=${order.platform} (platform_has_payment=false)`,
          title: {
            en: `Non-payment platform (${order.platform}): seller ${order.seller_id} must self-declare & pay VAT/PIT under ${withholdingLabelEn}`,
            vi: `Sàn không có chức năng thanh toán (${order.platform}): người bán ${order.seller_id} phải tự kê khai, nộp thuế GTGT/TNCN theo ${withholdingLabelVi}`,
          },
          riskSummary: {
            en: `Platforms without integrated payment functionality are excluded from mandatory withholding under ${withholdingLabelEn}, but sellers must self-declare via https://thuongmaidientu.gdt.gov.vn/ and platforms must still report seller data.`,
            vi: `Sàn không có chức năng thanh toán không khấu trừ thay theo ${withholdingLabelVi}, nhưng hộ/cá nhân kinh doanh phải tự kê khai nộp thuế qua Cổng TMĐT (https://thuongmaidientu.gdt.gov.vn/) và sàn vẫn có nghĩa vụ cung cấp dữ liệu.`,
          },
          remediation: {
            en: "Deliver automated self-declaration tax notice to the seller and include verified seller ID in periodic GDT reports.",
            vi: "Gửi thông báo nhắc nghĩa vụ tự kê khai thuế cho người bán và tổng hợp định danh người bán báo cáo cơ quan Thuế.",
          },
          statutoryRefs: timeline.decree_252_2026_active
            ? ["252/2026/NĐ-CP", "108/2025/QH15"]
            : ["117/2025/NĐ-CP", "91/2022/NĐ-CP"],
        });
        if (actualVatWithheld > 0 || actualPitWithheld > 0) {
          const overAmount = actualVatWithheld + actualPitWithheld;
          pushFinding({
            source: timeline.decree_252_2026_active ? "decree_252" : "decree_117",
            ruleId: "decree-117-over-withholding",
            category: timeline.decree_252_2026_active
              ? "decree_252_withholding"
              : "decree_117_withholding",
            severity: "medium",
            excerpt: `order_id=${order.order_id} platform_has_payment=false actual_withheld=${overAmount}`,
            title: {
              en: `Non-payment platform (${order.platform}) withheld ${overAmount.toLocaleString("en-US")} VND when expected ${withholdingLabelEn} withholding is 0 VND`,
              vi: `Sàn không có chức năng thanh toán (${order.platform}) đã khấu trừ ${overAmount.toLocaleString("vi-VN")} VNĐ dù mức khấu trừ theo ${withholdingLabelVi} là 0 VNĐ`,
            },
            riskSummary: {
              en: `Non-payment platforms are not authorized for mandatory ${withholdingLabelEn} withholding; confirm seller authorization or refund deducted amounts.`,
              vi: `Sàn không có chức năng thanh toán không thuộc diện khấu trừ bắt buộc theo ${withholdingLabelVi}; cần đối chiếu ủy quyền hoặc hoàn trả.`,
            },
            remediation: {
              en: "Reconcile and refund unauthorized withholding to the seller.",
              vi: "Đối soát và hoàn trả khoản khấu trừ không đúng thẩm quyền cho người bán.",
            },
            statutoryRefs: withholdingRefs,
          });
        }
      } else if (
        calc.withholding_applicable &&
        calc.expected_vat_vnd !== null &&
        calc.expected_pit_vnd !== null
      ) {
        const vatShortfall = Math.max(0, calc.expected_vat_vnd - actualVatWithheld);
        const pitShortfall = Math.max(0, calc.expected_pit_vnd - actualPitWithheld);
        const totalShortfall = vatShortfall + pitShortfall;
        const fallbackNoteEn = calc.highest_rate_fallback_applied
          ? " (Art. 44(2)(b) highest-rate fallback for undetermined category)"
          : "";
        const fallbackNoteVi = calc.highest_rate_fallback_applied
          ? " (áp dụng mức cao nhất theo Điều 44(2)(b) do chưa xác định loại hàng hóa/dịch vụ)"
          : "";

        if (actualVatWithheld + 1 < calc.expected_vat_vnd || actualPitWithheld + 1 < calc.expected_pit_vnd) {
          totalShortfallVnd += totalShortfall;
          pushFinding({
            source: timeline.decree_252_2026_active ? "decree_252" : "decree_117",
            ruleId: "decree-117-under-withholding",
            category: timeline.decree_252_2026_active
              ? "decree_252_withholding"
              : "decree_117_withholding",
            severity: "critical",
            excerpt: `order_id=${order.order_id} category=${order.supply_category} residency=${order.residency_status} gross=${order.gross_revenue_vnd} expected_vat=${calc.expected_vat_vnd} actual_vat=${actualVatWithheld} expected_pit=${calc.expected_pit_vnd} actual_pit=${actualPitWithheld}`,
            title: {
              en: `${withholdingLabelEn} under-withholding on order ${order.order_id}${fallbackNoteEn}: shortfall ${totalShortfall.toLocaleString("en-US")} VND (VAT -${vatShortfall.toLocaleString("en-US")}, PIT -${pitShortfall.toLocaleString("en-US")})`,
              vi: `Khấu trừ thiếu thuế theo ${withholdingLabelVi} tại đơn ${order.order_id}${fallbackNoteVi}: thiếu ${totalShortfall.toLocaleString("vi-VN")} VNĐ (GTGT thiếu ${vatShortfall.toLocaleString("vi-VN")}, TNCN thiếu ${pitShortfall.toLocaleString("vi-VN")})`,
            },
            riskSummary: {
              en: `Required rates for ${order.supply_category || "unclassified"} (${order.residency_status}) under ${withholdingArtEn} are ${calc.vat_rate_pct}% VAT (${calc.expected_vat_vnd.toLocaleString("en-US")} VND) + ${calc.pit_rate_pct}% PIT (${calc.expected_pit_vnd.toLocaleString("en-US")} VND)${fallbackNoteEn}. Under-withholding exposes the platform to tax arrears and late-payment penalties.`,
              vi: `Mức khấu trừ bắt buộc cho ${order.supply_category || "chưa phân loại"} (${order.residency_status}) theo ${withholdingArtVi} là ${calc.vat_rate_pct}% GTGT (${calc.expected_vat_vnd.toLocaleString("vi-VN")} VNĐ) + ${calc.pit_rate_pct}% TNCN (${calc.expected_pit_vnd.toLocaleString("vi-VN")} VNĐ)${fallbackNoteVi}. Khấu trừ thiếu dẫn đến rủi ro truy thu và tiền chậm nộp.`,
            },
            remediation: {
              en: `Hold payout and withhold full statutory VAT (${calc.expected_vat_vnd.toLocaleString("en-US")} VND) and PIT (${calc.expected_pit_vnd.toLocaleString("en-US")} VND) before settling seller ${order.seller_id}.`,
              vi: `Tạm dừng giải ngân và khấu trừ đủ thuế GTGT (${calc.expected_vat_vnd.toLocaleString("vi-VN")} VNĐ) và TNCN (${calc.expected_pit_vnd.toLocaleString("vi-VN")} VNĐ) trước khi thanh toán cho ${order.seller_id}.`,
            },
            statutoryRefs: withholdingRefs,
          });
        } else if (
          actualVatWithheld > calc.expected_vat_vnd + 1 ||
          actualPitWithheld > calc.expected_pit_vnd + 1
        ) {
          const overAmount =
            Math.max(0, actualVatWithheld - calc.expected_vat_vnd) +
            Math.max(0, actualPitWithheld - calc.expected_pit_vnd);
          pushFinding({
            source: timeline.decree_252_2026_active ? "decree_252" : "decree_117",
            ruleId: "decree-117-over-withholding",
            category: timeline.decree_252_2026_active
              ? "decree_252_withholding"
              : "decree_117_withholding",
            severity: "medium",
            excerpt: `order_id=${order.order_id} over_withheld=${overAmount}`,
            title: {
              en: `${withholdingLabelEn} over-withholding of ${overAmount.toLocaleString("en-US")} VND on order ${order.order_id}`,
              vi: `Khấu trừ thừa ${overAmount.toLocaleString("vi-VN")} VNĐ so với mức ${withholdingLabelVi} tại đơn ${order.order_id}`,
            },
            riskSummary: {
              en: `Platform deducted ${actualVatWithheld + actualPitWithheld} VND vs statutory ${calc.expected_total_withheld_vnd} VND (${calc.vat_rate_pct}% VAT + ${calc.pit_rate_pct}% PIT).`,
              vi: `Sàn đã khấu trừ ${actualVatWithheld + actualPitWithheld} VNĐ cao hơn mức luật định ${calc.expected_total_withheld_vnd} VNĐ.`,
            },
            remediation: {
              en: `Reconcile and refund/offset excess withholding to the seller per ${withholdingArtEn}.`,
              vi: `Đối soát và hoàn trả/bù trừ phần thuế khấu trừ thừa cho người bán theo ${withholdingArtVi}.`,
            },
            statutoryRefs: withholdingRefs,
          });
        }
      }

      // 5e. HKD Law 108/2025/QH15 Art. 52 (2026-01-01) & E-Invoice POS transition check
      const VALID_HKD_METHODS = new Set(["declaration", "presumptive", "per_occurrence"]);
      if (
        order.seller_type === "household_business" &&
        order.hkd_tax_method !== null &&
        !VALID_HKD_METHODS.has(order.hkd_tax_method)
      ) {
        pushFinding({
          source: "law_108_2025",
          ruleId: "hkd-tax-method-invalid",
          category: "input_validation",
          severity: "high",
          excerpt: `order_id=${order.order_id} seller_id=${order.seller_id} hkd_tax_method=${order.hkd_tax_method}`,
          title: {
            en: `Unrecognized hkd_tax_method "${order.hkd_tax_method}" for household seller ${order.seller_id}`,
            vi: `Phương pháp tính thuế HKD không hợp lệ "${order.hkd_tax_method}" tại người bán ${order.seller_id}`,
          },
          riskSummary: {
            en: "Household business tax method must be normalized to declaration, presumptive, or per_occurrence.",
            vi: "Phương pháp tính thuế hộ kinh doanh phải thuộc declaration (kê khai), presumptive (khoán), hoặc per_occurrence (từng lần phát sinh).",
          },
          remediation: {
            en: "Correct hkd_tax_method to declaration (kê khai) or per_occurrence.",
            vi: "Cập nhật hkd_tax_method sang declaration (kê khai) hoặc per_occurrence.",
          },
          statutoryRefs: ["108/2025/QH15"],
        });
      }
      if (Number.isNaN(order.annual_revenue_vnd)) {
        pushFinding({
          source: "law_108_2025",
          ruleId: "annual-revenue-invalid",
          category: "input_validation",
          severity: "high",
          excerpt: `order_id=${order.order_id} seller_id=${order.seller_id} annual_revenue_vnd invalid`,
          title: {
            en: `Malformed annual_revenue_vnd on order ${order.order_id} (cannot verify 1B VND HKD e-invoice threshold)`,
            vi: `Sai định dạng doanh thu năm (annual_revenue_vnd) tại đơn ${order.order_id} (không thể kiểm tra ngưỡng hóa đơn điện tử HKD 1 tỷ VNĐ)`,
          },
          riskSummary: {
            en: "Annual revenue must be an unambiguous non-negative VND number without dot-grouped thousands separators to evaluate Decree 70/2025 -> 254/2026 HKD e-invoice obligations.",
            vi: "Doanh thu năm phải là số tiền VNĐ chuẩn không dấu phân cách hàng nghìn để xác định nghĩa vụ hóa đơn điện tử HKD theo NĐ 70/2025 -> 254/2026.",
          },
          remediation: {
            en: "Provide annual_revenue_vnd as a plain number (e.g. 1200000000 instead of 1.200.000.000).",
            vi: "Nhập annual_revenue_vnd dạng số chuẩn (ví dụ: 1200000000 thay vì 1.200.000.000).",
          },
          statutoryRefs: ["108/2025/QH15", timeline.operative_einvoice_decree],
        });
      }
      if (order.seller_type === "household_business" && timeline.hkd_law_108_art_52_active) {
        if (order.hkd_tax_method === "presumptive") {
          pushFinding({
            source: "law_108_2025",
            ruleId: "hkd-law-108-2025-presumptive-obsolete",
            category: "hkd_tax_transition",
            severity: "high",
            excerpt: `order_id=${order.order_id} seller_id=${order.seller_id} hkd_tax_method=presumptive as_of=${effectiveDate}`,
            title: {
              en: `Household seller ${order.seller_id} still tagged "presumptive" on ${effectiveDate} (Law 108/2025/QH15 Art. 52)`,
              vi: `Hộ kinh doanh ${order.seller_id} vẫn gắn phương pháp "thuế khoán" vào ngày ${effectiveDate} (Điều 52 Luật 108/2025/QH15)`,
            },
            riskSummary: {
              en: "Effective 2026-01-01, Law 108/2025/QH15 Art. 52 ends legacy presumptive lump-sum tax (Law 38/2019/QH14) and transitions HKDs to declaration-based tax and e-invoice compliance.",
              vi: "Từ 01/01/2026, Điều 52 Luật Quản lý thuế 108/2025/QH15 chuyển đổi hộ kinh doanh từ thuế khoán (Luật 38/2019/QH14) sang kê khai và tuân thủ hóa đơn điện tử.",
            },
            remediation: {
              en: "Update HKD seller tax profile to declaration method and verify e-invoice / POS registration.",
              vi: "Cập nhật hồ sơ thuế HKD sang phương pháp kê khai và kiểm tra đăng ký hóa đơn điện tử/máy tính tiền.",
            },
            statutoryRefs: ["108/2025/QH15", timeline.operative_einvoice_decree],
          });
        }
      }

      if (
        order.seller_type === "household_business" &&
        effectiveDate >= DECREE_70_2025_EFFECTIVE_DATE &&
        !(timeline.hkd_law_108_art_52_active && order.hkd_tax_method === "presumptive")
      ) {
        const highRevenueHkd =
          (typeof order.annual_revenue_vnd === "number" &&
            order.annual_revenue_vnd >= HKD_EINVOICE_POS_REVENUE_THRESHOLD_VND) ||
          (grossValid && order.gross_revenue_vnd >= HKD_EINVOICE_POS_REVENUE_THRESHOLD_VND);
        if (highRevenueHkd && order.einvoice_issued === false) {
          pushFinding({
            source: "einvoice",
            ruleId: "hkd-einvoice-pos-missing",
            category: "einvoice_compliance",
            severity: "medium",
            excerpt: `order_id=${order.order_id} seller_id=${order.seller_id} annual_revenue_vnd=${order.annual_revenue_vnd ?? order.gross_revenue_vnd} einvoice_issued=false`,
            title: {
              en: `High-revenue HKD seller ${order.seller_id} (>= 1B VND) missing e-invoice / POS receipt (${timeline.operative_einvoice_decree})`,
              vi: `HKD doanh thu >= 1 tỷ VNĐ (${order.seller_id}) chưa xuất hóa đơn điện tử / máy tính tiền (${timeline.operative_einvoice_decree})`,
            },
            riskSummary: {
              en: `Under Decree 70/2025/NĐ-CP -> 254/2026/NĐ-CP and Law 108/2025/QH15 Art. 52, household businesses with annual revenue >= 1,000,000,000 VND must issue e-invoices / POS cash-register receipts.`,
              vi: `Theo Nghị định 70/2025/NĐ-CP -> 254/2026/NĐ-CP và Điều 52 Luật 108/2025/QH15, hộ kinh doanh doanh thu từ 1 tỷ VNĐ/năm phải xuất hóa đơn điện tử/khởi tạo từ máy tính tiền.`,
            },
            remediation: {
              en: "Require the HKD seller to enable e-invoice or platform-authorized e-invoice issuance.",
              vi: "Yêu cầu HKD kích hoạt hóa đơn điện tử hoặc ủy nhiệm lập hóa đơn điện tử qua sàn.",
            },
            statutoryRefs: [
              timeline.operative_einvoice_decree,
              ...(timeline.amending_einvoice_decree ? [timeline.amending_einvoice_decree] : []),
            ],
          });
        } else if (highRevenueHkd && order.einvoice_issued !== true) {
          pushFinding({
            source: "einvoice",
            ruleId: "hkd-einvoice-pos-unverified",
            category: "einvoice_compliance",
            severity: "medium",
            excerpt: `order_id=${order.order_id} seller_id=${order.seller_id} annual_revenue_vnd=${order.annual_revenue_vnd ?? order.gross_revenue_vnd} einvoice_issued=${String(order.einvoice_issued)}`,
            title: {
              en: `High-revenue HKD seller ${order.seller_id} (>= 1B VND) e-invoice / POS status is unverified (${timeline.operative_einvoice_decree})`,
              vi: `Chưa xác minh hóa đơn điện tử / máy tính tiền cho HKD doanh thu >= 1 tỷ VNĐ (${order.seller_id}, ${timeline.operative_einvoice_decree})`,
            },
            riskSummary: {
              en: `Fail-closed check: high-revenue household sellers (>= 1,000,000,000 VND) require explicit einvoice_issued=true confirmation under Decree 70/2025 -> 254/2026.`,
              vi: `Kiểm tra an toàn đóng: HKD doanh thu >= 1 tỷ VNĐ/năm cần xác nhận rõ einvoice_issued=true theo NĐ 70/2025 -> 254/2026.`,
            },
            remediation: {
              en: "Confirm and record einvoice_issued=true (or platform-authorized e-invoice) for this HKD seller.",
              vi: "Xác nhận và ghi nhận einvoice_issued=true (hoặc ủy nhiệm lập hóa đơn qua sàn) cho HKD này.",
            },
            statutoryRefs: [
              timeline.operative_einvoice_decree,
              ...(timeline.amending_einvoice_decree ? [timeline.amending_einvoice_decree] : []),
            ],
          });
        } else if (
          !highRevenueHkd &&
          order.annual_revenue_vnd === undefined &&
          order.einvoice_issued !== true
        ) {
          pushFinding({
            source: "einvoice",
            ruleId: "hkd-annual-revenue-unverified",
            category: "einvoice_compliance",
            severity: "medium",
            excerpt: `order_id=${order.order_id} seller_id=${order.seller_id} annual_revenue_vnd=missing einvoice_issued=${String(order.einvoice_issued)}`,
            title: {
              en: `Household seller ${order.seller_id} omitted annual_revenue_vnd without e-invoice confirmation (cannot verify 1B VND POS e-invoice threshold)`,
              vi: `HKD ${order.seller_id} chưa khai báo doanh thu năm (annual_revenue_vnd) và chưa xác nhận hóa đơn điện tử (không thể kiểm tra ngưỡng 1 tỷ VNĐ)`,
            },
            riskSummary: {
              en: `Under Decree 70/2025/NĐ-CP -> 254/2026/NĐ-CP, household businesses with >= 1,000,000,000 VND annual revenue must issue POS/e-invoices. Omitting annual_revenue_vnd when einvoice_issued is not true requires verification.`,
              vi: `Theo NĐ 70/2025 -> 254/2026, HKD doanh thu năm từ 1 tỷ VNĐ phải xuất hóa đơn điện tử. Thiếu annual_revenue_vnd khi chưa xuất hóa đơn cần được xác minh.`,
            },
            remediation: {
              en: "Provide annual_revenue_vnd or confirm einvoice_issued=true.",
              vi: "Bổ sung annual_revenue_vnd hoặc xác nhận einvoice_issued=true.",
            },
            statutoryRefs: [
              timeline.operative_einvoice_decree,
              ...(timeline.amending_einvoice_decree ? [timeline.amending_einvoice_decree] : []),
            ],
          });
        }
      }
    } else if (order.seller_type === "corporate") {
      // 5f. Corporate seller MUST be excluded from platform individual/HKD withholding
      if (actualVatWithheld > 0 || actualPitWithheld > 0) {
        pushFinding({
          source: timeline.decree_252_2026_active ? "decree_252" : "decree_117",
          ruleId: "corporate-seller-improper-withholding",
          category: "corporate_exclusion",
          severity: "high",
          excerpt: `order_id=${order.order_id} seller_type=corporate vat_withheld=${actualVatWithheld} pit_withheld=${actualPitWithheld}`,
          title: {
            en: `Improper ${withholdingLabelEn} withholding applied to corporate enterprise seller ${order.seller_id}`,
            vi: `Khấu trừ sai đối tượng theo ${withholdingLabelVi} đối với người bán là doanh nghiệp (${order.seller_id})`,
          },
          riskSummary: {
            en: `${withholdingLabelEn} platform VAT/PIT withholding applies only to household businesses and individuals — corporate enterprises self-declare VAT/CIT and issue e-invoices.`,
            vi: `Cơ chế khấu trừ thuế GTGT/TNCN của ${withholdingLabelVi} chỉ áp dụng cho hộ kinh doanh và cá nhân, KHÔNG áp dụng cho doanh nghiệp.`,
          },
          remediation: {
            en: "Reverse the improper withholding and settle full payout against the corporate seller's verified e-invoice.",
            vi: "Hoàn trả khoản khấu trừ sai đối tượng và đối soát thanh toán theo hóa đơn điện tử của doanh nghiệp.",
          },
          statutoryRefs: [...withholdingRefs, timeline.operative_einvoice_decree],
        });
      }

      // 5g. Corporate enterprise MST check-digit validation (reject 12-digit CCCD or bad check digit)
      const mstValidation = validateVietnamMst(order.seller_tax_id);
      if (!mstValidation.valid) {
        sellerIdStatus = { valid: false, kind: null, value: null, reason: mstValidation.reason };
        pushFinding({
          source: "corporate_mst",
          ruleId: "corporate-mst-invalid",
          category: "seller_kyc_tax_id",
          severity: "critical",
          excerpt: `order_id=${order.order_id} seller_id=${order.seller_id} seller_tax_id=${maskPersonalId(order.seller_tax_id) || "missing"} reason=${mstValidation.reason}`,
          title: {
            en: `Corporate seller ${order.seller_id} has missing or invalid enterprise MST (${mstValidation.reason})`,
            vi: `Người bán doanh nghiệp ${order.seller_id} thiếu hoặc sai chữ số kiểm tra MST doanh nghiệp (${mstValidation.reason})`,
          },
          riskSummary: {
            en: `Corporate sellers excluded from ${withholdingLabelEn} withholding must hold a valid 10-digit (or 10-3 branch) enterprise MST passing Vietnam's official weighted mod-11 check digit.`,
            vi: `Người bán doanh nghiệp được loại trừ khấu trừ theo ${withholdingLabelVi} bắt buộc có MST doanh nghiệp 10 số (hoặc 10-3 chi nhánh) đúng quy tắc chữ số kiểm tra.`,
          },
          remediation: {
            en: "Hold corporate exemption and verify the enterprise MST on https://tracuunnt.gdt.gov.vn/.",
            vi: "Tạm dừng miễn khấu trừ và xác minh lại MST doanh nghiệp trên https://tracuunnt.gdt.gov.vn/.",
          },
          statutoryRefs: [timeline.enterprise_registration_decree, "86/2024/TT-BTC"],
        });
      } else {
        sellerIdStatus = {
          valid: true,
          kind: mstValidation.branch_code ? "branch_mst" : "mst",
          value: mstValidation.tax_code,
          reason: null,
        };

        // 5h. Business risk lookup (`POST /v1/law/risk/lookup` or deterministic offline fixture)
        // Fail-closed: only allow silently when overall_status === "no_adverse_record" && degraded !== true && no active adverse signals.
        try {
          businessRisk = offline
            ? buildOfflineBusinessRiskFixture(mstValidation.tax_code, nowIso)
            : await client.lookupBusinessRisk(mstValidation.tax_code);

          const overallStatus = businessRisk?.overall_status ?? "status_unverified";
          const isDegraded = businessRisk?.entity_profile?.degraded === true;
          const entityKind = businessRisk?.entity_profile?.entity_kind ?? null;
          const taxStatusText =
            businessRisk?.entity_profile?.tax_status_verbatim ??
            businessRisk?.entity_profile?.tax_status_label ??
            null;

          if (entityKind === "household") {
            pushFinding({
              source: "risk_lookup",
              ruleId: "corporate-seller-entity-kind-mismatch",
              category: "corporate_exclusion",
              severity: "critical",
              excerpt: `order_id=${order.order_id} mst=${mstValidation.tax_code} seller_type=corporate registry_entity_kind=household`,
              title: {
                en: `Entity kind mismatch: MST ${mstValidation.tax_code} is registered as a household business, not a corporate enterprise`,
                vi: `Sai lệch loại hình người nộp thuế: MST ${mstValidation.tax_code} là hộ kinh doanh (household), KHÔNG phải doanh nghiệp`,
              },
              riskSummary: {
                en: `Taxpayer registry reports entity_kind=household. This seller is NOT eligible for corporate exclusion and MUST be withheld under ${withholdingLabelEn}.`,
                vi: `Cơ sở dữ liệu thuế xác nhận entity_kind=household. Người bán này KHÔNG được loại trừ doanh nghiệp mà phải khấu trừ thuế theo ${withholdingLabelVi}.`,
              },
              remediation: {
                en: `Reclassify seller_type to household_business and withhold full ${withholdingLabelEn} VAT & PIT before payout.`,
                vi: `Chuyển seller_type sang household_business và thực hiện khấu trừ đủ thuế GTGT/TNCN theo ${withholdingLabelVi}.`,
              },
              statutoryRefs: [...withholdingRefs, timeline.enterprise_registration_decree],
            });
          } else if (
            entityKind !== "enterprise" &&
            entityKind !== "branch" &&
            overallStatus === "no_adverse_record" &&
            !isDegraded
          ) {
            pushFinding({
              source: "risk_lookup",
              ruleId: "corporate-seller-entity-kind-unverified",
              category: "corporate_exclusion",
              severity: "high",
              excerpt: `order_id=${order.order_id} mst=${mstValidation.tax_code} registry_entity_kind=${String(entityKind)}`,
              title: {
                en: `Fail-closed HOLD: corporate seller MST ${mstValidation.tax_code} has unverified entity_kind (${String(entityKind)})`,
                vi: `Tạm dừng an toàn (HOLD): chưa xác nhận được loại hình doanh nghiệp (entity_kind=${String(entityKind)}) cho MST ${mstValidation.tax_code}`,
              },
              riskSummary: {
                en: `Corporate exclusion under ${withholdingLabelEn} requires registry confirmation that entity_kind is enterprise or branch.`,
                vi: `Việc miễn khấu trừ theo ${withholdingLabelVi} yêu cầu hệ thống xác nhận entity_kind là enterprise hoặc branch.`,
              },
              remediation: {
                en: "Verify Business Registration Certificate (Decree 168/2025/NĐ-CP) and taxpayer entity kind on https://tracuunnt.gdt.gov.vn/.",
                vi: "Kiểm tra GCN Đăng ký doanh nghiệp (NĐ 168/2025/NĐ-CP) và loại hình NNT trên https://tracuunnt.gdt.gov.vn/.",
              },
              statutoryRefs: [...withholdingRefs, timeline.enterprise_registration_decree],
            });
          }

          if (
            overallStatus === "adverse_bulletin_recorded" ||
            hasActiveAdverseSignal(businessRisk?.confirmed_signals)
          ) {
            pushFinding({
              source: "risk_lookup",
              ruleId: "corporate-seller-tax-risk-adverse",
              category: "corporate_tax_risk",
              severity: "critical",
              excerpt: `order_id=${order.order_id} mst=${mstValidation.tax_code} status=${taxStatusText || overallStatus}`,
              title: {
                en: `Adverse GDT tax bulletin recorded for corporate seller MST ${mstValidation.tax_code}`,
                vi: `Cảnh báo rủi ro thuế cho MST doanh nghiệp ${mstValidation.tax_code} (${taxStatusText || "có thông báo rủi ro"})`,
              },
              riskSummary: {
                en: "Active adverse taxpayer notice (e.g. abandoned registered address or invoice suspension) creates severe non-deductible VAT and fraudulent e-invoice exposure.",
                vi: "Doanh nghiệp có thông báo rủi ro đang hiệu lực (bỏ địa chỉ kinh doanh/ngừng sử dụng hóa đơn) gây rủi ro hóa đơn không hợp lệ và loại khấu trừ thuế.",
              },
              remediation: {
                en: "HOLD settlement payout and verify taxpayer status on https://tracuunnt.gdt.gov.vn/ and https://hoadondientu.gdt.gov.vn/.",
                vi: "TẠM DỪNG (HOLD) giải ngân và kiểm tra trực tiếp trên https://tracuunnt.gdt.gov.vn/ và https://hoadondientu.gdt.gov.vn/.",
              },
              statutoryRefs: [timeline.operative_einvoice_decree, timeline.enterprise_registration_decree],
            });
          } else if (overallStatus === "tax_status_abnormal") {
            pushFinding({
              source: "risk_lookup",
              ruleId: "corporate-seller-tax-status-abnormal",
              category: "corporate_tax_risk",
              severity: "critical",
              excerpt: `order_id=${order.order_id} mst=${mstValidation.tax_code} overall_status=tax_status_abnormal tax_status=${taxStatusText || "abnormal"}`,
              title: {
                en: `Abnormal GDT taxpayer status recorded for corporate seller MST ${mstValidation.tax_code}`,
                vi: `Tình trạng hoạt động bất thường cho MST doanh nghiệp ${mstValidation.tax_code}`,
              },
              riskSummary: {
                en: "Taxpayer status is abnormal (suspended, dissolved, or non-operating). Corporate withholding exclusion and e-invoices cannot be trusted.",
                vi: "Tình trạng NNT bất thường (tạm ngừng/giải thể/không hoạt động). Không thể miễn khấu trừ hoặc hạch toán hóa đơn điện tử.",
              },
              remediation: {
                en: "HOLD payout and verify live registration status on https://tracuunnt.gdt.gov.vn/ and https://dangkykinhdoanh.gov.vn/.",
                vi: "TẠM DỪNG (HOLD) giải ngân và kiểm tra trực tiếp tại https://tracuunnt.gdt.gov.vn/ và https://dangkykinhdoanh.gov.vn/.",
              },
              statutoryRefs: [timeline.operative_einvoice_decree, timeline.enterprise_registration_decree],
            });
          } else if (overallStatus === "not_found") {
            pushFinding({
              source: "risk_lookup",
              ruleId: "corporate-seller-tax-risk-not-found",
              category: "corporate_tax_risk",
              severity: "high",
              excerpt: `order_id=${order.order_id} mst=${mstValidation.tax_code} overall_status=not_found`,
              title: {
                en: `Corporate seller MST ${mstValidation.tax_code} not found in taxpayer registry`,
                vi: `Không tìm thấy thông tin MST doanh nghiệp ${mstValidation.tax_code} trên hệ thống tra cứu`,
              },
              riskSummary: {
                en: `Unverified corporate MST fails closed before granting ${withholdingLabelEn} withholding exclusion.`,
                vi: `MST doanh nghiệp chưa tìm thấy trên cơ sở dữ liệu cần tạm dừng xác minh trước khi loại trừ khấu trừ theo ${withholdingLabelVi}.`,
              },
              remediation: {
                en: "Verify Business Registration Certificate (Decree 168/2025/NĐ-CP) and GDT status manually.",
                vi: "Đối chiếu GCN Đăng ký doanh nghiệp (Nghị định 168/2025/NĐ-CP) và tra cứu Tổng cục Thuế.",
              },
              statutoryRefs: [timeline.enterprise_registration_decree],
            });
          } else if (overallStatus !== "no_adverse_record" || isDegraded) {
            pushFinding({
              source: "risk_lookup",
              ruleId: "corporate-seller-tax-risk-unverified",
              category: "corporate_tax_risk",
              severity: "high",
              excerpt: `order_id=${order.order_id} mst=${mstValidation.tax_code} overall_status=${overallStatus} degraded=${isDegraded}`,
              title: {
                en: `Fail-closed HOLD: corporate seller MST ${mstValidation.tax_code} taxpayer status is unverified or degraded (${overallStatus})`,
                vi: `Tạm dừng an toàn (HOLD): tình trạng thuế MST ${mstValidation.tax_code} chưa xác minh hoặc dữ liệu suy giảm (${overallStatus})`,
              },
              riskSummary: {
                en: "DOS Legal Core returned status_unverified, an unknown status, or a degraded taxpayer profile. Fail closed until manually verified.",
                vi: "Hệ thống trả về status_unverified hoặc hồ sơ NNT bị suy giảm (degraded). Cần tạm dừng để kiểm tra thủ công.",
              },
              remediation: {
                en: "Verify corporate MST directly on https://tracuunnt.gdt.gov.vn/ before releasing payout.",
                vi: "Kiểm tra trực tiếp MST trên https://tracuunnt.gdt.gov.vn/ trước khi thanh toán.",
              },
              statutoryRefs: [timeline.enterprise_registration_decree],
            });
          }
        } catch (err) {
          pushFinding({
            source: "risk_lookup",
            ruleId: "dos-api-risk-lookup-failed",
            category: "corporate_tax_risk",
            severity: "high",
            excerpt: `order_id=${order.order_id} mst=${mstValidation.tax_code}`,
            title: {
              en: `Fail-closed HOLD: live risk lookup failed for MST ${mstValidation.tax_code}`,
              vi: `Tạm dừng an toàn (HOLD): lỗi tra cứu rủi ro MST ${mstValidation.tax_code}`,
            },
            riskSummary: {
              en: err?.message || String(err),
              vi: `Không thể tra cứu rủi ro thuế trực tuyến: ${err?.message || String(err)}`,
            },
            remediation: {
              en: "Retry with valid DOS_API_KEY or manually verify on https://tracuunnt.gdt.gov.vn/.",
              vi: "Thử lại với DOS_API_KEY hợp lệ hoặc tra cứu trực tiếp trên https://tracuunnt.gdt.gov.vn/.",
            },
            statutoryRefs: [],
          });
        }
      }

      // 5i. Corporate e-invoice compliance (`123/2020/NĐ-CP` -> `70/2025/NĐ-CP` -> `254/2026/NĐ-CP`)
      // Fail-closed: any value other than explicit `true` triggers a high finding.
      const einvLabel = timeline.amending_einvoice_decree
        ? `${timeline.operative_einvoice_decree} (amended by ${timeline.amending_einvoice_decree})`
        : timeline.operative_einvoice_decree;
      if (order.einvoice_issued === false) {
        pushFinding({
          source: "einvoice",
          ruleId: "corporate-einvoice-missing",
          category: "einvoice_compliance",
          severity: "high",
          excerpt: `order_id=${order.order_id} seller_id=${order.seller_id} einvoice_issued=false as_of=${effectiveDate}`,
          title: {
            en: `Corporate seller ${order.seller_id} has not issued an e-invoice under Decree ${einvLabel}`,
            vi: `Người bán doanh nghiệp ${order.seller_id} chưa xuất hóa đơn điện tử theo Nghị định ${einvLabel}`,
          },
          riskSummary: {
            en: `Corporate sellers must issue compliant e-invoices at point of delivery/completion under Decree ${einvLabel}.`,
            vi: `Doanh nghiệp bắt buộc lập hóa đơn điện tử theo Nghị định ${einvLabel} khi hoàn tất giao hàng/cung cấp dịch vụ.`,
          },
          remediation: {
            en: `Require verified e-invoice XML on https://hoadondientu.gdt.gov.vn/ before finalizing settlement.`,
            vi: `Yêu cầu hóa đơn điện tử hợp lệ đối chiếu trên https://hoadondientu.gdt.gov.vn/ trước khi hoàn tất đối soát.`,
          },
          statutoryRefs: [
            timeline.operative_einvoice_decree,
            ...(timeline.amending_einvoice_decree ? [timeline.amending_einvoice_decree] : []),
          ],
        });
      } else if (order.einvoice_issued !== true) {
        pushFinding({
          source: "einvoice",
          ruleId: "corporate-einvoice-unverified",
          category: "einvoice_compliance",
          severity: "high",
          excerpt: `order_id=${order.order_id} seller_id=${order.seller_id} einvoice_issued=${String(order.einvoice_issued)} as_of=${effectiveDate}`,
          title: {
            en: `Corporate seller ${order.seller_id} e-invoice issuance is missing or unverified (${einvLabel})`,
            vi: `Chưa xác minh tình trạng xuất hóa đơn điện tử của doanh nghiệp ${order.seller_id} (${einvLabel})`,
          },
          riskSummary: {
            en: `Fail-closed gate: corporate settlements require explicit confirmation (einvoice_issued=true) under Decree ${einvLabel}.`,
            vi: `Cổng an toàn đóng: quyết toán người bán doanh nghiệp cần xác nhận rõ trạng thái đã xuất hóa đơn điện tử (einvoice_issued=true) theo Nghị định ${einvLabel}.`,
          },
          remediation: {
            en: "Supply valid einvoice_issued=true after verifying e-invoice XML on https://hoadondientu.gdt.gov.vn/.",
            vi: "Cập nhật einvoice_issued=true sau khi xác minh hóa đơn điện tử trên https://hoadondientu.gdt.gov.vn/.",
          },
          statutoryRefs: [
            timeline.operative_einvoice_decree,
            ...(timeline.amending_einvoice_decree ? [timeline.amending_einvoice_decree] : []),
          ],
        });
      }

      // 5j. Law 48/2024/QH15 5,000,000 VND cashless VAT threshold (`2025-07-01`; 20M prior)
      if (grossValid && order.gross_revenue_vnd >= timeline.cashless_threshold_vnd) {
        if (CASH_PAYMENT_METHODS.has(order.payment_method)) {
          pushFinding({
            source: "vat_cashless",
            ruleId: "law-48-2024-cashless-threshold-violation",
            category: "vat_cashless_gate",
            severity: "high",
            excerpt: `order_id=${order.order_id} gross=${order.gross_revenue_vnd} payment_method=${order.payment_method} threshold=${timeline.cashless_threshold_vnd}`,
            title: {
              en: `Cash/COD settlement (${order.gross_revenue_vnd.toLocaleString("en-US")} VND) breaches ${timeline.cashless_threshold_vnd.toLocaleString("en-US")} VND cashless VAT threshold (${timeline.vat_law})`,
              vi: `Thanh toán tiền mặt/COD (${order.gross_revenue_vnd.toLocaleString("vi-VN")} VNĐ) vi phạm ngưỡng thanh toán không dùng tiền mặt ${timeline.cashless_threshold_vnd.toLocaleString("vi-VN")} VNĐ (${timeline.vat_law})`,
            },
            riskSummary: {
              en: `Under VAT Law ${timeline.vat_law} & Decree ${timeline.vat_implementing_decree}, B2B/corporate transactions >= ${timeline.cashless_threshold_vnd.toLocaleString("en-US")} VND paid in cash risk non-deductible input VAT.`,
              vi: `Theo Luật Thuế GTGT ${timeline.vat_law} & Nghị định ${timeline.vat_implementing_decree}, giao dịch >= ${timeline.cashless_threshold_vnd.toLocaleString("vi-VN")} VNĐ thanh toán tiền mặt có rủi ro không được khấu trừ thuế GTGT đầu vào.`,
            },
            remediation: {
              en: "Route settlement through verified cashless banking/escrow channels and retain bank transfer proof (UNC).",
              vi: "Thực hiện thanh toán qua kênh ngân hàng/ký quỹ không dùng tiền mặt và lưu chứng từ chuyển khoản (UNC).",
            },
            statutoryRefs: [timeline.vat_law, timeline.vat_implementing_decree],
          });
        } else if (!CASHLESS_PAYMENT_METHODS.has(order.payment_method)) {
          pushFinding({
            source: "vat_cashless",
            ruleId: "law-48-2024-cashless-proof-unverified",
            category: "vat_cashless_gate",
            severity: "high",
            excerpt: `order_id=${order.order_id} gross=${order.gross_revenue_vnd} payment_method=${order.payment_method}`,
            title: {
              en: `Unverified payment_method "${order.payment_method}" on corporate order >= ${timeline.cashless_threshold_vnd.toLocaleString("en-US")} VND (${timeline.vat_law})`,
              vi: `Phương thức thanh toán "${order.payment_method}" chưa xác minh không dùng tiền mặt cho đơn doanh nghiệp >= ${timeline.cashless_threshold_vnd.toLocaleString("vi-VN")} VNĐ (${timeline.vat_law})`,
            },
            riskSummary: {
              en: `Corporate order meets/exceeds the ${timeline.cashless_threshold_vnd.toLocaleString("en-US")} VND statutory cashless threshold without a verified cashless method.`,
              vi: `Đơn hàng doanh nghiệp đạt/vượt ngưỡng ${timeline.cashless_threshold_vnd.toLocaleString("vi-VN")} VNĐ nhưng chưa xác nhận phương thức thanh toán không dùng tiền mặt.`,
            },
            remediation: {
              en: "Confirm bank_transfer / platform_escrow / card / e_wallet settlement proof before releasing VAT invoice documentation.",
              vi: "Xác nhận chứng từ chuyển khoản/ký quỹ sàn không dùng tiền mặt trước khi hạch toán.",
            },
            statutoryRefs: [timeline.vat_law, timeline.vat_implementing_decree],
          });
        }
      }
    }

    // 6. Optional per-row statutory citation check (fail-closed if non-empty value has no recognized citation)
    if (order.cited_doc_number) {
      const extracted = extractLegalCitations([order.cited_doc_number]);
      if (extracted.all.length === 0) {
        const unrecFinding = {
          source: "citation",
          ruleId: "citation-unrecognized",
          category: "citation_verification",
          severity: "high",
          line: physicalLine,
          orderId: order.order_id,
          sellerId: order.seller_id,
          excerpt: order.cited_doc_number,
          title: {
            en: `Unrecognized statutory citation "${order.cited_doc_number}" on order ${order.order_id}`,
            vi: `Trích dẫn văn bản không đúng quy cách "${order.cited_doc_number}" tại đơn ${order.order_id}`,
          },
          riskSummary: {
            en: `Non-empty cited_doc_number could not be parsed as a Vietnamese statutory document number (e.g. ${withholdingStatute}) or Canonical ELI/AKN URI.`,
            vi: `Giá trị cited_doc_number không khớp định dạng số hiệu văn bản quy phạm pháp luật (vd: ${withholdingStatute}) hoặc Canonical URI.`,
          },
          remediation: {
            en: `Provide the full official document number (e.g. ${withholdingStatute}) or Canonical URI.`,
            vi: `Nhập đầy đủ số hiệu văn bản chính thức (ví dụ: ${withholdingStatute}) hoặc Canonical URI.`,
          },
          statutoryRefs: [],
        };
        citationVerifications.push({
          kind: "unrecognized",
          raw: order.cited_doc_number,
          docNumber: order.cited_doc_number,
          orderId: order.order_id,
          sellerId: order.seller_id,
          line: physicalLine,
          verdict: "unrecognized",
          status: "UNRECOGNIZED",
          severity: "high",
          verified: false,
          superseded: false,
          isVbhn: false,
          resolvedUrl: null,
          warnings: ["Unrecognized citation format."],
          finding: unrecFinding,
        });
        orderFindings.push(unrecFinding);
        allFindings.push(unrecFinding);
      } else {
        for (const cit of extracted.all) {
          const orderCit = attachCitationParaContext(
            { ...cit, orderId: order.order_id, sellerId: order.seller_id, line: physicalLine },
            CITATION_PARA_CONTEXT.get(cit) || null
          );
          const verifiedCit = await verifySingleCitation(
            orderCit,
            effectiveDate,
            { offline, client }
          );
          citationVerifications.push(verifiedCit);
          if (verifiedCit.finding) {
            orderFindings.push(verifiedCit.finding);
            allFindings.push(verifiedCit.finding);
          }
        }
        if (extracted.truncated) {
          const capFinding = {
            source: "citation",
            ruleId: "citation-extraction-limit-exceeded",
            category: "citation_verification",
            severity: "high",
            line: physicalLine,
            orderId: order.order_id,
            sellerId: order.seller_id,
            excerpt: `Exceeded maximum ${MAX_EXTRACTED_CITATIONS} extracted legal citations`,
            title: {
              en: `Fail-closed HOLD: citation extraction cap (${MAX_EXTRACTED_CITATIONS}) exceeded`,
              vi: `Tạm dừng an toàn (HOLD): vượt giới hạn trích xuất trích dẫn pháp luật (${MAX_EXTRACTED_CITATIONS})`,
            },
            riskSummary: {
              en: `Input contained more than ${MAX_EXTRACTED_CITATIONS} distinct legal citations; remaining citations could not be verified.`,
              vi: `Dữ liệu chứa nhiều hơn ${MAX_EXTRACTED_CITATIONS} trích dẫn pháp luật phân biệt; phần vượt ngưỡng chưa được xác minh.`,
            },
            remediation: {
              en: "Split oversized legal reference fields into separate records or concise citations.",
              vi: "Chia nhỏ trường dẫn chiếu pháp luật hoặc rút gọn trích dẫn trong giới hạn cho phép.",
            },
            statutoryRefs: [],
          };
          orderFindings.push(capFinding);
          allFindings.push(capFinding);
        }
      }
    }

    // Accumulate totals
    if (grossValid) totalGrossRevenueVnd += order.gross_revenue_vnd;
    if (typeof calc.expected_vat_vnd === "number") totalExpectedVatVnd += calc.expected_vat_vnd;
    if (typeof calc.expected_pit_vnd === "number") totalExpectedPitVnd += calc.expected_pit_vnd;
    totalWithheldVatVnd += actualVatWithheld;
    totalWithheldPitVnd += actualPitWithheld;

    const orderDecision = deriveFailClosedDecision(orderFindings);

    orderResults.push({
      order_id: order.order_id,
      platform: order.platform,
      platform_has_payment: order.platform_has_payment,
      seller_id: order.seller_id,
      seller_name: order.seller_name,
      seller_type: order.seller_type,
      residency_status: order.residency_status,
      seller_id_validation: sellerIdStatus,
      supply_category: order.supply_category,
      settlement_date: effectiveDate,
      payment_method: order.payment_method,
      einvoice_issued: order.einvoice_issued ?? null,
      gross_revenue_vnd: grossValid ? order.gross_revenue_vnd : null,
      vat_withheld_vnd: actualVatWithheld,
      pit_withheld_vnd: actualPitWithheld,
      withholding: calc,
      timeline,
      business_risk: businessRisk
        ? {
            tax_code: businessRisk.tax_code,
            entity_kind: businessRisk.entity_profile?.entity_kind ?? null,
            overall_status: businessRisk.overall_status,
            tax_status_code: businessRisk.entity_profile?.tax_status_code ?? null,
            tax_status_verbatim:
              businessRisk.entity_profile?.tax_status_verbatim ??
              businessRisk.entity_profile?.tax_status_label ??
              null,
            degraded: Boolean(businessRisk.entity_profile?.degraded),
            active_signals: countActiveAdverseSignals(businessRisk.confirmed_signals),
            official_deep_links: businessRisk.official_deep_links ?? {},
          }
        : null,
      decision: orderDecision,
      findings: orderFindings,
    });
  }

  const decisionCounts = {
    allow: orderResults.filter((o) => o.decision === "ALLOW").length,
    warn: orderResults.filter((o) => o.decision === "WARN").length,
    hold: orderResults.filter((o) => o.decision === "HOLD").length,
  };

  let complianceImpact = null;
  if (includeImpact) {
    const impactDateA = batchDefaultDate < "2025-06-30" ? batchDefaultDate : "2025-06-30";
    const impactTargetUri =
      batchDefaultDate >= DECREE_252_2026_EFFECTIVE_DATE
        ? "vn/nd/2026/252-nd-cp"
        : "vn/nd/2025/117-nd-cp";
    const impactStatuteRef =
      batchDefaultDate >= DECREE_252_2026_EFFECTIVE_DATE ? "252/2026/NĐ-CP" : "117/2025/NĐ-CP";
    if (offline) {
      complianceImpact = buildOfflineEcommerceTaxImpact({
        docUri: impactTargetUri,
        dateA: impactDateA,
        dateB: batchDefaultDate,
        entityProfile: entityProfile || { entity_type: "llc", industry_code: "ecommerce_marketplace" },
      });
    } else {
      try {
        complianceImpact = await client.assessComplianceImpact({
          docUri: impactTargetUri,
          dateA: impactDateA,
          dateB: batchDefaultDate,
          entityProfile: entityProfile || { entity_type: "llc", industry_code: "ecommerce_marketplace" },
        });
      } catch (err) {
        const msg = err?.message || String(err);
        complianceImpact = {
          mode: "live_error",
          target_uri: impactTargetUri,
          date_a: impactDateA,
          date_b: batchDefaultDate,
          impact_level: "unknown",
          error: msg,
          human_review_required: true,
        };
        allFindings.push({
          source: "compliance_impact",
          ruleId: "dos-api-impact-failed",
          category: "regulatory_impact",
          severity: "medium",
          line: 1,
          excerpt: "POST /v1/law/compliance/impact failed",
          title: {
            en: "Live DOS Legal API regulatory impact lookup failed (audit findings preserved)",
            vi: "Lỗi tra cứu tác động quy phạm trực tuyến từ DOS Legal API (kết quả kiểm tra vẫn được giữ nguyên)",
          },
          riskSummary: { en: msg, vi: msg },
          remediation: {
            en: "Retry POST /v1/law/compliance/impact with valid DOS_API_KEY.",
            vi: "Thử lại POST /v1/law/compliance/impact với DOS_API_KEY hợp lệ.",
          },
          statutoryRefs: [impactStatuteRef],
        });
      }
    }
  }

  const partitionedCits = partitionOperativeAndVbhn(citationVerifications);

  return {
    kind: "settlement_batch",
    tool: TOOL_NAME,
    version: PACKAGE_VERSION,
    mode: offline ? "offline" : "live",
    asOfDate: batchDefaultDate,
    decision: deriveFailClosedDecision(allFindings),
    batch: {
      batchId: parsedBatch.batch_id || "SETTLEMENT-BATCH",
      platform: parsedBatch.platform,
      sourceFormat: parsedBatch.source_format,
      relPath,
      byteSize,
      orderCount: orderResults.length,
      decisionCounts,
    },
    totals: {
      total_gross_revenue_vnd: totalGrossRevenueVnd,
      total_expected_vat_vnd: totalExpectedVatVnd,
      total_expected_pit_vnd: totalExpectedPitVnd,
      total_expected_withheld_vnd: totalExpectedVatVnd + totalExpectedPitVnd,
      total_actual_vat_withheld_vnd: totalWithheldVatVnd,
      total_actual_pit_withheld_vnd: totalWithheldPitVnd,
      total_actual_withheld_vnd: totalWithheldVatVnd + totalWithheldPitVnd,
      total_shortfall_vnd: totalShortfallVnd,
    },
    timeline: resolveEcommerceTaxTimeline(batchDefaultDate),
    summary: summarizeFindings(allFindings),
    orders: orderResults,
    citations: {
      totalCitations: citationVerifications.length,
      operativeCount: partitionedCits.operative.length,
      vbhnCount: partitionedCits.consolidatedVbhn.length,
      expiredOrSupersededCount: partitionedCits.operative.filter((c) => c.superseded).length,
      operative: partitionedCits.operative,
      consolidatedVbhn: partitionedCits.consolidatedVbhn,
    },
    complianceImpact,
    allFindings,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

// ---------------------------------------------------------------------------
// 2. E-Commerce Platform & Seller Policy Document Auditor (`.md` / `.txt`)
// ---------------------------------------------------------------------------

function buildPolicyParagraphs(lines) {
  const paragraphs = [];
  let current = null;
  let currentHeading = null;
  let currentLeadIn = null;
  const flushCurrent = () => {
    if (!current) return;
    paragraphs.push(current);
    if (!current.isListItem && current.text.endsWith(":")) {
      currentLeadIn = current.text;
    } else if (!current.isListItem) {
      currentLeadIn = null;
    }
    current = null;
  };
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim().replace(/\s+/g, " ");
    if (!trimmed) {
      flushCurrent();
      continue;
    }
    if (/^#{1,6}\s/.test(trimmed)) {
      flushCurrent();
      currentHeading = trimmed;
      currentLeadIn = null;
      paragraphs.push({
        line: i + 1,
        text: trimmed,
        isHeading: true,
        isListItem: false,
        headingContext: null,
        leadInContext: null,
      });
      continue;
    }
    const isListItem = /^(?:[-*+]\s|\d+[.)]\s)/.test(trimmed);
    const startsNewBlock = isListItem || /^>/.test(trimmed);
    if (!current || startsNewBlock) {
      flushCurrent();
      current = {
        line: i + 1,
        text: trimmed,
        isHeading: false,
        isListItem,
        headingContext: currentHeading,
        leadInContext: isListItem ? currentLeadIn : null,
      };
    } else {
      current.text = `${current.text} ${trimmed}`;
    }
  }
  flushCurrent();
  return paragraphs;
}

function auditPolicyClauses(text, asOfDate) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  const paragraphs = buildPolicyParagraphs(lines);
  const normalizedFull = normalizeCitationText(text).toLowerCase();
  const timeline = resolveEcommerceTaxTimeline(asOfDate);

  // Rule 1: Payment-enabled platform disclaiming VAT/PIT withholding on/after 2025-07-01
  // (Decree 117/2025/NĐ-CP through 2026-06-30; Decree 252/2026/NĐ-CP & Law 108/2025/QH15 from 2026-07-01).
  // Evaluate per clause across joined paragraphs so hard-wrapped Markdown is caught while lawful exclusions stay clean.
  if (timeline.platform_withholding_active) {
    const noWithholdEnRe =
      /(?:(?:(?:does|do|will|shall)\s+not|(?:doesn|don|won|can)['’]t|\bcannot\b|\bnever\b|\bno\s+longer\b)\s+(?:(?:currently|presently|automatically)\s+)?(?:(?:collect|declare|remit)\s+(?:or|and)\s+)?(?:withholds?|deducts?)\b|(?:the\s+)?(?:platform|marketplace|operator|shopee|lazada|tiktok\s+shop|tiki|sendo)\s+(?:(?:(?:does|do|will|shall)\s+not|(?:doesn|don|won|can)['’]t|\bcannot\b|\bnever\b|\bno\s+longer\b)\s+(?:(?:currently|presently|automatically)\s+)?(?:collects?|declares?|remits?)\b|(?:is|are|will|shall)\s+not\s+(?:be\s+)?(?:responsible|liable|obligated|required)\s+(?:for|to)\s+(?:(?:vat\/pit|vat|pit|tax(?:es)?)\s+)?(?:collect(?:ing)?|declar(?:ing|e)|remit(?:ting)?)\b)|(?:is|are|will\s+be|shall\s+be)\s+not\s+(?:being\s+)?(?:withheld|deducted)\b|(?:isn|aren)['’]t\s+(?:being\s+)?(?:withheld|deducted)\b|(?:won|can)['’]t\s+be\s+(?:being\s+)?(?:withheld|deducted)\b|\bcannot\s+be\s+(?:being\s+)?(?:withheld|deducted)\b|\bnot\s+be\s+(?:withheld|deducted)\b|\bnot\s+(?:be\s+)?(?:responsible|liable|obligated|required)\s+(?:for|to)\s+(?:(?:vat\/pit|vat|pit|tax(?:es)?)\s+)?(?:(?:collect(?:ing)?|declar(?:ing|e)|remit(?:ting)?)\s+(?:or|and)\s+)?(?:withhold(?:ing)?|deduct(?:ing)?)\b|\bno\s+(?:vat\/pit|tax(?:es)?)\s+withholding\b)/iu;
    const noWithholdViVerbRe =
      /không\s+(?:còn\s+)?(?:(?:được|bị|phải|thực\s+hiện|tiến\s+hành|chịu\s+trách\s+nhiệm|có\s+trách\s+nhiệm|có\s+nghĩa\s+vụ)\s+){0,3}(?:(?:về|trong|đối\s+với)\s+)?(?:việc\s+)?(?:(?:kê\s+khai\s*(?:,|và|hay|hoặc)\s*)?khấu\s+trừ(?:\s*(?:,|và|hay|hoặc)\s*(?:kê\s+khai|nộp\s+thay|nộp)){0,3}|(?:kê\s+khai\s*(?:,|và|hay|hoặc)\s*)?nộp\s+thay|kê\s+khai\s+thay)/iu;
    const taxNounRe =
      /(?:thuế|\bgtgt\b|\btncn\b|\bvat\b|\bpit\b|\btax(?:es)?\b|117\/2025|decree\s+117|nghị\s+định\s+117|252\/2026|decree\s+252|nghị\s+định\s+252)/iu;
    const anaphoricOrSubjectlessRefusalRe =
      /(?:^\s*(?:(?:will|shall)\s+not\s+be|(?:is|are)\s+not|(?:isn|aren)['’]t|(?:won|can)['’]t\s+be|cannot\s+be|không\s+(?:còn\s+)?(?:được|bị))\s+(?:being\s+)?(?:withheld|deducted|khấu\s+trừ)|(?:withholds?|deducts?|collects?|declares?|remits?|khấu\s+trừ|nộp\s+thay)\s+(?:it|them|these|those|chúng)(?![\p{L}\p{N}]))/iu;
    const inputVatContextRe =
      /(?:\binput\s+vat\b|thuế\s+gtgt\s+đầu\s+vào|(?<!\p{L})đầu\s+vào(?!\p{L})|\bcash\s+invoices?\b|thanh\s+toán\s+tiền\s+mặt)/iu;
    const platformWithholdingActorRe =
      /(?:\b(?:platform|marketplace|sellers?)\b|(?<!\p{L})(?:sàn|người\s+bán|hộ\s+kinh\s+doanh|cá\s+nhân)(?!\p{L})|117\/2025|252\/2026)/iu;
    const nonPaymentPlatformRe =
      /(?:non[- ]payment|without\s+(?:integrated\s+)?payment|không\s+có\s+chức\s+năng\s+thanh\s+toán)/i;
    const corporateSellerTargetRe =
      /(?:(?:for|to|of|from)\s+(?:corporate|enterprise)(?:\s+(?:sellers?|merchants?|entities)\b|(?!\s+(?:buyers?|customers?|clients?|purchasers?|users?|consumers?)\b)\b)|\b(?:corporate|enterprise)\s+(?:sellers?|merchants?|entities)\b|(?:đối\s+với|cho)\s+(?:người\s+bán\s+là\s+)?(?:doanh\s+nghiệp|tổ\s+chức)(?!\s*(?:mua\s+hàng|là\s+người\s+mua|khách\s+hàng))(?![\p{L}\p{N}])|(?:doanh\s+nghiệp|tổ\s+chức)\s+(?:tự\s+kê\s+khai|xuất\s+hóa\s+đơn|không\s+(?:bị|thuộc\s+diện)\s+khấu\s+trừ))/iu;
    const platformOperatorCorpRe =
      /(?:(?:doanh\s+nghiệp|tổ\s+chức)\s+(?:vận\s+hành|quản\s+lý)\s+sàn|\b(?:platform|marketplace)\s+operator\s+(?:enterprise|company)\b)/iu;
    const lowRateRefusalCarveoutRe =
      /(?:(?:(?:does|do|will|shall|must)\s+not|\bcannot\b|\bnever\b)\s+(?:withhold|deduct)(?:\s+(?:vat\/pit|vat|pit|tax(?:es)?))?\s+at\s+(?:the\s+)?(?:lowest|minimum|goods|transport|1%|0\.5%|3%|1\.5%)|không\s+(?:được\s+)?khấu\s+trừ(?:\s+(?:thuế|gtgt|tncn))?\s+(?:theo|ở|tại|bằng)\s+(?:(?:mức|tỷ\s+lệ)[^,;]{0,24}(?:thấp\s+nhất|hàng\s+hóa)|(?:1|0[.,]5|3|1[.,]5)\s*%))/iu;
    const cancelledOrderCarveoutRe =
      /(?:(?:on|for|to)\s+(?:any\s+)?(?:cancelled|canceled|voided|returned|refunded)\s+(?:or\s+(?:cancelled|canceled|voided|returned|refunded)\s+)?orders?\b|\b(?:cancelled|canceled|voided|returned|refunded)\s+orders?\b|(?:đối\s+với|cho|trên)\s+(?:các\s+)?đơn\s+hàng\s+(?:bị\s+|đã\s+)?(?:hủy|hoàn\s+trả)|đơn\s+hàng\s+(?:bị\s+|đã\s+)?(?:hủy|hoàn\s+trả))/iu;
    const completedOrderRefusalRe =
      /(?:\b(?:completed|settled|successful|all)\s+orders?\b|đơn\s+hàng\s+(?:thành\s+công|hoàn\s+tất|đã\s+thanh\s+toán)|tất\s+cả\s+(?:các\s+)?đơn\s+hàng)/iu;
    const mentionsHkdOrIndividualRe =
      /(?:household|individual|hộ\s+kinh\s+doanh|hkd|cá\s+nhân)/i;
    const universalSellerRe =
      /(?:\b(?:any|all|every)\s+sellers?\b|(?:(?<!\p{L})(?:mọi|tất\s+cả(?:\s+các)?)\s+người\s+bán(?!\p{L})))/iu;
    const hasScopeMarker = (s) =>
      Boolean(s) &&
      (corporateSellerTargetRe.test(s) ||
        mentionsHkdOrIndividualRe.test(s) ||
        universalSellerRe.test(s) ||
        nonPaymentPlatformRe.test(s));
    let noWithholdHit = null;
    for (const para of paragraphs) {
      if (noWithholdHit) break;
      const sentences = normalizeCitationText(para.text).split(/(?:;|\.(?!\d))+/);
      for (const sentence of sentences) {
        if (noWithholdHit) break;
        const majorClauses = sentence.split(
          /\b(?:but|while|whereas)\b|(?:(?<!\p{L})(?:nhưng|(?<!không\s)còn|trong\s+khi)(?!\p{L}))/iu
        );
        let prevInSentence = "";
        for (const major of majorClauses) {
          const subClauses = major.split(
            /(?:^|\s)(?:and|và)\s(?=(?:does|do|will|shall|is|are|isn['’]t|aren['’]t|cannot|can['’]t|doesn['’]t|don['’]t|won['’]t|không))/iu
          );
          for (let s = 0; s < subClauses.length; s += 1) {
            const clause = subClauses[s];
            const prev = s > 0 ? subClauses[s - 1] : prevInSentence;
            let scopeContext = clause;
            if (!hasScopeMarker(clause)) {
              if (hasScopeMarker(prev)) {
                scopeContext = `${prev} ${clause}`;
              } else if (hasScopeMarker(para.leadInContext)) {
                scopeContext = `${para.leadInContext} ${clause}`;
              } else if (hasScopeMarker(para.headingContext)) {
                scopeContext = `${para.headingContext} ${clause}`;
              }
            }
            const matchesVerb = noWithholdEnRe.test(clause) || noWithholdViVerbRe.test(clause);
            const hasTaxNoun =
              taxNounRe.test(clause) ||
              (Boolean(prev) &&
                taxNounRe.test(prev) &&
                anaphoricOrSubjectlessRefusalRe.test(clause));
            prevInSentence = clause;
            if (!matchesVerb || !hasTaxNoun) continue;
            if (lowRateRefusalCarveoutRe.test(clause)) continue;
            if (inputVatContextRe.test(clause) && !platformWithholdingActorRe.test(clause)) {
              continue;
            }
            if (
              cancelledOrderCarveoutRe.test(clause) &&
              !completedOrderRefusalRe.test(clause) &&
              !universalSellerRe.test(clause)
            ) {
              continue;
            }
            if (nonPaymentPlatformRe.test(scopeContext)) continue;
            if (
              corporateSellerTargetRe.test(scopeContext) &&
              !platformOperatorCorpRe.test(scopeContext) &&
              !mentionsHkdOrIndividualRe.test(scopeContext) &&
              !universalSellerRe.test(scopeContext)
            ) {
              continue;
            }
            noWithholdHit = { line: para.line, excerpt: para.text.slice(0, 240) };
            break;
          }
          if (noWithholdHit) break;
        }
      }
    }
    if (noWithholdHit) {
      const is252 = timeline.decree_252_2026_active;
      findings.push({
        source: "policy_clause",
        ruleId: "policy-decree-117-withholding-omitted",
        category: is252 ? "decree_252_withholding" : "decree_117_withholding",
        severity: "critical",
        line: noWithholdHit.line,
        excerpt: noWithholdHit.excerpt,
        title: {
          en: is252
            ? "Policy disclaims platform VAT/PIT withholding under Decree 252/2026/NĐ-CP & Law 108/2025/QH15 (effective 2026-07-01)"
            : "Policy disclaims platform VAT/PIT withholding after Decree 117/2025/NĐ-CP cutover (2025-07-01)",
          vi: is252
            ? "Quy chế từ chối khấu trừ thuế GTGT/TNCN của sàn theo Nghị định 252/2026/NĐ-CP & Luật 108/2025/QH15 (hiệu lực 01/07/2026)"
            : "Quy chế từ chối khấu trừ thuế GTGT/TNCN của sàn sau mốc hiệu lực Nghị định 117/2025/NĐ-CP (01/07/2025)",
        },
        riskSummary: {
          en: is252
            ? "Effective 2026-07-01, Decree 252/2026/NĐ-CP (Ch. III, Arts. 43-46, guiding Law 108/2025/QH15) requires payment-enabled e-commerce platforms to withhold, declare, and remit VAT & PIT for household and individual sellers upon transaction confirmation and payment acceptance."
            : "Effective 2025-07-01, payment-enabled e-commerce platforms must withhold, declare, and remit VAT & PIT for household and individual sellers under Decree 117/2025/NĐ-CP.",
          vi: is252
            ? "Từ 01/07/2026, Nghị định 252/2026/NĐ-CP (Chương III, Điều 43-46, hướng dẫn Luật 108/2025/QH15) bắt buộc sàn TMĐT có chức năng thanh toán khấu trừ, kê khai và nộp thay thuế GTGT/TNCN cho hộ, cá nhân kinh doanh khi giao dịch xác nhận thành công và chấp nhận thanh toán."
            : "Từ 01/07/2025, sàn TMĐT có chức năng thanh toán bắt buộc khấu trừ, kê khai và nộp thay thuế GTGT/TNCN cho hộ, cá nhân kinh doanh theo Nghị định 117/2025/NĐ-CP.",
        },
        remediation: {
          en: is252
            ? "Update seller terms to cite Law 108/2025/QH15 & Decree 252/2026/NĐ-CP (Arts. 43-46) withholding rates (Goods 1%/0.5%-1%, Services 5%/2%-5%, Transport/Attached 3%/1.5%-2%), Art. 44(2)(b) highest-rate fallback for undetermined categories, and corporate seller exclusion."
            : "Update seller terms to reflect Decree 117/2025/NĐ-CP Art. 5 withholding rates (Goods 1%/0.5%-1%, Services 5%/2%-5%, Transport/Attached 3%/1.5%-2%) and corporate seller exclusion.",
          vi: is252
            ? "Cập nhật quy chế sàn theo Luật 108/2025/QH15 & Nghị định 252/2026/NĐ-CP (Điều 43-46), mức dự phòng cao nhất theo Điều 44(2)(b) và quy định loại trừ doanh nghiệp."
            : "Cập nhật quy chế sàn theo mức khấu trừ tại Điều 5 Nghị định 117/2025/NĐ-CP và quy định loại trừ doanh nghiệp.",
        },
        statutoryRefs: is252 ? ["252/2026/NĐ-CP", "108/2025/QH15"] : ["117/2025/NĐ-CP"],
      });
    }
  }

  // Rule 1b: Decree 252/2026/NĐ-CP Art. 44(2)(b) highest-rate fallback for undetermined goods vs. services (from 2026-07-01)
  if (timeline.decree_252_2026_active) {
    const undeterminedRe =
      /(?:(?:cannot|can['’]t|could\s+not)\s+(?:determine|classify)|(?:cannot|can['’]t|could\s+not)\s+be\s+(?:determined|classified)|unable\s+to\s+(?:determine|classify)|unclassified|undetermined|indeterminate|mixed\s+(?:goods\s+(?:and|or)\s+services|supply)|không\s+thể\s+(?:xác\s+định|phân\s+loại)|không\s+xác\s+định\s+được|chưa\s+phân\s+loại|không\s+phân\s+(?:tách|loại)\s+được)/iu;
    const lowOrGoodsRateRe =
      /(?:\blowest\s+(?:applicable\s+)?(?:tax\s+|withholding\s+)?rates?\b|\bminimum\s+rates?\b|\bdefault(?:s|ing)?\s+to\s+(?:the\s+)?(?:1%|0\.5%|3%|1\.5%|goods\s+rate|transport\s+rate|zero|0%)|\bgoods\s+(?:tax\s+|withholding\s+)?rates?\b|\b(?:0%|zero|no)\s+withholding\b|exempt(?:ed)?\s+from\s+withholding|mức\s+(?:thuế\s+suất\s+|khấu\s+trừ\s+)?thấp\s+nhất|tỷ\s+lệ\s*%?\s*thấp\s+nhất|mức\s+hàng\s+hóa|không\s+khấu\s+trừ(?!\s+(?:thuế\s+)?(?:theo|ở|tại|bằng)\s+(?:(?:mức|tỷ\s+lệ)[^,;]{0,24}(?:thấp\s+nhất|hàng\s+hóa)|(?:1|0[.,]5|3|1[.,]5)\s*%)))/giu;
    const nonResTokenRe =
      /(?<![\p{L}\p{N}])non[-_ ]?residents?(?![\p{L}\p{N}])|(?<!\p{L})không\s+cư\s+trú(?!\p{L})/iu;
    const nonResTokenGlobalRe =
      /(?<![\p{L}\p{N}])non[-_ ]?residents?(?![\p{L}\p{N}])|(?<!\p{L})không\s+cư\s+trú(?!\p{L})/giu;
    const residentTokenRe =
      /(?<![\p{L}\p{N}])residents?(?![\p{L}\p{N}])|(?<!\p{L})cư\s+trú(?!\p{L})/iu;
    const bridgedRateSuffix =
      "(?:\\s+(?:(?:goods|lowest|minimum|transport)\\s+(?:(?:tax|withholding)\\s+)?rates?|mức\\s+(?:(?:thuế|khấu\\s+trừ)\\s+)?(?:hàng\\s+hóa|vận\\s+tải|thấp\\s+nhất)))?(?:\\s*\\()?(?:\\s*(?:(?<![\\d.,])\\d{1,3}(?:[.,]\\d{1,4})?\\s{0,4}%\\s{0,4}(?:(?:tax|thuế)\\s{1,4})?(?:(?:residents?|non[-_ ]?residents?|cư\\s{1,4}trú|không\\s{1,4}cư\\s{1,4}trú)\\s{1,4})?(?:vat|gtgt|pit|tncn)|(?:vat|gtgt|pit|tncn)(?:\\s{1,4}(?:residents?|non[-_ ]?residents?|cư\\s{1,4}trú|không\\s{1,4}cư\\s{1,4}trú))?(?:\\s{0,4}:\\s{0,4}|\\s{1,4})(?<![\\d.,])\\d{1,3}(?:[.,]\\d{1,4})?\\s{0,4}%)\\s{0,4}(?:\\+|&|\\/|\\band\\b|và|,))?";
    const prohibitedLowPrefixRe = new RegExp(
      `(?:\\b(?:must\\s+not|shall\\s+not|may\\s+not|do(?:es)?\\s+not|will\\s+not|cannot|can['’]t|won['’]t|never|not|prohibit(?:s|ed)?|not\\s+allowed\\s+to)\\b|\\binstead\\s+of\\b|\\brather\\s+than\\b|(?<!\\p{L})(?:không\\s+(?:được|áp\\s+dụng|khấu\\s+trừ|dùng|cho\\s+phép|phải|theo)|cấm(?:\\s+áp\\s+dụng)?|thay\\s+vì|chứ\\s+không)(?!\\p{L}))(?:\\s+(?:default(?:ing)?\\s+to|apply(?:ing)?|us(?:e|ing)|be\\s+withheld\\s+at|be|being|applying|at|the|thuế|theo|mức|được)){0,5}${bridgedRateSuffix}\\s*$`,
      "iu"
    );
    const highestRateMarkerRe =
      /(?:\bhighest\s+(?:applicable\s+)?(?:(?:%|percent(?:age)?|tax|withholding|vat|pit|vat\s*(?:&|\/|and)\s*pit)\s+){0,3}rates?\b|(?:tỷ\s+lệ|mức)(?:\s+(?:%|thuế|thuế\s+suất|khấu\s+trừ|gtgt|tncn|gtgt\s*(?:&|\/|và)\s*tncn)){0,3}\s+cao\s+nhất)/giu;
    const negatedHighestPrefixRe = new RegExp(
      `(?:\\b(?:not|never|without|no|don['’]t|doesn['’]t|won['’]t|can['’]t|cannot|do\\s+not|does\\s+not|will\\s+not|shall\\s+not|must\\s+not|has\\s+not|have\\s+not)\\b|\\binstead\\s+of\\b|\\brather\\s+than\\b|(?<!\\p{L})(?:không|chưa|thay\\s+vì|chứ\\s+không)(?!\\p{L}))(?:\\s+(?:the|a|an|be|being|to|at|by|for|on|in|of|apply|applies|applied|applying|use|uses|used|using|withhold|withholds|withheld|withholding|deduct|deducts|deducted|deducting|default|defaulting|charge|charging|áp\\s+dụng|khấu\\s+trừ|dùng|sử\\s+dụng|theo|bằng|ở|tại|mức|phải|cần|được|thu)){0,6}${bridgedRateSuffix}\\s*$`,
      "iu"
    );
    const sharedPitSuffixRe =
      /((?<![\d.,])\d{1,3}(?:[.,]\d{1,4})?\s{0,8}%)\s{0,8}\(?(residents?|non[-_ ]?residents?|cư\s{1,4}trú|không\s{1,4}cư\s{1,4}trú)\)?\s{0,8}(?:\/|;|,|\band\b|\bor\b|và|hoặc)\s{0,8}((?<![\d.,])\d{1,3}(?:[.,]\d{1,4})?\s{0,8}%)\s{0,8}\(?(residents?|non[-_ ]?residents?|cư\s{1,4}trú|không\s{1,4}cư\s{1,4}trú)\)?\s{0,8}(pit|tncn)(?![\p{L}\p{N}])/giu;
    const sharedPitPrefixRe =
      /(?<![\p{L}\p{N}])(pit|tncn)(?:\s{0,4}:\s{0,4}|\s{1,8})((?<![\d.,])\d{1,3}(?:[.,]\d{1,4})?\s{0,8}%)\s{0,8}\(?(residents?|non[-_ ]?residents?|cư\s{1,4}trú|không\s{1,4}cư\s{1,4}trú)\)?\s{0,8}(?:\/|;|,|\band\b|\bor\b|và|hoặc)\s{0,8}((?<![\d.,])\d{1,3}(?:[.,]\d{1,4})?\s{0,8}%)\s{0,8}\(?(residents?|non[-_ ]?residents?|cư\s{1,4}trú|không\s{1,4}cư\s{1,4}trú)\)?/giu;
    const taxRateTokenRe =
      /(?:(?<![\d.,])(\d{1,3}(?:[.,]\d{1,4})?)\s{0,8}%\s{0,8}(?:(?:tax|thuế)\s{1,4})?(?:(?:residents?|non[-_ ]?residents?|cư\s{1,4}trú|không\s{1,4}cư\s{1,4}trú)\s{1,4})?(vat|gtgt|pit|tncn)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])(vat|gtgt|pit|tncn)(?:\s{1,4}(?:residents?|non[-_ ]?residents?|cư\s{1,4}trú|không\s{1,4}cư\s{1,4}trú))?(?:\s{0,4}:\s{0,4}|\s{1,8})(?<![\d.,])(\d{1,3}(?:[.,]\d{1,4})?)\s{0,8}%)/giu;
    const separateParenNonResRateGlobalRe =
      /\(\s{0,8}(?<![\d.,])(\d{1,3}(?:[.,]\d{1,4})?)\s{0,8}%[^)\n]{0,48}(?:non[-_ ]?residents?|không\s+cư\s+trú)/giu;
    const boundBeforeCutRe =
      /^.*(?:[%\/(),;+|\n]|\b(?:and|or)\b|(?<!\p{L})(?:và|hoặc)(?!\p{L}))/iu;
    const boundAfterCutRe =
      /(?:[%\/(),;+|\n]|\b(?:and|or)\b|(?<!\p{L})(?:và|hoặc)(?!\p{L})).*$/iu;

    const extractUnnegatedTaxRates = (str, negPrefixRe) => {
      const normalized = normalizeCitationText(str || "")
        .replace(sharedPitSuffixRe, "$1 $2 $5 / $3 $4 $5")
        .replace(sharedPitPrefixRe, "$2 $3 $1 / $4 $5 $1");
      const vatRates = [];
      const pitTokens = [];
      let hasLowNumericRate = false;
      taxRateTokenRe.lastIndex = 0;
      let m;
      while ((m = taxRateTokenRe.exec(normalized)) !== null) {
        const prefix = normalized.slice(Math.max(0, m.index - 64), m.index);
        if (negPrefixRe.test(prefix)) continue;
        const rawPct = m[1] || m[4];
        const rawTax = (m[2] || m[3] || "").toLowerCase();
        const pct = Number(rawPct.replace(",", "."));
        if (!Number.isFinite(pct)) continue;
        if (rawTax === "vat" || rawTax === "gtgt") {
          vatRates.push(pct);
          if (pct < 5) hasLowNumericRate = true;
        } else {
          // Resolve residency in strict priority: (1) inside token, (2) immediate trailing / parenthesized qualifier,
          // (3) preceding text — cutting both windows at delimiters and conjunctions (and/or/và/hoặc).
          const beforeBound = normalized
            .slice(Math.max(0, m.index - 32), m.index)
            .replace(boundBeforeCutRe, "");
          const afterRaw = normalized.slice(
            m.index + m[0].length,
            Math.min(normalized.length, m.index + m[0].length + 40)
          );
          const afterBound = afterRaw.replace(boundAfterCutRe, "");
          const parenQualMatch = /^\s*\(([^()%\n]{1,32})\)/u.exec(afterRaw);
          const parenQual = parenQualMatch ? parenQualMatch[1] : "";
          const afterScope = `${afterBound} ${parenQual}`;

          let tokenResidency = null;
          if (nonResTokenRe.test(m[0])) {
            tokenResidency = "non_resident";
          } else if (residentTokenRe.test(m[0].replace(nonResTokenGlobalRe, " "))) {
            tokenResidency = "resident";
          } else if (nonResTokenRe.test(afterScope)) {
            tokenResidency = "non_resident";
          } else if (residentTokenRe.test(afterScope.replace(nonResTokenGlobalRe, " "))) {
            tokenResidency = "resident";
          } else if (nonResTokenRe.test(beforeBound)) {
            tokenResidency = "non_resident";
          } else if (residentTokenRe.test(beforeBound.replace(nonResTokenGlobalRe, " "))) {
            tokenResidency = "resident";
          }
          pitTokens.push({
            pct,
            tokenIsNonRes: tokenResidency === "non_resident",
            tokenIsRes: tokenResidency === "resident",
          });
        }
      }
      let hasSeparateParenNonRes = false;
      separateParenNonResRateGlobalRe.lastIndex = 0;
      let pm;
      while ((pm = separateParenNonResRateGlobalRe.exec(normalized)) !== null) {
        const parenPrefix = normalized.slice(Math.max(0, pm.index - 64), pm.index);
        if (negPrefixRe.test(parenPrefix)) continue;
        hasSeparateParenNonRes = true;
        const parenPct = Number(pm[1].replace(",", "."));
        if (Number.isFinite(parenPct) && parenPct < 5) {
          hasLowNumericRate = true;
        }
      }
      const segHasNonRes = nonResTokenRe.test(normalized);
      const segWithoutNonRes = normalized.replace(nonResTokenGlobalRe, (match) =>
        " ".repeat(match.length)
      );
      const segHasRes = residentTokenRe.test(segWithoutNonRes);
      const inheritNonRes =
        segHasNonRes &&
        !segHasRes &&
        !pitTokens.some((t) => t.tokenIsNonRes) &&
        !hasSeparateParenNonRes;
      const pitRates = [];
      for (const tok of pitTokens) {
        pitRates.push(tok.pct);
        const isNonRes = tok.tokenIsNonRes || (!tok.tokenIsRes && inheritNonRes);
        if (tok.pct < (isNonRes ? 5 : 2)) hasLowNumericRate = true;
      }
      const hasHighestNumericPair =
        vatRates.some((r) => r >= 5) && pitRates.some((r) => r >= 2);
      return { vatRates, pitRates, hasLowNumericRate, hasHighestNumericPair };
    };

    const hasUnnegatedMatch = (str, globalRe, negPrefixRe) => {
      const normalized = normalizeCitationText(str || "");
      globalRe.lastIndex = 0;
      let m;
      while ((m = globalRe.exec(normalized)) !== null) {
        const prefix = normalized.slice(Math.max(0, m.index - 64), m.index);
        if (!negPrefixRe.test(prefix)) {
          return true;
        }
      }
      return false;
    };
    const hasPositiveHighestRate = (str) =>
      hasUnnegatedMatch(str, highestRateMarkerRe, negatedHighestPrefixRe);
    const hasPositiveLowOrGoodsRate = (str) =>
      hasUnnegatedMatch(str, lowOrGoodsRateRe, prohibitedLowPrefixRe);

    const anyCategoryKeywordRe =
      /(?:goods|services|transport|unclassified|undetermined|indeterminate|mixed|(?:cannot|can['’]t|could\s+not)\s+(?:determine|classify)|(?:cannot|can['’]t|could\s+not)\s+be\s+(?:determined|classified)|unable\s+to\s+(?:determine|classify)|hàng\s+hóa|dịch\s+vụ|vận\s+tải|chưa\s+phân\s+loại|không\s+thể\s+(?:xác\s+định|phân\s+loại)|không\s+xác\s+định|không\s+phân\s+(?:tách|loại))(?![\p{L}\p{N}])/iu;
    const categorySplitRe =
      /(?:,\s*(?:(?:and|or|while|whereas|for|và|hoặc|còn|đối\s+với|với)\s+)?|\s+(?:and|or|while|whereas|và|hoặc|còn)\s+)(?=(?:(?:any|all|các)\s+)?(?:(?:giao\s+dịch|đơn\s+hàng|transactions?|orders?)\s+)?(?:goods|services|transport|unclassified|undetermined|indeterminate|mixed|(?:cannot|can['’]t|could\s+not)\s+(?:determine|classify)|(?:cannot|can['’]t|could\s+not)\s+be\s+(?:determined|classified)|unable\s+to\s+(?:determine|classify)|hàng\s+hóa|dịch\s+vụ|vận\s+tải|chưa\s+phân\s+loại|không\s+thể\s+(?:xác\s+định|phân\s+loại)|không\s+xác\s+định|không\s+phân\s+(?:tách|loại))(?![\p{L}\p{N}]))/iu;
    const rateFirstSplitRe =
      /(?:(?:,\s+|(?<!\d),)(?:(?:and|or|while|whereas|và|hoặc|còn)\s+)?|\s+(?:while|whereas|còn)\s+)(?=(?:(?:tax|thuế)\s+)?(?:(?:vat|gtgt|pit|tncn)\s*(?::\s*|\s+))?\d+(?:[.,]\d+)?\s*%)/iu;
    const ratePctRe = /(?<![\d.,])\d{1,3}(?:[.,]\d{1,4})?\s{0,8}%/;
    const extractUndeterminedSegments = (clause) => {
      // Detect rate-first schedule items ("1% VAT + 0.5% PIT for goods and unclassified, 5% VAT + 2% PIT for services")
      // so each rate binds to the categories following it up to the next rate group.
      const firstRateMatch = ratePctRe.exec(clause);
      const firstCatMatch = anyCategoryKeywordRe.exec(clause);
      if (firstRateMatch && firstCatMatch && firstRateMatch.index < firstCatMatch.index) {
        const rateParts = clause.split(rateFirstSplitRe);
        const hits = rateParts.filter((part) => undeterminedRe.test(part));
        return hits.length > 0 ? hits : [clause];
      }

      // Category-first schedule items: split ONLY when the preceding part already carries its own % rate
      // (so "goods, services, or transport, it defaults to 1%" stays intact as one segment).
      const rawParts = clause.split(categorySplitRe);
      const merged = [];
      for (const part of rawParts) {
        if (merged.length > 0 && !ratePctRe.test(merged[merged.length - 1])) {
          merged[merged.length - 1] = `${merged[merged.length - 1]}, ${part}`;
        } else {
          merged.push(part);
        }
      }
      const hits = merged.filter((part) => undeterminedRe.test(part));
      return hits.length > 0 ? hits : [clause];
    };

    const extractMarkdownTableRateRows = (docLines) => {
      const rows = [];
      const tableLineSet = new Set();
      const splitCells = (rawLine) => {
        const trimmed = String(rawLine || "").trim();
        if (!trimmed.includes("|")) return null;
        const stripped = trimmed.replace(/^\|/, "").replace(/\|$/, "");
        const cells = stripped.split("|").map((c) => c.trim());
        return cells.length >= 2 ? cells : null;
      };
      const isSeparatorRow = (cells) =>
        Array.isArray(cells) &&
        cells.length >= 2 &&
        cells.every((c) => /^:?-{2,}:?$/.test(c));
      const classifyHeader = (cell) => {
        const norm = normalizeCitationText(cell).toLowerCase();
        const vatMatch = /\bvat\b|gtgt|giá\s+trị\s+gia\s+tăng/iu.exec(norm);
        const pitMatch = /\bpit\b|tncn|thu\s+nhập\s+cá\s+nhân/iu.exec(norm);
        if (vatMatch && pitMatch) {
          return vatMatch.index < pitMatch.index ? "vat_pit" : "pit_vat";
        }
        if (vatMatch) return "vat";
        if (pitMatch) {
          const nonResMatch = nonResTokenRe.exec(norm);
          const withoutNonRes = norm.replace(nonResTokenGlobalRe, (match) => " ".repeat(match.length));
          const resMatch = residentTokenRe.exec(withoutNonRes);
          if (nonResMatch && resMatch) {
            return resMatch.index < nonResMatch.index
              ? "pit_res_then_nonres"
              : "pit_nonres_then_res";
          }
          return nonResMatch ? "pit_non_resident" : "pit_resident";
        }
        return null;
      };
      const barePctRe =
        /((?<![\d.,])\d{1,3}(?:[.,]\d{1,4})?\s{0,8}%)(?!\s{0,8}(?:(?:tax|thuế)\s{1,4})?(?:(?:residents?|non[-_ ]?residents?|cư\s{1,4}trú|không\s{1,4}cư\s{1,4}trú)\s{1,4})?(?:vat|gtgt|pit|tncn)(?![\p{L}\p{N}]))/giu;
      const labelCombinedPitCell = (cell, resFirst) => {
        const normCell = normalizeCitationText(cell);
        const cellHasExplicitQual =
          nonResTokenRe.test(normCell) || residentTokenRe.test(normCell);
        if (cellHasExplicitQual) {
          return cell.replace(barePctRe, "$1 PIT");
        }
        const matches = Array.from(cell.matchAll(barePctRe));
        if (matches.length <= 1) {
          // A single flat rate in a combined residency column applies to non-residents too
          return cell.replace(barePctRe, "$1 non-resident PIT");
        }
        let idx = 0;
        return cell.replace(barePctRe, (full) => {
          const isNonResSlot = resFirst ? idx >= 1 : idx === 0;
          idx += 1;
          return isNonResSlot ? `${full} non-resident PIT` : `${full} PIT`;
        });
      };
      const labelCombinedVatPitCell = (cell, vatFirst) => {
        if (/(?:\bvat\b|\bpit\b|gtgt|tncn)/iu.test(normalizeCitationText(cell))) {
          return cell;
        }
        let idx = 0;
        return cell.replace(barePctRe, (full) => {
          let label;
          if (vatFirst) {
            label = idx === 0 ? "VAT" : idx === 1 ? "PIT" : "non-resident PIT";
          } else {
            label = idx === 0 ? "PIT" : "VAT";
          }
          idx += 1;
          return `${full} ${label}`;
        });
      };

      for (let i = 0; i + 1 < docLines.length; i += 1) {
        const headerCells = splitCells(docLines[i]);
        if (!headerCells) continue;
        const sepCells = splitCells(docLines[i + 1]);
        if (!isSeparatorRow(sepCells)) continue;
        const colRoles = headerCells.map(classifyHeader);
        tableLineSet.add(i + 1);
        tableLineSet.add(i + 2);
        let r = i + 2;
        while (r < docLines.length) {
          const cells = splitCells(docLines[r]);
          if (!cells || isSeparatorRow(cells)) break;
          tableLineSet.add(r + 1);
          const labeledParts = [];
          for (let c = 0; c < cells.length; c += 1) {
            const cell = cells[c];
            const role = colRoles[c] || null;
            if (!role) {
              labeledParts.push(cell);
            } else if (role === "vat") {
              labeledParts.push(cell.replace(barePctRe, "$1 VAT"));
            } else if (role === "vat_pit") {
              labeledParts.push(labelCombinedVatPitCell(cell, true));
            } else if (role === "pit_vat") {
              labeledParts.push(labelCombinedVatPitCell(cell, false));
            } else if (role === "pit_non_resident") {
              labeledParts.push(cell.replace(barePctRe, "$1 non-resident PIT"));
            } else if (role === "pit_res_then_nonres") {
              labeledParts.push(labelCombinedPitCell(cell, true));
            } else if (role === "pit_nonres_then_res") {
              labeledParts.push(labelCombinedPitCell(cell, false));
            } else {
              labeledParts.push(cell.replace(barePctRe, "$1 PIT"));
            }
          }
          rows.push({
            line: r + 1,
            raw: docLines[r].trim(),
            labeledText: labeledParts.join(" | "),
          });
          r += 1;
        }
        i = r - 1;
      }
      return { rows, tableLineSet };
    };

    const tableParsed = extractMarkdownTableRateRows(lines);
    let art44ViolationHit = null;
    let hasExplicitNumericUnclassifiedHighest = false;
    const evaluateArt44Segment = (seg, lineNum, excerptText) => {
      const parsedRates = extractUnnegatedTaxRates(seg, negatedHighestPrefixRe);
      const lowNumericViolation = extractUnnegatedTaxRates(seg, prohibitedLowPrefixRe).hasLowNumericRate;
      const posNumericHighest =
        parsedRates.hasHighestNumericPair && !parsedRates.hasLowNumericRate && !lowNumericViolation;
      if (posNumericHighest) {
        hasExplicitNumericUnclassifiedHighest = true;
      }
      const hasLowWordViolation = hasPositiveLowOrGoodsRate(seg);
      if (lowNumericViolation || hasLowWordViolation) {
        art44ViolationHit = { line: lineNum, excerpt: excerptText.slice(0, 240) };
      }
    };

    for (const row of tableParsed.rows) {
      if (art44ViolationHit) break;
      if (!undeterminedRe.test(row.labeledText)) continue;
      evaluateArt44Segment(row.labeledText, row.line, row.raw);
    }

    const rule1bParagraphs =
      tableParsed.tableLineSet.size > 0
        ? buildPolicyParagraphs(
            lines.map((l, idx) => (tableParsed.tableLineSet.has(idx + 1) ? "" : l))
          )
        : paragraphs;
    for (const para of rule1bParagraphs) {
      if (art44ViolationHit) break;
      let textToInspect = para.text;
      if (
        para.isListItem &&
        !anyCategoryKeywordRe.test(para.text) &&
        (ratePctRe.test(para.text) ||
          hasPositiveLowOrGoodsRate(para.text) ||
          hasPositiveHighestRate(para.text))
      ) {
        const inheritedCtx =
          para.leadInContext && undeterminedRe.test(para.leadInContext)
            ? para.leadInContext
            : para.headingContext && undeterminedRe.test(para.headingContext)
              ? para.headingContext
              : null;
        if (inheritedCtx) {
          textToInspect = `${inheritedCtx} ${para.text}`;
        }
      }
      const clauses = splitLegalClauses(textToInspect);
      for (const clause of clauses) {
        if (!undeterminedRe.test(clause)) continue;
        for (const seg of extractUndeterminedSegments(clause)) {
          evaluateArt44Segment(seg, para.line, para.text);
          if (art44ViolationHit) break;
        }
        if (art44ViolationHit) break;
      }
    }

    if (art44ViolationHit) {
      findings.push({
        source: "policy_clause",
        ruleId: "policy-decree-252-art44-2b-unclassified-rate-violation",
        category: "decree_252_withholding",
        severity: "high",
        line: art44ViolationHit.line,
        excerpt: art44ViolationHit.excerpt,
        title: {
          en: "Policy violates Decree 252/2026/NĐ-CP Art. 44(2)(b): undetermined goods/services must withhold at the highest rate",
          vi: "Quy chế vi phạm Điều 44(2)(b) Nghị định 252/2026/NĐ-CP: giao dịch không xác định được hàng hóa/dịch vụ phải khấu trừ ở mức cao nhất",
        },
        riskSummary: {
          en: "Effective 2026-07-01, Decree 252/2026/NĐ-CP Art. 44(2)(b) requires platforms that cannot determine whether a transaction is goods vs. services (or specific service category) to withhold at the highest applicable rate (5% VAT + 2% resident / 5% non-resident PIT) — defaulting to goods/lowest/zero rate is unlawful.",
          vi: "Từ 01/07/2026, điểm b khoản 2 Điều 44 Nghị định 252/2026/NĐ-CP bắt buộc sàn khấu trừ theo tỷ lệ % cao nhất (5% GTGT + 2% TNCN cư trú / 5% không cư trú) khi không xác định được loại hàng hóa/dịch vụ; không được áp dụng mức hàng hóa, mức thấp nhất hoặc miễn khấu trừ.",
        },
        remediation: {
          en: "Update the unclassified/undetermined transaction clause to mandate the highest applicable VAT & PIT rate (5% VAT + 2% resident / 5% non-resident PIT) per Decree 252/2026/NĐ-CP Art. 44(2)(b).",
          vi: "Sửa điều khoản giao dịch chưa xác định loại hàng hóa/dịch vụ sang bắt buộc khấu trừ theo tỷ lệ cao nhất (5% GTGT + 2% cư trú / 5% không cư trú) theo Điều 44(2)(b) Nghị định 252/2026/NĐ-CP.",
        },
        statutoryRefs: ["252/2026/NĐ-CP", "108/2025/QH15"],
      });
    } else {
      const tableRowsText = tableParsed.rows.map((r) => r.labeledText).join("\n");
      const fullRates = extractUnnegatedTaxRates(
        tableRowsText ? `${normalizedFull}\n${tableRowsText}` : normalizedFull,
        negatedHighestPrefixRe
      );
      const definesWithholdingRateSchedule =
        /(?:withhold|khấu\s+trừ)/iu.test(normalizedFull) &&
        ((fullRates.vatRates.some((r) => r > 0 && r < 5) &&
          fullRates.vatRates.some((r) => r >= 5)) ||
          (/(?:goods|hàng\s+hóa)[^\n]{0,40}1%/iu.test(normalizedFull) &&
            /(?:services|dịch\s+vụ)[^\n]{0,40}5%/iu.test(normalizedFull)));
      const hasArt44FallbackMention =
        hasExplicitNumericUnclassifiedHighest ||
        (hasPositiveHighestRate(normalizedFull) &&
          (undeterminedRe.test(normalizedFull) || /44\(2\)\(b\)|điều\s+44/iu.test(normalizedFull)));
      if (definesWithholdingRateSchedule && !hasArt44FallbackMention) {
        findings.push({
          source: "policy_clause",
          ruleId: "policy-decree-252-art44-2b-fallback-omitted",
          category: "decree_252_withholding",
          severity: "medium",
          line: 1,
          excerpt: "Withholding rate schedule omits Decree 252/2026/NĐ-CP Art. 44(2)(b) highest-rate fallback",
          title: {
            en: "Policy withholding schedule omits Decree 252/2026/NĐ-CP Art. 44(2)(b) highest-rate fallback for undetermined transactions",
            vi: "Biểu thuế khấu trừ trong quy chế thiếu cơ chế dự phòng mức cao nhất theo Điều 44(2)(b) Nghị định 252/2026/NĐ-CP",
          },
          riskSummary: {
            en: "Effective 2026-07-01, Decree 252/2026/NĐ-CP Art. 44(2)(b) mandates applying the highest applicable VAT & PIT rate whenever goods vs. services (or specific service category) cannot be determined.",
            vi: "Từ 01/07/2026, Điều 44(2)(b) Nghị định 252/2026/NĐ-CP yêu cầu áp dụng tỷ lệ % cao nhất khi sàn không xác định được hàng hóa hay dịch vụ (hoặc từng loại dịch vụ).",
          },
          remediation: {
            en: "Add an explicit Decree 252/2026/NĐ-CP Art. 44(2)(b) fallback clause requiring 5% VAT + 2% resident / 5% non-resident PIT withholding when supply category cannot be determined.",
            vi: "Bổ sung điều khoản dự phòng theo Điều 44(2)(b) Nghị định 252/2026/NĐ-CP áp dụng mức cao nhất (5% GTGT + 2% cư trú / 5% không cư trú) khi không xác định được nhóm hàng hóa/dịch vụ.",
          },
          statutoryRefs: ["252/2026/NĐ-CP", "108/2025/QH15"],
        });
      }
    }
  }

  // Rule 2: Legacy 20,000,000 VND cashless VAT threshold on/after 2025-07-01 (Law 48/2024/QH15)
  // Match cashless/VAT keyword on either side of 20,000,000 within the clause; guard against 120,000,000 and 20M->5M transition notes.
  if (asOfDate >= LAW_48_2024_EFFECTIVE_DATE) {
    const amount20mRe =
      /(?<![\d.,])(?:20[.,]000[.,]000(?![.,]?\d)|20000000(?![.,]?\d)|20\s*(?:million|triệu)(?!\d))(?:\s*(?:vnd|vnđ|đồng))?/i;
    const cashlessVatKwRe =
      /(?:cashless|bank\s+transfer|non[- ]cash|deduct(?:ible|ion)?|không\s+dùng\s+tiền\s+mặt|chuyển\s+khoản|khấu\s+trừ)/iu;
    const vatInvoiceContextRe =
      /(?:\bvat\b|\bgtgt\b|\binvoices?\b|hóa\s+đơn|\bcashless\b|\bnon[- ]cash\b|không\s+dùng\s+tiền\s+mặt|khấu\s+trừ\s+thuế)/iu;
    const mentionsNew5mRe =
      /(?<![\d.,])(?:5[.,]000[.,]000(?![.,]?\d)|5000000(?![.,]?\d)|5\s*(?:million|triệu)(?!\d))/i;
    const repealed20mRe =
      /(?:no\s+longer|abolished|repealed|replaced|former|superseded|không\s+còn|bãi\s+bỏ|chấm\s+dứt|thay\s+thế|ngưỡng\s+cũ)/iu;
    let legacy20mHit = null;
    for (const para of paragraphs) {
      if (legacy20mHit) break;
      const clauses = normalizeCitationText(para.text).split(/(?:;|\.(?!\d))+/);
      for (const clause of clauses) {
        if (
          !amount20mRe.test(clause) ||
          !cashlessVatKwRe.test(clause) ||
          !vatInvoiceContextRe.test(clause)
        ) {
          continue;
        }
        if (mentionsNew5mRe.test(clause) || repealed20mRe.test(clause)) continue;
        legacy20mHit = { line: para.line, excerpt: para.text.slice(0, 240) };
        break;
      }
    }
    if (legacy20mHit) {
      findings.push({
        source: "policy_clause",
        ruleId: "policy-law-48-2024-legacy-20m-threshold",
        category: "vat_cashless_gate",
        severity: "high",
        line: legacy20mHit.line,
        excerpt: legacy20mHit.excerpt,
        title: {
          en: "Policy cites obsolete 20,000,000 VND cashless VAT threshold after Law 48/2024/QH15 (5,000,000 VND from 2025-07-01)",
          vi: "Quy chế viện dẫn ngưỡng thanh toán không dùng tiền mặt cũ 20.000.000 VNĐ sau khi Luật 48/2024/QH15 giảm xuống 5.000.000 VNĐ từ 01/07/2025",
        },
        riskSummary: {
          en: "Effective 2025-07-01, Law 48/2024/QH15 and Decree 181/2025/NĐ-CP lowered the mandatory cashless input-VAT deduction threshold to 5,000,000 VND.",
          vi: "Từ 01/07/2025, Luật Thuế GTGT 48/2024/QH15 và Nghị định 181/2025/NĐ-CP quy định ngưỡng không dùng tiền mặt là 5.000.000 VNĐ.",
        },
        remediation: {
          en: "Replace the 20,000,000 VND threshold with 5,000,000 VND and cite Law 48/2024/QH15 & Decree 181/2025/NĐ-CP.",
          vi: "Cập nhật ngưỡng từ 20.000.000 VNĐ thành 5.000.000 VNĐ theo Luật 48/2024/QH15 và Nghị định 181/2025/NĐ-CP.",
        },
        statutoryRefs: ["48/2024/QH15", "181/2025/NĐ-CP"],
      });
    }
  }

  // Rule 3: Presumptive lump-sum tax (thuế khoán) claimed unchanged/continuing in either word order on/after 2026-01-01
  if (timeline.hkd_law_108_art_52_active) {
    const presumptiveTermRe = /(?:thuế\s+khoán|presumptive\s+(?:lump[- ]sum\s+)?tax)/iu;
    const continuationRe =
      /(?:\b(?:unchanged|continues?|remain(?:s)?\s+(?:in\s+force|applicable))\b|áp\s+dụng\s+bình\s+thường|tiếp\s+tục\s+(?:áp\s+dụng|nộp)|vẫn\s+(?:còn\s+)?(?:được\s+)?(?:áp\s+dụng|nộp|thực\s+hiện)|không\s+cần\s+hóa\s+đơn)/iu;
    const negatedContinuationRe =
      /(?:\b(?:no\s+longer|(?:does|do|will|shall)\s+not\s+(?:continue|remain|apply)|not\s+continue|discontinues?|abolished|ended|ceases?)\b|không\s+còn|không\s+(?:(?:phải|cần|được)\s+)?tiếp\s+tục|chấm\s+dứt|bãi\s+bỏ)/iu;
    let presumptiveHit = null;
    for (const para of paragraphs) {
      if (presumptiveHit) break;
      const clauses = normalizeCitationText(para.text).split(
        /(?:;|\.(?!\d))+|\b(?:and|but|while)\b|(?:(?<!\p{L})(?:và|nhưng)(?!\p{L}))/iu
      );
      for (const clause of clauses) {
        if (!presumptiveTermRe.test(clause) || !continuationRe.test(clause)) continue;
        if (negatedContinuationRe.test(clause)) continue;
        presumptiveHit = { line: para.line, excerpt: para.text.slice(0, 240) };
        break;
      }
    }
    if (presumptiveHit) {
      findings.push({
        source: "policy_clause",
        ruleId: "policy-law-108-2025-presumptive-legacy",
        category: "hkd_tax_transition",
        severity: "high",
        line: presumptiveHit.line,
        excerpt: presumptiveHit.excerpt,
        title: {
          en: "Policy relies on abolished HKD presumptive tax (thuế khoán) after Law 108/2025/QH15 Art. 52 (2026-01-01)",
          vi: "Quy chế vẫn áp dụng chế độ thuế khoán HKD đã chấm dứt từ 01/01/2026 theo Điều 52 Luật 108/2025/QH15",
        },
        riskSummary: {
          en: "Effective 2026-01-01, Law 108/2025/QH15 Art. 52 transitions household businesses away from Law 38/2019/QH14 presumptive tax to declaration & e-invoice compliance.",
          vi: "Từ 01/01/2026, Điều 52 Luật 108/2025/QH15 chấm dứt chế độ thuế khoán cũ (Luật 38/2019/QH14), chuyển sang phương pháp kê khai và hóa đơn điện tử.",
        },
        remediation: {
          en: "Update HKD seller compliance sections to cite Law 108/2025/QH15 Art. 52 and Decree 70/2025/NĐ-CP -> 254/2026/NĐ-CP.",
          vi: "Cập nhật mục tuân thủ HKD theo Điều 52 Luật 108/2025/QH15 và Nghị định 70/2025/NĐ-CP -> 254/2026/NĐ-CP.",
        },
        statutoryRefs: ["108/2025/QH15", timeline.operative_einvoice_decree],
      });
    }
  }

  // Rule 4: Consumer Protection Law 19/2023/QH15 (2024-07-01) mandatory digital platform disclosures
  if (asOfDate >= CONSUMER_LAW_19_2023_EFFECTIVE_DATE) {
    const hasConsumer19 =
      normalizedFull.includes("19/2023/qh15") ||
      /(?:return\s+(?:policy|window|process|and\s+refund|\/refund)|refund|complaint|dispute\s+resolution|sponsored\s+(?:listing|ad|content)|influencer|kol|đổi\s+trả|hoàn\s+tiền|khiếu\s+nại|người\s+có\s+ảnh\s+hưởng|quảng\s+cáo\s+được\s+tài\s+trợ)/i.test(
        normalizedFull
      );
    if (!hasConsumer19) {
      findings.push({
        source: "policy_clause",
        ruleId: "policy-consumer-protection-19-2023-disclosure",
        category: "consumer_protection",
        severity: "medium",
        line: 1,
        excerpt: "Missing Consumer Protection Law 19/2023/QH15 digital platform disclosures",
        title: {
          en: "Policy omits Consumer Protection Law 19/2023/QH15 digital platform disclosures (Art. 39)",
          vi: "Quy chế thiếu nội dung công khai bảo vệ người tiêu dùng trên nền tảng số theo Luật 19/2023/QH15 (Điều 39)",
        },
        riskSummary: {
          en: "Effective 2024-07-01, Law 19/2023/QH15 (replacing 59/2010/QH12) requires digital platforms to disclose complaint/return mechanisms, seller verification, and sponsored-listing / KOL advertising criteria.",
          vi: "Từ 01/07/2024, Luật Bảo vệ quyền lợi người tiêu dùng 19/2023/QH15 (thay thế 59/2010/QH12) yêu cầu nền tảng số công khai cơ chế khiếu nại/hoàn trả, xác thực người bán và minh bạch nội dung tài trợ/KOL.",
        },
        remediation: {
          en: "Add explicit return/refund, dispute resolution, and sponsored-listing disclosures citing Law 19/2023/QH15.",
          vi: "Bổ sung quy định đổi trả, giải quyết khiếu nại và minh bạch quảng cáo tài trợ dẫn chiếu Luật 19/2023/QH15.",
        },
        statutoryRefs: ["19/2023/QH15"],
      });
    }
  }

  // Rule 5: E-Commerce MOIT registration & seller KYC disclosure
  // Pre-2026-07-01: Decrees 52/2013/NĐ-CP & 85/2021/NĐ-CP
  // From 2026-07-01: E-Commerce Law 122/2025/QH15 & Decree 248/2026/NĐ-CP (with Art. 53 transition through 2027-06-30)
  if (timeline.decree_248_2026_active) {
    const hasPost2026EcommerceDisclosure =
      normalizedFull.includes("122/2025/qh15") ||
      normalizedFull.includes("248/2026/nđ-cp") ||
      normalizedFull.includes("248/2026/nd-cp") ||
      /(?:online\.gov\.vn|bộ\s+công\s+thương|moit|seller\s+verification|xác\s+thực\s+người\s+bán)/i.test(
        normalizedFull
      );
    if (!hasPost2026EcommerceDisclosure) {
      const art53HintEn = timeline.ecommerce_art_53_transition_active
        ? " (platforms confirmed before 2026-07-01 may also note Decree 248/2026/NĐ-CP Art. 53 transition through 2027-06-30 while amending dossiers)"
        : "";
      const art53HintVi = timeline.ecommerce_art_53_transition_active
        ? " (nền tảng đã xác nhận trước 01/07/2026 có thể ghi chú chuyển tiếp Điều 53 NĐ 248/2026/NĐ-CP đến hết 30/06/2027 trong khi sửa đổi hồ sơ)"
        : "";
      findings.push({
        source: "policy_clause",
        ruleId: "policy-ecommerce-law-122-decree-248-disclosure",
        category: "ecommerce_registration",
        severity: "medium",
        line: 1,
        excerpt: "Missing E-Commerce Law 122/2025/QH15 & Decree 248/2026/NĐ-CP MOIT / seller KYC disclosure",
        title: {
          en: "Policy omits E-Commerce Law 122/2025/QH15 & Decree 248/2026/NĐ-CP marketplace registration & seller KYC terms",
          vi: "Quy chế thiếu thông tin đăng ký sàn TMĐT Bộ Công Thương và xác thực người bán theo Luật 122/2025/QH15 & NĐ 248/2026/NĐ-CP",
        },
        riskSummary: {
          en: "Effective 2026-07-01, E-Commerce Law 122/2025/QH15 and Decree 248/2026/NĐ-CP require e-commerce platforms to publish MOIT registration (https://online.gov.vn/) and verified seller identity obligations.",
          vi: "Từ 01/07/2026, Luật Thương mại điện tử 122/2025/QH15 và Nghị định 248/2026/NĐ-CP yêu cầu sàn công khai thông tin đăng ký Bộ Công Thương và cơ chế xác thực định danh người bán.",
        },
        remediation: {
          en: `Add MOIT registration reference (https://online.gov.vn/) and seller KYC obligations citing E-Commerce Law 122/2025/QH15 & Decree 248/2026/NĐ-CP${art53HintEn}.`,
          vi: `Bổ sung thông tin đăng ký tại https://online.gov.vn/ và điều khoản xác thực người bán theo Luật 122/2025/QH15 & NĐ 248/2026/NĐ-CP${art53HintVi}.`,
        },
        statutoryRefs: ["122/2025/QH15", "248/2026/NĐ-CP"],
      });
    }
  } else {
    const hasEcommerceDisclosure =
      normalizedFull.includes("52/2013/nđ-cp") ||
      normalizedFull.includes("52/2013/nd-cp") ||
      normalizedFull.includes("85/2021/nđ-cp") ||
      normalizedFull.includes("85/2021/nd-cp") ||
      /(?:online\.gov\.vn|bộ\s+công\s+thương|moit|seller\s+verification|xác\s+thực\s+người\s+bán)/i.test(
        normalizedFull
      );
    if (!hasEcommerceDisclosure) {
      findings.push({
        source: "policy_clause",
        ruleId: "policy-ecommerce-decree-52-85-disclosure",
        category: "ecommerce_registration",
        severity: "medium",
        line: 1,
        excerpt: "Missing Decree 52/2013/NĐ-CP & 85/2021/NĐ-CP MOIT / seller KYC disclosure",
        title: {
          en: "Policy omits E-Commerce Decree 52/2013/NĐ-CP & 85/2021/NĐ-CP marketplace registration & seller KYC terms",
          vi: "Quy chế thiếu thông tin đăng ký sàn TMĐT Bộ Công Thương và xác thực người bán theo NĐ 52/2013/NĐ-CP & 85/2021/NĐ-CP",
        },
        riskSummary: {
          en: "Decree 52/2013/NĐ-CP (amended by Decree 85/2021/NĐ-CP) requires e-commerce platforms to publish MOIT registration (https://online.gov.vn/) and seller identity verification obligations.",
          vi: "Nghị định 52/2013/NĐ-CP (sửa đổi bởi 85/2021/NĐ-CP) yêu cầu sàn công khai thông tin đăng ký Bộ Công Thương và cơ chế xác thực định danh người bán.",
        },
        remediation: {
          en: "Add MOIT registration badge reference (https://online.gov.vn/) and Decree 52/2013/NĐ-CP & 85/2021/NĐ-CP seller KYC obligations.",
          vi: "Bổ sung thông tin đăng ký tại https://online.gov.vn/ và điều khoản xác thực người bán theo NĐ 52/2013/NĐ-CP & 85/2021/NĐ-CP.",
        },
        statutoryRefs: ["52/2013/NĐ-CP", "85/2021/NĐ-CP"],
      });
    }
  }

  return findings;
}

/**
 * Audits a Vietnam e-commerce platform or seller policy document (`.md` / `.txt`)
 * for statutory citations, VBHN separation, and e-commerce/consumer/tax clause compliance.
 */
export async function auditPolicyDocument({
  filePath = null,
  content = null,
  filename = null,
  workspaceRoot = process.cwd(),
  asOfDate = null,
  includeImpact = false,
  entityProfile = null,
  offline = false,
  apiKey = "",
  baseUrl = DEFAULT_DOS_LAW_BASE_URL,
  allowLoopback = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  auditDeadlineMs = 45_000,
  maxConsecutiveFailures = 3,
  fetchImpl = globalThis.fetch,
  nowImpl = () => new Date(),
} = {}) {
  let text = content;
  let relPath = filename || "inline-policy.md";
  let byteSize = 0;
  let docFormat = "md";

  if (filePath) {
    const safe = resolveSafeWorkspacePath(workspaceRoot, filePath, { mustExist: true });
    const st = statSync(safe.absPath);
    if (!st.isFile()) {
      throw new Error(`Target is not a regular file: "${filePath}"`);
    }
    if (st.size > MAX_DOCUMENT_BYTES) {
      throw new Error(
        `Policy file "${safe.relPath}" (${st.size} bytes) exceeds ${MAX_DOCUMENT_BYTES} byte cap.`
      );
    }
    text = readFileSync(safe.absPath, "utf8");
    relPath = safe.relPath;
    byteSize = st.size;
    docFormat = extname(safe.absPath).replace(/^\./, "").toLowerCase() || "txt";
  } else if (typeof text !== "string" || !text.trim()) {
    throw new Error("Either filePath or non-empty content string is required to audit a policy document.");
  } else {
    byteSize = Buffer.byteLength(text, "utf8");
    if (byteSize > MAX_DOCUMENT_BYTES) {
      throw new Error(`Policy content exceeds ${MAX_DOCUMENT_BYTES} byte cap.`);
    }
    docFormat = extname(relPath).replace(/^\./, "").toLowerCase() || "md";
  }

  const effectiveDate = asOfDate
    ? validateIsoDate(asOfDate, "as_of_date")
    : formatVietnamIsoDate(nowImpl());

  const client = offline
    ? null
    : new DosLawEcommerceClient({
        apiKey,
        baseUrl,
        allowLoopback,
        timeoutMs,
        auditDeadlineMs,
        maxConsecutiveFailures,
        fetchImpl,
      });

  const lines = text.split(/\r?\n/);
  const extracted = extractLegalCitations(lines);
  const verifiedCitations = [];
  for (const cit of extracted.all) {
    const verified = await verifySingleCitation(cit, effectiveDate, { offline, client });
    verifiedCitations.push(verified);
  }

  const citationFindings = verifiedCitations.map((c) => c.finding).filter(Boolean);
  if (extracted.truncated) {
    citationFindings.push({
      source: "citation",
      ruleId: "citation-extraction-limit-exceeded",
      category: "citation_verification",
      severity: "high",
      line: 1,
      excerpt: `Exceeded maximum ${MAX_EXTRACTED_CITATIONS} extracted legal citations`,
      title: {
        en: `Fail-closed HOLD: document exceeded ${MAX_EXTRACTED_CITATIONS}-citation extraction cap`,
        vi: `Tạm dừng an toàn (HOLD): tài liệu vượt giới hạn ${MAX_EXTRACTED_CITATIONS} trích dẫn pháp luật`,
      },
      riskSummary: {
        en: `Policy document contained more than ${MAX_EXTRACTED_CITATIONS} distinct legal citations; remaining citations were not verified (fail-closed HOLD).`,
        vi: `Quy chế chứa nhiều hơn ${MAX_EXTRACTED_CITATIONS} trích dẫn pháp luật phân biệt; phần vượt ngưỡng chưa được xác minh (tạm dừng an toàn HOLD).`,
      },
      remediation: {
        en: "Split oversized policy documents into smaller files before re-running compliance audit.",
        vi: "Chia nhỏ tài liệu quy chế trước khi chạy lại kiểm tra tuân thủ.",
      },
      statutoryRefs: [],
    });
  }
  const clauseFindings = auditPolicyClauses(text, effectiveDate);
  const allFindings = [...clauseFindings, ...citationFindings];
  const partitioned = partitionOperativeAndVbhn(verifiedCitations);

  let complianceImpact = null;
  if (includeImpact) {
    const impactDateA = effectiveDate < "2025-06-30" ? effectiveDate : "2025-06-30";
    const impactTargetUri =
      effectiveDate >= DECREE_252_2026_EFFECTIVE_DATE
        ? "vn/nd/2026/252-nd-cp"
        : "vn/nd/2025/117-nd-cp";
    const impactStatuteRef =
      effectiveDate >= DECREE_252_2026_EFFECTIVE_DATE ? "252/2026/NĐ-CP" : "117/2025/NĐ-CP";
    if (offline) {
      complianceImpact = buildOfflineEcommerceTaxImpact({
        docUri: impactTargetUri,
        dateA: impactDateA,
        dateB: effectiveDate,
        entityProfile: entityProfile || { entity_type: "llc", industry_code: "ecommerce_marketplace" },
      });
    } else {
      try {
        complianceImpact = await client.assessComplianceImpact({
          docUri: impactTargetUri,
          dateA: impactDateA,
          dateB: effectiveDate,
          entityProfile: entityProfile || { entity_type: "llc", industry_code: "ecommerce_marketplace" },
        });
      } catch (err) {
        const msg = err?.message || String(err);
        complianceImpact = {
          mode: "live_error",
          target_uri: impactTargetUri,
          date_a: impactDateA,
          date_b: effectiveDate,
          impact_level: "unknown",
          error: msg,
          human_review_required: true,
        };
        allFindings.push({
          source: "compliance_impact",
          ruleId: "dos-api-impact-failed",
          category: "regulatory_impact",
          severity: "medium",
          line: 1,
          excerpt: "POST /v1/law/compliance/impact failed",
          title: {
            en: "Live DOS Legal API regulatory impact lookup failed (audit findings preserved)",
            vi: "Lỗi tra cứu tác động quy phạm trực tuyến từ DOS Legal API (kết quả kiểm tra vẫn được giữ nguyên)",
          },
          riskSummary: { en: msg, vi: msg },
          remediation: {
            en: "Retry POST /v1/law/compliance/impact with valid DOS_API_KEY.",
            vi: "Thử lại POST /v1/law/compliance/impact với DOS_API_KEY hợp lệ.",
          },
          statutoryRefs: [impactStatuteRef],
        });
      }
    }
  }

  return {
    kind: "policy_document",
    tool: TOOL_NAME,
    version: PACKAGE_VERSION,
    mode: offline ? "offline" : "live",
    asOfDate: effectiveDate,
    decision: deriveFailClosedDecision(allFindings),
    document: {
      relPath,
      format: docFormat,
      byteSize,
      lineCount: lines.length,
    },
    timeline: resolveEcommerceTaxTimeline(effectiveDate),
    summary: summarizeFindings(allFindings),
    citations: {
      totalCitations: verifiedCitations.length,
      operativeCount: partitioned.operative.length,
      vbhnCount: partitioned.consolidatedVbhn.length,
      expiredOrSupersededCount: partitioned.operative.filter((c) => c.superseded).length,
      operative: partitioned.operative,
      consolidatedVbhn: partitioned.consolidatedVbhn,
    },
    complianceImpact,
    allFindings,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

/**
 * Auto-routes a workspace file (`.csv`, `.json`, `.md`, `.txt`) to either
 * `auditSettlementBatch` or `auditPolicyDocument`.
 */
export async function auditEcommerceTarget(options) {
  const { filePath } = options ?? {};
  if (!filePath) {
    throw new Error("filePath is required for auditEcommerceTarget.");
  }
  const ext = extname(filePath).toLowerCase();
  if (ext === ".csv" || ext === ".json") {
    return auditSettlementBatch({ ...options, format: ext === ".csv" ? "csv" : "json" });
  }
  if (ext === ".md" || ext === ".txt") {
    return auditPolicyDocument(options);
  }
  throw new Error(
    `Unsupported target file extension "${ext}" (expected .csv, .json, .md, or .txt).`
  );
}
