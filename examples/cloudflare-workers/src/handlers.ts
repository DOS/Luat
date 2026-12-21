import {
  DEFAULT_REPLAY_TTL_SECONDS,
  constantTimeEqualBytes,
  handleLegalWatchWebhook,
  InMemoryReplayStore,
  PayloadTooLargeError,
  readBoundedRequestBody,
  type LegalWatchWebhookMetadata,
  type ReplayStore,
} from "./webhook.ts";

export const DEFAULT_LAW_BASE_URL = "https://api.dos.ai/v1/law";
export const WORKER_VERSION = "0.33.0";
export const CATALOG_QUERY_MAX_LEN = 160;
export const MAX_RISK_BODY_BYTES = 64 * 1024; // 64 KiB
export const MAX_UPSTREAM_JSON_BYTES = 4 * 1024 * 1024; // 4 MiB
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 15_000;

export const DEGRADED_CATALOG_WARNING =
  "Catalog search is currently operating in degraded mode; results may be partial and are not cached.";
export const VBHN_EDITORIAL_BADGE =
  "VBHN — Văn bản hợp nhất (editorial consolidation; verify original amending acts)";

const BASE_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
};

const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set([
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

const SEGMENT_DEPTH: Readonly<Record<string, number>> = {
  part: 1,
  ch: 2,
  sec: 3,
  art: 4,
  cl: 5,
  pt: 6,
  app: 1,
};

const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const DOS_KEY_RE = /\bdos_sk_[A-Za-z0-9_-]{4,}/g;
const BEARER_RE = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi;
const AUTH_HEADER_RE = /\b(Authorization)\s*[:=]\s*[^\r\n,;]+/gi;
const API_KEY_HEADER_RE = /\b(X-API-Key)\s*[:=]\s*[^\r\n,;]+/gi;

const ISO_DATE_RE = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
const YEAR_PATTERN = /^(19\d{2}|20\d{2}|21\d{2})$/;
const DOC_NUMBER_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const NODE_SEGMENT_PATTERN =
  /^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const CONSOLIDATED_URI_PREFIX_PATTERN = /^vn\/vbhn\//i;
const CONSOLIDATED_DOC_NUMBER_PATTERN = /(?:^|[\/\s-])vbhn(?:[\/\s-]|$)/i;
const VIETNAM_TAX_CODE_RE = /^(?:[0-9]{10}(?:-[0-9]{3})?|[0-9]{12})$/;
const CURATED_TEMPLATE_ID_RE = /^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TEMPLATE_ID_RE =
  /^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$/;

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder("utf-8", { fatal: false });

export class InvalidBaseUrlError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "InvalidBaseUrlError";
  }
}

export class UpstreamApiError extends Error {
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
 * Worker runtime environment bindings.
 * When deploying with Cloudflare Wrangler, run `wrangler types` to keep
 * generated binding types synchronized with `wrangler.jsonc`.
 */
export interface WorkerEnv {
  DOS_LAW_BASE_URL?: string;
  DOS_API_KEY?: string;
  DOS_LAW_WEBHOOK_SECRET?: string;
  /**
   * Optional shared token for authenticating callers to `/api/law/*` BFF routes
   * via `X-BFF-Token` or `Authorization: Bearer <token>`. Set via
   * `wrangler secret put BFF_CLIENT_TOKEN` (or front the Worker with Cloudflare Access).
   */
  BFF_CLIENT_TOKEN?: string;
  LEGAL_WATCH_REPLAY_KV?: ReplayStore;
}

export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface WorkerHandlerOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  replayStore?: ReplayStore;
  replayTtlSeconds?: number;
  webhookToleranceSeconds?: number;
  nowSeconds?: () => number;
  logger?: (entry: Record<string, unknown>, level: "info" | "warn" | "error") => void;
  onWebhookEvent?: (
    event: Record<string, unknown>,
    meta: LegalWatchWebhookMetadata
  ) => void | Promise<void>;
  onRequestComplete?: (summary: {
    requestId: string;
    method: string;
    path: string;
    status: number;
  }) => Promise<void>;
}

/**
 * Validates the upstream DOS Legal API base URL.
 * Allows `https://` for remote endpoints, or `http://` strictly on exact loopback hosts
 * (`127.0.0.1`, `localhost`, `[::1]`) without embedded credentials or control characters.
 */
