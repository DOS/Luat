import type {
  BrowseCatalogInput,
  BrowseCatalogOutput,
  CaseLawPrecedentDetail,
  CaseLawSearchInput,
  CaseLawSearchOutput,
  CatalogDocTypeInput,
  CheckBusinessRiskRequest,
  CheckBusinessRiskResponse,
  CheckEffectivenessParams,
  CheckEffectivenessResponse,
  CheckInvoiceVendorRiskRequest,
  CheckInvoiceVendorRiskResponse,
  DosLawApiError,
  EvidencePack,
  GetProcedureOptions,
  GetTemplateOptions,
  HsCodeDetail,
  HsCodeSearchQuery,
  HsCodeSearchResponse,
  HsTariffCalculateRequest,
  HsTariffCalculateResponse,
  HsTariffCurrency,
  HsTariffRegime,
  InvoiceType,
  ListTemplatesParams,
  ProcedureDetail,
  ProcedureLevel,
  SearchLawsParams,
  SearchProceduresParams,
  SearchProceduresResponse,
  TemplateDetail,
  TemplatesListResponse,
  VerifyCitationParams,
  VerifyCitationResponse,
} from "@dos.ai/law";
import {
  buildLuatAppUrl,
  CASE_LAW_DISCLAIMER_HTML,
  ensureTelegramMaxLength,
  escapeHtml,
  formatBusinessRiskResult,
  formatCaseLawDetailResult,
  formatCaseLawSearchResult,
  formatCatalogResult,
  formatContractTemplateDetailResult,
  formatContractTemplatesSearchResult,
  formatEffectivenessResult,
  formatHelpMessage,
  formatHsCalculateResult,
  formatHsDetailResult,
  formatHsSearchResult,
  formatInvoiceVendorRiskResult,
  formatProcedureDetailResult,
  formatProcedureSearchResult,
  formatSearchResult,
  formatTemplateDetailResult,
  formatTemplatesSearchResult,
  formatVerificationResult,
  HS_TARIFF_DISCLAIMER_HTML,
  isValidProcedureCodeOrSlug,
  LEGAL_DISCLAIMER_HTML,
  LUAT_APP_URL,
  PROCEDURE_DISCLAIMER_HTML,
  redactSecrets,
  truncatePlainText,
} from "./format.ts";

export interface TelegramChat {
  id: number;
  type?: string;
}

export interface TelegramUser {
  id: number;
  username?: string;
  first_name?: string;
}

export interface TelegramMessage {
  message_id: number;
  chat: TelegramChat;
  from?: TelegramUser;
  text?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  edited_message?: TelegramMessage;
}

export interface TelegramSendMessageParams {
  chat_id: number;
  text: string;
  parse_mode?: "HTML" | "MarkdownV2";
  disable_web_page_preview?: boolean;
  reply_to_message_id?: number;
}

export interface TelegramSender {
  sendMessage(params: TelegramSendMessageParams): Promise<unknown>;
}

export interface LawApiClient {
  searchLaws(params: SearchLawsParams): Promise<EvidencePack>;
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
  browseCatalog(params?: BrowseCatalogInput): Promise<BrowseCatalogOutput>;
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

export interface HandleUpdateOptions {
  lawClient: LawApiClient;
  telegram: TelegramSender;
  apiBaseUrl?: string;
  secrets?: ReadonlyArray<string | undefined>;
  getTodayIsoDate?: () => string;
  onError?: (redactedMessage: string) => void;
}

export interface HandleUpdateResult {
  handled: boolean;
  command?: string;
  replyText?: string;
  error?: boolean;
}

export interface ParsedBotCommand {
  command: string;
  args: string;
  isSlashCommand: boolean;
}

const ISO_DATE_SUFFIX_RE = /^(.*?)\s+(\d{4}-\d{2}-\d{2})$/;
const STRICT_ISO_DATE_RE = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
const VIETNAM_TAX_CODE_RE = /^(?:[0-9]{10}(?:-[0-9]{3})?|[0-9]{12})$/;
const CASE_LAW_SLUG_INPUT_RE = /^[a-z0-9]+(?:-[a-z0-9]+)+$/;
const CURATED_TEMPLATE_ID_RE = /^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TEMPLATE_ID_RE =
  /^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$/;
const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const VALID_INVOICE_TYPES: ReadonlySet<InvoiceType> = new Set([
  "vat_einvoice",
  "sales_einvoice",
  "pos_cash_register",
]);
export const CATALOG_QUERY_MAX_LENGTH = 160;
export const HS_QUERY_MAX_LENGTH = 200;
export const HS_TARIFF_REGIMES: readonly HsTariffRegime[] = [
  "MFN",
  "NORMAL",
  "EXPORT",
  "VAT",
  "SCT",
  "ATIGA",
  "ACFTA",
  "AJCEP",
  "VJEPA",
  "AKFTA",
  "AANZFTA",
  "AIFTA",
  "VKFTA",
  "VCFTA",
  "VN_EAEU",
  "CPTPP",
  "EVFTA",
  "UKVFTA",
  "RCEP",
  "AHKFTA",
  "VIFTA",
] as const;
const HS_TARIFF_REGIME_SET: ReadonlySet<string> = new Set(HS_TARIFF_REGIMES);
const HS_CODE_RAW_ALLOWED_RE = /^[0-9. ]+$/;
const HS_CODE_NORMALIZED_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
const HS_CODE_LIKE_TOKEN_RE = /^(?:[0-9][0-9./-]*|\.\.[0-9./-]*)$/;
const MAX_HS_CODE_RAW_LENGTH = 32;
const MAX_HS_CIF_VALUE = 1e15;
const MAX_HS_EXCHANGE_RATE_VND = 1e9;
const CATALOG_MIN_YEAR = 1945;
const CATALOG_MAX_YEAR = 2100;
const CATALOG_DOMAIN_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const CATALOG_YEAR_RE = /^\d{4}$/;
const VALID_CATALOG_DOC_TYPES: ReadonlySet<CatalogDocTypeInput> = new Set([
  "hp",
  "bl",
  "luat",
  "nq",
  "pl",
  "l",
  "nd",
  "qd",
  "tt",
  "ttlt",
  "ct",
  "vbhn",
  "cv",
  "tb",
  "khac",
  "hien_phap",
  "bo_luat",
  "nghi_quyet",
  "phap_lenh",
  "lenh",
  "nghi_dinh",
  "quyet_dinh",
  "thong_tu",
  "thong_tu_lien_tich",
  "chi_thi",
  "van_ban_hop_nhat",
  "cong_van",
  "thong_bao",
]);
const DOC_NUMBER_RE =
  /(?:^|[\s,;:(])(\d{1,5}\/\d{4}\/[A-Za-z0-9Đđ-]+)(?=$|[\s,;:.)|])/u;
const ARTICLE_RE = /(?:Khoản\s+\d+[a-zđ]?\s+)?Điều\s+\d+[a-zđ]?/iu;

/**
 * Validates a Vietnamese tax code (10-digit enterprise, 10-3 branch, or 12-digit CCCD household).
 */
export function isValidVietnameseTaxCode(raw: string): boolean {
  return VIETNAM_TAX_CODE_RE.test(raw.trim());
}

/**
 * Validates a strict `YYYY-MM-DD` calendar date (rejects impossible dates such as `2025-02-30`).
 */
export function isValidIsoCalendarDate(raw: string): boolean {
  const trimmed = raw.trim();
  if (!STRICT_ISO_DATE_RE.test(trimmed)) {
    return false;
  }
  const [y, m, d] = trimmed.split("-").map((part) => Number.parseInt(part, 10));
  const check = new Date(Date.UTC(y!, m! - 1, d!));
  return (
    check.getUTCFullYear() === y &&
    check.getUTCMonth() + 1 === m &&
    check.getUTCDate() === d
  );
}

/**
 * Returns `true` when `/anle` input looks like a kebab-case precedent slug containing a digit
 * (e.g. `an-le-so-01-2016-al`), avoiding false positives on hyphenated search terms like `thue-gtgt`.
 */
export function isCaseLawSlugInput(raw: string): boolean {
  const normalized = raw.trim().toLowerCase();
  return (
    normalized.length >= 3 &&
    normalized.length <= 160 &&
    CASE_LAW_SLUG_INPUT_RE.test(normalized) &&
    /\d/.test(normalized)
  );
}

/**
 * Validates a Curated Contract Template identifier (`curated:<slug>`, length 9..128).
 */
export function isValidCuratedTemplateId(raw: string): boolean {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  return (
    trimmed.length >= 9 &&
    trimmed.length <= 128 &&
    CURATED_TEMPLATE_ID_RE.test(trimmed)
  );
}

/**
 * Validates an Official Legal Template (`proc:...`, `app:...`) or Curated Contract (`curated:...`) identifier.
 */
export function isValidTemplateId(raw: string): boolean {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith("curated:")) {
    return isValidCuratedTemplateId(trimmed);
  }
  return (
    trimmed.length >= 5 &&
    trimmed.length <= 200 &&
    TEMPLATE_ID_RE.test(trimmed)
  );
}

