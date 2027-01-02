import {
  buildAssessRegulatoryImpactPayload,
  buildCaseLawSearchPayload,
  buildCheckBusinessRiskPayload,
  buildCheckInvoiceVendorRiskPayload,
  buildGetCaseLawPrecedentPayload,
  buildGetHsTariffMcpPayload,
  buildGetProcedureMcpPayload,
  buildGetTemplatePayload,
  buildListTemplatesPayload,
  buildSearchHsCodesMcpPayload,
  buildSearchLawsPayload,
  buildSearchProceduresPayload,
  buildSubscribeChangesPayload,
  computeRetryDelayMs,
  validateRetryConfig,
} from "./client.js";
import type {
  AssessRegulatoryImpactRequest,
  CaseLawSearchInput,
  CheckBusinessRiskRequest,
  CheckEffectivenessParams,
  CheckInvoiceVendorRiskRequest,
  CheckObligationsParams,
  CheckPitBhxh2026Input,
  CheckPitBhxh2026McpOutput,
  CheckVat2027Input,
  CheckVat2027McpOutput,
  CompareVersionsParams,
  GetArticleParams,
  GetCaseLawPrecedentInput,
  GetHsTariffMcpInput,
  GetHsTariffMcpOutput,
  GetLawAsOfParams,
  GetProcedureMcpInput,
  GetProcedureMcpOutput,
  GetRecentChangesParams,
  GetRelatedLawsParams,
  GetTemplateInput,
  GetWikiTopicParams,
  ListTemplatesParams,
  McpToolCallResult,
  ScreenDecree141Input,
  ScreenDecree141McpOutput,
  ScreenDecree441Input,
  ScreenDecree441McpOutput,
  SearchHsCodesMcpInput,
  SearchHsCodesMcpOutput,
  SearchLawsParams,
  SearchProceduresMcpInput,
  SearchProceduresMcpOutput,
  SubscribeChangesParams,
  VerifyCitationParams,
} from "./types.js";
import {
  PIT_BHXH_REGIONS,
  PIT_BHXH_WORKER_TYPES,
  PIT_TAX_RESIDENCIES,
  VAT_CUTOVER_CATEGORIES,
  VAT_TAX_METHODS,
  VAT_TRANSACTION_TYPES,
} from "./types.js";

export const CASE_LAW_MCP_TOOL_NAMES = [
  "search_precedents",
  "get_precedent",
] as const;
export type CaseLawMcpToolName = (typeof CASE_LAW_MCP_TOOL_NAMES)[number];

export const TEMPLATES_MCP_TOOL_NAMES = [
  "search_templates",
  "get_template",
] as const;
export type TemplatesMcpToolName = (typeof TEMPLATES_MCP_TOOL_NAMES)[number];

export const HS_MCP_TOOL_NAMES = [
  "search_hs_codes",
  "get_hs_tariff",
] as const;
export type HsMcpToolName = (typeof HS_MCP_TOOL_NAMES)[number];

export const PROCEDURES_MCP_TOOL_NAMES = [
  "search_procedures",
  "get_procedure",
] as const;
export type ProceduresMcpToolName = (typeof PROCEDURES_MCP_TOOL_NAMES)[number];

export const COMPLIANCE_SCREENER_MCP_TOOL_NAMES = [
  "screen_decree_141",
  "screen_decree_441",
  "check_vat_2027",
  "check_pit_bhxh_2026",
] as const;
export type ComplianceScreenerMcpToolName =
  (typeof COMPLIANCE_SCREENER_MCP_TOOL_NAMES)[number];

const ISO_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const VAT_CATEGORY_SET = new Set<string>(VAT_CUTOVER_CATEGORIES);
const VAT_TX_TYPE_SET = new Set<string>(VAT_TRANSACTION_TYPES);
const VAT_TAX_METHOD_SET = new Set<string>(VAT_TAX_METHODS);
const PIT_WORKER_TYPE_SET = new Set<string>(PIT_BHXH_WORKER_TYPES);
const PIT_TAX_RESIDENCY_SET = new Set<string>(PIT_TAX_RESIDENCIES);
const PIT_REGION_SET = new Set<string>(PIT_BHXH_REGIONS);

