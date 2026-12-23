import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import {
  executeLawCommand,
  parseLawCommand,
  redactSecrets,
} from "./commands.ts";
import {
  renderTeamsCommandCard,
  type TeamsMessagePayload,
} from "./format.ts";
import {
  getSingleHeader,
  MAX_WEBHOOK_BODY_BYTES,
  PayloadTooLargeError,
  readRawBody,
  sendJson,
  type LawApiClient,
} from "./sdk.ts";

export const TEAMS_AUTHORIZATION_HEADER = "authorization";
export const TEAMS_REPLAY_TOLERANCE_SECONDS = 300; // ±5 minutes

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const HMAC_AUTH_RE = /^HMAC\s+([A-Za-z0-9+/]+={0,2})$/i;
const MENTION_TAG_RE = /<at(?:\s[^>]*)?>[\s\S]*?<\/at>/gi;
const TEAMS_WRAPPER_TAG_RE =
  /<\/?(?:p|div|span|br|strong|em|b|i|code)(?:\s[^>]*)?\/?>/gi;
const HTML_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
};

const ALLOWED_TEAMS_WEBHOOK_TARGETS: ReadonlyArray<{
  hostSuffix: string;
  requiredPathPrefix: string;
}> = [
  { hostSuffix: ".webhook.office.com", requiredPathPrefix: "/webhookb2/" },
  { hostSuffix: ".webhook.office365.us", requiredPathPrefix: "/webhookb2/" },
  { hostSuffix: ".logic.azure.com", requiredPathPrefix: "/workflows/" },
  {
    hostSuffix: ".api.powerplatform.com",
    requiredPathPrefix: "/powerautomate/",
  },
];

export interface VerifyTeamsHmacOptions {
  hmacSecretBase64: string;
  rawBody: string | Uint8Array;
  headers: Record<string, string | string[] | undefined>;
}

export interface TeamsVerificationResult {
  valid: boolean;
  reason?: string;
}

export interface TeamsActivityEntity {
  type?: string;
  text?: string;
  mentioned?: {
    id?: string;
    name?: string;
  };
}

export interface TeamsOutgoingWebhookActivity {
  type?: string;
  id?: string;
  timestamp?: string;
  text?: string;
  textFormat?: string;
  channelId?: string;
  serviceUrl?: string;
  from?: {
    id?: string;
    name?: string;
  };
  conversation?: {
    id?: string;
  };
  entities?: TeamsActivityEntity[];
}

export interface TeamsWebhookSender {
  sendAdaptiveCard(payload: TeamsMessagePayload): Promise<unknown>;
}

