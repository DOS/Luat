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
  GetProcedureOptions,
  GetTemplateOptions,
  HsCodeSearchQuery,
  HsCodeSearchResponse,
  HsTariffCalculateRequest,
  HsTariffCalculateResponse,
  ListTemplatesParams,
  ProcedureDetail,
  SearchLawsParams,
  SearchProceduresParams,
  SearchProceduresResponse,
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
  searchHsCodes(query?: HsCodeSearchQuery): Promise<HsCodeSearchResponse>;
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
export const CATALOG_QUERY_MAX_LEN = 160;
export const DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/";

export const HS_TARIFF_DISCLAIMER = Object.freeze({
  en: "HS code and FTA tariff/duty estimates are for informational reference only and do NOT constitute legal, tax, customs, or professional advice. Always verify HS classification, FTA Rules of Origin (C/O), and customs valuation with Vietnam Customs or a licensed customs broker before filing.",
  vi: "Thông tin mã HS và ước tính thuế xuất nhập khẩu/FTA chỉ mang tính tham khảo, KHÔNG phải tư vấn pháp lý, tư vấn thuế, tư vấn hải quan hay tư vấn chuyên môn. Luôn đối chiếu phân loại mã HS, quy tắc xuất xứ FTA (C/O) và trị giá hải quan với Cơ quan Hải quan Việt Nam hoặc đại lý hải quan có giấy phép trước khi khai báo.",
});

export const TTHC_PROCEDURE_DISCLAIMER = Object.freeze({
  en: "Administrative procedure (TTHC) checklists, fees, and legal-basis drift alerts are for informational reference only and do NOT constitute legal or professional advice. Always verify current promulgated procedure decisions and submit filings directly via https://dichvucong.gov.vn/.",
  vi: "Thông tin thủ tục hành chính (TTHC), thành phần hồ sơ, lệ phí và cảnh báo hiệu lực căn cứ pháp lý chỉ mang tính tham khảo, KHÔNG phải tư vấn pháp lý hay tư vấn chuyên môn. Luôn đối chiếu quyết định công bố TTHC hiện hành và nộp hồ sơ trực tiếp tại https://dichvucong.gov.vn/.",
});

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