export function validateLawBaseUrl(rawUrl: string): string {
  if (typeof rawUrl !== "string" || ASCII_CONTROL_RE.test(rawUrl)) {
    throw new InvalidBaseUrlError(
      "DOS_LAW_BASE_URL must be a valid URL string."
    );
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || /\s/.test(trimmed)) {
    throw new InvalidBaseUrlError(
      "DOS_LAW_BASE_URL must not be empty or contain spaces."
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new InvalidBaseUrlError(
      "DOS_LAW_BASE_URL is not a syntactically valid URL."
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new InvalidBaseUrlError(
      "DOS_LAW_BASE_URL must not contain embedded credentials."
    );
  }

  if (parsed.hostname.length === 0) {
    throw new InvalidBaseUrlError(
      "DOS_LAW_BASE_URL must include a hostname."
    );
  }

  if (parsed.search !== "" || parsed.hash !== "") {
    throw new InvalidBaseUrlError(
      "DOS_LAW_BASE_URL must not contain a query string or fragment."
    );
  }

  const protocol = parsed.protocol.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();

  if (protocol === "https:") {
    return parsed.toString().replace(/\/+$/, "");
  }

  if (protocol === "http:") {
    if (!LOOPBACK_HOSTNAMES.has(hostname)) {
      throw new InvalidBaseUrlError(
        "Insecure http:// DOS_LAW_BASE_URL is only allowed for loopback hosts (127.0.0.1, localhost, [::1])."
      );
    }
    return parsed.toString().replace(/\/+$/, "");
  }

  throw new InvalidBaseUrlError(
    "DOS_LAW_BASE_URL must use https:// (or loopback http:// for local development)."
  );
}

/**
 * Redacts `dos_sk_...` keys, `Authorization` / `Bearer` tokens, `X-API-Key` values,
 * and any explicitly supplied secret values before logging or returning errors.
 */
export function redactSecrets(
  input: string,
  extraSecrets?: readonly (string | undefined)[]
): string {
  let sanitized = input
    .replace(DOS_KEY_RE, "[REDACTED_DOS_KEY]")
    .replace(AUTH_HEADER_RE, "$1: [REDACTED]")
    .replace(API_KEY_HEADER_RE, "$1: [REDACTED]")
    .replace(BEARER_RE, "$1 [REDACTED]");

  if (extraSecrets) {
    for (const rawSecret of extraSecrets) {
      const secret = typeof rawSecret === "string" ? rawSecret.trim() : "";
      if (secret.length >= 6) {
        sanitized = sanitized.split(secret).join("[REDACTED]");
      }
    }
  }

  return sanitized;
}

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) {
    return false;
  }
  const [y, m, d] = value.split("-").map((part) => Number.parseInt(part, 10));
  const date = new Date(Date.UTC(y!, m! - 1, d!));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() + 1 === m &&
    date.getUTCDate() === d
  );
}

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
  const [country, docType, year, docNumber, ...segments] = parts;
  if (
    country !== "vn" ||
    !docType ||
    !LEGAL_DOC_TYPES.has(docType) ||
    !year ||
    !YEAR_PATTERN.test(year) ||
    !docNumber ||
    !DOC_NUMBER_SLUG_PATTERN.test(docNumber)
  ) {
    return false;
  }

  let lastDepth = 0;
  for (const rawSeg of segments) {
    const match = NODE_SEGMENT_PATTERN.exec(rawSeg);
    if (!match) {
      return false;
    }
    const prefix = match[1]!;
    const depth = SEGMENT_DEPTH[prefix] ?? 0;
    if (depth <= lastDepth) {
      return false;
    }
    lastDepth = depth;
  }
  return true;
}

