import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CANONICAL_MCP_TOOL_NAMES,
  CURATED_CONTRACT_CATEGORIES,
  CURATED_TEMPLATE_ID_RE,
  DOCX_DOWNLOAD_PATH_RE,
  DosLawApiError,
  DosLawClient,
  DosLawMcpClient,
  EXPECTED_MCP_TOOL_COUNT,
  isValidCuratedTemplateId,
  isValidDocxDownloadPath,
  isValidTemplateId,
  parseContentDispositionFilename,
  sanitizeOfficialGovDownloadUrl,
  TEMPLATE_EFFECTIVENESS_STATUSES,
  TEMPLATE_FILE_TYPES,
  TEMPLATE_ID_RE,
  TEMPLATE_LANGUAGES,
  TEMPLATE_SOURCE_FILTERS,
  TEMPLATE_SOURCE_TYPES,
  TEMPLATE_STATUS_FILTERS,
  TEMPLATES_MCP_TOOL_NAMES,
  validateCuratedTemplateId,
  type CuratedContractSection,
  type CuratedLegalBasis,
  type DownloadTemplateDocxResult,
  type TemplateDetail,
  type TemplatesListResponse,
} from "../src/index.js";

const SAMPLE_TEMPLATE_ITEM = {
  id: "proc:1.000123-mau-01",
  title: "Mẫu đơn đăng ký thành lập doanh nghiệp",
  form_code: "Mẫu số 01/ĐKDN",
  source_type: "procedure_attachment" as const,
  domain: "doanh-nghiep",
  issuing_body: "Bộ Kế hoạch và Đầu tư",
  legal_basis_doc_uri: "vn/nd/2021/01-2021-nd-cp",
  legal_basis_doc_number: "01/2021/NĐ-CP",
  effectiveness_status: "valid" as const,
  download_url: "https://dichvucong.gov.vn/files/mau-01-dkdn.docx",
  file_type: "docx" as const,
  reader_node_uri: null,
  procedure_code: "1.000123",
  procedure_slug: "dang-ky-thanh-lap-doanh-nghiep",
  procedure_name: "Đăng ký thành lập doanh nghiệp",
  updated_at: "2026-12-19T00:00:00.000Z",
};

const SAMPLE_LIST_RESPONSE: TemplatesListResponse = {
  items: [SAMPLE_TEMPLATE_ITEM],
  pagination: {
    page: 1,
    limit: 20,
    total_items: 1,
    total_pages: 1,
  },
  as_of_date: "2026-12-20",
  filters: {
    q: null,
    domain: null,
    source_type: "all",
    status: "all",
  },
  counts_by_source: {
    all: 1,
    procedure: 1,
    appendix: 0,
  },
  available_domains: ["doanh-nghiep", "thue"],
};

const SAMPLE_DETAIL_RESPONSE: TemplateDetail = {
  ...SAMPLE_TEMPLATE_ITEM,
  as_of_date: "2026-12-20",
  file_name: "mau-01-dkdn.docx",
  component_name: "Giấy đề nghị đăng ký doanh nghiệp",
  preview_text: "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM...",
  legal_bases: [
    {
      doc_uri: "vn/nd/2021/01-2021-nd-cp",
      doc_number: "01/2021/NĐ-CP",
      doc_title: "Nghị định về đăng ký doanh nghiệp",
      effectiveness_status: "valid",
    },
  ],
  source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123",
};

