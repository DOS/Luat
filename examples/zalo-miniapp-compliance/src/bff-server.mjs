/**
 * Zero-dependency hardened Node.js >= 20 BFF server for the Zalo Mini App
 * Vietnam E-Commerce Seller Compliance starter (`examples/zalo-miniapp-compliance`).
 *
 * Security & Compliance Architecture:
 * - Keeps `DOS_API_KEY` (`dos_sk_...`) and `ZALO_APP_SECRET` strictly server-side.
 * - Rejects any client request carrying a `dos_sk_` API key in `Authorization` / `X-API-Key`.
 * - Enforces strict `Content-Security-Policy`, `X-Content-Type-Options: nosniff`,
 *   `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, and `Cache-Control: no-store`
 *   on all API, degraded, and error responses.
 * - Enforces HTTP `405` (with `Allow`) and `413` bounded POST body limits.
 * - Proxies upstream DOS Legal Core calls exclusively to allowlisted
 *   `https://api.dos.ai/v1/law` (or explicit loopback when `allowLoopback: true`)
 *   with `redirect: "manual"`, response size caps, and deep secret redaction.
 * - Defaults statutory dates to `Asia/Ho_Chi_Minh`.
 *
 * @license Apache-2.0
 */

import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  calculateOfflineHsTariff,
  getOfflineBusinessRisk,
  getOfflineInvoiceRisk,
  getOfflineProcedure,
  OFFLINE_HS_CODES,
} from "./fixtures.mjs";
import {
  BILINGUAL_DISCLAIMER,
  buildLuatAppUriUrl,
  buildSecurityHeaders,
  containsDosApiKey,
  DEFAULT_DOS_LAW_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  fetchJsonStrict,
  formatVietnamIsoDate,
  LAW_48_2024_CASHLESS_THRESHOLD_VND,
  LAW_48_2024_EFFECTIVE_DATE,
  MAX_REQUEST_BODY_BYTES,
  MODERN_EINVOICE_START_DATE,
  normalizeHsCode,
  PACKAGE_VERSION,
  PRE_2025_CASHLESS_THRESHOLD_VND,
  redactSecrets,
  sanitizeDvcqgUrl,
  sanitizeOfficialDeepLinks,
  sanitizeOfficialLegalUrl,
  validateDosLawBaseUrl,
  validateHsCode8,
  validateHsRegime,
  validateImportDutyRegime,
  validateInvoiceType,
  validateIsoDate,
  validateOptionalNonNegativeNumber,
  validateOptionalPct,
  validatePositiveNumber,
  validateProcedureCodeOrSlug,
  validateTaxCode,
} from "./security.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STARTER_ROOT = resolve(__dirname, "..");
const PUBLIC_DIR = join(STARTER_ROOT, "public");

const POSITIVE_INT_RE = /^\d+$/;

const STATIC_ASSETS = Object.freeze({
  "/": { file: join(PUBLIC_DIR, "index.html"), contentType: "text/html; charset=utf-8" },
  "/index.html": { file: join(PUBLIC_DIR, "index.html"), contentType: "text/html; charset=utf-8" },
  "/styles.css": { file: join(PUBLIC_DIR, "styles.css"), contentType: "text/css; charset=utf-8" },
  "/app.js": { file: join(PUBLIC_DIR, "app.js"), contentType: "text/javascript; charset=utf-8" },
  "/miniapp-client.mjs": {
    file: join(__dirname, "miniapp-client.mjs"),
    contentType: "text/javascript; charset=utf-8",
  },
  "/src/miniapp-client.mjs": {
    file: join(__dirname, "miniapp-client.mjs"),
    contentType: "text/javascript; charset=utf-8",
  },
});

const DRIFT_SEVERITY_LABELS_VI = Object.freeze({
  expired: "Hết hiệu lực",
  partially_repealed: "Bãi bỏ một phần",
  amended: "Đã sửa đổi / bổ sung",
  not_yet_effective: "Chưa có hiệu lực",
});

function timingSafeEqualUtf8(a, b) {
  const bufA = Buffer.from(String(a), "utf8");
  const bufB = Buffer.from(String(b), "utf8");
  if (bufA.byteLength !== bufB.byteLength) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function sendJson(res, statusCode, payload, extraHeaders = {}, secretsToRedact = []) {
  if (res.writableEnded) return;
  const safePayload = redactSecrets(payload, secretsToRedact);
  const body = JSON.stringify(safePayload);
  res.writeHead(statusCode, {
    ...buildSecurityHeaders({
      noStore: true,
      contentType: "application/json; charset=utf-8",
    }),
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonBodyBounded(req, maxBytes) {
  const rawContentLength = req.headers["content-length"];
  if (typeof rawContentLength === "string" && POSITIVE_INT_RE.test(rawContentLength.trim())) {
    const declared = Number(rawContentLength.trim());
    if (declared > maxBytes) {
      return { ok: false, status: 413, code: "PAYLOAD_TOO_LARGE", message: `Request body exceeds ${maxBytes} byte limit.` };
    }
  }

  const chunks = [];
  let total = 0;

  try {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        return { ok: false, status: 413, code: "PAYLOAD_TOO_LARGE", message: `Request body exceeds ${maxBytes} byte limit.` };
      }
      chunks.push(buf);
    }
  } catch {
    return { ok: false, status: 400, code: "BODY_STREAM_ERROR", message: "Failed to read request body." };
  }

  const rawText = Buffer.concat(chunks).toString("utf8").trim();
  if (!rawText) {
    return { ok: false, status: 400, code: "EMPTY_JSON_BODY", message: "Request JSON body is required." };
  }

  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, status: 400, code: "INVALID_JSON_OBJECT", message: "Request body must be a JSON object." };
    }
    return { ok: true, body: parsed };
  } catch {
    return { ok: false, status: 400, code: "INVALID_JSON", message: "Malformed JSON request body." };
  }
}

function closeExcessRequestBodyAfterResponse(req, res) {
  req.on("error", () => {});
  res.once("finish", () => {
    if (!req.destroyed) {
      req.destroy();
    }
  });
}

function sanitizeRiskSignals(signals) {
  if (!Array.isArray(signals)) return [];
  return signals.map((item) => {
    if (!item || typeof item !== "object") return item;
    return {
      ...item,
      ...(Object.hasOwn(item, "source_url")
        ? { source_url: sanitizeOfficialLegalUrl(item.source_url) }
        : {}),
    };
  });
}

function sanitizeBusinessRiskPayload(raw, safeDeepLinks) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return {
    ...raw,
    confirmed_signals: sanitizeRiskSignals(raw.confirmed_signals),
    upcoming_notices: sanitizeRiskSignals(raw.upcoming_notices),
    official_deep_links: safeDeepLinks,
  };
}

