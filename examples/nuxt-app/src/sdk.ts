import type {
  BrowseCatalogInput,
  BrowseCatalogOutput,
  CheckBusinessRiskRequest,
  CheckBusinessRiskResponse,
  CheckEffectivenessParams,
  CheckEffectivenessResponse,
  CheckInvoiceVendorRiskRequest,
  CheckInvoiceVendorRiskResponse,
  DosLawClient,
  DosLawClientOptions,
  DownloadTemplateDocxResult,
  EvidencePack,
  GetTemplateOptions,
  ListTemplatesParams,
  SearchLawsParams,
  TemplateDetail,
  TemplatesListResponse,
} from "@dos.ai/law";

export type DosLawSdkModule = typeof import("@dos.ai/law");

export interface LawAppClient {
  searchLaws(params: SearchLawsParams): Promise<EvidencePack>;
  browseCatalog(params?: BrowseCatalogInput): Promise<BrowseCatalogOutput>;
  checkEffectiveness(
    params: CheckEffectivenessParams
  ): Promise<CheckEffectivenessResponse>;
  listTemplates(params?: ListTemplatesParams): Promise<TemplatesListResponse>;
  getTemplate(id: string, options?: GetTemplateOptions): Promise<TemplateDetail>;
  downloadTemplateDocx(id: string): Promise<DownloadTemplateDocxResult>;
  checkBusinessRisk(
    req: CheckBusinessRiskRequest
  ): Promise<CheckBusinessRiskResponse>;
  checkInvoiceVendorRisk(
    req: CheckInvoiceVendorRiskRequest
  ): Promise<CheckInvoiceVendorRiskResponse>;
}

export const DEFAULT_LAW_BASE_URL = "https://api.dos.ai/v1/law";
export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024; // 1 MiB
export const MAX_JSON_BODY_BYTES = 64 * 1024; // 64 KiB
export const CATALOG_QUERY_MAX_LENGTH = 160;

const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  "127.0.0.1",
  "localhost",
  "[::1]",
]);

let cachedSdkPromise: Promise<DosLawSdkModule> | undefined;

/**
 * Dynamically loads `@dos.ai/law`, falling back to the local workspace build inside `DOS/Luat`.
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
 * Validates the upstream DOS Legal API base URL.
 * Allows `https://` URLs or strict loopback `http://` URLs (`127.0.0.1`, `localhost`, `[::1]`)
 * with no embedded credentials or control characters.
 */
export function validateLawBaseUrl(rawUrl?: string): string {
  if (rawUrl === undefined || rawUrl.trim() === "") {
    return DEFAULT_LAW_BASE_URL;
  }
  if (ASCII_CONTROL_RE.test(rawUrl)) {
    throw new RangeError(
      "DOS_LAW_BASE_URL must not contain ASCII control characters."
    );
  }
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new RangeError("DOS_LAW_BASE_URL must be a valid URL.");
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new RangeError(
      "DOS_LAW_BASE_URL must not include embedded credentials."
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname.length === 0) {
    throw new RangeError("DOS_LAW_BASE_URL must include a hostname.");
  }

  if (parsed.protocol === "https:") {
    return parsed.toString().replace(/\/+$/, "");
  }

  if (parsed.protocol === "http:") {
    if (!LOOPBACK_HOSTS.has(hostname)) {
      throw new RangeError(
        "Plaintext http:// DOS_LAW_BASE_URL is restricted strictly to loopback hosts (127.0.0.1, localhost, [::1])."
      );
    }
    return parsed.toString().replace(/\/+$/, "");
  }

  throw new RangeError(
    "DOS_LAW_BASE_URL must use https:// (or loopback http:// for local testing)."
  );
}

/**
 * Redacts DOS API keys (`dos_sk_...`), `Authorization`, and `X-API-Key` values from strings.
 */
export function redactSecrets(input: string): string {
  return input
    .replace(/\bdos_(?:sk|pk)_[A-Za-z0-9_-]+/g, "[REDACTED_DOS_KEY]")
    .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/-]+=*/gi, "$1 [REDACTED]")
    .replace(
      /("(?:authorization|x-api-key)"\s*:\s*)"[^"]*"/gi,
      '$1"[REDACTED]"'
    )
    .replace(
      /\b(Authorization|X-API-Key)\s*:\s*[^\r\n,;]+/gi,
      "$1: [REDACTED]"
    );
}

export class ServerConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ServerConfigError";
  }
}

/**
 * Instantiates a validated `DosLawClient` from `@dos.ai/law`.
 */
export async function createDosLawClient(
  options: DosLawClientOptions
): Promise<DosLawClient> {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) {
    throw new ServerConfigError(
      "Server-side DOS_API_KEY is missing or empty."
    );
  }
  let baseUrl: string;
  try {
    baseUrl = validateLawBaseUrl(options.baseUrl);
  } catch (err) {
    throw new ServerConfigError(
      err instanceof Error ? err.message : "Invalid DOS_LAW_BASE_URL."
    );
  }
  const sdk = await loadDosLawSdk();
  return new sdk.DosLawClient({
    ...options,
    apiKey,
    baseUrl,
  });
}
