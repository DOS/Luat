import { describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  DosLawApiError,
  DosLawClient,
  DosLawMcpClient,
  HS_CODE_LEVELS,
  HS_FTA_REGIMES,
  HS_MCP_TOOL_NAMES,
  HS_TARIFF_CURRENCIES,
  HS_TARIFF_REGIMES,
  isHsFtaRegime,
  isSafeHsSourceUrl,
  isValidHsChapter,
  isValidHsCode,
  normalizeHsCodeInput,
  type HsCodeDetail,
  type HsCodeSearchResponse,
  type HsTariffCalculateResponse,
} from "../src/index.js";

const SAMPLE_HS_SUMMARY = {
  code: "84713020",
  code_formatted: "8471.30.20",
  parent_code: "847130",
  level: 8 as const,
  chapter: "84",
  description_vi: "Máy tính xách tay kể cả notebook và subnotebook",
  description_en: "Laptops including notebooks and subnotebooks",
  unit_vi: "Cái/chiếc",
  unit_en: "Unit",
  source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
  source_url: "https://customs.gov.vn/index.jsp?pageId=5281",
  valid_range: ["2023-07-15", null] as [string, string | null],
  mfn_rate_pct: 0,
  mfn_rate_text: "0%",
  best_fta_regime: "ATIGA" as const,
  best_fta_rate_pct: 0,
  best_fta_rate_text: "0%",
  best_fta_co_form: "Form D",
  updated_at: "2026-12-20T00:00:00.000Z",
};

const SAMPLE_SEARCH_RESPONSE: HsCodeSearchResponse = {
  items: [SAMPLE_HS_SUMMARY],
  total: 1,
  page: 1,
  limit: 20,
  as_of: "2026-12-21",
};

const SAMPLE_RATE = {
  id: "rate-84713020-evfta",
  hs_code: "84713020",
  regime: "EVFTA" as const,
  rate_pct: 0,
  rate_text: "0%",
  in_quota_rate_pct: null,
  out_quota_rate_pct: null,
  co_form: "EUR.1 / REX",
  source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
  source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158612",
  notes: null,
  effective_year: 2026,
  is_overlay: false,
  valid_range: ["2026-01-01", "2026-12-31"] as [string, string | null],
  updated_at: "2026-12-20T00:00:00.000Z",
};

const SAMPLE_DETAIL_RESPONSE: HsCodeDetail = {
  ...SAMPLE_HS_SUMMARY,
  as_of: "2026-12-21",
  breadcrumb: [
    {
      code: "84",
      code_formatted: "84",
      level: 2,
      description_vi: "Lò phản ứng hạt nhân, nồi hơi, máy và thiết bị cơ khí",
      description_en: "Nuclear reactors, boilers, machinery and mechanical appliances",
    },
    {
      code: "8471",
      code_formatted: "84.71",
      level: 4,
      description_vi: "Máy xử lý dữ liệu tự động và các khối chức năng của chúng",
      description_en: "Automatic data processing machines and units thereof",
    },
  ],
  children: [],
  rates: [SAMPLE_RATE],
  best_preferential_rate: SAMPLE_RATE,
};

const SAMPLE_CALCULATE_RESPONSE: HsTariffCalculateResponse = {
  hs_code: "84713020",
  code_formatted: "8471.30.20",
  description_vi: "Máy tính xách tay kể cả notebook và subnotebook",
  regime: "EVFTA",
  co_form: "EUR.1 / REX",
  as_of: "2026-12-21",
  cif_value: 1000,
  currency: "USD",
  exchange_rate_vnd: 25400,
  cif_value_vnd: 25400000,
  import_duty_rate_pct: 0,
  import_duty_rate_text: "0%",
  import_duty_vnd: 0,
  sct_rate_pct: 0,
  sct_vnd: 0,
  vat_rate_pct: 10,
  vat_rate_text: "10%",
  vat_vnd: 2540000,
  total_tax_vnd: 2540000,
  landed_cost_vnd: 27940000,
  source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
  notes: "Requires valid EUR.1 or REX self-certification.",
};

