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
  order_id: { field: "order_id", priority: 10 },
  ma_don_hang: { field: "order_id", priority: 9 },
  settlement_id: { field: "order_id", priority: 8 },
  ma_doi_soat: { field: "order_id", priority: 7 },
  line_id: { field: "order_id", priority: 6 },

  platform: { field: "platform", priority: 10 },
  marketplace: { field: "platform", priority: 9 },
  san_tmdt: { field: "platform", priority: 8 },
  san: { field: "platform", priority: 7 },

  platform_has_payment: { field: "platform_has_payment", priority: 10 },
  payment_enabled_platform: { field: "platform_has_payment", priority: 9 },
  has_payment_function: { field: "platform_has_payment", priority: 8 },
  san_co_chuc_nang_thanh_toan: { field: "platform_has_payment", priority: 7 },
  co_thanh_toan: { field: "platform_has_payment", priority: 6 },

  seller_id: { field: "seller_id", priority: 10 },
  shop_id: { field: "seller_id", priority: 9 },
  ma_nguoi_ban: { field: "seller_id", priority: 8 },
  ma_gian_hang: { field: "seller_id", priority: 7 },

  seller_name: { field: "seller_name", priority: 10 },
  shop_name: { field: "seller_name", priority: 9 },
  ten_nguoi_ban: { field: "seller_name", priority: 8 },
  ten_gian_hang: { field: "seller_name", priority: 7 },

  seller_type: { field: "seller_type", priority: 10 },
  loai_nguoi_ban: { field: "seller_type", priority: 9 },
  doi_tuong_ban: { field: "seller_type", priority: 8 },

  residency_status: { field: "residency_status", priority: 10 },
  residency: { field: "residency_status", priority: 9 },
  tinh_trang_cu_tru: { field: "residency_status", priority: 8 },
  cu_tru: { field: "residency_status", priority: 7 },

  seller_tax_id: { field: "seller_tax_id", priority: 10 },
  tax_code: { field: "seller_tax_id", priority: 9 },
  mst: { field: "seller_tax_id", priority: 8 },
  ma_so_thue: { field: "seller_tax_id", priority: 7 },

  seller_cccd: { field: "seller_cccd", priority: 10 },
  cccd: { field: "seller_cccd", priority: 9 },
  personal_id: { field: "seller_cccd", priority: 8 },
  so_dinh_danh: { field: "seller_cccd", priority: 7 },
  so_cccd: { field: "seller_cccd", priority: 6 },

  seller_passport_or_foreign_id: { field: "seller_passport_or_foreign_id", priority: 10 },
  passport_number: { field: "seller_passport_or_foreign_id", priority: 9 },
  foreign_tax_id: { field: "seller_passport_or_foreign_id", priority: 8 },
  ho_chieu: { field: "seller_passport_or_foreign_id", priority: 7 },

  supply_category: { field: "supply_category", priority: 10 },
  tax_category: { field: "supply_category", priority: 9 },
  category: { field: "supply_category", priority: 8 },
  nhom_hang_hoa_dich_vu: { field: "supply_category", priority: 7 },
  nhom_nganh: { field: "supply_category", priority: 6 },

  gross_revenue_vnd: { field: "gross_revenue_vnd", priority: 10 },
  order_amount_vnd: { field: "gross_revenue_vnd", priority: 9 },
  revenue_vnd: { field: "gross_revenue_vnd", priority: 8 },
  doanh_thu_vnd: { field: "gross_revenue_vnd", priority: 7 },
  doanh_thu: { field: "gross_revenue_vnd", priority: 6 },

  vat_withheld_vnd: { field: "vat_withheld_vnd", priority: 10 },
  vat_deducted_vnd: { field: "vat_withheld_vnd", priority: 9 },
  thue_gtgt_khau_tru: { field: "vat_withheld_vnd", priority: 8 },
  gtgt_khau_tru_vnd: { field: "vat_withheld_vnd", priority: 7 },

  pit_withheld_vnd: { field: "pit_withheld_vnd", priority: 10 },
  pit_deducted_vnd: { field: "pit_withheld_vnd", priority: 9 },
  thue_tncn_khau_tru: { field: "pit_withheld_vnd", priority: 8 },
  tncn_khau_tru_vnd: { field: "pit_withheld_vnd", priority: 7 },

  settlement_date: { field: "settlement_date", priority: 10 },
  ngay_doi_soat: { field: "settlement_date", priority: 9 },
  payout_date: { field: "settlement_date", priority: 8 },
  ngay_thanh_toan: { field: "settlement_date", priority: 7 },
  order_date: { field: "order_date", priority: 10 },
  as_of_date: { field: "row_as_of_date", priority: 10 },

  payment_method: { field: "payment_method", priority: 10 },
  phuong_thuc_thanh_toan: { field: "payment_method", priority: 9 },
  hinh_thuc_thanh_toan: { field: "payment_method", priority: 8 },

  einvoice_issued: { field: "einvoice_issued", priority: 10 },
  has_einvoice: { field: "einvoice_issued", priority: 9 },
  da_xuat_hoa_don: { field: "einvoice_issued", priority: 8 },

  einvoice_type: { field: "einvoice_type", priority: 10 },
  loai_hoa_don: { field: "einvoice_type", priority: 9 },

  hkd_tax_method: { field: "hkd_tax_method", priority: 10 },
  phuong_phap_tinh_thue: { field: "hkd_tax_method", priority: 9 },

  annual_revenue_vnd: { field: "annual_revenue_vnd", priority: 10 },
  doanh_thu_nam_vnd: { field: "annual_revenue_vnd", priority: 9 },

  cited_doc_number: { field: "cited_doc_number", priority: 10 },
  citation: { field: "cited_doc_number", priority: 9 },
  van_ban_dan_chieu: { field: "cited_doc_number", priority: 8 },
});

