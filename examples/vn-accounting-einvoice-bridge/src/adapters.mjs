/**
 * Inbound payload normalizers and structured compliance response renderers for:
 * - MISA AMIS Accounting / meInvoice (purchase vouchers & e-invoice XML-JSON metadata)
 * - Fast Accounting (AP vouchers, supplier MST checks, and pre-posting batches)
 * - Base.vn Workflow / Request (approval webhooks & structured ALLOW/WARN/HOLD cards)
 *
 * Zero external runtime dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import {
  BILINGUAL_DISCLAIMER,
  MAX_BATCH_ITEMS,
  normalizeInvoiceType,
  normalizeIsoDate,
  normalizeTaxCode,
  parseStrictNonNegativeAmount,
  validateProcedureCodeOrSlug,
} from "./security.mjs";

const DECISION_SEVERITY = Object.freeze({
  ALLOW: 0,
  WARN: 1,
  HOLD: 2,
});

function isPresent(v) {
  if (v === undefined || v === null) return false;
  if (typeof v === "string") return v.trim() !== "";
  return true;
}

function firstPresent(...values) {
  for (const v of values) {
    if (isPresent(v)) return v;
  }
  return undefined;
}

function stripDiacritics(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .trim()
    .toLowerCase();
}

/**
 * Normalize Vietnamese & English payment method labels from MISA AMIS, meInvoice,
 * Fast Accounting, and Base.vn into canonical cashless verification categories.
 *
 * Fail-closed: mixed cash/transfer labels (e.g. "TM/CK", "TM/Chuyển khoản",
 * "Tiền mặt/Bù trừ") and negated/unpaid labels (e.g. "Chưa chuyển khoản",
 * "Không chuyển khoản") NEVER receive `cashless_verified: true`.
 */
export function normalizePaymentMethod(raw) {
  if (!isPresent(raw)) {
    return { method: "unknown", cashless_verified: false, raw: null };
  }
  const rawStr = String(raw).trim();
  const normalized = stripDiacritics(rawStr).replace(/\s+/g, " ");
  const compact = normalized.replace(/[\s_-]+/g, "_");

  // Exact affirmative statutory cashless phrases
  if (compact === "cashless" || compact === "khong_dung_tien_mat" || normalized === "khong dung tien mat") {
    return { method: "bank_transfer", cashless_verified: true, raw: rawStr };
  }

  // Fail closed on negated / unpaid / pending payment phrases (e.g. "Chưa chuyển khoản", "Không chuyển khoản")
  // Note: omit bare "no" because diacritic-stripped Vietnamese "nợ" (debt, e.g. "Bù trừ công nợ") becomes "no".
  if (/\b(?:chua|khong|not|unpaid|pending|none)\b/.test(normalized)) {
    return { method: "unknown", cashless_verified: false, raw: rawStr };
  }

  // Tokenize across common mixed-method separators ("/", "+", "&", ",", ";", "|", "va", "hoac", "or")
  const segments = normalized
    .split(/(?:[/+&;,|]|\b(?:va|hoac|or)\b)/)
    .map((s) => s.trim())
    .filter(Boolean);

  const classifySingleSegment = (seg) => {
    const c = seg.replace(/[\s_-]+/g, "_");
    if (c === "cash" || c === "tm" || c === "tien_mat" || c === "petty_cash") {
      return "cash";
    }
    if (
      c === "bank_transfer" ||
      c === "ck" ||
      c === "chuyen_khoan" ||
      c === "bank" ||
      c === "wire" ||
      c === "unc" ||
      c === "uy_nhiem_chi" ||
      c === "chuyen_khoan_ngan_hang"
    ) {
      return "bank_transfer";
    }
    if (c === "card" || c === "the" || c === "credit_card" || c === "debit_card" || c === "the_ngan_hang") {
      return "card";
    }
    if (c === "ewallet" || c === "vi_dien_tu") {
      return "ewallet";
    }
    if (c === "offset" || c === "bu_tru" || c === "clearing" || c === "bu_tru_cong_no") {
      return "offset";
    }
    return "unknown";
  };

  if (segments.length === 0) {
    return { method: "unknown", cashless_verified: false, raw: rawStr };
  }

  const kinds = segments.map(classifySingleSegment);
  const hasCash = kinds.includes("cash");
  const hasCashless = kinds.some(
    (k) => k === "bank_transfer" || k === "card" || k === "ewallet" || k === "offset",
  );

  // Any mixture of cash + cashless (e.g. "TM/CK", "TM/Chuyển khoản", "Tiền mặt/Bù trừ") fails closed
  if (hasCash && hasCashless) {
    return {
      method: "cash_or_transfer_unverified",
      cashless_verified: false,
      raw: rawStr,
    };
  }

  // Multiple segments without cash: only allow if every segment is recognized & identical
  if (segments.length > 1) {
    const unique = new Set(kinds);
    if (unique.size === 1 && !unique.has("unknown") && !unique.has("cash")) {
      const only = kinds[0];
      return { method: only, cashless_verified: true, raw: rawStr };
    }
    return {
      method: hasCash ? "cash_or_transfer_unverified" : "unknown",
      cashless_verified: false,
      raw: rawStr,
    };
  }

  const single = kinds[0];
  if (single === "cash") {
    return { method: "cash", cashless_verified: false, raw: rawStr };
  }
  if (single === "bank_transfer" || single === "card" || single === "ewallet" || single === "offset") {
    return { method: single, cashless_verified: true, raw: rawStr };
  }
  return { method: "unknown", cashless_verified: false, raw: rawStr };
}