function assertIsoDate(value: string, fieldName: string): void {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) {
    throw new Error(`${fieldName} must be a valid ISO date (YYYY-MM-DD)`);
  }
  const [yRaw, mRaw, dRaw] = value.split("-");
  const year = Number(yRaw);
  const month = Number(mRaw);
  const day = Number(dRaw);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    throw new Error(`${fieldName} must be a valid calendar ISO date (YYYY-MM-DD)`);
  }
}

const NON_RETRYABLE_MCP_TOOLS: ReadonlySet<string> = new Set([
  "subscribe_changes",
  "assess_regulatory_impact",
]);

export const MCP_PROTOCOL_VERSION = "2025-03-26";
export const DEFAULT_MCP_URL = "https://api.dos.ai/mcp/law";
export const DEFAULT_MCP_ENDPOINT = DEFAULT_MCP_URL;

export interface DosLawMcpClientOptions {
  apiKey: string;
  endpoint?: string;
  protocolVersion?: string;
  clientName?: string;
  clientVersion?: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  fetch?: typeof globalThis.fetch;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export class DosLawMcpError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(error: JsonRpcError) {
    super(`MCP JSON-RPC error ${error.code}: ${error.message}`);
    this.name = "DosLawMcpError";
    this.code = error.code;
    this.data = error.data;
  }
}

interface JsonRpcResponse<T> {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: T;
  error?: JsonRpcError;
}

function parseSseJsonRpc<T>(rawSse: string): JsonRpcResponse<T> {
  const lines = rawSse.split(/\r?\n/);
  const dataLines: string[] = [];
  let lastParsed: JsonRpcResponse<T> | null = null;

  for (const line of lines) {
    if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    } else if (line.trim() === "" && dataLines.length > 0) {
      const payload = dataLines.join("\n").trim();
      dataLines.length = 0;
      if (payload && payload !== "[DONE]") {
        lastParsed = JSON.parse(payload) as JsonRpcResponse<T>;
      }
    }
  }

  if (dataLines.length > 0) {
    const payload = dataLines.join("\n").trim();
    if (payload && payload !== "[DONE]") {
      lastParsed = JSON.parse(payload) as JsonRpcResponse<T>;
    }
  }

  if (!lastParsed) {
    throw new Error("MCP SSE stream ended without a JSON-RPC payload");
  }
  return lastParsed;
}

export class DosLawMcpClient {
  private readonly apiKey: string;
  private readonly endpoint: string;
  private readonly protocolVersion: string;
  private readonly clientName: string;
  private readonly clientVersion: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly retryMaxDelayMs: number;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly fetchImpl: typeof globalThis.fetch;
  private nextId = 1;
  private sessionId?: string;
  private sessionGeneration = 0;

