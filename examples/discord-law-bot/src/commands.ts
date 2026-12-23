import type {
  BrowseCatalogOutput,
  CatalogDocTypeInput,
  CheckEffectivenessResponse,
  DosLawApiError,
  EvidencePack,
  HsCodeDetail,
  HsCodeSearchResponse,
  HsTariffCalculateRequest,
  HsTariffCalculateResponse,
  HsTariffCurrency,
  HsTariffRegime,
  ProcedureDetail,
  ProcedureLevel,
  SearchProceduresParams,
  SearchProceduresResponse,
  TemplateDetail,
  TemplatesListResponse,
  VerifyCitationParams,
  VerifyCitationResponse,
} from "@dos.ai/law";
import {
  resolveCitationEffectivenessUri,
  type LawApiClient,
} from "./sdk.ts";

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

export type CommandName =
  | "help"
  | "tra"
  | "danhmuc"
  | "hieuluc"
  | "xacminh"
  | "bieumau"
  | "hopdong"
  | "hs"
  | "thutuc";

export interface CatalogFilterOptions {
  domain?: string;
  docType?: string;
  year?: string;
}

export interface ParsedCatalogQuery {
  q?: string;
  domain?: string;
  docType?: CatalogDocTypeInput;
  year?: number;
}

export type CatalogParseResult =
  | { ok: true; value: ParsedCatalogQuery }
  | { ok: false; reason: "empty" }
  | { ok: false; reason: "query_too_long"; length: number; maxLength: number }
  | {
      ok: false;
      reason: "invalid_filter";
      field: "domain" | "loai" | "nam";
      rawValue: string;
    };

export interface ParsedLawCommand {
  command: string;
  args: string;
  recognized: boolean;
}

export type CommandOutcome =
  | { kind: "help" }
  | {
      kind: "usage";
      command:
        | "tra"
        | "danhmuc"
        | "hieuluc"
        | "xacminh"
        | "bieumau"
        | "hopdong"
        | "hs"
        | "thutuc";
    }
  | { kind: "invalid_date"; rawDate: string }
  | { kind: "invalid_catalog_query"; length: number; maxLength: number }
  | {
      kind: "invalid_catalog_filter";
      field: "domain" | "loai" | "nam";
      rawValue: string;
    }
  | { kind: "unknown"; rawCommand: string }
  | { kind: "search"; query: string; pack: EvidencePack }
  | {
      kind: "catalog";
      query?: string;
      filters: {
        domain?: string;
        doc_type?: CatalogDocTypeInput;
        year?: number;
      };
      result: BrowseCatalogOutput;
    }
  | {
      kind: "effectiveness";
      result: CheckEffectivenessResponse;
      resolvedFromCitation?: string;
      docNumber?: string;
    }
  | { kind: "unresolvable_citation"; target: string }
  | { kind: "verification"; rawInput: string; result: VerifyCitationResponse }
  | {
      kind: "template_list";
      command: "bieumau" | "hopdong";
      query: string;
      result: TemplatesListResponse;
    }
  | {
      kind: "template_detail";
      command: "bieumau" | "hopdong";
      template: TemplateDetail;
    }
  | { kind: "hs_search"; query: string; result: HsCodeSearchResponse }
  | { kind: "hs_detail"; detail: HsCodeDetail; regime?: HsTariffRegime }
  | { kind: "hs_calculate"; result: HsTariffCalculateResponse }
  | {
      kind: "thutuc_search";
      queryLabel: string;
      result: SearchProceduresResponse;
    }
  | { kind: "thutuc_detail"; detail: ProcedureDetail }
  | {
      kind: "error";
      status?: number;
      code?: string;
      summaryVi: string;
      detailVi: string;
      ephemeral: true;
    };

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_LIKE_TOKEN_RE = /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})$/;
const DOC_NUMBER_RE =
  /(?:^|[\s,;:(])(\d{1,5}(?:\/\d{4})?\/(?=[A-Za-z0-9Đđ-]*[A-Za-zĐđ])[A-Za-z0-9Đđ-]+)(?=$|[\s,;:.)|])/u;
const ARTICLE_RE = /(?:Khoản\s+\d+[a-zđ]?\s+)?Điều\s+\d+[a-zđ]?/iu;
const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const CURATED_TEMPLATE_ID_RE = /^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TEMPLATE_ID_RE =
  /^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$/;
const CATALOG_DOMAIN_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const CATALOG_YEAR_RE = /^\d{4}$/;
const CATALOG_YEAR_MIN = 1945;
const CATALOG_YEAR_MAX = 2100;
const CATALOG_DOC_TYPE_MAP: Record<CatalogDocTypeInput, true> = {
  hp: true,
  bl: true,
  luat: true,
  nq: true,
  pl: true,
  l: true,
  nd: true,
  qd: true,
  tt: true,
  ttlt: true,
  ct: true,
  vbhn: true,
  cv: true,
  tb: true,
  khac: true,
  hien_phap: true,
  bo_luat: true,
  nghi_quyet: true,
  phap_lenh: true,
  lenh: true,
  nghi_dinh: true,
  quyet_dinh: true,
  thong_tu: true,
  thong_tu_lien_tich: true,
  chi_thi: true,
  van_ban_hop_nhat: true,
  cong_van: true,
  thong_bao: true,
};
const VALID_CATALOG_DOC_TYPES: ReadonlySet<string> = new Set(
  Object.keys(CATALOG_DOC_TYPE_MAP)
);

/**
 * Parses `/danhmuc` free-text `q` (`1..160` chars after trim) and optional inline filters
 * (`domain:<slug>`, `loai:<doc_type>`, `nam:<YYYY>`), rejecting oversized `q` or invalid filters
 * before any HTTP call.
 */