function normalizeCitedDocuments(rawCitations, validationErrors) {
  if (rawCitations === undefined || rawCitations === null) return [];
  if (!Array.isArray(rawCitations)) {
    validationErrors.push("INVALID_CITATIONS_FORMAT");
    return [];
  }
  if (rawCitations.length > 10) {
    validationErrors.push("TOO_MANY_CITATIONS");
    return [];
  }
  const results = [];
  for (const item of rawCitations) {
    if (typeof item === "string" && item.trim()) {
      results.push({
        cited_doc_number: item.trim().slice(0, 128),
        cited_article: undefined,
        claim_text: `Legal basis referenced on voucher: ${item.trim()}`,
      });
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      const docNumber = firstPresent(item.cited_doc_number, item.doc_number, item.document_number);
      if (typeof docNumber !== "string" || !docNumber.trim()) {
        validationErrors.push("INVALID_CITATIONS_FORMAT");
        continue;
      }
      const article = firstPresent(item.cited_article, item.article);
      const claim = firstPresent(
        item.claim_text,
        item.claim,
        `Legal basis referenced on voucher: ${docNumber.trim()}`,
      );
      results.push({
        cited_doc_number: docNumber.trim().slice(0, 128),
        cited_article:
          typeof article === "string" && article.trim() ? article.trim().slice(0, 128) : undefined,
        claim_text: String(claim).trim().slice(0, 4000),
      });
    } else {
      validationErrors.push("INVALID_CITATIONS_FORMAT");
    }
  }
  return results;
}

function normalizeTthcCodes(rawCodes, validationErrors) {
  if (rawCodes === undefined || rawCodes === null) return [];
  const list = Array.isArray(rawCodes) ? rawCodes : [rawCodes];
  if (list.length > 10) {
    validationErrors.push("TOO_MANY_TTHC_CODES");
    return [];
  }
  const valid = [];
  for (const entry of list) {
    if (!isPresent(entry)) {
      validationErrors.push("INVALID_TTHC_CODE");
      continue;
    }
    const check = validateProcedureCodeOrSlug(String(entry));
    if (!check.valid) {
      validationErrors.push("INVALID_TTHC_CODE");
    } else {
      valid.push(check.codeOrSlug);
    }
  }
  return valid;
}