describe("Official Legal Templates constants, ID validation, and URL sanitization", () => {
  it("exports canonical constants and exposes all 22 canonical MCP tools", () => {
    assert.deepEqual(TEMPLATE_SOURCE_TYPES, [
      "procedure_attachment",
      "statutory_appendix",
      "curated_contract",
    ]);
    assert.deepEqual(TEMPLATE_SOURCE_FILTERS, [
      "all",
      "curated_contract",
      "procedure",
      "appendix",
    ]);
    assert.deepEqual(TEMPLATE_LANGUAGES, ["vi", "vi-en"]);
    assert.deepEqual(CURATED_CONTRACT_CATEGORIES, [
      "lao-dong-nhan-su",
      "thuong-mai-dich-vu",
      "bat-dong-san-thue",
      "doanh-nghiep-dau-tu",
      "dan-su",
    ]);
    assert.deepEqual(TEMPLATE_EFFECTIVENESS_STATUSES, [
      "valid",
      "amended",
      "expired",
      "not_yet_effective",
      "unknown",
    ]);
    assert.deepEqual(TEMPLATE_STATUS_FILTERS, [
      "all",
      "valid",
      "amended",
      "expired",
    ]);
    assert.deepEqual(TEMPLATE_FILE_TYPES, ["docx", "doc", "pdf", "html"]);
    assert.deepEqual(TEMPLATES_MCP_TOOL_NAMES, [
      "search_templates",
      "get_template",
    ]);
    assert.equal(TEMPLATE_ID_RE.test("proc:1.000123-mau-01"), true);
    assert.equal(TEMPLATE_ID_RE.test("app:01_2021_nd_cp.att1"), true);
    assert.equal(TEMPLATE_ID_RE.test("curated:hdld-khong-thoi-han"), true);
    assert.equal(
      CURATED_TEMPLATE_ID_RE.test("curated:hdld-khong-thoi-han"),
      true
    );
    assert.equal(
      DOCX_DOWNLOAD_PATH_RE.test(
        "/v1/law/templates/curated:hdld-khong-thoi-han/docx"
      ),
      true
    );

    assert.equal(CANONICAL_MCP_TOOL_NAMES.length, 22);
    assert.equal(EXPECTED_MCP_TOOL_COUNT, 22);
    assert.equal(CANONICAL_MCP_TOOL_NAMES[14], "search_templates");
    assert.equal(CANONICAL_MCP_TOOL_NAMES[15], "get_template");
  });

  it("validates template IDs strictly against TEMPLATE_ID_RE (trimmed, length 5..200)", () => {
    assert.equal(isValidTemplateId("app:1"), true);
    assert.equal(isValidTemplateId("proc:1"), true);
    assert.equal(isValidTemplateId("proc:1.000123-mau_01"), true);
    assert.equal(isValidTemplateId("  app:VBPL-2026.01_A  "), true);
    assert.equal(isValidTemplateId(`proc:${"a".repeat(191)}`), true);
    assert.equal(isValidTemplateId(`app:${"a".repeat(191)}`), true);

    assert.equal(isValidTemplateId(""), false);
    assert.equal(isValidTemplateId("   "), false);
    assert.equal(isValidTemplateId("app:"), false);
    assert.equal(isValidTemplateId("proc:"), false);
    assert.equal(isValidTemplateId(`proc:${"a".repeat(192)}`), false);
    assert.equal(isValidTemplateId(`app:${"a".repeat(192)}`), false);
    assert.equal(isValidTemplateId("doc:12345"), false);
    assert.equal(isValidTemplateId("PROC:12345"), false);
    assert.equal(isValidTemplateId("proc:-leading-dash"), false);
    assert.equal(isValidTemplateId("proc:.leading-dot"), false);
    assert.equal(isValidTemplateId("proc:_leading-underscore"), false);
    assert.equal(isValidTemplateId("proc:../etc/passwd"), false);
    assert.equal(isValidTemplateId("proc:a/b"), false);
    assert.equal(isValidTemplateId("proc:a:b"), false);
    assert.equal(isValidTemplateId("proc:mẫu-01"), false);
    assert.equal(isValidTemplateId("proc:a b"), false);
    assert.equal(isValidTemplateId(null as unknown as string), false);
    assert.equal(isValidTemplateId(undefined as unknown as string), false);
    assert.equal(isValidTemplateId(123 as unknown as string), false);
  });

  it("sanitizes official Vietnamese government HTTPS download URLs strictly", () => {
    assert.equal(
      sanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn/files/mau-01.docx"),
      "https://dichvucong.gov.vn/files/mau-01.docx"
    );
    assert.equal(
      sanitizeOfficialGovDownloadUrl("https://csdl.dichvucong.gov.vn/a/b.pdf"),
      "https://csdl.dichvucong.gov.vn/a/b.pdf"
    );
    assert.equal(
      sanitizeOfficialGovDownloadUrl("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=123"),
      "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=123"
    );
    assert.equal(
      sanitizeOfficialGovDownloadUrl("https://www.vbpl.vn/file.doc"),
      "https://www.vbpl.vn/file.doc"
    );
    assert.equal(
      sanitizeOfficialGovDownloadUrl("https://quochoi.vn/doc.html"),
      "https://quochoi.vn/doc.html"
    );
    assert.equal(
      sanitizeOfficialGovDownloadUrl("  https://PORTAL.QUOCHOI.VN:443/doc.pdf  "),
      "https://portal.quochoi.vn/doc.pdf"
    );

    const maxValidPath = "a".repeat(2048 - "https://vbpl.vn/".length);
    assert.equal(
      sanitizeOfficialGovDownloadUrl(`https://vbpl.vn/${maxValidPath}`),
      `https://vbpl.vn/${maxValidPath}`
    );

    const invalidUrls: Array<string | null | undefined> = [
      null,
      undefined,
      "",
      "   ",
      "http://dichvucong.gov.vn/files/mau-01.docx",
      "http://vbpl.vn/file.pdf",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "https://gov.vn/file.pdf",
      "https://evil-gov.vn/file.pdf",
      "https://gov.vn.evil.com/file.pdf",
      "https://vbpl.vn.evil.com/file.pdf",
      "https://quochoi.vn.evil.com/file.pdf",
      "https://example.com/file.pdf",
      "https://vbpl.vn./file.pdf",
      "https://vbpl.vn:8443/file.pdf",
      "https://user@vbpl.vn/file.pdf",
      "https://user:pass@vbpl.vn/file.pdf",
      "https://vbpl.vn/file with space.pdf",
      "https://vbpl.vn/file.pdf\n",
      "https://vbpl.vn/file\r\n.pdf",
      "https://vbpl.vn/file\t.pdf",
      "https://vbpl.vn/file\u0000.pdf",
      "https://vbpl.vn/file\u007f.pdf",
      `https://vbpl.vn/${"a".repeat(2049 - "https://vbpl.vn/".length)}`,
    ];

    for (const bad of invalidUrls) {
      assert.equal(
        sanitizeOfficialGovDownloadUrl(bad),
        null,
        `Expected null for ${JSON.stringify(bad)}`
      );
    }
  });
});

