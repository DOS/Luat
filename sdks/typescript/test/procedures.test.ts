import { describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  DVCQG_SOURCE_URL_PREFIX,
  DosLawApiError,
  DosLawClient,
  DosLawMcpClient,
  PROCEDURES_MCP_TOOL_NAMES,
  PROCEDURE_CODE_OR_SLUG_RE,
  PROCEDURE_DRIFT_SEVERITIES,
  PROCEDURE_LEVELS,
  buildGetProcedureMcpPayload,
  buildSearchProceduresPayload,
  isValidDvcqgSourceUrl,
  isValidProcedureCodeOrSlug,
  type ProcedureDetail,
  type ProcedureSummary,
  type SearchProceduresResponse,
} from "../src/index.js";

const SAMPLE_PROCEDURE_SUMMARY: ProcedureSummary = {
  id: "019d2bfc-e1a1-723a-9dd8-0513fa05b150",
  dvcqg_id: "019d2bfc-e1a1-723a-9dd8-0513fa05b150",
  procedure_code: "2.002043",
  slug: "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
  name: "Đăng ký thành lập công ty cổ phần",
  formality_type: "STANDARD",
  state: "UPDATED",
  decision_number: "2370/BTC-QĐ",
  decision_date: "2026-08-24",
  publication_date: "2026-08-27",
  promulgating_agency_code: "G12",
  promulgating_agency_name: "Bộ Tài chính",
  executing_agencies: "Sở Tài chính các tỉnh, thành phố",
  is_ministry: false,
  is_province: true,
  is_ward: false,
  is_other_agency: false,
  is_full_process: true,
  is_non_territorial: false,
  is_offline_only: false,
  categories: ["Thành lập và hoạt động của doanh nghiệp"],
  source_url:
    "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
  source_updated_at: "2026-12-20T00:00:00.000Z",
  legal_basis_count: 2,
  linked_legal_basis_count: 2,
  has_drift_alert: true,
};

const SAMPLE_SEARCH_RESPONSE: SearchProceduresResponse = {
  items: [SAMPLE_PROCEDURE_SUMMARY],
  pagination: {
    page: 1,
    page_size: 20,
    total_items: 1,
    total_pages: 1,
  },
  filters: {
    q: "công ty cổ phần",
    level: "province",
    agency_code: "G12",
    category: null,
    full_process: true,
  },
};

const SAMPLE_PROCEDURE_DETAIL: ProcedureDetail = {
  ...SAMPLE_PROCEDURE_SUMMARY,
  executing_agencies_details: [
    { code: "G12.SO", name: "Sở Tài chính" },
  ],
  categories_details: [
    { code: "DN-01", name: "Thành lập và hoạt động của doanh nghiệp" },
  ],
  subject_types: [{ code: "DT1", name: "Công dân Việt Nam" }],
  results: [{ name: "Giấy chứng nhận đăng ký doanh nghiệp" }],
  execution_methods: [
    {
      submission_method: "ONLINE",
      processing_time: 3,
      processing_time_unit: "WORKING_DAY",
      description: "Nộp trực tuyến qua Cổng Dịch vụ công quốc gia.",
      fees: [
        {
          type: "FEE",
          value: 0,
          currency_name: "VNĐ",
          description: "Miễn lệ phí trực tuyến.",
        },
      ],
    },
  ],
  execution_steps: [
    {
      step_order: 1,
      name: "Nộp hồ sơ",
      description: "Chuẩn bị và nộp hồ sơ trực tuyến.",
    },
  ],
  execution_cases: [
    {
      name: "Hồ sơ đăng ký mới",
      profile_components: [
        {
          profile_component_id: "019fa6ef-0001-7000-8000-000000000001",
          code: "000.00.00.G12-001",
          name: "Giấy đề nghị đăng ký doanh nghiệp",
          original_qty: 1,
          copy_qty: 0,
          required: true,
          attachments: [
            {
              id: "019fa6f1-b43a-701e-8301-216a97fa1935",
              file_name: "Mau-giay-de-nghi-DKDN.docx",
            },
          ],
        },
      ],
    },
  ],
  requirements_and_conditions: "Đáp ứng điều kiện Luật Doanh nghiệp 2020.",
  legal_bases: [
    {
      id: "019fa6f0-0001-7000-8000-000000000001",
      raw_code: "59/2020/QH14",
      doc_number: "59/2020/QH14",
      title: "Luật Doanh nghiệp",
      ordinal: 1,
      doc_uri: "vn/luat/2020/59-2020-qh14",
      linked_doc_title: "Luật Doanh nghiệp 2020",
      effectiveness_status: "amended",
      is_partially_repealed: false,
      drift_alert: true,
      drift_severity: "amended",
      drift_message: "Văn bản căn cứ pháp lý đã được sửa đổi, bổ sung.",
    },
  ],
  attachments: [
    {
      id: "019fa6f1-b43a-701e-8301-216a97fa1935",
      dvcqg_file_id: "file-2002043-01",
      file_name: "Mau-giay-de-nghi-DKDN.docx",
      component_name: "Giấy đề nghị đăng ký doanh nghiệp",
      case_name: "Hồ sơ đăng ký mới",
      storage_uri: null,
      mime_type:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      byte_size: 48120,
      ordinal: 1,
    },
  ],
  as_of_date: "2026-12-23",
  content_sha256:
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
};

