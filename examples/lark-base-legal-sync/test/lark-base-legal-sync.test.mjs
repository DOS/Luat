import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  fetchJsonStrict,
  normalizeHsCode,
  redactSecrets,
  sanitizeDvcqgUrl,
  sanitizeOfficialLegalUrl,
  validateCanonicalUri,
  validateDosLawBaseUrl,
  validateHsRegime,
  validateIsoDate,
  validateLarkApiBaseUrl,
  validateLarkAppId,
  validateLarkBitableAppToken,
  validateLarkBitableRecordId,
  validateLarkBitableTableId,
  validateProcedureCodeOrSlug,
} from "../src/security.mjs";
import { DosLawClient } from "../src/dos-client.mjs";
import {
  LARK_MAX_BATCH_SIZE,
  LarkBitableClient,
  buildLarkBatchUpsertPlan,
  buildLarkRecordFields,
  chunkRecords,
  computeSyncHash,
  extractLarkTextField,
  isoDateToLarkTimestampMs,
} from "../src/lark-client.mjs";
import { formatVietnamIsoDate, syncWatchlistToLarkBase, validateWatchlist } from "../src/sync.mjs";

const EXAMPLE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TEST_APP_ID = "cli_a1b2c3d4e5f6";
const TEST_APP_SECRET = "lark_test_secret_9876543210";
const TEST_APP_TOKEN = "bascn1234567890abcd";
const TEST_TABLE_ID = "tbl1234567890abcd";

