import type { IncomingMessage, ServerResponse } from "node:http";
import type {
  BrowseCatalogInput,
  BrowseCatalogOutput,
  CheckEffectivenessParams,
  CheckEffectivenessResponse,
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
  listTemplates(params?: ListTemplatesParams): Promise<TemplatesListResponse>;
  getTemplate(
    id: string,
    options?: GetTemplateOptions
  ): Promise<TemplateDetail>;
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

/**
 * Resolves the appropriate Canonical URI level (`document`, `article`, or `clause`)
 * from verification evidence items so article-level queries do not silently narrow to clause 2.
 */
export async function resolveCitationEffectivenessUri(
  evidence: ReadonlyArray<{ node_uri: string }>,
  citedArticle?: string
): Promise<string | undefined> {
  const firstUri = evidence[0]?.node_uri;
  if (!firstUri) {
    return undefined;
  }

  let parseCanonicalUri: DosLawSdkModule["parseCanonicalUri"] | undefined;
  try {
    const sdk = await loadDosLawSdk();
    parseCanonicalUri = sdk.parseCanonicalUri;
  } catch {
    return firstUri;
  }

  if (!citedArticle) {
    return parseCanonicalUri(firstUri)?.docUri ?? firstUri;
  }

  const artMatch = /Điều\s+(\d+[a-zđ]?)/iu.exec(citedArticle);
  const clauseMatch = /Khoản\s+(\d+[a-zđ]?)/iu.exec(citedArticle);
  const wantedArt = artMatch?.[1]?.toLowerCase();
  const wantedClause = clauseMatch?.[1]?.toLowerCase();

  let selectedUri = firstUri;
  if (wantedArt) {
    for (const item of evidence) {
      const parsed = parseCanonicalUri(item.node_uri);
      if (!parsed) continue;
      const artSeg = parsed.segments.find((s) => s.prefix === "art");
      if (artSeg?.id !== wantedArt) continue;
      if (wantedClause) {
        const clSeg = parsed.segments.find((s) => s.prefix === "cl");
        if (clSeg?.id === wantedClause) {
          selectedUri = item.node_uri;
          break;
        }
      } else {
        selectedUri = item.node_uri;
        break;
      }
    }
  }

  const parsedSelected = parseCanonicalUri(selectedUri);
  if (!parsedSelected) {
    return selectedUri;
  }

  if (!wantedClause && wantedArt) {
    const artIdx = parsedSelected.segments.findIndex(
      (s) => s.prefix === "art"
    );
    if (artIdx >= 0) {
      const prefixSegs = parsedSelected.segments
        .slice(0, artIdx + 1)
        .map((s) => `${s.prefix}-${s.id}`)
        .join("/");
      return `${parsedSelected.docUri}/${prefixSegs}`;
    }
  }

  return parsedSelected.raw;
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
