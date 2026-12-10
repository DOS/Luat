import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertValidWebhookSignature,
  computeWebhookSignature,
  verifyWebhookSignature,
  WebhookVerificationError,
} from "../src/webhooks.js";

const SECRET = "whsec_test_secret_high_entropy_1234567890";
const NOW = 1_765_000_000;
const RAW_BODY = JSON.stringify({
  event_id: "01950000-0000-7000-8000-000000000001",
  event_type: "legal.obligation.impacted",
  occurred_at: "2026-12-10T02:00:00Z",
  delivery_id: "01950000-0000-7000-8000-000000000002",
  data: { domains: ["tax"], gold_verified: true },
});

describe("verifyWebhookSignature", () => {
  it("accepts a valid v1 HMAC-SHA256 signature with string and Buffer bodies", () => {
    const sig = computeWebhookSignature(SECRET, NOW, RAW_BODY);
    const headers = {
      "X-DOS-Legal-Timestamp": String(NOW),
      "X-DOS-Legal-Delivery-Id": "01950000-0000-7000-8000-000000000002",
      "X-DOS-Legal-Signature": sig,
    };

    const resStr = verifyWebhookSignature({
      secret: SECRET,
      rawBody: RAW_BODY,
      headers,
      nowSeconds: NOW + 10,
    });
    assert.equal(resStr.valid, true);
    assert.equal(resStr.deliveryId, "01950000-0000-7000-8000-000000000002");
    assert.equal(resStr.timestamp, NOW);

    const resBuf = verifyWebhookSignature({
      secret: SECRET,
      rawBody: Buffer.from(RAW_BODY, "utf8"),
      headers: new Headers(headers),
      nowSeconds: NOW - 10,
    });
    assert.equal(resBuf.valid, true);
  });

  it("rejects tampered payloads", () => {
    const sig = computeWebhookSignature(SECRET, NOW, RAW_BODY);
    const res = verifyWebhookSignature({
      secret: SECRET,
      rawBody: `${RAW_BODY} `,
      headers: {
        "x-dos-legal-timestamp": String(NOW),
        "x-dos-legal-delivery-id": "del-1",
        "x-dos-legal-signature": sig,
      },
      nowSeconds: NOW,
    });
    assert.equal(res.valid, false);
    assert.equal(res.reason, "signature_mismatch");
  });

  it("rejects timestamps outside the ±5-minute replay window", () => {
    const oldTs = NOW - 301;
    const sigOld = computeWebhookSignature(SECRET, oldTs, RAW_BODY);
    const resOld = verifyWebhookSignature({
      secret: SECRET,
      rawBody: RAW_BODY,
      headers: {
        "X-DOS-Legal-Timestamp": String(oldTs),
        "X-DOS-Legal-Delivery-Id": "del-old",
        "X-DOS-Legal-Signature": sigOld,
      },
      nowSeconds: NOW,
    });
    assert.equal(resOld.valid, false);
    assert.equal(resOld.reason, "timestamp_outside_tolerance");

    const futureTs = NOW + 301;
    const sigFuture = computeWebhookSignature(SECRET, futureTs, RAW_BODY);
    const resFuture = verifyWebhookSignature({
      secret: SECRET,
      rawBody: RAW_BODY,
      headers: {
        "X-DOS-Legal-Timestamp": String(futureTs),
        "X-DOS-Legal-Delivery-Id": "del-future",
        "X-DOS-Legal-Signature": sigFuture,
      },
      nowSeconds: NOW,
    });
    assert.equal(resFuture.valid, false);
    assert.equal(resFuture.reason, "timestamp_outside_tolerance");
  });

  it("rejects missing headers and malformed signatures", () => {
    const missing = verifyWebhookSignature({
      secret: SECRET,
      rawBody: RAW_BODY,
      headers: {},
      nowSeconds: NOW,
    });
    assert.equal(missing.valid, false);
    assert.equal(missing.reason, "missing_timestamp_header");

    const badVersion = verifyWebhookSignature({
      secret: SECRET,
      rawBody: RAW_BODY,
      headers: {
        "X-DOS-Legal-Timestamp": String(NOW),
        "X-DOS-Legal-Delivery-Id": "del-1",
        "X-DOS-Legal-Signature": "v2=deadbeef",
      },
      nowSeconds: NOW,
    });
    assert.equal(badVersion.valid, false);
    assert.equal(badVersion.reason, "invalid_signature_version");

    assert.throws(
      () =>
        assertValidWebhookSignature({
          secret: SECRET,
          rawBody: RAW_BODY,
          headers: {
            "X-DOS-Legal-Timestamp": String(NOW),
            "X-DOS-Legal-Delivery-Id": "del-1",
            "X-DOS-Legal-Signature": "v1=not-hex",
          },
          nowSeconds: NOW,
        }),
      WebhookVerificationError
    );
  });
});