async function withLoopbackServer(
  handler: http.RequestListener,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

describe("HS Tariff constants and helper validators", () => {
  it("exports all 21 tariff regimes, 16 FTA regimes, levels, currencies, and MCP tool names", () => {
    assert.equal(HS_TARIFF_REGIMES.length, 21);
    assert.equal(HS_FTA_REGIMES.length, 16);
    assert.deepEqual(HS_TARIFF_REGIMES, [
      "MFN",
      "NORMAL",
      "EXPORT",
      "VAT",
      "SCT",
      "ATIGA",
      "ACFTA",
      "AJCEP",
      "VJEPA",
      "AKFTA",
      "AANZFTA",
      "AIFTA",
      "VKFTA",
      "VCFTA",
      "VN_EAEU",
      "CPTPP",
      "EVFTA",
      "UKVFTA",
      "RCEP",
      "AHKFTA",
      "VIFTA",
    ]);
    assert.deepEqual(HS_CODE_LEVELS, [2, 4, 6, 8]);
    assert.deepEqual(HS_TARIFF_CURRENCIES, ["VND", "USD"]);
    assert.deepEqual(HS_MCP_TOOL_NAMES, ["search_hs_codes", "get_hs_tariff"]);

    for (const nonFta of ["MFN", "NORMAL", "EXPORT", "VAT", "SCT"] as const) {
      assert.equal(isHsFtaRegime(nonFta), false);
    }
    for (const fta of HS_FTA_REGIMES) {
      assert.equal(isHsFtaRegime(fta), true);
    }
    assert.equal(isHsFtaRegime("UNKNOWN"), false);
    assert.equal(isHsFtaRegime("evfta"), false);
    assert.equal(isHsFtaRegime(""), false);
  });

  it("normalizes and validates HS codes strictly (ASCII 2/4/6/8 digits, dot/space separators)", () => {
    assert.equal(normalizeHsCodeInput("01"), "01");
    assert.equal(normalizeHsCodeInput("0101"), "0101");
    assert.equal(normalizeHsCodeInput("010121"), "010121");
    assert.equal(normalizeHsCodeInput("01012100"), "01012100");
    assert.equal(normalizeHsCodeInput("0101.21.00"), "01012100");
    assert.equal(normalizeHsCodeInput("8471 30 20"), "84713020");
    assert.equal(normalizeHsCodeInput("  8471.30.20  "), "84713020");
    assert.equal(normalizeHsCodeInput("84.71"), "8471");

    assert.equal(isValidHsCode("0101.21.00"), true);
    assert.equal(isValidHsCode("8471 30 20"), true);
    assert.equal(isValidHsCode("01"), true);

    const invalidInputs = [
      "",
      "   ",
      "...",
      "0",
      "010",
      "01012",
      "0101210",
      "010121000",
      "0101..21",
      "../0101",
      "..\\0101",
      "0101/21",
      "0101\\21",
      "0101-21",
      "8471a020",
      "HS8471",
      "０１０１", // Fullwidth Unicode digits
      "٠١٠١", // Arabic-Indic digits
      "8471\u00a030", // Non-breaking space
      "8471\n30",
      "8471\r30",
      "8471\t30",
      "8471\x0030",
      "0".repeat(40),
    ];

    for (const raw of invalidInputs) {
      assert.equal(
        normalizeHsCodeInput(raw),
        null,
        `Expected null for ${JSON.stringify(raw)}`
      );
      assert.equal(
        isValidHsCode(raw),
        false,
        `Expected false for ${JSON.stringify(raw)}`
      );
    }
    assert.equal(normalizeHsCodeInput(null as never), null);
    assert.equal(normalizeHsCodeInput(8471 as never), null);
  });

  it("validates 2-digit ASCII HS chapters strictly", () => {
    assert.equal(isValidHsChapter("00"), true);
    assert.equal(isValidHsChapter("01"), true);
    assert.equal(isValidHsChapter("84"), true);
    assert.equal(isValidHsChapter("99"), true);
    assert.equal(isValidHsChapter(" 84 "), true);

    for (const bad of ["", "1", "001", "ab", "8a", "０１", "84\n", "84\t"]) {
      assert.equal(
        isValidHsChapter(bad),
        false,
        `Expected false for chapter ${JSON.stringify(bad)}`
      );
    }
    assert.equal(isValidHsChapter(84 as never), false);
  });

  it("validates HS source URLs strictly (https:// only, no userinfo/control chars)", () => {
    assert.equal(
      isSafeHsSourceUrl("https://customs.gov.vn/index.jsp?pageId=5281"),
      true
    );
    assert.equal(
      isSafeHsSourceUrl("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=1"),
      true
    );
    assert.equal(isSafeHsSourceUrl("https://wto.org/tariff/vn"), true);

    const unsafeUrls = [
      "",
      "   ",
      "http://customs.gov.vn/tariff",
      "javascript:alert(1)",
      "data:text/html,<h1>x</h1>",
      "ftp://customs.gov.vn/tariff.csv",
      "https://user:pass@customs.gov.vn/tariff",
      "https://user@customs.gov.vn/tariff",
      "https://:pass@customs.gov.vn/tariff",
      "https://customs.gov.vn/tariff with spaces",
      "https://customs.gov.vn/tariff\r\nX-Inject: 1",
      "https://customs.gov.vn/tariff\x00",
      `https://customs.gov.vn/${"a".repeat(2040)}`,
      "not-a-url",
    ];

    for (const bad of unsafeUrls) {
      assert.equal(
        isSafeHsSourceUrl(bad),
        false,
        `Expected false for URL ${JSON.stringify(bad)}`
      );
    }
    assert.equal(isSafeHsSourceUrl(null as never), false);
  });
});

describe("DosLawClient HS Tariff REST methods", () => {
  it("calls GET /hs-codes with and without validated query parameters", async () => {
    const urls: string[] = [];
    const mockFetch: typeof globalThis.fetch = async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify(SAMPLE_SEARCH_RESPONSE), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });

    const empty = await client.searchHsCodes();
    assert.equal(empty.total, 1);
    assert.equal(urls[0], "https://api.dos.ai/v1/law/hs-codes");

    const filtered = await client.searchHsCodes({
      q: "  máy tính xách tay  ",
      chapter: "84",
      level: 8,
      regime: "EVFTA",
      as_of: "2026-12-21",
      page: 2,
      limit: 25,
    });
    assert.equal(filtered.items[0]?.code, "84713020");
    const parsed = new URL(urls[1]!);
    assert.equal(parsed.pathname, "/v1/law/hs-codes");
    assert.equal(parsed.searchParams.get("q"), "máy tính xách tay");
    assert.equal(parsed.searchParams.get("chapter"), "84");
    assert.equal(parsed.searchParams.get("level"), "8");
    assert.equal(parsed.searchParams.get("regime"), "EVFTA");
    assert.equal(parsed.searchParams.get("as_of"), "2026-12-21");
    assert.equal(parsed.searchParams.get("page"), "2");
    assert.equal(parsed.searchParams.get("limit"), "25");
  });

  it("rejects invalid searchHsCodes parameters client-side before fetch", async () => {
    let fetchCalled = false;
    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: async () => {
        fetchCalled = true;
        throw new Error("should not call fetch");
      },
    });

    const invalidQueries = [
      { q: "" },
      { q: "   " },
      { q: "a".repeat(201) },
      { q: 123 },
      { chapter: "8" },
      { chapter: "847" },
      { chapter: "ab" },
      { level: 3 },
      { level: 10 },
      { regime: "INVALID_FTA" },
      { as_of: "2026-02-30" },
      { as_of: "21-12-2026" },
      { page: 0 },
      { page: 201 },
      { page: 1.5 },
      { limit: 0 },
      { limit: 51 },
      { limit: 10.5 },
    ];

    for (const invalid of invalidQueries) {
      await assert.rejects(
        () => client.searchHsCodes(invalid as never),
        RangeError,
        `Expected RangeError for ${JSON.stringify(invalid)}`
      );
    }
    await assert.rejects(() => client.searchHsCodes(null as never), RangeError);
    await assert.rejects(() => client.searchHsCodes([] as never), RangeError);
    assert.equal(fetchCalled, false);
  });

  it("calls GET /hs-codes/:code with normalized code and optional regime/as_of, and surfaces 404", async () => {
    const urls: string[] = [];
    const mockFetch: typeof globalThis.fetch = async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/99999999")) {
        return new Response(
          JSON.stringify({
            error: {
              code: "not_found",
              message: "HS code not found",
              request_id: "req_hs_404",
            },
          }),
          { status: 404, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(JSON.stringify(SAMPLE_DETAIL_RESPONSE), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });

    const detail = await client.getHsCodeDetail("8471.30.20");
    assert.equal(detail.code, "84713020");
    assert.equal(urls[0], "https://api.dos.ai/v1/law/hs-codes/84713020");

    await client.getHsCodeDetail("0101 21 00", {
      regime: "CPTPP",
      as_of: "2026-12-21",
    });
    const parsed = new URL(urls[1]!);
    assert.equal(parsed.pathname, "/v1/law/hs-codes/01012100");
    assert.equal(parsed.searchParams.get("regime"), "CPTPP");
    assert.equal(parsed.searchParams.get("as_of"), "2026-12-21");

    await assert.rejects(
      () => client.getHsCodeDetail("9999.99.99"),
      (err: unknown) => {
        assert.ok(err instanceof DosLawApiError);
        assert.equal(err.status, 404);
        assert.equal(err.code, "not_found");
        assert.equal(err.requestId, "req_hs_404");
        return true;
      }
    );

    const beforeInvalid = urls.length;
    for (const badCode of ["", "010", "../8471", "８４７１", "8471a0"]) {
      await assert.rejects(() => client.getHsCodeDetail(badCode), RangeError);
    }
    await assert.rejects(
      () => client.getHsCodeDetail("8471.30.20", null as never),
      RangeError
    );
    await assert.rejects(
      () =>
        client.getHsCodeDetail("8471.30.20", {
          regime: "NOPE" as never,
        }),
      RangeError
    );
    await assert.rejects(
      () =>
        client.getHsCodeDetail("8471.30.20", {
          as_of: "2026-02-30",
        }),
      RangeError
    );
    assert.equal(urls.length, beforeInvalid);
  });

  it("calls POST /hs-codes/calculate with normalized payload and validates USD exchange_rate_vnd & bounds", async () => {
    const requests: Array<{ url: string; method: string; body: unknown }> = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      requests.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      return new Response(JSON.stringify(SAMPLE_CALCULATE_RESPONSE), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });

    const usdResult = await client.calculateHsTariff({
      hs_code: "8471.30.20",
      cif_value: 1000,
      currency: "USD",
      exchange_rate_vnd: 25400,
      regime: "EVFTA",
      vat_rate_pct: 10,
      sct_rate_pct: 0,
      as_of: "2026-12-21",
    });
    assert.equal(usdResult.landed_cost_vnd, 27940000);
    assert.equal(requests[0]?.method, "POST");
    assert.equal(
      requests[0]?.url,
      "https://api.dos.ai/v1/law/hs-codes/calculate"
    );
    assert.deepEqual(requests[0]?.body, {
      hs_code: "84713020",
      cif_value: 1000,
      currency: "USD",
      exchange_rate_vnd: 25400,
      regime: "EVFTA",
      vat_rate_pct: 10,
      sct_rate_pct: 0,
      as_of: "2026-12-21",
    });

    await client.calculateHsTariff({
      hs_code: "8471 30 20",
      cif_value: 25_000_000,
      currency: "VND",
    });
    assert.deepEqual(requests[1]?.body, {
      hs_code: "84713020",
      cif_value: 25_000_000,
      currency: "VND",
    });

    const beforeInvalid = requests.length;
    const invalidRequests = [
      { hs_code: "../01", cif_value: 1000 },
      { hs_code: "84713020", cif_value: 0 },
      { hs_code: "84713020", cif_value: -100 },
      { hs_code: "84713020", cif_value: Number.NaN },
      { hs_code: "84713020", cif_value: Number.POSITIVE_INFINITY },
      { hs_code: "84713020", cif_value: 1e15 + 1 },
      { hs_code: "84713020", cif_value: 1000, currency: "EUR" },
      { hs_code: "84713020", cif_value: 1000, currency: "USD" }, // missing exchange_rate_vnd
      {
        hs_code: "84713020",
        cif_value: 1000,
        currency: "USD",
        exchange_rate_vnd: 0,
      },
      {
        hs_code: "84713020",
        cif_value: 1000,
        currency: "USD",
        exchange_rate_vnd: 1e9 + 1,
      },
      {
        hs_code: "84713020",
        cif_value: 1000,
        currency: "VND",
        regime: "BAD",
      },
      { hs_code: "84713020", cif_value: 1000, vat_rate_pct: -1 },
      { hs_code: "84713020", cif_value: 1000, vat_rate_pct: 101 },
      { hs_code: "84713020", cif_value: 1000, sct_rate_pct: -1 },
      { hs_code: "84713020", cif_value: 1000, sct_rate_pct: 501 },
      { hs_code: "84713020", cif_value: 1000, as_of: "2026-13-01" },
    ];

    for (const invalid of invalidRequests) {
      await assert.rejects(
        () => client.calculateHsTariff(invalid as never),
        RangeError,
        `Expected RangeError for ${JSON.stringify(invalid)}`
      );
    }
    await assert.rejects(
      () => client.calculateHsTariff(null as never),
      RangeError
    );
    assert.equal(requests.length, beforeInvalid);
  });

  it("works end-to-end against a real loopback HTTP server for all 3 REST endpoints", async () => {
    await withLoopbackServer(
      (req, res) => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        if (req.method === "GET" && url.pathname === "/v1/law/hs-codes") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(SAMPLE_SEARCH_RESPONSE));
          return;
        }
        if (
          req.method === "GET" &&
          url.pathname === "/v1/law/hs-codes/84713020"
        ) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(SAMPLE_DETAIL_RESPONSE));
          return;
        }
        if (
          req.method === "POST" &&
          url.pathname === "/v1/law/hs-codes/calculate"
        ) {
          const chunks: Buffer[] = [];
          req.on("data", (chunk: Buffer) => chunks.push(chunk));
          req.on("end", () => {
            const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            assert.equal(parsed.hs_code, "84713020");
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify(SAMPLE_CALCULATE_RESPONSE));
          });
          return;
        }
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "not_found", message: "Not found" } }));
      },
      async (baseUrl) => {
        const client = new DosLawClient({
          apiKey: "dos_sk_test_loopback",
          baseUrl: `${baseUrl}/v1/law`,
        });

        const search = await client.searchHsCodes({ q: "laptop", chapter: "84" });
        assert.equal(search.items.length, 1);

        const detail = await client.getHsCodeDetail("8471.30.20", {
          regime: "EVFTA",
        });
        assert.equal(detail.rates[0]?.regime, "EVFTA");

        const calc = await client.calculateHsTariff({
          hs_code: "8471 30 20",
          cif_value: 1000,
          currency: "USD",
          exchange_rate_vnd: 25400,
          regime: "EVFTA",
        });
        assert.equal(calc.total_tax_vnd, 2540000);
      }
    );
  });
});

