/**
 * SAP Business One (Service Layer / OData) & Oracle NetSuite (SuiteTalk REST /
 * SuiteScript RESTlet) payload normalizers, HS tariff request normalizer, and
 * strict fail-closed AP/vendor accounting gate evaluator.
 *
 * Zero external runtime dependencies — Node.js 22+ built-ins only.
 *
 * @license Apache-2.0
 */

import {
  HS_MAX_CIF_VALUE,
  HS_MAX_EXCHANGE_RATE_VND,
  HS_TARIFF_CURRENCIES,
  HS_TARIFF_REGIMES,
  normalizeHsCodeInput,
  normalizeIsoDate,
  normalizeTaxCode,
  redactSecrets,
} from "./security.mjs";

const HS_TARIFF_REGIME_SET = new Set(HS_TARIFF_REGIMES);
const HS_TARIFF_CURRENCY_SET = new Set(HS_TARIFF_CURRENCIES);
const STRICT_DECIMAL_RE = /^\d+(?:\.\d+)?$/;
const VN_DOT_THOUSANDS_RE = /^[1-9]\d{0,2}(?:\.\d{3})+$/;
const CURRENCY_CODE_RE = /^[A-Z]{3}$/;

const ADVERSE_OVERALL_STATUSES = new Set([
  "tax_status_abnormal",
  "status_unverified",
  "adverse_bulletin_recorded",
  "not_found",
]);

const NON_ADVERSE_NOTICE_TYPES = new Set(["tax_invoice_suspension_lifted"]);

function hasActiveAdverseConfirmedSignal(signals) {
  return signals.some(
    (s) =>
      s &&
      typeof s === "object" &&
      s.is_active !== false &&
      !NON_ADVERSE_NOTICE_TYPES.has(s.notice_type),
  );
}

function isPresent(v) {
  if (v === undefined || v === null) return false;
  if (typeof v === "string") return v.trim() !== "";
  return true;
}

function isZeroAmount(v) {
  if (v === 0) return true;
  if (typeof v === "string") return /^0+(?:\.0+)?$/.test(v.trim());
  return false;
}

/**
 * Return the first non-null, non-undefined, non-empty-string candidate
 * (preserving numeric `0`, booleans, and objects).
 */
function firstPresent(...values) {
  for (const v of values) {
    if (isPresent(v)) return v;
  }
  return undefined;
}

function parseOptionalFiniteNumber(raw, { name, min, max, exclusiveMin = false }) {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
    return { valid: true, value: undefined };
  }
  if (typeof raw === "boolean") {
    return { valid: false, message: `${name} must be a finite number.` };
  }
  let num;
  if (typeof raw === "number") {
    num = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return { valid: true, value: undefined };
    // Reject ambiguous locale separators (e.g. "1.500,50", "8,5", "25.400", "485.000", ",")
    if (!STRICT_DECIMAL_RE.test(trimmed) || VN_DOT_THOUSANDS_RE.test(trimmed)) {
      return {
        valid: false,
        message: `${name} must be an unambiguous non-negative decimal number (no commas or dot thousands separators).`,
      };
    }
    num = Number(trimmed);
  } else {
    return { valid: false, message: `${name} must be a finite number.` };
  }
  if (!Number.isFinite(num)) {
    return { valid: false, message: `${name} must be a finite number.` };
  }
  if (exclusiveMin ? num <= min : num < min) {
    return {
      valid: false,
      message: `${name} must be ${exclusiveMin ? "greater than" : "at least"} ${min}.`,
    };
  }
  if (num > max) {
    return { valid: false, message: `${name} must be at most ${max}.` };
  }
  return { valid: true, value: num };
}

/**
 * Parse currency code from a string or NetSuite currency reference object
 * (`{ refName: "USD" }`, `{ code: "USD" }`, `{ name: "USD" }`).
 * Fails closed (`valid: false`) for unrecognized objects or invalid currency strings.
 */
function parseCurrencyCode(raw, defaultCode = "VND") {
  if (!isPresent(raw)) {
    return { valid: true, value: defaultCode };
  }
  let candidate;
  if (typeof raw === "string") {
    candidate = raw.trim();
  } else if (typeof raw === "object" && !Array.isArray(raw)) {
    candidate = firstPresent(raw.refName, raw.code, raw.name, raw.id);
    if (typeof candidate !== "string") {
      return { valid: false, value: null };
    }
    candidate = candidate.trim();
  } else {
    return { valid: false, value: null };
  }

  const upper = candidate.toUpperCase();
  if (upper === "VNĐ") {
    return { valid: true, value: "VND" };
  }
  if (!CURRENCY_CODE_RE.test(upper)) {
    return { valid: false, value: null };
  }
  return { valid: true, value: upper };
}

/**
 * Map SAP Business One / Oracle NetSuite / Vietnamese invoice type codes to
 * canonical OpenAPI `InvoiceType` enum.
 */
export function normalizeInvoiceType(raw) {
  if (!isPresent(raw)) return undefined;
  const key = String(raw).trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (
    key === "vat_einvoice" ||
    key === "1" ||
    key === "01gtkt" ||
    key === "gtgt" ||
    key === "vat" ||
    key === "hoa_don_gtgt"
  ) {
    return "vat_einvoice";
  }
  if (
    key === "sales_einvoice" ||
    key === "2" ||
    key === "02gttt" ||
    key === "sales" ||
    key === "ban_hang" ||
    key === "hoa_don_ban_hang"
  ) {
    return "sales_einvoice";
  }
  if (
    key === "pos_cash_register" ||
    key === "m" ||
    key === "pos" ||
    key === "may_tinh_tien" ||
    key === "cash_register"
  ) {
    return "pos_cash_register";
  }
  return undefined;
}

