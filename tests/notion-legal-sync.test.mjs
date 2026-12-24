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
  validateNotionBaseUrl,
} from "../examples/notion-legal-sync/src/security.mjs";
import { buildNotionUpsertPayload, computeSyncHash } from "../examples/notion-legal-sync/src/notion-client.mjs";
import {
  formatVietnamIsoDate,
  syncWatchlistToNotion,
  validateWatchlist,
} from "../examples/notion-legal-sync/src/sync.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "notion-legal-sync");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const HARDCODED_SECRET_RE = /\b(?:dos_sk|ntn|secret)_[A-Za-z0-9]{20,}\b/;

const REQUIRED_FILES = [
  "package.json",
  ".env.example",
  "watchlist.example.json",
  "README.md",
  "README.vi.md",
  "src/security.mjs",
  "src/dos-client.mjs",
  "src/notion-client.mjs",
  "src/sync.mjs",
  "src/cli.mjs",
  "test/notion-legal-sync.test.mjs",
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

describe("examples/notion-legal-sync repo-level contract", () => {
  it("contains all required starter files and valid zero-dependency package.json at 0.41.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(existsSync(join(STARTER_DIR, rel)), `Missing required file: examples/notion-legal-sync/${rel}`);
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.version, "0.41.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(Object.keys(pkg.dependencies || {}).length, 0, "Starter must have zero runtime dependencies");
    assert.equal(Object.keys(pkg.devDependencies || {}).length, 0, "Starter must have zero devDependencies");
  });

  it("has zero retired hosts or hardcoded secrets and includes bilingual EN/VI disclaimers", () => {
    const files = collectFiles(STARTER_DIR);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(text), `Retired host found in ${file}`);
      assert.ok(!HARDCODED_SECRET_RE.test(text), `Possible hardcoded secret found in ${file}`);
    }

    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");
    assert.ok(readmeEn.includes("https://api.dos.ai/v1/law"));
    assert.ok(readmeEn.includes("https://api.notion.com/v1"));
    assert.ok(readmeEn.includes("https://dichvucong.gov.vn/"));
    assert.ok(/Not legal advice/i.test(readmeEn));

    assert.ok(readmeVi.includes("https://api.dos.ai/v1/law"));
    assert.ok(readmeVi.includes("https://api.notion.com/v1"));
    assert.ok(readmeVi.includes("https://dichvucong.gov.vn/"));
    assert.ok(/Không phải tư vấn pháp lý/i.test(readmeVi));
  });

  it("enforces allowlists, redaction, and offline dry-run idempotent upsert payloads", async () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(validateNotionBaseUrl("https://api.notion.com/v1"), "https://api.notion.com/v1");
    assert.equal(sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home"), "https://dichvucong.gov.vn/p/home");
    assert.equal(sanitizeDvcqgUrl("https://evil.example.com/p/home"), null);

    const leaked = redactSecrets("err dos_sk_sample123 ntn_sample456", ["dos_sk_sample123", "ntn_sample456"]);
    assert.ok(!leaked.includes("dos_sk_sample123"));
    assert.ok(!leaked.includes("ntn_sample456"));

    const watchlist = JSON.parse(readFileSync(join(STARTER_DIR, "watchlist.example.json"), "utf8"));
    const report = await syncWatchlistToNotion({
      watchlist,
      offline: true,
    });

    assert.equal(report.mode, "offline_dry_run");
    assert.equal(report.counts.total, 4);
    assert.equal(report.counts.errors, 0);
    assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

    const samplePayload = buildNotionUpsertPayload("12345678-1234-1234-1234-1234567890ab", {
      itemType: "Law",
      externalKey: "law:vn/nd/2020/123-nd-cp/art-10",
      name: "NĐ 123/2020 Điều 10",
      reference: "vn/nd/2020/123-nd-cp/art-10",
      owner: "Tax",
      asOfDate: "2026-07-01",
      effectivenessStatus: "effective",
      validRange: "2022-07-01 -> present",
      hasDriftAlert: false,
      driftSummary: "OK",
      tariffSummary: "",
      sourceUrl: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
    });
    assert.equal(samplePayload.externalKey, "law:vn/nd/2020/123-nd-cp/art-10");
    assert.equal(samplePayload.createPayload.properties["Source URL"].url, "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx");
  });

  it("keeps Sync Hash idempotent across consecutive dates, defaults asOfDate to Asia/Ho_Chi_Minh, and updates on real changes", async () => {
    // Default asOfDate uses Asia/Ho_Chi_Minh (UTC+7): 2026-12-22T20:00:00Z -> 2026-12-23 in Vietnam
    const earlyMorningVn = new Date("2026-12-22T20:00:00Z");
    assert.equal(formatVietnamIsoDate(earlyMorningVn), "2026-12-23");
    assert.equal(
      validateWatchlist({ laws: [{ uri: "vn/nd/2020/123-nd-cp/art-10" }] }, null, earlyMorningVn).asOfDate,
      "2026-12-23"
    );

    // Offline fixture marks Decree 01/2021/NĐ-CP as expired (replaced by 168/2025/NĐ-CP from 2025-07-01)
    const exampleWatchlist = JSON.parse(readFileSync(join(STARTER_DIR, "watchlist.example.json"), "utf8"));
    const offlineReport = await syncWatchlistToNotion({
      watchlist: exampleWatchlist,
      asOfDate: "2026-12-22",
      offline: true,
    });
    const procItem = offlineReport.results.find((r) => r.itemType === "TTHC Procedure");
    assert.ok(procItem);
    const procSummary = procItem.payload.properties["Drift Summary"].rich_text.map((c) => c.text.content).join("");
    assert.ok(procSummary.includes("[expired] 01/2021/NĐ-CP"));
    assert.ok(procSummary.includes("168/2025/NĐ-CP"));

    // Live sync mock via fetchImpl across 2026-12-22, 2026-12-23, 2026-12-24
    let lawStatus = "effective";
    let procDrift = true;
    let evftaRatePct = 0;
    let evftaRateText = "0%";
    const pages = new Map();
    let patchCalls = 0;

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
        if (method === "GET" && parsed.pathname === "/v1/law/procedures/1.000123") {
          return jsonRes({
            procedure_code: "1.000123",
            name: "Đăng ký doanh nghiệp",
            decision_date: "2024-02-01",
            source_url: "https://dichvucong.gov.vn/p/home/dvc.html?ma=1.000123",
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

      if (parsed.origin === "https://api.notion.com") {
        if (method === "POST" && parsed.pathname.endsWith("/query")) {
          const key = body.filter?.rich_text?.equals;
          const found = pages.get(key);
          return jsonRes({ results: found ? [found] : [] });
        }
        if (method === "POST" && parsed.pathname === "/v1/pages") {
          const key = body.properties["External Key"].rich_text[0].text.content;
          const stored = { id: `page-${pages.size + 1}`, properties: body.properties };
          pages.set(key, stored);
          return jsonRes(stored);
        }
        if (method === "PATCH" && parsed.pathname.startsWith("/v1/pages/")) {
          patchCalls += 1;
          const pageId = parsed.pathname.slice("/v1/pages/".length);
          const key = body.properties["External Key"].rich_text[0].text.content;
          const stored = { id: pageId, properties: body.properties };
          pages.set(key, stored);
          return jsonRes(stored);
        }
      }

      return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
    };

    const watchlist = {
      laws: [{ uri: "vn/nd/2020/123-nd-cp/art-10", label: "NĐ 123/2020 Điều 10", owner: "Tax" }],
      procedures: [{ code: "1.000123", label: "Đăng ký doanh nghiệp", owner: "CorpSec" }],
      hs_codes: [{ code: "0901.21.10", regime: "EVFTA", label: "Cà phê rang", owner: "Customs" }],
    };

    const syncDate = (asOfDate) =>
      syncWatchlistToNotion({
        watchlist,
        asOfDate,
        dosApiKey: "dos_sk_mock_key",
        notionToken: "ntn_mock_token",
        notionDatabaseId: "12345678-1234-1234-1234-1234567890ab",
        fetchImpl: mockFetch,
      });

    const r1 = await syncDate("2026-12-22");
    assert.equal(r1.counts.created, 3);
    assert.equal(patchCalls, 0);

    const r2 = await syncDate("2026-12-23");
    assert.equal(r2.counts.unchanged, 3);
    assert.equal(r2.counts.updated, 0);
    assert.equal(patchCalls, 0);

    const r3 = await syncDate("2026-12-24");
    assert.equal(r3.counts.unchanged, 3);
    assert.equal(r3.counts.updated, 0);
    assert.equal(patchCalls, 0);

    // Real changes trigger updates and new hashes
    const oldHashes = new Map(r3.results.map((r) => [r.externalKey, r.syncHash]));
    lawStatus = "amended";
    procDrift = false;
    evftaRatePct = 5;
    evftaRateText = "5%";

    const r4 = await syncDate("2026-12-24");
    assert.equal(r4.counts.updated, 3);
    assert.equal(patchCalls, 3);
    for (const item of r4.results) {
      assert.notEqual(item.syncHash, oldHashes.get(item.externalKey));
    }

    // Direct computeSyncHash invariance check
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
