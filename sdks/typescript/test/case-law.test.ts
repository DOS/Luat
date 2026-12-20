import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ANLE_SOURCE_URL_PREFIX,
  CANONICAL_MCP_TOOL_NAMES,
  CASE_LAW_DOMAINS,
  CASE_LAW_MCP_TOOL_NAMES,
  CASE_LAW_SLUG_REGEX,
  CASE_LAW_STATUSES,
  DosLawClient,
  DosLawMcpClient,
  EXPECTED_MCP_TOOL_COUNT,
  isValidCaseLawSlug,
  type CaseLawPrecedentDetail,
  type CaseLawSearchOutput,
} from "../src/index.js";

const SAMPLE_SUMMARY = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "an-le-so-01-2016-al",
  precedent_number: "01/2016/AL",
  title: "Án lệ số 01/2016/AL về vụ án giết người",
  decision_number: "220/QĐ-CA",
  promulgated_date: "2016-04-06",
  effective_date: "2016-06-01",
  status: "active" as const,
  domain_slug: "hinh-su" as const,
  legal_issue: "Xác định đồng phạm trong vụ án giết người",
  situation_summary: "Bị cáo thuê người đánh gây thương tích dẫn đến chết người.",
  legal_solution: "Truy cứu trách nhiệm hình sự về tội giết người.",
  source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND0001",
  updated_at: "2026-12-19T00:00:00.000Z",
  legal_basis_count: 1,
  linked_legal_basis_count: 1,
};

const SAMPLE_SEARCH_OUTPUT: CaseLawSearchOutput = {
  items: [SAMPLE_SUMMARY],
  total: 1,
  page: 1,
  limit: 20,
  facets: {
    domains: [{ domain_slug: "hinh-su", count: 1 }],
    statuses: [{ status: "active", count: 1 }],
    years: [{ year: 2016, count: 1 }],
  },
};

const SAMPLE_DETAIL: CaseLawPrecedentDetail = {
  ...SAMPLE_SUMMARY,
  full_text: "Toàn văn Án lệ số 01/2016/AL...",
  legal_bases: [
    {
      id: "22222222-2222-4222-8222-222222222222",
      citation_text: "Điều 93 Bộ luật Hình sự năm 1999",
      doc_uri: "vn/bl/1999/15-1999-qh10",
      node_uri: "vn/bl/1999/15-1999-qh10/art-93",
      linked_doc_title: "Bộ luật Hình sự 1999",
      ordinal: 0,
    },
  ],
};

describe("Case Law (Án lệ) constants and slug validation", () => {
  it("exports canonical constants and exposes 16 canonical MCP tools in v0.16.0", () => {
    assert.deepEqual(CASE_LAW_STATUSES, ["active", "superseded", "revoked"]);
    assert.deepEqual(CASE_LAW_DOMAINS, [
      "dan-su",
      "hinh-su",
      "hanh-chinh",
      "kinh-doanh-thuong-mai",
      "lao-dong",
      "hon-nhan-gia-dinh",
      "dat-dai",
      "thue-tai-chinh",
      "khac",
    ]);
    assert.equal(ANLE_SOURCE_URL_PREFIX, "https://anle.toaan.gov.vn/");
    assert.deepEqual(CASE_LAW_MCP_TOOL_NAMES, [
      "search_precedents",
      "get_precedent",
    ]);
    assert.equal(CASE_LAW_SLUG_REGEX.test("an-le-so-01-2016-al"), true);
    // Stage B (v0.16.0): default canonical MCP tool count includes search_precedents (#13) and get_precedent (#14).
    assert.equal(CANONICAL_MCP_TOOL_NAMES.length, 16);
    assert.equal(EXPECTED_MCP_TOOL_COUNT, 16);
    assert.equal(CANONICAL_MCP_TOOL_NAMES[12], "search_precedents");
    assert.equal(CANONICAL_MCP_TOOL_NAMES[13], "get_precedent");
  });

  it("validates case-law slugs strictly (trimmed, 1..160 lowercase kebab-case ASCII)", () => {
    assert.equal(isValidCaseLawSlug("a"), true);
    assert.equal(isValidCaseLawSlug("an-le-so-01-2016-al"), true);
    assert.equal(isValidCaseLawSlug("  an-le-so-70-2023-al  "), true);
    assert.equal(isValidCaseLawSlug("a".repeat(160)), true);

    assert.equal(isValidCaseLawSlug(""), false);
    assert.equal(isValidCaseLawSlug("   "), false);
    assert.equal(isValidCaseLawSlug("a".repeat(161)), false);
    assert.equal(isValidCaseLawSlug("An-Le-01"), false);
    assert.equal(isValidCaseLawSlug("an_le_01"), false);
    assert.equal(isValidCaseLawSlug("-an-le-01"), false);
    assert.equal(isValidCaseLawSlug("an-le-01-"), false);
    assert.equal(isValidCaseLawSlug("an--le-01"), false);
    assert.equal(isValidCaseLawSlug("án-lệ-01"), false);
    assert.equal(isValidCaseLawSlug("../etc/passwd"), false);
    assert.equal(isValidCaseLawSlug("an-le/01"), false);
    assert.equal(isValidCaseLawSlug(null as unknown as string), false);
    assert.equal(isValidCaseLawSlug(undefined as unknown as string), false);
  });
});

