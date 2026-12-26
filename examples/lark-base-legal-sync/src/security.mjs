/**
 * Security controls, strict URL allowlists, SSRF/redirect guards, secret redaction,
 * and pre-HTTP input validators for `examples/lark-base-legal-sync`.
 *
 * Zero third-party dependencies — Node.js built-ins only.
 *
 * @license Apache-2.0
 */

export const DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law";
export const DEFAULT_LARK_API_BASE_URL = "https://open.larksuite.com/open-apis";
export const DVCQG_PORTAL_PREFIX = "https://dichvucong.gov.vn/";
export const USER_AGENT = "dos-law-lark-base-legal-sync/0.55.0";
export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_URL_LENGTH = 2048;

export const ALLOWED_DOS_HOSTS = Object.freeze(new Set(["api.dos.ai", "beta-api.dos.ai"]));
export const ALLOWED_LARK_HOSTS = Object.freeze(new Set(["open.larksuite.com"]));
export const ALLOWED_GOV_APEX_HOSTS = Object.freeze(new Set(["vbpl.vn", "quochoi.vn"]));
export const LOOPBACK_HOSTS = Object.freeze(new Set(["127.0.0.1", "localhost", "::1", "[::1]"]));

export const HS_TARIFF_REGIMES = Object.freeze([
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

const HS_TARIFF_REGIME_SET = new Set(HS_TARIFF_REGIMES);

export const PROCEDURE_DRIFT_SEVERITIES = Object.freeze([
  "expired",
  "partially_repealed",
  "amended",
  "not_yet_effective",
]);

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en:
    "Not legal advice, not tax advice, and not professional advice. " +
    "Verify statutory effectiveness, Administrative Procedures (TTHC) on https://dichvucong.gov.vn/, " +
    "and HS/FTA tariff rulings with Vietnam Customs or a licensed professional before acting.",
  vi:
    "Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. " +
    "Vui lòng đối chiếu hiệu lực văn bản, Thủ tục hành chính (TTHC) tại https://dichvucong.gov.vn/ " +
    "và biểu thuế HS/FTA với Cơ quan Hải quan Việt Nam hoặc chuyên gia có giấy phép trước khi áp dụng.",
});

const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CANONICAL_URI_RE =
  /^vn\/(?:hp|bl|luat|nq|pl|l|nd|qd|tt|ttlt|ct|vbhn|cv|tb|khac)\/(?:19|20|21)\d{2}\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\/(?:part|ch|sec|art|cl|pt|app)-[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const PROCEDURE_CODE_OR_SLUG_RE = /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const HS_CODE_GROUPED_RE = /^(?:[0-9]{2}|[0-9]{4}(?:[.\s]?[0-9]{2}){0,2})$/;
const HS_CODE_DIGITS_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
const LARK_APP_ID_RE = /^cli_[A-Za-z0-9_-]{6,64}$/;
const LARK_BITABLE_APP_TOKEN_RE = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9_-]{7,63}$/;
const LARK_BITABLE_TABLE_ID_RE = /^tbl[A-Za-z0-9]{5,40}$/;
const LARK_BITABLE_RECORD_ID_RE = /^rec[A-Za-z0-9]{5,40}$/;

/**
 * Redacts DOS API keys (`DOS_API_KEY`), Lark App IDs (`LARK_APP_ID`), Lark App Secrets
 * (`LARK_APP_SECRET`), Lark `tenant_access_token` / `user_access_token`, Bearer headers,
 * and arbitrary caller-supplied secrets.
 */
export function redactSecrets(text, extraSecrets = []) {
  let out = String(text ?? "")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/(?<![A-Za-z0-9_-])cli_[A-Za-z0-9_.-]{6,}/g, "cli_[REDACTED]")
    .replace(/(?<![A-Za-z0-9_-])t-[A-Za-z0-9_.-]{8,}/g, "t-[REDACTED]")
    .replace(/(?<![A-Za-z0-9_-])u-[A-Za-z0-9_.-]{8,}/g, "u-[REDACTED]")
    .replace(
      /"(app_secret|tenant_access_token|app_access_token)"\s*:\s*"[^"]*"/gi,
      '"$1":"[REDACTED]"'
    )
    .replace(/\bsecret_[A-Za-z0-9_.-]{10,}/g, "secret_[REDACTED]");

  const literals = Array.from(
    new Set(
      (Array.isArray(extraSecrets) ? extraSecrets : [])
        .map((s) => (typeof s === "string" ? s.trim() : ""))
        .filter((s) => s.length >= 6)
    )
  ).sort((a, b) => b.length - a.length);

  for (const secret of literals) {
    out = out.replaceAll(secret, "[REDACTED]");
  }
  return out;
}

