#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_RECORDS = 500;
const MAX_SUMMARY_ROWS = 100;
const REQUEST_TIMEOUT_MS = 30_000;

export const MST_REGEX = /^(?:\d{10}|\d{10}-\d{3}|\d{12})$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_FAIL_LEVELS = new Set(["medium", "high", "critical"]);
const ALLOWED_INVOICE_TYPES = new Set(["vat_einvoice", "sales_einvoice", "pos_cash_register"]);
const ALLOWED_ANNOTATION_PROPS = new Set([
  "file",
  "line",
  "endLine",
  "col",
  "endColumn",
  "title",
]);

const RISK_RANK = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

const CRITICAL_INVOICE_NOTICE_TYPES = new Set([
  "tax_high_risk_invoice",
  "tax_abandoned_address",
  "tax_status_03_ceased",
  "tax_invoice_suspension",
]);

const CRITICAL_TAX_STATUS_CODES = new Set(["01", "03", "06"]);

const NON_ADVERSE_NOTICE_TYPES = new Set(["tax_invoice_suspension_lifted"]);

const KNOWN_BUSINESS_OVERALL_STATUSES = new Set([
  "no_adverse_record",
  "tax_status_abnormal",
  "status_unverified",
  "adverse_bulletin_recorded",
  "not_found",
]);

const KNOWN_INVOICE_VERDICTS = new Set([
  "no_notice_recorded_verify_directly",
  "issued_before_notice",
  "issued_during_adverse_notice_window",
  "seller_status_abnormal_date_unknown",
  "seller_status_unverified",
  "seller_not_found",
  "verification_required_unapproved_rule",
]);

/**
 * Redacts API keys, Bearer tokens, and webhook secrets from log/summary strings.
 */
export function redactSecrets(text, extraSecrets = []) {
  const literals = Array.from(
    new Set(
      extraSecrets
        .flatMap((v) => (typeof v === "string" && v ? [v, v.trim()] : []))
        .filter((v) => v.length >= 4)
    )
  ).sort((a, b) => b.length - a.length);

  let out = String(text ?? "")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/whsec_[A-Za-z0-9_.-]+/g, "whsec_[REDACTED]");

  for (const secret of literals) {
    out = out.replaceAll(secret, "[REDACTED]");
  }
  return out;
}

/**
 * Escapes GitHub Actions workflow command property values (`%`, CR, LF, `:`, `,`).
 */
export function escapeAnnotationProperty(value) {
  return String(value ?? "")
    .replace(/%/g, "%25")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A")
    .replace(/:/g, "%3A")
    .replace(/,/g, "%2C");
}

/**
 * Escapes GitHub Actions workflow command message data (`%`, CR, LF).
 */
export function escapeAnnotationData(value) {
  return String(value ?? "")
    .replace(/%/g, "%25")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A");
}

/**
 * Formats a GitHub Actions workflow command (`::error`, `::warning`, `::notice`).
 */
export function formatAnnotation(level, message, props = {}) {
  const propPairs = [];
  for (const [key, val] of Object.entries(props)) {
    if (!ALLOWED_ANNOTATION_PROPS.has(key) || val === undefined || val === null || val === "") {
      continue;
    }
    propPairs.push(`${key}=${escapeAnnotationProperty(val)}`);
  }
  const propsStr = propPairs.length > 0 ? ` ${propPairs.join(",")}` : "";
  return `::${level}${propsStr}::${escapeAnnotationData(message)}`;
}

function sanitizeSingleLineError(text, extraSecrets = []) {
  return redactSecrets(String(text ?? ""), extraSecrets)
    .replace(/[\r\n]+/g, " ")
    .trim();
}

function escapeMarkdownCell(value) {
  return String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\|/g, "\\|")
    .replace(/`/g, "\\`")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .trim();
}

export function isValidMst(raw) {
  return typeof raw === "string" && MST_REGEX.test(raw.trim());
}

export function isValidIsoDate(raw) {
  if (typeof raw !== "string" || !ISO_DATE_RE.test(raw)) {
    return false;
  }
  const [yRaw, mRaw, dRaw] = raw.split("-");
  const year = Number(yRaw);
  const month = Number(mRaw);
  const day = Number(dRaw);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Allows HTTPS or local loopback HTTP URLs without embedded credentials.
 */
export function isAllowedEndpointUrl(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return false;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return false;
  }
  if (parsed.protocol === "https:") {
    return true;
  }
  if (parsed.protocol === "http:") {
    const host = parsed.hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  }
  return false;
}

function getInputEnv(env, name) {
  const upperUnderscore = `INPUT_${name.toUpperCase().replace(/-/g, "_")}`;
  const upperHyphen = `INPUT_${name.toUpperCase()}`;
  return env[upperUnderscore] ?? env[upperHyphen];
}

function parseBooleanInput(raw, defaultValue, inputName) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return defaultValue;
  }
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  throw new Error(
    `Invalid boolean value for '${inputName}': expected "true" or "false", got "${raw}".`
  );
}

