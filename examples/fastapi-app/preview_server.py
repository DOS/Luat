"""Zero-dependency local HTTP preview server for the FastAPI starter core.

Run directly from the repository root without installing third-party packages:

    python3 -B examples/fastapi-app/preview_server.py

Or with custom environment variables:

    DOS_API_KEY=dos_sk_... PORT=8000 python3 -B examples/fastapi-app/preview_server.py
"""

from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import sys
import urllib.parse

_THIS_DIR = Path(__file__).resolve().parent
if str(_THIS_DIR) not in sys.path:
    sys.path.insert(0, str(_THIS_DIR))

from app_core import AppConfig, handle_request  # noqa: E402


def _collect_headers(raw_headers) -> dict[str, str | list[str]]:
    """Collect HTTP headers while preserving duplicates for strict webhook checks."""
    collected: dict[str, str | list[str]] = {}
    for key, value in raw_headers.items():
        lowered = key.lower()
        if lowered in collected:
            existing = collected[lowered]
            if isinstance(existing, list):
                existing.append(value)
            else:
                collected[lowered] = [existing, value]
        else:
            collected[lowered] = value
    return collected


def create_server(
    config: AppConfig,
    *,
    host: str = "127.0.0.1",
    port: int = 8000,
    quiet: bool = False,
) -> ThreadingHTTPServer:
    """Create a stdlib ``ThreadingHTTPServer`` backed by ``app_core.handle_request``."""

    class _PreviewHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def _dispatch(self, method: str) -> None:
            parsed = urllib.parse.urlsplit(self.path)
            if self.headers.get("Transfer-Encoding"):
                self._write_raw_json(
                    411,
                    {
                        "ok": False,
                        "error": {
                            "code": "LENGTH_REQUIRED",
                            "message": "Transfer-Encoding is not supported; send a fixed Content-Length.",
                        },
                    },
                )
                return
            raw_len = self.headers.get("Content-Length")
            body = b""
            max_limit = (
                config.max_webhook_bytes
                if parsed.path.rstrip("/") == "/api/law/webhooks/legal-watch"
                else config.max_request_bytes
            )

            if raw_len is not None:
                try:
                    content_length = int(raw_len.strip())
                except ValueError:
                    self._write_raw_json(
                        400,
                        {
                            "ok": False,
                            "error": {
                                "code": "INVALID_CONTENT_LENGTH",
                                "message": "Invalid Content-Length header.",
                            },
                        },
                    )
                    return
                if content_length < 0:
                    self._write_raw_json(
                        400,
                        {
                            "ok": False,
                            "error": {
                                "code": "INVALID_CONTENT_LENGTH",
                                "message": "Content-Length must be non-negative.",
                            },
                        },
                    )
                    return
                if content_length > max_limit:
                    self._write_raw_json(
                        413,
                        {
                            "ok": False,
                            "error": {
                                "code": "PAYLOAD_TOO_LARGE",
                                "message": f"Request body exceeds maximum allowed size of {max_limit} bytes.",
                            },
                        },
                    )
                    return
                if content_length > 0:
                    body = self.rfile.read(content_length)

            headers = _collect_headers(self.headers)
            resp = handle_request(
                method,
                parsed.path,
                parsed.query,
                headers,
                body,
                config,
            )
            self.send_response(resp.status)
            for k, v in resp.headers.items():
                self.send_header(k, v)
            self.send_header("Content-Length", str(len(resp.body)))
            self.end_headers()
            self.wfile.write(resp.body)

        def _write_raw_json(self, status: int, payload: dict) -> None:
            self.close_connection = True
            encoded = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

        def do_GET(self) -> None:  # noqa: N802
            self._dispatch("GET")

        def do_POST(self) -> None:  # noqa: N802
            self._dispatch("POST")

        def log_message(self, format: str, *args) -> None:  # noqa: A002
            if not quiet:
                super().log_message(format, *args)

    return ThreadingHTTPServer((host, port), _PreviewHandler)


def main() -> None:
    port_raw = os.environ.get("PORT", "8000").strip()
    port = int(port_raw) if port_raw.isdigit() else 8000
    config = AppConfig.from_env()
    server = create_server(config, host="127.0.0.1", port=port)
    print(f"DOS Legal Core preview server listening on http://127.0.0.1:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
