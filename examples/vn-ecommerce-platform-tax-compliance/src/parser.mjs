/**
 * Zero-dependency Vietnam E-Commerce Platform Settlement CSV/JSON Parser
 * and formula-injection-safe RFC 4180 CSV serializer.
 *
 * Supports:
 * - Strict RFC 4180 CSV (UTF-8 BOM, CRLF/LF, quoted fields, embedded commas/newlines, `""` escapes)
 * - Shopee / TikTok Shop / Lazada English & Vietnamese settlement column aliases
 * - JSON arrays or envelope objects (`orders`, `settlements`, `items`, `lines`)
 * - Prototype-pollution-safe key handling (`Object.create(null)`, `Object.hasOwn`)
 * - Bounded row counts (`MAX_BATCH_ROWS`) & strict non-negative VND amount parsing
 * - CSV formula-injection neutralization on export (`neutralizeCsvFormula`)
 *
 * @license Apache-2.0
 */

import {
  MAX_AMOUNT_VND,
  MAX_BATCH_ROWS,
  neutralizeCsvFormula,
} from "./security.mjs";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const VN_DOT_THOUSANDS_RE = /^-?[1-9]\d{0,2}(?:\.\d{3})+$/;
const STRICT_DECIMAL_RE = /^-?\d+(?:\.\d+)?$/;

const HEADER_ALIASES = Object.freeze({
  order_id: "order_id",
  settlement_id: "order_id",
  line_id: "order_id",
  ma_don_hang: "order_id",
  ma_doi_soat: "order_id",
  stt: "order_id",

  platform: "platform",
  marketplace: "platform",
  san_tmdt: "platform",
  san: "platform",

  platform_has_payment: "platform_has_payment",
  payment_enabled_platform: "platform_has_payment",
  has_payment_function: "platform_has_payment",
  san_co_chuc_nang_thanh_toan: "platform_has_payment",
  co_thanh_toan: "platform_has_payment",

  seller_id: "seller_id",
  shop_id: "seller_id",
  ma_nguoi_ban: "seller_id",
  ma_gian_hang: "seller_id",

  seller_name: "seller_name",
  shop_name: "seller_name",
  ten_nguoi_ban: "seller_name",
  ten_gian_hang: "seller_name",

  seller_type: "seller_type",
  loai_nguoi_ban: "seller_type",
  doi_tuong_ban: "seller_type",

  residency_status: "residency_status",
  residency: "residency_status",
  tinh_trang_cu_tru: "residency_status",
  cu_tru: "residency_status",

  seller_tax_id: "seller_tax_id",
  tax_code: "seller_tax_id",
  mst: "seller_tax_id",
  ma_so_thue: "seller_tax_id",

  seller_cccd: "seller_cccd",
  cccd: "seller_cccd",
  personal_id: "seller_cccd",
  so_dinh_danh: "seller_cccd",
  so_cccd: "seller_cccd",

  seller_passport_or_foreign_id: "seller_passport_or_foreign_id",
  passport_number: "seller_passport_or_foreign_id",
  foreign_tax_id: "seller_passport_or_foreign_id",
  ho_chieu: "seller_passport_or_foreign_id",

  supply_category: "supply_category",
  category: "supply_category",
  tax_category: "supply_category",
  nhom_hang_hoa_dich_vu: "supply_category",
  nhom_nganh: "supply_category",

  gross_revenue_vnd: "gross_revenue_vnd",
  order_amount_vnd: "gross_revenue_vnd",
  revenue_vnd: "gross_revenue_vnd",
  doanh_thu_vnd: "gross_revenue_vnd",
  doanh_thu: "gross_revenue_vnd",

  vat_withheld_vnd: "vat_withheld_vnd",
  vat_deducted_vnd: "vat_withheld_vnd",
  thue_gtgt_khau_tru: "vat_withheld_vnd",
  gtgt_khau_tru_vnd: "vat_withheld_vnd",

  pit_withheld_vnd: "pit_withheld_vnd",
  pit_deducted_vnd: "pit_withheld_vnd",
  thue_tncn_khau_tru: "pit_withheld_vnd",
  tncn_khau_tru_vnd: "pit_withheld_vnd",

  settlement_date: "settlement_date",
  payout_date: "settlement_date",
  order_date: "settlement_date",
  as_of_date: "settlement_date",
  ngay_doi_soat: "settlement_date",
  ngay_thanh_toan: "settlement_date",

  payment_method: "payment_method",
  phuong_thuc_thanh_toan: "payment_method",
  hinh_thuc_thanh_toan: "payment_method",

  einvoice_issued: "einvoice_issued",
  has_einvoice: "einvoice_issued",
  da_xuat_hoa_don: "einvoice_issued",

  einvoice_type: "einvoice_type",
  loai_hoa_don: "einvoice_type",

  hkd_tax_method: "hkd_tax_method",
  phuong_phap_tinh_thue: "hkd_tax_method",

  annual_revenue_vnd: "annual_revenue_vnd",
  doanh_thu_nam_vnd: "annual_revenue_vnd",

  cited_doc_number: "cited_doc_number",
  citation: "cited_doc_number",
  van_ban_dan_chieu: "cited_doc_number",
});