export function parseCatalogArgs(
  rawArgs: string,
  explicitFilters?: CatalogFilterOptions
): CatalogParseResult {
  const tokens = rawArgs.trim() ? rawArgs.trim().split(/\s+/) : [];
  const freeTextTokens: string[] = [];
  let domain: string | undefined;
  let docType: CatalogDocTypeInput | undefined;
  let year: number | undefined;

  const applyFilter = (
    field: "domain" | "loai" | "nam",
    rawValue: string
  ): CatalogParseResult | null => {
    const cleaned = rawValue.trim();
    if (!cleaned || ASCII_CONTROL_RE.test(cleaned)) {
      return { ok: false, reason: "invalid_filter", field, rawValue: cleaned };
    }
    if (field === "domain") {
      const normalized = cleaned.toLowerCase();
      if (!CATALOG_DOMAIN_SLUG_RE.test(normalized)) {
        return { ok: false, reason: "invalid_filter", field, rawValue: cleaned };
      }
      domain = normalized;
      return null;
    }
    if (field === "loai") {
      const normalized = cleaned.toLowerCase();
      if (!VALID_CATALOG_DOC_TYPES.has(normalized)) {
        return { ok: false, reason: "invalid_filter", field, rawValue: cleaned };
      }
      docType = normalized as CatalogDocTypeInput;
      return null;
    }
    if (!CATALOG_YEAR_RE.test(cleaned)) {
      return { ok: false, reason: "invalid_filter", field, rawValue: cleaned };
    }
    const parsedYear = Number.parseInt(cleaned, 10);
    if (
      !Number.isSafeInteger(parsedYear) ||
      parsedYear < CATALOG_YEAR_MIN ||
      parsedYear > CATALOG_YEAR_MAX
    ) {
      return { ok: false, reason: "invalid_filter", field, rawValue: cleaned };
    }
    year = parsedYear;
    return null;
  };

  for (const token of tokens) {
    const filterMatch = /^(domain|loai|nam):([\s\S]*)$/i.exec(token);
    if (filterMatch) {
      const field = filterMatch[1]!.toLowerCase() as "domain" | "loai" | "nam";
      const err = applyFilter(field, filterMatch[2] ?? "");
      if (err) {
        return err;
      }
      continue;
    }
    freeTextTokens.push(token);
  }

  if (explicitFilters?.domain !== undefined) {
    const err = applyFilter("domain", explicitFilters.domain);
    if (err) return err;
  }
  if (explicitFilters?.docType !== undefined) {
    const err = applyFilter("loai", explicitFilters.docType);
    if (err) return err;
  }
  if (explicitFilters?.year !== undefined) {
    const err = applyFilter("nam", explicitFilters.year);
    if (err) return err;
  }

  const trimmedQ = freeTextTokens.join(" ").trim();
  if (trimmedQ.length > CATALOG_QUERY_MAX_LENGTH) {
    return {
      ok: false,
      reason: "query_too_long",
      length: trimmedQ.length,
      maxLength: CATALOG_QUERY_MAX_LENGTH,
    };
  }

  if (!trimmedQ && !domain && !docType && year === undefined) {
    return { ok: false, reason: "empty" };
  }

  return {
    ok: true,
    value: {
      ...(trimmedQ ? { q: trimmedQ } : {}),
      ...(domain ? { domain } : {}),
      ...(docType ? { docType } : {}),
      ...(year !== undefined ? { year } : {}),
    },
  };
}

/**
 * Validates a curated contract template ID (`curated:<slug>`, length 9..128).
 */
export function isValidCuratedTemplateId(id: string): boolean {
  if (typeof id !== "string" || ASCII_CONTROL_RE.test(id)) {
    return false;
  }
  const trimmed = id.trim();
  return (
    trimmed.length >= 9 &&
    trimmed.length <= 128 &&
    CURATED_TEMPLATE_ID_RE.test(trimmed)
  );
}

/**
 * Validates an official or curated legal template ID (`proc:...`, `app:...`, or `curated:...`).
 */
export function isValidTemplateId(id: string): boolean {
  if (typeof id !== "string" || ASCII_CONTROL_RE.test(id)) {
    return false;
  }
  const trimmed = id.trim();
  if (trimmed.startsWith("curated:")) {
    return isValidCuratedTemplateId(trimmed);
  }
  return (
    trimmed.length >= 5 &&
    trimmed.length <= 200 &&
    TEMPLATE_ID_RE.test(trimmed)
  );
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
 * Validates a calendar `YYYY-MM-DD` string strictly (including month/day bounds).
 */
export function isValidIsoDate(rawDate: string): boolean {
  if (!ISO_DATE_RE.test(rawDate)) {
    return false;
  }
  const [yStr, mStr, dStr] = rawDate.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Structural check matching `@dos.ai/law`'s `DosLawApiError` without a runtime import.
 */
export function isDosLawApiError(error: unknown): error is DosLawApiError {
  if (!(error instanceof Error)) {
    return false;
  }
  const candidate = error as Partial<DosLawApiError>;
  return (
    typeof candidate.status === "number" &&
    Number.isInteger(candidate.status) &&
    (error.name === "DosLawApiError" ||
      "body" in candidate ||
      "code" in candidate)
  );
}

/**
 * Redacts API keys, Discord webhook URLs/tokens, webhook secrets, and bearer tokens from text.
 */
export function redactSecrets(
  text: string,
  secrets: ReadonlyArray<string | undefined> = []
): string {
  const literals = new Set<string>();
  for (const secret of secrets) {
    if (!secret) continue;
    const trimmed = secret.trim();
    if (trimmed.length >= 4) {
      literals.add(trimmed);
      literals.add(encodeURIComponent(trimmed));
    }
  }
  const sortedLiterals = Array.from(literals).sort(
    (a, b) => b.length - a.length
  );

  let output = text
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/Bot\s+[A-Za-z0-9_.-]{20,}/gi, "Bot [REDACTED]")
    .replace(
      /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/[^\s"')>]+/gi,
      "https://discord.com/api/webhooks/[REDACTED]"
    )
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/whsec_[A-Za-z0-9_.-]+/g, "whsec_[REDACTED]");

  for (const literal of sortedLiterals) {
    output = output.replaceAll(literal, "[REDACTED]");
  }
  return output;
}

/**
 * Recursively redacts secrets across all string values inside a JSON-compatible structure
 * without mutating non-string primitives (booleans, numbers, nulls).
 */
export function redactPayloadStrings<T>(
  value: T,
  secrets: ReadonlyArray<string | undefined> = []
): T {
  if (typeof value === "string") {
    return redactSecrets(value, secrets) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactPayloadStrings(item, secrets)) as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactPayloadStrings(v, secrets);
    }
    return out as T;
  }
  return value;
}

