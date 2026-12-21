import type { WebhookEvent } from "@dos.ai/law";
import {
  loadDosLawSdk,
  MAX_WEBHOOK_BODY_BYTES,
  redactSecrets,
} from "./sdk.ts";

export const DEFAULT_REPLAY_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const DEFAULT_REPLAY_MAX_ENTRIES = 10_000;

export class PayloadTooLargeError extends Error {
  readonly maxBytes: number;

  constructor(maxBytes: number) {
    super(`Request payload exceeds ${maxBytes} byte limit.`);
    this.name = "PayloadTooLargeError";
    this.maxBytes = maxBytes;
  }
}

/**
 * Bounded TTL replay cache for verified webhook `X-DOS-Legal-Delivery-Id` values.
 * Evicts expired entries first and falls back to FIFO eviction at capacity.
 */
export class WebhookReplayCache {
  private readonly entries = new Map<string, number>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(options?: { ttlMs?: number; maxEntries?: number }) {
    this.ttlMs = options?.ttlMs ?? DEFAULT_REPLAY_TTL_MS;
    this.maxEntries = options?.maxEntries ?? DEFAULT_REPLAY_MAX_ENTRIES;
  }

  private pruneExpired(nowMs: number): void {
    for (const [key, expiresAt] of this.entries) {
      if (expiresAt <= nowMs) {
        this.entries.delete(key);
      } else {
        // Map preserves insertion order; since ttlMs is constant, remaining entries are newer.
        break;
      }
    }
  }

  has(deliveryId: string, nowMs: number = Date.now()): boolean {
    this.pruneExpired(nowMs);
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
    if (this.entries.has(deliveryId)) {
      this.entries.delete(deliveryId);
    } else if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) {
        this.entries.delete(oldest);
      }
    }
    this.entries.set(deliveryId, nowMs + this.ttlMs);
  }

  delete(deliveryId: string): void {
    this.entries.delete(deliveryId);
  }

  get size(): number {
    return this.entries.size;
  }
}

/**
 * Reads a Web-Standard `Request` body as raw bytes while strictly enforcing `maxBytes`.
 */
export async function readBoundedRawBody(
  req: Request,
  maxBytes: number = MAX_WEBHOOK_BODY_BYTES
): Promise<Uint8Array> {
  const rawLength = req.headers.get("content-length")?.trim();
  if (rawLength && /^\d+$/.test(rawLength)) {
    if (Number(rawLength) > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
  }

  if (!req.body) {
    const buf = new Uint8Array(await req.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
    return buf;
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const result = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

export interface LegalWatchWebhookMeta {
  deliveryId: string;
  timestamp: number;
}

export interface LegalWatchWebhookOptions {
  webhookSecret?: string;
  replayCache?: WebhookReplayCache;
  toleranceSeconds?: number;
  maxBodyBytes?: number;
  nowSeconds?: () => number;
  onEvent?: (
    event: WebhookEvent,
    meta: LegalWatchWebhookMeta
  ) => void | Promise<void>;
}

const defaultReplayCache = new WebhookReplayCache();

function webhookJsonResponse(
  status: number,
  body: Record<string, unknown>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}

/**
 * Verifies and processes an incoming DOS Legal Watch webhook (`POST /api/law/webhooks/legal-watch`).
 * Preserves raw bytes for HMAC-SHA256 verification, enforces a 1 MiB body limit,
 * rejects invalid or stale signatures with HTTP 401, and handles replayed delivery IDs idempotently.
 */
export async function handleLegalWatchWebhook(
  req: Request,
  options: LegalWatchWebhookOptions
): Promise<Response> {
  if (req.method !== "POST") {
    return webhookJsonResponse(405, {
      error: {
        code: "METHOD_NOT_ALLOWED",
        message: "Webhook endpoint accepts POST requests only.",
      },
    });
  }

  const secret = options.webhookSecret?.trim();
  const sdk = await loadDosLawSdk();
  if (!secret || secret.length < sdk.MIN_WEBHOOK_SECRET_LENGTH) {
    return webhookJsonResponse(503, {
      error: {
        code: "WEBHOOK_SECRET_NOT_CONFIGURED",
        message:
          "Server-side DOS_LAW_WEBHOOK_SECRET is missing or shorter than 16 characters.",
      },
    });
  }

  const maxBodyBytes = options.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  let rawBody: Uint8Array;
  try {
    rawBody = await readBoundedRawBody(req, maxBodyBytes);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return webhookJsonResponse(413, {
        error: {
          code: "PAYLOAD_TOO_LARGE",
          message: `Webhook body exceeds the ${maxBodyBytes} byte limit.`,
        },
      });
    }
    return webhookJsonResponse(400, {
      error: {
        code: "INVALID_REQUEST_BODY",
        message: "Failed to read webhook request body.",
      },
    });
  }

  const nowSec = options.nowSeconds
    ? options.nowSeconds()
    : Math.floor(Date.now() / 1000);
  const verification = sdk.verifyWebhookSignature({
    secret,
    rawBody,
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
      error: {
        code: verification.code ?? "WEBHOOK_SIGNATURE_INVALID",
        message: "Webhook signature verification failed.",
        reason: verification.reason ?? "invalid_signature",
      },
    });
  }

  const replayCache = options.replayCache ?? defaultReplayCache;
  const nowMs = nowSec * 1000;
  if (replayCache.has(verification.deliveryId, nowMs)) {
    return webhookJsonResponse(200, {
      ok: true,
      duplicate: true,
      processed: false,
      delivery_id: verification.deliveryId,
    });
  }

  let parsed: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(rawBody);
    parsed = JSON.parse(text);
  } catch {
    return webhookJsonResponse(400, {
      error: {
        code: "INVALID_JSON",
        message: "Webhook payload must be valid UTF-8 JSON.",
      },
    });
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return webhookJsonResponse(400, {
      error: {
        code: "INVALID_WEBHOOK_PAYLOAD",
        message: "Webhook payload must be a JSON object.",
      },
    });
  }

  const event = parsed as WebhookEvent;
  replayCache.record(verification.deliveryId, nowMs);

  if (options.onEvent) {
    try {
      await options.onEvent(event, {
        deliveryId: verification.deliveryId,
        timestamp: verification.timestamp,
      });
    } catch (err) {
      replayCache.delete(verification.deliveryId);
      const msg =
        err instanceof Error
          ? redactSecrets(err.message)
          : "Webhook event handler failed.";
      return webhookJsonResponse(500, {
        error: {
          code: "WEBHOOK_HANDLER_ERROR",
          message: msg,
        },
      });
    }
  }

  const eventType =
    typeof (event as { event_type?: unknown }).event_type === "string"
      ? (event as { event_type: string }).event_type
      : null;

  return webhookJsonResponse(200, {
    ok: true,
    duplicate: false,
    processed: true,
    delivery_id: verification.deliveryId,
    event_type: eventType,
  });
}
