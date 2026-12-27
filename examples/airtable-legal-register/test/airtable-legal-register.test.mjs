import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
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
  validateAirtableBaseId,
  validateAirtableBaseUrl,
  validateAirtableRecordId,
  validateAirtableTableRef,
  validateCanonicalUri,
  validateDosLawBaseUrl,
  validateHsRegime,
  validateIsoDate,
  validateProcedureCodeOrSlug,
} from "../src/security.mjs";
import { DosLawClient } from "../src/dos-client.mjs";
import {
  AIRTABLE_MAX_BATCH_SIZE,
  buildAirtableBatchUpsertPlan,
  buildAirtableRecordFields,
  chunkRecords,
  computeSyncHash,
} from "../src/airtable-client.mjs";
import { formatVietnamIsoDate, syncWatchlistToAirtable, validateWatchlist } from "../src/sync.mjs";

const EXAMPLE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TEST_BASE_ID = "app1234567890abcd";
const TEST_TABLE_NAME = "Legal Register";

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
  it("enforces strict DOS Legal Core and Airtable API base URL allowlists", () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateDosLawBaseUrl("https://beta-api.dos.ai/v1/law/"),
      "https://beta-api.dos.ai/v1/law"
    );
    assert.equal(validateAirtableBaseUrl("https://api.airtable.com/v0"), "https://api.airtable.com/v0");
    assert.equal(validateAirtableBaseUrl("https://api.airtable.com/v0/"), "https://api.airtable.com/v0");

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

    for (const badAirtable of [
      "https://evil.airtable.com/v0",
      "http://api.airtable.com/v0",
      "https://api.airtable.com:8443/v0",
      "https://user:pass@api.airtable.com/v0",
      "https://api.airtable.com/v1",
      "https://api.airtable.com/v0?foo=bar",
      "http://127.0.0.1:9000/v0",
    ]) {
      assert.throws(
        () => validateAirtableBaseUrl(badAirtable),
        /not allowlisted|path|credentials|query|port/i
      );
    }

    assert.equal(
      validateDosLawBaseUrl("http://127.0.0.1:4321/v1/law", { allowLoopback: true }),
      "http://127.0.0.1:4321/v1/law"
    );
    assert.equal(
      validateAirtableBaseUrl("http://127.0.0.1:4322/v0/", { allowLoopback: true }),
      "http://127.0.0.1:4322/v0"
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

  it("redacts DOS_API_KEY, AIRTABLE_PAT, and Bearer tokens from error messages", () => {
    const fakeDos = "dos_sk_test_999888777";
    const fakePat = "patAbCdEfGh123456.0123456789abcdef0123";
    const fakePatUnderscore = "pat_test_abc123xyz789";
    const raw = `Auth failed: Authorization: Bearer ${fakeDos} / Airtable ${fakePat} / ${fakePatUnderscore}`;
    const redacted = redactSecrets(raw, [fakeDos, fakePat, fakePatUnderscore]);

    assert.ok(!redacted.includes(fakeDos));
    assert.ok(!redacted.includes(fakePat));
    assert.ok(!redacted.includes(fakePatUnderscore));
    assert.match(redacted, /Bearer \[REDACTED\]/);
    assert.match(redacted, /pat\[REDACTED\]/);
    assert.match(redacted, /pat_\[REDACTED\]/);
  });

  it("validates Canonical URIs, TTHC codes, HS codes, regimes, dates, and Airtable IDs", () => {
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

    assert.equal(validateAirtableBaseId("app1234567890abcd"), "app1234567890abcd");
    assert.throws(() => validateAirtableBaseId("not-a-base-id"));

    assert.equal(validateAirtableTableRef("Legal Register"), "Legal Register");
    assert.equal(validateAirtableTableRef("tbl1234567890abcd"), "tbl1234567890abcd");
    assert.throws(() => validateAirtableTableRef("."));
    assert.throws(() => validateAirtableTableRef("../other"));
    assert.throws(() => validateAirtableTableRef("Table/Inject"));
    assert.throws(() => validateAirtableTableRef("Table?a=1"));

    assert.equal(validateAirtableRecordId("rec1234567890abcd"), "rec1234567890abcd");
    assert.throws(() => validateAirtableRecordId("bad-rec"));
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
        () => fetchJsonStrict(`${mock.origin}/redirect`, { secretsToRedact: ["pat_secret_123456"] }),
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

describe("Airtable idempotent batch upsert builder & Asia/Ho_Chi_Minh date default", () => {
  it("builds safe Airtable fields, excludes asOfDate from Sync Hash, and chunks batches <= 10", () => {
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

    const fields = buildAirtableRecordFields(record);
    assert.equal(fields["Source URL"], null);
    assert.equal(fields["Drift Alert"], true);
    assert.equal(fields["Compliance Status"], "Drift Alert");
    assert.ok(fields.Disclaimer.includes(BILINGUAL_DISCLAIMER.en));
    assert.ok(fields.Disclaimer.includes(BILINGUAL_DISCLAIMER.vi));

    const hash1 = computeSyncHash(record);
    const hashNextDay = computeSyncHash({ ...record, asOfDate: "2026-12-23" });
    assert.equal(hash1, hashNextDay);
    assert.notEqual(
      hash1,
      computeSyncHash({ ...record, effectivenessStatus: "effective", hasDriftAlert: false })
    );

    const manyRecords = Array.from({ length: 12 }, (_, idx) => ({
      ...record,
      externalKey: `law:vn/nd/2020/${idx + 10}-nd-cp`,
      itemType: "Law",
      reference: `vn/nd/2020/${idx + 10}-nd-cp`,
      sourceUrl: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
    }));

    const chunks = chunkRecords(manyRecords);
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].length, AIRTABLE_MAX_BATCH_SIZE);
    assert.equal(chunks[1].length, 2);

    const plan = buildAirtableBatchUpsertPlan(manyRecords, new Map());
    assert.equal(plan.createBatches.length, 2);
    assert.equal(plan.createBatches[0].body.records.length, 10);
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

describe("End-to-end loopback sync lifecycle (consecutive-date idempotency + 10-record batching)", () => {
  it("skips PATCH on consecutive dates when legal state is unchanged, and updates on real changes", async () => {
    let lawStatus = "effective";
    let procDrift = true;
    let evftaRatePct = 0;
    let evftaRateText = "0%";

    const airtableRows = new Map();
    const airtableOps = [];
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

    const tableUrlPath = `/v0/${TEST_BASE_ID}/${encodeURIComponent(TEST_TABLE_NAME)}`;
    const airtableMock = await startLoopbackServer(async (req, res) => {
      assert.equal(req.headers.authorization, "Bearer pat_loopback_test_token");
      const reqUrl = new URL(req.url, "http://127.0.0.1");

      if (req.method === "GET" && reqUrl.pathname === tableUrlPath) {
        airtableOps.push({ op: "list" });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ records: Array.from(airtableRows.values()) }));
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === tableUrlPath) {
        const body = JSON.parse(await readRequestBody(req));
        assert.ok(body.records.length <= AIRTABLE_MAX_BATCH_SIZE);
        const created = body.records.map((entry) => {
          const id = `rec${String(nextRecNum++).padStart(14, "0")}`;
          const stored = { id, fields: entry.fields };
          airtableRows.set(id, stored);
          return stored;
        });
        airtableOps.push({ op: "create", count: created.length });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ records: created }));
        return;
      }

      if (req.method === "PATCH" && reqUrl.pathname === tableUrlPath) {
        const body = JSON.parse(await readRequestBody(req));
        assert.ok(body.records.length <= AIRTABLE_MAX_BATCH_SIZE);
        const updated = body.records.map((entry) => {
          const stored = { id: entry.id, fields: entry.fields };
          airtableRows.set(entry.id, stored);
          return stored;
        });
        airtableOps.push({ op: "update", count: updated.length });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ records: updated }));
        return;
      }

      res.writeHead(404);
      res.end(JSON.stringify({ error: "not_found" }));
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
      syncWatchlistToAirtable({
        watchlist,
        asOfDate,
        dosApiKey: "dos_sk_loopback_test_key",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        airtablePat: "pat_loopback_test_token",
        airtableBaseId: TEST_BASE_ID,
        airtableTableName: TEST_TABLE_NAME,
        airtableBaseUrl: `${airtableMock.origin}/v0`,
        allowLoopback: true,
      });

    try {
      // Day 1 (2026-12-22): 1 batch POST creates all 4 rows, 0 PATCH
      const day1 = await runOn("2026-12-22");
      assert.equal(day1.counts.created, 4);
      assert.equal(day1.counts.updated, 0);
      assert.equal(day1.counts.unchanged, 0);
      assert.equal(day1.counts.driftAlerts, 1);
      assert.equal(day1.batchStats.createBatchCount, 1);
      assert.equal(day1.batchStats.updateBatchCount, 0);
      assert.equal(airtableOps.filter((o) => o.op === "update").length, 0);

      // Verify HS EVFTA row uses per-regime EVFTA decree (116-nd-cp)
      const hsRow = Array.from(airtableRows.values()).find(
        (r) => r.fields["External Key"] === "hs:09012110:EVFTA"
      );
      assert.ok(hsRow);
      assert.ok(hsRow.fields["Tariff Summary"].includes("vn/nd/2022/116-nd-cp"));
      assert.equal(hsRow.fields["Valid Range"], "2026-01-01 -> 2027-12-31");
      assert.equal(hsRow.fields["Source URL"], "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=116");

      // Day 2 (2026-12-23): unchanged legal state -> 4 unchanged, 0 PATCH calls
      const day2 = await runOn("2026-12-23");
      assert.equal(day2.counts.unchanged, 4);
      assert.equal(day2.counts.updated, 0);
      assert.equal(day2.batchStats.updateBatchCount, 0);
      assert.equal(airtableOps.filter((o) => o.op === "update").length, 0);

      // Day 3 (2026-12-24): unchanged legal state -> 4 unchanged, 0 PATCH calls
      const day3 = await runOn("2026-12-24");
      assert.equal(day3.counts.unchanged, 4);
      assert.equal(day3.counts.updated, 0);
      assert.equal(airtableOps.filter((o) => o.op === "update").length, 0);

      // Real legal state change across 3 items -> 1 batch PATCH updates 3 rows, 1 stays unchanged
      const oldHashes = new Map(day3.results.map((r) => [r.externalKey, r.syncHash]));
      lawStatus = "amended";
      procDrift = false;
      evftaRatePct = 5;
      evftaRateText = "5%";

      const day3Changed = await runOn("2026-12-24");
      assert.equal(day3Changed.counts.updated, 3);
      assert.equal(day3Changed.counts.unchanged, 1);
      assert.equal(day3Changed.batchStats.updateBatchCount, 1);
      assert.equal(airtableOps.filter((o) => o.op === "update").length, 1);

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
      await airtableMock.close();
    }
  });

  it("chunks 12 creates into 2 POST batches (10+2), paginates GET with offset, and chunks 12 updates into 2 PATCH batches (10+2)", async () => {
    let status = "effective";
    const stored = [];
    const postSizes = [];
    const patchSizes = [];
    let listCalls = 0;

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

    const tablePath = `/v0/${TEST_BASE_ID}/${encodeURIComponent(TEST_TABLE_NAME)}`;
    const airtableMock = await startLoopbackServer(async (req, res) => {
      const reqUrl = new URL(req.url, "http://127.0.0.1");
      if (req.method === "GET" && reqUrl.pathname === tablePath) {
        listCalls += 1;
        const offset = reqUrl.searchParams.get("offset");
        if (!offset && stored.length > 6) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ records: stored.slice(0, 6), offset: "page2" }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ records: offset === "page2" ? stored.slice(6) : stored }));
        return;
      }
      if (req.method === "POST" && reqUrl.pathname === tablePath) {
        const body = JSON.parse(await readRequestBody(req));
        postSizes.push(body.records.length);
        const created = body.records.map((entry) => {
          const rec = { id: `rec${String(stored.length + 1).padStart(14, "0")}`, fields: entry.fields };
          stored.push(rec);
          return rec;
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ records: created }));
        return;
      }
      if (req.method === "PATCH" && reqUrl.pathname === tablePath) {
        const body = JSON.parse(await readRequestBody(req));
        patchSizes.push(body.records.length);
        const updated = body.records.map((entry) => {
          const idx = stored.findIndex((r) => r.id === entry.id);
          const rec = { id: entry.id, fields: entry.fields };
          if (idx >= 0) stored[idx] = rec;
          return rec;
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ records: updated }));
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
      const r1 = await syncWatchlistToAirtable({
        watchlist,
        dosApiKey: "dos_sk_batch_test",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        airtablePat: "pat_batch_test_token",
        airtableBaseId: TEST_BASE_ID,
        airtableTableName: TEST_TABLE_NAME,
        airtableBaseUrl: `${airtableMock.origin}/v0`,
        allowLoopback: true,
      });
      assert.equal(r1.counts.created, 12);
      assert.deepEqual(postSizes, [10, 2]);
      assert.deepEqual(patchSizes, []);

      // Paginated GET across 2 pages -> all 12 unchanged on next date
      const r2 = await syncWatchlistToAirtable({
        watchlist,
        asOfDate: "2026-12-23",
        dosApiKey: "dos_sk_batch_test",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        airtablePat: "pat_batch_test_token",
        airtableBaseId: TEST_BASE_ID,
        airtableTableName: TEST_TABLE_NAME,
        airtableBaseUrl: `${airtableMock.origin}/v0`,
        allowLoopback: true,
      });
      assert.equal(r2.counts.unchanged, 12);
      assert.ok(listCalls >= 3); // 1 initial + 2 paginated pages
      assert.deepEqual(patchSizes, []);

      // Real change -> 2 PATCH batches (10 + 2)
      status = "amended";
      const r3 = await syncWatchlistToAirtable({
        watchlist,
        asOfDate: "2026-12-24",
        dosApiKey: "dos_sk_batch_test",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        airtablePat: "pat_batch_test_token",
        airtableBaseId: TEST_BASE_ID,
        airtableTableName: TEST_TABLE_NAME,
        airtableBaseUrl: `${airtableMock.origin}/v0`,
        allowLoopback: true,
      });
      assert.equal(r3.counts.updated, 12);
      assert.deepEqual(patchSizes, [10, 2]);
    } finally {
      await dosMock.close();
      await airtableMock.close();
    }
  });
});

