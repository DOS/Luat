import { createHash, timingSafeEqual } from "node:crypto";
import {
  buildLuatAppUrl,
  ensureZaloMaxLength,
  formatEffectivenessResult,
  formatHelpMessage,
  formatLawApiErrorVi,
  formatSearchResult,
  formatVerificationResult,
  LEGAL_DISCLAIMER_TEXT,
  redactSecrets,
  truncatePlainText,
} from "./format.ts";
import {
  getSingleHeader,
  resolveDocumentUri,
  type LawApiClient,
} from "./sdk.ts";

export const ZALO_SIGNATURE_HEADER = "x-zevent-signature";
export const DEFAULT_ZALO_API_BASE_URL = "https://openapi.zalo.app";
export const ZALO_REPLAY_TOLERANCE_MS = 300_000; // ±5 minutes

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

function buildUsageHint(command: "tra" | "hieuluc" | "xacminh"): string {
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

    default:
      return ensureZaloMaxLength(
        [
          `❓ Lệnh không được hỗ trợ: /${parsed.command}`,
          `Vui lòng sử dụng /tra, /hieuluc, /xacminh hoặc xem /help.`,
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
        `💡 Hãy dùng lệnh /tra <nội dung>, /hieuluc <uri_hoặc_số_hiệu> [YYYY-MM-DD], hoặc /xacminh <trích dẫn>. Nhắn /help để xem ví dụ.`,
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
    replyText = formatLawApiErrorVi(err, secrets);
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