describe("DosLawClient Official Legal Templates REST methods", () => {
  it("calls GET /templates with no query parameters when params are omitted", async () => {
    const requests: Array<{ url: string; method: string }> = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      requests.push({ url: String(input), method: init?.method ?? "GET" });
      return new Response(JSON.stringify(SAMPLE_LIST_RESPONSE), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });
    const res = await client.listTemplates();

    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.method, "GET");
    assert.equal(requests[0]!.url, "https://api.dos.ai/v1/law/templates");
    assert.equal(res.pagination.total_items, 1);
    assert.equal(res.items[0]?.id, "proc:1.000123-mau-01");
  });

  it("serializes all validated query parameters for GET /templates", async () => {
    let capturedUrl = "";
    const mockFetch: typeof globalThis.fetch = async (input) => {
      capturedUrl = String(input);
      return new Response(JSON.stringify(SAMPLE_LIST_RESPONSE), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });
    await client.listTemplates({
      q: "  đăng ký doanh nghiệp  ",
      domain: "  doanh-nghiep  ",
      source_type: "procedure",
      status: "valid",
      as_of_date: " 2026-12-20 ",
      page: 2,
      limit: 50,
    });

    const parsed = new URL(capturedUrl);
    assert.equal(parsed.pathname, "/v1/law/templates");
    assert.equal(parsed.searchParams.get("q"), "đăng ký doanh nghiệp");
    assert.equal(parsed.searchParams.get("domain"), "doanh-nghiep");
    assert.equal(parsed.searchParams.get("source_type"), "procedure");
    assert.equal(parsed.searchParams.get("status"), "valid");
    assert.equal(parsed.searchParams.get("as_of_date"), "2026-12-20");
    assert.equal(parsed.searchParams.get("page"), "2");
    assert.equal(parsed.searchParams.get("limit"), "50");
  });

  it("rejects invalid listTemplates parameters client-side before fetch", async () => {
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
      { q: "x".repeat(201) },
      { q: 123 },
      { domain: "" },
      { domain: "   " },
      { domain: "d".repeat(161) },
      { domain: 456 },
      { source_type: "procedure_attachment" },
      { source_type: "unknown" },
      { status: "not_yet_effective" },
      { status: "unknown" },
      { as_of_date: "2026/12/20" },
      { as_of_date: "2026-02-30" },
      { as_of_date: 20261220 },
      { page: 0 },
      { page: 1001 },
      { page: 1.5 },
      { page: Number.NaN },
      { limit: 0 },
      { limit: 101 },
      { limit: 10.5 },
      { limit: Number.NaN },
    ];

    for (const invalid of invalidInputs) {
      await assert.rejects(
        () => client.listTemplates(invalid as never),
        RangeError,
        `Expected RangeError for ${JSON.stringify(invalid)}`
      );
    }

    await assert.rejects(() => client.listTemplates(null as never), RangeError);
    await assert.rejects(() => client.listTemplates([] as never), RangeError);
    assert.equal(fetchCalled, false);
  });

  it("calls GET /templates/{encodeURIComponent(id)} with %3A encoding and optional as_of_date", async () => {
    const urls: string[] = [];
    const mockFetch: typeof globalThis.fetch = async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify(SAMPLE_DETAIL_RESPONSE), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });

    const detail = await client.getTemplate("  proc:1.000123-mau-01  ");
    assert.equal(
      urls[0],
      "https://api.dos.ai/v1/law/templates/proc%3A1.000123-mau-01"
    );
    assert.equal(detail.id, "proc:1.000123-mau-01");
    assert.equal(detail.legal_bases.length, 1);

    await client.getTemplateById("app:01_2021_nd_cp.att1", {
      as_of_date: "2026-12-20",
    });
    assert.equal(
      urls[1],
      "https://api.dos.ai/v1/law/templates/app%3A01_2021_nd_cp.att1?as_of_date=2026-12-20"
    );

    for (const badId of ["", "   ", "doc:123", "proc:../x", `proc:${"a".repeat(192)}`]) {
      await assert.rejects(() => client.getTemplate(badId), RangeError);
      await assert.rejects(() => client.getTemplateById(badId), RangeError);
    }
    await assert.rejects(
      () => client.getTemplate("proc:1.000123", { as_of_date: "2026-02-30" }),
      RangeError
    );
    await assert.rejects(
      () => client.getTemplate("proc:1.000123", null as never),
      RangeError
    );
    assert.equal(urls.length, 2);
  });

  it("surfaces DosLawApiError on HTTP 404 from /templates/{id}", async () => {
    const mockFetch: typeof globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "not_found",
            message: "Template not found",
            request_id: "req_tpl_404",
          },
        }),
        { status: 404, headers: { "content-type": "application/json" } }
      );

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });

    await assert.rejects(
      () => client.getTemplate("proc:missing-01"),
      (err: unknown) => {
        assert.ok(err instanceof DosLawApiError);
        assert.equal(err.status, 404);
        assert.equal(err.code, "not_found");
        assert.equal(err.requestId, "req_tpl_404");
        return true;
      }
    );
  });
});

