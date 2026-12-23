import type {
  BrowseCatalogInput,
  CheckBusinessRiskRequest,
  CheckInvoiceVendorRiskRequest,
  HsCodeLevel,
  HsCodeSearchQuery,
  HsTariffCalculateRequest,
  HsTariffCurrency,
  HsTariffRegime,
  InvoiceType,
  JurisdictionScope,
  ListTemplatesParams,
  ProcedureDetail,
  ProcedureLevel,
  ProcedureSummary,
  SearchProceduresParams,
  TemplateSourceFilter,
  TemplateStatusFilter,
  WebhookEvent,
} from "@dos.ai/law";
import {
  CATALOG_QUERY_MAX_LEN,
  DEFAULT_LAW_BASE_URL,
  HS_TARIFF_DISCLAIMER,
  InvalidBaseUrlError,
  TTHC_PROCEDURE_DISCLAIMER,
  checkIsConsolidatedDoc,
  checkIsSafeHsSourceUrl,
  checkIsValidCanonicalUri,
  checkIsValidCuratedTemplateId,
  checkIsValidDvcqgSourceUrl,
  checkIsValidHsChapter,
  checkIsValidProcedureCodeOrSlug,
  checkIsValidTaxCode,
  checkIsValidTemplateId,
  createDosLawClient,
  loadDosLawSdk,
  normalizeHsCode,
  redactSecrets,
  validateLawBaseUrl,
  type LawApiClient,
} from "./sdk.ts";
import {
  UI_CONTENT_SECURITY_POLICY,
  renderClientScript,
  renderHomePage,
} from "./ui.ts";
import {
  handleLegalWatchWebhook,
  readRawBodyBytes,
  WebhookPayloadTooLargeError,
  type LegalWatchWebhookMetadata,
  type WebhookReplayCache,
} from "./webhook.ts";

export interface LawAppConfig {
  apiKey?: string;
  baseUrl?: string;
  webhookSecret?: string;
  timeoutMs?: number;
  maxRetries?: number;
  client?: LawApiClient;
  replayCache?: WebhookReplayCache;
  nowSeconds?: () => number;
  onWebhookEvent?: (
    event: WebhookEvent | Record<string, unknown>,
    meta: LegalWatchWebhookMetadata
  ) => void | Promise<void>;
}

const ISO_DATE_RE = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
const MAX_JSON_BODY_BYTES = 64 * 1024; // 64 KiB
const DEGRADED_CATALOG_WARNING =
  "Catalog search is currently operating in degraded mode; results may be partial and are not cached.";
const VBHN_EDITORIAL_BADGE =
  "VBHN — Văn bản hợp nhất (editorial consolidation; verify original amending acts)";

function jsonResponse(
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-content-type-options": "nosniff",
      ...extraHeaders,
    },
  });
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  extraHeaders?: Record<string, string>
): Response {
  return jsonResponse(
    status,
    { error: { code, message } },
    { "cache-control": "no-store", ...extraHeaders }
  );
}