describe("Administrative Procedures (TTHC) constants & validators", () => {
  it("exports exact upstream enums and constants", () => {
    assert.deepEqual(PROCEDURE_LEVELS, ["ministry", "province", "ward"]);
    assert.deepEqual(PROCEDURE_DRIFT_SEVERITIES, [
      "expired",
      "partially_repealed",
      "amended",
      "not_yet_effective",
    ]);
    assert.equal(DVCQG_SOURCE_URL_PREFIX, "https://dichvucong.gov.vn/");
    assert.deepEqual(PROCEDURES_MCP_TOOL_NAMES, [
      "search_procedures",
      "get_procedure",
    ]);
    assert.ok(PROCEDURE_CODE_OR_SLUG_RE.test("2.002043"));
    assert.equal(PROCEDURE_CODE_OR_SLUG_RE.test(".leading"), false);
    assert.equal(PROCEDURE_CODE_OR_SLUG_RE.test("_leading"), false);
    assert.equal(PROCEDURE_CODE_OR_SLUG_RE.test("-leading"), false);
    assert.equal(PROCEDURE_CODE_OR_SLUG_RE.test("1..2"), false);
  });

  it("validates procedure codes and slugs strictly", () => {
    const validInputs = [
      "2.002043",
      "1.004912",
      " 2.002043 ",
      "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
      "1.007410_v2",
      "A",
      "a".repeat(200),
    ];
    for (const val of validInputs) {
      assert.equal(
        isValidProcedureCodeOrSlug(val),
        true,
        `expected valid: ${val}`
      );
    }

    const invalidInputs = [
      "",
      "   ",
      ".",
      "..",
      "...",
      "---",
      "___",
      ".leading",
      "_leading",
      "-leading",
      "1..2",
      "2..002043",
      "../etc/passwd",
      "2.002043/extra",
      "2.002043\\extra",
      "2.002043?foo=bar",
      "2.002043#frag",
      "2.002043 foo",
      "thủ-tục",
      "2.002043\n",
      "2.002043\x00",
      "a".repeat(201),
    ];
    for (const val of invalidInputs) {
      assert.equal(
        isValidProcedureCodeOrSlug(val),
        false,
        `expected invalid: ${JSON.stringify(val)}`
      );
    }
  });

  it("validates canonical DVCQG source URLs strictly", () => {
    assert.equal(
      isValidDvcqgSourceUrl(
        "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043"
      ),
      true
    );
    assert.equal(
      isValidDvcqgSourceUrl("https://dichvucong.gov.vn:443/p/home/test"),
      true
    );

    const invalidUrls = [
      "",
      "http://dichvucong.gov.vn/p/home/test",
      "https://sub.dichvucong.gov.vn/p/home/test",
      "https://dichvucong.gov.vn.evil.com/p/home/test",
      "https://user:pass@dichvucong.gov.vn/p/home/test",
      "https://dichvucong.gov.vn:8443/p/home/test",
      "https://dichvucong.gov.vn/p/home/test with spaces",
      "https://dichvucong.gov.vn/p/home/test\n",
      "javascript:alert(1)",
      `https://dichvucong.gov.vn/${"a".repeat(2050)}`,
    ];
    for (const url of invalidUrls) {
      assert.equal(
        isValidDvcqgSourceUrl(url),
        false,
        `expected invalid URL: ${url}`
      );
    }
  });
});