export interface TeamsWebhookSenderOptions {
  webhookUrl: string;
  fetchImpl?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export interface TeamsOutgoingWebhookHandlerOptions {
  hmacSecretBase64: string;
  lawClient: LawApiClient;
  apiBaseUrl?: string;
  maxBodyBytes?: number;
  toleranceSeconds?: number;
  requireTimestamp?: boolean;
  nowSeconds?: () => number;
  commandTimeoutMs?: number;
  maxSeenActivities?: number;
  getTodayIsoDate?: () => string;
  secrets?: ReadonlyArray<string | undefined>;
  onError?: (redactedMessage: string) => void;
}

function decodeStrictBase64(raw: string): Buffer | null {
  const cleaned = raw.trim();
  if (!cleaned || cleaned.length % 4 !== 0 || !BASE64_RE.test(cleaned)) {
    return null;
  }
  const buf = Buffer.from(cleaned, "base64");
  if (buf.length === 0 || buf.toString("base64") !== cleaned) {
    return null;
  }
  return buf;
}

/**
 * Validates that a Teams Outgoing Webhook secret is strict non-zero base64 encoding at least 16 bytes.
 */
export function isValidTeamsHmacSecret(secretBase64: string): boolean {
  const buf = decodeStrictBase64(secretBase64);
  return buf !== null && buf.length >= 16 && !buf.every((b) => b === 0);
}

/**
 * Computes Microsoft Teams Outgoing Webhook `Authorization: HMAC <base64>` header value.
 */
export function computeTeamsHmacSignature(params: {
  hmacSecretBase64: string;
  rawBody: string | Uint8Array;
}): string {
  const keyBuf = decodeStrictBase64(params.hmacSecretBase64);
  if (!keyBuf || keyBuf.length < 16) {
    throw new Error(
      "TEAMS_OUTGOING_HMAC_SECRET must be valid base64 encoding at least 16 bytes."
    );
  }
  const bodyBuf =
    typeof params.rawBody === "string"
      ? Buffer.from(params.rawBody, "utf8")
      : Buffer.from(params.rawBody);
  const digestBase64 = createHmac("sha256", keyBuf)
    .update(bodyBuf)
    .digest("base64");
  return `HMAC ${digestBase64}`;
}

/**
 * Performs fail-closed constant-time verification of Microsoft Teams Outgoing Webhook
 * `Authorization: HMAC <base64>` signatures.
 */
export function verifyTeamsHmacSignature(
  options: VerifyTeamsHmacOptions
): TeamsVerificationResult {
  if (!isValidTeamsHmacSecret(options.hmacSecretBase64)) {
    return { valid: false, reason: "invalid_or_missing_teams_hmac_secret" };
  }
  const keyBuf = decodeStrictBase64(options.hmacSecretBase64)!;

  const authLookup = getSingleHeader(
    options.headers,
    TEAMS_AUTHORIZATION_HEADER
  );
  if (!authLookup.ok) {
    return { valid: false, reason: authLookup.reason };
  }

  const rawAuth = authLookup.value?.trim();
  if (!rawAuth) {
    return { valid: false, reason: "missing_authorization_header" };
  }

  const match = HMAC_AUTH_RE.exec(rawAuth);
  if (!match?.[1]) {
    return { valid: false, reason: "invalid_authorization_scheme" };
  }

  const providedBuf = decodeStrictBase64(match[1]);
  if (!providedBuf || providedBuf.length !== 32) {
    return { valid: false, reason: "invalid_hmac_signature_format" };
  }

  const bodyBuf =
    typeof options.rawBody === "string"
      ? Buffer.from(options.rawBody, "utf8")
      : Buffer.from(options.rawBody);
  const expectedBuf = createHmac("sha256", keyBuf).update(bodyBuf).digest();

  if (
    expectedBuf.length !== providedBuf.length ||
    !timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return { valid: false, reason: "signature_mismatch" };
  }

  return { valid: true };
}

/**
 * Strictly validates a Microsoft Teams Incoming Webhook or Workflows Webhook HTTPS URL
 * (`*.webhook.office.com`, `*.webhook.office365.us`, `*.logic.azure.com`, `*.api.powerplatform.com`)
 * to prevent SSRF, credential injection, private IP access, and non-HTTPS schemes.
 */
export function validateTeamsWebhookUrl(
  rawUrl: string | null | undefined
): string | null {
  if (!rawUrl) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  if (parsed.port !== "") {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname.endsWith(".") || isIP(hostname) !== 0) {
    return null;
  }
  if (parsed.pathname.includes("..") || trimmed.includes("..")) {
    return null;
  }

  const matched = ALLOWED_TEAMS_WEBHOOK_TARGETS.some(
    ({ hostSuffix, requiredPathPrefix }) =>
      hostname.endsWith(hostSuffix) &&
      hostname.length > hostSuffix.length &&
      parsed.pathname.startsWith(requiredPathPrefix) &&
      parsed.pathname.length > requiredPathPrefix.length
  );
  if (!matched) {
    return null;
  }

  return parsed.toString();
}

/**
 * Creates a zero-dep, SSRF-hardened (`redirect: "error"`) Microsoft Teams Adaptive Card sender.
 */
export function createTeamsWebhookSender(
  options: TeamsWebhookSenderOptions
): TeamsWebhookSender {
  const validatedUrl = validateTeamsWebhookUrl(options.webhookUrl);
  if (!validatedUrl) {
    throw new Error(
      "Invalid TEAMS_WEBHOOK_URL: expected an https:// Microsoft Teams Incoming Webhook or Workflows URL."
    );
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;

  return {
    async sendAdaptiveCard(payload: TeamsMessagePayload): Promise<unknown> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const secretList = [options.webhookUrl, validatedUrl];

      try {
        const res = await fetchImpl(validatedUrl, {
          method: "POST",
          headers: {
            "content-type": "application/json; charset=utf-8",
            accept: "application/json",
          },
          body: JSON.stringify(payload),
          redirect: "error",
          signal: controller.signal,
        });

        const text = await res.text();
        if (
          !res.ok ||
          text.trim().toLowerCase().startsWith("webhook message delivery failed")
        ) {
          throw new Error(
            redactSecrets(
              `Teams webhook delivery failed (HTTP ${res.status}): ${text.slice(0, 180)}`,
              secretList
            )
          );
        }

        if (!text) {
          return { ok: true, status: res.status };
        }
        try {
          return JSON.parse(text) as unknown;
        } catch {
          return { ok: true, status: res.status, body: text.slice(0, 64) };
        }
      } catch (err) {
        if (
          err instanceof Error &&
          (err.name === "AbortError" || err.name === "TimeoutError")
        ) {
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(redactSecrets(msg, secretList));
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * Extracts clean command text from a Teams Outgoing Webhook `Activity` payload,
 * stripping `<at>BotName</at>` mentions and Teams HTML wrappers.
 */
export function extractTeamsCommandText(
  activity: TeamsOutgoingWebhookActivity
): string {
  let text = typeof activity.text === "string" ? activity.text : "";
  if (!text) {
    return "";
  }

  if (Array.isArray(activity.entities)) {
    for (const entity of activity.entities) {
      if (
        entity &&
        typeof entity === "object" &&
        entity.type === "mention" &&
        typeof entity.text === "string" &&
        entity.text
      ) {
        text = text.replaceAll(entity.text, " ");
      }
    }
  }

  text = text
    .replace(MENTION_TAG_RE, " ")
    .replace(TEAMS_WRAPPER_TAG_RE, " ")
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/gi, (match, key: string) =>
      HTML_ENTITIES[key.toLowerCase()] ?? match
    );

  return text.replace(/\s+/g, " ").trim();
}

/**
 * Routes a verified Teams Outgoing Webhook message activity and returns an Adaptive Card v1.4 payload.
 */
export async function handleTeamsOutgoingActivity(
  activity: TeamsOutgoingWebhookActivity,
  options: {
    lawClient: LawApiClient;
    apiBaseUrl?: string;
    getTodayIsoDate?: () => string;
    secrets?: ReadonlyArray<string | undefined>;
    onError?: (redactedMessage: string) => void;
  }
): Promise<TeamsMessagePayload> {
  const cleanedText = extractTeamsCommandText(activity);
  if (!cleanedText) {
    return renderTeamsCommandCard(
      { kind: "help" },
      options.secrets,
      options.apiBaseUrl
    );
  }

  const isSlash = cleanedText.startsWith("/");
  const parsed = parseLawCommand(cleanedText, { requireSlash: true });

  const outcome = parsed.recognized
    ? await executeLawCommand(parsed, {
        lawClient: options.lawClient,
        getTodayIsoDate: options.getTodayIsoDate,
        secrets: options.secrets,
        onError: options.onError,
        logPrefix: "[teams-law-bot]",
      })
    : isSlash
      ? ({ kind: "unknown", rawCommand: parsed.command || cleanedText } as const)
      : ({ kind: "guide" } as const);

  return renderTeamsCommandCard(outcome, options.secrets, options.apiBaseUrl);
}

function recordBoundedActivityCache(
  cache: Map<string, TeamsMessagePayload>,
  id: string,
  payload: TeamsMessagePayload,
  maxEntries: number
): void {
  if (!cache.has(id) && cache.size >= maxEntries) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
  cache.set(id, payload);
}

/**
 * Creates the `node:http` handler for Microsoft Teams Outgoing Webhooks (`POST /teams/messages`).
 */
export function createTeamsOutgoingWebhookHandler(
  options: TeamsOutgoingWebhookHandlerOptions
) {
  const maxBodyBytes = options.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  const toleranceSeconds =
    options.toleranceSeconds ?? TEAMS_REPLAY_TOLERANCE_SECONDS;
  const requireTimestamp = options.requireTimestamp ?? true;
  const commandTimeoutMs = options.commandTimeoutMs ?? 4_000;
  const maxSeenActivities = options.maxSeenActivities ?? 1_000;
  const seenActivityResponses = new Map<string, TeamsMessagePayload>();
  const inFlightActivityIds = new Set<string>();
  const secrets = options.secrets ?? [options.hmacSecretBase64];

  return async function handleTeamsRequest(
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

    // Fail closed: verify Teams Authorization: HMAC <base64> before parsing JSON.
    const verification = verifyTeamsHmacSignature({
      hmacSecretBase64: options.hmacSecretBase64,
      rawBody,
      headers: req.headers,
    });
    if (!verification.valid) {
      sendJson(res, 401, {
        ok: false,
        error: "unauthorized",
        ...(verification.reason ? { reason: verification.reason } : {}),
      });
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody.toString("utf8"));
    } catch {
      sendJson(res, 400, { ok: false, error: "invalid_json" });
      return;
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      sendJson(res, 400, { ok: false, error: "invalid_teams_activity" });
      return;
    }

    const activity = parsed as TeamsOutgoingWebhookActivity;

    // Replay defense: enforce ±5 min window on Teams HMAC-signed `activity.timestamp`.
    if (activity.timestamp === undefined) {
      if (requireTimestamp) {
        sendJson(res, 401, {
          ok: false,
          error: "unauthorized",
          reason: "missing_activity_timestamp",
        });
        return;
      }
    } else {
      if (
        typeof activity.timestamp !== "string" ||
        !Number.isFinite(toleranceSeconds) ||
        toleranceSeconds < 0
      ) {
        sendJson(res, 401, {
          ok: false,
          error: "unauthorized",
          reason: "invalid_activity_timestamp",
        });
        return;
      }
      const tsMs = Date.parse(activity.timestamp);
      const nowMs = options.nowSeconds ? options.nowSeconds() * 1000 : Date.now();
      if (!Number.isFinite(tsMs)) {
        sendJson(res, 401, {
          ok: false,
          error: "unauthorized",
          reason: "invalid_activity_timestamp",
        });
        return;
      }
      if (Math.abs(nowMs - tsMs) > toleranceSeconds * 1000) {
        sendJson(res, 401, {
          ok: false,
          error: "unauthorized",
          reason: "timestamp_outside_tolerance",
        });
        return;
      }
    }

    if (typeof activity.type === "string" && activity.type !== "message") {
      sendJson(res, 200, {
        type: "message",
        text: "Chỉ hỗ trợ sự kiện tin nhắn lệnh (/tra, /danhmuc, /hieuluc, /xacminh, /bieumau, /hopdong, /hs, /thutuc, /help).",
      });
      return;
    }

    const activityId =
      typeof activity.id === "string" ? activity.id.trim() : "";
    if (activityId) {
      const cached = seenActivityResponses.get(activityId);
      if (cached) {
        sendJson(res, 200, cached as unknown as Record<string, unknown>);
        return;
      }
      if (inFlightActivityIds.has(activityId)) {
        sendJson(res, 409, { ok: false, error: "in_progress" });
        return;
      }
      inFlightActivityIds.add(activityId);
    }

    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    try {
      const cardPayload = await Promise.race([
        handleTeamsOutgoingActivity(activity, {
          lawClient: options.lawClient,
          apiBaseUrl: options.apiBaseUrl,
          getTodayIsoDate: options.getTodayIsoDate,
          secrets,
          onError: options.onError,
        }),
        new Promise<TeamsMessagePayload>((resolveTimeout) => {
          timeoutHandle = setTimeout(() => {
            timedOut = true;
            resolveTimeout(
              renderTeamsCommandCard(
                {
                  kind: "error",
                  summaryVi:
                    "Yêu cầu tra cứu vượt quá giới hạn phản hồi 5 giây của Microsoft Teams.",
                  detailVi:
                    "Máy chủ pháp lý phản hồi chậm hơn thời gian chờ của Outgoing Webhook. Vui lòng thử lại với từ khóa ngắn gọn hơn.",
                },
                secrets
              )
            );
          }, commandTimeoutMs);
          timeoutHandle.unref();
        }),
      ]);
      if (activityId && !timedOut) {
        recordBoundedActivityCache(
          seenActivityResponses,
          activityId,
          cardPayload,
          maxSeenActivities
        );
      }
      sendJson(res, 200, cardPayload as unknown as Record<string, unknown>);
    } catch (err) {
      const detail =
        err instanceof Error ? (err.stack ?? err.message) : String(err);
      options.onError?.(
        redactSecrets(
          `[teams-law-bot] Outgoing webhook handler failed: ${detail}`,
          secrets
        )
      );
      sendJson(res, 500, { ok: false, error: "internal_error" });
    } finally {
      if (timeoutHandle !== undefined) {
        clearTimeout(timeoutHandle);
      }
      if (activityId) {
        inFlightActivityIds.delete(activityId);
      }
    }
  };
}
