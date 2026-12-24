import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import {
  CACHE_TTL_SECONDS,
  createGoogleSheetsHarness,
  createOfflineParityFetch,
  DEFAULT_TIMEZONE,
  HS_TARIFF_REGIMES as SHEETS_HS_REGIMES,
  NON_ADVICE_DISCLAIMER_EN,
  NON_ADVICE_DISCLAIMER_VI,
  OFFICIAL_DVCQG_SAMPLE_CODES as SHEETS_OFFICIAL_CODES,
  OFFLINE_TTHC_PARITY_FIXTURES as SHEETS_TTHC_FIXTURES,
} from "../examples/google-sheets/sheets-core.mjs";

import {
  auditProcedureLegalBasisDrift,
  chiTietMaHs,
  chiTietThuTucHanhChinh,
  DEGRADED_RESPONSE_WARNING,
  formatPreFetchedBatchRows,
  HS_TARIFF_REGIMES as EXCEL_HS_REGIMES,
  isDegradedOrNoStoreResponse,
  NON_ADVICE_DISCLAIMER,
  NON_ADVICE_DISCLAIMER_VI as EXCEL_DISCLAIMER_VI,
  OFFICIAL_DVCQG_SAMPLE_CODES as EXCEL_OFFICIAL_CODES,
  OFFLINE_HS_TARIFF_FIXTURES as EXCEL_HS_FIXTURES,
  OFFLINE_PROCEDURE_PARITY_FIXTURES as EXCEL_TTHC_FIXTURES,
  sanitizeDvcqgSourceUrl,
  sanitizeSecrets,
  summarizeHsTariffRegime,
  traCuuMaHs,
  traCuuThuTucHanhChinh,
} from "../examples/excel-office-scripts/dos-law-excel-core.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const GS_DIR = join(REPO_ROOT, "examples/google-sheets");
const EXCEL_DIR = join(REPO_ROOT, "examples/excel-office-scripts");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;
const HARDCODED_REAL_SECRET_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|unconfigured_|example|placeholder|demo_|your_key\b)[A-Za-z0-9_-]{12,}/;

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
        res.end(JSON.stringify({ error: { code: "INTERNAL_ERROR", message: err.message } }));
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

