/**
 * Zero-dependency Vietnam FinTech & Enterprise Payment Batch CSV/JSON parser and
 * formula-injection-safe RFC 4180 CSV serializer (`examples/vn-fintech-aml-payments-compliance`).
 *
 * Supports:
 * - Strict RFC 4180 CSV (UTF-8 BOM, CRLF/LF, quoted fields, embedded commas/newlines, `""` escapes)
 * - Physical 1-based line number tracking for accurate CSV SARIF annotations
 * - English & Vietnamese column aliases for payment/disbursement feeds
 * - JSON arrays or envelope objects (`transactions`, `payments`, `items`, `records`)
 * - Prototype-pollution-safe key handling (`Object.hasOwn`, `Object.create(null)`) & bounded row counts
 * - CSV formula-injection neutralization on export (`neutralizeCsvFormula`)
 *
 * @license Apache-2.0
 */

import {
  MAX_BATCH_TRANSACTIONS,
  neutralizeCsvFormula,
} from "./security.mjs";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const HEADER_ALIASES = Object.freeze({
  tx_id: "tx_id",
  transaction_id: "tx_id",
  payment_id: "tx_id",
  id: "tx_id",
  ref_id: "tx_id",
  ma_giao_dich: "tx_id",

  customer_id: "customer_id",
  sender_id: "customer_id",
  payer_id: "customer_id",
  account_id: "customer_id",
  ma_khach_hang: "customer_id",

  customer_name: "customer_name",
  sender_name: "customer_name",
  payer_name: "customer_name",
  ten_khach_hang: "customer_name",

  customer_type: "customer_type",
  loai_khach_hang: "customer_type",

  counterparty_tax_code: "counterparty_tax_code",
  beneficiary_tax_code: "counterparty_tax_code",
  vendor_tax_code: "counterparty_tax_code",
  tax_code: "counterparty_tax_code",
  mst: "counterparty_tax_code",
  ma_so_thue: "counterparty_tax_code",

  counterparty_name: "counterparty_name",
  beneficiary_name: "counterparty_name",
  payee_name: "counterparty_name",
  ten_thu_huong: "counterparty_name",

  tx_date: "tx_date",
  transaction_date: "tx_date",
  payment_date: "tx_date",
  value_date: "tx_date",
  date: "tx_date",
  ngay_giao_dich: "tx_date",

  amount_vnd: "amount_vnd",
  amount: "amount_vnd",
  value_vnd: "amount_vnd",
  so_tien: "amount_vnd",
  so_tien_vnd: "amount_vnd",

  currency: "currency",
  currency_code: "currency",
  ccy: "currency",
  loai_tien: "currency",
  don_vi_tien_te: "currency",

  payment_channel: "payment_channel",
  channel: "payment_channel",
  payment_method: "payment_channel",
  method: "payment_channel",
  kenh_thanh_toan: "payment_channel",
  phuong_thuc: "payment_channel",

  auth_method: "auth_method",
  authentication_method: "auth_method",
  xac_thuc: "auth_method",
  phuong_thuc_xac_thuc: "auth_method",

  biometric_verified: "biometric_verified",
  biometric_auth: "biometric_verified",
  xac_thuc_sinh_trac_hoc: "biometric_verified",

  ekyc_status: "ekyc_status",
  kyc_status: "ekyc_status",
  trang_thai_ekyc: "ekyc_status",

  str_filed: "str_filed",
  lvr_filed: "str_filed",
  aml_reported: "str_filed",
  bao_cao_giao_dich_lon: "str_filed",

  is_vat_deductible_expense: "is_vat_deductible_expense",
  vat_deductible: "is_vat_deductible_expense",
  has_vat_invoice: "is_vat_deductible_expense",
  vat_invoice: "is_vat_deductible_expense",
  hoa_don_gtgt: "is_vat_deductible_expense",

  cited_doc_number: "cited_doc_number",
  citation: "cited_doc_number",
  van_ban_dan_chieu: "cited_doc_number",

  notes: "notes",
  description: "notes",
  memo: "notes",
  noi_dung: "notes",
});

const CASH_CHANNEL_ALIASES = new Set([
  "cash",
  "tien_mat",
  "counter_cash",
  "cash_counter",
  "cash_payment",
  "petty_cash",
  "tien_mat_tai_quay",
  "thanh_toan_tien_mat",
  "chi_tien_mat",
]);