function startLoopbackServer(handler) {
  return new Promise((resolveServer, reject) => {
    const server = createServer(handler);
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolveServer({
        server,
        origin: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

function readRequestBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

describe("Security allowlists, SSRF/redirect guards, and secret redaction", () => {
  it("enforces strict DOS Legal Core and Lark Open Platform base URL allowlists", () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateDosLawBaseUrl("https://beta-api.dos.ai/v1/law/"),
      "https://beta-api.dos.ai/v1/law"
    );
    assert.equal(
      validateLarkApiBaseUrl("https://open.larksuite.com/open-apis"),
      "https://open.larksuite.com/open-apis"
    );
    assert.equal(
      validateLarkApiBaseUrl("https://open.larksuite.com/open-apis/"),
      "https://open.larksuite.com/open-apis"
    );

    for (const badDos of [
      "https://legacy.dos.ai/v1/law",
      "https://evil.example.com/v1/law",
      "http://api.dos.ai/v1/law",
      "https://api.dos.ai:8443/v1/law",
      "http://169.254.169.254/v1/law",
      "https://user:pass@api.dos.ai/v1/law",
      "https://api.dos.ai/v1/law/../admin",
      "https://api.dos.ai/v2/law",
      "http://127.0.0.1:8080/v1/law",
    ]) {
      assert.throws(() => validateDosLawBaseUrl(badDos), /not allowlisted|path|credentials|traversal|port/i);
    }

    for (const badLark of [
      "https://evil.larksuite.com/open-apis",
      "https://open.larksuite.com.evil.com/open-apis",
      "http://open.larksuite.com/open-apis",
      "https://open.larksuite.com:8443/open-apis",
      "https://user:pass@open.larksuite.com/open-apis",
      "https://open.larksuite.com/open-apis/v2",
      "https://open.larksuite.com/open-apis?foo=bar",
      "https://open.larksuite.com/open-apis/../admin",
      "http://127.0.0.1:9000/open-apis",
    ]) {
      assert.throws(
        () => validateLarkApiBaseUrl(badLark),
        /not allowlisted|path|credentials|query|traversal|port/i
      );
    }

    assert.equal(
      validateDosLawBaseUrl("http://127.0.0.1:4321/v1/law", { allowLoopback: true }),
      "http://127.0.0.1:4321/v1/law"
    );
    assert.equal(
      validateLarkApiBaseUrl("http://127.0.0.1:4322/open-apis/", { allowLoopback: true }),
      "http://127.0.0.1:4322/open-apis"
    );
  });

  it("sanitizes DVCQG and official Vietnamese legal portal URLs strictly", () => {
    assert.equal(
      sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"
    );
    assert.equal(sanitizeDvcqgUrl("http://dichvucong.gov.vn/p/home"), null);
    assert.equal(sanitizeDvcqgUrl("https://evil-dichvucong.gov.vn/p/home"), null);
    assert.equal(sanitizeDvcqgUrl("https://dichvucong.gov.vn.evil.com/p/home"), null);
    assert.equal(sanitizeDvcqgUrl("javascript:alert(1)"), null);

    assert.equal(
      sanitizeOfficialLegalUrl("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"),
      "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"
    );
    assert.equal(
      sanitizeOfficialLegalUrl("https://chinhphu.gov.vn/van-ban"),
      "https://chinhphu.gov.vn/van-ban"
    );
    assert.equal(sanitizeOfficialLegalUrl("https://evil.example.com/law"), null);
  });

  it("redacts DOS_API_KEY, LARK_APP_ID, LARK_APP_SECRET, tenant_access_token, and Bearer tokens", () => {
    const fakeDos = "dos_sk_test_999888777";
    const fakeAppId = "cli_9988776655aa";
    const fakeSecret = "mySuperSecretLarkValue1234";
    const fakeTenantToken = "t-g104abcde987654321";
    const raw =
      `Auth failed: Authorization: Bearer ${fakeDos} / app_id=${fakeAppId} / ` +
      `{"app_secret":"${fakeSecret}","tenant_access_token":"${fakeTenantToken}"} / raw=${fakeTenantToken} / vn/nd/2020/123-nd-cp/art-10`;
    const redacted = redactSecrets(raw, [fakeDos, fakeAppId, fakeSecret, fakeTenantToken]);

    assert.ok(!redacted.includes(fakeDos));
    assert.ok(!redacted.includes(fakeAppId));
    assert.ok(!redacted.includes(fakeSecret));
    assert.ok(!redacted.includes(fakeTenantToken));
    assert.match(redacted, /Bearer \[REDACTED\]/);
    assert.match(redacted, /cli_\[REDACTED\]/);
    assert.match(redacted, /t-\[REDACTED\]/);
    // Must not corrupt Canonical URI segments like art-10
    assert.ok(redacted.includes("vn/nd/2020/123-nd-cp/art-10"));
  });

  it("validates Canonical URIs, TTHC codes, HS codes, regimes, dates, and Lark identifiers", () => {
    assert.equal(validateCanonicalUri("vn/nd/2020/123-nd-cp/art-10"), "vn/nd/2020/123-nd-cp/art-10");
    assert.throws(() => validateCanonicalUri("https://evil.com/vn/nd/2020/123"));

    assert.equal(validateProcedureCodeOrSlug("1.001193"), "1.001193");
    assert.equal(validateProcedureCodeOrSlug("1.004602"), "1.004602");
    assert.equal(validateProcedureCodeOrSlug("2.002043.H26"), "2.002043.H26");
    assert.throws(() => validateProcedureCodeOrSlug("../etc/passwd"));

    assert.equal(normalizeHsCode("0901.21.10"), "09012110");
    assert.equal(normalizeHsCode("0901 21"), "090121");
    assert.throws(() => normalizeHsCode("09012"));

    assert.equal(validateHsRegime("evfta"), "EVFTA");
    assert.throws(() => validateHsRegime("INVALID_FTA"));

    assert.equal(validateIsoDate("2026-07-01"), "2026-07-01");
    assert.throws(() => validateIsoDate("2026-02-30"));

    assert.equal(validateLarkAppId("cli_a1b2c3d4e5f6"), "cli_a1b2c3d4e5f6");
    assert.throws(() => validateLarkAppId("not_a_lark_app"));
    assert.throws(() => validateLarkAppId("cli_../inject"));

    assert.equal(validateLarkBitableAppToken("bascn1234567890abcd"), "bascn1234567890abcd");
    assert.throws(() => validateLarkBitableAppToken("../other"));
    assert.throws(() => validateLarkBitableAppToken("short"));
    assert.throws(() => validateLarkBitableAppToken("bad/token?a=1"));

    assert.equal(validateLarkBitableTableId("tbl1234567890abcd"), "tbl1234567890abcd");
    assert.throws(() => validateLarkBitableTableId("Legal Register"));
    assert.throws(() => validateLarkBitableTableId("tbl../inject"));

    assert.equal(validateLarkBitableRecordId("recqwIwhc6"), "recqwIwhc6");
    assert.equal(validateLarkBitableRecordId("recn0hoyXL"), "recn0hoyXL");
    assert.equal(validateLarkBitableRecordId("rec1234567890abcd"), "rec1234567890abcd");
    assert.throws(() => validateLarkBitableRecordId("bad-rec"));
    assert.throws(() => validateLarkBitableRecordId("rec1234"));
  });

  it("blocks 3xx HTTP redirects and oversized responses fail-closed", async () => {
    const mock = await startLoopbackServer((req, res) => {
      if (req.url === "/redirect") {
        res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
        res.end();
        return;
      }
      if (req.url === "/huge") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: "x".repeat(4096) }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      await assert.rejects(
        () => fetchJsonStrict(`${mock.origin}/redirect`, { secretsToRedact: [TEST_APP_SECRET] }),
        /unexpected redirect \(302\)/i
      );
      await assert.rejects(
        () => fetchJsonStrict(`${mock.origin}/huge`, { maxResponseBytes: 512 }),
        /exceeded maximum allowed size/i
      );
    } finally {
      await mock.close();
    }
  });
});

describe("Lark Base (Bitable) idempotent batch upsert builder & Asia/Ho_Chi_Minh date default", () => {
  it("builds safe Lark Bitable fields, excludes asOfDate from Sync Hash, and chunks batches <= 500", () => {
    const record = {
      itemType: "TTHC Procedure",
      externalKey: "tthc:2.002043",
      name: "Đăng ký thành lập công ty cổ phần",
      reference: "2.002043",
      owner: "Corporate Secretary",
      asOfDate: "2026-12-22",
      effectivenessStatus: "drift_alert",
      validRange: "2024-01-01 -> present",
      hasDriftAlert: true,
      driftSummary: "[expired] 01/2021/NĐ-CP: Replaced by 168/2025/NĐ-CP from 2025-07-01.",
      tariffSummary: "",
      sourceUrl: "https://evil.example.com/phish",
    };

    const fields = buildLarkRecordFields(record);
    assert.equal(fields["Source URL"], null);
    assert.equal(fields["Drift Alert"], true);
    assert.equal(fields["Compliance Status"], "Drift Alert");
    assert.equal(fields["As Of Date"], Date.UTC(2026, 11, 22));
    assert.equal(isoDateToLarkTimestampMs("2026-12-22"), Date.UTC(2026, 11, 22));
    assert.ok(fields.Disclaimer.includes(BILINGUAL_DISCLAIMER.en));
    assert.ok(fields.Disclaimer.includes(BILINGUAL_DISCLAIMER.vi));

    // Safe DVCQG URL maps to Lark Bitable URL object { text, link }
    const validDvcqg = "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043";
    const safeFields = buildLarkRecordFields({ ...record, sourceUrl: validDvcqg });
    assert.deepEqual(safeFields["Source URL"], { text: validDvcqg, link: validDvcqg });

    // extractLarkTextField handles both plain strings and rich-text segment arrays
    assert.equal(extractLarkTextField("  tthc:2.002043  "), "tthc:2.002043");
    assert.equal(
      extractLarkTextField([
        { text: "tthc:", type: "text" },
        { text: "2.002043", type: "text" },
      ]),
      "tthc:2.002043"
    );

    const hash1 = computeSyncHash(record);
    const hashNextDay = computeSyncHash({ ...record, asOfDate: "2026-12-23" });
    assert.equal(hash1, hashNextDay);
    assert.notEqual(
      hash1,
      computeSyncHash({ ...record, effectivenessStatus: "effective", hasDriftAlert: false })
    );

    // Default Lark Bitable chunking caps each batch at 500 records
    const manyRecords = Array.from({ length: 502 }, (_, idx) => ({
      ...record,
      externalKey: `law:vn/nd/2020/${idx + 10}-nd-cp`,
      itemType: "Law",
      reference: `vn/nd/2020/${idx + 10}-nd-cp`,
      sourceUrl: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
    }));

    const chunks = chunkRecords(manyRecords);
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].length, LARK_MAX_BATCH_SIZE);
    assert.equal(chunks[1].length, 2);

    const plan = buildLarkBatchUpsertPlan(manyRecords, new Map());
    assert.equal(plan.createBatches.length, 2);
    assert.equal(plan.createBatches[0].body.records.length, 500);
    assert.equal(plan.createBatches[1].body.records.length, 2);
    assert.equal(plan.updateBatches.length, 0);
  });

  it("defaults asOfDate in Asia/Ho_Chi_Minh (UTC+7) rather than UTC", () => {
    const beforeSevenVn = new Date("2026-12-22T20:00:00Z");
    assert.equal(formatVietnamIsoDate(beforeSevenVn), "2026-12-23");
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T16:59:59Z")), "2026-12-22");
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T17:00:00Z")), "2026-12-23");

    const normalized = validateWatchlist(
      { laws: [{ uri: "vn/nd/2020/123-nd-cp/art-10" }] },
      null,
      beforeSevenVn
    );
    assert.equal(normalized.asOfDate, "2026-12-23");
  });
});

describe("End-to-end loopback sync lifecycle (token auth + consecutive-date idempotency + pagination)", () => {
  it("skips batch_update on consecutive dates when legal state is unchanged, and updates on real changes", async () => {
    let lawStatus = "effective";
    let procDrift = true;
    let evftaRatePct = 0;
    let evftaRateText = "0%";

    const larkRows = new Map();
    const larkOps = [];
    let authCalls = 0;
    let nextRecNum = 1;

    const dosMock = await startLoopbackServer(async (req, res) => {
      assert.equal(req.headers.authorization, "Bearer dos_sk_loopback_test_key");
      const reqUrl = new URL(req.url, "http://127.0.0.1");

      if (req.method === "POST" && reqUrl.pathname === "/v1/law/effectiveness") {
        const body = JSON.parse(await readRequestBody(req));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            uri: body.doc_uri_or_node_uri,
            as_of_date: body.as_of_date,
            effectiveness_status: lawStatus,
            valid_range: ["2022-07-01", null],
            modifying_edges:
              lawStatus === "amended"
                ? [
                    {
                      relation_type: "amends",
                      source_node_uri: "vn/nd/2025/70-nd-cp/art-1",
                      effective_from: "2025-06-01",
                    },
                  ]
                : [],
            warnings: [],
          })
        );
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/v1/law/procedures/1.001193") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            procedure_code: "1.001193",
            name: "Đăng ký khai sinh",
            decision_date: "2016-01-01",
            source_url:
              "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
            legal_basis_count: 1,
            linked_legal_basis_count: 1,
            has_drift_alert: false,
            as_of_date: reqUrl.searchParams.get("as_of_date"),
            legal_bases: [
              {
                doc_number: "60/2014/QH13",
                effectiveness_status: "effective",
                is_partially_repealed: false,
                drift_alert: false,
                drift_severity: null,
                drift_message: null,
              },
            ],
          })
        );
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/v1/law/procedures/2.002043") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            procedure_code: "2.002043",
            name: "Đăng ký thành lập công ty cổ phần",
            decision_date: "2024-02-01",
            source_url:
              "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
            legal_basis_count: 1,
            linked_legal_basis_count: 1,
            has_drift_alert: procDrift,
            as_of_date: reqUrl.searchParams.get("as_of_date"),
            legal_bases: [
              {
                doc_number: "01/2021/NĐ-CP",
                effectiveness_status: procDrift ? "expired" : "effective",
                is_partially_repealed: false,
                drift_alert: procDrift,
                drift_severity: procDrift ? "expired" : null,
                drift_message: procDrift
                  ? "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01)."
                  : null,
              },
            ],
          })
        );
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/v1/law/hs-codes/09012110") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: "09012110",
            code_formatted: "0901.21.10",
            description_vi: "Cà phê đã rang, chưa khử chất cafein",
            source_doc_uri: "vn/nd/2023/26-nd-cp",
            source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=26",
            valid_range: ["2026-01-01", "2026-12-31"],
            mfn_rate_pct: 15,
            mfn_rate_text: "15%",
            best_fta_regime: "EVFTA",
            best_fta_rate_pct: evftaRatePct,
            best_fta_rate_text: evftaRateText,
            best_fta_co_form: "EUR.1",
            rates: [
              {
                regime: "EVFTA",
                rate_pct: evftaRatePct,
                rate_text: evftaRateText,
                co_form: "EUR.1",
                source_doc_uri: "vn/nd/2022/116-nd-cp",
                source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=116",
                valid_range: ["2026-01-01", "2027-12-31"],
              },
            ],
          })
        );
        return;
      }

      res.writeHead(404);
      res.end(JSON.stringify({ error: "not_found" }));
    });

    const baseTablePath = `/open-apis/bitable/v1/apps/${TEST_APP_TOKEN}/tables/${TEST_TABLE_ID}`;
    const larkMock = await startLoopbackServer(async (req, res) => {
      const reqUrl = new URL(req.url, "http://127.0.0.1");

      if (req.method === "POST" && reqUrl.pathname === "/open-apis/auth/v3/tenant_access_token/internal") {
        authCalls += 1;
        const body = JSON.parse(await readRequestBody(req));
        assert.equal(body.app_id, TEST_APP_ID);
        assert.equal(body.app_secret, TEST_APP_SECRET);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: 0,
            msg: "ok",
            tenant_access_token: "t-loopback_tenant_token_001",
            expire: 7200,
          })
        );
        return;
      }

      assert.equal(req.headers.authorization, "Bearer t-loopback_tenant_token_001");

      if (req.method === "GET" && reqUrl.pathname === `${baseTablePath}/records`) {
        larkOps.push({ op: "list" });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: 0,
            msg: "success",
            data: {
              has_more: false,
              total: larkRows.size,
              items: Array.from(larkRows.values()),
            },
          })
        );
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === `${baseTablePath}/records/batch_create`) {
        const body = JSON.parse(await readRequestBody(req));
        assert.ok(body.records.length <= LARK_MAX_BATCH_SIZE);
        const created = body.records.map((entry) => {
          // Real Lark Bitable record IDs are 10 chars (`rec` + 7 alphanumeric, e.g. `recqwIwhc6`)
          const record_id = `recqwIwh${String(nextRecNum++).padStart(2, "0")}`;
          const stored = { record_id, fields: entry.fields };
          larkRows.set(record_id, stored);
          return stored;
        });
        larkOps.push({ op: "batch_create", count: created.length });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ code: 0, msg: "success", data: { records: created } }));
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === `${baseTablePath}/records/batch_update`) {
        const body = JSON.parse(await readRequestBody(req));
        assert.ok(body.records.length <= LARK_MAX_BATCH_SIZE);
        const updated = body.records.map((entry) => {
          const stored = { record_id: entry.record_id, fields: entry.fields };
          larkRows.set(entry.record_id, stored);
          return stored;
        });
        larkOps.push({ op: "batch_update", count: updated.length });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ code: 0, msg: "success", data: { records: updated } }));
        return;
      }

      res.writeHead(404);
      res.end(JSON.stringify({ code: 404, msg: "not_found" }));
    });

    const watchlist = {
      laws: [{ uri: "vn/nd/2020/123-nd-cp/art-10", label: "NĐ 123/2020 Điều 10", owner: "Tax" }],
      procedures: [
        { code: "1.001193", label: "Đăng ký khai sinh", owner: "Civil" },
        { code: "2.002043", label: "Đăng ký thành lập công ty cổ phần", owner: "CorpSec" },
      ],
      hs_codes: [{ code: "0901.21.10", regime: "EVFTA", label: "Cà phê rang", owner: "Customs" }],
    };

    const runOn = (asOfDate) =>
      syncWatchlistToLarkBase({
        watchlist,
        asOfDate,
        dosApiKey: "dos_sk_loopback_test_key",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        larkAppId: TEST_APP_ID,
        larkAppSecret: TEST_APP_SECRET,
        larkAppToken: TEST_APP_TOKEN,
        larkTableId: TEST_TABLE_ID,
        larkBaseUrl: `${larkMock.origin}/open-apis`,
        allowLoopback: true,
      });

    try {
      // Day 1 (2026-12-22): 1 batch_create creates all 4 rows, 0 batch_update
      const day1 = await runOn("2026-12-22");
      assert.equal(day1.counts.created, 4);
      assert.equal(day1.counts.updated, 0);
      assert.equal(day1.counts.unchanged, 0);
      assert.equal(day1.counts.driftAlerts, 1);
      assert.equal(day1.batchStats.createBatchCount, 1);
      assert.equal(day1.batchStats.updateBatchCount, 0);
      assert.equal(larkOps.filter((o) => o.op === "batch_update").length, 0);
      assert.equal(authCalls, 1, "Single sync run caches tenant_access_token across list + batch_create");

      // Verify HS EVFTA row uses per-regime EVFTA decree (116-nd-cp) and Lark URL object format
      const hsRow = Array.from(larkRows.values()).find(
        (r) => r.fields["External Key"] === "hs:09012110:EVFTA"
      );
      assert.ok(hsRow);
      assert.ok(hsRow.fields["Tariff Summary"].includes("vn/nd/2022/116-nd-cp"));
      assert.equal(hsRow.fields["Valid Range"], "2026-01-01 -> 2027-12-31");
      assert.deepEqual(hsRow.fields["Source URL"], {
        text: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=116",
        link: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=116",
      });

      // Day 2 (2026-12-23): unchanged legal state -> 4 unchanged, 0 batch_update calls
      const day2 = await runOn("2026-12-23");
      assert.equal(day2.counts.unchanged, 4);
      assert.equal(day2.counts.updated, 0);
      assert.equal(day2.batchStats.updateBatchCount, 0);
      assert.equal(larkOps.filter((o) => o.op === "batch_update").length, 0);

      // Day 3 (2026-12-24): unchanged legal state -> 4 unchanged, 0 batch_update calls
      const day3 = await runOn("2026-12-24");
      assert.equal(day3.counts.unchanged, 4);
      assert.equal(day3.counts.updated, 0);
      assert.equal(larkOps.filter((o) => o.op === "batch_update").length, 0);

      // Real legal state change across 3 items -> 1 batch_update updates 3 rows, 1 stays unchanged
      const oldHashes = new Map(day3.results.map((r) => [r.externalKey, r.syncHash]));
      lawStatus = "amended";
      procDrift = false;
      evftaRatePct = 5;
      evftaRateText = "5%";

      const day3Changed = await runOn("2026-12-24");
      assert.equal(day3Changed.counts.updated, 3);
      assert.equal(day3Changed.counts.unchanged, 1);
      assert.equal(day3Changed.batchStats.updateBatchCount, 1);
      assert.equal(larkOps.filter((o) => o.op === "batch_update").length, 1);

      for (const item of day3Changed.results) {
        if (item.externalKey === "tthc:1.001193") {
          assert.equal(item.action, "unchanged");
          assert.equal(item.syncHash, oldHashes.get(item.externalKey));
        } else {
          assert.equal(item.action, "updated");
          assert.notEqual(item.syncHash, oldHashes.get(item.externalKey));
        }
      }
    } finally {
      await dosMock.close();
      await larkMock.close();
    }
  });

  it("paginates GET with page_token, reads rich-text cell arrays, chunks multi-batch writes, and refreshes expired tokens once", async () => {
    let status = "effective";
    const stored = [];
    const createSizes = [];
    const updateSizes = [];
    let listCalls = 0;
    let tokenCounter = 0;
    let expireNextList = false;

    const dosMock = await startLoopbackServer(async (req, res) => {
      const body = JSON.parse(await readRequestBody(req));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          uri: body.doc_uri_or_node_uri,
          as_of_date: body.as_of_date,
          effectiveness_status: status,
          valid_range: ["2024-01-01", null],
          modifying_edges: [],
          warnings: [],
        })
      );
    });

    const tablePath = `/open-apis/bitable/v1/apps/${TEST_APP_TOKEN}/tables/${TEST_TABLE_ID}`;
    const larkMock = await startLoopbackServer(async (req, res) => {
      const reqUrl = new URL(req.url, "http://127.0.0.1");
      if (req.method === "POST" && reqUrl.pathname === "/open-apis/auth/v3/tenant_access_token/internal") {
        tokenCounter += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: 0,
            msg: "ok",
            tenant_access_token: `t-paginated_token_${tokenCounter}`,
            expire: 7200,
          })
        );
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === `${tablePath}/records`) {
        if (expireNextList) {
          expireNextList = false;
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ code: 99991663, msg: "Invalid access token for authorization" }));
          return;
        }
        listCalls += 1;
        const pageToken = reqUrl.searchParams.get("page_token");
        // Return rich-text segment array format on GET to verify extractLarkTextField parity
        const toRichItem = (row) => ({
          record_id: row.record_id,
          fields: {
            "External Key": [{ text: row.fields["External Key"], type: "text" }],
            "Sync Hash": [{ text: row.fields["Sync Hash"], type: "text" }],
          },
        });
        if (!pageToken && stored.length > 6) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              code: 0,
              msg: "success",
              data: {
                has_more: true,
                page_token: "page2_tok",
                items: stored.slice(0, 6).map(toRichItem),
              },
            })
          );
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: 0,
            msg: "success",
            data: {
              has_more: false,
              items: (pageToken === "page2_tok" ? stored.slice(6) : stored).map(toRichItem),
            },
          })
        );
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === `${tablePath}/records/batch_create`) {
        const body = JSON.parse(await readRequestBody(req));
        createSizes.push(body.records.length);
        const created = body.records.map((entry) => {
          const rec = { record_id: `rec${String(stored.length + 1).padStart(14, "0")}`, fields: entry.fields };
          stored.push(rec);
          return rec;
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ code: 0, msg: "success", data: { records: created } }));
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === `${tablePath}/records/batch_update`) {
        const body = JSON.parse(await readRequestBody(req));
        updateSizes.push(body.records.length);
        const updated = body.records.map((entry) => {
          const idx = stored.findIndex((r) => r.record_id === entry.record_id);
          const rec = { record_id: entry.record_id, fields: entry.fields };
          if (idx >= 0) stored[idx] = rec;
          return rec;
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ code: 0, msg: "success", data: { records: updated } }));
        return;
      }

      res.writeHead(404);
      res.end();
    });

    const watchlist = {
      as_of_date: "2026-12-22",
      laws: Array.from({ length: 12 }, (_, idx) => ({
        uri: `vn/nd/2020/${idx + 10}-nd-cp`,
        label: `Decree ${idx + 10}/2020`,
        owner: "Legal",
      })),
    };

    try {
      // Custom batchSize=10 exercises multi-batch splitting (10 + 2)
      const r1 = await syncWatchlistToLarkBase({
        watchlist,
        dosApiKey: "dos_sk_batch_test",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        larkAppId: TEST_APP_ID,
        larkAppSecret: TEST_APP_SECRET,
        larkAppToken: TEST_APP_TOKEN,
        larkTableId: TEST_TABLE_ID,
        larkBaseUrl: `${larkMock.origin}/open-apis`,
        batchSize: 10,
        allowLoopback: true,
      });
      assert.equal(r1.counts.created, 12);
      assert.deepEqual(createSizes, [10, 2]);
      assert.deepEqual(updateSizes, []);

      // Trigger expired token code 99991663 on first GET -> refreshes once & paginates 2 pages -> 12 unchanged
      expireNextList = true;
      const r2 = await syncWatchlistToLarkBase({
        watchlist,
        asOfDate: "2026-12-23",
        dosApiKey: "dos_sk_batch_test",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        larkAppId: TEST_APP_ID,
        larkAppSecret: TEST_APP_SECRET,
        larkAppToken: TEST_APP_TOKEN,
        larkTableId: TEST_TABLE_ID,
        larkBaseUrl: `${larkMock.origin}/open-apis`,
        batchSize: 10,
        allowLoopback: true,
      });
      assert.equal(r2.counts.unchanged, 12);
      assert.ok(listCalls >= 3); // 1 initial + 2 paginated pages
      assert.ok(tokenCounter >= 3); // 1st run + 2nd run initial + 2nd run refresh
      assert.deepEqual(updateSizes, []);

      // Real change -> 2 batch_update calls (10 + 2)
      status = "amended";
      const r3 = await syncWatchlistToLarkBase({
        watchlist,
        asOfDate: "2026-12-24",
        dosApiKey: "dos_sk_batch_test",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        larkAppId: TEST_APP_ID,
        larkAppSecret: TEST_APP_SECRET,
        larkAppToken: TEST_APP_TOKEN,
        larkTableId: TEST_TABLE_ID,
        larkBaseUrl: `${larkMock.origin}/open-apis`,
        batchSize: 10,
        allowLoopback: true,
      });
      assert.equal(r3.counts.updated, 12);
      assert.deepEqual(updateSizes, [10, 2]);
    } finally {
      await dosMock.close();
      await larkMock.close();
    }
  });

  it("redacts Lark secrets on non-zero auth and Bitable API error codes", async () => {
    const errMock = await startLoopbackServer((req, res) => {
      if (req.url === "/open-apis/auth/v3/tenant_access_token/internal") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: 10003,
            msg: `Invalid app_secret ${TEST_APP_SECRET} for ${TEST_APP_ID}`,
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const client = new LarkBitableClient({
        appId: TEST_APP_ID,
        appSecret: TEST_APP_SECRET,
        appToken: TEST_APP_TOKEN,
        tableId: TEST_TABLE_ID,
        baseUrl: `${errMock.origin}/open-apis`,
        allowLoopback: true,
      });
      await assert.rejects(
        () => client.getTenantAccessToken(),
        (err) => {
          assert.match(err.message, /Lark auth failed \(code=10003\)/);
          assert.ok(!err.message.includes(TEST_APP_SECRET));
          assert.ok(!err.message.includes(TEST_APP_ID));
          return true;
        }
      );
    } finally {
      await errMock.close();
    }
  });
});