function normalizeHeaderName(rawHeader) {
  const key = String(rawHeader ?? "")
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
  if (!key || FORBIDDEN_KEYS.has(key)) {
    return null;
  }
  return Object.hasOwn(HEADER_ALIASES, key) ? HEADER_ALIASES[key] : key;
}

/**
 * Parse strict RFC 4180 CSV text into an array of row arrays.
 * Handles UTF-8 BOM, CRLF/LF, quoted fields, embedded commas/newlines, and `""` quote escapes.
 */
export function parseCsvRows(csvText, { maxRows = MAX_BATCH_ROWS + 1 } = {}) {
  if (typeof csvText !== "string") {
    throw new Error("CSV input must be a string.");
  }
  const text = csvText.startsWith("\uFEFF") ? csvText.slice(1) : csvText;
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let fieldJustClosedQuote = false;

  const pushRow = () => {
    if (row.length === 1 && row[0] === "" && rows.length > 0) {
      row = [];
      return;
    }
    rows.push(row);
    if (rows.length > maxRows) {
      throw new Error(`CSV batch exceeds maximum limit of ${maxRows - 1} settlement rows.`);
    }
    row = [];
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
        row.push(field);
        field = "";
        fieldJustClosedQuote = false;
        pushRow();
        continue;
      }
      if (ch === "\n") {
        row.push(field);
        field = "";
        fieldJustClosedQuote = false;
        pushRow();
        continue;
      }
      if (ch === " " || ch === "\t") {
        continue;
      }
      throw new Error(
        `Malformed CSV: unexpected character "${ch}" after closing quote at offset ${i}.`
      );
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
      row.push(field);
      field = "";
      pushRow();
      continue;
    }
    if (ch === "\n") {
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

function cleanOptionalString(raw) {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseOptionalAmountVnd(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "boolean") return NaN;
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 && raw <= MAX_AMOUNT_VND ? raw : NaN;
  }
  const str = String(raw).trim();
  if (!str) return undefined;
  if (VN_DOT_THOUSANDS_RE.test(str) || !STRICT_DECIMAL_RE.test(str)) {
    return NaN;
  }
  const num = Number(str);
  return Number.isFinite(num) && num >= 0 && num <= MAX_AMOUNT_VND ? num : NaN;
}

function parseOptionalBoolean(raw, defaultValue = undefined) {
  if (raw === undefined || raw === null) return defaultValue;
  if (typeof raw === "boolean") return raw;
  const str = String(raw).trim().toLowerCase();
  if (!str) return defaultValue;
  if (["true", "1", "yes", "y", "co", "có"].includes(str)) return true;
  if (["false", "0", "no", "n", "khong", "không"].includes(str)) return false;
  return null;
}

function normalizeSellerType(raw) {
  const s = cleanOptionalString(raw);
  if (!s) return "unknown";
  const key = s
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s-]+/g, "_");
  if (["household_business", "hkd", "ho_kinh_doanh", "household"].includes(key)) {
    return "household_business";
  }
  if (["individual", "ca_nhan", "individual_seller", "person"].includes(key)) {
    return "individual";
  }
  if (["corporate", "enterprise", "company", "doanh_nghiep", "to_chuc", "llc", "jsc"].includes(key)) {
    return "corporate";
  }
  return key;
}

function normalizeResidency(raw) {
  const s = cleanOptionalString(raw);
  if (!s) return null;
  const key = s
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s-]+/g, "_");
  if (["resident", "cu_tru", "vn_resident", "domestic"].includes(key)) {
    return "resident";
  }
  if (["non_resident", "nonresident", "khong_cu_tru", "foreign", "overseas"].includes(key)) {
    return "non_resident";
  }
  return key;
}

function normalizeSupplyCategory(raw) {
  const s = cleanOptionalString(raw);
  if (!s) return null;
  const key = s
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s-]+/g, "_");
  if (["goods", "hang_hoa", "merchandise", "product", "products"].includes(key)) {
    return "goods";
  }
  if (["services", "service", "dich_vu", "digital_services"].includes(key)) {
    return "services";
  }
  if (
    [
      "transport_or_attached_services",
      "transport",
      "attached_services",
      "van_tai",
      "van_tai_dich_vu_gan_hang_hoa",
      "logistics",
      "delivery_attached",
    ].includes(key)
  ) {
    return "transport_or_attached_services";
  }
  return key;
}

