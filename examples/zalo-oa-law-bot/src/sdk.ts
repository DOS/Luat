import type { IncomingMessage, ServerResponse } from "node:http";
import type {
  BrowseCatalogInput,
  BrowseCatalogOutput,
  CaseLawPrecedentDetail,
  CaseLawSearchInput,
  CaseLawSearchOutput,
  CheckBusinessRiskRequest,
  CheckBusinessRiskResponse,
  CheckEffectivenessParams,
  CheckEffectivenessResponse,
  CheckInvoiceVendorRiskRequest,
  CheckInvoiceVendorRiskResponse,
  DosLawClient,
  DosLawClientOptions,
  EvidencePack,
  GetProcedureOptions,
  GetTemplateOptions,
  HsCodeDetail,
  HsCodeSearchQuery,
  HsCodeSearchResponse,
  HsTariffCalculateRequest,
  HsTariffCalculateResponse,
  HsTariffRegime,
  ListTemplatesParams,
  ProcedureDetail,
  SearchLawsParams,
  SearchProceduresParams,
  SearchProceduresResponse,
  TemplateDetail,
  TemplatesListResponse,
  VerifyCitationParams,
  VerifyCitationResponse,
} from "@dos.ai/law";

export type DosLawSdkModule = typeof import("@dos.ai/law");

export interface LawApiClient {
  searchLaws(params: SearchLawsParams): Promise<EvidencePack>;
  browseCatalog(params?: BrowseCatalogInput): Promise<BrowseCatalogOutput>;
  checkEffectiveness(
    params: CheckEffectivenessParams
  ): Promise<CheckEffectivenessResponse>;
  verifyCitation(params: VerifyCitationParams): Promise<VerifyCitationResponse>;
  searchCaseLawPrecedents(
    input?: CaseLawSearchInput
  ): Promise<CaseLawSearchOutput>;
  getCaseLawPrecedent(slug: string): Promise<CaseLawPrecedentDetail>;
  checkBusinessRisk(
    req: CheckBusinessRiskRequest
  ): Promise<CheckBusinessRiskResponse>;
  checkInvoiceVendorRisk(
    req: CheckInvoiceVendorRiskRequest
  ): Promise<CheckInvoiceVendorRiskResponse>;
  listTemplates(params?: ListTemplatesParams): Promise<TemplatesListResponse>;
  getTemplate(id: string, options?: GetTemplateOptions): Promise<TemplateDetail>;
  searchHsCodes(query?: HsCodeSearchQuery): Promise<HsCodeSearchResponse>;
  getHsCodeDetail(
    code: string,
    options?: { regime?: HsTariffRegime; as_of?: string }
  ): Promise<HsCodeDetail>;
  calculateHsTariff(
    request: HsTariffCalculateRequest
  ): Promise<HsTariffCalculateResponse>;
  searchProcedures(
    params?: SearchProceduresParams
  ): Promise<SearchProceduresResponse>;
  getProcedure(
    codeOrSlug: string,
    options?: GetProcedureOptions
  ): Promise<ProcedureDetail>;
}

export const DEFAULT_LAW_BASE_URL = "https://api.dos.ai/v1/law";
export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024; // 1 MiB

let cachedSdkPromise: Promise<DosLawSdkModule> | undefined;

/**
 * Loads `@dos.ai/law`, falling back to the local workspace build inside `DOS/Luat`.
 */
export function loadDosLawSdk(): Promise<DosLawSdkModule> {
  if (cachedSdkPromise) {
    return cachedSdkPromise;
  }

  cachedSdkPromise = (async () => {
    try {
      return await import("@dos.ai/law");
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "ERR_MODULE_NOT_FOUND") {
        throw err;
      }

      const candidates = [
        new URL("../../../sdks/typescript/dist/index.js", import.meta.url).href,
        new URL("../../../../sdks/typescript/dist/index.js", import.meta.url)
          .href,
      ];
      for (const candidateUrl of candidates) {
        try {
          return (await import(candidateUrl)) as DosLawSdkModule;
        } catch {
          // Try next local workspace path
        }
      }
      throw err;
    }
  })().catch((err) => {
    cachedSdkPromise = undefined;
    throw err;
  });

  return cachedSdkPromise;
}

/**
 * Instantiates `DosLawClient` from `@dos.ai/law` with workspace fallback.
 */
export async function createDosLawClient(
  options: DosLawClientOptions
): Promise<DosLawClient> {
  const sdk = await loadDosLawSdk();
  return new sdk.DosLawClient(options);
}

/**
 * Resolves a node URI (e.g. `vn/nd/2020/123-nd-cp/art-10/cl-2`) to its document URI
 * (`vn/nd/2020/123-nd-cp`) using `@dos.ai/law`'s canonical parser.
 */
