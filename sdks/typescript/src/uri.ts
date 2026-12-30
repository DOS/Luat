import {
  HS_FTA_REGIMES,
  type HsFtaRegime,
  type LegalDocType,
  type NodeType,
} from "./types.js";

export const LEGAL_DOC_TYPES = [
  "hp",
  "bl",
  "luat",
  "nq",
  "pl",
  "l",
  "nd",
  "qd",
  "tt",
  "ttlt",
  "ct",
  "vbhn",
  "cv",
  "tb",
  "khac",
] as const;

const LEGAL_DOC_TYPE_SET: ReadonlySet<string> = new Set(LEGAL_DOC_TYPES);

export type StructuralSegmentPrefix =
  | "part"
  | "ch"
  | "sec"
  | "art"
  | "cl"
  | "pt"
  | "app";

const SEGMENT_TO_NODE_TYPE: Record<StructuralSegmentPrefix, NodeType> = {
  part: "chapter",
  ch: "chapter",
  sec: "section",
  art: "article",
  cl: "clause",
  pt: "point",
  app: "appendix",
};

const SEGMENT_DEPTH: Record<StructuralSegmentPrefix, number> = {
  part: 1,
  ch: 2,
  sec: 3,
  art: 4,
  cl: 5,
  pt: 6,
  app: 1,
};

export interface StructuralSegment {
  prefix: StructuralSegmentPrefix;
  id: string;
}

export interface ParsedCanonicalUri {
  raw: string;
  country: "vn";
  docType: LegalDocType;
  year: number;
  normalizedNumber: string;
  docUri: string;
  segments: StructuralSegment[];
  nodeType: NodeType;
  isDocumentUri: boolean;
}

const YEAR_PATTERN = /^(19\d{2}|20\d{2}|21\d{2})$/;
const DOC_NUMBER_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const NODE_SEGMENT_PATTERN =
  /^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const CONSOLIDATED_URI_PREFIX_PATTERN = /^vn\/vbhn\//i;
const CONSOLIDATED_DOC_NUMBER_PATTERN = /(?:^|[\/\s-])vbhn(?:[\/\s-]|$)/i;

export function normalizeDocNumber(rawNumber: string): string {
  return rawNumber
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
}

export function parseCanonicalUri(uri: string): ParsedCanonicalUri | null {
  if (typeof uri !== "string" || uri.length < 8 || uri.length > 256) {
    return null;
  }
  if (
    uri !== uri.trim() ||
    uri.includes("..") ||
    uri.includes("//") ||
    uri.includes("\\")
  ) {
    return null;
  }

  const parts = uri.split("/");
  if (parts.length < 4) {
    return null;
  }

  const [country, rawDocType, rawYear, normalizedNumber, ...rawSegments] = parts;
  if (country !== "vn") {
    return null;
  }
  if (!rawDocType || !LEGAL_DOC_TYPE_SET.has(rawDocType)) {
    return null;
  }
  if (!rawYear || !YEAR_PATTERN.test(rawYear)) {
    return null;
  }
  if (!normalizedNumber || !DOC_NUMBER_SLUG_PATTERN.test(normalizedNumber)) {
    return null;
  }

  const segments: StructuralSegment[] = [];
  let lastDepth = 0;
  for (const rawSeg of rawSegments) {
    const segMatch = NODE_SEGMENT_PATTERN.exec(rawSeg);
    if (!segMatch) {
      return null;
    }
    const prefix = segMatch[1] as StructuralSegmentPrefix;
    const id = segMatch[2]!;
    const depth = SEGMENT_DEPTH[prefix];
    if (depth <= lastDepth) {
      return null;
    }
    lastDepth = depth;
    segments.push({ prefix, id });
  }

  const docType = rawDocType as LegalDocType;
  const docUri = `vn/${docType}/${rawYear}/${normalizedNumber}`;
  const lastSeg = segments[segments.length - 1];
  const nodeType: NodeType = lastSeg
    ? SEGMENT_TO_NODE_TYPE[lastSeg.prefix]
    : "document";

  return {
    raw: uri,
    country: "vn",
    docType,
    year: Number.parseInt(rawYear, 10),
    normalizedNumber,
    docUri,
    segments,
    nodeType,
    isDocumentUri: segments.length === 0,
  };
}

export function isValidCanonicalUri(uri: string): boolean {
  return parseCanonicalUri(uri) !== null;
}

export function isValidDocumentUri(uri: string): boolean {
  const parsed = parseCanonicalUri(uri);
  return parsed !== null && parsed.isDocumentUri;
}

export function isValidNodeUri(uri: string): boolean {
  return isValidCanonicalUri(uri);
}

export function extractDocumentUri(uri: string): string {
  const parsed = parseCanonicalUri(uri);
  if (!parsed) {
    throw new Error(`Invalid Canonical Legal URI: ${uri}`);
  }
  return parsed.docUri;
}

