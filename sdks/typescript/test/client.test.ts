import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DosLawApiError, DosLawClient } from "../src/client.js";

describe("DosLawClient", () => {
  it("sends Bearer auth and queries /v1/laws/search", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          query_as_of_date: "2025-12-31",
          answer_mode: "knowledge",
          confidence: "high",
          evidence: [],
          wiki_context: [],
          warnings: [],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });

    const pack = await client.searchLaws({
      query: "hóa đơn điện tử",
      domains: ["tax"],
      as_of_date: "2025-12-31",
    });

    assert.equal(pack.confidence, "high");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, "https://law.dos.ai/v1/laws/search");
    const headers = calls[0]!.init?.headers as Record<string, string>;
    assert.equal(headers["Authorization"], "Bearer dos_sk_test_key");
  });

  it("omits tenant_org_id from subscribeChanges payload even if passed dynamically", async () => {
    let sentBody: Record<string, unknown> = {};
    const mockFetch: typeof globalThis.fetch = async (_input, init) => {
      sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          subscription_id: "01950000-0000-7000-8000-000000000010",
          signing_secret: "whsec_generated",
          domains: ["tax"],
          webhook_url: "https://example.com/webhooks/dos-law",
          status: "active",
        }),
        { status: 201, headers: { "content-type": "application/json" } }
      );
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });

    const extraParams = {
      domains: ["tax"],
      webhook_url: "https://example.com/webhooks/dos-law",
      tenant_org_id: "should-never-be-sent",
    } as Parameters<DosLawClient["subscribeChanges"]>[0];

    await client.subscribeChanges(extraParams);
    assert.equal("tenant_org_id" in sentBody, false);
    assert.deepEqual(sentBody["domains"], ["tax"]);
  });

  it("maps non-2xx API responses to DosLawApiError", async () => {
    const mockFetch: typeof globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "UNAUTHORIZED",
            message: "Invalid API key",
            request_id: "req_123",
          },
        }),
        { status: 401, headers: { "content-type": "application/json" } }
      );

    const client = new DosLawClient({
      apiKey: "dos_sk_invalid",
      fetch: mockFetch,
    });

    await assert.rejects(
      () =>
        client.checkEffectiveness({
          doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp",
          as_of_date: "2025-12-31",
        }),
      (err: unknown) => {
        assert.ok(err instanceof DosLawApiError);
        assert.equal(err.status, 401);
        assert.equal(err.code, "UNAUTHORIZED");
        assert.equal(err.requestId, "req_123");
        return true;
      }
    );
  });
});