/**
 * Detects whether a document URI or document number represents a consolidated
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

export function isValidTaxCode(code: string): boolean {
  if (typeof code !== "string") {
    return false;
  }
  return VIETNAM_TAX_CODE_RE.test(code.trim());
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

function defaultLogJson(
  entry: Record<string, unknown>,
  level: "info" | "warn" | "error"
): void {
  const line = JSON.stringify({ level, ...entry });
  if (level === "error") {
    console.error(line);
  } else {
    console.log(line);
  }
}

function jsonResponse(
  status: number,
  payload: unknown,
  requestId: string,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...BASE_SECURITY_HEADERS,
      "x-request-id": requestId,
      ...extraHeaders,
    },
  });
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  requestId: string,
  extraHeaders?: Record<string, string>
): Response {
  return jsonResponse(
    status,
    { error: { code, message } },
    requestId,
    { "cache-control": "no-store", ...extraHeaders }
  );
}

function parseOptionalInt(
  raw: string | null,
  min: number,
  max: number,
  fieldName: string
): { ok: true; value: number | undefined } | { ok: false; message: string } {
  if (raw === null || raw.trim() === "") {
    return { ok: true, value: undefined };
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, message: `${fieldName} must be an integer.` };
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return {
      ok: false,
      message: `${fieldName} must be between ${min} and ${max}.`,
    };
  }
  return { ok: true, value: parsed };
}

function resolveUpstreamCredentials(env: WorkerEnv): {
  apiKey: string;
  baseUrl: string;
} {
  const apiKey = env.DOS_API_KEY?.trim() ?? "";
  if (apiKey.length === 0) {
    throw new Error("DOS_API_KEY is not configured on the server.");
  }
  const baseUrl = validateLawBaseUrl(
    env.DOS_LAW_BASE_URL ?? DEFAULT_LAW_BASE_URL
  );
  return { apiKey, baseUrl };
}

async function readBoundedResponseBytes(
  response: Response,
  maxBytes: number
): Promise<Uint8Array> {
  if (!response.body) {
    return new Uint8Array(0);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error("Upstream response exceeded maximum allowed size.");
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

function parseRetryAfterSeconds(header: string | null): number | undefined {
  if (!header) {
    return undefined;
  }
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) {
    const value = Number.parseInt(trimmed, 10);
    return Number.isSafeInteger(value) ? value : undefined;
  }
  return undefined;
}

async function callUpstreamJson(
  env: WorkerEnv,
  options: WorkerHandlerOptions,
  requestId: string,
  method: "GET" | "POST",
  path: string,
  params?: {
    query?: Record<string, string | number | undefined>;
    body?: Record<string, unknown>;
  }
): Promise<Record<string, unknown>> {
  const { apiKey, baseUrl } = resolveUpstreamCredentials(env);
  const target = new URL(`${baseUrl}${path}`);
  if (params?.query) {
    for (const [key, value] of Object.entries(params.query)) {
      if (value !== undefined && value !== "") {
        target.searchParams.set(key, String(value));
      }
    }
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  let rawBytes: Uint8Array;
  try {
    response = await fetchImpl(target.toString(), {
      method,
      headers: {
        authorization: `Bearer ${apiKey}`,
        accept: "application/json",
        "x-request-id": requestId,
        ...(params?.body
          ? { "content-type": "application/json; charset=utf-8" }
          : {}),
      },
      ...(params?.body ? { body: JSON.stringify(params.body) } : {}),
      signal: controller.signal,
    });
    rawBytes = await readBoundedResponseBytes(
      response,
      MAX_UPSTREAM_JSON_BYTES
    );
  } finally {
    clearTimeout(timer);
  }

  const text = TEXT_DECODER.decode(rawBytes);

  let parsed: unknown = null;
  if (text.trim().length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const retryAfter = parseRetryAfterSeconds(
      response.headers.get("retry-after")
    );
    let code: string | undefined;
    let message = `Upstream DOS Legal API responded with HTTP ${response.status}.`;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      const nestedErr =
        obj["error"] && typeof obj["error"] === "object"
          ? (obj["error"] as Record<string, unknown>)
          : obj;
      if (typeof nestedErr["code"] === "string") {
        code = nestedErr["code"];
      }
      if (typeof nestedErr["message"] === "string") {
        message = nestedErr["message"];
      } else if (typeof obj["detail"] === "string") {
        message = obj["detail"];
      }
    } else if (text.trim().length > 0) {
      message = text.trim().slice(0, 512);
    }
    throw new UpstreamApiError(response.status, message, code, retryAfter);
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new UpstreamApiError(
      502,
      "Upstream DOS Legal API returned a non-object JSON payload.",
      "INVALID_UPSTREAM_JSON"
    );
  }

  return parsed as Record<string, unknown>;
}

function mapErrorToResponse(
  err: unknown,
  env: WorkerEnv,
  requestId: string,
  logger: (entry: Record<string, unknown>, level: "info" | "warn" | "error") => void,
  path: string
): Response {
  const extraSecrets = [
    env.DOS_API_KEY,
    env.DOS_LAW_WEBHOOK_SECRET,
    env.BFF_CLIENT_TOKEN,
  ];

  if (err instanceof UpstreamApiError) {
    const safeMessage = redactSecrets(err.message, extraSecrets);
    logger(
      {
        event: "upstream_error",
        requestId,
        path,
        status: err.status,
        code: err.code ?? "UPSTREAM_ERROR",
        message: safeMessage,
      },
      err.status >= 500 ? "error" : "warn"
    );

    if (err.status === 401) {
      return errorResponse(
        401,
        err.code ?? "UNAUTHORIZED",
        "Upstream DOS Legal API authentication failed. Verify server DOS_API_KEY.",
        requestId
      );
    }
    if (err.status === 402) {
      return errorResponse(
        402,
        err.code ?? "PAYMENT_REQUIRED",
        "DOS Legal API quota or billing plan requires attention.",
        requestId
      );
    }
    if (err.status === 429) {
      const headers: Record<string, string> = {};
      if (err.retryAfterSeconds !== undefined) {
        headers["retry-after"] = String(err.retryAfterSeconds);
      }
      return errorResponse(
        429,
        err.code ?? "RATE_LIMITED",
        "DOS Legal API rate limit exceeded. Please retry later.",
        requestId,
        headers
      );
    }
    if (err.status === 503 || err.status >= 500) {
      return errorResponse(
        503,
        err.code ?? "UPSTREAM_UNAVAILABLE",
        "DOS Legal API is temporarily unavailable.",
        requestId
      );
    }
    return errorResponse(
      err.status >= 400 && err.status < 500 ? err.status : 502,
      err.code ?? "UPSTREAM_ERROR",
      safeMessage,
      requestId
    );
  }

  if (err instanceof InvalidBaseUrlError) {
    const safeMessage = redactSecrets(err.message, extraSecrets);
    logger(
      {
        event: "base_url_invalid",
        requestId,
        path,
        message: safeMessage,
      },
      "error"
    );
    return errorResponse(503, "BASE_URL_INVALID", safeMessage, requestId);
  }

  const rawMessage =
    err instanceof Error ? err.message : "Unexpected server error.";
  const safeMessage = redactSecrets(rawMessage, extraSecrets);

  if (rawMessage.includes("DOS_API_KEY is not configured")) {
    return errorResponse(
      503,
      "API_KEY_NOT_CONFIGURED",
      "Server DOS_API_KEY is not configured.",
      requestId
    );
  }

  logger(
    {
      event: "handler_error",
      requestId,
      path,
      message: safeMessage,
    },
    "error"
  );
  return errorResponse(
    503,
    "UPSTREAM_UNAVAILABLE",
    "DOS Legal API is temporarily unavailable.",
    requestId
  );
}

function annotateVbhnItem(
  item: unknown,
  uriField: "node_uri" | "doc_uri"
): unknown {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return item;
  }
  const record = item as Record<string, unknown>;
  const uri = typeof record[uriField] === "string" ? record[uriField] : undefined;
  const docNumber =
    typeof record["doc_number"] === "string" ? record["doc_number"] : undefined;
  const isVbhn = isConsolidatedLegalDocRef(uri, docNumber);
  return {
    ...record,
    is_consolidated_vbhn: isVbhn,
    editorial_badge: isVbhn ? VBHN_EDITORIAL_BADGE : null,
  };
}

async function handleSearchRoute(
  url: URL,
  env: WorkerEnv,
  options: WorkerHandlerOptions,
  requestId: string,
  logger: (entry: Record<string, unknown>, level: "info" | "warn" | "error") => void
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
      "Query parameter 'q' must be at most 500 characters.",
      requestId
    );
  }

  const asOf = url.searchParams.get("as_of")?.trim();
  if (asOf && !isValidIsoDate(asOf)) {
    return errorResponse(
      400,
      "INVALID_DATE",
      "Query parameter 'as_of' must be a valid YYYY-MM-DD date.",
      requestId
    );
  }

  const limitParsed = parseOptionalInt(
    url.searchParams.get("limit"),
    1,
    50,
    "limit"
  );
  if (!limitParsed.ok) {
    return errorResponse(400, "INVALID_LIMIT", limitParsed.message, requestId);
  }

  const domain = url.searchParams.get("domain")?.trim();
  const scope = url.searchParams.get("scope")?.trim();
  const province = url.searchParams.get("province")?.trim();

  try {
    const pack = await callUpstreamJson(env, options, requestId, "POST", "/search", {
      body: {
        query: q,
        ...(domain ? { domains: [domain] } : {}),
        ...(asOf ? { as_of_date: asOf } : {}),
        ...(limitParsed.value !== undefined ? { limit: limitParsed.value } : {}),
        ...(scope ? { scope } : {}),
        ...(province ? { province } : {}),
      },
    });

    const rawEvidence = Array.isArray(pack["evidence"]) ? pack["evidence"] : [];
    const evidence = rawEvidence.map((item) =>
      annotateVbhnItem(item, "node_uri")
    );

    return jsonResponse(200, { ...pack, evidence }, requestId);
  } catch (err) {
    return mapErrorToResponse(err, env, requestId, logger, url.pathname);
  }
}

async function handleCatalogRoute(
  url: URL,
  env: WorkerEnv,
  options: WorkerHandlerOptions,
  requestId: string,
  logger: (entry: Record<string, unknown>, level: "info" | "warn" | "error") => void
): Promise<Response> {
  const rawQ = url.searchParams.get("q");
  let normalizedQ: string | undefined;
  if (rawQ !== null) {
    const trimmedQ = rawQ.trim();
    if (trimmedQ.length > CATALOG_QUERY_MAX_LEN) {
      return errorResponse(
        400,
        "CATALOG_QUERY_TOO_LONG",
        `Query parameter 'q' must be at most ${CATALOG_QUERY_MAX_LEN} characters after trimming.`,
        requestId
      );
    }
    if (trimmedQ.length > 0) {
      normalizedQ = trimmedQ;
    }
  }

  const limitParsed = parseOptionalInt(
    url.searchParams.get("limit"),
    1,
    100,
    "limit"
  );
  if (!limitParsed.ok) {
    return errorResponse(400, "INVALID_LIMIT", limitParsed.message, requestId);
  }

  const offsetParsed = parseOptionalInt(
    url.searchParams.get("offset"),
    0,
    100_000,
    "offset"
  );
  if (!offsetParsed.ok) {
    return errorResponse(400, "INVALID_OFFSET", offsetParsed.message, requestId);
  }

  const pageParsed = parseOptionalInt(
    url.searchParams.get("page"),
    1,
    10_000,
    "page"
  );
  if (!pageParsed.ok) {
    return errorResponse(400, "INVALID_PAGE", pageParsed.message, requestId);
  }

  const effectiveLimit = limitParsed.value ?? 20;
  if (
    pageParsed.value === undefined &&
    offsetParsed.value !== undefined &&
    offsetParsed.value % effectiveLimit !== 0
  ) {
    return errorResponse(
      400,
      "INVALID_OFFSET",
      `offset (${offsetParsed.value}) must be a multiple of limit (${effectiveLimit}).`,
      requestId
    );
  }
  const derivedPage =
    pageParsed.value ??
    (offsetParsed.value !== undefined
      ? Math.floor(offsetParsed.value / effectiveLimit) + 1
      : undefined);

  const domain = url.searchParams.get("domain")?.trim() || undefined;
  const scope = url.searchParams.get("scope")?.trim() || undefined;
  const province = url.searchParams.get("province")?.trim() || undefined;

  try {
    const catalog = await callUpstreamJson(
      env,
      options,
      requestId,
      "GET",
      "/catalog",
      {
        query: {
          q: normalizedQ,
          domain,
          limit: limitParsed.value,
          page: derivedPage,
          scope,
          province,
        },
      }
    );

    const rawItems = Array.isArray(catalog["items"]) ? catalog["items"] : [];
    const items = rawItems.map((item) => annotateVbhnItem(item, "doc_uri"));
    const isDegraded = catalog["degraded"] === true;

    return jsonResponse(
      200,
      {
        ...catalog,
        items,
        ...(isDegraded ? { warning: DEGRADED_CATALOG_WARNING } : {}),
      },
      requestId,
      isDegraded ? { "cache-control": "no-store" } : undefined
    );
  } catch (err) {
    return mapErrorToResponse(err, env, requestId, logger, url.pathname);
  }
}

async function handleEffectivenessRoute(
  url: URL,
  env: WorkerEnv,
  options: WorkerHandlerOptions,
  requestId: string,
  logger: (entry: Record<string, unknown>, level: "info" | "warn" | "error") => void
): Promise<Response> {
  const uri = url.searchParams.get("uri")?.trim() ?? "";
  if (uri.length === 0) {
    return errorResponse(
      400,
      "MISSING_URI",
      "Query parameter 'uri' is required (e.g. vn/nd/2020/123-nd-cp).",
      requestId
    );
  }
  if (!isValidCanonicalUri(uri)) {
    return errorResponse(
      400,
      "INVALID_URI",
      "Query parameter 'uri' must be a valid canonical Vietnamese ELI/AKN legal URI.",
      requestId
    );
  }

  const rawAsOf = url.searchParams.get("as_of")?.trim();
  const asOf =
    rawAsOf && rawAsOf.length > 0
      ? rawAsOf
      : new Date().toISOString().slice(0, 10);
  if (!isValidIsoDate(asOf)) {
    return errorResponse(
      400,
      "INVALID_DATE",
      "Query parameter 'as_of' must be a valid YYYY-MM-DD date.",
      requestId
    );
  }

  try {
    const result = await callUpstreamJson(
      env,
      options,
      requestId,
      "POST",
      "/effectiveness",
      {
        body: {
          doc_uri_or_node_uri: uri,
          as_of_date: asOf,
        },
      }
    );

    const resultUri =
      typeof result["uri"] === "string" ? result["uri"] : uri;
    const resultDocNumber =
      typeof result["doc_number"] === "string"
        ? result["doc_number"]
        : undefined;
    const isVbhn = isConsolidatedLegalDocRef(resultUri, resultDocNumber);

    return jsonResponse(
      200,
      {
        ...result,
        is_consolidated_vbhn: isVbhn,
        editorial_badge: isVbhn ? VBHN_EDITORIAL_BADGE : null,
      },
      requestId
    );
  } catch (err) {
    return mapErrorToResponse(err, env, requestId, logger, url.pathname);
  }
}

async function handleTemplatesListRoute(
  url: URL,
  env: WorkerEnv,
  options: WorkerHandlerOptions,
  requestId: string,
  logger: (entry: Record<string, unknown>, level: "info" | "warn" | "error") => void
): Promise<Response> {
  const q = url.searchParams.get("q")?.trim() || undefined;
  const domain =
    url.searchParams.get("domain")?.trim() ||
    url.searchParams.get("category")?.trim() ||
    undefined;
  const docxParam = url.searchParams.get("docx")?.trim().toLowerCase();
  const docxOnly = docxParam === "true" || docxParam === "1";

  const sourceType =
    url.searchParams.get("source_type")?.trim() ||
    (docxOnly ? "curated_contract" : undefined);
  const status = url.searchParams.get("status")?.trim() || undefined;

  const pageParsed = parseOptionalInt(
    url.searchParams.get("page"),
    1,
    1000,
    "page"
  );
  if (!pageParsed.ok) {
    return errorResponse(400, "INVALID_PAGE", pageParsed.message, requestId);
  }
  const limitParsed = parseOptionalInt(
    url.searchParams.get("limit"),
    1,
    100,
    "limit"
  );
  if (!limitParsed.ok) {
    return errorResponse(400, "INVALID_LIMIT", limitParsed.message, requestId);
  }

  try {
    const list = await callUpstreamJson(
      env,
      options,
      requestId,
      "GET",
      "/templates",
      {
        query: {
          q,
          domain,
          source_type: sourceType,
          status,
          page: pageParsed.value,
          limit: limitParsed.value,
        },
      }
    );

    const rawItems = Array.isArray(list["items"]) ? list["items"] : [];
    const items = rawItems
      .filter((item) => {
        if (!docxOnly) {
          return true;
        }
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          return false;
        }
        const rec = item as Record<string, unknown>;
        return Boolean(rec["docx_download_path"]) || rec["file_type"] === "docx";
      })
      .map((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          return item;
        }
        const rec = item as Record<string, unknown>;
        const id = typeof rec["id"] === "string" ? rec["id"] : "";
        return {
          ...rec,
          docx_export_url:
            rec["docx_download_path"] && id.length > 0
              ? `/api/law/templates/${encodeURIComponent(id)}/docx`
              : null,
        };
      });

    return jsonResponse(200, { ...list, items }, requestId);
  } catch (err) {
    return mapErrorToResponse(err, env, requestId, logger, url.pathname);
  }
}

async function handleTemplateDetailRoute(
  templateId: string,
  url: URL,
  env: WorkerEnv,
  options: WorkerHandlerOptions,
  requestId: string,
  logger: (entry: Record<string, unknown>, level: "info" | "warn" | "error") => void
): Promise<Response> {
  if (!isValidTemplateId(templateId)) {
    return errorResponse(
      400,
      "INVALID_TEMPLATE_ID",
      "Template ID must be a valid curated:*, proc:*, or app:* identifier.",
      requestId
    );
  }

  const asOf = url.searchParams.get("as_of")?.trim();
  if (asOf && !isValidIsoDate(asOf)) {
    return errorResponse(
      400,
      "INVALID_DATE",
      "Query parameter 'as_of' must be a valid YYYY-MM-DD date.",
      requestId
    );
  }

  try {
    const detail = await callUpstreamJson(
      env,
      options,
      requestId,
      "GET",
      `/templates/${encodeURIComponent(templateId)}`,
      { query: asOf ? { as_of_date: asOf } : undefined }
    );
    const id = typeof detail["id"] === "string" ? detail["id"] : templateId;
    return jsonResponse(
      200,
      {
        ...detail,
        docx_export_url: detail["docx_download_path"]
          ? `/api/law/templates/${encodeURIComponent(id)}/docx`
          : null,
      },
      requestId
    );
  } catch (err) {
    return mapErrorToResponse(err, env, requestId, logger, url.pathname);
  }
}

async function handleTemplateDocxRoute(
  templateId: string,
  url: URL,
  env: WorkerEnv,
  options: WorkerHandlerOptions,
  requestId: string,
  logger: (entry: Record<string, unknown>, level: "info" | "warn" | "error") => void
): Promise<Response> {
  if (!isValidCuratedTemplateId(templateId)) {
    return errorResponse(
      400,
      "INVALID_TEMPLATE_ID",
      "Only curated:* templates support .docx export.",
      requestId
    );
  }

  try {
    const { apiKey, baseUrl } = resolveUpstreamCredentials(env);
    const target = `${baseUrl}/templates/${encodeURIComponent(templateId)}/docx`;
    const fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let upstream: Response;
    try {
      upstream = await fetchImpl(target, {
        method: "GET",
        headers: {
          authorization: `Bearer ${apiKey}`,
          accept:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/octet-stream, application/json",
          "x-request-id": requestId,
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (!upstream.ok) {
      const errBytes = await readBoundedResponseBytes(upstream, 64 * 1024);
      const errText = TEXT_DECODER.decode(errBytes).trim();
      throw new UpstreamApiError(
        upstream.status,
        errText || `Upstream template .docx export failed (${upstream.status}).`,
        undefined,
        parseRetryAfterSeconds(upstream.headers.get("retry-after"))
      );
    }

    const filename = `${templateId.replace(":", "-")}.docx`;
    const contentType =
      upstream.headers.get("content-type") ??
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const contentDisposition =
      upstream.headers.get("content-disposition") ??
      `attachment; filename="${filename}"`;

    // Stream response.body directly through to avoid buffering large binary files in Worker memory.
    return new Response(upstream.body, {
      status: 200,
      headers: {
        "content-type": contentType,
        "content-disposition": contentDisposition,
        "cache-control": "no-store",
        ...BASE_SECURITY_HEADERS,
        "x-request-id": requestId,
      },
    });
  } catch (err) {
    return mapErrorToResponse(err, env, requestId, logger, url.pathname);
  }
}

async function handleRiskRoute(
  request: Request,
  url: URL,
  env: WorkerEnv,
  options: WorkerHandlerOptions,
  requestId: string,
  logger: (entry: Record<string, unknown>, level: "info" | "warn" | "error") => void
): Promise<Response> {
  let rawBytes: Uint8Array;
  try {
    rawBytes = await readBoundedRequestBody(request, MAX_RISK_BODY_BYTES);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return errorResponse(
        413,
        "PAYLOAD_TOO_LARGE",
        "Risk request body exceeds 64 KiB limit.",
        requestId
      );
    }
    return errorResponse(
      400,
      "BODY_READ_FAILED",
      "Failed to read request body.",
      requestId
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(TEXT_DECODER.decode(rawBytes));
  } catch {
    return errorResponse(
      400,
      "INVALID_JSON",
      "Request body must be valid JSON.",
      requestId
    );
  }

  if (
    parsedBody === null ||
    typeof parsedBody !== "object" ||
    Array.isArray(parsedBody)
  ) {
    return errorResponse(
      400,
      "INVALID_PAYLOAD",
      "Request body must be a JSON object.",
      requestId
    );
  }

  const record = parsedBody as Record<string, unknown>;
  const taxCode =
    typeof record["tax_code"] === "string" ? record["tax_code"].trim() : "";
  if (taxCode.length === 0 || !isValidTaxCode(taxCode)) {
    return errorResponse(
      400,
      "INVALID_TAX_CODE",
      "Provide a valid Vietnamese tax_code (10-digit enterprise, 10-3 branch, or 12-digit household).",
      requestId
    );
  }

  const invoiceDate =
    typeof record["invoice_date"] === "string"
      ? record["invoice_date"].trim()
      : "";
  if (invoiceDate.length > 0 && !isValidIsoDate(invoiceDate)) {
    return errorResponse(
      400,
      "INVALID_DATE",
      "Field 'invoice_date' must be a valid YYYY-MM-DD date.",
      requestId
    );
  }

  try {
    if (invoiceDate.length > 0) {
      const result = await callUpstreamJson(
        env,
        options,
        requestId,
        "POST",
        "/risk/invoice-check",
        {
          body: {
            tax_code: taxCode,
            invoice_date: invoiceDate,
            ...(typeof record["invoice_amount_vnd"] === "number"
              ? { invoice_amount_vnd: record["invoice_amount_vnd"] }
              : {}),
            ...(typeof record["same_day_total_vnd"] === "number"
              ? { same_day_total_vnd: record["same_day_total_vnd"] }
              : {}),
            ...(typeof record["invoice_type"] === "string"
              ? { invoice_type: record["invoice_type"] }
              : {}),
          },
        }
      );
      return jsonResponse(
        200,
        { mode: "invoice_vendor_risk", ...result },
        requestId,
        { "cache-control": "no-store" }
      );
    }

    const result = await callUpstreamJson(
      env,
      options,
      requestId,
      "POST",
      "/risk/lookup",
      {
        body: {
          tax_code: taxCode,
          ...(typeof record["include_industries"] === "boolean"
            ? { include_industries: record["include_industries"] }
            : {}),
          ...(typeof record["include_fuzzy_matches"] === "boolean"
            ? { include_fuzzy_matches: record["include_fuzzy_matches"] }
            : {}),
          ...(typeof record["force_refresh"] === "boolean"
            ? { force_refresh: record["force_refresh"] }
            : {}),
        },
      }
    );
    return jsonResponse(
      200,
      { mode: "business_risk", ...result },
      requestId,
      { "cache-control": "no-store" }
    );
  } catch (err) {
    return mapErrorToResponse(err, env, requestId, logger, url.pathname);
  }
}

async function verifyBffClientToken(
  request: Request,
  expectedToken: string
): Promise<boolean> {
  const headerToken = request.headers.get("x-bff-token")?.trim() ?? "";
  let provided = headerToken;
  if (provided.length === 0) {
    const auth = request.headers.get("authorization")?.trim() ?? "";
    if (/^Bearer\s+/i.test(auth)) {
      provided = auth.replace(/^Bearer\s+/i, "").trim();
    }
  }
  if (provided.length === 0) {
    return false;
  }
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", TEXT_ENCODER.encode(provided)),
    crypto.subtle.digest("SHA-256", TEXT_ENCODER.encode(expectedToken)),
  ]);
  return constantTimeEqualBytes(
    new Uint8Array(providedHash),
    new Uint8Array(expectedHash)
  );
}

/**
 * Creates a stateless-per-request Cloudflare Workers Edge BFF & Legal Watch webhook handler.
 * Passes request state explicitly and uses `env.LEGAL_WATCH_REPLAY_KV` when bound,
 * falling back to a bounded in-memory TTL store per handler instance.
 */
