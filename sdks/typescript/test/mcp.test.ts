import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DosLawMcpClient,
  DosLawMcpError,
  MCP_PROTOCOL_VERSION,
} from "../src/mcp.js";

describe("DosLawMcpClient", () => {
  it("completes full MCP 2025-03-26 handshake (initialize + notifications/initialized 202) and ping", async () => {
    const requests: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const headers = init?.headers as Record<string, string>;
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      requests.push({ url: String(input), headers, body });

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
    assert.equal(requests[0]!.url, "https://api.dos.ai/mcp/law");
    assert.equal(requests[0]!.body["method"], "initialize");
    assert.deepEqual(
      (requests[0]!.body["params"] as Record<string, unknown>)["clientInfo"],
      { name: "@dos.ai/law", version: "0.56.0" }
    );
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

  it("retries HTTP 503 on read-only MCP calls but never retries subscribe_changes", async () => {
    const sleeps: number[] = [];
    let readAttempts = 0;
    const mcpRead = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      maxRetries: 2,
      retryBaseDelayMs: 250,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetch: async (_url, init) => {
        readAttempts++;
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (readAttempts === 1) {
          return new Response("temporarily unavailable", { status: 503 });
        }
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body["id"],
            result: { tools: [{ name: "search_laws" }] },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
    });

    const listed = await mcpRead.listTools();
    assert.equal(listed.tools.length, 1);
    assert.equal(readAttempts, 2);
    assert.deepEqual(sleeps, [250]);

    let writeAttempts = 0;
    const writeSleeps: number[] = [];
    const mcpWrite = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      maxRetries: 2,
      sleep: async (ms) => {
        writeSleeps.push(ms);
      },
      fetch: async () => {
        writeAttempts++;
        return new Response("temporarily unavailable", { status: 503 });
      },
    });
    await assert.rejects(() =>
      mcpWrite.subscribeChanges({ domains: ["tax"], webhook_url: "https://example.com/hook" })
    );
    assert.equal(writeAttempts, 1);
    assert.deepEqual(writeSleeps, []);
  });

  it("forwards optional locale in getLawAsOf() only when defined", async () => {
    const toolCalls: Array<Record<string, unknown>> = [];
    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          id: number;
          params: { arguments: Record<string, unknown> };
        };
        toolCalls.push(body.params.arguments);
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [] } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
    });

    await mcp.getLawAsOf({
      doc_uri: "vn/nd/2020/123-nd-cp",
      as_of_date: "2025-12-31",
      locale: "en",
    });
    await mcp.getLawAsOf({
      doc_uri: "vn/nd/2020/123-nd-cp",
      as_of_date: "2025-12-31",
    });

    assert.deepEqual(toolCalls[0], {
      doc_uri: "vn/nd/2020/123-nd-cp",
      as_of_date: "2025-12-31",
      locale: "en",
    });
    assert.deepEqual(toolCalls[1], {
      doc_uri: "vn/nd/2020/123-nd-cp",
      as_of_date: "2025-12-31",
    });
    assert.equal("locale" in toolCalls[1]!, false);
  });

  it("validates and forwards scope and province in DosLawMcpClient.searchLaws()", async () => {
    const toolCalls: Array<Record<string, unknown>> = [];
    let fetchCalls = 0;
    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      fetch: async (_url, init) => {
        fetchCalls++;
        const body = JSON.parse(String(init?.body)) as {
          id: number;
          params: { arguments: Record<string, unknown> };
        };
        toolCalls.push(body.params.arguments);
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [] } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
    });

    await assert.rejects(
      () =>
        mcp.searchLaws({
          query: "thuế",
          scope: "central",
          province: "ha-noi",
        }),
      (err: unknown) => err instanceof RangeError && /central/i.test(err.message) && /province/i.test(err.message)
    );
    assert.equal(fetchCalls, 0);

    await mcp.searchLaws({
      query: "hỗ trợ doanh nghiệp",
      scope: "provincial",
      province: "ho-chi-minh",
    });
    await mcp.searchLaws({
      query: "luật đất đai",
      scope: "central",
      province: "   ",
    });

    assert.deepEqual(toolCalls[0], {
      query: "hỗ trợ doanh nghiệp",
      scope: "provincial",
      province: "ho-chi-minh",
    });
    assert.deepEqual(toolCalls[1], {
      query: "luật đất đai",
      scope: "central",
    });
    assert.equal("province" in toolCalls[1]!, false);
  });

  it("forwards advanced search filters cleanly in DosLawMcpClient.searchLaws() and omits undefined/empty values", async () => {
    const toolCalls: Array<Record<string, unknown>> = [];
    let fetchCalls = 0;
    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      fetch: async (_url, init) => {
        fetchCalls++;
        const body = JSON.parse(String(init?.body)) as {
          id: number;
          params: { arguments: Record<string, unknown> };
        };
        toolCalls.push(body.params.arguments);
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [] } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
    });

    await assert.rejects(
      () =>
        mcp.searchLaws({
          query: "thuế",
          scope: "central",
          province: "ha-noi",
          doc_type: "nd",
          year: 2020,
        }),
      (err: unknown) => err instanceof RangeError && /central/i.test(err.message)
    );
    assert.equal(fetchCalls, 0);

    await mcp.searchLaws({
      query: "hóa đơn điện tử",
      doc_type: "nd",
      status: "amended",
      issuer: "  Chính phủ  ",
      year: 2020,
      search_in: "content",
    });
    await mcp.searchLaws({
      query: "luật thuế",
      doc_type: undefined,
      status: undefined,
      issuer: "   ",
      year: undefined,
      search_in: undefined,
    });

    assert.deepEqual(toolCalls[0], {
      query: "hóa đơn điện tử",
      doc_type: "nd",
      status: "amended",
      issuer: "Chính phủ",
      year: 2020,
      search_in: "content",
    });
    assert.deepEqual(toolCalls[1], {
      query: "luật thuế",
    });
  });

  it("exposes checkBusinessRisk and checkInvoiceVendorRisk MCP convenience methods with validation", async () => {
    const toolCalls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
    let fetchCalls = 0;
    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      fetch: async (_url, init) => {
        fetchCalls++;
        const body = JSON.parse(String(init?.body)) as {
          id: number;
          params: { name: string; arguments: Record<string, unknown> };
        };
        toolCalls.push(body.params);
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [] } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
    });

    await assert.rejects(
      () => mcp.checkBusinessRisk({ tax_code: "０１２３４５６７８９" }),
      RangeError
    );
    await assert.rejects(
      () =>
        mcp.checkInvoiceVendorRisk({
          tax_code: "0101234567",
          invoice_date: "2025-13-01",
        }),
      RangeError
    );
    assert.equal(fetchCalls, 0);

    await mcp.checkBusinessRisk({
      tax_code: " 001090012345 ",
      include_industries: true,
    });
    await mcp.checkInvoiceVendorRisk({
      tax_code: "0101234567-001",
      invoice_date: "2025-07-15",
      invoice_amount_vnd: 6_000_000,
      invoice_type: "vat_einvoice",
    });

    assert.deepEqual(toolCalls[0], {
      name: "check_business_risk",
      arguments: {
        tax_code: "001090012345",
        include_industries: true,
      },
    });
    assert.deepEqual(toolCalls[1], {
      name: "check_invoice_vendor_risk",
      arguments: {
        tax_code: "0101234567-001",
        invoice_date: "2025-07-15",
        invoice_amount_vnd: 6_000_000,
        invoice_type: "vat_einvoice",
      },
    });
  });

  it("supports flexible subscribeChanges in MCP client and rejects tenant_org_id / non-HTTPS webhook_url", async () => {
    const toolCalls: Array<Record<string, unknown>> = [];
    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          id: number;
          params: { arguments: Record<string, unknown> };
        };
        toolCalls.push(body.params.arguments);
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [] } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
    });

    await mcp.subscribeChanges({
      doc_uris: ["vn/nd/2020/123-nd-cp"],
      delivery_mode: "in_app_only",
    });
    assert.deepEqual(toolCalls[0], {
      doc_uris: ["vn/nd/2020/123-nd-cp"],
      delivery_mode: "in_app_only",
    });

    await assert.rejects(
      () =>
        mcp.subscribeChanges({
          domains: ["tax"],
          webhook_url: "http://example.com/hook",
        }),
      RangeError
    );
    await assert.rejects(
      () =>
        mcp.subscribeChanges({
          domains: ["tax"],
          webhook_url: "https://example.com/hook",
          tenant_org_id: "forbidden",
        } as Parameters<DosLawMcpClient["subscribeChanges"]>[0]),
      RangeError
    );
  });

  it("exposes assessRegulatoryImpact MCP convenience method with strict validation", async () => {
    const toolCalls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
    let fetchCalls = 0;
    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      fetch: async (_url, init) => {
        fetchCalls++;
        const body = JSON.parse(String(init?.body)) as {
          id: number;
          params: { name: string; arguments: Record<string, unknown> };
        };
        toolCalls.push(body.params);
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [] } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
    });

    await assert.rejects(
      () =>
        mcp.assessRegulatoryImpact({
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme" },
        }),
      RangeError
    );
    await assert.rejects(
      () =>
        mcp.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2025-08-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme" },
        }),
      RangeError
    );
    await assert.rejects(
      () =>
        mcp.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme" },
          tenant_org_id: "forbidden",
        } as Parameters<DosLawMcpClient["assessRegulatoryImpact"]>[0]),
      RangeError
    );
    assert.equal(fetchCalls, 0);

    await mcp.assessRegulatoryImpact({
      node_uri: "vn/nd/2020/123-nd-cp/art-10",
      date_a: "2024-01-01",
      date_b: "2025-07-01",
      entity_profile_id: "01950000-0000-7000-8000-000000000088",
      domains: ["tax"],
    });

    assert.deepEqual(toolCalls[0], {
      name: "assess_regulatory_impact",
      arguments: {
        node_uri: "vn/nd/2020/123-nd-cp/art-10",
        date_a: "2024-01-01",
        date_b: "2025-07-01",
        entity_profile_id: "01950000-0000-7000-8000-000000000088",
        domains: ["tax"],
      },
    });

    // Non-retryable: HTTP 429 must NOT retry assess_regulatory_impact
    let retryTestCalls = 0;
    const mcpNoRetry = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      maxRetries: 3,
      sleep: async () => {},
      fetch: async () => {
        retryTestCalls++;
        return new Response("rate limited", {
          status: 429,
          headers: { "retry-after": "1" },
        });
      },
    });
    await assert.rejects(
      () =>
        mcpNoRetry.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme" },
        }),
      /MCP HTTP 429/
    );
    assert.equal(retryTestCalls, 1);
  });

  it("resets Mcp-Session-Id before initialize and on HTTP 404 without restoring stale session ids", async () => {
    const seenSessions: Array<{ id: number; method: string; sessionId: string | undefined }> = [];
    let releaseStale!: () => void;
    const staleGate = new Promise<void>((resolve) => {
      releaseStale = resolve;
    });
    let staleStarted!: () => void;
    const staleStartedPromise = new Promise<void>((resolve) => {
      staleStarted = resolve;
    });
    let initCount = 0;

    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      fetch: async (_url, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        const body = JSON.parse(String(init?.body)) as { id: number; method: string };
        seenSessions.push({
          id: body.id,
          method: body.method,
          sessionId: headers["Mcp-Session-Id"],
        });

        if (body.method === "initialize") {
          initCount += 1;
          const sid = initCount === 1 ? "sess-1" : "sess-2";
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: { protocolVersion: MCP_PROTOCOL_VERSION },
            }),
            {
              status: 200,
              headers: {
                "content-type": "application/json",
                "mcp-session-id": sid,
              },
            }
          );
        }
        if (body.method === "notifications/initialized") {
          return new Response(null, { status: 202 });
        }
        if (body.id === 2) {
          staleStarted();
          await staleGate;
          return new Response(
            JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { stale: true } }),
            {
              status: 200,
              headers: {
                "content-type": "application/json",
                "mcp-session-id": "sess-1",
              },
            }
          );
        }
        if (body.id === 3) {
          return new Response("session expired", {
            status: 404,
            headers: { "mcp-session-id": "sess-1" },
          });
        }
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { ok: true } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
    });

    await mcp.initialize();
    const stalePromise = mcp.ping(); // id: 2
    await staleStartedPromise;

    await assert.rejects(() => mcp.ping(), /MCP HTTP 404/); // id: 3 clears sess-1
    releaseStale();
    await stalePromise; // id: 2 returns stale sess-1 which must be ignored

    await mcp.ping(); // id: 4 must carry NO Mcp-Session-Id
    await mcp.initialize(); // id: 5 must carry NO Mcp-Session-Id and store sess-2
    await mcp.ping(); // id: 6 must carry sess-2

    const byId = new Map(seenSessions.filter((r) => r.method !== "notifications/initialized").map((r) => [r.id, r]));
    assert.equal(byId.get(1)?.sessionId, undefined);
    assert.equal(byId.get(2)?.sessionId, "sess-1");
    assert.equal(byId.get(3)?.sessionId, "sess-1");
    assert.equal(byId.get(4)?.sessionId, undefined);
    assert.equal(byId.get(5)?.sessionId, undefined);
    assert.equal(byId.get(6)?.sessionId, "sess-2");
  });

  it("clears session on HTTP 404 even if body reading fails and preserves newer initialize session on retry", async () => {
    const seenSessions: Array<{ id: number; method: string; sessionId: string | undefined }> = [];
    let releaseRetry!: () => void;
    const retryGate = new Promise<void>((resolve) => {
      releaseRetry = resolve;
    });
    let initAttemptA = 0;
    let initBCount = 0;

    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      maxRetries: 1,
      sleep: async () => {
        await retryGate;
      },
      fetch: async (_url, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        const body = JSON.parse(String(init?.body)) as { id: number; method: string };
        seenSessions.push({
          id: body.id,
          method: body.method,
          sessionId: headers["Mcp-Session-Id"],
        });

        if (body.id === 1 && body.method === "initialize") {
          initAttemptA += 1;
          if (initAttemptA === 1) {
            return new Response("busy", { status: 503 });
          }
          // Retry of init A fails; must NOT clear session B
          return new Response("still busy", { status: 500 });
        }
        if (body.id === 2 && body.method === "initialize") {
          initBCount += 1;
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 2,
              result: { protocolVersion: MCP_PROTOCOL_VERSION },
            }),
            {
              status: 200,
              headers: {
                "content-type": "application/json",
                "mcp-session-id": "sess-B",
              },
            }
          );
        }
        if (body.method === "notifications/initialized") {
          return new Response(null, { status: 202 });
        }
        if (body.id === 3) {
          const brokenStream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.error(new Error("body stream reset"));
            },
          });
          return new Response(brokenStream, { status: 404 });
        }
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { ok: true } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
    });

    const initAPromise = mcp.initialize(); // id: 1 hits 503 and waits on retryGate
    await mcp.initialize(); // id: 2 succeeds with sess-B
    releaseRetry();
    await assert.rejects(() => initAPromise, /MCP HTTP 500/);
    assert.equal(initBCount, 1);

    // Next ping must STILL carry sess-B, then receive broken-body 404
    await assert.rejects(() => mcp.ping(), /body stream reset/); // id: 3
    // Following ping must have NO Mcp-Session-Id because 404 cleared it before body read
    await mcp.ping(); // id: 4

    const byId = new Map(
      seenSessions
        .filter((r) => r.method !== "notifications/initialized")
        .map((r) => [r.id, r])
    );
    assert.equal(byId.get(3)?.sessionId, "sess-B");
    assert.equal(byId.get(4)?.sessionId, undefined);
  });
});