export function buildDocumentUri(
  docType: string,
  year: number | string,
  normalizedNumber: string
): string {
  const cleanType = docType.trim().toLowerCase();
  const cleanYear = String(year).trim();
  const cleanNumber = normalizedNumber.trim().toLowerCase();
  const candidate = `vn/${cleanType}/${cleanYear}/${cleanNumber}`;
  const parsed = parseCanonicalUri(candidate);
  if (!parsed || !parsed.isDocumentUri) {
    throw new Error(`Invalid Canonical Document URI components: ${candidate}`);
  }
  return parsed.docUri;
}

export function buildNodeUri(
  docUri: string,
  segments: StructuralSegment[]
): string {
  const parsedDoc = parseCanonicalUri(docUri);
  if (!parsedDoc || !parsedDoc.isDocumentUri) {
    throw new Error(`Invalid Canonical Document URI: ${docUri}`);
  }
  const suffix = segments
    .map((seg) => `${seg.prefix}-${seg.id.trim().toLowerCase()}`)
    .join("/");
  const candidate = suffix.length > 0 ? `${parsedDoc.docUri}/${suffix}` : parsedDoc.docUri;
  const parsed = parseCanonicalUri(candidate);
  if (!parsed) {
    throw new Error(`Invalid Canonical Node URI: ${candidate}`);
  }
  return parsed.raw;
}

export function isConsolidatedLegalDocRef(
  docUri?: string | null,
  docNumber?: string | null
): boolean {
  const trimmedUri = typeof docUri === "string" ? docUri.trim() : "";
  if (trimmedUri.length > 0) {
    if (CONSOLIDATED_URI_PREFIX_PATTERN.test(trimmedUri)) {
      return true;
    }
    try {
      if (parseCanonicalUri(trimmedUri)?.docType === "vbhn") {
        return true;
      }
    } catch {
      // Ignore parse errors and fall through to docNumber check.
    }
  }

  const trimmedNumber = typeof docNumber === "string" ? docNumber.trim() : "";
  if (trimmedNumber.length > 0) {
    return CONSOLIDATED_DOC_NUMBER_PATTERN.test(trimmedNumber);
  }

  return false;
}

export const CASE_LAW_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ANLE_SOURCE_URL_PREFIX = "https://anle.toaan.gov.vn/";

export function isValidCaseLawSlug(slug: string): boolean {
  if (typeof slug !== "string") {
    return false;
  }
  const trimmed = slug.trim();
  return (
    trimmed.length >= 1 &&
    trimmed.length <= 160 &&
    CASE_LAW_SLUG_REGEX.test(trimmed)
  );
}

export const CURATED_TEMPLATE_ID_RE = /^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const TEMPLATE_ID_RE =
  /^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$/;
export const DOCX_DOWNLOAD_PATH_RE =
  /^\/v1\/law\/templates\/curated:[a-z0-9]+(?:-[a-z0-9]+)*\/docx$/;

const OFFICIAL_GOV_HOSTNAME_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:gov\.vn|vbpl\.vn|quochoi\.vn)$|^(?:vbpl\.vn|quochoi\.vn)$/;

const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const WHITESPACE_RE = /\s/;
const MAX_OFFICIAL_GOV_URL_LENGTH = 2048;

export function isValidCuratedTemplateId(id: string): boolean {
  if (typeof id !== "string" || ASCII_CONTROL_RE.test(id)) {
    return false;
  }
  const trimmed = id.trim();
  return (
    trimmed.length >= 9 &&
    trimmed.length <= 128 &&
    CURATED_TEMPLATE_ID_RE.test(trimmed)
  );
}

export function isValidTemplateId(id: string): boolean {
  if (typeof id !== "string" || ASCII_CONTROL_RE.test(id)) {
    return false;
  }
  const trimmed = id.trim();
  if (trimmed.startsWith("curated:")) {
    return isValidCuratedTemplateId(trimmed);
  }
  return (
    trimmed.length >= 5 &&
    trimmed.length <= 200 &&
    TEMPLATE_ID_RE.test(trimmed)
  );
}

export function isValidDocxDownloadPath(path: string): boolean {
  if (typeof path !== "string" || ASCII_CONTROL_RE.test(path)) {
    return false;
  }
  const trimmed = path.trim();
  return (
    trimmed.length <= 160 &&
    DOCX_DOWNLOAD_PATH_RE.test(trimmed)
  );
}

/**
 * Sanitizes and validates an official Vietnamese government download/source URL.
 * Allows HTTPS-only URLs up to 2048 chars with no ASCII control chars or whitespace,
 * no embedded credentials, default port (empty or 443), and hostname strictly matching
 * `*.gov.vn`, `vbpl.vn`, or `quochoi.vn`. Returns `null` if invalid.
 */