function normalizeRawHeaderKey(rawHeader) {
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
  return key;
}

function resolveHeaderDescriptor(rawHeader) {
  const rawKey = normalizeRawHeaderKey(rawHeader);
  if (!rawKey) return null;
  if (Object.hasOwn(HEADER_ALIASES, rawKey)) {
    return { rawKey, ...HEADER_ALIASES[rawKey] };
  }
  return { rawKey, field: rawKey, priority: 1 };
}

/**
 * Parse strict RFC 4180 CSV text into an array of `{ cells, startLine }` records.
 * Handles UTF-8 BOM, CRLF/LF, quoted fields, embedded commas/newlines, and `""` quote escapes.
 */
export function parseCsvRowsWithLines(csvText, { maxRows = MAX_BATCH_ROWS + 1 } = {}) {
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
  let rowHasStarted = false;

  const markRowStart = () => {
    if (!rowHasStarted) {
      rowStartLine = currentLine;
      rowHasStarted = true;
    }
  };

  const pushRow = () => {
    if (row.length === 1 && row[0] === "" && rows.length > 0) {
      row = [];
      rowHasStarted = false;
      return;
    }
    rows.push({ cells: row, startLine: rowStartLine });
    if (rows.length > maxRows) {
      throw new Error(`CSV batch exceeds maximum limit of ${maxRows - 1} settlement rows.`);
    }
    row = [];
    rowHasStarted = false;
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
          if (text[i + 1] === "\n") {
            field += "\r\n";
            i += 1;
          } else {
            field += "\r";
          }
          currentLine += 1;
        } else if (ch === "\n") {
          field += "\n";
          currentLine += 1;
        } else {
          field += ch;
        }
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
        currentLine += 1;
        continue;
      }
      if (ch === "\n") {
        row.push(field);
        field = "";
        fieldJustClosedQuote = false;
        pushRow();
        currentLine += 1;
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
      markRowStart();
      inQuotes = true;
      continue;
    }
    if (ch === '"') {
      throw new Error(`Malformed CSV: unescaped quote inside unquoted field at offset ${i}.`);
    }
    if (ch === ",") {
      markRowStart();
      row.push(field);
      field = "";
      continue;
    }
    if (ch === "\r") {
      markRowStart();
      if (text[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      pushRow();
      currentLine += 1;
      continue;
    }
    if (ch === "\n") {
      markRowStart();
      row.push(field);
      field = "";
      pushRow();
      currentLine += 1;
      continue;
    }
    markRowStart();
    field += ch;
  }

  if (inQuotes) {
    throw new Error("Malformed CSV: unclosed quoted field at end of input.");
  }

  if (field.length > 0 || row.length > 0 || fieldJustClosedQuote) {
    markRowStart();
    row.push(field);
    pushRow();
  }

  return rows;
}

