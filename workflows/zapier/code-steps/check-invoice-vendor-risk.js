/**
 * Code by Zapier (Node.js) — Vietnamese Invoice & Vendor Legal Risk Checker (Fail-Closed)
 *
 * Trigger: Webhooks by Zapier / ERP Webhook / Google Sheets New Row.
 *
 * Expected inputData fields:
 *   - tax_code / seller_mst   (string, required)  Vietnamese MST (10 digits or 10-3 branch format)
 *   - api_key                 (string, required)  Unified DOS API key (dos_sk_...)
 *   - invoice_date            (string, optional)  YYYY-MM-DD; when present routes to POST /risk/invoice-check
 *   - invoice_amount_vnd      (string|num, opt)   Invoice amount in VND (>= 0)
 *   - same_day_total_vnd      (string|num, opt)   Same-day cumulative total with seller in VND (>= 0)
 *   - invoice_type            (string, optional)  vat_einvoice | sales_einvoice | pos_cash_register
 *   - include_industries      (string|bool, opt)  For /risk/lookup (default: false)
 *   - allow_hkd_cccd          (string|bool, opt)  Set "true" to also allow 12-digit CCCD household HKD
 *   - api_base_url            (string, optional)  Defaults to https://api.dos.ai/v1/law
 *   - allow_loopback_base_url (string|bool, opt)  Set "true" ONLY for offline local loopback tests
 *
 * Security & Fail-Closed Policy:
 *   - Strictly POST JSON (never GET) so MST tax codes never leak into URLs or access logs.
 *   - Tenant isolation is always server-bound from the Bearer token on api.dos.ai.
 *   - Returns decision: "HOLD", block_payment: true on invalid MST, missing/placeholder API key,
 *     HIGH/CRITICAL risk verdict, abnormal/unverified seller status, or any non-2xx / network error.
 */

'use strict';

const CANONICAL_API_BASE = 'https://api.dos.ai/v1/law';
const REQUEST_TIMEOUT_MS = 10000;

const MST_RE = /^\d{10}(?:-\d{3})?$/;
const HKD_CCCD_RE = /^\d{12}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_INVOICE_TYPES = new Set(['vat_einvoice', 'sales_einvoice', 'pos_cash_register']);

const CRITICAL_NOTICE_TYPES = new Set([
  'tax_high_risk_invoice',
  'tax_abandoned_address',
  'tax_status_03_ceased',
  'tax_invoice_suspension',
]);

const CRITICAL_TAX_STATUS_CODES = new Set(['01', '03', '06']);

const PLACEHOLDER_KEY_PATTERNS = [
  /^<.*>$/,
  /^dos_sk_<.*>$/i,
  /^dos_sk_your/i,
  /^dos_sk_placeholder/i,
  /^dos_sk_example/i,
  /^replace[_-]?me/i,
];

function makeHoldResult(code, reason, extra) {
  return Object.assign(
    {
      valid: false,
      code,
      reason,
      decision: 'HOLD',
      block_payment: true,
      risk_level: 'HIGH',
      endpoint_used: '',
      tax_code: '',
      invoice_date: '',
      overall_status: 'status_unverified',
      temporal_verdict: '',
      seller_name: '',
      tax_status_code: 'unknown',
      tax_status_verbatim: '',
      cashless_proof_required: '',
      cashless_threshold_vnd: 0,
      confirmed_signal_count: 0,
      triggering_notice_count: 0,
      summary_vi: `⛔ TẠM GIỮ THANH TOÁN (HOLD): ${reason}`,
      official_portal_url: 'https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp',
      warnings: reason,
    },
    extra || {}
  );
}

function isPlaceholderKey(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return true;
  return PLACEHOLDER_KEY_PATTERNS.some((re) => re.test(trimmed));
}

