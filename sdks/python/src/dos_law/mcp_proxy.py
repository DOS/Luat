from __future__ import annotations

import codecs
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import io
import json
import math
import re
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, BinaryIO, Callable, Iterable, Iterator, Mapping, TextIO

from .client import HttpResponse, HttpTransport
from .mcp import DEFAULT_MCP_URL, MCP_PROTOCOL_VERSION

DEFAULT_MCP_ENDPOINT = DEFAULT_MCP_URL
DEFAULT_API_KEY_ENV = "DOS_API_KEY"
DEFAULT_MCP_PROXY_TIMEOUT_MS = 30_000.0
DEFAULT_MCP_PROXY_MAX_CONCURRENCY = 8
_DEFAULT_MAX_CONTROL_CONCURRENCY = 4
_DEFAULT_MAX_PENDING_QUEUE_MULTIPLIER = 8

_LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
_BEARER_RE = re.compile(r"Bearer\s+[^\s\"',;]+", re.IGNORECASE)
_DOS_KEY_RE = re.compile(r"dos_sk_[A-Za-z0-9_.-]+")
_WHSEC_RE = re.compile(r"whsec_[A-Za-z0-9_.-]+")

JsonRpcId = str | int | float | None


def is_allowed_endpoint_url(raw_url: str) -> bool:
    """Validate that a target URL uses https:// or explicit loopback http://."""
    if not isinstance(raw_url, str) or not raw_url:
        return False
    if any(ch.isspace() for ch in raw_url):
        return False
    try:
        parsed = urllib.parse.urlparse(raw_url)
        port = parsed.port
    except ValueError:
        return False
    if port is not None and (port < 1 or port > 65535):
        return False
    if parsed.username is not None or parsed.password is not None:
        return False
    host = parsed.hostname
    if not host:
        return False
    scheme = parsed.scheme.lower()
    if scheme == "https":
        return True
    if scheme == "http" and host.lower() in _LOOPBACK_HOSTS:
        return True
    return False


def create_redactor(*secrets: str | None) -> Callable[[str], str]:
    """Build a string redactor for Bearer tokens, dos_sk_/whsec_ values, and explicit secrets."""
    literals = sorted(
        {
            candidate
            for value in secrets
            if isinstance(value, str) and value
            for candidate in (value, value.strip())
            if len(candidate) >= 6
        },
        key=len,
        reverse=True,
    )

    def redact(text: str) -> str:
        out = _BEARER_RE.sub("Bearer [REDACTED]", text)
        for literal in literals:
            out = out.replace(literal, "[REDACTED]")
        out = _DOS_KEY_RE.sub("dos_sk_[REDACTED]", out)
        out = _WHSEC_RE.sub("whsec_[REDACTED]", out)
        return out

    return redact


def redact_secrets(text: str, secret: str | None = None) -> str:
    """Redact Authorization Bearer tokens, dos_sk_/whsec_ patterns, and an optional secret."""
    redacted = create_redactor(secret)(text)
    if isinstance(secret, str):
        for candidate in sorted({secret, secret.strip()}, key=len, reverse=True):
            if 0 < len(candidate) < 6:
                redacted = redacted.replace(candidate, "[REDACTED]")
    return redacted


def redact_obj(value: Any, redact: Callable[[str], str]) -> Any:
    """Recursively redact strings inside JSON-serializable structures."""
    if isinstance(value, str):
        return redact(value)
    if isinstance(value, list):
        return [redact_obj(item, redact) for item in value]
    if isinstance(value, dict):
        return {k: redact_obj(v, redact) for k, v in value.items()}
    return value


def _sanitize_outgoing_message(message: Any, redact: Callable[[str], str]) -> Any:
    if isinstance(message, list):
        return [_sanitize_outgoing_entry(entry, redact) for entry in message]
    return _sanitize_outgoing_entry(message, redact)


def _sanitize_outgoing_entry(message: Any, redact: Callable[[str], str]) -> Any:
    if not isinstance(message, dict) or "error" not in message or message["error"] is None:
        return message
    return {
        **message,
        "error": redact_obj(message["error"], redact),
    }


