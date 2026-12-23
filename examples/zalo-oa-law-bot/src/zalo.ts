import { createHash, timingSafeEqual } from "node:crypto";
import type {
  BrowseCatalogInput,
  CatalogDocTypeInput,
  CheckInvoiceVendorRiskRequest,
  HsTariffCalculateRequest,
  HsTariffCurrency,
  HsTariffRegime,
  InvoiceType,
  ProcedureLevel,
  SearchProceduresParams,
} from "@dos.ai/law";
import {
  buildLuatAppUrl,
  CASE_LAW_HIERARCHY_DISCLAIMER,
  ensureZaloMaxLength,
  formatBusinessRiskResult,
  formatCaseLawDetailResult,
  formatCaseLawSearchResult,
  formatCatalogResult,
  formatContractDetailResult,
  formatContractSearchResult,
  formatEffectivenessResult,
  formatFailClosedRiskErrorVi,
  formatHelpMessage,
  formatHsCalculateResult,
  formatHsDetailResult,
  formatHsSearchResult,
  formatInvoiceVendorRiskResult,
  formatLawApiErrorVi,
  formatProcedureDetailResult,
  formatProcedureSearchResult,
  formatSearchResult,
  formatTemplateDetailResult,
  formatTemplateSearchResult,
  formatVerificationResult,
  HS_TARIFF_DISCLAIMER_TEXT,
  isDosLawApiError,
  isValidCuratedTemplateId,
  isValidProcedureCodeOrSlug,
  isValidTemplateId,
  LEGAL_DISCLAIMER_TEXT,
  PROCEDURE_DISCLAIMER_TEXT,
  redactSecrets,
  truncatePlainText,
} from "./format.ts";
import {
  checkIsValidCaseLawSlug,
  checkIsValidTaxCode,
  getSingleHeader,
  resolveDocumentUri,
  type LawApiClient,
} from "./sdk.ts";

export const ZALO_SIGNATURE_HEADER = "x-zevent-signature";
export const DEFAULT_ZALO_API_BASE_URL = "https://openapi.zalo.app";
export const ZALO_REPLAY_TOLERANCE_MS = 300_000; // ±5 minutes
export const CATALOG_QUERY_MAX_LENGTH = 160;
export const HS_QUERY_MAX_LENGTH = 200;
export const PROCEDURE_QUERY_MAX_LENGTH = 200;
export const PROCEDURE_MAX_PAGE_SIZE = 50;
export const PROCEDURE_DEFAULT_PAGE_SIZE = 5;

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
const HS_ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const MAX_HS_CODE_RAW_LENGTH = 32;
const MAX_HS_CIF_VALUE = 1e15;
const MAX_HS_EXCHANGE_RATE_VND = 1e9;

