import type {
  CheckEffectivenessParams,
  CheckEffectivenessResponse,
  CheckObligationsParams,
  CheckObligationsResponse,
  CompareVersionsParams,
  CompareVersionsResponse,
  EvidencePack,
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
  SearchLawsParams,
  SubscribeChangesParams,
  SubscribeChangesResponse,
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
  readonly body: unknown;

  constructor(
    message: string,
    status: number,
    body: unknown,
    code?: LawErrorCode | string,
    requestId?: string
  ) {
    super(message);
    this.name = "DosLawApiError";
    this.status = status;
    this.body = body;
    this.code = code;
    this.requestId = requestId;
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
    method: "GET" | "POST",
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
                    code?: LawErrorCode | string;
                    message?: string;
                    request_id?: string;
                  };
                }
              ).error
            : undefined;
        throw new DosLawApiError(
          errObj?.message ?? `HTTP ${response.status} from ${path}`,
          response.status,
          parsed,
          errObj?.code,
          errObj?.request_id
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
    return this.request<GetArticleResponse>(
      "GET",
      `/v1/articles/${encodeURIComponent(params.node_uri)}`,
      { query: { as_of_date: params.as_of_date } }
    );
  }

  async getLawAsOf(params: GetLawAsOfParams): Promise<LawAsOfResponse> {
    return this.request<LawAsOfResponse>(
      "GET",
      `/v1/laws/${encodeURIComponent(params.doc_uri)}/as-of`,
      { query: { as_of_date: params.as_of_date } }
    );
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
    return this.request<CompareVersionsResponse>("GET", "/v1/versions/compare", {
      query: {
        node_uri: params.node_uri,
        date_a: params.date_a,
        date_b: params.date_b,
      },
    });
  }

  async getRelatedLaws(
    params: GetRelatedLawsParams
  ): Promise<GetRelatedLawsResponse> {
    return this.request<GetRelatedLawsResponse>(
      "GET",
      `/v1/laws/${encodeURIComponent(params.doc_uri)}/relations`,
      {
        query: {
          relation_types: params.relation_types?.join(","),
          depth: params.depth,
        },
      }
    );
  }

  async getRecentChanges(
    params: GetRecentChangesParams
  ): Promise<GetRecentChangesResponse> {
    return this.request<GetRecentChangesResponse>("GET", "/v1/changes/recent", {
      query: {
        since_date: params.since_date,
        domains: params.domains?.join(","),
        impact_level: params.impact_level,
      },
    });
  }

  async getWikiTopic(params: GetWikiTopicParams): Promise<GetWikiTopicResponse> {
    return this.request<GetWikiTopicResponse>("GET", "/v1/wiki/topics", {
      query: {
        q: params.slug_or_query,
        include_stale: params.include_stale,
      },
    });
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
}
