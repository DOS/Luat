import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  isValidCuratedTemplateId,
  isValidDocxDownloadPath,
  isValidTemplateId,
  lookupCuratedContractBatch,
  lookupTemplatesBatch,
  resolveDocxDownloadUrl,
  sanitizeOfficialGovDownloadUrl,
} from "./dos-law-excel-core.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const OSTS_PATH = join(HERE, "dos-law-excel.osts");
const CODE_GS_PATH = join(HERE, "../google-sheets/Code.gs");

function startLoopbackServer(handler) {
  return new Promise((resolveServer, rejectServer) => {
    const server = createServer(async (req, res) => {
      try {
        await handler(req, res);
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { code: "INTERNAL_ERROR", message: err.message } }));
      }
    });
    server.on("error", rejectServer);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolveServer({
        baseUrl: `http://127.0.0.1:${addr.port}/v1/law`,
        origin: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

describe("Excel & Google Sheets templates and curated .docx contract security validators", () => {
  it("validates curated:<slug> and canonical template IDs strictly", () => {
    assert.equal(isValidCuratedTemplateId("curated:a"), true);
    assert.equal(isValidCuratedTemplateId("curated:hdld-xac-dinh-thoi-han"), true);
    assert.equal(isValidCuratedTemplateId("curated:" + "a".repeat(120)), true);

    assert.equal(isValidCuratedTemplateId("curated:"), false);
    assert.equal(isValidCuratedTemplateId("curated:" + "a".repeat(121)), false);
    assert.equal(isValidCuratedTemplateId("curated:Bad-Case"), false);
    assert.equal(isValidCuratedTemplateId("curated:a--b"), false);
    assert.equal(isValidCuratedTemplateId("curated:-abc"), false);
    assert.equal(isValidCuratedTemplateId("proc:1.000123"), false);

    assert.equal(isValidTemplateId("curated:hdld-xac-dinh-thoi-han"), true);
    assert.equal(isValidTemplateId("proc:1.000123-mau-01"), true);
    assert.equal(isValidTemplateId("app:v1_abc"), true);
    assert.equal(isValidTemplateId("proc:../etc"), false);
    assert.equal(isValidTemplateId("other:12345"), false);
  });

  it("enforces official .gov.vn / vbpl.vn / quochoi.vn HTTPS URL allowlist and rejects bypasses", () => {
    assert.equal(
      sanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn/files/mau-01.docx"),
      "https://dichvucong.gov.vn/files/mau-01.docx"
    );
    assert.equal(
      sanitizeOfficialGovDownloadUrl("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"),
      "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"
    );
    assert.equal(
      sanitizeOfficialGovDownloadUrl("https://quochoi.vn/file.pdf"),
      "https://quochoi.vn/file.pdf"
    );
    assert.equal(
      sanitizeOfficialGovDownloadUrl("https://vanban.chinhphu.vn/file.pdf"),
      null
    );

    // Rejected schemes, userinfo, non-443 ports, backslashes, whitespace, spoofs, overlength
    for (const bad of [
      "http://dichvucong.gov.vn/file.pdf",
      "https://user:pass@dichvucong.gov.vn/file.pdf",
      "https://dichvucong.gov.vn:8443/file.pdf",
      "https://dichvucong.gov.vn\\@evil.com/file.pdf",
      "https://dichvucong.gov.vn/file name.pdf",
      "https://dichvucong.gov.vn/file\n.pdf",
      "https://evil-gov.vn/file.pdf",
      "https://gov.vn.evil.com/file.pdf",
      "https://gov.vn/file.pdf",
      "https://dichvucong.gov.vn/" + "a".repeat(2049),
    ]) {
      assert.equal(sanitizeOfficialGovDownloadUrl(bad), null, `Must reject: ${bad}`);
    }
  });

  it("pins curated .docx download paths to the validated API origin", () => {
    assert.equal(
      isValidDocxDownloadPath("/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx"),
      true
    );
    assert.equal(
      resolveDocxDownloadUrl("/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx"),
      "https://api.dos.ai/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx"
    );

    for (const badPath of [
      "/v1/law/templates/curated:../docx",
      "/v1/law/templates/proc:1.000123/docx",
      "https://evil.example/v1/law/templates/curated:hdld/docx",
      "/v1/law/templates/curated:BAD/docx",
    ]) {
      assert.equal(isValidDocxDownloadPath(badPath), false);
      assert.equal(resolveDocxDownloadUrl(badPath), "");
    }
  });
});

describe("dos-law-excel-core.mjs templates & curated contract loopback execution", () => {
  it("runs lookupTemplatesBatch and lookupCuratedContractBatch with formula escaping, fallback, and 429 early-stop", async () => {
    let templateCalls = 0;
    const srv = await startLoopbackServer((req, res) => {
      if (req.url.startsWith("/v1/law/templates?")) {
        templateCalls += 1;
        if (templateCalls === 2) {
          res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "12" });
          res.end(JSON.stringify({ error: { code: "RATE_LIMITED", message: "Slow down" } }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            items: [
              {
                id: "curated:hdld-xac-dinh-thoi-han",
                title: "=CMD() Hợp đồng lao động",
                form_code: "HDLD-01",
                source_type: "curated_contract",
                effectiveness_status: "valid",
                docx_download_path: "/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx",
              },
              {
                id: "proc:1.000123",
                title: "Tờ khai thuế",
                form_code: "01/GTGT",
                source_type: "procedure_attachment",
                effectiveness_status: "valid",
                docx_download_path: "/v1/law/templates/bad/docx",
                download_url: "https://dichvucong.gov.vn/files/01-gtgt.docx",
              },
              {
                id: "proc:1.000999",
                title: "Untrusted link",
                form_code: "99",
                source_type: "procedure_attachment",
                effectiveness_status: "valid",
                download_url: "https://evil.example/phish.docx",
              },
            ],
          })
        );
        return;
      }
      if (req.url.startsWith("/v1/law/templates/curated%3Ahdld-xac-dinh-thoi-han")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            id: "curated:hdld-xac-dinh-thoi-han",
            title: "+Hợp đồng lao động xác định thời hạn",
            language: "vi-en",
            effectiveness_status: "valid",
            placeholders: ["ho_ten", "muc_luong"],
            compliance_notes: ["=HYPERLINK(\"http://evil\") Tuân thủ BLLĐ 2019"],
            docx_download_path: "/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx",
          })
        );
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
    });

    try {
      const tplRows = await lookupTemplatesBatch(
        [
          { query: "hợp đồng", sourceType: "all", domain: "labor", asOfDate: "2026-07-01" },
          { query: "thuế", sourceType: "invalid_source" },
          { query: "trigger-429", sourceType: "all" },
          { query: "should-not-run-after-429", sourceType: "all" },
        ],
        { apiKey: "loopback-secret-key", baseUrl: srv.baseUrl }
      );
      assert.equal(tplRows.length, 3, "Must stop early on 429 before 4th row");
      assert.equal(tplRows[0].ok, true);
      assert.equal(tplRows[0].title, "'=CMD() Hợp đồng lao động");
      assert.equal(
        tplRows[0].downloadUrl,
        `${srv.origin}/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx`
      );
      assert.equal(tplRows[0].items[1].downloadUrl, "https://dichvucong.gov.vn/files/01-gtgt.docx");
      assert.equal(tplRows[0].items[2].downloadUrl, "");
      assert.equal(tplRows[1].ok, false);
      assert.equal(tplRows[1].statusVi, "Lỗi đầu vào");
      assert.equal(tplRows[2].ok, false);
      assert.equal(tplRows[2].status, 429);

      const contractRows = await lookupCuratedContractBatch(
        [
          { curatedId: "curated:hdld-xac-dinh-thoi-han", asOfDate: "2026-07-01" },
          { curatedId: "bad:id" },
        ],
        { apiKey: "loopback-secret-key", baseUrl: srv.baseUrl }
      );
      assert.equal(contractRows.length, 2);
      assert.equal(contractRows[0].ok, true);
      assert.equal(contractRows[0].title, "'+Hợp đồng lao động xác định thời hạn");
      assert.equal(contractRows[0].language, "vi-en");
      assert.equal(
        contractRows[0].docxDownloadUrl,
        `${srv.origin}/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx`
      );
      assert.ok(contractRows[0].complianceNotes.startsWith("'="));
      assert.equal(contractRows[1].ok, false);
      assert.equal(contractRows[1].statusVi, "Lỗi đầu vào");
    } finally {
      await srv.close();
    }
  });
});