def _drain_lines(buffer: str, flush: bool) -> tuple[list[str], str]:
    lines: list[str] = []
    start = 0
    i = 0
    n = len(buffer)

    while i < n:
        ch = buffer[i]
        if ch == "\n":
            lines.append(buffer[start:i])
            start = i + 1
        elif ch == "\r":
            if i + 1 < n:
                lines.append(buffer[start:i])
                if buffer[i + 1] == "\n":
                    i += 1
                start = i + 1
            elif flush:
                lines.append(buffer[start:i])
                start = i + 1
            else:
                break
        i += 1

    rest = buffer[start:]
    if flush and rest:
        lines.append(rest)
        return lines, ""
    return lines, rest


def _is_valid_jsonrpc_id(raw_id: Any) -> bool:
    if raw_id is None or isinstance(raw_id, str):
        return True
    if isinstance(raw_id, bool):
        return False
    if isinstance(raw_id, int):
        return True
    if isinstance(raw_id, float):
        return math.isfinite(raw_id)
    return False


def _is_jsonrpc_response_message(value: Any) -> bool:
    return (
        isinstance(value, dict)
        and not isinstance(value.get("method"), str)
        and ("result" in value or "error" in value)
    )


def _forward_upstream_message(
    message: Any,
    *,
    is_client_response_lane: bool,
    redact: Callable[[str], str],
    write_out: Callable[[str], None],
    write_err: Callable[[str], None],
) -> bool:
    """Write a sanitized upstream message (or batch) to stdout; return whether it was written.

    On the client-response lane, JSON-RPC responses go to stderr instead because
    their ids belong to the server and could collide with client request ids.
    """
    outgoing = _sanitize_outgoing_message(message, redact)
    if is_client_response_lane:
        ignored: Any = None
        if isinstance(outgoing, list):
            ignored = [e for e in outgoing if _is_jsonrpc_response_message(e)]
            outgoing = [e for e in outgoing if not _is_jsonrpc_response_message(e)]
        elif _is_jsonrpc_response_message(outgoing):
            ignored, outgoing = outgoing, []
        if ignored:
            write_err(
                "[mcp-proxy] Ignoring upstream JSON-RPC response to client response: "
                + json.dumps(ignored, ensure_ascii=True)
            )
            if not outgoing:
                return False
    write_out(json.dumps(outgoing, ensure_ascii=False))
    return True


def _try_extract_jsonrpc_error(
    raw_text: str, fallback_id: JsonRpcId, redact: Callable[[str], str]
) -> dict[str, Any] | None:
    if not raw_text.strip():
        return None
    try:
        parsed = json.loads(raw_text)
    except (ValueError, RecursionError):
        return None
    if not isinstance(parsed, dict):
        return None
    err = parsed.get("error")
    if (
        parsed.get("jsonrpc") == "2.0"
        and isinstance(err, dict)
        and isinstance(err.get("code"), (int, float))
        and not isinstance(err.get("code"), bool)
        and isinstance(err.get("message"), str)
    ):
        msg_id = parsed["id"] if "id" in parsed else fallback_id
        return {
            **parsed,
            "id": msg_id,
            "error": redact_obj(err, redact),
        }
    return None


def _extract_http_error_detail(raw_text: str, redact: Callable[[str], str]) -> str:
    trimmed = raw_text.strip()
    if not trimmed:
        return ""
    try:
        parsed = json.loads(trimmed)
        if isinstance(parsed, dict):
            nested_error = parsed.get("error")
            if isinstance(nested_error, dict) and isinstance(
                nested_error.get("message"), str
            ):
                return redact(nested_error["message"])
            if isinstance(parsed.get("message"), str):
                return redact(parsed["message"])
    except (ValueError, RecursionError):
        pass
    return redact(trimmed[:300])


def _ensure_utf8_stream(stream: Any) -> Any:
    if isinstance(stream, io.TextIOWrapper):
        encoding = (stream.encoding or "").lower().replace("_", "-")
        if encoding != "utf-8":
            stream.reconfigure(encoding="utf-8", errors="replace")
    return stream


def _make_line_writer(
    target: TextIO | Callable[[str], Any] | None,
    default_stream: TextIO,
    redact: Callable[[str], str] | None = None,
) -> Callable[[str], None]:
    transform = redact if redact is not None else (lambda s: s)
    if callable(target):

        def write_cb(line: str) -> None:
            target(transform(line))

        return write_cb

    stream = _ensure_utf8_stream(default_stream if target is None else target)

    def write_stream(line: str) -> None:
        stream.write(transform(line) + "\n")
        stream.flush()

    return write_stream


