export const WEBHOOK_HEADERS = {
  timestamp: "x-dos-legal-timestamp",
  deliveryId: "x-dos-legal-delivery-id",
  signature: "x-dos-legal-signature",
} as const;

export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024; // 1 MiB
export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300; // ±5 minutes
export const DEFAULT_REPLAY_TTL_SECONDS = 600; // 10 minutes
export const DEFAULT_MAX_REPLAY_ENTRIES = 10_000;
export const MIN_WEBHOOK_SECRET_LENGTH = 16;

const SIGNATURE_PREFIX = "v1=";
const HEX_64_PATTERN = /^[0-9a-f]{64}$/;
const INTEGER_PATTERN = /^[0-9]+$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder("utf-8", { fatal: false });

export class PayloadTooLargeError extends Error {
  readonly maxBytes: number;

  constructor(maxBytes: number = MAX_WEBHOOK_BODY_BYTES) {
    super(`Request body exceeds the ${maxBytes}-byte maximum size.`);
    this.name = "PayloadTooLargeError";
    this.maxBytes = maxBytes;
  }
}

/**
 * KV-compatible replay deduplication store interface.
 * Directly compatible with Cloudflare Workers `KVNamespace` (`get`, `put`, `delete`).
 */
export interface ReplayStore {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number }
  ): Promise<void>;
  /**
   * Optional atomic claim operation for stores that support compare-and-set
   * (e.g. `InMemoryReplayStore` or a Durable Object). Returns `true` if the
   * key was newly claimed, or `false` if it already existed.
   * Note: Cloudflare KV is eventually consistent across edge isolates and does
   * not provide cross-isolate atomic locks; downstream `onEvent` handlers must
   * remain idempotent on `deliveryId`.
   */
  putIfAbsent?(
    key: string,
    value: string,
    options?: { expirationTtl?: number }
  ): Promise<boolean>;
  delete(key: string): Promise<void>;
}

/**
 * Bounded in-memory TTL fallback replay store for single-isolate local development
 * and unit tests. For multi-isolate production Workers, bind a Cloudflare KV
 * namespace (`LEGAL_WATCH_REPLAY_KV`) that implements `ReplayStore`.
 */
export class InMemoryReplayStore implements ReplayStore {
  private readonly entries = new Map<string, number>();
  private readonly defaultTtlSeconds: number;
  private readonly maxEntries: number;
  private readonly nowSeconds: () => number;

  constructor(options?: {
    defaultTtlSeconds?: number;
    maxEntries?: number;
    nowSeconds?: () => number;
  }) {
    this.defaultTtlSeconds =
      options?.defaultTtlSeconds ?? DEFAULT_REPLAY_TTL_SECONDS;
    this.maxEntries = options?.maxEntries ?? DEFAULT_MAX_REPLAY_ENTRIES;
    this.nowSeconds =
      options?.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  }

  get size(): number {
    return this.entries.size;
  }

  private pruneExpired(nowSec: number): void {
    for (const [key, expiresAt] of this.entries) {
      if (expiresAt <= nowSec) {
        this.entries.delete(key);
      } else {
        break;
      }
    }
  }

  async get(key: string): Promise<string | null> {
    const nowSec = this.nowSeconds();
    const expiresAt = this.entries.get(key);
    if (expiresAt === undefined) {
      return null;
    }
    if (expiresAt <= nowSec) {
      this.entries.delete(key);
      return null;
    }
    return "1";
  }

  async put(
    key: string,
    _value: string,
    options?: { expirationTtl?: number }
  ): Promise<void> {
    const nowSec = this.nowSeconds();
    this.pruneExpired(nowSec);
    this.entries.delete(key);
    if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    const ttl = Math.max(60, Math.floor(options?.expirationTtl ?? this.defaultTtlSeconds));
    this.entries.set(key, nowSec + ttl);
  }

  async putIfAbsent(
    key: string,
    _value: string,
    options?: { expirationTtl?: number }
  ): Promise<boolean> {
    const nowSec = this.nowSeconds();
    const existingExpiry = this.entries.get(key);
    if (existingExpiry !== undefined && existingExpiry > nowSec) {
      return false;
    }
    this.pruneExpired(nowSec);
    this.entries.delete(key);
    if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    const ttl = Math.max(60, Math.floor(options?.expirationTtl ?? this.defaultTtlSeconds));
    this.entries.set(key, nowSec + ttl);
    return true;
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }
}

export type WebhookErrorCode =
  | "WEBHOOK_REPLAY_EXPIRED"
  | "WEBHOOK_SIGNATURE_INVALID";

export interface WebhookVerificationResult {
  valid: boolean;
  deliveryId?: string;
  timestamp?: number;
  code?: WebhookErrorCode;
  reason?: string;
}

