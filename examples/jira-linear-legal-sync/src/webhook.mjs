/**
 * Constant-time HMAC-SHA256 verification and strict 4-branch canonical schema
 * validation for DOS Legal Watch webhooks (`specs/webhook-events.schema.json`).
 *
 * Zero third-party dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import crypto from "node:crypto";
import {
  DEFAULT_REPLAY_TOLERANCE_SECONDS,
  MAX_WEBHOOK_BODY_BYTES,
  assertStrongSecret,
  isValidCanonicalDocUri,
  isValidCanonicalNodeUri,
  isValidIsoDate,
  isValidTaxCode,
  isValidUuid,
  redactSecrets,
  toRawBodyBuffer,
} from "./security.mjs";

const POSITIVE_INT_RE = /^[1-9]\d*$/;
const V1_SIG_RE = /^v1=[0-9a-f]{64}$/;
const ISO_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;

function isValidHttpUri(value) {
  if (typeof value !== "string" || !value || CONTROL_OR_SPACE_RE.test(value)) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export const STANDARD_LEGAL_EVENT_TYPES = Object.freeze(
  new Set([
    "legal.document.published",
    "legal.document.amended",
    "legal.document.repealed",
    "legal.wiki.stale",
  ]),
);

export const TAX_STATUS_CODES = Object.freeze(
  new Set(["00", "01", "03", "04", "05", "06", "unknown"]),
);

export const ADVERSE_BUSINESS_RISK_NOTICE_TYPES = Object.freeze(
  new Set([
    "tax_high_risk_invoice",
    "tax_abandoned_address",
    "tax_status_03_ceased",
    "tax_invoice_suspension",
    "tax_debt_public",
    "tax_exit_ban",
    "bhxh_delinquent",
    "procurement_ban",
    "food_safety_violation",
    "securities_sanction",
    "ecommerce_violation",
  ]),
);

export const ALL_BUSINESS_RISK_NOTICE_TYPES = Object.freeze(
  new Set([
    ...ADVERSE_BUSINESS_RISK_NOTICE_TYPES,
    "tax_invoice_suspension_lifted",
  ]),
);

export const EXACT_MATCH_CONFIDENCES = Object.freeze(
  new Set(["exact_mst", "exact_org_code"]),
);

export const ALL_MATCH_CONFIDENCES = Object.freeze(
  new Set(["exact_mst", "exact_org_code", "normalized_name_address"]),
);

const PROVENANCE_KEYS = new Set([
  "record_id",
  "notice_type",
  "source_name",
  "notice_number",
  "issuing_authority",
  "notice_date",
  "effective_from",
  "effective_to",
  "status_summary_verbatim",
  "amount_vnd",
  "source_url",
  "synced_at",
  "match_confidence",
  "is_active",
]);

const OBLIGATION_IMPACTED_KEYS = new Set([
  "event_type",
  "delivery_id",
  "occurred_at",
  "doc_uri",
  "node_uri",
  "doc_number",
  "domains",
  "effective_from",
  "affected_entity_profiles",
  "gold_verified",
]);

const STANDARD_LEGAL_KEYS = new Set([
  "event_type",
  "delivery_id",
  "occurred_at",
  "doc_uri",
  "node_uri",
  "doc_number",
  "domains",
  "effective_from",
  "preliminary",
  "summary",
]);

const BUSINESS_RISK_DETECTED_KEYS = new Set([
  "event_type",
  "delivery_id",
  "occurred_at",
  "doc_uri",
  "node_uri",
  "doc_number",
  "domains",
  "tax_code",
  "tax_status_code",
  "effective_from",
  "summary",
  "provenance",
]);

const BUSINESS_STATUS_CHANGED_KEYS = new Set([
  "event_type",
  "delivery_id",
  "occurred_at",
  "doc_uri",
  "node_uri",
  "doc_number",
  "domains",
  "tax_code",
  "tax_status_code",
  "previous_tax_status_code",
  "effective_from",
  "summary",
  "provenance",
]);

function isValidIsoDateTime(value) {
  if (typeof value !== "string" || !ISO_DATETIME_RE.test(value)) {
    return false;
  }
  const datePart = value.slice(0, 10);
  if (!isValidIsoDate(datePart)) {
    return false;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.length >= 1;
}

function isNonEmptyStringArray(value, { minItems = 0 } = {}) {
  if (!Array.isArray(value) || value.length < minItems) {
    return false;
  }
  return value.every((item) => isNonEmptyString(item));
}

function hasUnexpectedKeys(obj, allowedSet) {
  for (const key of Object.keys(obj)) {
    if (!allowedSet.has(key)) {
      return key;
    }
  }
  return null;
}

function validateProvenanceSignal(signal, { confirmedOnly = false } = {}) {
  if (!signal || typeof signal !== "object" || Array.isArray(signal)) {
    return "provenance must be an object.";
  }
  const extraKey = hasUnexpectedKeys(signal, PROVENANCE_KEYS);
  if (extraKey) {
    return `provenance contains unexpected property "${extraKey}".`;
  }
  for (const reqKey of PROVENANCE_KEYS) {
    if (!(reqKey in signal)) {
      return `provenance missing required field "${reqKey}".`;
    }
  }
  if (!isValidUuid(signal.record_id)) {
    return "provenance.record_id must be a valid UUID.";
  }
  const noticeSet = confirmedOnly ? ADVERSE_BUSINESS_RISK_NOTICE_TYPES : ALL_BUSINESS_RISK_NOTICE_TYPES;
  if (!noticeSet.has(signal.notice_type)) {
    return `provenance.notice_type "${String(signal.notice_type)}" is invalid.`;
  }
  for (const strKey of ["source_name", "notice_number", "issuing_authority", "status_summary_verbatim"]) {
    if (!isNonEmptyString(signal[strKey])) {
      return `provenance.${strKey} must be a non-empty string.`;
    }
  }
  if (!isValidIsoDate(signal.notice_date)) {
    return "provenance.notice_date must be a valid YYYY-MM-DD date.";
  }
  if (signal.effective_from !== null && !isValidIsoDate(signal.effective_from)) {
    return "provenance.effective_from must be a valid YYYY-MM-DD date or null.";
  }
  if (signal.effective_to !== null && !isValidIsoDate(signal.effective_to)) {
    return "provenance.effective_to must be a valid YYYY-MM-DD date or null.";
  }
  if (signal.amount_vnd !== null && (typeof signal.amount_vnd !== "number" || !Number.isFinite(signal.amount_vnd))) {
    return "provenance.amount_vnd must be a finite number or null.";
  }
  if (!isValidHttpUri(signal.source_url)) {
    return "provenance.source_url must be a valid http(s) URI.";
  }
  if (!isValidIsoDateTime(signal.synced_at)) {
    return "provenance.synced_at must be a valid ISO-8601 date-time.";
  }
  const confidenceSet = confirmedOnly ? EXACT_MATCH_CONFIDENCES : ALL_MATCH_CONFIDENCES;
  if (!confidenceSet.has(signal.match_confidence)) {
    return `provenance.match_confidence "${String(signal.match_confidence)}" is invalid.`;
  }
  if (confirmedOnly) {
    if (signal.is_active !== true) {
      return "business.risk.detected provenance.is_active must be true.";
    }
  } else if (typeof signal.is_active !== "boolean") {
    return "provenance.is_active must be a boolean.";
  }
  return null;
}

function validateCommonOptionalLegalFields(obj) {
  if (obj.doc_uri !== undefined && !isValidCanonicalDocUri(obj.doc_uri)) {
    return "doc_uri does not match CanonicalDocUri.";
  }
  if (obj.node_uri !== undefined && !isValidCanonicalNodeUri(obj.node_uri)) {
    return "node_uri does not match CanonicalNodeUri.";
  }
  if (obj.doc_number !== undefined && !isNonEmptyString(obj.doc_number)) {
    return "doc_number must be a non-empty string when provided.";
  }
  if (obj.effective_from !== undefined && !isValidIsoDate(obj.effective_from)) {
    return "effective_from must be a valid YYYY-MM-DD date when provided.";
  }
  if (obj.summary !== undefined && !isNonEmptyString(obj.summary)) {
    return "summary must be a non-empty string when provided.";
  }
  return null;
}

/**
 * Validates a webhook payload against all 4 canonical branches in
 * `specs/webhook-events.schema.json`:
 *   1. `ObligationImpactedWebhookEvent` (`legal.obligation.impacted`)
 *   2. `StandardLegalWebhookEvent` (`legal.document.published|amended|repealed`, `legal.wiki.stale`)
 *   3. `BusinessRiskDetectedWebhookEvent` (`business.risk.detected`)
 *   4. `BusinessStatusChangedWebhookEvent` (`business.status.changed`)
 */
