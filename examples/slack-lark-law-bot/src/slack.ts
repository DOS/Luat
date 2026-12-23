import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  executeLawCommand,
  parseLawCommand,
  redactSecrets,
} from "./commands.ts";
import {
  renderSlackCommandPayload,
  sanitizeHttpUrl,
  type SlackBlockKitPayload,
} from "./format.ts";
import {
  getSingleHeader,
  MAX_WEBHOOK_BODY_BYTES,
  PayloadTooLargeError,
  readRawBody,
  sendJson,
  type LawApiClient,
} from "./sdk.ts";

export const SLACK_SIGNATURE_HEADER = "x-slack-signature";
export const SLACK_TIMESTAMP_HEADER = "x-slack-request-timestamp";
export const SLACK_REPLAY_TOLERANCE_SECONDS = 300; // ±5 minutes

const SLACK_SIG_RE = /^v0=([0-9a-f]{64})$/i;
const INTEGER_RE = /^[0-9]+$/;

export interface VerifySlackSignatureOptions {
  signingSecret: string;
  rawBody: string | Uint8Array;
  headers: Record<string, string | string[] | undefined>;
  toleranceSeconds?: number;
  nowSeconds?: number;
}

export interface SlackVerificationResult {
  valid: boolean;
  timestamp?: number;
  reason?: string;
}

export interface SlackSlashCommandPayload {
  command: string;
  text: string;
  responseUrl?: string;
  userId?: string;
  channelId?: string;
  teamId?: string;
}

export interface SlackAlertSender {
  sendBlockKitMessage(payload: SlackBlockKitPayload): Promise<unknown>;
}

export interface SlackSenderOptions {
  webhookUrl?: string;
  botToken?: string;
  alertChannel?: string;
  apiBaseUrl?: string;
  fetchImpl?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export interface SlackHandlerOptions {
  signingSecret: string;
  lawClient: LawApiClient;
  maxBodyBytes?: number;
  toleranceSeconds?: number;
  nowSeconds?: () => number;
  getTodayIsoDate?: () => string;
  secrets?: ReadonlyArray<string | undefined>;
  useResponseUrl?: boolean;
  allowArbitraryResponseUrl?: boolean;
  pinnedApiOrigin?: string;
  fetchImpl?: typeof globalThis.fetch;
  onError?: (redactedMessage: string) => void;
}

/**
 * Computes Slack `v0=<hex>` HMAC-SHA256 signature over `v0:<timestamp>:<rawBody>`.
 */
export function computeSlackSignature(params: {
  signingSecret: string;
  timestamp: number | string;
  rawBody: string | Uint8Array;
}): string {
  const bodyBuf =
    typeof params.rawBody === "string"
      ? Buffer.from(params.rawBody, "utf8")
      : Buffer.from(params.rawBody);
  const digest = createHmac("sha256", params.signingSecret)
    .update(`v0:${params.timestamp}:`, "utf8")
    .update(bodyBuf)
    .digest("hex");
  return `v0=${digest}`;
}

/**
 * Performs fail-closed constant-time verification of Slack `X-Slack-Signature`
 * and ±5-minute `X-Slack-Request-Timestamp` replay protection.
 */
export function verifySlackSignature(
  options: VerifySlackSignatureOptions
): SlackVerificationResult {
  const secret = options.signingSecret.trim();
  if (!secret) {
    return { valid: false, reason: "missing_slack_signing_secret" };
  }

  const tsLookup = getSingleHeader(options.headers, SLACK_TIMESTAMP_HEADER);
  if (!tsLookup.ok) {
    return { valid: false, reason: tsLookup.reason };
  }
  const sigLookup = getSingleHeader(options.headers, SLACK_SIGNATURE_HEADER);
  if (!sigLookup.ok) {
    return { valid: false, reason: sigLookup.reason };
  }

  const rawTs = tsLookup.value?.trim();
  const rawSig = sigLookup.value?.trim();
  if (!rawTs) {
    return { valid: false, reason: "missing_timestamp_header" };
  }
  if (!rawSig) {
    return { valid: false, reason: "missing_signature_header" };
  }

  if (!INTEGER_RE.test(rawTs)) {
    return { valid: false, reason: "invalid_timestamp_format" };
  }
  const timestamp = Number.parseInt(rawTs, 10);
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    return { valid: false, reason: "invalid_timestamp_value" };
  }

  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const toleranceSeconds =
    options.toleranceSeconds ?? SLACK_REPLAY_TOLERANCE_SECONDS;
  if (
    !Number.isFinite(nowSeconds) ||
    !Number.isFinite(toleranceSeconds) ||
    toleranceSeconds < 0
  ) {
    return { valid: false, timestamp, reason: "invalid_tolerance_parameters" };
  }
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    return { valid: false, timestamp, reason: "timestamp_outside_tolerance" };
  }

  const sigMatch = SLACK_SIG_RE.exec(rawSig);
  if (!sigMatch?.[1]) {
    return { valid: false, timestamp, reason: "invalid_signature_format" };
  }

  const expectedSig = computeSlackSignature({
    signingSecret: secret,
    timestamp,
    rawBody: options.rawBody,
  });
  const expectedBuf = Buffer.from(expectedSig.slice(3), "hex");
  const providedBuf = Buffer.from(sigMatch[1], "hex");

  if (
    expectedBuf.length !== providedBuf.length ||
    !timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return { valid: false, timestamp, reason: "signature_mismatch" };
  }

  return { valid: true, timestamp };
}