export interface VerifyWebhookSignatureOptions {
  secret: string;
  rawBody: Uint8Array | string;
  headers: Headers;
  toleranceSeconds?: number;
  nowSeconds?: number;
}

export interface SignWebhookPayloadOptions {
  secret: string;
  rawBody: Uint8Array | string;
  timestampSec?: number;
  deliveryId?: string;
}

export interface SignedWebhookPayload {
  timestampSec: number;
  deliveryId: string;
  signature: string;
  headers: {
    "X-DOS-Legal-Timestamp": string;
    "X-DOS-Legal-Delivery-Id": string;
    "X-DOS-Legal-Signature": string;
  };
}

export interface LegalWatchWebhookMetadata {
  deliveryId: string;
  timestamp: number;
  requestId: string;
}

export interface LegalWatchWebhookOptions {
  webhookSecret?: string;
  replayStore: ReplayStore;
  replayTtlSeconds?: number;
  toleranceSeconds?: number;
  nowSeconds?: () => number;
  maxBodyBytes?: number;
  requestId?: string;
  redactError?: (message: string) => string;
  onEvent?: (
    event: Record<string, unknown>,
    meta: LegalWatchWebhookMetadata
  ) => void | Promise<void>;
}

/**
 * Streaming bounded body reader for Web Standard `Request`.
 * Inspects `Content-Length` first and streams chunks via `request.body.getReader()`,
 * cancelling the stream and throwing `PayloadTooLargeError` immediately if total bytes
 * exceed `maxBytes` (default 1 MiB) BEFORE buffering unbounded data.
 */
export async function readBoundedRequestBody(
  request: Request,
  maxBytes: number = MAX_WEBHOOK_BODY_BYTES
): Promise<Uint8Array> {
  const contentLength = request.headers.get("content-length")?.trim();
  if (contentLength && /^\d+$/.test(contentLength)) {
    if (Number(contentLength) > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
  }

  if (!request.body) {
    return new Uint8Array(0);
  }

  const reader = request.body.getReader();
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
          throw new PayloadTooLargeError(maxBytes);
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

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!HEX_64_PATTERN.test(hex)) {
    return null;
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Constant-time XOR byte comparison. Never short-circuits on byte mismatches
 * and never uses `===` on secret or signature strings.
 */
export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    const byteA = i < a.length ? a[i]! : 0;
    const byteB = i < b.length ? b[i]! : 0;
    diff |= byteA ^ byteB;
  }
  return diff === 0;
}

async function computeHmacSha256Bytes(
  secret: string,
  timestamp: number | string,
  rawBody: Uint8Array
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    TEXT_ENCODER.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const prefix = TEXT_ENCODER.encode(`${timestamp}.`);
  const payload = new Uint8Array(prefix.byteLength + rawBody.byteLength);
  payload.set(prefix, 0);
  payload.set(rawBody, prefix.byteLength);
  const digest = await crypto.subtle.sign("HMAC", key, payload);
  return new Uint8Array(digest);
}

/**
 * Signs a Legal Watch webhook payload using pure Web Crypto HMAC-SHA256
 * and `crypto.randomUUID()` for delivery IDs.
 */
export async function signWebhookPayload(
  options: SignWebhookPayloadOptions
): Promise<SignedWebhookPayload> {
  if (!options.secret || options.secret.length < MIN_WEBHOOK_SECRET_LENGTH) {
    throw new Error(
      `Webhook signing secret must be at least ${MIN_WEBHOOK_SECRET_LENGTH} characters.`
    );
  }
  const timestampSec =
    options.timestampSec !== undefined
      ? Math.trunc(options.timestampSec)
      : Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(timestampSec) || timestampSec <= 0) {
    throw new Error("Invalid webhook timestamp.");
  }
  const deliveryId = options.deliveryId ?? crypto.randomUUID();
  if (!UUID_PATTERN.test(deliveryId)) {
    throw new Error("Webhook deliveryId must be a valid UUID.");
  }
  const rawBytes =
    typeof options.rawBody === "string"
      ? TEXT_ENCODER.encode(options.rawBody)
      : options.rawBody;
  const digestBytes = await computeHmacSha256Bytes(
    options.secret,
    timestampSec,
    rawBytes
  );
  const signature = `${SIGNATURE_PREFIX}${bytesToHex(digestBytes)}`;
  return {
    timestampSec,
    deliveryId,
    signature,
    headers: {
      "X-DOS-Legal-Timestamp": String(timestampSec),
      "X-DOS-Legal-Delivery-Id": deliveryId,
      "X-DOS-Legal-Signature": signature,
    },
  };
}

