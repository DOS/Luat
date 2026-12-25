/**
 * Zero-dependency E-Invoice & MST Compliance Gate Engine (`VnAccountingComplianceBridge`)
 * bridging MISA AMIS Accounting/meInvoice, Fast Accounting, and Base.vn Workflow
 * to DOS Legal Core canonical REST APIs (`https://api.dos.ai/v1/law`):
 *
 *   - POST /v1/law/risk/invoice-check
 *   - POST /v1/law/risk/lookup
 *   - POST /v1/law/citations/verify
 *   - GET  /v1/law/procedures
 *   - GET  /v1/law/procedures/{codeOrSlug}
 *
 * Enforces:
 * - Fail-closed pre-posting gates (`HOLD` / `WARN` / `ALLOW`)
 * - Unconditional Law `48/2024/QH15` `5,000,000 VND` cashless payment threshold (`2025-07-01`)
 * - Vietnam e-invoice Decree timeline (`123/2020/NĐ-CP` -> `70/2025/NĐ-CP` -> `254/2026/NĐ-CP`)
 * - `#545` Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` (`2025-07-01`) & canonical DVCQG TTHC codes
 *   (`1.001193`, `1.004602`, `2.002043`)
 * - VBHN (Văn bản hợp nhất) non-operative reference warnings
 *
 * @license Apache-2.0
 */

import {
  normalizeBaseVnPayload,
  normalizeFastAccountingPayload,
  normalizeMisaAmisPayload,
  renderBaseVnResponse,
  renderFastAccountingResponse,
  renderMisaAmisResponse,
} from "./adapters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  CANONICAL_DVCQG_ORIGIN,
  DECREE_168_2025_EFFECTIVE_DATE,
  DECREE_254_2026_EFFECTIVE_DATE,
  DECREE_70_2025_EFFECTIVE_DATE,
  DEFAULT_API_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_REPLAY_TOLERANCE_SECONDS,
  DEFAULT_TIMEOUT_MS,
  DeliveryReplayCache,
  LAW_48_2024_CASHLESS_THRESHOLD_VND,
  LAW_48_2024_EFFECTIVE_DATE,
  MODERN_EINVOICE_START_DATE,
  PRE_2025_CASHLESS_THRESHOLD_VND,
  PROCEDURE_DRIFT_SEVERITIES,
  PROCEDURE_DRIFT_SEVERITY_LABELS,
  fetchJsonStrict,
  formatVietnamIsoDate,
  normalizeIsoDate,
  normalizeTaxCode,
  redactSecrets,
  sanitizeDvcqgSourceUrl,
  sanitizeOfficialLegalUrl,
  validateApiBaseUrl,
  validateProcedureCodeOrSlug,
  verifyDosLegalWatchWebhook,
} from "./security.mjs";

export * from "./security.mjs";
export * from "./adapters.mjs";

const DECISION_RANK = Object.freeze({
  ALLOW: 0,
  WARN: 1,
  HOLD: 2,
});

const PROCEDURE_DRIFT_SEVERITY_SET = new Set(PROCEDURE_DRIFT_SEVERITIES);
const VBHN_DOC_TYPES = new Set(["vbhn", "van_ban_hop_nhat", "consolidated"]);
const VBHN_NUMBER_RE = /\bVBHN\b/i;
const NON_ADVERSE_NOTICE_TYPES = new Set(["tax_invoice_suspension_lifted"]);

function raiseDecision(current, next) {
  return DECISION_RANK[next] > DECISION_RANK[current] ? next : current;
}

// ---------------------------------------------------------------------------
// Vietnam Statutory E-Invoice & Enterprise Registration Timeline
// ---------------------------------------------------------------------------

/**
 * Resolve the operative Vietnam e-invoice Decree, VAT cashless payment threshold,
 * and enterprise registration Decree for a given ISO invoice date (`YYYY-MM-DD`).
 */
export function resolveEinvoiceDecreeTimeline(invoiceDate) {
  const date = normalizeIsoDate(invoiceDate);
  if (!date) {
    return {
      invoice_date: null,
      out_of_modern_window: true,
      operative_einvoice_decree: null,
      amending_decree: null,
      superseded_decrees: [],
      vat_cashless_law: null,
      vat_implementing_decree: null,
      cashless_threshold_vnd: null,
      enterprise_reg_decree: null,
      timeline_label_vi: "Ngày hóa đơn không hợp lệ",
      timeline_label_en: "Invalid invoice date",
    };
  }

  if (date < MODERN_EINVOICE_START_DATE) {
    return {
      invoice_date: date,
      out_of_modern_window: true,
      operative_einvoice_decree: "pre_123_2020_legacy",
      amending_decree: null,
      superseded_decrees: [],
      vat_cashless_law: "13/2008/QH12",
      vat_implementing_decree: "209/2013/NĐ-CP",
      cashless_threshold_vnd: null,
      enterprise_reg_decree: "01/2021/NĐ-CP",
      timeline_label_vi:
        "Trước 01/07/2022 (ngoài phạm vi hóa đơn điện tử bắt buộc theo Nghị định 123/2020/NĐ-CP)",
      timeline_label_en:
        "Pre-2022-07-01 (outside mandatory modern e-invoice window under Decree 123/2020/NĐ-CP)",
    };
  }

  if (date < DECREE_70_2025_EFFECTIVE_DATE) {
    return {
      invoice_date: date,
      out_of_modern_window: false,
      operative_einvoice_decree: "123/2020/NĐ-CP",
      amending_decree: "41/2022/NĐ-CP",
      superseded_decrees: [],
      vat_cashless_law: "13/2008/QH12",
      vat_implementing_decree: "209/2013/NĐ-CP",
      cashless_threshold_vnd: PRE_2025_CASHLESS_THRESHOLD_VND,
      enterprise_reg_decree: "01/2021/NĐ-CP",
      timeline_label_vi:
        "Nghị định 123/2020/NĐ-CP (sửa đổi bởi 41/2022/NĐ-CP) — ngưỡng không dùng tiền mặt 20.000.000 VNĐ",
      timeline_label_en:
        "Decree 123/2020/NĐ-CP (amended by 41/2022/NĐ-CP) — 20,000,000 VND cashless threshold",
    };
  }

  if (date < LAW_48_2024_EFFECTIVE_DATE) {
    return {
      invoice_date: date,
      out_of_modern_window: false,
      operative_einvoice_decree: "123/2020/NĐ-CP",
      amending_decree: "70/2025/NĐ-CP",
      superseded_decrees: [],
      vat_cashless_law: "13/2008/QH12",
      vat_implementing_decree: "209/2013/NĐ-CP",
      cashless_threshold_vnd: PRE_2025_CASHLESS_THRESHOLD_VND,
      enterprise_reg_decree: "01/2021/NĐ-CP",
      timeline_label_vi:
        "Nghị định 123/2020/NĐ-CP (sửa đổi bởi Nghị định 70/2025/NĐ-CP từ 01/06/2025) — ngưỡng 20.000.000 VNĐ trước 01/07/2025",
      timeline_label_en:
        "Decree 123/2020/NĐ-CP (amended by Decree 70/2025/NĐ-CP from 2025-06-01) — 20,000,000 VND threshold prior to 2025-07-01",
    };
  }

  if (date < DECREE_254_2026_EFFECTIVE_DATE) {
    return {
      invoice_date: date,
      out_of_modern_window: false,
      operative_einvoice_decree: "123/2020/NĐ-CP",
      amending_decree: "70/2025/NĐ-CP",
      superseded_decrees: ["01/2021/NĐ-CP"],
      vat_cashless_law: "48/2024/QH15",
      vat_implementing_decree: "181/2025/NĐ-CP",
      cashless_threshold_vnd: LAW_48_2024_CASHLESS_THRESHOLD_VND,
      enterprise_reg_decree: "168/2025/NĐ-CP",
      timeline_label_vi:
        "Nghị định 123/2020/NĐ-CP & 70/2025/NĐ-CP + Luật 48/2024/QH15 / Nghị định 181/2025/NĐ-CP (ngưỡng 5.000.000 VNĐ từ 01/07/2025) + Nghị định 168/2025/NĐ-CP",
      timeline_label_en:
        "Decree 123/2020/NĐ-CP & 70/2025/NĐ-CP + Law 48/2024/QH15 / Decree 181/2025/NĐ-CP (5,000,000 VND threshold from 2025-07-01) + Decree 168/2025/NĐ-CP",
    };
  }

  return {
    invoice_date: date,
    out_of_modern_window: false,
    operative_einvoice_decree: "254/2026/NĐ-CP",
    amending_decree: null,
    superseded_decrees: ["123/2020/NĐ-CP", "70/2025/NĐ-CP", "01/2021/NĐ-CP"],
    vat_cashless_law: "48/2024/QH15",
    vat_implementing_decree: "181/2025/NĐ-CP",
    cashless_threshold_vnd: LAW_48_2024_CASHLESS_THRESHOLD_VND,
    enterprise_reg_decree: "168/2025/NĐ-CP",
    timeline_label_vi:
      "Nghị định 254/2026/NĐ-CP (thay thế 123/2020/NĐ-CP & 70/2025/NĐ-CP từ 01/07/2026) + Luật 48/2024/QH15 / Nghị định 181/2025/NĐ-CP (ngưỡng 5.000.000 VNĐ) + Nghị định 168/2025/NĐ-CP",
    timeline_label_en:
      "Decree 254/2026/NĐ-CP (replacing 123/2020/NĐ-CP & 70/2025/NĐ-CP from 2026-07-01) + Law 48/2024/QH15 / Decree 181/2025/NĐ-CP (5,000,000 VND threshold) + Decree 168/2025/NĐ-CP",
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
    return {
      is_vbhn: false,
      is_reference_only: false,
      warning_en: null,
      warning_vi: null,
    };
  }
  return {
    is_vbhn: true,
    is_reference_only: true,
    warning_en: `VBHN (${numStr || docUri}) is an editorial consolidated reference text (non-operative). Always cite the underlying operative Law/Decree and amending acts.`,
    warning_vi: `VBHN (${numStr || docUri}) là Văn bản hợp nhất chỉ mang tính tham khảo biên tập, không có hiệu lực thay thế văn bản gốc. Luôn viện dẫn Luật/Nghị định gốc và văn bản sửa đổi, bổ sung đang có hiệu lực.`,
  };
}