const CATALOG_DOMAIN_SLUG_RE = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
const CATALOG_YEAR_RE = /^\d{4}$/;
const CATALOG_INLINE_FILTER_RE = /^(domain|loai|nam|năm):(.*)$/i;
const CATALOG_DOC_TYPE_VALUES: ReadonlySet<CatalogDocTypeInput> =
  new Set<CatalogDocTypeInput>([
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

const MAC_HEADER_RE = /^mac=([0-9a-f]{64})$/i;
const INTEGER_RE = /^[0-9]+$/;
const ISO_DATE_SUFFIX_RE = /^(.*?)\s+(\d{4}-\d{2}-\d{2})$/;
const DOC_NUMBER_RE =
  /(?:^|[\s,;:(])(\d{1,5}\/\d{4}\/[A-Za-z0-9Đđ-]+)(?=$|[\s,;:.)|])/u;
const ARTICLE_RE = /(?:Khoản\s+\d+[a-zđ]?\s+)?Điều\s+\d+[a-zđ]?/iu;

export interface ZaloWebhookEvent {
  app_id?: string;
  event_name?: string;
  timestamp?: string | number;
  sender?: {
    id?: string;
  };
  recipient?: {
    id?: string;
  };
  follower?: {
    id?: string;
  };
  message?: {
    msg_id?: string;
    text?: string;
  };
}

export interface ZaloOaSender {
  sendTextMessage(userId: string, text: string): Promise<unknown>;
}

export interface ZaloClientOptions {
  accessToken: string;
  apiBaseUrl?: string;
  fetchImpl?: typeof globalThis.fetch;
  timeoutMs?: number;
}

interface ZaloApiResponseEnvelope {
  error?: number;
  message?: string;
  data?: unknown;
}

const PERMANENT_ZALO_RECIPIENT_ERROR_CODES = new Set([-213, -230]);

export class ZaloOaApiError extends Error {
  readonly httpStatus: number;
  readonly errorCode?: number;
  readonly permanent: boolean;

  constructor(
    message: string,
    options: { httpStatus: number; errorCode?: number; permanent: boolean }
  ) {
    super(message);
    this.name = "ZaloOaApiError";
    this.httpStatus = options.httpStatus;
    this.errorCode = options.errorCode;
    this.permanent = options.permanent;
  }
}

export interface VerifyZaloSignatureOptions {
  appId: string;
  oaSecret: string;
  rawBody: string | Uint8Array;
  headers: Record<string, string | string[] | undefined>;
  timestamp?: unknown;
  payloadAppId?: unknown;
  toleranceMs?: number;
  nowMs?: number;
}

export interface ZaloSignatureVerificationResult {
  valid: boolean;
  reason?: string;
}

export interface ParsedBotCommand {
  command: string;
  args: string;
  isSlashCommand: boolean;
}

export interface HandleZaloEventOptions {
  lawClient: LawApiClient;
  zalo: ZaloOaSender;
  lawBaseUrl?: string;
  secrets?: ReadonlyArray<string | undefined>;
  getTodayIsoDate?: () => string;
  onError?: (redactedMessage: string) => void;
}

export interface HandleZaloEventResult {
  handled: boolean;
  command?: string;
  userId?: string;
  replyText?: string;
  error?: boolean;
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
 * Computes the expected Zalo OA `X-ZEvent-Signature` (`mac=<sha256_hex>`).
 */
export function computeZaloWebhookSignature(params: {
  appId: string;
  oaSecret: string;
  rawBody: string | Uint8Array;
  timestamp: string | number;
}): string {
  const bodyBuf =
    typeof params.rawBody === "string"
      ? Buffer.from(params.rawBody, "utf8")
      : Buffer.from(params.rawBody);
  const digest = createHash("sha256")
    .update(params.appId, "utf8")
    .update(bodyBuf)
    .update(String(params.timestamp), "utf8")
    .update(params.oaSecret, "utf8")
    .digest("hex");
  return `mac=${digest}`;
}

/**
 * Validates Zalo credentials and `X-ZEvent-Signature` header format prior to JSON parsing.
 */
export function precheckZaloSignatureHeader(
  appId: string,
  oaSecret: string,
  headers: Record<string, string | string[] | undefined>
): ZaloSignatureVerificationResult {
  if (!appId.trim() || !oaSecret.trim()) {
    return { valid: false, reason: "missing_zalo_credentials" };
  }
  const sigHeader = getSingleHeader(headers, ZALO_SIGNATURE_HEADER);
  if (!sigHeader.ok) {
    return { valid: false, reason: sigHeader.reason };
  }
  const rawSig = sigHeader.value?.trim();
  if (!rawSig) {
    return { valid: false, reason: "missing_signature_header" };
  }
  if (!MAC_HEADER_RE.test(rawSig)) {
    return { valid: false, reason: "invalid_signature_format" };
  }
  return { valid: true };
}

/**
 * Performs fail-closed constant-time verification of Zalo OA `X-ZEvent-Signature`.
 *
 * Zalo OA computes: `mac=sha256(appId + rawBody + timestamp + oaSecret)`.
 */
export function verifyZaloWebhookSignature(
  options: VerifyZaloSignatureOptions
): ZaloSignatureVerificationResult {
  const precheck = precheckZaloSignatureHeader(
    options.appId,
    options.oaSecret,
    options.headers
  );
  if (!precheck.valid) {
    return precheck;
  }

  const appId = options.appId.trim();
  const oaSecret = options.oaSecret.trim();

  if (options.payloadAppId !== undefined) {
    if (
      typeof options.payloadAppId !== "string" ||
      options.payloadAppId.trim() !== appId
    ) {
      return { valid: false, reason: "app_id_mismatch" };
    }
  }

  const sigHeader = getSingleHeader(options.headers, ZALO_SIGNATURE_HEADER);
  const sigMatch = MAC_HEADER_RE.exec(sigHeader.ok ? (sigHeader.value?.trim() ?? "") : "");
  if (!sigMatch?.[1]) {
    return { valid: false, reason: "invalid_signature_format" };
  }

  const timestampStr =
    typeof options.timestamp === "number"
      ? Number.isSafeInteger(options.timestamp) && options.timestamp > 0
        ? String(options.timestamp)
        : ""
      : typeof options.timestamp === "string"
        ? options.timestamp.trim()
        : "";
  if (!timestampStr || !INTEGER_RE.test(timestampStr)) {
    return { valid: false, reason: "missing_or_invalid_timestamp" };
  }

  const tsMs = Number.parseInt(timestampStr, 10);
  const nowMs = options.nowMs ?? Date.now();
  const toleranceMs = options.toleranceMs ?? ZALO_REPLAY_TOLERANCE_MS;
  if (
    !Number.isSafeInteger(tsMs) ||
    tsMs <= 0 ||
    !Number.isFinite(nowMs) ||
    !Number.isFinite(toleranceMs) ||
    toleranceMs < 0
  ) {
    return { valid: false, reason: "invalid_timestamp_tolerance" };
  }
  if (Math.abs(nowMs - tsMs) > toleranceMs) {
    return { valid: false, reason: "timestamp_outside_tolerance" };
  }

  const expectedMac = computeZaloWebhookSignature({
    appId,
    oaSecret,
    rawBody: options.rawBody,
    timestamp: timestampStr,
  });
  const expectedBuf = Buffer.from(expectedMac.slice(4), "hex");
  const providedBuf = Buffer.from(sigMatch[1], "hex");

  if (
    expectedBuf.length !== providedBuf.length ||
    !timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return { valid: false, reason: "signature_mismatch" };
  }

  return { valid: true };
}

/**
 * Creates a zero-dependency Zalo OA v3 Customer Service text sender using Node 22+ `fetch`.
 */
export function createZaloOaClient(options: ZaloClientOptions): ZaloOaSender {
  const token = options.accessToken.trim();
  if (!token) {
    throw new Error("ZALO_OA_ACCESS_TOKEN must be a non-empty string.");
  }
  const baseUrl = (
    options.apiBaseUrl?.trim() || DEFAULT_ZALO_API_BASE_URL
  ).replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;

  return {
    async sendTextMessage(userId: string, text: string): Promise<unknown> {
      const cleanedUserId = userId.trim();
      if (!cleanedUserId) {
        throw new Error("Zalo OA recipient user_id must be non-empty.");
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await fetchImpl(`${baseUrl}/v3.0/oa/message/cs`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            access_token: token,
          },
          body: JSON.stringify({
            recipient: { user_id: cleanedUserId },
            message: { text: ensureZaloMaxLength(text) },
          }),
          redirect: "error",
          signal: controller.signal,
        });

        const rawText = await response.text();
        let parsed: ZaloApiResponseEnvelope | undefined;
        if (rawText.length > 0) {
          try {
            parsed = JSON.parse(rawText) as ZaloApiResponseEnvelope;
          } catch {
            parsed = undefined;
          }
        }

        if (!response.ok || parsed?.error !== 0) {
          const detail =
            parsed?.message ??
            (parsed?.error !== undefined
              ? `error ${parsed.error}`
              : response.ok
                ? "invalid_zalo_response_body"
                : `HTTP ${response.status}`);
          const errorCode =
            typeof parsed?.error === "number" ? parsed.error : undefined;
          const permanent =
            errorCode !== undefined &&
            PERMANENT_ZALO_RECIPIENT_ERROR_CODES.has(errorCode);
          throw new ZaloOaApiError(
            redactSecrets(`Zalo OA sendTextMessage failed: ${detail}`, [token]),
            {
              httpStatus: response.status,
              errorCode,
              permanent,
            }
          );
        }

        return parsed;
      } catch (err) {
        if (err instanceof ZaloOaApiError) {
          throw err;
        }
        if (
          err instanceof Error &&
          (err.name === "AbortError" || err.name === "TimeoutError")
        ) {
          throw err;
        }
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(redactSecrets(message, [token]));
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * Parses a Zalo OA message into a normalized slash command and arguments.
 */
export function parseBotCommand(rawText: string): ParsedBotCommand {
  const trimmed = rawText.trim();
  const match = /^\/([a-zA-Z0-9_]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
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
): {
  claim_text: string;
  cited_doc_number: string;
  cited_article?: string;
  as_of_date?: string;
} {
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

const ISO_DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const INVOICE_TYPE_ALIASES: Record<string, InvoiceType> = {
  vat_einvoice: "vat_einvoice",
  vat: "vat_einvoice",
  gtgt: "vat_einvoice",
  hd_gtgt: "vat_einvoice",
  sales_einvoice: "sales_einvoice",
  sales: "sales_einvoice",
  ban_hang: "sales_einvoice",
  banhang: "sales_einvoice",
  bh: "sales_einvoice",
  pos_cash_register: "pos_cash_register",
  pos: "pos_cash_register",
  mtt: "pos_cash_register",
  may_tinh_tien: "pos_cash_register",
};

function isValidCalendarIsoDate(rawDate: string): boolean {
  const match = ISO_DATE_ONLY_RE.exec(rawDate);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

const PLAIN_DIGITS_RE = /^[0-9]+$/;
const THOUSANDS_GROUPED_RE = /^[0-9]{1,3}(?:([.,_])[0-9]{3})(?:\1[0-9]{3})*$/;

function parseInvoiceAmountToken(rawToken: string): number | null {
  const strippedUnit = rawToken
    .trim()
    .toLowerCase()
    .replace(/(?:vnd|đ|d)$/u, "");
  if (
    !PLAIN_DIGITS_RE.test(strippedUnit) &&
    !THOUSANDS_GROUPED_RE.test(strippedUnit)
  ) {
    return null;
  }
  const cleaned = strippedUnit.replace(/[.,_]/g, "");
  const value = Number(cleaned);
  if (!Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  return value;
}

export type ParseInvoiceCommandArgsResult =
  | {
      ok: true;
      taxCode: string;
      invoiceDate: string;
      invoiceType?: InvoiceType;
      invoiceAmountVnd?: number;
    }
  | {
      ok: false;
      reason:
        | "missing_args"
        | "invalid_date"
        | "invalid_optional_arg"
        | "too_many_args";
      detail: string;
    };

/**
 * Parses `/hoadon <mst> <YYYY-MM-DD> [loại_hđ] [số_tiền]` arguments.
 */
export function parseInvoiceCommandArgs(
  rawArgs: string
): ParseInvoiceCommandArgsResult {
  const tokens = rawArgs.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) {
    return {
      ok: false,
      reason: "missing_args",
      detail: "Cần ít nhất MST và ngày lập hóa đơn (YYYY-MM-DD).",
    };
  }
  if (tokens.length > 4) {
    return {
      ok: false,
      reason: "too_many_args",
      detail: "Quá nhiều tham số. Cú pháp: /hoadon <mst> <YYYY-MM-DD> [loại_hđ] [số_tiền]",
    };
  }

  const taxCode = tokens[0]!;
  const invoiceDate = tokens[1]!;
  if (!isValidCalendarIsoDate(invoiceDate)) {
    return {
      ok: false,
      reason: "invalid_date",
      detail: `Ngày hóa đơn “${truncatePlainText(invoiceDate, 32)}” không hợp lệ (cần định dạng YYYY-MM-DD thực tế).`,
    };
  }

  let invoiceType: InvoiceType | undefined;
  let invoiceAmountVnd: number | undefined;

  if (tokens.length >= 3) {
    const token3 = tokens[2]!;
    const mappedType = INVOICE_TYPE_ALIASES[token3.toLowerCase()];
    if (mappedType) {
      invoiceType = mappedType;
    } else if (tokens.length === 3) {
      const amount = parseInvoiceAmountToken(token3);
      if (amount === null) {
        return {
          ok: false,
          reason: "invalid_optional_arg",
          detail: `Tham số “${truncatePlainText(token3, 40)}” không phải loại hóa đơn hợp lệ (vat_einvoice, sales_einvoice, pos_cash_register) hoặc số tiền VND.`,
        };
      }
      invoiceAmountVnd = amount;
    } else {
      return {
        ok: false,
        reason: "invalid_optional_arg",
        detail: `Loại hóa đơn “${truncatePlainText(token3, 40)}” không hợp lệ. Hỗ trợ: vat_einvoice, sales_einvoice, pos_cash_register.`,
      };
    }
  }

  if (tokens.length === 4) {
    const token4 = tokens[3]!;
    const amount = parseInvoiceAmountToken(token4);
    if (amount === null) {
      return {
        ok: false,
        reason: "invalid_optional_arg",
        detail: `Số tiền hóa đơn “${truncatePlainText(token4, 40)}” không hợp lệ (nhập số nguyên VND không âm, ví dụ 25000000).`,
      };
    }
    invoiceAmountVnd = amount;
  }

  return {
    ok: true,
    taxCode,
    invoiceDate,
    ...(invoiceType !== undefined ? { invoiceType } : {}),
    ...(invoiceAmountVnd !== undefined ? { invoiceAmountVnd } : {}),
  };
}

export type ParseCatalogCommandArgsResult =
  | {
      ok: true;
      q?: string;
      domain?: string;
      doc_type?: CatalogDocTypeInput;
      year?: number;
    }
  | {
      ok: false;
      reason:
        | "empty_args"
        | "query_too_long"
        | "invalid_domain"
        | "invalid_doc_type"
        | "invalid_year";
      detail: string;
    };

/**
 * Parses `/danhmuc` arguments: free-text `q` (trimmed, max 160 chars) plus optional
 * inline filters (`domain:<slug>`, `loai:<doc_type>`, `nam:<YYYY>`).
 */
export function parseCatalogCommandArgs(
  rawArgs: string
): ParseCatalogCommandArgsResult {
  const trimmed = rawArgs.trim();
  if (!trimmed) {
    return {
      ok: false,
      reason: "empty_args",
      detail: "Cần nhập từ khóa tìm kiếm (q) hoặc ít nhất một bộ lọc (domain:, loai:, nam:).",
    };
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  let domain: string | undefined;
  let docType: CatalogDocTypeInput | undefined;
  let year: number | undefined;
  const queryTokens: string[] = [];

  for (const token of tokens) {
    const match = CATALOG_INLINE_FILTER_RE.exec(token);
    if (!match) {
      queryTokens.push(token);
      continue;
    }

    const filterKey = (match[1] ?? "").toLowerCase();
    const rawValue = (match[2] ?? "").trim();

    if (filterKey === "domain") {
      const slug = rawValue.toLowerCase();
      if (!slug || slug.length > 64 || !CATALOG_DOMAIN_SLUG_RE.test(slug)) {
        return {
          ok: false,
          reason: "invalid_domain",
          detail: `Bộ lọc domain:${truncatePlainText(rawValue, 40)} không hợp lệ (dùng slug chữ thường không dấu, ví dụ: domain:thue, domain:lao-dong).`,
        };
      }
      domain = slug;
    } else if (filterKey === "loai") {
      const normalizedType = rawValue.toLowerCase();
      if (
        !normalizedType ||
        !CATALOG_DOC_TYPE_VALUES.has(normalizedType as CatalogDocTypeInput)
      ) {
        return {
          ok: false,
          reason: "invalid_doc_type",
          detail: `Bộ lọc loai:${truncatePlainText(rawValue, 40)} không hợp lệ. Hỗ trợ: luat, nd, tt, qd, nq, vbhn, nghi_dinh, thong_tu, van_ban_hop_nhat…`,
        };
      }
      docType = normalizedType as CatalogDocTypeInput;
    } else if (filterKey === "nam" || filterKey === "năm") {
      if (!CATALOG_YEAR_RE.test(rawValue)) {
        return {
          ok: false,
          reason: "invalid_year",
          detail: `Bộ lọc nam:${truncatePlainText(rawValue, 20)} không hợp lệ (cần năm 4 chữ số YYYY, ví dụ: nam:2020).`,
        };
      }
      const parsedYear = Number.parseInt(rawValue, 10);
      if (parsedYear < 1945 || parsedYear > 2100) {
        return {
          ok: false,
          reason: "invalid_year",
          detail: `Năm ban hành ${parsedYear} nằm ngoài phạm vi hợp lệ (1945–2100).`,
        };
      }
      year = parsedYear;
    }
  }

  const q = queryTokens.join(" ").trim();
  if (q.length > CATALOG_QUERY_MAX_LENGTH) {
    return {
      ok: false,
      reason: "query_too_long",
      detail: `Từ khóa tìm kiếm danh mục (q) dài ${q.length} ký tự, vượt quá giới hạn tối đa ${CATALOG_QUERY_MAX_LENGTH} ký tự (sau khi bỏ khoảng trắng đầu/cuối). Vui lòng rút gọn từ khóa rồi thử lại.`,
    };
  }

  return {
    ok: true,
    ...(q.length > 0 ? { q } : {}),
    ...(domain !== undefined ? { domain } : {}),
    ...(docType !== undefined ? { doc_type: docType } : {}),
    ...(year !== undefined ? { year } : {}),
  };
}

/**
 * Normalizes a raw HS code input (`8471.30.20` -> `84713020`), rejecting control chars,
 * path traversal (`..`), letters, or digit counts other than 2, 4, 6, or 8.
 */
export function normalizeHsCodeInput(raw: string): string | null {
  if (typeof raw !== "string" || HS_ASCII_CONTROL_RE.test(raw)) {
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
  if (!trimmed || HS_ASCII_CONTROL_RE.test(trimmed)) {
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

export type ParseHsCommandArgsResult =
  | { ok: true; mode: "search"; query: string }
  | { ok: true; mode: "detail"; code: string; regime?: HsTariffRegime }
  | { ok: true; mode: "calculate"; request: HsTariffCalculateRequest }
  | {
      ok: false;
      reason:
        | "empty_args"
        | "query_too_long"
        | "invalid_hs_code"
        | "invalid_cif"
        | "invalid_regime"
        | "invalid_currency"
        | "missing_exchange_rate"
        | "invalid_exchange_rate"
        | "invalid_args";
      detail: string;
    };

function parseHsCalculateTokens(
  rawCode: string,
  rawCif: string | undefined,
  rawRegime: string | undefined,
  rawCurrency: string | undefined,
  rawExchangeRate: string | undefined
): ParseHsCommandArgsResult {
  const hsCode = normalizeHsCodeInput(rawCode);
  if (!hsCode) {
    return {
      ok: false,
      reason: "invalid_hs_code",
      detail: `Mã HS “${truncatePlainText(rawCode, 40)}” không hợp lệ (cần đúng 2, 4, 6 hoặc 8 chữ số ASCII, ví dụ: 84713020 hoặc 8471.30.20).`,
    };
  }
  if (!rawCif) {
    return {
      ok: false,
      reason: "invalid_cif",
      detail:
        "Thiếu trị giá CIF để tính thuế. Cú pháp: /hs <mã_HS> <trị_giá_CIF> [biểu_thuế] [USD <tỷ_giá>].",
    };
  }
  const cifValue = parsePositiveHsNumber(rawCif, MAX_HS_CIF_VALUE);
  if (cifValue === null) {
    return {
      ok: false,
      reason: "invalid_cif",
      detail: `Trị giá CIF “${truncatePlainText(rawCif, 40)}” không hợp lệ (cần số dương hữu hạn ≤ 10^15, ví dụ: 10000 hoặc 250000000).`,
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
        reason: "invalid_regime",
        detail: `Biểu thuế “${truncatePlainText(rawRegime, 32)}” không hợp lệ. Hỗ trợ 21 biểu thuế chuẩn: ${HS_TARIFF_REGIMES.join(", ")}.`,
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
        reason: "invalid_currency",
        detail: `Đơn vị tiền tệ “${truncatePlainText(effectiveCurrency, 20)}” không hợp lệ (chỉ hỗ trợ VND hoặc USD).`,
      };
    }
    currency = upperCurrency;
    if (currency === "USD") {
      if (!effectiveExchangeRate) {
        return {
          ok: false,
          reason: "missing_exchange_rate",
          detail:
            "Khi dùng tiền tệ USD cần nhập thêm tỷ giá quy đổi VND (ví dụ: /hs 84713020 10000 EVFTA USD 25500).",
        };
      }
      const parsedRate = parsePositiveHsNumber(
        effectiveExchangeRate,
        MAX_HS_EXCHANGE_RATE_VND
      );
      if (parsedRate === null) {
        return {
          ok: false,
          reason: "invalid_exchange_rate",
          detail: `Tỷ giá VND “${truncatePlainText(effectiveExchangeRate, 32)}” không hợp lệ (cần số dương ≤ 10^9).`,
        };
      }
      exchangeRateVnd = parsedRate;
    } else if (effectiveExchangeRate !== undefined) {
      return {
        ok: false,
        reason: "invalid_args",
        detail: "Không cần nhập tỷ giá khi tiền tệ là VND.",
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
 * Parses `/hs` arguments supporting:
 * - Keyword search: `/hs laptop`
 * - HS code detail: `/hs 8471.30.20` or `/hs 84713020 [EVFTA]`
 * - Duty calculation: `/hs 84713020 10000 EVFTA` or `/hs calc 84713020 10000 EVFTA [USD 25500]`
 */
export function parseHsCommandArgs(rawArgs: string): ParseHsCommandArgsResult {
  if (typeof rawArgs !== "string" || HS_ASCII_CONTROL_RE.test(rawArgs)) {
    return {
      ok: false,
      reason: "invalid_args",
      detail: "Tham số /hs chứa ký tự điều khiển không hợp lệ.",
    };
  }
  const trimmed = rawArgs.trim();
  if (!trimmed) {
    return {
      ok: false,
      reason: "empty_args",
      detail: "Cần nhập từ khóa hàng hóa, mã HS (2/4/6/8 chữ số), hoặc cú pháp tính thuế.",
    };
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
        reason: "invalid_args",
        detail:
          "Cú pháp tính thuế: /hs calc <mã_HS> <trị_giá_CIF> [biểu_thuế] [VND|USD <tỷ_giá>]. Ví dụ: /hs calc 84713020 10000 EVFTA",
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
        reason: "invalid_hs_code",
        detail: `Mã HS “${truncatePlainText(firstToken, 40)}” không hợp lệ (cần đúng 2, 4, 6 hoặc 8 chữ số ASCII, ví dụ: 84713020 hoặc 8471.30.20).`,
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
        reason: "invalid_regime",
        detail: `Tham số “${truncatePlainText(secondToken, 32)}” không phải biểu thuế hợp lệ (${HS_TARIFF_REGIMES.join(", ")}) hoặc trị giá CIF hợp lệ.`,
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
      reason: "invalid_args",
      detail:
        "Quá nhiều tham số cho /hs. Cú pháp tính thuế: /hs <mã_HS> <trị_giá_CIF> [biểu_thuế] [VND|USD <tỷ_giá>].",
    };
  }

  if (trimmed.length > HS_QUERY_MAX_LENGTH) {
    return {
      ok: false,
      reason: "query_too_long",
      detail: `Từ khóa tra cứu mã HS dài ${trimmed.length} ký tự, vượt quá giới hạn tối đa ${HS_QUERY_MAX_LENGTH} ký tự.`,
    };
  }

  return { ok: true, mode: "search", query: trimmed };
}

export type ParseProcedureCommandArgsResult =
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
      reason:
        | "empty_args"
        | "invalid_input"
        | "invalid_code_or_slug"
        | "invalid_date"
        | "invalid_level"
        | "invalid_agency_code"
        | "invalid_category"
        | "invalid_full_process"
        | "invalid_page_size"
        | "invalid_page"
        | "query_too_long";
      detail: string;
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

/**
 * Parses `/thutuc` arguments into either a keyword search (`GET /v1/law/procedures`)
 * or an exact DVCQG procedure code/slug lookup (`GET /v1/law/procedures/{codeOrSlug}`),
 * enforcing strict pre-HTTP validation of `ProcedureCodeOrSlug`, `as_of_date`, and `page_size <= 50`.
 */
export function parseProcedureCommandArgs(
  rawArgs: string
): ParseProcedureCommandArgsResult {
  if (HS_ASCII_CONTROL_RE.test(rawArgs)) {
    return {
      ok: false,
      reason: "invalid_input",
      detail: "Tham số /thutuc chứa ký tự điều khiển không hợp lệ.",
    };
  }

  const trimmed = rawArgs.trim();
  if (!trimmed) {
    return {
      ok: false,
      reason: "empty_args",
      detail: "Vui lòng nhập từ khóa tìm kiếm hoặc mã/slug TTHC DVCQG.",
    };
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
          reason: "invalid_code_or_slug",
          detail: `Mã hoặc slug TTHC “${truncatePlainText(val, 60)}” không hợp lệ (chỉ cho phép 1..200 ký tự ASCII chữ, số, '.', '_', '-'; không chứa '..', '/', '\\' hoặc khoảng trắng).`,
        };
      }
      explicitCodeOrSlug = val;
      continue;
    }

    if (key === "ngay" || key === "as_of" || key === "as_of_date" || key === "date") {
      if (!isValidCalendarIsoDate(val)) {
        return {
          ok: false,
          reason: "invalid_date",
          detail: `Ngày as_of_date “${truncatePlainText(val, 40)}” không hợp lệ (cần định dạng YYYY-MM-DD hợp lệ theo lịch).`,
        };
      }
      asOfDate = val;
      continue;
    }

    if (key === "cap" || key === "level") {
      const normalizedLevel = PROCEDURE_LEVEL_ALIASES[val.toLowerCase()];
      if (!normalizedLevel) {
        return {
          ok: false,
          reason: "invalid_level",
          detail: `Cấp thực hiện “${truncatePlainText(val, 40)}” không hợp lệ. Chỉ hỗ trợ: ministry (bo/tw), province (tinh), ward (xa/phuong).`,
        };
      }
      level = normalizedLevel;
      continue;
    }

    if (key === "coquan" || key === "agency" || key === "agency_code") {
      if (!val || val.length > 64) {
        return {
          ok: false,
          reason: "invalid_agency_code",
          detail: "Mã cơ quan (agency_code) phải từ 1 đến 64 ký tự.",
        };
      }
      agencyCode = val;
      continue;
    }

    if (key === "linhvuc" || key === "category") {
      if (!val || val.length > 200) {
        return {
          ok: false,
          reason: "invalid_category",
          detail: "Lĩnh vực (category) phải từ 1 đến 200 ký tự.",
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
          reason: "invalid_full_process",
          detail: `Giá trị full_process “${truncatePlainText(val, 30)}” không hợp lệ (chỉ nhận true hoặc false).`,
        };
      }
      continue;
    }

    if (key === "page_size" || key === "limit") {
      if (!/^\d+$/.test(val)) {
        return {
          ok: false,
          reason: "invalid_page_size",
          detail: `Tham số page_size “${truncatePlainText(val, 20)}” phải là số nguyên từ 1 đến ${PROCEDURE_MAX_PAGE_SIZE}.`,
        };
      }
      const n = Number(val);
      if (n < 1 || n > PROCEDURE_MAX_PAGE_SIZE) {
        return {
          ok: false,
          reason: "invalid_page_size",
          detail: `Tham số page_size (${n}) phải nằm trong khoảng 1..${PROCEDURE_MAX_PAGE_SIZE}.`,
        };
      }
      pageSize = n;
      continue;
    }

    if (key === "page") {
      if (!/^\d+$/.test(val)) {
        return {
          ok: false,
          reason: "invalid_page",
          detail: `Tham số page “${truncatePlainText(val, 20)}” phải là số nguyên từ 1 đến 1000.`,
        };
      }
      const n = Number(val);
      if (n < 1 || n > 1000) {
        return {
          ok: false,
          reason: "invalid_page",
          detail: `Tham số page (${n}) phải nằm trong khoảng 1..1000.`,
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
        if (!isValidCalendarIsoDate(candidateDate)) {
          return {
            ok: false,
            reason: "invalid_date",
            detail: `Ngày as_of_date “${candidateDate}” không hợp lệ theo lịch.`,
          };
        }
        asOfDate = candidateDate;
      } else {
        return {
          ok: false,
          reason: "invalid_code_or_slug",
          detail:
            "Không kết hợp thêm từ khóa tự do khi tra cứu chi tiết bằng mã/slug TTHC (chỉ hỗ trợ thêm ngày YYYY-MM-DD).",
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

  // Check trailing ISO date on a 2-token detail call like `/thutuc 2.002043.H26 2026-06-01`
  if (
    !hasSearchFilters &&
    asOfDate === undefined &&
    queryTokens.length === 2 &&
    /^\d{4}-\d{2}-\d{2}$/.test(queryTokens[1] ?? "")
  ) {
    const candidateDate = queryTokens[1] ?? "";
    if (!isValidCalendarIsoDate(candidateDate)) {
      return {
        ok: false,
        reason: "invalid_date",
        detail: `Ngày as_of_date “${candidateDate}” không hợp lệ theo lịch.`,
      };
    }
    const candidateCode = queryTokens[0] ?? "";
    if (
      SUSPICIOUS_PATH_OR_CODE_RE.test(candidateCode) ||
      !isValidProcedureCodeOrSlug(candidateCode)
    ) {
      return {
        ok: false,
        reason: "invalid_code_or_slug",
        detail: `Mã hoặc slug TTHC “${truncatePlainText(candidateCode, 60)}” không hợp lệ (chỉ cho phép 1..200 ký tự ASCII chữ, số, '.', '_', '-'; không chứa '..', '/', '\\' hoặc khoảng trắng).`,
      };
    }
    return {
      ok: true,
      mode: "detail",
      codeOrSlug: candidateCode,
      asOfDate: candidateDate,
    };
  }

  // Single token without search filters: check suspicious traversal/code injection or exact code/slug
  if (!hasSearchFilters && queryTokens.length === 1) {
    const single = queryTokens[0] ?? "";
    if (SUSPICIOUS_PATH_OR_CODE_RE.test(single)) {
      return {
        ok: false,
        reason: "invalid_code_or_slug",
        detail: `Mã hoặc slug TTHC “${truncatePlainText(single, 60)}” không hợp lệ (không cho phép '..', '/', '\\', '?', '#', '%' hoặc ký tự đặc biệt).`,
      };
    }
    if (DVCQG_CODE_LIKE_RE.test(single) || DVCQG_SLUG_LIKE_RE.test(single)) {
      if (!isValidProcedureCodeOrSlug(single)) {
        return {
          ok: false,
          reason: "invalid_code_or_slug",
          detail: `Mã hoặc slug TTHC “${truncatePlainText(single, 60)}” không hợp lệ (tối đa 200 ký tự ASCII hợp lệ, không chứa '..').`,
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
      reason: "invalid_date",
      detail:
        "Tham số as_of_date chỉ áp dụng khi tra cứu chi tiết theo mã hoặc slug TTHC (ví dụ: /thutuc 2.002043.H26 2026-06-01).",
    };
  }

  const query = queryTokens.join(" ").trim();
  if (query.length > PROCEDURE_QUERY_MAX_LENGTH) {
    return {
      ok: false,
      reason: "query_too_long",
      detail: `Từ khóa tra cứu TTHC dài ${query.length} ký tự, vượt quá giới hạn tối đa ${PROCEDURE_QUERY_MAX_LENGTH} ký tự.`,
    };
  }

  if (!query && !hasSearchFilters) {
    return {
      ok: false,
      reason: "empty_args",
      detail: "Vui lòng nhập từ khóa tìm kiếm hoặc mã/slug TTHC DVCQG.",
    };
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
      return ensureZaloMaxLength(
        [
          `ℹ️ Cách dùng /tra:`,
          `Nhập từ khóa, tên văn bản hoặc nội dung pháp lý cần tìm.`,
          `Ví dụ: /tra hóa đơn điện tử khởi tạo từ máy tính tiền`,
          LEGAL_DISCLAIMER_TEXT,
        ].join("\n\n")
      );
    case "danhmuc":
      return ensureZaloMaxLength(
        [
          `ℹ️ Cách dùng /danhmuc:`,
          `Nhập từ khóa tìm kiếm danh mục văn bản (tối đa ${CATALOG_QUERY_MAX_LENGTH} ký tự) và tùy chọn bộ lọc nhanh: domain:<slug>, loai:<doc_type>, nam:<YYYY>.`,
          [
            `Ví dụ:`,
            `• /danhmuc hóa đơn điện tử`,
            `• /danhmuc hóa đơn điện tử domain:thue loai:nd nam:2020`,
            `• /danhmuc domain:lao-dong loai:luat`,
          ].join("\n"),
          LEGAL_DISCLAIMER_TEXT,
        ].join("\n\n")
      );
    case "hieuluc":
      return ensureZaloMaxLength(
        [
          `ℹ️ Cách dùng /hieuluc:`,
          `Nhập Canonical URI (bắt đầu bằng vn/) hoặc số hiệu văn bản (có thể kèm ngày YYYY-MM-DD ở cuối).`,
          [
            `Ví dụ:`,
            `• /hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2`,
            `• /hieuluc vn/nd/2020/123-nd-cp 2026-07-01`,
            `• /hieuluc 123/2020/NĐ-CP`,
          ].join("\n"),
          LEGAL_DISCLAIMER_TEXT,
        ].join("\n\n")
      );
    case "xacminh":
      return ensureZaloMaxLength(
        [
          `ℹ️ Cách dùng /xacminh:`,
          `Nhập số hiệu văn bản / điều khoản, hoặc ngăn cách bằng dấu | để kiểm chứng một nhận định cụ thể.`,
          [
            `Ví dụ:`,
            `• /xacminh 123/2020/NĐ-CP`,
            `• /xacminh Điều 10 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số`,
          ].join("\n"),
          LEGAL_DISCLAIMER_TEXT,
        ].join("\n\n")
      );
    case "anle":
      return ensureZaloMaxLength(
        [
          `ℹ️ Cách dùng /anle:`,
          `Nhập từ khóa để tìm kiếm Án lệ TANDTC hoặc nhập slug chuẩn để xem chi tiết án lệ.`,
          [
            `Ví dụ:`,
            `• /anle hợp đồng tín dụng`,
            `• /anle an-le-so-01-2016-al`,
          ].join("\n"),
          CASE_LAW_HIERARCHY_DISCLAIMER,
        ].join("\n\n")
      );
    case "mst":
      return ensureZaloMaxLength(
        [
          `ℹ️ Cách dùng /mst:`,
          `Nhập mã số thuế Việt Nam hợp lệ (10 chữ số doanh nghiệp, 10-3 chi nhánh, hoặc 12 chữ số CCCD hộ kinh doanh).`,
          [
            `Ví dụ:`,
            `• /mst 0101234567`,
            `• /mst 0101234567-001`,
            `• /mst 001090012345`,
          ].join("\n"),
          LEGAL_DISCLAIMER_TEXT,
        ].join("\n\n")
      );
    case "hoadon":
      return ensureZaloMaxLength(
        [
          `ℹ️ Cách dùng /hoadon:`,
          `Cú pháp: /hoadon <mst> <YYYY-MM-DD> [loại_hđ] [số_tiền]`,
          `Loại hóa đơn hỗ trợ: vat_einvoice, sales_einvoice, pos_cash_register.`,
          [
            `Ví dụ:`,
            `• /hoadon 0101234567 2026-03-15`,
            `• /hoadon 0101234567 2026-03-15 vat_einvoice 25000000`,
          ].join("\n"),
          LEGAL_DISCLAIMER_TEXT,
        ].join("\n\n")
      );
    case "bieumau":
      return ensureZaloMaxLength(
        [
          `ℹ️ Cách dùng /bieumau:`,
          `Nhập từ khóa để tìm kiếm biểu mẫu pháp lý chính thức hoặc nhập mã biểu mẫu (proc:..., app:..., curated:...) để xem chi tiết.`,
          [
            `Ví dụ:`,
            `• /bieumau đăng ký doanh nghiệp`,
            `• /bieumau proc:1.001526`,
            `• /bieumau app:nd-168-2025-pl1`,
          ].join("\n"),
          LEGAL_DISCLAIMER_TEXT,
        ].join("\n\n")
      );
    case "hopdong":
      return ensureZaloMaxLength(
        [
          `ℹ️ Cách dùng /hopdong:`,
          `Nhập từ khóa để tìm kiếm hợp đồng mẫu chuẩn hóa hoặc nhập mã curated:<slug> để xem chi tiết, trường cần điền và liên kết tải .docx.`,
          [
            `Ví dụ:`,
            `• /hopdong lao động`,
            `• /hopdong curated:hop-dong-lao-dong`,
          ].join("\n"),
          LEGAL_DISCLAIMER_TEXT,
        ].join("\n\n")
      );
    case "hs":
      return ensureZaloMaxLength(
        [
          `ℹ️ Cách dùng /hs:`,
          `Tra cứu mã HS Việt Nam, thuế suất ưu đãi FTA (21 biểu thuế) và ước tính thuế nhập khẩu.`,
          [
            `Ví dụ:`,
            `• /hs laptop (tìm mã HS theo từ khóa)`,
            `• /hs 8471.30.20 (xem chi tiết mã HS & biểu thuế)`,
            `• /hs 84713020 10000 EVFTA (ước tính thuế nhập khẩu)`,
            `• /hs calc 84713020 10000 EVFTA USD 25500`,
          ].join("\n"),
          HS_TARIFF_DISCLAIMER_TEXT,
        ].join("\n\n")
      );
    case "thutuc":
      return ensureZaloMaxLength(
        [
          `ℹ️ Cách dùng /thutuc:`,
          `Tra cứu 7.145 Thủ tục hành chính (TTHC) từ Cổng DVCQG (hồ sơ, thời hạn, lệ phí và cảnh báo căn cứ pháp lý).`,
          [
            `Ví dụ:`,
            `• /thutuc đăng ký doanh nghiệp (tìm theo từ khóa)`,
            `• /thutuc đăng ký khai sinh cap:ward toantrinh:true`,
            `• /thutuc 2.002043.H26 (xem chi tiết theo mã TTHC DVCQG)`,
            `• /thutuc 2.002043.H26 2026-06-01 (kiểm tra drift căn cứ tại mốc ngày)`,
          ].join("\n"),
          PROCEDURE_DISCLAIMER_TEXT,
        ].join("\n\n")
      );
  }
}

async function resolveReplyForCommand(
  parsed: ParsedBotCommand,
  options: HandleZaloEventOptions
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
        if (parsedCatalog.reason === "empty_args") {
          return buildUsageHint("danhmuc");
        }
        return ensureZaloMaxLength(
          [
            `⚠️ Tham số /danhmuc không hợp lệ`,
            parsedCatalog.detail,
            `Ví dụ: /danhmuc hóa đơn điện tử domain:thue loai:nd nam:2020`,
            LEGAL_DISCLAIMER_TEXT,
          ].join("\n\n")
        );
      }

      const catalogParams: BrowseCatalogInput = {
        ...(parsedCatalog.q !== undefined ? { q: parsedCatalog.q } : {}),
        ...(parsedCatalog.domain !== undefined
          ? { domain: parsedCatalog.domain }
          : {}),
        ...(parsedCatalog.doc_type !== undefined
          ? { doc_type: parsedCatalog.doc_type }
          : {}),
        ...(parsedCatalog.year !== undefined ? { year: parsedCatalog.year } : {}),
        limit: 5,
      };
      const catalogResult = await options.lawClient.browseCatalog(catalogParams);
      return formatCatalogResult(parsedCatalog, catalogResult);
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

      if (
        !verification.citation_exists ||
        verification.verdict === "not_found" ||
        !resolvedItem?.node_uri
      ) {
        return ensureZaloMaxLength(
          [
            `❓ Không xác định được Canonical URI cho “${truncatePlainText(target, 140)}”.`,
            `Vui lòng nhập số hiệu đầy đủ (ví dụ 123/2020/NĐ-CP), dùng /tra để lấy URI chuẩn, hoặc tra cứu tại ${buildLuatAppUrl(target)}`,
            LEGAL_DISCLAIMER_TEXT,
          ].join("\n\n")
        );
      }

      const targetUri = verifyParams.cited_article
        ? resolvedItem.node_uri
        : await resolveDocumentUri(resolvedItem.node_uri);
      const eff = await options.lawClient.checkEffectiveness({
        doc_uri_or_node_uri: targetUri,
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
      const cleaned = parsed.args.trim();
      if (await checkIsValidCaseLawSlug(cleaned)) {
        try {
          const detail = await options.lawClient.getCaseLawPrecedent(cleaned);
          return formatCaseLawDetailResult(detail);
        } catch (err) {
          if (
            isDosLawApiError(err) &&
            (err.status === 404 || err.code === "NOT_FOUND")
          ) {
            const fallbackQuery = cleaned.slice(0, 300);
            const searchResult =
              await options.lawClient.searchCaseLawPrecedents({
                q: fallbackQuery,
                limit: 5,
              });
            return formatCaseLawSearchResult(fallbackQuery, searchResult);
          }
          throw err;
        }
      }
      const query = cleaned.slice(0, 300);
      const searchResult = await options.lawClient.searchCaseLawPrecedents({
        q: query,
        limit: 5,
      });
      return formatCaseLawSearchResult(query, searchResult);
    }

    case "mst": {
      if (!parsed.args) {
        return buildUsageHint("mst");
      }
      const rawTaxCode = parsed.args.trim();
      if (!(await checkIsValidTaxCode(rawTaxCode))) {
        return ensureZaloMaxLength(
          [
            `🛑 CHẶN GIAO DỊCH (HOLD — FAIL-CLOSED): Mã số thuế không hợp lệ`,
            `Giá trị “${truncatePlainText(rawTaxCode, 60)}” không đúng định dạng MST Việt Nam (10 chữ số doanh nghiệp, 10-3 chi nhánh, hoặc 12 chữ số CCCD hộ kinh doanh).`,
            `Không tiếp tục giao dịch/duyệt đối tác cho đến khi cung cấp MST hợp lệ.`,
            LEGAL_DISCLAIMER_TEXT,
          ].join("\n\n")
        );
      }
      const riskResult = await options.lawClient.checkBusinessRisk({
        tax_code: rawTaxCode,
      });
      return formatBusinessRiskResult(riskResult);
    }

    case "hoadon": {
      if (!parsed.args) {
        return buildUsageHint("hoadon");
      }
      const parsedInvoice = parseInvoiceCommandArgs(parsed.args);
      if (!parsedInvoice.ok) {
        return ensureZaloMaxLength(
          [
            `🛑 CHẶN THANH TOÁN (HOLD — FAIL-CLOSED): Tham số kiểm tra hóa đơn không hợp lệ`,
            parsedInvoice.detail,
            `Ví dụ: /hoadon 0101234567 2026-03-15 vat_einvoice 25000000`,
            LEGAL_DISCLAIMER_TEXT,
          ].join("\n\n")
        );
      }
      if (!(await checkIsValidTaxCode(parsedInvoice.taxCode))) {
        return ensureZaloMaxLength(
          [
            `🛑 CHẶN THANH TOÁN (HOLD — FAIL-CLOSED): Mã số thuế người bán không hợp lệ`,
            `Giá trị “${truncatePlainText(parsedInvoice.taxCode, 60)}” không đúng định dạng MST Việt Nam (10, 10-3, hoặc 12 chữ số CCCD).`,
            `Không duyệt thanh toán cho đến khi xác minh lại MST hợp lệ.`,
            LEGAL_DISCLAIMER_TEXT,
          ].join("\n\n")
        );
      }
      const invoiceReq: CheckInvoiceVendorRiskRequest = {
        tax_code: parsedInvoice.taxCode,
        invoice_date: parsedInvoice.invoiceDate,
        ...(parsedInvoice.invoiceType !== undefined
          ? { invoice_type: parsedInvoice.invoiceType }
          : {}),
        ...(parsedInvoice.invoiceAmountVnd !== undefined
          ? { invoice_amount_vnd: parsedInvoice.invoiceAmountVnd }
          : {}),
      };
      const invoiceResult =
        await options.lawClient.checkInvoiceVendorRisk(invoiceReq);
      return formatInvoiceVendorRiskResult(invoiceResult);
    }

    case "bieumau": {
      if (!parsed.args) {
        return buildUsageHint("bieumau");
      }
      const cleaned = parsed.args.trim();
      const formatOpts = options.lawBaseUrl
        ? { pinnedBaseUrl: options.lawBaseUrl }
        : undefined;
      if (isValidTemplateId(cleaned)) {
        const detail = await options.lawClient.getTemplate(cleaned);
        return formatTemplateDetailResult(detail, formatOpts);
      }
      const query = cleaned.slice(0, 200);
      const listResult = await options.lawClient.listTemplates({
        q: query,
        limit: 5,
      });
      return formatTemplateSearchResult(query, listResult, formatOpts);
    }

    case "hopdong": {
      if (!parsed.args) {
        return buildUsageHint("hopdong");
      }
      const cleaned = parsed.args.trim();
      const formatOpts = options.lawBaseUrl
        ? { pinnedBaseUrl: options.lawBaseUrl }
        : undefined;
      if (isValidCuratedTemplateId(cleaned)) {
        const detail = await options.lawClient.getTemplate(cleaned);
        return formatContractDetailResult(detail, formatOpts);
      }
      const query = cleaned.slice(0, 200);
      const listResult = await options.lawClient.listTemplates({
        q: query,
        source_type: "curated_contract",
        limit: 5,
      });
      return formatContractSearchResult(query, listResult, formatOpts);
    }

    case "hs": {
      if (!parsed.args) {
        return buildUsageHint("hs");
      }
      const parsedHs = parseHsCommandArgs(parsed.args);
      if (!parsedHs.ok) {
        if (parsedHs.reason === "empty_args") {
          return buildUsageHint("hs");
        }
        return ensureZaloMaxLength(
          [
            `⚠️ Tham số /hs không hợp lệ`,
            parsedHs.detail,
            `Ví dụ: /hs laptop | /hs 8471.30.20 | /hs 84713020 10000 EVFTA`,
            HS_TARIFF_DISCLAIMER_TEXT,
          ].join("\n\n")
        );
      }

      if (parsedHs.mode === "search") {
        const searchResult = await options.lawClient.searchHsCodes({
          q: parsedHs.query,
          limit: 5,
        });
        return formatHsSearchResult(parsedHs.query, searchResult);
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
        if (parsedProc.reason === "empty_args") {
          return buildUsageHint("thutuc");
        }
        return ensureZaloMaxLength(
          [
            `⚠️ Tham số /thutuc không hợp lệ`,
            parsedProc.detail,
            `Ví dụ: /thutuc đăng ký doanh nghiệp | /thutuc 2.002043.H26 2026-06-01`,
            PROCEDURE_DISCLAIMER_TEXT,
          ].join("\n\n")
        );
      }

      if (parsedProc.mode === "search") {
        const searchResult = await options.lawClient.searchProcedures(
          parsedProc.params
        );
        return formatProcedureSearchResult(
          parsedProc.displayLabel,
          searchResult
        );
      }

      const detail = await options.lawClient.getProcedure(
        parsedProc.codeOrSlug,
        parsedProc.asOfDate ? { as_of_date: parsedProc.asOfDate } : undefined
      );
      return formatProcedureDetailResult(detail);
    }

    default:
      return ensureZaloMaxLength(
        [
          `❓ Lệnh không được hỗ trợ: /${parsed.command}`,
          `Vui lòng sử dụng /tra, /danhmuc, /hieuluc, /xacminh, /anle, /mst, /hoadon, /bieumau, /hopdong, /hs, /thutuc hoặc xem /help.`,
          LEGAL_DISCLAIMER_TEXT,
        ].join("\n\n")
      );
  }
}

/**
 * Pure, testable Zalo OA webhook event dispatcher routing commands to `@dos.ai/law`.
 */
export async function handleZaloWebhookEvent(
  event: ZaloWebhookEvent,
  options: HandleZaloEventOptions
): Promise<HandleZaloEventResult> {
  if (event.event_name === "follow") {
    const rawFollowerId = event.follower?.id ?? event.sender?.id;
    const followerId =
      typeof rawFollowerId === "string" ? rawFollowerId.trim() : "";
    if (!followerId) {
      return { handled: false };
    }
    const welcome = formatHelpMessage();
    await options.zalo.sendTextMessage(followerId, welcome);
    return {
      handled: true,
      command: "help",
      userId: followerId,
      replyText: welcome,
    };
  }

  if (event.event_name !== "user_send_text") {
    return { handled: false };
  }

  const userId =
    typeof event.sender?.id === "string" ? event.sender.id.trim() : "";
  const rawText =
    typeof event.message?.text === "string" ? event.message.text.trim() : "";
  if (!userId || !rawText) {
    return { handled: false };
  }

  const parsed = parseBotCommand(rawText);
  if (!parsed.isSlashCommand) {
    const guideText = ensureZaloMaxLength(
      [
        `💡 Hãy dùng lệnh /tra <nội dung>, /danhmuc <từ khóa q>, /hieuluc <uri_hoặc_số_hiệu> [YYYY-MM-DD], /xacminh <trích dẫn>, /anle <từ khóa | slug>, /mst <mã số thuế>, /hoadon <mst> <YYYY-MM-DD>, /bieumau <từ khóa | id>, /hopdong <từ khóa | curated:slug>, /hs <từ khóa | mã HS>, hoặc /thutuc <từ khóa | mã TTHC>. Nhắn /help để xem ví dụ.`,
        LEGAL_DISCLAIMER_TEXT,
      ].join("\n\n")
    );
    await options.zalo.sendTextMessage(userId, guideText);
    return {
      handled: true,
      command: "guide",
      userId,
      replyText: guideText,
    };
  }

  const secrets = options.secrets ?? [];
  let replyText: string;
  let hadError = false;

  try {
    replyText = await resolveReplyForCommand(parsed, options);
  } catch (err) {
    hadError = true;
    const rawDetail =
      err instanceof Error ? (err.stack ?? err.message) : String(err);
    options.onError?.(
      redactSecrets(
        `[zalo-oa-law-bot] Command /${parsed.command} failed: ${rawDetail}`,
        secrets
      )
    );
    replyText =
      parsed.command === "mst" || parsed.command === "hoadon"
        ? formatFailClosedRiskErrorVi(parsed.command, err, secrets)
        : formatLawApiErrorVi(err, secrets);
  }

  const safeReply = ensureZaloMaxLength(redactSecrets(replyText, secrets));
  await options.zalo.sendTextMessage(userId, safeReply);

  return {
    handled: true,
    command: parsed.command,
    userId,
    replyText: safeReply,
    error: hadError,
  };
}
