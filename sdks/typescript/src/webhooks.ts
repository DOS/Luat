import { createHmac, timingSafeEqual } from "node:crypto";

export const WEBHOOK_HEADERS = {
  timestamp: "x-dos-legal-timestamp",
  deliveryId: "x-dos-legal-delivery-id",
  signature: "x-dos-legal-signature",
} as const;

export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300; // ±5 minutes

const SIGNATURE_PREFIX = "v1=";
const HEX_64_PATTERN = /^[0-9a-f]{64}$/;
const INTEGER_PATTERN = /^[0-9]+$/;

export type WebhookHeaderMap =
  | Headers
  | Record<string, string | string[] | undefined>;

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
  reason?: string;
}

export class WebhookVerificationError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`Webhook signature verification failed: ${reason}`);
    this.name = "WebhookVerificationError";
    this.reason = reason;
  }
}

function getHeaderCaseInsensitive(
  headers: WebhookHeaderMap,
  targetName: string
): string | undefined {
  const lowerTarget = targetName.toLowerCase();
  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    return headers.get(lowerTarget) ?? undefined;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lowerTarget) {
      if (Array.isArray(value)) {
        return value[0];
      }
      return value;
    }
  }
  return undefined;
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

  if (!secret) {
    return { valid: false, reason: "missing_secret" };
  }

  const rawTimestamp = getHeaderCaseInsensitive(
    headers,
    WEBHOOK_HEADERS.timestamp
  )?.trim();
  const deliveryId = getHeaderCaseInsensitive(
    headers,
    WEBHOOK_HEADERS.deliveryId
  )?.trim();
  const signature = getHeaderCaseInsensitive(
    headers,
    WEBHOOK_HEADERS.signature
  )?.trim();

  if (!rawTimestamp) {
    return { valid: false, reason: "missing_timestamp_header" };
  }
  if (!deliveryId) {
    return { valid: false, reason: "missing_delivery_id_header" };
  }
  if (!signature) {
    return { valid: false, reason: "missing_signature_header" };
  }

  if (!INTEGER_PATTERN.test(rawTimestamp)) {
    return { valid: false, reason: "invalid_timestamp_format" };
  }

  const timestamp = Number.parseInt(rawTimestamp, 10);
  if (!Number.isSafeInteger(timestamp)) {
    return { valid: false, reason: "invalid_timestamp_value" };
  }

  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    return {
      valid: false,
      deliveryId,
      timestamp,
      reason: "timestamp_outside_tolerance",
    };
  }

  if (!signature.startsWith(SIGNATURE_PREFIX)) {
    return {
      valid: false,
      deliveryId,
      timestamp,
      reason: "invalid_signature_version",
    };
  }

  const providedHex = signature.slice(SIGNATURE_PREFIX.length);
  if (!HEX_64_PATTERN.test(providedHex)) {
    return {
      valid: false,
      deliveryId,
      timestamp,
      reason: "invalid_signature_format",
    };
  }

  const expectedSignature = computeWebhookSignature(secret, timestamp, rawBody);
  const expectedBuf = Buffer.from(expectedSignature, "utf8");
  const providedBuf = Buffer.from(signature, "utf8");

  if (
    expectedBuf.length !== providedBuf.length ||
    !timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return {
      valid: false,
      deliveryId,
      timestamp,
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
    throw new WebhookVerificationError(result.reason ?? "invalid_signature");
  }
  return { deliveryId: result.deliveryId, timestamp: result.timestamp };
}