function buildCanonicalErpNormalization({
  erp,
  forceInvoiceRecord = false,
  rawTaxCode,
  rawInvDate,
  dateParseOptions = undefined,
  rawInvNo,
  rawInvSeries,
  rawExplicitVndAmount,
  rawForeignAmount,
  currencyRes,
  missingCurrency = false,
  rawExchangeRate,
  requireExplicitVndAmount = false,
  rawSameDayTotalVnd,
  rawInvoiceType,
  includeIndustries,
  includeFuzzyMatches,
  forceRefresh,
  erpRef = {},
}) {
  const errors = [];
  const taxResult = normalizeTaxCode(rawTaxCode);
  if (!taxResult.valid) {
    errors.push(taxResult.reason);
  }

  const hasInvoiceDate = isPresent(rawInvDate);
  const hasOtherInvoiceField =
    isPresent(rawInvNo) ||
    isPresent(rawInvSeries) ||
    isPresent(rawExplicitVndAmount) ||
    isPresent(rawForeignAmount) ||
    isPresent(rawSameDayTotalVnd) ||
    isPresent(rawInvoiceType);
  const isInvoiceRecord = Boolean(
    forceInvoiceRecord ||
      hasInvoiceDate ||
      hasOtherInvoiceField ||
      missingCurrency ||
      requireExplicitVndAmount,
  );

  const invoiceDate = hasInvoiceDate ? normalizeIsoDate(String(rawInvDate), dateParseOptions) : null;
  if (hasInvoiceDate && !invoiceDate) {
    errors.push("INVALID_INVOICE_DATE");
  } else if (isInvoiceRecord && !hasInvoiceDate) {
    errors.push("MISSING_INVOICE_DATE");
  }

  if (isInvoiceRecord && missingCurrency) {
    errors.push("MISSING_CURRENCY");
  } else if (isInvoiceRecord && !currencyRes.valid) {
    errors.push("INVALID_CURRENCY");
  }
  const currency = !missingCurrency && currencyRes.valid ? currencyRes.value : null;

  let resolvedAmountVnd;
  if (isPresent(rawExplicitVndAmount)) {
    const vndRes = parseOptionalFiniteNumber(rawExplicitVndAmount, {
      name: "invoice_amount_vnd",
      min: 0,
      max: HS_MAX_CIF_VALUE,
    });
    if (!vndRes.valid) {
      errors.push("INVALID_INVOICE_AMOUNT");
    } else {
      resolvedAmountVnd = vndRes.value;
    }
  } else if (isPresent(rawForeignAmount)) {
    const amtRes = parseOptionalFiniteNumber(rawForeignAmount, {
      name: "invoice_amount",
      min: 0,
      max: HS_MAX_CIF_VALUE,
    });
    if (!amtRes.valid) {
      errors.push("INVALID_INVOICE_AMOUNT");
    } else if (currency === "VND") {
      resolvedAmountVnd = amtRes.value;
    } else if (currency !== null) {
      const fxRes = parseOptionalFiniteNumber(rawExchangeRate, {
        name: "exchange_rate_vnd",
        min: 0,
        max: HS_MAX_EXCHANGE_RATE_VND,
        exclusiveMin: true,
      });
      if (!fxRes.valid || fxRes.value === undefined) {
        errors.push("MISSING_OR_INVALID_EXCHANGE_RATE");
      } else {
        const converted = Math.round(amtRes.value * fxRes.value);
        if (!Number.isFinite(converted) || converted < 0 || converted > HS_MAX_CIF_VALUE) {
          errors.push("INVALID_INVOICE_AMOUNT");
        } else {
          resolvedAmountVnd = converted;
        }
      }
    }
  } else if (requireExplicitVndAmount && isInvoiceRecord) {
    errors.push("MISSING_VND_AMOUNT");
  }

  const sameDayResult = parseOptionalFiniteNumber(rawSameDayTotalVnd, {
    name: "same_day_total_vnd",
    min: 0,
    max: HS_MAX_CIF_VALUE,
  });
  if (!sameDayResult.valid) {
    errors.push("INVALID_SAME_DAY_TOTAL");
  }

  const invoiceType = normalizeInvoiceType(rawInvoiceType);
  if (isPresent(rawInvoiceType) && !invoiceType) {
    errors.push("INVALID_INVOICE_TYPE");
  }

  const metadata = {
    erp,
    currency,
    invoice_no: isPresent(rawInvNo) ? String(rawInvNo).trim() : null,
    invoice_series: isPresent(rawInvSeries) ? String(rawInvSeries).trim() : null,
    ...erpRef,
  };

  if (errors.length > 0) {
    return {
      erp,
      kind: isInvoiceRecord ? "invoice" : "vendor",
      valid: false,
      errors,
      metadata,
      invoiceCheckRequest: null,
      businessRiskRequest: null,
    };
  }

  if (isInvoiceRecord) {
    // Exact CheckInvoiceVendorRiskRequest (additionalProperties: false)
    const invoiceCheckRequest = {
      tax_code: taxResult.tax_code,
      invoice_date: invoiceDate,
    };
    if (resolvedAmountVnd !== undefined) {
      invoiceCheckRequest.invoice_amount_vnd = resolvedAmountVnd;
    }
    if (sameDayResult.value !== undefined) {
      invoiceCheckRequest.same_day_total_vnd = sameDayResult.value;
    }
    if (invoiceType !== undefined) {
      invoiceCheckRequest.invoice_type = invoiceType;
    }
    return {
      erp,
      kind: "invoice",
      valid: true,
      errors: [],
      metadata,
      invoiceCheckRequest,
      businessRiskRequest: null,
    };
  }

  // Exact CheckBusinessRiskRequest (additionalProperties: false)
  const businessRiskRequest = {
    tax_code: taxResult.tax_code,
  };
  if (typeof includeIndustries === "boolean") {
    businessRiskRequest.include_industries = includeIndustries;
  }
  if (typeof includeFuzzyMatches === "boolean") {
    businessRiskRequest.include_fuzzy_matches = includeFuzzyMatches;
  }
  if (typeof forceRefresh === "boolean") {
    businessRiskRequest.force_refresh = forceRefresh;
  }

  return {
    erp,
    kind: "vendor",
    valid: true,
    errors: [],
    metadata,
    invoiceCheckRequest: null,
    businessRiskRequest,
  };
}

