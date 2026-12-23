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
  ProcedureDetail,
  ProcedureLevel,
  ProcedureSummary,
  SearchLawsParams,
  SearchProceduresParams,
  WebhookEvent,
} from "@dos.ai/law";
import {
  CATALOG_QUERY_MAX_LEN,
  checkIsConsolidatedLegalDocRef,
  createDosLawClient,
  HS_TARIFF_DISCLAIMER,
  loadDosLawSdk,
  redactSecrets,
  TTHC_PROCEDURE_DISCLAIMER,
  validateLawBaseUrl,
  type LawApiClient,
} from "./sdk.ts";
import {
  createHtmlResponse,
  renderHomePage,
  type HomeCitationCard,
} from "./ui.ts";
import {
  handleLegalWatchWebhook,
  PayloadTooLargeError,
  readBoundedRawBody,
  type WebhookReplayCache,
} from "./webhook.ts";

export interface LawAppConfig {
  apiKey: string;
  baseUrl?: string;
  webhookSecret?: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetch?: typeof globalThis.fetch;
  client?: LawApiClient;
  replayCache?: WebhookReplayCache;
  webhookToleranceSeconds?: number;
  webhookNowSeconds?: number;
  onWebhookEvent?: (
    event: WebhookEvent,
    meta: { deliveryId: string; timestamp: number }
  ) => void | Promise<void>;
}

const MAX_JSON_API_BODY_BYTES = 64 * 1024; // 64 KiB
const ISO_DATE_RE = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
const VALID_INVOICE_TYPES: ReadonlySet<string> = new Set([
  "vat_einvoice",
  "sales_einvoice",
  "pos_cash_register",
]);

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) {
    return false;
  }
  const parts = value.split("-").map((part) => Number.parseInt(part, 10));
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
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
  options?: { cacheControl?: string; extraHeaders?: Record<string, string> }
): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": options?.cacheControl ?? "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    ...options?.extraHeaders,
  };
  return new Response(JSON.stringify(payload), { status, headers });
}

function errorResponse(
  status: number,
  code: string,
  message: string,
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
    { cacheControl: "no-store", extraHeaders }
  );
}

async function resolveClient(config: LawAppConfig): Promise<LawApiClient> {
  if (config.client) {
    if (config.baseUrl !== undefined) {
      validateLawBaseUrl(config.baseUrl);
    }
    return config.client;
  }
  const apiKey = config.apiKey?.trim();
  if (!apiKey) {
    const err = new Error("DOS_API_KEY is not configured on the server.");
    err.name = "MissingApiKeyError";
    throw err;
  }
  return createDosLawClient({
    apiKey,
    baseUrl: config.baseUrl,
    timeoutMs: config.timeoutMs,
    maxRetries: config.maxRetries ?? 0,
    fetch: config.fetch,
  });
}