function normalizePaymentMethod(raw) {
  const s = cleanOptionalString(raw);
  if (!s) return "unknown";
  const key = s
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s-]+/g, "_");
  if (["cash", "tien_mat", "cod_cash"].includes(key)) {
    return key === "cod_cash" ? "cod_cash" : "cash";
  }
  if (
    [
      "bank_transfer",
      "platform_escrow",
      "e_wallet",
      "ewallet",
      "card",
      "napas",
      "vietqr",
      "cashless",
      "chuyen_khoan",
      "khong_dung_tien_mat",
    ].includes(key)
  ) {
    return key;
  }
  return key;
}

function normalizeRawOrderRecord(rawObj, index, defaults = {}) {
  const mapped = Object.create(null);
  for (const [rawKey, rawVal] of Object.entries(rawObj ?? {})) {
    const key = normalizeHeaderName(rawKey);
    if (!key) continue;
    if (Object.hasOwn(mapped, key)) {
      throw new Error(
        `Duplicate canonical field "${key}" on settlement row ${index + 1} (conflicting key "${rawKey}").`
      );
    }
    mapped[key] = rawVal;
  }

  const orderId =
    cleanOptionalString(mapped.order_id) ?? `ORD-${String(index + 1).padStart(3, "0")}`;
  const platformHasPayment = parseOptionalBoolean(
    mapped.platform_has_payment,
    defaults.defaultPlatformHasPayment ?? true
  );
  const einvoiceIssued = parseOptionalBoolean(mapped.einvoice_issued, undefined);

  return {
    row_index: index + 1,
    order_id: orderId,
    platform: cleanOptionalString(mapped.platform) ?? defaults.defaultPlatform ?? "unknown",
    platform_has_payment: platformHasPayment,
    seller_id: cleanOptionalString(mapped.seller_id) ?? `SELLER-${String(index + 1).padStart(3, "0")}`,
    seller_name: cleanOptionalString(mapped.seller_name) ?? "",
    seller_type: normalizeSellerType(mapped.seller_type),
    residency_status: normalizeResidency(mapped.residency_status),
    seller_tax_id: cleanOptionalString(mapped.seller_tax_id),
    seller_cccd: cleanOptionalString(mapped.seller_cccd),
    seller_passport_or_foreign_id: cleanOptionalString(mapped.seller_passport_or_foreign_id),
    supply_category: normalizeSupplyCategory(mapped.supply_category),
    gross_revenue_vnd: parseOptionalAmountVnd(mapped.gross_revenue_vnd),
    vat_withheld_vnd: parseOptionalAmountVnd(mapped.vat_withheld_vnd),
    pit_withheld_vnd: parseOptionalAmountVnd(mapped.pit_withheld_vnd),
    settlement_date: cleanOptionalString(mapped.settlement_date) ?? defaults.defaultSettlementDate ?? null,
    payment_method: normalizePaymentMethod(mapped.payment_method),
    einvoice_issued: einvoiceIssued,
    einvoice_type: cleanOptionalString(mapped.einvoice_type),
    hkd_tax_method: cleanOptionalString(mapped.hkd_tax_method)?.toLowerCase() ?? null,
    annual_revenue_vnd: parseOptionalAmountVnd(mapped.annual_revenue_vnd),
    cited_doc_number: cleanOptionalString(mapped.cited_doc_number),
  };
}

/**
 * Parse a Vietnam e-commerce settlement CSV string into normalized order records.
 */
export function parseCsvSettlements(
  csvText,
  {
    defaultPlatform = "unknown",
    defaultPlatformHasPayment = true,
    defaultSettlementDate = null,
    maxRows = MAX_BATCH_ROWS,
  } = {}
) {
  const rows = parseCsvRows(csvText, { maxRows: maxRows + 1 });
  if (rows.length < 2) {
    throw new Error("CSV settlement feed must include a header row and at least one order row.");
  }

  const headers = rows[0].map((h) => normalizeHeaderName(h));
  const seenHeaders = new Set();
  for (const h of headers) {
    if (!h) continue;
    if (seenHeaders.has(h)) {
      throw new Error(`Malformed CSV header: duplicate canonical column "${h}".`);
    }
    seenHeaders.add(h);
  }
  if (!headers.includes("seller_type") && !headers.includes("gross_revenue_vnd")) {
    throw new Error(
      'CSV header row must include settlement columns such as "seller_type" and "gross_revenue_vnd".'
    );
  }

  const orders = [];
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (row.every((cell) => String(cell ?? "").trim() === "")) {
      continue;
    }
    if (row.length !== headers.length) {
      throw new Error(
        `Malformed CSV at row ${i + 1}: expected ${headers.length} columns but found ${row.length} (check for unquoted commas).`
      );
    }
    const obj = Object.create(null);
    for (let col = 0; col < headers.length; col += 1) {
      const header = headers[col];
      if (!header) continue;
      obj[header] = row[col] ?? "";
    }
    orders.push(
      normalizeRawOrderRecord(obj, orders.length, {
        defaultPlatform,
        defaultPlatformHasPayment,
        defaultSettlementDate,
      })
    );
  }

  if (orders.length === 0) {
    throw new Error("CSV settlement feed contains zero non-empty order rows.");
  }

  return {
    source_format: "csv",
    batch_id: null,
    platform: defaultPlatform,
    batch_as_of_date: defaultSettlementDate,
    orders,
  };
}

