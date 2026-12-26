/**
 * Zero-dependency offline Vietnam compliance diagnostic engine for VS Code & Cursor:
 * - Superseded Vietnam statutes (point-in-time `as_of_date` aware):
 *   - `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` (`2025-07-01`, #545)
 *   - `45/2013/QH13`  -> `31/2024/QH15` (`2024-08-01`, Land Law)
 *   - `65/2014/QH13`  -> `27/2023/QH15` (`2024-08-01`, Housing Law)
 *   - `66/2014/QH13`  -> `29/2023/QH15` (`2024-08-01`, Real Estate Business Law)
 *   - `101/2012/NĐ-CP` -> `52/2024/NĐ-CP` (`2024-07-01`, Cashless Payments)
 *   - `58/2014/QH13`  -> `41/2024/QH15` (`2025-07-01`, Social Insurance Law)
 *   - `38/2019/QH14`  -> `108/2025/QH15` (`2026-07-01`, Tax Administration Law)
 *   - `117/2025/NĐ-CP` -> `252/2026/NĐ-CP` (`2026-07-01`, Art. 74(3)(d), E-Commerce Tax; Art. 44(2)(b) highest-rate fallback)
 *   - `126/2020/NĐ-CP` -> `252/2026/NĐ-CP` (`2026-07-01`, Art. 74(3)(a), Tax Administration Decree; Art. 24(2) CIT `07-31`/`10-31`/`01-31`)
 *   - `91/2022/NĐ-CP`  -> `252/2026/NĐ-CP` (`2026-07-01`, Art. 74(3)(b), Amending Tax Administration Decree)
 *   - `52/2013/NĐ-CP` & `85/2021/NĐ-CP` -> `122/2025/QH15` & `248/2026/NĐ-CP` (`2026-07-01`, except Art. 53 transition through `2027-06-30`)
 *   - Plus Wave v0.50-v0.52 transitions (`07/2012/QH13` -> `14/2022/QH15`,
 *     `20/2013/QĐ-TTg` -> `11/2023/QĐ-TTg`, `13/2023/NĐ-CP` -> `91/2025/QH15`,
 *     `38/2012/NĐ-CP` -> `15/2018/NĐ-CP`, `59/2010/QH12` -> `19/2023/QH15`,
 *     `13/2008/QH12` -> `48/2024/QH15`)
 * - VBHN (Văn bản hợp nhất) non-operative primary-source warnings
 * - Canonical #545 DVCQG TTHC fixtures (`2.002043`, `1.001193`, `1.004602` — never swapped)
 * - 4 Vietnam enterprise vertical inline risk diagnostics + Quick-Fix suggestions:
 *   1. Real Estate (`31/2024/QH15`, `27/2023/QH15`, `29/2023/QH15`): >5% off-plan deposit cap, enterprise cash payment
 *   2. FinTech / AML (`14/2022/QH15`, `11/2023/QĐ-TTg`, `52/2024/NĐ-CP`, `2345/QĐ-NHNN`, `17/2024/TT-NHNN`, `50/2024/TT-NHNN`): 400M VND LVR/STR, 10M/20M biometric checks
 *   3. Healthcare / Cosmetics / Supplements (`06/2011/TT-BYT`, `15/2018/NĐ-CP`, `16/2012/QH13`, `98/2021/NĐ-CP`): prohibited curative claims, missing Art. 27 supplement disclaimer
 *   4. E-Commerce Platform Tax & VAT (`252/2026/NĐ-CP`, `248/2026/NĐ-CP`, `122/2025/QH15` on/after `2026-07-01`; `117/2025/NĐ-CP` pre-`2026-07-01`; `48/2024/QH15`, `181/2025/NĐ-CP`): platform withholding & 5M VND cashless VAT threshold
 *
 * @license Apache-2.0
 */

import { isValidIsoDate } from "./client.mjs";

export const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";

export const MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER =
  "Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh";

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en: "Not legal advice, not medical advice, not tax advice, and not professional advice. Automated DOS.AI Vietnamese law diagnostics, HS/FTA tariff previews, DVCQG administrative procedure (TTHC) drift alerts, and Vietnam vertical compliance checks (Real Estate, FinTech/AML, Healthcare/Cosmetics/Supplements, E-Commerce Tax) are informational references only. Consolidated texts (VBHN / Văn bản hợp nhất) are non-operative editorial references. Always verify primary statutory texts on https://luat.app/ and https://dichvucong.gov.vn/, and consult licensed Vietnamese legal, medical, regulatory, or tax professionals before acting.",
  vi: "Không phải tư vấn pháp lý, không phải tư vấn y tế, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Các chẩn đoán tự động của DOS.AI về pháp luật Việt Nam, mã HS/thuế suất FTA, cảnh báo căn cứ thủ tục hành chính DVCQG (TTHC) và kiểm tra tuân thủ 4 lĩnh vực (Bất động sản, FinTech/AML, Y tế/Mỹ phẩm/TPBVSK, Thuế TMĐT) chỉ mang tính tham khảo. Văn bản hợp nhất (VBHN) chỉ là tài liệu biên tập tham khảo, không có hiệu lực thi hành độc lập. Luôn đối chiếu văn bản quy phạm pháp luật gốc tại https://luat.app/ và https://dichvucong.gov.vn/, đồng thời tham vấn luật sư, bác sĩ/dược sĩ hoặc chuyên gia thuế có thẩm quyền trước khi quyết định.",
});

export const VBHN_WARNING = Object.freeze({
  en: "VBHN (Văn bản hợp nhất) is a non-operative editorial consolidation. Cite the operative primary Law/Decree/Circular and amending enactments directly.",
  vi: "Văn bản hợp nhất (VBHN) chỉ mang tính tham khảo biên tập, KHÔNG có giá trị pháp lý thay thế văn bản gốc. Cần trích dẫn trực tiếp Luật/Nghị định/Thông tư đang có hiệu lực và văn bản sửa đổi, bổ sung.",
});

/**
 * Platform VAT & PIT withholding rates for payment-enabled e-commerce platforms:
 * - 2025-07-01 through 2026-06-30: Decree 117/2025/NĐ-CP (Art. 5)
 * - On/after 2026-07-01: Decree 252/2026/NĐ-CP (Art. 44(1)–(2), replacing 117/2025/NĐ-CP
 *   per Art. 74(3)(d), with Art. 44(2)(b) highest-rate fallback for unclassified transactions).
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
 * Current operative 2026-07-01 Vietnam Tax Administration & E-Commerce statutes
 * recognized for hover previews and post-cutover compliance guidance.
 */
export const OPERATIVE_2026_TAX_ECOMMERCE_STATUTES = Object.freeze([
  Object.freeze({
    id: "OPERATIVE_108_2025_QH15",
    docNumber: "108/2025/QH15",
    uris: Object.freeze(["vn/luat/2025/108-2025-qh15"]),
    pattern: /\b108\/2025\/QH15\b/gi,
    effectiveFrom: "2026-07-01",
    vertical: "ecommerce-tax",
    title: "Law on Tax Administration 2025 (Luật Quản lý thuế 108/2025/QH15)",
    summary:
      "Operative from 2026-07-01 (replacing Law 38/2019/QH14; Art. 52 HKD transition from 2026-01-01). Implemented by Decree 252/2026/NĐ-CP.",
  }),
  Object.freeze({
    id: "OPERATIVE_252_2026_ND_CP",
    docNumber: "252/2026/NĐ-CP",
    uris: Object.freeze(["vn/nd/2026/252-nd-cp", "vn/nd/2026/252-2026-nd-cp"]),
    pattern: /\b252\/2026\/N[ĐD]-CP\b/gi,
    effectiveFrom: "2026-07-01",
    vertical: "ecommerce-tax",
    title: "Decree 252/2026/NĐ-CP guiding Law on Tax Administration 108/2025/QH15",
    summary:
      "Operative from 2026-07-01. Art. 74(3) replaces Decrees 126/2020/NĐ-CP, 91/2022/NĐ-CP, and 117/2025/NĐ-CP. Art. 44(1) governs payment-enabled platform tax withholding; Art. 44(2)(b) mandates highest-rate fallback for unclassified e-commerce transactions; Art. 24(2) sets quarterly provisional CIT due date to the last day of the first month of the next quarter (07-31 / 10-31 / 01-31).",
  }),
  Object.freeze({
    id: "OPERATIVE_122_2025_QH15",
    docNumber: "122/2025/QH15",
    uris: Object.freeze(["vn/luat/2025/122-2025-qh15"]),
    pattern: /\b122\/2025\/QH15\b/gi,
    effectiveFrom: "2026-07-01",
    vertical: "ecommerce-tax",
    title: "Law on E-Commerce 2025 (Luật Thương mại điện tử 122/2025/QH15)",
    summary:
      "Operative from 2026-07-01. Implemented by Decree 248/2026/NĐ-CP (replacing Decrees 52/2013/NĐ-CP and 85/2021/NĐ-CP, subject to Art. 53 transition through 2027-06-30).",
  }),
  Object.freeze({
    id: "OPERATIVE_248_2026_ND_CP",
    docNumber: "248/2026/NĐ-CP",
    uris: Object.freeze(["vn/nd/2026/248-nd-cp", "vn/nd/2026/248-2026-nd-cp"]),
    pattern: /\b248\/2026\/N[ĐD]-CP\b/gi,
    effectiveFrom: "2026-07-01",
    vertical: "ecommerce-tax",
    title: "Decree 248/2026/NĐ-CP guiding Law on E-Commerce 122/2025/QH15",
    summary:
      "Operative from 2026-07-01. Repeals Decrees 52/2013/NĐ-CP and 85/2021/NĐ-CP, except Art. 53 transition for platforms confirmed/registered before 2026-07-01 through 2027-06-30.",
  }),
]);

/**
 * Canonical #545 DVCQG Administrative Procedure (TTHC) offline fixtures.
 * Codes and official Vietnamese titles are strictly verified and NEVER swapped:
 * - `2.002043` -> Đăng ký thành lập công ty cổ phần (Enterprise Registration, 01/2021 -> 168/2025 drift)
 * - `1.001193` -> Đăng ký khai sinh (Birth Registration, MOJ/DVCQG)
 * - `1.004602` -> Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế (International Travel Licensing)
 */
export const CANONICAL_TTHC_FIXTURES = Object.freeze({
  "2.002043": Object.freeze({
    procedure_code: "2.002043",
    slug: "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
    name: "Đăng ký thành lập công ty cổ phần",
    promulgating_agency_name: "Bộ Tài chính (trước đây: Bộ Kế hoạch và Đầu tư)",
    executing_agencies: "Phòng Đăng ký kinh doanh - Sở Tài chính",
    level: "province",
    is_full_process: true,
    has_drift_alert: true,
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
    legal_bases: Object.freeze([
      Object.freeze({
        doc_number: "59/2020/QH14",
        doc_uri: "vn/luat/2020/59-2020-qh14",
        title: "Luật Doanh nghiệp 2020",
        effectiveness_status: "effective",
        drift_alert: false,
      }),
      Object.freeze({
        doc_number: "01/2021/NĐ-CP",
        doc_uri: "vn/nd/2021/01-nd-cp",
        title: "Nghị định về đăng ký doanh nghiệp",
        effectiveness_status: "expired",
        drift_alert: true,
        drift_severity: "expired",
        drift_message:
          "Decree 01/2021/NĐ-CP expired on 2025-07-01 and was replaced by Decree 168/2025/NĐ-CP.",
      }),
    ]),
  }),
  "1.001193": Object.freeze({
    procedure_code: "1.001193",
    slug: "1-001193-dang-ky-khai-sinh",
    name: "Đăng ký khai sinh",
    promulgating_agency_name: "Bộ Tư pháp",
    executing_agencies: "Ủy ban nhân dân cấp xã",
    level: "ward",
    is_full_process: true,
    has_drift_alert: false,
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
    legal_bases: Object.freeze([
      Object.freeze({
        doc_number: "60/2014/QH13",
        doc_uri: "vn/luat/2014/60-2014-qh13",
        title: "Luật Hộ tịch 2014",
        effectiveness_status: "effective",
        drift_alert: false,
      }),
    ]),
  }),
  "1.004602": Object.freeze({
    procedure_code: "1.004602",
    slug: "1-004602-cap-giay-phep-kinh-doanh-dich-vu-lu-hanh-quoc-te",
    name: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
    promulgating_agency_name: "Bộ Văn hóa, Thể thao và Du lịch",
    executing_agencies: "Cục Du lịch Quốc gia Việt Nam",
    level: "ministry",
    is_full_process: true,
    has_drift_alert: false,
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
    legal_bases: Object.freeze([
      Object.freeze({
        doc_number: "09/2017/QH14",
        doc_uri: "vn/luat/2017/09-2017-qh14",
        title: "Luật Du lịch 2017",
        effectiveness_status: "effective",
        drift_alert: false,
      }),
    ]),
  }),
});

/**
 * Superseded Vietnam statutes table (point-in-time `expiredOn` checked against `asOfDate`).
 */