export function validateWebhookEvent(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { valid: false, branch: null, message: "Webhook event must be a JSON object." };
  }

  const eventType = payload.event_type;
  if (typeof eventType !== "string") {
    return { valid: false, branch: null, message: "Webhook event missing string event_type." };
  }
  if (!isValidUuid(payload.delivery_id)) {
    return { valid: false, branch: null, message: "Webhook event delivery_id must be a valid UUID." };
  }
  if (!isValidIsoDateTime(payload.occurred_at)) {
    return { valid: false, branch: null, message: "Webhook event occurred_at must be a valid ISO-8601 date-time." };
  }

  if (eventType === "legal.obligation.impacted") {
    const extraKey = hasUnexpectedKeys(payload, OBLIGATION_IMPACTED_KEYS);
    if (extraKey) {
      return { valid: false, branch: null, message: `Unexpected property "${extraKey}" on legal.obligation.impacted.` };
    }
    if (!isNonEmptyStringArray(payload.domains, { minItems: 1 })) {
      return { valid: false, branch: null, message: "legal.obligation.impacted requires non-empty domains array." };
    }
    if (!isValidIsoDate(payload.effective_from)) {
      return { valid: false, branch: null, message: "legal.obligation.impacted requires YYYY-MM-DD effective_from." };
    }
    if (!isNonEmptyStringArray(payload.affected_entity_profiles, { minItems: 0 })) {
      return {
        valid: false,
        branch: null,
        message: "legal.obligation.impacted requires affected_entity_profiles array of non-empty strings.",
      };
    }
    if (typeof payload.gold_verified !== "boolean") {
      return { valid: false, branch: null, message: "legal.obligation.impacted requires boolean gold_verified." };
    }
    const commonErr = validateCommonOptionalLegalFields(payload);
    if (commonErr) return { valid: false, branch: null, message: commonErr };
    return { valid: true, branch: "obligation_impacted", message: null };
  }

  if (STANDARD_LEGAL_EVENT_TYPES.has(eventType)) {
    const extraKey = hasUnexpectedKeys(payload, STANDARD_LEGAL_KEYS);
    if (extraKey) {
      return { valid: false, branch: null, message: `Unexpected property "${extraKey}" on ${eventType}.` };
    }
    if (payload.domains !== undefined && !isNonEmptyStringArray(payload.domains, { minItems: 0 })) {
      return { valid: false, branch: null, message: `${eventType} domains must be an array of non-empty strings.` };
    }
    if (payload.preliminary !== undefined && typeof payload.preliminary !== "boolean") {
      return { valid: false, branch: null, message: `${eventType} preliminary must be a boolean.` };
    }
    const commonErr = validateCommonOptionalLegalFields(payload);
    if (commonErr) return { valid: false, branch: null, message: commonErr };
    return { valid: true, branch: "standard_legal", message: null };
  }

  if (eventType === "business.risk.detected") {
    const extraKey = hasUnexpectedKeys(payload, BUSINESS_RISK_DETECTED_KEYS);
    if (extraKey) {
      return { valid: false, branch: null, message: `Unexpected property "${extraKey}" on business.risk.detected.` };
    }
    if (!isValidTaxCode(payload.tax_code)) {
      return { valid: false, branch: null, message: "business.risk.detected requires valid Vietnamese tax_code." };
    }
    if (payload.tax_status_code !== undefined && !TAX_STATUS_CODES.has(payload.tax_status_code)) {
      return { valid: false, branch: null, message: "business.risk.detected tax_status_code is invalid." };
    }
    if (payload.domains !== undefined && !isNonEmptyStringArray(payload.domains, { minItems: 0 })) {
      return { valid: false, branch: null, message: "business.risk.detected domains must be non-empty strings." };
    }
    const provErr = validateProvenanceSignal(payload.provenance, { confirmedOnly: true });
    if (provErr) return { valid: false, branch: null, message: provErr };
    const commonErr = validateCommonOptionalLegalFields(payload);
    if (commonErr) return { valid: false, branch: null, message: commonErr };
    return { valid: true, branch: "business_risk_detected", message: null };
  }

  if (eventType === "business.status.changed") {
    const extraKey = hasUnexpectedKeys(payload, BUSINESS_STATUS_CHANGED_KEYS);
    if (extraKey) {
      return { valid: false, branch: null, message: `Unexpected property "${extraKey}" on business.status.changed.` };
    }
    if (!isValidTaxCode(payload.tax_code)) {
      return { valid: false, branch: null, message: "business.status.changed requires valid Vietnamese tax_code." };
    }
    if (!TAX_STATUS_CODES.has(payload.tax_status_code)) {
      return { valid: false, branch: null, message: "business.status.changed requires valid tax_status_code." };
    }
    if (
      payload.previous_tax_status_code !== undefined &&
      payload.previous_tax_status_code !== null &&
      !TAX_STATUS_CODES.has(payload.previous_tax_status_code)
    ) {
      return { valid: false, branch: null, message: "business.status.changed previous_tax_status_code is invalid." };
    }
    if (payload.domains !== undefined && !isNonEmptyStringArray(payload.domains, { minItems: 0 })) {
      return { valid: false, branch: null, message: "business.status.changed domains must be non-empty strings." };
    }
    if (payload.provenance !== undefined && payload.provenance !== null) {
      const provErr = validateProvenanceSignal(payload.provenance, { confirmedOnly: false });
      if (provErr) return { valid: false, branch: null, message: provErr };
    }
    const commonErr = validateCommonOptionalLegalFields(payload);
    if (commonErr) return { valid: false, branch: null, message: commonErr };
    return { valid: true, branch: "business_status_changed", message: null };
  }

  return {
    valid: false,
    branch: null,
    message: `Unsupported webhook event_type "${eventType}".`,
  };
}