function parseNonNegativeVndAmount(raw: string): number | null {
  const trimmed = raw.trim();
  let digitsOnly: string | null = null;

  if (/^\d{1,3}(?:\.\d{3})+$/.test(trimmed)) {
    digitsOnly = trimmed.replaceAll(".", "");
  } else if (/^\d{1,3}(?:,\d{3})+$/.test(trimmed)) {
    digitsOnly = trimmed.replaceAll(",", "");
  } else if (/^\d+(?:_\d+)*$/.test(trimmed)) {
    digitsOnly = trimmed.replaceAll("_", "");
  } else {
    return null;
  }

  const num = Number(digitsOnly);
  if (!Number.isSafeInteger(num) || num < 0) {
    return null;
  }
  return num;
}

export type ParsedInvoiceArgsResult =
  | { ok: true; params: CheckInvoiceVendorRiskRequest }
  | { ok: false; errorHtml: string };

export type ParsedCatalogArgsResult =
  | { ok: true; params: BrowseCatalogInput }
  | { ok: false; errorHtml: string };

export type ParsedHsArgsResult =
  | { ok: true; mode: "search"; query: string }
  | { ok: true; mode: "detail"; code: string; regime?: HsTariffRegime }
  | { ok: true; mode: "calculate"; request: HsTariffCalculateRequest }
  | { ok: false; errorHtml: string };

/**
 * Normalizes a raw HS code input (`8471.30.20` -> `84713020`), rejecting control chars,
 * path traversal (`..`), letters, or digit counts other than 2, 4, 6, or 8.
 */
export function normalizeHsCodeInput(raw: string): string | null {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return null;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_HS_CODE_RAW_LENGTH ||
    trimmed.includes("..") ||
    !HS_CODE_RAW_ALLOWED_RE.test(trimmed)
  ) {
    return null;
  }
  const digits = trimmed.replace(/[. ]+/g, "");
  if (!HS_CODE_NORMALIZED_RE.test(digits)) {
    return null;
  }
  return digits;
}

function parsePositiveHsNumber(raw: string, maxValue: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed || ASCII_CONTROL_RE.test(trimmed)) {
    return null;
  }
  let normalized: string;
  if (/^[1-9][0-9]{0,2}(?:\.[0-9]{3})+(?:,[0-9]+)?$/.test(trimmed)) {
    normalized = trimmed.replaceAll(".", "").replace(",", ".");
  } else if (/^[1-9][0-9]{0,2}(?:,[0-9]{3})+(?:\.[0-9]+)?$/.test(trimmed)) {
    normalized = trimmed.replaceAll(",", "");
  } else if (/^[0-9]+(?:_[0-9]+)*(?:\.[0-9]+)?$/.test(trimmed)) {
    normalized = trimmed.replaceAll("_", "");
  } else if (/^[0-9]+(?:\.[0-9]+)?$/.test(trimmed)) {
    normalized = trimmed;
  } else {
    return null;
  }
  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0 || value > maxValue) {
    return null;
  }
  return value;
}

function makeHsErrorHtml(title: string, detail: string): string {
  return ensureTelegramMaxLength(
    [
      `⚠️ <b>${title}</b>`,
      detail,
      `Ví dụ: <code>/hs laptop</code> | <code>/hs 8471.30.20</code> | <code>/hs 84713020 10000 EVFTA</code>`,
      HS_TARIFF_DISCLAIMER_HTML,
    ].join("\n\n")
  );
}

function parseHsCalculateTokens(
  rawCode: string,
  rawCif: string | undefined,
  rawRegime: string | undefined,
  rawCurrency: string | undefined,
  rawExchangeRate: string | undefined
): ParsedHsArgsResult {
  const hsCode = normalizeHsCodeInput(rawCode);
  if (!hsCode) {
    return {
      ok: false,
      errorHtml: makeHsErrorHtml(
        "Mã HS không hợp lệ",
        `Giá trị <code>${escapeHtml(truncatePlainText(rawCode, 40))}</code> không hợp lệ (cần đúng 2, 4, 6 hoặc 8 chữ số ASCII, ví dụ: <code>84713020</code> hoặc <code>8471.30.20</code>).`
      ),
    };
  }
  if (!rawCif) {
    return {
      ok: false,
      errorHtml: makeHsErrorHtml(
        "Thiếu trị giá CIF",
        `Cú pháp: <code>/hs &lt;mã_HS&gt; &lt;trị_giá_CIF&gt; [biểu_thuế] [USD &lt;tỷ_giá&gt;]</code>.`
      ),
    };
  }
  const cifValue = parsePositiveHsNumber(rawCif, MAX_HS_CIF_VALUE);
  if (cifValue === null) {
    return {
      ok: false,
      errorHtml: makeHsErrorHtml(
        "Trị giá CIF không hợp lệ",
        `Giá trị <code>${escapeHtml(truncatePlainText(rawCif, 40))}</code> phải là số dương hữu hạn ≤ 10^15.`
      ),
    };
  }

  let regime: HsTariffRegime | undefined;
  let effectiveCurrency = rawCurrency;
  let effectiveExchangeRate = rawExchangeRate;
  if (rawRegime !== undefined) {
    const upperRegime = rawRegime.trim().toUpperCase();
    if (
      (upperRegime === "VND" || upperRegime === "USD") &&
      rawExchangeRate === undefined
    ) {
      effectiveCurrency = upperRegime;
      effectiveExchangeRate = rawCurrency;
    } else if (!HS_TARIFF_REGIME_SET.has(upperRegime)) {
      return {
        ok: false,
        errorHtml: makeHsErrorHtml(
          "Biểu thuế không hợp lệ",
          `Biểu thuế <code>${escapeHtml(truncatePlainText(rawRegime, 32))}</code> không nằm trong 21 biểu thuế chuẩn: <code>${HS_TARIFF_REGIMES.join(", ")}</code>.`
        ),
      };
    } else {
      regime = upperRegime as HsTariffRegime;
    }
  }

  let currency: HsTariffCurrency | undefined;
  let exchangeRateVnd: number | undefined;
  if (effectiveCurrency !== undefined) {
    const upperCurrency = effectiveCurrency.trim().toUpperCase();
    if (upperCurrency !== "VND" && upperCurrency !== "USD") {
      return {
        ok: false,
        errorHtml: makeHsErrorHtml(
          "Đơn vị tiền tệ không hợp lệ",
          `Chỉ hỗ trợ <code>VND</code> hoặc <code>USD</code>.`
        ),
      };
    }
    currency = upperCurrency;
    if (currency === "USD") {
      if (!effectiveExchangeRate) {
        return {
          ok: false,
          errorHtml: makeHsErrorHtml(
            "Thiếu tỷ giá quy đổi VND",
            `Khi dùng <code>USD</code> cần nhập tỷ giá VND (vd: <code>/hs 84713020 10000 EVFTA USD 25500</code>).`
          ),
        };
      }
      const parsedRate = parsePositiveHsNumber(
        effectiveExchangeRate,
        MAX_HS_EXCHANGE_RATE_VND
      );
      if (parsedRate === null) {
        return {
          ok: false,
          errorHtml: makeHsErrorHtml(
            "Tỷ giá VND không hợp lệ",
            `Tỷ giá <code>${escapeHtml(truncatePlainText(effectiveExchangeRate, 32))}</code> phải là số dương ≤ 10^9.`
          ),
        };
      }
      exchangeRateVnd = parsedRate;
    } else if (effectiveExchangeRate !== undefined) {
      return {
        ok: false,
        errorHtml: makeHsErrorHtml(
          "Tham số thừa",
          `Không cần nhập tỷ giá khi tiền tệ là <code>VND</code>.`
        ),
      };
    }
  }

  return {
    ok: true,
    mode: "calculate",
    request: {
      hs_code: hsCode,
      cif_value: cifValue,
      ...(regime !== undefined ? { regime } : {}),
      ...(currency !== undefined ? { currency } : {}),
      ...(exchangeRateVnd !== undefined
        ? { exchange_rate_vnd: exchangeRateVnd }
        : {}),
    },
  };
}

/**
 * Parses `/hs` arguments pre-HTTP for search, HS detail, and duty calculation.
 */