function parseStrictUrl(rawUrl, label) {
  if (typeof rawUrl !== "string") {
    throw new Error(`${label} must be a non-empty string`);
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    throw new Error(`${label} is empty, too long, or contains whitespace/control characters`);
  }
  if (/(?:^|\/)\.\.(?:\/|$)/.test(trimmed)) {
    throw new Error(`${label} must not contain path traversal segments`);
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${label} is not a valid URL`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${label} must not contain embedded credentials`);
  }
  if (parsed.search || parsed.hash) {
    throw new Error(`${label} must not contain query parameters or fragments`);
  }
  if (parsed.pathname.includes("..")) {
    throw new Error(`${label} must not contain path traversal segments`);
  }
  return parsed;
}

/**
 * Validates and normalizes the DOS Legal Core REST v1 base URL.
 * Allows only `https://api.dos.ai/v1/law` (or `beta-api.dos.ai`), plus loopback HTTP/HTTPS
 * exclusively when `allowLoopback: true` (for offline loopback unit tests).
 */
export function validateDosLawBaseUrl(rawUrl = DEFAULT_DOS_LAW_BASE_URL, { allowLoopback = false } = {}) {
  const parsed = parseStrictUrl(rawUrl, "DOS_LAW_BASE_URL");
  const host = parsed.hostname.toLowerCase();
  const cleanPath = parsed.pathname.replace(/\/+$/, "");

  if (parsed.protocol === "https:" && ALLOWED_DOS_HOSTS.has(host)) {
    if (parsed.port) {
      throw new Error("DOS_LAW_BASE_URL must not specify a non-default port");
    }
    if (cleanPath !== "/v1/law") {
      throw new Error("DOS_LAW_BASE_URL path must be /v1/law");
    }
    return `${parsed.origin}${cleanPath}`;
  }

  if (allowLoopback && (parsed.protocol === "http:" || parsed.protocol === "https:") && LOOPBACK_HOSTS.has(host)) {
    if (cleanPath !== "/v1/law") {
      throw new Error("Loopback DOS_LAW_BASE_URL path must be /v1/law");
    }
    return `${parsed.origin}${cleanPath}`;
  }

  throw new Error(
    `DOS_LAW_BASE_URL host "${host}" or protocol "${parsed.protocol}" is not allowlisted (expected https://api.dos.ai/v1/law)`
  );
}

/**
 * Validates and normalizes the Lark Open Platform API base URL.
 * Allows only `https://open.larksuite.com/open-apis` (trailing slash normalized),
 * plus loopback HTTP/HTTPS exclusively when `allowLoopback: true` (for offline loopback tests).
 */
export function validateLarkApiBaseUrl(
  rawUrl = DEFAULT_LARK_API_BASE_URL,
  { allowLoopback = false } = {}
) {
  const parsed = parseStrictUrl(rawUrl, "LARK_API_BASE_URL");
  const host = parsed.hostname.toLowerCase();
  const cleanPath = parsed.pathname.replace(/\/+$/, "");

  if (parsed.protocol === "https:" && ALLOWED_LARK_HOSTS.has(host)) {
    if (parsed.port) {
      throw new Error("LARK_API_BASE_URL must not specify a non-default port");
    }
    if (cleanPath !== "/open-apis") {
      throw new Error("LARK_API_BASE_URL path must be /open-apis");
    }
    return `${parsed.origin}${cleanPath}`;
  }

  if (allowLoopback && (parsed.protocol === "http:" || parsed.protocol === "https:") && LOOPBACK_HOSTS.has(host)) {
    if (cleanPath !== "/open-apis") {
      throw new Error("Loopback LARK_API_BASE_URL path must be /open-apis");
    }
    return `${parsed.origin}${cleanPath}`;
  }

  throw new Error(
    `LARK_API_BASE_URL host "${host}" or protocol "${parsed.protocol}" is not allowlisted (expected https://open.larksuite.com/open-apis/)`
  );
}

/**
 * Strictly validates a DVCQG TTHC portal URL (`https://dichvucong.gov.vn/...`).
 * Returns `null` if invalid or off-origin.
 */
export function sanitizeDvcqgUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return null;
  }
  if (parsed.hostname.toLowerCase() !== "dichvucong.gov.vn" || parsed.port) {
    return null;
  }
  if (!parsed.href.startsWith(DVCQG_PORTAL_PREFIX)) {
    return null;
  }
  return parsed.href;
}