/**
 * Parses and validates action inputs from `INPUT_*` environment variables.
 */
export function parseActionInputs(env = process.env) {
  const manifestPath = (getInputEnv(env, "manifest-path") ?? "").trim();
  const taxIdsRaw = (getInputEnv(env, "tax-ids") ?? "").trim();
  const failOnLevel = (getInputEnv(env, "fail-on-level") ?? "high").trim().toLowerCase() || "high";
  const apiKey = (getInputEnv(env, "api-key") ?? "").trim();
  const rawBaseUrl = (getInputEnv(env, "base-url") ?? "").trim() || DEFAULT_BASE_URL;
  const summary = parseBooleanInput(getInputEnv(env, "summary"), true, "summary");
  const requireLive = parseBooleanInput(getInputEnv(env, "require-live"), false, "require-live");

  if (!manifestPath && !taxIdsRaw) {
    throw new Error(
      "At least one of 'manifest-path' or 'tax-ids' must be provided."
    );
  }

  if (!ALLOWED_FAIL_LEVELS.has(failOnLevel)) {
    throw new Error(
      `Invalid 'fail-on-level': expected "medium", "high", or "critical", got "${failOnLevel}".`
    );
  }

  if (!isAllowedEndpointUrl(rawBaseUrl)) {
    throw new Error(
      "Invalid 'base-url': must use https:// or local loopback http://127.0.0.1 / http://localhost / http://[::1] without embedded credentials."
    );
  }

  if (requireLive && !apiKey) {
    throw new Error(
      "Input 'require-live' is true, but 'api-key' was not provided. Failing closed without running offline fallback."
    );
  }

  return {
    manifestPath: manifestPath || undefined,
    taxIdsRaw: taxIdsRaw || undefined,
    failOnLevel,
    apiKey: apiKey || undefined,
    baseUrl: rawBaseUrl.replace(/\/+$/, ""),
    summary,
    requireLive,
  };
}

function isWithinWorkspace(workspaceRoot, targetPath) {
  const rel = relative(workspaceRoot, targetPath);
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\") && !isAbsolute(rel))
  );
}

function resolveWithExistingAncestor(targetPath) {
  const missingSegments = [];
  let cursor = resolve(targetPath);
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) {
      return resolve(targetPath);
    }
    missingSegments.unshift(relative(parent, cursor));
    cursor = parent;
  }
  const realBase = realpathSync(cursor);
  return missingSegments.length > 0 ? join(realBase, ...missingSegments) : realBase;
}

/**
 * Safely resolves a single manifest file inside the workspace root, blocking
 * `..` traversal, out-of-workspace absolute paths, and escaping symlinks.
 */
export function resolveWorkspaceManifestPath(rawPath, workspaceDir) {
  const workspaceRoot = realpathSync(resolve(workspaceDir));
  const trimmed = String(rawPath ?? "").trim();

  if (!trimmed || trimmed.includes("\0") || trimmed === "-") {
    throw new Error(`Invalid 'manifest-path' "${trimmed}": must be a workspace file path.`);
  }

  const posixRaw = trimmed.replace(/\\/g, "/");
  if (posixRaw.split("/").includes("..")) {
    throw new Error(
      `Path traversal blocked for "${trimmed}": '..' segments are disallowed.`
    );
  }

  let candidateAbs;
  if (isAbsolute(trimmed) || posixRaw.startsWith("/") || /^[A-Za-z]:/.test(trimmed)) {
    candidateAbs = resolveWithExistingAncestor(trimmed);
  } else {
    candidateAbs = resolve(workspaceRoot, posixRaw);
  }

  if (!isWithinWorkspace(workspaceRoot, candidateAbs) || candidateAbs === workspaceRoot) {
    throw new Error(
      `Path traversal blocked for "${trimmed}": path resolves outside workspace root.`
    );
  }

  if (!existsSync(candidateAbs)) {
    throw new Error(`Manifest file not found in workspace: "${trimmed}".`);
  }

  const realTarget = realpathSync(candidateAbs);
  if (!isWithinWorkspace(workspaceRoot, realTarget) || realTarget === workspaceRoot) {
    throw new Error(
      `Path traversal blocked for "${trimmed}": symlink resolves outside workspace root.`
    );
  }

  const stat = statSync(realTarget);
  if (!stat.isFile()) {
    throw new Error(`Manifest path "${trimmed}" is not a regular file.`);
  }
  if (stat.size > MAX_MANIFEST_BYTES) {
    throw new Error(
      `Manifest file "${trimmed}" exceeds maximum size of ${MAX_MANIFEST_BYTES} bytes.`
    );
  }

  const relPath = relative(workspaceRoot, realTarget).replace(/\\/g, "/");
  return { workspaceRoot, absPath: realTarget, relPath };
}

/**
 * RFC-4180 CSV parser supporting quoted values, escaped double-quotes, and CRLF/LF.
 */