def _iter_input_lines(stream: TextIO | BinaryIO) -> Iterator[str]:
    decoder = codecs.getincrementaldecoder("utf-8")("replace")
    buf = ""

    if not isinstance(stream, io.TextIOBase) and hasattr(stream, "read1"):
        while True:
            chunk = stream.read1(8192)
            if not chunk:
                break
            buf += decoder.decode(chunk, False)
            lines, buf = _drain_lines(buf, False)
            yield from lines
    else:
        while True:
            chunk = stream.readline()
            if not chunk:
                break
            if isinstance(chunk, bytes):
                buf += decoder.decode(chunk, False)
            else:
                buf += chunk
            lines, buf = _drain_lines(buf, False)
            yield from lines

    buf += decoder.decode(b"", True)
    lines, _ = _drain_lines(buf, True)
    yield from lines


def _iter_http_chunks(resp: Any) -> Iterator[bytes]:
    read1 = getattr(resp, "read1", None)
    if callable(read1):
        while True:
            chunk = read1(8192)
            if not chunk:
                break
            yield chunk
    else:
        data = resp.read()
        if data:
            yield data


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: str,
        headers: Any,
        newurl: str,
    ) -> urllib.request.Request | None:
        resolved = urllib.parse.urljoin(req.full_url, newurl)
        if not is_allowed_endpoint_url(resolved):
            raise urllib.error.URLError(
                f"Blocked redirect to disallowed endpoint URL: {resolved}"
            )
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class _SseConsumer:
    def __init__(
        self,
        *,
        has_request_id: bool,
        request_id: JsonRpcId,
        write_out: Callable[[str], None],
        write_err: Callable[[str], None],
        emit_error: Callable[[JsonRpcId, int, str], None],
        redact: Callable[[str], str],
        is_client_response_lane: bool = False,
    ) -> None:
        self._has_request_id = has_request_id
        self._request_id = request_id
        self._write_out = write_out
        self._write_err = write_err
        self._emit_error = emit_error
        self._redact = redact
        self._is_client_response_lane = is_client_response_lane
        self._decoder = codecs.getincrementaldecoder("utf-8")("replace")
        self._sse_buffer = ""
        self._data_lines: list[str] = []
        self.emitted_count = 0

    def _flush_event(self) -> None:
        if not self._data_lines:
            return
        payload = "\n".join(self._data_lines).strip()
        self._data_lines.clear()
        if not payload or payload == "[DONE]":
            return
        try:
            parsed = json.loads(payload)
        except (ValueError, RecursionError) as exc:
            self._write_err(f"[mcp-proxy] Invalid JSON in SSE event: {exc}")
            return
        if _forward_upstream_message(
            parsed,
            is_client_response_lane=self._is_client_response_lane,
            redact=self._redact,
            write_out=self._write_out,
            write_err=self._write_err,
        ):
            self.emitted_count += 1

    def _handle_lines(self, lines: list[str]) -> None:
        for line in lines:
            if line == "":
                self._flush_event()
            elif line.startswith(":"):
                continue
            elif line.startswith("data:"):
                raw_val = line[5:]
                self._data_lines.append(
                    raw_val[1:] if raw_val.startswith(" ") else raw_val
                )

    def feed_bytes(self, chunk: bytes) -> None:
        self._sse_buffer += self._decoder.decode(chunk, False)
        lines, self._sse_buffer = _drain_lines(self._sse_buffer, False)
        self._handle_lines(lines)

    def finish(self) -> None:
        self._sse_buffer += self._decoder.decode(b"", True)
        lines, _ = _drain_lines(self._sse_buffer, True)
        self._handle_lines(lines)
        self._flush_event()
        if self._has_request_id and self.emitted_count == 0:
            self._emit_error(
                self._request_id,
                -32603,
                "Upstream MCP SSE stream ended without a valid JSON-RPC response.",
            )


