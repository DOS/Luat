/**
 * Pure Web-Standard Deno 2 Edge BFF router & DOS Legal API client
 * (ZERO `node:*` imports, ZERO third-party runtime dependencies).
 */

import {
  createHtmlResponse,
  renderHomePage,
  type HomeCitationCard,
} from "./ui.ts";
import {
  handleLegalWatchWebhook,
  MIN_WEBHOOK_SECRET_LENGTH,
  PayloadTooLargeError,
  readBoundedRawBody,
  type ReplayStore,
  type WebhookEvent,
} from "./webhook.ts";

export const APP_VERSION = "0.45.0";
export const DEFAULT_LAW_BASE_URL = "https://api.dos.ai/v1/law";
export const CATALOG_QUERY_MAX_LEN = 160;
export const HS_CODE_QUERY_MAX_LEN = 200;
export const PROCEDURE_QUERY_MAX_LEN = 200;
export const DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/";
export const HS_CUSTOMS_DISCLAIMER_EN =
  "Informational customs tariff & FTA estimate only — not a binding customs ruling or licensed customs broker advice. Verify HS classification, C/O rules of origin, and official tariff schedules before filing customs declarations.";
export const HS_CUSTOMS_DISCLAIMER_VI =
  "Thông tin ước tính thuế suất HS và ưu đãi FTA chỉ mang tính tham khảo, không phải thông báo xác định trước mã số hay tư vấn pháp lý/hải quan chính thức. Vui lòng đối chiếu Biểu thuế hiện hành và quy tắc xuất xứ C/O trước khi khai báo hải quan.";
export const TTHC_PROCEDURE_DISCLAIMER_EN =
  "Informational administrative procedure (TTHC) summary only — not legal advice. Verify current dossier requirements, fees, and legal bases on https://dichvucong.gov.vn/ or with the competent Vietnamese authority.";
export const TTHC_PROCEDURE_DISCLAIMER_VI =
  "Thông tin thủ tục hành chính (TTHC) chỉ mang tính tham khảo, không phải tư vấn pháp lý chính thức. Vui lòng đối chiếu thành phần hồ sơ, phí/lệ phí và căn cứ pháp lý mới nhất tại https://dichvucong.gov.vn/ hoặc cơ quan có thẩm quyền.";
const MAX_JSON_API_BODY_BYTES = 64 * 1024; // 64 KiB
const DEFAULT_UPSTREAM_TIMEOUT_MS = 15_000;

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  "127.0.0.1",
  "localhost",
  "[::1]",
  "::1",
]);