function isSapPurchaseInvoiceObjectType(raw) {
  if (!isPresent(raw)) return false;
  const normalized = String(raw).trim().toLowerCase();
  return normalized === "purchaseinvoices" || normalized === "opch" || normalized === "18";
}

function isNetSuiteVendorBillRecordType(raw) {
  if (!isPresent(raw)) return false;
  const normalized = String(raw).trim().toLowerCase();
  return normalized === "vendorbill" || normalized === "vendor_bill";
}

/**
 * Normalize a SAP Business One (Service Layer OData JSON) `BusinessPartners`
 * or `PurchaseInvoices` (AP Invoice) event into an exact canonical
 * `CheckInvoiceVendorRiskRequest` or `CheckBusinessRiskRequest`.
 *
 * SAP Service Layer currency semantics:
 * - `DocTotal` is in the company's **Local Currency**; `DocTotalFc` is in the **Document
 *   Foreign Currency**; `DocRate` converts document currency to **Local Currency**;
 *   `DocTotalSys` is in **System Currency** (NEVER treated as VND).
 * - For non-VND documents, `DocTotal` and `DocTotalFc * DocRate` are treated as VND **ONLY**
 *   when `LocalCurrency` (or `options.localCurrency`) is **explicitly `"VND"`**. When local
 *   currency is omitted or non-VND, require explicit `U_DOS_TotalAmountVND` /
 *   `invoice_amount_vnd` (or `DocTotalFc` + explicit `exchange_rate_vnd`), failing closed otherwise.
 */