/**
 * Parse a JSON e-commerce settlement payload (string or parsed object/array).
 */
export function parseJsonSettlements(
  jsonInput,
  {
    defaultPlatform = "unknown",
    defaultPlatformHasPayment = true,
    defaultSettlementDate = null,
    maxRows = MAX_BATCH_ROWS,
  } = {}
) {
  let parsed = jsonInput;
  if (typeof jsonInput === "string") {
    try {
      parsed = JSON.parse(jsonInput);
    } catch {
      throw new Error("Settlement JSON input is not valid JSON.");
    }
  }

  let rawOrders;
  let batchId = null;
  let batchPlatform = defaultPlatform;
  let batchHasPayment = defaultPlatformHasPayment;
  let batchDate = defaultSettlementDate;

  if (Array.isArray(parsed)) {
    rawOrders = parsed;
  } else if (parsed && typeof parsed === "object") {
    batchId = cleanOptionalString(parsed.batch_id ?? parsed.settlement_batch_id);
    if (cleanOptionalString(parsed.platform)) {
      batchPlatform = cleanOptionalString(parsed.platform);
    }
    const envHasPay = parseOptionalBoolean(parsed.platform_has_payment, undefined);
    if (typeof envHasPay === "boolean") {
      batchHasPayment = envHasPay;
    }
    const envDate = cleanOptionalString(
      parsed.as_of_date ?? parsed.settlement_date ?? parsed.payout_date
    );
    if (envDate) {
      batchDate = envDate;
    }
    rawOrders = parsed.orders ?? parsed.settlements ?? parsed.items ?? parsed.lines ?? null;
    if (!Array.isArray(rawOrders) && Object.hasOwn(parsed, "gross_revenue_vnd")) {
      rawOrders = [parsed];
    }
  } else {
    throw new Error(
      "Settlement JSON must be an array of order objects or an envelope containing orders[]."
    );
  }

  if (!Array.isArray(rawOrders) || rawOrders.length === 0) {
    throw new Error("Settlement JSON must contain at least one order record.");
  }
  if (rawOrders.length > maxRows) {
    throw new Error(`Settlement batch exceeds maximum limit of ${maxRows} rows.`);
  }

  const orders = rawOrders.map((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`Settlement item at index ${idx} must be a JSON object.`);
    }
    return normalizeRawOrderRecord(item, idx, {
      defaultPlatform: batchPlatform,
      defaultPlatformHasPayment: batchHasPayment,
      defaultSettlementDate: batchDate,
    });
  });

  return {
    source_format: "json",
    batch_id: batchId,
    platform: batchPlatform,
    batch_as_of_date: batchDate,
    orders,
  };
}

/**
 * Auto-detect (or explicitly select) CSV vs JSON settlement feed parsing.
 */
export function parseSettlementFeed(
  input,
  {
    format = "auto",
    defaultPlatform = "unknown",
    defaultPlatformHasPayment = true,
    defaultSettlementDate = null,
    maxRows = MAX_BATCH_ROWS,
  } = {}
) {
  if (format === "json" || (typeof input === "object" && input !== null)) {
    return parseJsonSettlements(input, {
      defaultPlatform,
      defaultPlatformHasPayment,
      defaultSettlementDate,
      maxRows,
    });
  }
  if (format === "csv") {
    return parseCsvSettlements(input, {
      defaultPlatform,
      defaultPlatformHasPayment,
      defaultSettlementDate,
      maxRows,
    });
  }
  if (typeof input !== "string") {
    throw new Error("Settlement input must be a CSV/JSON string or parsed JSON object.");
  }
  const trimmed = input.replace(/^\uFEFF/, "").trimStart();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return parseJsonSettlements(input, {
      defaultPlatform,
      defaultPlatformHasPayment,
      defaultSettlementDate,
      maxRows,
    });
  }
  return parseCsvSettlements(input, {
    defaultPlatform,
    defaultPlatformHasPayment,
    defaultSettlementDate,
    maxRows,
  });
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