export const SUPERSEDED_STATUTE_RULES = Object.freeze([
  Object.freeze({
    id: "SUPERSEDED_01_2021_ND_CP",
    oldDocNumber: "01/2021/NĐ-CP",
    oldUris: Object.freeze(["vn/nd/2021/01-nd-cp", "vn/nd/2021/01-2021-nd-cp"]),
    pattern: /\b01\/2021\/N[ĐD]-CP\b/gi,
    replacementDocNumber: "168/2025/NĐ-CP",
    replacementUri: "vn/nd/2025/168-nd-cp",
    expiredOn: "2025-07-01",
    vertical: "enterprise-registration",
    reason:
      "Decree 01/2021/NĐ-CP on enterprise registration expired on 2025-07-01 and was replaced by Decree 168/2025/NĐ-CP (#545).",
  }),
  Object.freeze({
    id: "SUPERSEDED_45_2013_QH13",
    oldDocNumber: "45/2013/QH13",
    oldUris: Object.freeze(["vn/luat/2013/45-2013-qh13", "vn/luat/2013/45-qh13"]),
    pattern: /\b45\/2013\/QH13\b/gi,
    replacementDocNumber: "31/2024/QH15",
    replacementUri: "vn/luat/2024/31-2024-qh15",
    expiredOn: "2024-08-01",
    vertical: "real-estate",
    reason:
      "Land Law 45/2013/QH13 expired on 2024-08-01 and was replaced by Land Law 31/2024/QH15 (accelerated by Law 43/2024/QH15).",
  }),
  Object.freeze({
    id: "SUPERSEDED_65_2014_QH13",
    oldDocNumber: "65/2014/QH13",
    oldUris: Object.freeze(["vn/luat/2014/65-2014-qh13", "vn/luat/2014/65-qh13"]),
    pattern: /\b65\/2014\/QH13\b/gi,
    replacementDocNumber: "27/2023/QH15",
    replacementUri: "vn/luat/2023/27-2023-qh15",
    expiredOn: "2024-08-01",
    vertical: "real-estate",
    reason:
      "Housing Law 65/2014/QH13 expired on 2024-08-01 and was replaced by Housing Law 27/2023/QH15.",
  }),
  Object.freeze({
    id: "SUPERSEDED_66_2014_QH13",
    oldDocNumber: "66/2014/QH13",
    oldUris: Object.freeze(["vn/luat/2014/66-2014-qh13", "vn/luat/2014/66-qh13"]),
    pattern: /\b66\/2014\/QH13\b/gi,
    replacementDocNumber: "29/2023/QH15",
    replacementUri: "vn/luat/2023/29-2023-qh15",
    expiredOn: "2024-08-01",
    vertical: "real-estate",
    reason:
      "Real Estate Business Law 66/2014/QH13 expired on 2024-08-01 and was replaced by Law 29/2023/QH15.",
  }),
  Object.freeze({
    id: "SUPERSEDED_101_2012_ND_CP",
    oldDocNumber: "101/2012/NĐ-CP",
    oldUris: Object.freeze(["vn/nd/2012/101-nd-cp", "vn/nd/2012/101-2012-nd-cp"]),
    pattern: /\b101\/2012\/N[ĐD]-CP\b/gi,
    replacementDocNumber: "52/2024/NĐ-CP",
    replacementUri: "vn/nd/2024/52-nd-cp",
    expiredOn: "2024-07-01",
    vertical: "fintech-aml",
    reason:
      "Cashless Payments Decree 101/2012/NĐ-CP expired on 2024-07-01 and was replaced by Decree 52/2024/NĐ-CP.",
  }),
  Object.freeze({
    id: "SUPERSEDED_58_2014_QH13",
    oldDocNumber: "58/2014/QH13",
    oldUris: Object.freeze(["vn/luat/2014/58-2014-qh13", "vn/luat/2014/58-qh13"]),
    pattern: /\b58\/2014\/QH13\b/gi,
    replacementDocNumber: "41/2024/QH15",
    replacementUri: "vn/luat/2024/41-2024-qh15",
    expiredOn: "2025-07-01",
    vertical: "hr-bhxh",
    reason:
      "Social Insurance Law 58/2014/QH13 expired on 2025-07-01 and was replaced by Social Insurance Law 41/2024/QH15.",
  }),
  Object.freeze({
    id: "SUPERSEDED_38_2019_QH14",
    oldDocNumber: "38/2019/QH14",
    oldUris: Object.freeze(["vn/luat/2019/38-2019-qh14", "vn/luat/2019/38-qh14"]),
    pattern: /\b38\/2019\/QH14\b/gi,
    replacementDocNumber: "108/2025/QH15",
    replacementUri: "vn/luat/2025/108-2025-qh15",
    expiredOn: "2026-07-01",
    vertical: "ecommerce-tax",
    reason:
      "Tax Administration Law 38/2019/QH14 is superseded on/after 2026-07-01 by Tax Administration Law 108/2025/QH15 (implemented by Decree 252/2026/NĐ-CP).",
  }),
  Object.freeze({
    id: "SUPERSEDED_117_2025_ND_CP",
    oldDocNumber: "117/2025/NĐ-CP",
    oldUris: Object.freeze(["vn/nd/2025/117-nd-cp", "vn/nd/2025/117-2025-nd-cp"]),
    pattern: /\b117\/2025\/N[ĐD]-CP\b/gi,
    replacementDocNumber: "252/2026/NĐ-CP",
    replacementUri: "vn/nd/2026/252-nd-cp",
    expiredOn: "2026-07-01",
    vertical: "ecommerce-tax",
    reason:
      "E-Commerce Tax Decree 117/2025/NĐ-CP is replaced on/after 2026-07-01 by Decree 252/2026/NĐ-CP (Art. 74(3)(d), guiding Law 108/2025/QH15; note Art. 44(1) payment-enabled platform withholding and Art. 44(2)(b) highest-rate fallback for unclassified e-commerce transactions).",
  }),
  Object.freeze({
    id: "SUPERSEDED_126_2020_ND_CP",
    oldDocNumber: "126/2020/NĐ-CP",
    oldUris: Object.freeze(["vn/nd/2020/126-nd-cp", "vn/nd/2020/126-2020-nd-cp"]),
    pattern: /\b126\/2020\/N[ĐD]-CP\b/gi,
    replacementDocNumber: "252/2026/NĐ-CP",
    replacementUri: "vn/nd/2026/252-nd-cp",
    expiredOn: "2026-07-01",
    vertical: "ecommerce-tax",
    reason:
      "Tax Administration Decree 126/2020/NĐ-CP is replaced on/after 2026-07-01 by Decree 252/2026/NĐ-CP (Art. 74(3)(a), guiding Law 108/2025/QH15; note Art. 24(2) quarterly provisional CIT due on the last day of the first month of the next quarter: 07-31 / 10-31 / 01-31).",
  }),
  Object.freeze({
    id: "SUPERSEDED_91_2022_ND_CP",
    oldDocNumber: "91/2022/NĐ-CP",
    oldUris: Object.freeze(["vn/nd/2022/91-nd-cp", "vn/nd/2022/91-2022-nd-cp"]),
    pattern: /\b91\/2022\/N[ĐD]-CP\b/gi,
    replacementDocNumber: "252/2026/NĐ-CP",
    replacementUri: "vn/nd/2026/252-nd-cp",
    expiredOn: "2026-07-01",
    vertical: "ecommerce-tax",
    reason:
      "Tax Administration Amending Decree 91/2022/NĐ-CP is replaced on/after 2026-07-01 by Decree 252/2026/NĐ-CP (Art. 74(3)(b), guiding Law 108/2025/QH15; note Art. 24(2) provisional CIT last-day-of-month due date: 07-31 / 10-31 / 01-31).",
  }),
  Object.freeze({
    id: "SUPERSEDED_52_2013_ND_CP",
    oldDocNumber: "52/2013/NĐ-CP",
    oldUris: Object.freeze(["vn/nd/2013/52-nd-cp", "vn/nd/2013/52-2013-nd-cp"]),
    pattern: /\b52\/2013\/N[ĐD]-CP\b/gi,
    replacementDocNumber: "248/2026/NĐ-CP",
    replacementUri: "vn/nd/2026/248-nd-cp",
    parentLawDocNumber: "122/2025/QH15",
    transitionUntil: "2027-06-30",
    expiredOn: "2026-07-01",
    vertical: "ecommerce-tax",
    reason:
      "E-Commerce Decree 52/2013/NĐ-CP expired on 2026-07-01 under E-Commerce Law 122/2025/QH15 and Decree 248/2026/NĐ-CP (except Art. 53 transition for platforms confirmed/registered before 2026-07-01 through 2027-06-30).",
  }),
  Object.freeze({
    id: "SUPERSEDED_85_2021_ND_CP",
    oldDocNumber: "85/2021/NĐ-CP",
    oldUris: Object.freeze(["vn/nd/2021/85-nd-cp", "vn/nd/2021/85-2021-nd-cp"]),
    pattern: /\b85\/2021\/N[ĐD]-CP\b/gi,
    replacementDocNumber: "248/2026/NĐ-CP",
    replacementUri: "vn/nd/2026/248-nd-cp",
    parentLawDocNumber: "122/2025/QH15",
    transitionUntil: "2027-06-30",
    expiredOn: "2026-07-01",
    vertical: "ecommerce-tax",
    reason:
      "E-Commerce Amending Decree 85/2021/NĐ-CP expired on 2026-07-01 under E-Commerce Law 122/2025/QH15 and Decree 248/2026/NĐ-CP (except Art. 53 transition for platforms confirmed/registered before 2026-07-01 through 2027-06-30).",
  }),
  Object.freeze({
    id: "SUPERSEDED_07_2012_QH13",
    oldDocNumber: "07/2012/QH13",
    oldUris: Object.freeze(["vn/luat/2012/07-2012-qh13"]),
    pattern: /\b07\/2012\/QH13\b/gi,
    replacementDocNumber: "14/2022/QH15",
    replacementUri: "vn/luat/2022/14-2022-qh15",
    expiredOn: "2023-03-01",
    vertical: "fintech-aml",
    reason:
      "AML Law 07/2012/QH13 expired on 2023-03-01 and was replaced by AML Law 14/2022/QH15.",
  }),
  Object.freeze({
    id: "SUPERSEDED_20_2013_QD_TTG",
    oldDocNumber: "20/2013/QĐ-TTg",
    oldUris: Object.freeze(["vn/qd/2013/20-2013-qd-ttg"]),
    pattern: /\b20\/2013\/Q[ĐD]-TTg\b/gi,
    replacementDocNumber: "11/2023/QĐ-TTg",
    replacementUri: "vn/qd/2023/11-2023-qd-ttg",
    expiredOn: "2023-12-01",
    vertical: "fintech-aml",
    reason:
      "Decision 20/2013/QĐ-TTg (300M VND AML threshold) expired on 2023-12-01 and was replaced by Decision 11/2023/QĐ-TTg (400M VND).",
  }),
  Object.freeze({
    id: "SUPERSEDED_13_2023_ND_CP",
    oldDocNumber: "13/2023/NĐ-CP",
    oldUris: Object.freeze(["vn/nd/2023/13-nd-cp", "vn/nd/2023/13-2023-nd-cp"]),
    pattern: /\b13\/2023\/N[ĐD]-CP\b/gi,
    replacementDocNumber: "91/2025/QH15",
    replacementUri: "vn/luat/2025/91-2025-qh15",
    implementingDocNumber: "356/2025/NĐ-CP",
    expiredOn: "2026-01-01",
    vertical: "fintech-aml",
    reason:
      "Personal Data Protection Decree 13/2023/NĐ-CP is superseded on/after 2026-01-01 by Personal Data Protection Law 91/2025/QH15 and implementing Decree 356/2025/NĐ-CP.",
  }),
  Object.freeze({
    id: "SUPERSEDED_38_2012_ND_CP",
    oldDocNumber: "38/2012/NĐ-CP",
    oldUris: Object.freeze(["vn/nd/2012/38-nd-cp"]),
    pattern: /\b38\/2012\/N[ĐD]-CP\b/gi,
    replacementDocNumber: "15/2018/NĐ-CP",
    replacementUri: "vn/nd/2018/15-nd-cp",
    expiredOn: "2018-02-02",
    vertical: "healthcare-cosmetics",
    reason:
      "Food Safety Decree 38/2012/NĐ-CP expired on 2018-02-02 and was replaced by Decree 15/2018/NĐ-CP.",
  }),
  Object.freeze({
    id: "SUPERSEDED_59_2010_QH12",
    oldDocNumber: "59/2010/QH12",
    oldUris: Object.freeze(["vn/luat/2010/59-2010-qh12"]),
    pattern: /\b59\/2010\/QH12\b/gi,
    replacementDocNumber: "19/2023/QH15",
    replacementUri: "vn/luat/2023/19-2023-qh15",
    expiredOn: "2024-07-01",
    vertical: "ecommerce-tax",
    reason:
      "Consumer Protection Law 59/2010/QH12 expired on 2024-07-01 and was replaced by Law 19/2023/QH15.",
  }),
  Object.freeze({
    id: "SUPERSEDED_13_2008_QH12",
    oldDocNumber: "13/2008/QH12",
    oldUris: Object.freeze(["vn/luat/2008/13-2008-qh12"]),
    pattern: /\b13\/2008\/QH12\b/gi,
    replacementDocNumber: "48/2024/QH15",
    replacementUri: "vn/luat/2024/48-2024-qh15",
    expiredOn: "2025-07-01",
    vertical: "ecommerce-tax",
    reason:
      "VAT Law 13/2008/QH12 expired on 2025-07-01 and was replaced by VAT Law 48/2024/QH15 (5,000,000 VND cashless VAT threshold).",
  }),
]);

/**
 * Returns the YYYY-MM-DD calendar date in Vietnam timezone (`Asia/Ho_Chi_Minh`, UTC+7).
 */
export function formatVietnamIsoDate(date = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: VIETNAM_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(date);
}