const ELECTRONIC_CHANNEL_ALIASES = Object.freeze({
  bank_transfer: "bank_transfer",
  chuyen_khoan: "bank_transfer",
  wire_transfer: "bank_transfer",
  e_wallet: "e_wallet",
  vi_dien_tu: "e_wallet",
  qr_napas: "qr_napas",
  vietqr: "qr_napas",
  napas: "qr_napas",
  international_wire: "international_wire",
  swift: "international_wire",
  card: "card",
  card_online: "card_online",
  online_transfer: "online_transfer",
  payment_gateway: "payment_gateway",
  direct_debit: "direct_debit",
  clearing: "clearing",
});

export const KNOWN_ELECTRONIC_CHANNELS = Object.freeze(
  new Set(Object.values(ELECTRONIC_CHANNEL_ALIASES))
);
export const KNOWN_PAYMENT_CHANNELS = Object.freeze(
  new Set(["cash", ...KNOWN_ELECTRONIC_CHANNELS])
);

const BIOMETRIC_AUTH_INFER_METHODS = new Set([
  "biometric",
  "biometric_chip_cccd",
  "biometric_vneid",
  "biometric_face",
  "biometric_fido",
  "chip_cccd",
  "vneid_l2",
]);

export function normalizeAsciiSlug(raw) {
  return String(raw ?? "")
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

export function normalizePaymentChannel(raw) {
  const slug = normalizeAsciiSlug(raw);
  if (!slug) return "unknown";
  if (CASH_CHANNEL_ALIASES.has(slug)) return "cash";
  if (Object.hasOwn(ELECTRONIC_CHANNEL_ALIASES, slug)) {
    return ELECTRONIC_CHANNEL_ALIASES[slug];
  }
  return slug;
}

const INDIVIDUAL_CUSTOMER_TYPE_ALIASES = new Set([
  "individual",
  "personal",
  "retail",
  "ca_nhan",
  "khach_hang_ca_nhan",
]);

const ORGANIZATION_CUSTOMER_TYPE_ALIASES = new Set([
  "organization",
  "organisation",
  "corporate",
  "company",
  "business",
  "enterprise",
  "org",
  "to_chuc",
  "doanh_nghiep",
  "khach_hang_to_chuc",
]);

export function normalizeCustomerType(raw) {
  if (raw === undefined || raw === null) return null;
  const slug = normalizeAsciiSlug(raw);
  if (!slug) return null;
  if (INDIVIDUAL_CUSTOMER_TYPE_ALIASES.has(slug)) return "individual";
  if (ORGANIZATION_CUSTOMER_TYPE_ALIASES.has(slug)) return "organization";
  return slug;
}

export function normalizeEkycStatus(raw) {
  const slug = normalizeAsciiSlug(raw);
  return slug || "unknown";
}

function normalizeHeaderName(rawHeader) {
  const key = normalizeAsciiSlug(rawHeader);
  if (!key || FORBIDDEN_KEYS.has(key)) {
    return null;
  }
  return Object.hasOwn(HEADER_ALIASES, key) ? HEADER_ALIASES[key] : key;
}

/**
 * Parse strict RFC 4180 CSV text into rows with exact 1-based physical start line numbers.
 * Handles UTF-8 BOM, CRLF/LF, quoted fields, embedded commas/newlines, and `""` quote escapes.
 */
export function parseCsvRowsWithLines(csvText, { maxRows = MAX_BATCH_TRANSACTIONS + 1 } = {}) {
  if (typeof csvText !== "string") {
    throw new Error("CSV input must be a string.");
  }
  const text = csvText.startsWith("\uFEFF") ? csvText.slice(1) : csvText;
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let fieldJustClosedQuote = false;
  let currentLine = 1;
  let rowStartLine = 1;

  const pushRow = () => {
    if (row.length === 1 && row[0] === "" && rows.length > 0) {
      row = [];
      rowStartLine = currentLine;
      return;
    }
    rows.push({ cells: row, startLine: rowStartLine });
    if (rows.length > maxRows) {
      throw new Error(`CSV batch exceeds maximum limit of ${maxRows - 1} transactions.`);
    }
    row = [];
    rowStartLine = currentLine;
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
          fieldJustClosedQuote = true;
        }
      } else {
        if (ch === "\r") {
          currentLine += 1;
          if (text[i + 1] === "\n") {
            field += "\r\n";
            i += 1;
            continue;
          }
        } else if (ch === "\n") {
          currentLine += 1;
        }
        field += ch;
      }
      continue;
    }

    if (fieldJustClosedQuote) {
      if (ch === ",") {
        row.push(field);
        field = "";
        fieldJustClosedQuote = false;
        continue;
      }
      if (ch === "\r") {
        if (text[i + 1] === "\n") i += 1;
        currentLine += 1;
        row.push(field);
        field = "";
        fieldJustClosedQuote = false;
        pushRow();
        continue;
      }
      if (ch === "\n") {
        currentLine += 1;
        row.push(field);
        field = "";
        fieldJustClosedQuote = false;
        pushRow();
        continue;
      }
      if (ch === " " || ch === "\t") {
        continue;
      }
      throw new Error(`Malformed CSV: unexpected character "${ch}" after closing quote at offset ${i}.`);
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      continue;
    }
    if (ch === '"') {
      throw new Error(`Malformed CSV: unescaped quote inside unquoted field at offset ${i}.`);
    }
    if (ch === ",") {
      row.push(field);
      field = "";
      continue;
    }
    if (ch === "\r") {
      if (text[i + 1] === "\n") i += 1;
      currentLine += 1;
      row.push(field);
      field = "";
      pushRow();
      continue;
    }
    if (ch === "\n") {
      currentLine += 1;
      row.push(field);
      field = "";
      pushRow();
      continue;
    }
    field += ch;
  }

  if (inQuotes) {
    throw new Error("Malformed CSV: unclosed quoted field at end of input.");
  }

  if (field.length > 0 || row.length > 0 || fieldJustClosedQuote) {
    row.push(field);
    pushRow();
  }

  return rows;
}