export function createWorkerHandler(options: WorkerHandlerOptions = {}): {
  fetch(
    request: Request,
    env: WorkerEnv,
    ctx?: WorkerExecutionContext
  ): Promise<Response>;
} {
  const fallbackReplayStore =
    options.replayStore ??
    new InMemoryReplayStore({
      defaultTtlSeconds: options.replayTtlSeconds ?? DEFAULT_REPLAY_TTL_SECONDS,
      nowSeconds: options.nowSeconds,
    });
  const logger = options.logger ?? defaultLogJson;

  return {
    async fetch(
      request: Request,
      env: WorkerEnv,
      ctx?: WorkerExecutionContext
    ): Promise<Response> {
      const requestId = crypto.randomUUID();
      let url: URL;
      try {
        url = new URL(request.url);
      } catch {
        return errorResponse(
          400,
          "INVALID_URL",
          "Malformed request URL.",
          requestId
        );
      }

      const method = request.method.toUpperCase();
      const pathname = url.pathname.replace(/\/+$/, "") || "/";

      let response: Response;
      try {
        const expectedBffToken = env.BFF_CLIENT_TOKEN?.trim() ?? "";
        const isProtectedBffRoute =
          pathname.startsWith("/api/law/") &&
          pathname !== "/api/law/webhooks/legal-watch";
        if (expectedBffToken.length > 0 && isProtectedBffRoute) {
          const authorized = await verifyBffClientToken(
            request,
            expectedBffToken
          );
          if (!authorized) {
            response = errorResponse(
              401,
              "UNAUTHORIZED",
              "Missing or invalid BFF client token.",
              requestId
            );
          } else {
            response = await dispatchRoute(
              request,
              url,
              method,
              pathname,
              env,
              options,
              fallbackReplayStore,
              requestId,
              logger
            );
          }
        } else {
          response = await dispatchRoute(
            request,
            url,
            method,
            pathname,
            env,
            options,
            fallbackReplayStore,
            requestId,
            logger
          );
        }
      } catch (err) {
        const safeMessage = redactSecrets(
          err instanceof Error ? err.message : "Internal server error.",
          [env.DOS_API_KEY, env.DOS_LAW_WEBHOOK_SECRET, env.BFF_CLIENT_TOKEN]
        );
        logger(
          {
            event: "unhandled_worker_error",
            requestId,
            method,
            path: pathname,
            message: safeMessage,
          },
          "error"
        );
        response = errorResponse(
          500,
          "INTERNAL_ERROR",
          "Internal server error.",
          requestId
        );
      }

      logger(
        {
          event: "http_request",
          requestId,
          method,
          path: pathname,
          status: response.status,
        },
        response.status >= 500 ? "error" : "info"
      );

      if (options.onRequestComplete) {
        const onComplete = options.onRequestComplete;
        const completionPromise = Promise.resolve()
          .then(() =>
            onComplete({
              requestId,
              method,
              path: pathname,
              status: response.status,
            })
          )
          .catch((err: unknown) => {
            logger(
              {
                event: "request_complete_hook_error",
                requestId,
                message: redactSecrets(
                  err instanceof Error ? err.message : String(err),
                  [
                    env.DOS_API_KEY,
                    env.DOS_LAW_WEBHOOK_SECRET,
                    env.BFF_CLIENT_TOKEN,
                  ]
                ),
              },
              "error"
            );
          });
        if (ctx) {
          // Never destructure ctx.waitUntil — call directly on ctx to preserve receiver binding.
          ctx.waitUntil(completionPromise);
        } else {
          await completionPromise;
        }
      }

      return response;
    },
  };
}