def run_mcp_proxy(
    api_key: str,
    *,
    endpoint: str = DEFAULT_MCP_ENDPOINT,
    protocol_version: str = MCP_PROTOCOL_VERSION,
    timeout_ms: float = DEFAULT_MCP_PROXY_TIMEOUT_MS,
    max_concurrency: int = DEFAULT_MCP_PROXY_MAX_CONCURRENCY,
    stdin: TextIO | BinaryIO | None = None,
    stdout: TextIO | Callable[[str], Any] | None = None,
    stderr: TextIO | Callable[[str], Any] | None = None,
    transport: HttpTransport | None = None,
) -> None:
    """Bridge newline-delimited JSON-RPC 2.0 stdio streams to Streamable HTTP MCP 2025-03-26."""
    if not isinstance(api_key, str) or not api_key.strip():
        raise ValueError("mcp-proxy requires a non-empty API key.")
    if not is_allowed_endpoint_url(endpoint):
        raise ValueError(
            "Endpoint must use https:// or local loopback http://127.0.0.1 / http://localhost / http://[::1]."
        )
    if (
        isinstance(timeout_ms, bool)
        or not isinstance(timeout_ms, (int, float))
        or not math.isfinite(timeout_ms)
        or timeout_ms <= 0
    ):
        raise ValueError("timeout_ms must be a positive finite number.")
    if (
        isinstance(max_concurrency, bool)
        or not isinstance(max_concurrency, int)
        or max_concurrency < 1
    ):
        raise ValueError("max_concurrency must be a positive integer.")

    timeout_s = float(timeout_ms) / 1000.0
    redact = create_redactor(api_key)
    in_stream = _ensure_utf8_stream(sys.stdin if stdin is None else stdin)
    raw_write_out = _make_line_writer(stdout, sys.stdout)
    raw_write_err = _make_line_writer(stderr, sys.stderr, redact)
    out_lock = threading.Lock()
    err_lock = threading.Lock()
    session_lock = threading.Lock()
    opener = urllib.request.build_opener(_SafeRedirectHandler())

    session_id: str | None = None
    session_generation = 0

    def write_out(line: str) -> None:
        with out_lock:
            raw_write_out(line)

    def write_err(line: str) -> None:
        with err_lock:
            try:
                raw_write_err(line)
            except Exception:
                # Best-effort stderr logging so a broken stderr pipe never
                # suppresses JSON-RPC error responses on stdout.
                pass

    def reset_session() -> tuple[str | None, int]:
        nonlocal session_id, session_generation
        with session_lock:
            session_id = None
            session_generation += 1
            return None, session_generation

    def capture_session() -> tuple[str | None, int]:
        with session_lock:
            return session_id, session_generation

    def apply_session_from_response(
        status: int,
        returned_session: str,
        sent_session_id: str | None,
        sent_generation: int,
    ) -> None:
        nonlocal session_id, session_generation
        with session_lock:
            if status == 404:
                if (
                    sent_session_id is not None
                    and session_generation == sent_generation
                    and session_id == sent_session_id
                ):
                    session_id = None
                    session_generation += 1
                return
            if returned_session and session_generation == sent_generation:
                session_id = returned_session

    def emit_error(req_id: JsonRpcId, code: int, message: str) -> None:
        write_out(
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {
                        "code": code,
                        "message": redact(message),
                    },
                },
                ensure_ascii=True,
            )
        )

    def handle_http_response(
        status: int,
        lower_headers: dict[str, str],
        body_chunks: Iterable[bytes],
        *,
        has_request_id: bool,
        request_id: JsonRpcId,
        sent_session_id: str | None,
        sent_generation: int,
        is_client_response_lane: bool = False,
    ) -> None:
        returned_session = lower_headers.get("mcp-session-id", "").strip()
        apply_session_from_response(
            status, returned_session, sent_session_id, sent_generation
        )

        content_type = lower_headers.get("content-type", "").lower()

        if status < 200 or status >= 300:
            raw_text = b"".join(body_chunks).decode("utf-8", errors="replace")
            detail = _extract_http_error_detail(raw_text, redact)
            suffix = f": {detail}" if detail else ""
            write_err(f"[mcp-proxy] Upstream HTTP {status}{suffix}")
            if has_request_id:
                forwarded = _try_extract_jsonrpc_error(raw_text, request_id, redact)
                if forwarded is not None:
                    write_out(json.dumps(forwarded, ensure_ascii=False))
                else:
                    emit_error(
                        request_id, -32603, f"Upstream MCP HTTP {status}{suffix}"
                    )
            return

        if status in (202, 204):
            return

        if "text/event-stream" in content_type:
            consumer = _SseConsumer(
                has_request_id=has_request_id,
                request_id=request_id,
                write_out=write_out,
                write_err=write_err,
                emit_error=emit_error,
                redact=redact,
                is_client_response_lane=is_client_response_lane,
            )
            saw_bytes = False
            for chunk in body_chunks:
                if chunk:
                    saw_bytes = True
                    consumer.feed_bytes(chunk)
            if not saw_bytes:
                if has_request_id:
                    emit_error(
                        request_id,
                        -32603,
                        "Upstream MCP SSE response had an empty body.",
                    )
                return
            consumer.finish()
            return

        raw_text = b"".join(body_chunks).decode("utf-8", errors="replace")
        if not raw_text.strip():
            return
        try:
            json_body = json.loads(raw_text)
        except (ValueError, RecursionError) as exc:
            write_err(f"[mcp-proxy] Invalid JSON in upstream response: {exc}")
            if has_request_id:
                emit_error(
                    request_id,
                    -32603,
                    f"Invalid JSON in upstream response: {exc}",
                )
            return

        _forward_upstream_message(
            json_body,
            is_client_response_lane=is_client_response_lane,
            redact=redact,
            write_out=write_out,
            write_err=write_err,
        )

    def parse_line(
        raw_line: str,
    ) -> tuple[dict[str, Any], bool, JsonRpcId, bool, bool] | None:
        trimmed = raw_line.strip()
        if not trimmed:
            return None

        try:
            parsed = json.loads(trimmed)
        except (ValueError, RecursionError) as exc:
            write_err(f"[mcp-proxy] Invalid JSON input: {exc}")
            emit_error(None, -32700, "Parse error: invalid JSON input")
            return

        if not isinstance(parsed, dict):
            write_err("[mcp-proxy] Invalid JSON-RPC message: expected a JSON object")
            emit_error(None, -32600, "Invalid Request: expected a JSON-RPC object")
            return None

        has_own_id = "id" in parsed
        raw_id = parsed.get("id")
        if has_own_id and not _is_valid_jsonrpc_id(raw_id):
            write_err("[mcp-proxy] Invalid JSON-RPC id type")
            emit_error(
                None, -32600, "Invalid Request: id must be string, number, or null"
            )
            return None

        has_request_id = has_own_id
        request_id: JsonRpcId = raw_id if has_request_id else None
        method_val = parsed.get("method")
        has_method = isinstance(method_val, str) and len(method_val) > 0
        is_client_response = has_request_id and (
            "result" in parsed or "error" in parsed
        )

        if not has_method and not is_client_response:
            write_err("[mcp-proxy] Invalid JSON-RPC message: missing method")
            emit_error(request_id, -32600, "Invalid Request: missing method")
            return None

        return (
            parsed,
            has_request_id,
            request_id,
            method_val == "initialize",
            has_request_id and has_method,
        )

    def dispatch_request(
        parsed: dict[str, Any],
        *,
        has_request_id: bool,
        request_id: JsonRpcId,
        sent_session_id: str | None,
        sent_generation: int,
        is_client_response_lane: bool = False,
    ) -> None:
        headers: dict[str, str] = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "MCP-Protocol-Version": protocol_version,
        }
        if sent_session_id:
            headers["Mcp-Session-Id"] = sent_session_id

        try:
            payload_bytes = json.dumps(parsed, ensure_ascii=False).encode("utf-8")

            if transport is not None:
                resp: HttpResponse = transport(
                    "POST", endpoint, headers, payload_bytes, timeout_s
                )
                handle_http_response(
                    resp.status,
                    {k.lower(): v for k, v in resp.headers.items()},
                    (resp.body,) if resp.body else (),
                    has_request_id=has_request_id,
                    request_id=request_id,
                    sent_session_id=sent_session_id,
                    sent_generation=sent_generation,
                    is_client_response_lane=is_client_response_lane,
                )
                return

            req = urllib.request.Request(
                endpoint, data=payload_bytes, headers=headers, method="POST"
            )
            try:
                with opener.open(req, timeout=timeout_s) as resp:
                    handle_http_response(
                        resp.status,
                        {k.lower(): v for k, v in resp.headers.items()},
                        _iter_http_chunks(resp),
                        has_request_id=has_request_id,
                        request_id=request_id,
                        sent_session_id=sent_session_id,
                        sent_generation=sent_generation,
                        is_client_response_lane=is_client_response_lane,
                    )
            except urllib.error.HTTPError as exc:
                try:
                    err_status = exc.code
                    err_headers = {k.lower(): v for k, v in exc.headers.items()}
                    # Apply session reset before reading the body so an HTTP 404
                    # still drops the expired session if exc.read() fails.
                    apply_session_from_response(
                        err_status,
                        err_headers.get("mcp-session-id", "").strip(),
                        sent_session_id,
                        sent_generation,
                    )
                    err_body = exc.read()
                finally:
                    exc.close()
                handle_http_response(
                    err_status,
                    err_headers,
                    (err_body,) if err_body else (),
                    has_request_id=has_request_id,
                    request_id=request_id,
                    sent_session_id=sent_session_id,
                    sent_generation=sent_generation,
                    is_client_response_lane=is_client_response_lane,
                )
        except Exception as exc:
            write_err(f"[mcp-proxy] Upstream request failed: {exc}")
            if has_request_id:
                emit_error(request_id, -32603, f"Upstream request failed: {exc}")

    @dataclass
    class _PendingTask:
        parsed: dict[str, Any]
        has_request_id: bool
        request_id: JsonRpcId
        sent_session_id: str | None
        sent_generation: int
        is_client_request: bool

    def _same_cancel_id(candidate: JsonRpcId, target: Any) -> bool:
        if isinstance(target, bool) or isinstance(candidate, bool) or candidate is None:
            return False
        if isinstance(target, str):
            return isinstance(candidate, str) and candidate == target
        if isinstance(target, (int, float)) and isinstance(candidate, (int, float)):
            # Avoid math.isfinite() which raises OverflowError on huge ints.
            return candidate == target
        return False

    max_pending_queue = max(
        max_concurrency * _DEFAULT_MAX_PENDING_QUEUE_MULTIPLIER, 16
    )
    queue_lock = threading.Lock()
    pending_queue: deque[_PendingTask] = deque()
    active_count = 0
    control_sem = threading.BoundedSemaphore(
        _DEFAULT_MAX_CONTROL_CONCURRENCY + max_pending_queue
    )
    response_sem = threading.BoundedSemaphore(
        _DEFAULT_MAX_CONTROL_CONCURRENCY + max_pending_queue
    )

    def _run_ordinary_worker(first_task: _PendingTask) -> None:
        nonlocal active_count
        task: _PendingTask | None = first_task
        while task is not None:
            try:
                dispatch_request(
                    task.parsed,
                    has_request_id=task.has_request_id,
                    request_id=task.request_id,
                    sent_session_id=task.sent_session_id,
                    sent_generation=task.sent_generation,
                )
            except Exception:
                # Keep draining queued tasks and releasing the slot even if
                # write_out fails (e.g. broken stdout pipe).
                pass
            except BaseException:
                with queue_lock:
                    active_count -= 1
                raise
            with queue_lock:
                if pending_queue:
                    task = pending_queue.popleft()
                else:
                    active_count -= 1
                    task = None

    with (
        ThreadPoolExecutor(
            max_workers=max_concurrency, thread_name_prefix="dos-mcp-proxy"
        ) as executor,
        ThreadPoolExecutor(
            max_workers=_DEFAULT_MAX_CONTROL_CONCURRENCY,
            thread_name_prefix="dos-mcp-proxy-ctrl",
        ) as control_executor,
        ThreadPoolExecutor(
            max_workers=_DEFAULT_MAX_CONTROL_CONCURRENCY,
            thread_name_prefix="dos-mcp-proxy-resp",
        ) as response_executor,
    ):
        try:
            for line in _iter_input_lines(in_stream):
                parsed_line = parse_line(line)
                if parsed_line is None:
                    continue
                (
                    parsed,
                    has_request_id,
                    request_id,
                    is_initialize,
                    is_client_request,
                ) = parsed_line
                method_val = parsed.get("method")
                # Capture session state on the stdin reader thread in strict arrival
                # order so queued tasks cannot pick up a later initialize session.
                sent_session_id, sent_generation = (
                    reset_session() if is_initialize else capture_session()
                )
                # Run initialize and notifications/initialized inline to preserve
                # MCP lifecycle ordering and avoid blocking behind saturated slots.
                if is_initialize or method_val == "notifications/initialized":
                    dispatch_request(
                        parsed,
                        has_request_id=has_request_id,
                        request_id=request_id,
                        sent_session_id=sent_session_id,
                        sent_generation=sent_generation,
                    )
                    continue

                if method_val == "notifications/cancelled":
                    params = parsed.get("params")
                    cancel_id = (
                        params.get("requestId") if isinstance(params, dict) else None
                    )
                    dropped_queued = False
                    if cancel_id is not None:
                        with queue_lock:
                            kept: deque[_PendingTask] = deque()
                            for entry in pending_queue:
                                if entry.is_client_request and _same_cancel_id(
                                    entry.request_id, cancel_id
                                ):
                                    dropped_queued = True
                                else:
                                    kept.append(entry)
                            if dropped_queued:
                                pending_queue = kept
                    if dropped_queued:
                        continue

                    if not control_sem.acquire(blocking=False):
                        write_err(
                            "[mcp-proxy] Control queue full; dropping excess cancellation"
                        )
                        continue

                    def _run_control(
                        p: dict[str, Any] = parsed,
                        has_id: bool = has_request_id,
                        req_id: JsonRpcId = request_id,
                        sid: str | None = sent_session_id,
                        sgen: int = sent_generation,
                    ) -> None:
                        try:
                            dispatch_request(
                                p,
                                has_request_id=has_id,
                                request_id=req_id,
                                sent_session_id=sid,
                                sent_generation=sgen,
                            )
                        finally:
                            control_sem.release()

                    try:
                        control_executor.submit(_run_control)
                    except BaseException:
                        control_sem.release()
                        raise
                    continue

                # Route client responses (replying to server-initiated requests)
                # on a dedicated lane with no stdout reply emission so they never
                # stall cancellations or emit colliding errors in the server id space.
                if has_request_id and not is_client_request:
                    if not response_sem.acquire(blocking=False):
                        write_err(
                            "[mcp-proxy] Client response queue full; dropping excess response"
                        )
                        continue

                    def _run_client_response(
                        p: dict[str, Any] = parsed,
                        sid: str | None = sent_session_id,
                        sgen: int = sent_generation,
                    ) -> None:
                        try:
                            dispatch_request(
                                p,
                                has_request_id=False,
                                request_id=None,
                                sent_session_id=sid,
                                sent_generation=sgen,
                                is_client_response_lane=True,
                            )
                        finally:
                            response_sem.release()

                    try:
                        response_executor.submit(_run_client_response)
                    except BaseException:
                        response_sem.release()
                        raise
                    continue

                task = _PendingTask(
                    parsed=parsed,
                    has_request_id=has_request_id,
                    request_id=request_id,
                    sent_session_id=sent_session_id,
                    sent_generation=sent_generation,
                    is_client_request=is_client_request,
                )
                submit_now = False
                queue_full = False
                with queue_lock:
                    if active_count < max_concurrency:
                        active_count += 1
                        submit_now = True
                    elif len(pending_queue) >= max_pending_queue:
                        queue_full = True
                    else:
                        pending_queue.append(task)

                if queue_full:
                    # Never block the stdin reader so cancellations and initialize
                    # are always ingested even under overload.
                    write_err("[mcp-proxy] Pending queue full; rejecting excess request")
                    if is_client_request:
                        emit_error(
                            request_id,
                            -32000,
                            "Upstream MCP proxy pending queue is full; retry later.",
                        )
                    continue

                if submit_now:
                    try:
                        executor.submit(_run_ordinary_worker, task)
                    except BaseException:
                        with queue_lock:
                            active_count -= 1
                        raise
        except BaseException:
            # Discard queued requests on reader interruption (e.g. Ctrl-C)
            # instead of starting new upstream calls while shutting down.
            with queue_lock:
                pending_queue.clear()
            raise
