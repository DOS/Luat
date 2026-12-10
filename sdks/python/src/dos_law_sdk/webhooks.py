from __future__ import annotations

import hashlib
import hmac
import re
import time
from dataclasses import dataclass
from typing import Mapping

HEADER_TIMESTAMP = "X-DOS-Legal-Timestamp"
HEADER_DELIVERY_ID = "X-DOS-Legal-Delivery-Id"
HEADER_SIGNATURE = "X-DOS-Legal-Signature"

DEFAULT_TOLERANCE_SECONDS = 300  # ±5 minutes

_SIGNATURE_PREFIX = "v1="
_HEX_64_RE = re.compile(r"^[0-9a-f]{64}$")
_INT_RE = re.compile(r"^[0-9]+$")


class WebhookVerificationError(ValueError):
    def __init__(self, reason: str) -> None:
        super().__init__(f"Webhook signature verification failed: {reason}")
        self.reason = reason


@dataclass(frozen=True)
class WebhookVerificationResult:
    valid: bool
    delivery_id: str | None = None
    timestamp: int | None = None
    reason: str | None = None


def _get_header_ci(headers: Mapping[str, str], name: str) -> str | None:
    target = name.lower()
    for key, value in headers.items():
        if key.lower() == target:
            return value
    return None


def compute_webhook_signature(
    secret: str, timestamp: int | str, raw_body: bytes | str
) -> str:
    body_bytes = raw_body.encode("utf-8") if isinstance(raw_body, str) else raw_body
    message = f"{timestamp}.".encode("utf-8") + body_bytes
    digest = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
    return f"{_SIGNATURE_PREFIX}{digest}"


def verify_webhook_signature(
    secret: str,
    raw_body: bytes | str,
    headers: Mapping[str, str],
    *,
    tolerance_seconds: int = DEFAULT_TOLERANCE_SECONDS,
    now_seconds: int | None = None,
) -> WebhookVerificationResult:
    if not secret:
        return WebhookVerificationResult(valid=False, reason="missing_secret")

    raw_ts = (_get_header_ci(headers, HEADER_TIMESTAMP) or "").strip()
    delivery_id = (_get_header_ci(headers, HEADER_DELIVERY_ID) or "").strip()
    signature = (_get_header_ci(headers, HEADER_SIGNATURE) or "").strip()

    if not raw_ts:
        return WebhookVerificationResult(
            valid=False, reason="missing_timestamp_header"
        )
    if not delivery_id:
        return WebhookVerificationResult(
            valid=False, reason="missing_delivery_id_header"
        )
    if not signature:
        return WebhookVerificationResult(
            valid=False, reason="missing_signature_header"
        )

    if not _INT_RE.match(raw_ts):
        return WebhookVerificationResult(
            valid=False, reason="invalid_timestamp_format"
        )

    timestamp = int(raw_ts)
    now = int(time.time()) if now_seconds is None else now_seconds
    if abs(now - timestamp) > tolerance_seconds:
        return WebhookVerificationResult(
            valid=False,
            delivery_id=delivery_id,
            timestamp=timestamp,
            reason="timestamp_outside_tolerance",
        )

    if not signature.startswith(_SIGNATURE_PREFIX):
        return WebhookVerificationResult(
            valid=False,
            delivery_id=delivery_id,
            timestamp=timestamp,
            reason="invalid_signature_version",
        )

    provided_hex = signature[len(_SIGNATURE_PREFIX) :]
    if not _HEX_64_RE.match(provided_hex):
        return WebhookVerificationResult(
            valid=False,
            delivery_id=delivery_id,
            timestamp=timestamp,
            reason="invalid_signature_format",
        )

    expected = compute_webhook_signature(secret, timestamp, raw_body)
    if not hmac.compare_digest(expected, signature):
        return WebhookVerificationResult(
            valid=False,
            delivery_id=delivery_id,
            timestamp=timestamp,
            reason="signature_mismatch",
        )

    return WebhookVerificationResult(
        valid=True, delivery_id=delivery_id, timestamp=timestamp
    )


def assert_valid_webhook_signature(
    secret: str,
    raw_body: bytes | str,
    headers: Mapping[str, str],
    *,
    tolerance_seconds: int = DEFAULT_TOLERANCE_SECONDS,
    now_seconds: int | None = None,
) -> WebhookVerificationResult:
    result = verify_webhook_signature(
        secret=secret,
        raw_body=raw_body,
        headers=headers,
        tolerance_seconds=tolerance_seconds,
        now_seconds=now_seconds,
    )
    if not result.valid:
        raise WebhookVerificationError(result.reason or "invalid_signature")
    return result