/**
 * Classifies business risk status into a fail-closed seller gate decision.
 */
export function classifyBusinessRiskDecision(data) {
  const status = data?.overall_status;
  const degraded = data?.entity_profile?.degraded === true;
  const activeSignals = Array.isArray(data?.confirmed_signals)
    ? data.confirmed_signals.filter((s) => s && s.is_active !== false)
    : [];

  if (status === "not_found" || status === "seller_not_found") {
    return {
      decision: "REFUSE",
      reason_en: "Supplier MST not found in taxpayer registry — fail closed.",
      reason_vi: "Không tìm thấy MST nhà cung cấp trong dữ liệu đăng ký thuế — từ chối tự động (REFUSE).",
    };
  }
  if (
    degraded ||
    status === "adverse_bulletin_recorded" ||
    status === "tax_status_abnormal" ||
    status === "status_unverified" ||
    activeSignals.length > 0
  ) {
    return {
      decision: "HOLD",
      reason_en: "Adverse tax bulletin, abnormal taxpayer status, or unverified/degraded profile — hold payout & escalate.",
      reason_vi: "Có cảnh báo thuế, trạng thái NNT bất thường hoặc chưa xác minh — tạm giữ thanh toán (HOLD) và kiểm tra thủ công.",
    };
  }
  if (status === "no_adverse_record") {
    return {
      decision: "PROCEED_VERIFY_DIRECTLY",
      reason_en: "No adverse public bulletin indexed — still verify directly on GDT portals.",
      reason_vi: "Chưa ghi nhận cảnh báo công khai — vẫn cần đối chiếu trực tiếp trên cổng Tổng cục Thuế.",
    };
  }
  return {
    decision: "HOLD",
    degraded: true,
    reason_en: "Unknown supplier risk status — fail closed.",
    reason_vi: "Trạng thái rủi ro không xác định — tạm giữ (HOLD).",
  };
}

/**
 * Classifies point-in-time invoice risk + Law 48/2024/QH15 5,000,000 VND cashless payment gate.
 */
export function evaluateSellerInvoiceGate(
  data,
  { invoiceDate, invoiceAmountVnd, sameDayTotalVnd, businessSummaryDegraded = false }
) {
  const warnings = Array.isArray(data?.warnings) ? [...data.warnings] : [];
  const verdict = data?.temporal_verdict || "seller_status_unverified";
  const regime = data?.applicable_regime ?? null;

  const outOfModernWindow =
    invoiceDate < MODERN_EINVOICE_START_DATE ||
    warnings.some((w) => String(w).includes("OUT_OF_MODERN_EINVOICE_WINDOW"));

  const executionGateBlocked =
    warnings.some((w) => String(w).includes("EXECUTION_GATE_BLOCKED")) ||
    verdict === "verification_required_unapproved_rule" ||
    (regime !== null && regime.gate4_approved !== true);

  const isLaw48Effective = invoiceDate >= LAW_48_2024_EFFECTIVE_DATE;
  const statutoryThresholdVnd = isLaw48Effective
    ? LAW_48_2024_CASHLESS_THRESHOLD_VND
    : PRE_2025_CASHLESS_THRESHOLD_VND;

  const effectiveAmountVnd = Math.max(
    typeof invoiceAmountVnd === "number" ? invoiceAmountVnd : -1,
    typeof sameDayTotalVnd === "number" ? sameDayTotalVnd : -1
  );

  let effectiveThresholdVnd;
  if (outOfModernWindow) {
    effectiveThresholdVnd = null;
  } else if (executionGateBlocked) {
    effectiveThresholdVnd =
      typeof regime?.cashless_threshold_vnd === "number" && Number.isFinite(regime.cashless_threshold_vnd)
        ? regime.cashless_threshold_vnd
        : null;
  } else if (isLaw48Effective) {
    // Unconditionally enforce statutory Law 48/2024/QH15 5,000,000 VND threshold
    // so weaker/legacy upstream values (e.g., 20,000,000 VND) can never override it.
    effectiveThresholdVnd = LAW_48_2024_CASHLESS_THRESHOLD_VND;
  } else {
    const upstreamThreshold =
      typeof regime?.cashless_threshold_vnd === "number" &&
      Number.isFinite(regime.cashless_threshold_vnd) &&
      regime.cashless_threshold_vnd > 0
        ? regime.cashless_threshold_vnd
        : statutoryThresholdVnd;
    effectiveThresholdVnd = Math.min(upstreamThreshold, statutoryThresholdVnd);
  }

  let cashlessProofRequired = regime?.cashless_proof_required ?? null;
  if (!outOfModernWindow && !executionGateBlocked) {
    if (effectiveAmountVnd >= effectiveThresholdVnd) {
      // Unconditionally enforce statutory mandatory cashless proof when amount/same-day total
      // meets or exceeds the statutory threshold (never let weaker upstream values suppress it).
      cashlessProofRequired = "mandatory";
    } else if (!cashlessProofRequired) {
      if (effectiveAmountVnd >= 0) {
        cashlessProofRequired =
          typeof sameDayTotalVnd === "number" ? "recommended" : "conditional_on_same_day_total";
      } else {
        cashlessProofRequired = "unknown_amount";
      }
    }
  }

  let decision = "HOLD";
  let degraded = Boolean(businessSummaryDegraded);
  let automatedTaxAdviceBlocked = false;
  let reasonEn = "Escalate to licensed tax adviser before VAT/CIT deduction.";
  let reasonVi = "Chuyển kế toán trưởng hoặc chuyên gia thuế kiểm tra trước khi khấu trừ thuế.";

  if (outOfModernWindow) {
    decision = "HOLD";
    degraded = true;
    automatedTaxAdviceBlocked = true;
    reasonEn =
      "OUT_OF_MODERN_EINVOICE_WINDOW: invoice_date is before 2022-07-01 (Decree 123/2020/NĐ-CP mandatory cutover). Perform manual legacy invoice verification.";
    reasonVi =
      "OUT_OF_MODERN_EINVOICE_WINDOW: Ngày hóa đơn trước 01/07/2022 (thời điểm bắt buộc hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP). Cần kiểm tra thủ công.";
  } else if (executionGateBlocked) {
    decision = "HOLD";
    degraded = true;
    automatedTaxAdviceBlocked = true;
    reasonEn =
      "EXECUTION_GATE_BLOCKED: Tax rule is not Gate 4 human-approved — automated VAT/CIT advice halted fail-closed.";
    reasonVi =
      "EXECUTION_GATE_BLOCKED: Quy tắc thuế chưa được duyệt Gate 4 — dừng tư vấn tự động và chuyển chuyên gia thuế.";
  } else if (verdict === "seller_not_found") {
    decision = "REFUSE";
    reasonEn = "Seller MST was not found — refuse invoice until verified on GDT portals.";
    reasonVi = "Không tìm thấy MST người bán — từ chối hóa đơn (REFUSE) cho đến khi xác minh trên cổng Tổng cục Thuế.";
  } else if (
    businessSummaryDegraded ||
    verdict === "issued_during_adverse_notice_window" ||
    verdict === "seller_status_abnormal_date_unknown" ||
    verdict === "seller_status_unverified"
  ) {
    decision = "HOLD";
    degraded = degraded || verdict === "seller_status_unverified";
    reasonEn = businessSummaryDegraded
      ? "Supplier risk profile is degraded/unverified — hold payment fail-closed and verify directly on GDT portals."
      : `High invoice risk (${verdict}) — hold payment and compile explanatory dossier checklist.`;
    reasonVi = businessSummaryDegraded
      ? "Hồ sơ rủi ro nhà cung cấp đang suy giảm/chưa xác minh — tạm giữ thanh toán (HOLD) và đối chiếu trực tiếp trên cổng Tổng cục Thuế."
      : `Rủi ro hóa đơn cao (${verdict}) — tạm giữ thanh toán (HOLD) và lập bộ hồ sơ giải trình đầy đủ.`;
  } else if (verdict === "issued_before_notice") {
    decision = "HOLD";
    reasonEn =
      "Invoice pre-dates a subsequent adverse notice — retain full economic substance & cashless payment dossier.";
    reasonVi =
      "Hóa đơn lập trước ngày thông báo rủi ro — tạm giữ để rà soát hồ sơ chứng minh giao dịch thực và chứng từ thanh toán không dùng tiền mặt.";
  } else if (verdict === "no_notice_recorded_verify_directly") {
    if (cashlessProofRequired === "mandatory") {
      decision = "VERIFY_CASHLESS_AND_GDT";
      const lawNameEn = isLaw48Effective ? "Law 48/2024/QH15" : "prior VAT Law (< 2025-07-01)";
      const lawNameVi = isLaw48Effective ? "Luật 48/2024/QH15" : "Luật Thuế GTGT trước 01/07/2025";
      reasonEn = `No adverse notice indexed, but ${lawNameEn} cashless payment proof is MANDATORY (>= ${effectiveThresholdVnd.toLocaleString("en-US")} VND). Verify invoice XML on GDT portal.`;
      reasonVi = `Chưa ghi nhận thông báo rủi ro, nhưng BẮT BUỘC có chứng từ thanh toán không dùng tiền mặt theo ${lawNameVi} (>= ${effectiveThresholdVnd.toLocaleString("vi-VN")} VNĐ). Đối chiếu hóa đơn trực tiếp trên cổng Tổng cục Thuế.`;
    } else {
      decision = "PROCEED_VERIFY_DIRECTLY";
      reasonEn =
        "No adverse notice indexed — verify invoice XML directly on https://tracuuhoadon.gdt.gov.vn/ and monitor same-day invoice totals.";
      reasonVi =
        "Chưa ghi nhận thông báo rủi ro — vẫn cần đối chiếu mã hóa đơn trên https://tracuuhoadon.gdt.gov.vn/ và cộng dồn tổng hóa đơn cùng ngày.";
    }
  }

  return {
    decision,
    degraded,
    automated_tax_advice_blocked: automatedTaxAdviceBlocked,
    reason_en: reasonEn,
    reason_vi: reasonVi,
    cashless_gate: {
      law_reference: isLaw48Effective ? "Law 48/2024/QH15" : "Prior VAT Law (< 2025-07-01)",
      effective_date: isLaw48Effective ? LAW_48_2024_EFFECTIVE_DATE : MODERN_EINVOICE_START_DATE,
      threshold_vnd: effectiveThresholdVnd,
      cashless_proof_required: cashlessProofRequired,
      invoice_amount_vnd: invoiceAmountVnd ?? null,
      same_day_total_vnd: sameDayTotalVnd ?? null,
    },
  };
}

