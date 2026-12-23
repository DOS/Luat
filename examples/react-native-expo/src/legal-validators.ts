/**
 * Pure Web / React Native compatible legal URI, VBHN, portal, and template validators.
 * Zero `node:*` imports so this module runs identically in Expo, Hermes, browsers, and Node.js.
 */

export const CATALOG_QUERY_MAX_LENGTH = 160;
export const CASE_LAW_QUERY_MAX_LENGTH = 300;
export const TEMPLATE_QUERY_MAX_LENGTH = 200;
export const HS_CODE_QUERY_MAX_LENGTH = 200;
export const PROCEDURE_QUERY_MAX_LENGTH = 200;
export const ANLE_PORTAL_ORIGIN = "https://anle.toaan.gov.vn";
export const ANLE_SOURCE_URL_PREFIX = "https://anle.toaan.gov.vn/";
export const DVCQG_PORTAL_ORIGIN = "https://dichvucong.gov.vn";
export const DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/";

export const HS_CUSTOMS_DISCLAIMER_EN =
  "Informational customs tariff & FTA estimate only — not a binding customs ruling or licensed customs broker advice. Verify HS classification, C/O rules of origin, and official tariff schedules before filing customs declarations.";
export const HS_CUSTOMS_DISCLAIMER_VI =
  "Thông tin ước tính thuế suất HS và ưu đãi FTA chỉ mang tính tham khảo, không phải thông báo xác định trước mã số hay tư vấn pháp lý/hải quan chính thức. Vui lòng đối chiếu Biểu thuế hiện hành và quy tắc xuất xứ C/O trước khi khai báo hải quan.";
export const TTHC_PROCEDURE_DISCLAIMER_EN =
  "Informational administrative procedure (TTHC) summary only — not legal advice. Verify current dossier requirements, fees, and legal bases on https://dichvucong.gov.vn/ or with the competent Vietnamese authority.";
export const TTHC_PROCEDURE_DISCLAIMER_VI =
  "Thông tin thủ tục hành chính (TTHC) chỉ mang tính tham khảo, không phải tư vấn pháp lý chính thức. Vui lòng đối chiếu thành phần hồ sơ, phí/lệ phí và căn cứ pháp lý mới nhất tại https://dichvucong.gov.vn/ hoặc cơ quan có thẩm quyền.";

const LEGAL_DOC_TYPE_SET: ReadonlySet<string> = new Set([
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
]);

const SEGMENT_DEPTH: Record<string, number> = {
  part: 1,
  ch: 2,
  sec: 3,
  art: 4,
  cl: 5,
  pt: 6,
  app: 1,
};

const YEAR_PATTERN = /^(19\d{2}|20\d{2}|21\d{2})$/;
const DOC_NUMBER_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const NODE_SEGMENT_PATTERN =
  /^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const CONSOLIDATED_URI_PREFIX_PATTERN = /^vn\/vbhn\//i;
const CONSOLIDATED_DOC_NUMBER_PATTERN = /(?:^|[\/\s-])vbhn(?:[\/\s-]|$)/i;
const ISO_DATE_PATTERN = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

export const CURATED_TEMPLATE_ID_RE = /^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const TEMPLATE_ID_RE =
  /^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$/;
export const DOCX_DOWNLOAD_PATH_RE =
  /^(?:\/v1\/law)?\/templates\/curated:[a-z0-9]+(?:-[a-z0-9]+)*\/docx$/;

const OFFICIAL_LEGAL_HOSTNAME_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:gov\.vn|vbpl\.vn|quochoi\.vn)$|^(?:vbpl\.vn|quochoi\.vn|api\.dos\.ai)$/;

const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const WHITESPACE_RE = /\s/;
const MAX_URL_LENGTH = 2048;

/**
 * Validates a canonical Vietnamese ELI/AKN legal URI (document or structural node URI).
 */
export function isValidCanonicalUri(uri: string): boolean {
  if (typeof uri !== "string" || uri.length < 8 || uri.length > 256) {
    return false;
  }
  if (
    uri !== uri.trim() ||
    uri.includes("..") ||
    uri.includes("//") ||
    uri.includes("\\")
  ) {
    return false;
  }

  const parts = uri.split("/");
  if (parts.length < 4) {
    return false;
  }

  const [country, docType, year, normalizedNumber, ...rawSegments] = parts;
  if (country !== "vn") {
    return false;
  }
  if (!docType || !LEGAL_DOC_TYPE_SET.has(docType)) {
    return false;
  }
  if (!year || !YEAR_PATTERN.test(year)) {
    return false;
  }
  if (!normalizedNumber || !DOC_NUMBER_SLUG_PATTERN.test(normalizedNumber)) {
    return false;
  }

  let lastDepth = 0;
  for (const rawSeg of rawSegments) {
    const segMatch = NODE_SEGMENT_PATTERN.exec(rawSeg);
    if (!segMatch) {
      return false;
    }
    const prefix = segMatch[1]!;
    const depth = SEGMENT_DEPTH[prefix] ?? 0;
    if (depth <= lastDepth) {
      return false;
    }
    lastDepth = depth;
  }

  return true;
}