  constructor(options: DosLawMcpClientOptions) {
    if (!options.apiKey) {
      throw new Error("DosLawMcpClient requires a non-empty apiKey (dos_sk_...)");
    }
    const maxRetries = options.maxRetries ?? 2;
    const retryBaseDelayMs = options.retryBaseDelayMs ?? 250;
    const retryMaxDelayMs = options.retryMaxDelayMs ?? 10_000;
    validateRetryConfig(maxRetries, retryBaseDelayMs, retryMaxDelayMs);

    this.apiKey = options.apiKey;
    this.endpoint = options.endpoint ?? DEFAULT_MCP_URL;
    this.protocolVersion = options.protocolVersion ?? MCP_PROTOCOL_VERSION;
    this.clientName = options.clientName ?? "@dos.ai/law";
    this.clientVersion = options.clientVersion ?? "0.56.0";
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxRetries = maxRetries;
    this.retryBaseDelayMs = retryBaseDelayMs;
    this.retryMaxDelayMs = retryMaxDelayMs;
    this.sleepImpl =
      options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  private resetSession(): {
    sentSessionId: undefined;
    sentGeneration: number;
  } {
    this.sessionId = undefined;
    this.sessionGeneration += 1;
    return { sentSessionId: undefined, sentGeneration: this.sessionGeneration };
  }

  private captureSession(): {
    sentSessionId: string | undefined;
    sentGeneration: number;
  } {
    return {
      sentSessionId: this.sessionId,
      sentGeneration: this.sessionGeneration,
    };
  }

  private applySessionFromResponse(
    status: number,
    returnedSessionId: string | undefined,
    sentSessionId: string | undefined,
    sentGeneration: number
  ): void {
    if (status === 404) {
      if (
        sentSessionId !== undefined &&
        this.sessionGeneration === sentGeneration &&
        this.sessionId === sentSessionId
      ) {
        this.sessionId = undefined;
        this.sessionGeneration += 1;
      }
      return;
    }
    if (returnedSessionId && this.sessionGeneration === sentGeneration) {
      this.sessionId = returnedSessionId;
    }
  }

  private buildHeaders(sentSessionId?: string): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": this.protocolVersion,
    };
    if (sentSessionId) {
      headers["Mcp-Session-Id"] = sentSessionId;
    }
    return headers;
  }

  private async notify(
    method: string,
    params?: Record<string, unknown>
  ): Promise<void> {
    const { sentSessionId, sentGeneration } = this.captureSession();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers: this.buildHeaders(sentSessionId),
        body: JSON.stringify({
          jsonrpc: "2.0",
          method,
          ...(params !== undefined ? { params } : {}),
        }),
        signal: controller.signal,
      });

      const returnedSessionId = response.headers.get("mcp-session-id")?.trim();
      this.applySessionFromResponse(
        response.status,
        returnedSessionId,
        sentSessionId,
        sentGeneration
      );

      if (!response.ok) {
        const rawText = await response.text();
        throw new Error(`MCP notification HTTP ${response.status}: ${rawText}`);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  private async rpc<T>(
    method: string,
    params?: Record<string, unknown>,
    retryable = true
  ): Promise<T> {
    const id = this.nextId++;
    const payload = JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      ...(params !== undefined ? { params } : {}),
    });

    // Reset once per logical initialize call so retries never clear a newer
    // session started concurrently by another initialize.
    const initSession =
      method === "initialize" ? this.resetSession() : undefined;

    for (let attempt = 0; ; attempt++) {
      const { sentSessionId, sentGeneration } =
        initSession ?? this.captureSession();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      let response: Response;
      let rawText: string;
      try {
        response = await this.fetchImpl(this.endpoint, {
          method: "POST",
          headers: this.buildHeaders(sentSessionId),
          body: payload,
          signal: controller.signal,
        });
        // Apply guarded session update immediately before reading the body so
        // an HTTP 404 still clears the expired session if body reading fails.
        const returnedSessionId = response.headers.get("mcp-session-id")?.trim();
        this.applySessionFromResponse(
          response.status,
          returnedSessionId,
          sentSessionId,
          sentGeneration
        );
        rawText = await response.text();
      } finally {
        clearTimeout(timer);
      }

      const contentType = response.headers.get("content-type") ?? "";

      if (!response.ok) {
        if (
          retryable &&
          (response.status === 429 || response.status === 503) &&
          attempt < this.maxRetries
        ) {
          const rawRetryAfter = response.headers.get("retry-after")?.trim();
          const retryAfterSeconds =
            rawRetryAfter && /^\d+$/.test(rawRetryAfter)
              ? Number(rawRetryAfter)
              : undefined;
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

        if (rawText.trim().length > 0 && contentType.includes("application/json")) {
          try {
            const errEnv = JSON.parse(rawText) as JsonRpcResponse<T>;
            if (errEnv.error) {
              throw new DosLawMcpError(errEnv.error);
            }
          } catch (inner) {
            if (inner instanceof DosLawMcpError) throw inner;
          }
        }
        throw new Error(`MCP HTTP ${response.status}: ${rawText}`);
      }

      const envelope = contentType.includes("text/event-stream")
        ? parseSseJsonRpc<T>(rawText)
        : (JSON.parse(rawText) as JsonRpcResponse<T>);

      if (envelope.error) {
        throw new DosLawMcpError(envelope.error);
      }

      return envelope.result as T;
    }
  }

  /**
   * Performs the full MCP 2025-03-26 initialization handshake:
   * sends `initialize` and follows with the `notifications/initialized`
   * notification (no JSON-RPC id, accepts HTTP 202 empty response).
   */
  async initialize(): Promise<Record<string, unknown>> {
    const result = await this.rpc<Record<string, unknown>>("initialize", {
      protocolVersion: this.protocolVersion,
      capabilities: {},
      clientInfo: {
        name: this.clientName,
        version: this.clientVersion,
      },
    });
    await this.notify("notifications/initialized");
    return result;
  }

  async ping(): Promise<Record<string, unknown>> {
    return this.rpc<Record<string, unknown>>("ping");
  }

  async listTools(): Promise<{ tools: Array<Record<string, unknown>> }> {
    return this.rpc<{ tools: Array<Record<string, unknown>> }>("tools/list");
  }

  async callTool<T = McpToolCallResult>(
    name: string,
    args: Record<string, unknown>
  ): Promise<T> {
    const retryable = !NON_RETRYABLE_MCP_TOOLS.has(name);
    return this.rpc<T>("tools/call", { name, arguments: args }, retryable);
  }

  // Typed convenience wrappers for canonical MCP tools

  async searchLaws(params: SearchLawsParams) {
    const payload = buildSearchLawsPayload(params);
    return this.callTool("search_laws", { ...payload });
  }

  getArticle(params: GetArticleParams) {
    return this.callTool("get_article", { ...params });
  }

  getLawAsOf(params: GetLawAsOfParams) {
    return this.callTool("get_law_as_of", {
      doc_uri: params.doc_uri,
      as_of_date: params.as_of_date,
      ...(params.locale !== undefined ? { locale: params.locale } : {}),
    });
  }

  checkEffectiveness(params: CheckEffectivenessParams) {
    return this.callTool("check_effectiveness", { ...params });
  }

  compareVersions(params: CompareVersionsParams) {
    return this.callTool("compare_versions", { ...params });
  }

  getRelatedLaws(params: GetRelatedLawsParams) {
    return this.callTool("get_related_laws", { ...params });
  }

  getRecentChanges(params: GetRecentChangesParams) {
    return this.callTool("get_recent_changes", { ...params });
  }

  getWikiTopic(params: GetWikiTopicParams) {
    return this.callTool("get_wiki_topic", { ...params });
  }

  verifyCitation(params: VerifyCitationParams) {
    return this.callTool("verify_citation", { ...params });
  }

  checkObligations(params: CheckObligationsParams) {
    return this.callTool("check_obligations", { ...params });
  }

  async subscribeChanges(params: SubscribeChangesParams) {
    const payload = buildSubscribeChangesPayload(params);
    return this.callTool("subscribe_changes", { ...payload });
  }

  async checkBusinessRisk(params: CheckBusinessRiskRequest) {
    const payload = buildCheckBusinessRiskPayload(params);
    return this.callTool("check_business_risk", { ...payload });
  }

  async checkInvoiceVendorRisk(params: CheckInvoiceVendorRiskRequest) {
    const payload = buildCheckInvoiceVendorRiskPayload(params);
    return this.callTool("check_invoice_vendor_risk", { ...payload });
  }

  async assessRegulatoryImpact(args: AssessRegulatoryImpactRequest) {
    const payload = buildAssessRegulatoryImpactPayload(args);
    return this.callTool("assess_regulatory_impact", { ...payload });
  }

  async searchPrecedents(input?: CaseLawSearchInput) {
    const payload = buildCaseLawSearchPayload(input);
    return this.callTool("search_precedents", { ...payload });
  }

  async getPrecedent(input: GetCaseLawPrecedentInput) {
    const payload = buildGetCaseLawPrecedentPayload(input);
    return this.callTool("get_precedent", { ...payload });
  }

  async searchTemplates(input?: ListTemplatesParams) {
    const payload = buildListTemplatesPayload(input);
    return this.callTool("search_templates", { ...payload });
  }

  async getTemplate(input: GetTemplateInput) {
    const payload = buildGetTemplatePayload(input);
    return this.callTool("get_template", { ...payload });
  }

  async searchHsCodes(
    payload: SearchHsCodesMcpInput
  ): Promise<SearchHsCodesMcpOutput> {
    const normalized = buildSearchHsCodesMcpPayload(payload);
    return this.callTool<SearchHsCodesMcpOutput>("search_hs_codes", {
      ...normalized,
    });
  }

  async getHsTariff(
    payload: GetHsTariffMcpInput
  ): Promise<GetHsTariffMcpOutput> {
    const normalized = buildGetHsTariffMcpPayload(payload);
    return this.callTool<GetHsTariffMcpOutput>("get_hs_tariff", {
      ...normalized,
    });
  }

  async searchProcedures(
    payload?: SearchProceduresMcpInput
  ): Promise<SearchProceduresMcpOutput> {
    const normalized = buildSearchProceduresPayload(payload);
    return this.callTool<SearchProceduresMcpOutput>("search_procedures", {
      ...normalized,
    });
  }

  async getProcedure(
    payload: GetProcedureMcpInput
  ): Promise<GetProcedureMcpOutput> {
    const normalized = buildGetProcedureMcpPayload(payload);
    return this.callTool<GetProcedureMcpOutput>("get_procedure", {
      ...normalized,
    });
  }

  async screenDecree141(
    params: ScreenDecree141Input
  ): Promise<ScreenDecree141McpOutput> {
    if (!params || (params.mode !== "hkd_einvoice" && params.mode !== "sme_cit_exemption")) {
      throw new Error(
        "screenDecree141 requires mode to be 'hkd_einvoice' or 'sme_cit_exemption'"
      );
    }
    if (
      typeof params.annual_revenue_vnd !== "number" ||
      !Number.isInteger(params.annual_revenue_vnd) ||
      params.annual_revenue_vnd < 0 ||
      params.annual_revenue_vnd > 1_000_000_000_000
    ) {
      throw new Error(
        "screenDecree141 annual_revenue_vnd must be an integer between 0 and 1,000,000,000,000"
      );
    }
    return this.callTool<ScreenDecree141McpOutput>("screen_decree_141", {
      ...params,
    });
  }

  async screenDecree441(
    params: ScreenDecree441Input
  ): Promise<ScreenDecree441McpOutput> {
    if (!params || (params.mode !== "cit_incentive" && params.mode !== "cash_exception")) {
      throw new Error(
        "screenDecree441 requires mode to be 'cit_incentive' or 'cash_exception'"
      );
    }
    return this.callTool<ScreenDecree441McpOutput>("screen_decree_441", {
      ...params,
    });
  }

  async checkVat2027(
    params: CheckVat2027Input
  ): Promise<CheckVat2027McpOutput> {
    if (!params || !VAT_CATEGORY_SET.has(params.category)) {
      throw new Error(
        `checkVat2027 requires a valid category (${VAT_CUTOVER_CATEGORIES.join(", ")})`
      );
    }
    assertIsoDate(params.supply_date, "checkVat2027.supply_date");
    assertIsoDate(params.invoice_date, "checkVat2027.invoice_date");
    if (
      params.transaction_type !== undefined &&
      !VAT_TX_TYPE_SET.has(params.transaction_type)
    ) {
      throw new Error(
        `checkVat2027 transaction_type must be one of: ${VAT_TRANSACTION_TYPES.join(", ")}`
      );
    }
    if (
      params.tax_method !== undefined &&
      !VAT_TAX_METHOD_SET.has(params.tax_method)
    ) {
      throw new Error(
        `checkVat2027 tax_method must be one of: ${VAT_TAX_METHODS.join(", ")}`
      );
    }
    if (
      params.net_amount_vnd !== undefined &&
      (typeof params.net_amount_vnd !== "number" ||
        !Number.isFinite(params.net_amount_vnd) ||
        params.net_amount_vnd < 0 ||
        params.net_amount_vnd > 1_000_000_000_000)
    ) {
      throw new Error(
        "checkVat2027 net_amount_vnd must be a finite number between 0 and 1,000,000,000,000"
      );
    }
    return this.callTool<CheckVat2027McpOutput>("check_vat_2027", {
      ...params,
    });
  }

  async checkPitBhxh2026(
    params: CheckPitBhxh2026Input
  ): Promise<CheckPitBhxh2026McpOutput> {
    if (!params || typeof params !== "object") {
      throw new Error("checkPitBhxh2026 requires an input object");
    }
    assertIsoDate(params.as_of_date, "checkPitBhxh2026.as_of_date");
    if (
      typeof params.gross_salary_vnd !== "number" ||
      !Number.isFinite(params.gross_salary_vnd) ||
      params.gross_salary_vnd < 0 ||
      params.gross_salary_vnd > 10_000_000_000
    ) {
      throw new Error(
        "checkPitBhxh2026 gross_salary_vnd must be a finite number between 0 and 10,000,000,000"
      );
    }
    if (
      params.insurance_salary_vnd !== undefined &&
      (typeof params.insurance_salary_vnd !== "number" ||
        !Number.isFinite(params.insurance_salary_vnd) ||
        params.insurance_salary_vnd < 0 ||
        params.insurance_salary_vnd > 10_000_000_000)
    ) {
      throw new Error(
        "checkPitBhxh2026 insurance_salary_vnd must be a finite number between 0 and 10,000,000,000"
      );
    }
    if (
      params.worker_type !== undefined &&
      !PIT_WORKER_TYPE_SET.has(params.worker_type)
    ) {
      throw new Error(
        `checkPitBhxh2026 worker_type must be one of: ${PIT_BHXH_WORKER_TYPES.join(", ")}`
      );
    }
    if (
      params.tax_residency !== undefined &&
      !PIT_TAX_RESIDENCY_SET.has(params.tax_residency)
    ) {
      throw new Error(
        `checkPitBhxh2026 tax_residency must be one of: ${PIT_TAX_RESIDENCIES.join(", ")}`
      );
    }
    if (params.region !== undefined && !PIT_REGION_SET.has(params.region)) {
      throw new Error(
        `checkPitBhxh2026 region must be one of: ${PIT_BHXH_REGIONS.join(", ")}`
      );
    }
    if (
      params.dependents_count !== undefined &&
      (typeof params.dependents_count !== "number" ||
        !Number.isInteger(params.dependents_count) ||
        params.dependents_count < 0 ||
        params.dependents_count > 20)
    ) {
      throw new Error(
        "checkPitBhxh2026 dependents_count must be an integer between 0 and 20"
      );
    }
    if (
      params.payments_per_month !== undefined &&
      (typeof params.payments_per_month !== "number" ||
        !Number.isInteger(params.payments_per_month) ||
        params.payments_per_month < 1 ||
        params.payments_per_month > 31)
    ) {
      throw new Error(
        "checkPitBhxh2026 payments_per_month must be an integer between 1 and 31"
      );
    }
    if (
      params.has_valid_pit_commitment !== undefined &&
      typeof params.has_valid_pit_commitment !== "boolean"
    ) {
      throw new Error(
        "checkPitBhxh2026 has_valid_pit_commitment must be a boolean"
      );
    }
    if (
      params.individual_withholding_request !== undefined &&
      typeof params.individual_withholding_request !== "boolean"
    ) {
      throw new Error(
        "checkPitBhxh2026 individual_withholding_request must be a boolean"
      );
    }
    if (
      params.locale !== undefined &&
      params.locale !== "vi" &&
      params.locale !== "en"
    ) {
      throw new Error("checkPitBhxh2026 locale must be 'vi' or 'en'");
    }
    return this.callTool<CheckPitBhxh2026McpOutput>("check_pit_bhxh_2026", {
      ...params,
    });
  }
}