describe("DosLawMcpClient Official Legal Templates MCP methods", () => {
  it("invokes search_templates and get_template with validated arguments", async () => {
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

    await mcp.searchTemplates();
    await mcp.searchTemplates({
      q: "  hóa đơn điện tử  ",
      domain: "thue",
      source_type: "appendix",
      status: "valid",
      as_of_date: "2026-12-20",
      page: 1,
      limit: 10,
    });
    await mcp.getTemplate({
      id: "  proc:1.000123-mau-01  ",
      as_of_date: "2026-12-20",
    });

    assert.equal(rpcCalls.length, 3);
    assert.deepEqual(rpcCalls[0], {
      name: "search_templates",
      arguments: {},
    });
    assert.deepEqual(rpcCalls[1], {
      name: "search_templates",
      arguments: {
        q: "hóa đơn điện tử",
        domain: "thue",
        source_type: "appendix",
        status: "valid",
        as_of_date: "2026-12-20",
        page: 1,
        limit: 10,
      },
    });
    assert.deepEqual(rpcCalls[2], {
      name: "get_template",
      arguments: {
        id: "proc:1.000123-mau-01",
        as_of_date: "2026-12-20",
      },
    });
  });

  it("rejects invalid searchTemplates and getTemplate inputs before calling fetch", async () => {
    let fetchCalled = false;
    const mockFetch: typeof globalThis.fetch = async () => {
      fetchCalled = true;
      return new Response("{}", { status: 200 });
    };

    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });

    await assert.rejects(() => mcp.searchTemplates({ limit: 101 }), RangeError);
    await assert.rejects(
      () => mcp.searchTemplates({ source_type: "invalid" as never }),
      RangeError
    );
    await assert.rejects(
      () => mcp.getTemplate({ id: "invalid-id" }),
      RangeError
    );
    await assert.rejects(
      () => mcp.getTemplate({ id: "proc:1.000123", as_of_date: "2026-02-30" }),
      RangeError
    );
    await assert.rejects(() => mcp.getTemplate(null as never), RangeError);
    assert.equal(fetchCalled, false);
  });
});