function isValidIsoDate(value: string): boolean {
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

async function resolveClient(config: LawAppConfig): Promise<LawApiClient> {
  if (config.client) {
    return config.client;
  }
  const apiKey = config.apiKey?.trim() ?? "";
  if (apiKey.length === 0) {
    throw new Error("DOS_API_KEY is not configured on the server.");
  }
  const baseUrl = validateLawBaseUrl(config.baseUrl ?? DEFAULT_LAW_BASE_URL);
  return createDosLawClient({
    apiKey,
    baseUrl,
    timeoutMs: config.timeoutMs,
    maxRetries: config.maxRetries ?? 0,
  });
}

async function mapUpstreamError(
  err: unknown,
  config: LawAppConfig
): Promise<Response> {
  const extraSecrets = [config.apiKey, config.webhookSecret];
  const sdk = await loadDosLawSdk().catch(() => undefined);

  if (sdk && err instanceof sdk.DosLawApiError) {
    const status = err.status;
    if (status === 401) {
      return errorResponse(
        401,
        err.code ?? "UNAUTHORIZED",
        "Upstream DOS Legal API authentication failed. Verify server DOS_API_KEY."
      );
    }
    if (status === 402) {
      return errorResponse(
        402,
        err.code ?? "PAYMENT_REQUIRED",
        "DOS Legal API quota or billing plan requires attention."
      );
    }
    if (status === 429) {
      const headers: Record<string, string> = {};
      if (err.retryAfterSeconds !== undefined) {
        headers["retry-after"] = String(err.retryAfterSeconds);
      }
      return errorResponse(
        429,
        err.code ?? "RATE_LIMITED",
        "DOS Legal API rate limit exceeded. Please retry later.",
        headers
      );
    }
    if (status === 503 || status >= 500) {
      return errorResponse(
        503,
        err.code ?? "UPSTREAM_UNAVAILABLE",
        "DOS Legal API is temporarily unavailable."
      );
    }
    const safeMessage = redactSecrets(err.message, extraSecrets);
    return errorResponse(
      status >= 400 && status < 500 ? status : 502,
      err.code ?? "UPSTREAM_ERROR",
      safeMessage
    );
  }

  if (err instanceof InvalidBaseUrlError) {
    return errorResponse(
      503,
      "BASE_URL_INVALID",
      redactSecrets(err.message, extraSecrets)
    );
  }

  if (err instanceof RangeError) {
    return errorResponse(
      400,
      "INVALID_REQUEST",
      redactSecrets(err.message, extraSecrets)
    );
  }

  const rawMessage =
    err instanceof Error ? err.message : "Unexpected server error.";
  if (rawMessage.includes("DOS_API_KEY is not configured")) {
    return errorResponse(
      503,
      "API_KEY_NOT_CONFIGURED",
      "Server DOS_API_KEY is not configured."
    );
  }

  return errorResponse(
    503,
    "UPSTREAM_UNAVAILABLE",
    redactSecrets(rawMessage, extraSecrets)
  );
}

async function handleSearchRoute(
  url: URL,
  config: LawAppConfig
): Promise<Response> {
  const q = url.searchParams.get("q")?.trim() ?? "";
  if (q.length === 0) {
    return errorResponse(400, "MISSING_QUERY", "Query parameter 'q' is required.");
  }
  if (q.length > 500) {
    return errorResponse(
      400,
      "QUERY_TOO_LONG",
      "Query parameter 'q' must be at most 500 characters."
    );
  }

  const asOf = url.searchParams.get("as_of")?.trim();
  if (asOf && !isValidIsoDate(asOf)) {
    return errorResponse(
      400,
      "INVALID_DATE",
      "Query parameter 'as_of' must be a valid YYYY-MM-DD date."
    );
  }

  const limitParsed = parseOptionalInt(
    url.searchParams.get("limit"),
    1,
    50,
    "limit"
  );
  if (!limitParsed.ok) {
    return errorResponse(400, "INVALID_LIMIT", limitParsed.message);
  }

  const domain = url.searchParams.get("domain")?.trim();
  const scope = url.searchParams.get("scope")?.trim() as
    | JurisdictionScope
    | undefined;
  const province = url.searchParams.get("province")?.trim();

  try {
    const client = await resolveClient(config);
    const pack = await client.searchLaws({
      query: q,
      ...(domain ? { domains: [domain] } : {}),
      ...(asOf ? { as_of_date: asOf } : {}),
      ...(limitParsed.value !== undefined ? { limit: limitParsed.value } : {}),
      ...(scope ? { scope } : {}),
      ...(province ? { province } : {}),
    });

    const annotatedEvidence = await Promise.all(
      pack.evidence.map(async (item) => {
        const isVbhn = await checkIsConsolidatedDoc(
          item.node_uri,
          item.doc_number
        );
        return {
          ...item,
          is_consolidated_vbhn: isVbhn,
          editorial_badge: isVbhn ? VBHN_EDITORIAL_BADGE : null,
        };
      })
    );

    return jsonResponse(200, {
      ...pack,
      evidence: annotatedEvidence,
    });
  } catch (err) {
    return mapUpstreamError(err, config);
  }
}

async function handleCatalogRoute(
  url: URL,
  config: LawAppConfig
): Promise<Response> {
  const rawQ = url.searchParams.get("q");
  let normalizedQ: string | undefined;
  if (rawQ !== null) {
    const trimmedQ = rawQ.trim();
    if (trimmedQ.length > CATALOG_QUERY_MAX_LEN) {
      return errorResponse(
        400,
        "CATALOG_QUERY_TOO_LONG",
        `Query parameter 'q' must be at most ${CATALOG_QUERY_MAX_LEN} characters after trimming.`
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
    return errorResponse(400, "INVALID_LIMIT", limitParsed.message);
  }

  const offsetParsed = parseOptionalInt(
    url.searchParams.get("offset"),
    0,
    100_000,
    "offset"
  );
  if (!offsetParsed.ok) {
    return errorResponse(400, "INVALID_OFFSET", offsetParsed.message);
  }

  const pageParsed = parseOptionalInt(
    url.searchParams.get("page"),
    1,
    10_000,
    "page"
  );
  if (!pageParsed.ok) {
    return errorResponse(400, "INVALID_PAGE", pageParsed.message);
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
      `offset (${offsetParsed.value}) must be a multiple of limit (${effectiveLimit}).`
    );
  }
  const derivedPage =
    pageParsed.value ??
    (offsetParsed.value !== undefined
      ? Math.floor(offsetParsed.value / effectiveLimit) + 1
      : undefined);

  const domain = url.searchParams.get("domain")?.trim() || undefined;
  const scope = (url.searchParams.get("scope")?.trim() || undefined) as
    | JurisdictionScope
    | undefined;
  const province = url.searchParams.get("province")?.trim() || undefined;

  const input: BrowseCatalogInput = {
    ...(normalizedQ !== undefined ? { q: normalizedQ } : {}),
    ...(domain !== undefined ? { domain } : {}),
    ...(limitParsed.value !== undefined ? { limit: limitParsed.value } : {}),
    ...(derivedPage !== undefined ? { page: derivedPage } : {}),
    ...(scope !== undefined ? { scope } : {}),
    ...(province !== undefined ? { province } : {}),
  };

  try {
    const client = await resolveClient(config);
    const catalog = await client.browseCatalog(input);
    const items = await Promise.all(
      catalog.items.map(async (item) => {
        const isVbhn = await checkIsConsolidatedDoc(
          item.doc_uri,
          item.doc_number
        );
        return {
          ...item,
          is_consolidated_vbhn: isVbhn,
          editorial_badge: isVbhn ? VBHN_EDITORIAL_BADGE : null,
        };
      })
    );

    const isDegraded = catalog.degraded === true;
    const payload = {
      ...catalog,
      items,
      ...(isDegraded ? { warning: DEGRADED_CATALOG_WARNING } : {}),
    };

    return jsonResponse(
      200,
      payload,
      isDegraded ? { "cache-control": "no-store" } : undefined
    );
  } catch (err) {
    return mapUpstreamError(err, config);
  }
}

async function handleEffectivenessRoute(
  url: URL,
  config: LawAppConfig
): Promise<Response> {
  const uri = url.searchParams.get("uri")?.trim() ?? "";
  if (uri.length === 0) {
    return errorResponse(
      400,
      "MISSING_URI",
      "Query parameter 'uri' is required (e.g. vn/nd/2020/123-nd-cp)."
    );
  }

  const validUri = await checkIsValidCanonicalUri(uri);
  if (!validUri) {
    return errorResponse(
      400,
      "INVALID_URI",
      "Query parameter 'uri' must be a valid canonical Vietnamese ELI/AKN legal URI."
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
      "Query parameter 'as_of' must be a valid YYYY-MM-DD date."
    );
  }

  try {
    const client = await resolveClient(config);
    const result = await client.checkEffectiveness({
      doc_uri_or_node_uri: uri,
      as_of_date: asOf,
    });
    const isVbhn = await checkIsConsolidatedDoc(result.uri);
    return jsonResponse(200, {
      ...result,
      is_consolidated_vbhn: isVbhn,
      editorial_badge: isVbhn ? VBHN_EDITORIAL_BADGE : null,
    });
  } catch (err) {
    return mapUpstreamError(err, config);
  }
}

async function handleTemplatesListRoute(
  url: URL,
  config: LawAppConfig
): Promise<Response> {
  const q = url.searchParams.get("q")?.trim() || undefined;
  const domain =
    url.searchParams.get("domain")?.trim() ||
    url.searchParams.get("category")?.trim() ||
    undefined;
  const docxParam = url.searchParams.get("docx")?.trim().toLowerCase();
  const docxOnly = docxParam === "true" || docxParam === "1";

  const sourceType = (url.searchParams.get("source_type")?.trim() ||
    (docxOnly ? "curated_contract" : undefined)) as
    | TemplateSourceFilter
    | undefined;
  const status = (url.searchParams.get("status")?.trim() || undefined) as
    | TemplateStatusFilter
    | undefined;

  const pageParsed = parseOptionalInt(
    url.searchParams.get("page"),
    1,
    1000,
    "page"
  );
  if (!pageParsed.ok) {
    return errorResponse(400, "INVALID_PAGE", pageParsed.message);
  }
  const limitParsed = parseOptionalInt(
    url.searchParams.get("limit"),
    1,
    100,
    "limit"
  );
  if (!limitParsed.ok) {
    return errorResponse(400, "INVALID_LIMIT", limitParsed.message);
  }

  const params: ListTemplatesParams = {
    ...(q !== undefined ? { q } : {}),
    ...(domain !== undefined ? { domain } : {}),
    ...(sourceType !== undefined ? { source_type: sourceType } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(pageParsed.value !== undefined ? { page: pageParsed.value } : {}),
    ...(limitParsed.value !== undefined ? { limit: limitParsed.value } : {}),
  };

  try {
    const client = await resolveClient(config);
    const list = await client.listTemplates(params);
    const items = list.items
      .filter((item) =>
        docxOnly
          ? Boolean(item.docx_download_path) || item.file_type === "docx"
          : true
      )
      .map((item) => ({
        ...item,
        docx_export_url: item.docx_download_path
          ? `/api/law/templates/${encodeURIComponent(item.id)}/docx`
          : null,
      }));

    return jsonResponse(200, {
      ...list,
      items,
    });
  } catch (err) {
    return mapUpstreamError(err, config);
  }
}

async function handleTemplateDetailRoute(
  templateId: string,
  url: URL,
  config: LawAppConfig
): Promise<Response> {
  const validId = await checkIsValidTemplateId(templateId);
  if (!validId) {
    return errorResponse(
      400,
      "INVALID_TEMPLATE_ID",
      "Template ID must be a valid curated:*, proc:*, or app:* identifier."
    );
  }

  const asOf = url.searchParams.get("as_of")?.trim();
  if (asOf && !isValidIsoDate(asOf)) {
    return errorResponse(
      400,
      "INVALID_DATE",
      "Query parameter 'as_of' must be a valid YYYY-MM-DD date."
    );
  }

  try {
    const client = await resolveClient(config);
    const detail = await client.getTemplate(
      templateId,
      asOf ? { as_of_date: asOf } : undefined
    );
    return jsonResponse(200, {
      ...detail,
      docx_export_url: detail.docx_download_path
        ? `/api/law/templates/${encodeURIComponent(detail.id)}/docx`
        : null,
    });
  } catch (err) {
    return mapUpstreamError(err, config);
  }
}

async function handleTemplateDocxRoute(
  templateId: string,
  config: LawAppConfig
): Promise<Response> {
  const validCurated = await checkIsValidCuratedTemplateId(templateId);
  if (!validCurated) {
    return errorResponse(
      400,
      "INVALID_TEMPLATE_ID",
      "Only curated:* templates support .docx export."
    );
  }

  try {
    const client = await resolveClient(config);
    const result = await client.downloadTemplateDocx(templateId);
    const filename = result.filename ?? `${templateId.replace(":", "-")}.docx`;
    const body = new Uint8Array(result.bytes.byteLength);
    body.set(result.bytes);
    return new Response(body, {
      status: 200,
      headers: {
        "content-type": result.contentType,
        "content-disposition":
          result.contentDisposition ?? `attachment; filename="${filename}"`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (err) {
    return mapUpstreamError(err, config);
  }
}

async function handleRiskRoute(
  req: Request,
  config: LawAppConfig
): Promise<Response> {
  let rawBytes: Uint8Array;
  try {
    rawBytes = await readRawBodyBytes(req, MAX_JSON_BODY_BYTES);
  } catch (err) {
    if (err instanceof WebhookPayloadTooLargeError) {
      return errorResponse(
        413,
        "PAYLOAD_TOO_LARGE",
        "Risk request body exceeds 64 KiB limit."
      );
    }
    return errorResponse(400, "BODY_READ_FAILED", "Failed to read request body.");
  }

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8").decode(rawBytes));
  } catch {
    return errorResponse(400, "INVALID_JSON", "Request body must be valid JSON.");
  }

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return errorResponse(
      400,
      "INVALID_PAYLOAD",
      "Request body must be a JSON object."
    );
  }

  const record = body as Record<string, unknown>;
  const taxCode =
    typeof record["tax_code"] === "string" ? record["tax_code"].trim() : "";
  if (taxCode.length === 0 || !(await checkIsValidTaxCode(taxCode))) {
    return errorResponse(
      400,
      "INVALID_TAX_CODE",
      "Provide a valid Vietnamese tax_code (10-digit enterprise, 10-3 branch, or 12-digit household)."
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
      "Field 'invoice_date' must be a valid YYYY-MM-DD date."
    );
  }

  try {
    const client = await resolveClient(config);

    if (invoiceDate.length > 0) {
      const invoiceReq: CheckInvoiceVendorRiskRequest = {
        tax_code: taxCode,
        invoice_date: invoiceDate,
        ...(typeof record["invoice_amount_vnd"] === "number"
          ? { invoice_amount_vnd: record["invoice_amount_vnd"] }
          : {}),
        ...(typeof record["same_day_total_vnd"] === "number"
          ? { same_day_total_vnd: record["same_day_total_vnd"] }
          : {}),
        ...(typeof record["invoice_type"] === "string"
          ? { invoice_type: record["invoice_type"] as InvoiceType }
          : {}),
      };
      const result = await client.checkInvoiceVendorRisk(invoiceReq);
      return jsonResponse(
        200,
        { mode: "invoice_vendor_risk", ...result },
        { "cache-control": "no-store" }
      );
    }

    const businessReq: CheckBusinessRiskRequest = {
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
    };
    const result = await client.checkBusinessRisk(businessReq);
    return jsonResponse(
      200,
      { mode: "business_risk", ...result },
      { "cache-control": "no-store" }
    );
  } catch (err) {
    return mapUpstreamError(err, config);
  }
}

async function handleHsCodesSearchRoute(
  url: URL,
  config: LawAppConfig
): Promise<Response> {
  const sdk = await loadDosLawSdk();
  const validRegimes = new Set<string>(sdk.HS_TARIFF_REGIMES);
  const validLevels = new Set<number>(sdk.HS_CODE_LEVELS);

  const rawQ = url.searchParams.get("q");
  let q: string | undefined;
  if (rawQ !== null && rawQ.trim().length > 0) {
    const trimmed = rawQ.trim();
    if (trimmed.length > 200) {
      return errorResponse(
        400,
        "INVALID_QUERY",
        "Query parameter 'q' must be between 1 and 200 characters."
      );
    }
    q = trimmed;
  }

  const rawChapter = url.searchParams.get("chapter")?.trim();
  let chapter: string | undefined;
  if (rawChapter && rawChapter.length > 0) {
    if (!(await checkIsValidHsChapter(rawChapter))) {
      return errorResponse(
        400,
        "INVALID_HS_CHAPTER",
        "Query parameter 'chapter' must be a valid 2-digit HS chapter (00..99)."
      );
    }
    chapter = rawChapter;
  }

  const rawLevel = url.searchParams.get("level");
  let level: HsCodeLevel | undefined;
  if (rawLevel !== null && rawLevel.trim() !== "") {
    const parsedLevel = parseOptionalInt(rawLevel, 2, 8, "level");
    if (!parsedLevel.ok || parsedLevel.value === undefined || !validLevels.has(parsedLevel.value)) {
      return errorResponse(
        400,
        "INVALID_HS_LEVEL",
        "Query parameter 'level' must be one of 2, 4, 6, or 8."
      );
    }
    level = parsedLevel.value as HsCodeLevel;
  }

  const rawRegime = url.searchParams.get("regime")?.trim();
  let regime: HsTariffRegime | undefined;
  if (rawRegime && rawRegime.length > 0) {
    const normalizedRegime = rawRegime.toUpperCase();
    if (!validRegimes.has(normalizedRegime)) {
      return errorResponse(
        400,
        "INVALID_TARIFF_REGIME",
        `Query parameter 'regime' must be a supported HS tariff regime (e.g. MFN, EVFTA, CPTPP, ATIGA).`
      );
    }
    regime = normalizedRegime as HsTariffRegime;
  }

  const asOf = url.searchParams.get("as_of")?.trim();
  if (asOf && !isValidIsoDate(asOf)) {
    return errorResponse(
      400,
      "INVALID_DATE",
      "Query parameter 'as_of' must be a valid YYYY-MM-DD date."
    );
  }

  const pageParsed = parseOptionalInt(url.searchParams.get("page"), 1, 200, "page");
  if (!pageParsed.ok) {
    return errorResponse(400, "INVALID_PAGE", pageParsed.message);
  }
  const limitParsed = parseOptionalInt(url.searchParams.get("limit"), 1, 50, "limit");
  if (!limitParsed.ok) {
    return errorResponse(400, "INVALID_LIMIT", limitParsed.message);
  }

  const query: HsCodeSearchQuery = {
    ...(q !== undefined ? { q } : {}),
    ...(chapter !== undefined ? { chapter } : {}),
    ...(level !== undefined ? { level } : {}),
    ...(regime !== undefined ? { regime } : {}),
    ...(asOf ? { as_of: asOf } : {}),
    ...(pageParsed.value !== undefined ? { page: pageParsed.value } : {}),
    ...(limitParsed.value !== undefined ? { limit: limitParsed.value } : {}),
  };

  try {
    const client = await resolveClient(config);
    const result = await client.searchHsCodes(query);
    const sanitizedItems = await Promise.all(
      (result.items ?? []).map(async (item) => {
        const rawSource = (item as unknown as Record<string, unknown>)["source_url"];
        if (typeof rawSource === "string") {
          const safe = await checkIsSafeHsSourceUrl(rawSource);
          return { ...item, source_url: safe ? rawSource.trim() : null };
        }
        return item;
      })
    );
    return jsonResponse(200, {
      ...result,
      items: sanitizedItems,
      disclaimer: HS_TARIFF_DISCLAIMER,
    });
  } catch (err) {
    return mapUpstreamError(err, config);
  }
}

async function handleHsTariffCalculateRoute(
  req: Request,
  config: LawAppConfig
): Promise<Response> {
  let rawBytes: Uint8Array;
  try {
    rawBytes = await readRawBodyBytes(req, MAX_JSON_BODY_BYTES);
  } catch (err) {
    if (err instanceof WebhookPayloadTooLargeError) {
      return errorResponse(
        413,
        "PAYLOAD_TOO_LARGE",
        "HS tariff calculation body exceeds 64 KiB limit."
      );
    }
    return errorResponse(400, "BODY_READ_FAILED", "Failed to read request body.");
  }

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8").decode(rawBytes));
  } catch {
    return errorResponse(400, "INVALID_JSON", "Request body must be valid JSON.");
  }

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return errorResponse(
      400,
      "INVALID_PAYLOAD",
      "Request body must be a JSON object."
    );
  }

  const record = body as Record<string, unknown>;
  const sdk = await loadDosLawSdk();
  const validRegimes = new Set<string>(sdk.HS_TARIFF_REGIMES);
  const validCurrencies = new Set<string>(sdk.HS_TARIFF_CURRENCIES);

  const rawHsCode =
    typeof record["hs_code"] === "string" ? record["hs_code"].trim() : "";
  const normalizedHsCode = rawHsCode ? await normalizeHsCode(rawHsCode) : null;
  if (!normalizedHsCode) {
    return errorResponse(
      400,
      "INVALID_HS_CODE",
      "Field 'hs_code' must be a valid 2-, 4-, 6-, or 8-digit HS code."
    );
  }

  const cifValue = record["cif_value"];
  if (
    typeof cifValue !== "number" ||
    !Number.isFinite(cifValue) ||
    cifValue <= 0 ||
    cifValue > 1e15
  ) {
    return errorResponse(
      400,
      "INVALID_CIF_VALUE",
      "Field 'cif_value' must be a finite positive number less than or equal to 1e15."
    );
  }

  let currency: HsTariffCurrency | undefined;
  if (record["currency"] !== undefined) {
    if (typeof record["currency"] !== "string") {
      return errorResponse(
        400,
        "INVALID_CURRENCY",
        "Field 'currency' must be 'VND' or 'USD'."
      );
    }
    const normalizedCurrency = record["currency"].trim().toUpperCase();
    if (!validCurrencies.has(normalizedCurrency)) {
      return errorResponse(
        400,
        "INVALID_CURRENCY",
        "Field 'currency' must be 'VND' or 'USD'."
      );
    }
    currency = normalizedCurrency as HsTariffCurrency;
  }

  let exchangeRateVnd: number | undefined;
  if (record["exchange_rate_vnd"] !== undefined && record["exchange_rate_vnd"] !== null) {
    const rate = record["exchange_rate_vnd"];
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0 || rate > 1e9) {
      return errorResponse(
        400,
        "INVALID_EXCHANGE_RATE",
        "Field 'exchange_rate_vnd' must be a finite positive number less than or equal to 1e9."
      );
    }
    exchangeRateVnd = rate;
  }
  if (currency === "USD" && exchangeRateVnd === undefined) {
    return errorResponse(
      400,
      "INVALID_EXCHANGE_RATE",
      "Field 'exchange_rate_vnd' is required when currency is 'USD'."
    );
  }

  let regime: HsTariffRegime | undefined;
  if (record["regime"] !== undefined) {
    if (typeof record["regime"] !== "string") {
      return errorResponse(
        400,
        "INVALID_TARIFF_REGIME",
        "Field 'regime' must be a supported HS tariff regime."
      );
    }
    const normalizedRegime = record["regime"].trim().toUpperCase();
    if (!validRegimes.has(normalizedRegime)) {
      return errorResponse(
        400,
        "INVALID_TARIFF_REGIME",
        "Field 'regime' must be a supported HS tariff regime (e.g. MFN, EVFTA, CPTPP, ATIGA)."
      );
    }
    regime = normalizedRegime as HsTariffRegime;
  }

  let vatRatePct: number | undefined;
  if (record["vat_rate_pct"] !== undefined && record["vat_rate_pct"] !== null) {
    const vat = record["vat_rate_pct"];
    if (typeof vat !== "number" || !Number.isFinite(vat) || vat < 0 || vat > 100) {
      return errorResponse(
        400,
        "INVALID_VAT_RATE",
        "Field 'vat_rate_pct' must be a finite number between 0 and 100."
      );
    }
    vatRatePct = vat;
  }

  let sctRatePct: number | undefined;
  if (record["sct_rate_pct"] !== undefined && record["sct_rate_pct"] !== null) {
    const sct = record["sct_rate_pct"];
    if (typeof sct !== "number" || !Number.isFinite(sct) || sct < 0 || sct > 500) {
      return errorResponse(
        400,
        "INVALID_SCT_RATE",
        "Field 'sct_rate_pct' must be a finite number between 0 and 500."
      );
    }
    sctRatePct = sct;
  }

  let asOf: string | undefined;
  if (record["as_of"] !== undefined && record["as_of"] !== null && record["as_of"] !== "") {
    if (typeof record["as_of"] !== "string" || !isValidIsoDate(record["as_of"].trim())) {
      return errorResponse(
        400,
        "INVALID_DATE",
        "Field 'as_of' must be a valid YYYY-MM-DD date."
      );
    }
    asOf = record["as_of"].trim();
  }

  const calcReq: HsTariffCalculateRequest = {
    hs_code: normalizedHsCode,
    cif_value: cifValue,
    ...(currency !== undefined ? { currency } : {}),
    ...(exchangeRateVnd !== undefined ? { exchange_rate_vnd: exchangeRateVnd } : {}),
    ...(regime !== undefined ? { regime } : {}),
    ...(vatRatePct !== undefined ? { vat_rate_pct: vatRatePct } : {}),
    ...(sctRatePct !== undefined ? { sct_rate_pct: sctRatePct } : {}),
    ...(asOf !== undefined ? { as_of: asOf } : {}),
  };

  try {
    const client = await resolveClient(config);
    const result = await client.calculateHsTariff(calcReq);
    return jsonResponse(
      200,
      {
        ...result,
        disclaimer: HS_TARIFF_DISCLAIMER,
      },
      { "cache-control": "no-store" }
    );
  } catch (err) {
    return mapUpstreamError(err, config);
  }
}

async function sanitizeProcedureDvcqgUrl<T extends ProcedureSummary | ProcedureDetail>(
  item: T
): Promise<Omit<T, "source_url"> & { source_url: string | null; dvcqg_url_verified: boolean }> {
  const rawUrl = typeof item.source_url === "string" ? item.source_url.trim() : "";
  const verified = rawUrl.length > 0 && (await checkIsValidDvcqgSourceUrl(rawUrl));
  return {
    ...item,
    source_url: verified ? rawUrl : null,
    dvcqg_url_verified: verified,
  };
}

async function handleProceduresSearchRoute(
  url: URL,
  config: LawAppConfig
): Promise<Response> {
  const sdk = await loadDosLawSdk();
  const validLevels = new Set<string>(sdk.PROCEDURE_LEVELS);

  const rawQ = url.searchParams.get("q");
  let q: string | undefined;
  if (rawQ !== null && rawQ.trim().length > 0) {
    const trimmed = rawQ.trim();
    if (trimmed.length > 200) {
      return errorResponse(
        400,
        "INVALID_QUERY",
        "Query parameter 'q' must be between 1 and 200 characters."
      );
    }
    q = trimmed;
  }

  const rawLevel = url.searchParams.get("level")?.trim();
  let level: ProcedureLevel | undefined;
  if (rawLevel && rawLevel.length > 0) {
    if (!validLevels.has(rawLevel)) {
      return errorResponse(
        400,
        "INVALID_PROCEDURE_LEVEL",
        "Query parameter 'level' must be one of ministry, province, or ward."
      );
    }
    level = rawLevel as ProcedureLevel;
  }

  const rawAgency = url.searchParams.get("agency_code")?.trim();
  let agencyCode: string | undefined;
  if (rawAgency && rawAgency.length > 0) {
    if (rawAgency.length > 64) {
      return errorResponse(
        400,
        "INVALID_AGENCY_CODE",
        "Query parameter 'agency_code' must be at most 64 characters."
      );
    }
    agencyCode = rawAgency;
  }

  const rawCategory = url.searchParams.get("category")?.trim();
  let category: string | undefined;
  if (rawCategory && rawCategory.length > 0) {
    if (rawCategory.length > 200) {
      return errorResponse(
        400,
        "INVALID_CATEGORY",
        "Query parameter 'category' must be at most 200 characters."
      );
    }
    category = rawCategory;
  }

  const rawFullProcess = url.searchParams.get("full_process")?.trim().toLowerCase();
  let fullProcess: boolean | undefined;
  if (rawFullProcess !== undefined && rawFullProcess.length > 0) {
    if (rawFullProcess === "true" || rawFullProcess === "1") {
      fullProcess = true;
    } else if (rawFullProcess === "false" || rawFullProcess === "0") {
      fullProcess = false;
    } else {
      return errorResponse(
        400,
        "INVALID_FULL_PROCESS",
        "Query parameter 'full_process' must be a boolean (true/false/1/0)."
      );
    }
  }

  const pageParsed = parseOptionalInt(url.searchParams.get("page"), 1, 1000, "page");
  if (!pageParsed.ok) {
    return errorResponse(400, "INVALID_PAGE", pageParsed.message);
  }
  const pageSizeRaw = url.searchParams.get("page_size") ?? url.searchParams.get("limit");
  const pageSizeParsed = parseOptionalInt(pageSizeRaw, 1, 50, "page_size");
  if (!pageSizeParsed.ok) {
    return errorResponse(400, "INVALID_PAGE_SIZE", pageSizeParsed.message);
  }

  const params: SearchProceduresParams = {
    ...(q !== undefined ? { q } : {}),
    ...(level !== undefined ? { level } : {}),
    ...(agencyCode !== undefined ? { agency_code: agencyCode } : {}),
    ...(category !== undefined ? { category } : {}),
    ...(fullProcess !== undefined ? { full_process: fullProcess } : {}),
    ...(pageParsed.value !== undefined ? { page: pageParsed.value } : {}),
    ...(pageSizeParsed.value !== undefined ? { page_size: pageSizeParsed.value } : {}),
  };

  try {
    const client = await resolveClient(config);
    const result = await client.searchProcedures(params);
    const items = await Promise.all(
      (result.items ?? []).map((item) => sanitizeProcedureDvcqgUrl(item))
    );
    return jsonResponse(200, {
      ...result,
      items,
      disclaimer: TTHC_PROCEDURE_DISCLAIMER,
    });
  } catch (err) {
    return mapUpstreamError(err, config);
  }
}

async function handleProcedureDetailRoute(
  codeOrSlug: string,
  url: URL,
  config: LawAppConfig
): Promise<Response> {
  const valid = await checkIsValidProcedureCodeOrSlug(codeOrSlug);
  if (!valid) {
    return errorResponse(
      400,
      "INVALID_PROCEDURE_CODE",
      "Procedure codeOrSlug must be 1..200 ASCII alphanumeric/dot/underscore/hyphen characters without '..' or slashes."
    );
  }

  const asOf =
    url.searchParams.get("as_of_date")?.trim() ||
    url.searchParams.get("as_of")?.trim() ||
    undefined;
  if (asOf && !isValidIsoDate(asOf)) {
    return errorResponse(
      400,
      "INVALID_DATE",
      "Query parameter 'as_of_date' must be a valid YYYY-MM-DD date."
    );
  }

  try {
    const client = await resolveClient(config);
    const detail = await client.getProcedure(
      codeOrSlug.trim(),
      asOf ? { as_of_date: asOf } : undefined
    );
    const sanitized = await sanitizeProcedureDvcqgUrl(detail);
    return jsonResponse(200, {
      ...sanitized,
      disclaimer: TTHC_PROCEDURE_DISCLAIMER,
    });
  } catch (err) {
    return mapUpstreamError(err, config);
  }
}

/**
 * Web-Standard request dispatcher for the Next.js App Router starter and local preview server.
 * Keeps `DOS_API_KEY` and `DOS_LAW_WEBHOOK_SECRET` strictly server-side.
 */
export async function handleLawRequest(
  req: Request,
  config: LawAppConfig
): Promise<Response> {
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return errorResponse(400, "INVALID_URL", "Malformed request URL.");
  }

  const method = req.method.toUpperCase();
  const pathname = url.pathname.replace(/\/+$/, "") || "/";

  if (pathname === "/" && method === "GET") {
    const html = renderHomePage({
      initialQuery: url.searchParams.get("q") ?? "",
      degradedWarning:
        url.searchParams.get("degraded") === "1"
          ? DEGRADED_CATALOG_WARNING
          : null,
      sampleDocUri: url.searchParams.get("uri"),
      sampleDocNumber: url.searchParams.get("doc_number"),
    });
    const isDegraded = url.searchParams.get("degraded") === "1";
    return new Response(html, {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": UI_CONTENT_SECURITY_POLICY,
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        ...(isDegraded ? { "cache-control": "no-store" } : {}),
      },
    });
  }

  if (pathname === "/app.js" && method === "GET") {
    return new Response(renderClientScript(), {
      status: 200,
      headers: {
        "content-type": "application/javascript; charset=utf-8",
        "x-content-type-options": "nosniff",
      },
    });
  }

  if (pathname === "/api/law/search") {
    if (method !== "GET") {
      return errorResponse(405, "METHOD_NOT_ALLOWED", "Use GET for /api/law/search.");
    }
    return handleSearchRoute(url, config);
  }

  if (pathname === "/api/law/catalog") {
    if (method !== "GET") {
      return errorResponse(405, "METHOD_NOT_ALLOWED", "Use GET for /api/law/catalog.");
    }
    return handleCatalogRoute(url, config);
  }

  if (pathname === "/api/law/effectiveness") {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/effectiveness."
      );
    }
    return handleEffectivenessRoute(url, config);
  }

  if (pathname === "/api/law/templates") {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/templates."
      );
    }
    return handleTemplatesListRoute(url, config);
  }

  if (pathname.startsWith("/api/law/templates/")) {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/templates/:id."
      );
    }
    const remainder = pathname.slice("/api/law/templates/".length);
    if (remainder.endsWith("/docx")) {
      const encodedId = remainder.slice(0, -"/docx".length);
      let decodedId: string;
      try {
        decodedId = decodeURIComponent(encodedId);
      } catch {
        return errorResponse(400, "INVALID_TEMPLATE_ID", "Malformed template ID.");
      }
      return handleTemplateDocxRoute(decodedId, config);
    }
    if (remainder.includes("/")) {
      return errorResponse(404, "NOT_FOUND", "Route not found.");
    }
    let decodedId: string;
    try {
      decodedId = decodeURIComponent(remainder);
    } catch {
      return errorResponse(400, "INVALID_TEMPLATE_ID", "Malformed template ID.");
    }
    return handleTemplateDetailRoute(decodedId, url, config);
  }

  if (pathname === "/api/law/risk") {
    if (method !== "POST") {
      return errorResponse(405, "METHOD_NOT_ALLOWED", "Use POST for /api/law/risk.");
    }
    return handleRiskRoute(req, config);
  }

  if (pathname === "/api/law/hs-codes") {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/hs-codes."
      );
    }
    return handleHsCodesSearchRoute(url, config);
  }

  if (pathname === "/api/law/hs-codes/calculate") {
    if (method !== "POST") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use POST for /api/law/hs-codes/calculate."
      );
    }
    return handleHsTariffCalculateRoute(req, config);
  }

  if (pathname === "/api/law/procedures") {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/procedures."
      );
    }
    return handleProceduresSearchRoute(url, config);
  }

  if (pathname.startsWith("/api/law/procedures/")) {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/procedures/:codeOrSlug."
      );
    }
    const rawSegment = pathname.slice("/api/law/procedures/".length);
    if (rawSegment.includes("/")) {
      return errorResponse(
        400,
        "INVALID_PROCEDURE_CODE",
        "Procedure codeOrSlug must not contain path separators."
      );
    }
    let decodedCodeOrSlug: string;
    try {
      decodedCodeOrSlug = decodeURIComponent(rawSegment);
    } catch {
      return errorResponse(
        400,
        "INVALID_PROCEDURE_CODE",
        "Malformed procedure codeOrSlug."
      );
    }
    return handleProcedureDetailRoute(decodedCodeOrSlug, url, config);
  }

  if (pathname === "/api/law/webhooks/legal-watch") {
    return handleLegalWatchWebhook(req, {
      webhookSecret: config.webhookSecret,
      replayCache: config.replayCache,
      nowSeconds: config.nowSeconds,
      onEvent: config.onWebhookEvent,
    });
  }

  return errorResponse(404, "NOT_FOUND", "Route not found.");
}