function getSingleHeader(
  headers: Headers,
  name: string
): { ok: true; value: string | undefined } | { ok: false; reason: string } {
  const value = headers.get(name);
  if (value === null) {
    return { ok: true, value: undefined };
  }
  if (value.includes(",")) {
    return { ok: false, reason: `duplicate_${name.toLowerCase()}_header` };
  }
  return { ok: true, value };
}

/**
 * Verifies a DOS Legal Watch webhook signature using pure Web Crypto (`crypto.subtle`)
 * with timestamp skew validation and constant-time XOR byte comparison.
 */
export async function verifyWebhookSignature(
  options: VerifyWebhookSignatureOptions
): Promise<WebhookVerificationResult> {
  const {
    secret,
    rawBody,
    headers,
    toleranceSeconds = DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
    nowSeconds = Math.floor(Date.now() / 1000),
  } = options;

  if (!secret || secret.length < MIN_WEBHOOK_SECRET_LENGTH) {
    return {
      valid: false,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: "invalid_or_missing_secret",
    };
  }

  const tsLookup = getSingleHeader(headers, WEBHOOK_HEADERS.timestamp);
  if (!tsLookup.ok) {
    return {
      valid: false,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: tsLookup.reason,
    };
  }
  const deliveryLookup = getSingleHeader(headers, WEBHOOK_HEADERS.deliveryId);
  if (!deliveryLookup.ok) {
    return {
      valid: false,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: deliveryLookup.reason,
    };
  }
  const sigLookup = getSingleHeader(headers, WEBHOOK_HEADERS.signature);
  if (!sigLookup.ok) {
    return {
      valid: false,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: sigLookup.reason,
    };
  }

  const rawTimestamp = tsLookup.value?.trim();
  const deliveryId = deliveryLookup.value?.trim();
  const signature = sigLookup.value?.trim();

  if (!rawTimestamp) {
    return {
      valid: false,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: "missing_timestamp_header",
    };
  }
  if (!deliveryId) {
    return {
      valid: false,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: "missing_delivery_id_header",
    };
  }
  if (!UUID_PATTERN.test(deliveryId)) {
    return {
      valid: false,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: "invalid_delivery_id_uuid",
    };
  }
  if (!signature) {
    return {
      valid: false,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: "missing_signature_header",
    };
  }
  if (!INTEGER_PATTERN.test(rawTimestamp)) {
    return {
      valid: false,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: "invalid_timestamp_format",
    };
  }

  const timestamp = Number.parseInt(rawTimestamp, 10);
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    return {
      valid: false,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: "invalid_timestamp_value",
    };
  }

  if (
    !Number.isFinite(nowSeconds) ||
    !Number.isFinite(toleranceSeconds) ||
    toleranceSeconds < 0
  ) {
    return {
      valid: false,
      deliveryId,
      timestamp,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: "invalid_tolerance_parameters",
    };
  }

  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    return {
      valid: false,
      deliveryId,
      timestamp,
      code: "WEBHOOK_REPLAY_EXPIRED",
      reason: "timestamp_outside_tolerance",
    };
  }

  if (!signature.startsWith(SIGNATURE_PREFIX)) {
    return {
      valid: false,
      deliveryId,
      timestamp,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: "invalid_signature_version",
    };
  }

  const providedBytes = hexToBytes(signature.slice(SIGNATURE_PREFIX.length));
  if (!providedBytes) {
    return {
      valid: false,
      deliveryId,
      timestamp,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: "invalid_signature_format",
    };
  }

  const rawBytes =
    typeof rawBody === "string" ? TEXT_ENCODER.encode(rawBody) : rawBody;
  const expectedBytes = await computeHmacSha256Bytes(
    secret,
    timestamp,
    rawBytes
  );

  if (!constantTimeEqualBytes(expectedBytes, providedBytes)) {
    return {
      valid: false,
      deliveryId,
      timestamp,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: "signature_mismatch",
    };
  }

  return { valid: true, deliveryId, timestamp };
}

function webhookJsonResponse(
  status: number,
  payload: Record<string, unknown>,
  requestId: string
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
      "referrer-policy": "no-referrer",
      "x-request-id": requestId,
    },
  });
}

/**
 * Handles `POST /api/law/webhooks/legal-watch` using pure Web Crypto HMAC-SHA256,
 * bounded streaming 1 MiB body reading (`413`), and KV-compatible replay deduplication
 * with rollback on downstream handler failure.
 */
