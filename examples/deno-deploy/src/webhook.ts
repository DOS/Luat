/**
 * Pure Web-Standard Legal Watch webhook verification, bounded streaming body
 * reading, and Deno KV-compatible replay protection (ZERO `node:*` imports).
 */

export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024; // 1 MiB
export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300; // ±5 minutes
export const DEFAULT_REPLAY_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const MIN_WEBHOOK_SECRET_LENGTH = 16;

export const WEBHOOK_HEADERS = {
  timestamp: "x-dos-legal-timestamp",
  deliveryId: "x-dos-legal-delivery-id",
  signature: "x-dos-legal-signature",
} as const;

const SIGNATURE_PREFIX = "v1=";
const HEX_64_PATTERN = /^[0-9a-f]{64}$/;
const INTEGER_PATTERN = /^[0-9]+$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const textEncoder = new TextEncoder();

export type WebhookErrorCode =
  | "WEBHOOK_REPLAY_EXPIRED"
  | "WEBHOOK_SIGNATURE_INVALID";

export interface WebhookEvent {
  event_type?: string;
  [key: string]: unknown;
}

export interface WebhookVerificationResult {
  valid: boolean;
  deliveryId?: string;
  timestamp?: number;
  code?: WebhookErrorCode;
  reason?: string;
}

export interface VerifyWebhookSignatureOptions {
  secret: string;
  rawBody: string | Uint8Array;
  headers: Headers;
  toleranceSeconds?: number;
  nowSeconds?: number;
}

export interface SignWebhookPayloadOptions {
  secret: string;
  rawBody: string | Uint8Array;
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

export class PayloadTooLargeError extends Error {
  readonly maxBytes: number;

  constructor(maxBytes: number = MAX_WEBHOOK_BODY_BYTES) {
    super(`Request payload exceeds ${maxBytes} byte limit.`);
    this.name = "PayloadTooLargeError";
    this.maxBytes = maxBytes;
  }
}

/**
 * Deno KV-compatible replay store interface keyed by `X-DOS-Legal-Delivery-Id`.
 *
 * `claim()` must atomically record `deliveryId` for `ttlMs` and return `true`
 * if it was newly claimed, or `false` if it was already seen (duplicate).
 * `release()` rolls back a claimed `deliveryId` when downstream processing fails.
 */
export interface ReplayStore {
  claim(
    deliveryId: string,
    ttlMs: number,
    nowMs?: number
  ): Promise<boolean> | boolean;
  release(deliveryId: string): Promise<void> | void;
}

/**
 * Minimal structural subset of `Deno.Kv` so Deno KV can be plugged in cleanly
 * without requiring `--unstable-kv` at typecheck time.
 */
export interface DenoKvLike {
  atomic(): {
    check(entry: { key: readonly string[]; versionstamp: null }): {
      set(
        key: readonly string[],
        value: unknown,
        options?: { expireIn?: number }
      ): { commit(): Promise<{ ok: boolean }> };
    };
  };
  delete(key: readonly string[]): Promise<void>;
}

/**
 * Adapts a `Deno.Kv` instance to `ReplayStore` using atomic check-and-set with TTL.
 */
export function createDenoKvReplayStore(
  kv: DenoKvLike,
  prefix: readonly string[] = ["dos_legal_watch_replay"]
): ReplayStore {
  return {
    async claim(deliveryId: string, ttlMs: number): Promise<boolean> {
      const key = [...prefix, deliveryId];
      const res = await kv
        .atomic()
        .check({ key, versionstamp: null })
        .set(key, true, { expireIn: ttlMs })
        .commit();
      return res.ok;
    },
    async release(deliveryId: string): Promise<void> {
      await kv.delete([...prefix, deliveryId]);
    },
  };
}

export interface InMemoryReplayStoreOptions {
  maxEntries?: number;
}

/**
 * Bounded, TTL-evicting in-memory `ReplayStore` fallback for local dev or
 * single-isolate deployments without Deno KV.
 */
export class InMemoryReplayStore implements ReplayStore {
  private readonly entries = new Map<string, number>();
  private readonly maxEntries: number;

  constructor(options?: InMemoryReplayStoreOptions) {
    const maxEntries = options?.maxEntries ?? 10_000;
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError("maxEntries must be a positive integer.");
    }
    this.maxEntries = maxEntries;
  }

