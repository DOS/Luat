import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DosLawMcpClient,
  DosLawMcpError,
  MCP_PROTOCOL_VERSION,
} from "../src/mcp.js";

describe("DosLawMcpClient", () => {
  it("completes full MCP 2025-03-26 handshake (initialize + notifications/initialized 202) and ping", async () => {
    const requests: Array<{ headers: Record<string, string>; body: Record<string, unknown> }> = [];

    const mockFetch: typeof globalThis.fetch = async (_url, init) => {
      const headers = init?.headers as Record<string, string>;
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      requests.push({ headers, body });

      if (body["method"] === "initialize") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body["id"],
            result: { protocolVersion: MCP_PROTOCOL_VERSION, serverInfo: { name: "dos-luat-api" } },
          }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "mcp-session-id": "sess-001",
            },
          }
        );
      }
      if (body["method"] === "notifications/initialized") {
        return new Response(null, { status: 202 });
      }
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: body["id"], result: {} }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const mcp = new DosLawMcpClient({ apiKey: "dos_sk_test_key", fetch: mockFetch });
    const info = await mcp.initialize();
    const pong = await mcp.ping();

    assert.equal(info["protocolVersion"], MCP_PROTOCOL_VERSION);
    assert.deepEqual(pong, {});
    assert.equal(requests.length, 3);
    assert.equal(requests[0]!.body["method"], "initialize");
    assert.equal(requests[1]!.body["method"], "notifications/initialized");
    assert.equal("id" in requests[1]!.body, false);
    assert.equal(requests[1]!.headers["Mcp-Session-Id"], "sess-001");
    assert.equal(requests[2]!.body["method"], "ping");
    assert.equal(requests[2]!.headers["Mcp-Session-Id"], "sess-001");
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

    const mcp = new DosLawMcpClient({ apiKey: "dos_sk_test_key", fetch: mockFetch });
    const list = await mcp.listTools();
    assert.equal(list.tools.length, 1);
    assert.equal(list.tools[0]?.["name"], "search_laws");
  });

  it("raises DosLawMcpError on HTTP 400 JSON-RPC error envelope", async () => {
    const mockFetch: typeof globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32602, message: "Unknown MCP tool" },
        }),
        { status: 400, headers: { "content-type": "application/json" } }
      );

    const mcp = new DosLawMcpClient({ apiKey: "dos_sk_test_key", fetch: mockFetch });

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
