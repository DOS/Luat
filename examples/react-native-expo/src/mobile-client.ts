/**
 * Pure Web `fetch` mobile client for the DOS Legal API (`@dos.ai/law`).
 *
 * Designed for React Native / Expo apps:
 * - Zero `node:*` imports (works in Hermes, Expo, browsers, and Node 22+).
 * - Enforces mobile security: strictly rejects hardcoded `dos_sk_...` API keys in both
 *   client config and `getSessionToken()` callbacks so IPA/APK binaries never ship secrets.
 * - Supports explicit `mode: "bff"` (authenticated via your Backend-For-Frontend session)
 *   or `mode: "direct-free"` (unauthenticated Free-tier `https://api.dos.ai/v1/law`).
 * - Bounded TTL LRU cache that NEVER caches `degraded === true` or `Cache-Control: no-store`.
 * - Full `AbortSignal` cancellation for mobile screen transitions and debounced search.
 */

import type {
  BrowseCatalogInput,
  BrowseCatalogOutput,
  CaseLawPrecedentSummary,
  CaseLawSearchInput,
  CaseLawSearchOutput,
  CheckEffectivenessParams,
  CheckEffectivenessResponse,
  EvidencePack,
  GetProcedureOptions,
  GetTemplateOptions,
  HsCodeDetail,
  HsCodeSearchQuery,
  HsCodeSearchResponse,
  HsCodeSummary,
  HsTariffCalculateRequest,
  HsTariffCalculateResponse,
  HsTariffRate,
  HsTariffRegime,
  LawErrorCode,
  ListTemplatesParams,
  ProcedureDetail,
  ProcedureSummary,
  SearchLawsParams,
  SearchProceduresParams,
  SearchProceduresResponse,
  TemplateDetail,
  TemplateItem,
  TemplatesListResponse,
} from "@dos.ai/law";
import {
  CASE_LAW_QUERY_MAX_LENGTH,
  CATALOG_QUERY_MAX_LENGTH,
  HS_CODE_QUERY_MAX_LENGTH,
  HS_CUSTOMS_DISCLAIMER_EN,
  HS_CUSTOMS_DISCLAIMER_VI,
  PROCEDURE_QUERY_MAX_LENGTH,
  TEMPLATE_QUERY_MAX_LENGTH,
  TTHC_PROCEDURE_DISCLAIMER_EN,
  TTHC_PROCEDURE_DISCLAIMER_VI,
  VALID_HS_CODE_LEVELS,
  VALID_HS_TARIFF_CURRENCIES,
  VALID_HS_TARIFF_REGIMES,
  VALID_PROCEDURE_LEVELS,
  isConsolidatedLegalDocRef,
  isValidCanonicalUri,
  isValidDocumentUri,
  isValidHsChapter,
  isValidProcedureCodeOrSlug,
  isValidTemplateId,
  normalizeHsCodeInput,
  resolveSafeDocxExportUrl,
  sanitizeAnlePortalUrl,
  sanitizeDvcqgPortalUrl,
  sanitizeExternalLegalUrl,
  validateIsoDate,
} from "./legal-validators.ts";
import { formatVbhnBadge, type VbhnBadgeViewModel } from "./view-models.ts";

export const DEFAULT_FREE_TIER_BASE_URL = "https://api.dos.ai/v1/law";
export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_CACHE_MAX_ENTRIES = 64;
export const DEFAULT_CACHE_TTL_MS = 60_000;

export type MobileLawClientMode = "bff" | "direct-free";

export interface MobileCacheOptions {
  maxEntries?: number;
  ttlMs?: number;
}

export interface MobileLawClientOptions {
  /**
   * `"bff"` targets your Backend-For-Frontend proxy (e.g. `https://your-bff.example/api/law`)
   * with user session tokens. `"direct-free"` targets unauthenticated Free-tier endpoints
   * (`https://api.dos.ai/v1/law`).
   */
  mode: MobileLawClientMode;
  /**
   * Required for `"bff"` mode. Defaults to `"https://api.dos.ai/v1/law"` in `"direct-free"` mode.
   * Must use `https://` (or exact loopback `http://127.0.0.1`, `http://localhost`, `http://[::1]`).
   */
  baseUrl?: string;
  /**
   * Optional callback returning the authenticated mobile user's BFF session token (e.g., JWT).
   * Must NEVER return a `dos_sk_...` DOS commercial API key.
   */
  getSessionToken?: () => Promise<string | null> | string | null;
  /**
   * Optional extra non-secret headers (e.g. `X-Client-Platform: ios`).
   * Any header containing `dos_sk_...` is rejected.
   */
  defaultHeaders?: Readonly<Record<string, string>>;
  timeoutMs?: number;
  cache?: MobileCacheOptions;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
}

export interface MobileRequestOptions {
  signal?: AbortSignal;
  bypassCache?: boolean;
}

export interface MobileBrowseCatalogResult extends BrowseCatalogOutput {
  degraded: boolean;
  degradedWarning: string | null;
}

export interface MobileEffectivenessResult extends CheckEffectivenessResponse {
  isConsolidatedText: boolean;
  vbhnBadge: VbhnBadgeViewModel | null;
}

export interface MobilePrecedentSummary extends CaseLawPrecedentSummary {
  safe_source_url: string | null;
  source_url_verified: boolean;
}

export interface MobilePrecedentSearchResult
  extends Omit<CaseLawSearchOutput, "items"> {
  items: MobilePrecedentSummary[];
}

export interface MobileTemplateItem extends TemplateItem {
  safe_docx_url: string | null;
  safe_download_url: string | null;
}

export interface MobileTemplatesListResult
  extends Omit<TemplatesListResponse, "items"> {
  items: MobileTemplateItem[];
}

export interface MobileTemplateDetail extends TemplateDetail {
  safe_docx_url: string | null;
  safe_download_url: string | null;
}

export interface MobileBilingualDisclaimer {
  en: string;
  vi: string;
}

export interface MobileHsCodeSummary extends HsCodeSummary {
  safe_source_url: string | null;
}

