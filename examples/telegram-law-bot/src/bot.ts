import type {
  CheckEffectivenessParams,
  CheckEffectivenessResponse,
  DosLawApiError,
  EvidencePack,
  SearchLawsParams,
  VerifyCitationParams,
  VerifyCitationResponse,
} from "@dos.ai/law";
import {
  buildLuatAppUrl,
  ensureTelegramMaxLength,
  escapeHtml,
  formatEffectivenessResult,
  formatHelpMessage,
  formatSearchResult,
  formatVerificationResult,
  LEGAL_DISCLAIMER_HTML,
  LUAT_APP_URL,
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
}

export interface HandleUpdateOptions {
  lawClient: LawApiClient;
  telegram: TelegramSender;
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
const DOC_NUMBER_RE =
  /(?:^|[\s,;:(])(\d{1,5}\/\d{4}\/[A-Za-z0-9Đđ-]+)(?=$|[\s,;:.)|])/u;
const ARTICLE_RE = /(?:Khoản\s+\d+[a-zđ]?\s+)?Điều\s+\d+[a-zđ]?/iu;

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
 */
export function formatLawApiErrorVi(
  error: unknown,
  secrets: ReadonlyArray<string | undefined> = []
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
      message = `🔎 <b>Không tìm thấy văn bản hoặc điều khoản phù hợp (404).</b>\nHãy thử tìm kiếm rộng hơn bằng lệnh <code>/tra &lt;từ khóa&gt;</code>.`;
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

  const redacted = redactSecrets(message, secrets);
  return ensureTelegramMaxLength(`${redacted}\n\n${LEGAL_DISCLAIMER_HTML}`);
}

function buildUsageHint(command: "tra" | "hieuluc" | "xacminh"): string {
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

    default:
      return ensureTelegramMaxLength(
        [
          `❓ <b>Lệnh không được hỗ trợ:</b> <code>/${escapeHtml(parsed.command)}</code>`,
          `Vui lòng sử dụng <code>/tra</code>, <code>/hieuluc</code>, <code>/xacminh</code> hoặc xem <code>/help</code>.`,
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
        `💡 Hãy dùng lệnh <code>/tra &lt;nội dung&gt;</code>, <code>/hieuluc &lt;uri_hoặc_số_hiệu&gt;</code>, hoặc <code>/xacminh &lt;trích dẫn&gt;</code>. Nhấn <code>/help</code> để xem ví dụ.`,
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
    replyText = formatLawApiErrorVi(err, secrets);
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
