/**
 * Zero-dependency Vietnam FinTech, Cashless Payments (52/2024/NĐ-CP) & AML (14/2022/QH15)
 * Compliance Engine (`examples/vn-fintech-aml-payments-compliance/src/auditor.mjs`).
 *
 * Audits:
 * 1. Structured payment & enterprise disbursement batches (RFC 4180 CSV & JSON)
 * 2. FinTech, payment intermediary, AML & privacy compliance policies (`.md`, `.txt`)
 *
 * Statutory Rules & Point-in-Time `as_of_date` (`Asia/Ho_Chi_Minh`, UTC+7):
 * - AML large-value transaction reporting >= `400,000,000 VND` (Decision `11/2023/QĐ-TTg`,
 *   AML Law `14/2022/QH15` Art. 25, effective `2023-12-01`) + same-customer/same-day
 *   split-structuring detection (`>= 400,000,000 VND`).
 * - SBV strong biometric authentication gate (`> 10,000,000 VND`/single transfer or
 *   `> 20,000,000 VND` cumulative daily electronic transfers per Decision `2345/QĐ-NHNN` &
 *   Circular `17/2024/TT-NHNN`, effective `2024-07-01`).
 * - Superseded payment, AML, tax & privacy statute detection:
 *   - Decree `101/2012/NĐ-CP` -> Decree `52/2024/NĐ-CP` (`2024-07-01`)
 *   - AML Law `07/2012/QH13` -> AML Law `14/2022/QH15` (`2023-03-01`)
 *   - Decision `20/2013/QĐ-TTg` -> Decision `11/2023/QĐ-TTg` (`2023-12-01`)
 *   - Decree `13/2023/NĐ-CP` -> Personal Data Protection Law `91/2025/QH15` (`2026-01-01`)
 *   - VAT Law `48/2024/QH15` `5,000,000 VND` cashless proof threshold (`2025-07-01`, down from `20,000,000 VND`)
 *   - Consolidated VBHN (*Văn bản hợp nhất*) non-operative primary-source separation
 *
 * Canonical DOS Legal Core REST v1 endpoints (`https://api.dos.ai/v1/law`):
 * - `POST /v1/law/citations/verify`
 * - `POST /v1/law/effectiveness`
 * - `POST /v1/law/risk/lookup` (POST JSON only — never GET, keeping MST out of URLs/logs)
 *
 * @license Apache-2.0
 */

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { extname } from "node:path";
import {
  KNOWN_ELECTRONIC_CHANNELS,
  KNOWN_PAYMENT_CHANNELS,
  normalizeAsciiSlug,
  normalizePaymentChannel,
  parsePaymentBatch,
} from "./parser.mjs";
import {
  assertSafeWorkspaceRoot,
  BILINGUAL_DISCLAIMER,
  buildLuatAppUriUrl,
  DEFAULT_DOS_LAW_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  fetchJsonStrict,
  formatVietnamIsoDate,
  isConsolidatedVbhn,
  isValidTaxCode,
  MAX_BATCH_TRANSACTIONS,
  MAX_DOCUMENT_BYTES,
  PACKAGE_VERSION,
  partitionOperativeAndVbhn,
  redactObjectDeep,
  redactSecrets,
  resolveSafeWorkspacePath,
  sanitizeOfficialLegalUrl,
  TOOL_NAME,
  validateCanonicalUri,
  validateCanonicalUriSyntax,
  validateDosLawBaseUrl,
  validateIsoDate,
  validateTaxCode,
  VBHN_WARNING,
} from "./security.mjs";

export const AML_LAW_14_2022_EFFECTIVE_DATE = "2023-03-01";
export const DECISION_11_2023_EFFECTIVE_DATE = "2023-12-01";
export const DECREE_52_2024_EFFECTIVE_DATE = "2024-07-01";
export const SBV_BIOMETRIC_EFFECTIVE_DATE = "2024-07-01";
// Circular 50/2024/TT-NHNN (online banking security & biometric rules) effective 2025-01-01,
// superseding Decision 2345/QĐ-NHNN (repealed 2025-01-01 per Decision 2872/QĐ-NHNN).
export const CIRCULAR_50_2024_EFFECTIVE_DATE = "2025-01-01";
// Circular 77/2025/TT-NHNN (issued 2025-12-31) amends Circular 50/2024/TT-NHNN; Art. 10 replaces
// Appendices 01, 02, and 04. Art. 12 effective dates: general 2026-03-01; Art. 3 & 10 for mixed
// individual+org providers 2026-07-01; Art. 3 & 10 for org-only providers 2026-10-01.
// Sources: https://luatvietnam.vn/thong-tin/thong-tu-77-2025-tt-nhnn-sua-doi-thong-tu-50-2024-ve-an-toan-dich-vu-ngan-hang-truc-tuyen-423452-d1.html
export const CIRCULAR_77_2025_EFFECTIVE_DATE = "2026-03-01";
export const CIRCULAR_77_2025_APPENDIX_MIXED_EFFECTIVE_DATE = "2026-07-01";
export const CIRCULAR_77_2025_APPENDIX_ORG_ONLY_EFFECTIVE_DATE = "2026-10-01";
// Circular 17/2024/TT-NHNN Art. 23: general effective date 2024-07-01; eKYC/account-opening (Art. 12-16, 19) 2024-10-01;
// personal biometric matching 2025-01-01; corporate representative biometric matching 2025-07-01.
export const CIRCULAR_17_2024_EFFECTIVE_DATE = "2024-07-01";
export const VAT_LAW_48_2024_EFFECTIVE_DATE = "2025-07-01";
export const PDPL_91_2025_EFFECTIVE_DATE = "2026-01-01";

export const AML_LARGE_VALUE_THRESHOLD_VND = 400_000_000;
export const AML_LEGACY_LARGE_VALUE_THRESHOLD_VND = 300_000_000;
export const SBV_BIOMETRIC_SINGLE_THRESHOLD_VND = 10_000_000;
export const SBV_BIOMETRIC_DAILY_CUMULATIVE_THRESHOLD_VND = 20_000_000;
export const VAT_CASHLESS_THRESHOLD_PRE_2025_VND = 20_000_000;
export const VAT_CASHLESS_THRESHOLD_POST_2025_VND = 5_000_000;

export const MAX_TX_AMOUNT_VND = 1e15;
export const MAX_LIVE_REQUESTS_PER_AUDIT = 120;
export const MAX_CONSECUTIVE_UPSTREAM_ERRORS = 3;

export const SEVERITY_RANK = Object.freeze({
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  none: 0,
});

const VERIFIED_EKYC_STATUSES = new Set([
  "verified",
  "chip_cccd_verified",
  "vneid_l2_verified",
  "da_xac_thuc",
  "passed",
]);

const VALID_VERIFY_VERDICTS = new Set([
  "supported",
  "partially_supported",
  "contradicted",
  "not_found",
  "expired",
]);

const VALID_EVIDENCE_CONFIDENCES = new Set([
  "high",
  "medium",
  "insufficient_evidence",
]);

const VALID_EFFECTIVENESS_STATUSES = new Set([
  "effective",
  "amended",
  "expired",
  "not_yet_effective",
]);

const VALID_RISK_OVERALL_STATUSES = new Set([
  "no_adverse_record",
  "tax_status_abnormal",
  "status_unverified",
  "adverse_bulletin_recorded",
  "not_found",
]);