/**
 * Enforce the unconditional statutory Law `48/2024/QH15` `5,000,000 VND` cashless payment gate
 * (effective `2025-07-01`; `20,000,000 VND` for `2022-07-01`..`2025-06-30`).
 *
 * Weaker/stale upstream thresholds (e.g. `20,000,000 VND` returned for a post-`2025-07-01` invoice)
 * can NEVER relax this statutory gate.
 */
export function evaluateCashlessPaymentGate({
  invoiceDate,
  totalAmountVnd,
  sameDayTotalVnd,
  knownSameDayMinVnd = undefined,
  paymentMethod = "unknown",
  cashlessVerified = false,
  upstreamRegime = null,
}) {
  const timeline = resolveEinvoiceDecreeTimeline(invoiceDate);
  if (timeline.out_of_modern_window || timeline.cashless_threshold_vnd === null) {
    return {
      applicable: false,
      statutory_basis: timeline.vat_cashless_law ?? "LEGACY",
      threshold_vnd: null,
      effective_amount_vnd: null,
      requires_cashless_proof: false,
      payment_method: paymentMethod,
      cashless_verified: Boolean(cashlessVerified),
      gate_decision: "HOLD",
      code: "OUT_OF_MODERN_EINVOICE_WINDOW",
      reason_en:
        "OUT_OF_MODERN_EINVOICE_WINDOW: invoice_date is before 2022-07-01 (Decree 123/2020/NĐ-CP mandatory cutover). Hold for manual legacy verification.",
      reason_vi:
        "OUT_OF_MODERN_EINVOICE_WINDOW: Ngày hóa đơn trước 01/07/2022 (thời điểm bắt buộc hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP). Tạm giữ (HOLD) để kiểm tra thủ công.",
    };
  }

  const normalizedDate = timeline.invoice_date;
  const isLaw48 = normalizedDate >= LAW_48_2024_EFFECTIVE_DATE;
  const statutoryThreshold = isLaw48
    ? LAW_48_2024_CASHLESS_THRESHOLD_VND
    : PRE_2025_CASHLESS_THRESHOLD_VND;

  // Never let a weaker upstream threshold override Law 48/2024/QH15 5,000,000 VND.
  const effectiveThreshold = isLaw48
    ? LAW_48_2024_CASHLESS_THRESHOLD_VND
    : typeof upstreamRegime?.cashless_threshold_vnd === "number" &&
        Number.isFinite(upstreamRegime.cashless_threshold_vnd) &&
        upstreamRegime.cashless_threshold_vnd > 0
      ? Math.min(upstreamRegime.cashless_threshold_vnd, statutoryThreshold)
      : statutoryThreshold;

  const statutoryBasis = isLaw48
    ? "Law 48/2024/QH15 & Decree 181/2025/NĐ-CP (effective 2025-07-01)"
    : "Prior VAT Law (< 2025-07-01)";

  const amounts = [totalAmountVnd, sameDayTotalVnd, knownSameDayMinVnd].filter(
    (n) => typeof n === "number" && Number.isFinite(n) && n >= 0,
  );
  const effectiveAmount = amounts.length > 0 ? Math.max(...amounts) : null;
  const hasAuthoritativeSameDayTotal =
    typeof sameDayTotalVnd === "number" &&
    Number.isFinite(sameDayTotalVnd) &&
    (typeof totalAmountVnd !== "number" || sameDayTotalVnd >= totalAmountVnd) &&
    (typeof knownSameDayMinVnd !== "number" || sameDayTotalVnd >= knownSameDayMinVnd);

  if (effectiveAmount === null) {
    return {
      applicable: true,
      statutory_basis: statutoryBasis,
      threshold_vnd: effectiveThreshold,
      effective_amount_vnd: null,
      requires_cashless_proof: true,
      payment_method: paymentMethod,
      cashless_verified: Boolean(cashlessVerified),
      gate_decision: "WARN",
      code: "AMOUNT_UNKNOWN_VERIFY_CASHLESS",
      reason_en: `Invoice amount omitted — verify total and same-day cumulative invoices against the ${effectiveThreshold.toLocaleString("en-US")} VND cashless threshold (${statutoryBasis}).`,
      reason_vi: `Chưa có tổng tiền hóa đơn — cần kiểm tra giá trị hóa đơn và tổng hóa đơn cùng ngày với ngưỡng thanh toán không dùng tiền mặt ${effectiveThreshold.toLocaleString("vi-VN")} VNĐ (${statutoryBasis}).`,
    };
  }

  if (effectiveAmount >= effectiveThreshold) {
    if (paymentMethod === "cash") {
      return {
        applicable: true,
        statutory_basis: statutoryBasis,
        threshold_vnd: effectiveThreshold,
        effective_amount_vnd: effectiveAmount,
        requires_cashless_proof: true,
        payment_method: paymentMethod,
        cashless_verified: false,
        gate_decision: "HOLD",
        code: "CASHLESS_THRESHOLD_VIOLATION",
        reason_en: `HOLD — Non-deductible input VAT risk: cash payment (${effectiveAmount.toLocaleString("en-US")} VND) meets/exceeds the unconditional ${effectiveThreshold.toLocaleString("en-US")} VND cashless threshold under ${statutoryBasis}.`,
        reason_vi: `TẠM DỪNG (HOLD) — Rủi ro không được khấu trừ thuế GTGT đầu vào: thanh toán tiền mặt (${effectiveAmount.toLocaleString("vi-VN")} VNĐ) đạt/vượt ngưỡng bắt buộc không dùng tiền mặt ${effectiveThreshold.toLocaleString("vi-VN")} VNĐ theo ${statutoryBasis}.`,
      };
    }

    if (!cashlessVerified) {
      return {
        applicable: true,
        statutory_basis: statutoryBasis,
        threshold_vnd: effectiveThreshold,
        effective_amount_vnd: effectiveAmount,
        requires_cashless_proof: true,
        payment_method: paymentMethod,
        cashless_verified: false,
        gate_decision: "HOLD",
        code: "CASHLESS_PROOF_UNVERIFIED",
        reason_en: `HOLD — Payment method "${paymentMethod}" is unverified for cashless settlement on an invoice >= ${effectiveThreshold.toLocaleString("en-US")} VND (${statutoryBasis}). Confirm bank transfer proof (UNC) before posting.`,
        reason_vi: `TẠM DỪNG (HOLD) — Hình thức thanh toán "${paymentMethod}" chưa xác nhận không dùng tiền mặt cho hóa đơn >= ${effectiveThreshold.toLocaleString("vi-VN")} VNĐ (${statutoryBasis}). Bổ sung Ủy nhiệm chi / sao kê ngân hàng trước khi hạch toán.`,
      };
    }

    return {
      applicable: true,
      statutory_basis: statutoryBasis,
      threshold_vnd: effectiveThreshold,
      effective_amount_vnd: effectiveAmount,
      requires_cashless_proof: true,
      payment_method: paymentMethod,
      cashless_verified: true,
      gate_decision: "ALLOW",
      code: "CASHLESS_VERIFIED_RETAIN_UNC",
      reason_en: `Cashless payment method (${paymentMethod}) confirmed for >= ${effectiveThreshold.toLocaleString("en-US")} VND (${statutoryBasis}); retain bank transfer voucher (UNC) for VAT/CIT audit.`,
      reason_vi: `Đã xác nhận thanh toán không dùng tiền mặt (${paymentMethod}) cho hóa đơn >= ${effectiveThreshold.toLocaleString("vi-VN")} VNĐ (${statutoryBasis}); lưu giữ Ủy nhiệm chi/sao kê ngân hàng để phục vụ thanh kiểm tra thuế.`,
    };
  }

  if (!cashlessVerified && !hasAuthoritativeSameDayTotal) {
    return {
      applicable: true,
      statutory_basis: statutoryBasis,
      threshold_vnd: effectiveThreshold,
      effective_amount_vnd: effectiveAmount,
      requires_cashless_proof: false,
      payment_method: paymentMethod,
      cashless_verified: false,
      gate_decision: "WARN",
      code: "CHECK_SAME_DAY_AGGREGATE",
      reason_en: `Unverified/cash invoice (${paymentMethod}, ${effectiveAmount.toLocaleString("en-US")} VND) is below ${effectiveThreshold.toLocaleString("en-US")} VND, but same_day_total_vnd was omitted — verify cumulative same-day invoices from this supplier do not reach ${effectiveThreshold.toLocaleString("en-US")} VND (${statutoryBasis}).`,
      reason_vi: `Hóa đơn tiền mặt/chưa xác minh không dùng tiền mặt (${paymentMethod}, ${effectiveAmount.toLocaleString("vi-VN")} VNĐ) dưới ngưỡng ${effectiveThreshold.toLocaleString("vi-VN")} VNĐ nhưng chưa cung cấp tổng mua cùng ngày — cần kiểm tra tổng các hóa đơn cùng ngày của nhà cung cấp này không đạt ${effectiveThreshold.toLocaleString("vi-VN")} VNĐ (${statutoryBasis}).`,
    };
  }

  return {
    applicable: true,
    statutory_basis: statutoryBasis,
    threshold_vnd: effectiveThreshold,
    effective_amount_vnd: effectiveAmount,
    requires_cashless_proof: false,
    payment_method: paymentMethod,
    cashless_verified: Boolean(cashlessVerified),
    gate_decision: "ALLOW",
    code: "BELOW_CASHLESS_THRESHOLD",
    reason_en: `Amount (${effectiveAmount.toLocaleString("en-US")} VND) is below the ${effectiveThreshold.toLocaleString("en-US")} VND statutory cashless threshold (${statutoryBasis}).`,
    reason_vi: `Giá trị (${effectiveAmount.toLocaleString("vi-VN")} VNĐ) dưới ngưỡng bắt buộc không dùng tiền mặt ${effectiveThreshold.toLocaleString("vi-VN")} VNĐ (${statutoryBasis}).`,
  };
}

