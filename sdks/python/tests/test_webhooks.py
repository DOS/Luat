import json
import unittest

from dos_law_sdk import (
    WebhookVerificationError,
    assert_valid_webhook_signature,
    compute_webhook_signature,
    verify_webhook_signature,
)

SECRET = "whsec_test_secret_high_entropy_1234567890"
NOW = 1_765_000_000
RAW_BODY = json.dumps(
    {
        "event_id": "01950000-0000-7000-8000-000000000001",
        "event_type": "legal.obligation.impacted",
        "occurred_at": "2026-12-10T02:00:00Z",
        "delivery_id": "01950000-0000-7000-8000-000000000002",
        "data": {"domains": ["tax"], "gold_verified": True},
    }
)


class WebhookVerificationTests(unittest.TestCase):
    def test_accepts_valid_signature_str_and_bytes(self) -> None:
        sig = compute_webhook_signature(SECRET, NOW, RAW_BODY)
        headers = {
            "X-DOS-Legal-Timestamp": str(NOW),
            "X-DOS-Legal-Delivery-Id": "01950000-0000-7000-8000-000000000002",
            "X-DOS-Legal-Signature": sig,
        }
        res_str = verify_webhook_signature(
            SECRET, RAW_BODY, headers, now_seconds=NOW + 15
        )
        self.assertTrue(res_str.valid)
        self.assertEqual(res_str.delivery_id, "01950000-0000-7000-8000-000000000002")
        self.assertEqual(res_str.timestamp, NOW)

        res_bytes = verify_webhook_signature(
            SECRET,
            RAW_BODY.encode("utf-8"),
            {k.lower(): v for k, v in headers.items()},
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
                "X-DOS-Legal-Delivery-Id": "del-1",
                "X-DOS-Legal-Signature": sig,
            },
            now_seconds=NOW,
        )
        self.assertFalse(res.valid)
        self.assertEqual(res.reason, "signature_mismatch")

    def test_rejects_timestamp_outside_tolerance(self) -> None:
        old_ts = NOW - 301
        sig = compute_webhook_signature(SECRET, old_ts, RAW_BODY)
        res = verify_webhook_signature(
            SECRET,
            RAW_BODY,
            {
                "X-DOS-Legal-Timestamp": str(old_ts),
                "X-DOS-Legal-Delivery-Id": "del-old",
                "X-DOS-Legal-Signature": sig,
            },
            now_seconds=NOW,
        )
        self.assertFalse(res.valid)
        self.assertEqual(res.reason, "timestamp_outside_tolerance")

    def test_assert_raises_on_invalid_signature(self) -> None:
        with self.assertRaises(WebhookVerificationError):
            assert_valid_webhook_signature(
                SECRET,
                RAW_BODY,
                {
                    "X-DOS-Legal-Timestamp": str(NOW),
                    "X-DOS-Legal-Delivery-Id": "del-1",
                    "X-DOS-Legal-Signature": "v1=not-hex",
                },
                now_seconds=NOW,
            )


if __name__ == "__main__":
    unittest.main()
