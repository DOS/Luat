/**
 * Zero-dependency VNACCS / VCIS & Commercial Invoice CSV/JSON feed parser and
 * formula-injection-safe RFC 4180 CSV serializer.
 *
 * Supports:
 * - RFC 4180 CSV (UTF-8 BOM, CRLF/LF, quoted fields, embedded commas/newlines, `""` escapes)
 * - VNACCS / Commercial Invoice English & Vietnamese column aliases
 * - JSON arrays or envelope objects (`items`, `lines`, `shipments`)
 * - Prototype-pollution-safe key handling & bounded row counts (`MAX_BATCH_LINES`)
 * - CSV formula-injection neutralization on export (`neutralizeCsvFormula`)
 *
 * @license Apache-2.0
 */

import {
  MAX_BATCH_LINES,
  neutralizeCsvFormula,
} from "./security.mjs";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const HEADER_ALIASES = Object.freeze({
  line_id: "line_id",
  line: "line_id",
  item_no: "line_id",
  stt: "line_id",
  seq: "line_id",

  hs_code: "hs_code",
  hs: "hs_code",
  hscode: "hs_code",
  ma_hs: "hs_code",
  tariff_code: "hs_code",

  description: "description",
  goods_description: "description",
  product_name: "description",
  ten_hang: "description",
  mo_ta: "description",

  origin_country: "origin_country",
  origin: "origin_country",
  country_of_origin: "origin_country",
  nuoc_xuat_xu: "origin_country",
  xuat_xu: "origin_country",

  cif_value_usd: "cif_value_usd",
  cif_usd: "cif_value_usd",
  tri_gia_cif_usd: "cif_value_usd",

  cif_value_vnd: "cif_value_vnd",
  cif_vnd: "cif_value_vnd",
  tri_gia_cif_vnd: "cif_value_vnd",

  fx_rate_vnd: "fx_rate_vnd",
  exchange_rate_vnd: "fx_rate_vnd",
  exchange_rate: "fx_rate_vnd",
  ty_gia: "fx_rate_vnd",
  ty_gia_vnd: "fx_rate_vnd",

  fta_claimed: "fta_claimed",
  fta: "fta_claimed",
  regime: "fta_claimed",
  tariff_regime: "fta_claimed",
  bieu_thue: "fta_claimed",

  co_form: "co_form",
  co_type: "co_form",
  mau_co: "co_form",
  certificate_of_origin_form: "co_form",

  co_number: "co_number",
  co_no: "co_number",
  so_co: "co_number",
  co_ref: "co_number",

  declaration_date: "declaration_date",
  as_of: "declaration_date",
  as_of_date: "declaration_date",
  ngay_to_khai: "declaration_date",
  ngay_dang_ky: "declaration_date",

  procedure_code: "procedure_code",
  tthc_code: "procedure_code",
  ma_tthc: "procedure_code",

  cited_doc_number: "cited_doc_number",
  citation: "cited_doc_number",
  van_ban_dan_chieu: "cited_doc_number",

  sct_rate_pct: "sct_rate_pct",
  vat_rate_pct: "vat_rate_pct",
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
export function parseCsvRows(csvText, { maxRows = MAX_BATCH_LINES + 1 } = {}) {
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
    // Skip completely empty trailing lines
    if (row.length === 1 && row[0] === "" && rows.length > 0) {
      row = [];
      return;
    }
    rows.push(row);
    if (rows.length > maxRows) {
      throw new Error(`CSV batch exceeds maximum limit of ${maxRows - 1} shipment lines.`);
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

const VN_DOT_THOUSANDS_RE = /^-?[1-9]\d{0,2}(?:\.\d{3})+$/;

function parseOptionalNumber(raw, { rejectDotGroupedThousands = false } = {}) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : NaN;
  }
  const str = String(raw).trim();
  if (!str) return undefined;
  // Reject ambiguous Vietnamese dot-grouped thousands (e.g. "25.500", "500.000") on money/FX strings
  if (rejectDotGroupedThousands && VN_DOT_THOUSANDS_RE.test(str)) {
    return NaN;
  }
  // Reject comma-ambiguous or non-numeric strings unless strict decimal
  if (!/^-?\d+(?:\.\d+)?$/.test(str)) {
    return NaN;
  }
  return Number(str);
}

function cleanOptionalString(raw) {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeRawLineRecord(rawObj, index, defaults = {}) {
  const mapped = Object.create(null);
  for (const [rawKey, rawVal] of Object.entries(rawObj ?? {})) {
    const key = normalizeHeaderName(rawKey);
    if (!key) continue;
    if (Object.prototype.hasOwnProperty.call(mapped, key)) {
      throw new Error(
        `Duplicate canonical field "${key}" on shipment line ${index + 1} (conflicting key "${rawKey}").`,
      );
    }
    mapped[key] = rawVal;
  }

  const lineId = cleanOptionalString(mapped.line_id) ?? `LINE-${String(index + 1).padStart(3, "0")}`;
  const cifUsd = parseOptionalNumber(mapped.cif_value_usd, { rejectDotGroupedThousands: true });
  const cifVnd = parseOptionalNumber(mapped.cif_value_vnd, { rejectDotGroupedThousands: true });
  const fxRate = parseOptionalNumber(mapped.fx_rate_vnd, { rejectDotGroupedThousands: true });
  const sctOverride = parseOptionalNumber(mapped.sct_rate_pct);
  const vatOverride = parseOptionalNumber(mapped.vat_rate_pct);
  const explicitDate = cleanOptionalString(mapped.declaration_date);

  return {
    line_id: lineId,
    hs_code: cleanOptionalString(mapped.hs_code) ?? "",
    description: cleanOptionalString(mapped.description) ?? "",
    origin_country: cleanOptionalString(mapped.origin_country) ?? "",
    cif_value_usd: cifUsd,
    cif_value_vnd: cifVnd,
    fx_rate_vnd: fxRate !== undefined ? fxRate : defaults.defaultFxRateVnd,
    fx_rate_from_default: fxRate === undefined && Boolean(defaults.fxRateIsFallback),
    fta_claimed: cleanOptionalString(mapped.fta_claimed) ?? "MFN",
    co_form: cleanOptionalString(mapped.co_form),
    co_number: cleanOptionalString(mapped.co_number),
    declaration_date: explicitDate ?? defaults.defaultDeclarationDate ?? null,
    declaration_date_from_default: explicitDate === null && Boolean(defaults.declarationDateIsFallback),
    procedure_code: cleanOptionalString(mapped.procedure_code),
    cited_doc_number: cleanOptionalString(mapped.cited_doc_number),
    sct_rate_pct: sctOverride,
    vat_rate_pct: vatOverride,
  };
}

/**
 * Parse a VNACCS / Commercial Invoice CSV string into normalized shipment line items.
 */
export function parseCsvShipments(
  csvText,
  { defaultFxRateVnd = undefined, defaultDeclarationDate = null, maxRows = MAX_BATCH_LINES } = {},
) {
  const rows = parseCsvRows(csvText, { maxRows: maxRows + 1 });
  if (rows.length < 2) {
    throw new Error("CSV shipment feed must include a header row and at least one line item.");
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
  if (!headers.includes("hs_code")) {
    throw new Error('CSV header row is missing required "hs_code" column.');
  }

  const lines = [];
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (row.every((cell) => String(cell ?? "").trim() === "")) {
      continue;
    }
    if (row.length !== headers.length) {
      throw new Error(
        `Malformed CSV at row ${i + 1}: expected ${headers.length} columns but found ${row.length} (check for unquoted commas in numeric or text fields).`,
      );
    }
    const obj = Object.create(null);
    for (let col = 0; col < headers.length; col += 1) {
      const header = headers[col];
      if (!header) continue;
      obj[header] = row[col] ?? "";
    }
    lines.push(
      normalizeRawLineRecord(obj, lines.length, {
        defaultFxRateVnd,
        fxRateIsFallback: defaultFxRateVnd !== undefined,
        defaultDeclarationDate,
        declarationDateIsFallback: defaultDeclarationDate !== null,
      }),
    );
  }

  if (lines.length === 0) {
    throw new Error("CSV shipment feed contains zero non-empty shipment lines.");
  }

  return {
    source_format: "csv",
    declaration_id: null,
    lines,
  };
}

/**
 * Parse a JSON commercial invoice / VNACCS shipment payload (string or parsed object/array).
 */
export function parseJsonShipments(
  jsonInput,
  { defaultFxRateVnd = undefined, defaultDeclarationDate = null, maxRows = MAX_BATCH_LINES } = {},
) {
  let parsed = jsonInput;
  if (typeof jsonInput === "string") {
    try {
      parsed = JSON.parse(jsonInput);
    } catch {
      throw new Error("Shipment JSON input is not valid JSON.");
    }
  }

  let rawItems;
  let declarationId = null;
  let batchDeclarationDate = defaultDeclarationDate;
  let declarationDateIsFallback = defaultDeclarationDate !== null;
  let batchFxRate = defaultFxRateVnd;
  let fxRateIsFallback = defaultFxRateVnd !== undefined;

  if (Array.isArray(parsed)) {
    rawItems = parsed;
  } else if (parsed && typeof parsed === "object") {
    declarationId = cleanOptionalString(
      parsed.declaration_id ?? parsed.invoice_number ?? parsed.batch_id,
    );
    const envelopeDate = cleanOptionalString(
      parsed.declaration_date ?? parsed.as_of_date ?? parsed.as_of,
    );
    if (envelopeDate) {
      batchDeclarationDate = envelopeDate;
      declarationDateIsFallback = false;
    }

    const envelopeFx = parseOptionalNumber(parsed.fx_rate_vnd ?? parsed.exchange_rate_vnd, {
      rejectDotGroupedThousands: true,
    });
    if (envelopeFx !== undefined) {
      batchFxRate = envelopeFx;
      fxRateIsFallback = false;
    }

    rawItems = parsed.items ?? parsed.lines ?? parsed.shipments ?? null;
    if (!Array.isArray(rawItems) && Object.hasOwn(parsed, "hs_code")) {
      rawItems = [parsed];
    }
  } else {
    throw new Error("Shipment JSON must be an array of line items or an object containing items[].");
  }

  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new Error("Shipment JSON must contain at least one shipment line item.");
  }
  if (rawItems.length > maxRows) {
    throw new Error(`Shipment batch exceeds maximum limit of ${maxRows} lines.`);
  }

  const lines = rawItems.map((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`Shipment item at index ${idx} must be a JSON object.`);
    }
    return normalizeRawLineRecord(item, idx, {
      defaultFxRateVnd: batchFxRate,
      fxRateIsFallback,
      defaultDeclarationDate: batchDeclarationDate,
      declarationDateIsFallback,
    });
  });

  return {
    source_format: "json",
    declaration_id: declarationId,
    lines,
  };
}

/**
 * Auto-detect (or explicitly select) CSV vs JSON shipment feed parsing.
 */
export function parseShipmentFeed(
  input,
  {
    format = "auto",
    defaultFxRateVnd = undefined,
    defaultDeclarationDate = null,
    maxRows = MAX_BATCH_LINES,
  } = {},
) {
  if (format === "json" || (typeof input === "object" && input !== null)) {
    return parseJsonShipments(input, { defaultFxRateVnd, defaultDeclarationDate, maxRows });
  }
  if (format === "csv") {
    return parseCsvShipments(input, { defaultFxRateVnd, defaultDeclarationDate, maxRows });
  }
  if (typeof input !== "string") {
    throw new Error("Shipment input must be a CSV/JSON string or parsed JSON object.");
  }
  const trimmed = input.replace(/^\uFEFF/, "").trimStart();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return parseJsonShipments(input, { defaultFxRateVnd, defaultDeclarationDate, maxRows });
  }
  return parseCsvShipments(input, { defaultFxRateVnd, defaultDeclarationDate, maxRows });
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
