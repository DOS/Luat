import type {
  CheckEffectivenessParams,
  CheckEffectivenessResponse,
  CheckObligationsParams,
  CheckObligationsResponse,
  CompareVersionsParams,
  CompareVersionsResponse,
  CreateAnnotationParams,
  DeleteAnnotationResponse,
  DeleteWatchSubscriptionResponse,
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
  LawAsOfResponse,
  LawErrorCode,
  ListWatchSubscriptionsResponse,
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
  fetch?: typeof globalThis.fetch;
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
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(options: DosLawClientOptions) {
    if (!options.apiKey) {
      throw new Error("DosLawClient requires a non-empty apiKey (dos_sk_...)");
    }
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? "https://law.dos.ai").replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  private async request<T>(
    method: "GET" | "POST" | "DELETE",
    path: string,
    options?: {
      query?: Record<string, string | number | boolean | undefined>;
      body?: unknown;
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

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.apiKey}`,
        Accept: "application/json",
      };
      let serializedBody: string | undefined;
      if (options?.body !== undefined) {
        headers["Content-Type"] = "application/json";
        serializedBody = JSON.stringify(options.body);
      }

      const response = await this.fetchImpl(url.toString(), {
        method,
        headers,
        body: serializedBody,
        signal: controller.signal,
      });

      const text = await response.text();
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
        const headerRequestId = response.headers.get("x-request-id")?.trim() || undefined;
        const rawRetryAfter = response.headers.get("retry-after")?.trim();
        const retryAfterSeconds =
          rawRetryAfter && /^\d+$/.test(rawRetryAfter)
            ? Number(rawRetryAfter)
            : undefined;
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
    } finally {
      clearTimeout(timer);
    }
  }

  async searchLaws(params: SearchLawsParams): Promise<EvidencePack> {
    return this.request<EvidencePack>("POST", "/v1/laws/search", { body: params });
  }

  async getArticle(params: GetArticleParams): Promise<GetArticleResponse> {
    return this.request<GetArticleResponse>("GET", "/v1/laws/article", {
      query: {
        node_uri: params.node_uri,
        as_of_date: params.as_of_date,
      },
    });
  }

  async getLawAsOf(params: GetLawAsOfParams): Promise<LawAsOfResponse> {
    return this.request<LawAsOfResponse>("GET", "/v1/laws/as-of", {
      query: {
        doc_uri: params.doc_uri,
        as_of_date: params.as_of_date,
      },
    });
  }

  async checkEffectiveness(
    params: CheckEffectivenessParams
  ): Promise<CheckEffectivenessResponse> {
    return this.request<CheckEffectivenessResponse>(
      "POST",
      "/v1/laws/effectiveness",
      { body: params }
    );
  }

  async compareVersions(
    params: CompareVersionsParams
  ): Promise<CompareVersionsResponse> {
    return this.request<CompareVersionsResponse>("POST", "/v1/laws/compare", {
      body: params,
    });
  }

  async getRelatedLaws(
    params: GetRelatedLawsParams
  ): Promise<GetRelatedLawsResponse> {
    return this.request<GetRelatedLawsResponse>("POST", "/v1/laws/related", {
      body: params,
    });
  }

  async getRecentChanges(
    params: GetRecentChangesParams
  ): Promise<GetRecentChangesResponse> {
    return this.request<GetRecentChangesResponse>(
      "POST",
      "/v1/laws/recent-changes",
      { body: params }
    );
  }

  async getWikiTopic(params: GetWikiTopicParams): Promise<GetWikiTopicResponse> {
    return this.request<GetWikiTopicResponse>("POST", "/v1/wiki/topics", {
      body: params,
    });
  }

  async getWikiTopicBySlug(
    slug: string,
    options?: { include_stale?: boolean }
  ): Promise<GetWikiTopicResponse> {
    return this.request<GetWikiTopicResponse>(
      "GET",
      `/v1/wiki/topics/${encodeURIComponent(slug)}`,
      { query: { include_stale: options?.include_stale } }
    );
  }

  async verifyCitation(
    params: VerifyCitationParams
  ): Promise<VerifyCitationResponse> {
    return this.request<VerifyCitationResponse>("POST", "/v1/citations/verify", {
      body: params,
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
      { body: params }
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
      { body: payload }
    );
  }

  async listWatchSubscriptions(): Promise<ListWatchSubscriptionsResponse> {
    return this.request<ListWatchSubscriptionsResponse>(
      "GET",
      "/v1/watch/subscriptions"
    );
  }

  async deleteWatchSubscription(
    subscriptionId: string
  ): Promise<DeleteWatchSubscriptionResponse> {
    return this.request<DeleteWatchSubscriptionResponse>(
      "DELETE",
      `/v1/watch/subscriptions/${encodeURIComponent(subscriptionId)}`
    );
  }

  async submitFeedback(
    params: FeedbackSubmissionParams
  ): Promise<FeedbackSubmissionReceipt> {
    return this.request<FeedbackSubmissionReceipt>("POST", "/v1/feedback", {
      body: params,
    });
  }

  async listAnnotations(): Promise<TenantAnnotation[]> {
    return this.request<TenantAnnotation[]>("GET", "/v1/annotations");
  }

  async createAnnotation(
    params: CreateAnnotationParams
  ): Promise<TenantAnnotation> {
    return this.request<TenantAnnotation>("POST", "/v1/annotations", {
      body: params,
    });
  }

  async deleteAnnotation(
    annotationId: string
  ): Promise<DeleteAnnotationResponse> {
    return this.request<DeleteAnnotationResponse>(
      "DELETE",
      `/v1/annotations/${encodeURIComponent(annotationId)}`
    );
  }

  async getOpenApiSpec(): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>("GET", "/openapi.json");
  }
}
