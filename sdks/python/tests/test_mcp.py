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
    def test_calls_tool_over_jsonrpc_and_sets_protocol_header(self) -> None:
        captured: dict[str, Any] = {}

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            captured["headers"] = dict(headers)
            assert body is not None
            captured["body"] = json.loads(body.decode("utf-8"))
            return HttpResponse(
                status=200,
                headers={
                    "content-type": "application/json",
                    "mcp-session-id": "sess-001",
                },
                body=json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": 1,
                        "result": {"effectiveness_at_date": "effective"},
                    }
                ).encode("utf-8"),
            )

        mcp = DosLawMcpClient("dos_sk_test_key", transport=transport)
        res = mcp.check_effectiveness(
            doc_uri_or_node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2",
            as_of_date="2025-12-31",
        )
        self.assertEqual(res["effectiveness_at_date"], "effective")
        self.assertEqual(
            captured["headers"]["MCP-Protocol-Version"], MCP_PROTOCOL_VERSION
        )
        self.assertEqual(captured["body"]["method"], "tools/call")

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

    def test_raises_mcp_error_on_jsonrpc_error(self) -> None:
        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": 1,
                        "error": {"code": -32602, "message": "Invalid params"},
                    }
                ).encode("utf-8"),
            )

        mcp = DosLawMcpClient("dos_sk_test_key", transport=transport)
        with self.assertRaises(DosLawMcpError) as ctx:
            mcp.call_tool("unknown_tool", {})
        self.assertEqual(ctx.exception.code, -32602)


if __name__ == "__main__":
    unittest.main()
