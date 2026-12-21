import type {
  BrowseCatalogInput,
  CheckBusinessRiskRequest,
  CheckInvoiceVendorRiskRequest,
  InvoiceType,
  JurisdictionScope,
  ListTemplatesParams,
  TemplateSourceFilter,
  TemplateStatusFilter,
  WebhookEvent,
} from "@dos.ai/law";
import {
  CATALOG_QUERY_MAX_LEN,
  DEFAULT_LAW_BASE_URL,
  InvalidBaseUrlError,
  checkIsConsolidatedDoc,
  checkIsValidCanonicalUri,
  checkIsValidCuratedTemplateId,
  checkIsValidTaxCode,
  checkIsValidTemplateId,
  createDosLawClient,
  loadDosLawSdk,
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