// ---------------------------------------------------------------------------
// HMAC-SHA256 Signing & Constant-Time Verification
// ---------------------------------------------------------------------------

function extractSingleHeader(headers, targetName, rawHeaders = null) {
  const needle = targetName.toLowerCase();

  // Check rawHeaders first (Node.js http.IncomingMessage) to catch duplicate header lines
  // even before Node joins them with commas.
  if (Array.isArray(rawHeaders) && rawHeaders.length > 0) {
    let matched = null;
    let count = 0;
    for (let i = 0; i < rawHeaders.length - 1; i += 2) {
      if (String(rawHeaders[i]).toLowerCase() !== needle) continue;
      count += 1;
      if (count > 1) {
        return { found: true, duplicate: true, value: null };
      }
      const val = String(rawHeaders[i + 1] ?? "");
      if (val.includes(",")) {
        return { found: true, duplicate: true, value: null };
      }
      matched = val;
    }
    if (count === 0 || matched === null || matched.trim() === "") {
      return { found: false, duplicate: false, value: null };
    }
    return { found: true, duplicate: false, value: matched.trim() };
  }

  if (!headers || typeof headers !== "object") {
    return { found: false, duplicate: false, value: null };
  }

  const entries =
    typeof headers.entries === "function" ? Array.from(headers.entries()) : Object.entries(headers);
  let matchedValue = null;
  let matchCount = 0;

  for (const [key, rawVal] of entries) {
    if (String(key).toLowerCase() !== needle) continue;
    if (Array.isArray(rawVal)) {
      if (rawVal.length === 0) continue;
      if (rawVal.length > 1) {
        return { found: true, duplicate: true, value: null };
      }
      const str = String(rawVal[0]);
      if (str.includes(",")) {
        return { found: true, duplicate: true, value: null };
      }
      matchedValue = str;
      matchCount += 1;
    } else if (rawVal !== undefined && rawVal !== null) {
      const str = String(rawVal);
      if (str.includes(",")) {
        return { found: true, duplicate: true, value: null };
      }
      matchedValue = str;
      matchCount += 1;
    }
  }

  if (matchCount > 1) {
    return { found: true, duplicate: true, value: null };
  }
  if (matchCount === 0 || matchedValue === null || matchedValue.trim() === "") {
    return { found: false, duplicate: false, value: null };
  }
  return { found: true, duplicate: false, value: matchedValue.trim() };
}