/**
 * Parse strict RFC 4180 CSV text into an array of row arrays.
 */
export function parseCsvRows(csvText, options = {}) {
  return parseCsvRowsWithLines(csvText, options).map((r) => r.cells);
}

const VN_DOT_THOUSANDS_RE = /^-?[1-9]\d{0,2}(?:\.\d{3})+$/;

function parseStrictMoneyVnd(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : NaN;
  }
  const str = String(raw).trim();
  if (!str) return undefined;
  if (VN_DOT_THOUSANDS_RE.test(str)) {
    return NaN;
  }
  if (!/^-?\d+(?:\.\d+)?$/.test(str)) {
    return NaN;
  }
  return Number(str);
}

function parseStrictOptionalBoolean(raw) {
  if (raw === undefined || raw === null) return { value: null, invalid: false };
  if (typeof raw === "boolean") return { value: raw, invalid: false };
  const trimmed = String(raw).trim();
  if (!trimmed) return { value: null, invalid: false };
  const norm = normalizeAsciiSlug(trimmed);
  if (norm === "true" || norm === "1" || norm === "yes" || norm === "y" || norm === "co") {
    return { value: true, invalid: false };
  }
  if (norm === "false" || norm === "0" || norm === "no" || norm === "n" || norm === "khong") {
    return { value: false, invalid: false };
  }
  return { value: null, invalid: true, rawValue: trimmed };
}