/**
 * Parse strict RFC 4180 CSV text into an array of row cell arrays.
 */
export function parseCsvRows(csvText, { maxRows = MAX_BATCH_ROWS + 1 } = {}) {
  return parseCsvRowsWithLines(csvText, { maxRows }).map((r) => r.cells);
}

function cleanOptionalString(raw) {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseOptionalAmountVnd(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 && raw <= MAX_AMOUNT_VND ? raw : NaN;
  }
  if (typeof raw !== "string") return NaN;
  const str = raw.trim();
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
  if (
    [
      "unclassified",
      "undetermined",
      "unknown",
      "mixed",
      "cannot_determine",
      "khong_xac_dinh",
      "khong_xac_dinh_duoc",
      "chua_phan_loai",
      "hon_hop",
    ].includes(key)
  ) {
    return "unclassified";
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

function normalizeHkdTaxMethod(raw) {
  const s = cleanOptionalString(raw);
  if (!s) return null;
  const key = s
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
  if (!key) return null;
  if (
    ["presumptive", "khoan", "thue_khoan", "phuong_phap_khoan", "lump_sum", "lumpsum"].includes(key)
  ) {
    return "presumptive";
  }
  if (
    ["declaration", "ke_khai", "phuong_phap_ke_khai", "self_declaration", "tu_ke_khai"].includes(key)
  ) {
    return "declaration";
  }
  if (
    ["per_occurrence", "tung_lan_phat_sinh", "lan_phat_sinh", "phat_sinh"].includes(key)
  ) {
    return "per_occurrence";
  }
  return key;
}

function normalizeRawOrderRecord(rawObj, index, defaults = {}) {
  const mapped = Object.create(null);
  const mappedPriority = Object.create(null);
  const seenRawKeys = new Set();

  for (const [rawKey, rawVal] of Object.entries(rawObj ?? {})) {
    const desc = resolveHeaderDescriptor(rawKey);
    if (!desc) continue;
    if (seenRawKeys.has(desc.rawKey)) {
      throw new Error(
        `Duplicate field "${desc.rawKey}" on settlement row ${index + 1}.`
      );
    }
    seenRawKeys.add(desc.rawKey);
    const hasExisting = Object.hasOwn(mapped, desc.field);
    const currentVal = cleanOptionalString(rawVal);
    if (!hasExisting) {
      mapped[desc.field] = rawVal;
      mappedPriority[desc.field] = currentVal !== null ? desc.priority : -1;
    } else if (
      currentVal !== null &&
      (cleanOptionalString(mapped[desc.field]) === null || desc.priority > mappedPriority[desc.field])
    ) {
      mapped[desc.field] = rawVal;
      mappedPriority[desc.field] = desc.priority;
    }
  }

  const orderId =
    cleanOptionalString(mapped.order_id) ?? `ORD-${String(index + 1).padStart(3, "0")}`;
  const platformHasPayment = parseOptionalBoolean(
    mapped.platform_has_payment,
    defaults.defaultPlatformHasPayment !== undefined ? defaults.defaultPlatformHasPayment : true
  );
  const einvoiceIssued = parseOptionalBoolean(mapped.einvoice_issued, undefined);

  return {
    row_index: index + 1,
    source_line: defaults.sourceLine ?? null,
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
    settlement_date: cleanOptionalString(mapped.settlement_date),
    order_date: cleanOptionalString(mapped.order_date),
    payment_method: normalizePaymentMethod(mapped.payment_method),
    einvoice_issued: einvoiceIssued,
    einvoice_type: cleanOptionalString(mapped.einvoice_type),
    hkd_tax_method: normalizeHkdTaxMethod(mapped.hkd_tax_method),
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
  const rows = parseCsvRowsWithLines(csvText, { maxRows: maxRows + 1 });
  if (rows.length < 2) {
    throw new Error("CSV settlement feed must include a header row and at least one order row.");
  }

  const headerDescs = rows[0].cells.map((h) => resolveHeaderDescriptor(h));
  const seenRawHeaders = new Set();
  for (const desc of headerDescs) {
    if (!desc) continue;
    if (seenRawHeaders.has(desc.rawKey)) {
      throw new Error(`Malformed CSV header: duplicate column "${desc.rawKey}".`);
    }
    seenRawHeaders.add(desc.rawKey);
  }
  const canonicalFields = new Set(headerDescs.filter(Boolean).map((d) => d.field));
  if (!canonicalFields.has("seller_type") && !canonicalFields.has("gross_revenue_vnd")) {
    throw new Error(
      'CSV header row must include settlement columns such as "seller_type" and "gross_revenue_vnd".'
    );
  }

  const orders = [];
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i].cells;
    const startLine = rows[i].startLine;
    if (row.every((cell) => String(cell ?? "").trim() === "")) {
      continue;
    }
    if (row.length !== headerDescs.length) {
      throw new Error(
        `Malformed CSV at line ${startLine}: expected ${headerDescs.length} columns but found ${row.length} (check for unquoted commas).`
      );
    }
    const obj = Object.create(null);
    for (let col = 0; col < headerDescs.length; col += 1) {
      const desc = headerDescs[col];
      if (!desc) continue;
      obj[desc.rawKey] = row[col] ?? "";
    }
    orders.push(
      normalizeRawOrderRecord(obj, orders.length, {
        defaultPlatform,
        defaultPlatformHasPayment,
        sourceLine: startLine,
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
      parsed = JSON.parse(jsonInput.replace(/^\uFEFF/, ""));
    } catch {
      throw new Error("Settlement JSON input is not valid JSON.");
    }
  }

  let rawOrders;
  let batchId = null;
  let batchPlatform = defaultPlatform;
  let batchHasPayment = defaultPlatformHasPayment;
  let batchAsOfDate = defaultSettlementDate;
  let batchSettlementDate = null;

  if (Array.isArray(parsed)) {
    rawOrders = parsed;
  } else if (parsed && typeof parsed === "object") {
    batchId = cleanOptionalString(parsed.batch_id ?? parsed.settlement_batch_id);
    if (cleanOptionalString(parsed.platform)) {
      batchPlatform = cleanOptionalString(parsed.platform);
    }
    const envHasPay = parseOptionalBoolean(parsed.platform_has_payment, undefined);
    if (envHasPay !== undefined) {
      batchHasPayment = envHasPay;
    }
    const envSettlementDate = cleanOptionalString(parsed.settlement_date ?? parsed.payout_date);
    if (envSettlementDate) {
      batchSettlementDate = envSettlementDate;
    }
    const envAsOfDate = cleanOptionalString(parsed.as_of_date);
    if (envAsOfDate) {
      batchAsOfDate = envAsOfDate;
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
    });
  });

  return {
    source_format: "json",
    batch_id: batchId,
    platform: batchPlatform,
    batch_as_of_date: batchAsOfDate,
    batch_settlement_date: batchSettlementDate,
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