/**
 * Validates a canonical Vietnamese ELI/AKN document-level URI (no structural node segments).
 */
export function isValidDocumentUri(uri: string): boolean {
  return isValidCanonicalUri(uri) && uri.split("/").length === 4;
}

/**
 * Checks whether a document URI or document number represents a consolidated
 * Vietnamese editorial text (`VBHN` — Văn bản hợp nhất).
 */
export function isConsolidatedLegalDocRef(
  docUri?: string | null,
  docNumber?: string | null
): boolean {
  const trimmedUri = typeof docUri === "string" ? docUri.trim() : "";
  if (trimmedUri.length > 0 && CONSOLIDATED_URI_PREFIX_PATTERN.test(trimmedUri)) {
    return true;
  }

  const trimmedNumber = typeof docNumber === "string" ? docNumber.trim() : "";
  if (trimmedNumber.length > 0) {
    return CONSOLIDATED_DOC_NUMBER_PATTERN.test(trimmedNumber);
  }

  return false;
}

/**
 * Validates an ISO calendar date string (`YYYY-MM-DD`).
 */
export function validateIsoDate(value: string, fieldName: string): string {
  if (typeof value !== "string") {
    throw new RangeError(`${fieldName} must be an ISO date string (YYYY-MM-DD).`);
  }
  const trimmed = value.trim();
  if (!ISO_DATE_PATTERN.test(trimmed)) {
    throw new RangeError(`${fieldName} must be in YYYY-MM-DD format.`);
  }
  const [y, m, d] = trimmed.split("-").map((part) => Number.parseInt(part, 10));
  const check = new Date(Date.UTC(y!, m! - 1, d!));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() + 1 !== m ||
    check.getUTCDate() !== d
  ) {
    throw new RangeError(`${fieldName} is not a valid calendar date: ${trimmed}`);
  }
  return trimmed;
}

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
  return trimmed.length <= 160 && DOCX_DOWNLOAD_PATH_RE.test(trimmed);
}

/**
 * Strictly validates an official TANDTC Case Law portal URL (`https://anle.toaan.gov.vn/...`).
 * Rejects non-HTTPS, lookalike subdomains/suffixes, non-default ports, embedded credentials,
 * control characters, and whitespace. Returns the normalized URL or `null`.
 */
export function sanitizeAnlePortalUrl(
  rawUrl: string | null | undefined
): string | null {
  if (typeof rawUrl !== "string" || ASCII_CONTROL_RE.test(rawUrl)) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_URL_LENGTH ||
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
  if (parsed.hostname.toLowerCase() !== "anle.toaan.gov.vn") {
    return null;
  }
  if (parsed.port !== "" && parsed.port !== "443") {
    return null;
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return null;
  }

  const normalized = parsed.toString();
  if (
    !normalized.startsWith(ANLE_SOURCE_URL_PREFIX) ||
    normalized.length > MAX_URL_LENGTH ||
    ASCII_CONTROL_RE.test(normalized) ||
    WHITESPACE_RE.test(normalized)
  ) {
    return null;
  }
  return normalized;
}

const LOOPBACK_URL_HOSTNAMES: ReadonlySet<string> = new Set([
  "127.0.0.1",
  "localhost",
  "[::1]",
  "::1",
]);

/**
 * Sanitizes an external legal or official government URL for safe mobile `Linking.openURL`.
 * Allows `https://` URLs on verified Vietnamese legal hosts (`*.gov.vn`, `vbpl.vn`, `quochoi.vn`,
 * `api.dos.ai`), or explicitly allowlisted same-origin BFF origins (HTTPS or exact loopback HTTP).
 */