export const OFFLINE_STATUTE_FIXTURES = Object.freeze({
  "07/2012/QH13": Object.freeze({
    doc_number: "07/2012/QH13",
    canonical_uri: "vn/luat/2012/07-2012-qh13",
    title: "Luật Phòng, chống rửa tiền 2012 (hết hiệu lực từ 01/03/2023)",
    valid_from: "2013-01-01",
    expired_on: AML_LAW_14_2022_EFFECTIVE_DATE,
    replaced_by_doc_number: "14/2022/QH15",
    replaced_by_uri: "vn/luat/2022/14-2022-qh15",
    is_vbhn: false,
  }),
  "14/2022/QH15": Object.freeze({
    doc_number: "14/2022/QH15",
    canonical_uri: "vn/luat/2022/14-2022-qh15",
    title: "Luật Phòng, chống rửa tiền 2022 (hiệu lực từ 01/03/2023)",
    valid_from: AML_LAW_14_2022_EFFECTIVE_DATE,
    expired_on: null,
    is_vbhn: false,
  }),
  "20/2013/QĐ-TTg": Object.freeze({
    doc_number: "20/2013/QĐ-TTg",
    canonical_uri: "vn/qd/2013/20-2013-qd-ttg",
    title: "Quyết định quy định mức giá trị của giao dịch có giá trị lớn phải báo cáo (300 triệu đồng — hết hiệu lực từ 01/12/2023)",
    valid_from: "2013-06-10",
    expired_on: DECISION_11_2023_EFFECTIVE_DATE,
    replaced_by_doc_number: "11/2023/QĐ-TTg",
    replaced_by_uri: "vn/qd/2023/11-2023-qd-ttg",
    is_vbhn: false,
  }),
  "11/2023/QĐ-TTg": Object.freeze({
    doc_number: "11/2023/QĐ-TTg",
    canonical_uri: "vn/qd/2023/11-2023-qd-ttg",
    title: "Quyết định quy định mức giao dịch có giá trị lớn phải báo cáo (400 triệu đồng — hiệu lực từ 01/12/2023)",
    valid_from: DECISION_11_2023_EFFECTIVE_DATE,
    expired_on: null,
    is_vbhn: false,
  }),
  "101/2012/NĐ-CP": Object.freeze({
    doc_number: "101/2012/NĐ-CP",
    canonical_uri: "vn/nd/2012/101-nd-cp",
    title: "Nghị định về thanh toán không dùng tiền mặt 2012 (hết hiệu lực từ 01/07/2024)",
    valid_from: "2013-03-26",
    expired_on: DECREE_52_2024_EFFECTIVE_DATE,
    replaced_by_doc_number: "52/2024/NĐ-CP",
    replaced_by_uri: "vn/nd/2024/52-nd-cp",
    is_vbhn: false,
  }),
  "52/2024/NĐ-CP": Object.freeze({
    doc_number: "52/2024/NĐ-CP",
    canonical_uri: "vn/nd/2024/52-nd-cp",
    title: "Nghị định về thanh toán không dùng tiền mặt 2024 (thay thế NĐ 101/2012/NĐ-CP từ 01/07/2024)",
    valid_from: DECREE_52_2024_EFFECTIVE_DATE,
    expired_on: null,
    is_vbhn: false,
  }),
  "2345/QĐ-NHNN": Object.freeze({
    doc_number: "2345/QĐ-NHNN",
    canonical_uri: "vn/qd/2023/2345-qd-nhnn",
    title: "Quyết định về triển khai các giải pháp an toàn, bảo mật trong thanh toán trực tuyến và thanh toán thẻ ngân hàng (hiệu lực 01/07/2024; bãi bỏ từ 01/01/2025 theo QĐ 2872/QĐ-NHNN, thay thế bởi TT 50/2024/TT-NHNN)",
    valid_from: SBV_BIOMETRIC_EFFECTIVE_DATE,
    expired_on: CIRCULAR_50_2024_EFFECTIVE_DATE,
    replaced_by_doc_number: "50/2024/TT-NHNN",
    replaced_by_uri: "vn/tt/2024/50-2024-tt-nhnn",
    is_vbhn: false,
  }),
  "50/2024/TT-NHNN": Object.freeze({
    doc_number: "50/2024/TT-NHNN",
    canonical_uri: "vn/tt/2024/50-2024-tt-nhnn",
    title: "Thông tư quy định về an toàn, bảo mật cho việc cung cấp dịch vụ trực tuyến trong ngành Ngân hàng (hiệu lực từ 01/01/2025, chuẩn hóa quy định sinh trắc học từ QĐ 2345/QĐ-NHNN; sửa đổi bởi TT 77/2025/TT-NHNN ban hành 31/12/2025)",
    valid_from: CIRCULAR_50_2024_EFFECTIVE_DATE,
    expired_on: null,
    amended_by_doc_number: "77/2025/TT-NHNN",
    amended_by_uri: "vn/tt/2025/77-2025-tt-nhnn",
    amended_on: CIRCULAR_77_2025_EFFECTIVE_DATE,
    amendment_note: "Amended by Circular 77/2025/TT-NHNN (issued 2025-12-31): Art. 10 replaces Appendices 01, 02, and 04. Art. 12 effective dates: general 2026-03-01; Art. 3 & 10 apply 2026-07-01 for providers serving both individual and organizational customers, and 2026-10-01 for org-only providers. 10M/20M thresholds apply to individual customers (Part I, Group I.3); verify Appendices manually for organizations.",
    is_vbhn: false,
  }),
  "77/2025/TT-NHNN": Object.freeze({
    doc_number: "77/2025/TT-NHNN",
    canonical_uri: "vn/tt/2025/77-2025-tt-nhnn",
    title: "Thông tư sửa đổi, bổ sung một số điều của Thông tư 50/2024/TT-NHNN (ban hành 31/12/2025; hiệu lực chung 01/03/2026; Điều 3 và Điều 10 áp dụng 01/07/2026 cho đơn vị phục vụ cá nhân và tổ chức, 01/10/2026 cho đơn vị chỉ phục vụ tổ chức)",
    valid_from: CIRCULAR_77_2025_EFFECTIVE_DATE,
    expired_on: null,
    is_vbhn: false,
  }),
  "17/2024/TT-NHNN": Object.freeze({
    doc_number: "17/2024/TT-NHNN",
    canonical_uri: "vn/tt/2024/17-2024-tt-nhnn",
    title: "Thông tư quy định việc mở và sử dụng tài khoản thanh toán tại tổ chức cung ứng dịch vụ thanh toán (hiệu lực chung 01/07/2024; lộ trình Điều 23: 01/10/2024, 01/01/2025, 01/07/2025)",
    valid_from: CIRCULAR_17_2024_EFFECTIVE_DATE,
    expired_on: null,
    is_vbhn: false,
  }),
  "18/2024/TT-NHNN": Object.freeze({
    doc_number: "18/2024/TT-NHNN",
    canonical_uri: "vn/tt/2024/18-2024-tt-nhnn",
    title: "Thông tư quy định về hoạt động thẻ ngân hàng (hiệu lực từ 01/07/2024)",
    valid_from: SBV_BIOMETRIC_EFFECTIVE_DATE,
    expired_on: null,
    is_vbhn: false,
  }),
  "48/2024/QH15": Object.freeze({
    doc_number: "48/2024/QH15",
    canonical_uri: "vn/luat/2024/48-2024-qh15",
    title: "Luật Thuế giá trị gia tăng 2024 (chứng từ thanh toán không dùng tiền mặt từ 5 triệu đồng từ 01/07/2025)",
    valid_from: VAT_LAW_48_2024_EFFECTIVE_DATE,
    expired_on: null,
    is_vbhn: false,
  }),
  "181/2025/NĐ-CP": Object.freeze({
    doc_number: "181/2025/NĐ-CP",
    canonical_uri: "vn/nd/2025/181-nd-cp",
    title: "Nghị định quy định chi tiết thi hành một số điều của Luật Thuế giá trị gia tăng 48/2024/QH15",
    valid_from: VAT_LAW_48_2024_EFFECTIVE_DATE,
    expired_on: null,
    is_vbhn: false,
  }),
  "13/2023/NĐ-CP": Object.freeze({
    doc_number: "13/2023/NĐ-CP",
    canonical_uri: "vn/nd/2023/13-nd-cp",
    title: "Nghị định về bảo vệ dữ liệu cá nhân (hết hiệu lực từ 01/01/2026, thay thế bởi Luật 91/2025/QH15)",
    valid_from: "2023-07-01",
    expired_on: PDPL_91_2025_EFFECTIVE_DATE,
    replaced_by_doc_number: "91/2025/QH15",
    replaced_by_uri: "vn/luat/2025/91-2025-qh15",
    replaced_by_additional: Object.freeze(["356/2025/NĐ-CP", "vn/nd/2025/356-nd-cp"]),
    is_vbhn: false,
  }),
  "91/2025/QH15": Object.freeze({
    doc_number: "91/2025/QH15",
    canonical_uri: "vn/luat/2025/91-2025-qh15",
    title: "Luật Bảo vệ dữ liệu cá nhân 2025 (hiệu lực từ 01/01/2026)",
    valid_from: PDPL_91_2025_EFFECTIVE_DATE,
    expired_on: null,
    is_vbhn: false,
  }),
  "356/2025/NĐ-CP": Object.freeze({
    doc_number: "356/2025/NĐ-CP",
    canonical_uri: "vn/nd/2025/356-nd-cp",
    title: "Nghị định quy định chi tiết một số điều của Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 (hiệu lực từ 01/01/2026)",
    valid_from: PDPL_91_2025_EFFECTIVE_DATE,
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
  "05/VBHN-NHNN": Object.freeze({
    doc_number: "05/VBHN-NHNN",
    canonical_uri: "vn/vbhn/2023/05-vbhn-nhnn",
    title: "Văn bản hợp nhất về thanh toán không dùng tiền mặt (chỉ mang tính biên tập tham khảo)",
    valid_from: "2023-05-01",
    expired_on: null,
    is_vbhn: true,
    primary_doc_number: "52/2024/NĐ-CP",
    primary_uri: "vn/nd/2024/52-nd-cp",
  }),
  "12/VBHN-NHNN": Object.freeze({
    doc_number: "12/VBHN-NHNN",
    canonical_uri: "vn/vbhn/2024/12-vbhn-nhnn",
    title: "Văn bản hợp nhất hướng dẫn phòng, chống rửa tiền (chỉ mang tính biên tập tham khảo)",
    valid_from: "2024-06-01",
    expired_on: null,
    is_vbhn: true,
    primary_doc_number: "14/2022/QH15 & 11/2023/QĐ-TTg",
    primary_uri: "vn/luat/2022/14-2022-qh15",
  }),
});

export const OFFLINE_RISK_FIXTURES = Object.freeze({
  "0101234567": Object.freeze({
    tax_code: "0101234567",
    overall_status: "no_adverse_record",
    entity_profile: Object.freeze({
      entity_kind: "enterprise",
      official_name: "CONG TY TNHH CONG NGHE THANH TOAN SO VIET NAM",
      tax_status_code: "00",
      tax_status_verbatim: "NNT đang hoạt động (đã được cấp GCN ĐKT)",
      degraded: false,
    }),
    confirmed_signals: Object.freeze([]),
    official_deep_links: Object.freeze({
      gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
      gdt_invoice_risk_lookup: "https://hoadondientu.gdt.gov.vn/",
    }),
    coverage_disclaimers: Object.freeze([
      "Offline deterministic fixture; verify live taxpayer status via POST /v1/law/risk/lookup on https://api.dos.ai/v1/law.",
    ]),
  }),
  "0319999999": Object.freeze({
    tax_code: "0319999999",
    overall_status: "adverse_bulletin_recorded",
    entity_profile: Object.freeze({
      entity_kind: "enterprise",
      official_name: "CONG TY TNHH THUONG MAI RUI RO MAU (OFFLINE FIXTURE)",
      tax_status_code: "06",
      tax_status_verbatim: "NNT không hoạt động tại địa chỉ đã đăng ký",
      degraded: false,
    }),
    confirmed_signals: Object.freeze([
      Object.freeze({
        notice_type: "tax_abandoned_address",
        source_name: "General Department of Taxation (Offline Fixture)",
        notice_number: "TB-999/CCT-Q1",
        issuing_authority: "Chi cục Thuế Quận 1",
        notice_date: "2026-03-15",
        status_summary_verbatim: "Thông báo người nộp thuế không hoạt động tại địa chỉ đã đăng ký",
        source_url: "https://tracuunnt.gdt.gov.vn/",
        is_active: true,
      }),
    ]),
    official_deep_links: Object.freeze({
      gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
      gdt_invoice_risk_lookup: "https://hoadondientu.gdt.gov.vn/",
    }),
    coverage_disclaimers: Object.freeze([
      "Offline deterministic fixture; verify live adverse tax bulletins via POST /v1/law/risk/lookup on https://api.dos.ai/v1/law.",
    ]),
  }),
  "0318888888": Object.freeze({
    tax_code: "0318888888",
    overall_status: "tax_status_abnormal",
    entity_profile: Object.freeze({
      entity_kind: "enterprise",
      official_name: "CONG TY CO PHAN DICH VU NGUNG HOAT DONG (OFFLINE FIXTURE)",
      tax_status_code: "03",
      tax_status_verbatim: "NNT ngừng hoạt động nhưng chưa hoàn thành thủ tục chấm dứt hiệu lực MST",
      degraded: false,
    }),
    confirmed_signals: Object.freeze([
      Object.freeze({
        notice_type: "tax_status_03_ceased",
        source_name: "General Department of Taxation (Offline Fixture)",
        notice_number: "TB-888/CCT-HN",
        issuing_authority: "Cục Thuế TP Hà Nội",
        notice_date: "2026-02-01",
        status_summary_verbatim: "NNT ngừng hoạt động (trạng thái 03)",
        source_url: "https://tracuunnt.gdt.gov.vn/",
        is_active: true,
      }),
    ]),
    official_deep_links: Object.freeze({
      gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
      gdt_invoice_risk_lookup: "https://hoadondientu.gdt.gov.vn/",
    }),
    coverage_disclaimers: Object.freeze([
      "Offline deterministic fixture; verify live taxpayer status via POST /v1/law/risk/lookup on https://api.dos.ai/v1/law.",
    ]),
  }),
});

const URI_TO_DOC_MAP = (() => {
  const map = new Map();
  for (const [docNum, fixture] of Object.entries(OFFLINE_STATUTE_FIXTURES)) {
    map.set(fixture.canonical_uri, fixture);
    if (Array.isArray(fixture.uri_aliases)) {
      for (const alias of fixture.uri_aliases) {
        map.set(alias.toLowerCase(), fixture);
      }
    }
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
    map.set(docNum.toUpperCase().replace(/\/QĐ-/, "/QD-"), fixture);
  }
  return map;
})();

const STATUTORY_NUMBER_RE =
  /(?<!\d)(\d{1,4}\/\d{4}\/(?:QH\d{1,2}|N[ĐD]-CP|TT-[A-ZĐ0-9-]{2,24}|TTLT-[A-ZĐ0-9-]{2,40}|Q[ĐD]-[A-ZĐ0-9-]{2,24}|NQ-[A-ZĐ0-9-]{2,24}|PL-[A-ZĐ0-9-]{2,24}|CT-[A-ZĐ0-9-]{2,24}|VBHN-[A-ZĐ0-9-]{2,24}|UBTVQH\d{1,2})|\d{1,5}\/(?:VBHN|Q[ĐD]|CT|NQ)-[A-ZĐ0-9-]{2,24})(?![\p{L}\p{N}-])/giu;
const PRECEDING_ARTICLE_RE = /([ĐđDd]i[eề]u\s+\d+[a-z]?)(?![\p{L}\p{N}])/giu;
const CANONICAL_URI_RE =
  /(?<![\p{L}\p{N}_.-])(vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*)\b/giu;

export function normalizeDocNumber(raw) {
  return String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\/ND-CP$/, "/NĐ-CP")
    .replace(/\/QD-/g, "/QĐ-")
    .replace(/\/QĐ-TTG$/i, "/QĐ-TTg");
}

function normalizeCitationText(text) {
  return String(text ?? "")
    .normalize("NFC")
    .replace(/[\u00AD\u001F]/g, "")
    .replace(/[\u2010\u2011\u2012\u2212\u001E]/g, "-")
    .replace(/(?<=\p{L})\u2013(?=\p{L})/gu, "-")
    .replace(/\u00D0/g, "Đ")
    .replace(/\u00F0/g, "đ");
}

const ACTIVE_DIRECT_OBJECT_RE =
  /(?<![\p{L}\p{N}])(?:replace[sd]?|replacing|supersedes?|superseded|superseding|repeals?|repealed|repealing|thay\s+thế|bãi\s+bỏ)\s+(?:(?:cho|toàn\s+bộ|một\s+số\s+điều\s+của|for)\s+)?(?:(?:decree|law|circular|decision|resolution|nghị\s+định|luật|thông\s+tư|quyết\s+định|nghị\s+quyết|văn\s+bản|số|no\.?)\s+){0,4}$/iu;
const PASSIVE_DIRECT_AGENT_RE =
  /(?<![\p{L}\p{N}])(?:replaced\s+by|superseded\s+by|repealed\s+by|(?:được|bị)\s+(?:thay\s+thế|bãi\s+bỏ)\s+(?:bởi|theo|bằng))\s+(?:(?:decree|law|circular|decision|resolution|nghị\s+định|luật|thông\s+tư|quyết\s+định|nghị\s+quyết|văn\s+bản|số|no\.?)\s+){0,4}$/iu;
const PASSIVE_REPLACEMENT_RE =
  /(?<![\p{L}\p{N}])(?:replaced\s+by|superseded\s+by|repealed\s+by|(?:được|bị)\s+(?:thay\s+thế|bãi\s+bỏ)\s+(?:bởi|theo|bằng))(?![\p{L}\p{N}])/giu;
const NEGATED_REPLACEMENT_RE =
  /(?<![\p{L}\p{N}])(?:not|never|no\s+longer|doesn't|does\s+not|did\s+not|didn't|cannot|can't|can\s+not|(?:không|chưa)\s+(?:(?:được|bị)\s+)?(?:thay\s+thế|bãi\s+bỏ))(?![\p{L}\p{N}])/iu;

function normalizeClaimForStatuteMatch(raw) {
  return normalizeCitationText(raw)
    .replace(/\/ND-CP\b/gi, "/NĐ-CP")
    .replace(/\/QD-/gi, "/QĐ-");
}

const ID_BEFORE_BOUNDARY_RE = /[\p{L}\p{N}_-]/u;
const ID_AFTER_BOUNDARY_RE = /[\p{L}\p{N}-]/u;

function hasIdentifierBoundaries(text, idx, len) {
  if (idx > 0 && ID_BEFORE_BOUNDARY_RE.test(text[idx - 1])) {
    return false;
  }
  const end = idx + len;
  if (end < text.length && ID_AFTER_BOUNDARY_RE.test(text[end])) {
    return false;
  }
  return true;
}

function findIdentifierIndex(textUpper, identifiers) {
  let best = -1;
  for (const id of identifiers) {
    if (!id) continue;
    const normId = normalizeClaimForStatuteMatch(id).toUpperCase();
    let pos = 0;
    while ((pos = textUpper.indexOf(normId, pos)) !== -1) {
      if (hasIdentifierBoundaries(textUpper, pos, normId.length)) {
        if (best === -1 || pos < best) {
          best = pos;
        }
        break;
      }
      pos += 1;
    }
  }
  return best;
}

function findAllIdentifierIndices(textUpper, identifiers) {
  const positions = [];
  for (const id of identifiers) {
    if (!id) continue;
    const normId = normalizeClaimForStatuteMatch(id).toUpperCase();
    let pos = 0;
    while ((pos = textUpper.indexOf(normId, pos)) !== -1) {
      if (hasIdentifierBoundaries(textUpper, pos, normId.length)) {
        positions.push(pos);
        pos += normId.length;
      } else {
        pos += 1;
      }
    }
  }
  return Array.from(new Set(positions)).sort((a, b) => a - b);
}

const CLAUSE_SPLIT_RE =
  /(?:;\s*|(?<!(?<![\p{L}\p{N}])(?:no|art))\.(?=\s|$)\s*|,(?!\d|\s*(?:which\s+)?(?:(?:was|were|is|has\s+been|had\s+been)\s+)?(?:(?:đã|sẽ)\s+)?(?:(?:được|bị)\s+)?(?:replace[sd]?|replacing|supersedes?|superseded|superseding|repeals?|repealed|repealing|thay\s+thế|bãi\s+bỏ)(?![\p{L}\p{N}]))\s*(?:(?:but|however|yet|whereas|while|and|nhưng|tuy\s+nhiên|và)(?![\p{L}\p{N}])\s*)?|(?<!\s)\s+(?:but|however|yet|whereas|while|and|nhưng|tuy\s+nhiên|và)(?![\p{L}\p{N}])\s+)/giu;

function splitReplacementClauses(text) {
  CLAUSE_SPLIT_RE.lastIndex = 0;
  return String(text || "")
    .split(CLAUSE_SPLIT_RE)
    .map((c) => c.trim())
    .filter(Boolean);
}

function computeClauseSpans(rawLine) {
  const spans = [];
  const sepRe = new RegExp(CLAUSE_SPLIT_RE.source, "giu");
  let start = 0;
  let m;
  while ((m = sepRe.exec(rawLine)) !== null) {
    spans.push({ start, end: m.index });
    start = m.index + m[0].length;
  }
  spans.push({ start, end: rawLine.length });
  return spans;
}

function extractClauseFromSpans(rawLine, spans, matchIndex, matchLength = 0) {
  let lo = 0;
  let hi = spans.length - 1;
  let targetSpan = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const span = spans[mid];
    if (matchIndex < span.start) {
      hi = mid - 1;
    } else if (matchIndex >= span.end && mid + 1 < spans.length) {
      lo = mid + 1;
    } else {
      targetSpan = span;
      break;
    }
  }
  const span = targetSpan || spans[Math.max(0, Math.min(lo, spans.length - 1))];
  const clauseText = rawLine.slice(span.start, span.end);
  const relIndex = Math.max(0, Math.min(clauseText.length, matchIndex - span.start));
  return extractClaimWindow(clauseText, relIndex, matchLength, 320);
}

function isSingleOccurrenceHistoricalReplacement(
  occurrenceText,
  expiredIds,
  successorIds
) {
  const claimNorm = normalizeClaimForStatuteMatch(occurrenceText || "");
  const clauses = splitReplacementClauses(claimNorm);

  let sawExpired = false;
  for (const clause of clauses) {
    const clauseUpper = clause.toUpperCase();
    const expiredPositions = findAllIdentifierIndices(clauseUpper, expiredIds);
    if (expiredPositions.length === 0) continue;
    sawExpired = true;

    const successorIdx = findIdentifierIndex(clauseUpper, successorIds);
    if (successorIdx < 0) {
      return false;
    }

    for (const expiredIdx of expiredPositions) {
      if (expiredIdx === successorIdx) {
        return false;
      }
      if (successorIdx < expiredIdx) {
        const between = clause.slice(successorIdx, expiredIdx);
        PASSIVE_REPLACEMENT_RE.lastIndex = 0;
        if (
          !ACTIVE_DIRECT_OBJECT_RE.test(between) ||
          PASSIVE_REPLACEMENT_RE.test(between) ||
          NEGATED_REPLACEMENT_RE.test(between)
        ) {
          return false;
        }
      } else {
        const between = clause.slice(expiredIdx, successorIdx);
        if (!PASSIVE_DIRECT_AGENT_RE.test(between) || NEGATED_REPLACEMENT_RE.test(between)) {
          return false;
        }
      }
    }
  }
  return sawExpired;
}

const HISTORICAL_REPLACEMENT_CACHE = new WeakMap();

/**
 * Verifies directional, un-negated historical-replacement phrasing against a CONFIRMED successor
 * statute across EVERY occurrence of the expired citation on the line:
 * - Active voice: `<successor> ... (replaces|supersedes|superseded|thay thế|bãi bỏ) ... <expired>`
 * - Passive voice: `<expired> ... (replaced by|superseded by|được thay thế bởi/bằng) ... <successor>`
 * Fail-closed: returns false whenever no confirmed successor is known, replacement is negated,
 * direction is wrong, or ANY occurrence on the line cites the expired statute operatively.
 */
function isHistoricalReplacementContext(
  claimOrOccurrences,
  expiredIdentifiers,
  confirmedSuccessorIdentifiers
) {
  const expiredIds = (Array.isArray(expiredIdentifiers) ? expiredIdentifiers : [expiredIdentifiers])
    .filter(Boolean);
  const successorIds = (
    Array.isArray(confirmedSuccessorIdentifiers)
      ? confirmedSuccessorIdentifiers
      : [confirmedSuccessorIdentifiers]
  ).filter(Boolean);
  if (expiredIds.length === 0 || successorIds.length === 0) {
    return false;
  }

  let cacheMap = null;
  let cacheKey = null;
  if (Array.isArray(claimOrOccurrences)) {
    cacheKey = `${expiredIds.join("|")}::${successorIds.join("|")}::${claimOrOccurrences.length}`;
    cacheMap = HISTORICAL_REPLACEMENT_CACHE.get(claimOrOccurrences);
    if (cacheMap && cacheMap.has(cacheKey)) {
      return cacheMap.get(cacheKey);
    }
  }

  const occurrences = Array.isArray(claimOrOccurrences)
    ? claimOrOccurrences.filter((t) => typeof t === "string" && t.trim().length > 0)
    : typeof claimOrOccurrences === "string" && claimOrOccurrences.trim().length > 0
      ? [claimOrOccurrences]
      : [];
  const result =
    occurrences.length > 0 &&
    occurrences.every((occ) =>
      isSingleOccurrenceHistoricalReplacement(occ, expiredIds, successorIds)
    );

  if (Array.isArray(claimOrOccurrences) && cacheKey) {
    if (!cacheMap) {
      cacheMap = new Map();
      HISTORICAL_REPLACEMENT_CACHE.set(claimOrOccurrences, cacheMap);
    }
    cacheMap.set(cacheKey, result);
  }
  return result;
}

function extractClaimWindow(rawLine, matchIndex, matchLength, maxLen = 320) {
  const trimmed = rawLine.trim();
  if (trimmed.length <= maxLen) {
    return trimmed;
  }
  const half = Math.floor((maxLen - matchLength) / 2);
  let start = Math.max(0, matchIndex - half);
  let end = Math.min(rawLine.length, start + maxLen);
  if (end - start < maxLen) {
    start = Math.max(0, end - maxLen);
  }
  if (start > 0) {
    const nextSpace = rawLine.indexOf(" ", start);
    if (nextSpace > start && nextSpace < matchIndex) {
      start = nextSpace + 1;
    }
  }
  if (end < rawLine.length) {
    const prevSpace = rawLine.lastIndexOf(" ", end);
    if (prevSpace > matchIndex + matchLength) {
      end = prevSpace;
    }
  }
  return rawLine.slice(start, end).trim();
}
function lookupOfflineFixture(citation) {
  if (citation.canonicalUri) {
    const rawUri = citation.canonicalUri.trim().toLowerCase();
    const hashIdx = rawUri.indexOf("#");
    const uri = hashIdx >= 0 ? rawUri.slice(0, hashIdx) : rawUri;
    if (URI_TO_DOC_MAP.has(uri)) return URI_TO_DOC_MAP.get(uri);
    for (const [baseUri, fixture] of URI_TO_DOC_MAP.entries()) {
      if (baseUri.startsWith("vn/") && uri.startsWith(`${baseUri}/`)) {
        return fixture;
      }
    }
  }
  if (citation.citedDocNumber) {
    const key = normalizeDocNumber(citation.citedDocNumber);
    if (OFFLINE_STATUTE_FIXTURES[key]) return OFFLINE_STATUTE_FIXTURES[key];
    const upperKey = key.toUpperCase();
    if (URI_TO_DOC_MAP.has(upperKey)) return URI_TO_DOC_MAP.get(upperKey);
  }
  return null;
}

const LOGICAL_BLOCK_BREAK_RE =
  /^\s*(?:#{1,6}\s|[-*+•]\s|\d+(?:\.\d+)*[.)]\s|\d+\.\d+\s|[a-zđ][.)]\s|>\s|\||```|---+|===+)/i;
const STANDALONE_BLOCK_LINE_RE = /^\s*(?:#{1,6}\s|\||```|---+|===+)/;

function buildLogicalBlocks(lines, normalizeLine = (s) => String(s ?? "")) {
  const blocks = [];
  let currentText = "";
  let currentOffsets = [];

  const flush = () => {
    if (currentOffsets.length > 0) {
      blocks.push({ text: currentText, offsets: currentOffsets });
      currentText = "";
      currentOffsets = [];
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const raw = normalizeLine(lines[i] ?? "");
    const lineNum = i + 1;
    if (raw.trim().length === 0) {
      flush();
      continue;
    }
    if (LOGICAL_BLOCK_BREAK_RE.test(raw)) {
      flush();
    }
    if (currentOffsets.length > 0) {
      currentText += " ";
    }
    currentOffsets.push({ start: currentText.length, lineNum });
    currentText += raw;
    if (STANDALONE_BLOCK_LINE_RE.test(raw)) {
      flush();
    }
  }
  flush();
  return blocks;
}

function resolveLineFromBlockOffsets(offsets, charIndex) {
  let lo = 0;
  let hi = offsets.length - 1;
  let best = offsets[0]?.lineNum ?? 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid].start <= charIndex) {
      best = offsets[mid].lineNum;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

/**
 * Extracts Vietnamese statutory numbers and Canonical ELI/AKN URIs from lines of text.
 * Joins soft-wrapped Markdown paragraph lines while preserving exact 1-based physical line numbers.
 * Linear-time and ReDoS-safe.
 */
export function extractLegalCitations(lines) {
  const all = [];
  const byDedupeKey = new Map();
  const blocks = buildLogicalBlocks(lines, normalizeCitationText);

  for (let bIdx = 0; bIdx < blocks.length; bIdx += 1) {
    const block = blocks[bIdx];
    const rawLine = block.text;
    let clauseSpans = null;
    const getLocalClause = (matchIndex, matchLength = 0) => {
      if (!clauseSpans) {
        clauseSpans = computeClauseSpans(rawLine);
      }
      return extractClauseFromSpans(rawLine, clauseSpans, matchIndex, matchLength);
    };

    CANONICAL_URI_RE.lastIndex = 0;
    let uriMatch;
    while ((uriMatch = CANONICAL_URI_RE.exec(rawLine)) !== null) {
      const candidate = uriMatch[1].toLowerCase();
      const lineNum = resolveLineFromBlockOffsets(block.offsets, uriMatch.index);
      const excerpt = extractClaimWindow(rawLine, uriMatch.index, uriMatch[0].length, 320);
      const localClause = getLocalClause(uriMatch.index, uriMatch[0].length);
      const dedupeKey = `uri:${bIdx}:${candidate}`;
      if (byDedupeKey.has(dedupeKey)) {
        byDedupeKey.get(dedupeKey).occurrences.push(localClause);
        continue;
      }
      const syntaxError = validateCanonicalUriSyntax(candidate);
      const entry = {
        kind: "canonical_uri",
        raw: uriMatch[1],
        canonicalUri: candidate,
        citedDocNumber: null,
        citedArticle: null,
        line: lineNum,
        claimText: excerpt,
        occurrences: [localClause],
        invalidSyntax: Boolean(syntaxError),
        syntaxError,
        isVbhn: isConsolidatedVbhn(candidate),
      };
      byDedupeKey.set(dedupeKey, entry);
      all.push(entry);
    }

    STATUTORY_NUMBER_RE.lastIndex = 0;
    let docMatch;
    let lastDocEnd = 0;
    const lineDocOccurrences = new Map();
    while ((docMatch = STATUTORY_NUMBER_RE.exec(rawLine)) !== null) {
      const docNumber = normalizeDocNumber(docMatch[1]);
      const lineNum = resolveLineFromBlockOffsets(block.offsets, docMatch.index);
      const excerpt = extractClaimWindow(rawLine, docMatch.index, docMatch[0].length, 320);
      const localClause = getLocalClause(docMatch.index, docMatch[0].length);

      const prefixStart = Math.max(lastDocEnd, docMatch.index - 40);
      const prefixWindow = rawLine.slice(prefixStart, docMatch.index);
      lastDocEnd = docMatch.index + docMatch[0].length;
      let citedArticle = null;
      PRECEDING_ARTICLE_RE.lastIndex = 0;
      let artMatch;
      while ((artMatch = PRECEDING_ARTICLE_RE.exec(prefixWindow)) !== null) {
        citedArticle = artMatch[1];
      }

      let sharedOccurrences = lineDocOccurrences.get(docNumber);
      if (!sharedOccurrences) {
        sharedOccurrences = [];
        lineDocOccurrences.set(docNumber, sharedOccurrences);
      }
      sharedOccurrences.push(localClause);

      const dedupeKey = `doc:${bIdx}:${docNumber}:${citedArticle ? citedArticle.toLowerCase() : ""}`;
      if (byDedupeKey.has(dedupeKey)) {
        continue;
      }

      const entry = {
        kind: "doc_number",
        raw: docMatch[1],
        citedDocNumber: docNumber,
        citedArticle,
        canonicalUri: null,
        line: lineNum,
        claimText: excerpt,
        occurrences: sharedOccurrences,
        invalidSyntax: false,
        syntaxError: null,
        isVbhn: isConsolidatedVbhn(docNumber),
      };
      byDedupeKey.set(dedupeKey, entry);
      all.push(entry);
    }
  }

  const partitioned = partitionOperativeAndVbhn(all);
  return {
    all,
    operative: partitioned.operative,
    consolidatedVbhn: partitioned.consolidatedVbhn,
  };
}

function getFixtureSuccessors(fixture) {
  if (!fixture) return [];
  return [
    fixture.replaced_by_doc_number,
    fixture.replaced_by_uri,
    ...(Array.isArray(fixture.replaced_by_additional) ? fixture.replaced_by_additional : []),
  ].filter(Boolean);
}

function stripInternalCitationFields(cit) {
  if (!cit || typeof cit !== "object") return cit;
  const { occurrences: _internalOccurrences, ...publicCit } = cit;
  return publicCit;
}

/**
 * Evaluates a single citation deterministically in `--offline` mode at `asOfDate`.
 */
export function verifyCitationOffline(citation, asOfDate) {
  return stripInternalCitationFields(verifyCitationOfflineCore(citation, asOfDate));
}

function verifyCitationOfflineCore(citation, asOfDate) {
  const validDate = validateIsoDate(asOfDate, "as_of_date");

  if (citation.invalidSyntax) {
    return {
      ...citation,
      mode: "offline",
      asOfDate: validDate,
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
        txId: citation.txId || null,
        customerId: citation.customerId || null,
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
          en: "Replace with a valid canonical URI (vn/{doc_type}/{year}/{slug}) verified via DOS Legal API.",
          vi: "Sửa lại theo chuẩn Canonical URI (vn/{doc_type}/{year}/{slug}) đã xác minh trên https://luat.app/.",
        },
      },
    };
  }

  const fixture = lookupOfflineFixture(citation);
  const isVbhn = Boolean(citation.isVbhn || fixture?.is_vbhn || isConsolidatedVbhn(citation));

  if (isVbhn) {
    const resolvedUrl = fixture?.canonical_uri
      ? buildLuatAppUriUrl(fixture.canonical_uri)
      : citation.canonicalUri && !validateCanonicalUriSyntax(citation.canonicalUri)
        ? buildLuatAppUriUrl(citation.canonicalUri)
        : null;
    const primaryDocNumber =
      fixture?.doc_number === "05/VBHN-NHNN" && validDate < DECREE_52_2024_EFFECTIVE_DATE
        ? "101/2012/NĐ-CP"
        : fixture?.primary_doc_number || null;
    const primaryHint = primaryDocNumber
      ? ` Cite operative primary statute(s) ${primaryDocNumber} instead.`
      : "";
    return {
      ...citation,
      mode: "offline",
      asOfDate: validDate,
      docNumber: citation.citedDocNumber || fixture?.doc_number || null,
      canonicalUri: citation.canonicalUri || fixture?.canonical_uri || null,
      title: fixture?.title || "Văn bản hợp nhất (VBHN)",
      verdict: "vbhn_reference_only",
      status: "VBHN_NON_OPERATIVE",
      severity: "medium",
      verified: Boolean(fixture),
      superseded: false,
      isVbhn: true,
      operativeEvidence: [],
      vbhnEvidence: fixture ? [fixture] : [],
      resolvedUrl,
      warnings: [`${VBHN_WARNING.en}${primaryHint}`],
      finding: {
        source: "citation",
        ruleId: "citation-vbhn-non-operative",
        category: "citation_verification",
        severity: "medium",
        line: citation.line ?? null,
        txId: citation.txId || null,
        customerId: citation.customerId || null,
        excerpt: citation.claimText || citation.raw,
        title: {
          en: `Consolidated VBHN citation (${citation.citedDocNumber || citation.raw}) is a non-operative editorial reference`,
          vi: `Trích dẫn Văn bản hợp nhất (${citation.citedDocNumber || citation.raw}) không thay thế văn bản quy phạm gốc`,
        },
        riskSummary: {
          en: `${VBHN_WARNING.en}${primaryHint}`,
          vi: `${VBHN_WARNING.vi}${primaryDocNumber ? ` Cần viện dẫn trực tiếp ${primaryDocNumber}.` : ""}`,
        },
        remediation: {
          en: primaryDocNumber
            ? `Replace VBHN citation with operative primary statute(s): ${primaryDocNumber}.`
            : "Replace VBHN citation with the operative primary Law/Decree/Circular and amending statutes.",
          vi: primaryDocNumber
            ? `Thay trích dẫn VBHN bằng văn bản quy phạm gốc: ${primaryDocNumber}.`
            : "Thay trích dẫn VBHN bằng Luật/Nghị định/Thông tư gốc và các văn bản sửa đổi, bổ sung.",
        },
      },
    };
  }

  if (fixture) {
    const resolvedUrl = buildLuatAppUriUrl(fixture.canonical_uri);
    const replacementUrl = fixture.replaced_by_uri
      ? buildLuatAppUriUrl(fixture.replaced_by_uri)
      : null;

    if (fixture.valid_from && validDate < fixture.valid_from) {
      return {
        ...citation,
        mode: "offline",
        asOfDate: validDate,
        docNumber: fixture.doc_number,
        canonicalUri: citation.canonicalUri || fixture.canonical_uri,
        title: fixture.title,
        verdict: "not_yet_effective",
        status: "NOT_YET_EFFECTIVE",
        severity: "high",
        verified: true,
        superseded: false,
        isVbhn: false,
        operativeEvidence: [fixture],
        vbhnEvidence: [],
        resolvedUrl,
        warnings: [
          `${fixture.doc_number} is not yet effective on ${validDate} (effective from ${fixture.valid_from}).`,
        ],
        finding: {
          source: "citation",
          ruleId: "citation-not-yet-effective",
          category: "citation_verification",
          severity: "high",
          line: citation.line ?? null,
          txId: citation.txId || null,
          customerId: citation.customerId || null,
          excerpt: citation.claimText || citation.raw,
          title: {
            en: `Citation ${fixture.doc_number} is not yet effective as of ${validDate}`,
            vi: `Văn bản ${fixture.doc_number} chưa có hiệu lực tại ngày ${validDate}`,
          },
          riskSummary: {
            en: `${fixture.doc_number} (${fixture.title}) takes effect on ${fixture.valid_from}, after as_of_date ${validDate}.`,
            vi: `${fixture.doc_number} (${fixture.title}) chỉ có hiệu lực từ ${fixture.valid_from} (sau ngày kiểm tra ${validDate}).`,
          },
          remediation: {
            en: `Cite the statute operative on ${validDate} or align effective dates with ${fixture.valid_from}.`,
            vi: `Trích dẫn văn bản đang có hiệu lực tại ${validDate} hoặc điều chỉnh ngày hiệu lực từ ${fixture.valid_from}.`,
          },
          statutoryRefs: [fixture.doc_number],
        },
      };
    }

    if (fixture.expired_on && validDate >= fixture.expired_on) {
      const replacementText = fixture.replaced_by_doc_number
        ? ` (replaced by ${fixture.replaced_by_doc_number} effective ${fixture.expired_on})`
        : ` (expired on ${fixture.expired_on})`;
      const fixtureSuccessors = getFixtureSuccessors(fixture);
      const citesReplacementInContext =
        fixtureSuccessors.length > 0 &&
        isHistoricalReplacementContext(
          citation.occurrences || citation.claimText || "",
          [fixture.doc_number, fixture.canonical_uri],
          fixtureSuccessors
        );

      if (citesReplacementInContext) {
        return {
          ...citation,
          mode: "offline",
          asOfDate: validDate,
          docNumber: fixture.doc_number,
          canonicalUri: citation.canonicalUri || fixture.canonical_uri,
          title: fixture.title,
          verdict: "historical_replacement_reference",
          status: "HISTORICAL_SUPERSEDED_REFERENCE",
          severity: null,
          verified: true,
          superseded: true,
          replacedByDocNumber: fixture.replaced_by_doc_number,
          replacedByUri: fixture.replaced_by_uri || null,
          replacementUrl,
          isVbhn: false,
          operativeEvidence: [fixture],
          vbhnEvidence: [],
          resolvedUrl,
          warnings: [
            `Historical replacement reference: ${fixture.doc_number} is acknowledged as replaced by ${fixture.replaced_by_doc_number}.`,
          ],
          finding: null,
        };
      }

      return {
        ...citation,
        mode: "offline",
        asOfDate: validDate,
        docNumber: fixture.doc_number,
        canonicalUri: citation.canonicalUri || fixture.canonical_uri,
        title: fixture.title,
        verdict: "expired",
        status: "EXPIRED_SUPERSEDED",
        severity: "critical",
        verified: true,
        superseded: Boolean(fixture.replaced_by_doc_number),
        replacedByDocNumber: fixture.replaced_by_doc_number || null,
        replacedByUri: fixture.replaced_by_uri || null,
        replacementUrl,
        isVbhn: false,
        operativeEvidence: [fixture],
        vbhnEvidence: [],
        resolvedUrl,
        warnings: [`${fixture.doc_number} is expired as of ${validDate}${replacementText}.`],
        finding: {
          source: "citation",
          ruleId: "citation-expired-superseded",
          category: "citation_verification",
          severity: "critical",
          line: citation.line ?? null,
          txId: citation.txId || null,
          customerId: citation.customerId || null,
          excerpt: citation.claimText || citation.raw,
          title: {
            en: `Expired/superseded statute cited: ${fixture.doc_number}${fixture.replaced_by_doc_number ? ` -> ${fixture.replaced_by_doc_number}` : ""}`,
            vi: `Trích dẫn văn bản đã hết hiệu lực/bị thay thế: ${fixture.doc_number}${fixture.replaced_by_doc_number ? ` -> ${fixture.replaced_by_doc_number}` : ""}`,
          },
          riskSummary: {
            en: `${fixture.doc_number} expired on ${fixture.expired_on}${replacementText}.`,
            vi: `${fixture.doc_number} đã hết hiệu lực từ ${fixture.expired_on}${fixture.replaced_by_doc_number ? ` (được thay thế bởi ${fixture.replaced_by_doc_number})` : ""}.`,
          },
          remediation: {
            en: fixture.replaced_by_doc_number
              ? `Update citation from ${fixture.doc_number} to ${fixture.replaced_by_doc_number} (${fixture.replaced_by_uri}).`
              : `Remove expired citation ${fixture.doc_number} and cite the currently effective statute.`,
            vi: fixture.replaced_by_doc_number
              ? `Cập nhật trích dẫn từ ${fixture.doc_number} sang ${fixture.replaced_by_doc_number} (${fixture.replaced_by_uri}).`
              : `Loại bỏ trích dẫn đã hết hiệu lực ${fixture.doc_number} và thay bằng văn bản đang có hiệu lực.`,
          },
          statutoryRefs: fixture.replaced_by_doc_number
            ? [fixture.doc_number, fixture.replaced_by_doc_number]
            : [fixture.doc_number],
        },
      };
    }

    if (fixture.amended_on && validDate >= fixture.amended_on) {
      const amendedNote =
        fixture.amendment_note ||
        `${fixture.doc_number} was amended by ${fixture.amended_by_doc_number} effective ${fixture.amended_on}.`;
      return {
        ...citation,
        mode: "offline",
        asOfDate: validDate,
        docNumber: fixture.doc_number,
        canonicalUri: citation.canonicalUri || fixture.canonical_uri,
        title: fixture.title,
        verdict: "supported_amended",
        status: "EFFECTIVE_AMENDED",
        severity: null,
        verified: true,
        superseded: false,
        amendedByDocNumber: fixture.amended_by_doc_number || null,
        amendedByUri: fixture.amended_by_uri || null,
        amendedOn: fixture.amended_on,
        isVbhn: false,
        operativeEvidence: [fixture],
        vbhnEvidence: [],
        resolvedUrl,
        warnings: [amendedNote],
        finding: null,
      };
    }

    return {
      ...citation,
      mode: "offline",
      asOfDate: validDate,
      docNumber: fixture.doc_number,
      canonicalUri: citation.canonicalUri || fixture.canonical_uri,
      title: fixture.title,
      verdict: "supported",
      status: "EFFECTIVE",
      severity: null,
      verified: true,
      superseded: false,
      isVbhn: false,
      operativeEvidence: [fixture],
      vbhnEvidence: [],
      resolvedUrl,
      warnings: [],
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
    severity: "low",
    verified: false,
    superseded: false,
    isVbhn: false,
    operativeEvidence: [],
    vbhnEvidence: [],
    resolvedUrl:
      citation.canonicalUri && !validateCanonicalUriSyntax(citation.canonicalUri)
        ? buildLuatAppUriUrl(citation.canonicalUri)
        : null,
    warnings: [
      `Citation ${citation.citedDocNumber || citation.raw} is not in the offline fixture set; run live verification against https://api.dos.ai/v1/law.`,
    ],
    finding: {
      source: "citation",
      ruleId: "citation-unverified-offline",
      category: "citation_verification",
      severity: "low",
      line: citation.line ?? null,
      txId: citation.txId || null,
      customerId: citation.customerId || null,
      excerpt: citation.claimText || citation.raw,
      title: {
        en: `Citation ${citation.citedDocNumber || citation.raw} requires live DOS Legal API verification`,
        vi: `Trích dẫn ${citation.citedDocNumber || citation.raw} cần xác minh trực tuyến qua DOS Legal API`,
      },
      riskSummary: {
        en: "Offline fixture table does not cover this document number; run without --offline using DOS_API_KEY.",
        vi: "Bộ dữ liệu ngoại tuyến chưa có văn bản này; hãy chạy chế độ trực tuyến với DOS_API_KEY để xác minh chính thức.",
      },
      remediation: {
        en: "Verify statutory status via POST /v1/law/citations/verify on https://api.dos.ai/v1/law or https://luat.app/.",
        vi: "Xác minh hiệu lực qua POST /v1/law/citations/verify tại https://api.dos.ai/v1/law hoặc trên https://luat.app/.",
      },
    },
  };
}

/**
 * Deterministic offline counterparty business risk lookup mirroring `POST /v1/law/risk/lookup`.
 */
export function lookupCounterpartyRiskOffline(rawTaxCode) {
  const taxCode = validateTaxCode(rawTaxCode);
  const fixture = OFFLINE_RISK_FIXTURES[taxCode];
  if (fixture) {
    return {
      mode: "offline",
      evaluated_at: new Date().toISOString(),
      ...fixture,
    };
  }
  return {
    mode: "offline",
    tax_code: taxCode,
    evaluated_at: new Date().toISOString(),
    overall_status: "status_unverified",
    entity_profile: {
      entity_kind: taxCode.length === 12 ? "household_business" : "enterprise",
      official_name: null,
      tax_status_code: "unknown",
      tax_status_verbatim: null,
      degraded: true,
    },
    confirmed_signals: [],
    official_deep_links: {
      gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
      gdt_invoice_risk_lookup: "https://hoadondientu.gdt.gov.vn/",
    },
    coverage_disclaimers: [
      `Counterparty MST ${taxCode} is not in the offline fixture set; run live POST /v1/law/risk/lookup with DOS_API_KEY.`,
    ],
  };
}

/**
 * Zero-dependency DOS Legal Core REST v1 client for FinTech / AML / Payments compliance checks.
 * Tenant identity is strictly server-bound via Bearer API key (never sent in request bodies).
 */
export class DosLawFintechClient {
  constructor({
    apiKey = "",
    baseUrl = DEFAULT_DOS_LAW_BASE_URL,
    allowLoopback = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    maxRequests = MAX_LIVE_REQUESTS_PER_AUDIT,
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
    this.maxRequests = Number.isInteger(maxRequests) && maxRequests > 0
      ? maxRequests
      : MAX_LIVE_REQUESTS_PER_AUDIT;
    this.requestCount = 0;
    this.consecutiveFailures = 0;
  }

  getSecretsToRedact() {
    return this.apiKey ? [this.apiKey] : [];
  }

  async #request(method, pathAndQuery, bodyObj = undefined) {
    if (this.consecutiveFailures >= MAX_CONSECUTIVE_UPSTREAM_ERRORS) {
      throw new Error(
        `Circuit breaker open after ${this.consecutiveFailures} consecutive DOS Legal API failures (fail-closed HOLD)`
      );
    }
    this.requestCount += 1;
    if (this.requestCount > this.maxRequests) {
      throw new Error(
        `Live DOS Legal API request cap (${this.maxRequests}) exceeded for a single audit`
      );
    }
    const headers = {};
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    let body;
    if (bodyObj !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(bodyObj);
    }
    try {
      const res = await fetchJsonStrict(`${this.baseUrl}${pathAndQuery}`, {
        method,
        headers,
        body,
        expectedOrigin: this.expectedOrigin,
        allowLoopback: this.allowLoopback,
        timeoutMs: this.timeoutMs,
        maxResponseBytes: this.maxResponseBytes,
        secretsToRedact: this.getSecretsToRedact(),
        fetchImpl: this.fetchImpl,
      });
      if (res.status >= 500) {
        this.consecutiveFailures += 1;
      } else {
        this.consecutiveFailures = 0;
      }
      return res;
    } catch (err) {
      this.consecutiveFailures += 1;
      throw err;
    }
  }

  /**
   * Verifies a statutory document number via `POST /v1/law/citations/verify`.
   */
  async verifyCitation(citation, asOfDate) {
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const docNumber = normalizeDocNumber(citation.citedDocNumber || citation.raw);
    if (!docNumber || docNumber.length > 128) {
      throw new Error("cited_doc_number must be 1..128 characters");
    }
    const rawClaim =
      String(citation.claimText || `Reference to ${docNumber}`).trim() || `Reference to ${docNumber}`;
    const claimText = redactSecrets(rawClaim, this.getSecretsToRedact()).slice(0, 1000);
    const normalizedClaimForCache = claimText.replace(/\s+/g, " ").trim();
    const cacheClaimKey = createHash("sha256")
      .update(normalizedClaimForCache)
      .digest("hex")
      .slice(0, 16);
    const cacheKey = `cit:${docNumber}:${citation.citedArticle || ""}:${validDate}:${cacheClaimKey}`;

    let apiData = this.cache.get(cacheKey);
    if (!apiData) {
      const payload = {
        claim_text: claimText,
        cited_doc_number: docNumber,
        as_of_date: validDate,
      };
      if (citation.citedArticle) {
        payload.cited_article = String(citation.citedArticle).slice(0, 128);
      }
      const res = await this.#request("POST", "/citations/verify", payload);
      if (!res.ok) {
        const msg =
          res.data?.error?.message ||
          res.data?.message ||
          res.rawText.slice(0, 200) ||
          `HTTP ${res.status}`;
        throw new Error(
          redactSecrets(
            `Citation verify failed for ${docNumber} (HTTP ${res.status}): ${msg}`,
            this.getSecretsToRedact()
          )
        );
      }
      const ep = res.data?.evidence_pack;
      const validEvidencePack =
        ep &&
        typeof ep === "object" &&
        !Array.isArray(ep) &&
        typeof ep.confidence === "string" &&
        VALID_EVIDENCE_CONFIDENCES.has(ep.confidence) &&
        Array.isArray(ep.evidence) &&
        ep.evidence.every((item) => item && typeof item === "object" && !Array.isArray(item)) &&
        Array.isArray(ep.warnings);
      if (
        !res.data ||
        typeof res.data !== "object" ||
        Array.isArray(res.data) ||
        typeof res.data.verdict !== "string" ||
        !VALID_VERIFY_VERDICTS.has(res.data.verdict) ||
        typeof res.data.citation_exists !== "boolean" ||
        (res.data.effective_on_date !== null && typeof res.data.effective_on_date !== "boolean") ||
        !validEvidencePack
      ) {
        throw new Error(
          redactSecrets(
            `Malformed /citations/verify response for ${docNumber}: missing or invalid verdict/citation_exists/effective_on_date/evidence_pack`,
            this.getSecretsToRedact()
          )
        );
      }
      apiData = res.data;
      this.cache.set(cacheKey, apiData);
    }

    const evidenceItems = apiData.evidence_pack.evidence;
    const partitioned = partitionOperativeAndVbhn(evidenceItems);
    const citedIsVbhn = Boolean(citation.isVbhn || isConsolidatedVbhn(docNumber));
    const evidenceOnlyVbhn =
      partitioned.operative.length === 0 && partitioned.consolidatedVbhn.length > 0;
    const verdict = apiData.verdict;
    const warnings = apiData.evidence_pack.warnings.map((w) =>
      redactSecrets(String(w), this.getSecretsToRedact())
    );
    if (evidenceOnlyVbhn && !citedIsVbhn) {
      warnings.unshift(VBHN_WARNING.en);
    }
    const firstOp = partitioned.operative[0];
    const firstUri = firstOp?.doc_uri || firstOp?.node_uri;
    const resolvedUrl =
      sanitizeOfficialLegalUrl(firstOp?.official_url || firstOp?.source_url) ||
      (firstUri && !validateCanonicalUriSyntax(firstUri) ? buildLuatAppUriUrl(firstUri) : null);

    let status = "EFFECTIVE";
    let severity = null;
    let finding = null;

    const isInsufficientEvidence = apiData.evidence_pack.confidence === "insufficient_evidence";
    const knownFixture = verdict === "expired" ? lookupOfflineFixture(citation) : null;
    const confirmedSuccessors = getFixtureSuccessors(knownFixture);
    const isHistoricalReplacement =
      verdict === "expired" &&
      confirmedSuccessors.length > 0 &&
      isHistoricalReplacementContext(
        citation.occurrences || claimText,
        [docNumber, knownFixture?.canonical_uri],
        confirmedSuccessors
      );

    if (verdict === "contradicted" || (verdict === "expired" && !isHistoricalReplacement)) {
      status = verdict === "expired" ? "EXPIRED_SUPERSEDED" : "CONTRADICTED";
      severity = "critical";
      finding = {
        source: "citation",
        ruleId: verdict === "expired" ? "citation-expired-superseded" : "citation-contradicted",
        category: "citation_verification",
        severity: "critical",
        line: citation.line ?? null,
        txId: citation.txId || null,
        customerId: citation.customerId || null,
        excerpt: claimText,
        title: {
          en: `Citation ${docNumber} verdict: ${verdict}`,
          vi: `Trích dẫn ${docNumber} có kết luận: ${verdict}`,
        },
        riskSummary: {
          en: `DOS Legal API reported verdict "${verdict}" for ${docNumber} as of ${validDate}.`,
          vi: `DOS Legal API xác định trích dẫn ${docNumber} có trạng thái "${verdict}" tại ngày ${validDate}.`,
        },
        remediation: {
          en: `Update or remove citation ${docNumber} based on official primary text effective on ${validDate}.`,
          vi: `Cập nhật hoặc loại bỏ trích dẫn ${docNumber} theo văn bản quy phạm đang có hiệu lực tại ngày ${validDate}.`,
        },
        statutoryRefs: [docNumber],
      };
    } else if (verdict === "not_found" || apiData.citation_exists === false) {
      status = "NOT_FOUND";
      severity = "high";
      finding = {
        source: "citation",
        ruleId: "citation-not-found",
        category: "citation_verification",
        severity: "high",
        line: citation.line ?? null,
        txId: citation.txId || null,
        customerId: citation.customerId || null,
        excerpt: claimText,
        title: {
          en: `Citation not found in DOS Legal registry: ${docNumber}`,
          vi: `Không tìm thấy văn bản trích dẫn trong hệ thống: ${docNumber}`,
        },
        riskSummary: {
          en: `Citation ${docNumber} could not be matched to an official primary statute.`,
          vi: `Không xác minh được số hiệu ${docNumber} trong cơ sở dữ liệu pháp luật chính thức.`,
        },
        remediation: {
          en: `Verify exact statutory number and article for "${docNumber}" on https://luat.app/.`,
          vi: `Kiểm tra lại số hiệu chính xác của "${docNumber}" trên https://luat.app/.`,
        },
      };
    } else if (isInsufficientEvidence) {
      status = "INSUFFICIENT_EVIDENCE";
      severity = "high";
      warnings.push(
        `DOS Legal API returned EvidencePack confidence="insufficient_evidence" for ${docNumber} as of ${validDate}.`
      );
      finding = {
        source: "citation",
        ruleId: "citation-insufficient-evidence",
        category: "citation_verification",
        severity: "high",
        line: citation.line ?? null,
        txId: citation.txId || null,
        customerId: citation.customerId || null,
        excerpt: claimText,
        title: {
          en: `Fail-closed: DOS Legal API returned insufficient_evidence for ${docNumber}`,
          vi: `Khóa an toàn (fail-closed): DOS Legal API trả về insufficient_evidence cho ${docNumber}`,
        },
        riskSummary: {
          en: `EvidencePack confidence is "insufficient_evidence" for ${docNumber} on ${validDate}; fail-closed citation gate forces HOLD.`,
          vi: `Độ tin cậy bằng chứng là "insufficient_evidence" đối với ${docNumber} tại ngày ${validDate}; hệ thống khóa an toàn HOLD.`,
        },
        remediation: {
          en: `Verify the operative primary text of ${docNumber} directly on https://luat.app/ before relying on this citation.`,
          vi: `Đối chiếu trực tiếp văn bản quy phạm gốc ${docNumber} trên https://luat.app/ trước khi áp dụng.`,
        },
        statutoryRefs: [docNumber],
      };
    } else if (
      (verdict === "supported" || verdict === "partially_supported") &&
      evidenceItems.length === 0
    ) {
      status = "INSUFFICIENT_EVIDENCE";
      severity = "high";
      warnings.push(
        `DOS Legal API returned verdict="${verdict}" with empty evidence array for ${docNumber} as of ${validDate}.`
      );
      finding = {
        source: "citation",
        ruleId: "citation-insufficient-evidence",
        category: "citation_verification",
        severity: "high",
        line: citation.line ?? null,
        txId: citation.txId || null,
        customerId: citation.customerId || null,
        excerpt: claimText,
        title: {
          en: `Fail-closed: DOS Legal API returned no primary evidence for ${docNumber}`,
          vi: `Khóa an toàn (fail-closed): DOS Legal API không trả về bằng chứng văn bản gốc cho ${docNumber}`,
        },
        riskSummary: {
          en: `EvidencePack contained zero evidence provisions for ${docNumber} (verdict="${verdict}") on ${validDate}; fail-closed citation gate forces HOLD.`,
          vi: `EvidencePack không có điều khoản chứng cứ nào cho ${docNumber} (verdict="${verdict}") tại ngày ${validDate}; hệ thống khóa an toàn HOLD.`,
        },
        remediation: {
          en: `Verify the operative primary text of ${docNumber} directly on https://luat.app/ before relying on this citation.`,
          vi: `Đối chiếu trực tiếp văn bản quy phạm gốc ${docNumber} trên https://luat.app/ trước khi áp dụng.`,
        },
        statutoryRefs: [docNumber],
      };
    } else if (isHistoricalReplacement) {
      status = "HISTORICAL_SUPERSEDED_REFERENCE";
      severity = null;
      finding = null;
      warnings.push(
        `Historical replacement reference: ${docNumber} is acknowledged as replaced by ${confirmedSuccessors[0]}.`
      );
    } else if (apiData.effective_on_date === false) {
      status = "NOT_EFFECTIVE_ON_DATE";
      severity = "high";
      finding = {
        source: "citation",
        ruleId: "citation-not-yet-effective",
        category: "citation_verification",
        severity: "high",
        line: citation.line ?? null,
        txId: citation.txId || null,
        customerId: citation.customerId || null,
        excerpt: claimText,
        title: {
          en: `Citation ${docNumber} is not effective as of ${validDate}`,
          vi: `Văn bản ${docNumber} không có hiệu lực tại ngày ${validDate}`,
        },
        riskSummary: {
          en: `DOS Legal API reported effective_on_date=false for ${docNumber} as of ${validDate}.`,
          vi: `DOS Legal API xác nhận văn bản ${docNumber} không có hiệu lực tại ngày ${validDate}.`,
        },
        remediation: {
          en: `Replace ${docNumber} with the operative statute effective on ${validDate}.`,
          vi: `Thay thế ${docNumber} bằng văn bản đang có hiệu lực tại ngày ${validDate}.`,
        },
        statutoryRefs: [docNumber],
      };
    } else if (citedIsVbhn) {
      status = "VBHN_NON_OPERATIVE";
      severity = "medium";
      warnings.unshift(VBHN_WARNING.en);
      finding = {
        source: "citation",
        ruleId: "citation-vbhn-non-operative",
        category: "citation_verification",
        severity: "medium",
        line: citation.line ?? null,
        txId: citation.txId || null,
        customerId: citation.customerId || null,
        excerpt: claimText,
        title: {
          en: `Consolidated VBHN citation (${docNumber}) is a non-operative editorial reference`,
          vi: `Trích dẫn Văn bản hợp nhất (${docNumber}) không thay thế văn bản quy phạm gốc`,
        },
        riskSummary: { en: VBHN_WARNING.en, vi: VBHN_WARNING.vi },
        remediation: {
          en: "Replace VBHN citation with the operative primary statute(s) and amending acts.",
          vi: "Thay trích dẫn VBHN bằng văn bản quy phạm pháp luật gốc đang có hiệu lực.",
        },
      };
    } else if (verdict === "supported" && apiData.effective_on_date === null) {
      status = "EFFECTIVENESS_UNVERIFIED";
      severity = "medium";
      warnings.push(
        `DOS Legal API returned effective_on_date=null for ${docNumber} as of ${validDate}; verify manually.`
      );
      finding = {
        source: "citation",
        ruleId: "citation-effectiveness-unverified",
        category: "citation_verification",
        severity: "medium",
        line: citation.line ?? null,
        txId: citation.txId || null,
        customerId: citation.customerId || null,
        excerpt: claimText,
        title: {
          en: `Citation ${docNumber} point-in-time effectiveness is unverified (effective_on_date=null)`,
          vi: `Chưa xác định được hiệu lực tại ngày ${validDate} của văn bản ${docNumber} (effective_on_date=null)`,
        },
        riskSummary: {
          en: `DOS Legal API could not confirm point-in-time effectiveness for ${docNumber} on ${validDate}.`,
          vi: `DOS Legal API không thể xác nhận trạng thái hiệu lực tại ngày ${validDate} của ${docNumber}.`,
        },
        remediation: {
          en: `Verify point-in-time effectiveness of ${docNumber} via POST /v1/law/effectiveness or https://luat.app/.`,
          vi: `Kiểm tra hiệu lực tại thời điểm áp dụng của ${docNumber} qua POST /v1/law/effectiveness hoặc https://luat.app/.`,
        },
      };
    } else if (verdict === "partially_supported") {
      status = "PARTIALLY_SUPPORTED";
      severity = "medium";
      finding = {
        source: "citation",
        ruleId: "citation-partially-supported",
        category: "citation_verification",
        severity: "medium",
        line: citation.line ?? null,
        txId: citation.txId || null,
        customerId: citation.customerId || null,
        excerpt: claimText,
        title: {
          en: `Citation ${docNumber} only partially supported by primary text`,
          vi: `Trích dẫn ${docNumber} chỉ được xác minh một phần so với văn bản gốc`,
        },
        riskSummary: {
          en: `Claim citing ${docNumber} requires legal/compliance review against official primary text.`,
          vi: `Nội dung viện dẫn ${docNumber} cần đối chiếu thủ công với điều khoản gốc.`,
        },
        remediation: {
          en: `Align FinTech/AML policy wording with exact statutory provisions of ${docNumber}.`,
          vi: `Đối chiếu và chỉnh sửa câu chữ theo đúng quy định của ${docNumber}.`,
        },
      };
    } else if (evidenceOnlyVbhn && !citedIsVbhn) {
      status = "VBHN_EVIDENCE_ONLY";
      severity = "medium";
      finding = {
        source: "citation",
        ruleId: "citation-vbhn-non-operative",
        category: "citation_verification",
        severity: "medium",
        line: citation.line ?? null,
        txId: citation.txId || null,
        customerId: citation.customerId || null,
        excerpt: claimText,
        title: {
          en: `Citation ${docNumber} returned only consolidated VBHN evidence (primary statute text unconfirmed)`,
          vi: `Trích dẫn ${docNumber} chỉ có bằng chứng từ Văn bản hợp nhất (VBHN), chưa xác minh văn bản gốc`,
        },
        riskSummary: { en: VBHN_WARNING.en, vi: VBHN_WARNING.vi },
        remediation: {
          en: `Verify the operative primary statute text for ${docNumber} on https://luat.app/ instead of relying solely on VBHN.`,
          vi: `Đối chiếu trực tiếp văn bản quy phạm gốc của ${docNumber} trên https://luat.app/ thay vì chỉ dựa vào VBHN.`,
        },
      };
    }

    return stripInternalCitationFields({
      ...citation,
      mode: "live",
      asOfDate: validDate,
      docNumber,
      verdict,
      status,
      severity,
      verified: apiData.citation_exists === true,
      effectiveOnDate: apiData.effective_on_date ?? null,
      superseded: verdict === "expired",
      isVbhn: citedIsVbhn,
      operativeEvidence: partitioned.operative,
      vbhnEvidence: partitioned.consolidatedVbhn,
      resolvedUrl,
      warnings,
      finding,
    });
  }

  /**
   * Checks point-in-time legal effectiveness via canonical `POST /v1/law/effectiveness`.
   */
  async checkEffectiveness(citation, asOfDate) {
    if (citation.invalidSyntax) {
      return { ...verifyCitationOffline(citation, asOfDate), mode: "live" };
    }
    const uri = validateCanonicalUri(
      citation.canonicalUri || citation.doc_uri_or_node_uri || citation.raw
    );
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const cacheKey = `eff:${uri}:${validDate}`;

    let apiData = this.cache.get(cacheKey);
    if (!apiData) {
      const res = await this.#request("POST", "/effectiveness", {
        doc_uri_or_node_uri: uri,
        as_of_date: validDate,
      });
      if (res.status === 404) {
        apiData = { effectiveness_status: "not_found", warnings: [] };
      } else if (!res.ok) {
        const msg =
          res.data?.error?.message ||
          res.data?.message ||
          res.rawText.slice(0, 200) ||
          `HTTP ${res.status}`;
        throw new Error(
          redactSecrets(
            `Effectiveness check failed for ${uri} (HTTP ${res.status}): ${msg}`,
            this.getSecretsToRedact()
          )
        );
      } else {
        if (
          !res.data ||
          typeof res.data !== "object" ||
          typeof res.data.effectiveness_status !== "string" ||
          !VALID_EFFECTIVENESS_STATUSES.has(res.data.effectiveness_status)
        ) {
          throw new Error(
            redactSecrets(
              `Malformed /effectiveness response for ${uri}: invalid effectiveness_status`,
              this.getSecretsToRedact()
            )
          );
        }
        apiData = res.data;
      }
      this.cache.set(cacheKey, apiData);
    }

    const eff = apiData.effectiveness_status;
    const isVbhn = Boolean(citation.isVbhn || isConsolidatedVbhn(uri) || isConsolidatedVbhn(apiData));
    const resolvedUrl =
      sanitizeOfficialLegalUrl(apiData?.official_url || apiData?.source_url) ||
      buildLuatAppUriUrl(uri);
    const warnings = Array.isArray(apiData?.warnings)
      ? apiData.warnings.map((w) => redactSecrets(String(w), this.getSecretsToRedact()))
      : [];

    if (eff === "expired") {
      const knownFixture = lookupOfflineFixture({ canonicalUri: uri });
      const edgeSuccessors = Array.isArray(apiData.modifying_edges)
        ? apiData.modifying_edges
            .filter((e) => /replace|repeal|supersede/i.test(String(e?.relation_type || "")))
            .map((e) => e?.source_node_uri)
            .filter(Boolean)
        : [];
      const confirmedSuccessors = [
        ...getFixtureSuccessors(knownFixture),
        ...edgeSuccessors,
      ].filter(Boolean);
      if (
        confirmedSuccessors.length > 0 &&
        isHistoricalReplacementContext(
          citation.occurrences || citation.claimText || "",
          [uri, knownFixture?.doc_number],
          confirmedSuccessors
        )
      ) {
        warnings.push(
          `Historical replacement reference: ${uri} is acknowledged as replaced by ${confirmedSuccessors[0]}.`
        );
        return {
          ...citation,
          mode: "live",
          asOfDate: validDate,
          canonicalUri: uri,
          verdict: "historical_replacement_reference",
          status: "HISTORICAL_SUPERSEDED_REFERENCE",
          severity: null,
          verified: true,
          superseded: true,
          isVbhn,
          resolvedUrl,
          warnings,
          finding: null,
        };
      }
      return {
        ...citation,
        mode: "live",
        asOfDate: validDate,
        canonicalUri: uri,
        verdict: "expired",
        status: "EXPIRED_SUPERSEDED",
        severity: "critical",
        verified: true,
        superseded: true,
        isVbhn,
        resolvedUrl,
        warnings,
        finding: {
          source: "citation",
          ruleId: "citation-expired-superseded",
          category: "citation_verification",
          severity: "critical",
          line: citation.line ?? null,
          txId: citation.txId || null,
          customerId: citation.customerId || null,
          excerpt: citation.claimText || uri,
          title: {
            en: `Canonical URI ${uri} is expired as of ${validDate}`,
            vi: `Văn bản ${uri} đã hết hiệu lực tại ngày ${validDate}`,
          },
          riskSummary: {
            en: `POST /v1/law/effectiveness reported effectiveness_status="expired" for ${uri} on ${validDate}.`,
            vi: `DOS Legal API xác nhận ${uri} đã hết hiệu lực tại ngày ${validDate}.`,
          },
          remediation: {
            en: `Replace ${uri} with the operative replacement statute effective on ${validDate}.`,
            vi: `Thay thế ${uri} bằng văn bản quy phạm đang có hiệu lực tại ngày ${validDate}.`,
          },
        },
      };
    }

    if (eff === "not_found" || eff === "not_yet_effective") {
      const ruleId = eff === "not_found" ? "citation-not-found" : "citation-not-yet-effective";
      return {
        ...citation,
        mode: "live",
        asOfDate: validDate,
        canonicalUri: uri,
        verdict: eff,
        status: eff === "not_found" ? "NOT_FOUND" : "NOT_YET_EFFECTIVE",
        severity: "high",
        verified: eff !== "not_found",
        superseded: false,
        isVbhn,
        resolvedUrl,
        warnings,
        finding: {
          source: "citation",
          ruleId,
          category: "citation_verification",
          severity: "high",
          line: citation.line ?? null,
          txId: citation.txId || null,
          customerId: citation.customerId || null,
          excerpt: citation.claimText || uri,
          title: {
            en:
              eff === "not_found"
                ? `Canonical URI not found: ${uri}`
                : `Canonical URI ${uri} is not yet effective on ${validDate}`,
            vi:
              eff === "not_found"
                ? `Không tìm thấy Canonical URI: ${uri}`
                : `Văn bản ${uri} chưa có hiệu lực tại ngày ${validDate}`,
          },
          riskSummary: {
            en: `POST /v1/law/effectiveness returned "${eff}" for ${uri} on ${validDate}.`,
            vi: `DOS Legal API trả về trạng thái "${eff}" cho ${uri} tại ngày ${validDate}.`,
          },
          remediation: {
            en: `Verify exact canonical URI and effective date on https://luat.app/.`,
            vi: `Kiểm tra lại Canonical URI và ngày hiệu lực trên https://luat.app/.`,
          },
        },
      };
    }

    if (isVbhn) {
      warnings.unshift(VBHN_WARNING.en);
      return {
        ...citation,
        mode: "live",
        asOfDate: validDate,
        canonicalUri: uri,
        verdict: "vbhn_reference_only",
        status: "VBHN_NON_OPERATIVE",
        severity: "medium",
        verified: true,
        superseded: false,
        isVbhn: true,
        resolvedUrl,
        warnings,
        finding: {
          source: "citation",
          ruleId: "citation-vbhn-non-operative",
          category: "citation_verification",
          severity: "medium",
          line: citation.line ?? null,
          txId: citation.txId || null,
          customerId: citation.customerId || null,
          excerpt: citation.claimText || uri,
          title: {
            en: `Consolidated VBHN URI (${uri}) is a non-operative editorial reference`,
            vi: `Canonical URI Văn bản hợp nhất (${uri}) không thay thế văn bản gốc`,
          },
          riskSummary: { en: VBHN_WARNING.en, vi: VBHN_WARNING.vi },
          remediation: {
            en: "Cite the operative primary statute URI instead of a VBHN consolidated URI.",
            vi: "Trích dẫn trực tiếp Canonical URI của văn bản quy phạm gốc thay vì VBHN.",
          },
        },
      };
    }

    return {
      ...citation,
      mode: "live",
      asOfDate: validDate,
      canonicalUri: uri,
      verdict: eff === "amended" ? "supported_amended" : "supported",
      status: eff === "amended" ? "EFFECTIVE_AMENDED" : "EFFECTIVE",
      severity: null,
      verified: true,
      superseded: false,
      isVbhn: false,
      resolvedUrl,
      warnings,
      finding: null,
    };
  }

  /**
   * Looks up counterparty Vietnamese taxpayer status & public business risk bulletins
   * via canonical `POST /v1/law/risk/lookup` (strictly POST JSON, keeping MST out of URLs).
   */
  async lookupCounterpartyRisk(rawTaxCode, { includeIndustries = false, includeFuzzyMatches = false } = {}) {
    const taxCode = validateTaxCode(rawTaxCode);
    const cacheKey = `risk:${taxCode}:${includeIndustries}:${includeFuzzyMatches}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    const res = await this.#request("POST", "/risk/lookup", {
      tax_code: taxCode,
      include_industries: Boolean(includeIndustries),
      include_fuzzy_matches: Boolean(includeFuzzyMatches),
      force_refresh: false,
    });
    if (!res.ok) {
      const msg =
        res.data?.error?.message ||
        res.data?.message ||
        res.rawText.slice(0, 200) ||
        `HTTP ${res.status}`;
      throw new Error(
        redactSecrets(
          `Counterparty risk lookup failed for MST ${taxCode} (HTTP ${res.status}): ${msg}`,
          this.getSecretsToRedact()
        )
      );
    }
    if (
      !res.data ||
      typeof res.data !== "object" ||
      Array.isArray(res.data) ||
      typeof res.data.overall_status !== "string" ||
      !VALID_RISK_OVERALL_STATUSES.has(res.data.overall_status)
    ) {
      throw new Error(
        redactSecrets(
          `Malformed /risk/lookup response for MST ${taxCode}: invalid overall_status`,
          this.getSecretsToRedact()
        )
      );
    }

    const sanitizedSignals = Array.isArray(res.data.confirmed_signals)
      ? res.data.confirmed_signals.map((sig) => ({
          ...sig,
          source_url: sanitizeOfficialLegalUrl(sig?.source_url),
        }))
      : [];
    const deepLinks = {};
    if (res.data.official_deep_links && typeof res.data.official_deep_links === "object") {
      for (const [k, v] of Object.entries(res.data.official_deep_links)) {
        const cleanUrl = sanitizeOfficialLegalUrl(v);
        if (cleanUrl) deepLinks[k] = cleanUrl;
      }
    }

    const normalized = {
      mode: "live",
      tax_code: taxCode,
      evaluated_at: res.data.evaluated_at || new Date().toISOString(),
      overall_status: res.data.overall_status,
      entity_profile: res.data.entity_profile || null,
      confirmed_signals: sanitizedSignals,
      official_deep_links: deepLinks,
      coverage_disclaimers: Array.isArray(res.data.coverage_disclaimers)
        ? res.data.coverage_disclaimers.map((d) => redactSecrets(String(d), this.getSecretsToRedact()))
        : [],
    };
    this.cache.set(cacheKey, normalized);
    return normalized;
  }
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

export function deriveDecision(findings) {
  if (findings.some((f) => f.severity === "critical" || f.severity === "high")) {
    return "HOLD";
  }
  if (findings.some((f) => f.severity === "medium" || f.severity === "low")) {
    return "WARN";
  }
  return "ALLOW";
}

function formatVnd(amount) {
  return `${Math.round(amount).toLocaleString("en-US")} VND`;
}

export function isCashChannel(channel) {
  return normalizePaymentChannel(channel) === "cash";
}

function isElectronicChannel(channel) {
  return KNOWN_ELECTRONIC_CHANNELS.has(normalizePaymentChannel(channel));
}

function isCashVatEligible(tx) {
  return (
    tx.is_vat_deductible_expense === true ||
    (tx.is_vat_deductible_expense === null && Boolean(tx.counterparty_tax_code))
  );
}

function hasBiometricAuthentication(tx) {
  return tx.biometric_verified === true && !tx.biometric_auth_contradiction;
}

function getBiometricStatutoryBasis(isoDate) {
  if (isoDate >= CIRCULAR_77_2025_EFFECTIVE_DATE) {
    return {
      primaryLabel: "Circular 50/2024/TT-NHNN (as amended by Circular 77/2025/TT-NHNN) & Circular 17/2024/TT-NHNN",
      primaryLabelVi: "Thông tư 50/2024/TT-NHNN (sửa đổi, bổ sung bởi Thông tư 77/2025/TT-NHNN) và Thông tư 17/2024/TT-NHNN",
      refs: ["50/2024/TT-NHNN", "77/2025/TT-NHNN", "17/2024/TT-NHNN"],
      amendedBy77: true,
      appendixMixedEffective: isoDate >= CIRCULAR_77_2025_APPENDIX_MIXED_EFFECTIVE_DATE,
      appendixOrgOnlyEffective: isoDate >= CIRCULAR_77_2025_APPENDIX_ORG_ONLY_EFFECTIVE_DATE,
    };
  }
  if (isoDate >= CIRCULAR_50_2024_EFFECTIVE_DATE) {
    return {
      primaryLabel: "Circular 50/2024/TT-NHNN & Circular 17/2024/TT-NHNN",
      primaryLabelVi: "Thông tư 50/2024/TT-NHNN và Thông tư 17/2024/TT-NHNN",
      refs: ["50/2024/TT-NHNN", "17/2024/TT-NHNN"],
      amendedBy77: false,
      appendixMixedEffective: false,
      appendixOrgOnlyEffective: false,
    };
  }
  return {
    primaryLabel: "Decision 2345/QĐ-NHNN & Circular 17/2024/TT-NHNN",
    primaryLabelVi: "Quyết định 2345/QĐ-NHNN và Thông tư 17/2024/TT-NHNN",
    refs: ["2345/QĐ-NHNN", "17/2024/TT-NHNN"],
    amendedBy77: false,
    appendixMixedEffective: false,
    appendixOrgOnlyEffective: false,
  };
}

function getBiometricCustomerAssumptionNote(tx, bioBasis) {
  if (!bioBasis.amendedBy77 || tx.customer_type === "individual") {
    return { en: "", vi: "" };
  }
  const reasonEn =
    tx.customer_type === null
      ? "customer_type not specified"
      : `unrecognized customer_type="${tx.customer_type}"`;
  const reasonVi =
    tx.customer_type === null
      ? "chưa khai báo customer_type"
      : `customer_type="${tx.customer_type}" không hợp lệ`;
  return {
    en: ` Assumes individual customer (${reasonEn}); if this is an organizational customer, verify Circular 77/2025/TT-NHNN Appendices 01, 02, and 04 manually (Art. 12: 2026-07-01 mixed providers, 2026-10-01 org-only providers).`,
    vi: ` Giả định là khách hàng cá nhân (${reasonVi}); nếu là khách hàng tổ chức, cần đối chiếu thủ công Phụ lục 01, 02, 04 của Thông tư 77/2025/TT-NHNN (Điều 12: 01/07/2026 cho đơn vị phục vụ cả cá nhân và tổ chức, 01/10/2026 cho đơn vị chỉ phục vụ tổ chức).`,
  };
}

function buildOrgCircular77ReviewFinding(tx, bioBasis, { cumulativeVnd = null } = {}) {
  const effectiveDetailEn = bioBasis.appendixOrgOnlyEffective
    ? "Art. 10 replacement Appendices 01, 02, and 04 apply to both mixed (since 2026-07-01) and org-only providers (since 2026-10-01)."
    : bioBasis.appendixMixedEffective
      ? "Art. 10 replacement Appendices 01, 02, and 04 apply from 2026-07-01 for providers serving both individual and organizational customers; org-only providers remain on the original Circular 50/2024/TT-NHNN appendices until 2026-10-01."
      : "Circular 77/2025/TT-NHNN general effective date is 2026-03-01; Art. 10 replacement Appendices 01, 02, and 04 will replace the original Circular 50/2024/TT-NHNN appendices on 2026-07-01 (mixed providers) and 2026-10-01 (org-only providers), so the original Circular 50/2024/TT-NHNN appendices still apply before 2026-07-01.";
  const effectiveDetailVi = bioBasis.appendixOrgOnlyEffective
    ? "Phụ lục 01, 02, 04 thay thế theo Điều 10 đã áp dụng cho cả đơn vị phục vụ hỗn hợp (từ 01/07/2026) và đơn vị chỉ phục vụ tổ chức (từ 01/10/2026)."
    : bioBasis.appendixMixedEffective
      ? "Phụ lục 01, 02, 04 thay thế theo Điều 10 áp dụng từ 01/07/2026 đối với đơn vị phục vụ cả cá nhân và tổ chức; đơn vị chỉ phục vụ tổ chức vẫn áp dụng phụ lục gốc của Thông tư 50/2024/TT-NHNN đến trước ngày 01/10/2026."
      : "Thông tư 77/2025/TT-NHNN có hiệu lực chung từ 01/03/2026; Phụ lục 01, 02, 04 theo Điều 10 sẽ thay thế phụ lục gốc của Thông tư 50/2024/TT-NHNN từ 01/07/2026 (đơn vị hỗn hợp) và 01/10/2026 (đơn vị chỉ phục vụ tổ chức), nên trước 01/07/2026 phụ lục gốc của Thông tư 50/2024/TT-NHNN vẫn còn áp dụng.";
  const replaceClauseEn = bioBasis.appendixMixedEffective
    ? "replaces Appendices 01, 02, and 04"
    : "will replace Appendices 01, 02, and 04";
  const replaceClauseVi = bioBasis.appendixMixedEffective
    ? "thay thế Phụ lục 01, 02, 04"
    : "sẽ thay thế Phụ lục 01, 02, 04";
  const appendixTargetEn = bioBasis.appendixMixedEffective
    ? "the applicable official Circular 77/2025/TT-NHNN (or, for org-only providers before 2026-10-01, Circular 50/2024/TT-NHNN) appendices"
    : "the original Circular 50/2024/TT-NHNN appendices (and prepare for Circular 77/2025/TT-NHNN from 2026-07-01 / 2026-10-01)";
  const appendixTargetVi = bioBasis.appendixMixedEffective
    ? "phụ lục chính thức áp dụng của Thông tư 77/2025/TT-NHNN (hoặc Thông tư 50/2024/TT-NHNN đối với đơn vị chỉ phục vụ tổ chức trước 01/10/2026)"
    : "phụ lục gốc của Thông tư 50/2024/TT-NHNN (và chuẩn bị chuyển đổi sang Thông tư 77/2025/TT-NHNN từ 01/07/2026 / 01/10/2026)";
  const amountExcerpt =
    cumulativeVnd !== null
      ? `tx=${tx.tx_id}, customer_type=organization, amount=${formatVnd(tx.amount_vnd)}, daily_cumulative=${formatVnd(cumulativeVnd)}, auth=${tx.auth_method}`
      : `tx=${tx.tx_id}, customer_type=organization, amount=${formatVnd(tx.amount_vnd)}, channel=${tx.payment_channel}, auth=${tx.auth_method}`;
  return {
    source: "payment_rule",
    ruleId: "sbv-biometric-org-circular-77-review",
    category: "sbv_biometric_auth",
    severity: "medium",
    line: tx.source_line,
    txId: tx.tx_id,
    customerId: tx.customer_id || null,
    excerpt: amountExcerpt,
    title: {
      en: `Organizational transfer ${tx.tx_id} (${formatVnd(tx.amount_vnd)}) requires manual Circular 77/2025/TT-NHNN biometric review`,
      vi: `Giao dịch tổ chức ${tx.tx_id} (${formatVnd(tx.amount_vnd)}) cần rà soát thủ công quy định sinh trắc học theo Thông tư 77/2025/TT-NHNN`,
    },
    riskSummary: {
      en: `The 10M/20M VND individual biometric HOLD gate is not applied to customer_type="organization". Circular 77/2025/TT-NHNN (Art. 2(11), Art. 10) ${replaceClauseEn} of Circular 50/2024/TT-NHNN. ${effectiveDetailEn} Official SBV Appendix 01, 02, and 04 organizational tables were not verified verbatim offline, so verify the applicable category manually against ${appendixTargetEn} before releasing.`,
      vi: `Cổng chặn HOLD 10M/20M VND dành cho cá nhân không áp dụng trực tiếp cho customer_type="organization". Thông tư 77/2025/TT-NHNN (Điều 2 khoản 11, Điều 10) ${replaceClauseVi} của Thông tư 50/2024/TT-NHNN. ${effectiveDetailVi} Chưa đối chiếu nguyên văn bảng phụ lục tổ chức từ văn bản chính thức của NHNN, nên cần xác minh thủ công đúng nhóm phân loại theo ${appendixTargetVi} trước khi giải ngân.`,
    },
    remediation: {
      en: `Verify the organization's category under ${appendixTargetEn} (e.g., new org < 12 months, household business/micro-enterprise, or established organization) and confirm whether biometric or secure e-signature authentication is required.`,
      vi: `Đối chiếu nhóm khách hàng tổ chức theo ${appendixTargetVi} (tổ chức mới < 12 tháng, hộ kinh doanh/DN siêu nhỏ, hay tổ chức hoạt động >= 12 tháng) và xác nhận yêu cầu xác thực sinh trắc học hoặc chữ ký điện tử an toàn.`,
    },
    statutoryRefs: bioBasis.refs,
  };
}

