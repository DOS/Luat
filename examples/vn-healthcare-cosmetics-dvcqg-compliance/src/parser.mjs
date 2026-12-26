/**
 * Zero-dependency RFC 4180 CSV & JSON product dossier parser and formula-injection-safe
 * CSV serializer for `examples/vn-healthcare-cosmetics-dvcqg-compliance`.
 *
 * Security invariants:
 * - Strict RFC 4180 CSV (UTF-8 BOM, CRLF/LF, quoted fields, embedded commas/newlines, `""` escapes)
 * - Prototype-pollution safe (`Object.create(null)`, `Object.hasOwn`, forbidden keys blocked)
 * - Bounded row count (`MAX_BATCH_PRODUCTS`)
 * - Formula-injection-safe RFC 4180 CSV serialization (`neutralizeCsvFormula`)
 *
 * @license Apache-2.0
 */

import { MAX_BATCH_PRODUCTS, neutralizeCsvFormula } from "./security.mjs";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export const PRODUCT_CATEGORIES = Object.freeze([
  "cosmetics",
  "health_supplement",
  "ordinary_food",
  "medical_device",
  "pharmacy",
]);

export const MEDICAL_DEVICE_CLASSES = Object.freeze(["A", "B", "C", "D"]);

const CATEGORY_ALIASES = Object.freeze({
  cosmetics: "cosmetics",
  cosmetic: "cosmetics",
  my_pham: "cosmetics",

  health_supplement: "health_supplement",
  health_supplements: "health_supplement",
  functional_food: "health_supplement",
  functional_foods: "health_supplement",
  tpbvsk: "health_supplement",
  thuc_pham_bao_ve_suc_khoe: "health_supplement",
  thuc_pham_chuc_nang: "health_supplement",
  supplement: "health_supplement",

  ordinary_food: "ordinary_food",
  food: "ordinary_food",
  prepackaged_food: "ordinary_food",
  thuc_pham_thuong: "ordinary_food",
  thuc_pham: "ordinary_food",

  medical_device: "medical_device",
  medical_devices: "medical_device",
  ttbyt: "medical_device",
  tbyt: "medical_device",
  trang_thiet_bi_y_te: "medical_device",
  thiet_bi_y_te: "medical_device",

  pharmacy: "pharmacy",
  drug: "pharmacy",
  drugs: "pharmacy",
  medicine: "pharmacy",
  pharmaceutical: "pharmacy",
  duoc: "pharmacy",
  duoc_pham: "pharmacy",
  thuoc: "pharmacy",
});

const REGISTRATION_TYPE_ALIASES = Object.freeze({
  cosmetic_notification: "cosmetic_notification",
  notification_receipt: "cosmetic_notification",
  phieu_cong_bo: "cosmetic_notification",
  phieu_cong_bo_my_pham: "cosmetic_notification",
  phieu_cong_bo_san_pham_my_pham: "cosmetic_notification",

  product_registration: "product_registration",
  product_registration_certificate: "product_registration",
  dang_ky_ban_cong_bo: "product_registration",
  giay_tiep_nhan_dang_ky_ban_cong_bo: "product_registration",
  giay_tiep_nhan_dang_ky_ban_cong_bo_san_pham: "product_registration",

  self_declaration: "self_declaration",
  tu_cong_bo: "self_declaration",
  tu_cong_bo_san_pham: "self_declaration",

  applicable_standards_declaration: "applicable_standards_declaration",
  standards_declaration: "applicable_standards_declaration",
  cong_bo_tieu_chuan_ap_dung: "applicable_standards_declaration",
  so_cong_bo_tieu_chuan_ap_dung: "applicable_standards_declaration",

  circulation_registration: "circulation_registration",
  circulation_number: "circulation_registration",
  dang_ky_luu_hanh: "circulation_registration",
  so_luu_hanh: "circulation_registration",
  so_dang_ky_luu_hanh: "circulation_registration",

  drug_circulation_registration: "drug_circulation_registration",
  drug_registration: "drug_circulation_registration",
  giay_dang_ky_luu_hanh_thuoc: "drug_circulation_registration",
});