export function normalizeSapBusinessOnePayload(payload, options = {}) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      erp: "sap_b1",
      kind: "vendor",
      valid: false,
      errors: ["INVALID_PAYLOAD"],
      metadata: { erp: "sap_b1", invoice_no: null, invoice_series: null },
      invoiceCheckRequest: null,
      businessRiskRequest: null,
    };
  }

  const rawLocalCurrency = firstPresent(payload.LocalCurrency, options?.localCurrency);
  const localCurrencyExplicit = rawLocalCurrency !== undefined;
  const localCurrencyRes = localCurrencyExplicit
    ? parseCurrencyCode(rawLocalCurrency, null)
    : { valid: true, value: null };
  const rawDocCurrency = firstPresent(payload.DocCurrency, payload.Currency);
  const docCurrencyRes = parseCurrencyCode(
    rawDocCurrency,
    localCurrencyRes.valid && localCurrencyRes.value ? localCurrencyRes.value : "VND",
  );
  const currencyRes = !localCurrencyRes.valid ? localCurrencyRes : docCurrencyRes;

  const explicitOverrideVnd = firstPresent(
    payload.invoice_amount_vnd,
    payload.U_DOS_TotalAmountVND,
  );
  const localIsExplicitVnd = localCurrencyRes.valid && localCurrencyRes.value === "VND";
  const docIsVnd = docCurrencyRes.valid && docCurrencyRes.value === "VND";
  const hasNonZeroDocTotal = isPresent(payload.DocTotal) && !isZeroAmount(payload.DocTotal);
  const effectiveDocTotalFc =
    isPresent(payload.DocTotalFc) && !(hasNonZeroDocTotal && isZeroAmount(payload.DocTotalFc))
      ? payload.DocTotalFc
      : undefined;
  const hasAnyDocTotalField =
    isPresent(payload.DocTotal) ||
    isPresent(effectiveDocTotalFc) ||
    isPresent(payload.DocTotalSys);
  const missingCurrency =
    !isPresent(explicitOverrideVnd) &&
    hasAnyDocTotalField &&
    rawDocCurrency === undefined &&
    !localCurrencyExplicit;

  let rawExplicitVndAmount = explicitOverrideVnd;
  let rawForeignAmount;
  let rawExchangeRate;
  let requireExplicitVndAmount = false;

  if (!isPresent(rawExplicitVndAmount) && hasAnyDocTotalField && !missingCurrency) {
    if (localIsExplicitVnd) {
      if (isPresent(effectiveDocTotalFc) && rawDocCurrency !== undefined && !docIsVnd) {
        // Explicit VND-local company, foreign-currency document: DocTotalFc * DocRate = VND
        rawForeignAmount = effectiveDocTotalFc;
        rawExchangeRate = firstPresent(payload.exchange_rate_vnd, payload.DocRate);
      } else if (isPresent(payload.DocTotal) && (docIsVnd || !isPresent(effectiveDocTotalFc))) {
        // Explicit VND-local company: DocTotal is in VND local currency
        rawExplicitVndAmount = payload.DocTotal;
      } else {
        // Ambiguous DocTotalFc without DocCurrency or only DocTotalSys -> fail closed
        requireExplicitVndAmount = true;
      }
    } else if (
      !localCurrencyExplicit &&
      docIsVnd &&
      isPresent(payload.DocTotal) &&
      !isPresent(effectiveDocTotalFc)
    ) {
      // Pure VND invoice with LocalCurrency omitted (DocTotalFc absent or 0) -> DocTotal is VND
      rawExplicitVndAmount = payload.DocTotal;
    } else if (
      localCurrencyExplicit &&
      !localIsExplicitVnd &&
      docIsVnd &&
      isPresent(effectiveDocTotalFc)
    ) {
      // Non-VND local currency company (e.g. USD base) receiving a VND document:
      // DocTotalFc IS the document currency (VND) amount.
      rawExplicitVndAmount = effectiveDocTotalFc;
    } else if (
      isPresent(effectiveDocTotalFc) &&
      rawDocCurrency !== undefined &&
      !docIsVnd &&
      isPresent(payload.exchange_rate_vnd)
    ) {
      // Non-VND or omitted LocalCurrency with explicit exchange_rate_vnd (never DocRate)
      rawForeignAmount = effectiveDocTotalFc;
      rawExchangeRate = payload.exchange_rate_vnd;
    } else {
      // Non-VND or omitted LocalCurrency on non-VND / ambiguous DocTotal* -> fail closed
      requireExplicitVndAmount = true;
    }
  }

  return buildCanonicalErpNormalization({
    erp: "sap_b1",
    forceInvoiceRecord: isSapPurchaseInvoiceObjectType(payload.ObjectType),
    rawTaxCode: firstPresent(
      payload.U_DOS_SellerTaxCode,
      payload.FederalTaxID,
      payload.LicTradNum,
      payload.tax_code,
    ),
    rawInvDate: firstPresent(payload.TaxDate, payload.DocDate, payload.invoice_date),
    rawInvNo: firstPresent(payload.U_DOS_InvoiceNo, payload.NumAtCard, payload.DocNum),
    rawInvSeries: firstPresent(payload.U_DOS_InvoiceSeries, payload.SeriesString),
    rawExplicitVndAmount,
    rawForeignAmount,
    currencyRes,
    missingCurrency,
    rawExchangeRate,
    requireExplicitVndAmount,
    rawSameDayTotalVnd: firstPresent(payload.U_DOS_SameDayTotalVND, payload.same_day_total_vnd),
    rawInvoiceType: firstPresent(payload.U_DOS_InvoiceType, payload.invoice_type),
    includeIndustries: payload.include_industries,
    includeFuzzyMatches: payload.include_fuzzy_matches,
    forceRefresh: payload.force_refresh,
    erpRef: {
      object_type: payload.ObjectType ?? null,
      doc_entry: payload.DocEntry ?? null,
      doc_num: payload.DocNum ?? null,
      card_code: payload.CardCode ?? null,
      card_name: payload.CardName ?? null,
      local_currency: localCurrencyRes.valid ? localCurrencyRes.value : null,
    },
  });
}

/**
 * Normalize an Oracle NetSuite (SuiteTalk REST / SuiteScript RESTlet) `vendor`
 * or `vendorBill` event into an exact canonical `CheckInvoiceVendorRiskRequest`
 * or `CheckBusinessRiskRequest`.
 *
 * NetSuite currency semantics:
 * - `exchangeRate` converts transaction `currency` to the subsidiary's **base currency**
 *   (`baseCurrency` / `subsidiaryCurrency` / `options.baseCurrency`).
 * - For non-VND bills, `exchangeRate` is used as a VND rate **ONLY** when base currency is
 *   **explicitly `"VND"`**. When base currency is omitted or non-VND, require
 *   `custbody_vn_total_vnd`, `invoice_amount_vnd`, `totalVnd`, or explicit `exchange_rate_vnd`,
 *   failing closed otherwise.
 */