  private pruneExpired(nowMs: number): void {
    for (const [key, expiresAt] of this.entries) {
      if (expiresAt <= nowMs) {
        this.entries.delete(key);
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

  claim(
    deliveryId: string,
    ttlMs: number = DEFAULT_REPLAY_TTL_MS,
    nowMs: number = Date.now()
  ): boolean {
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 1_000) {
      throw new RangeError("ttlMs must be at least 1000 ms.");
    }
    this.pruneExpired(nowMs);
    const existing = this.entries.get(deliveryId);
    if (existing !== undefined && existing > nowMs) {
      return false;
    }
    if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(deliveryId, nowMs + ttlMs);
    return true;
  }

  release(deliveryId: string): void {
    this.entries.delete(deliveryId);
  }

  get size(): number {
    return this.entries.size;
  }
}

/**
 * Constant-time XOR comparison of two byte arrays.
 */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function computeHmacSha256Bytes(
  secret: string,
  timestamp: number | string,
  rawBody: string | Uint8Array
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const prefixBytes = textEncoder.encode(`${timestamp}.`);
  const bodyBytes =
    typeof rawBody === "string" ? textEncoder.encode(rawBody) : rawBody;
  const payload = new Uint8Array(prefixBytes.byteLength + bodyBytes.byteLength);
  payload.set(prefixBytes, 0);
  payload.set(bodyBytes, prefixBytes.byteLength);

  const sigBuf = await crypto.subtle.sign("HMAC", key, payload);
  return new Uint8Array(sigBuf);
}

/**
 * Computes `v1=<hex>` HMAC-SHA256 signature using pure Web Crypto (`crypto.subtle`).
 */
export async function computeWebhookSignature(
  secret: string,
  timestamp: number | string,
  rawBody: string | Uint8Array
): Promise<string> {
  const digestBytes = await computeHmacSha256Bytes(secret, timestamp, rawBody);
  return `${SIGNATURE_PREFIX}${bytesToHex(digestBytes)}`;
}

/**
 * Signs a Legal Watch webhook payload using pure Web Crypto (`crypto.subtle`).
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
  const signature = await computeWebhookSignature(
    options.secret,
    timestampSec,
    options.rawBody
  );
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
  const lower = name.toLowerCase();
  const value = headers.get(lower);
  if (value === null) {
    return { ok: true, value: undefined };
  }
  if (value.includes(",")) {
    return { ok: false, reason: `duplicate_${lower}_header` };
  }
  return { ok: true, value };
}

/**
 * Verifies a Legal Watch webhook signature using pure Web Crypto HMAC-SHA256
 * with constant-time XOR byte comparison and timestamp skew enforcement.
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

  const providedHex = signature.slice(SIGNATURE_PREFIX.length);
  if (!HEX_64_PATTERN.test(providedHex)) {
    return {
      valid: false,
      deliveryId,
      timestamp,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: "invalid_signature_format",
    };
  }

  const expectedBytes = await computeHmacSha256Bytes(secret, timestamp, rawBody);
  const providedBytes = hexToBytes(providedHex);

  if (!constantTimeEqual(expectedBytes, providedBytes)) {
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

/**
 * Streaming bounded request body reader capping at `maxBytes` BEFORE buffering.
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
  replayStore?: ReplayStore;
  replayTtlMs?: number;
  maxBodyBytes?: number;
  toleranceSeconds?: number;
  nowSeconds?: number;
  requestId?: string;
  redact?: (input: string) => string;
  onEvent?: (
    event: WebhookEvent,
    meta: { deliveryId: string; timestamp: number }
  ) => void | Promise<void>;
}

const defaultReplayStore = new InMemoryReplayStore();

function webhookJsonResponse(
  status: number,
  body: Record<string, unknown>,
  requestId?: string
): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
  if (requestId) {
    headers["X-Request-Id"] = requestId;
  }
  return new Response(JSON.stringify(body), { status, headers });
}

/**
 * Handles `POST /api/law/webhooks/legal-watch` with streaming 1 MiB body limit
 * (`413`), pure Web Crypto HMAC-SHA256 verification (`401`), and idempotent
 * Deno KV-compatible replay protection with rollback on handler failure.
 */
export async function handleLegalWatchWebhook(
  req: Request,
  options: LegalWatchWebhookOptions
): Promise<Response> {
  if (req.method.toUpperCase() !== "POST") {
    return webhookJsonResponse(
      405,
      {
        error: {
          code: "METHOD_NOT_ALLOWED",
          message: "Webhook endpoint only accepts POST requests.",
        },
      },
      options.requestId
    );
  }

  const secret = options.webhookSecret?.trim();
  if (!secret || secret.length < MIN_WEBHOOK_SECRET_LENGTH) {
    return webhookJsonResponse(
      503,
      {
        error: {
          code: "WEBHOOK_NOT_CONFIGURED",
          message:
            "DOS_LAW_WEBHOOK_SECRET is not configured or is shorter than 16 characters.",
        },
      },
      options.requestId
    );
  }

  const maxBodyBytes = options.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  let rawBody: Uint8Array;
  try {
    rawBody = await readBoundedRawBody(req, maxBodyBytes);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return webhookJsonResponse(
        413,
        {
          error: {
            code: "PAYLOAD_TOO_LARGE",
            message: "Webhook payload exceeds 1 MiB limit.",
          },
        },
        options.requestId
      );
    }
    return webhookJsonResponse(
      400,
      {
        error: {
          code: "BODY_READ_ERROR",
          message: "Failed to read webhook request body.",
        },
      },
      options.requestId
    );
  }

  const verification = await verifyWebhookSignature({
    secret,
    rawBody,
    headers: req.headers,
    toleranceSeconds: options.toleranceSeconds,
    nowSeconds: options.nowSeconds,
  });

  if (!verification.valid || !verification.deliveryId) {
    return webhookJsonResponse(
      401,
      {
        error: {
          code: verification.code ?? "WEBHOOK_SIGNATURE_INVALID",
          message: "Invalid or expired webhook signature.",
        },
      },
      options.requestId
    );
  }

  const deliveryId = verification.deliveryId;
  const nowMs =
    options.nowSeconds !== undefined ? options.nowSeconds * 1000 : Date.now();
  const replayTtlMs = options.replayTtlMs ?? DEFAULT_REPLAY_TTL_MS;
  const store = options.replayStore ?? defaultReplayStore;

  let parsed: unknown;
  try {
    const rawText = new TextDecoder("utf-8", { fatal: true }).decode(rawBody);
    parsed = JSON.parse(rawText);
  } catch {
    return webhookJsonResponse(
      400,
      {
        error: {
          code: "INVALID_JSON",
          message: "Webhook payload must be valid UTF-8 JSON.",
        },
      },
      options.requestId
    );
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return webhookJsonResponse(
      400,
      {
        error: {
          code: "INVALID_PAYLOAD",
          message: "Webhook payload must be a JSON object.",
        },
      },
      options.requestId
    );
  }

  let claimed: boolean;
  try {
    claimed = await store.claim(deliveryId, replayTtlMs, nowMs);
  } catch {
    return webhookJsonResponse(
      503,
      {
        error: {
          code: "REPLAY_STORE_UNAVAILABLE",
          message: "Webhook replay store is temporarily unavailable.",
        },
      },
      options.requestId
    );
  }
  if (!claimed) {
    return webhookJsonResponse(
      200,
      {
        ok: true,
        duplicate: true,
        processed: false,
        delivery_id: deliveryId,
      },
      options.requestId
    );
  }

  const event = parsed as WebhookEvent;
  if (options.onEvent) {
    try {
      await options.onEvent(event, {
        deliveryId,
        timestamp: verification.timestamp ?? Math.floor(nowMs / 1000),
      });
    } catch (err) {
      try {
        await store.release(deliveryId);
      } catch {
        // Best-effort rollback; preserve original handler error response
      }
      const rawMsg =
        err instanceof Error ? err.message : "Webhook event handler failed.";
      const safeMsg = options.redact ? options.redact(rawMsg) : rawMsg;
      return webhookJsonResponse(
        500,
        {
          error: {
            code: "WEBHOOK_HANDLER_ERROR",
            message: safeMsg,
          },
        },
        options.requestId
      );
    }
  }

  return webhookJsonResponse(
    200,
    {
      ok: true,
      duplicate: false,
      processed: true,
      delivery_id: deliveryId,
      event_type: typeof event.event_type === "string" ? event.event_type : null,
    },
    options.requestId
  );
}