function resolveSafeApiBaseUrl(rawBase, allowLoopback) {
  const candidate = String(rawBase || CANONICAL_API_BASE).trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch (_err) {
    return { ok: false, reason: 'invalid_api_base_url' };
  }

  const isCanonical =
    parsed.protocol === 'https:' &&
    parsed.hostname === 'api.dos.ai' &&
    (parsed.port === '' || parsed.port === '443') &&
    (parsed.pathname === '/v1/law' || parsed.pathname === '/v1/law/');

  if (isCanonical) {
    return { ok: true, url: CANONICAL_API_BASE };
  }

  const loopbackAllowed = allowLoopback === true || String(allowLoopback || '').toLowerCase() === 'true';
  const isLoopbackHost =
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === 'localhost' ||
    parsed.hostname === '[::1]' ||
    parsed.hostname === '::1';

  if (loopbackAllowed && parsed.protocol === 'http:' && isLoopbackHost) {
    return { ok: true, url: `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}` };
  }

  return { ok: false, reason: 'disallowed_api_base_url_ssrf_guard' };
}

function parseNonNegativeNumber(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  let cleaned = String(value).trim().replace(/,/g, '');
  // Normalize Vietnamese thousands dot-grouping (e.g. "12.000.000" -> "12000000")
  if (/^\d{1,3}(?:\.\d{3})+$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '');
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return NaN;
  return num;
}

async function postJsonWithTimeout(url, apiKey, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch (_err) {
      json = null;
    }
    return { ok: res.ok, status: res.status, json, text };
  } catch (err) {
    return { ok: false, status: 0, json: null, text: '', error: err && err.message ? err.message : 'network_error' };
  } finally {
    clearTimeout(timer);
  }
}

function hasCriticalNotice(signals) {
  return (Array.isArray(signals) ? signals : []).some(
    (s) => s && typeof s === 'object' && CRITICAL_NOTICE_TYPES.has(String(s.notice_type || ''))
  );
}

function evaluateRiskLevel(params) {
  const {
    endpointPath,
    explicitRiskLevel,
    temporalVerdict,
    overallStatus,
    taxStatusCode,
    degraded,
    confirmedSignals,
    triggeringNotices,
    upcomingNotices,
    cashlessProofRequired,
  } = params;

  const explicitUpper = String(explicitRiskLevel || '').trim().toUpperCase();
  if (explicitUpper === 'CRITICAL') return 'CRITICAL';

  // Point-in-time invoice check: trust temporal_verdict so pre-notice invoices
  // (issued_before_notice) are NOT overridden by later vendor-wide signals.
  if (endpointPath === '/risk/invoice-check') {
    if (temporalVerdict === 'issued_during_adverse_notice_window') {
      return 'CRITICAL';
    }
    if (
      explicitUpper === 'HIGH' ||
      degraded === true ||
      temporalVerdict === 'seller_status_abnormal_date_unknown' ||
      temporalVerdict === 'seller_not_found' ||
      temporalVerdict === 'seller_status_unverified' ||
      temporalVerdict === 'verification_required_unapproved_rule'
    ) {
      return 'HIGH';
    }
    if (temporalVerdict === 'issued_before_notice') {
      return 'MEDIUM';
    }
    if (temporalVerdict === 'no_notice_recorded_verify_directly') {
      if (CRITICAL_TAX_STATUS_CODES.has(String(taxStatusCode || ''))) {
        return 'CRITICAL';
      }
      if (
        overallStatus === 'adverse_bulletin_recorded' ||
        overallStatus === 'tax_status_abnormal' ||
        overallStatus === 'not_found' ||
        overallStatus === 'status_unverified'
      ) {
        return 'HIGH';
      }
      if (
        explicitUpper === 'MEDIUM' ||
        (Array.isArray(upcomingNotices) && upcomingNotices.length > 0) ||
        cashlessProofRequired === 'mandatory' ||
        cashlessProofRequired === 'conditional_on_same_day_total'
      ) {
        return 'MEDIUM';
      }
      return 'LOW';
    }
    // Unknown or missing temporal_verdict fails closed
    return 'HIGH';
  }

  // Vendor-wide lookup (/risk/lookup)
  if (
    hasCriticalNotice(triggeringNotices) ||
    hasCriticalNotice(confirmedSignals) ||
    CRITICAL_TAX_STATUS_CODES.has(String(taxStatusCode || ''))
  ) {
    return 'CRITICAL';
  }

  if (
    explicitUpper === 'HIGH' ||
    overallStatus === 'adverse_bulletin_recorded' ||
    overallStatus === 'tax_status_abnormal' ||
    overallStatus === 'not_found' ||
    overallStatus === 'status_unverified' ||
    degraded === true ||
    (Array.isArray(confirmedSignals) && confirmedSignals.length > 0) ||
    (Array.isArray(triggeringNotices) && triggeringNotices.length > 0)
  ) {
    return 'HIGH';
  }

  if (
    explicitUpper === 'MEDIUM' ||
    (Array.isArray(upcomingNotices) && upcomingNotices.length > 0)
  ) {
    return 'MEDIUM';
  }

  if (overallStatus === 'no_adverse_record' || explicitUpper === 'LOW') {
    return 'LOW';
  }

  // Unknown / unrecognized status fails closed
  return 'HIGH';
}

