import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CATALOG_DOC_TYPE_INPUT_VALUES,
  CATALOG_QUERY_MAX_LENGTH,
  DEFAULT_BASE_URL,
  DEFAULT_MCP_ENDPOINT,
  DEFAULT_MCP_URL,
  DosLawApiError,
  DosLawClient,
  EFFECTIVENESS_STATUSES,
  REGULATORY_IMPACT_BASES,
  SEARCH_IN_SCOPES,
  VIETNAM_PROVINCE_CODES,
  type AssessRegulatoryImpactResponse,
  type BrowseCatalogInput,
  type BrowseCatalogItem,
  type BrowseCatalogOutput,
  type BrowseCatalogSort,
  type CatalogDocTypeInput,
  type CatalogFacetBucket,
  type CatalogPagination,
  type DocumentJurisdictionScope,
  type EvidenceItem,
  type EvidencePack,
  type ExcerptHighlight,
  type GetLawAsOfParams,
  type JurisdictionScope,
  type LawErrorCode,
  type LegalLocale,
  type OperativeAmendingAct,
  type RegulatoryImpactBasis,
  type RegulatoryImpactDiffSummary,
  type SearchInScope,
  type SearchLawsParams,
  type VietnamProvinceCode,
} from "../src/index.js";

describe("DosLawClient", () => {
  it("maps all 17 canonical REST routes and /openapi.json relative to api.dos.ai/v1/law gateway", async () => {
    const calls: Array<{ method?: string; url: string; body?: unknown }> = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      calls.push({
        method: init?.method,
        url,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      const payload =
        init?.method === "GET" && new URL(url).pathname === "/v1/law/annotations"
          ? []
          : { ok: true, subscriptions: [], deleted: true };
      return new Response(JSON.stringify(payload), {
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
    await client.checkObligations({
      entity_profile_id: "01950000-0000-7000-8000-000000000099",
      period_ym: "2026-07",
    });
    await client.listWatchSubscriptions();
    await client.deleteWatchSubscription("01950000-0000-7000-8000-000000000010");
    await client.submitFeedback({
      category: "text_error",
      summary: "Clause 2 wording differs from official gazette PDF.",
      node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      practitioner_role: "accountant",
    });
    await client.listAnnotations();
    await client.createAnnotation({
      kind: "bookmark",
      node_uri: "vn/nd/2020/123-nd-cp/art-10",
      title: "E-invoice issuance rules",
    });
    await client.deleteAnnotation("01950000-0000-7000-8000-000000000020");
    await client.getOpenApiSpec();

    assert.deepEqual(
      calls.map((c) => `${c.method} ${new URL(c.url).pathname}`),
      [
        "POST /v1/law/search",
        "GET /v1/law/article",
        "GET /v1/law/as-of",
        "POST /v1/law/effectiveness",
        "POST /v1/law/compare",
        "POST /v1/law/related",
        "POST /v1/law/recent-changes",
        "POST /v1/law/wiki/topics",
        "GET /v1/law/wiki/topics/hoa-don-dien-tu",
        "POST /v1/law/citations/verify",
        "POST /v1/law/compliance/obligations",
        "POST /v1/law/compliance/obligations",
        "GET /v1/law/watch/subscriptions",
        "DELETE /v1/law/watch/subscriptions/01950000-0000-7000-8000-000000000010",
        "POST /v1/law/feedback",
        "GET /v1/law/annotations",
        "POST /v1/law/annotations",
        "DELETE /v1/law/annotations/01950000-0000-7000-8000-000000000020",
        "GET /v1/law/openapi.json",
      ]
    );
    assert.equal(new URL(calls[1]!.url).searchParams.get("node_uri"), "vn/nd/2020/123-nd-cp/art-10");
    assert.equal(new URL(calls[2]!.url).searchParams.get("doc_uri"), "vn/nd/2020/123-nd-cp");

    await assert.rejects(
      () => client.checkObligations({ period_ym: "2026-07" }),
      /entity_profile or entity_profile_id/
    );
  });

  it("rejects caller-supplied tenant_org_id in subscribeChanges before issuing network requests", async () => {
    let fetchCalls = 0;
    const mockFetch: typeof globalThis.fetch = async () => {
      fetchCalls++;
      return new Response(JSON.stringify({}), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new DosLawClient({ apiKey: "dos_sk_test_key", fetch: mockFetch });
    const extraParams = {
      domains: ["tax"],
      webhook_url: "https://example.com/webhooks/dos-law",
      tenant_org_id: "should-never-be-sent",
    } as Parameters<DosLawClient["subscribeChanges"]>[0];

    await assert.rejects(
      () => client.subscribeChanges(extraParams),
      (err: unknown) => err instanceof RangeError && /tenant_org_id/i.test(err.message)
    );
    assert.equal(fetchCalls, 0);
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

  it("parses commercial gateway 402/429 error types, Retry-After, and X-Request-Id headers", async () => {
    const mock402: typeof globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            type: "insufficient_quota",
            code: "tier_entitlement_required",
            message: "Requires Usage-Based Cloud or Enterprise entitlement.",
          },
        }),
        {
          status: 402,
          headers: {
            "content-type": "application/json",
            "x-request-id": "req-gw-402",
          },
        }
      );

    const client402 = new DosLawClient({ apiKey: "dos_sk_free", fetch: mock402 });
    await assert.rejects(
      () => client402.listAnnotations(),
      (err: unknown) => {
        assert.ok(err instanceof DosLawApiError);
        assert.equal(err.status, 402);
        assert.equal(err.errorType, "insufficient_quota");
        assert.equal(err.code, "tier_entitlement_required");
        assert.equal(err.requestId, "req-gw-402");
        assert.equal(err.retryAfterSeconds, undefined);
        return true;
      }
    );

    const mock429: typeof globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            type: "rate_limit_error",
            code: "rate_limit_exceeded",
            message: "Law API tier rate limit exceeded.",
          },
        }),
        {
          status: 429,
          headers: {
            "content-type": "application/json",
            "retry-after": "60",
            "x-request-id": "req-gw-429",
          },
        }
      );

    const client429 = new DosLawClient({ apiKey: "dos_sk_free", fetch: mock429 });
    await assert.rejects(
      () => client429.searchLaws({ query: "thuế GTGT" }),
      (err: unknown) => {
        assert.ok(err instanceof DosLawApiError);
        assert.equal(err.status, 429);
        assert.equal(err.errorType, "rate_limit_error");
        assert.equal(err.code, "rate_limit_exceeded");
        assert.equal(err.requestId, "req-gw-429");
        assert.equal(err.retryAfterSeconds, 60);
        return true;
      }
    );
  });

  it("retries 429 (with Retry-After) and 503 (exponential backoff) on safe routes only", async () => {
    const sleeps: number[] = [];
    let attempt = 0;
    const mockFetch: typeof globalThis.fetch = async () => {
      attempt++;
      if (attempt === 1) {
        return new Response(
          JSON.stringify({
            error: { type: "rate_limit_error", code: "rate_limit_exceeded", message: "Slow down" },
          }),
          { status: 429, headers: { "content-type": "application/json", "retry-after": "1" } }
        );
      }
      if (attempt === 2) {
        return new Response(
          JSON.stringify({
            error: { type: "server_error", code: "law_billing_unavailable", message: "Retry" },
          }),
          { status: 503, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          query_as_of_date: "2026-12-11",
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
      apiKey: "dos_sk_retry",
      maxRetries: 2,
      retryBaseDelayMs: 250,
      retryMaxDelayMs: 5_000,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetch: mockFetch,
    });

    const pack = await client.searchLaws({ query: "thuế GTGT" });
    assert.equal(pack.confidence, "high");
    assert.equal(attempt, 3);
    assert.deepEqual(sleeps, [1000, 500]);

    // Fails immediately when Retry-After exceeds retryMaxDelayMs (e.g. 3600s daily cap)
    const capSleeps: number[] = [];
    let capCalls = 0;
    const capClient = new DosLawClient({
      apiKey: "dos_sk_retry",
      maxRetries: 2,
      retryMaxDelayMs: 10_000,
      sleep: async (ms) => {
        capSleeps.push(ms);
      },
      fetch: async () => {
        capCalls++;
        return new Response(
          JSON.stringify({
            error: {
              type: "rate_limit_error",
              code: "free_daily_limit_exceeded",
              message: "Daily cap exceeded",
            },
          }),
          { status: 429, headers: { "content-type": "application/json", "retry-after": "3600" } }
        );
      },
    });
    await assert.rejects(
      () => capClient.searchLaws({ query: "thuế" }),
      (err: unknown) => {
        assert.ok(err instanceof DosLawApiError);
        assert.equal(err.status, 429);
        assert.equal(err.retryAfterSeconds, 3600);
        return true;
      }
    );
    assert.equal(capCalls, 1);
    assert.deepEqual(capSleeps, []);

    // Never auto-retries mutating POST endpoints (subscribeChanges, submitFeedback, createAnnotation)
    let writeCalls = 0;
    const writeSleeps: number[] = [];
    const writeClient = new DosLawClient({
      apiKey: "dos_sk_retry",
      maxRetries: 3,
      sleep: async (ms) => {
        writeSleeps.push(ms);
      },
      fetch: async () => {
        writeCalls++;
        return new Response(
          JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "Busy" } }),
          { status: 503, headers: { "content-type": "application/json" } }
        );
      },
    });

    await assert.rejects(() =>
      writeClient.subscribeChanges({ domains: ["tax"], webhook_url: "https://example.com/hook" })
    );
    await assert.rejects(() =>
      writeClient.submitFeedback({
        category: "text_error",
        summary: "Test feedback wording discrepancy.",
      })
    );
    await assert.rejects(() =>
      writeClient.createAnnotation({
        kind: "bookmark",
        node_uri: "vn/nd/2020/123-nd-cp/art-10",
        title: "Bookmark",
      })
    );
    assert.equal(writeCalls, 3);
    assert.deepEqual(writeSleeps, []);
  });

  it("browseCatalog() sends GET /v1/law/catalog with no params and omits undefined/empty params", async () => {
    const requestedUrls: Array<{ method?: string; url: string }> = [];
    const sampleOutput: BrowseCatalogOutput = {
      items: [
        {
          doc_uri: "vn/luat/2020/59-2020-qh14",
          doc_number: "59/2020/QH14",
          title: "Luật Doanh nghiệp",
          doc_type: "luat",
          doc_type_label: "Luật",
          issuer: "Quốc hội",
          issued_date: "2020-06-17",
          effective_date: "2021-01-01",
          domains: ["enterprise"],
          effectiveness_status: "effective",
          official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=143008",
          quality_tier: "gold",
        },
        {
          doc_uri: "vn/cv/2026/100-btc-cst",
          doc_number: "100/BTC-CST",
          title: "Công văn hướng dẫn chính sách thuế",
          doc_type: "cv",
          doc_type_label: "Công văn",
          issuer: "Bộ Tài chính",
          issued_date: null,
          effective_date: null,
          domains: ["tax"],
          effectiveness_status: "effective",
          official_url: null,
          quality_tier: "silver",
        },
      ],
      pagination: {
        page: 1,
        limit: 20,
        total_items: 2,
        total_pages: 1,
      },
      facets: {
        total_documents: 2,
        counts_by_domain: [
          { key: "enterprise", label: "Doanh nghiệp", count: 1 },
          { key: "tax", label: "Thuế", count: 1 },
        ],
        counts_by_doc_type: [
          { key: "luat", label: "Luật", count: 1 },
          { key: "cv", label: "Công văn", count: 1 },
        ],
      },
      as_of_date: "2026-12-12",
    };

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      requestedUrls.push({ method: init?.method, url: String(input) });
      return new Response(JSON.stringify(sampleOutput), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new DosLawClient({ apiKey: "dos_sk_test_key", fetch: mockFetch });

    const resNoArgs = await client.browseCatalog();
    assert.equal(resNoArgs.items.length, 2);
    assert.equal(resNoArgs.items[1]?.issued_date, null);
    assert.equal(resNoArgs.items[1]?.effective_date, null);
    assert.equal(resNoArgs.items[1]?.official_url, null);
    assert.equal(resNoArgs.facets.total_documents, 2);

    const emptyInput = {
      domain: undefined,
      doc_type: undefined,
      as_of_date: "",
      issuer: "",
      year: undefined,
      page: undefined,
      limit: undefined,
      unexpected_extra: "ignored",
    } as BrowseCatalogInput;
    await client.browseCatalog({});
    await client.browseCatalog(emptyInput);

    assert.equal(requestedUrls.length, 3);
    for (const call of requestedUrls) {
      assert.equal(call.method, "GET");
      const parsed = new URL(call.url);
      assert.equal(parsed.pathname, "/v1/law/catalog");
      assert.equal(parsed.search, "");
    }
  });

  it("browseCatalog() serializes and URL-encodes all filter params cleanly", async () => {
    let capturedUrl = "";
    const mockFetch: typeof globalThis.fetch = async (input) => {
      capturedUrl = String(input);
      const bucket: CatalogFacetBucket = { key: "tax", label: "Thuế", count: 12 };
      const pagination: CatalogPagination = {
        page: 2,
        limit: 50,
        total_items: 62,
        total_pages: 2,
      };
      const item: BrowseCatalogItem = {
        doc_uri: "vn/nd/2020/123-nd-cp",
        doc_number: "123/2020/ND-CP",
        title: "Nghị định quy định về hóa đơn, chứng từ",
        doc_type: "nd",
        doc_type_label: "Nghị định",
        issuer: "Chính phủ",
        issued_date: "2020-10-19",
        effective_date: "2022-07-01",
        domains: ["tax", "einvoice"],
        effectiveness_status: "effective",
        official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
        quality_tier: "gold",
      };
      const payload: BrowseCatalogOutput = {
        items: [item],
        pagination,
        facets: {
          total_documents: 62,
          counts_by_domain: [bucket],
          counts_by_doc_type: [{ key: "nd", label: "Nghị định", count: 12 }],
        },
        as_of_date: "2026-12-12",
      };
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new DosLawClient({ apiKey: "dos_sk_test_key", fetch: mockFetch });
    const docTypeAlias: CatalogDocTypeInput = "nghi_dinh";
    const sort: BrowseCatalogSort = "effective_desc";
    const params: BrowseCatalogInput = {
      domain: "tax",
      doc_type: docTypeAlias,
      as_of_date: "2026-12-12",
      status: "effective",
      issuer: "Bộ Tài chính & Thuế",
      year: 2020,
      sort,
      page: 2,
      limit: 50,
    };

    const result = await client.browseCatalog(params);
    assert.equal(result.pagination.page, 2);
    assert.equal(result.items[0]?.doc_type, "nd");

    const parsed = new URL(capturedUrl);
    assert.equal(parsed.pathname, "/v1/law/catalog");
    assert.equal(parsed.searchParams.get("domain"), "tax");
    assert.equal(parsed.searchParams.get("doc_type"), "nghi_dinh");
    assert.equal(parsed.searchParams.get("as_of_date"), "2026-12-12");
    assert.equal(parsed.searchParams.get("status"), "effective");
    assert.equal(parsed.searchParams.get("issuer"), "Bộ Tài chính & Thuế");
    assert.equal(parsed.searchParams.get("year"), "2020");
    assert.equal(parsed.searchParams.get("sort"), "effective_desc");
    assert.equal(parsed.searchParams.get("page"), "2");
    assert.equal(parsed.searchParams.get("limit"), "50");
    assert.equal([...parsed.searchParams.keys()].length, 9);
    assert.ok(capturedUrl.includes("issuer=B%E1%BB%99+T%C3%A0i+ch%C3%ADnh+%26+Thu%E1%BA%BF"));
  });

  it("browseCatalog() trims q, omits whitespace-only q, enforces CATALOG_QUERY_MAX_LENGTH, and round-trips degraded flag", async () => {
    assert.equal(CATALOG_QUERY_MAX_LENGTH, 160);

    const requestedUrls: string[] = [];
    let respondDegraded = false;
    const mockFetch: typeof globalThis.fetch = async (input) => {
      requestedUrls.push(String(input));
      const payload: BrowseCatalogOutput = {
        items: [],
        pagination: { page: 1, limit: 20, total_items: 0, total_pages: 0 },
        facets: {
          total_documents: 0,
          counts_by_domain: [],
          counts_by_doc_type: [],
        },
        as_of_date: "2026-12-20",
        ...(respondDegraded ? { degraded: true } : {}),
      };
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: {
          "content-type": "application/json",
          ...(respondDegraded ? { "cache-control": "no-store" } : {}),
        },
      });
    };

    const client = new DosLawClient({ apiKey: "dos_sk_test_key", fetch: mockFetch });

    // Trims q and forwards URL-encoded query param
    const res1 = await client.browseCatalog({ q: "  hóa đơn điện tử  " });
    assert.equal(res1.degraded, undefined);
    assert.equal(new URL(requestedUrls[0]!).searchParams.get("q"), "hóa đơn điện tử");

    // Whitespace-only & empty q cleanly omitted without throwing
    await client.browseCatalog({ q: "" });
    await client.browseCatalog({ q: "   \t\n  " });
    assert.equal(new URL(requestedUrls[1]!).searchParams.has("q"), false);
    assert.equal(new URL(requestedUrls[2]!).searchParams.has("q"), false);

    // Exact boundary: 160 chars after trimming succeeds & round-trips degraded: true
    respondDegraded = true;
    const maxQ = "a".repeat(CATALOG_QUERY_MAX_LENGTH);
    const resMax = await client.browseCatalog({ q: `  ${maxQ}  ` });
    assert.equal(resMax.degraded, true);
    assert.equal(new URL(requestedUrls[3]!).searchParams.get("q"), maxQ);

    // Over-length (161 chars) and non-string q throw before HTTP request
    const callsBeforeInvalid = requestedUrls.length;
    await assert.rejects(
      () => client.browseCatalog({ q: "a".repeat(CATALOG_QUERY_MAX_LENGTH + 1) }),
      /at most 160 characters/
    );
    await assert.rejects(
      () => client.browseCatalog({ q: 123 as unknown as string }),
      /q must be a string/
    );
    await assert.rejects(
      () => client.browseCatalog({ q: null as unknown as string }),
      /q must be a string/
    );
    assert.equal(requestedUrls.length, callsBeforeInvalid);
  });

  it("browseCatalog() retries 429/503 with bounded backoff and surfaces 400 errors immediately", async () => {
    const sleeps: number[] = [];
    let attempt = 0;
    const retryClient = new DosLawClient({
      apiKey: "dos_sk_retry",
      maxRetries: 2,
      retryBaseDelayMs: 250,
      retryMaxDelayMs: 5_000,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetch: async () => {
        attempt++;
        if (attempt === 1) {
          return new Response(
            JSON.stringify({
              error: { type: "rate_limit_error", code: "rate_limit_exceeded", message: "Slow down" },
            }),
            { status: 429, headers: { "content-type": "application/json", "retry-after": "1" } }
          );
        }
        if (attempt === 2) {
          return new Response(
            JSON.stringify({
              error: { type: "server_error", code: "INTERNAL_ERROR", message: "Temporary outage" },
            }),
            { status: 503, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            items: [],
            pagination: { page: 1, limit: 20, total_items: 0, total_pages: 0 },
            facets: { total_documents: 0, counts_by_domain: [], counts_by_doc_type: [] },
            as_of_date: "2026-12-12",
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
    });

    const out = await retryClient.browseCatalog({ domain: "tax" });
    assert.equal(out.as_of_date, "2026-12-12");
    assert.equal(attempt, 3);
    assert.deepEqual(sleeps, [1000, 500]);

    // Exhausted retries on repeated 503
    let exhaustedAttempts = 0;
    const exhaustedSleeps: number[] = [];
    const exhaustedClient = new DosLawClient({
      apiKey: "dos_sk_retry",
      maxRetries: 1,
      retryBaseDelayMs: 100,
      sleep: async (ms) => {
        exhaustedSleeps.push(ms);
      },
      fetch: async () => {
        exhaustedAttempts++;
        return new Response(
          JSON.stringify({ error: { type: "server_error", code: "INTERNAL_ERROR", message: "Unavailable" } }),
          { status: 503, headers: { "content-type": "application/json" } }
        );
      },
    });
    await assert.rejects(
      () => exhaustedClient.browseCatalog(),
      (err: unknown) => err instanceof DosLawApiError && err.status === 503
    );
    assert.equal(exhaustedAttempts, 2);
    assert.deepEqual(exhaustedSleeps, [100]);

    // 400 validation error does not retry
    let badCalls = 0;
    const badSleeps: number[] = [];
    const badClient = new DosLawClient({
      apiKey: "dos_sk_test",
      maxRetries: 2,
      sleep: async (ms) => {
        badSleeps.push(ms);
      },
      fetch: async () => {
        badCalls++;
        return new Response(
          JSON.stringify({
            error: {
              type: "invalid_request_error",
              code: "INVALID_DATE_RANGE",
              message: "Invalid as_of_date format",
              request_id: "req_catalog_400",
            },
          }),
          { status: 400, headers: { "content-type": "application/json" } }
        );
      },
    });

    await assert.rejects(
      () => badClient.browseCatalog({ as_of_date: "invalid-date" }),
      (err: unknown) => {
        assert.ok(err instanceof DosLawApiError);
        assert.equal(err.status, 400);
        assert.equal(err.errorType, "invalid_request_error");
        assert.equal(err.code, "INVALID_DATE_RANGE");
        assert.equal(err.requestId, "req_catalog_400");
        return true;
      }
    );
    assert.equal(badCalls, 1);
    assert.deepEqual(badSleeps, []);
  });

  it("parses enriched EvidenceItem display and highlight fields while preserving backwards compatibility", async () => {
    const highlights: ExcerptHighlight[] = [
      { start: 0, end: 17 },
      { start: 29, end: 42 },
    ];
    const enrichedItem: EvidenceItem = {
      node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      version_id: "01950000-0000-7000-8000-000000000123",
      doc_number: "123/2020/ND-CP",
      quality_tier: "gold",
      effectiveness_at_date: "effective",
      valid_range: ["2022-07-01", null],
      excerpt: "Hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu điện tử với cơ quan thuế.",
      official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
      related_modifications: [],
      title: "Nghị định 123/2020/NĐ-CP quy định về hóa đơn, chứng từ",
      doc_type: "nd",
      doc_type_label: "Nghị định",
      issuer: "Chính phủ",
      issued_date: "2020-10-19",
      effective_date: null,
      domains: ["tax", "einvoice"],
      breadcrumb: "Chương II > Điều 10 > Khoản 2",
      highlights,
    };
    const legacyItem: EvidenceItem = {
      node_uri: "vn/tt/2021/78-tt-btc/art-8",
      version_id: "01950000-0000-7000-8000-000000000456",
      doc_number: "78/2021/TT-BTC",
      quality_tier: "gold",
      effectiveness_at_date: "effective",
      valid_range: ["2022-07-01", null],
      excerpt: "Hướng dẫn thực hiện một số điều của Luật Quản lý thuế.",
      official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=150000",
      related_modifications: [],
    };
    const packPayload: EvidencePack = {
      query_as_of_date: "2026-12-12",
      answer_mode: "knowledge",
      confidence: "high",
      evidence: [enrichedItem, legacyItem],
      wiki_context: [],
      warnings: [],
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test",
      fetch: async () =>
        new Response(JSON.stringify(packPayload), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });

    const pack = await client.searchLaws({ query: "hóa đơn điện tử" });
    assert.equal(pack.evidence.length, 2);

    const first = pack.evidence[0]!;
    assert.equal(first.title, "Nghị định 123/2020/NĐ-CP quy định về hóa đơn, chứng từ");
    assert.equal(first.doc_type, "nd");
    assert.equal(first.doc_type_label, "Nghị định");
    assert.equal(first.issuer, "Chính phủ");
    assert.equal(first.issued_date, "2020-10-19");
    assert.equal(first.effective_date, null);
    assert.deepEqual(first.domains, ["tax", "einvoice"]);
    assert.equal(first.breadcrumb, "Chương II > Điều 10 > Khoản 2");
    assert.deepEqual(first.highlights, [
      { start: 0, end: 17 },
      { start: 29, end: 42 },
    ]);

    const second = pack.evidence[1]!;
    assert.equal(second.highlights, undefined);
    assert.equal(second.breadcrumb, undefined);
    assert.equal(second.doc_type_label, undefined);
  });

  it("parses AI_DISABLED error code and serializes getLawAsOf() optional locale param", async () => {
    const expectedCode: LawErrorCode = "AI_DISABLED";
    const errorClient = new DosLawClient({
      apiKey: "dos_sk_test",
      maxRetries: 0,
      fetch: async () =>
        new Response(
          JSON.stringify({
            error: {
              type: "permission_error",
              code: expectedCode,
              message: "AI translation/synthesis is disabled for this workspace.",
              request_id: "req_ai_disabled",
            },
          }),
          { status: 403, headers: { "content-type": "application/json" } }
        ),
    });

    await assert.rejects(
      () =>
        errorClient.getLawAsOf({
          doc_uri: "vn/nd/2020/123-nd-cp",
          as_of_date: "2025-12-31",
          locale: "en",
        }),
      (err: unknown) => {
        assert.ok(err instanceof DosLawApiError);
        assert.equal(err.status, 403);
        assert.equal(err.code, "AI_DISABLED");
        assert.equal(err.errorType, "permission_error");
        assert.equal(err.requestId, "req_ai_disabled");
        return true;
      }
    );

    const capturedUrls: string[] = [];
    const localeClient = new DosLawClient({
      apiKey: "dos_sk_test",
      fetch: async (input) => {
        capturedUrls.push(String(input));
        return new Response(
          JSON.stringify({
            doc_uri: "vn/nd/2020/123-nd-cp",
            as_of_date: "2025-12-31",
            consolidation_type: "synthesized",
            official_source_disclaimer: "Unofficial synthesis",
            evidence_pack: {
              query_as_of_date: "2025-12-31",
              answer_mode: "knowledge",
              confidence: "high",
              evidence: [],
              wiki_context: [],
              warnings: [],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
    });

    const localeEn: LegalLocale = "en";
    const withLocale: GetLawAsOfParams = {
      doc_uri: "vn/nd/2020/123-nd-cp",
      as_of_date: "2025-12-31",
      locale: localeEn,
    };
    await localeClient.getLawAsOf(withLocale);
    await localeClient.getLawAsOf({
      doc_uri: "vn/nd/2020/123-nd-cp",
      as_of_date: "2025-12-31",
      locale: "vi",
    });
    await localeClient.getLawAsOf({
      doc_uri: "vn/nd/2020/123-nd-cp",
      as_of_date: "2025-12-31",
    });
    await localeClient.getLawAsOf({
      doc_uri: "vn/nd/2020/123-nd-cp",
      as_of_date: "2025-12-31",
      locale: undefined,
    });

    const enUrl = new URL(capturedUrls[0]!);
    assert.equal(enUrl.pathname, "/v1/law/as-of");
    assert.equal(enUrl.searchParams.get("doc_uri"), "vn/nd/2020/123-nd-cp");
    assert.equal(enUrl.searchParams.get("as_of_date"), "2025-12-31");
    assert.equal(enUrl.searchParams.get("locale"), "en");

    const viUrl = new URL(capturedUrls[1]!);
    assert.equal(viUrl.searchParams.get("locale"), "vi");

    const omittedUrl = new URL(capturedUrls[2]!);
    assert.equal(omittedUrl.searchParams.has("locale"), false);

    const undefinedUrl = new URL(capturedUrls[3]!);
    assert.equal(undefinedUrl.searchParams.has("locale"), false);
  });

  it("exports all 64 canonical VIETNAM_PROVINCE_CODES slugs", () => {
    const expectedCodes = [
      "ha-noi", "ho-chi-minh", "hai-phong", "da-nang", "can-tho", "thua-thien-hue",
      "an-giang", "ba-ria-vung-tau", "bac-giang", "bac-kan", "bac-lieu", "bac-ninh",
      "ben-tre", "binh-dinh", "binh-duong", "binh-phuoc", "binh-thuan", "ca-mau",
      "cao-bang", "dak-lak", "dak-nong", "dien-bien", "dong-nai", "dong-thap",
      "gia-lai", "ha-giang", "ha-nam", "ha-tinh", "hai-duong", "hau-giang",
      "hoa-binh", "hung-yen", "khanh-hoa", "kien-giang", "kon-tum", "lai-chau",
      "lam-dong", "lang-son", "lao-cai", "long-an", "nam-dinh", "nghe-an",
      "ninh-binh", "ninh-thuan", "phu-tho", "phu-yen", "quang-binh", "quang-nam",
      "quang-ngai", "quang-ninh", "quang-tri", "soc-trang", "son-la", "tay-ninh",
      "thai-binh", "thai-nguyen", "thanh-hoa", "tien-giang", "tra-vinh",
      "tuyen-quang", "vinh-long", "vinh-phuc", "yen-bai", "ha-tay",
    ];
    assert.equal(VIETNAM_PROVINCE_CODES.length, 64);
    assert.equal(new Set(VIETNAM_PROVINCE_CODES).size, 64);
    assert.deepEqual([...VIETNAM_PROVINCE_CODES], expectedCodes);
    for (const code of VIETNAM_PROVINCE_CODES) {
      assert.match(code, /^[a-z]+(?:-[a-z]+)*$/);
    }
    const sampleCode: VietnamProvinceCode = "ha-tay";
    assert.ok(VIETNAM_PROVINCE_CODES.includes(sampleCode));
  });

  it("validates and forwards jurisdiction scope & province on searchLaws() and browseCatalog()", async () => {
    const searchBodies: Array<Record<string, unknown>> = [];
    const catalogUrls: string[] = [];
    let fetchCalls = 0;

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      fetchCalls++;
      const url = new URL(String(input));
      if (url.pathname === "/v1/law/search") {
        searchBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        const docScope: DocumentJurisdictionScope = "provincial";
        const payload: EvidencePack = {
          query_as_of_date: "2026-12-13",
          answer_mode: "knowledge",
          confidence: "high",
          evidence: [
            {
              node_uri: "vn/qd/2025/10-qd-ubnd/art-1",
              version_id: "01950000-0000-7000-8000-000000000901",
              doc_number: "10/2025/QĐ-UBND",
              quality_tier: "gold",
              effectiveness_at_date: "effective",
              valid_range: ["2025-05-01", null],
              excerpt: "Quy định hỗ trợ doanh nghiệp nhỏ và vừa tại TP. Hồ Chí Minh.",
              official_url: "https://vbpl.vn/hochiminh/Pages/vbpq-toanvan.aspx?ItemID=1",
              related_modifications: [],
              jurisdiction_scope: docScope,
              province_code: "ho-chi-minh",
              province_name: "TP. Hồ Chí Minh",
            },
            {
              node_uri: "vn/luat/2020/59-2020-qh14/art-1",
              version_id: "01950000-0000-7000-8000-000000000902",
              doc_number: "59/2020/QH14",
              quality_tier: "gold",
              effectiveness_at_date: "effective",
              valid_range: ["2021-01-01", null],
              excerpt: "Luật Doanh nghiệp áp dụng thống nhất trên toàn quốc.",
              official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=143008",
              related_modifications: [],
              jurisdiction_scope: "central",
              province_code: null,
              province_name: null,
            },
          ],
          wiki_context: [],
          warnings: [],
        };
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      catalogUrls.push(url.toString());
      const catalogPayload: BrowseCatalogOutput = {
        items: [
          {
            doc_uri: "vn/qd/2025/10-qd-ubnd",
            doc_number: "10/2025/QĐ-UBND",
            title: "Quyết định hỗ trợ doanh nghiệp địa phương",
            doc_type: "qd",
            doc_type_label: "Quyết định",
            issuer: "UBND TP. Hồ Chí Minh",
            issued_date: "2025-04-15",
            effective_date: "2025-05-01",
            domains: ["enterprise"],
            effectiveness_status: "effective",
            official_url: null,
            quality_tier: "gold",
            jurisdiction_scope: "provincial",
            province_code: "ho-chi-minh",
            province_name: "TP. Hồ Chí Minh",
          },
        ],
        pagination: { page: 1, limit: 20, total_items: 1, total_pages: 1 },
        facets: {
          total_documents: 1,
          counts_by_domain: [{ key: "enterprise", label: "Doanh nghiệp", count: 1 }],
          counts_by_doc_type: [{ key: "qd", label: "Quyết định", count: 1 }],
          counts_by_scope: [
            { key: "provincial", label: "Cấp tỉnh", count: 1 },
            { key: "central", label: "Trung ương", count: 0 },
          ],
          counts_by_province: [
            { key: "ho-chi-minh", label: "TP. Hồ Chí Minh", count: 1 },
          ],
        },
        as_of_date: "2026-12-13",
      };
      return new Response(JSON.stringify(catalogPayload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new DosLawClient({ apiKey: "dos_sk_test_key", fetch: mockFetch });

    // Rejects scope: "central" + non-empty province before making HTTP calls
    await assert.rejects(
      () =>
        client.searchLaws({
          query: "thuế",
          scope: "central",
          province: "ha-noi",
        }),
      (err: unknown) => err instanceof RangeError && /central/i.test(err.message) && /province/i.test(err.message)
    );
    await assert.rejects(
      () =>
        client.browseCatalog({
          scope: "central",
          province: "Thành phố Hà Nội",
        }),
      (err: unknown) => err instanceof RangeError && /central/i.test(err.message) && /province/i.test(err.message)
    );
    assert.equal(fetchCalls, 0);

    // Valid searchLaws calls (provincial + province, central without province, empty province omitted)
    const provincialScope: JurisdictionScope = "provincial";
    const searchParams: SearchLawsParams = {
      query: "hỗ trợ doanh nghiệp",
      scope: provincialScope,
      province: "TP. Hồ Chí Minh",
    };
    const pack = await client.searchLaws(searchParams);
    assert.equal(pack.evidence[0]?.jurisdiction_scope, "provincial");
    assert.equal(pack.evidence[0]?.province_code, "ho-chi-minh");
    assert.equal(pack.evidence[0]?.province_name, "TP. Hồ Chí Minh");
    assert.equal(pack.evidence[1]?.jurisdiction_scope, "central");
    assert.equal(pack.evidence[1]?.province_code, null);
    assert.equal(pack.evidence[1]?.province_name, null);

    await client.searchLaws({ query: "luật doanh nghiệp", scope: "central", province: "   " });
    await client.searchLaws({ query: "thuế", scope: "all", province: "ha-tay" });

    assert.deepEqual(searchBodies[0], {
      query: "hỗ trợ doanh nghiệp",
      scope: "provincial",
      province: "TP. Hồ Chí Minh",
    });
    assert.deepEqual(searchBodies[1], {
      query: "luật doanh nghiệp",
      scope: "central",
    });
    assert.deepEqual(searchBodies[2], {
      query: "thuế",
      scope: "all",
      province: "ha-tay",
    });

    // Valid browseCatalog calls + facet parsing + empty value omission
    const cat1 = await client.browseCatalog({
      scope: "provincial",
      province: "ho-chi-minh",
    });
    assert.equal(cat1.items[0]?.jurisdiction_scope, "provincial");
    assert.equal(cat1.items[0]?.province_code, "ho-chi-minh");
    assert.equal(cat1.items[0]?.province_name, "TP. Hồ Chí Minh");
    assert.deepEqual(cat1.facets.counts_by_scope, [
      { key: "provincial", label: "Cấp tỉnh", count: 1 },
      { key: "central", label: "Trung ương", count: 0 },
    ]);
    assert.deepEqual(cat1.facets.counts_by_province, [
      { key: "ho-chi-minh", label: "TP. Hồ Chí Minh", count: 1 },
    ]);

    await client.browseCatalog({
      scope: "central",
      province: "",
    });

    const catUrl1 = new URL(catalogUrls[0]!);
    assert.equal(catUrl1.searchParams.get("scope"), "provincial");
    assert.equal(catUrl1.searchParams.get("province"), "ho-chi-minh");

    const catUrl2 = new URL(catalogUrls[1]!);
    assert.equal(catUrl2.searchParams.get("scope"), "central");
    assert.equal(catUrl2.searchParams.has("province"), false);
  });

  it("exports SearchInScope and enum constants, and forwards/normalizes advanced search filters in searchLaws()", async () => {
    assert.equal(CATALOG_DOC_TYPE_INPUT_VALUES.length, 28);
    assert.deepEqual([...EFFECTIVENESS_STATUSES], [
      "effective",
      "amended",
      "expired",
      "not_yet_effective",
    ]);
    assert.deepEqual([...SEARCH_IN_SCOPES], ["all", "number", "title", "content"]);

    const searchBodies: Array<Record<string, unknown>> = [];
    let fetchCalls = 0;

    const mockFetch: typeof globalThis.fetch = async (_input, init) => {
      fetchCalls++;
      searchBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          query_as_of_date: "2026-12-14",
          answer_mode: "knowledge",
          confidence: "high",
          evidence: [],
          wiki_context: [],
          warnings: [],
        } satisfies EvidencePack),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const client = new DosLawClient({ apiKey: "dos_sk_test_key", fetch: mockFetch });

    // Preserves scope === "central" + province invariant even with new filters present
    await assert.rejects(
      () =>
        client.searchLaws({
          query: "thuế",
          scope: "central",
          province: "ha-noi",
          doc_type: "nd",
          status: "effective",
          issuer: "Chính phủ",
          year: 2020,
          search_in: "title",
        }),
      (err: unknown) => err instanceof RangeError && /central/i.test(err.message)
    );
    assert.equal(fetchCalls, 0);

    const searchIn: SearchInScope = "number";
    await client.searchLaws({
      query: "123/2020/ND-CP",
      doc_type: "nghi_dinh",
      status: "effective",
      issuer: "  Chính phủ  ",
      year: 2020,
      search_in: searchIn,
    });

    await client.searchLaws({
      query: "hóa đơn điện tử",
      doc_type: undefined,
      status: undefined,
      issuer: "   ",
      year: undefined,
      search_in: undefined,
    });

    const dynamicBlank = {
      query: "luật doanh nghiệp",
      doc_type: "",
      status: "  ",
      issuer: null,
      year: null,
      search_in: "",
    } as unknown as SearchLawsParams;
    await client.searchLaws(dynamicBlank);

    assert.deepEqual(searchBodies[0], {
      query: "123/2020/ND-CP",
      doc_type: "nghi_dinh",
      status: "effective",
      issuer: "Chính phủ",
      year: 2020,
      search_in: "number",
    });
    assert.deepEqual(searchBodies[1], { query: "hóa đơn điện tử" });
    assert.deepEqual(searchBodies[2], { query: "luật doanh nghiệp" });
  });

  it("exports unified api.dos.ai defaults and preserves /v1/law base path when trailing slashes are provided", async () => {
    assert.equal(DEFAULT_BASE_URL, "https://api.dos.ai/v1/law");
    assert.equal(DEFAULT_MCP_URL, "https://api.dos.ai/mcp/law");
    assert.equal(DEFAULT_MCP_ENDPOINT, "https://api.dos.ai/mcp/law");

    const seenUrls: string[] = [];
    const mockFetch: typeof globalThis.fetch = async (input) => {
      seenUrls.push(String(input));
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const prodWithSlash = new DosLawClient({
      apiKey: "dos_sk_test",
      baseUrl: "https://api.dos.ai/v1/law/",
      fetch: mockFetch,
    });
    await prodWithSlash.searchLaws({ query: "thuế" });
    await prodWithSlash.getOpenApiSpec();

    const betaWithSlashes = new DosLawClient({
      apiKey: "dos_sk_test",
      baseUrl: "https://beta-api.dos.ai/v1/law///",
      fetch: mockFetch,
    });
    await betaWithSlashes.browseCatalog({ domain: "tax" });

    assert.deepEqual(seenUrls, [
      "https://api.dos.ai/v1/law/search",
      "https://api.dos.ai/v1/law/openapi.json",
      "https://beta-api.dos.ai/v1/law/catalog?domain=tax",
    ]);
  });

  it("maps all 7 Business Risk & Entitlements REST v1 routes with strict POST-body privacy and client validation", async () => {
    const calls: Array<{ method?: string; url: string; body?: unknown }> = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      const parsedUrl = new URL(url);
      calls.push({
        method: init?.method,
        url,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });

      if (parsedUrl.pathname === "/v1/law/entitlements") {
        return new Response(
          JSON.stringify({
            tier: "usage_based_cloud",
            watchlist_plan: "starter",
            watchlist_max_msts: 50,
            can_write: true,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (parsedUrl.pathname === "/v1/law/risk/lookup") {
        return new Response(
          JSON.stringify({
            tax_code: "001090012345",
            evaluated_at: "2026-12-17T09:00:00Z",
            entity_profile: {
              entity_kind: "household",
              official_name: "HKD NGUYEN VAN A",
              official_address: "Ha Noi",
              tax_department: "Chi cuc Thue Ba Dinh",
              tax_status_code: "00",
              tax_status_verbatim: "NNT đang hoạt động",
              primary_industry: null,
              industries: [],
              provider: "casso_idkit",
              degraded: false,
              fetched_at: "2026-12-17T09:00:00Z",
            },
            overall_status: "no_adverse_record",
            confirmed_signals: [],
            fuzzy_candidates: [],
            official_deep_links: {
              gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
              gdt_invoice_risk_lookup: "https://tracuuhoadon.gdt.gov.vn/",
              gdt_public_disclosure: "https://congkhaithongtin.gdt.gov.vn/",
              moj_secured_transactions: "https://dktructuyen.moj.gov.vn/",
              procurement_violators: "https://muasamcong.mof.gov.vn/",
              court_judgments_search: "https://congbobanan.toaan.gov.vn/",
            },
            coverage_disclaimers: ["Official verification recommended."],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (parsedUrl.pathname === "/v1/law/risk/invoice-check") {
        return new Response(
          JSON.stringify({
            tax_code: "0101234567",
            invoice_date: "2025-07-15",
            temporal_verdict: "no_notice_recorded_verify_directly",
            applicable_regime: {
              regime_label: "Law 48/2024/QH15 (from 2025-07-01)",
              gate4_approved: true,
              cashless_threshold_vnd: 5_000_000,
              cashless_proof_required: "mandatory",
            },
            earliest_subsequent_adverse_notice_date: null,
            triggering_notices: [],
            statutory_citations: [],
            explanatory_dossier_checklist: [],
            warnings: [],
            business_risk_summary: {
              tax_code: "0101234567",
              evaluated_at: "2026-12-17T09:00:00Z",
              entity_profile: {
                entity_kind: "enterprise",
                official_name: "CONG TY TNHH ABC",
                official_address: "TP.HCM",
                tax_department: "Cuc Thue TP.HCM",
                tax_status_code: "00",
                tax_status_verbatim: "NNT đang hoạt động",
                primary_industry: null,
                industries: [],
                provider: "casso_idkit",
                degraded: false,
                fetched_at: "2026-12-17T09:00:00Z",
              },
              overall_status: "no_adverse_record",
              confirmed_signals: [],
              fuzzy_candidates: [],
              official_deep_links: {
                gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
                gdt_invoice_risk_lookup: "https://tracuuhoadon.gdt.gov.vn/",
                gdt_public_disclosure: "https://congkhaithongtin.gdt.gov.vn/",
                moj_secured_transactions: "https://dktructuyen.moj.gov.vn/",
                procurement_violators: "https://muasamcong.mof.gov.vn/",
                court_judgments_search: "https://congbobanan.toaan.gov.vn/",
              },
              coverage_disclaimers: ["Official verification recommended."],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (parsedUrl.pathname === "/v1/law/risk/watchlist" && init?.method === "GET") {
        return new Response(
          JSON.stringify({
            subscription_id: "01950000-0000-7000-8000-000000000050",
            items: [],
            total: 0,
            watchlist_plan: "starter",
            watchlist_max_msts: 50,
            sweep_cadence: "daily",
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (parsedUrl.pathname === "/v1/law/risk/watchlist" && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            subscription_id: "01950000-0000-7000-8000-000000000050",
            added: [],
            skipped_duplicates: [],
            total_watched: 1,
            watchlist_max_msts: 50,
          }),
          { status: 201, headers: { "content-type": "application/json" } }
        );
      }
      if (parsedUrl.pathname.startsWith("/v1/law/risk/watchlist/") && init?.method === "DELETE") {
        return new Response(
          JSON.stringify({
            deleted: true,
            item_id: "01950000-0000-7000-8000-000000000051",
            tax_code: "0101234567",
            total_watched: 0,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (parsedUrl.pathname === "/v1/law/risk/corrections") {
        return new Response(
          JSON.stringify({
            request_id: "01950000-0000-7000-8000-000000000052",
            tax_code: "0101234567",
            status: "open",
            created_at: "2026-12-17T09:05:00Z",
          }),
          { status: 201, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new DosLawClient({ apiKey: "dos_sk_test_key", fetch: mockFetch });

    const entitlements = await client.getEntitlements();
    assert.equal(entitlements.tier, "usage_based_cloud");
    assert.equal(entitlements.watchlist_max_msts, 50);

    // 12-digit CCCD HKD tax code MUST go in JSON POST body and NEVER in URL query string
    const risk = await client.checkBusinessRisk({
      tax_code: "  001090012345  ",
      include_industries: true,
      include_fuzzy_matches: false,
      force_refresh: false,
    });
    assert.equal(risk.overall_status, "no_adverse_record");

    const inv = await client.checkInvoiceVendorRisk({
      tax_code: "0101234567",
      invoice_date: "2025-07-15",
      invoice_amount_vnd: 12_000_000,
      same_day_total_vnd: 12_000_000,
      invoice_type: "vat_einvoice",
    });
    assert.equal(inv.applicable_regime?.gate4_approved, true);

    await client.listMstWatchlist();
    await client.listMstWatchlist({ limit: 50, offset: 100 });
    await client.addMstWatchlist({
      subscription_id: "01950000-0000-7000-8000-000000000050",
      items: [
        { tax_code: "0101234567", label: "  Vendor A  " },
        { tax_code: "0101234567-001", label: null },
      ],
    });
    const delRes = await client.deleteMstWatchlistItem(
      "01950000-0000-7000-8000-000000000051"
    );
    assert.equal(delRes.deleted, true);

    const corr = await client.createBusinessRiskCorrection({
      tax_code: "0101234567",
      target_record_id: "01950000-0000-7000-8000-000000000060",
      reinstatement_notice_number: "TB-123/2026",
      evidence_note: "Reinstated by tax authority on 2026-12-10.",
    });
    assert.equal(corr.status, "open");

    assert.deepEqual(
      calls.map((c) => `${c.method} ${new URL(c.url).pathname}`),
      [
        "GET /v1/law/entitlements",
        "POST /v1/law/risk/lookup",
        "POST /v1/law/risk/invoice-check",
        "GET /v1/law/risk/watchlist",
        "GET /v1/law/risk/watchlist",
        "POST /v1/law/risk/watchlist",
        "DELETE /v1/law/risk/watchlist/01950000-0000-7000-8000-000000000051",
        "POST /v1/law/risk/corrections",
      ]
    );

    // Privacy check: 12-digit CCCD tax code must never appear in URL or query string
    const lookupCall = calls[1]!;
    assert.equal(new URL(lookupCall.url).search, "");
    assert.equal(lookupCall.url.includes("001090012345"), false);
    assert.deepEqual(lookupCall.body, {
      tax_code: "001090012345",
      include_industries: true,
      include_fuzzy_matches: false,
      force_refresh: false,
    });

    // Watchlist query params
    assert.equal(new URL(calls[3]!.url).search, "");
    assert.equal(new URL(calls[4]!.url).search, "?limit=50&offset=100");

    // Add watchlist trimmed label
    assert.deepEqual(calls[5]!.body, {
      subscription_id: "01950000-0000-7000-8000-000000000050",
      items: [
        { tax_code: "0101234567", label: "Vendor A" },
        { tax_code: "0101234567-001", label: null },
      ],
    });

    // Validation rejections before network call
    const beforeValidationCount = calls.length;
    await assert.rejects(
      () => client.checkBusinessRisk({ tax_code: "٠١٢٣٤٥٦٧٨٩" }),
      RangeError
    );
    await assert.rejects(
      () =>
        client.checkInvoiceVendorRisk({
          tax_code: "0101234567",
          invoice_date: "2025-02-30",
        }),
      RangeError
    );
    await assert.rejects(
      () =>
        client.checkInvoiceVendorRisk({
          tax_code: "0101234567",
          invoice_date: "2025-07-15",
          invoice_amount_vnd: -100,
        }),
      RangeError
    );
    await assert.rejects(() => client.listMstWatchlist({ limit: 0 }), RangeError);
    await assert.rejects(() => client.listMstWatchlist({ limit: 501 }), RangeError);
    await assert.rejects(() => client.listMstWatchlist({ offset: -1 }), RangeError);
    await assert.rejects(() => client.listMstWatchlist({ offset: 10001 }), RangeError);
    await assert.rejects(
      () => client.addMstWatchlist({ items: [] }),
      RangeError
    );
    await assert.rejects(
      () => client.deleteMstWatchlistItem("not-a-uuid"),
      RangeError
    );
    await assert.rejects(
      () =>
        client.createBusinessRiskCorrection({
          tax_code: "0101234567",
          evidence_note: "   ",
        }),
      RangeError
    );
    assert.equal(calls.length, beforeValidationCount);
  });

  it("supports flexible subscribeChanges (doc_uris-only, in_app_only, business_risk_mst) and rejects non-HTTPS webhook_url", async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    const mockFetch: typeof globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      sentBodies.push(body);
      const isInApp = body["delivery_mode"] === "in_app_only" || body["webhook_url"] == null;
      return new Response(
        JSON.stringify({
          subscription_id: "01950000-0000-7000-8000-000000000070",
          domains: (body["domains"] as string[] | undefined) ?? [],
          doc_uris: (body["doc_uris"] as string[] | undefined) ?? [],
          entity_profile_id: null,
          webhook_url_host: isInApp ? null : "hooks.example.com",
          signing_secret_once: isInApp ? null : "whsec_generated_123456789012345678901234",
          subscription_scope: body["subscription_scope"],
          delivery_mode: body["delivery_mode"],
          created_at: "2026-12-17T09:10:00Z",
        }),
        { status: 201, headers: { "content-type": "application/json" } }
      );
    };

    const client = new DosLawClient({ apiKey: "dos_sk_test_key", fetch: mockFetch });

    // 1. doc_uris-only + in_app_only (nullable webhook_url_host & signing_secret_once)
    const docOnly = await client.subscribeChanges({
      doc_uris: ["vn/nd/2020/123-nd-cp"],
      delivery_mode: "in_app_only",
    });
    assert.equal(docOnly.webhook_url_host, null);
    assert.equal(docOnly.signing_secret_once, null);
    assert.deepEqual(sentBodies[0], {
      doc_uris: ["vn/nd/2020/123-nd-cp"],
      delivery_mode: "in_app_only",
    });

    // 2. business_risk_mst scope without domains or doc_uris
    const mstOnly = await client.subscribeChanges({
      subscription_scope: "business_risk_mst",
      delivery_mode: "in_app_only",
      webhook_url: null,
    });
    assert.equal(mstOnly.subscription_scope, "business_risk_mst");
    assert.equal(mstOnly.webhook_url_host, null);

    // 3. both scope with HTTPS webhook
    const bothSub = await client.subscribeChanges({
      domains: ["tax"],
      subscription_scope: "both",
      delivery_mode: "webhook",
      webhook_url: "https://hooks.example.com/dos-law",
    });
    assert.equal(bothSub.webhook_url_host, "hooks.example.com");

    // Validation rejections
    const beforeRejectCount = sentBodies.length;
    await assert.rejects(
      () =>
        client.subscribeChanges({
          domains: ["tax"],
          webhook_url: "http://insecure.example.com/hook",
        }),
      RangeError
    );
    await assert.rejects(
      () =>
        client.subscribeChanges({
          domains: ["tax"],
          webhook_url: "https://user:pass@example.com/hook",
        }),
      RangeError
    );
    await assert.rejects(
      () =>
        client.subscribeChanges({
          domains: ["tax"],
          delivery_mode: "webhook",
        }),
      RangeError
    );
    await assert.rejects(
      () =>
        client.subscribeChanges({
          domains: ["tax"],
          delivery_mode: "in_app_only",
          webhook_url: "https://hooks.example.com/hook",
        }),
      RangeError
    );
    await assert.rejects(
      () => client.subscribeChanges({ domains: [], doc_uris: [] }),
      RangeError
    );
    assert.equal(sentBodies.length, beforeRejectCount);
  });

  it("parses CompareVersionsResponse Wave 2 word_diff_ops and amendment provenance fields", async () => {
    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: async () =>
        new Response(
          JSON.stringify({
            node_uri: "vn/nd/2020/123-nd-cp/art-10",
            date_a: "2024-01-01",
            date_b: "2025-07-01",
            version_a_id: "01950000-0000-7000-8000-000000000001",
            version_b_id: "01950000-0000-7000-8000-000000000002",
            changed: true,
            diff_hunks: [{ op: "replace", text_a: "20 triệu", text_b: "5 triệu" }],
            word_diff_ops: [
              { type: "delete", text: "20" },
              { type: "insert", text: "5" },
              { type: "equal", text: " triệu" },
            ],
            amending_doc_number: "70/2025/ND-CP",
            amending_doc_uri: "vn/nd/2025/70-nd-cp",
            amendment_effective_date: "2025-06-01",
            prior_version_date: "2022-07-01",
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        ),
    });

    const diff = await client.compareVersions({
      node_uri: "vn/nd/2020/123-nd-cp/art-10",
      date_a: "2024-01-01",
      date_b: "2025-07-01",
    });
    assert.equal(diff.word_diff_ops?.length, 3);
    assert.equal(diff.word_diff_ops?.[1]?.type, "insert");
    assert.equal(diff.amending_doc_number, "70/2025/ND-CP");
    assert.equal(diff.amending_doc_uri, "vn/nd/2025/70-nd-cp");
    assert.equal(diff.amendment_effective_date, "2025-06-01");
    assert.equal(diff.prior_version_date, "2022-07-01");
  });

  it("supports assessRegulatoryImpact (POST /compliance/impact), enforces strict validation, and does not auto-retry", async () => {
    const calls: Array<{ method?: string; path: string; body: Record<string, unknown> }> = [];
    let statusToReturn = 200;
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      calls.push({
        method: init?.method,
        path: new URL(String(input)).pathname,
        body,
      });
      if (statusToReturn !== 200) {
        return new Response(
          JSON.stringify({
            error: { code: "RATE_LIMITED", message: "Too many requests" },
          }),
          {
            status: statusToReturn,
            headers: { "content-type": "application/json", "retry-after": "1" },
          }
        );
      }
      return new Response(
        JSON.stringify({
          target_uri: (body["node_uri"] ?? body["doc_uri"]) as string,
          date_a: body["date_a"],
          date_b: body["date_b"],
          impact_level: "high",
          added_obligations: [
            {
              rule_id: "01950000-0000-7000-8000-000000000101",
              rule_code: "EINVOICE_POS_2025",
              domain: "e-invoices",
              title: "Mandatory POS e-invoice issuance",
              due_date: "2025-06-01",
              status: "human_approved",
              source_version_ids: ["01950000-0000-7000-8000-000000000201"],
              details_jsonb: { threshold_vnd: 1_000_000_000 },
            },
          ],
          modified_obligations: [
            {
              rule_code: "VAT_NONCASH_THRESHOLD",
              domain: "tax",
              title: "Non-cash payment threshold for VAT deduction",
              before: {
                rule_id: "01950000-0000-7000-8000-000000000102",
                rule_code: "VAT_NONCASH_THRESHOLD",
                domain: "tax",
                title: "Non-cash payment threshold",
                due_date: null,
                status: "human_approved",
                source_version_ids: ["01950000-0000-7000-8000-000000000202"],
                details_jsonb: { threshold_vnd: 20_000_000 },
              },
              after: {
                rule_id: "01950000-0000-7000-8000-000000000103",
                rule_code: "VAT_NONCASH_THRESHOLD",
                domain: "tax",
                title: "Non-cash payment threshold",
                due_date: "2025-07-01",
                status: "human_approved",
                source_version_ids: ["01950000-0000-7000-8000-000000000203"],
                details_jsonb: { threshold_vnd: 5_000_000 },
              },
              changed_fields: ["due_date", "details_jsonb.threshold_vnd"],
              change_summary: "Threshold lowered from 20M VND to 5M VND.",
            },
          ],
          removed_obligations: [],
          affected_rule_codes: ["EINVOICE_POS_2025", "VAT_NONCASH_THRESHOLD"],
          action_items: ["Update ERP non-cash VAT threshold to 5M VND."],
          transition_notes: ["Transitional grace period ends 2025-07-01."],
          diff_summary: {
            node_uri: "vn/nd/2020/123-nd-cp/art-10",
            version_a_id: "01950000-0000-7000-8000-000000000301",
            version_b_id: "01950000-0000-7000-8000-000000000302",
            changed: true,
            added_hunks: 1,
            deleted_hunks: 0,
            replaced_hunks: 1,
            amending_doc_number: "70/2025/ND-CP",
            amending_doc_uri: "vn/nd/2025/70-nd-cp",
            amendment_effective_date: "2025-06-01",
          },
          source_version_ids: [
            "01950000-0000-7000-8000-000000000201",
            "01950000-0000-7000-8000-000000000203",
          ],
          human_review_required: true,
          warnings: [],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
      maxRetries: 3,
      sleep: async () => {},
    });

    // 1. node_uri + inline entity_profile + domains
    const res1 = await client.assessRegulatoryImpact({
      node_uri: "vn/nd/2020/123-nd-cp/art-10",
      date_a: "2024-01-01",
      date_b: "2025-07-01",
      entity_profile: { entity_type: "sme", annual_revenue_vnd: 5_000_000_000 },
      domains: [" tax ", "e-invoices"],
    });
    assert.equal(res1.impact_level, "high");
    assert.equal(res1.human_review_required, true);
    assert.equal(res1.added_obligations.length, 1);
    assert.equal(res1.modified_obligations.length, 1);
    assert.equal(res1.diff_summary.amending_doc_number, "70/2025/ND-CP");
    assert.equal(calls[0]!.method, "POST");
    assert.equal(calls[0]!.path, "/v1/law/compliance/impact");
    assert.deepEqual(calls[0]!.body, {
      node_uri: "vn/nd/2020/123-nd-cp/art-10",
      date_a: "2024-01-01",
      date_b: "2025-07-01",
      entity_profile: { entity_type: "sme", annual_revenue_vnd: 5_000_000_000 },
      domains: ["tax", "e-invoices"],
    });

    // 2. doc_uri + project_id (same-day date_a === date_b allowed)
    await client.assessRegulatoryImpact({
      doc_uri: "vn/nd/2020/123-nd-cp",
      date_a: "2025-07-01",
      date_b: "2025-07-01",
      project_id: "01950000-0000-7000-8000-000000000099",
    });
    assert.deepEqual(calls[1]!.body, {
      doc_uri: "vn/nd/2020/123-nd-cp",
      date_a: "2025-07-01",
      date_b: "2025-07-01",
      project_id: "01950000-0000-7000-8000-000000000099",
    });

    // 3. entity_profile_id
    await client.assessRegulatoryImpact({
      doc_uri: "vn/nd/2020/123-nd-cp",
      date_a: "2024-01-01",
      date_b: "2025-07-01",
      entity_profile_id: "01950000-0000-7000-8000-000000000088",
    });
    assert.equal(calls.length, 3);

    // 4. Non-retryable POST: 429 must NOT retry
    statusToReturn = 429;
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme" },
        }),
      (err: unknown) => err instanceof DosLawApiError && err.status === 429
    );
    assert.equal(calls.length, 4);

    // 5. Strict client-side validation (zero network calls)
    statusToReturn = 200;
    const beforeReject = calls.length;

    // Missing node_uri and doc_uri
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme" },
        }),
      RangeError
    );

    // Invalid node_uri
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          node_uri: "not-a-valid-uri",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme" },
        }),
      RangeError
    );

    // Node URI passed to doc_uri (must be document-level URI)
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp/art-10",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme" },
        }),
      RangeError
    );

    // Missing entity_profile, entity_profile_id, and project_id
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
        }),
      RangeError
    );

    // Invalid UUIDs
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile_id: "not-a-uuid",
        }),
      RangeError
    );
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          project_id: "not-a-uuid",
        }),
      RangeError
    );

    // Invalid dates & date_a > date_b
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2025-02-30",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme" },
        }),
      RangeError
    );
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2025-07-02",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme" },
        }),
      (err: unknown) => err instanceof RangeError && /date_a/i.test(err.message)
    );

    // Strictly reject tenant_org_id (top-level and nested) + unknown entity_profile keys + invalid entity_profile & domains
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme" },
          tenant_org_id: "01950000-0000-7000-8000-000000000000",
        } as Parameters<DosLawClient["assessRegulatoryImpact"]>[0]),
      (err: unknown) => err instanceof RangeError && /tenant_org_id/i.test(err.message)
    );
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: {
            entity_type: "sme",
            tenant_org_id: "spoofed",
          } as unknown as { entity_type: "sme" },
        }),
      (err: unknown) => err instanceof RangeError && /tenant_org_id/i.test(err.message)
    );
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: {
            entity_type: "sme",
            extra_field: "nope",
          } as unknown as { entity_type: "sme" },
        }),
      RangeError
    );
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme", industry_code: "   " },
        }),
      RangeError
    );
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme", region_code: "" },
        }),
      RangeError
    );
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme", annual_revenue_vnd: -1 },
        }),
      RangeError
    );
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme", employee_count: 1e20 },
        }),
      RangeError
    );
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme" },
          domains: ["tax", "   "],
        }),
      RangeError
    );
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme" },
          domains: Array.from({ length: 21 }, (_, i) => `d${i}`),
        }),
      RangeError
    );

    assert.equal(calls.length, beforeReject);
  });

  it("supports #11148 impact_basis, operative_amending_acts, and VBHN consolidated source fields on assessRegulatoryImpact", async () => {
    assert.deepEqual(REGULATORY_IMPACT_BASES, [
      "mapped_obligations",
      "unmapped_text_change",
      "no_change",
    ]);

    const operativeAct: OperativeAmendingAct = {
      doc_uri: "vn/nd/2025/70-nd-cp",
      doc_number: "70/2025/NĐ-CP",
      effective_date: "2025-06-01",
      relation_type: "amends",
      affected_node_uris: ["vn/nd/2020/123-nd-cp/art-10"],
    };
    const basis: RegulatoryImpactBasis = "unmapped_text_change";
    const diffSummary: RegulatoryImpactDiffSummary = {
      node_uri: "vn/nd/2020/123-nd-cp/art-10",
      version_a_id: "01950000-0000-7000-8000-000000000301",
      version_b_id: "01950000-0000-7000-8000-000000000302",
      changed: true,
      added_hunks: 1,
      deleted_hunks: 0,
      replaced_hunks: 1,
      amending_doc_number: "70/2025/NĐ-CP",
      amending_doc_uri: "vn/nd/2025/70-nd-cp",
      amendment_effective_date: "2025-06-01",
      operative_amending_acts: [operativeAct],
      consolidated_source_doc_number: "01/VBHN-BTC",
      consolidated_source_doc_uri: "vn/vbhn/2025/01-vbhn-btc",
      consolidated_source_effective_date: "2025-07-01",
    };
    const mockResponse: AssessRegulatoryImpactResponse = {
      target_uri: "vn/nd/2020/123-nd-cp/art-10",
      date_a: "2025-01-01",
      date_b: "2025-07-01",
      impact_level: "medium",
      impact_basis: basis,
      added_obligations: [],
      modified_obligations: [],
      removed_obligations: [],
      affected_rule_codes: [],
      action_items: ["Review unmapped statutory text change."],
      transition_notes: [],
      diff_summary: diffSummary,
      source_version_ids: ["01950000-0000-7000-8000-000000000302"],
      human_review_required: true,
      warnings: [],
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: async () =>
        new Response(JSON.stringify(mockResponse), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });

    const res = await client.assessRegulatoryImpact({
      node_uri: "vn/nd/2020/123-nd-cp/art-10",
      date_a: "2025-01-01",
      date_b: "2025-07-01",
      entity_profile: { entity_type: "sme" },
    });

    assert.equal(res.impact_basis, "unmapped_text_change");
    assert.deepEqual(res.diff_summary.operative_amending_acts, [operativeAct]);
    assert.equal(res.diff_summary.consolidated_source_doc_number, "01/VBHN-BTC");
    assert.equal(
      res.diff_summary.consolidated_source_doc_uri,
      "vn/vbhn/2025/01-vbhn-btc"
    );
    assert.equal(res.diff_summary.consolidated_source_effective_date, "2025-07-01");
    assert.equal(res.diff_summary.amending_doc_number, "70/2025/NĐ-CP");
  });
});