const HEADER_ALIASES = Object.freeze({
  product_id: "product_id",
  id: "product_id",
  sku: "product_id",
  ma_san_pham: "product_id",

  product_name: "product_name",
  name: "product_name",
  title: "product_name",
  ten_san_pham: "product_name",

  category: "category",
  product_category: "category",
  loai_san_pham: "category",
  nhom_san_pham: "category",

  device_class: "device_class",
  medical_device_class: "device_class",
  risk_class: "device_class",
  phan_loai_ttbyt: "device_class",
  nhom_ttbyt: "device_class",

  registration_number: "registration_number",
  notification_number: "registration_number",
  registration_no: "registration_number",
  circulation_number: "registration_number",
  so_cong_bo: "registration_number",
  so_dang_ky: "registration_number",
  so_luu_hanh: "registration_number",

  registration_type: "registration_type",
  dossier_type: "registration_type",
  loai_ho_so: "registration_type",

  registration_expiry_date: "registration_expiry_date",
  expiry_date: "registration_expiry_date",
  valid_until: "registration_expiry_date",
  ngay_het_han: "registration_expiry_date",

  ad_confirmation_number: "ad_confirmation_number",
  advertising_confirmation_number: "ad_confirmation_number",
  xnqc_number: "ad_confirmation_number",
  so_xac_nhan_quang_cao: "ad_confirmation_number",

  has_advertising: "has_advertising",
  is_advertised: "has_advertising",
  advertising: "has_advertising",
  co_quang_cao: "has_advertising",

  label_or_ad_copy: "label_or_ad_copy",
  ad_copy: "label_or_ad_copy",
  marketing_copy: "label_or_ad_copy",
  label_text: "label_or_ad_copy",
  noi_dung_quang_cao: "label_or_ad_copy",
  nhan_san_pham: "label_or_ad_copy",

  hs_code: "hs_code",
  hs: "hs_code",
  hscode: "hs_code",
  ma_hs: "hs_code",
  tariff_code: "hs_code",

  fta_claimed: "fta_claimed",
  fta: "fta_claimed",
  regime: "fta_claimed",
  tariff_regime: "fta_claimed",
  bieu_thue: "fta_claimed",

  origin_country: "origin_country",
  origin: "origin_country",
  xuat_xu: "origin_country",
  nuoc_xuat_xu: "origin_country",

  procedure_code: "procedure_code",
  tthc_code: "procedure_code",
  ma_tthc: "procedure_code",

  cited_doc_number: "cited_doc_number",
  citation: "cited_doc_number",
  van_ban_dan_chieu: "cited_doc_number",

  pharmacy_ecommerce: "pharmacy_ecommerce",
  online_pharmacy: "pharmacy_ecommerce",
  ecommerce_channel: "pharmacy_ecommerce",
  ban_thuoc_truc_tuyen: "pharmacy_ecommerce",

  prescription_drug: "prescription_drug",
  is_prescription: "prescription_drug",
  rx: "prescription_drug",
  thuoc_ke_don: "prescription_drug",

  as_of_date: "as_of_date",
  as_of: "as_of_date",
  audit_date: "as_of_date",
  ngay_kiem_tra: "as_of_date",
});

const KNOWN_CANONICAL_FIELDS = new Set(Object.values(HEADER_ALIASES));
const BENIGN_IGNORED_FIELDS = new Set(["stt", "note", "notes", "ghi_chu", "remark", "remarks"]);

