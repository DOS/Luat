import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { runCli, type CliIo } from "../src/cli.js";
import type { BrowseCatalogOutput, EvidencePack } from "../src/types.js";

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
  env: Record<string, string | undefined>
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

async function readBodyText(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

const SAMPLE_CATALOG_RESPONSE: BrowseCatalogOutput = {
  items: [
    {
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
      official_url: "https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371",
      quality_tier: "gold",
    },
    {
      doc_uri: "vn/cv/2024/1234-tct-cs",
      doc_number: "1234/TCT-CS",
      title: "Công văn hướng dẫn chính sách thuế giá trị gia tăng",
      doc_type: "cv",
      doc_type_label: "Công văn",
      issuer: "Tổng cục Thuế",
      issued_date: null,
      effective_date: null,
      domains: ["tax"],
      effectiveness_status: "amended",
      official_url: null,
      quality_tier: "silver",
    },
  ],
  pagination: {
    page: 2,
    limit: 10,
    total_items: 25,
    total_pages: 3,
  },
  facets: {
    total_documents: 42,
    counts_by_domain: [
      { key: "tax", label: "Thuế", count: 30 },
      { key: "einvoice", label: "Hóa đơn điện tử", count: 12 },
    ],
    counts_by_doc_type: [
      { key: "nd", label: "Nghị định", count: 15 },
      { key: "cv", label: "Công văn", count: 10 },
    ],
  },
  as_of_date: "2026-12-12",
};

const SAMPLE_EXCERPT =
  "Ký hiệu mẫu số hóa đơn, ký hiệu hóa đơn, số hóa đơn theo quy định tại Điều 10.";
const HIGHLIGHT_1_START = SAMPLE_EXCERPT.indexOf("Ký hiệu mẫu số hóa đơn");
const HIGHLIGHT_2_START = SAMPLE_EXCERPT.indexOf("Điều 10");

const SAMPLE_SEARCH_RESPONSE: EvidencePack = {
  query_as_of_date: "2025-12-31",
  answer_mode: "knowledge",
  confidence: "high",
  evidence: [
    {
      node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      version_id: "01950000-0000-7000-8000-000000000001",
      doc_number: "123/2020/ND-CP",
      quality_tier: "gold",
      effectiveness_at_date: "effective",
      valid_range: ["2022-07-01", "2026-07-01"],
      excerpt: SAMPLE_EXCERPT,
      official_url: "https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371",
      related_modifications: [
        {
          relation_type: "replaced_by",
          target_doc: "254/2026/ND-CP",
          target_uri: "vn/nd/2026/254-nd-cp",
          effective_from: "2026-07-01",
        },
      ],
      title: "Nghị định quy định về hóa đơn, chứng từ",
      doc_type: "nd",
      doc_type_label: "Nghị định",
      issuer: "Chính phủ",
      issued_date: "2020-10-19",
      effective_date: "2022-07-01",
      domains: ["tax", "einvoice"],
      breadcrumb: "Chương II > Mục 1 > Điều 10 > Khoản 2",
      highlights: [
        { start: HIGHLIGHT_1_START, end: HIGHLIGHT_1_START + "Ký hiệu mẫu số hóa đơn".length },
        { start: HIGHLIGHT_2_START, end: HIGHLIGHT_2_START + "Điều 10".length },
      ],
    },
    {
      node_uri: "vn/tt/2021/78-2021-tt-btc/art-8",
      version_id: "01950000-0000-7000-8000-000000000002",
      doc_number: "78/2021/TT-BTC",
      quality_tier: "gold",
      effectiveness_at_date: "effective",
      valid_range: ["2022-07-01", null],
      excerpt: "Hóa đơn điện tử khởi tạo từ máy tính tiền.",
      official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=150356",
      related_modifications: [],
    },
  ],
  wiki_context: [
    {
      page_id: "01950000-0000-7000-8000-000000000010",
      slug: "hoa-don-dien-tu",
      title: "Hóa đơn điện tử",
      as_of_date: "2025-12-31",
      verification_status: "verified",
      summary_excerpt: "Tổng hợp quy định về hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP.",
      source_version_ids: ["01950000-0000-7000-8000-000000000001"],
    },
  ],
  warnings: ["Nghị định 254/2026/ND-CP sẽ thay thế từ 2026-07-01."],
};

describe("dos-law-check catalog & search CLI subcommands", () => {
  it("documents catalog and search in --help usage", async () => {
    const cap = createCaptureIo();
    assert.equal(await runCli(["--help"], cap.io), 0);
    const help = cap.out.join("\n");
    assert.ok(help.includes("dos-law-check catalog"));
    assert.ok(help.includes("dos-law-check search"));
  });

  it("queries GET /catalog via loopback server and formats human-readable and --json outputs", async () => {
    const capturedRequests: Array<{
      method?: string;
      url: string;
      auth?: string;
    }> = [];
    const apiKey = "dos_sk_test_catalog_key_01";

    await withLoopbackServer(
      async (req, res) => {
        capturedRequests.push({
          method: req.method,
          url: req.url ?? "",
          auth: req.headers["authorization"],
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(SAMPLE_CATALOG_RESPONSE));
      },
      async (baseUrl) => {
        const human = createCaptureIo({ DOS_API_KEY: apiKey });
        const code = await runCli(
          [
            "catalog",
            "--domain",
            "tax",
            "--doc-type",
            "nghi_dinh",
            "--as-of",
            "2026-12-12",
            "--status",
            "effective",
            "--issuer",
            "Chính phủ",
            "--year",
            "2020",
            "--sort",
            "effective_desc",
            "--page",
            "2",
            "--limit",
            "10",
            "--base-url",
            baseUrl,
          ],
          human.io
        );
        assert.equal(code, 0);
        assert.equal(human.err.length, 0);

        const text = human.out.join("\n");
        assert.ok(text.includes("42 total document(s)"));
        assert.ok(text.includes("page 2/3"));
        assert.ok(text.includes("123/2020/ND-CP"));
        assert.ok(text.includes("Nghị định"));
        assert.ok(text.includes("effective"));
        assert.ok(text.includes("Nghị định quy định về hóa đơn, chứng từ"));
        assert.ok(text.includes("vn/nd/2020/123-nd-cp"));
        assert.ok(text.includes("Top domains: tax (Thuế: 30), einvoice (Hóa đơn điện tử: 12)"));
        assert.equal(text.includes(apiKey), false);

        assert.equal(capturedRequests.length, 1);
        assert.equal(capturedRequests[0]!.method, "GET");
        assert.equal(capturedRequests[0]!.auth, `Bearer ${apiKey}`);
        const reqUrl = new URL(capturedRequests[0]!.url, baseUrl);
        assert.equal(reqUrl.pathname, "/catalog");
        assert.equal(reqUrl.searchParams.get("domain"), "tax");
        assert.equal(reqUrl.searchParams.get("doc_type"), "nghi_dinh");
        assert.equal(reqUrl.searchParams.get("as_of_date"), "2026-12-12");
        assert.equal(reqUrl.searchParams.get("status"), "effective");
        assert.equal(reqUrl.searchParams.get("issuer"), "Chính phủ");
        assert.equal(reqUrl.searchParams.get("year"), "2020");
        assert.equal(reqUrl.searchParams.get("sort"), "effective_desc");
        assert.equal(reqUrl.searchParams.get("page"), "2");
        assert.equal(reqUrl.searchParams.get("limit"), "10");

        // --json mode with explicit --api-key override
        const flagKey = "dos_sk_test_catalog_flag_02";
        const jsonCap = createCaptureIo({});
        const jsonCode = await runCli(
          [
            "catalog",
            "--base-url",
            baseUrl,
            "--api-key",
            flagKey,
            "--json",
          ],
          jsonCap.io
        );
        assert.equal(jsonCode, 0);
        assert.equal(capturedRequests[1]!.auth, `Bearer ${flagKey}`);
        assert.deepEqual(JSON.parse(jsonCap.out[0]!), SAMPLE_CATALOG_RESPONSE);
        assert.equal(jsonCap.out.join("\n").includes(flagKey), false);
      }
    );

    // Empty catalog items formatted cleanly
    await withLoopbackServer(
      async (_req, res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            items: [],
            pagination: { page: 1, limit: 20, total_items: 0, total_pages: 0 },
            facets: {
              total_documents: 0,
              counts_by_domain: [],
              counts_by_doc_type: [],
            },
            as_of_date: "2026-12-12",
          } satisfies BrowseCatalogOutput)
        );
      },
      async (baseUrl) => {
        const emptyCap = createCaptureIo({ CUSTOM_LAW_KEY: apiKey });
        const emptyCode = await runCli(
          [
            "catalog",
            "--base-url",
            baseUrl,
            "--api-key-env",
            "CUSTOM_LAW_KEY",
          ],
          emptyCap.io
        );
        assert.equal(emptyCode, 0);
        assert.ok(emptyCap.out.join("\n").includes("No matching documents found."));
      }
    );
  });

  it("queries POST /search via loopback server with positional/--query, repeatable/comma domains, summary, and --json", async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const capturedAuths: Array<string | undefined> = [];
    const apiKey = "dos_sk_test_search_key_01";

    await withLoopbackServer(
      async (req, res) => {
        capturedAuths.push(req.headers["authorization"]);
        assert.equal(req.method, "POST");
        assert.equal(req.url, "/search");
        const bodyText = await readBodyText(req);
        capturedBodies.push(JSON.parse(bodyText) as Record<string, unknown>);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(SAMPLE_SEARCH_RESPONSE));
      },
      async (baseUrl) => {
        const human = createCaptureIo({ DOS_API_KEY: apiKey });
        const code = await runCli(
          [
            "search",
            "hóa đơn điện tử",
            "--as-of",
            "2025-12-31",
            "--domain",
            "tax,einvoice",
            "--domain",
            "labor,tax",
            "--min-tier",
            "silver",
            "--limit",
            "5",
            "--base-url",
            baseUrl,
          ],
          human.io
        );
        assert.equal(code, 0);
        assert.equal(human.err.length, 0);
        assert.equal(capturedAuths[0], `Bearer ${apiKey}`);
        assert.deepEqual(capturedBodies[0], {
          query: "hóa đơn điện tử",
          as_of_date: "2025-12-31",
          limit: 5,
          domains: ["tax", "einvoice", "labor"],
          min_tier: "silver",
        });

        const text = human.out.join("\n");
        assert.ok(text.includes("as of 2025-12-31"));
        assert.ok(text.includes("123/2020/ND-CP"));
        assert.ok(text.includes("vn/nd/2020/123-nd-cp/art-10/cl-2"));
        assert.ok(text.includes("[Nghị định]"));
        assert.ok(text.includes("Nghị định quy định về hóa đơn, chứng từ"));
        assert.ok(text.includes("effective"));
        assert.ok(text.includes("Ký hiệu mẫu số hóa đơn"));
        assert.ok(text.includes('Highlights: "Ký hiệu mẫu số hóa đơn", "Điều 10"'));
        assert.ok(text.includes("https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371"));
        assert.ok(text.includes("Wiki context:"));
        assert.ok(text.includes("Warnings:"));
        assert.equal(text.includes("undefined"), false);
        assert.equal(text.includes(apiKey), false);

        // --query flag + --json mode
        const jsonCap = createCaptureIo({});
        const flagKey = "dos_sk_test_search_flag_02";
        const jsonCode = await runCli(
          [
            "search",
            "--query",
            "thuế giá trị gia tăng",
            "--base-url",
            baseUrl,
            "--api-key",
            flagKey,
            "--json",
          ],
          jsonCap.io
        );
        assert.equal(jsonCode, 0);
        assert.equal(capturedAuths[1], `Bearer ${flagKey}`);
        assert.deepEqual(capturedBodies[1], { query: "thuế giá trị gia tăng" });
        assert.deepEqual(JSON.parse(jsonCap.out[0]!), SAMPLE_SEARCH_RESPONSE);
        assert.equal(jsonCap.out.join("\n").includes(flagKey), false);
      }
    );

    // Empty evidence array renders cleanly
    await withLoopbackServer(
      async (_req, res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            query_as_of_date: "2026-12-12",
            answer_mode: "knowledge",
            confidence: "insufficient_evidence",
            evidence: [],
            wiki_context: [],
            warnings: [],
          } satisfies EvidencePack)
        );
      },
      async (baseUrl) => {
        const emptyCap = createCaptureIo({ DOS_API_KEY: apiKey });
        const emptyCode = await runCli(
          ["search", "không tồn tại", "--base-url", baseUrl],
          emptyCap.io
        );
        assert.equal(emptyCode, 0);
        assert.ok(emptyCap.out.join("\n").includes("No matching legal evidence found."));
      }
    );
  });

  it("validates query, numeric/date/enum flags, and rejects unsafe non-HTTPS URLs", async () => {
    const apiKey = "dos_sk_test_valid_01";
    const invalidCases: Array<{ args: string[]; expectedErr: RegExp; env?: Record<string, string | undefined> }> = [
      // URL guard rejections
      {
        args: ["catalog", "--base-url", "http://example.com"],
        expectedErr: /https:\/\/ or local loopback/,
      },
      {
        args: ["search", "hóa đơn", "--base-url", "http://example.com"],
        expectedErr: /https:\/\/ or local loopback/,
      },
      {
        args: ["catalog", "--base-url", "http://127.0.0.1.evil.com"],
        expectedErr: /https:\/\/ or local loopback/,
      },
      {
        args: ["search", "hóa đơn", "--base-url", "ftp://api.dos.ai/v1/law"],
        expectedErr: /https:\/\/ or local loopback/,
      },
      // Numeric flag validation
      { args: ["catalog", "--year", "2020abc"], expectedErr: /--year must be an integer/ },
      { args: ["catalog", "--year", "1944"], expectedErr: /--year must be an integer/ },
      { args: ["catalog", "--year", "2101"], expectedErr: /--year must be an integer/ },
      { args: ["catalog", "--year", "-2020"], expectedErr: /--year must be an integer/ },
      { args: ["catalog", "--page", "0"], expectedErr: /--page must be an integer/ },
      { args: ["catalog", "--page", "501"], expectedErr: /--page must be an integer/ },
      { args: ["catalog", "--page", "abc"], expectedErr: /--page must be an integer/ },
      { args: ["catalog", "--limit", "0"], expectedErr: /--limit must be an integer/ },
      { args: ["catalog", "--limit", "51"], expectedErr: /--limit must be an integer/ },
      { args: ["catalog", "--limit", "1.5"], expectedErr: /--limit must be an integer/ },
      { args: ["search", "thuế", "--limit", "0"], expectedErr: /--limit must be an integer/ },
      { args: ["search", "thuế", "--limit", "51"], expectedErr: /--limit must be an integer/ },
      { args: ["search", "thuế", "--limit", "ten"], expectedErr: /--limit must be an integer/ },
      // Date & enum validation
      { args: ["catalog", "--as-of", "2026-02-29"], expectedErr: /--as-of must be a valid YYYY-MM-DD/ },
      { args: ["search", "thuế", "--as-of", "2026-13-01"], expectedErr: /--as-of must be a valid YYYY-MM-DD/ },
      { args: ["catalog", "--status", "repealed"], expectedErr: /--status must be one of/ },
      { args: ["catalog", "--sort", "newest"], expectedErr: /--sort must be one of/ },
      { args: ["catalog", "--doc-type", "invalid_type"], expectedErr: /invalid --doc-type/ },
      { args: ["search", "thuế", "--min-tier", "platinum"], expectedErr: /--min-tier must be one of/ },
      // Search query & domain validation
      { args: ["search"], expectedErr: /requires a non-empty <query>/ },
      { args: ["search", "   "], expectedErr: /requires a non-empty <query>/ },
      { args: ["search", "a", "b"], expectedErr: /unexpected argument/ },
      { args: ["search", "a", "--query", "b"], expectedErr: /not both/ },
      { args: ["search", "thuế", "--domain", ""], expectedErr: /--domain values must be non-empty/ },
      { args: ["search", "thuế", "--domain", "tax,"], expectedErr: /--domain values must be non-empty/ },
      { args: ["search", "thuế", "--doc-type", "invalid_type"], expectedErr: /invalid --doc-type/ },
      { args: ["search", "thuế", "--status", "repealed"], expectedErr: /--status must be one of/ },
      { args: ["search", "thuế", "--issuer", ""], expectedErr: /--issuer requires a non-empty/ },
      { args: ["search", "thuế", "--issuer", "   "], expectedErr: /--issuer requires a non-empty/ },
      { args: ["search", "thuế", "--issuer", "a".repeat(121)], expectedErr: /--issuer must be at most 120 characters/ },
      { args: ["catalog", "--issuer", ""], expectedErr: /--issuer requires a non-empty/ },
      { args: ["catalog", "--issuer", "a".repeat(121)], expectedErr: /--issuer must be at most 120 characters/ },
      { args: ["search", "thuế", "--year", "1944"], expectedErr: /--year must be an integer/ },
      { args: ["search", "thuế", "--year", "2101"], expectedErr: /--year must be an integer/ },
      { args: ["search", "thuế", "--year", "2020abc"], expectedErr: /--year must be an integer/ },
      { args: ["search", "thuế", "--year", "-2020"], expectedErr: /--year must be an integer/ },
      { args: ["search", "thuế", "--search-in", "body"], expectedErr: /--search-in must be one of: all, number, title, content/ },
      { args: ["catalog", "--search-in", "title"], expectedErr: /unknown option --search-in/ },
      // Missing value / unknown options / extra positional on catalog / missing key
      { args: ["catalog", "extra1", "extra2"], expectedErr: /unexpected argument/ },
      { args: ["catalog", "--unknown", "x"], expectedErr: /unknown option --unknown/ },
      { args: ["search", "thuế", "--unknown", "x"], expectedErr: /unknown option --unknown/ },
      { args: ["catalog", "--year", "--json"], expectedErr: /--year requires a value/ },
      { args: ["catalog", "--json=nope"], expectedErr: /--json does not accept a value/ },
      { args: ["catalog", "--api-key", ""], expectedErr: /--api-key requires a non-empty/ },
      { args: ["catalog", "--api-key-env", ""], expectedErr: /--api-key-env requires a non-empty/ },
      { args: ["catalog"], env: {}, expectedErr: /API key is required/ },
      { args: ["search", "thuế"], env: {}, expectedErr: /API key is required/ },
    ];

    for (const testCase of invalidCases) {
      const cap = createCaptureIo(testCase.env ?? { DOS_API_KEY: apiKey });
      const code = await runCli(testCase.args, cap.io);
      assert.equal(code, 1, `Expected exit 1 for ${JSON.stringify(testCase.args)}`);
      const stderrText = cap.err.join("\n");
      assert.match(
        stderrText,
        testCase.expectedErr,
        `Unexpected stderr for ${JSON.stringify(testCase.args)}: ${stderrText}`
      );
      assert.equal(stderrText.includes(apiKey), false);
    }
  });

  it("formats 401 and 400 API errors cleanly and strictly redacts secrets from stdout and stderr", async () => {
    const envSecret = "custom_secret_env_token_xyz";
    const flagSecret = "dos_sk_test_flag_leak_99";

    await withLoopbackServer(
      async (req, res) => {
        if (req.url?.startsWith("/catalog")) {
          res.writeHead(401, {
            "content-type": "application/json",
            "x-request-id": `req-401-${envSecret}`,
          });
          res.end(
            JSON.stringify({
              error: {
                type: "permission_error",
                code: "UNAUTHORIZED",
                message: `Invalid credentials: Authorization: Bearer ${envSecret} (${envSecret})`,
              },
            })
          );
          return;
        }

        res.writeHead(400, {
          "content-type": "application/json",
          "x-request-id": "req-search-400",
        });
        res.end(
          JSON.stringify({
            error: {
              type: "invalid_request_error",
              code: "INVALID_DATE_RANGE",
              message: `Bad as_of_date while using key ${flagSecret} (Bearer ${flagSecret})`,
            },
          })
        );
      },
      async (baseUrl) => {
        // 401 on catalog via DOS_API_KEY
        const cap401 = createCaptureIo({ DOS_API_KEY: envSecret });
        const code401 = await runCli(
          ["catalog", "--base-url", baseUrl],
          cap401.io
        );
        assert.equal(code401, 1);
        assert.equal(cap401.out.length, 0);
        const err401 = cap401.err.join("\n");
        assert.ok(err401.includes("HTTP 401"));
        assert.ok(err401.includes("UNAUTHORIZED"));
        assert.ok(err401.includes("permission_error"));
        assert.ok(err401.includes("request_id=req-401-[REDACTED]"));
        assert.equal(err401.includes(envSecret), false);

        // 400 on search via --api-key (even with --json)
        const cap400 = createCaptureIo({});
        const code400 = await runCli(
          [
            "search",
            "thuế",
            "--as-of",
            "2024-02-29",
            "--base-url",
            baseUrl,
            "--api-key",
            flagSecret,
            "--json",
          ],
          cap400.io
        );
        assert.equal(code400, 1);
        assert.equal(cap400.out.length, 0);
        const err400 = cap400.err.join("\n");
        assert.ok(err400.includes("HTTP 400"));
        assert.ok(err400.includes("INVALID_DATE_RANGE"));
        assert.ok(err400.includes("invalid_request_error"));
        assert.ok(err400.includes("request_id=req-search-400"));
        assert.equal(err400.includes(flagSecret), false);
      }
    );

    // Redact even if a 200 JSON payload echoes the secret
    await withLoopbackServer(
      async (_req, res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            ...SAMPLE_SEARCH_RESPONSE,
            warnings: [`Echoed ${flagSecret} and Bearer ${flagSecret}`],
          })
        );
      },
      async (baseUrl) => {
        const cap200 = createCaptureIo({});
        const code200 = await runCli(
          ["search", "hóa đơn", "--base-url", baseUrl, "--api-key", flagSecret, "--json"],
          cap200.io
        );
        assert.equal(code200, 0);
        const outText = cap200.out.join("\n");
        assert.equal(outText.includes(flagSecret), false);
        assert.ok(outText.includes("[REDACTED]"));
      }
    );
  });

  it("runs catalog and search end-to-end as a CLI subprocess against a loopback HTTP server", async () => {
    const cliPath = fileURLToPath(new URL("../src/cli.js", import.meta.url));
    const apiKey = "dos_sk_test_proc_key_01";

    await withLoopbackServer(
      async (req, res) => {
        if (req.url?.startsWith("/catalog")) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(SAMPLE_CATALOG_RESPONSE));
          return;
        }
        res.writeHead(401, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            error: { code: "UNAUTHORIZED", message: `Bad key ${apiKey}` },
          })
        );
      },
      async (baseUrl) => {
        const okProc = await runSubprocess(
          [cliPath, "catalog", "--base-url", baseUrl, "--limit", "5"],
          { DOS_API_KEY: apiKey }
        );
        assert.equal(okProc.status, 0);
        assert.ok(okProc.stdout.includes("123/2020/ND-CP"));
        assert.equal(okProc.stdout.includes(apiKey), false);
        assert.equal(okProc.stderr.includes(apiKey), false);

        const errProc = await runSubprocess(
          [cliPath, "search", "thuế", "--base-url", baseUrl, "--api-key", apiKey],
          {}
        );
        assert.equal(errProc.status, 1);
        assert.ok(errProc.stderr.includes("HTTP 401"));
        assert.equal(errProc.stderr.includes(apiKey), false);
      }
    );
  });

  it("supports --scope and --province on catalog and search, validates conflicts, and displays jurisdiction metadata", async () => {
    const help = createCaptureIo();
    assert.equal(await runCli(["--help"], help.io), 0);
    const helpText = help.out.join("\n");
    assert.ok(helpText.includes("--scope <central|provincial|all>"));
    assert.ok(helpText.includes("--province <slug|name>"));

    const apiKey = "dos_sk_test_jurisdiction_01";
    const capturedCatalogUrls: string[] = [];
    const capturedSearchBodies: Array<Record<string, unknown>> = [];

    const enrichedCatalog: BrowseCatalogOutput = {
      items: [
        {
          ...SAMPLE_CATALOG_RESPONSE.items[0]!,
          jurisdiction_scope: "provincial",
          province_code: "ho-chi-minh",
          province_name: "TP. Hồ Chí Minh",
        },
        {
          ...SAMPLE_CATALOG_RESPONSE.items[1]!,
          jurisdiction_scope: "central",
          province_code: null,
          province_name: null,
        },
      ],
      pagination: SAMPLE_CATALOG_RESPONSE.pagination,
      facets: {
        ...SAMPLE_CATALOG_RESPONSE.facets,
        counts_by_scope: [
          { key: "provincial", label: "Cấp tỉnh", count: 18 },
          { key: "central", label: "Trung ương", count: 24 },
        ],
        counts_by_province: [
          { key: "ho-chi-minh", label: "TP. Hồ Chí Minh", count: 12 },
          { key: "ha-noi", label: "TP. Hà Nội", count: 6 },
        ],
      },
      as_of_date: "2026-12-12",
    };

    const enrichedSearch: EvidencePack = {
      ...SAMPLE_SEARCH_RESPONSE,
      evidence: [
        {
          ...SAMPLE_SEARCH_RESPONSE.evidence[0]!,
          jurisdiction_scope: "provincial",
          province_code: "da-nang",
          province_name: "TP. Đà Nẵng",
        },
        {
          ...SAMPLE_SEARCH_RESPONSE.evidence[1]!,
          jurisdiction_scope: "central",
          province_code: null,
          province_name: null,
        },
      ],
    };

    await withLoopbackServer(
      async (req, res) => {
        if (req.url?.startsWith("/catalog")) {
          capturedCatalogUrls.push(req.url);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(enrichedCatalog));
          return;
        }
        const bodyText = await readBodyText(req);
        capturedSearchBodies.push(JSON.parse(bodyText) as Record<string, unknown>);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(enrichedSearch));
      },
      async (baseUrl) => {
        // Validation rejects before making HTTP requests
        const invalidCases: Array<{ args: string[]; expectedErr: RegExp }> = [
          {
            args: ["catalog", "--scope", "local", "--base-url", baseUrl],
            expectedErr: /--scope must be one of: central, provincial, all/,
          },
          {
            args: ["search", "thuế", "--scope", "local", "--base-url", baseUrl],
            expectedErr: /--scope must be one of: central, provincial, all/,
          },
          {
            args: ["catalog", "--province", "   ", "--base-url", baseUrl],
            expectedErr: /--province requires a non-empty value/,
          },
          {
            args: ["search", "thuế", "--province", "", "--base-url", baseUrl],
            expectedErr: /--province requires a non-empty value/,
          },
          {
            args: ["catalog", "--province", "a".repeat(121), "--base-url", baseUrl],
            expectedErr: /--province must be at most 120 characters/,
          },
          {
            args: ["catalog", "--scope", "central", "--province", "ha-noi", "--base-url", baseUrl],
            expectedErr: /--scope central cannot be combined with --province/,
          },
          {
            args: ["search", "thuế", "--scope", "central", "--province", "TP. Hồ Chí Minh", "--base-url", baseUrl],
            expectedErr: /--scope central cannot be combined with --province/,
          },
        ];

        for (const tc of invalidCases) {
          const cap = createCaptureIo({ DOS_API_KEY: apiKey });
          const code = await runCli(tc.args, cap.io);
          assert.equal(code, 1);
          assert.match(cap.err.join("\n"), tc.expectedErr);
        }
        assert.equal(capturedCatalogUrls.length, 0);
        assert.equal(capturedSearchBodies.length, 0);

        // Catalog with --scope & --province
        const catCap = createCaptureIo({ DOS_API_KEY: apiKey });
        const catCode = await runCli(
          [
            "catalog",
            "--scope",
            "provincial",
            "--province",
            "ho-chi-minh",
            "--base-url",
            baseUrl,
          ],
          catCap.io
        );
        assert.equal(catCode, 0);
        const catText = catCap.out.join("\n");
        assert.ok(catText.includes("Scope: provincial"));
        assert.ok(catText.includes("Province: TP. Hồ Chí Minh (ho-chi-minh)"));
        assert.ok(catText.includes("Scope: central"));
        assert.ok(catText.includes("Top scopes: provincial (Cấp tỉnh: 18), central (Trung ương: 24)"));
        assert.ok(catText.includes("Top provinces: ho-chi-minh (TP. Hồ Chí Minh: 12), ha-noi (TP. Hà Nội: 6)"));

        const catUrl = new URL(capturedCatalogUrls[0]!, baseUrl);
        assert.equal(catUrl.searchParams.get("scope"), "provincial");
        assert.equal(catUrl.searchParams.get("province"), "ho-chi-minh");

        // Search with --scope & --province (name)
        const searchCap = createCaptureIo({ DOS_API_KEY: apiKey });
        const searchCode = await runCli(
          [
            "search",
            "hỗ trợ doanh nghiệp",
            "--scope",
            "all",
            "--province",
            "TP. Đà Nẵng",
            "--base-url",
            baseUrl,
          ],
          searchCap.io
        );
        assert.equal(searchCode, 0);
        const searchText = searchCap.out.join("\n");
        assert.ok(searchText.includes("Scope: provincial"));
        assert.ok(searchText.includes("Province: TP. Đà Nẵng (da-nang)"));
        assert.ok(searchText.includes("Scope: central"));
        assert.deepEqual(capturedSearchBodies[0], {
          query: "hỗ trợ doanh nghiệp",
          scope: "all",
          province: "TP. Đà Nẵng",
        });
      }
    );
  });

  it("supports --doc-type, --status, --issuer, --year, and --search-in on search and updates --help", async () => {
    const help = createCaptureIo();
    assert.equal(await runCli(["--help"], help.io), 0);
    const searchHelpLine = help.out
      .join("\n")
      .split("\n")
      .find((line) => line.includes("dos-law-check search"));
    assert.ok(searchHelpLine);
    assert.ok(searchHelpLine.includes("--doc-type <type>"));
    assert.ok(searchHelpLine.includes("--status <status>"));
    assert.ok(searchHelpLine.includes("--issuer <text>"));
    assert.ok(searchHelpLine.includes("--year <YYYY>"));
    assert.ok(searchHelpLine.includes("--search-in <all|number|title|content>"));

    const apiKey = "dos_sk_test_adv_search_01";
    const capturedSearchBodies: Array<Record<string, unknown>> = [];

    await withLoopbackServer(
      async (req, res) => {
        assert.equal(req.method, "POST");
        assert.equal(req.url, "/search");
        const bodyText = await readBodyText(req);
        capturedSearchBodies.push(JSON.parse(bodyText) as Record<string, unknown>);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(SAMPLE_SEARCH_RESPONSE));
      },
      async (baseUrl) => {
        // Invalid filter combinations fail before HTTP call
        const badCap = createCaptureIo({ DOS_API_KEY: apiKey });
        const badCode = await runCli(
          [
            "search",
            "thuế",
            "--scope",
            "central",
            "--province",
            "ha-noi",
            "--doc-type",
            "nd",
            "--base-url",
            baseUrl,
          ],
          badCap.io
        );
        assert.equal(badCode, 1);
        assert.match(badCap.err.join("\n"), /--scope central cannot be combined with --province/);
        assert.equal(capturedSearchBodies.length, 0);

        // All 5 new filters forwarded cleanly
        const cap1 = createCaptureIo({ DOS_API_KEY: apiKey });
        const code1 = await runCli(
          [
            "search",
            "123/2020/ND-CP",
            "--doc-type",
            "nghi_dinh",
            "--status",
            "effective",
            "--issuer",
            "  Chính phủ  ",
            "--year",
            "2020",
            "--search-in",
            "number",
            "--base-url",
            baseUrl,
          ],
          cap1.io
        );
        assert.equal(code1, 0);
        assert.equal(cap1.err.length, 0);

        // Boundary year (1945, 2100) and 120-char issuer accepted
        const maxIssuer = "B".repeat(120);
        const cap2 = createCaptureIo({ DOS_API_KEY: apiKey });
        const code2 = await runCli(
          [
            "search",
            "hiến pháp",
            "--doc-type",
            "hp",
            "--status",
            "expired",
            "--issuer",
            maxIssuer,
            "--year",
            "1945",
            "--search-in",
            "title",
            "--base-url",
            baseUrl,
            "--json",
          ],
          cap2.io
        );
        assert.equal(code2, 0);

        const cap3 = createCaptureIo({ DOS_API_KEY: apiKey });
        const code3 = await runCli(
          [
            "search",
            "hóa đơn",
            "--year",
            "2100",
            "--search-in",
            "content",
            "--base-url",
            baseUrl,
          ],
          cap3.io
        );
        assert.equal(code3, 0);

        assert.deepEqual(capturedSearchBodies[0], {
          query: "123/2020/ND-CP",
          doc_type: "nghi_dinh",
          status: "effective",
          issuer: "Chính phủ",
          year: 2020,
          search_in: "number",
        });
        assert.deepEqual(capturedSearchBodies[1], {
          query: "hiến pháp",
          doc_type: "hp",
          status: "expired",
          issuer: maxIssuer,
          year: 1945,
          search_in: "title",
        });
        assert.deepEqual(capturedSearchBodies[2], {
          query: "hóa đơn",
          year: 2100,
          search_in: "content",
        });
      }
    );
  });

  it("supports positional [query], --q, --query, validation, and degraded warning on catalog", async () => {
    const help = createCaptureIo();
    assert.equal(await runCli(["--help"], help.io), 0);
    const catalogHelpLine = help.out
      .join("\n")
      .split("\n")
      .find((line) => line.includes("dos-law-check catalog"));
    assert.ok(catalogHelpLine);
    assert.ok(catalogHelpLine.includes("[query]"));
    assert.ok(catalogHelpLine.includes("--q <text>"));
    assert.ok(catalogHelpLine.includes("--query <text>"));

    const apiKey = "dos_sk_test_catalog_q_01";
    const capturedUrls: string[] = [];
    let respondDegraded = false;

    await withLoopbackServer(
      async (req, res) => {
        capturedUrls.push(req.url ?? "");
        const payload: BrowseCatalogOutput = {
          ...SAMPLE_CATALOG_RESPONSE,
          ...(respondDegraded ? { degraded: true } : {}),
        };
        res.writeHead(200, {
          "content-type": "application/json",
          ...(respondDegraded ? { "cache-control": "no-store" } : {}),
        });
        res.end(JSON.stringify(payload));
      },
      async (baseUrl) => {
        // Validation rejects conflicts, >160 chars, and missing value before HTTP call
        const invalidCases: Array<{ args: string[]; expectedErr: RegExp }> = [
          {
            args: ["catalog", "thuế", "--q", "hóa đơn", "--base-url", baseUrl],
            expectedErr: /conflicting catalog query/,
          },
          {
            args: ["catalog", "thuế", "--query", "hóa đơn", "--base-url", baseUrl],
            expectedErr: /conflicting catalog query/,
          },
          {
            args: ["catalog", "--q", "thuế", "--query", "hóa đơn", "--base-url", baseUrl],
            expectedErr: /conflicting catalog query/,
          },
          {
            args: ["catalog", "--q", "thuế", "--q", "hóa đơn", "--base-url", baseUrl],
            expectedErr: /conflicting catalog query/,
          },
          {
            args: ["catalog", "a".repeat(161), "--base-url", baseUrl],
            expectedErr: /at most 160 characters/,
          },
          {
            args: ["catalog", "--q", "a".repeat(161), "--base-url", baseUrl],
            expectedErr: /at most 160 characters/,
          },
          {
            args: ["catalog", "--query", "a".repeat(161), "--base-url", baseUrl],
            expectedErr: /at most 160 characters/,
          },
          {
            args: ["catalog", "--q", "--json", "--base-url", baseUrl],
            expectedErr: /--q requires a value/,
          },
        ];

        for (const tc of invalidCases) {
          const cap = createCaptureIo({ DOS_API_KEY: apiKey });
          const code = await runCli(tc.args, cap.io);
          assert.equal(code, 1, `Expected exit 1 for ${JSON.stringify(tc.args)}`);
          assert.match(cap.err.join("\n"), tc.expectedErr);
        }
        assert.equal(capturedUrls.length, 0);

        // 1. Positional [query] trimmed and forwarded; non-degraded omits warning
        const posCap = createCaptureIo({ DOS_API_KEY: apiKey });
        assert.equal(
          await runCli(["catalog", "  hóa đơn điện tử  ", "--base-url", baseUrl], posCap.io),
          0
        );
        assert.equal(new URL(capturedUrls[0]!, baseUrl).searchParams.get("q"), "hóa đơn điện tử");
        assert.equal(posCap.out.join("\n").includes("degraded"), false);

        // 2. --q flag forwarded alongside other filters
        const qFlagCap = createCaptureIo({ DOS_API_KEY: apiKey });
        assert.equal(
          await runCli(
            ["catalog", "--q", "123/2020/ND-CP", "--domain", "tax", "--base-url", baseUrl],
            qFlagCap.io
          ),
          0
        );
        const qFlagUrl = new URL(capturedUrls[1]!, baseUrl);
        assert.equal(qFlagUrl.searchParams.get("q"), "123/2020/ND-CP");
        assert.equal(qFlagUrl.searchParams.get("domain"), "tax");

        // 3. --query flag with exact 160-char boundary after trimming
        const maxQ = "x".repeat(160);
        const queryFlagCap = createCaptureIo({ DOS_API_KEY: apiKey });
        assert.equal(
          await runCli(["catalog", "--query", `  ${maxQ}  `, "--base-url", baseUrl], queryFlagCap.io),
          0
        );
        assert.equal(new URL(capturedUrls[2]!, baseUrl).searchParams.get("q"), maxQ);

        // 4. Whitespace-only positional & --q cleanly omit q param
        const wsPosCap = createCaptureIo({ DOS_API_KEY: apiKey });
        assert.equal(
          await runCli(["catalog", "   ", "--base-url", baseUrl], wsPosCap.io),
          0
        );
        assert.equal(new URL(capturedUrls[3]!, baseUrl).searchParams.has("q"), false);

        const wsFlagCap = createCaptureIo({ DOS_API_KEY: apiKey });
        assert.equal(
          await runCli(["catalog", "--q", "   ", "--base-url", baseUrl], wsFlagCap.io),
          0
        );
        assert.equal(new URL(capturedUrls[4]!, baseUrl).searchParams.has("q"), false);

        // 5. Identical duplicate values are accepted without conflict
        const dupCap = createCaptureIo({ DOS_API_KEY: apiKey });
        assert.equal(
          await runCli(["catalog", "thuế", "--q", "thuế", "--base-url", baseUrl], dupCap.io),
          0
        );
        assert.equal(new URL(capturedUrls[5]!, baseUrl).searchParams.get("q"), "thuế");

        // 6. Degraded response emits clear warning in human output and stays pure JSON in --json mode
        respondDegraded = true;
        const degHuman = createCaptureIo({ DOS_API_KEY: apiKey });
        assert.equal(
          await runCli(["catalog", "--q", "thuế", "--base-url", baseUrl], degHuman.io),
          0
        );
        assert.equal(degHuman.err.length, 0);
        const degHumanText = degHuman.out.join("\n");
        assert.ok(
          degHumanText.includes(
            "Warning: catalog response is degraded (partial/fallback results; Cache-Control: no-store)."
          )
        );

        const degJson = createCaptureIo({ DOS_API_KEY: apiKey });
        assert.equal(
          await runCli(["catalog", "--q", "thuế", "--base-url", baseUrl, "--json"], degJson.io),
          0
        );
        assert.equal(degJson.err.length, 0);
        assert.equal(degJson.out.length, 1);
        const parsedJson = JSON.parse(degJson.out[0]!) as BrowseCatalogOutput;
        assert.equal(parsedJson.degraded, true);
        assert.equal(degJson.out[0]!.includes("Warning:"), false);
      }
    );
  });
});