describe("Curated Contract Templates validators, types, and binary .docx export", () => {
  it("validates curated template IDs (length 9..128) and DOCX download paths (max 160)", () => {
    assert.equal(isValidCuratedTemplateId("curated:a"), true);
    assert.equal(isValidCuratedTemplateId("curated:hdld-khong-thoi-han"), true);
    assert.equal(isValidCuratedTemplateId("  curated:nda-song-ngu-01  "), true);
    assert.equal(
      isValidCuratedTemplateId(`curated:${"a".repeat(120)}`),
      true
    );

    assert.equal(isValidTemplateId("curated:a"), true);
    assert.equal(isValidTemplateId("curated:hdld-khong-thoi-han"), true);
    assert.equal(isValidTemplateId(`curated:${"a".repeat(120)}`), true);
    assert.equal(isValidTemplateId(`curated:${"a".repeat(121)}`), false);

    const invalidCurated = [
      "",
      "   ",
      "curated:",
      "curated:-leading-dash",
      "curated:trailing-dash-",
      "curated:double--dash",
      "curated:UpperCase",
      "curated:has_underscore",
      "curated:has.dot",
      "curated:a/b",
      "curated:../etc",
      "curated:hdld\n",
      "proc:1.000123-mau-01",
      "app:01_2021_nd_cp.att1",
      `curated:${"a".repeat(121)}`,
      null as unknown as string,
      undefined as unknown as string,
      123 as unknown as string,
    ];
    for (const candidate of invalidCurated) {
      assert.equal(
        isValidCuratedTemplateId(candidate),
        false,
        `expected invalid curated id: ${String(candidate)}`
      );
    }

    assert.equal(
      validateCuratedTemplateId("  curated:hdld-khong-thoi-han  "),
      "curated:hdld-khong-thoi-han"
    );
    assert.throws(
      () => validateCuratedTemplateId("proc:1.000123-mau-01"),
      RangeError
    );

    assert.equal(
      isValidDocxDownloadPath("/v1/law/templates/curated:hdld-khong-thoi-han/docx"),
      true
    );
    assert.equal(
      isValidDocxDownloadPath(
        `/v1/law/templates/curated:${"a".repeat(128)}/docx`
      ),
      true
    );
    assert.equal(
      isValidDocxDownloadPath(
        `/v1/law/templates/curated:${"a".repeat(130)}/docx`
      ),
      false
    );
    assert.equal(
      isValidDocxDownloadPath("/v1/law/templates/proc:1.000123-mau-01/docx"),
      false
    );
    assert.equal(
      isValidDocxDownloadPath("/v1/law/templates/curated:../etc/docx"),
      false
    );
    assert.equal(
      isValidDocxDownloadPath("/v1/law/templates/curated:hdld/pdf"),
      false
    );
    assert.equal(
      isValidDocxDownloadPath("/v1/law/templates/curated:hdld/docx\n"),
      false
    );
    assert.equal(isValidDocxDownloadPath(null as unknown as string), false);
  });

  it("parses RFC 6266 / RFC 5987 Content-Disposition filenames safely", () => {
    assert.equal(
      parseContentDispositionFilename(
        'attachment; filename="hdld-khong-thoi-han.docx"'
      ),
      "hdld-khong-thoi-han.docx"
    );
    assert.equal(
      parseContentDispositionFilename("attachment; filename=hdld.docx"),
      "hdld.docx"
    );
    assert.equal(
      parseContentDispositionFilename(
        `attachment; filename="fallback.docx"; filename*=UTF-8''h%E1%BB%A3p-%C4%91%E1%BB%93ng.docx`
      ),
      "hợp-đồng.docx"
    );
    assert.equal(
      parseContentDispositionFilename(
        "attachment; filename*=utf-8'vi'hop%20dong.docx"
      ),
      "hop dong.docx"
    );
    assert.equal(
      parseContentDispositionFilename(
        'attachment; filename*=UTF-8\'\'%E0%A4%A; filename="fallback.docx"'
      ),
      "fallback.docx"
    );
    assert.equal(
      parseContentDispositionFilename('attachment; filename="../../etc/evil.docx"'),
      "evil.docx"
    );
    assert.equal(
      parseContentDispositionFilename('attachment; filename=".."'),
      null
    );
    assert.equal(parseContentDispositionFilename("attachment"), null);
    assert.equal(parseContentDispositionFilename(null), null);
    assert.equal(parseContentDispositionFilename(undefined), null);
  });

  it("supports curated_contract filter, curated detail fields, and binary downloadTemplateDocx()", async () => {
    const curatedLegalBases: CuratedLegalBasis[] = [
      {
        doc_uri: "vn/bl/2019/45-2019-qh14",
        doc_number: "45/2019/QH14",
        title: "Bộ luật Lao động 2019",
        articles: "Điều 13-22",
        effective_from: "2021-01-01",
        verified_in_corpus: true,
      },
    ];
    const sections: CuratedContractSection[] = [
      {
        heading: "Điều 1. Công việc và địa điểm làm việc",
        clauses: ["1.1. Chức danh: {{JOB_TITLE}}."],
      },
    ];
    const curatedDetail: TemplateDetail = {
      ...SAMPLE_DETAIL_RESPONSE,
      id: "curated:hdld-khong-thoi-han",
      title: "Hợp đồng lao động không xác định thời hạn",
      source_type: "curated_contract",
      domain: "lao-dong",
      language: "vi",
      category: "lao-dong-nhan-su",
      summary: "Mẫu HĐLĐ chuẩn Bộ luật Lao động 2019.",
      placeholders: ["JOB_TITLE", "GROSS_SALARY"],
      sections,
      curated_legal_bases: curatedLegalBases,
      compliance_notes: ["Kiểm tra mức lương tối thiểu vùng."],
      docx_download_path: "/v1/law/templates/curated:hdld-khong-thoi-han/docx",
    };

    const fakeDocxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    const calls: Array<{ url: string; method: string; accept: string | null }> = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        method: init?.method ?? "GET",
        accept: headers.get("accept"),
      });
      if (url.endsWith("/templates/curated%3Ahdld-khong-thoi-han/docx")) {
        return new Response(fakeDocxBytes, {
          status: 200,
          headers: {
            "content-type":
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "content-disposition":
              'attachment; filename="hdld-khong-thoi-han.docx"; filename*=UTF-8\'\'hdld-khong-thoi-han.docx',
            "x-request-id": "req_docx_01",
          },
        });
      }
      if (url.includes("/templates/curated%3Ahdld-khong-thoi-han")) {
        return new Response(JSON.stringify(curatedDetail), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          ...SAMPLE_LIST_RESPONSE,
          items: [curatedDetail],
          filters: {
            ...SAMPLE_LIST_RESPONSE.filters,
            source_type: "curated_contract",
          },
          counts_by_source: {
            all: 10,
            curated_contract: 4,
            procedure: 4,
            appendix: 2,
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
    });

    const listRes = await client.listTemplates({
      source_type: "curated_contract",
    });
    assert.equal(listRes.counts_by_source?.curated_contract, 4);
    assert.equal(listRes.items[0]?.source_type, "curated_contract");

    const detailRes = await client.getTemplateById("curated:hdld-khong-thoi-han");
    assert.equal(detailRes.language, "vi");
    assert.equal(detailRes.category, "lao-dong-nhan-su");
    assert.equal(detailRes.curated_legal_bases?.length, 1);

    const docx: DownloadTemplateDocxResult = await client.downloadTemplateDocx(
      "  curated:hdld-khong-thoi-han  "
    );
    assert.deepEqual(docx.bytes, fakeDocxBytes);
    assert.equal(
      docx.contentType,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    assert.equal(docx.filename, "hdld-khong-thoi-han.docx");
    assert.equal(docx.requestId, "req_docx_01");
    assert.ok(docx.contentDisposition?.includes("filename="));

    assert.equal(calls.length, 3);
    assert.equal(
      calls[0]!.url,
      "https://api.dos.ai/v1/law/templates?source_type=curated_contract"
    );
    assert.equal(
      calls[1]!.url,
      "https://api.dos.ai/v1/law/templates/curated%3Ahdld-khong-thoi-han"
    );
    assert.equal(
      calls[2]!.url,
      "https://api.dos.ai/v1/law/templates/curated%3Ahdld-khong-thoi-han/docx"
    );
  });

  it("rejects non-curated IDs before fetch and parses JSON LawApiError on 4xx/5xx in downloadTemplateDocx()", async () => {
    let fetchCount = 0;
    const mockFetch: typeof globalThis.fetch = async () => {
      fetchCount++;
      return new Response(
        JSON.stringify({
          error: {
            type: "not_found_error",
            code: "TEMPLATE_NOT_FOUND",
            message: "Curated template not found",
            request_id: "req_docx_404",
          },
        }),
        { status: 404, headers: { "content-type": "application/json" } }
      );
    };

    const client = new DosLawClient({
      apiKey: "dos_sk_test_key",
      fetch: mockFetch,
      maxRetries: 0,
    });

    await assert.rejects(
      () => client.downloadTemplateDocx("proc:1.000123-mau-01"),
      RangeError
    );
    await assert.rejects(
      () => client.downloadTemplateDocx("app:01_2021_nd_cp.att1"),
      RangeError
    );
    await assert.rejects(
      () => client.downloadTemplateDocx("curated:Invalid_Slug"),
      RangeError
    );
    assert.equal(fetchCount, 0);

    await assert.rejects(
      () => client.downloadTemplateDocx("curated:missing-template"),
      (err: unknown) => {
        assert.ok(err instanceof DosLawApiError);
        assert.equal(err.status, 404);
        assert.equal(err.code, "TEMPLATE_NOT_FOUND");
        assert.equal(err.errorType, "not_found_error");
        assert.equal(err.requestId, "req_docx_404");
        assert.equal(err.message, "Curated template not found");
        return true;
      }
    );
    assert.equal(fetchCount, 1);
  });
});