function buildCanonicalVoucher({
  platform,
  rawTaxCode,
  rawInvoiceNumber,
  rawInvoiceSeries,
  rawExplicitVndAmount = undefined,
  rawGenericAmount = undefined,
  rawForeignAmount = undefined,
  rawCurrency = undefined,
  rawSameDayTotalVnd,
  rawPaymentMethod,
  rawInvoiceDate,
  rawInvoiceType,
  rawOrgRefId,
  rawSupplierName,
  rawCitations,
  rawTthcCodes,
  platformRef = {},
  forceInvoiceKind = false,
}) {
  const validationErrors = [];

  const taxRes = normalizeTaxCode(rawTaxCode);
  if (!taxRes.valid) {
    validationErrors.push(taxRes.reason);
  }

  const normalizedCurrency = isPresent(rawCurrency)
    ? String(rawCurrency).trim().toUpperCase().replace("VNĐ", "VND")
    : null;
  const isExplicitVndCurrency = normalizedCurrency === null || normalizedCurrency === "VND";

  const hasInvoiceFields =
    forceInvoiceKind ||
    isPresent(rawInvoiceNumber) ||
    isPresent(rawInvoiceSeries) ||
    isPresent(rawInvoiceDate) ||
    isPresent(rawExplicitVndAmount) ||
    isPresent(rawGenericAmount) ||
    isPresent(rawForeignAmount) ||
    isPresent(rawSameDayTotalVnd) ||
    isPresent(rawPaymentMethod) ||
    isPresent(rawInvoiceType);

  const recordKind = hasInvoiceFields ? "invoice" : "supplier_mst";

  let invoiceDate = null;
  if (isPresent(rawInvoiceDate)) {
    invoiceDate = normalizeIsoDate(String(rawInvoiceDate));
    if (!invoiceDate) {
      validationErrors.push("INVALID_INVOICE_DATE");
    }
  } else if (recordKind === "invoice") {
    validationErrors.push("MISSING_INVOICE_DATE");
  }

  // Prefer explicit VND fields even on foreign-currency invoices; fail closed when only foreign/ambiguous amount exists
  let effectiveRawVndAmount;
  if (isPresent(rawExplicitVndAmount)) {
    effectiveRawVndAmount = rawExplicitVndAmount;
  } else if (isPresent(rawGenericAmount)) {
    if (isExplicitVndCurrency) {
      effectiveRawVndAmount = rawGenericAmount;
    } else {
      validationErrors.push("FOREIGN_CURRENCY_MISSING_VND_AMOUNT");
    }
  } else if (isPresent(rawForeignAmount)) {
    if (normalizedCurrency === "VND") {
      effectiveRawVndAmount = rawForeignAmount;
    } else {
      validationErrors.push("FOREIGN_CURRENCY_MISSING_VND_AMOUNT");
    }
  }

  const amountRes = parseStrictNonNegativeAmount(effectiveRawVndAmount, "total_amount_vnd");
  if (!amountRes.valid) {
    validationErrors.push("INVALID_TOTAL_AMOUNT_VND");
  }

  const sameDayRes = parseStrictNonNegativeAmount(rawSameDayTotalVnd, "same_day_total_vnd");
  if (!sameDayRes.valid) {
    validationErrors.push("INVALID_SAME_DAY_TOTAL_VND");
  }

  let invoiceType;
  if (isPresent(rawInvoiceType)) {
    invoiceType = normalizeInvoiceType(rawInvoiceType);
    if (invoiceType === null) {
      validationErrors.push("INVALID_INVOICE_TYPE");
      invoiceType = undefined;
    }
  }

  const payment = normalizePaymentMethod(rawPaymentMethod);
  const citedDocuments = normalizeCitedDocuments(rawCitations, validationErrors);
  const tthcCodes = normalizeTthcCodes(rawTthcCodes, validationErrors);

  return {
    platform,
    record_kind: recordKind,
    tax_code: taxRes.tax_code,
    invoice_number: isPresent(rawInvoiceNumber) ? String(rawInvoiceNumber).trim() : null,
    invoice_series: isPresent(rawInvoiceSeries) ? String(rawInvoiceSeries).trim() : null,
    invoice_date: invoiceDate,
    total_amount_vnd: amountRes.valid ? amountRes.value : undefined,
    same_day_total_vnd: sameDayRes.valid ? sameDayRes.value : undefined,
    payment_method: payment.method,
    payment_method_raw: payment.raw,
    cashless_verified: payment.cashless_verified,
    invoice_type: invoiceType,
    org_ref_id: isPresent(rawOrgRefId) ? String(rawOrgRefId).trim() : null,
    supplier_name: isPresent(rawSupplierName) ? String(rawSupplierName).trim() : null,
    cited_documents: citedDocuments,
    tthc_codes: tthcCodes,
    platform_ref: platformRef,
    validation_errors: validationErrors,
  };
}

