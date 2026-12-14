import type {
  BrowseCatalogInput,
  BrowseCatalogOutput,
  CatalogDocTypeInput,
  CheckEffectivenessParams,
  CheckEffectivenessResponse,
  CheckObligationsParams,
  CheckObligationsResponse,
  CompareVersionsParams,
  CompareVersionsResponse,
  CreateAnnotationParams,
  DeleteAnnotationResponse,
  DeleteWatchSubscriptionResponse,
  EffectivenessStatus,
  EvidencePack,
  FeedbackSubmissionParams,
  FeedbackSubmissionReceipt,
  GetArticleParams,
  GetArticleResponse,
  GetLawAsOfParams,
  GetRecentChangesParams,
  GetRecentChangesResponse,
  GetRelatedLawsParams,
  GetRelatedLawsResponse,
  GetWikiTopicParams,
  GetWikiTopicResponse,
  JurisdictionScope,
  LawAsOfResponse,
  LawErrorCode,
  ListWatchSubscriptionsResponse,
  SearchInScope,
  SearchLawsParams,
  SubscribeChangesParams,
  SubscribeChangesResponse,
  TenantAnnotation,
  VerifyCitationParams,
  VerifyCitationResponse,
} from "./types.js";

export interface DosLawClientOptions {
  apiKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  fetch?: typeof globalThis.fetch;
}

const DEFAULT_MAX_RETRIES = 2;
const MAX_ALLOWED_RETRIES = 5;
const DEFAULT_RETRY_BASE_DELAY_MS = 250;
const DEFAULT_RETRY_MAX_DELAY_MS = 10_000;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function validateRetryConfig(
  maxRetries: number,
  retryBaseDelayMs: number,
  retryMaxDelayMs: number
): void {
  if (
    !Number.isInteger(maxRetries) ||
    maxRetries < 0 ||
    maxRetries > MAX_ALLOWED_RETRIES
  ) {
    throw new RangeError(
      `maxRetries must be an integer between 0 and ${MAX_ALLOWED_RETRIES}`
    );
  }
  if (!Number.isFinite(retryBaseDelayMs) || retryBaseDelayMs < 0) {
    throw new RangeError("retryBaseDelayMs must be a non-negative finite number");
  }
  if (!Number.isFinite(retryMaxDelayMs) || retryMaxDelayMs < 0) {
    throw new RangeError("retryMaxDelayMs must be a non-negative finite number");
  }
}

export function computeRetryDelayMs(
  attempt: number,
  retryAfterSeconds: number | undefined,
  baseDelayMs: number,
  maxDelayMs: number
): number | null {
  if (retryAfterSeconds !== undefined) {
    const requestedMs = retryAfterSeconds * 1000;
    return requestedMs > maxDelayMs ? null : requestedMs;
  }
  return Math.min(baseDelayMs * 2 ** attempt, maxDelayMs);
}

function normalizeOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Normalizes optional `scope` and `province` filters and rejects combining
 * `scope: "central"` with a non-empty `province`.
 */
export function validateJurisdictionFilter(
  scope?: JurisdictionScope,
  province?: string
): { scope?: JurisdictionScope; province?: string } {
  const normalizedScope = normalizeOptionalString(scope) as
    | JurisdictionScope
    | undefined;
  const normalizedProvince = normalizeOptionalString(province);

  if (normalizedScope === "central" && normalizedProvince !== undefined) {
    throw new RangeError(
      'Invalid jurisdiction filter: scope "central" cannot be combined with a province filter.'
    );
  }

  return {
    ...(normalizedScope !== undefined ? { scope: normalizedScope } : {}),
    ...(normalizedProvince !== undefined ? { province: normalizedProvince } : {}),
  };
}

/**
 * Validates and constructs a normalized `SearchLawsParams` payload for REST/MCP.
 */
