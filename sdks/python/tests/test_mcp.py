import json
import threading
import unittest
from typing import Any, Mapping

from dos_law import (
    MCP_PROTOCOL_VERSION,
    DosLawMcpClient,
    DosLawMcpError,
    HttpResponse,
)


class DosLawMcpClientTests(unittest.TestCase):
    def test_completes_mcp_handshake_with_notification_and_ping(self) -> None:
        requests: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            requests.append({"url": url, "headers": dict(headers), "body": payload})
            if payload["method"] == "initialize":
                return HttpResponse(
                    status=200,
                    headers={
                        "content-type": "application/json",
                        "mcp-session-id": "sess-001",
                    },
                    body=json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": payload["id"],
                            "result": {"protocolVersion": MCP_PROTOCOL_VERSION},
                        }
                    ).encode("utf-8"),
                )
            if payload["method"] == "notifications/initialized":
                return HttpResponse(status=202, headers={}, body=b"")
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": payload["id"], "result": {}}
                ).encode("utf-8"),
            )

        mcp = DosLawMcpClient("dos_sk_test_key", transport=transport)
        info = mcp.initialize()
        pong = mcp.ping()
        self.assertEqual(info["protocolVersion"], MCP_PROTOCOL_VERSION)
        self.assertEqual(pong, {})
        self.assertEqual(len(requests), 3)
        self.assertEqual(requests[0]["url"], "https://api.dos.ai/mcp/law")
        self.assertEqual(
            requests[0]["body"]["params"]["clientInfo"],
            {"name": "dos-law", "version": "0.56.0"},
        )
        self.assertEqual(requests[1]["body"]["method"], "notifications/initialized")
        self.assertNotIn("id", requests[1]["body"])
        self.assertEqual(requests[1]["headers"]["Mcp-Session-Id"], "sess-001")
        self.assertEqual(requests[2]["body"]["method"], "ping")

    def test_parses_sse_stream_response(self) -> None:
        sse = (
            "event: message\n"
            'data: {"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"search_laws"}]}}\n\n'
        ).encode("utf-8")

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return HttpResponse(
                status=200,
                headers={"content-type": "text/event-stream"},
                body=sse,
            )

        mcp = DosLawMcpClient("dos_sk_test_key", transport=transport)
        res = mcp.list_tools()
        self.assertEqual(res["tools"][0]["name"], "search_laws")

    def test_raises_mcp_error_on_http_400_jsonrpc_error(self) -> None:
        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return HttpResponse(
                status=400,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": 1,
                        "error": {"code": -32602, "message": "Unknown MCP tool"},
                    }
                ).encode("utf-8"),
            )

        mcp = DosLawMcpClient("dos_sk_test_key", transport=transport)
        with self.assertRaises(DosLawMcpError) as ctx:
            mcp.call_tool("unknown_tool", {})
        self.assertEqual(ctx.exception.code, -32602)

    def test_retries_503_on_read_only_mcp_calls_only(self) -> None:
        sleeps: list[float] = []
        read_attempts = 0

        def read_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal read_attempts
            read_attempts += 1
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            if read_attempts == 1:
                return HttpResponse(status=503, headers={}, body=b"temporarily unavailable")
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": payload["id"],
                        "result": {"tools": [{"name": "search_laws"}]},
                    }
                ).encode("utf-8"),
            )

        mcp_read = DosLawMcpClient(
            "dos_sk_test_key",
            max_retries=2,
            retry_base_delay=0.25,
            sleep=sleeps.append,
            transport=read_transport,
        )
        res = mcp_read.list_tools()
        self.assertEqual(len(res["tools"]), 1)
        self.assertEqual(read_attempts, 2)
        self.assertEqual(sleeps, [0.25])

        write_attempts = 0
        write_sleeps: list[float] = []

        def write_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal write_attempts
            write_attempts += 1
            return HttpResponse(status=503, headers={}, body=b"temporarily unavailable")

        mcp_write = DosLawMcpClient(
            "dos_sk_test_key",
            max_retries=2,
            sleep=write_sleeps.append,
            transport=write_transport,
        )
        with self.assertRaises(RuntimeError):
            mcp_write.subscribe_changes(
                domains=["tax"], webhook_url="https://example.com/hook"
            )
        self.assertEqual(write_attempts, 1)
        self.assertEqual(write_sleeps, [])

    def test_get_law_as_of_forwards_optional_locale(self) -> None:
        tool_args: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            tool_args.append(payload["params"]["arguments"])
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": payload["id"], "result": {"content": []}}
                ).encode("utf-8"),
            )

        mcp = DosLawMcpClient("dos_sk_test_key", transport=transport)
        mcp.get_law_as_of(
            doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31", locale="vi"
        )
        mcp.get_law_as_of(doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31")

        self.assertEqual(
            tool_args[0],
            {"doc_uri": "vn/nd/2020/123-nd-cp", "as_of_date": "2025-12-31", "locale": "vi"},
        )
        self.assertEqual(
            tool_args[1],
            {"doc_uri": "vn/nd/2020/123-nd-cp", "as_of_date": "2025-12-31"},
        )
        self.assertNotIn("locale", tool_args[1])

    def test_search_laws_forwards_and_validates_jurisdiction_filters(self) -> None:
        tool_args: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            tool_args.append(payload["params"]["arguments"])
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": payload["id"], "result": {"content": []}}
                ).encode("utf-8"),
            )

        mcp = DosLawMcpClient("dos_sk_test_key", transport=transport)
        with self.assertRaisesRegex(
            ValueError, 'province filter cannot be combined with scope="central".'
        ):
            mcp.search_laws(query="thuế", scope="central", province="ha-noi")
        self.assertEqual(tool_args, [])

        mcp.search_laws(query="thuế", scope="provincial", province="ha-noi")
        mcp.search_laws(query="thuế", scope="central", province="  ")

        self.assertEqual(
            tool_args[0],
            {"query": "thuế", "scope": "provincial", "province": "ha-noi"},
        )
        self.assertEqual(
            tool_args[1],
            {"query": "thuế", "scope": "central"},
        )

    def test_search_laws_forwards_advanced_filters_and_omits_empty(self) -> None:
        tool_args: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            tool_args.append(payload["params"]["arguments"])
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": payload["id"], "result": {"content": []}}
                ).encode("utf-8"),
            )

        mcp = DosLawMcpClient("dos_sk_test_key", transport=transport)
        with self.assertRaisesRegex(
            ValueError, 'province filter cannot be combined with scope="central".'
        ):
            mcp.search_laws(
                query="thuế",
                scope="central",
                province="ha-noi",
                doc_type="nd",
                year=2020,
            )
        self.assertEqual(tool_args, [])

        mcp.search_laws(
            query="hóa đơn",
            doc_type="nghi_dinh",
            status="effective",
            issuer="  Chính phủ  ",
            year=2020,
            search_in="title",
        )
        mcp.search_laws(
            query="thuế",
            doc_type="",
            status="   ",
            issuer="  ",
            year=None,
            search_in=" ",
        )

        self.assertEqual(
            tool_args[0],
            {
                "query": "hóa đơn",
                "doc_type": "nghi_dinh",
                "status": "effective",
                "issuer": "Chính phủ",
                "year": 2020,
                "search_in": "title",
            },
        )
        self.assertEqual(tool_args[1], {"query": "thuế"})

    def test_resets_session_before_initialize_and_on_404_ignoring_stale_responses(
        self,
    ) -> None:
        seen_sessions: dict[int, str | None] = {}
        seen_lock = threading.Lock()
        stale_started = threading.Event()
        release_stale = threading.Event()
        init_count = 0

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal init_count
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            req_method = payload["method"]
            if req_method != "notifications/initialized":
                with seen_lock:
                    seen_sessions[payload["id"]] = headers.get("Mcp-Session-Id")
            if req_method == "initialize":
                init_count += 1
                sid = "sess-1" if init_count == 1 else "sess-2"
                return HttpResponse(
                    status=200,
                    headers={
                        "content-type": "application/json",
                        "mcp-session-id": sid,
                    },
                    body=json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": payload["id"],
                            "result": {"protocolVersion": MCP_PROTOCOL_VERSION},
                        }
                    ).encode("utf-8"),
                )
            if req_method == "notifications/initialized":
                return HttpResponse(status=202, headers={}, body=b"")
            if payload["id"] == 2:
                stale_started.set()
                release_stale.wait(timeout=3.0)
                return HttpResponse(
                    status=200,
                    headers={
                        "content-type": "application/json",
                        "mcp-session-id": "sess-1",
                    },
                    body=json.dumps(
                        {"jsonrpc": "2.0", "id": 2, "result": {"stale": True}}
                    ).encode("utf-8"),
                )
            if payload["id"] == 3:
                return HttpResponse(
                    status=404,
                    headers={"mcp-session-id": "sess-1"},
                    body=b"session expired",
                )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": payload["id"], "result": {"ok": True}}
                ).encode("utf-8"),
            )

        mcp = DosLawMcpClient("dos_sk_test_key", transport=transport)
        mcp.initialize()  # id: 1

        stale_thread = threading.Thread(target=mcp.ping, daemon=True)  # id: 2
        stale_thread.start()
        self.assertTrue(stale_started.wait(timeout=2.0))

        with self.assertRaisesRegex(RuntimeError, "MCP HTTP 404"):
            mcp.ping()  # id: 3 clears sess-1

        release_stale.set()
        stale_thread.join(timeout=3.0)
        self.assertFalse(stale_thread.is_alive())

        mcp.ping()  # id: 4 must carry NO Mcp-Session-Id
        mcp.initialize()  # id: 5 must carry NO Mcp-Session-Id and store sess-2
        mcp.ping()  # id: 6 must carry sess-2

        self.assertIsNone(seen_sessions[1])
        self.assertEqual(seen_sessions[2], "sess-1")
        self.assertEqual(seen_sessions[3], "sess-1")
        self.assertIsNone(seen_sessions[4])
        self.assertIsNone(seen_sessions[5])
        self.assertEqual(seen_sessions[6], "sess-2")

    def test_older_initialize_retry_does_not_reset_newer_session(self) -> None:
        seen_sessions: dict[int, str | None] = {}
        init_a_backoff = threading.Event()
        release_retry = threading.Event()
        init_a_attempts = 0
        state_lock = threading.Lock()

        def sleep_fn(_delay: float) -> None:
            init_a_backoff.set()
            release_retry.wait(timeout=2.0)

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal init_a_attempts
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            req_method = payload["method"]
            if req_method != "notifications/initialized":
                with state_lock:
                    seen_sessions[payload["id"]] = headers.get("Mcp-Session-Id")
            if payload.get("id") == 1:
                init_a_attempts += 1
                if init_a_attempts == 1:
                    return HttpResponse(status=503, headers={}, body=b"busy")
                return HttpResponse(status=500, headers={}, body=b"still busy")
            if payload.get("id") == 2:
                return HttpResponse(
                    status=200,
                    headers={
                        "content-type": "application/json",
                        "mcp-session-id": "sess-B",
                    },
                    body=json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": 2,
                            "result": {"protocolVersion": MCP_PROTOCOL_VERSION},
                        }
                    ).encode("utf-8"),
                )
            if req_method == "notifications/initialized":
                return HttpResponse(status=202, headers={}, body=b"")
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": payload["id"], "result": {"ok": True}}
                ).encode("utf-8"),
            )

        mcp = DosLawMcpClient(
            "dos_sk_test_key",
            max_retries=1,
            sleep=sleep_fn,
            transport=transport,
        )
        errors: list[BaseException] = []

        def run_init_a() -> None:
            try:
                mcp.initialize()
            except BaseException as exc:
                errors.append(exc)

        thread_a = threading.Thread(target=run_init_a, daemon=True)
        thread_a.start()
        self.assertTrue(init_a_backoff.wait(timeout=2.0))

        mcp.initialize()  # id: 2 stores sess-B
        release_retry.set()
        thread_a.join(timeout=2.0)
        self.assertEqual(len(errors), 1)

        mcp.ping()  # id: 3 must STILL carry sess-B
        self.assertEqual(seen_sessions[3], "sess-B")


if __name__ == "__main__":
    unittest.main()