function buildLineIndex(text) {
  const lineStarts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      lineStarts.push(i + 1);
    }
  }
  return (offset) => {
    const safeOffset = Math.max(0, Math.min(offset, text.length));
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lineStarts[mid] <= safeOffset) lo = mid + 1;
      else hi = mid - 1;
    }
    return { line: hi, character: safeOffset - lineStarts[hi] };
  };
}

function overlapsAny(start, end, occupiedRanges) {
  return occupiedRanges.some((r) => start < r.end && end > r.start);
}

const NEGATION_PREFIX_RE =
  /(?:(?<![\p{L}\d])(?:không(?:\s+(?:được(?:\s+(?:phép|nhận|thu))?|cho\s+phép|nhận|thu|có\s+tác\s+dụng|phải(?:\s+là)?(?:\s+thuốc)?|dùng(?:\s+để)?|chấp\s+nhận))?|nghiêm\s+cấm|cấm)|(?<![A-Za-z0-9])(?:(?:do|does|did|must|should|shall|may|will|can)\s+not|cannot|don't|doesn't|mustn't|can't|won't|never|prohibit(?:s|ed)?|ban(?:s|ned)?|not(?:\s+(?:intended\s+to|used\s+to|permitted\s+to|allowed\s+to|for))?))\s*$/iu;

function getPrecedingClause(text, start, maxLookback = 80) {
  const windowStart = Math.max(0, start - maxLookback);
  const snippet = text.slice(windowStart, start);
  const lastBreak = Math.max(
    snippet.lastIndexOf("\n"),
    snippet.lastIndexOf("."),
    snippet.lastIndexOf(";"),
    snippet.lastIndexOf(":"),
    snippet.lastIndexOf(",")
  );
  return lastBreak >= 0 ? snippet.slice(lastBreak + 1) : snippet;
}

function isPrecededByNegation(text, start) {
  const clause = getPrecedingClause(text, start, 60);
  return NEGATION_PREFIX_RE.test(clause);
}

const MILLION_UNIT_SRC =
  "(?:triệu(?:\\s+đồng)?(?![\\p{L}\\p{N}_])|millions?(?:\\s*VND)?(?![\\p{L}\\p{N}_])|M(?:\\s*VND)?(?![\\p{L}\\p{N}_]))";

function vndAmountSrc(n) {
  return `${n}(?:(?:[.,_]?000){2}(?![.,_]?\\d)(?:\\s*(?:VND|VNĐ|đồng))?|(?![.,_]?\\d)\\s*${MILLION_UNIT_SRC})`;
}

const AMOUNT_400M_RE = new RegExp(`(?<!\\d)(?<!\\d[.,_])${vndAmountSrc(400)}`, "iu");
const AMOUNT_10M_RE = new RegExp(`(?<!\\d)(?<!\\d[.,_])${vndAmountSrc(10)}`, "iu");
const AMOUNT_20M_RE = new RegExp(`(?<!\\d)(?<!\\d[.,_])${vndAmountSrc(20)}`, "iu");
const TRANSITION_TO_400M_RE = new RegExp(
  `^\\s*(?:lên|thành|->|→|\\bto\\b)\\s*(?:mức\\s+)?${vndAmountSrc(400)}`,
  "iu"
);
const TRANSITION_TO_5M_RE = new RegExp(
  `^\\s*(?:xuống|thành|->|→|\\bto\\b)\\s*(?:mức\\s+)?${vndAmountSrc(5)}`,
  "iu"
);
const LOW_VALUE_PREFIX_AMOUNT_RE =
  /(?:dưới|<=|nhỏ\s+hơn|không\s+quá|tối\s+đa|\bunder\b|\bbelow\b|\bup\s+to\b|\bat\s+or\s+below\b)\s*(\d+(?:[.,_]\d+)*)\s*(triệu(?:\s+đồng)?(?![\p{L}\p{N}_])|millions?(?:\s*VND)?(?![\p{L}\p{N}_])|M(?:\s*VND)?(?![\p{L}\p{N}_])|(?:VND|VNĐ|đồng)(?![\p{L}\p{N}_]))?/giu;
const LOW_VALUE_SUFFIX_AMOUNT_RE =
  /(?<!\d)(?<!\d[.,_])(\d+(?:[.,_]\d+)*)\s*(triệu(?:\s+đồng)?(?![\p{L}\p{N}_])|millions?(?:\s*VND)?(?![\p{L}\p{N}_])|M(?:\s*VND)?(?![\p{L}\p{N}_])|(?:VND|VNĐ|đồng)(?![\p{L}\p{N}_]))?\s*(?:trở\s+xuống|\bor\s+(?:less|below)\b)/giu;

function parseVndAmount(rawDigits, rawUnit) {
  const unit = String(rawUnit ?? "").trim().toLowerCase();
  const isMillion = unit.startsWith("triệu") || unit.startsWith("million") || unit === "m" || unit.startsWith("m ");
  if (isMillion) {
    const num = Number(rawDigits.replace(",", "."));
    return Number.isFinite(num) ? num * 1_000_000 : NaN;
  }
  const normalized = rawDigits.replace(/[.,_]/g, "");
  const num = Number(normalized);
  return Number.isFinite(num) ? num : NaN;
}

function isClauseWithinBiometricThreshold(localClause) {
  let hasPerTxBound = false;
  let perTxBoundOk = false;
  let perTxBoundExceeded = false;
  let hasDailyBound = false;
  let dailyBoundOk = false;
  let dailyBoundExceeded = false;

  for (const re of [LOW_VALUE_PREFIX_AMOUNT_RE, LOW_VALUE_SUFFIX_AMOUNT_RE]) {
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(localClause)) !== null) {
      const hasExplicitUnit = Boolean(match[2] && match[2].trim());
      const vnd = parseVndAmount(match[1], match[2]);
      if (!Number.isFinite(vnd) || vnd <= 0) {
        continue;
      }
      const afterMatch = localClause.slice(
        match.index + match[0].length,
        match.index + match[0].length + 32
      );
      if (!hasExplicitUnit) {
        if (
          vnd < 1_000 ||
          /^\s*(?:retries|retry|times?|attempts?|seconds?|minutes?|hours?|days?|lần|giây|phút|giờ|ngày)(?![\p{L}\p{N}_])/iu.test(
            afterMatch
          )
        ) {
          continue;
        }
      }
      const beforeMatch = localClause.slice(Math.max(0, match.index - 32), match.index);
      const isDailyForThisMatch =
        /^\s*(?:\/\s*ngày|\/\s*day\b|per\s+day\b|trong\s+ngày|\bdaily\b|cumulative\b)/i.test(
          afterMatch
        ) ||
        /(?:\bdaily\b|cumulative|tổng(?:\s+giao\s+dịch)?\s+trong\s+ngày)[^.,;\n]{0,20}$/i.test(
          beforeMatch
        );

      if (isDailyForThisMatch) {
        hasDailyBound = true;
        if (vnd <= 20_000_000) dailyBoundOk = true;
        else dailyBoundExceeded = true;
      } else {
        hasPerTxBound = true;
        if (vnd <= 10_000_000) perTxBoundOk = true;
        else perTxBoundExceeded = true;
      }
    }
  }

  if (perTxBoundExceeded || dailyBoundExceeded) {
    return false;
  }
  // A daily <= 20M cap alone is insufficient without an explicit <= 10M per-transaction cap.
  if (!hasPerTxBound || !perTxBoundOk) {
    return false;
  }
  return !hasDailyBound || dailyBoundOk;
}
const LEGACY_300M_SRC = `(?<!\\d)(?<!\\d[.,_])${vndAmountSrc(300)}`;
const LEGACY_20M_SRC = `(?:(["']?(?:(?:vat)?cashless(?:Vat)?Threshold(?:Vnd)?|(?:vat_)?cashless_threshold(?:_vnd)?)["']?\\s*[:=]\\s*)|(?:>=\\s*|(?<![\\p{L}\\p{N}_])(?:invoices?\\s+of|under|from|từ|dưới)\\s+))(?<!\\d)(?<!\\d[.,_])(${vndAmountSrc(20)})`;