export function parseCsvRowsWithLineNumbers(rawContent) {
  const text = String(rawContent ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let lineNum = 1;
  let rowStartLine = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\r") {
          if (text[i + 1] === "\n") i += 1;
          lineNum += 1;
          field += "\n";
        } else if (ch === "\n") {
          lineNum += 1;
          field += ch;
        } else {
          field += ch;
        }
      }
      continue;
    }

    if (ch === '"') {
      if (field.length > 0) {
        throw new Error(`Malformed CSV at line ${lineNum}: unexpected quote character inside unquoted field.`);
      }
      inQuotes = true;
      continue;
    }
    if (ch === ",") {
      row.push(field);
      field = "";
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim().length > 0)) {
        rows.push({ line: rowStartLine, cells: row });
      }
      row = [];
      lineNum += 1;
      rowStartLine = lineNum;
      continue;
    }
    field += ch;
  }

  if (inQuotes) {
    throw new Error(`Malformed CSV at line ${rowStartLine}: unterminated quoted field.`);
  }

  row.push(field);
  if (row.some((cell) => cell.trim().length > 0)) {
    rows.push({ line: rowStartLine, cells: row });
  }

  return rows;
}

export function parseCsvRows(rawContent) {
  return parseCsvRowsWithLineNumbers(rawContent).map((r) => r.cells);
}

function parseOptionalNumber(raw, fieldName, recordDesc) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return undefined;
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(
      `Invalid '${fieldName}' for ${recordDesc}: expected a non-negative number, got "${raw}".`
    );
  }
  return num;
}

function normalizeRecordObject(obj, source, rowNumber, options = {}) {
  const forceInvoice = Boolean(options.forceInvoice);
  if (typeof obj === "string") {
    if (forceInvoice) {
      throw new Error(
        `Missing 'invoice_date' for invoice record at ${source} row ${rowNumber} (MST "${obj.trim() || "<empty>"}"): YYYY-MM-DD is required for /risk/invoice-check.`
      );
    }
    return {
      source,
      row: rowNumber,
      taxCode: obj.trim(),
      label: undefined,
      isInvoice: false,
      invoiceDate: undefined,
      invoiceNumber: undefined,
      invoiceSymbol: undefined,
      invoiceAmountVnd: undefined,
      sameDayTotalVnd: undefined,
      invoiceType: undefined,
    };
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new Error(`Invalid manifest entry at ${source} row ${rowNumber}: expected object or MST string.`);
  }

  const taxCode = String(
    obj.tax_code ?? obj.taxCode ?? obj.taxcode ?? obj.mst ?? obj.tax_id ?? obj.taxId ?? obj.taxid ?? ""
  ).trim();
  const labelRaw =
    obj.name ?? obj.vendor_name ?? obj.vendorName ?? obj.vendorname ?? obj.label ?? "";
  const label = String(labelRaw).trim() || undefined;

  const invoiceDateRaw = String(
    obj.invoice_date ?? obj.invoiceDate ?? obj.invoicedate ?? ""
  ).trim();
  const invoiceNumberRaw = String(
    obj.invoice_number ?? obj.invoiceNumber ?? obj.invoicenumber ?? ""
  ).trim();
  const invoiceSymbolRaw = String(
    obj.invoice_symbol ?? obj.invoiceSymbol ?? obj.invoicesymbol ?? ""
  ).trim();
  const invoiceTypeRaw = String(
    obj.invoice_type ?? obj.invoiceType ?? obj.invoicetype ?? ""
  ).trim();

  const isInvoice = forceInvoice || Boolean(invoiceDateRaw || invoiceNumberRaw || invoiceSymbolRaw);
  const recordDesc = `${source} row ${rowNumber} (MST "${taxCode || "<empty>"}")`;

  const invoiceAmountVnd = parseOptionalNumber(
    obj.invoice_amount_vnd ??
      obj.invoiceAmountVnd ??
      obj.invoiceamountvnd ??
      obj.amount_vnd ??
      obj.amountVnd ??
      obj.amountvnd,
    "invoice_amount_vnd",
    recordDesc
  );
  const sameDayTotalVnd = parseOptionalNumber(
    obj.same_day_total_vnd ?? obj.sameDayTotalVnd ?? obj.samedaytotalvnd,
    "same_day_total_vnd",
    recordDesc
  );

  if (invoiceTypeRaw && !ALLOWED_INVOICE_TYPES.has(invoiceTypeRaw)) {
    throw new Error(
      `Invalid 'invoice_type' for ${recordDesc}: expected one of ${Array.from(ALLOWED_INVOICE_TYPES).join(", ")}, got "${invoiceTypeRaw}".`
    );
  }

  if (isInvoice) {
    if (!invoiceDateRaw) {
      throw new Error(
        `Missing 'invoice_date' for invoice record at ${recordDesc}: YYYY-MM-DD is required for /risk/invoice-check.`
      );
    }
    if (!isValidIsoDate(invoiceDateRaw)) {
      throw new Error(
        `Invalid 'invoice_date' for ${recordDesc}: expected YYYY-MM-DD, got "${invoiceDateRaw}".`
      );
    }
  }

  return {
    source,
    row: rowNumber,
    taxCode,
    label,
    isInvoice,
    invoiceDate: invoiceDateRaw || undefined,
    invoiceNumber: invoiceNumberRaw || undefined,
    invoiceSymbol: invoiceSymbolRaw || undefined,
    invoiceAmountVnd,
    sameDayTotalVnd,
    invoiceType: invoiceTypeRaw || undefined,
  };
}