/**
 * Parses `application/x-www-form-urlencoded` Slack Slash Command payloads.
 */
export function parseSlackSlashCommand(
  rawBody: string | Uint8Array
): SlackSlashCommandPayload {
  const bodyStr =
    typeof rawBody === "string"
      ? rawBody
      : Buffer.from(rawBody).toString("utf8");
  const params = new URLSearchParams(bodyStr);

  return {
    command: (params.get("command") ?? "/luat").trim(),
    text: (params.get("text") ?? "").trim(),
    ...(params.get("response_url")?.trim()
      ? { responseUrl: params.get("response_url")!.trim() }
      : {}),
    ...(params.get("user_id")?.trim()
      ? { userId: params.get("user_id")!.trim() }
      : {}),
    ...(params.get("channel_id")?.trim()
      ? { channelId: params.get("channel_id")!.trim() }
      : {}),
    ...(params.get("team_id")?.trim()
      ? { teamId: params.get("team_id")!.trim() }
      : {}),
  };
}

/**
 * Validates Slack `response_url` to mitigate SSRF (HTTPS + `.slack.com` host by default).
 */
export function isAllowedSlackResponseUrl(
  rawUrl: string | undefined,
  allowArbitraryHosts = false
): string | null {
  const safe = sanitizeHttpUrl(rawUrl);
  if (!safe) {
    return null;
  }
  const parsed = new URL(safe);
  if (allowArbitraryHosts) {
    return parsed.toString();
  }
  if (
    parsed.protocol === "https:" &&
    (parsed.hostname === "hooks.slack.com" ||
      parsed.hostname.endsWith(".slack.com"))
  ) {
    return parsed.toString();
  }
  return null;
}

/**
 * Creates a zero-dep Slack outbound sender using either `SLACK_WEBHOOK_URL`
 * or Slack Web API `chat.postMessage` (`SLACK_BOT_TOKEN` + `SLACK_ALERT_CHANNEL`).
 */