export async function resolveDocumentUri(nodeUri: string): Promise<string> {
  try {
    const sdk = await loadDosLawSdk();
    return sdk.parseCanonicalUri(nodeUri)?.docUri ?? nodeUri;
  } catch {
    return nodeUri;
  }
}

const FALLBACK_CASE_LAW_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FALLBACK_VIETNAM_TAX_CODE_RE = /^(?:[0-9]{10}(?:-[0-9]{3})?|[0-9]{12})$/;

/**
 * Validates whether `slug` is a valid case-law precedent slug using `@dos.ai/law`'s
 * `isValidCaseLawSlug`, with an equivalent fallback if the SDK cannot be loaded.
 */
export async function checkIsValidCaseLawSlug(slug: string): Promise<boolean> {
  const trimmed = slug.trim();
  try {
    const sdk = await loadDosLawSdk();
    return sdk.isValidCaseLawSlug(trimmed);
  } catch {
    return (
      trimmed.length >= 1 &&
      trimmed.length <= 160 &&
      FALLBACK_CASE_LAW_SLUG_RE.test(trimmed)
    );
  }
}

/**
 * Validates whether `code` is a syntactically valid Vietnamese tax code (10-digit enterprise,
 * 10-3 branch, or 12-digit CCCD household) using `@dos.ai/law`'s `isValidTaxCode`.
 */
export async function checkIsValidTaxCode(code: string): Promise<boolean> {
  const trimmed = code.trim();
  try {
    const sdk = await loadDosLawSdk();
    return sdk.isValidTaxCode(trimmed);
  } catch {
    return FALLBACK_VIETNAM_TAX_CODE_RE.test(trimmed);
  }
}

/**
 * Records a key in a bounded `Set` using FIFO eviction when `maxEntries` is reached.
 */
export function recordBoundedSeen(
  seen: Set<string>,
  key: string,
  maxEntries: number = 10_000
): void {
  if (!seen.has(key) && seen.size >= maxEntries) {
    const oldest = seen.values().next().value;
    if (oldest !== undefined) {
      seen.delete(oldest);
    }
  }
  seen.add(key);
}

/**
 * Parses `req.url` safely without throwing `ERR_INVALID_URL` on malformed request targets.
 */
export function parseRequestUrl(rawUrl: string | undefined): URL | null {
  try {
    return new URL(rawUrl ?? "/", "http://127.0.0.1");
  } catch {
    return null;
  }
}

export class PayloadTooLargeError extends Error {
  constructor() {
    super("Request payload exceeds 1 MiB limit.");
    this.name = "PayloadTooLargeError";
  }
}

export class RequestStreamError extends Error {
  constructor() {
    super("Failed to read HTTP request stream.");
    this.name = "RequestStreamError";
  }
}

function drainOversizedRequest(req: IncomingMessage): void {
  req.resume();
  const timer = setTimeout(() => {
    if (!req.destroyed) {
      req.destroy();
    }
  }, 500);
  timer.unref();
  req.once("end", () => clearTimeout(timer));
  req.once("close", () => clearTimeout(timer));
}

/**
 * Reads an HTTP request body strictly capped at `maxBodyBytes` (default 1 MiB).
 */
export async function readRawBody(
  req: IncomingMessage,
  maxBodyBytes: number = MAX_WEBHOOK_BODY_BYTES
): Promise<Buffer> {
  const rawContentLength = req.headers["content-length"];
  if (typeof rawContentLength === "string" && /^\d+$/.test(rawContentLength)) {
    if (Number(rawContentLength) > maxBodyBytes) {
      drainOversizedRequest(req);
      throw new PayloadTooLargeError();
    }
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  try {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBodyBytes) {
        drainOversizedRequest(req);
        throw new PayloadTooLargeError();
      }
      chunks.push(buf);
    }
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      throw err;
    }
    throw new RequestStreamError();
  }

  return Buffer.concat(chunks);
}

/**
 * Writes a JSON HTTP response safely.
 */
export function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: Record<string, unknown>,
  extraHeaders?: Record<string, string>
): void {
  if (res.headersSent) {
    if (!res.writableEnded) {
      res.end();
    }
    return;
  }
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

/**
 * Extracts a single header value case-insensitively, rejecting duplicate array values.
 */
export function getSingleHeader(
  headers: Record<string, string | string[] | undefined>,
  targetName: string
): { ok: true; value: string | undefined } | { ok: false; reason: string } {
  const lower = targetName.toLowerCase();
  const values: string[] = [];
  for (const [key, val] of Object.entries(headers)) {
    if (key.toLowerCase() !== lower || val === undefined) {
      continue;
    }
    if (Array.isArray(val)) {
      values.push(...val);
    } else {
      values.push(val);
    }
  }
  if (values.length > 1) {
    return { ok: false, reason: `duplicate_${lower}_header` };
  }
  return { ok: true, value: values[0] };
}
