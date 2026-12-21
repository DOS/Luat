import type { WebhookEvent } from "@dos.ai/law";
import {
  loadDosLawSdk,
  MAX_WEBHOOK_BODY_BYTES,
  redactSecrets,
} from "./sdk.ts";

export class PayloadTooLargeError extends Error {
  readonly maxBytes: number;

  constructor(maxBytes: number = MAX_WEBHOOK_BODY_BYTES) {
    super(`Request payload exceeds ${maxBytes} byte limit.`);
    this.name = "PayloadTooLargeError";
    this.maxBytes = maxBytes;
  }
}

export interface WebhookReplayCacheOptions {
  maxEntries?: number;
  ttlMs?: number;
}

/**
 * Bounded, TTL-evicting replay cache keyed by `X-DOS-Legal-Delivery-Id`.
 */
export class WebhookReplayCache {
  private readonly entries = new Map<string, number>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(options?: WebhookReplayCacheOptions) {
    const maxEntries = options?.maxEntries ?? 10_000;
    const ttlMs = options?.ttlMs ?? 10 * 60 * 1000; // 10 minutes (>= 2x default 5m tolerance)
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError("maxEntries must be a positive integer.");
    }
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 1_000) {
      throw new RangeError("ttlMs must be at least 1000 ms.");
    }
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  private pruneExpired(nowMs: number): void {
    for (const [key, expiresAt] of this.entries) {
      if (expiresAt <= nowMs) {
        this.entries.delete(key);
      } else {
        // Insertion order is monotonic in expiresAt for fixed ttlMs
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

  get size(): number {
    return this.entries.size;
  }
}

/**
 * Reads a Web-Standard `Request` body into a `Uint8Array` strictly capped at `maxBytes`.
 */
export async function readBoundedRawBody(
  req: Request,
  maxBytes: number = MAX_WEBHOOK_BODY_BYTES
): Promise<Uint8Array> {
  const rawContentLength = req.headers.get("content-length")?.trim();
  if (rawContentLength && /^\d+$/.test(rawContentLength)) {
    if (Number(rawContentLength) > maxBytes) {
      await req.body?.cancel().catch(() => undefined);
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
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new PayloadTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export interface LegalWatchWebhookOptions {
  webhookSecret?: string;
  replayCache?: WebhookReplayCache;
  maxBodyBytes?: number;
  toleranceSeconds?: number;
  nowSeconds?: number;
  onEvent?: (
    event: WebhookEvent,
    meta: { deliveryId: string; timestamp: number }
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
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

/**
 * Handles `POST /api/law/webhooks/legal-watch` with raw-body HMAC-SHA256 verification,
 * 1 MiB body limit (`413`), invalid/stale signature rejection (`401`), and idempotent
 * bounded-TTL replay protection (`200 { ok: true, duplicate: true, processed: false }`).
 */
export async function handleLegalWatchWebhook(
  req: Request,
  options: LegalWatchWebhookOptions
): Promise<Response> {
  if (req.method !== "POST") {
    return webhookJsonResponse(405, {
      error: {
        code: "METHOD_NOT_ALLOWED",
        message: "Webhook endpoint only accepts POST requests.",
      },
    });
  }

  const secret = options.webhookSecret?.trim();
  if (!secret) {
    return webhookJsonResponse(503, {
      error: {
        code: "WEBHOOK_NOT_CONFIGURED",
        message: "DOS_LAW_WEBHOOK_SECRET is not configured on the server.",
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
          message: "Webhook payload exceeds 1 MiB limit.",
        },
      });
    }
    return webhookJsonResponse(400, {
      error: {
        code: "BODY_READ_ERROR",
        message: "Failed to read webhook request body.",
      },
    });
  }

  const sdk = await loadDosLawSdk();
  const verification = sdk.verifyWebhookSignature({
    secret,
    rawBody,
    headers: req.headers,
    toleranceSeconds: options.toleranceSeconds,
    nowSeconds: options.nowSeconds,
  });

  if (!verification.valid || !verification.deliveryId) {
    return webhookJsonResponse(401, {
      error: {
        code: verification.code ?? "WEBHOOK_SIGNATURE_INVALID",
        message: "Invalid or expired webhook signature.",
      },
    });
  }

  const deliveryId = verification.deliveryId;
  const nowMs =
    options.nowSeconds !== undefined ? options.nowSeconds * 1000 : Date.now();
  const cache = options.replayCache ?? defaultReplayCache;

  if (cache.has(deliveryId, nowMs)) {
    return webhookJsonResponse(200, {
      ok: true,
      duplicate: true,
      processed: false,
      delivery_id: deliveryId,
    });
  }

  let parsed: unknown;
  try {
    const rawText = new TextDecoder("utf-8", { fatal: true }).decode(rawBody);
    parsed = JSON.parse(rawText);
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
        code: "INVALID_PAYLOAD",
        message: "Webhook payload must be a JSON object.",
      },
    });
  }

  const event = parsed as WebhookEvent;
  cache.record(deliveryId, nowMs);

  if (options.onEvent) {
    try {
      await options.onEvent(event, {
        deliveryId,
        timestamp: verification.timestamp ?? Math.floor(nowMs / 1000),
      });
    } catch (err) {
      cache.delete(deliveryId);
      const safeMsg = redactSecrets(
        err instanceof Error ? err.message : "Webhook event handler failed."
      );
      return webhookJsonResponse(500, {
        error: {
          code: "WEBHOOK_HANDLER_ERROR",
          message: safeMsg,
        },
      });
    }
  }

  return webhookJsonResponse(200, {
    ok: true,
    duplicate: false,
    processed: true,
    delivery_id: deliveryId,
    event_type:
      typeof (event as { event_type?: unknown }).event_type === "string"
        ? (event as { event_type: string }).event_type
        : null,
  });
}