async function dispatchRoute(
  request: Request,
  url: URL,
  method: string,
  pathname: string,
  env: WorkerEnv,
  options: WorkerHandlerOptions,
  fallbackReplayStore: ReplayStore,
  requestId: string,
  logger: (entry: Record<string, unknown>, level: "info" | "warn" | "error") => void
): Promise<Response> {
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
        service: "dos-law-edge-worker",
        version: WORKER_VERSION,
        upstream_configured: Boolean(env.DOS_API_KEY?.trim()),
        webhook_configured:
          (env.DOS_LAW_WEBHOOK_SECRET?.trim().length ?? 0) >= 16,
        bff_auth_enabled: Boolean(env.BFF_CLIENT_TOKEN?.trim()),
        replay_store: env.LEGAL_WATCH_REPLAY_KV ? "kv" : "memory",
      },
      requestId,
      { "cache-control": "no-store" }
    );
  }

  if (pathname === "/api/law/search") {
    return method !== "GET"
      ? errorResponse(
          405,
          "METHOD_NOT_ALLOWED",
          "Use GET for /api/law/search.",
          requestId
        )
      : handleSearchRoute(url, env, options, requestId, logger);
  }

  if (pathname === "/api/law/catalog") {
    return method !== "GET"
      ? errorResponse(
          405,
          "METHOD_NOT_ALLOWED",
          "Use GET for /api/law/catalog.",
          requestId
        )
      : handleCatalogRoute(url, env, options, requestId, logger);
  }

  if (pathname === "/api/law/effectiveness") {
    return method !== "GET"
      ? errorResponse(
          405,
          "METHOD_NOT_ALLOWED",
          "Use GET for /api/law/effectiveness.",
          requestId
        )
      : handleEffectivenessRoute(url, env, options, requestId, logger);
  }

  if (pathname === "/api/law/templates") {
    return method !== "GET"
      ? errorResponse(
          405,
          "METHOD_NOT_ALLOWED",
          "Use GET for /api/law/templates.",
          requestId
        )
      : handleTemplatesListRoute(url, env, options, requestId, logger);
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
    const remainder = pathname.slice("/api/law/templates/".length);
    if (remainder.endsWith("/docx")) {
      const encodedId = remainder.slice(0, -"/docx".length);
      let decodedId: string;
      try {
        decodedId = decodeURIComponent(encodedId);
      } catch {
        decodedId = "";
      }
      return decodedId
        ? handleTemplateDocxRoute(
            decodedId,
            url,
            env,
            options,
            requestId,
            logger
          )
        : errorResponse(
            400,
            "INVALID_TEMPLATE_ID",
            "Malformed template ID.",
            requestId
          );
    }
    if (remainder.includes("/")) {
      return errorResponse(404, "NOT_FOUND", "Route not found.", requestId);
    }
    let decodedId: string;
    try {
      decodedId = decodeURIComponent(remainder);
    } catch {
      decodedId = "";
    }
    return decodedId
      ? handleTemplateDetailRoute(
          decodedId,
          url,
          env,
          options,
          requestId,
          logger
        )
      : errorResponse(
          400,
          "INVALID_TEMPLATE_ID",
          "Malformed template ID.",
          requestId
        );
  }

  if (pathname === "/api/law/risk") {
    return method !== "POST"
      ? errorResponse(
          405,
          "METHOD_NOT_ALLOWED",
          "Use POST for /api/law/risk.",
          requestId
        )
      : handleRiskRoute(request, url, env, options, requestId, logger);
  }

  if (pathname === "/api/law/webhooks/legal-watch") {
    const replayStore = env.LEGAL_WATCH_REPLAY_KV ?? fallbackReplayStore;
    return handleLegalWatchWebhook(request, {
      webhookSecret: env.DOS_LAW_WEBHOOK_SECRET,
      replayStore,
      replayTtlSeconds: options.replayTtlSeconds,
      toleranceSeconds: options.webhookToleranceSeconds,
      nowSeconds: options.nowSeconds,
      requestId,
      redactError: (msg) =>
        redactSecrets(msg, [
          env.DOS_API_KEY,
          env.DOS_LAW_WEBHOOK_SECRET,
          env.BFF_CLIENT_TOKEN,
        ]),
      onEvent: options.onWebhookEvent,
    });
  }

  return errorResponse(404, "NOT_FOUND", "Route not found.", requestId);
}
