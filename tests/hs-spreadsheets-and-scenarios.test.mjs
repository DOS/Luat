import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  buildHsTariffCalculatePayload,
  chiTietMaHs,
  HS_TARIFF_CURRENCIES,
  HS_TARIFF_REGIMES,
  lookupHsTariffBatch,
  NON_ADVICE_DISCLAIMER,
  normalizeHsCodeInput,
  tinhThueNhapKhauHs,
  traCuuMaHs,
} from "../examples/excel-office-scripts/dos-law-excel-core.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const POSTMAN_PATH = join(REPO_ROOT, "collections/postman/law-dos-ai-v1.postman_collection.json");
const INSOMNIA_PATH = join(REPO_ROOT, "collections/insomnia/law-dos-ai-v1.insomnia.json");
const BRUNO_SCENARIO_6_DIR = join(
  REPO_ROOT,
  "collections/bruno/scenarios/06-import-export-hs-fta-tariff"
);
const GS_DIR = join(REPO_ROOT, "examples/google-sheets");
const EXCEL_DIR = join(REPO_ROOT, "examples/excel-office-scripts");

const DISCLAIMER_TEXT = "Not legal advice, not tax advice, and not professional advice";
const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const HARDCODED_SECRET_RE = /dos_sk_[A-Za-z0-9]{16,}/;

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