/**
 * Extracts structured legal-basis drift alerts from a DVCQG ProcedureDetail payload.
 */
export function extractProcedureDriftAlerts(detail) {
  const bases = Array.isArray(detail?.legal_bases) ? detail.legal_bases : [];
  const alerts = [];
  for (const basis of bases) {
    if (!basis || typeof basis !== "object") continue;
    const severity =
      typeof basis.drift_severity === "string" && basis.drift_severity
        ? basis.drift_severity
        : basis.is_partially_repealed
          ? "partially_repealed"
          : basis.effectiveness_status && basis.effectiveness_status !== "effective"
            ? basis.effectiveness_status
            : null;
    if (!basis.drift_alert && !severity) continue;

    alerts.push({
      doc_number: String(basis.doc_number || basis.raw_code || "unknown"),
      doc_uri: typeof basis.doc_uri === "string" ? basis.doc_uri : null,
      luat_url:
        typeof basis.doc_uri === "string"
          ? (() => {
              try {
                return buildLuatAppUriUrl(basis.doc_uri);
              } catch {
                return null;
              }
            })()
          : null,
      title: String(basis.linked_doc_title || basis.title || ""),
      effectiveness_status: basis.effectiveness_status || null,
      drift_severity: severity || "amended",
      drift_severity_vi: DRIFT_SEVERITY_LABELS_VI[severity || "amended"] || severity || "Cảnh báo",
      drift_message:
        typeof basis.drift_message === "string" && basis.drift_message.trim()
          ? basis.drift_message.trim()
          : `${basis.doc_number || basis.raw_code}: ${severity || "drift detected"}`,
      superseded_by: basis.superseded_by ?? null,
    });
  }
  return alerts;
}