describe("dos-law-excel.osts (zero-URL sandbox) & Google Sheets Code.gs smoke verification", () => {
  it("runs dos-law-excel.osts templates_batch & curated_contract_batch without a URL global", async () => {
    const ostsJs = stripTypeScriptTypes(readFileSync(OSTS_PATH, "utf8"), { mode: "strip" });
    const sandbox = vm.createContext({
      fetch: async (url, init) => {
        assert.equal(init.redirect, "error");
        if (url.includes("/templates?")) {
          return {
            status: 200,
            headers: new Map(),
            text: async () =>
              JSON.stringify({
                items: [
                  {
                    id: "proc:1.000123",
                    title: "Tờ khai thuế",
                    form_code: "01/GTGT",
                    source_type: "procedure_attachment",
                    effectiveness_status: "valid",
                    download_url: "https://dichvucong.gov.vn/files/01-gtgt.docx",
                  },
                ],
              }),
          };
        }
        return {
          status: 200,
          headers: new Map(),
          text: async () =>
            JSON.stringify({
              id: "curated:hdld-xac-dinh-thoi-han",
              title: "Hợp đồng lao động",
              language: "vi",
              effectiveness_status: "valid",
              placeholders: ["ho_ten"],
              compliance_notes: ["Tuân thủ BLLĐ 2019"],
              docx_download_path: "/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx",
            }),
        };
      },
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
    vm.runInContext(ostsJs, sandbox);

    assert.equal(
      sandbox.sanitizeOfficialGovDownloadUrl_("https://dichvucong.gov.vn/files/01-gtgt.docx"),
      "https://dichvucong.gov.vn/files/01-gtgt.docx"
    );
    assert.equal(
      sandbox.sanitizeOfficialGovDownloadUrl_("https://dichvucong.gov.vn\\@evil.com/x.pdf"),
      null
    );

    const grid = [
      ["Từ khóa", "Chế độ"],
      ["thuế GTGT", "tra_cuu"],
    ];
    const ensureCell = (r, c) => {
      while (grid.length <= r) grid.push([]);
      while (grid[r].length <= c) grid[r].push("");
    };
    const makeRange = (r0, c0, rc, cc) => ({
      getRowIndex: () => r0,
      getColumnIndex: () => c0,
      getRowCount: () => rc,
      getColumnCount: () => cc,
      getTexts: () =>
        Array.from({ length: rc }, (_, r) =>
          Array.from({ length: cc }, (_, c) => String(grid[r0 + r]?.[c0 + c] ?? ""))
        ),
      setValues: (vals) => {
        vals.forEach((row, r) =>
          row.forEach((v, c) => {
            ensureCell(r0 + r, c0 + c);
            grid[r0 + r][c0 + c] = v;
          })
        );
      },
      getFormat: () => ({ autofitColumns: () => {} }),
    });
    const table = {
      getName: () => "Table1",
      getRowCount: () => grid.length - 1,
      getRange: () => makeRange(0, 0, grid.length, grid[0].length),
      getHeaderRowRange: () => makeRange(0, 0, 1, grid[0].length),
      getRangeBetweenHeaderAndTotal: () => makeRange(1, 0, grid.length - 1, grid[0].length),
      addColumn: (idx, _vals, name) => {
        grid[0].splice(idx, 0, name);
        for (let r = 1; r < grid.length; r += 1) grid[r].splice(idx, 0, "");
      },
    };
    const sheet = {
      getName: () => "Sheet1",
      getTables: () => [table],
      getTable: () => table,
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
      getWorksheet: () => sheet,
      getTable: () => table,
      getActiveCell: () => ({
        getRowIndex: () => 1,
        getColumnIndex: () => 0,
        getText: () => grid[1][0],
        getWorksheet: () => sheet,
      }),
    };

    const res = await sandbox.main(workbook, "runtime-key-123", "templates_batch", "", "2026-07-01");
    assert.equal(res.ok, true);
    assert.equal(grid[0][2], "ID biểu mẫu");
    assert.equal(grid[0][3], "Trạng thái biểu mẫu");
    assert.equal(grid[1][5], "https://dichvucong.gov.vn/files/01-gtgt.docx");

    // Regression: existing batch_table keeps & reuses "Trạng thái hiệu lực" without appending a duplicate
    const effSandbox = vm.createContext({
      fetch: async (url) => {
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
        return {
          status: 200,
          headers: new Map(),
          text: async () => JSON.stringify({ breadcrumbs: [], evidence_pack: { evidence: [] } }),
        };
      },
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
    vm.runInContext(ostsJs, effSandbox);

    const effGrid = [
      [
        "Trích dẫn / URI",
        "Canonical URI",
        "Trạng thái hiệu lực",
        "Khoảng hiệu lực (valid_range)",
        "Nguồn chính thức (official_url)",
        "Ghi chú / Cảnh báo",
      ],
      ["vn/nd/2020/123-nd-cp/art-10", "", "old-status", "", "", ""],
    ];
    const effEnsure = (r, c) => {
      while (effGrid.length <= r) effGrid.push([]);
      while (effGrid[r].length <= c) effGrid[r].push("");
    };
    const effMakeRange = (r0, c0, rc, cc) => ({
      getRowIndex: () => r0,
      getColumnIndex: () => c0,
      getRowCount: () => rc,
      getColumnCount: () => cc,
      getTexts: () =>
        Array.from({ length: rc }, (_, r) =>
          Array.from({ length: cc }, (_, c) => String(effGrid[r0 + r]?.[c0 + c] ?? ""))
        ),
      setValues: (vals) => {
        vals.forEach((row, r) =>
          row.forEach((v, c) => {
            effEnsure(r0 + r, c0 + c);
            effGrid[r0 + r][c0 + c] = v;
          })
        );
      },
      getFormat: () => ({ autofitColumns: () => {} }),
    });
    const effTable = {
      getName: () => "Table1",
      getRowCount: () => effGrid.length - 1,
      getRange: () => effMakeRange(0, 0, effGrid.length, effGrid[0].length),
      getHeaderRowRange: () => effMakeRange(0, 0, 1, effGrid[0].length),
      getRangeBetweenHeaderAndTotal: () => effMakeRange(1, 0, effGrid.length - 1, effGrid[0].length),
      addColumn: (idx, _vals, name) => {
        effGrid[0].splice(idx, 0, name);
        for (let r = 1; r < effGrid.length; r += 1) effGrid[r].splice(idx, 0, "");
      },
    };
    const effSheet = {
      getName: () => "Sheet1",
      getTables: () => [effTable],
      getTable: () => effTable,
      getRangeByIndexes: (r0, c0, rc, cc) => effMakeRange(r0, c0, rc, cc),
      getCell: (r, c) => ({
        getText: () => String(effGrid[r]?.[c] ?? ""),
        setValue: (v) => {
          effEnsure(r, c);
          effGrid[r][c] = v;
        },
      }),
    };
    const effWorkbook = {
      getActiveWorksheet: () => effSheet,
      getWorksheet: () => effSheet,
      getTable: () => effTable,
      getActiveCell: () => ({
        getRowIndex: () => 1,
        getColumnIndex: () => 0,
        getText: () => effGrid[1][0],
        getWorksheet: () => effSheet,
      }),
    };

    const effRes = await effSandbox.main(
      effWorkbook,
      "runtime-key-123",
      "batch_table",
      "",
      "2026-07-01"
    );
    assert.equal(effRes.ok, true);
    assert.equal(effGrid[0].length, 6, "Must reuse existing Trạng thái hiệu lực column");
    assert.equal(effGrid[0][2], "Trạng thái hiệu lực");
    assert.equal(effGrid[1][2], "Còn hiệu lực");
  });

  it("runs Google Sheets Code.gs DOS_LAW_TEMPLATES and DOS_LAW_CONTRACT_DOCX safely", () => {
    const codeGs = readFileSync(CODE_GS_PATH, "utf8");
    const cache = new Map();
    const gsSandbox = vm.createContext({
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (k) => (k === "DOS_API_KEY" ? "runtime-gs-key-123" : null),
        }),
      },
      CacheService: {
        getScriptCache: () => ({
          get: (k) => cache.get(k) ?? null,
          put: (k, v) => cache.set(k, v),
        }),
      },
      Session: { getScriptTimeZone: () => "Asia/Ho_Chi_Minh" },
      Logger: { log: () => {} },
      Utilities: {
        DigestAlgorithm: { SHA_256: "sha256" },
        Charset: { UTF_8: "utf8" },
        computeDigest: (_alg, str) => Array.from(crypto.createHash("sha256").update(str).digest()),
        formatDate: () => "2026-07-01",
      },
      UrlFetchApp: {
        fetch: (url, opts) => {
          assert.equal(opts.followRedirects, false);
          if (url.includes("/templates?")) {
            return {
              getResponseCode: () => 200,
              getContentText: () =>
                JSON.stringify({
                  items: [
                    {
                      id: "curated:hdld-xac-dinh-thoi-han",
                      title: "=CMD() HĐLĐ",
                      form_code: "HDLD-01",
                      source_type: "curated_contract",
                      effectiveness_status: "valid",
                      docx_download_path: "/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx",
                    },
                  ],
                }),
              getAllHeaders: () => ({}),
            };
          }
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({
                id: "curated:hdld-xac-dinh-thoi-han",
                title: "Hợp đồng lao động",
                language: "vi",
                effectiveness_status: "valid",
                placeholders: ["ho_ten"],
                compliance_notes: ["Tuân thủ BLLĐ 2019"],
                docx_download_path: "/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx",
              }),
            getAllHeaders: () => ({}),
          };
        },
      },
      encodeURIComponent,
      JSON,
      Array,
      Object,
      String,
      Number,
      Boolean,
      Date,
      Math,
      RegExp,
    });
    vm.runInContext(codeGs, gsSandbox);

    const rows = gsSandbox.DOS_LAW_TEMPLATES("hợp đồng", "curated_contract", "labor", "2026-07-01");
    assert.equal(rows[1][1], "'=CMD() HĐLĐ");
    assert.equal(
      rows[1][5],
      "https://api.dos.ai/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx"
    );

    const detail = gsSandbox.DOS_LAW_CONTRACT_DOCX("curated:hdld-xac-dinh-thoi-han", "2026-07-01");
    assert.equal(
      detail[7][1],
      "https://api.dos.ai/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx"
    );
  });
});
