import type { IncomingMessage, ServerResponse } from "node:http";
import type {
  VerifyWebhookSignatureOptions,
  WebhookEvent,
  WebhookVerificationResult,
} from "@dos.ai/law";
import { redactSecrets } from "./commands.ts";
import {
  formatLarkLegalWatchCard,
  formatSlackLegalWatchPayload,
} from "./format.ts";
import type { LarkWebhookAlertSender } from "./lark.ts";
import {
  MAX_WEBHOOK_BODY_BYTES,
  PayloadTooLargeError,
  readRawBody,
  sendJson,
} from "./sdk.ts";
import type { SlackAlertSender } from "./slack.ts";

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
  slackSender?: SlackAlertSender;
  larkSender?: LarkWebhookAlertSender;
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
 * Creates a fail-closed, ±5-minute replay-protected, idempotent `/webhooks/dos-law`
 * handler forwarding structured Slack Block Kit and Lark Interactive Card alerts.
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
      let sentTargets = deliveredTargetsByDeliveryId.get(deliveryKey);
      if (!sentTargets) {
        if (deliveredTargetsByDeliveryId.size >= maxSeenEntries) {
          const oldestKey = deliveredTargetsByDeliveryId.keys().next().value;
          if (oldestKey !== undefined) {
            deliveredTargetsByDeliveryId.delete(oldestKey);
          }
        }
        sentTargets = new Set<string>();
        deliveredTargetsByDeliveryId.set(deliveryKey, sentTargets);
      }

      const slackPayload = formatSlackLegalWatchPayload(
        parsed,
        verification.deliveryId
      );
      const larkCard = formatLarkLegalWatchCard(
        parsed,
        verification.deliveryId
      );

      const deliveredTargets: string[] = [];
      const failedTargets: string[] = [];

      if (options.slackSender && !sentTargets.has("slack")) {
        try {
          await options.slackSender.sendBlockKitMessage(slackPayload);
          sentTargets.add("slack");
          deliveredTargets.push("slack");
        } catch (err) {
          failedTargets.push("slack");
          const detail = err instanceof Error ? err.message : String(err);
          options.onError?.(
            redactSecrets(
              `[slack-lark-law-bot] Slack Legal Watch delivery failed for ${verification.deliveryId}: ${detail}`,
              secrets
            )
          );
        }
      }

      if (options.larkSender && !sentTargets.has("lark")) {
        try {
          await options.larkSender.sendCardAlert(larkCard);
          sentTargets.add("lark");
          deliveredTargets.push("lark");
        } catch (err) {
          failedTargets.push("lark");
          const detail = err instanceof Error ? err.message : String(err);
          options.onError?.(
            redactSecrets(
              `[slack-lark-law-bot] Lark Legal Watch delivery failed for ${verification.deliveryId}: ${detail}`,
              secrets
            )
          );
        }
      }

      if (failedTargets.length > 0) {
        sendJson(res, 500, {
          ok: false,
          error: "alert_forwarding_failed",
          delivery_id: verification.deliveryId,
          failed_targets: failedTargets,
        });
        return;
      }

      if (options.onEvent) {
        await options.onEvent(parsed, verification.deliveryId);
      }

      recordBoundedSeen(seen, deliveryKey, maxSeenEntries);
      deliveredTargetsByDeliveryId.delete(deliveryKey);

      sendJson(res, 200, {
        ok: true,
        status: "processed",
        delivery_id: verification.deliveryId,
        event_type: parsed.event_type,
        forwarded_to: deliveredTargets,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      options.onError?.(
        redactSecrets(
          `[slack-lark-law-bot] Legal Watch delivery ${verification.deliveryId} failed: ${detail}`,
          secrets
        )
      );
      sendJson(res, 500, { ok: false, error: "processing_failed" });
    } finally {
      inFlight.delete(deliveryKey);
    }
  };
}