function enrichHsDetail(raw, requestedCode, asOfDate) {
  const rates = Array.isArray(raw?.rates)
    ? raw.rates.map((r) => ({
        ...r,
        source_url: sanitizeOfficialLegalUrl(r?.source_url),
        luat_url:
          typeof r?.source_doc_uri === "string"
            ? (() => {
                try {
                  return buildLuatAppUriUrl(r.source_doc_uri);
                } catch {
                  return null;
                }
              })()
            : null,
      }))
    : [];

  const mfnRate = rates.find((r) => r.regime === "MFN") || null;
  const ftaRates = rates.filter(
    (r) =>
      r &&
      typeof r.rate_pct === "number" &&
      !["MFN", "NORMAL", "EXPORT", "VAT", "SCT"].includes(r.regime)
  );
  ftaRates.sort((a, b) => a.rate_pct - b.rate_pct);
  const bestFta = ftaRates[0] || null;

  return {
    code: String(raw?.code || requestedCode),
    code_formatted: String(raw?.code_formatted || raw?.code || requestedCode),
    level: raw?.level ?? String(raw?.code || requestedCode).length,
    description_vi: String(raw?.description_vi || ""),
    description_en: String(raw?.description_en || ""),
    unit_vi: raw?.unit_vi ?? null,
    unit_en: raw?.unit_en ?? null,
    as_of: raw?.as_of || asOfDate,
    breadcrumb: Array.isArray(raw?.breadcrumb) ? raw.breadcrumb : [],
    children: Array.isArray(raw?.children) ? raw.children : [],
    rates,
    mfn_fallback: mfnRate,
    best_fta: bestFta,
    co_reminder: bestFta
      ? {
          regime: bestFta.regime,
          co_form: bestFta.co_form ?? null,
          en: `Preferential ${bestFta.regime} rate (${bestFta.rate_text || `${bestFta.rate_pct}%`}) is NOT automatic — submit valid Certificate of Origin (${bestFta.co_form || "applicable C/O"}) to Vietnam Customs or MFN fallback (${mfnRate?.rate_text ?? "N/A"}) applies.`,
          vi: `Thuế suất ưu đãi ${bestFta.regime} (${bestFta.rate_text || `${bestFta.rate_pct}%`}) KHÔNG tự động áp dụng — phải nộp C/O hợp lệ (${bestFta.co_form || "C/O theo hiệp định"}) cho Hải quan Việt Nam, nếu không sẽ áp dụng thuế MFN (${mfnRate?.rate_text ?? "N/A"}).`,
        }
      : null,
    source_doc_uri: raw?.source_doc_uri ?? null,
    source_url: sanitizeOfficialLegalUrl(raw?.source_url),
    luat_url:
      typeof raw?.source_doc_uri === "string"
        ? (() => {
            try {
              return buildLuatAppUriUrl(raw.source_doc_uri);
            } catch {
              return null;
            }
          })()
        : null,
  };
}

function enrichProcedureDetail(raw, requestedCode, asOfDate) {
  const driftAlerts = extractProcedureDriftAlerts(raw);
  const safeSourceUrl = sanitizeDvcqgUrl(raw?.source_url);
  const hasDriftAlert = Boolean(raw?.has_drift_alert) || driftAlerts.length > 0;
  const totalBases = typeof raw?.legal_basis_count === "number" ? raw.legal_basis_count : (Array.isArray(raw?.legal_bases) ? raw.legal_bases.length : 0);
  const linkedBases = typeof raw?.linked_legal_basis_count === "number" ? raw.linked_legal_basis_count : 0;

  return {
    procedure_code: String(raw?.procedure_code || requestedCode),
    slug: String(raw?.slug || requestedCode),
    name: String(raw?.name || ""),
    promulgating_agency_name: String(raw?.promulgating_agency_name || ""),
    executing_agencies: String(raw?.executing_agencies || ""),
    decision_number: raw?.decision_number ?? null,
    is_ministry: Boolean(raw?.is_ministry),
    is_province: Boolean(raw?.is_province),
    is_ward: Boolean(raw?.is_ward),
    is_full_process: Boolean(raw?.is_full_process),
    is_offline_only: Boolean(raw?.is_offline_only),
    as_of_date: raw?.as_of_date || asOfDate,
    source_url: safeSourceUrl,
    source_url_verified: safeSourceUrl !== null,
    execution_methods: Array.isArray(raw?.execution_methods) ? raw.execution_methods : [],
    execution_cases: Array.isArray(raw?.execution_cases) ? raw.execution_cases : [],
    legal_basis_count: totalBases,
    linked_legal_basis_count: linkedBases,
    unlinked_legal_basis_warning:
      linkedBases < totalBases
        ? `Only ${linkedBases}/${totalBases} legal bases are linked to canonical VBQPPL URIs; verify remaining citations directly on https://dichvucong.gov.vn/.`
        : null,
    has_drift_alert: hasDriftAlert,
    drift_alerts: driftAlerts,
    legal_bases: Array.isArray(raw?.legal_bases) ? raw.legal_bases : [],
  };
}

/**
 * Creates a hardened Node.js HTTP request handler for the Zalo Mini App Compliance BFF.
 */
