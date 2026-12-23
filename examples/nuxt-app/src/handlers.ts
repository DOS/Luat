import type {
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
  SearchProceduresParams,
  TemplateSourceFilter,
  TemplateStatusFilter,
  WebhookEvent,
} from "@dos.ai/law";
import {
  CATALOG_QUERY_MAX_LENGTH,
  createDosLawClient,
  HS_TARIFF_DISCLAIMER,
  loadDosLawSdk,
  MAX_JSON_BODY_BYTES,
  redactSecrets,
  ServerConfigError,
  TTHC_PROCEDURE_DISCLAIMER,
  type LawAppClient,
} from "./sdk.ts";
import { renderClientScript, renderHomePage } from "./ui.ts";
import {
  handleLegalWatchWebhook,
  PayloadTooLargeError,
  readBoundedRawBody,
  type LegalWatchWebhookMeta,
  type WebhookReplayCache,
} from "./webhook.ts";

export interface LawAppConfig {
  apiKey: string;
  baseUrl?: string;
  webhookSecret?: string;
  client?: LawAppClient;
  replayCache?: WebhookReplayCache;
  webhookToleranceSeconds?: number;
  maxWebhookBodyBytes?: number;
  nowSeconds?: () => number;
  onWebhookEvent?: (
    event: WebhookEvent,
    meta: LegalWatchWebhookMeta
  ) => void | Promise<void>;
}

const ISO_DATE_RE = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
const VALID_SOURCE_FILTERS: ReadonlySet<string> = new Set([
  "all",
  "curated_contract",
  "procedure",
  "appendix",
]);
const VALID_STATUS_FILTERS: ReadonlySet<string> = new Set([
  "all",
  "valid",
  "amended",
  "expired",
]);
const VALID_INVOICE_TYPES: ReadonlySet<string> = new Set([
  "vat_einvoice",
  "sales_einvoice",
  "pos_cash_register",
]);

const BASE_SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

const HTML_CSP =
  "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

function jsonResponse(
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...BASE_SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

function jsonError(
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
    {
      "cache-control": "no-store",
      ...extraHeaders,
    }
  );
}

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) {
    return false;
  }
  const parts = value.split("-").map((n) => Number.parseInt(n, 10));
  const y = parts[0]!;
  const m = parts[1]!;
  const d = parts[2]!;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d
  );
}

function parseOptionalInt(
  raw: string | null,
  fieldName: string,
  min: number,
  max: number
): { ok: true; value: number | undefined } | { ok: false; message: string } {
  if (raw === null || raw.trim() === "") {
    return { ok: true, value: undefined };
  }
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    return { ok: false, message: `'${fieldName}' must be an integer.` };
  }
  const num = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(num) || num < min || num > max) {
    return {
      ok: false,
      message: `'${fieldName}' must be an integer between ${min} and ${max}.`,
    };
  }
  return { ok: true, value: num };
}

function sanitizeDownloadFilename(raw: string | null, fallbackId: string): string {
  const safeFallback =
    fallbackId.replace(/[^A-Za-z0-9._-]+/g, "_") + ".docx";
  if (!raw) {
    return safeFallback;
  }
  const cleaned = raw.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "");
  return cleaned.length > 0 ? cleaned : safeFallback;
}

async function resolveClient(config: LawAppConfig): Promise<LawAppClient> {
  if (config.client) {
    return config.client;
  }
  return createDosLawClient({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
  });
}

function mapUpstreamError(err: unknown): Response {
  const status =
    typeof (err as { status?: unknown })?.status === "number"
      ? (err as { status: number }).status
      : undefined;
  const code =
    typeof (err as { code?: unknown })?.code === "string"
      ? (err as { code: string }).code
      : undefined;
  const retryAfter =
    typeof (err as { retryAfterSeconds?: unknown })?.retryAfterSeconds ===
    "number"
      ? (err as { retryAfterSeconds: number }).retryAfterSeconds
      : undefined;

  if (status === 401) {
    return jsonError(
      401,
      code ?? "UPSTREAM_UNAUTHORIZED",
      "Upstream DOS Legal API authentication failed. Verify server-side DOS_API_KEY configuration."
    );
  }
  if (status === 402) {
    return jsonError(
      402,
      code ?? "PAYMENT_REQUIRED",
      "DOS Legal API quota or billing plan is required for this request."
    );
  }
  if (status === 429) {
    return jsonError(
      429,
      code ?? "RATE_LIMITED",
      "DOS Legal API rate limit exceeded. Please retry later.",
      retryAfter !== undefined ? { "retry-after": String(retryAfter) } : undefined
    );
  }
  if (status === 503) {
    return jsonError(
      503,
      code ?? "SERVICE_UNAVAILABLE",
      "DOS Legal API is temporarily unavailable. Please retry shortly."
    );
  }
  if (status !== undefined && status >= 400 && status < 500) {
    const rawMsg =
      err instanceof Error ? err.message : `Upstream request failed (${status}).`;
    return jsonError(status, code ?? "UPSTREAM_CLIENT_ERROR", rawMsg);
  }
  if (err instanceof ServerConfigError) {
    return jsonError(
      503,
      "SERVER_MISCONFIGURED",
      "Server-side DOS Legal API configuration is missing or invalid."
    );
  }
  if (err instanceof RangeError) {
    return jsonError(400, "INVALID_PARAMETER", err.message);
  }
  return jsonError(
    502,
    code ?? "UPSTREAM_ERROR",
    "Failed to communicate with DOS Legal API."
  );
}