function getAmlLargeValueThreshold(isoDate) {
  return isoDate >= DECISION_11_2023_EFFECTIVE_DATE
    ? AML_LARGE_VALUE_THRESHOLD_VND
    : AML_LEGACY_LARGE_VALUE_THRESHOLD_VND;
}

function getAmlStatutoryBasis(isoDate) {
  return {
    lawRef: isoDate >= AML_LAW_14_2022_EFFECTIVE_DATE ? "14/2022/QH15" : "07/2012/QH13",
    decisionRef:
      isoDate >= DECISION_11_2023_EFFECTIVE_DATE ? "11/2023/QĐ-TTg" : "20/2013/QĐ-TTg",
  };
}

function getCddStatutoryBasis(isoDate) {
  const amlLawRef = getAmlStatutoryBasis(isoDate).lawRef;
  const cashlessDecreeRef =
    isoDate >= DECREE_52_2024_EFFECTIVE_DATE ? "52/2024/NĐ-CP" : "101/2012/NĐ-CP";
  const circular17Active = isoDate >= CIRCULAR_17_2024_EFFECTIVE_DATE;
  const refs = circular17Active
    ? ["17/2024/TT-NHNN", cashlessDecreeRef, amlLawRef]
    : [cashlessDecreeRef, amlLawRef];
  const labelEn = circular17Active
    ? `Circular 17/2024/TT-NHNN, Decree ${cashlessDecreeRef}, and AML Law ${amlLawRef}`
    : `Decree ${cashlessDecreeRef} and AML Law ${amlLawRef}`;
  const labelVi = circular17Active
    ? `Thông tư 17/2024/TT-NHNN, Nghị định ${cashlessDecreeRef} và Luật ${amlLawRef}`
    : `Nghị định ${cashlessDecreeRef} và Luật ${amlLawRef}`;
  return { amlLawRef, cashlessDecreeRef, circular17Active, refs, labelEn, labelVi };
}