describe("DosLawClient Procedures REST methods", () => {
  it("searchProcedures sends GET /v1/law/procedures with normalized query params", async () => {
    let capturedUrl = "";
    let capturedMethod = "";
    let capturedAuth = "";

    const client = new DosLawClient({
      apiKey: "dos_sk_proc_test_001",
      fetch: async (input, init) => {
        capturedUrl = String(input);
        capturedMethod = init?.method ?? "";
        capturedAuth =
          (init?.headers as Record<string, string>)["Authorization"] ?? "";
        return new Response(JSON.stringify(SAMPLE_SEARCH_RESPONSE), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    const result = await client.searchProcedures({
      q: "  công ty cổ phần  ",
      level: "province",
      agency_code: " G12 ",
      category: "  Thành lập và hoạt động của doanh nghiệp  ",
      full_process: true,
      page: 2,
      page_size: 50,
    });

    assert.equal(capturedMethod, "GET");
    assert.equal(capturedAuth, "Bearer dos_sk_proc_test_001");
    const parsed = new URL(capturedUrl);
    assert.equal(parsed.pathname, "/v1/law/procedures");
    assert.equal(parsed.searchParams.get("q"), "công ty cổ phần");
    assert.equal(parsed.searchParams.get("level"), "province");
    assert.equal(parsed.searchParams.get("agency_code"), "G12");
    assert.equal(
      parsed.searchParams.get("category"),
      "Thành lập và hoạt động của doanh nghiệp"
    );
    assert.equal(parsed.searchParams.get("full_process"), "true");
    assert.equal(parsed.searchParams.get("page"), "2");
    assert.equal(parsed.searchParams.get("page_size"), "50");
    assert.equal(result.items[0]!.procedure_code, "2.002043");
  });

  it("searchProcedures allows omitted params", async () => {
    let capturedUrl = "";
    const client = new DosLawClient({
      apiKey: "dos_sk_proc_test_002",
      fetch: async (input) => {
        capturedUrl = String(input);
        return new Response(JSON.stringify(SAMPLE_SEARCH_RESPONSE), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    await client.searchProcedures();
    assert.equal(capturedUrl, "https://api.dos.ai/v1/law/procedures");
  });

  it("searchProcedures rejects invalid params pre-HTTP (including page_size > 50)", async () => {
    let fetchCalls = 0;
    const client = new DosLawClient({
      apiKey: "dos_sk_proc_test_003",
      fetch: async () => {
        fetchCalls++;
        return new Response("{}", { status: 200 });
      },
    });

    await assert.rejects(
      () => client.searchProcedures({ page_size: 51 }),
      (err: unknown) => err instanceof RangeError && /page_size/.test(err.message)
    );
    await assert.rejects(
      () => client.searchProcedures({ page_size: 0 }),
      (err: unknown) => err instanceof RangeError && /page_size/.test(err.message)
    );
    await assert.rejects(
      () => client.searchProcedures({ page: 0 }),
      (err: unknown) => err instanceof RangeError && /page/.test(err.message)
    );
    await assert.rejects(
      () => client.searchProcedures({ page: 1001 }),
      (err: unknown) => err instanceof RangeError && /page/.test(err.message)
    );
    await assert.rejects(
      () =>
        client.searchProcedures({
          level: "district" as never,
        }),
      (err: unknown) => err instanceof RangeError && /level/i.test(err.message)
    );
    await assert.rejects(
      () => client.searchProcedures({ q: "   " }),
      (err: unknown) => err instanceof RangeError && /q/.test(err.message)
    );
    await assert.rejects(
      () => client.searchProcedures({ agency_code: "a".repeat(65) }),
      (err: unknown) => err instanceof RangeError && /agency_code/.test(err.message)
    );
    await assert.rejects(
      () => client.searchProcedures({ category: "   " }),
      (err: unknown) => err instanceof RangeError && /category/.test(err.message)
    );
    await assert.rejects(
      () => client.searchProcedures({ full_process: "true" as never }),
      (err: unknown) => err instanceof RangeError && /full_process/.test(err.message)
    );
    assert.equal(fetchCalls, 0);
  });

  it("getProcedure fetches GET /v1/law/procedures/{codeOrSlug} with optional as_of_date over loopback HTTP", async () => {
    const received: Array<{ url: string; auth: string | undefined }> = [];
    const server = http.createServer((req, res) => {
      received.push({
        url: req.url ?? "",
        auth: req.headers["authorization"],
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(SAMPLE_PROCEDURE_DETAIL));
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    try {
      const client = new DosLawClient({
        apiKey: "dos_sk_proc_loopback",
        baseUrl: `http://127.0.0.1:${port}/v1/law`,
      });

      const byCode = await client.getProcedure("2.002043", {
        as_of_date: "2026-12-23",
      });
      assert.equal(byCode.procedure_code, "2.002043");
      assert.equal(byCode.has_drift_alert, true);
      assert.equal(byCode.legal_bases[0]!.drift_severity, "amended");

      const bySlug = await client.getProcedure(
        "2-002043-dang-ky-thanh-lap-cong-ty-co-phan"
      );
      assert.equal(bySlug.slug, "2-002043-dang-ky-thanh-lap-cong-ty-co-phan");

      assert.deepEqual(received, [
        {
          url: "/v1/law/procedures/2.002043?as_of_date=2026-12-23",
          auth: "Bearer dos_sk_proc_loopback",
        },
        {
          url: "/v1/law/procedures/2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
          auth: "Bearer dos_sk_proc_loopback",
        },
      ]);
    } finally {
      server.close();
    }
  });

  it("getProcedure rejects invalid codeOrSlug and as_of_date pre-HTTP and propagates API errors", async () => {
    let fetchCalls = 0;
    const client = new DosLawClient({
      apiKey: "dos_sk_proc_test_004",
      fetch: async () => {
        fetchCalls++;
        return new Response(
          JSON.stringify({
            error: {
              type: "not_found_error",
              code: "NOT_FOUND",
              message: "Procedure not found",
              request_id: "req_proc_404",
            },
          }),
          {
            status: 404,
            headers: { "content-type": "application/json" },
          }
        );
      },
    });

    await assert.rejects(
      () => client.getProcedure("../etc/passwd"),
      (err: unknown) => err instanceof RangeError && /codeOrSlug/.test(err.message)
    );
    await assert.rejects(
      () => client.getProcedure("2..002043"),
      (err: unknown) => err instanceof RangeError && /codeOrSlug/.test(err.message)
    );
    await assert.rejects(
      () => client.getProcedure("2.002043", { as_of_date: "2026-02-30" }),
      (err: unknown) => err instanceof RangeError && /as_of_date/.test(err.message)
    );
    assert.equal(fetchCalls, 0);

    await assert.rejects(
      () => client.getProcedure("9.999999"),
      (err: unknown) =>
        err instanceof DosLawApiError &&
        err.status === 404 &&
        err.requestId === "req_proc_404"
    );
    assert.equal(fetchCalls, 1);
  });
});

describe("DosLawMcpClient Procedures MCP helpers", () => {
  it("calls search_procedures and get_procedure over MCP Streamable HTTP", async () => {
    const rpcCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_proc_mcp_test",
      fetch: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as {
          id: number;
          method: string;
          params: Record<string, unknown>;
        };
        rpcCalls.push({ method: body.method, params: body.params });
        const payload =
          body.params["name"] === "search_procedures"
            ? SAMPLE_SEARCH_RESPONSE
            : SAMPLE_PROCEDURE_DETAIL;
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              content: [{ type: "text", text: JSON.stringify(payload) }],
              structuredContent: payload,
              isError: false,
            },
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          }
        );
      },
    });

    const searchRes = await mcp.searchProcedures({
      q: "công ty cổ phần",
      level: "province",
      full_process: true,
      page_size: 10,
    });
    assert.equal(searchRes.isError, false);
    assert.equal(
      searchRes.structuredContent?.items[0]?.procedure_code,
      "2.002043"
    );

    const detailRes = await mcp.getProcedure({
      code_or_slug: " 2.002043 ",
      as_of_date: "2026-12-23",
    });
    assert.equal(detailRes.isError, false);
    assert.equal(detailRes.structuredContent?.procedure_code, "2.002043");

    assert.deepEqual(rpcCalls, [
      {
        method: "tools/call",
        params: {
          name: "search_procedures",
          arguments: {
            q: "công ty cổ phần",
            level: "province",
            full_process: true,
            page_size: 10,
          },
        },
      },
      {
        method: "tools/call",
        params: {
          name: "get_procedure",
          arguments: {
            code_or_slug: "2.002043",
            as_of_date: "2026-12-23",
          },
        },
      },
    ]);
  });

  it("validates MCP payloads pre-HTTP", async () => {
    assert.throws(
      () => buildSearchProceduresPayload({ page_size: 100 }),
      RangeError
    );
    assert.throws(
      () => buildGetProcedureMcpPayload({ code_or_slug: "bad/slug" }),
      RangeError
    );

    let fetchCalls = 0;
    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_proc_mcp_invalid",
      fetch: async () => {
        fetchCalls++;
        return new Response("{}", { status: 200 });
      },
    });

    await assert.rejects(
      () => mcp.searchProcedures({ page_size: 51 }),
      RangeError
    );
    await assert.rejects(
      () => mcp.getProcedure({ code_or_slug: ".." }),
      RangeError
    );
    assert.equal(fetchCalls, 0);
  });
});