export interface MobileHsCodeSearchResult
  extends Omit<HsCodeSearchResponse, "items"> {
  items: MobileHsCodeSummary[];
  disclaimer: MobileBilingualDisclaimer;
}

export interface MobileHsTariffRate extends HsTariffRate {
  safe_source_url: string | null;
}

export interface MobileHsCodeDetail
  extends Omit<HsCodeDetail, "children" | "rates" | "best_preferential_rate"> {
  safe_source_url: string | null;
  children: MobileHsCodeSummary[];
  rates: MobileHsTariffRate[];
  best_preferential_rate?: MobileHsTariffRate | null;
  disclaimer: MobileBilingualDisclaimer;
}

export interface MobileHsTariffCalculateResult
  extends HsTariffCalculateResponse {
  disclaimer: MobileBilingualDisclaimer;
}

export interface MobileProcedureSummary extends ProcedureSummary {
  safe_source_url: string | null;
  source_url_verified: boolean;
}

export interface MobileProcedureSearchResult
  extends Omit<SearchProceduresResponse, "items"> {
  items: MobileProcedureSummary[];
  disclaimer: MobileBilingualDisclaimer;
}

export interface MobileProcedureDetail extends ProcedureDetail {
  safe_source_url: string | null;
  source_url_verified: boolean;
  disclaimer: MobileBilingualDisclaimer;
}

const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set([
  "127.0.0.1",
  "localhost",
  "[::1]",
  "::1",
]);

const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const DOS_KEY_DETECT_RE = /dos_sk_/i;
const DOS_KEY_REDACT_RE = /dos_sk_[A-Za-z0-9_-]*/gi;
const BEARER_RE = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi;
const AUTH_HEADER_RE = /\b(Authorization)\s*[:=]\s*[^\r\n,;]+/gi;
const API_KEY_HEADER_RE = /\b(X-API-Key)\s*[:=]\s*[^\r\n,;]+/gi;
const NO_STORE_DIRECTIVE_RE = /(?:^|,)\s*no-store(?:\s*$|\s*,|\s*=)/i;

const FORBIDDEN_KEY_OPTION_NAMES: ReadonlySet<string> = new Set([
  "apikey",
  "api_key",
  "dosapikey",
  "dos_api_key",
  "secretkey",
  "secret_key",
]);

export class MobileSecurityError extends Error {
  constructor(message: string) {
    super(redactMobileSecrets(message));
    this.name = "MobileSecurityError";
  }
}

export class InvalidMobileBaseUrlError extends RangeError {
  constructor(message: string) {
    super(redactMobileSecrets(message));
    this.name = "InvalidMobileBaseUrlError";
  }
}

export class MobileLawApiError extends Error {
  readonly status: number;
  readonly code?: LawErrorCode | string;
  readonly requestId?: string;
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    status: number,
    options?: {
      code?: LawErrorCode | string;
      requestId?: string;
      retryAfterSeconds?: number;
      extraSecrets?: readonly (string | undefined)[];
    }
  ) {
    super(redactMobileSecrets(message, options?.extraSecrets));
    this.name = "MobileLawApiError";
    this.status = status;
    this.code = options?.code;
    this.requestId = options?.requestId;
    this.retryAfterSeconds = options?.retryAfterSeconds;
  }
}

/**
 * Redacts `dos_sk_...` API keys, `Authorization` / `Bearer` tokens, `X-API-Key` values,
 * and any explicitly supplied secret strings before logging or throwing errors.
 */
