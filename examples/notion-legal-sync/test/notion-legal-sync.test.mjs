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
  validateCanonicalUri,
  validateDosLawBaseUrl,
  validateHsRegime,
  validateIsoDate,
  validateNotionBaseUrl,
  validateNotionDatabaseId,
  validateProcedureCodeOrSlug,
} from "../src/security.mjs";
import { DosLawClient } from "../src/dos-client.mjs";
import {
  buildNotionPageProperties,
  buildNotionUpsertPayload,
  computeSyncHash,
  NOTION_API_VERSION,
  toNotionRichText,
} from "../src/notion-client.mjs";
import { formatVietnamIsoDate, syncWatchlistToNotion, validateWatchlist } from "../src/sync.mjs";

const EXAMPLE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TEST_DB_ID = "12345678-1234-1234-1234-1234567890ab";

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
  it("enforces strict DOS Legal Core and Notion API base URL allowlists", () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateDosLawBaseUrl("https://beta-api.dos.ai/v1/law/"),
      "https://beta-api.dos.ai/v1/law"
    );
    assert.equal(validateNotionBaseUrl("https://api.notion.com/v1"), "https://api.notion.com/v1");

    // Rejects off-origin, non-allowlisted subdomain, metadata IP, plain HTTP, credentials, path traversal
    for (const badDos of [
      "https://legacy.dos.ai/v1/law",
      "https://evil.example.com/v1/law",
      "http://api.dos.ai/v1/law",
      "http://169.254.169.254/v1/law",
      "https://user:pass@api.dos.ai/v1/law",
      "https://api.dos.ai/v1/law/../admin",
      "https://api.dos.ai/v2/law",
      "http://127.0.0.1:8080/v1/law", // loopback blocked unless allowLoopback: true
    ]) {
      assert.throws(() => validateDosLawBaseUrl(badDos), /not allowlisted|path|credentials|traversal/i);
    }

    for (const badNotion of [
      "https://evil.notion.site/v1",
      "http://api.notion.com/v1",
      "https://user:pass@api.notion.com/v1",
      "https://api.notion.com/v2",
      "http://127.0.0.1:9000/v1",
    ]) {
      assert.throws(() => validateNotionBaseUrl(badNotion), /not allowlisted|path|credentials/i);
    }

    // Loopback allowed only when explicitly opted-in for tests
    assert.equal(
      validateDosLawBaseUrl("http://127.0.0.1:4321/v1/law", { allowLoopback: true }),
      "http://127.0.0.1:4321/v1/law"
    );
    assert.equal(
      validateNotionBaseUrl("http://127.0.0.1:4322/v1", { allowLoopback: true }),
      "http://127.0.0.1:4322/v1"
    );
  });

  it("sanitizes DVCQG and official Vietnamese legal portal URLs strictly", () => {
    assert.equal(
      sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet.html?ma=1.000123"),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet.html?ma=1.000123"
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

  it("redacts DOS_API_KEY, NOTION_TOKEN, and Bearer tokens from error messages", () => {
    const fakeDos = "dos_sk_test_999888777";
    const fakeNotion = "ntn_test_abc123xyz789";
    const raw = `Auth failed: Authorization: Bearer ${fakeDos} / Notion ${fakeNotion} / secret_legacyToken99999`;
    const redacted = redactSecrets(raw, [fakeDos, fakeNotion]);

    assert.ok(!redacted.includes(fakeDos));
    assert.ok(!redacted.includes(fakeNotion));
    assert.ok(!redacted.includes("secret_legacyToken99999"));
    assert.match(redacted, /Bearer \[REDACTED\]/);
    assert.match(redacted, /ntn_\[REDACTED\]/);
    assert.match(redacted, /secret_\[REDACTED\]/);
  });

  it("validates Canonical URIs, TTHC codes, HS codes, regimes, dates, and Notion DB IDs", () => {
    assert.equal(validateCanonicalUri("vn/nd/2020/123-nd-cp/art-10"), "vn/nd/2020/123-nd-cp/art-10");
    assert.throws(() => validateCanonicalUri("https://evil.com/vn/nd/2020/123"));

    assert.equal(validateProcedureCodeOrSlug("1.000123"), "1.000123");
    assert.equal(validateProcedureCodeOrSlug("2.002043.H26"), "2.002043.H26");
    assert.throws(() => validateProcedureCodeOrSlug("../etc/passwd"));

    assert.equal(normalizeHsCode("0901.21.10"), "09012110");
    assert.equal(normalizeHsCode("0901 21"), "090121");
    assert.throws(() => normalizeHsCode("09012")); // 5 digits invalid

    assert.equal(validateHsRegime("evfta"), "EVFTA");
    assert.throws(() => validateHsRegime("INVALID_FTA"));

    assert.equal(validateIsoDate("2026-07-01"), "2026-07-01");
    assert.throws(() => validateIsoDate("2026-02-30"));

    assert.equal(validateNotionDatabaseId("123456781234123412341234567890AB"), TEST_DB_ID);
    assert.throws(() => validateNotionDatabaseId("not-a-uuid"));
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
        () => fetchJsonStrict(`${mock.origin}/redirect`, { secretsToRedact: ["dos_sk_secret123"] }),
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

describe("Notion idempotent upsert payload builder", () => {
  it("chunks long rich_text safely, filters off-origin URLs, and includes bilingual disclaimers", () => {
    const longText = "A".repeat(4000);
    const chunks = toNotionRichText(longText);
    assert.equal(chunks.length, 3);
    for (const chunk of chunks) {
      assert.ok(chunk.text.content.length <= 1900);
    }

    const record = {
      itemType: "TTHC Procedure",
      externalKey: "tthc:1.000123",
      name: "Đăng ký doanh nghiệp",
      reference: "1.000123",
      owner: "Legal",
      asOfDate: "2026-07-01",
      effectivenessStatus: "drift_alert",
      validRange: "2024-01-01 -> present",
      hasDriftAlert: true,
      driftSummary: "[expired] 01/2021/NĐ-CP",
      tariffSummary: "",
      sourceUrl: "https://evil.example.com/phish", // must be stripped to null
    };

    const props = buildNotionPageProperties(record);
    assert.equal(props["Source URL"].url, null);
    assert.equal(props["Drift Alert"].checkbox, true);
    assert.equal(props["Compliance Status"].select.name, "Drift Alert");

    const disclaimerText = props.Disclaimer.rich_text.map((c) => c.text.content).join("");
    assert.ok(disclaimerText.includes(BILINGUAL_DISCLAIMER.en));
    assert.ok(disclaimerText.includes(BILINGUAL_DISCLAIMER.vi));

    const hash1 = computeSyncHash(record);
    const hash2 = computeSyncHash({ ...record });
    assert.equal(hash1, hash2);

    // Changing only asOfDate must NOT alter the Sync Hash
    const hashNextDay = computeSyncHash({ ...record, asOfDate: "2026-07-02" });
    assert.equal(hash1, hashNextDay);

    // Changing real legal state MUST alter the Sync Hash
    assert.notEqual(hash1, computeSyncHash({ ...record, effectivenessStatus: "effective", hasDriftAlert: false }));
    assert.notEqual(hash1, computeSyncHash({ ...record, driftSummary: "[amended] 01/2021/NĐ-CP" }));
    assert.notEqual(hash1, computeSyncHash({ ...record, tariffSummary: "Requested EVFTA: 5%" }));

    const payload = buildNotionUpsertPayload(TEST_DB_ID, record);
    assert.equal(payload.createPayload.parent.database_id, TEST_DB_ID);
    // Static bilingual disclaimer callout only — mutable drift lives in properties so PATCH never leaves stale body callouts
    assert.equal(payload.createPayload.children.length, 1);
  });

  it("defaults asOfDate in Asia/Ho_Chi_Minh (UTC+7) rather than UTC", () => {
    // 2026-12-22T20:00:00Z is 2026-12-23T03:00:00+07:00 in Vietnam (before 07:00 VN time)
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

describe("End-to-end loopback sync lifecycle (create -> unchanged -> update + dry-run)", () => {
  it("syncs laws, TTHC procedures, and HS/FTA tariffs idempotently against loopback mocks", async () => {
    let lawStatus = "effective";
    const notionPages = new Map();
    const notionOps = [];

    const dosMock = await startLoopbackServer(async (req, res) => {
      assert.equal(req.headers.authorization, "Bearer dos_sk_loopback_test_key");

      if (req.method === "POST" && req.url === "/v1/law/effectiveness") {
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
                      edge_id: "00000000-0000-4000-8000-000000000001",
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

      if (req.method === "GET" && req.url?.startsWith("/v1/law/procedures/1.000123")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            id: "00000000-0000-4000-8000-000000000002",
            dvcqg_id: "1000123",
            procedure_code: "1.000123",
            slug: "1-000123-dang-ky-doanh-nghiep",
            name: "Đăng ký thành lập doanh nghiệp",
            decision_date: "2024-02-01",
            promulgating_agency_name: "Bộ Kế hoạch và Đầu tư",
            source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma=1.000123",
            legal_basis_count: 2,
            linked_legal_basis_count: 2,
            has_drift_alert: true,
            as_of_date: "2026-07-01",
            legal_bases: [
              {
                id: "00000000-0000-4000-8000-000000000003",
                raw_code: "01/2021/NĐ-CP",
                doc_number: "01/2021/NĐ-CP",
                title: "Nghị định về đăng ký doanh nghiệp",
                ordinal: 1,
                doc_uri: "vn/nd/2021/01-nd-cp",
                effectiveness_status: "amended",
                is_partially_repealed: false,
                drift_alert: true,
                drift_severity: "amended",
                drift_message: "Linked decree amended since DVCQG publication.",
              },
            ],
          })
        );
        return;
      }

      if (req.method === "GET" && req.url?.startsWith("/v1/law/hs-codes/09012110")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: "09012110",
            code_formatted: "0901.21.10",
            description_vi: "Cà phê đã rang, chưa khử chất cafein",
            description_en: "Roasted coffee, not decaffeinated",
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
              {
                regime: "MFN",
                rate_pct: 15,
                rate_text: "15%",
                co_form: null,
                source_doc_uri: "vn/nd/2023/26-nd-cp",
                source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=26",
                valid_range: ["2026-01-01", "2026-12-31"],
              },
            ],
          })
        );
        return;
      }

      res.writeHead(404);
      res.end(JSON.stringify({ error: "not_found" }));
    });

    const notionMock = await startLoopbackServer(async (req, res) => {
      assert.equal(req.headers.authorization, "Bearer ntn_loopback_test_token");
      assert.equal(req.headers["notion-version"], NOTION_API_VERSION);

      if (req.method === "POST" && req.url === `/v1/databases/${TEST_DB_ID}/query`) {
        const body = JSON.parse(await readRequestBody(req));
        const key = body.filter?.rich_text?.equals;
        const found = notionPages.get(key);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ results: found ? [found] : [] }));
        return;
      }

      if (req.method === "POST" && req.url === "/v1/pages") {
        const body = JSON.parse(await readRequestBody(req));
        const key = body.properties["External Key"].rich_text[0].text.content;
        const pageId = `page-${notionPages.size + 1}`;
        const stored = { id: pageId, properties: body.properties };
        notionPages.set(key, stored);
        notionOps.push({ op: "create", key, pageId });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(stored));
        return;
      }

      if (req.method === "PATCH" && req.url?.startsWith("/v1/pages/")) {
        const pageId = req.url.slice("/v1/pages/".length);
        const body = JSON.parse(await readRequestBody(req));
        const key = body.properties["External Key"].rich_text[0].text.content;
        const stored = { id: pageId, properties: body.properties };
        notionPages.set(key, stored);
        notionOps.push({ op: "update", key, pageId });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(stored));
        return;
      }

      res.writeHead(404);
      res.end(JSON.stringify({ error: "not_found" }));
    });

    const watchlist = {
      as_of_date: "2026-07-01",
      laws: [{ uri: "vn/nd/2020/123-nd-cp/art-10", label: "NĐ 123/2020 Điều 10", owner: "Tax" }],
      procedures: [{ code: "1.000123", label: "Đăng ký doanh nghiệp", owner: "CorpSec" }],
      hs_codes: [{ code: "0901.21.10", regime: "EVFTA", label: "Cà phê rang", owner: "Customs" }],
    };

    try {
      // Pass 1: creates 3 rows
      const run1 = await syncWatchlistToNotion({
        watchlist,
        dosApiKey: "dos_sk_loopback_test_key",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        notionToken: "ntn_loopback_test_token",
        notionDatabaseId: TEST_DB_ID,
        notionBaseUrl: `${notionMock.origin}/v1`,
        allowLoopback: true,
      });

      assert.equal(run1.counts.total, 3);
      assert.equal(run1.counts.created, 3);
      assert.equal(run1.counts.driftAlerts, 1); // TTHC drift alert
      assert.equal(run1.counts.errors, 0);

      // Verify HS EVFTA row uses per-regime EVFTA decree (116-nd-cp), URL, and valid_range (not top-level MFN 26-nd-cp)
      const storedHs = notionPages.get("hs:09012110:EVFTA");
      assert.ok(storedHs, "Expected HS EVFTA page to be created");
      assert.ok(
        storedHs.properties["Tariff Summary"].rich_text[0].text.content.includes("vn/nd/2022/116-nd-cp")
      );
      assert.equal(
        storedHs.properties["Valid Range"].rich_text[0].text.content,
        "2026-01-01 -> 2027-12-31"
      );
      assert.equal(
        storedHs.properties["Source URL"].url,
        "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=116"
      );

      // Pass 2: identical state -> 0 PATCH writes, all 3 unchanged
      const run2 = await syncWatchlistToNotion({
        watchlist,
        dosApiKey: "dos_sk_loopback_test_key",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        notionToken: "ntn_loopback_test_token",
        notionDatabaseId: TEST_DB_ID,
        notionBaseUrl: `${notionMock.origin}/v1`,
        allowLoopback: true,
      });

      assert.equal(run2.counts.unchanged, 3);
      assert.equal(run2.counts.updated, 0);
      assert.equal(notionOps.length, 3);

      // Pass 3: law transitions from effective -> amended -> updates exactly 1 page
      lawStatus = "amended";
      const run3 = await syncWatchlistToNotion({
        watchlist,
        dosApiKey: "dos_sk_loopback_test_key",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        notionToken: "ntn_loopback_test_token",
        notionDatabaseId: TEST_DB_ID,
        notionBaseUrl: `${notionMock.origin}/v1`,
        allowLoopback: true,
      });

      assert.equal(run3.counts.updated, 1);
      assert.equal(run3.counts.unchanged, 2);
      assert.equal(run3.counts.driftAlerts, 2);
      assert.equal(notionOps.length, 4);
      assert.equal(notionOps[3].op, "update");
      assert.equal(notionOps[3].key, "law:vn/nd/2020/123-nd-cp/art-10");
      assert.equal(
        notionPages.get("law:vn/nd/2020/123-nd-cp/art-10").properties["Drift Alert"].checkbox,
        true
      );

      // Pass 3b: law drift clears (amended -> effective) -> updates page back with Drift Alert = false
      lawStatus = "effective";
      const run3b = await syncWatchlistToNotion({
        watchlist,
        dosApiKey: "dos_sk_loopback_test_key",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        notionToken: "ntn_loopback_test_token",
        notionDatabaseId: TEST_DB_ID,
        notionBaseUrl: `${notionMock.origin}/v1`,
        allowLoopback: true,
      });
      assert.equal(run3b.counts.updated, 1);
      assert.equal(run3b.counts.driftAlerts, 1);
      assert.equal(
        notionPages.get("law:vn/nd/2020/123-nd-cp/art-10").properties["Drift Alert"].checkbox,
        false
      );
      assert.equal(
        notionPages.get("law:vn/nd/2020/123-nd-cp/art-10").properties["Compliance Status"].select.name,
        "Effective"
      );

      // Pass 4: live dry-run makes zero Notion calls
      const runDry = await syncWatchlistToNotion({
        watchlist,
        dryRun: true,
        dosApiKey: "dos_sk_loopback_test_key",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        notionDatabaseId: TEST_DB_ID,
        allowLoopback: true,
      });
      assert.equal(runDry.mode, "dry_run");
      assert.equal(runDry.counts.dryRun, 3);
      assert.equal(notionOps.length, 5);
    } finally {
      await dosMock.close();
      await notionMock.close();
    }
  });

  it("skips PATCH on consecutive dates (2026-12-22, 2026-12-23, 2026-12-24) when legal state is unchanged, and updates on real changes", async () => {
    let lawStatus = "effective";
    let procHasDrift = true;
    let procSeverity = "expired";
    let procMessage = "Linked decree 01/2021/NĐ-CP expired (replaced by 168/2025/NĐ-CP from 2025-07-01).";
    let evftaRatePct = 0;
    let evftaRateText = "0%";

    const notionPages = new Map();
    const notionOps = [];

    const dosMock = await startLoopbackServer(async (req, res) => {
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
            modifying_edges: [],
            warnings: [],
          })
        );
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/v1/law/procedures/1.000123") {
        const asOf = reqUrl.searchParams.get("as_of_date");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            id: "00000000-0000-4000-8000-000000000002",
            dvcqg_id: "1000123",
            procedure_code: "1.000123",
            name: "Đăng ký thành lập doanh nghiệp",
            decision_date: "2024-02-01",
            source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma=1.000123",
            legal_basis_count: 1,
            linked_legal_basis_count: 1,
            has_drift_alert: procHasDrift,
            as_of_date: asOf,
            legal_bases: [
              {
                doc_number: "01/2021/NĐ-CP",
                effectiveness_status: procHasDrift ? procSeverity : "effective",
                is_partially_repealed: false,
                drift_alert: procHasDrift,
                drift_severity: procHasDrift ? procSeverity : null,
                drift_message: procHasDrift ? procMessage : null,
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

    const notionMock = await startLoopbackServer(async (req, res) => {
      if (req.method === "POST" && req.url === `/v1/databases/${TEST_DB_ID}/query`) {
        const body = JSON.parse(await readRequestBody(req));
        const key = body.filter?.rich_text?.equals;
        const found = notionPages.get(key);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ results: found ? [found] : [] }));
        return;
      }

      if (req.method === "POST" && req.url === "/v1/pages") {
        const body = JSON.parse(await readRequestBody(req));
        const key = body.properties["External Key"].rich_text[0].text.content;
        const pageId = `page-${notionPages.size + 1}`;
        const stored = { id: pageId, properties: body.properties };
        notionPages.set(key, stored);
        notionOps.push({ op: "create", key, pageId });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(stored));
        return;
      }

      if (req.method === "PATCH" && req.url?.startsWith("/v1/pages/")) {
        const pageId = req.url.slice("/v1/pages/".length);
        const body = JSON.parse(await readRequestBody(req));
        const key = body.properties["External Key"].rich_text[0].text.content;
        const stored = { id: pageId, properties: body.properties };
        notionPages.set(key, stored);
        notionOps.push({ op: "update", key, pageId });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(stored));
        return;
      }

      res.writeHead(404);
      res.end(JSON.stringify({ error: "not_found" }));
    });

    const watchlist = {
      laws: [{ uri: "vn/nd/2020/123-nd-cp/art-10", label: "NĐ 123/2020 Điều 10", owner: "Tax" }],
      procedures: [{ code: "1.000123", label: "Đăng ký doanh nghiệp", owner: "CorpSec" }],
      hs_codes: [{ code: "0901.21.10", regime: "EVFTA", label: "Cà phê rang", owner: "Customs" }],
    };

    const runOn = (asOfDate) =>
      syncWatchlistToNotion({
        watchlist,
        asOfDate,
        dosApiKey: "dos_sk_loopback_test_key",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        notionToken: "ntn_loopback_test_token",
        notionDatabaseId: TEST_DB_ID,
        notionBaseUrl: `${notionMock.origin}/v1`,
        allowLoopback: true,
      });

    try {
      // Day 1 (2026-12-22): creates all 3 rows
      const day1 = await runOn("2026-12-22");
      assert.equal(day1.counts.created, 3);
      assert.equal(day1.counts.updated, 0);
      assert.equal(day1.counts.unchanged, 0);
      assert.equal(notionOps.filter((o) => o.op === "update").length, 0);

      // Day 2 (2026-12-23): identical legal state -> all 3 unchanged, 0 PATCH calls
      const day2 = await runOn("2026-12-23");
      assert.equal(day2.counts.unchanged, 3);
      assert.equal(day2.counts.updated, 0);
      assert.equal(notionOps.filter((o) => o.op === "update").length, 0);

      // Day 3 (2026-12-24): identical legal state -> all 3 unchanged, 0 PATCH calls
      const day3 = await runOn("2026-12-24");
      assert.equal(day3.counts.unchanged, 3);
      assert.equal(day3.counts.updated, 0);
      assert.equal(notionOps.filter((o) => o.op === "update").length, 0);

      // Real changes to all 3 item types -> all 3 compute new hashes and PATCH
      lawStatus = "amended";
      procHasDrift = false;
      evftaRatePct = 5;
      evftaRateText = "5%";

      const day3Changed = await runOn("2026-12-24");
      assert.equal(day3Changed.counts.updated, 3);
      assert.equal(day3Changed.counts.unchanged, 0);
      assert.equal(notionOps.filter((o) => o.op === "update").length, 3);
    } finally {
      await dosMock.close();
      await notionMock.close();
    }
  });

  it("runs CLI --offline --json with zero network calls and bilingual disclaimers", () => {
    const cliPath = resolve(EXAMPLE_ROOT, "src/cli.mjs");
    const watchlistPath = resolve(EXAMPLE_ROOT, "watchlist.example.json");
    const res = spawnSync(process.execPath, [cliPath, "--offline", "--watchlist", watchlistPath, "--json"], {
      encoding: "utf8",
      env: {
        ...process.env,
        DOS_API_KEY: "",
        NOTION_TOKEN: "",
      },
    });

    assert.equal(res.status, 0, `CLI exited ${res.status}: ${res.stderr}`);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.mode, "offline_dry_run");
    assert.equal(parsed.counts.total, 4);
    assert.equal(parsed.counts.dryRun, 4);
    assert.equal(parsed.counts.errors, 0);
    assert.ok(parsed.counts.driftAlerts >= 2);
    assert.ok(parsed.disclaimer.en.includes("Not legal advice"));
    assert.ok(parsed.disclaimer.vi.includes("Không phải tư vấn pháp lý"));

    const exampleWatchlist = JSON.parse(readFileSync(watchlistPath, "utf8"));
    assert.equal(
      parsed.counts.total,
      exampleWatchlist.laws.length + exampleWatchlist.procedures.length + exampleWatchlist.hs_codes.length
    );

    // Offline procedure fixture marks 01/2021/NĐ-CP as expired (replaced by 168/2025/NĐ-CP from 2025-07-01)
    const procResult = parsed.results.find((r) => r.itemType === "TTHC Procedure");
    assert.ok(procResult, "Expected TTHC Procedure result in offline dry-run");
    const procDriftText = procResult.payload.properties["Drift Summary"].rich_text
      .map((c) => c.text.content)
      .join("");
    assert.ok(procDriftText.includes("[expired] 01/2021/NĐ-CP"));
    assert.ok(procDriftText.includes("168/2025/NĐ-CP"));
    assert.ok(procDriftText.includes("2025-07-01"));
  });

  it("computes identical offline dry-run sync hashes across consecutive dates", async () => {
    const watchlistPath = resolve(EXAMPLE_ROOT, "watchlist.example.json");
    const watchlist = JSON.parse(readFileSync(watchlistPath, "utf8"));
    const runA = await syncWatchlistToNotion({ watchlist, asOfDate: "2026-12-22", offline: true });
    const runB = await syncWatchlistToNotion({ watchlist, asOfDate: "2026-12-23", offline: true });
    assert.deepEqual(
      runA.results.map((r) => [r.externalKey, r.syncHash]),
      runB.results.map((r) => [r.externalKey, r.syncHash])
    );
  });

  it("rejects malformed/empty watchlists and missing NOTION_DATABASE_ID in live CLI mode", async () => {
    await assert.rejects(
      () => syncWatchlistToNotion({ watchlist: { unknown_key: [] }, offline: true }),
      /Unknown watchlist key/i
    );
    await assert.rejects(
      () => syncWatchlistToNotion({ watchlist: { laws: "not-an-array" }, offline: true }),
      /must be an array/i
    );
    await assert.rejects(
      () => syncWatchlistToNotion({ watchlist: { laws: [] }, offline: true }),
      /at least one item/i
    );

    const cliPath = resolve(EXAMPLE_ROOT, "src/cli.mjs");
    const watchlistPath = resolve(EXAMPLE_ROOT, "watchlist.example.json");
    const res = spawnSync(process.execPath, [cliPath, "--watchlist", watchlistPath], {
      encoding: "utf8",
      env: {
        ...process.env,
        DOS_API_KEY: "dos_sk_dummy",
        NOTION_TOKEN: "ntn_dummy",
        NOTION_DATABASE_ID: "",
      },
    });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /NOTION_DATABASE_ID/i);
  });

  it("fails closed on malformed TTHC payloads, unverified/zero bases, and mismatched HS source_url", async () => {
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
            source_url: "https://dichvucong.gov.vn/p/home/dvc.html?ma=1.000001",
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
            source_url: "https://dichvucong.gov.vn/p/home/dvc.html?ma=1.000002",
            has_drift_alert: false,
            legal_basis_count: 1,
            linked_legal_basis_count: 1,
            legal_bases: [
              {
                doc_number: "99/2025/NĐ-CP",
                effectiveness_status: null,
                is_partially_repealed: false,
                drift_alert: false,
              },
            ],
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

      await assert.rejects(
        () => client.getProcedureDetail("1.000000", "2026-07-01"),
        /Invalid ProcedureDetail payload/i
      );

      const zeroBasis = await client.getProcedureDetail("1.000001", "2026-07-01");
      assert.equal(zeroBasis.effectivenessStatus, "action_required");

      const nullStatus = await client.getProcedureDetail("1.000002", "2026-07-01");
      assert.equal(nullStatus.effectivenessStatus, "action_required");

      const hsMismatch = await client.getHsCodeDetail("0901.21.10", {
        regime: "EVFTA",
        asOfDate: "2026-07-01",
      });
      assert.equal(hsMismatch.sourceUrl, null);
    } finally {
      await edgeMock.close();
    }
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
    const run = await syncWatchlistToNotion({
      watchlist: { laws: LAW_URIS.map((uri) => ({ uri })) },
      asOfDate,
      offline: true,
    });
    assert.equal(run.counts.errors, 0);
    return new Map(
      run.results.map((r) => [
        r.externalKey.replace(/^law:/, ""),
        {
          status: r.payload.properties["Compliance Status"].select.name,
          drift: r.payload.properties["Drift Alert"].checkbox,
          summary: r.payload.properties["Drift Summary"].rich_text[0].text.content,
          validRange: r.payload.properties["Valid Range"].rich_text[0].text.content,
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
