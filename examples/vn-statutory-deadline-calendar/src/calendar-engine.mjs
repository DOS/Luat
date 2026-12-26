/**
 * Deterministic Vietnam Statutory Legal, Tax & BHXH Deadline Calendar Engine
 * for `examples/vn-statutory-deadline-calendar`.
 *
 * Covers:
 * - Tax Administration (`vn/luat/2019/38-2019-qh14`, `vn/nd/2020/126-nd-cp`, `vn/nd/2022/91-nd-cp`
 *   through `2026-06-30`; Tax Administration Law `vn/luat/2025/108-2025-qh15` & Decree
 *   `vn/nd/2026/252-nd-cp` effective `2026-07-01` replacing `126/2020/NĐ-CP` & `91/2022/NĐ-CP` per
 *   Art. 74(3)(a)–(b); `vn/tt/2021/80-tt-btc` Art. 86 holiday/weekend rollover):
 *   - Monthly VAT & PIT filing (20th of following month)
 *   - Quarterly VAT & PIT filing (last day of 1st month of next quarter)
 *   - Quarterly provisional CIT payment for corporate entities (30th of 1st month of next quarter
 *     before `2026-07-01`; last day of 1st month of next quarter on/after `2026-07-01` per Art. 24(2)
 *     Decree `252/2026/NĐ-CP`, retaining the Fiscal Q4 `>= 80%` cumulative threshold per Art. 24(3)(a)
 *     aligned to `fiscal_year_end_month`)
 *   - Separate calendar-year Annual PIT finalization (Mar 31 for organizations/employers; Apr 30
 *     for individual self-finalization) and FYE-anchored Annual CIT finalization & audited
 *     financial statements for corporate entities
 *   - Entity-type gating (`sme`/`llc`/`jsc`/`fdi`/`other` corporate vs `hkd` household business
 *     vs `individual`) and `tax_method` validation
 * - Social Insurance BHXH/BHYT/BHTN (`vn/luat/2024/41-2024-qh15` Art. 34(4), effective `2025-07-01`,
 *   superseding `vn/luat/2014/58-2014-qh13`):
 *   - Before `2025-07-01`: statutory due date is last day (last working day) of the current month
 *   - On/after `2025-07-01`: Art. 34(4) Law `41/2024/QH15` statutory deadline is last day (last
 *     working day) of the following month
 * - Major Statutory Regulatory Cutovers (`2025-06-01`, `2025-07-01`, `2026-07-01`)
 * - Automatic weekend compensatory holiday derivation (Labor Code `45/2019/QH14` Art. 111(3)) +
 *   Vietnam Lunar & official swapped National/Reunification Day schedules (`2025`–`2028`)
 * - Optional live enrichment via DOS Legal Core (`POST /v1/law/compliance/obligations` across all
 *   12 months by default with bounded concurrency, overall deadline & Gate 4 `human_approved`
 *   enforcement + `POST /v1/law/recent-changes`)
 * - Cross-year upcoming-deadline digest builder & DNS-pinned HTTPS webhook emitter
 *
 * Zero external runtime dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_API_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  PACKAGE_VERSION,
  VIETNAM_TIMEZONE,
  containsServerBoundTenantField,
  fetchJsonStrict,
  postJsonPinned,
  redactSecrets,
  resolveValidatedWebhookTarget,
  sanitizeOfficialLegalUrl,
  signCalendarWebhookPayload,
  validateApiBaseUrl,
} from "./security.mjs";

export const SUPPORTED_YEARS = Object.freeze([2025, 2026, 2027]);
export const MIN_SUPPORTED_YEAR = 2025;
export const MAX_SUPPORTED_YEAR = 2027;
export const LAW_108_2025_EFFECTIVE_DATE = "2026-07-01";
export const DECREE_252_2026_EFFECTIVE_DATE = "2026-07-01";

export const ALLOWED_CADENCES = Object.freeze(["monthly", "quarterly"]);
export const ALLOWED_ENTITY_TYPES = Object.freeze([
  "sme",
  "hkd",
  "llc",
  "jsc",
  "fdi",
  "individual",
  "other",
]);
export const CORPORATE_ENTITY_TYPES = Object.freeze(new Set(["sme", "llc", "jsc", "fdi", "other"]));
export const ALLOWED_TAX_METHODS = Object.freeze(["deduction", "direct", "presumptive"]);
export const ALLOWED_WEBHOOK_FORMATS = Object.freeze(["generic", "slack", "teams"]);

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const PERIOD_YM_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_ENRICHMENT_DEADLINE_MS = 25_000;
const ENRICHMENT_CONCURRENCY = 4;

const DAY_NAMES_EN = Object.freeze([
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
]);

/**
 * Typed validation error mapped to HTTP 400 by the local subscription server.
 */
export class CalendarValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "CalendarValidationError";
  }
}

/**
 * Return today's ISO date (`YYYY-MM-DD`) in Vietnam timezone (`Asia/Ho_Chi_Minh`).
 */
export function getTodayVietnamIsoDate(nowMs = Date.now()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: VIETNAM_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(nowMs));
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  const d = parts.find((p) => p.type === "day")?.value;
  return `${y}-${m}-${d}`;
}

/**
 * Built-in Vietnam Lunar & official Government National/Reunification Day swapped holiday dates
 * (2025–2028) per Labor Code 45/2019/QH14 Art. 112. Fixed statutory holidays falling on Sat/Sun
 * also receive automatic compensatory days off (Art. 111(3)) in `buildVietnamHolidayMap`.
 */
export const VIETNAM_LUNAR_AND_EXTENDED_HOLIDAYS = Object.freeze({
  2025: Object.freeze([
    { date: "2025-01-27", name_en: "Lunar New Year (Tet At Ty)", name_vi: "Nghỉ Tết Nguyên đán Ất Tỵ" },
    { date: "2025-01-28", name_en: "Lunar New Year (Tet At Ty)", name_vi: "Nghỉ Tết Nguyên đán Ất Tỵ" },
    { date: "2025-01-29", name_en: "Lunar New Year Day 1 (Tet At Ty)", name_vi: "Mùng 1 Tết Nguyên đán Ất Tỵ" },
    { date: "2025-01-30", name_en: "Lunar New Year (Tet At Ty)", name_vi: "Nghỉ Tết Nguyên đán Ất Tỵ" },
    { date: "2025-01-31", name_en: "Lunar New Year (Tet At Ty)", name_vi: "Nghỉ Tết Nguyên đán Ất Tỵ" },
    { date: "2025-04-07", name_en: "Hung Kings' Commemoration Day (10/3 Lunar)", name_vi: "Giỗ Tổ Hùng Vương (10/3 ÂL)" },
    { date: "2025-05-02", name_en: "Reunification & Labor Day Holiday (Swapped Working Day)", name_vi: "Nghỉ hoán đổi dịp lễ 30/4 - 1/5" },
    { date: "2025-09-01", name_en: "National Day Holiday (Adjacent Day)", name_vi: "Nghỉ lễ Quốc khánh (ngày liền kề)" },
  ]),
  2026: Object.freeze([
    { date: "2026-02-16", name_en: "Lunar New Year (Tet Binh Ngo)", name_vi: "Nghỉ Tết Nguyên đán Bính Ngọ" },
    { date: "2026-02-17", name_en: "Lunar New Year Day 1 (Tet Binh Ngo)", name_vi: "Mùng 1 Tết Nguyên đán Bính Ngọ" },
    { date: "2026-02-18", name_en: "Lunar New Year (Tet Binh Ngo)", name_vi: "Nghỉ Tết Nguyên đán Bính Ngọ" },
    { date: "2026-02-19", name_en: "Lunar New Year (Tet Binh Ngo)", name_vi: "Nghỉ Tết Nguyên đán Bính Ngọ" },
    { date: "2026-02-20", name_en: "Lunar New Year (Tet Binh Ngo)", name_vi: "Nghỉ Tết Nguyên đán Bính Ngọ" },
    { date: "2026-04-26", name_en: "Hung Kings' Commemoration Day (10/3 Lunar)", name_vi: "Giỗ Tổ Hùng Vương (10/3 ÂL)" },
    { date: "2026-04-27", name_en: "Hung Kings' Commemoration Day (Compensatory)", name_vi: "Nghỉ bù Giỗ Tổ Hùng Vương" },
    { date: "2026-08-31", name_en: "National Day Holiday (Swapped Working Day)", name_vi: "Nghỉ hoán đổi dịp lễ Quốc khánh 2/9" },
    { date: "2026-09-01", name_en: "National Day Holiday (Adjacent Day)", name_vi: "Nghỉ lễ Quốc khánh (ngày liền kề)" },
  ]),
  2027: Object.freeze([
    { date: "2027-02-05", name_en: "Lunar New Year (Tet Dinh Mui)", name_vi: "Nghỉ Tết Nguyên đán Đinh Mùi" },
    { date: "2027-02-06", name_en: "Lunar New Year Day 1 (Tet Dinh Mui)", name_vi: "Mùng 1 Tết Nguyên đán Đinh Mùi" },
    { date: "2027-02-07", name_en: "Lunar New Year (Tet Dinh Mui)", name_vi: "Nghỉ Tết Nguyên đán Đinh Mùi" },
    { date: "2027-02-08", name_en: "Lunar New Year (Tet Dinh Mui)", name_vi: "Nghỉ Tết Nguyên đán Đinh Mùi" },
    { date: "2027-02-09", name_en: "Lunar New Year (Tet Dinh Mui)", name_vi: "Nghỉ Tết Nguyên đán Đinh Mùi" },
    { date: "2027-02-10", name_en: "Lunar New Year (Compensatory Day 1)", name_vi: "Nghỉ bù Tết Nguyên đán Đinh Mùi (ngày 1)" },
    { date: "2027-02-11", name_en: "Lunar New Year (Compensatory Day 2)", name_vi: "Nghỉ bù Tết Nguyên đán Đinh Mùi (ngày 2)" },
    { date: "2027-04-16", name_en: "Hung Kings' Commemoration Day (10/3 Lunar)", name_vi: "Giỗ Tổ Hùng Vương (10/3 ÂL)" },
    { date: "2027-09-03", name_en: "National Day Holiday (Adjacent Day)", name_vi: "Nghỉ lễ Quốc khánh (ngày liền kề)" },
  ]),
  2028: Object.freeze([
    { date: "2028-01-25", name_en: "Lunar New Year (Tet Mau Than)", name_vi: "Nghỉ Tết Nguyên đán Mậu Thân" },
    { date: "2028-01-26", name_en: "Lunar New Year Day 1 (Tet Mau Than)", name_vi: "Mùng 1 Tết Nguyên đán Mậu Thân" },
    { date: "2028-01-27", name_en: "Lunar New Year (Tet Mau Than)", name_vi: "Nghỉ Tết Nguyên đán Mậu Thân" },
    { date: "2028-01-28", name_en: "Lunar New Year (Tet Mau Than)", name_vi: "Nghỉ Tết Nguyên đán Mậu Thân" },
    { date: "2028-01-31", name_en: "Lunar New Year (Compensatory)", name_vi: "Nghỉ bù Tết Nguyên đán Mậu Thân" },
  ]),
});

/**
 * Major Vietnam statutory regulatory cutover milestones (2025–2026).
 */