// ---------------------------------------------------------------------------
// 1. MISA AMIS Accounting / meInvoice Adapter
// ---------------------------------------------------------------------------

/**
 * Normalize a MISA AMIS Accounting purchase voucher or meInvoice XML-JSON metadata payload.
 */
export function normalizeMisaAmisPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      platform: "misa_amis",
      record_kind: "invoice",
      tax_code: null,
      validation_errors: ["INVALID_PAYLOAD_OBJECT"],
      cited_documents: [],
      tthc_codes: [],
      platform_ref: {},
    };
  }

  const inv =
    payload.invoice && typeof payload.invoice === "object" && !Array.isArray(payload.invoice)
      ? payload.invoice
      : payload;

  const rawForeignAmount = firstPresent(
    inv.TotalAmountOC,
    inv.total_amount_oc,
    payload.TotalAmountOC,
    payload.total_amount_oc,
  );
  const rawMisaAmount = firstPresent(
    inv.total_amount,
    inv.TotalAmount,
    payload.total_amount,
    payload.TotalAmount,
  );

  return buildCanonicalVoucher({
    platform: "misa_amis",
    forceInvoiceKind: true,
    rawTaxCode: firstPresent(
      inv.tax_code,
      inv.seller_tax_code,
      inv.SellerTaxCode,
      inv.vendor_tax_code,
      payload.tax_code,
      payload.seller_tax_code,
    ),
    rawInvoiceNumber: firstPresent(inv.invoice_number, inv.inv_no, inv.InvNo, inv.invoice_no),
    rawInvoiceSeries: firstPresent(
      inv.invoice_series,
      inv.inv_series,
      inv.InvSeries,
      inv.invoice_template_series,
    ),
    rawExplicitVndAmount: firstPresent(
      inv.total_amount_vnd,
      inv.invoice_amount_vnd,
      payload.total_amount_vnd,
      payload.invoice_amount_vnd,
      isPresent(rawForeignAmount) ? rawMisaAmount : undefined,
    ),
    rawGenericAmount: rawMisaAmount,
    rawForeignAmount,
    rawCurrency: firstPresent(inv.currency, inv.CurrencyCode, payload.currency, payload.CurrencyCode),
    rawSameDayTotalVnd: firstPresent(
      inv.same_day_total_vnd,
      inv.SameDayTotalVnd,
      payload.same_day_total_vnd,
    ),
    rawPaymentMethod: firstPresent(
      inv.payment_method,
      inv.payment_method_name,
      inv.PaymentMethodName,
      payload.payment_method,
    ),
    rawInvoiceDate: firstPresent(inv.invoice_date, inv.inv_date, inv.InvDate),
    rawInvoiceType: firstPresent(inv.invoice_type, inv.InvoiceType, inv.inv_type),
    rawOrgRefId: firstPresent(
      payload.org_ref_id,
      inv.org_ref_id,
      payload.OrgRefId,
      payload.ref_id,
      payload.RefID,
      payload.company_code,
    ),
    rawSupplierName: firstPresent(
      inv.supplier_name,
      inv.seller_legal_name,
      inv.SellerLegalName,
      payload.supplier_name,
    ),
    rawCitations: firstPresent(payload.cited_documents, payload.legal_citations, inv.cited_documents),
    rawTthcCodes: firstPresent(payload.tthc_codes, inv.tthc_codes),
    platformRef: {
      ref_id: firstPresent(payload.ref_id, payload.RefID, inv.ref_id) ?? null,
      voucher_no: firstPresent(payload.voucher_no, payload.RefNo, inv.voucher_no) ?? null,
      meinvoice_guid: firstPresent(inv.meinvoice_guid, inv.TransactionID, payload.meinvoice_guid) ?? null,
    },
  });
}

/**
 * Render structured MISA AMIS Accounting / meInvoice pre-posting gate response.
 */