export function redactMobileSecrets(
  input: string,
  extraSecrets?: readonly (string | undefined)[]
): string {
  let sanitized = input
    .replace(DOS_KEY_REDACT_RE, "[REDACTED_DOS_KEY]")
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

/**
 * Strictly validates the mobile client's upstream base URL.
 * Allows `https://` for remote endpoints, or `http://` strictly for exact loopback hosts
 * (`127.0.0.1`, `localhost`, `[::1]`) with no embedded credentials, control chars, or DNS bypasses.
 */
export function validateMobileBaseUrl(rawUrl: string): string {
  if (typeof rawUrl !== "string" || ASCII_CONTROL_RE.test(rawUrl)) {
    throw new InvalidMobileBaseUrlError("baseUrl must be a valid URL string.");
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || /\s/.test(trimmed)) {
    throw new InvalidMobileBaseUrlError(
      "baseUrl must not be empty or contain whitespace."
    );
  }

  if (DOS_KEY_DETECT_RE.test(trimmed)) {
    throw new MobileSecurityError(
      "baseUrl must never contain a DOS API key (dos_sk_...)."
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new InvalidMobileBaseUrlError(
      "baseUrl is not a syntactically valid URL."
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new InvalidMobileBaseUrlError(
      "baseUrl must not contain embedded credentials."
    );
  }

  if (parsed.search !== "" || parsed.hash !== "") {
    throw new InvalidMobileBaseUrlError(
      "baseUrl must not contain query parameters or URL fragments."
    );
  }

  if (parsed.hostname.length === 0) {
    throw new InvalidMobileBaseUrlError("baseUrl must include a hostname.");
  }

  const protocol = parsed.protocol.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();

  if (protocol === "https:") {
    return parsed.toString().replace(/\/+$/, "");
  }

  if (protocol === "http:") {
    if (!LOOPBACK_HOSTNAMES.has(hostname)) {
      throw new InvalidMobileBaseUrlError(
        "Insecure http:// baseUrl is only permitted for exact loopback hosts (127.0.0.1, localhost, [::1])."
      );
    }
    return parsed.toString().replace(/\/+$/, "");
  }

  throw new InvalidMobileBaseUrlError(
    "baseUrl must use https:// (or exact loopback http:// for local development)."
  );
}

function assertNoHardcodedDosApiKeyInConfig(options: MobileLawClientOptions): void {
  const record = options as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    const normalizedKey = key.toLowerCase();
    if (FORBIDDEN_KEY_OPTION_NAMES.has(normalizedKey) && value !== undefined) {
      throw new MobileSecurityError(
        `Refusing mobile client configuration with "${key}". Never embed DOS commercial API keys (dos_sk_...) in React Native / Expo apps; route authenticated requests through a BFF.`
      );
    }
    if (typeof value === "string" && DOS_KEY_DETECT_RE.test(value)) {
      throw new MobileSecurityError(
        `Detected forbidden dos_sk_... API key in mobile client option "${key}". Keep DOS_API_KEY strictly on your backend BFF server.`
      );
    }
  }

  if (options.defaultHeaders) {
    for (const [headerName, headerValue] of Object.entries(
      options.defaultHeaders
    )) {
      if (typeof headerValue !== "string") {
        continue;
      }
      if (
        DOS_KEY_DETECT_RE.test(headerValue) ||
        headerName.toLowerCase() === "x-api-key"
      ) {
        throw new MobileSecurityError(
          `Refusing mobile client header "${headerName}". Never attach static DOS API keys from mobile clients.`
        );
      }
    }
  }
}

function validateSessionTokenValue(rawToken: string): string {
  if (ASCII_CONTROL_RE.test(rawToken)) {
    throw new MobileSecurityError(
      "Session token contains invalid control characters."
    );
  }
  const trimmed = rawToken.trim();
  const strippedBearer = trimmed.replace(/^Bearer\s+/i, "").trim();
  if (
    DOS_KEY_DETECT_RE.test(trimmed) ||
    strippedBearer.toLowerCase().startsWith("dos_sk_")
  ) {
    throw new MobileSecurityError(
      "getSessionToken() returned a dos_sk_... DOS API key. Mobile apps must use short-lived user BFF session tokens, never commercial DOS API keys."
    );
  }
  return strippedBearer;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Bounded TTL LRU cache for mobile legal queries.
 */
export class TtlLruCache<T = unknown> {
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly nowFn: () => number;
  private readonly entries = new Map<string, CacheEntry<T>>();

  constructor(options?: {
    maxEntries?: number;
    ttlMs?: number;
    now?: () => number;
  }) {
    const maxEntries = options?.maxEntries ?? DEFAULT_CACHE_MAX_ENTRIES;
    const ttlMs = options?.ttlMs ?? DEFAULT_CACHE_TTL_MS;
    if (!Number.isInteger(maxEntries) || maxEntries < 0) {
      throw new RangeError("cache.maxEntries must be a non-negative integer.");
    }
    if (!Number.isFinite(ttlMs) || ttlMs < 0) {
      throw new RangeError("cache.ttlMs must be a non-negative finite number.");
    }
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    this.nowFn = options?.now ?? (() => Date.now());
  }

  get(key: string): T | undefined {
    if (this.maxEntries === 0 || this.ttlMs === 0) {
      return undefined;
    }
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }
    if (this.nowFn() >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    // Refresh LRU recency
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    if (this.maxEntries === 0 || this.ttlMs === 0) {
      return;
    }
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, {
      value,
      expiresAt: this.nowFn() + this.ttlMs,
    });
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

function cloneJsonValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error) {
    return reason;
  }
  const err = new Error(
    typeof reason === "string" && reason.length > 0
      ? reason
      : "The operation was aborted."
  );
  err.name = "AbortError";
  return err;
}

function hasNoStoreCacheControl(headers: Headers): boolean {
  const cacheControl = headers.get("cache-control");
  if (!cacheControl) {
    return false;
  }
  return NO_STORE_DIRECTIVE_RE.test(cacheControl);
}

function responsePayloadIsDegraded(payload: unknown): boolean {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    return false;
  }
  return (payload as { degraded?: unknown }).degraded === true;
}

export class MobileDosLawClient {
  readonly mode: MobileLawClientMode;
  readonly baseUrl: string;
  private readonly baseOrigin: string;
  private readonly getSessionToken?: () => Promise<string | null> | string | null;
  private readonly defaultHeaders: Readonly<Record<string, string>>;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly cache: TtlLruCache<unknown>;
  private lastSessionToken: string | undefined;

  constructor(options: MobileLawClientOptions) {
    if (options === null || typeof options !== "object" || Array.isArray(options)) {
      throw new RangeError("MobileDosLawClient requires an options object.");
    }
    assertNoHardcodedDosApiKeyInConfig(options);

    if (options.mode !== "bff" && options.mode !== "direct-free") {
      throw new RangeError('mode must be either "bff" or "direct-free".');
    }

    const rawBaseUrl =
      options.baseUrl ??
      (options.mode === "direct-free" ? DEFAULT_FREE_TIER_BASE_URL : "");
    if (options.mode === "bff" && rawBaseUrl.trim().length === 0) {
      throw new InvalidMobileBaseUrlError(
        'baseUrl is required when mode is "bff" (e.g. https://your-bff.example/api/law).'
      );
    }

    const validatedBaseUrl = validateMobileBaseUrl(rawBaseUrl);
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new RangeError("timeoutMs must be a positive finite number.");
    }

    this.mode = options.mode;
    this.baseUrl = validatedBaseUrl;
    this.baseOrigin = new URL(validatedBaseUrl).origin;
    this.getSessionToken = options.getSessionToken;
    this.defaultHeaders = options.defaultHeaders
      ? { ...options.defaultHeaders }
      : {};
    this.timeoutMs = timeoutMs;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.cache = new TtlLruCache({
      maxEntries: options.cache?.maxEntries,
      ttlMs: options.cache?.ttlMs,
      now: options.now,
    });
  }

  /**
   * Clears all cached responses (call on user logout or account switch).
   */
  clearCache(): void {
    this.cache.clear();
    this.lastSessionToken = undefined;
  }

  /**
   * Returns the current number of entries stored in the bounded TTL LRU cache.
   */
  getCacheSize(): number {
    return this.cache.size;
  }

  private async requestJson<T>(
    method: "GET" | "POST",
    path: string,
    options?: {
      query?: Record<string, string | number | boolean | undefined>;
      body?: unknown;
      signal?: AbortSignal;
      bypassCache?: boolean;
    }
  ): Promise<T> {
    if (options?.signal?.aborted) {
      throw createAbortError(options.signal.reason);
    }

    const url = new URL(`${this.baseUrl}${path}`);
    if (options?.query) {
      const sortedKeys = Object.keys(options.query).sort();
      for (const key of sortedKeys) {
        const value = options.query[key];
        if (value !== undefined) {
          url.searchParams.set(key, String(value));
        }
      }
    }

    let sessionToken: string | undefined;
    if (this.getSessionToken) {
      const rawToken = await this.getSessionToken();
      if (options?.signal?.aborted) {
        throw createAbortError(options.signal.reason);
      }
      if (rawToken !== null && rawToken !== undefined) {
        if (typeof rawToken !== "string") {
          throw new MobileSecurityError(
            "getSessionToken() must return a string or null."
          );
        }
        const validated = validateSessionTokenValue(rawToken);
        if (validated.length > 0 && this.mode === "bff") {
          sessionToken = validated;
        }
      }
    }

    if (sessionToken !== this.lastSessionToken) {
      this.cache.clear();
      this.lastSessionToken = sessionToken;
    }

    const serializedBody =
      options?.body !== undefined ? JSON.stringify(options.body) : undefined;
    const cacheKey = JSON.stringify([
      this.mode,
      sessionToken ? "auth" : "anon",
      method,
      url.toString(),
      serializedBody ?? null,
    ]);

    if (!options?.bypassCache) {
      const cached = this.cache.get(cacheKey);
      if (cached !== undefined) {
        return cloneJsonValue(cached) as T;
      }
    }

    const headers: Record<string, string> = {
      Accept: "application/json",
      ...this.defaultHeaders,
    };
    if (sessionToken) {
      headers["Authorization"] = `Bearer ${sessionToken}`;
    }
    if (serializedBody !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    const controller = new AbortController();
    const externalSignal = options?.signal;
    const onExternalAbort = (): void => {
      controller.abort(externalSignal?.reason);
    };
    if (externalSignal) {
      if (externalSignal.aborted) {
        throw createAbortError(externalSignal.reason);
      }
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }

    const timer = setTimeout(() => {
      controller.abort(new Error(`Request timed out after ${this.timeoutMs}ms`));
    }, this.timeoutMs);

    let response: Response;
    let text: string;
    try {
      response = await this.fetchImpl(url.toString(), {
        method,
        headers,
        body: serializedBody,
        signal: controller.signal,
      });
      text = await response.text();
    } catch (err) {
      if (externalSignal?.aborted) {
        throw createAbortError(externalSignal.reason);
      }
      const message =
        err instanceof Error ? err.message : "Network request failed.";
      const safeError = new Error(
        redactMobileSecrets(message, [sessionToken])
      );
      safeError.name = err instanceof Error ? err.name : "Error";
      throw safeError;
    } finally {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
    }

    let parsed: unknown = undefined;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }

    if (!response.ok) {
      const errObj =
        parsed && typeof parsed === "object" && "error" in parsed
          ? (
              parsed as {
                error?: {
                  code?: LawErrorCode | string;
                  message?: string;
                  request_id?: string;
                };
              }
            ).error
          : undefined;
      const headerRequestId =
        response.headers.get("x-request-id")?.trim() || undefined;
      const rawRetryAfter = response.headers.get("retry-after")?.trim();
      const retryAfterSeconds =
        rawRetryAfter && /^\d+$/.test(rawRetryAfter)
          ? Number(rawRetryAfter)
          : undefined;

      const rawMessage =
        errObj?.message ??
        (typeof parsed === "string" && parsed.trim().length > 0
          ? parsed.trim()
          : `HTTP ${response.status} from ${path}`);

      throw new MobileLawApiError(rawMessage, response.status, {
        code: errObj?.code,
        requestId: errObj?.request_id ?? headerRequestId,
        retryAfterSeconds,
        extraSecrets: [sessionToken],
      });
    }

    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      const headerRequestId =
        response.headers.get("x-request-id")?.trim() || undefined;
      throw new MobileLawApiError(
        `Invalid non-JSON response from ${path}`,
        response.status,
        {
          code: "INVALID_RESPONSE",
          requestId: headerRequestId,
          extraSecrets: [sessionToken],
        }
      );
    }

    const shouldSkipCache =
      hasNoStoreCacheControl(response.headers) ||
      responsePayloadIsDegraded(parsed);

    if (!shouldSkipCache) {
      this.cache.set(cacheKey, cloneJsonValue(parsed));
    }

    return parsed as T;
  }

  /**
   * 1. Search Vietnamese laws returning grounded `EvidencePack` citations.
   */
  async searchLaws(
    params: SearchLawsParams,
    options?: MobileRequestOptions
  ): Promise<EvidencePack> {
    if (
      params === null ||
      typeof params !== "object" ||
      typeof params.query !== "string" ||
      params.query.trim().length === 0
    ) {
      throw new RangeError("searchLaws requires a non-empty query string.");
    }

    return this.requestJson<EvidencePack>("POST", "/search", {
      body: {
        ...params,
        query: params.query.trim(),
      },
      signal: options?.signal,
      bypassCache: options?.bypassCache,
    });
  }

  /**
   * 2. Browse the Vietnamese legal catalog.
   * Pre-validates trimmed `q` length (1..160) BEFORE any HTTP call and propagates
   * `degraded` boolean & warning metadata.
   */
  async browseCatalog(
    params?: BrowseCatalogInput,
    options?: MobileRequestOptions
  ): Promise<MobileBrowseCatalogResult> {
    const query: Record<string, string | number | undefined> = {};

    if (params) {
      if (params.q !== undefined) {
        if (typeof params.q !== "string") {
          throw new RangeError(
            `q must be a string between 1 and ${CATALOG_QUERY_MAX_LENGTH} characters.`
          );
        }
        const trimmedQ = params.q.trim();
        if (
          trimmedQ.length < 1 ||
          trimmedQ.length > CATALOG_QUERY_MAX_LENGTH
        ) {
          throw new RangeError(
            `q must be between 1 and ${CATALOG_QUERY_MAX_LENGTH} non-whitespace characters.`
          );
        }
        query["q"] = trimmedQ;
      }

      if (params.domain) query["domain"] = params.domain;
      if (params.doc_type) query["doc_type"] = params.doc_type;
      if (params.as_of_date) {
        query["as_of_date"] = validateIsoDate(params.as_of_date, "as_of_date");
      }
      if (params.status) query["status"] = params.status;
      if (params.issuer) query["issuer"] = params.issuer;
      if (params.year !== undefined) query["year"] = params.year;
      if (params.sort) query["sort"] = params.sort;
      if (params.page !== undefined) query["page"] = params.page;
      if (params.limit !== undefined) query["limit"] = params.limit;
      if (params.scope) query["scope"] = params.scope;
      if (params.province) query["province"] = params.province;
    }

    const raw = await this.requestJson<
      BrowseCatalogOutput & { warning?: string }
    >("GET", "/catalog", {
      query,
      signal: options?.signal,
      bypassCache: options?.bypassCache,
    });

    const degraded = raw.degraded === true;
    const degradedWarning = degraded
      ? typeof raw.warning === "string" && raw.warning.trim().length > 0
        ? raw.warning.trim()
        : "Catalog search is operating in degraded mode; results may be partial and are not cached."
      : null;

    return {
      ...raw,
      degraded,
      degradedWarning,
    };
  }

  /**
   * 3. Check point-in-time legal effectiveness for a canonical Vietnamese ELI/AKN URI.
   * Pre-validates canonical URI and `as_of_date`, and attaches VBHN editorial badge metadata.
   */
  async checkEffectiveness(
    params: CheckEffectivenessParams,
    options?: MobileRequestOptions
  ): Promise<MobileEffectivenessResult> {
    if (params === null || typeof params !== "object") {
      throw new RangeError("checkEffectiveness requires a params object.");
    }
    const trimmedUri =
      typeof params.doc_uri_or_node_uri === "string"
        ? params.doc_uri_or_node_uri.trim()
        : "";
    if (!isValidCanonicalUri(trimmedUri)) {
      throw new RangeError(
        `doc_uri_or_node_uri must be a valid canonical Vietnamese ELI/AKN URI (e.g. vn/luat/2019/45-2019-qh14).`
      );
    }
    const asOfDate = validateIsoDate(params.as_of_date, "as_of_date");

    const raw = await this.requestJson<CheckEffectivenessResponse>(
      "POST",
      "/effectiveness",
      {
        body: {
          doc_uri_or_node_uri: trimmedUri,
          as_of_date: asOfDate,
        },
        signal: options?.signal,
        bypassCache: options?.bypassCache,
      }
    );

    const isConsolidatedText =
      isConsolidatedLegalDocRef(raw.uri) ||
      isConsolidatedLegalDocRef(trimmedUri);

    return {
      ...raw,
      isConsolidatedText,
      vbhnBadge: isConsolidatedText
        ? (formatVbhnBadge(raw.uri) ?? formatVbhnBadge(trimmedUri))
        : null,
    };
  }

  /**
   * 4. Search Supreme People's Court Precedents (Án lệ TANDTC).
   * Enforces the canonical `https://anle.toaan.gov.vn/` portal URL allowlist guard on every item.
   */
  async searchPrecedents(
    params?: CaseLawSearchInput,
    options?: MobileRequestOptions
  ): Promise<MobilePrecedentSearchResult> {
    const query: Record<string, string | number | undefined> = {};

    if (params) {
      if (params.q !== undefined) {
        if (typeof params.q !== "string") {
          throw new RangeError(
            `q must be a string between 1 and ${CASE_LAW_QUERY_MAX_LENGTH} characters.`
          );
        }
        const trimmedQ = params.q.trim();
        if (
          trimmedQ.length < 1 ||
          trimmedQ.length > CASE_LAW_QUERY_MAX_LENGTH
        ) {
          throw new RangeError(
            `q must be between 1 and ${CASE_LAW_QUERY_MAX_LENGTH} non-whitespace characters.`
          );
        }
        query["q"] = trimmedQ;
      }
      if (params.domain) query["domain"] = params.domain;
      if (params.status) query["status"] = params.status;
      if (params.year !== undefined) query["year"] = params.year;
      if (params.doc_uri !== undefined) {
        const trimmedDocUri =
          typeof params.doc_uri === "string" ? params.doc_uri.trim() : "";
        if (!isValidDocumentUri(trimmedDocUri)) {
          throw new RangeError(
            "doc_uri must be a valid canonical Vietnamese legal document URI."
          );
        }
        query["doc_uri"] = trimmedDocUri;
      }
      if (params.page !== undefined) query["page"] = params.page;
      if (params.limit !== undefined) query["limit"] = params.limit;
    }

    const raw = await this.requestJson<CaseLawSearchOutput>("GET", "/case-law", {
      query,
      signal: options?.signal,
      bypassCache: options?.bypassCache,
    });

    const items: MobilePrecedentSummary[] = (raw.items ?? []).map((item) => {
      const safeSourceUrl = sanitizeAnlePortalUrl(item.source_url);
      return {
        ...item,
        safe_source_url: safeSourceUrl,
        source_url_verified: safeSourceUrl !== null,
      };
    });

    return {
      ...raw,
      items,
    };
  }

  /**
   * 5a. List official legal forms and curated contract templates with `.docx` URL validation.
   */
  async listTemplates(
    params?: ListTemplatesParams,
    options?: MobileRequestOptions
  ): Promise<MobileTemplatesListResult> {
    const query: Record<string, string | number | undefined> = {};

    if (params) {
      if (params.q !== undefined) {
        if (typeof params.q !== "string") {
          throw new RangeError(
            `q must be a string between 1 and ${TEMPLATE_QUERY_MAX_LENGTH} characters.`
          );
        }
        const trimmedQ = params.q.trim();
        if (
          trimmedQ.length < 1 ||
          trimmedQ.length > TEMPLATE_QUERY_MAX_LENGTH
        ) {
          throw new RangeError(
            `q must be between 1 and ${TEMPLATE_QUERY_MAX_LENGTH} non-whitespace characters.`
          );
        }
        query["q"] = trimmedQ;
      }
      if (params.domain) query["domain"] = params.domain;
      if (params.source_type) query["source_type"] = params.source_type;
      if (params.status) query["status"] = params.status;
      if (params.as_of_date) {
        query["as_of_date"] = validateIsoDate(params.as_of_date, "as_of_date");
      }
      if (params.page !== undefined) query["page"] = params.page;
      if (params.limit !== undefined) query["limit"] = params.limit;
    }

    const raw = await this.requestJson<TemplatesListResponse>(
      "GET",
      "/templates",
      {
        query,
        signal: options?.signal,
        bypassCache: options?.bypassCache,
      }
    );

    const items: MobileTemplateItem[] = (raw.items ?? []).map((item) =>
      this.enrichTemplateUrls(item)
    );

    return {
      ...raw,
      items,
    };
  }

  /**
   * 5b. Fetch a single legal template detail with `.docx` export URL validation.
   */
  async getTemplate(
    id: string,
    options?: GetTemplateOptions & MobileRequestOptions
  ): Promise<MobileTemplateDetail> {
    if (!isValidTemplateId(id)) {
      throw new RangeError(
        "id must be a valid template identifier (proc:*, app:*, or curated:*)."
      );
    }
    const normalizedId = id.trim();
    const asOfDate =
      options?.as_of_date !== undefined
        ? validateIsoDate(options.as_of_date, "as_of_date")
        : undefined;

    const raw = await this.requestJson<TemplateDetail>(
      "GET",
      `/templates/${encodeURIComponent(normalizedId)}`,
      {
        query: asOfDate ? { as_of_date: asOfDate } : undefined,
        signal: options?.signal,
        bypassCache: options?.bypassCache,
      }
    );

    return this.enrichTemplateUrls(raw);
  }

  private enrichTemplateUrls<T extends TemplateItem>(
    item: T
  ): T & { safe_docx_url: string | null; safe_download_url: string | null } {
    const safeDocxUrl = item.docx_download_path
      ? resolveSafeDocxExportUrl(
          this.baseUrl,
          item.id,
          item.docx_download_path
        )
      : null;

    const safeDownloadUrl = sanitizeExternalLegalUrl(item.download_url, {
      allowedOrigins: [this.baseOrigin],
    });

    return {
      ...item,
      safe_docx_url: safeDocxUrl,
      safe_download_url: safeDownloadUrl,
    };
  }

  /**
   * 6a. Search Vietnamese HS Codes & FTA preferential tariff summaries (`GET /hs-codes`).
   */
  async searchHsCodes(
    params?: HsCodeSearchQuery,
    options?: MobileRequestOptions
  ): Promise<MobileHsCodeSearchResult> {
    const query: Record<string, string | number | undefined> = {};

    if (params !== undefined) {
      if (params === null || typeof params !== "object" || Array.isArray(params)) {
        throw new RangeError("searchHsCodes requires a params object.");
      }
      if (params.q !== undefined) {
        if (typeof params.q !== "string") {
          throw new RangeError(
            `q must be a string between 1 and ${HS_CODE_QUERY_MAX_LENGTH} characters.`
          );
        }
        const trimmedQ = params.q.trim();
        if (trimmedQ.length < 1 || trimmedQ.length > HS_CODE_QUERY_MAX_LENGTH) {
          throw new RangeError(
            `q must be between 1 and ${HS_CODE_QUERY_MAX_LENGTH} non-whitespace characters.`
          );
        }
        query["q"] = trimmedQ;
      }
      if (params.chapter !== undefined) {
        if (typeof params.chapter !== "string" || !isValidHsChapter(params.chapter)) {
          throw new RangeError("chapter must be a 2-digit ASCII HS chapter (00..99).");
        }
        query["chapter"] = params.chapter.trim();
      }
      if (params.level !== undefined) {
        if (typeof params.level !== "number" || !VALID_HS_CODE_LEVELS.has(params.level)) {
          throw new RangeError("level must be one of 2, 4, 6, or 8.");
        }
        query["level"] = params.level;
      }
      if (params.regime !== undefined) {
        if (
          typeof params.regime !== "string" ||
          !VALID_HS_TARIFF_REGIMES.has(params.regime)
        ) {
          throw new RangeError(`Invalid tariff regime: ${String(params.regime)}.`);
        }
        query["regime"] = params.regime;
      }
      if (params.as_of !== undefined) {
        query["as_of"] = validateIsoDate(params.as_of, "as_of");
      }
      if (params.page !== undefined) {
        if (
          typeof params.page !== "number" ||
          !Number.isInteger(params.page) ||
          params.page < 1 ||
          params.page > 200
        ) {
          throw new RangeError("page must be an integer between 1 and 200.");
        }
        query["page"] = params.page;
      }
      if (params.limit !== undefined) {
        if (
          typeof params.limit !== "number" ||
          !Number.isInteger(params.limit) ||
          params.limit < 1 ||
          params.limit > 50
        ) {
          throw new RangeError("limit must be an integer between 1 and 50.");
        }
        query["limit"] = params.limit;
      }
    }

    const raw = await this.requestJson<HsCodeSearchResponse>("GET", "/hs-codes", {
      query,
      signal: options?.signal,
      bypassCache: options?.bypassCache,
    });

    const items: MobileHsCodeSummary[] = (raw.items ?? []).map((item) => ({
      ...item,
      safe_source_url: sanitizeExternalLegalUrl(item.source_url),
    }));

    return {
      ...raw,
      items,
      disclaimer: {
        en: HS_CUSTOMS_DISCLAIMER_EN,
        vi: HS_CUSTOMS_DISCLAIMER_VI,
      },
    };
  }

  /**
   * 6b. Fetch HS Code detail with MFN & FTA tariff schedule (`GET /hs-codes/{code}`).
   */
  async getHsCodeDetail(
    code: string,
    options?: { regime?: HsTariffRegime; as_of?: string } & MobileRequestOptions
  ): Promise<MobileHsCodeDetail> {
    const normalizedCode = normalizeHsCodeInput(code);
    if (normalizedCode === null) {
      throw new RangeError(
        "code must be a valid HS code (2, 4, 6, or 8 ASCII digits; optional '.' or space separators)."
      );
    }

    const query: Record<string, string | undefined> = {};
    if (options?.regime !== undefined) {
      if (
        typeof options.regime !== "string" ||
        !VALID_HS_TARIFF_REGIMES.has(options.regime)
      ) {
        throw new RangeError(`Invalid tariff regime: ${String(options.regime)}.`);
      }
      query["regime"] = options.regime;
    }
    if (options?.as_of !== undefined) {
      query["as_of"] = validateIsoDate(options.as_of, "as_of");
    }

    const raw = await this.requestJson<HsCodeDetail>(
      "GET",
      `/hs-codes/${encodeURIComponent(normalizedCode)}`,
      {
        query,
        signal: options?.signal,
        bypassCache: options?.bypassCache,
      }
    );

    const children: MobileHsCodeSummary[] = (raw.children ?? []).map((child) => ({
      ...child,
      safe_source_url: sanitizeExternalLegalUrl(child.source_url),
    }));
    const rates: MobileHsTariffRate[] = (raw.rates ?? []).map((rate) => ({
      ...rate,
      safe_source_url: sanitizeExternalLegalUrl(rate.source_url),
    }));
    const bestPreferentialRate: MobileHsTariffRate | null =
      raw.best_preferential_rate
        ? {
            ...raw.best_preferential_rate,
            safe_source_url: sanitizeExternalLegalUrl(
              raw.best_preferential_rate.source_url
            ),
          }
        : null;

    return {
      ...raw,
      safe_source_url: sanitizeExternalLegalUrl(raw.source_url),
      children,
      rates,
      best_preferential_rate: bestPreferentialRate,
      disclaimer: {
        en: HS_CUSTOMS_DISCLAIMER_EN,
        vi: HS_CUSTOMS_DISCLAIMER_VI,
      },
    };
  }

  /**
   * 6c. Calculate Vietnam import duty, SCT, VAT, and landed cost (`POST /hs-codes/calculate`).
   */
  async calculateHsTariff(
    request: HsTariffCalculateRequest,
    options?: MobileRequestOptions
  ): Promise<MobileHsTariffCalculateResult> {
    if (request === null || typeof request !== "object" || Array.isArray(request)) {
      throw new RangeError("calculateHsTariff requires a request object.");
    }

    const hsCode = normalizeHsCodeInput(request.hs_code);
    if (hsCode === null) {
      throw new RangeError(
        "hs_code must be a valid HS code (2, 4, 6, or 8 ASCII digits; optional '.' or space separators)."
      );
    }

    if (
      typeof request.cif_value !== "number" ||
      !Number.isFinite(request.cif_value) ||
      request.cif_value <= 0 ||
      request.cif_value > 1e15
    ) {
      throw new RangeError(
        "cif_value must be a finite positive number less than or equal to 1e15."
      );
    }

    if (
      request.currency !== undefined &&
      (typeof request.currency !== "string" ||
        !VALID_HS_TARIFF_CURRENCIES.has(request.currency))
    ) {
      throw new RangeError("currency must be either 'VND' or 'USD'.");
    }

    if (request.exchange_rate_vnd !== undefined) {
      if (
        typeof request.exchange_rate_vnd !== "number" ||
        !Number.isFinite(request.exchange_rate_vnd) ||
        request.exchange_rate_vnd <= 0 ||
        request.exchange_rate_vnd > 1e9
      ) {
        throw new RangeError(
          "exchange_rate_vnd must be a finite positive number less than or equal to 1e9."
        );
      }
    }
    if (request.currency === "USD" && request.exchange_rate_vnd === undefined) {
      throw new RangeError("exchange_rate_vnd is required when currency is 'USD'.");
    }

    if (
      request.regime !== undefined &&
      (typeof request.regime !== "string" ||
        !VALID_HS_TARIFF_REGIMES.has(request.regime))
    ) {
      throw new RangeError(`Invalid tariff regime: ${String(request.regime)}.`);
    }

    if (request.vat_rate_pct !== undefined) {
      if (
        typeof request.vat_rate_pct !== "number" ||
        !Number.isFinite(request.vat_rate_pct) ||
        request.vat_rate_pct < 0 ||
        request.vat_rate_pct > 100
      ) {
        throw new RangeError(
          "vat_rate_pct must be a finite number between 0 and 100."
        );
      }
    }

    if (request.sct_rate_pct !== undefined) {
      if (
        typeof request.sct_rate_pct !== "number" ||
        !Number.isFinite(request.sct_rate_pct) ||
        request.sct_rate_pct < 0 ||
        request.sct_rate_pct > 500
      ) {
        throw new RangeError(
          "sct_rate_pct must be a finite number between 0 and 500."
        );
      }
    }

    const asOf =
      request.as_of !== undefined
        ? validateIsoDate(request.as_of, "as_of")
        : undefined;

    const payload: HsTariffCalculateRequest = {
      hs_code: hsCode,
      cif_value: request.cif_value,
      ...(request.currency !== undefined ? { currency: request.currency } : {}),
      ...(request.exchange_rate_vnd !== undefined
        ? { exchange_rate_vnd: request.exchange_rate_vnd }
        : {}),
      ...(request.regime !== undefined ? { regime: request.regime } : {}),
      ...(request.vat_rate_pct !== undefined
        ? { vat_rate_pct: request.vat_rate_pct }
        : {}),
      ...(request.sct_rate_pct !== undefined
        ? { sct_rate_pct: request.sct_rate_pct }
        : {}),
      ...(asOf !== undefined ? { as_of: asOf } : {}),
    };

    const raw = await this.requestJson<HsTariffCalculateResponse>(
      "POST",
      "/hs-codes/calculate",
      {
        body: payload,
        signal: options?.signal,
        bypassCache: options?.bypassCache,
      }
    );

    return {
      ...raw,
      disclaimer: {
        en: HS_CUSTOMS_DISCLAIMER_EN,
        vi: HS_CUSTOMS_DISCLAIMER_VI,
      },
    };
  }

  /**
   * 7a. Search Vietnamese Administrative Procedures (Thủ tục hành chính — TTHC)
   * with strict `https://dichvucong.gov.vn/` portal URL allowlist enforcement (`GET /procedures`).
   */
  async searchProcedures(
    params?: SearchProceduresParams,
    options?: MobileRequestOptions
  ): Promise<MobileProcedureSearchResult> {
    const query: Record<string, string | number | boolean | undefined> = {};

    if (params !== undefined) {
      if (params === null || typeof params !== "object" || Array.isArray(params)) {
        throw new RangeError("searchProcedures requires a params object.");
      }
      if (params.q !== undefined) {
        if (typeof params.q !== "string") {
          throw new RangeError(
            `q must be a string between 1 and ${PROCEDURE_QUERY_MAX_LENGTH} characters.`
          );
        }
        const trimmedQ = params.q.trim();
        if (trimmedQ.length < 1 || trimmedQ.length > PROCEDURE_QUERY_MAX_LENGTH) {
          throw new RangeError(
            `q must be between 1 and ${PROCEDURE_QUERY_MAX_LENGTH} non-whitespace characters.`
          );
        }
        query["q"] = trimmedQ;
      }
      if (params.level !== undefined) {
        if (
          typeof params.level !== "string" ||
          !VALID_PROCEDURE_LEVELS.has(params.level)
        ) {
          throw new RangeError(
            "level must be one of 'ministry', 'province', or 'ward'."
          );
        }
        query["level"] = params.level;
      }
      if (params.agency_code !== undefined) {
        const trimmedAgency =
          typeof params.agency_code === "string" ? params.agency_code.trim() : "";
        if (trimmedAgency.length < 1 || trimmedAgency.length > 64) {
          throw new RangeError(
            "agency_code must be between 1 and 64 non-whitespace characters."
          );
        }
        query["agency_code"] = trimmedAgency;
      }
      if (params.category !== undefined) {
        const trimmedCategory =
          typeof params.category === "string" ? params.category.trim() : "";
        if (trimmedCategory.length < 1 || trimmedCategory.length > 200) {
          throw new RangeError(
            "category must be between 1 and 200 non-whitespace characters."
          );
        }
        query["category"] = trimmedCategory;
      }
      if (params.full_process !== undefined) {
        if (typeof params.full_process !== "boolean") {
          throw new RangeError("full_process must be a boolean.");
        }
        query["full_process"] = params.full_process;
      }
      if (params.page !== undefined) {
        if (
          typeof params.page !== "number" ||
          !Number.isInteger(params.page) ||
          params.page < 1 ||
          params.page > 1000
        ) {
          throw new RangeError("page must be an integer between 1 and 1000.");
        }
        query["page"] = params.page;
      }
      if (params.page_size !== undefined) {
        if (
          typeof params.page_size !== "number" ||
          !Number.isInteger(params.page_size) ||
          params.page_size < 1 ||
          params.page_size > 50
        ) {
          throw new RangeError("page_size must be an integer between 1 and 50.");
        }
        query["page_size"] = params.page_size;
      }
    }

    const raw = await this.requestJson<SearchProceduresResponse>(
      "GET",
      "/procedures",
      {
        query,
        signal: options?.signal,
        bypassCache: options?.bypassCache,
      }
    );

    const items: MobileProcedureSummary[] = (raw.items ?? []).map((item) => {
      const safeSourceUrl = sanitizeDvcqgPortalUrl(item.source_url);
      return {
        ...item,
        safe_source_url: safeSourceUrl,
        source_url_verified: safeSourceUrl !== null,
      };
    });

    return {
      ...raw,
      items,
      disclaimer: {
        en: TTHC_PROCEDURE_DISCLAIMER_EN,
        vi: TTHC_PROCEDURE_DISCLAIMER_VI,
      },
    };
  }

  /**
   * 7b. Fetch a single Vietnamese Administrative Procedure (TTHC) detail by code or slug
   * with strict `https://dichvucong.gov.vn/` portal URL allowlist enforcement
   * (`GET /procedures/{codeOrSlug}`).
   */
  async getProcedure(
    codeOrSlug: string,
    options?: GetProcedureOptions & MobileRequestOptions
  ): Promise<MobileProcedureDetail> {
    if (!isValidProcedureCodeOrSlug(codeOrSlug)) {
      throw new RangeError(
        "codeOrSlug must be a valid TTHC procedure code or slug (1..200 ASCII alphanumeric/dot/underscore/hyphen characters, rejecting '..' and slashes)."
      );
    }
    const normalized = codeOrSlug.trim();
    const asOfDate =
      options?.as_of_date !== undefined
        ? validateIsoDate(options.as_of_date, "as_of_date")
        : undefined;

    const raw = await this.requestJson<ProcedureDetail>(
      "GET",
      `/procedures/${encodeURIComponent(normalized)}`,
      {
        query: asOfDate !== undefined ? { as_of_date: asOfDate } : undefined,
        signal: options?.signal,
        bypassCache: options?.bypassCache,
      }
    );

    const safeSourceUrl = sanitizeDvcqgPortalUrl(raw.source_url);
    return {
      ...raw,
      safe_source_url: safeSourceUrl,
      source_url_verified: safeSourceUrl !== null,
      disclaimer: {
        en: TTHC_PROCEDURE_DISCLAIMER_EN,
        vi: TTHC_PROCEDURE_DISCLAIMER_VI,
      },
    };
  }
}

export function createMobileDosLawClient(
  options: MobileLawClientOptions
): MobileDosLawClient {
  return new MobileDosLawClient(options);
}