const LEGAL_DOC_TYPES: ReadonlySet<string> = new Set([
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

const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const CURATED_TEMPLATE_ID_RE = /^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TEMPLATE_ID_RE =
  /^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$/;
const VIETNAM_TAX_CODE_RE = /^(?:[0-9]{10}(?:-[0-9]{3})?|[0-9]{12})$/;
const ISO_DATE_RE = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
const VALID_INVOICE_TYPES: ReadonlySet<string> = new Set([
  "vat_einvoice",
  "sales_einvoice",
  "pos_cash_register",
]);
const HS_CODE_RAW_ALLOWED_RE = /^[0-9. ]+$/;
const HS_CODE_NORMALIZED_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
const HS_CHAPTER_RE = /^[0-9]{2}$/;
const PROCEDURE_CODE_OR_SLUG_RE = /^(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const WHITESPACE_RE = /\s/;
const VALID_HS_TARIFF_REGIMES: ReadonlySet<string> = new Set([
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
const VALID_HS_CODE_LEVELS: ReadonlySet<number> = new Set([2, 4, 6, 8]);
const VALID_HS_TARIFF_CURRENCIES: ReadonlySet<string> = new Set(["VND", "USD"]);
const VALID_PROCEDURE_LEVELS: ReadonlySet<string> = new Set([
  "ministry",
  "province",
  "ward",
]);

export interface StructuredLogEntry {
  timestamp: string;
  level: "info" | "warn" | "error";
  request_id: string;
  method: string;
  path: string;
  status: number;
  duration_ms: number;
}

export interface LawAppConfig {
  apiKey: string;
  baseUrl?: string;
  webhookSecret?: string;
  timeoutMs?: number;
  fetch?: typeof globalThis.fetch;
  replayStore?: ReplayStore;
  replayTtlMs?: number;
  webhookToleranceSeconds?: number;
  webhookNowSeconds?: number;
  onWebhookEvent?: (
    event: WebhookEvent,
    meta: { deliveryId: string; timestamp: number }
  ) => void | Promise<void>;
  logger?: (entry: StructuredLogEntry) => void;
}

class UpstreamApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly retryAfterSeconds?: number;

  constructor(
    status: number,
    message: string,
    code?: string,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "UpstreamApiError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * Strictly validates `DOS_LAW_BASE_URL` to prevent credential exfiltration over
 * cleartext HTTP or SSRF against non-loopback hosts.
 *
 * Allows:
 * - `https://` URLs with a non-empty hostname and no embedded credentials
 * - `http://127.0.0.1`, `http://localhost`, `http://[::1]` for local dev/tests
 */
export function validateLawBaseUrl(rawUrl?: string): string {
  const candidate = (rawUrl ?? DEFAULT_LAW_BASE_URL).trim();
  if (candidate.length === 0) {
    return DEFAULT_LAW_BASE_URL;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new RangeError(
      "DOS_LAW_BASE_URL must be a valid https:// URL or loopback http:// URL."
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new RangeError(
      "DOS_LAW_BASE_URL must not contain embedded username or password credentials."
    );
  }

  if (parsed.hostname.length === 0) {
    throw new RangeError("DOS_LAW_BASE_URL must specify a valid hostname.");
  }

  if (parsed.search !== "" || parsed.hash !== "") {
    throw new RangeError(
      "DOS_LAW_BASE_URL must not contain query parameters or hash fragments."
    );
  }

  const normalizedHost = parsed.hostname.toLowerCase();
  const normalizedUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;

  if (parsed.protocol === "https:") {
    return normalizedUrl;
  }
  if (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(normalizedHost)) {
    return normalizedUrl;
  }

  throw new RangeError(
    "DOS_LAW_BASE_URL must use https:// (http:// is allowed only for loopback 127.0.0.1, localhost, or [::1])."
  );
}

/**
 * Redacts DOS API keys (`dos_sk_...`), `Bearer`/`Basic` tokens, `Authorization`,
 * and `X-API-Key` header values from error messages and log strings.
 */
export function redactSecrets(input: string): string {
  return input
    .replace(/\bdos_sk_[A-Za-z0-9._-]{4,}/gi, "[REDACTED_DOS_API_KEY]")
    .replace(
      /("?)(authorization|x-api-key)\1\s*[:=]\s*("?)(?:(?:bearer|basic|token)\s+)?[^\s,;'"}\]]+\3/gi,
      "$2: [REDACTED]"
    )
    .replace(
      /\b(Bearer|Basic)\s+(?!\[REDACTED\])[A-Za-z0-9._~+/-]+=*/gi,
      "$1 [REDACTED]"
    );
}

/**
 * Validates a canonical Vietnamese legal ELI/AKN URI (e.g. `vn/nd/2020/123-nd-cp`).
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
  if (!docType || !LEGAL_DOC_TYPES.has(docType)) {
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
    const match = NODE_SEGMENT_PATTERN.exec(rawSeg);
    if (!match) {
      return false;
    }
    const prefix = match[1];
    const depth = prefix ? SEGMENT_DEPTH[prefix] : undefined;
    if (depth === undefined || depth <= lastDepth) {
      return false;
    }
    lastDepth = depth;
  }

  return true;
}

/**
 * Checks whether a document URI or number refers to an editorial consolidated
 * document (Văn bản hợp nhất — VBHN).
 */
export function isConsolidatedLegalDocRef(
  docUri?: string | null,
  docNumber?: string | null
): boolean {
  const trimmedUri = typeof docUri === "string" ? docUri.trim() : "";
  if (trimmedUri.length > 0) {
    if (CONSOLIDATED_URI_PREFIX_PATTERN.test(trimmedUri)) {
      return true;
    }
    if (
      isValidCanonicalUri(trimmedUri) &&
      trimmedUri.split("/")[1] === "vbhn"
    ) {
      return true;
    }
  }
  const trimmedNumber = typeof docNumber === "string" ? docNumber.trim() : "";
  if (trimmedNumber.length > 0) {
    return CONSOLIDATED_DOC_NUMBER_PATTERN.test(trimmedNumber);
  }
  return false;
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
    trimmed.length >= 5 && trimmed.length <= 200 && TEMPLATE_ID_RE.test(trimmed)
  );
}

export function isValidTaxCode(code: string): boolean {
  if (typeof code !== "string") {
    return false;
  }
  return VIETNAM_TAX_CODE_RE.test(code.trim());
}

export function normalizeHsCodeInput(raw: string): string | null {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return null;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 24 ||
    trimmed.includes("..") ||
    !HS_CODE_RAW_ALLOWED_RE.test(trimmed)
  ) {
    return null;
  }
  const digits = trimmed.replace(/[. ]+/g, "");
  return HS_CODE_NORMALIZED_RE.test(digits) ? digits : null;
}

export function isValidHsChapter(raw: string): boolean {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return false;
  }
  return HS_CHAPTER_RE.test(raw.trim());
}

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

export function sanitizeDvcqgPortalUrl(
  rawUrl: string | null | undefined
): string | null {
  if (typeof rawUrl !== "string" || ASCII_CONTROL_RE.test(rawUrl)) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 2048 ||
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
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== "dichvucong.gov.vn" ||
    (parsed.port !== "" && parsed.port !== "443") ||
    parsed.username !== "" ||
    parsed.password !== ""
  ) {
    return null;
  }
  const normalized = parsed.toString();
  if (
    !normalized.startsWith(DVCQG_SOURCE_URL_PREFIX) ||
    normalized.length > 2048 ||
    ASCII_CONTROL_RE.test(normalized) ||
    WHITESPACE_RE.test(normalized)
  ) {
    return null;
  }
  return normalized;
}

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) {
    return false;
  }
  const [y, m, d] = value.split("-").map((part) => Number.parseInt(part, 10));
  if (y === undefined || m === undefined || d === undefined) {
    return false;
  }
  const check = new Date(Date.UTC(y, m - 1, d));
  return (
    check.getUTCFullYear() === y &&
    check.getUTCMonth() + 1 === m &&
    check.getUTCDate() === d
  );
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function parsePositiveInt(
  raw: string | null,
  min: number,
  max: number
): { ok: true; value: number | undefined } | { ok: false } {
  if (raw === null || raw.trim() === "") {
    return { ok: true, value: undefined };
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false };
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return { ok: false };
  }
  return { ok: true, value: parsed };
}

function jsonResponse(
  status: number,
  payload: unknown,
  options?: {
    cacheControl?: string;
    requestId?: string;
    extraHeaders?: Record<string, string>;
  }
): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": options?.cacheControl ?? "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    ...options?.extraHeaders,
  };
  if (options?.requestId) {
    headers["X-Request-Id"] = options.requestId;
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  requestId?: string,
  extraHeaders?: Record<string, string>
): Response {
  return jsonResponse(
    status,
    {
      error: {
        code,
        message: redactSecrets(message),
      },
    },
    { cacheControl: "no-store", requestId, extraHeaders }
  );
}

function resolveUpstreamConfig(config: LawAppConfig): {
  apiKey: string;
  baseUrl: string;
  fetchImpl: typeof globalThis.fetch;
  timeoutMs: number;
} {
  const apiKey = config.apiKey?.trim() ?? "";
  if (!apiKey) {
    const err = new Error("DOS_API_KEY is not configured on the server.");
    err.name = "MissingApiKeyError";
    throw err;
  }
  const baseUrl = validateLawBaseUrl(config.baseUrl);
  return {
    apiKey,
    baseUrl,
    fetchImpl: config.fetch ?? globalThis.fetch,
    timeoutMs: config.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS,
  };
}

function parseRetryAfterSeconds(headers: Headers): number | undefined {
  const raw = headers.get("retry-after")?.trim();
  if (!raw || !/^\d+$/.test(raw)) {
    return undefined;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

function extractUpstreamError(
  status: number,
  bodyText: string,
  headers: Headers
): UpstreamApiError {
  let code: string | undefined;
  let message = `DOS Legal API returned HTTP ${status}.`;
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { code?: unknown; message?: unknown };
      message?: unknown;
      code?: unknown;
    };
    if (typeof parsed?.error?.code === "string") {
      code = parsed.error.code;
    } else if (typeof parsed?.code === "string") {
      code = parsed.code;
    }
    if (typeof parsed?.error?.message === "string") {
      message = parsed.error.message;
    } else if (typeof parsed?.message === "string") {
      message = parsed.message;
    }
  } catch {
    if (bodyText.trim().length > 0) {
      message = bodyText.trim().slice(0, 300);
    }
  }
  return new UpstreamApiError(
    status,
    redactSecrets(message),
    code,
    parseRetryAfterSeconds(headers)
  );
}

async function upstreamJsonRequest<T>(
  config: LawAppConfig,
  method: "GET" | "POST",
  path: string,
  options?: {
    query?: Record<string, string | number | undefined>;
    body?: unknown;
    requestId?: string;
  }
): Promise<T> {
  const { apiKey, baseUrl, fetchImpl, timeoutMs } =
    resolveUpstreamConfig(config);

  const targetUrl = new URL(`${baseUrl}${path}`);
  if (options?.query) {
    for (const [key, value] of Object.entries(options.query)) {
      if (value !== undefined && value !== "") {
        targetUrl.searchParams.set(key, String(value));
      }
    }
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    Accept: "application/json",
  };
  if (options?.requestId) {
    headers["X-Request-Id"] = options.requestId;
  }

  let bodyStr: string | undefined;
  if (options?.body !== undefined) {
    headers["Content-Type"] = "application/json; charset=utf-8";
    bodyStr = JSON.stringify(options.body);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(targetUrl.toString(), {
      method,
      headers,
      body: bodyStr,
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      throw extractUpstreamError(response.status, text, response.headers);
    }
    return JSON.parse(text) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function upstreamBinaryRequest(
  config: LawAppConfig,
  path: string,
  requestId?: string
): Promise<{ bytes: Uint8Array; contentType: string; filename?: string }> {
  const { apiKey, baseUrl, fetchImpl, timeoutMs } =
    resolveUpstreamConfig(config);
  const targetUrl = new URL(`${baseUrl}${path}`);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    Accept:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/octet-stream, application/json",
  };
  if (requestId) {
    headers["X-Request-Id"] = requestId;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(targetUrl.toString(), {
      method: "GET",
      headers,
      signal: controller.signal,
    });
    if (!response.ok) {
      const text = await response.text();
      throw extractUpstreamError(response.status, text, response.headers);
    }
    const buf = await response.arrayBuffer();
    const contentType =
      response.headers.get("content-type")?.split(";")[0]?.trim() ??
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const disposition = response.headers.get("content-disposition") ?? "";
    const filenameMatch = /filename="?([^";\r\n]+)"?/i.exec(disposition);
    return {
      bytes: new Uint8Array(buf),
      contentType,
      filename: filenameMatch?.[1]?.trim(),
    };
  } finally {
    clearTimeout(timer);
  }
}

function mapUpstreamError(err: unknown, requestId?: string): Response {
  if (err instanceof Error && err.name === "MissingApiKeyError") {
    return errorResponse(
      503,
      "API_KEY_NOT_CONFIGURED",
      "Server-side DOS_API_KEY is not configured.",
      requestId
    );
  }

  if (err instanceof RangeError) {
    return errorResponse(503, "CONFIG_ERROR", err.message, requestId);
  }

  if (err instanceof UpstreamApiError) {
    const retryHeaders =
      err.retryAfterSeconds !== undefined
        ? { "Retry-After": String(err.retryAfterSeconds) }
        : undefined;

    if (err.status === 401) {
      return errorResponse(
        401,
        err.code ?? "UNAUTHORIZED",
        "Authentication failed against DOS Legal API. Verify server-side DOS_API_KEY.",
        requestId
      );
    }
    if (err.status === 402) {
      return errorResponse(
        402,
        err.code ?? "PAYMENT_REQUIRED",
        "DOS Legal API quota or billing entitlement is required for this request.",
        requestId
      );
    }
    if (err.status === 403) {
      return errorResponse(
        403,
        err.code ?? "FORBIDDEN",
        "Access to this DOS Legal API resource is forbidden.",
        requestId
      );
    }
    if (err.status === 404) {
      return errorResponse(
        404,
        err.code ?? "NOT_FOUND",
        err.message,
        requestId
      );
    }
    if (err.status === 429) {
      return errorResponse(
        429,
        err.code ?? "RATE_LIMITED",
        "DOS Legal API rate limit exceeded. Please retry later.",
        requestId,
        retryHeaders
      );
    }
    if (err.status === 503) {
      return errorResponse(
        503,
        err.code ?? "SERVICE_UNAVAILABLE",
        "DOS Legal API is temporarily unavailable. Please retry shortly.",
        requestId,
        retryHeaders
      );
    }
    if (err.status >= 400 && err.status < 500) {
      return errorResponse(
        err.status,
        err.code ?? "UPSTREAM_CLIENT_ERROR",
        err.message,
        requestId
      );
    }
    return errorResponse(
      502,
      err.code ?? "UPSTREAM_ERROR",
      err.message,
      requestId
    );
  }

  const rawMessage =
    err instanceof Error ? err.message : "Upstream DOS Legal API error.";
  return errorResponse(502, "UPSTREAM_ERROR", rawMessage, requestId);
}

interface SearchEvidenceItem {
  doc_number?: string;
  node_uri?: string;
  title?: string;
  excerpt?: string;
  effectiveness_at_date?: string;
  [key: string]: unknown;
}

interface SearchPackResponse {
  evidence?: SearchEvidenceItem[];
  [key: string]: unknown;
}

async function handleSearchRoute(
  url: URL,
  config: LawAppConfig,
  requestId: string
): Promise<Response> {
  const q = url.searchParams.get("q")?.trim() ?? "";
  if (q.length === 0) {
    return errorResponse(
      400,
      "MISSING_QUERY",
      "Query parameter 'q' is required.",
      requestId
    );
  }
  if (q.length > 500) {
    return errorResponse(
      400,
      "QUERY_TOO_LONG",
      "Query parameter 'q' must be 500 characters or fewer.",
      requestId
    );
  }

  const domain = url.searchParams.get("domain")?.trim();
  const asOf =
    url.searchParams.get("as_of")?.trim() ||
    url.searchParams.get("as_of_date")?.trim() ||
    undefined;
  if (asOf && !isValidIsoDate(asOf)) {
    return errorResponse(
      400,
      "INVALID_DATE",
      "Query parameter 'as_of' must be a valid YYYY-MM-DD date.",
      requestId
    );
  }

  const limitRes = parsePositiveInt(url.searchParams.get("limit"), 1, 50);
  if (!limitRes.ok) {
    return errorResponse(
      400,
      "INVALID_LIMIT",
      "Query parameter 'limit' must be an integer between 1 and 50.",
      requestId
    );
  }

  try {
    const pack = await upstreamJsonRequest<SearchPackResponse>(
      config,
      "POST",
      "/search",
      {
        body: {
          query: q,
          ...(domain ? { domains: [domain] } : {}),
          ...(asOf ? { as_of_date: asOf } : {}),
          ...(limitRes.value !== undefined ? { limit: limitRes.value } : {}),
        },
        requestId,
      }
    );

    const evidence = Array.isArray(pack.evidence) ? pack.evidence : [];
    const citations = evidence.map((item) => ({
      ...item,
      is_vbhn: isConsolidatedLegalDocRef(item.node_uri, item.doc_number),
    }));

    return jsonResponse(
      200,
      {
        ...pack,
        citations,
      },
      { requestId }
    );
  } catch (err) {
    return mapUpstreamError(err, requestId);
  }
}

interface CatalogItem {
  doc_uri?: string;
  doc_number?: string;
  [key: string]: unknown;
}

interface CatalogResponse {
  items?: CatalogItem[];
  degraded?: boolean;
  [key: string]: unknown;
}

async function handleCatalogRoute(
  url: URL,
  config: LawAppConfig,
  requestId: string
): Promise<Response> {
  const rawQ = url.searchParams.get("q");
  const trimmedQ = rawQ?.trim();

  // Enforce q <= 160 chars strictly BEFORE any upstream HTTP call
  if (trimmedQ !== undefined && trimmedQ.length > CATALOG_QUERY_MAX_LEN) {
    return errorResponse(
      400,
      "INVALID_CATALOG_QUERY",
      `Catalog query 'q' must be ${CATALOG_QUERY_MAX_LEN} characters or fewer.`,
      requestId
    );
  }

  const domain = url.searchParams.get("domain")?.trim();
  const limitRes = parsePositiveInt(url.searchParams.get("limit"), 1, 100);
  if (!limitRes.ok) {
    return errorResponse(
      400,
      "INVALID_LIMIT",
      "Query parameter 'limit' must be an integer between 1 and 100.",
      requestId
    );
  }

  const offsetRes = parsePositiveInt(url.searchParams.get("offset"), 0, 10_000);
  if (!offsetRes.ok) {
    return errorResponse(
      400,
      "INVALID_OFFSET",
      "Query parameter 'offset' must be a non-negative integer.",
      requestId
    );
  }

  const effectiveLimit = limitRes.value ?? 20;
  const page =
    offsetRes.value !== undefined
      ? Math.floor(offsetRes.value / effectiveLimit) + 1
      : undefined;

  try {
    const catalog = await upstreamJsonRequest<CatalogResponse>(
      config,
      "GET",
      "/catalog",
      {
        query: {
          q: trimmedQ && trimmedQ.length > 0 ? trimmedQ : undefined,
          domain: domain || undefined,
          limit: limitRes.value,
          page,
        },
        requestId,
      }
    );

    const rawItems = Array.isArray(catalog.items) ? catalog.items : [];
    const items = rawItems.map((item) => ({
      ...item,
      is_vbhn: isConsolidatedLegalDocRef(item.doc_uri, item.doc_number),
    }));

    const isDegraded = catalog.degraded === true;
    return jsonResponse(
      200,
      {
        ...catalog,
        items,
        ...(isDegraded
          ? {
              warning:
                "Catalog search is currently operating in degraded mode; results may be partial and are not cached.",
            }
          : {}),
      },
      {
        cacheControl: isDegraded ? "no-store" : "private, max-age=60",
        requestId,
      }
    );
  } catch (err) {
    return mapUpstreamError(err, requestId);
  }
}

interface EffectivenessResponse {
  uri?: string;
  doc_number?: string;
  [key: string]: unknown;
}

async function handleEffectivenessRoute(
  url: URL,
  config: LawAppConfig,
  requestId: string
): Promise<Response> {
  const uri = url.searchParams.get("uri")?.trim() ?? "";
  if (uri.length === 0) {
    return errorResponse(
      400,
      "MISSING_URI",
      "Query parameter 'uri' (canonical ELI/AKN URI) is required.",
      requestId
    );
  }

  if (!isValidCanonicalUri(uri)) {
    return errorResponse(
      400,
      "INVALID_URI",
      "Query parameter 'uri' must be a valid canonical Vietnamese legal URI (e.g. vn/nd/2020/123-nd-cp).",
      requestId
    );
  }

  const rawAsOf = url.searchParams.get("as_of")?.trim();
  const asOfDate = rawAsOf && rawAsOf.length > 0 ? rawAsOf : todayIsoDate();
  if (!isValidIsoDate(asOfDate)) {
    return errorResponse(
      400,
      "INVALID_DATE",
      "Query parameter 'as_of' must be a valid YYYY-MM-DD date.",
      requestId
    );
  }

  try {
    const result = await upstreamJsonRequest<EffectivenessResponse>(
      config,
      "POST",
      "/effectiveness",
      {
        body: {
          doc_uri_or_node_uri: uri,
          as_of_date: asOfDate,
        },
        requestId,
      }
    );

    const isVbhn =
      isConsolidatedLegalDocRef(uri) ||
      isConsolidatedLegalDocRef(result.uri, result.doc_number);

    return jsonResponse(
      200,
      {
        ...result,
        is_vbhn: isVbhn,
        editorial_badge: isVbhn
          ? {
              kind: "vbhn",
              label: "VBHN (Editorial Consolidated Text)",
              notice:
                "Văn bản hợp nhất (VBHN) is an editorial consolidation; verify against underlying amending statutes for binding legal effect.",
            }
          : null,
      },
      { requestId }
    );
  } catch (err) {
    return mapUpstreamError(err, requestId);
  }
}

interface TemplateItem {
  id: string;
  file_type?: string;
  docx_download_path?: string | null;
  [key: string]: unknown;
}

interface TemplatesListResponse {
  items?: TemplateItem[];
  [key: string]: unknown;
}

async function handleTemplatesListRoute(
  url: URL,
  config: LawAppConfig,
  requestId: string
): Promise<Response> {
  const q = url.searchParams.get("q")?.trim();
  const category =
    url.searchParams.get("category")?.trim() ||
    url.searchParams.get("domain")?.trim();
  const docxParam = url.searchParams.get("docx")?.trim().toLowerCase();
  const docxOnly = docxParam === "true" || docxParam === "1";

  const limitRes = parsePositiveInt(url.searchParams.get("limit"), 1, 100);
  if (!limitRes.ok) {
    return errorResponse(
      400,
      "INVALID_LIMIT",
      "Query parameter 'limit' must be an integer between 1 and 100.",
      requestId
    );
  }

  try {
    const list = await upstreamJsonRequest<TemplatesListResponse>(
      config,
      "GET",
      "/templates",
      {
        query: {
          q: q || undefined,
          domain: category || undefined,
          limit: limitRes.value,
        },
        requestId,
      }
    );

    const rawItems = Array.isArray(list.items) ? list.items : [];
    const enrichedItems = rawItems
      .filter((item) =>
        docxOnly
          ? Boolean(item.docx_download_path) || item.file_type === "docx"
          : true
      )
      .map((item) => {
        const supportsDocx =
          Boolean(item.docx_download_path) || item.file_type === "docx";
        return {
          ...item,
          docx_export_url: supportsDocx
            ? `/api/law/templates/${encodeURIComponent(item.id)}?docx=1`
            : null,
        };
      });

    return jsonResponse(
      200,
      {
        ...list,
        items: enrichedItems,
      },
      { requestId }
    );
  } catch (err) {
    return mapUpstreamError(err, requestId);
  }
}

async function handleTemplateDetailRoute(
  rawId: string,
  url: URL,
  forceDocx: boolean,
  config: LawAppConfig,
  requestId: string
): Promise<Response> {
  let templateId: string;
  try {
    templateId = decodeURIComponent(rawId).trim();
  } catch {
    return errorResponse(
      400,
      "INVALID_TEMPLATE_ID",
      "Template ID contains invalid URI encoding.",
      requestId
    );
  }

  if (!isValidTemplateId(templateId)) {
    return errorResponse(
      400,
      "INVALID_TEMPLATE_ID",
      "Template ID is not a valid DOS Legal template identifier.",
      requestId
    );
  }

  const docxParam = url.searchParams.get("docx")?.trim().toLowerCase();
  const wantsDocx = forceDocx || docxParam === "1" || docxParam === "true";

  if (wantsDocx && !isValidCuratedTemplateId(templateId)) {
    return errorResponse(
      400,
      "INVALID_TEMPLATE_ID",
      "Binary .docx export requires a curated template ID (curated:<slug>).",
      requestId
    );
  }

  const asOf =
    url.searchParams.get("as_of")?.trim() ||
    url.searchParams.get("as_of_date")?.trim() ||
    undefined;
  if (asOf && !isValidIsoDate(asOf)) {
    return errorResponse(
      400,
      "INVALID_DATE",
      "Query parameter 'as_of' must be a valid YYYY-MM-DD date.",
      requestId
    );
  }

  try {
    if (wantsDocx) {
      const docx = await upstreamBinaryRequest(
        config,
        `/templates/${encodeURIComponent(templateId)}/docx`,
        requestId
      );
      const rawSafeName = (docx.filename ?? `${templateId}.docx`)
        .replace(/[^a-zA-Z0-9._-]/g, "_")
        .replace(/^\.+/, "");
      const safeFilename =
        rawSafeName.length > 0
          ? rawSafeName.endsWith(".docx")
            ? rawSafeName
            : `${rawSafeName}.docx`
          : "template.docx";
      const docxMime =
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      const safeContentType =
        docx.contentType === "application/octet-stream"
          ? "application/octet-stream"
          : docxMime;

      const bodyBytes = new Uint8Array(docx.bytes);
      return new Response(bodyBytes, {
        status: 200,
        headers: {
          "Content-Type": safeContentType,
          "Content-Disposition": `attachment; filename="${safeFilename}"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
          "X-Request-Id": requestId,
        },
      });
    }

    const detail = await upstreamJsonRequest<TemplateItem>(
      config,
      "GET",
      `/templates/${encodeURIComponent(templateId)}`,
      {
        query: asOf ? { as_of_date: asOf } : undefined,
        requestId,
      }
    );
    const supportsDocx =
      Boolean(detail.docx_download_path) || detail.file_type === "docx";

    return jsonResponse(
      200,
      {
        ...detail,
        docx_export_url: supportsDocx
          ? `/api/law/templates/${encodeURIComponent(detail.id ?? templateId)}?docx=1`
          : null,
      },
      { requestId }
    );
  } catch (err) {
    return mapUpstreamError(err, requestId);
  }
}

async function handleRiskRoute(
  req: Request,
  config: LawAppConfig,
  requestId: string
): Promise<Response> {
  let rawBytes: Uint8Array;
  try {
    rawBytes = await readBoundedRawBody(req, MAX_JSON_API_BODY_BYTES);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return errorResponse(
        413,
        "PAYLOAD_TOO_LARGE",
        "Risk check request body exceeds 64 KiB limit.",
        requestId
      );
    }
    return errorResponse(
      400,
      "BODY_READ_ERROR",
      "Failed to read request body.",
      requestId
    );
  }

  let parsed: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(rawBytes);
    parsed = JSON.parse(text);
  } catch {
    return errorResponse(
      400,
      "INVALID_JSON",
      "Request body must be valid UTF-8 JSON.",
      requestId
    );
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return errorResponse(
      400,
      "INVALID_BODY",
      "Request body must be a JSON object.",
      requestId
    );
  }

  const body = parsed as Record<string, unknown>;
  const rawTaxCode =
    typeof body.tax_code === "string" ? body.tax_code.trim() : "";
  const rawInvoiceDate =
    typeof body.invoice_date === "string" ? body.invoice_date.trim() : "";

  if (!isValidTaxCode(rawTaxCode)) {
    return errorResponse(
      400,
      "INVALID_TAX_CODE",
      "Field 'tax_code' must be a valid Vietnamese MST (10 digits, 10-3 branch, or 12 digits).",
      requestId
    );
  }

  try {
    if (rawInvoiceDate.length > 0) {
      if (!isValidIsoDate(rawInvoiceDate)) {
        return errorResponse(
          400,
          "INVALID_INVOICE_DATE",
          "Field 'invoice_date' must be a valid YYYY-MM-DD date.",
          requestId
        );
      }

      const invoicePayload: Record<string, unknown> = {
        tax_code: rawTaxCode,
        invoice_date: rawInvoiceDate,
      };
      if (typeof body.invoice_amount_vnd === "number") {
        if (
          !Number.isFinite(body.invoice_amount_vnd) ||
          body.invoice_amount_vnd < 0
        ) {
          return errorResponse(
            400,
            "INVALID_INVOICE_AMOUNT",
            "Field 'invoice_amount_vnd' must be a non-negative finite number.",
            requestId
          );
        }
        invoicePayload.invoice_amount_vnd = body.invoice_amount_vnd;
      }
      if (typeof body.same_day_total_vnd === "number") {
        if (
          !Number.isFinite(body.same_day_total_vnd) ||
          body.same_day_total_vnd < 0
        ) {
          return errorResponse(
            400,
            "INVALID_INVOICE_AMOUNT",
            "Field 'same_day_total_vnd' must be a non-negative finite number.",
            requestId
          );
        }
        invoicePayload.same_day_total_vnd = body.same_day_total_vnd;
      }
      if (typeof body.invoice_type === "string") {
        if (!VALID_INVOICE_TYPES.has(body.invoice_type)) {
          return errorResponse(
            400,
            "INVALID_INVOICE_TYPE",
            "Field 'invoice_type' must be vat_einvoice, sales_einvoice, or pos_cash_register.",
            requestId
          );
        }
        invoicePayload.invoice_type = body.invoice_type;
      }

      const result = await upstreamJsonRequest<Record<string, unknown>>(
        config,
        "POST",
        "/risk/invoice-check",
        { body: invoicePayload, requestId }
      );
      return jsonResponse(
        200,
        { mode: "invoice_vendor_risk", result },
        { requestId }
      );
    }

    const riskPayload: Record<string, unknown> = {
      tax_code: rawTaxCode,
      ...(typeof body.include_industries === "boolean"
        ? { include_industries: body.include_industries }
        : {}),
      ...(typeof body.include_fuzzy_matches === "boolean"
        ? { include_fuzzy_matches: body.include_fuzzy_matches }
        : {}),
      ...(typeof body.force_refresh === "boolean"
        ? { force_refresh: body.force_refresh }
        : {}),
    };

    const result = await upstreamJsonRequest<Record<string, unknown>>(
      config,
      "POST",
      "/risk/lookup",
      { body: riskPayload, requestId }
    );
    return jsonResponse(200, { mode: "business_risk", result }, { requestId });
  } catch (err) {
    return mapUpstreamError(err, requestId);
  }
}

function annotateDvcqgProcedureItem(item: unknown): unknown {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return item;
  }
  const rec = item as Record<string, unknown>;
  const rawSourceUrl =
    typeof rec.source_url === "string" ? rec.source_url : null;
  const safeSourceUrl = sanitizeDvcqgPortalUrl(rawSourceUrl);
  return {
    ...rec,
    safe_source_url: safeSourceUrl,
    source_url_verified: safeSourceUrl !== null,
  };
}

async function handleHsCodesListRoute(
  url: URL,
  config: LawAppConfig,
  requestId: string
): Promise<Response> {
  const rawQ = url.searchParams.get("q");
  const trimmedQ = rawQ?.trim();
  if (trimmedQ !== undefined && trimmedQ.length > HS_CODE_QUERY_MAX_LEN) {
    return errorResponse(
      400,
      "HS_QUERY_TOO_LONG",
      `Query parameter 'q' must be ${HS_CODE_QUERY_MAX_LEN} characters or fewer.`,
      requestId
    );
  }

  const chapter = url.searchParams.get("chapter")?.trim();
  if (chapter && !isValidHsChapter(chapter)) {
    return errorResponse(
      400,
      "INVALID_HS_CHAPTER",
      "Query parameter 'chapter' must be a 2-digit ASCII HS chapter (00..99).",
      requestId
    );
  }

  const levelRes = parsePositiveInt(url.searchParams.get("level"), 2, 8);
  if (
    !levelRes.ok ||
    (levelRes.value !== undefined && !VALID_HS_CODE_LEVELS.has(levelRes.value))
  ) {
    return errorResponse(
      400,
      "INVALID_HS_LEVEL",
      "Query parameter 'level' must be one of 2, 4, 6, or 8.",
      requestId
    );
  }

  const regime = url.searchParams.get("regime")?.trim();
  if (regime && !VALID_HS_TARIFF_REGIMES.has(regime)) {
    return errorResponse(
      400,
      "INVALID_TARIFF_REGIME",
      "Query parameter 'regime' is not a recognized HS tariff regime.",
      requestId
    );
  }

  const asOf =
    url.searchParams.get("as_of")?.trim() ||
    url.searchParams.get("as_of_date")?.trim() ||
    undefined;
  if (asOf && !isValidIsoDate(asOf)) {
    return errorResponse(
      400,
      "INVALID_DATE",
      "Query parameter 'as_of' must be a valid YYYY-MM-DD date.",
      requestId
    );
  }

  const pageRes = parsePositiveInt(url.searchParams.get("page"), 1, 200);
  if (!pageRes.ok) {
    return errorResponse(
      400,
      "INVALID_PAGE",
      "Query parameter 'page' must be an integer between 1 and 200.",
      requestId
    );
  }

  const limitRes = parsePositiveInt(url.searchParams.get("limit"), 1, 50);
  if (!limitRes.ok) {
    return errorResponse(
      400,
      "INVALID_LIMIT",
      "Query parameter 'limit' must be an integer between 1 and 50.",
      requestId
    );
  }

  try {
    const result = await upstreamJsonRequest<Record<string, unknown>>(
      config,
      "GET",
      "/hs-codes",
      {
        query: {
          q: trimmedQ && trimmedQ.length > 0 ? trimmedQ : undefined,
          chapter: chapter || undefined,
          level: levelRes.value,
          regime: regime || undefined,
          as_of: asOf || undefined,
          page: pageRes.value,
          limit: limitRes.value,
        },
        requestId,
      }
    );
    const isDegraded = result.degraded === true;
    return jsonResponse(
      200,
      {
        ...result,
        disclaimer: {
          en: HS_CUSTOMS_DISCLAIMER_EN,
          vi: HS_CUSTOMS_DISCLAIMER_VI,
        },
      },
      {
        cacheControl: isDegraded ? "no-store" : "private, max-age=60",
        requestId,
      }
    );
  } catch (err) {
    return mapUpstreamError(err, requestId);
  }
}

async function handleHsCodeDetailRoute(
  rawCode: string,
  url: URL,
  config: LawAppConfig,
  requestId: string
): Promise<Response> {
  let decodedCode: string;
  try {
    decodedCode = decodeURIComponent(rawCode).trim();
  } catch {
    return errorResponse(
      400,
      "INVALID_HS_CODE",
      "HS code contains invalid URI encoding.",
      requestId
    );
  }

  const normalizedCode = normalizeHsCodeInput(decodedCode);
  if (normalizedCode === null) {
    return errorResponse(
      400,
      "INVALID_HS_CODE",
      "HS code must be 2, 4, 6, or 8 ASCII digits (optional '.' or space separators).",
      requestId
    );
  }

  const regime = url.searchParams.get("regime")?.trim();
  if (regime && !VALID_HS_TARIFF_REGIMES.has(regime)) {
    return errorResponse(
      400,
      "INVALID_TARIFF_REGIME",
      "Query parameter 'regime' is not a recognized HS tariff regime.",
      requestId
    );
  }

  const asOf =
    url.searchParams.get("as_of")?.trim() ||
    url.searchParams.get("as_of_date")?.trim() ||
    undefined;
  if (asOf && !isValidIsoDate(asOf)) {
    return errorResponse(
      400,
      "INVALID_DATE",
      "Query parameter 'as_of' must be a valid YYYY-MM-DD date.",
      requestId
    );
  }

  try {
    const detail = await upstreamJsonRequest<Record<string, unknown>>(
      config,
      "GET",
      `/hs-codes/${encodeURIComponent(normalizedCode)}`,
      {
        query: {
          regime: regime || undefined,
          as_of: asOf || undefined,
        },
        requestId,
      }
    );
    const isDegraded = detail.degraded === true;
    return jsonResponse(
      200,
      {
        ...detail,
        disclaimer: {
          en: HS_CUSTOMS_DISCLAIMER_EN,
          vi: HS_CUSTOMS_DISCLAIMER_VI,
        },
      },
      {
        cacheControl: isDegraded ? "no-store" : "private, max-age=60",
        requestId,
      }
    );
  } catch (err) {
    return mapUpstreamError(err, requestId);
  }
}

async function handleHsTariffCalculateRoute(
  req: Request,
  config: LawAppConfig,
  requestId: string
): Promise<Response> {
  let rawBytes: Uint8Array;
  try {
    rawBytes = await readBoundedRawBody(req, MAX_JSON_API_BODY_BYTES);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return errorResponse(
        413,
        "PAYLOAD_TOO_LARGE",
        "Tariff calculation request body exceeds 64 KiB limit.",
        requestId
      );
    }
    return errorResponse(
      400,
      "BODY_READ_ERROR",
      "Failed to read request body.",
      requestId
    );
  }

  let parsed: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(rawBytes);
    parsed = JSON.parse(text);
  } catch {
    return errorResponse(
      400,
      "INVALID_JSON",
      "Request body must be valid UTF-8 JSON.",
      requestId
    );
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return errorResponse(
      400,
      "INVALID_BODY",
      "Request body must be a JSON object.",
      requestId
    );
  }

  const body = parsed as Record<string, unknown>;
  const hsCode =
    typeof body.hs_code === "string" ? normalizeHsCodeInput(body.hs_code) : null;
  if (hsCode === null) {
    return errorResponse(
      400,
      "INVALID_HS_CODE",
      "Field 'hs_code' must be a valid 2-, 4-, 6-, or 8-digit HS code.",
      requestId
    );
  }

  const cifValue = body.cif_value;
  if (
    typeof cifValue !== "number" ||
    !Number.isFinite(cifValue) ||
    cifValue <= 0 ||
    cifValue > 1e15
  ) {
    return errorResponse(
      400,
      "INVALID_CIF_VALUE",
      "Field 'cif_value' must be a finite positive number <= 1e15.",
      requestId
    );
  }

  const rawCurrency = body.currency;
  let currency: string | undefined;
  if (rawCurrency !== undefined) {
    if (
      typeof rawCurrency !== "string" ||
      !VALID_HS_TARIFF_CURRENCIES.has(rawCurrency)
    ) {
      return errorResponse(
        400,
        "INVALID_CURRENCY",
        "Field 'currency' must be 'VND' or 'USD'.",
        requestId
      );
    }
    currency = rawCurrency;
  }

  const exchangeRateVnd = body.exchange_rate_vnd;
  if (
    exchangeRateVnd !== undefined &&
    (typeof exchangeRateVnd !== "number" ||
      !Number.isFinite(exchangeRateVnd) ||
      exchangeRateVnd <= 0 ||
      exchangeRateVnd > 1e9)
  ) {
    return errorResponse(
      400,
      "INVALID_EXCHANGE_RATE",
      "Field 'exchange_rate_vnd' must be a finite positive number <= 1e9.",
      requestId
    );
  }
  if (currency === "USD" && exchangeRateVnd === undefined) {
    return errorResponse(
      400,
      "MISSING_EXCHANGE_RATE",
      "Field 'exchange_rate_vnd' is required when currency is 'USD'.",
      requestId
    );
  }

  const rawRegime = body.regime;
  let regime: string | undefined;
  if (rawRegime !== undefined) {
    if (
      typeof rawRegime !== "string" ||
      !VALID_HS_TARIFF_REGIMES.has(rawRegime)
    ) {
      return errorResponse(
        400,
        "INVALID_TARIFF_REGIME",
        "Field 'regime' is not a recognized HS tariff regime.",
        requestId
      );
    }
    regime = rawRegime;
  }

  const vatRatePct = body.vat_rate_pct;
  if (
    vatRatePct !== undefined &&
    (typeof vatRatePct !== "number" ||
      !Number.isFinite(vatRatePct) ||
      vatRatePct < 0 ||
      vatRatePct > 100)
  ) {
    return errorResponse(
      400,
      "INVALID_VAT_RATE",
      "Field 'vat_rate_pct' must be between 0 and 100.",
      requestId
    );
  }

  const sctRatePct = body.sct_rate_pct;
  if (
    sctRatePct !== undefined &&
    (typeof sctRatePct !== "number" ||
      !Number.isFinite(sctRatePct) ||
      sctRatePct < 0 ||
      sctRatePct > 500)
  ) {
    return errorResponse(
      400,
      "INVALID_SCT_RATE",
      "Field 'sct_rate_pct' must be between 0 and 500.",
      requestId
    );
  }

  const rawAsOf = body.as_of;
  let asOf: string | undefined;
  if (rawAsOf !== undefined) {
    if (typeof rawAsOf !== "string" || !isValidIsoDate(rawAsOf.trim())) {
      return errorResponse(
        400,
        "INVALID_DATE",
        "Field 'as_of' must be a valid YYYY-MM-DD date.",
        requestId
      );
    }
    asOf = rawAsOf.trim();
  }

  try {
    const result = await upstreamJsonRequest<Record<string, unknown>>(
      config,
      "POST",
      "/hs-codes/calculate",
      {
        body: {
          hs_code: hsCode,
          cif_value: cifValue,
          ...(currency !== undefined ? { currency } : {}),
          ...(typeof exchangeRateVnd === "number"
            ? { exchange_rate_vnd: exchangeRateVnd }
            : {}),
          ...(regime !== undefined ? { regime } : {}),
          ...(typeof vatRatePct === "number"
            ? { vat_rate_pct: vatRatePct }
            : {}),
          ...(typeof sctRatePct === "number"
            ? { sct_rate_pct: sctRatePct }
            : {}),
          ...(asOf ? { as_of: asOf } : {}),
        },
        requestId,
      }
    );
    return jsonResponse(
      200,
      {
        ...result,
        disclaimer: {
          en: HS_CUSTOMS_DISCLAIMER_EN,
          vi: HS_CUSTOMS_DISCLAIMER_VI,
        },
      },
      { cacheControl: "no-store", requestId }
    );
  } catch (err) {
    return mapUpstreamError(err, requestId);
  }
}

async function handleProceduresListRoute(
  url: URL,
  config: LawAppConfig,
  requestId: string
): Promise<Response> {
  const rawQ = url.searchParams.get("q");
  const trimmedQ = rawQ?.trim();
  if (trimmedQ !== undefined && trimmedQ.length > PROCEDURE_QUERY_MAX_LEN) {
    return errorResponse(
      400,
      "PROCEDURE_QUERY_TOO_LONG",
      `Query parameter 'q' must be ${PROCEDURE_QUERY_MAX_LEN} characters or fewer.`,
      requestId
    );
  }

  const level = url.searchParams.get("level")?.trim();
  if (level && !VALID_PROCEDURE_LEVELS.has(level)) {
    return errorResponse(
      400,
      "INVALID_PROCEDURE_LEVEL",
      "Query parameter 'level' must be 'ministry', 'province', or 'ward'.",
      requestId
    );
  }

  const agencyCode = url.searchParams.get("agency_code")?.trim();
  if (agencyCode && agencyCode.length > 64) {
    return errorResponse(
      400,
      "INVALID_AGENCY_CODE",
      "Query parameter 'agency_code' must be at most 64 characters.",
      requestId
    );
  }

  const category = url.searchParams.get("category")?.trim();
  if (category && category.length > 200) {
    return errorResponse(
      400,
      "INVALID_CATEGORY",
      "Query parameter 'category' must be at most 200 characters.",
      requestId
    );
  }

  const rawFullProcess = url.searchParams.get("full_process")?.trim().toLowerCase();
  let fullProcess: string | undefined;
  if (rawFullProcess && rawFullProcess.length > 0) {
    if (rawFullProcess === "true" || rawFullProcess === "1") {
      fullProcess = "true";
    } else if (rawFullProcess === "false" || rawFullProcess === "0") {
      fullProcess = "false";
    } else {
      return errorResponse(
        400,
        "INVALID_FULL_PROCESS",
        "Query parameter 'full_process' must be a boolean.",
        requestId
      );
    }
  }

  const pageRes = parsePositiveInt(url.searchParams.get("page"), 1, 1000);
  if (!pageRes.ok) {
    return errorResponse(
      400,
      "INVALID_PAGE",
      "Query parameter 'page' must be an integer between 1 and 1000.",
      requestId
    );
  }

  const pageSizeRes = parsePositiveInt(url.searchParams.get("page_size"), 1, 50);
  if (!pageSizeRes.ok) {
    return errorResponse(
      400,
      "INVALID_PAGE_SIZE",
      "Query parameter 'page_size' must be an integer between 1 and 50.",
      requestId
    );
  }

  try {
    const result = await upstreamJsonRequest<Record<string, unknown>>(
      config,
      "GET",
      "/procedures",
      {
        query: {
          q: trimmedQ && trimmedQ.length > 0 ? trimmedQ : undefined,
          level: level || undefined,
          agency_code: agencyCode || undefined,
          category: category || undefined,
          full_process: fullProcess,
          page: pageRes.value,
          page_size: pageSizeRes.value,
        },
        requestId,
      }
    );
    const rawItems = Array.isArray(result.items) ? result.items : [];
    const items = rawItems.map((item) => annotateDvcqgProcedureItem(item));
    const isDegraded = result.degraded === true;

    return jsonResponse(
      200,
      {
        ...result,
        items,
        disclaimer: {
          en: TTHC_PROCEDURE_DISCLAIMER_EN,
          vi: TTHC_PROCEDURE_DISCLAIMER_VI,
        },
      },
      {
        cacheControl: isDegraded ? "no-store" : "private, max-age=60",
        requestId,
      }
    );
  } catch (err) {
    return mapUpstreamError(err, requestId);
  }
}

async function handleProcedureDetailRoute(
  rawId: string,
  url: URL,
  config: LawAppConfig,
  requestId: string
): Promise<Response> {
  let codeOrSlug: string;
  try {
    codeOrSlug = decodeURIComponent(rawId).trim();
  } catch {
    return errorResponse(
      400,
      "INVALID_PROCEDURE_ID",
      "Procedure code or slug contains invalid URI encoding.",
      requestId
    );
  }

  if (!isValidProcedureCodeOrSlug(codeOrSlug)) {
    return errorResponse(
      400,
      "INVALID_PROCEDURE_ID",
      "Procedure code or slug must be 1..200 ASCII alphanumeric/dot/underscore/hyphen characters.",
      requestId
    );
  }

  const asOfDate =
    url.searchParams.get("as_of_date")?.trim() ||
    url.searchParams.get("as_of")?.trim() ||
    undefined;
  if (asOfDate && !isValidIsoDate(asOfDate)) {
    return errorResponse(
      400,
      "INVALID_DATE",
      "Query parameter 'as_of_date' must be a valid YYYY-MM-DD date.",
      requestId
    );
  }

  try {
    const detail = await upstreamJsonRequest<Record<string, unknown>>(
      config,
      "GET",
      `/procedures/${encodeURIComponent(codeOrSlug)}`,
      {
        query: asOfDate ? { as_of_date: asOfDate } : undefined,
        requestId,
      }
    );
    const annotated = annotateDvcqgProcedureItem(detail) as Record<
      string,
      unknown
    >;
    const isDegraded = detail.degraded === true;

    return jsonResponse(
      200,
      {
        ...annotated,
        disclaimer: {
          en: TTHC_PROCEDURE_DISCLAIMER_EN,
          vi: TTHC_PROCEDURE_DISCLAIMER_VI,
        },
      },
      {
        cacheControl: isDegraded ? "no-store" : "private, max-age=60",
        requestId,
      }
    );
  } catch (err) {
    return mapUpstreamError(err, requestId);
  }
}

async function handleHomePageRoute(
  url: URL,
  config: LawAppConfig,
  requestId: string
): Promise<Response> {
  const query = url.searchParams.get("q")?.trim() ?? "";
  const domain = url.searchParams.get("domain")?.trim() ?? "";
  const asOf = url.searchParams.get("as_of")?.trim() ?? "";
  const degradedFlag = url.searchParams.get("degraded") === "1";

  let citations: HomeCitationCard[] | undefined;
  let errorMessage: string | undefined;

  if (query.length > 0 && url.searchParams.get("ssr") === "1") {
    if (query.length > 500) {
      errorMessage = "Query parameter 'q' must be 500 characters or fewer.";
    } else {
      try {
        const pack = await upstreamJsonRequest<SearchPackResponse>(
          config,
          "POST",
          "/search",
          {
            body: {
              query,
              ...(domain ? { domains: [domain] } : {}),
              ...(asOf && isValidIsoDate(asOf) ? { as_of_date: asOf } : {}),
              limit: 5,
            },
            requestId,
          }
        );
        const evidence = Array.isArray(pack.evidence) ? pack.evidence : [];
        citations = evidence.map((item) => ({
          docNumber: String(item.doc_number ?? ""),
          nodeUri: String(item.node_uri ?? ""),
          title: typeof item.title === "string" ? item.title : undefined,
          excerpt: String(item.excerpt ?? ""),
          effectivenessStatus:
            typeof item.effectiveness_at_date === "string"
              ? item.effectiveness_at_date
              : undefined,
          isVbhn: isConsolidatedLegalDocRef(item.node_uri, item.doc_number),
        }));
      } catch (err) {
        errorMessage = redactSecrets(
          err instanceof Error ? err.message : "Failed to load legal citations."
        );
      }
    }
  }

  return createHtmlResponse(
    renderHomePage({
      query,
      domain,
      asOf,
      degraded: degradedFlag,
      citations,
      errorMessage,
    }),
    200,
    requestId
  );
}

function defaultLogger(entry: StructuredLogEntry): void {
  console.log(JSON.stringify(entry));
}

async function routeRequest(
  req: Request,
  url: URL,
  pathname: string,
  method: string,
  config: LawAppConfig,
  requestId: string
): Promise<Response> {
  if (pathname === "/") {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /.",
        requestId
      );
    }
    return handleHomePageRoute(url, config, requestId);
  }

  if (pathname === "/health") {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /health.",
        requestId
      );
    }
    return jsonResponse(
      200,
      {
        ok: true,
        service: "dos-law-deno-deploy",
        version: APP_VERSION,
        runtime: "deno",
        configured: {
          api_key: Boolean(config.apiKey?.trim()),
          webhook_secret:
            (config.webhookSecret?.trim().length ?? 0) >=
            MIN_WEBHOOK_SECRET_LENGTH,
        },
      },
      { requestId }
    );
  }

  if (pathname === "/api/law/search") {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/search.",
        requestId
      );
    }
    return handleSearchRoute(url, config, requestId);
  }

  if (pathname === "/api/law/catalog") {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/catalog.",
        requestId
      );
    }
    return handleCatalogRoute(url, config, requestId);
  }

  if (pathname === "/api/law/effectiveness") {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/effectiveness.",
        requestId
      );
    }
    return handleEffectivenessRoute(url, config, requestId);
  }

  if (pathname === "/api/law/templates") {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/templates.",
        requestId
      );
    }
    return handleTemplatesListRoute(url, config, requestId);
  }

  if (pathname.startsWith("/api/law/templates/")) {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/templates/:id.",
        requestId
      );
    }
    const suffix = pathname.slice("/api/law/templates/".length);
    const docxMatch = /^([^/]+)\/docx$/.exec(suffix);
    if (docxMatch && docxMatch[1]) {
      return handleTemplateDetailRoute(
        docxMatch[1],
        url,
        true,
        config,
        requestId
      );
    }
    if (suffix.length > 0 && !suffix.includes("/")) {
      return handleTemplateDetailRoute(suffix, url, false, config, requestId);
    }
    return errorResponse(
      404,
      "NOT_FOUND",
      "Template route not found.",
      requestId
    );
  }

  if (pathname === "/api/law/risk") {
    if (method !== "POST") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use POST for /api/law/risk.",
        requestId
      );
    }
    return handleRiskRoute(req, config, requestId);
  }

  if (pathname === "/api/law/hs-codes") {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/hs-codes.",
        requestId
      );
    }
    return handleHsCodesListRoute(url, config, requestId);
  }

  if (pathname === "/api/law/hs-codes/calculate") {
    if (method !== "POST") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use POST for /api/law/hs-codes/calculate.",
        requestId
      );
    }
    return handleHsTariffCalculateRoute(req, config, requestId);
  }

  if (pathname.startsWith("/api/law/hs-codes/")) {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/hs-codes/:code.",
        requestId
      );
    }
    const suffix = pathname.slice("/api/law/hs-codes/".length);
    if (suffix.length > 0 && !suffix.includes("/")) {
      return handleHsCodeDetailRoute(suffix, url, config, requestId);
    }
    return errorResponse(404, "NOT_FOUND", "HS code route not found.", requestId);
  }

  if (pathname === "/api/law/procedures") {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/procedures.",
        requestId
      );
    }
    return handleProceduresListRoute(url, config, requestId);
  }

  if (pathname.startsWith("/api/law/procedures/")) {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/procedures/:codeOrSlug.",
        requestId
      );
    }
    const suffix = pathname.slice("/api/law/procedures/".length);
    if (suffix.length > 0 && !suffix.includes("/")) {
      return handleProcedureDetailRoute(suffix, url, config, requestId);
    }
    return errorResponse(
      404,
      "NOT_FOUND",
      "Procedure route not found.",
      requestId
    );
  }

  if (pathname === "/api/law/webhooks/legal-watch") {
    return handleLegalWatchWebhook(req, {
      webhookSecret: config.webhookSecret,
      replayStore: config.replayStore,
      replayTtlMs: config.replayTtlMs,
      toleranceSeconds: config.webhookToleranceSeconds,
      nowSeconds: config.webhookNowSeconds,
      requestId,
      redact: redactSecrets,
      onEvent: config.onWebhookEvent,
    });
  }

  return errorResponse(404, "NOT_FOUND", "Route not found.", requestId);
}

/**
 * Web-Standard `Request` -> `Response` router implementing `GET /`,
 * `GET /health`, and all 6 canonical Edge BFF & Legal Watch routes with
 * structured JSON logging and `crypto.randomUUID()` request correlation.
 */
export async function handleLawRequest(
  req: Request,
  config: LawAppConfig
): Promise<Response> {
  const startedAt = performance.now();
  const requestId = crypto.randomUUID();
  const method = req.method.toUpperCase();
  const log = config.logger ?? defaultLogger;

  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    const res = errorResponse(
      400,
      "INVALID_URL",
      "Malformed request URL.",
      requestId
    );
    log({
      timestamp: new Date().toISOString(),
      level: "warn",
      request_id: requestId,
      method,
      path: "<invalid>",
      status: res.status,
      duration_ms: Math.round(performance.now() - startedAt),
    });
    return res;
  }

  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  let response: Response;
  try {
    response = await routeRequest(
      req,
      url,
      pathname,
      method,
      config,
      requestId
    );
  } catch (err) {
    response = errorResponse(
      500,
      "INTERNAL_ERROR",
      err instanceof Error ? err.message : "Unexpected server error.",
      requestId
    );
  }

  log({
    timestamp: new Date().toISOString(),
    level:
      response.status >= 500
        ? "error"
        : response.status >= 400
          ? "warn"
          : "info",
    request_id: requestId,
    method,
    path: pathname,
    status: response.status,
    duration_ms: Math.round(performance.now() - startedAt),
  });

  return response;
}