export function sanitizeOfficialGovDownloadUrl(
  raw: string | null | undefined
): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  if (ASCII_CONTROL_RE.test(raw)) {
    return null;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_OFFICIAL_GOV_URL_LENGTH ||
    WHITESPACE_RE.test(trimmed)
  ) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return null;
  }
  if (parsed.port !== "" && parsed.port !== "443") {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!OFFICIAL_GOV_HOSTNAME_RE.test(hostname)) {
    return null;
  }

  const normalized = parsed.toString();
  if (
    normalized.length > MAX_OFFICIAL_GOV_URL_LENGTH ||
    ASCII_CONTROL_RE.test(normalized) ||
    WHITESPACE_RE.test(normalized)
  ) {
    return null;
  }

  return normalized;
}

const HS_FTA_REGIME_SET: ReadonlySet<string> = new Set(HS_FTA_REGIMES);
const HS_CODE_RAW_ALLOWED_RE = /^[0-9. ]+$/;
const HS_CODE_NORMALIZED_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
const HS_CHAPTER_RE = /^[0-9]{2}$/;
const MAX_HS_CODE_RAW_LENGTH = 32;

/**
 * Returns `true` when `regime` is one of the 16 Vietnam preferential FTA regimes
 * (i.e. excludes `MFN`, `NORMAL`, `EXPORT`, `VAT`, and `SCT`).
 */
export function isHsFtaRegime(regime: string): regime is HsFtaRegime {
  return typeof regime === "string" && HS_FTA_REGIME_SET.has(regime);
}

/**
 * Normalizes a raw HS code input by trimming, stripping `.` and ASCII spaces,
 * and validating strict 2/4/6/8 ASCII digits. Rejects empty strings, Unicode
 * digits, letters, slashes, path traversal (`..`), and ASCII control chars.
 * Returns `null` if invalid.
 */
export function normalizeHsCodeInput(raw: string): string | null {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return null;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_HS_CODE_RAW_LENGTH ||
    trimmed.includes("..") ||
    !HS_CODE_RAW_ALLOWED_RE.test(trimmed)
  ) {
    return null;
  }
  const digits = trimmed.replace(/[. ]+/g, "");
  if (!HS_CODE_NORMALIZED_RE.test(digits)) {
    return null;
  }
  return digits;
}

/**
 * Returns `true` when `raw` is a valid 2-, 4-, 6-, or 8-digit ASCII HS code
 * (either raw digits or formatted with `.` / ASCII space separators).
 */
export function isValidHsCode(raw: string): boolean {
  return normalizeHsCodeInput(raw) !== null;
}

/**
 * Returns `true` when `raw` is a valid 2-digit ASCII HS chapter (`00`..`99`).
 */
export function isValidHsChapter(raw: string): boolean {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return false;
  }
  return HS_CHAPTER_RE.test(raw.trim());
}

/**
 * Returns `true` when `raw` is a safe `https://` source URL for HS tariff records:
 * strict `https:` scheme only, non-empty hostname, no embedded credentials/userinfo,
 * no ASCII control chars or whitespace, and length <= 2048.
 */
export function isSafeHsSourceUrl(raw: string): boolean {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_OFFICIAL_GOV_URL_LENGTH ||
    WHITESPACE_RE.test(trimmed)
  ) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.length === 0 ||
    parsed.username !== "" ||
    parsed.password !== ""
  ) {
    return false;
  }
  return true;
}

export const DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/";
export const PROCEDURE_CODE_OR_SLUG_RE =
  /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

/**
 * Returns `true` when `raw` is a valid Vietnamese Administrative Procedure (TTHC)
 * code (e.g. `2.002043`) or canonical slug (e.g. `2-002043-dang-ky-thanh-lap-cong-ty-co-phan`).
 * Strictly allows 1..200 ASCII alphanumeric, `.`, `_`, or `-` characters starting with an
 * ASCII alphanumeric character, and rejects `..`, slashes, whitespace, and ASCII control chars.
 */
export function isValidProcedureCodeOrSlug(raw: string): boolean {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length < 1 ||
    trimmed.length > 200 ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("..") ||
    /^\.+$/.test(trimmed)
  ) {
    return false;
  }
  return PROCEDURE_CODE_OR_SLUG_RE.test(trimmed);
}

/**
 * Returns `true` when `raw` is a canonical `https://dichvucong.gov.vn/...` source URL:
 * strict `https:` scheme, exact hostname `dichvucong.gov.vn`, default port (empty or 443),
 * no embedded credentials, no ASCII control chars or whitespace, and length <= 2048.
 */
export function isValidDvcqgSourceUrl(raw: string): boolean {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_OFFICIAL_GOV_URL_LENGTH ||
    WHITESPACE_RE.test(trimmed)
  ) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== "dichvucong.gov.vn" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.port !== "" && parsed.port !== "443")
  ) {
    return false;
  }
  return parsed.toString().startsWith(DVCQG_SOURCE_URL_PREFIX);
}