export const STATUTORY_TRANSITIONS = Object.freeze([
  Object.freeze({
    id: "transition-2025-06-01-decree-70-2025-einvoice",
    date: "2025-06-01",
    category: "regulatory_cutover",
    categories: ["REGULATORY_CUTOVER", "EINVOICE", "TAX"],
    title_en: "Cutover: Decree 70/2025/ND-CP E-Invoice Amendment Effective",
    title_vi: "Mốc hiệu lực: Nghị định 70/2025/NĐ-CP sửa đổi Nghị định 123/2020/NĐ-CP về hóa đơn điện tử",
    description_en:
      "Decree 70/2025/ND-CP takes effect amending Decree 123/2020/ND-CP on e-invoices, POS cash-register e-invoices, and export e-commercial invoices (subsequently replaced by Decree 254/2026/ND-CP on 2026-07-01).",
    description_vi:
      "Nghị định 70/2025/NĐ-CP bắt đầu có hiệu lực, sửa đổi bổ sung Nghị định 123/2020/NĐ-CP về hóa đơn điện tử, hóa đơn khởi tạo từ máy tính tiền và hóa đơn thương mại điện tử (đến 2026-07-01 được thay thế bởi Nghị định 254/2026/NĐ-CP).",
    legal_basis: ["vn/nd/2025/70-nd-cp", "vn/nd/2020/123-nd-cp"],
    official_url: "https://luat.app/",
    alarm_days: [30, 7, 1],
  }),
  Object.freeze({
    id: "transition-2025-07-01-law-48-2024-vat-5m-cashless",
    date: "2025-07-01",
    category: "regulatory_cutover",
    categories: ["REGULATORY_CUTOVER", "TAX", "VAT"],
    title_en: "Cutover: Law 48/2024/QH15 VAT Law & 5,000,000 VND Cashless Threshold",
    title_vi: "Mốc hiệu lực: Luật Thuế GTGT 48/2024/QH15 & ngưỡng thanh toán không tiền mặt 5.000.000 VNĐ",
    description_en:
      "Amended VAT Law 48/2024/QH15 (guided by Decree 181/2025/ND-CP) takes effect. Non-cash payment documentation is required for input VAT deduction on purchases from 5,000,000 VND (replacing the prior 20,000,000 VND threshold).",
    description_vi:
      "Luật Thuế GTGT 48/2024/QH15 (hướng dẫn bởi Nghị định 181/2025/NĐ-CP) chính thức có hiệu lực. Chứng từ thanh toán không dùng tiền mặt bắt buộc để khấu trừ thuế GTGT đầu vào với giao dịch từ 5.000.000 VNĐ (thay ngưỡng 20.000.000 VNĐ trước đây).",
    legal_basis: ["vn/luat/2024/48-2024-qh15", "vn/nd/2025/181-nd-cp"],
    official_url: "https://luat.app/",
    alarm_days: [30, 7, 1],
  }),
  Object.freeze({
    id: "transition-2025-07-01-decree-168-2025-enterprise-registration",
    date: "2025-07-01",
    category: "regulatory_cutover",
    categories: ["REGULATORY_CUTOVER", "ENTERPRISE", "TTHC"],
    title_en: "Cutover: Decree 168/2025/ND-CP Enterprise Registration (Superseding 01/2021/ND-CP)",
    title_vi: "Mốc hiệu lực: Nghị định 168/2025/NĐ-CP Đăng ký doanh nghiệp (thay thế 01/2021/NĐ-CP)",
    description_en:
      "Decree 168/2025/ND-CP (#545) replaces Decree 01/2021/ND-CP on enterprise registration. Audit DVCQG TTHC templates and corporate filing checklists (e.g., 1.001193, 1.004602, 2.002043) for stale citations to expired Decree 01/2021/ND-CP.",
    description_vi:
      "Nghị định 168/2025/NĐ-CP (#545) có hiệu lực thay thế Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp. Rà soát hồ sơ TTHC DVCQG (như 1.001193, 1.004602, 2.002043) để tránh dẫn chiếu Nghị định 01/2021/NĐ-CP đã hết hiệu lực.",
    legal_basis: ["vn/nd/2025/168-nd-cp", "vn/nd/2021/01-nd-cp"],
    official_url: "https://dichvucong.gov.vn/",
    alarm_days: [30, 7, 1],
  }),
  Object.freeze({
    id: "transition-2025-07-01-law-41-2024-bhxh",
    date: "2025-07-01",
    category: "regulatory_cutover",
    categories: ["REGULATORY_CUTOVER", "BHXH", "LABOR"],
    title_en: "Cutover: Social Insurance Law 41/2024/QH15 Effective (Superseding 58/2014/QH13)",
    title_vi: "Mốc hiệu lực: Luật Bảo hiểm xã hội 41/2024/QH15 (thay thế Luật 58/2014/QH13)",
    description_en:
      "Social Insurance Law 41/2024/QH15 takes effect, superseding Law 58/2014/QH13. Expands compulsory BHXH coverage (including eligible part-time workers, registered household business owners, and enterprise managers) and sets Art. 34(4) monthly contribution deadline to the last day of the following month.",
    description_vi:
      "Luật Bảo hiểm xã hội 41/2024/QH15 có hiệu lực, thay thế Luật 58/2014/QH13. Mở rộng đối tượng tham gia BHXH bắt buộc (người lao động làm việc không trọn thời gian đủ điều kiện, chủ hộ kinh doanh đăng ký kinh doanh, người quản lý doanh nghiệp) và quy định Điều 34(4) hạn đóng hàng tháng chậm nhất ngày cuối tháng tiếp theo.",
    legal_basis: ["vn/luat/2024/41-2024-qh15", "vn/luat/2014/58-2014-qh13"],
    official_url: "https://dichvucong.baohiemxahoi.gov.vn/",
    alarm_days: [30, 7, 1],
  }),
  Object.freeze({
    id: "transition-2025-07-01-law-76-2025-beneficial-ownership",
    date: "2025-07-01",
    category: "regulatory_cutover",
    categories: ["REGULATORY_CUTOVER", "ENTERPRISE", "COMPLIANCE"],
    title_en: "Cutover: Law 76/2025/QH15 Beneficial Ownership Declaration Effective",
    title_vi: "Mốc hiệu lực: Luật 76/2025/QH15 sửa đổi Luật Doanh nghiệp — Nghĩa vụ Chủ sở hữu hưởng lợi",
    description_en:
      "Law 76/2025/QH15 amending the Law on Enterprises takes effect, introducing mandatory Beneficial Ownership (Chu so huu huong loi) identification, record retention, and declaration obligations upon incorporation or registration updates.",
    description_vi:
      "Luật 76/2025/QH15 sửa đổi, bổ sung Luật Doanh nghiệp có hiệu lực, bổ sung nghĩa vụ thu thập, cập nhật, lưu giữ và kê khai thông tin Chủ sở hữu hưởng lợi của doanh nghiệp khi đăng ký thành lập hoặc thay đổi nội dung đăng ký doanh nghiệp.",
    legal_basis: ["vn/luat/2025/76-2025-qh15", "vn/luat/2020/59-2020-qh14"],
    official_url: "https://dichvucong.gov.vn/",
    alarm_days: [30, 7, 1],
  }),
  Object.freeze({
    id: "transition-2026-07-01-law-108-2025-tax-administration",
    date: "2026-07-01",
    category: "regulatory_cutover",
    categories: ["REGULATORY_CUTOVER", "TAX"],
    title_en: "Cutover: Tax Administration Law 108/2025/QH15 Effective (Superseding 38/2019/QH14)",
    title_vi: "Mốc hiệu lực: Luật Quản lý thuế 108/2025/QH15 (thay thế Luật 38/2019/QH14)",
    description_en:
      "Tax Administration Law 108/2025/QH15 takes effect on 2026-07-01, superseding Law 38/2019/QH14 (with household-business self-declaration provisions active from 2026-01-01). Verify updated tax filing, assessment, and e-tax administration citations for periods from July 2026 onward.",
    description_vi:
      "Luật Quản lý thuế 108/2025/QH15 chính thức có hiệu lực từ 2026-07-01, thay thế Luật 38/2019/QH14 (riêng quy định kê khai đối với hộ/cá nhân kinh doanh áp dụng từ 2026-01-01). Cập nhật căn cứ pháp lý hồ sơ khai thuế và quy trình quản lý thuế điện tử từ kỳ tháng 7/2026.",
    legal_basis: ["vn/luat/2025/108-2025-qh15", "vn/luat/2019/38-2019-qh14"],
    official_url: "https://thuedientu.gdt.gov.vn/",
    alarm_days: [30, 14, 7, 1],
  }),
  Object.freeze({
    id: "transition-2026-07-01-decree-252-2026-tax-admin-guidance",
    date: "2026-07-01",
    category: "regulatory_cutover",
    categories: ["REGULATORY_CUTOVER", "TAX"],
    title_en: "Cutover: Decree 252/2026/ND-CP Tax Administration Guidance Effective (Replacing 126/2020 & 91/2022)",
    title_vi: "Mốc hiệu lực: Nghị định 252/2026/NĐ-CP hướng dẫn Luật Quản lý thuế (thay thế 126/2020 & 91/2022)",
    description_en:
      "Decree 252/2026/ND-CP (issued 2026-06-30, effective 2026-07-01) takes effect guiding Tax Administration Law 108/2025/QH15, replacing Decree 126/2020/ND-CP and Decree 91/2022/ND-CP (Art. 74(3)(a)-(b)). Quarterly provisional CIT due dates shift to the last day of the first month of the following quarter (Art. 24(2)), retaining the >= 80% 4-quarter floor (Art. 24(3)(a)), while monthly (20th) and quarterly (month-end) VAT/PIT filing dates continue under Art. 10.",
    description_vi:
      "Nghị định 252/2026/NĐ-CP (ban hành 2026-06-30, hiệu lực 2026-07-01) hướng dẫn Luật Quản lý thuế 108/2025/QH15 chính thức có hiệu lực, thay thế Nghị định 126/2020/NĐ-CP và Nghị định 91/2022/NĐ-CP (Điều 74(3)(a)-(b)). Thời hạn tạm nộp thuế TNDN theo quý chuyển sang ngày cuối cùng của tháng đầu quý tiếp theo (Điều 24(2)), giữ nguyên ngưỡng tối thiểu 80% của 4 quý (Điều 24(3)(a)); thời hạn khai thuế GTGT/TNCN theo tháng (ngày 20) và quý (cuối tháng đầu quý sau) tiếp tục áp dụng theo Điều 10.",
    legal_basis: ["vn/nd/2026/252-nd-cp", "vn/luat/2025/108-2025-qh15"],
    official_url: "https://thuedientu.gdt.gov.vn/",
    alarm_days: [30, 14, 7, 1],
  }),
  Object.freeze({
    id: "transition-2026-07-01-decree-254-2026-einvoice-cutover",
    date: "2026-07-01",
    category: "regulatory_cutover",
    categories: ["REGULATORY_CUTOVER", "EINVOICE", "TAX"],
    title_en: "Cutover: Decree 254/2026/ND-CP E-Invoice Regime (Superseding 123/2020 & 70/2025)",
    title_vi: "Mốc hiệu lực: Nghị định 254/2026/NĐ-CP về hóa đơn điện tử (thay thế 123/2020 & 70/2025)",
    description_en:
      "Decree 254/2026/ND-CP takes effect as Vietnam's operative e-invoice decree, superseding both Decree 123/2020/ND-CP and Decree 70/2025/ND-CP. Verify ERP/e-invoice XML schemas, adjustment/replacement workflows, and accounting citations before cutover.",
    description_vi:
      "Nghị định 254/2026/NĐ-CP có hiệu lực thay thế hoàn toàn Nghị định 123/2020/NĐ-CP và Nghị định 70/2025/NĐ-CP về hóa đơn, chứng từ điện tử. Rà soát chuẩn XML hóa đơn điện tử, quy trình điều chỉnh/thay thế hóa đơn và trích dẫn pháp lý ERP trước mốc chuyển đổi.",
    legal_basis: ["vn/nd/2026/254-nd-cp", "vn/nd/2020/123-nd-cp", "vn/nd/2025/70-nd-cp"],
    official_url: "https://hoadondientu.gdt.gov.vn/",
    alarm_days: [30, 14, 7, 1],
  }),
]);

// ---------------------------------------------------------------------------
// Pure UTC Date Utilities (Timezone-Independent)
// ---------------------------------------------------------------------------

/**
 * Parse and validate an ISO `YYYY-MM-DD` calendar date strictly (rejects e.g. `2026-02-30`).
 */
