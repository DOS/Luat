import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DosLawMcpClient,
  DosLawMcpError,
  MCP_PROTOCOL_VERSION,
} from "../src/mcp.js";

describe("DosLawMcpClient", () => {
  it("sends JSON-RPC 2.0 requests with MCP 2025-03-26 header and parses JSON response", async () => {
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    const mockFetch: typeof globalThis.fetch = async (_url, init) => {
      capturedHeaders = init?.headers as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            content: [{ type: "text", text: "{\"effectiveness_at_date\":\"effective\"}" }],
          },
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
            "mcp-session-id": "sess-001",
          },
        }
      );
    };

    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });

    const result = await mcp.checkEffectiveness({
      doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      as_of_date: "2025-12-31",
    });

    assert.ok(result);
    assert.equal(capturedHeaders["MCP-Protocol-Version"], MCP_PROTOCOL_VERSION);
    assert.equal(capturedHeaders["Authorization"], "Bearer dos_sk_test_key");
    assert.equal(capturedBody["method"], "tools/call");
  });

  it("parses Streamable HTTP text/event-stream SSE responses", async () => {
    const ssePayload = [
      "event: message",
      'data: {"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"search_laws"}]}}',
      "",
    ].join("\n");

    const mockFetch: typeof globalThis.fetch = async () =>
      new Response(ssePayload, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });

    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });

    const list = await mcp.listTools();
    assert.equal(list.tools.length, 1);
    assert.equal(list.tools[0]?.["name"], "search_laws");
  });

  it("raises DosLawMcpError on JSON-RPC error envelope", async () => {
    const mockFetch: typeof globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32602, message: "Invalid params" },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );

    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });

    await assert.rejects(
      () => mcp.callTool("unknown_tool", {}),
      (err: unknown) => {
        assert.ok(err instanceof DosLawMcpError);
        assert.equal(err.code, -32602);
        return true;
      }
    );
  });
});