export function normalizeNetSuitePayload(payload, options = {}) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      erp: "netsuite",
      kind: "vendor",
      valid: false,
      errors: ["INVALID_PAYLOAD"],
      metadata: { erp: "netsuite", invoice_no: null, invoice_series: null },
      invoiceCheckRequest: null,
      businessRiskRequest: null,
    };
  }

  const rawBaseCurrency = firstPresent(
    payload.baseCurrency,
    payload.subsidiaryCurrency,
    options?.baseCurrency,
  );
  const baseCurrencyRes =
    rawBaseCurrency !== undefined
      ? parseCurrencyCode(rawBaseCurrency, null)
      : { valid: true, value: null };
  const rawDocCurrency = firstPresent(payload.currency);
  const docCurrencyRes = parseCurrencyCode(
    rawDocCurrency,
    baseCurrencyRes.valid && baseCurrencyRes.value ? baseCurrencyRes.value : "VND",
  );
  const currencyRes = !baseCurrencyRes.valid ? baseCurrencyRes : docCurrencyRes;

  const baseIsExplicitVnd = baseCurrencyRes.valid && baseCurrencyRes.value === "VND";
  const isVnd = docCurrencyRes.valid && docCurrencyRes.value === "VND";
  const explicitOverrideVnd = firstPresent(
    payload.invoice_amount_vnd,
    payload.totalVnd,
    payload.custbody_vn_total_vnd,
  );
  const missingCurrency =
    !isPresent(explicitOverrideVnd) &&
    isPresent(payload.total) &&
    rawDocCurrency === undefined &&
    rawBaseCurrency === undefined;
  const explicitVnd = firstPresent(
    explicitOverrideVnd,
    !missingCurrency && isVnd ? payload.total : undefined,
  );
  const resolvedFxRate = baseIsExplicitVnd
    ? firstPresent(payload.exchange_rate_vnd, payload.exchangeRate)
    : firstPresent(payload.exchange_rate_vnd);

  const explicitDateFormat =
    typeof options?.dateFormat === "string"
      ? options.dateFormat.trim().toUpperCase()
      : typeof payload.dateFormat === "string"
        ? payload.dateFormat.trim().toUpperCase()
        : null;
  const dateParseOptions =
    explicitDateFormat === "DMY" || explicitDateFormat === "MDY"
      ? { allowSlashDates: true, slashDateOrder: explicitDateFormat }
      : { allowSlashDates: false };

  return buildCanonicalErpNormalization({
    erp: "netsuite",
    forceInvoiceRecord: isNetSuiteVendorBillRecordType(payload.recordType),
    rawTaxCode: firstPresent(
      payload.custbody_vn_seller_mst,
      payload.taxRegNum,
      payload.vatRegNumber,
      payload.tax_code,
    ),
    rawInvDate: firstPresent(payload.tranDate, payload.invoice_date),
    dateParseOptions,
    rawInvNo: firstPresent(payload.custbody_vn_invoice_no, payload.tranId),
    rawInvSeries: firstPresent(payload.custbody_vn_invoice_series),
    rawExplicitVndAmount: explicitVnd,
    rawForeignAmount: !missingCurrency && !isVnd ? payload.total : undefined,
    currencyRes,
    missingCurrency,
    rawExchangeRate: resolvedFxRate,
    rawSameDayTotalVnd: firstPresent(
      payload.custbody_vn_same_day_total_vnd,
      payload.same_day_total_vnd,
    ),
    rawInvoiceType: firstPresent(payload.custbody_vn_invoice_type, payload.invoice_type),
    includeIndustries: payload.include_industries,
    includeFuzzyMatches: payload.include_fuzzy_matches,
    forceRefresh: payload.force_refresh,
    erpRef: {
      record_type: payload.recordType ?? null,
      tran_id: payload.tranId ?? null,
      entity_id: payload.entityId ?? null,
      company_name: payload.companyName ?? null,
      subsidiary: payload.subsidiary ?? null,
      base_currency: baseCurrencyRes.valid ? baseCurrencyRes.value : null,
    },
  });
}

/**
 * Validate and normalize `POST /v1/law/hs-codes/calculate` payloads supporting:
 * - Canonical OpenAPI fields (`hs_code`, `cif_value`, `currency`, `exchange_rate_vnd`, `regime`, `vat_rate_pct`, `sct_rate_pct`, `as_of`)
 * - SAP Business One aliases (`U_DOS_HSCode`, `HSCode`, `CIFValue`, `DocCurrency`, `DocRate`, `U_DOS_FTARegime`, `DocDate`)
 * - Oracle NetSuite aliases (`custcol_hs_code`, `custcol_cif_value`, `currency`, `exchangeRate`, `custbody_fta_regime`, `tranDate`)
 */
