/**
 * Zero-dependency SAP Business One & Oracle NetSuite ERP Compliance & HMAC Webhook
 * Adapter for DOS Legal Core canonical REST APIs (`https://api.dos.ai/v1/law`).
 *
 * Canonical endpoints used:
 *   - POST /v1/law/risk/invoice-check
 *   - POST /v1/law/risk/lookup
 *   - POST /v1/law/compliance/impact
 *   - GET  /v1/law/case-law
 *   - GET  /v1/law/catalog
 *   - GET  /v1/law/hs-codes
 *   - GET  /v1/law/hs-codes/{code}
 *   - POST /v1/law/hs-codes/calculate
 *   - GET  /v1/law/procedures
 *   - GET  /v1/law/procedures/{codeOrSlug}
 *
 * @license Apache-2.0
 */

import http from "node:http";
import {
  BILINGUAL_DISCLAIMER,
  CANONICAL_CASE_LAW_ORIGIN,
  CANONICAL_DVCQG_ORIGIN,
  CATALOG_DEGRADED_WARNING,
  DEFAULT_API_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_REPLAY_TOLERANCE_SECONDS,
  DEFAULT_TIMEOUT_MS,
  DeliveryReplayCache,
  HS_NON_ADVICE_DISCLAIMER,
  MAX_HTTP_BODY_BYTES,
  PROCEDURE_DRIFT_SEVERITIES,
  PROCEDURE_DRIFT_SEVERITY_LABELS,
  PROCEDURE_NON_ADVICE_DISCLAIMER,
  fetchJsonStrict,
  formatVietnamIsoDate,
  normalizeCatalogQuery,
  normalizeHsDetailOptions,
  normalizeHsSearchQuery,
  normalizeIsoDate,
  normalizeProcedureDetailOptions,
  normalizeProcedureSearchQuery,
  redactSecrets,
  sanitizeCaseLawItems,
  sanitizeDvcqgSourceUrl,
  signDosLegalWatchPayload,
  toRawBodyBuffer,
  validateApiBaseUrl,
  verifyDosLegalWatchWebhook,
  verifyErpWebhookSignature,
} from "./security.mjs";
import {
  buildErpWritebackHints,
  evaluateAccountingGate,
  normalizeHsCalculateRequest,
  normalizeNetSuitePayload,
  normalizeSapBusinessOnePayload,
} from "./normalizers.mjs";

export * from "./security.mjs";
export * from "./normalizers.mjs";

const FDI_COMPLIANCE_DOMAINS = new Set([
  "tax",
  "accounting",
  "einvoice",
  "e-invoices",
  "customs",
  "trade",
  "enterprise",
  "commerce",
  "investment",
  "labor",
]);

const PROCEDURE_DRIFT_SEVERITY_SET = new Set(PROCEDURE_DRIFT_SEVERITIES);
const VBHN_DOC_TYPES = new Set(["vbhn", "consolidated"]);
const VBHN_NUMBER_PATTERN = /\bVBHN\b/i;

// ---------------------------------------------------------------------------
// VBHN separation, Catalog annotation, and TTHC drift helpers
// ---------------------------------------------------------------------------

/**
 * Separate operative amending acts from reference-only consolidated texts (VBHN)
 * in a `POST /v1/law/compliance/impact` response.
 */
export function extractVbhnSeparation(impactResponse) {
  const diff = impactResponse?.diff_summary ?? {};
  const operativeAmendingActs = Array.isArray(diff.operative_amending_acts)
    ? diff.operative_amending_acts
        .filter((act) => act && typeof act === "object")
        .map((act) => ({
          doc_uri: act.doc_uri,
          doc_number: act.doc_number ?? null,
          effective_date: act.effective_date ?? null,
          relation_type: act.relation_type ?? "amends",
          affected_node_uris: Array.isArray(act.affected_node_uris) ? act.affected_node_uris : [],
        }))
    : [];

  if (operativeAmendingActs.length === 0 && diff.amending_doc_uri) {
    operativeAmendingActs.push({
      doc_uri: diff.amending_doc_uri,
      doc_number: diff.amending_doc_number ?? null,
      effective_date: diff.amendment_effective_date ?? null,
      relation_type: "amends",
      affected_node_uris: [],
    });
  }

  const consolidatedReferenceVbhn =
    diff.consolidated_source_doc_uri || diff.consolidated_source_doc_number
      ? {
          doc_uri: diff.consolidated_source_doc_uri ?? null,
          doc_number: diff.consolidated_source_doc_number ?? null,
          effective_date: diff.consolidated_source_effective_date ?? null,
          is_reference_only: true,
        }
      : null;

  return {
    operative_amending_acts: operativeAmendingActs,
    consolidated_reference_vbhn: consolidatedReferenceVbhn,
    human_review_required: impactResponse?.human_review_required !== false,
  };
}

/**
 * Annotate `GET /v1/law/catalog` items so VBHN (Văn bản hợp nhất) consolidated texts
 * are explicitly flagged as editorial, non-operative references.
 */
export function annotateCatalogItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const docType = typeof item.doc_type === "string" ? item.doc_type.trim().toLowerCase() : "";
      const docUri = typeof item.doc_uri === "string" ? item.doc_uri.trim().toLowerCase() : "";
      const docNumber = typeof item.doc_number === "string" ? item.doc_number : "";
      const isVbhn =
        VBHN_DOC_TYPES.has(docType) ||
        docUri.startsWith("vn/vbhn/") ||
        VBHN_NUMBER_PATTERN.test(docNumber);

      return {
        ...item,
        is_vbhn: isVbhn,
        is_reference_only: isVbhn,
        vbhn_notice: isVbhn
          ? "VBHN (Văn bản hợp nhất) — editorial consolidated reference only, non-operative; cite the underlying operative statute and amending acts."
          : null,
      };
    });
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
      id: basis.id ?? null,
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

/**
 * Count legal-basis entries that could not be linked to a canonical VBQPPL document.
 */
export function countUnlinkedLegalBases(detail) {
  const totalCount =
    typeof detail?.legal_basis_count === "number" && Number.isFinite(detail.legal_basis_count)
      ? Math.max(0, Math.trunc(detail.legal_basis_count))
      : 0;
  const linkedCount =
    typeof detail?.linked_legal_basis_count === "number" &&
    Number.isFinite(detail.linked_legal_basis_count)
      ? Math.max(0, Math.trunc(detail.linked_legal_basis_count))
      : 0;
  const counterGap = Math.max(0, totalCount - linkedCount);
  const legalBases = Array.isArray(detail?.legal_bases) ? detail.legal_bases : [];
  const arrayUnlinked = legalBases.filter(
    (basis) =>
      basis &&
      typeof basis === "object" &&
      (typeof basis.doc_uri !== "string" || basis.doc_uri.trim() === ""),
  ).length;
  return Math.max(counterGap, arrayUnlinked);
}