/**
 * Parses `/luat <subcommand> ...` text or standalone subcommand text (`tra`, `hieuluc`, `xacminh`, `help`).
 */
export function parseLawCommand(rawText: string): ParsedLawCommand {
  const cleaned = rawText.trim();
  if (!cleaned) {
    return { command: "help", args: "", recognized: true };
  }

  let body = cleaned;
  if (/^\/luat(?:\s+|$)/i.test(body)) {
    body = body.replace(/^\/luat\s*/i, "").trim();
    if (!body) {
      return { command: "help", args: "", recognized: true };
    }
  }

  const normalized = body.startsWith("/") ? body.slice(1) : body;
  const match = /^([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/.exec(normalized);
  if (!match) {
    return { command: "", args: cleaned, recognized: false };
  }

  const head = (match[1] ?? "").toLowerCase();
  const rest = (match[2] ?? "").trim();

  if (head === "start" || head === "help") {
    return { command: "help", args: rest, recognized: true };
  }
  if (
    head === "tra" ||
    head === "danhmuc" ||
    head === "hieuluc" ||
    head === "xacminh" ||
    head === "bieumau" ||
    head === "hopdong" ||
    head === "hs" ||
    head === "thutuc"
  ) {
    return { command: head, args: rest, recognized: true };
  }

  return { command: head, args: rest, recognized: false };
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

function splitTargetAndOptionalDate(
  rawArgs: string,
  defaultDate: string
): { target: string; asOfDate: string; invalidDate?: string } {
  const trimmed = rawArgs.trim();
  const wsMatch = /^([\s\S]*?)\s+(\S+)$/.exec(trimmed);
  if (!wsMatch) {
    return { target: trimmed, asOfDate: defaultDate };
  }
  const target = (wsMatch[1] ?? "").trim();
  const lastToken = (wsMatch[2] ?? "").trim();
  if (!target || !DATE_LIKE_TOKEN_RE.test(lastToken)) {
    return { target: trimmed, asOfDate: defaultDate };
  }
  if (!isValidIsoDate(lastToken)) {
    return { target, asOfDate: defaultDate, invalidDate: lastToken };
  }
  return { target, asOfDate: lastToken };
}

function classifyLawApiError(
  error: unknown,
  secrets: ReadonlyArray<string | undefined>
): Extract<CommandOutcome, { kind: "error" }> {
  if (isDosLawApiError(error)) {
    const code = error.code ? String(error.code) : undefined;
    if (code === "AI_DISABLED") {
      return {
        kind: "error",
        status: error.status,
        code,
        summaryVi: "Tính năng AI / tra cứu nâng cao đang tạm tắt (AI_DISABLED).",
        detailVi:
          "Khóa API hiện tại chưa bật quyền truy cập tính năng này. Bạn vẫn có thể tra cứu miễn phí tại https://luat.app.",
        ephemeral: true,
      };
    }
    if (error.status === 401 || code === "UNAUTHORIZED") {
      return {
        kind: "error",
        status: error.status,
        code: "UNAUTHORIZED",
        summaryVi: "Lỗi xác thực API (401 Unauthorized).",
        detailVi:
          "Khóa DOS_API_KEY không hợp lệ hoặc đã hết hạn. Quản trị viên cần kiểm tra khóa tại https://app.dos.ai.",
        ephemeral: true,
      };
    }
    if (error.status === 402 || error.errorType === "insufficient_quota") {
      return {
        kind: "error",
        status: error.status,
        code,
        summaryVi: "Tài khoản API đã hết hạn mức sử dụng (402 Payment Required).",
        detailVi:
          "Vui lòng nâng cấp hoặc nạp thêm hạn mức tại https://app.dos.ai để tiếp tục truy vấn.",
        ephemeral: true,
      };
    }
    if (error.status === 429 || code === "RATE_LIMITED") {
      const waitHint =
        error.retryAfterSeconds !== undefined
          ? `Vui lòng thử lại sau ${error.retryAfterSeconds} giây.`
          : "Vui lòng đợi một chút rồi thử lại.";
      return {
        kind: "error",
        status: error.status,
        code: "RATE_LIMITED",
        summaryVi: "Hệ thống đang quá tải yêu cầu (429 Rate Limited).",
        detailVi: waitHint,
        ephemeral: true,
      };
    }
    if (
      error.status === 400 ||
      code === "INVALID_URI" ||
      code === "INVALID_DATE_RANGE"
    ) {
      return {
        kind: "error",
        status: error.status,
        code,
        summaryVi: `Tham số hoặc Canonical URI không hợp lệ (${code ?? error.status}).`,
        detailVi:
          "Ví dụ URI chuẩn: vn/nd/2020/123-nd-cp/art-10/cl-2 hoặc ngày dạng YYYY-MM-DD.",
        ephemeral: true,
      };
    }
    if (error.status === 404 || code === "NOT_FOUND") {
      return {
        kind: "error",
        status: error.status,
        code: "NOT_FOUND",
        summaryVi: "Không tìm thấy văn bản hoặc điều khoản phù hợp (404).",
        detailVi: "Hãy thử tìm kiếm rộng hơn bằng lệnh /luat tra <từ khóa>.",
        ephemeral: true,
      };
    }
    if (error.status >= 500) {
      return {
        kind: "error",
        status: error.status,
        code,
        summaryVi: `Máy chủ tra cứu pháp luật tạm thời gián đoạn (${error.status}).`,
        detailVi: "Vui lòng thử lại sau ít phút.",
        ephemeral: true,
      };
    }
    return {
      kind: "error",
      status: error.status,
      code,
      summaryVi: `Không thể hoàn tất yêu cầu (${error.status}).`,
      detailVi: redactSecrets(error.message, secrets).slice(0, 180),
      ephemeral: true,
    };
  }

  const rawDetail = error instanceof Error ? error.message : String(error);
  const isNetworkOrTimeout =
    (error instanceof Error &&
      (error.name === "AbortError" || error.name === "TimeoutError")) ||
    /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|network|timeout/i.test(
      rawDetail
    );

  return {
    kind: "error",
    summaryVi: isNetworkOrTimeout
      ? "Không thể kết nối tới máy chủ tra cứu pháp luật."
      : "Đã xảy ra lỗi hệ thống khi xử lý yêu cầu.",
    detailVi: isNetworkOrTimeout
      ? "Kết nối mạng bị gián đoạn hoặc quá thời gian chờ. Vui lòng thử lại sau."
      : "Vui lòng thử lại sau ít phút.",
    ephemeral: true,
  };
}

export interface ExecuteCommandOptions {
  lawClient: LawApiClient;
  secrets?: ReadonlyArray<string | undefined>;
  getTodayIsoDate?: () => string;
  explicitAsOfDate?: string;
  explicitCatalogFilters?: CatalogFilterOptions;
  explicitHsOptions?: HsExplicitOptions;
  explicitProcedureOptions?: ProcedureExplicitOptions;
  onError?: (redactedMessage: string) => void;
  logPrefix?: string;
}

export interface HsExplicitOptions {
  cifValue?: number;
  regime?: string;
}

/**
 * Executes a parsed Vietnamese legal command against `@dos.ai/law` and returns
 * a structured outcome suitable for Discord Embed rendering.
 */
export async function executeLawCommand(
  parsed: ParsedLawCommand,
  options: ExecuteCommandOptions
): Promise<CommandOutcome> {
  if (!parsed.recognized) {
    return {
      kind: "unknown",
      rawCommand: parsed.command || parsed.args,
    };
  }

  const todayIsoDate = (options.getTodayIsoDate ?? getVietnamTodayIsoDate)();
  const secrets = options.secrets ?? [];
  const prefix = options.logPrefix ?? "[discord-law-bot]";

  try {
    switch (parsed.command) {
      case "help":
        return { kind: "help" };

      case "tra": {
        if (!parsed.args) {
          return { kind: "usage", command: "tra" };
        }
        const query = parsed.args.slice(0, 1000);
        const pack = await options.lawClient.searchLaws({ query, limit: 5 });
        return { kind: "search", query, pack };
      }

      case "danhmuc": {
        const parsedCatalog = parseCatalogArgs(
          parsed.args,
          options.explicitCatalogFilters
        );
        if (!parsedCatalog.ok) {
          if (parsedCatalog.reason === "empty") {
            return { kind: "usage", command: "danhmuc" };
          }
          if (parsedCatalog.reason === "query_too_long") {
            return {
              kind: "invalid_catalog_query",
              length: parsedCatalog.length,
              maxLength: parsedCatalog.maxLength,
            };
          }
          return {
            kind: "invalid_catalog_filter",
            field: parsedCatalog.field,
            rawValue: parsedCatalog.rawValue,
          };
        }
        const { q, domain, docType, year } = parsedCatalog.value;
        const result = await options.lawClient.browseCatalog({
          ...(q ? { q } : {}),
          ...(domain ? { domain } : {}),
          ...(docType ? { doc_type: docType } : {}),
          ...(year !== undefined ? { year } : {}),
          as_of_date: todayIsoDate,
          limit: 5,
        });
        return {
          kind: "catalog",
          ...(q ? { query: q } : {}),
          filters: {
            ...(domain ? { domain } : {}),
            ...(docType ? { doc_type: docType } : {}),
            ...(year !== undefined ? { year } : {}),
          },
          result,
        };
      }

      case "hieuluc": {
        if (!parsed.args) {
          return { kind: "usage", command: "hieuluc" };
        }
        if (
          options.explicitAsOfDate !== undefined &&
          !isValidIsoDate(options.explicitAsOfDate)
        ) {
          return { kind: "invalid_date", rawDate: options.explicitAsOfDate };
        }
        const split = splitTargetAndOptionalDate(parsed.args, todayIsoDate);
        if (split.invalidDate) {
          return { kind: "invalid_date", rawDate: split.invalidDate };
        }
        const target = split.target;
        const asOfDate = options.explicitAsOfDate ?? split.asOfDate;

        if (target.toLowerCase().startsWith("vn/")) {
          const result = await options.lawClient.checkEffectiveness({
            doc_uri_or_node_uri: target.toLowerCase(),
            as_of_date: asOfDate,
          });
          return { kind: "effectiveness", result };
        }

        const verifyParams = parseCitationInput(target, asOfDate);
        const verification =
          await options.lawClient.verifyCitation(verifyParams);
        const resolvedItem = verification.evidence_pack.evidence[0];

        if (
          !verification.citation_exists ||
          verification.verdict === "not_found" ||
          !resolvedItem?.node_uri
        ) {
          return { kind: "unresolvable_citation", target };
        }

        const targetUri = await resolveCitationEffectivenessUri(
          verification.evidence_pack.evidence,
          verifyParams.cited_article
        );
        if (!targetUri) {
          return { kind: "unresolvable_citation", target };
        }
        const result = await options.lawClient.checkEffectiveness({
          doc_uri_or_node_uri: targetUri,
          as_of_date: asOfDate,
        });
        return {
          kind: "effectiveness",
          result,
          resolvedFromCitation: target,
          docNumber: resolvedItem.doc_number,
        };
      }

      case "xacminh": {
        if (!parsed.args) {
          return { kind: "usage", command: "xacminh" };
        }
        const verifyParams = parseCitationInput(parsed.args, todayIsoDate);
        const result = await options.lawClient.verifyCitation(verifyParams);
        return { kind: "verification", rawInput: parsed.args, result };
      }

      case "bieumau": {
        if (!parsed.args) {
          return { kind: "usage", command: "bieumau" };
        }
        const trimmed = parsed.args.trim();
        if (isValidTemplateId(trimmed)) {
          const template = await options.lawClient.getTemplate(trimmed, {
            as_of_date: todayIsoDate,
          });
          return { kind: "template_detail", command: "bieumau", template };
        }
        const query = trimmed.slice(0, 1000);
        const result = await options.lawClient.listTemplates({
          q: query,
          limit: 5,
          as_of_date: todayIsoDate,
        });
        return { kind: "template_list", command: "bieumau", query, result };
      }

      case "hopdong": {
        if (!parsed.args) {
          return { kind: "usage", command: "hopdong" };
        }
        const trimmed = parsed.args.trim();
        if (isValidCuratedTemplateId(trimmed)) {
          const template = await options.lawClient.getTemplate(trimmed, {
            as_of_date: todayIsoDate,
          });
          return { kind: "template_detail", command: "hopdong", template };
        }
        const query = trimmed.slice(0, 1000);
        const result = await options.lawClient.listTemplates({
          q: query,
          source_type: "curated_contract",
          limit: 5,
          as_of_date: todayIsoDate,
        });
        return { kind: "template_list", command: "hopdong", query, result };
      }

      case "hs": {
        if (!parsed.args.trim() && !options.explicitHsOptions) {
          return { kind: "usage", command: "hs" };
        }
        const parsedHs = parseHsCommandArgs(
          parsed.args,
          options.explicitHsOptions
        );
        if (!parsedHs.ok) {
          if (parsedHs.empty) {
            return { kind: "usage", command: "hs" };
          }
          return {
            kind: "error",
            status: 400,
            code: parsedHs.code,
            summaryVi: parsedHs.summaryVi,
            detailVi: `${parsedHs.detailVi} (Chỉ mang tính tham khảo, không phải tư vấn pháp lý hay tư vấn thuế chuyên nghiệp / Not legal or tax advice — https://luat.app/hs-code)`,
            ephemeral: true,
          };
        }
        if (parsedHs.mode === "search") {
          const result = await options.lawClient.searchHsCodes({
            q: parsedHs.query,
            limit: 5,
          });
          return { kind: "hs_search", query: parsedHs.query, result };
        }
        if (parsedHs.mode === "detail") {
          const detail = await options.lawClient.getHsCodeDetail(
            parsedHs.code,
            parsedHs.regime ? { regime: parsedHs.regime } : undefined
          );
          return {
            kind: "hs_detail",
            detail,
            ...(parsedHs.regime ? { regime: parsedHs.regime } : {}),
          };
        }
        const result = await options.lawClient.calculateHsTariff(
          parsedHs.request
        );
        return { kind: "hs_calculate", result };
      }

      case "thutuc": {
        if (!parsed.args.trim() && !options.explicitProcedureOptions) {
          return { kind: "usage", command: "thutuc" };
        }
        const parsedProc = parseProcedureCommandArgs(
          parsed.args,
          options.explicitProcedureOptions
        );
        if (!parsedProc.ok) {
          if (parsedProc.empty) {
            return { kind: "usage", command: "thutuc" };
          }
          return {
            kind: "error",
            status: 400,
            code: parsedProc.code,
            summaryVi: parsedProc.summaryVi,
            detailVi: `${parsedProc.detailVi} (Chỉ mang tính tham khảo thông tin thủ tục hành chính, không phải tư vấn pháp lý hay tư vấn chuyên nghiệp / Not legal or professional advice — https://dichvucong.gov.vn/)`,
            ephemeral: true,
          };
        }
        if (parsedProc.mode === "search") {
          const result = await options.lawClient.searchProcedures(
            parsedProc.params
          );
          return {
            kind: "thutuc_search",
            queryLabel: parsedProc.displayLabel,
            result,
          };
        }
        const detail = await options.lawClient.getProcedure(
          parsedProc.codeOrSlug,
          parsedProc.asOfDate ? { as_of_date: parsedProc.asOfDate } : undefined
        );
        return { kind: "thutuc_detail", detail };
      }

      default:
        return { kind: "unknown", rawCommand: parsed.command };
    }
  } catch (err) {
    const rawDetail =
      err instanceof Error ? (err.stack ?? err.message) : String(err);
    options.onError?.(
      redactSecrets(
        `${prefix} Command /luat ${parsed.command} failed: ${rawDetail}`,
        secrets
      )
    );
    return classifyLawApiError(err, secrets);
  }
}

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

export type ParseHsCommandArgsResult =
  | { ok: true; mode: "search"; query: string }
  | { ok: true; mode: "detail"; code: string; regime?: HsTariffRegime }
  | { ok: true; mode: "calculate"; request: HsTariffCalculateRequest }
  | {
      ok: false;
      empty?: true;
      code: string;
      summaryVi: string;
      detailVi: string;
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
      code: "INVALID_HS_CODE",
      summaryVi: "Mã HS không hợp lệ.",
      detailVi:
        "Mã HS phải gồm đúng 2, 4, 6 hoặc 8 chữ số ASCII (vd: 84713020 hoặc 8471.30.20).",
    };
  }
  if (!rawCif) {
    return {
      ok: false,
      code: "INVALID_CIF",
      summaryVi: "Thiếu trị giá CIF để tính thuế.",
      detailVi:
        "Cú pháp: /luat hs <mã_HS> <trị_giá_CIF> [biểu_thuế] [USD <tỷ_giá>].",
    };
  }
  const cifValue = parsePositiveHsNumber(rawCif, MAX_HS_CIF_VALUE);
  if (cifValue === null) {
    return {
      ok: false,
      code: "INVALID_CIF",
      summaryVi: "Trị giá CIF không hợp lệ.",
      detailVi: "Trị giá CIF phải là số dương hữu hạn ≤ 10^15.",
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
        code: "INVALID_HS_REGIME",
        summaryVi: "Biểu thuế FTA / nhập khẩu không hợp lệ.",
        detailVi: `Hỗ trợ 21 biểu thuế chuẩn: ${HS_TARIFF_REGIMES.join(", ")}.`,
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
        code: "INVALID_CURRENCY",
        summaryVi: "Đơn vị tiền tệ không hợp lệ.",
        detailVi: "Chỉ hỗ trợ VND hoặc USD.",
      };
    }
    currency = upperCurrency;
    if (currency === "USD") {
      if (!effectiveExchangeRate) {
        return {
          ok: false,
          code: "MISSING_EXCHANGE_RATE",
          summaryVi: "Thiếu tỷ giá quy đổi VND cho tiền tệ USD.",
          detailVi: "Ví dụ: /luat hs 84713020 10000 EVFTA USD 25500.",
        };
      }
      const parsedRate = parsePositiveHsNumber(
        effectiveExchangeRate,
        MAX_HS_EXCHANGE_RATE_VND
      );
      if (parsedRate === null) {
        return {
          ok: false,
          code: "INVALID_EXCHANGE_RATE",
          summaryVi: "Tỷ giá VND không hợp lệ.",
          detailVi: "Tỷ giá VND phải là số dương hữu hạn ≤ 10^9.",
        };
      }
      exchangeRateVnd = parsedRate;
    } else if (effectiveExchangeRate !== undefined) {
      return {
        ok: false,
        code: "INVALID_HS_ARGS",
        summaryVi: "Tham số thừa cho tiền tệ VND.",
        detailVi: "Không cần nhập tỷ giá quy đổi khi tiền tệ là VND.",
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
 * Parses `/luat hs` arguments pre-HTTP for search, HS detail, and duty calculation.
 * Accepts optional typed Discord slash options (`explicitOptions`) without string round-tripping.
 */
export function parseHsCommandArgs(
  rawArgs: string,
  explicitOptions?: HsExplicitOptions
): ParseHsCommandArgsResult {
  if (typeof rawArgs !== "string" || ASCII_CONTROL_RE.test(rawArgs)) {
    return {
      ok: false,
      code: "INVALID_HS_ARGS",
      summaryVi: "Tham số /luat hs chứa ký tự không hợp lệ.",
      detailVi: "Vui lòng loại bỏ ký tự điều khiển và thử lại.",
    };
  }
  const trimmed = rawArgs.trim();

  const isCanonicalSingleOrSpacedHs = (raw: string): boolean =>
    !/\s/.test(raw) || /^[0-9]{4} [0-9]{2}(?: [0-9]{2})?$/.test(raw);

  if (explicitOptions?.cifValue !== undefined) {
    const hsCode = isCanonicalSingleOrSpacedHs(trimmed)
      ? normalizeHsCodeInput(trimmed)
      : null;
    if (!hsCode) {
      return {
        ok: false,
        code: "INVALID_HS_CODE",
        summaryVi: "Mã HS không hợp lệ.",
        detailVi:
          "Khi đã truyền tham số cif_value, query chỉ được chứa mã HS (vd: 84713020 hoặc 8471.30.20).",
      };
    }
    const cifValue = explicitOptions.cifValue;
    if (
      typeof cifValue !== "number" ||
      !Number.isFinite(cifValue) ||
      cifValue <= 0 ||
      cifValue > MAX_HS_CIF_VALUE
    ) {
      return {
        ok: false,
        code: "INVALID_CIF",
        summaryVi: "Trị giá CIF không hợp lệ.",
        detailVi: "Trị giá CIF phải là số dương hữu hạn ≤ 10^15.",
      };
    }
    let regime: HsTariffRegime | undefined;
    if (explicitOptions.regime !== undefined) {
      const upperRegime = explicitOptions.regime.trim().toUpperCase();
      if (!HS_TARIFF_REGIME_SET.has(upperRegime)) {
        return {
          ok: false,
          code: "INVALID_HS_REGIME",
          summaryVi: "Biểu thuế FTA / nhập khẩu không hợp lệ.",
          detailVi: `Hỗ trợ 21 biểu thuế chuẩn: ${HS_TARIFF_REGIMES.join(", ")}.`,
        };
      }
      regime = upperRegime as HsTariffRegime;
    }
    return {
      ok: true,
      mode: "calculate",
      request: {
        hs_code: hsCode,
        cif_value: cifValue,
        ...(regime !== undefined ? { regime } : {}),
      },
    };
  }

  if (explicitOptions?.regime !== undefined) {
    const upperRegime = explicitOptions.regime.trim().toUpperCase();
    if (!HS_TARIFF_REGIME_SET.has(upperRegime)) {
      return {
        ok: false,
        code: "INVALID_HS_REGIME",
        summaryVi: "Biểu thuế FTA / nhập khẩu không hợp lệ.",
        detailVi: `Hỗ trợ 21 biểu thuế chuẩn: ${HS_TARIFF_REGIMES.join(", ")}.`,
      };
    }
    const queryTokens = trimmed.split(/\s+/).filter(Boolean);
    if (isCanonicalSingleOrSpacedHs(trimmed)) {
      const hsCode = normalizeHsCodeInput(trimmed);
      if (!hsCode) {
        return {
          ok: false,
          code: "INVALID_HS_CODE",
          summaryVi: "Mã HS không hợp lệ.",
          detailVi:
            "Mã HS phải gồm đúng 2, 4, 6 hoặc 8 chữ số ASCII (vd: 84713020 hoặc 8471.30.20).",
        };
      }
      return {
        ok: true,
        mode: "detail",
        code: hsCode,
        regime: upperRegime as HsTariffRegime,
      };
    }
    if (queryTokens.length === 2) {
      return parseHsCalculateTokens(
        queryTokens[0]!,
        queryTokens[1],
        upperRegime,
        undefined,
        undefined
      );
    }
    return {
      ok: false,
      code: "INVALID_HS_CODE",
      summaryVi: "Mã HS không hợp lệ.",
      detailVi:
        "Mã HS phải gồm đúng 2, 4, 6 hoặc 8 chữ số ASCII (vd: 84713020 hoặc 8471.30.20).",
    };
  }

  if (!trimmed) {
    return {
      ok: false,
      empty: true,
      code: "EMPTY_HS_ARGS",
      summaryVi: "Thiếu tham số cho lệnh /luat hs.",
      detailVi:
        "Nhập từ khóa, mã HS (vd: 8471.30.20), hoặc tính thuế (vd: 84713020 10000 EVFTA).",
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
        code: "INVALID_HS_ARGS",
        summaryVi: "Cú pháp tính thuế HS chưa đúng.",
        detailVi:
          "Định dạng: /luat hs calc <mã_HS> <trị_giá_CIF> [biểu_thuế] [VND|USD <tỷ_giá>].",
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
        code: "INVALID_HS_CODE",
        summaryVi: "Mã HS không hợp lệ.",
        detailVi:
          "Mã HS phải gồm đúng 2, 4, 6 hoặc 8 chữ số ASCII (vd: 84713020 hoặc 8471.30.20).",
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
        code: "INVALID_HS_REGIME",
        summaryVi: "Biểu thuế hoặc trị giá CIF không hợp lệ.",
        detailVi: `Hỗ trợ 21 biểu thuế chuẩn: ${HS_TARIFF_REGIMES.join(", ")} (hoặc trị giá CIF dương).`,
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
      code: "INVALID_HS_ARGS",
      summaryVi: "Quá nhiều tham số cho /luat hs.",
      detailVi:
        "Định dạng: /luat hs <mã_HS> <trị_giá_CIF> [biểu_thuế] [VND|USD <tỷ_giá>].",
    };
  }

  if (trimmed.length > HS_QUERY_MAX_LENGTH) {
    return {
      ok: false,
      code: "HS_QUERY_TOO_LONG",
      summaryVi: `Từ khóa tra cứu mã HS quá dài (${trimmed.length}/${HS_QUERY_MAX_LENGTH} ký tự).`,
      detailVi: `Vui lòng rút gọn từ khóa xuống tối đa ${HS_QUERY_MAX_LENGTH} ký tự.`,
    };
  }

  return { ok: true, mode: "search", query: trimmed };
}

export const PROCEDURE_CODE_OR_SLUG_RE =
  /^(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
export const PROCEDURE_QUERY_MAX_LENGTH = 200;
export const PROCEDURE_MAX_PAGE_SIZE = 50;
export const PROCEDURE_DEFAULT_PAGE_SIZE = 5;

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
const SUSPICIOUS_PROCEDURE_TOKEN_RE =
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

export interface ProcedureExplicitOptions {
  asOfDate?: string;
  level?: string;
}

/**
 * Strictly validates a DVCQG Administrative Procedure code or canonical slug.
 */
export function isValidProcedureCodeOrSlug(raw: string): boolean {
  if (typeof raw !== "string" || /[\u0000-\u001f\u007f]/.test(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length < 1 ||
    trimmed.length > 200 ||
    trimmed !== raw ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("..") ||
    /^\.+$/.test(trimmed) ||
    /\s/.test(trimmed)
  ) {
    return false;
  }
  return PROCEDURE_CODE_OR_SLUG_RE.test(trimmed);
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
      empty?: true;
      code: string;
      summaryVi: string;
      detailVi: string;
    };

/**
 * Parses `/luat thutuc` arguments and optional Discord slash options into either
 * keyword search or exact DVCQG procedure code/slug lookup, enforcing strict pre-HTTP validation.
 */
export function parseProcedureCommandArgs(
  rawArgs: string,
  explicit?: ProcedureExplicitOptions
): ParseProcedureCommandArgsResult {
  if (/[\u0000-\u001f\u007f]/.test(rawArgs)) {
    return {
      ok: false,
      code: "INVALID_PROCEDURE_INPUT",
      summaryVi: "Tham số /luat thutuc không hợp lệ",
      detailVi: "Tham số chứa ký tự điều khiển không hợp lệ.",
    };
  }
  const trimmed = rawArgs.trim();
  if (!trimmed && !explicit?.level) {
    return {
      ok: false,
      empty: true,
      code: "EMPTY_PROCEDURE_ARGS",
      summaryVi: "Thiếu tham số tra cứu TTHC",
      detailVi: "Vui lòng nhập từ khóa hoặc mã/slug TTHC DVCQG.",
    };
  }

  let asOfDate: string | undefined;
  let level: ProcedureLevel | undefined;

  if (explicit?.asOfDate !== undefined) {
    const d = explicit.asOfDate.trim();
    if (!isValidIsoDate(d)) {
      return {
        ok: false,
        code: "INVALID_AS_OF_DATE",
        summaryVi: "Ngày as_of_date không hợp lệ",
        detailVi: `Ngày “${d.slice(0, 40)}” không đúng định dạng YYYY-MM-DD hợp lệ theo lịch.`,
      };
    }
    asOfDate = d;
  }

  if (explicit?.level !== undefined) {
    const normalized = PROCEDURE_LEVEL_ALIASES[explicit.level.trim().toLowerCase()];
    if (!normalized) {
      return {
        ok: false,
        code: "INVALID_PROCEDURE_LEVEL",
        summaryVi: "Cấp thực hiện TTHC không hợp lệ",
        detailVi: `Cấp “${explicit.level.slice(0, 40)}” không hợp lệ. Chỉ hỗ trợ: ministry, province, ward.`,
      };
    }
    level = normalized;
  }

  const tokens = trimmed ? tokenizeProcedureArgs(trimmed) : [];
  const queryTokens: string[] = [];
  let explicitCodeOrSlug: string | undefined;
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
          code: "INVALID_PROCEDURE_CODE_OR_SLUG",
          summaryVi: "Mã hoặc slug TTHC không hợp lệ",
          detailVi: `Giá trị “${val.slice(0, 60)}” không hợp lệ (chỉ cho phép 1..200 ký tự ASCII chữ, số, '.', '_', '-'; không chứa '..', '/', '\\' hoặc khoảng trắng).`,
        };
      }
      explicitCodeOrSlug = val;
      continue;
    }

    if (key === "ngay" || key === "as_of" || key === "as_of_date" || key === "date") {
      if (!isValidIsoDate(val)) {
        return {
          ok: false,
          code: "INVALID_AS_OF_DATE",
          summaryVi: "Ngày as_of_date không hợp lệ",
          detailVi: `Ngày “${val.slice(0, 40)}” không đúng định dạng YYYY-MM-DD hợp lệ theo lịch.`,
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
          code: "INVALID_PROCEDURE_LEVEL",
          summaryVi: "Cấp thực hiện TTHC không hợp lệ",
          detailVi: `Cấp “${val.slice(0, 40)}” không hợp lệ. Chỉ hỗ trợ: ministry (bo/tw), province (tinh), ward (xa/phuong).`,
        };
      }
      level = normalized;
      continue;
    }

    if (key === "coquan" || key === "agency" || key === "agency_code") {
      if (!val || val.length > 64) {
        return {
          ok: false,
          code: "INVALID_AGENCY_CODE",
          summaryVi: "Mã cơ quan (agency_code) không hợp lệ",
          detailVi: "Mã cơ quan phải từ 1 đến 64 ký tự.",
        };
      }
      agencyCode = val;
      continue;
    }

    if (key === "linhvuc" || key === "category") {
      if (!val || val.length > 200) {
        return {
          ok: false,
          code: "INVALID_PROCEDURE_CATEGORY",
          summaryVi: "Lĩnh vực (category) không hợp lệ",
          detailVi: "Lĩnh vực phải từ 1 đến 200 ký tự.",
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
          code: "INVALID_FULL_PROCESS",
          summaryVi: "Tham số full_process không hợp lệ",
          detailVi: "Tham số full_process chỉ nhận true hoặc false.",
        };
      }
      continue;
    }

    if (key === "page_size" || key === "limit") {
      if (!/^\d+$/.test(val)) {
        return {
          ok: false,
          code: "INVALID_PAGE_SIZE",
          summaryVi: "Tham số page_size không hợp lệ",
          detailVi: `page_size phải là số nguyên từ 1 đến ${PROCEDURE_MAX_PAGE_SIZE}.`,
        };
      }
      const n = Number(val);
      if (n < 1 || n > PROCEDURE_MAX_PAGE_SIZE) {
        return {
          ok: false,
          code: "INVALID_PAGE_SIZE",
          summaryVi: "Tham số page_size vượt giới hạn",
          detailVi: `page_size (${n}) phải nằm trong khoảng 1..${PROCEDURE_MAX_PAGE_SIZE}.`,
        };
      }
      pageSize = n;
      continue;
    }

    if (key === "page") {
      if (!/^\d+$/.test(val)) {
        return {
          ok: false,
          code: "INVALID_PAGE",
          summaryVi: "Tham số page không hợp lệ",
          detailVi: "page phải là số nguyên từ 1 đến 1000.",
        };
      }
      const n = Number(val);
      if (n < 1 || n > 1000) {
        return {
          ok: false,
          code: "INVALID_PAGE",
          summaryVi: "Tham số page vượt giới hạn",
          detailVi: `page (${n}) phải nằm trong khoảng 1..1000.`,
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
        if (!isValidIsoDate(candidateDate)) {
          return {
            ok: false,
            code: "INVALID_AS_OF_DATE",
            summaryVi: "Ngày as_of_date không hợp lệ",
            detailVi: `Ngày “${candidateDate}” không hợp lệ theo lịch.`,
          };
        }
        asOfDate = candidateDate;
      } else {
        return {
          ok: false,
          code: "INVALID_PROCEDURE_CODE_OR_SLUG",
          summaryVi: "Tham số tra cứu chi tiết TTHC không hợp lệ",
          detailVi:
            "Không kết hợp thêm từ khóa tự do khi tra cứu chi tiết bằng mã/slug TTHC.",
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
    if (!isValidIsoDate(candidateDate)) {
      return {
        ok: false,
        code: "INVALID_AS_OF_DATE",
        summaryVi: "Ngày as_of_date không hợp lệ",
        detailVi: `Ngày “${candidateDate}” không hợp lệ theo lịch.`,
      };
    }
    const candidateCode = queryTokens[0] ?? "";
    if (
      SUSPICIOUS_PROCEDURE_TOKEN_RE.test(candidateCode) ||
      !isValidProcedureCodeOrSlug(candidateCode)
    ) {
      return {
        ok: false,
        code: "INVALID_PROCEDURE_CODE_OR_SLUG",
        summaryVi: "Mã hoặc slug TTHC không hợp lệ",
        detailVi: `Giá trị “${candidateCode.slice(0, 60)}” không hợp lệ.`,
      };
    }
    return {
      ok: true,
      mode: "detail",
      codeOrSlug: candidateCode,
      asOfDate: candidateDate,
    };
  }

  if (queryTokens.length === 1) {
    const single = queryTokens[0] ?? "";
    if (SUSPICIOUS_PROCEDURE_TOKEN_RE.test(single)) {
      return {
        ok: false,
        code: "INVALID_PROCEDURE_CODE_OR_SLUG",
        summaryVi: "Mã hoặc slug TTHC không hợp lệ",
        detailVi: `Giá trị “${single.slice(0, 60)}” chứa ký tự không được phép ('..', '/', '\\', '?', '#', '%').`,
      };
    }
    if (DVCQG_CODE_LIKE_RE.test(single) || DVCQG_SLUG_LIKE_RE.test(single)) {
      if (hasSearchFilters) {
        return {
          ok: false,
          code: "CONFLICTING_PROCEDURE_FILTERS",
          summaryVi: "Không kết hợp bộ lọc tìm kiếm với mã/slug TTHC",
          detailVi:
            "Khi tra cứu chi tiết theo mã/slug TTHC, chỉ hỗ trợ tùy chọn as_of_date (không kết hợp level/agency_code/category/full_process).",
        };
      }
      if (!isValidProcedureCodeOrSlug(single)) {
        return {
          ok: false,
          code: "INVALID_PROCEDURE_CODE_OR_SLUG",
          summaryVi: "Mã hoặc slug TTHC không hợp lệ",
          detailVi: `Giá trị “${single.slice(0, 60)}” vượt quá 200 ký tự hoặc không hợp lệ.`,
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
      code: "INVALID_AS_OF_DATE",
      summaryVi: "Tham số as_of_date không áp dụng cho tìm kiếm từ khóa",
      detailVi:
        "Chỉ dùng as_of_date khi tra cứu chi tiết theo mã hoặc slug TTHC (vd: /luat thutuc query:2.002043.H26 as_of_date:2026-06-01).",
    };
  }

  const query = queryTokens.join(" ").trim();
  if (query.length > PROCEDURE_QUERY_MAX_LENGTH) {
    return {
      ok: false,
      code: "PROCEDURE_QUERY_TOO_LONG",
      summaryVi: "Từ khóa tra cứu TTHC quá dài",
      detailVi: `Từ khóa dài ${query.length} ký tự, vượt quá giới hạn tối đa ${PROCEDURE_QUERY_MAX_LENGTH} ký tự.`,
    };
  }

  if (!query && !hasSearchFilters) {
    return {
      ok: false,
      empty: true,
      code: "EMPTY_PROCEDURE_ARGS",
      summaryVi: "Thiếu tham số tra cứu TTHC",
      detailVi: "Vui lòng nhập từ khóa hoặc mã/slug TTHC DVCQG.",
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