function mapUpstreamError(err: unknown): Response {
  if (err instanceof Error && err.name === "MissingApiKeyError") {
    return errorResponse(
      503,
      "API_KEY_NOT_CONFIGURED",
      "Server-side DOS_API_KEY is not configured."
    );
  }

  if (err instanceof RangeError) {
    return errorResponse(400, "INVALID_REQUEST", err.message);
  }

  const maybeStatus =
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    typeof (err as { status?: unknown }).status === "number"
      ? (err as { status: number }).status
      : undefined;

  const maybeCode =
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    typeof (err as { code?: unknown }).code === "string"
      ? (err as { code: string }).code
      : undefined;

  const maybeRetryAfter =
    typeof err === "object" &&
    err !== null &&
    "retryAfterSeconds" in err &&
    typeof (err as { retryAfterSeconds?: unknown }).retryAfterSeconds === "number"
      ? (err as { retryAfterSeconds: number }).retryAfterSeconds
      : undefined;

  const rawMessage =
    err instanceof Error ? err.message : "Upstream DOS Legal API error.";

  if (maybeStatus === 401) {
    return errorResponse(
      401,
      maybeCode ?? "UNAUTHORIZED",
      "Authentication failed against DOS Legal API. Verify server-side DOS_API_KEY."
    );
  }
  if (maybeStatus === 402) {
    return errorResponse(
      402,
      maybeCode ?? "PAYMENT_REQUIRED",
      "DOS Legal API quota or billing entitlement is required for this request."
    );
  }
  if (maybeStatus === 403) {
    return errorResponse(
      403,
      maybeCode ?? "FORBIDDEN",
      "Access to this DOS Legal API resource is forbidden."
    );
  }
  if (maybeStatus === 404) {
    return errorResponse(404, maybeCode ?? "NOT_FOUND", rawMessage);
  }
  if (maybeStatus === 429) {
    return errorResponse(
      429,
      maybeCode ?? "RATE_LIMITED",
      "DOS Legal API rate limit exceeded. Please retry later.",
      maybeRetryAfter !== undefined
        ? { "Retry-After": String(maybeRetryAfter) }
        : undefined
    );
  }
  if (maybeStatus === 503) {
    return errorResponse(
      503,
      maybeCode ?? "SERVICE_UNAVAILABLE",
      "DOS Legal API is temporarily unavailable. Please retry shortly.",
      maybeRetryAfter !== undefined
        ? { "Retry-After": String(maybeRetryAfter) }
        : undefined
    );
  }
  if (maybeStatus !== undefined && maybeStatus >= 400 && maybeStatus < 500) {
    return errorResponse(
      maybeStatus,
      maybeCode ?? "UPSTREAM_CLIENT_ERROR",
      rawMessage
    );
  }

  return errorResponse(502, maybeCode ?? "UPSTREAM_ERROR", rawMessage);
}

async function handleSearchRoute(
  url: URL,
  config: LawAppConfig
): Promise<Response> {
  const q = url.searchParams.get("q")?.trim() ?? "";
  if (q.length === 0) {
    return errorResponse(
      400,
      "MISSING_QUERY",
      "Query parameter 'q' is required."
    );
  }
  if (q.length > 500) {
    return errorResponse(
      400,
      "QUERY_TOO_LONG",
      "Query parameter 'q' must be 500 characters or fewer."
    );
  }

  const domain = url.searchParams.get("domain")?.trim();
  const asOf = url.searchParams.get("as_of")?.trim();
  if (asOf && !isValidIsoDate(asOf)) {
    return errorResponse(
      400,
      "INVALID_DATE",
      "Query parameter 'as_of' must be a valid YYYY-MM-DD date."
    );
  }

  const limitRes = parsePositiveInt(url.searchParams.get("limit"), 1, 50);
  if (!limitRes.ok) {
    return errorResponse(
      400,
      "INVALID_LIMIT",
      "Query parameter 'limit' must be an integer between 1 and 50."
    );
  }

  const params: SearchLawsParams = {
    query: q,
    ...(domain ? { domains: [domain] } : {}),
    ...(asOf ? { as_of_date: asOf } : {}),
    ...(limitRes.value !== undefined ? { limit: limitRes.value } : {}),
  };

  try {
    const client = await resolveClient(config);
    const pack = await client.searchLaws(params);
    const citations = await Promise.all(
      pack.evidence.map(async (item) => ({
        ...item,
        is_vbhn: await checkIsConsolidatedLegalDocRef(
          item.node_uri,
          item.doc_number
        ),
      }))
    );

    return jsonResponse(200, {
      ...pack,
      citations,
    });
  } catch (err) {
    return mapUpstreamError(err);
  }
}