function cleanOptionalString(raw) {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeCurrencyCode(raw) {
  const cleaned = cleanOptionalString(raw);
  if (!cleaned) return null;
  const upper = cleaned.toUpperCase();
  if (upper === "VND" || upper === "VNĐ" || normalizeAsciiSlug(cleaned) === "dong") {
    return "VND";
  }
  return upper;
}

function normalizeRawTransactionRecord(
  rawObj,
  index,
  { defaultTxDate = null, defaultCurrency = null, sourceLine = null } = {}
) {
  const mapped = Object.create(null);
  for (const [rawKey, rawVal] of Object.entries(rawObj ?? {})) {
    const key = normalizeHeaderName(rawKey);
    if (!key) continue;
    if (Object.hasOwn(mapped, key)) {
      throw new Error(
        `Duplicate canonical field "${key}" on transaction row ${index + 1} (conflicting key "${rawKey}").`
      );
    }
    mapped[key] = rawVal;
  }

  const txId = cleanOptionalString(mapped.tx_id) ?? `TX-${String(index + 1).padStart(3, "0")}`;
  const amountVnd = parseStrictMoneyVnd(mapped.amount_vnd);
  const currency = normalizeCurrencyCode(mapped.currency) ?? defaultCurrency ?? "VND";
  const explicitDate = cleanOptionalString(mapped.tx_date);
  const authMethod = normalizeAsciiSlug(mapped.auth_method) || "none";

  const invalidBooleanFields = [];
  const parsedBio = parseStrictOptionalBoolean(mapped.biometric_verified);
  if (parsedBio.invalid) {
    invalidBooleanFields.push({ field: "biometric_verified", raw: parsedBio.rawValue });
  }
  const parsedStr = parseStrictOptionalBoolean(mapped.str_filed);
  if (parsedStr.invalid) {
    invalidBooleanFields.push({ field: "str_filed", raw: parsedStr.rawValue });
  }
  const parsedVat = parseStrictOptionalBoolean(mapped.is_vat_deductible_expense);
  if (parsedVat.invalid) {
    invalidBooleanFields.push({ field: "is_vat_deductible_expense", raw: parsedVat.rawValue });
  }

  const biometricAuthContradiction =
    parsedBio.value === true && !BIOMETRIC_AUTH_INFER_METHODS.has(authMethod);

  // Only infer biometric_verified from auth_method when the explicit flag was omitted (not false or invalid)
  const biometricVerified =
    parsedBio.value !== null
      ? parsedBio.value
      : parsedBio.invalid
        ? false
        : BIOMETRIC_AUTH_INFER_METHODS.has(authMethod);

  return {
    row_index: index + 1,
    source_line: sourceLine,
    tx_id: txId,
    customer_id: cleanOptionalString(mapped.customer_id) ?? "",
    customer_name: cleanOptionalString(mapped.customer_name),
    customer_type: normalizeCustomerType(mapped.customer_type),
    counterparty_tax_code: cleanOptionalString(mapped.counterparty_tax_code),
    counterparty_name: cleanOptionalString(mapped.counterparty_name),
    tx_date: explicitDate ?? defaultTxDate ?? null,
    amount_vnd: amountVnd,
    currency,
    payment_channel: normalizePaymentChannel(mapped.payment_channel),
    auth_method: authMethod,
    biometric_verified: biometricVerified,
    biometric_auth_contradiction: biometricAuthContradiction,
    ekyc_status: normalizeEkycStatus(mapped.ekyc_status),
    str_filed: parsedStr.value ?? false,
    is_vat_deductible_expense: parsedVat.value,
    invalid_boolean_fields: invalidBooleanFields,
    cited_doc_number: cleanOptionalString(mapped.cited_doc_number),
    notes: cleanOptionalString(mapped.notes),
  };
}

/**
 * Parse a payment/disbursement CSV string into normalized transaction records.
 */
export function parseCsvTransactions(
  csvText,
  { defaultTxDate = null, maxRows = MAX_BATCH_TRANSACTIONS } = {}
) {
  const rows = parseCsvRowsWithLines(csvText, { maxRows: maxRows + 1 });
  if (rows.length < 2) {
    throw new Error("CSV payment batch must include a header row and at least one transaction.");
  }

  const headers = rows[0].cells.map((h) => normalizeHeaderName(h));
  const seenHeaders = new Set();
  for (const h of headers) {
    if (!h) continue;
    if (seenHeaders.has(h)) {
      throw new Error(`Malformed CSV header: duplicate canonical column "${h}".`);
    }
    seenHeaders.add(h);
  }
  if (!headers.includes("amount_vnd")) {
    throw new Error('CSV header row is missing required "amount_vnd" column.');
  }

  const transactions = [];
  for (let i = 1; i < rows.length; i += 1) {
    const { cells: row, startLine } = rows[i];
    if (row.every((cell) => String(cell ?? "").trim() === "")) {
      continue;
    }
    if (row.length !== headers.length) {
      throw new Error(
        `Malformed CSV at line ${startLine}: expected ${headers.length} columns but found ${row.length} (check for unquoted commas in numeric or text fields).`
      );
    }
    const obj = Object.create(null);
    for (let col = 0; col < headers.length; col += 1) {
      const header = headers[col];
      if (!header) continue;
      obj[header] = row[col] ?? "";
    }
    transactions.push(
      normalizeRawTransactionRecord(obj, transactions.length, {
        defaultTxDate,
        sourceLine: startLine,
      })
    );
  }

  if (transactions.length === 0) {
    throw new Error("CSV payment batch contains zero non-empty transaction rows.");
  }

  return {
    source_format: "csv",
    batch_id: null,
    as_of_date: defaultTxDate,
    transactions,
  };
}

/**
 * Parse a JSON payment/disbursement batch (string, array, or envelope object).
 */
export function parseJsonTransactions(
  jsonInput,
  { defaultTxDate = null, maxRows = MAX_BATCH_TRANSACTIONS } = {}
) {
  let parsed = jsonInput;
  if (typeof jsonInput === "string") {
    const cleanJson = jsonInput.startsWith("\uFEFF") ? jsonInput.slice(1) : jsonInput;
    try {
      parsed = JSON.parse(cleanJson);
    } catch {
      throw new Error("Payment batch JSON input is not valid JSON.");
    }
  }

  let rawItems = null;
  let batchId = null;
  let envelopeAsOfDate = defaultTxDate;
  let rowDefaultDate = defaultTxDate;
  let envelopeCurrency = null;

  if (Array.isArray(parsed)) {
    rawItems = parsed;
  } else if (parsed && typeof parsed === "object") {
    batchId = cleanOptionalString(parsed.batch_id ?? parsed.disbursement_id ?? parsed.settlement_id);
    for (const [rawKey, rawVal] of Object.entries(parsed)) {
      if (normalizeHeaderName(rawKey) !== "currency") continue;
      const candidate = normalizeCurrencyCode(rawVal);
      if (!candidate) continue;
      if (envelopeCurrency && envelopeCurrency !== candidate) {
        throw new Error(
          `Conflicting envelope currency fields ("${envelopeCurrency}" vs "${candidate}" via "${rawKey}").`
        );
      }
      envelopeCurrency = candidate;
    }
    const parsedAsOf = cleanOptionalString(parsed.as_of_date);
    const parsedBatchTxDate = cleanOptionalString(parsed.tx_date ?? parsed.batch_date);
    if (parsedAsOf) {
      envelopeAsOfDate = parsedAsOf;
    } else if (parsedBatchTxDate) {
      envelopeAsOfDate = parsedBatchTxDate;
    }
    if (parsedBatchTxDate) {
      rowDefaultDate = parsedBatchTxDate;
    }

    const arrayKeys = ["transactions", "payments", "items", "records"].filter(
      (k) => Object.hasOwn(parsed, k) && parsed[k] !== undefined && parsed[k] !== null
    );
    if (arrayKeys.length > 1) {
      throw new Error(
        `Ambiguous payment batch JSON envelope: found multiple transaction array keys (${arrayKeys.join(", ")}); specify only one.`
      );
    }
    rawItems = arrayKeys.length === 1 ? parsed[arrayKeys[0]] : null;
    if (!Array.isArray(rawItems) && (Object.hasOwn(parsed, "amount_vnd") || Object.hasOwn(parsed, "amount"))) {
      rawItems = [parsed];
    }
  } else {
    throw new Error("Payment batch JSON must be an array of transactions or an object containing transactions[].");
  }

  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new Error("Payment batch JSON must contain at least one transaction item.");
  }
  if (rawItems.length > maxRows) {
    throw new Error(`Payment batch exceeds maximum limit of ${maxRows} transactions.`);
  }

  const transactions = rawItems.map((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`Transaction item at index ${idx} must be a JSON object.`);
    }
    return normalizeRawTransactionRecord(item, idx, {
      defaultTxDate: rowDefaultDate,
      defaultCurrency: envelopeCurrency,
      sourceLine: null,
    });
  });

  return {
    source_format: "json",
    batch_id: batchId,
    as_of_date: envelopeAsOfDate,
    transactions,
  };
}

