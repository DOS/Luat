import {
  createDecipheriv,
  createHash,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  executeLawCommand,
  parseLawCommand,
  redactSecrets,
} from "./commands.ts";
import {
  renderLarkCommandCard,
  type LarkInteractiveCardPayload,
} from "./format.ts";
import {
  getSingleHeader,
  MAX_WEBHOOK_BODY_BYTES,
  PayloadTooLargeError,
  readRawBody,
  recordBoundedSeen,
  sendJson,
  type LawApiClient,
} from "./sdk.ts";

export const LARK_SIGNATURE_HEADER = "x-lark-signature";
export const LARK_TIMESTAMP_HEADER = "x-lark-request-timestamp";
export const LARK_NONCE_HEADER = "x-lark-request-nonce";
export const LARK_REPLAY_TOLERANCE_SECONDS = 300; // ±5 minutes
export const DEFAULT_LARK_API_BASE_URL = "https://open.larksuite.com";

const HEX_64_RE = /^[0-9a-f]{64}$/i;
const INTEGER_RE = /^[0-9]+$/;

export interface LarkEventPayload {
  schema?: string;
  type?: string;
  challenge?: string;
  token?: string;
  encrypt?: string;
  header?: {
    event_id?: string;
    event_type?: string;
    create_time?: string;
    token?: string;
    app_id?: string;
    tenant_key?: string;
  };
  event?: {
    sender?: {
      sender_id?: {
        open_id?: string;
        user_id?: string;
        union_id?: string;
      };
      sender_type?: string;
    };
    message?: {
      message_id?: string;
      chat_id?: string;
      chat_type?: string;
      message_type?: string;
      content?: string;
      mentions?: Array<{ key?: string; id?: Record<string, string> }>;
    };
  };
}

export interface VerifyLarkRequestOptions {
  verificationToken?: string;
  encryptKey?: string;
  rawBody: string | Uint8Array;
  headers: Record<string, string | string[] | undefined>;
  toleranceSeconds?: number;
  nowSeconds?: number;
}

export type LarkVerificationResult =
  | { valid: true; payload: LarkEventPayload }
  | { valid: false; statusCode: 400 | 401; reason: string };

export interface LarkInteractiveSender {
  replyMessage(
    messageId: string,
    card: LarkInteractiveCardPayload
  ): Promise<unknown>;
}

export interface LarkWebhookAlertSender {
  sendCardAlert(card: LarkInteractiveCardPayload): Promise<unknown>;
}

export interface LarkClientOptions {
  appId?: string;
  appSecret?: string;
  apiBaseUrl?: string;
  botWebhookUrl?: string;
  botWebhookSecret?: string;
  fetchImpl?: typeof globalThis.fetch;
  timeoutMs?: number;
  nowSeconds?: () => number;
}

export interface LarkHandlerOptions {
  verificationToken?: string;
  encryptKey?: string;
  lawClient: LawApiClient;
  larkReplySender?: LarkInteractiveSender;
  botOpenId?: string;
  allowUnrepliedPreview?: boolean;
  seenEventIds?: Set<string>;
  maxSeenEventIds?: number;
  maxBodyBytes?: number;
  toleranceSeconds?: number;
  nowSeconds?: () => number;
  getTodayIsoDate?: () => string;
  pinnedApiOrigin?: string;
  secrets?: ReadonlyArray<string | undefined>;
  onError?: (redactedMessage: string) => void;
}

/**
 * Computes Lark/Feishu `X-Lark-Signature`: `sha256(timestamp + nonce + encryptKey + rawBody)`.
 */
export function computeLarkEventSignature(params: {
  timestamp: string | number;
  nonce: string;
  encryptKey: string;
  rawBody: string | Uint8Array;
}): string {
  const bodyBuf =
    typeof params.rawBody === "string"
      ? Buffer.from(params.rawBody, "utf8")
      : Buffer.from(params.rawBody);
  return createHash("sha256")
    .update(String(params.timestamp), "utf8")
    .update(params.nonce, "utf8")
    .update(params.encryptKey, "utf8")
    .update(bodyBuf)
    .digest("hex");
}