async function handleCatalogRoute(
  url: URL,
  config: LawAppConfig
): Promise<Response> {
  const rawQ = url.searchParams.get("q");
  const trimmedQ = rawQ?.trim();

  // Enforce q <= 160 chars strictly BEFORE any upstream HTTP call
  if (trimmedQ !== undefined && trimmedQ.length > CATALOG_QUERY_MAX_LEN) {
    return errorResponse(
      400,
      "INVALID_CATALOG_QUERY",
      `Catalog query 'q' must be ${CATALOG_QUERY_MAX_LEN} characters or fewer.`
    );
  }

  const domain = url.searchParams.get("domain")?.trim();
  const limitRes = parsePositiveInt(url.searchParams.get("limit"), 1, 100);
  if (!limitRes.ok) {
    return errorResponse(
      400,
      "INVALID_LIMIT",
      "Query parameter 'limit' must be an integer between 1 and 100."
    );
  }

  const offsetRes = parsePositiveInt(url.searchParams.get("offset"), 0, 10_000);
  if (!offsetRes.ok) {
    return errorResponse(
      400,
      "INVALID_OFFSET",
      "Query parameter 'offset' must be a non-negative integer."
    );
  }

  const effectiveLimit = limitRes.value ?? 20;
  const page =
    offsetRes.value !== undefined
      ? Math.floor(offsetRes.value / effectiveLimit) + 1
      : undefined;

  const input: BrowseCatalogInput = {
    ...(trimmedQ && trimmedQ.length > 0 ? { q: trimmedQ } : {}),
    ...(domain ? { domain } : {}),
    ...(limitRes.value !== undefined ? { limit: limitRes.value } : {}),
    ...(page !== undefined ? { page } : {}),
  };

  try {
    const client = await resolveClient(config);
    const catalog = await client.browseCatalog(input);
    const items = await Promise.all(
      catalog.items.map(async (item) => ({
        ...item,
        is_vbhn: await checkIsConsolidatedLegalDocRef(
          item.doc_uri,
          item.doc_number
        ),
      }))
    );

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
      }
    );
  } catch (err) {
    return mapUpstreamError(err);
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
      "Query parameter 'uri' (canonical ELI/AKN URI) is required."
    );
  }

  try {
    const sdk = await loadDosLawSdk();
    if (!sdk.isValidCanonicalUri(uri)) {
      return errorResponse(
        400,
        "INVALID_URI",
        "Query parameter 'uri' must be a valid canonical Vietnamese legal URI (e.g. vn/nd/2020/123-nd-cp)."
      );
    }

    const rawAsOf = url.searchParams.get("as_of")?.trim();
    const asOfDate = rawAsOf && rawAsOf.length > 0 ? rawAsOf : todayIsoDate();
    if (!isValidIsoDate(asOfDate)) {
      return errorResponse(
        400,
        "INVALID_DATE",
        "Query parameter 'as_of' must be a valid YYYY-MM-DD date."
      );
    }

    const client = await resolveClient(config);
    const result = await client.checkEffectiveness({
      doc_uri_or_node_uri: uri,
      as_of_date: asOfDate,
    });

    const isVbhn =
      (await checkIsConsolidatedLegalDocRef(uri)) ||
      (await checkIsConsolidatedLegalDocRef(result.uri));

    return jsonResponse(200, {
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
    });
  } catch (err) {
    return mapUpstreamError(err);
  }
}

async function handleTemplatesListRoute(
  url: URL,
  config: LawAppConfig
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
      "Query parameter 'limit' must be an integer between 1 and 100."
    );
  }

  try {
    const client = await resolveClient(config);
    const list = await client.listTemplates({
      ...(q ? { q } : {}),
      ...(category ? { domain: category } : {}),
      ...(limitRes.value !== undefined ? { limit: limitRes.value } : {}),
    });

    const enrichedItems = list.items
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

    return jsonResponse(200, {
      ...list,
      items: enrichedItems,
    });
  } catch (err) {
    return mapUpstreamError(err);
  }
}

