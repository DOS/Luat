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
  downloadTemplateDocx(id: string): Promise<DownloadTemplateDocxResult>;
  checkBusinessRisk(
    req: CheckBusinessRiskRequest
  ): Promise<CheckBusinessRiskResponse>;
  checkInvoiceVendorRisk(
    req: CheckInvoiceVendorRiskRequest
  ): Promise<CheckInvoiceVendorRiskResponse>;
}

export const DEFAULT_LAW_BASE_URL = "https://api.dos.ai/v1/law";
export const CATALOG_QUERY_MAX_LEN = 160;

const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set([
  "127.0.0.1",
  "localhost",
  "[::1]",
  "::1",
]);

const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const DOS_KEY_RE = /\bdos_sk_[A-Za-z0-9_-]{4,}/g;
const BEARER_RE = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi;
const AUTH_HEADER_RE = /\b(Authorization)\s*[:=]\s*[^\r\n,;]+/gi;
const API_KEY_HEADER_RE = /\b(X-API-Key)\s*[:=]\s*[^\r\n,;]+/gi;

export class InvalidBaseUrlError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "InvalidBaseUrlError";
  }
}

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
          // Try next workspace candidate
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
 * Allows `https://` for remote endpoints, or `http://` strictly on exact loopback hosts
 * (`127.0.0.1`, `localhost`, `[::1]`) without embedded credentials or control characters.
 */
export function validateLawBaseUrl(rawUrl: string): string {
  if (typeof rawUrl !== "string" || ASCII_CONTROL_RE.test(rawUrl)) {
    throw new InvalidBaseUrlError("DOS_LAW_BASE_URL must be a valid URL string.");
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || /\s/.test(trimmed)) {
    throw new InvalidBaseUrlError(
      "DOS_LAW_BASE_URL must not be empty or contain spaces."
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new InvalidBaseUrlError(
      "DOS_LAW_BASE_URL is not a syntactically valid URL."
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new InvalidBaseUrlError(
      "DOS_LAW_BASE_URL must not contain embedded credentials."
    );
  }

  if (parsed.hostname.length === 0) {
    throw new InvalidBaseUrlError("DOS_LAW_BASE_URL must include a hostname.");
  }

  const protocol = parsed.protocol.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();

  if (protocol === "https:") {
    return parsed.toString().replace(/\/+$/, "");
  }

  if (protocol === "http:") {
    if (!LOOPBACK_HOSTNAMES.has(hostname)) {
      throw new InvalidBaseUrlError(
        "Insecure http:// DOS_LAW_BASE_URL is only allowed for loopback hosts (127.0.0.1, localhost, [::1])."
      );
    }
    return parsed.toString().replace(/\/+$/, "");
  }

  throw new InvalidBaseUrlError(
    "DOS_LAW_BASE_URL must use https:// (or loopback http:// for local development)."
  );
}

/**
 * Redacts `dos_sk_...` keys, `Authorization` / `Bearer` tokens, `X-API-Key` values,
 * and any explicitly supplied secret values before logging or returning error strings.
 */
export function redactSecrets(
  input: string,
  extraSecrets?: readonly (string | undefined)[]
): string {
  let sanitized = input
    .replace(DOS_KEY_RE, "[REDACTED_DOS_KEY]")
    .replace(AUTH_HEADER_RE, "$1: [REDACTED]")
    .replace(API_KEY_HEADER_RE, "$1: [REDACTED]")
    .replace(BEARER_RE, "$1 [REDACTED]");

  if (extraSecrets) {
    for (const rawSecret of extraSecrets) {
      const secret = typeof rawSecret === "string" ? rawSecret.trim() : "";
      if (secret.length >= 6) {
        sanitized = sanitized.split(secret).join("[REDACTED]");
      }
    }
  }

  return sanitized;
}

/**
 * Instantiates `DosLawClient` from `@dos.ai/law` after validating `baseUrl`.
 */
export async function createDosLawClient(
  options: DosLawClientOptions
): Promise<DosLawClient> {
  const validatedBaseUrl = validateLawBaseUrl(
    options.baseUrl ?? DEFAULT_LAW_BASE_URL
  );
  const sdk = await loadDosLawSdk();
  return new sdk.DosLawClient({
    ...options,
    baseUrl: validatedBaseUrl,
  });
}

/**
 * Checks whether a document URI or document number represents a consolidated
 * Vietnamese editorial text (`VBHN` — Văn bản hợp nhất).
 */
export async function checkIsConsolidatedDoc(
  docUri?: string | null,
  docNumber?: string | null
): Promise<boolean> {
  try {
    const sdk = await loadDosLawSdk();
    return sdk.isConsolidatedLegalDocRef(docUri, docNumber);
  } catch {
    const uri = typeof docUri === "string" ? docUri.trim() : "";
    const num = typeof docNumber === "string" ? docNumber.trim() : "";
    return (
      /^vn\/vbhn\//i.test(uri) ||
      /(?:^|[\/\s-])vbhn(?:[\/\s-]|$)/i.test(num)
    );
  }
}

/**
 * Validates a canonical Vietnamese ELI/AKN legal URI via `@dos.ai/law`.
 */
export async function checkIsValidCanonicalUri(uri: string): Promise<boolean> {
  const sdk = await loadDosLawSdk();
  return sdk.isValidCanonicalUri(uri);
}

/**
 * Validates a Vietnamese tax code (10-digit enterprise, 10-3 branch, or 12-digit household).
 */
export async function checkIsValidTaxCode(code: string): Promise<boolean> {
  const sdk = await loadDosLawSdk();
  return sdk.isValidTaxCode(code);
}

/**
 * Validates a DOS Legal template identifier (`curated:*`, `proc:*`, or `app:*`).
 */
export async function checkIsValidTemplateId(id: string): Promise<boolean> {
  const sdk = await loadDosLawSdk();
  return sdk.isValidTemplateId(id);
}

/**
 * Validates a curated `.docx`-exportable template identifier (`curated:*`).
 */
export async function checkIsValidCuratedTemplateId(
  id: string
): Promise<boolean> {
  const sdk = await loadDosLawSdk();
  return sdk.isValidCuratedTemplateId(id);
}