describe("DosLawClient Case Law REST methods", () => {
  it("calls GET /case-law with no query parameters when input is omitted", async () => {
    const requests: Array<{ url: string; method: string }> = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      requests.push({ url: String(input), method: init?.method ?? "GET" });
      return new Response(JSON.stringify(SAMPLE_SEARCH_OUTPUT), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });
    const res = await client.searchCaseLawPrecedents();

    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.method, "GET");
    assert.equal(requests[0]!.url, "https://api.dos.ai/v1/law/case-law");
    assert.equal(res.total, 1);
    assert.equal(res.items[0]?.slug, "an-le-so-01-2016-al");
  });

  it("serializes all validated query parameters for GET /case-law", async () => {
    let capturedUrl = "";
    const mockFetch: typeof globalThis.fetch = async (input) => {
      capturedUrl = String(input);
      return new Response(JSON.stringify(SAMPLE_SEARCH_OUTPUT), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });
    await client.searchCaseLawPrecedents({
      q: "  hợp đồng đặt cọc  ",
      domain: "dan-su",
      status: "active",
      year: 2023,
      doc_uri: "  vn/bl/2015/91-2015-qh13  ",
      page: 2,
      limit: 10,
    });

    const parsed = new URL(capturedUrl);
    assert.equal(parsed.pathname, "/v1/law/case-law");
    assert.equal(parsed.searchParams.get("q"), "hợp đồng đặt cọc");
    assert.equal(parsed.searchParams.get("domain"), "dan-su");
    assert.equal(parsed.searchParams.get("status"), "active");
    assert.equal(parsed.searchParams.get("year"), "2023");
    assert.equal(parsed.searchParams.get("doc_uri"), "vn/bl/2015/91-2015-qh13");
    assert.equal(parsed.searchParams.get("page"), "2");
    assert.equal(parsed.searchParams.get("limit"), "10");
  });

  it("rejects invalid searchCaseLawPrecedents parameters client-side before fetch", async () => {
    let fetchCalled = false;
    const mockFetch: typeof globalThis.fetch = async () => {
      fetchCalled = true;
      return new Response("{}", { status: 200 });
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });

    const invalidInputs: Array<Record<string, unknown>> = [
      { q: "" },
      { q: "   " },
      { q: "x".repeat(301) },
      { q: 123 },
      { domain: "unknown-domain" },
      { status: "archived" },
      { year: 1999 },
      { year: 2101 },
      { year: 2023.5 },
      { year: Number.NaN },
      { doc_uri: "not-a-uri" },
      { doc_uri: "vn/bl/2015/91-2015-qh13/art-10" }, // node URI, not document URI
      { page: 0 },
      { page: 201 },
      { page: 1.5 },
      { limit: 0 },
      { limit: 51 },
      { limit: 10.2 },
    ];

    for (const invalid of invalidInputs) {
      await assert.rejects(
        () => client.searchCaseLawPrecedents(invalid as never),
        RangeError,
        `Expected RangeError for ${JSON.stringify(invalid)}`
      );
    }

    await assert.rejects(
      () => client.searchCaseLawPrecedents(null as never),
      RangeError
    );
    await assert.rejects(
      () => client.searchCaseLawPrecedents([] as never),
      RangeError
    );
    assert.equal(fetchCalled, false);
  });

  it("calls GET /case-law/:slug with trimmed validated slug and rejects invalid slugs client-side", async () => {
    const urls: string[] = [];
    const mockFetch: typeof globalThis.fetch = async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify(SAMPLE_DETAIL), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });

    const detail = await client.getCaseLawPrecedent("  an-le-so-01-2016-al  ");
    assert.equal(urls.length, 1);
    assert.equal(
      urls[0],
      "https://api.dos.ai/v1/law/case-law/an-le-so-01-2016-al"
    );
    assert.equal(detail.legal_bases.length, 1);

    for (const badSlug of ["", "   ", "UPPER", "../x", "a".repeat(161)]) {
      await assert.rejects(
        () => client.getCaseLawPrecedent(badSlug),
        RangeError
      );
    }
    assert.equal(urls.length, 1);
  });
});

