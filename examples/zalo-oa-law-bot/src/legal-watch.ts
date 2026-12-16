import type { IncomingMessage, ServerResponse } from "node:http";
import type {
  VerifyWebhookSignatureOptions,
  WebhookEvent,
  WebhookVerificationResult,
} from "@dos.ai/law";
import { formatLegalWatchAlert, redactSecrets } from "./format.ts";
import {
  MAX_WEBHOOK_BODY_BYTES,
  PayloadTooLargeError,
  readRawBody,
  recordBoundedSeen,
  sendJson,
} from "./sdk.ts";
import { ZaloOaApiError, type ZaloOaSender } from "./zalo.ts";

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
  zalo: ZaloOaSender;
  subscribedUserIds: ReadonlyArray<string>;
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
 * Creates a fail-closed, replay-protected, idempotent `/webhooks/dos-law` handler
 * that fans out formatted Vietnamese legal change alerts to subscribed Zalo OA users.
 */
export function createLegalWatchHandler(options: LegalWatchHandlerOptions) {
  const seen = options.seenDeliveryIds ?? new Set<string>();
  const deliveredTargetsByDeliveryId = new Map<string, Set<string>>();
  const inFlight = new Set<string>();
  const maxSeenEntries = options.maxSeenEntries ?? 10_000;
  const maxBodyBytes = options.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  const toleranceSeconds =
    options.toleranceSeconds ?? LEGAL_WATCH_TOLERANCE_SECONDS;
  const secrets = options.secrets ?? [options.webhookSecret];

  const uniqueSubscribers: string[] = [];
  const seenSubscribers = new Set<string>();
  for (const rawId of options.subscribedUserIds) {
    const id = rawId.trim();
    if (id && !seenSubscribers.has(id)) {
      seenSubscribers.add(id);
      uniqueSubscribers.push(id);
    }
  }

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

    // Fail closed if webhook secret is missing or below the 16-char minimum.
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
      const alertText = redactSecrets(
        formatLegalWatchAlert(parsed, verification.deliveryId),
        secrets
      );

      let sentForDelivery = deliveredTargetsByDeliveryId.get(deliveryKey);
      if (!sentForDelivery) {
        if (deliveredTargetsByDeliveryId.size >= maxSeenEntries) {
          const oldestKey = deliveredTargetsByDeliveryId.keys().next().value;
          if (oldestKey !== undefined) {
            deliveredTargetsByDeliveryId.delete(oldestKey);
          }
        }
        sentForDelivery = new Set<string>();
        deliveredTargetsByDeliveryId.set(deliveryKey, sentForDelivery);
      }

      let newlyDelivered = 0;
      const failedUserIds: string[] = [];

      for (const userId of uniqueSubscribers) {
        if (sentForDelivery.has(userId)) {
          continue;
        }
        try {
          await options.zalo.sendTextMessage(userId, alertText);
          sentForDelivery.add(userId);
          newlyDelivered++;
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          const isPermanent =
            err instanceof ZaloOaApiError && err.permanent;
          options.onError?.(
            redactSecrets(
              `[zalo-oa-law-bot] Legal Watch fan-out to ${userId} ${isPermanent ? "skipped (permanent Zalo error)" : "failed"} for delivery ${verification.deliveryId}: ${detail}`,
              secrets
            )
          );
          if (isPermanent) {
            // Do not block the entire delivery or trigger infinite retries for unreachably blocked/expired users.
            sentForDelivery.add(userId);
          } else {
            failedUserIds.push(userId);
          }
        }
      }

      if (failedUserIds.length > 0) {
        sendJson(res, 500, {
          ok: false,
          error: "fanout_delivery_failed",
          delivery_id: verification.deliveryId,
          failed_count: failedUserIds.length,
        });
        return;
      }

      if (options.onEvent) {
        await options.onEvent(parsed, verification.deliveryId);
      }

      // Mark complete only after all subscribers and optional callback succeed.
      recordBoundedSeen(seen, deliveryKey, maxSeenEntries);
      deliveredTargetsByDeliveryId.delete(deliveryKey);

      sendJson(res, 200, {
        ok: true,
        status: "processed",
        delivery_id: verification.deliveryId,
        event_type: parsed.event_type,
        delivered_count: newlyDelivered,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      options.onError?.(
        redactSecrets(
          `[zalo-oa-law-bot] Legal Watch delivery ${verification.deliveryId} failed: ${detail}`,
          secrets
        )
      );
      sendJson(res, 500, { ok: false, error: "processing_failed" });
    } finally {
      inFlight.delete(deliveryKey);
    }
  };
}