describe("CLI offline dry-run, validation, and edge cases", () => {
  it("runs CLI --offline --json with #545 fixtures and zero network calls", () => {
    const cliPath = resolve(EXAMPLE_ROOT, "src/cli.mjs");
    const watchlistPath = resolve(EXAMPLE_ROOT, "watchlist.example.json");
    const res = spawnSync(process.execPath, [cliPath, "--offline", "--watchlist", watchlistPath, "--json"], {
      encoding: "utf8",
      env: { ...process.env, DOS_API_KEY: "", LARK_APP_ID: "", LARK_APP_SECRET: "" },
    });

    assert.equal(res.status, 0, `CLI exited ${res.status}: ${res.stderr}`);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.mode, "offline_dry_run");
    assert.equal(parsed.counts.total, 6);
    assert.equal(parsed.counts.dryRun, 6);
    assert.equal(parsed.counts.errors, 0);
    assert.equal(parsed.counts.driftAlerts, 2);
    assert.equal(parsed.batches.length, 1);
    assert.equal(parsed.batches[0].records.length, 6);
    assert.ok(parsed.disclaimer.en.includes("Not legal advice"));
    assert.ok(parsed.disclaimer.vi.includes("Không phải tư vấn pháp lý"));

    const byKey = new Map(parsed.results.map((r) => [r.externalKey, r]));
    assert.equal(byKey.get("tthc:1.001193").hasDriftAlert, false);
    assert.equal(byKey.get("tthc:1.004602").hasDriftAlert, false);
    const driftProc = byKey.get("tthc:2.002043");
    assert.equal(driftProc.hasDriftAlert, true);
    assert.ok(driftProc.payload.fields["Drift Summary"].includes("[expired] 01/2021/NĐ-CP"));
    assert.ok(driftProc.payload.fields["Drift Summary"].includes("168/2025/NĐ-CP"));
    assert.ok(driftProc.payload.fields["Drift Summary"].includes("2025-07-01"));
    assert.equal(typeof driftProc.payload.fields["As Of Date"], "number");
    assert.ok(driftProc.payload.fields["Source URL"].link.startsWith("https://dichvucong.gov.vn/"));
  });

  it("rejects malformed/duplicate watchlists and missing Lark env vars in live CLI mode", async () => {
    await assert.rejects(
      () => syncWatchlistToLarkBase({ watchlist: { unknown_key: [] }, offline: true }),
      /Unknown watchlist key/i
    );
    await assert.rejects(
      () =>
        syncWatchlistToLarkBase({
          watchlist: {
            laws: [
              { uri: "vn/nd/2020/123-nd-cp/art-10" },
              { uri: "vn/nd/2020/123-nd-cp/art-10" },
            ],
          },
          offline: true,
        }),
      /Duplicate watchlist item/i
    );

    const cliPath = resolve(EXAMPLE_ROOT, "src/cli.mjs");
    const watchlistPath = resolve(EXAMPLE_ROOT, "watchlist.example.json");
    const res = spawnSync(process.execPath, [cliPath, "--watchlist", watchlistPath], {
      encoding: "utf8",
      env: {
        ...process.env,
        DOS_API_KEY: "dos_sk_dummy",
        LARK_APP_ID: TEST_APP_ID,
        LARK_APP_SECRET: TEST_APP_SECRET,
        LARK_BITABLE_APP_TOKEN: "",
        LARK_BITABLE_TABLE_ID: "",
      },
    });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /LARK_BITABLE_APP_TOKEN/i);
  });

  it("fails closed on malformed TTHC payloads, zero/null bases, and mismatched HS source_url", async () => {
    const edgeMock = await startLoopbackServer((req, res) => {
      if (req.url?.startsWith("/v1/law/procedures/1.000000")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end("{}");
        return;
      }
      if (req.url?.startsWith("/v1/law/procedures/1.000001")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            procedure_code: "1.000001",
            name: "Zero-basis TTHC",
            source_url: "https://dichvucong.gov.vn/p/home/dvc.html?ma_thu_tuc=1.000001",
            has_drift_alert: false,
            legal_basis_count: 0,
            linked_legal_basis_count: 0,
            legal_bases: [],
            as_of_date: "2026-07-01",
          })
        );
        return;
      }
      if (req.url?.startsWith("/v1/law/procedures/1.000002")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            procedure_code: "1.000002",
            name: "Null-status basis TTHC",
            source_url: "https://dichvucong.gov.vn/p/home/dvc.html?ma_thu_tuc=1.000002",
            has_drift_alert: false,
            legal_basis_count: 1,
            linked_legal_basis_count: 1,
            legal_bases: [{ doc_number: "99/2025/NĐ-CP", effectiveness_status: null, drift_alert: false }],
            as_of_date: "2026-07-01",
          })
        );
        return;
      }
      if (req.url?.startsWith("/v1/law/hs-codes/09012110")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: "09012110",
            code_formatted: "0901.21.10",
            description_vi: "Cà phê rang",
            source_doc_uri: "vn/nd/2023/26-nd-cp",
            source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=26",
            valid_range: ["2026-01-01", "2026-12-31"],
            rates: [
              {
                regime: "EVFTA",
                rate_pct: 0,
                rate_text: "0%",
                source_doc_uri: "vn/nd/2022/116-nd-cp",
                source_url: null,
                valid_range: ["2026-01-01", "2027-12-31"],
              },
            ],
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const client = new DosLawClient({
        apiKey: "dos_sk_edge_test",
        baseUrl: `${edgeMock.origin}/v1/law`,
        allowLoopback: true,
      });

      await assert.rejects(() => client.getProcedureDetail("1.000000", "2026-07-01"), /Invalid ProcedureDetail/i);
      assert.equal((await client.getProcedureDetail("1.000001", "2026-07-01")).effectivenessStatus, "action_required");
      assert.equal((await client.getProcedureDetail("1.000002", "2026-07-01")).effectivenessStatus, "action_required");
      assert.equal(
        (await client.getHsCodeDetail("0901.21.10", { regime: "EVFTA", asOfDate: "2026-07-01" })).sourceUrl,
        null
      );
    } finally {
      await edgeMock.close();
    }
  });

  it("handles aliased procedure code + slug canonical-key collisions without aborting other rows and formats offline HS fixtures cleanly", async () => {
    const mockFetch = async (url, init = {}) => {
      const parsed = new URL(url);
      if (parsed.origin === "https://api.dos.ai") {
        if (parsed.pathname === "/v1/law/effectiveness") {
          const body = JSON.parse(init.body);
          return new Response(
            JSON.stringify({
              uri: body.doc_uri_or_node_uri,
              as_of_date: body.as_of_date,
              effectiveness_status: "effective",
              valid_range: ["2022-07-01", null],
              modifying_edges: [],
              warnings: [],
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        if (
          parsed.pathname === "/v1/law/procedures/1.001193" ||
          parsed.pathname === "/v1/law/procedures/1-001193-dang-ky-khai-sinh"
        ) {
          return new Response(
            JSON.stringify({
              procedure_code: "1.001193",
              slug: "1-001193-dang-ky-khai-sinh",
              name: "Đăng ký khai sinh",
              source_url:
                "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
              legal_basis_count: 1,
              linked_legal_basis_count: 1,
              has_drift_alert: false,
              as_of_date: parsed.searchParams.get("as_of_date"),
              legal_bases: [{ doc_number: "60/2014/QH13", effectiveness_status: "effective", drift_alert: false }],
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
      }
      return new Response("{}", { status: 404 });
    };

    const report = await syncWatchlistToLarkBase({
      watchlist: {
        laws: [{ uri: "vn/nd/2020/123-nd-cp/art-10", label: "NĐ 123/2020" }],
        procedures: [
          { code: "1.001193", label: "Đăng ký khai sinh" },
          { code: "1-001193-dang-ky-khai-sinh", label: "Đăng ký khai sinh (slug alias)" },
        ],
      },
      asOfDate: "2026-12-24",
      dryRun: true,
      dosApiKey: "dos_sk_alias_test",
      fetchImpl: mockFetch,
    });

    assert.equal(report.counts.total, 2);
    assert.equal(report.counts.dryRun, 2);
    assert.equal(report.counts.errors, 1);
    assert.match(report.errors[0].message, /Duplicate canonical External Key "tthc:1\.001193"/i);

    // Offline HS fixture formatting: MFN vs no regime vs EVFTA
    const hsOffline = await syncWatchlistToLarkBase({
      watchlist: {
        hs_codes: [
          { code: "0901.21.10", regime: "MFN" },
          { code: "0901.21.10" },
          { code: "0901.21.10", regime: "EVFTA" },
        ],
      },
      asOfDate: "2026-12-24",
      offline: true,
    });
    const byKey = new Map(hsOffline.results.map((r) => [r.externalKey, r.payload.fields["Tariff Summary"]]));
    assert.equal(byKey.get("hs:09012110:MFN"), "Requested MFN: 15% | MFN: 15% | Best FTA: EVFTA: 0% (C/O EUR.1)");
    assert.equal(byKey.get("hs:09012110:ALL"), "MFN: 15% | Best FTA: EVFTA: 0% (C/O EUR.1)");
    assert.equal(
      byKey.get("hs:09012110:EVFTA"),
      "Requested EVFTA: 0% (C/O EUR.1) | MFN: 15% | Best FTA: EVFTA: 0% (C/O EUR.1)"
    );
  });
});

describe("Offline e-invoice decree cutover (123/2020 & 70/2025 -> 254/2026/NĐ-CP)", () => {
  const LAW_URIS = [
    "vn/nd/2020/123-nd-cp/art-10",
    "vn/nd/2020/123-2020-nd-cp",
    "vn/nd/2025/70-nd-cp",
    "vn/nd/2026/254-nd-cp",
    "vn/vbhn/2024/01-vbhn-btc",
    "vn/nd/2015/123-nd-cp",
  ];

  async function runOffline(asOfDate) {
    const run = await syncWatchlistToLarkBase({
      watchlist: { laws: LAW_URIS.map((uri) => ({ uri })) },
      asOfDate,
      offline: true,
    });
    assert.equal(run.counts.errors, 0);
    return new Map(
      run.results.map((r) => [
        r.externalKey.replace(/^law:/, ""),
        {
          status: r.payload.fields["Compliance Status"],
          drift: r.payload.fields["Drift Alert"],
          summary: r.payload.fields["Drift Summary"],
          validRange: r.payload.fields["Valid Range"],
        },
      ])
    );
  }

  it("keeps 123/2020 amended and 70/2025 effective on 2026-06-30", async () => {
    const laws = await runOffline("2026-06-30");
    for (const uri of ["vn/nd/2020/123-nd-cp/art-10", "vn/nd/2020/123-2020-nd-cp"]) {
      assert.equal(laws.get(uri).status, "Amended", uri);
      assert.equal(laws.get(uri).drift, true, uri);
      assert.ok(laws.get(uri).summary.includes("70/2025/NĐ-CP"), uri);
      assert.ok(!laws.get(uri).summary.includes("254/2026"), uri);
    }
    for (const uri of ["vn/nd/2025/70-nd-cp", "vn/vbhn/2024/01-vbhn-btc"]) {
      assert.equal(laws.get(uri).status, "Effective", uri);
      assert.equal(laws.get(uri).drift, false, uri);
    }
    assert.equal(laws.get("vn/nd/2026/254-nd-cp").status, "Not Yet Effective");
    assert.equal(laws.get("vn/nd/2026/254-nd-cp").drift, true);
  });

  it("expires 123/2020 and 70/2025 in favour of 254/2026 from 2026-07-01", async () => {
    const laws = await runOffline("2026-07-01");
    for (const uri of [
      "vn/nd/2020/123-nd-cp/art-10",
      "vn/nd/2020/123-2020-nd-cp",
      "vn/nd/2025/70-nd-cp",
      "vn/vbhn/2024/01-vbhn-btc",
    ]) {
      const law = laws.get(uri);
      assert.equal(law.status, "Expired", uri);
      assert.equal(law.drift, true, uri);
      assert.match(law.validRange, /-> 2026-07-01$/, uri);
      assert.ok(law.summary.includes("254/2026/NĐ-CP"), uri);
      assert.ok(law.summary.includes("vn/nd/2026/254-nd-cp"), uri);
      assert.match(law.summary, /Art\. 44\(2\).*2026-12-31/, uri);
    }
    const replacement = laws.get("vn/nd/2026/254-nd-cp");
    assert.equal(replacement.status, "Effective");
    assert.equal(replacement.drift, false);
    assert.equal(replacement.validRange, "2026-07-01 -> present");
  });

  it("marks statutes not yet effective before their start date and ignores other years' No. 123", async () => {
    const early = await runOffline("2022-06-30");
    assert.equal(early.get("vn/nd/2020/123-nd-cp/art-10").status, "Not Yet Effective");
    assert.equal(early.get("vn/nd/2025/70-nd-cp").status, "Not Yet Effective");

    const beforeAmendment = await runOffline("2025-05-31");
    assert.equal(beforeAmendment.get("vn/nd/2020/123-nd-cp/art-10").status, "Effective");

    // Decree 123/2015/NĐ-CP (civil status) shares the "123-nd-cp" slug but is unrelated.
    const unrelated = (await runOffline("2026-07-01")).get("vn/nd/2015/123-nd-cp");
    assert.equal(unrelated.status, "Effective");
    assert.equal(unrelated.drift, false);
  });
});
