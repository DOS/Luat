import type {
  BrowseCatalogOutput,
  CatalogDocTypeInput,
  CheckEffectivenessResponse,
  DosLawApiError,
  EvidencePack,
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

export type CommandName =
  | "help"
  | "tra"
  | "danhmuc"
  | "hieuluc"
  | "xacminh"
  | "bieumau"
  | "hopdong";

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
        | "hopdong";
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
    head === "hopdong"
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
  onError?: (redactedMessage: string) => void;
  logPrefix?: string;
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