function normalizeSlugKey(raw) {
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

function normalizeHeaderName(rawHeader) {
  const key = normalizeSlugKey(rawHeader);
  if (!key || FORBIDDEN_KEYS.has(key)) {
    return null;
  }
  return Object.hasOwn(HEADER_ALIASES, key) ? HEADER_ALIASES[key] : key;
}

export function normalizeProductCategory(rawCategory) {
  if (typeof rawCategory !== "string") return null;
  const slug = normalizeSlugKey(rawCategory);
  if (!slug || !Object.hasOwn(CATEGORY_ALIASES, slug)) {
    return null;
  }
  return CATEGORY_ALIASES[slug];
}

export function normalizeRegistrationType(rawType) {
  if (rawType === undefined || rawType === null || String(rawType).trim() === "") {
    return null;
  }
  const slug = normalizeSlugKey(rawType);
  if (!slug) return null;
  return Object.hasOwn(REGISTRATION_TYPE_ALIASES, slug)
    ? REGISTRATION_TYPE_ALIASES[slug]
    : slug;
}

export function normalizeDeviceClass(rawClass) {
  if (rawClass === undefined || rawClass === null) return null;
  const cleaned = String(rawClass)
    .trim()
    .toUpperCase()
    .replace(/^CLASS\s*/i, "")
    .replace(/^LO[AẠ]I\s*/i, "");
  return MEDICAL_DEVICE_CLASSES.includes(cleaned) ? cleaned : null;
}

export function parseOptionalBoolean(raw, fieldName, defaultValue = false) {
  if (raw === undefined || raw === null) return defaultValue;
  if (typeof raw === "boolean") return raw;
  const s = String(raw).trim().toLowerCase();
  if (!s) return defaultValue;
  if (["true", "1", "yes", "y", "co", "có"].includes(s)) return true;
  if (["false", "0", "no", "n", "khong", "không"].includes(s)) return false;
  throw new Error(
    `Invalid boolean value "${String(raw).trim()}" for field "${fieldName}" (expected true/false, yes/no, 1/0, or có/không).`,
  );
}

function cleanOptionalString(raw, fieldName = "field") {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      throw new Error(`Invalid non-finite number for "${fieldName}".`);
    }
    return String(raw);
  }
  if (typeof raw !== "string") {
    throw new Error(
      `Invalid value type "${typeof raw}" for "${fieldName}" (expected string or finite number).`,
    );
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Parse strict RFC 4180 CSV text into an array of `{ cells, startLine }` records
 * preserving exact 1-indexed physical source line numbers.
 */
const PLACEHOLDER_IDENTIFIER_SLUGS = new Set([
  "na",
  "n_a",
  "none",
  "null",
  "nil",
  "undefined",
  "tbd",
  "todo",
  "pending",
  "unknown",
  "chua_co",
  "khong_co",
  "dang_cho",
  "dang_lam",
  "cho_cap",
  "khong_ap_dung",
  "khong",
  "no",
]);

const PLACEHOLDER_PHRASE_RE =
  /(?:^|_)(?:dang_cho|cho_cap|chua_co|chua_duoc_cap|dang_xin_cap|dang_lam|khong_co|khong_ap_dung|pending|tbd|todo|unknown|placeholder|none|null)(?:_|$)/;

function cleanOptionalIdentifier(raw, fieldName) {
  const val = cleanOptionalString(raw, fieldName);
  if (!val) return null;
  if (/^[-–—_.\/\\0]+$/.test(val)) return null;
  // Real MOH/DOH registration, notification, self-declaration, circulation & XNQC numbers always contain digits
  if (!/\d/.test(val)) return null;
  const slug = normalizeSlugKey(val.replace(/\//g, "_"));
  if (!slug || PLACEHOLDER_IDENTIFIER_SLUGS.has(slug) || PLACEHOLDER_PHRASE_RE.test(slug)) {
    return null;
  }
  return val;
}

function parseCsvRowsWithLineNumbers(csvText, { maxRows = MAX_BATCH_PRODUCTS + 1 } = {}) {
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
      throw new Error(`CSV batch exceeds maximum limit of ${maxRows - 1} product rows.`);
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
          } else {
            field += ch;
          }
        } else if (ch === "\n") {
          currentLine += 1;
          field += ch;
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
        currentLine += 1;
        pushRow();
        continue;
      }
      if (ch === "\n") {
        row.push(field);
        field = "";
        fieldJustClosedQuote = false;
        currentLine += 1;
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
      row.push(field);
      field = "";
      currentLine += 1;
      pushRow();
      continue;
    }
    if (ch === "\n") {
      row.push(field);
      field = "";
      currentLine += 1;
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
 * Handles UTF-8 BOM, CRLF/LF, quoted fields, embedded commas/newlines, and `""` escapes.
 */
export function parseCsvRows(csvText, { maxRows = MAX_BATCH_PRODUCTS + 1 } = {}) {
  return parseCsvRowsWithLineNumbers(csvText, { maxRows }).map((r) => r.cells);
}

function normalizeRawProductRecord(rawObj, index, defaults = {}) {
  const mapped = Object.create(null);
  const unknownFields = [];
  for (const [rawKey, rawVal] of Object.entries(rawObj ?? {})) {
    const key = normalizeHeaderName(rawKey);
    if (!key) continue;
    if (!KNOWN_CANONICAL_FIELDS.has(key)) {
      if (!BENIGN_IGNORED_FIELDS.has(key)) {
        unknownFields.push(rawKey);
      }
      continue;
    }
    if (Object.hasOwn(mapped, key)) {
      throw new Error(
        `Duplicate canonical field "${key}" on product row ${index + 1} (conflicting key "${rawKey}").`,
      );
    }
    mapped[key] = rawVal;
  }

  const productId =
    cleanOptionalString(mapped.product_id, "product_id") ??
    `PROD-${String(index + 1).padStart(3, "0")}`;
  const rawCategory = cleanOptionalString(mapped.category, "category");
  const category = rawCategory ? normalizeProductCategory(rawCategory) : null;
  const rawDeviceClass = cleanOptionalString(mapped.device_class, "device_class");
  const deviceClass = rawDeviceClass ? normalizeDeviceClass(rawDeviceClass) : null;

  return {
    product_id: productId,
    product_name: cleanOptionalString(mapped.product_name, "product_name") ?? "",
    category,
    raw_category: rawCategory,
    device_class: deviceClass,
    raw_device_class: rawDeviceClass,
    registration_number: cleanOptionalIdentifier(mapped.registration_number, "registration_number"),
    registration_type: normalizeRegistrationType(
      cleanOptionalString(mapped.registration_type, "registration_type"),
    ),
    registration_expiry_date: cleanOptionalString(
      mapped.registration_expiry_date,
      "registration_expiry_date",
    ),
    ad_confirmation_number: cleanOptionalIdentifier(
      mapped.ad_confirmation_number,
      "ad_confirmation_number",
    ),
    has_advertising: parseOptionalBoolean(mapped.has_advertising, "has_advertising", null),
    label_or_ad_copy: cleanOptionalString(mapped.label_or_ad_copy, "label_or_ad_copy") ?? "",
    hs_code: cleanOptionalString(mapped.hs_code, "hs_code"),
    fta_claimed: cleanOptionalString(mapped.fta_claimed, "fta_claimed"),
    origin_country: cleanOptionalString(mapped.origin_country, "origin_country"),
    procedure_code: cleanOptionalString(mapped.procedure_code, "procedure_code"),
    cited_doc_number: cleanOptionalString(mapped.cited_doc_number, "cited_doc_number"),
    pharmacy_ecommerce: parseOptionalBoolean(mapped.pharmacy_ecommerce, "pharmacy_ecommerce", false),
    prescription_drug: parseOptionalBoolean(mapped.prescription_drug, "prescription_drug", null),
    explicit_as_of_date: cleanOptionalString(mapped.as_of_date, "as_of_date"),
    as_of_date:
      cleanOptionalString(mapped.as_of_date, "as_of_date") ?? defaults.defaultAsOfDate ?? null,
    row_number: index + 1,
    source_line: Number.isInteger(defaults.sourceLine) && defaults.sourceLine >= 1 ? defaults.sourceLine : 1,
    unknown_fields: unknownFields,
  };
}

/**
 * Parse a product dossiers CSV string into normalized product records.
 */
export function parseCsvProductDossiers(
  csvText,
  { defaultAsOfDate = null, maxRows = MAX_BATCH_PRODUCTS } = {},
) {
  const rowRecords = parseCsvRowsWithLineNumbers(csvText, { maxRows: maxRows + 1 });
  if (rowRecords.length < 2) {
    throw new Error("CSV product dossier feed must include a header row and at least one product row.");
  }

  const headers = rowRecords[0].cells.map((h) => normalizeHeaderName(h));
  const seenHeaders = new Set();
  for (const h of headers) {
    if (!h) continue;
    if (seenHeaders.has(h)) {
      throw new Error(`Malformed CSV header: duplicate canonical column "${h}".`);
    }
    seenHeaders.add(h);
  }
  if (!headers.includes("category")) {
    throw new Error('CSV header row is missing required "category" column.');
  }

  const products = [];
  for (let i = 1; i < rowRecords.length; i += 1) {
    const { cells: row, startLine } = rowRecords[i];
    if (row.every((cell) => String(cell ?? "").trim() === "")) {
      continue;
    }
    if (row.length !== headers.length) {
      throw new Error(
        `Malformed CSV at line ${startLine}: expected ${headers.length} columns but found ${row.length} (check for unquoted commas).`,
      );
    }
    const obj = Object.create(null);
    for (let col = 0; col < headers.length; col += 1) {
      const header = headers[col];
      if (!header) continue;
      obj[header] = row[col] ?? "";
    }
    products.push(
      normalizeRawProductRecord(obj, products.length, {
        defaultAsOfDate,
        sourceLine: startLine,
      }),
    );
  }

  if (products.length === 0) {
    throw new Error("CSV product dossier feed contains zero non-empty rows.");
  }

  return {
    source_format: "csv",
    batch_id: null,
    as_of_date: defaultAsOfDate,
    products,
  };
}

function findJsonProductLineNumber(rawJsonText, productId, startOffset = 0, fallbackLine = 1) {
  if (typeof rawJsonText !== "string" || productId === null || productId === undefined) {
    return { line: fallbackLine, nextOffset: startOffset };
  }
  const valueLiteral =
    typeof productId === "number" && Number.isFinite(productId)
      ? String(productId)
      : JSON.stringify(String(productId));
  const escapedVal = valueLiteral.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const keyValRe = new RegExp(
    `"(?:product_id|id|sku|ma_san_pham)"\\s*:\\s*${escapedVal}(?=[,\\s}\\n\\r])`,
  );
  const slice = rawJsonText.slice(startOffset);
  const m = keyValRe.exec(slice);
  if (!m) {
    return { line: fallbackLine, nextOffset: startOffset };
  }
  const absIdx = startOffset + m.index;
  let line = 1;
  for (let i = 0; i < absIdx; i += 1) {
    if (rawJsonText[i] === "\n") line += 1;
  }
  return { line, nextOffset: absIdx + m[0].length };
}

const KNOWN_JSON_ENVELOPE_KEYS = new Set([
  "batch_id",
  "dossier_batch_id",
  "id",
  "as_of_date",
  "as_of",
  "products",
  "dossiers",
  "items",
]);

/**
 * Parse a JSON product dossiers payload (string or parsed object/array).
 */
export function parseJsonProductDossiers(
  jsonInput,
  { defaultAsOfDate = null, explicitAsOfDate = null, maxRows = MAX_BATCH_PRODUCTS } = {},
) {
  let parsed = jsonInput;
  let cleanJsonText = null;
  if (typeof jsonInput === "string") {
    cleanJsonText = jsonInput.startsWith("\uFEFF") ? jsonInput.slice(1) : jsonInput;
    try {
      parsed = JSON.parse(cleanJsonText);
    } catch {
      throw new Error("Product dossier JSON input is not valid JSON.");
    }
  }

  let rawProducts;
  let batchId = null;
  let unknownEnvelopeFields = [];
  // Explicit caller date (e.g. CLI --as-of or HTTP ?as_of_date=) takes precedence over envelope date
  let batchAsOfDate = explicitAsOfDate ?? defaultAsOfDate;

  if (Array.isArray(parsed)) {
    rawProducts = parsed;
  } else if (parsed && typeof parsed === "object") {
    batchId = cleanOptionalString(parsed.batch_id ?? parsed.dossier_batch_id ?? parsed.id);
    const envelopeDate = cleanOptionalString(parsed.as_of_date ?? parsed.as_of);
    if (!explicitAsOfDate && envelopeDate) {
      batchAsOfDate = envelopeDate;
    }
    const presentListKeys = ["products", "dossiers", "items"].filter(
      (k) => Object.hasOwn(parsed, k) && parsed[k] !== undefined && parsed[k] !== null,
    );
    if (presentListKeys.length > 1) {
      throw new Error(
        `Ambiguous JSON envelope: multiple product list keys present (${presentListKeys.join(", ")}); specify only one.`,
      );
    }
    rawProducts = presentListKeys.length === 1 ? parsed[presentListKeys[0]] : null;
    if (!Array.isArray(rawProducts) && Object.hasOwn(parsed, "category")) {
      rawProducts = [parsed];
    } else if (Array.isArray(rawProducts)) {
      for (const rawKey of Object.keys(parsed)) {
        if (FORBIDDEN_KEYS.has(rawKey)) continue;
        if (!KNOWN_JSON_ENVELOPE_KEYS.has(rawKey)) {
          unknownEnvelopeFields.push(rawKey);
        }
      }
    }
  } else {
    throw new Error(
      "Product dossier JSON must be an array of products or an object containing products[].",
    );
  }

  if (!Array.isArray(rawProducts) || rawProducts.length === 0) {
    throw new Error("Product dossier JSON must contain at least one product record.");
  }
  if (rawProducts.length > maxRows) {
    throw new Error(`Product dossier batch exceeds maximum limit of ${maxRows} products.`);
  }

  let searchCursor = 0;
  const products = rawProducts.map((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`Product dossier item at index ${idx} must be a JSON object.`);
    }
    const candidateId = item.product_id ?? item.id ?? item.sku ?? item.ma_san_pham ?? null;
    const located = findJsonProductLineNumber(cleanJsonText, candidateId, searchCursor, 1);
    searchCursor = located.nextOffset;
    return normalizeRawProductRecord(item, idx, {
      defaultAsOfDate: batchAsOfDate,
      sourceLine: located.line,
    });
  });

  return {
    source_format: "json",
    batch_id: batchId,
    as_of_date: batchAsOfDate,
    unknown_envelope_fields: unknownEnvelopeFields,
    products,
  };
}

/**
 * Auto-detect (or explicitly select) CSV vs JSON product dossier feed parsing.
 */
export function parseProductDossierFeed(
  input,
  { format = "auto", defaultAsOfDate = null, explicitAsOfDate = null, maxRows = MAX_BATCH_PRODUCTS } = {},
) {
  if (format === "json" || (typeof input === "object" && input !== null)) {
    return parseJsonProductDossiers(input, { defaultAsOfDate, explicitAsOfDate, maxRows });
  }
  if (format === "csv") {
    return parseCsvProductDossiers(input, {
      defaultAsOfDate: explicitAsOfDate ?? defaultAsOfDate,
      maxRows,
    });
  }
  if (typeof input !== "string") {
    throw new Error("Product dossier input must be a CSV/JSON string or parsed JSON object.");
  }
  const trimmed = input.replace(/^\uFEFF/, "").trimStart();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return parseJsonProductDossiers(input, { defaultAsOfDate, explicitAsOfDate, maxRows });
  }
  return parseCsvProductDossiers(input, {
    defaultAsOfDate: explicitAsOfDate ?? defaultAsOfDate,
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