/**
 * Parses inline `tax-ids` (newline, comma, or semicolon separated).
 */
export function parseInlineTaxIds(raw) {
  const tokens = String(raw ?? "")
    .split(/[\r\n,;]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

  return tokens.map((taxCode, idx) => ({
    source: "tax-ids",
    row: idx + 1,
    taxCode,
    label: undefined,
    isInvoice: false,
    invoiceDate: undefined,
    invoiceNumber: undefined,
    invoiceSymbol: undefined,
    invoiceAmountVnd: undefined,
    sameDayTotalVnd: undefined,
    invoiceType: undefined,
  }));
}

/**
 * Parses a JSON or CSV manifest file into normalized vendor/invoice records.
 */
export function parseManifestContent(content, relPath) {
  const trimmed = String(content ?? "").replace(/^\uFEFF/, "").trim();
  if (!trimmed) {
    throw new Error(`Manifest file "${relPath}" is empty.`);
  }

  const ext = extname(relPath).toLowerCase();
  const looksJson = ext === ".json" || trimmed.startsWith("[") || trimmed.startsWith("{");

  if (looksJson) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      throw new Error(
        `Failed to parse JSON manifest "${relPath}": ${err instanceof Error ? err.message : String(err)}`
      );
    }

    let rawEntries = [];
    if (Array.isArray(parsed)) {
      rawEntries = parsed.map((entry) => ({ entry, forceInvoice: false }));
    } else if (parsed && typeof parsed === "object") {
      const arrays = [
        ...(Array.isArray(parsed.vendors)
          ? parsed.vendors.map((entry) => ({ entry, forceInvoice: false }))
          : []),
        ...(Array.isArray(parsed.invoices)
          ? parsed.invoices.map((entry) => ({ entry, forceInvoice: true }))
          : []),
        ...(Array.isArray(parsed.items)
          ? parsed.items.map((entry) => ({ entry, forceInvoice: false }))
          : []),
        ...(Array.isArray(parsed.records)
          ? parsed.records.map((entry) => ({ entry, forceInvoice: false }))
          : []),
      ];
      if (arrays.length === 0) {
        throw new Error(
          `JSON manifest "${relPath}" must be an array or an object containing 'vendors', 'invoices', 'items', or 'records'.`
        );
      }
      rawEntries = arrays;
    } else {
      throw new Error(`JSON manifest "${relPath}" must contain a JSON array or object.`);
    }

    if (rawEntries.length === 0) {
      throw new Error(`JSON manifest "${relPath}" contains no vendor or invoice records.`);
    }

    return rawEntries.map(({ entry, forceInvoice }, idx) =>
      normalizeRecordObject(entry, relPath, idx + 1, { forceInvoice })
    );
  }

  const rows = parseCsvRowsWithLineNumbers(trimmed);
  if (rows.length < 2) {
    throw new Error(
      `CSV manifest "${relPath}" must include a header row and at least one data row.`
    );
  }

  const headers = rows[0].cells.map((h) =>
    h
      .trim()
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .toLowerCase()
      .replace(/[\s-]+/g, "_")
  );
  const hasTaxCol = headers.some((h) =>
    ["tax_code", "taxcode", "mst", "tax_id", "taxid"].includes(h)
  );
  if (!hasTaxCol) {
    throw new Error(
      `CSV manifest "${relPath}" is missing a tax ID column (expected 'tax_code', 'mst', or 'tax_id').`
    );
  }

  const records = [];
  for (let r = 1; r < rows.length; r++) {
    const { line, cells } = rows[r];
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (!key) continue;
      obj[key] = (cells[c] ?? "").trim();
    }
    records.push(normalizeRecordObject(obj, relPath, line));
  }

  return records;
}

function higherRiskLevel(a, b) {
  return (RISK_RANK[a] ?? 0) >= (RISK_RANK[b] ?? 0) ? a : b;
}

function parseExplicitRiskLevel(value) {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized in RISK_RANK) {
    return normalized;
  }
  return undefined;
}

/**
 * Classifies a `POST /risk/lookup` (`CheckBusinessRiskResponse`) payload into
 * `low` | `medium` | `high` | `critical`.
 */