/**
 * Computes Lark Custom Bot webhook `sign` for timestamp + secret security setting.
 */
export function computeLarkCustomBotSign(
  timestampSec: number | string,
  secret: string
): string {
  return createHmac("sha256", `${timestampSec}\n${secret}`)
    .update("", "utf8")
    .digest("base64");
}

/**
 * Decrypts a Lark/Feishu `{"encrypt": "<base64>"}` event payload using AES-256-CBC.
 */
export function decryptLarkPayload(
  encryptedBase64: string,
  encryptKey: string
): unknown {
  const key = createHash("sha256").update(encryptKey, "utf8").digest();
  const decoded = Buffer.from(encryptedBase64, "base64");
  if (decoded.length <= 16) {
    throw new Error("Encrypted Lark payload too short.");
  }
  const iv = decoded.subarray(0, 16);
  const ciphertext = decoded.subarray(16);
  const decipher = createDecipheriv("aes-256-cbc", key, iv);
  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
  return JSON.parse(plaintext);
}

function constantTimeStringEqual(actual: string, expected: string): boolean {
  const a = createHash("sha256").update(actual, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

function verifyLarkSignatureHeaders(params: {
  encryptKey: string;
  rawBody: string | Uint8Array;
  headers: Record<string, string | string[] | undefined>;
  toleranceSeconds?: number;
  nowSeconds?: number;
}): { ok: true } | { ok: false; statusCode: 401; reason: string } {
  const tsLookup = getSingleHeader(params.headers, LARK_TIMESTAMP_HEADER);
  if (!tsLookup.ok) {
    return { ok: false, statusCode: 401, reason: tsLookup.reason };
  }
  const nonceLookup = getSingleHeader(params.headers, LARK_NONCE_HEADER);
  if (!nonceLookup.ok) {
    return { ok: false, statusCode: 401, reason: nonceLookup.reason };
  }
  const sigLookup = getSingleHeader(params.headers, LARK_SIGNATURE_HEADER);
  if (!sigLookup.ok) {
    return { ok: false, statusCode: 401, reason: sigLookup.reason };
  }

  const rawTs = tsLookup.value?.trim() ?? "";
  const nonce = nonceLookup.value?.trim() ?? "";
  const rawSig = sigLookup.value?.trim() ?? "";
  if (!rawTs || !nonce || !rawSig) {
    return {
      ok: false,
      statusCode: 401,
      reason: "missing_lark_signature_headers",
    };
  }

  if (!INTEGER_RE.test(rawTs)) {
    return {
      ok: false,
      statusCode: 401,
      reason: "invalid_lark_timestamp",
    };
  }
  const ts = Number.parseInt(rawTs, 10);
  const nowSec = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = params.toleranceSeconds ?? LARK_REPLAY_TOLERANCE_SECONDS;
  if (
    !Number.isSafeInteger(ts) ||
    ts <= 0 ||
    !Number.isFinite(nowSec) ||
    !Number.isFinite(tolerance) ||
    tolerance < 0
  ) {
    return {
      ok: false,
      statusCode: 401,
      reason: "invalid_lark_timestamp",
    };
  }
  if (Math.abs(nowSec - ts) > tolerance) {
    return {
      ok: false,
      statusCode: 401,
      reason: "lark_timestamp_outside_tolerance",
    };
  }

  if (!HEX_64_RE.test(rawSig)) {
    return {
      ok: false,
      statusCode: 401,
      reason: "invalid_lark_signature_format",
    };
  }

  const expectedHex = computeLarkEventSignature({
    timestamp: rawTs,
    nonce,
    encryptKey: params.encryptKey,
    rawBody: params.rawBody,
  });
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const providedBuf = Buffer.from(rawSig, "hex");
  if (
    expectedBuf.length !== providedBuf.length ||
    !timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return {
      ok: false,
      statusCode: 401,
      reason: "lark_signature_mismatch",
    };
  }

  return { ok: true };
}

function hasAnyLarkSignatureHeader(
  headers: Record<string, string | string[] | undefined>
): boolean {
  for (const key of Object.keys(headers)) {
    const lower = key.toLowerCase();
    if (
      (lower === LARK_SIGNATURE_HEADER ||
        lower === LARK_TIMESTAMP_HEADER ||
        lower === LARK_NONCE_HEADER) &&
      headers[key] !== undefined
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Fail-closed verification of Lark/Feishu event callbacks:
 * - Requires at least one of `verificationToken` or `encryptKey`.
 * - Decrypts `{"encrypt": "..."}` payloads when `encryptKey` is configured.
 * - For `url_verification` challenges (which Lark may send without signature headers during setup),
 *   verifies `verificationToken` (if set), any supplied signature headers, or AES-256-CBC `encryptKey` proof.
 * - For all other events, enforces `X-Lark-Signature` (±5 min) when `encryptKey` is configured,
 *   and verifies `token` / `header.token` when `verificationToken` is configured.
 */
export function verifyLarkWebhookRequest(
  options: VerifyLarkRequestOptions
): LarkVerificationResult {
  const verificationToken = options.verificationToken?.trim() || "";
  const encryptKey = options.encryptKey?.trim() || "";

  if (!verificationToken && !encryptKey) {
    return {
      valid: false,
      statusCode: 401,
      reason: "missing_lark_credentials",
    };
  }

  let parsed: unknown;
  try {
    const rawText =
      typeof options.rawBody === "string"
        ? options.rawBody
        : Buffer.from(options.rawBody).toString("utf8");
    parsed = JSON.parse(rawText);
  } catch {
    return { valid: false, statusCode: 400, reason: "invalid_json" };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { valid: false, statusCode: 400, reason: "invalid_lark_payload" };
  }

  const hasSigHeaders = hasAnyLarkSignatureHeader(options.headers);
  let signatureVerified = false;
  if (encryptKey && hasSigHeaders) {
    const sigRes = verifyLarkSignatureHeaders({
      encryptKey,
      rawBody: options.rawBody,
      headers: options.headers,
      toleranceSeconds: options.toleranceSeconds,
      nowSeconds: options.nowSeconds,
    });
    if (!sigRes.ok) {
      return {
        valid: false,
        statusCode: sigRes.statusCode,
        reason: sigRes.reason,
      };
    }
    signatureVerified = true;
  }

  let payload = parsed as LarkEventPayload;
  let wasEncrypted = false;
  if (typeof payload.encrypt === "string") {
    if (!encryptKey) {
      return {
        valid: false,
        statusCode: 401,
        reason: "encrypted_payload_without_encrypt_key",
      };
    }
    try {
      const decrypted = decryptLarkPayload(payload.encrypt, encryptKey);
      if (
        !decrypted ||
        typeof decrypted !== "object" ||
        Array.isArray(decrypted)
      ) {
        return {
          valid: false,
          statusCode: 400,
          reason: "invalid_decrypted_lark_payload",
        };
      }
      payload = decrypted as LarkEventPayload;
      wasEncrypted = true;
    } catch {
      return {
        valid: false,
        statusCode: 401,
        reason: "lark_decrypt_failed",
      };
    }
  }

  const isChallenge = payload.type === "url_verification";
  if (encryptKey && !isChallenge && !signatureVerified) {
    const sigRes = verifyLarkSignatureHeaders({
      encryptKey,
      rawBody: options.rawBody,
      headers: options.headers,
      toleranceSeconds: options.toleranceSeconds,
      nowSeconds: options.nowSeconds,
    });
    if (!sigRes.ok) {
      return {
        valid: false,
        statusCode: sigRes.statusCode,
        reason: sigRes.reason,
      };
    }
    signatureVerified = true;
  }

  if (verificationToken) {
    const incomingToken =
      typeof payload.header?.token === "string"
        ? payload.header.token.trim()
        : typeof payload.token === "string"
          ? payload.token.trim()
          : "";
    if (
      !incomingToken ||
      !constantTimeStringEqual(incomingToken, verificationToken)
    ) {
      return {
        valid: false,
        statusCode: 401,
        reason: "invalid_lark_verification_token",
      };
    }
  } else if (isChallenge && !wasEncrypted && !signatureVerified) {
    return {
      valid: false,
      statusCode: 401,
      reason: "missing_lark_challenge_auth",
    };
  }

  return { valid: true, payload };
}

/**
 * Extracts plain text from a Lark `im.message.receive_v1` `message.content` JSON string.
 */
export function extractLarkTextMessage(contentJson: unknown): string {
  if (typeof contentJson !== "string" || !contentJson) {
    return "";
  }
  try {
    const parsed = JSON.parse(contentJson) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return "";
    }
    const text = (parsed as { text?: unknown }).text;
    return typeof text === "string" ? text.trim() : "";
  } catch {
    return "";
  }
}

/**
 * Creates a zero-dep Lark / Feishu client supporting:
 * - Interactive card replies to `im.message.receive_v1` (`appId` + `appSecret`)
 * - Custom Bot webhook card alerts (`botWebhookUrl`, optional `botWebhookSecret`)
 */
export function createLarkClient(
  options: LarkClientOptions
): LarkInteractiveSender & LarkWebhookAlertSender {
  const apiBaseUrl = (
    options.apiBaseUrl?.trim() || DEFAULT_LARK_API_BASE_URL
  ).replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));

  let cachedToken: { value: string; expiresAtSec: number } | undefined;

  async function getTenantAccessToken(): Promise<string> {
    const appId = options.appId?.trim();
    const appSecret = options.appSecret?.trim();
    if (!appId || !appSecret) {
      throw new Error(
        "LARK_APP_ID and LARK_APP_SECRET are required for interactive message replies."
      );
    }

    const now = nowSeconds();
    if (cachedToken && cachedToken.expiresAtSec - 60 > now) {
      return cachedToken.value;
    }

    try {
      const res = await fetchImpl(
        `${apiBaseUrl}/open-apis/auth/v3/tenant_access_token/internal`,
        {
          method: "POST",
          headers: { "content-type": "application/json; charset=utf-8" },
          body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
          signal: AbortSignal.timeout(timeoutMs),
        }
      );
      const rawText = await res.text();
      let data:
        | {
            code?: number;
            msg?: string;
            tenant_access_token?: string;
            expire?: number;
          }
        | undefined;
      if (rawText.length > 0) {
        try {
          data = JSON.parse(rawText) as {
            code?: number;
            msg?: string;
            tenant_access_token?: string;
            expire?: number;
          };
        } catch {
          data = undefined;
        }
      }
      if (!res.ok || data?.code !== 0 || !data.tenant_access_token) {
        throw new Error(
          `Lark tenant_access_token failed: ${data?.msg ?? `HTTP ${res.status}`}`
        );
      }
      cachedToken = {
        value: data.tenant_access_token,
        expiresAtSec: now + (data.expire ?? 7200),
      };
      return cachedToken.value;
    } catch (err) {
      if (
        err instanceof Error &&
        (err.name === "AbortError" || err.name === "TimeoutError")
      ) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(redactSecrets(msg, [appSecret]));
    }
  }

  return {
    async replyMessage(
      messageId: string,
      card: LarkInteractiveCardPayload
    ): Promise<unknown> {
      const baseSecrets = [options.appSecret];
      try {
        const token = await getTenantAccessToken();
        const secrets = [...baseSecrets, token];
        try {
          const res = await fetchImpl(
            `${apiBaseUrl}/open-apis/im/v1/messages/${encodeURIComponent(messageId)}/reply`,
            {
              method: "POST",
              headers: {
                "content-type": "application/json; charset=utf-8",
                authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                msg_type: "interactive",
                content: JSON.stringify(card.card),
              }),
              signal: AbortSignal.timeout(timeoutMs),
            }
          );
          const rawText = await res.text();
          let body: { code?: number; msg?: string } | undefined;
          if (rawText.length > 0) {
            try {
              body = JSON.parse(rawText) as { code?: number; msg?: string };
            } catch {
              body = undefined;
            }
          }
          if (!res.ok || body?.code !== 0) {
            throw new Error(
              redactSecrets(
                `Lark replyMessage failed: ${body?.msg ?? (res.ok ? "invalid_lark_response_body" : `HTTP ${res.status}`)}`,
                secrets
              )
            );
          }
          return body;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          throw new Error(redactSecrets(msg, secrets));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(redactSecrets(msg, baseSecrets));
      }
    },

    async sendCardAlert(card: LarkInteractiveCardPayload): Promise<unknown> {
      const webhookUrl = options.botWebhookUrl?.trim();
      if (!webhookUrl) {
        throw new Error(
          "LARK_BOT_WEBHOOK_URL is required to send Lark custom bot alerts."
        );
      }
      const webhookSecret = options.botWebhookSecret?.trim();
      const ts = String(nowSeconds());
      const payload: Record<string, unknown> = {
        msg_type: card.msg_type,
        card: card.card,
        ...(webhookSecret
          ? {
              timestamp: ts,
              sign: computeLarkCustomBotSign(ts, webhookSecret),
            }
          : {}),
      };
      const secrets = [webhookUrl, webhookSecret];

      try {
        const res = await fetchImpl(webhookUrl, {
          method: "POST",
          headers: { "content-type": "application/json; charset=utf-8" },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const text = await res.text();
        let parsed: { code?: number; StatusCode?: number; msg?: string } | undefined;
        if (text.length > 0) {
          try {
            parsed = JSON.parse(text) as {
              code?: number;
              StatusCode?: number;
              msg?: string;
            };
          } catch {
            parsed = undefined;
          }
        }
        const apiCode = parsed?.code ?? parsed?.StatusCode;
        if (!res.ok || apiCode !== 0) {
          throw new Error(
            redactSecrets(
              `Lark bot webhook failed: ${parsed?.msg ?? (res.ok ? "invalid_lark_response_body" : `HTTP ${res.status}`)}`,
              secrets
            )
          );
        }
        return parsed;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(redactSecrets(msg, secrets));
      }
    },
  };
}

/**
 * Dispatches a verified Lark/Feishu event callback (`im.message.receive_v1`).
 */
export async function handleLarkEventCallback(
  payload: LarkEventPayload,
  options: {
    lawClient: LawApiClient;
    larkReplySender?: LarkInteractiveSender;
    botOpenId?: string;
    getTodayIsoDate?: () => string;
    pinnedApiOrigin?: string;
    secrets?: ReadonlyArray<string | undefined>;
    onError?: (redactedMessage: string) => void;
  }
): Promise<{
  handled: boolean;
  command?: string;
  card?: LarkInteractiveCardPayload;
}> {
  if (payload.header?.event_type !== "im.message.receive_v1") {
    return { handled: false };
  }
  const event = payload.event;
  if (!event || event.sender?.sender_type === "app") {
    return { handled: false };
  }
  const message = event.message;
  if (!message || message.message_type !== "text") {
    return { handled: false };
  }

  const rawText = extractLarkTextMessage(message.content);
  if (!rawText) {
    return { handled: false };
  }

  const strippedText = rawText.replace(/@_user_\d+\s*/g, "").trim();
  const isSlash = strippedText.startsWith("/");
  const botOpenId = options.botOpenId?.trim();
  const mentionedBot =
    Boolean(botOpenId) &&
    Array.isArray(message.mentions) &&
    message.mentions.some((m) => m.id?.open_id === botOpenId);

  const isGroup = message.chat_type === "group";
  if (isGroup && !isSlash && !mentionedBot) {
    return { handled: false };
  }

  const parsed = parseLawCommand(rawText, { requireSlash: isGroup && !mentionedBot });
  if (isGroup && !mentionedBot && !parsed.recognized) {
    return { handled: false };
  }

  const outcome = parsed.recognized
    ? await executeLawCommand(parsed, {
        lawClient: options.lawClient,
        getTodayIsoDate: options.getTodayIsoDate,
        secrets: options.secrets,
        onError: options.onError,
        logPrefix: "[lark-law-bot]",
      })
    : isSlash
      ? ({ kind: "unknown", rawCommand: parsed.command || strippedText } as const)
      : ({ kind: "guide" } as const);

  const card = renderLarkCommandCard(outcome, options.secrets, {
    pinnedApiOrigin: options.pinnedApiOrigin,
  });
  if (
    options.larkReplySender &&
    typeof message.message_id === "string" &&
    message.message_id.trim().length > 0
  ) {
    await options.larkReplySender.replyMessage(message.message_id, card);
  }

  return {
    handled: true,
    command: outcome.kind === "guide" ? "guide" : parsed.command || outcome.kind,
    card,
  };
}

/**
 * Creates the `node:http` handler for Lark/Feishu event callbacks (`POST /lark/events`).
 */
export function createLarkEventHandler(options: LarkHandlerOptions) {
  const maxBodyBytes = options.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  const seenEventIds = options.seenEventIds ?? new Set<string>();
  const inFlightEventIds = new Set<string>();
  const maxSeenEventIds = options.maxSeenEventIds ?? 10_000;
  const secrets = options.secrets ?? [
    options.verificationToken,
    options.encryptKey,
  ];

  return async function handleLarkRequest(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
    if (req.method !== "POST") {
      sendJson(res, 405, { ok: false, error: "method_not_allowed" });
      return;
    }

    let rawBody: Buffer;
    try {
      rawBody = await readRawBody(req, maxBodyBytes);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendJson(res, 413, { ok: false, error: "payload_too_large" });
        return;
      }
      sendJson(res, 400, { ok: false, error: "request_stream_error" });
      return;
    }

    const verification = verifyLarkWebhookRequest({
      verificationToken: options.verificationToken,
      encryptKey: options.encryptKey,
      rawBody,
      headers: req.headers,
      toleranceSeconds: options.toleranceSeconds,
      ...(options.nowSeconds ? { nowSeconds: options.nowSeconds() } : {}),
    });
    if (!verification.valid) {
      sendJson(res, verification.statusCode, {
        ok: false,
        error: verification.statusCode === 401 ? "unauthorized" : "bad_request",
        reason: verification.reason,
      });
      return;
    }

    const payload = verification.payload;

    // Handle Lark URL Verification challenge only after fail-closed auth succeeds.
    if (payload.type === "url_verification") {
      if (typeof payload.challenge !== "string" || !payload.challenge) {
        sendJson(res, 400, { ok: false, error: "missing_challenge" });
        return;
      }
      sendJson(res, 200, { challenge: payload.challenge });
      return;
    }

    if (
      payload.header?.event_type === "im.message.receive_v1" &&
      !options.larkReplySender &&
      !options.allowUnrepliedPreview
    ) {
      sendJson(res, 200, {
        ok: true,
        handled: false,
        skipped: "lark_reply_sender_not_configured",
      });
      return;
    }

    const rawEventId = payload.header?.event_id;
    const eventId =
      typeof rawEventId === "string" ? rawEventId.trim() : "";
    if (eventId) {
      if (seenEventIds.has(eventId)) {
        sendJson(res, 200, { ok: true, status: "duplicate", event_id: eventId });
        return;
      }
      if (inFlightEventIds.has(eventId)) {
        sendJson(res, 409, {
          ok: false,
          status: "in_progress",
          event_id: eventId,
        });
        return;
      }
      inFlightEventIds.add(eventId);
    }

    try {
      const outcome = await handleLarkEventCallback(payload, {
        lawClient: options.lawClient,
        larkReplySender: options.larkReplySender,
        botOpenId: options.botOpenId,
        getTodayIsoDate: options.getTodayIsoDate,
        pinnedApiOrigin: options.pinnedApiOrigin,
        secrets,
        onError: options.onError,
      });
      if (eventId) {
        recordBoundedSeen(seenEventIds, eventId, maxSeenEventIds);
      }
      sendJson(res, 200, {
        ok: true,
        handled: outcome.handled,
        ...(outcome.command ? { command: outcome.command } : {}),
        ...(outcome.card && !options.larkReplySender
          ? { card: outcome.card }
          : {}),
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      options.onError?.(
        redactSecrets(
          `[lark-law-bot] Event callback failed: ${detail}`,
          secrets
        )
      );
      sendJson(res, 500, { ok: false, error: "internal_error" });
    } finally {
      if (eventId) {
        inFlightEventIds.delete(eventId);
      }
    }
  };
}
