import { normalizeTaxCode } from "./tax-code.js";
import {
  isValidCanonicalUri,
  isValidCaseLawSlug,
  isValidCuratedTemplateId,
  isValidDocumentUri,
  isValidHsChapter,
  isValidProcedureCodeOrSlug,
  isValidTemplateId,
  normalizeHsCodeInput,
} from "./uri.js";
import {
  CASE_LAW_DOMAINS,
  CASE_LAW_STATUSES,
  CATALOG_QUERY_MAX_LENGTH,
  HS_CODE_LEVELS,
  HS_TARIFF_CURRENCIES,
  HS_TARIFF_REGIMES,
  INVOICE_TYPES,
  PROCEDURE_LEVELS,
  TEMPLATE_SOURCE_FILTERS,
  TEMPLATE_STATUS_FILTERS,
  WATCH_DELIVERY_MODES,
  WATCH_SUBSCRIPTION_SCOPES,
  type AddMstWatchlistItemInput,
  type AddMstWatchlistRequest,
  type AddMstWatchlistResponse,
  type AssessRegulatoryImpactRequest,
  type AssessRegulatoryImpactResponse,
  type BrowseCatalogInput,
  type BrowseCatalogOutput,
  type CaseLawDomain,
  type CaseLawPrecedentDetail,
  type CaseLawSearchInput,
  type CaseLawSearchOutput,
  type CaseLawStatus,
  type CatalogDocTypeInput,
  type CheckBusinessRiskRequest,
  type CheckBusinessRiskResponse,
  type CheckEffectivenessParams,
  type CheckEffectivenessResponse,
  type CheckInvoiceVendorRiskRequest,
  type CheckInvoiceVendorRiskResponse,
  type CheckObligationsParams,
  type CheckObligationsResponse,
  type CompareVersionsParams,
  type CompareVersionsResponse,
  type CreateAnnotationParams,
  type CreateBusinessRiskCorrectionRequest,
  type CreateBusinessRiskCorrectionResponse,
  type DeleteAnnotationResponse,
  type DeleteMstWatchlistItemResponse,
  type DeleteWatchSubscriptionResponse,
  type DownloadTemplateDocxResult,
  type EffectivenessStatus,
  type EntityProfile,
  type EvidencePack,
  type FeedbackSubmissionParams,
  type FeedbackSubmissionReceipt,
  type GetArticleParams,
  type GetArticleResponse,
  type GetCaseLawPrecedentInput,
  type GetHsTariffMcpInput,
  type GetLawAsOfParams,
  type GetProcedureOptions,
  type GetProcedureParams,
  type GetRecentChangesParams,
  type GetRecentChangesResponse,
  type GetRelatedLawsParams,
  type GetRelatedLawsResponse,
  type GetTemplateInput,
  type GetTemplateOptions,
  type GetWikiTopicParams,
  type GetWikiTopicResponse,
  type HsCodeDetail,
  type HsCodeLevel,
  type HsCodeSearchQuery,
  type HsCodeSearchResponse,
  type HsTariffCalculateRequest,
  type HsTariffCalculateResponse,
  type HsTariffCurrency,
  type HsTariffRegime,
  type InvoiceType,
  type JurisdictionScope,
  type LawAsOfResponse,
  type LawEntitlementsResponse,
  type LawErrorCode,
  type ListMstWatchlistQuery,
  type ListMstWatchlistResponse,
  type ListTemplatesParams,
  type ListWatchSubscriptionsResponse,
  type ProcedureDetail,
  type ProcedureLevel,
  type SearchHsCodesMcpInput,
  type SearchInScope,
  type SearchLawsParams,
  type SearchProceduresParams,
  type SearchProceduresResponse,
  type SubscribeChangesParams,
  type SubscribeChangesResponse,
  type TemplateDetail,
  type TemplateSourceFilter,
  type TemplatesListResponse,
  type TemplateStatusFilter,
  type TenantAnnotation,
  type VerifyCitationParams,
  type VerifyCitationResponse,
  type WatchDeliveryMode,
  type WatchSubscriptionScope,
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

export const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";

const DEFAULT_MAX_RETRIES = 2;
const MAX_ALLOWED_RETRIES = 5;
const DEFAULT_RETRY_BASE_DELAY_MS = 250;
const DEFAULT_RETRY_MAX_DELAY_MS = 10_000;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_PATTERN = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
const WATCH_SUBSCRIPTION_SCOPE_SET: ReadonlySet<string> = new Set(
  WATCH_SUBSCRIPTION_SCOPES
);
const WATCH_DELIVERY_MODE_SET: ReadonlySet<string> = new Set(
  WATCH_DELIVERY_MODES
);
const INVOICE_TYPE_SET: ReadonlySet<string> = new Set(INVOICE_TYPES);
const CASE_LAW_DOMAIN_SET: ReadonlySet<string> = new Set(CASE_LAW_DOMAINS);
const CASE_LAW_STATUS_SET: ReadonlySet<string> = new Set(CASE_LAW_STATUSES);
const TEMPLATE_SOURCE_FILTER_SET: ReadonlySet<string> = new Set(
  TEMPLATE_SOURCE_FILTERS
);
const HS_TARIFF_REGIME_SET: ReadonlySet<string> = new Set(HS_TARIFF_REGIMES);
const HS_CODE_LEVEL_SET: ReadonlySet<number> = new Set(HS_CODE_LEVELS);
const HS_TARIFF_CURRENCY_SET: ReadonlySet<string> = new Set(
  HS_TARIFF_CURRENCIES
);
const PROCEDURE_LEVEL_SET: ReadonlySet<string> = new Set(PROCEDURE_LEVELS);
const TEMPLATE_STATUS_FILTER_SET: ReadonlySet<string> = new Set(
  TEMPLATE_STATUS_FILTERS
);
const ENTITY_TYPE_SET: ReadonlySet<string> = new Set([
  "sme",
  "hkd",
  "llc",
  "jsc",
  "fdi",
  "individual",
  "other",
]);
const TAX_METHOD_SET: ReadonlySet<string> = new Set([
  "deduction",
  "direct",
  "presumptive",
]);
const ALLOWED_ENTITY_PROFILE_KEYS: ReadonlySet<string> = new Set([
  "entity_type",
  "industry_code",
  "annual_revenue_vnd",
  "employee_count",
  "region_code",
  "tax_method",
]);

function validateUuid(value: string, fieldName: string): string {
  if (typeof value !== "string") {
    throw new RangeError(`${fieldName} must be a valid UUID string.`);
  }
  const trimmed = value.trim();
  if (!UUID_PATTERN.test(trimmed)) {
    throw new RangeError(`${fieldName} must be a valid UUID.`);
  }
  return trimmed;
}

function validateIsoDate(value: string, fieldName: string): string {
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

function validateHttpsWebhookUrl(value: string): string {
  const trimmed = value.trim();
  if (!/^https:\/\//i.test(trimmed)) {
    throw new RangeError(
      "webhook_url must be a valid https:// URL without embedded credentials."
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new RangeError(
      "webhook_url must be a valid https:// URL without embedded credentials."
    );
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.length === 0 ||
    parsed.username !== "" ||
    parsed.password !== ""
  ) {
    throw new RangeError(
      "webhook_url must be a valid https:// URL without embedded credentials."
    );
  }
  return trimmed;
}

/**
 * Validates and constructs a normalized `AssessRegulatoryImpactRequest` payload for REST/MCP.
 * Strictly rejects caller-supplied `tenant_org_id`, validates canonical/document URIs,
 * UUIDs, `YYYY-MM-DD` date ordering (`date_a <= date_b`), and required target/entity selectors.
 */
export function buildAssessRegulatoryImpactPayload(
  req: AssessRegulatoryImpactRequest
): AssessRegulatoryImpactRequest {
  if (req === null || typeof req !== "object" || Array.isArray(req)) {
    throw new RangeError("assessRegulatoryImpact requires a request object.");
  }
  if ("tenant_org_id" in (req as unknown as Record<string, unknown>)) {
    throw new RangeError(
      "tenant_org_id must never be caller-supplied; it is bound exclusively server-side."
    );
  }

  if (req.node_uri === undefined && req.doc_uri === undefined) {
    throw new RangeError(
      "Provide either node_uri or doc_uri to assess regulatory impact."
    );
  }

  let nodeUri: string | undefined;
  if (req.node_uri !== undefined) {
    if (typeof req.node_uri !== "string" || !isValidCanonicalUri(req.node_uri)) {
      throw new RangeError(
        "node_uri must be a valid canonical Vietnamese legal URI."
      );
    }
    nodeUri = req.node_uri;
  }

  let docUri: string | undefined;
  if (req.doc_uri !== undefined) {
    if (typeof req.doc_uri !== "string" || !isValidDocumentUri(req.doc_uri)) {
      throw new RangeError(
        "doc_uri must be a valid canonical Vietnamese legal document URI."
      );
    }
    docUri = req.doc_uri;
  }

  const dateA = validateIsoDate(req.date_a, "date_a");
  const dateB = validateIsoDate(req.date_b, "date_b");
  if (dateA > dateB) {
    throw new RangeError("date_a must be less than or equal to date_b.");
  }

  if (
    req.entity_profile === undefined &&
    req.entity_profile_id === undefined &&
    req.project_id === undefined
  ) {
    throw new RangeError(
      "Provide entity_profile, entity_profile_id, or project_id."
    );
  }

  let normalizedEntityProfile: EntityProfile | undefined;
  if (req.entity_profile !== undefined) {
    const profile = req.entity_profile;
    if (
      profile === null ||
      typeof profile !== "object" ||
      Array.isArray(profile) ||
      !ENTITY_TYPE_SET.has(profile.entity_type)
    ) {
      throw new RangeError(
        "entity_profile must be an object with a valid entity_type."
      );
    }
    const profileRecord = profile as unknown as Record<string, unknown>;
    if ("tenant_org_id" in profileRecord) {
      throw new RangeError(
        "tenant_org_id must never be caller-supplied; it is bound exclusively server-side."
      );
    }
    for (const key of Object.keys(profileRecord)) {
      if (!ALLOWED_ENTITY_PROFILE_KEYS.has(key)) {
        throw new RangeError(`Unknown entity_profile field: ${key}.`);
      }
    }

    let industryCode: string | undefined;
    if (profile.industry_code !== undefined) {
      if (
        typeof profile.industry_code !== "string" ||
        profile.industry_code.trim().length === 0
      ) {
        throw new RangeError(
          "entity_profile.industry_code must be a non-empty string."
        );
      }
      industryCode = profile.industry_code.trim();
    }

    let regionCode: string | undefined;
    if (profile.region_code !== undefined) {
      if (
        typeof profile.region_code !== "string" ||
        profile.region_code.trim().length === 0
      ) {
        throw new RangeError(
          "entity_profile.region_code must be a non-empty string."
        );
      }
      regionCode = profile.region_code.trim();
    }

    if (
      profile.annual_revenue_vnd !== undefined &&
      (typeof profile.annual_revenue_vnd !== "number" ||
        !Number.isFinite(profile.annual_revenue_vnd) ||
        profile.annual_revenue_vnd < 0)
    ) {
      throw new RangeError(
        "entity_profile.annual_revenue_vnd must be a non-negative finite number."
      );
    }
    if (
      profile.employee_count !== undefined &&
      (typeof profile.employee_count !== "number" ||
        !Number.isSafeInteger(profile.employee_count) ||
        profile.employee_count < 0)
    ) {
      throw new RangeError(
        "entity_profile.employee_count must be a non-negative safe integer."
      );
    }
    if (
      profile.tax_method !== undefined &&
      !TAX_METHOD_SET.has(profile.tax_method)
    ) {
      throw new RangeError(
        `Invalid entity_profile.tax_method: ${String(profile.tax_method)}.`
      );
    }

    normalizedEntityProfile = {
      entity_type: profile.entity_type,
      ...(industryCode !== undefined ? { industry_code: industryCode } : {}),
      ...(profile.annual_revenue_vnd !== undefined
        ? { annual_revenue_vnd: profile.annual_revenue_vnd }
        : {}),
      ...(profile.employee_count !== undefined
        ? { employee_count: profile.employee_count }
        : {}),
      ...(regionCode !== undefined ? { region_code: regionCode } : {}),
      ...(profile.tax_method !== undefined
        ? { tax_method: profile.tax_method }
        : {}),
    };
  }

  const entityProfileId =
    req.entity_profile_id !== undefined
      ? validateUuid(req.entity_profile_id, "entity_profile_id")
      : undefined;

  const projectId =
    req.project_id !== undefined
      ? validateUuid(req.project_id, "project_id")
      : undefined;

  let domains: string[] | undefined;
  if (req.domains !== undefined) {
    if (
      !Array.isArray(req.domains) ||
      req.domains.length > 20 ||
      req.domains.some((d) => typeof d !== "string" || d.trim().length === 0)
    ) {
      throw new RangeError(
        "domains must be an array of up to 20 non-empty strings."
      );
    }
    domains = req.domains.map((d) => d.trim());
  }

  return {
    ...(nodeUri !== undefined ? { node_uri: nodeUri } : {}),
    ...(docUri !== undefined ? { doc_uri: docUri } : {}),
    date_a: dateA,
    date_b: dateB,
    ...(normalizedEntityProfile !== undefined
      ? { entity_profile: normalizedEntityProfile }
      : {}),
    ...(entityProfileId !== undefined
      ? { entity_profile_id: entityProfileId }
      : {}),
    ...(projectId !== undefined ? { project_id: projectId } : {}),
    ...(domains !== undefined ? { domains } : {}),
  };
}

/**
 * Validates and constructs a normalized `SubscribeChangesParams` payload for REST/MCP.
 * Strictly rejects caller-supplied `tenant_org_id` and non-HTTPS `webhook_url`.
 */
export function buildSubscribeChangesPayload(
  params: SubscribeChangesParams
): SubscribeChangesParams {
  if ("tenant_org_id" in (params as Record<string, unknown>)) {
    throw new RangeError(
      "tenant_org_id must never be caller-supplied; it is bound exclusively server-side."
    );
  }

  let subscriptionScope: WatchSubscriptionScope | undefined;
  if (params.subscription_scope !== undefined) {
    if (!WATCH_SUBSCRIPTION_SCOPE_SET.has(params.subscription_scope)) {
      throw new RangeError(
        `Invalid subscription_scope: ${String(params.subscription_scope)}. Expected one of ${WATCH_SUBSCRIPTION_SCOPES.join(", ")}.`
      );
    }
    subscriptionScope = params.subscription_scope;
  }

  let deliveryMode: WatchDeliveryMode | undefined;
  if (params.delivery_mode !== undefined) {
    if (!WATCH_DELIVERY_MODE_SET.has(params.delivery_mode)) {
      throw new RangeError(
        `Invalid delivery_mode: ${String(params.delivery_mode)}. Expected one of ${WATCH_DELIVERY_MODES.join(", ")}.`
      );
    }
    deliveryMode = params.delivery_mode;
  }

  const domainsCount = params.domains?.length ?? 0;
  const docUrisCount = params.doc_uris?.length ?? 0;
  if (
    subscriptionScope !== "business_risk_mst" &&
    domainsCount < 1 &&
    docUrisCount < 1
  ) {
    throw new RangeError(
      "Provide at least one domain or one document URI to subscribe (unless subscription_scope is business_risk_mst)."
    );
  }

  let normalizedWebhookUrl: string | null | undefined = params.webhook_url;
  if (deliveryMode === "webhook") {
    if (typeof params.webhook_url !== "string" || params.webhook_url.trim().length === 0) {
      throw new RangeError("webhook_url is required when delivery_mode is webhook.");
    }
    normalizedWebhookUrl = validateHttpsWebhookUrl(params.webhook_url);
  } else if (deliveryMode === "in_app_only") {
    if (params.webhook_url !== undefined && params.webhook_url !== null) {
      throw new RangeError(
        "webhook_url must be omitted or null when delivery_mode is in_app_only."
      );
    }
  } else if (typeof params.webhook_url === "string") {
    normalizedWebhookUrl = validateHttpsWebhookUrl(params.webhook_url);
  }

  const entityProfileId =
    params.entity_profile_id !== undefined
      ? validateUuid(params.entity_profile_id, "entity_profile_id")
      : undefined;

  return {
    ...(params.domains !== undefined ? { domains: params.domains } : {}),
    ...(params.doc_uris !== undefined ? { doc_uris: params.doc_uris } : {}),
    ...(entityProfileId !== undefined
      ? { entity_profile_id: entityProfileId }
      : {}),
    ...(normalizedWebhookUrl !== undefined
      ? { webhook_url: normalizedWebhookUrl }
      : {}),
    ...(subscriptionScope !== undefined
      ? { subscription_scope: subscriptionScope }
      : {}),
    ...(deliveryMode !== undefined ? { delivery_mode: deliveryMode } : {}),
  };
}

/**
 * Validates and constructs a normalized `CheckBusinessRiskRequest` payload for REST/MCP.
 */
export function buildCheckBusinessRiskPayload(
  req: CheckBusinessRiskRequest
): CheckBusinessRiskRequest {
  const taxCode = normalizeTaxCode(req.tax_code);
  return {
    tax_code: taxCode,
    ...(req.include_industries !== undefined
      ? { include_industries: req.include_industries }
      : {}),
    ...(req.include_fuzzy_matches !== undefined
      ? { include_fuzzy_matches: req.include_fuzzy_matches }
      : {}),
    ...(req.force_refresh !== undefined
      ? { force_refresh: req.force_refresh }
      : {}),
  };
}

/**
 * Validates and constructs a normalized `CheckInvoiceVendorRiskRequest` payload for REST/MCP.
 */
export function buildCheckInvoiceVendorRiskPayload(
  req: CheckInvoiceVendorRiskRequest
): CheckInvoiceVendorRiskRequest {
  const taxCode = normalizeTaxCode(req.tax_code);
  const invoiceDate = validateIsoDate(req.invoice_date, "invoice_date");

  if (
    req.invoice_amount_vnd !== undefined &&
    (typeof req.invoice_amount_vnd !== "number" ||
      !Number.isFinite(req.invoice_amount_vnd) ||
      req.invoice_amount_vnd < 0)
  ) {
    throw new RangeError("invoice_amount_vnd must be a non-negative finite number.");
  }
  if (
    req.same_day_total_vnd !== undefined &&
    (typeof req.same_day_total_vnd !== "number" ||
      !Number.isFinite(req.same_day_total_vnd) ||
      req.same_day_total_vnd < 0)
  ) {
    throw new RangeError("same_day_total_vnd must be a non-negative finite number.");
  }

  let invoiceType: InvoiceType | undefined;
  if (req.invoice_type !== undefined) {
    if (!INVOICE_TYPE_SET.has(req.invoice_type)) {
      throw new RangeError(
        `Invalid invoice_type: ${String(req.invoice_type)}. Expected one of ${INVOICE_TYPES.join(", ")}.`
      );
    }
    invoiceType = req.invoice_type;
  }

  return {
    tax_code: taxCode,
    invoice_date: invoiceDate,
    ...(req.invoice_amount_vnd !== undefined
      ? { invoice_amount_vnd: req.invoice_amount_vnd }
      : {}),
    ...(req.same_day_total_vnd !== undefined
      ? { same_day_total_vnd: req.same_day_total_vnd }
      : {}),
    ...(invoiceType !== undefined ? { invoice_type: invoiceType } : {}),
  };
}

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

/**
 * Validates and normalizes a case-law precedent slug (lowercase kebab-case ASCII, 1..160 chars).
 */
export function validateCaseLawSlug(slug: string): string {
  if (typeof slug !== "string" || !isValidCaseLawSlug(slug)) {
    throw new RangeError(
      "slug must be a lowercase kebab-case ASCII string of length 1..160."
    );
  }
  return slug.trim();
}

/**
 * Validates and constructs a normalized `CaseLawSearchInput` payload for REST/MCP.
 */
export function buildCaseLawSearchPayload(
  input?: CaseLawSearchInput
): CaseLawSearchInput {
  if (input === undefined) {
    return {};
  }
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new RangeError("searchCaseLawPrecedents requires an input object.");
  }

  let q: string | undefined;
  if (input.q !== undefined) {
    if (typeof input.q !== "string") {
      throw new RangeError("q must be a non-empty string of length 1..300.");
    }
    const trimmedQ = input.q.trim();
    if (trimmedQ.length < 1 || trimmedQ.length > 300) {
      throw new RangeError("q must be between 1 and 300 non-whitespace characters.");
    }
    q = trimmedQ;
  }

  let domain: CaseLawDomain | undefined;
  if (input.domain !== undefined) {
    if (typeof input.domain !== "string" || !CASE_LAW_DOMAIN_SET.has(input.domain)) {
      throw new RangeError(
        `Invalid domain: ${String(input.domain)}. Expected one of ${CASE_LAW_DOMAINS.join(", ")}.`
      );
    }
    domain = input.domain;
  }

  let status: CaseLawStatus | undefined;
  if (input.status !== undefined) {
    if (typeof input.status !== "string" || !CASE_LAW_STATUS_SET.has(input.status)) {
      throw new RangeError(
        `Invalid status: ${String(input.status)}. Expected one of ${CASE_LAW_STATUSES.join(", ")}.`
      );
    }
    status = input.status;
  }

  let year: number | undefined;
  if (input.year !== undefined) {
    if (
      typeof input.year !== "number" ||
      !Number.isInteger(input.year) ||
      input.year < 2000 ||
      input.year > 2100
    ) {
      throw new RangeError("year must be an integer between 2000 and 2100.");
    }
    year = input.year;
  }

  let docUri: string | undefined;
  if (input.doc_uri !== undefined) {
    if (typeof input.doc_uri !== "string") {
      throw new RangeError(
        "doc_uri must be a valid canonical Vietnamese legal document URI."
      );
    }
    const trimmedDocUri = input.doc_uri.trim();
    if (!isValidDocumentUri(trimmedDocUri)) {
      throw new RangeError(
        "doc_uri must be a valid canonical Vietnamese legal document URI."
      );
    }
    docUri = trimmedDocUri;
  }

  let page: number | undefined;
  if (input.page !== undefined) {
    if (
      typeof input.page !== "number" ||
      !Number.isInteger(input.page) ||
      input.page < 1 ||
      input.page > 200
    ) {
      throw new RangeError("page must be an integer between 1 and 200.");
    }
    page = input.page;
  }

  let limit: number | undefined;
  if (input.limit !== undefined) {
    if (
      typeof input.limit !== "number" ||
      !Number.isInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > 50
    ) {
      throw new RangeError("limit must be an integer between 1 and 50.");
    }
    limit = input.limit;
  }

  return {
    ...(q !== undefined ? { q } : {}),
    ...(domain !== undefined ? { domain } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(year !== undefined ? { year } : {}),
    ...(docUri !== undefined ? { doc_uri: docUri } : {}),
    ...(page !== undefined ? { page } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

/**
 * Validates and constructs a normalized `GetCaseLawPrecedentInput` payload for MCP.
 */
export function buildGetCaseLawPrecedentPayload(
  input: GetCaseLawPrecedentInput
): GetCaseLawPrecedentInput {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new RangeError("getPrecedent requires an input object with slug.");
  }
  return {
    slug: validateCaseLawSlug(input.slug),
  };
}

/**
 * Validates and normalizes an Official Legal Template or Curated Contract Template identifier
 * (`proc:...`, `app:...`, or `curated:<slug>`).
 */
export function validateTemplateId(id: string): string {
  if (typeof id !== "string" || !isValidTemplateId(id)) {
    throw new RangeError(
      "id must be a valid template ID matching /^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$/ (length 5..200; curated: 9..128)."
    );
  }
  return id.trim();
}

/**
 * Validates and normalizes a Curated Contract Template identifier (`curated:<slug>`, length 9..128).
 */
export function validateCuratedTemplateId(id: string): string {
  if (typeof id !== "string" || !isValidCuratedTemplateId(id)) {
    throw new RangeError(
      "id must be a valid curated template ID matching /^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/ (length 9..128)."
    );
  }
  return id.trim();
}

function sanitizeHeaderFilename(raw: string): string | null {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (cleaned.length === 0) {
    return null;
  }
  const segments = cleaned.split(/[/\\]+/).filter((seg) => seg.length > 0);
  const basename = segments[segments.length - 1]?.trim() ?? "";
  if (basename.length === 0 || basename === "." || basename === "..") {
    return null;
  }
  return basename;
}

/**
 * Parses a safe filename from an HTTP `Content-Disposition` header (RFC 6266 / RFC 5987).
 * Prefers `filename*=` over `filename=` and strips directory traversal and control characters.
 */
export function parseContentDispositionFilename(
  header: string | null | undefined
): string | null {
  if (typeof header !== "string" || header.trim().length === 0) {
    return null;
  }

  const extMatch = /(?:^|;)\s*filename\*\s*=\s*(?:"([^"]*)"|([^;\r\n]+))/i.exec(
    header
  );
  if (extMatch) {
    const rawExt = (extMatch[1] ?? extMatch[2] ?? "").trim();
    const firstQuote = rawExt.indexOf("'");
    const secondQuote =
      firstQuote !== -1 ? rawExt.indexOf("'", firstQuote + 1) : -1;
    if (secondQuote !== -1) {
      const encoded = rawExt.slice(secondQuote + 1).trim();
      try {
        const decoded = decodeURIComponent(encoded);
        const safe = sanitizeHeaderFilename(decoded);
        if (safe !== null) {
          return safe;
        }
      } catch {
        // Malformed percent-encoding; fall through to plain filename= parameter.
      }
    }
  }

  const plainMatch =
    /(?:^|;)\s*filename\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^;\r\n]+))/i.exec(
      header
    );
  if (plainMatch) {
    const rawPlain =
      plainMatch[1] !== undefined
        ? plainMatch[1].replace(/\\(.)/g, "$1")
        : (plainMatch[2] ?? "");
    return sanitizeHeaderFilename(rawPlain);
  }

  return null;
}

