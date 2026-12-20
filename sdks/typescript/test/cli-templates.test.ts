import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli, type CliIo } from "../src/cli.js";
import type {
  CaseLawPrecedentDetail,
  CaseLawSearchOutput,
  TemplateDetail,
  TemplatesListResponse,
} from "../src/types.js";

function createCaptureIo(
  env: Record<string, string | undefined> = {},
  extra?: Partial<CliIo>
) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    env,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    ...extra,
  };
  return { io, out, err };
}

const NEVER_FETCH: typeof globalThis.fetch = async () => {
  throw new Error("Offline validator must not invoke fetch()");
};

async function withLoopbackServer(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = createServer((req, res) => {
    void Promise.resolve(handler(req, res)).catch((err) => {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: {
            code: "INTERNAL_ERROR",
            message: err instanceof Error ? err.message : String(err),
          },
        })
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function runSubprocess(
  args: string[],
  env: Record<string, string | undefined> = {}
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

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

const SAMPLE_TEMPLATES_LIST: TemplatesListResponse = {
  items: [SAMPLE_TEMPLATE_ITEM],
  pagination: {
    page: 1,
    limit: 20,
    total_items: 1,
    total_pages: 1,
  },
  as_of_date: "2026-12-20",
  filters: {
    q: "đăng ký doanh nghiệp",
    domain: "doanh-nghiep",
    source_type: "procedure",
    status: "valid",
  },
  counts_by_source: {
    all: 1,
    procedure: 1,
    appendix: 0,
  },
  available_domains: ["doanh-nghiep", "thue"],
};

const SAMPLE_TEMPLATE_DETAIL: TemplateDetail = {
  ...SAMPLE_TEMPLATE_ITEM,
  as_of_date: "2026-12-20",
  file_name: "mau-01-dkdn.docx",
  component_name: "Giấy đề nghị đăng ký doanh nghiệp",
  preview_text: "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nĐộc lập - Tự do - Hạnh phúc",
  legal_bases: [
    {
      doc_uri: "vn/nd/2021/01-2021-nd-cp",
      doc_number: "01/2021/NĐ-CP",
      doc_title: "Nghị định về đăng ký doanh nghiệp",
      effectiveness_status: "valid",
    },
  ],
  source_url:
    "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123",
};

const SAMPLE_PRECEDENT_SUMMARY = {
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
  source_url:
    "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND0001",
  updated_at: "2026-12-19T00:00:00.000Z",
  legal_basis_count: 1,
  linked_legal_basis_count: 1,
};

const SAMPLE_PRECEDENTS_LIST: CaseLawSearchOutput = {
  items: [SAMPLE_PRECEDENT_SUMMARY],
  total: 1,
  page: 1,
  limit: 20,
  facets: {
    domains: [{ domain_slug: "hinh-su", count: 1 }],
    statuses: [{ status: "active", count: 1 }],
    years: [{ year: 2016, count: 1 }],
  },
};

const SAMPLE_PRECEDENT_DETAIL: CaseLawPrecedentDetail = {
  ...SAMPLE_PRECEDENT_SUMMARY,
  full_text: "Toàn văn Án lệ số 01/2016/AL về vụ án giết người...",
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

describe("dos-law-check templates & precedents CLI subcommands", () => {
  it("documents templates and precedents in root and subcommand --help", async () => {
    const rootHelp = createCaptureIo();
    assert.equal(await runCli(["--help"], rootHelp.io), 0);
    const helpText = rootHelp.out.join("\n");
    assert.match(helpText, /dos-law-check templates \[query\]/);
    assert.match(helpText, /--validate-id/);
    assert.match(helpText, /--check-url/);
    assert.match(helpText, /dos-law-check precedents \[query\]/);
    assert.match(helpText, /--validate-slug/);

    const tplHelp = createCaptureIo();
    assert.equal(await runCli(["templates", "--help"], tplHelp.io), 0);
    assert.match(tplHelp.out.join("\n"), /Official Legal Templates/);
    assert.match(tplHelp.out.join("\n"), /--check-url/);

    const precHelp = createCaptureIo();
    assert.equal(await runCli(["precedents", "-h"], precHelp.io), 0);
    assert.match(precHelp.out.join("\n"), /Supreme People's Court Precedents/);
    assert.match(precHelp.out.join("\n"), /--validate-slug/);
  });

  it("validates template IDs offline with zero network calls and deterministic exit codes", async () => {
    const validHuman = createCaptureIo({}, { fetch: NEVER_FETCH });
    assert.equal(
      await runCli(
        ["templates", "--validate-id", "proc:1.000123-mau_01"],
        validHuman.io
      ),
      0
    );
    assert.match(
      validHuman.out.join("\n"),
      /VALID template ID: proc:1\.000123-mau_01 \(procedure_attachment\)/
    );

    const validJson = createCaptureIo({}, { fetch: NEVER_FETCH });
    assert.equal(
      await runCli(
        ["templates", "--validate-id", "app:01_2021_nd_cp.att1", "--json"],
        validJson.io
      ),
      0
    );
    const parsedValid = JSON.parse(validJson.out.join("\n")) as Record<
      string,
      unknown
    >;
    assert.deepEqual(parsedValid, {
      valid: true,
      id: "app:01_2021_nd_cp.att1",
      prefix: "app",
      source_type: "statutory_appendix",
      isCurated: false,
    });

    const validCuratedJson = createCaptureIo({}, { fetch: NEVER_FETCH });
    assert.equal(
      await runCli(
        [
          "templates",
          "--validate-id",
          "curated:hdld-khong-thoi-han",
          "--json",
        ],
        validCuratedJson.io
      ),
      0
    );
    assert.deepEqual(JSON.parse(validCuratedJson.out.join("\n")), {
      valid: true,
      id: "curated:hdld-khong-thoi-han",
      prefix: "curated",
      source_type: "curated_contract",
      isCurated: true,
    });

    const invalidHuman = createCaptureIo({}, { fetch: NEVER_FETCH });
    assert.equal(
      await runCli(
        ["templates", "--validate-id", "proc:../etc/passwd"],
        invalidHuman.io
      ),
      1
    );
    assert.match(invalidHuman.out.join("\n"), /INVALID template ID/);

    const invalidJson = createCaptureIo({}, { fetch: NEVER_FETCH });
    assert.equal(
      await runCli(
        ["templates", "--validate-id", "doc:12345", "--json"],
        invalidJson.io
      ),
      1
    );
    const parsedInvalid = JSON.parse(invalidJson.out.join("\n")) as Record<
      string,
      unknown
    >;
    assert.equal(parsedInvalid["valid"], false);
    assert.equal(parsedInvalid["id"], "doc:12345");
    assert.equal(typeof parsedInvalid["reason"], "string");
  });

  it("audits official government download URLs offline (--check-url) with zero network calls", async () => {
    const safeUrls = [
      "https://dichvucong.gov.vn/files/mau-01.docx",
      "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=123",
      "https://quochoi.vn/documents/mau.pdf",
      "https://anle.toaan.gov.vn:443/doc.pdf",
    ];

    for (const url of safeUrls) {
      const cap = createCaptureIo({}, { fetch: NEVER_FETCH });
      assert.equal(
        await runCli(["templates", "--check-url", url, "--json"], cap.io),
        0,
        `expected safe URL: ${url}`
      );
      const parsed = JSON.parse(cap.out.join("\n")) as Record<string, unknown>;
      assert.equal(parsed["valid"], true);
      assert.equal(parsed["official"], true);
      assert.equal(typeof parsed["normalized_url"], "string");
    }

    const safeHuman = createCaptureIo({}, { fetch: NEVER_FETCH });
    assert.equal(
      await runCli(
        [
          "templates",
          "--check-url",
          "https://dichvucong.gov.vn/files/mau-01.docx",
        ],
        safeHuman.io
      ),
      0
    );
    assert.match(safeHuman.out.join("\n"), /SAFE official government URL/);

    const rejectedUrls = [
      "http://dichvucong.gov.vn/files/mau-01.docx",
      "https://evil-gov.vn/files/mau-01.docx",
      "https://gov.vn/files/mau-01.docx",
      "https://user:pass@dichvucong.gov.vn/files/mau-01.docx",
      "https://dichvucong.gov.vn:8443/files/mau-01.docx",
      "https://dichvucong.gov.vn/files/mau 01.docx",
      "javascript:alert(1)",
    ];

    for (const url of rejectedUrls) {
      const cap = createCaptureIo({}, { fetch: NEVER_FETCH });
      assert.equal(
        await runCli(["templates", "--check-url", url, "--json"], cap.io),
        1,
        `expected rejected URL: ${url}`
      );
      const parsed = JSON.parse(cap.out.join("\n")) as Record<string, unknown>;
      assert.equal(parsed["valid"], false);
      assert.equal(parsed["official"], false);
      assert.equal(parsed["normalized_url"], null);
    }

    const rejectedHuman = createCaptureIo({}, { fetch: NEVER_FETCH });
    assert.equal(
      await runCli(
        ["templates", "--check-url", "https://example.com/mau.docx"],
        rejectedHuman.io
      ),
      1
    );
    assert.match(rejectedHuman.out.join("\n"), /REJECTED URL/);
  });

  it("validates precedent slugs offline (--validate-slug) with zero network calls", async () => {
    const validHuman = createCaptureIo({}, { fetch: NEVER_FETCH });
    assert.equal(
      await runCli(
        ["precedents", "--validate-slug", "an-le-so-01-2016-al"],
        validHuman.io
      ),
      0
    );
    assert.match(
      validHuman.out.join("\n"),
      /VALID precedent slug: an-le-so-01-2016-al/
    );

    const validJson = createCaptureIo({}, { fetch: NEVER_FETCH });
    assert.equal(
      await runCli(
        ["precedents", "--validate-slug", "  an-le-so-70-2023-al  ", "--json"],
        validJson.io
      ),
      0
    );
    assert.deepEqual(JSON.parse(validJson.out.join("\n")), {
      valid: true,
      slug: "an-le-so-70-2023-al",
    });

    const invalidHuman = createCaptureIo({}, { fetch: NEVER_FETCH });
    assert.equal(
      await runCli(
        ["precedents", "--validate-slug", "An_Le_01"],
        invalidHuman.io
      ),
      1
    );
    assert.match(invalidHuman.out.join("\n"), /INVALID precedent slug/);

    const invalidJson = createCaptureIo({}, { fetch: NEVER_FETCH });
    assert.equal(
      await runCli(
        ["precedents", "--validate-slug", "../etc/passwd", "--json"],
        invalidJson.io
      ),
      1
    );
    const parsedInvalid = JSON.parse(invalidJson.out.join("\n")) as Record<
      string,
      unknown
    >;
    assert.equal(parsedInvalid["valid"], false);
    assert.equal(parsedInvalid["slug"], "../etc/passwd");
  });

  it("queries GET /templates and GET /templates/:id via loopback server in human and --json modes", async () => {
    const seenUrls: string[] = [];
    const seenAuth: string[] = [];

    await withLoopbackServer(
      (req, res) => {
        seenUrls.push(req.url ?? "");
        seenAuth.push(String(req.headers.authorization ?? ""));
        res.writeHead(200, { "content-type": "application/json" });
        if ((req.url ?? "").startsWith("/templates/")) {
          res.end(JSON.stringify(SAMPLE_TEMPLATE_DETAIL));
        } else {
          res.end(JSON.stringify(SAMPLE_TEMPLATES_LIST));
        }
      },
      async (baseUrl) => {
        const listHuman = createCaptureIo({ DOS_API_KEY: "dos_sk_tpl_test_123" });
        assert.equal(
          await runCli(
            [
              "templates",
              "đăng ký doanh nghiệp",
              "--source-type",
              "procedure",
              "--status",
              "valid",
              "--domain",
              "doanh-nghiep",
              "--as-of",
              "2026-12-20",
              "--page",
              "2",
              "--limit",
              "10",
              "--base-url",
              baseUrl,
            ],
            listHuman.io
          ),
          0
        );
        const listUrl = new URL(seenUrls[0]!, baseUrl);
        assert.equal(listUrl.pathname, "/templates");
        assert.equal(listUrl.searchParams.get("q"), "đăng ký doanh nghiệp");
        assert.equal(listUrl.searchParams.get("source_type"), "procedure");
        assert.equal(listUrl.searchParams.get("status"), "valid");
        assert.equal(listUrl.searchParams.get("domain"), "doanh-nghiep");
        assert.equal(listUrl.searchParams.get("as_of_date"), "2026-12-20");
        assert.equal(listUrl.searchParams.get("page"), "2");
        assert.equal(listUrl.searchParams.get("limit"), "10");
        assert.equal(seenAuth[0], "Bearer dos_sk_tpl_test_123");
        assert.match(listHuman.out.join("\n"), /Official Legal Templates/);
        assert.match(listHuman.out.join("\n"), /proc:1\.000123-mau-01/);
        assert.match(listHuman.out.join("\n"), /Mẫu số 01\/ĐKDN/);

        const listJson = createCaptureIo({ DOS_API_KEY: "dos_sk_tpl_test_123" });
        assert.equal(
          await runCli(
            ["templates", "--query", "thuế", "--base-url", baseUrl, "--json"],
            listJson.io
          ),
          0
        );
        const parsedList = JSON.parse(
          listJson.out.join("\n")
        ) as TemplatesListResponse;
        assert.equal(parsedList.items[0]?.id, "proc:1.000123-mau-01");

        const detailHuman = createCaptureIo({
          DOS_API_KEY: "dos_sk_tpl_test_123",
        });
        assert.equal(
          await runCli(
            [
              "templates",
              "--id",
              "proc:1.000123-mau-01",
              "--as-of",
              "2026-12-20",
              "--base-url",
              baseUrl,
            ],
            detailHuman.io
          ),
          0
        );
        assert.equal(
          seenUrls[2],
          "/templates/proc%3A1.000123-mau-01?as_of_date=2026-12-20"
        );
        assert.match(detailHuman.out.join("\n"), /Official Legal Template:/);
        assert.match(detailHuman.out.join("\n"), /Legal Bases:/);
        assert.match(detailHuman.out.join("\n"), /01\/2021\/NĐ-CP/);

        const detailJson = createCaptureIo({
          DOS_API_KEY: "dos_sk_tpl_test_123",
        });
        assert.equal(
          await runCli(
            [
              "templates",
              "--id",
              "proc:1.000123-mau-01",
              "--base-url",
              baseUrl,
              "--json",
            ],
            detailJson.io
          ),
          0
        );
        const parsedDetail = JSON.parse(
          detailJson.out.join("\n")
        ) as TemplateDetail;
        assert.equal(parsedDetail.file_name, "mau-01-dkdn.docx");
      }
    );
  });

  it("queries GET /case-law and GET /case-law/:slug via loopback server in human and --json modes", async () => {
    const seenUrls: string[] = [];

    await withLoopbackServer(
      (req, res) => {
        seenUrls.push(req.url ?? "");
        res.writeHead(200, { "content-type": "application/json" });
        if ((req.url ?? "").startsWith("/case-law/")) {
          res.end(JSON.stringify(SAMPLE_PRECEDENT_DETAIL));
        } else {
          res.end(JSON.stringify(SAMPLE_PRECEDENTS_LIST));
        }
      },
      async (baseUrl) => {
        const listHuman = createCaptureIo({
          CUSTOM_LAW_KEY: "dos_sk_prec_test_456",
        });
        assert.equal(
          await runCli(
            [
              "precedents",
              "đồng phạm",
              "--domain",
              "hinh-su",
              "--status",
              "active",
              "--year",
              "2016",
              "--doc-uri",
              "vn/bl/1999/15-1999-qh10",
              "--as-of",
              "2026-12-20",
              "--page",
              "1",
              "--limit",
              "15",
              "--api-key-env",
              "CUSTOM_LAW_KEY",
              "--base-url",
              baseUrl,
            ],
            listHuman.io
          ),
          0
        );
        const listUrl = new URL(seenUrls[0]!, baseUrl);
        assert.equal(listUrl.pathname, "/case-law");
        assert.equal(listUrl.searchParams.get("q"), "đồng phạm");
        assert.equal(listUrl.searchParams.get("domain"), "hinh-su");
        assert.equal(listUrl.searchParams.get("status"), "active");
        assert.equal(listUrl.searchParams.get("year"), "2016");
        assert.equal(
          listUrl.searchParams.get("doc_uri"),
          "vn/bl/1999/15-1999-qh10"
        );
        assert.equal(listUrl.searchParams.get("page"), "1");
        assert.equal(listUrl.searchParams.get("limit"), "15");
        assert.match(listHuman.out.join("\n"), /Supreme Court Precedents/);
        assert.match(listHuman.out.join("\n"), /01\/2016\/AL/);
        assert.match(listHuman.out.join("\n"), /an-le-so-01-2016-al/);

        const listJson = createCaptureIo({
          DOS_API_KEY: "dos_sk_prec_test_456",
        });
        assert.equal(
          await runCli(
            [
              "precedents",
              "--query",
              "hợp đồng",
              "--base-url",
              baseUrl,
              "--json",
            ],
            listJson.io
          ),
          0
        );
        const parsedList = JSON.parse(
          listJson.out.join("\n")
        ) as CaseLawSearchOutput;
        assert.equal(parsedList.items[0]?.slug, "an-le-so-01-2016-al");

        const detailHuman = createCaptureIo({
          DOS_API_KEY: "dos_sk_prec_test_456",
        });
        assert.equal(
          await runCli(
            [
              "precedents",
              "--slug",
              "an-le-so-01-2016-al",
              "--base-url",
              baseUrl,
            ],
            detailHuman.io
          ),
          0
        );
        assert.equal(seenUrls[2], "/case-law/an-le-so-01-2016-al");
        assert.match(detailHuman.out.join("\n"), /Supreme Court Precedent:/);
        assert.match(detailHuman.out.join("\n"), /Legal Bases:/);
        assert.match(
          detailHuman.out.join("\n"),
          /vn\/bl\/1999\/15-1999-qh10\/art-93/
        );

        const detailJson = createCaptureIo({
          DOS_API_KEY: "dos_sk_prec_test_456",
        });
        assert.equal(
          await runCli(
            [
              "precedents",
              "--slug",
              "an-le-so-01-2016-al",
              "--base-url",
              baseUrl,
              "--json",
            ],
            detailJson.io
          ),
          0
        );
        const parsedDetail = JSON.parse(
          detailJson.out.join("\n")
        ) as CaseLawPrecedentDetail;
        assert.equal(parsedDetail.precedent_number, "01/2016/AL");
      }
    );
  });

  it("enforces SSRF URL guard, flag validation, and mode exclusivity", async () => {
    const cases: Array<{ argv: string[]; expectedError: RegExp }> = [
      {
        argv: ["templates", "--unknown-flag", "x"],
        expectedError: /unknown option --unknown-flag/,
      },
      {
        argv: ["precedents", "--unknown-flag", "x"],
        expectedError: /unknown option --unknown-flag/,
      },
      {
        argv: ["templates", "--validate-id"],
        expectedError: /--validate-id requires a value/,
      },
      {
        argv: ["templates", "--validate-id", "proc:1", "--check-url", "https://vbpl.vn"],
        expectedError: /mutually exclusive/,
      },
      {
        argv: ["templates", "--validate-id", "proc:1", "--domain", "thue"],
        expectedError: /--domain cannot be combined with --validate-id/,
      },
      {
        argv: ["templates", "--id", "proc:1", "--source-type", "procedure"],
        expectedError: /--source-type cannot be combined with --id/,
      },
      {
        argv: ["templates", "--id", "invalid-id"],
        expectedError: /invalid --id/,
      },
      {
        argv: ["templates", "foo", "--query", "bar"],
        expectedError: /either positionally or via --query/,
      },
      {
        argv: ["templates", "--source-type", "bogus"],
        expectedError: /--source-type must be one of/,
      },
      {
        argv: ["templates", "--status", "bogus"],
        expectedError: /--status must be one of/,
      },
      {
        argv: ["templates", "--as-of", "2026-02-30"],
        expectedError: /--as-of must be a valid YYYY-MM-DD/,
      },
      {
        argv: ["templates", "--page", "0"],
        expectedError: /--page must be an integer between 1 and 1000/,
      },
      {
        argv: ["templates", "--limit", "101"],
        expectedError: /--limit must be an integer between 1 and 100/,
      },
      {
        argv: ["templates", "--base-url", "http://api.dos.ai/v1/law"],
        expectedError: /--base-url must use https:\/\//,
      },
      {
        argv: ["templates", "--base-url", "http://169.254.169.254/latest/meta-data/"],
        expectedError: /--base-url must use https:\/\//,
      },
      {
        argv: ["precedents", "--validate-slug", "an-le-01", "--slug", "an-le-01"],
        expectedError: /mutually exclusive/,
      },
      {
        argv: ["precedents", "--validate-slug", "an-le-01", "--status", "active"],
        expectedError: /--status cannot be combined with --validate-slug/,
      },
      {
        argv: ["precedents", "--slug", "Bad_Slug"],
        expectedError: /invalid --slug/,
      },
      {
        argv: ["precedents", "--slug", "an-le-01", "--domain", "hinh-su"],
        expectedError: /--domain cannot be combined with --slug/,
      },
      {
        argv: ["precedents", "--domain", "unknown-domain"],
        expectedError: /--domain must be one of/,
      },
      {
        argv: ["precedents", "--status", "unknown-status"],
        expectedError: /--status must be one of/,
      },
      {
        argv: ["precedents", "--year", "1999"],
        expectedError: /--year must be an integer between 2000 and 2100/,
      },
      {
        argv: ["precedents", "--doc-uri", "not-a-uri"],
        expectedError: /--doc-uri must be a valid canonical/,
      },
      {
        argv: ["precedents", "--as-of", "not-a-date"],
        expectedError: /--as-of must be a valid YYYY-MM-DD/,
      },
      {
        argv: ["precedents", "--page", "201"],
        expectedError: /--page must be an integer between 1 and 200/,
      },
      {
        argv: ["precedents", "--limit", "51"],
        expectedError: /--limit must be an integer between 1 and 50/,
      },
      {
        argv: ["precedents", "--base-url", "http://evil.example/v1/law"],
        expectedError: /--base-url must use https:\/\//,
      },
      {
        argv: ["precedents", "--base-url", "https://api.dos.ai/v1/law"],
        expectedError: /API key is required/,
      },
    ];

    for (const tc of cases) {
      const cap = createCaptureIo({}, { fetch: NEVER_FETCH });
      const code = await runCli(tc.argv, cap.io);
      assert.equal(code, 1, `expected exit 1 for ${tc.argv.join(" ")}`);
      assert.match(
        cap.err.join("\n"),
        tc.expectedError,
        `unexpected stderr for ${tc.argv.join(" ")}: ${cap.err.join("\n")}`
      );
    }
  });

  it("formats API errors cleanly and strictly redacts secrets from stdout and stderr", async () => {
    const secret = "dos_sk_super_secret_token_999";

    await withLoopbackServer(
      (req, res) => {
        if ((req.url ?? "").startsWith("/templates")) {
          res.writeHead(401, {
            "content-type": "application/json",
            "x-request-id": "req_401_tpl",
          });
          res.end(
            JSON.stringify({
              error: {
                code: "UNAUTHORIZED",
                message: `Rejected credential Bearer ${secret} and raw ${secret}`,
              },
            })
          );
          return;
        }
        // Echo secret in JSON payload on 200 to verify stdout redaction as well
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            ...SAMPLE_PRECEDENT_DETAIL,
            title: `Leaked Bearer ${secret} and ${secret}`,
          })
        );
      },
      async (baseUrl) => {
        const errCap = createCaptureIo({});
        assert.equal(
          await runCli(
            [
              "templates",
              "--api-key",
              secret,
              "--base-url",
              baseUrl,
            ],
            errCap.io
          ),
          1
        );
        const stderrText = errCap.err.join("\n");
        assert.match(stderrText, /HTTP 401/);
        assert.match(stderrText, /request_id=req_401_tpl/);
        assert.equal(stderrText.includes(secret), false);
        assert.match(stderrText, /\[REDACTED\]/);

        const outCap = createCaptureIo({ DOS_API_KEY: secret });
        assert.equal(
          await runCli(
            [
              "precedents",
              "--slug",
              "an-le-so-01-2016-al",
              "--base-url",
              baseUrl,
              "--json",
            ],
            outCap.io
          ),
          0
        );
        const stdoutText = outCap.out.join("\n");
        assert.equal(stdoutText.includes(secret), false);
        assert.match(stdoutText, /\[REDACTED\]/);
      }
    );
  });

  it("runs offline validators end-to-end as a compiled CLI subprocess", async () => {
    const cliEntry = fileURLToPath(new URL("../src/cli.js", import.meta.url));

    const validId = await runSubprocess([
      cliEntry,
      "templates",
      "--validate-id",
      "proc:1.000123-mau-01",
      "--json",
    ]);
    assert.equal(validId.status, 0);
    assert.equal(JSON.parse(validId.stdout).valid, true);

    const invalidUrl = await runSubprocess([
      cliEntry,
      "templates",
      "--check-url",
      "http://example.com/file.pdf",
      "--json",
    ]);
    assert.equal(invalidUrl.status, 1);
    assert.equal(JSON.parse(invalidUrl.stdout).valid, false);

    const validSlug = await runSubprocess([
      cliEntry,
      "precedents",
      "--validate-slug",
      "an-le-so-01-2016-al",
      "--json",
    ]);
    assert.equal(validSlug.status, 0);
    assert.equal(JSON.parse(validSlug.stdout).valid, true);
  });

  it("supports --source-type curated_contract and --docx <curated:slug> [--out] [--force] [--json]", async () => {
    const fakeDocx = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x08, 0x00]);
    const tempDir = mkdtempSync(join(tmpdir(), "dos-law-docx-test-"));
    try {
      // Offline validation rejects non-curated IDs for --docx before any network call
      const badDocxId = createCaptureIo(
        { DOS_API_KEY: "dos_sk_test_key" },
        { fetch: NEVER_FETCH }
      );
      assert.equal(
        await runCli(["templates", "--docx", "proc:1.000123-mau-01"], badDocxId.io),
        1
      );
      assert.match(badDocxId.err.join("\n"), /invalid --docx/i);

      await withLoopbackServer(
        (req, res) => {
          const url = new URL(req.url ?? "/", "http://127.0.0.1");
          if (url.pathname === "/templates") {
            assert.equal(url.searchParams.get("source_type"), "curated_contract");
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                ...SAMPLE_TEMPLATES_LIST,
                filters: {
                  ...SAMPLE_TEMPLATES_LIST.filters,
                  source_type: "curated_contract",
                },
                counts_by_source: {
                  all: 5,
                  curated_contract: 2,
                  procedure: 2,
                  appendix: 1,
                },
              })
            );
            return;
          }
          if (url.pathname === "/templates/curated%3Ahdld-khong-thoi-han/docx") {
            res.writeHead(200, {
              "content-type":
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
              "content-disposition":
                'attachment; filename="hdld-khong-thoi-han.docx"',
              "x-request-id": "req_cli_docx_01",
            });
            res.end(fakeDocx);
            return;
          }
          res.writeHead(404, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              error: {
                code: "TEMPLATE_NOT_FOUND",
                message: "Not found",
                request_id: "req_cli_404",
              },
            })
          );
        },
        async (baseUrl) => {
          // 1. --source-type curated_contract
          const listCap = createCaptureIo({ DOS_API_KEY: "dos_sk_test_key" });
          assert.equal(
            await runCli(
              [
                "templates",
                "--source-type",
                "curated_contract",
                "--base-url",
                baseUrl,
              ],
              listCap.io
            ),
            0
          );
          assert.match(listCap.out.join("\n"), /curated_contract \(2\)/);

          // 2. --docx metadata-only mode (no --out)
          const metaCap = createCaptureIo({ DOS_API_KEY: "dos_sk_test_key" });
          assert.equal(
            await runCli(
              [
                "templates",
                "--docx",
                "curated:hdld-khong-thoi-han",
                "--base-url",
                baseUrl,
                "--json",
              ],
              metaCap.io
            ),
            0
          );
          const metaJson = JSON.parse(metaCap.out.join("\n")) as Record<
            string,
            unknown
          >;
          assert.equal(metaJson["ok"], true);
          assert.equal(metaJson["bytes"], fakeDocx.byteLength);
          assert.equal(metaJson["filename"], "hdld-khong-thoi-han.docx");
          assert.equal(metaJson["request_id"], "req_cli_docx_01");

          // 3. --docx --out writes verified bytes
          const outPath = join(tempDir, "nested", "hdld.docx");
          const writeCap = createCaptureIo({ DOS_API_KEY: "dos_sk_test_key" });
          assert.equal(
            await runCli(
              [
                "templates",
                "--docx",
                "curated:hdld-khong-thoi-han",
                "--out",
                outPath,
                "--base-url",
                baseUrl,
              ],
              writeCap.io
            ),
            0
          );
          assert.deepEqual(readFileSync(outPath), fakeDocx);
          assert.match(writeCap.out.join("\n"), /Downloaded DOCX template/);

          // 4. --out refuses accidental overwrite without --force
          const clobberCap = createCaptureIo(
            { DOS_API_KEY: "dos_sk_test_key" },
            { fetch: NEVER_FETCH }
          );
          assert.equal(
            await runCli(
              [
                "templates",
                "--docx",
                "curated:hdld-khong-thoi-han",
                "--out",
                outPath,
                "--base-url",
                baseUrl,
              ],
              clobberCap.io
            ),
            1
          );
          assert.match(clobberCap.err.join("\n"), /already exists.*--force/i);

          // 5. --out with --force overwrites existing file
          writeFileSync(outPath, "old-content");
          const forceCap = createCaptureIo({ DOS_API_KEY: "dos_sk_test_key" });
          assert.equal(
            await runCli(
              [
                "templates",
                "--docx",
                "curated:hdld-khong-thoi-han",
                "--out",
                outPath,
                "--force",
                "--base-url",
                baseUrl,
                "--json",
              ],
              forceCap.io
            ),
            0
          );
          assert.deepEqual(readFileSync(outPath), fakeDocx);

          // 6. --out refuses symlinks and directories
          const linkPath = join(tempDir, "link.docx");
          symlinkSync(outPath, linkPath);
          const linkCap = createCaptureIo(
            { DOS_API_KEY: "dos_sk_test_key" },
            { fetch: NEVER_FETCH }
          );
          assert.equal(
            await runCli(
              [
                "templates",
                "--docx",
                "curated:hdld-khong-thoi-han",
                "--out",
                linkPath,
                "--force",
                "--base-url",
                baseUrl,
              ],
              linkCap.io
            ),
            1
          );
          assert.match(linkCap.err.join("\n"), /symbolic link/i);

          const dirCap = createCaptureIo(
            { DOS_API_KEY: "dos_sk_test_key" },
            { fetch: NEVER_FETCH }
          );
          assert.equal(
            await runCli(
              [
                "templates",
                "--docx",
                "curated:hdld-khong-thoi-han",
                "--out",
                tempDir,
                "--force",
                "--base-url",
                baseUrl,
              ],
              dirCap.io
            ),
            1
          );
          assert.match(dirCap.err.join("\n"), /directory/i);
        }
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
