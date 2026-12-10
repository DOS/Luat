import json
import unittest

from dos_law_sdk import (
    WebhookVerificationError,
    assert_valid_webhook_signature,
    compute_webhook_signature,
    sign_webhook_payload,
    verify_webhook_signature,
)

SECRET = "whsec_test_secret_high_entropy_1234567890"
NOW = 1_765_000_000
DELIVERY_ID = "01950000-0000-7000-8000-000000000002"
RAW_BODY = json.dumps(
    {
        "event_type": "legal.obligation.impacted",
        "delivery_id": DELIVERY_ID,
        "occurred_at": "2026-12-10T02:00:00Z",
        "doc_uri": "vn/nd/2020/123-nd-cp",
        "domains": ["tax"],
        "effective_from": "2026-07-01",
        "affected_entity_profiles": ["sme"],
        "gold_verified": True,
    }
)


class WebhookVerificationTests(unittest.TestCase):
    def test_signs_and_verifies_str_and_bytes(self) -> None:
        signed = sign_webhook_payload(
            SECRET, RAW_BODY, timestamp_sec=NOW, delivery_id=DELIVERY_ID
        )
        res_str = verify_webhook_signature(
            SECRET, RAW_BODY, signed.headers, now_seconds=NOW + 15
        )
        self.assertTrue(res_str.valid)
        self.assertEqual(res_str.delivery_id, DELIVERY_ID)
        self.assertEqual(res_str.timestamp, NOW)

        res_bytes = verify_webhook_signature(
            SECRET,
            RAW_BODY.encode("utf-8"),
            {k.lower(): v for k, v in signed.headers.items()},
            now_seconds=NOW - 15,
        )
        self.assertTrue(res_bytes.valid)

    def test_rejects_tampered_payload(self) -> None:
        sig = compute_webhook_signature(SECRET, NOW, RAW_BODY)
        res = verify_webhook_signature(
            SECRET,
            RAW_BODY + " ",
            {
                "X-DOS-Legal-Timestamp": str(NOW),
                "X-DOS-Legal-Delivery-Id": DELIVERY_ID,
                "X-DOS-Legal-Signature": sig,
            },
            now_seconds=NOW,
        )
        self.assertFalse(res.valid)
        self.assertEqual(res.code, "WEBHOOK_SIGNATURE_INVALID")
        self.assertEqual(res.reason, "signature_mismatch")

    def test_rejects_timestamp_outside_tolerance(self) -> None:
        old_ts = NOW - 301
        sig = compute_webhook_signature(SECRET, old_ts, RAW_BODY)
        res = verify_webhook_signature(
            SECRET,
            RAW_BODY,
            {
                "X-DOS-Legal-Timestamp": str(old_ts),
                "X-DOS-Legal-Delivery-Id": DELIVERY_ID,
                "X-DOS-Legal-Signature": sig,
            },
            now_seconds=NOW,
        )
        self.assertFalse(res.valid)
        self.assertEqual(res.code, "WEBHOOK_REPLAY_EXPIRED")
        self.assertEqual(res.reason, "timestamp_outside_tolerance")

    def test_rejects_non_uuid_short_secret_and_duplicate_headers(self) -> None:
        sig = compute_webhook_signature(SECRET, NOW, RAW_BODY)

        bad_uuid = verify_webhook_signature(
            SECRET,
            RAW_BODY,
            {
                "X-DOS-Legal-Timestamp": str(NOW),
                "X-DOS-Legal-Delivery-Id": "not-a-uuid",
                "X-DOS-Legal-Signature": sig,
            },
            now_seconds=NOW,
        )
        self.assertFalse(bad_uuid.valid)
        self.assertEqual(bad_uuid.reason, "invalid_delivery_id_uuid")

        short_secret = verify_webhook_signature(
            "short",
            RAW_BODY,
            {
                "X-DOS-Legal-Timestamp": str(NOW),
                "X-DOS-Legal-Delivery-Id": DELIVERY_ID,
                "X-DOS-Legal-Signature": sig,
            },
            now_seconds=NOW,
        )
        self.assertFalse(short_secret.valid)
        self.assertEqual(short_secret.reason, "invalid_or_missing_secret")

        dup_hdr = verify_webhook_signature(
            SECRET,
            RAW_BODY,
            {
                "X-DOS-Legal-Timestamp": [str(NOW), str(NOW)],
                "X-DOS-Legal-Delivery-Id": DELIVERY_ID,
                "X-DOS-Legal-Signature": sig,
            },
            now_seconds=NOW,
        )
        self.assertFalse(dup_hdr.valid)
        self.assertEqual(dup_hdr.code, "WEBHOOK_SIGNATURE_INVALID")

    def test_assert_raises_on_invalid_signature(self) -> None:
        with self.assertRaises(WebhookVerificationError) as ctx:
            assert_valid_webhook_signature(
                SECRET,
                RAW_BODY,
                {
                    "X-DOS-Legal-Timestamp": str(NOW),
                    "X-DOS-Legal-Delivery-Id": DELIVERY_ID,
                    "X-DOS-Legal-Signature": "v1=not-hex",
                },
                now_seconds=NOW,
            )
        self.assertEqual(ctx.exception.code, "WEBHOOK_SIGNATURE_INVALID")


if __name__ == "__main__":
    unittest.main()
