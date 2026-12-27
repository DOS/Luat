import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  buildLuatAppUriUrl,
  fetchJsonStrict,
  normalizeHsCode,
  redactSecrets,
  sanitizeDvcqgUrl,
  sanitizeLuatAppUrl,
  sanitizeOfficialLegalUrl,
  validateCanonicalUri,
  validateConfluenceBaseUrl,
  validateConfluenceEmail,
  validateConfluencePageId,
  validateConfluencePageTitle,
  validateConfluenceSpaceId,
  validateDosLawBaseUrl,
  validateHsRegime,
  validateIsoDate,
  validateProcedureCodeOrSlug,
} from "../src/security.mjs";
import { DosLawClient } from "../src/dos-client.mjs";
import { ConfluenceCloudClient } from "../src/confluence-client.mjs";
import {
  computePageSyncHash,
  escapeXml,
  extractSyncHashFromStorage,
  renderConfluenceStorageXhtml,
  renderSafeAnchor,
  renderStatusLozenge,
} from "../src/xhtml.mjs";
import {
  formatVietnamIsoDate,
  syncWatchlistToConfluence,
  validateWatchlist,
} from "../src/sync.mjs";

const EXAMPLE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TEST_CONFLUENCE_EMAIL = "compliance-bot@example.com";
const TEST_CONFLUENCE_TOKEN = "cf_mock_api_token_987654";
const TEST_SPACE_ID = "123456";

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