export function normalizeHsCalculateRequest(payload = {}, options = {}) {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      valid: false,
      code: "INVALID_HS_CALCULATE_PAYLOAD",
      message: "HS tariff calculation payload must be a JSON object.",
      body: null,
    };
  }

  const rawHsCode = firstPresent(
    payload.hs_code,
    payload.U_DOS_HSCode,
    payload.HSCode,
    payload.custcol_hs_code,
  );
  const hsCode = normalizeHsCodeInput(rawHsCode);
  if (!hsCode) {
    return {
      valid: false,
      code: "INVALID_HS_CODE",
      message: "hs_code must be a valid 2, 4, 6, or 8-digit Vietnam HS code.",
      body: null,
    };
  }

  const rawCif = firstPresent(payload.cif_value, payload.CIFValue, payload.custcol_cif_value);
  if (!isPresent(rawCif)) {
    return {
      valid: false,
      code: "INVALID_CIF_VALUE",
      message: "cif_value is required and must be a finite positive number <= 1e15.",
      body: null,
    };
  }
  const cifRes = parseOptionalFiniteNumber(rawCif, {
    name: "cif_value",
    min: 0,
    max: HS_MAX_CIF_VALUE,
    exclusiveMin: true,
  });
  if (!cifRes.valid || cifRes.value === undefined) {
    return {
      valid: false,
      code: "INVALID_CIF_VALUE",
      message: cifRes.message ?? "cif_value must be a finite positive number <= 1e15.",
      body: null,
    };
  }

  const rawBaseCurrency = firstPresent(
    payload.LocalCurrency,
    payload.baseCurrency,
    payload.subsidiaryCurrency,
    options?.baseCurrency,
    options?.localCurrency,
  );
  const baseCurrencyRes =
    rawBaseCurrency !== undefined
      ? parseCurrencyCode(rawBaseCurrency, null)
      : { valid: true, value: null };
  if (!baseCurrencyRes.valid) {
    return {
      valid: false,
      code: "INVALID_CURRENCY",
      message: "Invalid base/local currency code.",
      body: null,
    };
  }
  const baseIsExplicitVnd = baseCurrencyRes.value === "VND";

  const isErpNativeCif = !isPresent(payload.cif_value);
  const rawCurrency = firstPresent(payload.currency, payload.DocCurrency);
  if (isErpNativeCif && rawCurrency === undefined && rawBaseCurrency === undefined) {
    return {
      valid: false,
      code: "MISSING_CURRENCY",
      message: "currency or base/local currency is required for ERP-native CIF values.",
      body: null,
    };
  }
  const effectiveRawCurrency =
    rawCurrency !== undefined
      ? rawCurrency
      : baseCurrencyRes.value !== null && baseCurrencyRes.value !== "VND"
        ? baseCurrencyRes.value
        : undefined;
  let currency;
  if (effectiveRawCurrency !== undefined) {
    const parsedCurrency = parseCurrencyCode(effectiveRawCurrency, null);
    if (!parsedCurrency.valid || !HS_TARIFF_CURRENCY_SET.has(parsedCurrency.value)) {
      return {
        valid: false,
        code: "INVALID_CURRENCY",
        message: `Invalid currency. Expected one of ${HS_TARIFF_CURRENCIES.join(", ")}.`,
        body: null,
      };
    }
    currency = parsedCurrency.value;
  }

  // DocRate / exchangeRate convert to the company's local/base currency — only use as VND FX
  // when LocalCurrency / baseCurrency / subsidiaryCurrency is explicitly VND; otherwise require
  // an explicit exchange_rate_vnd (fail closed).
  const rawFx = baseIsExplicitVnd
    ? firstPresent(payload.exchange_rate_vnd, payload.DocRate, payload.exchangeRate)
    : firstPresent(payload.exchange_rate_vnd);
  const fxRes = parseOptionalFiniteNumber(rawFx, {
    name: "exchange_rate_vnd",
    min: 0,
    max: HS_MAX_EXCHANGE_RATE_VND,
    exclusiveMin: true,
  });
  if (!fxRes.valid) {
    return { valid: false, code: "INVALID_EXCHANGE_RATE", message: fxRes.message, body: null };
  }
  if (currency === "USD" && fxRes.value === undefined) {
    return {
      valid: false,
      code: "MISSING_EXCHANGE_RATE",
      message: "exchange_rate_vnd is required when currency is 'USD'.",
      body: null,
    };
  }

  const rawRegime = firstPresent(
    payload.regime,
    payload.U_DOS_FTARegime,
    payload.custbody_fta_regime,
  );
  let regime;
  if (rawRegime !== undefined) {
    if (typeof rawRegime !== "string") {
      return {
        valid: false,
        code: "INVALID_HS_REGIME",
        message: `regime must be one of ${HS_TARIFF_REGIMES.join(", ")}.`,
        body: null,
      };
    }
    const normalizedRegime = rawRegime.trim().toUpperCase();
    if (!HS_TARIFF_REGIME_SET.has(normalizedRegime)) {
      return {
        valid: false,
        code: "INVALID_HS_REGIME",
        message: `Invalid regime "${rawRegime}". Expected one of ${HS_TARIFF_REGIMES.join(", ")}.`,
        body: null,
      };
    }
    regime = normalizedRegime;
  }

  const rawVat = firstPresent(
    payload.vat_rate_pct,
    payload.U_DOS_VatRatePct,
    payload.custcol_vat_rate_pct,
  );
  const vatRes = parseOptionalFiniteNumber(rawVat, { name: "vat_rate_pct", min: 0, max: 100 });
  if (!vatRes.valid) {
    return { valid: false, code: "INVALID_VAT_RATE", message: vatRes.message, body: null };
  }

  const rawSct = firstPresent(
    payload.sct_rate_pct,
    payload.U_DOS_SctRatePct,
    payload.custcol_sct_rate_pct,
  );
  const sctRes = parseOptionalFiniteNumber(rawSct, { name: "sct_rate_pct", min: 0, max: 500 });
  if (!sctRes.valid) {
    return { valid: false, code: "INVALID_SCT_RATE", message: sctRes.message, body: null };
  }

  const isNetSuiteTranDate =
    !isPresent(payload.as_of) && !isPresent(payload.DocDate) && isPresent(payload.tranDate);
  const rawAsOf = firstPresent(payload.as_of, payload.DocDate, payload.tranDate);
  let asOf;
  if (rawAsOf !== undefined) {
    const explicitDateFormat =
      typeof options?.dateFormat === "string"
        ? options.dateFormat.trim().toUpperCase()
        : typeof payload.dateFormat === "string"
          ? payload.dateFormat.trim().toUpperCase()
          : null;
    const asOfDateOpts = isNetSuiteTranDate
      ? explicitDateFormat === "DMY" || explicitDateFormat === "MDY"
        ? { allowSlashDates: true, slashDateOrder: explicitDateFormat }
        : { allowSlashDates: false }
      : undefined;
    const isoDate = normalizeIsoDate(String(rawAsOf), asOfDateOpts);
    if (!isoDate) {
      return {
        valid: false,
        code: "INVALID_AS_OF_DATE",
        message: isNetSuiteTranDate
          ? "tranDate must be an ISO date (YYYY-MM-DD) unless explicit dateFormat ('DMY' or 'MDY') is provided."
          : "as_of must be a valid calendar date (YYYY-MM-DD or DD/MM/YYYY).",
        body: null,
      };
    }
    asOf = isoDate;
  }

  const body = {
    hs_code: hsCode,
    cif_value: cifRes.value,
  };
  if (currency !== undefined) body.currency = currency;
  if (fxRes.value !== undefined) body.exchange_rate_vnd = fxRes.value;
  if (regime !== undefined) body.regime = regime;
  if (vatRes.value !== undefined) body.vat_rate_pct = vatRes.value;
  if (sctRes.value !== undefined) body.sct_rate_pct = sctRes.value;
  if (asOf !== undefined) body.as_of = asOf;

  return { valid: true, code: "OK", message: null, body };
}