function sanitizeProcedureSummary(item) {
  if (!item || typeof item !== "object") return item;
  const safeUrl = sanitizeDvcqgSourceUrl(item.source_url);
  return {
    ...item,
    source_url: safeUrl,
    source_url_verified: safeUrl !== null,
  };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Render an XSS-safe HTML summary for a TTHC procedure detail & drift alerts
 * suitable for SAP Business One attachment memos or NetSuite compliance notes.
 */
export function formatProcedureDetailHtml(detail) {
  const code = detail?.procedure_code ?? detail?.slug ?? "N/A";
  const name = detail?.name ?? "Administrative Procedure (TTHC)";
  const agency = detail?.promulgating_agency_name ?? detail?.executing_agencies ?? "N/A";
  const asOfDate = detail?.as_of_date ?? "N/A";
  const safeSourceUrl = sanitizeDvcqgSourceUrl(detail?.source_url);
  const driftAlerts = Array.isArray(detail?.drift_alerts)
    ? detail.drift_alerts
    : extractProcedureDriftAlerts(detail);
  const hasDrift = Boolean(detail?.has_drift_alert) || driftAlerts.length > 0;
  const unlinkedCount =
    typeof detail?.unlinked_legal_basis_count === "number" &&
    Number.isFinite(detail.unlinked_legal_basis_count)
      ? Math.max(0, Math.trunc(detail.unlinked_legal_basis_count))
      : countUnlinkedLegalBases(detail);

  const heading = `[DOS Legal] TTHC ${code} — ${name}`;
  const metaLines = [
    `Procedure Code: ${code}`,
    `Agency: ${agency}`,
    `Full-Process Online: ${detail?.is_full_process ? "Yes (DVC trực tuyến toàn trình)" : "No / Partial"}`,
    `As-of Date: ${asOfDate}`,
    `Legal Bases Linked: ${detail?.linked_legal_basis_count ?? 0}/${detail?.legal_basis_count ?? 0}`,
  ];
  const metaHtml = metaLines.map((line) => `<li>${escapeHtml(line)}</li>`).join("");

  let driftHtml = "";
  if (hasDrift) {
    const alertItems =
      driftAlerts.length > 0
        ? driftAlerts
            .map((alert) => {
              const label = alert.drift_severity_label || alert.drift_severity || "DRIFT";
              const msg = alert.drift_message ? ` — ${alert.drift_message}` : "";
              const uri = alert.doc_uri ? ` [${alert.doc_uri}]` : "";
              return `<li><strong>${escapeHtml(label)}</strong>: ${escapeHtml(alert.doc_number)} (${escapeHtml(alert.title)})${escapeHtml(msg)}${escapeHtml(uri)}</li>`;
            })
            .join("")
        : `<li>${escapeHtml("Legal-basis drift detected; verify linked VBQPPL effectiveness before filing.")}</li>`;
    driftHtml +=
      `<p><strong>${escapeHtml("⚠️ CẢNH BÁO LỆCH CĂN CỨ PHÁP LÝ (LEGAL-BASIS DRIFT ALERT)")}</strong></p>` +
      `<ul>${alertItems}</ul>`;
  }
  if (unlinkedCount > 0) {
    driftHtml +=
      `<p><strong>${escapeHtml("⚠️ CẢNH BÁO CĂN CỨ CHƯA LIÊN KẾT (UNLINKED LEGAL BASES)")}</strong>: ` +
      `${escapeHtml(`${unlinkedCount} legal basis document(s) not linked to VBQPPL; verify manually on ${CANONICAL_DVCQG_ORIGIN}.`)}</p>`;
  }
  if (!hasDrift && unlinkedCount === 0) {
    driftHtml = `<p>${escapeHtml(`No legal-basis drift detected as of ${asOfDate}.`)}</p>`;
  }

  const sourceHtml = safeSourceUrl
    ? `<p>Official DVCQG Source: <a href="${escapeHtml(safeSourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(safeSourceUrl)}</a></p>`
    : `<p>${escapeHtml("Official DVCQG Source: Unverified or unavailable (blocked non-dichvucong.gov.vn URL).")}</p>`;

  return (
    `<p><strong>${escapeHtml(heading)}</strong></p>` +
    `<ul>${metaHtml}</ul>` +
    driftHtml +
    sourceHtml +
    `<p><small><strong>Disclaimer (EN):</strong> ${escapeHtml(PROCEDURE_NON_ADVICE_DISCLAIMER.en)}<br/>` +
    `<strong>Miễn trừ trách nhiệm (VI):</strong> ${escapeHtml(PROCEDURE_NON_ADVICE_DISCLAIMER.vi)}</small></p>`
  );
}

// ---------------------------------------------------------------------------
// Deterministic offline dry-run fixtures (#545 aligned)
// ---------------------------------------------------------------------------

function resolveOfflineCashlessRequirement(amountVnd) {
  if (typeof amountVnd !== "number" || !Number.isFinite(amountVnd)) {
    return "unknown_amount";
  }
  return amountVnd >= 5_000_000 ? "mandatory" : "conditional_on_same_day_total";
}

const DECREE_254_2026_EFFECTIVE_DATE = "2026-07-01";
const DECREE_70_2025_EFFECTIVE_DATE = "2025-06-01";

function buildOfflineEinvoiceCitations(invoiceDate, detailed = false) {
  if (typeof invoiceDate === "string" && invoiceDate >= DECREE_254_2026_EFFECTIVE_DATE) {
    return [
      {
        node_uri: "vn/nd/2026/254-nd-cp",
        doc_number: "254/2026/NĐ-CP",
        heading:
          "Nghị định 254/2026/NĐ-CP quy định về hóa đơn, chứng từ (thay thế NĐ 123/2020/NĐ-CP & 70/2025/NĐ-CP từ 2026-07-01; ngoại lệ chuyển tiếp biên lai giấy Điều 44(2) đến 2026-12-31)",
      },
    ];
  }
  if (detailed) {
    const citations = [
      {
        node_uri: "vn/nd/2020/123-nd-cp/art-10",
        doc_number: "123/2020/NĐ-CP",
        heading: "Điều 10 — Nội dung của hóa đơn",
      },
    ];
    if (typeof invoiceDate !== "string" || invoiceDate >= DECREE_70_2025_EFFECTIVE_DATE) {
      citations.push({
        node_uri: "vn/nd/2025/70-nd-cp",
        doc_number: "70/2025/NĐ-CP",
        heading: "Nghị định sửa đổi, bổ sung Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ",
      });
    }
    return citations;
  }
  return [
    {
      node_uri: "vn/nd/2020/123-nd-cp",
      doc_number: "123/2020/NĐ-CP",
      heading: "Nghị định quy định về hóa đơn, chứng từ",
    },
  ];
}

function buildOfflineInvoiceRiskFixture(request) {
  const cashlessReq = resolveOfflineCashlessRequirement(request.invoice_amount_vnd);
  if (request.tax_code === "0312345678") {
    return {
      tax_code: request.tax_code,
      invoice_date: request.invoice_date,
      temporal_verdict: "issued_before_notice",
      earliest_subsequent_adverse_notice_date: "2026-02-10",
      triggering_notices: [],
      applicable_regime: {
        regime_label: "Nghị định 181/2025/NĐ-CP (ngưỡng 5.000.000 VND)",
        gate4_approved: true,
        cashless_proof_required: cashlessReq,
        cashless_threshold_vnd: 5_000_000,
      },
      business_risk_summary: {
        overall_status: "adverse_bulletin_recorded",
        confirmed_signals: [],
        entity_profile: { degraded: false },
      },
      explanatory_dossier_checklist: [
        {
          item_code: "CONTRACT_AND_INVOICE",
          title_vi: "Hợp đồng kinh tế và hóa đơn GTGT hợp pháp",
          required_level: "mandatory",
          notes_vi: "Lưu bản gốc hợp đồng, phụ lục và hóa đơn phát hành trước ngày thông báo rủi ro.",
        },
        {
          item_code: "CASHLESS_PAYMENT_PROOF",
          title_vi: "Chứng từ thanh toán không dùng tiền mặt qua ngân hàng",
          required_level: "mandatory",
          notes_vi: "Ủy nhiệm chi / sao kê ngân hàng khớp đúng thông tin bên bán và giá trị hóa đơn.",
        },
        {
          item_code: "DELIVERY_AND_WAREHOUSE",
          title_vi: "Biên bản bàn giao, vận đơn và phiếu nhập kho",
          required_level: "mandatory",
          notes_vi: "Chứng minh giao dịch mua bán hàng hóa/dịch vụ phát sinh có thật.",
        },
      ],
      statutory_citations: buildOfflineEinvoiceCitations(request.invoice_date, true),
    };
  }
  if (request.tax_code === "0309999999") {
    return {
      tax_code: request.tax_code,
      invoice_date: request.invoice_date,
      temporal_verdict: "issued_during_adverse_notice_window",
      earliest_subsequent_adverse_notice_date: null,
      triggering_notices: [
        {
          notice_type: "tax_abandoned_address",
          notice_number: "TB-2026/CCT-Q1-099",
          notice_date: "2026-06-28",
        },
      ],
      applicable_regime: {
        regime_label: "Nghị định 181/2025/NĐ-CP (ngưỡng 5.000.000 VND)",
        gate4_approved: true,
        cashless_proof_required: cashlessReq,
        cashless_threshold_vnd: 5_000_000,
      },
      business_risk_summary: {
        overall_status: "adverse_bulletin_recorded",
        confirmed_signals: [{ notice_type: "tax_abandoned_address", is_active: true }],
        entity_profile: { degraded: false },
      },
      explanatory_dossier_checklist: [],
      statutory_citations: buildOfflineEinvoiceCitations(request.invoice_date, false),
    };
  }
  return {
    tax_code: request.tax_code,
    invoice_date: request.invoice_date,
    temporal_verdict: "no_notice_recorded_verify_directly",
    earliest_subsequent_adverse_notice_date: null,
    triggering_notices: [],
    applicable_regime: {
      regime_label: "Nghị định 181/2025/NĐ-CP (ngưỡng 5.000.000 VND)",
      gate4_approved: true,
      cashless_proof_required: cashlessReq,
      cashless_threshold_vnd: 5_000_000,
    },
    business_risk_summary: {
      overall_status: "no_adverse_record",
      confirmed_signals: [],
      entity_profile: { degraded: false },
    },
    explanatory_dossier_checklist: [],
    statutory_citations: buildOfflineEinvoiceCitations(request.invoice_date, false),
  };
}

function buildOfflineBusinessRiskFixture(request) {
  if (request.tax_code === "0309999999") {
    return {
      tax_code: request.tax_code,
      overall_status: "tax_status_abnormal",
      confirmed_signals: [
        {
          notice_type: "tax_abandoned_address",
          notice_number: "TB-2026/CCT-Q1-099",
          is_active: true,
        },
      ],
      entity_profile: { degraded: false },
    };
  }
  return {
    tax_code: request.tax_code,
    overall_status: "no_adverse_record",
    confirmed_signals: [],
    entity_profile: { degraded: false },
  };
}

function buildOfflineHsCalculateFixture(body) {
  const currency = body.currency ?? "VND";
  const cifVnd =
    currency === "USD" ? Math.round(body.cif_value * body.exchange_rate_vnd) : Math.round(body.cif_value);
  const regime = body.regime ?? "MFN";
  const importRatePct =
    body.hs_code === "09012110"
      ? regime === "EVFTA"
        ? 0
        : 15
      : regime === "ACFTA" || regime === "ATIGA" || regime === "EVFTA"
        ? 0
        : 5;
  const sctRatePct = body.sct_rate_pct ?? 0;
  const vatRatePct = body.vat_rate_pct ?? 10;

  const importDutyVnd = Math.round((cifVnd * importRatePct) / 100);
  const sctVnd = Math.round(((cifVnd + importDutyVnd) * sctRatePct) / 100);
  const vatVnd = Math.round(((cifVnd + importDutyVnd + sctVnd) * vatRatePct) / 100);
  const totalTaxVnd = importDutyVnd + sctVnd + vatVnd;

  return {
    offline_sample: true,
    hs_code: body.hs_code,
    regime,
    as_of: body.as_of ?? formatVietnamIsoDate(),
    currency,
    cif_value: body.cif_value,
    exchange_rate_vnd: body.exchange_rate_vnd ?? null,
    cif_value_vnd: cifVnd,
    import_duty_rate_pct: importRatePct,
    import_duty_vnd: importDutyVnd,
    sct_rate_pct: sctRatePct,
    sct_vnd: sctVnd,
    vat_rate_pct: vatRatePct,
    vat_vnd: vatVnd,
    total_tax_vnd: totalTaxVnd,
    landed_cost_vnd: cifVnd + totalTaxVnd,
    co_form: regime === "EVFTA" ? "EUR.1" : regime === "ACFTA" ? "Form E" : null,
  };
}

function buildOfflineProcedureDetailFixture(codeOrSlug, asOfDate) {
  const safeUrl = sanitizeDvcqgSourceUrl(
    `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${encodeURIComponent(codeOrSlug)}`,
  );

  if (codeOrSlug === "1.001193") {
    return {
      offline_sample: true,
      procedure_code: "1.001193",
      slug: "1.001193",
      name: "Đăng ký khai sinh",
      promulgating_agency_name: "Bộ Tư pháp",
      is_full_process: true,
      as_of_date: asOfDate,
      source_url: safeUrl,
      legal_basis_count: 1,
      linked_legal_basis_count: 1,
      has_drift_alert: false,
      legal_bases: [
        {
          id: "lb-1001193-1",
          doc_number: "60/2014/QH13",
          linked_doc_title: "Luật Hộ tịch",
          doc_uri: "vn/luat/2014/60-2014-qh13",
          effectiveness_status: "effective",
          is_partially_repealed: false,
          drift_alert: false,
          drift_severity: null,
          drift_message: null,
        },
      ],
    };
  }

  if (codeOrSlug === "1.004602") {
    return {
      offline_sample: true,
      procedure_code: "1.004602",
      slug: "1.004602",
      name: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
      promulgating_agency_name: "Bộ Văn hóa, Thể thao và Du lịch",
      is_full_process: true,
      as_of_date: asOfDate,
      source_url: safeUrl,
      legal_basis_count: 1,
      linked_legal_basis_count: 1,
      has_drift_alert: false,
      legal_bases: [
        {
          id: "lb-1004602-1",
          doc_number: "09/2017/QH14",
          linked_doc_title: "Luật Du lịch",
          doc_uri: "vn/luat/2017/09-2017-qh14",
          effectiveness_status: "effective",
          is_partially_repealed: false,
          drift_alert: false,
          drift_severity: null,
          drift_message: null,
        },
      ],
    };
  }

  return {
    offline_sample: true,
    procedure_code: codeOrSlug,
    slug: codeOrSlug,
    name:
      codeOrSlug === "2.002043"
        ? "Đăng ký thành lập công ty cổ phần"
        : `Thủ tục hành chính ${codeOrSlug}`,
    promulgating_agency_name: "Bộ Tài chính (ĐKKD)",
    is_full_process: true,
    as_of_date: asOfDate,
    source_url: safeUrl,
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    has_drift_alert: true,
    legal_bases: [
      {
        id: `lb-${codeOrSlug}-1`,
        doc_number: "01/2021/NĐ-CP",
        linked_doc_title: "Nghị định về đăng ký doanh nghiệp",
        doc_uri: "vn/nd/2021/01-nd-cp",
        effectiveness_status: "expired",
        is_partially_repealed: false,
        drift_alert: true,
        drift_severity: "expired",
        drift_message:
          "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01); confirm latest filing checklist on DVCQG.",
      },
    ],
  };
}

function buildOfflineImpactFixture(request) {
  return {
    offline_sample: true,
    doc_uri: request.doc_uri ?? request.node_uri ?? "vn/nd/2025/168-nd-cp",
    human_review_required: true,
    diff_summary: {
      operative_amending_acts: [
        {
          doc_uri: "vn/nd/2025/168-nd-cp",
          doc_number: "168/2025/NĐ-CP",
          effective_date: "2025-07-01",
          relation_type: "replaces",
          affected_node_uris: ["vn/nd/2021/01-nd-cp"],
        },
      ],
      consolidated_source_doc_uri: "vn/vbhn/2025/05-vbhn-btc",
      consolidated_source_doc_number: "05/VBHN-BTC",
      consolidated_source_effective_date: "2025-08-01",
    },
  };
}

function buildOfflineCaseLawFixture() {
  return {
    items: [
      {
        slug: "an-le-so-09-2016-al",
        precedent_number: "09/2016/AL",
        title: "Án lệ số 09/2016/AL về xác định lãi suất nợ quá hạn trong hợp đồng mua bán hàng hóa",
        status: "active",
        domain_slug: "kinh-doanh-thuong-mai",
        source_url: `${CANONICAL_CASE_LAW_ORIGIN}webcenter/portal/anle/chitietanle?dDocName=TAND000009`,
        effective_date: "2016-11-01",
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// SapNetSuiteComplianceAdapter
// ---------------------------------------------------------------------------

export class SapNetSuiteComplianceAdapter {
  constructor({
    apiKey = "",
    baseUrl = DEFAULT_API_BASE_URL,
    allowLoopbackHttp = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    replayCache = new DeliveryReplayCache(),
    fetchImpl = globalThis.fetch,
    offline = false,
    sapWebhookSecret = null,
    netsuiteWebhookSecret = null,
    dosLegalWebhookSecret = null,
    onLegalWatchAction = null,
    requireLegalWatchActionHandler = undefined,
    auditOnly = false,
    erpBaseCurrency = null,
  } = {}) {
    this.offline = Boolean(offline);
    if (!this.offline && (typeof apiKey !== "string" || apiKey.trim().length === 0)) {
      throw new Error("apiKey is required when offline mode is disabled.");
    }
    if (onLegalWatchAction !== null && typeof onLegalWatchAction !== "function") {
      throw new Error("onLegalWatchAction must be a function when provided.");
    }
    this.apiKey = typeof apiKey === "string" ? apiKey.trim() : "";
    this.baseUrl = validateApiBaseUrl(baseUrl, { allowLoopbackHttp });
    this.timeoutMs = timeoutMs;
    this.maxResponseBytes = maxResponseBytes;
    this.replayCache = replayCache;
    this.fetchImpl = fetchImpl;
    this.sapWebhookSecret = sapWebhookSecret;
    this.netsuiteWebhookSecret = netsuiteWebhookSecret;
    this.dosLegalWebhookSecret = dosLegalWebhookSecret;
    this.onLegalWatchAction = onLegalWatchAction;
    this.auditOnly = Boolean(auditOnly);
    this._explicitRequireActionHandler = requireLegalWatchActionHandler !== undefined;
    this.requireLegalWatchActionHandler =
      requireLegalWatchActionHandler !== undefined ? Boolean(requireLegalWatchActionHandler) : false;
    this.erpBaseCurrency = erpBaseCurrency;
  }

  getSecretsToRedact() {
    return [
      this.apiKey,
      this.sapWebhookSecret,
      this.netsuiteWebhookSecret,
      this.dosLegalWebhookSecret,
    ].filter((s) => typeof s === "string" && s.trim().length >= 6);
  }

  async #requestJson(path, { method = "GET", body = undefined, query = undefined } = {}) {
    const url = new URL(`${this.baseUrl}${path}`);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && String(v).trim() !== "") {
          url.searchParams.set(k, String(v));
        }
      }
    }

    return fetchJsonStrict(url.toString(), {
      method,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
      },
      body,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: this.getSecretsToRedact(),
      fetchImpl: this.fetchImpl,
    });
  }

  async checkInvoiceVendorRisk(request) {
    if (this.offline) {
      return { ok: true, status: 200, error: null, data: buildOfflineInvoiceRiskFixture(request) };
    }
    return this.#requestJson("/risk/invoice-check", { method: "POST", body: request });
  }

  async checkBusinessRisk(request) {
    if (this.offline) {
      return { ok: true, status: 200, error: null, data: buildOfflineBusinessRiskFixture(request) };
    }
    return this.#requestJson("/risk/lookup", { method: "POST", body: request });
  }

  async assessRegulatoryImpact(request) {
    if (this.offline) {
      return { ok: true, status: 200, error: null, data: buildOfflineImpactFixture(request) };
    }
    return this.#requestJson("/compliance/impact", { method: "POST", body: request });
  }

  async searchCaseLaw(query = {}) {
    if (this.offline) {
      return { ok: true, status: 200, error: null, data: buildOfflineCaseLawFixture() };
    }
    return this.#requestJson("/case-law", { method: "GET", query });
  }

  /**
   * Browse the canonical DOS Legal Core catalog (`GET /v1/law/catalog`).
   */
  async browseCatalog(params = {}) {
    const normalized = normalizeCatalogQuery(params);
    if (!normalized.valid) {
      return {
        ok: false,
        status: 400,
        headers: { "Cache-Control": "no-store" },
        error: { code: normalized.code, status: 400, message: normalized.message },
        data: null,
        disclaimer: BILINGUAL_DISCLAIMER,
      };
    }

    const res = this.offline
      ? {
          ok: true,
          status: 200,
          data: {
            offline_sample: true,
            degraded: false,
            items: [
              {
                doc_uri: "vn/nd/2025/168-nd-cp",
                doc_number: "168/2025/NĐ-CP",
                doc_type: "nd",
                title: "Nghị định về đăng ký doanh nghiệp",
                status: "effective",
              },
            ],
          },
        }
      : await this.#requestJson("/catalog", { method: "GET", query: normalized.query });

    if (!res.ok) {
      return {
        ok: false,
        status: 502,
        headers: { "Cache-Control": "no-store" },
        error: res.error,
        data: null,
        disclaimer: BILINGUAL_DISCLAIMER,
      };
    }

    const degraded = res.data?.degraded === true;
    const degradedWarning = degraded ? CATALOG_DEGRADED_WARNING : null;
    const headers = degraded ? { "Cache-Control": "no-store" } : {};
    const items = annotateCatalogItems(res.data?.items);

    return {
      ok: true,
      status: res.status,
      headers,
      error: null,
      data: {
        ...res.data,
        items,
        has_vbhn_references: items.some((item) => item.is_vbhn),
        degraded,
        degraded_warning: degradedWarning,
        disclaimer: BILINGUAL_DISCLAIMER,
      },
      disclaimer: BILINGUAL_DISCLAIMER,
    };
  }

  /**
   * Search Vietnam HS codes (`GET /v1/law/hs-codes`).
   */
  async searchHsCodes(params = {}) {
    const normalized = normalizeHsSearchQuery(params);
    if (!normalized.valid) {
      return {
        ok: false,
        status: 400,
        headers: { "Cache-Control": "no-store" },
        error: { code: normalized.code, status: 400, message: normalized.message },
        data: null,
        disclaimer: HS_NON_ADVICE_DISCLAIMER,
      };
    }

    const res = this.offline
      ? {
          ok: true,
          status: 200,
          data: {
            offline_sample: true,
            items: [
              {
                code: "09012110",
                code_formatted: "0901.21.10",
                description_vi: "Cà phê rang",
                mfn_rate_pct: 15,
                best_fta_regime: "EVFTA",
                best_fta_rate_pct: 0,
              },
            ],
          },
        }
      : await this.#requestJson("/hs-codes", { method: "GET", query: normalized.query });

    if (!res.ok) {
      return {
        ok: false,
        status: 502,
        headers: { "Cache-Control": "no-store" },
        error: res.error,
        data: null,
        disclaimer: HS_NON_ADVICE_DISCLAIMER,
      };
    }

    return {
      ok: true,
      status: res.status,
      headers: {},
      error: null,
      data: { ...res.data, disclaimer: HS_NON_ADVICE_DISCLAIMER },
      disclaimer: HS_NON_ADVICE_DISCLAIMER,
    };
  }

  /**
   * Fetch HS code detail & MFN/FTA/VAT/SCT rates (`GET /v1/law/hs-codes/{code}`).
   */
  async getHsCodeDetail(code, options = {}) {
    const normalized = normalizeHsDetailOptions(code, options);
    if (!normalized.valid) {
      return {
        ok: false,
        status: 400,
        headers: { "Cache-Control": "no-store" },
        error: { code: normalized.code, status: 400, message: normalized.message },
        data: null,
        disclaimer: HS_NON_ADVICE_DISCLAIMER,
      };
    }

    const res = this.offline
      ? {
          ok: true,
          status: 200,
          data: {
            offline_sample: true,
            code: normalized.hsCode,
            mfn_rate_pct: normalized.hsCode === "09012110" ? 15 : 5,
            best_fta_regime: normalized.query.regime ?? "EVFTA",
            best_fta_rate_pct: 0,
          },
        }
      : await this.#requestJson(`/hs-codes/${encodeURIComponent(normalized.hsCode)}`, {
          method: "GET",
          query: Object.keys(normalized.query).length > 0 ? normalized.query : undefined,
        });

    if (!res.ok) {
      return {
        ok: false,
        status: res.status === 404 ? 404 : 502,
        headers: { "Cache-Control": "no-store" },
        error: res.error,
        data: null,
        disclaimer: HS_NON_ADVICE_DISCLAIMER,
      };
    }

    return {
      ok: true,
      status: res.status,
      headers: {},
      error: null,
      data: { ...res.data, disclaimer: HS_NON_ADVICE_DISCLAIMER },
      disclaimer: HS_NON_ADVICE_DISCLAIMER,
    };
  }

  /**
   * Calculate Vietnam import duty, SCT, VAT, and landed cost (`POST /v1/law/hs-codes/calculate`).
   */
  async calculateHsTariff(payload = {}) {
    const normalized = normalizeHsCalculateRequest(payload, {
      baseCurrency: this.erpBaseCurrency,
      localCurrency: this.erpBaseCurrency,
    });
    if (!normalized.valid) {
      return {
        ok: false,
        status: 400,
        headers: { "Cache-Control": "no-store" },
        error: { code: normalized.code, status: 400, message: normalized.message },
        data: null,
        disclaimer: HS_NON_ADVICE_DISCLAIMER,
      };
    }

    const res = this.offline
      ? { ok: true, status: 200, data: buildOfflineHsCalculateFixture(normalized.body) }
      : await this.#requestJson("/hs-codes/calculate", {
          method: "POST",
          body: normalized.body,
        });

    if (!res.ok) {
      return {
        ok: false,
        status: res.status === 404 ? 404 : 502,
        headers: { "Cache-Control": "no-store" },
        error: res.error,
        data: null,
        disclaimer: HS_NON_ADVICE_DISCLAIMER,
      };
    }

    return {
      ok: true,
      status: res.status,
      headers: {},
      error: null,
      data: { ...res.data, disclaimer: HS_NON_ADVICE_DISCLAIMER },
      disclaimer: HS_NON_ADVICE_DISCLAIMER,
    };
  }

  /**
   * Search Vietnam Administrative Procedures (TTHC) (`GET /v1/law/procedures`).
   */
  async searchProcedures(params = {}) {
    const normalized = normalizeProcedureSearchQuery(params);
    if (!normalized.valid) {
      return {
        ok: false,
        status: 400,
        headers: { "Cache-Control": "no-store" },
        error: { code: normalized.code, status: 400, message: normalized.message },
        data: null,
        disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
      };
    }

    const res = this.offline
      ? {
          ok: true,
          status: 200,
          data: {
            offline_sample: true,
            items: [
              buildOfflineProcedureDetailFixture("1.001193", formatVietnamIsoDate()),
              buildOfflineProcedureDetailFixture("1.004602", formatVietnamIsoDate()),
              buildOfflineProcedureDetailFixture("2.002043", formatVietnamIsoDate()),
            ],
          },
        }
      : await this.#requestJson("/procedures", {
          method: "GET",
          query: Object.keys(normalized.query).length > 0 ? normalized.query : undefined,
        });

    if (!res.ok) {
      return {
        ok: false,
        status: 502,
        headers: { "Cache-Control": "no-store" },
        error: res.error,
        data: null,
        disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
      };
    }

    const items = Array.isArray(res.data?.items)
      ? res.data.items.map((item) => sanitizeProcedureSummary(item))
      : [];

    return {
      ok: true,
      status: res.status,
      headers: {},
      error: null,
      data: {
        ...res.data,
        items,
        has_any_drift_alert: items.some((item) => Boolean(item?.has_drift_alert)),
        disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
      },
      disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
    };
  }

  /**
   * Fetch TTHC detail & legal-basis drift alerts (`GET /v1/law/procedures/{codeOrSlug}`).
   */
  async getProcedureDetail(codeOrSlug, options = {}) {
    const normalized = normalizeProcedureDetailOptions(codeOrSlug, options);
    if (!normalized.valid) {
      return {
        ok: false,
        status: 400,
        headers: { "Cache-Control": "no-store" },
        error: { code: normalized.code, status: 400, message: normalized.message },
        data: null,
        disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
      };
    }

    const asOfDate = normalized.query.as_of_date ?? formatVietnamIsoDate();
    const res = this.offline
      ? { ok: true, status: 200, data: buildOfflineProcedureDetailFixture(normalized.codeOrSlug, asOfDate) }
      : await this.#requestJson(`/procedures/${encodeURIComponent(normalized.codeOrSlug)}`, {
          method: "GET",
          query: Object.keys(normalized.query).length > 0 ? normalized.query : undefined,
        });

    if (!res.ok) {
      return {
        ok: false,
        status: res.status === 404 ? 404 : 502,
        headers: { "Cache-Control": "no-store" },
        error: res.error,
        data: null,
        disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
      };
    }

    const safeSourceUrl = sanitizeDvcqgSourceUrl(res.data?.source_url);
    const driftAlerts = extractProcedureDriftAlerts(res.data);
    const hasDriftAlert = Boolean(res.data?.has_drift_alert) || driftAlerts.length > 0;
    const unlinkedLegalBasisCount = countUnlinkedLegalBases(res.data);
    const enriched = {
      ...res.data,
      source_url: safeSourceUrl,
      source_url_verified: safeSourceUrl !== null,
      has_drift_alert: hasDriftAlert,
      drift_alert_count: driftAlerts.length,
      drift_alerts: driftAlerts,
      unlinked_legal_basis_count: unlinkedLegalBasisCount,
      human_review_required: hasDriftAlert || unlinkedLegalBasisCount > 0,
      disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
    };
    enriched.erp_note_html = formatProcedureDetailHtml(enriched);

    return {
      ok: true,
      status: res.status,
      headers: {},
      error: null,
      data: enriched,
      disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER,
    };
  }

  // -------------------------------------------------------------------------
  // ERP vendor/invoice screening & inbound webhook handlers
  // -------------------------------------------------------------------------

  async #evaluateNormalizedRecord(normalization) {
    if (!normalization.valid) {
      return evaluateAccountingGate({ kind: normalization.kind, normalization });
    }
    const result =
      normalization.kind === "invoice"
        ? await this.checkInvoiceVendorRisk(normalization.invoiceCheckRequest)
        : await this.checkBusinessRisk(normalization.businessRiskRequest);

    if (!result.ok) {
      return evaluateAccountingGate({
        kind: normalization.kind,
        normalization,
        upstreamError: result.error,
      });
    }

    return evaluateAccountingGate({
      kind: normalization.kind,
      normalization,
      response: result.data,
    });
  }

  async screenSapBusinessOneRecord(payload) {
    const normalization = normalizeSapBusinessOnePayload(payload, {
      localCurrency: this.erpBaseCurrency,
    });
    const gate = await this.#evaluateNormalizedRecord(normalization);
    return { normalization, gate, disclaimer: BILINGUAL_DISCLAIMER };
  }

  async screenNetSuiteRecord(payload) {
    const normalization = normalizeNetSuitePayload(payload, {
      baseCurrency: this.erpBaseCurrency,
    });
    const gate = await this.#evaluateNormalizedRecord(normalization);
    return { normalization, gate, disclaimer: BILINGUAL_DISCLAIMER };
  }

  async screenErpBatch(records, erp = "sap_b1") {
    if (!Array.isArray(records)) {
      throw new Error("records must be an array.");
    }
    const results = [];
    for (const record of records) {
      results.push(
        erp === "netsuite"
          ? await this.screenNetSuiteRecord(record)
          : await this.screenSapBusinessOneRecord(record),
      );
    }
    return results;
  }

  async #handleErpWebhook({ erp, rawBody, headers, secret }) {
    const headerNames =
      erp === "sap_b1"
        ? ["x-sap-signature", "x-erp-signature"]
        : ["x-netsuite-signature", "x-erp-signature"];

    const verification = verifyErpWebhookSignature({ secret, rawBody, headers, headerNames });
    if (!verification.ok) {
      const failGate = {
        decision: "HOLD",
        block_posting: true,
        risk_level: "CRITICAL",
        reasons: [verification.code],
      };
      return {
        ok: false,
        status: verification.code === "ERP_SECRET_INVALID" ? 500 : 401,
        code: verification.code,
        message: verification.message,
        gate: { ...failGate, erp_writeback: buildErpWritebackHints(failGate) },
        disclaimer: BILINGUAL_DISCLAIMER,
      };
    }

    let payload;
    try {
      const bodyStr = toRawBodyBuffer(rawBody).toString("utf8");
      payload = JSON.parse(bodyStr);
    } catch {
      const failGate = {
        decision: "HOLD",
        block_posting: true,
        risk_level: "CRITICAL",
        reasons: ["ERP_BODY_INVALID_JSON"],
      };
      return {
        ok: false,
        status: 400,
        code: "ERP_BODY_INVALID_JSON",
        message: "ERP webhook payload is not valid JSON.",
        gate: { ...failGate, erp_writeback: buildErpWritebackHints(failGate) },
        disclaimer: BILINGUAL_DISCLAIMER,
      };
    }

    const screened =
      erp === "sap_b1"
        ? await this.screenSapBusinessOneRecord(payload)
        : await this.screenNetSuiteRecord(payload);

    return {
      ok: true,
      status: 200,
      code: "OK",
      normalization: screened.normalization,
      gate: screened.gate,
      disclaimer: BILINGUAL_DISCLAIMER,
    };
  }

  handleSapBusinessOneWebhook({ rawBody, headers, secret = this.sapWebhookSecret }) {
    return this.#handleErpWebhook({ erp: "sap_b1", rawBody, headers, secret });
  }

  handleNetSuiteWebhook({ rawBody, headers, secret = this.netsuiteWebhookSecret }) {
    return this.#handleErpWebhook({ erp: "netsuite", rawBody, headers, secret });
  }

  /**
   * Handle inbound DOS Legal Watch webhooks signed with `X-DOS-Legal-Signature`.
   * - Verifies HMAC-SHA256 in constant time with ±300s replay guard & UUID dedup.
   * - Routes `business.risk.detected` / `business.status.changed` into SAP B1 / NetSuite
   *   vendor hold or review actions (respecting `tax_invoice_suspension_lifted` and
   *   `is_active === false`, and failing closed when `tax_status_code` is missing/abnormal).
   * - Enriches FDI/import-export legal-change events via `POST /v1/law/compliance/impact`
   *   (VBHN separated) & `GET /v1/law/case-law` (`https://anle.toaan.gov.vn/` verified).
   * - Awaits `onLegalWatchAction(payload)` before acknowledging; if the handler throws
   *   (or is missing when `requireLegalWatchActionHandler: true`), releases the delivery ID
   *   from `replayCache` and returns 5xx so DOS Legal Watch can retry safely.
   */
  async handleLegalWatchWebhook({
    rawBody,
    headers,
    secret = this.dosLegalWebhookSecret,
    nowMs = Date.now(),
    toleranceSeconds = DEFAULT_REPLAY_TOLERANCE_SECONDS,
    entityProfile = { entity_type: "fdi", tax_method: "deduction" },
    dateA = null,
    dateB = null,
    onLegalWatchAction = this.onLegalWatchAction,
    requireActionHandler = this.requireLegalWatchActionHandler,
  }) {
    const verification = verifyDosLegalWatchWebhook({
      secret,
      rawBody,
      headers,
      replayCache: this.replayCache,
      nowMs,
      toleranceSeconds,
      markInFlight: true,
    });

    if (!verification.ok) {
      return {
        ok: false,
        status: verification.status,
        code: verification.code,
        message: verification.message,
        disclaimer: BILINGUAL_DISCLAIMER,
      };
    }

    const event = verification.event;
    const eventType = typeof event?.event_type === "string" ? event.event_type : "";
    const domains = Array.isArray(event?.domains) ? event.domains : [];

    const markProcessed = () => {
      if (typeof this.replayCache?.markDone === "function") {
        this.replayCache.markDone(verification.deliveryId, nowMs);
      } else {
        this.replayCache?.record(verification.deliveryId, nowMs);
      }
    };

    const dispatchAndAck = async (resultPayload) => {
      if (typeof onLegalWatchAction === "function") {
        try {
          await onLegalWatchAction(resultPayload);
          markProcessed();
          return { ...resultPayload, action_dispatched: true };
        } catch (err) {
          this.replayCache?.delete(verification.deliveryId);
          return {
            ok: false,
            status: 502,
            code: "WEBHOOK_ACTION_HANDLER_FAILED",
            deliveryId: verification.deliveryId,
            message: redactSecrets(
              err instanceof Error ? err.message : String(err),
              this.getSecretsToRedact(),
            ),
            disclaimer: BILINGUAL_DISCLAIMER,
          };
        }
      }
      if (requireActionHandler) {
        this.replayCache?.delete(verification.deliveryId);
        return {
          ok: false,
          status: 503,
          code: "WEBHOOK_ACTION_HANDLER_UNCONFIGURED",
          deliveryId: verification.deliveryId,
          message:
            "No onLegalWatchAction ERP dispatcher is configured; refusing to acknowledge delivery.",
          disclaimer: BILINGUAL_DISCLAIMER,
        };
      }
      markProcessed();
      return { ...resultPayload, action_dispatched: false };
    };

    try {
      // 1. Business risk & status events -> ERP vendor hold/review trigger
      if (eventType === "business.risk.detected" || eventType === "business.status.changed") {
        const taxCode = typeof event.tax_code === "string" ? event.tax_code : null;
        const taxStatusCode =
          typeof event.tax_status_code === "string" && event.tax_status_code.trim() !== ""
            ? event.tax_status_code.trim()
            : null;
        const hasProvenance = Boolean(event.provenance && typeof event.provenance === "object");
        const noticeType =
          hasProvenance && typeof event.provenance.notice_type === "string"
            ? event.provenance.notice_type
            : null;
        const provenanceActive = hasProvenance ? event.provenance.is_active !== false : false;

        let isRiskHold;
        let riskLevel;
        let liveRiskReverified = false;
        let reverificationReason = null;

        if (eventType === "business.risk.detected") {
          const isLiftedOrInactive =
            noticeType === "tax_invoice_suspension_lifted" || (hasProvenance && !provenanceActive);
          isRiskHold = !(isLiftedOrInactive && taxStatusCode === "00");
          riskLevel = isRiskHold ? "CRITICAL" : "MEDIUM";
        } else {
          // business.status.changed: HOLD if status != "00" OR an active adverse provenance notice is present.
          const hasActiveAdverseProvenance =
            hasProvenance && provenanceActive && noticeType !== "tax_invoice_suspension_lifted";
          isRiskHold = taxStatusCode !== "00" || hasActiveAdverseProvenance;
          riskLevel = hasActiveAdverseProvenance ? "CRITICAL" : isRiskHold ? "HIGH" : "LOW";
        }

        // Before allowing REVIEW_VENDOR (never auto-clearing an existing hold without live check),
        // re-verify current vendor risk via POST /v1/law/risk/lookup (force_refresh: true).
        if (!isRiskHold) {
          if (!taxCode) {
            isRiskHold = true;
            riskLevel = "HIGH";
            reverificationReason = "MISSING_TAX_CODE_FOR_REVERIFICATION";
          } else {
            const liveLookup = await this.checkBusinessRisk({
              tax_code: taxCode,
              force_refresh: true,
            });
            const liveGate = liveLookup.ok
              ? evaluateAccountingGate({ kind: "vendor", response: liveLookup.data })
              : evaluateAccountingGate({ kind: "vendor", upstreamError: liveLookup.error });
            if (liveGate.decision === "ALLOW") {
              liveRiskReverified = true;
            } else {
              isRiskHold = true;
              riskLevel = liveGate.risk_level ?? "HIGH";
              reverificationReason =
                liveGate.reasons?.[0] ?? "LIVE_RISK_REVERIFICATION_FAILED";
            }
          }
        }

        const decision = isRiskHold ? "HOLD" : "REVIEW";
        const note = `[DOS Legal Watch] ${eventType} MST=${taxCode ?? "unknown"} status=${taxStatusCode ?? "unknown"}${reverificationReason ? ` recheck=${reverificationReason}` : ""}: ${event.summary ?? event.provenance?.status_summary_verbatim ?? "Verify taxpayer status"}`;

        // For REVIEW_VENDOR, intentionally omit U_DOS_BlockPosting / custentity_dos_payment_hold
        // so human controllers confirm before releasing any existing payment hold.
        const sapB1Udf = isRiskHold
          ? {
              U_DOS_ComplianceGate: decision,
              U_DOS_BlockPosting: "Y",
              U_DOS_RiskLevel: riskLevel,
              U_DOS_AuditNotes: note,
            }
          : {
              U_DOS_ComplianceGate: decision,
              U_DOS_RiskLevel: riskLevel,
              U_DOS_AuditNotes: note,
            };
        const netsuiteFields = isRiskHold
          ? {
              custentity_dos_compliance_gate: decision,
              custentity_dos_payment_hold: true,
              custentity_dos_risk_level: riskLevel,
              custentity_dos_audit_memo: note,
            }
          : {
              custentity_dos_compliance_gate: decision,
              custentity_dos_risk_level: riskLevel,
              custentity_dos_audit_memo: note,
            };

        return await dispatchAndAck({
          ok: true,
          status: 200,
          code: "OK",
          deliveryId: verification.deliveryId,
          timestamp: verification.timestamp,
          event,
          erp_action: {
            action: isRiskHold ? "HOLD_VENDOR" : "REVIEW_VENDOR",
            decision,
            block_posting: isRiskHold,
            risk_level: riskLevel,
            live_risk_reverified: liveRiskReverified,
            reverification_reason: reverificationReason,
            tax_code: taxCode,
            tax_status_code: taxStatusCode,
            notice_type: noticeType,
            sap_b1_udf: sapB1Udf,
            netsuite_fields: netsuiteFields,
          },
          enrichment: {
            fdi_compliance_enriched: false,
            compliance_impact: null,
            vbhn_separation: null,
            case_law: [],
            warnings: [],
          },
          disclaimer: BILINGUAL_DISCLAIMER,
        });
      }

      // 2. Legal change events -> enrich FDI/import-export compliance impact & TANDTC precedents
      const domainsMissing = eventType.startsWith("legal.") && domains.length === 0;
      const isFdiComplianceEvent =
        eventType.startsWith("legal.") &&
        (domainsMissing ||
          domains.some((d) => FDI_COMPLIANCE_DOMAINS.has(String(d).toLowerCase())));

      let complianceImpact = null;
      let vbhnSeparation = null;
      let caseLaw = [];
      let impactOk = false;
      let caseLawOk = false;
      const enrichmentWarnings = [];
      if (domainsMissing) {
        enrichmentWarnings.push("DOMAINS_MISSING");
      }

      if (isFdiComplianceEvent && (event?.doc_uri || event?.node_uri)) {
        const targetDateB =
          normalizeIsoDate(dateB) ??
          normalizeIsoDate(event?.effective_from) ??
          formatVietnamIsoDate(new Date(nowMs));
        const targetDateA =
          normalizeIsoDate(dateA) ??
          new Date(Date.parse(`${targetDateB}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

        const impactRequest = {
          date_a: targetDateA <= targetDateB ? targetDateA : targetDateB,
          date_b: targetDateB,
          entity_profile: entityProfile,
        };
        if (event.node_uri) {
          impactRequest.node_uri = event.node_uri;
        } else {
          impactRequest.doc_uri = event.doc_uri;
        }
        if (domains.length > 0) {
          impactRequest.domains = domains;
        }

        const caseLawQuery = { limit: 10 };
        if (event.doc_uri) {
          caseLawQuery.doc_uri = event.doc_uri;
        } else {
          caseLawQuery.domain = "thue-tai-chinh";
        }

        const [impactRes, caseLawRes] = await Promise.all([
          this.assessRegulatoryImpact(impactRequest),
          this.searchCaseLaw(caseLawQuery),
        ]);

        if (impactRes.ok) {
          impactOk = true;
          complianceImpact = impactRes.data;
          vbhnSeparation = extractVbhnSeparation(impactRes.data);
        } else {
          enrichmentWarnings.push(`COMPLIANCE_IMPACT_UNAVAILABLE:${impactRes.error.code}`);
        }

        if (caseLawRes.ok) {
          caseLawOk = true;
          caseLaw = sanitizeCaseLawItems(caseLawRes.data);
        } else {
          enrichmentWarnings.push(`CASE_LAW_UNAVAILABLE:${caseLawRes.error.code}`);
        }
      }

      return await dispatchAndAck({
        ok: true,
        status: 200,
        code: "OK",
        deliveryId: verification.deliveryId,
        timestamp: verification.timestamp,
        event,
        erp_action: {
          action: isFdiComplianceEvent ? "REVIEW_REGULATORY_IMPACT" : "LOG_LEGAL_EVENT",
          decision: "REVIEW",
          block_posting: false,
          risk_level: isFdiComplianceEvent ? "MEDIUM" : "LOW",
          doc_uri: event?.doc_uri ?? event?.node_uri ?? null,
          doc_number: event?.doc_number ?? null,
          domains,
        },
        enrichment: {
          fdi_compliance_enriched: isFdiComplianceEvent && (impactOk || caseLawOk),
          compliance_impact: complianceImpact,
          vbhn_separation: vbhnSeparation,
          case_law: caseLaw,
          warnings: enrichmentWarnings,
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
    } catch (err) {
      this.replayCache?.delete(verification.deliveryId);
      return {
        ok: false,
        status: 500,
        code: "WEBHOOK_PROCESSING_FAILED",
        deliveryId: verification.deliveryId,
        message: redactSecrets(
          err instanceof Error ? err.message : String(err),
          this.getSecretsToRedact(),
        ),
        disclaimer: BILINGUAL_DISCLAIMER,
      };
    }
  }

  // -------------------------------------------------------------------------
  // Zero-dependency HTTP Server request dispatcher
  // -------------------------------------------------------------------------

  async #readBoundedRawBody(req) {
    const chunks = [];
    let total = 0;
    let oversized = false;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_HTTP_BODY_BYTES) {
        oversized = true;
        break;
      }
      chunks.push(buf);
    }
    if (oversized) {
      return {
        ok: false,
        status: 413,
        closeConnection: true,
        error: {
          code: "PAYLOAD_TOO_LARGE",
          message: `Request body exceeds ${MAX_HTTP_BODY_BYTES} bytes.`,
        },
      };
    }
    return { ok: true, status: 200, buffer: Buffer.concat(chunks) };
  }

  async #readBoundedJsonBody(req) {
    const rawRes = await this.#readBoundedRawBody(req);
    if (!rawRes.ok) return rawRes;
    const raw = rawRes.buffer.toString("utf8").trim();
    if (!raw) {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_JSON", message: "Request body must be a JSON object." },
      };
    }
    try {
      return { ok: true, status: 200, data: JSON.parse(raw) };
    } catch {
      return {
        ok: false,
        status: 400,
        error: { code: "INVALID_JSON", message: "Request body is not valid JSON." },
      };
    }
  }

  /**
   * Dispatch HTTP requests for SAP B1 / NetSuite compliance routes and
   * incoming `X-DOS-Legal-Signature` webhooks.
   *
   * Bind to `127.0.0.1` or deploy behind an authenticated internal ERP gateway.
   */
  async handleHttpRequest(req, res, { requireLegalWatchActionHandler } = {}) {
    const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const method = (req.method ?? "GET").toUpperCase();
    const pathname = parsedUrl.pathname;
    const effectiveRequireActionHandler =
      requireLegalWatchActionHandler !== undefined
        ? Boolean(requireLegalWatchActionHandler)
        : this.requireLegalWatchActionHandler;

    const sendJson = (status, body, extraHeaders = {}) => {
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        ...extraHeaders,
      });
      res.end(JSON.stringify(body));
    };

    if (pathname === "/healthz") {
      if (method !== "GET") {
        sendJson(405, { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported." } }, { Allow: "GET" });
        return;
      }
      sendJson(200, {
        ok: true,
        service: "erp-sap-netsuite-adapter",
        version: "0.56.0",
        offline: this.offline,
      });
      return;
    }

    if (pathname === "/v1/erp/sap-b1/webhook" || pathname === "/v1/erp/netsuite/webhook") {
      if (method !== "POST") {
        sendJson(
          405,
          { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is supported." }, disclaimer: BILINGUAL_DISCLAIMER },
          { Allow: "POST" },
        );
        return;
      }
      const rawRes = await this.#readBoundedRawBody(req);
      if (!rawRes.ok) {
        sendJson(
          rawRes.status,
          { ok: false, error: rawRes.error, disclaimer: BILINGUAL_DISCLAIMER },
          { "Cache-Control": "no-store", ...(rawRes.closeConnection ? { Connection: "close" } : {}) },
        );
        return;
      }
      const result =
        pathname === "/v1/erp/sap-b1/webhook"
          ? await this.handleSapBusinessOneWebhook({ rawBody: rawRes.buffer, headers: req.headers })
          : await this.handleNetSuiteWebhook({ rawBody: rawRes.buffer, headers: req.headers });
      sendJson(result.status ?? 500, result, { "Cache-Control": "no-store" });
      return;
    }

    if (pathname === "/v1/erp/webhooks/dos-legal") {
      if (method !== "POST") {
        sendJson(
          405,
          { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is supported." }, disclaimer: BILINGUAL_DISCLAIMER },
          { Allow: "POST" },
        );
        return;
      }
      const rawRes = await this.#readBoundedRawBody(req);
      if (!rawRes.ok) {
        sendJson(
          rawRes.status,
          { ok: false, error: rawRes.error, disclaimer: BILINGUAL_DISCLAIMER },
          { "Cache-Control": "no-store", ...(rawRes.closeConnection ? { Connection: "close" } : {}) },
        );
        return;
      }
      const result = await this.handleLegalWatchWebhook({
        rawBody: rawRes.buffer,
        headers: req.headers,
        requireActionHandler: effectiveRequireActionHandler,
      });
      sendJson(result.status ?? 500, result, { "Cache-Control": "no-store" });
      return;
    }

    if (pathname === "/v1/erp/catalog") {
      if (method !== "GET") {
        sendJson(405, { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported." } }, { Allow: "GET" });
        return;
      }
      const params = {};
      for (const key of ["q", "domain", "doc_type", "status", "year", "page", "limit"]) {
        const value = parsedUrl.searchParams.get(key);
        if (value !== null) params[key] = value;
      }
      const result = await this.browseCatalog(params);
      if (!result.ok) {
        sendJson(result.status ?? 502, { ok: false, error: result.error, disclaimer: result.disclaimer }, result.headers);
        return;
      }
      sendJson(200, { ...result.data, ok: true }, result.headers);
      return;
    }

    if (pathname === "/v1/erp/hs-codes") {
      if (method !== "GET") {
        sendJson(
          405,
          { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported." }, disclaimer: HS_NON_ADVICE_DISCLAIMER },
          { Allow: "GET" },
        );
        return;
      }
      const params = {};
      for (const key of ["q", "chapter", "level", "regime", "as_of", "page", "limit"]) {
        const value = parsedUrl.searchParams.get(key);
        if (value !== null) params[key] = value;
      }
      const result = await this.searchHsCodes(params);
      if (!result.ok) {
        sendJson(result.status ?? 502, { ok: false, error: result.error, disclaimer: result.disclaimer }, result.headers);
        return;
      }
      sendJson(200, { ...result.data, ok: true }, result.headers);
      return;
    }

    if (pathname === "/v1/erp/hs-codes/calculate") {
      if (method !== "POST") {
        sendJson(
          405,
          { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is supported." }, disclaimer: HS_NON_ADVICE_DISCLAIMER },
          { Allow: "POST" },
        );
        return;
      }
      const bodyRes = await this.#readBoundedJsonBody(req);
      if (!bodyRes.ok) {
        sendJson(
          bodyRes.status,
          { ok: false, error: bodyRes.error, disclaimer: HS_NON_ADVICE_DISCLAIMER },
          { "Cache-Control": "no-store", ...(bodyRes.closeConnection ? { Connection: "close" } : {}) },
        );
        return;
      }
      const result = await this.calculateHsTariff(bodyRes.data);
      if (!result.ok) {
        sendJson(result.status ?? 502, { ok: false, error: result.error, disclaimer: result.disclaimer }, result.headers);
        return;
      }
      sendJson(200, { ...result.data, ok: true }, result.headers);
      return;
    }

    if (pathname.startsWith("/v1/erp/hs-codes/")) {
      if (method !== "GET") {
        sendJson(
          405,
          { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported." }, disclaimer: HS_NON_ADVICE_DISCLAIMER },
          { Allow: "GET" },
        );
        return;
      }
      const rawSegment = pathname.slice("/v1/erp/hs-codes/".length);
      if (rawSegment.includes("/")) {
        sendJson(
          400,
          { ok: false, error: { code: "INVALID_HS_CODE", message: "Invalid HS code path segment." }, disclaimer: HS_NON_ADVICE_DISCLAIMER },
          { "Cache-Control": "no-store" },
        );
        return;
      }
      let decodedCode;
      try {
        decodedCode = decodeURIComponent(rawSegment);
      } catch {
        sendJson(
          400,
          { ok: false, error: { code: "INVALID_HS_CODE", message: "Malformed percent-encoding in HS code." }, disclaimer: HS_NON_ADVICE_DISCLAIMER },
          { "Cache-Control": "no-store" },
        );
        return;
      }
      const options = {};
      for (const key of ["regime", "as_of"]) {
        const value = parsedUrl.searchParams.get(key);
        if (value !== null) options[key] = value;
      }
      const result = await this.getHsCodeDetail(decodedCode, options);
      if (!result.ok) {
        sendJson(result.status ?? 502, { ok: false, error: result.error, disclaimer: result.disclaimer }, result.headers);
        return;
      }
      sendJson(200, { ...result.data, ok: true }, result.headers);
      return;
    }

    if (pathname === "/v1/erp/procedures") {
      if (method !== "GET") {
        sendJson(
          405,
          { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported." }, disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER },
          { Allow: "GET" },
        );
        return;
      }
      const params = {};
      for (const key of ["q", "level", "agency_code", "category", "full_process", "page", "page_size"]) {
        const value = parsedUrl.searchParams.get(key);
        if (value !== null) params[key] = value;
      }
      const result = await this.searchProcedures(params);
      if (!result.ok) {
        sendJson(result.status ?? 502, { ok: false, error: result.error, disclaimer: result.disclaimer }, result.headers);
        return;
      }
      sendJson(200, { ...result.data, ok: true }, result.headers);
      return;
    }

    if (pathname.startsWith("/v1/erp/procedures/")) {
      if (method !== "GET") {
        sendJson(
          405,
          { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only GET is supported." }, disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER },
          { Allow: "GET" },
        );
        return;
      }
      const rawSegment = pathname.slice("/v1/erp/procedures/".length);
      if (rawSegment.includes("/")) {
        sendJson(
          400,
          { ok: false, error: { code: "INVALID_PROCEDURE_CODE_OR_SLUG", message: "Invalid procedure path segment." }, disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER },
          { "Cache-Control": "no-store" },
        );
        return;
      }
      let decodedCode;
      try {
        decodedCode = decodeURIComponent(rawSegment);
      } catch {
        sendJson(
          400,
          { ok: false, error: { code: "INVALID_PROCEDURE_CODE_OR_SLUG", message: "Malformed percent-encoding." }, disclaimer: PROCEDURE_NON_ADVICE_DISCLAIMER },
          { "Cache-Control": "no-store" },
        );
        return;
      }
      const options = {};
      const asOfDate = parsedUrl.searchParams.get("as_of_date");
      if (asOfDate !== null) options.as_of_date = asOfDate;
      const result = await this.getProcedureDetail(decodedCode, options);
      if (!result.ok) {
        sendJson(result.status ?? 502, { ok: false, error: result.error, disclaimer: result.disclaimer }, result.headers);
        return;
      }
      sendJson(200, { ...result.data, ok: true }, result.headers);
      return;
    }

    sendJson(404, { ok: false, error: { code: "NOT_FOUND", message: "Route not found." } });
  }
}

export function createSapNetSuiteAdapter(config) {
  return new SapNetSuiteComplianceAdapter(config);
}

function resolveServerRequireActionHandler(adapter, serverOptions = {}) {
  if (serverOptions && serverOptions.requireLegalWatchActionHandler !== undefined) {
    return Boolean(serverOptions.requireLegalWatchActionHandler);
  }
  if (serverOptions && serverOptions.auditOnly === true) {
    return false;
  }
  if (adapter._explicitRequireActionHandler) {
    return Boolean(adapter.requireLegalWatchActionHandler);
  }
  if (adapter.auditOnly === true) {
    return false;
  }
  return true;
}

/**
 * Create a zero-dependency Node `http.Server` exposing SAP Business One & Oracle NetSuite
 * compliance endpoints and HMAC-SHA256 webhook receivers.
 *
 * Enforces fail-closed `requireLegalWatchActionHandler: true` by default — even when callers
 * pass an existing `SapNetSuiteComplianceAdapter` instance — unless `auditOnly: true` or
 * `requireLegalWatchActionHandler: false` was explicitly configured.
 */
export function createSapNetSuiteHttpServer(adapterOrConfig, serverOptions = {}) {
  const isAdapterInstance = adapterOrConfig instanceof SapNetSuiteComplianceAdapter;
  const adapter = isAdapterInstance
    ? adapterOrConfig
    : new SapNetSuiteComplianceAdapter({
        requireLegalWatchActionHandler:
          adapterOrConfig?.requireLegalWatchActionHandler !== undefined
            ? Boolean(adapterOrConfig.requireLegalWatchActionHandler)
            : adapterOrConfig?.auditOnly !== true,
        ...adapterOrConfig,
      });
  const requireLegalWatchActionHandler = resolveServerRequireActionHandler(adapter, serverOptions);
  return http.createServer((req, res) => {
    void adapter.handleHttpRequest(req, res, { requireLegalWatchActionHandler }).catch((err) => {
      if (!res.headersSent) {
        res.writeHead(500, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(
          JSON.stringify({
            ok: false,
            error: {
              code: "INTERNAL_ERROR",
              message: redactSecrets(
                err instanceof Error ? err.message : String(err),
                adapter.getSecretsToRedact(),
              ),
            },
          }),
        );
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });
}

// ---------------------------------------------------------------------------
// End-to-end Compliance Batch Pipeline (supports offline dry-run & live mode)
// ---------------------------------------------------------------------------

/**
 * Run a complete FDI & import/export ERP compliance pipeline over a manifest
 * containing SAP B1 records, NetSuite records, HS/FTA shipments, DVCQG TTHC
 * sub-license procedures, and optional simulated DOS Legal Watch webhook events.
 */
export async function runCompliancePipeline({
  manifest,
  asOfDate = null,
  offline = false,
  apiKey = "",
  baseUrl = DEFAULT_API_BASE_URL,
  allowLoopbackHttp = false,
  erpBaseCurrency = null,
  fetchImpl = globalThis.fetch,
  nowMs = Date.now(),
} = {}) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("manifest must be a JSON object.");
  }

  let effectiveAsOf;
  if (asOfDate !== null && asOfDate !== undefined && String(asOfDate).trim() !== "") {
    effectiveAsOf = normalizeIsoDate(String(asOfDate));
    if (!effectiveAsOf) {
      throw new Error(`Invalid as_of_date "${asOfDate}": expected YYYY-MM-DD or DD/MM/YYYY.`);
    }
  } else if (
    manifest.as_of_date !== null &&
    manifest.as_of_date !== undefined &&
    String(manifest.as_of_date).trim() !== ""
  ) {
    effectiveAsOf = normalizeIsoDate(String(manifest.as_of_date));
    if (!effectiveAsOf) {
      throw new Error(
        `Invalid manifest.as_of_date "${manifest.as_of_date}": expected YYYY-MM-DD or DD/MM/YYYY.`,
      );
    }
  } else {
    effectiveAsOf = formatVietnamIsoDate(new Date(nowMs));
  }

  const adapter = new SapNetSuiteComplianceAdapter({
    apiKey,
    baseUrl,
    allowLoopbackHttp,
    erpBaseCurrency,
    fetchImpl,
    offline,
  });

  const sapRecords = Array.isArray(manifest.sap_b1_records) ? manifest.sap_b1_records : [];
  const netsuiteRecords = Array.isArray(manifest.netsuite_records) ? manifest.netsuite_records : [];
  const hsShipments = Array.isArray(manifest.hs_shipments) ? manifest.hs_shipments : [];
  const tthcProcedures = Array.isArray(manifest.tthc_procedures) ? manifest.tthc_procedures : [];
  const sampleEvents = Array.isArray(manifest.sample_legal_watch_events)
    ? manifest.sample_legal_watch_events
    : [];

  const sapResults = await adapter.screenErpBatch(sapRecords, "sap_b1");
  const netsuiteResults = await adapter.screenErpBatch(netsuiteRecords, "netsuite");

  const hsResults = [];
  for (const shipment of hsShipments) {
    const isPlainShipment = Boolean(shipment && typeof shipment === "object" && !Array.isArray(shipment));
    const hasShipmentDate =
      isPlainShipment &&
      ((shipment.as_of !== undefined && shipment.as_of !== null && String(shipment.as_of).trim() !== "") ||
        (shipment.DocDate !== undefined && shipment.DocDate !== null && String(shipment.DocDate).trim() !== "") ||
        (shipment.tranDate !== undefined && shipment.tranDate !== null && String(shipment.tranDate).trim() !== ""));
    const res = await adapter.calculateHsTariff(
      !isPlainShipment || hasShipmentDate ? shipment : { ...shipment, as_of: effectiveAsOf },
    );
    hsResults.push({
      erp: isPlainShipment ? shipment.erp ?? "unknown" : "unknown",
      reference: isPlainShipment ? shipment.reference ?? null : null,
      result: res,
    });
  }

  const procedureResults = [];
  for (const entry of tthcProcedures) {
    const code = typeof entry === "string" ? entry : entry?.code;
    const res = await adapter.getProcedureDetail(code, { as_of_date: effectiveAsOf });
    procedureResults.push({
      code,
      label: typeof entry === "object" && entry !== null ? entry.label ?? null : null,
      result: res,
    });
  }

  const webhookResults = [];
  if (sampleEvents.length > 0) {
    const ephemeralSimSecret = "dos_whsec_offline_dryrun_hmac_9a7c3f1e";
    const ts = Math.floor(nowMs / 1000);
    for (const ev of sampleEvents) {
      const rawBody = JSON.stringify(ev);
      const signature = signDosLegalWatchPayload(ephemeralSimSecret, ts, rawBody);
      const handled = await adapter.handleLegalWatchWebhook({
        rawBody,
        headers: {
          "x-dos-legal-timestamp": String(ts),
          "x-dos-legal-delivery-id": ev.delivery_id,
          "x-dos-legal-signature": signature,
        },
        secret: ephemeralSimSecret,
        nowMs,
      });
      webhookResults.push(handled);
    }
  }

  const allGates = [...sapResults, ...netsuiteResults].map((r) => r.gate);
  const counts = {
    sap_b1_checked: sapResults.length,
    netsuite_checked: netsuiteResults.length,
    gates_allow: allGates.filter((g) => g.decision === "ALLOW").length,
    gates_allow_with_dossier: allGates.filter((g) => g.decision === "ALLOW_WITH_DOSSIER").length,
    gates_hold: allGates.filter((g) => g.decision === "HOLD").length,
    gates_upstream_error: allGates.filter(
      (g) => Array.isArray(g.reasons) && g.reasons.some((r) => String(r).startsWith("UPSTREAM_")),
    ).length,
    hs_shipments_calculated: hsResults.filter((h) => h.result.ok).length,
    hs_shipments_failed: hsResults.filter((h) => !h.result.ok).length,
    tthc_checked: procedureResults.length,
    tthc_failed: procedureResults.filter((p) => !p.result.ok).length,
    tthc_drift_alerts: procedureResults.filter((p) => p.result.ok && p.result.data?.has_drift_alert).length,
    webhooks_verified: webhookResults.filter((w) => w.ok).length,
    webhooks_failed: webhookResults.filter((w) => !w.ok).length,
  };

  return {
    mode: offline ? "offline_dry_run" : "live",
    as_of_date: effectiveAsOf,
    counts,
    sap_b1_results: sapResults,
    netsuite_results: netsuiteResults,
    hs_results: hsResults,
    tthc_results: procedureResults,
    webhook_results: webhookResults,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}