describe("DosLawMcpClient HS Tariff MCP methods", () => {
  it("invokes search_hs_codes and get_hs_tariff with validated arguments and retries HTTP 503", async () => {
    const rpcCalls: Array<{ name: string; arguments: Record<string, unknown> }> =
      [];
    let attempts = 0;

    await withLoopbackServer(
      (req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
          attempts += 1;
          if (attempts === 1) {
            res.writeHead(503, {
              "content-type": "application/json",
              "retry-after": "0",
            });
            res.end(JSON.stringify({ error: "temporary overload" }));
            return;
          }
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            id: number;
            params: { name: string; arguments: Record<string, unknown> };
          };
          rpcCalls.push(body.params);
          const structured =
            body.params.name === "search_hs_codes"
              ? {
                  items: SAMPLE_SEARCH_RESPONSE.items,
                  total: SAMPLE_SEARCH_RESPONSE.total,
                  as_of: SAMPLE_SEARCH_RESPONSE.as_of,
                }
              : SAMPLE_DETAIL_RESPONSE;
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: {
                content: [{ type: "text", text: JSON.stringify(structured) }],
                structuredContent: structured,
              },
            })
          );
        });
      },
      async (baseUrl) => {
        const mcp = new DosLawMcpClient({
          apiKey: "dos_sk_test_mcp",
          endpoint: `${baseUrl}/mcp/law`,
          sleep: async () => {},
        });

        const searchRes = await mcp.searchHsCodes({
          query: "  máy tính xách tay  ",
          chapter: "84",
          level: 8,
          regime: "EVFTA",
          as_of: "2026-12-21",
          limit: 10,
        });
        assert.equal(attempts, 2);
        assert.equal(searchRes.structuredContent?.items[0]?.code, "84713020");

        const tariffRes = await mcp.getHsTariff({
          hs_code: "0101.21.00",
          regime: "ATIGA",
          as_of: "2026-12-21",
        });
        assert.equal(tariffRes.structuredContent?.code, "84713020");

        assert.deepEqual(rpcCalls, [
          {
            name: "search_hs_codes",
            arguments: {
              query: "máy tính xách tay",
              chapter: "84",
              level: 8,
              regime: "EVFTA",
              as_of: "2026-12-21",
              limit: 10,
            },
          },
          {
            name: "get_hs_tariff",
            arguments: {
              hs_code: "01012100",
              regime: "ATIGA",
              as_of: "2026-12-21",
            },
          },
        ]);
      }
    );
  });

  it("rejects invalid searchHsCodes and getHsTariff MCP inputs client-side before fetch", async () => {
    let fetchCalled = false;
    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_test_mcp",
      fetch: async () => {
        fetchCalled = true;
        throw new Error("should not call fetch");
      },
    });

    const invalidSearchInputs = [
      null,
      [],
      {},
      { query: "" },
      { query: "   " },
      { query: "a".repeat(201) },
      { query: "laptop", chapter: "8" },
      { query: "laptop", level: 5 },
      { query: "laptop", regime: "NOPE" },
      { query: "laptop", as_of: "2026-02-30" },
      { query: "laptop", limit: 0 },
      { query: "laptop", limit: 51 },
    ];

    for (const invalid of invalidSearchInputs) {
      await assert.rejects(
        () => mcp.searchHsCodes(invalid as never),
        RangeError,
        `Expected RangeError for searchHsCodes(${JSON.stringify(invalid)})`
      );
    }

    const invalidTariffInputs = [
      null,
      [],
      {},
      { hs_code: "" },
      { hs_code: "010" },
      { hs_code: "../8471" },
      { hs_code: "０１０１" },
      { hs_code: "8471.30.20", regime: "INVALID" },
      { hs_code: "8471.30.20", as_of: "2026-02-30" },
    ];

    for (const invalid of invalidTariffInputs) {
      await assert.rejects(
        () => mcp.getHsTariff(invalid as never),
        RangeError,
        `Expected RangeError for getHsTariff(${JSON.stringify(invalid)})`
      );
    }

    assert.equal(fetchCalled, false);
  });
});
