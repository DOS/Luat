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

export interface LawApiClient {
  searchLaws(params: SearchLawsParams): Promise<EvidencePack>;
  browseCatalog(params?: BrowseCatalogInput): Promise<BrowseCatalogOutput>;
  checkEffectiveness(
    params: CheckEffectivenessParams
  ): Promise<CheckEffectivenessResponse>;
  listTemplates(params?: ListTemplatesParams): Promise<TemplatesListResponse>;
  getTemplate(id: string, options?: GetTemplateOptions): Promise<TemplateDetail>;
  downloadTemplateDocx?(id: string): Promise<DownloadTemplateDocxResult>;
  checkBusinessRisk(
    req: CheckBusinessRiskRequest
  ): Promise<CheckBusinessRiskResponse>;
  checkInvoiceVendorRisk(
    req: CheckInvoiceVendorRiskRequest
  ): Promise<CheckInvoiceVendorRiskResponse>;
}

export const DEFAULT_LAW_BASE_URL = "https://api.dos.ai/v1/law";
export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024; // 1 MiB
export const CATALOG_QUERY_MAX_LEN = 160;

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  "127.0.0.1",
  "localhost",
  "[::1]",
  "::1",
]);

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
 * Strictly validates `DOS_LAW_BASE_URL` to prevent credential exfiltration over
 * cleartext HTTP or SSRF against non-loopback hosts.
 *
 * Allows:
 * - `https://` URLs with a non-empty hostname and no embedded credentials
 * - `http://127.0.0.1`, `http://localhost`, `http://[::1]` for local testing/dev
 */
export function validateLawBaseUrl(rawUrl?: string): string {
  const candidate = (rawUrl ?? DEFAULT_LAW_BASE_URL).trim();
  if (candidate.length === 0) {
    return DEFAULT_LAW_BASE_URL;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new RangeError(
      "DOS_LAW_BASE_URL must be a valid https:// URL or loopback http:// URL."
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new RangeError(
      "DOS_LAW_BASE_URL must not contain embedded username or password credentials."
    );
  }

  if (parsed.hostname.length === 0) {
    throw new RangeError("DOS_LAW_BASE_URL must specify a valid hostname.");
  }

  const normalizedHost = parsed.hostname.toLowerCase();
  if (parsed.search !== "" || parsed.hash !== "") {
    throw new RangeError(
      "DOS_LAW_BASE_URL must not contain query parameters or hash fragments."
    );
  }

  const normalizedUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  if (parsed.protocol === "https:") {
    return normalizedUrl;
  }

  if (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(normalizedHost)) {
    return normalizedUrl;
  }

  throw new RangeError(
    "DOS_LAW_BASE_URL must use https:// (http:// is allowed only for loopback 127.0.0.1, localhost, or [::1])."
  );
}

/**
 * Redacts DOS API keys (`dos_sk_...`), `Bearer` tokens, `Authorization`,
 * and `X-API-Key` header values from error messages and log strings.
 */
export function redactSecrets(input: string): string {
  return input
    .replace(/\bdos_sk_[A-Za-z0-9._-]{4,}/gi, "[REDACTED_DOS_API_KEY]")
    .replace(
      /("?)(authorization|x-api-key)\1\s*[:=]\s*("?)(?:(?:bearer|basic|token)\s+)?[^\s,;'"}\]]+\3/gi,
      "$2: [REDACTED]"
    )
    .replace(
      /\b(Bearer|Basic)\s+(?!\[REDACTED\])[A-Za-z0-9._~+/-]+=*/gi,
      "$1 [REDACTED]"
    );
}

/**
 * Instantiates `DosLawClient` from `@dos.ai/law` after enforcing strict URL validation.
 */
export async function createDosLawClient(
  options: DosLawClientOptions
): Promise<DosLawClient> {
  const safeBaseUrl = validateLawBaseUrl(options.baseUrl);
  const sdk = await loadDosLawSdk();
  return new sdk.DosLawClient({
    ...options,
    baseUrl: safeBaseUrl,
  });
}

/**
 * Checks whether a document URI or number refers to an editorial consolidated
 * document (Văn bản hợp nhất — VBHN) using `@dos.ai/law`.
 */
export async function checkIsConsolidatedLegalDocRef(
  docUri?: string | null,
  docNumber?: string | null
): Promise<boolean> {
  const sdk = await loadDosLawSdk();
  return sdk.isConsolidatedLegalDocRef(docUri, docNumber);
}
