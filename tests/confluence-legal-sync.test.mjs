import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  redactSecrets,
  sanitizeDvcqgUrl,
  sanitizeLuatAppUrl,
  validateConfluenceBaseUrl,
  validateDosLawBaseUrl,
} from "../examples/confluence-legal-sync/src/security.mjs";
import {
  computePageSyncHash,
  extractSyncHashFromStorage,
  renderConfluenceStorageXhtml,
} from "../examples/confluence-legal-sync/src/xhtml.mjs";
import {
  formatVietnamIsoDate,
  syncWatchlistToConfluence,
  validateWatchlist,
} from "../examples/confluence-legal-sync/src/sync.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "confluence-legal-sync");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const HARDCODED_SECRET_RE = /\b(?:dos_sk|ntn|secret)_[A-Za-z0-9]{20,}\b|\bAT(?:ATT|CTT)3x[A-Za-z0-9]{20,}\b/;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;

const REQUIRED_FILES = [
  "package.json",
  ".env.example",
  "watchlist.example.json",
  "README.md",
  "README.vi.md",
  "src/security.mjs",
  "src/dos-client.mjs",
  "src/xhtml.mjs",
  "src/confluence-client.mjs",
  "src/sync.mjs",
  "src/cli.mjs",
  "test/confluence-legal-sync.test.mjs",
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

describe("examples/confluence-legal-sync repo-level contract", () => {
  it("contains all required starter files and valid zero-dependency package.json at 0.53.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/confluence-legal-sync/${rel}`
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.version, "0.53.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(
      Object.keys(pkg.dependencies || {}).length,
      0,
      "Starter must have zero runtime dependencies"
    );
    assert.equal(
      Object.keys(pkg.devDependencies || {}).length,
      0,
      "Starter must have zero devDependencies"
    );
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
      assert.ok(doc.includes("atlassian.net/wiki/api/v2/pages"));
      assert.ok(doc.includes("https://dichvucong.gov.vn/"));
      assert.ok(doc.includes("https://luat.app/"));
      assert.ok(doc.includes("1.001193"));
      assert.ok(doc.includes("1.004602"));
      assert.ok(doc.includes("2.002043"));
      assert.ok(doc.includes("01/2021/NĐ-CP"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
      assert.ok(doc.includes("VBHN"));
    }
    assert.ok(/Not legal advice/i.test(readmeEn));
    assert.ok(/Không phải tư vấn pháp lý/i.test(readmeVi));
  });

  it("enforces allowlists, secret redaction, XSS-safe XHTML rendering, and #545 offline fixtures", async () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateConfluenceBaseUrl("https://acme-legal.atlassian.net/wiki/api/v2/"),
      "https://acme-legal.atlassian.net/wiki/api/v2"
    );
    assert.throws(() => validateConfluenceBaseUrl("https://evil.example.com/wiki/api/v2"));
    assert.equal(sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home"), "https://dichvucong.gov.vn/p/home");
    assert.equal(sanitizeDvcqgUrl("https://evil.example.com/p/home"), null);
    assert.equal(sanitizeLuatAppUrl("https://luat.app/law/vn/nd/2025/168-nd-cp"), "https://luat.app/law/vn/nd/2025/168-nd-cp");
    assert.equal(sanitizeLuatAppUrl("https://evil.example.com/law"), null);

    const basicSample = Buffer.from("bot@example.com:cf_sample_token_001", "utf8").toString("base64");
    const leaked = redactSecrets(
      `err dos_sk_sample_123 Authorization: Basic ${basicSample} token=cf_sample_token_001`,
      ["dos_sk_sample_123", "cf_sample_token_001", basicSample]
    );
    assert.ok(!leaked.includes("dos_sk_sample_123"));
    assert.ok(!leaked.includes("cf_sample_token_001"));
    assert.ok(!leaked.includes(basicSample));

    // XSS escaping check
    const xssRendered = renderConfluenceStorageXhtml({
      pageTitle: `<script>alert("xss")</script>`,
      asOfDate: "2026-12-24",
      records: [
        {
          itemType: "Law",
          externalKey: "law:vn/nd/2021/01-nd-cp",
          reference: "vn/nd/2021/01-nd-cp",
          name: `<img src=x onerror=alert(1)>`,
          owner: "Legal",
          effectivenessStatus: "expired",
          validRange: "2021-01-04 -> 2025-06-30",
          hasDriftAlert: true,
          isVbhn: false,
          driftSummary: `</ac:rich-text-body><script>evil()</script>`,
          tariffSummary: "",
          luatUrl: "https://luat.app/law/vn/nd/2021/01-nd-cp",
          sourceUrl: "javascript:alert(1)",
        },
      ],
    });
    assert.ok(!/<script/i.test(xssRendered));
    assert.ok(!/<img/i.test(xssRendered));
    assert.ok(!/href="javascript:/i.test(xssRendered));

    const watchlist = JSON.parse(readFileSync(join(STARTER_DIR, "watchlist.example.json"), "utf8"));
    const report = await syncWatchlistToConfluence({ watchlist, offline: true });

    assert.equal(report.mode, "offline_dry_run");
    assert.equal(report.counts.total, 7);
    assert.equal(report.counts.errors, 0);
    assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

    const byKey = new Map(report.records.map((r) => [r.externalKey, r]));
    assert.equal(byKey.get("law:vn/nd/2021/01-nd-cp")?.effectivenessStatus, "expired");
    assert.ok(byKey.get("law:vn/nd/2021/01-nd-cp")?.driftSummary.includes("168/2025/NĐ-CP"));
    assert.ok(byKey.get("tthc:1.001193")?.sourceUrl.includes("ma_thu_tuc=1.001193"));
    assert.ok(byKey.get("tthc:1.004602")?.sourceUrl.includes("ma_thu_tuc=1.004602"));
    assert.ok(byKey.get("tthc:2.002043")?.driftSummary.includes("[expired] 01/2021/NĐ-CP"));
    assert.ok(byKey.get("tthc:2.002043")?.driftSummary.includes("168/2025/NĐ-CP"));
    assert.equal(extractSyncHashFromStorage(report.xhtml), report.syncHash);
  });

  it("keeps Sync Hash idempotent across consecutive dates, defaults asOfDate to Asia/Ho_Chi_Minh, and increments version on real changes", async () => {
    const earlyMorningVn = new Date("2026-12-22T20:00:00Z");
    assert.equal(formatVietnamIsoDate(earlyMorningVn), "2026-12-23");
    assert.equal(
      validateWatchlist({ laws: [{ uri: "vn/nd/2020/123-nd-cp/art-10" }] }, null, earlyMorningVn)
        .asOfDate,
      "2026-12-23"
    );

    let lawStatus = "effective";
    let procDrift = true;
    let evftaRatePct = 0;
    let evftaRateText = "0%";
    let storedPage = null;
    let putCalls = 0;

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
                drift_message: procDrift ? "Replaced by 168/2025/NĐ-CP effective 2025-07-01" : null,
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

      if (parsed.origin === "https://acme-legal.atlassian.net") {
        if (method === "GET" && parsed.pathname === "/wiki/api/v2/pages") {
          return jsonRes({ results: storedPage ? [storedPage] : [] });
        }
        if (method === "POST" && parsed.pathname === "/wiki/api/v2/pages") {
          storedPage = {
            id: "70001",
            spaceId: body.spaceId,
            status: "current",
            title: body.title,
            version: { number: 1 },
            body: { storage: { representation: "storage", value: body.body.value } },
          };
          return jsonRes(storedPage);
        }
        if (method === "PUT" && parsed.pathname === "/wiki/api/v2/pages/70001") {
          putCalls += 1;
          assert.equal(body.version.number, storedPage.version.number + 1);
          storedPage = {
            ...storedPage,
            title: body.title,
            version: { number: body.version.number },
            body: { storage: { representation: "storage", value: body.body.value } },
          };
          return jsonRes(storedPage);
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
      syncWatchlistToConfluence({
        watchlist,
        asOfDate,
        dosApiKey: "dos_sk_mock_key",
        confluenceBaseUrl: "https://acme-legal.atlassian.net/wiki/api/v2",
        confluenceEmail: "bot@example.com",
        confluenceApiToken: "cf_mock_token_123456",
        confluenceSpaceId: "123456",
        pageTitle: "Legal Watchlist",
        fetchImpl: mockFetch,
      });

    const r1 = await syncDate("2026-12-22");
    assert.equal(r1.page.action, "created");
    assert.equal(r1.page.versionNumber, 1);
    assert.equal(putCalls, 0);

    const r2 = await syncDate("2026-12-23");
    assert.equal(r2.page.action, "unchanged");
    assert.equal(r2.page.versionNumber, 1);
    assert.equal(putCalls, 0);

    const r3 = await syncDate("2026-12-24");
    assert.equal(r3.page.action, "unchanged");
    assert.equal(r3.page.versionNumber, 1);
    assert.equal(putCalls, 0);

    lawStatus = "amended";
    procDrift = false;
    evftaRatePct = 5;
    evftaRateText = "5%";

    const r4 = await syncDate("2026-12-24");
    assert.equal(r4.page.action, "updated");
    assert.equal(r4.page.previousVersion, 1);
    assert.equal(r4.page.versionNumber, 2);
    assert.equal(putCalls, 1);
    assert.notEqual(r4.syncHash, r3.syncHash);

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
      isVbhn: false,
      driftSummary: "No drift",
      tariffSummary: "",
      luatUrl: "https://luat.app/law/vn/nd/2020/123-nd-cp/art-10",
      sourceUrl: null,
    };
    assert.equal(
      computePageSyncHash([baseRecord], { pageTitle: "Legal Watchlist" }),
      computePageSyncHash([{ ...baseRecord, asOfDate: "2026-12-24" }], { pageTitle: "Legal Watchlist" })
    );
  });
});
