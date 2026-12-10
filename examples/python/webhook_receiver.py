"""Zero-dependency Legal Watch HMAC-SHA256 webhook receiver using dos-law-sdk."""

from __future__ import annotations

import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any, Mapping, Sequence

from dos_law_sdk import (
    WebhookVerificationError,
    assert_valid_webhook_signature,
)

MAX_BODY_BYTES = 1024 * 1024  # 1 MiB hard cap


def handle_webhook_request(
    secret: str,
    raw_body: bytes,
    headers: Mapping[str, str | Sequence[str]],
    *,
    seen_delivery_ids: set[str] | None = None,
    now_seconds: int | None = None,
) -> tuple[int, dict[str, Any]]:
    """Verify, deduplicate, and dispatch a Legal Watch webhook request."""
    if len(raw_body) > MAX_BODY_BYTES:
        return 413, {"error": "payload_too_large"}

    try:
        verified = assert_valid_webhook_signature(
            secret=secret,
            raw_body=raw_body,
            headers=headers,
            now_seconds=now_seconds,
        )
    except WebhookVerificationError as exc:
        return 401, {"error": exc.code}

    delivery_id = verified.delivery_id or ""
    if seen_delivery_ids is not None and delivery_id in seen_delivery_ids:
        return 200, {"status": "duplicate", "delivery_id": delivery_id}

    try:
        event = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return 400, {"error": "invalid_json"}

    event_type = event.get("event_type") if isinstance(event, dict) else None
    if not isinstance(event_type, str):
        return 400, {"error": "missing_event_type"}

    if seen_delivery_ids is not None:
        seen_delivery_ids.add(delivery_id)

    return 200, {
        "status": "processed",
        "delivery_id": delivery_id,
        "event_type": event_type,
    }


def make_http_handler(secret: str) -> type[BaseHTTPRequestHandler]:
    seen_ids: set[str] = set()

    class WebhookHandler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:  # noqa: N802
            raw_len = self.headers.get("Content-Length")
            if raw_len is None or not raw_len.strip().isdigit():
                self._send_json(400, {"error": "invalid_content_length"})
                return
            content_length = int(raw_len.strip())
            if content_length < 0:
                self._send_json(400, {"error": "invalid_content_length"})
                return
            if content_length > MAX_BODY_BYTES:
                self._send_json(413, {"error": "payload_too_large"})
                return
            raw_body = self.rfile.read(content_length)

            # Preserve duplicate security headers so verify_webhook_signature can reject them.
            header_map: dict[str, str | list[str]] = {}
            for key in set(self.headers.keys()):
                values = self.headers.get_all(key) or []
                header_map[key] = values[0] if len(values) == 1 else list(values)

            status, payload = handle_webhook_request(
                secret=secret,
                raw_body=raw_body,
                headers=header_map,
                seen_delivery_ids=seen_ids,
            )
            self._send_json(status, payload)

        def _send_json(self, status: int, body: dict[str, Any]) -> None:
            encoded = json.dumps(body).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

    return WebhookHandler


def main() -> None:
    secret = os.environ.get("DOS_LEGAL_WEBHOOK_SECRET", "")
    if len(secret) < 16:
        raise RuntimeError(
            "Set DOS_LEGAL_WEBHOOK_SECRET (>= 16 chars) before starting the receiver."
        )
    port = int(os.environ.get("PORT", "8787"))
    server = HTTPServer(("127.0.0.1", port), make_http_handler(secret))
    print(f"DOS Legal Watch receiver listening on http://127.0.0.1:{port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
