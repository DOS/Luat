from __future__ import annotations

import hashlib
import hmac
import re
import time
import uuid
from dataclasses import dataclass
from typing import Mapping, Sequence

from .types import WebhookErrorCode

HEADER_TIMESTAMP = "X-DOS-Legal-Timestamp"
HEADER_DELIVERY_ID = "X-DOS-Legal-Delivery-Id"
HEADER_SIGNATURE = "X-DOS-Legal-Signature"

DEFAULT_TOLERANCE_SECONDS = 300  # ±5 minutes
MIN_WEBHOOK_SECRET_LENGTH = 16

_SIGNATURE_PREFIX = "v1="
_HEX_64_RE = re.compile(r"^[0-9a-f]{64}$")
_INT_RE = re.compile(r"^[0-9]+$")
_UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    re.IGNORECASE,
)


class WebhookVerificationError(ValueError):
    def __init__(
        self,
        reason: str,
        code: WebhookErrorCode = "WEBHOOK_SIGNATURE_INVALID",
    ) -> None:
        super().__init__(f"Webhook signature verification failed ({code}): {reason}")
        self.reason = reason
        self.code = code


@dataclass(frozen=True)
class WebhookVerificationResult:
    valid: bool
    delivery_id: str | None = None
    timestamp: int | None = None
    code: WebhookErrorCode | None = None
    reason: str | None = None


@dataclass(frozen=True)
class SignedWebhookPayload:
    timestamp_sec: int
    delivery_id: str
    signature: str
    headers: dict[str, str]


def _get_single_header_ci(
    headers: Mapping[str, str | Sequence[str]], name: str
) -> tuple[bool, str | None]:
    target = name.lower()
    values: list[str] = []
    for key, value in headers.items():
        if key.lower() != target:
            continue
        if isinstance(value, str):
            values.append(value)
        else:
            values.extend(value)
    if len(values) > 1:
        return (False, None)
    return (True, values[0] if values else None)


def compute_webhook_signature(
    secret: str, timestamp: int | str, raw_body: bytes | str
) -> str:
    body_bytes = raw_body.encode("utf-8") if isinstance(raw_body, str) else raw_body
    message = f"{timestamp}.".encode("utf-8") + body_bytes
    digest = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
    return f"{_SIGNATURE_PREFIX}{digest}"


def sign_webhook_payload(
    secret: str,
    raw_body: bytes | str,
    *,
    timestamp_sec: int | None = None,
    delivery_id: str | None = None,
) -> SignedWebhookPayload:
    if not secret or len(secret) < MIN_WEBHOOK_SECRET_LENGTH:
        raise ValueError(
            f"Webhook signing secret must be at least {MIN_WEBHOOK_SECRET_LENGTH} characters."
        )
    ts = int(time.time()) if timestamp_sec is None else int(timestamp_sec)
    if ts <= 0:
        raise ValueError("Invalid webhook timestamp.")
    deliv = delivery_id if delivery_id is not None else str(uuid.uuid4())
    if not _UUID_RE.match(deliv):
        raise ValueError("Webhook delivery_id must be a valid UUID.")
    sig = compute_webhook_signature(secret, ts, raw_body)
    return SignedWebhookPayload(
        timestamp_sec=ts,
        delivery_id=deliv,
        signature=sig,
        headers={
            HEADER_TIMESTAMP: str(ts),
            HEADER_DELIVERY_ID: deliv,
            HEADER_SIGNATURE: sig,
        },
    )