export function sanitizeExternalLegalUrl(
  rawUrl: string | null | undefined,
  options?: { allowedOrigins?: readonly string[] }
): string | null {
  if (typeof rawUrl !== "string" || ASCII_CONTROL_RE.test(rawUrl)) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_URL_LENGTH ||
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

  if (parsed.username !== "" || parsed.password !== "") {
    return null;
  }

  const normalized = parsed.toString();
  if (
    normalized.length > MAX_URL_LENGTH ||
    ASCII_CONTROL_RE.test(normalized) ||
    WHITESPACE_RE.test(normalized)
  ) {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase();
  const normalizedOrigin = parsed.origin.toLowerCase();
  if (options?.allowedOrigins && options.allowedOrigins.length > 0) {
    for (const allowed of options.allowedOrigins) {
      if (typeof allowed === "string" && allowed.toLowerCase() === normalizedOrigin) {
        if (
          parsed.protocol === "https:" ||
          (parsed.protocol === "http:" && LOOPBACK_URL_HOSTNAMES.has(hostname))
        ) {
          return normalized;
        }
      }
    }
  }

  if (parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.port !== "" && parsed.port !== "443") {
    return null;
  }

  if (!OFFICIAL_LEGAL_HOSTNAME_RE.test(hostname)) {
    return null;
  }

  return normalized;
}

/**
 * Resolves a validated `.docx` export URL for a curated template against the validated API/BFF `baseUrl`.
 */
export function resolveSafeDocxExportUrl(
  baseUrl: string,
  templateId: string,
  docxDownloadPath?: string | null
): string | null {
  const trimmedId = typeof templateId === "string" ? templateId.trim() : "";
  if (!isValidCuratedTemplateId(trimmedId)) {
    return null;
  }

  if (docxDownloadPath !== undefined && docxDownloadPath !== null) {
    if (!isValidDocxDownloadPath(docxDownloadPath)) {
      return null;
    }
  }

  const cleanBase = baseUrl.replace(/\/+$/, "");
  try {
    const baseParsed = new URL(cleanBase);
    const resolved = new URL(
      `${cleanBase}/templates/${encodeURIComponent(trimmedId)}/docx`
    );
    if (resolved.origin !== baseParsed.origin) {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

const MAX_HS_CODE_RAW_LENGTH = 24;
const HS_CODE_RAW_ALLOWED_RE = /^[0-9. ]+$/;
const HS_CODE_NORMALIZED_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
const HS_CHAPTER_RE = /^[0-9]{2}$/;
const PROCEDURE_CODE_OR_SLUG_RE = /^(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;

export const VALID_HS_TARIFF_REGIMES: ReadonlySet<string> = new Set([
  "MFN",
  "NORMAL",
  "EXPORT",
  "VAT",
  "SCT",
  "ATIGA",
  "ACFTA",
  "AJCEP",
  "VJEPA",
  "AKFTA",
  "AANZFTA",
  "AIFTA",
  "VKFTA",
  "VCFTA",
  "VN_EAEU",
  "CPTPP",
  "EVFTA",
  "UKVFTA",
  "RCEP",
  "AHKFTA",
  "VIFTA",
]);

export const VALID_HS_CODE_LEVELS: ReadonlySet<number> = new Set([2, 4, 6, 8]);
export const VALID_HS_TARIFF_CURRENCIES: ReadonlySet<string> = new Set([
  "VND",
  "USD",
]);
export const VALID_PROCEDURE_LEVELS: ReadonlySet<string> = new Set([
  "ministry",
  "province",
  "ward",
]);

/**
 * Normalizes a 2-, 4-, 6-, or 8-digit ASCII HS code (stripping optional `.` or space
 * separators). Returns the digit-only string or `null` if invalid.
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

export function isValidHsCode(raw: string): boolean {
  return normalizeHsCodeInput(raw) !== null;
}

export function isValidHsChapter(raw: string): boolean {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return false;
  }
  return HS_CHAPTER_RE.test(raw.trim());
}

/**
 * Validates a Vietnamese Administrative Procedure (TTHC) code (e.g. `2.002043`) or
 * canonical slug (e.g. `2-002043-dang-ky-thanh-lap-cong-ty-co-phan`).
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
 * Strictly validates an official National Public Service Portal (DVCQG) URL
 * (`https://dichvucong.gov.vn/...`). Rejects non-HTTPS, lookalike subdomains/suffixes,
 * non-default ports, embedded credentials, control characters, and whitespace.
 */
export function sanitizeDvcqgPortalUrl(
  rawUrl: string | null | undefined
): string | null {
  if (typeof rawUrl !== "string" || ASCII_CONTROL_RE.test(rawUrl)) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_URL_LENGTH ||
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
  if (parsed.hostname.toLowerCase() !== "dichvucong.gov.vn") {
    return null;
  }
  if (parsed.port !== "" && parsed.port !== "443") {
    return null;
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return null;
  }

  const normalized = parsed.toString();
  if (
    !normalized.startsWith(DVCQG_SOURCE_URL_PREFIX) ||
    normalized.length > MAX_URL_LENGTH ||
    ASCII_CONTROL_RE.test(normalized) ||
    WHITESPACE_RE.test(normalized)
  ) {
    return null;
  }
  return normalized;
}