// ---------------------------------------------------------------------------
// Strict fail-closed accounting gate & ERP write-back mapper
// ---------------------------------------------------------------------------

export function buildErpWritebackHints(gate, kind = "invoice") {
  const reasons = Array.isArray(gate.reasons) ? gate.reasons : [];
  const summary =
    reasons.length > 0
      ? `[DOS Legal] ${gate.decision} (${gate.risk_level}): ${reasons.join(", ")}`
      : `[DOS Legal] ${gate.decision} (${gate.risk_level})`;

  const netsuitePrefix = kind === "vendor" ? "custentity_dos" : "custbody_dos";

  return {
    sap_b1_udf: {
      U_DOS_ComplianceGate: gate.decision,
      U_DOS_BlockPosting: gate.block_posting ? "Y" : "N",
      U_DOS_RiskLevel: gate.risk_level,
      U_DOS_AuditNotes: summary,
    },
    netsuite_fields: {
      [`${netsuitePrefix}_compliance_gate`]: gate.decision,
      [`${netsuitePrefix}_payment_hold`]: gate.block_posting,
      [`${netsuitePrefix}_risk_level`]: gate.risk_level,
      [`${netsuitePrefix}_audit_memo`]: summary,
    },
  };
}

function finalizeGate(gate, kind = "invoice") {
  return {
    ...gate,
    erp_writeback: buildErpWritebackHints(gate, kind),
  };
}

/**
 * Evaluate a DOS Legal Core risk response (or upstream/validation failure)
 * into a strict fail-closed SAP Business One / Oracle NetSuite accounting gate.
 */
