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
  seenEventIds?: Set<string>;
  maxSeenEventIds?: number;
  maxBodyBytes?: number;
  toleranceSeconds?: number;
  nowSeconds?: () => number;
  getTodayIsoDate?: () => string;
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

/**
 * Fail-closed verification of Lark/Feishu event callbacks:
 * - Requires at least one of `verificationToken` or `encryptKey`.
 * - When `encryptKey` is set, verifies `X-Lark-Signature`, `X-Lark-Request-Timestamp` (±5 min),
 *   and `X-Lark-Request-Nonce`, and decrypts `{"encrypt": "..."}` payloads if encrypted.
 * - When `verificationToken` is set, verifies payload `token` / `header.token` in constant time.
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

  if (encryptKey) {
    const tsLookup = getSingleHeader(options.headers, LARK_TIMESTAMP_HEADER);
    if (!tsLookup.ok) {
      return { valid: false, statusCode: 401, reason: tsLookup.reason };
    }
    const nonceLookup = getSingleHeader(options.headers, LARK_NONCE_HEADER);
    if (!nonceLookup.ok) {
      return { valid: false, statusCode: 401, reason: nonceLookup.reason };
    }
    const sigLookup = getSingleHeader(options.headers, LARK_SIGNATURE_HEADER);
    if (!sigLookup.ok) {
      return { valid: false, statusCode: 401, reason: sigLookup.reason };
    }

    const rawTs = tsLookup.value?.trim() ?? "";
    const nonce = nonceLookup.value?.trim() ?? "";
    const rawSig = sigLookup.value?.trim() ?? "";
    if (!rawTs || !nonce || !rawSig) {
      return {
        valid: false,
        statusCode: 401,
        reason: "missing_lark_signature_headers",
      };
    }

    if (!INTEGER_RE.test(rawTs)) {
      return {
        valid: false,
        statusCode: 401,
        reason: "invalid_lark_timestamp",
      };
    }
    const ts = Number.parseInt(rawTs, 10);
    const nowSec = options.nowSeconds ?? Math.floor(Date.now() / 1000);
    const tolerance = options.toleranceSeconds ?? LARK_REPLAY_TOLERANCE_SECONDS;
    if (
      !Number.isSafeInteger(ts) ||
      ts <= 0 ||
      Math.abs(nowSec - ts) > tolerance
    ) {
      return {
        valid: false,
        statusCode: 401,
        reason: "lark_timestamp_outside_tolerance",
      };
    }

    if (!HEX_64_RE.test(rawSig)) {
      return {
        valid: false,
        statusCode: 401,
        reason: "invalid_lark_signature_format",
      };
    }

    const expectedHex = computeLarkEventSignature({
      timestamp: rawTs,
      nonce,
      encryptKey,
      rawBody: options.rawBody,
    });
    const expectedBuf = Buffer.from(expectedHex, "hex");
    const providedBuf = Buffer.from(rawSig, "hex");
    if (
      expectedBuf.length !== providedBuf.length ||
      !timingSafeEqual(expectedBuf, providedBuf)
    ) {
      return {
        valid: false,
        statusCode: 401,
        reason: "lark_signature_mismatch",
      };
    }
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

  let payload = parsed as LarkEventPayload;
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
    } catch {
      return {
        valid: false,
        statusCode: 401,
        reason: "lark_decrypt_failed",
      };
    }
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
    const parsed = JSON.parse(contentJson) as { text?: unknown };
    return typeof parsed.text === "string" ? parsed.text.trim() : "";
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
  const apiBaseUrl = (options.apiBaseUrl ?? DEFAULT_LARK_API_BASE_URL)
    .trim()
    .replace(/\/+$/, "");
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

    const res = await fetchImpl(
      `${apiBaseUrl}/open-apis/auth/v3/tenant_access_token/internal`,
      {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
        signal: AbortSignal.timeout(timeoutMs),
      }
    );
    const data = (await res.json()) as {
      code?: number;
      msg?: string;
      tenant_access_token?: string;
      expire?: number;
    };
    if (!res.ok || data.code !== 0 || !data.tenant_access_token) {
      throw new Error(
        redactSecrets(
          `Lark tenant_access_token failed: ${data.msg ?? `HTTP ${res.status}`}`,
          [appSecret]
        )
      );
    }
    cachedToken = {
      value: data.tenant_access_token,
      expiresAtSec: now + (data.expire ?? 7200),
    };
    return cachedToken.value;
  }

  return {
    async replyMessage(
      messageId: string,
      card: LarkInteractiveCardPayload
    ): Promise<unknown> {
      const token = await getTenantAccessToken();
      const secrets = [options.appSecret, token];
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
        const body = (await res.json()) as { code?: number; msg?: string };
        if (!res.ok || (body.code !== undefined && body.code !== 0)) {
          throw new Error(
            redactSecrets(
              `Lark replyMessage failed: ${body.msg ?? `HTTP ${res.status}`}`,
              secrets
            )
          );
        }
        return body;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(redactSecrets(msg, secrets));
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
        if (!res.ok || (apiCode !== undefined && apiCode !== 0)) {
          throw new Error(
            redactSecrets(
              `Lark bot webhook failed: ${parsed?.msg ?? `HTTP ${res.status}`}`,
              secrets
            )
          );
        }
        return parsed ?? { code: 0 };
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
    getTodayIsoDate?: () => string;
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

  const requireSlash =
    message.chat_type === "group" &&
    (!Array.isArray(message.mentions) || message.mentions.length === 0);
  const parsed = parseLawCommand(rawText, { requireSlash });

  if (requireSlash && !parsed.recognized && !rawText.trim().startsWith("/")) {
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
    : rawText.replace(/@_user_\d+\s*/g, "").trim().startsWith("/")
      ? ({ kind: "unknown", rawCommand: parsed.command || rawText } as const)
      : ({ kind: "guide" } as const);

  const card = renderLarkCommandCard(outcome, options.secrets);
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

function recordBoundedSeen(
  seen: Set<string>,
  key: string,
  maxEntries: number
): void {
  if (!seen.has(key) && seen.size >= maxEntries) {
    const oldest = seen.values().next().value;
    if (oldest !== undefined) {
      seen.delete(oldest);
    }
  }
  seen.add(key);
}

/**
 * Creates the `node:http` handler for Lark/Feishu event callbacks (`POST /lark/events`).
 */
export function createLarkEventHandler(options: LarkHandlerOptions) {
  const maxBodyBytes = options.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  const seenEventIds = options.seenEventIds ?? new Set<string>();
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
        sendJson(
          res,
          413,
          { ok: false, error: "payload_too_large" },
          { connection: "close" }
        );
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

    const rawEventId = payload.header?.event_id;
    const eventId =
      typeof rawEventId === "string" ? rawEventId.trim() : "";
    if (eventId && seenEventIds.has(eventId)) {
      sendJson(res, 200, { ok: true, status: "duplicate", event_id: eventId });
      return;
    }

    try {
      const outcome = await handleLarkEventCallback(payload, {
        lawClient: options.lawClient,
        larkReplySender: options.larkReplySender,
        getTodayIsoDate: options.getTodayIsoDate,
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
    }
  };
}
