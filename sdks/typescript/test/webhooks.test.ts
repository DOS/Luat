import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertValidWebhookSignature,
  computeWebhookSignature,
  signWebhookPayload,
  verifyWebhookSignature,
  WebhookVerificationError,
} from "../src/webhooks.js";

const SECRET = "whsec_test_secret_high_entropy_1234567890";
const NOW = 1_765_000_000;
const DELIVERY_ID = "01950000-0000-7000-8000-000000000002";
const RAW_BODY = JSON.stringify({
  event_type: "legal.obligation.impacted",
  delivery_id: DELIVERY_ID,
  occurred_at: "2026-12-10T02:00:00Z",
  doc_uri: "vn/nd/2020/123-nd-cp",
  domains: ["tax"],
  effective_from: "2026-07-01",
  affected_entity_profiles: ["sme"],
  gold_verified: true,
});

describe("verifyWebhookSignature", () => {
  it("signs and verifies a valid v1 HMAC-SHA256 payload with string and Buffer bodies", () => {
    const signed = signWebhookPayload({
      secret: SECRET,
      rawBody: RAW_BODY,
      timestampSec: NOW,
      deliveryId: DELIVERY_ID,
    });

    const resStr = verifyWebhookSignature({
      secret: SECRET,
      rawBody: RAW_BODY,
      headers: signed.headers,
      nowSeconds: NOW + 10,
    });
    assert.equal(resStr.valid, true);
    assert.equal(resStr.deliveryId, DELIVERY_ID);
    assert.equal(resStr.timestamp, NOW);

    const resBuf = verifyWebhookSignature({
      secret: SECRET,
      rawBody: Buffer.from(RAW_BODY, "utf8"),
      headers: new Headers(signed.headers),
      nowSeconds: NOW - 10,
    });
    assert.equal(resBuf.valid, true);
  });

  it("rejects tampered payloads with WEBHOOK_SIGNATURE_INVALID", () => {
    const sig = computeWebhookSignature(SECRET, NOW, RAW_BODY);
    const res = verifyWebhookSignature({
      secret: SECRET,
      rawBody: `${RAW_BODY} `,
      headers: {
        "x-dos-legal-timestamp": String(NOW),
        "x-dos-legal-delivery-id": DELIVERY_ID,
        "x-dos-legal-signature": sig,
      },
      nowSeconds: NOW,
    });
    assert.equal(res.valid, false);
    assert.equal(res.code, "WEBHOOK_SIGNATURE_INVALID");
    assert.equal(res.reason, "signature_mismatch");
  });

  it("rejects timestamps outside the ±5-minute replay window with WEBHOOK_REPLAY_EXPIRED", () => {
    const oldTs = NOW - 301;
    const sigOld = computeWebhookSignature(SECRET, oldTs, RAW_BODY);
    const resOld = verifyWebhookSignature({
      secret: SECRET,
      rawBody: RAW_BODY,
      headers: {
        "X-DOS-Legal-Timestamp": String(oldTs),
        "X-DOS-Legal-Delivery-Id": DELIVERY_ID,
        "X-DOS-Legal-Signature": sigOld,
      },
      nowSeconds: NOW,
    });
    assert.equal(resOld.valid, false);
    assert.equal(resOld.code, "WEBHOOK_REPLAY_EXPIRED");
    assert.equal(resOld.reason, "timestamp_outside_tolerance");

    const futureTs = NOW + 301;
    const sigFuture = computeWebhookSignature(SECRET, futureTs, RAW_BODY);
    const resFuture = verifyWebhookSignature({
      secret: SECRET,
      rawBody: RAW_BODY,
      headers: {
        "X-DOS-Legal-Timestamp": String(futureTs),
        "X-DOS-Legal-Delivery-Id": DELIVERY_ID,
        "X-DOS-Legal-Signature": sigFuture,
      },
      nowSeconds: NOW,
    });
    assert.equal(resFuture.valid, false);
    assert.equal(resFuture.code, "WEBHOOK_REPLAY_EXPIRED");
  });

  it("rejects non-UUID delivery_id, short secrets, and duplicate headers", () => {
    const sig = computeWebhookSignature(SECRET, NOW, RAW_BODY);

    const badUuid = verifyWebhookSignature({
      secret: SECRET,
      rawBody: RAW_BODY,
      headers: {
        "X-DOS-Legal-Timestamp": String(NOW),
        "X-DOS-Legal-Delivery-Id": "not-a-uuid",
        "X-DOS-Legal-Signature": sig,
      },
      nowSeconds: NOW,
    });
    assert.equal(badUuid.valid, false);
    assert.equal(badUuid.reason, "invalid_delivery_id_uuid");

    const shortSecret = verifyWebhookSignature({
      secret: "too-short",
      rawBody: RAW_BODY,
      headers: {
        "X-DOS-Legal-Timestamp": String(NOW),
        "X-DOS-Legal-Delivery-Id": DELIVERY_ID,
        "X-DOS-Legal-Signature": sig,
      },
      nowSeconds: NOW,
    });
    assert.equal(shortSecret.valid, false);
    assert.equal(shortSecret.reason, "invalid_or_missing_secret");

    const dupHeader = verifyWebhookSignature({
      secret: SECRET,
      rawBody: RAW_BODY,
      headers: {
        "X-DOS-Legal-Timestamp": [String(NOW), String(NOW)],
        "X-DOS-Legal-Delivery-Id": DELIVERY_ID,
        "X-DOS-Legal-Signature": sig,
      },
      nowSeconds: NOW,
    });
    assert.equal(dupHeader.valid, false);
    assert.equal(dupHeader.code, "WEBHOOK_SIGNATURE_INVALID");

    assert.throws(
      () =>
        assertValidWebhookSignature({
          secret: SECRET,
          rawBody: RAW_BODY,
          headers: {
            "X-DOS-Legal-Timestamp": String(NOW),
            "X-DOS-Legal-Delivery-Id": DELIVERY_ID,
            "X-DOS-Legal-Signature": "v1=not-hex",
          },
          nowSeconds: NOW,
        }),
      WebhookVerificationError
    );
  });
});
