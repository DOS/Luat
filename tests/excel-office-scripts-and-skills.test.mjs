import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildEffectivenessPayload,
  buildSearchPayload,
  buildVerifyCitationPayload,
  callDosLawApi,
  escapeSpreadsheetFormula,
  formatHttpErrorVi,
  formatValidRange,
  isAllowedBaseUrl,
  isCanonicalUri,
  kiemTraHieuLuc,
  mapEffectivenessStatusVi,
  mapVerdictVi,
  normalizeBatchMode,
  parseCitationString,
  runBatchRows,
  sanitizeSecrets,
  traCuuLuat,
  validateApiKey,
  validateAsOfDate,
  xacMinhTrichDan,
} from "../examples/excel-office-scripts/dos-law-excel-core.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const EXCEL_DIR = join(REPO_ROOT, "examples/excel-office-scripts");
const SKILLS_DIR = join(REPO_ROOT, "skills");
const MCP_TOOLS_PATH = join(REPO_ROOT, "mcp/tools.json");

const EXPECTED_SKILLS = [
  "vn-citation-verify",
  "vn-compliance-check",
  "vn-contract-review",
  "vn-labor-hr-check",
  "vn-law-research",
  "vn-tax-deadline-check",
];

function startLoopbackServer(handler) {
  return new Promise((resolveServer, rejectServer) => {
    const server = createServer(async (req, res) => {
      try {
        const chunks = [];
        for await (const chunk of req) {
          chunks.push(chunk);
        }
        const rawBody = Buffer.concat(chunks).toString("utf8");
        const parsedBody = rawBody ? JSON.parse(rawBody) : null;
        await handler(req, res, parsedBody);
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: { code: "INTERNAL_ERROR", message: err.message },
          })
        );
      }
    });
    server.on("error", rejectServer);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolveServer({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}/v1/law`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

describe("Excel Office Scripts (.osts) structure & security hygiene", () => {
  const ostsPath = join(EXCEL_DIR, "dos-law-excel.osts");
  const osts = readFileSync(ostsPath, "utf8");

  it("defines Office Script main() and required Vietnamese legal workflows", () => {
    assert.ok(existsSync(ostsPath), "Missing dos-law-excel.osts");
    assert.ok(osts.includes("ExcelScript.Workbook"), "Missing ExcelScript.Workbook type");
    assert.match(osts, /async\s+function\s+main\s*\(\s*workbook:\s*ExcelScript\.Workbook/);
    for (const fnName of [
      "traCuuLuat",
      "kiemTraHieuLuc",
      "xacMinhTrichDan",
      "runActiveTableBatch",
    ]) {
      assert.ok(osts.includes(`function ${fnName}`), `Missing function ${fnName}`);
    }
  });

  it("targets https://api.dos.ai/v1/law and covers /search, /effectiveness, /citations/verify", () => {
    assert.ok(osts.includes("https://api.dos.ai/v1/law"));
    assert.ok(osts.includes('"/search"'));
    assert.ok(osts.includes('"/effectiveness"'));
    assert.ok(osts.includes('"/citations/verify"'));
    assert.ok(osts.includes("Canonical URI"));
    assert.ok(osts.includes("valid_range"));
    assert.ok(osts.includes("official_url"));
  });

  it("maintains Office Scripts sandbox compatibility, zero secrets, and zero retired-host references", () => {
    assert.equal(/^\s*(?:import|export)\b/m.test(osts), false, "Office Scripts cannot use ES import/export");
    assert.equal(/\bprocess\.env\b|\brequire\s*\(/.test(osts), false, "Office Scripts cannot use Node globals");
    assert.equal(/dos_sk_[A-Za-z0-9]{16,}/.test(osts), false, "Must never hardcode dos_sk_ keys");
    assert.equal(/\blaw\.dos\.ai\b/i.test(osts), false, "Must never reference retired host law.dos.ai");
    assert.equal(/AGPL-3\.0/i.test(osts), false);
    assert.equal(/drizzle-orm|CREATE\s+TABLE/i.test(osts), false);
  });

  it("validates YYYY-MM-DD dates and maps HTTP 401/402/429 in Vietnamese", () => {
    assert.ok(osts.includes("YYYY-MM-DD"));
    assert.ok(osts.includes("401"));
    assert.ok(osts.includes("402"));
    assert.ok(osts.includes("429"));
    assert.ok(osts.includes("https://app.dos.ai/billing"));
  });
});

describe("dos-law-excel-core.mjs pure helpers & validators", () => {
  it("validates Canonical ELI/AKN URIs and rejects inverted depth order", () => {
    assert.equal(isCanonicalUri("vn/nd/2020/123-nd-cp"), true);
    assert.equal(isCanonicalUri("vn/nd/2020/123-nd-cp/art-10/cl-2"), true);
    assert.equal(isCanonicalUri("vn/luat/2019/45-2019-qh14/ch-3/art-17/cl-1/pt-a"), true);

    assert.equal(isCanonicalUri("vn/nd/2020/123-nd-cp/cl-2/art-10"), false);
    assert.equal(isCanonicalUri("vn/nd/2020/123-nd-cp/art-10/art-11"), false);
    assert.equal(isCanonicalUri("123/2020/NĐ-CP"), false);
    assert.equal(isCanonicalUri("vn/nd"), false);
  });

  it("validates ISO YYYY-MM-DD calendar dates strictly", () => {
    assert.deepEqual(validateAsOfDate("2026-07-01"), { ok: true, value: "2026-07-01" });
    assert.equal(validateAsOfDate("2026-02-30").ok, false);
    assert.equal(validateAsOfDate("2026-13-01").ok, false);
    assert.equal(validateAsOfDate("01/07/2026").ok, false);
    assert.equal(validateAsOfDate("").ok, false);
    assert.deepEqual(validateAsOfDate("", { allowEmpty: true }), { ok: true, value: "" });
    assert.deepEqual(validateAsOfDate("", { defaultToToday: true, today: "2026-12-17" }), {
      ok: true,
      value: "2026-12-17",
    });
  });

  it("validates API keys and redacts secrets without leaking credentials", () => {
    assert.equal(validateApiKey("").ok, false);
    assert.equal(validateApiKey("dos_sk_...").ok, false);
    assert.equal(validateApiKey("PASTE_YOUR_DOS_API_KEY").ok, false);
    assert.equal(validateApiKey("bad key").ok, false);
    assert.deepEqual(validateApiKey("test-runtime-key"), { ok: true, value: "test-runtime-key" });

    const redacted = sanitizeSecrets("Bearer my-runtime-secret-token dos_sk_example12345", [
      "my-runtime-secret-token",
    ]);
    assert.equal(redacted.includes("my-runtime-secret-token"), false);
    assert.equal(redacted.includes("dos_sk_example12345"), false);
  });

  it("parses Vietnamese citations and builds REST v1 payloads accurately", () => {
    const parsed = parseCitationString("Khoản 2 Điều 10 Nghị định 123/2020/NĐ-CP");
    assert.equal(parsed.citedDocNumber, "123/2020/NĐ-CP");
    assert.equal(parsed.citedArticle, "Khoản 2 Điều 10");

    const searchBuilt = buildSearchPayload({
      query: "hóa đơn điện tử",
      domains: "tax, e-invoices, tax",
      limit: 99,
      asOfDate: "2026-07-01",
    });
    assert.equal(searchBuilt.ok, true);
    assert.deepEqual(searchBuilt.payload, {
      query: "hóa đơn điện tử",
      limit: 50,
      domains: ["tax", "e-invoices"],
      as_of_date: "2026-07-01",
    });

    const effBuilt = buildEffectivenessPayload({
      docUriOrNodeUri: "vn/nd/2020/123-nd-cp/art-10",
      asOfDate: "2026-07-01",
    });
    assert.equal(effBuilt.ok, true);
    assert.deepEqual(effBuilt.payload, {
      doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10",
      as_of_date: "2026-07-01",
    });

    const verifyBuilt = buildVerifyCitationPayload({
      claimText: parsed.claimText,
      citedDocNumber: parsed.citedDocNumber,
      citedArticle: parsed.citedArticle,
      asOfDate: "2026-07-01",
    });
    assert.equal(verifyBuilt.ok, true);
    assert.deepEqual(verifyBuilt.payload, {
      claim_text: "Khoản 2 Điều 10 Nghị định 123/2020/NĐ-CP",
      cited_doc_number: "123/2020/NĐ-CP",
      cited_article: "Khoản 2 Điều 10",
      as_of_date: "2026-07-01",
    });
  });

  it("maps Vietnamese labels, formats valid_range, and neutralizes formula injection", () => {
    assert.equal(mapEffectivenessStatusVi("effective"), "Còn hiệu lực");
    assert.equal(mapEffectivenessStatusVi("amended"), "Sửa đổi một phần");
    assert.equal(mapEffectivenessStatusVi("expired"), "Hết hiệu lực");
    assert.equal(mapEffectivenessStatusVi("not_yet_effective"), "Chưa có hiệu lực");

    assert.equal(mapVerdictVi("supported"), "Hợp lệ (Có căn cứ)");
    assert.equal(mapVerdictVi("contradicted"), "Mâu thuẫn với văn bản gốc");

    assert.equal(formatValidRange(["2020-10-19", null]), "2020-10-19 → hiện tại");
    assert.equal(formatValidRange(["2020-10-19", "2026-01-01"]), "2020-10-19 → 2026-01-01");

    assert.equal(escapeSpreadsheetFormula("=CMD()"), "'=CMD()");
    assert.equal(escapeSpreadsheetFormula("+SUM(A1)"), "'+SUM(A1)");
    assert.equal(escapeSpreadsheetFormula("Còn hiệu lực"), "Còn hiệu lực");

    assert.equal(normalizeBatchMode("xác minh"), "xac_minh_trich_dan");
    assert.equal(normalizeBatchMode("tra cứu"), "tra_cuu");
    assert.equal(normalizeBatchMode("hiệu lực"), "kiem_tra_hieu_luc");
  });

  it("rejects insecure non-loopback HTTP URLs and formats 401/402/429 in Vietnamese", () => {
    assert.equal(isAllowedBaseUrl("https://api.dos.ai/v1/law"), true);
    assert.equal(isAllowedBaseUrl("http://127.0.0.1:8787/v1/law"), true);
    assert.equal(isAllowedBaseUrl("http://api.dos.ai/v1/law"), false);
    assert.equal(isAllowedBaseUrl("https://user:pass@api.dos.ai/v1/law"), false);

    assert.ok(formatHttpErrorVi(401, null).includes("401 (UNAUTHORIZED)"));
    assert.ok(formatHttpErrorVi(402, null).includes("https://app.dos.ai/billing"));
    assert.ok(formatHttpErrorVi(429, null, { "retry-after": "15" }).includes("15 giây"));
  });
});

describe("dos-law-excel-core.mjs loopback HTTP execution", () => {
  it("executes traCuuLuat, kiemTraHieuLuc (URI & non-URI fallback), xacMinhTrichDan, and runBatchRows", async () => {
    const requests = [];
    const runtimeSecret = "local-loopback-bearer-secret";

    const srv = await startLoopbackServer((req, res, body) => {
      requests.push({
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        body,
      });

      if (req.url === "/v1/law/search" && req.method === "POST") {
        if (body.query === "empty-query-test") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              query_as_of_date: "2026-07-01",
              answer_mode: "knowledge",
              confidence: "insufficient_evidence",
              evidence: [],
              wiki_context: [],
              warnings: ["Không tìm thấy văn bản phù hợp."],
            })
          );
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            query_as_of_date: "2026-07-01",
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [
              {
                node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
                version_id: "01950000-0000-7000-8000-000000000001",
                doc_number: "123/2020/NĐ-CP",
                quality_tier: "gold",
                effectiveness_at_date: "effective",
                valid_range: ["2020-10-19", null],
                excerpt: "Hóa đơn điện tử khởi tạo từ máy tính tiền...",
                official_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=201319",
                related_modifications: [],
              },
            ],
            wiki_context: [],
            warnings: [],
          })
        );
        return;
      }

      if (req.url === "/v1/law/citations/verify" && req.method === "POST") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            verdict: "supported",
            citation_exists: true,
            effective_on_date: true,
            evidence_pack: {
              query_as_of_date: body.as_of_date || "2026-07-01",
              answer_mode: "knowledge",
              confidence: "high",
              evidence: [
                {
                  node_uri: "vn/nd/2020/123-nd-cp/art-10",
                  version_id: "01950000-0000-7000-8000-000000000002",
                  doc_number: "123/2020/NĐ-CP",
                  quality_tier: "gold",
                  effectiveness_at_date: "effective",
                  valid_range: ["2020-10-19", null],
                  excerpt: "Nội dung Điều 10 Nghị định 123/2020/NĐ-CP.",
                  official_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=201319",
                  related_modifications: [],
                },
              ],
              wiki_context: [],
              warnings: [],
            },
          })
        );
        return;
      }

      if (req.url === "/v1/law/effectiveness" && req.method === "POST") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            uri: body.doc_uri_or_node_uri,
            as_of_date: body.as_of_date,
            effectiveness_status: "amended",
            valid_range: ["2020-10-19", null],
            modifying_edges: [
              {
                edge_id: "01950000-0000-7000-8000-000000000003",
                relation_type: "amended_by",
                source_node_uri: "vn/nd/2025/70-nd-cp",
                effective_from: "2025-06-01",
              },
            ],
            warnings: ["=IMPORTXML(\"https://evil.example\")"],
          })
        );
        return;
      }

      if (req.url.startsWith("/v1/law/article?") && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            breadcrumbs: [{ node_uri: "vn/nd/2020/123-nd-cp/art-10", heading: "Điều 10" }],
            evidence_pack: {
              query_as_of_date: "2026-07-01",
              answer_mode: "knowledge",
              confidence: "high",
              evidence: [
                {
                  node_uri: "vn/nd/2020/123-nd-cp/art-10",
                  version_id: "01950000-0000-7000-8000-000000000002",
                  doc_number: "123/2020/NĐ-CP",
                  quality_tier: "gold",
                  effectiveness_at_date: "amended",
                  valid_range: ["2020-10-19", null],
                  excerpt: "Nội dung Điều 10.",
                  official_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=201319",
                  related_modifications: [],
                },
              ],
              wiki_context: [],
              warnings: [],
            },
          })
        );
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
    });

    try {
      const searchOk = await traCuuLuat({
        query: "hóa đơn điện tử",
        domains: "tax,e-invoices",
        limit: 3,
        asOfDate: "2026-07-01",
        apiKey: runtimeSecret,
        baseUrl: srv.baseUrl,
      });
      assert.equal(searchOk.ok, true);
      assert.equal(searchOk.canonicalUri, "vn/nd/2020/123-nd-cp/art-10/cl-2");
      assert.equal(searchOk.statusVi, "Còn hiệu lực");
      assert.equal(searchOk.validRangeText, "2020-10-19 → hiện tại");
      assert.ok(searchOk.officialUrl.includes("vanban.chinhphu.vn"));

      const searchEmpty = await traCuuLuat({
        query: "empty-query-test",
        apiKey: runtimeSecret,
        baseUrl: srv.baseUrl,
      });
      assert.equal(searchEmpty.ok, true);
      assert.equal(searchEmpty.statusVi, "Không đủ căn cứ");

      const effFromCitation = await kiemTraHieuLuc({
        uriOrCitation: "Điều 10 Nghị định 123/2020/NĐ-CP",
        asOfDate: "2026-07-01",
        apiKey: runtimeSecret,
        baseUrl: srv.baseUrl,
      });
      assert.equal(effFromCitation.ok, true);
      assert.equal(effFromCitation.canonicalUri, "vn/nd/2020/123-nd-cp/art-10");
      assert.equal(effFromCitation.statusVi, "Sửa đổi một phần");
      assert.equal(effFromCitation.officialUrl, "https://vanban.chinhphu.vn/?pageid=27160&docid=201319");

      const effFromUri = await kiemTraHieuLuc({
        uriOrCitation: "vn/nd/2020/123-nd-cp/art-10",
        asOfDate: "2026-07-01",
        apiKey: runtimeSecret,
        baseUrl: srv.baseUrl,
      });
      assert.equal(effFromUri.ok, true);
      assert.equal(effFromUri.canonicalUri, "vn/nd/2020/123-nd-cp/art-10");
      assert.equal(effFromUri.officialUrl, "https://vanban.chinhphu.vn/?pageid=27160&docid=201319");

      const verifyRes = await xacMinhTrichDan({
        citation: "vn/nd/2020/123-nd-cp/art-10",
        asOfDate: "2026-07-01",
        apiKey: runtimeSecret,
        baseUrl: srv.baseUrl,
      });
      assert.equal(verifyRes.ok, true);
      assert.equal(verifyRes.statusVi, "Hợp lệ (Có căn cứ)");

      const batchOut = await runBatchRows(
        [
          { input: "vn/nd/2020/123-nd-cp/art-10", mode: "hieu_luc", asOfDate: "2026-07-01" },
          { input: "Điều 10 Nghị định 123/2020/NĐ-CP", mode: "xac_minh", asOfDate: "2026-07-01" },
          { input: "hóa đơn điện tử", mode: "tra_cuu", domains: "tax" },
          { input: "123/2020/NĐ-CP", mode: "hieu_luc", asOfDate: "2026-02-30" },
          { input: "   ", mode: "hieu_luc" },
        ],
        { apiKey: runtimeSecret, baseUrl: srv.baseUrl }
      );
      assert.equal(batchOut.length, 5);
      assert.equal(batchOut[0].ok, true);
      assert.equal(batchOut[0].canonicalUri, "vn/nd/2020/123-nd-cp/art-10");
      assert.equal(batchOut[0].statusVi, "Sửa đổi một phần");
      assert.equal(batchOut[1].statusVi, "Hợp lệ (Có căn cứ)");
      assert.equal(batchOut[2].canonicalUri, "vn/nd/2020/123-nd-cp/art-10/cl-2");
      assert.equal(batchOut[3].ok, false);
      assert.equal(batchOut[3].statusVi, "Lỗi ngày tra cứu");
      assert.equal(batchOut[4].skipped, true);

      assert.ok(requests.every((r) => r.auth === `Bearer ${runtimeSecret}`));
    } finally {
      await srv.close();
    }
  });

  it("maps HTTP 401, 402, 429 to clear Vietnamese messages and never leaks apiKey", async () => {
    const secretKey = "dos_sk_test_SecretLeakCheck";
    let nextStatus = 401;

    const srv = await startLoopbackServer((_req, res) => {
      if (nextStatus === 401) {
        res.writeHead(401, { "Content-Type": "application/json", "X-Request-Id": "req-401" });
        res.end(
          JSON.stringify({
            error: { code: "UNAUTHORIZED", message: `Bad key ${secretKey}` },
          })
        );
        return;
      }
      if (nextStatus === 402) {
        res.writeHead(402, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { code: "PAYMENT_REQUIRED", message: "Quota exceeded" } }));
        return;
      }
      res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "30" });
      res.end(JSON.stringify({ error: { code: "RATE_LIMITED", message: "Too many requests" } }));
    });

    try {
      for (const [status, expectedSnippet] of [
        [401, "Lỗi 401 (UNAUTHORIZED)"],
        [402, "Lỗi 402 (Payment Required)"],
        [429, "30 giây"],
      ]) {
        nextStatus = status;
        const res = await callDosLawApi({
          baseUrl: srv.baseUrl,
          apiKey: secretKey,
          method: "POST",
          path: "/search",
          body: { query: "test", limit: 1 },
        });
        assert.equal(res.ok, false);
        assert.equal(res.status, status);
        assert.ok(res.message.includes(expectedSnippet), `Missing snippet for ${status}: ${res.message}`);
        assert.equal(res.message.includes(secretKey), false, "Caller secret leaked in error");
      }
    } finally {
      await srv.close();
    }
  });
});

describe("Excel Office Scripts bilingual READMEs", () => {
  it("provides EN/VI switchers, Power Automate secure key instructions, and zero secrets/retired hosts", () => {
    const en = readFileSync(join(EXCEL_DIR, "README.md"), "utf8");
    const vi = readFileSync(join(EXCEL_DIR, "README.vi.md"), "utf8");

    assert.ok(en.includes("[Tiếng Việt](./README.vi.md)"));
    assert.ok(vi.includes("[English](./README.md)"));

    for (const [label, content] of [
      ["examples/excel-office-scripts/README.md", en],
      ["examples/excel-office-scripts/README.vi.md", vi],
    ]) {
      assert.ok(content.includes("https://api.dos.ai/v1/law"), `${label} missing https://api.dos.ai/v1/law`);
      assert.ok(content.includes("https://luat.app/api-mcp"), `${label} missing https://luat.app/api-mcp`);
      assert.ok(content.includes("Power Automate"), `${label} missing Power Automate guide`);
      assert.ok(content.includes("Secure Inputs"), `${label} missing Secure Inputs guidance`);
      assert.equal(/\blaw\.dos\.ai\b/i.test(content), false, `${label} referenced retired host`);
      assert.equal(/dos_sk_[A-Za-z0-9]{16,}/.test(content), false, `${label} leaked key`);
    }
  });
});