/**
 * Web-Standard `Request -> Response` handler implementing all 6 canonical server-side
 * `@dos.ai/law` routes plus the minimal XSS-safe preview UI (`GET /`).
 */
export async function handleLawRequest(
  req: Request,
  config: LawAppConfig
): Promise<Response> {
  let url: URL;
  try {
    url = new URL(req.url, "http://127.0.0.1");
  } catch {
    return jsonError(400, "INVALID_URL", "Malformed request URL.");
  }

  const pathname = url.pathname.replace(/\/+$/, "") || "/";

  // Healthcheck
  if (pathname === "/healthz" && req.method === "GET") {
    return jsonResponse(200, {
      ok: true,
      service: "nuxt-dos-law-app",
      version: "0.40.0",
    });
  }

  // Minimal server-rendered HTML UI
  if (pathname === "/" && req.method === "GET") {
    const q = url.searchParams.get("q") ?? "";
    const degraded = url.searchParams.get("degraded") === "true";
    const degradedWarning = url.searchParams.get("warning") ?? undefined;
    const sampleUri = url.searchParams.get("uri") ?? undefined;
    const sdk = await loadDosLawSdk();
    const isVbhn = sampleUri
      ? sdk.isConsolidatedLegalDocRef(sampleUri)
      : false;
    const html = renderHomePage({
      initialQuery: q,
      degraded,
      degradedWarning,
      isVbhn,
      sampleUri,
    });
    return new Response(html, {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": HTML_CSP,
        "cache-control": "no-store",
        ...BASE_SECURITY_HEADERS,
      },
    });
  }

  // Minimal client script for the preview UI (allows strict script-src 'self' CSP)
  if (pathname === "/app.js" && req.method === "GET") {
    return new Response(renderClientScript(), {
      status: 200,
      headers: {
        "content-type": "application/javascript; charset=utf-8",
        "cache-control": "no-store",
        ...BASE_SECURITY_HEADERS,
      },
    });
  }

  // Route 1: GET /api/law/search?q=&domain=&as_of=&limit=
  if (pathname === "/api/law/search") {
    if (req.method !== "GET") {
      return jsonError(405, "METHOD_NOT_ALLOWED", "Use GET for /api/law/search.");
    }
    const q = url.searchParams.get("q")?.trim() ?? "";
    if (q.length === 0) {
      return jsonError(
        400,
        "MISSING_QUERY",
        "Query parameter 'q' is required and must be non-empty."
      );
    }
    const domain = url.searchParams.get("domain")?.trim();
    const asOf = url.searchParams.get("as_of")?.trim();
    if (asOf && !isValidIsoDate(asOf)) {
      return jsonError(
        400,
        "INVALID_DATE",
        "Query parameter 'as_of' must be a valid YYYY-MM-DD date."
      );
    }
    const limitParsed = parseOptionalInt(
      url.searchParams.get("limit"),
      "limit",
      1,
      50
    );
    if (!limitParsed.ok) {
      return jsonError(400, "INVALID_LIMIT", limitParsed.message);
    }

    try {
      const sdk = await loadDosLawSdk();
      const client = await resolveClient(config);
      const pack = await client.searchLaws({
        query: q,
        ...(domain ? { domains: [domain] } : {}),
        ...(asOf ? { as_of_date: asOf } : {}),
        ...(limitParsed.value !== undefined ? { limit: limitParsed.value } : {}),
      });
      const citations = pack.evidence.map((item) => ({
        ...item,
        is_consolidated_vbhn: sdk.isConsolidatedLegalDocRef(
          item.node_uri,
          item.doc_number
        ),
      }));
      return jsonResponse(200, {
        ...pack,
        evidence: citations,
      });
    } catch (err) {
      return mapUpstreamError(err);
    }
  }

  // Route 2: GET /api/law/catalog?q=&domain=&limit=&offset=&page=
  if (pathname === "/api/law/catalog") {
    if (req.method !== "GET") {
      return jsonError(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/catalog."
      );
    }
    const rawQ = url.searchParams.get("q");
    let trimmedQ: string | undefined;
    if (rawQ !== null) {
      const candidate = rawQ.trim();
      // Reject trimmed q > 160 chars BEFORE any upstream HTTP call
      if (candidate.length > CATALOG_QUERY_MAX_LENGTH) {
        return jsonError(
          400,
          "CATALOG_QUERY_TOO_LONG",
          `Catalog query 'q' must be at most ${CATALOG_QUERY_MAX_LENGTH} characters after trimming.`
        );
      }
      if (candidate.length > 0) {
        trimmedQ = candidate;
      }
    }

    const limitParsed = parseOptionalInt(
      url.searchParams.get("limit"),
      "limit",
      1,
      100
    );
    if (!limitParsed.ok) {
      return jsonError(400, "INVALID_LIMIT", limitParsed.message);
    }
    const offsetParsed = parseOptionalInt(
      url.searchParams.get("offset"),
      "offset",
      0,
      100_000
    );
    if (!offsetParsed.ok) {
      return jsonError(400, "INVALID_OFFSET", offsetParsed.message);
    }
    const pageParsed = parseOptionalInt(
      url.searchParams.get("page"),
      "page",
      1,
      1000
    );
    if (!pageParsed.ok) {
      return jsonError(400, "INVALID_PAGE", pageParsed.message);
    }

    const effectiveLimit = limitParsed.value ?? 20;
    let effectivePage = pageParsed.value;
    if (effectivePage === undefined && offsetParsed.value !== undefined) {
      effectivePage = Math.floor(offsetParsed.value / effectiveLimit) + 1;
      if (effectivePage > 1000) {
        return jsonError(
          400,
          "INVALID_OFFSET",
          "Computed page from 'offset' and 'limit' exceeds maximum page 1000."
        );
      }
    }

    const domain = url.searchParams.get("domain")?.trim() || undefined;

    try {
      const sdk = await loadDosLawSdk();
      const client = await resolveClient(config);
      const output = await client.browseCatalog({
        ...(trimmedQ !== undefined ? { q: trimmedQ } : {}),
        ...(domain !== undefined ? { domain } : {}),
        ...(effectivePage !== undefined ? { page: effectivePage } : {}),
        ...(limitParsed.value !== undefined ? { limit: limitParsed.value } : {}),
      });
      const isDegraded = output.degraded === true;
      const items = output.items.map((item) => ({
        ...item,
        is_consolidated_vbhn: sdk.isConsolidatedLegalDocRef(
          item.doc_uri,
          item.doc_number
        ),
      }));
      return jsonResponse(
        200,
        {
          ...output,
          items,
          ...(isDegraded
            ? {
                warning:
                  "Catalog search is operating in degraded mode; results may be incomplete and must not be cached.",
              }
            : {}),
        },
        isDegraded ? { "cache-control": "no-store" } : undefined
      );
    } catch (err) {
      return mapUpstreamError(err);
    }
  }

  // Route 3: GET /api/law/effectiveness?uri=&as_of=
  if (pathname === "/api/law/effectiveness") {
    if (req.method !== "GET") {
      return jsonError(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/effectiveness."
      );
    }
    const uri = url.searchParams.get("uri")?.trim() ?? "";
    const sdk = await loadDosLawSdk();
    if (!uri || !sdk.isValidCanonicalUri(uri)) {
      return jsonError(
        400,
        "INVALID_URI",
        "Query parameter 'uri' must be a valid canonical Vietnamese ELI/AKN URI (e.g. vn/nd/2020/123-nd-cp/art-10)."
      );
    }

    const asOfParam = url.searchParams.get("as_of")?.trim();
    const asOf =
      asOfParam && asOfParam.length > 0
        ? asOfParam
        : new Date().toISOString().slice(0, 10);
    if (!isValidIsoDate(asOf)) {
      return jsonError(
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
      const isVbhn = sdk.isConsolidatedLegalDocRef(uri);
      return jsonResponse(200, {
        ...result,
        is_consolidated_vbhn: isVbhn,
        vbhn_editorial_badge: isVbhn
          ? {
              is_vbhn: true,
              label: "VBHN Editorial Reference",
              note: "Văn bản hợp nhất (consolidated text) is an editorial reference only; verify against original operative legal documents.",
            }
          : {
              is_vbhn: false,
            },
      });
    } catch (err) {
      return mapUpstreamError(err);
    }
  }

  // Route 4a: GET /api/law/templates?q=&category=&docx=&domain=&source_type=&status=&page=&limit=
  if (pathname === "/api/law/templates") {
    if (req.method !== "GET") {
      return jsonError(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/templates."
      );
    }
    const q = url.searchParams.get("q")?.trim() || undefined;
    const domain = url.searchParams.get("domain")?.trim() || undefined;
    const category = url.searchParams.get("category")?.trim() || undefined;
    const docxParam = url.searchParams.get("docx")?.trim().toLowerCase();
    const docxOnly = docxParam === "true" || docxParam === "1";

    const sourceTypeParam = url.searchParams.get("source_type")?.trim();
    if (sourceTypeParam && !VALID_SOURCE_FILTERS.has(sourceTypeParam)) {
      return jsonError(
        400,
        "INVALID_SOURCE_TYPE",
        "Query parameter 'source_type' must be one of: all, curated_contract, procedure, appendix."
      );
    }
    const statusParam = url.searchParams.get("status")?.trim();
    if (statusParam && !VALID_STATUS_FILTERS.has(statusParam)) {
      return jsonError(
        400,
        "INVALID_STATUS",
        "Query parameter 'status' must be one of: all, valid, amended, expired."
      );
    }
    const pageParsed = parseOptionalInt(
      url.searchParams.get("page"),
      "page",
      1,
      1000
    );
    if (!pageParsed.ok) {
      return jsonError(400, "INVALID_PAGE", pageParsed.message);
    }
    const limitParsed = parseOptionalInt(
      url.searchParams.get("limit"),
      "limit",
      1,
      100
    );
    if (!limitParsed.ok) {
      return jsonError(400, "INVALID_LIMIT", limitParsed.message);
    }

    try {
      const sdk = await loadDosLawSdk();
      const client = await resolveClient(config);
      const list = await client.listTemplates({
        ...(q !== undefined ? { q } : {}),
        ...(domain !== undefined
          ? { domain }
          : category !== undefined
            ? { domain: category }
            : {}),
        ...(sourceTypeParam
          ? { source_type: sourceTypeParam as TemplateSourceFilter }
          : {}),
        ...(statusParam ? { status: statusParam as TemplateStatusFilter } : {}),
        ...(pageParsed.value !== undefined ? { page: pageParsed.value } : {}),
        ...(limitParsed.value !== undefined ? { limit: limitParsed.value } : {}),
      });

      const enriched = list.items
        .map((item) => {
          const hasCuratedDocx =
            sdk.isValidCuratedTemplateId(item.id) &&
            typeof item.docx_download_path === "string" &&
            sdk.isValidDocxDownloadPath(item.docx_download_path);
          return {
            ...item,
            docx_export_url: hasCuratedDocx
              ? `/api/law/templates/${encodeURIComponent(item.id)}/docx`
              : null,
          };
        })
        .filter((item) => {
          if (
            category &&
            domain &&
            item.category &&
            item.category !== category
          ) {
            return false;
          }
          if (docxOnly) {
            return item.docx_export_url !== null || item.file_type === "docx";
          }
          return true;
        });

      return jsonResponse(200, {
        ...list,
        items: enriched,
      });
    } catch (err) {
      return mapUpstreamError(err);
    }
  }

  // Route 4b & 4c: GET /api/law/templates/:id and GET /api/law/templates/:id/docx
  if (pathname.startsWith("/api/law/templates/")) {
    if (req.method !== "GET") {
      return jsonError(
        405,
        "METHOD_NOT_ALLOWED",
        "Use GET for /api/law/templates/:id."
      );
    }
    const suffix = pathname.slice("/api/law/templates/".length);
    const parts = suffix.split("/");
    if (parts.length > 2 || !parts[0]) {
      return jsonError(404, "NOT_FOUND", "Template route not found.");
    }

    let templateId: string;
    try {
      templateId = decodeURIComponent(parts[0]).trim();
    } catch {
      return jsonError(400, "INVALID_TEMPLATE_ID", "Malformed template ID.");
    }

    const sdk = await loadDosLawSdk();

    // Subroute: GET /api/law/templates/:id/docx
    if (parts.length === 2) {
      if (parts[1] !== "docx") {
        return jsonError(404, "NOT_FOUND", "Template subroute not found.");
      }
      if (!sdk.isValidCuratedTemplateId(templateId)) {
        return jsonError(
          400,
          "INVALID_CURATED_TEMPLATE_ID",
          "DOCX export requires a valid curated template ID (curated:<slug>)."
        );
      }
      try {
        const client = await resolveClient(config);
        const docx = await client.downloadTemplateDocx(templateId);
        const safeFilename = sanitizeDownloadFilename(
          docx.filename,
          templateId
        );
        return new Response(Buffer.from(docx.bytes), {
          status: 200,
          headers: {
            "content-type": docx.contentType,
            "content-disposition": `attachment; filename="${safeFilename}"`,
            "cache-control": "no-store",
            ...BASE_SECURITY_HEADERS,
          },
        });
      } catch (err) {
        return mapUpstreamError(err);
      }
    }

    // Detail: GET /api/law/templates/:id
    if (!sdk.isValidTemplateId(templateId)) {
      return jsonError(
        400,
        "INVALID_TEMPLATE_ID",
        "Invalid legal template identifier."
      );
    }

    const asOf = url.searchParams.get("as_of")?.trim();
    if (asOf && !isValidIsoDate(asOf)) {
      return jsonError(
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
      const hasCuratedDocx =
        sdk.isValidCuratedTemplateId(detail.id) &&
        typeof detail.docx_download_path === "string" &&
        sdk.isValidDocxDownloadPath(detail.docx_download_path);
      return jsonResponse(200, {
        ...detail,
        docx_export_url: hasCuratedDocx
          ? `/api/law/templates/${encodeURIComponent(detail.id)}/docx`
          : null,
      });
    } catch (err) {
      return mapUpstreamError(err);
    }
  }

  // Route 5: POST /api/law/risk
  if (pathname === "/api/law/risk") {
    if (req.method !== "POST") {
      return jsonError(405, "METHOD_NOT_ALLOWED", "Use POST for /api/law/risk.");
    }

    let rawBody: Uint8Array;
    try {
      rawBody = await readBoundedRawBody(req, MAX_JSON_BODY_BYTES);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        return jsonError(
          413,
          "PAYLOAD_TOO_LARGE",
          `Request body exceeds ${MAX_JSON_BODY_BYTES} byte limit.`
        );
      }
      return jsonError(
        400,
        "INVALID_REQUEST_BODY",
        "Failed to read request body."
      );
    }

    let body: Record<string, unknown>;
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(rawBody);
      const parsed: unknown = JSON.parse(text);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        return jsonError(
          400,
          "INVALID_JSON",
          "Request body must be a JSON object."
        );
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return jsonError(
        400,
        "INVALID_JSON",
        "Request body must be valid UTF-8 JSON."
      );
    }

    const sdk = await loadDosLawSdk();
    const rawTaxCode = body["tax_code"];
    if (typeof rawTaxCode !== "string" || !sdk.isValidTaxCode(rawTaxCode)) {
      return jsonError(
        400,
        "INVALID_TAX_CODE",
        "Field 'tax_code' must be a valid Vietnamese MST (10-digit, 10-3 branch, or 12-digit CCCD)."
      );
    }
    const taxCode = sdk.normalizeTaxCode(rawTaxCode);

    const rawInvoiceDate = body["invoice_date"];
    if (rawInvoiceDate !== undefined && rawInvoiceDate !== null && rawInvoiceDate !== "") {
      if (typeof rawInvoiceDate !== "string" || !isValidIsoDate(rawInvoiceDate.trim())) {
        return jsonError(
          400,
          "INVALID_INVOICE_DATE",
          "Field 'invoice_date' must be a valid YYYY-MM-DD date."
        );
      }
      const invoiceReq: CheckInvoiceVendorRiskRequest = {
        tax_code: taxCode,
        invoice_date: rawInvoiceDate.trim(),
      };
      if (body["invoice_amount_vnd"] !== undefined) {
        if (
          typeof body["invoice_amount_vnd"] !== "number" ||
          !Number.isFinite(body["invoice_amount_vnd"]) ||
          body["invoice_amount_vnd"] < 0
        ) {
          return jsonError(
            400,
            "INVALID_AMOUNT",
            "Field 'invoice_amount_vnd' must be a non-negative finite number."
          );
        }
        invoiceReq.invoice_amount_vnd = body["invoice_amount_vnd"];
      }
      if (body["same_day_total_vnd"] !== undefined) {
        if (
          typeof body["same_day_total_vnd"] !== "number" ||
          !Number.isFinite(body["same_day_total_vnd"]) ||
          body["same_day_total_vnd"] < 0
        ) {
          return jsonError(
            400,
            "INVALID_AMOUNT",
            "Field 'same_day_total_vnd' must be a non-negative finite number."
          );
        }
        invoiceReq.same_day_total_vnd = body["same_day_total_vnd"];
      }
      if (body["invoice_type"] !== undefined) {
        if (
          typeof body["invoice_type"] !== "string" ||
          !VALID_INVOICE_TYPES.has(body["invoice_type"])
        ) {
          return jsonError(
            400,
            "INVALID_INVOICE_TYPE",
            "Field 'invoice_type' must be one of: vat_einvoice, sales_einvoice, pos_cash_register."
          );
        }
        invoiceReq.invoice_type = body["invoice_type"] as InvoiceType;
      }

      try {
        const client = await resolveClient(config);
        const result = await client.checkInvoiceVendorRisk(invoiceReq);
        return jsonResponse(200, result, { "cache-control": "no-store" });
      } catch (err) {
        return mapUpstreamError(err);
      }
    }

    const businessReq: CheckBusinessRiskRequest = {
      tax_code: taxCode,
      ...(typeof body["include_industries"] === "boolean"
        ? { include_industries: body["include_industries"] }
        : {}),
      ...(typeof body["include_fuzzy_matches"] === "boolean"
        ? { include_fuzzy_matches: body["include_fuzzy_matches"] }
        : {}),
      ...(typeof body["force_refresh"] === "boolean"
        ? { force_refresh: body["force_refresh"] }
        : {}),
    };

    try {
      const client = await resolveClient(config);
      const result = await client.checkBusinessRisk(businessReq);
      return jsonResponse(200, result, { "cache-control": "no-store" });
    } catch (err) {
      return mapUpstreamError(err);
    }
  }

  // Route 7: GET /api/law/hs-codes
  if (pathname === "/api/law/hs-codes") {
    if (req.method.toUpperCase() !== "GET") {
      return jsonError(405, "METHOD_NOT_ALLOWED", "Use GET for /api/law/hs-codes.");
    }
    const sdk = await loadDosLawSdk();
    const validRegimes = new Set<string>(sdk.HS_TARIFF_REGIMES);
    const validLevels = new Set<number>(sdk.HS_CODE_LEVELS);

    const rawQ = url.searchParams.get("q");
    let q: string | undefined;
    if (rawQ !== null && rawQ.trim().length > 0) {
      const trimmed = rawQ.trim();
      if (trimmed.length > 200) {
        return jsonError(400, "INVALID_QUERY", "Query parameter 'q' must be 1..200 characters.");
      }
      q = trimmed;
    }

    const rawChapter = url.searchParams.get("chapter")?.trim();
    let chapter: string | undefined;
    if (rawChapter && rawChapter.length > 0) {
      if (!sdk.isValidHsChapter(rawChapter)) {
        return jsonError(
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
      const parsedLevel = parseOptionalInt(rawLevel, "level", 2, 8);
      if (!parsedLevel.ok || parsedLevel.value === undefined || !validLevels.has(parsedLevel.value)) {
        return jsonError(400, "INVALID_HS_LEVEL", "Query parameter 'level' must be 2, 4, 6, or 8.");
      }
      level = parsedLevel.value as HsCodeLevel;
    }

    const rawRegime = url.searchParams.get("regime")?.trim();
    let regime: HsTariffRegime | undefined;
    if (rawRegime && rawRegime.length > 0) {
      const norm = rawRegime.toUpperCase();
      if (!validRegimes.has(norm)) {
        return jsonError(
          400,
          "INVALID_TARIFF_REGIME",
          "Query parameter 'regime' must be a supported HS tariff regime."
        );
      }
      regime = norm as HsTariffRegime;
    }

    const asOf = url.searchParams.get("as_of")?.trim();
    if (asOf && !isValidIsoDate(asOf)) {
      return jsonError(400, "INVALID_DATE", "Query parameter 'as_of' must be a valid YYYY-MM-DD date.");
    }

    const pageParsed = parseOptionalInt(url.searchParams.get("page"), "page", 1, 200);
    if (!pageParsed.ok) return jsonError(400, "INVALID_PAGE", pageParsed.message);
    const limitParsed = parseOptionalInt(url.searchParams.get("limit"), "limit", 1, 50);
    if (!limitParsed.ok) return jsonError(400, "INVALID_LIMIT", limitParsed.message);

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
          return { ...item, source_url: sdk.isSafeHsSourceUrl(rawSource) ? rawSource.trim() : null };
        }
        return item;
      });
      return jsonResponse(200, { ...result, items, disclaimer: HS_TARIFF_DISCLAIMER });
    } catch (err) {
      return mapUpstreamError(err);
    }
  }

  // Route 8: POST /api/law/hs-codes/calculate
  if (pathname === "/api/law/hs-codes/calculate") {
    if (req.method.toUpperCase() !== "POST") {
      return jsonError(405, "METHOD_NOT_ALLOWED", "Use POST for /api/law/hs-codes/calculate.");
    }
    let rawBody: Uint8Array;
    try {
      rawBody = await readBoundedRawBody(req, MAX_JSON_BODY_BYTES);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        return jsonError(
          413,
          "PAYLOAD_TOO_LARGE",
          `Request body exceeds ${MAX_JSON_BODY_BYTES} byte limit.`
        );
      }
      return jsonError(400, "INVALID_REQUEST_BODY", "Failed to read request body.");
    }

    let body: Record<string, unknown>;
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(rawBody);
      const parsed: unknown = JSON.parse(text);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        return jsonError(400, "INVALID_JSON", "Request body must be a JSON object.");
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return jsonError(400, "INVALID_JSON", "Request body must be valid UTF-8 JSON.");
    }

    const sdk = await loadDosLawSdk();
    const validRegimes = new Set<string>(sdk.HS_TARIFF_REGIMES);
    const validCurrencies = new Set<string>(sdk.HS_TARIFF_CURRENCIES);

    const rawHs = typeof body["hs_code"] === "string" ? body["hs_code"].trim() : "";
    const normalizedHs = rawHs ? sdk.normalizeHsCodeInput(rawHs) : null;
    if (!normalizedHs) {
      return jsonError(400, "INVALID_HS_CODE", "Field 'hs_code' must be a valid 2-, 4-, 6-, or 8-digit HS code.");
    }

    const cifValue = body["cif_value"];
    if (typeof cifValue !== "number" || !Number.isFinite(cifValue) || cifValue <= 0 || cifValue > 1e15) {
      return jsonError(400, "INVALID_CIF_VALUE", "Field 'cif_value' must be a finite positive number <= 1e15.");
    }

    let currency: HsTariffCurrency | undefined;
    if (body["currency"] !== undefined) {
      if (typeof body["currency"] !== "string" || !validCurrencies.has(body["currency"].trim().toUpperCase())) {
        return jsonError(400, "INVALID_CURRENCY", "Field 'currency' must be 'VND' or 'USD'.");
      }
      currency = body["currency"].trim().toUpperCase() as HsTariffCurrency;
    }

    let exchangeRateVnd: number | undefined;
    if (body["exchange_rate_vnd"] !== undefined && body["exchange_rate_vnd"] !== null) {
      const rate = body["exchange_rate_vnd"];
      if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0 || rate > 1e9) {
        return jsonError(400, "INVALID_EXCHANGE_RATE", "Field 'exchange_rate_vnd' must be a finite positive number <= 1e9.");
      }
      exchangeRateVnd = rate;
    }
    if (currency === "USD" && exchangeRateVnd === undefined) {
      return jsonError(400, "INVALID_EXCHANGE_RATE", "Field 'exchange_rate_vnd' is required when currency is 'USD'.");
    }

    let regime: HsTariffRegime | undefined;
    if (body["regime"] !== undefined) {
      if (typeof body["regime"] !== "string" || !validRegimes.has(body["regime"].trim().toUpperCase())) {
        return jsonError(400, "INVALID_TARIFF_REGIME", "Field 'regime' must be a supported HS tariff regime.");
      }
      regime = body["regime"].trim().toUpperCase() as HsTariffRegime;
    }

    let vatRatePct: number | undefined;
    if (body["vat_rate_pct"] !== undefined && body["vat_rate_pct"] !== null) {
      const vat = body["vat_rate_pct"];
      if (typeof vat !== "number" || !Number.isFinite(vat) || vat < 0 || vat > 100) {
        return jsonError(400, "INVALID_VAT_RATE", "Field 'vat_rate_pct' must be between 0 and 100.");
      }
      vatRatePct = vat;
    }

    let sctRatePct: number | undefined;
    if (body["sct_rate_pct"] !== undefined && body["sct_rate_pct"] !== null) {
      const sct = body["sct_rate_pct"];
      if (typeof sct !== "number" || !Number.isFinite(sct) || sct < 0 || sct > 500) {
        return jsonError(400, "INVALID_SCT_RATE", "Field 'sct_rate_pct' must be between 0 and 500.");
      }
      sctRatePct = sct;
    }

    let asOf: string | undefined;
    if (body["as_of"] !== undefined && body["as_of"] !== null && body["as_of"] !== "") {
      if (typeof body["as_of"] !== "string" || !isValidIsoDate(body["as_of"].trim())) {
        return jsonError(400, "INVALID_DATE", "Field 'as_of' must be a valid YYYY-MM-DD date.");
      }
      asOf = body["as_of"].trim();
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
        { "cache-control": "no-store" }
      );
    } catch (err) {
      return mapUpstreamError(err);
    }
  }

  // Route 9: GET /api/law/procedures
  if (pathname === "/api/law/procedures") {
    if (req.method.toUpperCase() !== "GET") {
      return jsonError(405, "METHOD_NOT_ALLOWED", "Use GET for /api/law/procedures.");
    }
    const sdk = await loadDosLawSdk();
    const validLevels = new Set<string>(sdk.PROCEDURE_LEVELS);

    const rawQ = url.searchParams.get("q");
    let q: string | undefined;
    if (rawQ !== null && rawQ.trim().length > 0) {
      const trimmed = rawQ.trim();
      if (trimmed.length > 200) {
        return jsonError(400, "INVALID_QUERY", "Query parameter 'q' must be 1..200 characters.");
      }
      q = trimmed;
    }

    const rawLevel = url.searchParams.get("level")?.trim();
    let level: ProcedureLevel | undefined;
    if (rawLevel && rawLevel.length > 0) {
      if (!validLevels.has(rawLevel)) {
        return jsonError(400, "INVALID_PROCEDURE_LEVEL", "Query parameter 'level' must be ministry, province, or ward.");
      }
      level = rawLevel as ProcedureLevel;
    }

    const rawAgency = url.searchParams.get("agency_code")?.trim();
    let agencyCode: string | undefined;
    if (rawAgency && rawAgency.length > 0) {
      if (rawAgency.length > 64) {
        return jsonError(400, "INVALID_AGENCY_CODE", "Query parameter 'agency_code' must be at most 64 characters.");
      }
      agencyCode = rawAgency;
    }

    const rawCategory = url.searchParams.get("category")?.trim();
    let category: string | undefined;
    if (rawCategory && rawCategory.length > 0) {
      if (rawCategory.length > 200) {
        return jsonError(400, "INVALID_CATEGORY", "Query parameter 'category' must be at most 200 characters.");
      }
      category = rawCategory;
    }

    const rawFullProcess = url.searchParams.get("full_process")?.trim().toLowerCase();
    let fullProcess: boolean | undefined;
    if (rawFullProcess !== undefined && rawFullProcess.length > 0) {
      if (rawFullProcess === "true" || rawFullProcess === "1") fullProcess = true;
      else if (rawFullProcess === "false" || rawFullProcess === "0") fullProcess = false;
      else return jsonError(400, "INVALID_FULL_PROCESS", "Query parameter 'full_process' must be a boolean.");
    }

    const pageParsed = parseOptionalInt(url.searchParams.get("page"), "page", 1, 1000);
    if (!pageParsed.ok) return jsonError(400, "INVALID_PAGE", pageParsed.message);
    const pageSizeParsed = parseOptionalInt(
      url.searchParams.get("page_size") ?? url.searchParams.get("limit"),
      "page_size",
      1,
      50
    );
    if (!pageSizeParsed.ok) return jsonError(400, "INVALID_PAGE_SIZE", pageSizeParsed.message);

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
      return jsonResponse(200, { ...result, items, disclaimer: TTHC_PROCEDURE_DISCLAIMER });
    } catch (err) {
      return mapUpstreamError(err);
    }
  }

  // Route 10: GET /api/law/procedures/:codeOrSlug
  if (pathname.startsWith("/api/law/procedures/")) {
    if (req.method.toUpperCase() !== "GET") {
      return jsonError(405, "METHOD_NOT_ALLOWED", "Use GET for /api/law/procedures/:codeOrSlug.");
    }
    const rawSegment = pathname.slice("/api/law/procedures/".length);
    if (rawSegment.includes("/")) {
      return jsonError(400, "INVALID_PROCEDURE_CODE", "Procedure codeOrSlug must not contain path separators.");
    }
    let decodedCodeOrSlug: string;
    try {
      decodedCodeOrSlug = decodeURIComponent(rawSegment);
    } catch {
      return jsonError(400, "INVALID_PROCEDURE_CODE", "Malformed procedure codeOrSlug.");
    }
    const sdk = await loadDosLawSdk();
    if (!sdk.isValidProcedureCodeOrSlug(decodedCodeOrSlug)) {
      return jsonError(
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
      return jsonError(400, "INVALID_DATE", "Query parameter 'as_of_date' must be a valid YYYY-MM-DD date.");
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

  // Route 6: POST /api/law/webhooks/legal-watch
  if (pathname === "/api/law/webhooks/legal-watch") {
    return handleLegalWatchWebhook(req, {
      webhookSecret: config.webhookSecret,
      replayCache: config.replayCache,
      toleranceSeconds: config.webhookToleranceSeconds,
      maxBodyBytes: config.maxWebhookBodyBytes,
      nowSeconds: config.nowSeconds,
      onEvent: config.onWebhookEvent,
    });
  }

  return jsonError(404, "NOT_FOUND", `Route not found: ${pathname}`);
}