export async function handleLegalWatchWebhook(
  request: Request,
  options: LegalWatchWebhookOptions
): Promise<Response> {
  const requestId = options.requestId ?? crypto.randomUUID();

  if (request.method.toUpperCase() !== "POST") {
    return webhookJsonResponse(
      405,
      {
        ok: false,
        error: {
          code: "METHOD_NOT_ALLOWED",
          message: "Use POST for Legal Watch webhook deliveries.",
        },
      },
      requestId
    );
  }

  const secret = options.webhookSecret?.trim() ?? "";
  if (secret.length < MIN_WEBHOOK_SECRET_LENGTH) {
    return webhookJsonResponse(
      503,
      {
        ok: false,
        error: {
          code: "WEBHOOK_NOT_CONFIGURED",
          message:
            "DOS_LAW_WEBHOOK_SECRET is not configured with at least 16 characters.",
        },
      },
      requestId
    );
  }

  const maxBodyBytes = options.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  let rawBytes: Uint8Array;
  try {
    rawBytes = await readBoundedRequestBody(request, maxBodyBytes);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return webhookJsonResponse(
        413,
        {
          ok: false,
          error: {
            code: "PAYLOAD_TOO_LARGE",
            message: "Webhook body exceeds the 1 MiB maximum size.",
          },
        },
        requestId
      );
    }
    return webhookJsonResponse(
      400,
      {
        ok: false,
        error: {
          code: "BODY_READ_FAILED",
          message: "Failed to read webhook request body.",
        },
      },
      requestId
    );
  }

  const nowSec = options.nowSeconds
    ? options.nowSeconds()
    : Math.floor(Date.now() / 1000);

  const verification = await verifyWebhookSignature({
    secret,
    rawBody: rawBytes,
    headers: request.headers,
    toleranceSeconds: options.toleranceSeconds,
    nowSeconds: nowSec,
  });

  if (
    !verification.valid ||
    !verification.deliveryId ||
    verification.timestamp === undefined
  ) {
    return webhookJsonResponse(
      401,
      {
        ok: false,
        error: {
          code: verification.code ?? "WEBHOOK_SIGNATURE_INVALID",
          reason: verification.reason ?? "invalid_signature",
          message: "Webhook signature verification failed.",
        },
      },
      requestId
    );
  }

  const replayKey = `legal-watch:delivery:${verification.deliveryId}`;
  const effectiveTolerance =
    options.toleranceSeconds ?? DEFAULT_WEBHOOK_TOLERANCE_SECONDS;
  const ttlSeconds = Math.max(
    60,
    Math.ceil(effectiveTolerance * 2),
    Math.floor(options.replayTtlSeconds ?? DEFAULT_REPLAY_TTL_SECONDS)
  );

  let parsedEvent: unknown;
  try {
    parsedEvent = JSON.parse(TEXT_DECODER.decode(rawBytes));
  } catch {
    return webhookJsonResponse(
      400,
      {
        ok: false,
        error: {
          code: "INVALID_JSON",
          message: "Webhook payload must be valid JSON.",
        },
      },
      requestId
    );
  }

  if (
    parsedEvent === null ||
    typeof parsedEvent !== "object" ||
    Array.isArray(parsedEvent)
  ) {
    return webhookJsonResponse(
      400,
      {
        ok: false,
        error: {
          code: "INVALID_PAYLOAD",
          message: "Webhook payload must be a JSON object.",
        },
      },
      requestId
    );
  }

  const eventRecord = parsedEvent as Record<string, unknown>;

  if (typeof options.replayStore.putIfAbsent === "function") {
    const claimed = await options.replayStore.putIfAbsent(replayKey, "1", {
      expirationTtl: ttlSeconds,
    });
    if (!claimed) {
      return webhookJsonResponse(
        200,
        {
          ok: true,
          duplicate: true,
          processed: false,
          delivery_id: verification.deliveryId,
        },
        requestId
      );
    }
  } else {
    const existing = await options.replayStore.get(replayKey);
    if (existing !== null) {
      return webhookJsonResponse(
        200,
        {
          ok: true,
          duplicate: true,
          processed: false,
          delivery_id: verification.deliveryId,
        },
        requestId
      );
    }
    await options.replayStore.put(replayKey, "1", {
      expirationTtl: ttlSeconds,
    });
  }

  if (options.onEvent) {
    try {
      await options.onEvent(eventRecord, {
        deliveryId: verification.deliveryId,
        timestamp: verification.timestamp,
        requestId,
      });
    } catch (err) {
      await options.replayStore.delete(replayKey);
      const rawMessage =
        err instanceof Error ? err.message : "Webhook event handler failed.";
      const safeMessage = options.redactError
        ? options.redactError(rawMessage)
        : rawMessage.split(secret).join("[REDACTED]");
      return webhookJsonResponse(
        500,
        {
          ok: false,
          error: {
            code: "HANDLER_ERROR",
            message: safeMessage,
          },
        },
        requestId
      );
    }
  }

  return webhookJsonResponse(
    200,
    {
      ok: true,
      duplicate: false,
      processed: true,
      delivery_id: verification.deliveryId,
      event_type:
        typeof eventRecord["event_type"] === "string"
          ? eventRecord["event_type"]
          : "unknown",
    },
    requestId
  );
}