export function renderMisaAmisResponse(evaluation) {
  const decision = evaluation.decision;
  const voucherStatus =
    decision === "ALLOW"
      ? "APPROVED_FOR_POSTING"
      : decision === "WARN"
        ? "POST_WITH_WARNING"
        : "BLOCKED_PRE_POSTING";

  return {
    platform: "misa_amis",
    decision,
    allow_posting: decision !== "HOLD",
    block_posting: decision === "HOLD",
    voucher_status: voucherStatus,
    org_ref_id: evaluation.voucher.org_ref_id,
    platform_ref: evaluation.voucher.platform_ref,
    invoice_ref: {
      tax_code: evaluation.voucher.tax_code,
      invoice_series: evaluation.voucher.invoice_series,
      invoice_number: evaluation.voucher.invoice_number,
      invoice_date: evaluation.voucher.invoice_date,
      total_amount_vnd: evaluation.voucher.total_amount_vnd ?? null,
      payment_method: evaluation.voucher.payment_method,
    },
    reasons_vi: evaluation.reasons_vi,
    reasons_en: evaluation.reasons_en,
    einvoice_regime: evaluation.einvoice_regime,
    cashless_gate: evaluation.cashless_gate,
    vendor_risk: evaluation.vendor_risk,
    dossier_checklist: evaluation.dossier_checklist,
    citation_checks: evaluation.citation_checks,
    tthc_checks: evaluation.tthc_checks,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

// ---------------------------------------------------------------------------
// 2. Fast Accounting Adapter (Single AP Voucher, Supplier MST, or Pre-Posting Batch)
// ---------------------------------------------------------------------------

function normalizeSingleFastVoucher(item, parentOrgRefId = null, { isBatchItem = false } = {}) {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return {
      platform: "fast_accounting",
      record_kind: "invoice",
      tax_code: null,
      validation_errors: ["INVALID_PAYLOAD_OBJECT"],
      cited_documents: [],
      tthc_codes: [],
      platform_ref: {},
    };
  }

  const hasVoucherMarker =
    isBatchItem ||
    isPresent(item.stt_rec) ||
    isPresent(item.ma_ct) ||
    isPresent(item.voucher_id) ||
    isPresent(item.voucher_code) ||
    isPresent(item.so_ct) ||
    isPresent(item.ngay_ct);

  return buildCanonicalVoucher({
    platform: "fast_accounting",
    forceInvoiceKind: hasVoucherMarker,
    rawTaxCode: firstPresent(item.tax_code, item.ma_so_thue, item.mst_ncc, item.mst),
    rawInvoiceNumber: firstPresent(item.invoice_number, item.so_hd, item.so_hoa_don, item.so_ct),
    rawInvoiceSeries: firstPresent(item.invoice_series, item.ky_hieu, item.mau_so_ky_hieu),
    rawExplicitVndAmount: firstPresent(
      item.total_amount_vnd,
      item.invoice_amount_vnd,
      isPresent(item.t_tt_nt) ? item.t_tt : undefined,
    ),
    rawGenericAmount: firstPresent(item.tong_tien, item.t_tt),
    rawForeignAmount: firstPresent(item.t_tt_nt),
    rawCurrency: firstPresent(item.currency, item.ma_nt),
    rawSameDayTotalVnd: firstPresent(item.same_day_total_vnd, item.tong_tien_trong_ngay),
    rawPaymentMethod: firstPresent(item.payment_method, item.ht_tt, item.hinh_thuc_tt),
    rawInvoiceDate: firstPresent(item.invoice_date, item.ngay_hd),
    rawInvoiceType: firstPresent(item.invoice_type, item.loai_hd),
    rawOrgRefId: firstPresent(item.org_ref_id, item.ma_dvcs, parentOrgRefId),
    rawSupplierName: firstPresent(item.supplier_name, item.ten_kh, item.ten_ncc),
    rawCitations: firstPresent(item.cited_documents, item.legal_citations),
    rawTthcCodes: item.tthc_codes,
    platformRef: {
      stt_rec: firstPresent(item.stt_rec, item.voucher_id) ?? null,
      ma_ct: firstPresent(item.ma_ct, item.voucher_code) ?? null,
      ma_kh: firstPresent(item.ma_kh, item.supplier_code) ?? null,
    },
  });
}

/**
 * Normalize a Fast Accounting single AP voucher, supplier MST lookup, or pre-posting batch.
 */
export function normalizeFastAccountingPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      platform: "fast_accounting",
      is_batch: false,
      batch_id: null,
      org_ref_id: null,
      items: [normalizeSingleFastVoucher(null)],
      validation_errors: ["INVALID_PAYLOAD_OBJECT"],
    };
  }

  const parentOrgRefId = firstPresent(payload.org_ref_id, payload.ma_dvcs) ?? null;
  const hasBatchKey =
    payload.vouchers !== undefined ||
    payload.items !== undefined ||
    payload.records !== undefined;
  const rawBatch = firstPresent(payload.vouchers, payload.items, payload.records);

  if (hasBatchKey && !Array.isArray(rawBatch)) {
    return {
      platform: "fast_accounting",
      is_batch: true,
      batch_id: firstPresent(payload.batch_id, payload.ma_lo) ?? null,
      org_ref_id: parentOrgRefId,
      items: [],
      validation_errors: ["INVALID_BATCH_FORMAT"],
    };
  }

  if (Array.isArray(rawBatch)) {
    if (rawBatch.length === 0) {
      return {
        platform: "fast_accounting",
        is_batch: true,
        batch_id: firstPresent(payload.batch_id, payload.ma_lo) ?? null,
        org_ref_id: parentOrgRefId,
        items: [],
        validation_errors: ["EMPTY_BATCH"],
      };
    }
    if (rawBatch.length > MAX_BATCH_ITEMS) {
      return {
        platform: "fast_accounting",
        is_batch: true,
        batch_id: firstPresent(payload.batch_id, payload.ma_lo) ?? null,
        org_ref_id: parentOrgRefId,
        items: [],
        validation_errors: ["BATCH_TOO_LARGE"],
      };
    }
    return {
      platform: "fast_accounting",
      is_batch: true,
      batch_id: firstPresent(payload.batch_id, payload.ma_lo) ?? null,
      org_ref_id: parentOrgRefId,
      items: rawBatch.map((entry) =>
        normalizeSingleFastVoucher(entry, parentOrgRefId, { isBatchItem: true }),
      ),
      validation_errors: [],
    };
  }

  return {
    platform: "fast_accounting",
    is_batch: false,
    batch_id: null,
    org_ref_id: parentOrgRefId,
    items: [normalizeSingleFastVoucher(payload, parentOrgRefId)],
    validation_errors: [],
  };
}