export function evaluateAccountingGate({
  kind,
  normalization,
  upstreamError = null,
  response = null,
}) {
  const baseMeta = normalization?.metadata ?? {
    erp: "unknown",
    invoice_no: null,
    invoice_series: null,
  };

  if (normalization && !normalization.valid) {
    return finalizeGate({
      decision: "HOLD",
      block_posting: true,
      risk_level: "CRITICAL",
      reasons: normalization.errors.slice(),
      temporal_verdict: null,
      point_in_time_preserved: false,
      earliest_subsequent_adverse_notice_date: null,
      cashless_proof_required: null,
      cashless_threshold_vnd: null,
      explanatory_dossier_checklist: [],
      metadata: baseMeta,
    }, kind);
  }

  if (upstreamError || !response || typeof response !== "object") {
    return finalizeGate({
      decision: "HOLD",
      block_posting: true,
      risk_level: "HIGH",
      reasons: [upstreamError?.code ?? "UPSTREAM_UNAVAILABLE"],
      upstream_status: upstreamError?.status ?? null,
      upstream_message: upstreamError
        ? redactSecrets(upstreamError.message ?? "Upstream error")
        : "Missing upstream response",
      temporal_verdict: null,
      point_in_time_preserved: false,
      earliest_subsequent_adverse_notice_date: null,
      cashless_proof_required: null,
      cashless_threshold_vnd: null,
      explanatory_dossier_checklist: [],
      metadata: baseMeta,
    }, kind);
  }

  if (kind === "invoice") {
    const verdict = response.temporal_verdict;
    const regime = response.applicable_regime;
    const triggeringNotices = Array.isArray(response.triggering_notices)
      ? response.triggering_notices
      : [];
    const summaryStatus = response.business_risk_summary?.overall_status;
    const confirmedSignals = Array.isArray(response.business_risk_summary?.confirmed_signals)
      ? response.business_risk_summary.confirmed_signals
      : [];
    const degraded = response.business_risk_summary?.entity_profile?.degraded !== false;
    const checklist = Array.isArray(response.explanatory_dossier_checklist)
      ? response.explanatory_dossier_checklist
      : [];

    const reasons = [];
    let riskLevel = "LOW";

    if (!regime || regime.gate4_approved !== true) {
      reasons.push("GATE4_NOT_APPROVED");
      riskLevel = "HIGH";
    }
    if (triggeringNotices.length > 0) {
      reasons.push("TRIGGERING_ADVERSE_NOTICES");
      riskLevel = "CRITICAL";
    }
    if (degraded) {
      reasons.push("TAXPAYER_PROVIDER_DEGRADED");
      riskLevel = riskLevel === "CRITICAL" ? "CRITICAL" : "HIGH";
    }

    if (verdict === "issued_during_adverse_notice_window") {
      reasons.push("ISSUED_DURING_ADVERSE_NOTICE_WINDOW");
      riskLevel = "CRITICAL";
    } else if (verdict === "issued_before_notice") {
      if (reasons.length === 0) {
        return finalizeGate({
          decision: "ALLOW_WITH_DOSSIER",
          block_posting: false,
          risk_level: "MEDIUM",
          reasons: ["ISSUED_BEFORE_SUBSEQUENT_ADVERSE_NOTICE"],
          temporal_verdict: "issued_before_notice",
          point_in_time_preserved: true,
          earliest_subsequent_adverse_notice_date:
            response.earliest_subsequent_adverse_notice_date ?? null,
          cashless_proof_required: regime.cashless_proof_required ?? null,
          cashless_threshold_vnd: regime.cashless_threshold_vnd ?? null,
          explanatory_dossier_checklist: checklist,
          statutory_citations: Array.isArray(response.statutory_citations)
            ? response.statutory_citations
            : [],
          metadata: baseMeta,
        });
      }
    } else if (verdict === "no_notice_recorded_verify_directly") {
      if (summaryStatus !== "no_adverse_record") {
        reasons.push(`NON_CLEAN_BUSINESS_STATUS:${summaryStatus ?? "unknown"}`);
        riskLevel = riskLevel === "CRITICAL" ? "CRITICAL" : "HIGH";
      }
      if (hasActiveAdverseConfirmedSignal(confirmedSignals)) {
        reasons.push("ACTIVE_CONFIRMED_RISK_SIGNALS");
        riskLevel = "CRITICAL";
      }
    } else {
      reasons.push(`ADVERSE_TEMPORAL_VERDICT:${verdict ?? "unknown"}`);
      riskLevel = riskLevel === "CRITICAL" ? "CRITICAL" : "HIGH";
    }

    if (reasons.length > 0) {
      return finalizeGate({
        decision: "HOLD",
        block_posting: true,
        risk_level: riskLevel,
        reasons,
        temporal_verdict: verdict ?? null,
        point_in_time_preserved: verdict === "issued_before_notice",
        earliest_subsequent_adverse_notice_date:
          response.earliest_subsequent_adverse_notice_date ?? null,
        cashless_proof_required: regime?.cashless_proof_required ?? null,
        cashless_threshold_vnd: regime?.cashless_threshold_vnd ?? null,
        explanatory_dossier_checklist: checklist,
        statutory_citations: Array.isArray(response.statutory_citations)
          ? response.statutory_citations
          : [],
        metadata: baseMeta,
      });
    }

    return finalizeGate({
      decision: "ALLOW",
      block_posting: false,
      risk_level: "LOW",
      reasons: [],
      temporal_verdict: verdict,
      point_in_time_preserved: false,
      earliest_subsequent_adverse_notice_date:
        response.earliest_subsequent_adverse_notice_date ?? null,
      cashless_proof_required: regime.cashless_proof_required ?? null,
      cashless_threshold_vnd: regime.cashless_threshold_vnd ?? null,
      explanatory_dossier_checklist: checklist,
      statutory_citations: Array.isArray(response.statutory_citations)
        ? response.statutory_citations
        : [],
      metadata: baseMeta,
    });
  }

  // Vendor-only CheckBusinessRiskResponse
  const overallStatus = response.overall_status;
  const confirmedSignals = Array.isArray(response.confirmed_signals)
    ? response.confirmed_signals
    : [];
  const degraded = response.entity_profile?.degraded !== false;
  const reasons = [];
  let riskLevel = "LOW";

  if (overallStatus !== "no_adverse_record") {
    reasons.push(`ADVERSE_BUSINESS_STATUS:${overallStatus ?? "unknown"}`);
    riskLevel =
      overallStatus === "adverse_bulletin_recorded" || overallStatus === "tax_status_abnormal"
        ? "CRITICAL"
        : ADVERSE_OVERALL_STATUSES.has(overallStatus)
          ? "HIGH"
          : "HIGH";
  }
  if (hasActiveAdverseConfirmedSignal(confirmedSignals)) {
    reasons.push("ACTIVE_CONFIRMED_RISK_SIGNALS");
    riskLevel = "CRITICAL";
  }
  if (degraded) {
    reasons.push("TAXPAYER_PROVIDER_DEGRADED");
    riskLevel = riskLevel === "CRITICAL" ? "CRITICAL" : "HIGH";
  }

  if (reasons.length > 0) {
    return finalizeGate({
      decision: "HOLD",
      block_posting: true,
      risk_level: riskLevel,
      reasons,
      overall_status: overallStatus ?? null,
      temporal_verdict: null,
      point_in_time_preserved: false,
      earliest_subsequent_adverse_notice_date: null,
      cashless_proof_required: null,
      cashless_threshold_vnd: null,
      explanatory_dossier_checklist: [],
      metadata: baseMeta,
    }, "vendor");
  }

  return finalizeGate({
    decision: "ALLOW",
    block_posting: false,
    risk_level: "LOW",
    reasons: [],
    overall_status: overallStatus,
    temporal_verdict: null,
    point_in_time_preserved: false,
    earliest_subsequent_adverse_notice_date: null,
    cashless_proof_required: null,
    cashless_threshold_vnd: null,
    explanatory_dossier_checklist: [],
    metadata: baseMeta,
  }, "vendor");
}