function createGoogleSheetsSandbox(fetchImpl) {
  const code = readFileSync(join(GS_DIR, "Code.gs"), "utf8");
  const cacheStore = new Map();
  const propsStore = new Map([["DOS_API_KEY", "test-sheets-runtime-key"]]);
  const fetchCalls = [];

  const sandbox = vm.createContext({
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => propsStore.get(k) ?? null,
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => cacheStore.set(k, v),
      }),
    },
    Session: {
      getScriptTimeZone: () => "Asia/Ho_Chi_Minh",
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: "sha256" },
      Charset: { UTF_8: "utf8" },
      computeDigest: (_alg, raw) => {
        const buf = createHash("sha256").update(String(raw)).digest();
        return Array.from(buf);
      },
      formatDate: (dt) => {
        const y = dt.getUTCFullYear();
        const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
        const d = String(dt.getUTCDate()).padStart(2, "0");
        return `${y}-${m}-${d}`;
      },
    },
    Logger: { log: () => {} },
    UrlFetchApp: {
      fetch: (url, options) => {
        fetchCalls.push({
          url,
          method: String(options?.method || "get").toUpperCase(),
          headers: options?.headers || {},
          body: options?.payload ? JSON.parse(options.payload) : null,
        });
        return fetchImpl(url, options);
      },
    },
    encodeURIComponent,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Date,
    Math,
    RegExp,
    Error,
  });

  vm.runInContext(code, sandbox);
  return { sandbox, fetchCalls, cacheStore };
}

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
    getValues: () => {
      const out = [];
      for (let r = 0; r < rCount; r += 1) {
        const row = [];
        for (let c = 0; c < cCount; c += 1) {
          const v = grid[r0 + r]?.[c0 + c];
          row.push(v === undefined ? "" : v);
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
    getName: () => "TableHS",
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
    getName: () => "HS_Tariffs",
    getTables: () => [table],
    getTable: (name) => (name === "TableHS" ? table : undefined),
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
    getWorksheet: (name) => (name === "HS_Tariffs" ? sheet : undefined),
    getTable: (name) => (name === "TableHS" ? table : undefined),
    getActiveCell: () => ({
      getRowIndex: () => activeCellRow,
      getColumnIndex: () => activeCellCol,
      getText: () => String(grid[activeCellRow]?.[activeCellCol] ?? ""),
      getWorksheet: () => sheet,
    }),
  };

  return { workbook, grid };
}

describe("Scenario 6 — Import/Export HS Code & FTA Tariff Comparison across Postman, Insomnia & Bruno", () => {
  it("generates all 4 sequential HS/FTA workflow steps across Postman, Insomnia, and Bruno with disclaimer", () => {
    const postman = JSON.parse(readFileSync(POSTMAN_PATH, "utf8"));
    const pmScenarios = postman.item.find((f) => f.name === "Scenarios");
    assert.ok(pmScenarios, "Postman missing Scenarios folder");
    assert.equal(pmScenarios.item.length, 6);
    const pmS6 = pmScenarios.item[5];
    assert.ok(pmS6.name.includes("Import/Export HS Code & FTA Tariff Comparison"));
    assert.ok(pmS6.description.includes(DISCLAIMER_TEXT));
    assert.equal(pmS6.item.length, 4);

    assert.equal(pmS6.item[0].request.method, "GET");
    assert.ok(pmS6.item[0].request.url.raw.startsWith("{{base_url}}/hs-codes"));
    assert.equal(pmS6.item[1].request.method, "GET");
    assert.ok(pmS6.item[1].request.url.raw.startsWith("{{base_url}}/hs-codes/:code"));
    assert.equal(pmS6.item[2].request.method, "POST");
    assert.equal(pmS6.item[2].request.url.raw, "{{base_url}}/hs-codes/calculate");
    const calcBody = JSON.parse(pmS6.item[2].request.body.raw);
    assert.deepEqual(calcBody, {
      hs_code: "09012110",
      cif_value: 10000,
      currency: "USD",
      exchange_rate_vnd: 25500,
      regime: "EVFTA",
      as_of: "2026-01-01",
    });
    assert.equal(pmS6.item[3].request.method, "POST");
    assert.equal(pmS6.item[3].request.url.raw, "{{base_url}}/citations/verify");
    const verifyBody = JSON.parse(pmS6.item[3].request.body.raw);
    assert.equal(verifyBody.cited_doc_number, "26/2023/NĐ-CP");

    const insomnia = JSON.parse(readFileSync(INSOMNIA_PATH, "utf8"));
    const insS6Group = insomnia.resources.find(
      (r) => r._type === "request_group" && r.name === pmS6.name
    );
    assert.ok(insS6Group, "Insomnia missing Scenario 6 group");
    const insS6Reqs = insomnia.resources
      .filter((r) => r._type === "request" && r.parentId === insS6Group._id)
      .sort((a, b) => a.metaSortKey - b.metaSortKey);
    assert.equal(insS6Reqs.length, 4);
    assert.equal(insS6Reqs[0].url, "{{ _.base_url }}/hs-codes");
    assert.equal(insS6Reqs[1].url, "{{ _.base_url }}/hs-codes/:code");
    assert.equal(insS6Reqs[2].url, "{{ _.base_url }}/hs-codes/calculate");
    assert.equal(insS6Reqs[3].url, "{{ _.base_url }}/citations/verify");

    for (const fileName of [
      "folder.bru",
      "01-search-hs-codes.bru",
      "02-get-hs-code-detail.bru",
      "03-calculate-hs-tariff.bru",
      "04-verify-tariff-decree-citation.bru",
    ]) {
      const fullPath = join(BRUNO_SCENARIO_6_DIR, fileName);
      assert.ok(existsSync(fullPath), `Missing Bruno Scenario 6 file: ${fileName}`);
      const content = readFileSync(fullPath, "utf8");
      assert.equal(RETIRED_HOST_RE.test(content), false);
      assert.equal(HARDCODED_SECRET_RE.test(content), false);
    }
    const bruCalc = readFileSync(join(BRUNO_SCENARIO_6_DIR, "03-calculate-hs-tariff.bru"), "utf8");
    assert.ok(bruCalc.includes(DISCLAIMER_TEXT));
  });
});

describe("Google Sheets HS/FTA tariff formulas & guards (examples/google-sheets/Code.gs)", () => {
  it("validates normalizeHsCodeInput strictly for 2/4/6/8 digits and rejects malformed/injection inputs", () => {
    const { sandbox } = createGoogleSheetsSandbox(() => {
      throw new Error("Should not fetch during normalization");
    });

    assert.deepEqual({ ...sandbox.normalizeHsCodeInput("09") }, { ok: true, value: "09" });
    assert.deepEqual({ ...sandbox.normalizeHsCodeInput("0901") }, { ok: true, value: "0901" });
    assert.deepEqual({ ...sandbox.normalizeHsCodeInput("0901.21") }, { ok: true, value: "090121" });
    assert.deepEqual({ ...sandbox.normalizeHsCodeInput("0901.21.10") }, { ok: true, value: "09012110" });
    assert.deepEqual({ ...sandbox.normalizeHsCodeInput(" 0901 21 10 ") }, { ok: true, value: "09012110" });

    for (const bad of [
      "",
      "   ",
      "9012110",
      "090",
      "901.9",
      "902.1",
      901.9,
      "0901211099",
      "0901AB10",
      "../etc",
      "=09012110",
    ]) {
      const res = sandbox.normalizeHsCodeInput(bad);
      assert.equal(res.ok, false, `Expected normalizeHsCodeInput(${JSON.stringify(bad)}) to fail`);
    }
  });

  it("executes DOS_LAW_HS_SEARCH, DOS_LAW_HS_DETAIL, and DOS_LAW_HS_CALCULATE with mock HTTP & USD guard", () => {
    const { sandbox, fetchCalls } = createGoogleSheetsSandbox((url, options) => {
      if (url.includes("/hs-codes/calculate") && options.method === "post") {
        return {
          getResponseCode: () => 200,
          getAllHeaders: () => ({}),
          getContentText: () =>
            JSON.stringify({
              hs_code: "09012110",
              code_formatted: "0901.21.10",
              description_vi: "Cà phê rang chưa khử caffein",
              regime: "EVFTA",
              co_form: "EUR.1 / REX",
              as_of: "2026-01-01",
              cif_value: 10000,
              currency: "USD",
              exchange_rate_vnd: 25500,
              cif_value_vnd: 255000000,
              import_duty_rate_pct: 0,
              import_duty_rate_text: "0%",
              import_duty_vnd: 0,
              sct_rate_pct: 0,
              sct_vnd: 0,
              vat_rate_pct: 10,
              vat_rate_text: "10%",
              vat_vnd: 25500000,
              total_tax_vnd: 25500000,
              landed_cost_vnd: 280500000,
              source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
              notes: "Ưu đãi EVFTA cần C/O hợp lệ",
            }),
        };
      }
      if (url.includes("/hs-codes/09012110")) {
        return {
          getResponseCode: () => 200,
          getAllHeaders: () => ({}),
          getContentText: () =>
            JSON.stringify({
              code: "09012110",
              code_formatted: "0901.21.10",
              description_vi: "Cà phê rang chưa khử caffein",
              unit_vi: "kg",
              mfn_rate_pct: 30,
              mfn_rate_text: "30%",
              best_fta_regime: "EVFTA",
              best_fta_rate_pct: 0,
              best_fta_rate_text: "0%",
              best_fta_co_form: "EUR.1",
              source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
              as_of: "2026-01-01",
              rates: [
                {
                  regime: "MFN",
                  rate_pct: 30,
                  rate_text: "30%",
                  co_form: null,
                  source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
                  valid_range: ["2023-07-15", null],
                },
                {
                  regime: "EVFTA",
                  rate_pct: 0,
                  rate_text: "0%",
                  co_form: "EUR.1",
                  source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
                  valid_range: ["2026-01-01", null],
                },
              ],
            }),
        };
      }
      return {
        getResponseCode: () => 200,
        getAllHeaders: () => ({}),
        getContentText: () =>
          JSON.stringify({
            items: [
              {
                code: "09012110",
                code_formatted: "0901.21.10",
                description_vi: "=HYPERLINK(\"https://evil.example\") Cà phê rang",
                unit_vi: "kg",
                mfn_rate_pct: 30,
                mfn_rate_text: "30%",
                best_fta_regime: "EVFTA",
                best_fta_rate_pct: 0,
                best_fta_rate_text: "0%",
                best_fta_co_form: "EUR.1",
                source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
              },
            ],
            total: 1,
            page: 1,
            limit: 10,
            as_of: "2026-01-01",
          }),
      };
    });

    // 1. Search escapes formula injection and targets https://api.dos.ai/v1/law/hs-codes
    const searchRows = sandbox.DOS_LAW_HS_SEARCH("cà phê", "09", "EVFTA", "2026-01-01", 10);
    assert.ok(Array.isArray(searchRows));
    assert.equal(searchRows.length, 2);
    assert.equal(searchRows[1][0], "09012110");
    assert.equal(searchRows[1][2].startsWith("'=HYPERLINK"), true);
    assert.ok(fetchCalls[0].url.startsWith("https://api.dos.ai/v1/law/hs-codes?"));

    // 2. Detail normalizes dotted HS code and includes non-advice disclaimer
    const detailRows = sandbox.DOS_LAW_HS_DETAIL("0901.21.10", "", "2026-01-01");
    assert.ok(Array.isArray(detailRows));
    assert.ok(detailRows.some((r) => r[0] === "EVFTA" && r[1] === "0%"));
    assert.ok(detailRows.some((r) => String(r[1]).includes(DISCLAIMER_TEXT)));

    // 3. USD missing exchange_rate_vnd is rejected BEFORE making any HTTP request
    const callsBefore = fetchCalls.length;
    const missingRateErr = sandbox.DOS_LAW_HS_CALCULATE(
      "09012110",
      10000,
      "USD",
      "",
      "EVFTA",
      "2026-01-01"
    );
    assert.equal(typeof missingRateErr, "string");
    assert.ok(missingRateErr.includes("exchange_rate_vnd"));
    assert.equal(fetchCalls.length, callsBefore, "Must not call HTTP when USD lacks exchange_rate_vnd");

    // 3b. Reject locale-ambiguous text separators ("10.000", "25.500") before HTTP
    const badCifText = sandbox.DOS_LAW_HS_CALCULATE("09012110", "10.000", "VND", "", "MFN", "2026-01-01");
    assert.equal(typeof badCifText, "string");
    assert.ok(badCifText.includes("10.000"));
    const badRateText = sandbox.DOS_LAW_HS_CALCULATE("09012110", 10000, "USD", "25.500", "EVFTA", "2026-01-01");
    assert.equal(typeof badRateText, "string");
    assert.ok(badRateText.includes("25.500"));
    const blankCurrWithRate = sandbox.DOS_LAW_HS_CALCULATE("09012110", 10000, "", 25500, "EVFTA", "2026-01-01");
    assert.equal(typeof blankCurrWithRate, "string");
    assert.ok(blankCurrWithRate.includes("currency"));
    assert.equal(fetchCalls.length, callsBefore);

    // 4. Valid USD calculate call returns numeric landed cost breakdown (SUM-compatible) + disclaimer
    const calcRows = sandbox.DOS_LAW_HS_CALCULATE(
      "0901.21.10",
      10000,
      "USD",
      25500,
      "EVFTA",
      "2026-01-01"
    );
    assert.ok(Array.isArray(calcRows));
    assert.ok(calcRows.some((r) => r[0].includes("Landed Cost") && r[1] === 280500000));
    assert.ok(calcRows.some((r) => String(r[1]).includes(DISCLAIMER_TEXT)));
    const lastCall = fetchCalls[fetchCalls.length - 1];
    assert.equal(lastCall.method, "POST");
    assert.equal(lastCall.url, "https://api.dos.ai/v1/law/hs-codes/calculate");
    assert.equal(lastCall.body.hs_code, "09012110");
    assert.equal(lastCall.body.exchange_rate_vnd, 25500);
  });

  it("includes non-advice disclaimer and zero retired-host/secret leaks in Google Sheets docs & Code.gs", () => {
    for (const fileName of ["Code.gs", "README.md", "README.vi.md"]) {
      const text = readFileSync(join(GS_DIR, fileName), "utf8");
      assert.ok(text.includes(DISCLAIMER_TEXT), `${fileName} missing non-advice disclaimer`);
      assert.equal(RETIRED_HOST_RE.test(text), false, `${fileName} references retired law.dos.ai`);
      assert.equal(HARDCODED_SECRET_RE.test(text), false, `${fileName} contains hardcoded secret`);
    }
  });
});

describe("Excel Office Scripts HS/FTA tariff core & .osts execution", () => {
  it("validates HS normalization, 21 regimes, and USD exchange_rate_vnd rejection in dos-law-excel-core.mjs", () => {
    assert.equal(HS_TARIFF_REGIMES.length, 21);
    assert.deepEqual([...HS_TARIFF_CURRENCIES], ["VND", "USD"]);
    assert.ok(NON_ADVICE_DISCLAIMER.includes(DISCLAIMER_TEXT));

    assert.deepEqual(normalizeHsCodeInput("0901.21.10"), { ok: true, value: "09012110" });
    assert.equal(normalizeHsCodeInput("9012110").ok, false);
    assert.equal(normalizeHsCodeInput("901.9").ok, false);
    assert.equal(normalizeHsCodeInput("902.1").ok, false);
    assert.equal(normalizeHsCodeInput(901.9).ok, false);
    assert.equal(normalizeHsCodeInput("../09012110").ok, false);

    const blankCurrencyWithRate = buildHsTariffCalculatePayload({
      hsCode: "09012110",
      cifValue: 10000,
      currency: "",
      exchangeRateVnd: 25500,
      regime: "EVFTA",
    });
    assert.equal(blankCurrencyWithRate.ok, false);
    assert.ok(blankCurrencyWithRate.message.includes("currency"));

    const usdMissingRate = buildHsTariffCalculatePayload({
      hsCode: "09012110",
      cifValue: 10000,
      currency: "USD",
      regime: "EVFTA",
    });
    assert.equal(usdMissingRate.ok, false);
    assert.ok(usdMissingRate.message.includes("exchange_rate_vnd"));

    const usdValid = buildHsTariffCalculatePayload({
      hsCode: "0901.21.10",
      cifValue: 10000,
      currency: "usd",
      exchangeRateVnd: 25500,
      regime: "evfta",
      asOf: "2026-01-01",
    });
    assert.equal(usdValid.ok, true);
    assert.deepEqual(usdValid.payload, {
      hs_code: "09012110",
      cif_value: 10000,
      currency: "USD",
      exchange_rate_vnd: 25500,
      regime: "EVFTA",
      as_of: "2026-01-01",
    });

    const vndValid = buildHsTariffCalculatePayload({
      hsCode: "09012110",
      cifValue: 255000000,
      currency: "VND",
      regime: "ATIGA",
    });
    assert.equal(vndValid.ok, true);
    assert.equal("exchange_rate_vnd" in vndValid.payload, false);

    // Reject locale-ambiguous text separators ("10.000", "10,000", "25.500") to prevent 1000x silent miscalculation
    for (const badCif of ["10.000", "10,000"]) {
      const res = buildHsTariffCalculatePayload({
        hsCode: "09012110",
        cifValue: badCif,
        currency: "VND",
        regime: "MFN",
      });
      assert.equal(res.ok, false, `Expected ambiguous cifValue=${badCif} to be rejected`);
    }
    const badRate = buildHsTariffCalculatePayload({
      hsCode: "09012110",
      cifValue: 10000,
      currency: "USD",
      exchangeRateVnd: "25.500",
      regime: "EVFTA",
    });
    assert.equal(badRate.ok, false);
  });

  it("executes traCuuMaHs, chiTietMaHs, tinhThueNhapKhauHs, and lookupHsTariffBatch over loopback HTTP", async () => {
    const requests = [];
    const srv = await startLoopbackServer((req, res, body) => {
      requests.push({ method: req.method, url: req.url, body });

      if (req.method === "GET" && req.url.startsWith("/v1/law/hs-codes?")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            items: [
              {
                code: "09012110",
                code_formatted: "0901.21.10",
                description_vi: "=CMD() Cà phê rang",
                unit_vi: "kg",
                mfn_rate_pct: 30,
                mfn_rate_text: "30%",
                best_fta_regime: "EVFTA",
                best_fta_rate_pct: 0,
                best_fta_rate_text: "0%",
                best_fta_co_form: "EUR.1",
                source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
              },
            ],
            total: 1,
            page: 1,
            limit: 10,
            as_of: "2026-01-01",
          })
        );
        return;
      }

      if (req.method === "GET" && req.url.startsWith("/v1/law/hs-codes/09012110")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: "09012110",
            code_formatted: "0901.21.10",
            description_vi: "Cà phê rang chưa khử caffein",
            mfn_rate_pct: 30,
            mfn_rate_text: "30%",
            best_fta_regime: "EVFTA",
            best_fta_rate_pct: 0,
            best_fta_rate_text: "0%",
            best_fta_co_form: "EUR.1",
            source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
            valid_range: ["2023-07-15", null],
            rates: [
              {
                regime: "EVFTA",
                rate_pct: 0,
                rate_text: "0%",
                co_form: "EUR.1",
                source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
                valid_range: ["2026-01-01", null],
              },
            ],
          })
        );
        return;
      }

      if (req.method === "POST" && req.url === "/v1/law/hs-codes/calculate") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            hs_code: body.hs_code,
            code_formatted: "0901.21.10",
            description_vi: "Cà phê rang chưa khử caffein",
            regime: body.regime,
            co_form: body.regime === "EVFTA" ? "EUR.1" : null,
            as_of: body.as_of || "2026-01-01",
            cif_value: body.cif_value,
            currency: body.currency,
            exchange_rate_vnd: body.exchange_rate_vnd ?? null,
            cif_value_vnd: 255000000,
            import_duty_rate_pct: body.regime === "EVFTA" ? 0 : 30,
            import_duty_rate_text: body.regime === "EVFTA" ? "0%" : "30%",
            import_duty_vnd: body.regime === "EVFTA" ? 0 : 76500000,
            sct_rate_pct: 0,
            sct_vnd: 0,
            vat_rate_pct: 10,
            vat_rate_text: "10%",
            vat_vnd: body.regime === "EVFTA" ? 25500000 : 33150000,
            total_tax_vnd: body.regime === "EVFTA" ? 25500000 : 109650000,
            landed_cost_vnd: body.regime === "EVFTA" ? 280500000 : 364650000,
            source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
            notes: "Ước tính thuế nhập khẩu",
          })
        );
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Unknown route" } }));
    });

    try {
      const apiKey = "local-loopback-hs-key";

      const searchRes = await traCuuMaHs({
        query: "cà phê",
        chapter: "09",
        asOf: "2026-01-01",
        apiKey,
        baseUrl: srv.baseUrl,
      });
      assert.equal(searchRes.ok, true);
      assert.equal(searchRes.hsCode, "09012110");
      assert.equal(searchRes.items[0].descriptionVi.startsWith("'=CMD()"), true);
      assert.ok(searchRes.disclaimer.includes(DISCLAIMER_TEXT));

      const detailRes = await chiTietMaHs({
        hsCode: "0901.21.10",
        asOf: "2026-01-01",
        apiKey,
        baseUrl: srv.baseUrl,
      });
      assert.equal(detailRes.ok, true);
      assert.equal(detailRes.bestFtaRegime, "EVFTA");
      assert.equal(detailRes.rates.length, 1);

      const calcRes = await tinhThueNhapKhauHs({
        hsCode: "09012110",
        cifValue: 10000,
        currency: "USD",
        exchangeRateVnd: 25500,
        regime: "EVFTA",
        asOf: "2026-01-01",
        apiKey,
        baseUrl: srv.baseUrl,
      });
      assert.equal(calcRes.ok, true);
      assert.equal(calcRes.landedCostVnd, 280500000);
      assert.ok(calcRes.summary.includes(DISCLAIMER_TEXT));

      // Omitting currency while supplying exchangeRateVnd must be rejected in both direct & batch callers
      const omittedCurrencyDirect = await tinhThueNhapKhauHs({
        hsCode: "09012110",
        cifValue: 10000,
        exchangeRateVnd: 25500,
        regime: "EVFTA",
        apiKey,
        baseUrl: srv.baseUrl,
      });
      assert.equal(omittedCurrencyDirect.ok, false);
      assert.ok(omittedCurrencyDirect.notes.includes("currency"));

      const batchRes = await lookupHsTariffBatch(
        [
          { query: "cà phê", chapter: "09" },
          { hsCode: "0901.21.10" },
          {
            hsCode: "09012110",
            cifValue: 10000,
            currency: "USD",
            exchangeRateVnd: 25500,
            regime: "EVFTA",
          },
          { hsCode: "09012110", cifValue: 10000, currency: "USD", regime: "EVFTA" },
          { hsCode: "09012110", cifValue: 10000, exchangeRateVnd: 25500, regime: "EVFTA" },
          {},
        ],
        { apiKey, defaultAsOfDate: "2026-01-01", baseUrl: srv.baseUrl }
      );
      assert.equal(batchRes.length, 6);
      assert.equal(batchRes[0].ok, true);
      assert.equal(batchRes[1].ok, true);
      assert.equal(batchRes[2].ok, true);
      assert.equal(batchRes[2].landedCostVnd, 280500000);
      assert.equal(batchRes[3].ok, false);
      assert.ok(batchRes[3].notes.includes("exchange_rate_vnd"));
      assert.equal(batchRes[4].ok, false);
      assert.ok(batchRes[4].notes.includes("currency"));
      assert.equal(batchRes[5].skipped, true);
    } finally {
      await srv.close();
    }
  });

  it("executes dos-law-excel.osts HS actions directly via stripTypeScriptTypes and checks disclaimer", async () => {
    const osts = readFileSync(join(EXCEL_DIR, "dos-law-excel.osts"), "utf8");
    const coreSrc = readFileSync(join(EXCEL_DIR, "dos-law-excel-core.mjs"), "utf8");
    for (const [label, text] of [
      ["dos-law-excel.osts", osts],
      ["dos-law-excel-core.mjs", coreSrc],
      ["README.md", readFileSync(join(EXCEL_DIR, "README.md"), "utf8")],
      ["README.vi.md", readFileSync(join(EXCEL_DIR, "README.vi.md"), "utf8")],
    ]) {
      assert.ok(text.includes(DISCLAIMER_TEXT), `${label} missing non-advice disclaimer`);
      assert.equal(RETIRED_HOST_RE.test(text), false, `${label} references retired law.dos.ai`);
      assert.equal(HARDCODED_SECRET_RE.test(text), false, `${label} contains hardcoded secret`);
    }

    const jsCode = stripTypeScriptTypes(osts, { mode: "strip" });
    const capturedBodies = [];
    const mockFetch = async (url, init) => {
      const method = String(init?.method || "GET").toUpperCase();
      if ((method === "GET" || method === "HEAD") && init?.body !== undefined) {
        throw new TypeError("Request with GET/HEAD method cannot have body");
      }
      if (url.endsWith("/hs-codes/calculate")) {
        const body = JSON.parse(init.body);
        capturedBodies.push(body);
        return {
          status: 200,
          headers: new Map(),
          text: async () =>
            JSON.stringify({
              hs_code: body.hs_code,
              code_formatted: "0901.21.10",
              description_vi: "Cà phê rang",
              regime: body.regime,
              co_form: "EUR.1",
              as_of: "2026-01-01",
              cif_value: body.cif_value,
              currency: body.currency,
              exchange_rate_vnd: body.exchange_rate_vnd ?? null,
              cif_value_vnd: 255000000,
              import_duty_rate_pct: 0,
              import_duty_rate_text: "0%",
              import_duty_vnd: 0,
              sct_rate_pct: 0,
              sct_vnd: 0,
              vat_rate_pct: 10,
              vat_rate_text: "10%",
              vat_vnd: 25500000,
              total_tax_vnd: 25500000,
              landed_cost_vnd: 280500000,
              source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
              notes: "OK",
            }),
        };
      }
      if (url.includes("/hs-codes/09012110")) {
        return {
          status: 200,
          headers: new Map(),
          text: async () =>
            JSON.stringify({
              code: "09012110",
              code_formatted: "0901.21.10",
              description_vi: "Cà phê rang",
              mfn_rate_text: "30%",
              best_fta_regime: "EVFTA",
              best_fta_rate_text: "0%",
              best_fta_co_form: "EUR.1",
              source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
              source_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=208001",
              valid_range: ["2023-07-15", null],
              rates: [],
            }),
        };
      }
      return {
        status: 200,
        headers: new Map(),
        text: async () =>
          JSON.stringify({
            items: [
              {
                code: "09012110",
                code_formatted: "0901.21.10",
                description_vi: "Cà phê rang",
                mfn_rate_text: "30%",
                best_fta_regime: "EVFTA",
                best_fta_rate_text: "0%",
                source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
              },
            ],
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

    // 1. Table where Mã HS is NOT column 0 ("STT" is col 0), numeric cells via getValues(),
    //    locale-ambiguous text separators ("10.000", "10,000", "25.500") rejected, and USD missing rate rejected.
    const wb = makeMockWorkbook(
      ["STT", "Mã HS", "CIF", "Tiền tệ", "Tỷ giá", "Biểu thuế"],
      [
        [10, "0901.21.10", 10000, "USD", 25500, "EVFTA"],
        [11, "09012110", "", "", "", ""],
        [12, "09012110", 10000, "USD", "", "EVFTA"],
        [13, "09012110", "10.000", "VND", "", "MFN"],
        [14, "09012110", "10,000", "VND", "", "MFN"],
        [15, "09012110", 10000, "USD", "25.500", "EVFTA"],
      ]
    );
    const batchRes = await sandbox.main(
      wb.workbook,
      "runtime-key-123",
      "hs_tariff_batch",
      "",
      "2026-01-01"
    );
    assert.equal(batchRes.action, "hs_tariff_batch");
    assert.equal(batchRes.processedRows, 6);
    assert.equal(batchRes.succeededRows, 2);
    assert.equal(batchRes.errorRows, 4);
    assert.ok(batchRes.message.includes(DISCLAIMER_TEXT));
    assert.ok(wb.grid[1][7].includes("EVFTA"));
    assert.ok(wb.grid[2][7].includes("MFN 30%"));
    assert.ok(wb.grid[3][10].includes("exchange_rate_vnd"));
    assert.ok(wb.grid[4][10].includes("10.000"));
    assert.ok(wb.grid[5][10].includes("10,000"));
    assert.ok(wb.grid[6][10].includes("25.500"));

    // 2. Single-item hs_search and hs_detail succeed against strict GET-no-body mockFetch
    const searchSingle = await sandbox.main(
      wb.workbook,
      "runtime-key-123",
      "hs_search",
      "cà phê",
      "2026-01-01"
    );
    assert.equal(searchSingle.ok, true);
    assert.ok(searchSingle.message.includes("0901.21.10"));

    const detailSingle = await sandbox.main(
      wb.workbook,
      "runtime-key-123",
      "hs_detail",
      "0901.21.10",
      "2026-01-01"
    );
    assert.equal(detailSingle.ok, true);
    assert.ok(detailSingle.message.includes("EVFTA"));

    // 2b. Single-item hs_calculate validates strict numbers and succeeds on valid pipe-delimited input
    const calcSingleOk = await sandbox.main(
      wb.workbook,
      "runtime-key-123",
      "hs_calculate",
      "09012110|10000|USD|25500|EVFTA",
      "2026-01-01"
    );
    assert.equal(calcSingleOk.ok, true);
    assert.ok(calcSingleOk.message.includes("280500000"));

    const calcSingleBad = await sandbox.main(
      wb.workbook,
      "runtime-key-123",
      "hs_calculate",
      "09012110|10.000|USD|25.500|EVFTA",
      "2026-01-01"
    );
    assert.equal(calcSingleBad.ok, false);
    assert.ok(calcSingleBad.message.includes("10.000"));

    const calcSingleBlankCurr = await sandbox.main(
      wb.workbook,
      "runtime-key-123",
      "hs_calculate",
      "09012110|10000||25500|EVFTA",
      "2026-01-01"
    );
    assert.equal(calcSingleBlankCurr.ok, false);
    assert.ok(calcSingleBlankCurr.message.includes("currency"));

    // 2d. Date in column 0 (["Ngày tra cứu", "Mã HS", "CIF"]) is resolved and sent as as_of
    const dateFirstWb = makeMockWorkbook(
      ["Ngày tra cứu", "Mã HS", "CIF"],
      [["2025-06-15", "09012110", 50000000]]
    );
    const dateFirstRes = await sandbox.main(
      dateFirstWb.workbook,
      "runtime-key-123",
      "hs_tariff_batch",
      "",
      ""
    );
    assert.equal(dateFirstRes.ok, true);
    assert.equal(capturedBodies[capturedBodies.length - 1].as_of, "2025-06-15");

    // 2e. CIF ($) header and cell formatted as "$10,000.00" (raw value 10000) infer USD and require exchange rate
    const dollarHeaderWb = makeMockWorkbook(
      ["Mã HS", "CIF ($)"],
      [["09012110", 10000]]
    );
    const dollarHeaderRes = await sandbox.main(
      dollarHeaderWb.workbook,
      "runtime-key-123",
      "hs_tariff_batch",
      "",
      "2026-01-01"
    );
    assert.equal(dollarHeaderRes.ok, false);
    assert.ok(dollarHeaderWb.grid[1][6].includes("exchange_rate_vnd"));

    // Simulate Excel formatted display text "$10,000.00" with raw numeric getValues() = 10000
    const formattedCellWb = makeMockWorkbook(["Mã HS", "CIF"], [["09012110", 10000]]);
    const origSheet = formattedCellWb.workbook.getActiveWorksheet();
    const origGetRangeByIndexes = origSheet.getRangeByIndexes;
    origSheet.getRangeByIndexes = (r0, c0, rc, cc) => {
      const rng = origGetRangeByIndexes(r0, c0, rc, cc);
      const origGetTexts = rng.getTexts;
      rng.getTexts = () =>
        origGetTexts().map((row, ri) =>
          row.map((val, ci) => (r0 + ri === 1 && c0 + ci === 1 ? "$10,000.00" : val))
        );
      return rng;
    };
    const origTable = origSheet.getTables()[0];
    const origDataRange = origTable.getRangeBetweenHeaderAndTotal;
    origTable.getRangeBetweenHeaderAndTotal = () => {
      const rng = origDataRange();
      rng.getTexts = () => [["09012110", "$10,000.00"]];
      return rng;
    };
    const formattedCellRes = await sandbox.main(
      formattedCellWb.workbook,
      "runtime-key-123",
      "hs_tariff_batch",
      "",
      "2026-01-01"
    );
    assert.equal(formattedCellRes.ok, false);
    assert.ok(formattedCellWb.grid[1][6].includes("exchange_rate_vnd"));

    // 2f. Unlisted currency in CIF header ("CIF (TWD)"), explicit currency with EUR header, and unit-price vs total CIF
    const twdWb = makeMockWorkbook(["Mã HS", "CIF (TWD)"], [["09012110", 10000]]);
    const twdRes = await sandbox.main(twdWb.workbook, "runtime-key-123", "hs_tariff_batch", "", "2026-01-01");
    assert.equal(twdRes.ok, false);
    assert.ok(twdWb.grid[1][6].includes("không hỗ trợ"));

    const eurConflictWb = makeMockWorkbook(
      ["Mã HS", "CIF (EUR)", "Tiền tệ", "Tỷ giá"],
      [["09012110", 10000, "USD", 25500]]
    );
    const eurConflictRes = await sandbox.main(
      eurConflictWb.workbook,
      "runtime-key-123",
      "hs_tariff_batch",
      "",
      "2026-01-01"
    );
    assert.equal(eurConflictRes.ok, false);
    assert.ok(eurConflictWb.grid[1][8].includes("không hỗ trợ"));

    const twoCifWb = makeMockWorkbook(
      ["Mã HS", "Đơn giá CIF (USD)", "Trị giá CIF (USD)", "Tỷ giá"],
      [["09012110", 5, 10000, 25500]]
    );
    const twoCifRes = await sandbox.main(
      twoCifWb.workbook,
      "runtime-key-123",
      "hs_tariff_batch",
      "",
      "2026-01-01"
    );
    assert.equal(twoCifRes.ok, true);
    assert.equal(capturedBodies[capturedBodies.length - 1].cif_value, 10000);

    // 2g. Reject fail-open CIF headers: "Trị giá CIF (Euro)", "Trị giá CIF (triệu VND)", and "Giá CIF/kg (USD)"
    for (const badHeader of [
      "Trị giá CIF (Euro)",
      "Trị giá CIF (triệu VND)",
      "Giá CIF/kg (USD)",
    ]) {
      const badHdrWb = makeMockWorkbook(["Mã HS", badHeader], [["09012110", 500]]);
      const badHdrRes = await sandbox.main(
        badHdrWb.workbook,
        "runtime-key-123",
        "hs_tariff_batch",
        "",
        "2026-01-01"
      );
      assert.equal(badHdrRes.ok, false, `Expected header ${badHeader} to fail closed`);
      assert.ok(badHdrWb.grid[1][6].includes("không hỗ trợ"));
    }

    // 2c. CIF (USD) header infers USD (requiring exchange rate) and dropped leading-zero digits fail instead of searching
    const usdHeaderWb = makeMockWorkbook(
      ["Mã HS", "CIF (USD)", "Tỷ giá", "Biểu thuế"],
      [
        ["09012110", 10000, "", "EVFTA"],
        ["901", "", "", ""],
      ]
    );
    const usdHeaderRes = await sandbox.main(
      usdHeaderWb.workbook,
      "runtime-key-123",
      "hs_tariff_batch",
      "",
      "2026-01-01"
    );
    assert.equal(usdHeaderRes.ok, false);
    assert.equal(usdHeaderRes.errorRows, 2);
    assert.ok(usdHeaderWb.grid[1][8].includes("exchange_rate_vnd"));
    assert.equal(usdHeaderWb.grid[2][5], "Lỗi mã HS");

    // 3. Mid-batch HTTP 429 stops early and preserves pre-filled output cells on remaining rows
    let rlCalls = 0;
    const rlSandbox = vm.createContext({
      fetch: async (url, init) => {
        const method = String(init?.method || "GET").toUpperCase();
        if ((method === "GET" || method === "HEAD") && init?.body !== undefined) {
          throw new TypeError("Request with GET/HEAD method cannot have body");
        }
        rlCalls += 1;
        if (rlCalls === 1) {
          return {
            status: 200,
            headers: new Map(),
            text: async () =>
              JSON.stringify({
                code: "09012110",
                code_formatted: "0901.21.10",
                description_vi: "Cà phê rang",
                mfn_rate_text: "30%",
                best_fta_regime: "EVFTA",
                best_fta_rate_text: "0%",
                source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
                valid_range: ["2023-07-15", null],
                rates: [],
              }),
          };
        }
        return {
          status: 429,
          headers: new Map([["retry-after", "15"]]),
          text: async () => JSON.stringify({ error: { code: "RATE_LIMITED", message: "Too fast" } }),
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
    vm.runInContext(jsCode, rlSandbox);

    const rlWb = makeMockWorkbook(
      [
        "Mã HS",
        "Canonical URI",
        "Trạng thái hiệu lực",
        "Khoảng hiệu lực (valid_range)",
        "Nguồn chính thức (official_url)",
        "Ghi chú / Cảnh báo",
      ],
      [
        ["09012110", "old-1", "old-status-1", "", "", "old-note-1"],
        ["09012120", "old-2", "old-status-2", "", "", "old-note-2"],
        ["09012130", "preserved-uri-3", "preserved-status-3", "", "", "preserved-note-3"],
      ]
    );
    const rlRes = await rlSandbox.main(
      rlWb.workbook,
      "runtime-key-123",
      "hs_tariff_batch",
      "",
      "2026-01-01"
    );
    assert.equal(rlRes.ok, false);
    assert.equal(rlRes.processedRows, 2);
    assert.equal(rlRes.succeededRows, 1);
    assert.equal(rlRes.errorRows, 1);
    assert.ok(rlWb.grid[1][2].includes("MFN 30%"));
    assert.equal(rlWb.grid[2][2], "Lỗi HTTP 429");
    assert.equal(rlWb.grid[3][1], "preserved-uri-3");
    assert.equal(rlWb.grid[3][2], "preserved-status-3");
    assert.equal(rlWb.grid[3][5], "preserved-note-3");
  });
});