describe("DosLawMcpClient Case Law MCP methods", () => {
  it("invokes search_precedents and get_precedent with validated arguments", async () => {
    const rpcCalls: Array<{ name: string; arguments: Record<string, unknown> }> =
      [];
    const mockFetch: typeof globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as {
        id: number;
        params: { name: string; arguments: Record<string, unknown> };
      };
      rpcCalls.push(body.params);
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            content: [{ type: "text", text: "{}" }],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });

    await mcp.searchPrecedents();
    await mcp.searchPrecedents({
      q: "  án lệ tranh chấp đất đai  ",
      domain: "dat-dai",
      status: "active",
      year: 2024,
      doc_uri: "vn/luat/2024/31-2024-qh15",
      page: 1,
      limit: 5,
    });
    await mcp.getPrecedent({ slug: "  an-le-so-01-2016-al  " });

    assert.equal(rpcCalls.length, 3);
    assert.deepEqual(rpcCalls[0], {
      name: "search_precedents",
      arguments: {},
    });
    assert.deepEqual(rpcCalls[1], {
      name: "search_precedents",
      arguments: {
        q: "án lệ tranh chấp đất đai",
        domain: "dat-dai",
        status: "active",
        year: 2024,
        doc_uri: "vn/luat/2024/31-2024-qh15",
        page: 1,
        limit: 5,
      },
    });
    assert.deepEqual(rpcCalls[2], {
      name: "get_precedent",
      arguments: { slug: "an-le-so-01-2016-al" },
    });
  });

  it("rejects invalid searchPrecedents and getPrecedent inputs before calling fetch", async () => {
    let fetchCalled = false;
    const mockFetch: typeof globalThis.fetch = async () => {
      fetchCalled = true;
      return new Response("{}", { status: 200 });
    };

    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });

    await assert.rejects(
      () => mcp.searchPrecedents({ year: 1990 }),
      RangeError
    );
    await assert.rejects(
      () => mcp.searchPrecedents({ limit: 51 }),
      RangeError
    );
    await assert.rejects(
      () => mcp.getPrecedent({ slug: "INVALID_SLUG" }),
      RangeError
    );
    await assert.rejects(
      () => mcp.getPrecedent(null as never),
      RangeError
    );
    assert.equal(fetchCalled, false);
  });
});