def verify_webhook_signature(
    secret: str,
    raw_body: bytes | str,
    headers: Mapping[str, str | Sequence[str]],
    *,
    tolerance_seconds: int = DEFAULT_TOLERANCE_SECONDS,
    now_seconds: int | None = None,
) -> WebhookVerificationResult:
    if not secret or len(secret) < MIN_WEBHOOK_SECRET_LENGTH:
        return WebhookVerificationResult(
            valid=False,
            code="WEBHOOK_SIGNATURE_INVALID",
            reason="invalid_or_missing_secret",
        )

    ts_ok, raw_ts_val = _get_single_header_ci(headers, HEADER_TIMESTAMP)
    if not ts_ok:
        return WebhookVerificationResult(
            valid=False,
            code="WEBHOOK_SIGNATURE_INVALID",
            reason="duplicate_timestamp_header",
        )
    deliv_ok, deliv_val = _get_single_header_ci(headers, HEADER_DELIVERY_ID)
    if not deliv_ok:
        return WebhookVerificationResult(
            valid=False,
            code="WEBHOOK_SIGNATURE_INVALID",
            reason="duplicate_delivery_id_header",
        )
    sig_ok, sig_val = _get_single_header_ci(headers, HEADER_SIGNATURE)
    if not sig_ok:
        return WebhookVerificationResult(
            valid=False,
            code="WEBHOOK_SIGNATURE_INVALID",
            reason="duplicate_signature_header",
        )

    raw_ts = (raw_ts_val or "").strip()
    delivery_id = (deliv_val or "").strip()
    signature = (sig_val or "").strip()

    if not raw_ts:
        return WebhookVerificationResult(
            valid=False,
            code="WEBHOOK_SIGNATURE_INVALID",
            reason="missing_timestamp_header",
        )
    if not delivery_id:
        return WebhookVerificationResult(
            valid=False,
            code="WEBHOOK_SIGNATURE_INVALID",
            reason="missing_delivery_id_header",
        )
    if not _UUID_RE.match(delivery_id):
        return WebhookVerificationResult(
            valid=False,
            code="WEBHOOK_SIGNATURE_INVALID",
            reason="invalid_delivery_id_uuid",
        )
    if not signature:
        return WebhookVerificationResult(
            valid=False,
            code="WEBHOOK_SIGNATURE_INVALID",
            reason="missing_signature_header",
        )

    if not _INT_RE.match(raw_ts):
        return WebhookVerificationResult(
            valid=False,
            code="WEBHOOK_SIGNATURE_INVALID",
            reason="invalid_timestamp_format",
        )

    timestamp = int(raw_ts)
    if timestamp <= 0:
        return WebhookVerificationResult(
            valid=False,
            code="WEBHOOK_SIGNATURE_INVALID",
            reason="invalid_timestamp_value",
        )

    now = int(time.time()) if now_seconds is None else now_seconds
    if tolerance_seconds < 0:
        return WebhookVerificationResult(
            valid=False,
            delivery_id=delivery_id,
            timestamp=timestamp,
            code="WEBHOOK_SIGNATURE_INVALID",
            reason="invalid_tolerance_parameters",
        )

    if abs(now - timestamp) > tolerance_seconds:
        return WebhookVerificationResult(
            valid=False,
            delivery_id=delivery_id,
            timestamp=timestamp,
            code="WEBHOOK_REPLAY_EXPIRED",
            reason="timestamp_outside_tolerance",
        )

    if not signature.startswith(_SIGNATURE_PREFIX):
        return WebhookVerificationResult(
            valid=False,
            delivery_id=delivery_id,
            timestamp=timestamp,
            code="WEBHOOK_SIGNATURE_INVALID",
            reason="invalid_signature_version",
        )

    provided_hex = signature[len(_SIGNATURE_PREFIX) :]
    if not _HEX_64_RE.match(provided_hex):
        return WebhookVerificationResult(
            valid=False,
            delivery_id=delivery_id,
            timestamp=timestamp,
            code="WEBHOOK_SIGNATURE_INVALID",
            reason="invalid_signature_format",
        )

    expected = compute_webhook_signature(secret, timestamp, raw_body)
    if not hmac.compare_digest(expected, signature):
        return WebhookVerificationResult(
            valid=False,
            delivery_id=delivery_id,
            timestamp=timestamp,
            code="WEBHOOK_SIGNATURE_INVALID",
            reason="signature_mismatch",
        )

    return WebhookVerificationResult(
        valid=True, delivery_id=delivery_id, timestamp=timestamp
    )


def assert_valid_webhook_signature(
    secret: str,
    raw_body: bytes | str,
    headers: Mapping[str, str | Sequence[str]],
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
        raise WebhookVerificationError(
            result.reason or "invalid_signature",
            result.code or "WEBHOOK_SIGNATURE_INVALID",
        )
    return result