describe("DOS/Luat 6 Vietnamese Legal Agent Skills & index tables", () => {
  const mcpToolsJson = JSON.parse(readFileSync(MCP_TOOLS_PATH, "utf8"));
  const validToolNames = new Set(mcpToolsJson.tools.map((t) => t.name));

  it("includes all 6 skill directories with valid YAML frontmatter and exact tool names", () => {
    assert.equal(validToolNames.size, 11);

    const actualDirs = readdirSync(SKILLS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    assert.deepEqual(actualDirs, EXPECTED_SKILLS);

    const forbiddenHallucinatedTools = [
      "check_compliance_rules",
      "search_law",
      "verify_citations",
      "get_effectiveness",
      "check_citation",
      "get_obligations",
    ];

    for (const dirName of EXPECTED_SKILLS) {
      const rel = `skills/${dirName}/SKILL.md`;
      const content = readFileSync(join(REPO_ROOT, rel), "utf8");
      const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
      assert.ok(fmMatch, `${rel} must start with YAML frontmatter`);
      const fm = fmMatch[1];
      const nameMatch = fm.match(/^name:\s*(.+)$/m);
      const descMatch = fm.match(/^description:\s*(.+)$/m);
      assert.equal(nameMatch?.[1]?.trim(), dirName, `${rel} frontmatter name mismatch`);
      assert.ok(Boolean(descMatch?.[1]?.trim()), `${rel} description must be non-empty`);

      assert.ok(content.includes("https://api.dos.ai/mcp/law"), `${rel} missing MCP endpoint`);
      assert.equal(/\blaw\.dos\.ai\b/i.test(content), false, `${rel} referenced retired host`);
      assert.equal(/dos_sk_[A-Za-z0-9]{16,}/.test(content), false, `${rel} leaked key`);

      for (const badTool of forbiddenHallucinatedTools) {
        assert.equal(
          new RegExp(`\\b${badTool}\\b`).test(content),
          false,
          `${rel} contains non-existent MCP tool name ${badTool}`
        );
      }

      // Every tool named in frontmatter `MCP tools (...)` list must exist in mcp/tools.json
      const toolsGroupMatch = descMatch[1].match(/MCP tools \(([^)]+)\)/);
      assert.ok(toolsGroupMatch, `${rel} description must include 'MCP tools (...)' list`);
      const descBackticks = [...(toolsGroupMatch[1].matchAll(/`([a-z][a-z0-9_]+)`/g) || [])].map(
        (m) => m[1]
      );
      assert.ok(descBackticks.length >= 2, `${rel} description should list MCP tools in backticks`);
      for (const toolName of descBackticks) {
        assert.ok(
          validToolNames.has(toolName),
          `${rel} description references unknown MCP tool '${toolName}'`
        );
      }
    }
  });

  it("enforces specialized guardrails on vn-contract-review, vn-tax-deadline-check, and vn-labor-hr-check", () => {
    const contractSkill = readFileSync(join(SKILLS_DIR, "vn-contract-review/SKILL.md"), "utf8");
    assert.ok(contractSkill.includes("insufficient_evidence"));
    assert.ok(contractSkill.includes("verify_citation"));
    assert.ok(contractSkill.includes("check_effectiveness"));

    const taxSkill = readFileSync(join(SKILLS_DIR, "vn-tax-deadline-check/SKILL.md"), "utf8");
    for (const marker of [
      "as_of_date",
      "get_law_as_of",
      "compare_versions",
      "get_related_laws",
      "check_obligations",
      "human_approved",
    ]) {
      assert.ok(taxSkill.includes(marker), `vn-tax-deadline-check missing ${marker}`);
    }

    const laborSkill = readFileSync(join(SKILLS_DIR, "vn-labor-hr-check/SKILL.md"), "utf8");
    assert.ok(laborSkill.includes("scope"));
    assert.ok(laborSkill.includes("province"));
    assert.match(laborSkill, /NEVER combine `province` with `scope: "central"`/i);
    assert.ok(laborSkill.includes("check_obligations"));
  });

  it("updates skills/README.md and skills/README.vi.md index tables with all 6 skills and valid MCP tools", () => {
    const readmeEn = readFileSync(join(SKILLS_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(SKILLS_DIR, "README.vi.md"), "utf8");

    assert.ok(readmeEn.includes("[Tiếng Việt](./README.vi.md)"));
    assert.ok(readmeVi.includes("[English](./README.md)"));

    for (const [label, md] of [
      ["skills/README.md", readmeEn],
      ["skills/README.vi.md", readmeVi],
    ]) {
      assert.equal(/\blaw\.dos\.ai\b/i.test(md), false, `${label} referenced retired host`);
      assert.equal(/dos_sk_[A-Za-z0-9]{16,}/.test(md), false, `${label} leaked key`);
      for (const skill of EXPECTED_SKILLS) {
        assert.ok(md.includes(`\`${skill}\``), `${label} missing ${skill}`);
        assert.ok(md.includes(`./${skill}/SKILL.md`), `${label} missing link to ${skill}/SKILL.md`);
      }

      // Extract skill table rows and confirm every backticked tool exists in mcp/tools.json
      const tableRows = md
        .split(/\r?\n/)
        .filter((line) => line.startsWith("| **`vn-"));
      assert.equal(tableRows.length, 6, `${label} expected 6 skill table rows`);
      for (const row of tableRows) {
        const cols = row.split("|").map((c) => c.trim());
        const toolsCol = cols[3] || "";
        const tools = [...toolsCol.matchAll(/`([a-z][a-z0-9_]+)`/g)].map((m) => m[1]);
        assert.ok(tools.length >= 2, `${label} row missing tools: ${row}`);
        for (const tool of tools) {
          assert.ok(validToolNames.has(tool), `${label} table lists unknown tool '${tool}'`);
        }
      }
    }
  });
});