export function classifyBusinessRisk(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Upstream /risk/lookup returned a non-object JSON payload.");
  }

  let level = "low";
  const details = [];

  const explicit = parseExplicitRiskLevel(payload.risk_level);
  if (explicit) {
    level = higherRiskLevel(level, explicit);
  }

  const overallStatusRaw = typeof payload.overall_status === "string" ? payload.overall_status.trim() : "";
  if (!overallStatusRaw && !explicit) {
    throw new Error("Upstream /risk/lookup payload is missing required 'overall_status'.");
  }
  const overallStatus = overallStatusRaw || "unknown";
  if (overallStatusRaw && !KNOWN_BUSINESS_OVERALL_STATUSES.has(overallStatusRaw) && !explicit) {
    throw new Error(`Upstream /risk/lookup returned unrecognized 'overall_status': "${overallStatusRaw}".`);
  }

  const profile = payload.entity_profile && typeof payload.entity_profile === "object" ? payload.entity_profile : {};
  const taxStatusCode = String(profile.tax_status_code ?? "");
  const confirmedSignals = Array.isArray(payload.confirmed_signals)
    ? payload.confirmed_signals
    : [];
  const upcomingNotices = Array.isArray(payload.upcoming_notices)
    ? payload.upcoming_notices
    : [];

  const activeSignals = confirmedSignals.filter((s) => s && s.is_active !== false);

  if (CRITICAL_TAX_STATUS_CODES.has(taxStatusCode)) {
    level = higherRiskLevel(level, "critical");
    details.push(`tax_status_code=${taxStatusCode}`);
  }

  for (const sig of activeSignals) {
    const noticeType = String(sig.notice_type ?? "");
    if (NON_ADVERSE_NOTICE_TYPES.has(noticeType)) {
      details.push(noticeType);
      continue;
    }
    if (CRITICAL_INVOICE_NOTICE_TYPES.has(noticeType)) {
      level = higherRiskLevel(level, "critical");
    } else if (noticeType) {
      level = higherRiskLevel(level, "high");
    }
    if (noticeType) {
      details.push(noticeType);
    }
  }

  if (overallStatus === "adverse_bulletin_recorded" || overallStatus === "tax_status_abnormal") {
    level = higherRiskLevel(level, "high");
  } else if (overallStatus === "status_unverified" || overallStatus === "not_found") {
    level = higherRiskLevel(level, "medium");
  }

  if (upcomingNotices.length > 0) {
    level = higherRiskLevel(level, "medium");
    details.push(`${upcomingNotices.length} upcoming notice(s)`);
  }

  if (profile.degraded === true) {
    level = higherRiskLevel(level, "medium");
    details.push("degraded lookup");
  }

  const detailStr =
    details.length > 0
      ? details.join("; ")
      : profile.tax_status_verbatim || profile.official_name || overallStatus;

  return {
    riskLevel: level,
    status: overallStatus,
    officialName: typeof profile.official_name === "string" ? profile.official_name : undefined,
    detail: String(detailStr),
  };
}

/**
 * Classifies a `POST /risk/invoice-check` (`CheckInvoiceVendorRiskResponse`) payload into
 * `low` | `medium` | `high` | `critical`.
 */
export function classifyInvoiceRisk(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Upstream /risk/invoice-check returned a non-object JSON payload.");
  }

  let level = "low";
  const details = [];

  const explicit = parseExplicitRiskLevel(payload.risk_level);
  if (explicit) {
    level = higherRiskLevel(level, explicit);
  }

  const verdictRaw = typeof payload.temporal_verdict === "string" ? payload.temporal_verdict.trim() : "";
  if (!verdictRaw && !explicit) {
    throw new Error("Upstream /risk/invoice-check payload is missing required 'temporal_verdict'.");
  }
  const verdict = verdictRaw || "unknown";
  if (verdictRaw && !KNOWN_INVOICE_VERDICTS.has(verdictRaw) && !explicit) {
    throw new Error(`Upstream /risk/invoice-check returned unrecognized 'temporal_verdict': "${verdictRaw}".`);
  }

  const triggeringNotices = Array.isArray(payload.triggering_notices)
    ? payload.triggering_notices
    : [];
  const warnings = Array.isArray(payload.warnings) ? payload.warnings : [];

  if (verdict === "issued_during_adverse_notice_window") {
    level = higherRiskLevel(level, "critical");
  } else if (
    verdict === "seller_status_abnormal_date_unknown" ||
    verdict === "seller_not_found"
  ) {
    level = higherRiskLevel(level, "high");
  } else if (
    verdict === "issued_before_notice" ||
    verdict === "seller_status_unverified" ||
    verdict === "verification_required_unapproved_rule"
  ) {
    level = higherRiskLevel(level, "medium");
  }

  for (const sig of triggeringNotices) {
    const noticeType = String(sig?.notice_type ?? "");
    if (NON_ADVERSE_NOTICE_TYPES.has(noticeType)) {
      details.push(noticeType);
      continue;
    }
    if (CRITICAL_INVOICE_NOTICE_TYPES.has(noticeType)) {
      level = higherRiskLevel(level, "critical");
    } else if (noticeType) {
      level = higherRiskLevel(level, "high");
    }
    if (noticeType) {
      details.push(noticeType);
    }
  }

  let officialName;
  if (payload.business_risk_summary && typeof payload.business_risk_summary === "object") {
    const profile = payload.business_risk_summary.entity_profile;
    if (profile && typeof profile.official_name === "string") {
      officialName = profile.official_name;
    }
    // Preserve point-in-time temporal verdicts: do not let current seller status override
    // invoices issued before an adverse notice or when no adverse notice was recorded.
    const preservePointInTime =
      verdict === "issued_before_notice" ||
      verdict === "no_notice_recorded_verify_directly";
    if (!preservePointInTime) {
      const biz = classifyBusinessRisk(payload.business_risk_summary);
      level = higherRiskLevel(level, biz.riskLevel);
    }
  }

  if (warnings.length > 0) {
    level = higherRiskLevel(level, "medium");
    details.push(warnings.join("; "));
  }

  if (payload.applicable_regime?.cashless_proof_required === "mandatory") {
    details.push("cashless proof mandatory");
  }

  return {
    riskLevel: level,
    status: verdict,
    officialName,
    detail: details.length > 0 ? details.join("; ") : verdict,
  };
}

