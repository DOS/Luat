import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  redactSecrets,
  sanitizeDvcqgUrl,
  validateDosLawBaseUrl,
  validateLarkApiBaseUrl,
} from "../examples/lark-base-legal-sync/src/security.mjs";
import {
  LARK_MAX_BATCH_SIZE,
  buildLarkBatchUpsertPlan,
  computeSyncHash,
} from "../examples/lark-base-legal-sync/src/lark-client.mjs";
import {
  formatVietnamIsoDate,
  syncWatchlistToLarkBase,
  validateWatchlist,
} from "../examples/lark-base-legal-sync/src/sync.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "lark-base-legal-sync");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const HARDCODED_SECRET_RE = /\b(?:dos_sk|ntn|secret)_[A-Za-z0-9]{20,}\b|\bcli_[a-f0-9]{16,}\b/;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;

const REQUIRED_FILES = [
  "package.json",
  ".env.example",
  "watchlist.example.json",
  "README.md",
  "README.vi.md",
  "src/security.mjs",
  "src/dos-client.mjs",
  "src/lark-client.mjs",
  "src/sync.mjs",
  "src/cli.mjs",
  "test/lark-base-legal-sync.test.mjs",
];

function collectFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

describe("examples/lark-base-legal-sync repo-level contract", () => {
  it("contains all required starter files and valid zero-dependency package.json at 0.45.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/lark-base-legal-sync/${rel}`
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.version, "0.45.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(Object.keys(pkg.dependencies || {}).length, 0, "Starter must have zero runtime dependencies");
    assert.equal(Object.keys(pkg.devDependencies || {}).length, 0, "Starter must have zero devDependencies");
  });

  it("has zero retired hosts, obsolete TTHC codes, or hardcoded secrets and includes bilingual disclaimers", () => {
    const files = collectFiles(STARTER_DIR);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(text), `Retired host found in ${file}`);
      assert.ok(!HARDCODED_SECRET_RE.test(text), `Possible hardcoded secret found in ${file}`);
      assert.ok(!OBSOLETE_TTHC_CODE_RE.test(text), `Obsolete/mismatched TTHC code found in ${file}`);
    }

    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");
    for (const doc of [readmeEn, readmeVi]) {
      assert.ok(doc.includes("https://api.dos.ai/v1/law"));
      assert.ok(doc.includes("https://open.larksuite.com/open-apis/bitable/v1/"));
      assert.ok(doc.includes("https://dichvucong.gov.vn/"));
      assert.ok(doc.includes("1.001193"));
      assert.ok(doc.includes("1.004602"));
      assert.ok(doc.includes("2.002043"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
    }
    assert.ok(/Not legal advice/i.test(readmeEn));
    assert.ok(/Không phải tư vấn pháp lý/i.test(readmeVi));
  });

  it("enforces allowlists, redaction, #545 offline fixtures, and batch payload planning", async () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateLarkApiBaseUrl("https://open.larksuite.com/open-apis/"),
      "https://open.larksuite.com/open-apis"
    );
    assert.equal(sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home"), "https://dichvucong.gov.vn/p/home");
    assert.equal(sanitizeDvcqgUrl("https://evil.example.com/p/home"), null);

    const leaked = redactSecrets(
      "err dos_sk_sample123 cli_sample456 appSecretSample789 t-sampleToken0001",
      ["dos_sk_sample123", "cli_sample456", "appSecretSample789", "t-sampleToken0001"]
    );
    assert.ok(!leaked.includes("dos_sk_sample123"));
    assert.ok(!leaked.includes("cli_sample456"));
    assert.ok(!leaked.includes("appSecretSample789"));
    assert.ok(!leaked.includes("t-sampleToken0001"));

    const watchlist = JSON.parse(readFileSync(join(STARTER_DIR, "watchlist.example.json"), "utf8"));
    const report = await syncWatchlistToLarkBase({ watchlist, offline: true });

    assert.equal(report.mode, "offline_dry_run");
    assert.equal(report.counts.total, 6);
    assert.equal(report.counts.errors, 0);
    assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

    const byKey = new Map(report.results.map((r) => [r.externalKey, r]));
    assert.ok(byKey.get("tthc:1.001193")?.payload.fields["Source URL"].link.includes("ma_thu_tuc=1.001193"));
    assert.ok(byKey.get("tthc:1.004602")?.payload.fields["Source URL"].link.includes("ma_thu_tuc=1.004602"));
    const expiredProc = byKey.get("tthc:2.002043");
    assert.ok(expiredProc);
    assert.ok(expiredProc.payload.fields["Drift Summary"].includes("[expired] 01/2021/NĐ-CP"));
    assert.ok(expiredProc.payload.fields["Drift Summary"].includes("168/2025/NĐ-CP"));

    // Batch upsert builder caps each batch at 500 records
    const fiveHundredOne = Array.from({ length: 501 }, (_, i) => ({
      itemType: "Law",
      externalKey: `law:vn/nd/2020/${10 + i}-nd-cp`,
      name: `Decree ${10 + i}/2020`,
      reference: `vn/nd/2020/${10 + i}-nd-cp`,
      owner: "Legal",
      asOfDate: "2026-12-22",
      effectivenessStatus: "effective",
      validRange: "2022-07-01 -> present",
      hasDriftAlert: false,
      driftSummary: "OK",
      tariffSummary: "",
      sourceUrl: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
    }));
    const plan = buildLarkBatchUpsertPlan(fiveHundredOne, new Map());
    assert.equal(plan.createBatches.length, 2);
    assert.equal(plan.createBatches[0].body.records.length, LARK_MAX_BATCH_SIZE);
    assert.equal(plan.createBatches[1].body.records.length, 1);
  });

  it("keeps Sync Hash idempotent across consecutive dates, defaults asOfDate to Asia/Ho_Chi_Minh, and updates on real changes", async () => {
    const earlyMorningVn = new Date("2026-12-22T20:00:00Z");
    assert.equal(formatVietnamIsoDate(earlyMorningVn), "2026-12-23");
    assert.equal(
      validateWatchlist({ laws: [{ uri: "vn/nd/2020/123-nd-cp/art-10" }] }, null, earlyMorningVn).asOfDate,
      "2026-12-23"
    );

    let lawStatus = "effective";
    let procDrift = true;
    let evftaRatePct = 0;
    let evftaRateText = "0%";
    const stored = new Map();
    let batchUpdateCalls = 0;
    let seq = 1;

    const jsonRes = (obj) =>
      new Response(JSON.stringify(obj), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    const mockFetch = async (url, init = {}) => {
      const parsed = new URL(url);
      const method = (init.method || "GET").toUpperCase();
      const body = init.body ? JSON.parse(init.body) : null;

      if (parsed.origin === "https://api.dos.ai") {
        if (method === "POST" && parsed.pathname === "/v1/law/effectiveness") {
          return jsonRes({
            uri: body.doc_uri_or_node_uri,
            as_of_date: body.as_of_date,
            effectiveness_status: lawStatus,
            valid_range: ["2022-07-01", null],
            modifying_edges: [],
            warnings: [],
          });
        }
        if (method === "GET" && parsed.pathname === "/v1/law/procedures/2.002043") {
          return jsonRes({
            procedure_code: "2.002043",
            name: "Đăng ký thành lập công ty cổ phần",
            decision_date: "2024-02-01",
            source_url:
              "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
            legal_basis_count: 1,
            linked_legal_basis_count: 1,
            has_drift_alert: procDrift,
            as_of_date: parsed.searchParams.get("as_of_date"),
            legal_bases: [
              {
                doc_number: "01/2021/NĐ-CP",
                effectiveness_status: procDrift ? "expired" : "effective",
                is_partially_repealed: false,
                drift_alert: procDrift,
                drift_severity: procDrift ? "expired" : null,
                drift_message: procDrift ? "Replaced by 168/2025/NĐ-CP" : null,
              },
            ],
          });
        }
        if (method === "GET" && parsed.pathname === "/v1/law/hs-codes/09012110") {
          return jsonRes({
            code: "09012110",
            code_formatted: "0901.21.10",
            description_vi: "Cà phê rang",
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
          });
        }
      }

      if (parsed.origin === "https://open.larksuite.com") {
        if (method === "POST" && parsed.pathname === "/open-apis/auth/v3/tenant_access_token/internal") {
          return jsonRes({
            code: 0,
            msg: "ok",
            tenant_access_token: "t-mock_tenant_token_999",
            expire: 7200,
          });
        }
        if (method === "GET" && parsed.pathname.endsWith("/records")) {
          return jsonRes({
            code: 0,
            msg: "success",
            data: { has_more: false, items: Array.from(stored.values()) },
          });
        }
        if (method === "POST" && parsed.pathname.endsWith("/records/batch_create")) {
          const created = body.records.map((entry) => {
            const record_id = `recqwIwh${String(seq++).padStart(2, "0")}`;
            const rec = { record_id, fields: entry.fields };
            stored.set(record_id, rec);
            return rec;
          });
          return jsonRes({ code: 0, msg: "success", data: { records: created } });
        }
        if (method === "POST" && parsed.pathname.endsWith("/records/batch_update")) {
          batchUpdateCalls += 1;
          const updated = body.records.map((entry) => {
            const rec = { record_id: entry.record_id, fields: entry.fields };
            stored.set(entry.record_id, rec);
            return rec;
          });
          return jsonRes({ code: 0, msg: "success", data: { records: updated } });
        }
      }

      return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
    };

    const watchlist = {
      laws: [{ uri: "vn/nd/2020/123-nd-cp/art-10", label: "NĐ 123/2020 Điều 10", owner: "Tax" }],
      procedures: [{ code: "2.002043", label: "Đăng ký thành lập công ty cổ phần", owner: "CorpSec" }],
      hs_codes: [{ code: "0901.21.10", regime: "EVFTA", label: "Cà phê rang", owner: "Customs" }],
    };

    const syncDate = (asOfDate) =>
      syncWatchlistToLarkBase({
        watchlist,
        asOfDate,
        dosApiKey: "dos_sk_mock_key",
        larkAppId: "cli_mock_app_12345",
        larkAppSecret: "mock_lark_secret_value",
        larkAppToken: "bascn1234567890abcd",
        larkTableId: "tbl1234567890abcd",
        fetchImpl: mockFetch,
      });

    const r1 = await syncDate("2026-12-22");
    assert.equal(r1.counts.created, 3);
    assert.equal(batchUpdateCalls, 0);

    const r2 = await syncDate("2026-12-23");
    assert.equal(r2.counts.unchanged, 3);
    assert.equal(r2.counts.updated, 0);
    assert.equal(batchUpdateCalls, 0);

    const r3 = await syncDate("2026-12-24");
    assert.equal(r3.counts.unchanged, 3);
    assert.equal(r3.counts.updated, 0);
    assert.equal(batchUpdateCalls, 0);

    const oldHashes = new Map(r3.results.map((r) => [r.externalKey, r.syncHash]));
    lawStatus = "amended";
    procDrift = false;
    evftaRatePct = 5;
    evftaRateText = "5%";

    const r4 = await syncDate("2026-12-24");
    assert.equal(r4.counts.updated, 3);
    assert.equal(batchUpdateCalls, 1);
    for (const item of r4.results) {
      assert.notEqual(item.syncHash, oldHashes.get(item.externalKey));
    }

    const baseRecord = {
      itemType: "Law",
      externalKey: "law:vn/nd/2020/123-nd-cp/art-10",
      name: "NĐ 123/2020",
      reference: "vn/nd/2020/123-nd-cp/art-10",
      owner: "Tax",
      asOfDate: "2026-12-22",
      effectivenessStatus: "effective",
      validRange: "2022-07-01 -> present",
      hasDriftAlert: false,
      driftSummary: "No drift",
      tariffSummary: "",
      sourceUrl: null,
    };
    assert.equal(computeSyncHash(baseRecord), computeSyncHash({ ...baseRecord, asOfDate: "2026-12-24" }));
  });
});
