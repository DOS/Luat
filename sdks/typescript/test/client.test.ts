import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DosLawApiError, DosLawClient } from "../src/client.js";

describe("DosLawClient", () => {
  it("maps all 13 canonical REST v1 routes synced with apps/luat-api", async () => {
    const calls: Array<{ method?: string; url: string; body?: unknown }> = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      calls.push({
        method: init?.method,
        url: String(input),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      return new Response(JSON.stringify({ ok: true, subscriptions: [], deleted: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new DosLawClient({ apiKey: "dos_sk_test_key", fetch: mockFetch });

    await client.searchLaws({ query: "hóa đơn" });
    await client.getArticle({ node_uri: "vn/nd/2020/123-nd-cp/art-10", as_of_date: "2025-12-31" });
    await client.getLawAsOf({ doc_uri: "vn/nd/2020/123-nd-cp", as_of_date: "2025-12-31" });
    await client.checkEffectiveness({ doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp", as_of_date: "2025-12-31" });
    await client.compareVersions({ node_uri: "vn/nd/2020/123-nd-cp/art-10", date_a: "2025-01-01", date_b: "2026-07-01" });
    await client.getRelatedLaws({ doc_uri: "vn/nd/2020/123-nd-cp", depth: 2 });
    await client.getRecentChanges({ since_date: "2026-01-01", domains: ["tax"] });
    await client.getWikiTopic({ slug_or_query: "hoa-don-dien-tu" });
    await client.getWikiTopicBySlug("hoa-don-dien-tu", { include_stale: true });
    await client.verifyCitation({ claim_text: "claim", cited_doc_number: "123/2020/ND-CP" });
    await client.checkObligations({ entity_profile: { entity_type: "sme" }, period_ym: "2026-07" });
    await client.listWatchSubscriptions();
    await client.deleteWatchSubscription("01950000-0000-7000-8000-000000000010");

    assert.deepEqual(
      calls.map((c) => `${c.method} ${new URL(c.url).pathname}`),
      [
        "POST /v1/laws/search",
        "GET /v1/laws/article",
        "GET /v1/laws/as-of",
        "POST /v1/laws/effectiveness",
        "POST /v1/laws/compare",
        "POST /v1/laws/related",
        "POST /v1/laws/recent-changes",
        "POST /v1/wiki/topics",
        "GET /v1/wiki/topics/hoa-don-dien-tu",
        "POST /v1/citations/verify",
        "POST /v1/compliance/obligations",
        "GET /v1/watch/subscriptions",
        "DELETE /v1/watch/subscriptions/01950000-0000-7000-8000-000000000010",
      ]
    );
    assert.equal(new URL(calls[1]!.url).searchParams.get("node_uri"), "vn/nd/2020/123-nd-cp/art-10");
    assert.equal(new URL(calls[2]!.url).searchParams.get("doc_uri"), "vn/nd/2020/123-nd-cp");
  });

  it("omits tenant_org_id from subscribeChanges payload even if passed dynamically", async () => {
    let sentBody: Record<string, unknown> = {};
    const mockFetch: typeof globalThis.fetch = async (_input, init) => {
      sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          subscription_id: "01950000-0000-7000-8000-000000000010",
          domains: ["tax"],
          doc_uris: [],
          entity_profile_id: null,
          webhook_url_host: "example.com",
          signing_secret_once: "whsec_generated_123456789012345678901234",
          created_at: "2026-12-10T02:00:00Z",
        }),
        { status: 201, headers: { "content-type": "application/json" } }
      );
    };

    const client = new DosLawClient({ apiKey: "dos_sk_test_key", fetch: mockFetch });
    const extraParams = {
      domains: ["tax"],
      webhook_url: "https://example.com/webhooks/dos-law",
      tenant_org_id: "should-never-be-sent",
    } as Parameters<DosLawClient["subscribeChanges"]>[0];

    const sub = await client.subscribeChanges(extraParams);
    assert.equal("tenant_org_id" in sentBody, false);
    assert.equal(sub.webhook_url_host, "example.com");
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

    const client = new DosLawClient({ apiKey: "dos_sk_invalid", fetch: mockFetch });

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
