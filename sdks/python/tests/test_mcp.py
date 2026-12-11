import json
import unittest
from typing import Any, Mapping

from dos_law_sdk import (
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
            requests.append({"headers": dict(headers), "body": payload})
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


if __name__ == "__main__":
    unittest.main()