async function readBoundedResponseText(response, maxBytes, endpoint, taxCode) {
  const contentLength = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error(
      `Upstream ${endpoint} response for MST "${taxCode}" exceeded maximum size of ${maxBytes} bytes.`
    );
  }
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error(
        `Upstream ${endpoint} response for MST "${taxCode}" exceeded maximum size of ${maxBytes} bytes.`
      );
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(
          `Upstream ${endpoint} response for MST "${taxCode}" exceeded maximum size of ${maxBytes} bytes.`
        );
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

async function callRiskApi({ baseUrl, apiKey, record, fetchImpl }) {
  const endpoint = record.isInvoice ? "/risk/invoice-check" : "/risk/lookup";
  const url = `${baseUrl}${endpoint}`;

  const body = record.isInvoice
    ? {
        tax_code: record.taxCode,
        invoice_date: record.invoiceDate,
        ...(record.invoiceAmountVnd !== undefined
          ? { invoice_amount_vnd: record.invoiceAmountVnd }
          : {}),
        ...(record.sameDayTotalVnd !== undefined
          ? { same_day_total_vnd: record.sameDayTotalVnd }
          : {}),
        ...(record.invoiceType ? { invoice_type: record.invoiceType } : {}),
      }
    : {
        tax_code: record.taxCode,
      };

  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": "dos-vendor-risk-gate-action/0.18.0",
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(
      `Upstream request to ${endpoint} failed for MST "${record.taxCode}": ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  const rawText = await readBoundedResponseText(
    response,
    MAX_RESPONSE_BYTES,
    endpoint,
    record.taxCode
  );
  if (!response.ok) {
    const snippet = rawText.replace(/[\r\n]+/g, " ").slice(0, 300).trim();
    throw new Error(
      `Upstream ${endpoint} returned HTTP ${response.status} for MST "${record.taxCode}"${
        snippet ? `: ${snippet}` : ""
      }`
    );
  }

  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch (err) {
    throw new Error(
      `Upstream ${endpoint} returned invalid JSON for MST "${record.taxCode}": ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  return record.isInvoice ? classifyInvoiceRisk(payload) : classifyBusinessRisk(payload);
}

/**
 * Renders a Markdown compliance summary table for `$GITHUB_STEP_SUMMARY`.
 */
export function renderStepSummary({
  mode,
  failOnLevel,
  results,
  checked,
  flagged,
  highRisk,
  passed,
  fatalError,
}) {
  const modeLabel =
    mode === "offline"
      ? "Offline MST syntax validation"
      : "Live DOS Legal Core API risk verification";
  const lines = [
    "### DOS Vendor & Invoice Risk Gate",
    "",
    `- **Mode:** ${modeLabel}`,
    `- **Fail threshold:** \`${failOnLevel}\``,
    `- **Result:** ${passed ? "**PASS**" : "**FAIL**"}`,
    `- **Checked:** ${checked} | **Flagged:** ${flagged} | **High-Risk:** ${highRisk}`,
    "",
  ];

  if (fatalError) {
    lines.push(`> **Error:** ${escapeMarkdownCell(fatalError)}`, "");
  }

  if (results.length === 0) {
    lines.push("_No vendor or invoice records were evaluated._", "");
    return lines.join("\n");
  }

  lines.push("| Tax ID (MST) | Vendor / Ref | Type | Risk Level | Status / Verdict | Detail |");
  lines.push("| --- | --- | --- | --- | --- | --- |");

  const displayed = results.slice(0, MAX_SUMMARY_ROWS);
  for (const item of displayed) {
    const refParts = [];
    if (item.label) refParts.push(item.label);
    else if (item.officialName) refParts.push(item.officialName);
    if (item.invoiceSymbol || item.invoiceNumber) {
      refParts.push([item.invoiceSymbol, item.invoiceNumber].filter(Boolean).join("/"));
    }
    if (item.invoiceDate) {
      refParts.push(item.invoiceDate);
    }
    const refDisplay = refParts.length > 0 ? refParts.join(" · ") : "—";

    lines.push(
      `| \`${escapeMarkdownCell(item.taxCode || "<empty>")}\` | ${escapeMarkdownCell(refDisplay)} | ${item.isInvoice ? "Invoice" : "Vendor"} | **${escapeMarkdownCell(item.riskLevel.toUpperCase())}** | ${escapeMarkdownCell(item.status)} | ${escapeMarkdownCell(item.detail)} |`
    );
  }

  if (results.length > MAX_SUMMARY_ROWS) {
    lines.push("", `_Showing first ${MAX_SUMMARY_ROWS} of ${results.length} records._`);
  }
  lines.push("");
  return lines.join("\n");
}

function writeGithubOutputs(outputFile, outputs) {
  if (!outputFile) return;
  const payload = [
    `checked=${outputs.checked}`,
    `flagged=${outputs.flagged}`,
    `high-risk=${outputs.highRisk}`,
    `passed=${outputs.passed ? "true" : "false"}`,
    "",
  ].join("\n");
  appendFileSync(outputFile, payload, "utf8");
}

function writeGithubSummary(summaryFile, markdown) {
  if (!summaryFile) return;
  appendFileSync(summaryFile, markdown, "utf8");
}

/**
 * Executes the vendor-risk-gate GitHub Action workflow.
 */
export async function runAction(options = {}) {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const stdout = options.stdout ?? ((line) => console.log(line));
  const stderr = options.stderr ?? ((line) => console.error(line));
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  const secretList = [
    getInputEnv(env, "api-key"),
    env.DOS_API_KEY,
    env.DOS_LEGAL_WEBHOOK_SECRET,
  ].filter((v) => typeof v === "string" && v.trim().length > 0);

  const logOut = (line) => stdout(redactSecrets(line, secretList));
  const logErr = (line) => stderr(sanitizeSingleLineError(line, secretList));

  let inputs;
  let offline = !((getInputEnv(env, "api-key") ?? "").trim());
  let failOnLevel = "high";
  let summaryEnabled = true;
  try {
    summaryEnabled = parseBooleanInput(getInputEnv(env, "summary"), true, "summary");
  } catch {
    summaryEnabled = true;
  }

  const results = [];
  let counts = { checked: 0, flagged: 0, highRisk: 0, passed: false };
  let exitCode = 1;
  let fatalError = null;

  try {
    try {
      inputs = parseActionInputs(env);
      summaryEnabled = inputs.summary;
      offline = !inputs.apiKey;
      failOnLevel = inputs.failOnLevel;
    } catch (err) {
      const msg = sanitizeSingleLineError(
        err instanceof Error ? err.message : String(err),
        secretList
      );
      fatalError = msg;
      logOut(formatAnnotation("error", msg, { title: "Vendor Risk Gate Configuration Error" }));
      logErr(msg);
      return { exitCode: 1, ...counts };
    }

    const records = [];
    try {
      if (inputs.manifestPath) {
        const workspaceDir = env.GITHUB_WORKSPACE?.trim() || cwd;
        const resolved = resolveWorkspaceManifestPath(inputs.manifestPath, workspaceDir);
        const content = readFileSync(resolved.absPath, "utf8");
        records.push(...parseManifestContent(content, resolved.relPath));
      }
      if (inputs.taxIdsRaw) {
        records.push(...parseInlineTaxIds(inputs.taxIdsRaw));
      }
      if (records.length === 0) {
        throw new Error("No vendor or invoice records found in inputs.");
      }
      if (records.length > MAX_RECORDS) {
        throw new Error(
          `Input contains ${records.length} records, exceeding the maximum of ${MAX_RECORDS} records per run.`
        );
      }
    } catch (err) {
      const msg = sanitizeSingleLineError(
        err instanceof Error ? err.message : String(err),
        secretList
      );
      fatalError = msg;
      logOut(formatAnnotation("error", msg, { title: "Vendor Risk Gate Input Error" }));
      logErr(msg);
      return { exitCode: 1, ...counts };
    }

    // Step 1: Offline MST syntax check across all records (fail closed if any malformed MST).
    const invalidMstRecords = [];
    for (const record of records) {
      if (!isValidMst(record.taxCode)) {
        invalidMstRecords.push(record);
      }
    }

    if (invalidMstRecords.length > 0) {
      for (const record of records) {
        const valid = isValidMst(record.taxCode);
        const entry = {
          ...record,
          riskLevel: valid ? "low" : "critical",
          status: valid ? "SYNTAX_OK" : "INVALID_MST",
          detail: valid
            ? "MST syntax valid"
            : `Malformed Vietnamese MST "${record.taxCode}" (expected 10 digits, 10-3 branch format, or 12-digit CCCD tax code).`,
        };
        results.push(entry);
        if (!valid) {
          logOut(
            formatAnnotation("error", entry.detail, {
              ...(record.source !== "tax-ids" ? { file: record.source, line: record.row } : {}),
              title: "Vendor Risk Gate (INVALID_MST)",
            })
          );
        }
      }

      counts = {
        checked: results.length,
        flagged: invalidMstRecords.length,
        highRisk: invalidMstRecords.length,
        passed: false,
      };
      fatalError = `Found ${invalidMstRecords.length} malformed Vietnamese MST tax code(s). Failing closed.`;
      logErr(fatalError);
      return { exitCode: 1, ...counts };
    }

    // Step 2: Offline mode (no api-key, require-live=false)
    if (offline) {
      for (const record of records) {
        results.push({
          ...record,
          riskLevel: "low",
          status: "SYNTAX_OK",
          detail: "Offline MST syntax valid (no live API check performed).",
        });
      }
      counts = {
        checked: results.length,
        flagged: 0,
        highRisk: 0,
        passed: true,
      };
      exitCode = 0;
      logOut(
        formatAnnotation(
          "notice",
          `Offline MST syntax validation passed for ${results.length} record(s).`,
          { title: "Vendor Risk Gate (Offline)" }
        )
      );
      return { exitCode, ...counts };
    }

    // Step 3: Live API mode
    const thresholdRank = RISK_RANK[inputs.failOnLevel];
    let thresholdBreached = false;

    for (const record of records) {
      let evaluation;
      try {
        evaluation = await callRiskApi({
          baseUrl: inputs.baseUrl,
          apiKey: inputs.apiKey,
          record,
          fetchImpl,
        });
      } catch (err) {
        const msg = sanitizeSingleLineError(
          err instanceof Error ? err.message : String(err),
          secretList
        );
        fatalError = msg;
        logOut(
          formatAnnotation("error", msg, {
            ...(record.source !== "tax-ids" ? { file: record.source, line: record.row } : {}),
            title: "Vendor Risk Gate Upstream Error",
          })
        );
        logErr(msg);
        counts = {
          checked: results.length,
          flagged: results.filter((r) => (RISK_RANK[r.riskLevel] ?? 0) >= RISK_RANK.medium).length,
          highRisk: results.filter((r) => (RISK_RANK[r.riskLevel] ?? 0) >= RISK_RANK.high).length,
          passed: false,
        };
        return { exitCode: 1, ...counts };
      }

      const entry = {
        ...record,
        riskLevel: evaluation.riskLevel,
        status: evaluation.status,
        officialName: evaluation.officialName,
        detail: evaluation.detail,
      };
      results.push(entry);

      const rank = RISK_RANK[entry.riskLevel] ?? 0;
      if (rank >= thresholdRank) {
        thresholdBreached = true;
        logOut(
          formatAnnotation(
            "error",
            `[${entry.riskLevel.toUpperCase()}] MST ${entry.taxCode}: ${entry.status} — ${entry.detail}`,
            {
              ...(record.source !== "tax-ids" ? { file: record.source, line: record.row } : {}),
              title: `Vendor Risk Gate (${entry.riskLevel.toUpperCase()})`,
            }
          )
        );
      } else if (rank >= RISK_RANK.medium) {
        logOut(
          formatAnnotation(
            "warning",
            `[${entry.riskLevel.toUpperCase()}] MST ${entry.taxCode}: ${entry.status} — ${entry.detail}`,
            {
              ...(record.source !== "tax-ids" ? { file: record.source, line: record.row } : {}),
              title: `Vendor Risk Gate (${entry.riskLevel.toUpperCase()})`,
            }
          )
        );
      }
    }

    const flagged = results.filter((r) => (RISK_RANK[r.riskLevel] ?? 0) >= RISK_RANK.medium).length;
    const highRisk = results.filter((r) => (RISK_RANK[r.riskLevel] ?? 0) >= RISK_RANK.high).length;
    const passed = !thresholdBreached;
    counts = {
      checked: results.length,
      flagged,
      highRisk,
      passed,
    };
    exitCode = passed ? 0 : 1;
    return { exitCode, ...counts };
  } finally {
    try {
      writeGithubOutputs(env.GITHUB_OUTPUT, counts);
    } catch (err) {
      logErr(`Failed to write GITHUB_OUTPUT: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (summaryEnabled && env.GITHUB_STEP_SUMMARY) {
      try {
        const md = redactSecrets(
          renderStepSummary({
            mode: offline ? "offline" : "live",
            failOnLevel,
            results,
            ...counts,
            fatalError,
          }),
          secretList
        );
        writeGithubSummary(env.GITHUB_STEP_SUMMARY, md);
      } catch (err) {
        logErr(
          `Failed to write GITHUB_STEP_SUMMARY: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }
}

function isExecutedDirectly() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(entry));
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  runAction()
    .then((res) => {
      process.exit(res.exitCode);
    })
    .catch((err) => {
      const msg = sanitizeSingleLineError(err instanceof Error ? err.message : String(err));
      console.log(formatAnnotation("error", msg, { title: "Vendor Risk Gate Fatal Error" }));
      console.error(msg);
      process.exit(1);
    });
}