describe("Security allowlists, SSRF/redirect guards, and deep secret redaction", () => {
  it("enforces strict DOS Legal Core and Confluence Cloud REST API v2 base URL allowlists", () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateDosLawBaseUrl("https://beta-api.dos.ai/v1/law/"),
      "https://beta-api.dos.ai/v1/law"
    );
    assert.equal(
      validateConfluenceBaseUrl("https://acme-legal.atlassian.net/wiki/api/v2"),
      "https://acme-legal.atlassian.net/wiki/api/v2"
    );
    assert.equal(
      validateConfluenceBaseUrl("https://acme-legal.atlassian.net/wiki/api/v2/"),
      "https://acme-legal.atlassian.net/wiki/api/v2"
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
      assert.throws(
        () => validateDosLawBaseUrl(badDos),
        /not allowlisted|path|credentials|traversal|port/i
      );
    }

    for (const badConfluence of [
      "https://atlassian.net/wiki/api/v2",
      "https://a.b.atlassian.net/wiki/api/v2",
      "https://acme.atlassian.net.evil.com/wiki/api/v2",
      "http://acme.atlassian.net/wiki/api/v2",
      "https://acme.atlassian.net:8443/wiki/api/v2",
      "https://user:pass@acme.atlassian.net/wiki/api/v2",
      "https://acme.atlassian.net/wiki/rest/api",
      "https://acme.atlassian.net/wiki/api/v1",
      "https://acme.atlassian.net/wiki/api/v2?space=1",
      "https://acme.atlassian.net/wiki/api/v2/../v1",
      "http://127.0.0.1:9000/wiki/api/v2",
      "http://169.254.169.254/wiki/api/v2",
    ]) {
      assert.throws(
        () => validateConfluenceBaseUrl(badConfluence),
        /not allowlisted|subdomain|path|credentials|query|traversal|port/i
      );
    }

    assert.equal(
      validateDosLawBaseUrl("http://127.0.0.1:4321/v1/law", { allowLoopback: true }),
      "http://127.0.0.1:4321/v1/law"
    );
    assert.equal(
      validateConfluenceBaseUrl("http://127.0.0.1:4322/wiki/api/v2/", { allowLoopback: true }),
      "http://127.0.0.1:4322/wiki/api/v2"
    );
  });

  it("sanitizes DVCQG, Luat.app, and official Vietnamese legal portal URLs strictly", () => {
    assert.equal(
      sanitizeDvcqgUrl(
        "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"
      ),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"
    );
    assert.equal(sanitizeDvcqgUrl("http://dichvucong.gov.vn/p/home"), null);
    assert.equal(sanitizeDvcqgUrl("https://evil-dichvucong.gov.vn/p/home"), null);
    assert.equal(sanitizeDvcqgUrl("https://dichvucong.gov.vn.evil.com/p/home"), null);
    assert.equal(sanitizeDvcqgUrl("javascript:alert(1)"), null);

    assert.equal(
      sanitizeLuatAppUrl("https://luat.app/law/vn/nd/2025/168-nd-cp"),
      "https://luat.app/law/vn/nd/2025/168-nd-cp"
    );
    assert.equal(buildLuatAppUriUrl("vn/nd/2025/168-nd-cp"), "https://luat.app/law/vn/nd/2025/168-nd-cp");
    assert.equal(sanitizeLuatAppUrl("http://luat.app/law/vn/nd/2025/168-nd-cp"), null);
    assert.equal(sanitizeLuatAppUrl("https://luat.app.evil.com/law"), null);

    assert.equal(
      sanitizeOfficialLegalUrl("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"),
      "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"
    );
    assert.equal(
      sanitizeOfficialLegalUrl("https://chinhphu.gov.vn/van-ban"),
      "https://chinhphu.gov.vn/van-ban"
    );
    assert.equal(
      sanitizeOfficialLegalUrl("https://luat.app/law/vn/nd/2021/01-nd-cp"),
      "https://luat.app/law/vn/nd/2021/01-nd-cp"
    );
    assert.equal(sanitizeOfficialLegalUrl("https://evil.example.com/law"), null);
    assert.equal(sanitizeOfficialLegalUrl("https://..gov.vn/law"), null);
  });

  it("deeply redacts DOS_API_KEY, CONFLUENCE_API_TOKEN, Basic/Bearer headers, and JSON secret fields", () => {
    const fakeDos = "dos_sk_test_999_888";
    const fakeAtlassianToken = "ATATT3x" + "MockToken+99/88:7766";
    const fakeBasic = Buffer.from(`${TEST_CONFLUENCE_EMAIL}:${fakeAtlassianToken}`, "utf8").toString(
      "base64"
    );
    const raw =
      `Upstream failed: Authorization: Basic ${fakeBasic} | Authorization: Bearer ${fakeDos} | ` +
      `{"confluence_api_token":"${fakeAtlassianToken}","api_key":"${fakeDos}","password":"myPassword123"} | ` +
      `raw=${fakeAtlassianToken} | uri=vn/nd/2020/123-nd-cp/art-10`;

    const redacted = redactSecrets(raw, [fakeDos, fakeAtlassianToken, fakeBasic]);
    assert.ok(!redacted.includes(fakeDos));
    assert.ok(!redacted.includes(fakeAtlassianToken));
    assert.ok(!redacted.includes("99/88:7766"));
    assert.ok(!redacted.includes(fakeBasic));
    assert.ok(!redacted.includes("myPassword123"));
    assert.match(redacted, /Basic \[REDACTED\]/);
    assert.match(redacted, /Bearer \[REDACTED\]/);
    assert.match(redacted, /"confluence_api_token":"\[REDACTED\]"/);
    assert.match(redacted, /"api_key":"\[REDACTED\]"/);
    assert.match(redacted, /"password":"\[REDACTED\]"/);
    // Must not corrupt Canonical URI segments
    assert.ok(redacted.includes("vn/nd/2020/123-nd-cp/art-10"));
  });

  it("validates Canonical URIs, TTHC codes, HS codes, regimes, dates, and Confluence identifiers", () => {
    assert.equal(validateCanonicalUri("vn/nd/2020/123-nd-cp/art-10"), "vn/nd/2020/123-nd-cp/art-10");
    assert.equal(validateCanonicalUri("vn/nd/2021/01-nd-cp"), "vn/nd/2021/01-nd-cp");
    assert.equal(validateCanonicalUri("vn/vbhn/2024/05-vbhn-btc"), "vn/vbhn/2024/05-vbhn-btc");
    assert.throws(() => validateCanonicalUri("https://evil.com/vn/nd/2020/123"));

    assert.equal(validateProcedureCodeOrSlug("1.001193"), "1.001193");
    assert.equal(validateProcedureCodeOrSlug("1.004602"), "1.004602");
    assert.equal(validateProcedureCodeOrSlug("2.002043"), "2.002043");
    assert.throws(() => validateProcedureCodeOrSlug("../etc/passwd"));

    assert.equal(normalizeHsCode("0901.21.10"), "09012110");
    assert.equal(normalizeHsCode("0901 21"), "090121");
    assert.throws(() => normalizeHsCode("09012"));

    assert.equal(validateHsRegime("evfta"), "EVFTA");
    assert.throws(() => validateHsRegime("INVALID_FTA"));

    assert.equal(validateIsoDate("2026-07-01"), "2026-07-01");
    assert.throws(() => validateIsoDate("2026-02-30"));

    assert.equal(validateConfluenceEmail("bot@example.com"), "bot@example.com");
    assert.throws(() => validateConfluenceEmail("bot:bad@example.com"));
    assert.throws(() => validateConfluenceEmail("not-an-email"));

    assert.equal(validateConfluencePageId("987654321"), "987654321");
    assert.throws(() => validateConfluencePageId("../123"));
    assert.throws(() => validateConfluencePageId("page-123"));

    assert.equal(validateConfluenceSpaceId("123456"), "123456");
    assert.throws(() => validateConfluenceSpaceId("LEGAL"));

    assert.equal(validateConfluencePageTitle("  Compliance Wiki  "), "Compliance Wiki");
    assert.throws(() => validateConfluencePageTitle("Bad\nTitle"));
    assert.throws(() => validateConfluencePageTitle(""));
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
        () => fetchJsonStrict(`${mock.origin}/redirect`, { secretsToRedact: [TEST_CONFLUENCE_TOKEN] }),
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

describe("Confluence Storage Format XHTML renderer & XSS-injection prevention", () => {
  it("escapes XSS, event-handler, macro-breakout, and javascript: payloads across every dynamic field", () => {
    const xssTitle = `<script>alert("title")</script> & 'Compliance'`;
    const xssLabel = `Decree <img src=x onerror=alert(1)> & "Quotes"`;
    const xssOwner = `Legal" onmouseover="alert(2)`;
    const xssDrift =
      `</ac:rich-text-body></ac:structured-macro><script>alert(3)</script>\nLine 2 <svg onload=alert(4)>\u0000\u000b`;
    const xssTariff = `MFN 15% <iframe src="javascript:alert(5)"></iframe> & EVFTA 0%`;

    const records = [
      {
        itemType: "Law",
        externalKey: "law:vn/nd/2021/01-nd-cp",
        reference: "vn/nd/2021/01-nd-cp",
        name: xssLabel,
        owner: xssOwner,
        asOfDate: "2026-12-24",
        effectivenessStatus: "expired",
        validRange: "2021-01-04 -> 2025-06-30",
        hasDriftAlert: true,
        isVbhn: false,
        driftSummary: xssDrift,
        tariffSummary: "",
        luatUrl: `https://luat.app/law/vn/nd/2021/01-nd-cp`,
        sourceUrl: `javascript:alert("href")`,
      },
      {
        itemType: "Law",
        externalKey: "law:vn/vbhn/2024/05-vbhn-btc",
        reference: "vn/vbhn/2024/05-vbhn-btc",
        name: "05/VBHN-BTC Consolidated Text",
        owner: "Tax",
        asOfDate: "2026-12-24",
        effectivenessStatus: "effective",
        validRange: "2024-01-01 -> present",
        hasDriftAlert: false,
        isVbhn: true,
        driftSummary: "VBHN editorial consolidated text only.",
        tariffSummary: "",
        luatUrl: "https://luat.app/law/vn/vbhn/2024/05-vbhn-btc",
        sourceUrl: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?a=1&b=2",
      },
      {
        itemType: "TTHC Procedure",
        externalKey: "tthc:2.002043",
        reference: "2.002043",
        name: `Đăng ký <script>evil()</script>`,
        owner: `CorpSec <b onclick="x()">team</b>`,
        asOfDate: "2026-12-24",
        effectivenessStatus: "drift_alert",
        validRange: "2024-01-01 -> present",
        hasDriftAlert: true,
        isVbhn: false,
        driftSummary: `[expired] 01/2021/NĐ-CP -> <a href="javascript:alert(6)">click</a>`,
        tariffSummary: "",
        luatUrl: null,
        sourceUrl: `https://dichvucong.gov.vn/p/home/dvc.html?ma_thu_tuc=2.002043&x="><script>`,
      },
      {
        itemType: "HS / FTA Tariff",
        externalKey: "hs:09012110:EVFTA",
        reference: "0901.21.10",
        name: "Cà phê <script>hs()</script>",
        owner: "Customs",
        asOfDate: "2026-12-24",
        effectivenessStatus: "tariff_active",
        validRange: "2026-01-01 -> 2026-12-31",
        hasDriftAlert: false,
        isVbhn: false,
        driftSummary: "Active schedule",
        tariffSummary: xssTariff,
        luatUrl: null,
        sourceUrl: `data:text/html,<script>alert(7)</script>`,
      },
    ];

    const hash = computePageSyncHash(records, { pageTitle: xssTitle });
    const xhtml = renderConfluenceStorageXhtml({
      pageTitle: xssTitle,
      asOfDate: "2026-12-24",
      records,
      syncHash: hash,
    });

    // Zero raw XSS tags or unescaped schemes
    assert.ok(!/<script/i.test(xhtml), "Rendered XHTML must never contain raw <script> tags");
    assert.ok(!/<img/i.test(xhtml), "Rendered XHTML must never contain raw <img> tags");
    assert.ok(!/<svg/i.test(xhtml), "Rendered XHTML must never contain raw <svg> tags");
    assert.ok(!/<iframe/i.test(xhtml), "Rendered XHTML must never contain raw <iframe> tags");
    assert.ok(!/href\s*=\s*"javascript:/i.test(xhtml), "Rendered XHTML must never emit javascript: hrefs");
    assert.ok(!/href\s*=\s*"data:/i.test(xhtml), "Rendered XHTML must never emit data: hrefs");
    assert.ok(!xhtml.includes("\u0000"), "Illegal XML control characters must be stripped");
    assert.ok(!xhtml.includes("\u000b"), "Illegal XML control characters must be stripped");

    // Escaped content is preserved safely
    assert.ok(xhtml.includes("&lt;script&gt;alert(&quot;title&quot;)&lt;/script&gt;"));
    assert.ok(xhtml.includes("&lt;img src=x onerror=alert(1)&gt;"));
    assert.ok(xhtml.includes("Legal&quot; onmouseover=&quot;alert(2)"));
    assert.ok(xhtml.includes("&lt;/ac:rich-text-body&gt;&lt;/ac:structured-macro&gt;&lt;script&gt;"));
    assert.ok(xhtml.includes("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?a=1&amp;b=2"));

    // Valid Confluence Storage Format macros, lozenges, VBHN separation, disclaimer, and sync hash
    assert.ok(xhtml.includes('<ac:structured-macro ac:name="info">'));
    assert.ok(xhtml.includes('<ac:structured-macro ac:name="warning">'));
    assert.ok(xhtml.includes('<ac:structured-macro ac:name="status">'));
    assert.ok(xhtml.includes('<ac:parameter ac:name="title">Active</ac:parameter>'));
    assert.ok(xhtml.includes('<ac:parameter ac:name="title">Expired</ac:parameter>'));
    assert.ok(xhtml.includes('<ac:parameter ac:name="title">Drift Alert</ac:parameter>'));
    assert.ok(xhtml.includes('<ac:parameter ac:name="title">VBHN Editorial</ac:parameter>'));
    assert.ok(xhtml.includes("VBHN (Văn bản hợp nhất"));
    assert.ok(xhtml.includes("Not legal advice"));
    assert.ok(xhtml.includes("Không phải tư vấn pháp lý"));
    assert.equal(extractSyncHashFromStorage(xhtml), hash);

    // Direct helper checks
    assert.equal(escapeXml(`<a & "b" 'c'>`), "&lt;a &amp; &quot;b&quot; &#39;c&#39;&gt;");
    assert.equal(renderSafeAnchor("javascript:alert(1)", "Evil <tag>"), "Evil &lt;tag&gt;");
    assert.ok(renderStatusLozenge("effective").includes("Active"));
    assert.ok(renderStatusLozenge("expired").includes("Expired"));
    assert.ok(renderStatusLozenge("drift_alert").includes("Drift Alert"));
    assert.ok(renderStatusLozenge("constructor").includes("Action Required"));
    assert.equal(
      extractSyncHashFromStorage(
        `<p>note dos-law-sync-hash:${"0".repeat(64)}</p><p><code>dos-law-sync-hash:${"f".repeat(64)}</code></p>`
      ),
      "f".repeat(64)
    );
  });

  it("keeps Sync Hash strictly independent of asOfDate and defaults asOfDate to Asia/Ho_Chi_Minh", () => {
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

    const baseRecord = {
      itemType: "Law",
      externalKey: "law:vn/nd/2020/123-nd-cp/art-10",
      name: "NĐ 123/2020 Điều 10",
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

    const h1 = computePageSyncHash([baseRecord], { pageTitle: "Wiki" });
    const h2 = computePageSyncHash([{ ...baseRecord, asOfDate: "2026-12-23" }], { pageTitle: "Wiki" });
    const h3 = computePageSyncHash([{ ...baseRecord, asOfDate: "2026-12-24" }], { pageTitle: "Wiki" });
    assert.equal(h1, h2);
    assert.equal(h2, h3);

    const hChanged = computePageSyncHash(
      [{ ...baseRecord, effectivenessStatus: "amended", hasDriftAlert: true }],
      { pageTitle: "Wiki" }
    );
    assert.notEqual(h1, hChanged);
  });
});

describe("End-to-end loopback HTTP sync lifecycle (Confluence Cloud REST API v2)", () => {
  it("creates page v1, skips PUT on consecutive unchanged dates, increments version on drift update, and supports pageId lookup", async () => {
    let lawStatus = "effective";
    let procDrift = true;
    let evftaRatePct = 0;
    let evftaRateText = "0%";
    let failNextLawRequest = false;

    const pages = new Map();
    const confluenceOps = [];
    let nextPageId = 50001;

    const expectedBasicAuth = `Basic ${Buffer.from(
      `${TEST_CONFLUENCE_EMAIL}:${TEST_CONFLUENCE_TOKEN}`,
      "utf8"
    ).toString("base64")}`;

    const dosMock = await startLoopbackServer(async (req, res) => {
      assert.equal(req.headers.authorization, "Bearer dos_sk_loopback_key");
      const reqUrl = new URL(req.url, "http://127.0.0.1");

      if (req.method === "POST" && reqUrl.pathname === "/v1/law/effectiveness") {
        if (failNextLawRequest) {
          failNextLawRequest = false;
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "upstream_unavailable" }));
          return;
        }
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

    const confluenceMock = await startLoopbackServer(async (req, res) => {
      assert.equal(req.headers.authorization, expectedBasicAuth);
      const reqUrl = new URL(req.url, "http://127.0.0.1");

      // GET /wiki/api/v2/pages?space-id=...&title=...
      if (req.method === "GET" && reqUrl.pathname === "/wiki/api/v2/pages") {
        confluenceOps.push({ op: "list" });
        const spaceId = reqUrl.searchParams.get("space-id");
        const title = reqUrl.searchParams.get("title");
        const results = Array.from(pages.values()).filter(
          (p) => p.spaceId === spaceId && p.title === title
        );
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ results }));
        return;
      }

      // GET /wiki/api/v2/pages/{id}
      const getByIdMatch = reqUrl.pathname.match(/^\/wiki\/api\/v2\/pages\/(\d+)$/);
      if (req.method === "GET" && getByIdMatch) {
        confluenceOps.push({ op: "get", id: getByIdMatch[1] });
        const existing = pages.get(getByIdMatch[1]);
        if (!existing) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ message: "Page not found" }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(existing));
        return;
      }

      // POST /wiki/api/v2/pages
      if (req.method === "POST" && reqUrl.pathname === "/wiki/api/v2/pages") {
        const body = JSON.parse(await readRequestBody(req));
        const id = String(nextPageId++);
        const created = {
          id,
          spaceId: body.spaceId,
          status: body.status || "current",
          title: body.title,
          version: { number: 1 },
          body: {
            storage: {
              representation: "storage",
              value: body.body.value,
            },
          },
        };
        pages.set(id, created);
        confluenceOps.push({ op: "post", id, version: 1 });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(created));
        return;
      }

      // PUT /wiki/api/v2/pages/{id}
      if (req.method === "PUT" && getByIdMatch) {
        const id = getByIdMatch[1];
        const existing = pages.get(id);
        if (!existing) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ message: "Page not found" }));
          return;
        }
        const body = JSON.parse(await readRequestBody(req));
        assert.equal(
          body.version.number,
          existing.version.number + 1,
          "PUT must cleanly increment version.number by 1"
        );
        const updated = {
          ...existing,
          title: body.title,
          version: { number: body.version.number, message: body.version.message },
          body: {
            storage: {
              representation: "storage",
              value: body.body.value,
            },
          },
        };
        pages.set(id, updated);
        confluenceOps.push({ op: "put", id, version: updated.version.number });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(updated));
        return;
      }

      res.writeHead(404);
      res.end(JSON.stringify({ message: "Not found" }));
    });

    const watchlist = {
      laws: [{ uri: "vn/nd/2020/123-nd-cp/art-10", label: "NĐ 123/2020 Điều 10", owner: "Tax" }],
      procedures: [
        { code: "1.001193", label: "Đăng ký khai sinh", owner: "Civil" },
        { code: "2.002043", label: "Đăng ký thành lập công ty cổ phần", owner: "CorpSec" },
      ],
      hs_codes: [{ code: "0901.21.10", regime: "EVFTA", label: "Cà phê rang", owner: "Customs" }],
    };

    const runOn = (asOfDate, extra = {}) =>
      syncWatchlistToConfluence({
        watchlist,
        asOfDate,
        dosApiKey: "dos_sk_loopback_key",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        confluenceBaseUrl: `${confluenceMock.origin}/wiki/api/v2`,
        confluenceEmail: TEST_CONFLUENCE_EMAIL,
        confluenceApiToken: TEST_CONFLUENCE_TOKEN,
        confluenceSpaceId: TEST_SPACE_ID,
        pageTitle: "Vietnam Legal Knowledge Base",
        allowLoopback: true,
        ...extra,
      });

    try {
      // Day 1 (2026-12-22): Page absent -> POST /pages creates v1
      const day1 = await runOn("2026-12-22");
      assert.equal(day1.page.action, "created");
      assert.equal(day1.page.pageId, "50001");
      assert.equal(day1.page.versionNumber, 1);
      assert.equal(day1.counts.total, 4);
      assert.equal(day1.counts.driftAlerts, 1);
      assert.equal(day1.counts.errors, 0);
      assert.equal(confluenceOps.filter((o) => o.op === "post").length, 1);
      assert.equal(confluenceOps.filter((o) => o.op === "put").length, 0);
      assert.ok(day1.xhtml.includes('<ac:structured-macro ac:name="warning">'));
      assert.ok(day1.xhtml.includes("01/2021/NĐ-CP"));
      assert.ok(day1.xhtml.includes("168/2025/NĐ-CP"));
      assert.ok(day1.xhtml.includes(`dos-law-sync-hash:${day1.syncHash}`));

      // Day 2 (2026-12-23): Consecutive date, unchanged legal state -> skips PUT!
      const day2 = await runOn("2026-12-23");
      assert.equal(day2.page.action, "unchanged");
      assert.equal(day2.page.versionNumber, 1);
      assert.equal(day2.syncHash, day1.syncHash);
      assert.equal(confluenceOps.filter((o) => o.op === "put").length, 0);

      // Day 3 (2026-12-24): Still unchanged -> skips PUT!
      const day3 = await runOn("2026-12-24");
      assert.equal(day3.page.action, "unchanged");
      assert.equal(day3.page.versionNumber, 1);
      assert.equal(day3.syncHash, day1.syncHash);
      assert.equal(confluenceOps.filter((o) => o.op === "put").length, 0);

      // Legal state changes (law becomes amended + EVFTA rate changes) -> PUT increments v1 -> v2
      lawStatus = "amended";
      evftaRatePct = 5;
      evftaRateText = "5%";

      const day3Changed = await runOn("2026-12-24");
      assert.equal(day3Changed.page.action, "updated");
      assert.equal(day3Changed.page.previousVersion, 1);
      assert.equal(day3Changed.page.versionNumber, 2);
      assert.notEqual(day3Changed.syncHash, day1.syncHash);
      assert.equal(day3Changed.counts.driftAlerts, 2);
      assert.equal(confluenceOps.filter((o) => o.op === "put").length, 1);
      assert.ok(pages.get("50001").body.storage.value.includes("vn/nd/2025/70-nd-cp/art-1"));

      // Direct pageId lookup + procedure drift clears -> PUT increments v2 -> v3
      procDrift = false;
      const day4ById = await runOn("2026-12-25", {
        confluencePageId: "50001",
        confluenceSpaceId: null,
      });
      assert.equal(day4ById.page.action, "updated");
      assert.equal(day4ById.page.previousVersion, 2);
      assert.equal(day4ById.page.versionNumber, 3);
      assert.equal(confluenceOps.filter((o) => o.op === "put").length, 2);

      // Fail-closed: if a DOS endpoint fails mid-sync, do NOT overwrite Confluence page
      failNextLawRequest = true;
      const failedSync = await runOn("2026-12-26", { confluencePageId: "50001" });
      assert.equal(failedSync.page.action, "skipped_due_to_errors");
      assert.equal(failedSync.counts.errors, 1);
      assert.equal(confluenceOps.filter((o) => o.op === "put").length, 2);
      assert.equal(pages.get("50001").version.number, 3);
    } finally {
      await dosMock.close();
      await confluenceMock.close();
    }
  });

  it("redacts Confluence API token and Basic Auth header on HTTP 401 errors", async () => {
    const basicVal = Buffer.from(
      `${TEST_CONFLUENCE_EMAIL}:${TEST_CONFLUENCE_TOKEN}`,
      "utf8"
    ).toString("base64");

    const errMock = await startLoopbackServer((req, res) => {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          message: `Unauthorized token ${TEST_CONFLUENCE_TOKEN} with Authorization: Basic ${basicVal}`,
        })
      );
    });

    try {
      const client = new ConfluenceCloudClient({
        baseUrl: `${errMock.origin}/wiki/api/v2`,
        email: TEST_CONFLUENCE_EMAIL,
        apiToken: TEST_CONFLUENCE_TOKEN,
        pageId: "99999",
        allowLoopback: true,
      });

      await assert.rejects(
        () =>
          client.upsertCompliancePage({
            title: "Test Page",
            storageValue: "<p>hello</p>",
            syncHash: "a".repeat(64),
          }),
        (err) => {
          assert.match(err.message, /HTTP 401/);
          assert.ok(!err.message.includes(TEST_CONFLUENCE_TOKEN));
          assert.ok(!err.message.includes(basicVal));
          assert.match(err.message, /Basic \[REDACTED\]/);
          return true;
        }
      );
    } finally {
      await errMock.close();
    }
  });
});