function constantTimeEqualStrings(a, b) {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Computes canonical DOS Legal Watch webhook signature:
 *   `v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_request_body>"))>`
 */
export function signDosLegalWebhook(secret, timestamp, rawBody) {
  const validSecret = assertStrongSecret(secret, "DOS_LEGAL_WEBHOOK_SECRET");
  const tsStr = String(timestamp);
  if (!POSITIVE_INT_RE.test(tsStr)) {
    throw new Error("Timestamp must be a positive integer Unix epoch in seconds.");
  }
  const bodyBuf = toRawBodyBuffer(rawBody);
  const hmac = crypto.createHmac("sha256", validSecret);
  hmac.update(`${tsStr}.`, "utf8");
  hmac.update(bodyBuf);
  return `v1=${hmac.digest("hex")}`;
}

/**
 * Verifies an inbound DOS Legal Watch webhook delivery:
 *   1. Strong non-placeholder secret (>= 16 chars)
 *   2. Raw body size <= 1 MiB (413)
 *   3. Single-valued `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature`
 *   4. UUID `X-DOS-Legal-Delivery-Id`, positive int timestamp within ±300s replay window
 *   5. Constant-time `crypto.timingSafeEqual` on `v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>`
 *   6. Valid JSON object with matching `delivery_id` and canonical 4-branch `WebhookEvent` schema
 *   7. Bounded `in_flight`/`done` deduplication cache acquired ONLY AFTER all checks succeed
 *      (NEVER evicts `in_flight`; returns 503 if full of `in_flight` or already `in_flight`, 409 if `done`)
 */
export function verifyDosLegalWebhook({
  secret,
  rawBody,
  headers,
  rawHeaders = null,
  replayCache = null,
  nowMs = Date.now(),
  toleranceSeconds = DEFAULT_REPLAY_TOLERANCE_SECONDS,
  maxBodyBytes = MAX_WEBHOOK_BODY_BYTES,
  acquireInFlight = true,
}) {
  let validSecret;
  try {
    validSecret = assertStrongSecret(secret, "DOS_LEGAL_WEBHOOK_SECRET");
  } catch (err) {
    return {
      ok: false,
      status: 500,
      code: "WEBHOOK_SECRET_INVALID",
      message: redactSecrets(err instanceof Error ? err.message : String(err)),
    };
  }

  const bodyBuf = toRawBodyBuffer(rawBody);
  if (bodyBuf.byteLength > maxBodyBytes) {
    return {
      ok: false,
      status: 413,
      code: "WEBHOOK_PAYLOAD_TOO_LARGE",
      message: `Webhook payload exceeds maximum allowed size of ${maxBodyBytes} bytes.`,
    };
  }

  const tsHeader = extractSingleHeader(headers, "x-dos-legal-timestamp", rawHeaders);
  const deliveryHeader = extractSingleHeader(headers, "x-dos-legal-delivery-id", rawHeaders);
  const sigHeader = extractSingleHeader(headers, "x-dos-legal-signature", rawHeaders);

  if (tsHeader.duplicate || deliveryHeader.duplicate || sigHeader.duplicate) {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_DUPLICATE_HEADER",
      message: "Duplicate X-DOS-Legal-* headers are rejected.",
    };
  }

  if (!tsHeader.found || !deliveryHeader.found || !sigHeader.found) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_HEADERS_MISSING",
      message:
        "Missing required X-DOS-Legal-Timestamp, X-DOS-Legal-Delivery-Id, or X-DOS-Legal-Signature header.",
    };
  }

  if (!isValidUuid(deliveryHeader.value)) {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_DELIVERY_ID_INVALID",
      message: "X-DOS-Legal-Delivery-Id must be a valid UUID.",
    };
  }

  if (!POSITIVE_INT_RE.test(tsHeader.value)) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_TIMESTAMP_INVALID",
      message: "X-DOS-Legal-Timestamp must be a positive integer Unix epoch in seconds.",
    };
  }

  const timestamp = Number(tsHeader.value);
  if (!Number.isSafeInteger(timestamp) || !Number.isFinite(nowMs)) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_TIMESTAMP_INVALID",
      message: "X-DOS-Legal-Timestamp must be a valid Unix epoch in seconds.",
    };
  }
  const nowSec = Math.floor(nowMs / 1000);
  if (!(Math.abs(nowSec - timestamp) <= toleranceSeconds)) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_REPLAY_EXPIRED",
      message: `Webhook timestamp is outside the ±${toleranceSeconds}s replay window.`,
    };
  }

  if (!V1_SIG_RE.test(sigHeader.value)) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_SIGNATURE_INVALID",
      message: "Malformed X-DOS-Legal-Signature header.",
    };
  }

  const expectedSig = signDosLegalWebhook(validSecret, tsHeader.value, bodyBuf);
  if (!constantTimeEqualStrings(sigHeader.value, expectedSig)) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_SIGNATURE_INVALID",
      message: "Webhook HMAC-SHA256 signature verification failed.",
    };
  }

  let parsedBody;
  try {
    parsedBody = JSON.parse(bodyBuf.toString("utf8"));
  } catch {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_BODY_INVALID_JSON",
      message: "Webhook body is not valid JSON.",
    };
  }

  if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_BODY_INVALID_JSON",
      message: "Webhook body must be a JSON object.",
    };
  }

  if (
    parsedBody.delivery_id !== undefined &&
    (typeof parsedBody.delivery_id !== "string" ||
      parsedBody.delivery_id.toLowerCase() !== deliveryHeader.value.toLowerCase())
  ) {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_DELIVERY_ID_MISMATCH",
      message: "Payload delivery_id does not match X-DOS-Legal-Delivery-Id header.",
    };
  }

  const validation = validateWebhookEvent(parsedBody);
  if (!validation.valid) {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_EVENT_INVALID",
      message: validation.message,
    };
  }

  const normalizedDeliveryId = deliveryHeader.value.toLowerCase();
  let inFlightToken = null;
  if (replayCache) {
    if (acquireInFlight) {
      const slot = replayCache.tryAcquireInFlight(normalizedDeliveryId, nowMs);
      if (!slot.acquired) {
        if (slot.reason === "done") {
          return {
            ok: false,
            status: 409,
            code: "WEBHOOK_DUPLICATE_DELIVERY",
            deliveryId: normalizedDeliveryId,
            message: "Duplicate X-DOS-Legal-Delivery-Id already processed.",
          };
        }
        if (slot.reason === "in_flight") {
          return {
            ok: false,
            status: 503,
            code: "WEBHOOK_DELIVERY_IN_FLIGHT",
            deliveryId: normalizedDeliveryId,
            message: "Webhook delivery is currently in flight; please retry shortly.",
          };
        }
        return {
          ok: false,
          status: 503,
          code: "WEBHOOK_CACHE_SATURATED",
          deliveryId: normalizedDeliveryId,
          message: "Webhook in-flight deduplication cache is at capacity; please retry shortly.",
        };
      }
      inFlightToken = slot.token;
    } else {
      const state = replayCache.getState(normalizedDeliveryId, nowMs);
      if (state === "done") {
        return {
          ok: false,
          status: 409,
          code: "WEBHOOK_DUPLICATE_DELIVERY",
          deliveryId: normalizedDeliveryId,
          message: "Duplicate X-DOS-Legal-Delivery-Id already processed.",
        };
      }
      if (state === "in_flight") {
        return {
          ok: false,
          status: 503,
          code: "WEBHOOK_DELIVERY_IN_FLIGHT",
          deliveryId: normalizedDeliveryId,
          message: "Webhook delivery is currently in flight; please retry shortly.",
        };
      }
      const marked = replayCache.markDone(normalizedDeliveryId, nowMs);
      if (!marked) {
        return {
          ok: false,
          status: 503,
          code: "WEBHOOK_CACHE_SATURATED",
          deliveryId: normalizedDeliveryId,
          message: "Webhook deduplication cache is saturated with in-flight deliveries.",
        };
      }
    }
  }

  return {
    ok: true,
    status: 200,
    code: "OK",
    deliveryId: normalizedDeliveryId,
    inFlightToken,
    timestamp,
    branch: validation.branch,
    event: parsedBody,
  };
}