/**
 * Render Fast Accounting single or batch pre-posting compliance response.
 */
export function renderFastAccountingResponse(normalizedBatch, evaluations) {
  if (normalizedBatch.validation_errors.length > 0) {
    return {
      platform: "fast_accounting",
      is_batch: normalizedBatch.is_batch,
      batch_id: normalizedBatch.batch_id,
      org_ref_id: normalizedBatch.org_ref_id,
      decision: "HOLD",
      allow_posting: false,
      block_posting: true,
      gl_posting_flag: "BLOCKED",
      counts: { total: 0, allow: 0, warn: 0, hold: 1 },
      reasons_vi: [
        `Dữ liệu lô chứng từ Fast Accounting không hợp lệ (${normalizedBatch.validation_errors.join(", ")}) — tự động khóa hạch toán (HOLD).`,
      ],
      reasons_en: [
        `Invalid Fast Accounting payload (${normalizedBatch.validation_errors.join(", ")}) — posting blocked fail-closed (HOLD).`,
      ],
      results: [],
      disclaimer: BILINGUAL_DISCLAIMER,
    };
  }

  let strictDecision = "ALLOW";
  const counts = { total: evaluations.length, allow: 0, warn: 0, hold: 0 };

  const renderedItems = evaluations.map((ev, index) => {
    if (DECISION_SEVERITY[ev.decision] > DECISION_SEVERITY[strictDecision]) {
      strictDecision = ev.decision;
    }
    if (ev.decision === "ALLOW") counts.allow += 1;
    else if (ev.decision === "WARN") counts.warn += 1;
    else counts.hold += 1;

    return {
      index,
      record_kind: ev.voucher.record_kind,
      decision: ev.decision,
      allow_posting: ev.decision !== "HOLD",
      block_posting: ev.decision === "HOLD",
      gl_posting_flag:
        ev.decision === "ALLOW" ? "READY" : ev.decision === "WARN" ? "REVIEW_BEFORE_POST" : "BLOCKED",
      tax_code: ev.voucher.tax_code,
      invoice_series: ev.voucher.invoice_series,
      invoice_number: ev.voucher.invoice_number,
      invoice_date: ev.voucher.invoice_date,
      total_amount_vnd: ev.voucher.total_amount_vnd ?? null,
      payment_method: ev.voucher.payment_method,
      platform_ref: ev.voucher.platform_ref,
      reasons_vi: ev.reasons_vi,
      reasons_en: ev.reasons_en,
      einvoice_regime: ev.einvoice_regime,
      cashless_gate: ev.cashless_gate,
      vendor_risk: ev.vendor_risk,
      dossier_checklist: ev.dossier_checklist,
      citation_checks: ev.citation_checks,
      tthc_checks: ev.tthc_checks,
    };
  });

  return {
    platform: "fast_accounting",
    is_batch: normalizedBatch.is_batch,
    batch_id: normalizedBatch.batch_id,
    org_ref_id: normalizedBatch.org_ref_id,
    decision: strictDecision,
    allow_posting: strictDecision !== "HOLD",
    block_posting: strictDecision === "HOLD",
    gl_posting_flag:
      strictDecision === "ALLOW"
        ? "READY"
        : strictDecision === "WARN"
          ? "REVIEW_BEFORE_POST"
          : "BLOCKED",
    counts,
    results: renderedItems,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

// ---------------------------------------------------------------------------
// 3. Base.vn Workflow / Request Adapter
// ---------------------------------------------------------------------------

function extractBaseVnFields(payload) {
  const flat = {};
  if (payload.form_data && typeof payload.form_data === "object" && !Array.isArray(payload.form_data)) {
    for (const [k, v] of Object.entries(payload.form_data)) {
      if (isPresent(v)) flat[k] = v;
    }
  }
  if (Array.isArray(payload.custom_fields)) {
    for (const field of payload.custom_fields) {
      if (field && typeof field === "object") {
        const key = firstPresent(field.key, field.name, field.id);
        if (typeof key === "string" && key.trim() && isPresent(field.value)) {
          flat[key.trim()] = field.value;
        }
      }
    }
  }
  for (const [k, v] of Object.entries(payload)) {
    if (k === "form_data" || k === "custom_fields") continue;
    if (isPresent(v)) {
      flat[k] = v;
    }
  }
  return flat;
}

/**
 * Normalize a Base.vn Request / Workflow approval webhook payload.
 */
export function normalizeBaseVnPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      platform: "base_vn",
      record_kind: "invoice",
      tax_code: null,
      validation_errors: ["INVALID_PAYLOAD_OBJECT"],
      cited_documents: [],
      tthc_codes: [],
      platform_ref: {},
    };
  }

  const fields = extractBaseVnFields(payload);
  return buildCanonicalVoucher({
    platform: "base_vn",
    forceInvoiceKind: true,
    rawTaxCode: firstPresent(fields.tax_code, fields.supplier_tax_code, fields.mst_ncc, fields.mst),
    rawInvoiceNumber: firstPresent(fields.invoice_number, fields.so_hoa_don, fields.inv_no),
    rawInvoiceSeries: firstPresent(fields.invoice_series, fields.ky_hieu_hoa_don, fields.inv_series),
    rawExplicitVndAmount: firstPresent(
      fields.total_amount_vnd,
      fields.amount_vnd,
      fields.so_tien_vnd,
      fields.invoice_amount_vnd,
    ),
    rawGenericAmount: firstPresent(fields.total_amount, fields.amount),
    rawCurrency: firstPresent(fields.currency, fields.currency_code, fields.loai_tien),
    rawSameDayTotalVnd: firstPresent(fields.same_day_total_vnd, fields.tong_tien_trong_ngay),
    rawPaymentMethod: firstPresent(
      fields.payment_method,
      fields.hinh_thuc_thanh_toan,
      fields.payment_type,
    ),
    rawInvoiceDate: firstPresent(fields.invoice_date, fields.ngay_hoa_don, fields.inv_date),
    rawInvoiceType: firstPresent(fields.invoice_type, fields.loai_hoa_don),
    rawOrgRefId: firstPresent(fields.org_ref_id, fields.company_id, fields.department_code),
    rawSupplierName: firstPresent(fields.supplier_name, fields.vendor_name, fields.ten_ncc),
    rawCitations: firstPresent(fields.cited_documents, fields.legal_citations),
    rawTthcCodes: firstPresent(fields.tthc_codes, fields.procedure_codes),
    platformRef: {
      request_id: firstPresent(payload.request_id, payload.id) ?? null,
      workflow_id: firstPresent(payload.workflow_id, payload.group_id) ?? null,
      stage_name: firstPresent(payload.stage_name, payload.stage) ?? null,
      requester_email: firstPresent(payload.requester_email, payload.creator_email) ?? null,
    },
  });
}