/**
 * Extract structured legal-basis drift alerts from a `ProcedureDetail` payload.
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
  for (const [key, value] of Object.entries(deepLinks)) {
    safe[key] = typeof value === "string" ? sanitizeOfficialLegalUrl(value) : null;
  }
  return safe;
}

function sanitizeBusinessRiskSummary(summary) {
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) {
    return summary;
  }
  return {
    ...summary,
    confirmed_signals: sanitizeRiskSignals(summary.confirmed_signals),
    upcoming_notices: sanitizeRiskSignals(summary.upcoming_notices),
    ...(Object.hasOwn(summary, "official_deep_links")
      ? { official_deep_links: sanitizeOfficialDeepLinks(summary.official_deep_links) }
      : {}),
  };
}

function hasActiveAdverseSignal(signals) {
  return (Array.isArray(signals) ? signals : []).some(
    (s) =>
      s &&
      typeof s === "object" &&
      s.is_active !== false &&
      !NON_ADVERSE_NOTICE_TYPES.has(s.notice_type),
  );
}

function hasAdverseUpcomingSignal(signals) {
  return (Array.isArray(signals) ? signals : []).some(
    (s) => s && typeof s === "object" && !NON_ADVERSE_NOTICE_TYPES.has(s.notice_type),
  );
}

// ---------------------------------------------------------------------------
// Deterministic Offline Fixtures (aligned with #545 & Decree 254/2026/NĐ-CP)
// ---------------------------------------------------------------------------

function buildOfflineBusinessRiskFixture(taxCode, nowIso) {
  const deepLinks = {
    gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
    gdt_einvoice_lookup: "https://hoadondientu.gdt.gov.vn/",
    business_registry_lookup: "https://dangkykinhdoanh.gov.vn/",
  };

  if (taxCode === "0309999999") {
    return {
      tax_code: taxCode,
      evaluated_at: nowIso,
      entity_profile: {
        tax_code: taxCode,
        company_name: "CÔNG TY TNHH RỦI RO MẪU (OFFLINE FIXTURE)",
        tax_status_code: "06",
        tax_status_label: "NNT không hoạt động tại địa chỉ đã đăng ký",
        degraded: false,
      },
      overall_status: "adverse_bulletin_recorded",
      confirmed_signals: [
        {
          notice_type: "tax_abandoned_address",
          notice_number: "TB-2026/CCT-Q1-099",
          notice_date: "2026-06-28",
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

  if (taxCode === "0312345678") {
    return {
      tax_code: taxCode,
      evaluated_at: nowIso,
      entity_profile: {
        tax_code: taxCode,
        company_name: "CÔNG TY TNHH THƯƠNG MẠI MẪU HỒ SƠ GIẢI TRÌNH (OFFLINE)",
        tax_status_code: "06",
        tax_status_label: "Có thông báo rủi ro phát sinh sau ngày hóa đơn",
        degraded: false,
      },
      overall_status: "adverse_bulletin_recorded",
      confirmed_signals: [
        {
          notice_type: "tax_abandoned_address",
          notice_number: "TB-2026/CCT-TB-312",
          notice_date: "2026-08-01",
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

  if (taxCode === "0999999999") {
    return {
      tax_code: taxCode,
      evaluated_at: nowIso,
      entity_profile: {
        tax_code: taxCode,
        company_name: null,
        tax_status_code: null,
        tax_status_label: "Không tìm thấy thông tin NNT",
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

  return {
    tax_code: taxCode,
    evaluated_at: nowIso,
    entity_profile: {
      tax_code: taxCode,
      company_name: "CÔNG TY CỔ PHẦN GIẢI PHÁP DOANH NGHIỆP MẪU (OFFLINE)",
      tax_status_code: "00",
      tax_status_label: "NNT đang hoạt động (đã được cấp GCN ĐKT)",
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

function buildOfflineInvoiceRiskFixture(request, nowIso) {
  const timeline = resolveEinvoiceDecreeTimeline(request.invoice_date);
  const effectiveAmount = Math.max(
    typeof request.invoice_amount_vnd === "number" ? request.invoice_amount_vnd : -1,
    typeof request.same_day_total_vnd === "number" ? request.same_day_total_vnd : -1,
  );
  const threshold = timeline.cashless_threshold_vnd;
  const cashlessProofRequired =
    threshold === null
      ? null
      : effectiveAmount < 0
        ? "unknown_amount"
        : effectiveAmount >= threshold
          ? "mandatory"
          : "conditional_on_same_day_total";

  const applicableRegime = timeline.out_of_modern_window
    ? null
    : {
        regime_label: timeline.timeline_label_vi,
        gate4_approved: true,
        cashless_threshold_vnd: threshold,
        cashless_proof_required: cashlessProofRequired,
      };

  const warnings = timeline.out_of_modern_window ? ["OUT_OF_MODERN_EINVOICE_WINDOW"] : [];
  const businessSummary = buildOfflineBusinessRiskFixture(request.tax_code, nowIso);

  const statutoryCitations =
    request.invoice_date >= DECREE_254_2026_EFFECTIVE_DATE
      ? [
          {
            node_uri: "vn/nd/2026/254-nd-cp",
            doc_number: "254/2026/NĐ-CP",
            heading: "Nghị định về hóa đơn, chứng từ (thay thế 123/2020/NĐ-CP & 70/2025/NĐ-CP từ 01/07/2026)",
          },
          {
            node_uri: "vn/luat/2024/48-2024-qh15/art-14",
            doc_number: "48/2024/QH15",
            heading: "Điều 14 — Khấu trừ thuế GTGT đầu vào (chứng từ thanh toán không dùng tiền mặt)",
          },
        ]
      : [
          {
            node_uri: "vn/nd/2020/123-nd-cp/art-10",
            doc_number: "123/2020/NĐ-CP",
            heading: "Điều 10 — Nội dung của hóa đơn",
          },
          {
            node_uri: "vn/nd/2025/70-nd-cp",
            doc_number: "70/2025/NĐ-CP",
            heading: "Nghị định sửa đổi, bổ sung Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ",
          },
        ];

  if (request.tax_code === "0309999999") {
    return {
      tax_code: request.tax_code,
      invoice_date: request.invoice_date,
      temporal_verdict: "issued_during_adverse_notice_window",
      applicable_regime: applicableRegime,
      earliest_subsequent_adverse_notice_date: null,
      triggering_notices: businessSummary.confirmed_signals,
      statutory_citations: statutoryCitations,
      explanatory_dossier_checklist: [
        {
          item_code: "STOP_POSTING_AND_VERIFY",
          title_vi: "Ngừng hạch toán và xác minh trực tiếp với Cơ quan Thuế",
          required_level: "mandatory",
          notes_vi: "Hóa đơn phát hành trong thời điểm nhà cung cấp bỏ địa chỉ kinh doanh có rủi ro hóa đơn bất hợp pháp.",
        },
      ],
      warnings,
      business_risk_summary: businessSummary,
    };
  }

  if (request.tax_code === "0312345678") {
    return {
      tax_code: request.tax_code,
      invoice_date: request.invoice_date,
      temporal_verdict: "issued_before_notice",
      applicable_regime: applicableRegime,
      earliest_subsequent_adverse_notice_date: "2026-08-01",
      triggering_notices: [],
      statutory_citations: statutoryCitations,
      explanatory_dossier_checklist: [
        {
          item_code: "CONTRACT_AND_INVOICE",
          title_vi: "Hợp đồng kinh tế và hóa đơn điện tử hợp pháp",
          required_level: "mandatory",
          notes_vi: "Lưu bản gốc hợp đồng, phụ lục và file XML hóa đơn phát hành trước ngày thông báo rủi ro.",
        },
        {
          item_code: "CASHLESS_PAYMENT_PROOF",
          title_vi: "Chứng từ thanh toán không dùng tiền mặt qua ngân hàng",
          required_level: "mandatory",
          notes_vi: "Ủy nhiệm chi / sao kê ngân hàng khớp thông tin bên bán và giá trị hóa đơn.",
        },
        {
          item_code: "DELIVERY_AND_WAREHOUSE",
          title_vi: "Biên bản bàn giao, vận đơn và phiếu nhập kho",
          required_level: "mandatory",
          notes_vi: "Chứng minh giao dịch mua bán hàng hóa/dịch vụ phát sinh có thật.",
        },
      ],
      warnings,
      business_risk_summary: businessSummary,
    };
  }

  if (request.tax_code === "0999999999") {
    return {
      tax_code: request.tax_code,
      invoice_date: request.invoice_date,
      temporal_verdict: "seller_not_found",
      applicable_regime: applicableRegime,
      earliest_subsequent_adverse_notice_date: null,
      triggering_notices: [],
      statutory_citations: statutoryCitations,
      explanatory_dossier_checklist: [],
      warnings,
      business_risk_summary: businessSummary,
    };
  }

  return {
    tax_code: request.tax_code,
    invoice_date: request.invoice_date,
    temporal_verdict: "no_notice_recorded_verify_directly",
    applicable_regime: applicableRegime,
    earliest_subsequent_adverse_notice_date: null,
    triggering_notices: [],
    statutory_citations: statutoryCitations,
    explanatory_dossier_checklist: [],
    warnings,
    business_risk_summary: businessSummary,
  };
}

function buildOfflineCitationFixture(request) {
  const asOfDate = request.as_of_date || formatVietnamIsoDate();
  const doc = String(request.cited_doc_number || "").trim();
  const upper = doc.toUpperCase();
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

  if (/(?<!\d)01\/2021(?!\d)/.test(upper)) {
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
        warnings: expired
          ? ["Replaced by Decree 168/2025/NĐ-CP effective 2025-07-01 (#545)."]
          : [],
      },
    };
  }

  const isDecree70 = /(?<!\d)70\/2025(?!\d)/.test(upper);
  const isDecree123 = /(?<!\d)123\/2020(?!\d)/.test(upper);
  if (isDecree123 || isDecree70) {
    const expired = asOfDate >= DECREE_254_2026_EFFECTIVE_DATE;
    return {
      verdict: expired ? "expired" : "supported",
      citation_exists: true,
      effective_on_date: !expired,
      evidence_pack: {
        query_as_of_date: asOfDate,
        answer_mode: "verified_only",
        confidence: 0.95,
        evidence: [
          {
            node_uri: isDecree70 ? "vn/nd/2025/70-nd-cp" : "vn/nd/2020/123-nd-cp",
            doc_number: isDecree70 ? "70/2025/NĐ-CP" : "123/2020/NĐ-CP",
            doc_type: "nd",
            excerpt: expired
              ? "Đã được thay thế bởi Nghị định 254/2026/NĐ-CP có hiệu lực từ 01/07/2026."
              : "Quy định về hóa đơn, chứng từ điện tử.",
          },
        ],
        wiki_context: [],
        warnings: expired
          ? ["Superseded by Decree 254/2026/NĐ-CP effective 2026-07-01."]
          : [],
      },
    };
  }

  const isDecree254 = /(?<!\d)254\/2026(?!\d)/.test(upper);
  const isLaw48 = /(?<!\d)48\/2024(?!\d)/.test(upper);
  const isDecree181 = /(?<!\d)181\/2025(?!\d)/.test(upper);
  const isDecree168 = /(?<!\d)168\/2025(?!\d)/.test(upper);
  if (isDecree254 || isLaw48 || isDecree181 || isDecree168) {
    const effectiveDate = isDecree254
      ? DECREE_254_2026_EFFECTIVE_DATE
      : LAW_48_2024_EFFECTIVE_DATE;
    const isEffective = asOfDate >= effectiveDate;
    return {
      verdict: isEffective ? "supported" : "partially_supported",
      citation_exists: true,
      effective_on_date: isEffective,
      evidence_pack: {
        query_as_of_date: asOfDate,
        answer_mode: "verified_only",
        confidence: 0.98,
        evidence: [
          {
            node_uri: isDecree254
              ? "vn/nd/2026/254-nd-cp"
              : isLaw48
                ? "vn/luat/2024/48-2024-qh15"
                : isDecree181
                  ? "vn/nd/2025/181-nd-cp"
                  : "vn/nd/2025/168-nd-cp",
            doc_number: doc,
            doc_type: isLaw48 ? "luat" : "nd",
            excerpt: "Văn bản quy phạm pháp luật hiện hành.",
          },
        ],
        wiki_context: [],
        warnings: isEffective ? [] : [`Not yet effective until ${effectiveDate}.`],
      },
    };
  }

  return {
    verdict: "not_found",
    citation_exists: false,
    effective_on_date: null,
    evidence_pack: {
      query_as_of_date: asOfDate,
      answer_mode: "verified_only",
      confidence: 0.0,
      evidence: [],
      wiki_context: [],
      warnings: ["Citation not found in offline fixture corpus."],
    },
  };
}

function buildOfflineProcedureFixture(codeOrSlug, asOfDate) {
  const normalized = String(codeOrSlug || "").trim();
  const isPostDecree168 = asOfDate >= DECREE_168_2025_EFFECTIVE_DATE;

  if (normalized === "1.001193") {
    return {
      procedure_code: "1.001193",
      slug: "1-001193",
      name: "Đăng ký thành lập doanh nghiệp tư nhân",
      promulgating_agency_name: "Bộ Tài chính",
      executing_agencies: "Phòng Đăng ký kinh doanh - Sở Tài chính cấp tỉnh",
      is_full_process: true,
      as_of_date: asOfDate,
      source_url:
        "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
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

  if (normalized === "1.004602") {
    return {
      procedure_code: "1.004602",
      slug: "1-004602",
      name: "Đăng ký hoạt động chi nhánh, văn phòng đại diện / địa điểm kinh doanh",
      promulgating_agency_name: "Bộ Tài chính",
      executing_agencies: "Phòng Đăng ký kinh doanh cấp tỉnh",
      is_full_process: true,
      as_of_date: asOfDate,
      source_url:
        "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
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
      name: "Đăng ký thành lập công ty cổ phần (cảnh báo lệch căn cứ #545)",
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
            ? "Nghị định 01/2021/NĐ-CP đã hết hiệu lực từ 01/07/2025 và được thay thế bởi Nghị định 168/2025/NĐ-CP."
            : null,
        },
      ],
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// Main Compliance Bridge Class
// ---------------------------------------------------------------------------

export class VnAccountingComplianceBridge {
  constructor(config = {}) {
    this.offline = Boolean(config.offline);
    this.allowLoopbackHttp = Boolean(config.allowLoopbackHttp);
    this.baseUrl = validateApiBaseUrl(config.baseUrl ?? DEFAULT_API_BASE_URL, {
      allowLoopbackHttp: this.allowLoopbackHttp,
    });
    this.apiKey = typeof config.apiKey === "string" ? config.apiKey.trim() : "";
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxResponseBytes = config.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch;

    // Webhook secrets (validated lazily/strictly on webhook receipt)
    this.dosLegalWebhookSecret = config.dosLegalWebhookSecret ?? "";
    this.platformSecrets = {
      misa_amis: config.misaWebhookSecret ?? "",
      fast_accounting: config.fastWebhookSecret ?? "",
      base_vn: config.baseVnWebhookSecret ?? "",
    };

    this.replayCache = config.replayCache ?? new DeliveryReplayCache();
    this.replayToleranceSeconds =
      config.replayToleranceSeconds ?? DEFAULT_REPLAY_TOLERANCE_SECONDS;

    this.onLegalWatchEvent =
      typeof config.onLegalWatchEvent === "function" ? config.onLegalWatchEvent : null;
    this.auditOnly = Boolean(config.auditOnly);
    this._explicitRequireActionHandler = config.requireLegalWatchActionHandler !== undefined;
    this.requireLegalWatchActionHandler =
      config.requireLegalWatchActionHandler !== undefined
        ? Boolean(config.requireLegalWatchActionHandler)
        : !this.auditOnly;
  }

  getSecretsToRedact() {
    return [
      this.apiKey,
      this.dosLegalWebhookSecret,
      this.platformSecrets.misa_amis,
      this.platformSecrets.fast_accounting,
      this.platformSecrets.base_vn,
    ].filter((s) => typeof s === "string" && s.trim().length >= 6);
  }

  #authHeaders() {
    const headers = {};
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    return headers;
  }

  async checkInvoiceRisk(request, { nowMs = Date.now() } = {}) {
    const taxRes = normalizeTaxCode(request?.tax_code);
    const invDate = normalizeIsoDate(request?.invoice_date);
    if (!taxRes.valid || !invDate) {
      return {
        ok: false,
        status: 400,
        error: {
          code: "INVALID_INVOICE_CHECK_INPUT",
          message: !taxRes.valid ? taxRes.reason : "INVALID_INVOICE_DATE",
        },
        data: null,
      };
    }

    const body = {
      tax_code: taxRes.tax_code,
      invoice_date: invDate,
      ...(typeof request.invoice_amount_vnd === "number"
        ? { invoice_amount_vnd: request.invoice_amount_vnd }
        : {}),
      ...(typeof request.same_day_total_vnd === "number"
        ? { same_day_total_vnd: request.same_day_total_vnd }
        : {}),
      ...(request.invoice_type ? { invoice_type: request.invoice_type } : {}),
    };

    if (this.offline) {
      return {
        ok: true,
        status: 200,
        error: null,
        data: buildOfflineInvoiceRiskFixture(body, new Date(nowMs).toISOString()),
      };
    }

    const res = await fetchJsonStrict(`${this.baseUrl}/risk/invoice-check`, {
      method: "POST",
      headers: this.#authHeaders(),
      body,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: this.getSecretsToRedact(),
      fetchImpl: this.fetchImpl,
    });

    if (res.ok && res.data) {
      res.data = {
        ...res.data,
        triggering_notices: sanitizeRiskSignals(res.data.triggering_notices),
        ...(Object.hasOwn(res.data, "business_risk_summary")
          ? { business_risk_summary: sanitizeBusinessRiskSummary(res.data.business_risk_summary) }
          : {}),
      };
    }
    return res;
  }

  async lookupBusinessRisk(request, { nowMs = Date.now() } = {}) {
    const taxRes = normalizeTaxCode(request?.tax_code);
    if (!taxRes.valid) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_TAX_CODE", message: taxRes.reason },
        data: null,
      };
    }

    const body = {
      tax_code: taxRes.tax_code,
      include_industries: Boolean(request?.include_industries),
      include_fuzzy_matches: Boolean(request?.include_fuzzy_matches),
      force_refresh: Boolean(request?.force_refresh),
    };

    if (this.offline) {
      return {
        ok: true,
        status: 200,
        error: null,
        data: buildOfflineBusinessRiskFixture(body.tax_code, new Date(nowMs).toISOString()),
      };
    }

    const res = await fetchJsonStrict(`${this.baseUrl}/risk/lookup`, {
      method: "POST",
      headers: this.#authHeaders(),
      body,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: this.getSecretsToRedact(),
      fetchImpl: this.fetchImpl,
    });

    if (res.ok && res.data) {
      res.data = sanitizeBusinessRiskSummary(res.data);
    }
    return res;
  }

  async verifyCitation(request) {
    const citedDoc = typeof request?.cited_doc_number === "string" ? request.cited_doc_number.trim() : "";
    const claimText = typeof request?.claim_text === "string" ? request.claim_text.trim() : "";
    if (!citedDoc || !claimText) {
      return {
        ok: false,
        status: 400,
        error: {
          code: "INVALID_CITATION_INPUT",
          message: "claim_text and cited_doc_number are required.",
        },
        data: null,
      };
    }

    let asOfDate;
    if (request?.as_of_date !== undefined && request?.as_of_date !== null && request?.as_of_date !== "") {
      asOfDate = normalizeIsoDate(String(request.as_of_date));
      if (!asOfDate) {
        return {
          ok: false,
          status: 400,
          error: { code: "INVALID_AS_OF_DATE", message: "as_of_date must be YYYY-MM-DD." },
          data: null,
        };
      }
    } else {
      asOfDate = formatVietnamIsoDate();
    }

    const body = {
      claim_text: claimText.slice(0, 4000),
      cited_doc_number: citedDoc.slice(0, 128),
      ...(typeof request?.cited_article === "string" && request.cited_article.trim()
        ? { cited_article: request.cited_article.trim().slice(0, 128) }
        : {}),
      as_of_date: asOfDate,
    };

    const res = this.offline
      ? { ok: true, status: 200, error: null, data: buildOfflineCitationFixture(body) }
      : await fetchJsonStrict(`${this.baseUrl}/citations/verify`, {
          method: "POST",
          headers: this.#authHeaders(),
          body,
          timeoutMs: this.timeoutMs,
          maxResponseBytes: this.maxResponseBytes,
          secretsToRedact: this.getSecretsToRedact(),
          fetchImpl: this.fetchImpl,
        });

    if (!res.ok) return res;

    const firstEvidence = Array.isArray(res.data?.evidence_pack?.evidence)
      ? res.data.evidence_pack.evidence[0]
      : null;
    const vbhn = detectVbhnCitation(citedDoc, firstEvidence?.node_uri, firstEvidence?.doc_type);

    return {
      ok: true,
      status: res.status,
      error: null,
      data: {
        ...res.data,
        cited_doc_number: citedDoc,
        as_of_date: asOfDate,
        vbhn,
        disclaimer: BILINGUAL_DISCLAIMER,
      },
    };
  }

  async searchProcedures(params = {}, { nowMs = Date.now() } = {}) {
    const q = typeof params.q === "string" ? params.q.trim().slice(0, 200) : "";
    if (this.offline) {
      const asOfDate = formatVietnamIsoDate(new Date(nowMs));
      const all = ["1.001193", "1.004602", "2.002043"].map((code) =>
        buildOfflineProcedureFixture(code, asOfDate),
      );
      const filtered = q
        ? all.filter(
            (p) =>
              p.procedure_code.includes(q) ||
              p.name.toLowerCase().includes(q.toLowerCase()),
          )
        : all;
      return {
        ok: true,
        status: 200,
        error: null,
        data: {
          items: filtered.map((p) => ({
            procedure_code: p.procedure_code,
            slug: p.slug,
            name: p.name,
            promulgating_agency_name: p.promulgating_agency_name,
            is_full_process: p.is_full_process,
            has_drift_alert: p.has_drift_alert,
            source_url: sanitizeDvcqgSourceUrl(p.source_url),
          })),
          total: filtered.length,
          disclaimer: BILINGUAL_DISCLAIMER,
        },
      };
    }

    const qs = new URLSearchParams();
    if (q) qs.set("q", q);
    if (typeof params.level === "string" && ["ministry", "province", "ward"].includes(params.level)) {
      qs.set("level", params.level);
    }
    const queryStr = qs.toString();
    const res = await fetchJsonStrict(
      `${this.baseUrl}/procedures${queryStr ? `?${queryStr}` : ""}`,
      {
        method: "GET",
        headers: this.#authHeaders(),
        timeoutMs: this.timeoutMs,
        maxResponseBytes: this.maxResponseBytes,
        secretsToRedact: this.getSecretsToRedact(),
        fetchImpl: this.fetchImpl,
      },
    );

    if (!res.ok) return res;
    const items = Array.isArray(res.data?.items)
      ? res.data.items.map((item) => ({
          ...item,
          source_url: sanitizeDvcqgSourceUrl(item?.source_url),
        }))
      : [];
    return {
      ok: true,
      status: res.status,
      error: null,
      data: {
        ...res.data,
        items,
        disclaimer: BILINGUAL_DISCLAIMER,
      },
    };
  }

  async getProcedure(codeOrSlug, { asOfDate, nowMs = Date.now() } = {}) {
    const check = validateProcedureCodeOrSlug(codeOrSlug);
    if (!check.valid) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_PROCEDURE_CODE_OR_SLUG", message: check.error },
        data: null,
      };
    }

    let resolvedAsOf;
    if (asOfDate !== undefined && asOfDate !== null && asOfDate !== "") {
      resolvedAsOf = normalizeIsoDate(String(asOfDate));
      if (!resolvedAsOf) {
        return {
          ok: false,
          status: 400,
          error: { code: "INVALID_AS_OF_DATE", message: "as_of_date must be YYYY-MM-DD." },
          data: null,
        };
      }
    } else {
      resolvedAsOf = formatVietnamIsoDate(new Date(nowMs));
    }

    let rawRes;
    if (this.offline) {
      const fixture = buildOfflineProcedureFixture(check.codeOrSlug, resolvedAsOf);
      if (!fixture) {
        return {
          ok: false,
          status: 404,
          error: {
            code: "PROCEDURE_NOT_FOUND",
            message: `Offline fixture not found for TTHC code "${check.codeOrSlug}".`,
          },
          data: null,
        };
      }
      rawRes = { ok: true, status: 200, error: null, data: fixture };
    } else {
      const qs = new URLSearchParams({ as_of_date: resolvedAsOf });
      rawRes = await fetchJsonStrict(
        `${this.baseUrl}/procedures/${encodeURIComponent(check.codeOrSlug)}?${qs.toString()}`,
        {
          method: "GET",
          headers: this.#authHeaders(),
          timeoutMs: this.timeoutMs,
          maxResponseBytes: this.maxResponseBytes,
          secretsToRedact: this.getSecretsToRedact(),
          fetchImpl: this.fetchImpl,
        },
      );
    }

    if (!rawRes.ok) return rawRes;

    const safeSourceUrl = sanitizeDvcqgSourceUrl(rawRes.data?.source_url);
    const driftAlerts = extractProcedureDriftAlerts(rawRes.data);
    return {
      ok: true,
      status: rawRes.status,
      error: null,
      data: {
        ...rawRes.data,
        source_url: safeSourceUrl,
        source_url_verified: safeSourceUrl !== null,
        canonical_dvcqg_origin: CANONICAL_DVCQG_ORIGIN,
        drift_alerts: driftAlerts,
        has_drift_alert: Boolean(rawRes.data?.has_drift_alert) || driftAlerts.length > 0,
        disclaimer: BILINGUAL_DISCLAIMER,
      },
    };
  }

  /**
   * Evaluate a canonical normalized voucher through the fail-closed compliance gate:
   * 1. Pre-HTTP validation check -> fail-closed `HOLD`
   * 2. DOS Legal Core vendor / invoice risk check -> fail-closed `HOLD` on upstream 5xx/timeout/degraded
   * 3. Unconditional Law `48/2024/QH15` `5,000,000 VND` cashless payment gate
   * 4. Vietnam e-invoice Decree timeline (`123/2020/NĐ-CP` -> `70/2025/NĐ-CP` -> `254/2026/NĐ-CP`)
   * 5. Optional legal citation verification (VBHN non-operative warnings + expired decrees)
   * 6. Optional DVCQG TTHC legal-basis drift check (`#545` `01/2021/NĐ-CP` -> `168/2025/NĐ-CP`)
   */
  async evaluateVoucher(voucher, { nowMs = Date.now() } = {}) {
    const reasonsVi = [];
    const reasonsEn = [];
    let decision = "ALLOW";

    if (!voucher || (Array.isArray(voucher.validation_errors) && voucher.validation_errors.length > 0)) {
      const codes = voucher?.validation_errors ?? ["INVALID_VOUCHER"];
      return {
        decision: "HOLD",
        voucher: voucher ?? { validation_errors: codes },
        reasons_vi: [
          `TẠM DỪNG (HOLD) — Dữ liệu chứng từ/MST không hợp lệ (${codes.join(", ")}). Không cho phép hạch toán tự động.`,
        ],
        reasons_en: [
          `HOLD — Invalid voucher/MST input (${codes.join(", ")}). Automated pre-posting blocked fail-closed.`,
        ],
        einvoice_regime: voucher?.invoice_date
          ? resolveEinvoiceDecreeTimeline(voucher.invoice_date)
          : null,
        cashless_gate: null,
        vendor_risk: { ok: false, error: { code: "VALIDATION_FAILED", details: codes } },
        dossier_checklist: [],
        citation_checks: [],
        tthc_checks: [],
        disclaimer: BILINGUAL_DISCLAIMER,
      };
    }

    const evaluationDate = voucher.invoice_date || formatVietnamIsoDate(new Date(nowMs));
    const einvoiceRegime = resolveEinvoiceDecreeTimeline(evaluationDate);

    let vendorRiskSummary = null;
    let dossierChecklist = [];
    let cashlessGate = null;

    if (voucher.record_kind === "invoice") {
      const riskRes = await this.checkInvoiceRisk(
        {
          tax_code: voucher.tax_code,
          invoice_date: voucher.invoice_date,
          invoice_amount_vnd: voucher.total_amount_vnd,
          same_day_total_vnd: voucher.same_day_total_vnd,
          invoice_type: voucher.invoice_type,
        },
        { nowMs },
      );

      if (!riskRes.ok || !riskRes.data) {
        decision = "HOLD";
        reasonsVi.push(
          `TẠM DỪNG (HOLD) — Lỗi kết nối DOS Legal Core (${riskRes.error?.code ?? "UPSTREAM_ERROR"}). Áp dụng chế độ khóa an toàn (fail-closed).`,
        );
        reasonsEn.push(
          `HOLD — DOS Legal Core upstream error (${riskRes.error?.code ?? "UPSTREAM_ERROR"}). Pre-posting blocked fail-closed.`,
        );
        vendorRiskSummary = { ok: false, error: riskRes.error };
      } else {
        const data = riskRes.data;
        const warnings = Array.isArray(data.warnings) ? data.warnings : [];
        const regime = data.applicable_regime ?? null;
        const verdict = data.temporal_verdict || "seller_status_unverified";
        const degraded = data.business_risk_summary?.entity_profile?.degraded === true;
        const executionGateBlocked =
          warnings.some((w) => String(w).includes("EXECUTION_GATE_BLOCKED")) ||
          verdict === "verification_required_unapproved_rule" ||
          (!einvoiceRegime.out_of_modern_window && regime?.gate4_approved !== true);
        const overallStatus = data.business_risk_summary?.overall_status ?? null;
        const entityDegradedFlag = data.business_risk_summary?.entity_profile?.degraded;
        const upcomingNotices = Array.isArray(data.business_risk_summary?.upcoming_notices)
          ? data.business_risk_summary.upcoming_notices
          : [];
        const hasAdverseUpcomingNotice = hasAdverseUpcomingSignal(upcomingNotices);
        const hasInconsistentAdverseSignals =
          (Array.isArray(data.triggering_notices) && data.triggering_notices.length > 0) ||
          hasActiveAdverseSignal(data.business_risk_summary?.confirmed_signals) ||
          overallStatus !== "no_adverse_record" ||
          entityDegradedFlag !== false;

        dossierChecklist = Array.isArray(data.explanatory_dossier_checklist)
          ? data.explanatory_dossier_checklist
          : [];
        vendorRiskSummary = {
          ok: true,
          temporal_verdict: verdict,
          overall_status: overallStatus,
          degraded,
          earliest_subsequent_adverse_notice_date:
            data.earliest_subsequent_adverse_notice_date ?? null,
          triggering_notices: data.triggering_notices ?? [],
          upcoming_notices: upcomingNotices,
          statutory_citations: data.statutory_citations ?? [],
          warnings,
        };

        if (executionGateBlocked) {
          decision = raiseDecision(decision, "HOLD");
          reasonsVi.push(
            "TẠM DỪNG (HOLD) — EXECUTION_GATE_BLOCKED: Quy tắc thuế chưa đạt duyệt Gate 4 hoặc thiếu applicable_regime, khóa hạch toán tự động.",
          );
          reasonsEn.push(
            "HOLD — EXECUTION_GATE_BLOCKED: Tax rule is not Gate 4 human-approved or applicable_regime is missing; automated posting blocked fail-closed.",
          );
        } else if (
          degraded ||
          verdict === "seller_not_found" ||
          verdict === "issued_during_adverse_notice_window" ||
          verdict === "seller_status_abnormal_date_unknown" ||
          verdict === "seller_status_unverified"
        ) {
          decision = raiseDecision(decision, "HOLD");
          reasonsVi.push(
            `TẠM DỪNG (HOLD) — Cảnh báo rủi ro hóa đơn/MST nhà cung cấp (${degraded ? "hồ sơ suy giảm" : verdict}). Không hạch toán khấu trừ thuế cho đến khi xác minh trực tiếp với Cơ quan Thuế.`,
          );
          reasonsEn.push(
            `HOLD — Adverse supplier MST / invoice risk verdict (${degraded ? "degraded_profile" : verdict}). Do not post for VAT/CIT deduction until verified directly with GDT.`,
          );
        } else if (verdict === "issued_before_notice") {
          decision = raiseDecision(decision, "WARN");
          reasonsVi.push(
            `CẢNH BÁO (WARN) — Hóa đơn lập trước ngày thông báo rủi ro (${data.earliest_subsequent_adverse_notice_date ?? "N/A"}). Bắt buộc hoàn thiện bộ hồ sơ giải trình giao dịch thực trước khi kê khai khấu trừ.`,
          );
          reasonsEn.push(
            `WARN — Invoice pre-dates subsequent adverse notice (${data.earliest_subsequent_adverse_notice_date ?? "N/A"}). Compile full economic substance & bank transfer dossier before deduction.`,
          );
        } else if (verdict === "no_notice_recorded_verify_directly") {
          if (hasInconsistentAdverseSignals) {
            decision = raiseDecision(decision, "HOLD");
            reasonsVi.push(
              `TẠM DỪNG (HOLD) — Dữ liệu trả về có tín hiệu cảnh báo rủi ro hoặc trạng thái MST bất thường (${overallStatus ?? "adverse_signal"}) — khóa hạch toán an toàn.`,
            );
            reasonsEn.push(
              `HOLD — Upstream response includes active adverse notices/signals or abnormal status (${overallStatus ?? "adverse_signal"}) despite clean verdict — blocked fail-closed.`,
            );
          } else if (hasAdverseUpcomingNotice) {
            decision = raiseDecision(decision, "WARN");
            reasonsVi.push(
              `CẢNH BÁO (WARN) — MST nhà cung cấp có ${upcomingNotices.length} thông báo rủi ro sắp có hiệu lực (upcoming_notices). Rà soát hồ sơ thanh toán và theo dõi sát trước khi hạch toán.`,
            );
            reasonsEn.push(
              `WARN — Supplier MST has ${upcomingNotices.length} scheduled upcoming adverse notice(s) (upcoming_notices). Review economic substance and monitor closely before posting.`,
            );
          } else {
            reasonsVi.push(
              "Chưa ghi nhận cảnh báo rủi ro công khai cho MST nhà cung cấp — vẫn cần đối chiếu file XML trên https://hoadondientu.gdt.gov.vn/.",
            );
            reasonsEn.push(
              "No adverse public bulletin indexed for supplier MST — still verify invoice XML directly on https://hoadondientu.gdt.gov.vn/.",
            );
          }
        } else {
          decision = raiseDecision(decision, "HOLD");
          reasonsVi.push(`TẠM DỪNG (HOLD) — Trạng thái rủi ro không xác định (${verdict}).`);
          reasonsEn.push(`HOLD — Unknown vendor risk verdict (${verdict}); blocked fail-closed.`);
        }
      }

      // Unconditional Law 48/2024/QH15 5,000,000 VND cashless payment gate (runs even when supplier is clean!)
      cashlessGate = evaluateCashlessPaymentGate({
        invoiceDate: voucher.invoice_date,
        totalAmountVnd: voucher.total_amount_vnd,
        sameDayTotalVnd: voucher.same_day_total_vnd,
        knownSameDayMinVnd: voucher.known_same_day_min_vnd,
        paymentMethod: voucher.payment_method,
        cashlessVerified: voucher.cashless_verified,
        upstreamRegime: riskRes.ok ? riskRes.data?.applicable_regime : null,
      });
      decision = raiseDecision(decision, cashlessGate.gate_decision);
      reasonsVi.push(cashlessGate.reason_vi);
      reasonsEn.push(cashlessGate.reason_en);
    } else {
      // Supplier MST pre-onboarding / lookup only
      const lookupRes = await this.lookupBusinessRisk({ tax_code: voucher.tax_code }, { nowMs });
      if (!lookupRes.ok || !lookupRes.data) {
        decision = "HOLD";
        reasonsVi.push(
          `TẠM DỪNG (HOLD) — Lỗi tra cứu MST trên DOS Legal Core (${lookupRes.error?.code ?? "UPSTREAM_ERROR"}).`,
        );
        reasonsEn.push(
          `HOLD — DOS Legal Core MST lookup failed (${lookupRes.error?.code ?? "UPSTREAM_ERROR"}). Blocked fail-closed.`,
        );
        vendorRiskSummary = { ok: false, error: lookupRes.error };
      } else {
        const data = lookupRes.data;
        const degraded = data.entity_profile?.degraded !== false;
        const activeAdverse = hasActiveAdverseSignal(data.confirmed_signals);
        const upcomingNotices = Array.isArray(data.upcoming_notices) ? data.upcoming_notices : [];
        const hasAdverseUpcomingNotice = hasAdverseUpcomingSignal(upcomingNotices);
        vendorRiskSummary = {
          ok: true,
          overall_status: data.overall_status,
          degraded,
          confirmed_signals: data.confirmed_signals ?? [],
          upcoming_notices: upcomingNotices,
          entity_profile: data.entity_profile ?? null,
        };
        if (
          degraded ||
          activeAdverse ||
          data.overall_status !== "no_adverse_record"
        ) {
          decision = raiseDecision(decision, "HOLD");
          reasonsVi.push(
            `TẠM DỪNG (HOLD) — MST ${voucher.tax_code} có trạng thái rủi ro (${data.overall_status}${degraded ? ", degraded" : ""}).`,
          );
          reasonsEn.push(
            `HOLD — Supplier MST ${voucher.tax_code} flagged (${data.overall_status}${degraded ? ", degraded" : ""}).`,
          );
        } else if (hasAdverseUpcomingNotice) {
          decision = raiseDecision(decision, "WARN");
          reasonsVi.push(
            `CẢNH BÁO (WARN) — MST ${voucher.tax_code} có ${upcomingNotices.length} thông báo rủi ro sắp tới (upcoming_notices). Kiểm tra kỹ trước khi giao dịch/hạch toán.`,
          );
          reasonsEn.push(
            `WARN — Supplier MST ${voucher.tax_code} has ${upcomingNotices.length} upcoming adverse notice(s). Review closely before onboarding or posting.`,
          );
        } else {
          reasonsVi.push(
            `MST ${voucher.tax_code} chưa ghi nhận cảnh báo công khai — đối chiếu thêm trên cổng Tổng cục Thuế.`,
          );
          reasonsEn.push(
            `Supplier MST ${voucher.tax_code} has no indexed adverse record — verify directly on GDT portals.`,
          );
        }
      }
    }

    // Optional legal citation verification (VBHN non-operative & superseded decree checks)
    const citationChecks = [];
    for (const cite of voucher.cited_documents ?? []) {
      const cRes = await this.verifyCitation({
        ...cite,
        as_of_date: evaluationDate,
      });
      if (!cRes.ok) {
        decision = raiseDecision(decision, "WARN");
        citationChecks.push({
          cited_doc_number: cite.cited_doc_number,
          ok: false,
          error: cRes.error,
        });
        reasonsVi.push(
          `CẢNH BÁO (WARN) — Không thể xác minh trích dẫn "${cite.cited_doc_number}" (${cRes.error?.code}).`,
        );
        reasonsEn.push(
          `WARN — Could not verify citation "${cite.cited_doc_number}" (${cRes.error?.code}).`,
        );
        continue;
      }

      const cData = cRes.data;
      citationChecks.push({
        cited_doc_number: cData.cited_doc_number,
        ok: true,
        verdict: cData.verdict,
        effective_on_date: cData.effective_on_date,
        is_vbhn: cData.vbhn.is_vbhn,
        vbhn_warning_vi: cData.vbhn.warning_vi,
        vbhn_warning_en: cData.vbhn.warning_en,
        warnings: cData.evidence_pack?.warnings ?? [],
      });

      if (cData.vbhn.is_vbhn) {
        decision = raiseDecision(decision, "WARN");
        reasonsVi.push(`CẢNH BÁO VBHN (WARN) — ${cData.vbhn.warning_vi}`);
        reasonsEn.push(`VBHN WARNING (WARN) — ${cData.vbhn.warning_en}`);
      }
      if (
        cData.verdict === "contradicted" ||
        cData.verdict === "not_found" ||
        cData.citation_exists === false
      ) {
        decision = raiseDecision(decision, "HOLD");
        reasonsVi.push(
          `TẠM DỪNG (HOLD) — Trích dẫn pháp lý "${cData.cited_doc_number}" không tồn tại hoặc bị mâu thuẫn (${cData.verdict}, citation_exists=${cData.citation_exists}).`,
        );
        reasonsEn.push(
          `HOLD — Legal citation "${cData.cited_doc_number}" failed verification (${cData.verdict}, citation_exists=${cData.citation_exists}).`,
        );
      } else if (cData.verdict === "expired" || cData.effective_on_date === false) {
        decision = raiseDecision(decision, "WARN");
        reasonsVi.push(
          `CẢNH BÁO HIỆU LỰC (WARN) — Văn bản viện dẫn "${cData.cited_doc_number}" đã hết hiệu lực hoặc chưa có hiệu lực tại ngày ${evaluationDate}.`,
        );
        reasonsEn.push(
          `EFFECTIVENESS WARNING (WARN) — Cited document "${cData.cited_doc_number}" is expired or not effective on ${evaluationDate}.`,
        );
      } else if (cData.verdict !== "supported") {
        decision = raiseDecision(decision, "WARN");
        reasonsVi.push(
          `CẢNH BÁO TRÍCH DẪN (WARN) — Văn bản viện dẫn "${cData.cited_doc_number}" chỉ được xác minh một phần hoặc chưa rõ ràng (${cData.verdict ?? "unknown"}).`,
        );
        reasonsEn.push(
          `CITATION WARNING (WARN) — Cited document "${cData.cited_doc_number}" returned non-supported verdict (${cData.verdict ?? "unknown"}).`,
        );
      }
    }

    // Optional DVCQG TTHC checks (#545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP drift)
    const tthcChecks = [];
    for (const code of voucher.tthc_codes ?? []) {
      const pRes = await this.getProcedure(code, { asOfDate: evaluationDate, nowMs });
      if (!pRes.ok) {
        decision = raiseDecision(decision, "WARN");
        tthcChecks.push({ procedure_code: code, ok: false, error: pRes.error });
        reasonsVi.push(`CẢNH BÁO TTHC (WARN) — Không tra cứu được TTHC ${code} (${pRes.error?.code}).`);
        reasonsEn.push(`TTHC WARNING (WARN) — Could not fetch TTHC ${code} (${pRes.error?.code}).`);
        continue;
      }

      const pData = pRes.data;
      tthcChecks.push({
        procedure_code: pData.procedure_code,
        ok: true,
        name: pData.name,
        has_drift_alert: pData.has_drift_alert,
        drift_alerts: pData.drift_alerts,
        source_url: pData.source_url,
      });

      if (pData.has_drift_alert) {
        decision = raiseDecision(decision, "WARN");
        const firstDrift = pData.drift_alerts[0];
        reasonsVi.push(
          `CẢNH BÁO LỆCH CĂN CỨ TTHC (WARN) — TTHC ${pData.procedure_code}: ${firstDrift?.drift_message ?? "Phát hiện văn bản căn cứ pháp lý đã hết hiệu lực hoặc sửa đổi."}`,
        );
        reasonsEn.push(
          `TTHC DRIFT ALERT (WARN) — Procedure ${pData.procedure_code} references outdated legal basis (${firstDrift?.doc_number ?? "N/A"}: ${firstDrift?.drift_severity ?? "drift"}). Verify on https://dichvucong.gov.vn/.`,
        );
      }
    }

    return {
      decision,
      voucher,
      reasons_vi: reasonsVi,
      reasons_en: reasonsEn,
      einvoice_regime: einvoiceRegime,
      cashless_gate: cashlessGate,
      vendor_risk: vendorRiskSummary,
      dossier_checklist: dossierChecklist,
      citation_checks: citationChecks,
      tthc_checks: tthcChecks,
      disclaimer: BILINGUAL_DISCLAIMER,
    };
  }

  /**
   * End-to-end platform adapter entry point for MISA AMIS, Fast Accounting, or Base.vn.
   */
  async handlePlatformEvent(platform, payload, { nowMs = Date.now() } = {}) {
    if (platform === "misa_amis") {
      const normalized = normalizeMisaAmisPayload(payload);
      const evaluation = await this.evaluateVoucher(normalized, { nowMs });
      return renderMisaAmisResponse(evaluation);
    }

    if (platform === "fast_accounting") {
      const normalizedBatch = normalizeFastAccountingPayload(payload);
      if (normalizedBatch.validation_errors.length > 0) {
        return renderFastAccountingResponse(normalizedBatch, []);
      }

      // Accumulate org-scoped same-day supplier invoice totals across batch items so split cash invoices >= 5M trigger HOLD
      const buildSameDayKey = (item) => {
        const orgKey = (item.org_ref_id || "__default__").trim().toLowerCase() || "__default__";
        return JSON.stringify([orgKey, item.tax_code, item.invoice_date]);
      };
      const sameDayTotals = new Map();
      const sameDayCounts = new Map();
      for (const item of normalizedBatch.items) {
        if (
          item.record_kind === "invoice" &&
          item.tax_code &&
          item.invoice_date &&
          typeof item.total_amount_vnd === "number"
        ) {
          const key = buildSameDayKey(item);
          sameDayTotals.set(key, (sameDayTotals.get(key) ?? 0) + item.total_amount_vnd);
          sameDayCounts.set(key, (sameDayCounts.get(key) ?? 0) + 1);
        }
      }

      const evaluations = [];
      for (const item of normalizedBatch.items) {
        let effectiveItem = item;
        if (
          item.record_kind === "invoice" &&
          item.tax_code &&
          item.invoice_date &&
          typeof item.total_amount_vnd === "number"
        ) {
          const key = buildSameDayKey(item);
          if ((sameDayCounts.get(key) ?? 0) >= 2) {
            // Pass partial batch sum as a lower bound (known_same_day_min_vnd) so it triggers HOLD
            // when >= threshold without falsely treating the batch subset as an authoritative same_day_total_vnd.
            effectiveItem = {
              ...item,
              known_same_day_min_vnd: sameDayTotals.get(key),
            };
          }
        }
        evaluations.push(await this.evaluateVoucher(effectiveItem, { nowMs }));
      }
      return renderFastAccountingResponse(normalizedBatch, evaluations);
    }

    if (platform === "base_vn") {
      const normalized = normalizeBaseVnPayload(payload);
      const evaluation = await this.evaluateVoucher(normalized, { nowMs });
      return renderBaseVnResponse(evaluation);
    }

    throw new Error(`Unsupported accounting/workflow platform: "${String(platform)}".`);
  }

  /**
   * Handle inbound DOS Legal Watch webhook (`X-DOS-Legal-*`) with constant-time HMAC-SHA256,
   * ±300s replay tolerance, fail-closed missing action handler check, and `in_flight` eviction on error.
   */
  async handleDosLegalWebhook({ rawBody, headers, nowMs = Date.now(), requireActionHandler } = {}) {
    const mustHaveHandler =
      requireActionHandler !== undefined
        ? Boolean(requireActionHandler)
        : this.requireLegalWatchActionHandler;

    const verification = verifyDosLegalWatchWebhook({
      secret: this.dosLegalWebhookSecret,
      rawBody,
      headers,
      replayCache: this.replayCache,
      nowMs,
      toleranceSeconds: this.replayToleranceSeconds,
      markInFlight: true,
    });

    if (!verification.ok) {
      return {
        ok: false,
        status: verification.status,
        code: verification.code,
        delivery_id: verification.deliveryId ?? null,
        message: verification.message,
        disclaimer: BILINGUAL_DISCLAIMER,
      };
    }

    if (mustHaveHandler && !this.onLegalWatchEvent) {
      this.replayCache.delete(verification.deliveryId);
      return {
        ok: false,
        status: 503,
        code: "WEBHOOK_HANDLER_UNCONFIGURED",
        delivery_id: verification.deliveryId,
        message:
          "Fail-closed: onLegalWatchEvent handler is required unless auditOnly: true or requireLegalWatchActionHandler: false is explicitly configured.",
        disclaimer: BILINGUAL_DISCLAIMER,
      };
    }

    const event = verification.event;
    const eventType = typeof event.event_type === "string" ? event.event_type : "unknown";
    const isAdverseRiskEvent =
      eventType === "business.risk.detected" || eventType === "business.status.changed";

    const actionRecord = {
      delivery_id: verification.deliveryId,
      event_type: eventType,
      decision: isAdverseRiskEvent ? "HOLD" : "WARN",
      block_posting: isAdverseRiskEvent,
      tax_code: event.tax_code ?? null,
      doc_number: event.doc_number ?? null,
      doc_uri: event.doc_uri ?? event.node_uri ?? null,
      received_at: new Date(nowMs).toISOString(),
    };

    try {
      let handlerResult = null;
      if (this.onLegalWatchEvent) {
        handlerResult = await this.onLegalWatchEvent(event, actionRecord);
      }
      this.replayCache.markDone(verification.deliveryId, nowMs);
      return {
        ok: true,
        status: 200,
        code: "OK",
        delivery_id: verification.deliveryId,
        action: actionRecord,
        handler_result: handlerResult,
        disclaimer: BILINGUAL_DISCLAIMER,
      };
    } catch (err) {
      // Evict in_flight entry so legitimate DOS Legal Watch retries can succeed
      this.replayCache.delete(verification.deliveryId);
      return {
        ok: false,
        status: 500,
        code: "WEBHOOK_PROCESSING_FAILED",
        delivery_id: verification.deliveryId,
        message: redactSecrets(
          err instanceof Error ? err.message : String(err),
          this.getSecretsToRedact(),
        ),
        disclaimer: BILINGUAL_DISCLAIMER,
      };
    }
  }
}

export function createVnAccountingBridge(config = {}) {
  return new VnAccountingComplianceBridge(config);
}