describe("CLI offline dry-run, validation, edge cases, and Airtable Scripting Extension", () => {
  it("runs CLI --offline --json with #545 fixtures and zero network calls", () => {
    const cliPath = resolve(EXAMPLE_ROOT, "src/cli.mjs");
    const watchlistPath = resolve(EXAMPLE_ROOT, "watchlist.example.json");
    const res = spawnSync(process.execPath, [cliPath, "--offline", "--watchlist", watchlistPath, "--json"], {
      encoding: "utf8",
      env: { ...process.env, DOS_API_KEY: "", AIRTABLE_PAT: "" },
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
  });

  it("rejects malformed/duplicate watchlists and missing AIRTABLE_BASE_ID in live CLI mode", async () => {
    await assert.rejects(
      () => syncWatchlistToAirtable({ watchlist: { unknown_key: [] }, offline: true }),
      /Unknown watchlist key/i
    );
    await assert.rejects(
      () =>
        syncWatchlistToAirtable({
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
        AIRTABLE_PAT: "pat_dummy",
        AIRTABLE_BASE_ID: "",
      },
    });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /AIRTABLE_BASE_ID/i);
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

  it("executes scripts/airtable-scripting-extension.js with identical SHA-256 Sync Hash and consecutive-date idempotency", async () => {
    const scriptSource = readFileSync(
      resolve(EXAMPLE_ROOT, "scripts/airtable-scripting-extension.js"),
      "utf8"
    );
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const loader = new AsyncFunction(
      "base",
      "input",
      "output",
      "remoteFetchAsync",
      `${scriptSource}\nreturn { runAirtableLegalRegisterSync, computeSyncHash, sha256HexSync };`
    );

    const rows = [
      {
        id: "rec00000000000001",
        cells: {
          Name: "Nghị định 123/2020/NĐ-CP",
          "External Key": "law:vn/nd/2020/123-nd-cp/art-10",
          Owner: "Tax",
          "Sync Hash": "",
        },
        getCellValueAsString(col) {
          return String(this.cells[col] ?? "");
        },
      },
      {
        id: "rec00000000000002",
        cells: {
          Name: "Đăng ký thành lập công ty cổ phần",
          "External Key": "tthc:2.002043",
          Owner: "CorpSec",
          "Sync Hash": "",
        },
        getCellValueAsString(col) {
          return String(this.cells[col] ?? "");
        },
      },
      {
        id: "rec00000000000003",
        cells: {
          Name: "Cà phê rang",
          "External Key": "hs:09012110:EVFTA",
          Owner: "Customs",
          "Sync Hash": "",
        },
        getCellValueAsString(col) {
          return String(this.cells[col] ?? "");
        },
      },
    ];

    let updateCalls = 0;
    let lawStatus = "effective";
    const markdownLogs = [];

    const mockTable = {
      async selectRecordsAsync() {
        return { records: rows };
      },
      async updateRecordsAsync(batch) {
        updateCalls += 1;
        for (const item of batch) {
          const target = rows.find((r) => r.id === item.id);
          if (target) {
            target.cells["Sync Hash"] = item.fields["Sync Hash"];
            target.cells["Drift Alert"] = item.fields["Drift Alert"];
          }
        }
      },
    };
    const mockBase = { getTable: () => mockTable };
    const mockInput = { secret: (name) => (name === "DOS_API_KEY" ? "dos_sk_script_test" : "") };
    const mockOutput = { markdown: (text) => markdownLogs.push(text) };
    const mockRemoteFetch = async (url, init) => {
      assert.equal(init.redirect, "manual");
      const parsed = new URL(url);
      assert.equal(parsed.origin, "https://api.dos.ai");
      if (parsed.pathname === "/v1/law/effectiveness") {
        const body = JSON.parse(init.body);
        return new Response(
          JSON.stringify({
            uri: body.doc_uri_or_node_uri,
            as_of_date: body.as_of_date,
            effectiveness_status: lawStatus,
            valid_range: ["2022-07-01", null],
            modifying_edges: [],
            warnings: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (parsed.pathname === "/v1/law/procedures/2.002043") {
        return new Response(
          JSON.stringify({
            procedure_code: "2.002043",
            name: "Đăng ký thành lập công ty cổ phần",
            decision_date: "2024-02-01",
            source_url:
              "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
            legal_basis_count: 1,
            linked_legal_basis_count: 1,
            has_drift_alert: true,
            as_of_date: parsed.searchParams.get("as_of_date"),
            legal_bases: [
              {
                doc_number: "01/2021/NĐ-CP",
                effectiveness_status: "expired",
                is_partially_repealed: false,
                drift_alert: true,
                drift_severity: "expired",
                drift_message: "Replaced by 168/2025/NĐ-CP",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (parsed.pathname === "/v1/law/hs-codes/09012110") {
        return new Response(
          JSON.stringify({
            code: "09012110",
            code_formatted: "0901.21.10",
            description_vi: "Cà phê rang",
            source_doc_uri: "vn/nd/2023/26-nd-cp",
            source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=26",
            valid_range: ["2026-01-01", "2026-12-31"],
            mfn_rate_pct: 15,
            mfn_rate_text: "15%",
            best_fta_regime: "EVFTA",
            best_fta_rate_pct: 0,
            best_fta_rate_text: "0%",
            best_fta_co_form: "EUR.1",
            rates: [
              {
                regime: "EVFTA",
                rate_pct: 0,
                rate_text: "0%",
                co_form: "EUR.1",
                source_doc_uri: "vn/nd/2022/116-nd-cp",
                source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=116",
                valid_range: ["2026-01-01", "2027-12-31"],
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response("{}", { status: 404 });
    };

    const exported = await loader(undefined, undefined, undefined, mockRemoteFetch);

    // Pure-JS SHA-256 must match Node.js node:crypto computeSyncHash bit-for-bit (including UTF-8 Vietnamese!)
    const sampleRec = {
      itemType: "Law",
      externalKey: "law:vn/nd/2020/123-nd-cp/art-10",
      name: "Nghị định 123/2020/NĐ-CP",
      reference: "vn/nd/2020/123-nd-cp/art-10",
      owner: "Tax",
      asOfDate: "2026-12-22",
      effectivenessStatus: "effective",
      validRange: "2022-07-01 -> present",
      hasDriftAlert: false,
      driftSummary: "No drift detected — statute is effective at as_of_date.",
      tariffSummary: "",
      sourceUrl: null,
    };
    assert.equal(exported.computeSyncHash(sampleRec), computeSyncHash(sampleRec));

    // Day 1: updates all 3 rows in 1 batch
    const s1 = await exported.runAirtableLegalRegisterSync({
      airtableBase: mockBase,
      airtableInput: mockInput,
      airtableOutput: mockOutput,
      httpFetch: mockRemoteFetch,
      asOfDate: "2026-12-22",
    });
    assert.equal(s1.updated, 3);
    assert.equal(s1.unchanged, 0);
    assert.equal(s1.driftAlerts, 1);
    assert.equal(updateCalls, 1);
    assert.equal(rows[0].cells["Sync Hash"], computeSyncHash(sampleRec));

    // Day 2: identical legal state -> 0 updates across all 3 item types
    const s2 = await exported.runAirtableLegalRegisterSync({
      airtableBase: mockBase,
      airtableInput: mockInput,
      airtableOutput: mockOutput,
      httpFetch: mockRemoteFetch,
      asOfDate: "2026-12-23",
    });
    assert.equal(s2.updated, 0);
    assert.equal(s2.unchanged, 3);
    assert.equal(updateCalls, 1);

    // Day 3: real status change on Law -> updates exactly 1 row
    lawStatus = "amended";
    const s3 = await exported.runAirtableLegalRegisterSync({
      airtableBase: mockBase,
      airtableInput: mockInput,
      airtableOutput: mockOutput,
      httpFetch: mockRemoteFetch,
      asOfDate: "2026-12-24",
    });
    assert.equal(s3.updated, 1);
    assert.equal(s3.unchanged, 2);
    assert.equal(s3.driftAlerts, 2);
    assert.equal(updateCalls, 2);
    assert.ok(markdownLogs.some((m) => m.includes("Not legal advice")));

    // Failure path: 401 on one row does NOT silently pass — flushes prior updates, redacts secret, and throws
    const failRows = [
      {
        id: "rec00000000000011",
        cells: {
          Name: "Valid Law",
          "External Key": "law:vn/nd/2020/123-nd-cp/art-10",
          Owner: "Tax",
          "Sync Hash": "",
        },
        getCellValueAsString(col) {
          return String(this.cells[col] ?? "");
        },
      },
      {
        id: "rec00000000000012",
        cells: {
          Name: "Failing Procedure",
          "External Key": "tthc:1.001193",
          Owner: "Civil",
          "Sync Hash": "",
        },
        getCellValueAsString(col) {
          return String(this.cells[col] ?? "");
        },
      },
    ];
    let failFlushes = 0;
    const failLogs = [];
    const failTable = {
      async selectRecordsAsync() {
        return { records: failRows };
      },
      async updateRecordsAsync(batch) {
        failFlushes += batch.length;
      },
    };
    const failFetch = async (url) => {
      if (url.includes("/effectiveness")) {
        return new Response(
          JSON.stringify({
            uri: "vn/nd/2020/123-nd-cp/art-10",
            as_of_date: "2026-12-24",
            effectiveness_status: "effective",
            valid_range: ["2022-07-01", null],
            modifying_edges: [],
            warnings: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response("Unauthorized key dos_sk_script_secret_999", { status: 401 });
    };

    await assert.rejects(
      () =>
        exported.runAirtableLegalRegisterSync({
          airtableBase: { getTable: () => failTable },
          airtableInput: { secret: () => "dos_sk_script_secret_999" },
          airtableOutput: { markdown: (t) => failLogs.push(t) },
          httpFetch: failFetch,
          asOfDate: "2026-12-24",
          flushBatchSize: 1,
          failOnErrors: true,
        }),
      (err) => {
        assert.match(err.message, /completed with 1 error/i);
        assert.ok(!err.message.includes("dos_sk_script_secret_999"));
        return true;
      }
    );
    assert.equal(failFlushes, 1, "Succeeded rows must still flush before throwing on row errors");
    assert.ok(failLogs.some((m) => m.includes("#### Errors (1)") && !m.includes("dos_sk_script_secret_999")));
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

    const report = await syncWatchlistToAirtable({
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
    const hsOffline = await syncWatchlistToAirtable({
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
    const run = await syncWatchlistToAirtable({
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