const DIRECT_PROHIBITION_PREFIX_RE =
  /(?:(?<![\p{L}\d])(?:nghiêm\s+cấm|cấm|không(?:\s+(?:được(?:\s+(?:phép|nhận|thu))?|cho\s+phép|hỗ\s+trợ|chấp\s+nhận|thực\s+hiện|áp\s+dụng|nhận|thu|có\s+tác\s+dụng|phải(?:\s+là)?(?:\s+thuốc)?|dùng(?:\s+để)?))?)(?:\s+(?:mọi\s+hình\s+thức|các\s+hình\s+thức|hình\s+thức|hành\s+vi|việc|thu|nhận|nhận\s+tiền|sử\s+dụng|dùng))?|(?<![A-Za-z0-9])(?:(?:do|does|did|must|should|shall|may|will|can)\s+not|cannot|don't|doesn't|mustn't|can't|won't|never|prohibit(?:s|ed|ing)?|forbid(?:s|den|ding)?|ban(?:s|ned|ning)?|not(?:\s+(?:intended\s+to|used\s+to|permitted\s+to|allowed\s+to|for))?)(?:\s+(?:any|all|forms\s+of|accept|accepting|allow|allowing|permit|permitting|use|using|rely\s+on|relying\s+on|receiving))?)\s*$/iu;

const CURATIVE_AD_BAN_CLAUSE_RE =
  /(?<![\p{L}\d])(?:nghiêm\s+cấm|cấm|không\s+được(?:\s+phép)?)\s+(?:quảng\s+cáo|ghi|công\s+bố|trình\s+bày|tuyên\s+bố|nêu)(?![\p{L}\d])|\b(?:prohibit(?:s|ed)?|forbid(?:s|den)?|ban(?:s|ned)?|(?:do|does|must|may)\s+not\s+(?:advertise|claim|market))\b/iu;

const TRAILING_PROHIBITION_OR_PENALTY_RE =
  /^\s*(?:(?:bị\s+(?:nghiêm\s+)?cấm|không\s+được(?:\s+(?:phép|chấp\s+nhận|áp\s+dụng))?(?=\s*$)|(?:sẽ\s+)?bị\s+(?:xử\s+)?phạt|là\s+vi\s+phạm)(?![\p{L}\d])|(?:is\s+(?:strictly\s+)?(?:prohibited|forbidden|banned|not\s+(?:allowed|permitted))|will\s+be\s+(?:penalized|fined|sanctioned)|is\s+(?:illegal|unlawful))\b)/iu;

function getFollowingClause(text, end, maxLookahead = 75) {
  const snippet = text.slice(end, Math.min(text.length, end + maxLookahead));
  const nextBreak = snippet.search(/[\n.;,]/);
  return nextBreak >= 0 ? snippet.slice(0, nextBreak) : snippet;
}

function isActionProhibitedOrPenalized(text, start, end) {
  const beforeClause = getPrecedingClause(text, start, 80);
  if (DIRECT_PROHIBITION_PREFIX_RE.test(beforeClause)) {
    return true;
  }
  const afterClause = getFollowingClause(text, end, 75);
  return TRAILING_PROHIBITION_OR_PENALTY_RE.test(afterClause);
}

function isCurativeClaimProhibitedInClause(text, start, end) {
  if (isPrecededByNegation(text, start) || isActionProhibitedOrPenalized(text, start, end)) {
    return true;
  }
  const beforeClause = getPrecedingClause(text, start, 95);
  if (/(?<![\p{L}\d])không\s+chỉ(?![\p{L}\d])|\bnot\s+only\b/iu.test(beforeClause)) {
    return false;
  }
  return CURATIVE_AD_BAN_CLAUSE_RE.test(beforeClause);
}

const ARTICLE_CLAUSE_REF_RE =
  /(?<![\p{L}\d])(?:điều|khoản|điểm|articles?|arts?\.?|clauses?|sections?)\s+\d+(?:[.,]\d+)?[a-z]?(?:\(\d+\))?(?![\p{L}\d])/iu;

function sliceAfterLastSentenceBreak(snippet) {
  const breakRe = /[\n;]|(?<!\b(?:art|arts|sec|cl|no))\.(?!\d)(?=\s|$)/gi;
  let lastIdx = -1;
  let m;
  while ((m = breakRe.exec(snippet)) !== null) {
    lastIdx = m.index;
  }
  return lastIdx >= 0 ? snippet.slice(lastIdx + 1) : snippet;
}

function sliceBeforeNextSentenceBreak(snippet) {
  const breakRe = /[\n;]|(?<!\b(?:art|arts|sec|cl|no))\.(?!\d)(?=\s|$)/gi;
  const m = breakRe.exec(snippet);
  return m ? snippet.slice(0, m.index) : snippet;
}

function hasAttachedArticleOrClauseRef(text, start, end) {
  const prefix = text.slice(Math.max(0, start - 65), start);
  const beforeClause = sliceAfterLastSentenceBreak(prefix);
  if (ARTICLE_CLAUSE_REF_RE.test(beforeClause)) {
    return true;
  }
  const suffix = text.slice(end, Math.min(text.length, end + 35));
  const afterClause = sliceBeforeNextSentenceBreak(suffix);
  return /^\s*(?:[,(]\s*)?(?:điều|khoản|điểm|articles?|arts?\.?|clauses?|sections?)\s+\d+(?:[.,]\d+)?[a-z]?(?:\(\d+\))?(?![\p{L}\d])/iu.test(
    afterClause
  );
}

/**
 * Returns the canonical offline TTHC fixture for `#545` codes (`2.002043`, `1.001193`, `1.004602`),
 * or `null` if unknown. Strips provincial suffixes like `.H26` to match base code.
 */
export function getCanonicalOfflineProcedure(rawCode) {
  if (typeof rawCode !== "string") return null;
  const trimmed = rawCode.trim().toUpperCase();
  const baseCode = trimmed.split(".").slice(0, 2).join(".");
  return CANONICAL_TTHC_FIXTURES[trimmed] ?? CANONICAL_TTHC_FIXTURES[baseCode] ?? null;
}

const NEGATED_ART53_TRANSITION_RE =
  /(?:không\s+(?:thuộc\s+(?:diện|trường\s+hợp)|được\s+(?:hưởng|áp\s+dụng)|áp\s+dụng)\s+(?:quy\s+định\s+)?chuyển\s+tiếp|hết\s+thời\s+hạn\s+chuyển\s+tiếp|(?:chưa|không)\s+(?:được\s+)?(?:xác\s+nhận|đăng\s+ký)|(?:(?:\b(?:not|never)|n't)\s+(?:yet\s+)?(?:been\s+)?(?:confirmed|registered)\b)|\b(?:unregistered|unconfirmed)\b|\b(?:not\s+(?:eligible\s+for|subject\s+to|covered\s+by)|no\s+longer\s+(?:under|in)|outside\s+(?:the\s+)?|excluded\s+from\s+(?:the\s+)?)(?:art(?:icle)?\.?\s*53\s+)?transition(?:al)?\b)/iu;

const ART53_PRE_CUTOVER_REG_RE =
  /(?:đã\s+(?:được\s+)?(?:xác\s+nhận|đăng\s+ký)[^.;\n]{0,50}trước\s+(?:ngày\s+)?(?:0?1\/0?7\/2026|0?1\s+tháng\s+0?7\s+năm\s+2026|2026-07-01)|(?:confirmed|registered)[^.;\n]{0,50}before\s+(?:2026-07-01|0?1\/0?7\/2026|july\s+1,?\s*2026))/iu;

const ART53_ATTACHED_TO_OLD_DECREE_RE =
  /(?:điều\s+53|\bart(?:icle)?\.?\s*53\b)\s+(?:(?:của|of)\s+)?(?:(?:nghị\s+định|decree)(?:\s+số|\s+no\.?)?\s+)?(?:52\/2013|85\/2021)/iu;

const ART53_END_DATE_RE =
  /(?:2027-06-30|30\/0?6\/2027|30\s+tháng\s+0?6\s+năm\s+2027)/iu;
const ART53_DECREE_248_RE = /\b248\/2026(?:\/n[đd]-cp)?\b|vn\/nd\/2026\/248-nd-cp\b/i;
const ART53_ARTICLE_RE = /(?:điều\s+53|\bart(?:icle)?\.?\s*53\b)/iu;
const ART53_TRANSITION_WORD_RE = /(?:chuyển\s+tiếp|\btransition(?:al)?\b)/iu;

const STATUTE_TYPE_PREFIX_SRC =
  "(?:nghị\\s+định|luật|thông\\s+tư|quyết\\s+định|decrees?|laws?|circulars?|decisions?)(?:\\s+số|\\s+nos?\\.?)?";
const STATUTE_DATE_ISSUER_SUFFIX_SRC =
  "(?:\\s+của\\s+(?:chính\\s+phủ|quốc\\s+hội))?(?:\\s+(?:ngày\\s+\\d{1,2}(?:\\/\\d{1,2}\\/|\\s+tháng\\s+\\d{1,2}\\s+năm\\s+)\\d{4}|dated\\s+[a-z0-9,/-]{4,24}))?(?:\\s+của\\s+(?:chính\\s+phủ|quốc\\s+hội))?";
const STATUTE_REF_TOKEN_SRC =
  "(?:\\d{1,4}\\/\\d{4}\\/[a-zđ0-9-]+|vn\\/[a-z0-9_-]+(?:\\/[a-z0-9_-]+){1,4})";
const STATUTE_LIST_SEP_SRC =
  "(?:\\s*,\\s*(?:và|and)\\s+|\\s*,\\s*|\\s+(?:và|and)\\s+|\\s*(?:\\(\\s*)?(?:(?:đã\\s+)?(?:được\\s+)?sửa\\s+đổi(?:\\s*,?\\s*bổ\\s+sung)?\\s+bởi|(?:as\\s+)?amended(?:\\s+and\\s+supplemented)?\\s+by)\\s+)";

const REPEAL_BEFORE_DIRECT_OBJ_RE = new RegExp(
  `(?<!(?:không|chưa|\\bnot|\\bnever|n't)\\s+)(?:thay\\s+thế(?:\\s+cho)?|bãi\\s+bỏ|\\breplac(?:es?|ed|ing)\\b|\\bsupersed(?:es?|ed|ing)\\b|\\brepeal(?:s|ed|ing)\\b)\\s+(?:(?:toàn\\s+bộ|các|the|former|old|prior|legacy)\\s+){0,3}(?:(?:${STATUTE_TYPE_PREFIX_SRC}\\s+)?${STATUTE_REF_TOKEN_SRC}${STATUTE_DATE_ISSUER_SUFFIX_SRC}(?:\\s*\\))?${STATUTE_LIST_SEP_SRC}){0,6}(?:${STATUTE_TYPE_PREFIX_SRC}\\s+)?$`,
  "iu"
);

const REPEAL_AFTER_SUBJECT_RE = new RegExp(
  `^${STATUTE_DATE_ISSUER_SUFFIX_SRC}(?:\\s*\\))?(?:${STATUTE_LIST_SEP_SRC}(?:${STATUTE_TYPE_PREFIX_SRC}\\s+)?${STATUTE_REF_TOKEN_SRC}${STATUTE_DATE_ISSUER_SUFFIX_SRC}(?:\\s*\\))?){0,6}(?:\\s*(?:về\\s+(?:(?!(?<![\\p{L}\\p{M}\\p{N}])(?:chưa|không|vẫn)(?![\\p{L}\\p{M}\\p{N}]))[^,;()]){2,45}|\\([^)]{1,60}\\)))?\\s*(?:\\(\\s*)?(?:(?:đã\\s+|sẽ\\s+)?hết\\s+hiệu\\s+lực|(?:đã\\s+|sẽ\\s+)?(?:được|bị)\\s+(?:bãi\\s+bỏ|thay\\s+thế|thay\\s+bằng)|(?:thay\\s+thế|bãi\\s+bỏ)\\s+bởi|(?:->|→)\\s*(?:${STATUTE_TYPE_PREFIX_SRC}\\s+)?${STATUTE_REF_TOKEN_SRC}|(?:is|are|was|were|has\\s+been|have\\s+been|will\\s+be)?\\s*(?:replaced\\s+by|superseded\\s+by|repealed(?:\\s+by)?|expired|no\\s+longer\\s+(?:in\\s+effect|effective|applicable)))`,
  "iu"
);

const HISTORICAL_STATUTE_CUE_RE =
  /(?:(?<![\p{L}\p{M}\p{N}])(?:trước\s+đây|cũ)(?![\p{L}\p{M}\p{N}])|\b(?:formerly|previously)\b)/iu;

const ACTIVE_OLD_STATUTE_USE_RE =
  /(?<![\p{L}\p{M}\p{N}])(?:vẫn|tiếp\s+tục|thay\s+vì|still|continue\s+to|continues\s+to|instead\s+of|rather\s+than)(?![\p{L}\p{M}\p{N}])/iu;

function isArt53TransitionClause(clause) {
  if (NEGATED_ART53_TRANSITION_RE.test(clause)) {
    return false;
  }
  if (ART53_PRE_CUTOVER_REG_RE.test(clause)) {
    return true;
  }
  const mentions248 = ART53_DECREE_248_RE.test(clause);
  const hasNonLegacyArt53 =
    ART53_ARTICLE_RE.test(clause) && !ART53_ATTACHED_TO_OLD_DECREE_RE.test(clause);
  if (mentions248 && (hasNonLegacyArt53 || ART53_TRANSITION_WORD_RE.test(clause))) {
    return true;
  }
  if (
    ART53_END_DATE_RE.test(clause) &&
    (ART53_TRANSITION_WORD_RE.test(clause) || mentions248 || hasNonLegacyArt53)
  ) {
    return true;
  }
  return false;
}

function normalizeInlineDelimiters(snippet) {
  return snippet
    .replace(/\]\([^)\n]{1,300}\)/g, "")
    .replace(/[`*_"'“”‘’\[\]]+/g, "");
}

function classifySupersededClauseContext(text, start, end, rule, effectiveDate) {
  const beforePart = sliceAfterLastSentenceBreak(text.slice(Math.max(0, start - 500), start));
  const afterPart = sliceBeforeNextSentenceBreak(text.slice(end, Math.min(text.length, end + 500)));
  const matched = text.slice(start, end);
  const clause = beforePart + matched + afterPart;
  const lowerClause = clause.toLowerCase();

  const beforeNorm = normalizeInlineDelimiters(beforePart);
  const afterNorm = normalizeInlineDelimiters(afterPart);
  const hasExplicitRepeal =
    REPEAL_BEFORE_DIRECT_OBJ_RE.test(beforeNorm) || REPEAL_AFTER_SUBJECT_RE.test(afterNorm);
  const mentionsReplacement =
    lowerClause.includes(rule.replacementDocNumber.toLowerCase()) ||
    lowerClause.includes(rule.replacementUri.toLowerCase()) ||
    (Boolean(rule.parentLawDocNumber) &&
      lowerClause.includes(rule.parentLawDocNumber.toLowerCase()));

  const hasArt53Cue = Boolean(rule.transitionUntil) && isArt53TransitionClause(clause);
  const isArt53TransitionNote = hasArt53Cue && effectiveDate <= rule.transitionUntil;
  const isExpiredArt53Transition =
    hasArt53Cue && effectiveDate > rule.transitionUntil && !hasExplicitRepeal;
  const isReplacementHistoryNote =
    !isExpiredArt53Transition &&
    (hasExplicitRepeal ||
      (mentionsReplacement &&
        HISTORICAL_STATUTE_CUE_RE.test(clause) &&
        !ACTIVE_OLD_STATUTE_USE_RE.test(clause)));

  return { isArt53TransitionNote, isReplacementHistoryNote };
}

const NON_PAYMENT_PLATFORM_RE =
  /(?:(?:không|chưa)\s+có\s+chức\s+năng\s+(?:đặt\s+hàng\s+(?:trực\s+tuyến\s+)?và\s+)?thanh\s+toán|(?:không|chưa)\s+tích\s+hợp\s+(?:chức\s+năng\s+)?thanh\s+toán|(?:không|chưa)\s+hỗ\s+trợ\s+thanh\s+toán(?!\s+(?:tiền\s+mặt|cod|bằng|qua|thẻ|trả\s+góp|quốc\s+tế))|(?:không|chưa)\s+có\s+(?:tính\s+năng|cổng)\s+thanh\s+toán|sàn\s+(?:tmđt\s+)?chỉ\s+niêm\s+yết|rao\s+vặt|(?:without|no|does\s+not\s+(?:have|provide|support|offer)|lacks?)\s+(?:online\s+)?(?:payment\s+(?:functionality|function|feature|capability|gateway)(?![\p{L}\p{M}\p{N}])|payment[\s-]+(?:intermediation|processing)(?![\p{L}\p{M}\p{N}])(?!\s+(?:fees?|charges?|costs?|receipts?|proof|records?)\b)(?:\s+(?:functionality|function|feature|capability|gateway))?)|non[- ]?payment\s+(?:listing\s+)?(?:e[- ]?commerce\s+)?(?:platform|marketplace)|listing[- ]only\s+(?:e[- ]?commerce\s+)?(?:platform|marketplace))/iu;

const PAYMENT_ENABLED_PLATFORM_CUE_RE =
  /(?:(?<!(?:không|chưa)\s+)có\s+chức\s+năng\s+(?:đặt\s+hàng\s+(?:trực\s+tuyến\s+)?và\s+)?thanh\s+toán|(?<![\p{L}\p{M}\p{N}])(?<!non[- ]?)payment[- ]enabled(?![\p{L}\p{M}\p{N}])|(?<![\p{L}\p{M}\p{N}])with\s+(?:online\s+)?payment\s+(?:functionality|function|intermediation)(?![\p{L}\p{M}\p{N}]))/iu;

const CONTRAST_SPLIT_RE =
  /(?<![\p{L}\p{M}\p{N}])(?:while|whereas|but|however|(?<!(?:không|chưa)\s+)còn|nhưng|trong\s+khi)(?![\p{L}\p{M}\p{N}])/giu;

const NAMED_MARKETPLACE_BRAND_RE =
  /(?<![\p{L}\p{M}\p{N}])(?:shopee|tiktok\s+shop|lazada|tiki|sendo)(?![\p{L}\p{M}\p{N}])/iu;

const NAMED_PLATFORM_LABEL_RE =
  /(?<![\p{L}\p{M}\p{N}])(?:[Ss][aà]n|[Nn][eề]n\s+t[aả]ng|[Pp]latform)\s+(?!TM[ĐD]T(?![\p{L}\p{M}\p{N}]))[A-Z0-9][\p{L}\p{N}_-]*(?![\p{L}\p{M}\p{N}])/u;

function extractNamedPlatforms(snippet) {
  const names = new Set();
  const brandRe = new RegExp(NAMED_MARKETPLACE_BRAND_RE.source, "giu");
  const labelRe = new RegExp(NAMED_PLATFORM_LABEL_RE.source, "gu");
  const normalizePlatformKey = (raw) => {
    const cleaned = raw
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase()
      .replace(/^(?:s[aà]n|n[eề]n\s+t[aả]ng|platform)\s+/u, "");
    return cleaned === "tiktok shop" ? "tiktok" : cleaned;
  };
  for (const bm of snippet.matchAll(brandRe)) {
    names.add(normalizePlatformKey(bm[0]));
  }
  for (const lm of snippet.matchAll(labelRe)) {
    names.add(normalizePlatformKey(lm[0]));
  }
  return names;
}

const RETIRED_20M_AFTER_RE =
  /(?:no\s+longer\s+(?:applies?|valid|in\s+effect|used|enforced|applicable)\b|(?:is|was|has\s+been)\s+(?:replaced|superseded|retired|abolished|reduced|lowered|repealed|eliminated)\b|(?:reduced|lowered|cut|changed|updated)\s+to\s+(?:5\s*(?:million|m\b|triệu)|5[.,]000[.,]000)|không\s+còn\s+(?:áp\s+dụng|hiệu\s+lực)(?![\p{L}\p{M}\p{N}])|đã\s+(?:hết\s+hiệu\s+lực|(?:bị|được)\s+(?:bãi\s+bỏ|thay\s+thế))(?![\p{L}\p{M}\p{N}])|(?:đã\s+(?:(?:bị|được)\s+)?)?(?:giảm|hạ|xuống|thành)\s+(?:(?:xuống|còn)\s+)?(?:mức\s+)?(?:5\s*(?:triệu|tr|million|m\b)|5[.,]000[.,]000))/iu;

const RETIRED_20M_BEFORE_RE =
  /(?:no\s+longer\s+(?:uses?|applies?|enforces?)\b|replaced\s+(?:the\s+)?(?:old|former|legacy|previous)?\s*(?:20|vat|cashless|threshold)|supersedes?\s+(?:the\s+)?(?:old|former|legacy|previous)?\s*(?:20|vat|cashless|threshold)|retired\s+(?:the\s+)?(?:old|former|legacy|previous)?\s*(?:20|vat|cashless|threshold)|abolished\s+(?:the\s+)?(?:old|former|legacy|previous)?\s*(?:20|vat|cashless|threshold)|không\s+còn\s+áp\s+dụng(?![\p{L}\p{M}\p{N}])|bãi\s+bỏ\s+(?:ngưỡng|mức)(?![\p{L}\p{M}\p{N}])|thay\s+thế\s+(?:ngưỡng|mức)(?![\p{L}\p{M}\p{N}])|(?:giảm|hạ)\s+(?:(?:ngưỡng|mức)[^.;,\n]{0,40}?)?từ\s+(?:mức\s+)?$)/iu;

const RETIRED_20M_ADJECTIVE_RE =
  /(?:\b(?:former|old|legacy|previous|obsolete|retired|superseded|outdated)\b|(?<![\p{L}\p{N}])(?:cũ|trước\s+đây)(?![\p{L}\p{N}]))/iu;

const ACTIVE_USE_OLD_20M_RE =
  /(?<![\p{L}\p{M}\p{N}])(?:still|continue\s+to|continues\s+to|keep\s+using|vẫn|tiếp\s+tục)(?![\p{L}\p{M}\p{N}])/iu;

const REJECT_5M_CUE_RE = new RegExp(
  `(?:\\b(?:instead\\s+of|rather\\s+than)\\b|thay\\s+vì)[^.;\\n]{0,35}${vndAmountSrc(5)}`,
  "iu"
);

const AMOUNT_5M_RE = new RegExp(`(?<!\\d)(?<!\\d[.,_])${vndAmountSrc(5)}`, "iu");

/**
 * Looks up a superseded statute rule by either document number or Canonical URI.
 */
export function findSupersededStatuteRule(token, asOfDate = formatVietnamIsoDate()) {
  if (typeof token !== "string" || !token.trim()) return null;
  const effectiveDate = isValidIsoDate(asOfDate) ? asOfDate : formatVietnamIsoDate();
  const cleaned = token.trim();
  const lower = cleaned.toLowerCase();

  for (const rule of SUPERSEDED_STATUTE_RULES) {
    if (effectiveDate < rule.expiredOn) continue;
    if (rule.oldUris.some((u) => lower === u || lower.startsWith(`${u}/`))) {
      return rule;
    }
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(cleaned)) {
      return rule;
    }
  }
  return null;
}

/**
 * Looks up a current operative 2026-07-01 Tax Administration / E-Commerce statute
 * (`108/2025/QH15`, `252/2026/NĐ-CP`, `122/2025/QH15`, `248/2026/NĐ-CP`) by doc number or URI.
 */
export function findOperative2026Statute(token, asOfDate = formatVietnamIsoDate()) {
  if (typeof token !== "string" || !token.trim()) return null;
  const effectiveDate = isValidIsoDate(asOfDate) ? asOfDate : formatVietnamIsoDate();
  const cleaned = token.trim();
  const lower = cleaned.toLowerCase();

  for (const entry of OPERATIVE_2026_TAX_ECOMMERCE_STATUTES) {
    if (effectiveDate < entry.effectiveFrom) continue;
    if (entry.uris.some((u) => lower === u || lower.startsWith(`${u}/`))) {
      return entry;
    }
    entry.pattern.lastIndex = 0;
    if (entry.pattern.test(cleaned)) {
      return entry;
    }
  }
  return null;
}

/**
 * Scans a document (Markdown, plaintext, TypeScript/JavaScript, JSON, YAML) for:
 * 1. Superseded Vietnamese statutes (point-in-time `asOfDate` aware)
 * 2. Non-URI VBHN (Văn bản hợp nhất) text references
 * 3. 4 Vietnam enterprise vertical compliance risks (Real Estate, FinTech/AML, Healthcare/Cosmetics, E-Commerce Tax)
 *
 * Returns an array of structured findings with 0-based line/character ranges and Quick-Fix edits.
 */
export function analyzeComplianceDocument(
  text,
  { asOfDate = formatVietnamIsoDate(), canonicalUriRanges = [], languageId = "markdown" } = {}
) {
  if (typeof text !== "string" || text.length === 0) {
    return [];
  }
  const effectiveDate = isValidIsoDate(asOfDate) ? asOfDate : formatVietnamIsoDate();
  const isProseLanguage = languageId === "markdown" || languageId === "plaintext";
  const getLineCol = buildLineIndex(text);
  const findings = [];

  const pushFinding = ({
    code,
    severity,
    vertical,
    message,
    start,
    end,
    statute = "",
    quickFix = null,
  }) => {
    const startPos = getLineCol(start);
    const endPos = getLineCol(end);
    findings.push({
      code,
      severity, // "error" | "warning" | "information"
      vertical,
      message,
      statute,
      start,
      end,
      line: startPos.line,
      character: startPos.character,
      endLine: endPos.line,
      endCharacter: endPos.character,
      quickFix,
    });
  };

  // -------------------------------------------------------------------------
  // 1. Superseded Vietnam statutes (doc numbers + Canonical URIs)
  // -------------------------------------------------------------------------
  for (const rule of SUPERSEDED_STATUTE_RULES) {
    if (effectiveDate < rule.expiredOn) {
      continue;
    }
    // 1a. Text document numbers (skip ranges already inside a Canonical URI)
    const re = new RegExp(rule.pattern.source, "gi");
    let match;
    while ((match = re.exec(text)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (overlapsAny(start, end, canonicalUriRanges)) {
        continue;
      }
      const hasProvisionRef = hasAttachedArticleOrClauseRef(text, start, end);
      const afterDocNum = text.slice(end, Math.min(text.length, end + 90));
      const hasAttachedIssueDate =
        /^\s*(?:(?:của\s+(?:Chính\s+phủ|Quốc\s+hội|Thủ\s+tướng(?:\s+Chính\s+phủ)?|Bộ\s+[\p{L}\s]{2,35}|Ngân\s+hàng\s+Nhà\s+nước(?:\s+Việt\s+Nam)?)\s+)?ngày\s+\d{1,2}(?:\/\d{1,2}\/|\s+tháng\s+\d{1,2}\s+năm\s+)\d{4}|dated\s+[A-Za-z0-9, /.-]{4,24}|\(\s*(?:\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})\s*\))/iu.test(
          afterDocNum
        );
      const { isArt53TransitionNote, isReplacementHistoryNote } = classifySupersededClauseContext(
        text,
        start,
        end,
        rule,
        effectiveDate
      );

      const oldDocType = rule.oldUris[0]?.split("/")[1] ?? "";
      const newDocType = rule.replacementUri.split("/")[1] ?? "";
      const docTypeChanged = Boolean(oldDocType && newDocType && oldDocType !== newDocType);

      let quickFix = null;
      if (
        !hasProvisionRef &&
        !hasAttachedIssueDate &&
        !isReplacementHistoryNote &&
        !isArt53TransitionNote
      ) {
        let qfStart = start;
        let qfReplacement = rule.replacementDocNumber;
        if (docTypeChanged && oldDocType === "nd" && newDocType === "luat") {
          const beforeDocNum = text.slice(Math.max(0, start - 24), start);
          const viDecreePrefix = /(?<![\p{L}\d])Nghị\s+định(?:\s+số)?\s+$/iu.exec(beforeDocNum);
          const enDecreePrefix = /(?<![A-Za-z0-9])Decree(?:\s+No\.?)?\s+$/i.exec(beforeDocNum);
          if (viDecreePrefix) {
            qfStart = start - viDecreePrefix[0].length;
            qfReplacement = rule.implementingDocNumber
              ? `Luật ${rule.replacementDocNumber} và Nghị định ${rule.implementingDocNumber}`
              : `Luật ${rule.replacementDocNumber}`;
          } else if (enDecreePrefix) {
            qfStart = start - enDecreePrefix[0].length;
            qfReplacement = rule.implementingDocNumber
              ? `Law ${rule.replacementDocNumber} and Decree ${rule.implementingDocNumber}`
              : `Law ${rule.replacementDocNumber}`;
          }
        }
        quickFix = {
          title: `Replace superseded ${match[0]} with ${qfReplacement}`,
          replacement: qfReplacement,
          start: qfStart,
          end,
        };
      }

      pushFinding({
        code: "SUPERSEDED_STATUTE",
        severity: isReplacementHistoryNote || isArt53TransitionNote ? "information" : "error",
        vertical: rule.vertical,
        statute: rule.replacementDocNumber,
        message: isArt53TransitionNote
          ? `Transitional reference to "${match[0]}" under Art. 53 of Decree ${rule.replacementDocNumber} (valid through ${rule.transitionUntil} for platforms confirmed/registered before ${rule.expiredOn}; otherwise governed by Law ${rule.parentLawDocNumber} & Decree ${rule.replacementDocNumber}).`
          : isReplacementHistoryNote
            ? `Historical reference to superseded statute "${match[0]}" (replaced by ${rule.parentLawDocNumber ? `${rule.parentLawDocNumber} & ` : ""}${rule.replacementDocNumber} on ${rule.expiredOn}).`
            : hasProvisionRef
              ? `${rule.reason} Review corresponding provision in "${rule.replacementDocNumber}" (${rule.replacementUri}) — article/clause numbering does not carry over automatically.`
              : hasAttachedIssueDate
                ? `${rule.reason} Update citation and issue date to "${rule.replacementDocNumber}" (${rule.replacementUri}).`
                : `${rule.reason} Replace "${match[0]}" with "${rule.replacementDocNumber}" (${rule.replacementUri}).`,
        start,
        end,
        quickFix,
      });
    }

    // 1b. Canonical URI matches for superseded statutes
    for (const uriRange of canonicalUriRanges) {
      const lowerUri = String(uriRange.uri || "").toLowerCase();
      const matchedOldUri = rule.oldUris.find(
        (oldUri) => lowerUri === oldUri || lowerUri.startsWith(`${oldUri}/`)
      );
      if (matchedOldUri) {
        const suffix = lowerUri.slice(matchedOldUri.length);
        const isDocumentLevel = suffix.length === 0;
        const hasSurroundingProvisionRef = hasAttachedArticleOrClauseRef(
          text,
          uriRange.start,
          uriRange.end
        );
        const {
          isArt53TransitionNote: isUriArt53Transition,
          isReplacementHistoryNote: isUriHistoryNote,
        } = classifySupersededClauseContext(text, uriRange.start, uriRange.end, rule, effectiveDate);
        const canAutoFix =
          isDocumentLevel &&
          !hasSurroundingProvisionRef &&
          !isUriHistoryNote &&
          !isUriArt53Transition;
        pushFinding({
          code: "SUPERSEDED_STATUTE",
          severity: isUriHistoryNote || isUriArt53Transition ? "information" : "error",
          vertical: rule.vertical,
          statute: rule.replacementDocNumber,
          message: isUriArt53Transition
            ? `Transitional Canonical URI "${uriRange.uri}" under Art. 53 of Decree ${rule.replacementDocNumber} (valid through ${rule.transitionUntil} for platforms confirmed/registered before ${rule.expiredOn}).`
            : isUriHistoryNote
              ? `Historical reference to superseded Canonical URI "${uriRange.uri}" (replaced by ${rule.replacementUri} on ${rule.expiredOn}).`
              : canAutoFix
                ? `${rule.reason} Replace Canonical URI "${uriRange.uri}" with "${rule.replacementUri}".`
                : `${rule.reason} Review corresponding provision in "${rule.replacementUri}" (article/clause numbering does not carry over automatically).`,
          start: uriRange.start,
          end: uriRange.end,
          quickFix: canAutoFix
            ? {
                title: `Replace superseded URI with ${rule.replacementUri}`,
                replacement: rule.replacementUri,
                start: uriRange.start,
                end: uriRange.end,
              }
            : null,
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // 2. Non-URI VBHN text references (e.g. `04/VBHN-VPQH`, `05/VBHN-NHNN`)
  // -------------------------------------------------------------------------
  const vbhnTextRe = /\b\d{1,4}\/VBHN-[\p{L}\d-]+\b/gu;
  let vbhnMatch;
  while ((vbhnMatch = vbhnTextRe.exec(text)) !== null) {
    const start = vbhnMatch.index;
    const end = start + vbhnMatch[0].length;
    if (overlapsAny(start, end, canonicalUriRanges)) {
      continue;
    }
    const alreadyAnnotated = /^\s*\(\s*non-operative\s+VBHN\b/i.test(text.slice(end, end + 60));
    pushFinding({
      code: "CONSOLIDATED_VBHN_NOTICE",
      severity: "information",
      vertical: "core-statutes",
      statute: "VBHN",
      message: `Consolidated VBHN text (${vbhnMatch[0]}): ${VBHN_WARNING.en}`,
      start,
      end,
      quickFix: alreadyAnnotated
        ? null
        : {
            title: `Annotate ${vbhnMatch[0]} as non-operative VBHN reference`,
            replacement: `${vbhnMatch[0]} (non-operative VBHN; verify operative primary statute)`,
            start,
            end,
          },
    });
  }

  // -------------------------------------------------------------------------
  // 3. Vertical 1 — Real Estate (Law 31/2024/QH15, 27/2023/QH15, 29/2023/QH15)
  // -------------------------------------------------------------------------
  if (effectiveDate >= "2024-08-01") {
    const hasRealEstateContext =
      /(?:hình thành trong tương lai|off[-_\s]?plan|bất động sản|căn hộ|nhà ở|real[-_\s]?estate|chủ đầu tư|(?<![\d/])(?:29\/2023|66\/2014|31\/2024|45\/2013|27\/2023|65\/2014)\/QH1[35])/i.test(
        text
      );

    if (hasRealEstateContext) {
      // 3a. >5% off-plan deposit cap (Art. 23(5) Law 29/2023/QH15)
      const depositPatterns = [
        {
          re: /(?<![\p{L}\p{N}_$])["']?(?:offPlanDepositPct|off_plan_deposit_pct)["']?\s*[:=]\s*(\d+(?:[.,]\d+)?)(?![\d_.,eE]|\s*[/*+-])/gu,
          requiresNearbyOffPlan: false,
        },
        {
          re: /(?:tiền\s+đặt\s+cọc|đặt\s+cọc|off[-_\s]?plan\s+deposit|deposit\s+rate|deposit)\s*(?:[:=]|là|of|at|tối\s+đa)?\s*(\d+(?:[.,]\d+)?)\s*%/gi,
          requiresNearbyOffPlan: true,
          proseProhibitionCheck: true,
        },
        {
          re: /(?<![\p{L}\p{N}_$])["']?(?:depositPercent|deposit_percent|depositPct)["']?\s*[:=]\s*(\d+(?:[.,]\d+)?)(?![\d_.,eE]|\s*[/*+-])/gu,
          requiresNearbyOffPlan: true,
        },
      ];
      for (const { re: depRe, requiresNearbyOffPlan, proseProhibitionCheck } of depositPatterns) {
        let depMatch;
        while ((depMatch = depRe.exec(text)) !== null) {
          const pct = Number(depMatch[1].replace(",", "."));
          if (Number.isFinite(pct) && pct > 5 && pct <= 100) {
            const fullMatch = depMatch[0];
            if (
              proseProhibitionCheck &&
              isActionProhibitedOrPenalized(text, depMatch.index, depMatch.index + fullMatch.length)
            ) {
              continue;
            }
            if (requiresNearbyOffPlan) {
              const localWindow = text.slice(
                Math.max(0, depMatch.index - 220),
                Math.min(text.length, depMatch.index + fullMatch.length + 140)
              );
              if (!/(?:hình\s+thành\s+trong\s+tương\s+lai|off[-_\s]?plan)/i.test(localWindow)) {
                continue;
              }
            }
            const numOffsetInMatch = fullMatch.lastIndexOf(depMatch[1]);
            const numStart = depMatch.index + numOffsetInMatch;
            const numEnd = numStart + depMatch[1].length;
            pushFinding({
              code: "RE_OFFPLAN_DEPOSIT_CAP_EXCEEDED",
              severity: "error",
              vertical: "real-estate",
              statute: "29/2023/QH15 (Art. 23(5))",
              message: `Off-plan housing deposit of ${pct}% exceeds the statutory 5% maximum under Art. 23(5) Real Estate Business Law 29/2023/QH15.`,
              start: depMatch.index,
              end: depMatch.index + fullMatch.length,
              quickFix: {
                title: "Cap off-plan deposit to statutory 5% maximum (Art. 23(5) Law 29/2023/QH15)",
                replacement: "5",
                start: numStart,
                end: numEnd,
              },
            });
          }
        }
      }

      // 3b. Enterprise cash payment prohibited (Art. 48 Law 29/2023/QH15)
      const reCashPatterns = [
        {
          re: /thanh\s+toán\s+(?:bằng\s+)?tiền\s+mặt/gi,
          proseNegationCheck: true,
          replacement: "thanh toán không dùng tiền mặt qua tài khoản ngân hàng (Điều 48 Luật 29/2023/QH15)",
          title: "Replace real-estate cash payment with mandatory bank transfer (Art. 48 Law 29/2023/QH15)",
        },
        {
          re: /(?<![\p{L}\p{N}_$])(?:accept|allow)\s+cash\s+payments?(?![\p{L}\p{N}_])/giu,
          proseNegationCheck: true,
          replacement: "require non-cash bank transfer payment (Art. 48 Law 29/2023/QH15)",
          title: "Replace cash payment with mandatory bank transfer (Art. 48 Law 29/2023/QH15)",
        },
        {
          re: /(?<![\p{L}\p{N}_$])(["']?(?:allowCashPayment|allow_cash_payment)["']?\s*[:=]\s*)true\b/gu,
          replacement: null,
          useBooleanFalse: true,
          title: "Disable enterprise cash payment (Art. 48 Law 29/2023/QH15)",
        },
        {
          re: /(?<![\p{L}\p{N}_$])(["']?(?:paymentMethod|payment_method)["']?\s*[:=]\s*)(["'])cash\2/giu,
          replacement: null,
          title: 'Switch real-estate enterprise payment method to "bank_transfer" (Art. 48 Law 29/2023/QH15)',
        },
        ...(languageId === "yaml"
          ? [
              {
                re: /(?<![\p{L}\p{N}_$])((?:paymentMethod|payment_method)\s*:\s*)cash\b/giu,
                replacement: null,
                unquotedBankTransfer: true,
                title: "Switch YAML real-estate payment method to bank_transfer (Art. 48 Law 29/2023/QH15)",
              },
            ]
          : []),
      ];
      for (const item of reCashPatterns) {
        let m;
        while ((m = item.re.exec(text)) !== null) {
          const start = m.index;
          const end = start + m[0].length;
          if (item.proseNegationCheck && isActionProhibitedOrPenalized(text, start, end)) {
            continue;
          }
          const replacement =
            item.replacement ??
            (item.useBooleanFalse
              ? `${m[1]}false`
              : item.unquotedBankTransfer
                ? `${m[1]}bank_transfer`
                : `${m[1]}${m[2]}bank_transfer${m[2]}`);
          pushFinding({
            code: "RE_ENTERPRISE_CASH_PAYMENT",
            severity: "error",
            vertical: "real-estate",
            statute: "29/2023/QH15 (Art. 48)",
            message:
              "Real estate business enterprises must receive and make transaction payments via credit institution accounts (Art. 48 Law 29/2023/QH15); cash payments are non-compliant.",
            start,
            end,
            quickFix: {
              title: item.title,
              replacement,
              start,
              end,
            },
          });
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 4. Vertical 2 — FinTech / AML & Cashless Payments
  //    (14/2022/QH15, 11/2023/QĐ-TTg, 52/2024/NĐ-CP, 2345/QĐ-NHNN, 17/2024 & 50/2024/TT-NHNN)
  // -------------------------------------------------------------------------
  const hasFintechAmlContext =
    /(?:anti[-_\s]?money\s+laundering|\baml\b|rửa\s+tiền|large[-_\s]?value\s+(?:transaction|reporting)|suspicious\s+transaction\s+report|báo\s+cáo\s+giao\s+dịch|trung\s+gian\s+thanh\s+toán|payment\s+intermediary|e[-_\s]?wallet|ví\s+điện\s+tử|(?<![\d/])(?:52\/2024|101\/2012)\/N[ĐD]-CP|(?<![\d/])14\/2022\/QH15|(?<![\d/])11\/2023\/Q[ĐD]-TTg|(?<![\d/])2345\/Q[ĐD]-NHNN|(?<![\d/])(?:50|17)\/2024\/TT-NHNN)/i.test(
      text
    );

  if (hasFintechAmlContext) {
    // 4a. Legacy 300M VND AML LVR threshold or missing 400M VND LVR/STR check
    if (effectiveDate >= "2023-12-01") {
      const legacy300Re = new RegExp(LEGACY_300M_SRC, "giu");
      let foundLegacy300 = false;
      let m;
      while ((m = legacy300Re.exec(text)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        const localWindow = text.slice(
          Math.max(0, start - 120),
          Math.min(text.length, end + 80)
        );
        const hasThresholdOrReportContext =
          /(?:threshold|ngưỡng|mức\s+(?:giá\s+trị|giao\s+dịch)|report(?:ing|ed|s)?|báo\s+cáo|large[-_\s]?value|giá\s+trị\s+lớn|\b(?:AML|LVR)\b|rửa\s+tiền|11\/2023|20\/2013|14\/2022|07\/2012)/i.test(
            localWindow
          );
        const isNonThresholdMoney =
          /(?:vốn\s+điều\s+lệ|charter\s+capital|mức\s+phạt|phạt\s+tiền|administrative\s+fine|penalty)/i.test(
            localWindow
          ) && !/(?:threshold|ngưỡng|large[-_\s]?value|giá\s+trị\s+lớn|lvr|báo\s+cáo\s+giao\s+dịch)/i.test(localWindow);
        if (!hasThresholdOrReportContext || isNonThresholdMoney) {
          continue;
        }
        const after300 = text.slice(end, Math.min(text.length, end + 60));
        if (TRANSITION_TO_400M_RE.test(after300)) {
          continue;
        }
        foundLegacy300 = true;
        const replacement = m[0].replace(/^300/, "400");
        pushFinding({
          code: "FINTECH_AML_LEGACY_THRESHOLD",
          severity: "error",
          vertical: "fintech-aml",
          statute: "11/2023/QĐ-TTg & 14/2022/QH15 (Art. 25)",
          message:
            "Outdated 300,000,000 VND AML large-value reporting threshold: Decision 11/2023/QĐ-TTg (effective 2023-12-01) raised the mandatory LVR threshold to 400,000,000 VND (and Art. 26 Law 14/2022/QH15 requires STR reporting).",
          start,
          end,
          quickFix: {
            title: "Update AML LVR threshold to 400,000,000 VND (Decision 11/2023/QĐ-TTg)",
            replacement,
            start,
            end,
          },
        });
      }

      const mentionsAmlMonitoring =
        /(?:anti[-_\s]?money\s+laundering|rửa\s+tiền|large[-_\s]?value\s+(?:transaction|reporting)|suspicious\s+transaction\s+report|báo\s+cáo\s+giao\s+dịch)/i.exec(
          text
        ) ?? /\b(?:AML|STR|LVR)\b/.exec(text);
      const has400M = AMOUNT_400M_RE.test(text);
      if (!foundLegacy300 && mentionsAmlMonitoring && !has400M) {
        const start = mentionsAmlMonitoring.index;
        const end = start + mentionsAmlMonitoring[0].length;
        pushFinding({
          code: "FINTECH_AML_LEGACY_THRESHOLD",
          severity: "warning",
          vertical: "fintech-aml",
          statute: "11/2023/QĐ-TTg & 14/2022/QH15",
          message:
            "AML policy/config does not specify the mandatory 400,000,000 VND large-value transaction report (LVR) threshold (Decision 11/2023/QĐ-TTg) or suspicious transaction reporting (STR, Law 14/2022/QH15).",
          start,
          end,
          quickFix: isProseLanguage
            ? {
                title: "Add 400,000,000 VND LVR & STR reporting requirement (Decision 11/2023/QĐ-TTg)",
                replacement: `${mentionsAmlMonitoring[0]} (LVR >= 400,000,000 VND per Decision 11/2023/QĐ-TTg; STR per Law 14/2022/QH15)`,
                start,
                end,
              }
            : null,
        });
      }
    }

    // 4b. Missing 10M single / 20M daily biometric authentication check (2345/QĐ-NHNN, 17/2024 & 50/2024/TT-NHNN)
    if (effectiveDate >= "2024-07-01") {
      const bioBypassPatterns = [
        {
          re: /SMS\s+OTP\s+only(?:\s+without\s+(?:mandatory\s+)?biometric(?:\s+verification)?)?/gi,
          proseLowValueCheck: true,
          replacement:
            "mandatory biometric authentication for transfers > 10,000,000 VND/tx or > 20,000,000 VND/day (SBV Decision 2345/QĐ-NHNN, Circular 17/2024/TT-NHNN & Circular 50/2024/TT-NHNN)",
          title: "Require 10M/20M VND SBV biometric authentication instead of SMS OTP only",
        },
        {
          re: /không\s+(?:cần|yêu\s+cầu)\s+(?:xác\s+thực\s+)?sinh\s+trắc\s+học/gi,
          proseLowValueCheck: true,
          replacement:
            "bắt buộc xác thực sinh trắc học cho giao dịch > 10.000.000 đồng/lần hoặc > 20.000.000 đồng/ngày (QĐ 2345/QĐ-NHNN, TT 17/2024 & TT 50/2024/TT-NHNN)",
          title: "Enforce 10M/20M VND SBV biometric authentication",
        },
        {
          re: /(["']?(?:requireBiometric|biometricRequired|biometricEnabled|require_biometric|biometric_enabled)["']?\s*[:=]\s*)false\b/g,
          replacement: null,
          title: "Enable SBV 10M/20M VND biometric authentication (set true)",
        },
      ];
      let foundBioBypass = false;
      for (const item of bioBypassPatterns) {
        let m;
        while ((m = item.re.exec(text)) !== null) {
          const start = m.index;
          const end = start + m[0].length;
          if (item.proseLowValueCheck) {
            if (isActionProhibitedOrPenalized(text, start, end)) {
              continue;
            }
            const localClause =
              sliceAfterLastSentenceBreak(text.slice(Math.max(0, start - 90), start)) +
              sliceBeforeNextSentenceBreak(text.slice(end, Math.min(text.length, end + 90)));
            if (isClauseWithinBiometricThreshold(localClause)) {
              continue;
            }
          }
          foundBioBypass = true;
          const replacement = item.replacement ?? `${m[1]}true`;
          pushFinding({
            code: "FINTECH_BIOMETRIC_AUTH_MISSING",
            severity: "error",
            vertical: "fintech-aml",
            statute: "2345/QĐ-NHNN, 17/2024/TT-NHNN & 50/2024/TT-NHNN",
            message:
              "Electronic transfers exceeding 10,000,000 VND per transaction or 20,000,000 VND cumulative per day require SBV biometric authentication (Decision 2345/QĐ-NHNN, Circular 17/2024/TT-NHNN & Circular 50/2024/TT-NHNN).",
            start,
            end,
            quickFix: {
              title: item.title,
              replacement,
              start,
              end,
            },
          });
        }
      }

      const transferTriggerRe =
        /(?:electronic\s+transfer|retail\s+transfer|chuyển\s+khoản\s+điện\s+tử|giao\s+dịch\s+điện\s+tử|e[-_\s]?wallet\s+transfer|disbursement)/gi;
      let transferTrigger = null;
      let tMatch;
      while ((tMatch = transferTriggerRe.exec(text)) !== null) {
        if (/^giao\s+dịch\s+điện\s+tử$/i.test(tMatch[0])) {
          const before = text.slice(Math.max(0, tMatch.index - 12), tMatch.index);
          if (/(?<![\p{L}\d])luật\s+$/iu.test(before)) {
            continue;
          }
        }
        transferTrigger = tMatch;
        break;
      }
      const has10M = AMOUNT_10M_RE.test(text);
      const has20M = AMOUNT_20M_RE.test(text);
      const hasBioKeyword = /(?:biometric|sinh\s+trắc\s+học)/i.test(text);
      if (!foundBioBypass && transferTrigger && !(has10M && has20M && hasBioKeyword)) {
        const start = transferTrigger.index;
        const end = start + transferTrigger[0].length;
        pushFinding({
          code: "FINTECH_BIOMETRIC_AUTH_MISSING",
          severity: "warning",
          vertical: "fintech-aml",
          statute: "2345/QĐ-NHNN, 17/2024/TT-NHNN & 50/2024/TT-NHNN",
          message:
            "Electronic transfer section is missing explicit SBV biometric thresholds (> 10,000,000 VND single / > 20,000,000 VND daily cumulative).",
          start,
          end,
          quickFix: isProseLanguage
            ? {
                title: "Append SBV 10M/20M VND biometric authentication requirement",
                replacement: `${transferTrigger[0]} (requires biometric verification > 10,000,000 VND/tx or > 20,000,000 VND/day per Circular 50/2024/TT-NHNN & 17/2024/TT-NHNN)`,
                start,
                end,
              }
            : null,
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // 5. Vertical 3 — Healthcare / Cosmetics / Health Supplements
  //    (06/2011/TT-BYT, 15/2018/NĐ-CP Art. 27, 16/2012/QH13, 98/2021/NĐ-CP)
  // -------------------------------------------------------------------------
  const hasHealthcareCosmeticsContext =
    /(?:thực\s+phẩm\s+bảo\s+vệ\s+sức\s+khỏe|\btpbvsk\b|thực\s+phẩm\s+chức\s+năng|mỹ\s+phẩm|cosmetic|health[-_\s]?supplement|functional[-_\s]?food|06\/2011\/TT-BYT|15\/2018\/N[ĐD]-CP|98\/2021\/N[ĐD]-CP|trang\s+thiết\s+bị\s+y\s+tế)/i.test(
      text
    );

  if (hasHealthcareCosmeticsContext) {
    // Exclude matches inside the exact mandatory Art. 27 disclaimer text
    // and statutory healthcare law titles ("Luật Khám bệnh, chữa bệnh").
    const disclaimerRanges = [];
    const disclaimerRe =
      /thực\s+phẩm\s+này\s+không\s+phải\s+là\s+thuốc(?:\s*,\s*(?:và\s+)?|\s+và\s+)không\s+có\s+tác\s+dụng\s+thay\s+thế\s+thuốc\s+chữa\s+bệnh/gi;
    let dMatch;
    while ((dMatch = disclaimerRe.exec(text)) !== null) {
      disclaimerRanges.push({ start: dMatch.index, end: dMatch.index + dMatch[0].length });
    }
    const exemptCurativeRanges = [...disclaimerRanges];
    const statutoryHealthcareTitleRe =
      /khám(?:\s+bệnh)?\s*(?:,\s*|\s+)(?:và\s+)?chữa\s+bệnh/giu;
    let titleMatch;
    while ((titleMatch = statutoryHealthcareTitleRe.exec(text)) !== null) {
      exemptCurativeRanges.push({
        start: titleMatch.index,
        end: titleMatch.index + titleMatch[0].length,
      });
    }

    // 5a. Prohibited curative / medical / drug-replacement claims
    const curativePatterns = [
      {
        re: /(?<![\p{L}\p{N}])(?:tác\s+dụng\s+như\s+thuốc(?:\s+chữa\s+bệnh)?|thay\s+thế\s+thuốc\s+chữa\s+bệnh|điều\s+trị\s+dứt\s+điểm|(?:điều\s+|chữa\s+)?trị\s+khỏi|chữa\s+bệnh)(?![\p{L}\p{N}])/giu,
        checkNeutralMedicineNoun: true,
        replacement: "hỗ trợ tăng cường sức khỏe",
        title: "Replace prohibited curative claim with compliant supportive wording (Decree 15/2018/NĐ-CP)",
      },
      {
        re: /\b(?:treats?\s+cancer|cures?\s+(?:disease|cancer|diabetes|ulcer)|replaces?\s+medicine|acts?\s+like\s+medicine)\b/gi,
        replacement: "supports general wellness",
        title: "Replace prohibited curative claim with compliant supportive wording (Decree 15/2018/NĐ-CP)",
      },
    ];
    for (const item of curativePatterns) {
      let m;
      while ((m = item.re.exec(text)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        if (overlapsAny(start, end, exemptCurativeRanges)) {
          continue;
        }
        // Guard against negated phrasing or clauses prohibiting curative advertising
        if (isCurativeClaimProhibitedInClause(text, start, end)) {
          continue;
        }
        // Exempt neutral noun phrase "thuốc chữa bệnh" (e.g. "Người đang dùng thuốc chữa bệnh cần hỏi ý kiến bác sĩ")
        // unless preceded by a claim verb ("là", "như", "giống", "thay thế").
        if (item.checkNeutralMedicineNoun && /^chữa\s+bệnh$/i.test(m[0])) {
          const beforeMedicine = getPrecedingClause(text, start, 40);
          if (
            /(?<![\p{L}\d])thuốc\s+$/iu.test(beforeMedicine) &&
            !/(?<![\p{L}\d])(?:là|như|giống|thay\s+thế)\s+thuốc\s+$/iu.test(beforeMedicine)
          ) {
            continue;
          }
        }
        pushFinding({
          code: "HEALTH_PROHIBITED_CURATIVE_CLAIM",
          severity: "error",
          vertical: "healthcare-cosmetics",
          statute: "15/2018/NĐ-CP (Art. 27), 06/2011/TT-BYT & 16/2012/QH13",
          message: `Prohibited curative/drug-replacement claim "${m[0]}" in cosmetics/health supplement copy (Decree 15/2018/NĐ-CP, Circular 06/2011/TT-BYT, Advertising Law 16/2012/QH13).`,
          start,
          end,
          quickFix: {
            title: item.title,
            replacement: item.replacement,
            start,
            end,
          },
        });
      }
    }

    // 5b. Missing mandatory Art. 27 Decree 15/2018/NĐ-CP health supplement disclaimer
    const supplementTrigger =
      /(?:thực\s+phẩm\s+bảo\s+vệ\s+sức\s+khỏe|\btpbvsk\b|health[-_\s]?supplement|functional[-_\s]?food)/i.exec(
        text
      );
    if (supplementTrigger && disclaimerRanges.length === 0) {
      const start = supplementTrigger.index;
      const end = start + supplementTrigger[0].length;
      pushFinding({
        code: "HEALTH_MISSING_ART27_DISCLAIMER",
        severity: "error",
        vertical: "healthcare-cosmetics",
        statute: "15/2018/NĐ-CP (Art. 27)",
        message: `Health supplement copy is missing the mandatory Art. 27 Decree 15/2018/NĐ-CP disclaimer: "${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}".`,
        start,
        end,
        quickFix: isProseLanguage
          ? {
              title: "Insert mandatory Art. 27 Decree 15/2018/NĐ-CP supplement disclaimer",
              replacement: `${supplementTrigger[0]} — ${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}`,
              start,
              end,
            }
          : null,
      });
    }
  }

  // -------------------------------------------------------------------------
  // 6. Vertical 4 — E-Commerce Platform Tax & VAT
  //    - On/after 2026-07-01: Decree 252/2026/NĐ-CP (Art. 44(1)-(2), replacing 117/2025/NĐ-CP),
  //      Law 122/2025/QH15 + Decree 248/2026/NĐ-CP, VAT Law 48/2024/QH15 & Decree 181/2025/NĐ-CP
  //    - 2025-07-01 through 2026-06-30: Decree 117/2025/NĐ-CP, VAT Law 48/2024/QH15 & 181/2025/NĐ-CP
  // -------------------------------------------------------------------------
  if (effectiveDate >= "2025-07-01") {
    const isPost2026TaxCutover = effectiveDate >= "2026-07-01";
    const hasEcommerceContext =
      /(?:e[-_\s]?commerce|thương\s+mại\s+điện\s+tử|marketplace|sàn\s+tmđt|(?<![\d/])(?:117\/2025|252\/2026|248\/2026|52\/2013|85\/2021|126\/2020|91\/2022)\/N[ĐD]-CP|(?<![\d/])(?:122\/2025|108\/2025)\/QH15|\b(?:shopee|tiktok\s+shop|lazada|tiki|sendo)\b|household\s+(?:business\s+)?seller|hộ\s+kinh\s+doanh)/i.test(
        text
      );

    if (hasEcommerceContext) {
      // 6a. Payment-enabled platform withholding omission / opt-out
      // (Decree 117/2025/NĐ-CP before 2026-07-01; Decree 252/2026/NĐ-CP Art. 44(1)-(2) on/after 2026-07-01)
      const withholdPatterns = [
        {
          re: /(?:does\s+not\s+withhold|no\s+tax\s+withholding)(?:\s+(?:VAT\/PIT|tax))?/gi,
          proseOnlyFix: true,
          requiresPlatformContext: true,
          replacement: isPost2026TaxCutover
            ? "withholds and remits VAT/PIT for household & individual sellers per Decree 252/2026/NĐ-CP Art. 44 (goods: 1% VAT + 0.5%/1% PIT; services: 5% VAT + 2%/5% PIT; transport/attached: 3% VAT + 1.5%/2% PIT; Art. 44(2)(b) highest-rate fallback for unclassified transactions)"
            : "withholds and remits VAT/PIT for household & individual sellers per Decree 117/2025/NĐ-CP (goods: 1% VAT + 0.5%/1% PIT; services: 5% VAT + 2%/5% PIT; transport/attached: 3% VAT + 1.5%/2% PIT)",
          title: isPost2026TaxCutover
            ? "Enforce Decree 252/2026/NĐ-CP Art. 44 platform VAT/PIT withholding schedule"
            : "Enforce Decree 117/2025/NĐ-CP platform VAT/PIT withholding schedule",
        },
        {
          re: /không\s+khấu\s+trừ\s+thuế(?:\s+(?:GTGT\/TNCN|GTGT|TNCN|thuế))?/gi,
          proseOnlyFix: true,
          requiresPlatformContext: true,
          replacement: isPost2026TaxCutover
            ? "khấu trừ và nộp thay thuế GTGT/TNCN cho hộ, cá nhân kinh doanh theo Điều 44 Nghị định 252/2026/NĐ-CP (hàng hóa: 1% GTGT + 0,5%/1% TNCN; dịch vụ: 5% GTGT + 2%/5% TNCN; vận tải/dịch vụ gắn hàng hóa: 3% GTGT + 1,5%/2% TNCN; giao dịch chưa phân loại áp dụng mức cao nhất theo Điều 44(2)(b))"
            : "khấu trừ và nộp thay thuế GTGT/TNCN cho hộ, cá nhân kinh doanh theo Nghị định 117/2025/NĐ-CP (hàng hóa: 1% GTGT + 0,5%/1% TNCN; dịch vụ: 5% GTGT + 2%/5% TNCN; vận tải/dịch vụ gắn hàng hóa: 3% GTGT + 1,5%/2% TNCN)",
          title: isPost2026TaxCutover
            ? "Áp dụng khấu trừ thuế GTGT/TNCN của sàn TMĐT theo Điều 44 Nghị định 252/2026/NĐ-CP"
            : "Áp dụng khấu trừ thuế GTGT/TNCN của sàn TMĐT theo Nghị định 117/2025/NĐ-CP",
        },
        {
          re: /(["']?(?:withholdTax|withhold_tax|platformWithholding|platform_withholding|autoWithhold|auto_withhold)["']?\s*[:=]\s*)false\b/g,
          replacement: null,
          title: isPost2026TaxCutover
            ? "Enable Decree 252/2026/NĐ-CP Art. 44 platform VAT/PIT withholding (set true)"
            : "Enable Decree 117/2025/NĐ-CP platform VAT/PIT withholding (set true)",
        },
      ];
      for (const item of withholdPatterns) {
        let m;
        while ((m = item.re.exec(text)) !== null) {
          const start = m.index;
          const end = start + m[0].length;
          if (item.requiresPlatformContext) {
            if (isActionProhibitedOrPenalized(text, start, end)) {
              continue;
            }
            const afterWindow = text.slice(end, Math.min(text.length, end + 30));
            if (/^\s*(?:gtgt\s+)?đầu\s+vào\b/i.test(afterWindow)) {
              continue;
            }
            const localWindow = text.slice(
              Math.max(0, start - 140),
              Math.min(text.length, end + 100)
            );
            if (!/(?:sàn|nền\s+tảng|marketplace|platform|117\/2025|252\/2026|\b(?:shopee|tiktok\s+shop|lazada|tiki|sendo)\b)/i.test(localWindow)) {
              continue;
            }
            // Exclude explicit non-payment platforms (no ordering + payment intermediation)
            // scoped to the contrast sub-clause containing this omission match, with named-platform
            // isolation and full-sentence semicolon fallback matching the browser extension scanner.
            const beforeSeg = sliceAfterLastSentenceBreak(text.slice(Math.max(0, start - 160), start));
            const afterSeg = sliceBeforeNextSentenceBreak(text.slice(end, Math.min(text.length, end + 120)));
            const localClause = beforeSeg + m[0] + afterSeg;
            const relMatchStart = beforeSeg.length;
            const relMatchEnd = relMatchStart + m[0].length;
            let cStart = 0;
            let cEnd = localClause.length;
            CONTRAST_SPLIT_RE.lastIndex = 0;
            let cm;
            while ((cm = CONTRAST_SPLIT_RE.exec(localClause)) !== null) {
              if (cm.index + cm[0].length <= relMatchStart) {
                cStart = cm.index + cm[0].length;
              } else if (cm.index >= relMatchEnd) {
                cEnd = cm.index;
                break;
              }
            }
            const scopedClause = localClause.slice(cStart, cEnd);
            const matchEndInScoped = Math.max(0, relMatchEnd - cStart);
            const hasContrastSplit = cStart > 0 || cEnd < localClause.length;
            const hasScopedPaymentEnabled = PAYMENT_ENABLED_PLATFORM_CUE_RE.test(scopedClause);
            const scopedNonPayMatch = NON_PAYMENT_PLATFORM_RE.exec(scopedClause);
            const introducesNamedPlatform =
              NAMED_MARKETPLACE_BRAND_RE.test(scopedClause) ||
              NAMED_PLATFORM_LABEL_RE.test(scopedClause);
            let scopedNonPayApplies = false;
            if (scopedNonPayMatch) {
              const nonPayEnd = scopedNonPayMatch.index + scopedNonPayMatch[0].length;
              if (nonPayEnd <= matchEndInScoped) {
                const nonPaySideNames = extractNamedPlatforms(
                  scopedClause.slice(0, scopedNonPayMatch.index)
                );
                const omissionSideNames = extractNamedPlatforms(
                  scopedClause.slice(nonPayEnd, matchEndInScoped)
                );
                const switchedNamedPlatform = Array.from(omissionSideNames).some(
                  (name) => !nonPaySideNames.has(name)
                );
                scopedNonPayApplies = !switchedNamedPlatform;
              } else {
                const omissionSideNames = extractNamedPlatforms(
                  scopedClause.slice(0, matchEndInScoped)
                );
                const nonPaySideNames = extractNamedPlatforms(
                  scopedClause.slice(matchEndInScoped, scopedNonPayMatch.index)
                );
                const switchedNamedPlatform = Array.from(nonPaySideNames).some(
                  (name) => !omissionSideNames.has(name)
                );
                scopedNonPayApplies = !switchedNamedPlatform;
              }
            }
            // Full sentence (spanning ';' but stopping at '.' / newline) for semicolon-continued exemption
            const rawSentBefore = text.slice(Math.max(0, start - 180), start);
            const rawSentAfter = text.slice(end, Math.min(text.length, end + 120));
            const sentBreakRe = /[\n\r]|(?<!\b(?:art|arts|sec|cl|no))\.(?!\d)(?=\s|$)/gi;
            let lastSentBreak = -1;
            let sbm;
            while ((sbm = sentBreakRe.exec(rawSentBefore)) !== null) lastSentBreak = sbm.index;
            const sentBefore = lastSentBreak >= 0 ? rawSentBefore.slice(lastSentBreak + 1) : rawSentBefore;
            sentBreakRe.lastIndex = 0;
            const nextSentBreak = sentBreakRe.exec(rawSentAfter);
            const sentAfter = nextSentBreak ? rawSentAfter.slice(0, nextSentBreak.index) : rawSentAfter;
            const fullSentence = sentBefore + m[0] + sentAfter;
            if (
              !hasScopedPaymentEnabled &&
              (scopedNonPayApplies ||
                (!scopedNonPayMatch &&
                  !hasContrastSplit &&
                  !introducesNamedPlatform &&
                  NON_PAYMENT_PLATFORM_RE.test(fullSentence)))
            ) {
              continue;
            }
          }
          const replacement = item.replacement ?? `${m[1]}true`;
          pushFinding({
            code: "ECOM_DECREE_117_WITHHOLDING_RISK",
            severity: "error",
            vertical: "ecommerce-tax",
            statute: isPost2026TaxCutover
              ? "252/2026/NĐ-CP (Art. 44(1)–(2); replaces 117/2025/NĐ-CP)"
              : "117/2025/NĐ-CP (Art. 5)",
            message: isPost2026TaxCutover
              ? "Payment-enabled e-commerce platforms must withhold and remit VAT & PIT for household/individual sellers under Decree 252/2026/NĐ-CP Art. 44(1)–(2) (effective 2026-07-01, replacing Decree 117/2025/NĐ-CP; goods 1% VAT + 0.5%/1% PIT; services 5% VAT + 2%/5% PIT; transport/attached 3% VAT + 1.5%/2% PIT; unclassified transactions default to highest rate per Art. 44(2)(b))."
              : "Payment-enabled e-commerce platforms must withhold and remit VAT & PIT for household/individual sellers effective 2025-07-01 under Decree 117/2025/NĐ-CP (goods 1% VAT + 0.5%/1% PIT; services 5% VAT + 2%/5% PIT; transport/attached 3% VAT + 1.5%/2% PIT).",
            start,
            end,
            quickFix:
              !item.proseOnlyFix || isProseLanguage
                ? {
                    title: item.title,
                    replacement,
                    start,
                    end,
                  }
                : null,
          });
        }
      }
    }

    // 6b. Legacy 20,000,000 VND cashless VAT threshold (replaced by 5,000,000 VND under Law 48/2024/QH15 & Decree 181/2025/NĐ-CP)
    const hasVatCashlessContext =
      /(?:input\s+vat|vat\s+(?:credit|deduction)|khấu\s+trừ\s+thuế\s+gtgt|thuế\s+gtgt|hóa\s+đơn|invoices?|cashlessThreshold|vatCashless|vat_cashless_threshold|cashless_threshold|(?<![\d/])48\/2024\/QH15|(?<![\d/])13\/2008\/QH12|(?<![\d/])181\/2025\/N[ĐD]-CP)/i.test(
        text
      );
    if (hasVatCashlessContext) {
      const legacy20mRe = new RegExp(LEGACY_20M_SRC, "giu");
      let m;
      while ((m = legacy20mRe.exec(text)) !== null) {
        const fullMatch = m[0];
        const isConfigKeyMatch = Boolean(m[1]);
        const amountToken = m[2];
        const amountOffset = fullMatch.lastIndexOf(amountToken);
        const amountStart = m.index + amountOffset;
        const amountEnd = amountStart + amountToken.length;

        if (!isConfigKeyMatch) {
          const localWindow = text.slice(
            Math.max(0, m.index - 120),
            Math.min(text.length, m.index + fullMatch.length + 80)
          );
          const isBiometricDailyContext =
            /(?:biometric|sinh\s+trắc\s+học|\/\s*ngày|\/\s*day\b|per\s+day\b|trong\s+ngày|cumulative|2345\/Q[ĐD]|50\/2024\/TT-NHNN|17\/2024\/TT-NHNN)/i.test(
              localWindow
            );
          const isPenaltyOrCapital =
            /(?:phạt\s+tiền|mức\s+phạt|xử\s+phạt|\bfine\b|\bpenalty\b|vốn\s+điều\s+lệ|charter\s+capital)/i.test(
              localWindow
            );
          const hasLocalCashlessOrDeduction =
            /(?:không\s+dùng\s+tiền\s+mặt|chuyển\s+khoản|khấu\s+trừ|cashless|non[-_\s]?cash|bank\s+transfer|deduct|vat\s+credit|input\s+vat|48\/2024|13\/2008|181\/2025)/i.test(
              localWindow
            );
          if (isBiometricDailyContext || isPenaltyOrCapital || !hasLocalCashlessOrDeduction) {
            continue;
          }
          const before20m = sliceAfterLastSentenceBreak(
            text.slice(Math.max(0, amountStart - 120), amountStart)
          );
          const before20mParts = before20m.split(/,(?!\d)/);
          const before20mSameSegment = before20mParts[before20mParts.length - 1] ?? "";
          const after20m = sliceBeforeNextSentenceBreak(
            text.slice(amountEnd, Math.min(text.length, amountEnd + 120))
          );
          const after20mSameSegment = after20m.split(/,(?!\d)/)[0];
          const clause20m = before20m + fullMatch + after20m;
          // Allow semicolon continuation for "former 20M threshold; current is 5M" while keeping period boundaries strict
          const rawSentBefore = text.slice(Math.max(0, m.index - 120), m.index);
          const rawSentAfter = text.slice(amountEnd, Math.min(text.length, amountEnd + 120));
          const periodBreakRe = /[\n]|(?<!\b(?:art|arts|sec|cl|no))\.(?!\d)(?=\s|$)/gi;
          let lastPeriod = -1;
          let pm;
          while ((pm = periodBreakRe.exec(rawSentBefore)) !== null) lastPeriod = pm.index;
          const sentBefore = lastPeriod >= 0 ? rawSentBefore.slice(lastPeriod + 1) : rawSentBefore;
          periodBreakRe.lastIndex = 0;
          const nextPeriod = periodBreakRe.exec(rawSentAfter);
          const sentAfter = nextPeriod ? rawSentAfter.slice(0, nextPeriod.index) : rawSentAfter;
          const sentence20m = sentBefore + fullMatch + sentAfter;
          const hasActiveOldUse =
            ACTIVE_USE_OLD_20M_RE.test(clause20m) || REJECT_5M_CUE_RE.test(sentence20m);
          const before20mRetMatch = RETIRED_20M_BEFORE_RE.exec(before20mSameSegment);
          const hasDirectBefore20m =
            Boolean(before20mRetMatch) &&
            !AMOUNT_5M_RE.test(
              before20mSameSegment.slice(before20mRetMatch.index + before20mRetMatch[0].length)
            );
          if (
            TRANSITION_TO_5M_RE.test(after20mSameSegment) ||
            RETIRED_20M_AFTER_RE.test(after20mSameSegment) ||
            hasDirectBefore20m ||
            (!hasActiveOldUse &&
              RETIRED_20M_ADJECTIVE_RE.test(clause20m) &&
              AMOUNT_5M_RE.test(sentence20m))
          ) {
            continue;
          }
        }

        const replacement = amountToken.replace(/^20/, "5");
        pushFinding({
          code: "ECOM_VAT_CASHLESS_THRESHOLD_LEGACY",
          severity: "error",
          vertical: "ecommerce-tax",
          statute: "48/2024/QH15 & 181/2025/NĐ-CP",
          message:
            "Outdated 20,000,000 VND cashless VAT deduction threshold: effective 2025-07-01, VAT Law 48/2024/QH15 & Decree 181/2025/NĐ-CP require non-cash payment proof from 5,000,000 VND.",
          start: amountStart,
          end: amountEnd,
          quickFix: {
            title: "Update cashless VAT threshold from 20M to 5,000,000 VND (Law 48/2024/QH15)",
            replacement,
            start: amountStart,
            end: amountEnd,
          },
        });
      }
    }
  }

  return findings;
}