/**
 * Validates and constructs a normalized `ListTemplatesParams` payload for REST/MCP.
 */
export function buildListTemplatesPayload(
  params?: ListTemplatesParams
): ListTemplatesParams {
  if (params === undefined) {
    return {};
  }
  if (params === null || typeof params !== "object" || Array.isArray(params)) {
    throw new RangeError("listTemplates requires a params object.");
  }

  let q: string | undefined;
  if (params.q !== undefined) {
    if (typeof params.q !== "string") {
      throw new RangeError("q must be a non-empty string of length 1..200.");
    }
    const trimmedQ = params.q.trim();
    if (trimmedQ.length < 1 || trimmedQ.length > 200) {
      throw new RangeError(
        "q must be between 1 and 200 non-whitespace characters."
      );
    }
    q = trimmedQ;
  }

  let domain: string | undefined;
  if (params.domain !== undefined) {
    if (typeof params.domain !== "string") {
      throw new RangeError(
        "domain must be a non-empty string of length 1..160."
      );
    }
    const trimmedDomain = params.domain.trim();
    if (trimmedDomain.length < 1 || trimmedDomain.length > 160) {
      throw new RangeError(
        "domain must be between 1 and 160 non-whitespace characters."
      );
    }
    domain = trimmedDomain;
  }

  let sourceType: TemplateSourceFilter | undefined;
  if (params.source_type !== undefined) {
    if (
      typeof params.source_type !== "string" ||
      !TEMPLATE_SOURCE_FILTER_SET.has(params.source_type)
    ) {
      throw new RangeError(
        `Invalid source_type: ${String(params.source_type)}. Expected one of ${TEMPLATE_SOURCE_FILTERS.join(", ")}.`
      );
    }
    sourceType = params.source_type;
  }

  let status: TemplateStatusFilter | undefined;
  if (params.status !== undefined) {
    if (
      typeof params.status !== "string" ||
      !TEMPLATE_STATUS_FILTER_SET.has(params.status)
    ) {
      throw new RangeError(
        `Invalid status: ${String(params.status)}. Expected one of ${TEMPLATE_STATUS_FILTERS.join(", ")}.`
      );
    }
    status = params.status;
  }

  let asOfDate: string | undefined;
  if (params.as_of_date !== undefined) {
    asOfDate = validateIsoDate(params.as_of_date, "as_of_date");
  }

  let page: number | undefined;
  if (params.page !== undefined) {
    if (
      typeof params.page !== "number" ||
      !Number.isInteger(params.page) ||
      params.page < 1 ||
      params.page > 1000
    ) {
      throw new RangeError("page must be an integer between 1 and 1000.");
    }
    page = params.page;
  }

  let limit: number | undefined;
  if (params.limit !== undefined) {
    if (
      typeof params.limit !== "number" ||
      !Number.isInteger(params.limit) ||
      params.limit < 1 ||
      params.limit > 100
    ) {
      throw new RangeError("limit must be an integer between 1 and 100.");
    }
    limit = params.limit;
  }

  return {
    ...(q !== undefined ? { q } : {}),
    ...(domain !== undefined ? { domain } : {}),
    ...(sourceType !== undefined ? { source_type: sourceType } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(asOfDate !== undefined ? { as_of_date: asOfDate } : {}),
    ...(page !== undefined ? { page } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

/**
 * Validates and constructs a normalized `GetTemplateInput` payload for MCP.
 */
export function buildGetTemplatePayload(
  input: GetTemplateInput
): GetTemplateInput {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new RangeError("getTemplate requires an input object with id.");
  }
  const id = validateTemplateId(input.id);
  const asOfDate =
    input.as_of_date !== undefined
      ? validateIsoDate(input.as_of_date, "as_of_date")
      : undefined;
  return {
    id,
    ...(asOfDate !== undefined ? { as_of_date: asOfDate } : {}),
  };
}

function validateHsCode(raw: string, fieldName = "code"): string {
  const normalized = normalizeHsCodeInput(raw);
  if (normalized === null) {
    throw new RangeError(
      `${fieldName} must be a valid HS code (2, 4, 6, or 8 ASCII digits; optional '.' or space separators).`
    );
  }
  return normalized;
}

function validateHsChapter(raw: string): string {
  if (typeof raw !== "string" || !isValidHsChapter(raw)) {
    throw new RangeError("chapter must be a 2-digit ASCII HS chapter (00..99).");
  }
  return raw.trim();
}

function validateHsCodeLevel(level: HsCodeLevel): HsCodeLevel {
  if (typeof level !== "number" || !HS_CODE_LEVEL_SET.has(level)) {
    throw new RangeError(
      `Invalid level: ${String(level)}. Expected one of ${HS_CODE_LEVELS.join(", ")}.`
    );
  }
  return level;
}

function validateHsTariffRegime(regime: HsTariffRegime): HsTariffRegime {
  if (typeof regime !== "string" || !HS_TARIFF_REGIME_SET.has(regime)) {
    throw new RangeError(
      `Invalid regime: ${String(regime)}. Expected one of ${HS_TARIFF_REGIMES.join(", ")}.`
    );
  }
  return regime;
}

function validateHsTariffCurrency(currency: HsTariffCurrency): HsTariffCurrency {
  if (typeof currency !== "string" || !HS_TARIFF_CURRENCY_SET.has(currency)) {
    throw new RangeError(
      `Invalid currency: ${String(currency)}. Expected one of ${HS_TARIFF_CURRENCIES.join(", ")}.`
    );
  }
  return currency;
}

/**
 * Validates and constructs a normalized `HsCodeSearchQuery` payload for REST `GET /hs-codes`.
 */
export function buildHsCodeSearchPayload(
  query?: HsCodeSearchQuery
): HsCodeSearchQuery {
  if (query === undefined) {
    return {};
  }
  if (query === null || typeof query !== "object" || Array.isArray(query)) {
    throw new RangeError("searchHsCodes requires a query object.");
  }

  let q: string | undefined;
  if (query.q !== undefined) {
    if (typeof query.q !== "string") {
      throw new RangeError("q must be a non-empty string of length 1..200.");
    }
    const trimmedQ = query.q.trim();
    if (trimmedQ.length < 1 || trimmedQ.length > 200) {
      throw new RangeError(
        "q must be between 1 and 200 non-whitespace characters."
      );
    }
    q = trimmedQ;
  }

  const chapter =
    query.chapter !== undefined ? validateHsChapter(query.chapter) : undefined;
  const level =
    query.level !== undefined ? validateHsCodeLevel(query.level) : undefined;
  const regime =
    query.regime !== undefined
      ? validateHsTariffRegime(query.regime)
      : undefined;
  const asOf =
    query.as_of !== undefined
      ? validateIsoDate(query.as_of, "as_of")
      : undefined;

  let page: number | undefined;
  if (query.page !== undefined) {
    if (
      typeof query.page !== "number" ||
      !Number.isInteger(query.page) ||
      query.page < 1 ||
      query.page > 200
    ) {
      throw new RangeError("page must be an integer between 1 and 200.");
    }
    page = query.page;
  }

  let limit: number | undefined;
  if (query.limit !== undefined) {
    if (
      typeof query.limit !== "number" ||
      !Number.isInteger(query.limit) ||
      query.limit < 1 ||
      query.limit > 50
    ) {
      throw new RangeError("limit must be an integer between 1 and 50.");
    }
    limit = query.limit;
  }

  return {
    ...(q !== undefined ? { q } : {}),
    ...(chapter !== undefined ? { chapter } : {}),
    ...(level !== undefined ? { level } : {}),
    ...(regime !== undefined ? { regime } : {}),
    ...(asOf !== undefined ? { as_of: asOf } : {}),
    ...(page !== undefined ? { page } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

/**
 * Validates and constructs a normalized `HsTariffCalculateRequest` payload for REST `POST /hs-codes/calculate`.
 */
export function buildHsTariffCalculatePayload(
  request: HsTariffCalculateRequest
): HsTariffCalculateRequest {
  if (request === null || typeof request !== "object" || Array.isArray(request)) {
    throw new RangeError("calculateHsTariff requires a request object.");
  }

  const hsCode = validateHsCode(request.hs_code, "hs_code");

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

  const currency =
    request.currency !== undefined
      ? validateHsTariffCurrency(request.currency)
      : undefined;

  let exchangeRateVnd: number | undefined;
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
    exchangeRateVnd = request.exchange_rate_vnd;
  }
  if (currency === "USD" && exchangeRateVnd === undefined) {
    throw new RangeError(
      "exchange_rate_vnd is required when currency is 'USD'."
    );
  }

  const regime =
    request.regime !== undefined
      ? validateHsTariffRegime(request.regime)
      : undefined;

  let vatRatePct: number | undefined;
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
    vatRatePct = request.vat_rate_pct;
  }

  let sctRatePct: number | undefined;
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
    sctRatePct = request.sct_rate_pct;
  }

  const asOf =
    request.as_of !== undefined
      ? validateIsoDate(request.as_of, "as_of")
      : undefined;

  return {
    hs_code: hsCode,
    cif_value: request.cif_value,
    ...(currency !== undefined ? { currency } : {}),
    ...(exchangeRateVnd !== undefined
      ? { exchange_rate_vnd: exchangeRateVnd }
      : {}),
    ...(regime !== undefined ? { regime } : {}),
    ...(vatRatePct !== undefined ? { vat_rate_pct: vatRatePct } : {}),
    ...(sctRatePct !== undefined ? { sct_rate_pct: sctRatePct } : {}),
    ...(asOf !== undefined ? { as_of: asOf } : {}),
  };
}

/**
 * Validates and constructs a normalized `SearchHsCodesMcpInput` payload for MCP `search_hs_codes`.
 */
export function buildSearchHsCodesMcpPayload(
  payload: SearchHsCodesMcpInput
): SearchHsCodesMcpInput {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    throw new RangeError("searchHsCodes requires an input object with query.");
  }
  if (typeof payload.query !== "string") {
    throw new RangeError("query must be a non-empty string of length 1..200.");
  }
  const trimmedQuery = payload.query.trim();
  if (trimmedQuery.length < 1 || trimmedQuery.length > 200) {
    throw new RangeError(
      "query must be between 1 and 200 non-whitespace characters."
    );
  }

  const chapter =
    payload.chapter !== undefined
      ? validateHsChapter(payload.chapter)
      : undefined;
  const level =
    payload.level !== undefined
      ? validateHsCodeLevel(payload.level)
      : undefined;
  const regime =
    payload.regime !== undefined
      ? validateHsTariffRegime(payload.regime)
      : undefined;
  const asOf =
    payload.as_of !== undefined
      ? validateIsoDate(payload.as_of, "as_of")
      : undefined;

  let limit: number | undefined;
  if (payload.limit !== undefined) {
    if (
      typeof payload.limit !== "number" ||
      !Number.isInteger(payload.limit) ||
      payload.limit < 1 ||
      payload.limit > 50
    ) {
      throw new RangeError("limit must be an integer between 1 and 50.");
    }
    limit = payload.limit;
  }

  return {
    query: trimmedQuery,
    ...(chapter !== undefined ? { chapter } : {}),
    ...(level !== undefined ? { level } : {}),
    ...(regime !== undefined ? { regime } : {}),
    ...(asOf !== undefined ? { as_of: asOf } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

/**
 * Validates and constructs a normalized `GetHsTariffMcpInput` payload for MCP `get_hs_tariff`.
 */
export function buildGetHsTariffMcpPayload(
  payload: GetHsTariffMcpInput
): GetHsTariffMcpInput {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    throw new RangeError("getHsTariff requires an input object with hs_code.");
  }
  const hsCode = validateHsCode(payload.hs_code, "hs_code");
  const regime =
    payload.regime !== undefined
      ? validateHsTariffRegime(payload.regime)
      : undefined;
  const asOf =
    payload.as_of !== undefined
      ? validateIsoDate(payload.as_of, "as_of")
      : undefined;

  return {
    hs_code: hsCode,
    ...(regime !== undefined ? { regime } : {}),
    ...(asOf !== undefined ? { as_of: asOf } : {}),
  };
}

function validateProcedureCodeOrSlug(
  raw: string,
  fieldName = "codeOrSlug"
): string {
  if (typeof raw !== "string" || !isValidProcedureCodeOrSlug(raw)) {
    throw new RangeError(
      `${fieldName} must be a valid procedure code or slug (1..200 ASCII alphanumeric/dot/underscore/hyphen characters starting with an ASCII letter or digit, rejecting '..' and slashes).`
    );
  }
  return raw.trim();
}

function validateProcedureLevel(level: ProcedureLevel): ProcedureLevel {
  if (typeof level !== "string" || !PROCEDURE_LEVEL_SET.has(level)) {
    throw new RangeError(
      `Invalid level: ${String(level)}. Expected one of ${PROCEDURE_LEVELS.join(", ")}.`
    );
  }
  return level;
}

/**
 * Validates and constructs a normalized `SearchProceduresParams` payload for REST
 * `GET /v1/law/procedures` and MCP `search_procedures` (bounded `page_size <= 50`).
 */
export function buildSearchProceduresPayload(
  params?: SearchProceduresParams
): SearchProceduresParams {
  if (params === undefined) {
    return {};
  }
  if (params === null || typeof params !== "object" || Array.isArray(params)) {
    throw new RangeError("searchProcedures requires a params object.");
  }

  let q: string | undefined;
  if (params.q !== undefined) {
    if (typeof params.q !== "string") {
      throw new RangeError("q must be a non-empty string of length 1..200.");
    }
    const trimmedQ = params.q.trim();
    if (trimmedQ.length < 1 || trimmedQ.length > 200) {
      throw new RangeError(
        "q must be between 1 and 200 non-whitespace characters."
      );
    }
    q = trimmedQ;
  }

  const level =
    params.level !== undefined
      ? validateProcedureLevel(params.level)
      : undefined;

  let agencyCode: string | undefined;
  if (params.agency_code !== undefined) {
    if (typeof params.agency_code !== "string") {
      throw new RangeError(
        "agency_code must be a non-empty string of length 1..64."
      );
    }
    const trimmedAgency = params.agency_code.trim();
    if (trimmedAgency.length < 1 || trimmedAgency.length > 64) {
      throw new RangeError(
        "agency_code must be between 1 and 64 non-whitespace characters."
      );
    }
    agencyCode = trimmedAgency;
  }

  let category: string | undefined;
  if (params.category !== undefined) {
    if (typeof params.category !== "string") {
      throw new RangeError(
        "category must be a non-empty string of length 1..200."
      );
    }
    const trimmedCategory = params.category.trim();
    if (trimmedCategory.length < 1 || trimmedCategory.length > 200) {
      throw new RangeError(
        "category must be between 1 and 200 non-whitespace characters."
      );
    }
    category = trimmedCategory;
  }

  let fullProcess: boolean | undefined;
  if (params.full_process !== undefined) {
    if (typeof params.full_process !== "boolean") {
      throw new RangeError("full_process must be a boolean.");
    }
    fullProcess = params.full_process;
  }

  let page: number | undefined;
  if (params.page !== undefined) {
    if (
      typeof params.page !== "number" ||
      !Number.isInteger(params.page) ||
      params.page < 1 ||
      params.page > 1000
    ) {
      throw new RangeError("page must be an integer between 1 and 1000.");
    }
    page = params.page;
  }

  let pageSize: number | undefined;
  if (params.page_size !== undefined) {
    if (
      typeof params.page_size !== "number" ||
      !Number.isInteger(params.page_size) ||
      params.page_size < 1 ||
      params.page_size > 50
    ) {
      throw new RangeError("page_size must be an integer between 1 and 50.");
    }
    pageSize = params.page_size;
  }

  return {
    ...(q !== undefined ? { q } : {}),
    ...(level !== undefined ? { level } : {}),
    ...(agencyCode !== undefined ? { agency_code: agencyCode } : {}),
    ...(category !== undefined ? { category } : {}),
    ...(fullProcess !== undefined ? { full_process: fullProcess } : {}),
    ...(page !== undefined ? { page } : {}),
    ...(pageSize !== undefined ? { page_size: pageSize } : {}),
  };
}

/**
 * Validates and constructs a normalized `GetProcedureParams` payload for MCP `get_procedure`.
 */
export function buildGetProcedureMcpPayload(
  payload: GetProcedureParams
): GetProcedureParams {
  if (
    payload === null ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  ) {
    throw new RangeError(
      "getProcedure requires an input object with code_or_slug."
    );
  }
  const codeOrSlug = validateProcedureCodeOrSlug(
    payload.code_or_slug,
    "code_or_slug"
  );
  const asOfDate =
    payload.as_of_date !== undefined
      ? validateIsoDate(payload.as_of_date, "as_of_date")
      : undefined;

  return {
    code_or_slug: codeOrSlug,
    ...(asOfDate !== undefined ? { as_of_date: asOfDate } : {}),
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
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).trim().replace(/\/+$/, "");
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
    return this.request<EvidencePack>("POST", "/search", {
      body: payload,
      retryable: true,
    });
  }

  async getArticle(params: GetArticleParams): Promise<GetArticleResponse> {
    return this.request<GetArticleResponse>("GET", "/article", {
      query: {
        node_uri: params.node_uri,
        as_of_date: params.as_of_date,
      },
      retryable: true,
    });
  }

  async getLawAsOf(params: GetLawAsOfParams): Promise<LawAsOfResponse> {
    return this.request<LawAsOfResponse>("GET", "/as-of", {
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
      "/effectiveness",
      { body: params, retryable: true }
    );
  }

  async compareVersions(
    params: CompareVersionsParams
  ): Promise<CompareVersionsResponse> {
    return this.request<CompareVersionsResponse>("POST", "/compare", {
      body: params,
      retryable: true,
    });
  }

  async getRelatedLaws(
    params: GetRelatedLawsParams
  ): Promise<GetRelatedLawsResponse> {
    return this.request<GetRelatedLawsResponse>("POST", "/related", {
      body: params,
      retryable: true,
    });
  }

  async getRecentChanges(
    params: GetRecentChangesParams
  ): Promise<GetRecentChangesResponse> {
    return this.request<GetRecentChangesResponse>(
      "POST",
      "/recent-changes",
      { body: params, retryable: true }
    );
  }

  async browseCatalog(
    params?: BrowseCatalogInput
  ): Promise<BrowseCatalogOutput> {
    const query: Record<string, string> = {};
    if (params) {
      let normalizedQ: string | undefined;
      if (params.q !== undefined) {
        if (typeof params.q !== "string") {
          throw new RangeError(
            `q must be a string of at most ${CATALOG_QUERY_MAX_LENGTH} characters.`
          );
        }
        const trimmedQ = params.q.trim();
        if (trimmedQ.length > CATALOG_QUERY_MAX_LENGTH) {
          throw new RangeError(
            `q must be at most ${CATALOG_QUERY_MAX_LENGTH} characters after trimming.`
          );
        }
        if (trimmedQ.length > 0) {
          normalizedQ = trimmedQ;
        }
      }
      const { scope, province } = validateJurisdictionFilter(
        params.scope,
        params.province
      );
      const entries: ReadonlyArray<
        readonly [keyof BrowseCatalogInput, string | number | undefined]
      > = [
        ["q", normalizedQ],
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
    return this.request<BrowseCatalogOutput>("GET", "/catalog", {
      query,
      retryable: true,
    });
  }

  async getWikiTopic(params: GetWikiTopicParams): Promise<GetWikiTopicResponse> {
    return this.request<GetWikiTopicResponse>("POST", "/wiki/topics", {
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
      `/wiki/topics/${encodeURIComponent(slug)}`,
      { query: { include_stale: options?.include_stale }, retryable: true }
    );
  }

  async verifyCitation(
    params: VerifyCitationParams
  ): Promise<VerifyCitationResponse> {
    return this.request<VerifyCitationResponse>("POST", "/citations/verify", {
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
      "/compliance/obligations",
      { body: params, retryable: true }
    );
  }

  async assessRegulatoryImpact(
    req: AssessRegulatoryImpactRequest
  ): Promise<AssessRegulatoryImpactResponse> {
    const payload = buildAssessRegulatoryImpactPayload(req);
    return this.request<AssessRegulatoryImpactResponse>(
      "POST",
      "/compliance/impact",
      { body: payload, retryable: false }
    );
  }

  async subscribeChanges(
    params: SubscribeChangesParams
  ): Promise<SubscribeChangesResponse> {
    const payload = buildSubscribeChangesPayload(params);
    return this.request<SubscribeChangesResponse>(
      "POST",
      "/watch/subscriptions",
      { body: payload, retryable: false }
    );
  }

  async getEntitlements(): Promise<LawEntitlementsResponse> {
    return this.request<LawEntitlementsResponse>("GET", "/entitlements", {
      retryable: true,
    });
  }

  async checkBusinessRisk(
    req: CheckBusinessRiskRequest
  ): Promise<CheckBusinessRiskResponse> {
    const payload = buildCheckBusinessRiskPayload(req);
    return this.request<CheckBusinessRiskResponse>("POST", "/risk/lookup", {
      body: payload,
      retryable: true,
    });
  }

  async checkInvoiceVendorRisk(
    req: CheckInvoiceVendorRiskRequest
  ): Promise<CheckInvoiceVendorRiskResponse> {
    const payload = buildCheckInvoiceVendorRiskPayload(req);
    return this.request<CheckInvoiceVendorRiskResponse>(
      "POST",
      "/risk/invoice-check",
      {
        body: payload,
        retryable: true,
      }
    );
  }

  async listMstWatchlist(
    query?: ListMstWatchlistQuery
  ): Promise<ListMstWatchlistResponse> {
    const params: Record<string, number | undefined> = {};
    if (query?.limit !== undefined) {
      if (
        !Number.isInteger(query.limit) ||
        query.limit < 1 ||
        query.limit > 500
      ) {
        throw new RangeError("limit must be an integer between 1 and 500.");
      }
      params["limit"] = query.limit;
    }
    if (query?.offset !== undefined) {
      if (
        !Number.isInteger(query.offset) ||
        query.offset < 0 ||
        query.offset > 10_000
      ) {
        throw new RangeError("offset must be an integer between 0 and 10000.");
      }
      params["offset"] = query.offset;
    }
    return this.request<ListMstWatchlistResponse>("GET", "/risk/watchlist", {
      query: params,
      retryable: true,
    });
  }

  async addMstWatchlist(
    req: AddMstWatchlistRequest
  ): Promise<AddMstWatchlistResponse> {
    const subscriptionId =
      req.subscription_id !== undefined
        ? validateUuid(req.subscription_id, "subscription_id")
        : undefined;

    if (
      !Array.isArray(req.items) ||
      req.items.length < 1 ||
      req.items.length > 500
    ) {
      throw new RangeError("items must contain between 1 and 500 entries.");
    }

    const items: AddMstWatchlistItemInput[] = req.items.map((item) => {
      const taxCode = normalizeTaxCode(item.tax_code);
      if (item.label === undefined) {
        return { tax_code: taxCode };
      }
      if (item.label === null) {
        return { tax_code: taxCode, label: null };
      }
      if (typeof item.label !== "string") {
        throw new RangeError("watchlist item label must be a string or null.");
      }
      const trimmedLabel = item.label.trim();
      if (trimmedLabel.length < 1 || trimmedLabel.length > 120) {
        throw new RangeError(
          "watchlist item label must be between 1 and 120 non-whitespace characters."
        );
      }
      return { tax_code: taxCode, label: trimmedLabel };
    });

    const payload: AddMstWatchlistRequest = {
      ...(subscriptionId !== undefined
        ? { subscription_id: subscriptionId }
        : {}),
      items,
    };

    return this.request<AddMstWatchlistResponse>("POST", "/risk/watchlist", {
      body: payload,
      retryable: false,
    });
  }

  async deleteMstWatchlistItem(
    itemId: string
  ): Promise<DeleteMstWatchlistItemResponse> {
    const validatedId = validateUuid(itemId, "itemId");
    return this.request<DeleteMstWatchlistItemResponse>(
      "DELETE",
      `/risk/watchlist/${encodeURIComponent(validatedId)}`,
      { retryable: true }
    );
  }

  async createBusinessRiskCorrection(
    req: CreateBusinessRiskCorrectionRequest
  ): Promise<CreateBusinessRiskCorrectionResponse> {
    const taxCode = normalizeTaxCode(req.tax_code);
    const targetRecordId =
      typeof req.target_record_id === "string"
        ? validateUuid(req.target_record_id, "target_record_id")
        : req.target_record_id;

    let reinstatementNoticeNumber: string | null | undefined =
      req.reinstatement_notice_number;
    if (typeof req.reinstatement_notice_number === "string") {
      const trimmed = req.reinstatement_notice_number.trim();
      if (trimmed.length < 1 || trimmed.length > 128) {
        throw new RangeError(
          "reinstatement_notice_number must be between 1 and 128 non-whitespace characters."
        );
      }
      reinstatementNoticeNumber = trimmed;
    }

    if (typeof req.evidence_note !== "string") {
      throw new RangeError("evidence_note must be a non-empty string.");
    }
    const evidenceNote = req.evidence_note.trim();
    if (evidenceNote.length < 1 || evidenceNote.length > 4000) {
      throw new RangeError(
        "evidence_note must be between 1 and 4000 non-whitespace characters."
      );
    }

    const payload: CreateBusinessRiskCorrectionRequest = {
      tax_code: taxCode,
      ...(targetRecordId !== undefined
        ? { target_record_id: targetRecordId }
        : {}),
      ...(reinstatementNoticeNumber !== undefined
        ? { reinstatement_notice_number: reinstatementNoticeNumber }
        : {}),
      evidence_note: evidenceNote,
    };

    return this.request<CreateBusinessRiskCorrectionResponse>(
      "POST",
      "/risk/corrections",
      {
        body: payload,
        retryable: false,
      }
    );
  }

  async listWatchSubscriptions(): Promise<ListWatchSubscriptionsResponse> {
    return this.request<ListWatchSubscriptionsResponse>(
      "GET",
      "/watch/subscriptions",
      { retryable: true }
    );
  }

  async deleteWatchSubscription(
    subscriptionId: string
  ): Promise<DeleteWatchSubscriptionResponse> {
    return this.request<DeleteWatchSubscriptionResponse>(
      "DELETE",
      `/watch/subscriptions/${encodeURIComponent(subscriptionId)}`,
      { retryable: true }
    );
  }

  async submitFeedback(
    params: FeedbackSubmissionParams
  ): Promise<FeedbackSubmissionReceipt> {
    return this.request<FeedbackSubmissionReceipt>("POST", "/feedback", {
      body: params,
      retryable: false,
    });
  }

  async listAnnotations(): Promise<TenantAnnotation[]> {
    return this.request<TenantAnnotation[]>("GET", "/annotations", {
      retryable: true,
    });
  }

  async createAnnotation(
    params: CreateAnnotationParams
  ): Promise<TenantAnnotation> {
    return this.request<TenantAnnotation>("POST", "/annotations", {
      body: params,
      retryable: false,
    });
  }

  async deleteAnnotation(
    annotationId: string
  ): Promise<DeleteAnnotationResponse> {
    return this.request<DeleteAnnotationResponse>(
      "DELETE",
      `/annotations/${encodeURIComponent(annotationId)}`,
      { retryable: true }
    );
  }

  async getOpenApiSpec(): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>("GET", "/openapi.json", {
      retryable: true,
    });
  }

  async searchCaseLawPrecedents(
    input?: CaseLawSearchInput
  ): Promise<CaseLawSearchOutput> {
    const payload = buildCaseLawSearchPayload(input);
    return this.request<CaseLawSearchOutput>("GET", "/case-law", {
      query: { ...payload },
      retryable: true,
    });
  }

  async getCaseLawPrecedent(slug: string): Promise<CaseLawPrecedentDetail> {
    const normalizedSlug = validateCaseLawSlug(slug);
    return this.request<CaseLawPrecedentDetail>(
      "GET",
      `/case-law/${encodeURIComponent(normalizedSlug)}`,
      { retryable: true }
    );
  }

  async listTemplates(
    params?: ListTemplatesParams
  ): Promise<TemplatesListResponse> {
    const payload = buildListTemplatesPayload(params);
    return this.request<TemplatesListResponse>("GET", "/templates", {
      query: { ...payload },
      retryable: true,
    });
  }

  async getTemplate(
    id: string,
    options?: GetTemplateOptions
  ): Promise<TemplateDetail> {
    const normalizedId = validateTemplateId(id);
    if (
      options !== undefined &&
      (options === null || typeof options !== "object" || Array.isArray(options))
    ) {
      throw new RangeError("getTemplate options must be an object.");
    }
    const asOfDate =
      options?.as_of_date !== undefined
        ? validateIsoDate(options.as_of_date, "as_of_date")
        : undefined;
    return this.request<TemplateDetail>(
      "GET",
      `/templates/${encodeURIComponent(normalizedId)}`,
      {
        query: asOfDate !== undefined ? { as_of_date: asOfDate } : undefined,
        retryable: true,
      }
    );
  }

  async getTemplateById(
    id: string,
    options?: GetTemplateOptions
  ): Promise<TemplateDetail> {
    return this.getTemplate(id, options);
  }

  async downloadTemplateDocx(id: string): Promise<DownloadTemplateDocxResult> {
    const normalizedId = validateCuratedTemplateId(id);
    const path = `/templates/${encodeURIComponent(normalizedId)}/docx`;
    const url = new URL(`${this.baseUrl}${path}`);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/octet-stream, application/json",
    };

    for (let attempt = 0; ; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      let response: Response;
      let errorText: string | undefined;
      let binaryBuffer: ArrayBuffer | undefined;
      try {
        response = await this.fetchImpl(url.toString(), {
          method: "GET",
          headers,
          signal: controller.signal,
        });
        if (response.ok) {
          binaryBuffer = await response.arrayBuffer();
        } else {
          errorText = await response.text();
        }
      } finally {
        clearTimeout(timer);
      }

      if (!response.ok) {
        let parsed: unknown = undefined;
        if (errorText && errorText.length > 0) {
          try {
            parsed = JSON.parse(errorText);
          } catch {
            parsed = errorText;
          }
        }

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

      const contentType =
        response.headers.get("content-type")?.trim() ||
        "application/octet-stream";
      const contentDisposition =
        response.headers.get("content-disposition")?.trim() || null;
      const filename = parseContentDispositionFilename(contentDisposition);
      const requestId = response.headers.get("x-request-id")?.trim() || null;

      return {
        bytes: new Uint8Array(binaryBuffer ?? new ArrayBuffer(0)),
        contentType,
        contentDisposition,
        filename,
        requestId,
      };
    }
  }

  async searchHsCodes(
    query?: HsCodeSearchQuery
  ): Promise<HsCodeSearchResponse> {
    const payload = buildHsCodeSearchPayload(query);
    return this.request<HsCodeSearchResponse>("GET", "/hs-codes", {
      query: { ...payload },
      retryable: true,
    });
  }

  async getHsCodeDetail(
    code: string,
    options?: { regime?: HsTariffRegime; as_of?: string }
  ): Promise<HsCodeDetail> {
    const normalizedCode = validateHsCode(code, "code");
    if (
      options !== undefined &&
      (options === null || typeof options !== "object" || Array.isArray(options))
    ) {
      throw new RangeError("getHsCodeDetail options must be an object.");
    }
    const regime =
      options?.regime !== undefined
        ? validateHsTariffRegime(options.regime)
        : undefined;
    const asOf =
      options?.as_of !== undefined
        ? validateIsoDate(options.as_of, "as_of")
        : undefined;
    const query: Record<string, string> = {
      ...(regime !== undefined ? { regime } : {}),
      ...(asOf !== undefined ? { as_of: asOf } : {}),
    };
    return this.request<HsCodeDetail>(
      "GET",
      `/hs-codes/${encodeURIComponent(normalizedCode)}`,
      {
        query: Object.keys(query).length > 0 ? query : undefined,
        retryable: true,
      }
    );
  }

  async calculateHsTariff(
    request: HsTariffCalculateRequest
  ): Promise<HsTariffCalculateResponse> {
    const payload = buildHsTariffCalculatePayload(request);
    return this.request<HsTariffCalculateResponse>(
      "POST",
      "/hs-codes/calculate",
      {
        body: payload,
        retryable: true,
      }
    );
  }

  async searchProcedures(
    params?: SearchProceduresParams
  ): Promise<SearchProceduresResponse> {
    const payload = buildSearchProceduresPayload(params);
    return this.request<SearchProceduresResponse>("GET", "/procedures", {
      query: { ...payload },
      retryable: true,
    });
  }

  async getProcedure(
    codeOrSlug: string,
    options?: GetProcedureOptions
  ): Promise<ProcedureDetail> {
    const normalized = validateProcedureCodeOrSlug(codeOrSlug, "codeOrSlug");
    if (
      options !== undefined &&
      (options === null ||
        typeof options !== "object" ||
        Array.isArray(options))
    ) {
      throw new RangeError("getProcedure options must be an object.");
    }
    const asOfDate =
      options?.as_of_date !== undefined
        ? validateIsoDate(options.as_of_date, "as_of_date")
        : undefined;
    return this.request<ProcedureDetail>(
      "GET",
      `/procedures/${encodeURIComponent(normalized)}`,
      {
        query: asOfDate !== undefined ? { as_of_date: asOfDate } : undefined,
        retryable: true,
      }
    );
  }
}