export function parseIsoDate(isoDate) {
  const match = ISO_DATE_RE.exec(String(isoDate ?? "").trim());
  if (!match) {
    throw new CalendarValidationError(`Invalid ISO date "${isoDate}" (expected YYYY-MM-DD).`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    throw new CalendarValidationError(`Non-existent calendar date "${isoDate}".`);
  }
  return { year, month, day, utcMs: d.getTime() };
}

export function formatIsoDate(year, month, day) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function addDaysIso(isoDate, deltaDays) {
  const { year, month, day } = parseIsoDate(isoDate);
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatIsoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function lastDayOfMonthIso(year, month) {
  const d = new Date(Date.UTC(year, month, 0));
  return formatIsoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function getDayOfWeekUtc(isoDate) {
  const { utcMs } = parseIsoDate(isoDate);
  return new Date(utcMs).getUTCDay(); // 0=Sun, 6=Sat
}

export function isWeekendIso(isoDate) {
  const dow = getDayOfWeekUtc(isoDate);
  return dow === 0 || dow === 6;
}

/**
 * Resolve the operative Vietnam Tax Administration Law as of `asOfDate`:
 * - Prior to `2026-07-01`: Law `38/2019/QH14` (`vn/luat/2019/38-2019-qh14`)
 * - On/after `2026-07-01`: Law `108/2025/QH15` (`vn/luat/2025/108-2025-qh15`, superseding `38/2019/QH14`)
 */
export function resolveOperativeTaxAdminLaw(asOfDate, legacyArticleAnchor = "", entityType = "sme") {
  const cutoverDate = entityType === "hkd" ? "2026-01-01" : LAW_108_2025_EFFECTIVE_DATE;
  if (asOfDate >= cutoverDate) {
    return {
      isNewLaw: true,
      uri: "vn/luat/2025/108-2025-qh15",
      label_en:
        entityType === "hkd"
          ? "Tax Administration Law 108/2025/QH15 (HKD self-declaration active from 2026-01-01)"
          : "Tax Administration Law 108/2025/QH15 (superseding Law 38/2019/QH14 from 2026-07-01)",
      label_vi:
        entityType === "hkd"
          ? "Luật Quản lý thuế 108/2025/QH15 (kê khai hộ kinh doanh áp dụng từ 2026-01-01)"
          : "Luật Quản lý thuế 108/2025/QH15 (thay thế Luật 38/2019/QH14 từ 2026-07-01)",
    };
  }
  return {
    isNewLaw: false,
    uri: legacyArticleAnchor
      ? `vn/luat/2019/38-2019-qh14#${legacyArticleAnchor}`
      : "vn/luat/2019/38-2019-qh14",
    label_en: "Law 38/2019/QH14",
    label_vi: "Luật Quản lý thuế 38/2019/QH14",
  };
}

/**
 * Resolve the operative Vietnam Tax Administration implementing decree as of `asOfDate`:
 * - Prior to `2026-07-01`: Decree `126/2020/NĐ-CP` (`vn/nd/2020/126-nd-cp`), amended by
 *   Decree `91/2022/NĐ-CP` (`vn/nd/2022/91-nd-cp`) for provisional CIT
 * - On/after `2026-07-01`: Decree `252/2026/NĐ-CP` (`vn/nd/2026/252-nd-cp`, issued
 *   `2026-06-30`, effective `2026-07-01`, replacing `126/2020/NĐ-CP` and `91/2022/NĐ-CP`
 *   per Art. 74(3)(a)–(b))
 */
export function resolveOperativeTaxAdminDecree(asOfDate, { includeProvisionalCit = false } = {}) {
  if (asOfDate >= DECREE_252_2026_EFFECTIVE_DATE) {
    return {
      isNewDecree: true,
      uri: "vn/nd/2026/252-nd-cp",
      uris: ["vn/nd/2026/252-nd-cp"],
      label_en: "Decree 252/2026/ND-CP",
      label_vi: "Nghị định 252/2026/NĐ-CP",
      filing_label_en: "Decree 252/2026/ND-CP (Art. 10)",
      filing_label_vi: "Nghị định 252/2026/NĐ-CP (Điều 10)",
      provisional_cit_label_en: "Decree 252/2026/ND-CP (Art. 24(2))",
      provisional_cit_label_vi: "Nghị định 252/2026/NĐ-CP (Điều 24(2))",
      provisional_cit_q4_rule_en:
        " Cumulative 4-quarter provisional CIT payments must be at least 80% of annual CIT payable under Art. 24(3)(a) Decree 252/2026/ND-CP.",
      provisional_cit_q4_rule_vi:
        " Tổng số thuế TNDN đã tạm nộp 4 quý tối thiểu phải đạt 80% số thuế TNDN phải nộp theo quyết toán năm theo Điều 24(3)(a) Nghị định 252/2026/NĐ-CP.",
    };
  }
  return {
    isNewDecree: false,
    uri: "vn/nd/2020/126-nd-cp",
    uris: includeProvisionalCit
      ? ["vn/nd/2020/126-nd-cp", "vn/nd/2022/91-nd-cp"]
      : ["vn/nd/2020/126-nd-cp"],
    label_en: "Decree 126/2020/ND-CP",
    label_vi: "Nghị định 126/2020/NĐ-CP",
    filing_label_en: "Decree 126/2020/ND-CP",
    filing_label_vi: "Nghị định 126/2020/NĐ-CP",
    provisional_cit_label_en: "Decree 126/2020/ND-CP (amended by Decree 91/2022/ND-CP)",
    provisional_cit_label_vi: "Nghị định 126/2020/NĐ-CP (sửa đổi bởi Nghị định 91/2022/NĐ-CP)",
    provisional_cit_q4_rule_en:
      " Cumulative 4-quarter provisional CIT payments must be at least 80% of annual CIT payable under Decree 91/2022/ND-CP.",
    provisional_cit_q4_rule_vi:
      " Tổng số thuế TNDN đã tạm nộp 4 quý tối thiểu phải đạt 80% số thuế TNDN phải nộp theo quyết toán năm theo Nghị định 91/2022/NĐ-CP.",
  };
}

/**
 * Build the complete Vietnam public holiday map (`YYYY-MM-DD` -> metadata) for `year`
 * (including `year + 1` January boundary for year-end rollovers), deriving compensatory
 * days off whenever fixed statutory holidays fall on Sat/Sun (Labor Code Art. 111(3)),
 * and merging optional caller-supplied `custom_holidays`.
 */
export function buildVietnamHolidayMap(year, customHolidays = []) {
  const map = new Map();

  for (const targetYear of [year, year + 1]) {
    const fixed = [
      { date: `${targetYear}-01-01`, name_en: "New Year's Day", name_vi: "Tết Dương lịch" },
      { date: `${targetYear}-04-30`, name_en: "Reunification Day", name_vi: "Ngày Giải phóng miền Nam 30/4" },
      { date: `${targetYear}-05-01`, name_en: "International Workers' Day", name_vi: "Ngày Quốc tế Lao động 1/5" },
      { date: `${targetYear}-09-02`, name_en: "National Day", name_vi: "Ngày Quốc khánh 2/9" },
    ];
    for (const h of fixed) {
      map.set(h.date, { ...h, source: "statutory_fixed" });
    }
    const lunarList = VIETNAM_LUNAR_AND_EXTENDED_HOLIDAYS[targetYear] ?? [];
    for (const h of lunarList) {
      map.set(h.date, { ...h, source: "statutory_lunar_or_adjacent" });
    }

    // Derive compensatory weekday off per Labor Code 45/2019/QH14 Art. 111(3)
    // whenever a fixed statutory holiday lands on Saturday or Sunday.
    for (const h of fixed) {
      if (!isWeekendIso(h.date)) continue;
      let comp = addDaysIso(h.date, 1);
      let guard = 0;
      while ((isWeekendIso(comp) || map.has(comp)) && guard < 14) {
        comp = addDaysIso(comp, 1);
        guard += 1;
      }
      if (!map.has(comp)) {
        map.set(comp, {
          date: comp,
          name_en: `${h.name_en} (Compensatory)`,
          name_vi: `Nghỉ bù ${h.name_vi}`,
          source: "statutory_compensatory",
        });
      }
    }
  }

  if (Array.isArray(customHolidays)) {
    for (const entry of customHolidays) {
      if (typeof entry === "string" && entry.trim()) {
        const clean = entry.trim();
        parseIsoDate(clean);
        map.set(clean, {
          date: clean,
          name_en: "Custom Public Holiday",
          name_vi: "Ngày nghỉ lễ bổ sung",
          source: "custom_override",
        });
      } else if (entry && typeof entry === "object" && typeof entry.date === "string") {
        const clean = entry.date.trim();
        parseIsoDate(clean);
        map.set(clean, {
          date: clean,
          name_en: String(entry.name_en ?? "Custom Public Holiday").trim(),
          name_vi: String(entry.name_vi ?? "Ngày nghỉ lễ bổ sung").trim(),
          source: "custom_override",
        });
      } else if (entry !== undefined && entry !== null && entry !== "") {
        throw new CalendarValidationError(
          "Each custom holiday must be a YYYY-MM-DD string or { date, name_en, name_vi } object.",
        );
      }
    }
  }

  return map;
}

/**
 * Roll a non-working statutory tax filing date forward to the next business day
 * per Article 86 of Circular 80/2021/TT-BTC.
 */
export function rolloverForwardToBusinessDay(nominalDate, holidayMap) {
  parseIsoDate(nominalDate);
  let cursor = nominalDate;
  const skipped = [];
  let steps = 0;

  while ((isWeekendIso(cursor) || holidayMap.has(cursor)) && steps < 31) {
    const reasons = [];
    if (holidayMap.has(cursor)) {
      reasons.push(holidayMap.get(cursor).name_en);
    }
    if (isWeekendIso(cursor)) {
      reasons.push(DAY_NAMES_EN[getDayOfWeekUtc(cursor)]);
    }
    skipped.push(`${cursor} (${reasons.join(" / ")})`);
    cursor = addDaysIso(cursor, 1);
    steps += 1;
  }

  if (steps >= 31) {
    throw new CalendarValidationError(
      `Holiday rollover exceeded 31 consecutive non-working days from ${nominalDate}.`,
    );
  }

  return {
    nominal_date: nominalDate,
    effective_due_date: cursor,
    rollover_applied: steps > 0,
    rollover_direction: "forward",
    rollover_days: steps,
    skipped_days: skipped,
    rollover_legal_basis: steps > 0 ? "vn/tt/2021/80-tt-btc#dieu_86" : null,
  };
}

/**
 * Roll a non-working social insurance remittance date backward to the preceding business day.
 */
export function rolloverBackwardToBusinessDay(nominalDate, holidayMap) {
  parseIsoDate(nominalDate);
  let cursor = nominalDate;
  const skipped = [];
  let steps = 0;

  while ((isWeekendIso(cursor) || holidayMap.has(cursor)) && steps < 31) {
    const reasons = [];
    if (holidayMap.has(cursor)) {
      reasons.push(holidayMap.get(cursor).name_en);
    }
    if (isWeekendIso(cursor)) {
      reasons.push(DAY_NAMES_EN[getDayOfWeekUtc(cursor)]);
    }
    skipped.push(`${cursor} (${reasons.join(" / ")})`);
    cursor = addDaysIso(cursor, -1);
    steps += 1;
  }

  if (steps >= 31) {
    throw new CalendarValidationError(
      `Could not resolve preceding business day from ${nominalDate} within 31 days.`,
    );
  }

  return {
    nominal_date: nominalDate,
    effective_due_date: cursor,
    rollover_applied: steps > 0,
    rollover_direction: "backward_in_month",
    rollover_days: steps,
    skipped_days: skipped,
    rollover_legal_basis: null,
  };
}

/**
 * Resolve the last working day of a given month (used for monthly BHXH/BHYT/BHTN
 * remittance schedules when the last calendar day falls on a weekend or holiday).
 */
export function resolveLastWorkingDayOfMonth(year, month, holidayMap) {
  return rolloverBackwardToBusinessDay(lastDayOfMonthIso(year, month), holidayMap);
}

// ---------------------------------------------------------------------------
// Profile Normalization & Statutory Schedule Generation
// ---------------------------------------------------------------------------

export function getDefaultSupportedYear(nowMs = Date.now()) {
  const vnYear = Number(getTodayVietnamIsoDate(nowMs).slice(0, 4));
  if (vnYear < MIN_SUPPORTED_YEAR) return MIN_SUPPORTED_YEAR;
  if (vnYear > MAX_SUPPORTED_YEAR) return MAX_SUPPORTED_YEAR;
  return vnYear;
}

export function normalizeEnterpriseProfile(rawProfile = {}, { nowMs = Date.now() } = {}) {
  if (rawProfile && typeof rawProfile === "object" && containsServerBoundTenantField(rawProfile)) {
    throw new CalendarValidationError(
      "Client-supplied server-bound organization identifiers are strictly forbidden; tenant scope is derived from DOS_API_KEY.",
    );
  }

  const year =
    rawProfile.year !== undefined && rawProfile.year !== null && rawProfile.year !== ""
      ? Number(rawProfile.year)
      : getDefaultSupportedYear(nowMs);
  if (!Number.isInteger(year) || year < MIN_SUPPORTED_YEAR || year > MAX_SUPPORTED_YEAR) {
    throw new CalendarValidationError(
      `Unsupported calendar year "${rawProfile.year}". Supported range: ${MIN_SUPPORTED_YEAR}–${MAX_SUPPORTED_YEAR}.`,
    );
  }

  const cadence = String(rawProfile.filing_cadence ?? rawProfile.cadence ?? "quarterly")
    .trim()
    .toLowerCase();
  if (!ALLOWED_CADENCES.includes(cadence)) {
    throw new CalendarValidationError(
      `Invalid filing_cadence "${cadence}". Expected one of: ${ALLOWED_CADENCES.join(", ")}.`,
    );
  }

  const entityType = String(rawProfile.entity_type ?? "sme").trim().toLowerCase();
  if (!ALLOWED_ENTITY_TYPES.includes(entityType)) {
    throw new CalendarValidationError(
      `Invalid entity_type "${entityType}". Expected one of: ${ALLOWED_ENTITY_TYPES.join(", ")}.`,
    );
  }

  const defaultTaxMethod = entityType === "hkd" ? "direct" : "deduction";
  const rawTaxMethod =
    rawProfile.tax_method !== undefined &&
    rawProfile.tax_method !== null &&
    String(rawProfile.tax_method).trim() !== ""
      ? String(rawProfile.tax_method).trim().toLowerCase()
      : defaultTaxMethod;
  if (!ALLOWED_TAX_METHODS.includes(rawTaxMethod)) {
    throw new CalendarValidationError(
      `Invalid tax_method "${rawTaxMethod}". Expected one of: ${ALLOWED_TAX_METHODS.join(", ")}.`,
    );
  }
  if (rawTaxMethod === "presumptive" && CORPORATE_ENTITY_TYPES.has(entityType)) {
    throw new CalendarValidationError(
      `tax_method "presumptive" is only applicable to household businesses (hkd), not corporate entity_type "${entityType}".`,
    );
  }
  if (rawTaxMethod === "presumptive" && entityType === "hkd" && year >= 2026) {
    throw new CalendarValidationError(
      'tax_method "presumptive" (thuế khoán) is abolished for household businesses from 2026-01-01 under Resolution 198/2025/QH15; use "direct" for 2026+.',
    );
  }

  const fiscalYearEndMonth =
    rawProfile.fiscal_year_end_month !== undefined
      ? Number(rawProfile.fiscal_year_end_month)
      : 12;
  if (!Number.isInteger(fiscalYearEndMonth) || fiscalYearEndMonth < 1 || fiscalYearEndMonth > 12) {
    throw new CalendarValidationError("fiscal_year_end_month must be an integer between 1 and 12.");
  }

  const entityProfileId =
    rawProfile.entity_profile_id !== undefined &&
    rawProfile.entity_profile_id !== null &&
    rawProfile.entity_profile_id !== ""
      ? String(rawProfile.entity_profile_id).trim()
      : null;
  if (entityProfileId && !UUID_RE.test(entityProfileId)) {
    throw new CalendarValidationError("entity_profile_id must be a valid UUID.");
  }

  const timezone = String(rawProfile.timezone ?? VIETNAM_TIMEZONE).trim() || VIETNAM_TIMEZONE;
  if (timezone !== VIETNAM_TIMEZONE) {
    throw new CalendarValidationError(
      `Unsupported timezone "${timezone}". Vietnam statutory calendar requires "${VIETNAM_TIMEZONE}".`,
    );
  }

  if (rawProfile.custom_holidays !== undefined && !Array.isArray(rawProfile.custom_holidays)) {
    throw new CalendarValidationError("custom_holidays must be an array of YYYY-MM-DD dates.");
  }
  const customHolidays = Array.isArray(rawProfile.custom_holidays) ? rawProfile.custom_holidays : [];

  return {
    year,
    filing_cadence: cadence,
    entity_type: entityType,
    tax_method: rawTaxMethod,
    fiscal_year_end_month: fiscalYearEndMonth,
    include_bhxh: rawProfile.include_bhxh !== false,
    include_transitions: rawProfile.include_transitions !== false,
    include_annual: rawProfile.include_annual !== false,
    timezone,
    custom_holidays: customHolidays,
    entity_profile_id: entityProfileId,
    annual_revenue_vnd:
      rawProfile.annual_revenue_vnd !== undefined &&
      rawProfile.annual_revenue_vnd !== null &&
      !(typeof rawProfile.annual_revenue_vnd === "string" && rawProfile.annual_revenue_vnd.trim() === "")
        ? Number(rawProfile.annual_revenue_vnd)
        : undefined,
    employee_count:
      rawProfile.employee_count !== undefined &&
      rawProfile.employee_count !== null &&
      !(typeof rawProfile.employee_count === "string" && rawProfile.employee_count.trim() === "")
        ? Number(rawProfile.employee_count)
        : undefined,
    industry_code:
      typeof rawProfile.industry_code === "string" && rawProfile.industry_code.trim()
        ? rawProfile.industry_code.trim()
        : undefined,
    region_code:
      typeof rawProfile.region_code === "string" && rawProfile.region_code.trim()
        ? rawProfile.region_code.trim()
        : undefined,
  };
}

function buildMonthlyTaxEvents(year, entityType, holidayMap) {
  const isHkd = entityType === "hkd";
  const events = [];
  for (let dueMonth = 1; dueMonth <= 12; dueMonth += 1) {
    const periodYear = dueMonth === 1 ? year - 1 : year;
    const periodMonth = dueMonth === 1 ? 12 : dueMonth - 1;
    const periodLabel = `${periodYear}-${String(periodMonth).padStart(2, "0")}`;
    const nominal = formatIsoDate(year, dueMonth, 20);
    const rollover = rolloverForwardToBusinessDay(nominal, holidayMap);
    const taxLaw = resolveOperativeTaxAdminLaw(nominal, "dieu_44", entityType);
    const taxDecree = resolveOperativeTaxAdminDecree(nominal);

    events.push({
      id: `vn-tax-monthly-vat-pit-${periodLabel}-due-${year}-${String(dueMonth).padStart(2, "0")}`,
      category: "tax_monthly",
      categories: ["TAX", "VAT", "PIT", "MONTHLY"],
      period: periodLabel,
      title_en: isHkd
        ? `HKD Monthly VAT & PIT Declaration (${periodLabel})`
        : `Monthly VAT & PIT Filing (${periodLabel})`,
      title_vi: isHkd
        ? `Hộ kinh doanh kê khai & nộp thuế GTGT, TNCN tháng ${String(periodMonth).padStart(2, "0")}/${periodYear}`
        : `Kê khai & nộp thuế GTGT, TNCN tháng ${String(periodMonth).padStart(2, "0")}/${periodYear}`,
      description_en:
        `Monthly VAT and PIT tax declaration and payment for period ${periodLabel} — due by the 20th day of the following month under ${taxLaw.label_en} and ${taxDecree.filing_label_en}.`,
      description_vi:
        `Hạn nộp hồ sơ khai thuế và nộp thuế GTGT, TNCN theo tháng cho kỳ ${periodLabel} — chậm nhất ngày 20 tháng tiếp theo theo ${taxLaw.label_vi} và ${taxDecree.filing_label_vi}.`,
      legal_basis: [
        taxLaw.uri,
        ...taxDecree.uris,
        ...(rollover.rollover_applied ? ["vn/tt/2021/80-tt-btc#dieu_86"] : []),
      ],
      official_url: "https://thuedientu.gdt.gov.vn/",
      alarm_days: [7, 1],
      ...rollover,
    });
  }
  return events;
}

function buildQuarterlyVatPitEvents(year, entityType, holidayMap) {
  const isHkd = entityType === "hkd";
  const quarters = [
    { q: 4, periodYear: year - 1, dueMonth: 1 },
    { q: 1, periodYear: year, dueMonth: 4 },
    { q: 2, periodYear: year, dueMonth: 7 },
    { q: 3, periodYear: year, dueMonth: 10 },
  ];

  return quarters.map(({ q, periodYear, dueMonth }) => {
    const periodLabel = `Q${q}/${periodYear}`;
    const nominal = lastDayOfMonthIso(year, dueMonth);
    const rollover = rolloverForwardToBusinessDay(nominal, holidayMap);
    const taxLaw = resolveOperativeTaxAdminLaw(nominal, "dieu_44", entityType);
    const taxDecree = resolveOperativeTaxAdminDecree(nominal);

    return {
      id: `vn-tax-quarterly-vat-pit-${periodYear}-q${q}`,
      category: "tax_quarterly",
      categories: ["TAX", "VAT", "PIT", "QUARTERLY"],
      period: periodLabel,
      title_en: isHkd
        ? `HKD Quarterly VAT & PIT Declaration (${periodLabel})`
        : `Quarterly VAT & PIT Filing (${periodLabel})`,
      title_vi: isHkd
        ? `Hộ kinh doanh kê khai & nộp thuế GTGT, TNCN Quý ${q}/${periodYear}`
        : `Kê khai & nộp thuế GTGT, TNCN Quý ${q}/${periodYear}`,
      description_en:
        `Quarterly VAT and PIT tax declaration and payment for ${periodLabel} — due by the last day of the first month of the following quarter under ${taxLaw.label_en} and ${taxDecree.filing_label_en}.`,
      description_vi:
        `Hạn nộp hồ sơ khai thuế và nộp thuế GTGT, TNCN theo quý cho Quý ${q}/${periodYear} — chậm nhất ngày cuối cùng của tháng đầu quý tiếp theo theo ${taxLaw.label_vi} và ${taxDecree.filing_label_vi}.`,
      legal_basis: [
        taxLaw.uri,
        ...taxDecree.uris,
        ...(rollover.rollover_applied ? ["vn/tt/2021/80-tt-btc#dieu_86"] : []),
      ],
      official_url: "https://thuedientu.gdt.gov.vn/",
      alarm_days: [7, 1],
      ...rollover,
    };
  });
}

function buildHkdPresumptiveEvents(year, holidayMap) {
  const nominal = formatIsoDate(year, 12, 15);
  const rollover = rolloverForwardToBusinessDay(nominal, holidayMap);
  return [
    {
      id: `vn-hkd-presumptive-annual-declaration-${year}`,
      category: "tax_hkd_presumptive",
      categories: ["TAX", "HKD", "PRESUMPTIVE"],
      period: String(year),
      title_en: `HKD Presumptive Tax Transition / Annual Declaration Notice (${year})`,
      title_vi: `Hộ kinh doanh nộp thuế khoán — Thông báo/Kê khai doanh thu khoán năm ${year}`,
      description_en:
        `Household business presumptive tax declaration under Art. 51 Law 38/2019/QH14 & Circular 40/2021/TT-BTC (due Dec 15). Note: Presumptive tax is abolished from 2026-01-01 under Resolution 198/2025/QH15; prepare transition to self-declaration.`,
      description_vi:
        `Kê khai thuế khoán hộ kinh doanh theo Điều 51 Luật 38/2019/QH14 & Thông tư 40/2021/TT-BTC (hạn 15/12). Lưu ý: Hình thức thuế khoán chấm dứt từ 2026-01-01 theo Nghị quyết 198/2025/QH15; cần chuẩn bị chuyển sang kê khai.`,
      legal_basis: [
        "vn/luat/2019/38-2019-qh14#dieu_51",
        "vn/tt/2021/40-tt-btc",
        ...(rollover.rollover_applied ? ["vn/tt/2021/80-tt-btc#dieu_86"] : []),
      ],
      official_url: "https://thuedientu.gdt.gov.vn/",
      alarm_days: [14, 7, 1],
      ...rollover,
    },
  ];
}

function buildQuarterlyProvisionalCitEvents(year, fyeMonth, holidayMap) {
  const entries = [];
  for (let fq = 1; fq <= 4; fq += 1) {
    const qEndMonth = ((fyeMonth + fq * 3 - 1) % 12) + 1;
    const dueMonth = (qEndMonth % 12) + 1;
    const periodYear = dueMonth === 1 ? year - 1 : year;
    const monthEndIso = lastDayOfMonthIso(year, dueMonth);
    const taxDecree = resolveOperativeTaxAdminDecree(monthEndIso, { includeProvisionalCit: true });
    const nominal = taxDecree.isNewDecree
      ? monthEndIso
      : dueMonth === 2
        ? lastDayOfMonthIso(year, 2)
        : formatIsoDate(year, dueMonth, 30);
    const rollover = rolloverForwardToBusinessDay(nominal, holidayMap);
    const taxLaw = resolveOperativeTaxAdminLaw(nominal, "dieu_55");
    const isFiscalQ4 = fq === 4;
    const periodLabel =
      fyeMonth === 12
        ? `Q${fq}/${periodYear}`
        : `FQ${fq} (ending ${periodYear}-${String(qEndMonth).padStart(2, "0")})`;
    const dueRuleEn = taxDecree.isNewDecree
      ? "due by the last day of the first month of the following quarter"
      : "due by the 30th day of the first month of the following quarter";
    const dueRuleVi = taxDecree.isNewDecree
      ? "chậm nhất ngày cuối cùng của tháng đầu quý tiếp theo"
      : "chậm nhất ngày 30 tháng đầu quý tiếp theo";
    const q4RuleNoteEn = isFiscalQ4 ? taxDecree.provisional_cit_q4_rule_en : "";
    const q4RuleNoteVi = isFiscalQ4 ? taxDecree.provisional_cit_q4_rule_vi : "";

    entries.push({
      id: `vn-tax-provisional-cit-${periodYear}-q${fq}`,
      category: "tax_provisional_cit",
      categories: ["TAX", "CIT", "QUARTERLY"],
      period: periodLabel,
      fiscal_quarter: fq,
      title_en: `Quarterly Provisional CIT Payment (${periodLabel})`,
      title_vi: `Tạm nộp thuế TNDN ${fyeMonth === 12 ? `Quý ${fq}/${periodYear}` : `Quý tài chính ${fq} (${periodYear}-${String(qEndMonth).padStart(2, "0")})`}`,
      description_en:
        `Quarterly provisional Corporate Income Tax (CIT) payment for ${periodLabel} — ${dueRuleEn} under ${taxLaw.label_en} and ${taxDecree.provisional_cit_label_en}.${q4RuleNoteEn}`,
      description_vi:
        `Hạn tạm nộp thuế TNDN kỳ ${periodLabel} — ${dueRuleVi} theo ${taxLaw.label_vi} và ${taxDecree.provisional_cit_label_vi}.${q4RuleNoteVi}`,
      legal_basis: [
        taxLaw.uri,
        ...taxDecree.uris,
        ...(rollover.rollover_applied ? ["vn/tt/2021/80-tt-btc#dieu_86"] : []),
      ],
      official_url: "https://thuedientu.gdt.gov.vn/",
      alarm_days: [7, 1],
      ...rollover,
    });
  }
  return entries;
}

function buildAnnualPitFinalizationEvent(year, entityType, holidayMap) {
  const calendarYear = year - 1;
  const isIndividual = entityType === "individual";
  const nominal = isIndividual ? formatIsoDate(year, 4, 30) : formatIsoDate(year, 3, 31);
  const rollover = rolloverForwardToBusinessDay(nominal, holidayMap);
  const taxLaw = resolveOperativeTaxAdminLaw(nominal, "dieu_44");
  const taxDecree = resolveOperativeTaxAdminDecree(nominal);

  return {
    id: isIndividual
      ? `vn-tax-annual-pit-individual-finalization-cy${calendarYear}`
      : `vn-tax-annual-pit-finalization-cy${calendarYear}`,
    category: "tax_annual_pit",
    categories: ["TAX", "PIT", "ANNUAL"],
    period: `CY${calendarYear}`,
    title_en: isIndividual
      ? `Annual Individual PIT Self-Finalization Return (CY${calendarYear})`
      : `Annual PIT Finalization Return (Calendar Year ${calendarYear})`,
    title_vi: isIndividual
      ? `Cá nhân tự quyết toán thuế TNCN năm ${calendarYear}`
      : `Quyết toán thuế TNCN năm dương lịch ${calendarYear} (tổ chức trả thu nhập)`,
    description_en: isIndividual
      ? taxDecree.isNewDecree
        ? `Annual Personal Income Tax (PIT) self-finalization return for calendar year ${calendarYear} — due by the last day of the 4th month after calendar year-end under ${taxLaw.label_en} and ${taxDecree.label_en}.`
        : `Annual Personal Income Tax (PIT) self-finalization return for calendar year ${calendarYear} — due by the last day of the 4th month after calendar year-end under ${taxLaw.label_en}.`
      : `Annual Personal Income Tax (PIT) finalization return for calendar year ${calendarYear} — always assessed on the calendar year and due by the last day of March under ${taxLaw.label_en} and ${taxDecree.label_en}.`,
    description_vi: isIndividual
      ? taxDecree.isNewDecree
        ? `Hạn cá nhân trực tiếp quyết toán thuế TNCN năm ${calendarYear} — chậm nhất ngày cuối cùng của tháng thứ 4 kể từ ngày kết thúc năm dương lịch theo ${taxLaw.label_vi} và ${taxDecree.label_vi}.`
        : `Hạn cá nhân trực tiếp quyết toán thuế TNCN năm ${calendarYear} — chậm nhất ngày cuối cùng của tháng thứ 4 kể từ ngày kết thúc năm dương lịch theo ${taxLaw.label_vi}.`
      : `Hạn tổ chức trả thu nhập nộp hồ sơ quyết toán thuế TNCN cho năm dương lịch ${calendarYear} — luôn tính theo năm dương lịch, chậm nhất ngày cuối tháng 3 theo ${taxLaw.label_vi} và ${taxDecree.label_vi}.`,
    legal_basis: [
      taxLaw.uri,
      ...taxDecree.uris,
      ...(rollover.rollover_applied ? ["vn/tt/2021/80-tt-btc#dieu_86"] : []),
    ],
    official_url: "https://thuedientu.gdt.gov.vn/",
    alarm_days: [30, 14, 7, 1],
    ...rollover,
  };
}

function buildCorporateAnnualCitAndFsEvents(year, fyeMonth, holidayMap) {
  const dueMonth = ((fyeMonth + 3 - 1) % 12) + 1;
  const fyeYear = dueMonth <= 3 ? year - 1 : year;
  const fyeEndIso = lastDayOfMonthIso(fyeYear, fyeMonth);
  const fyeLabel = `FY${fyeYear} (ending ${fyeEndIso})`;

  // Annual CIT Finalization: last day of the 3rd month after fiscal year-end
  const citNominal = lastDayOfMonthIso(year, dueMonth);
  const citRollover = rolloverForwardToBusinessDay(citNominal, holidayMap);
  const taxLaw = resolveOperativeTaxAdminLaw(citNominal, "dieu_44");
  const taxDecree = resolveOperativeTaxAdminDecree(citNominal);

  // Annual Financial Statements & Statutory Audit Filing: strictly 90 days after fiscal year-end
  // under Art. 29(3) Law on Accounting 88/2015/QH13 (differs from end-of-3rd-month for Mar/Jun/Sep FYEs!)
  const fsNominal = addDaysIso(fyeEndIso, 90);
  const fsRollover = rolloverForwardToBusinessDay(fsNominal, holidayMap);

  return [
    {
      id: `vn-tax-annual-cit-finalization-fy${fyeYear}`,
      category: "tax_annual_cit",
      categories: ["TAX", "CIT", "ANNUAL"],
      period: `FY${fyeYear}`,
      title_en: `Annual CIT Finalization Return (${fyeLabel})`,
      title_vi: `Quyết toán thuế TNDN năm (${fyeLabel})`,
      description_en:
        `Annual Corporate Income Tax (CIT) finalization return and balance payment for ${fyeLabel} — due by the last day of the 3rd month after fiscal year-end under ${taxLaw.label_en} and ${taxDecree.label_en}.`,
      description_vi:
        `Hạn nộp hồ sơ quyết toán thuế TNDN và nộp số thuế còn thiếu cho ${fyeLabel} — chậm nhất ngày cuối cùng của tháng thứ 3 kể từ ngày kết thúc năm tài chính theo ${taxLaw.label_vi} và ${taxDecree.label_vi}.`,
      legal_basis: [
        taxLaw.uri,
        ...taxDecree.uris,
        ...(citRollover.rollover_applied ? ["vn/tt/2021/80-tt-btc#dieu_86"] : []),
      ],
      official_url: "https://thuedientu.gdt.gov.vn/",
      alarm_days: [30, 14, 7, 1],
      ...citRollover,
    },
    {
      id: `vn-accounting-annual-audited-fs-fy${fyeYear}`,
      category: "financial_statements",
      categories: ["ACCOUNTING", "AUDIT", "ANNUAL"],
      period: `FY${fyeYear}`,
      title_en: `Annual Financial Statements & Statutory Audit Filing (${fyeLabel})`,
      title_vi: `Nộp Báo cáo tài chính năm & Báo cáo kiểm toán độc lập (${fyeLabel})`,
      description_en:
        `Submission of annual financial statements (and independent statutory audit report for FDI, public-interest, and mandatory-audit enterprises) for ${fyeLabel} — due within 90 days after fiscal year-end under Art. 29(3) Law on Accounting 88/2015/QH13 and Law on Independent Audit 67/2011/QH12.`,
      description_vi:
        `Hạn nộp Báo cáo tài chính năm (kèm Báo cáo kiểm toán độc lập đối với doanh nghiệp FDI, đơn vị có lợi ích công chúng và đối tượng bắt buộc kiểm toán) cho ${fyeLabel} — chậm nhất trong thời hạn 90 ngày kể từ ngày kết thúc kỳ kế toán năm theo Điều 29(3) Luật Kế toán 88/2015/QH13 và Luật Kiểm toán độc lập 67/2011/QH12.`,
      legal_basis: [
        "vn/luat/2015/88-2015-qh13#dieu_29",
        "vn/luat/2011/67-2011-qh12",
        ...(fsRollover.rollover_applied ? ["vn/tt/2021/80-tt-btc#dieu_86"] : []),
      ],
      official_url: "https://thuedientu.gdt.gov.vn/",
      alarm_days: [30, 14, 7, 1],
      ...fsRollover,
    },
  ];
}

function buildBhxhMonthlyEvents(year, holidayMap) {
  const events = [];
  for (let dueMonth = 1; dueMonth <= 12; dueMonth += 1) {
    const dueMonthIso = `${year}-${String(dueMonth).padStart(2, "0")}`;
    if (year === 2025 && dueMonth === 7) {
      continue;
    }

    const isLegacyLaw = year === 2025 && dueMonth <= 6;
    const periodYear = isLegacyLaw ? year : dueMonth === 1 ? year - 1 : year;
    const periodMonth = isLegacyLaw ? dueMonth : dueMonth === 1 ? 12 : dueMonth - 1;
    const periodLabel = `${periodYear}-${String(periodMonth).padStart(2, "0")}`;
    const resolution = resolveLastWorkingDayOfMonth(year, dueMonth, holidayMap);

    const legalBasis = isLegacyLaw
      ? ["vn/luat/2014/58-2014-qh13", "vn/luat/2024/41-2024-qh15"]
      : ["vn/luat/2024/41-2024-qh15#dieu_34"];

    events.push({
      id: `vn-bhxh-monthly-contribution-${periodLabel}-due-${dueMonthIso}`,
      category: "bhxh_monthly",
      categories: ["BHXH", "BHYT", "BHTN", "LABOR", "MONTHLY"],
      period: periodLabel,
      title_en: `Monthly BHXH / BHYT / BHTN Contribution (Period ${periodLabel})`,
      title_vi: `Đóng BHXH, BHYT, BHTN bắt buộc (kỳ ${String(periodMonth).padStart(2, "0")}/${periodYear})`,
      description_en: isLegacyLaw
        ? `Monthly compulsory Social Insurance (BHXH), Health Insurance (BHYT), and Unemployment Insurance (BHTN) remittance for period ${periodLabel} — due by the last working day of the same month under Law 58/2014/QH13 (superseded by Law 41/2024/QH15 effective 2025-07-01).`
        : `Monthly compulsory Social Insurance (BHXH), Health Insurance (BHYT), and Unemployment Insurance (BHTN) statutory deadline for payroll period ${periodLabel} — due no later than the last day (last working day) of the following month (${dueMonthIso}) under Art. 34(4) Social Insurance Law 41/2024/QH15 (effective 2025-07-01, superseding Law 58/2014/QH13).`,
      description_vi: isLegacyLaw
        ? `Hạn đóng BHXH, BHYT, BHTN bắt buộc kỳ ${String(periodMonth).padStart(2, "0")}/${periodYear} — chậm nhất ngày làm việc cuối cùng của tháng theo Luật BHXH 58/2014/QH13 (được thay thế bởi Luật 41/2024/QH15 từ 2025-07-01).`
        : `Hạn luật định đóng BHXH, BHYT, BHTN bắt buộc cho kỳ lương ${String(periodMonth).padStart(2, "0")}/${periodYear} — chậm nhất ngày cuối cùng (ngày làm việc cuối cùng) của tháng tiếp theo (${dueMonthIso}) theo Điều 34(4) Luật BHXH 41/2024/QH15 (có hiệu lực từ 2025-07-01, thay thế Luật 58/2014/QH13).`,
      legal_basis: legalBasis,
      official_url: "https://dichvucong.baohiemxahoi.gov.vn/",
      alarm_days: [7, 1],
      ...resolution,
    });
  }
  return events;
}

function buildStatutoryTransitionEvents(year) {
  return STATUTORY_TRANSITIONS.filter((t) => t.date.startsWith(`${year}-`)).map((t) => ({
    id: t.id,
    category: t.category,
    categories: [...t.categories],
    period: t.date,
    title_en: t.title_en,
    title_vi: t.title_vi,
    description_en: t.description_en,
    description_vi: t.description_vi,
    legal_basis: [...t.legal_basis],
    official_url: t.official_url,
    alarm_days: [...t.alarm_days],
    nominal_date: t.date,
    effective_due_date: t.date,
    rollover_applied: false,
    rollover_direction: "none",
    rollover_days: 0,
    skipped_days: [],
    rollover_legal_basis: null,
  }));
}

function compareEvents(a, b) {
  if (a.effective_due_date !== b.effective_due_date) {
    return a.effective_due_date < b.effective_due_date ? -1 : 1;
  }
  if (a.nominal_date !== b.nominal_date) {
    return a.nominal_date < b.nominal_date ? -1 : 1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Deterministically generate the Vietnam Statutory Legal, Tax & BHXH Deadline
 * schedule for the requested year & enterprise profile (100% offline-capable).
 */
export function generateStatutorySchedule(
  rawProfile = {},
  { generatedAtUtc = null, nowMs = Date.now() } = {},
) {
  const profile = normalizeEnterpriseProfile(rawProfile, { nowMs });
  const holidayMap = buildVietnamHolidayMap(profile.year, profile.custom_holidays);
  const isCorporate = CORPORATE_ENTITY_TYPES.has(profile.entity_type);
  const isHkd = profile.entity_type === "hkd";
  const isIndividual = profile.entity_type === "individual";

  const events = [];

  if (isCorporate) {
    if (profile.filing_cadence === "monthly") {
      events.push(...buildMonthlyTaxEvents(profile.year, profile.entity_type, holidayMap));
    } else {
      events.push(...buildQuarterlyVatPitEvents(profile.year, profile.entity_type, holidayMap));
    }
    events.push(
      ...buildQuarterlyProvisionalCitEvents(profile.year, profile.fiscal_year_end_month, holidayMap),
    );
  } else if (isHkd) {
    if (profile.tax_method === "presumptive") {
      events.push(...buildHkdPresumptiveEvents(profile.year, holidayMap));
    } else if (profile.filing_cadence === "monthly") {
      events.push(...buildMonthlyTaxEvents(profile.year, profile.entity_type, holidayMap));
    } else {
      events.push(...buildQuarterlyVatPitEvents(profile.year, profile.entity_type, holidayMap));
    }
  }

  if (profile.include_annual) {
    if (isCorporate) {
      events.push(buildAnnualPitFinalizationEvent(profile.year, profile.entity_type, holidayMap));
      events.push(
        ...buildCorporateAnnualCitAndFsEvents(
          profile.year,
          profile.fiscal_year_end_month,
          holidayMap,
        ),
      );
    } else if (isIndividual) {
      events.push(buildAnnualPitFinalizationEvent(profile.year, "individual", holidayMap));
    }
  }

  if (profile.include_bhxh && !isIndividual) {
    events.push(...buildBhxhMonthlyEvents(profile.year, holidayMap));
  }

  if (profile.include_transitions) {
    events.push(...buildStatutoryTransitionEvents(profile.year));
  }

  events.sort(compareEvents);

  const holidaysApplied = Array.from(holidayMap.values())
    .filter((h) => h.date.startsWith(`${profile.year}-`))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const rolloverCount = events.filter((e) => e.rollover_applied).length;
  const resolvedGeneratedAt = generatedAtUtc ?? `${profile.year}-01-01T00:00:00Z`;

  return {
    schema_version: "1.0.0",
    generator: `vn-statutory-deadline-calendar/${PACKAGE_VERSION}`,
    mode: "offline_deterministic",
    generated_at_utc: resolvedGeneratedAt,
    profile,
    holidays_applied: holidaysApplied,
    summary: {
      total_events: events.length,
      rollover_adjusted_events: rolloverCount,
      tax_events: events.filter((e) => e.category.startsWith("tax_")).length,
      accounting_events: events.filter((e) => e.category === "financial_statements").length,
      bhxh_events: events.filter((e) => e.category === "bhxh_monthly").length,
      transition_events: events.filter((e) => e.category === "regulatory_cutover").length,
      live_enrichment_events: 0,
    },
    events,
    enrichment: {
      enabled: false,
      status: "offline",
      periods_queried: [],
      obligations_added: 0,
      changes_added: 0,
      unapproved_rules_rejected: 0,
      null_due_date_skipped: 0,
      warnings: [],
    },
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

// ---------------------------------------------------------------------------
// Optional Live Enrichment via DOS Legal Core (`https://api.dos.ai/v1/law`)
// ---------------------------------------------------------------------------

function buildObligationsRequestBody(profile, periodYm) {
  if (!PERIOD_YM_RE.test(periodYm)) {
    throw new CalendarValidationError(`Invalid period_ym "${periodYm}" (expected YYYY-MM).`);
  }
  if (profile.entity_profile_id) {
    return {
      entity_profile_id: profile.entity_profile_id,
      period_ym: periodYm,
    };
  }
  const entityProfile = {
    entity_type: profile.entity_type,
    tax_method: profile.tax_method,
  };
  if (Number.isFinite(profile.annual_revenue_vnd) && profile.annual_revenue_vnd >= 0) {
    entityProfile.annual_revenue_vnd = profile.annual_revenue_vnd;
  }
  if (Number.isInteger(profile.employee_count) && profile.employee_count >= 0) {
    entityProfile.employee_count = profile.employee_count;
  }
  if (profile.industry_code) {
    entityProfile.industry_code = profile.industry_code;
  }
  if (profile.region_code) {
    entityProfile.region_code = profile.region_code;
  }
  return {
    entity_profile: entityProfile,
    period_ym: periodYm,
  };
}

function isSocialInsuranceDomain(domain) {
  const lower = String(domain ?? "").trim().toLowerCase();
  return (
    lower === "bhxh" ||
    lower === "social-insurance" ||
    lower === "social_insurance" ||
    lower.includes("bhxh") ||
    lower.includes("social-insurance")
  );
}

/**
 * Generate a statutory schedule and optionally enrich it with live DOS Legal Core
 * calls to `POST /v1/law/compliance/obligations` (all 12 months by default with
 * bounded concurrency + overall deadline, Gate 4 `human_approved` enforced) and
 * `POST /v1/law/recent-changes` (with `preliminary: true` tagging).
 */
export async function generateEnrichedStatutorySchedule(
  rawProfile = {},
  {
    offline = true,
    apiKey = "",
    baseUrl = DEFAULT_API_BASE_URL,
    allowLoopbackHttp = false,
    enrichPeriods = null,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    enrichmentDeadlineMs = DEFAULT_ENRICHMENT_DEADLINE_MS,
    fetchImpl = globalThis.fetch,
    nowMs = () => Date.now(),
    generatedAtUtc = null,
  } = {},
) {
  const currentNowMs = () => (typeof nowMs === "function" ? nowMs() : Number(nowMs));
  const nowVal = currentNowMs();
  const schedule = generateStatutorySchedule(rawProfile, {
    generatedAtUtc: generatedAtUtc ?? (offline ? null : new Date(nowVal).toISOString()),
    nowMs: nowVal,
  });
  if (offline) {
    return schedule;
  }

  const trimmedKey = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!trimmedKey || trimmedKey === "dos_sk_replace_me") {
    schedule.enrichment = {
      enabled: true,
      status: "skipped_missing_api_key",
      periods_queried: [],
      obligations_added: 0,
      changes_added: 0,
      unapproved_rules_rejected: 0,
      null_due_date_skipped: 0,
      warnings: [
        "Live enrichment skipped: DOS_API_KEY is missing or still set to the placeholder value. Returning deterministic statutory schedule.",
      ],
    };
    return schedule;
  }

  const normalizedBaseUrl = validateApiBaseUrl(baseUrl, { allowLoopbackHttp });
  const secretsToRedact = [trimmedKey];
  const authHeaders = { Authorization: `Bearer ${trimmedKey}` };
  const year = schedule.profile.year;
  const holidayMap = buildVietnamHolidayMap(year, schedule.profile.custom_holidays);

  const allYearPeriods = [
    `${year - 1}-12`,
    ...Array.from({ length: 12 }, (_, idx) => `${year}-${String(idx + 1).padStart(2, "0")}`),
  ];
  const periods =
    Array.isArray(enrichPeriods) && enrichPeriods.length > 0
      ? Array.from(new Set(enrichPeriods.map((p) => String(p).trim()).filter(Boolean))).slice(0, 13)
      : allYearPeriods;

  const warnings = [];
  const uncoveredPeriods = allYearPeriods.filter((p) => !periods.includes(p));
  if (uncoveredPeriods.length > 0) {
    warnings.push(
      `Partial live enrichment: queried ${periods.length}/${allYearPeriods.length} periods; uncovered periods not queried: ${uncoveredPeriods.join(", ")}.`,
    );
  }

  const deadlineAt = Date.now() + enrichmentDeadlineMs;
  const remainingTimeout = () => Math.max(250, Math.min(timeoutMs, deadlineAt - Date.now()));

  // 1. Query POST /v1/law/compliance/obligations with bounded concurrency & overall deadline
  const obligationResults = new Array(periods.length);
  let nextIdx = 0;
  let deadlineExceeded = false;

  const runWorker = async () => {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= periods.length) return;
      const periodYm = periods[idx];
      if (Date.now() >= deadlineAt) {
        deadlineExceeded = true;
        obligationResults[idx] = {
          periodYm,
          res: {
            ok: false,
            error: {
              code: "ENRICHMENT_DEADLINE_EXCEEDED",
              message: `Overall live enrichment deadline (${enrichmentDeadlineMs}ms) reached before querying ${periodYm}.`,
            },
          },
        };
        continue;
      }

      let body;
      try {
        body = buildObligationsRequestBody(schedule.profile, periodYm);
      } catch (err) {
        obligationResults[idx] = {
          periodYm,
          validationError: err instanceof Error ? err.message : String(err),
        };
        continue;
      }

      const res = await fetchJsonStrict(`${normalizedBaseUrl}/compliance/obligations`, {
        method: "POST",
        headers: authHeaders,
        body,
        timeoutMs: remainingTimeout(),
        secretsToRedact,
        fetchImpl,
      });
      obligationResults[idx] = { periodYm, res };
    }
  };

  // Start bounded workers + recent-changes concurrently (skip recent-changes when include_transitions is false)
  // Use canonical OpenAPI domain slug "social_insurance" and look back to `${year - 1}-01-01`
  // so laws published in year-1 with effective_from in year are never missed.
  const workerCount = Math.min(ENRICHMENT_CONCURRENCY, Math.max(1, periods.length));
  const changesSinceDate = `${year - 1}-01-01`;
  const changesPromise = schedule.profile.include_transitions
    ? fetchJsonStrict(`${normalizedBaseUrl}/recent-changes`, {
        method: "POST",
        headers: authHeaders,
        body: {
          since_date: changesSinceDate,
          domains: ["tax", "e-invoices", "accounting", "labor", "social_insurance", "enterprise"],
        },
        timeoutMs: remainingTimeout(),
        secretsToRedact,
        fetchImpl,
      })
    : Promise.resolve({ ok: true, skipped: true, data: { changes: [] } });

  await Promise.all([
    ...Array.from({ length: workerCount }, () => runWorker()),
    changesPromise,
  ]);
  const changesRes = await changesPromise;

  const addedEvents = [];
  const seenIds = new Set(schedule.events.map((e) => e.id));
  const existingCutoverKeys = new Set(
    schedule.events
      .filter((e) => e.category === "regulatory_cutover" && Array.isArray(e.legal_basis) && e.legal_basis[0])
      .map((e) => `${e.effective_due_date}|${String(e.legal_basis[0]).toLowerCase()}`),
  );
  let obligationsAdded = 0;
  let changesAdded = 0;
  let unapprovedRulesRejected = 0;
  let nullDueDateSkipped = 0;
  let upstreamFailures = 0;

  for (const item of obligationResults) {
    if (!item) continue;
    const { periodYm, res, validationError } = item;
    if (validationError) {
      warnings.push(validationError);
      continue;
    }
    if (!res.ok) {
      upstreamFailures += 1;
      warnings.push(
        `POST /compliance/obligations (${periodYm}) failed [${res.error?.code}]: ${res.error?.message}`,
      );
      continue;
    }

    const payload = res.data ?? {};
    if (Array.isArray(payload.warnings)) {
      for (const w of payload.warnings) {
        if (typeof w === "string" && w.trim()) {
          warnings.push(`[obligations ${periodYm}] ${redactSecrets(w.trim(), secretsToRedact)}`);
        }
      }
    }

    const rules = Array.isArray(payload.obligations) ? payload.obligations : [];
    for (const rule of rules) {
      const hasApprovedStatus = rule?.status === "human_approved";
      const hasSourceVersions =
        Array.isArray(rule?.source_version_ids) &&
        rule.source_version_ids.length > 0 &&
        rule.source_version_ids.every((id) => typeof id === "string" && id.trim().length > 0);

      if (!hasApprovedStatus || !hasSourceVersions) {
        unapprovedRulesRejected += 1;
        warnings.push(
          `Gate 4 fail-closed: rejected unapproved or ungrounded obligation rule "${rule?.rule_code ?? "unknown"}" (status="${rule?.status ?? "missing"}").`,
        );
        continue;
      }

      if (rule.due_date === null || rule.due_date === undefined) {
        nullDueDateSkipped += 1;
        warnings.push(
          `Skipped approved obligation rule "${rule.rule_code}" for ${periodYm}: due_date is null (event-triggered or non-periodic obligation).`,
        );
        continue;
      }
      if (typeof rule.due_date !== "string" || !ISO_DATE_RE.test(rule.due_date)) {
        warnings.push(
          `Skipped approved obligation rule "${rule.rule_code}" for ${periodYm}: invalid due_date "${rule.due_date}".`,
        );
        continue;
      }
      try {
        parseIsoDate(rule.due_date);
      } catch {
        warnings.push(
          `Skipped approved obligation rule "${rule.rule_code}" for ${periodYm}: non-existent calendar date "${rule.due_date}".`,
        );
        continue;
      }
      if (!rule.due_date.startsWith(`${year}-`)) {
        warnings.push(
          `Skipped approved obligation rule "${rule.rule_code}" for ${periodYm}: due_date "${rule.due_date}" falls outside target calendar year ${year}.`,
        );
        continue;
      }

      if (isSocialInsuranceDomain(rule.domain) && !schedule.profile.include_bhxh) {
        continue;
      }

      // Match strictly on underscore/hyphen-delimited tokens (never loose substrings so e.g.
      // "FDI_CAPITAL_QUARTERLY_REPORT" never falsely matches "PIT", and "VAT_NONCASH_THRESHOLD"
      // is never absorbed into a filing VEVENT).
      const codeTokens = new Set(
        String(rule.rule_code ?? "")
          .toUpperCase()
          .split(/[^A-Z0-9]+/)
          .filter(Boolean),
      );
      const isFilingRule =
        codeTokens.has("FILING") ||
        codeTokens.has("DECLARATION") ||
        codeTokens.has("RETURN") ||
        codeTokens.has("FINALIZATION") ||
        codeTokens.has("CONTRIBUTION") ||
        codeTokens.has("REMITTANCE");
      const isVatOrPitToken = codeTokens.has("VAT") || codeTokens.has("PIT");

      if (
        isFilingRule &&
        isVatOrPitToken &&
        schedule.profile.filing_cadence === "quarterly" &&
        codeTokens.has("MONTHLY")
      ) {
        warnings.push(
          `Skipped live obligation "${rule.rule_code}" (${periodYm}): monthly VAT/PIT filing rule does not match profile filing_cadence "quarterly".`,
        );
        continue;
      }
      if (
        isFilingRule &&
        isVatOrPitToken &&
        schedule.profile.filing_cadence === "monthly" &&
        codeTokens.has("QUARTERLY")
      ) {
        warnings.push(
          `Skipped live obligation "${rule.rule_code}" (${periodYm}): quarterly VAT/PIT filing rule does not match profile filing_cadence "monthly".`,
        );
        continue;
      }

      const rollover = isSocialInsuranceDomain(rule.domain)
        ? rolloverBackwardToBusinessDay(rule.due_date, holidayMap)
        : rolloverForwardToBusinessDay(rule.due_date, holidayMap);

      // Deduplicate only exact filing/contribution rules against unmerged built-in events on the same due date
      let targetBuiltinCategory = null;
      if (isFilingRule) {
        if (isVatOrPitToken && codeTokens.has("MONTHLY")) targetBuiltinCategory = "tax_monthly";
        else if (isVatOrPitToken && codeTokens.has("QUARTERLY")) targetBuiltinCategory = "tax_quarterly";
        else if (codeTokens.has("CIT") && codeTokens.has("PROVISIONAL")) targetBuiltinCategory = "tax_provisional_cit";
        else if (codeTokens.has("PIT") && codeTokens.has("ANNUAL")) targetBuiltinCategory = "tax_annual_pit";
        else if (codeTokens.has("CIT") && codeTokens.has("ANNUAL")) targetBuiltinCategory = "tax_annual_cit";
        else if (isSocialInsuranceDomain(rule.domain) || codeTokens.has("BHXH")) targetBuiltinCategory = "bhxh_monthly";
      }

      const duplicateBuiltin = targetBuiltinCategory
        ? schedule.events.find(
            (e) =>
              e.effective_due_date === rollover.effective_due_date &&
              e.category === targetBuiltinCategory &&
              !e.rule_code,
          )
        : null;
      if (duplicateBuiltin) {
        duplicateBuiltin.rule_code = rule.rule_code;
        duplicateBuiltin.rule_status = rule.status;
        duplicateBuiltin.source_version_ids = [...rule.source_version_ids];
        warnings.push(
          `Merged approved live obligation "${rule.rule_code}" (${periodYm}) into built-in event "${duplicateBuiltin.id}".`,
        );
        continue;
      }

      const id = `dos-obligation-${String(rule.rule_code).toLowerCase().replace(/[^a-z0-9-]+/g, "-")}-${periodYm}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);

      addedEvents.push({
        id,
        category: "dos_live_obligation",
        categories: ["DOS_LEGAL_CORE", String(rule.domain ?? "compliance").toUpperCase()],
        period: periodYm,
        title_en: `[DOS Rule ${rule.rule_code}] ${rule.title}`,
        title_vi: "",
        description_en: `Human-approved compliance obligation (${rule.rule_code}, domain: ${rule.domain}) retrieved live from DOS Legal Core for period ${periodYm}.`,
        description_vi: `Nghĩa vụ tuân thủ đã được phê duyệt (${rule.rule_code}, lĩnh vực: ${rule.domain}) truy vấn trực tiếp từ DOS Legal Core cho kỳ ${periodYm}.`,
        legal_basis: [`rule:${rule.rule_code}`],
        rule_code: rule.rule_code,
        rule_status: rule.status,
        source_version_ids: [...rule.source_version_ids],
        official_url: "https://luat.app/",
        alarm_days: [7, 1],
        ...rollover,
      });
      obligationsAdded += 1;
    }
  }

  if (!schedule.profile.include_transitions) {
    // Transitions explicitly excluded by profile
  } else if (!changesRes.ok) {
    upstreamFailures += 1;
    warnings.push(
      `POST /recent-changes failed [${changesRes.error?.code}]: ${changesRes.error?.message}`,
    );
  } else {
    const changes = Array.isArray(changesRes.data?.changes) ? changesRes.data.changes : [];
    for (const item of changes) {
      if (typeof item?.effective_from !== "string" || !ISO_DATE_RE.test(item.effective_from)) {
        continue;
      }
      try {
        parseIsoDate(item.effective_from);
      } catch {
        continue;
      }
      if (!item.effective_from.startsWith(`${year}-`)) {
        continue;
      }

      // Deduplicate against built-in regulatory_cutover milestones matching (effective_date, primary doc_uri)
      if (item.doc_uri) {
        const cutoverKey = `${item.effective_from}|${String(item.doc_uri).toLowerCase()}`;
        if (existingCutoverKeys.has(cutoverKey)) {
          continue;
        }
      }

      const slugSource = `${item.doc_uri ?? item.doc_number ?? "change"}-${item.effective_from}`;
      const id = `dos-change-${slugSource.toLowerCase().replace(/[^a-z0-9-]+/g, "-")}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);

      const isPreliminary = item.preliminary === true;
      const safeOfficialUrl = sanitizeOfficialLegalUrl(item.official_url) ?? "https://luat.app/";
      addedEvents.push({
        id,
        category: "dos_recent_change",
        categories: [
          "DOS_LEGAL_WATCH",
          String(item.impact_level ?? "medium").toUpperCase(),
          ...(Array.isArray(item.domains)
            ? item.domains.slice(0, 3).map((d) => String(d).toUpperCase())
            : []),
        ],
        period: item.effective_from,
        title_en: `${item.doc_number ?? item.doc_uri}: ${item.title ?? "Regulatory Change"}`,
        title_vi: "",
        description_en: `DOS Legal Core regulatory change (${item.change_type ?? "amended"}, impact: ${item.impact_level ?? "medium"}). Effective from ${item.effective_from}.`,
        description_vi: `Cập nhật thay đổi pháp lý từ DOS Legal Core (${item.change_type ?? "amended"}, mức độ tác động: ${item.impact_level ?? "medium"}). Hiệu lực từ ${item.effective_from}.`,
        legal_basis: item.doc_uri ? [String(item.doc_uri)] : [],
        preliminary: isPreliminary,
        official_url: safeOfficialUrl,
        alarm_days: [14, 3],
        nominal_date: item.effective_from,
        effective_due_date: item.effective_from,
        rollover_applied: false,
        rollover_direction: "none",
        rollover_days: 0,
        skipped_days: [],
        rollover_legal_basis: null,
      });
      changesAdded += 1;
    }
  }

  schedule.events.push(...addedEvents);
  schedule.events.sort(compareEvents);
  schedule.mode = "live_enriched";
  schedule.summary.total_events = schedule.events.length;
  schedule.summary.rollover_adjusted_events = schedule.events.filter((e) => e.rollover_applied).length;
  schedule.summary.live_enrichment_events = addedEvents.length;

  let status;
  if (upstreamFailures === 0 && uncoveredPeriods.length === 0 && !deadlineExceeded) {
    status = "ok";
  } else if (upstreamFailures === 0 && uncoveredPeriods.length > 0) {
    status = "partial";
  } else if (obligationsAdded > 0 || changesAdded > 0) {
    status = "partial";
  } else {
    status = "degraded";
  }

  schedule.enrichment = {
    enabled: true,
    status,
    periods_queried: periods,
    obligations_added: obligationsAdded,
    changes_added: changesAdded,
    unapproved_rules_rejected: unapprovedRulesRejected,
    null_due_date_skipped: nullDueDateSkipped,
    warnings: redactSecrets(warnings, secretsToRedact),
  };

  return schedule;
}

/**
 * Generate and merge schedules across EVERY year covered by `[fromDate, fromDate + windowDays]`,
 * defaulting the start year from `fromDate` (never truncating New Year-spanning windows!).
 * Throws `CalendarValidationError` if the entire window lies outside 2025–2027, and attaches
 * explicit warnings if part of the window extends outside 2025–2027.
 */
export async function generateScheduleForReminderWindow(
  rawProfile = {},
  {
    fromDate,
    windowDays = 14,
    offline = true,
    apiKey = "",
    baseUrl = DEFAULT_API_BASE_URL,
    allowLoopbackHttp = false,
    enrichPeriods = null,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    enrichmentDeadlineMs = DEFAULT_ENRICHMENT_DEADLINE_MS,
    scheduleCache = null,
    fetchImpl = globalThis.fetch,
    nowMs = () => Date.now(),
  } = {},
) {
  const currentNowMs = typeof nowMs === "function" ? nowMs() : Number(nowMs);
  const cleanFrom = String(fromDate ?? getTodayVietnamIsoDate(currentNowMs)).trim();
  const startParsed = parseIsoDate(cleanFrom);
  const days = Number(windowDays);
  if (!Number.isInteger(days) || days < 0 || days > 366) {
    throw new CalendarValidationError("windowDays must be an integer between 0 and 366.");
  }
  const endDate = addDaysIso(cleanFrom, days);
  const endParsed = parseIsoDate(endDate);

  const spannedYears = [];
  for (let y = startParsed.year; y <= endParsed.year; y += 1) {
    spannedYears.push(y);
  }
  const supportedInSpan = spannedYears.filter(
    (y) => y >= MIN_SUPPORTED_YEAR && y <= MAX_SUPPORTED_YEAR,
  );
  const unsupportedInSpan = spannedYears.filter(
    (y) => y < MIN_SUPPORTED_YEAR || y > MAX_SUPPORTED_YEAR,
  );

  if (supportedInSpan.length === 0) {
    throw new CalendarValidationError(
      `Reminder window ${cleanFrom}..${endDate} falls outside supported statutory calendar years (${MIN_SUPPORTED_YEAR}–${MAX_SUPPORTED_YEAR}).`,
    );
  }

  const windowWarnings = [];
  if (unsupportedInSpan.length > 0) {
    windowWarnings.push(
      `Reminder window ${cleanFrom}..${endDate} partially extends outside supported statutory calendar years (${MIN_SUPPORTED_YEAR}–${MAX_SUPPORTED_YEAR}); events in ${unsupportedInSpan.join(", ")} are not covered.`,
    );
  }

  const schedules = [];
  for (const y of supportedInSpan) {
    const yearProfile = { ...rawProfile, year: y };
    let switchedFrom2025Presumptive = false;
    if (
      String(yearProfile.entity_type ?? "").trim().toLowerCase() === "hkd" &&
      String(yearProfile.tax_method ?? "").trim().toLowerCase() === "presumptive" &&
      y >= 2026
    ) {
      yearProfile.tax_method = "direct";
      switchedFrom2025Presumptive = true;
      windowWarnings.push(
        `HKD presumptive tax (thuế khoán) is abolished from 2026-01-01 under Resolution 198/2025/QH15; switched ${y} reminder schedule to tax_method "direct".`,
      );
    }

    const yearPeriods =
      Array.isArray(enrichPeriods) && enrichPeriods.length > 0
        ? enrichPeriods.filter((p) => p.startsWith(`${y}-`) || p === `${y - 1}-12`)
        : null;
    const effectivePeriods = yearPeriods && yearPeriods.length > 0 ? yearPeriods : enrichPeriods;

    const computeYearSchedule = () =>
      generateEnrichedStatutorySchedule(yearProfile, {
        offline,
        apiKey,
        baseUrl,
        allowLoopbackHttp,
        enrichPeriods: effectivePeriods,
        timeoutMs,
        enrichmentDeadlineMs,
        fetchImpl,
        nowMs: currentNowMs,
      });

    let sched;
    if (!offline && scheduleCache) {
      const cacheKey = JSON.stringify({
        profile: normalizeEnterpriseProfile(yearProfile, { nowMs: currentNowMs }),
        enrichPeriods: effectivePeriods ?? null,
      });
      sched = await scheduleCache.getOrCompute(cacheKey, currentNowMs, computeYearSchedule);
    } else {
      sched = await computeYearSchedule();
    }
    if (switchedFrom2025Presumptive && y === 2026) {
      // HKD was on presumptive tax during 2025, so there is no Q4/2025 or 2025-12 self-declaration due in Jan/Feb 2026
      sched = {
        ...sched,
        events: sched.events.filter(
          (e) =>
            !(
              (e.category === "tax_quarterly" || e.category === "tax_monthly") &&
              String(e.period ?? "").includes("2025")
            ),
        ),
      };
    }
    schedules.push(sched);
  }

  const mergedById = new Map();
  const enrichmentWarnings = [...windowWarnings];
  for (const sched of schedules) {
    for (const ev of sched.events) {
      if (!mergedById.has(ev.id)) {
        mergedById.set(ev.id, ev);
      }
    }
    if (Array.isArray(sched.enrichment?.warnings)) {
      enrichmentWarnings.push(...sched.enrichment.warnings);
    }
  }

  const mergedEvents = Array.from(mergedById.values()).sort(compareEvents);
  const primary = schedules[0];
  return {
    ...primary,
    years_covered: supportedInSpan,
    events: mergedEvents,
    window_warnings: enrichmentWarnings,
  };
}

// ---------------------------------------------------------------------------
// JSON & Markdown Formatters + Webhook Digest Emitter
// ---------------------------------------------------------------------------

export function formatScheduleJson(schedule) {
  return `${JSON.stringify(schedule, null, 2)}\n`;
}

function escapeMdCell(value) {
  return String(value ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function formatEventDisplayTitle(event) {
  const prefix = event?.preliminary === true ? "[PRELIMINARY] " : "";
  const base = event?.title_vi ? `${event.title_en} / ${event.title_vi}` : String(event?.title_en ?? "");
  return `${prefix}${base}`;
}

export function formatScheduleMarkdown(schedule) {
  const { profile, summary, events, enrichment } = schedule;
  const lines = [
    `# Vietnam Statutory Legal, Tax & BHXH Deadline Calendar (${profile.year})`,
    "",
    `- **Profile:** \`${profile.entity_type}\` · filing cadence: \`${profile.filing_cadence}\` · tax method: \`${profile.tax_method}\` · FYE month: \`${profile.fiscal_year_end_month}\` · timezone: \`${profile.timezone}\``,
    `- **Mode:** \`${schedule.mode}\` · **Total Events:** ${summary.total_events} · **Holiday/Weekend Rollovers:** ${summary.rollover_adjusted_events}`,
    "",
    `> **Disclaimer (EN):** ${BILINGUAL_DISCLAIMER.en}`,
    ">",
    `> **Miễn trừ trách nhiệm (VI):** ${BILINGUAL_DISCLAIMER.vi}`,
    "",
    "| Effective Due Date | Nominal Date | Rollover | Category | Deadline (EN / VI) | Legal Basis |",
    "| --- | --- | --- | --- | --- | --- |",
  ];

  for (const e of events) {
    const rolloverLabel = e.rollover_applied
      ? `${e.rollover_direction === "backward_in_month" ? "-" : "+"}${e.rollover_days}d`
      : "—";
    const title = formatEventDisplayTitle(e);
    const basis = Array.isArray(e.legal_basis) ? e.legal_basis.map((b) => `\`${b}\``).join(", ") : "—";
    lines.push(
      `| \`${e.effective_due_date}\` | \`${e.nominal_date}\` | ${rolloverLabel} | \`${e.category}\` | ${escapeMdCell(title)} | ${escapeMdCell(basis)} |`,
    );
  }

  if (Array.isArray(enrichment?.warnings) && enrichment.warnings.length > 0) {
    lines.push("", "## Enrichment Warnings", "");
    for (const w of enrichment.warnings) {
      lines.push(`- ${w}`);
    }
  }

  lines.push("");
  return lines.join("\n");
}

function buildSlackSectionBlocks(bulletLines, maxBlockChars = 2900, maxSectionBlocks = 40) {
  if (bulletLines.length === 0) {
    return [
      {
        type: "section",
        text: { type: "mrkdwn", text: "_No statutory deadlines in this reminder window._" },
      },
    ];
  }

  const blocks = [];
  let currentLines = [];
  let currentLen = 0;
  let renderedCount = 0;

  for (let i = 0; i < bulletLines.length; i += 1) {
    const line = bulletLines[i].slice(0, maxBlockChars);
    const addLen = (currentLines.length > 0 ? 1 : 0) + line.length;
    if (currentLen + addLen > maxBlockChars && currentLines.length > 0) {
      if (blocks.length + 1 >= maxSectionBlocks) {
        const remaining = bulletLines.length - renderedCount;
        currentLines.push(`_...and ${remaining} more statutory deadline(s)._`);
        blocks.push({
          type: "section",
          text: { type: "mrkdwn", text: currentLines.join("\n") },
        });
        return blocks;
      }
      blocks.push({
        type: "section",
        text: { type: "mrkdwn", text: currentLines.join("\n") },
      });
      currentLines = [line];
      currentLen = line.length;
    } else {
      currentLines.push(line);
      currentLen += addLen;
    }
    renderedCount += 1;
  }

  if (currentLines.length > 0) {
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: currentLines.join("\n") },
    });
  }
  return blocks;
}

/**
 * Filter upcoming deadlines within `[fromDate, fromDate + windowDays]` and build a
 * structured digest payload suitable for Slack, Microsoft Teams, or generic webhooks.
 */
export function buildUpcomingDigest(
  schedule,
  { fromDate, windowDays = 14, format = "generic", nowMs = Date.now(), warnings = [] } = {},
) {
  const cleanFrom = String(fromDate ?? getTodayVietnamIsoDate(nowMs)).trim();
  parseIsoDate(cleanFrom);
  const days = Number(windowDays);
  if (!Number.isInteger(days) || days < 0 || days > 366) {
    throw new CalendarValidationError("windowDays must be an integer between 0 and 366.");
  }
  const cleanFormat = String(format ?? "generic").trim().toLowerCase();
  if (!ALLOWED_WEBHOOK_FORMATS.includes(cleanFormat)) {
    throw new CalendarValidationError(
      `Invalid webhook format "${cleanFormat}". Expected one of: ${ALLOWED_WEBHOOK_FORMATS.join(", ")}.`,
    );
  }

  const endDate = addDaysIso(cleanFrom, days);
  const upcoming = (schedule.events ?? []).filter(
    (e) => e.effective_due_date >= cleanFrom && e.effective_due_date <= endDate,
  );

  const combinedWarnings = Array.from(
    new Set([
      ...(Array.isArray(schedule.window_warnings) ? schedule.window_warnings : []),
      ...(Array.isArray(warnings) ? warnings : []),
    ]),
  );

  const headerText = `Vietnam Statutory Deadlines (${cleanFrom} .. ${endDate}) — ${upcoming.length} upcoming event(s)`;
  const bulletLines = upcoming.map(
    (e) =>
      `• ${e.effective_due_date}${e.rollover_applied ? ` (nominal ${e.nominal_date})` : ""}: ${formatEventDisplayTitle(e)}`,
  );
  const warningText =
    combinedWarnings.length > 0
      ? `Warnings: ${combinedWarnings.slice(0, 5).join(" | ")}`
      : "";

  const canonical = {
    schema_version: "1.0.0",
    source: `vn-statutory-deadline-calendar/${PACKAGE_VERSION}`,
    timezone: schedule.profile.timezone,
    window: { from_date: cleanFrom, to_date: endDate, window_days: days },
    years_covered: schedule.years_covered ?? [schedule.profile.year],
    profile: {
      year: schedule.profile.year,
      filing_cadence: schedule.profile.filing_cadence,
      entity_type: schedule.profile.entity_type,
      tax_method: schedule.profile.tax_method,
      fiscal_year_end_month: schedule.profile.fiscal_year_end_month,
    },
    upcoming_count: upcoming.length,
    warnings: combinedWarnings,
    events: upcoming.map((e) => ({
      id: e.id,
      category: e.category,
      period: e.period,
      nominal_date: e.nominal_date,
      effective_due_date: e.effective_due_date,
      rollover_applied: e.rollover_applied,
      title_en: e.title_en,
      title_vi: e.title_vi,
      legal_basis: e.legal_basis,
      preliminary: Boolean(e.preliminary),
    })),
    disclaimer: BILINGUAL_DISCLAIMER,
  };

  if (cleanFormat === "slack") {
    const warningBlocks =
      combinedWarnings.length > 0
        ? [
            {
              type: "section",
              text: {
                type: "mrkdwn",
                text: `⚠️ *Warnings:*\n${combinedWarnings.slice(0, 5).map((w) => `• ${w}`).join("\n")}`.slice(
                  0,
                  2900,
                ),
              },
            },
          ]
        : [];
    return {
      text: `${headerText}\n${bulletLines.join("\n")}${warningText ? `\n\n${warningText}` : ""}\n\n${BILINGUAL_DISCLAIMER.en}`,
      blocks: [
        {
          type: "header",
          text: { type: "plain_text", text: headerText.slice(0, 150) },
        },
        ...warningBlocks,
        ...buildSlackSectionBlocks(bulletLines),
        {
          type: "context",
          elements: [
            { type: "mrkdwn", text: `*EN:* ${BILINGUAL_DISCLAIMER.en}` },
            { type: "mrkdwn", text: `*VI:* ${BILINGUAL_DISCLAIMER.vi}` },
          ],
        },
      ],
      metadata: canonical,
    };
  }

  if (cleanFormat === "teams") {
    return {
      "@type": "MessageCard",
      "@context": "https://schema.org/extensions",
      summary: headerText,
      themeColor: "0AA06E",
      title: headerText,
      sections: [
        {
          facts: [
            ...(combinedWarnings.length > 0
              ? [{ name: "Warnings", value: combinedWarnings.slice(0, 5).join(" | ") }]
              : []),
            ...upcoming.map((e) => ({
              name: `${e.effective_due_date}${e.rollover_applied ? ` (nominal ${e.nominal_date})` : ""}`,
              value: formatEventDisplayTitle(e),
            })),
          ],
          text: `${BILINGUAL_DISCLAIMER.en}\n\n${BILINGUAL_DISCLAIMER.vi}`,
        },
      ],
      metadata: canonical,
    };
  }

  return canonical;
}

/**
 * Push an upcoming-deadline reminder digest to a validated Slack, Microsoft Teams, or
 * generic HTTPS webhook using DNS-pinned connections (eliminating TOCTOU DNS rebinding),
 * strict redirect blocking, optional HMAC-SHA256 signing, and deep secret redaction.
 */
export async function sendWebhookDigest(
  webhookUrl,
  digestPayload,
  {
    webhookSecret = "",
    allowLoopbackHttp = false,
    dnsLookup = undefined,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchImpl = undefined,
    nowMs = () => Date.now(),
  } = {},
) {
  const secretsToRedact = [webhookUrl, webhookSecret].filter(Boolean);
  let target;
  try {
    target = await resolveValidatedWebhookTarget(webhookUrl, {
      allowLoopbackHttp,
      ...(dnsLookup ? { dnsLookup } : {}),
    });
  } catch (err) {
    return {
      ok: false,
      status: null,
      error: {
        code: "WEBHOOK_SSRF_BLOCKED",
        message: redactSecrets(err instanceof Error ? err.message : String(err), secretsToRedact),
      },
    };
  }

  const rawBody = JSON.stringify(digestPayload);
  const headers = {};
  if (typeof webhookSecret === "string" && webhookSecret.trim().length > 0) {
    const ts = Math.floor((typeof nowMs === "function" ? nowMs() : Number(nowMs)) / 1000);
    try {
      headers["X-DOS-Calendar-Timestamp"] = String(ts);
      headers["X-DOS-Calendar-Signature"] = signCalendarWebhookPayload(
        webhookSecret,
        ts,
        rawBody,
      );
    } catch (err) {
      return {
        ok: false,
        status: null,
        error: {
          code: "INVALID_WEBHOOK_SECRET",
          message: redactSecrets(err instanceof Error ? err.message : String(err), secretsToRedact),
        },
      };
    }
  }

  const res =
    typeof fetchImpl === "function"
      ? await fetchJsonStrict(target.url, {
          method: "POST",
          headers,
          body: rawBody,
          timeoutMs,
          secretsToRedact,
          fetchImpl,
          allowTextResponse: true,
        })
      : await postJsonPinned(target, {
          headers,
          body: rawBody,
          timeoutMs,
          secretsToRedact,
          allowTextResponse: true,
        });

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: redactSecrets(res.error, secretsToRedact),
    };
  }

  return {
    ok: true,
    status: res.status,
    data: redactSecrets(res.data, secretsToRedact),
  };
}
