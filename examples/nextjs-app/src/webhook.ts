import type { WebhookEvent } from "@dos.ai/law";
import { loadDosLawSdk, redactSecrets } from "./sdk.ts";

export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024; // 1 MiB
export const DEFAULT_REPLAY_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const DEFAULT_MAX_REPLAY_ENTRIES = 10_000;

export class WebhookPayloadTooLargeError extends Error {
  constructor() {
    super("Webhook payload exceeds 1 MiB limit.");
    this.name = "WebhookPayloadTooLargeError";
  }
}

/**
 * Bounded TTL replay cache keyed by `X-DOS-Legal-Delivery-Id`.
 * Prunes expired entries and evicts the oldest entry when at capacity.
 */
export class WebhookReplayCache {
  private readonly entries = new Map<string, number>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(options?: { ttlMs?: number; maxEntries?: number }) {
    this.ttlMs = options?.ttlMs ?? DEFAULT_REPLAY_TTL_MS;
    this.maxEntries = options?.maxEntries ?? DEFAULT_MAX_REPLAY_ENTRIES;
  }

  get size(): number {
    return this.entries.size;
  }

  private pruneExpired(nowMs: number): void {
    for (const [key, expiresAt] of this.entries) {
      if (expiresAt <= nowMs) {
        this.entries.delete(key);
      } else {
        // Insertion order roughly tracks expiration when TTL is fixed
        break;
      }
    }
  }

  has(deliveryId: string, nowMs: number = Date.now()): boolean {
    const expiresAt = this.entries.get(deliveryId);
    if (expiresAt === undefined) {
      return false;
    }
    if (expiresAt <= nowMs) {
      this.entries.delete(deliveryId);
      return false;
    }
    return true;
  }

  record(deliveryId: string, nowMs: number = Date.now()): void {
    this.pruneExpired(nowMs);
    this.entries.delete(deliveryId);
    if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(deliveryId, nowMs + this.ttlMs);
  }

  delete(deliveryId: string): void {
    this.entries.delete(deliveryId);
  }
}

export interface LegalWatchWebhookMetadata {
  deliveryId: string;
  timestamp: number;
}

export interface LegalWatchWebhookOptions {
  webhookSecret?: string;
  replayCache?: WebhookReplayCache;
  toleranceSeconds?: number;
  nowSeconds?: () => number;
  maxBodyBytes?: number;
  onEvent?: (
    event: WebhookEvent | Record<string, unknown>,
    meta: LegalWatchWebhookMetadata
  ) => void | Promise<void>;
}

const defaultReplayCache = new WebhookReplayCache();

function webhookJsonResponse(
  status: number,
  payload: Record<string, unknown>
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

/**
 * Reads a Web Standard `Request` body strictly capped at `maxBytes` (default 1 MiB)
 * while preserving exact raw bytes for HMAC-SHA256 verification.
 */
export async function readRawBodyBytes(
  req: Request,
  maxBytes: number = MAX_WEBHOOK_BODY_BYTES
): Promise<Uint8Array> {
  const contentLength = req.headers.get("content-length")?.trim();
  if (contentLength && /^\d+$/.test(contentLength)) {
    if (Number(contentLength) > maxBytes) {
      throw new WebhookPayloadTooLargeError();
    }
  }

  if (!req.body) {
    return new Uint8Array(0);
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new WebhookPayloadTooLargeError();
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

/**
 * Handles `POST /api/law/webhooks/legal-watch` with raw-body HMAC-SHA256 verification
 * via `@dos.ai/law`'s `verifyWebhookSignature` and bounded TTL replay protection.
 */
export async function handleLegalWatchWebhook(
  req: Request,
  options: LegalWatchWebhookOptions
): Promise<Response> {
  if (req.method.toUpperCase() !== "POST") {
    return webhookJsonResponse(405, {
      ok: false,
      error: {
        code: "METHOD_NOT_ALLOWED",
        message: "Use POST for Legal Watch webhook deliveries.",
      },
    });
  }

  const secret = options.webhookSecret?.trim() ?? "";
  if (secret.length < 16) {
    return webhookJsonResponse(503, {
      ok: false,
      error: {
        code: "WEBHOOK_NOT_CONFIGURED",
        message:
          "DOS_LAW_WEBHOOK_SECRET is not configured with at least 16 characters.",
      },
    });
  }

  const maxBodyBytes = options.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  let rawBytes: Uint8Array;
  try {
    rawBytes = await readRawBodyBytes(req, maxBodyBytes);
  } catch (err) {
    if (err instanceof WebhookPayloadTooLargeError) {
      return webhookJsonResponse(413, {
        ok: false,
        error: {
          code: "PAYLOAD_TOO_LARGE",
          message: "Webhook body exceeds the 1 MiB maximum size.",
        },
      });
    }
    return webhookJsonResponse(400, {
      ok: false,
      error: {
        code: "BODY_READ_FAILED",
        message: "Failed to read webhook request body.",
      },
    });
  }

  const nowSec = options.nowSeconds
    ? options.nowSeconds()
    : Math.floor(Date.now() / 1000);
  const nowMs = nowSec * 1000;

  const sdk = await loadDosLawSdk();
  const verification = sdk.verifyWebhookSignature({
    secret,
    rawBody: rawBytes,
    headers: req.headers,
    toleranceSeconds: options.toleranceSeconds,
    nowSeconds: nowSec,
  });

  if (
    !verification.valid ||
    !verification.deliveryId ||
    verification.timestamp === undefined
  ) {
    return webhookJsonResponse(401, {
      ok: false,
      error: {
        code: verification.code ?? "WEBHOOK_SIGNATURE_INVALID",
        reason: verification.reason ?? "invalid_signature",
        message: "Webhook signature verification failed.",
      },
    });
  }

  const replayCache = options.replayCache ?? defaultReplayCache;
  if (replayCache.has(verification.deliveryId, nowMs)) {
    return webhookJsonResponse(200, {
      ok: true,
      duplicate: true,
      processed: false,
      delivery_id: verification.deliveryId,
    });
  }

  const rawText = new TextDecoder("utf-8", { fatal: false }).decode(rawBytes);
  let parsedEvent: unknown;
  try {
    parsedEvent = JSON.parse(rawText);
  } catch {
    return webhookJsonResponse(400, {
      ok: false,
      error: {
        code: "INVALID_JSON",
        message: "Webhook payload must be valid JSON.",
      },
    });
  }

  if (
    parsedEvent === null ||
    typeof parsedEvent !== "object" ||
    Array.isArray(parsedEvent)
  ) {
    return webhookJsonResponse(400, {
      ok: false,
      error: {
        code: "INVALID_PAYLOAD",
        message: "Webhook payload must be a JSON object.",
      },
    });
  }

  const eventRecord = parsedEvent as Record<string, unknown>;
  replayCache.record(verification.deliveryId, nowMs);

  if (options.onEvent) {
    try {
      await options.onEvent(eventRecord, {
        deliveryId: verification.deliveryId,
        timestamp: verification.timestamp,
      });
    } catch (err) {
      replayCache.delete(verification.deliveryId);
      const safeMsg = redactSecrets(
        err instanceof Error ? err.message : "Webhook event handler failed.",
        [secret]
      );
      return webhookJsonResponse(500, {
        ok: false,
        error: {
          code: "HANDLER_ERROR",
          message: safeMsg,
        },
      });
    }
  }

  return webhookJsonResponse(200, {
    ok: true,
    duplicate: false,
    processed: true,
    delivery_id: verification.deliveryId,
    event_type:
      typeof eventRecord["event_type"] === "string"
        ? eventRecord["event_type"]
        : "unknown",
  });
}
