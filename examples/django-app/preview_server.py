"""Runnable zero-dependency preview HTTP server for the DOS Legal Django 5 starter.

Run directly from the repository root with Python 3.11+ stdlib only::

    DOS_API_KEY=dos_sk_replace_me \\
    DOS_LAW_BASE_URL=https://api.dos.ai/v1/law \\
    DOS_LAW_WEBHOOK_SECRET=replace_me_min_16_chars \\
    python3 -B examples/django-app/preview_server.py

Binds strictly to ``127.0.0.1`` and forwards all requests to
``law_portal_core.handle_request`` without exposing server-side secrets.
"""

from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import sys
import urllib.parse

_THIS_DIR = Path(__file__).resolve().parent
if str(_THIS_DIR) not in sys.path:
    sys.path.insert(0, str(_THIS_DIR))

from law_portal_core import (  # noqa: E402
    DEFAULT_MAX_WEBHOOK_BYTES,
    LawPortalConfig,
    handle_request,
)


def create_preview_server(
    config: LawPortalConfig,
    *,
    host: str = "127.0.0.1",
    port: int = 8000,
) -> ThreadingHTTPServer:
    """Create a loopback ``ThreadingHTTPServer`` backed by ``law_portal_core.handle_request``."""

    class _PortalRequestHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def _dispatch(self, method: str) -> None:
            parsed = urllib.parse.urlsplit(self.path)
            raw_len = self.headers.get("Content-Length")
            body = b""
            if raw_len is not None:
                try:
                    content_length = int(raw_len.strip())
                except ValueError:
                    self._send_simple(400, b'{"ok":false,"error":{"code":"INVALID_CONTENT_LENGTH"}}')
                    return
                if content_length < 0:
                    self._send_simple(400, b'{"ok":false,"error":{"code":"INVALID_CONTENT_LENGTH"}}')
                    return
                max_bytes = max(config.max_webhook_bytes, DEFAULT_MAX_WEBHOOK_BYTES)
                if content_length > max_bytes:
                    self._send_simple(
                        413,
                        b'{"ok":false,"error":{"code":"PAYLOAD_TOO_LARGE","message":"Request body exceeds 1 MiB limit."}}',
                    )
                    return
                body = self.rfile.read(content_length) if content_length > 0 else b""

            # Collect headers preserving duplicate header detection for webhook verification.
            header_map: dict[str, list[str]] = {}
            for key, val in self.headers.items():
                header_map.setdefault(key, []).append(val)
            normalized_headers = {
                k: vals[0] if len(vals) == 1 else vals
                for k, vals in header_map.items()
            }

            dispatched = handle_request(
                method=method,
                path=parsed.path,
                query=parsed.query,
                headers=normalized_headers,
                body=body,
                config=config,
            )
            self.send_response(dispatched.status)
            for h_key, h_val in dispatched.headers.items():
                self.send_header(h_key, h_val)
            self.send_header("Content-Length", str(len(dispatched.body)))
            self.end_headers()
            self.wfile.write(dispatched.body)

        def _send_simple(self, status: int, body: bytes) -> None:
            self.close_connection = True
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
            self.send_header("Connection", "close")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:  # noqa: N802
            self._dispatch("GET")

        def do_POST(self) -> None:  # noqa: N802
            self._dispatch("POST")

        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            # Silence default stderr access logs during tests; override if needed.
            if os.environ.get("DOS_PREVIEW_VERBOSE") == "1":
                super().log_message(format, *args)

    return ThreadingHTTPServer((host, port), _PortalRequestHandler)


def main() -> None:
    port = int(os.environ.get("PORT", "8000"))
    config = LawPortalConfig.from_env()
    server = create_preview_server(config, host="127.0.0.1", port=port)
    actual_port = server.server_address[1]
    print(
        f"DOS Legal Django 5 starter preview listening on http://127.0.0.1:{actual_port} "
        f"(upstream: {config.base_url})"
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
