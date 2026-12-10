import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export const WEBHOOK_HEADERS = {
  timestamp: "x-dos-legal-timestamp",
  deliveryId: "x-dos-legal-delivery-id",
  signature: "x-dos-legal-signature",
} as const;

export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300; // ±5 minutes
export const MIN_WEBHOOK_SECRET_LENGTH = 16;

const SIGNATURE_PREFIX = "v1=";
const HEX_64_PATTERN = /^[0-9a-f]{64}$/;
const INTEGER_PATTERN = /^[0-9]+$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type WebhookHeaderMap =
  | Headers
  | Record<string, string | string[] | undefined>;

export type WebhookErrorCode =
  | "WEBHOOK_REPLAY_EXPIRED"
  | "WEBHOOK_SIGNATURE_INVALID";

export interface VerifyWebhookSignatureOptions {
  secret: string;
  rawBody: string | Uint8Array;
  headers: WebhookHeaderMap;
  toleranceSeconds?: number;
  nowSeconds?: number;
}

export interface WebhookVerificationResult {
  valid: boolean;
  deliveryId?: string;
  timestamp?: number;
  code?: WebhookErrorCode;
  reason?: string;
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

export class WebhookVerificationError extends Error {
  readonly code: WebhookErrorCode;
  readonly reason: string;

  constructor(
    reason: string,
    code: WebhookErrorCode = "WEBHOOK_SIGNATURE_INVALID"
  ) {
    super(`Webhook signature verification failed (${code}): ${reason}`);
    this.name = "WebhookVerificationError";
    this.code = code;
    this.reason = reason;
  }
}

function getSingleHeaderCaseInsensitive(
  headers: WebhookHeaderMap,
  targetName: string
): { ok: true; value: string | undefined } | { ok: false; reason: string } {
  const lowerTarget = targetName.toLowerCase();
  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    const val = headers.get(lowerTarget);
    if (val === null) {
      return { ok: true, value: undefined };
    }
    if (val.includes(",")) {
      return { ok: false, reason: `duplicate_${lowerTarget}_header` };
    }
    return { ok: true, value: val };
  }
  const values: string[] = [];
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== lowerTarget || value === undefined) continue;
    if (Array.isArray(value)) {
      values.push(...value);
    } else {
      values.push(value);
    }
  }
  if (values.length > 1) {
    return { ok: false, reason: `duplicate_${lowerTarget}_header` };
  }
  return { ok: true, value: values[0] };
}

export function computeWebhookSignature(
  secret: string,
  timestamp: number | string,
  rawBody: string | Uint8Array
): string {
  const bodyString =
    typeof rawBody === "string"
      ? rawBody
      : Buffer.from(rawBody).toString("utf8");
  const digest = createHmac("sha256", secret)
    .update(`${timestamp}.${bodyString}`, "utf8")
    .digest("hex");
  return `${SIGNATURE_PREFIX}${digest}`;
}

export function signWebhookPayload(
  options: SignWebhookPayloadOptions
): SignedWebhookPayload {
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
  const deliveryId = options.deliveryId ?? randomUUID();
  if (!UUID_PATTERN.test(deliveryId)) {
    throw new Error("Webhook deliveryId must be a valid UUID.");
  }
  const signature = computeWebhookSignature(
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

export function verifyWebhookSignature(
  options: VerifyWebhookSignatureOptions
): WebhookVerificationResult {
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

  const tsLookup = getSingleHeaderCaseInsensitive(
    headers,
    WEBHOOK_HEADERS.timestamp
  );
  if (!tsLookup.ok) {
    return {
      valid: false,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: tsLookup.reason,
    };
  }
  const deliveryLookup = getSingleHeaderCaseInsensitive(
    headers,
    WEBHOOK_HEADERS.deliveryId
  );
  if (!deliveryLookup.ok) {
    return {
      valid: false,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: deliveryLookup.reason,
    };
  }
  const sigLookup = getSingleHeaderCaseInsensitive(
    headers,
    WEBHOOK_HEADERS.signature
  );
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

  const expectedSignature = computeWebhookSignature(secret, timestamp, rawBody);
  const expectedBuf = Buffer.from(
    expectedSignature.slice(SIGNATURE_PREFIX.length),
    "hex"
  );
  const providedBuf = Buffer.from(providedHex, "hex");

  if (
    expectedBuf.length !== providedBuf.length ||
    !timingSafeEqual(expectedBuf, providedBuf)
  ) {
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

export function assertValidWebhookSignature(
  options: VerifyWebhookSignatureOptions
): { deliveryId: string; timestamp: number } {
  const result = verifyWebhookSignature(options);
  if (!result.valid || !result.deliveryId || result.timestamp === undefined) {
    throw new WebhookVerificationError(
      result.reason ?? "invalid_signature",
      result.code ?? "WEBHOOK_SIGNATURE_INVALID"
    );
  }
  return { deliveryId: result.deliveryId, timestamp: result.timestamp };
}