/**
 * Render a Base.vn Workflow / Request structured approval card decision response
 * (`ALLOW` / `WARN` / `HOLD` with Vietnamese & English reason bullets).
 */
export function renderBaseVnResponse(evaluation) {
  const decision = evaluation.decision;
  const badge =
    decision === "ALLOW"
      ? { tone: "success", label_vi: "CHO PHÉP DUYỆT (ALLOW)", label_en: "ALLOW APPROVAL" }
      : decision === "WARN"
        ? { tone: "warning", label_vi: "CẦN RÀ SOÁT (WARN)", label_en: "REVIEW REQUIRED (WARN)" }
        : { tone: "danger", label_vi: "TẠM DỪNG DUYỆT (HOLD)", label_en: "APPROVAL BLOCKED (HOLD)" };

  const invoiceLabel = evaluation.voucher.invoice_number
    ? `${evaluation.voucher.invoice_series ?? ""} ${evaluation.voucher.invoice_number}`.trim()
    : evaluation.voucher.tax_code ?? "N/A";

  const actionChecklistVi = [];
  if (evaluation.cashless_gate?.requires_cashless_proof) {
    actionChecklistVi.push(
      `Đính kèm Ủy nhiệm chi / sao kê ngân hàng chứng minh thanh toán không dùng tiền mặt (>= ${evaluation.cashless_gate.threshold_vnd.toLocaleString("vi-VN")} VNĐ theo ${evaluation.cashless_gate.statutory_basis}).`,
    );
  }
  if (evaluation.dossier_checklist.length > 0) {
    for (const item of evaluation.dossier_checklist) {
      actionChecklistVi.push(`${item.title_vi}: ${item.notes_vi}`);
    }
  }
  if (evaluation.tthc_checks.some((t) => t.has_drift_alert)) {
    actionChecklistVi.push(
      "Kiểm tra cảnh báo lệch căn cứ pháp lý TTHC trên https://dichvucong.gov.vn/ trước khi nộp hồ sơ.",
    );
  }
  actionChecklistVi.push(
    "Đối chiếu file XML hóa đơn điện tử trực tiếp trên https://hoadondientu.gdt.gov.vn/.",
  );

  return {
    platform: "base_vn",
    request_id: evaluation.voucher.platform_ref.request_id,
    workflow_id: evaluation.voucher.platform_ref.workflow_id,
    stage_name: evaluation.voucher.platform_ref.stage_name,
    org_ref_id: evaluation.voucher.org_ref_id,
    decision,
    allow_approval: decision !== "HOLD",
    block_approval: decision === "HOLD",
    badge,
    card_title_vi: `[DOS Pháp lý] Kiểm tra hóa đơn ${invoiceLabel} — ${badge.label_vi}`,
    card_title_en: `[DOS Legal] E-Invoice Compliance Check ${invoiceLabel} — ${badge.label_en}`,
    reason_bullets_vi: evaluation.reasons_vi,
    reason_bullets_en: evaluation.reasons_en,
    action_checklist_vi: actionChecklistVi,
    statutory_timeline: evaluation.einvoice_regime,
    cashless_gate: evaluation.cashless_gate,
    vendor_risk: evaluation.vendor_risk,
    citations: evaluation.citation_checks,
    tthc_alerts: evaluation.tthc_checks,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}