function getVatCashlessThreshold(isoDate) {
  return isoDate >= VAT_LAW_48_2024_EFFECTIVE_DATE
    ? VAT_CASHLESS_THRESHOLD_POST_2025_VND
    : VAT_CASHLESS_THRESHOLD_PRE_2025_VND;
}

const MAX_HEURISTIC_LINE_CHARS = 2000;

/**
 * Policy document heuristic checks for FinTech, AML, cashless payment, and privacy SOPs.
 * Linear-time per line (no backtracking `A.*B` patterns).
 */
function runPolicyClauseHeuristics(lines, asOfDate) {
  const findings = [];

  const aml300Re =
    /(?<![\d.,])300(?:[\s.,]?000[\s.,]?000(?![.,]?\d)|\s*(?:triệu|trieu|million|mn|m|tr)(?![\p{L}\p{N}]))/iu;
  const amlContextRe =
    /(?:báo cáo|giao dịch(?:\s+có)?\s+giá trị lớn|giao dịch lớn|rửa tiền|\bAML\b|large[- ]value|reporting)/i;
  const amlHistoricalRe =
    /(?:(?:formerly|previously|raised\s+from|increased\s+from|up\s+from|replaced(?:\s+the)?\s+(?:(?:old|prior|previous|former)\s+)?(?:(?:threshold|limit)\s+)?(?:of\s+)?|old\s+threshold(?:\s+of)?|trước\s+đây(?:\s+là)?|tăng\s+từ(?:\s+mức)?|thay\s+thế\s+(?:mức|ngưỡng))\s*(?:vnd\s*)?300(?:[\s.,]?000[\s.,]?000(?![.,]?\d)|\s*(?:triệu|trieu|million|mn|m|tr)(?![\p{L}\p{N}]))|(?<![\d.,])300(?:[\s.,]?000[\s.,]?000(?![.,]?\d)|\s*(?:triệu|trieu|million|mn|m|tr)(?![\p{L}\p{N}]))(?:\s*(?:vnd|đồng|dong))?\s*(?:to|->|→|lên|thành)\s*400(?:[\s.,]?000[\s.,]?000(?![.,]?\d)|\s*(?:triệu|trieu|million|mn|m|tr)(?![\p{L}\p{N}])))/iu;

  const waivedBioGlobalRe =
    /(?:(?:sms\s*)?otp[- ]?only|(?:sms\s+)?otp\s+alone|(?<![\p{L}\p{N}])only\s+(?:an?\s+)?(?:sms\s+)?otp(?![\p{L}\p{N}])|chỉ\s*(?:cần|dùng|sử\s+dụng|yêu\s+cầu|xác\s+thực)\s*(?:(?:nhập|xác\s+thực)\s+)?(?:(?:bằng|qua)\s+)?(?:(?:mã|sms)\s+){0,2}otp|(?:không\s*(?:yêu cầu|bắt buộc|cần|phải)|miễn|bỏ\s*qua)\s*(?:(?:khách\s+hàng|người\s+dùng)\s+)?(?:thực\s+hiện\s+)?(?:xác thực\s+(?:(?:bằng|qua)\s+)?)?sinh trắc học|sinh trắc học\s+(?:là\s+)?không\s+(?:bắt buộc|cần thiết|yêu cầu)|(?:waiv(?:e[sd]?|ing)|bypass(?:ed|ing)?|skip(?:ped|ping)?|exempt(?:ed)?\s+from)\s+(?:(?:any|mandatory|strong)\s+)*biometric|(?:(?<![\p{L}\p{N}])(?:not|never|no\s+longer)|n['’]t)\s+(?:require[d]?|need(?:ed)?|mandate[d]?)\s+(?:(?:(?:customers?|users?)\s+)?to\s+(?:complete|perform|provide|pass|undergo)\s+)?(?:(?:any|mandatory|strong)\s+)*biometric|(?<![\p{L}\p{N}])no\s+biometric(?:\s+(?:authentication|verification|auth|check))?\s+(?:(?:is|are)\s+)?(?:required|needed|necessary|mandatory)|biometric(?:\s+(?:authentication|verification|auth|check))?\s+(?:(?:(?:will|shall|should|must|may|need|does|do)\s+not|(?:wo|need|should)n['’]t)\s+(?:be\s+)?(?:required|mandatory|compulsory|necessary|needed)|(?:(?:is|are|(?:may|can|will|shall|should|must)\s+be|(?:has|have)\s+been)\s+)?(?:optional|(?:not|no\s+longer)\s+(?:required|mandatory|compulsory|necessary|needed)|waived|bypassed|skipped))|without\s*(?:(?:requiring|needing|any|the\s+need\s+for)\s+)?(?:(?:any|mandatory|strong)\s+)*biometric)/giu;
  const bioProhibitionAfterWaiverRe =
    /(?:(?:is|are|(?:will|must|shall|should)\s+be|bị|sẽ\s+bị)\s+(?:(?:strictly|expressly|absolutely|automatically|immediately|always)\s+)?(?:prohibited|forbidden|disallowed|rejected|blocked|declined|denied|insufficient|inadequate|từ\s+chối|chặn|(?:nghiêm\s+)?cấm)|(?:is|are|will|shall|should)\s+(?:not|never|no\s+longer)\s+(?:be\s+)?(?:(?:strictly|automatically|always)\s+)?(?:permitted|allowed|accepted|used|processed|executed|approved|sufficient|enough|adequate|acceptable)|(?:must\s+not|may\s+not|cannot|can['’]t|can\s+not)\s+(?:be\s+)?(?:used|accepted|permitted|allowed|processed|executed)|không\s+(?:đủ|được(?!\s+(?:cấp|nhận|hưởng|trang\s+bị|hỗ\s+trợ|giao)(?![\p{L}\p{N}]))(?:\s+(?:phép|chấp\s+nhận|thực\s+hiện))?|chấp\s+nhận))/iu;
  const bioProhibitionBeforeWaiverRe =
    /(?<![\p{L}\p{N}])(?:prohibit(?:s|ed)?|forbid(?:s|den)?|disallow(?:s|ed)?|reject(?:s|ed)?|block(?:s|ed)?|(?:not|never)\s+(?:be\s+)?(?:allow(?:ed)?|permit(?:ted)?|accept(?:ed)?|authoriz(?:e|ed)|process(?:ed)?|execut(?:e|ed)|approv(?:e|ed)|complet(?:e|ed)|proceed)|cannot|can['’]t|can\s+not|must\s+not|may\s+not|cấm|từ\s+chối|chặn|không\s+(?:được(?!\s+(?:cấp|nhận|hưởng|trang\s+bị|hỗ\s+trợ|giao)(?![\p{L}\p{N}]))(?:\s+phép|\s+thực\s+hiện)?|chấp\s+nhận|cho\s+phép|miễn))(?![\p{L}\p{N}])/iu;
  const negatedProhibitionVerbRe =
    /(?<![\p{L}\p{N}])(?:not|never|won['’]t|will\s+not|shall\s+not|do\s+not|does\s+not|did\s+not|don['’]t|doesn['’]t|didn['’]t|không)\s+(?:be\s+)?(?:(?:strictly|expressly|absolutely|automatically|immediately|always)\s+)?(?:prohibit(?:ed)?|forbid(?:den)?|disallow(?:ed)?|reject(?:ed)?|block(?:ed)?|decline[d]?|deny|denied|cấm|từ\s+chối|chặn)(?![\p{L}\p{N}])/iu;
  const leadingNoSubjectRe =
    /(?:^|[,;])\s*(?:[-*•]\s+)?(?<![\p{L}\p{N}])no\s+(?:transfer|payment|transaction|disbursement|wire)s?(?!\s+(?:limit|cap|fee|charge|threshold|minimum|maximum|rule)s?(?![\p{L}\p{N}]))(?![\p{L}\p{N}])/iu;
  const leadingNoExecutionPredicateRe =
    /(?<![\p{L}\p{N}])(?:may|can|will|shall|is|are)\s+(?:be\s+)?(?:executed|processed|completed|approved|sent|initiated|permitted|allowed|authorized|proceed|go\s+through)(?![\p{L}\p{N}])/iu;
  const leadingNoProhibitionConflictRe =
    /(?<![\p{L}\p{N}])(?:reject(?:ed)?|block(?:ed)?|deni(?:ed|es)|declin(?:ed|es)|prohibit(?:ed)?|forbid(?:den)?)(?![\p{L}\p{N}])/iu;
  const subjectRefusalClauseRe =
    /(?:(?<![\p{L}\p{N}])(?:who|that|which)\s+(?:cannot|can['’]t|can\s+not|refuse(?:s|d)?)|(?<![\p{L}\p{N}])khách\s+hàng\s+(?:từ\s+chối|không\s+thể|không\s+được\s+cấp|chưa\s+được\s+cấp|không\s+có)|(?<![\p{L}\p{N}])(?:if|when|whenever|in\s+case|in\s+the\s+event|khi|nếu|trường\s+hợp)\s+(?:(?:the|a|an|their)\s+)?(?:biometric|face|fingerprint|cccd|vneid|sinh\s+trắc\s+học)(?:[^,.;]{0,48})(?:fail(?:s|ed)?|reject(?:s|ed)?|declin(?:e[sd]?)|deni(?:e[sd]?)|block(?:s|ed)?|bị\s+(?:từ\s+chối|lỗi|chặn)|không\s+(?:thành\s+công|khớp|được)))/iu;
  const bioAfterSplitRe =
    /(?:,(?!\d)|;)|(?<![\p{L}\p{N}])(?:and|but|or|while|whereas|và|nhưng|in\s+case|in\s+the\s+event|because|since|after|once|trong\s+trường\s+hợp|trường\s+hợp|sau\s+khi|do|vì|who|whose|(?:for|đối\s+với|cho)\s+(?:the\s+)?(?:customers?|users?|clients?|accounts?|khách\s+hàng|người\s+dùng)\s+(?:who|whose|that|which|không|chưa|bị|mà)|(?:when|if|unless|where|whenever|khi|nếu|trừ\s+khi)(?!\s+(?:above|over|below|under|exceeding|at\s+least|at\s+most|greater\s+than|less\s+than|more\s+than|up\s+to|trên|dưới|vượt|từ|>=|<=|>|<|\d)))(?![\p{L}\p{N}])/iu;
  const bioBeforeSplitRe =
    /(?:,(?!\d)|;)|(?<![\p{L}\p{N}])(?:and|but|or|while|whereas|then|và|nhưng|thì|may(?!\s+not(?![\p{L}\p{N}]))|can(?!['’]t(?![\p{L}\p{N}])|\s+not(?![\p{L}\p{N}]))|(?<!(?:not|cannot|can['’]t|never)\s+)use|(?<!không\s)được\s+phép|có\s+thể)(?![\p{L}\p{N}])/iu;
  const bioKeywordRe = /(?:biometric|sinh\s+trắc\s+học)/iu;

  const isSingleWaiverMatchProhibited = (clause, match) => {
    const before = clause.slice(0, match.index);
    const after = clause.slice(match.index + match[0].length);

    // Scope `immediateAfter` to the waiver's own predicate (stop at commas, semicolons, conjunctions)
    const immediateAfter = after.split(bioAfterSplitRe)[0] || "";
    if (
      !negatedProhibitionVerbRe.test(immediateAfter) &&
      bioProhibitionAfterWaiverRe.test(immediateAfter)
    ) {
      return true;
    }

    // Handle direct negation immediately preceding verb/adjective or "only"/"chỉ" waivers:
    // "Do not waive/bypass...", "not only SMS OTP", "không chỉ dùng OTP", "No customer is exempt from...", "Không miễn/bỏ qua..."
    if (/^(?:only|chỉ)(?![\p{L}\p{N}])/iu.test(match[0])) {
      if (/(?<![\p{L}\p{N}])(?:not|không)\s+$/iu.test(before)) {
        return true;
      }
    }
    if (/^(?:waiv(?:e[sd]?|ing)|bypass|skip|exempt|miễn|bỏ\s*qua)(?![\p{L}\p{N}])/iu.test(match[0])) {
      const beforeNegSegs = before.split(bioAfterSplitRe);
      const localBefore = beforeNegSegs[beforeNegSegs.length - 1] || "";
      if (
        !negatedProhibitionVerbRe.test(localBefore) &&
        (/(?:(?<![\p{L}\p{N}])(?:not|never|không)|n['’]t)\s+(?:(?:be|get)\s+)?$/iu.test(
          localBefore
        ) ||
          /(?:^|[,;])\s*(?:[-*•]\s+)?(?<![\p{L}\p{N}])no\s+(?:customer|user|account|transfer|payment|transaction|disbursement|wire|client|member|entity)s?\s+(?:is|are|may|can|will|shall|should)\s+(?:be\s+)?$/iu.test(
            localBefore
          ))
      ) {
        return true;
      }
    }

    // Carry a leading "No transfer/payment ..." subject negation when governed by an execution/permission predicate
    // OR a verbless "No transfers above 10M without biometric verification" ban.
    // If paired with a prohibition verb ("No transfer is rejected without biometric"), it is a double-negative waiver -> false.
    const beforeConjunctionSegs = before.split(bioAfterSplitRe);
    const currentSubclauseBefore = beforeConjunctionSegs[beforeConjunctionSegs.length - 1] || "";
    if (leadingNoSubjectRe.test(currentSubclauseBefore)) {
      if (leadingNoProhibitionConflictRe.test(currentSubclauseBefore)) {
        return false;
      }
      if (leadingNoExecutionPredicateRe.test(currentSubclauseBefore)) {
        return true;
      }
      if (
        /^without(?![\p{L}\p{N}])/iu.test(match[0]) &&
        !/(?<![\p{L}\p{N}])(?:is|are|was|were|be|being|been|may|can|will|shall|should|must|do|does|did|has|have|had)(?![\p{L}\p{N}])/iu.test(
          currentSubclauseBefore
        )
      ) {
        return true;
      }
    }

    // Scope `immediateBefore` to the predicate immediately governing the waiver phrase
    // (stop at commas, conjunctions, or an intervening permissive modal/execution verb)
    const beforeSegments = before.split(bioBeforeSplitRe);
    const immediateBefore = (beforeSegments[beforeSegments.length - 1] || "").slice(-80);
    if (
      negatedProhibitionVerbRe.test(immediateBefore) ||
      subjectRefusalClauseRe.test(immediateBefore)
    ) {
      return false;
    }
    return bioProhibitionBeforeWaiverRe.test(immediateBefore);
  };

  const findUnprohibitedBiometricWaivers = (clause) => {
    const matches = [];
    for (const m of clause.matchAll(waivedBioGlobalRe)) {
      if (!isSingleWaiverMatchProhibited(clause, m)) {
        matches.push(m);
      }
    }
    return matches;
  };
  const bioSubclauseSepRe =
    /(?:,(?!\d)\s*(?:(?:but|however|yet|whereas|while|and|or(?!\s+(?:less|below|equal)(?![\p{L}\p{N}]))|nhưng|tuy\s+nhiên|và|hoặc(?!\s+bằng(?![\p{L}\p{N}])))(?![\p{L}\p{N}])\s*)?|\(\s*|(?<!\s)\s+(?:but|however|yet|whereas|while|and|or(?!\s+(?:less|below|equal)(?![\p{L}\p{N}]))|nhưng|tuy\s+nhiên|và|hoặc(?!\s+bằng(?![\p{L}\p{N}])))(?![\p{L}\p{N}])\s+)/giu;
  const bioContrastiveSepRe =
    /(?<![\p{L}\p{N}])(?:but|however|yet|whereas|nhưng|tuy\s+nhiên)(?![\p{L}\p{N}])/iu;
  const plainCommaSepRe = /^\s*,\s*$/;
  const splitWaiverSubclauses = (clause) => {
    const parts = [];
    bioSubclauseSepRe.lastIndex = 0;
    let lastEnd = 0;
    let prevSep = "";
    let m;
    while ((m = bioSubclauseSepRe.exec(clause)) !== null) {
      parts.push({
        text: clause.slice(lastEnd, m.index),
        start: lastEnd,
        end: m.index,
        leadingSep: prevSep,
      });
      prevSep = m[0];
      lastEnd = m.index + m[0].length;
    }
    parts.push({
      text: clause.slice(lastEnd),
      start: lastEnd,
      end: clause.length,
      leadingSep: prevSep,
    });
    return parts;
  };
  const below10mCapRe =
    /(?:(?:(?<!(?<![\p{L}\p{N}])(?:không|not|no)\s+)(?:dưới(?:\s+hoặc\s+bằng)?|under|below|less\s+than(?:\s+or\s+equal\s+to)?|nhỏ\s+hơn(?:\s+hoặc\s+bằng)?)|up\s*to|at\s+most|(?:(?:do|does)\s+)?not\s+exceed(?:ing)?|no\s+more\s+than|tối\s*đa|<=|≤|<|không\s+(?:vượt\s+)?quá)\s*(?:vnd\s*)?10(?:[\s.,]?000[\s.,]?000(?![.,]?\d)|\s*(?:triệu|trieu|million|mn|m|tr)(?![\p{L}\p{N}]))|(?<![\d.,])10(?:[\s.,]?000[\s.,]?000(?![.,]?\d)|\s*(?:triệu|trieu|million|mn|m|tr)(?![\p{L}\p{N}]))(?:\s*(?:vnd|vnđ|đồng|dong))?\s*(?:trở\s+xuống|or\s+less|or\s+below)(?![\p{L}\p{N}]))/iu;
  const daily20mCapRe =
    /(?<![\d.,])20(?:[\s.,]?000[\s.,]?000(?![.,]?\d)|\s*(?:triệu|trieu|million|mn|m|tr)(?![\p{L}\p{N}]))/iu;
  const daily20mUpperBoundRe =
    /(?:(?:(?<!(?<![\p{L}\p{N}])(?:không|not|no)\s+)(?:dưới(?:\s+hoặc\s+bằng)?|under|below|less\s+than(?:\s+or\s+equal\s+to)?|nhỏ\s+hơn(?:\s+hoặc\s+bằng)?)|up\s*to|at\s+most|(?:(?:do|does)\s+)?not\s+exceed(?:ing)?|no\s+more\s+than|within|tối\s*đa|<=|≤|<|không\s+(?:vượt\s+)?quá)\s*(?:vnd\s*)?20(?:[\s.,]?000[\s.,]?000(?![.,]?\d)|\s*(?:triệu|trieu|million|mn|m|tr)(?![\p{L}\p{N}]))|(?<![\d.,])20(?:[\s.,]?000[\s.,]?000(?![.,]?\d)|\s*(?:triệu|trieu|million|mn|m|tr)(?![\p{L}\p{N}]))(?:\s*(?:vnd|vnđ|đồng|dong))?\s*(?:trở\s+xuống|or\s+less|or\s+below)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])(?:unless|until|trừ\s+khi|cho\s+đến\s+khi)(?![\p{L}\p{N}])[^,.;]{0,60}(?:exceed(?:s|ing|ed)?|above|over|reach(?:es|ing)?|more\s+than|greater\s+than|trên|vượt(?:\s+quá)?|đạt|>)\s*(?:vnd\s*)?20(?:[\s.,]?000[\s.,]?000(?![.,]?\d)|\s*(?:triệu|trieu|million|mn|m|tr)(?![\p{L}\p{N}])))/iu;
  const daily20mOverrunRe =
    /(?:(?<![\p{L}\p{N}])(?:even\s+(?:when|if)|regardless|kể\s+cả\s+khi|ngay\s+cả\s+khi|bất\s+kể|exceed(?:s|ing|ed)?|above|over|more\s+than|greater\s+than|trên|vượt(?:\s+quá)?)(?![\p{L}\p{N}])|>)/iu;
  const bioRequirementVerbRe =
    /(?<![\p{L}\p{N}])(?:require(?:s|d)?|mandat(?:e[sd]?|ory)|must|shall|trigger(?:s|ed)?|enforce(?:s|d)?|bắt\s+buộc|yêu\s+cầu|phải)(?![\p{L}\p{N}])/iu;

  const vat20mRe =
    /(?<![\d.,])20(?:[\s.,]?000[\s.,]?000(?![.,]?\d)|\s*(?:triệu|trieu|million|mn|m|tr)(?![\p{L}\p{N}]))/iu;
  const vatContextRe = /(?:GTGT|\bVAT\b|khấu trừ|input\s*tax|hóa đơn|invoice|deductible)/i;
  const vatHistoricalRe =
    /(?:previously|formerly|trước đây|trước\s*01\/07\/2025|giảm từ|(?:lowered|reduced|decreased|changed|dropped|down)\s+from|từ\s*20(?:[\s.,]?000[\s.,]?000|\s*(?:triệu|trieu|million|mn|m|tr))(?![\p{L}\p{N}])(?:\s*(?:vnd|đồng|dong))?\s*xuống\s*5)/iu;
  const vatBioDailyOnlyRe = /(?:sinh\s+trắc\s+học|biometric|2345\/QĐ-NHNN|50\/2024\/TT-NHNN)/iu;

  let flaggedStaleAml = false;
  let flaggedWaivedBio = false;
  let flaggedBioDailyOmitted = false;
  let flaggedStaleVat = false;

  const WINDOW_STEP_CHARS = MAX_HEURISTIC_LINE_CHARS - 200;
  const blocks = buildLogicalBlocks(lines, (l) => String(l ?? "").normalize("NFC"));

  for (const block of blocks) {
    const rawLine = block.text;
    const windows = [];
    if (rawLine.length <= MAX_HEURISTIC_LINE_CHARS) {
      windows.push({ text: rawLine, offset: 0 });
    } else {
      for (let pos = 0; pos < rawLine.length; pos += WINDOW_STEP_CHARS) {
        windows.push({ text: rawLine.slice(pos, pos + MAX_HEURISTIC_LINE_CHARS), offset: pos });
        if (pos + MAX_HEURISTIC_LINE_CHARS >= rawLine.length) break;
      }
    }

    for (const win of windows) {
      const sample = win.text;
      const lineNum = resolveLineFromBlockOffsets(block.offsets, win.offset);
      const clauses = sample.split(/(?:[;\n]+|\.(?=\s|$))+/).filter((c) => c.trim().length > 0);

      // 1. Stale 300,000,000 VND AML large-value reporting threshold after 2023-12-01 (per clause)
      if (!flaggedStaleAml && asOfDate >= DECISION_11_2023_EFFECTIVE_DATE) {
        for (const clause of clauses) {
          if (aml300Re.test(clause) && amlContextRe.test(clause) && !amlHistoricalRe.test(clause)) {
            flaggedStaleAml = true;
            findings.push({
              source: "policy_clause",
              ruleId: "policy-stale-aml-threshold",
              category: "aml_reporting",
              severity: "high",
              line: lineNum,
              excerpt: clause.trim().slice(0, 280),
              title: {
                en: "Stale 300,000,000 VND AML large-value threshold referenced (current threshold is 400,000,000 VND)",
                vi: "Chính sách nêu ngưỡng báo cáo giao dịch lớn cũ 300.000.000 VND (ngưỡng hiện hành là 400.000.000 VND)",
              },
              riskSummary: {
                en: "Decision 11/2023/QĐ-TTg (effective 2023-12-01, replacing Decision 20/2013/QĐ-TTg) sets the mandatory large-value transaction reporting threshold under AML Law 14/2022/QH15 Art. 25 at 400,000,000 VND.",
                vi: "Quyết định 11/2023/QĐ-TTg (hiệu lực từ 01/12/2023, thay thế Quyết định 20/2013/QĐ-TTg) quy định mức giao dịch có giá trị lớn phải báo cáo theo Điều 25 Luật 14/2022/QH15 là từ 400.000.000 đồng.",
              },
              remediation: {
                en: "Update policy threshold to >= 400,000,000 VND per Decision 11/2023/QĐ-TTg and AML Law 14/2022/QH15 Art. 25, including same-day split-structuring monitoring.",
                vi: "Cập nhật ngưỡng báo cáo giao dịch lớn thành từ 400.000.000 đồng theo Quyết định 11/2023/QĐ-TTg và Điều 25 Luật 14/2022/QH15, kèm giám sát chia nhỏ giao dịch trong ngày.",
              },
              statutoryRefs: ["14/2022/QH15", "11/2023/QĐ-TTg"],
            });
            break;
          }
        }
      }

      // 2. Missing / waived SBV biometric authentication gate after 2024-07-01 (evaluated per waiver predicate)
      if (asOfDate >= SBV_BIOMETRIC_EFFECTIVE_DATE) {
        const bioBasis = getBiometricStatutoryBasis(asOfDate);
        for (const clause of clauses) {
          const unprohibitedWaivers = findUnprohibitedBiometricWaivers(clause);
          if (unprohibitedWaivers.length === 0) {
            continue;
          }
          const subclauses = splitWaiverSubclauses(clause);
          const subHasUnprohibitedWaiver = new Set();
          const waiverToSubIdx = new Map();
          for (const waiverMatch of unprohibitedWaivers) {
            let subIdx = subclauses.findIndex(
              (sc) => waiverMatch.index >= sc.start && waiverMatch.index < sc.end
            );
            if (subIdx < 0) subIdx = subclauses.length - 1;
            subHasUnprohibitedWaiver.add(subIdx);
            waiverToSubIdx.set(waiverMatch, subIdx);
          }

          const negatedUpperCapRe =
            /(?<![\p{L}\p{N}])(?:(?:(?:do|does)\s+)?not\s+(?:exceed(?:ing)?|over|above|more\s+than)|no\s+more\s+than|không\s+(?:vượt(?:\s+quá)?|trên))(?![\p{L}\p{N}])/giu;
          const ownUpperQualifierRe =
            /(?:(?<![\p{L}\p{N}])(?:above|over|exceeding|more\s+than|greater\s+than|not\s+less\s+than|not\s+under|not\s+below|trên|vượt|không\s+dưới|không\s+nhỏ\s+hơn)(?![\p{L}\p{N}])|>)/iu;
          const capInheritSepRe =
            /^(?:\s*,\s*|\s*\(\s*|\s*(?:,\s*)?(?:and|và)\s+)$/iu;
          const independentActionVerbRe =
            /(?<![\p{L}\p{N}])(?:require(?:s|d)?|must|shall|should|use(?:s|d)?|allow(?:s|ed)?|permit(?:s|ted)?|cần|dùng|phải|yêu\s+cầu|cho\s+phép)(?![\p{L}\p{N}])/iu;

          for (const waiverMatch of unprohibitedWaivers) {
            const idx = waiverToSubIdx.get(waiverMatch);
            const predicateSegments = [subclauses[idx].text];
            const ownSubWithoutNegatedCap = subclauses[idx].text.replace(negatedUpperCapRe, " ");
            if (
              idx > 0 &&
              capInheritSepRe.test(subclauses[idx].leadingSep) &&
              !subHasUnprohibitedWaiver.has(idx - 1) &&
              !ownUpperQualifierRe.test(ownSubWithoutNegatedCap)
            ) {
              for (let j = idx - 1; j >= 0; j -= 1) {
                if (subHasUnprohibitedWaiver.has(j) || independentActionVerbRe.test(subclauses[j].text)) {
                  break;
                }
                predicateSegments.push(subclauses[j].text);
                if (bioContrastiveSepRe.test(subclauses[j].leadingSep)) break;
              }
            }

            if (predicateSegments.some((seg) => below10mCapRe.test(seg))) {
              const trailingConditionSegs = [];
              for (let j = idx + 1; j < subclauses.length; j += 1) {
                if (
                  subHasUnprohibitedWaiver.has(j) ||
                  bioContrastiveSepRe.test(subclauses[j].leadingSep)
                ) {
                  break;
                }
                trailingConditionSegs.push(subclauses[j].text);
              }
              const waiverConditionSegs = [...predicateSegments, ...trailingConditionSegs];
              const waivesPastDaily20m = waiverConditionSegs.some(
                (seg) =>
                  daily20mCapRe.test(seg) &&
                  !daily20mUpperBoundRe.test(seg) &&
                  daily20mOverrunRe.test(seg) &&
                  !(bioKeywordRe.test(seg) && bioRequirementVerbRe.test(seg))
              );
              if (waivesPastDaily20m) {
                if (!flaggedWaivedBio) {
                  flaggedWaivedBio = true;
                  findings.push({
                    source: "policy_clause",
                    ruleId: "policy-missing-sbv-biometric-gate",
                    category: "sbv_biometric_auth",
                    severity: "high",
                    line: lineNum,
                    excerpt: clause.trim().slice(0, 280),
                    title: {
                      en: "Policy permits OTP-only / waives SBV mandatory biometric authentication (>10M VND/tx or >20M VND/day)",
                      vi: "Chính sách cho phép chỉ dùng OTP / bỏ qua xác thực sinh trắc học bắt buộc của NHNN (>10 triệu/lần hoặc >20 triệu/ngày)",
                    },
                    riskSummary: {
                      en: `Under ${bioBasis.primaryLabel}, strong biometric authentication (chip CCCD / VNeID) is mandatory for electronic transfers > 10,000,000 VND per transaction or > 20,000,000 VND cumulative daily.`,
                      vi: `Theo ${bioBasis.primaryLabelVi}, bắt buộc xác thực sinh trắc học đối với giao dịch chuyển tiền điện tử > 10.000.000 đồng/lần hoặc tổng > 20.000.000 đồng/ngày.`,
                    },
                    remediation: {
                      en: `Mandate biometric verification (chip-based CCCD / VNeID L2) for transfers > 10,000,000 VND or cumulative daily transfers > 20,000,000 VND per ${bioBasis.primaryLabel}.`,
                      vi: `Bổ sung yêu cầu bắt buộc xác thực sinh trắc học (CCCD gắn chip / VNeID mức 2) cho giao dịch > 10 triệu đồng/lần hoặc tổng > 20 triệu đồng/ngày theo ${bioBasis.primaryLabelVi}.`,
                    },
                    statutoryRefs: [...bioBasis.refs, "52/2024/NĐ-CP"],
                  });
                }
                continue;
              }

              let waiverHasDaily20m = waiverConditionSegs.some((seg) => daily20mUpperBoundRe.test(seg));
              if (!waiverHasDaily20m) {
                waiverHasDaily20m = clauses.some(
                  (other) =>
                    other !== clause &&
                    daily20mCapRe.test(other) &&
                    bioKeywordRe.test(other) &&
                    bioRequirementVerbRe.test(other) &&
                    findUnprohibitedBiometricWaivers(other).length === 0
                );
              }
              if (!waiverHasDaily20m && !flaggedBioDailyOmitted) {
                flaggedBioDailyOmitted = true;
                findings.push({
                  source: "policy_clause",
                  ruleId: "policy-biometric-daily-cap-omitted",
                  category: "sbv_biometric_auth",
                  severity: "medium",
                  line: lineNum,
                  excerpt: subclauses[idx].text.trim().slice(0, 280) || clause.trim().slice(0, 280),
                  title: {
                    en: "Below-10M VND biometric exemption omits the 20,000,000 VND cumulative daily biometric trigger",
                    vi: "Điều khoản miễn sinh trắc học cho giao dịch <= 10 triệu chưa nêu rõ ngưỡng cộng dồn > 20.000.000 VND/ngày",
                  },
                  riskSummary: {
                    en: `Under ${bioBasis.primaryLabel}, transfers <= 10,000,000 VND may use OTP only while cumulative daily electronic transfers remain <= 20,000,000 VND.`,
                    vi: `Theo ${bioBasis.primaryLabelVi}, giao dịch <= 10.000.000 đồng chỉ được miễn sinh trắc học khi tổng giá trị giao dịch điện tử trong ngày chưa vượt 20.000.000 đồng.`,
                  },
                  remediation: {
                    en: "Clarify that biometric authentication is still triggered once cumulative daily transfers exceed 20,000,000 VND.",
                    vi: "Bổ sung điều kiện bắt buộc xác thực sinh trắc học khi tổng giao dịch điện tử cộng dồn trong ngày vượt 20.000.000 đồng.",
                  },
                  statutoryRefs: bioBasis.refs,
                });
              }
            } else if (!flaggedWaivedBio) {
              flaggedWaivedBio = true;
              findings.push({
                source: "policy_clause",
                ruleId: "policy-missing-sbv-biometric-gate",
                category: "sbv_biometric_auth",
                severity: "high",
                line: lineNum,
                excerpt: subclauses[idx].text.trim().slice(0, 280) || clause.trim().slice(0, 280),
                title: {
                  en: "Policy permits OTP-only / waives SBV mandatory biometric authentication (>10M VND/tx or >20M VND/day)",
                  vi: "Chính sách cho phép chỉ dùng OTP / bỏ qua xác thực sinh trắc học bắt buộc của NHNN (>10 triệu/lần hoặc >20 triệu/ngày)",
                },
                riskSummary: {
                  en: `Under ${bioBasis.primaryLabel}, strong biometric authentication (chip CCCD / VNeID) is mandatory for electronic transfers > 10,000,000 VND per transaction or > 20,000,000 VND cumulative daily.`,
                  vi: `Theo ${bioBasis.primaryLabelVi}, bắt buộc xác thực sinh trắc học đối với giao dịch chuyển tiền điện tử > 10.000.000 đồng/lần hoặc tổng > 20.000.000 đồng/ngày.`,
                },
                remediation: {
                  en: `Mandate biometric verification (chip-based CCCD / VNeID L2) for transfers > 10,000,000 VND or cumulative daily transfers > 20,000,000 VND per ${bioBasis.primaryLabel}.`,
                  vi: `Bổ sung yêu cầu bắt buộc xác thực sinh trắc học (CCCD gắn chip / VNeID mức 2) cho giao dịch > 10 triệu đồng/lần hoặc tổng > 20 triệu đồng/ngày theo ${bioBasis.primaryLabelVi}.`,
                },
                statutoryRefs: [...bioBasis.refs, "52/2024/NĐ-CP"],
              });
            }
          }
        }
      }

      // 3. Stale 20,000,000 VND VAT cashless threshold after 2025-07-01 (per clause/subclause)
      if (!flaggedStaleVat && asOfDate >= VAT_LAW_48_2024_EFFECTIVE_DATE) {
        for (const clause of clauses) {
          if (!vat20mRe.test(clause) || !vatContextRe.test(clause) || vatHistoricalRe.test(clause)) {
            continue;
          }
          const vatSubclauses = splitWaiverSubclauses(clause);
          const hasStaleVatSubclause = vatSubclauses.some(
            (sc) =>
              vat20mRe.test(sc.text) &&
              !(vatBioDailyOnlyRe.test(sc.text) && !vatContextRe.test(sc.text))
          );
          if (hasStaleVatSubclause) {
            flaggedStaleVat = true;
            findings.push({
              source: "policy_clause",
              ruleId: "policy-stale-vat-cashless-threshold",
              category: "vat_cashless_proof",
              severity: "high",
              line: lineNum,
              excerpt: clause.trim().slice(0, 280),
              title: {
                en: "Stale 20,000,000 VND VAT cashless payment threshold cited (lowered to 5,000,000 VND from 2025-07-01)",
                vi: "Chính sách nêu ngưỡng thanh toán không dùng tiền mặt để khấu trừ GTGT cũ 20.000.000 VND (đã giảm xuống 5.000.000 VND từ 01/07/2025)",
              },
              riskSummary: {
                en: "VAT Law 48/2024/QH15 (effective 2025-07-01) and Decree 181/2025/NĐ-CP require non-cash payment proof for purchases >= 5,000,000 VND (previously 20,000,000 VND) to claim input VAT credit.",
                vi: "Luật Thuế GTGT 48/2024/QH15 (hiệu lực 01/07/2025) và Nghị định 181/2025/NĐ-CP yêu cầu có chứng từ thanh toán không dùng tiền mặt đối với hàng hóa, dịch vụ từ 5.000.000 đồng trở lên để được khấu trừ thuế GTGT đầu vào.",
              },
              remediation: {
                en: "Lower cash disbursement ceiling for VAT-deductible expenses to < 5,000,000 VND and cite Law 48/2024/QH15 & Decree 181/2025/NĐ-CP.",
                vi: "Điều chỉnh hạn mức chi tiền mặt có hóa đơn GTGT xuống dưới 5.000.000 đồng và trích dẫn Luật 48/2024/QH15 & Nghị định 181/2025/NĐ-CP.",
              },
              statutoryRefs: ["48/2024/QH15", "181/2025/NĐ-CP"],
            });
            break;
          }
        }
      }
    }
  }

  return findings;
}

async function verifyExtractedCitations(
  citations,
  asOfDate,
  { offline, client, failureCache = new Map() }
) {
  const verified = [];
  for (const cit of citations) {
    if (offline) {
      verified.push(verifyCitationOffline(cit, asOfDate));
      continue;
    }
    const failClaimHash =
      cit.kind === "canonical_uri"
        ? "uri"
        : createHash("sha256")
            .update(String(cit.claimText || cit.raw || "").replace(/\s+/g, " ").trim())
            .digest("hex")
            .slice(0, 12);
    const failKey = `${cit.kind}:${normalizeDocNumber(cit.citedDocNumber || cit.canonicalUri || cit.raw)}:${cit.citedArticle || ""}:${asOfDate}:${failClaimHash}`;
    const cachedErr = failureCache.get(failKey);
    if (cachedErr) {
      verified.push({
        ...cit,
        mode: "live",
        asOfDate,
        docNumber: cit.citedDocNumber || cit.canonicalUri || cit.raw,
        verdict: "upstream_error",
        status: "UPSTREAM_ERROR",
        severity: "critical",
        verified: false,
        superseded: false,
        isVbhn: Boolean(cit.isVbhn),
        operativeEvidence: [],
        vbhnEvidence: [],
        resolvedUrl: null,
        warnings: [cachedErr],
        finding: {
          source: "citation",
          ruleId: "citation-upstream-verification-error",
          category: "citation_verification",
          severity: "critical",
          line: cit.line ?? null,
          txId: cit.txId || null,
          customerId: cit.customerId || null,
          excerpt: cit.claimText || cit.raw,
          title: {
            en: `Fail-closed: live citation verification failed for ${cit.citedDocNumber || cit.raw}`,
            vi: `Khóa an toàn (fail-closed): lỗi xác minh trực tuyến văn bản ${cit.citedDocNumber || cit.raw}`,
          },
          riskSummary: {
            en: `DOS Legal API error prevented live verification (${cachedErr}). Fail-closed gate forced HOLD.`,
            vi: `Không thể xác minh văn bản qua DOS Legal API (${cachedErr}). Hệ thống khóa an toàn HOLD.`,
          },
          remediation: {
            en: "Check DOS_API_KEY and network connectivity to https://api.dos.ai/v1/law, then re-run.",
            vi: "Kiểm tra DOS_API_KEY và kết nối đến https://api.dos.ai/v1/law rồi chạy lại.",
          },
        },
      });
      continue;
    }
    try {
      const res =
        cit.kind === "canonical_uri"
          ? await client.checkEffectiveness(cit, asOfDate)
          : await client.verifyCitation(cit, asOfDate);
      verified.push(res);
    } catch (err) {
      const safeErr = redactSecrets(err?.message || String(err), client.getSecretsToRedact());
      failureCache.set(failKey, safeErr);
      verified.push({
        ...cit,
        mode: "live",
        asOfDate,
        docNumber: cit.citedDocNumber || cit.canonicalUri || cit.raw,
        verdict: "upstream_error",
        status: "UPSTREAM_ERROR",
        severity: "critical",
        verified: false,
        superseded: false,
        isVbhn: Boolean(cit.isVbhn),
        operativeEvidence: [],
        vbhnEvidence: [],
        resolvedUrl: null,
        warnings: [safeErr],
        finding: {
          source: "citation",
          ruleId: "citation-upstream-verification-error",
          category: "citation_verification",
          severity: "critical",
          line: cit.line ?? null,
          txId: cit.txId || null,
          customerId: cit.customerId || null,
          excerpt: cit.claimText || cit.raw,
          title: {
            en: `Fail-closed: live citation verification failed for ${cit.citedDocNumber || cit.raw}`,
            vi: `Khóa an toàn (fail-closed): lỗi xác minh trực tuyến văn bản ${cit.citedDocNumber || cit.raw}`,
          },
          riskSummary: {
            en: `DOS Legal API error prevented live verification (${safeErr}). Fail-closed gate forced HOLD.`,
            vi: `Không thể xác minh văn bản qua DOS Legal API (${safeErr}). Hệ thống khóa an toàn HOLD.`,
          },
          remediation: {
            en: "Check DOS_API_KEY and network connectivity to https://api.dos.ai/v1/law, then re-run.",
            vi: "Kiểm tra DOS_API_KEY và kết nối đến https://api.dos.ai/v1/law rồi chạy lại.",
          },
        },
      });
    }
  }
  return verified;
}

/**
 * Audits a FinTech / AML / Cashless Payment / Privacy policy document (`.md` / `.txt`).
 */
export async function auditComplianceDocument({
  filePath = null,
  content = null,
  filename = "inline-policy.md",
  workspaceRoot = process.cwd(),
  asOfDate = null,
  offline = false,
  apiKey = "",
  baseUrl = DEFAULT_DOS_LAW_BASE_URL,
  allowLoopback = false,
  fetchImpl = globalThis.fetch,
  nowImpl = () => new Date(),
} = {}) {
  const effectiveAsOfDate = asOfDate
    ? validateIsoDate(asOfDate, "as_of_date")
    : formatVietnamIsoDate(nowImpl());

  let text;
  let relPath = filename;
  let byteSize;
  let format = "md";

  if (filePath) {
    const safe = resolveSafeWorkspacePath(workspaceRoot, filePath, { mustExist: true });
    const st = statSync(safe.absPath);
    if (!st.isFile()) {
      throw new Error(`Target path is not a regular file: "${filePath}"`);
    }
    if (st.size === 0) {
      throw new Error(`Document file is empty (0 bytes): "${filePath}"`);
    }
    if (st.size > MAX_DOCUMENT_BYTES) {
      throw new Error(`Document exceeds maximum size of ${MAX_DOCUMENT_BYTES} bytes`);
    }
    text = readFileSync(safe.absPath, "utf8");
    if (text.trim().length === 0) {
      throw new Error(`Document file contains only whitespace: "${filePath}"`);
    }
    relPath = safe.relPath;
    byteSize = st.size;
    format = extname(safe.absPath).replace(/^\./, "").toLowerCase() || "txt";
  } else if (typeof content === "string") {
    byteSize = Buffer.byteLength(content, "utf8");
    if (byteSize === 0 || content.trim().length === 0) {
      throw new Error("Document content must be a non-empty string");
    }
    if (byteSize > MAX_DOCUMENT_BYTES) {
      throw new Error(`Document content exceeds maximum size of ${MAX_DOCUMENT_BYTES} bytes`);
    }
    text = content;
    format = extname(filename).replace(/^\./, "").toLowerCase() || "md";
  } else {
    throw new Error("Either filePath or content must be provided to auditComplianceDocument");
  }

  const lines = text.split(/\r?\n/);
  const extracted = extractLegalCitations(lines);
  const docLiveCap = Math.min(500, Math.max(MAX_LIVE_REQUESTS_PER_AUDIT, extracted.all.length + 10));
  const client = offline
    ? null
    : new DosLawFintechClient({
        apiKey,
        baseUrl,
        allowLoopback,
        maxRequests: docLiveCap,
        fetchImpl,
      });

  const verifiedCitations = (
    await verifyExtractedCitations(extracted.all, effectiveAsOfDate, {
      offline,
      client,
    })
  ).map(stripInternalCitationFields);
  const partitionedVerified = partitionOperativeAndVbhn(verifiedCitations);

  const clauseFindings = runPolicyClauseHeuristics(lines, effectiveAsOfDate);
  const citationFindings = verifiedCitations.map((c) => c.finding).filter(Boolean);
  const allFindings = [...citationFindings, ...clauseFindings];
  const decision = deriveDecision(allFindings);

  const secrets = client ? client.getSecretsToRedact() : [];
  return redactObjectDeep(
    {
      kind: "fintech_policy_document",
      tool: TOOL_NAME,
      version: PACKAGE_VERSION,
      mode: offline ? "offline_dry_run" : "live",
      asOfDate: effectiveAsOfDate,
      decision,
      document: {
        relPath,
        format,
        byteSize,
        lineCount: lines.length,
      },
      summary: summarizeFindings(allFindings),
      citations: {
        totalCitations: verifiedCitations.length,
        operativeCount: partitionedVerified.operative.length,
        vbhnCount: partitionedVerified.consolidatedVbhn.length,
        expiredOrSupersededCount: verifiedCitations.filter((c) => c.status === "EXPIRED_SUPERSEDED")
          .length,
        operative: partitionedVerified.operative,
        consolidatedVbhn: partitionedVerified.consolidatedVbhn,
      },
      allFindings,
      disclaimer: BILINGUAL_DISCLAIMER,
    },
    secrets
  );
}

/**
 * Audits a structured payment/disbursement batch (RFC 4180 CSV or JSON) against:
 * - AML Law 14/2022/QH15 Art. 25–26 & Decision 11/2023/QĐ-TTg (400M VND LVR + split-structuring)
 * - SBV Decision 2345/QĐ-NHNN & Circular 17/2024/TT-NHNN (>10M single / >20M daily biometric gate)
 * - VAT Law 48/2024/QH15 & Decree 181/2025/NĐ-CP (5M VND cashless threshold from 2025-07-01)
 * - Counterparty business risk (`POST /v1/law/risk/lookup` or deterministic offline fixtures)
 * - Statutory citation & VBHN separation
 */
export async function auditPaymentBatch({
  filePath = null,
  input = null,
  batch = null,
  format = "auto",
  filename = "inline-payment-batch",
  workspaceRoot = process.cwd(),
  asOfDate = null,
  fallbackAsOfDate = null,
  checkCounterpartyRisk = true,
  offline = false,
  apiKey = "",
  baseUrl = DEFAULT_DOS_LAW_BASE_URL,
  allowLoopback = false,
  fetchImpl = globalThis.fetch,
  nowImpl = () => new Date(),
} = {}) {
  const explicitAsOfOverride = asOfDate ? validateIsoDate(asOfDate, "as_of_date") : null;
  const validatedFallbackAsOf = fallbackAsOfDate
    ? validateIsoDate(fallbackAsOfDate, "as_of_date")
    : null;
  const fallbackToday = validatedFallbackAsOf ?? formatVietnamIsoDate(nowImpl());

  let rawPayload = input ?? batch;
  let relPath = filename;
  let resolvedFormat = format;

  if (filePath) {
    const safe = resolveSafeWorkspacePath(workspaceRoot, filePath, { mustExist: true });
    const st = statSync(safe.absPath);
    if (!st.isFile()) {
      throw new Error(`Target path is not a regular file: "${filePath}"`);
    }
    if (st.size > MAX_DOCUMENT_BYTES) {
      throw new Error(`Payment batch exceeds maximum size of ${MAX_DOCUMENT_BYTES} bytes`);
    }
    rawPayload = readFileSync(safe.absPath, "utf8");
    relPath = safe.relPath;
    if (resolvedFormat === "auto") {
      const ext = extname(safe.absPath).toLowerCase();
      if (ext === ".csv") resolvedFormat = "csv";
      else if (ext === ".json") resolvedFormat = "json";
    }
  } else if (rawPayload === null || rawPayload === undefined) {
    throw new Error("Either filePath or input/batch must be provided to auditPaymentBatch");
  }

  const parsedBatch = parsePaymentBatch(rawPayload, {
    format: resolvedFormat,
    defaultTxDate: null,
    maxRows: MAX_BATCH_TRANSACTIONS,
  });

  const batchAsOfDate = explicitAsOfOverride
    ? explicitAsOfOverride
    : parsedBatch.as_of_date
      ? validateIsoDate(parsedBatch.as_of_date, "as_of_date")
      : fallbackToday;

  const liveRequestCap = Math.max(
    MAX_LIVE_REQUESTS_PER_AUDIT,
    parsedBatch.transactions.length * 2 + 20
  );
  const client = offline
    ? null
    : new DosLawFintechClient({
        apiKey,
        baseUrl,
        allowLoopback,
        maxRequests: liveRequestCap,
        fetchImpl,
      });

  const allFindings = [];
  const transactionResults = [];
  const riskLookups = new Map();
  const extractedCitations = [];
  const seenTxIds = new Set();

  // Normalize per-transaction dates & basic field integrity
  const normalizedTxs = parsedBatch.transactions.map((tx) => {
    const txFindings = [];
    const findingLine = tx.source_line;
    let effectiveDate = batchAsOfDate;
    if (tx.tx_date) {
      try {
        effectiveDate = validateIsoDate(tx.tx_date, "tx_date");
      } catch (err) {
        txFindings.push({
          source: "payment_rule",
          ruleId: "tx-invalid-date",
          category: "data_integrity",
          severity: "high",
          line: findingLine,
          txId: tx.tx_id,
          customerId: tx.customer_id || null,
          excerpt: `tx_date="${tx.tx_date}"`,
          title: {
            en: `Transaction ${tx.tx_id} has invalid date "${tx.tx_date}"`,
            vi: `Giao dịch ${tx.tx_id} có ngày giao dịch không hợp lệ "${tx.tx_date}"`,
          },
          riskSummary: {
            en: err?.message || "Invalid ISO date; point-in-time rules cannot be reliably applied.",
            vi: "Ngày giao dịch không đúng định dạng YYYY-MM-DD; không thể xác định chính xác ngưỡng pháp lý tại thời điểm giao dịch.",
          },
          remediation: {
            en: "Supply a valid ISO calendar date (YYYY-MM-DD) in Asia/Ho_Chi_Minh timezone.",
            vi: "Cung cấp ngày giao dịch hợp lệ theo định dạng YYYY-MM-DD (múi giờ Asia/Ho_Chi_Minh).",
          },
        });
      }
    }

    if (seenTxIds.has(tx.tx_id)) {
      txFindings.push({
        source: "payment_rule",
        ruleId: "tx-duplicate-id",
        category: "data_integrity",
        severity: "medium",
        line: findingLine,
        txId: tx.tx_id,
        customerId: tx.customer_id || null,
        excerpt: `duplicate tx_id="${tx.tx_id}" (row ${tx.row_index})`,
        title: {
          en: `Duplicate transaction ID "${tx.tx_id}" detected on row ${tx.row_index}`,
          vi: `Phát hiện mã giao dịch trùng lặp "${tx.tx_id}" tại dòng ${tx.row_index}`,
        },
        riskSummary: {
          en: "Duplicate tx_id values risk double-disbursement and ambiguous audit trails.",
          vi: "Mã giao dịch trùng lặp có nguy cơ giải ngân hai lần và làm sai lệch dấu vết kiểm toán.",
        },
        remediation: {
          en: "Assign a unique idempotency transaction ID to every payment row.",
          vi: "Cấp mã giao dịch duy nhất cho từng dòng thanh toán trước khi giải ngân.",
        },
      });
    } else {
      seenTxIds.add(tx.tx_id);
    }

    if (Array.isArray(tx.invalid_boolean_fields) && tx.invalid_boolean_fields.length > 0) {
      for (const bad of tx.invalid_boolean_fields) {
        txFindings.push({
          source: "payment_rule",
          ruleId: "tx-invalid-boolean",
          category: "data_integrity",
          severity: "high",
          line: findingLine,
          txId: tx.tx_id,
          customerId: tx.customer_id || null,
          excerpt: `${bad.field}="${bad.raw}"`,
          title: {
            en: `Transaction ${tx.tx_id} has unrecognized boolean value for "${bad.field}": "${bad.raw}"`,
            vi: `Giao dịch ${tx.tx_id} có giá trị boolean không hợp lệ cho "${bad.field}": "${bad.raw}"`,
          },
          riskSummary: {
            en: `Boolean field "${bad.field}" only accepts true/false, 1/0, yes/no, or có/không.`,
            vi: `Trường "${bad.field}" chỉ chấp nhận true/false, 1/0, yes/no hoặc có/không.`,
          },
          remediation: {
            en: `Normalize "${bad.field}" to explicit boolean true or false.`,
            vi: `Chuẩn hóa trường "${bad.field}" về true hoặc false.`,
          },
        });
      }
    }

    const normalizedCurrency = tx.currency || "VND";
    const isSupportedCurrency = normalizedCurrency === "VND";
    if (!isSupportedCurrency) {
      txFindings.push({
        source: "payment_rule",
        ruleId: "tx-unsupported-currency",
        category: "data_integrity",
        severity: "high",
        line: findingLine,
        txId: tx.tx_id,
        customerId: tx.customer_id || null,
        excerpt: `currency="${normalizedCurrency}", amount=${String(tx.amount_vnd)}`,
        title: {
          en: `Transaction ${tx.tx_id} uses non-VND currency "${normalizedCurrency}" (fail-closed HOLD)`,
          vi: `Giao dịch ${tx.tx_id} sử dụng đơn vị tiền tệ không phải VND "${normalizedCurrency}" (khóa an toàn HOLD)`,
        },
        riskSummary: {
          en: `Vietnam AML (400M VND), SBV biometric (10M/20M VND), and VAT (5M VND) statutory thresholds are denominated in VND; auditing foreign-currency amount "${normalizedCurrency}" directly as VND would silently bypass statutory gates.`,
          vi: `Các ngưỡng AML (400 triệu VND), sinh trắc học NHNN (10/20 triệu VND) và GTGT (5 triệu VND) tính theo VND; không thể đối chiếu trực tiếp số tiền "${normalizedCurrency}" như VND.`,
        },
        remediation: {
          en: "Convert foreign-currency transfers to VND using the applicable SBV / commercial bank settlement rate and supply amount_vnd with currency=VND before re-auditing.",
          vi: "Quy đổi giao dịch ngoại tệ sang VND theo tỷ giá thanh toán áp dụng và cung cấp amount_vnd cùng currency=VND trước khi kiểm tra lại.",
        },
      });
    }

    const validNumericAmount =
      typeof tx.amount_vnd === "number" &&
      Number.isFinite(tx.amount_vnd) &&
      tx.amount_vnd > 0 &&
      tx.amount_vnd <= MAX_TX_AMOUNT_VND;
    if (!validNumericAmount) {
      txFindings.push({
        source: "payment_rule",
        ruleId: "tx-invalid-amount",
        category: "data_integrity",
        severity: "high",
        line: findingLine,
        txId: tx.tx_id,
        customerId: tx.customer_id || null,
        excerpt: `amount_vnd=${String(tx.amount_vnd)}`,
        title: {
          en: `Transaction ${tx.tx_id} has missing or invalid VND amount`,
          vi: `Giao dịch ${tx.tx_id} thiếu hoặc sai định dạng số tiền VND`,
        },
        riskSummary: {
          en: "Transaction amount must be a positive finite number without ambiguous dot/comma separators.",
          vi: "Số tiền giao dịch phải là số dương hợp lệ (không dùng dấu chấm phân cách hàng nghìn mơ hồ).",
        },
        remediation: {
          en: "Provide a plain numeric VND amount (e.g., 450000000).",
          vi: "Nhập số tiền VND dạng số thuần (ví dụ: 450000000).",
        },
      });
    }
    const validAmount = validNumericAmount && isSupportedCurrency;

    if (!tx.customer_id) {
      const cddBasis = getCddStatutoryBasis(effectiveDate);
      txFindings.push({
        source: "payment_rule",
        ruleId: "tx-missing-customer-id",
        category: "aml_cdd",
        severity: "high",
        line: findingLine,
        txId: tx.tx_id,
        customerId: null,
        excerpt: `tx_id=${tx.tx_id}`,
        title: {
          en: `Transaction ${tx.tx_id} is missing customer_id (required for AML & SBV daily aggregation)`,
          vi: `Giao dịch ${tx.tx_id} thiếu customer_id (bắt buộc cho tổng hợp AML & sinh trắc học theo ngày)`,
        },
        riskSummary: {
          en: "Without customer_id, same-day AML split-structuring and SBV cumulative daily biometric controls cannot be enforced.",
          vi: "Thiếu mã khách hàng khiến hệ thống không thể kiểm soát hành vi chia nhỏ giao dịch AML và hạn mức sinh trắc học cộng dồn trong ngày.",
        },
        remediation: {
          en: `Populate customer_id on every transaction record per AML Law ${cddBasis.amlLawRef} (CDD).`,
          vi: `Bổ sung customer_id cho mọi giao dịch theo nghĩa vụ nhận biết khách hàng (Luật ${cddBasis.amlLawRef}).`,
        },
        statutoryRefs: [cddBasis.amlLawRef],
      });
    }

    if (tx.biometric_auth_contradiction) {
      txFindings.push({
        source: "payment_rule",
        ruleId: "tx-biometric-auth-contradiction",
        category: "data_integrity",
        severity: "high",
        line: findingLine,
        txId: tx.tx_id,
        customerId: tx.customer_id || null,
        excerpt: `biometric_verified=true contradicts auth_method="${tx.auth_method}"`,
        title: {
          en: `Contradictory biometric telemetry on ${tx.tx_id}: biometric_verified=true with non-biometric auth_method "${tx.auth_method}"`,
          vi: `Dữ liệu sinh trắc học mâu thuẫn ở ${tx.tx_id}: biometric_verified=true nhưng auth_method là "${tx.auth_method}"`,
        },
        riskSummary: {
          en: "Non-biometric authentication methods (OTP/PIN/none) cannot satisfy SBV biometric verification even if biometric_verified=true is asserted.",
          vi: "Phương thức không sinh trắc học (OTP/PIN/none) không thể hợp lệ cho xác thực sinh trắc học NHNN dù cờ biometric_verified=true.",
        },
        remediation: {
          en: "Record the true biometric authentication method (biometric_chip_cccd / biometric_vneid) or set biometric_verified=false.",
          vi: "Ghi nhận đúng phương thức xác thực sinh trắc học (biometric_chip_cccd / biometric_vneid) hoặc đặt biometric_verified=false.",
        },
      });
    }

    if (
      effectiveDate >= CIRCULAR_77_2025_EFFECTIVE_DATE &&
      tx.customer_type !== null &&
      tx.customer_type !== "individual" &&
      tx.customer_type !== "organization"
    ) {
      txFindings.push({
        source: "payment_rule",
        ruleId: "tx-invalid-customer-type",
        category: "data_integrity",
        severity: "medium",
        line: findingLine,
        txId: tx.tx_id,
        customerId: tx.customer_id || null,
        excerpt: `customer_type="${tx.customer_type}"`,
        title: {
          en: `Transaction ${tx.tx_id} has unrecognized customer_type "${tx.customer_type}"`,
          vi: `Giao dịch ${tx.tx_id} có giá trị customer_type không hợp lệ: "${tx.customer_type}"`,
        },
        riskSummary: {
          en: 'customer_type only accepts "individual" (or "ca_nhan") and "organization" (or "to_chuc"/"doanh_nghiep").',
          vi: 'Trường customer_type chỉ chấp nhận "individual" (hoặc "ca_nhan") và "organization" (hoặc "to_chuc"/"doanh_nghiep").',
        },
        remediation: {
          en: 'Set customer_type to "individual", "organization", or omit it (defaults to individual assumption with caveat on dates >= 2026-03-01).',
          vi: 'Chuẩn hóa customer_type thành "individual", "organization", hoặc để trống (giả định cá nhân kèm cảnh báo từ 01/03/2026).',
        },
      });
    }

    if (!KNOWN_PAYMENT_CHANNELS.has(tx.payment_channel)) {
      txFindings.push({
        source: "payment_rule",
        ruleId: "tx-unknown-payment-channel",
        category: "data_integrity",
        severity: "high",
        line: findingLine,
        txId: tx.tx_id,
        customerId: tx.customer_id || null,
        excerpt: `payment_channel="${tx.payment_channel}"`,
        title: {
          en: `Unrecognized payment_channel "${tx.payment_channel}" on ${tx.tx_id} (cannot verify cash vs electronic rules)`,
          vi: `Kênh thanh toán "${tx.payment_channel}" không nằm trong danh mục cho phép ở giao dịch ${tx.tx_id}`,
        },
        riskSummary: {
          en: `Unknown payment_channel "${tx.payment_channel}" prevents deterministic enforcement of SBV biometric and VAT cashless payment rules (fail-closed HOLD).`,
          vi: `Kênh thanh toán không xác định "${tx.payment_channel}" khiến hệ thống không thể áp dụng chính xác quy tắc sinh trắc học NHNN và ngưỡng tiền mặt GTGT (khóa an toàn HOLD).`,
        },
        remediation: {
          en: "Use a canonical payment_channel: cash, bank_transfer, e_wallet, qr_napas, international_wire, card, card_online, online_transfer, payment_gateway, direct_debit, or clearing.",
          vi: "Sử dụng kênh thanh toán chuẩn: cash, bank_transfer, e_wallet, qr_napas, international_wire, card, card_online, online_transfer, payment_gateway, direct_debit hoặc clearing.",
        },
      });
    }

    return {
      ...tx,
      effective_date: effectiveDate,
      valid_amount: validAmount,
      findings: txFindings,
      counterparty_risk: null,
      cumulative_daily_electronic_vnd: 0,
      same_day_customer_total_vnd: 0,
    };
  });

  // Group by (customer_id, effective_date) for AML split-structuring & SBV cumulative daily tracking
  const customerDayGroups = new Map();
  const cashCounterpartyDayTotals = new Map();
  const unknownVatCashDayTotals = new Map();

  // Map normalized counterparty_name -> Set of MSTs so name-only rows unify with MST-tagged rows
  const nameToMsts = new Map();
  for (const tx of normalizedTxs) {
    if (tx.counterparty_name && tx.counterparty_tax_code) {
      const normName = normalizeAsciiSlug(tx.counterparty_name);
      if (normName) {
        if (!nameToMsts.has(normName)) nameToMsts.set(normName, new Set());
        nameToMsts.get(normName).add(tx.counterparty_tax_code);
      }
    }
  }

  const getCashCounterpartyKey = (tx) => {
    if (tx.counterparty_tax_code) return `mst:${tx.counterparty_tax_code}`;
    if (tx.counterparty_name) {
      const normName = normalizeAsciiSlug(tx.counterparty_name);
      if (normName) {
        const mappedMsts = nameToMsts.get(normName);
        if (mappedMsts && mappedMsts.size === 1) {
          return `mst:${Array.from(mappedMsts)[0]}`;
        }
        return `name:${normName}`;
      }
    }
    return null;
  };

  for (const tx of normalizedTxs) {
    if (tx.counterparty_name && !tx.counterparty_tax_code) {
      const normName = normalizeAsciiSlug(tx.counterparty_name);
      const mappedMsts = normName ? nameToMsts.get(normName) : null;
      if (mappedMsts && mappedMsts.size > 1) {
        tx.findings.push({
          source: "payment_rule",
          ruleId: "counterparty-name-ambiguous-mst",
          category: "vat_cashless_proof",
          severity: "medium",
          line: tx.source_line,
          txId: tx.tx_id,
          customerId: tx.customer_id || null,
          excerpt: `counterparty_name="${tx.counterparty_name}", msts=[${Array.from(mappedMsts).join(",")}]`,
          title: {
            en: `Ambiguous counterparty_name "${tx.counterparty_name}" on ${tx.tx_id} matches multiple MSTs`,
            vi: `Tên đối tác "${tx.counterparty_name}" ở giao dịch ${tx.tx_id} trùng với nhiều mã số thuế khác nhau`,
          },
          riskSummary: {
            en: "Without counterparty_tax_code, this row cannot be unambiguously aggregated with MST-tagged vendor disbursements.",
            vi: "Thiếu mã số thuế khiến không thể cộng dồn chính xác các khoản chi cùng ngày với đúng nhà cung cấp.",
          },
          remediation: {
            en: "Populate explicit counterparty_tax_code on every transaction for this vendor.",
            vi: "Ghi rõ counterparty_tax_code cho mọi giao dịch của nhà cung cấp này.",
          },
        });
      }
    }
  }

  for (const tx of normalizedTxs) {
    if (!tx.valid_amount) continue;
    if (tx.customer_id) {
      const custKey = `${tx.customer_id}::${tx.effective_date}`;
      if (!customerDayGroups.has(custKey)) {
        customerDayGroups.set(custKey, []);
      }
      customerDayGroups.get(custKey).push(tx);
    }
    if (isCashChannel(tx.payment_channel)) {
      const cpKey = getCashCounterpartyKey(tx);
      if (isCashVatEligible(tx) && cpKey) {
        const cashKey = `${cpKey}::${tx.effective_date}`;
        cashCounterpartyDayTotals.set(
          cashKey,
          (cashCounterpartyDayTotals.get(cashKey) || 0) + tx.amount_vnd
        );
      } else if (tx.is_vat_deductible_expense === null && !tx.counterparty_tax_code && cpKey) {
        const cashKey = `${cpKey}::${tx.effective_date}`;
        unknownVatCashDayTotals.set(
          cashKey,
          (unknownVatCashDayTotals.get(cashKey) || 0) + tx.amount_vnd
        );
      }
    }
  }

  // Evaluate split-structuring clusters & cumulative daily SBV biometric thresholds
  const structuringClusters = [];

  for (const [, group] of customerDayGroups.entries()) {
    const sampleDate = group[0].effective_date;
    const customerId = group[0].customer_id;
    const amlThreshold = getAmlLargeValueThreshold(sampleDate);
    const groupTotal = group.reduce((acc, t) => acc + t.amount_vnd, 0);

    for (const tx of group) {
      tx.same_day_customer_total_vnd = groupTotal;
    }

    // AML Split-Structuring: >= 2 sub-threshold (< amlThreshold) transfers on same day whose own sum >= amlThreshold
    const amlBasis = getAmlStatutoryBasis(sampleDate);
    const subThresholdTxs = group.filter((t) => t.amount_vnd < amlThreshold);
    const subThresholdTotal = subThresholdTxs.reduce((acc, t) => acc + t.amount_vnd, 0);
    if (subThresholdTxs.length >= 2 && subThresholdTotal >= amlThreshold) {
      const allReported = subThresholdTxs.every((t) => t.str_filed === true);
      const txIds = subThresholdTxs.map((t) => t.tx_id);
      structuringClusters.push({
        customer_id: customerId,
        date: sampleDate,
        transaction_count: subThresholdTxs.length,
        tx_ids: txIds,
        aggregate_amount_vnd: subThresholdTotal,
        threshold_vnd: amlThreshold,
        all_reported: allReported,
      });

      const severity = allReported ? "medium" : "critical";
      const clusterFinding = {
        source: "aml_structuring",
        ruleId: "aml-split-structuring-detected",
        category: "aml_reporting",
        severity,
        line: subThresholdTxs[0].source_line,
        txId: txIds.join(", "),
        customerId,
        excerpt: `customer=${customerId}, date=${sampleDate}, txs=[${txIds.join(",")}], sum=${formatVnd(subThresholdTotal)}`,
        title: {
          en: `Possible AML split-structuring detected for ${customerId} on ${sampleDate}: ${subThresholdTxs.length} transfers summing ${formatVnd(subThresholdTotal)} (>= ${formatVnd(amlThreshold)})`,
          vi: `Phát hiện dấu hiệu chia nhỏ giao dịch (structuring) của ${customerId} ngày ${sampleDate}: ${subThresholdTxs.length} giao dịch tổng ${formatVnd(subThresholdTotal)} (>= ${formatVnd(amlThreshold)})`,
        },
        riskSummary: {
          en: allReported
            ? `Multiple same-day transfers below ${formatVnd(amlThreshold)} sum to ${formatVnd(subThresholdTotal)}. Although marked reported, structuring patterns require Suspicious Transaction Report (STR) review under AML Law ${amlBasis.lawRef}.`
            : `Multiple same-day transfers below ${formatVnd(amlThreshold)} aggregate to ${formatVnd(subThresholdTotal)} without large-value/STR reporting — classic structuring indicator under AML Law ${amlBasis.lawRef} and Decision ${amlBasis.decisionRef}.`,
          vi: allReported
            ? `Nhiều giao dịch trong ngày dưới ${formatVnd(amlThreshold)} cộng dồn đạt ${formatVnd(subThresholdTotal)}. Dù đã đánh dấu báo cáo, cần rà soát báo cáo giao dịch đáng ngờ (STR) theo Luật ${amlBasis.lawRef}.`
            : `Nhiều giao dịch trong ngày của cùng khách hàng có tổng giá trị ${formatVnd(subThresholdTotal)} (vượt ngưỡng ${formatVnd(amlThreshold)}) nhưng chưa báo cáo — dấu hiệu chia nhỏ né ngưỡng báo cáo theo Luật ${amlBasis.lawRef} và QĐ ${amlBasis.decisionRef}.`,
        },
        remediation: {
          en: `Hold batch settlement, perform Enhanced Due Diligence (EDD), and file LVR/STR with the SBV Anti-Money Laundering Department under AML Law ${amlBasis.lawRef}.`,
          vi: `Tạm dừng giải ngân, thực hiện nhận biết khách hàng tăng cường (EDD) và gửi báo cáo giao dịch giá trị lớn/đáng ngờ tới Cục Phòng, chống rửa tiền (NHNN) theo Luật ${amlBasis.lawRef}.`,
        },
        statutoryRefs: [amlBasis.lawRef, amlBasis.decisionRef],
      };
      allFindings.push(clusterFinding);
      for (const tx of subThresholdTxs) {
        tx.findings.push(clusterFinding);
      }
    }

    // Track running cumulative daily electronic transfer total for SBV > 20M VND biometric gate
    let runningElectronicVnd = 0;
    for (const tx of group) {
      if (!isElectronicChannel(tx.payment_channel)) continue;
      runningElectronicVnd += tx.amount_vnd;
      tx.cumulative_daily_electronic_vnd = runningElectronicVnd;

      if (
        runningElectronicVnd > SBV_BIOMETRIC_DAILY_CUMULATIVE_THRESHOLD_VND &&
        !hasBiometricAuthentication(tx) &&
        tx.amount_vnd <= SBV_BIOMETRIC_SINGLE_THRESHOLD_VND
      ) {
        const postCutover = tx.effective_date >= SBV_BIOMETRIC_EFFECTIVE_DATE;
        const bioBasis = getBiometricStatutoryBasis(tx.effective_date);
        if (bioBasis.amendedBy77 && tx.customer_type === "organization") {
          tx.findings.push(
            buildOrgCircular77ReviewFinding(tx, bioBasis, { cumulativeVnd: runningElectronicVnd })
          );
          tx._orgCircular77Reviewed = true;
          continue;
        }
        const assumption = getBiometricCustomerAssumptionNote(tx, bioBasis);
        const bioCumFinding = {
          source: "payment_rule",
          ruleId: "sbv-biometric-daily-cumulative-required",
          category: "sbv_biometric_auth",
          severity: postCutover ? "high" : "medium",
          line: tx.source_line,
          txId: tx.tx_id,
          customerId: tx.customer_id,
          excerpt: `tx=${tx.tx_id}, amount=${formatVnd(tx.amount_vnd)}, daily_cumulative=${formatVnd(runningElectronicVnd)}, auth=${tx.auth_method}`,
          title: {
            en: postCutover
              ? `SBV biometric authentication required for ${tx.tx_id}: cumulative daily transfers ${formatVnd(runningElectronicVnd)} > 20,000,000 VND`
              : `SBV biometric transition advisory for ${tx.tx_id}: cumulative daily transfers ${formatVnd(runningElectronicVnd)} > 20,000,000 VND (effective 2024-07-01)`,
            vi: postCutover
              ? `Thiếu xác thực sinh trắc học NHNN cho ${tx.tx_id}: tổng chuyển tiền trong ngày ${formatVnd(runningElectronicVnd)} > 20.000.000 VND`
              : `Cảnh báo chuyển tiếp sinh trắc học NHNN cho ${tx.tx_id}: tổng trong ngày ${formatVnd(runningElectronicVnd)} > 20.000.000 VND (áp dụng từ 01/07/2024)`,
          },
          riskSummary: {
            en: `${bioBasis.primaryLabel} require biometric verification once a customer's cumulative daily electronic transfers exceed 20,000,000 VND (auth_method="${tx.auth_method}").${assumption.en}`,
            vi: `${bioBasis.primaryLabelVi} yêu cầu xác thực sinh trắc học khi tổng giá trị giao dịch điện tử trong ngày vượt 20.000.000 đồng (hiện chỉ dùng "${tx.auth_method}").${assumption.vi}`,
          },
          remediation: {
            en: "Require chip-based CCCD or VNeID biometric verification before authorizing transactions exceeding the 20,000,000 VND daily cumulative cap.",
            vi: "Bắt buộc xác thực sinh trắc học khớp CCCD gắn chip/VNeID trước khi duyệt giao dịch vượt tổng hạn mức 20.000.000 đồng/ngày.",
          },
          statutoryRefs: bioBasis.refs,
        };
        tx.findings.push(bioCumFinding);
      }
    }
  }

  // Per-transaction checks (AML single large-value, SBV > 10M single biometric, eKYC, VAT cashless, counterparty risk, citations)
  for (const tx of normalizedTxs) {
    const findingLine = tx.source_line;
    if (tx.valid_amount) {
      // 1. AML single large-value transaction (>= 400M from 2023-12-01; >= 300M before 2023-12-01)
      const amlThreshold = getAmlLargeValueThreshold(tx.effective_date);
      const txAmlBasis = getAmlStatutoryBasis(tx.effective_date);
      if (tx.amount_vnd >= amlThreshold && !tx.str_filed) {
        tx.findings.push({
          source: "payment_rule",
          ruleId: "aml-large-value-reporting-required",
          category: "aml_reporting",
          severity: "critical",
          line: findingLine,
          txId: tx.tx_id,
          customerId: tx.customer_id || null,
          excerpt: `tx=${tx.tx_id}, amount=${formatVnd(tx.amount_vnd)}, str_filed=false`,
          title: {
            en: `Mandatory AML large-value report missing for ${tx.tx_id} (${formatVnd(tx.amount_vnd)} >= ${formatVnd(amlThreshold)})`,
            vi: `Thiếu báo cáo giao dịch giá trị lớn (AML) cho ${tx.tx_id} (${formatVnd(tx.amount_vnd)} >= ${formatVnd(amlThreshold)})`,
          },
          riskSummary: {
            en: `AML Law ${txAmlBasis.lawRef} and Decision ${txAmlBasis.decisionRef} mandate reporting every transaction >= ${formatVnd(amlThreshold)} to the SBV Anti-Money Laundering Department.`,
            vi: `Luật Phòng, chống rửa tiền ${txAmlBasis.lawRef} và Quyết định ${txAmlBasis.decisionRef} bắt buộc báo cáo giao dịch từ ${formatVnd(amlThreshold)} trở lên tới Cục Phòng, chống rửa tiền (NHNN).`,
          },
          remediation: {
            en: "Generate and submit the electronic Large-Value Transaction Report (LVR) to SBV AML Department and mark str_filed=true after filing.",
            vi: "Lập và gửi Báo cáo giao dịch có giá trị lớn bản điện tử tới Cục Phòng, chống rửa tiền (NHNN) và cập nhật str_filed=true sau khi nộp.",
          },
          statutoryRefs: [txAmlBasis.lawRef, txAmlBasis.decisionRef],
        });
      }

      // 2. SBV strong biometric gate for single electronic transfer > 10,000,000 VND
      if (
        isElectronicChannel(tx.payment_channel) &&
        tx.amount_vnd > SBV_BIOMETRIC_SINGLE_THRESHOLD_VND &&
        !hasBiometricAuthentication(tx)
      ) {
        const postCutover = tx.effective_date >= SBV_BIOMETRIC_EFFECTIVE_DATE;
        const bioBasis = getBiometricStatutoryBasis(tx.effective_date);
        if (bioBasis.amendedBy77 && tx.customer_type === "organization") {
          if (!tx._orgCircular77Reviewed) {
            tx.findings.push(buildOrgCircular77ReviewFinding(tx, bioBasis));
            tx._orgCircular77Reviewed = true;
          }
        } else {
          const assumption = getBiometricCustomerAssumptionNote(tx, bioBasis);
          tx.findings.push({
            source: "payment_rule",
            ruleId: "sbv-biometric-single-tx-required",
            category: "sbv_biometric_auth",
            severity: postCutover ? "high" : "medium",
            line: findingLine,
            txId: tx.tx_id,
            customerId: tx.customer_id || null,
            excerpt: `tx=${tx.tx_id}, amount=${formatVnd(tx.amount_vnd)}, channel=${tx.payment_channel}, auth=${tx.auth_method}`,
            title: {
              en: postCutover
                ? `SBV biometric authentication missing on ${tx.tx_id} (${formatVnd(tx.amount_vnd)} > 10,000,000 VND)`
                : `SBV biometric transition advisory on ${tx.tx_id} (${formatVnd(tx.amount_vnd)} > 10,000,000 VND, effective 2024-07-01)`,
              vi: postCutover
                ? `Thiếu xác thực sinh trắc học NHNN cho giao dịch ${tx.tx_id} (${formatVnd(tx.amount_vnd)} > 10.000.000 VND)`
                : `Cảnh báo chuyển tiếp sinh trắc học NHNN cho ${tx.tx_id} (${formatVnd(tx.amount_vnd)} > 10.000.000 VND, hiệu lực từ 01/07/2024)`,
            },
            riskSummary: {
              en: `${bioBasis.primaryLabel} require biometric authentication matched against chip-based CCCD/VNeID for any single electronic transfer > 10,000,000 VND (current auth_method="${tx.auth_method}", biometric_verified=${tx.biometric_verified}).${assumption.en}`,
              vi: `${bioBasis.primaryLabelVi} yêu cầu xác thực sinh trắc học khớp dữ liệu CCCD gắn chip/VNeID cho mỗi giao dịch chuyển tiền điện tử > 10.000.000 đồng (hiện tại auth_method="${tx.auth_method}", biometric_verified=${tx.biometric_verified}).${assumption.vi}`,
            },
            remediation: {
              en: "Reject OTP-only or unverified execution and step up the transaction to chip CCCD / VNeID L2 biometric authentication.",
              vi: "Từ chối thực thi nếu chỉ xác thực OTP hoặc sinh trắc học chưa khớp và yêu cầu xác thực sinh trắc học CCCD gắn chip / VNeID mức 2.",
            },
            statutoryRefs: [...bioBasis.refs, "52/2024/NĐ-CP"],
          });
        }
      }

      // 3. VAT Cashless Payment Threshold (Law 48/2024/QH15: 5M VND from 2025-07-01 vs 20M VND before)
      if (isCashChannel(tx.payment_channel)) {
        const vatThreshold = getVatCashlessThreshold(tx.effective_date);
        const cashEligibleCheck = isCashVatEligible(tx);
        const cpKey = getCashCounterpartyKey(tx);
        const sameDayCashTotal = cpKey
          ? cashCounterpartyDayTotals.get(`${cpKey}::${tx.effective_date}`) || tx.amount_vnd
          : tx.amount_vnd;

        const sameDayCombinedUnknownCashTotal = cpKey
          ? (cashCounterpartyDayTotals.get(`${cpKey}::${tx.effective_date}`) || 0) +
            (unknownVatCashDayTotals.get(`${cpKey}::${tx.effective_date}`) || 0)
          : tx.amount_vnd;

        if (
          !cashEligibleCheck &&
          tx.is_vat_deductible_expense === null &&
          !tx.counterparty_tax_code &&
          (tx.amount_vnd >= vatThreshold || sameDayCombinedUnknownCashTotal >= vatThreshold)
        ) {
          tx.findings.push({
            source: "payment_rule",
            ruleId: "vat-deductibility-unknown",
            category: "vat_cashless_proof",
            severity: "medium",
            line: findingLine,
            txId: tx.tx_id,
            customerId: tx.customer_id || null,
            excerpt: `tx=${tx.tx_id}, channel=cash, amount=${formatVnd(tx.amount_vnd)}, is_vat_deductible_expense=null, mst=null`,
            title: {
              en: `Cash payment ${tx.tx_id} (${formatVnd(tx.amount_vnd)}) reaches ${formatVnd(vatThreshold)} VAT cashless threshold with unknown VAT deductibility`,
              vi: `Khoản chi tiền mặt ${tx.tx_id} (${formatVnd(tx.amount_vnd)}) chạm ngưỡng ${formatVnd(vatThreshold)} nhưng chưa khai báo trạng thái khấu trừ GTGT`,
            },
            riskSummary: {
              en: `Without is_vat_deductible_expense or counterparty_tax_code, this cash payment >= ${formatVnd(vatThreshold)} cannot be cleared for VAT/CIT non-cash proof compliance.`,
              vi: `Thiếu cờ is_vat_deductible_expense và mã số thuế đối tác khiến không thể xác định khoản chi tiền mặt >= ${formatVnd(vatThreshold)} có thuộc diện bắt buộc chứng từ không dùng tiền mặt hay không.`,
            },
            remediation: {
              en: "Set explicit is_vat_deductible_expense=true/false (and counterparty_tax_code for B2B vendors).",
              vi: "Khai báo rõ is_vat_deductible_expense=true/false (và counterparty_tax_code nếu là nhà cung cấp doanh nghiệp).",
            },
            statutoryRefs: tx.effective_date >= VAT_LAW_48_2024_EFFECTIVE_DATE ? ["48/2024/QH15", "181/2025/NĐ-CP"] : [],
          });
        }

        if (cashEligibleCheck && !cpKey && tx.amount_vnd < vatThreshold) {
          tx.findings.push({
            source: "payment_rule",
            ruleId: "vat-cash-counterparty-missing",
            category: "vat_cashless_proof",
            severity: "medium",
            line: findingLine,
            txId: tx.tx_id,
            customerId: tx.customer_id || null,
            excerpt: `tx=${tx.tx_id}, channel=cash, amount=${formatVnd(tx.amount_vnd)}, counterparty=missing`,
            title: {
              en: `VAT-deductible cash payment ${tx.tx_id} lacks counterparty MST/name for same-day aggregation`,
              vi: `Khoản chi tiền mặt có hóa đơn GTGT ${tx.tx_id} thiếu MST/tên đối tác để cộng dồn trong ngày`,
            },
            riskSummary: {
              en: `Same-day cash purchases from the same vendor summing >= ${formatVnd(vatThreshold)} require cashless proof; omitting counterparty identity prevents aggregation checks.`,
              vi: `Nhiều lần mua hàng trả tiền mặt cùng nhà cung cấp trong ngày cộng dồn >= ${formatVnd(vatThreshold)} bắt buộc có chứng từ không dùng tiền mặt; thiếu MST/tên đối tác không thể kiểm tra cộng dồn.`,
            },
            remediation: {
              en: "Populate counterparty_tax_code (or counterparty_name) on VAT-deductible cash disbursements.",
              vi: "Bổ sung counterparty_tax_code (hoặc counterparty_name) cho các khoản chi tiền mặt có hóa đơn GTGT.",
            },
            statutoryRefs: tx.effective_date >= VAT_LAW_48_2024_EFFECTIVE_DATE ? ["48/2024/QH15", "181/2025/NĐ-CP"] : [],
          });
        }

        if (cashEligibleCheck && (tx.amount_vnd >= vatThreshold || sameDayCashTotal >= vatThreshold)) {
          const postVatLaw = tx.effective_date >= VAT_LAW_48_2024_EFFECTIVE_DATE;
          const cashlessDecreeRef =
            tx.effective_date >= DECREE_52_2024_EFFECTIVE_DATE ? "52/2024/NĐ-CP" : "101/2012/NĐ-CP";
          tx.findings.push({
            source: "payment_rule",
            ruleId: "vat-cashless-threshold-breach",
            category: "vat_cashless_proof",
            severity: "high",
            line: findingLine,
            txId: tx.tx_id,
            customerId: tx.customer_id || null,
            excerpt: `tx=${tx.tx_id}, channel=${tx.payment_channel}, amount=${formatVnd(tx.amount_vnd)}, same_day_cash=${formatVnd(sameDayCashTotal)}, threshold=${formatVnd(vatThreshold)}`,
            title: {
              en: `Cash payment ${tx.tx_id} (${formatVnd(tx.amount_vnd)}) breaches ${formatVnd(vatThreshold)} VAT cashless proof threshold`,
              vi: `Thanh toán tiền mặt ${tx.tx_id} (${formatVnd(tx.amount_vnd)}) vi phạm ngưỡng chứng từ không dùng tiền mặt ${formatVnd(vatThreshold)}`,
            },
            riskSummary: {
              en: postVatLaw
                ? "Under VAT Law 48/2024/QH15 & Decree 181/2025/NĐ-CP (effective 2025-07-01), cash payments >= 5,000,000 VND (single or same-day same-vendor aggregate) disqualify input VAT credit and deductible expense proof."
                : "Before 2025-07-01, cash payments >= 20,000,000 VND disqualify input VAT credit without non-cash payment documentation.",
              vi: postVatLaw
                ? "Theo Luật Thuế GTGT 48/2024/QH15 và Nghị định 181/2025/NĐ-CP (hiệu lực từ 01/07/2025), thanh toán tiền mặt từ 5.000.000 đồng trở lên (một lần hoặc cộng dồn cùng nhà cung cấp trong ngày) không đủ điều kiện khấu trừ thuế GTGT đầu vào."
                : "Trước 01/07/2025, thanh toán tiền mặt từ 20.000.000 đồng trở lên không đủ điều kiện khấu trừ thuế GTGT đầu vào.",
            },
            remediation: {
              en: `Re-route disbursement via corporate bank transfer or licensed cashless payment intermediary under Decree ${cashlessDecreeRef}.`,
              vi: `Chuyển sang thanh toán chuyển khoản ngân hàng hoặc qua tổ chức trung gian thanh toán được cấp phép theo Nghị định ${cashlessDecreeRef}.`,
            },
            statutoryRefs: postVatLaw
              ? ["48/2024/QH15", "181/2025/NĐ-CP", cashlessDecreeRef]
              : [cashlessDecreeRef],
          });
        }
      }
    }

    // 4. eKYC / Customer Due Diligence check (strict allowlist — fail-closed, date-aware statutory basis)
    if (!VERIFIED_EKYC_STATUSES.has(tx.ekyc_status)) {
      const cddBasis = getCddStatutoryBasis(tx.effective_date);
      if (tx.ekyc_status === "unknown") {
        tx.findings.push({
          source: "payment_rule",
          ruleId: "ekyc-status-missing",
          category: "aml_cdd",
          severity: "medium",
          line: findingLine,
          txId: tx.tx_id,
          customerId: tx.customer_id || null,
          excerpt: `tx=${tx.tx_id}, ekyc_status=unknown`,
          title: {
            en: `Transaction ${tx.tx_id} is missing ekyc_status verification evidence`,
            vi: `Giao dịch ${tx.tx_id} thiếu thông tin trạng thái xác thực eKYC`,
          },
          riskSummary: {
            en: `Omitting ekyc_status prevents automated CDD confirmation under ${cddBasis.labelEn}.`,
            vi: `Thiếu trường ekyc_status khiến hệ thống không thể xác nhận hoàn tất nhận biết khách hàng theo ${cddBasis.labelVi}.`,
          },
          remediation: {
            en: 'Supply explicit ekyc_status="verified" (or chip_cccd_verified / vneid_l2_verified) after identity confirmation.',
            vi: 'Bổ sung trạng thái ekyc_status="verified" sau khi đã hoàn tất xác minh danh tính khách hàng.',
          },
          statutoryRefs: cddBasis.refs,
        });
      } else if (tx.ekyc_status === "pending") {
        tx.findings.push({
          source: "payment_rule",
          ruleId: "ekyc-pending-review",
          category: "aml_cdd",
          severity: "medium",
          line: findingLine,
          txId: tx.tx_id,
          customerId: tx.customer_id || null,
          excerpt: `tx=${tx.tx_id}, ekyc_status=pending`,
          title: {
            en: `Transaction ${tx.tx_id} has pending eKYC verification`,
            vi: `Giao dịch ${tx.tx_id} đang chờ hoàn tất xác minh eKYC`,
          },
          riskSummary: {
            en: "Customer eKYC review is pending; confirm completion before releasing electronic settlement.",
            vi: "Hồ sơ eKYC khách hàng đang chờ duyệt; cần xác nhận hoàn tất trước khi giải ngân.",
          },
          remediation: {
            en: `Finalize customer identity verification per ${cddBasis.labelEn} before settlement.`,
            vi: `Hoàn tất thẩm định nhận biết khách hàng theo ${cddBasis.labelVi} trước khi thanh toán.`,
          },
          statutoryRefs: cddBasis.refs,
        });
      } else {
        tx.findings.push({
          source: "payment_rule",
          ruleId: "ekyc-unverified-payment",
          category: "aml_cdd",
          severity: "high",
          line: findingLine,
          txId: tx.tx_id,
          customerId: tx.customer_id || null,
          excerpt: `tx=${tx.tx_id}, ekyc_status=${tx.ekyc_status}`,
          title: {
            en: `Transaction ${tx.tx_id} blocked: customer eKYC/biometric status is "${tx.ekyc_status}" (not verified)`,
            vi: `Chặn giao dịch ${tx.tx_id}: trạng thái eKYC/xác thực khách hàng là "${tx.ekyc_status}" (chưa được xác thực)`,
          },
          riskSummary: {
            en: `${cddBasis.labelEn} prohibit electronic payment execution for accounts with unverified, expired, suspended, or unrecognized identity status.`,
            vi: `${cddBasis.labelVi} không cho phép thực hiện giao dịch điện tử khi giấy tờ tùy thân/eKYC chưa xác thực, hết hiệu lực hoặc không hợp lệ.`,
          },
          remediation: {
            en: "Complete customer identity / eKYC verification before releasing funds.",
            vi: "Hoàn tất xác thực danh tính / eKYC trước khi cho phép giao dịch.",
          },
          statutoryRefs: cddBasis.refs,
        });
      }
    }

    // 5. Counterparty tax code & business risk screening (POST /v1/law/risk/lookup or offline fixture)
    if (!checkCounterpartyRisk && tx.counterparty_tax_code) {
      tx.findings.push({
        source: "counterparty_risk",
        ruleId: "counterparty-risk-skipped",
        category: "counterparty_screening",
        severity: "low",
        line: findingLine,
        txId: tx.tx_id,
        customerId: tx.customer_id || null,
        excerpt: `mst=${tx.counterparty_tax_code}, risk_lookup=skipped`,
        title: {
          en: `Counterparty risk screening skipped for MST ${tx.counterparty_tax_code} on ${tx.tx_id}`,
          vi: `Đã bỏ qua tra cứu rủi ro đối tác cho MST ${tx.counterparty_tax_code} ở giao dịch ${tx.tx_id}`,
        },
        riskSummary: {
          en: "checkCounterpartyRisk=false (--skip-risk-lookup) bypassed taxpayer & adverse tax bulletin verification.",
          vi: "Tùy chọn --skip-risk-lookup đã bỏ qua bước kiểm tra tình trạng thuế và thông báo rủi ro của đối tác.",
        },
        remediation: {
          en: "Re-run without --skip-risk-lookup before final settlement approval.",
          vi: "Chạy lại không bật --skip-risk-lookup trước khi phê duyệt giải ngân cuối cùng.",
        },
      });
    } else if (checkCounterpartyRisk && tx.counterparty_tax_code) {
      if (!isValidTaxCode(tx.counterparty_tax_code)) {
        tx.findings.push({
          source: "counterparty_risk",
          ruleId: "counterparty-tax-code-invalid",
          category: "counterparty_screening",
          severity: "high",
          line: findingLine,
          txId: tx.tx_id,
          customerId: tx.customer_id || null,
          excerpt: `counterparty_tax_code="${tx.counterparty_tax_code}"`,
          title: {
            en: `Invalid counterparty Vietnamese tax code on ${tx.tx_id}: "${tx.counterparty_tax_code}"`,
            vi: `Mã số thuế đối tác không hợp lệ ở giao dịch ${tx.tx_id}: "${tx.counterparty_tax_code}"`,
          },
          riskSummary: {
            en: "Counterparty tax_code must match a 10-digit enterprise MST, 10-3 branch MST, or 12-digit CCCD HKD.",
            vi: "Mã số thuế phải là 10 chữ số (doanh nghiệp), 10-3 (chi nhánh) hoặc 12 chữ số CCCD (hộ kinh doanh).",
          },
          remediation: {
            en: "Correct counterparty_tax_code before running business risk screening.",
            vi: "Kiểm tra và chỉnh sửa lại mã số thuế đối tác trước khi đối soát rủi ro.",
          },
        });
      } else {
        let riskResult = riskLookups.get(tx.counterparty_tax_code);
        if (!riskResult) {
          if (offline) {
            riskResult = lookupCounterpartyRiskOffline(tx.counterparty_tax_code);
          } else {
            try {
              riskResult = await client.lookupCounterpartyRisk(tx.counterparty_tax_code);
            } catch (err) {
              const safeErr = redactSecrets(err?.message || String(err), client.getSecretsToRedact());
              riskResult = {
                mode: "live",
                tax_code: tx.counterparty_tax_code,
                overall_status: "upstream_error",
                error: safeErr,
                confirmed_signals: [],
                official_deep_links: {},
                coverage_disclaimers: [],
              };
            }
          }
          riskLookups.set(tx.counterparty_tax_code, riskResult);
        }

        tx.counterparty_risk = riskResult;
        const status = riskResult.overall_status;
        if (status === "adverse_bulletin_recorded" || status === "tax_status_abnormal") {
          tx.findings.push({
            source: "counterparty_risk",
            ruleId: "counterparty-tax-risk-adverse",
            category: "counterparty_screening",
            severity: "critical",
            line: findingLine,
            txId: tx.tx_id,
            customerId: tx.customer_id || null,
            excerpt: `mst=${tx.counterparty_tax_code}, overall_status=${status}`,
            title: {
              en: `Adverse counterparty tax/business risk detected for MST ${tx.counterparty_tax_code} (${status})`,
              vi: `Phát hiện cảnh báo rủi ro thuế/doanh nghiệp đối với MST ${tx.counterparty_tax_code} (${status})`,
            },
            riskSummary: {
              en: `Counterparty MST ${tx.counterparty_tax_code} returned overall_status="${status}" with ${riskResult.confirmed_signals.length} active signal(s). Disbursing funds carries invoice/tax/AML risk.`,
              vi: `MST đối tác ${tx.counterparty_tax_code} có trạng thái "${status}" (${riskResult.confirmed_signals.length} thông báo rủi ro). Giải ngân có rủi ro hóa đơn bất hợp pháp, thuế và AML.`,
            },
            remediation: {
              en: "Place payment on HOLD and verify taxpayer status on https://tracuunnt.gdt.gov.vn/ and https://hoadondientu.gdt.gov.vn/ before release.",
              vi: "Tạm dừng giải ngân (HOLD) và kiểm tra trực tiếp trạng thái MST trên https://tracuunnt.gdt.gov.vn/ và https://hoadondientu.gdt.gov.vn/.",
            },
          });
        } else if (status === "not_found") {
          tx.findings.push({
            source: "counterparty_risk",
            ruleId: "counterparty-tax-risk-not-found",
            category: "counterparty_screening",
            severity: "high",
            line: findingLine,
            txId: tx.tx_id,
            customerId: tx.customer_id || null,
            excerpt: `mst=${tx.counterparty_tax_code}, overall_status=not_found`,
            title: {
              en: `Counterparty MST ${tx.counterparty_tax_code} not found in taxpayer registry`,
              vi: `Không tìm thấy MST đối tác ${tx.counterparty_tax_code} trong cơ sở dữ liệu thuế`,
            },
            riskSummary: {
              en: `MST ${tx.counterparty_tax_code} could not be located; verify beneficiary legal existence before disbursement.`,
              vi: `Không tìm thấy thông tin MST ${tx.counterparty_tax_code}; cần xác minh tư cách pháp nhân trước khi chuyển tiền.`,
            },
            remediation: {
              en: "Verify counterparty MST on https://tracuunnt.gdt.gov.vn/ before releasing funds.",
              vi: "Xác minh mã số thuế đối tác tại https://tracuunnt.gdt.gov.vn/ trước khi thanh toán.",
            },
          });
        } else if (status === "upstream_error") {
          tx.findings.push({
            source: "counterparty_risk",
            ruleId: "counterparty-risk-upstream-error",
            category: "counterparty_screening",
            severity: "critical",
            line: findingLine,
            txId: tx.tx_id,
            customerId: tx.customer_id || null,
            excerpt: `mst=${tx.counterparty_tax_code}, error=${riskResult.error}`,
            title: {
              en: `Fail-closed: live counterparty risk lookup failed for MST ${tx.counterparty_tax_code}`,
              vi: `Khóa an toàn (fail-closed): lỗi tra cứu rủi ro đối tác trực tuyến cho MST ${tx.counterparty_tax_code}`,
            },
            riskSummary: {
              en: `POST /v1/law/risk/lookup failed (${riskResult.error}). Fail-closed gate forces HOLD.`,
              vi: `Không thể gọi POST /v1/law/risk/lookup (${riskResult.error}). Hệ thống khóa an toàn HOLD.`,
            },
            remediation: {
              en: "Restore connectivity/credentials for https://api.dos.ai/v1/law and re-run counterparty screening.",
              vi: "Kiểm tra kết nối và DOS_API_KEY cho https://api.dos.ai/v1/law rồi chạy lại.",
            },
          });
        } else if (status === "status_unverified") {
          tx.findings.push({
            source: "counterparty_risk",
            ruleId: "counterparty-tax-risk-unverified",
            category: "counterparty_screening",
            severity: "low",
            line: findingLine,
            txId: tx.tx_id,
            customerId: tx.customer_id || null,
            excerpt: `mst=${tx.counterparty_tax_code}, overall_status=status_unverified`,
            title: {
              en: `Counterparty MST ${tx.counterparty_tax_code} requires live business risk verification`,
              vi: `MST đối tác ${tx.counterparty_tax_code} cần xác minh rủi ro trực tuyến`,
            },
            riskSummary: {
              en: "Counterparty tax status could not be confirmed offline or upstream returned status_unverified.",
              vi: "Chưa xác nhận được trạng thái thuế của đối tác ở chế độ ngoại tuyến hoặc dữ liệu chưa xác minh.",
            },
            remediation: {
              en: "Run live screening via POST /v1/law/risk/lookup with DOS_API_KEY or check https://tracuunnt.gdt.gov.vn/.",
              vi: "Chạy tra cứu trực tuyến qua POST /v1/law/risk/lookup với DOS_API_KEY hoặc kiểm tra https://tracuunnt.gdt.gov.vn/.",
            },
          });
        }
      }
    }

    // 6. Collect citations from transaction rows
    if (tx.cited_doc_number) {
      const txCits = extractLegalCitations([tx.cited_doc_number]).all;
      if (txCits.length === 0) {
        tx.findings.push({
          source: "citation",
          ruleId: "citation-unparseable",
          category: "citation_verification",
          severity: "medium",
          line: findingLine,
          txId: tx.tx_id,
          customerId: tx.customer_id || null,
          excerpt: `cited_doc_number="${tx.cited_doc_number}"`,
          title: {
            en: `Unparseable statutory citation on ${tx.tx_id}: "${tx.cited_doc_number}"`,
            vi: `Không thể phân tích số hiệu văn bản trích dẫn ở ${tx.tx_id}: "${tx.cited_doc_number}"`,
          },
          riskSummary: {
            en: "cited_doc_number did not match a valid Vietnamese statutory number (e.g. 52/2024/NĐ-CP) or Canonical ELI/AKN URI.",
            vi: "Trường cited_doc_number không khớp định dạng số hiệu văn bản pháp luật Việt Nam (VD: 52/2024/NĐ-CP) hoặc Canonical URI.",
          },
          remediation: {
            en: "Provide a complete official statutory number or canonical URI so point-in-time validity can be verified.",
            vi: "Nhập đầy đủ số hiệu văn bản quy phạm pháp luật hoặc Canonical URI để kiểm tra hiệu lực.",
          },
        });
      } else {
        for (const cit of txCits) {
          extractedCitations.push({
            ...cit,
            line: findingLine,
            rowIndex: tx.row_index,
            txId: tx.tx_id,
            customerId: tx.customer_id || null,
            asOfDate: tx.effective_date,
            batchDedupe: true,
          });
        }
      }
    }

    // Push per-tx findings (excluding cluster findings already added to allFindings)
    for (const f of tx.findings) {
      if (f.source !== "aml_structuring") {
        allFindings.push(f);
      }
    }
  }

  // Verify transaction-level citations (sharing a failure cache so outages don't multiply timeouts)
  const verifiedCitations = [];
  const citationFailureCache = new Map();
  for (const cit of extractedCitations) {
    const res = offline
      ? verifyCitationOffline(cit, cit.asOfDate)
      : (
          await verifyExtractedCitations([cit], cit.asOfDate, {
            offline: false,
            client,
            failureCache: citationFailureCache,
          })
        )[0];
    verifiedCitations.push(stripInternalCitationFields(res));
    if (res.finding) {
      allFindings.push(res.finding);
      const targetTx = normalizedTxs.find((t) => t.row_index === cit.rowIndex);
      if (targetTx) {
        targetTx.findings.push(res.finding);
      }
    }
  }

  const partitionedCitations = partitionOperativeAndVbhn(verifiedCitations);

  // Finalize per-transaction decisions
  const decisionCounts = { allow: 0, warn: 0, hold: 0 };
  for (const tx of normalizedTxs) {
    const txDecision = deriveDecision(tx.findings);
    if (txDecision === "HOLD") decisionCounts.hold += 1;
    else if (txDecision === "WARN") decisionCounts.warn += 1;
    else decisionCounts.allow += 1;

    transactionResults.push({
      row_index: tx.row_index,
      tx_id: tx.tx_id,
      customer_id: tx.customer_id,
      customer_type: tx.customer_type,
      counterparty_tax_code: tx.counterparty_tax_code,
      tx_date: tx.effective_date,
      amount_vnd: tx.valid_amount ? tx.amount_vnd : null,
      currency: tx.currency || "VND",
      payment_channel: tx.payment_channel,
      auth_method: tx.auth_method,
      biometric_verified: hasBiometricAuthentication(tx),
      ekyc_status: tx.ekyc_status,
      str_filed: tx.str_filed,
      cumulative_daily_electronic_vnd: tx.cumulative_daily_electronic_vnd,
      same_day_customer_total_vnd: tx.same_day_customer_total_vnd,
      counterparty_risk_status: tx.counterparty_risk?.overall_status || null,
      decision: txDecision,
      findings: tx.findings,
    });
  }

  const overallDecision = deriveDecision(allFindings);
  const secrets = client ? client.getSecretsToRedact() : [];

  return redactObjectDeep(
    {
      kind: "fintech_payment_batch",
      tool: TOOL_NAME,
      version: PACKAGE_VERSION,
      mode: offline ? "offline_dry_run" : "live",
      asOfDate: batchAsOfDate,
      decision: overallDecision,
      batch: {
        batchId: parsedBatch.batch_id || "PAYMENT-BATCH",
        relPath,
        sourceFormat: parsedBatch.source_format,
        transactionCount: transactionResults.length,
        totalVolumeVnd: transactionResults.reduce((acc, t) => acc + (t.amount_vnd || 0), 0),
        decisionCounts,
      },
      thresholds: {
        amlLargeValueVnd: getAmlLargeValueThreshold(batchAsOfDate),
        sbvBiometricSingleVnd: SBV_BIOMETRIC_SINGLE_THRESHOLD_VND,
        sbvBiometricDailyCumulativeVnd: SBV_BIOMETRIC_DAILY_CUMULATIVE_THRESHOLD_VND,
        ...(batchAsOfDate >= CIRCULAR_77_2025_EFFECTIVE_DATE
          ? {
              sbvBiometricAmendment: "77/2025/TT-NHNN",
              sbvBiometricAssumedCustomerType: "individual",
            }
          : {}),
        vatCashlessVnd: getVatCashlessThreshold(batchAsOfDate),
      },
      summary: summarizeFindings(allFindings),
      counterpartyRiskChecked: Boolean(checkCounterpartyRisk),
      structuringClusters,
      counterpartyRisks: Array.from(riskLookups.values()),
      citations: {
        totalCitations: verifiedCitations.length,
        operativeCount: partitionedCitations.operative.length,
        vbhnCount: partitionedCitations.consolidatedVbhn.length,
        expiredOrSupersededCount: verifiedCitations.filter((c) => c.status === "EXPIRED_SUPERSEDED")
          .length,
        operative: partitionedCitations.operative,
        consolidatedVbhn: partitionedCitations.consolidatedVbhn,
      },
      transactions: transactionResults,
      allFindings,
      disclaimer: BILINGUAL_DISCLAIMER,
    },
    secrets
  );
}

/**
 * Unified auto-dispatch target auditor: `.md`/`.txt` -> `auditComplianceDocument`,
 * `.csv`/`.json` -> `auditPaymentBatch`.
 */
export async function auditFintechTarget(options = {}) {
  const { filePath, workspaceRoot = process.cwd() } = options;
  if (!filePath) {
    throw new Error("filePath is required for auditFintechTarget");
  }
  assertSafeWorkspaceRoot(workspaceRoot);
  const ext = extname(filePath).toLowerCase();
  if (ext === ".md" || ext === ".txt") {
    return auditComplianceDocument(options);
  }
  if (ext === ".csv" || ext === ".json") {
    return auditPaymentBatch({
      ...options,
      format: ext === ".csv" ? "csv" : "json",
    });
  }
  throw new Error(
    `Unsupported target file extension "${ext || "(none)"}" (expected .csv, .json, .md, or .txt)`
  );
}