function createExcelOstsSandbox(fetchImpl) {
  const ostsSource = readFileSync(join(EXCEL_DIR, "dos-law-excel.osts"), "utf8");
  const jsCode = stripTypeScriptTypes(ostsSource, { mode: "strip" });
  const sandbox = vm.createContext({
    fetch: fetchImpl,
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
  return sandbox;
}

function makeMockExcelWorkbook(headers, dataRows, activeCellRow = 1, activeCellCol = 0) {
  const grid = [headers.slice(), ...dataRows.map((r) => r.slice())];
  const numberFormats = [];
  const ensureCell = (r, c) => {
    while (grid.length <= r) grid.push([]);
    while (grid[r].length <= c) grid[r].push("");
  };
  const makeRange = (r0, c0, rc, cc) => ({
    getRowIndex: () => r0,
    getColumnIndex: () => c0,
    getRowCount: () => rc,
    getColumnCount: () => cc,
    setNumberFormat: (fmt) => numberFormats.push({ r0, c0, rc, cc, fmt }),
    getTexts: () =>
      Array.from({ length: rc }, (_, r) =>
        Array.from({ length: cc }, (_, c) => String(grid[r0 + r]?.[c0 + c] ?? ""))
      ),
    getValues: () =>
      Array.from({ length: rc }, (_, r) =>
        Array.from({ length: cc }, (_, c) => {
          const v = grid[r0 + r]?.[c0 + c];
          return v === undefined ? "" : v;
        })
      ),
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
    getName: () => "TableAudit",
    getRowCount: () => Math.max(grid.length - 1, 0),
    getRange: () => makeRange(0, 0, grid.length, grid[0].length),
    getHeaderRowRange: () => makeRange(0, 0, 1, grid[0].length),
    getRangeBetweenHeaderAndTotal: () =>
      makeRange(1, 0, Math.max(grid.length - 1, 0), grid[0].length),
    addColumn: (idx, _vals, name) => {
      grid[0].splice(idx, 0, name);
      for (let r = 1; r < grid.length; r += 1) {
        grid[r].splice(idx, 0, "");
      }
    },
  };
  const sheet = {
    getName: () => "AuditSheet",
    getTables: () => [table],
    getTable: (name) => (name === "TableAudit" ? table : undefined),
    getRangeByIndexes: (r0, c0, rc, cc) => makeRange(r0, c0, rc, cc),
    getCell: (r, c) => ({
      getText: () => String(grid[r]?.[c] ?? ""),
      getValue: () => grid[r]?.[c],
      setValue: (v) => {
        ensureCell(r, c);
        grid[r][c] = v;
      },
    }),
  };
  const workbook = {
    getActiveWorksheet: () => sheet,
    getWorksheet: (name) => (name === "AuditSheet" ? sheet : undefined),
    getTable: (name) => (name === "TableAudit" ? table : undefined),
    getActiveCell: () => ({
      getRowIndex: () => activeCellRow,
      getColumnIndex: () => activeCellCol,
      getText: () => String(grid[activeCellRow]?.[activeCellCol] ?? ""),
      getValue: () => grid[activeCellRow]?.[activeCellCol],
      getWorksheet: () => sheet,
    }),
  };
  return { workbook, grid, numberFormats };
}

describe("Issue #592 — Google Sheets HS/FTA & DVCQG TTHC full parity (Code.gs + sheets-core.mjs)", () => {
  it("validates all 21 FTA regimes, HS codes, and DVCQG procedure codes pre-HTTP (zero fetch on invalid input)", () => {
    const { sandbox, fetchCalls } = createGoogleSheetsHarness({
      fetchImpl: createOfflineParityFetch(),
    });

    assert.equal(SHEETS_HS_REGIMES.length, 21);
    const codeGsRegimes = JSON.parse(vm.runInContext("JSON.stringify(HS_TARIFF_REGIMES)", sandbox));
    assert.deepEqual(codeGsRegimes, [...SHEETS_HS_REGIMES]);
    assert.deepEqual([...EXCEL_HS_REGIMES], [...SHEETS_HS_REGIMES]);
    assert.deepEqual([...SHEETS_OFFICIAL_CODES], ["1.001193", "1.004602", "2.002043"]);
    assert.deepEqual([...EXCEL_OFFICIAL_CODES], ["1.001193", "1.004602", "2.002043"]);

    // Pre-HTTP rejections must never trigger UrlFetchApp.fetch
    const badHs = sandbox.DOS_LAW_HS_TARIFF("../etc/passwd", "EVFTA", "2026-01-01");
    assert.equal(typeof badHs, "string");
    assert.ok(badHs.includes("Lỗi mã HS"));

    const badRegime = sandbox.DOS_LAW_HS_TARIFF("09012110", "FAKE_FTA", "2026-01-01");
    assert.equal(typeof badRegime, "string");
    assert.ok(badRegime.includes("FAKE_FTA"));

    const badCalendarDate = sandbox.DOS_LAW_HS_TARIFF("09012110", "EVFTA", "2026-02-30");
    assert.equal(typeof badCalendarDate, "string");
    assert.ok(badCalendarDate.includes("2026-02-30"));

    const badTthcTraversal = sandbox.DOS_LAW_TTHC("../1.001193", "2026-01-01");
    assert.equal(typeof badTthcTraversal, "string");
    assert.ok(badTthcTraversal.includes("Mã TTHC không hợp lệ"));

    const badTthcSpace = sandbox.DOS_LAW_TTHC("2.002043 extra", "2026-01-01");
    assert.equal(typeof badTthcSpace, "string");
    assert.ok(badTthcSpace.includes("Mã TTHC không hợp lệ"));

    assert.equal(fetchCalls.length, 0, "Invalid inputs must fail closed before any HTTP call");

    // All 21 canonical FTA regimes pass pre-HTTP validation in DOS_LAW_HS_TARIFF
    for (const regime of SHEETS_HS_REGIMES) {
      const rows = sandbox.DOS_LAW_HS_TARIFF("0901.21.10", regime, "2026-01-01");
      assert.ok(Array.isArray(rows), `Expected array result for valid regime ${regime}`);
    }
    assert.equal(fetchCalls.length, 21);
  });

  it("executes DOS_LAW_HS_TARIFF, 2-arg DOS_LAW_HS_SEARCH, DOS_LAW_TTHC, and DOS_LAW_TTHC_SEARCH with Asia/Ho_Chi_Minh default date & #545 parity", () => {
    const { sandbox, fetchCalls, cachePuts, formattedTimeZones } = createGoogleSheetsHarness({
      fetchImpl: createOfflineParityFetch(),
      scriptTimeZone: "America/New_York",
    });

    // 1. DOS_LAW_HS_TARIFF omits asOfDate -> defaults to Asia/Ho_Chi_Minh today, compares MFN vs EVFTA & ATIGA
    const evftaRows = sandbox.DOS_LAW_HS_TARIFF("0901.21.10", "EVFTA");
    assert.ok(Array.isArray(evftaRows));
    assert.equal(formattedTimeZones[formattedTimeZones.length - 1], DEFAULT_TIMEZONE);
    assert.ok(fetchCalls[0].url.includes("as_of="));
    assert.ok(fetchCalls[0].url.includes("regime=EVFTA"));
    assert.ok(evftaRows.some((r) => r[0] === "So sánh MFN vs EVFTA" && r[1].includes("Tiết kiệm 30%")));
    assert.ok(evftaRows.some((r) => r[0] === "EVFTA" && r[1] === "0%" && r[2].includes("EUR.1")));
    assert.ok(
      evftaRows.some(
        (r) => r[0] === "Miễn trừ trách nhiệm" && r[1].includes(NON_ADVICE_DISCLAIMER_EN) && r[1].includes(NON_ADVICE_DISCLAIMER_VI)
      )
    );
    assert.equal(cachePuts[cachePuts.length - 1].ttlSeconds, CACHE_TTL_SECONDS);

    // 1b. Absent requested regime (RCEP not in rates[]) must NOT borrow EVFTA's 0%, C/O, or savings
    const rcepRows = sandbox.DOS_LAW_HS_TARIFF("0901.21.10", "RCEP", "2026-01-01");
    assert.ok(Array.isArray(rcepRows));
    const rcepCmpRow = rcepRows.find((r) => r[0] === "So sánh MFN vs RCEP");
    assert.ok(rcepCmpRow);
    assert.ok(rcepCmpRow[1].includes("RCEP (N/A)"));
    assert.equal(rcepCmpRow[1].includes("EUR.1"), false, "Absent regime must not leak EVFTA C/O");
    assert.equal(rcepCmpRow[1].includes("Tiết kiệm"), false, "Absent regime must not claim savings");
    assert.equal(rcepCmpRow[2], "");

    // Cache hit on identical second call -> zero extra HTTP requests
    const callsAfterFirst = fetchCalls.length;
    const cachedEvfta = sandbox.DOS_LAW_HS_TARIFF("0901.21.10", "EVFTA");
    assert.deepEqual(
      JSON.parse(JSON.stringify(cachedEvfta)),
      JSON.parse(JSON.stringify(evftaRows))
    );
    assert.equal(fetchCalls.length, callsAfterFirst, "Healthy 2xx response must be served from 10-minute cache");

    // 2. Concise 2-arg DOS_LAW_HS_SEARCH(query, limit) accepts 1..50 and rejects numeric chapters like 84
    const callsBeforeBadChapter = fetchCalls.length;
    const numericChapterErr = sandbox.DOS_LAW_HS_SEARCH("máy", 84);
    assert.equal(typeof numericChapterErr, "string");
    assert.ok(numericChapterErr.includes('"84"'));
    assert.equal(fetchCalls.length, callsBeforeBadChapter, "Numeric chapter 84 must fail closed pre-HTTP");

    const conciseSearch = sandbox.DOS_LAW_HS_SEARCH("cà phê", 5);
    assert.ok(Array.isArray(conciseSearch));
    assert.equal(conciseSearch.length, 2);
    assert.equal(conciseSearch[1][0], "09012110");
    assert.ok(fetchCalls[fetchCalls.length - 1].url.includes("limit=5"));
    assert.equal(fetchCalls[fetchCalls.length - 1].url.includes("chapter="), false);

    // 3. DOS_LAW_TTHC with official #545 DVCQG codes: 1.001193, 1.004602, 2.002043
    const birthRows = sandbox.DOS_LAW_TTHC("1.001193", "2026-01-01");
    assert.ok(Array.isArray(birthRows));
    assert.equal(birthRows[1][1], "1.001193");
    assert.equal(birthRows[2][1], "Đăng ký khai sinh");
    assert.ok(birthRows.some((r) => r[0].includes("Drift") && r[1] === "Ổn định"));
    assert.ok(
      birthRows.some((r) => r[0].includes("DVCQG") && r[1].includes("ma_thu_tuc=1.001193"))
    );

    const travelRows = sandbox.DOS_LAW_TTHC("1.004602");
    assert.ok(Array.isArray(travelRows));
    assert.equal(travelRows[1][1], "1.004602");
    assert.equal(travelRows[2][1], "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế");

    const jscRows = sandbox.DOS_LAW_TTHC("2.002043", "2026-01-01");
    assert.ok(Array.isArray(jscRows));
    const driftRow = jscRows.find((r) => r[0].includes("Drift"));
    assert.ok(driftRow);
    assert.ok(driftRow[1].includes("CẢNH BÁO BIẾN ĐỘNG"));
    assert.ok(driftRow[2].includes("01/2021/NĐ-CP"));
    assert.ok(driftRow[2].includes("Hết hiệu lực"));
    assert.ok(driftRow[2].includes("168/2025/NĐ-CP"));
    assert.ok(
      jscRows[jscRows.length - 1][1].includes(NON_ADVICE_DISCLAIMER_EN) &&
        jscRows[jscRows.length - 1][1].includes(NON_ADVICE_DISCLAIMER_VI)
    );

    // 4. DOS_LAW_TTHC_SEARCH(query, limit)
    const tthcSearchRows = sandbox.DOS_LAW_TTHC_SEARCH("khai sinh", 5);
    assert.ok(Array.isArray(tthcSearchRows));
    assert.equal(tthcSearchRows[1][0], "1.001193");
    assert.equal(tthcSearchRows[1][1], "Đăng ký khai sinh");
    assert.ok(tthcSearchRows[1][7].startsWith("https://dichvucong.gov.vn/"));
  });

  it("skips CacheService caching for degraded=true, Cache-Control: no-store, and HTTP error responses", () => {
    // A. degraded: true payload must NOT be cached
    const degradedHarness = createGoogleSheetsHarness({
      fetchImpl: createOfflineParityFetch({ degraded: true }),
    });
    const hsDegraded1 = degradedHarness.sandbox.DOS_LAW_HS_TARIFF("09012110", "EVFTA", "2026-01-01");
    assert.ok(Array.isArray(hsDegraded1));
    assert.ok(hsDegraded1.some((r) => r[0] === "Cảnh báo suy giảm" && r[1].includes("degraded")));
    assert.equal(degradedHarness.cacheStore.size, 0, "degraded=true HS response must NOT be cached");
    assert.equal(degradedHarness.cachePuts.length, 0);

    const tthcDegraded1 = degradedHarness.sandbox.DOS_LAW_TTHC("2.002043", "2026-01-01");
    assert.ok(Array.isArray(tthcDegraded1));
    assert.ok(tthcDegraded1.some((r) => r[0] === "Cảnh báo suy giảm"));
    assert.equal(degradedHarness.cacheStore.size, 0, "degraded=true TTHC response must NOT be cached");

    // Second call must hit network again (not cache)
    degradedHarness.sandbox.DOS_LAW_TTHC("2.002043", "2026-01-01");
    assert.equal(degradedHarness.fetchCalls.length, 3);

    // B. Cache-Control: no-store header must NOT be cached
    const noStoreHarness = createGoogleSheetsHarness({
      fetchImpl: createOfflineParityFetch({ noStoreHeader: true }),
    });
    const hsNoStore = noStoreHarness.sandbox.DOS_LAW_HS_SEARCH("cà phê", 5);
    assert.ok(Array.isArray(hsNoStore));
    assert.ok(hsNoStore.some((r) => r[0] === "Cảnh báo" && r[2].includes("no-store")));
    assert.equal(noStoreHarness.cacheStore.size, 0, "Cache-Control: no-store response must NOT be cached");

    const tthcSearchNoStore = noStoreHarness.sandbox.DOS_LAW_TTHC_SEARCH("khai sinh", 5);
    assert.ok(Array.isArray(tthcSearchNoStore));
    assert.equal(noStoreHarness.cacheStore.size, 0, "Cache-Control: no-store TTHC search must NOT be cached");

    // C. HTTP error & network error responses must NOT be cached and must redact secrets
    const runtimeSecret = "super_secret_runtime_token_987654";
    const errHarness = createGoogleSheetsHarness({
      apiKey: runtimeSecret,
      fetchImpl: () => ({
        getResponseCode: () => 500,
        getAllHeaders: () => ({ "X-Request-Id": "req-leak-" + runtimeSecret }),
        getContentText: () =>
          JSON.stringify({
            error: {
              code: "UPSTREAM_ERR",
              message: `Failed with Bearer ${runtimeSecret} and dos_sk_mock_leak_abcdef123456 and whsec_leak_999999`,
            },
          }),
      }),
    });
    const errOut = errHarness.sandbox.DOS_LAW_TTHC("2.002043", "2026-01-01");
    assert.equal(typeof errOut, "string");
    assert.equal(errOut.includes(runtimeSecret), false, "Must redact literal runtime API key");
    assert.equal(errOut.includes("dos_sk_mock_leak_abcdef123456"), false, "Must redact dos_sk_ tokens");
    assert.equal(errOut.includes("whsec_leak_999999"), false, "Must redact whsec_ tokens");
    assert.ok(errOut.includes("[REDACTED]"));
    assert.equal(errHarness.cacheStore.size, 0, "HTTP 500 error response must NOT be cached");

    // D. Two-call formulas (LUAT_HIEU_LUC & LUAT_XAC_MINH): if step 1 is degraded and step 2 is healthy,
    //    the combined output must include degraded warning and MUST NOT be cached.
    const twoCallHarness = createGoogleSheetsHarness({
      fetchImpl: (url) => {
        if (url.includes("/citations/verify")) {
          return {
            getResponseCode: () => 200,
            getAllHeaders: () => ({ "Cache-Control": "no-store" }),
            getContentText: () =>
              JSON.stringify({
                verdict: "supported",
                citation_exists: true,
                effective_on_date: true,
                evidence_pack: {
                  evidence: [
                    {
                      node_uri: "vn/nd/2020/123-nd-cp/art-10",
                      doc_number: "123/2020/NĐ-CP",
                      official_url: "https://vanban.chinhphu.vn/?docid=1",
                    },
                  ],
                },
              }),
          };
        }
        if (url.includes("/article")) {
          return {
            getResponseCode: () => 200,
            getAllHeaders: () => ({}),
            getContentText: () =>
              JSON.stringify({
                degraded: true,
                evidence_pack: {
                  evidence: [
                    {
                      node_uri: "vn/nd/2020/123-nd-cp/art-10",
                      doc_number: "123/2020/NĐ-CP",
                      excerpt: "Điều 10",
                    },
                  ],
                },
              }),
          };
        }
        return {
          getResponseCode: () => 200,
          getAllHeaders: () => ({}),
          getContentText: () =>
            JSON.stringify({
              uri: "vn/nd/2020/123-nd-cp/art-10",
              as_of_date: "2026-07-01",
              effectiveness_status: "effective",
              valid_range: ["2020-10-19", null],
              modifying_edges: [],
              warnings: [],
            }),
        };
      },
    });
    const effOut = twoCallHarness.sandbox.LUAT_HIEU_LUC("Điều 10 Nghị định 123/2020/NĐ-CP", "2026-07-01");
    assert.ok(effOut.includes("degraded"));
    assert.equal(twoCallHarness.cacheStore.size, 0, "LUAT_HIEU_LUC must not cache when pre-verify was degraded");

    const xacMinhHarness = createGoogleSheetsHarness({
      fetchImpl: (url) => {
        if (url.includes("/article")) {
          return {
            getResponseCode: () => 200,
            getAllHeaders: () => ({ "Cache-Control": "no-store" }),
            getContentText: () =>
              JSON.stringify({
                evidence_pack: {
                  evidence: [{ node_uri: "vn/nd/2020/123-nd-cp/art-10", doc_number: "123/2020/NĐ-CP", excerpt: "Điều 10" }],
                },
              }),
          };
        }
        return {
          getResponseCode: () => 200,
          getAllHeaders: () => ({}),
          getContentText: () =>
            JSON.stringify({
              verdict: "supported",
              citation_exists: true,
              effective_on_date: true,
              evidence_pack: { evidence: [{ node_uri: "vn/nd/2020/123-nd-cp/art-10" }] },
            }),
        };
      },
    });
    const verifyOut = xacMinhHarness.sandbox.LUAT_XAC_MINH("vn/nd/2020/123-nd-cp/art-10", "2026-07-01");
    assert.ok(verifyOut.includes("degraded"));
    assert.equal(xacMinhHarness.cacheStore.size, 0, "LUAT_XAC_MINH must not cache when /article was degraded");
  });

  it("does not compute MFN savings for non-FTA regimes (VAT, EXPORT, SCT, NORMAL) in Google Sheets Code.gs", () => {
    const nonFtaFixture = {
      ...EXCEL_HS_FIXTURES["09012110"],
      rates: [
        ...EXCEL_HS_FIXTURES["09012110"].rates,
        { regime: "VAT", rate_pct: 8, rate_text: "8%", co_form: null, source_doc_uri: "vn/luat/2024/48-2024-qh15", valid_range: ["2025-07-01", null] },
        { regime: "EXPORT", rate_pct: 0, rate_text: "0%", co_form: null, source_doc_uri: "vn/nd/2023/26-2023-nd-cp", valid_range: ["2023-07-15", null] },
      ],
    };
    const { sandbox } = createGoogleSheetsHarness({
      fetchImpl: () => ({
        getResponseCode: () => 200,
        getAllHeaders: () => ({}),
        getContentText: () => JSON.stringify(nonFtaFixture),
      }),
    });
    for (const nonFta of ["VAT", "EXPORT"]) {
      const rows = sandbox.DOS_LAW_HS_TARIFF("09012110", nonFta, "2026-01-01");
      const cmpRow = rows.find((r) => r[0] === `So sánh MFN vs ${nonFta}`);
      assert.ok(cmpRow);
      assert.equal(cmpRow[1].includes("Tiết kiệm"), false, `${nonFta} must not show MFN savings`);
    }
  });

  it("enforces strict https://api.dos.ai/v1/law and https://dichvucong.gov.vn/ URL sanitization and preserves legacy formulas", () => {
    const { sandbox } = createGoogleSheetsHarness();

    assert.equal(
      sandbox.sanitizeDosApiUrl_("https://api.dos.ai/v1/law/hs-codes/09012110?regime=EVFTA"),
      "https://api.dos.ai/v1/law/hs-codes/09012110?regime=EVFTA"
    );
    assert.equal(
      sandbox.sanitizeDosApiUrl_("https://api.dos.ai:443/v1/law/procedures/2.002043"),
      "https://api.dos.ai/v1/law/procedures/2.002043"
    );
    const retiredHost = ["law", "dos", "ai"].join(".");
    for (const badApiUrl of [
      "http://api.dos.ai/v1/law/hs-codes",
      `https://${retiredHost}/v1/law/hs-codes`,
      "https://api.dos.ai:8443/v1/law/hs-codes",
      "https://user:pass@api.dos.ai/v1/law/hs-codes",
      "https://api.dos.ai/v2/other",
      "https://api.dos.ai/v1/law/../admin",
      "https://api.dos.ai\\@evil.example/v1/law/hs-codes",
      "https://evil.example/v1/law/hs-codes",
    ]) {
      assert.equal(sandbox.sanitizeDosApiUrl_(badApiUrl), "", `Must reject API URL: ${badApiUrl}`);
    }

    assert.equal(
      sandbox.sanitizeDvcqgUrl_("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043"),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043"
    );
    for (const badDvcqg of [
      "http://dichvucong.gov.vn/p/home",
      "https://sub.dichvucong.gov.vn/p/home",
      "https://dichvucong.gov.vn.evil.com/p/home",
      "https://dichvucong.gov.vn:8443/p/home",
      "https://user@dichvucong.gov.vn/p/home",
      "https://dichvucong.gov.vn\\@evil.com/p/home",
    ]) {
      assert.equal(sandbox.sanitizeDvcqgUrl_(badDvcqg), "", `Must reject DVCQG URL: ${badDvcqg}`);
    }

    // Legacy custom functions remain defined
    for (const fnName of [
      "LUAT_TRA_CUU",
      "LUAT_HIEU_LUC",
      "LUAT_XAC_MINH",
      "DOS_LAW_TEMPLATES",
      "DOS_LAW_CONTRACT_DOCX",
      "DOS_LAW_HS_TARIFF",
      "DOS_LAW_HS_SEARCH",
      "DOS_LAW_HS_DETAIL",
      "DOS_LAW_HS_CALCULATE",
      "DOS_LAW_TTHC",
      "DOS_LAW_TTHC_SEARCH",
      "DOS_LAW_PROCEDURES",
      "DOS_LAW_PROCEDURE_DETAIL",
    ]) {
      assert.equal(typeof sandbox[fnName], "function", `Code.gs must expose ${fnName}`);
    }
  });
});

describe("Issue #592 — Excel Office Scripts HS/FTA regime & DVCQG TTHC drift parity (core + .osts + Power Automate)", () => {
  it("computes HS/FTA regime comparison (rates[], co_form, MFN vs FTA delta) and #545 TTHC drift audit in core", () => {
    const hsFixture = EXCEL_HS_FIXTURES["09012110"];
    const evftaSummary = summarizeHsTariffRegime(hsFixture, "EVFTA");
    assert.equal(evftaSummary.mfnRatePct, 30);
    assert.equal(evftaSummary.selectedRegime, "EVFTA");
    assert.equal(evftaSummary.selectedRatePct, 0);
    assert.equal(evftaSummary.selectedCoForm, "EUR.1 / REX");
    assert.equal(evftaSummary.mfnVsFtaDeltaPct, 30);
    assert.ok(evftaSummary.comparison.includes("MFN 30%"));
    assert.ok(evftaSummary.comparison.includes("EVFTA: 0%"));
    assert.ok(evftaSummary.comparison.includes("C/O EUR.1 / REX"));
    assert.ok(evftaSummary.comparison.includes("tiết kiệm 30%"));

    const atigaSummary = summarizeHsTariffRegime(hsFixture, "ATIGA");
    assert.equal(atigaSummary.selectedRegime, "ATIGA");
    assert.equal(atigaSummary.selectedRatePct, 5);
    assert.equal(atigaSummary.selectedCoForm, "Form D");
    assert.equal(atigaSummary.mfnVsFtaDeltaPct, 25);

    // Non-FTA regimes (VAT, EXPORT, SCT, NORMAL) must NOT claim MFN savings
    const fixtureWithVatExport = {
      ...hsFixture,
      rates: [
        ...hsFixture.rates,
        { regime: "VAT", rate_pct: 8, rate_text: "8%", co_form: null },
        { regime: "EXPORT", rate_pct: 0, rate_text: "0%", co_form: null },
      ],
    };
    for (const nonFta of ["VAT", "EXPORT"]) {
      const nonFtaSummary = summarizeHsTariffRegime(fixtureWithVatExport, nonFta);
      assert.equal(nonFtaSummary.selectedRegime, nonFta);
      assert.equal(nonFtaSummary.mfnVsFtaDeltaPct, null, `${nonFta} must not compute MFN savings delta`);
      assert.equal(nonFtaSummary.comparison.includes("tiết kiệm"), false);
    }

    // #545 TTHC drift audit on official codes 1.001193, 1.004602, 2.002043
    const birthAudit = auditProcedureLegalBasisDrift(EXCEL_TTHC_FIXTURES["1.001193"]);
    assert.equal(birthAudit.hasDriftAlert, false);
    assert.equal(birthAudit.driftCount, 0);
    assert.ok(birthAudit.verifiedSourceUrl.startsWith("https://dichvucong.gov.vn/"));

    const travelAudit = auditProcedureLegalBasisDrift(EXCEL_TTHC_FIXTURES["1.004602"]);
    assert.equal(travelAudit.hasDriftAlert, false);

    const jscAudit = auditProcedureLegalBasisDrift(EXCEL_TTHC_FIXTURES["2.002043"]);
    assert.equal(jscAudit.hasDriftAlert, true);
    assert.equal(jscAudit.driftCount, 1);
    assert.equal(jscAudit.expiredCount, 1);
    assert.deepEqual(jscAudit.driftedDocNumbers, ["01/2021/NĐ-CP"]);
    assert.ok(jscAudit.driftDetails.includes("01/2021/NĐ-CP"));
    assert.ok(jscAudit.driftDetails.includes("Hết hiệu lực"));
    assert.ok(jscAudit.driftDetails.includes("168/2025/NĐ-CP"));

    // Degraded detection & secret redaction
    assert.equal(isDegradedOrNoStoreResponse({ degraded: true }, {}), true);
    assert.equal(isDegradedOrNoStoreResponse({}, { "cache-control": "no-store, max-age=0" }), true);
    assert.equal(isDegradedOrNoStoreResponse({ degraded: false }, { "cache-control": "private" }), false);
    const redacted = sanitizeSecrets("Bearer tok123 dos_sk_mock_abc123456789 whsec_abc123456", ["tok123"]);
    assert.equal(redacted.includes("tok123"), false);
    assert.equal(redacted.includes("dos_sk_mock_abc123456789"), false);
    assert.equal(redacted.includes("whsec_abc123456"), false);
  });

  it("executes chiTietMaHs, chiTietThuTucHanhChinh, and degraded warnings over loopback HTTP with Asia/Ho_Chi_Minh default date", async () => {
    const seenUrls = [];
    const srv = await startLoopbackServer((req, res) => {
      seenUrls.push(req.url);
      if (req.url.startsWith("/v1/law/hs-codes/09012110")) {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify(EXCEL_HS_FIXTURES["09012110"]));
        return;
      }
      if (req.url.startsWith("/v1/law/procedures/2.002043")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ...EXCEL_TTHC_FIXTURES["2.002043"], degraded: true }));
        return;
      }
      if (req.url.startsWith("/v1/law/hs-codes?")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ items: [EXCEL_HS_FIXTURES["09012110"]] }));
        return;
      }
      if (req.url.startsWith("/v1/law/procedures?")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ items: [EXCEL_TTHC_FIXTURES["1.001193"]] }));
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: "NOT_FOUND" } }));
    });

    try {
      const apiKey = "loopback-excel-592-key";
      const hsRes = await chiTietMaHs({
        hsCode: "0901.21.10",
        regime: "ATIGA",
        apiKey,
        baseUrl: srv.baseUrl,
      });
      assert.equal(hsRes.ok, true);
      assert.equal(hsRes.degraded, true);
      assert.equal(hsRes.selectedRegime, "ATIGA");
      assert.equal(hsRes.selectedRatePct, 5);
      assert.equal(hsRes.selectedCoForm, "Form D");
      assert.equal(hsRes.mfnVsFtaDeltaPct, 25);
      assert.ok(hsRes.statusVi.includes("ATIGA: 5%"));
      assert.ok(hsRes.notes.includes("Form D"));
      assert.ok(hsRes.notes.includes(DEGRADED_RESPONSE_WARNING));
      assert.match(seenUrls[0], /as_of=\d{4}-\d{2}-\d{2}/, "Omitted asOf must default to YYYY-MM-DD");

      const tthcRes = await chiTietThuTucHanhChinh({
        codeOrSlug: "2.002043",
        apiKey,
        baseUrl: srv.baseUrl,
      });
      assert.equal(tthcRes.ok, true);
      assert.equal(tthcRes.degraded, true);
      assert.equal(tthcRes.hasDriftAlert, true);
      assert.equal(tthcRes.expiredCount, 1);
      assert.ok(tthcRes.notes.includes("01/2021/NĐ-CP"));
      assert.ok(tthcRes.notes.includes("168/2025/NĐ-CP"));
      assert.ok(tthcRes.notes.includes(DEGRADED_RESPONSE_WARNING));
      assert.equal(tthcRes.legalBases[1].effectivenessStatus, "expired");
      assert.match(seenUrls[1], /as_of_date=\d{4}-\d{2}-\d{2}/, "Omitted asOfDate must default to YYYY-MM-DD");

      // Search endpoints stay healthy
      const hsSearch = await traCuuMaHs({ query: "cà phê", apiKey, baseUrl: srv.baseUrl });
      assert.equal(hsSearch.ok, true);
      assert.equal(hsSearch.degraded, false);

      const tthcSearch = await traCuuThuTucHanhChinh({ query: "khai sinh", apiKey, baseUrl: srv.baseUrl });
      assert.equal(tthcSearch.ok, true);
      assert.equal(tthcSearch.procedureCode, "1.001193");
    } finally {
      await srv.close();
    }
  });

  it("supports schema-conformant HS/FTA & TTHC payloads (with headers & requestedRegime/table regime) in write_pre_fetched across core and zero-URL .osts", async () => {
    // Strict OpenAPI HsCodeDetail has NO top-level `regime` field; regime comes from wrapper `requestedRegime` or table column `Biểu thuế`.
    const schemaConformantHsDetail = { ...EXCEL_HS_FIXTURES["09012110"] };
    assert.equal("regime" in schemaConformantHsDetail, false);

    const preFetchedPayload = [
      {
        statusCode: 200,
        headers: { "Cache-Control": "no-store, private" },
        body: schemaConformantHsDetail,
        requestedRegime: "ATIGA",
      },
      {
        statusCode: 200,
        headers: {},
        body: {
          hs_code: "09012110",
          regime: "EVFTA",
          co_form: "EUR.1 / REX",
          as_of: "2026-01-01",
          total_tax_vnd: 25500000,
          landed_cost_vnd: 280500000,
          source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
        },
      },
      {
        statusCode: 200,
        headers: { "cache-control": "no-store" },
        body: EXCEL_TTHC_FIXTURES["2.002043"],
      },
      {
        ...EXCEL_TTHC_FIXTURES["1.001193"],
        source_url: "https://evil.example.com/spoofed-dvcqg",
      },
    ];

    // 1. Core formatPreFetchedBatchRows respects requestedRegime + Cache-Control: no-store headers
    const coreRows = formatPreFetchedBatchRows(preFetchedPayload, 4);
    assert.equal(coreRows.length, 4);
    assert.ok(coreRows[0].statusVi.includes("ATIGA: 5%"));
    assert.ok(coreRows[0].statusVi.includes("Form D"));
    assert.ok(coreRows[0].notes.includes(DEGRADED_RESPONSE_WARNING));
    assert.ok(coreRows[1].statusVi.includes("EVFTA"));
    assert.ok(coreRows[1].notes.includes("280500000"));
    assert.ok(coreRows[2].statusVi.includes("CẢNH BÁO BIẾN ĐỘNG"));
    assert.ok(coreRows[2].notes.includes("168/2025/NĐ-CP"));
    assert.ok(coreRows[2].notes.includes(DEGRADED_RESPONSE_WARNING));
    assert.equal(
      coreRows[2].officialUrl,
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043"
    );
    assert.equal(coreRows[3].officialUrl, "", "Spoofed non-DVCQG URL must be stripped");

    // 2. .osts write_pre_fetched in zero-URL sandbox reads table `Biểu thuế` column AND wrapper headers with zero fetch() calls
    let fetchCalled = false;
    const ostsSandbox = createExcelOstsSandbox(async () => {
      fetchCalled = true;
      throw new Error("write_pre_fetched must never call fetch()");
    });
    const wb = makeMockExcelWorkbook(
      ["Mã tra cứu", "Biểu thuế"],
      [
        ["09012110", "ATIGA"],
        ["09012110", "EVFTA"],
        ["2.002043", ""],
        ["1.001193", ""],
      ]
    );
    // Row 0 intentionally omits requestedRegime so .osts must fall back to the table's "Biểu thuế" column ("ATIGA")
    const ostsPreFetched = [
      { statusCode: 200, headers: { "Cache-Control": "no-store" }, body: schemaConformantHsDetail },
      preFetchedPayload[1],
      preFetchedPayload[2],
      preFetchedPayload[3],
    ];
    const ostsRes = await ostsSandbox.main(
      wb.workbook,
      "",
      "write_pre_fetched",
      "",
      "",
      "",
      3,
      "",
      "TableAudit",
      JSON.stringify(ostsPreFetched)
    );
    assert.equal(fetchCalled, false);
    assert.equal(ostsRes.ok, true);
    assert.equal(ostsRes.processedRows, 4);
    assert.ok(wb.grid[1][3].includes("ATIGA: 5%"));
    assert.ok(wb.grid[1][6].includes("degraded"));
    assert.ok(wb.grid[2][3].includes("EVFTA"));
    assert.ok(wb.grid[3][3].includes("CẢNH BÁO BIẾN ĐỘNG"));
    assert.ok(wb.grid[3][6].includes("168/2025/NĐ-CP"));
    assert.ok(wb.grid[3][6].includes("degraded"));
    assert.equal(wb.grid[4][5], "");
  });

  it("executes .osts hs_detail and procedure_detail directly with MFN vs FTA + #545 drift + degraded warning", async () => {
    const ostsSandbox = createExcelOstsSandbox(async (url) => {
      if (url.includes("/hs-codes/09012110")) {
        return {
          status: 200,
          headers: new Map([["cache-control", "no-store"]]),
          text: async () => JSON.stringify(EXCEL_HS_FIXTURES["09012110"]),
        };
      }
      if (url.includes("/procedures/2.002043")) {
        return {
          status: 200,
          headers: new Map(),
          text: async () => JSON.stringify({ ...EXCEL_TTHC_FIXTURES["2.002043"], degraded: true }),
        };
      }
      return { status: 404, headers: new Map(), text: async () => "{}" };
    });

    const wb = makeMockExcelWorkbook(["Input"], [["0901.21.10"]]);
    const hsDetailRes = await ostsSandbox.main(
      wb.workbook,
      "runtime-osts-key",
      "hs_detail",
      "0901.21.10",
      "",
      "ATIGA"
    );
    assert.equal(hsDetailRes.ok, true);
    assert.ok(hsDetailRes.statusVi.includes("ATIGA: 5%"));
    assert.ok(hsDetailRes.statusVi.includes("C/O Form D"));
    assert.ok(hsDetailRes.message.includes("degraded"));

    const tthcDetailRes = await ostsSandbox.main(
      wb.workbook,
      "runtime-osts-key",
      "procedure_detail",
      "2.002043",
      ""
    );
    assert.equal(tthcDetailRes.ok, true);
    assert.ok(tthcDetailRes.statusVi.includes("CẢNH BÁO BIẾN ĐỘNG"));
    assert.ok(tthcDetailRes.message.includes("01/2021/NĐ-CP"));
    assert.ok(tthcDetailRes.message.includes("168/2025/NĐ-CP"));
    assert.ok(tthcDetailRes.officialUrl.startsWith("https://dichvucong.gov.vn/"));
  });

  it("validates Power Automate flow template, bilingual READMEs, EN/VI disclaimers, and #545 hygiene", () => {
    const flowPath = join(EXCEL_DIR, "power-automate-hs-tthc-flow.example.json");
    assert.ok(existsSync(flowPath), "Missing Power Automate HS/TTHC flow template");
    const flowRaw = readFileSync(flowPath, "utf8");
    const flow = JSON.parse(flowRaw);
    assert.equal(flow.apiBaseUrl, "https://api.dos.ai/v1/law");
    assert.equal(flow.dvcqgOrigin, "https://dichvucong.gov.vn/");
    assert.equal(flow.defaultTimeZone, "Asia/Ho_Chi_Minh");
    assert.equal(flow.security.httpActionSecureInputs, true);
    assert.equal(flow.security.officeScriptAction, "write_pre_fetched");
    assert.ok(flow.disclaimer.en.includes(NON_ADVICE_DISCLAIMER));
    assert.ok(flow.disclaimer.vi.includes(EXCEL_DISCLAIMER_VI));

    // Verify Power Automate expressions are valid (no SQL nullif(), no null exchange_rate_vnd, empty-string date fallback, runAfter on Append)
    assert.equal(/\bnullif\s*\(/i.test(flowRaw), false, "Power Automate has no nullif() function");
    assert.equal(
      /"exchange_rate_vnd"\s*:\s*[^"]*null\b/i.test(flowRaw),
      false,
      "Must omit exchange_rate_vnd instead of sending null"
    );
    const loopStep = flow.steps.find((s) => s.id === "For_Each_Row_Call_DOS_Law_API");
    assert.ok(loopStep && Array.isArray(loopStep.actions));
    const dateAction = loopStep.actions.find((a) => a.id === "Resolve_Default_Vietnam_Date");
    assert.ok(dateAction && dateAction.inputs.includes("if(empty(trim(coalesce("));
    const appendAction = loopStep.actions.find((a) => a.id === "Append_Row_Result");
    assert.ok(appendAction && appendAction.runAfter);
    for (const httpId of [
      "HTTP_Get_HS_Tariff_Detail",
      "HTTP_Calculate_HS_Landed_Cost",
      "HTTP_Get_DVCQG_Procedure_Drift",
    ]) {
      assert.deepEqual(appendAction.runAfter[httpId], [
        "Succeeded",
        "Failed",
        "Skipped",
        "TimedOut",
      ]);
    }

    // Check all files under both starters for hygiene, #545 parity, and zero obsolete codes
    const allStarterFiles = [
      join(GS_DIR, "Code.gs"),
      join(GS_DIR, "sheets-core.mjs"),
      join(GS_DIR, "README.md"),
      join(GS_DIR, "README.vi.md"),
      join(EXCEL_DIR, "dos-law-excel-core.mjs"),
      join(EXCEL_DIR, "dos-law-excel.osts"),
      join(EXCEL_DIR, "power-automate-hs-tthc-flow.example.json"),
      join(EXCEL_DIR, "README.md"),
      join(EXCEL_DIR, "README.vi.md"),
    ];
    for (const filePath of allStarterFiles) {
      const content = readFileSync(filePath, "utf8");
      assert.equal(RETIRED_HOST_RE.test(content), false, `${filePath} must not reference retired host`);
      assert.equal(
        OBSOLETE_TTHC_CODE_RE.test(content),
        false,
        `${filePath} must not contain obsolete TTHC codes`
      );
      assert.equal(
        HARDCODED_REAL_SECRET_RE.test(content),
        false,
        `${filePath} must not contain hardcoded secrets`
      );
    }

    // Verify #545 parity across both fixture sets
    for (const [label, fixtures] of [
      ["google-sheets/sheets-core.mjs", SHEETS_TTHC_FIXTURES],
      ["excel-office-scripts/dos-law-excel-core.mjs", EXCEL_TTHC_FIXTURES],
    ]) {
      assert.equal(fixtures["1.001193"].name, "Đăng ký khai sinh", `${label} 1.001193 mismatch`);
      assert.equal(
        fixtures["1.004602"].name,
        "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
        `${label} 1.004602 mismatch`
      );
      const decree = fixtures["2.002043"].legal_bases.find((lb) => lb.doc_number === "01/2021/NĐ-CP");
      assert.ok(decree, `${label} missing 01/2021/NĐ-CP`);
      assert.equal(decree.effectiveness_status, "expired");
      assert.equal(decree.drift_alert, true);
      assert.equal(decree.drift_severity, "expired");
      assert.match(decree.drift_message, /168\/2025\/NĐ-CP/);
    }

    // Verify bilingual READMEs cover all new formulas/helpers, official codes, and EN/VI disclaimers
    for (const readmePath of [join(GS_DIR, "README.md"), join(GS_DIR, "README.vi.md")]) {
      const text = readFileSync(readmePath, "utf8");
      for (const marker of [
        "DOS_LAW_HS_TARIFF",
        "DOS_LAW_HS_SEARCH",
        "DOS_LAW_TTHC",
        "DOS_LAW_TTHC_SEARCH",
        "1.001193",
        "1.004602",
        "2.002043",
        "01/2021/NĐ-CP",
        "168/2025/NĐ-CP",
        "Asia/Ho_Chi_Minh",
        "no-store",
        "https://api.dos.ai/v1/law",
        "https://dichvucong.gov.vn/",
        NON_ADVICE_DISCLAIMER_EN,
        NON_ADVICE_DISCLAIMER_VI,
      ]) {
        assert.ok(text.includes(marker), `${readmePath} missing required marker: ${marker}`);
      }
    }

    for (const readmePath of [join(EXCEL_DIR, "README.md"), join(EXCEL_DIR, "README.vi.md")]) {
      const text = readFileSync(readmePath, "utf8");
      for (const marker of [
        "power-automate-hs-tthc-flow.example.json",
        "write_pre_fetched",
        "Secure Inputs",
        "1.001193",
        "1.004602",
        "2.002043",
        "01/2021/NĐ-CP",
        "168/2025/NĐ-CP",
        "Asia/Ho_Chi_Minh",
        "no-store",
        "https://api.dos.ai/v1/law",
        "https://dichvucong.gov.vn/",
        NON_ADVICE_DISCLAIMER,
        EXCEL_DISCLAIMER_VI,
      ]) {
        assert.ok(text.includes(marker), `${readmePath} missing required marker: ${marker}`);
      }
    }

    // Verify sanitizeDvcqgSourceUrl parity
    assert.equal(
      sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"
    );
    assert.equal(sanitizeDvcqgSourceUrl("https://evil.example/dichvucong.gov.vn"), "");
  });
});