export function createBffRequestHandler({
  apiKey = process.env.DOS_API_KEY || "",
  zaloAppSecret = process.env.ZALO_APP_SECRET || "",
  dosLawBaseUrl = process.env.DOS_LAW_BASE_URL || DEFAULT_DOS_LAW_BASE_URL,
  bffSessionToken = process.env.BFF_SESSION_TOKEN || "",
  allowedOrigins = [],
  offline = false,
  allowLoopback = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
  maxBodyBytes = MAX_REQUEST_BODY_BYTES,
  now = () => new Date(),
  fetchImpl = globalThis.fetch,
  secretsToRedact = [],
} = {}) {
  const cleanApiKey = typeof apiKey === "string" ? apiKey.trim() : "";
  const cleanZaloSecret = typeof zaloAppSecret === "string" ? zaloAppSecret.trim() : "";
  const cleanSessionToken = typeof bffSessionToken === "string" ? bffSessionToken.trim() : "";

  if (cleanSessionToken && containsDosApiKey(cleanSessionToken)) {
    throw new Error(
      "BFF_SESSION_TOKEN must NEVER be a dos_sk_ DOS API key; use a separate short-lived session secret."
    );
  }

  const validatedDosBaseUrl = validateDosLawBaseUrl(dosLawBaseUrl, { allowLoopback });
  const allowedOriginSet = new Set(
    (Array.isArray(allowedOrigins) ? allowedOrigins : [])
      .map((o) => (typeof o === "string" ? o.trim() : ""))
      .filter((o) => {
        if (!o) return false;
        try {
          const parsed = new URL(o);
          return parsed.protocol === "https:" && parsed.origin === o;
        } catch {
          return false;
        }
      })
  );

  const allSecretsToRedact = [
    ...(cleanApiKey ? [cleanApiKey] : []),
    ...(cleanZaloSecret ? [cleanZaloSecret] : []),
    ...(cleanSessionToken ? [cleanSessionToken] : []),
    ...secretsToRedact,
  ];

  // Preload static assets from explicit allowlist (zero arbitrary filesystem path reads)
  const staticCache = new Map();
  for (const [routePath, meta] of Object.entries(STATIC_ASSETS)) {
    staticCache.set(routePath, {
      contentType: meta.contentType,
      body: readFileSync(meta.file),
    });
  }

  async function callDosLaw(method, pathWithQuery, body = undefined) {
    if (!cleanApiKey) {
      const err = new Error("Server-side DOS_API_KEY is not configured for live BFF requests.");
      err.code = "BFF_MISSING_API_KEY";
      err.status = 503;
      throw err;
    }
    const url = `${validatedDosBaseUrl}${pathWithQuery}`;
    return fetchJsonStrict(url, {
      method,
      headers: {
        Authorization: `Bearer ${cleanApiKey}`,
      },
      body,
      timeoutMs,
      maxResponseBytes,
      secretsToRedact: allSecretsToRedact,
      fetchImpl,
    });
  }

  function buildCorsHeaders(req) {
    const origin = req.headers.origin;
    if (typeof origin === "string" && allowedOriginSet.has(origin)) {
      return {
        "Access-Control-Allow-Origin": origin,
        Vary: "Origin",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      };
    }
    return {};
  }

  function rejectClientDosKeyIfPresent(req, res, corsHeaders) {
    const hasKeyInHeaders = Object.entries(req.headers || {}).some(
      ([k, v]) =>
        k.toLowerCase() === "x-api-key" ||
        containsDosApiKey(k) ||
        containsDosApiKey(v)
    );
    if (hasKeyInHeaders || containsDosApiKey(req.url || "")) {
      sendJson(
        res,
        400,
        {
          ok: false,
          degraded: true,
          code: "CLIENT_API_KEY_FORBIDDEN",
          message:
            "Clients must never send dos_sk_ API keys to the BFF. Remove DOS_API_KEY from the Zalo Mini App bundle.",
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        corsHeaders,
        allSecretsToRedact
      );
      return true;
    }
    return false;
  }

  function verifyOptionalSession(req, res, corsHeaders) {
    if (!cleanSessionToken) return true;
    const authHeader = String(req.headers.authorization || "").trim();
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const token = match ? match[1].trim() : "";
    if (!token || !timingSafeEqualUtf8(token, cleanSessionToken)) {
      sendJson(
        res,
        401,
        {
          ok: false,
          degraded: true,
          code: "UNAUTHORIZED_SESSION",
          message: "Valid BFF Bearer session token is required.",
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        corsHeaders,
        allSecretsToRedact
      );
      return false;
    }
    return true;
  }

  function handleUpstreamError(res, err, corsHeaders) {
    const upstreamStatus = typeof err?.status === "number" ? err.status : 0;
    const isGateBlocked = err?.code === "EXECUTION_GATE_BLOCKED" || upstreamStatus === 402;
    const status =
      upstreamStatus === 404
        ? 404
        : isGateBlocked
          ? 402
          : upstreamStatus === 429
            ? 429
            : upstreamStatus === 503 || err?.code === "BFF_MISSING_API_KEY"
              ? 503
              : 502;

    sendJson(
      res,
      status,
      {
        ok: false,
        degraded: true,
        decision: "HOLD",
        code: err?.code || "UPSTREAM_DEGRADED",
        message: err instanceof Error ? err.message : String(err),
        automated_tax_advice_blocked: isGateBlocked,
        disclaimer: BILINGUAL_DISCLAIMER,
      },
      corsHeaders,
      allSecretsToRedact
    );
  }

  async function routeRequest(req, res, corsHeaders) {
    const rawReqUrl = typeof req.url === "string" ? req.url : "/";
    if (!rawReqUrl.startsWith("/") || rawReqUrl.startsWith("//")) {
      sendJson(
        res,
        400,
        {
          ok: false,
          degraded: true,
          code: "INVALID_REQUEST_URL",
          message: "Request URL must be an origin-form path.",
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        corsHeaders,
        allSecretsToRedact
      );
      return;
    }

    let url;
    try {
      url = new URL(rawReqUrl, "http://127.0.0.1");
    } catch {
      sendJson(
        res,
        400,
        {
          ok: false,
          degraded: true,
          code: "INVALID_REQUEST_URL",
          message: "Malformed request URL.",
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        corsHeaders,
        allSecretsToRedact
      );
      return;
    }

    const pathname = url.pathname;
    const method = (req.method || "GET").toUpperCase();

    // CORS preflight for allowlisted Zalo Mini App WebView origins
    if (method === "OPTIONS" && pathname.startsWith("/api/")) {
      res.writeHead(204, {
        ...buildSecurityHeaders({ noStore: true }),
        ...corsHeaders,
      });
      res.end();
      return;
    }

    // Static Mini App UI assets (strict allowlist only — zero path traversal)
    if (staticCache.has(pathname)) {
      if (method !== "GET" && method !== "HEAD") {
        sendJson(
          res,
          405,
          {
            ok: false,
            code: "METHOD_NOT_ALLOWED",
            message: "Only GET and HEAD are allowed for static Mini App assets.",
          },
          { Allow: "GET, HEAD", ...corsHeaders },
          allSecretsToRedact
        );
        return;
      }
      const asset = staticCache.get(pathname);
      res.writeHead(200, {
        ...buildSecurityHeaders({
          noStore: false,
          contentType: asset.contentType,
        }),
        "Content-Length": String(asset.body.byteLength),
      });
      if (method === "HEAD") {
        res.end();
      } else {
        res.end(asset.body);
      }
      return;
    }

    // Health endpoint
    if (pathname === "/api/healthz" || pathname === "/healthz") {
      if (method !== "GET" && method !== "HEAD") {
        sendJson(
          res,
          405,
          { ok: false, code: "METHOD_NOT_ALLOWED", message: "Only GET is allowed on /api/healthz." },
          { Allow: "GET, HEAD", ...corsHeaders },
          allSecretsToRedact
        );
        return;
      }
      const defaultAsOfDate = formatVietnamIsoDate(now());
      const payload = {
        ok: true,
        status: "healthy",
        mode: offline ? "offline" : "live",
        version: PACKAGE_VERSION,
        default_as_of_date: defaultAsOfDate,
        timezone: "Asia/Ho_Chi_Minh",
        disclaimer: BILINGUAL_DISCLAIMER,
      };
      if (method === "HEAD") {
        res.writeHead(200, {
          ...buildSecurityHeaders({ noStore: true, contentType: "application/json; charset=utf-8" }),
          ...corsHeaders,
        });
        res.end();
        return;
      }
      sendJson(res, 200, payload, corsHeaders, allSecretsToRedact);
      return;
    }

    // Reject client dos_sk_ API keys on all /api/seller/* routes
    if (pathname.startsWith("/api/seller/")) {
      if (rejectClientDosKeyIfPresent(req, res, corsHeaders)) return;
      if (!verifyOptionalSession(req, res, corsHeaders)) return;
    }

    const defaultAsOfDate = formatVietnamIsoDate(now());

    // 1. GET /api/seller/hs-codes/:code
    const hsMatch = pathname.match(/^\/api\/seller\/hs-codes\/([^/]+)$/);
    if (hsMatch) {
      if (method !== "GET") {
        sendJson(
          res,
          405,
          { ok: false, code: "METHOD_NOT_ALLOWED", message: "Only GET is allowed on /api/seller/hs-codes/:code." },
          { Allow: "GET", ...corsHeaders },
          allSecretsToRedact
        );
        return;
      }

      let hsCode;
      let regime;
      let asOf;
      try {
        hsCode = normalizeHsCode(decodeURIComponent(hsMatch[1]));
        regime = validateHsRegime(url.searchParams.get("regime"));
        asOf = url.searchParams.get("as_of")
          ? validateIsoDate(url.searchParams.get("as_of"), "as_of")
          : defaultAsOfDate;
      } catch (err) {
        sendJson(
          res,
          400,
          { ok: false, code: "INVALID_HS_QUERY", message: err.message, disclaimer: BILINGUAL_DISCLAIMER },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      if (offline) {
        const fixture = OFFLINE_HS_CODES[hsCode];
        if (!fixture) {
          sendJson(
            res,
            404,
            {
              ok: false,
              code: "HS_CODE_NOT_FOUND",
              message: `Offline fixture has no HS code "${hsCode}". Available samples: ${Object.keys(OFFLINE_HS_CODES).join(", ")}.`,
              disclaimer: BILINGUAL_DISCLAIMER,
            },
            corsHeaders,
            allSecretsToRedact
          );
          return;
        }
        const filtered = regime
          ? { ...fixture, rates: fixture.rates.filter((r) => r.regime === regime || r.regime === "MFN") }
          : fixture;
        sendJson(
          res,
          200,
          {
            ok: true,
            mode: "offline",
            data: enrichHsDetail(filtered, hsCode, asOf),
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      try {
        const qs = new URLSearchParams({ as_of: asOf });
        if (regime) qs.set("regime", regime);
        const raw = await callDosLaw("GET", `/hs-codes/${encodeURIComponent(hsCode)}?${qs.toString()}`);
        if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Array.isArray(raw.rates)) {
          throw new Error(`Invalid HsCodeDetail payload for ${hsCode}`);
        }
        sendJson(
          res,
          200,
          {
            ok: true,
            mode: "live",
            data: enrichHsDetail(raw, hsCode, asOf),
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
      } catch (err) {
        handleUpstreamError(res, err, corsHeaders);
      }
      return;
    }

    // 2. POST /api/seller/hs-calculate
    if (pathname === "/api/seller/hs-calculate") {
      if (method !== "POST") {
        sendJson(
          res,
          405,
          { ok: false, code: "METHOD_NOT_ALLOWED", message: "Only POST is allowed on /api/seller/hs-calculate." },
          { Allow: "POST", ...corsHeaders },
          allSecretsToRedact
        );
        return;
      }

      const bodyResult = await readJsonBodyBounded(req, maxBodyBytes);
      if (!bodyResult.ok) {
        const extra = bodyResult.status === 413 ? { Connection: "close", ...corsHeaders } : corsHeaders;
        if (bodyResult.status === 413) {
          closeExcessRequestBodyAfterResponse(req, res);
        }
        sendJson(
          res,
          bodyResult.status,
          { ok: false, degraded: true, code: bodyResult.code, message: bodyResult.message, disclaimer: BILINGUAL_DISCLAIMER },
          extra,
          allSecretsToRedact
        );
        return;
      }

      if (containsDosApiKey(bodyResult.body)) {
        sendJson(
          res,
          400,
          {
            ok: false,
            degraded: true,
            code: "CLIENT_API_KEY_FORBIDDEN",
            message: "Request body must never contain a dos_sk_ API key.",
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      let calcPayload;
      try {
        const b = bodyResult.body;
        const hsCode = validateHsCode8(b.hs_code);
        const cifValue = validatePositiveNumber(b.cif_value, "cif_value", { max: 1e15 });
        const currency = b.currency ? String(b.currency).trim().toUpperCase() : "VND";
        if (currency !== "VND" && currency !== "USD") {
          throw new Error('currency must be "VND" or "USD"');
        }
        let exchangeRateVnd;
        if (b.exchange_rate_vnd !== undefined && b.exchange_rate_vnd !== null && b.exchange_rate_vnd !== "") {
          exchangeRateVnd = validatePositiveNumber(b.exchange_rate_vnd, "exchange_rate_vnd", { max: 1e9 });
        } else if (currency === "USD") {
          throw new Error(
            'exchange_rate_vnd is required when currency is "USD" (never fabricate FX rates).'
          );
        }
        const regime = validateImportDutyRegime(b.regime);
        const vatRatePct = validateOptionalPct(b.vat_rate_pct, "vat_rate_pct", { max: 100 });
        const sctRatePct = validateOptionalPct(b.sct_rate_pct, "sct_rate_pct", { max: 500 });
        const asOf = b.as_of ? validateIsoDate(b.as_of, "as_of") : defaultAsOfDate;

        calcPayload = {
          hs_code: hsCode,
          cif_value: cifValue,
          currency,
          ...(exchangeRateVnd !== undefined ? { exchange_rate_vnd: exchangeRateVnd } : {}),
          regime,
          ...(vatRatePct !== undefined ? { vat_rate_pct: vatRatePct } : {}),
          ...(sctRatePct !== undefined ? { sct_rate_pct: sctRatePct } : {}),
          as_of: asOf,
        };
      } catch (err) {
        sendJson(
          res,
          400,
          { ok: false, code: "INVALID_HS_CALC_INPUT", message: err.message, disclaimer: BILINGUAL_DISCLAIMER },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      if (offline) {
        const result = calculateOfflineHsTariff(calcPayload, defaultAsOfDate);
        if (!result) {
          sendJson(
            res,
            404,
            {
              ok: false,
              code: "HS_CODE_NOT_FOUND",
              message: `Offline fixture has no 8-digit HS code "${calcPayload.hs_code}".`,
              disclaimer: BILINGUAL_DISCLAIMER,
            },
            corsHeaders,
            allSecretsToRedact
          );
          return;
        }
        sendJson(
          res,
          200,
          {
            ok: true,
            mode: "offline",
            data: {
              ...result,
              source_url: sanitizeOfficialLegalUrl(result.source_url),
              luat_url: result.source_doc_uri ? buildLuatAppUriUrl(result.source_doc_uri) : null,
            },
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      try {
        const raw = await callDosLaw("POST", "/hs-codes/calculate", calcPayload);
        if (
          !raw ||
          typeof raw !== "object" ||
          Array.isArray(raw) ||
          typeof raw.cif_value_vnd !== "number" ||
          !Number.isFinite(raw.cif_value_vnd) ||
          typeof raw.landed_cost_vnd !== "number" ||
          !Number.isFinite(raw.landed_cost_vnd)
        ) {
          throw new Error(`Invalid HsTariffCalculateResponse payload for ${calcPayload.hs_code}`);
        }
        sendJson(
          res,
          200,
          {
            ok: true,
            mode: "live",
            data: {
              ...raw,
              source_url: sanitizeOfficialLegalUrl(raw.source_url),
              luat_url:
                typeof raw.source_doc_uri === "string"
                  ? (() => {
                      try {
                        return buildLuatAppUriUrl(raw.source_doc_uri);
                      } catch {
                        return null;
                      }
                    })()
                  : null,
            },
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
      } catch (err) {
        handleUpstreamError(res, err, corsHeaders);
      }
      return;
    }

    // 3. GET /api/seller/procedures/:code
    const procMatch = pathname.match(/^\/api\/seller\/procedures\/([^/]+)$/);
    if (procMatch) {
      if (method !== "GET") {
        sendJson(
          res,
          405,
          { ok: false, code: "METHOD_NOT_ALLOWED", message: "Only GET is allowed on /api/seller/procedures/:code." },
          { Allow: "GET", ...corsHeaders },
          allSecretsToRedact
        );
        return;
      }

      let codeOrSlug;
      let asOfDate;
      try {
        codeOrSlug = validateProcedureCodeOrSlug(decodeURIComponent(procMatch[1]));
        asOfDate = url.searchParams.get("as_of_date")
          ? validateIsoDate(url.searchParams.get("as_of_date"), "as_of_date")
          : defaultAsOfDate;
      } catch (err) {
        sendJson(
          res,
          400,
          { ok: false, code: "INVALID_PROCEDURE_QUERY", message: err.message, disclaimer: BILINGUAL_DISCLAIMER },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      if (offline) {
        const fixture = getOfflineProcedure(codeOrSlug, asOfDate);
        if (!fixture) {
          sendJson(
            res,
            404,
            {
              ok: false,
              code: "PROCEDURE_NOT_FOUND",
              message: `Offline fixture has no DVCQG TTHC code "${codeOrSlug}". Available samples: 1.001193, 1.004602, 2.002043.`,
              disclaimer: BILINGUAL_DISCLAIMER,
            },
            corsHeaders,
            allSecretsToRedact
          );
          return;
        }
        sendJson(
          res,
          200,
          {
            ok: true,
            mode: "offline",
            data: enrichProcedureDetail(fixture, codeOrSlug, asOfDate),
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      try {
        const qs = new URLSearchParams({ as_of_date: asOfDate });
        const raw = await callDosLaw(
          "GET",
          `/procedures/${encodeURIComponent(codeOrSlug)}?${qs.toString()}`
        );
        if (!raw || typeof raw !== "object" || !Array.isArray(raw.legal_bases)) {
          throw new Error(`Invalid ProcedureDetail payload for ${codeOrSlug}`);
        }
        sendJson(
          res,
          200,
          {
            ok: true,
            mode: "live",
            data: enrichProcedureDetail(raw, codeOrSlug, asOfDate),
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
      } catch (err) {
        handleUpstreamError(res, err, corsHeaders);
      }
      return;
    }

    // 4. POST /api/seller/risk-lookup (strict POST JSON body only — never query string)
    if (pathname === "/api/seller/risk-lookup") {
      if (method !== "POST") {
        sendJson(
          res,
          405,
          {
            ok: false,
            code: "METHOD_NOT_ALLOWED",
            message: "Only POST JSON body is allowed on /api/seller/risk-lookup (never put MST in query strings).",
          },
          { Allow: "POST", ...corsHeaders },
          allSecretsToRedact
        );
        return;
      }

      const bodyResult = await readJsonBodyBounded(req, maxBodyBytes);
      if (!bodyResult.ok) {
        const extra = bodyResult.status === 413 ? { Connection: "close", ...corsHeaders } : corsHeaders;
        if (bodyResult.status === 413) {
          closeExcessRequestBodyAfterResponse(req, res);
        }
        sendJson(
          res,
          bodyResult.status,
          { ok: false, degraded: true, code: bodyResult.code, message: bodyResult.message, disclaimer: BILINGUAL_DISCLAIMER },
          extra,
          allSecretsToRedact
        );
        return;
      }

      if (containsDosApiKey(bodyResult.body)) {
        sendJson(
          res,
          400,
          {
            ok: false,
            degraded: true,
            code: "CLIENT_API_KEY_FORBIDDEN",
            message: "Request body must never contain a dos_sk_ API key.",
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      let lookupPayload;
      try {
        const b = bodyResult.body;
        lookupPayload = {
          tax_code: validateTaxCode(b.tax_code),
          ...(typeof b.include_industries === "boolean"
            ? { include_industries: b.include_industries }
            : {}),
          ...(typeof b.include_fuzzy_matches === "boolean"
            ? { include_fuzzy_matches: b.include_fuzzy_matches }
            : {}),
        };
      } catch (err) {
        sendJson(
          res,
          400,
          { ok: false, code: "INVALID_TAX_CODE", message: err.message, disclaimer: BILINGUAL_DISCLAIMER },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      try {
        const raw = offline
          ? getOfflineBusinessRisk(lookupPayload.tax_code)
          : await callDosLaw("POST", "/risk/lookup", lookupPayload);
        if (!raw || typeof raw !== "object" || Array.isArray(raw) || typeof raw.overall_status !== "string") {
          throw new Error(`Invalid BusinessRiskLookup payload for ${lookupPayload.tax_code}`);
        }
        const gate = classifyBusinessRiskDecision(raw);
        const safeDeepLinks = sanitizeOfficialDeepLinks(raw.official_deep_links);
        sendJson(
          res,
          200,
          {
            ok: true,
            mode: offline ? "offline" : "live",
            degraded:
              Boolean(gate.degraded) ||
              Boolean(raw.entity_profile?.degraded) ||
              raw.overall_status === "status_unverified",
            decision: gate.decision,
            reason_en: gate.reason_en,
            reason_vi: gate.reason_vi,
            data: sanitizeBusinessRiskPayload(raw, safeDeepLinks),
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
      } catch (err) {
        handleUpstreamError(res, err, corsHeaders);
      }
      return;
    }

    // 5. POST /api/seller/invoice-check (strict POST JSON body + Law 48/2024/QH15 5M VND cashless gate)
    if (pathname === "/api/seller/invoice-check") {
      if (method !== "POST") {
        sendJson(
          res,
          405,
          {
            ok: false,
            code: "METHOD_NOT_ALLOWED",
            message: "Only POST JSON body is allowed on /api/seller/invoice-check (never put MST in query strings).",
          },
          { Allow: "POST", ...corsHeaders },
          allSecretsToRedact
        );
        return;
      }

      const bodyResult = await readJsonBodyBounded(req, maxBodyBytes);
      if (!bodyResult.ok) {
        const extra = bodyResult.status === 413 ? { Connection: "close", ...corsHeaders } : corsHeaders;
        if (bodyResult.status === 413) {
          closeExcessRequestBodyAfterResponse(req, res);
        }
        sendJson(
          res,
          bodyResult.status,
          { ok: false, degraded: true, code: bodyResult.code, message: bodyResult.message, disclaimer: BILINGUAL_DISCLAIMER },
          extra,
          allSecretsToRedact
        );
        return;
      }

      if (containsDosApiKey(bodyResult.body)) {
        sendJson(
          res,
          400,
          {
            ok: false,
            degraded: true,
            code: "CLIENT_API_KEY_FORBIDDEN",
            message: "Request body must never contain a dos_sk_ API key.",
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      let invoicePayload;
      try {
        const b = bodyResult.body;
        const taxCode = validateTaxCode(b.tax_code);
        const invoiceDate = b.invoice_date
          ? validateIsoDate(b.invoice_date, "invoice_date")
          : defaultAsOfDate;
        const invoiceAmountVnd = validateOptionalNonNegativeNumber(
          b.invoice_amount_vnd,
          "invoice_amount_vnd"
        );
        const sameDayTotalVnd = validateOptionalNonNegativeNumber(
          b.same_day_total_vnd,
          "same_day_total_vnd"
        );
        const invoiceType = validateInvoiceType(b.invoice_type);

        invoicePayload = {
          tax_code: taxCode,
          invoice_date: invoiceDate,
          ...(invoiceAmountVnd !== undefined ? { invoice_amount_vnd: invoiceAmountVnd } : {}),
          ...(sameDayTotalVnd !== undefined ? { same_day_total_vnd: sameDayTotalVnd } : {}),
          invoice_type: invoiceType,
        };
      } catch (err) {
        sendJson(
          res,
          400,
          { ok: false, code: "INVALID_INVOICE_CHECK_INPUT", message: err.message, disclaimer: BILINGUAL_DISCLAIMER },
          corsHeaders,
          allSecretsToRedact
        );
        return;
      }

      try {
        const raw = offline
          ? getOfflineInvoiceRisk(invoicePayload)
          : await callDosLaw("POST", "/risk/invoice-check", invoicePayload);
        if (!raw || typeof raw !== "object" || Array.isArray(raw) || typeof raw.temporal_verdict !== "string") {
          throw new Error(`Invalid InvoiceVendorRisk payload for ${invoicePayload.tax_code}`);
        }

        let businessSummary = raw.business_risk_summary ?? null;
        if (!businessSummary && !offline && bodyResult.body.include_business_lookup === true) {
          businessSummary = await callDosLaw("POST", "/risk/lookup", {
            tax_code: invoicePayload.tax_code,
          });
        }

        const businessSummaryDegraded = Boolean(
          businessSummary?.entity_profile?.degraded ||
            businessSummary?.overall_status === "status_unverified"
        );

        const gate = evaluateSellerInvoiceGate(raw, {
          invoiceDate: invoicePayload.invoice_date,
          invoiceAmountVnd: invoicePayload.invoice_amount_vnd,
          sameDayTotalVnd: invoicePayload.same_day_total_vnd,
          businessSummaryDegraded,
        });

        const safeDeepLinks = sanitizeOfficialDeepLinks(
          businessSummary?.official_deep_links || raw.official_deep_links
        );

        const safeCitations = Array.isArray(raw.statutory_citations)
          ? raw.statutory_citations.map((c) => ({
              ...c,
              luat_url:
                typeof c?.node_uri === "string"
                  ? (() => {
                      try {
                        return buildLuatAppUriUrl(c.node_uri);
                      } catch {
                        return null;
                      }
                    })()
                  : null,
            }))
          : [];

        const safeNotices = Array.isArray(raw.triggering_notices)
          ? raw.triggering_notices.map((n) => ({
              ...n,
              source_url: sanitizeOfficialLegalUrl(n?.source_url),
            }))
          : [];

        sendJson(
          res,
          200,
          {
            ok: true,
            mode: offline ? "offline" : "live",
            degraded: gate.degraded || businessSummaryDegraded,
            decision: gate.decision,
            automated_tax_advice_blocked: gate.automated_tax_advice_blocked,
            reason_en: gate.reason_en,
            reason_vi: gate.reason_vi,
            cashless_gate: gate.cashless_gate,
            data: {
              ...raw,
              triggering_notices: safeNotices,
              statutory_citations: safeCitations,
              business_risk_summary: sanitizeBusinessRiskPayload(businessSummary, safeDeepLinks),
              official_deep_links: safeDeepLinks,
            },
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          corsHeaders,
          allSecretsToRedact
        );
      } catch (err) {
        handleUpstreamError(res, err, corsHeaders);
      }
      return;
    }

    // 404 fallback
    sendJson(
      res,
      404,
      {
        ok: false,
        code: "NOT_FOUND",
        message: "Route not found.",
        disclaimer: BILINGUAL_DISCLAIMER,
      },
      corsHeaders,
      allSecretsToRedact
    );
  }

  return async function handleRequest(req, res) {
    const corsHeaders = buildCorsHeaders(req);
    try {
      await routeRequest(req, res, corsHeaders);
    } catch (err) {
      sendJson(
        res,
        500,
        {
          ok: false,
          degraded: true,
          decision: "HOLD",
          code: "INTERNAL_BFF_ERROR",
          message: err instanceof Error ? err.message : String(err),
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        corsHeaders,
        allSecretsToRedact
      );
    }
  };
}

/**
 * Creates a configured Node.js `http.Server` for the Zalo Mini App Compliance BFF.
 */
export function createBffServer(options = {}) {
  const server = http.createServer(createBffRequestHandler(options));
  server.requestTimeout = options.requestTimeoutMs ?? 30_000;
  server.headersTimeout = options.headersTimeoutMs ?? 15_000;
  server.keepAliveTimeout = options.keepAliveTimeoutMs ?? 5_000;
  return server;
}