export function parseHsCommandArgs(rawArgs: string): ParsedHsArgsResult {
  if (typeof rawArgs !== "string" || ASCII_CONTROL_RE.test(rawArgs)) {
    return {
      ok: false,
      errorHtml: makeHsErrorHtml(
        "Tham số /hs không hợp lệ",
        "Đầu vào chứa ký tự điều khiển không hợp lệ."
      ),
    };
  }
  const trimmed = rawArgs.trim();
  if (!trimmed) {
    return { ok: false, errorHtml: buildUsageHint("hs") };
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const firstToken = tokens[0]!;
  const firstLower = firstToken.toLowerCase();

  if (
    firstLower === "calc" ||
    (firstLower === "tinh" &&
      tokens.length >= 2 &&
      HS_CODE_LIKE_TOKEN_RE.test(tokens[1]!))
  ) {
    if (tokens.length < 3 || tokens.length > 6) {
      return {
        ok: false,
        errorHtml: makeHsErrorHtml(
          "Cú pháp tính thuế chưa đúng",
          `Định dạng: <code>/hs calc &lt;mã_HS&gt; &lt;trị_giá_CIF&gt; [biểu_thuế] [VND|USD &lt;tỷ_giá&gt;]</code>.`
        ),
      };
    }
    return parseHsCalculateTokens(
      tokens[1]!,
      tokens[2],
      tokens[3],
      tokens[4],
      tokens[5]
    );
  }

  if (/^[0-9]{4} [0-9]{2}(?: [0-9]{2})?$/.test(trimmed)) {
    const spacedHs = normalizeHsCodeInput(trimmed);
    if (spacedHs) {
      return { ok: true, mode: "detail", code: spacedHs };
    }
  }

  const looksLikeLeadingNumberKeywordSearch =
    tokens.length >= 2 &&
    ((/^[0-9]+$/.test(firstToken) &&
      firstToken.length < 6 &&
      (tokens.length >= 3 || firstToken.length < 4)) ||
      /^[0-9]{1,3}\.[0-9]{1,2}$/.test(firstToken)) &&
    !/^[0-9.,_+-]+$/.test(tokens[1]!) &&
    !HS_TARIFF_REGIME_SET.has(tokens[1]!.toUpperCase());

  if (HS_CODE_LIKE_TOKEN_RE.test(firstToken) && !looksLikeLeadingNumberKeywordSearch) {
    const normalized = normalizeHsCodeInput(firstToken);
    if (!normalized) {
      return {
        ok: false,
        errorHtml: makeHsErrorHtml(
          "Mã HS không hợp lệ",
          `Giá trị <code>${escapeHtml(truncatePlainText(firstToken, 40))}</code> không hợp lệ (cần đúng 2, 4, 6 hoặc 8 chữ số ASCII, ví dụ: <code>84713020</code> hoặc <code>8471.30.20</code>).`
        ),
      };
    }

    if (tokens.length === 1) {
      return { ok: true, mode: "detail", code: normalized };
    }
    if (tokens.length === 2) {
      const secondToken = tokens[1]!;
      const upperSecond = secondToken.toUpperCase();
      if (HS_TARIFF_REGIME_SET.has(upperSecond)) {
        return {
          ok: true,
          mode: "detail",
          code: normalized,
          regime: upperSecond as HsTariffRegime,
        };
      }
      const cifMaybe = parsePositiveHsNumber(secondToken, MAX_HS_CIF_VALUE);
      if (cifMaybe !== null) {
        return {
          ok: true,
          mode: "calculate",
          request: { hs_code: normalized, cif_value: cifMaybe },
        };
      }
      return {
        ok: false,
        errorHtml: makeHsErrorHtml(
          "Biểu thuế hoặc trị giá CIF không hợp lệ",
          `Giá trị <code>${escapeHtml(truncatePlainText(secondToken, 32))}</code> không phải biểu thuế hợp lệ (<code>${HS_TARIFF_REGIMES.join(", ")}</code>) hoặc trị giá CIF hợp lệ.`
        ),
      };
    }
    if (tokens.length >= 3 && tokens.length <= 5) {
      return parseHsCalculateTokens(
        firstToken,
        tokens[1],
        tokens[2],
        tokens[3],
        tokens[4]
      );
    }
    return {
      ok: false,
      errorHtml: makeHsErrorHtml(
        "Quá nhiều tham số cho /hs",
        `Cú pháp: <code>/hs &lt;mã_HS&gt; &lt;trị_giá_CIF&gt; [biểu_thuế] [VND|USD &lt;tỷ_giá&gt;]</code>.`
      ),
    };
  }

  if (trimmed.length > HS_QUERY_MAX_LENGTH) {
    return {
      ok: false,
      errorHtml: makeHsErrorHtml(
        `Từ khóa quá dài (${trimmed.length}/${HS_QUERY_MAX_LENGTH} ký tự)`,
        `Vui lòng rút gọn từ khóa tìm mã HS xuống tối đa ${HS_QUERY_MAX_LENGTH} ký tự.`
      ),
    };
  }

  return { ok: true, mode: "search", query: trimmed };
}

export const PROCEDURE_QUERY_MAX_LENGTH = 200;
export const PROCEDURE_MAX_PAGE_SIZE = 50;
export const PROCEDURE_DEFAULT_PAGE_SIZE = 5;

export type ParsedProcedureArgsResult =
  | {
      ok: true;
      mode: "search";
      params: SearchProceduresParams;
      displayLabel: string;
    }
  | {
      ok: true;
      mode: "detail";
      codeOrSlug: string;
      asOfDate?: string;
    }
  | {
      ok: false;
      errorHtml: string;
    };

const PROCEDURE_LEVEL_ALIASES: Record<string, ProcedureLevel> = {
  ministry: "ministry",
  bo: "ministry",
  tw: "ministry",
  trung_uong: "ministry",
  province: "province",
  tinh: "province",
  tp: "province",
  ward: "ward",
  xa: "ward",
  phuong: "ward",
};

const PROCEDURE_INLINE_FILTER_RE =
  /^(cap|level|coquan|agency|agency_code|linhvuc|category|toantrinh|full_process|ngay|as_of|as_of_date|date|page_size|limit|page|ma|code|slug):(.*)$/i;
const DVCQG_CODE_LIKE_RE = /^\d+\.\d+(?:\.[A-Za-z0-9._-]+)*$/;
const DVCQG_SLUG_LIKE_RE = /^\d+-\d+(?:-[a-z0-9]+)+$/;
const SUSPICIOUS_PATH_OR_CODE_RE =
  /(?:\.\.|^[\\/]|\\|\?|#|%|^\d+\.\d+[^\w.-])/;

function tokenizeProcedureArgs(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function buildProcedureValidationErrorHtml(detail: string): string {
  return ensureTelegramMaxLength(
    [
      `⚠️ <b>Tham số <code>/thutuc</code> không hợp lệ</b>`,
      escapeHtml(detail),
      `Ví dụ: <code>/thutuc đăng ký doanh nghiệp</code> | <code>/thutuc 2.002043.H26 2026-06-01</code>`,
      PROCEDURE_DISCLAIMER_HTML,
    ].join("\n\n")
  );
}

/**
 * Parses `/thutuc` arguments into either a keyword search (`GET /v1/law/procedures`)
 * or an exact DVCQG procedure code/slug lookup (`GET /v1/law/procedures/{codeOrSlug}`),
 * enforcing strict pre-HTTP validation of `ProcedureCodeOrSlug`, `as_of_date`, and `page_size <= 50`.
 */
export function parseProcedureCommandArgs(
  rawArgs: string
): ParsedProcedureArgsResult {
  if (/[\u0000-\u001f\u007f]/.test(rawArgs)) {
    return {
      ok: false,
      errorHtml: buildProcedureValidationErrorHtml(
        "Tham số /thutuc chứa ký tự điều khiển không hợp lệ."
      ),
    };
  }

  const trimmed = rawArgs.trim();
  if (!trimmed) {
    return { ok: false, errorHtml: buildUsageHint("thutuc") };
  }

  const tokens = tokenizeProcedureArgs(trimmed);
  const queryTokens: string[] = [];
  let explicitCodeOrSlug: string | undefined;
  let asOfDate: string | undefined;
  let level: ProcedureLevel | undefined;
  let agencyCode: string | undefined;
  let category: string | undefined;
  let fullProcess: boolean | undefined;
  let pageSize: number | undefined;
  let page: number | undefined;

  for (const token of tokens) {
    const match = PROCEDURE_INLINE_FILTER_RE.exec(token);
    if (!match) {
      queryTokens.push(token);
      continue;
    }
    const key = (match[1] ?? "").toLowerCase();
    const val = (match[2] ?? "").trim();

    if (key === "ma" || key === "code" || key === "slug") {
      if (!isValidProcedureCodeOrSlug(val)) {
        return {
          ok: false,
          errorHtml: buildProcedureValidationErrorHtml(
            `Mã hoặc slug TTHC “${truncatePlainText(val, 60)}” không hợp lệ (chỉ cho phép 1..200 ký tự ASCII chữ, số, '.', '_', '-'; không chứa '..', '/', '\\' hoặc khoảng trắng).`
          ),
        };
      }
      explicitCodeOrSlug = val;
      continue;
    }

    if (key === "ngay" || key === "as_of" || key === "as_of_date" || key === "date") {
      if (!isValidIsoCalendarDate(val)) {
        return {
          ok: false,
          errorHtml: buildProcedureValidationErrorHtml(
            `Ngày as_of_date “${truncatePlainText(val, 40)}” không hợp lệ (cần định dạng YYYY-MM-DD hợp lệ theo lịch).`
          ),
        };
      }
      asOfDate = val;
      continue;
    }

    if (key === "cap" || key === "level") {
      const normalized = PROCEDURE_LEVEL_ALIASES[val.toLowerCase()];
      if (!normalized) {
        return {
          ok: false,
          errorHtml: buildProcedureValidationErrorHtml(
            `Cấp thực hiện “${truncatePlainText(val, 40)}” không hợp lệ. Chỉ hỗ trợ: ministry (bo/tw), province (tinh), ward (xa/phuong).`
          ),
        };
      }
      level = normalized;
      continue;
    }

    if (key === "coquan" || key === "agency" || key === "agency_code") {
      if (!val || val.length > 64) {
        return {
          ok: false,
          errorHtml: buildProcedureValidationErrorHtml(
            "Mã cơ quan (agency_code) phải từ 1 đến 64 ký tự."
          ),
        };
      }
      agencyCode = val;
      continue;
    }

    if (key === "linhvuc" || key === "category") {
      if (!val || val.length > 200) {
        return {
          ok: false,
          errorHtml: buildProcedureValidationErrorHtml(
            "Lĩnh vực (category) phải từ 1 đến 200 ký tự."
          ),
        };
      }
      category = val;
      continue;
    }

    if (key === "toantrinh" || key === "full_process") {
      const lower = val.toLowerCase();
      if (lower === "true" || lower === "1" || lower === "yes" || lower === "co") {
        fullProcess = true;
      } else if (
        lower === "false" ||
        lower === "0" ||
        lower === "no" ||
        lower === "khong"
      ) {
        fullProcess = false;
      } else {
        return {
          ok: false,
          errorHtml: buildProcedureValidationErrorHtml(
            `Giá trị full_process “${truncatePlainText(val, 30)}” không hợp lệ (chỉ nhận true hoặc false).`
          ),
        };
      }
      continue;
    }

    if (key === "page_size" || key === "limit") {
      if (!/^\d+$/.test(val)) {
        return {
          ok: false,
          errorHtml: buildProcedureValidationErrorHtml(
            `Tham số page_size “${truncatePlainText(val, 20)}” phải là số nguyên từ 1 đến ${PROCEDURE_MAX_PAGE_SIZE}.`
          ),
        };
      }
      const n = Number(val);
      if (n < 1 || n > PROCEDURE_MAX_PAGE_SIZE) {
        return {
          ok: false,
          errorHtml: buildProcedureValidationErrorHtml(
            `Tham số page_size (${n}) phải nằm trong khoảng 1..${PROCEDURE_MAX_PAGE_SIZE}.`
          ),
        };
      }
      pageSize = n;
      continue;
    }

    if (key === "page") {
      if (!/^\d+$/.test(val)) {
        return {
          ok: false,
          errorHtml: buildProcedureValidationErrorHtml(
            `Tham số page “${truncatePlainText(val, 20)}” phải là số nguyên từ 1 đến 1000.`
          ),
        };
      }
      const n = Number(val);
      if (n < 1 || n > 1000) {
        return {
          ok: false,
          errorHtml: buildProcedureValidationErrorHtml(
            `Tham số page (${n}) phải nằm trong khoảng 1..1000.`
          ),
        };
      }
      page = n;
      continue;
    }
  }

  const hasSearchFilters =
    level !== undefined ||
    agencyCode !== undefined ||
    category !== undefined ||
    fullProcess !== undefined ||
    pageSize !== undefined ||
    page !== undefined;

  if (explicitCodeOrSlug) {
    if (queryTokens.length > 0) {
      if (
        queryTokens.length === 1 &&
        asOfDate === undefined &&
        /^\d{4}-\d{2}-\d{2}$/.test(queryTokens[0] ?? "")
      ) {
        const candidateDate = queryTokens[0] ?? "";
        if (!isValidIsoCalendarDate(candidateDate)) {
          return {
            ok: false,
            errorHtml: buildProcedureValidationErrorHtml(
              `Ngày as_of_date “${candidateDate}” không hợp lệ theo lịch.`
            ),
          };
        }
        asOfDate = candidateDate;
      } else {
        return {
          ok: false,
          errorHtml: buildProcedureValidationErrorHtml(
            "Không kết hợp thêm từ khóa tự do khi tra cứu chi tiết bằng mã/slug TTHC."
          ),
        };
      }
    }
    return {
      ok: true,
      mode: "detail",
      codeOrSlug: explicitCodeOrSlug,
      ...(asOfDate ? { asOfDate } : {}),
    };
  }

  if (
    !hasSearchFilters &&
    asOfDate === undefined &&
    queryTokens.length === 2 &&
    /^\d{4}-\d{2}-\d{2}$/.test(queryTokens[1] ?? "")
  ) {
    const candidateDate = queryTokens[1] ?? "";
    if (!isValidIsoCalendarDate(candidateDate)) {
      return {
        ok: false,
        errorHtml: buildProcedureValidationErrorHtml(
          `Ngày as_of_date “${candidateDate}” không hợp lệ theo lịch.`
        ),
      };
    }
    const candidateCode = queryTokens[0] ?? "";
    if (
      SUSPICIOUS_PATH_OR_CODE_RE.test(candidateCode) ||
      !isValidProcedureCodeOrSlug(candidateCode)
    ) {
      return {
        ok: false,
        errorHtml: buildProcedureValidationErrorHtml(
          `Mã hoặc slug TTHC “${truncatePlainText(candidateCode, 60)}” không hợp lệ.`
        ),
      };
    }
    return {
      ok: true,
      mode: "detail",
      codeOrSlug: candidateCode,
      asOfDate: candidateDate,
    };
  }

  if (!hasSearchFilters && queryTokens.length === 1) {
    const single = queryTokens[0] ?? "";
    if (SUSPICIOUS_PATH_OR_CODE_RE.test(single)) {
      return {
        ok: false,
        errorHtml: buildProcedureValidationErrorHtml(
          `Mã hoặc slug TTHC “${truncatePlainText(single, 60)}” không hợp lệ (không cho phép '..', '/', '\\', '?', '#', '%').`
        ),
      };
    }
    if (DVCQG_CODE_LIKE_RE.test(single) || DVCQG_SLUG_LIKE_RE.test(single)) {
      if (!isValidProcedureCodeOrSlug(single)) {
        return {
          ok: false,
          errorHtml: buildProcedureValidationErrorHtml(
            `Mã hoặc slug TTHC “${truncatePlainText(single, 60)}” không hợp lệ (tối đa 200 ký tự ASCII hợp lệ).`
          ),
        };
      }
      return {
        ok: true,
        mode: "detail",
        codeOrSlug: single,
        ...(asOfDate ? { asOfDate } : {}),
      };
    }
  }

  if (asOfDate !== undefined) {
    return {
      ok: false,
      errorHtml: buildProcedureValidationErrorHtml(
        "Tham số as_of_date chỉ áp dụng khi tra cứu chi tiết theo mã hoặc slug TTHC (vd: /thutuc 2.002043.H26 2026-06-01)."
      ),
    };
  }

  const query = queryTokens.join(" ").trim();
  if (query.length > PROCEDURE_QUERY_MAX_LENGTH) {
    return {
      ok: false,
      errorHtml: buildProcedureValidationErrorHtml(
        `Từ khóa tra cứu TTHC dài ${query.length} ký tự, vượt quá giới hạn tối đa ${PROCEDURE_QUERY_MAX_LENGTH} ký tự.`
      ),
    };
  }

  if (!query && !hasSearchFilters) {
    return { ok: false, errorHtml: buildUsageHint("thutuc") };
  }

  const params: SearchProceduresParams = {
    ...(query ? { q: query } : {}),
    ...(level ? { level } : {}),
    ...(agencyCode ? { agency_code: agencyCode } : {}),
    ...(category ? { category } : {}),
    ...(fullProcess !== undefined ? { full_process: fullProcess } : {}),
    ...(page !== undefined ? { page } : {}),
    page_size: pageSize ?? PROCEDURE_DEFAULT_PAGE_SIZE,
  };

  const displayLabel =
    query ||
    [
      level ? `cap:${level}` : "",
      agencyCode ? `coquan:${agencyCode}` : "",
      category ? `linhvuc:${category}` : "",
      fullProcess !== undefined ? `toantrinh:${fullProcess}` : "",
    ]
      .filter(Boolean)
      .join(" ");

  return {
    ok: true,
    mode: "search",
    params,
    displayLabel,
  };
}

/**
 * Parses `/danhmuc <từ khóa q> [domain:<slug>] [loai:<doc_type>] [nam:<YYYY>]` arguments.
 * Trims free-text `q`, enforces `<= 160` characters before any HTTP call, and validates inline filters.
 */
export function parseCatalogCommandArgs(
  rawArgs: string
): ParsedCatalogArgsResult {
  const trimmed = rawArgs.trim();
  if (!trimmed) {
    return {
      ok: false,
      errorHtml: buildUsageHint("danhmuc"),
    };
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  let domain: string | undefined;
  let docType: CatalogDocTypeInput | undefined;
  let year: number | undefined;
  const queryTokens: string[] = [];

  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (lower.startsWith("domain:")) {
      const value = lower.slice("domain:".length);
      if (!CATALOG_DOMAIN_SLUG_RE.test(value)) {
        return {
          ok: false,
          errorHtml: ensureTelegramMaxLength(
            [
              `⚠️ <b>Bộ lọc <code>domain:</code> không hợp lệ:</b> <code>${escapeHtml(truncatePlainText(token, 60))}</code>`,
              `Vui lòng nhập slug lĩnh vực hợp lệ (chữ thường <code>a-z</code>, số <code>0-9</code>, <code>-</code> hoặc <code>_</code>, vd: <code>domain:tax</code>, <code>domain:lao-dong</code>).`,
              LEGAL_DISCLAIMER_HTML,
            ].join("\n\n")
          ),
        };
      }
      domain = value;
      continue;
    }

    if (lower.startsWith("loai:")) {
      const value = lower.slice("loai:".length) as CatalogDocTypeInput;
      if (!VALID_CATALOG_DOC_TYPES.has(value)) {
        return {
          ok: false,
          errorHtml: ensureTelegramMaxLength(
            [
              `⚠️ <b>Bộ lọc <code>loai:</code> không hợp lệ:</b> <code>${escapeHtml(truncatePlainText(token, 60))}</code>`,
              `Các loại văn bản hỗ trợ: <code>luat</code>, <code>bl</code>, <code>nd</code> (<code>nghi_dinh</code>), <code>tt</code> (<code>thong_tu</code>), <code>ttlt</code>, <code>qd</code> (<code>quyet_dinh</code>), <code>nq</code>, <code>vbhn</code> (<code>van_ban_hop_nhat</code>), <code>cv</code>, <code>ct</code>, <code>tb</code>, <code>khac</code>.`,
              LEGAL_DISCLAIMER_HTML,
            ].join("\n\n")
          ),
        };
      }
      docType = value;
      continue;
    }

    if (lower.startsWith("nam:")) {
      const value = lower.slice("nam:".length);
      if (!CATALOG_YEAR_RE.test(value)) {
        return {
          ok: false,
          errorHtml: ensureTelegramMaxLength(
            [
              `⚠️ <b>Bộ lọc <code>nam:</code> không hợp lệ:</b> <code>${escapeHtml(truncatePlainText(token, 40))}</code>`,
              `Vui lòng nhập năm ban hành gồm 4 chữ số trong khoảng <code>${CATALOG_MIN_YEAR}</code>–<code>${CATALOG_MAX_YEAR}</code> (vd: <code>nam:2024</code>).`,
              LEGAL_DISCLAIMER_HTML,
            ].join("\n\n")
          ),
        };
      }
      const parsedYear = Number.parseInt(value, 10);
      if (parsedYear < CATALOG_MIN_YEAR || parsedYear > CATALOG_MAX_YEAR) {
        return {
          ok: false,
          errorHtml: ensureTelegramMaxLength(
            [
              `⚠️ <b>Năm ban hành ngoài phạm vi cho phép:</b> <code>${escapeHtml(value)}</code>`,
              `Vui lòng nhập năm trong khoảng <code>${CATALOG_MIN_YEAR}</code>–<code>${CATALOG_MAX_YEAR}</code> (vd: <code>nam:2024</code>).`,
              LEGAL_DISCLAIMER_HTML,
            ].join("\n\n")
          ),
        };
      }
      year = parsedYear;
      continue;
    }

    queryTokens.push(token);
  }

  const q = queryTokens.join(" ").trim();
  if (q.length > CATALOG_QUERY_MAX_LENGTH) {
    return {
      ok: false,
      errorHtml: ensureTelegramMaxLength(
        [
          `⚠️ <b>Từ khóa tìm kiếm danh mục quá dài (${q.length}/${CATALOG_QUERY_MAX_LENGTH} ký tự).</b>`,
          `Tham số <code>q</code> của lệnh <code>/danhmuc</code> chỉ chấp nhận tối đa <b>${CATALOG_QUERY_MAX_LENGTH} ký tự</b> sau khi cắt khoảng trắng đầu/cuối. Vui lòng rút gọn từ khóa rồi thử lại.`,
          LEGAL_DISCLAIMER_HTML,
        ].join("\n\n")
      ),
    };
  }

  return {
    ok: true,
    params: {
      ...(q.length > 0 ? { q } : {}),
      ...(domain !== undefined ? { domain } : {}),
      ...(docType !== undefined ? { doc_type: docType } : {}),
      ...(year !== undefined ? { year } : {}),
      limit: 5,
    },
  };
}

/**
 * Parses `/hoadon <tax_code> <YYYY-MM-DD> [invoice_type] [amount_vnd]` arguments with strict validation.
 */
export function parseInvoiceCommandArgs(
  rawArgs: string
): ParsedInvoiceArgsResult {
  const tokens = rawArgs.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2 || tokens.length > 4) {
    return {
      ok: false,
      errorHtml: ensureTelegramMaxLength(
        [
          `⚠️ <b>Cú pháp lệnh <code>/hoadon</code> chưa đúng.</b>`,
          `Định dạng: <code>/hoadon &lt;mst&gt; &lt;YYYY-MM-DD&gt; [loại_hđ] [số_tiền_vnd]</code>`,
          `Ví dụ: <code>/hoadon 0101234567 2025-06-15 vat_einvoice 25000000</code>`,
          LEGAL_DISCLAIMER_HTML,
        ].join("\n\n")
      ),
    };
  }

  const rawTaxCode = tokens[0]!;
  if (!isValidVietnameseTaxCode(rawTaxCode)) {
    return {
      ok: false,
      errorHtml: ensureTelegramMaxLength(
        [
          `⚠️ <b>Mã số thuế không hợp lệ:</b> <code>${escapeHtml(truncatePlainText(rawTaxCode, 40))}</code>`,
          `MST Việt Nam hợp lệ gồm 10 chữ số (doanh nghiệp, vd: <code>0101234567</code>), 10-3 (chi nhánh, vd: <code>0101234567-001</code>) hoặc 12 chữ số CCCD (hộ kinh doanh, vd: <code>001090123456</code>).`,
          LEGAL_DISCLAIMER_HTML,
        ].join("\n\n")
      ),
    };
  }

  const rawDate = tokens[1]!;
  if (!isValidIsoCalendarDate(rawDate)) {
    return {
      ok: false,
      errorHtml: ensureTelegramMaxLength(
        [
          `⚠️ <b>Ngày hóa đơn không hợp lệ:</b> <code>${escapeHtml(truncatePlainText(rawDate, 40))}</code>`,
          `Vui lòng nhập ngày lịch hợp lệ theo định dạng <code>YYYY-MM-DD</code> (ví dụ: <code>2025-06-15</code>).`,
          LEGAL_DISCLAIMER_HTML,
        ].join("\n\n")
      ),
    };
  }

  let invoiceType: InvoiceType | undefined;
  let invoiceAmountVnd: number | undefined;

  if (tokens.length === 3) {
    const token2 = tokens[2]!;
    const lowered = token2.toLowerCase() as InvoiceType;
    if (VALID_INVOICE_TYPES.has(lowered)) {
      invoiceType = lowered;
    } else {
      const parsedAmount = parseNonNegativeVndAmount(token2);
      if (parsedAmount !== null) {
        invoiceAmountVnd = parsedAmount;
      } else {
        return {
          ok: false,
          errorHtml: ensureTelegramMaxLength(
            [
              `⚠️ <b>Loại hóa đơn hoặc số tiền không hợp lệ:</b> <code>${escapeHtml(truncatePlainText(token2, 40))}</code>`,
              `Loại hóa đơn hợp lệ: <code>vat_einvoice</code>, <code>sales_einvoice</code>, <code>pos_cash_register</code> (hoặc nhập số tiền VND không âm).`,
              LEGAL_DISCLAIMER_HTML,
            ].join("\n\n")
          ),
        };
      }
    }
  } else if (tokens.length === 4) {
    const loweredType = tokens[2]!.toLowerCase() as InvoiceType;
    if (!VALID_INVOICE_TYPES.has(loweredType)) {
      return {
        ok: false,
        errorHtml: ensureTelegramMaxLength(
          [
            `⚠️ <b>Loại hóa đơn không hợp lệ:</b> <code>${escapeHtml(truncatePlainText(tokens[2]!, 40))}</code>`,
            `Loại hóa đơn hợp lệ: <code>vat_einvoice</code>, <code>sales_einvoice</code>, <code>pos_cash_register</code>.`,
            LEGAL_DISCLAIMER_HTML,
          ].join("\n\n")
        ),
      };
    }
    const parsedAmount = parseNonNegativeVndAmount(tokens[3]!);
    if (parsedAmount === null) {
      return {
        ok: false,
        errorHtml: ensureTelegramMaxLength(
          [
            `⚠️ <b>Số tiền hóa đơn không hợp lệ:</b> <code>${escapeHtml(truncatePlainText(tokens[3]!, 40))}</code>`,
            `Vui lòng nhập số tiền VND không âm (ví dụ: <code>25000000</code>).`,
            LEGAL_DISCLAIMER_HTML,
          ].join("\n\n")
        ),
      };
    }
    invoiceType = loweredType;
    invoiceAmountVnd = parsedAmount;
  }

  return {
    ok: true,
    params: {
      tax_code: rawTaxCode.trim(),
      invoice_date: rawDate.trim(),
      ...(invoiceType !== undefined ? { invoice_type: invoiceType } : {}),
      ...(invoiceAmountVnd !== undefined
        ? { invoice_amount_vnd: invoiceAmountVnd }
        : {}),
    },
  };
}

/**
 * Returns today's date in `YYYY-MM-DD` using Vietnam timezone (`Asia/Ho_Chi_Minh`).
 */
export function getVietnamTodayIsoDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * Structural check matching `@dos.ai/law`'s `DosLawApiError` without requiring a runtime value import.
 */
export function isDosLawApiError(error: unknown): error is DosLawApiError {
  if (!(error instanceof Error)) {
    return false;
  }
  const candidate = error as Partial<DosLawApiError>;
  return (
    typeof candidate.status === "number" &&
    Number.isInteger(candidate.status) &&
    (error.name === "DosLawApiError" || "body" in candidate || "code" in candidate)
  );
}

/**
 * Parses a Telegram message into a normalized slash command (stripping `@botname`) and arguments.
 */
export function parseBotCommand(rawText: string): ParsedBotCommand {
  const trimmed = rawText.trim();
  const match = /^\/([a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]*))?$/.exec(
    trimmed
  );
  if (!match) {
    return {
      command: "",
      args: trimmed,
      isSlashCommand: false,
    };
  }
  return {
    command: (match[1] ?? "").toLowerCase(),
    args: (match[2] ?? "").trim(),
    isSlashCommand: true,
  };
}

/**
 * Extracts `cited_doc_number`, optional `cited_article`, and `claim_text` from user input.
 */
export function parseCitationInput(
  rawInput: string,
  asOfDate?: string
): VerifyCitationParams {
  const trimmed = rawInput.trim();
  const pipeIndex = trimmed.indexOf("|");
  const citationPart = (
    pipeIndex >= 0 ? trimmed.slice(0, pipeIndex) : trimmed
  ).trim();
  const claimPart = (
    pipeIndex >= 0 ? trimmed.slice(pipeIndex + 1) : trimmed
  ).trim();

  const docMatch = DOC_NUMBER_RE.exec(citationPart);
  const articleMatch = ARTICLE_RE.exec(citationPart);

  const citedDocNumber = (docMatch?.[1] ?? citationPart).slice(0, 128);
  const citedArticle = articleMatch?.[0]?.trim().slice(0, 128);
  const claimText = (claimPart.length > 0 ? claimPart : trimmed).slice(0, 4000);

  return {
    claim_text: claimText,
    cited_doc_number: citedDocNumber,
    ...(citedArticle ? { cited_article: citedArticle } : {}),
    ...(asOfDate ? { as_of_date: asOfDate } : {}),
  };
}

function clampTemplateQuery(raw: string, maxLength = 200): string {
  const trimmed = raw.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  let end = maxLength;
  const lastCode = trimmed.charCodeAt(end - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  return trimmed.slice(0, end).trim();
}

function splitTargetAndOptionalDate(
  rawArgs: string,
  defaultDate: string
): { target: string; asOfDate: string } {
  const trimmed = rawArgs.trim();
  const match = ISO_DATE_SUFFIX_RE.exec(trimmed);
  if (!match) {
    return { target: trimmed, asOfDate: defaultDate };
  }
  const target = (match[1] ?? "").trim();
  const dateStr = match[2] ?? defaultDate;
  if (!target) {
    return { target: trimmed, asOfDate: defaultDate };
  }
  return { target, asOfDate: dateStr };
}

/**
 * Formats API, rate-limit, quota, AI_DISABLED, and network errors into safe Vietnamese Telegram HTML.
 * When `options.failClosedHold` is true (for `/mst` and `/hoadon`), prepends a fail-closed `CHẶN THANH TOÁN (HOLD)` alert.
 */
export function formatLawApiErrorVi(
  error: unknown,
  secrets: ReadonlyArray<string | undefined> = [],
  options?: { failClosedHold?: boolean }
): string {
  let message: string;

  if (isDosLawApiError(error)) {
    const code = error.code ? String(error.code) : undefined;
    if (code === "AI_DISABLED") {
      message = [
        `🚫 <b>Tính năng AI / tra cứu nâng cao đang tạm tắt (<code>AI_DISABLED</code>).</b>`,
        `Khóa API hiện tại chưa bật quyền truy cập tính năng này. Bạn vẫn có thể tra cứu miễn phí tại <a href="${LUAT_APP_URL}">luat.app</a>.`,
      ].join("\n");
    } else if (error.status === 401 || code === "UNAUTHORIZED") {
      message = [
        `🔐 <b>Lỗi xác thực API (401 Unauthorized).</b>`,
        `Khóa <code>DOS_API_KEY</code> không hợp lệ hoặc đã hết hạn. Quản trị viên bot cần kiểm tra lại khóa tại <a href="https://app.dos.ai">app.dos.ai</a>.`,
      ].join("\n");
    } else if (error.status === 402 || error.errorType === "insufficient_quota") {
      message = [
        `💳 <b>Tài khoản API đã hết hạn mức sử dụng (402 Payment Required).</b>`,
        `Vui lòng nâng cấp hoặc nạp thêm hạn mức tại <a href="https://app.dos.ai">app.dos.ai</a> để tiếp tục truy vấn qua bot.`,
      ].join("\n");
    } else if (error.status === 429 || code === "RATE_LIMITED") {
      const waitHint =
        error.retryAfterSeconds !== undefined
          ? `Vui lòng thử lại sau <b>${error.retryAfterSeconds} giây</b>.`
          : `Vui lòng đợi một chút rồi thử lại.`;
      message = `⏳ <b>Hệ thống đang quá tải yêu cầu (429 Rate Limited).</b>\n${waitHint}`;
    } else if (
      error.status === 400 ||
      code === "INVALID_URI" ||
      code === "INVALID_DATE_RANGE"
    ) {
      message = [
        `⚠️ <b>Tham số hoặc Canonical URI không hợp lệ (${escapeHtml(code ?? String(error.status))}).</b>`,
        `Ví dụ URI chuẩn: <code>vn/nd/2020/123-nd-cp/art-10/cl-2</code> hoặc ngày dạng <code>YYYY-MM-DD</code>.`,
      ].join("\n");
    } else if (error.status === 404 || code === "NOT_FOUND") {
      message = `🔎 <b>Không tìm thấy văn bản, án lệ, biểu mẫu hoặc dữ liệu phù hợp (404).</b>\nHãy thử tìm kiếm rộng hơn bằng lệnh <code>/tra &lt;từ khóa&gt;</code>, <code>/danhmuc &lt;từ khóa&gt;</code>, <code>/anle &lt;từ khóa&gt;</code>, <code>/bieumau &lt;từ khóa&gt;</code> hoặc <code>/hopdong &lt;từ khóa&gt;</code>.`;
    } else if (error.status >= 500) {
      message = `🛠️ <b>Máy chủ tra cứu pháp luật tạm thời gián đoạn (${error.status}).</b>\nVui lòng thử lại sau ít phút.`;
    } else {
      const safeDetail = escapeHtml(
        truncatePlainText(redactSecrets(error.message, secrets), 180)
      );
      message = `⚠️ <b>Không thể hoàn tất yêu cầu (${error.status}):</b> ${safeDetail}`;
    }
  } else {
    const rawDetail = error instanceof Error ? error.message : String(error);
    const isNetworkOrTimeout =
      (error instanceof Error &&
        (error.name === "AbortError" || error.name === "TimeoutError")) ||
      /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|network|timeout/i.test(
        rawDetail
      );

    message = isNetworkOrTimeout
      ? `🌐 <b>Không thể kết nối tới máy chủ tra cứu pháp luật.</b>\nKết nối mạng bị gián đoạn hoặc quá thời gian chờ. Vui lòng thử lại sau.`
      : `⚠️ <b>Đã xảy ra lỗi hệ thống khi xử lý yêu cầu.</b>\nVui lòng thử lại sau ít phút.`;
  }

  const holdPrefix = options?.failClosedHold
    ? `🛑 <b>CHẶN THANH TOÁN (HOLD) — Không thể hoàn tất xác minh rủi ro (fail-closed).</b>\nKhông tự động phê duyệt thanh toán hoặc hạch toán hóa đơn khi hệ thống kiểm tra đang lỗi.\n\n`
    : "";

  const redacted = redactSecrets(`${holdPrefix}${message}`, secrets);
  return ensureTelegramMaxLength(`${redacted}\n\n${LEGAL_DISCLAIMER_HTML}`);
}

function buildUsageHint(
  command:
    | "tra"
    | "danhmuc"
    | "hieuluc"
    | "xacminh"
    | "anle"
    | "mst"
    | "hoadon"
    | "bieumau"
    | "hopdong"
    | "hs"
    | "thutuc"
): string {
  switch (command) {
    case "tra":
      return ensureTelegramMaxLength(
        [
          `ℹ️ <b>Cách dùng <code>/tra</code>:</b>`,
          `Nhập từ khóa, tên văn bản hoặc nội dung pháp lý cần tìm.`,
          `Ví dụ: <code>/tra hóa đơn điện tử khởi tạo từ máy tính tiền</code>`,
          LEGAL_DISCLAIMER_HTML,
        ].join("\n\n")
      );
    case "danhmuc":
      return ensureTelegramMaxLength(
        [
          `ℹ️ <b>Cách dùng <code>/danhmuc</code>:</b>`,
          `Nhập từ khóa tìm kiếm danh mục văn bản pháp luật (<code>q</code>, tối đa ${CATALOG_QUERY_MAX_LENGTH} ký tự) và/hoặc các bộ lọc tùy chọn: <code>domain:&lt;slug&gt;</code>, <code>loai:&lt;doc_type&gt;</code>, <code>nam:&lt;YYYY&gt;</code>.`,
          [
            `Ví dụ:`,
            `• <code>/danhmuc hóa đơn điện tử</code>`,
            `• <code>/danhmuc thuế gtgt domain:tax loai:nd nam:2024</code>`,
            `• <code>/danhmuc loai:vbhn nam:2025</code>`,
          ].join("\n"),
          LEGAL_DISCLAIMER_HTML,
        ].join("\n\n")
      );
    case "hieuluc":
      return ensureTelegramMaxLength(
        [
          `ℹ️ <b>Cách dùng <code>/hieuluc</code>:</b>`,
          `Nhập Canonical URI (bắt đầu bằng <code>vn/</code>) hoặc số hiệu văn bản (có thể kèm ngày <code>YYYY-MM-DD</code> ở cuối).`,
          [
            `Ví dụ:`,
            `• <code>/hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2</code>`,
            `• <code>/hieuluc vn/nd/2020/123-nd-cp 2026-07-01</code>`,
            `• <code>/hieuluc 123/2020/NĐ-CP</code>`,
          ].join("\n"),
          LEGAL_DISCLAIMER_HTML,
        ].join("\n\n")
      );
    case "xacminh":
      return ensureTelegramMaxLength(
        [
          `ℹ️ <b>Cách dùng <code>/xacminh</code>:</b>`,
          `Nhập số hiệu văn bản / điều khoản, hoặc ngăn cách bằng dấu <code>|</code> để kiểm chứng một nhận định cụ thể.`,
          [
            `Ví dụ:`,
            `• <code>/xacminh 123/2020/NĐ-CP</code>`,
            `• <code>/xacminh Điều 10 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số</code>`,
          ].join("\n"),
          LEGAL_DISCLAIMER_HTML,
        ].join("\n\n")
      );
    case "anle":
      return ensureTelegramMaxLength(
        [
          `ℹ️ <b>Cách dùng <code>/anle</code>:</b>`,
          `Nhập từ khóa để tìm Án lệ TANDTC hoặc nhập slug (kebab-case) để xem chi tiết án lệ.`,
          [
            `Ví dụ:`,
            `• <code>/anle tranh chấp đất đai</code>`,
            `• <code>/anle an-le-so-01-2016-al</code>`,
          ].join("\n"),
          CASE_LAW_DISCLAIMER_HTML,
        ].join("\n\n")
      );
    case "mst":
      return ensureTelegramMaxLength(
        [
          `ℹ️ <b>Cách dùng <code>/mst</code>:</b>`,
          `Nhập mã số thuế Việt Nam gồm 10 chữ số (doanh nghiệp), 10-3 (chi nhánh) hoặc 12 chữ số CCCD (hộ kinh doanh).`,
          [
            `Ví dụ:`,
            `• <code>/mst 0101234567</code>`,
            `• <code>/mst 0101234567-001</code>`,
            `• <code>/mst 001090123456</code>`,
          ].join("\n"),
          LEGAL_DISCLAIMER_HTML,
        ].join("\n\n")
      );
    case "hoadon":
      return ensureTelegramMaxLength(
        [
          `ℹ️ <b>Cách dùng <code>/hoadon</code>:</b>`,
          `Định dạng: <code>/hoadon &lt;mst&gt; &lt;YYYY-MM-DD&gt; [loại_hđ] [số_tiền_vnd]</code>`,
          `Loại hóa đơn tùy chọn: <code>vat_einvoice</code>, <code>sales_einvoice</code>, <code>pos_cash_register</code>.`,
          [
            `Ví dụ:`,
            `• <code>/hoadon 0101234567 2025-06-15</code>`,
            `• <code>/hoadon 0101234567 2025-06-15 vat_einvoice 25000000</code>`,
          ].join("\n"),
          LEGAL_DISCLAIMER_HTML,
        ].join("\n\n")
      );
    case "bieumau":
      return ensureTelegramMaxLength(
        [
          `ℹ️ <b>Cách dùng <code>/bieumau</code>:</b>`,
          `Nhập từ khóa để tìm biểu mẫu pháp lý chính thức (<code>*.gov.vn</code>, <code>vbpl.vn</code>, <code>quochoi.vn</code>) hoặc nhập ID biểu mẫu (<code>proc:...</code>, <code>app:...</code>, <code>curated:...</code>) để xem chi tiết.`,
          [
            `Ví dụ:`,
            `• <code>/bieumau đăng ký doanh nghiệp</code>`,
            `• <code>/bieumau proc:1.001234</code>`,
          ].join("\n"),
          LEGAL_DISCLAIMER_HTML,
        ].join("\n\n")
      );
    case "hopdong":
      return ensureTelegramMaxLength(
        [
          `ℹ️ <b>Cách dùng <code>/hopdong</code>:</b>`,
          `Nhập từ khóa để tìm hợp đồng mẫu biên soạn sẵn (.docx) hoặc nhập ID <code>curated:&lt;slug&gt;</code> để xem trường cần điền, lưu ý tuân thủ và liên kết tải <code>.docx</code>.`,
          [
            `Ví dụ:`,
            `• <code>/hopdong hợp đồng lao động</code>`,
            `• <code>/hopdong curated:hdld-khong-xac-dinh-thoi-han</code>`,
          ].join("\n"),
          LEGAL_DISCLAIMER_HTML,
        ].join("\n\n")
      );
    case "hs":
      return ensureTelegramMaxLength(
        [
          `ℹ️ <b>Cách dùng <code>/hs</code>:</b>`,
          `Tra cứu mã HS Việt Nam, thuế suất ưu đãi FTA (21 biểu thuế) và ước tính thuế nhập khẩu.`,
          [
            `Ví dụ:`,
            `• <code>/hs laptop</code> — Tìm mã HS theo từ khóa`,
            `• <code>/hs 8471.30.20</code> — Xem chi tiết mã HS &amp; biểu thuế`,
            `• <code>/hs 84713020 10000 EVFTA</code> — Ước tính thuế nhập khẩu`,
            `• <code>/hs calc 84713020 10000 EVFTA USD 25500</code>`,
          ].join("\n"),
          HS_TARIFF_DISCLAIMER_HTML,
        ].join("\n\n")
      );
    case "thutuc":
      return ensureTelegramMaxLength(
        [
          `ℹ️ <b>Cách dùng <code>/thutuc</code>:</b>`,
          `Tra cứu 7.145 Thủ tục hành chính (TTHC) từ Cổng DVCQG (hồ sơ, thời hạn, lệ phí và cảnh báo căn cứ pháp lý).`,
          [
            `Ví dụ:`,
            `• <code>/thutuc đăng ký doanh nghiệp</code> — Tìm TTHC theo từ khóa`,
            `• <code>/thutuc khai sinh cap:ward toantrinh:true</code> — Lọc theo cấp &amp; trực tuyến toàn trình`,
            `• <code>/thutuc 2.002043.H26</code> — Xem chi tiết theo mã TTHC DVCQG`,
            `• <code>/thutuc 2.002043.H26 2026-06-01</code> — Kiểm tra drift căn cứ tại mốc ngày`,
          ].join("\n"),
          PROCEDURE_DISCLAIMER_HTML,
        ].join("\n\n")
      );
  }
}

async function resolveReplyForCommand(
  parsed: ParsedBotCommand,
  options: HandleUpdateOptions
): Promise<string> {
  const todayIsoDate = (options.getTodayIsoDate ?? getVietnamTodayIsoDate)();

  switch (parsed.command) {
    case "start":
    case "help":
      return formatHelpMessage();

    case "tra": {
      if (!parsed.args) {
        return buildUsageHint("tra");
      }
      const query = parsed.args.slice(0, 1000);
      const pack = await options.lawClient.searchLaws({
        query,
        limit: 5,
      });
      return formatSearchResult(query, pack);
    }

    case "danhmuc": {
      if (!parsed.args) {
        return buildUsageHint("danhmuc");
      }
      const parsedCatalog = parseCatalogCommandArgs(parsed.args);
      if (!parsedCatalog.ok) {
        return parsedCatalog.errorHtml;
      }
      const catalog = await options.lawClient.browseCatalog(
        parsedCatalog.params
      );
      return formatCatalogResult(parsedCatalog.params, catalog);
    }

    case "hieuluc": {
      if (!parsed.args) {
        return buildUsageHint("hieuluc");
      }
      const { target, asOfDate } = splitTargetAndOptionalDate(
        parsed.args,
        todayIsoDate
      );

      if (target.toLowerCase().startsWith("vn/")) {
        const eff = await options.lawClient.checkEffectiveness({
          doc_uri_or_node_uri: target.toLowerCase(),
          as_of_date: asOfDate,
        });
        return formatEffectivenessResult(eff);
      }

      const verifyParams = parseCitationInput(target, asOfDate);
      const verification = await options.lawClient.verifyCitation(verifyParams);
      const resolvedItem = verification.evidence_pack.evidence[0];

      if (!resolvedItem?.node_uri) {
        return ensureTelegramMaxLength(
          [
            `❓ <b>Không xác định được Canonical URI cho “${escapeHtml(truncatePlainText(target, 140))}”.</b>`,
            `Vui lòng nhập số hiệu đầy đủ (ví dụ <code>123/2020/NĐ-CP</code>) hoặc dùng <code>/tra</code> để lấy Canonical URI chính xác, hoặc tra cứu tại <a href="${escapeHtml(buildLuatAppUrl(target))}">luat.app</a>.`,
            LEGAL_DISCLAIMER_HTML,
          ].join("\n\n")
        );
      }

      const eff = await options.lawClient.checkEffectiveness({
        doc_uri_or_node_uri: resolvedItem.node_uri,
        as_of_date: asOfDate,
      });
      return formatEffectivenessResult(eff, {
        resolvedFromCitation: target,
        docNumber: resolvedItem.doc_number,
      });
    }

    case "xacminh": {
      if (!parsed.args) {
        return buildUsageHint("xacminh");
      }
      const verifyParams = parseCitationInput(parsed.args, todayIsoDate);
      const result = await options.lawClient.verifyCitation(verifyParams);
      return formatVerificationResult(parsed.args, result);
    }

    case "anle": {
      if (!parsed.args) {
        return buildUsageHint("anle");
      }
      if (isCaseLawSlugInput(parsed.args)) {
        const slug = parsed.args.trim().toLowerCase();
        try {
          const detail = await options.lawClient.getCaseLawPrecedent(slug);
          return formatCaseLawDetailResult(detail);
        } catch (err) {
          if (
            !isDosLawApiError(err) ||
            (err.status !== 404 && err.code !== "NOT_FOUND")
          ) {
            throw err;
          }
          // Fall back to keyword search when a slug-like input is not found directly.
        }
      }
      const query = parsed.args.trim().slice(0, 300);
      const results = await options.lawClient.searchCaseLawPrecedents({
        q: query,
        limit: 5,
      });
      return formatCaseLawSearchResult(query, results);
    }

    case "mst": {
      if (!parsed.args) {
        return buildUsageHint("mst");
      }
      const rawTaxCode = parsed.args.trim();
      if (!isValidVietnameseTaxCode(rawTaxCode)) {
        return ensureTelegramMaxLength(
          [
            `⚠️ <b>Mã số thuế không hợp lệ:</b> <code>${escapeHtml(truncatePlainText(rawTaxCode, 40))}</code>`,
            `MST Việt Nam hợp lệ gồm 10 chữ số (vd: <code>0101234567</code>), 10-3 (vd: <code>0101234567-001</code>) hoặc 12 chữ số CCCD (vd: <code>001090123456</code>).`,
            LEGAL_DISCLAIMER_HTML,
          ].join("\n\n")
        );
      }
      const risk = await options.lawClient.checkBusinessRisk({
        tax_code: rawTaxCode,
      });
      return formatBusinessRiskResult(risk);
    }

    case "hoadon": {
      if (!parsed.args) {
        return buildUsageHint("hoadon");
      }
      const parsedInvoice = parseInvoiceCommandArgs(parsed.args);
      if (!parsedInvoice.ok) {
        return parsedInvoice.errorHtml;
      }
      const invoiceRisk = await options.lawClient.checkInvoiceVendorRisk(
        parsedInvoice.params
      );
      return formatInvoiceVendorRiskResult(invoiceRisk);
    }

    case "bieumau": {
      if (!parsed.args) {
        return buildUsageHint("bieumau");
      }
      const trimmed = parsed.args.trim();
      if (isValidTemplateId(trimmed)) {
        const detail = await options.lawClient.getTemplate(trimmed);
        return formatTemplateDetailResult(detail, {
          apiBaseUrl: options.apiBaseUrl,
        });
      }
      if (/^(?:proc|app|curated):/i.test(trimmed)) {
        return ensureTelegramMaxLength(
          [
            `⚠️ <b>Mã biểu mẫu không hợp lệ:</b> <code>${escapeHtml(truncatePlainText(trimmed, 80))}</code>`,
            `ID hợp lệ có dạng <code>proc:...</code>, <code>app:...</code> (5–200 ký tự) hoặc <code>curated:&lt;slug&gt;</code> (chữ thường, số, dấu gạch ngang, 9–128 ký tự).`,
            LEGAL_DISCLAIMER_HTML,
          ].join("\n\n")
        );
      }
      const query = clampTemplateQuery(trimmed, 200);
      const list = await options.lawClient.listTemplates({
        q: query,
        limit: 5,
      });
      return formatTemplatesSearchResult(query, list, {
        apiBaseUrl: options.apiBaseUrl,
      });
    }

    case "hopdong": {
      if (!parsed.args) {
        return buildUsageHint("hopdong");
      }
      const trimmed = parsed.args.trim();
      if (isValidCuratedTemplateId(trimmed)) {
        const detail = await options.lawClient.getTemplate(trimmed);
        return formatContractTemplateDetailResult(detail, {
          apiBaseUrl: options.apiBaseUrl,
        });
      }
      if (/^curated:/i.test(trimmed)) {
        return ensureTelegramMaxLength(
          [
            `⚠️ <b>Mã hợp đồng mẫu không hợp lệ:</b> <code>${escapeHtml(truncatePlainText(trimmed, 80))}</code>`,
            `ID hợp lệ phải có dạng <code>curated:&lt;slug&gt;</code> (chỉ gồm chữ thường <code>a-z</code>, số <code>0-9</code> và dấu gạch ngang <code>-</code>, độ dài 9–128 ký tự, vd: <code>curated:hdld-khong-xac-dinh-thoi-han</code>).`,
            LEGAL_DISCLAIMER_HTML,
          ].join("\n\n")
        );
      }
      const query = clampTemplateQuery(trimmed, 200);
      const list = await options.lawClient.listTemplates({
        q: query,
        source_type: "curated_contract",
        limit: 5,
      });
      return formatContractTemplatesSearchResult(query, list, {
        apiBaseUrl: options.apiBaseUrl,
      });
    }

    case "hs": {
      if (!parsed.args) {
        return buildUsageHint("hs");
      }
      const parsedHs = parseHsCommandArgs(parsed.args);
      if (!parsedHs.ok) {
        return parsedHs.errorHtml;
      }
      if (parsedHs.mode === "search") {
        const result = await options.lawClient.searchHsCodes({
          q: parsedHs.query,
          limit: 5,
        });
        return formatHsSearchResult(parsedHs.query, result);
      }
      if (parsedHs.mode === "detail") {
        const detail = await options.lawClient.getHsCodeDetail(
          parsedHs.code,
          parsedHs.regime ? { regime: parsedHs.regime } : undefined
        );
        return formatHsDetailResult(detail, parsedHs.regime);
      }
      const calcResult = await options.lawClient.calculateHsTariff(
        parsedHs.request
      );
      return formatHsCalculateResult(calcResult);
    }

    case "thutuc": {
      if (!parsed.args) {
        return buildUsageHint("thutuc");
      }
      const parsedProc = parseProcedureCommandArgs(parsed.args);
      if (!parsedProc.ok) {
        return parsedProc.errorHtml;
      }
      if (parsedProc.mode === "search") {
        const result = await options.lawClient.searchProcedures(
          parsedProc.params
        );
        return formatProcedureSearchResult(parsedProc.displayLabel, result);
      }
      const detail = await options.lawClient.getProcedure(
        parsedProc.codeOrSlug,
        parsedProc.asOfDate ? { as_of_date: parsedProc.asOfDate } : undefined
      );
      return formatProcedureDetailResult(detail);
    }

    default:
      return ensureTelegramMaxLength(
        [
          `❓ <b>Lệnh không được hỗ trợ:</b> <code>/${escapeHtml(parsed.command)}</code>`,
          `Vui lòng sử dụng <code>/tra</code>, <code>/danhmuc</code>, <code>/hieuluc</code>, <code>/xacminh</code>, <code>/anle</code>, <code>/mst</code>, <code>/hoadon</code>, <code>/bieumau</code>, <code>/hopdong</code>, <code>/hs</code>, <code>/thutuc</code> hoặc xem <code>/help</code>.`,
          LEGAL_DISCLAIMER_HTML,
        ].join("\n\n")
      );
  }
}

/**
 * Pure, testable Telegram update dispatcher routing commands to `@dos.ai/law`.
 */
export async function handleTelegramUpdate(
  update: TelegramUpdate,
  options: HandleUpdateOptions
): Promise<HandleUpdateResult> {
  const message = update.message;
  const rawText = message?.text?.trim();
  if (!message || !rawText) {
    return { handled: false };
  }

  const parsed = parseBotCommand(rawText);
  if (!parsed.isSlashCommand) {
    // In group chats, ignore normal conversation that is not a slash command.
    if (message.chat.type === "group" || message.chat.type === "supergroup") {
      return { handled: false };
    }
    const guideText = ensureTelegramMaxLength(
      [
        `💡 Hãy dùng lệnh <code>/tra</code>, <code>/danhmuc</code>, <code>/hieuluc</code>, <code>/xacminh</code>, <code>/anle</code>, <code>/mst</code>, <code>/hoadon</code>, <code>/bieumau</code>, <code>/hopdong</code>, <code>/hs</code> hoặc <code>/thutuc</code>. Nhấn <code>/help</code> để xem ví dụ.`,
        LEGAL_DISCLAIMER_HTML,
      ].join("\n\n")
    );
    await options.telegram.sendMessage({
      chat_id: message.chat.id,
      text: guideText,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_to_message_id: message.message_id,
    });
    return { handled: true, command: "guide", replyText: guideText };
  }

  const secrets = options.secrets ?? [];
  let replyText: string;
  let hadError = false;

  try {
    replyText = await resolveReplyForCommand(parsed, options);
  } catch (err) {
    hadError = true;
    const rawDetail = err instanceof Error ? err.stack ?? err.message : String(err);
    const redactedLog = redactSecrets(
      `[telegram-law-bot] Command /${parsed.command} failed: ${rawDetail}`,
      secrets
    );
    options.onError?.(redactedLog);
    const failClosedHold =
      parsed.command === "mst" || parsed.command === "hoadon";
    replyText = formatLawApiErrorVi(err, secrets, { failClosedHold });
  }

  const safeReply = ensureTelegramMaxLength(redactSecrets(replyText, secrets));
  await options.telegram.sendMessage({
    chat_id: message.chat.id,
    text: safeReply,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_to_message_id: message.message_id,
  });

  return {
    handled: true,
    command: parsed.command,
    replyText: safeReply,
    error: hadError,
  };
}
