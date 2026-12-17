import type { IncomingMessage, ServerResponse } from "node:http";
import type {
  VerifyWebhookSignatureOptions,
  WebhookEvent,
  WebhookVerificationResult,
} from "@dos.ai/law";
import { redactSecrets } from "./commands.ts";
import type { DiscordWebhookSender } from "./discord.ts";
import { formatDiscordLegalWatchPayload } from "./format.ts";
import {
  MAX_WEBHOOK_BODY_BYTES,
  PayloadTooLargeError,
  readRawBody,
  recordBoundedSeen,
  sendJson,
} from "./sdk.ts";

export const LEGAL_WATCH_TOLERANCE_SECONDS = 300; // ±5 minutes
const MIN_WEBHOOK_SECRET_LENGTH = 16;

const STANDARD_EVENT_TYPES = new Set([
  "legal.document.published",
  "legal.document.amended",
  "legal.document.repealed",
  "legal.wiki.stale",
]);

export type VerifyWebhookSignatureFn = (
  options: VerifyWebhookSignatureOptions
) => WebhookVerificationResult;

export interface LegalWatchHandlerOptions {
  webhookSecret: string;
  verifyWebhookSignature: VerifyWebhookSignatureFn;
  discordSender?: DiscordWebhookSender;
  seenDeliveryIds?: Set<string>;
  maxSeenEntries?: number;
  maxBodyBytes?: number;
  toleranceSeconds?: number;
  nowSeconds?: () => number;
  secrets?: ReadonlyArray<string | undefined>;
  onEvent?: (event: WebhookEvent, deliveryId: string) => void | Promise<void>;
  onError?: (redactedMessage: string) => void;
}

function isOptionalString(val: unknown): val is string | undefined {
  return val === undefined || typeof val === "string";
}

function isStringArray(val: unknown): val is string[] {
  return Array.isArray(val) && val.every((item) => typeof item === "string");
}

/**
 * Validates that a parsed JSON payload matches one of the 5 canonical Legal Watch events.
 */
export function isValidWebhookEvent(value: unknown): value is WebhookEvent {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  if (
    typeof obj["event_type"] !== "string" ||
    typeof obj["delivery_id"] !== "string" ||
    typeof obj["occurred_at"] !== "string" ||
    !isOptionalString(obj["doc_uri"]) ||
    !isOptionalString(obj["doc_number"]) ||
    (obj["domains"] !== undefined && !isStringArray(obj["domains"]))
  ) {
    return false;
  }
  if (obj["event_type"] === "legal.obligation.impacted") {
    return (
      isStringArray(obj["domains"]) &&
      obj["domains"].length > 0 &&
      typeof obj["effective_from"] === "string" &&
      isStringArray(obj["affected_entity_profiles"]) &&
      typeof obj["gold_verified"] === "boolean"
    );
  }
  return (
    STANDARD_EVENT_TYPES.has(obj["event_type"]) &&
    isOptionalString(obj["effective_from"]) &&
    isOptionalString(obj["summary"]) &&
    (obj["preliminary"] === undefined || typeof obj["preliminary"] === "boolean")
  );
}

/**
 * Creates a fail-closed, ±5-minute replay-protected, idempotent `/webhooks/dos-law`
 * handler forwarding formatted Discord Embed alerts to a validated Discord webhook URL.
 */
export function createLegalWatchHandler(options: LegalWatchHandlerOptions) {
  const seen = options.seenDeliveryIds ?? new Set<string>();
  const forwardedDeliveries = new Set<string>();
  const inFlight = new Set<string>();
  const maxSeenEntries = options.maxSeenEntries ?? 10_000;
  const maxBodyBytes = options.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  const toleranceSeconds =
    options.toleranceSeconds ?? LEGAL_WATCH_TOLERANCE_SECONDS;
  const secrets = options.secrets ?? [options.webhookSecret];

  return async function handleLegalWatchRequest(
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

    const secret = options.webhookSecret.trim();
    if (secret.length < MIN_WEBHOOK_SECRET_LENGTH) {
      sendJson(res, 401, {
        ok: false,
        error: "WEBHOOK_SIGNATURE_INVALID",
        reason: "webhook_secret_not_configured",
      });
      return;
    }

    const verification = options.verifyWebhookSignature({
      secret,
      rawBody,
      headers: req.headers,
      toleranceSeconds,
      ...(options.nowSeconds ? { nowSeconds: options.nowSeconds() } : {}),
    });

    if (!verification.valid || !verification.deliveryId) {
      sendJson(res, 401, {
        ok: false,
        error: verification.code ?? "WEBHOOK_SIGNATURE_INVALID",
        ...(verification.reason ? { reason: verification.reason } : {}),
      });
      return;
    }

    const deliveryKey = verification.deliveryId.toLowerCase();

    if (seen.has(deliveryKey) || seen.has(verification.deliveryId)) {
      sendJson(res, 200, {
        ok: true,
        status: "duplicate",
        delivery_id: verification.deliveryId,
      });
      return;
    }

    if (inFlight.has(deliveryKey)) {
      sendJson(res, 409, {
        ok: false,
        status: "in_progress",
        delivery_id: verification.deliveryId,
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

    if (!isValidWebhookEvent(parsed)) {
      sendJson(res, 400, { ok: false, error: "invalid_webhook_event" });
      return;
    }

    if (parsed.delivery_id.toLowerCase() !== deliveryKey) {
      sendJson(res, 400, { ok: false, error: "delivery_id_mismatch" });
      return;
    }

    inFlight.add(deliveryKey);
    try {
      const discordPayload = formatDiscordLegalWatchPayload(
        parsed,
        verification.deliveryId,
        secrets
      );

      let forwarded = forwardedDeliveries.has(deliveryKey);
      if (options.discordSender && !forwarded) {
        try {
          await options.discordSender.sendEmbeds(discordPayload);
          forwarded = true;
          recordBoundedSeen(forwardedDeliveries, deliveryKey, maxSeenEntries);
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          options.onError?.(
            redactSecrets(
              `[discord-law-bot] Discord Legal Watch delivery failed for ${verification.deliveryId}: ${detail}`,
              secrets
            )
          );
          sendJson(res, 500, {
            ok: false,
            error: "alert_forwarding_failed",
            delivery_id: verification.deliveryId,
          });
          return;
        }
      }

      if (options.onEvent) {
        await options.onEvent(parsed, verification.deliveryId);
      }

      // Mark complete only after outbound forwarding & callbacks succeed.
      recordBoundedSeen(seen, deliveryKey, maxSeenEntries);
      forwardedDeliveries.delete(deliveryKey);

      sendJson(res, 200, {
        ok: true,
        status: "processed",
        delivery_id: verification.deliveryId,
        event_type: parsed.event_type,
        forwarded,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      options.onError?.(
        redactSecrets(
          `[discord-law-bot] Legal Watch delivery ${verification.deliveryId} failed: ${detail}`,
          secrets
        )
      );
      sendJson(res, 500, { ok: false, error: "processing_failed" });
    } finally {
      inFlight.delete(deliveryKey);
    }
  };
}