/**
 * Strictly validates an official Vietnamese legal source URL (`*.gov.vn`, `vbpl.vn`, `quochoi.vn`,
 * or `https://api.dos.ai/...`). Returns `null` if invalid or off-origin.
 */
export function sanitizeOfficialLegalUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const isGovVn = host.endsWith(".gov.vn") && host.length > ".gov.vn".length;
  const isAllowedApex =
    ALLOWED_GOV_APEX_HOSTS.has(host) ||
    Array.from(ALLOWED_GOV_APEX_HOSTS).some((apex) => host.endsWith(`.${apex}`));
  const isDosApi = ALLOWED_DOS_HOSTS.has(host);

  if (!isGovVn && !isAllowedApex && !isDosApi) {
    return null;
  }
  return parsed.href;
}

/**
 * Validates a strict ISO calendar date (`YYYY-MM-DD`).
 */
export function validateIsoDate(rawDate, fieldName = "as_of_date") {
  if (typeof rawDate !== "string" || !ISO_DATE_RE.test(rawDate.trim())) {
    throw new Error(`${fieldName} must be an ISO date in YYYY-MM-DD format`);
  }
  const trimmed = rawDate.trim();
  const [y, m, d] = trimmed.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new Error(`${fieldName} "${trimmed}" is not a valid calendar date`);
  }
  return trimmed;
}

/**
 * Validates a Canonical ELI/AKN Vietnamese Legal URI (e.g., `vn/nd/2020/123-nd-cp/art-10`).
 */
export function validateCanonicalUri(rawUri) {
  if (typeof rawUri !== "string") {
    throw new Error("Canonical URI must be a non-empty string");
  }
  const trimmed = rawUri.trim();
  if (!trimmed || trimmed.length > 256 || !CANONICAL_URI_RE.test(trimmed)) {
    throw new Error(`Invalid Canonical URI: "${trimmed.slice(0, 80)}"`);
  }
  return trimmed;
}

/**
 * Validates a DVCQG Administrative Procedure (TTHC) code or slug (e.g., `1.001193`, `2.002043.H26`).
 */
export function validateProcedureCodeOrSlug(rawCode) {
  if (typeof rawCode !== "string") {
    throw new Error("Procedure code or slug must be a non-empty string");
  }
  const trimmed = rawCode.trim();
  if (!PROCEDURE_CODE_OR_SLUG_RE.test(trimmed)) {
    throw new Error(`Invalid TTHC procedure code or slug: "${trimmed.slice(0, 80)}"`);
  }
  return trimmed;
}

/**
 * Normalizes and validates a 2, 4, 6, or 8-digit Vietnam HS code (e.g., `0901.21.10` -> `09012110`).
 */
export function normalizeHsCode(rawCode) {
  if (typeof rawCode !== "string") {
    throw new Error("HS code must be a non-empty string");
  }
  const trimmed = rawCode.trim();
  if (!trimmed || trimmed.length > 16 || !HS_CODE_GROUPED_RE.test(trimmed)) {
    throw new Error(`Invalid HS code format: "${trimmed.slice(0, 32)}"`);
  }
  const digits = trimmed.replace(/[.\s]/g, "");
  if (!HS_CODE_DIGITS_RE.test(digits)) {
    throw new Error(`HS code must contain 2, 4, 6, or 8 digits: "${trimmed.slice(0, 32)}"`);
  }
  return digits;
}

/**
 * Validates an optional HS tariff / FTA regime against the 21 canonical regimes.
 */
export function validateHsRegime(rawRegime) {
  if (rawRegime === undefined || rawRegime === null || rawRegime === "") {
    return null;
  }
  if (typeof rawRegime !== "string") {
    throw new Error("HS tariff regime must be a string");
  }
  const upper = rawRegime.trim().toUpperCase();
  if (!HS_TARIFF_REGIME_SET.has(upper)) {
    throw new Error(`Unsupported HS tariff regime "${upper}"`);
  }
  return upper;
}

/**
 * Validates a Lark Open Platform App ID (`cli_...`).
 */
export function validateLarkAppId(rawAppId) {
  if (typeof rawAppId !== "string") {
    throw new Error("LARK_APP_ID must be a non-empty string");
  }
  const trimmed = rawAppId.trim();
  if (!LARK_APP_ID_RE.test(trimmed) || trimmed.includes("..")) {
    throw new Error('LARK_APP_ID must match Lark App ID format (e.g. "cli_xxxxxxxxxxxx")');
  }
  return trimmed;
}