/**
 * Auto-detect (or explicitly select) CSV vs JSON payment batch parsing.
 */
export function parsePaymentBatch(
  input,
  { format = "auto", defaultTxDate = null, maxRows = MAX_BATCH_TRANSACTIONS } = {}
) {
  if (format === "json" || (typeof input === "object" && input !== null)) {
    return parseJsonTransactions(input, { defaultTxDate, maxRows });
  }
  if (format === "csv") {
    return parseCsvTransactions(input, { defaultTxDate, maxRows });
  }
  if (typeof input !== "string") {
    throw new Error("Payment batch input must be a CSV/JSON string or parsed JSON object.");
  }
  const trimmed = input.replace(/^\uFEFF/, "").trimStart();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return parseJsonTransactions(input, { defaultTxDate, maxRows });
  }
  return parseCsvTransactions(input, { defaultTxDate, maxRows });
}

/**
 * Format a single RFC 4180 CSV cell with formula-injection neutralization.
 */
export function formatCsvCell(value) {
  const safe = neutralizeCsvFormula(value);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

/**
 * Serialize headers and row arrays into formula-injection-safe RFC 4180 CSV (`\r\n`).
 */
export function serializeCsv(headers, rows) {
  const lines = [headers.map((h) => formatCsvCell(h)).join(",")];
  for (const row of rows) {
    lines.push(row.map((cell) => formatCsvCell(cell)).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}