export function createSlackAlertSender(
  options: SlackSenderOptions
): SlackAlertSender {
  const webhookUrl = options.webhookUrl?.trim();
  const botToken = options.botToken?.trim();
  const alertChannel = options.alertChannel?.trim();
  const apiBaseUrl = (options.apiBaseUrl?.trim() || "https://slack.com/api").replace(
    /\/+$/,
    ""
  );
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;

  if (!webhookUrl && !(botToken && alertChannel)) {
    throw new Error(
      "Configure SLACK_WEBHOOK_URL or both SLACK_BOT_TOKEN and SLACK_ALERT_CHANNEL."
    );
  }

  return {
    async sendBlockKitMessage(payload: SlackBlockKitPayload): Promise<unknown> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      const endpoint = webhookUrl
        ? webhookUrl
        : `${apiBaseUrl}/chat.postMessage`;
      const headers: Record<string, string> = {
        "content-type": "application/json; charset=utf-8",
        accept: "application/json",
        ...(webhookUrl ? {} : { authorization: `Bearer ${botToken}` }),
      };
      const bodyPayload = webhookUrl
        ? { text: payload.text, blocks: payload.blocks }
        : {
            channel: alertChannel,
            text: payload.text,
            blocks: payload.blocks,
          };

      const secretList = [webhookUrl, botToken];
      try {
        const res = await fetchImpl(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(bodyPayload),
          signal: controller.signal,
        });
        const text = await res.text();
        if (!res.ok) {
          throw new Error(
            redactSecrets(
              `Slack delivery failed (HTTP ${res.status}): ${text.slice(0, 180)}`,
              secretList
            )
          );
        }
        if (!webhookUrl) {
          let parsed: { ok?: boolean; error?: string } | undefined;
          if (text.length > 0) {
            try {
              parsed = JSON.parse(text) as { ok?: boolean; error?: string };
            } catch {
              parsed = undefined;
            }
          }
          if (parsed?.ok !== true) {
            throw new Error(
              redactSecrets(
                `Slack chat.postMessage error: ${parsed?.error ?? "invalid_slack_response"}`,
                secretList
              )
            );
          }
        }
        return text || { ok: true };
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
 * Handles Slack `/luat` Slash Commands and responds with Slack Block Kit JSON.
 */
export async function handleSlackSlashCommand(
  slashPayload: SlackSlashCommandPayload,
  options: {
    lawClient: LawApiClient;
    getTodayIsoDate?: () => string;
    pinnedApiOrigin?: string;
    secrets?: ReadonlyArray<string | undefined>;
    onError?: (redactedMessage: string) => void;
  }
): Promise<SlackBlockKitPayload> {
  const cmdLower = slashPayload.command.trim().toLowerCase();
  const effectiveInput =
    cmdLower === "/tra" ||
    cmdLower === "/hieuluc" ||
    cmdLower === "/xacminh" ||
    cmdLower === "/anle" ||
    cmdLower === "/mst" ||
    cmdLower === "/hoadon" ||
    cmdLower === "/bieumau" ||
    cmdLower === "/hopdong" ||
    cmdLower === "/danhmuc" ||
    cmdLower === "/hs" ||
    cmdLower === "/thutuc"
      ? `${cmdLower} ${slashPayload.text}`.trim()
      : slashPayload.text;

  const parsed = parseLawCommand(effectiveInput);
  const outcome = await executeLawCommand(parsed, {
    lawClient: options.lawClient,
    getTodayIsoDate: options.getTodayIsoDate,
    secrets: options.secrets,
    onError: options.onError,
    logPrefix: "[slack-law-bot]",
  });

  return renderSlackCommandPayload(outcome, options.secrets, {
    pinnedApiOrigin: options.pinnedApiOrigin,
  });
}

/**
 * Creates the `node:http` handler for Slack Slash Commands (`POST /slack/commands`).
 */
export function createSlackCommandHandler(options: SlackHandlerOptions) {
  const maxBodyBytes = options.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  const secrets = options.secrets ?? [options.signingSecret];
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  return async function handleSlackRequest(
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

    const verification = verifySlackSignature({
      signingSecret: options.signingSecret,
      rawBody,
      headers: req.headers,
      toleranceSeconds: options.toleranceSeconds,
      ...(options.nowSeconds ? { nowSeconds: options.nowSeconds() } : {}),
    });
    if (!verification.valid) {
      sendJson(res, 401, {
        ok: false,
        error: "unauthorized",
        ...(verification.reason ? { reason: verification.reason } : {}),
      });
      return;
    }

    const slashPayload = parseSlackSlashCommand(rawBody);
    const useResponseUrl = options.useResponseUrl ?? true;
    const allowedResponseUrl = useResponseUrl
      ? isAllowedSlackResponseUrl(
          slashPayload.responseUrl,
          options.allowArbitraryResponseUrl
        )
      : null;

    if (allowedResponseUrl) {
      // Acknowledge within Slack's 3-second deadline, then post Block Kit payload asynchronously.
      sendJson(res, 200, {
        response_type: "ephemeral",
        text: "⏳ Đang tra cứu cơ sở dữ liệu pháp luật DOS / Luat.app…",
      });

      void handleSlackSlashCommand(slashPayload, {
        lawClient: options.lawClient,
        getTodayIsoDate: options.getTodayIsoDate,
        pinnedApiOrigin: options.pinnedApiOrigin,
        secrets,
        onError: options.onError,
      })
        .then(async (blockPayload) => {
          const resp = await fetchImpl(allowedResponseUrl, {
            method: "POST",
            headers: { "content-type": "application/json; charset=utf-8" },
            body: JSON.stringify(blockPayload),
            redirect: "error",
            signal: AbortSignal.timeout(10_000),
          });
          if (!resp.ok) {
            const errText = await resp.text().catch(() => "");
            throw new Error(
              `HTTP ${resp.status}${errText ? `: ${errText.slice(0, 140)}` : ""}`
            );
          }
        })
        .catch((err) => {
          const detail = err instanceof Error ? err.message : String(err);
          options.onError?.(
            redactSecrets(
              `[slack-law-bot] Async response_url delivery failed: ${detail}`,
              secrets
            )
          );
        });
      return;
    }

    try {
      const blockPayload = await handleSlackSlashCommand(slashPayload, {
        lawClient: options.lawClient,
        getTodayIsoDate: options.getTodayIsoDate,
        pinnedApiOrigin: options.pinnedApiOrigin,
        secrets,
        onError: options.onError,
      });
      sendJson(
        res,
        200,
        blockPayload as unknown as Record<string, unknown>
      );
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      options.onError?.(
        redactSecrets(
          `[slack-law-bot] Slash command handler failed: ${detail}`,
          secrets
        )
      );
      sendJson(res, 500, { ok: false, error: "internal_error" });
    }
  };
}