export function buildSearchLawsPayload(
  params: SearchLawsParams
): SearchLawsParams {
  const { scope, province } = validateJurisdictionFilter(
    params.scope,
    params.province
  );
  const docType = normalizeOptionalString(params.doc_type) as
    | CatalogDocTypeInput
    | undefined;
  const status = normalizeOptionalString(params.status) as
    | EffectivenessStatus
    | undefined;
  const issuer = normalizeOptionalString(params.issuer);
  const searchIn = normalizeOptionalString(params.search_in) as
    | SearchInScope
    | undefined;
  const year =
    typeof params.year === "number" && Number.isFinite(params.year)
      ? params.year
      : undefined;

  return {
    query: params.query,
    ...(params.domains !== undefined ? { domains: params.domains } : {}),
    ...(params.as_of_date !== undefined ? { as_of_date: params.as_of_date } : {}),
    ...(params.min_tier !== undefined ? { min_tier: params.min_tier } : {}),
    ...(params.limit !== undefined ? { limit: params.limit } : {}),
    ...(scope !== undefined ? { scope } : {}),
    ...(province !== undefined ? { province } : {}),
    ...(docType !== undefined ? { doc_type: docType } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(issuer !== undefined ? { issuer } : {}),
    ...(year !== undefined ? { year } : {}),
    ...(searchIn !== undefined ? { search_in: searchIn } : {}),
  };
}

export class DosLawApiError extends Error {
  readonly status: number;
  readonly code?: LawErrorCode | string;
  readonly requestId?: string;
  readonly errorType?: string;
  readonly retryAfterSeconds?: number;
  readonly body: unknown;

  constructor(
    message: string,
    status: number,
    body: unknown,
    code?: LawErrorCode | string,
    requestId?: string,
    errorType?: string,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "DosLawApiError";
    this.status = status;
    this.body = body;
    this.code = code;
    this.requestId = requestId;
    this.errorType = errorType;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class DosLawClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly retryMaxDelayMs: number;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(options: DosLawClientOptions) {
    if (!options.apiKey) {
      throw new Error("DosLawClient requires a non-empty apiKey (dos_sk_...)");
    }
    const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    const retryBaseDelayMs =
      options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
    const retryMaxDelayMs = options.retryMaxDelayMs ?? DEFAULT_RETRY_MAX_DELAY_MS;
    validateRetryConfig(maxRetries, retryBaseDelayMs, retryMaxDelayMs);

    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? "https://law.dos.ai").replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxRetries = maxRetries;
    this.retryBaseDelayMs = retryBaseDelayMs;
    this.retryMaxDelayMs = retryMaxDelayMs;
    this.sleepImpl = options.sleep ?? defaultSleep;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  private async request<T>(
    method: "GET" | "POST" | "DELETE",
    path: string,
    options?: {
      query?: Record<string, string | number | boolean | undefined>;
      body?: unknown;
      retryable?: boolean;
    }
  ): Promise<T> {
    const url = new URL(`${this.baseUrl}${path}`);
    if (options?.query) {
      for (const [key, value] of Object.entries(options.query)) {
        if (value !== undefined) {
          url.searchParams.set(key, String(value));
        }
      }
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: "application/json",
    };
    let serializedBody: string | undefined;
    if (options?.body !== undefined) {
      headers["Content-Type"] = "application/json";
      serializedBody = JSON.stringify(options.body);
    }

    const retryable = options?.retryable === true;

    for (let attempt = 0; ; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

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
      } finally {
        clearTimeout(timer);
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
                    type?: string;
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

        if (
          retryable &&
          (response.status === 429 || response.status === 503) &&
          attempt < this.maxRetries
        ) {
          const delayMs = computeRetryDelayMs(
            attempt,
            retryAfterSeconds,
            this.retryBaseDelayMs,
            this.retryMaxDelayMs
          );
          if (delayMs !== null) {
            await this.sleepImpl(delayMs);
            continue;
          }
        }

        throw new DosLawApiError(
          errObj?.message ?? `HTTP ${response.status} from ${path}`,
          response.status,
          parsed,
          errObj?.code,
          errObj?.request_id ?? headerRequestId,
          errObj?.type,
          retryAfterSeconds
        );
      }

      return parsed as T;
    }
  }

  async searchLaws(params: SearchLawsParams): Promise<EvidencePack> {
    const payload = buildSearchLawsPayload(params);
    return this.request<EvidencePack>("POST", "/v1/laws/search", {
      body: payload,
      retryable: true,
    });
  }

  async getArticle(params: GetArticleParams): Promise<GetArticleResponse> {
    return this.request<GetArticleResponse>("GET", "/v1/laws/article", {
      query: {
        node_uri: params.node_uri,
        as_of_date: params.as_of_date,
      },
      retryable: true,
    });
  }

  async getLawAsOf(params: GetLawAsOfParams): Promise<LawAsOfResponse> {
    return this.request<LawAsOfResponse>("GET", "/v1/laws/as-of", {
      query: {
        doc_uri: params.doc_uri,
        as_of_date: params.as_of_date,
        locale: params.locale,
      },
      retryable: true,
    });
  }

  async checkEffectiveness(
    params: CheckEffectivenessParams
  ): Promise<CheckEffectivenessResponse> {
    return this.request<CheckEffectivenessResponse>(
      "POST",
      "/v1/laws/effectiveness",
      { body: params, retryable: true }
    );
  }

  async compareVersions(
    params: CompareVersionsParams
  ): Promise<CompareVersionsResponse> {
    return this.request<CompareVersionsResponse>("POST", "/v1/laws/compare", {
      body: params,
      retryable: true,
    });
  }

  async getRelatedLaws(
    params: GetRelatedLawsParams
  ): Promise<GetRelatedLawsResponse> {
    return this.request<GetRelatedLawsResponse>("POST", "/v1/laws/related", {
      body: params,
      retryable: true,
    });
  }

  async getRecentChanges(
    params: GetRecentChangesParams
  ): Promise<GetRecentChangesResponse> {
    return this.request<GetRecentChangesResponse>(
      "POST",
      "/v1/laws/recent-changes",
      { body: params, retryable: true }
    );
  }

  async browseCatalog(
    params?: BrowseCatalogInput
  ): Promise<BrowseCatalogOutput> {
    const query: Record<string, string> = {};
    if (params) {
      const { scope, province } = validateJurisdictionFilter(
        params.scope,
        params.province
      );
      const entries: ReadonlyArray<
        readonly [keyof BrowseCatalogInput, string | number | undefined]
      > = [
        ["domain", params.domain],
        ["doc_type", params.doc_type],
        ["as_of_date", params.as_of_date],
        ["status", params.status],
        ["issuer", params.issuer],
        ["year", params.year],
        ["sort", params.sort],
        ["page", params.page],
        ["limit", params.limit],
        ["scope", scope],
        ["province", province],
      ];
      for (const [key, value] of entries) {
        if (value !== undefined && value !== null && value !== "") {
          query[key] = String(value);
        }
      }
    }
    return this.request<BrowseCatalogOutput>("GET", "/v1/laws/catalog", {
      query,
      retryable: true,
    });
  }

  async getWikiTopic(params: GetWikiTopicParams): Promise<GetWikiTopicResponse> {
    return this.request<GetWikiTopicResponse>("POST", "/v1/wiki/topics", {
      body: params,
      retryable: true,
    });
  }

  async getWikiTopicBySlug(
    slug: string,
    options?: { include_stale?: boolean }
  ): Promise<GetWikiTopicResponse> {
    return this.request<GetWikiTopicResponse>(
      "GET",
      `/v1/wiki/topics/${encodeURIComponent(slug)}`,
      { query: { include_stale: options?.include_stale }, retryable: true }
    );
  }

  async verifyCitation(
    params: VerifyCitationParams
  ): Promise<VerifyCitationResponse> {
    return this.request<VerifyCitationResponse>("POST", "/v1/citations/verify", {
      body: params,
      retryable: true,
    });
  }

  async checkObligations(
    params: CheckObligationsParams
  ): Promise<CheckObligationsResponse> {
    if (params.entity_profile === undefined && params.entity_profile_id === undefined) {
      throw new Error(
        "checkObligations requires either entity_profile or entity_profile_id"
      );
    }
    return this.request<CheckObligationsResponse>(
      "POST",
      "/v1/compliance/obligations",
      { body: params, retryable: true }
    );
  }

  async subscribeChanges(
    params: SubscribeChangesParams
  ): Promise<SubscribeChangesResponse> {
    // Explicitly pick only authorized fields; tenant_org_id is always server-bound.
    const payload: SubscribeChangesParams = {
      domains: params.domains,
      webhook_url: params.webhook_url,
      ...(params.doc_uris !== undefined ? { doc_uris: params.doc_uris } : {}),
      ...(params.entity_profile_id !== undefined
        ? { entity_profile_id: params.entity_profile_id }
        : {}),
    };
    return this.request<SubscribeChangesResponse>(
      "POST",
      "/v1/watch/subscriptions",
      { body: payload, retryable: false }
    );
  }

  async listWatchSubscriptions(): Promise<ListWatchSubscriptionsResponse> {
    return this.request<ListWatchSubscriptionsResponse>(
      "GET",
      "/v1/watch/subscriptions",
      { retryable: true }
    );
  }

  async deleteWatchSubscription(
    subscriptionId: string
  ): Promise<DeleteWatchSubscriptionResponse> {
    return this.request<DeleteWatchSubscriptionResponse>(
      "DELETE",
      `/v1/watch/subscriptions/${encodeURIComponent(subscriptionId)}`,
      { retryable: true }
    );
  }

  async submitFeedback(
    params: FeedbackSubmissionParams
  ): Promise<FeedbackSubmissionReceipt> {
    return this.request<FeedbackSubmissionReceipt>("POST", "/v1/feedback", {
      body: params,
      retryable: false,
    });
  }

  async listAnnotations(): Promise<TenantAnnotation[]> {
    return this.request<TenantAnnotation[]>("GET", "/v1/annotations", {
      retryable: true,
    });
  }

  async createAnnotation(
    params: CreateAnnotationParams
  ): Promise<TenantAnnotation> {
    return this.request<TenantAnnotation>("POST", "/v1/annotations", {
      body: params,
      retryable: false,
    });
  }

  async deleteAnnotation(
    annotationId: string
  ): Promise<DeleteAnnotationResponse> {
    return this.request<DeleteAnnotationResponse>(
      "DELETE",
      `/v1/annotations/${encodeURIComponent(annotationId)}`,
      { retryable: true }
    );
  }

  async getOpenApiSpec(): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>("GET", "/openapi.json", {
      retryable: true,
    });
  }
}