async function run(input) {
  const safeInput = input && typeof input === 'object' ? input : {};

  // 1. Validate Vietnamese MST (10 digits or 10-3 branch format; optional 12-digit CCCD HKD)
  const rawTaxCode = String(safeInput.tax_code || safeInput.seller_mst || '').trim();
  const allowHkd = safeInput.allow_hkd_cccd === true || String(safeInput.allow_hkd_cccd || '').toLowerCase() === 'true';
  const validMst = MST_RE.test(rawTaxCode) || (allowHkd && HKD_CCCD_RE.test(rawTaxCode));

  if (!validMst) {
    return makeHoldResult('INVALID_TAX_CODE', 'invalid_vietnamese_mst_expected_10_digits_or_10_3_branch', {
      tax_code: rawTaxCode,
    });
  }

  // 2. Validate API key & SSRF-safe base URL
  const apiKey = String(safeInput.api_key || '').trim();
  if (isPlaceholderKey(apiKey)) {
    return makeHoldResult('MISSING_API_KEY', 'missing_or_placeholder_dos_api_key', {
      tax_code: rawTaxCode,
    });
  }

  const apiBaseCheck = resolveSafeApiBaseUrl(safeInput.api_base_url, safeInput.allow_loopback_base_url);
  if (!apiBaseCheck.ok) {
    return makeHoldResult('INVALID_API_BASE_URL', apiBaseCheck.reason, {
      tax_code: rawTaxCode,
    });
  }

  // 3. Determine endpoint: /risk/invoice-check when invoice fields present, else /risk/lookup
  const rawInvoiceDate = String(safeInput.invoice_date || '').trim();
  const rawAmount = parseNonNegativeNumber(safeInput.invoice_amount_vnd);
  const rawSameDay = parseNonNegativeNumber(safeInput.same_day_total_vnd);
  const rawInvoiceType = String(safeInput.invoice_type || '').trim();

  const hasAnyInvoiceField =
    Boolean(rawInvoiceDate) ||
    rawAmount !== null ||
    rawSameDay !== null ||
    Boolean(rawInvoiceType);

  let endpointPath = '/risk/lookup';
  let requestBody;

  if (hasAnyInvoiceField) {
    if (!ISO_DATE_RE.test(rawInvoiceDate)) {
      return makeHoldResult('INVALID_INVOICE_DATE', 'invoice_date_required_in_YYYY_MM_DD_format_when_invoice_fields_present', {
        tax_code: rawTaxCode,
        invoice_date: rawInvoiceDate,
      });
    }
    if (Number.isNaN(rawAmount) || Number.isNaN(rawSameDay)) {
      return makeHoldResult('INVALID_INVOICE_AMOUNT', 'invoice_amount_vnd_and_same_day_total_vnd_must_be_non_negative_numbers', {
        tax_code: rawTaxCode,
        invoice_date: rawInvoiceDate,
      });
    }
    if (rawInvoiceType && !VALID_INVOICE_TYPES.has(rawInvoiceType)) {
      return makeHoldResult('INVALID_INVOICE_TYPE', 'invalid_invoice_type_expected_vat_einvoice_sales_einvoice_or_pos_cash_register', {
        tax_code: rawTaxCode,
        invoice_date: rawInvoiceDate,
      });
    }
    endpointPath = '/risk/invoice-check';
    requestBody = {
      tax_code: rawTaxCode,
      invoice_date: rawInvoiceDate,
    };
    if (rawAmount !== null) requestBody.invoice_amount_vnd = rawAmount;
    if (rawSameDay !== null) requestBody.same_day_total_vnd = rawSameDay;
    if (rawInvoiceType) {
      requestBody.invoice_type = rawInvoiceType;
    }
  } else {
    endpointPath = '/risk/lookup';
    requestBody = {
      tax_code: rawTaxCode,
      include_industries: safeInput.include_industries === true || String(safeInput.include_industries || '').toLowerCase() === 'true',
      include_fuzzy_matches: false,
      force_refresh: false,
    };
  }

  // 4. Execute strictly POST JSON call (never GET)
  const res = await postJsonWithTimeout(`${apiBaseCheck.url}${endpointPath}`, apiKey, requestBody);
  if (!res.ok || !res.json || typeof res.json !== 'object') {
    const reason = res.error
      ? `upstream_network_error:${res.error}`
      : `upstream_http_${res.status}_fail_closed`;
    return makeHoldResult('UPSTREAM_API_ERROR', reason, {
      endpoint_used: endpointPath,
      tax_code: rawTaxCode,
      invoice_date: rawInvoiceDate,
    });
  }

  // 5. Normalize response fields across /risk/invoice-check and /risk/lookup
  const data = res.json;
  const businessSummary =
    endpointPath === '/risk/invoice-check' && data.business_risk_summary && typeof data.business_risk_summary === 'object'
      ? data.business_risk_summary
      : data;

  const entityProfile =
    businessSummary && businessSummary.entity_profile && typeof businessSummary.entity_profile === 'object'
      ? businessSummary.entity_profile
      : {};

  const overallStatus = String(businessSummary.overall_status || 'status_unverified');
  const temporalVerdict = endpointPath === '/risk/invoice-check' ? String(data.temporal_verdict || '') : '';
  const confirmedSignals = Array.isArray(businessSummary.confirmed_signals) ? businessSummary.confirmed_signals : [];
  const upcomingNotices = Array.isArray(businessSummary.upcoming_notices) ? businessSummary.upcoming_notices : [];
  const triggeringNotices = Array.isArray(data.triggering_notices) ? data.triggering_notices : [];
  const regime = data.applicable_regime && typeof data.applicable_regime === 'object' ? data.applicable_regime : null;
  const cashlessProofRequired = regime && regime.cashless_proof_required ? String(regime.cashless_proof_required) : '';
  const cashlessThresholdVnd = regime && typeof regime.cashless_threshold_vnd === 'number' ? regime.cashless_threshold_vnd : 0;

  const deepLinks =
    businessSummary && businessSummary.official_deep_links && typeof businessSummary.official_deep_links === 'object'
      ? businessSummary.official_deep_links
      : {};
  const officialPortalUrl =
    String(deepLinks.gdt_taxpayer_lookup || deepLinks.tracuunnt_url || 'https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp');

  const taxStatusCode = String(entityProfile.tax_status_code || 'unknown');
  const taxStatusVerbatim = String(entityProfile.tax_status_verbatim || '');
  const sellerName = String(entityProfile.official_name || '');

  const riskLevel = evaluateRiskLevel({
    endpointPath,
    explicitRiskLevel: data.risk_level || businessSummary.risk_level,
    temporalVerdict,
    overallStatus,
    taxStatusCode,
    degraded: entityProfile.degraded === true,
    confirmedSignals,
    triggeringNotices,
    upcomingNotices,
    cashlessProofRequired,
  });

  const blockPayment = riskLevel === 'HIGH' || riskLevel === 'CRITICAL';
  const decision = blockPayment ? 'HOLD' : riskLevel === 'MEDIUM' ? 'REVIEW' : 'ALLOW';

  const warningList = [];
  if (Array.isArray(data.warnings)) {
    for (const w of data.warnings) {
      if (typeof w === 'string' && w.trim()) warningList.push(w.trim());
    }
  }
  if (Array.isArray(businessSummary.coverage_disclaimers)) {
    for (const d of businessSummary.coverage_disclaimers.slice(0, 2)) {
      if (typeof d === 'string' && d.trim()) warningList.push(d.trim());
    }
  }

  const decisionBadgeVi =
    decision === 'HOLD'
      ? '⛔ TẠM GIỮ THANH TOÁN (HOLD)'
      : decision === 'REVIEW'
      ? '⚠️ CẦN KẾ TOÁN RÀ SOÁT (REVIEW)'
      : '✅ CHƯA GHI NHẬN CẢNH BÁO BẤT LỢI (ALLOW — vẫn cần đối chiếu cổng GDT)';

  const summaryParts = [
    `${decisionBadgeVi} — MST ${rawTaxCode}${sellerName ? ` (${sellerName})` : ''}`,
    `Mức rủi ro: ${riskLevel}`,
    `Trạng thái MST: ${taxStatusCode}${taxStatusVerbatim ? ` (${taxStatusVerbatim})` : ''}`,
  ];
  if (temporalVerdict) {
    summaryParts.push(`Kết luận thời điểm hóa đơn (${rawInvoiceDate}): ${temporalVerdict}`);
  }
  if (cashlessProofRequired) {
    summaryParts.push(
      `Chứng từ thanh toán không dùng tiền mặt: ${cashlessProofRequired}${
        cashlessThresholdVnd > 0 ? ` (ngưỡng ${cashlessThresholdVnd.toLocaleString('en-US')} VND)` : ''
      }`
    );
  }
  if (confirmedSignals.length > 0 || triggeringNotices.length > 0) {
    summaryParts.push(`Số thông báo rủi ro xác thực: ${Math.max(confirmedSignals.length, triggeringNotices.length)}`);
  }

  return {
    valid: true,
    code: 'OK',
    reason: blockPayment ? 'high_or_critical_vendor_risk' : 'evaluated',
    decision,
    block_payment: blockPayment,
    risk_level: riskLevel,
    endpoint_used: endpointPath,
    tax_code: rawTaxCode,
    invoice_date: rawInvoiceDate,
    overall_status: overallStatus,
    temporal_verdict: temporalVerdict,
    seller_name: sellerName,
    tax_status_code: taxStatusCode,
    tax_status_verbatim: taxStatusVerbatim,
    cashless_proof_required: cashlessProofRequired,
    cashless_threshold_vnd: cashlessThresholdVnd,
    confirmed_signal_count: confirmedSignals.length,
    triggering_notice_count: triggeringNotices.length,
    summary_vi: summaryParts.join(' | '),
    official_portal_url: officialPortalUrl,
    warnings: warningList.join('; '),
  };
}

if (typeof inputData !== 'undefined') {
  // Code by Zapier & Node.js vm sandbox entry point (Zapier awaits returned Promise on output)
  output = run(inputData);
} else if (typeof module !== 'undefined' && module.exports) {
  module.exports = { run };
}