async function handleTemplateDetailRoute(
  rawId: string,
  url: URL,
  forceDocx: boolean,
  config: LawAppConfig
): Promise<Response> {
  let templateId: string;
  try {
    templateId = decodeURIComponent(rawId).trim();
  } catch {
    return errorResponse(
      400,
      "INVALID_TEMPLATE_ID",
      "Template ID contains invalid URI encoding."
    );
  }

  try {
    const sdk = await loadDosLawSdk();
    if (!sdk.isValidTemplateId(templateId)) {
      return errorResponse(
        400,
        "INVALID_TEMPLATE_ID",
        "Template ID is not a valid DOS Legal template identifier."
      );
    }

    const docxParam = url.searchParams.get("docx")?.trim().toLowerCase();
    const wantsDocx = forceDocx || docxParam === "1" || docxParam === "true";
    const asOf = url.searchParams.get("as_of")?.trim();
    if (asOf && !isValidIsoDate(asOf)) {
      return errorResponse(
        400,
        "INVALID_DATE",
        "Query parameter 'as_of' must be a valid YYYY-MM-DD date."
      );
    }

    const client = await resolveClient(config);
    if (wantsDocx) {
      if (typeof client.downloadTemplateDocx !== "function") {
        return errorResponse(
          501,
          "DOCX_NOT_SUPPORTED",
          "Configured client does not support .docx binary downloads."
        );
      }
      const docx = await client.downloadTemplateDocx(templateId);
      const rawSafeName = (docx.filename ?? `${templateId}.docx`)
        .replace(/[^a-zA-Z0-9._-]/g, "_")
        .replace(/^\.+/, "");
      const safeFilename =
        rawSafeName.length > 0
          ? rawSafeName.endsWith(".docx")
            ? rawSafeName
            : `${rawSafeName}.docx`
          : "template.docx";
      const DOCX_MIME =
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      const safeContentType =
        docx.contentType === "application/octet-stream"
          ? "application/octet-stream"
          : DOCX_MIME;
      const bodyBytes = new Uint8Array(docx.bytes);
      return new Response(bodyBytes, {
        status: 200,
        headers: {
          "Content-Type": safeContentType,
          "Content-Disposition": `attachment; filename="${safeFilename}"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
        },
      });
    }

    const detail = await client.getTemplate(
      templateId,
      asOf ? { as_of_date: asOf } : undefined
    );
    const supportsDocx =
      Boolean(detail.docx_download_path) || detail.file_type === "docx";

    return jsonResponse(200, {
      ...detail,
      docx_export_url: supportsDocx
        ? `/api/law/templates/${encodeURIComponent(detail.id)}?docx=1`
        : null,
    });
  } catch (err) {
    return mapUpstreamError(err);
  }
}

async function handleRiskRoute(
  req: Request,
  config: LawAppConfig
): Promise<Response> {
  let rawBytes: Uint8Array;
  try {
    rawBytes = await readBoundedRawBody(req, MAX_JSON_API_BODY_BYTES);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return errorResponse(
        413,
        "PAYLOAD_TOO_LARGE",
        "Risk check request body exceeds 64 KiB limit."
      );
    }
    return errorResponse(400, "BODY_READ_ERROR", "Failed to read request body.");
  }

  let parsed: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(rawBytes);
    parsed = JSON.parse(text);
  } catch {
    return errorResponse(
      400,
      "INVALID_JSON",
      "Request body must be valid UTF-8 JSON."
    );
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return errorResponse(
      400,
      "INVALID_BODY",
      "Request body must be a JSON object."
    );
  }

  const body = parsed as Record<string, unknown>;
  const rawTaxCode =
    typeof body.tax_code === "string" ? body.tax_code.trim() : "";
  const rawInvoiceDate =
    typeof body.invoice_date === "string" ? body.invoice_date.trim() : "";

  try {
    const sdk = await loadDosLawSdk();
    if (!sdk.isValidTaxCode(rawTaxCode)) {
      return errorResponse(
        400,
        "INVALID_TAX_CODE",
        "Field 'tax_code' must be a valid Vietnamese MST (10 digits, 10-3 branch, or 12 digits)."
      );
    }

    const client = await resolveClient(config);

    if (rawInvoiceDate.length > 0) {
      if (!isValidIsoDate(rawInvoiceDate)) {
        return errorResponse(
          400,
          "INVALID_INVOICE_DATE",
          "Field 'invoice_date' must be a valid YYYY-MM-DD date."
        );
      }

      const invoiceReq: CheckInvoiceVendorRiskRequest = {
        tax_code: rawTaxCode,
        invoice_date: rawInvoiceDate,
      };
      if (typeof body.invoice_amount_vnd === "number") {
        invoiceReq.invoice_amount_vnd = body.invoice_amount_vnd;
      }
      if (typeof body.same_day_total_vnd === "number") {
        invoiceReq.same_day_total_vnd = body.same_day_total_vnd;
      }
      if (typeof body.invoice_type === "string") {
        if (!VALID_INVOICE_TYPES.has(body.invoice_type)) {
          return errorResponse(
            400,
            "INVALID_INVOICE_TYPE",
            "Field 'invoice_type' must be vat_einvoice, sales_einvoice, or pos_cash_register."
          );
        }
        invoiceReq.invoice_type = body.invoice_type as InvoiceType;
      }

      const result = await client.checkInvoiceVendorRisk(invoiceReq);
      return jsonResponse(200, {
        mode: "invoice_vendor_risk",
        result,
      });
    }

    const riskReq: CheckBusinessRiskRequest = {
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

    const result = await client.checkBusinessRisk(riskReq);
    return jsonResponse(200, {
      mode: "business_risk",
      result,
    });
  } catch (err) {
    return mapUpstreamError(err);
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
        "Query parameter 'q' must be 1..200 characters."
      );
    }
    q = trimmed;
  }

  const rawChapter = url.searchParams.get("chapter")?.trim();
  let chapter: string | undefined;
  if (rawChapter && rawChapter.length > 0) {
    if (!sdk.isValidHsChapter(rawChapter)) {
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
    const parsed = parsePositiveInt(rawLevel, 2, 8);
    if (!parsed.ok || parsed.value === undefined || !validLevels.has(parsed.value)) {
      return errorResponse(
        400,
        "INVALID_HS_LEVEL",
        "Query parameter 'level' must be one of 2, 4, 6, or 8."
      );
    }
    level = parsed.value as HsCodeLevel;
  }

  const rawRegime = url.searchParams.get("regime")?.trim();
  let regime: HsTariffRegime | undefined;
  if (rawRegime && rawRegime.length > 0) {
    const norm = rawRegime.toUpperCase();
    if (!validRegimes.has(norm)) {
      return errorResponse(
        400,
        "INVALID_TARIFF_REGIME",
        "Query parameter 'regime' must be a supported HS tariff regime."
      );
    }
    regime = norm as HsTariffRegime;
  }

  const asOf = url.searchParams.get("as_of")?.trim();
  if (asOf && !isValidIsoDate(asOf)) {
    return errorResponse(
      400,
      "INVALID_DATE",
      "Query parameter 'as_of' must be a valid YYYY-MM-DD date."
    );
  }

  const pageParsed = parsePositiveInt(url.searchParams.get("page"), 1, 200);
  if (!pageParsed.ok) {
    return errorResponse(400, "INVALID_PAGE", "Query parameter 'page' must be 1..200.");
  }
  const limitParsed = parsePositiveInt(url.searchParams.get("limit"), 1, 50);
  if (!limitParsed.ok) {
    return errorResponse(400, "INVALID_LIMIT", "Query parameter 'limit' must be 1..50.");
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
    const items = (result.items ?? []).map((item) => {
      const rawSource = (item as unknown as Record<string, unknown>)["source_url"];
      if (typeof rawSource === "string") {
        return {
          ...item,
          source_url: sdk.isSafeHsSourceUrl(rawSource) ? rawSource.trim() : null,
        };
      }
      return item;
    });
    return jsonResponse(200, {
      ...result,
      items,
      disclaimer: HS_TARIFF_DISCLAIMER,
    });
  } catch (err) {
    return mapUpstreamError(err);
  }
}

async function handleHsTariffCalculateRoute(
  req: Request,
  config: LawAppConfig
): Promise<Response> {
  let rawBytes: Uint8Array;
  try {
    rawBytes = await readBoundedRawBody(req, MAX_JSON_API_BODY_BYTES);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return errorResponse(
        413,
        "PAYLOAD_TOO_LARGE",
        "Request body exceeds 64 KiB limit."
      );
    }
    return errorResponse(400, "INVALID_BODY", "Failed to read request body.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(rawBytes));
  } catch {
    return errorResponse(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return errorResponse(
      400,
      "INVALID_JSON",
      "Request body must be a JSON object."
    );
  }

  const body = parsed as Record<string, unknown>;
  const sdk = await loadDosLawSdk();
  const validRegimes = new Set<string>(sdk.HS_TARIFF_REGIMES);
  const validCurrencies = new Set<string>(sdk.HS_TARIFF_CURRENCIES);

  const rawHs = typeof body.hs_code === "string" ? body.hs_code.trim() : "";
  const normalizedHs = rawHs ? sdk.normalizeHsCodeInput(rawHs) : null;
  if (!normalizedHs) {
    return errorResponse(
      400,
      "INVALID_HS_CODE",
      "Field 'hs_code' must be a valid 2-, 4-, 6-, or 8-digit HS code."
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
      "Field 'cif_value' must be a finite positive number <= 1e15."
    );
  }

  let currency: HsTariffCurrency | undefined;
  if (body.currency !== undefined) {
    if (
      typeof body.currency !== "string" ||
      !validCurrencies.has(body.currency.trim().toUpperCase())
    ) {
      return errorResponse(
        400,
        "INVALID_CURRENCY",
        "Field 'currency' must be 'VND' or 'USD'."
      );
    }
    currency = body.currency.trim().toUpperCase() as HsTariffCurrency;
  }

  let exchangeRateVnd: number | undefined;
  if (body.exchange_rate_vnd !== undefined && body.exchange_rate_vnd !== null) {
    const rate = body.exchange_rate_vnd;
    if (
      typeof rate !== "number" ||
      !Number.isFinite(rate) ||
      rate <= 0 ||
      rate > 1e9
    ) {
      return errorResponse(
        400,
        "INVALID_EXCHANGE_RATE",
        "Field 'exchange_rate_vnd' must be a finite positive number <= 1e9."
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
  if (body.regime !== undefined) {
    if (
      typeof body.regime !== "string" ||
      !validRegimes.has(body.regime.trim().toUpperCase())
    ) {
      return errorResponse(
        400,
        "INVALID_TARIFF_REGIME",
        "Field 'regime' must be a supported HS tariff regime."
      );
    }
    regime = body.regime.trim().toUpperCase() as HsTariffRegime;
  }

  let vatRatePct: number | undefined;
  if (body.vat_rate_pct !== undefined && body.vat_rate_pct !== null) {
    const vat = body.vat_rate_pct;
    if (typeof vat !== "number" || !Number.isFinite(vat) || vat < 0 || vat > 100) {
      return errorResponse(
        400,
        "INVALID_VAT_RATE",
        "Field 'vat_rate_pct' must be between 0 and 100."
      );
    }
    vatRatePct = vat;
  }

  let sctRatePct: number | undefined;
  if (body.sct_rate_pct !== undefined && body.sct_rate_pct !== null) {
    const sct = body.sct_rate_pct;
    if (typeof sct !== "number" || !Number.isFinite(sct) || sct < 0 || sct > 500) {
      return errorResponse(
        400,
        "INVALID_SCT_RATE",
        "Field 'sct_rate_pct' must be between 0 and 500."
      );
    }
    sctRatePct = sct;
  }

  let asOf: string | undefined;
  if (body.as_of !== undefined && body.as_of !== null && body.as_of !== "") {
    if (typeof body.as_of !== "string" || !isValidIsoDate(body.as_of.trim())) {
      return errorResponse(
        400,
        "INVALID_DATE",
        "Field 'as_of' must be a valid YYYY-MM-DD date."
      );
    }
    asOf = body.as_of.trim();
  }

  const calcReq: HsTariffCalculateRequest = {
    hs_code: normalizedHs,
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
      { ...result, disclaimer: HS_TARIFF_DISCLAIMER },
      { cacheControl: "no-store" }
    );
  } catch (err) {
    return mapUpstreamError(err);
  }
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
        "Query parameter 'q' must be 1..200 characters."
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
        "Query parameter 'level' must be ministry, province, or ward."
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
    if (rawFullProcess === "true" || rawFullProcess === "1") fullProcess = true;
    else if (rawFullProcess === "false" || rawFullProcess === "0") fullProcess = false;
    else {
      return errorResponse(
        400,
        "INVALID_FULL_PROCESS",
        "Query parameter 'full_process' must be a boolean."
      );
    }
  }

  const pageParsed = parsePositiveInt(url.searchParams.get("page"), 1, 1000);
  if (!pageParsed.ok) {
    return errorResponse(400, "INVALID_PAGE", "Query parameter 'page' must be 1..1000.");
  }
  const pageSizeParsed = parsePositiveInt(
    url.searchParams.get("page_size") ?? url.searchParams.get("limit"),
    1,
    50
  );
  if (!pageSizeParsed.ok) {
    return errorResponse(
      400,
      "INVALID_PAGE_SIZE",
      "Query parameter 'page_size' must be 1..50."
    );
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
    const items = (result.items ?? []).map((item: ProcedureSummary) => {
      const rawUrl = typeof item.source_url === "string" ? item.source_url.trim() : "";
      const verified = rawUrl.length > 0 && sdk.isValidDvcqgSourceUrl(rawUrl);
      return {
        ...item,
        source_url: verified ? rawUrl : null,
        dvcqg_url_verified: verified,
      };
    });
    return jsonResponse(200, {
      ...result,
      items,
      disclaimer: TTHC_PROCEDURE_DISCLAIMER,
    });
  } catch (err) {
    return mapUpstreamError(err);
  }
}

async function handleProcedureDetailRoute(
  rawSegment: string,
  url: URL,
  config: LawAppConfig
): Promise<Response> {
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

  const sdk = await loadDosLawSdk();
  if (!sdk.isValidProcedureCodeOrSlug(decodedCodeOrSlug)) {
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
    const detail: ProcedureDetail = await client.getProcedure(
      decodedCodeOrSlug.trim(),
      asOf ? { as_of_date: asOf } : undefined
    );
    const rawUrl = typeof detail.source_url === "string" ? detail.source_url.trim() : "";
    const verified = rawUrl.length > 0 && sdk.isValidDvcqgSourceUrl(rawUrl);
    return jsonResponse(200, {
      ...detail,
      source_url: verified ? rawUrl : null,
      dvcqg_url_verified: verified,
      disclaimer: TTHC_PROCEDURE_DISCLAIMER,
    });
  } catch (err) {
    return mapUpstreamError(err);
  }
}

async function handleHomePageRoute(
  url: URL,
  config: LawAppConfig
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
        const client = await resolveClient(config);
        const pack = await client.searchLaws({
          query,
          ...(domain ? { domains: [domain] } : {}),
          ...(asOf && isValidIsoDate(asOf) ? { as_of_date: asOf } : {}),
          limit: 5,
        });
        citations = await Promise.all(
          pack.evidence.map(async (item) => ({
            docNumber: item.doc_number,
            nodeUri: item.node_uri,
            title: item.title,
            excerpt: item.excerpt,
            effectivenessStatus: item.effectiveness_at_date,
            isVbhn: await checkIsConsolidatedLegalDocRef(
              item.node_uri,
              item.doc_number
            ),
          }))
        );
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
    })
  );
}

/**
 * Web-Standard `Request` -> `Response` router implementing all 6 server-side
 * `@dos.ai/law` API routes plus the minimal XSS-safe HTML workspace (`GET /`).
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

  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  const method = req.method.toUpperCase();

  if (pathname === "/") {
    if (method !== "GET") {
      return errorResponse(405, "METHOD_NOT_ALLOWED", "Use GET for /.");
    }
    return handleHomePageRoute(url, config);
  }

  if (pathname === "/api/law/search") {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/search."
      );
    }
    return handleSearchRoute(url, config);
  }

  if (pathname === "/api/law/catalog") {
    if (method !== "GET") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/catalog."
      );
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
    const suffix = pathname.slice("/api/law/templates/".length);
    const docxMatch = /^([^/]+)\/docx$/.exec(suffix);
    if (docxMatch && docxMatch[1]) {
      return handleTemplateDetailRoute(docxMatch[1], url, true, config);
    }
    if (suffix.length > 0 && !suffix.includes("/")) {
      return handleTemplateDetailRoute(suffix, url, false, config);
    }
    return errorResponse(404, "NOT_FOUND", "Template route not found.");
  }

  if (pathname === "/api/law/risk") {
    if (method !== "POST") {
      return errorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        "Use POST for /api/law/risk."
      );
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
    return handleProcedureDetailRoute(
      pathname.slice("/api/law/procedures/".length),
      url,
      config
    );
  }

  if (pathname === "/api/law/webhooks/legal-watch") {
    return handleLegalWatchWebhook(req, {
      webhookSecret: config.webhookSecret,
      replayCache: config.replayCache,
      toleranceSeconds: config.webhookToleranceSeconds,
      nowSeconds: config.webhookNowSeconds,
      onEvent: config.onWebhookEvent,
    });
  }

  return errorResponse(404, "NOT_FOUND", "Route not found.");
}