describe("CLI offline dry-run, validation, and DOS API fail-closed edge cases", () => {
  it("runs CLI --offline --json with #545 fixtures and zero network calls", () => {
    const cliPath = resolve(EXAMPLE_ROOT, "src/cli.mjs");
    const watchlistPath = resolve(EXAMPLE_ROOT, "watchlist.example.json");
    const res = spawnSync(
      process.execPath,
      [cliPath, "--offline", "--watchlist", watchlistPath, "--json"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          DOS_API_KEY: "",
          CONFLUENCE_BASE_URL: "",
          CONFLUENCE_EMAIL: "",
          CONFLUENCE_API_TOKEN: "",
        },
      }
    );

    assert.equal(res.status, 0, `CLI exited ${res.status}: ${res.stderr}`);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.mode, "offline_dry_run");
    assert.equal(parsed.page.action, "offline_dry_run");
    assert.equal(parsed.counts.total, 7);
    assert.equal(parsed.counts.laws, 3);
    assert.equal(parsed.counts.procedures, 3);
    assert.equal(parsed.counts.hsCodes, 1);
    assert.equal(parsed.counts.driftAlerts, 3);
    assert.equal(parsed.counts.errors, 0);
    assert.ok(parsed.disclaimer.en.includes("Not legal advice"));
    assert.ok(parsed.disclaimer.vi.includes("Không phải tư vấn pháp lý"));

    const byKey = new Map(parsed.records.map((r) => [r.externalKey, r]));
    const decree01 = byKey.get("law:vn/nd/2021/01-nd-cp");
    assert.ok(decree01);
    assert.equal(decree01.effectivenessStatus, "expired");
    assert.equal(decree01.hasDriftAlert, true);
    assert.ok(decree01.driftSummary.includes("168/2025/NĐ-CP"));
    assert.ok(decree01.driftSummary.includes("2025-07-01"));

    assert.equal(byKey.get("tthc:1.001193")?.hasDriftAlert, false);
    assert.equal(byKey.get("tthc:1.004602")?.hasDriftAlert, false);
    const proc2002043 = byKey.get("tthc:2.002043");
    assert.equal(proc2002043?.hasDriftAlert, true);
    assert.ok(proc2002043.driftSummary.includes("[expired] 01/2021/NĐ-CP"));
    assert.ok(proc2002043.driftSummary.includes("168/2025/NĐ-CP"));
    assert.ok(proc2002043.sourceUrl.startsWith("https://dichvucong.gov.vn/"));

    assert.ok(parsed.xhtml.includes('<ac:structured-macro ac:name="warning">'));
    assert.ok(parsed.xhtml.includes('<ac:structured-macro ac:name="info">'));
    assert.ok(parsed.xhtml.includes('<ac:structured-macro ac:name="status">'));
    assert.equal(extractSyncHashFromStorage(parsed.xhtml), parsed.syncHash);
  });

  it("rejects malformed/duplicate watchlists and missing Confluence env vars in live CLI mode", async () => {
    await assert.rejects(
      () => syncWatchlistToConfluence({ watchlist: { unknown_key: [] }, offline: true }),
      /Unknown watchlist key/i
    );
    await assert.rejects(
      () =>
        syncWatchlistToConfluence({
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
        CONFLUENCE_BASE_URL: "",
        CONFLUENCE_EMAIL: "",
        CONFLUENCE_API_TOKEN: "",
        CONFLUENCE_SPACE_ID: "",
        CONFLUENCE_PAGE_ID: "",
      },
    });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /CONFLUENCE_BASE_URL/i);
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

      await assert.rejects(
        () => client.getProcedureDetail("1.000000", "2026-07-01"),
        /Invalid ProcedureDetail/i
      );
      assert.equal(
        (await client.getProcedureDetail("1.000001", "2026-07-01")).effectivenessStatus,
        "action_required"
      );
      assert.equal(
        (await client.getProcedureDetail("1.000002", "2026-07-01")).effectivenessStatus,
        "action_required"
      );
      assert.equal(
        (await client.getHsCodeDetail("0901.21.10", { regime: "EVFTA", asOfDate: "2026-07-01" }))
          .sourceUrl,
        null
      );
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
    const run = await syncWatchlistToConfluence({
      watchlist: { laws: LAW_URIS.map((uri) => ({ uri })) },
      asOfDate,
      offline: true,
    });
    assert.equal(run.counts.errors, 0);
    return new Map(
      run.records.map((r) => [
        r.externalKey.replace(/^law:/, ""),
        {
          status: r.effectivenessStatus,
          drift: r.hasDriftAlert,
          summary: r.driftSummary,
          validRange: r.validRange,
        },
      ])
    );
  }

  it("keeps 123/2020 amended and 70/2025 effective on 2026-06-30", async () => {
    const laws = await runOffline("2026-06-30");
    for (const uri of ["vn/nd/2020/123-nd-cp/art-10", "vn/nd/2020/123-2020-nd-cp"]) {
      assert.equal(laws.get(uri).status, "amended", uri);
      assert.equal(laws.get(uri).drift, true, uri);
      assert.ok(laws.get(uri).summary.includes("70/2025/NĐ-CP"), uri);
      assert.ok(!laws.get(uri).summary.includes("254/2026"), uri);
    }
    for (const uri of ["vn/nd/2025/70-nd-cp", "vn/vbhn/2024/01-vbhn-btc"]) {
      assert.equal(laws.get(uri).status, "effective", uri);
      assert.equal(laws.get(uri).drift, false, uri);
    }
    assert.equal(laws.get("vn/nd/2026/254-nd-cp").status, "not_yet_effective");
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
      assert.equal(law.status, "expired", uri);
      assert.equal(law.drift, true, uri);
      assert.match(law.validRange, /-> 2026-07-01$/, uri);
      assert.ok(law.summary.includes("254/2026/NĐ-CP"), uri);
      assert.ok(law.summary.includes("vn/nd/2026/254-nd-cp"), uri);
      assert.match(law.summary, /Art\. 44\(2\).*2026-12-31/, uri);
    }
    const replacement = laws.get("vn/nd/2026/254-nd-cp");
    assert.equal(replacement.status, "effective");
    assert.equal(replacement.drift, false);
    assert.equal(replacement.validRange, "2026-07-01 -> present");
  });

  it("marks statutes not yet effective before their start date and ignores other years' No. 123", async () => {
    const early = await runOffline("2022-06-30");
    assert.equal(early.get("vn/nd/2020/123-nd-cp/art-10").status, "not_yet_effective");
    assert.equal(early.get("vn/nd/2025/70-nd-cp").status, "not_yet_effective");

    const beforeAmendment = await runOffline("2025-05-31");
    assert.equal(beforeAmendment.get("vn/nd/2020/123-nd-cp/art-10").status, "effective");

    // Decree 123/2015/NĐ-CP (civil status) shares the "123-nd-cp" slug but is unrelated.
    const unrelated = (await runOffline("2026-07-01")).get("vn/nd/2015/123-nd-cp");
    assert.equal(unrelated.status, "effective");
    assert.equal(unrelated.drift, false);
  });
});
