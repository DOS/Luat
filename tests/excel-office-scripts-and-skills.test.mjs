import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  buildEffectivenessPayload,
  buildSearchPayload,
  buildVerifyCitationPayload,
  callDosLawApi,
  DEFAULT_BASE_URL,
  EFFECTIVENESS_STATUS_VI,
  escapeSpreadsheetFormula,
  formatHttpErrorVi,
  formatPreFetchedBatchRows,
  formatValidRange,
  isAllowedBaseUrl,
  isCanonicalUri,
  kiemTraHieuLuc,
  mapEffectivenessStatusVi,
  mapVerdictVi,
  normalizeBatchMode,
  parseCitationString,
  resolveBatchColumns,
  runBatchRows,
  sanitizeSecrets,
  traCuuLuat,
  validateApiKey,
  validateAsOfDate,
  VERDICT_LABELS_VI,
  xacMinhTrichDan,
} from "../examples/excel-office-scripts/dos-law-excel-core.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const EXCEL_DIR = join(REPO_ROOT, "examples/excel-office-scripts");
const SKILLS_DIR = join(REPO_ROOT, "skills");
const MCP_TOOLS_PATH = join(REPO_ROOT, "mcp/tools.json");

const EXPECTED_SKILLS = [
  "vn-admin-procedures",
  "vn-citation-verify",
  "vn-cloud-drive-legal-audit",
  "vn-compliance-check",
  "vn-contract-review",
  "vn-customs-co-audit",
  "vn-ecommerce-tax-117-2025",
  "vn-fintech-aml-52-2024",
  "vn-healthcare-cosmetics-dvcqg",
  "vn-hr-bhxh-41-2024",
  "vn-hs-tariff",
  "vn-invoice-vendor-risk-check",
  "vn-labor-hr-check",
  "vn-law-research",
  "vn-legal-templates",
  "vn-precedent-research",
  "vn-real-estate-land-31-2024",
  "vn-regulatory-impact",
  "vn-statutory-calendar",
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

describe("Excel Office Scripts (.osts) structure, parity & security hygiene", () => {
  const ostsPath = join(EXCEL_DIR, "dos-law-excel.osts");
  const osts = readFileSync(ostsPath, "utf8");
  const coreSrc = readFileSync(join(EXCEL_DIR, "dos-law-excel-core.mjs"), "utf8");

  it("defines Office Script main() with uniform ScriptRunResult return type and required workflows", () => {
    assert.ok(existsSync(ostsPath), "Missing dos-law-excel.osts");
    assert.ok(osts.includes("ExcelScript.Workbook"), "Missing ExcelScript.Workbook type");
    assert.match(
      osts,
      /async\s+function\s+main\s*\(\s*workbook:\s*ExcelScript\.Workbook[\s\S]*?\):\s*Promise<ScriptRunResult>/
    );
    assert.equal(osts.includes("Promise<BatchRunSummary | string>"), false);
    assert.ok(osts.includes("table.getRowCount() === 0"), "Must guard 0-row Excel Tables");
    assert.ok(
      osts.includes("findColumnIndexFromPool_(ctx.headers, outputPool, colDef.aliases, true)"),
      "Output columns must match exactOnly=true so user note/status columns are never overwritten"
    );
    for (const fnName of [
      "traCuuLuat",
      "kiemTraHieuLuc",
      "xacMinhTrichDan",
      "runActiveTableBatch",
      "writePreFetchedTableResults",
    ]) {
      assert.ok(osts.includes(`function ${fnName}`), `Missing function ${fnName}`);
    }
  });

  it("keeps constants, regexes, and Vietnamese label maps synchronized with dos-law-excel-core.mjs", () => {
    assert.ok(osts.includes(`"${DEFAULT_BASE_URL}"`));
    const coreCanonicalRe = coreSrc.match(/const CANONICAL_URI_RE =\s*\n\s*(\/[^\n]+\/);/);
    const ostsCanonicalRe = osts.match(/const CANONICAL_URI_RE =\s*\n\s*(\/[^\n]+\/);/);
    assert.ok(coreCanonicalRe && ostsCanonicalRe);
    assert.equal(ostsCanonicalRe[1], coreCanonicalRe[1]);

    const coreIsoRe = coreSrc.match(/const ISO_DATE_RE = (\/[^\n]+\/);/);
    const ostsIsoRe = osts.match(/const ISO_DATE_RE = (\/[^\n]+\/);/);
    assert.ok(coreIsoRe && ostsIsoRe);
    assert.equal(ostsIsoRe[1], coreIsoRe[1]);

    for (const [k, v] of Object.entries(EFFECTIVENESS_STATUS_VI)) {
      assert.ok(osts.includes(`${k}: "${v}"`), `Missing status label ${k}`);
    }
    for (const [k, v] of Object.entries(VERDICT_LABELS_VI)) {
      assert.ok(osts.includes(`${k}: "${v}"`), `Missing verdict label ${k}`);
    }
    assert.ok(osts.includes('"changeme"'), ".osts validateApiKey_ must match core placeholders");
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

  it("executes dos-law-excel.osts directly via stripTypeScriptTypes against a mock ExcelScript.Workbook", async () => {
    const jsCode = stripTypeScriptTypes(osts, { mode: "strip" });
    const fetchCalls = [];
    const mockFetch = async (url, init) => {
      fetchCalls.push({ url, method: init?.method || "GET", body: init?.body ? JSON.parse(init.body) : null });
      if (url.endsWith("/effectiveness")) {
        return {
          status: 200,
          headers: new Map(),
          text: async () =>
            JSON.stringify({
              uri: "vn/nd/2020/123-nd-cp/art-10",
              as_of_date: "2026-07-01",
              effectiveness_status: "effective",
              valid_range: ["2020-10-19", null],
              modifying_edges: [],
              warnings: [],
            }),
        };
      }
      if (url.includes("/article?")) {
        return {
          status: 200,
          headers: new Map(),
          text: async () =>
            JSON.stringify({
              breadcrumbs: [],
              evidence_pack: {
                evidence: [
                  {
                    doc_number: "123/2020/NĐ-CP",
                    official_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=201319",
                  },
                ],
              },
            }),
        };
      }
      return {
        status: 200,
        headers: new Map(),
        text: async () =>
          JSON.stringify({
            query_as_of_date: "2026-07-01",
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [
              {
                node_uri: "vn/nd/2020/123-nd-cp/art-10",
                version_id: "01950000-0000-7000-8000-000000000001",
                doc_number: "123/2020/NĐ-CP",
                quality_tier: "gold",
                effectiveness_at_date: "effective",
                valid_range: ["2020-10-19", null],
                excerpt: "Điều 10",
                official_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=201319",
                related_modifications: [],
              },
            ],
            wiki_context: [],
            warnings: [],
          }),
      };
    };

    const sandbox = vm.createContext({
      fetch: mockFetch,
      URL,
      Intl,
      RegExp,
      Set,
      Map,
      Array,
      Object,
      String,
      Number,
      Boolean,
      Error,
      JSON,
      Promise,
      Math,
      Date,
      encodeURIComponent,
    });
    vm.runInContext(jsCode, sandbox);

    function makeMockWorkbook(headers, dataRows, activeCellRow = 1, activeCellCol = 0) {
      const grid = [headers.slice(), ...dataRows.map((r) => r.slice())];
      const ensureCell = (r, c) => {
        while (grid.length <= r) grid.push([]);
        while (grid[r].length <= c) grid[r].push("");
      };
      const makeRange = (r0, c0, rCount, cCount) => ({
        getRowIndex: () => r0,
        getColumnIndex: () => c0,
        getRowCount: () => rCount,
        getColumnCount: () => cCount,
        getTexts: () => {
          const out = [];
          for (let r = 0; r < rCount; r += 1) {
            const row = [];
            for (let c = 0; c < cCount; c += 1) {
              row.push(String(grid[r0 + r]?.[c0 + c] ?? ""));
            }
            out.push(row);
          }
          return out;
        },
        setValues: (vals2D) => {
          for (let r = 0; r < vals2D.length; r += 1) {
            for (let c = 0; c < vals2D[r].length; c += 1) {
              ensureCell(r0 + r, c0 + c);
              grid[r0 + r][c0 + c] = vals2D[r][c];
            }
          }
        },
        getFormat: () => ({ autofitColumns: () => {} }),
      });

      const table = {
        getName: () => "Table1",
        getRowCount: () => Math.max(grid.length - 1, 0),
        getRange: () => makeRange(0, 0, grid.length, grid[0].length),
        getHeaderRowRange: () => makeRange(0, 0, 1, grid[0].length),
        getRangeBetweenHeaderAndTotal: () => makeRange(1, 0, Math.max(grid.length - 1, 0), grid[0].length),
        addColumn: (idx, _vals, name) => {
          grid[0].splice(idx, 0, name);
          for (let r = 1; r < grid.length; r += 1) {
            grid[r].splice(idx, 0, "");
          }
        },
      };

      const sheet = {
        getName: () => "Sheet1",
        getTables: () => [table],
        getTable: (name) => (name === "Table1" ? table : undefined),
        getRangeByIndexes: (r0, c0, rc, cc) => makeRange(r0, c0, rc, cc),
        getCell: (r, c) => ({
          getText: () => String(grid[r]?.[c] ?? ""),
          setValue: (v) => {
            ensureCell(r, c);
            grid[r][c] = v;
          },
        }),
      };

      const workbook = {
        getActiveWorksheet: () => sheet,
        getWorksheet: (name) => (name === "Sheet1" ? sheet : undefined),
        getTable: (name) => (name === "Table1" ? table : undefined),
        getActiveCell: () => ({
          getRowIndex: () => activeCellRow,
          getColumnIndex: () => activeCellCol,
          getText: () => String(grid[activeCellRow]?.[activeCellCol] ?? ""),
          getWorksheet: () => sheet,
        }),
      };

      return { workbook, grid };
    }

    // 1. write_pre_fetched preserves generic user columns ("Trạng thái", "Ghi chú", "Cảnh báo"),
    // passes through official_url on /effectiveness items, and handles API error payloads safely.
    const preMock = makeMockWorkbook(
      ["Trích dẫn / URI", "Trạng thái", "Ghi chú", "Cảnh báo"],
      [
        ["vn/nd/2020/123-nd-cp/art-10", "Đang rà soát", "Hợp đồng A", "Cần duyệt"],
        ["123/2020/NĐ-CP", "Chờ xử lý", "Hợp đồng B", "Thấp"],
        ["45/2019/QH14", "Chờ xử lý", "Hợp đồng C", "Thấp"],
        ["38/2019/QH14", "Chờ xử lý", "Hợp đồng D", "Thấp"],
      ]
    );
    const preFetchedPayload = JSON.stringify([
      {
        uri: "vn/nd/2020/123-nd-cp/art-10",
        as_of_date: "2026-07-01",
        effectiveness_status: "effective",
        valid_range: ["2020-10-19", null],
        doc_number: "123/2020/NĐ-CP",
        official_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=201319",
        modifying_edges: [],
        warnings: [],
      },
      { error: { code: "RATE_LIMITED", message: "Too many requests" } },
      { error: "Upstream timeout from gateway" },
      { statusCode: 429, body: { error: { code: "RATE_LIMITED", message: "Retry after 10s" } } },
    ]);
    const preRes = await sandbox.main(
      preMock.workbook,
      "",
      "write_pre_fetched",
      "",
      "",
      "",
      3,
      "",
      "",
      preFetchedPayload
    );
    assert.equal(preRes.ok, false);
    assert.equal(preRes.processedRows, 4);
    assert.equal(preRes.succeededRows, 1);
    assert.equal(preRes.errorRows, 3);
    assert.equal(preMock.grid[0].length, 9);
    assert.equal(preMock.grid[1][1], "Đang rà soát");
    assert.equal(preMock.grid[1][2], "Hợp đồng A");
    assert.equal(preMock.grid[1][3], "Cần duyệt");
    assert.equal(preMock.grid[1][4], "vn/nd/2020/123-nd-cp/art-10");
    assert.equal(preMock.grid[1][5], "Còn hiệu lực");
    assert.equal(preMock.grid[1][7], "https://vanban.chinhphu.vn/?pageid=27160&docid=201319");
    assert.equal(preMock.grid[2][5], "Lỗi API (RATE_LIMITED)");
    assert.equal(preMock.grid[2][8], "Too many requests");
    assert.equal(preMock.grid[3][5], "Lỗi API");
    assert.equal(preMock.grid[3][8], "Upstream timeout from gateway");
    assert.equal(preMock.grid[4][5], "Lỗi HTTP 429 (RATE_LIMITED)");
    assert.equal(preMock.grid[4][8], "Retry after 10s");

    // 2. Reject invalid preFetchedJson shapes / mismatched lengths BEFORE creating columns or writing cells.
    for (const badPayload of ["{}", "[]", JSON.stringify([{ ok: true }])]) {
      const guardMock = makeMockWorkbook(
        ["Trích dẫn / URI", "Trạng thái", "Ghi chú", "Cảnh báo"],
        [
          ["vn/nd/2020/123-nd-cp/art-10", "Đang rà soát", "Hợp đồng A", "Cần duyệt"],
          ["123/2020/NĐ-CP", "Chờ xử lý", "Hợp đồng B", "Thấp"],
        ]
      );
      const snapshotBefore = JSON.stringify(guardMock.grid);
      await assert.rejects(() =>
        sandbox.main(
          guardMock.workbook,
          "",
          "write_pre_fetched",
          "",
          "",
          "",
          3,
          "",
          "",
          badPayload
        )
      );
      assert.equal(JSON.stringify(guardMock.grid), snapshotBefore);
    }

    // 3. Reject unknown action strings instead of silently running a billed workflow.
    await assert.rejects(
      () => sandbox.main(preMock.workbook, "runtime-key-123", "typo_action"),
      /action không hợp lệ/
    );

    // 4. Single-item active-cell run must NOT overwrite an already-populated neighbor cell.
    const cellMock = makeMockWorkbook(["Query", "Existing"], [["hóa đơn điện tử", "Do not overwrite"]], 1, 0);
    const singleRes = await sandbox.main(cellMock.workbook, "runtime-key-123", "tra_cuu");
    assert.equal(singleRes.ok, true);
    assert.equal(cellMock.grid[1][1], "Do not overwrite");
    assert.ok(singleRes.message.includes("123/2020/NĐ-CP"));

    // 5. batch_table executes fetch() end-to-end against mockFetch and stops early on 429 saving partial results.
    const batchMock = makeMockWorkbook(["Trích dẫn / URI"], [["vn/nd/2020/123-nd-cp/art-10"]]);
    const batchRes = await sandbox.main(batchMock.workbook, "runtime-key-123", "batch_table", "", "2026-07-01");
    assert.equal(batchRes.ok, true);
    assert.equal(batchRes.processedRows, 1);
    assert.equal(batchMock.grid[1][1], "vn/nd/2020/123-nd-cp/art-10");
    assert.equal(batchMock.grid[1][2], "Còn hiệu lực");
    assert.equal(batchMock.grid[1][4], "https://vanban.chinhphu.vn/?pageid=27160&docid=201319");
    assert.ok(fetchCalls.some((c) => c.url.endsWith("/effectiveness")));

    let callNum = 0;
    const rateLimitSandbox = vm.createContext({
      fetch: async (url) => {
        callNum += 1;
        if (url.endsWith("/effectiveness") && callNum === 1) {
          return {
            status: 200,
            headers: new Map(),
            text: async () =>
              JSON.stringify({
                uri: "vn/nd/2020/123-nd-cp/art-10",
                as_of_date: "2026-07-01",
                effectiveness_status: "effective",
                valid_range: ["2020-10-19", null],
                modifying_edges: [],
                warnings: [],
              }),
          };
        }
        if (url.includes("/article?")) {
          return {
            status: 200,
            headers: new Map(),
            text: async () => JSON.stringify({ breadcrumbs: [], evidence_pack: { evidence: [] } }),
          };
        }
        return {
          status: 429,
          headers: new Map([["retry-after", "20"]]),
          text: async () => JSON.stringify({ error: { code: "RATE_LIMITED", message: "Slow down" } }),
        };
      },
      URL,
      Intl,
      RegExp,
      Set,
      Map,
      Array,
      Object,
      String,
      Number,
      Boolean,
      Error,
      JSON,
      Promise,
      Math,
      Date,
      encodeURIComponent,
    });
    vm.runInContext(jsCode, rateLimitSandbox);

    const stopMock = makeMockWorkbook(
      ["Trích dẫn / URI"],
      [
        ["vn/nd/2020/123-nd-cp/art-10"],
        ["vn/nd/2020/123-nd-cp/art-11"],
        ["vn/nd/2020/123-nd-cp/art-12"],
      ]
    );
    const stopRes = await rateLimitSandbox.main(
      stopMock.workbook,
      "runtime-key-123",
      "batch_table",
      "",
      "2026-07-01"
    );
    assert.equal(stopRes.ok, false);
    assert.equal(stopRes.processedRows, 2);
    assert.equal(stopRes.succeededRows, 1);
    assert.equal(stopRes.errorRows, 1);
    assert.ok(stopRes.message.includes("HTTP 429"));
    assert.equal(stopMock.grid[1][2], "Còn hiệu lực");
    assert.equal(stopMock.grid[2][2], "Lỗi HTTP 429");
    assert.equal(stopMock.grid[3][2], "");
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
    assert.equal(validateApiKey("changeme").ok, false);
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

  it("maps Vietnamese labels, formats valid_range, normalizes batch modes safely, and formats Power Automate payloads", () => {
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
    assert.equal(normalizeBatchMode(""), "kiem_tra_hieu_luc");
    // Unrecognized non-empty modes must return null (explicit per-row error, never silent billed fallback)
    assert.equal(normalizeBatchMode("xac minh trich dan 2"), null);
    assert.equal(normalizeBatchMode("kiểm tra"), null);

    const preFetched = formatPreFetchedBatchRows([
      {
        uri: "vn/nd/2020/123-nd-cp/art-10",
        as_of_date: "2026-07-01",
        effectiveness_status: "effective",
        valid_range: ["2020-10-19", null],
        modifying_edges: [],
        warnings: ["=HYPERLINK(\"https://evil.example\")"],
      },
      {
        uri: "vn/nd/2020/123-nd-cp/art-10",
        as_of_date: "2026-07-01",
        effectiveness_status: "amended",
        valid_range: ["2020-10-19", null],
        doc_number: "123/2020/NĐ-CP",
        official_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=201319",
        modifying_edges: [],
        warnings: [],
      },
      {
        error: { code: "RATE_LIMITED", message: "Too many requests" },
      },
      {
        error: "String error payload",
      },
      {
        statusCode: 401,
        body: { error: { code: "UNAUTHORIZED", message: "Invalid key" } },
      },
      {
        ok: false,
        canonicalUri: "",
        statusVi: "Lỗi",
        notes: "=CMD()",
      },
    ]);
    assert.equal(preFetched.length, 6);
    assert.equal(preFetched[0].canonicalUri, "vn/nd/2020/123-nd-cp/art-10");
    assert.equal(preFetched[0].statusVi, "Còn hiệu lực");
    assert.equal(preFetched[0].officialUrl, "");
    assert.ok(preFetched[0].notes.includes("Lưu ý: =HYPERLINK"));
    assert.equal(preFetched[1].officialUrl, "https://vanban.chinhphu.vn/?pageid=27160&docid=201319");
    assert.ok(preFetched[1].notes.includes("123/2020/NĐ-CP"));
    assert.equal(preFetched[2].ok, false);
    assert.equal(preFetched[2].statusVi, "Lỗi API (RATE_LIMITED)");
    assert.equal(preFetched[2].notes, "Too many requests");
    assert.equal(preFetched[3].ok, false);
    assert.equal(preFetched[3].statusVi, "Lỗi API");
    assert.equal(preFetched[3].notes, "String error payload");
    assert.equal(preFetched[4].ok, false);
    assert.equal(preFetched[4].statusVi, "Lỗi HTTP 401 (UNAUTHORIZED)");
    assert.equal(preFetched[5].notes, "'=CMD()");
  });

  it("preserves user columns ('Trạng thái', 'Ghi chú', 'Cảnh báo', 'Ghi chú nội bộ') across batch runs", () => {
    const genericHeadersRun = resolveBatchColumns([
      "Trích dẫn / URI",
      "Trạng thái",
      "Ghi chú",
      "Cảnh báo",
    ]);
    assert.equal(genericHeadersRun.effectiveInputCol, 0);
    assert.deepEqual(genericHeadersRun.outputColIndices, [4, 5, 6, 7, 8]);
    assert.equal(genericHeadersRun.headers[1], "Trạng thái");
    assert.equal(genericHeadersRun.headers[2], "Ghi chú");
    assert.equal(genericHeadersRun.headers[3], "Cảnh báo");

    const firstRun = resolveBatchColumns([
      "Trích dẫn / URI",
      "Ghi chú nội bộ",
      "Trạng thái hồ sơ",
      "Cảnh báo rủi ro",
    ]);
    assert.equal(firstRun.effectiveInputCol, 0);
    assert.deepEqual(firstRun.outputColIndices, [4, 5, 6, 7, 8]);
    assert.equal(firstRun.headers[1], "Ghi chú nội bộ");
    assert.equal(firstRun.headers[2], "Trạng thái hồ sơ");
    assert.equal(firstRun.headers[3], "Cảnh báo rủi ro");

    const secondRun = resolveBatchColumns(firstRun.headers);
    assert.equal(secondRun.effectiveInputCol, 0);
    assert.deepEqual(secondRun.outputColIndices, [4, 5, 6, 7, 8]);
    assert.equal(secondRun.headers.length, 9);

    const customInputCol = resolveBatchColumns(["Canonical URI", "Ghi chú nội bộ"]);
    assert.equal(customInputCol.effectiveInputCol, 0);
    assert.equal(customInputCol.outputColIndices[0], 2);
    assert.equal(customInputCol.headers[2], "Canonical URI (Chuẩn hóa)");

    const customInputSecondRun = resolveBatchColumns(customInputCol.headers);
    assert.equal(customInputSecondRun.effectiveInputCol, 0);
    assert.equal(customInputSecondRun.outputColIndices[0], 2);
    assert.equal(customInputSecondRun.headers.length, 7);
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
  it("executes traCuuLuat, kiemTraHieuLuc (URI, citation fallback, fail-closed not_found, expired, silver), xacMinhTrichDan, and runBatchRows", async () => {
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
                quality_tier: "silver",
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
        if (body.cited_doc_number === "999/2099/NĐ-CP") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              verdict: "not_found",
              citation_exists: false,
              effective_on_date: null,
              evidence_pack: {
                query_as_of_date: body.as_of_date || "2026-07-01",
                answer_mode: "knowledge",
                confidence: "insufficient_evidence",
                evidence: [
                  {
                    node_uri: "vn/nd/2020/123-nd-cp/art-10",
                    version_id: "01950000-0000-7000-8000-000000000099",
                    doc_number: "123/2020/NĐ-CP",
                    quality_tier: "silver",
                    effectiveness_at_date: "effective",
                    valid_range: ["2020-10-19", null],
                    excerpt: "Candidate snippet.",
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
        if (body.cited_doc_number === "119/2018/NĐ-CP") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              verdict: "expired",
              citation_exists: true,
              effective_on_date: false,
              evidence_pack: {
                query_as_of_date: body.as_of_date || "2026-07-01",
                answer_mode: "knowledge",
                confidence: "high",
                evidence: [
                  {
                    node_uri: "vn/nd/2018/119-nd-cp",
                    version_id: "01950000-0000-7000-8000-000000000019",
                    doc_number: "119/2018/NĐ-CP",
                    quality_tier: "silver",
                    effectiveness_at_date: "expired",
                    valid_range: ["2018-11-01", "2022-07-01"],
                    excerpt: "Nghị định 119/2018/NĐ-CP.",
                    official_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=194688",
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
        if (body.doc_uri_or_node_uri === "vn/nd/2018/119-nd-cp") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              uri: "vn/nd/2018/119-nd-cp",
              as_of_date: body.as_of_date,
              effectiveness_status: "expired",
              valid_range: ["2018-11-01", "2022-07-01"],
              modifying_edges: [
                {
                  edge_id: "01950000-0000-7000-8000-000000000020",
                  relation_type: "replaced_by",
                  source_node_uri: "vn/nd/2020/123-nd-cp",
                  effective_from: "2022-07-01",
                },
              ],
              warnings: [],
            })
          );
          return;
        }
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
        if (req.url.includes("missing-doc")) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "URI not found" } }));
          return;
        }
        if (req.url.includes("formula-uri-test")) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              breadcrumbs: [{ node_uri: "vn/nd/2020/formula-uri-test", heading: "Test" }],
              evidence_pack: {
                query_as_of_date: "2026-07-01",
                answer_mode: "knowledge",
                confidence: "high",
                evidence: [
                  {
                    node_uri: "vn/nd/2020/formula-uri-test",
                    version_id: "01950000-0000-7000-8000-000000000077",
                    doc_number: "123/2020/NĐ-CP",
                    quality_tier: "gold",
                    effectiveness_at_date: "effective",
                    valid_range: ["2020-10-19", null],
                    excerpt: "=CMD()",
                    official_url: "+https://vanban.chinhphu.vn/",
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
      assert.ok(searchOk.notes.includes("silver"));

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

      // Must fail closed when /citations/verify returns citation_exists=false / verdict=not_found even with candidate evidence
      const effNotFound = await kiemTraHieuLuc({
        uriOrCitation: "Nghị định 999/2099/NĐ-CP",
        asOfDate: "2026-07-01",
        apiKey: runtimeSecret,
        baseUrl: srv.baseUrl,
      });
      assert.equal(effNotFound.ok, true);
      assert.equal(effNotFound.canonicalUri, "");
      assert.equal(effNotFound.statusVi, "Không tìm thấy căn cứ");

      // Must allow expired verified citation to proceed to /effectiveness and surface silver caveat
      const effExpired = await kiemTraHieuLuc({
        uriOrCitation: "Nghị định 119/2018/NĐ-CP",
        asOfDate: "2026-07-01",
        apiKey: runtimeSecret,
        baseUrl: srv.baseUrl,
      });
      assert.equal(effExpired.ok, true);
      assert.equal(effExpired.canonicalUri, "vn/nd/2018/119-nd-cp");
      assert.equal(effExpired.statusVi, "Hết hiệu lực");
      assert.ok(effExpired.notes.includes("silver"));

      const effFromUri = await kiemTraHieuLuc({
        uriOrCitation: "vn/nd/2020/123-nd-cp/art-10",
        asOfDate: "2026-07-01",
        apiKey: runtimeSecret,
        baseUrl: srv.baseUrl,
      });
      assert.equal(effFromUri.ok, true);
      assert.equal(effFromUri.canonicalUri, "vn/nd/2020/123-nd-cp/art-10");
      assert.equal(effFromUri.officialUrl, "https://vanban.chinhphu.vn/?pageid=27160&docid=201319");

      const verifyUri = await xacMinhTrichDan({
        citation: "vn/nd/2020/123-nd-cp/art-10",
        asOfDate: "2026-07-01",
        apiKey: runtimeSecret,
        baseUrl: srv.baseUrl,
      });
      assert.equal(verifyUri.ok, true);
      assert.equal(verifyUri.statusVi, "URI tồn tại (Có căn cứ)");
      assert.ok(verifyUri.notes.includes("Kiểm tra tồn tại URI"));

      const verifyNonUri = await xacMinhTrichDan({
        citation: "Điều 10 Nghị định 123/2020/NĐ-CP",
        asOfDate: "2026-07-01",
        apiKey: runtimeSecret,
        baseUrl: srv.baseUrl,
      });
      assert.equal(verifyNonUri.ok, true);
      assert.equal(verifyNonUri.canonicalUri, "vn/nd/2020/123-nd-cp/art-10");
      assert.equal(verifyNonUri.statusVi, "Hợp lệ (Có căn cứ)");

      const verifyMissingUri = await xacMinhTrichDan({
        citation: "vn/nd/2020/missing-doc/art-1",
        asOfDate: "2026-07-01",
        apiKey: runtimeSecret,
        baseUrl: srv.baseUrl,
      });
      assert.equal(verifyMissingUri.ok, true);
      assert.equal(verifyMissingUri.statusVi, "Không tìm thấy căn cứ");
      assert.equal(verifyMissingUri.citationExists, false);

      const batchOut = await runBatchRows(
        [
          { input: "vn/nd/2020/123-nd-cp/art-10", mode: "hieu_luc", asOfDate: "2026-07-01" },
          { input: "Điều 10 Nghị định 123/2020/NĐ-CP", mode: "xac_minh", asOfDate: "2026-07-01" },
          { input: "hóa đơn điện tử", mode: "tra_cuu", domains: "tax" },
          { input: "123/2020/NĐ-CP", mode: "hieu_luc", asOfDate: "2026-02-30" },
          { input: "vn/nd/2020/formula-uri-test", mode: "hieu_luc", asOfDate: "2026-07-01" },
          { input: "123/2020/NĐ-CP", mode: "xac minh trich dan 2", asOfDate: "2026-07-01" },
          { input: "   ", mode: "hieu_luc" },
        ],
        { apiKey: runtimeSecret, baseUrl: srv.baseUrl }
      );
      assert.equal(batchOut.length, 7);
      assert.equal(batchOut[0].ok, true);
      assert.equal(batchOut[0].canonicalUri, "vn/nd/2020/123-nd-cp/art-10");
      assert.equal(batchOut[0].statusVi, "Sửa đổi một phần");
      assert.ok(batchOut[0].notes.includes("=IMPORTXML"));
      assert.equal(batchOut[1].statusVi, "Hợp lệ (Có căn cứ)");
      assert.equal(batchOut[2].canonicalUri, "vn/nd/2020/123-nd-cp/art-10/cl-2");
      assert.equal(batchOut[3].ok, false);
      assert.equal(batchOut[3].statusVi, "Lỗi ngày tra cứu");
      assert.equal(batchOut[4].officialUrl, "'+https://vanban.chinhphu.vn/");
      assert.equal(batchOut[5].ok, false);
      assert.equal(batchOut[5].statusVi, "Lỗi chế độ");
      assert.equal(batchOut[6].skipped, true);

      assert.ok(requests.every((r) => r.auth === `Bearer ${runtimeSecret}`));
    } finally {
      await srv.close();
    }
  });

  it("maps HTTP 401, 402, 429 and network errors to clear Vietnamese messages without leaking apiKey", async () => {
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

      const netErrRes = await callDosLawApi({
        baseUrl: srv.baseUrl,
        apiKey: secretKey,
        method: "POST",
        path: "/search",
        body: { query: "test", limit: 1 },
        fetchImpl: async () => {
          throw new Error(`network failure with ${secretKey}`);
        },
      });
      assert.equal(netErrRes.ok, false);
      assert.equal(netErrRes.status, 0);
      assert.ok(netErrRes.message.includes("Lỗi kết nối tới api.dos.ai"));
      assert.equal(netErrRes.message.includes(secretKey), false);
    } finally {
      await srv.close();
    }
  });
});

describe("Excel Office Scripts bilingual READMEs", () => {
  it("provides EN/VI switchers, accurate Power Automate HTTP + Secure Inputs flow, and zero secrets/retired hosts", () => {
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
      assert.ok(content.includes("write_pre_fetched"), `${label} missing write_pre_fetched Power Automate mode`);
      assert.equal(/\blaw\.dos\.ai\b/i.test(content), false, `${label} referenced retired host`);
      assert.equal(/dos_sk_[A-Za-z0-9]{16,}/.test(content), false, `${label} leaked key`);
    }
  });
});

describe("DOS/Luat 11 Vietnamese Legal Agent Skills & index tables", () => {
  const mcpToolsJson = JSON.parse(readFileSync(MCP_TOOLS_PATH, "utf8"));
  const validToolNames = new Set(mcpToolsJson.tools.map((t) => t.name));

  it("includes all 20 skill directories with valid YAML frontmatter and exact tool names", () => {
    assert.equal(validToolNames.size, 22);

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

  it("enforces specialized guardrails on vn-contract-review, vn-tax-deadline-check, vn-labor-hr-check, vn-invoice-vendor-risk-check, and vn-regulatory-impact", () => {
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

    const invoiceSkill = readFileSync(
      join(SKILLS_DIR, "vn-invoice-vendor-risk-check/SKILL.md"),
      "utf8"
    );
    for (const marker of [
      "check_business_risk",
      "check_invoice_vendor_risk",
      "verify_citation",
      "check_effectiveness",
      "125/2020/NĐ-CP",
      "48/2024/QH15",
      "5,000,000 VND",
      "20,000,000 VND",
      "2025-07-01",
      "OUT_OF_MODERN_EINVOICE_WINDOW",
      "2022-07-01",
      "EXECUTION_GATE_BLOCKED",
      "tracuunnt.gdt.gov.vn",
      "tracuuhoadon.gdt.gov.vn",
    ]) {
      assert.ok(
        invoiceSkill.includes(marker),
        `vn-invoice-vendor-risk-check missing ${marker}`
      );
    }

    const impactSkill = readFileSync(
      join(SKILLS_DIR, "vn-regulatory-impact/SKILL.md"),
      "utf8"
    );
    for (const marker of [
      "assess_regulatory_impact",
      "compare_versions",
      "get_law_as_of",
      "check_obligations",
      "verify_citation",
      "check_effectiveness",
      "impact_basis",
      "mapped_obligations",
      "unmapped_text_change",
      "no_change",
      "operative_amending_acts",
      "consolidated_source_doc_uri",
      "consolidated_source_doc_number",
      "VBHN",
      "isConsolidatedLegalDocRef",
      "is_consolidated_legal_doc_ref",
      "version_id",
      "human_review_required: true",
      "tenant_org_id",
    ]) {
      assert.ok(
        impactSkill.includes(marker),
        `vn-regulatory-impact missing ${marker}`
      );
    }

    const precedentSkill = readFileSync(
      join(SKILLS_DIR, "vn-precedent-research/SKILL.md"),
      "utf8"
    );
    for (const marker of [
      "search_precedents",
      "get_precedent",
      "get_article",
      "check_effectiveness",
      "verify_citation",
      "https://anle.toaan.gov.vn/",
      "source_url",
      "superseded",
      "revoked",
      "legal_bases",
      "version_id",
    ]) {
      assert.ok(
        precedentSkill.includes(marker),
        `vn-precedent-research missing ${marker}`
      );
    }

    const templatesSkill = readFileSync(
      join(SKILLS_DIR, "vn-legal-templates/SKILL.md"),
      "utf8"
    );
    for (const marker of [
      "search_templates",
      "get_template",
      "check_effectiveness",
      "verify_citation",
      "effectiveness_status",
      "as_of_date",
      "download_url",
      "source_url",
      "gov.vn",
      "vbpl.vn",
      "quochoi.vn",
      "legal_bases",
      "version_id",
      "expired",
    ]) {
      assert.ok(
        templatesSkill.includes(marker),
        `vn-legal-templates missing ${marker}`
      );
    }

    const hsSkill = readFileSync(
      join(SKILLS_DIR, "vn-hs-tariff/SKILL.md"),
      "utf8"
    );
    for (const marker of [
      "search_hs_codes",
      "get_hs_tariff",
      "GET /hs-codes",
      "GET /hs-codes/{code}",
      "POST /hs-codes/calculate",
      "check_effectiveness",
      "verify_citation",
      "ATIGA",
      "EVFTA",
      "CPTPP",
      "RCEP",
      "UKVFTA",
      "ACFTA",
      "AKFTA",
      "co_form",
      "as_of",
      "as_of_date",
      "doc_uri_or_node_uri",
      "hs calc <8-digit> --cif",
      "source_doc_uri",
      "Not legal advice, not tax advice, and not professional advice",
    ]) {
      assert.ok(
        hsSkill.includes(marker),
        `vn-hs-tariff missing ${marker}`
      );
    }
    assert.equal(hsSkill.includes("hs calculate"), false, "vn-hs-tariff must use 'hs calc', not 'hs calculate'");
    assert.equal(hsSkill.includes("--code"), false, "vn-hs-tariff must pass HS code positionally, not '--code'");
  });

  it("updates skills/README.md and skills/README.vi.md index tables with all 11 skills, 20 tools, and valid MCP tools", () => {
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

      const tableRows = md
        .split(/\r?\n/)
        .filter((line) => line.startsWith("| **`vn-"));
      assert.equal(tableRows.length, 20, `${label} expected 20 skill table rows`);
      assert.equal(
        /\b16 (?:tools|công cụ)\b/.test(md),
        false,
        `${label} still has stale 16 tools reference`
      );
      assert.match(md, /\b22 (?:tools|công cụ)/, `${label} must reference 22 MCP tools`);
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