/**
 * Validates a Lark Base (Bitable) App Token (`bascn...` or alphanumeric base token).
 */
export function validateLarkBitableAppToken(rawToken) {
  if (typeof rawToken !== "string") {
    throw new Error("LARK_BITABLE_APP_TOKEN must be a non-empty string");
  }
  const trimmed = rawToken.trim();
  if (!LARK_BITABLE_APP_TOKEN_RE.test(trimmed)) {
    throw new Error(
      'LARK_BITABLE_APP_TOKEN must match Lark Bitable app_token format (8-64 alphanumeric characters, e.g. "bascnXXXXXXXXXXXXXX")'
    );
  }
  return trimmed;
}

/**
 * Validates a Lark Base (Bitable) Table ID (`tbl...`).
 */
export function validateLarkBitableTableId(rawTableId) {
  if (typeof rawTableId !== "string") {
    throw new Error("LARK_BITABLE_TABLE_ID must be a non-empty string");
  }
  const trimmed = rawTableId.trim();
  if (!LARK_BITABLE_TABLE_ID_RE.test(trimmed)) {
    throw new Error('LARK_BITABLE_TABLE_ID must match Lark Bitable table_id format (e.g. "tblXXXXXXXXXXXXXX")');
  }
  return trimmed;
}

/**
 * Validates a Lark Base (Bitable) Record ID (`rec...`).
 */
export function validateLarkBitableRecordId(rawRecordId) {
  if (typeof rawRecordId !== "string") {
    throw new Error("Lark Bitable record_id must be a non-empty string");
  }
  const trimmed = rawRecordId.trim();
  if (!LARK_BITABLE_RECORD_ID_RE.test(trimmed)) {
    throw new Error(`Invalid Lark Bitable record_id: "${trimmed.slice(0, 40)}"`);
  }
  return trimmed;
}

/**
 * Reads a Fetch Response body up to `maxBytes`, aborting early if exceeded.
 */
async function readBoundedText(response, maxBytes) {
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error(`Response exceeded maximum allowed size of ${maxBytes} bytes`);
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
        await reader.cancel().catch(() => {});
        throw new Error(`Response exceeded maximum allowed size of ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString("utf8");
}

/**
 * Executes a strict JSON HTTP request with:
 * - `redirect: "manual"` (all 3xx redirects rejected fail-closed)
 * - `AbortSignal.timeout(timeoutMs)`
 * - bounded response body size (`maxResponseBytes`)
 * - secret redaction on every error path
 */
export async function fetchJsonStrict(
  url,
  {
    method = "GET",
    headers = {},
    body = undefined,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    secretsToRedact = [],
    fetchImpl = globalThis.fetch,
  } = {}
) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch API is unavailable (requires Node.js >= 20)");
  }

  const reqHeaders = {
    Accept: "application/json",
    "User-Agent": USER_AGENT,
    ...headers,
  };

  const init = {
    method,
    headers: reqHeaders,
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  };

  if (body !== undefined) {
    reqHeaders["Content-Type"] = "application/json; charset=utf-8";
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetchImpl(url, init);
  } catch (err) {
    throw new Error(
      redactSecrets(`HTTP ${method} ${url} failed: ${err?.message || String(err)}`, secretsToRedact)
    );
  }

  if (response.status >= 300 && response.status < 400) {
    throw new Error(
      redactSecrets(
        `HTTP ${method} ${url} blocked: unexpected redirect (${response.status}) is not permitted`,
        secretsToRedact
      )
    );
  }

  let rawText;
  try {
    rawText = await readBoundedText(response, maxResponseBytes);
  } catch (err) {
    throw new Error(redactSecrets(err?.message || String(err), secretsToRedact));
  }

  if (!response.ok) {
    const snippet = redactSecrets(rawText.slice(0, 300), secretsToRedact);
    const error = new Error(
      redactSecrets(`HTTP ${response.status} from ${method} ${url}: ${snippet}`, secretsToRedact)
    );
    error.status = response.status;
    try {
      const parsedErr = JSON.parse(rawText);
      if (parsedErr && typeof parsedErr === "object" && typeof parsedErr.code === "number") {
        error.apiCode = parsedErr.code;
      }
    } catch {
      // Non-JSON error body — keep error.apiCode undefined
    }
    throw error;
  }

  if (!rawText.trim()) {
    return {};
  }

  try {
    return JSON.parse(rawText);
  } catch (err) {
    throw new Error(
      redactSecrets(`Invalid JSON response from ${method} ${url}: ${err?.message || String(err)}`, secretsToRedact)
    );
  }
}
